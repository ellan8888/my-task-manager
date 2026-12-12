// app/api/ram/join-all/route.ts — tombol "Join semua" di halaman Jokian (lihat lib/ramJoinAll.ts).
// Bot menjalankannya satu per satu; akun yang ternyata sudah di dalam game ditandai "Masuk game" tanpa dibuka dua kali.
// Superadmin: semua card. Penjoki: card miliknya saja.
import { NextResponse } from "next/server";
import { getSession, isSuperadmin } from "@/lib/auth";
import { joinAllProcessing } from "@/lib/ramJoinAll";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = getSession(request);
  if (!session) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  const r = await joinAllProcessing(isSuperadmin(session) ? null : session.username, session.username);
  if (!r.ok) return NextResponse.json({ success: false, message: r.message }, { status: r.status });
  return NextResponse.json({ success: true, queued: r.queued, skipped: r.skipped });
}
