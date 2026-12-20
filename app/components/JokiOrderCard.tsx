"use client";

import { effectiveNow, isJokiPaused } from "@/lib/jokiPause";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { JokiOrder, RamAccount, RamInfo } from "@/lib/types";
import { gameFromProduct, resolveGame } from "@/lib/ramJoinShared";
import { useToast } from "@/app/components/ToastProvider";
import { Skeleton } from "@/app/components/Skeleton";

// ══════════════════════════════════════════════════════════════
// HELPERS (di-export, dipakai juga di app/joki/page.tsx)
// ══════════════════════════════════════════════════════════════

export function formatShortNumber(n: number): string {
  if (n >= 1e12) return `${(n / 1e12).toFixed(1)}T`.replace(".0T", "T");
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`.replace(".0B", "B");
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`.replace(".0M", "M");
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`.replace(".0K", "K");
  return `${n}`;
}

export function isProgressOrder(o: JokiOrder) {
  return o.order_type === "progress" || (o.progress_keyword != null && (o.target_count ?? 0) > 0);
}

export function isDoneByBot(o: JokiOrder) {
  return o.completed_by_bot === true || o.queue_status === "completed";
}

/** "Selesaikan manual" sudah ditekan dan bot belum selesai / gagal → loading tetap tampil (juga setelah refresh
 *  dan di perangkat staff lain), sampai card memudar (selesai) atau tombol Hapus paksa muncul (gagal).
 *  Catatan: bot me-reset manual_complete_triggered SEGERA saat mengambil order (sebelum diproses), jadi yang
 *  dipakai juga manual_complete_at (tidak di-reset) — dalam 24 jam terakhir. */
export function isBotProcessing(o: JokiOrder) {
  if (isDoneByBot(o) || o.completed || o.bot_process_failed) return false;
  if (o.manual_complete_triggered === true) return true;
  const at = o.manual_complete_at ? new Date(o.manual_complete_at).getTime() : 0;
  return at > 0 && Date.now() - at < 24 * 3600e3;
}

const formatRupiah = (n: number) => `Rp ${new Intl.NumberFormat("id-ID").format(n)}`;

const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const hasText = (v?: string | null) => !!v && v.trim() !== "" && v.trim() !== "-";

/** "Joki AFK Treadmill 12 Jam | Joki AFK | Steal An Egg" → "Steal An Egg" */
const gameFromTitle = (title?: string | null) => {
  if (!title) return null;
  const parts = title.split("|").map((p) => p.trim()).filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 1] : null;
};

// ══════════════════════════════════════════════════════════════
// STATUS BADGE
// ══════════════════════════════════════════════════════════════

type StatusInfo = { label: string; icon: string; className: string };

const STATUS = {
  failed: "bg-rose-100 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30",
  success: "bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30",
  waiting: "bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30",
  bot: "bg-blue-100 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30",
  violet: "bg-violet-100 text-violet-700 border-violet-200 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/30",
  neutral: "bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700",
} as const;

function getStatus(
  order: JokiOrder,
  opts: { isChecked: boolean; isProgress: boolean; daysLeft: number | null }
): StatusInfo {
  const { isChecked, isProgress, daysLeft } = opts;

  if (order.bot_process_failed && !isDoneByBot(order))
    return { label: "Bot gagal", icon: "fa-triangle-exclamation", className: STATUS.failed };
  if (isDoneByBot(order) && order.buyer_confirmed)
    return { label: "Buyer konfirmasi", icon: "fa-circle-check", className: STATUS.success };
  if (isDoneByBot(order))
    return { label: "Menunggu buyer", icon: "fa-hourglass-half", className: STATUS.waiting };
  if (isChecked) return { label: "Diproses bot", icon: "fa-robot", className: STATUS.bot };
  if (isProgress && order.queue_status === "waiting_confirm")
    return { label: "Menunggu mulai", icon: "fa-pause", className: STATUS.violet };
  if (isProgress) return { label: "Sedang dikerjakan", icon: "fa-egg", className: STATUS.violet };
  if (daysLeft === null) return { label: "Belum dijadwalkan", icon: "fa-clock", className: STATUS.neutral };
  if (daysLeft < 0) return { label: "Overdue", icon: "fa-triangle-exclamation", className: STATUS.failed };
  if (daysLeft === 0) return { label: "Hari ini", icon: "fa-fire", className: STATUS.waiting };
  if (daysLeft === 1) return { label: "Besok", icon: "fa-calendar-day", className: STATUS.success };
  return { label: `${daysLeft} hari lagi`, icon: "fa-calendar-check", className: STATUS.success };
}

// ══════════════════════════════════════════════════════════════
// SMALL PARTS
// ══════════════════════════════════════════════════════════════

function Label({ children }: { children: ReactNode }) {
  return <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">{children}</p>;
}

/** Salin teks — pakai cara cadangan kalau clipboard API tidak tersedia (HP lama / non-HTTPS) */
async function copyText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    /* lanjut ke cara cadangan */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = value;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/** Status tombol salin: "idle" → "copied" / "failed" selama 1,5 detik */
function useCopyFeedback() {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const copy = async (value: string) => {
    const ok = await copyText(value);
    setState(ok ? "copied" : "failed");
    if (ok) navigator.vibrate?.(15); // getar singkat di HP (kalau didukung)
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 1500);
  };

  return { state, copy };
}

function CopyLink({ value, label = "Salin" }: { value: string; label?: string }) {
  const { state, copy } = useCopyFeedback();
  return (
    <button
      type="button"
      onClick={() => copy(value)}
      aria-live="polite"
      className={`mt-1 inline-flex items-center gap-1 px-2 py-0.5 -ml-2 rounded-md text-xs font-semibold transition-all duration-150 active:scale-90 active:bg-violet-100 dark:active:bg-violet-500/20 ${
        state === "copied"
          ? "text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10"
          : state === "failed"
            ? "text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10"
            : "text-violet-600 dark:text-violet-400 hover:bg-violet-50 dark:hover:bg-violet-500/10"
      }`}
    >
      <i
        className={`text-[11px] ${
          state === "copied" ? "fa-solid fa-check copy-pop" : state === "failed" ? "fa-solid fa-xmark" : "fa-regular fa-copy"
        }`}
      ></i>
      {state === "copied" ? "Tersalin" : state === "failed" ? "Gagal" : label}
    </button>
  );
}

type RfDevice = {
  number: number;
  active: boolean;
  note: string | null;
  status: "ready" | "soon" | "busy" | "inactive";
  orders: { order_id: string; estimated_end_at: string | null }[];
};

const timeWib = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" }) : "";

/** HP Redfinger yang dipakai order ini — klik untuk pilih dari HP yang ready (joki_orders.rf_slot) */
function RfSlot({ order }: { order: JokiOrder }) {
  const toast = useToast();
  const saved = order.rf_slot ?? null;
  const [local, setLocal] = useState<{ base: number | null; value: number | null } | null>(null);
  const current = local && local.base === saved ? local.value : saved;

  const [open, setOpen] = useState(false);
  const [devices, setDevices] = useState<RfDevice[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState<number | "clear" | null>(null);

  const openPicker = async () => {
    setOpen(true);
    setLoadError(null);
    try {
      const res = await fetch("/api/rf", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setLoadError(data.message || "Gagal memuat daftar HP");
        return;
      }
      setDevices(data.devices as RfDevice[]);
    } catch {
      setLoadError("Gagal memuat daftar HP — cek koneksi");
    }
  };

  const assign = async (value: number | null) => {
    setSaving(value ?? "clear");
    try {
      const res = await fetch("/api/rf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "assign", order_id: order.order_id, rf_slot: value }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        toast.error(data.message || "Gagal menyimpan HP Redfinger");
        return;
      }
      setLocal({ base: saved, value });
      setOpen(false);
      toast.success(value ? `HP ${value} dipakai untuk order ini` : "HP Redfinger dikosongkan");
    } catch {
      toast.error("Gagal menyimpan — cek koneksi");
    } finally {
      setSaving(null);
    }
  };

  if (open) {
    const list = (devices || []).filter((d) => d.note !== "belum terdaftar" || d.number === current);
    return (
      <div className="mx-4 md:mx-5 mb-2 mt-1 rounded-xl border border-sky-300 dark:border-sky-500/40 bg-sky-50/60 dark:bg-sky-500/10 p-2.5">
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="text-xs font-bold text-sky-800 dark:text-sky-200 flex items-center gap-1.5">
            <i className="fa-solid fa-mobile-screen-button"></i>
            Pilih HP Redfinger
          </span>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="text-[11px] font-bold text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 px-2 py-1"
          >
            Tutup
          </button>
        </div>
        {loadError ? (
          <p className="text-[11px] text-rose-600 dark:text-rose-400">{loadError}</p>
        ) : !devices ? (
          <div className="flex flex-wrap gap-1.5" aria-busy="true" aria-label="Memuat daftar HP">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-7 w-14 rounded-lg" />
            ))}
          </div>
        ) : list.length === 0 ? (
          <p className="text-[11px] text-slate-500">Belum ada HP terdaftar. Tambahkan lewat panel slot Redfinger di Discord.</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {list.map((d) => {
              const mine = d.number === current;
              const usedByOther = d.orders.some((o) => o.order_id !== order.order_id);
              const disabled = !mine && (usedByOther || !d.active);
              const end = d.orders.find((o) => o.order_id !== order.order_id)?.estimated_end_at;
              const hint = mine
                ? "Dipakai order ini"
                : !d.active
                  ? "Nonaktif"
                  : usedByOther
                    ? end
                      ? `Dipakai, kosong ${timeWib(end)}`
                      : "Dipakai"
                    : "Ready";
              return (
                <button
                  key={d.number}
                  type="button"
                  disabled={disabled || saving !== null}
                  onClick={() => (mine ? setOpen(false) : assign(d.number))}
                  title={`HP ${d.number} · ${hint}`}
                  className={`min-w-14 px-2.5 py-1.5 rounded-lg border text-xs font-bold flex flex-col items-center leading-tight transition active:scale-95 disabled:cursor-not-allowed ${
                    mine
                      ? "bg-sky-600 border-sky-600 text-white"
                      : disabled
                        ? usedByOther && d.status === "soon"
                          ? "bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-500/10 dark:border-amber-500/30 dark:text-amber-300 opacity-80"
                          : "bg-slate-100 border-slate-200 text-slate-400 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-500"
                        : "bg-white border-emerald-300 text-emerald-700 hover:bg-emerald-50 dark:bg-slate-950 dark:border-emerald-500/40 dark:text-emerald-300 dark:hover:bg-emerald-500/10"
                  }`}
                >
                  <span className="flex items-center gap-1">
                    {saving === d.number && <i className="fa-solid fa-spinner fa-spin text-[10px]"></i>}
                    {d.number}
                  </span>
                  <span className="text-[9px] font-semibold opacity-80">
                    {mine ? "dipakai" : !d.active ? "nonaktif" : usedByOther ? (end ? timeWib(end) : "dipakai") : "ready"}
                  </span>
                </button>
              );
            })}
          </div>
        )}
        {current !== null && (
          <button
            type="button"
            onClick={() => assign(null)}
            disabled={saving !== null}
            className="mt-2 text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:underline disabled:opacity-50 flex items-center gap-1"
          >
            <i className={`fa-solid ${saving === "clear" ? "fa-spinner fa-spin" : "fa-xmark"} text-[10px]`}></i>
            Kosongkan HP dari order ini
          </button>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={openPicker}
      title={current ? "Klik untuk ganti HP Redfinger" : "Klik untuk pilih HP Redfinger"}
      className={`group/rf mx-4 md:mx-5 mb-2 mt-1 w-[calc(100%-2rem)] md:w-[calc(100%-2.5rem)] text-left px-3.5 py-2 rounded-xl border flex items-center gap-2 text-sm transition active:scale-[0.99] ${
        current
          ? "bg-sky-50 dark:bg-sky-500/10 border-sky-100 dark:border-sky-500/20 text-sky-800 dark:text-sky-200 hover:border-sky-300 dark:hover:border-sky-500/40"
          : "border-dashed border-slate-300 dark:border-slate-700 text-slate-400 dark:text-slate-500 hover:border-sky-400 hover:text-sky-500 dark:hover:text-sky-400"
      }`}
    >
      <i className="fa-solid fa-mobile-screen-button text-xs shrink-0"></i>
      <span className={`flex-1 min-w-0 ${current ? "font-bold" : "italic"}`}>
        {current ? `HP Redfinger ${current}` : "Pilih HP Redfinger..."}
      </span>
      <i className="fa-solid fa-pen text-[10px] shrink-0 opacity-50 group-hover/rf:opacity-100 transition"></i>
    </button>
  );
}

const timeHm = (iso: string) =>
  new Date(iso).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });

/** Join game lewat RAM — tampil kalau username card ada di RAM (dan order tidak di HP Redfinger). */
function RamJoin({ order, ram }: { order: JokiOrder; ram?: RamInfo }) {
  const toast = useToast();
  const [sending, setSending] = useState(false);
  if (!ram || order.rf_slot != null) return null;

  const uname = (order.roblox_username || "").trim();
  const inRam = ram.fresh && !!uname && ram.usernames.has(uname.toLowerCase());
  const gameName = gameFromProduct(order.product);
  const game = resolveGame(order.product, ram.games);
  const st = order.ram_join_status ?? null;
  const busy = sending || st === "queued" || st === "launching";

  // Game di judul belum ada di tabel → beri tahu (walau akun belum ada di RAM), supaya bisa dipetakan dulu
  if (!game) {
    if (!gameName || !inRam) return null;
    return (
      <div className="mx-4 md:mx-5 mb-2 mt-1 px-3.5 py-2 rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-200 text-xs flex items-center gap-2">
        <i className="fa-solid fa-triangle-exclamation shrink-0"></i>
        <span className="min-w-0">
          Game <b>{gameName}</b> belum dipetakan ke Place ID — join otomatis dilewati. Tambahkan di halaman Game Roblox.
        </span>
      </div>
    );
  }
  if (!inRam) return null;

  const join = async () => {
    setSending(true);
    try {
      const res = await fetch("/api/ram/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order_id: order.order_id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) toast.error(data.message || "Gagal memasukkan ke antrean join");
      else toast.success(`${uname} masuk antrean join ${data.game}`);
    } catch {
      toast.error("Gagal menghubungi server");
    } finally {
      setSending(false);
    }
  };

  let note: ReactNode = null;
  if (st === "queued") note = <span className="text-slate-500 dark:text-slate-400">Menunggu giliran join…</span>;
  else if (st === "launching") note = <span className="text-violet-600 dark:text-violet-400">Sedang masuk game…</span>;
  else if (st === "joined" && order.ram_join_at)
    note = <span className="text-emerald-600 dark:text-emerald-400">Masuk game {timeHm(order.ram_join_at)}</span>;
  else if (st === "failed")
    note = <span className="text-rose-600 dark:text-rose-400 truncate" title={order.ram_join_error || ""}>Gagal: {order.ram_join_error || "tidak masuk game"}</span>;

  return (
    <div className="mx-4 md:mx-5 mb-2 mt-1 px-3.5 py-2 rounded-xl border border-emerald-100 dark:border-emerald-500/20 bg-emerald-50/60 dark:bg-emerald-500/5 flex items-center gap-2 text-xs">
      <i className="fa-solid fa-gamepad text-emerald-600 dark:text-emerald-400 shrink-0"></i>
      <div className="flex-1 min-w-0 flex flex-col">
        <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">{game.name}</span>
        {note}
        {order.ram_drop_note &&
          (order.ram_drop_note.includes("— masuk lagi") ? (
            // sudah pulih: riwayat saja, warna redup
            <span className="text-slate-500 dark:text-slate-400 truncate" title={order.ram_drop_note}>
              <i className="fa-solid fa-rotate-right text-[10px] mr-1"></i>
              {order.ram_drop_note}
            </span>
          ) : (
            <span className="text-amber-700 dark:text-amber-300 truncate" title={order.ram_drop_note}>
              <i className="fa-solid fa-plug-circle-xmark text-[10px] mr-1"></i>
              {order.ram_drop_note}
            </span>
          ))}
      </div>
      <button
        type="button"
        onClick={join}
        disabled={busy}
        className="shrink-0 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1.5 transition disabled:opacity-60 disabled:cursor-not-allowed active:scale-[0.97]"
        title="Jalankan akun ini di RAM dan masuk ke server publik game"
      >
        <i className={`fa-solid ${busy ? "fa-spinner fa-spin" : "fa-right-to-bracket"} text-[11px]`}></i>
        {busy ? "Antre…" : "Join Game"}
      </button>
    </div>
  );
}

// ── Kaitun (Anime Pixel Legends) ───────────────────────────────────────────────
type KaitunStep = { label: string; start: number | null; end: number | null };
type KaitunPlan = {
  username: string | null;
  status: string | null;
  source: string | null;
  steps: KaitunStep[];
  heartbeat_at: string | null;
  heartbeat_step: string | null;
  alert: string | null;
};
type KaitunReq = { id: number; request: string; status: string; result: string | null; created_at: string };

const isKaitunGame = (product: string | null) => /anime pixel legends/i.test(product || "");

type KMode = "infinite" | "story" | "bossrush" | "arsenal" | "golem" | "twin" | "krampus";
type KDiff = "Normal" | "Nightmare" | "Abyss" | "Blizzard";
type KRow = { mode: KMode; diff: KDiff; min: number };
const K_MODES: { v: KMode; label: string; req: string; raid?: boolean }[] = [
  { v: "infinite", label: "Infinite", req: "infinite" },
  { v: "story", label: "Story", req: "story" },
  { v: "bossrush", label: "Boss Rush", req: "boss rush" },
  { v: "arsenal", label: "Arsenal Horror (gun devil)", req: "raid arsenal horror", raid: true },
  { v: "golem", label: "Siege Golem (batu)", req: "raid siege golem", raid: true },
  { v: "twin", label: "Twin Devils", req: "raid twin devils", raid: true },
  { v: "krampus", label: "Krampus (event)", req: "raid krampus", raid: true },
];
const K_DIFFS: KDiff[] = ["Normal", "Nightmare", "Abyss"];
// Krampus tidak punya Abyss: tingkat ke-3-nya Blizzard
const K_DIFFS_KRAMPUS: KDiff[] = ["Normal", "Nightmare", "Blizzard"];
const kIsRaid = (m: KMode) => !!K_MODES.find((x) => x.v === m)?.raid;
const kDiffsFor = (m: KMode) => (m === "krampus" ? K_DIFFS_KRAMPUS : K_DIFFS);
/** Pindah boss: Abyss ↔ Blizzard (sama-sama tingkat ke-3) */
const kFitDiff = (m: KMode, d: KDiff): KDiff =>
  m === "krampus" ? (d === "Abyss" ? "Blizzard" : d) : d === "Blizzard" ? "Abyss" : d;

/** Label langkah dari bot ("Raid Siege Golem (Nightmare)") → isi baris form */
function rowFromLabel(label: string, min: number): KRow {
  const l = label.toLowerCase();
  const diff: KDiff = l.includes("blizzard")
    ? "Blizzard"
    : l.includes("abyss")
      ? "Abyss"
      : l.includes("nightmare")
        ? "Nightmare"
        : "Normal";
  const mode: KMode = l.includes("krampus")
    ? "krampus"
    : l.includes("arsenal")
    ? "arsenal"
    : l.includes("golem")
      ? "golem"
      : l.includes("twin")
        ? "twin"
        : l.includes("boss rush")
          ? "bossrush"
          : l.includes("story")
            ? "story"
            : "infinite";
  return { mode, diff, min: Math.max(60, Math.round(min)) };
}

const minText = (m: number) => {
  const h = Math.floor(m / 60);
  const r = Math.round(m % 60);
  return h ? `${h} jam${r ? ` ${r} mnt` : ""}` : `${r} mnt`;
};

const durText = (sec: number) => {
  const m = Math.max(0, Math.round(sec / 60));
  const h = Math.floor(m / 60);
  return h ? `${h} jam${m % 60 ? ` ${m % 60} mnt` : ""}` : `${m} mnt`;
};
const clock = (sec: number) =>
  new Date(sec * 1000).toLocaleString("id-ID", { day: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });

/** Rencana Kaitun per order: langkah yang berjalan, detak dari Roblox, dan form permintaan. */
function KaitunPanel({ order, now }: { order: JokiOrder; now: number }) {
  const toast = useToast();
  const [plan, setPlan] = useState<KaitunPlan | null>(null);
  const [lastReq, setLastReq] = useState<KaitunReq | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [rows, setRows] = useState<KRow[]>([]);
  const [tell, setTell] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const show = isKaitunGame(order.product) && !order.completed;
  const pending = lastReq?.status === "pending";

  useEffect(() => {
    if (!show) return;
    let alive = true;
    const load = () =>
      fetch(`/api/kaitun?order_id=${encodeURIComponent(order.order_id)}`, { cache: "no-store" })
        .then((r) => r.json())
        .then((d) => {
          if (!alive || !d?.success) return;
          setPlan(d.plan);
          setLastReq(d.last_request);
          setLoaded(true);
        })
        .catch(() => {});
    load();
    const t = setInterval(load, pending ? 10_000 : 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [show, order.order_id, pending]);

  if (!show || !loaded) return null;

  const nowSec = now / 1000;
  const steps = plan?.steps || [];
  const curIdx = steps.reduce((acc, s, i) => ((s.start ?? 0) <= nowSec ? i : acc), 0);
  const cur = steps[curIdx];
  const hbAge = plan?.heartbeat_at ? (now - Date.parse(plan.heartbeat_at)) / 1000 : null;
  const alive = hbAge != null && hbAge < 5 * 60;

  // Sisa waktu pesanan (dari jam selesai di kartu) — dasar bar "terisi"
  const remainMin = order.estimated_end_at
    ? Math.max(0, Math.round((Date.parse(order.estimated_end_at) - effectiveNow(order, now)) / 60000))
    : 0;
  const usedMin = rows.reduce((a, r) => a + r.min, 0);

  const openForm = () => {
    setFormError(null);
    setTell(false);
    // isi awal: langkah yang sedang berjalan (sisa waktunya) + langkah sesudahnya
    const fromPlan: KRow[] = [];
    steps.forEach((st, i) => {
      if (i < curIdx || plan?.status === "skip") return;
      const start = i === curIdx ? nowSec : st.start ?? nowSec;
      const end = st.end ?? (order.estimated_end_at ? Date.parse(order.estimated_end_at) / 1000 : start + 12 * 3600);
      fromPlan.push(rowFromLabel(st.label, (end - start) / 60));
    });
    setRows(fromPlan.length ? fromPlan : [{ mode: "infinite", diff: "Normal", min: 12 * 60 }]);
    setEditing(true);
  };
  const setRow = (i: number, patch: Partial<KRow>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const fillRest = () =>
    setRows((rs) => {
      if (!rs.length || !remainMin) return rs;
      const others = rs.slice(0, -1).reduce((a, r) => a + r.min, 0);
      const last = rs[rs.length - 1];
      return [...rs.slice(0, -1), { ...last, min: Math.max(30, remainMin - others) }];
    });

  const save = async () => {
    if (!rows.length) {
      setFormError("Tambahkan minimal satu langkah");
      return;
    }
    const text = rows
      .map((r) => {
        const m = K_MODES.find((x) => x.v === r.mode)!;
        return `${m.req}${m.raid ? ` ${r.diff.toLowerCase()}` : ""} ${Math.round(r.min)} menit`;
      })
      .join(", ");
    setSaving(true);
    try {
      const res = await fetch("/api/kaitun", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order_id: order.order_id, request: text, notify: tell }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) toast.error(d.message || "Gagal menyimpan permintaan");
      else {
        setLastReq(d.last_request);
        setEditing(false);
        toast.success("Permintaan dikirim ke bot — dipasang dalam ±30 detik");
      }
    } finally {
      setSaving(false);
    }
  };

  let state: ReactNode;
  if (!plan || plan.status === "skip")
    state = <span className="text-slate-500 dark:text-slate-400">Belum ada rencana Kaitun untuk order ini</span>;
  else if (plan.alert)
    state = (
      <span className="text-rose-600 dark:text-rose-400 truncate" title={plan.alert}>
        <i className="fa-solid fa-triangle-exclamation text-[10px] mr-1"></i>
        {plan.alert}
      </span>
    );
  else if (alive)
    state = (
      <span className="text-emerald-600 dark:text-emerald-400 truncate">
        <i className="fa-solid fa-heart-pulse text-[10px] mr-1"></i>
        Berjalan · detak {Math.max(0, Math.round((hbAge || 0) / 60))} mnt lalu
      </span>
    );
  else
    state = (
      <span className="text-amber-700 dark:text-amber-300 truncate">
        <i className="fa-solid fa-hourglass-half text-[10px] mr-1"></i>
        {plan.heartbeat_at ? `Detak terakhir ${timeHm(plan.heartbeat_at)}` : "Menunggu Roblox menjalankan Kaitun"}
      </span>
    );

  return (
    <div className="mx-4 md:mx-5 mb-2 mt-1 rounded-xl border border-indigo-100 dark:border-indigo-500/20 bg-indigo-50/60 dark:bg-indigo-500/5 text-xs">
      <div className="px-3.5 py-2 flex items-center gap-2">
        <i className="fa-solid fa-wand-magic-sparkles text-indigo-600 dark:text-indigo-400 shrink-0"></i>
        <div className="flex-1 min-w-0 flex flex-col">
          <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">
            {cur && plan && plan.status !== "skip"
              ? `${cur.label}${cur.end ? ` · ${durText(cur.end - nowSec)} lagi` : ""}`
              : "Kaitun"}
            {plan?.status === "waiting" && <span className="font-normal text-slate-500"> · menunggu permintaan pembeli</span>}
          </span>
          {state}
          {lastReq && (pending || lastReq.status === "failed") && (
            <span className={pending ? "text-slate-500 dark:text-slate-400 truncate" : "text-rose-600 dark:text-rose-400 truncate"} title={lastReq.result || ""}>
              <i className={`fa-solid ${pending ? "fa-spinner fa-spin" : "fa-circle-xmark"} text-[10px] mr-1`}></i>
              {pending ? "Permintaan baru menunggu bot…" : `Permintaan gagal: ${lastReq.result || "-"}`}
            </span>
          )}
        </div>
        {steps.length > 1 && plan?.status !== "skip" && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="shrink-0 w-7 h-7 rounded-lg text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-500/10 transition"
            aria-label={open ? "Sembunyikan urutan" : "Lihat urutan"}
            title={open ? "Sembunyikan urutan" : "Lihat urutan"}
          >
            <i className={`fa-solid fa-chevron-${open ? "up" : "down"} text-[11px]`}></i>
          </button>
        )}
        <button
          type="button"
          onClick={() => (editing ? setEditing(false) : openForm())}
          className="shrink-0 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold flex items-center gap-1.5 transition active:scale-[0.97]"
          title="Atur urutan joki Kaitun untuk order ini"
        >
          <i className="fa-solid fa-sliders text-[11px]"></i>
          Atur
        </button>
      </div>

      {open && steps.length > 0 && (
        <ol className="px-3.5 pb-2 space-y-0.5">
          {steps.map((s, i) => (
            <li
              key={i}
              className={`flex items-center gap-2 ${i === curIdx ? "font-semibold text-indigo-700 dark:text-indigo-300" : i < curIdx ? "text-slate-400 line-through" : "text-slate-600 dark:text-slate-300"}`}
            >
              <span className="w-4 text-right tabular-nums">{i + 1}</span>
              <span className="flex-1 min-w-0 truncate">{s.label}</span>
              <span className="tabular-nums text-[11px] shrink-0">
                {s.start ? clock(s.start) : "-"}
                {s.end ? ` – ${clock(s.end)}` : ""}
              </span>
            </li>
          ))}
        </ol>
      )}

      {editing && (
        <div className="px-3.5 pb-3 pt-2 border-t border-indigo-100 dark:border-indigo-500/20 space-y-2">
          {rows.map((r, i) => (
            <div
              key={i}
              className="grid grid-cols-[18px_minmax(0,1fr)_auto] sm:grid-cols-[18px_minmax(0,1.3fr)_minmax(0,1.4fr)_auto_auto] gap-2 items-center p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <span className="text-right tabular-nums text-slate-400">{i + 1}</span>
              <select
                value={r.mode}
                onChange={(e) => {
                  const mode = e.target.value as KMode;
                  setRow(i, { mode, diff: kFitDiff(mode, r.diff) });
                }}
                className="min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                aria-label={`Mode langkah ${i + 1}`}
              >
                {K_MODES.filter((m) => !m.raid).map((m) => (
                  <option key={m.v} value={m.v}>
                    {m.label}
                  </option>
                ))}
                <optgroup label="Raid">
                  {K_MODES.filter((m) => m.raid).map((m) => (
                    <option key={m.v} value={m.v}>
                      {m.label}
                    </option>
                  ))}
                </optgroup>
              </select>
              <button
                type="button"
                onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                className="sm:order-last w-7 h-7 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition"
                aria-label={`Hapus langkah ${i + 1}`}
                title="Hapus langkah"
              >
                <i className="fa-solid fa-trash-can text-[11px]"></i>
              </button>
              <div className="col-start-2 sm:col-start-auto flex gap-1">
                {kIsRaid(r.mode) ? (
                  kDiffsFor(r.mode).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setRow(i, { diff: d })}
                      className={`flex-1 px-1.5 py-1 rounded-md border text-[11px] font-semibold transition ${
                        r.diff === d
                          ? "bg-indigo-600 border-indigo-600 text-white"
                          : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      }`}
                    >
                      {d}
                    </button>
                  ))
                ) : (
                  <span className="text-[11px] text-slate-400 py-1">tanpa difficulty</span>
                )}
              </div>
              <div className="col-start-2 sm:col-start-auto flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setRow(i, { min: Math.max(60, r.min - 60) })}
                  className="w-7 h-7 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                  aria-label="Kurangi 1 jam"
                >
                  <i className="fa-solid fa-minus text-[10px]"></i>
                </button>
                <span className="min-w-[78px] text-center tabular-nums font-semibold text-slate-700 dark:text-slate-200">{minText(r.min)}</span>
                <button
                  type="button"
                  onClick={() => setRow(i, { min: r.min + 60 })}
                  className="w-7 h-7 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                  aria-label="Tambah 1 jam"
                >
                  <i className="fa-solid fa-plus text-[10px]"></i>
                </button>
              </div>
            </div>
          ))}

          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setRows((rs) => [...rs, { mode: "infinite", diff: "Normal", min: 12 * 60 }]);
            }}
            className="w-full py-1.5 rounded-lg border border-dashed border-indigo-300 dark:border-indigo-500/40 text-indigo-700 dark:text-indigo-300 font-semibold hover:bg-indigo-50 dark:hover:bg-indigo-500/10 transition flex items-center justify-center gap-1.5"
          >
            <i className="fa-solid fa-plus text-[10px]"></i>
            Tambah langkah
          </button>

          {remainMin > 0 && (
            <div>
              <div className="flex items-center justify-between gap-2 mb-1 text-[11px]">
                <span className={usedMin > remainMin + 15 ? "text-amber-700 dark:text-amber-300" : "text-slate-500 dark:text-slate-400"}>
                  {usedMin > remainMin + 15
                    ? `Lebih ${minText(usedMin - remainMin)} dari sisa pesanan (${minText(remainMin)}), langkah terakhir dipotong`
                    : `Terisi ${minText(usedMin)} dari ${minText(remainMin)} sisa pesanan`}
                </span>
                <button type="button" onClick={fillRest} className="shrink-0 text-indigo-700 dark:text-indigo-300 font-semibold hover:underline">
                  Isi sisa ke langkah terakhir
                </button>
              </div>
              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full ${usedMin > remainMin + 15 ? "bg-amber-500" : "bg-indigo-500"}`}
                  style={{ width: `${Math.min(100, Math.round((usedMin / remainMin) * 100))}%` }}
                />
              </div>
            </div>
          )}

          {formError && <p className="text-[11px] text-rose-600 dark:text-rose-400">{formError}</p>}

          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300 cursor-pointer select-none">
              <input type="checkbox" checked={tell} onChange={(e) => setTell(e.target.checked)} className="accent-indigo-600" />
              Kirim ringkasan ke pembeli
            </label>
            <div className="flex-1" />
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="px-3 py-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold flex items-center gap-1.5 transition disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <i className={`fa-solid ${saving ? "fa-spinner fa-spin" : "fa-paper-plane"} text-[11px]`}></i>
              Simpan
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Foto bukti akun sudah masuk game (diambil bot) — klik untuk lihat besar. Pembeli melihat foto yang sama. */
function JoinShot({ order }: { order: JokiOrder }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  if (!order.ram_shot_at) {
    if (order.ram_join_status !== "joined") return null;
    if (order.ram_shot_requested_at)
      return (
        <p className="mx-4 md:mx-5 mb-2 -mt-1 text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
          <i className="fa-solid fa-spinner fa-spin text-[10px]"></i>
          Menunggu bot memotret…
        </p>
      );
    if (!order.ram_shot_error) return null;
    const retry = async () => {
      setAsking(true);
      try {
        const res = await fetch("/api/ram/shot-retry", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ order_id: order.order_id }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok || !d.success) toast.error(d.message || "Gagal meminta foto ulang");
      } finally {
        setAsking(false);
      }
    };
    return (
      <div className="mx-4 md:mx-5 mb-2 -mt-1 text-[11px] text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
        <i className="fa-solid fa-camera text-[10px] shrink-0"></i>
        <span className="min-w-0 truncate" title={order.ram_shot_error}>Foto gagal: {order.ram_shot_error}</span>
        <button
          type="button"
          onClick={retry}
          disabled={asking}
          className="shrink-0 font-bold text-violet-600 dark:text-violet-400 hover:underline disabled:opacity-50"
        >
          Ambil foto lagi
        </button>
      </div>
    );
  }
  const src = `/api/queue/shot/${encodeURIComponent(order.order_id)}?v=${encodeURIComponent(order.ram_shot_at)}`;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mx-4 md:mx-5 mb-2 mt-1 w-[calc(100%-2rem)] md:w-[calc(100%-2.5rem)] flex items-center gap-3 p-2 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-emerald-300 dark:hover:border-emerald-500/40 text-left transition"
        aria-label="Lihat foto bukti masuk game"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" loading="lazy" className="w-20 h-12 object-cover rounded-lg bg-slate-100 dark:bg-slate-800 shrink-0" />
        <span className="text-xs min-w-0">
          <span className="block font-semibold text-slate-700 dark:text-slate-200">Bukti masuk game</span>
          <span className="text-slate-500 dark:text-slate-400">
            {timeHm(order.ram_shot_at)} ·{" "}
            {order.ram_shot_sent_at ? "dikirim ke chat pembeli" : order.ram_shot_chat_error ? `chat: ${order.ram_shot_chat_error}` : "terlihat juga oleh pembeli"}
          </span>
        </span>
      </button>
      {open && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Foto bukti masuk game"
          onClick={() => setOpen(false)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt="Foto akun di dalam game" className="max-w-full max-h-full rounded-xl shadow-2xl" />
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
            aria-label="Tutup"
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>
      )}
    </>
  );
}

/** Catatan pribadi penjoki — klik untuk tulis / ubah, tersimpan di joki_orders.my_note */
function MyNote({ order }: { order: JokiOrder }) {
  const saved = order.my_note ?? "";
  // Nilai yang baru disimpan dipakai sampai data dari server ikut berubah
  const [local, setLocal] = useState<{ base: string; value: string } | null>(null);
  const current = local && local.base === saved ? local.value : saved;

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startEdit = () => {
    setDraft(current);
    setError(null);
    setEditing(true);
  };

  const save = async () => {
    const value = draft.trim();
    if (value === current) {
      setEditing(false);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/jokian/note", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order_id: order.order_id, my_note: value }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setError(data.message || "Gagal menyimpan catatan");
        return;
      }
      setLocal({ base: saved, value: data.my_note ?? "" });
      setEditing(false);
    } catch {
      setError("Gagal menyimpan catatan — cek koneksi");
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return (
      <div className="mx-4 md:mx-5 mb-3 mt-1 rounded-xl border border-violet-300 dark:border-violet-500/40 bg-violet-50/60 dark:bg-violet-500/10 p-2.5">
        <textarea
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setEditing(false);
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save();
          }}
          rows={2}
          maxLength={1000}
          placeholder="Tulis catatan kamu untuk order ini..."
          className="w-full bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-900 dark:text-white resize-y focus:outline-none focus:border-violet-500"
        />
        {error && <p className="mt-1.5 text-[11px] text-rose-600 dark:text-rose-400">{error}</p>}
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-[10px] text-slate-400 hidden sm:inline">Ctrl+Enter simpan · Esc batal</span>
          <div className="flex gap-2 ml-auto">
            <button
              type="button"
              onClick={() => setEditing(false)}
              disabled={saving}
              className="px-3 py-1.5 rounded-lg text-xs font-bold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-violet-600 hover:bg-violet-500 transition disabled:opacity-50 flex items-center gap-1.5"
            >
              <i className={`fa-solid ${saving ? "fa-spinner fa-spin" : "fa-check"} text-[10px]`}></i>
              Simpan
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={startEdit}
      title={current ? "Klik untuk ubah catatan" : "Klik untuk tambah catatan"}
      className={`group/note mx-4 md:mx-5 mb-3 mt-1 w-[calc(100%-2rem)] md:w-[calc(100%-2.5rem)] text-left px-3.5 py-2.5 rounded-xl border flex items-start gap-2 text-sm transition active:scale-[0.99] ${
        current
          ? "bg-violet-50 dark:bg-violet-500/10 border-violet-100 dark:border-violet-500/20 text-violet-800 dark:text-violet-200 hover:border-violet-300 dark:hover:border-violet-500/40"
          : "border-dashed border-slate-300 dark:border-slate-700 text-slate-400 dark:text-slate-500 hover:border-violet-400 hover:text-violet-500 dark:hover:text-violet-400"
      }`}
    >
      <i className={`fa-regular fa-note-sticky text-xs mt-1 shrink-0`}></i>
      <span className={`flex-1 min-w-0 whitespace-pre-line wrap-break-word ${current ? "" : "italic"}`}>
        {current || "Tambah catatan..."}
      </span>
      <i className="fa-solid fa-pen text-[10px] mt-1 shrink-0 opacity-50 group-hover/note:opacity-100 transition"></i>
    </button>
  );
}

function CopyOrderId({ value }: { value: string }) {
  const { state, copy } = useCopyFeedback();
  return (
    <button
      type="button"
      onClick={() => copy(value)}
      title="Salin nomor pesanan"
      className={`max-w-full inline-flex items-center gap-1.5 px-2 py-0.5 -ml-2 rounded-md font-mono text-[13px] font-bold transition-all duration-150 active:scale-95 active:bg-violet-100 dark:active:bg-violet-500/20 ${
        state === "copied"
          ? "text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10"
          : state === "failed"
            ? "text-rose-600 dark:text-rose-400"
            : "text-violet-600 dark:text-violet-400 hover:bg-violet-50 dark:hover:bg-violet-500/10"
      }`}
    >
      <span className="truncate">{value}</span>
      <i
        className={`text-[11px] shrink-0 ${
          state === "copied" ? "fa-solid fa-check copy-pop" : state === "failed" ? "fa-solid fa-xmark" : "fa-regular fa-copy"
        }`}
      ></i>
      {state === "copied" && <span className="font-sans text-[11px] shrink-0">Tersalin</span>}
    </button>
  );
}

function Chip({ icon, children }: { icon?: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 px-2.5 py-1 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700/50">
      {icon && <i className={`${icon} text-[11px]`}></i>}
      {children}
    </span>
  );
}

// ══════════════════════════════════════════════════════════════
// CARD
// ══════════════════════════════════════════════════════════════

type Props = {
  order: JokiOrder;
  now: number;
  isProcessing: boolean;
  isStarting: boolean;
  isChecked: boolean;
  isDeleting: boolean;
  editingUsername: { orderId: number; value: string } | null;
  ramAccounts: RamAccount[];
  loadingAccounts: boolean;
  setEditingUsername: (val: { orderId: number; value: string } | null) => void;
  fetchRamAccounts: () => void;
  updateOrderUsername: (orderId: number, username: string) => void;
  handleCompleteOrder: (order: JokiOrder) => void;
  handleStartProgressOrder: (order: JokiOrder) => void;
  handleForceDelete: (order: JokiOrder) => void;
  isUsernameUsedInOtherCards: (username: string, currentOrderId: number) => boolean;
  /** Minta bot ambil ulang data order dari link Itemku */
  handleRefetchOrder?: (order: JokiOrder) => void;
  isRefetching?: boolean;
  /** Akun di RAM + pemetaan game (tombol Join Game) */
  ramInfo?: RamInfo;
};

export default function JokiOrderCard({
  order,
  now,
  isProcessing,
  isStarting,
  isChecked,
  isDeleting,
  editingUsername,
  ramAccounts,
  loadingAccounts,
  setEditingUsername,
  fetchRamAccounts,
  updateOrderUsername,
  handleCompleteOrder,
  handleStartProgressOrder,
  handleForceDelete,
  isUsernameUsedInOtherCards,
  handleRefetchOrder,
  isRefetching = false,
  ramInfo,
}: Props) {
  const toast = useToast();
  const isCompletedByBot = isDoneByBot(order);
  const isProgress = isProgressOrder(order);
  const isFailed = order.bot_process_failed === true && !isCompletedByBot;
  const isEditing = editingUsername?.orderId === order.id;

  // ── Ambil ulang data dari Itemku ────────────────────────────
  const isIncomplete = !hasText(order.product) || !hasText(order.roblox_username) || !hasText(order.buyer_name);
  const refetchPending = isRefetching || order.bot_refetch_requested === true;
  const canRefetch = !!order.detail_url && !isCompletedByBot && !!handleRefetchOrder;
  const showRefetch = canRefetch && (isIncomplete || refetchPending);

  // ── Jadwal ──────────────────────────────────────────────────
  let daysLeft: number | null = null;
  if (order.estimated_end_at) {
    const end = new Date(order.estimated_end_at);
    end.setHours(0, 0, 0, 0);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    daysLeft = Math.round((end.getTime() - today.getTime()) / 86400000);
  }
  const isToday = daysLeft === 0;
  const status = getStatus(order, { isChecked, isProgress, daysLeft });

  // ── Progress egg ────────────────────────────────────────────
  const displayTarget =
    order.target_unit && order.target_unit !== "Joki" ? order.target_unit : order.target_count?.toString() ?? "0";

  const progressPct = (() => {
    let realTarget = order.target_count || 1;
    if (order.target_unit && order.target_unit !== "Joki") {
      const match = order.target_unit.match(/^(\d+(?:\.\d+)?)([TBMK]?)$/i);
      if (match) {
        const suffix = match[2].toUpperCase();
        const mult = suffix === "T" ? 1e12 : suffix === "B" ? 1e9 : suffix === "M" ? 1e6 : suffix === "K" ? 1e3 : 1;
        realTarget = parseFloat(match[1]) * mult;
      }
    }
    return Math.min(100, ((order.progress_count ?? 0) / realTarget) * 100);
  })();

  // ── Countdown ───────────────────────────────────────────────
  // Akun bermasalah (terputus/crash/macet) → waktu dijeda: hitung mundur berhenti di awal masalah.
  const paused = isJokiPaused(order);
  const cdNow = effectiveNow(order, now);
  const remaining = order.estimated_end_at ? Math.max(0, new Date(order.estimated_end_at).getTime() - cdNow) : 0;
  const countdownText = (() => {
    if (!order.estimated_end_at) return "";
    if (remaining === 0 && !paused) return "Segera selesai";
    const h = Math.floor(remaining / 3600000);
    const m = Math.floor((remaining % 3600000) / 60000);
    const s = Math.floor((remaining % 60000) / 1000);
    return `${h > 0 ? h + ":" : ""}${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  })();
  const countdownPct = (() => {
    if (!order.estimated_end_at || !order.created_at) return 0;
    const start = new Date(order.created_at).getTime();
    const end = new Date(order.estimated_end_at).getTime();
    if (end <= start) return 100;
    return Math.min(100, Math.max(0, ((cdNow - start) / (end - start)) * 100));
  })();

  const game = gameFromTitle(order.product);

  // ── Klik card → buka status order di halaman queue ─────────
  const router = useRouter();
  const queueHref = `/queue/${encodeURIComponent(order.order_id.replace(/\s*\([A-Z]{2}\)\s*$/, "").trim())}`;
  const canOpenQueue = !isEditing && !isDeleting && !isProcessing;

  const handleCardClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!canOpenQueue) return;
    // Klik tombol, link, atau kolom isian di dalam card → jangan pindah halaman
    const target = e.target as HTMLElement;
    if (target.closest("button, a, input, select, textarea, label, [data-no-card-nav]")) return;
    // Lagi blok/seleksi teks (misalnya mau copy) → jangan pindah halaman
    if (window.getSelection()?.toString()) return;
    if (e.ctrlKey || e.metaKey) {
      window.open(queueHref, "_blank", "noopener");
      return;
    }
    router.push(queueHref);
  };

  const handleCardKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!canOpenQueue || e.target !== e.currentTarget) return;
    if (e.key === "Enter") router.push(queueHref);
  };

  const submitUsername = () => {
    if (!editingUsername) return;
    const trimmed = editingUsername.value.trim();
    if (isUsernameUsedInOtherCards(trimmed, order.id)) {
      toast.warning(`Username "${trimmed}" sudah dipakai di card lain`);
      return;
    }
    updateOrderUsername(order.id, trimmed);
  };

  return (
    <div
      tabIndex={canOpenQueue ? 0 : -1}
      title={canOpenQueue ? "Klik untuk lihat status order di Jokian Queue" : undefined}
      onClick={handleCardClick}
      onKeyDown={handleCardKeyDown}
      className={`bg-white dark:bg-slate-900/60 border rounded-2xl overflow-hidden transition-all duration-300 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/60 ${
        canOpenQueue ? "cursor-pointer hover:-translate-y-0.5 hover:shadow-lg hover:shadow-violet-500/5" : ""
      } ${
        isDeleting
          ? "opacity-0 scale-90 -translate-x-8 blur-sm"
          : isProcessing
          ? "opacity-0 scale-95 blur-sm pointer-events-none"
          : isCompletedByBot
          ? "border-emerald-300 dark:border-emerald-500/40 opacity-70"
          : isFailed
          ? "border-rose-300 dark:border-rose-500/40"
          : isToday
          ? "border-amber-300 dark:border-amber-500/30 shadow-[0_0_15px_rgba(245,158,11,0.15)]"
          : "border-slate-200 dark:border-slate-800 hover:border-violet-300 dark:hover:border-violet-500/40"
      }`}
    >
      {/* ═══ HEADER: status · nomor · masuk ═══ */}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-4 px-4 md:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800/80">
        <div>
          <Label>Status</Label>
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${status.className}`}>
            <i className={`fa-solid ${status.icon} text-[10px]`}></i>
            {status.label}
          </span>
        </div>

        <div className="min-w-0">
          <Label>Nomor pesanan</Label>
          <CopyOrderId value={order.order_id} />
        </div>

        <div>
          <Label>Masuk</Label>
          <p className="text-sm text-slate-700 dark:text-slate-300">{formatDateTime(order.created_at)}</p>
        </div>
      </div>

      {/* ═══ BODY: produk | pembeli & akun ═══ */}
      <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        {/* Produk */}
        <div className="px-4 md:px-5 py-4 md:border-r border-b md:border-b-0 border-slate-200 dark:border-slate-800/80">
          <h4
            className={`font-extrabold text-base leading-snug ${
              isCompletedByBot ? "text-slate-400 dark:text-slate-500 line-through" : "text-slate-900 dark:text-white"
            }`}
          >
            {order.product || "Produk tidak diketahui"}
          </h4>
          {game && <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">{game}</p>}
          <div className="flex flex-wrap gap-2 mt-3">
            <Chip icon={isProgress ? "fa-solid fa-egg" : "fa-solid fa-hourglass-half"}>
              {isProgress ? "Progress" : "Countdown"}
            </Chip>
            {hasText(order.quantity) && <Chip>{order.quantity}</Chip>}
          </div>
        </div>

        {/* Pembeli & akun */}
        <div className="px-4 md:px-5 py-4 grid grid-cols-2 gap-4">
          <div className="min-w-0">
            <Label>Pembeli</Label>
            <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
              {hasText(order.buyer_name) ? order.buyer_name : "-"}
            </p>
            {order.detail_url && (
              <a
                href={order.detail_url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-violet-600 dark:text-violet-400 hover:underline"
              >
                <i className="fa-regular fa-comment text-[11px]"></i>
                Hubungi pembeli
              </a>
            )}
          </div>

          <div className="min-w-0">
            <Label>Username Roblox</Label>
            <div className="flex items-center gap-1.5">
              <p className="font-mono text-sm font-semibold text-slate-900 dark:text-white truncate">
                {order.roblox_username || "-"}
              </p>
              <button
                onClick={() => {
                  setEditingUsername({ orderId: order.id, value: order.roblox_username || "" });
                  fetchRamAccounts();
                }}
                className="w-6 h-6 shrink-0 rounded-md text-slate-400 hover:text-violet-600 dark:hover:text-violet-400 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center transition"
                title="Edit username"
              >
                <i className="fa-solid fa-pen text-[10px]"></i>
              </button>
            </div>
            {order.roblox_username && <CopyLink value={order.roblox_username} />}
          </div>
        </div>
      </div>

      {/* ═══ EDIT USERNAME (dropdown akun RAM) ═══ */}
      {isEditing && editingUsername && (
        <div className="px-4 md:px-5 pb-4 space-y-2">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={editingUsername.value}
              onChange={(e) => setEditingUsername({ orderId: order.id, value: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter") submitUsername();
                else if (e.key === "Escape") setEditingUsername(null);
              }}
              autoFocus
              placeholder="Ketik atau pilih dari daftar akun..."
              className="bg-slate-50 dark:bg-slate-950 border border-violet-500 rounded-lg px-3 py-1.5 text-sm font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500/50 min-w-0 flex-1"
            />
            <button
              onClick={submitUsername}
              className="w-8 h-8 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white flex items-center justify-center transition shrink-0"
              title="Simpan"
            >
              <i className="fa-solid fa-check text-xs"></i>
            </button>
            <button
              onClick={() => setEditingUsername(null)}
              className="w-8 h-8 rounded-lg bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-300 flex items-center justify-center transition shrink-0"
              title="Batal"
            >
              <i className="fa-solid fa-xmark text-xs"></i>
            </button>
          </div>

          {loadingAccounts ? (
            <div className="space-y-1.5" aria-busy="true" aria-label="Memuat akun dari RAM">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-8 w-full rounded-lg" />
              ))}
            </div>
          ) : ramAccounts.length > 0 ? (
            <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg max-h-48 overflow-y-auto custom-scrollbar">
              <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 px-2 py-1 border-b border-slate-200 dark:border-slate-800 uppercase tracking-wider">
                Akun di RAM ({ramAccounts.length})
              </div>
              {ramAccounts.map((acc) => {
                const isUsed = isUsernameUsedInOtherCards(acc.Username, order.id);
                const isCurrent = acc.Username.toLowerCase() === editingUsername.value.toLowerCase();
                return (
                  <button
                    key={acc.UserID}
                    onClick={() => {
                      if (isUsed) return;
                      setEditingUsername({ orderId: order.id, value: acc.Username });
                    }}
                    disabled={isUsed}
                    className={`w-full text-left px-2 py-1.5 text-xs flex items-center justify-between gap-2 transition border-b border-slate-100 dark:border-slate-800/50 last:border-0 ${
                      isUsed
                        ? "text-slate-400 dark:text-slate-600 cursor-not-allowed bg-slate-100/50 dark:bg-slate-900/30"
                        : isCurrent
                        ? "bg-violet-100 dark:bg-violet-500/20 text-violet-700 dark:text-violet-300 font-bold"
                        : "text-slate-700 dark:text-slate-300 hover:bg-violet-50 dark:hover:bg-violet-500/10 cursor-pointer"
                    }`}
                  >
                    <span className="truncate font-mono">{acc.Username}</span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      {isUsed && (
                        <span className="text-[9px] font-bold bg-rose-100 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400 px-1.5 py-0.5 rounded">
                          DIPAKAI
                        </span>
                      )}
                      {acc.Alias && (
                        <span className="text-[10px] text-slate-400 dark:text-slate-500 truncate max-w-20">{acc.Alias}</span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="text-[11px] text-slate-500 dark:text-slate-400 italic px-2">
              Tidak ada akun di RAM atau gagal load.
            </div>
          )}
        </div>
      )}

      {/* ═══ PROGRESS / COUNTDOWN ═══ */}
      {(isProgress || order.estimated_end_at) && !isCompletedByBot && (
        <div className="px-4 md:px-5 py-3 border-t border-slate-200 dark:border-slate-800/80 space-y-2">
          {isProgress ? (
            <>
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <i className="fa-solid fa-egg text-violet-500 dark:text-violet-400"></i>
                  Progress {(order.progress_keyword || "Egg").toUpperCase()}
                </span>
                <span className="font-mono font-black text-sm text-violet-600 dark:text-violet-400">
                  {formatShortNumber(order.progress_count ?? 0)} / {displayTarget}
                </span>
              </div>
              <div className="w-full h-2 bg-slate-100 dark:bg-slate-950 rounded-full overflow-hidden border border-slate-200 dark:border-slate-800">
                <div className="h-full bg-linear-to-r from-violet-500 to-indigo-500 transition-all duration-500" style={{ width: `${progressPct}%` }} />
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between text-xs">
                <span
                  className={`font-mono font-bold flex items-center gap-1.5 ${
                    paused
                      ? "text-sky-600 dark:text-sky-400"
                      : remaining === 0
                        ? "text-rose-500 dark:text-rose-400"
                        : "text-amber-600 dark:text-amber-400"
                  }`}
                  title={paused ? "Akun sedang bermasalah — waktu joki dijeda sampai akun masuk game lagi" : undefined}
                >
                  <i className={paused ? "fa-solid fa-pause" : "fa-regular fa-clock"}></i>
                  {paused ? "Dijeda" : "Sisa"} {countdownText}
                </span>
                <span className="font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                  <i className="fa-solid fa-flag-checkered"></i>
                  {paused ? (
                    "Mundur selama dijeda"
                  ) : (
                    <>
                      Selesai{" "}
                      {new Date(order.estimated_end_at!).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" })} WIB
                    </>
                  )}
                </span>
              </div>
              <div className="w-full h-2 bg-slate-100 dark:bg-slate-950 rounded-full overflow-hidden border border-slate-200 dark:border-slate-800">
                <div
                  className={`h-full transition-all duration-1000 ${paused ? "bg-sky-400" : "bg-linear-to-r from-amber-400 to-amber-500"}`}
                  style={{ width: `${countdownPct}%` }}
                />
              </div>
            </>
          )}
        </div>
      )}

      {/* ═══ CATATAN SAYA (bisa diedit, bukan dari Itemku) ═══ */}
      {/* Tetap tampil walaupun card sudah pudar (selesai bot) */}
      <RfSlot order={order} />
      {!isCompletedByBot && <RamJoin order={order} ram={ramInfo} />}
      <JoinShot order={order} />
      <KaitunPanel order={order} now={now} />
      <MyNote order={order} />

      {/* ═══ BOT SEDANG PROSES ═══ */}
      {isChecked && (
        <div className="px-4 md:px-5 py-3 border-t border-violet-200 dark:border-violet-500/20">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold text-violet-600 dark:text-violet-400 flex items-center gap-1.5">
              <i className="fa-solid fa-robot text-[10px]"></i>
              Bot sedang memproses order...
            </span>
            <i className="fa-solid fa-circle-notch fa-spin text-[10px] text-violet-600 dark:text-violet-400"></i>
          </div>
          <div className="w-full h-2 bg-slate-100 dark:bg-slate-950 rounded-full overflow-hidden border border-slate-200 dark:border-slate-800 relative">
            <div
              className="absolute inset-y-0 bg-linear-to-r from-violet-500 to-indigo-500 rounded-full"
              style={{ animation: "indeterminate 1.5s ease-in-out infinite" }}
            />
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-2">
            {order.manual_complete_at && now - new Date(order.manual_complete_at).getTime() > 60_000
              ? `Sudah ${Math.floor((now - new Date(order.manual_complete_at).getTime()) / 60_000)} menit. `
              : ""}
            Loading ini tetap tampil sampai bot selesai (card memudar). Kalau bot gagal, tombol &quot;Hapus paksa&quot; muncul.
            {order.manual_complete_at && now - new Date(order.manual_complete_at).getTime() > 5 * 60_000 && (
              <span className="block mt-1 font-semibold text-amber-600 dark:text-amber-400">
                Lebih lama dari biasanya — pastikan bot Itemku (login_once) sedang jalan.
              </span>
            )}
          </p>
        </div>
      )}

      {/* ═══ BOT GAGAL ═══ */}
      {isFailed && (
        <div className="mx-4 md:mx-5 mb-3 flex items-start gap-2 p-2.5 rounded-lg bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20">
          <i className="fa-solid fa-triangle-exclamation text-rose-600 dark:text-rose-400 text-xs mt-0.5 shrink-0"></i>
          <div className="min-w-0">
            <p className="text-[11px] font-bold text-rose-700 dark:text-rose-300">Bot gagal proses order ini</p>
            <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-0.5">
              {order.bot_failed_reason || "Order nggak ketemu di Itemku"}
            </p>
          </div>
        </div>
      )}

      {/* ═══ AMBIL ULANG DATA: status ═══ */}
      {canRefetch && refetchPending && (
        <div className="mx-4 md:mx-5 mb-3 flex items-start gap-2 p-2.5 rounded-lg bg-violet-50 dark:bg-violet-500/10 border border-violet-200 dark:border-violet-500/20">
          <i className="fa-solid fa-circle-notch fa-spin text-violet-600 dark:text-violet-400 text-xs mt-0.5 shrink-0"></i>
          <p className="text-[11px] text-violet-700 dark:text-violet-300">
            Bot sedang mengambil ulang data dari Itemku. Card akan terisi otomatis setelah selesai (biasanya kurang dari 1 menit).
          </p>
        </div>
      )}
      {canRefetch && !refetchPending && order.bot_refetch_error && (
        <div className="mx-4 md:mx-5 mb-3 flex items-start gap-2 p-2.5 rounded-lg bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20">
          <i className="fa-solid fa-triangle-exclamation text-rose-600 dark:text-rose-400 text-xs mt-0.5 shrink-0"></i>
          <div className="min-w-0">
            <p className="text-[11px] font-bold text-rose-700 dark:text-rose-300">Gagal mengambil ulang data</p>
            <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-0.5">{order.bot_refetch_error}</p>
          </div>
        </div>
      )}

      {/* ═══ FOOTER: pendapatan + aksi ═══ */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 md:px-5 py-3.5 border-t border-slate-200 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-950/30">
        <div>
          <Label>Total pendapatan</Label>
          <p className="text-base font-black text-amber-600 dark:text-amber-400">
            {order.total_income ? formatRupiah(order.total_income) : "-"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {showRefetch && (
            <button
              onClick={() => handleRefetchOrder?.(order)}
              disabled={refetchPending}
              title="Bot membuka link Itemku pesanan ini dan mengisi ulang datanya"
              className="px-3.5 py-2 rounded-xl text-xs font-bold text-violet-700 dark:text-violet-300 border border-violet-300 dark:border-violet-500/40 hover:bg-violet-50 dark:hover:bg-violet-500/10 disabled:opacity-60 disabled:cursor-wait transition flex items-center gap-1.5"
            >
              <i className={`fa-solid fa-rotate-right text-[11px] ${refetchPending ? "fa-spin" : ""}`}></i>
              {refetchPending ? "Mengambil data..." : "Ambil ulang data"}
            </button>
          )}

          {order.detail_url && (
            <a
              href={order.detail_url}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition flex items-center gap-1.5"
            >
              <i className="fa-solid fa-arrow-up-right-from-square text-[11px]"></i>
              Buka di Itemku
            </a>
          )}

          {order.queue_status === "waiting_confirm" && order.order_type === "progress" && !isCompletedByBot && (
            <button
              onClick={() => handleStartProgressOrder(order)}
              disabled={isStarting}
              className="px-3.5 py-2 rounded-xl text-xs font-bold text-violet-700 dark:text-violet-300 border border-violet-300 dark:border-violet-500/40 hover:bg-violet-50 dark:hover:bg-violet-500/10 disabled:opacity-50 transition flex items-center gap-1.5"
            >
              <i className={`fa-solid ${isStarting ? "fa-spinner fa-spin" : "fa-play"} text-[11px]`}></i>
              {isStarting ? "Memulai..." : "Mulai orderan"}
            </button>
          )}

          {isFailed ? (
            <button
              onClick={() => handleForceDelete(order)}
              disabled={isProcessing}
              className="px-4 py-2 rounded-xl text-xs font-extrabold text-white bg-linear-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 disabled:opacity-50 shadow-lg shadow-rose-600/30 transition flex items-center gap-1.5"
            >
              <i className="fa-solid fa-trash-can text-[11px]"></i>
              Hapus paksa
            </button>
          ) : isChecked ? (
            <span className="px-4 py-2 rounded-xl text-xs font-extrabold text-blue-700 dark:text-blue-300 bg-blue-100 dark:bg-blue-500/15 flex items-center gap-1.5">
              <i className="fa-solid fa-circle-notch fa-spin text-[11px]"></i>
              Bot memproses
            </span>
          ) : isCompletedByBot ? (
            <button
              onClick={() => handleCompleteOrder(order)}
              disabled={isProcessing}
              className="px-4 py-2 rounded-xl text-xs font-extrabold text-white bg-linear-to-r from-emerald-600 to-green-600 hover:from-emerald-500 hover:to-green-500 disabled:opacity-50 shadow-lg shadow-emerald-600/30 transition flex items-center gap-1.5"
            >
              <i className="fa-solid fa-broom text-[11px]"></i>
              Hapus dari daftar
            </button>
          ) : (
            <button
              onClick={() => handleCompleteOrder(order)}
              disabled={isProcessing}
              className="px-4 py-2 rounded-xl text-xs font-extrabold text-white bg-linear-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 disabled:opacity-50 shadow-lg shadow-violet-600/30 transition flex items-center gap-1.5"
            >
              <i className="fa-solid fa-check text-[11px]"></i>
              Joki selesai
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
