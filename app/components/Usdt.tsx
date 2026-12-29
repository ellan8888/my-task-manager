"use client";

// Kurs USDT real-time untuk Harga Pasar: satu sumber kurs untuk semua harga di halaman.
//   UsdtProvider memuat /api/market/rate tiap 60 detik (dan saat tab kembali aktif).
//   <Usdt idr={…} /> menampilkan padanan USDT di bawah/samping harga Rupiah.

import { createContext, useCallback, useContext, useEffect, useState } from "react";

export type Rate = { idr: number; buy: number | null; sell: number | null; source: string; at: string; stale?: boolean };
type Ctx = { rate: Rate | null; error: string; refresh: () => void };

const RateCtx = createContext<Ctx>({ rate: null, error: "", refresh: () => {} });
const POLL_MS = 60_000;

export function UsdtProvider({ children }: { children: React.ReactNode }) {
  const [rate, setRate] = useState<Rate | null>(null);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/market/rate", { cache: "no-store" }).then((r) => r.json());
      if (!res.success) throw new Error(res.message || "Kurs USDT tidak terbaca");
      setRate(res.rate);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh();
    const t = setInterval(() => document.visibilityState === "visible" && refresh(), POLL_MS);
    const onVis = () => document.visibilityState === "visible" && refresh();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [refresh]);
  return <RateCtx.Provider value={{ rate, error, refresh }}>{children}</RateCtx.Provider>;
}

export const useRate = () => useContext(RateCtx);

/** Angka USDT: < 1 → 4 desimal, < 100 → 2–3 desimal, selebihnya 2 desimal. */
export function fmtUsdt(v: number) {
  const d = v < 1 ? 4 : v < 100 ? 3 : 2;
  return v.toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: d }) + " USDT";
}

export function toUsdt(idr: number | null | undefined, rate: Rate | null) {
  return idr == null || !rate ? null : idr / rate.idr;
}

export function Usdt({ idr, className = "" }: { idr: number | null | undefined; className?: string }) {
  const { rate } = useRate();
  const v = toUsdt(idr, rate);
  if (v == null) return null;
  return <span className={`tabular-nums text-[11px] text-teal-700 dark:text-teal-400 ${className}`}>≈ {fmtUsdt(v)}</span>;
}

/** Baris kurs di atas halaman. */
export function RateBar() {
  const { rate, error, refresh } = useRate();
  const time = rate ? new Date(rate.at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "";
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <span className="inline-flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200">
        <span className="w-2 h-2 rounded-full bg-teal-500 animate-pulse motion-reduce:animate-none" aria-hidden />
        1 USDT = {rate ? <span className="tabular-nums">Rp {rate.idr.toLocaleString("id-ID", { maximumFractionDigits: 0 })}</span> : "…"}
      </span>
      {rate && (
        <span className="text-xs text-slate-500">
          {rate.source}
          {rate.source === "Indodax" ? " (dibaca bot di PC)" : ""}, {rate.stale ? "kurs terakhir" : "diperbarui"} {time}
          {rate.stale ? " — bot di PC sedang tidak mengirim kurs" : ""}
          {rate.buy && rate.sell ? ` (beli Rp ${rate.sell.toLocaleString("id-ID")} / jual Rp ${rate.buy.toLocaleString("id-ID")})` : ""}
        </span>
      )}
      {error && <span className="text-xs text-rose-600 dark:text-rose-400">{error}</span>}
      <button onClick={refresh} className="text-xs font-semibold text-cyan-700 dark:text-cyan-400 hover:underline">
        Perbarui kurs
      </button>
    </div>
  );
}
