import { NextResponse } from "next/server";
import { query, queryOne } from "@/lib/db";
import { getCurrentUser, isStaff } from "@/lib/auth";
import { notifyBookingStatus } from "@/lib/notify";

const STATUSES = ["searching", "assigned", "in_progress", "done", "cancelled"];

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!isStaff(user)) return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });

  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as { status?: string; assigneeId?: string | null };

  const pilot=await queryOne("SELECT booking_id FROM pro_jobs WHERE booking_id=$1",[id]);
  if(pilot){
    if(body.status!=="cancelled"||body.assigneeId!==undefined){
      return NextResponse.json({ok:false,error:"open_walky_pro"},{status:409});
    }
    const changed=await queryOne(`WITH changed AS (
      UPDATE bookings SET status='cancelled' WHERE id=$1 AND status IN ('searching','assigned','in_progress')
      RETURNING id,user_id,assignee_id
    ), events AS (
      INSERT INTO pro_events(booking_id,recipient_id,kind)
      SELECT id,user_id,'cancelled' FROM changed
      UNION ALL SELECT id,assignee_id,'cancelled' FROM changed WHERE assignee_id IS NOT NULL
    ) SELECT id FROM changed`,[id]);
    return changed?NextResponse.json({ok:true}):NextResponse.json({ok:false,error:"not_cancellable"},{status:409});
  }
  if (body.status !== undefined) {
    if (!STATUSES.includes(body.status)) {
      return NextResponse.json({ ok: false, error: "bad_status" }, { status: 422 });
    }
    await query("UPDATE bookings SET status = $1 WHERE id = $2", [body.status, id]);
    // SMS the client on status change (dev logs; needs SMSC in prod)
    notifyBookingStatus(id, body.status).catch(() => {});
  }

  if (body.assigneeId !== undefined) {
    await query("UPDATE bookings SET assignee_id = $1 WHERE id = $2", [body.assigneeId || null, id]);
    if (body.assigneeId) {
      await query("UPDATE bookings SET status = 'assigned' WHERE id = $1 AND status = 'searching'", [id]);
    }
  }

  return NextResponse.json({ ok: true });
}
