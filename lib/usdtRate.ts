// lib/usdtRate.ts — kurs USDT → Rupiah real-time.
//   1. Indodax yang dibaca bot di PC tiap 60 detik (tabel fx_rate, dikirim lewat sinkron Jual Item) —
//      Indodax/CoinGecko/Tokocrypto menolak permintaan dari server Cloudflare, jadi PC yang membaca.
//   2. Bila data PC lebih tua dari 5 menit (bot mati): Coinbase (USDT→IDR), lalu kurs USD/IDR (USDT ≈ 1 USD).
//   3. Semua gagal → kurs terakhir dari PC, berapa pun umurnya (ditandai "stale").
//   Disimpan di memori worker 30 detik supaya tidak memanggil sumber tiap permintaan.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
export type UsdtRate = { idr: number; buy: number | null; sell: number | null; source: string; at: string; stale?: boolean };

let cache: { rate: UsdtRate; t: number } | null = null;
const TTL = 30_000;

async function getJson(url: string) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { accept: "application/json", "user-agent": "MyTask/1.0" }, cache: "no-store" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(timer);
  }
}

const PC_FRESH_MS = 5 * 60_000;

async function fromPc(): Promise<UsdtRate | null> {
  const { data } = await supabaseAdmin.from("fx_rate").select("idr, buy, sell, source, at").eq("pair", "USDT_IDR").maybeSingle();
  if (!data || !(Number(data.idr) > 0)) return null;
  return {
    idr: Number(data.idr),
    buy: data.buy != null ? Number(data.buy) : null,
    sell: data.sell != null ? Number(data.sell) : null,
    source: data.source || "PC",
    at: new Date(data.at).toISOString(),
  };
}

const SOURCES: [string, () => Promise<Omit<UsdtRate, "source" | "at">>][] = [
  [
    "Coinbase",
    async () => {
      const j = await getJson("https://api.coinbase.com/v2/exchange-rates?currency=USDT");
      const v = Number(j?.data?.rates?.IDR);
      if (!(v > 0)) throw new Error("tanpa harga");
      return { idr: v, buy: null, sell: null };
    },
  ],
  [
    "kurs USD/IDR",
    async () => {
      const j = await getJson("https://open.er-api.com/v6/latest/USD");
      const v = Number(j?.rates?.IDR);
      if (!(v > 0)) throw new Error("tanpa harga");
      return { idr: v, buy: null, sell: null };
    },
  ],
];

export async function usdtRate(): Promise<UsdtRate> {
  if (cache && Date.now() - cache.t < TTL) return cache.rate;
  const pc = await fromPc().catch(() => null);
  if (pc && Date.now() - Date.parse(pc.at) < PC_FRESH_MS) {
    cache = { rate: pc, t: Date.now() };
    return pc;
  }
  const errs: string[] = [];
  for (const [name, fn] of SOURCES) {
    try {
      const r = await fn();
      const rate = { ...r, source: name, at: new Date().toISOString() };
      cache = { rate, t: Date.now() };
      return rate;
    } catch (e) {
      errs.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (pc) return { ...pc, stale: true }; // sumber semua gagal → kurs terakhir dari PC
  if (cache) return cache.rate;
  throw new Error("Kurs USDT tidak bisa dibaca (" + errs.join("; ") + ")");
}
