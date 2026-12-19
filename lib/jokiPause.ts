// lib/jokiPause.ts — waktu joki DIJEDA selama akun bermasalah (terputus, crash, kena kick, macet join).
// Selama ram_down_since terisi, hitung mundur berhenti di titik itu: "sekarang" efektif = saat masalah mulai.
// Saat akun masuk game lagi, compensateDowntime() memperpanjang estimated_end_at sebesar lama masalahnya,
// jadi hitung mundur lanjut dari sisa yang sama. "Dibuka di tempat lain" (pembeli login) tidak menjeda waktu.

type PausableOrder = {
  ram_down_since?: string | null;
  queue_status?: string | null;
  completed?: boolean | null;
};

/** Waktu joki sedang dijeda karena akun bermasalah? */
export function isJokiPaused(o: PausableOrder | null | undefined): boolean {
  return !!o?.ram_down_since && o.queue_status === "processing" && !o.completed;
}

/** "Sekarang" untuk hitung mundur: dibekukan di awal masalah selama waktu dijeda. */
export function effectiveNow(o: PausableOrder | null | undefined, now: number): number {
  if (!isJokiPaused(o)) return now;
  const t = Date.parse(o!.ram_down_since as string);
  return Number.isFinite(t) ? Math.min(now, t) : now;
}
