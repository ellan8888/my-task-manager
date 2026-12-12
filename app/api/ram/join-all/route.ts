// app/api/ram/join-all/route.ts — tombol "Join semua" di halaman Jokian: semua card yang sedang diproses
// (punya akun di pengelola akun PC + game sudah dipetakan) dimasukkan ke antrean join sekaligus.
// Bot menjalankannya satu per satu; akun yang ternyata sudah di dalam game ditandai "Masuk game" tanpa dibuka dua kali.
// Superadmin: semua card. Penjoki: card miliknya saja.
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSession, isSuperadmin } from "@/lib/auth";
import { loadGames, loadRamUsernames, queueJoin } from "@/lib/ramJoin";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = getSession(request);
  if (!session) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });

  const [games, ram] = await Promise.all([loadGames(), loadRamUsernames()]);
  if (!ram.fresh)
    return NextResponse.json(
      { success: false, message: "Daftar akun belum terbaru — pastikan bot & RoALT di PC menyala" },
      { status: 503 },
    );

  let q = supabaseAdmin
    .from("joki_orders")
    .select("order_id, product, roblox_username, rf_slot, joki_name, ram_join_status")
    .eq("completed", false)
    .eq("queue_status", "processing")
    .order("processing_started_at", { ascending: true })
    .limit(100);
  if (!isSuperadmin(session)) q = q.eq("joki_name", session.username);
  const { data: orders, error } = await q;
  if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });

  const queued: string[] = [];
  const skipped: { username: string; reason: string }[] = [];
  for (const o of orders || []) {
    const uname = (o.roblox_username || "").trim();
    if (o.ram_join_status === "queued" || o.ram_join_status === "launching") {
      skipped.push({ username: uname, reason: "sudah antre" });
      continue;
    }
    // Sama dengan tombol di card: tidak tampil (bukan di pengelola akun / Redfinger) → dilewati diam-diam
    if (!uname || o.rf_slot != null || !ram.usernames.has(uname.toLowerCase())) continue;
    const r = await queueJoin(o, "button", { games, ramUsernames: ram.usernames, requestedBy: session.username });
    if (r.ok) queued.push(uname);
    else skipped.push({ username: uname, reason: r.message });
  }

  return NextResponse.json({ success: true, queued, skipped });
}
