// app/api/jual-item/restock/report/route.ts — data rekap PDF Jual Item (khusus superadmin).
//   GET ?from=YYYY-MM-DD&to=YYYY-MM-DD[&game_id=] (tanggal WIB, maks. 366 hari; tanpa game_id = semua game)
//   → { from, to, game, totals, days: [{ date, orders, qty, income, cost, profit, no_cost, items: [...] }], restocks }
//   income = pendapatan bersih order dari Itemku; cost = modal yang dikunci saat order terkirim
//   (belum terkunci → modal rata-rata sekarang, ditandai estimated).
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSession, isSuperadmin } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fail = (message: string, status = 400) => NextResponse.json({ success: false, message }, { status });
const WIB = 7 * 3600_000;
const dayOf = (iso: string) => new Date(Date.parse(iso) + WIB).toISOString().slice(0, 10);
const isDate = (s: string | null) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

type Line = { product_id: number; name: string; game: string; orders: number; qty: number; income: number; cost: number; profit: number; no_cost: number };
type Day = { date: string; orders: number; qty: number; income: number; cost: number; profit: number; no_cost: number; estimated: number; items: Line[] };

export async function GET(req: Request) {
  const s = getSession(req);
  if (!s) return fail("Unauthorized", 401);
  if (!isSuperadmin(s)) return fail("Khusus superadmin", 403);
  const q = new URL(req.url).searchParams;
  const from = q.get("from");
  const to = q.get("to");
  if (!isDate(from) || !isDate(to) || from! > to!) return fail("Tanggal tidak valid");
  const startUtc = new Date(Date.parse(from + "T00:00:00Z") - WIB).toISOString();
  const endUtc = new Date(Date.parse(to + "T00:00:00Z") - WIB + 86400_000).toISOString();
  if (Date.parse(endUtc) - Date.parse(startUtc) > 367 * 86400_000) return fail("Rentang maksimal 1 tahun");
  const gameId = q.get("game_id") ? Number(q.get("game_id")) : null;

  const { data: own } = await supabaseAdmin.from("item_own_products").select("product_id, game_id, game_name, name, avg_cost").limit(5000);
  const prod = new Map((own || []).map((o) => [Number(o.product_id), o]));
  const ids = (own || []).filter((o) => gameId == null || o.game_id === gameId).map((o) => Number(o.product_id));
  if (!ids.length) return NextResponse.json({ success: true, from, to, game: null, totals: null, days: [], restocks: [] });

  const [{ data: orders, error }, { data: restocks }] = await Promise.all([
    supabaseAdmin
      .from("item_orders")
      .select("id, title, qty, income, cost_idr, product_id, delivered_at")
      .eq("status", "delivered")
      .eq("test", false)
      .in("product_id", ids)
      .gte("delivered_at", startUtc)
      .lt("delivered_at", endUtc)
      .order("delivered_at", { ascending: true })
      .limit(20000),
    supabaseAdmin
      .from("item_restocks")
      .select("product_id, product_name, kind, qty, price, currency, rate, cost_idr, avg_after, note, created_at")
      .in("product_id", ids)
      .gte("created_at", startUtc)
      .lt("created_at", endUtc)
      .order("created_at", { ascending: true })
      .limit(5000),
  ]);
  if (error) return fail(error.message, 500);

  const days = new Map<string, Day>();
  for (const o of orders || []) {
    const p = prod.get(Number(o.product_id));
    const d = dayOf(o.delivered_at);
    const day = days.get(d) || { date: d, orders: 0, qty: 0, income: 0, cost: 0, profit: 0, no_cost: 0, estimated: 0, items: [] };
    const qty = Math.max(1, Number(o.qty) || 1);
    const income = Number(o.income) || 0;
    let cost = o.cost_idr == null ? null : Number(o.cost_idr);
    if (cost == null && p?.avg_cost != null) {
      cost = Number(p.avg_cost) * qty;
      day.estimated++;
    }
    const pid = Number(o.product_id);
    let line = day.items.find((l) => l.product_id === pid);
    if (!line) {
      line = { product_id: pid, name: p?.name || o.title || String(pid), game: p?.game_name || "", orders: 0, qty: 0, income: 0, cost: 0, profit: 0, no_cost: 0 };
      day.items.push(line);
    }
    for (const t of [day, line]) {
      t.orders++;
      t.qty += qty;
      t.income += income;
      if (cost == null) t.no_cost++;
      else {
        t.cost += cost;
        t.profit += income - cost;
      }
    }
    days.set(d, day);
  }
  const dayList = [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
  for (const d of dayList) d.items.sort((a, b) => b.profit - a.profit || b.qty - a.qty);
  const totals = dayList.reduce(
    (a, d) => ({
      orders: a.orders + d.orders,
      qty: a.qty + d.qty,
      income: a.income + d.income,
      cost: a.cost + d.cost,
      profit: a.profit + d.profit,
      no_cost: a.no_cost + d.no_cost,
      estimated: a.estimated + d.estimated,
    }),
    { orders: 0, qty: 0, income: 0, cost: 0, profit: 0, no_cost: 0, estimated: 0 },
  );
  // total per item untuk seluruh periode
  const byItem = new Map<number, Line>();
  for (const d of dayList)
    for (const l of d.items) {
      const t = byItem.get(l.product_id) || { ...l, orders: 0, qty: 0, income: 0, cost: 0, profit: 0, no_cost: 0 };
      t.orders += l.orders;
      t.qty += l.qty;
      t.income += l.income;
      t.cost += l.cost;
      t.profit += l.profit;
      t.no_cost += l.no_cost;
      byItem.set(l.product_id, t);
    }
  const game = gameId == null ? "Semua game" : (own || []).find((o) => o.game_id === gameId)?.game_name || String(gameId);
  return NextResponse.json({
    success: true,
    from,
    to,
    game,
    totals,
    items: [...byItem.values()].sort((a, b) => b.profit - a.profit),
    days: dayList,
    restocks: restocks || [],
  });
}
