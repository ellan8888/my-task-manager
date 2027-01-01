// app/jual-item/JualItemView.tsx — Jual Item (tokoku-bot): halaman Order & Bot (view="orders") dan Pengaturan (view="settings").
// Data dari bot di PC (sinkron tiap ±5 dtk). Aksi & pengaturan dijalankan bot ±10 dtk setelah disimpan.
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import AppShell from "@/app/components/AppShell";
import { useCurrentUser } from "@/app/hooks/useCurrentUser";
import { useToast } from "@/app/components/ToastProvider";
import { useConfirmAsync } from "@/app/components/ConfirmDialog";
import { SkeletonList } from "@/app/components/Skeleton";
import { EmptyState, FilterPill, PillTabs, SearchInput, StatCard } from "@/app/components/ui";
import AutoReplyCard, { initialAR, type ARConfig, type ARState } from "./AutoReplyCard";

type Ev = { t?: number; kind?: string; msg?: string };
type ItemOrder = {
  id: string;
  game: string | null;
  game_key: string | null;
  title: string | null;
  qty: number | null;
  items_text: string | null;
  status: string;
  problem: string | null;
  buyer: string | null;
  buyer_display: string | null;
  form_username: string | null;
  test: boolean;
  events: Ev[];
  created_at: string | null;
  updated_at: string | null;
  delivered_at: string | null;
};
type Level = { kind: string; id: string; name: string; n: number; low?: number | null; state: string };
type BotState = {
  version?: string;
  last_tick?: number;
  enabled?: boolean;
  apl?: { stock_account?: string; bot_at?: number | null; stock_at?: number | null; account_seen?: string; levels?: Level[] | null };
  chop?: {
    enabled?: boolean;
    stock_account?: string;
    bot_at?: number | null;
    stock_at?: number | null;
    account_seen?: string;
    choc?: number | null;
    pts?: number | null;
    fruits?: Record<string, number>;
    last_zone?: { zone?: number; name?: string; fruit: string } | null;
    error?: string;
  };
  cal?: {
    enabled?: boolean;
    stock_account?: string;
    bot_at?: number | null;
    stock_at?: number | null;
    yen?: number | null;
    area?: string;
    server_mode?: "own" | "friend" | "public";
    ps_host?: string;
    ps_code?: string;
    items?: { name: string; qty: number }[];
    items_at?: number | null;
    error?: string;
  };
  catalog?: { ok?: boolean; at?: number; new?: { name: string; at: number }[] };
  counts?: Record<string, number>;
  friends?: { error?: string; via?: string; count?: number; pending?: number; chop_count?: number; chop_pending?: number };
  rejoins?: { stock: string; why: string; ok: boolean; msg: string; t: number }[];
  auto_reply?: ARState;
  executor?: { name?: string; workspace?: string; auto?: boolean; installed?: string[]; error?: string };
  kicks?: { t: number; name: string; display?: string; why?: string; stock?: string; unblocked?: boolean }[];
};
type Command = { id: number; order_id: string; action: string; status: string; result: string | null; created_at: string };
type OtherGame = { name: string; stock: string; restock?: string; ps_link: string };
type Config = {
  enabled?: boolean;
  stock_accounts?: string[];
  restock_accounts?: string[];
  friend_whitelist?: string[];
  ps_link?: string;
  chop?: {
    enabled?: boolean;
    stock_account?: string;
    ps_link?: string;
    restock_accounts?: string[];
    fruit_rules?: { match: string; fruit: string }[];
  };
  calamity?: {
    enabled?: boolean;
    stock_account?: string;
    restock_accounts?: string[];
    slot?: number;
    own_private?: boolean;
    server_mode?: "friend" | "public";
    ps_host?: string;
  };
  other_games?: OtherGame[];
  say_added?: boolean;
  delivered_wait_min?: number;
  auto_accept_friend?: boolean;
  auto_unfriend?: boolean;
  unfriend_after_min?: number;
  auto_rejoin?: boolean;
  first_msg_delay_sec?: number;
  proof_photo?: boolean;
  executor?: string;
  auto_kick?: boolean;
  kick_requests?: number;
  kick_stay_min?: number;
  kick_safe?: string[];
  resend_instructions?: boolean;
  resend_first_min?: number;
  low_stock?: number;
  messages?: Record<string, string>;
  [k: string]: unknown;
};
type Data = {
  orders: ItemOrder[];
  state: BotState | null;
  state_at: string | null;
  settings: { config: Config; version: number; updated_by: string | null; updated_at: string } | null;
  commands: Command[];
  delivered_24h: number;
};

const STATUS: Record<string, { label: string; cls: string; icon: string }> = {
  new: { label: "Baru", cls: "bg-sky-100 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300 border-sky-200 dark:border-sky-500/20", icon: "fa-circle-plus" },
  need_username: { label: "Menunggu username", cls: "bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300 border-amber-200 dark:border-amber-500/20", icon: "fa-user-pen" },
  queued: { label: "Antre trade", cls: "bg-violet-100 text-violet-700 dark:bg-violet-500/10 dark:text-violet-300 border-violet-200 dark:border-violet-500/20", icon: "fa-right-left" },
  waiting_stock: { label: "Menunggu stok", cls: "bg-orange-100 text-orange-700 dark:bg-orange-500/10 dark:text-orange-300 border-orange-200 dark:border-orange-500/20", icon: "fa-box-open" },
  problem: { label: "Perlu dicek", cls: "bg-rose-100 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300 border-rose-200 dark:border-rose-500/20", icon: "fa-triangle-exclamation" },
  unmapped: { label: "Produk belum dikenali", cls: "bg-rose-100 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300 border-rose-200 dark:border-rose-500/20", icon: "fa-circle-question" },
  manual: { label: "Kirim manual", cls: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-200 dark:border-slate-700", icon: "fa-hand" },
  delivered: { label: "Terkirim", cls: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/20", icon: "fa-circle-check" },
  closed: { label: "Ditutup", cls: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 border-slate-200 dark:border-slate-700", icon: "fa-circle-xmark" },
  released: { label: "Dilepas ke tokoku-bot", cls: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 border-slate-200 dark:border-slate-700", icon: "fa-share" },
};
const ACTION_LABEL: Record<string, string> = {
  deliver: "Tandai Sudah Dikirim",
  requeue: "Antre ulang",
  set_username: "Ganti username",
  reprocess: "Kenali ulang produk",
  close: "Tutup order",
};
const MESSAGE_LABEL: Record<string, string> = {
  instructions: "Instruksi ambil item",
  join_ps: "Langkah masuk lewat link private server",
  join_profile: "Langkah masuk lewat profil akun stok",
  ask_username: "Minta username (tidak ditemukan)",
  username_changed: "Username diganti",
  added: "Pesanan tambahan (trade yang sama)",
  delivered: "Item terkirim",
  stock_wait: "Stok sedang diisi",
  stock_ready: "Stok sudah tersedia",
  trade_blocked: "Trade ditolak Roblox",
};

const ago = (sec: number | null | undefined, now: number) => {
  if (!sec) return "belum ada";
  const d = Math.max(0, now - sec);
  if (d < 60) return `${Math.round(d)} dtk lalu`;
  if (d < 3600) return `${Math.round(d / 60)} mnt lalu`;
  if (d < 86400) return `${Math.round(d / 3600)} jam lalu`;
  return `${Math.round(d / 86400)} hari lalu`;
};
const isoSec = (s?: string | null) => (s ? Date.parse(s) / 1000 : null);
const fmtTime = (s?: string | null) =>
  s ? new Date(s).toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "-";
const listText = (v?: string[]) => (v || []).join("\n");
const textList = (s: string) => s.split(/[\n,]/).map((x) => x.trim().replace(/^@/, "")).filter(Boolean);

type Tab = "active" | "history" | "stock" | "settings";

export default function JualItemView({ view = "orders" }: { view?: "orders" | "settings" }) {
  const { user: currentUser } = useCurrentUser();
  const toast = useToast();
  const { confirm, confirmDialog } = useConfirmAsync();
  const [tab, setTab] = useState<Tab>(view === "settings" ? "settings" : "active");
  const [data, setData] = useState<Data | null>(null);
  const [history, setHistory] = useState<ItemOrder[] | null>(null);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(0); // detik; diperbarui tiap data dimuat

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/jual-item?view=active", { cache: "no-store" });
      const j = await r.json();
      if (j.success) {
        setData(j);
        setNow(Date.now() / 1000);
      }
      else toast.error(j.message || "Gagal memuat");
    } catch {
      /* jaringan putus sebentar — coba lagi di putaran berikutnya */
    } finally {
      setLoading(false);
    }
  }, [toast]);

  const loadHistory = useCallback(async (term: string) => {
    const r = await fetch(`/api/jual-item?view=history&limit=150&q=${encodeURIComponent(term)}`, { cache: "no-store" });
    const j = await r.json();
    if (j.success) setHistory(j.orders);
  }, []);

  useEffect(() => {
    // dibuka dari notifikasi (…?tab=…); tab Pasar lama sekarang halaman sendiri
    const want = new URLSearchParams(window.location.search).get("tab");
    if (want === "pasar") {
      window.location.replace("/jual-item/pasar");
      return;
    }
    if (want === "settings" && view !== "settings") {
      window.location.replace("/jual-item/pengaturan");     // Pengaturan sekarang halaman sendiri (menu samping)
      return;
    }
    const t0 = setTimeout(() => {
      if (view !== "settings" && (want === "stock" || want === "history")) setTab(want);
    }, 0);
    return () => clearTimeout(t0);
  },[view]);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(load, 5000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [load]);

  useEffect(() => {
    if (tab !== "history") return;
    const t = setTimeout(() => loadHistory(q), 300);
    return () => clearTimeout(t);
  }, [tab, q, loadHistory]);

  const st = data?.state || null;
  const stateAge = data?.state_at ? now - (isoSec(data.state_at) || 0) : Infinity;
  const online = stateAge < 120;
  const openCmd = useMemo(() => {
    const m = new Map<string, Command>();
    (data?.commands || []).forEach((c) => {
      if ((c.status === "pending" || c.status === "sent") && !m.has(c.order_id)) m.set(c.order_id, c);
    });
    return m;
  }, [data]);

  const sendCommand = async (o: ItemOrder, action: string, payload?: Record<string, string>) => {
    if (action === "deliver") {
      const ok = await confirm({
        title: "Tandai Sudah Dikirim?",
        message: `Order ${o.id} (${o.items_text || o.title}) akan ditandai Sudah Dikirim di Itemku tanpa trade dari bot. Pakai ini hanya kalau item sudah kamu kirim sendiri.`,
        variant: "warning",
        confirmText: "Ya, tandai",
      });
      if (!ok) return;
    }
    if (action === "close") {
      const ok = await confirm({
        title: "Tutup order ini?",
        message: `Order ${o.id} dikeluarkan dari antrean bot. Status di Itemku tidak diubah.`,
        variant: "danger",
        confirmText: "Ya, tutup",
      });
      if (!ok) return;
    }
    const r = await fetch("/api/jual-item", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "command", order_id: o.id, action, payload }),
    });
    const j = await r.json();
    if (j.success) {
      toast.success(`${ACTION_LABEL[action]} dikirim ke bot`);
      load();
    } else toast.error(j.message || "Gagal");
  };

  const active = data?.orders || [];
  const needAttention = active.filter((o) => ["problem", "unmapped", "waiting_stock"].includes(o.status)).length;

  return (
    <>
      <AppShell
        active={view === "settings" ? "jual-settings" : "jual"}
        title={view === "settings" ? "Pengaturan Jual Item" : "Jual Item"}
        subtitle={
          view === "settings"
            ? "Akun stok, pesan ke pembeli, balasan otomatis, dan bot trade per game"
            : "Pengiriman item otomatis lewat trade — Anime Pixel Legends, Chop a Tree & CALAMITY"
        }
        currentUser={currentUser}
        refreshKey={active.length}
        headerActions={
        <div
          className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border shrink-0 ${
            online
              ? "bg-emerald-100 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/20 text-emerald-700 dark:text-emerald-300"
              : "bg-rose-100 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/20 text-rose-700 dark:text-rose-300"
          }`}
          title={data?.state_at ? `laporan terakhir ${fmtTime(data.state_at)}` : "belum ada laporan"}
        >
          <span className={`w-2 h-2 rounded-full ${online ? "bg-emerald-500 animate-pulse" : "bg-rose-500"}`}></span>
          <span className="hidden sm:inline text-xs font-bold whitespace-nowrap">{online ? "Bot online" : "Bot tidak melapor"}</span>
        </div>
        }
      >
      <div className="space-y-6">
        {view !== "settings" && (<>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard label="Order aktif" value={active.length} icon="fa-list-check" color="violet" footerIcon="fa-right-left" footerText={`${active.filter((o) => o.status === "queued").length} antre trade`} />
          <StatCard label="Perlu dicek" value={needAttention} icon="fa-triangle-exclamation" color={needAttention ? "rose" : "emerald"} footerIcon="fa-circle-info" footerText="masalah, stok, produk baru" />
          <StatCard label="Terkirim 24 jam" value={data?.delivered_24h ?? 0} icon="fa-circle-check" color="emerald" footerIcon="fa-clock" footerText="otomatis lewat trade" />
          <StatCard
            label="Pertemanan"
            value={st?.friends?.error ? "Gangguan" : st?.friends?.count ?? 0}
            compact={!!st?.friends?.error}
            icon="fa-user-group"
            color={st?.friends?.error ? "amber" : "indigo"}
            footerIcon={st?.friends?.error ? "fa-plug-circle-exclamation" : "fa-user-check"}
            footerText={
              st?.friends?.error
                ? st.friends.error.slice(0, 60)
                : st?.friends?.chop_count != null
                  ? `teman APL ${st.friends.count ?? "-"} · Chop ${st.friends.chop_count}`
                  : "pembeli diterima lewat RoALT"
            }
          />
        </div>

        <BotStrip st={st} now={now} />

        <div className="flex flex-col md:flex-row md:items-center gap-3">
          <PillTabs className="flex flex-wrap gap-1 bg-slate-100 dark:bg-slate-900 p-1 rounded-2xl border border-slate-200 dark:border-slate-800 w-fit">
            <FilterPill active={tab === "active"} onClick={() => setTab("active")}>
              <i className="fa-solid fa-bolt"></i> Aktif {active.length ? `(${active.length})` : ""}
            </FilterPill>
            <FilterPill active={tab === "history"} onClick={() => setTab("history")}>
              <i className="fa-solid fa-clock-rotate-left"></i> Riwayat
            </FilterPill>
            <FilterPill active={tab === "stock"} onClick={() => setTab("stock")}>
              <i className="fa-solid fa-boxes-stacked"></i> Stok
            </FilterPill>
          </PillTabs>
          {tab === "history" && <SearchInput value={q} onChange={setQ} placeholder="Cari order, produk, username..." />}
        </div>

        {tab === "active" &&
          (loading && !data ? (
            <SkeletonList count={4} />
          ) : active.length === 0 ? (
            <EmptyState icon="fa-solid fa-inbox" title="Tidak ada order item yang sedang berjalan" desc="Order item baru muncul di sini otomatis begitu masuk di Itemku." />
          ) : (
            <div className="space-y-3">
              {active.map((o) => (
                <OrderCard key={o.id} o={o} cmd={openCmd.get(o.id)} onAction={sendCommand} />
              ))}
            </div>
          ))}

        {tab === "history" &&
          (history === null ? (
            <SkeletonList count={4} />
          ) : history.length === 0 ? (
            <EmptyState icon="fa-solid fa-magnifying-glass" title="Tidak ada order" desc="Coba kata kunci lain." />
          ) : (
            <div className="space-y-3">
              {history.map((o) => (
                <OrderCard key={o.id} o={o} cmd={openCmd.get(o.id)} onAction={sendCommand} />
              ))}
            </div>
          ))}

        {tab === "stock" && <StockView st={st} now={now} />}
        </>)}


        {view === "settings" &&
          (data?.settings ? (
            <SettingsForm key={data.settings.version} settings={data.settings} botState={data.state} onSaved={load} />
          ) : (
            <EmptyState icon="fa-solid fa-plug" title="Pengaturan belum ada" desc="Pengaturan muncul setelah bot jual item melapor pertama kali." color="amber" />
          ))}

        {data?.commands?.length ? <CommandLog cmds={data.commands} /> : null}
      </div>
      </AppShell>
      {confirmDialog}
    </>
  );
}

function Dot({ ok, warn }: { ok: boolean; warn?: boolean }) {
  return <span className={`inline-block w-2 h-2 rounded-full ${ok ? "bg-emerald-500" : warn ? "bg-amber-500" : "bg-rose-500"}`}></span>;
}

function BotStrip({ st, now }: { st: BotState | null; now: number }) {
  if (!st) return null;
  // bot trade dianggap hidup kalau catatannya ATAU isi tas (ditulis tiap ±10 dtk) masih baru
  const aplSeen = Math.max(st.apl?.bot_at || 0, st.apl?.stock_at || 0);
  const chopSeen = Math.max(st.chop?.bot_at || 0, st.chop?.stock_at || 0);
  const aplAlive = !!aplSeen && now - aplSeen < 90;
  const chopAlive = !!chopSeen && now - chopSeen < 90;
  const calSeen = Math.max(st.cal?.bot_at || 0, st.cal?.stock_at || 0);
  const calAlive = !!calSeen && now - calSeen < 90;
  const tickOk = !!st.last_tick && now - st.last_tick < 120;
  const item = (label: string, ok: boolean, text: string, icon: string, warn = false) => (
    <div className="flex items-center gap-3 min-w-0">
      <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 text-slate-500 dark:text-slate-400">
        <i className={`fa-solid ${icon}`}></i>
      </div>
      <div className="min-w-0">
        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold flex items-center gap-1.5">
          <Dot ok={ok} warn={warn} /> {label}
        </p>
        <p className="text-sm font-semibold text-slate-800 dark:text-slate-200 truncate">{text}</p>
      </div>
    </div>
  );
  return (
    <div className="bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
      {item("Mesin jual item", tickOk, tickOk ? `jalan — ${ago(st.last_tick, now)}` : st.last_tick ? `berhenti ${ago(st.last_tick, now)}` : "belum jalan", "fa-gears")}
      {item(
        `Bot trade APL · ${st.apl?.stock_account || "-"}`,
        aplAlive,
        aplAlive ? "aktif di game" : `tidak aktif (${ago(aplSeen || null, now)})`,
        "fa-dragon",
        !aplAlive,
      )}
      {st.chop?.enabled
        ? item(
            `Bot trade Chop · ${st.chop?.stock_account || "-"}`,
            chopAlive,
            chopAlive ? "aktif di game" : `tidak aktif (${ago(chopSeen || null, now)})`,
            "fa-tree",
            !chopAlive,
          )
        : item("Chop a Tree", false, "nonaktif", "fa-tree", true)}
      {st.cal?.enabled
        ? item(
            `Bot trade CALAMITY · ${st.cal?.stock_account || "-"}`,
            calAlive,
            calAlive
              ? `aktif${st.cal?.area ? ` · ${st.cal.area}` : ""}${st.cal?.ps_code ? ` · server ${st.cal.ps_code}` : ""}`
              : `tidak aktif (${ago(calSeen || null, now)})`,
            "fa-yen-sign",
            !calAlive,
          )
        : null}
      {st.rejoins?.length ? (
        <p className="sm:col-span-3 text-xs text-slate-500 flex items-center gap-1.5">
          <i className="fa-solid fa-rotate text-violet-500"></i>
          Rejoin otomatis terakhir: <b className="text-slate-700 dark:text-slate-300">{st.rejoins[0].stock}</b> {ago(st.rejoins[0].t, now)} —{" "}
          {st.rejoins[0].why}
          {st.rejoins[0].ok ? "" : ` (gagal: ${st.rejoins[0].msg})`}
        </p>
      ) : null}
    </div>
  );
}

function OrderCard({
  o,
  cmd,
  onAction,
}: {
  o: ItemOrder;
  cmd?: Command;
  onAction: (o: ItemOrder, action: string, payload?: Record<string, string>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [un, setUn] = useState("");
  const [editUn, setEditUn] = useState(false);
  const s = STATUS[o.status] || { label: o.status, cls: STATUS.manual.cls, icon: "fa-circle" };
  const live = !["delivered", "closed", "released"].includes(o.status);
  const btn =
    "press px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition disabled:opacity-50 disabled:cursor-not-allowed";
  const busy = !!cmd;
  return (
    <div className="bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 md:p-5">
      <div className="flex flex-col lg:flex-row lg:items-start gap-4">
        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`text-[11px] font-bold px-2 py-1 rounded-md border flex items-center gap-1.5 ${s.cls}`}>
              <i className={`fa-solid ${s.icon} text-[10px]`}></i>
              {s.label}
            </span>
            <span className="text-[11px] font-bold px-2 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 flex items-center gap-1.5">
              <i className={`fa-solid ${o.game_key === "chop" ? "fa-tree" : o.game_key === "apl" ? "fa-dragon" : "fa-gamepad"} text-[10px]`}></i>
              {o.game || "-"}
            </span>
            {o.test && <span className="text-[11px] font-bold px-2 py-1 rounded-md bg-sky-100 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300">Uji</span>}
            <span className="text-xs text-slate-500 font-mono">{o.id}</span>
          </div>
          <h3 className="font-extrabold text-base md:text-lg text-slate-900 dark:text-white">{o.items_text || o.title}</h3>
          {o.items_text && o.title && o.items_text !== o.title && <p className="text-xs text-slate-500 truncate">Produk: {o.title}</p>}
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-700 dark:text-slate-300">
            <span className="flex items-center gap-1.5">
              <i className="fa-solid fa-user text-slate-400 text-xs"></i>
              {live && o.status !== "need_username" && (
                <button
                  onClick={() => {
                    setEditUn(!editUn);
                    setUn(o.buyer || "");
                  }}
                  disabled={busy}
                  className="order-last text-slate-400 hover:text-violet-500 disabled:opacity-50"
                  title="Ganti username Roblox"
                  aria-label="Ganti username Roblox"
                >
                  <i className="fa-solid fa-pen text-[11px]"></i>
                </button>
              )}
              {o.buyer ? (
                <>
                  <span className="font-mono">@{o.buyer}</span>
                  {o.buyer_display && o.buyer_display.toLowerCase() !== o.buyer.toLowerCase() && <span className="text-slate-500">({o.buyer_display})</span>}
                </>
              ) : (
                <span className="text-slate-500">form: {o.form_username || "-"}</span>
              )}
            </span>
            <span className="flex items-center gap-1.5 text-slate-500">
              <i className="fa-solid fa-clock text-xs"></i>
              masuk {fmtTime(o.created_at)}
            </span>
            {o.delivered_at && (
              <span className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                <i className="fa-solid fa-circle-check text-xs"></i>
                terkirim {fmtTime(o.delivered_at)}
              </span>
            )}
          </div>
          {o.problem && (
            <p className="text-sm text-rose-600 dark:text-rose-400 flex items-start gap-1.5">
              <i className="fa-solid fa-circle-exclamation text-xs mt-1"></i>
              {o.problem}
            </p>
          )}
          {cmd && (
            <p className="text-xs text-violet-600 dark:text-violet-400 flex items-center gap-1.5">
              <i className="fa-solid fa-spinner fa-spin"></i>
              {ACTION_LABEL[cmd.action] || cmd.action} — menunggu bot
            </p>
          )}
        </div>

        {live && (
          <div className="flex flex-wrap lg:flex-col lg:items-stretch gap-2 lg:w-56 shrink-0">
            {(o.status === "need_username" || editUn) && (
              <div className="flex gap-1.5 w-full">
                <input
                  value={un}
                  onChange={(e) => setUn(e.target.value)}
                  placeholder="@username Roblox"
                  className="flex-1 min-w-0 bg-slate-50 dark:bg-slate-950 text-xs rounded-xl px-3 py-2 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-violet-500"
                />
                <button
                  disabled={busy || !un.trim()}
                  onClick={() => {
                    onAction(o, "set_username", { username: un.trim() });
                    setEditUn(false);
                  }}
                  className={`${btn} bg-violet-600 text-white border-violet-600 hover:bg-violet-500`}
                  title="Ganti username"
                >
                  <i className="fa-solid fa-check"></i>
                </button>
              </div>
            )}
            {["problem", "waiting_stock"].includes(o.status) && (
              <button disabled={busy} onClick={() => onAction(o, "requeue")} className={`${btn} bg-violet-600 text-white border-violet-600 hover:bg-violet-500`}>
                <i className="fa-solid fa-rotate-right"></i> Antre ulang
              </button>
            )}
            {o.status === "unmapped" && (
              <button disabled={busy} onClick={() => onAction(o, "reprocess")} className={`${btn} bg-violet-600 text-white border-violet-600 hover:bg-violet-500`}>
                <i className="fa-solid fa-magnifying-glass"></i> Kenali ulang
              </button>
            )}
            <button
              disabled={busy}
              onClick={() => onAction(o, "deliver")}
              className={`${btn} bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30 hover:bg-emerald-50 dark:hover:bg-emerald-500/10`}
            >
              <i className="fa-solid fa-truck-fast"></i> Sudah Dikirim
            </button>
            <button
              disabled={busy}
              onClick={() => onAction(o, "close")}
              className={`${btn} bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800`}
            >
              <i className="fa-solid fa-xmark"></i> Tutup
            </button>
          </div>
        )}
      </div>

      {o.events?.length ? (
        <div className="mt-3">
          <button onClick={() => setOpen(!open)} className="text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 flex items-center gap-1.5">
            <i className={`fa-solid fa-chevron-${open ? "up" : "down"} text-[10px]`}></i>
            Riwayat ({o.events.length})
          </button>
          {open && (
            <ul className="mt-2 space-y-1 border-l-2 border-slate-200 dark:border-slate-800 pl-3">
              {o.events.map((e, i) => (
                <li key={i} className="text-xs text-slate-600 dark:text-slate-400">
                  <span className="text-slate-400 mr-2">{e.t ? new Date(e.t * 1000).toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : ""}</span>
                  {e.msg}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}

function StockView({ st, now }: { st: BotState | null; now: number }) {
  if (!st) return <EmptyState icon="fa-solid fa-plug" title="Belum ada laporan stok" desc="Stok muncul setelah bot trade aktif di akun stok." color="amber" />;
  const levels = st.apl?.levels || [];
  const stateCls = (s: string) =>
    s === "empty" ? "text-rose-600 dark:text-rose-400" : s === "low" ? "text-amber-600 dark:text-amber-400" : "text-slate-800 dark:text-slate-200";
  const fruits = Object.entries(st.chop?.fruits || {}).sort((a, b) => b[1] - a[1]);
  const card = "bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 md:p-5";
  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
      <div className={card}>
        <h3 className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
          <i className="fa-solid fa-dragon text-violet-500"></i> Anime Pixel Legends · {st.apl?.stock_account || "-"}
        </h3>
        <p className="text-xs text-slate-500 mt-1">Isi tas dibaca bot trade {ago(st.apl?.stock_at, now)}</p>
        {levels.length === 0 ? (
          <p className="text-sm text-slate-500 mt-4">Belum terbaca — masuk ke game dengan akun stok (executor aktif).</p>
        ) : (
          <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
            {levels.map((l) => (
              <div key={`${l.kind}:${l.id}`} className="flex items-center justify-between py-2 text-sm">
                <span className="text-slate-700 dark:text-slate-300 truncate">{l.name}</span>
                <span className={`font-bold tabular-nums ${stateCls(l.state)}`}>
                  {l.n}
                  {l.state === "empty" ? " · habis" : l.state === "low" ? " · menipis" : ""}
                </span>
              </div>
            ))}
          </div>
        )}
        {st.catalog?.new?.length ? (
          <p className="text-xs text-slate-500 mt-3">
            Item baru dari update game: {st.catalog.new.slice(0, 8).map((x) => x.name).join(", ")}
          </p>
        ) : null}
      </div>
      <div className={card}>
        <h3 className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
          <i className="fa-solid fa-tree text-emerald-500"></i> Chop a Tree · {st.chop?.stock_account || "-"}
        </h3>
        {!st.chop?.enabled ? (
          <p className="text-sm text-slate-500 mt-4">Chop a Tree nonaktif — nyalakan di Pengaturan.</p>
        ) : (
          <>
            <p className="text-xs text-slate-500 mt-1">Isi tas dibaca bot trade {ago(st.chop?.stock_at, now)}</p>
            {st.chop?.last_zone && (
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-2 flex items-center gap-1.5">
                <i className="fa-solid fa-flag-checkered text-emerald-500"></i>
                Zona terakhir: {st.chop.last_zone.zone} {st.chop.last_zone.name} — buah <b>{st.chop.last_zone.fruit}</b>
              </p>
            )}
            <div className="grid grid-cols-2 gap-3 mt-3">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-[11px] font-semibold text-slate-500">Chocolate</p>
                <p className="text-xl font-black tabular-nums">{st.chop?.choc != null ? st.chop.choc.toLocaleString("id-ID") : "-"}</p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-[11px] font-semibold text-slate-500">P Coin</p>
                <p className="text-xl font-black tabular-nums">{st.chop?.pts != null ? st.chop.pts.toLocaleString("id-ID") : "-"}</p>
              </div>
            </div>
            <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
              {fruits.length === 0 ? (
                <p className="text-sm text-slate-500 py-2">Tidak ada buah yang bisa di-trade.</p>
              ) : (
                fruits.map(([name, n]) => (
                  <div key={name} className="flex items-center justify-between py-2 text-sm">
                    <span className="text-slate-700 dark:text-slate-300 truncate">{name}</span>
                    <span className="font-bold tabular-nums">{n}</span>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </div>
      {st.cal?.enabled ? (
        <div className={card}>
          <h3 className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <i className="fa-solid fa-yen-sign text-rose-500"></i> CALAMITY · {st.cal?.stock_account || "-"}
          </h3>
          <p className="text-xs text-slate-500 mt-1">Saldo dibaca bot trade {ago(st.cal?.stock_at, now)}</p>
          <div className="grid grid-cols-2 gap-3 mt-3">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
              <p className="text-[11px] font-semibold text-slate-500">Yen</p>
              <p className="text-xl font-black tabular-nums">{st.cal?.yen != null ? st.cal.yen.toLocaleString("id-ID") : "-"}</p>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
              <p className="text-[11px] font-semibold text-slate-500">Server</p>
              <p className="text-sm font-bold mt-1">
                {st.cal?.server_mode === "own" ? "Private sendiri" : st.cal?.server_mode === "friend" ? `Ikut ${st.cal?.ps_host || "-"}` : "Publik"}
              </p>
              <p className="text-[11px] text-slate-500">{st.cal?.ps_code ? `kode ${st.cal.ps_code}` : "kode belum ada"}{st.cal?.area ? ` · ${st.cal.area}` : ""}</p>
            </div>
            {(st.cal?.items || []).map((it) => (
              <div key={it.name} className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-[11px] font-semibold text-slate-500">{it.name}</p>
                <p className="text-xl font-black tabular-nums">{it.qty.toLocaleString("id-ID")}</p>
                <p className="text-[11px] text-slate-500">dibaca saat trade {ago(st.cal?.items_at, now)}</p>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Toggle({ on, set, text, hint }: { on: boolean; set: (v: boolean) => void; text: string; hint?: string }) {
  return (
    <label className="flex items-start gap-3 cursor-pointer">
      <button
        type="button"
        onClick={() => set(!on)}
        className={`mt-0.5 w-10 h-6 rounded-full relative transition shrink-0 ${on ? "bg-violet-600" : "bg-slate-300 dark:bg-slate-700"}`}
        aria-pressed={on}
      >
        <span className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all ${on ? "left-5" : "left-1"}`}></span>
      </button>
      <span>
        <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">{text}</span>
        {hint && <span className="block text-xs text-slate-500">{hint}</span>}
      </span>
    </label>
  );
}

function SettingsForm({ settings, botState, onSaved }: { settings: NonNullable<Data["settings"]>; botState: BotState | null; onSaved: () => void }) {
  const toast = useToast();
  const c = settings.config || {};
  const [enabled, setEnabled] = useState(c.enabled !== false);
  const [stock, setStock] = useState(listText(c.stock_accounts));
  const [restock, setRestock] = useState(listText(c.restock_accounts));
  const [whitelist, setWhitelist] = useState(listText(c.friend_whitelist));
  const [ps, setPs] = useState(c.ps_link || "");
  const [chopOn, setChopOn] = useState(!!c.chop?.enabled);
  const [chopStock, setChopStock] = useState(c.chop?.stock_account || "");
  const [chopPs, setChopPs] = useState(c.chop?.ps_link || "");
  const [chopRestock, setChopRestock] = useState(listText(c.chop?.restock_accounts));
  const [chopRules, setChopRules] = useState((c.chop?.fruit_rules || []).map((r) => `${r.match} = ${r.fruit}`).join("\n"));
  const [calOn, setCalOn] = useState(!!c.calamity?.enabled);
  const [calStock, setCalStock] = useState(c.calamity?.stock_account || "");
  const [calRestock, setCalRestock] = useState(listText(c.calamity?.restock_accounts));
  const [calSlot, setCalSlot] = useState(String(c.calamity?.slot ?? 1));
  const [calOwn, setCalOwn] = useState(!!c.calamity?.own_private);
  const [calMode, setCalMode] = useState<"friend" | "public">(c.calamity?.server_mode === "public" ? "public" : "friend");
  const [calHost, setCalHost] = useState(c.calamity?.ps_host || "");
  const [others, setOthers] = useState<OtherGame[]>(c.other_games || []);
  const [sayAdded, setSayAdded] = useState(c.say_added !== false);
  const [waitMin, setWaitMin] = useState(String(c.delivered_wait_min ?? 5));
  const [accept, setAccept] = useState(c.auto_accept_friend !== false);
  const [unfriend, setUnfriend] = useState(c.auto_unfriend !== false);
  const [unfriendMin, setUnfriendMin] = useState(String(c.unfriend_after_min ?? 0));
  const [low, setLow] = useState(String(c.low_stock ?? 2));
  const [rejoin, setRejoin] = useState(c.auto_rejoin !== false);
  const [firstDelay, setFirstDelay] = useState(String(c.first_msg_delay_sec ?? 0));
  const [executor, setExecutor] = useState<string>(typeof c.executor === "string" ? c.executor : "");
  const [autoKick, setAutoKick] = useState(c.auto_kick === true);
  const [resend, setResend] = useState(c.resend_instructions === true);
  const [resendMin, setResendMin] = useState(String(c.resend_first_min ?? 10));
  const [kickReq, setKickReq] = useState(String(c.kick_requests ?? 3));
  const [kickStay, setKickStay] = useState(String(c.kick_stay_min ?? 10));
  const [kickSafe, setKickSafe] = useState((c.kick_safe || []).join("\n"));
  const [photo, setPhoto] = useState(c.proof_photo !== false);
  const [msgs, setMsgs] = useState<Record<string, string>>(c.messages || {});
  const [ar, setAr] = useState<ARConfig>(() => initialAR(c.auto_reply, botState?.auto_reply));
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const config = {
        enabled,
        stock_accounts: textList(stock),
        restock_accounts: textList(restock),
        friend_whitelist: textList(whitelist),
        ps_link: ps.trim(),
        chop: {
          enabled: chopOn,
          stock_account: chopStock.trim().replace(/^@/, ""),
          ps_link: chopPs.trim(),
          restock_accounts: textList(chopRestock),
          fruit_rules: chopRules
            .split("\n")
            .map((l) => {
              const i = l.lastIndexOf("=");
              return i > 0 ? { match: l.slice(0, i).trim(), fruit: l.slice(i + 1).trim() } : null;
            })
            .filter((r): r is { match: string; fruit: string } => !!r && !!r.match && !!r.fruit),
        },
        calamity: {
          enabled: calOn,
          stock_account: calStock.trim().replace(/^@/, ""),
          restock_accounts: textList(calRestock),
          slot: Math.min(4, Math.max(1, parseInt(calSlot) || 1)),
          own_private: calOwn,
          server_mode: calMode,
          ps_host: calHost.trim().replace(/^@/, ""),
        },
        other_games: others.filter((g) => g.name.trim()),
        say_added: sayAdded,
        delivered_wait_min: Math.max(0, parseInt(waitMin) || 0),
        auto_accept_friend: accept,
        auto_unfriend: unfriend,
        unfriend_after_min: Math.max(0, parseInt(unfriendMin) || 0),
        low_stock: Math.max(0, parseInt(low) || 0),
        auto_rejoin: rejoin,
        proof_photo: photo,
        first_msg_delay_sec: Math.min(3600, Math.max(0, parseInt(firstDelay) || 0)),
        executor,
        auto_kick: autoKick,
        resend_instructions: resend,
        resend_first_min: Math.max(1, parseInt(resendMin) || 10),
        kick_requests: Math.max(0, parseInt(kickReq) || 0),
        kick_stay_min: Math.max(0, parseInt(kickStay) || 0),
        kick_safe: kickSafe.split(/\n|,/).map((x) => x.trim().replace(/^@/, "")).filter(Boolean),
        messages: msgs,
        auto_reply: { ...ar, rules: ar.rules.filter((x) => x.match.trim() && x.reply.trim()) },
      };
      const r = await fetch("/api/jual-item", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "settings", config }),
      });
      const j = await r.json();
      if (j.success) {
        toast.success("Pengaturan disimpan — bot menerapkannya dalam ±10 detik");
        onSaved();
      } else toast.error(j.message || "Gagal menyimpan");
    } finally {
      setSaving(false);
    }
  };

  const card = "bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 md:p-5 space-y-4";
  const input =
    "w-full bg-slate-50 dark:bg-slate-950 text-sm rounded-xl px-3 py-2 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-violet-500";
  const label = "text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1 block";

  return (
    <div className="space-y-4">
      <div className={card}>
        <h3 className="font-bold flex items-center gap-2"><i className="fa-solid fa-power-off text-violet-500"></i> Umum</h3>
        <Toggle on={enabled} set={setEnabled} text="Proses order item otomatis" hint="Mati = order item baru tidak diambil bot (diproses manual di Itemku)." />
        <Toggle on={sayAdded} set={setSayAdded} text="Kabari pesanan tambahan" hint="Order ke-2 dst. dari pembeli yang sama dikirim dalam satu trade, pembeli diberi tahu sekali." />
        <Toggle
          on={photo}
          set={setPhoto}
          text="Foto bukti trade (Chop a Tree)"
          hint="Jendela akun stok dipotret saat hitung mundur, fotonya dikirim ke pembeli setelah pesan item terkirim. Disimpan 7 hari."
        />
        <div>
          <span className={label}>Executor akun stok</span>
          <select className={input} value={executor} onChange={(e) => setExecutor(e.target.value)}>
            <option value="">Otomatis (executor yang terakhir dipakai)</option>
            {Array.from(new Set([...(botState?.executor?.installed || []), "Potassium", "Madium"])).map((n) => (
              <option key={n} value={n}>
                {n}
                {botState?.executor?.installed && !botState.executor.installed.includes(n) ? " (tidak terpasang)" : ""}
              </option>
            ))}
          </select>
          <span className="text-[11px] text-slate-500">
            {botState?.executor?.name
              ? `Sekarang: ${botState.executor.name}${botState.executor.auto ? " (otomatis)" : ""} — ${botState.executor.workspace}. `
              : ""}
            Ganti → script trade & autoexec dipasang di executor itu. Nyalakan Auto Execute di executor-nya, lalu jalankan ulang akun stok.
          </span>
        </div>
        <Toggle
          on={rejoin}
          set={setRejoin}
          text="Rejoin otomatis akun stok"
          hint="Semua game. Bot trade tidak jalan atau isi tas tidak terbaca lebih dari 2 menit → client akun stok ditutup dan dijalankan ulang lewat RoALT (maks. 3x per jam). Mati = hanya peringatan."
        />
        <Toggle
          on={autoKick}
          set={setAutoKick}
          text="Keluarkan pengganggu dari server"
          hint="APL & Chop. Pemain yang bukan pembeli di antrean dikeluarkan dari private server akun stok: diblock lewat jendela block Roblox di dalam game lalu langsung di-unblock. Akun stok pertama harus pemilik private server. Pembeli, akun stok, akun restock, dan daftar aman tidak pernah dikeluarkan."
        />
        {autoKick && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <span className={label}>Setelah permintaan trade sebanyak</span>
              <input className={input} inputMode="numeric" value={kickReq} onChange={(e) => setKickReq(e.target.value)} />
              <span className="text-[11px] text-slate-500">Dalam 10 menit. 0 = tidak.</span>
            </div>
            <div>
              <span className={label}>Atau berada di server (menit)</span>
              <input className={input} inputMode="numeric" value={kickStay} onChange={(e) => setKickStay(e.target.value)} />
              <span className="text-[11px] text-slate-500">0 = tidak.</span>
            </div>
            <div>
              <span className={label}>Tidak pernah dikeluarkan</span>
              <textarea className={input} rows={2} value={kickSafe} onChange={(e) => setKickSafe(e.target.value)} placeholder="satu nama per baris" />
            </div>
            {!!botState?.kicks?.length && (
              <div className="sm:col-span-3 text-xs text-slate-500">
                Terakhir dikeluarkan:{" "}
                {botState.kicks
                  .slice(0, 5)
                  .map((k) => `${k.display || k.name} (${new Date(k.t * 1000).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} — ${k.why || ""})`)
                  .join(" · ")}
              </div>
            )}
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <span className={label}>Tahan pesan &quot;item terkirim&quot; (menit)</span>
            <input className={input} inputMode="numeric" value={waitMin} onChange={(e) => setWaitMin(e.target.value)} />
            <span className="text-[11px] text-slate-500">Selama order lain pembeli itu masih jalan, supaya pesannya cuma sekali.</span>
          </div>
          <div>
            <span className={label}>Jeda pesan pertama (detik)</span>
            <input className={input} inputMode="numeric" value={firstDelay} onChange={(e) => setFirstDelay(e.target.value)} />
            <span className="text-[11px] text-slate-500">
              Instruksi, pesanan tambahan, dan minta username ditahan sejak order masuk. Order tetap langsung diproses; kalau item
              sudah terkirim duluan, pesan ini tidak dikirim. 0 = langsung.
            </span>
          </div>
          <div>
            <span className={label}>Batas stok menipis</span>
            <input className={input} inputMode="numeric" value={low} onChange={(e) => setLow(e.target.value)} />
            <span className="text-[11px] text-slate-500">0 = tidak diperingatkan.</span>
          </div>
        </div>
        <Toggle
          on={resend}
          set={setResend}
          text="Kirim ulang instruksi bila pembeli belum masuk server"
          hint="APL & Chop. Pesan instruksi yang sama dikirim ulang dengan jeda berlipat sampai pembeli masuk server, order terkirim, atau dibatalkan. Tidak dikirim selama menunggu stok."
        />
        {resend && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <span className={label}>Jeda pertama (menit)</span>
              <input className={input} inputMode="numeric" value={resendMin} onChange={(e) => setResendMin(e.target.value)} />
              <span className="text-[11px] text-slate-500">
                Berikutnya dua kali lipat: {(() => {
                  const m = Math.max(1, parseInt(resendMin) || 10);
                  return [m, m * 2, m * 4, m * 8].map((x) => `${x}`).join(" → ") + " menit …";
                })()}
              </span>
            </div>
          </div>
        )}
      </div>

      <div className={card}>
        <h3 className="font-bold flex items-center gap-2"><i className="fa-solid fa-dragon text-violet-500"></i> Anime Pixel Legends</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <span className={label}>Akun stok (satu per baris — lebih dari satu = melayani bersamaan di server yang sama)</span>
            <textarea className={input} rows={2} value={stock} onChange={(e) => setStock(e.target.value)} />
          </div>
          <div>
            <span className={label}>Akun pengisi stok (boleh trade masuk)</span>
            <textarea className={input} rows={2} value={restock} onChange={(e) => setRestock(e.target.value)} />
          </div>
        </div>
        <div>
          <span className={label}>Link private server (kosong = pembeli join lewat profil akun stok)</span>
          <input className={input} value={ps} onChange={(e) => setPs(e.target.value)} placeholder="https://www.roblox.com/share?code=..." />
        </div>
      </div>

      <div className={card}>
        <h3 className="font-bold flex items-center gap-2"><i className="fa-solid fa-tree text-emerald-500"></i> Chop a Tree and Grow an Egg</h3>
        <Toggle on={chopOn} set={setChopOn} text="Trade otomatis Chop a Tree" hint="Chocolate, P Coin, dan buah dikirim bot trade di akun stok Chop." />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <span className={label}>Akun stok Chop (beberapa akun: pisahkan dengan koma)</span>
            <input className={input} value={chopStock} onChange={(e) => setChopStock(e.target.value)} />
          </div>
          <div>
            <span className={label}>Link private server Chop</span>
            <input className={input} value={chopPs} onChange={(e) => setChopPs(e.target.value)} placeholder="https://www.roblox.com/share?code=..." />
          </div>
        </div>
        <div>
          <span className={label}>Akun pengisi stok Chop (boleh trade masuk, satu per baris)</span>
          <textarea className={input} rows={2} value={chopRestock} onChange={(e) => setChopRestock(e.target.value)} />
          <span className="text-[11px] text-slate-500">
            Permintaan trade dari akun ini diterima bot. Bot tidak memberi apa pun dan baru menekan siap setelah kamu selesai mengisi dan siap.
          </span>
        </div>
        <div>
          <span className={label}>Aturan judul produk → buah</span>
          <textarea className={input} rows={2} value={chopRules} onChange={(e) => setChopRules(e.target.value)} placeholder="Buah Ujung; Last Zone = zona terakhir" />
          <span className="text-[11px] text-slate-500">
            Untuk produk yang judulnya tidak menyebut nama buah. Satu aturan per baris: teks di judul = nama buah persis di tas. Beberapa teks dipisah titik koma.
            Tulis &quot;zona terakhir&quot; sebagai nama buah supaya selalu mengikuti buah zona terakhir dari data game.
          </span>
        </div>
      </div>

      <div className={card}>
        <h3 className="font-bold flex items-center gap-2"><i className="fa-solid fa-yen-sign text-rose-500"></i> CALAMITY</h3>
        <Toggle on={calOn} set={setCalOn} text="Trade otomatis CALAMITY (Yen)" hint="Yen dikirim bot trade di akun stok CALAMITY, di ruang utama Black Market. Lebih dari 1 juta dipecah per trade." />
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_120px] gap-4">
          <div>
            <span className={label}>Akun stok CALAMITY</span>
            <input className={input} value={calStock} onChange={(e) => setCalStock(e.target.value)} placeholder="HappyKitten8694" />
          </div>
          <div>
            <span className={label}>Slot karakter</span>
            <select className={input} value={calSlot} onChange={(e) => setCalSlot(e.target.value)}>
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>Slot {n}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-3">
          <Toggle
            on={calOwn}
            set={setCalOwn}
            text="Akun stok punya private server"
            hint="Nyala: setiap masuk game, bot membuat / memakai private server akun stok sendiri (tombol CREATE PRIVATE). Matikan bila akun stok belum punya — membuat private server berbayar Robux."
          />
          {!calOwn && (
            <div className="space-y-2">
              <span className={label}>Kalau tidak punya private server, akun stok masuk ke…</span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {(
                  [
                    ["friend", "fa-user-group", "Server teman", "Ikut ke private server teman (Servers → Friends → JOIN)"],
                    ["public", "fa-globe", "Server publik", "Tetap di server publik tempat akun stok masuk"],
                  ] as const
                ).map(([k, icon, title, hint]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setCalMode(k)}
                    className={`text-left rounded-xl border p-3 transition ${
                      calMode === k
                        ? "border-violet-500 bg-violet-50 dark:bg-violet-500/10 ring-2 ring-violet-500/20"
                        : "border-slate-200 dark:border-slate-800 hover:border-violet-300"
                    }`}
                  >
                    <p className="text-sm font-bold flex items-center gap-2">
                      <i className={`fa-solid ${icon} text-violet-500`}></i> {title}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">{hint}</p>
                  </button>
                ))}
              </div>
              {calMode === "friend" && (
                <div>
                  <span className={label}>Akun teman pemilik private server</span>
                  <input className={input} value={calHost} onChange={(e) => setCalHost(e.target.value)} placeholder="knowkyol520" />
                  <span className="text-[11px] text-slate-500">
                    Akun ini harus sudah berteman dengan akun stok dan sedang online di private server-nya. Bot menyusul otomatis kalau teman pindah server.
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
        <div>
          <span className={label}>Akun pengisi stok CALAMITY (boleh trade masuk, satu per baris)</span>
          <textarea className={input} rows={2} value={calRestock} onChange={(e) => setCalRestock(e.target.value)} />
          <span className="text-[11px] text-slate-500">Ajakan trade dari akun ini diterima bot. Bot tidak memberi apa pun dan Ready setelah kamu siap.</span>
        </div>
      </div>

      <div className={card}>
        <h3 className="font-bold flex items-center gap-2"><i className="fa-solid fa-user-group text-indigo-500"></i> Pertemanan akun stok (RoALT)</h3>
        <Toggle on={accept} set={setAccept} text="Terima pertemanan pembeli otomatis" />
        <Toggle on={unfriend} set={setUnfriend} text="Hapus pertemanan setelah order selesai" hint="Supaya daftar teman akun stok tidak penuh (maks 1000)." />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <span className={label}>Jeda hapus pertemanan (menit setelah order terakhir)</span>
            <input className={input} inputMode="numeric" value={unfriendMin} onChange={(e) => setUnfriendMin(e.target.value)} />
          </div>
          <div>
            <span className={label}>Selalu diterima & tidak pernah dihapus</span>
            <textarea className={input} rows={2} value={whitelist} onChange={(e) => setWhitelist(e.target.value)} />
          </div>
        </div>
      </div>

      <div className={card}>
        <h3 className="font-bold flex items-center gap-2"><i className="fa-solid fa-gamepad text-slate-500"></i> Game lain (chat otomatis, kirim manual)</h3>
        <p className="text-xs text-slate-500 -mt-2">Order item game ini dikirimi instruksi otomatis; kirim item & tandai Sudah Dikirim tetap manual.</p>
        {others.map((g, i) => (
          <div key={i} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_1fr_1.4fr_auto] gap-2">
            {(["name", "stock", "restock", "ps_link"] as const).map((k) => (
              <input
                key={k}
                className={input}
                placeholder={
                  k === "name" ? "Nama game di Itemku" : k === "stock" ? "Akun stok" : k === "restock" ? "Akun pengisi stok (koma)" : "Link private server"
                }
                value={g[k] || ""}
                onChange={(e) => setOthers(others.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))}
              />
            ))}
            <button onClick={() => setOthers(others.filter((_, j) => j !== i))} className="px-3 rounded-xl text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10" title="Hapus">
              <i className="fa-solid fa-trash"></i>
            </button>
          </div>
        ))}
        <button onClick={() => setOthers([...others, { name: "", stock: "", restock: "", ps_link: "" }])} className="text-xs font-bold text-violet-600 dark:text-violet-400 flex items-center gap-1.5">
          <i className="fa-solid fa-plus"></i> Tambah game
        </button>
      </div>

      <div className={card}>
        <h3 className="font-bold flex items-center gap-2"><i className="fa-solid fa-comment-dots text-sky-500"></i> Pesan ke pembeli</h3>
        <p className="text-xs text-slate-500 -mt-2">
          Isian otomatis: {"{items} {buyer} {stock} {game} {ps_link} {join_step} {bad} {reason}"}
        </p>
        {Object.keys(MESSAGE_LABEL)
          .filter((k) => k in msgs)
          .map((k) => (
            <div key={k}>
              <span className={label}>{MESSAGE_LABEL[k]}</span>
              <textarea className={input} rows={k === "instructions" ? 7 : 3} value={msgs[k] || ""} onChange={(e) => setMsgs({ ...msgs, [k]: e.target.value })} />
            </div>
          ))}
      </div>

      <AutoReplyCard value={ar} set={setAr} state={botState?.auto_reply} card={card} input={input} label={label} Toggle={Toggle} />

      <div className="flex items-center justify-between gap-3 sticky bottom-0 bg-slate-100/90 dark:bg-slate-950/90 backdrop-blur py-3">
        <p className="text-xs text-slate-500">
          Versi {settings.version}
          {settings.updated_by ? ` · disimpan ${settings.updated_by}` : ""} · {fmtTime(settings.updated_at)}
        </p>
        <button disabled={saving} onClick={save} className="press px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-bold flex items-center gap-2 disabled:opacity-60">
          <i className={`fa-solid ${saving ? "fa-spinner fa-spin" : "fa-floppy-disk"}`}></i> Simpan pengaturan
        </button>
      </div>
    </div>
  );
}

function CommandLog({ cmds }: { cmds: Command[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
      <button onClick={() => setOpen(!open)} className="text-sm font-bold text-slate-700 dark:text-slate-300 flex items-center gap-2">
        <i className="fa-solid fa-list-ul text-slate-400"></i> Aksi terakhir ({cmds.length})
        <i className={`fa-solid fa-chevron-${open ? "up" : "down"} text-[10px]`}></i>
      </button>
      {open && (
        <ul className="mt-3 space-y-1.5">
          {cmds.map((c) => (
            <li key={c.id} className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap gap-x-2">
              <span className="text-slate-400">{fmtTime(c.created_at)}</span>
              <span className="font-mono">{c.order_id}</span>
              <span className="font-semibold">{ACTION_LABEL[c.action] || c.action}</span>
              <span
                className={
                  c.status === "done" ? "text-emerald-600 dark:text-emerald-400" : c.status === "failed" ? "text-rose-600 dark:text-rose-400" : "text-violet-600 dark:text-violet-400"
                }
              >
                {c.status === "done" ? "berhasil" : c.status === "failed" ? `gagal: ${c.result || ""}` : "menunggu bot"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
