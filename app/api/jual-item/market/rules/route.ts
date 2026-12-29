// app/api/jual-item/market/rules/route.ts — aturan pengelompokan item di Pasar (khusus superadmin)
//   POST { id?, game, label, keywords, exclude?, unit_size?, enabled?, sort? } → tambah / ubah
//   DELETE ?id=<id> → hapus
// Worker di PC membaca aturan tiap 5 menit dan langsung mengelompokkan ulang produk yang sudah dikenal.
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSession, isSuperadmin } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const fail = (message: string, status = 400) => NextResponse.json({ success: false, message }, { status });
const words = (v: unknown, max = 500) =>
  typeof v === "string"
    ? v
        .split(",")
        .map((w) => w.trim())
        .filter(Boolean)
        .join(", ")
        .slice(0, max)
    : "";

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
  const game = typeof b.game === "string" ? b.game.trim() : "";
  const label = typeof b.label === "string" ? b.label.trim().slice(0, 120) : "";
  const keywords = words(b.keywords);
  if (!game) return fail("game wajib");
  if (!label) return fail("Nama item wajib");
  if (!keywords) return fail("Isi minimal satu kata kunci");
  const unit = Math.round(Number(b.unit_size ?? 1));
  if (!Number.isFinite(unit) || unit < 1 || unit > 1e9) return fail("Satuan harga tidak valid");
  const row: Record<string, unknown> = {
    game,
    label,
    keywords,
    exclude: words(b.exclude) || null,
    unit_size: unit,
    enabled: b.enabled !== false,
    updated_at: new Date().toISOString(),
  };
  if (b.sort != null && Number.isFinite(Number(b.sort))) row.sort = Math.round(Number(b.sort));
  const id = Number(b.id);
  const q = Number.isSafeInteger(id) && id > 0
    ? supabaseAdmin.from("item_market_rules").update(row).eq("id", id).select("id").single()
    : supabaseAdmin.from("item_market_rules").insert(row).select("id").single();
  const { data, error } = await q;
  if (error) return fail(error.message, 500);
  return NextResponse.json({ success: true, id: data?.id });
}

export async function DELETE(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!Number.isSafeInteger(id) || id <= 0) return fail("id wajib");
  const { error } = await supabaseAdmin.from("item_market_rules").delete().eq("id", id);
  if (error) return fail(error.message, 500);
  return NextResponse.json({ success: true });
}
