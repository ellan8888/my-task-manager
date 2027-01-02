// app/jual-item/restock/page.tsx — Jual Item → Restock: modal rata-rata tiap dagangan Item kita (dari Tokoku),
// catat restock (Rupiah / USDT), riwayat, dan untung harian dari order yang terkirim.
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import AppShell from "@/app/components/AppShell";
import { useCurrentUser } from "@/app/hooks/useCurrentUser";
import { useToast } from "@/app/components/ToastProvider";
import { useConfirmAsync } from "@/app/components/ConfirmDialog";
import { SkeletonList } from "@/app/components/Skeleton";
import { EmptyState } from "@/app/components/ui";
import { downloadReportPdf } from "./reportPdf";
import { currencyAmount, shortAmount } from "@/lib/currencyAmount";

type Product = {
  product_id: number;
  game_id: number;
  game_name: string | null;
  name: string | null;
  type_name?: string | null;
  price: number | null;
  stock: number | null;
  sold: number | null;
  avg_cost: number | null;
  avg_cost_at: string | null;
  updated_at: string;
  today: { qty: number; income: number; cost: number; profit: number; no_cost: number } | null;
  pool: string;
  factor: number;
};
type SyncLast = {
  available: number;
  record_left: number | null;
  pending: number;
  pending_left: number;
  account_yen: number | null;
  account_at: string | null;
  targets: { product_id: number; name: string | null; amount: number; stock: number | null; target: number }[];
  jobs: number;
  note?: string;
  at?: string;
};
type Lot = { id: number; pool: string; source: string; qty_in: number; qty_left: number; unit_cost: number; note: string | null; created_at: string };
type Restock = {
  id: number;
  product_id: number;
  product_name: string | null;
  kind: "restock" | "set";
  qty: number;
  price: number;
  currency: "IDR" | "USDT";
  rate: number | null;
  cost_idr: number;
  stock_before: number | null;
  avg_before: number | null;
  avg_after: number;
  note: string | null;
  lot_id?: number | null;
  created_by: string | null;
  created_at: string;
};
type Sum = { orders: number; qty: number; income: number; cost: number; profit: number; no_cost: number };
type Line = { product_id: number; name: string; orders: number; qty: number; income: number; cost: number; profit: number; no_cost: number };
type Day = Sum & { date: string; estimated: number; items: Line[] };
type Data = {
  games: { game_id: number; game_name: string; items: number }[];
  game_id: number | null;
  products: Product[];
  restocks: Restock[];
  lots: Record<string, Lot[]>;
  stock_sync: { enabled: boolean; last: SyncLast | null } | null;
  fifo_since: string;
  profit: { today: Sum; d7: Sum; d30: Sum; days: Day[] };
  rate: { idr: number; source: string } | null;
};

const FEE = 0.12;

/** Lot modal FIFO satu dagangan: "30 sisa @Rp1.000 · 100 @Rp2.000" (mata uang: jumlah & modal per nominal ini). */
function LotLine({ p, lots }: { p: Product; lots: Lot[] | undefined }) {
  if (!lots?.length) return null;
  const f = Number(p.factor) || 1;
  const fmtQty = (q: number) => (f > 1 ? shortAmount(q) : q.toLocaleString("id-ID"));
  return (
    <span className="mt-1 block text-[11px] font-normal text-slate-500 leading-relaxed" title="Lot modal (FIFO): yang paling kiri terjual duluan">
      {lots.slice(0, 3).map((l, i) => (
        <span key={l.id} className={i === 0 ? "text-slate-700 dark:text-slate-300" : ""}>
          {i > 0 && " · "}
          {fmtQty(Number(l.qty_left))} @{rp(Number(l.unit_cost) * f, 2)}
        </span>
      ))}
      {lots.length > 3 && ` · +${lots.length - 3} lot`}
    </span>
  );
}
const rp = (n: number | null | undefined, frac = 0) =>
  n == null ? "-" : (n < 0 ? "−" : "") + "Rp" + Math.abs(n).toLocaleString("id-ID", { maximumFractionDigits: frac });
const usdt = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: n < 1 ? 4 : 2 }) + " USDT";
const tone = (v: number) => (v < 0 ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400");
const parseNum = (s: string, cur: "IDR" | "USDT") => Number(s.replace(/\./g, cur === "IDR" ? "" : ".").replace(",", "."));
const dateLabel = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short" });
const card = "bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-2xl";
const input =
  "bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-200 text-sm rounded-xl px-3 py-2 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-violet-500 tabular-nums";

export default function RestockPage() {
  const { user: currentUser } = useCurrentUser();
  const toast = useToast();
  const [data, setData] = useState<Data | null>(null);
  const [gameId, setGameId] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/jual-item/restock${gameId ? `?game_id=${gameId}` : ""}`, { cache: "no-store" });
      const j = await r.json();
      if (j.success) setData(j);
      else toast.error(j.message || "Gagal memuat");
    } catch {
      /* coba lagi */
    }
  }, [gameId, toast]);

  useEffect(() => {
    const t = setTimeout(load, 0);
    const i = setInterval(load, 60_000);
    return () => {
      clearTimeout(t);
      clearInterval(i);
    };
  }, [load]);

  return (
    <AppShell active="jual-restock" title="Restock" subtitle="Modal rata-rata dagangan item kita dan untung harian" currentUser={currentUser}>
      {!data ? (
        <SkeletonList count={4} />
      ) : !data.games.length ? (
        <EmptyState
          icon="fa-solid fa-boxes-stacked"
          title="Belum ada dagangan item / currency"
          desc="Dagangan berjenis Item dan Currency dibaca dari Tokoku oleh bot jual item tiap 10 menit."
          color="amber"
        />
      ) : (
        <Body data={data} onPickGame={(id) => setGameId(id)} reload={load} />
      )}
    </AppShell>
  );
}

function Body({ data, onPickGame, reload }: { data: Data; onPickGame: (id: number) => void; reload: () => void }) {
  const [form, setForm] = useState<{ p: Product; kind: "restock" | "set" } | null>(null);
  const [report, setReport] = useState(false);
  const [pool, setPool] = useState(false);
  const currencyProducts = data.products.filter((p) => /^currency/i.test(String(p.type_name || "")) && currencyAmount(p.name));
  const noCost = data.products.filter((p) => p.avg_cost == null);
  const names = useMemo(() => new Map(data.products.map((p) => [p.product_id, p.name])), [data.products]);

  return (
    <div className="space-y-5">
      {/* game */}
      <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Game">
        {data.games.map((g) => (
          <button
            key={g.game_id}
            role="tab"
            aria-selected={g.game_id === data.game_id}
            onClick={() => onPickGame(g.game_id)}
            className={`press px-4 py-2 rounded-xl text-sm font-bold border transition ${
              g.game_id === data.game_id
                ? "bg-violet-600 border-violet-600 text-white shadow-md shadow-violet-600/30"
                : "bg-white dark:bg-slate-900/50 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-violet-400"
            }`}
          >
            {g.game_name} <span className="opacity-70 font-semibold">· {g.items}</span>
          </button>
        ))}
      </div>
        <button
          onClick={() => setReport((v) => !v)}
          aria-expanded={report}
          className="press px-4 py-2 rounded-xl text-sm font-bold border bg-white dark:bg-slate-900/50 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-violet-400"
        >
          <i className="fa-solid fa-file-pdf mr-2 text-rose-500"></i>Rekap PDF
        </button>
        {currencyProducts.length > 0 && (
          <button
            onClick={() => setPool((v) => !v)}
            aria-expanded={pool}
            className="press px-4 py-2 rounded-xl text-sm font-bold bg-violet-600 hover:bg-violet-700 text-white shadow-md shadow-violet-600/30"
          >
            <i className="fa-solid fa-coins mr-2"></i>Beli currency sekaligus
          </button>
        )}
      </div>

      {report && (
        <ReportPanel
          gameId={data.game_id}
          gameName={data.games.find((g) => g.game_id === data.game_id)?.game_name || ""}
          onClose={() => setReport(false)}
        />
      )}

      {currencyProducts.length > 0 && data.game_id && (
        <StockSyncCard gameId={data.game_id} sync={data.stock_sync} onChanged={reload} />
      )}

      {/* untung */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {(
          [
            ["Hari ini", data.profit.today],
            ["7 hari", data.profit.d7],
            ["30 hari", data.profit.d30],
          ] as [string, Sum][]
        ).map(([label, s]) => (
          <div key={label} className={`${card} p-4`}>
            <p className="text-xs font-semibold text-slate-500">Untung bersih {label.toLowerCase()}</p>
            <p className={`text-2xl font-black tabular-nums mt-1 ${tone(s.profit)}`}>{rp(s.profit)}</p>
            <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
              {s.orders} order · {s.qty} terjual · pendapatan {rp(s.income)} · modal {rp(s.cost)}
            </p>
            {s.no_cost > 0 && <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-0.5">{s.no_cost} order belum dihitung — modalnya belum diisi</p>}
          </div>
        ))}
      </div>

      {noCost.length > 0 && (
        <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-xl px-3 py-2">
          <i className="fa-solid fa-circle-info mr-1.5"></i>
          {noCost.length} dagangan belum punya modal. Isi lewat <b>Atur modal</b> (modal stok yang ada sekarang), lalu catat restock berikutnya
          lewat <b>Restock</b>.
        </p>
      )}

      {/* dagangan */}
      <div className={`${card} overflow-hidden`}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-[11px] text-slate-500 text-left border-b border-slate-100 dark:border-slate-800">
                <th className="font-semibold px-4 py-2.5">Dagangan</th>
                <th className="font-semibold px-3 py-2.5 text-right">Stok</th>
                <th className="font-semibold px-3 py-2.5 text-right">Harga jual</th>
                <th className="font-semibold px-3 py-2.5 text-right" title="FIFO: stok yang dibeli duluan terjual duluan">Modal (FIFO)</th>
                <th className="font-semibold px-3 py-2.5 text-right">Untung / unit</th>
                <th className="font-semibold px-3 py-2.5 text-right">Hari ini</th>
                <th className="px-4 py-2.5"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.products.map((p) => {
                const net = p.price == null ? null : p.price * (1 - FEE);
                const unit = net != null && p.avg_cost != null ? net - Number(p.avg_cost) : null;
                return (
                  <tr key={p.product_id}>
                    <td className="px-4 py-3 min-w-[180px]">
                      <p className="font-semibold text-slate-800 dark:text-slate-100">
                        {p.name}
                        {/^currency/i.test(String(p.type_name || "")) && (
                          <span className="ml-2 align-middle rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">Currency</span>
                        )}
                      </p>
                      <p className="text-[11px] text-slate-500">{p.sold ?? 0} terjual total</p>
                    </td>
                    <td className={`px-3 py-3 text-right tabular-nums ${p.stock === 0 ? "text-rose-600 dark:text-rose-400 font-bold" : ""}`}>
                      {p.stock?.toLocaleString("id-ID") ?? "-"}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {rp(p.price)}
                      <span className="block text-[11px] text-slate-500">bersih {rp(net, 2)}</span>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {p.avg_cost == null ? (
                        <span className="text-amber-600 dark:text-amber-400 text-xs font-semibold">belum diisi</span>
                      ) : (
                        <>
                          <b>{rp(Number(p.avg_cost), 2)}</b>
                          {data.rate && <span className="block text-[11px] text-teal-700 dark:text-teal-400">≈ {usdt(Number(p.avg_cost) / data.rate.idr)}</span>}
                          <LotLine p={p} lots={data.lots?.[p.pool]} />
                        </>
                      )}
                    </td>
                    <td className={`px-3 py-3 text-right tabular-nums font-semibold ${unit == null ? "text-slate-400" : tone(unit)}`}>
                      {unit == null ? "-" : rp(unit, 2)}
                      {unit != null && Number(p.avg_cost) > 0 && <span className="block text-[11px] font-normal">{Math.round((unit / Number(p.avg_cost)) * 100)}%</span>}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {p.today ? (
                        <>
                          <span className={`font-semibold ${p.today.no_cost ? "text-slate-500" : tone(p.today.profit)}`}>
                            {p.today.no_cost ? "-" : rp(p.today.profit)}
                          </span>
                          <span className="block text-[11px] text-slate-500">{p.today.qty} terjual</span>
                        </>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <button
                        onClick={() => setForm({ p, kind: "restock" })}
                        className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold"
                      >
                        Restock
                      </button>
                      <button
                        onClick={() => setForm({ p, kind: "set" })}
                        className="ml-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-500/10"
                      >
                        Atur modal
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {pool && (
        <PoolForm
          gameId={data.game_id!}
          products={currencyProducts}
          lots={data.lots?.[`cur:${data.game_id}`]}
          rate={data.rate}
          onClose={() => setPool(false)}
          onSaved={() => {
            setPool(false);
            reload();
          }}
        />
      )}

      {form && (
        <RestockForm
          key={`${form.p.product_id}-${form.kind}`}
          p={form.p}
          kind={form.kind}
          rate={data.rate}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            reload();
          }}
        />
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <History restocks={data.restocks} names={names} reload={reload} />
        <Daily days={data.profit.days} />
      </div>
    </div>
  );
}

// ── Rekap PDF: pilih periode & game lalu unduh ──────────────────────────
const wibToday = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Jakarta" });
const shift = (d: string, days: number) => new Date(Date.parse(d + "T00:00:00Z") + days * 86400_000).toISOString().slice(0, 10);
function presetRange(k: string): [string, string] {
  const t = wibToday();
  if (k === "yesterday") return [shift(t, -1), shift(t, -1)];
  if (k === "7d") return [shift(t, -6), t];
  if (k === "30d") return [shift(t, -29), t];
  if (k === "month") return [t.slice(0, 8) + "01", t];
  if (k === "lastmonth") {
    const first = t.slice(0, 8) + "01";
    const end = shift(first, -1);
    return [end.slice(0, 8) + "01", end];
  }
  return [t, t];
}
const PRESETS: [string, string][] = [
  ["today", "Hari ini"],
  ["yesterday", "Kemarin"],
  ["7d", "7 hari"],
  ["30d", "30 hari"],
  ["month", "Bulan ini"],
  ["lastmonth", "Bulan lalu"],
];

function ReportPanel({ gameId, gameName, onClose }: { gameId: number | null; gameName: string; onClose: () => void }) {
  const toast = useToast();
  const [preset, setPreset] = useState("today");
  const [[from, to], setRange] = useState<[string, string]>(presetRange("today"));
  const [allGames, setAllGames] = useState(false);
  const [busy, setBusy] = useState(false);

  const make = async () => {
    setBusy(true);
    try {
      const q = new URLSearchParams({ from, to });
      if (!allGames && gameId) q.set("game_id", String(gameId));
      const r = await fetch(`/api/jual-item/restock/report?${q}`, { cache: "no-store" }).then((x) => x.json());
      if (!r.success) throw new Error(r.message || "Data rekap tidak terbaca");
      await downloadReportPdf(r);
      toast.success("Rekap PDF diunduh");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`${card} p-4 md:p-5`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-bold text-slate-800 dark:text-slate-100">Rekap PDF</h3>
          <p className="text-xs text-slate-500 mt-0.5">Pendapatan bersih, modal, dan untung per hari dan per item, plus restock di periode itu.</p>
        </div>
        <button onClick={onClose} className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200" aria-label="Tutup">
          <i className="fa-solid fa-xmark"></i>
        </button>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {PRESETS.map(([k, l]) => (
          <button
            key={k}
            onClick={() => {
              setPreset(k);
              setRange(presetRange(k));
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
              preset === k ? "bg-violet-600 border-violet-600 text-white" : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
            }`}
          >
            {l}
          </button>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-3 text-xs">
        <label className="font-semibold text-slate-600 dark:text-slate-300 space-y-1">
          <span className="block">Dari</span>
          <input
            type="date"
            value={from}
            max={to}
            onChange={(e) => {
              setPreset("");
              setRange([e.target.value, to]);
            }}
            className={input}
          />
        </label>
        <label className="font-semibold text-slate-600 dark:text-slate-300 space-y-1">
          <span className="block">Sampai</span>
          <input
            type="date"
            value={to}
            min={from}
            onChange={(e) => {
              setPreset("");
              setRange([from, e.target.value]);
            }}
            className={input}
          />
        </label>
        <div className="inline-flex p-0.5 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold">
          <button onClick={() => setAllGames(false)} className={`px-3 py-2 rounded-lg ${!allGames ? "bg-white dark:bg-slate-950 shadow-sm text-slate-900 dark:text-white" : "text-slate-500"}`}>
            {gameName || "Game ini"}
          </button>
          <button onClick={() => setAllGames(true)} className={`px-3 py-2 rounded-lg ${allGames ? "bg-white dark:bg-slate-950 shadow-sm text-slate-900 dark:text-white" : "text-slate-500"}`}>
            Semua game
          </button>
        </div>
        <button
          disabled={busy || !from || !to}
          onClick={make}
          className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-sm font-bold disabled:opacity-40"
        >
          {busy ? <i className="fa-solid fa-spinner fa-spin"></i> : <><i className="fa-solid fa-download mr-2"></i>Unduh PDF</>}
        </button>
      </div>
    </div>
  );
}

// ── Form restock / atur modal ───────────────────────────────────────────
function RestockForm({
  p,
  kind,
  rate,
  onClose,
  onSaved,
}: {
  p: Product;
  kind: "restock" | "set";
  rate: Data["rate"];
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [qty, setQty] = useState("");
  const [price, setPrice] = useState("");
  const [total, setTotal] = useState(false); // harga diisi total, bukan per unit
  const [currency, setCurrency] = useState<"IDR" | "USDT">("IDR");
  const [stock, setStock] = useState(String(p.stock ?? 0));
  const [addStock, setAddStock] = useState(true); // stok di Itemku ikut ditambah (harga jual tetap)
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const q = Math.round(Number(qty.replace(/\D/g, "")) || 0);
  const pr = parseNum(price, currency);
  const per = total && q > 0 ? pr / q : pr;
  const costIdr = Number.isFinite(per) && price.trim() ? (currency === "USDT" ? (rate ? per * rate.idr : null) : per) : null;
  const st = Math.max(0, Math.round(Number(stock) || 0));
  const avg = p.avg_cost == null ? null : Number(p.avg_cost);
  // FIFO: restock tidak mengubah modal yang sedang dijual (kecuali belum ada modal); atur modal = langsung modal baru
  const after = costIdr == null ? null : kind === "set" ? costIdr : avg == null ? costIdr : avg;
  const valid = costIdr != null && costIdr >= 0 && (kind === "set" || q > 0);

  const save = async () => {
    setBusy(true);
    try {
      const r = await fetch("/api/jual-item/restock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product_id: p.product_id, kind, qty: q, price: per, currency, stock_before: st, note, add_stock: kind === "restock" && addStock }),
      }).then((x) => x.json());
      if (!r.success) throw new Error(r.message || "Belum tersimpan");
      toast.success(
        kind === "set" ? "Modal disimpan" : r.stock_job ? `Restock dicatat — stok Itemku +${q} dikerjakan bot` : "Restock dicatat",
      );
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`${card} p-4 md:p-5 border-violet-300 dark:border-violet-500/40`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-bold text-slate-800 dark:text-slate-100">
            {kind === "set" ? "Atur modal" : "Catat restock"} — {p.name}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {kind === "set"
              ? "Modal per unit untuk stok yang ada sekarang. Dipakai kalau belum pernah mencatat restock, atau untuk membetulkan modal."
              : "Dicatat sebagai lot baru (FIFO): stok lama terjual dulu dengan modal lamanya, baru setelah habis modal lot ini dipakai. 1 unit = 1 unit dagangan di Tokoku."}
          </p>
        </div>
        <button onClick={onClose} className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200" aria-label="Tutup">
          <i className="fa-solid fa-xmark"></i>
        </button>
      </div>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        {kind === "restock" && (
          <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 space-y-1">
            <span className="block">Jumlah dibeli (unit)</span>
            <input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="numeric" placeholder="mis. 300" className={`${input} w-32`} />
          </label>
        )}
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 space-y-1">
          <span className="block">{kind === "restock" && total ? "Harga total" : "Harga per unit"}</span>
          <input value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.,]/g, ""))} inputMode="decimal" placeholder={currency === "IDR" ? "mis. 450" : "mis. 0,03"} className={`${input} w-36`} />
        </label>
        <div className="inline-flex p-0.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold">
          {(["IDR", "USDT"] as const).map((c) => (
            <button
              key={c}
              onClick={() => setCurrency(c)}
              className={`px-3 py-2 rounded-lg ${currency === c ? "bg-white dark:bg-slate-950 shadow-sm text-slate-900 dark:text-white" : "text-slate-500"}`}
            >
              {c === "IDR" ? "Rupiah" : "USDT"}
            </button>
          ))}
        </div>
        {kind === "restock" && (
          <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer pb-2">
            <input type="checkbox" checked={total} onChange={(e) => setTotal(e.target.checked)} className="accent-violet-600" />
            isi harga total
          </label>
        )}
        {kind === "restock" && (
          <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 space-y-1">
            <span className="block">Stok sebelum restock</span>
            <input value={stock} onChange={(e) => setStock(e.target.value.replace(/\D/g, ""))} inputMode="numeric" className={`${input} w-28`} />
          </label>
        )}
        {kind === "restock" && (
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300 self-center cursor-pointer">
            <input type="checkbox" checked={addStock} onChange={(e) => setAddStock(e.target.checked)} className="accent-violet-600" />
            Tambah stok di Itemku{q > 0 ? ` (+${q.toLocaleString("id-ID")})` : ""}
          </label>
        )}
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 space-y-1 flex-1 min-w-[160px]">
          <span className="block">Catatan (boleh kosong)</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="mis. beli dari supplier A" className={`${input} w-full`} />
        </label>
      </div>

      <div className="mt-3 text-sm flex flex-wrap gap-x-6 gap-y-1">
        {costIdr != null && (
          <span>
            <span className="text-slate-500">Per unit: </span>
            <b className="tabular-nums">{rp(costIdr, 2)}</b>
            {currency === "USDT" && rate && <span className="text-[11px] text-slate-500"> (kurs Rp{Math.round(rate.idr).toLocaleString("id-ID")}, dikunci saat disimpan)</span>}
          </span>
        )}
        {after != null && (
          <span>
            <span className="text-slate-500">{kind === "set" ? "Modal: " : "Modal yang sedang dijual: "}</span>
            {kind === "set" && avg != null && <span className="tabular-nums text-slate-500">{rp(avg, 2)} → </span>}
            <b className="tabular-nums text-violet-700 dark:text-violet-300">{rp(after, 2)}</b>
            {kind === "restock" && avg != null && costIdr != null && (
              <span className="text-[11px] text-slate-500"> (lot baru {rp(costIdr, 2)} dipakai setelah stok lama habis)</span>
            )}
          </span>
        )}
        {currency === "USDT" && !rate && <span className="text-amber-600">Menunggu kurs USDT…</span>}
      </div>

      <div className="mt-4 flex gap-2">
        <button disabled={busy || !valid} onClick={save} className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-sm font-bold disabled:opacity-40">
          {busy ? <i className="fa-solid fa-spinner fa-spin"></i> : kind === "set" ? "Simpan modal" : "Catat restock"}
        </button>
        <button onClick={onClose} className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-500">
          Batal
        </button>
      </div>
    </div>
  );
}

// ── Sinkron stok mata uang: stok semua nominal di Itemku = Yen tersedia ÷ isi nominal ──
function StockSyncCard({ gameId, sync, onChanged }: { gameId: number; sync: Data["stock_sync"]; onChanged: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const on = !!sync?.enabled;
  const l = sync?.last;
  const call = async (body: Record<string, unknown>, ok: string) => {
    setBusy(true);
    try {
      const j = await fetch("/api/jual-item/stock-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ game_id: gameId, ...body }),
      }).then((r) => r.json());
      if (!j.success) throw new Error(j.message || "Gagal");
      toast.success(ok);
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`${card} p-4`}>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex cursor-pointer items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-100">
          <input
            type="checkbox"
            className="accent-violet-600"
            checked={on}
            disabled={busy}
            onChange={(e) => call({ enabled: e.target.checked }, e.target.checked ? "Sinkron stok nyala" : "Sinkron stok mati")}
          />
          <i className="fa-solid fa-arrows-rotate text-violet-600"></i>
          Sinkron stok semua nominal di Itemku
        </label>
        {on && (
          <button disabled={busy} onClick={() => call({}, "Stok dihitung ulang")} className="text-xs font-semibold text-violet-600 hover:underline dark:text-violet-400">
            Hitung ulang sekarang
          </button>
        )}
        {l?.at && <span className="ml-auto text-xs text-slate-400">diperbarui {new Date(l.at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}</span>}
      </div>
      {!on ? (
        <p className="mt-2 text-xs text-slate-500">Mati: stok tiap nominal hanya berkurang saat nominal itu sendiri terjual.</p>
      ) : l ? (
        <>
          <p className="mt-2 text-sm text-slate-700 dark:text-slate-200">
            Tersedia <b className="tabular-nums">{shortAmount(l.available)}</b>
            <span className="text-slate-500">
              {" "}
              = yang terkecil dari catatan {l.record_left == null ? "—" : shortAmount(l.record_left)} dan akun{" "}
              {l.account_yen == null ? "— (belum terbaca)" : shortAmount(l.account_yen)}, setelah order antre{" "}
              {shortAmount(l.pending)}
              {l.pending !== l.pending_left ? ` (sisa dikirim ${shortAmount(l.pending_left)})` : ""}
            </span>
          </p>
          {l.note && <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">{l.note}</p>}
          {l.targets?.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2 text-xs">
              {[...l.targets]
                .sort((a, b) => a.amount - b.amount)
                .map((t) => (
                  <span key={t.product_id} className="rounded-lg bg-slate-100 px-2 py-1 tabular-nums text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                    {t.name}: <b>{t.target}</b>
                    {t.stock != null && Number(t.stock) !== t.target && <span className="text-slate-400"> (di Itemku {t.stock})</span>}
                  </span>
                ))}
            </div>
          )}
        </>
      ) : (
        <p className="mt-2 text-xs text-slate-500">Belum dihitung — tekan Hitung ulang sekarang.</p>
      )}
    </div>
  );
}

// ── Beli currency sekaligus ─────────────────────────────────────────────
// Satu pembelian besar (mis. 100M Yen) → modal semua nominal dagangan Currency dihitung dari modal per 1 Yen.
function PoolForm({
  gameId,
  products,
  lots,
  rate,
  onClose,
  onSaved,
}: {
  gameId: number;
  products: Product[];
  lots: Lot[] | undefined;
  rate: Data["rate"];
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const unit = (String(products[0]?.name || "").replace(/^[\d.,]+\s*(k|rb|ribu|m|jt|juta|b|miliar)?\s*/i, "").trim() || "unit");
  const [bought, setBought] = useState("");
  const [price, setPrice] = useState("");
  const [currency, setCurrency] = useState<"IDR" | "USDT">("IDR");
  const [addStock, setAddStock] = useState(true); // stok Itemku tiap nominal + (dibeli ÷ isi nominal)
  const [before, setBefore] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const n = currencyAmount(bought) || 0;
  const pr = parseNum(price, currency);
  const totalIdr = price.trim() && Number.isFinite(pr) ? (currency === "USDT" ? (rate ? pr * rate.idr : null) : pr) : null;
  const perUnit = totalIdr != null && n > 0 ? totalIdr / n : null;
  const items = products
    .map((p) => ({ p, amount: currencyAmount(p.name)! }))
    .sort((a, b) => a.amount - b.amount);
  const ref = [...items].filter((x) => x.p.avg_cost != null).sort((a, b) => b.amount - a.amount)[0];
  const oldPer = ref ? Number(ref.p.avg_cost) / ref.amount : null;
  // saldo lama hanya ditanya kalau game ini belum punya lot sama sekali (jadi lot awal bermodal lama)
  const avgMode = !lots?.length && oldPer != null;
  const bal = currencyAmount(before) || 0;
  const newPer = perUnit; // modal lot baru per 1 unit mata uang
  const curPer = lots?.length ? Number(lots[0].unit_cost) : oldPer; // lot tertua = modal yang sedang dijual
  const valid = newPer != null && n > 0;

  const save = async () => {
    setBusy(true);
    try {
      const r = await fetch("/api/jual-item/restock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "pool", game_id: gameId, bought: n, price: pr, currency, balance_before: avgMode ? bal : 0, note, add_stock: addStock }),
      }).then((x) => x.json());
      if (!r.success) throw new Error(r.message || "Belum tersimpan");
      toast.success(`Modal ${r.updated} dagangan ${unit} diperbarui${r.stock_jobs ? ` — stok Itemku ${r.stock_jobs} dagangan ditambah oleh bot` : ""}`);
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`${card} p-4 md:p-5 border-violet-300 dark:border-violet-500/40`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-bold text-slate-800 dark:text-slate-100">Beli {unit} sekaligus</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Isi total {unit} yang dibeli dan harga totalnya. Modal semua nominal ({items.map((x) => shortAmount(x.amount)).join(", ")}) dihitung
            otomatis dari modal per 1 {unit}.
          </p>
        </div>
        <button onClick={onClose} className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200" aria-label="Tutup">
          <i className="fa-solid fa-xmark"></i>
        </button>
      </div>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 space-y-1">
          <span className="block">{unit} dibeli</span>
          <input value={bought} onChange={(e) => setBought(e.target.value)} placeholder="mis. 100M" className={`${input} w-36`} />
        </label>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 space-y-1">
          <span className="block">Harga total</span>
          <input value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.,]/g, ""))} inputMode="decimal" placeholder={currency === "IDR" ? "mis. 150.000" : "mis. 8,5"} className={`${input} w-36`} />
        </label>
        <div className="inline-flex p-0.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold">
          {(["IDR", "USDT"] as const).map((c) => (
            <button
              key={c}
              onClick={() => setCurrency(c)}
              className={`px-3 py-2 rounded-lg ${currency === c ? "bg-white dark:bg-slate-950 shadow-sm text-slate-900 dark:text-white" : "text-slate-500"}`}
            >
              {c === "IDR" ? "Rupiah" : "USDT"}
            </button>
          ))}
        </div>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 space-y-1 flex-1 min-w-[160px]">
          <span className="block">Catatan (boleh kosong)</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="mis. beli dari supplier A" className={`${input} w-full`} />
        </label>
      </div>

      <p className="mt-3 text-xs text-slate-500">
        Dicatat sebagai lot baru (FIFO): {unit} yang lebih dulu dibeli terjual duluan dengan modal lamanya.
        {lots?.length ? ` Sisa lot sekarang: ${lots.map((l) => `${shortAmount(Number(l.qty_left))} @${rp(Number(l.unit_cost) * 1e6, 2)}/1M`).join(" · ")}.` : ""}
      </p>
      <label className="mt-2 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
        <input type="checkbox" checked={addStock} onChange={(e) => setAddStock(e.target.checked)} className="accent-violet-600" />
        Tambah stok di Itemku (tiap nominal + berapa kali bisa dibeli dari {unit} ini, harga jual tetap)
      </label>
      {avgMode && (
        <label className="mt-2 block text-xs font-semibold text-slate-600 dark:text-slate-300 space-y-1">
          <span className="block">{unit} di akun sebelum beli (jadi lot awal bermodal lama, boleh kosong)</span>
          <input value={before} onChange={(e) => setBefore(e.target.value)} placeholder="mis. 20M" className={`${input} w-36`} />
        </label>
      )}

      {n > 0 && (
        <p className="mt-3 text-sm">
          <span className="text-slate-500">Dibaca: </span>
          <b className="tabular-nums">{n.toLocaleString("id-ID")} {unit}</b>
          {newPer != null && (
            <>
              <span className="text-slate-500"> · modal per 1M: </span>
              <b className="tabular-nums text-violet-700 dark:text-violet-300">{rp(newPer * 1e6, 2)}</b>
            </>
          )}
          {currency === "USDT" && rate && <span className="text-[11px] text-slate-500"> (kurs Rp{Math.round(rate.idr).toLocaleString("id-ID")})</span>}
          {currency === "USDT" && !rate && <span className="text-amber-600"> Menunggu kurs USDT…</span>}
        </p>
      )}

      {newPer != null && (
        <div className="mt-3 overflow-x-auto">
          <table className="text-sm">
            <thead>
              <tr className="text-[11px] text-slate-500 text-left">
                <th className="font-semibold pr-6 py-1">Dagangan</th>
                <th className="font-semibold pr-6 py-1 text-right">Modal dijual sekarang</th>
                <th className="font-semibold pr-6 py-1 text-right">Modal lot baru</th>
                <th className="font-semibold pr-6 py-1 text-right">Untung / unit (lot baru)</th>
                {addStock && <th className="font-semibold py-1 text-right">+Stok Itemku</th>}
              </tr>
            </thead>
            <tbody>
              {items.map(({ p, amount }) => {
                const after = newPer * amount;
                const net = p.price == null ? null : Number(p.price) * 0.88 - after;
                return (
                  <tr key={p.product_id}>
                    <td className="pr-6 py-1 font-semibold">{p.name}</td>
                    <td className="pr-6 py-1 text-right tabular-nums text-slate-500">{curPer == null ? "—" : rp(curPer * amount, 2)}</td>
                    <td className="pr-6 py-1 text-right tabular-nums font-bold">{rp(after, 2)}</td>
                    <td className={`pr-6 py-1 text-right tabular-nums ${net == null ? "" : tone(net)}`}>{net == null ? "—" : rp(net, 2)}</td>
                    {addStock && (
                      <td className="py-1 text-right tabular-nums font-semibold text-violet-700 dark:text-violet-300">
                        +{Math.floor(n / amount).toLocaleString("id-ID")}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="text-[11px] text-slate-500 mt-1">Untung / unit = harga jual setelah pajak 12% − modal baru.</p>
        </div>
      )}

      <div className="mt-4 flex gap-2">
        <button disabled={busy || !valid} onClick={save} className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-sm font-bold disabled:opacity-40">
          {busy ? <i className="fa-solid fa-spinner fa-spin"></i> : `Simpan modal ${items.length} dagangan`}
        </button>
        <button onClick={onClose} className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-500">
          Batal
        </button>
      </div>
    </div>
  );
}

// ── Riwayat restock ─────────────────────────────────────────────────────
function History({ restocks, names, reload }: { restocks: Restock[]; names: Map<number, string | null>; reload: () => void }) {
  const toast = useToast();
  const { confirm, confirmDialog } = useConfirmAsync();
  const latest = new Set<number>();
  const seen = new Set<number>();
  for (const r of restocks) {
    if (seen.has(r.product_id)) continue;
    seen.add(r.product_id);
    latest.add(r.id);
  }

  const undo = async (r: Restock) => {
    const ok = await confirm({
      title: "Batalkan catatan ini?",
      message: `Modal ${r.product_name || ""} kembali ke ${rp(r.avg_before, 2)}. Untung order yang sudah terkirim tidak berubah.`,
      variant: "danger",
      confirmText: "Batalkan",
    });
    if (!ok) return;
    const j = await fetch(`/api/jual-item/restock?id=${r.id}`, { method: "DELETE" }).then((x) => x.json());
    if (j.success) {
      toast.success("Catatan dibatalkan");
      reload();
    } else toast.error(j.message || "Gagal");
  };

  return (
    <div className={`${card} p-4 md:p-5`}>
      {confirmDialog}
      <h3 className="font-bold text-slate-800 dark:text-slate-100">Riwayat restock</h3>
      {restocks.length === 0 ? (
        <p className="text-sm text-slate-500 mt-3">Belum ada catatan.</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800 max-h-[460px] overflow-y-auto">
          {restocks.map((r) => (
            <li key={r.id} className="py-2.5 flex items-start gap-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-slate-800 dark:text-slate-100">
                  {r.product_name || names.get(r.product_id)}{" "}
                  <span className="text-xs font-normal text-slate-500">
                    {/^beli .*sekaligus/i.test(r.note || "")
                      ? "· beli sekaligus"
                      : r.kind === "set"
                        ? "· modal diatur"
                        : `· +${r.qty.toLocaleString("id-ID")} unit`}
                  </span>
                </p>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  {r.currency === "USDT" ? `${usdt(Number(r.price))}/unit (kurs Rp${Math.round(Number(r.rate)).toLocaleString("id-ID")}) = ` : ""}
                  {r.lot_id && !(r.kind === "set" && !/^beli .*sekaligus/i.test(r.note || "")) ? (
                    // FIFO: pembelian = lot baru; modal yang dijual baru pindah ke lot ini setelah stok lama habis
                    <>
                      modal pembelian ini <b>{rp(Number(r.cost_idr), 2)}/unit</b>
                      {r.avg_before != null && Number(r.avg_before) !== Number(r.cost_idr)
                        ? ` · dipakai setelah stok lama (modal ${rp(Number(r.avg_before), 2)}) habis`
                        : ""}
                    </>
                  ) : (
                    <>
                      {rp(Number(r.cost_idr), 2)}/unit · modal {r.avg_before != null ? `${rp(Number(r.avg_before), 2)} → ` : ""}
                      <b>{rp(Number(r.avg_after), 2)}</b>
                    </>
                  )}
                  {r.note ? ` · ${r.note}` : ""}
                </p>
                <p className="text-[11px] text-slate-400">
                  {new Date(r.created_at).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                  {r.created_by ? ` · ${r.created_by}` : ""}
                </p>
              </div>
              {latest.has(r.id) && (
                <button onClick={() => undo(r)} className="text-xs font-semibold text-slate-400 hover:text-rose-600 shrink-0">
                  Batalkan
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── Untung per hari: tiap hari dibuka → item apa saja yang terjual hari itu ──
function Daily({ days }: { days: Day[] }) {
  const [open, setOpen] = useState<string | null>(days[0]?.date ?? null);
  return (
    <div className={`${card} p-4 md:p-5`}>
      <h3 className="font-bold text-slate-800 dark:text-slate-100">Untung per hari</h3>
      <p className="text-xs text-slate-500 mt-0.5">
        Dari item yang terjual (order terkirim) di hari itu: pendapatan bersih dari Itemku dikurangi modal item yang terjual. Klik tanggal untuk
        melihat rinciannya.
      </p>
      {days.length === 0 ? (
        <p className="text-sm text-slate-500 mt-3">Belum ada order terkirim dalam 30 hari terakhir.</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800 max-h-[560px] overflow-y-auto">
          {days.map((d) => {
            const isOpen = open === d.date;
            return (
              <li key={d.date}>
                <button
                  onClick={() => setOpen(isOpen ? null : d.date)}
                  aria-expanded={isOpen}
                  className="w-full flex items-center gap-3 py-2.5 text-left text-sm"
                >
                  <i className={`fa-solid fa-chevron-right text-[10px] text-slate-400 transition-transform ${isOpen ? "rotate-90" : ""}`}></i>
                  <span className="font-semibold whitespace-nowrap">{dateLabel(d.date)}</span>
                  <span className="text-xs text-slate-500 truncate">
                    {d.qty} terjual · {d.items.length} item · pendapatan {rp(d.income)}
                  </span>
                  <span className={`ml-auto font-bold tabular-nums ${d.no_cost ? "text-slate-500" : tone(d.profit)}`}>
                    {rp(d.profit)}
                    {(d.no_cost > 0 || d.estimated > 0) && (
                      <span className="block text-[10px] font-normal text-right text-amber-600 dark:text-amber-400">
                        {d.no_cost > 0 ? `${d.no_cost} order tanpa modal` : "sebagian perkiraan"}
                      </span>
                    )}
                  </span>
                </button>
                {isOpen && (
                  <table className="w-full text-xs mb-3">
                    <thead>
                      <tr className="text-[11px] text-slate-500 text-left">
                        <th className="font-semibold py-1 pl-6 pr-2">Item terjual</th>
                        <th className="font-semibold py-1 pr-2 text-right">Jumlah</th>
                        <th className="font-semibold py-1 pr-2 text-right">Pendapatan</th>
                        <th className="font-semibold py-1 pr-2 text-right">Modal</th>
                        <th className="font-semibold py-1 text-right">Untung</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.items.map((l) => (
                        <tr key={l.product_id} className="border-t border-slate-100 dark:border-slate-800/60">
                          <td className="py-1.5 pl-6 pr-2">
                            {l.name}
                            <span className="text-slate-400"> · {l.orders} order</span>
                          </td>
                          <td className="py-1.5 pr-2 text-right tabular-nums">{l.qty}</td>
                          <td className="py-1.5 pr-2 text-right tabular-nums">{rp(l.income)}</td>
                          <td className="py-1.5 pr-2 text-right tabular-nums">{l.no_cost ? <span className="text-amber-600">belum diisi</span> : rp(l.cost)}</td>
                          <td className={`py-1.5 text-right tabular-nums font-semibold ${l.no_cost ? "text-slate-400" : tone(l.profit)}`}>
                            {l.no_cost ? "-" : rp(l.profit)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
