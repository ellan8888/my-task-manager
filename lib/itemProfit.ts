// lib/itemProfit.ts — modal & untung Jual Item.
//   Modal per dagangan = rata-rata bergerak (item_own_products.avg_cost, Rupiah per 1 unit produk Tokoku),
//   diperbarui tiap restock dicatat di halaman Restock.
//   Modal sebuah order dikunci (item_orders.cost_idr = qty × modal rata-rata saat itu) begitu order terkirim dan
//   modal dagangannya sudah diisi — restock berikutnya tidak mengubah untung order lama.
//   Untung order = income (pendapatan bersih dari Itemku, sudah dipotong biaya Itemku) − cost_idr.
import { supabaseAdmin } from "@/lib/supabaseAdmin";

const norm = (s: unknown) =>
  String(s || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** Rata-rata bergerak: (stok × modal lama + jumlah × modal baru) ÷ (stok + jumlah). */
export function movingAverage(stock: number, avg: number | null, qty: number, cost: number) {
  const s = Math.max(0, stock || 0);
  if (avg == null || s === 0) return qty > 0 ? cost : avg ?? cost;
  return (s * avg + qty * cost) / (s + qty);
}

type Own = { product_id: number; game_name: string | null; name: string | null; avg_cost: number | null };

/** Cocokkan order dengan dagangan kita (judul = nama produk) lalu kunci modalnya. Aman dipanggil berulang. */
export async function lockOrderCosts() {
  const since = new Date(Date.now() - 45 * 86400_000).toISOString();
  const { data: orders } = await supabaseAdmin
    .from("item_orders")
    .select("id, title, qty, game, product_id, delivered_at")
    .eq("status", "delivered")
    .eq("test", false)
    .is("cost_idr", null)
    .gte("delivered_at", since)
    .limit(500);
  if (!orders?.length) return 0;
  const { data: own } = await supabaseAdmin.from("item_own_products").select("product_id, game_name, name, avg_cost").limit(5000);
  const byName = new Map<string, Own[]>();
  for (const o of (own || []) as Own[]) {
    const k = norm(o.name);
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k)!.push(o);
  }
  let locked = 0;
  for (const o of orders) {
    const cands = o.product_id
      ? ((own || []) as Own[]).filter((p) => Number(p.product_id) === Number(o.product_id))
      : byName.get(norm(o.title)) || [];
    // nama sama di beberapa game → pilih yang nama gamenya mirip
    const p =
      cands.length > 1
        ? cands.find((c) => norm(c.game_name).startsWith(norm(o.game).split(" ")[0])) || cands[0]
        : cands[0];
    if (!p) continue;
    const upd: Record<string, unknown> = {};
    if (!o.product_id) upd.product_id = p.product_id;
    if (p.avg_cost != null) upd.cost_idr = Math.round(Number(p.avg_cost) * Math.max(1, Number(o.qty) || 1) * 100) / 100;
    if (Object.keys(upd).length) {
      await supabaseAdmin.from("item_orders").update(upd).eq("id", o.id);
      if (upd.cost_idr != null) locked++;
    }
  }
  return locked;
}
