// app/api/bot/item-market/config/route.ts — worker Harga Pasar di PC membaca daftar game & aturan pengelompokan item.
//   GET → { games: [{ game, name, url, enabled, classifier, scan_mode, interval_min }], rules: [...], own_items: { game: [nama dagangan Item kita] } }
//   scan_mode "search": worker mencari tiap nama dagangan Item kita di kategori (keyword_search) — bukan seluruh kategori.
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
      .select("game, name, url, enabled, classifier, scan_mode, interval_min, sort, itemku_game_id")
      .order("sort", { ascending: true }),
    supabaseAdmin.from("item_market_rules").select("id, game, label, keywords, exclude, unit_size, enabled, sort"),
  ]);
  if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  const { data: own } = await supabaseAdmin
    .from("item_own_products")
    .select("game_id, name, type_name, search_keyword")
    .eq("active", true)
    .limit(3000);
  const own_items: Record<string, string[]> = {};
  for (const g of games || []) {
    if (!g.itemku_game_id) continue;
    const names = (own || [])
      .filter((o) => o.game_id === g.itemku_game_id && /^item\b/i.test(String(o.type_name || "").trim()) && o.name)
      .map((o) => (o.search_keyword && String(o.search_keyword).trim()) || String(o.name).split("|")[0].trim());
    own_items[g.game] = [...new Set(names)].slice(0, 200);
  }
  return NextResponse.json({ success: true, games: games || [], rules: rules || [], own_items });
}
