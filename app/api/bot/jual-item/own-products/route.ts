// app/api/bot/jual-item/own-products/route.ts — bot jual item mengirim dagangan kita dari Tokoku (tiap 10 menit).
// Body: { games: [{ id, name }], products: [{ product_id, game_id, name, type_name, price, stock, sold,
//         item_info_id, item_info_name, median_price }] }
// Dagangan yang tidak ikut terkirim ditandai tidak aktif. Game yang punya dagangan berjenis Item otomatis masuk
// daftar Pasar (link kategori dicari worker Harga Pasar; pengenal APL / Chop dipilih dari nama game).
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isBotRequest } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const str = (v: unknown, max = 300) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const slugify = (s: string) => norm(s).replace(/\s+/g, "-").slice(0, 80);
// Item & Currency → game ikut didaftarkan ke Pasar
const isItemType = (t: string | null | undefined) => !!t && /^(item|currency)\b/i.test(t.trim());

export async function POST(req: Request) {
  if (!isBotRequest(req)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (!body || !Array.isArray(body.products)) return NextResponse.json({ success: false, message: "products wajib" }, { status: 400 });
  const now = new Date().toISOString();
  const games = new Map<number, string>(
    (Array.isArray(body.games) ? body.games : [])
      .map((g: Record<string, unknown>) => [Number(g.id), str(g.name, 120) || ""] as [number, string])
      .filter(([id]: [number, string]) => Number.isFinite(id) && id > 0),
  );

  const rows = (body.products as Record<string, unknown>[])
    .slice(0, 3000)
    .map((p) => ({
      product_id: num(p.product_id),
      game_id: num(p.game_id),
      game_name: games.get(Number(p.game_id)) || null,
      name: str(p.name),
      type_name: str(p.type_name, 60),
      price: num(p.price),
      stock: num(p.stock),
      sold: num(p.sold),
      item_info_id: num(p.item_info_id),
      item_info_name: str(p.item_info_name, 200),
      median_price: num(p.median_price),
      active: true,
      updated_at: now,
    }))
    .filter((r) => r.product_id && r.game_id);
  if (rows.length) {
    const { error } = await supabaseAdmin.from("item_own_products").upsert(rows, { onConflict: "product_id" });
    if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  }
  // yang tidak terkirim lagi = dihapus / dinonaktifkan di Tokoku
  const ids = rows.map((r) => r.product_id);
  const q = supabaseAdmin.from("item_own_products").update({ active: false, updated_at: now }).eq("active", true);
  await (ids.length ? q.not("product_id", "in", `(${ids.join(",")})`) : q);

  // game dengan dagangan Item → pastikan ada di daftar Pasar
  const itemGames = new Map<number, string>();
  for (const r of rows) if (isItemType(r.type_name) && r.game_id) itemGames.set(r.game_id, r.game_name || String(r.game_id));
  if (itemGames.size) {
    const { data: known } = await supabaseAdmin.from("item_market_games").select("game, name, itemku_game_id");
    const list = known || [];
    let sort = list.length;
    for (const [gid, name] of itemGames) {
      const hit =
        list.find((g) => g.itemku_game_id === gid) ||
        list.find((g) => !g.itemku_game_id && (norm(g.name) === norm(name) || norm(g.name).startsWith(norm(name)) || norm(name).startsWith(norm(g.name))));
      if (hit) {
        if (hit.itemku_game_id !== gid) await supabaseAdmin.from("item_market_games").update({ itemku_game_id: gid }).eq("game", hit.game);
        continue;
      }
      const n = norm(name);
      const classifier = n.includes("anime pixel legends") ? "apl" : n.includes("chop a tree") ? "chop" : "rules";
      await supabaseAdmin
        .from("item_market_games")
        .insert({
          game: slugify(name),
          name,
          itemku_game_id: gid,
          classifier,
          scan_mode: classifier === "chop" ? "category" : "search",
          enabled: false,
          sort: sort++,
        })
        .then(() => undefined, () => undefined);
    }
  }
  return NextResponse.json({ success: true, received: rows.length });
}
