// app/api/jual-item/cost/route.ts — harga modal per jenis item di tab Pasar (khusus superadmin)
//   POST { game, item_key, amount, currency: "IDR" | "USDT" } → simpan (amount per satuan: 100 Chocolate, 1.000 P Coin, per buah)
//   POST { game, item_key, amount: null }                     → hapus
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSession, isSuperadmin } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const fail = (message: string, status = 400) => NextResponse.json({ success: false, message }, { status });

export async function POST(req: Request) {
  const s = getSession(req);
  if (!s) return fail("Unauthorized", 401);
  if (!isSuperadmin(s)) return fail("Khusus superadmin", 403);
  const b = await req.json().catch(() => ({}));
  const game = typeof b.game === "string" ? b.game.trim().slice(0, 80) : "";
  const key = typeof b.item_key === "string" ? b.item_key.trim().slice(0, 120) : "";
  if (!game || !key) return fail("Item tidak valid");

  if (b.amount == null || b.amount === "") {
    const { error } = await supabaseAdmin.from("item_cost").delete().eq("game", game).eq("item_key", key);
    if (error) return fail(error.message, 500);
    return NextResponse.json({ success: true, cost: null });
  }
  const amount = Number(b.amount);
  const currency = b.currency === "USDT" ? "USDT" : "IDR";
  if (!Number.isFinite(amount) || amount < 0 || amount > 1e12) return fail("Harga modal tidak valid");
  const row = {
    game,
    item_key: key,
    amount: Math.round(amount * 1e6) / 1e6,
    currency,
    updated_by: s.username,
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabaseAdmin.from("item_cost").upsert(row, { onConflict: "game,item_key" });
  if (error) return fail(error.message, 500);
  return NextResponse.json({ success: true, cost: row });
}
