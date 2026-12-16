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
  return NextResponse.json({ success: true, requests: data || [] });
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
