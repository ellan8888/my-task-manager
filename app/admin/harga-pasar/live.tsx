"use client";

// Potongan untuk Harga Pasar yang memperbarui diri sendiri: tanda harga naik/turun + keterangan "Diperbarui …".

import { useCallback, useEffect, useRef, useState } from "react";

const MOVE_MS = 5 * 60_000; // tanda naik/turun hilang setelah 5 menit

export type Move = { from: number; at: number };
export type LiveInfo = { at: number; failed: boolean };

/** Bandingkan harga tiap kali data dimuat; yang berubah dicatat selama 5 menit. */
export function usePriceMoves() {
  const prev = useRef(new Map<number, number>());
  const [moves, setMoves] = useState<Map<number, Move>>(new Map());
  const track = useCallback((rows: { product_id: number; price: number | null }[]) => {
    const now = Date.now();
    const found: [number, Move][] = [];
    for (const r of rows) {
      if (r.price == null) continue;
      const before = prev.current.get(r.product_id);
      if (before != null && before !== r.price) found.push([r.product_id, { from: before, at: now }]);
      prev.current.set(r.product_id, r.price);
    }
    setMoves((m) => {
      const keep = [...m].filter(([, v]) => now - v.at < MOVE_MS);
      return found.length || keep.length !== m.size ? new Map([...keep, ...found]) : m;
    });
  }, []);
  return { moves, track };
}

export function PriceMove({ price, move }: { price: number | null; move: Move | undefined }) {
  if (price == null || !move || move.from === price) return null;
  const up = price > move.from;
  return (
    <div className="text-[11px] font-semibold tabular-nums whitespace-nowrap text-amber-700 dark:text-amber-400">
      <i className={`fa-solid ${up ? "fa-arrow-up" : "fa-arrow-down"} mr-1`}></i>
      {up ? "naik" : "turun"} dari Rp {move.from.toLocaleString("id-ID")}
    </div>
  );
}

export function LiveStatus({ info }: { info: LiveInfo | null }) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);
  if (!info) return null;
  const sec = Math.max(0, Math.round((now - info.at) / 1000));
  const ago = sec < 5 ? "baru saja" : sec < 60 ? `${sec} detik lalu` : `${Math.floor(sec / 60)} menit lalu`;
  return (
    <p className={`text-xs ${info.failed ? "text-amber-700 dark:text-amber-400" : "text-slate-500"}`}>
      <i className={`fa-solid ${info.failed ? "fa-triangle-exclamation" : "fa-rotate"} mr-1.5`}></i>
      {info.failed ? `Gagal memperbarui, dicoba lagi otomatis. Data terakhir ${ago}.` : `Diperbarui ${ago}, otomatis saat harga berubah`}
    </p>
  );
}
