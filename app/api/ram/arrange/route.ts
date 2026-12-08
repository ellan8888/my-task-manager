// app/api/ram/arrange/route.ts — tombol "Susun jendela Roblox": bot di PC menyusun jendela Roblox bertumpuk miring.
// Body: { all?: boolean } — all = termasuk jendela yang di-minimize.
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSession } from "@/lib/auth";
import { loadRamUsernames } from "@/lib/ramJoin";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = getSession(request);
  if (!session) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const ram = await loadRamUsernames();
  if (!ram.fresh)
    return NextResponse.json({ success: false, message: "Bot / RAM di PC belum terhubung" }, { status: 503 });
  const { error } = await supabaseAdmin
    .from("ram_commands")
    .insert({ kind: body.all ? "arrange_all" : "arrange", requested_by: session.username });
  if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}
