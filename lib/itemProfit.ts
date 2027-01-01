// lib/itemProfit.ts — modal & untung Jual Item (FIFO: masuk pertama, keluar pertama).
//   Setiap restock = satu "lot" (jumlah, modal per unit, sisa) di item_cost_lots. Order terkirim mengambil dari lot
//   paling lama dulu (fungsi DB fifo_take, atomik) → modal order dikunci di item_orders.cost_idr, rinciannya di
//   item_lot_usage. Restock berikutnya tidak mengubah untung order lama.
//   Pool lot: dagangan biasa "p:<product_id>" (unit = 1 unit produk Tokoku); dagangan Currency yang jumlahnya ada di
//   nama (mis. "1M Yen") berbagi satu pool per game "cur:<game_id>" (unit = 1 Yen) — order 10M Yen mengambil 10 juta Yen.
//   item_own_products.avg_cost = modal lot yang sedang dijual (lot tertua yang masih ada) per unit produk — dipakai
//   Pasar & halaman Restock. Order terkirim SEBELUM FIFO aktif memakai modal rata-rata lama.
//   Untung order = income (pendapatan bersih dari Itemku, sudah dipotong biaya Itemku) − cost_idr.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { currencyAmount } from "@/lib/currencyAmount";

/** FIFO aktif sejak (order terkirim sebelum ini → modal rata-rata lama). */
export const FIFO_SINCE = "2027-01-01T07:13:00Z";

const norm = (s: unknown) =>
  String(s || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** Rata-rata bergerak (cara lama, untuk order sebelum FIFO). */
export function movingAverage(stock: number, avg: number | null, qty: number, cost: number) {
  const s = Math.max(0, stock || 0);
  if (avg == null || s === 0) return qty > 0 ? cost : avg ?? cost;
  return (s * avg + qty * cost) / (s + qty);
}

type ProductLike = { product_id: number; game_id?: number | null; name?: string | null; type_name?: string | null };

/** Pool lot dagangan + isi 1 unit produk dalam unit pool. */
export function poolOf(p: ProductLike): { pool: string; factor: number } {
  if (/^currency/i.test(String(p.type_name || "")) && p.game_id) {
    const amt = currencyAmount(p.name);
    if (amt) return { pool: `cur:${p.game_id}`, factor: amt };
  }
  return { pool: `p:${p.product_id}`, factor: 1 };
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Tambah lot baru. qtyUnits & unitCost dalam unit pool. */
export async function addLot(opt: {
  pool: string;
  product_id?: number | null;
  game_id?: number | null;
  source: "opening" | "restock" | "pool" | "set";
  restock_id?: number | null;
  qty: number;
  unit_cost: number;
  note?: string | null;
  created_at?: string;
}) {
  if (!(opt.qty > 0) || !Number.isFinite(opt.unit_cost)) return null;
  const { data } = await supabaseAdmin
    .from("item_cost_lots")
    .insert({
      pool: opt.pool,
      product_id: opt.product_id ?? null,
      game_id: opt.game_id ?? null,
      source: opt.source,
      restock_id: opt.restock_id ?? null,
      qty_in: opt.qty,
      qty_left: opt.qty,
      unit_cost: opt.unit_cost,
      note: opt.note ?? null,
      ...(opt.created_at ? { created_at: opt.created_at } : {}),
    })
    .select("id")
    .single();
  return data?.id ?? null;
}

/** Sisa semua lot pool (unit pool). */
export async function poolLeft(pool: string) {
  const { data } = await supabaseAdmin.from("item_cost_lots").select("qty_left").eq("pool", pool).gt("qty_left", 0);
  return (data || []).reduce((a, l) => a + Number(l.qty_left), 0);
}

/** "Atur modal": sisa lot lama dihapus, diganti satu lot (qty unit pool) dengan modal baru. */
export async function replacePool(pool: string, qty: number, unitCost: number, info: { product_id?: number | null; game_id?: number | null; restock_id?: number | null; note?: string | null }) {
  await supabaseAdmin.from("item_cost_lots").update({ qty_left: 0 }).eq("pool", pool).gt("qty_left", 0);
  return addLot({ pool, source: "set", qty: Math.max(qty, 0) || 0, unit_cost: unitCost, ...info });
}

/** Modal lot yang sedang dijual per unit pool (lot tertua yang masih ada; kalau habis → lot terakhir). */
export async function currentUnitCost(pool: string): Promise<number | null> {
  const { data: open } = await supabaseAdmin
    .from("item_cost_lots")
    .select("unit_cost")
    .eq("pool", pool)
    .gt("qty_left", 0)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(1);
  if (open?.length) return Number(open[0].unit_cost);
  const { data: last } = await supabaseAdmin
    .from("item_cost_lots")
    .select("unit_cost")
    .eq("pool", pool)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1);
  return last?.length ? Number(last[0].unit_cost) : null;
}

/** Perbarui item_own_products.avg_cost semua dagangan di pool ini = modal lot yang sedang dijual. */
export async function refreshPoolCost(pool: string) {
  const unit = await currentUnitCost(pool);
  if (unit == null) return;
  const now = new Date().toISOString();
  if (pool.startsWith("p:")) {
    await supabaseAdmin.from("item_own_products").update({ avg_cost: r2(unit), avg_cost_at: now }).eq("product_id", Number(pool.slice(2)));
    return;
  }
  const gameId = Number(pool.slice(4));
  const { data: rows } = await supabaseAdmin
    .from("item_own_products")
    .select("product_id, game_id, name, type_name")
    .eq("game_id", gameId);
  await Promise.all(
    (rows || [])
      .map((p) => ({ p, pf: poolOf(p) }))
      .filter(({ pf }) => pf.pool === pool)
      .map(({ p, pf }) =>
        supabaseAdmin.from("item_own_products").update({ avg_cost: r2(unit * pf.factor), avg_cost_at: now }).eq("product_id", p.product_id),
      ),
  );
}

type Own = { product_id: number; game_id: number | null; game_name: string | null; name: string | null; type_name: string | null; avg_cost: number | null };

/** Cocokkan order terkirim dengan dagangan kita lalu kunci modalnya (FIFO). Aman dipanggil berulang. */
export async function lockOrderCosts() {
  const since = new Date(Date.now() - 45 * 86400_000).toISOString();
  const { data: orders } = await supabaseAdmin
    .from("item_orders")
    .select("id, title, qty, game, product_id, delivered_at")
    .eq("status", "delivered")
    .eq("test", false)
    .is("cost_idr", null)
    .gte("delivered_at", since)
    .order("delivered_at", { ascending: true })
    .limit(500);
  if (!orders?.length) return 0;
  const { data: own } = await supabaseAdmin
    .from("item_own_products")
    .select("product_id, game_id, game_name, name, type_name, avg_cost")
    .limit(5000);
  const byName = new Map<string, Own[]>();
  for (const o of (own || []) as Own[]) {
    const k = norm(o.name);
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k)!.push(o);
  }
  let locked = 0;
  const touched = new Set<string>();
  for (const o of orders) {
    const cands = o.product_id
      ? ((own || []) as Own[]).filter((p) => Number(p.product_id) === Number(o.product_id))
      : byName.get(norm(o.title)) || [];
    const p =
      cands.length > 1
        ? cands.find((c) => norm(c.game_name).startsWith(norm(o.game).split(" ")[0])) || cands[0]
        : cands[0];
    if (!p) continue;
    const qty = Math.max(1, Number(o.qty) || 1);
    const upd: Record<string, unknown> = {};
    if (!o.product_id) upd.product_id = p.product_id;
    const fifo = o.delivered_at && Date.parse(o.delivered_at) >= Date.parse(FIFO_SINCE);
    if (!fifo) {
      // order sebelum FIFO aktif: cara lama (modal rata-rata saat dikunci)
      if (p.avg_cost != null) {
        upd.cost_idr = r2(Number(p.avg_cost) * qty);
        upd.cost_method = "avg";
      }
    } else {
      const { pool, factor } = poolOf(p);
      const need = qty * factor;
      const { data: res, error } = await supabaseAdmin.rpc("fifo_take", { p_pool: pool, p_qty: need, p_order: o.id });
      if (error) continue;
      const row = (Array.isArray(res) ? res[0] : res) as { cost: number; taken: number; last_cost: number | null } | undefined;
      const taken = Number(row?.taken || 0);
      let cost = Number(row?.cost || 0);
      let method = "fifo";
      if (taken < need) {
        // sisa di luar catatan restock → modal lot terakhir (atau modal tercatat) untuk sisanya
        const per = row?.last_cost != null ? Number(row.last_cost) : p.avg_cost != null ? Number(p.avg_cost) / factor : null;
        if (per == null && taken === 0) {
          if (Object.keys(upd).length) await supabaseAdmin.from("item_orders").update(upd).eq("id", o.id);
          continue; // belum ada modal sama sekali → dibiarkan kosong (dikunci setelah modal diisi)
        }
        cost += (need - taken) * (per ?? 0);
        method = taken > 0 ? "fifo_partial" : "fifo_outside";
      }
      upd.cost_idr = r2(cost);
      upd.cost_method = method;
      touched.add(pool);
    }
    if (Object.keys(upd).length) {
      await supabaseAdmin.from("item_orders").update(upd).eq("id", o.id);
      if (upd.cost_idr != null) locked++;
    }
  }
  for (const pool of touched) await refreshPoolCost(pool);
  return locked;
}
