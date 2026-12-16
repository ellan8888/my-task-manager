// app/api/kaitun/route.ts — Kaitun Anime Pixel Legends di kartu jokian.
//   GET  ?order_id=                       → { plan, last_request }
//   POST { order_id, request, notify }    → simpan permintaan; bot di PC menjalankannya (±30 dtk)
// Superadmin: semua order. Penjoki lain: hanya order miliknya.
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSession, isSuperadmin } from "@/lib/auth";

export const dynamic = "force-dynamic";

async function allowed(request: Request, orderId: string) {
  const session = getSession(request);
  if (!session) return { error: NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 }) };
  const { data: order } = await supabaseAdmin
    .from("joki_orders")
    .select("order_id, joki_name")
    .eq("order_id", orderId)
    .maybeSingle();
  if (!order) return { error: NextResponse.json({ success: false, message: "Order tidak ditemukan" }, { status: 404 }) };
  if (!isSuperadmin(session) && (order.joki_name || "").toLowerCase() !== session.username.toLowerCase())
    return { error: NextResponse.json({ success: false, message: "Bukan order kamu" }, { status: 403 }) };
  return { session };
}

export async function GET(request: Request) {
  const orderId = (new URL(request.url).searchParams.get("order_id") || "").trim();
  if (!orderId) return NextResponse.json({ success: false, message: "order_id wajib" }, { status: 400 });
  const a = await allowed(request, orderId);
  if (a.error) return a.error;
  const [{ data: plan }, { data: reqs }] = await Promise.all([
    supabaseAdmin
      .from("kaitun_plans")
      .select("order_id, username, status, source, steps, heartbeat_at, heartbeat_step, alert, updated_at")
      .eq("order_id", orderId)
      .maybeSingle(),
    supabaseAdmin
      .from("kaitun_requests")
      .select("id, request, status, result, created_at, done_at")
      .eq("order_id", orderId)
      .order("id", { ascending: false })
      .limit(1),
  ]);
  return NextResponse.json({ success: true, plan: plan || null, last_request: reqs?.[0] || null });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const orderId = typeof body.order_id === "string" ? body.order_id.trim() : "";
  const text = typeof body.request === "string" ? body.request.trim().slice(0, 1000) : "";
  if (!orderId || !text) return NextResponse.json({ success: false, message: "Order dan permintaan wajib diisi" }, { status: 400 });
  const a = await allowed(request, orderId);
  if (a.error) return a.error;
  // permintaan lama yang belum diambil bot diganti yang baru
  await supabaseAdmin.from("kaitun_requests").update({ status: "failed", result: "Diganti permintaan baru" })
    .eq("order_id", orderId).eq("status", "pending");
  const { data, error } = await supabaseAdmin
    .from("kaitun_requests")
    .insert({ order_id: orderId, request: text, notify: !!body.notify, requested_by: a.session!.username.toLowerCase() })
    .select("id, request, status, result, created_at, done_at")
    .single();
  if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  return NextResponse.json({ success: true, last_request: data });
}
