"use client";

// Game Roblox — peta nama game di judul produk Itemku → Place ID, dipakai tombol & join otomatis lewat RAM.
import { useEffect, useMemo, useState } from "react";
import { useToast } from "@/app/components/ToastProvider";
import { SkeletonList } from "@/app/components/Skeleton";
import { useConfirmAsync } from "@/app/components/ConfirmDialog";
import type { RobloxGame } from "@/lib/ramJoinShared";

type Draft = { name: string; place_id: string; aliases: string };

const toDraft = (g?: RobloxGame): Draft => ({
  name: g?.name ?? "",
  place_id: g ? String(g.place_id) : "",
  aliases: g ? g.aliases.join(", ") : "",
});
const splitAliases = (s: string) =>
  s.split(",").map((a) => a.trim()).filter(Boolean);

const inputCls =
  "w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500/40 focus:border-violet-500";

export default function GameRobloxPage() {
  const toast = useToast();
  const { confirm, confirmDialog } = useConfirmAsync();
  const [games, setGames] = useState<RobloxGame[] | null>(null);
  const [ram, setRam] = useState<{ fresh: boolean; seenAt: string | null; count: number } | null>(null);
  const [adding, setAdding] = useState<Draft>(toDraft());
  const [editing, setEditing] = useState<{ id: number; draft: Draft } | null>(null);
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");

  const load = () =>
    fetch("/api/ram/status", { cache: "no-store" })
      .then((res) => res.json())
      .catch(() => ({}))
      .then((d) => {
        if (d.success) {
          setGames(d.games);
          setRam({ fresh: !!d.ram_fresh, seenAt: d.ram_seen_at, count: (d.ram_usernames ?? []).length });
        } else {
          setGames([]);
          toast.error(d.message || "Gagal memuat daftar game");
        }
      });
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async (method: "POST" | "PATCH", draft: Draft, id?: number) => {
    if (!draft.name.trim() || !/^\d{3,20}$/.test(draft.place_id.trim())) {
      toast.warning("Isi nama game dan Place ID (angka)");
      return false;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/ram/games", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, name: draft.name, place_id: draft.place_id.trim(), aliases: splitAliases(draft.aliases) }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) {
        toast.error(d.message || "Gagal menyimpan");
        return false;
      }
      toast.success(method === "POST" ? `${d.game.name} ditambahkan` : `${d.game.name} disimpan`);
      await load();
      return true;
    } finally {
      setSaving(false);
    }
  };

  const remove = async (g: RobloxGame) => {
    const ok = await confirm({
      title: `Hapus ${g.name}?`,
      message: "Card dengan game ini tidak akan bisa join otomatis sampai dipetakan lagi.",
      variant: "danger",
      confirmText: "Hapus",
    });
    if (!ok) return;
    const res = await fetch(`/api/ram/games?id=${g.id}`, { method: "DELETE" });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.success) toast.error(d.message || "Gagal menghapus");
    else {
      toast.success(`${g.name} dihapus`);
      load();
    }
  };

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!games) return null;
    if (!q) return games;
    return games.filter(
      (g) => g.name.toLowerCase().includes(q) || String(g.place_id).includes(q) || g.aliases.some((a) => a.includes(q)),
    );
  }, [games, query]);

  return (
    <div className="p-4 md:p-8 max-w-4xl mx-auto">
      {confirmDialog}
      <h1 className="text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2.5">
        <i className="fa-solid fa-gamepad text-violet-500"></i>
        Game Roblox
      </h1>
      <p className="mt-2 text-sm text-slate-500 dark:text-slate-400 max-w-2xl">
        Nama game di bagian akhir judul produk (setelah tanda <b>|</b> terakhir) dicocokkan dengan nama atau alias di sini.
        Kalau cocok, card bisa join ke server publik game itu lewat RAM — otomatis saat mulai processing, atau lewat tombol
        Join Game.
      </p>

      {ram && (
        <div
          className={`mt-4 inline-flex items-center gap-2 text-xs font-semibold px-3 py-1.5 rounded-lg border ${
            ram.fresh
              ? "bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
              : "bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30 text-amber-700 dark:text-amber-300"
          }`}
        >
          <i className={`fa-solid ${ram.fresh ? "fa-circle-check" : "fa-triangle-exclamation"}`}></i>
          {ram.fresh
            ? `RAM terhubung — ${ram.count} akun`
            : "Belum ada kabar dari RAM di PC — join belum bisa jalan (cek bot & RAM)"}
        </div>
      )}

      {/* Tambah */}
      <section className="mt-6 bg-white dark:bg-slate-900 rounded-2xl p-4 md:p-5 border border-slate-200 dark:border-slate-800">
        <h2 className="font-bold text-slate-900 dark:text-white mb-3">Tambah game</h2>
        <div className="grid grid-cols-1 md:grid-cols-[1fr_200px] gap-3">
          <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 space-y-1">
            <span>Nama game (sama seperti di judul produk)</span>
            <input className={inputCls} value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} placeholder="Snipe For Animals" />
          </label>
          <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 space-y-1">
            <span>Place ID</span>
            <input className={`${inputCls} font-mono`} inputMode="numeric" value={adding.place_id} onChange={(e) => setAdding({ ...adding, place_id: e.target.value })} placeholder="134649509355224" />
          </label>
          <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 space-y-1 md:col-span-2">
            <span>Nama lain (pisahkan dengan koma, opsional)</span>
            <input className={inputCls} value={adding.aliases} onChange={(e) => setAdding({ ...adding, aliases: e.target.value })} placeholder="Sniper For Animals, Tembak untuk Hewan" />
          </label>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={async () => {
            if (await save("POST", adding)) setAdding(toDraft());
          }}
          className="mt-3 bg-violet-600 hover:bg-violet-500 disabled:opacity-60 text-white font-bold px-5 py-2 rounded-xl text-sm flex items-center gap-2"
        >
          <i className="fa-solid fa-plus text-xs"></i>
          Tambah game
        </button>
      </section>

      {/* Daftar */}
      <div className="mt-6 flex items-center gap-3">
        <h2 className="font-bold text-slate-900 dark:text-white flex-1">Daftar game ({games?.length ?? 0})</h2>
        <input className={`${inputCls} max-w-56`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Cari…" aria-label="Cari game" />
      </div>
      <div className="mt-3 space-y-2">
        {!shown ? (
          <SkeletonList count={5} />
        ) : shown.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center">Belum ada game. Tambahkan lewat form di atas.</p>
        ) : (
          shown.map((g) =>
            editing?.id === g.id ? (
              <div key={g.id} className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-violet-400 dark:border-violet-500/50 space-y-2">
                <div className="grid grid-cols-1 md:grid-cols-[1fr_200px] gap-2">
                  <input className={inputCls} value={editing.draft.name} onChange={(e) => setEditing({ ...editing, draft: { ...editing.draft, name: e.target.value } })} aria-label="Nama game" />
                  <input className={`${inputCls} font-mono`} inputMode="numeric" value={editing.draft.place_id} onChange={(e) => setEditing({ ...editing, draft: { ...editing.draft, place_id: e.target.value } })} aria-label="Place ID" />
                  <input className={`${inputCls} md:col-span-2`} value={editing.draft.aliases} onChange={(e) => setEditing({ ...editing, draft: { ...editing.draft, aliases: e.target.value } })} aria-label="Nama lain" placeholder="Nama lain, pisahkan dengan koma" />
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={async () => {
                      if (await save("PATCH", editing.draft, g.id)) setEditing(null);
                    }}
                    className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold px-4 py-1.5 rounded-lg text-sm"
                  >
                    Simpan
                  </button>
                  <button type="button" onClick={() => setEditing(null)} className="px-4 py-1.5 rounded-lg text-sm font-bold bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                    Batal
                  </button>
                </div>
              </div>
            ) : (
              <div key={g.id} className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 flex items-start gap-3">
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-slate-900 dark:text-white">{g.name}</p>
                  <p className="font-mono text-xs text-slate-500 dark:text-slate-400 mt-0.5">Place ID {g.place_id}</p>
                  {g.aliases.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {g.aliases.map((a) => (
                        <span key={a} className="text-[11px] px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                          {a}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <button type="button" onClick={() => setEditing({ id: g.id, draft: toDraft(g) })} aria-label={`Ubah ${g.name}`} className="w-8 h-8 rounded-lg text-slate-500 hover:text-violet-600 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center">
                  <i className="fa-solid fa-pen text-xs"></i>
                </button>
                <button type="button" onClick={() => remove(g)} aria-label={`Hapus ${g.name}`} className="w-8 h-8 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 flex items-center justify-center">
                  <i className="fa-solid fa-trash text-xs"></i>
                </button>
              </div>
            ),
          )
        )}
      </div>
    </div>
  );
}
