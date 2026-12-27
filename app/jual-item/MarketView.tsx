// Tab Pasar di Jual Item — harga item pesaing di kategori Itemku (hanya produk yang sudah terjual), per satuan,
// dibandingkan dengan produk kita, plus riwayat naik / turun harga tiap toko. Data dari worker Harga Pasar.
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { EmptyState, FilterPill, PillTabs } from "@/app/components/ui";
import { SkeletonList } from "@/app/components/Skeleton";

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

export default function MarketView() {
  const [data, setData] = useState<{ listings: Listing[]; changes: Change[]; scanned_at: string | null } | null>(null);
  const [now, setNow] = useState(0);
  const [onlyOurs, setOnlyOurs] = useState(true);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/jual-item/market", { cache: "no-store" });
      const j = await r.json();
      if (j.success) {
        setData(j);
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
                  <p className="text-xs text-slate-500 mt-0.5">Harga {unitOf(g.k)} · {g.rows.length} produk laku</p>
                </div>
                {g.ourBest !== null ? (
                  <div className="text-right">
                    <p className="text-[11px] font-semibold text-slate-500">Kita</p>
                    <p className="font-black text-lg tabular-nums">{rp(g.ourBest)}</p>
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
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-[11px] text-slate-500 text-left">
                      <th className="font-semibold py-1.5 pr-2">Toko</th>
                      <th className="font-semibold py-1.5 pr-2 text-right">Harga produk</th>
                      <th className="font-semibold py-1.5 pr-2 text-right">Per satuan</th>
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
                          <td className="py-2 pr-2 text-right font-bold tabular-nums">{rp(r.unit_price)}</td>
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
