// app/api/jual-item/restock/route.ts — halaman Jual Item → Restock (khusus superadmin).
//   GET ?game_id=  → { games, game_id, products, restocks, profit, rate }
//     products : dagangan Item kita di game itu (stok & harga dari Tokoku, modal rata-rata)
//     restocks : 100 catatan restock terakhir di game itu
//     profit   : untung per hari 30 hari terakhir (WIB) dari order terkirim: income − modal
//   POST { product_id, kind: "restock" | "set", qty, price, currency, stock_before?, note? }
//     restock → modal rata-rata baru = (stok × modal lama + qty × harga) ÷ (stok + qty)
//     set     → modal stok sekarang = harga (tanpa menambah stok)
//     USDT dihitung ke Rupiah dengan kurs saat dicatat (dikunci di catatan).
//   DELETE ?id= → batalkan catatan TERAKHIR sebuah dagangan (modal kembali ke sebelum catatan itu)
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSession, isSuperadmin } from "@/lib/auth";
import { syncCurrencyStock } from "@/lib/currencyStock";
import { FIFO_SINCE, addLot, currentUnitCost, lockOrderCosts, poolLeft, poolOf, refreshPoolCost, replacePool } from "@/lib/itemProfit";
import { usdtRate } from "@/lib/usdtRate";
import { currencyAmount, shortAmount } from "@/lib/currencyAmount";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fail = (message: string, status = 400) => NextResponse.json({ success: false, message }, { status });
// Item & Currency (mis. Yen CALAMITY)
const isItem = (t: unknown) => /^(item|currency)\b/i.test(String(t || "").trim());
const WIB = 7 * 3600_000;
const dayOf = (iso: string) => new Date(Date.parse(iso) + WIB).toISOString().slice(0, 10);

function guard(req: Request) {
  const s = getSession(req);
  if (!s) return { err: fail("Unauthorized", 401) };
  if (!isSuperadmin(s)) return { err: fail("Khusus superadmin", 403) };
  return { s };
}

export async function GET(req: Request) {
  const g = guard(req);
  if (g.err) return g.err;
  const { data: own, error } = await supabaseAdmin
    .from("item_own_products")
    .select("product_id, game_id, game_name, name, type_name, price, stock, sold, avg_cost, avg_cost_at, active, updated_at")
    .limit(5000);
  if (error) return fail(error.message, 500);
  const items = (own || []).filter((o) => isItem(o.type_name));
  const games = new Map<number, { game_id: number; game_name: string; items: number }>();
  for (const o of items.filter((x) => x.active)) {
    const cur = games.get(o.game_id) || { game_id: o.game_id, game_name: o.game_name || String(o.game_id), items: 0 };
    cur.items++;
    games.set(o.game_id, cur);
  }
  // game yang dipantau di Pasar (APL, Chop, …) di depan, lalu yang item-nya paling banyak
  const { data: watched } = await supabaseAdmin.from("item_market_games").select("itemku_game_id, sort").eq("enabled", true);
  const rank = new Map((watched || []).filter((w) => w.itemku_game_id).map((w) => [Number(w.itemku_game_id), Number(w.sort) || 0]));
  const gameList = [...games.values()].sort(
    (a, b) =>
      Number(rank.has(b.game_id)) - Number(rank.has(a.game_id)) ||
      (rank.get(a.game_id) ?? 0) - (rank.get(b.game_id) ?? 0) ||
      b.items - a.items ||
      a.game_name.localeCompare(b.game_name),
  );
  const want = Number(new URL(req.url).searchParams.get("game_id"));
  const gameId = gameList.some((x) => x.game_id === want) ? want : gameList[0]?.game_id ?? null;

  const ids = items.filter((o) => o.game_id === gameId).map((o) => Number(o.product_id));
  const products = items.filter((o) => o.game_id === gameId && o.active);
  const since = new Date(Date.now() - 31 * 86400_000).toISOString();
  const [{ data: restocks }, { data: orders }, rate] = await Promise.all([
    ids.length
      ? supabaseAdmin.from("item_restocks").select("*").in("product_id", ids).order("created_at", { ascending: false }).limit(100)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    ids.length
      ? supabaseAdmin
          .from("item_orders")
          .select("id, title, qty, income, cost_idr, product_id, delivered_at")
          .eq("status", "delivered")
          .eq("test", false)
          .in("product_id", ids)
          .gte("delivered_at", since)
          .limit(5000)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    usdtRate().catch(() => null),
  ]);

  // untung per hari (WIB); order tanpa modal terkunci → pakai modal rata-rata sekarang (ditandai perkiraan)
  const avgOf = new Map(items.map((o) => [Number(o.product_id), o.avg_cost == null ? null : Number(o.avg_cost)]));
  const priceOf = new Map(items.map((o) => [Number(o.product_id), o.price == null ? null : Number(o.price)]));
  type Line = { product_id: number; name: string; orders: number; qty: number; income: number; cost: number; profit: number; no_cost: number };
  type Day = { date: string; orders: number; qty: number; income: number; cost: number; profit: number; no_cost: number; estimated: number; items: Line[] };
  const nameOf = new Map(items.map((o) => [Number(o.product_id), o.name || String(o.product_id)]));
  const days = new Map<string, Day>();
  const perProduct = new Map<number, { qty: number; income: number; cost: number; profit: number; no_cost: number }>();
  const today = dayOf(new Date().toISOString());
  for (const o of (orders || []) as { qty: number; income: number | null; cost_idr: number | null; product_id: number; delivered_at: string }[]) {
    const d = dayOf(o.delivered_at);
    const day = days.get(d) || { date: d, orders: 0, qty: 0, income: 0, cost: 0, profit: 0, no_cost: 0, estimated: 0, items: [] };
    const qty = Math.max(1, Number(o.qty) || 1);
    let income = o.income == null ? null : Number(o.income);
    if (income == null) {
      const p = priceOf.get(Number(o.product_id));
      income = p == null ? 0 : p * qty * 0.88; // order lama tanpa income: perkiraan harga × 88%
      day.estimated++;
    }
    let cost = o.cost_idr == null ? null : Number(o.cost_idr);
    if (cost == null) {
      const a = avgOf.get(Number(o.product_id));
      if (a != null) {
        cost = a * qty;
        day.estimated++;
      }
    }
    day.orders++;
    day.qty += qty;
    day.income += income;
    if (cost == null) day.no_cost++;
    else {
      day.cost += cost;
      day.profit += income - cost;
    }
    // rincian per item yang terjual hari itu
    const pid = Number(o.product_id);
    let line = day.items.find((l) => l.product_id === pid);
    if (!line) {
      line = { product_id: pid, name: nameOf.get(pid) || String(pid), orders: 0, qty: 0, income: 0, cost: 0, profit: 0, no_cost: 0 };
      day.items.push(line);
    }
    line.orders++;
    line.qty += qty;
    line.income += income;
    if (cost == null) line.no_cost++;
    else {
      line.cost += cost;
      line.profit += income - cost;
    }
    days.set(d, day);
    if (d === today) {
      const pp = perProduct.get(Number(o.product_id)) || { qty: 0, income: 0, cost: 0, profit: 0, no_cost: 0 };
      pp.qty += qty;
      pp.income += income;
      if (cost == null) pp.no_cost++;
      else {
        pp.cost += cost;
        pp.profit += income - cost;
      }
      perProduct.set(Number(o.product_id), pp);
    }
  }
  const dayList = [...days.values()].sort((a, b) => b.date.localeCompare(a.date));
  for (const d of dayList) d.items.sort((a, b) => b.profit - a.profit || b.qty - a.qty);
  const sum = (n: number) => {
    const cut = dayOf(new Date(Date.now() - (n - 1) * 86400_000).toISOString());
    return dayList
      .filter((d) => d.date >= cut)
      .reduce(
        (a, d) => ({ orders: a.orders + d.orders, qty: a.qty + d.qty, income: a.income + d.income, cost: a.cost + d.cost, profit: a.profit + d.profit, no_cost: a.no_cost + d.no_cost }),
        { orders: 0, qty: 0, income: 0, cost: 0, profit: 0, no_cost: 0 },
      );
  };

  const { data: syncRow } = await supabaseAdmin.from("item_stock_sync").select("enabled, last").eq("pool", `cur:${gameId}`).maybeSingle();
  // lot modal FIFO yang masih ada (urut tertua dulu) — per dagangan, mata uang per game
  const pools = [...new Set(products.map((p) => poolOf(p).pool))];
  const { data: lotRows } = pools.length
    ? await supabaseAdmin
        .from("item_cost_lots")
        .select("id, pool, source, qty_in, qty_left, unit_cost, note, created_at")
        .in("pool", pools)
        .gt("qty_left", 0)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
    : { data: [] as Record<string, unknown>[] };
  const lotsByPool: Record<string, unknown[]> = {};
  for (const l of lotRows || []) (lotsByPool[String(l.pool)] ||= []).push(l);

  return NextResponse.json({
    success: true,
    games: gameList,
    game_id: gameId,
    fifo_since: FIFO_SINCE,
    stock_sync: syncRow ? { enabled: syncRow.enabled, last: syncRow.last } : null,
    lots: lotsByPool,
    products: products.map((p) => ({ ...p, ...poolOf(p), today: perProduct.get(Number(p.product_id)) || null })),
    restocks: restocks || [],
    profit: { today: sum(1), d7: sum(7), d30: sum(30), days: dayList },
    rate,
  });
}

export async function POST(req: Request) {
  const g = guard(req);
  if (g.err) return g.err;
  const b = await req.json().catch(() => ({}));
  if (b.kind === "pool") return poolRestock(b, g.s!.username);
  const id = Number(b.product_id);
  if (!Number.isSafeInteger(id) || id <= 0) return fail("Produk tidak valid");
  const kind = b.kind === "set" ? "set" : "restock";
  const qty = kind === "set" ? 0 : Math.round(Number(b.qty));
  const price = Number(b.price);
  const currency = b.currency === "USDT" ? "USDT" : "IDR";
  if (kind === "restock" && (!Number.isFinite(qty) || qty <= 0 || qty > 1e9)) return fail("Jumlah restock tidak valid");
  if (!Number.isFinite(price) || price < 0 || price > 1e12) return fail("Harga tidak valid");

  const { data: p } = await supabaseAdmin
    .from("item_own_products")
    .select("product_id, game_id, name, type_name, stock, avg_cost")
    .eq("product_id", id)
    .maybeSingle();
  if (!p) return fail("Dagangan tidak ditemukan", 404);
  const { pool, factor } = poolOf(p);

  let rate: number | null = null;
  if (currency === "USDT") {
    try {
      rate = (await usdtRate()).idr;
    } catch {
      return fail("Kurs USDT tidak terbaca — coba lagi atau isi dalam Rupiah", 502);
    }
  }
  const costIdr = currency === "USDT" ? price * rate! : price;
  const stockBefore = b.stock_before != null && b.stock_before !== "" ? Math.max(0, Math.round(Number(b.stock_before))) : Number(p.stock) || 0;
  const avgBefore = p.avg_cost == null ? null : Number(p.avg_cost);
  // FIFO: restock = lot baru (modal lot lama tidak berubah); "Atur modal" = sisa lot diganti satu lot modal baru.
  // Dagangan tanpa lot sama sekali (belum pernah dicatat) → stok sebelum restock jadi lot awal bermodal lama.
  if (kind === "restock" && avgBefore != null && stockBefore > 0 && (await poolLeft(pool)) === 0) {
    const { count } = await supabaseAdmin.from("item_cost_lots").select("id", { count: "exact", head: true }).eq("pool", pool);
    if (!count) await addLot({ pool, product_id: pool.startsWith("p:") ? id : null, game_id: p.game_id, source: "opening", qty: stockBefore * factor, unit_cost: avgBefore / factor, note: "stok sebelum restock pertama" });
  }
  const curUnit = await currentUnitCost(pool);
  const avgAfter = kind === "set" ? costIdr : curUnit != null ? curUnit * factor : costIdr;
  const now = new Date().toISOString();

  const { data: rec, error } = await supabaseAdmin
    .from("item_restocks")
    .insert({
      product_id: id,
      game_id: p.game_id,
      product_name: p.name,
      kind,
      qty,
      price,
      currency,
      rate,
      cost_idr: Math.round(costIdr * 100) / 100,
      stock_before: stockBefore,
      avg_before: avgBefore,
      avg_after: Math.round(avgAfter * 100) / 100,
      note: typeof b.note === "string" ? b.note.trim().slice(0, 200) || null : null,
      created_by: g.s!.username,
      created_at: now,
    })
    .select("*")
    .single();
  if (error) return fail(error.message, 500);
  const info = { product_id: pool.startsWith("p:") ? id : null, game_id: p.game_id, restock_id: rec.id as number };
  if (kind === "set") {
    const left = await poolLeft(pool);
    const qtyUnits = pool.startsWith("p:") ? stockBefore : left;          // mata uang: semua sisa pool dapat modal baru
    const lotId = await replacePool(pool, qtyUnits, costIdr / factor, { ...info, note: "atur modal" });
    if (lotId) await supabaseAdmin.from("item_restocks").update({ lot_id: lotId }).eq("id", rec.id);
  } else {
    const lotId = await addLot({ pool, source: "restock", qty: qty * factor, unit_cost: costIdr / factor, note: rec.note, created_at: now, ...info });
    if (lotId) await supabaseAdmin.from("item_restocks").update({ lot_id: lotId }).eq("id", rec.id);
  }
  await refreshPoolCost(pool);
  await lockOrderCosts().catch(() => 0);
  // stok di Itemku ikut ditambah (harga jual tidak berubah) — dikerjakan tokoku-bot lewat antrean ubah dagangan
  let stockJob: number | null = null;
  const curSync = pool.startsWith("cur:") && p.game_id ? await syncCurrencyStock(Number(p.game_id)).catch(() => null) : null;
  if (!curSync && kind === "restock" && b.add_stock === true && qty > 0) {
    const { data: j } = await supabaseAdmin
      .from("item_price_jobs")
      .insert({ kind: "stock", product_id: id, game_id: p.game_id, product_name: p.name, stock_delta: qty, created_by: g.s!.username })
      .select("id")
      .single();
    stockJob = j?.id ?? null;
  }
  return NextResponse.json({ success: true, restock: rec, stock_job: stockJob });
}

// Beli currency sekaligus (mis. 100M Yen): modal per 1 unit mata uang → modal SEMUA dagangan Currency game itu
//   { kind: "pool", game_id, bought, price (total), currency, balance_before?, note? }
//   balance_before > 0 → dirata-rata dengan modal lama: (saldo × modal lama + dibeli × harga) ÷ (saldo + dibeli)
async function poolRestock(b: Record<string, unknown>, user: string) {
  const gameId = Number(b.game_id);
  const bought = Math.round(Number(b.bought));
  const total = Number(b.price);
  const currency = b.currency === "USDT" ? "USDT" : "IDR";
  const before = Math.max(0, Math.round(Number(b.balance_before) || 0));
  if (!Number.isSafeInteger(gameId) || gameId <= 0) return fail("Game tidak valid");
  if (!Number.isFinite(bought) || bought <= 0 || bought > 1e15) return fail("Jumlah dibeli tidak valid");
  if (!Number.isFinite(total) || total < 0 || total > 1e12) return fail("Harga total tidak valid");
  const { data: rows } = await supabaseAdmin
    .from("item_own_products")
    .select("product_id, game_id, name, type_name, stock, avg_cost")
    .eq("game_id", gameId)
    .eq("active", true);
  const list = (rows || [])
    .filter((o) => /^currency\b/i.test(String(o.type_name || "").trim()))
    .map((o) => ({ ...o, amount: currencyAmount(o.name) }))
    .filter((o): o is typeof o & { amount: number } => !!o.amount);
  if (!list.length) return fail("Tidak ada dagangan Currency dengan jumlah di namanya (mis. \"1M Yen\") di game ini");
  let rate: number | null = null;
  if (currency === "USDT") {
    try {
      rate = (await usdtRate()).idr;
    } catch {
      return fail("Kurs USDT tidak terbaca — coba lagi atau isi dalam Rupiah", 502);
    }
  }
  const perUnit = (currency === "USDT" ? total * rate! : total) / bought; // Rupiah per 1 unit mata uang
  // modal lama per 1 unit: dari nominal terbesar yang sudah punya modal
  const ref = [...list].filter((o) => o.avg_cost != null).sort((a, z) => z.amount - a.amount)[0];
  const oldPer = ref ? Number(ref.avg_cost) / ref.amount : null;
  const newPer = before > 0 && oldPer != null ? (before * oldPer + bought * perUnit) / (before + bought) : perUnit;
  const now = new Date().toISOString();
  const note =
    `Beli ${shortAmount(bought)} sekaligus · ${currency === "USDT" ? `${total} USDT` : `Rp${Math.round(total).toLocaleString("id-ID")}`}` +
    (typeof b.note === "string" && b.note.trim() ? ` · ${b.note.trim().slice(0, 120)}` : "");
  const recs = list.map((o) => {
    const after = Math.round(newPer * o.amount * 100) / 100;
    return {
      product_id: o.product_id,
      game_id: o.game_id,
      product_name: o.name,
      kind: "set",
      qty: 0,
      price: after,
      currency: "IDR",
      rate,
      cost_idr: after,
      stock_before: Number(o.stock) || 0,
      avg_before: o.avg_cost == null ? null : Number(o.avg_cost),
      avg_after: after,
      note: note.slice(0, 200),
      created_by: user,
      created_at: now,
    };
  });
  const { error } = await supabaseAdmin.from("item_restocks").insert(recs);
  if (error) return fail(error.message, 500);
  // FIFO: satu lot untuk pool mata uang game ini (unit = 1 Yen). Belum ada lot & saldo lama diisi → saldo lama
  // jadi lot awal bermodal lama lebih dulu.
  const pool = `cur:${gameId}`;
  const { count } = await supabaseAdmin.from("item_cost_lots").select("id", { count: "exact", head: true }).eq("pool", pool);
  if (!count && before > 0 && oldPer != null)
    await addLot({ pool, game_id: gameId, source: "opening", qty: before, unit_cost: oldPer, note: "saldo sebelum pembelian pertama" });
  const lotId = await addLot({ pool, game_id: gameId, source: "pool", qty: bought, unit_cost: perUnit, note, created_at: now });
  if (lotId) await supabaseAdmin.from("item_restocks").update({ lot_id: lotId }).eq("created_at", now).eq("game_id", gameId).eq("note", note.slice(0, 200));
  await refreshPoolCost(pool);
  await lockOrderCosts().catch(() => 0);
  // stok di Itemku: tiap nominal + (Yen dibeli ÷ isi nominal) — berapa kali nominal itu bisa dibeli dari pembelian ini
  // Sinkron stok mata uang nyala → stok semua nominal diatur ulang dari Yen tersedia (lib/currencyStock), bukan ditambah
  let stockJobs = 0;
  const synced = await syncCurrencyStock(gameId).catch(() => null);
  if (synced) stockJobs = synced.jobs;
  else if (b.add_stock === true) {
    const jobs = list
      .map((o) => ({ o, delta: Math.floor(bought / o.amount) }))
      .filter((x) => x.delta > 0)
      .map(({ o, delta }) => ({ kind: "stock", product_id: o.product_id, game_id: o.game_id, product_name: o.name, stock_delta: delta, created_by: user }));
    if (jobs.length) {
      const { error: je } = await supabaseAdmin.from("item_price_jobs").insert(jobs);
      if (!je) stockJobs = jobs.length;
    }
  }
  return NextResponse.json({ success: true, per_unit: newPer, updated: recs.length, stock_jobs: stockJobs });
}

export async function DELETE(req: Request) {
  const g = guard(req);
  if (g.err) return g.err;
  const rid = Number(new URL(req.url).searchParams.get("id"));
  if (!Number.isSafeInteger(rid) || rid <= 0) return fail("id wajib");
  const { data: r } = await supabaseAdmin.from("item_restocks").select("id, product_id, avg_before, lot_id").eq("id", rid).maybeSingle();
  if (!r) return fail("Catatan tidak ditemukan", 404);
  const { data: last } = await supabaseAdmin
    .from("item_restocks")
    .select("id")
    .eq("product_id", r.product_id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (last?.id !== rid) return fail("Hanya catatan terakhir dagangan ini yang bisa dibatalkan");
  // FIFO: lot dari catatan ini ikut dihapus — hanya kalau belum ada yang terjual dari lot itu.
  const { data: lots } = r.lot_id
    ? await supabaseAdmin.from("item_cost_lots").select("id, pool, qty_in, qty_left, source").eq("id", r.lot_id)
    : { data: [] as { id: number; pool: string; qty_in: number; qty_left: number; source: string }[] };
  if ((lots || []).some((l) => l.source === "set")) return fail("Catatan \"Atur modal\" tidak bisa dibatalkan — atur modal lagi dengan angka yang benar");
  if ((lots || []).some((l) => Number(l.qty_left) < Number(l.qty_in)))
    return fail("Sebagian stok restock ini sudah terjual — tidak bisa dibatalkan");
  if (lots?.length) await supabaseAdmin.from("item_cost_lots").delete().in("id", lots.map((l) => l.id));
  if (lots?.length) await supabaseAdmin.from("item_restocks").delete().eq("lot_id", r.lot_id); // beli sekaligus: semua baris pembelian itu
  await supabaseAdmin.from("item_restocks").delete().eq("id", rid);
  if (lots?.length) {
    for (const pool of new Set(lots.map((l) => l.pool as string))) await refreshPoolCost(pool);
    return NextResponse.json({ success: true });
  }
  await supabaseAdmin
    .from("item_own_products")
    .update({ avg_cost: r.avg_before, avg_cost_at: new Date().toISOString() })
    .eq("product_id", r.product_id);
  return NextResponse.json({ success: true });
}
