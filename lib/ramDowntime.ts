// lib/ramDowntime.ts — akun masuk game lagi setelah terputus: tutup catatan terputus dan ganti waktu yang hilang.
// Dipakai oleh /api/bot/ram/report (join lewat antrean bot) dan /api/bot/ram/joined (join dari luar, mis. RAM langsung).
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { extendOrderTime } from "@/lib/extendTime";

const MIN_COMPENSATE_SEC = 30;

/** Akun masuk game lagi setelah terputus → waktu joki diperpanjang sebesar lama akun di luar game. */
export async function compensateDowntime(orderId: string, joinedAt?: Date) {
  const { data: o } = await supabaseAdmin
    .from("joki_orders")
    .select("ram_down_since, ram_downtime_sec, estimated_end_at, queue_status, completed, ram_drop_note")
    .eq("order_id", orderId)
    .maybeSingle();
  if (!o) return;
  if (!o.ram_down_since) {
    // tidak ada catatan waktu terputus, tapi kartu masih bertuliskan "join ulang" → tandai sudah masuk lagi
    if (o.ram_drop_note && / — join ulang( oleh RoALT)?$/.test(o.ram_drop_note)) {
      const hm = new Date(joinedAt ?? Date.now()).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
      await supabaseAdmin
        .from("joki_orders")
        .update({ ram_drop_note: `${o.ram_drop_note.split(" — ")[0]} — masuk lagi ${hm}` })
        .eq("order_id", orderId);
    }
    return;
  }
  const until = joinedAt ? joinedAt.getTime() : Date.now();
  const sec = Math.round((until - new Date(o.ram_down_since).getTime()) / 1000);
  const hmNow = new Date(joinedAt ?? Date.now()).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
  // order progress (tanpa hitung mundur), sudah selesai, atau terputus sebentar saja → tanpa tambah waktu,
  // tapi catatannya tetap ditutup ("— masuk lagi HH.MM") supaya card tidak terus terlihat "join ulang"
  if (!o.estimated_end_at || o.completed || o.queue_status !== "processing" || sec < MIN_COMPENSATE_SEC) {
    const patch: Record<string, unknown> = { ram_down_since: null };
    if (o.ram_drop_note) patch.ram_drop_note = `${o.ram_drop_note.split(" — ")[0]} — masuk lagi ${hmNow}`;
    await supabaseAdmin.from("joki_orders").update(patch).eq("order_id", orderId);
    return;
  }
  const minutes = Math.ceil(sec / 60);
  const note = `${(o.ram_drop_note || "").split(" — ")[0]} — masuk lagi ${hmNow}, waktu +${minutes} menit`;
  const r = await extendOrderTime(orderId, minutes, {
    ram_down_since: null,
    ram_downtime_sec: (o.ram_downtime_sec || 0) + minutes * 60,
    ram_drop_note: note,
  });
  if (!r.ok) console.error("[RAM report] ganti waktu gagal:", r.message);
}
