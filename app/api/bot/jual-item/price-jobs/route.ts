// app/api/bot/jual-item/price-jobs/route.ts — tokoku-bot mengambil & melaporkan antrean ubah harga.
//   GET  → perintah "pending" (+ discord: pesan Discord yang belum terkirim) (ditandai "running"); perintah "running" > 3 menit dianggap macet → diambil lagi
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
    .select("id, kind, product_id, game_id, product_name, new_price, stock_delta, target_stock, status, started_at")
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
  // pesan Discord dari server (Auto harga) — dikirim tokoku-bot ke webhook channel-nya (webhook hanya ada di PC)
  const { data: outbox } = await supabaseAdmin
    .from("item_discord_outbox")
    .select("id, channel, title, body, color, created_at")
    .is("sent_at", null)
    .order("id", { ascending: true })
    .limit(5);
  if (outbox?.length)
    await supabaseAdmin.from("item_discord_outbox").update({ sent_at: new Date().toISOString() }).in("id", outbox.map((m) => m.id));
  return NextResponse.json({
    success: true,
    discord: outbox || [],
    data: jobs.map((j) => ({
      id: j.id,
      kind: j.kind || "price",
      product_id: j.product_id,
      game_id: j.game_id,
      name: j.product_name,
      price: j.new_price == null ? null : Number(j.new_price),
      stock_delta: j.stock_delta,
      target_stock: j.target_stock == null ? null : Number(j.target_stock),
    })),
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
  if (b.old_stock != null && Number.isFinite(Number(b.old_stock))) patch.old_stock = Number(b.old_stock);
  if (b.stock != null && Number.isFinite(Number(b.stock))) patch.new_stock = Number(b.stock);
  await supabaseAdmin.from("item_price_jobs").update(patch).eq("id", id);
  if (ok) {
    const up: Record<string, unknown> = {};
    const price = b.price != null && Number.isFinite(Number(b.price)) ? Number(b.price) : job.new_price != null ? Number(job.new_price) : null;
    if (price != null) up.price = price;
    if (b.stock != null && Number.isFinite(Number(b.stock))) up.stock = Number(b.stock);
    if (Object.keys(up).length) await supabaseAdmin.from("item_own_products").update(up).eq("product_id", job.product_id);
  }
  return NextResponse.json({ success: true });
}
