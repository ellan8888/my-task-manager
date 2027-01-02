// app/api/bot/item-market/route.ts — worker Harga Pasar mengirim produk item pesaing (Jual Item → tab Pasar).
// Body: { game, listings: [{ product_id, name, url, price, sold, shop, is_own, kind, fruit, item_key, item_label,
//         unit_label, unit_qty, unit_price, stock, stock_at }], complete?: boolean, seen_ids?: number[], status?: {...} }
// item_key = item yang dibandingkan (Chop: choc / pts / fruit:X / mut:X; APL: pet:id:…; aturan sendiri: r:<id>).
// status = hasil scan game itu (disimpan di item_market_games.status); url_found = link kategori yang ditemukan otomatis.
// Riwayat dicatat bila harga / terjual berubah. complete = seluruh kategori terbaca → produk yang tidak muncul
// ditandai tidak aktif. Pesaing yang menurunkan harga di bawah harga kita (jenis yang sama) → notifikasi ke Ellan.
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isBotRequest } from "@/lib/auth";
import { notify } from "@/lib/notify";
import { runAutoPrice } from "@/lib/autoPrice";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const str = (v: unknown, max = 300) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const KINDS = ["choc", "pts", "fruit", "mut"];
const kindKey = (kind: string | null, fruit: string | null, itemKey?: string | null) =>
  itemKey || (kind === "fruit" || kind === "mut" ? `${kind}:${fruit}` : kind || "");
const rp = (n: number) => "Rp" + Math.round(n).toLocaleString("id-ID");
type Row = {
  product_id: number;
  game: string;
  name: string | null;
  url: string | null;
  shop: string | null;
  is_own: boolean;
  kind: string | null;
  fruit: string | null;
  item_key: string | null;
  item_label: string | null;
  unit_label: string | null;
  unit_qty: number | null;
  price: number | null;
  unit_price: number | null;
  sold: number | null;
  stock?: number | null;
  stock_at?: string | null;
};

export async function POST(req: Request) {
  if (!isBotRequest(req)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null);
  const game = str(body?.game, 80);
  if (!game) return NextResponse.json({ success: false, message: "game wajib" }, { status: 400 });
  const now = new Date().toISOString();

  const rows: Row[] = (Array.isArray(body.listings) ? body.listings : [])
    .slice(0, 600)
    .map((l: Record<string, unknown>) => {
      const kind = str(l.kind, 10);
      return {
        product_id: int(l.product_id),
        game,
        name: str(l.name),
        url: str(l.url, 500),
        shop: str(l.shop, 120),
        is_own: l.is_own === true,
        kind: kind && KINDS.includes(kind) ? kind : null,
        fruit: str(l.fruit, 80),
        item_key: str(l.item_key, 200),
        item_label: str(l.item_label, 160),
        unit_label: str(l.unit_label, 80),
        unit_qty: int(l.unit_qty),
        price: int(l.price),
        unit_price: num(l.unit_price),
        sold: int(l.sold),
        stock: int(l.stock),
        stock_at: typeof l.stock_at === "string" && !Number.isNaN(Date.parse(l.stock_at)) ? l.stock_at : null,
      };
    })
    .filter((r: { product_id: number | null }) => r.product_id) as Row[];

  if (rows.length) {
    const ids = rows.map((r) => r.product_id);
    const { data: before } = await supabaseAdmin
      .from("item_market")
      .select("product_id, price, sold, changed_at")
      .in("product_id", ids);
    const prev = new Map((before || []).map((b) => [Number(b.product_id), b]));
    const history: Record<string, unknown>[] = [];
    const moved: { r: Row; from: number }[] = [];
    const upserts = rows.map((r) => {
      const p = prev.get(r.product_id);
      const priceChanged = !!p && r.price !== null && p.price !== null && p.price !== r.price;
      const soldChanged = !!p && r.sold !== null && p.sold !== r.sold;
      if (!p || priceChanged || soldChanged) {
        history.push({
          product_id: r.product_id,
          price: r.price,
          prev_price: p?.price ?? null,
          sold: r.sold,
          prev_sold: p?.sold ?? null,
          unit_price: r.unit_price,
          at: now,
        });
      }
      if (priceChanged && !r.is_own && kindKey(r.kind, r.fruit, r.item_key)) {
        moved.push({ r, from: p!.price });
      }
      // stok hanya ditulis kalau baris ini membawanya (pembacaan kategori tidak menghapus stok yang sudah ada)
      if (r.stock === null || r.stock === undefined || !r.stock_at) {
        delete r.stock;
        delete r.stock_at;
      }
      return { ...r, active: true, last_seen: now, updated_at: now, changed_at: priceChanged ? now : p?.changed_at ?? now };
    });
    const { error } = await supabaseAdmin.from("item_market").upsert(upserts, { onConflict: "product_id" });
    if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    if (history.length) await supabaseAdmin.from("item_market_history").insert(history);

    // pesaing mengubah harga item yang KITA jual → notifikasi (naik / turun), ditandai kalau jadi lebih murah dari kita
    if (moved.length) {
      const { data: own } = await supabaseAdmin
        .from("item_market")
        .select("kind, fruit, item_key, unit_price")
        .eq("game", game)
        .eq("is_own", true)
        .eq("active", true);
      const ourBest = new Map<string, number>();
      for (const o of own || []) {
        const k = kindKey(o.kind, o.fruit, o.item_key);
        const u = Number(o.unit_price);
        if (k && Number.isFinite(u) && (!ourBest.has(k) || u < ourBest.get(k)!)) ourBest.set(k, u);
      }
      // dagangan kita yang tidak terbaca dari pencarian Itemku (mis. CALAMITY) → harga dari Tokoku,
      // dicocokkan lewat kata cari seperti worker: "q:<kata cari / nama produk>"
      const { data: g } = await supabaseAdmin.from("item_market_games").select("itemku_game_id").eq("game", game).maybeSingle();
      if (g?.itemku_game_id) {
        const { data: tk } = await supabaseAdmin
          .from("item_own_products")
          .select("name, type_name, price, search_keyword")
          .eq("game_id", g.itemku_game_id)
          .eq("active", true);
        const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9+]+/g, " ").replace(/\s+/g, " ").trim();
        // nama item pesaing → kelompoknya (produk kita yang belum muncul di pencarian ikut kelompok bernama sama)
        const { data: labels } = await supabaseAdmin
          .from("item_market")
          .select("kind, fruit, item_key, item_label")
          .eq("game", game)
          .eq("active", true)
          .not("item_label", "is", null)
          .limit(5000);
        const keyByLabel = new Map<string, string>();
        for (const r of labels || []) {
          const lk = norm(String(r.item_label));
          if (lk && !keyByLabel.has(lk)) keyByLabel.set(lk, kindKey(r.kind, r.fruit, r.item_key));
        }
        for (const o of tk || []) {
          if (!/^(item|currency)\b/i.test(String(o.type_name || "").trim()) || o.price == null) continue;
          const term = String(o.search_keyword || "").split(",")[0].trim() || String(o.name || "").split("|")[0].trim();
          if (!term) continue;
          const k = keyByLabel.get(norm(term)) || "q:" + norm(term).slice(0, 150);
          const u = Number(o.price);
          if (Number.isFinite(u) && !ourBest.has(k)) ourBest.set(k, u);
        }
      }
      const ours = moved.filter((m) => ourBest.has(kindKey(m.r.kind, m.r.fruit, m.r.item_key)));
      if (ours.length) {
        // satu notifikasi per perubahan (tag unik → tidak saling menimpa / digabung di Windows)
        const unitOf = (r: Row) => (r.unit_label ? " " + r.unit_label.replace(/^per /, "/") : "");
        const labelOf = (r: Row) =>
          r.item_label ||
          (r.kind === "choc" ? "Chocolate" : r.kind === "pts" ? "P Coin" : r.kind === "mut" ? `Mutasi ${r.fruit}` : r.fruit || r.name || "item");
        const MAX = 10;
        const stamp = Date.now();
        await Promise.all(
          ours.slice(0, MAX).map(({ r, from }, i) => {
            const up = (r.price ?? 0) > from;
            const mine = ourBest.get(kindKey(r.kind, r.fruit, r.item_key))!;
            const cheaper = r.unit_price !== null && r.unit_price < mine;
            return notify({
              to: "ellan",
              title: `${r.shop || "Toko ?"} ${up ? "naik" : "turun"} · ${labelOf(r)}`,
              body:
                `${rp(from)} → ${rp(r.price ?? 0)}` +
                (cheaper ? ` · lebih murah dari kita (${rp(r.unit_price!)} vs ${rp(mine)}${unitOf(r)})` : ""),
              url: `/jual-item/pasar?game=${encodeURIComponent(game)}`,
              kind: "pasar_item",
              tag: `item-market-${r.product_id}-${stamp}-${i}`,
            }).catch(() => {});
          }),
        );
        if (ours.length > MAX) {
          await notify({
            to: "ellan",
            title: `${ours.length - MAX} perubahan harga lainnya`,
            body: "Lihat Pasar",
            url: `/jual-item/pasar?game=${encodeURIComponent(game)}`,
            kind: "pasar_item",
            tag: `item-market-more-${stamp}`,
          }).catch(() => {});
        }
      }
    }
  }

  if (body.complete === true && Array.isArray(body.seen_ids)) {
    const seen = body.seen_ids.map((x: unknown) => Number(x)).filter((x: number) => Number.isFinite(x));
    if (seen.length) {
      await supabaseAdmin
        .from("item_market")
        .update({ active: false, updated_at: now })
        .eq("game", game)
        .eq("active", true)
        .eq("is_own", false) // produk kita yang stoknya habis hilang dari kategori, tapi tetap ditampilkan ("habis")
        .not("product_id", "in", `(${seen.join(",")})`);
    }
  }
  // status scan per game (+ link kategori yang ditemukan otomatis)
  if (body.status && typeof body.status === "object") {
    const st = body.status as Record<string, unknown>;
    const { data: g } = await supabaseAdmin.from("item_market_games").select("url, status").eq("game", game).maybeSingle();
    if (g) {
      const upd: Record<string, unknown> = { status: { ...(g.status || {}), ...st, at: now } };
      const found = str(st.url_found, 500);
      if (found && !g.url && /^https:\/\/(www\.)?itemku\.com\//.test(found)) upd.url = found;
      await supabaseAdmin.from("item_market_games").update(upd).eq("game", game);
    }
  }
  // Auto harga: harga pesaing game ini baru terbaca → dagangan yang auto-nya nyala dievaluasi (lib/autoPrice)
  if (rows.length) await runAutoPrice({ game }).catch(() => []);
  return NextResponse.json({ success: true, received: rows.length });
}
