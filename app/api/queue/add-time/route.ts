// app/api/queue/add-time/route.ts
import { NextResponse } from "next/server";
import { verifySession } from "@/lib/auth";
import { cookies } from "next/headers";
import { extendOrderTime } from "@/lib/extendTime";



// ⭐ Verify HMAC signed cookie — format: <payload_json>.<hmac_signature>


export async function POST(request: Request) {
  // 1. Cek auth — verify HMAC signed cookie
  const cookieStore = await cookies();
  const signedValue = cookieStore.get("auth_session")?.value;

  if (!signedValue) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const session = verifySession(signedValue, process.env.AUTH_SECRET!);
  if (!session) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  // ⭐ Cek role — cuma superadmin yang boleh nambah waktu
  if (session.role !== "superadmin") {
    return NextResponse.json(
      { message: "Forbidden — cuma admin yang bisa" },
      { status: 403 }
    );
  }

  // 2. Ambil body
  const { order_id, add_minutes } = await request.json();

  if (!order_id || typeof add_minutes !== "number" || add_minutes <= 0) {
    return NextResponse.json(
      { message: "order_id dan add_minutes (angka > 0) wajib diisi" },
      { status: 400 }
    );
  }

  const r = await extendOrderTime(order_id, add_minutes);
  if (!r.ok) {
    console.error("[AddTime] error:", r.message);
    return NextResponse.json({ message: r.message }, { status: r.message === "Order tidak ditemukan" ? 404 : 500 });
  }
  return NextResponse.json({
    success: true,
    new_estimated_end_at: r.estimated_end_at,
    new_schedule_date: r.schedule_date,
    new_schedule_time: r.schedule_time,
  });
}