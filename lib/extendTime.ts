// lib/extendTime.ts — perpanjang waktu selesai order joki (dipakai tombol Tambah Waktu admin & ganti waktu terputus).
// Server only.
import { supabaseAdmin } from "@/lib/supabaseAdmin";

const WIB_OFFSET_MS = 7 * 3600_000;
const pad = (n: number) => String(n).padStart(2, "0");

type OrderTime = {
  estimated_end_at: string | null;
  schedule_date: string | null;
  schedule_time: string | null;
  queue_status: string | null;
};

/** Hitung jam selesai baru: dari jam selesai sekarang (atau SEKARANG kalau sudah lewat) + menit. */
export function computeExtension(order: OrderTime, addMinutes: number) {
  let base: number;
  if (order.estimated_end_at) base = new Date(order.estimated_end_at).getTime();
  else if (order.schedule_date && order.schedule_time)
    base = new Date(`${order.schedule_date}T${order.schedule_time}+07:00`).getTime();
  else base = Date.now();
  base = Math.max(base, Date.now());
  const endMs = base + addMinutes * 60_000;
  const w = new Date(endMs + WIB_OFFSET_MS);
  return {
    estimated_end_at: new Date(endMs).toISOString(),
    schedule_date: `${w.getUTCFullYear()}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}`,
    schedule_time: `${pad(w.getUTCHours())}:${pad(w.getUTCMinutes())}:${pad(w.getUTCSeconds())}`,
  };
}

/** Perpanjang order. extra = kolom tambahan yang ikut disimpan. */
export async function extendOrderTime(orderId: string, addMinutes: number, extra: Record<string, unknown> = {}) {
  const { data: order, error } = await supabaseAdmin
    .from("joki_orders")
    .select("estimated_end_at, schedule_date, schedule_time, queue_status")
    .eq("order_id", orderId)
    .maybeSingle();
  if (error || !order) return { ok: false as const, message: "Order tidak ditemukan" };
  const next = computeExtension(order, addMinutes);
  const { error: upErr } = await supabaseAdmin
    .from("joki_orders")
    .update({
      ...next,
      // waktu selesai berubah → notifikasi "Jokian Selesai" dikirim lagi di waktu yang baru
      reminder_sent: false,
      queue_status: "processing",
      processing_started_at: order.queue_status === "processing" ? undefined : new Date().toISOString(),
      ...extra,
    })
    .eq("order_id", orderId);
  if (upErr) return { ok: false as const, message: upErr.message };
  return { ok: true as const, ...next };
}
