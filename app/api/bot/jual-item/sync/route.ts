// app/api/bot/jual-item/sync/route.ts — bot jual item (tokoku-bot) ↔ My Task, satu permintaan tiap beberapa detik.
// Body:  { orders?: ItemOrder[], state?: object, config?: object (hanya bila My Task belum punya pengaturan),
//          results?: [{ id, ok, message }] }
// Balas: { success, settings: { version, config } | null, commands: [{ id, order_id, action, payload }] }
// Order yang baru masuk ke status "perlu dicek" → notifikasi ke Ellan (sekali per status).
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isBotRequest } from "@/lib/auth";
import { notify } from "@/lib/notify";
import { lockOrderCosts } from "@/lib/itemProfit";
import { syncAllCurrencyStock } from "@/lib/currencyStock";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const str = (v: unknown, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : null);
const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : null);
const iso = (v: unknown) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : null);

const ALERT: Record<string, string> = {
  problem: "perlu dicek",
  waiting_stock: "menunggu stok",
  unmapped: "produk belum dikenali",
};
const RESEND_AFTER_MS = 3 * 60_000; // aksi terkirim tapi belum ada hasil (bot restart) → dikirim lagi

type InOrder = Record<string, unknown>;

export async function POST(req: Request) {
  if (!isBotRequest(req)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ success: false, message: "body tidak valid" }, { status: 400 });
  const now = new Date().toISOString();
  let ordersChanged = false;

  // 1. order
  const incoming: InOrder[] = Array.isArray(body.orders) ? body.orders.slice(0, 200) : [];
  if (incoming.length) {
    const rows = incoming
      .map((o) => ({
        id: str(o.id, 40),
        game: str(o.game, 80),
        game_key: str(o.game_key, 10),
        title: str(o.title, 300),
        qty: int(o.qty),
        items_text: str(o.items_text, 500),
        status: str(o.status, 30),
        problem: str(o.problem, 500),
        buyer: str(o.buyer, 60),
        buyer_id: int(o.buyer_id),
        buyer_display: str(o.buyer_display, 80),
        buyer_itemku: str(o.buyer_itemku, 40),
        form_username: str(o.form_username, 120),
        test: o.test === true,
        events: Array.isArray(o.events) ? o.events.slice(0, 20) : [],
        created_at: iso(o.created_at),
        updated_at: iso(o.updated_at),
        delivered_at: iso(o.delivered_at),
        synced_at: now,
        // pendapatan bersih dari Itemku — bot lama tidak mengirimnya (kolom lama dibiarkan)
        ...(typeof o.income === "number" && Number.isFinite(o.income) ? { income: o.income } : {}),
      }))
      .filter((r) => r.id);
    const ids = rows.map((r) => r.id as string);
    const { data: before } = await supabaseAdmin.from("item_orders").select("id, status").in("id", ids);
    const prev = new Map((before || []).map((r) => [r.id as string, r.status as string]));
    const { error } = await supabaseAdmin.from("item_orders").upsert(rows, { onConflict: "id" });
    if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });

    // modal order yang baru terkirim dikunci (untung harian di halaman Restock)
    if (rows.some((r) => r.status === "delivered")) await lockOrderCosts().catch(() => 0);
    ordersChanged = rows.some((r) => prev.get(r.id as string) !== r.status);

    const fresh = rows.filter((r) => r.status && ALERT[r.status] && prev.get(r.id as string) !== r.status && !r.test);
    if (fresh.length) {
      const lines = fresh.map((r) => `${r.id} · ${r.items_text || r.title} — ${ALERT[r.status as string]}`);
      await notify({
        to: "ellan",
        title: fresh.length === 1 ? "Jual Item perlu dicek" : `${fresh.length} order Jual Item perlu dicek`,
        body: lines.slice(0, 5).join("\n"),
        url: "/jual-item",
        kind: "jual_item",
        tag: "jual-item",
      }).catch(() => {});
    }
  }

  // 2. status bot
  if (body.state && typeof body.state === "object") {
    await supabaseAdmin.from("item_bot_state").upsert({ id: 1, state: body.state, updated_at: now }, { onConflict: "id" });
  }
  // stok Itemku semua nominal mata uang (Yen) mengikuti Yen yang benar-benar tersedia (lib/currencyStock)
  if (ordersChanged || body.state) await syncAllCurrencyStock({ force: ordersChanged }).catch(() => []);

  // 2b. kurs USDT dari PC (server tidak bisa membaca Indodax langsung)
  const fx = body.fx && typeof body.fx === "object" ? (body.fx as Record<string, unknown>) : null;
  if (fx && Number(fx.idr) > 0 && Number(fx.idr) < 1e7) {
    const at = typeof fx.at === "string" && !Number.isNaN(Date.parse(fx.at)) ? fx.at : now;
    await supabaseAdmin.from("fx_rate").upsert(
      {
        pair: "USDT_IDR",
        idr: Number(fx.idr),
        buy: Number(fx.buy) > 0 ? Number(fx.buy) : null,
        sell: Number(fx.sell) > 0 ? Number(fx.sell) : null,
        source: str(fx.source, 40) || "PC",
        at,
      },
      { onConflict: "pair" },
    );
  }

  // 3. hasil aksi
  const results = Array.isArray(body.results) ? body.results.slice(0, 50) : [];
  for (const r of results) {
    const id = int(r?.id);
    if (!id) continue;
    await supabaseAdmin
      .from("item_commands")
      .update({ status: r.ok ? "done" : "failed", result: str(r.message, 300), done_at: now })
      .eq("id", id)
      .in("status", ["pending", "sent"]);
  }

  // 4. pengaturan (pengaturan awal dari bot bila My Task belum punya)
  let { data: settings } = await supabaseAdmin.from("item_settings").select("version, config").eq("id", 1).maybeSingle();
  if (!settings && body.config && typeof body.config === "object") {
    const { data } = await supabaseAdmin
      .from("item_settings")
      .upsert({ id: 1, config: body.config, version: 1, updated_by: "bot", updated_at: now }, { onConflict: "id" })
      .select("version, config")
      .maybeSingle();
    settings = data;
  }

  // 5. aksi yang menunggu
  const resendBefore = new Date(Date.now() - RESEND_AFTER_MS).toISOString();
  const { data: cmds } = await supabaseAdmin
    .from("item_commands")
    .select("id, order_id, action, payload, status, sent_at")
    .in("status", ["pending", "sent"])
    .order("id", { ascending: true })
    .limit(20);
  const due = (cmds || []).filter((c) => c.status === "pending" || !c.sent_at || c.sent_at < resendBefore);
  if (due.length) {
    await supabaseAdmin.from("item_commands").update({ status: "sent", sent_at: now }).in("id", due.map((c) => c.id));
  }

  return NextResponse.json({
    success: true,
    settings: settings || null,
    commands: due.map((c) => ({ id: c.id, order_id: c.order_id, action: c.action, payload: c.payload || {} })),
  });
}
