// app/api/ram/games/route.ts — pemetaan game Roblox (nama di judul produk → Place ID).
//   GET    : semua user login
//   POST   { name, place_id, aliases[] }          : superadmin — tambah
//   PATCH  { id, name?, place_id?, aliases? }     : superadmin — ubah
//   DELETE ?id=                                   : superadmin — hapus
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSession, isSuperadmin } from "@/lib/auth";
import { loadGames } from "@/lib/ramJoin";

export const dynamic = "force-dynamic";

const cleanAliases = (v: unknown): string[] =>
  Array.isArray(v)
    ? [...new Set(v.map((a) => String(a).toLowerCase().replace(/\s+/g, " ").trim()).filter((a) => a && a.length <= 80))].slice(0, 20)
    : [];
const placeIdOf = (v: unknown): number | null => {
  const s = String(v ?? "").trim();
  return /^\d{3,20}$/.test(s) ? Number(s) : null;
};

export async function GET(request: Request) {
  if (!getSession(request)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  try {
    return NextResponse.json({ success: true, games: await loadGames() });
  } catch (e) {
    return NextResponse.json({ success: false, message: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!isSuperadmin(getSession(request))) return NextResponse.json({ success: false, message: "Khusus superadmin" }, { status: 403 });
  const body = await request.json().catch(() => ({}));
  const name = String(body.name ?? "").trim().slice(0, 80);
  const place_id = placeIdOf(body.place_id);
  if (!name || !place_id) return NextResponse.json({ success: false, message: "Nama & Place ID wajib (Place ID angka)" }, { status: 400 });
  const { data, error } = await supabaseAdmin
    .from("roblox_games")
    .insert({ name, place_id, aliases: cleanAliases(body.aliases) })
    .select("id, place_id, name, aliases")
    .single();
  if (error) {
    const dup = error.code === "23505";
    return NextResponse.json({ success: false, message: dup ? "Place ID itu sudah ada" : error.message }, { status: dup ? 409 : 500 });
  }
  return NextResponse.json({ success: true, game: { ...data, place_id: Number(data.place_id) } });
}

export async function PATCH(request: Request) {
  if (!isSuperadmin(getSession(request))) return NextResponse.json({ success: false, message: "Khusus superadmin" }, { status: 403 });
  const body = await request.json().catch(() => ({}));
  const id = Number(body.id);
  if (!Number.isFinite(id)) return NextResponse.json({ success: false, message: "id wajib" }, { status: 400 });
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (body.name !== undefined) {
    const name = String(body.name).trim().slice(0, 80);
    if (!name) return NextResponse.json({ success: false, message: "Nama tidak boleh kosong" }, { status: 400 });
    patch.name = name;
  }
  if (body.place_id !== undefined) {
    const p = placeIdOf(body.place_id);
    if (!p) return NextResponse.json({ success: false, message: "Place ID harus angka" }, { status: 400 });
    patch.place_id = p;
  }
  if (body.aliases !== undefined) patch.aliases = cleanAliases(body.aliases);
  const { data, error } = await supabaseAdmin
    .from("roblox_games")
    .update(patch)
    .eq("id", id)
    .select("id, place_id, name, aliases")
    .single();
  if (error) {
    const dup = error.code === "23505";
    return NextResponse.json({ success: false, message: dup ? "Place ID itu sudah ada" : error.message }, { status: dup ? 409 : 500 });
  }
  return NextResponse.json({ success: true, game: { ...data, place_id: Number(data.place_id) } });
}

export async function DELETE(request: Request) {
  if (!isSuperadmin(getSession(request))) return NextResponse.json({ success: false, message: "Khusus superadmin" }, { status: 403 });
  const id = Number(new URL(request.url).searchParams.get("id"));
  if (!Number.isFinite(id)) return NextResponse.json({ success: false, message: "id wajib" }, { status: 400 });
  const { error } = await supabaseAdmin.from("roblox_games").delete().eq("id", id);
  if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}
