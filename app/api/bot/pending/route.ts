// app/api/bot/pending/route.ts — satu cek ringan untuk bot Itemku (Tahap 2 berbasis kejadian).
// Bot memanggil ini tiap beberapa detik; kalau salah satu antrean berisi, tugas itu langsung dijalankan
// (tidak lagi menunggu putaran panjang). Hanya jumlah — isi antrean tetap diambil lewat endpoint masing-masing.
//
//   GET → { success, pending: { retry, refetch, manual_complete, start_progress, progress_done,
//                               ganti_akun, catat_ulang, kirim_akun,
//                               stock_login, stock_sale, stock_delete }, at }   ← stok: Tahap 3
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isBotRequest } from "@/lib/auth";

export const dynamic = "force-dynamic";

const STUCK_MS = 10 * 60 * 1000;
const DELETE_MAX_ATTEMPTS = 5;   // sama dengan /accounts/stock/pending-delete // sama dengan endpoint antrean masing-masing: "diproses" > 10 menit = macet

/** "1T" → 1e12, "500K" → 500000, "Joki"/kosong → jumlah target apa adanya (sama dengan bot). */
function realTarget(count: number, unit: string | null | undefined): number {
  if (!unit || unit === "Joki") return count;
  const m = /^(\d+(?:\.\d+)?)([TBMK]?)$/i.exec(unit);
  if (!m) return count;
  const mult = ({ T: 1e12, B: 1e9, M: 1e6, K: 1e3 } as Record<string, number>)[m[2].toUpperCase()] ?? 1;
  return Math.trunc(parseFloat(m[1]) * mult);
}

async function countWhere(table: string, build: (q: any) => any): Promise<number> {
  const { count, error } = await build(supabaseAdmin.from(table).select("id", { count: "exact", head: true }));
  if (error) throw error;
  return count ?? 0;
}

async function countQueue(table: string): Promise<number> {
  const stuckBefore = new Date(Date.now() - STUCK_MS).toISOString();
  return countWhere(table, (q) => q.or(`status.eq.pending,and(status.eq.processing,updated_at.lt.${stuckBefore})`));
}

export async function GET(request: Request) {
  if (!isBotRequest(request)) {
    return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  }

  try {
    const [retry, refetch, manual, progressRows, ganti, catat, kirim, stockLogin, stockSale, stockDelete] = await Promise.all([
      countWhere("joki_orders", (q) => q.eq("bot_retry_requested", true)),
      countWhere("joki_orders", (q) => q.eq("bot_refetch_requested", true).eq("completed", false)),
      countWhere("joki_orders", (q) => q.eq("manual_complete_triggered", true)),
      supabaseAdmin
        .from("joki_orders")
        .select("order_id, start_chat_sent, progress_count, target_count, target_unit")
        .eq("queue_status", "processing")
        .eq("order_type", "progress")
        .limit(500),
      countQueue("account_replacements"),
      countQueue("income_reprocess_requests"),
      countQueue("manual_deliveries"),
      // stok antre dijual yang belum login + switch (auto_login_switch_stok_pribadi)
      countWhere("accounts_stock", (q) =>
        q.eq("deleted", false).eq("status", "queued_for_sale").eq("switched", false),
      ),
      // stok antre dijual yang belum dipajang (prioritize_ellan_stock + auto_input_stock)
      countWhere("accounts_stock", (q) => q.eq("deleted", false).eq("status", "queued_for_sale").eq("used", false)),
      // stok yang ditandai hapus & belum terhapus dari Itemku (auto_delete_from_itemku)
      countWhere("accounts_stock", (q) =>
        q.eq("deleted", true).in("delete_status", ["pending", "failed"]).lt("delete_attempts", DELETE_MAX_ATTEMPTS),
      ),
    ]);
    if (progressRows.error) throw progressRows.error;

    const rows = progressRows.data || [];
    const startProgress = rows.filter((o) => !o.start_chat_sent).length;
    const progressDone = rows.filter(
      (o) => (o.progress_count || 0) >= realTarget(o.target_count || 1, o.target_unit),
    ).length;

    return NextResponse.json({
      success: true,
      pending: {
        retry,
        refetch,
        manual_complete: manual,
        start_progress: startProgress,
        progress_done: progressDone,
        ganti_akun: ganti,
        catat_ulang: catat,
        kirim_akun: kirim,
        stock_login: stockLogin,
        stock_sale: stockSale,
        stock_delete: stockDelete,
      },
      at: new Date().toISOString(),
    });
  } catch (e) {
    return NextResponse.json({ success: false, message: (e as Error).message }, { status: 500 });
  }
}
