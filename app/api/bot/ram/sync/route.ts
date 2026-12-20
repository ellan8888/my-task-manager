// app/api/bot/ram/sync/route.ts — bot di PC mengirim daftar akun yang ada di RAM (tiap ±30 dtk).
// Body: { accounts: [{ username, user_id, names? }] } — daftar LENGKAP; akun yang tidak dikirim dihapus dari salinan.
//   names: nama lain akun (nama tampilan Roblox, alias RoALT) — kartu boleh memakai salah satunya.
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isBotRequest } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isBotRequest(request)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  let body: { accounts?: { username?: unknown; user_id?: unknown; names?: unknown }[] };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Body tidak valid" }, { status: 400 });
  }
  if (!Array.isArray(body.accounts)) return NextResponse.json({ success: false, message: "accounts wajib" }, { status: 400 });

  const now = new Date().toISOString();
  const rows = new Map<
    string,
    { username_lc: string; username: string; user_id: number | null; names: string[]; seen_at: string }
  >();
  for (const a of body.accounts.slice(0, 1000)) {
    const u = typeof a?.username === "string" ? a.username.trim() : "";
    if (!u || u.length > 64) continue;
    const id = Number(a.user_id);
    const names = Array.isArray(a.names)
      ? [...new Set(a.names.map((n) => (typeof n === "string" ? n.trim().replace(/^@/, "").toLowerCase() : "")))]
          .filter((n) => n && n.length <= 64 && n !== u.toLowerCase())
          .slice(0, 5)
      : [];
    rows.set(u.toLowerCase(), {
      username_lc: u.toLowerCase(),
      username: u,
      user_id: Number.isFinite(id) && id > 0 ? id : null,
      names,
      seen_at: now,
    });
  }

  if (rows.size) {
    const { error } = await supabaseAdmin.from("ram_accounts").upsert([...rows.values()], { onConflict: "username_lc" });
    if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  }
  // yang tidak ada lagi di RAM
  const { error: delErr } = await supabaseAdmin.from("ram_accounts").delete().lt("seen_at", now);
  if (delErr) return NextResponse.json({ success: false, message: delErr.message }, { status: 500 });

  return NextResponse.json({ success: true, count: rows.size });
}
