"use client";
// Balasan otomatis chat non-order (bot jual item tokoku-bot). Pengaturan disimpan bersama pengaturan Jual Item;
// bot memakai aturan kata kunci (tanpa AI). Daftar "pesan belum terjawab" dikirim bot lewat status (state.auto_reply).

export type ARRule = { name: string; match: string; reply: string };
export type ARConfig = {
  enabled: boolean;
  quiet_hours: number;
  cooldown_min: number;
  fallback_enabled: boolean;
  fallback: string;
  fallback_hours: number;
  stock_ready: string;
  stock_empty: string;
  stock_unknown: string;
  rules: ARRule[];
};
export type ARUnanswered = { t: number; conv: string; buyer: string; text: string; product?: string; why?: string };
export type ARState = { cfg?: Partial<ARConfig>; defaults?: Partial<ARConfig>; unanswered?: ARUnanswered[]; error?: string };

const FALLBACK_DEFAULTS: ARConfig = {
  enabled: false,
  quiet_hours: 24,
  cooldown_min: 30,
  fallback_enabled: true,
  fallback: "Halo kak, pesannya sudah kami terima 🙏 Admin akan membalas secepatnya.",
  fallback_hours: 6,
  stock_ready: "Ready kak ✅ {produk} masih tersedia (cukup untuk {stok}x beli). Silakan langsung order, dikirim otomatis 🙏",
  stock_empty: "Mohon maaf kak, stok {produk} sedang kosong 🙏 Sedang kami isi ulang.",
  stock_unknown: "Untuk cek stok, buka halaman produknya kak — kalau masih bisa dibeli berarti ready 🙏",
  rules: [],
};

export function initialAR(saved: unknown, st: ARState | undefined): ARConfig {
  const s = saved && typeof saved === "object" ? (saved as Partial<ARConfig>) : {};
  return { ...FALLBACK_DEFAULTS, ...(st?.defaults || {}), ...(st?.cfg || {}), ...s } as ARConfig;
}

export default function AutoReplyCard({
  value,
  set,
  state,
  card,
  input,
  label,
  Toggle,
}: {
  value: ARConfig;
  set: (v: ARConfig) => void;
  state?: ARState;
  card: string;
  input: string;
  label: string;
  Toggle: (p: { on: boolean; set: (v: boolean) => void; text: string; hint?: string }) => React.ReactElement;
}) {
  const v = value;
  const up = (patch: Partial<ARConfig>) => set({ ...v, ...patch });
  const setRule = (i: number, patch: Partial<ARRule>) => up({ rules: v.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const num = (s: string, d: number) => {
    const n = parseInt(s);
    return Number.isFinite(n) ? Math.max(0, n) : d;
  };
  const unanswered = state?.unanswered || [];

  return (
    <div className={card}>
      <h3 className="font-bold flex items-center gap-2">
        <i className="fa-solid fa-reply text-sky-500"></i> Balasan otomatis chat non-order
      </h3>
      <p className="text-xs text-slate-500 -mt-2">
        Membalas chat dari orang yang belum order (item maupun joki) memakai aturan kata kunci, tanpa AI dan tanpa biaya. Bahasa chat dikenali
        (gk, onnn, redy; sapaan bang/kak/min diabaikan). Tidak membalas chat yang terkait order, pembeli dengan order aktif, atau percakapan yang
        baru dibalas toko / penjoki. Isian: {"{produk}"} = produk yang dibuka pembeli, {"{stok}"} = berapa kali bisa dibeli dari isi tas akun stok,{" "}
        {"{stok_kalimat}"} = kalimat stok otomatis.
      </p>
      <Toggle on={v.enabled} set={(x) => up({ enabled: x })} text="Balas otomatis" hint="Mati = tidak ada balasan otomatis untuk chat non-order." />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <span className={label}>Jangan balas kalau toko baru chat (jam)</span>
          <input className={input} inputMode="numeric" value={String(v.quiet_hours)} onChange={(e) => up({ quiet_hours: num(e.target.value, 24) })} />
          <span className="text-[11px] text-slate-500">Kamu, staff, penjoki, atau pesan order mengirim pesan di percakapan itu dalam sekian jam → tidak dibalas.</span>
        </div>
        <div>
          <span className={label}>Jeda aturan yang sama (menit)</span>
          <input className={input} inputMode="numeric" value={String(v.cooldown_min)} onChange={(e) => up({ cooldown_min: num(e.target.value, 30) || 1 })} />
          <span className="text-[11px] text-slate-500">Orang yang sama tidak dibalas aturan yang sama lagi dalam jeda ini.</span>
        </div>
      </div>

      <div className="space-y-2">
        <span className={label}>Aturan (dicek dari atas; kata kunci dipisah koma)</span>
        {v.rules.map((r, i) => (
          <div key={i} className="grid grid-cols-1 md:grid-cols-[150px_1fr_1.3fr_auto] gap-2 items-start">
            <input className={input} placeholder="Nama aturan" value={r.name} onChange={(e) => setRule(i, { name: e.target.value })} />
            <textarea className={input} rows={2} placeholder="kata kunci, pisahkan koma" value={r.match} onChange={(e) => setRule(i, { match: e.target.value })} />
            <textarea className={input} rows={2} placeholder="Balasan" value={r.reply} onChange={(e) => setRule(i, { reply: e.target.value })} />
            <button
              type="button"
              onClick={() => up({ rules: v.rules.filter((_, j) => j !== i) })}
              className="px-3 py-2 rounded-xl text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10"
              title="Hapus aturan"
            >
              <i className="fa-solid fa-trash"></i>
            </button>
          </div>
        ))}
        <div className="flex flex-wrap gap-4">
          <button type="button" onClick={() => up({ rules: [...v.rules, { name: "", match: "", reply: "" }] })} className="text-xs font-bold text-violet-600 dark:text-violet-400 flex items-center gap-1.5">
            <i className="fa-solid fa-plus"></i> Tambah aturan
          </button>
          {state?.defaults?.rules && (
            <button type="button" onClick={() => up({ rules: state.defaults?.rules || [] })} className="text-xs font-bold text-slate-500 flex items-center gap-1.5">
              <i className="fa-solid fa-rotate-left"></i> Kembalikan aturan bawaan
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div>
          <span className={label}>Kalimat stok: ready</span>
          <textarea className={input} rows={3} value={v.stock_ready} onChange={(e) => up({ stock_ready: e.target.value })} />
        </div>
        <div>
          <span className={label}>Kalimat stok: kosong</span>
          <textarea className={input} rows={3} value={v.stock_empty} onChange={(e) => up({ stock_empty: e.target.value })} />
        </div>
        <div>
          <span className={label}>Kalimat stok: tidak diketahui</span>
          <textarea className={input} rows={3} value={v.stock_unknown} onChange={(e) => up({ stock_unknown: e.target.value })} />
        </div>
      </div>

      <Toggle
        on={v.fallback_enabled}
        set={(x) => up({ fallback_enabled: x })}
        text="Balasan default"
        hint="Untuk pesan yang tidak cocok dengan aturan mana pun. Pesannya juga dicatat di daftar belum terjawab di bawah."
      />
      <div className="grid grid-cols-1 sm:grid-cols-[1fr_200px] gap-4">
        <div>
          <span className={label}>Isi balasan default</span>
          <textarea className={input} rows={2} value={v.fallback} onChange={(e) => up({ fallback: e.target.value })} />
        </div>
        <div>
          <span className={label}>Paling sering (jam per orang)</span>
          <input className={input} inputMode="numeric" value={String(v.fallback_hours)} onChange={(e) => up({ fallback_hours: num(e.target.value, 6) || 1 })} />
        </div>
      </div>

      <div>
        <span className={label}>Pesan belum terjawab (tidak cocok aturan, terbaru di atas)</span>
        {state?.error && <p className="text-xs text-rose-600">Bot: {state.error}</p>}
        {!unanswered.length ? (
          <p className="text-xs text-slate-500">Belum ada.</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {unanswered.map((u, i) => (
              <li key={i} className="py-2 flex items-center gap-3 text-sm">
                <span className="text-[11px] text-slate-400 w-24 shrink-0">
                  {new Date(u.t * 1000).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                </span>
                <span className="flex-1 min-w-0 break-words">
                  {u.text}
                  {u.product ? <span className="text-xs text-slate-500"> · {u.product}</span> : null}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    up({
                      rules: [
                        ...v.rules,
                        { name: "", match: u.text.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim(), reply: "" },
                      ],
                    })
                  }
                  className="text-xs font-bold text-violet-600 dark:text-violet-400 shrink-0"
                >
                  Jadikan aturan
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
