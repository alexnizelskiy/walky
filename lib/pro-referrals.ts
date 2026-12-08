import {randomBytes} from "node:crypto";
import {query,queryOne,withExecutorLock} from "@/lib/db";

function rules(){
  const target=Number(process.env.WALKY_REFERRAL_TARGET);
  const days=Number(process.env.WALKY_REFERRAL_DAYS);
  const amount=Number(process.env.WALKY_REFERRAL_AMOUNT);
  if(!Number.isSafeInteger(target)||target<1||target>100||!Number.isSafeInteger(days)||days<1||days>365||
     !Number.isSafeInteger(amount)||amount<1||amount>100000)return null;
  return {target,days,amount:amount*100};
}

const progress=`(SELECT count(*)::int FROM bookings b JOIN pro_jobs p ON p.booking_id=b.id
  WHERE b.assignee_id=r.invitee_id AND b.status='done' AND b.paid AND b.user_id NOT IN (r.sponsor_id,r.invitee_id)
    AND p.finished_at BETWEEN r.created_at AND r.deadline AND p.report IS NOT NULL)`;

export async function referrals(executor:string){
  const program=rules();
  if(!program)return {enabled:false};
  await query(`INSERT INTO pro_referral_codes(executor_id,code) VALUES($1,$2) ON CONFLICT DO NOTHING`,
    [executor,randomBytes(5).toString("hex").toUpperCase()]);
  const code=await queryOne<{code:string}>("SELECT code FROM pro_referral_codes WHERE executor_id=$1",[executor]);
  const rows=await query<{inbound:boolean;name:string;target:number;deadline:Date;completed:number;amount:number;approved_at:Date|null;credited_at:Date|null}>(`
    SELECT r.invitee_id=$1 AS inbound,COALESCE(u.name,'Исполнитель Walky') AS name,
      r.deadline,r.target,r.amount,r.approved_at,r.credited_at,${progress} AS completed
    FROM pro_referrals r JOIN users u ON u.id=CASE WHEN r.invitee_id=$1 THEN r.sponsor_id ELSE r.invitee_id END
    WHERE $1 IN (r.invitee_id,r.sponsor_id) ORDER BY r.created_at DESC`,[executor]);
  return {enabled:true,code:code?.code,rules:program,received:rows.reduce((sum,row)=>sum+(row.credited_at?row.amount:0),0),
    inbound:rows.some(row=>row.inbound),invites:rows.map(row=>({
      name:row.name,inbound:row.inbound,target:row.target,completed:row.completed,deadline:+new Date(row.deadline),
      status:row.credited_at?"paid":row.approved_at&&row.completed>=row.target?"ready":+new Date(row.deadline)<Date.now()?"expired":"progress"
    }))};
}

export async function linkReferral(invitee:string,code:string){
  const program=rules();
  if(!program||! /^[A-F0-9]{10}$/.test(code))return null;
  return withExecutorLock(invitee,async run=>{
    const result=await run(`INSERT INTO pro_referrals(invitee_id,sponsor_id,deadline,target,amount)
      SELECT $1,c.executor_id,now()+($3::int * interval '1 day'),$4,$5 FROM pro_referral_codes c
      JOIN users sponsor ON sponsor.id=c.executor_id AND sponsor.role='executor'
      WHERE c.code=$2 AND c.executor_id<>$1
        AND NOT EXISTS(SELECT 1 FROM pro_referrals r WHERE r.invitee_id=c.executor_id AND r.sponsor_id=$1)
        AND NOT EXISTS(SELECT 1 FROM bookings b JOIN pro_jobs p ON p.booking_id=b.id WHERE b.assignee_id=$1)
        AND EXISTS(SELECT 1 FROM sitter_applications s WHERE s.user_id=$1 AND s.status='approved')
      ON CONFLICT DO NOTHING RETURNING invitee_id`,[invitee,code,program.days,program.target,program.amount]);
    return result.rows[0]??null;
  });
}

export async function claimReferral(executor:string) {
  if(!rules())return 0;
  const rows=await query<{amount:number}>(`UPDATE pro_referrals r SET credited_at=now()
    WHERE $1 IN (r.invitee_id,r.sponsor_id) AND r.approved_at IS NOT NULL AND r.credited_at IS NULL AND ${progress}>=r.target
    RETURNING amount`,[executor]);
  return rows.reduce((sum,row)=>sum+row.amount,0);
}
