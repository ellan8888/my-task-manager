// lib/currencyStock.ts — sinkron stok Itemku semua produk mata uang satu game (mis. 50K/100K/1M/5M/10M Yen).
//
//   Semua nominal dikirim dari SATU saldo Yen, jadi stok tiap produk = berapa kali nominal itu masih bisa dikirim:
//     stok nominal = floor(Yen tersedia ÷ isi nominal)
//   Yen tersedia = yang terkecil dari dua hitungan (supaya tidak pernah menjual Yen yang tidak ada):
//     catatan : sisa lot FIFO pool "cur:<game>" − Yen order yang sudah dibayar tapi belum selesai
//     akun    : saldo Yen akun stok yang dibaca bot (bila baru, ≤ 15 menit) − sisa Yen yang masih harus dikirim
//               untuk order itu (Yen yang sudah terkirim sebagian — cal_partial — tidak dihitung dua kali)
//   Bila kedua hitungan berselisih jauh → notif (sekali per 6 jam): ada Yen terpakai di luar order / catatan restock.
//   Perubahan dikirim sebagai perintah "stock" dengan target_stock (angka pasti) ke tokoku-bot; harga tidak diubah.
//   Dipanggil saat order masuk/berubah & status bot terkirim (app/api/bot/jual-item/sync) dan setelah restock.
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { currencyAmount, shortAmount } from "@/lib/currencyAmount";
import { notify } from "@/lib/notify";

const OPEN_DONE = ["delivered", "closed", "failed", "refunded", "cancelled", "canceled"];
const norm = (s: unknown) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();

type Prod = { product_id: number; game_id: number; game_name: string | null; name: string | null; type_name: string | null; stock: number | null; active: boolean };

export type CurrencySyncResult = {
  pool: string;
  available: number;
  record_left: number | null;
  pending: number;
  pending_left: number;
  account_yen: number | null;
  account_at: string | null;
  targets: { product_id: number; name: string | null; amount: number; stock: number | null; target: number }[];
  jobs: number;
  note?: string;
};

export async function syncCurrencyStock(gameId: number): Promise<CurrencySyncResult | null> {
  const pool = `cur:${gameId}`;
  const { data: cfg } = await supabaseAdmin.from("item_stock_sync").select("enabled, warned_at, last").eq("pool", pool).maybeSingle();
  if (!cfg?.enabled) return null;

  const { data: prodRows } = await supabaseAdmin
    .from("item_own_products")
    .select("product_id, game_id, game_name, name, type_name, stock, active")
    .eq("game_id", gameId);
  const prods = ((prodRows || []) as Prod[])
    .filter((p) => /^currency/i.test(String(p.type_name || "")) && p.active)
    .map((p) => ({ ...p, amount: currencyAmount(p.name) || 0 }))
    .filter((p) => p.amount > 0);
  if (!prods.length) return null;

  // Yen order yang sudah dibayar tapi belum selesai (Itemku sudah mengurangi stok produk itu sendiri)
  const since = new Date(Date.now() - 7 * 86400_000).toISOString();
  const { data: open } = await supabaseAdmin
    .from("item_orders")
    .select("id, title, qty, game, product_id, status")
    .eq("test", false)
    .not("status", "in", `(${OPEN_DONE.join(",")})`)
    .gte("created_at", since)
    .limit(500);
  const gameWord = norm(prods[0].game_name).split(" ")[0];
  const byName = new Map(prods.map((p) => [norm(p.name), p]));
  const pendingOrders = (open || [])
    .map((o) => {
      const p =
        prods.find((x) => o.product_id && Number(x.product_id) === Number(o.product_id)) ||
        byName.get(norm(o.title)) ||
        (gameWord && norm(o.game).startsWith(gameWord) && currencyAmount(o.title) ? { amount: currencyAmount(o.title)! } : null);
      return p ? { id: String(o.id), yen: p.amount * Math.max(1, Number(o.qty) || 1) } : null;
    })
    .filter((x): x is { id: string; yen: number } => !!x);
  const pending = pendingOrders.reduce((a, o) => a + o.yen, 0);

  // catatan FIFO
  const { data: lots } = await supabaseAdmin.from("item_cost_lots").select("qty_left").eq("pool", pool);
  const recordLeft = lots?.length ? lots.reduce((a, l) => a + Number(l.qty_left), 0) : null;

  // saldo akun dari bot (bila baru)
  const { data: st } = await supabaseAdmin.from("item_bot_state").select("state, updated_at").eq("id", 1).maybeSingle();
  const cal = (st?.state as { cal?: { yen?: unknown; stock_at?: unknown; partial?: Record<string, number> } } | null)?.cal;
  const stockAtMs = Number(cal?.stock_at) > 0 ? Number(cal?.stock_at) * (Number(cal?.stock_at) < 1e12 ? 1000 : 1) : 0;
  const fresh = cal && Number(cal.yen) >= 0 && stockAtMs > Date.now() - 15 * 60_000 && st?.updated_at && Date.parse(st.updated_at) > Date.now() - 15 * 60_000;
  const accountYen = fresh ? Number(cal!.yen) : null;
  const partial = cal?.partial || {};
  const sentPart = pendingOrders.reduce((a, o) => a + Math.min(o.yen, Number(partial[o.id] || 0)), 0);
  const pendingLeft = pending - sentPart;

  const fromRecord = recordLeft != null ? recordLeft - pending : null;
  const fromAccount = accountYen != null ? accountYen - pendingLeft : null;
  const cands = [fromRecord, fromAccount].filter((x): x is number => x != null);
  const base: Omit<CurrencySyncResult, "available" | "targets" | "jobs"> = {
    pool,
    record_left: recordLeft,
    pending,
    pending_left: pendingLeft,
    account_yen: accountYen,
    account_at: stockAtMs ? new Date(stockAtMs).toISOString() : null,
  };
  if (!cands.length) {
    const res = { ...base, available: 0, targets: [], jobs: 0, note: "belum ada catatan Yen maupun saldo akun terbaru — stok tidak diubah" };
    await supabaseAdmin.from("item_stock_sync").update({ last: { ...res, at: new Date().toISOString() }, updated_at: new Date().toISOString() }).eq("pool", pool);
    return res;
  }
  const available = Math.max(0, Math.min(...cands));

  // peringatan selisih catatan vs akun — tidak dalam 20 menit setelah restock Yen (Yen biasanya masuk akun dulu,
  // baru dicatat di Restock; selisih sesaat itu bukan masalah)
  const { data: newLot } = await supabaseAdmin
    .from("item_cost_lots")
    .select("id")
    .eq("pool", pool)
    .gte("created_at", new Date(Date.now() - 20 * 60_000).toISOString())
    .limit(1);
  // selisih harus bertahan ≥ 30 menit (Yen restock masuk akun dulu, pencatatan di Restock menyusul)
  let mismatchSince: string | null = null;
  if (fromRecord != null && fromAccount != null && !newLot?.length) {
    const diff = Math.abs(fromRecord - fromAccount);
    const isBig = diff > Math.max(5_000_000, 0.1 * Math.max(recordLeft || 0, accountYen || 0));
    const prevSince = (cfg.last as { mismatch_since?: string } | null)?.mismatch_since || null;
    mismatchSince = isBig ? prevSince || new Date().toISOString() : null;
    const big = isBig && Date.parse(mismatchSince!) < Date.now() - 30 * 60_000;
    const quiet = cfg.warned_at && Date.parse(cfg.warned_at) > Date.now() - 6 * 3600_000;
    if (big && !quiet) {
      const lower = fromAccount < fromRecord ? "akun" : "catatan";
      await notify({
        to: "ellan",
        title: "Yen di akun beda dengan catatan",
        body:
          `Catatan restock: ${shortAmount(recordLeft!)} Yen, di akun: ${shortAmount(accountYen!)} Yen ` +
          `(selisih ±${shortAmount(diff)} setelah order antre). Stok Itemku memakai yang lebih kecil (${lower}). ` +
          `Cek apakah ada Yen terpakai di luar order, atau restock yang belum dicatat.`,
        url: "/jual-item/restock",
        kind: "jual_item",
        tag: `yen-selisih-${gameId}`,
      }).catch(() => {});
      await supabaseAdmin.from("item_stock_sync").update({ warned_at: new Date().toISOString() }).eq("pool", pool);
    }
  }

  // target per nominal + perintah ke bot (perintah lama yang belum jalan diganti targetnya)
  const targets = prods.map((p) => ({ product_id: p.product_id, name: p.name, amount: p.amount, stock: p.stock, target: Math.floor(available / p.amount) }));
  const { data: pendingJobs } = await supabaseAdmin
    .from("item_price_jobs")
    .select("id, product_id, target_stock")
    .eq("kind", "stock")
    .eq("status", "pending")
    .not("target_stock", "is", null)
    .in("product_id", prods.map((p) => p.product_id));
  let jobs = 0;
  for (const t of targets) {
    const job = (pendingJobs || []).find((j) => Number(j.product_id) === Number(t.product_id));
    if (job) {
      if (Number(job.target_stock) !== t.target) {
        await supabaseAdmin.from("item_price_jobs").update({ target_stock: t.target }).eq("id", job.id).eq("status", "pending");
        jobs++;
      }
      continue;
    }
    if (t.stock != null && Number(t.stock) === t.target) continue;
    const { error } = await supabaseAdmin.from("item_price_jobs").insert({
      kind: "stock", product_id: t.product_id, game_id: gameId, product_name: t.name, stock_delta: 0, target_stock: t.target, created_by: "sinkron",
    });
    if (!error) jobs++;
  }
  const res = { ...base, available, targets, jobs, mismatch_since: mismatchSince };
  await supabaseAdmin.from("item_stock_sync").update({ last: { ...res, at: new Date().toISOString() }, updated_at: new Date().toISOString() }).eq("pool", pool);
  return res;
}

/** Sinkron semua game yang punya pool mata uang aktif. Tanpa force: paling sering tiap 30 detik per game. */
export async function syncAllCurrencyStock(opt: { force?: boolean } = {}) {
  const { data } = await supabaseAdmin.from("item_stock_sync").select("game_id, updated_at").eq("enabled", true);
  const out = [];
  for (const r of data || []) {
    if (!r.game_id) continue;
    if (!opt.force && r.updated_at && Date.parse(r.updated_at) > Date.now() - 30_000) continue;
    out.push(await syncCurrencyStock(Number(r.game_id)).catch(() => null));
  }
  return out;
}
