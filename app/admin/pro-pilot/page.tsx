import Link from "next/link";
import { notFound } from "next/navigation";
import { getCurrentUser, isStaff } from "@/lib/auth";
import { query } from "@/lib/db";
import { PilotForms } from "./pilot-forms";

export const metadata={title:"Пилот Walky Pro",robots:{index:false,follow:false}};
export default async function PilotPage(){
  const user=await getCurrentUser();
  if(!isStaff(user))notFound();
  const [executors,orders,completed,receipts,incidents,referrals]=await Promise.all([
    query<{id:string;name:string|null}>("SELECT id,name FROM users WHERE role='executor' ORDER BY name NULLS LAST LIMIT 200"),
    query<{id:string;label:string}>(
      `SELECT b.id,concat_ws(' · ',b.data->>'title',b.data->>'street') AS label FROM bookings b
       WHERE b.paid AND b.status='searching' AND b.assignee_id IS NULL AND b.data->>'service' IN ('vygul','peredergka')
         AND NOT EXISTS (SELECT 1 FROM pro_jobs p WHERE p.booking_id=b.id)
       ORDER BY b.created_at DESC LIMIT 200`
    ),
    query<{id:string;label:string}>(`SELECT b.id,concat_ws(' · ',b.data->>'title',p.fee||' ₽') AS label
      FROM bookings b JOIN pro_jobs p ON p.booking_id=b.id WHERE b.status='done' AND p.report IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM payouts w WHERE w.booking_id=b.id) ORDER BY p.finished_at DESC LIMIT 200`),
    query<{id:string;label:string;url:string}>(`SELECT r.booking_id AS id,concat_ws(' · ',u.name,(r.amount/100)||' ₽') AS label,r.url
      FROM pro_receipts r JOIN users u ON u.id=r.executor_id WHERE r.reviewed_at IS NULL ORDER BY r.created_at LIMIT 100`),
    query<{id:string;message:string;booking_id:string}>("SELECT id,message,booking_id FROM pro_incidents WHERE resolved_at IS NULL ORDER BY created_at LIMIT 100"),
    query<{id:string;label:string}>(`SELECT r.invitee_id AS id,concat_ws(' · ',guest.name,sponsor.name) AS label
      FROM pro_referrals r JOIN users guest ON guest.id=r.invitee_id JOIN users sponsor ON sponsor.id=r.sponsor_id
      WHERE r.approved_at IS NULL ORDER BY r.created_at LIMIT 100`)
  ]);
  return <main className="container-page max-w-3xl py-10">
    <Link href="/admin" className="text-primary underline">В панель управления</Link>
    <h1 className="mt-4 text-2xl font-bold">Пилот Walky Pro</h1>
    <PilotForms executors={executors} orders={orders} completed={user?.role==="admin"?completed:undefined} receipts={receipts} incidents={incidents} referrals={referrals}/>
  </main>;
}
