// lib/usdtRate.ts — kurs USDT → Rupiah real-time.
//   Sumber utama: Indodax (pasar USDT/IDR Indonesia), cadangan: CoinGecko, lalu Tokocrypto.
//   Disimpan di memori worker 30 detik supaya tidak memanggil sumber tiap permintaan.
export type UsdtRate = { idr: number; buy: number | null; sell: number | null; source: string; at: string };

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

const SOURCES: [string, () => Promise<Omit<UsdtRate, "source" | "at">>][] = [
  [
    "Indodax",
    async () => {
      const j = await getJson("https://indodax.com/api/ticker/usdtidr");
      const t = j?.ticker || {};
      const last = Number(t.last);
      if (!(last > 0)) throw new Error("tanpa harga");
      return { idr: last, buy: Number(t.buy) || null, sell: Number(t.sell) || null };
    },
  ],
  [
    "CoinGecko",
    async () => {
      const j = await getJson("https://api.coingecko.com/api/v3/simple/price?ids=tether&vs_currencies=idr");
      const v = Number(j?.tether?.idr);
      if (!(v > 0)) throw new Error("tanpa harga");
      return { idr: v, buy: null, sell: null };
    },
  ],
  [
    "Tokocrypto",
    async () => {
      const j = await getJson("https://www.tokocrypto.com/open/v1/market/ticker/24hr?symbol=USDT_BIDR");
      const v = Number(j?.data?.lastPrice ?? j?.lastPrice);
      if (!(v > 0)) throw new Error("tanpa harga");
      return { idr: v, buy: null, sell: null };
    },
  ],
];

export async function usdtRate(): Promise<UsdtRate> {
  if (cache && Date.now() - cache.t < TTL) return cache.rate;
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
  if (cache) return cache.rate; // sumber semua gagal → kurs terakhir yang diketahui
  throw new Error("Kurs USDT tidak bisa dibaca (" + errs.join("; ") + ")");
}
