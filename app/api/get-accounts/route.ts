// app/api/get-accounts/route.ts — daftar akun di Roblox Account Manager (RAM) untuk halaman joki.
// Dibaca dari tabel ram_accounts yang dikirim bot di PC (ram_join.py, tiap berubah), BUKAN langsung ke RAM lewat
// tunnel: RAM resmi 3.7.2 mewajibkan password web server, dan password itu cukup disimpan di PC saja.
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!getSession(request)) {
    return NextResponse.json({ success: false, message: "Unauthorized", accounts: [] }, { status: 401 });
  }
  const { data, error } = await supabaseAdmin
    .from("ram_accounts")
    .select("username, user_id")
    .order("username_lc", { ascending: true });
  if (error) {
    return NextResponse.json({ success: false, message: error.message, accounts: [] }, { status: 500 });
  }
  return NextResponse.json({
    success: true,
    accounts: (data ?? []).map((a) => ({ Username: a.username, UserID: Number(a.user_id ?? 0), Alias: "", Group: "" })),
  });
}
