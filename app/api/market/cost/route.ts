// app/api/market/cost/route.ts — harga modal (ambil barang) per produk kita
//   POST { product_id, amount, currency: "IDR" | "USDT", note? }  → simpan
//   POST { product_id, amount: null }                              → hapus
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSession } from "@/lib/auth";

export const dynamic = "force-dynamic";
const fail = (message: string, status = 400) => NextResponse.json({ success: false, message }, { status });

export async function POST(req: Request) {
  const session = getSession(req);
  if (!session) return fail("Unauthorized", 401);
  const body = await req.json().catch(() => ({}));
  const id = Number(body.product_id);
  if (!Number.isSafeInteger(id) || id <= 0) return fail("Produk tidak valid");

  if (body.amount == null || body.amount === "") {
    const { error } = await supabaseAdmin.from("market_cost").delete().eq("product_id", id);
    if (error) return fail(error.message, 500);
    return NextResponse.json({ success: true, cost: null });
  }
  const amount = Number(body.amount);
  const currency = body.currency === "USDT" ? "USDT" : "IDR";
  if (!Number.isFinite(amount) || amount < 0 || amount > 1e12) return fail("Harga modal tidak valid");
  const row = {
    product_id: id,
    amount: currency === "IDR" ? Math.round(amount) : Math.round(amount * 1e6) / 1e6,
    currency,
    note: typeof body.note === "string" ? body.note.slice(0, 200) : null,
    updated_by: session.username,
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabaseAdmin.from("market_cost").upsert(row, { onConflict: "product_id" });
  if (error) return fail(error.message, 500);
  return NextResponse.json({ success: true, cost: row });
}
