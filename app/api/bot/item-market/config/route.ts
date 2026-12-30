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
    .select("product_id, game_id, name, type_name, search_keyword, item_info_id")
    .eq("active", true)
    .limit(3000);
  // own_items: kata cari per game (kata cari sendiri, boleh beberapa dipisah koma; kosong = nama produk)
  // own_names: nama dagangan Item kita — worker hanya menyimpan hasil cari yang item-nya sama dengan dagangan ini
  const own_items: Record<string, string[]> = {};
  const own_names: Record<string, string[]> = {};
  // own_products: dagangan Item kita (untuk API Itemku: item_info_id = cari tepat per item, selain itu kata cari)
  const own_products: Record<string, { product_id: number; name: string; item_info_id: number | null; keywords: string[] }[]> = {};
  for (const g of games || []) {
    if (!g.itemku_game_id) continue;
    // Item & Currency (mis. Yen CALAMITY) dipantau; Akun / Joki tidak
    const mine = (own || []).filter((o) => o.game_id === g.itemku_game_id && /^(item|currency)\b/i.test(String(o.type_name || "").trim()) && o.name);
    const terms = mine.flatMap((o) =>
      o.search_keyword && String(o.search_keyword).trim()
        ? String(o.search_keyword).split(",").map((w) => w.trim()).filter(Boolean)
        : [String(o.name).split("|")[0].trim()],
    );
    own_items[g.game] = [...new Set(terms)].slice(0, 200);
    own_names[g.game] = [...new Set(mine.map((o) => String(o.name)))].slice(0, 200);
    own_products[g.game] = mine.slice(0, 200).map((o) => ({
      product_id: Number(o.product_id),
      name: String(o.name),
      item_info_id: o.item_info_id == null ? null : Number(o.item_info_id),
      keywords:
        o.search_keyword && String(o.search_keyword).trim()
          ? String(o.search_keyword).split(",").map((w) => w.trim()).filter(Boolean)
          : [String(o.name).split("|")[0].trim()],
    }));
  }
  return NextResponse.json({ success: true, games: games || [], rules: rules || [], own_items, own_names, own_products });
}
