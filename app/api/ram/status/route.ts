// app/api/ram/status/route.ts — data untuk card: akun yang ada di RAM + daftar game (pemetaan Place ID).
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { loadGames, loadRamUsernames } from "@/lib/ramJoin";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!getSession(request)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  try {
    const [games, ram] = await Promise.all([loadGames(), loadRamUsernames()]);
    return NextResponse.json({
      success: true,
      ram_fresh: ram.fresh,
      ram_seen_at: ram.seenAt,
      ram_usernames: [...ram.usernames],
      games,
    });
  } catch (e) {
    return NextResponse.json({ success: false, message: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
