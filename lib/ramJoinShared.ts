// lib/ramJoinShared.ts — bagian join game yang aman dipakai di server MAUPUN browser (tanpa database).

export type RobloxGame = { id: number; place_id: number; name: string; aliases: string[] };

/** "Joki AFK Treadmill 12 Jam | Joki AFK | Steal An Egg" → "Steal An Egg" (bagian terakhir judul). */
export function gameFromProduct(product?: string | null): string | null {
  if (!product) return null;
  const parts = product.split("|").map((p) => p.trim()).filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 1] : null;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Cocokkan nama game di judul produk dengan daftar game: persis (huruf besar/kecil diabaikan) ke nama atau alias. */
export function resolveGame(product: string | null | undefined, games: RobloxGame[]): RobloxGame | null {
  const name = gameFromProduct(product);
  if (!name) return null;
  const key = norm(name);
  return games.find((g) => norm(g.name) === key || g.aliases.some((a) => norm(a) === key)) ?? null;
}
