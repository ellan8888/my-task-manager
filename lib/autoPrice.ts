// lib/autoPrice.ts — Auto harga Jual Item (Pasar): ikuti toko termurah −Rp1 per dagangan yang dinyalakan.
//
//   Dijalankan tiap kali worker Pasar mengirim harga pesaing satu game (app/api/bot/item-market) dan saat aturan diubah.
//   Per dagangan (item_auto_price):
//     target = harga per satuan toko termurah (bukan kita, bukan toko yang diabaikan, stok tidak 0) × isi dagangan kita − 1
//     follow_shop diisi → yang diikuti toko itu saja (harga termurahnya di item ini −1), walau ada toko lain yang lebih
//               murah; toko itu tidak terbaca (habis / hilang) → harga dibiarkan tetap.
//     minimum = modal FIFO ÷ porsi bersih (Item 87%, Currency 94% — potongan Itemku, dibulatkan ke atas) → harga bersih
//               tidak pernah di bawah modal. Target di bawah minimum → dipakai minimum.
//     naik juga: pesaing yang lebih murah hilang / naik → harga kita ikut naik ke termurah berikutnya −1.
//     harga tidak wajar (< ½ minimum, biasanya salah baca isi paket) tidak diikuti.
//     rem     : maksimal max_per_hour perubahan per jam; tercapai → ditahan sampai 1 jam sejak perubahan pertama + notif.
//     simulasi (tidak dipakai lagi — auto selalu sungguhan sejak 1 Jan 2027): (live = false) keputusan dicatat & dikirim ke Discord, harga Itemku tidak diubah (sim_price dipakai
//               sebagai "harga kita" berikutnya supaya simulasinya berjalan seperti sungguhan).
//     sungguhan: antrean item_price_jobs (dikerjakan tokoku-bot, sama seperti tombol "−1" manual).
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { notify } from "@/lib/notify";

const NET_ITEM = 0.87;
const NET_CURRENCY = 0.94;
const HOUR = 3600_000;
const MAX_RISE = 0.25; // naik maksimal +25% per perubahan

const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9+]+/g, " ").replace(/\s+/g, " ").trim();
const shopKey = (s: unknown) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
const rp = (n: number) => "Rp" + Math.round(n).toLocaleString("id-ID");
const keyOf = (l: { item_key?: string | null; kind?: string | null; fruit?: string | null }) =>
  l.item_key || (l.kind === "fruit" || l.kind === "mut" ? `${l.kind}:${l.fruit}` : l.kind || "");

export function netShare(typeName: unknown) {
  return /^currency/i.test(String(typeName || "")) ? NET_CURRENCY : NET_ITEM;
}
/** Harga jual terendah yang harga bersihnya masih ≥ modal. */
export function floorPrice(avgCost: number | null, typeName: unknown) {
  if (avgCost == null || !Number.isFinite(Number(avgCost))) return null;
  return Math.max(1, Math.ceil(Number(avgCost) / netShare(typeName)));
}

type Rule = {
  product_id: number;
  game_id: number | null;
  enabled: boolean;
  live: boolean;
  ignore_shops: string[] | null;
  max_per_hour: number | null;
  paused_until: string | null;
  sim_price: number | null;
  follow_shop: string | null;
  last: Record<string, unknown> | null;
};
type Own = {
  product_id: number;
  game_id: number;
  name: string | null;
  type_name: string | null;
  price: number | null;
  stock: number | null;
  avg_cost: number | null;
  search_keyword: string | null;
  active: boolean;
};
type Listing = {
  product_id: number;
  item_label?: string | null;
  shop: string | null;
  is_own: boolean;
  kind: string | null;
  fruit: string | null;
  item_key: string | null;
  price: number | null;
  unit_price: number | null;
  stock: number | null;
};

async function discord(title: string, body: string, color: number) {
  await supabaseAdmin.from("item_discord_outbox").insert({ title: title.slice(0, 250), body: body.slice(0, 1800), color });
}

/** Jalankan auto harga untuk satu game Pasar (slug item_market.game) atau satu dagangan. */
export async function runAutoPrice(opt: { game?: string; productId?: number }) {
  let q = supabaseAdmin.from("item_auto_price").select("*").eq("enabled", true);
  if (opt.productId) q = q.eq("product_id", opt.productId);
  const { data: rules } = await q;
  if (!rules?.length) return [];

  const { data: games } = await supabaseAdmin.from("item_market_games").select("game, itemku_game_id");
  const gameOf = new Map((games || []).filter((g) => g.itemku_game_id).map((g) => [Number(g.itemku_game_id), String(g.game)]));
  const { data: owns } = await supabaseAdmin
    .from("item_own_products")
    .select("product_id, game_id, name, type_name, price, stock, avg_cost, search_keyword, active")
    .in("product_id", rules.map((r) => r.product_id));
  const ownById = new Map(((owns || []) as Own[]).map((o) => [Number(o.product_id), o]));

  // pasangkan aturan dengan game Pasar-nya; hanya game yang diminta
  const byGame = new Map<string, { rule: Rule; own: Own }[]>();
  for (const rule of rules as Rule[]) {
    const own = ownById.get(Number(rule.product_id));
    if (!own) continue;
    const g = gameOf.get(Number(own.game_id));
    if (!g || (opt.game && g !== opt.game)) continue;
    if (!byGame.has(g)) byGame.set(g, []);
    byGame.get(g)!.push({ rule, own });
  }

  const results: Record<string, unknown>[] = [];
  for (const [game, list] of byGame) {
    const { data: rows } = await supabaseAdmin
      .from("item_market")
      .select("product_id, shop, is_own, kind, fruit, item_key, item_label, price, unit_price, stock")
      .eq("game", game)
      .eq("active", true)
      .limit(5000);
    const listings = (rows || []) as Listing[];
    const ownIds = new Set(list.map((x) => Number(x.own.product_id)));
    const { data: allOwn } = await supabaseAdmin.from("item_own_products").select("product_id");
    for (const o of allOwn || []) ownIds.add(Number(o.product_id));
    for (const { rule, own } of list) results.push(await decide(game, rule, own, listings, ownIds));
  }
  return results;
}

async function decide(game: string, rule: Rule, own: Own, listings: Listing[], ownIds: Set<number>) {
  const now = Date.now();
  const name = own.name || String(own.product_id);
  const setLast = async (last: Record<string, unknown>, extra: Record<string, unknown> = {}): Promise<Record<string, unknown>> => {
    await supabaseAdmin
      .from("item_auto_price")
      .update({ last: { ...last, at: new Date(now).toISOString() }, ...extra })
      .eq("product_id", rule.product_id);
    return { product_id: rule.product_id, ...last };
  };

  if (!own.active) return setLast({ status: "skip", reason: "dagangan tidak aktif di Tokoku" });
  const floor = floorPrice(own.avg_cost, own.type_name);
  if (floor == null) return setLast({ status: "skip", reason: "modal belum diisi — isi di Restock" });

  // kelompok item dagangan kita + isi per satuan (paket beda isi dibandingkan lewat harga per satuan)
  const mine = listings.find((l) => Number(l.product_id) === Number(own.product_id));
  let key = mine ? keyOf(mine) : "";
  if (!key) {
    const term = String(own.search_keyword || "").split(",")[0].trim() || String(own.name || "").split("|")[0].trim();
    key = term ? "q:" + norm(term).slice(0, 150) : "";
    // belum ada hasil cari sendiri → kelompok pesaing yang nama itemnya sama persis (mis. "gear:glacier_leash")
    if (key && !listings.some((l) => keyOf(l) === key)) {
      const hit = listings.find((l) => !l.is_own && l.item_label && norm(String(l.item_label)) === norm(term));
      if (hit) key = keyOf(hit);
    }
  }
  const f = mine && mine.price && mine.unit_price ? Number(mine.price) / Number(mine.unit_price) : 1;
  const ignore = new Set((rule.ignore_shops || []).map(shopKey));
  const rivals = listings
    .filter(
      (l) =>
        keyOf(l) === key &&
        !l.is_own &&
        !ownIds.has(Number(l.product_id)) &&
        l.unit_price != null &&
        Number(l.unit_price) > 0 &&
        l.stock !== 0 &&
        !ignore.has(shopKey(l.shop)) &&
        shopKey(l.shop) !== "allan ch store",
    )
    .sort((a, b) => Number(a.unit_price) - Number(b.unit_price));
  // harga tidak wajar (< setengah harga minimum) biasanya salah baca isi paket dari judul (mis. "1000K P Coin" Rp761,
  // "x75 Mutation") → tidak diikuti, supaya harga kita tidak terseret ke minimum karena data yang keliru
  const odd = rivals.filter((l) => Number(l.unit_price) * f < floor * 0.5);
  if (odd.length) rivals.splice(0, rivals.length, ...rivals.filter((l) => !odd.includes(l)));
  const oddNote = odd.length ? ` · ${odd.length} harga tidak wajar diabaikan (${odd.map((l) => l.shop || "?").slice(0, 3).join(", ")})` : "";
  const current = rule.live ? Number(own.price) : Number(rule.sim_price ?? own.price);
  const base = { floor, current, live: rule.live, follow_shop: rule.follow_shop || null };
  if (rule.follow_shop) {
    const want = shopKey(rule.follow_shop);
    const theirs = rivals.filter((l) => shopKey(l.shop) === want);
    if (!theirs.length)
      return setLast({ ...base, status: "tetap", reason: `${rule.follow_shop} tidak sedang menjual item ini (habis / tidak terbaca) — harga tetap` + oddNote });
    rivals.splice(0, rivals.length, ...theirs);
  }
  if (!key || !rivals.length) return setLast({ ...base, status: "tetap", reason: "tidak ada pesaing untuk diikuti" + oddNote });

  const top = rivals[0];
  const follow = Math.max(1, Math.round(Number(top.unit_price) * f) - 1);
  const atFloor = follow < floor;
  let target = atFloor ? floor : follow;
  const shop = top.shop || "toko ?";
  const shopPrice = Math.round(Number(top.unit_price) * f);
  // Naik dijaga (kejadian 2 Jan: toko termurah hilang sebentar dari pembacaan → 10M Yen naik Rp4.199 → Rp74.999):
  //   • naik maksimal +25% per perubahan;
  //   • naik baru dijalankan kalau pembacaan berikutnya (≤ 30 menit) masih menunjukkan naik dari harga yang sama.
  let capped = false;
  if (target > current && current > 0) {
    // data pesaing tidak lengkap (pembacaan Pasar hanya menemukan sebagian toko yang 24 jam terakhir terlihat)
    // → jangan naik: toko yang lebih murah mungkin hanya tidak terbaca (kejadian 2 Jan: Scythemaster naik ke Rp11.999)
    const { count: known24 } = await supabaseAdmin
      .from("item_market")
      .select("product_id", { count: "exact", head: true })
      .eq("game", game)
      .eq("is_own", false)
      .gte("last_seen", new Date(now - 24 * HOUR).toISOString())
      .eq("item_key", key);
    const activeRivals = listings.filter((l) => keyOf(l) === key && !l.is_own && !ownIds.has(Number(l.product_id))).length;
    if ((known24 || 0) >= 4 && activeRivals < (known24 || 0) * 0.5) {
      return setLast({
        ...base, target, shop, shop_price: shopPrice, status: "tetap",
        reason: `tidak naik: baru ${activeRivals} dari ${known24} toko pesaing terbaca — menunggu data lengkap` + oddNote,
      });
    }
    const cap = Math.floor(current * (1 + MAX_RISE));
    if (target > cap) {
      target = cap;
      capped = true;
    }
    const prev = rule.last || {};
    const confirmed =
      prev.status === "cek_naik" && Number(prev.rise_from) === current && prev.at && Date.parse(String(prev.at)) > now - 30 * 60_000;
    if (!confirmed) {
      return setLast({
        ...base, target, shop, shop_price: shopPrice, status: "cek_naik", rise_from: current,
        reason: `akan naik ke ${rp(target)} (ikuti ${shop}) kalau pembacaan berikutnya masih sama` + oddNote,
      });
    }
  }
  const last = { ...base, target, shop, shop_price: shopPrice, at_floor: atFloor };

  if (target === current) {
    return setLast({ ...last, status: "tetap", reason: (atFloor ? "sudah di harga minimum (modal)" : `sudah ${shop} −1`) + oddNote });
  }
  if (rule.paused_until && Date.parse(rule.paused_until) > now) {
    return setLast({ ...last, status: "rem", reason: `ditahan rem sampai ${new Date(rule.paused_until).toISOString()}` });
  }
  // perintah sebelumnya masih dikerjakan bot → tunggu
  if (rule.live) {
    const { data: busy } = await supabaseAdmin
      .from("item_price_jobs")
      .select("id")
      .eq("product_id", own.product_id)
      .eq("kind", "price")
      .in("status", ["pending", "running"])
      .limit(1);
    if (busy?.length) return setLast({ ...last, status: "tunggu", reason: "menunggu bot menyelesaikan perubahan sebelumnya" });
  }

  // rem: perubahan dalam 1 jam terakhir
  const max = Math.max(1, Number(rule.max_per_hour) || 6);
  const { data: recent } = await supabaseAdmin
    .from("item_auto_price_log")
    .select("at")
    .eq("product_id", own.product_id)
    .eq("live", rule.live)
    .in("action", ["turun", "naik", "minimum"])
    .gte("at", new Date(now - HOUR).toISOString())
    .order("at", { ascending: true });
  if ((recent?.length || 0) >= max) {
    const until = new Date(Date.parse(recent![0].at) + HOUR).toISOString();
    await supabaseAdmin.from("item_auto_price_log").insert({
      product_id: own.product_id, game_id: own.game_id, product_name: name, live: rule.live, action: "rem",
      old_price: current, new_price: target, floor_price: floor, shop, shop_price: shopPrice,
      note: `${recent!.length}× dalam 1 jam — ditahan`,
    });
    const jam = new Date(until).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
    const sim = rule.live ? "" : "[SIMULASI] ";
    await discord(
      `${sim}⚠️ Rem auto harga — ${name}`,
      `Harga sudah berubah ${recent!.length}× dalam 1 jam (kemungkinan perang harga dengan **${shop}**).\n` +
        `Auto ditahan sampai **${jam} WIB**. Harga sekarang ${rp(current)}, ${shop} ${rp(shopPrice)}, minimum ${rp(floor)}.`,
      0xf59e0b,
    );
    await notify({
      to: "ellan",
      title: `Rem auto harga · ${name}`,
      body: `${recent!.length}× berubah dalam 1 jam (vs ${shop}). Ditahan sampai ${jam} WIB.`,
      url: `/jual-item/pasar?game=${encodeURIComponent(game)}`,
      kind: "pasar_item",
      tag: `auto-price-rem-${own.product_id}`,
    }).catch(() => {});
    return setLast({ ...last, status: "rem", reason: `rem: ${recent!.length}× dalam 1 jam` }, { paused_until: until });
  }

  const action = atFloor ? "minimum" : target < current ? "turun" : "naik";
  let jobId: number | null = null;
  if (rule.live) {
    const { data: job, error } = await supabaseAdmin
      .from("item_price_jobs")
      .insert({
        product_id: own.product_id, game_id: own.game_id, product_name: own.name, old_price: own.price, new_price: target,
        created_by: "auto",
      })
      .select("id")
      .single();
    if (error) return setLast({ ...last, status: "gagal", reason: error.message });
    jobId = job.id;
  }
  const note = atFloor
    ? `${shop} ${rp(shopPrice)} di bawah modal → berhenti di minimum`
    : capped
      ? `naik bertahap (maks +25%) menuju ${shop} ${rp(shopPrice)}`
      : `ikuti ${shop} −1`;
  await supabaseAdmin.from("item_auto_price_log").insert({
    product_id: own.product_id, game_id: own.game_id, product_name: name, live: rule.live, action,
    old_price: current, new_price: target, floor_price: floor, shop, shop_price: shopPrice, note, job_id: jobId,
  });
  const sim = rule.live ? "" : "[SIMULASI] ";
  const icon = action === "naik" ? "📈" : action === "turun" ? "📉" : "🛑";
  await discord(
    `${sim}${icon} Auto harga — ${name}`,
    `**${rp(current)} → ${rp(target)}**\n${note}\n${shop}: ${rp(shopPrice)} · minimum (modal bersih): ${rp(floor)}` +
      (rule.live ? "" : "\n_Simulasi: harga di Itemku tidak diubah._"),
    action === "naik" ? 0x10b981 : action === "turun" ? 0x3b82f6 : 0xef4444,
  );
  if (atFloor) {
    await notify({
      to: "ellan",
      title: `Harga minimum · ${name}`,
      body: `${shop} jual ${rp(shopPrice)}, di bawah modal kita. Harga ditahan di ${rp(floor)}${rule.live ? "" : " (simulasi)"}.`,
      url: `/jual-item/pasar?game=${encodeURIComponent(game)}`,
      kind: "pasar_item",
      tag: `auto-price-floor-${own.product_id}`,
    }).catch(() => {});
  }
  return setLast(
    { ...last, status: action, reason: note + oddNote, job_id: jobId },
    rule.live ? {} : { sim_price: target },
  );
}
