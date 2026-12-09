// app/api/bot/ram/report/route.ts — bot di PC melaporkan hasil satu antrean join.
// Body: { id, status: "joined" | "failed", error? }
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isBotRequest } from "@/lib/auth";
import { compensateDowntime } from "@/lib/ramDowntime";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isBotRequest(request)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  let body: { id?: unknown; status?: unknown; error?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Body tidak valid" }, { status: 400 });
  }
  const id = Number(body.id);
  const status = body.status === "joined" ? "joined" : body.status === "failed" ? "failed" : null;
  if (!Number.isFinite(id) || !status) return NextResponse.json({ success: false, message: "id / status tidak valid" }, { status: 400 });
  const err = status === "failed" ? String(body.error ?? "Gagal join").slice(0, 300) : null;
  const now = new Date().toISOString();

  const { data: job, error } = await supabaseAdmin
    .from("ram_join_jobs")
    .update({ status, error: err, finished_at: now })
    .eq("id", id)
    .in("status", ["launching", "queued"])
    .select("order_id")
    .maybeSingle();
  if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  if (!job) return NextResponse.json({ success: true, ignored: true });

  await supabaseAdmin
    .from("joki_orders")
    .update({ ram_join_status: status, ram_join_error: err, ram_join_at: now })
    .eq("order_id", job.order_id);

  if (status === "joined") await compensateDowntime(job.order_id);
  return NextResponse.json({ success: true });
}
