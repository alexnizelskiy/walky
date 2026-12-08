import { NextResponse } from "next/server";
import { getCurrentUser, isAdmin, isStaff, newId } from "@/lib/auth";
import { query, queryOne } from "@/lib/db";
import { referrals,linkReferral,claimReferral } from "@/lib/pro-referrals";
import { changeJob, inbox, jobs, savePoints, track, wallet } from "@/lib/executor-pro";

type Context = { params: Promise<{parts:string[]}> };
const reply = (data:object,status=200) => NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
const error = (message:string,status:number) => reply({error:message,...([401,403].includes(status)?{login:"/cabinet"}:{})},status);
const denied = () => error("Нужна учётная запись Walky с доступом исполнителя",403);
const validPoint = (lat:unknown,lng:unknown) => typeof lat==="number" && typeof lng==="number" &&
  Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat)<=85 && Math.abs(lng)<=180;

export async function GET(_request:Request,{params}:Context){
  const [resource,id]= (await params).parts;
  if(resource==="map-config")return reply({tilesKey:process.env.WALKY_2GIS_TILES_KEY||""});
  const user=await getCurrentUser();
  if(!user)return error("Войдите в Walky",401);
  if(resource==="report"&&id){
    const order=await queryOne<{report:unknown;service:string}>(`SELECT p.report,b.data->>'service' AS service
      FROM pro_jobs p JOIN bookings b ON b.id=p.booking_id
      WHERE b.id=$1 AND (b.user_id=$2 OR b.assignee_id=$2) AND b.status='done' AND p.report IS NOT NULL`,[id,user.id]);
    return order?reply({...order,...await track(id)}):error("Отчёт не найден",404);
  }
  if(resource==="notifications")return reply({items:await inbox(user.id)});
  if(user.role!=="executor")return denied();
  if(resource==="referrals")return reply(await referrals(user.id));
  if(resource==="incidents"){
    const items=await query("SELECT id,booking_id,message,created_at,resolution,resolved_at FROM pro_incidents WHERE executor_id=$1 ORDER BY created_at DESC LIMIT 50",[user.id]);
    return reply({items});
  }
  if(resource==="state"){
    const [available,account,items]=await Promise.all([jobs(user.id),wallet(user.id),inbox(user.id)]);
    return reply({live:true,portal:"/cabinet",jobs:available,account,profile:{id:user.id,name:user.name||"Исполнитель Walky",payment:""},unread:items.filter(item=>item.unread).length});
  }
  return error("Действие недоступно",404);
}

export async function POST(request:Request,{params}:Context){
  const [resource,id,action]=(await params).parts;
  if(!request.headers.get("content-type")?.startsWith("application/json"))return error("Ожидается JSON",415);
  const origin=request.headers.get("origin");
  if(origin&&origin!==new URL(request.url).origin)return error("Запрос отклонён",403);
  const user=await getCurrentUser();
  if(!user)return error("Войдите в Walky",401);
  const raw=await request.text();
  if(raw.length>32000)return error("Запрос слишком большой",413);
  let data;
  try{data=JSON.parse(raw);}catch{return error("Некорректный запрос",400);}
  if(!data||typeof data!=="object"||Array.isArray(data))return error("Некорректный запрос",400);

  if(resource==="notifications"){
    if(!["read","readAll","dismiss"].includes(data.action))return error("Действие недоступно",400);
    if(data.action==="readAll"){
      if(!data.kind||data.kind==="order")await query("UPDATE pro_events SET read_at=now() WHERE recipient_id=$1 AND read_at IS NULL",[user.id]);
    }else if(typeof data.id==="string"&&/^\d{1,18}$/.test(data.id)){
      await query(data.action==="dismiss"
        ?"UPDATE pro_events SET dismissed_at=now() WHERE recipient_id=$1 AND id=$2"
        :"UPDATE pro_events SET read_at=COALESCE(read_at,now()) WHERE recipient_id=$1 AND id=$2",[user.id,data.id]);
    }
    return reply({items:await inbox(user.id)});
  }

  if(resource==="pilot"){
    if(!isStaff(user))return denied();
    if(id==="referral"){
      const approved=await queryOne(`UPDATE pro_referrals SET approved_at=COALESCE(approved_at,now())
        WHERE invitee_id=$1 AND EXISTS (SELECT 1 FROM sitter_applications a WHERE a.user_id=$1 AND a.status='approved')
        RETURNING invitee_id`,[String(data.inviteeId??"")]);
      return approved?reply({ok:true}):error("Приглашение не найдено или исполнитель ещё не прошёл проверку",404);
    }
    if(id==="incident"){
      const resolution=String(data.resolution??"").trim();
      if(resolution.length<3||resolution.length>1000)return error("Укажите решение по обращению",422);
      const closed=await queryOne(`WITH closed AS (
        UPDATE pro_incidents SET resolution=$2,resolved_by=$3,resolved_at=now() WHERE id=$1 AND resolved_at IS NULL
        RETURNING id,booking_id,executor_id
      ), event AS (INSERT INTO pro_events(booking_id,recipient_id,kind) SELECT booking_id,executor_id,'incident' FROM closed)
      SELECT id FROM closed`,[String(data.incidentId??""),resolution,user.id]);
      return closed?reply({ok:true}):error("Обращение уже закрыто или не найдено",409);
    }
    if(id==="receipt"){
      const receipt=await queryOne(`UPDATE pro_receipts SET reviewed_at=COALESCE(reviewed_at,now()),reviewed_by=COALESCE(reviewed_by,$2)
        WHERE booking_id=$1 RETURNING booking_id`,[String(data.bookingId??""),user.id]);
      return receipt?reply({ok:true}):error("Чек не найден",404);
    }
    if(id==="payout"){
      if(!isAdmin(user))return denied();
      const ref=String(data.transferRef??"").trim();
      if(!/^[a-zA-Z0-9._-]{4,100}$/.test(ref))return error("Укажите идентификатор подтверждённого банковского перевода",422);
      const saved=await queryOne(`INSERT INTO payouts(id,executor_id,amount,note,created_by,booking_id,transfer_ref)
        SELECT $2,b.assignee_id,p.fee,'Подтверждено оператором', $3,b.id,$4
        FROM pro_jobs p JOIN bookings b ON b.id=p.booking_id
        WHERE b.id=$1 AND b.status='done' AND b.assignee_id IS NOT NULL AND p.report IS NOT NULL
        ON CONFLICT DO NOTHING RETURNING id`,[String(data.bookingId??""),newId(),user.id,ref]);
      return saved?reply({ok:true}):error("Перевод уже зарегистрирован или для заказа ещё нет отчёта",409);
    }
    const district=String(data.district??"").trim().slice(0,90);
    if(!district)return error("Укажите район",422);
    if(id==="access"){
      if(!["vygul","peredergka"].includes(data.service))return error("Укажите поддерживаемую услугу",422);
      const saved=await queryOne(`INSERT INTO pro_executor_access(executor_id,district,service)
        SELECT id,$2,$3 FROM users WHERE id=$1 AND role='executor'
        ON CONFLICT(executor_id,district,service) DO UPDATE SET district=excluded.district RETURNING executor_id`,
        [String(data.executorId??""),district,data.service]);
      return saved?reply({ok:true}):error("Исполнитель не найден",404);
    }
    if(id==="jobs"){
      const fee=data.fee, start=new Date(data.startAt), end=new Date(data.endAt);
      if(!Number.isSafeInteger(fee)||fee<=0||fee>100000||!validPoint(data.lat,data.lng)||!validPoint(data.publicLat,data.publicLng)||
        !Number.isFinite(+start)||!Number.isFinite(+end)||start<=new Date()||end<=start||
        (Math.abs(data.lat-data.publicLat)<.001&&Math.abs(data.lng-data.publicLng)<.001))
        return error("Проверьте время, ставку и отдельную точку района",422);
      const saved=await queryOne(`INSERT INTO pro_jobs(booking_id,district,public_lat,public_lng,lat,lng,fee,start_at,end_at)
        SELECT id,$2,$3,$4,$5,$6,$7,$8,$9 FROM bookings WHERE id=$1 AND paid
          AND assignee_id IS NULL AND status='searching' AND data->>'service' IN ('vygul','peredergka')
        ON CONFLICT(booking_id) DO NOTHING RETURNING booking_id`,
        [String(data.bookingId??""),district,data.publicLat,data.publicLng,data.lat,data.lng,fee,start.toISOString(),end.toISOString()]);
      return saved?reply({ok:true}):error("Нужен свободный оплаченный заказ, ещё не опубликованный в пилоте",409);
    }
    return error("Действие недоступно",404);
  }

  if(user.role!=="executor")return denied();
  if(resource==="referrals"){
    if(id==="claim")return reply({claimed:await claimReferral(user.id)});
    if(id==="link"){
      const linked=await linkReferral(user.id,String(data.code??"").trim().toUpperCase());
      return linked?reply({ok:true}):error("Код недоступен для этого аккаунта",422);
    }
  }
  if(resource==="receipts"){
    let url:URL;
    try{url=new URL(String(data.url??""));}catch{return error("Укажите ссылку на чек из «Мой налог»",422);}
    if(url.origin!=="https://lknpd.nalog.ru"||url.username||url.password||
      !/^\/api\/v1\/receipt\/[\w-]+\/[\w-]+\/(print|json)\/?$/.test(url.pathname)){
      return error("Укажите ссылку на чек из «Мой налог»",422);
    }
    url.search="";url.hash="";url.pathname=url.pathname.replace(/\/(json|print)\/?$/,"/print");
    const saved=await queryOne(`INSERT INTO pro_receipts(booking_id,executor_id,url,amount)
      SELECT p.booking_id,$1,$3,p.fee*100 FROM pro_jobs p JOIN bookings b ON b.id=p.booking_id
      JOIN payouts w ON w.booking_id=b.id AND w.executor_id=$1 AND w.amount=p.fee
      WHERE p.booking_id=$2 AND b.assignee_id=$1 AND b.status='done' AND p.report IS NOT NULL
      ON CONFLICT DO NOTHING RETURNING booking_id`,[user.id,String(data.bookingId??""),url.href]);
    return saved?reply({ok:true}):error("Нужна подтверждённая выплата или чек уже добавлен",409);
  }
  if(resource!=="jobs"||!id||!action)return error("Действие недоступно",404);
  if(action==="incident"){
    const message=String(data.message??"").trim();
    if(message.length<5||message.length>2000)return error("Опишите ситуацию",422);
    const opened=await queryOne(`INSERT INTO pro_incidents(id,booking_id,executor_id,message)
      SELECT $3,b.id,$1,$4 FROM bookings b JOIN pro_jobs p ON p.booking_id=b.id
      WHERE b.id=$2 AND b.assignee_id=$1 AND b.status IN ('assigned','in_progress','done')
      RETURNING id`,[user.id,id,newId(),message]);
    return opened?reply(opened):error("Задание не найдено",404);
  }
  if(action==="points"){
    const points=data.points;
    if(!Array.isArray(points)||!points.length||points.length>100||!points.every(point=>point&&validPoint(point.lat,point.lng)&&
      typeof point.id==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(point.id)&&
      Number.isSafeInteger(point.time)&&point.time>=0&&point.time<=Date.now()+10000)){
      return error("Некорректные GPS-координаты",422);
    }
    const result=await savePoints(user.id,id,points);
    return result?reply(result):error("Активный выгул не найден",409);
  }
  if(!["reserve","start","cancel","finish"].includes(action))return error("Действие недоступно",404);
  let report;
  if(action==="finish"){
    const order=await queryOne<{service:string;status:string}>(`SELECT b.data->>'service' AS service,b.status FROM bookings b
      JOIN pro_jobs p ON p.booking_id=b.id WHERE b.id=$1 AND b.assignee_id=$2`,[id,user.id]);
    if(!order)return error("Задание не найдено",404);
    if(order.status==="done")return reply({ok:true});
    const count=order.service==="vygul"?3:4;
    const checks=Array.from({length:count},(_,index)=>data.checks?.[index]);
    if(checks.some(value=>!["yes","no","na"].includes(value)))return error("Отметьте каждый пункт ухода",422);
    report={checks,note:String(data.note??"").trim().slice(0,2000)};
  }
  const changed=await changeJob(user.id,id,action,report);
  if(changed)return reply({ok:true});
  if(action==="reserve"||action==="start"){
    const already=await queryOne(`SELECT b.id FROM bookings b JOIN pro_jobs p ON p.booking_id=b.id
      WHERE b.id=$1 AND b.assignee_id=$2 AND b.status=$3`,[id,user.id,action==="reserve"?"assigned":"in_progress"]);
    if(already)return reply({ok:true});
  }
  return error("Задание уже изменилось или недоступно",409);
}
