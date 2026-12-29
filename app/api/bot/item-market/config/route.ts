// app/api/bot/item-market/config/route.ts — worker Harga Pasar di PC membaca daftar game & aturan pengelompokan item.
//   GET → { games: [{ game, name, url, enabled, classifier, interval_min }], rules: [{ id, game, label, keywords, exclude, unit_size, enabled, sort }] }
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isBotRequest } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!isBotRequest(req)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  const [{ data: games, error }, { data: rules }] = await Promise.all([
    supabaseAdmin
      .from("item_market_games")
      .select("game, name, url, enabled, classifier, interval_min, sort")
      .order("sort", { ascending: true }),
    supabaseAdmin.from("item_market_rules").select("id, game, label, keywords, exclude, unit_size, enabled, sort"),
  ]);
  if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  return NextResponse.json({ success: true, games: games || [], rules: rules || [] });
}
