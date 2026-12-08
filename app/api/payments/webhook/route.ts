import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getPayment } from "@/lib/yookassa";

/** ЮKassa notifications: mark a booking paid on success. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    event?: string;
    object?: { id?: string; status?: string; metadata?: { booking_id?: string; subscription_id?: string } };
  } | null;

  if (!body?.object?.id || !/^[a-zA-Z0-9-]{1,80}$/.test(body.object.id)) return NextResponse.json({ ok: true });

  if (body.event === "payment.succeeded") {
    // Verify against the API (don't trust the payload blindly)
    const verified = await getPayment(body.object.id);
    if(!verified)return NextResponse.json({ok:false},{status:503});
    const status=verified.status;
    const meta=verified.metadata??{};
    if(status==="succeeded" && meta.booking_id && verified.amount?.currency==="RUB"){
      await query(`UPDATE bookings SET paid=true WHERE id=$1 AND payment_id=$2 AND total=$3 AND NOT paid`,
        [meta.booking_id,verified.id,Number(verified.amount.value)]);
    }
    // subscription first payment saved a card → store it for recurring charges
    const savedMethodId = verified.payment_method?.saved ? verified.payment_method.id : null;
    if (status === "succeeded" && meta.subscription_id && meta.booking_id && savedMethodId) {
      await query(`UPDATE subscriptions s SET payment_method_id=$1 FROM bookings b
        WHERE s.id=$2 AND b.id=$3 AND b.payment_id=$4 AND b.user_id=s.user_id AND b.paid`,
        [savedMethodId,meta.subscription_id,meta.booking_id,verified.id]);
    }
  }

  return NextResponse.json({ ok: true });
}
