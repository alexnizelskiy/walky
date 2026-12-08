"use client";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

interface Item { id:string; label:string }
type Props = {executors:{id:string;name:string|null}[];orders:Item[];completed?:Item[];receipts:(Item&{url:string})[];incidents:{id:string;message:string;booking_id:string}[];referrals:Item[]};
const control="w-full rounded-lg border border-border bg-background px-3 py-2";
const card="grid gap-3 rounded-2xl border border-border bg-card p-5";
const button="justify-self-start rounded-lg bg-brand-600 px-4 py-2 text-white disabled:opacity-50";

function OrderSelect({items}:{items:Item[]}){
  return <label>Заказ<select className={control} name="bookingId" required>
    <option value="">Выберите заказ</option>
    {items.map(item=><option key={item.id} value={item.id}>{item.label||item.id}</option>)}
  </select></label>;
}
export function PilotForms({executors,orders,completed,receipts,incidents,referrals}:Props){
  const router=useRouter();
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  async function submit(event:FormEvent<HTMLFormElement>,type:string){
    event.preventDefault();
    const form=event.currentTarget;
    const data:Record<string,unknown>=Object.fromEntries(new FormData(form));
    if(type==="jobs"){
      for(const key of ["lat","lng","publicLat","publicLng","fee"])data[key]=Number(data[key]);
      for(const key of ["startAt","endAt"])data[key]=String(data[key])+":00+03:00";
    }
    setBusy(true);setMessage("");
    try{
      const response=await fetch("/api/pro/pilot/"+type,{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)
      });
      const result=await response.json();
      if(!response.ok)throw new Error(result.error);
      form.reset();
      setMessage(type==="payout"?"Подтверждение перевода сохранено.":"Сохранено.");
      router.refresh();
    }catch(error){setMessage(error instanceof Error?error.message:"Не удалось сохранить.");}
    finally{setBusy(false);}
  }
  return <div className="mt-5 grid gap-4">
    <p role="status" className="min-h-6 text-sm">{message}</p>
    <form className={card} onSubmit={event=>submit(event,"access")}>
      <h2 className="font-bold">Допуск исполнителя</h2>
      <label>Исполнитель<select name="executorId" className={control} required><option value="">Выберите исполнителя</option>
        {executors.map(person=><option value={person.id} key={person.id}>{person.name||person.id}</option>)}</select></label>
      <label>Район<input className={control} name="district" maxLength={90} required/></label>
      <label>Услуга<select className={control} name="service"><option value="vygul">Выгул</option><option value="peredergka">Передержка</option></select></label>
      <button className={button} disabled={busy||!executors.length}>Выдать допуск</button>
    </form>
    <form className={card} onSubmit={event=>submit(event,"jobs")}>
      <h2 className="font-bold">Опубликовать оплаченный заказ</h2>
      <OrderSelect items={orders}/>
      <label>Район<input className={control} name="district" maxLength={90} required/></label>
      <div className="grid gap-3 sm:grid-cols-2">
        {([["publicLat","Широта района"],["publicLng","Долгота района"],["lat","Широта места встречи"],["lng","Долгота места встречи"]] as const).map(([key,label])=>
          <label key={key}>{label}<input className={control} name={key} type="number" step="any" required/></label>)}
        <label>Начало по Москве<input className={control} type="datetime-local" name="startAt" required/></label>
        <label>Окончание по Москве<input className={control} type="datetime-local" name="endAt" required/></label>
      </div>
      <label>Вознаграждение, ₽<input className={control} type="number" name="fee" min={1} max={100000} required/></label>
      <button className={button} disabled={busy||!orders.length}>Опубликовать</button>
    </form>
    {incidents.length>0&&<section className="grid gap-2"><h2 className="font-bold">Открытые обращения</h2>{incidents.map(incident=>
      <form className={card} key={incident.id} onSubmit={event=>submit(event,"incident")}>
        <input type="hidden" name="incidentId" value={incident.id}/>
        <p className="text-sm text-muted-foreground">Задание № {incident.booking_id}</p><p>{incident.message}</p>
        <label>Ответ исполнителю<textarea className={control} name="resolution" required minLength={3} maxLength={1000}/></label>
        <button className={button} disabled={busy}>Ответить и закрыть</button>
      </form>)}</section>}
    {referrals.length>0&&<form className={card} onSubmit={event=>submit(event,"referral")}>
      <h2 className="font-bold">Проверка приглашения</h2>
      <p className="text-sm text-muted-foreground">Сверьте анкеты участников и подтвердите, что это разные исполнители.</p>
      <label>Приглашённый и пригласивший<select className={control} name="inviteeId" required><option value="">Выберите приглашение</option>
        {referrals.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
      <button className={button} disabled={busy}>Подтвердить приглашение</button>
    </form>}
    {receipts.length>0&&<section className="grid gap-2"><h2 className="font-bold">Чеки на проверке</h2>{receipts.map(receipt=>
      <form className={card} key={receipt.id} onSubmit={event=>submit(event,"receipt")}>
        <input type="hidden" name="bookingId" value={receipt.id}/>
        <a className="text-primary underline" target="_blank" rel="noopener noreferrer" href={receipt.url}>{receipt.label} · Открыть чек ФНС</a>
        <button className={button} disabled={busy}>Подтвердить проверку</button>
      </form>)}</section>}
    {completed&&<form className={card} onSubmit={event=>submit(event,"payout")}>
      <h2 className="font-bold">Зарегистрировать подтверждённый перевод</h2>
      <OrderSelect items={completed}/>
      <label>Идентификатор перевода<input className={control} name="transferRef" minLength={4} maxLength={100} required/></label>
      <button className={button} disabled={busy||!completed.length}>Сохранить запись</button>
    </form>}
  </div>;
}
