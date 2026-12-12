// app/api/bot/ram/join-all/route.ts — bot: "Join semua" setelah semua Roblox ditutup untuk update RoALT
// (pasang_roalt_tokoku.bat). Sama dengan tombol di halaman Jokian, untuk semua card yang sedang diproses.
import { NextResponse } from "next/server";
import { isBotRequest } from "@/lib/auth";
import { joinAllProcessing } from "@/lib/ramJoinAll";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isBotRequest(request)) {
    return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  }
  const r = await joinAllProcessing(null, "bot");
  if (!r.ok) return NextResponse.json({ success: false, message: r.message }, { status: r.status });
  return NextResponse.json({ success: true, queued: r.queued, skipped: r.skipped });
}
