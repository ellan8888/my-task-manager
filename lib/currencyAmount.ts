// lib/currencyAmount.ts — jumlah mata uang game dari nama dagangan Currency:
//   "50K Yen" → 50_000, "1M Yen" → 1_000_000, "1,5 jt Yen" → 1_500_000, "10M Yen" → 10_000_000.
// Dipakai Restock "Beli currency sekaligus": modal tiap nominal = modal per 1 unit mata uang × jumlahnya.
const MULT: Record<string, number> = { k: 1e3, rb: 1e3, ribu: 1e3, m: 1e6, jt: 1e6, juta: 1e6, b: 1e9, miliar: 1e9 };

export function currencyAmount(name: string | null | undefined): number | null {
  const m = String(name || "")
    .toLowerCase()
    .match(/(\d+(?:[.,]\d+)*)\s*(k|rb|ribu|m|jt|juta|b|miliar)?(?![a-z])/);
  if (!m) return null;
  let raw = m[1];
  // "1.000.000" / "1,000,000" = ribuan; "1,5" / "1.5" = desimal
  if (/^\d{1,3}([.,]\d{3})+$/.test(raw)) raw = raw.replace(/[.,]/g, "");
  else raw = raw.replace(",", ".");
  const n = Number(raw) * (m[2] ? MULT[m[2]] : 1);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/** Jumlah singkat untuk tampilan: 100_000_000 → "100M", 50_000 → "50K". */
export function shortAmount(n: number): string {
  if (n >= 1e9 && n % 1e7 === 0) return `${(n / 1e9).toLocaleString("id-ID")}B`;
  if (n >= 1e6 && n % 1e4 === 0) return `${(n / 1e6).toLocaleString("id-ID")}M`;
  if (n >= 1e3 && n % 10 === 0) return `${(n / 1e3).toLocaleString("id-ID")}K`;
  return n.toLocaleString("id-ID");
}
