// app/api/jual-item/market/games/route.ts — daftar game yang dipantau di Pasar (khusus superadmin)
//   POST { game?, name, url?, enabled?, classifier?, interval_min?, sort? } → tambah / ubah
//        game kosong = dibuat dari link kategori (/g/<slug>/) atau dari nama
//   DELETE ?game=<slug> → hapus game beserta aturannya (data pasar lama tetap tersimpan)
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSession, isSuperadmin } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const fail = (message: string, status = 400) => NextResponse.json({ success: false, message }, { status });
const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

function guard(req: Request) {
  const s = getSession(req);
  if (!s) return fail("Unauthorized", 401);
  if (!isSuperadmin(s)) return fail("Khusus superadmin", 403);
  return null;
}

export async function POST(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const b = await req.json().catch(() => ({}));
  const name = typeof b.name === "string" ? b.name.trim().slice(0, 100) : "";
  let url = typeof b.url === "string" ? b.url.trim().slice(0, 500) : "";
  if (url) {
    if (!/^https:\/\/(www\.)?itemku\.com\//i.test(url)) return fail("Link harus link kategori itemku.com");
    url = url.split("#")[0].split("?")[0].replace(/\/+$/, "");
    if (!/\/g\/[^/]+\/[^/]+$/.test(url)) return fail("Link kategori item, contohnya https://www.itemku.com/id/g/nama-game/item");
  }
  const fromUrl = url.match(/\/g\/([^/]+)\//)?.[1] || "";
  const game = typeof b.game === "string" && b.game.trim() ? b.game.trim() : slugify(fromUrl || name);
  if (!game) return fail("Isi nama game atau link kategori");

  const { data: prev } = await supabaseAdmin.from("item_market_games").select("game, name").eq("game", game).maybeSingle();
  if (!prev && !name) return fail("Nama game wajib");
  const row: Record<string, unknown> = { game, updated_at: new Date().toISOString() };
  if (name) row.name = name;
  if ("url" in b) row.url = url || null;
  if (typeof b.enabled === "boolean") row.enabled = b.enabled;
  if (["chop", "apl", "rules"].includes(b.classifier)) row.classifier = b.classifier;
  if (["category", "search"].includes(b.scan_mode)) row.scan_mode = b.scan_mode;
  if (b.interval_min != null) {
    const n = Math.round(Number(b.interval_min));
    if (!Number.isFinite(n) || n < 1 || n > 1440) return fail("Interval 1–1440 menit");
    row.interval_min = n;
  }
  if (b.sort != null && Number.isFinite(Number(b.sort))) row.sort = Math.round(Number(b.sort));
  if (!prev && row.sort == null) {
    const { count } = await supabaseAdmin.from("item_market_games").select("game", { count: "exact", head: true });
    row.sort = count || 0;
  }
  if ("url" in b) row.status = {}; // link berubah → status scan lama tidak berlaku
  // game sudah ada → UPDATE (upsert mengirim INSERT dulu, sehingga kolom wajib seperti name harus ikut terisi)
  const { error } = prev
    ? await supabaseAdmin.from("item_market_games").update(row).eq("game", game)
    : await supabaseAdmin.from("item_market_games").insert(row);
  if (error) return fail(error.message, 500);
  return NextResponse.json({ success: true, game });
}

export async function DELETE(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const game = new URL(req.url).searchParams.get("game");
  if (!game) return fail("game wajib");
  const { error } = await supabaseAdmin.from("item_market_games").delete().eq("game", game);
  if (error) return fail(error.message, 500);
  return NextResponse.json({ success: true });
}
