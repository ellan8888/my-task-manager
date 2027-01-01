// app/api/jual-item/stock-sync/route.ts — nyala/matikan & jalankan sekarang sinkron stok mata uang (lib/currencyStock).
//   POST { game_id, enabled?: boolean }  — khusus superadmin; selalu dihitung ulang setelahnya bila nyala.
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSession, isSuperadmin } from "@/lib/auth";
import { syncCurrencyStock } from "@/lib/currencyStock";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const s = await getSession(req);
  if (!s) return NextResponse.json({ success: false, message: "Belum login" }, { status: 401 });
  if (!isSuperadmin(s)) return NextResponse.json({ success: false, message: "Khusus superadmin" }, { status: 403 });
  const b = await req.json().catch(() => ({}));
  const gameId = Number(b.game_id);
  if (!Number.isSafeInteger(gameId) || gameId <= 0) return NextResponse.json({ success: false, message: "Game tidak valid" }, { status: 400 });
  const pool = `cur:${gameId}`;
  if (typeof b.enabled === "boolean") {
    await supabaseAdmin
      .from("item_stock_sync")
      .upsert({ pool, game_id: gameId, enabled: b.enabled, updated_at: new Date(0).toISOString() }, { onConflict: "pool" });
  }
  const res = await syncCurrencyStock(gameId).catch((e) => ({ error: String(e) }));
  return NextResponse.json({ success: true, result: res });
}
