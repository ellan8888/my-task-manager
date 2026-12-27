// app/api/bot/item-market/route.ts — worker Harga Pasar mengirim produk item pesaing (Jual Item → tab Pasar).
// Body: { game, listings: [{ product_id, name, url, price, sold, shop, is_own, kind, fruit, unit_qty, unit_price }],
//         complete?: boolean, seen_ids?: number[] }
// Riwayat dicatat bila harga / terjual berubah. complete = seluruh kategori terbaca → produk yang tidak muncul
// ditandai tidak aktif. Pesaing yang menurunkan harga di bawah harga kita (jenis yang sama) → notifikasi ke Ellan.
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isBotRequest } from "@/lib/auth";
import { notify } from "@/lib/notify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const str = (v: unknown, max = 300) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const KINDS = ["choc", "pts", "fruit", "mut"];
const kindKey = (kind: string | null, fruit: string | null) => (kind === "fruit" || kind === "mut" ? `${kind}:${fruit}` : kind || "");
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
      if (priceChanged && !r.is_own && r.kind) {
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
        .select("kind, fruit, unit_price")
        .eq("game", game)
        .eq("is_own", true)
        .eq("active", true);
      const ourBest = new Map<string, number>();
      for (const o of own || []) {
        const k = kindKey(o.kind, o.fruit);
        const u = Number(o.unit_price);
        if (k && Number.isFinite(u) && (!ourBest.has(k) || u < ourBest.get(k)!)) ourBest.set(k, u);
      }
      const ours = moved.filter((m) => ourBest.has(kindKey(m.r.kind, m.r.fruit)));
      if (ours.length) {
        // satu notifikasi per perubahan (tag unik → tidak saling menimpa / digabung di Windows)
        const unitOf = (k: string | null) => (k === "choc" ? "/100 Chocolate" : k === "pts" ? "/1.000 P Coin" : "/buah");
        const labelOf = (r: Row) =>
          r.kind === "choc" ? "Chocolate" : r.kind === "pts" ? "P Coin" : r.kind === "mut" ? `Mutasi ${r.fruit}` : r.fruit || r.name || "item";
        const MAX = 10;
        const stamp = Date.now();
        await Promise.all(
          ours.slice(0, MAX).map(({ r, from }, i) => {
            const up = (r.price ?? 0) > from;
            const mine = ourBest.get(kindKey(r.kind, r.fruit))!;
            const cheaper = r.unit_price !== null && r.unit_price < mine;
            return notify({
              to: "ellan",
              title: `${r.shop || "Toko ?"} ${up ? "naik" : "turun"} · ${labelOf(r)}`,
              body:
                `${rp(from)} → ${rp(r.price ?? 0)}` +
                (cheaper ? ` · lebih murah dari kita (${rp(r.unit_price!)} vs ${rp(mine)}${unitOf(r.kind)})` : ""),
              url: "/jual-item?tab=pasar",
              kind: "pasar_item",
              tag: `item-market-${r.product_id}-${stamp}-${i}`,
            }).catch(() => {});
          }),
        );
        if (ours.length > MAX) {
          await notify({
            to: "ellan",
            title: `${ours.length - MAX} perubahan harga lainnya`,
            body: "Lihat tab Pasar",
            url: "/jual-item?tab=pasar",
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
  return NextResponse.json({ success: true, received: rows.length });
}
