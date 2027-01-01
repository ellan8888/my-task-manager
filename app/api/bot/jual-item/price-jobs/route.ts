// app/api/bot/jual-item/price-jobs/route.ts — tokoku-bot mengambil & melaporkan antrean ubah harga.
//   GET  → perintah "pending" (ditandai "running"); perintah "running" > 3 menit dianggap macet → diambil lagi
//   POST { id, ok, message?, old_price?, price? } → hasil; berhasil → harga di item_own_products ikut diperbarui
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isBotRequest } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!isBotRequest(req)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  const stale = new Date(Date.now() - 3 * 60_000).toISOString();
  const { data } = await supabaseAdmin
    .from("item_price_jobs")
    .select("id, product_id, game_id, product_name, new_price, status, started_at")
    .or(`status.eq.pending,and(status.eq.running,started_at.lt.${stale})`)
    .order("created_at", { ascending: true })
    .limit(5);
  const jobs = data || [];
  if (jobs.length) {
    await supabaseAdmin
      .from("item_price_jobs")
      .update({ status: "running", started_at: new Date().toISOString() })
      .in("id", jobs.map((j) => j.id));
  }
  return NextResponse.json({
    success: true,
    data: jobs.map((j) => ({ id: j.id, product_id: j.product_id, game_id: j.game_id, name: j.product_name, price: Number(j.new_price) })),
  });
}

export async function POST(req: Request) {
  if (!isBotRequest(req)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  const id = Number(b.id);
  if (!Number.isSafeInteger(id)) return NextResponse.json({ success: false, message: "id wajib" }, { status: 400 });
  const { data: job } = await supabaseAdmin.from("item_price_jobs").select("id, product_id, new_price").eq("id", id).maybeSingle();
  if (!job) return NextResponse.json({ success: false, message: "tidak ada" }, { status: 404 });
  const ok = !!b.ok;
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = { status: ok ? "done" : "failed", done_at: now, message: String(b.message || "").slice(0, 300) || null };
  if (b.old_price != null && Number.isFinite(Number(b.old_price))) patch.old_price = Number(b.old_price);
  await supabaseAdmin.from("item_price_jobs").update(patch).eq("id", id);
  if (ok) {
    const price = Number.isFinite(Number(b.price)) ? Number(b.price) : Number(job.new_price);
    const up: Record<string, unknown> = { price };
    if (b.stock != null && Number.isFinite(Number(b.stock))) up.stock = Number(b.stock);
    await supabaseAdmin.from("item_own_products").update(up).eq("product_id", job.product_id);
  }
  return NextResponse.json({ success: true });
}
