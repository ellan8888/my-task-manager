// app/api/jual-item/market/route.ts — tab Pasar di Jual Item (khusus superadmin).
//   GET ?game=<slug> (kosong = game pertama di daftar) → { game, games, rules, listings, changes, scanned_at, costs }
//   games   : semua game yang dipantau (item_market_games) + status scan terakhir
//   rules   : aturan pengelompokan buatan sendiri untuk game ini
//   own     : dagangan kita berjenis Item di game ini (dari Tokoku, dibaca bot tiap 10 menit) — dasar item yang dipantau
//   listings: produk aktif yang sudah terjual (jenis item + harga per satuan + terjual 24 jam + perubahan terakhir)
//   changes : perubahan harga terbaru (naik / turun) semua toko
//   costs   : harga modal per jenis item (item_cost) — per satuan yang sama dengan unit_price
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSession, isSuperadmin } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Hist = { product_id: number; price: number | null; prev_price: number | null; sold: number | null; at: string };

export async function GET(req: Request) {
  const s = getSession(req);
  if (!s) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  if (!isSuperadmin(s)) return NextResponse.json({ success: false, message: "Khusus superadmin" }, { status: 403 });
  const { data: games } = await supabaseAdmin
    .from("item_market_games")
    .select("game, name, url, enabled, classifier, scan_mode, interval_min, sort, status, updated_at, itemku_game_id")
    .order("sort", { ascending: true })
    .order("name", { ascending: true });
  const want = new URL(req.url).searchParams.get("game");
  const game =
    (want && (games || []).some((g) => g.game === want) ? want : null) ||
    (games || []).find((g) => g.enabled)?.game ||
    want ||
    "chop-a-tree-and-grow-an-egg";

  const curGame = (games || []).find((g) => g.game === game);
  const { data: rows, error } = await supabaseAdmin
    .from("item_market")
    .select(
      "product_id, name, url, shop, is_own, kind, fruit, item_key, item_label, unit_label, unit_qty, price, unit_price, sold, stock, stock_at, first_seen, last_seen, changed_at",
    )
    .eq("game", game)
    .eq("active", true)
    .or(curGame?.scan_mode === "search" ? "active.eq.true" : "sold.gt.0,is_own.eq.true")
    .order("unit_price", { ascending: true, nullsFirst: false })
    .limit(600);
  if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  const ids = (rows || []).map((r) => r.product_id);

  const weekAgo = new Date(Date.now() - 7 * 86400_000).toISOString();
  const dayAgo = Date.now() - 86400_000;
  let hist: Hist[] = [];
  if (ids.length) {
    const { data } = await supabaseAdmin
      .from("item_market_history")
      .select("product_id, price, prev_price, sold, at")
      .in("product_id", ids)
      .gte("at", weekAgo)
      .order("at", { ascending: true })
      .limit(20000);
    hist = (data || []) as Hist[];
  }
  const byId = new Map<number, Hist[]>();
  for (const h of hist) {
    const k = Number(h.product_id);
    if (!byId.has(k)) byId.set(k, []);
    byId.get(k)!.push(h);
  }

  const listings = (rows || []).map((r) => {
    const hs = byId.get(Number(r.product_id)) || [];
    // terjual 24 jam: terjual sekarang − terjual terakhir yang tercatat sebelum 24 jam lalu (atau pertama terlihat)
    let base: number | null = null;
    for (const h of hs) {
      if (Date.parse(h.at) <= dayAgo) base = h.sold;
      else break;
    }
    if (base === null && hs.length && Date.parse(hs[0].at) > dayAgo) base = hs[0].sold;
    const sold24 = base !== null && r.sold !== null ? Math.max(0, r.sold - base) : null;
    const lastChange = [...hs].reverse().find((h) => h.prev_price !== null && h.price !== h.prev_price) || null;
    return {
      ...r,
      unit_price: r.unit_price === null ? null : Number(r.unit_price),
      sold_24h: sold24,
      tracked_since: hs.length ? hs[0].at : r.first_seen,
      last_change: lastChange ? { from: lastChange.prev_price, to: lastChange.price, at: lastChange.at } : null,
    };
  });

  const names = new Map((rows || []).map((r) => [Number(r.product_id), r]));
  // perubahan harga hanya untuk jenis item yang KITA jual
  const keyOf = (r: { item_key: string | null; kind: string | null; fruit: string | null }) =>
    r.item_key || (r.kind === "fruit" || r.kind === "mut" ? `${r.kind}:${r.fruit}` : r.kind || "");
  const ourKinds = new Set((rows || []).filter((r) => r.is_own && keyOf(r)).map((r) => keyOf(r)));
  const changes = hist
    .filter((h) => h.prev_price !== null && h.price !== null && h.price !== h.prev_price)
    .filter((h) => {
      const r = names.get(Number(h.product_id));
      return !!r && !!keyOf(r) && ourKinds.has(keyOf(r));
    })
    .slice(-80)
    .reverse()
    .map((h) => {
      const r = names.get(Number(h.product_id));
      return {
        product_id: h.product_id,
        shop: r?.shop || null,
        name: r?.name || null,
        url: r?.url || null,
        is_own: !!r?.is_own,
        kind: r?.kind || null,
        fruit: r?.fruit || null,
        item_key: r ? keyOf(r) || null : null,
        item_label: r?.item_label || null,
        from: h.prev_price,
        to: h.price,
        at: h.at,
      };
    });

  const scanned = (rows || []).reduce<string | null>((a, r) => (!a || r.last_seen > a ? r.last_seen : a), null);
  // dagangan kita (semua game) → jumlah item per game + dagangan game ini
  const { data: ownAll } = await supabaseAdmin
    .from("item_own_products")
    .select("product_id, game_id, game_name, name, type_name, price, stock, sold, item_info_id, item_info_name, median_price, search_keyword, avg_cost, updated_at")
    .eq("active", true)
    .limit(3000);
  const ownItems = (ownAll || []).filter((o) => /^(item|currency)\b/i.test(String(o.type_name || "").trim()));
  const ownCount = new Map<number, number>();
  for (const o of ownItems) ownCount.set(o.game_id, (ownCount.get(o.game_id) || 0) + 1);
  const curGid = curGame?.itemku_game_id ?? null;
  const own = curGid ? ownItems.filter((o) => o.game_id === curGid) : [];
  // harga & stok produk KITA diambil dari Tokoku (langsung berubah saat diganti di Dagangan; data pasar publik
  // Itemku bisa tertinggal beberapa menit). Harga per satuan ikut dihitung ulang dengan faktor satuan yang sama.
  const ownById = new Map(ownItems.map((o) => [Number(o.product_id), o]));
  for (const l of listings) {
    const o = ownById.get(Number(l.product_id));
    if (!o || o.price == null) continue;
    const price = Number(o.price);
    if (l.price !== price) {
      const factor = l.price && l.unit_price != null ? Number(l.unit_price) / Number(l.price) : 1;
      l.unit_price = Math.round(price * factor * 100) / 100;
      l.price = price;
    }
    if (o.stock != null) l.stock = Number(o.stock);
    l.is_own = true;
  }

  const [{ data: costs }, { data: rules }] = await Promise.all([
    supabaseAdmin.from("item_cost").select("item_key, amount, currency, updated_by, updated_at").eq("game", game),
    supabaseAdmin
      .from("item_market_rules")
      .select("id, game, label, keywords, exclude, unit_size, enabled, sort, updated_at")
      .eq("game", game)
      .order("sort", { ascending: true })
      .order("id", { ascending: true }),
  ]);
  return NextResponse.json({
    success: true,
    game,
    games: (games || []).map((g) => ({ ...g, own_items: g.itemku_game_id ? ownCount.get(g.itemku_game_id) || 0 : 0 })),
    own,
    own_synced_at: (ownAll || []).reduce<string | null>((a, o) => (!a || o.updated_at > a ? o.updated_at : a), null),
    rules: rules || [],
    listings,
    changes,
    scanned_at: scanned,
    costs: costs || [],
  });
}
