// lib/ramJoinAll.ts — "Join semua": semua card yang sedang diproses (akun ada di pengelola akun PC, game sudah
// dipetakan) masuk antrean join sekaligus. Dipakai tombol di halaman Jokian dan bot (setelah update RoALT).
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { loadGames, loadRamUsernames, queueJoin } from "@/lib/ramJoin";

export type JoinAllResult =
  | { ok: true; queued: string[]; skipped: { username: string; reason: string }[] }
  | { ok: false; status: number; message: string };

/** joki: hanya card milik penjoki ini (null = semua). */
export async function joinAllProcessing(joki: string | null, requestedBy: string): Promise<JoinAllResult> {
  const [games, ram] = await Promise.all([loadGames(), loadRamUsernames()]);
  if (!ram.fresh)
    return { ok: false, status: 503, message: "Daftar akun belum terbaru — pastikan bot & RoALT di PC menyala" };

  let q = supabaseAdmin
    .from("joki_orders")
    .select("order_id, product, roblox_username, rf_slot, joki_name, ram_join_status")
    .eq("completed", false)
    .eq("queue_status", "processing")
    .order("processing_started_at", { ascending: true })
    .limit(100);
  if (joki) q = q.eq("joki_name", joki);
  const { data: orders, error } = await q;
  if (error) return { ok: false, status: 500, message: error.message };

  const queued: string[] = [];
  const skipped: { username: string; reason: string }[] = [];
  for (const o of orders || []) {
    const uname = (o.roblox_username || "").trim();
    if (o.ram_join_status === "queued" || o.ram_join_status === "launching") {
      skipped.push({ username: uname, reason: "sudah antre" });
      continue;
    }
    // Sama dengan tombol di card: tidak tampil (bukan di pengelola akun / Redfinger) → dilewati diam-diam
    if (!uname || o.rf_slot != null || !ram.usernames.has(uname.toLowerCase())) continue;
    const r = await queueJoin(o, "button", { games, ramUsernames: ram.usernames, requestedBy });
    if (r.ok) queued.push(uname);
    else skipped.push({ username: uname, reason: r.message });
  }
  return { ok: true, queued, skipped };
}
