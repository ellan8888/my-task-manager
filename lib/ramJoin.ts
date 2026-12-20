// lib/ramJoin.ts — join game otomatis lewat RAM: cari game dari judul produk, antrean join, status di card.
// Server only (kecuali gameFromProduct / resolveGame yang juga aman dipakai di browser — lihat ramJoinShared.ts).
import { findRamAccount } from "@/lib/ramNames";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { gameFromProduct, resolveGame, type RobloxGame } from "@/lib/ramJoinShared";

export { gameFromProduct, resolveGame, type RobloxGame };

/** Daftar akun RAM dianggap masih berlaku kalau dikirim bot dalam 3 menit terakhir. */
export const RAM_ACCOUNTS_FRESH_SEC = 180;
/** Join otomatis hanya dicoba sampai sekian lama setelah card mulai processing (akun bisa ditambah ke RAM belakangan). */
export const AUTOJOIN_WINDOW_MIN = 30;

export async function loadGames(): Promise<RobloxGame[]> {
  const { data, error } = await supabaseAdmin
    .from("roblox_games")
    .select("id, place_id, name, aliases")
    .order("name");
  if (error) throw new Error(error.message);
  return (data ?? []).map((g) => ({ ...g, place_id: Number(g.place_id) }));
}

/** Username (huruf kecil) yang ada di RAM — hanya kalau daftarnya masih segar. */
export async function loadRamUsernames(): Promise<{ fresh: boolean; usernames: Set<string>; seenAt: string | null }> {
  const { data, error } = await supabaseAdmin.from("ram_accounts").select("username_lc, names, seen_at");
  if (error) throw new Error(error.message);
  const rows = data ?? [];
  const seenAt = rows.reduce<string | null>((m, r) => (!m || r.seen_at > m ? r.seen_at : m), null);
  const fresh = !!seenAt && Date.now() - new Date(seenAt).getTime() < RAM_ACCOUNTS_FRESH_SEC * 1000;
  // nama lain akun (nama tampilan / alias RoALT) juga dihitung "ada di RAM"
  return {
    fresh,
    usernames: new Set(fresh ? rows.flatMap((r) => [r.username_lc, ...((r.names as string[] | null) || [])]) : []),
    seenAt,
  };
}

type OrderForJoin = {
  order_id: string;
  product: string | null;
  roblox_username: string | null;
  rf_slot: number | null;
};

export type QueueJoinResult =
  | { ok: true; job_id: number; place_id: number; game: string }
  | { ok: false; code: "no_username" | "not_in_ram" | "redfinger" | "unmapped" | "busy" | "error"; message: string };

/** Masukkan satu card ke antrean join. Dipakai tombol "Join Game" dan join otomatis. */
export async function queueJoin(
  order: OrderForJoin,
  source: "auto" | "button" | "rejoin",
  ctx: { games: RobloxGame[]; ramUsernames: Set<string>; requestedBy?: string },
): Promise<QueueJoinResult> {
  const uname = (order.roblox_username || "").trim();
  if (!uname || uname === "-") return { ok: false, code: "no_username", message: "Card belum punya username Roblox" };
  if (order.rf_slot != null) return { ok: false, code: "redfinger", message: "Order ini dikerjakan di HP Redfinger" };
  if (!ctx.ramUsernames.has(uname.toLowerCase()))
    return { ok: false, code: "not_in_ram", message: `Akun ${uname} tidak ada di RAM` };
  const game = resolveGame(order.product, ctx.games);
  if (!game) {
    return {
      ok: false,
      code: "unmapped",
      message: `Game "${gameFromProduct(order.product) ?? "?"}" belum dipetakan ke Place ID`,
    };
  }

  // kartu boleh memakai nama lain akun → antrean memakai username ASLI (bot & RoALT mengenalnya)
  const acc = await findRamAccount(uname);
  const { data, error } = await supabaseAdmin
    .from("ram_join_jobs")
    .insert({
      order_id: order.order_id,
      username: acc?.username ?? uname,
      place_id: game.place_id,
      source,
      requested_by: ctx.requestedBy ?? null,
    })
    .select("id")
    .single();
  if (error) {
    if (error.code === "23505") return { ok: false, code: "busy", message: `Akun ${uname} sudah ada di antrean join` };
    return { ok: false, code: "error", message: error.message };
  }
  await supabaseAdmin
    .from("joki_orders")
    .update({ ram_join_status: "queued", ram_join_error: null, ram_join_at: new Date().toISOString() })
    .eq("order_id", order.order_id);
  return { ok: true, job_id: data.id, place_id: game.place_id, game: game.name };
}

/** Card processing yang belum diputuskan join otomatisnya → masuk antrean (sekali per card). */
export async function queueAutoJoins(): Promise<number> {
  const { fresh, usernames } = await loadRamUsernames();
  if (!fresh) return 0; // daftar akun RAM basi → jangan ambil keputusan

  const { data: orders, error } = await supabaseAdmin
    .from("joki_orders")
    .select("order_id, product, roblox_username, rf_slot, processing_started_at")
    .eq("queue_status", "processing")
    .eq("completed", false)
    .is("ram_autojoin_at", null)
    .limit(50);
  if (error) throw new Error(error.message);
  if (!orders?.length) return 0;

  const games = await loadGames();
  let queued = 0;
  const now = new Date().toISOString();
  for (const o of orders) {
    const startedAt = o.processing_started_at ? new Date(o.processing_started_at).getTime() : Date.now();
    const expired = Date.now() - startedAt > AUTOJOIN_WINDOW_MIN * 60_000;
    const r = await queueJoin(o, "auto", { games, ramUsernames: usernames, requestedBy: "auto" });

    if (r.ok) {
      queued++;
      await supabaseAdmin.from("joki_orders").update({ ram_autojoin_at: now }).eq("order_id", o.order_id);
    } else if (r.code === "not_in_ram" || r.code === "no_username") {
      // akun mungkin baru ditambah ke RAM sebentar lagi → coba lagi, sampai batas waktu
      if (expired) await supabaseAdmin.from("joki_orders").update({ ram_autojoin_at: now }).eq("order_id", o.order_id);
    } else {
      // Redfinger / game belum dipetakan / sudah antre → keputusan final untuk join otomatis
      await supabaseAdmin
        .from("joki_orders")
        .update({
          ram_autojoin_at: now,
          ...(r.code === "unmapped" ? { ram_join_status: "unmapped", ram_join_error: r.message, ram_join_at: now } : {}),
        })
        .eq("order_id", o.order_id);
    }
  }
  return queued;
}
