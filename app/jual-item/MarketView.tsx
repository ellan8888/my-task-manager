// Tab Pasar di Jual Item — harga item pesaing di kategori Itemku (hanya produk yang sudah terjual), per satuan,
// dibandingkan dengan produk kita, plus riwayat naik / turun harga tiap toko. Data dari worker Harga Pasar.
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { EmptyState, FilterPill, PillTabs } from "@/app/components/ui";
import { SkeletonList } from "@/app/components/Skeleton";
import { useToast } from "@/app/components/ToastProvider";
import { fmtUsdt, RateBar, Usdt, UsdtProvider, useRate, type Rate } from "@/app/components/Usdt";

type Listing = {
  product_id: number;
  name: string | null;
  url: string | null;
  shop: string | null;
  is_own: boolean;
  kind: "choc" | "pts" | "fruit" | "mut" | null;
  fruit: string | null;
  unit_qty: number | null;
  price: number | null;
  unit_price: number | null;
  sold: number | null;
  sold_24h: number | null;
  stock: number | null;
  stock_at: string | null;
  tracked_since: string;
  last_change: { from: number | null; to: number | null; at: string } | null;
};
type Cost = { item_key: string; amount: number; currency: "IDR" | "USDT"; updated_by?: string | null; updated_at?: string };
type Change = {
  product_id: number;
  shop: string | null;
  name: string | null;
  url: string | null;
  is_own: boolean;
  kind: string | null;
  fruit: string | null;
  from: number;
  to: number;
  at: string;
};

const rp = (n: number | null | undefined) =>
  n === null || n === undefined ? "-" : "Rp" + (Math.round(n * 100) / 100).toLocaleString("id-ID", { maximumFractionDigits: 2 });
const keyOf = (l: { kind: string | null; fruit: string | null }) =>
  l.kind === "fruit" || l.kind === "mut" ? `${l.kind}:${l.fruit}` : l.kind || "lain";
const labelOf = (k: string) =>
  k === "choc"
    ? "Chocolate"
    : k === "pts"
      ? "P Coin"
      : k.startsWith("fruit:")
        ? k.slice(6)
        : k.startsWith("mut:")
          ? `Mutasi ${k.slice(4)}`
          : "Barang lain";
const unitOf = (k: string) =>
  k === "choc" ? "per 100 Chocolate" : k === "pts" ? "per 1.000 P Coin" : k.startsWith("fruit:") || k.startsWith("mut:") ? "per buah" : "per produk";
const iconOf = (k: string) =>
  k === "choc" ? "fa-cookie" : k === "pts" ? "fa-coins" : k.startsWith("fruit:") ? "fa-apple-whole" : k.startsWith("mut:") ? "fa-wand-magic-sparkles" : "fa-box";
const when = (iso: string, now: number) => {
  const d = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (d < 3600) return `${Math.max(1, Math.round(d / 60))} mnt lalu`;
  if (d < 86400) return `${Math.round(d / 3600)} jam lalu`;
  return `${Math.round(d / 86400)} hari lalu`;
};

/** Potongan Itemku untuk produk item (pajak 12%): pendapatan bersih = harga × 0,88. */
const ITEM_FEE = 0.12;
const net = (n: number | null | undefined) => (n == null ? null : n * (1 - ITEM_FEE));
const FEE_LABEL = `${Math.round(ITEM_FEE * 100)}%`;

/** Modal dalam Rupiah (modal USDT memakai kurs saat ini). */
const costIdr = (c: Cost | undefined, rate: Rate | null) =>
  !c ? null : c.currency === "IDR" ? Number(c.amount) : rate ? Number(c.amount) * rate.idr : null;

export default function MarketView() {
  return (
    <UsdtProvider>
      <MarketInner />
    </UsdtProvider>
  );
}

function MarketInner() {
  const [data, setData] = useState<{ game: string; listings: Listing[]; changes: Change[]; scanned_at: string | null; costs?: Cost[] } | null>(null);
  const [costs, setCosts] = useState<Map<string, Cost>>(new Map());
  const [now, setNow] = useState(0);
  const [onlyOurs, setOnlyOurs] = useState(true);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/jual-item/market", { cache: "no-store" });
      const j = await r.json();
      if (j.success) {
        setData(j);
        setCosts(new Map(((j.costs || []) as Cost[]).map((c) => [c.item_key, { ...c, amount: Number(c.amount) }])));
        setNow(Date.now());
      }
    } catch {
      /* coba lagi di putaran berikutnya */
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(load, 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [load]);

  const groups = useMemo(() => {
    const m = new Map<string, Listing[]>();
    for (const l of data?.listings || []) {
      const k = keyOf(l);
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(l);
    }
    const out = [...m.entries()].map(([k, rows]) => {
      rows.sort((a, b) => (a.unit_price ?? Infinity) - (b.unit_price ?? Infinity));
      const ours = rows.filter((r) => r.is_own);
      const others = rows.filter((r) => !r.is_own && r.unit_price !== null);
      const ourBest = ours.reduce<number | null>((a, r) => (r.unit_price !== null && (a === null || r.unit_price < a) ? r.unit_price : a), null);
      const cheapest = others[0] || null;
      const rank = ourBest === null ? null : others.filter((r) => (r.unit_price ?? Infinity) < ourBest).length + 1;
      const topSeller = [...rows].sort((a, b) => (b.sold_24h ?? 0) - (a.sold_24h ?? 0))[0];
      return { k, rows, ours, ourBest, cheapest, rank, total: others.length + (ours.length ? 1 : 0), topSeller };
    });
    // urutan: yang kita jual dulu, lalu jenis item, lalu barang lain
    out.sort((a, b) => Number(!!b.ours.length) - Number(!!a.ours.length) || Number(a.k === "lain") - Number(b.k === "lain") || a.k.localeCompare(b.k));
    return out;
  }, [data]);

  if (!data) return <SkeletonList count={4} />;
  if (!data.listings.length)
    return (
      <EmptyState
        icon="fa-solid fa-chart-line"
        title="Belum ada data pasar"
        desc="Worker Harga Pasar membaca kategori item Chop a Tree tiap 10 menit. Data muncul setelah putaran pertama."
        color="amber"
      />
    );

  const shown = groups.filter((g) => g.k !== "lain" && (!onlyOurs || g.ours.length));
  const card = "bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-2xl";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 justify-between">
        <PillTabs className="flex gap-1 bg-slate-100 dark:bg-slate-900 p-1 rounded-2xl border border-slate-200 dark:border-slate-800 w-fit">
          <FilterPill active={onlyOurs} onClick={() => setOnlyOurs(true)}>
            Item yang kita jual
          </FilterPill>
          <FilterPill active={!onlyOurs} onClick={() => setOnlyOurs(false)}>
            Semua item
          </FilterPill>
        </PillTabs>
        <p className="text-xs text-slate-500">
          Hanya produk yang sudah terjual · dibaca {data.scanned_at ? when(data.scanned_at, now) : "-"} · Chop a Tree and Grow an Egg
        </p>
      </div>
      <div className="bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-2xl px-4 py-3">
        <RateBar />
      </div>

      {shown.length === 0 && (
        <EmptyState
          icon="fa-solid fa-store"
          title="Produk kita belum terbaca di kategori"
          desc="Produk Allan CH Store yang sudah pernah terjual akan muncul di sini. Pilih Semua item untuk melihat pasar."
          color="amber"
        />
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {shown.map((g) => {
          const diff = g.ourBest !== null && g.cheapest?.unit_price != null ? g.ourBest - g.cheapest.unit_price : null;
          const expanded = open === g.k;
          const rows = expanded ? g.rows : g.rows.slice(0, 6);
          return (
            <div key={g.k} className={`${card} p-4 md:p-5`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                    <i className={`fa-solid ${iconOf(g.k)} text-emerald-500`}></i>
                    {labelOf(g.k)}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">Harga {unitOf(g.k)} · {g.rows.length} produk laku · bersih = setelah pajak {FEE_LABEL}</p>
                </div>
                {g.ourBest !== null ? (
                  <div className="text-right">
                    <p className="text-[11px] font-semibold text-slate-500">Kita</p>
                    <p className="font-black text-lg tabular-nums">{rp(g.ourBest)}</p>
                    <Usdt idr={g.ourBest} className="block" />
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      bersih <b className="text-slate-700 dark:text-slate-200">{rp(net(g.ourBest))}</b>
                    </p>
                    <p
                      className={`text-[11px] font-bold ${
                        g.rank === 1 ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"
                      }`}
                    >
                      {g.rank === 1 ? "termurah" : `urutan ${g.rank} dari ${g.total}`}
                      {diff !== null && diff > 0 ? ` · +${rp(diff)} dari termurah` : ""}
                    </p>
                    {g.ours.some((o) => o.stock !== null && o.stock !== undefined) ? (
                      <p className="text-[11px] text-slate-500">
                        stok{" "}
                        <b className={g.ours.reduce((a, o) => a + (o.stock ?? 0), 0) === 0 ? "text-rose-600 dark:text-rose-400" : ""}>
                          {g.ours.reduce((a, o) => a + (o.stock ?? 0), 0).toLocaleString("id-ID")}
                        </b>
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <span className="text-[11px] font-semibold text-slate-400">tidak kita jual</span>
                )}
              </div>
              {g.topSeller?.sold_24h ? (
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-2">
                  <i className="fa-solid fa-fire text-orange-500 mr-1"></i>
                  Paling laku 24 jam: <b>{g.topSeller.is_own ? "kita" : g.topSeller.shop || "?"}</b> ({g.topSeller.sold_24h} terjual,{" "}
                  {rp(g.topSeller.unit_price)})
                </p>
              ) : null}
              {g.ours.length > 0 && (
                <ItemCost
                  key={g.k}
                  game={data.game || "chop-a-tree-and-grow-an-egg"}
                  itemKey={g.k}
                  unit={unitOf(g.k)}
                  ours={g.ourBest}
                  cheapest={g.cheapest?.unit_price ?? null}
                  cost={costs.get(g.k)}
                  onSaved={(c) =>
                    setCosts((m) => {
                      const n = new Map(m);
                      if (c) n.set(g.k, c);
                      else n.delete(g.k);
                      return n;
                    })
                  }
                />
              )}
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-[11px] text-slate-500 text-left">
                      <th className="font-semibold py-1.5 pr-2">Toko</th>
                      <th className="font-semibold py-1.5 pr-2 text-right">Harga produk</th>
                      <th className="font-semibold py-1.5 pr-2 text-right">Per satuan</th>
                      <th className="font-semibold py-1.5 pr-2 text-right" title={`Setelah potongan Itemku ${FEE_LABEL}`}>
                        Bersih
                      </th>
                      <th className="font-semibold py-1.5 pr-2 text-right">Terjual</th>
                      <th className="font-semibold py-1.5 pr-2 text-right">Stok</th>
                      <th className="font-semibold py-1.5 text-right">Perubahan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {rows.map((r) => {
                      const ch = r.last_change;
                      const up = ch && ch.to !== null && ch.from !== null && ch.to > ch.from;
                      return (
                        <tr key={r.product_id} className={r.is_own ? "bg-emerald-50 dark:bg-emerald-500/10" : ""}>
                          <td className="py-2 pr-2 min-w-[140px]">
                            <a href={r.url || "#"} target="_blank" rel="noopener noreferrer" className="font-semibold hover:text-violet-600" title={r.name || ""}>
                              {r.is_own ? "Allan CH Store (kita)" : r.shop || "toko ?"}
                            </a>
                            <p className="text-[11px] text-slate-500 truncate max-w-[220px]">{r.name}</p>
                          </td>
                          <td className="py-2 pr-2 text-right tabular-nums">
                            {rp(r.price)}
                            {r.unit_qty && r.kind !== "fruit" && r.kind !== "mut" ? <span className="block text-[11px] text-slate-500">{r.unit_qty.toLocaleString("id-ID")}</span> : null}
                            {r.unit_qty && (r.kind === "fruit" || r.kind === "mut") && r.unit_qty > 1 ? <span className="block text-[11px] text-slate-500">{r.unit_qty} buah</span> : null}
                          </td>
                          <td className="py-2 pr-2 text-right font-bold tabular-nums">
                            {rp(r.unit_price)}
                            <Usdt idr={r.unit_price} className="block font-normal" />
                          </td>
                          <td className="py-2 pr-2 text-right tabular-nums text-slate-700 dark:text-slate-300">
                            {rp(net(r.unit_price))}
                            <Usdt idr={net(r.unit_price)} className="block" />
                          </td>
                          <td className="py-2 pr-2 text-right tabular-nums">
                            {r.sold?.toLocaleString("id-ID")}
                            {r.sold_24h ? <span className="block text-[11px] text-emerald-600 dark:text-emerald-400">+{r.sold_24h} / 24 jam</span> : null}
                          </td>
                          <td
                            className="py-2 pr-2 text-right tabular-nums"
                            title={r.stock_at ? `dibaca ${when(r.stock_at, now)}` : "belum dibaca"}
                          >
                            {r.stock === null || r.stock === undefined ? (
                              <span className="text-slate-400">–</span>
                            ) : r.stock === 0 ? (
                              <span className="font-bold text-rose-600 dark:text-rose-400">habis</span>
                            ) : (
                              <span className={r.stock <= 5 ? "font-bold text-amber-600 dark:text-amber-400" : ""}>{r.stock.toLocaleString("id-ID")}</span>
                            )}
                          </td>
                          <td className="py-2 text-right text-[11px] whitespace-nowrap">
                            {ch ? (
                              <span className={up ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400"}>
                                <i className={`fa-solid ${up ? "fa-arrow-trend-up" : "fa-arrow-trend-down"} mr-1`}></i>
                                {rp(ch.from)} → {rp(ch.to)}
                                <span className="block text-slate-500">{when(ch.at, now)}</span>
                              </span>
                            ) : (
                              <span className="text-slate-400">tetap</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {g.rows.length > 6 && (
                <button onClick={() => setOpen(expanded ? null : g.k)} className="mt-2 text-xs font-bold text-violet-600 dark:text-violet-400">
                  {expanded ? "Tampilkan lebih sedikit" : `Tampilkan semua (${g.rows.length})`}
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className={`${card} p-4 md:p-5`}>
        <h3 className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
          <i className="fa-solid fa-clock-rotate-left text-violet-500"></i> Perubahan harga terbaru
        </h3>
        <p className="text-xs text-slate-500 mt-0.5">Hanya item yang kita jual. Setiap perubahan dikirim juga sebagai notifikasi.</p>
        {data.changes.length === 0 ? (
          <p className="text-sm text-slate-500 mt-3">Belum ada toko yang mengubah harga item yang kita jual sejak mulai dipantau.</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
            {data.changes.slice(0, 40).map((c, i) => {
              const up = c.to > c.from;
              return (
                <li key={`${c.product_id}-${c.at}-${i}`} className="py-2 flex items-center justify-between gap-3 text-sm">
                  <span className="min-w-0">
                    <b>{c.is_own ? "Allan CH Store (kita)" : c.shop || "toko ?"}</b>{" "}
                    <span className="text-slate-500">{up ? "menaikkan" : "menurunkan"} harga</span>{" "}
                    <a href={c.url || "#"} target="_blank" rel="noopener noreferrer" className="hover:text-violet-600">
                      {c.name}
                    </a>
                  </span>
                  <span className={`shrink-0 tabular-nums text-right ${up ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400"}`}>
                    <i className={`fa-solid ${up ? "fa-arrow-up" : "fa-arrow-down"} mr-1`}></i>
                    {rp(c.from)} → {rp(c.to)}
                    <span className="block text-[11px] text-slate-500">{when(c.at, now)}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

// ── Harga modal per jenis item ───────────────────────────────────────────
function ItemCost({
  game,
  itemKey,
  unit,
  ours,
  cheapest,
  cost,
  onSaved,
}: {
  game: string;
  itemKey: string;
  unit: string;
  ours: number | null;
  cheapest: number | null;
  cost: Cost | undefined;
  onSaved: (c: Cost | null) => void;
}) {
  const toast = useToast();
  const { rate } = useRate();
  const [editing, setEditing] = useState(!cost);
  const [currency, setCurrency] = useState<"IDR" | "USDT">(cost?.currency || "IDR");
  const [amount, setAmount] = useState(cost ? String(cost.amount).replace(".", ",") : "");
  const [saving, setSaving] = useState(false);

  const num = Number(amount.replace(/\./g, currency === "IDR" ? "" : ".").replace(",", "."));
  const typed = amount.trim() !== "" && Number.isFinite(num) && num >= 0;
  const shownCost: Cost | undefined = editing ? (typed ? { item_key: itemKey, amount: num, currency } : undefined) : cost;
  const idr = costIdr(shownCost, rate);
  // untung dihitung dari pendapatan bersih (setelah potongan Itemku)
  const margin = ours != null && idr != null ? net(ours)! - idr : null;
  const atCheapest = cheapest != null && idr != null ? net(cheapest)! - idr : null;
  const tone = (v: number) => (v < 0 ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400");
  const pct = (v: number) => (idr && idr > 0 ? ` (${Math.round((v / idr) * 100)}%)` : "");

  const save = async (clear = false) => {
    setSaving(true);
    try {
      const res = await fetch("/api/jual-item/cost", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ game, item_key: itemKey, amount: clear ? null : num, currency }),
      }).then((r) => r.json());
      if (!res.success) throw new Error(res.message || "Harga modal belum tersimpan");
      onSaved(res.cost ? { ...res.cost, amount: Number(res.cost.amount) } : null);
      if (clear) setAmount("");
      setEditing(clear);
      toast.success(clear ? "Harga modal dihapus" : "Harga modal disimpan");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 px-3 py-2.5 text-xs">
      {editing ? (
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={`cost-${itemKey}`} className="font-semibold text-slate-700 dark:text-slate-300">
            Modal {unit}
          </label>
          <div className="relative">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400">{currency === "IDR" ? "Rp" : "USDT"}</span>
            <input
              id={`cost-${itemKey}`}
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ""))}
              onKeyDown={(e) => e.key === "Enter" && typed && save()}
              placeholder={currency === "IDR" ? "mis. 350" : "mis. 0,02"}
              className={`w-32 ${currency === "IDR" ? "pl-8" : "pl-12"} pr-2 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 tabular-nums focus:outline-none focus:ring-2 focus:ring-violet-500`}
            />
          </div>
          <div className="inline-flex p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800 font-semibold">
            {(["IDR", "USDT"] as const).map((c) => (
              <button
                key={c}
                onClick={() => setCurrency(c)}
                className={`px-2 py-1 rounded-md ${currency === c ? "bg-white dark:bg-slate-950 shadow-sm text-slate-900 dark:text-white" : "text-slate-500"}`}
              >
                {c === "IDR" ? "Rupiah" : "USDT"}
              </button>
            ))}
          </div>
          <button
            onClick={() => save()}
            disabled={saving || !typed}
            className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white font-semibold disabled:opacity-40"
          >
            {saving ? <i className="fa-solid fa-spinner fa-spin"></i> : "Simpan"}
          </button>
          {cost && (
            <button onClick={() => { setEditing(false); setCurrency(cost.currency); setAmount(String(cost.amount).replace(".", ",")); }} className="font-semibold text-slate-500">
              Batal
            </button>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-slate-500">Modal {unit}</span>
          <b className="tabular-nums text-slate-800 dark:text-slate-100">{idr != null ? rp(idr) : "…"}</b>
          <span className="text-teal-700 dark:text-teal-400 tabular-nums">
            {cost?.currency === "USDT" ? `(${fmtUsdt(Number(cost.amount))})` : idr != null && rate ? `≈ ${fmtUsdt(idr / rate.idr)}` : ""}
          </span>
          <button onClick={() => setEditing(true)} className="ml-auto font-semibold text-violet-600 dark:text-violet-400">
            Ubah
          </button>
          <button onClick={() => save(true)} disabled={saving} className="font-semibold text-slate-400 hover:text-rose-600">
            Hapus
          </button>
        </div>
      )}

      {idr != null ? (
        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
          {margin != null && (
            <span>
              <span className="text-slate-500">Untung bersih di harga kita: </span>
              <b className={`tabular-nums ${tone(margin)}`}>
                {margin < 0 ? "rugi " : ""}
                {rp(Math.abs(margin))}
                {pct(margin)}
              </b>
              {rate && <span className="text-teal-700 dark:text-teal-400 tabular-nums"> ≈ {margin < 0 ? "−" : ""}{fmtUsdt(Math.abs(margin) / rate.idr)}</span>}
            </span>
          )}
          {atCheapest != null && (
            <span>
              <span className="text-slate-500">Kalau samakan termurah ({rp(cheapest)}, bersih {rp(net(cheapest))}): </span>
              <b className={`tabular-nums ${tone(atCheapest)}`}>
                {atCheapest < 0 ? "rugi " : "untung "}
                {rp(Math.abs(atCheapest))}
              </b>
            </span>
          )}
        </div>
      ) : (
        editing && (
          <p className="mt-1.5 text-slate-500">
            {typed && currency === "USDT" && !rate ? "Menunggu kurs USDT." : "Isi harga ambil barang untuk melihat untung. Bisa Rupiah atau USDT."}
          </p>
        )
      )}
      {idr != null && (
        <p className="mt-1 text-[11px] text-slate-400">
          Untung = harga bersih setelah pajak Itemku {FEE_LABEL} dikurangi modal.
          {shownCost?.currency === "USDT" && " Modal USDT dihitung dengan kurs real-time, jadi untung ikut naik turun dengan kurs."}
        </p>
      )}
    </div>
  );
}
