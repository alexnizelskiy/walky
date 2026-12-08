import { NextResponse } from "next/server";
import { query, queryOne } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });

  const { id } = await params;
  const pilot = await queryOne(
    "SELECT b.id FROM bookings b JOIN pro_jobs p ON p.booking_id=b.id WHERE b.id=$1 AND b.user_id=$2",[id,user.id]
  );
  if (pilot) {
    const changed=await queryOne(`WITH changed AS (
      UPDATE bookings SET status='cancelled' WHERE id=$1 AND user_id=$2 AND status IN ('searching','assigned')
      RETURNING id,assignee_id
    ), sent AS (
      INSERT INTO pro_events(booking_id,recipient_id,kind)
      SELECT id,assignee_id,'cancelled' FROM changed WHERE assignee_id IS NOT NULL
    ) SELECT id FROM changed`,[id,user.id]);
    return changed?NextResponse.json({ok:true}):NextResponse.json({ok:false,error:"not_cancellable"},{status:409});
  }
  await query("DELETE FROM bookings WHERE id=$1 AND user_id=$2 AND NOT EXISTS (SELECT 1 FROM pro_jobs WHERE booking_id=$1)",[id,user.id]);
  return NextResponse.json({ ok: true });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });

  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as {
    action?: "reschedule" | "cancel_subscription";
    date?: string;
    time?: string;
  };

  if (await queryOne("SELECT b.id FROM bookings b JOIN pro_jobs p ON p.booking_id=b.id WHERE b.id=$1 AND b.user_id=$2",[id,user.id])) {
    return NextResponse.json({ok:false,error:"contact_operator"}, {status:409});
  }
  const row = await queryOne<{ data: unknown; status: string }>(
    "SELECT data, status FROM bookings WHERE id = $1 AND user_id = $2",
    [id, user.id]
  );
  if (!row) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  if (row.status === "done" || row.status === "cancelled") {
    return NextResponse.json({ ok: false, error: "not_editable" }, { status: 409 });
  }

  const data = (typeof row.data === "string" ? JSON.parse(row.data) : row.data) as Record<string, unknown>;

  if (body.action === "reschedule") {
    if (!body.date || !body.time) {
      return NextResponse.json({ ok: false, error: "bad_slot" }, { status: 422 });
    }
    data.date = body.date;
    data.time = body.time;
  } else if (body.action === "cancel_subscription") {
    // прекращаем регулярность: следующая уборка не будет создана
    data.subscription = "none";
    await query("UPDATE bookings SET recurring_spawned = true WHERE id = $1", [id]);
  } else {
    return NextResponse.json({ ok: false, error: "bad_action" }, { status: 422 });
  }

  await query("UPDATE bookings SET data = $1 WHERE id = $2", [JSON.stringify(data), id]);
  return NextResponse.json({ ok: true });
}
