// lib/completeOrder.ts — tutup satu card order joki: tutup akun Roblox di RAM, hapus log egg, hapus card,
// lalu (opsional) kabari Discord. Dipakai tombol "Selesai" (admin / pembeli) dan bot saat order
// sudah SELESAI di Itemku (status 4). Server only.
import { findRamAccount } from "@/lib/ramNames";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { removeFromRam } from "@/lib/ram";
import { removeShots } from "@/lib/joinShot";

export type CompleteResult = {
  order_id: string;
  deleted: boolean;          // card benar-benar terhapus oleh panggilan ini
  already_deleted?: boolean; // card sudah tidak ada sebelumnya
  ram?: "closed" | "skipped_shared" | "failed" | "none";
  error?: string;
};

type OrderRow = { order_id: string; roblox_username?: string | null };

export async function completeOrderCard(
  order: OrderRow,
  by: string,
  opts: { notifyDiscord?: boolean } = {},
): Promise<CompleteResult> {
  const orderId = order.order_id;
  const res: CompleteResult = { order_id: orderId, deleted: false, ram: "none" };

  // 1. Tutup akun Roblox — KECUALI akun yang sama masih dipakai card lain (pembeli dengan 2 order aktif)
  const uname = (order.roblox_username || "").trim();
  if (uname && uname !== "-") {
    const { count: others } = await supabaseAdmin
      .from("joki_orders")
      .select("id", { count: "exact", head: true })
      .eq("roblox_username", uname)
      .neq("order_id", orderId);
    if ((others ?? 0) > 0) {
      res.ram = "skipped_shared";
    } else {
      // a) Bot di PC menutup jendela Roblox akun ini (lewat pembantu Administrator, berdasarkan log Roblox).
      //    Tidak bergantung pada RAM modifikasi → tetap jalan di RAM versi resmi.
      const closeQueued = await queueRobloxClose(uname, by);
      // b) Hapus akun dari RAM (API RemoveAccount — tambahan kita di RAM)
      const ram = await removeFromRam((await findRamAccount(uname))?.username ?? uname);
      res.ram = ram.success || closeQueued ? "closed" : "failed";
      if (!ram.success) console.error(`[CompleteOrder] Gagal hapus akun ${uname} dari RAM: ${ram.message}`);
    }
  }

  // 2. Log egg order ini
  try {
    const { error } = await supabaseAdmin.from("eternal_egg_logs").delete().eq("order_id", orderId);
    if (error) console.warn(`[CompleteOrder] Gagal hapus eternal_egg_logs ${orderId}:`, error.message);
  } catch (e) {
    console.error(`[CompleteOrder] Error hapus eternal_egg_logs ${orderId}:`, e);
  }

  // 2b. Antrean join game yang belum jalan untuk order ini tidak berlaku lagi
  await supabaseAdmin
    .from("ram_join_jobs")
    .update({ status: "cancelled", error: "Order selesai", finished_at: new Date().toISOString() })
    .eq("order_id", orderId)
    .eq("status", "queued");

  // 3. Hapus card (idempotent)
  const { error, count } = await supabaseAdmin
    .from("joki_orders")
    .delete({ count: "exact" })
    .eq("order_id", orderId);
  if (error) {
    res.error = error.message;
    return res;
  }
  if (!count) {
    res.already_deleted = true;
    return res;
  }
  res.deleted = true;
  // foto bukti masuk game ikut dihapus
  await removeShots(orderId).catch((e) => console.warn(`[CompleteOrder] Gagal hapus foto join ${orderId}:`, e));
  console.log(`[CompleteOrder] ✅ ${orderId} dihapus oleh ${by}`);

  // 4. Kabar Discord (opsional)
  const webhookUrl = process.env.DISCORD_WEBHOOK_ORDER || "";
  if (opts.notifyDiscord !== false && webhookUrl) {
    fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: `✅ **Order Selesai & Card Dihapus**\nOrder: \`${orderId}\`\nBy: **${by}**`,
      }),
    }).catch(() => {});
  }
  return res;
}

/** Masukkan perintah "tutup jendela Roblox" untuk bot. true kalau UserID akunnya dikenal dari daftar akun RAM. */
async function queueRobloxClose(username: string, by: string): Promise<boolean> {
  try {
    const acc = await findRamAccount(username);   // username asli ATAU nama lain akun
    if (!acc?.user_id) return false;
    const { error } = await supabaseAdmin
      .from("ram_commands")
      .insert({ kind: "close", user_id: String(acc.user_id), requested_by: by });
    if (error) {
      console.warn(`[CompleteOrder] Gagal antre tutup Roblox ${username}:`, error.message);
      return false;
    }
    return true;
  } catch (e) {
    console.warn(`[CompleteOrder] Gagal antre tutup Roblox ${username}:`, e);
    return false;
  }
}
