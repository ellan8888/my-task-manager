// Pengaturan Pasar (Jual Item → Pasar): game yang dipantau, aturan pengelompokan item buatan sendiri,
// dan produk yang belum dikenali (bisa langsung dijadikan aturan). Dibaca worker Harga Pasar di PC tiap ±5 menit.
"use client";

import { useMemo, useState } from "react";
import { useToast } from "@/app/components/ToastProvider";
import { useConfirmAsync } from "@/app/components/ConfirmDialog";

export type GameStatus = {
  at?: string;
  url?: string;
  url_found?: string;
  total?: number | null;
  read?: number;
  sold?: number;
  known?: number;
  complete?: boolean;
  error?: string | null;
  tried?: string[];
};
export type MarketGame = {
  game: string;
  name: string;
  url: string | null;
  enabled: boolean;
  classifier: "chop" | "apl" | "rules";
  scan_mode: "category" | "search";
  interval_min: number;
  sort: number;
  status: GameStatus;
};
export type Rule = {
  id: number;
  game: string;
  label: string;
  keywords: string;
  exclude: string | null;
  unit_size: number;
  enabled: boolean;
  sort: number;
};
type Unknown = { product_id: number; name: string | null; shop: string | null; is_own: boolean; price: number | null; sold: number | null; url: string | null };

const CLASSIFIERS: [MarketGame["classifier"], string, string][] = [
  ["rules", "Aturan sendiri", "Hanya aturan di bawah. Cocok untuk game baru."],
  ["apl", "Katalog Anime Pixel Legends", "Hero, telur, gear (+lv) dan pet (roll, ★, shiny) dari katalog ADSI, ditambah aturan sendiri."],
  ["chop", "Data Chop a Tree", "Chocolate, P Coin, buah, buah mutasi dari data game, ditambah aturan sendiri."],
];

const SCAN_MODES: [MarketGame["scan_mode"], string, string][] = [
  ["search", "Cari per item yang kita jual", "Tiap nama dagangan Item kita dicari di kategori (seperti kolom cari Itemku). Cepat, fokus ke pesaing item kita."],
  ["category", "Seluruh kategori sampai halaman terakhir", "Semua produk di kategori dibaca. Cocok untuk item yang dijual per jumlah (Chocolate, P Coin) atau untuk melihat pasar."],
];

const rp = (n: number | null | undefined) => (n == null ? "-" : "Rp" + Math.round(n).toLocaleString("id-ID"));
const ago = (iso?: string) => {
  if (!iso) return "belum pernah";
  const d = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (d < 3600) return `${Math.max(1, Math.round(d / 60))} mnt lalu`;
  if (d < 86400) return `${Math.round(d / 3600)} jam lalu`;
  return `${Math.round(d / 86400)} hari lalu`;
};
const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9+]+/g, " ").replace(/\s+/g, " ").trim();
const words = (s: string | null | undefined) =>
  String(s || "")
    .split(",")
    .map((w) => w.trim())
    .filter(Boolean);
const has = (text: string, w: string) => {
  const n = norm(w);
  if (!n) return false;
  return new RegExp(`(?<![a-z0-9])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`).test(text);
};
/** Perkiraan di browser (cara mencocokkan sama dengan worker): kata kunci mana pun ada & tidak ada pengecualian. */
export const ruleMatches = (name: string | null, keywords: string, exclude: string | null) => {
  const t = norm(name || "");
  return words(keywords).some((k) => has(t, k)) && !words(exclude).some((x) => has(t, x));
};

/** Saran nama item dari judul produk: buang nama game, angka jumlah, dan tanda baca di ujung. */
function suggest(name: string, gameName: string) {
  let t = name.split("|")[0];
  if (gameName) t = t.replace(new RegExp(gameName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig"), " ");
  t = t
    .replace(/\broblox\b/gi, " ")
    .replace(/(^|\s)(x\s*\d+|\d+\s*x)(?=\s|$)/gi, " ")
    .replace(/^\s*[\d.,]+\s*(k|rb|jt|m)?\s+/i, "")
    .replace(/[-–—:]+\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return t.slice(0, 60);
}

const input =
  "w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-200 text-sm rounded-xl px-3 py-2 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-violet-500";
const card = "bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 md:p-5";
const btn = "px-3 py-2 rounded-xl text-xs font-bold transition disabled:opacity-40";

async function post(url: string, body: unknown, method = "POST") {
  const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: method === "DELETE" ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!j.success) throw new Error(j.message || `Gagal (HTTP ${r.status})`);
  return j;
}

// ══════════════════════════════════════════════════════════════
export default function MarketSettings({
  games,
  game,
  rules,
  listings,
  onChanged,
  onSelectGame,
}: {
  games: MarketGame[];
  game: string;
  rules: Rule[];
  listings: (Unknown & { item_key?: string | null; kind?: string | null })[];
  onChanged: () => void;
  onSelectGame: (g: string) => void;
}) {
  const cur = games.find((g) => g.game === game);
  const unknown = useMemo(
    () => listings.filter((l) => !l.item_key && !l.kind).sort((a, b) => Number(b.is_own) - Number(a.is_own) || (b.sold ?? 0) - (a.sold ?? 0)),
    [listings],
  );
  const [draft, setDraft] = useState<Partial<Rule> | null>(null);

  return (
    <div className="space-y-4">
      <GamesCard games={games} game={game} onChanged={onChanged} onSelectGame={onSelectGame} />
      {cur && (
        <RulesCard
          game={cur}
          rules={rules}
          listings={listings}
          draft={draft}
          setDraft={setDraft}
          onChanged={onChanged}
        />
      )}
      {cur && (
        <div className={card}>
          <h3 className="font-bold text-slate-800 dark:text-slate-100">Belum dikenali di {cur.name} ({unknown.length})</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Produk laku yang belum masuk item mana pun, jadi belum dibandingkan. Klik <b>Jadikan aturan</b> untuk mengelompokkannya.
          </p>
          {unknown.length === 0 ? (
            <p className="text-sm text-slate-500 mt-3">Semua produk laku sudah dikenali.</p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800 max-h-[420px] overflow-y-auto">
              {unknown.slice(0, 200).map((u) => (
                <li key={u.product_id} className="py-2 flex items-center gap-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <a href={u.url || "#"} target="_blank" rel="noopener noreferrer" className="font-medium hover:text-violet-600 line-clamp-1">
                      {u.name}
                    </a>
                    <p className="text-[11px] text-slate-500">
                      {u.is_own ? "Allan CH Store (kita)" : u.shop || "toko ?"} · {rp(u.price)} · {u.sold ?? 0} terjual
                    </p>
                  </div>
                  <button
                    onClick={() => {
                      const s = suggest(u.name || "", cur.name);
                      setDraft({ label: s, keywords: s.toLowerCase(), exclude: "", unit_size: 1 });
                      document.getElementById("rule-form")?.scrollIntoView({ behavior: "smooth", block: "center" });
                    }}
                    className={`${btn} shrink-0 bg-violet-50 dark:bg-violet-500/10 text-violet-700 dark:text-violet-300 hover:bg-violet-100`}
                  >
                    Jadikan aturan
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

// ── Game yang dipantau ─────────────────────────────────────────────────
function GamesCard({ games, game, onChanged, onSelectGame }: { games: MarketGame[]; game: string; onChanged: () => void; onSelectGame: (g: string) => void }) {
  const toast = useToast();
  const { confirm, confirmDialog } = useConfirmAsync();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState("");

  const save = async (g: Partial<MarketGame> & { game?: string }, okMsg = "Tersimpan") => {
    setBusy(g.game || "new");
    try {
      const j = await post("/api/jual-item/market/games", g);
      toast.success(okMsg);
      onChanged();
      return j.game as string;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setBusy("");
    }
  };

  const remove = async (g: MarketGame) => {
    const ok = await confirm({
      title: `Berhenti memantau ${g.name}?`,
      message: "Game dan aturannya dihapus dari daftar. Data harga yang sudah terbaca tetap tersimpan.",
      variant: "danger",
      confirmText: "Hapus",
    });
    if (!ok) return;
    try {
      await post(`/api/jual-item/market/games?game=${encodeURIComponent(g.game)}`, null, "DELETE");
      toast.success(`${g.name} dihapus`);
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className={card}>
      {confirmDialog}
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-bold text-slate-800 dark:text-slate-100">Game yang dipantau</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Worker Harga Pasar di PC membaca kategori item tiap game sesuai jedanya. Perubahan terpakai paling lambat 5 menit.
          </p>
        </div>
        {!adding && (
          <button onClick={() => setAdding(true)} className={`${btn} shrink-0 bg-violet-600 hover:bg-violet-700 text-white`}>
            <i className="fa-solid fa-plus mr-1"></i> Tambah game
          </button>
        )}
      </div>

      {adding && (
        <GameForm
          busy={busy === "new"}
          onCancel={() => setAdding(false)}
          onSave={async (g) => {
            const id = await save(g, `${g.name} ditambahkan`);
            if (id) {
              setAdding(false);
              onSelectGame(id);
            }
          }}
        />
      )}

      <ul className="mt-3 space-y-2">
        {games.map((g) => (
          <GameRow
            key={g.game}
            g={g}
            selected={g.game === game}
            busy={busy === g.game}
            onSave={(patch) => save({ game: g.game, ...patch })}
            onRemove={() => remove(g)}
            onSelect={() => onSelectGame(g.game)}
          />
        ))}
      </ul>
    </div>
  );
}

function GameStatusLine({ g }: { g: MarketGame }) {
  const s = g.status || {};
  if (!g.enabled) return <span className="text-slate-400">Tidak dipantau</span>;
  if (s.error) return <span className="text-rose-600 dark:text-rose-400">{s.error}</span>;
  if (!s.at) return <span className="text-amber-600 dark:text-amber-400">Menunggu scan pertama dari worker di PC</span>;
  return (
    <span className="text-slate-500">
      Dibaca {ago(s.at)}
      {s.read != null && ` · ${s.read} produk, ${s.sold ?? 0} laku`}
      {s.known != null && `, ${s.known} dikenali`}
    </span>
  );
}

function GameRow({
  g,
  selected,
  busy,
  onSave,
  onRemove,
  onSelect,
}: {
  g: MarketGame;
  selected: boolean;
  busy: boolean;
  onSave: (patch: Partial<MarketGame>) => void;
  onRemove: () => void;
  onSelect: () => void;
}) {
  const [edit, setEdit] = useState(false);
  if (edit)
    return (
      <li>
        <GameForm
          initial={g}
          busy={busy}
          onCancel={() => setEdit(false)}
          onSave={async (patch) => {
            await onSave(patch);
            setEdit(false);
          }}
        />
      </li>
    );
  return (
    <li
      className={`rounded-xl border px-3 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 ${
        selected ? "border-violet-300 dark:border-violet-500/40 bg-violet-50/60 dark:bg-violet-500/5" : "border-slate-200 dark:border-slate-800"
      }`}
    >
      <button onClick={onSelect} className="text-left min-w-0 flex-1">
        <p className="font-semibold text-sm text-slate-800 dark:text-slate-100">{g.name}</p>
        <p className="text-[11px] mt-0.5">
          <GameStatusLine g={g} />
        </p>
        <p className="text-[11px] text-slate-400 truncate">
          {g.scan_mode === "search" ? "cari per item kita" : "seluruh kategori"} · {CLASSIFIERS.find((c) => c[0] === g.classifier)?.[1]} · tiap{" "}
          {g.interval_min} mnt ·{" "}
          {g.url || g.status?.url_found || "link dicari otomatis dari nama"}
        </p>
      </button>
      <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer">
        <input type="checkbox" checked={g.enabled} disabled={busy} onChange={(e) => onSave({ enabled: e.target.checked })} className="accent-violet-600" />
        Pantau
      </label>
      <button onClick={() => setEdit(true)} className={`${btn} text-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-500/10`}>
        Ubah
      </button>
      <button onClick={onRemove} className={`${btn} text-slate-400 hover:text-rose-600`} aria-label={`Hapus ${g.name}`}>
        <i className="fa-solid fa-trash-can"></i>
      </button>
    </li>
  );
}

function GameForm({
  initial,
  busy,
  onSave,
  onCancel,
}: {
  initial?: MarketGame;
  busy: boolean;
  onSave: (g: Partial<MarketGame>) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial?.name || "");
  const [url, setUrl] = useState(initial?.url || "");
  const [classifier, setClassifier] = useState<MarketGame["classifier"]>(initial?.classifier || "rules");
  const [scanMode, setScanMode] = useState<MarketGame["scan_mode"]>(initial?.scan_mode || "search");
  const [interval, setInterval_] = useState(String(initial?.interval_min ?? 10));
  return (
    <div className="mt-3 rounded-xl border border-violet-200 dark:border-violet-500/30 bg-violet-50/40 dark:bg-violet-500/5 p-3 space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 space-y-1">
          <span>Nama game</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="mis. Blox Fruits" className={input} />
        </label>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 space-y-1">
          <span>Link kategori item Itemku (boleh kosong)</span>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://www.itemku.com/id/g/nama-game/item"
            className={input}
          />
        </label>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 space-y-1">
          <span>Pengenal item</span>
          <select value={classifier} onChange={(e) => setClassifier(e.target.value as MarketGame["classifier"])} className={input}>
            {CLASSIFIERS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          <span className="block font-normal text-slate-500">{CLASSIFIERS.find((c) => c[0] === classifier)?.[2]}</span>
        </label>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 space-y-1">
          <span>Cara membaca pesaing</span>
          <select value={scanMode} onChange={(e) => setScanMode(e.target.value as MarketGame["scan_mode"])} className={input}>
            {SCAN_MODES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          <span className="block font-normal text-slate-500">{SCAN_MODES.find((c) => c[0] === scanMode)?.[2]}</span>
        </label>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 space-y-1">
          <span>Baca ulang tiap (menit)</span>
          <input type="number" min={1} max={1440} value={interval} onChange={(e) => setInterval_(e.target.value)} className={input} />
        </label>
      </div>
      <p className="text-[11px] text-slate-500">
        Link kosong: worker mencari sendiri dari nama game. Kalau tidak ketemu, buka kategori item game itu di Itemku lalu tempel linknya.
      </p>
      <div className="flex gap-2">
        <button
          disabled={busy || !name.trim()}
          onClick={() => onSave({ name: name.trim(), url: url.trim(), classifier, scan_mode: scanMode, interval_min: Number(interval) || 10 })}
          className={`${btn} bg-violet-600 hover:bg-violet-700 text-white`}
        >
          {busy ? <i className="fa-solid fa-spinner fa-spin"></i> : initial ? "Simpan" : "Tambah"}
        </button>
        <button onClick={onCancel} className={`${btn} text-slate-500`}>
          Batal
        </button>
      </div>
    </div>
  );
}

// ── Aturan item ─────────────────────────────────────────────────────────
function RulesCard({
  game,
  rules,
  listings,
  draft,
  setDraft,
  onChanged,
}: {
  game: MarketGame;
  rules: Rule[];
  listings: Unknown[];
  draft: Partial<Rule> | null;
  setDraft: (r: Partial<Rule> | null) => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const { confirm, confirmDialog } = useConfirmAsync();
  const [busy, setBusy] = useState(false);

  const save = async (r: Partial<Rule>) => {
    setBusy(true);
    try {
      await post("/api/jual-item/market/rules", { ...r, game: game.game });
      toast.success("Aturan disimpan — dipakai worker paling lambat 5 menit lagi");
      setDraft(null);
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (r: Rule) => {
    const ok = await confirm({ title: `Hapus aturan ${r.label}?`, message: "Produk yang cocok kembali ke pengenal bawaan game.", variant: "danger", confirmText: "Hapus" });
    if (!ok) return;
    try {
      await post(`/api/jual-item/market/rules?id=${r.id}`, null, "DELETE");
      toast.success("Aturan dihapus");
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className={card}>
      {confirmDialog}
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-bold text-slate-800 dark:text-slate-100">Aturan item di {game.name}</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Produk yang judulnya memuat salah satu kata kunci dikelompokkan jadi satu item. Aturan dicoba lebih dulu dari pengenal bawaan, urut dari atas.
          </p>
        </div>
        {!draft && (
          <button onClick={() => setDraft({ label: "", keywords: "", exclude: "", unit_size: 1 })} className={`${btn} shrink-0 bg-violet-600 hover:bg-violet-700 text-white`}>
            <i className="fa-solid fa-plus mr-1"></i> Tambah aturan
          </button>
        )}
      </div>

      {draft && <RuleForm key={draft.id ?? `new-${draft.label}`} initial={draft} busy={busy} listings={listings} onSave={save} onCancel={() => setDraft(null)} />}

      {rules.length === 0 ? (
        <p className="text-sm text-slate-500 mt-3">Belum ada aturan sendiri{game.classifier !== "rules" ? " — semua produk dikenali dengan pengenal bawaan." : "."}</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
          {rules.map((r) => {
            const n = listings.filter((l) => ruleMatches(l.name, r.keywords, r.exclude)).length;
            return (
              <li key={r.id} className="py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <div className="min-w-0 flex-1">
                  <p className={`font-semibold ${r.enabled ? "text-slate-800 dark:text-slate-100" : "text-slate-400 line-through"}`}>
                    {r.label}{" "}
                    <span className="text-[11px] font-normal text-slate-500">
                      {r.unit_size > 1 ? `per ${r.unit_size.toLocaleString("id-ID")}` : "per buah"} · {n} produk cocok
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">
                    kata kunci: {r.keywords}
                    {r.exclude ? ` · kecuali: ${r.exclude}` : ""}
                  </p>
                </div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input type="checkbox" checked={r.enabled} onChange={(e) => save({ ...r, enabled: e.target.checked })} className="accent-violet-600" />
                  Aktif
                </label>
                <button onClick={() => setDraft(r)} className={`${btn} text-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-500/10`}>
                  Ubah
                </button>
                <button onClick={() => remove(r)} className={`${btn} text-slate-400 hover:text-rose-600`} aria-label={`Hapus ${r.label}`}>
                  <i className="fa-solid fa-trash-can"></i>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function RuleForm({
  initial,
  busy,
  listings,
  onSave,
  onCancel,
}: {
  initial: Partial<Rule>;
  busy: boolean;
  listings: Unknown[];
  onSave: (r: Partial<Rule>) => void;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState(initial.label || "");
  const [keywords, setKeywords] = useState(initial.keywords || "");
  const [exclude, setExclude] = useState(initial.exclude || "");
  const [perMany, setPerMany] = useState((initial.unit_size || 1) > 1);
  const [unit, setUnit] = useState(String(initial.unit_size && initial.unit_size > 1 ? initial.unit_size : 1000));
  const matches = useMemo(() => (keywords.trim() ? listings.filter((l) => ruleMatches(l.name, keywords, exclude)) : []), [listings, keywords, exclude]);

  return (
    <div id="rule-form" className="mt-3 rounded-xl border border-violet-200 dark:border-violet-500/30 bg-violet-50/40 dark:bg-violet-500/5 p-3 space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 space-y-1">
          <span>Nama item</span>
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="mis. Gems" className={input} />
        </label>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 space-y-1">
          <span>Kata kunci di judul (pisahkan dengan koma)</span>
          <input value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="gems, permata" className={input} />
        </label>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 space-y-1">
          <span>Kecuali judul memuat (boleh kosong)</span>
          <input value={exclude} onChange={(e) => setExclude(e.target.value)} placeholder="bundle, joki" className={input} />
        </label>
        <div className="text-xs font-semibold text-slate-600 dark:text-slate-300 space-y-1">
          <span>Bandingkan harga</span>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 font-normal cursor-pointer">
              <input type="radio" checked={!perMany} onChange={() => setPerMany(false)} className="accent-violet-600" /> per buah
            </label>
            <label className="flex items-center gap-1.5 font-normal cursor-pointer">
              <input type="radio" checked={perMany} onChange={() => setPerMany(true)} className="accent-violet-600" /> per
            </label>
            <input
              type="number"
              min={2}
              value={unit}
              disabled={!perMany}
              onChange={(e) => setUnit(e.target.value)}
              className={`${input} w-28 disabled:opacity-40`}
              aria-label="Jumlah satuan"
            />
            <span className="font-normal">{label || "item"}</span>
          </div>
          <span className="block font-normal text-slate-500">
            {perMany ? "Jumlah dibaca dari angka di dekat kata kunci, mis. “5k Gems” = 5.000." : "Jumlah dibaca dari “x5” / “5x” di judul, selain itu 1."}
          </span>
        </div>
      </div>
      <div className="text-xs">
        <p className="font-semibold text-slate-600 dark:text-slate-300">
          {keywords.trim() ? `${matches.length} produk cocok sekarang` : "Isi kata kunci untuk melihat produk yang cocok"}
        </p>
        {matches.length > 0 && (
          <ul className="mt-1 text-slate-500 space-y-0.5 max-h-28 overflow-y-auto">
            {matches.slice(0, 8).map((m) => (
              <li key={m.product_id} className="truncate">
                · {m.name} <span className="text-slate-400">({m.is_own ? "kita" : m.shop || "?"}, {rp(m.price)})</span>
              </li>
            ))}
            {matches.length > 8 && <li>… dan {matches.length - 8} lainnya</li>}
          </ul>
        )}
      </div>
      <div className="flex gap-2">
        <button
          disabled={busy || !label.trim() || !keywords.trim()}
          onClick={() =>
            onSave({
              id: initial.id,
              label: label.trim(),
              keywords,
              exclude,
              unit_size: perMany ? Math.max(2, Math.round(Number(unit) || 1000)) : 1,
              enabled: initial.enabled ?? true,
            })
          }
          className={`${btn} bg-violet-600 hover:bg-violet-700 text-white`}
        >
          {busy ? <i className="fa-solid fa-spinner fa-spin"></i> : "Simpan aturan"}
        </button>
        <button onClick={onCancel} className={`${btn} text-slate-500`}>
          Batal
        </button>
      </div>
    </div>
  );
}
