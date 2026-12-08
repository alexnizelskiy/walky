import { query, queryOne, withExecutorLock } from "@/lib/db";

const eligible = `b.paid AND b.data->>'service' IN ('vygul','peredergka')
  AND EXISTS (SELECT 1 FROM pro_executor_access a WHERE a.executor_id=$1
    AND a.district=p.district AND a.service=b.data->>'service')`;
interface Booking {
  id: string;
  status: "searching" | "assigned" | "in_progress" | "done" | "cancelled";
  owner_id: string;
  assignee_id: string | null;
  district: string;
  fee: number;
  public_lat: number;
  public_lng: number;
  lat: number;
  lng: number;
  start_at: Date | string;
  end_at: Date | string;
  started_at: Date | string | null;
  finished_at: Date | string | null;
  report: {checks: string[]; note: string} | null;
  client_name: string | null;
  client_phone: string | null;
  data: {
    city?: string; street?: string; service: string; title?: string;
    pet?: {name?: string; breed?: string}; behavior?: {notes?: string};
    walk?: {notes?:string;access?:string;feed?:string;washPaws?:string};
    boarding?: {notes?:string;access?:string;feed?:string};

  };
}

type Point = { id?: string; lat: number; lng: number; time: number; segment?: boolean };
export function path(points: Point[]) {
  let meters = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    b.segment = b.time - a.time > 60_000;
    if (b.segment) continue;
    const rad = Math.PI / 180;
    const h = Math.sin((b.lat-a.lat)*rad/2)**2 + Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((b.lng-a.lng)*rad/2)**2;
    meters += 12_742_000 * Math.asin(Math.sqrt(Math.min(1,h)));
  }
  return { points, meters };
}
export async function track(id: string) {
  const points = await query<Point>(`SELECT lat,lng,(extract(epoch from recorded_at)*1000)::float8 AS time
    FROM pro_gps_points WHERE booking_id=$1 ORDER BY recorded_at,point_id LIMIT 12000`, [id]);
  return path(points);
}
const parseDate = (value: Date | string) => new Date(value).getTime();
const time = new Intl.DateTimeFormat("ru-RU", {timeZone:"Europe/Moscow", timeStyle:"short"});
export async function jobs(executor: string) {
  const rows = await query<Booking>(`SELECT b.id,b.status,b.user_id AS owner_id,b.assignee_id,b.data,
    u.name AS client_name,u.phone AS client_phone,p.* FROM pro_jobs p JOIN bookings b ON b.id=p.booking_id
    JOIN users u ON u.id=b.user_id WHERE (b.assignee_id=$1 AND b.status IN ('assigned','in_progress','done'))
      OR (b.assignee_id IS NULL AND b.status='searching' AND p.start_at>now() AND ${eligible})
    ORDER BY p.start_at LIMIT 200`, [executor]);
  const statuses = {searching:"open", assigned:"reserved", in_progress:"active", done:"done",cancelled:"cancelled"};
  return Promise.all(rows.map(async row => {
    const assigned = row.assignee_id===executor;
    const walk = row.data.service==="vygul";
    const duration = Math.round((parseDate(row.end_at)-parseDate(row.start_at))/60_000);
    return {
      id:row.id, status:statuses[row.status], pay:row.fee, type:walk?"walk":"stay",
      title:walk?"Выгул":"Передержка", time:time.format(new Date(row.start_at)),
      duration:walk?`${duration} мин`:`${Math.max(1,Math.ceil(duration/1440))} сут.`,
      date:parseDate(row.start_at), area:row.district, address:assigned?String(row.data.street||row.district):row.district,
      city:assigned?String(row.data.city||""):"",
      lat:assigned?row.lat:row.public_lat,lng:assigned?row.lng:row.public_lng,
      pet:assigned?String(row.data.pet?.name||"Питомец"):"Питомец",breed:assigned?String(row.data.pet?.breed||""):"",
      notes:assigned?[row.data.walk?.notes||row.data.boarding?.notes||row.data.behavior?.notes,
        row.data.walk?.access||row.data.boarding?.access,row.data.walk?.feed||row.data.boarding?.feed]
        .filter(value=>typeof value==="string").join(" · "):"", client:assigned?row.client_name||"": "",
      phone:assigned?row.client_phone||"":"",
      ...(assigned?{petId:row.id,clientId:row.owner_id}:{}),tone:walk?"peach":"lavender",
      started:row.started_at?parseDate(row.started_at):null,finished:row.finished_at?parseDate(row.finished_at):null,
      report:row.report,
      ...(row.started_at&&walk?await track(row.id):{points:[],meters:0}),
    };
  }));
}

export async function changeJob(executor: string, id: string, action: string, report?: Booking["report"]) {
  return withExecutorLock(executor,async run=>{
    const change=async (sql:string,args:unknown[]) => (await run<{id:string}>(sql,args)).rows[0]??null;
    // The booking update decides races between different executors.
    if (action==="reserve") return change(`WITH picked AS (
    UPDATE bookings b SET assignee_id=$1,status='assigned' FROM pro_jobs p
    WHERE p.booking_id=b.id AND b.id=$2 AND b.status='searching' AND b.assignee_id IS NULL
      AND p.start_at>now() AND ${eligible}
      AND NOT EXISTS (SELECT 1 FROM bookings other JOIN pro_jobs slot ON slot.booking_id=other.id
        WHERE other.assignee_id=$1 AND other.status IN ('assigned','in_progress')
          AND slot.start_at<p.end_at AND p.start_at<slot.end_at)
    RETURNING b.id,b.user_id
  ), event AS (INSERT INTO pro_events(booking_id,recipient_id,kind) SELECT id,user_id,'assigned' FROM picked)
  SELECT id FROM picked`,[executor,id]);
  if (action==="start" || action==="finish" || action==="cancel") {
    const prior = action==="start"?"assigned":action==="finish"?"in_progress":"assigned";
    const status = action==="start"?"in_progress":action==="finish"?"done":"searching";
    const fields = action==="start"?"started_at=now()":action==="finish"?"finished_at=now(),report=$6::jsonb":"started_at=NULL";
    return change(`WITH changed AS (
      UPDATE bookings b SET status=$4,assignee_id=CASE WHEN $4='searching' THEN NULL ELSE b.assignee_id END
      WHERE b.id=$2 AND b.assignee_id=$1 AND b.status=$3 AND b.paid
        AND EXISTS (SELECT 1 FROM pro_jobs WHERE booking_id=b.id)
        AND ($4<>'in_progress' OR NOT EXISTS (SELECT 1 FROM bookings a WHERE a.assignee_id=$1 AND a.status='in_progress'))
      RETURNING b.id,b.user_id
    ), schedule AS (UPDATE pro_jobs p SET ${fields} FROM changed WHERE p.booking_id=changed.id)
    , event AS (INSERT INTO pro_events(booking_id,recipient_id,kind) SELECT id,user_id,$5 FROM changed)
    SELECT id FROM changed`,[executor,id,prior,status,action,...(action==="finish"?[JSON.stringify(report)]:[])]);
  }
    return null;
  });
}

export async function savePoints(executor:string,id:string,points:Point[]) {
  const saved=await queryOne<{id:string}>(`WITH own AS (
    SELECT b.id,p.started_at FROM bookings b JOIN pro_jobs p ON p.booking_id=b.id
    WHERE b.id=$2 AND b.assignee_id=$1 AND b.status='in_progress' AND b.data->>'service'='vygul'
    FOR UPDATE OF b
  ), added AS (
    INSERT INTO pro_gps_points(booking_id,point_id,recorded_at,lat,lng)
    SELECT own.id,x.id::uuid,to_timestamp(x.time/1000.0),x.lat,x.lng FROM own
    CROSS JOIN jsonb_to_recordset($3::jsonb) AS x(id text,time float8,lat float8,lng float8)
    WHERE to_timestamp(x.time/1000.0) BETWEEN own.started_at-interval '10 seconds' AND now()+interval '10 seconds'
    ON CONFLICT DO NOTHING
  ) SELECT id FROM own`, [executor,id,JSON.stringify(points)]);
  return saved?track(id):null;
}

export async function wallet(executor:string){
  const operations=await query<{id:string;kind:string;amount:number;created:Date;note:string;jobId?:string}>(`
    SELECT 'job-'||b.id AS id,b.id AS "jobId",'credit' AS kind,p.fee*100 AS amount,p.finished_at AS created,'Оплата за выполненное задание' AS note
    FROM bookings b JOIN pro_jobs p ON p.booking_id=b.id WHERE b.assignee_id=$1 AND b.status='done' AND p.finished_at IS NOT NULL
    UNION ALL SELECT 'bonus-'||invitee_id,NULL,'bonus',amount,credited_at,'Бонус за приглашение'
    FROM pro_referrals WHERE $1 IN (sponsor_id,invitee_id) AND credited_at IS NOT NULL
    UNION ALL SELECT 'payout-'||id,NULL,'payout',-amount*100,created_at,COALESCE(note,'Запись о выплате')
    FROM payouts WHERE executor_id=$1 AND booking_id IS NOT NULL ORDER BY created DESC`, [executor]);
  const receipts=await query<{id:string;url:string;amount:number;created:Date;verified:boolean}>(`SELECT booking_id AS id,url,amount,created_at AS created,
    reviewed_at IS NOT NULL AS verified FROM pro_receipts WHERE executor_id=$1 ORDER BY created_at DESC`,[executor]);
  const receiptOrders=await query<{id:string;amount:number}>(`SELECT b.id,p.fee*100 AS amount FROM pro_jobs p
    JOIN bookings b ON b.id=p.booking_id JOIN payouts w ON w.booking_id=b.id AND w.executor_id=$1
    WHERE b.status='done' AND b.assignee_id=$1 AND NOT EXISTS (SELECT 1 FROM pro_receipts r WHERE r.booking_id=b.id)`,[executor]);
  return {operations:operations.map(entry=>({...entry,created:parseDate(entry.created)})),
    receipts:receipts.map(entry=>({...entry,created:parseDate(entry.created)})),receiptOrders};
}

const eventTitles:Record<string,string>={
  assigned:"Исполнитель назначен",start:"Исполнитель начал задание",finish:"Отчёт о задании готов",
  incident:"Поддержка ответила на обращение",cancel:"Бронь снята. Ищем нового исполнителя",cancelled:"Задание отменено"
};
export async function inbox(user:string) {
  const rows=await query<{id:string;kind:string;booking_id:string;created_at:Date;read_at:Date|null}>(`
    SELECT id::text,kind,booking_id,created_at,read_at FROM pro_events
    WHERE recipient_id=$1 AND dismissed_at IS NULL ORDER BY id DESC LIMIT 100`,[user]);
  return rows.map(row=>({id:row.id,kind:"order",title:eventTitles[row.kind]||"Задание обновилось",
    body:"Задание № "+row.booking_id,created:parseDate(row.created_at),unread:row.read_at===null}));
}
