// Jual Item → Pasar — harga item pesaing di kategori Itemku (hanya produk yang sudah terjual), per satuan,
// dibandingkan dengan produk kita, plus riwayat naik / turun harga tiap toko. Banyak game: daftar game & aturan
// pengelompokan item diatur di halaman ini (MarketSettings), dibaca worker Harga Pasar di PC.
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { EmptyState, FilterPill, PillTabs, SearchInput } from "@/app/components/ui";
import MarketSettings, { type MarketGame, type Rule } from "./MarketSettings";
import { SkeletonList } from "@/app/components/Skeleton";
import { useToast } from "@/app/components/ToastProvider";
import { useOrdersChanged } from "@/app/hooks/useOrdersChanged";
import { ITEM_MARKET_CHANGED_TOPIC } from "@/lib/publicOrder";
import { fmtUsdt, RateBar, Usdt, UsdtProvider, useRate, type Rate } from "@/app/components/Usdt";

type Listing = {
  product_id: number;
  name: string | null;
  url: string | null;
  shop: string | null;
  is_own: boolean;
  kind: "choc" | "pts" | "fruit" | "mut" | null;
  fruit: string | null;
  item_key: string | null;
  item_label: string | null;
  unit_label: string | null;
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
  item_key?: string | null;
  item_label?: string | null;
  from: number;
  to: number;
  at: string;
};

const rp = (n: number | null | undefined) =>
  n === null || n === undefined ? "-" : "Rp" + (Math.round(n * 100) / 100).toLocaleString("id-ID", { maximumFractionDigits: 2 });
const legacyKey = (l: { kind: string | null; fruit: string | null }) =>
  l.kind === "fruit" || l.kind === "mut" ? `${l.kind}:${l.fruit}` : l.kind || "";
// sama dengan _norm di worker Harga Pasar
const normTerm = (t: string) => t.toLowerCase().replace(/[^a-z0-9+]+/g, " ").replace(/\s+/g, " ").trim();
const keyOf = (l: { item_key?: string | null; kind: string | null; fruit: string | null }) => l.item_key || legacyKey(l) || "lain";
const legacyLabel = (k: string) =>
  k === "choc"
    ? "Chocolate"
    : k === "pts"
      ? "P Coin"
      : k.startsWith("fruit:")
        ? k.slice(6)
        : k.startsWith("mut:")
          ? `Mutasi ${k.slice(4)}`
          : "Barang lain";
const legacyUnit = (k: string) =>
  k === "choc" ? "per 100 Chocolate" : k === "pts" ? "per 1.000 P Coin" : k.startsWith("fruit:") || k.startsWith("mut:") ? "per buah" : "per produk";
const ICONS: [string, string][] = [
  ["choc", "fa-cookie"],
  ["pts", "fa-coins"],
  ["fruit:", "fa-apple-whole"],
  ["mut:", "fa-wand-magic-sparkles"],
  ["pet:", "fa-paw"],
  ["gear:", "fa-shield-halved"],
  ["egg:", "fa-egg"],
  ["set:", "fa-boxes-stacked"],
  ["r:", "fa-tag"],
];
const iconOf = (k: string) => ICONS.find(([p]) => k === p || (p.endsWith(":") && k.startsWith(p)))?.[1] || "fa-box";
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

type Own = {
  product_id: number;
  game_id: number;
  name: string | null;
  type_name: string | null;
  price: number | null;
  stock: number | null;
  sold: number | null;
  item_info_name: string | null;
  median_price: number | null;
  search_keyword?: string | null;
  avg_cost?: number | null;
};
type AutoRule = {
  product_id: number;
  enabled: boolean;
  live: boolean;
  ignore_shops: string[];
  max_per_hour: number;
  paused_until: string | null;
  sim_price: number | null;
  follow_shop: string | null;
  last: {
    status?: string;
    reason?: string;
    target?: number;
    floor?: number;
    current?: number;
    shop?: string;
    shop_price?: number;
    at_floor?: boolean;
    at?: string;
  } | null;
};
type AutoLog = {
  id: number;
  product_id: number;
  live: boolean;
  action: string;
  old_price: number | null;
  new_price: number | null;
  floor_price: number | null;
  shop: string | null;
  shop_price: number | null;
  note: string | null;
  at: string;
};
type AutoData = { rules: AutoRule[]; log: AutoLog[]; floors: Record<string, number | null>; enabled_total: number };
type Data = {
  game: string;
  games: (MarketGame & { own_items?: number })[];
  own: Own[];
  own_synced_at: string | null;
  rules: Rule[];
  listings: Listing[];
  changes: Change[];
  scanned_at: string | null;
  costs?: Cost[];
};

export default function MarketView() {
  return (
    <UsdtProvider>
      <MarketInner />
    </UsdtProvider>
  );
}

function MarketInner() {
  const [data, setData] = useState<Data | null>(null);
  const [game, setGame] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [q, setQ] = useState("");
  const [costs, setCosts] = useState<Map<string, Cost>>(new Map());
  const [now, setNow] = useState(0);
  const [onlyOurs, setOnlyOurs] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  const [jobs, setJobs] = useState<PriceJob[]>([]);
  const [auto, setAuto] = useState<AutoData | null>(null);
  const toast = useToast();

  // antrean ubah harga (dikerjakan tokoku-bot) — dicek ulang tiap 3 dtk selama ada yang belum selesai
  const loadJobs = useCallback(async () => {
    try {
      const j = await fetch("/api/jual-item/price", { cache: "no-store" }).then((r) => r.json());
      if (j.success)
        setJobs(
          ((j.data || []) as PriceJob[]).map((x) => ({
            ...x,
            new_price: Number(x.new_price),
            old_price: x.old_price == null ? null : Number(x.old_price),
          })),
        );
    } catch {
      /* diam */
    }
  }, []);
  useEffect(() => {
    const t = setTimeout(loadJobs, 0);
    return () => clearTimeout(t);
  }, [loadJobs]);
  // Auto harga (lib/autoPrice): aturan per dagangan + riwayat, untuk game yang sedang dibuka
  const ownGameId = data?.own?.[0]?.game_id ?? null;
  const loadAuto = useCallback(async () => {
    if (!ownGameId) return;
    try {
      const j = await fetch(`/api/jual-item/auto-price?game_id=${ownGameId}`, { cache: "no-store" }).then((r) => r.json());
      if (j.success) setAuto(j);
    } catch {
      /* diam */
    }
  }, [ownGameId]);
  const scannedAt = data?.scanned_at;
  const jobsSig = jobs[0] ? `${jobs[0].id}:${jobs[0].status}` : "";
  useEffect(() => {
    const t = setTimeout(loadAuto, 0);
    return () => clearTimeout(t);
  }, [loadAuto, scannedAt, jobsSig]);
  const saveAuto = useCallback(
    async (body: Record<string, unknown>, okMsg?: string) => {
      try {
        const j = await fetch("/api/jual-item/auto-price", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }).then((r) => r.json());
        if (!j.success) throw new Error(j.message || "Gagal");
        if (okMsg) toast.success(okMsg);
        loadAuto();
        loadJobs();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : String(e));
      }
    },
    [loadAuto, loadJobs, toast],
  );
  const busyJobs = jobs.some((j) => j.status === "pending" || j.status === "running");
  const queuePrice = useCallback(
    async (own: Own, price: number, from?: string) => {
      try {
        const j = await fetch("/api/jual-item/price", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ product_id: own.product_id, price }),
        }).then((r) => r.json());
        if (!j.success) throw new Error(j.message || "Gagal");
        toast.success(`${own.name}: harga → ${rp(price)}${from ? ` (ikuti ${from} −1)` : ""} — dikerjakan bot`);
        loadJobs();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : String(e));
      }
    },
    [toast, loadJobs],
  );
  useEffect(() => {
    if (!busyJobs) return;
    const t = setInterval(() => {
      loadJobs();
    }, 3000);
    return () => clearInterval(t);
  }, [busyJobs, loadJobs]);

  // game dari link (?game=…, mis. dibuka dari notifikasi)
  useEffect(() => {
    const t = setTimeout(() => setGame(new URLSearchParams(window.location.search).get("game") || ""), 0);
    return () => clearTimeout(t);
  }, []);

  const load = useCallback(async () => {
    if (game === null) return;
    try {
      const r = await fetch(`/api/jual-item/market${game ? `?game=${encodeURIComponent(game)}` : ""}`, { cache: "no-store" });
      const j = await r.json();
      if (j.success && (!game || j.game === game || !j.games?.some((g: MarketGame) => g.game === game))) {
        setData(j);
        setCosts(new Map(((j.costs || []) as Cost[]).map((c) => [c.item_key, { ...c, amount: Number(c.amount) }])));
        setNow(Date.now());
      }
    } catch {
      /* coba lagi di putaran berikutnya */
    }
  }, [game]);

  // harga berhasil diubah bot → muat ulang data (harga kita ikut baru)
  const lastDone = jobs.find((j) => j.status === "done")?.id;
  useEffect(() => {
    if (!lastDone) return;
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [lastDone, load]);

  const pickGame = useCallback((g: string) => {
    setGame(g);
    setData((d) => (d ? { ...d, listings: [], changes: [], costs: [], rules: [], game: g } : d));
    const u = new URL(window.location.href);
    u.searchParams.set("game", g);
    window.history.replaceState(null, "", u.toString());
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    return () => clearTimeout(first);
  }, [load]);

  // Harga/stok berubah → langsung dimuat ulang (sinyal realtime, sql/054); cadangan tiap 60 dtk.
  // Tab tersembunyi dilewati: datanya dimuat saat tab dibuka lagi.
  useOrdersChanged(() => {
    if (document.visibilityState === "visible") load();
  }, { topic: ITEM_MARKET_CHANGED_TOPIC });

  const groups = useMemo(() => {
    // dagangan kita (Tokoku) = dasar item yang dipantau; produk pesaing dikelompokkan dengan item yang sama
    const ownIds = new Set((data?.own || []).map((o) => Number(o.product_id)));
    const listings = (data?.listings || []).map((l) => (ownIds.has(Number(l.product_id)) && !l.is_own ? { ...l, is_own: true } : l));
    const byId = new Map(listings.map((l) => [Number(l.product_id), l]));
    const m = new Map<string, Listing[]>();
    for (const l of listings) {
      const k = keyOf(l);
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(l);
    }
    const mineOf = new Map<string, Own[]>();
    const ownLabel = new Map<string, string>();
    for (const o of data?.own || []) {
      const l = byId.get(Number(o.product_id));
      let k = l ? keyOf(l) : "lain";
      // produk kita tidak tampil di Itemku (mis. stok 0) → cocokkan lewat kata cari, sama seperti worker ("q:<kata>")
      if (!l) {
        const term = (o.search_keyword || "").split(",")[0].trim() || String(o.name || "").split("|")[0].trim();
        const qk = "q:" + normTerm(term).slice(0, 150);
        if (term && m.has(qk)) {
          k = qk;
          // tampilkan juga sebagai baris "Allan CH Store (kita)" di tabel pesaing, dari data Tokoku
          const price = o.price == null ? null : Number(o.price);
          m.get(qk)!.push({
            product_id: Number(o.product_id), name: o.name, url: null, shop: "allan ch store", is_own: true,
            kind: null, fruit: null, item_key: qk, item_label: null,
            unit_label: m.get(qk)!.find((r) => r.unit_label)?.unit_label || "per buah", unit_qty: 1,
            price, unit_price: price, sold: o.sold == null ? null : Number(o.sold), sold_24h: null,
            stock: o.stock == null ? null : Number(o.stock), stock_at: null, tracked_since: "", last_change: null,
          });
        }
      }
      if (k === "lain") {
        k = `own:${o.product_id}`;
        if (!m.has(k)) m.set(k, l ? [l] : []);
        ownLabel.set(k, o.name || "Produk kita");
      }
      if (!mineOf.has(k)) mineOf.set(k, []);
      mineOf.get(k)!.push(o);
    }
    if (m.has("lain")) m.set("lain", m.get("lain")!.filter((l) => !ownIds.has(Number(l.product_id))));
    const out = [...m.entries()].map(([k, rows]) => {
      rows.sort((a, b) => (a.unit_price ?? Infinity) - (b.unit_price ?? Infinity));
      const ours = rows.filter((r) => r.is_own);
      const others = rows.filter((r) => !r.is_own && r.unit_price !== null);
      const ourBest = ours.reduce<number | null>((a, r) => (r.unit_price !== null && (a === null || r.unit_price < a) ? r.unit_price : a), null);
      const cheapest = others[0] || null;
      const rank = ourBest === null ? null : others.filter((r) => (r.unit_price ?? Infinity) < ourBest).length + 1;
      const topSeller = [...rows].sort((a, b) => (b.sold_24h ?? 0) - (a.sold_24h ?? 0))[0];
      const label = ownLabel.get(k) || rows.find((r) => r.item_label)?.item_label || legacyLabel(k);
      const unit = rows.find((r) => r.unit_label)?.unit_label || (k.startsWith("own:") ? "per produk" : legacyUnit(k));
      const sold24 = rows.reduce((a, r) => a + (r.sold_24h ?? 0), 0);
      const mine = mineOf.get(k) || [];
      return { k, rows, ours, mine, ourBest, cheapest, rank, total: others.length + (ours.length ? 1 : 0), topSeller, label, unit, sold24 };
    });
    // urutan: yang kita jual dulu, lalu paling laku 24 jam, lalu nama
    out.sort(
      (a, b) =>
        Number(!!(b.mine.length || b.ours.length)) - Number(!!(a.mine.length || a.ours.length)) ||
        Number(a.k === "lain") - Number(b.k === "lain") ||
        b.sold24 - a.sold24 ||
        a.label.localeCompare(b.label),
    );
    return out;
  }, [data]);

  if (!data) return <SkeletonList count={4} />;

  const curGame = data.games.find((g) => g.game === data.game);
  const term = q.trim().toLowerCase();
  const shown = groups.filter(
    (g) =>
      g.k !== "lain" &&
      (!onlyOurs || g.ours.length || g.mine.length) &&
      (!term || g.label.toLowerCase().includes(term) || g.rows.some((r) => (r.shop || "").toLowerCase().includes(term))),
  );
  const unknownCount = data.listings.filter((l) => keyOf(l) === "lain").length;
  const card = "bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-2xl";

  return (
    <div className="space-y-4">
      {auto && auto.enabled_total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-violet-200 bg-violet-50 px-4 py-2.5 text-sm dark:border-violet-500/30 dark:bg-violet-500/10">
          <span className="text-violet-900 dark:text-violet-200">
            <i className="fa-solid fa-robot mr-2"></i>
            Auto harga nyala di <b>{auto.enabled_total}</b> dagangan (semua game)
          </span>
          <button
            onClick={() => saveAuto({ action: "off_all" }, "Semua auto harga dimatikan")}
            className="press rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-rose-600 ring-1 ring-rose-200 hover:bg-rose-50 dark:bg-slate-900 dark:ring-rose-500/30"
          >
            Matikan semua
          </button>
        </div>
      )}
      {/* pilihan game */}
      <div className="flex flex-wrap items-center gap-3 justify-between">
        <GamePicker games={data.games} game={data.game} onPick={pickGame} />
        <button
          onClick={() => setShowSettings((v) => !v)}
          aria-expanded={showSettings}
          className={`press px-4 py-2 rounded-xl text-sm font-bold border transition ${
            showSettings
              ? "bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-transparent"
              : "bg-white dark:bg-slate-900/50 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-violet-400"
          }`}
        >
          <i className="fa-solid fa-sliders mr-2"></i>
          {showSettings ? "Tutup pengaturan" : "Atur pasar"}
          {!showSettings && unknownCount > 0 && (
            <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500 text-white" title="produk belum dikenali">
              {unknownCount}
            </span>
          )}
        </button>
      </div>

      {showSettings && (
        <MarketSettings
          games={data.games}
          game={data.game}
          rules={data.rules}
          listings={data.listings}
          onChanged={load}
          onSelectGame={pickGame}
        />
      )}

      <div className="flex flex-wrap items-center gap-3 justify-between">
        <PillTabs className="flex gap-1 bg-slate-100 dark:bg-slate-900 p-1 rounded-2xl border border-slate-200 dark:border-slate-800 w-fit">
          <FilterPill active={onlyOurs} onClick={() => setOnlyOurs(true)}>
            Item yang kita jual
          </FilterPill>
          <FilterPill active={!onlyOurs} onClick={() => setOnlyOurs(false)}>
            Semua item
          </FilterPill>
        </PillTabs>
        <SearchInput value={q} onChange={setQ} placeholder="Cari item atau toko…" />
      </div>
      <p className="text-xs text-slate-500 -mt-2">
        {curGame?.scan_mode === "search" ? "Penjual item yang kita jual" : "Hanya produk yang sudah terjual"} · dibaca {data.scanned_at ? when(data.scanned_at, now) : "-"} · {curGame?.name || data.game}
        {curGame?.status?.error ? <span className="text-rose-600 dark:text-rose-400"> · {curGame.status.error}</span> : null}
      </p>
      <div className="bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-2xl px-4 py-3">
        <RateBar />
      </div>

      {shown.length === 0 &&
        (!data.listings.length ? (
          <EmptyState
            icon="fa-solid fa-chart-line"
            title={curGame?.status?.error ? "Kategori game ini belum terbaca" : "Belum ada data pasar"}
            desc={
              curGame?.status?.error ||
              `Worker Harga Pasar di PC membaca kategori item ${curGame?.name || "game ini"} tiap ${curGame?.interval_min ?? 10} menit. Data muncul setelah putaran pertama.`
            }
            color="amber"
          />
        ) : term ? (
          <EmptyState icon="fa-solid fa-magnifying-glass" title="Tidak ada yang cocok" desc={`Tidak ada item atau toko bernama “${q}”.`} color="amber" />
        ) : (
          <EmptyState
            icon="fa-solid fa-store"
            title={onlyOurs ? "Produk kita belum terbaca di kategori" : "Belum ada item yang dikenali"}
            desc={
              onlyOurs
                ? "Produk Allan CH Store yang sudah terbaca akan muncul di sini. Pilih Semua item untuk melihat pasar."
                : "Buka Atur pasar untuk membuat aturan dari produk yang belum dikenali."
            }
            color="amber"
          />
        ))}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {shown.map((g) => {
          const ourPrice =
            g.ourBest ?? g.mine.reduce<number | null>((a, o) => (o.price != null && (a === null || o.price < a) ? Number(o.price) : a), null);
          const diff = ourPrice !== null && g.cheapest?.unit_price != null ? ourPrice - g.cheapest.unit_price : null;
          const stockSrc = g.mine.length ? g.mine : g.ours;
          const hasStock = stockSrc.some((o) => o.stock !== null && o.stock !== undefined);
          const stockSum = stockSrc.reduce((a, o) => a + (o.stock ?? 0), 0);
          const expanded = open === g.k;
          const rows = expanded ? g.rows : g.rows.slice(0, 6);
          return (
            <div key={g.k} className={`${card} p-4 md:p-5`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                    <i className={`fa-solid ${iconOf(g.k)} text-emerald-500`}></i>
                    {g.label}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">Harga {g.unit} · {g.rows.length} produk laku · bersih = setelah pajak {FEE_LABEL}</p>
                  {g.mine.length > 0 && !g.k.startsWith("own:") && (
                    <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">
                      Dagangan kita: {g.mine.map((o) => `${o.name}${o.sold ? ` (${o.sold} terjual)` : ""}`).join(", ")}
                    </p>
                  )}
                  {curGame?.scan_mode === "search" &&
                    g.mine.map((o) => <KeywordEdit key={o.product_id} own={o} onSaved={load} />)}
                </div>
                {ourPrice !== null ? (
                  <div className="text-right">
                    <p className="text-[11px] font-semibold text-slate-500">Kita</p>
                    <p className="font-black text-lg tabular-nums">{rp(ourPrice)}</p>
                    <Usdt idr={ourPrice} className="block" />
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      bersih <b className="text-slate-700 dark:text-slate-200">{rp(net(ourPrice))}</b>
                    </p>
                    {g.rank !== null && (
                    <p
                      className={`text-[11px] font-bold ${
                        g.rank === 1 ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"
                      }`}
                    >
                      {g.rank === 1 ? "termurah" : `urutan ${g.rank} dari ${g.total}`}
                      {diff !== null && diff > 0 ? ` · +${rp(diff)} dari termurah` : ""}
                    </p>
                    )}
                    {hasStock ? (
                      <p className="text-[11px] text-slate-500">
                        stok <b className={stockSum === 0 ? "text-rose-600 dark:text-rose-400" : ""}>{stockSum.toLocaleString("id-ID")}</b>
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
              {(g.ours.length > 0 || g.mine.length > 0) && (
                <ItemCost
                  key={g.k}
                  game={data.game}
                  itemKey={g.k}
                  unit={g.unit}
                  ours={ourPrice}
                  restockCost={(() => {
                    // modal rata-rata dagangan kita (per unit produk) → per satuan kartu ini (faktor dari harga per satuan)
                    const o = g.mine.find((x) => x.avg_cost != null);
                    if (!o) return null;
                    const l = g.rows.find((r) => Number(r.product_id) === Number(o.product_id));
                    const factor = l && l.price ? (l.unit_price ?? l.price) / l.price : 1;
                    return Number(o.avg_cost) * factor;
                  })()}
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
              {g.mine.map((o) => (
                <AutoPanel
                  key={`auto-${o.product_id}`}
                  own={o}
                  rule={auto?.rules.find((r) => Number(r.product_id) === Number(o.product_id))}
                  floor={auto?.floors[String(o.product_id)] ?? null}
                  log={(auto?.log || []).filter((l) => Number(l.product_id) === Number(o.product_id))}
                  now={now}
                  onSave={saveAuto}
                />
              ))}
              {g.rows.filter((r) => !r.is_own).length === 0 && (
                <p className="mt-3 text-xs text-slate-500">
                  {g.k.startsWith("own:")
                    ? "Pesaing untuk produk ini belum dikenali. Buka Atur pasar → Belum dikenali, lalu buat aturan dengan nama item ini."
                    : "Belum ada toko lain yang menjual item ini (yang sudah laku)."}
                </p>
              )}
              {g.rows.length > 0 && (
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
                      // "−1": harga toko ini dikurangi Rp1 untuk dagangan kita (paket beda isi → lewat harga per satuan)
                      const mine0 = g.mine[0];
                      const ownRow = mine0 ? g.rows.find((x) => Number(x.product_id) === Number(mine0.product_id)) : undefined;
                      const f = ownRow && ownRow.price && ownRow.unit_price ? Number(ownRow.price) / Number(ownRow.unit_price) : 1;
                      const follow = !r.is_own && mine0 && r.unit_price != null ? Math.max(1, Math.round(Number(r.unit_price) * f) - 1) : null;
                      const pj = mine0 ? jobs.find((j) => Number(j.product_id) === Number(mine0.product_id)) : undefined;
                      const jobBusy = !!pj && (pj.status === "pending" || pj.status === "running");
                      const up = ch && ch.to !== null && ch.from !== null && ch.to > ch.from;
                      return (
                        <tr key={r.product_id} className={r.is_own ? "bg-emerald-50 dark:bg-emerald-500/10" : ""}>
                          <td className="py-2 pr-2 min-w-[140px]">
                            <a href={r.url || "#"} target="_blank" rel="noopener noreferrer" className="font-semibold hover:text-violet-600" title={r.name || ""}>
                              {r.is_own ? "Allan CH Store (kita)" : r.shop || "toko ?"}
                            </a>
                            <p className="text-[11px] text-slate-500 truncate max-w-[220px]">{r.name}</p>
                            {(() => {
                              const rule = mine0 && auto?.rules.find((x) => Number(x.product_id) === Number(mine0.product_id));
                              if (!rule?.enabled || r.is_own || !r.shop) return null;
                              const sk = r.shop.toLowerCase().replace(/\s+/g, " ").trim();
                              const ignored = rule.ignore_shops.includes(sk);
                              const followed = rule.follow_shop === sk;
                              return (
                                <span className="mt-0.5 flex flex-wrap gap-x-3">
                                <button
                                  onClick={() =>
                                    saveAuto(
                                      followed
                                        ? { product_id: mine0!.product_id, follow_shop: "" }
                                        : { product_id: mine0!.product_id, follow_shop: sk, ignore_shops: rule.ignore_shops.filter((x) => x !== sk) },
                                      followed ? "Auto harga kembali ikuti toko termurah" : `Auto harga ikuti ${r.shop} −1`,
                                    )
                                  }
                                  className={`text-[11px] font-semibold ${followed ? "text-violet-600 dark:text-violet-400" : "text-slate-400 hover:text-violet-600"}`}
                                  title={followed ? "Auto harga mengikuti toko ini — klik untuk kembali ke toko termurah" : "Auto harga ikuti harga toko ini −1"}
                                >
                                  <i className="fa-solid fa-crosshairs mr-1"></i>
                                  {followed ? "diikuti auto" : "ikuti toko ini"}
                                </button>
                                {!followed && (
                                <button
                                  onClick={() =>
                                    saveAuto(
                                      {
                                        product_id: mine0!.product_id,
                                        ignore_shops: ignored ? rule.ignore_shops.filter((x) => x !== sk) : [...rule.ignore_shops, sk],
                                      },
                                      ignored ? `${r.shop} diikuti lagi` : `${r.shop} tidak diikuti auto harga`,
                                    )
                                  }
                                  className={`text-[11px] font-semibold ${ignored ? "text-rose-600 dark:text-rose-400" : "text-slate-400 hover:text-rose-600"}`}
                                  title={ignored ? "Toko ini tidak diikuti auto harga — klik untuk ikuti lagi" : "Auto harga tidak mengikuti toko ini"}
                                >
                                  <i className={`fa-solid ${ignored ? "fa-eye-slash" : "fa-eye"} mr-1`}></i>
                                  {ignored ? "diabaikan auto" : "abaikan"}
                                </button>
                                )}
                                </span>
                              );
                            })()}
                          </td>
                          <td className="py-2 pr-2 text-right tabular-nums">
                            {rp(r.price)}
                            {r.unit_qty && !/^per (buah|paket)/.test(r.unit_label || legacyUnit(keyOf(r))) ? (
                              <span className="block text-[11px] text-slate-500">{r.unit_qty.toLocaleString("id-ID")}</span>
                            ) : null}
                            {r.unit_qty && /^per (buah|paket)/.test(r.unit_label || legacyUnit(keyOf(r))) && r.unit_qty > 1 ? (
                              <span className="block text-[11px] text-slate-500">{r.unit_qty} buah</span>
                            ) : null}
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
                              <span className="text-[11px] text-slate-400">belum dibaca</span>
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
                            {r.is_own &&
                              pj &&
                              pj.status !== "replaced" &&
                              Number(pj.product_id) === Number(r.product_id) &&
                              !(pj.status === "done" && now - Date.parse(pj.done_at || pj.created_at) > 10 * 60_000) && (
                              <span
                                className={`mt-1 block font-semibold ${
                                  pj.status === "failed"
                                    ? "text-rose-600 dark:text-rose-400"
                                    : pj.status === "done"
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : "text-amber-600 dark:text-amber-400"
                                }`}
                                title={pj.status === "failed" ? pj.message || "" : ""}
                              >
                                {pj.status === "pending" && `menunggu bot → ${rp(pj.new_price)}`}
                                {pj.status === "running" && `bot mengubah → ${rp(pj.new_price)}`}
                                {pj.status === "done" && `diubah ke ${rp(pj.new_price)}`}
                                {pj.status === "failed" && `gagal ubah: ${(pj.message || "?").slice(0, 40)}`}
                              </span>
                            )}
                            {follow !== null && mine0 && (
                              <button
                                disabled={jobBusy || Number(mine0.price) === follow}
                                onClick={() => queuePrice(mine0, follow, r.shop || "toko ini")}
                                title={`Ubah harga ${mine0.name} ke ${rp(follow)} (harga ${r.shop || "toko ini"} −1)`}
                                className="press mt-1 ml-auto flex w-fit items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold bg-violet-600 hover:bg-violet-700 text-white disabled:opacity-40"
                              >
                                <i className="fa-solid fa-arrow-trend-down text-[10px]"></i>−1 → {rp(follow)}
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              )}
              {g.rows.length > 6 && (
                <button onClick={() => setOpen(expanded ? null : g.k)} className="mt-2 text-xs font-bold text-violet-600 dark:text-violet-400">
                  {expanded ? "Tampilkan lebih sedikit" : `Tampilkan semua (${g.rows.length})`}
                </button>
              )}
            </div>
          );
        })}
      </div>

    </div>
  );
}

// ── Auto harga satu dagangan kita (ikuti toko termurah −1, tidak di bawah modal bersih) ──
const AUTO_ACTION: Record<string, { label: string; cls: string; icon: string }> = {
  turun: { label: "turun", cls: "text-sky-600 dark:text-sky-400", icon: "fa-arrow-trend-down" },
  naik: { label: "naik", cls: "text-emerald-600 dark:text-emerald-400", icon: "fa-arrow-trend-up" },
  minimum: { label: "minimum", cls: "text-rose-600 dark:text-rose-400", icon: "fa-hand" },
  rem: { label: "rem", cls: "text-amber-600 dark:text-amber-400", icon: "fa-circle-pause" },
  lanjut: { label: "info", cls: "text-slate-500", icon: "fa-circle-info" },
};

function AutoPanel({
  own,
  rule,
  floor,
  log,
  now,
  onSave,
}: {
  own: Own;
  rule: AutoRule | undefined;
  floor: number | null;
  log: AutoLog[];
  now: number;
  onSave: (body: Record<string, unknown>, okMsg?: string) => void;
}) {
  const [showLog, setShowLog] = useState(false);
  const on = !!rule?.enabled;
  const live = !!rule?.live;
  const paused = !!rule?.paused_until && Date.parse(rule.paused_until) > now;
  const last = rule?.last;
  const jam = (iso: string) => new Date(iso).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  return (
    <div className={`mt-3 rounded-xl border px-3 py-2.5 text-xs ${on ? "border-violet-300 bg-violet-50/60 dark:border-violet-500/40 dark:bg-violet-500/10" : "border-slate-200 dark:border-slate-800"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex cursor-pointer items-center gap-2 font-bold text-slate-700 dark:text-slate-200">
          <input
            type="checkbox"
            className="accent-violet-600"
            checked={on}
            disabled={floor == null && !on}
            onChange={(e) =>
              onSave(
                { product_id: own.product_id, enabled: e.target.checked },
                e.target.checked ? `Auto harga ${own.name} nyala${live ? "" : " (simulasi)"}` : `Auto harga ${own.name} mati`,
              )
            }
          />
          <i className="fa-solid fa-robot text-violet-600"></i>
          Auto harga{g_mineLabel(own)}
        </label>
        {on && (
          <div className="inline-flex rounded-lg bg-white p-0.5 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">
            {[false, true].map((v) => (
              <button
                key={String(v)}
                onClick={() =>
                  v !== live &&
                  onSave(
                    { product_id: own.product_id, live: v },
                    v ? "Mode sungguhan: harga Itemku akan diubah otomatis" : "Kembali ke simulasi",
                  )
                }
                className={`rounded-md px-2 py-1 font-semibold ${v === live ? (v ? "bg-violet-600 text-white" : "bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900") : "text-slate-500"}`}
              >
                {v ? "Sungguhan" : "Simulasi"}
              </button>
            ))}
          </div>
        )}
        <span className="text-slate-500">
          minimum <b className="tabular-nums text-slate-700 dark:text-slate-200">{floor == null ? "—" : rp(floor)}</b>
          {floor == null ? " (isi modal di Restock dulu)" : " (harga bersih = modal)"}
        </span>
        {log.length > 0 && (
          <button onClick={() => setShowLog((v) => !v)} className="ml-auto font-semibold text-violet-600 dark:text-violet-400">
            {showLog ? "Tutup riwayat" : `Riwayat (${log.length})`}
          </button>
        )}
      </div>
      {on && last && (
        <p className="mt-1.5 text-slate-600 dark:text-slate-300">
          {!live && <span className="mr-1 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-700 dark:bg-slate-700 dark:text-slate-200">SIMULASI</span>}
          {last.target != null && last.current != null && last.target !== last.current && last.status !== "tetap" ? (
            <>
              {rp(last.current)} → <b>{rp(last.target)}</b> ·{" "}
            </>
          ) : last.current != null ? (
            <>
              harga {live ? "" : "simulasi "}
              <b>{rp(last.current)}</b> ·{" "}
            </>
          ) : null}
          {last.reason}
          {last.shop && last.shop_price != null ? ` · termurah ${last.shop} ${rp(last.shop_price)}` : ""}
          {last.at ? <span className="text-slate-400"> · {when(last.at, now)}</span> : null}
        </p>
      )}
      {on && (
        <p className="mt-1.5 text-slate-600 dark:text-slate-300">
          Ikuti:{" "}
          {rule?.follow_shop ? (
            <>
              <b className="text-violet-700 dark:text-violet-300">{rule.follow_shop}</b> −1{" "}
              <button onClick={() => onSave({ product_id: own.product_id, follow_shop: "" }, "Auto harga kembali ikuti toko termurah")} className="ml-1 font-semibold text-slate-400 underline hover:text-violet-600">
                ganti ke toko termurah
              </button>
            </>
          ) : (
            <>
              <b>toko termurah</b> −1 <span className="text-slate-400">(pilih toko tertentu lewat &quot;ikuti toko ini&quot; di tabel)</span>
            </>
          )}
        </p>
      )}
      {on && paused && (
        <p className="mt-1.5 font-semibold text-amber-700 dark:text-amber-400">
          <i className="fa-solid fa-circle-pause mr-1"></i>
          Rem: ditahan sampai {jam(rule!.paused_until!)} (sudah {rule!.max_per_hour}× berubah dalam 1 jam).{" "}
          <button onClick={() => onSave({ product_id: own.product_id, resume: true }, "Rem dilepas")} className="underline">
            Lepas rem sekarang
          </button>
        </p>
      )}
      {on && (rule?.ignore_shops.length || 0) > 0 && (
        <p className="mt-1.5 text-slate-500">
          Tidak diikuti:{" "}
          {rule!.ignore_shops.map((sh) => (
            <button
              key={sh}
              onClick={() => onSave({ product_id: own.product_id, ignore_shops: rule!.ignore_shops.filter((x) => x !== sh) }, `${sh} diikuti lagi`)}
              className="mr-1 rounded-full bg-white px-2 py-0.5 font-semibold text-slate-600 ring-1 ring-slate-200 hover:text-rose-600 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700"
              title="Klik untuk ikuti lagi"
            >
              {sh} <i className="fa-solid fa-xmark ml-0.5"></i>
            </button>
          ))}
        </p>
      )}
      {showLog && (
        <ul className="mt-2 max-h-56 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
          {log.map((l) => {
            const a = AUTO_ACTION[l.action] || AUTO_ACTION.lanjut;
            return (
              <li key={l.id} className="flex items-start gap-2 py-1.5">
                <i className={`fa-solid ${a.icon} mt-0.5 ${a.cls}`}></i>
                <span className="flex-1">
                  {!l.live && <span className="mr-1 text-[10px] font-bold text-slate-500">SIM</span>}
                  {l.old_price != null && l.new_price != null ? (
                    <b className="tabular-nums">
                      {rp(Number(l.old_price))} → {rp(Number(l.new_price))}
                    </b>
                  ) : null}{" "}
                  <span className="text-slate-500">{l.note}</span>
                </span>
                <span className="whitespace-nowrap text-slate-400">{when(l.at, now)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
const g_mineLabel = (o: Own) => (o.name ? ` · ${String(o.name).split("|")[0].trim()}` : "");

// ── Kata cari satu dagangan kita (mode cari per item kita) ───────────────
type PriceJob = {
  id: number;
  product_id: number;
  old_price: number | null;
  new_price: number;
  status: "pending" | "running" | "done" | "failed" | "replaced";
  message: string | null;
  created_at: string;
  done_at: string | null;
};

function KeywordEdit({ own, onSaved }: { own: Own; onSaved: () => void }) {
  const toast = useToast();
  const auto = String(own.name || "").split("|")[0].trim();
  const [edit, setEdit] = useState(false);
  const [kw, setKw] = useState(own.search_keyword || "");
  const [busy, setBusy] = useState(false);
  const save = async (value: string) => {
    setBusy(true);
    try {
      const r = await fetch("/api/jual-item/market/keyword", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product_id: own.product_id, keyword: value }),
      }).then((x) => x.json());
      if (!r.success) throw new Error(r.message || "Kata cari belum tersimpan");
      toast.success("Kata cari disimpan — dipakai di pencarian berikutnya");
      setEdit(false);
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  if (!edit)
    return (
      <p className="text-[11px] text-slate-500 mt-0.5">
        <i className="fa-solid fa-magnifying-glass mr-1"></i>
        Dicari di Itemku dengan “{own.search_keyword || auto}”{own.search_keyword ? "" : " (nama produk)"}{" "}
        <button onClick={() => setEdit(true)} className="font-semibold text-violet-600 dark:text-violet-400 hover:underline">
          Ubah
        </button>
      </p>
    );
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
      <input
        autoFocus
        value={kw}
        onChange={(e) => setKw(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && save(kw)}
        placeholder={`${auto} (boleh beberapa, pisah koma)`}
        aria-label={`Kata cari untuk ${own.name}`}
        className="w-64 bg-slate-50 dark:bg-slate-950 rounded-lg px-2 py-1 border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-violet-500"
      />
      <button disabled={busy} onClick={() => save(kw)} className="px-2 py-1 rounded-lg bg-violet-600 text-white font-semibold disabled:opacity-40">
        Simpan
      </button>
      {own.search_keyword && (
        <button disabled={busy} onClick={() => save("")} className="font-semibold text-slate-500">
          Pakai nama produk
        </button>
      )}
      <button onClick={() => setEdit(false)} className="font-semibold text-slate-400">
        Batal
      </button>
    </div>
  );
}

// ── Pilih game (bisa dicari; game dengan dagangan Item kita di atas) ─────────
function GamePicker({ games, game, onPick }: { games: (MarketGame & { own_items?: number })[]; game: string; onPick: (g: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const cur = games.find((g) => g.game === game);
  const list = [...games]
    .sort((a, b) => (b.own_items || 0) - (a.own_items || 0) || a.sort - b.sort || a.name.localeCompare(b.name))
    .filter((g) => !q.trim() || g.name.toLowerCase().includes(q.trim().toLowerCase()));
  const dot = (g: MarketGame) =>
    !g.enabled ? "bg-slate-400" : g.status?.error ? "bg-rose-500" : g.status?.at ? "bg-emerald-500" : "bg-amber-400";
  return (
    <div className="relative" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
      <button
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="press flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 hover:border-violet-400 text-sm font-bold text-slate-800 dark:text-slate-100 min-w-[240px]"
      >
        <i className="fa-solid fa-gamepad text-violet-500"></i>
        {cur && <span className={`w-2 h-2 rounded-full ${dot(cur)}`} aria-hidden></span>}
        <span className="truncate">{cur?.name || "Pilih game"}</span>
        {cur?.own_items ? <span className="text-[11px] font-semibold text-slate-500">{cur.own_items} item kita</span> : null}
        <i className={`fa-solid fa-chevron-down ml-auto text-xs transition-transform ${open ? "rotate-180" : ""}`}></i>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} aria-hidden></div>
          <div className="absolute z-40 mt-2 w-[320px] max-w-[90vw] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl p-2">
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Cari game…"
              className="w-full bg-slate-50 dark:bg-slate-950 text-sm rounded-xl px-3 py-2 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-violet-500"
            />
            <ul role="listbox" className="mt-2 max-h-72 overflow-y-auto">
              {list.map((g) => (
                <li key={g.game}>
                  <button
                    role="option"
                    aria-selected={g.game === game}
                    onClick={() => {
                      onPick(g.game);
                      setOpen(false);
                      setQ("");
                    }}
                    className={`w-full text-left flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm ${
                      g.game === game ? "bg-violet-50 dark:bg-violet-500/10 text-violet-700 dark:text-violet-200 font-semibold" : "hover:bg-slate-100 dark:hover:bg-slate-800"
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full shrink-0 ${dot(g)}`} aria-hidden></span>
                    <span className="truncate flex-1">{g.name}</span>
                    <span className="text-[11px] text-slate-500 shrink-0">{g.own_items ? `${g.own_items} item kita` : "belum ada item kita"}</span>
                  </button>
                </li>
              ))}
              {list.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">Tidak ada game “{q}”. Tambahkan lewat Atur pasar.</li>}
            </ul>
          </div>
        </>
      )}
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
  cost: manualCost,
  restockCost,
  onSaved,
}: {
  game: string;
  itemKey: string;
  unit: string;
  ours: number | null;
  cheapest: number | null;
  cost: Cost | undefined;
  /** modal rata-rata dari halaman Restock (Rupiah per satuan kartu ini) — diutamakan dari modal manual */
  restockCost?: number | null;
  onSaved: (c: Cost | null) => void;
}) {
  const toast = useToast();
  const { rate } = useRate();
  const fromRestock = restockCost != null;
  const cost: Cost | undefined = fromRestock ? { item_key: itemKey, amount: restockCost!, currency: "IDR" } : manualCost;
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
          {fromRestock ? (
            <a href="/jual-item/restock" className="ml-auto font-semibold text-violet-600 dark:text-violet-400 hover:underline">
              rata-rata dari Restock
            </a>
          ) : (
            <>
              <button onClick={() => setEditing(true)} className="ml-auto font-semibold text-violet-600 dark:text-violet-400">
                Ubah
              </button>
              <button onClick={() => save(true)} disabled={saving} className="font-semibold text-slate-400 hover:text-rose-600">
                Hapus
              </button>
            </>
          )}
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
