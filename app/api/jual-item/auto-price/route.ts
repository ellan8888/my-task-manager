// app/api/jual-item/auto-price/route.ts — aturan Auto harga (Pasar), khusus superadmin.
//   GET  ?game_id=…   → aturan dagangan game itu + riwayat auto 50 terakhir
//   POST { product_id, enabled?, live?, ignore_shops?, follow_shop? ("" = termurah), resume? }  → simpan aturan lalu langsung dievaluasi
//   POST { action: "off_all" }                                  → matikan semua auto harga
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSession, isSuperadmin } from "@/lib/auth";
import { floorPrice, runAutoPrice } from "@/lib/autoPrice";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fail = (message: string, status = 400) => NextResponse.json({ success: false, message }, { status });

async function guard(req: Request) {
  const s = await getSession(req);
  if (!s) return { err: fail("Belum login", 401) };
  if (!isSuperadmin(s)) return { err: fail("Khusus superadmin", 403) };
  return { s };
}

export async function GET(req: Request) {
  const g = await guard(req);
  if (g.err) return g.err;
  const gameId = Number(new URL(req.url).searchParams.get("game_id"));
  const { data: own } = await supabaseAdmin
    .from("item_own_products")
    .select("product_id, avg_cost, type_name")
    .eq("game_id", Number.isSafeInteger(gameId) ? gameId : -1);
  const ids = (own || []).map((o) => Number(o.product_id));
  const [{ data: rules }, { data: log }, { count }] = await Promise.all([
    ids.length ? supabaseAdmin.from("item_auto_price").select("*").in("product_id", ids) : Promise.resolve({ data: [] }),
    ids.length
      ? supabaseAdmin.from("item_auto_price_log").select("*").in("product_id", ids).order("at", { ascending: false }).limit(50)
      : Promise.resolve({ data: [] }),
    supabaseAdmin.from("item_auto_price").select("product_id", { count: "exact", head: true }).eq("enabled", true),
  ]);
  const floors = Object.fromEntries((own || []).map((o) => [o.product_id, floorPrice(o.avg_cost, o.type_name)]));
  return NextResponse.json({ success: true, rules: rules || [], log: log || [], floors, enabled_total: count || 0 });
}

export async function POST(req: Request) {
  const g = await guard(req);
  if (g.err) return g.err;
  const b = await req.json().catch(() => ({}));
  const who = g.s!.username.toLowerCase();
  const now = new Date().toISOString();
  if (b.action === "off_all") {
    await supabaseAdmin.from("item_auto_price").update({ enabled: false, updated_by: who, updated_at: now }).eq("enabled", true);
    return NextResponse.json({ success: true });
  }
  const id = Number(b.product_id);
  if (!Number.isSafeInteger(id) || id <= 0) return fail("Produk tidak valid");
  const { data: p } = await supabaseAdmin.from("item_own_products").select("product_id, game_id, price").eq("product_id", id).maybeSingle();
  if (!p) return fail("Dagangan tidak ditemukan", 404);
  const { data: cur } = await supabaseAdmin.from("item_auto_price").select("*").eq("product_id", id).maybeSingle();
  const row: Record<string, unknown> = { product_id: id, game_id: p.game_id, updated_by: who, updated_at: now };
  if (typeof b.enabled === "boolean") {
    row.enabled = b.enabled;
    if (b.enabled && !cur?.enabled) {
      row.live = true; // tanpa simulasi: langsung mengubah harga Itemku
      row.paused_until = null;
      row.sim_price = null; // simulasi mulai dari harga sungguhan
    }
  }
  if (typeof b.live === "boolean") {
    row.live = b.live;
    row.sim_price = null;
    row.paused_until = null;
  }
  if (Array.isArray(b.ignore_shops)) {
    row.ignore_shops = [...new Set(b.ignore_shops.map((x: unknown) => String(x || "").toLowerCase().replace(/\s+/g, " ").trim()).filter(Boolean))].slice(0, 50);
  }
  if (b.follow_shop !== undefined) {
    const f = typeof b.follow_shop === "string" ? b.follow_shop.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 120) : "";
    row.follow_shop = f || null;
  }
  if (b.resume === true) row.paused_until = null;
  const { error } = await supabaseAdmin.from("item_auto_price").upsert(row, { onConflict: "product_id" });
  if (error) return fail(error.message, 500);
  if (b.resume === true || b.live !== undefined) {
    await supabaseAdmin.from("item_auto_price_log").insert({
      product_id: id, game_id: p.game_id, live: typeof b.live === "boolean" ? b.live : !!cur?.live, action: "lanjut",
      note: b.resume ? "rem dilepas manual" : b.live ? "mode sungguhan dinyalakan" : "kembali ke simulasi",
    });
  }
  const res = await runAutoPrice({ productId: id }).catch(() => []);
  return NextResponse.json({ success: true, evaluated: res.length });
}
