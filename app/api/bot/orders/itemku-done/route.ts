// app/api/bot/orders/itemku-done/route.ts — bot (header x-bot-api-key) membersihkan card order joki yang
// sudah SELESAI di Itemku (status 4 = pembeli sudah konfirmasi / otomatis terkonfirmasi).
//
//   GET  → card yang masih ada: { orders: [{ order_id, queue_status, created_at }] }
//   POST { orders: [{ order_id, itemku_status, confirmed_at? }] }
//        → card dengan itemku_status 4 ditutup seperti tombol "Selesai": akun Roblox ditutup di RAM
//          (kecuali akun yang sama masih dipakai card lain), log egg dihapus, card dihapus, antrean naik.
//          Status lain diabaikan. Hasil per order dikembalikan.
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { completeOrderCard, type CompleteResult } from "@/lib/completeOrder";
import { promoteQueue } from "@/lib/queuePromote";

export const dynamic = "force-dynamic";

const ITEMKU_DONE = 4;
const MAX_PER_CALL = 50;

const isBot = (request: Request) => {
  const key = process.env.BOT_API_KEY;
  return !!key && request.headers.get("x-bot-api-key") === key;
};

export async function GET(request: Request) {
  if (!isBot(request)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  const { data, error } = await supabaseAdmin
    .from("joki_orders")
    .select("order_id, queue_status, created_at")
    .order("created_at", { ascending: true })
    .limit(500);
  if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  return NextResponse.json({ success: true, orders: data ?? [] });
}

export async function POST(request: Request) {
  if (!isBot(request)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  let body: { orders?: { order_id?: string; itemku_status?: number; confirmed_at?: string | null }[] };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Body tidak valid" }, { status: 400 });
  }
  const done = (body.orders ?? [])
    .filter((o) => typeof o?.order_id === "string" && /^OD\d{6,}$/.test(o.order_id) && Number(o.itemku_status) === ITEMKU_DONE)
    .slice(0, MAX_PER_CALL);
  if (!done.length) return NextResponse.json({ success: true, results: [] });

  const ids = [...new Set(done.map((o) => o.order_id as string))];
  const { data: rows, error } = await supabaseAdmin
    .from("joki_orders")
    .select("order_id, roblox_username")
    .in("order_id", ids);
  if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });

  const results: CompleteResult[] = [];
  for (const row of rows ?? []) {
    try {
      results.push(await completeOrderCard(row, "Bot (selesai di Itemku)"));
    } catch (e) {
      results.push({ order_id: row.order_id, deleted: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  const found = new Set((rows ?? []).map((r) => r.order_id));
  for (const id of ids) if (!found.has(id)) results.push({ order_id: id, deleted: false, already_deleted: true });

  if (results.some((r) => r.deleted)) {
    await promoteQueue().catch((e) => console.error("[ItemkuDone] promote gagal:", e));
  }
  return NextResponse.json({ success: true, results });
}
