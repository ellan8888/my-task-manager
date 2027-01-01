// app/api/jual-item/price/route.ts — ubah harga dagangan kita dari Pasar (khusus superadmin).
//   POST { product_id, price }  → antrean ubah harga (dikerjakan tokoku-bot di PC, biasanya < 10 dtk)
//   GET  ?game_id=…             → perubahan harga terakhir (status antrean + riwayat) untuk game itu
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSession, isSuperadmin } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fail = (message: string, status = 400) => NextResponse.json({ success: false, message }, { status });

async function guard(req: Request) {
  const s = await getSession(req);
  if (!s) return { err: fail("Belum login", 401) };
  if (!isSuperadmin(s)) return { err: fail("Khusus superadmin", 403) };
  return { s };
}

export async function GET(req: Request) {
  const g = await guard(req);
  if (g.err) return g.err;
  const gameId = Number(new URL(req.url).searchParams.get("game_id"));
  let q = supabaseAdmin
    .from("item_price_jobs")
    .select("id, product_id, game_id, product_name, old_price, new_price, status, message, created_by, created_at, done_at")
    .eq("kind", "price")
    .order("created_at", { ascending: false })
    .limit(100);
  if (Number.isSafeInteger(gameId) && gameId > 0) q = q.eq("game_id", gameId);
  const { data, error } = await q;
  if (error) return fail(error.message, 500);
  return NextResponse.json({ success: true, data: data || [] });
}

export async function POST(req: Request) {
  const g = await guard(req);
  if (g.err) return g.err;
  const b = await req.json().catch(() => ({}));
  const id = Number(b.product_id);
  const price = Math.round(Number(b.price));
  if (!Number.isSafeInteger(id) || id <= 0) return fail("Produk tidak valid");
  if (!Number.isFinite(price) || price < 1 || price > 100_000_000) return fail("Harga tidak valid");
  const { data: p } = await supabaseAdmin
    .from("item_own_products")
    .select("product_id, game_id, name, price, active")
    .eq("product_id", id)
    .maybeSingle();
  if (!p || !p.active) return fail("Dagangan tidak ditemukan di Tokoku", 404);
  // perintah lama yang belum dikerjakan untuk produk ini diganti yang terbaru
  await supabaseAdmin
    .from("item_price_jobs")
    .update({ status: "replaced", done_at: new Date().toISOString(), message: "diganti perintah baru" })
    .eq("product_id", id)
    .eq("kind", "price")
    .eq("status", "pending");
  const { data, error } = await supabaseAdmin
    .from("item_price_jobs")
    .insert({
      product_id: id,
      game_id: p.game_id,
      product_name: p.name,
      old_price: p.price,
      new_price: price,
      created_by: g.s!.username.toLowerCase(),
    })
    .select("id")
    .single();
  if (error) return fail(error.message, 500);
  return NextResponse.json({ success: true, id: data.id });
}
