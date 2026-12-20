// lib/ramNames.ts — mencocokkan nama di kartu dengan akun di RAM/RoALT.
// Kartu boleh berisi username ASLI Roblox atau nama lain akun itu (nama tampilan Roblox / alias di RoALT),
// mis. kartu "MyMe_1213" untuk akun @BaconPixel379. Nama lain dikirim bot lewat /api/bot/ram/sync (kolom names).
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export type RamAccount = { username: string; username_lc: string; user_id: number | null; names: string[] | null };

export const normName = (s: string | null | undefined) => (s || "").trim().replace(/^@/, "").toLowerCase();

/** Semua nama (huruf kecil) yang menunjuk ke akun ini. */
export function accountKeys(acc: Pick<RamAccount, "username_lc" | "names">): Set<string> {
  return new Set([acc.username_lc, ...(acc.names || [])].map(normName).filter(Boolean));
}

/** Nama di kartu menunjuk ke akun ini? */
export const cardIsAccount = (cardName: string | null | undefined, acc: Pick<RamAccount, "username_lc" | "names">) =>
  accountKeys(acc).has(normName(cardName));

/** Akun RAM dari nama di kartu: username asli dulu, lalu nama lain (hanya kalau tepat satu akun yang cocok). */
export async function findRamAccount(cardName: string | null | undefined): Promise<RamAccount | null> {
  const n = normName(cardName);
  if (!n || n === "-") return null;
  const cols = "username, username_lc, user_id, names";
  const { data: exact } = await supabaseAdmin.from("ram_accounts").select(cols).eq("username_lc", n).maybeSingle();
  if (exact) return exact as RamAccount;
  const { data: other } = await supabaseAdmin.from("ram_accounts").select(cols).contains("names", [n]).limit(2);
  return other && other.length === 1 ? (other[0] as RamAccount) : null;
}
