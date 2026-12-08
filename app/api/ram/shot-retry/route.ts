// app/api/ram/shot-retry/route.ts — tombol "Ambil foto lagi" di card (foto bukti gagal). Bot memotret tanpa join ulang.
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSession, isSuperadmin } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = getSession(request);
  if (!session) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const orderId = typeof body.order_id === "string" ? body.order_id.trim() : "";
  const { data: order } = await supabaseAdmin
    .from("joki_orders")
    .select("order_id, joki_name, ram_join_status")
    .eq("order_id", orderId)
    .maybeSingle();
  if (!order) return NextResponse.json({ success: false, message: "Order tidak ditemukan" }, { status: 404 });
  if (order.joki_name !== session.username && !isSuperadmin(session))
    return NextResponse.json({ success: false, message: "Bukan order kamu" }, { status: 403 });
  if (order.ram_join_status !== "joined")
    return NextResponse.json({ success: false, message: "Akun belum tercatat masuk game" }, { status: 409 });
  await supabaseAdmin
    .from("joki_orders")
    .update({ ram_shot_requested_at: new Date().toISOString(), ram_shot_error: null })
    .eq("order_id", orderId);
  return NextResponse.json({ success: true });
}
