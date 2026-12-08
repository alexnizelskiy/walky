import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { queryOne } from "@/lib/db";
import { track } from "@/lib/executor-pro";

type Report = {service:string;pet:string|null;report:{checks:string[];note:string};started_at:Date;finished_at:Date};
const labels = {yes:"Да",no:"Нет",na:"Не требовалось"};
export const metadata={title:"Отчёт Walky",robots:{index:false,follow:false}};

export default async function ReportPage({params}:{params:Promise<{id:string}>}){
  const user=await getCurrentUser();
  if(!user)redirect("/cabinet");
  const {id}=await params;
  const item=await queryOne<Report>(`SELECT p.report,p.started_at,p.finished_at,b.data->>'service' AS service,
    b.data#>>'{pet,name}' AS pet FROM pro_jobs p JOIN bookings b ON b.id=p.booking_id
    WHERE b.id=$1 AND b.user_id=$2 AND b.status='done' AND p.report IS NOT NULL`,[id,user.id]);
  if(!item)notFound();
  const walk=item.service==="vygul";
  const duration=Math.max(0,Math.round((+new Date(item.finished_at)-+new Date(item.started_at))/60000));
  const {points,meters}=walk?await track(id):{points:[],meters:0};
  const checks=walk?["Помыли лапы","Покормили","Сходила в туалет"]:
    ["Покормили","Дали свежую воду","Погуляли","Питомец передан владельцу"];
  return <main className="container-page max-w-xl py-10">
    <Link className="text-primary underline" href="/cabinet">В кабинет</Link>
    <h1 className="mt-4 text-2xl font-bold">Отчёт о задании{item.pet&&" · "+item.pet}</h1>
    <p className="mt-2 text-sm">Продолжительность {duration} мин</p>
    {walk&&<p className="mt-2 text-sm">{points.length>1?`По GPS — ${(meters/1000).toLocaleString("ru-RU",{maximumFractionDigits:2})} км`:"Данных GPS недостаточно для расчёта маршрута"}</p>}
    <dl className="mt-5 grid gap-3 rounded-2xl border border-border bg-card p-5">
      {checks.map((check,index)=><div key={check} className="flex justify-between gap-4"><dt>{check}</dt>
        <dd>{labels[item.report.checks[index] as keyof typeof labels]||"—"}</dd></div>)}
    </dl>
    {item.report.note&&<p className="mt-5 whitespace-pre-wrap [overflow-wrap:anywhere]">{item.report.note}</p>}
  </main>;
}
