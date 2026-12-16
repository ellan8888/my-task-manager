// app/api/bot/kaitun/requests/route.ts — permintaan Kaitun yang diisi di kartu My Task.
//   GET                              → { requests: [{ id, order_id, request, notify }] }  (status pending)
//   POST { id, status, result }      → tandai selesai / gagal (hasil tampil di kartu)
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isBotRequest } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isBotRequest(request)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  const { data, error } = await supabaseAdmin
    .from("kaitun_requests")
    .select("id, order_id, request, notify")
    .eq("status", "pending")
    .order("id", { ascending: true })
    .limit(20);
  if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  // nama akun Roblox dari kartu (dipakai bot kalau username order Itemku berupa email)
  const ids = [...new Set((data || []).map((r) => r.order_id as string))];
  const { data: cards } = ids.length
    ? await supabaseAdmin.from("joki_orders").select("order_id, roblox_username").in("order_id", ids)
    : { data: [] as { order_id: string; roblox_username: string | null }[] };
  const uname = new Map((cards || []).map((c) => [c.order_id as string, (c.roblox_username as string | null) || null]));
  return NextResponse.json({
    success: true,
    requests: (data || []).map((r) => ({ ...r, username: uname.get(r.order_id as string) || null })),
  });
}

export async function POST(request: Request) {
  if (!isBotRequest(request)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const id = Number(body.id);
  const status = body.status === "done" ? "done" : "failed";
  if (!Number.isFinite(id)) return NextResponse.json({ success: false, message: "id wajib" }, { status: 400 });
  const { error } = await supabaseAdmin
    .from("kaitun_requests")
    .update({ status, result: typeof body.result === "string" ? body.result.slice(0, 500) : null, done_at: new Date().toISOString() })
    .eq("id", id);
  if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}
