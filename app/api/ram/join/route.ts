// app/api/ram/join/route.ts — tombol "Join Game" di card: masukkan akun card ke antrean join RAM.
// Body: { order_id }. Pemilik card (joki_name) atau superadmin.
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSession, isSuperadmin } from "@/lib/auth";
import { loadGames, loadRamUsernames, queueJoin } from "@/lib/ramJoin";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = getSession(request);
  if (!session) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  let body: { order_id?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Body tidak valid" }, { status: 400 });
  }
  const orderId = typeof body.order_id === "string" ? body.order_id.trim() : "";
  if (!orderId) return NextResponse.json({ success: false, message: "order_id wajib" }, { status: 400 });

  const { data: order, error } = await supabaseAdmin
    .from("joki_orders")
    .select("order_id, product, roblox_username, rf_slot, joki_name, completed")
    .eq("order_id", orderId)
    .maybeSingle();
  if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  if (!order || order.completed) return NextResponse.json({ success: false, message: "Order tidak ditemukan" }, { status: 404 });
  if (order.joki_name !== session.username && !isSuperadmin(session))
    return NextResponse.json({ success: false, message: "Bukan order kamu" }, { status: 403 });

  const [games, ram] = await Promise.all([loadGames(), loadRamUsernames()]);
  if (!ram.fresh)
    return NextResponse.json(
      { success: false, message: "Daftar akun RAM belum terbaru — pastikan bot & RAM di PC menyala" },
      { status: 503 },
    );

  const r = await queueJoin(order, "button", { games, ramUsernames: ram.usernames, requestedBy: session.username });
  if (!r.ok) return NextResponse.json({ success: false, code: r.code, message: r.message }, { status: r.code === "error" ? 500 : 409 });
  return NextResponse.json({ success: true, job_id: r.job_id, game: r.game, place_id: r.place_id });
}
