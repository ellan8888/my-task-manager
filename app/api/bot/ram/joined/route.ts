// app/api/bot/ram/joined/route.ts — bot di PC melihat sebuah akun MASUK GAME yang tidak dijalankan lewat antrean
// My Task (mis. kamu menekan Join di RAM langsung, atau Reconnect di Roblox).
// Body: { user_id, place_id?, at? (detik epoch, waktu baris "masuk game" terbaca) }
// Efek untuk card processing milik akun itu:
//   • status join → "Masuk game HH.MM" (bukan lagi "Sedang masuk game…" / gagal)
//   • antrean join yang masih menunggu dibatalkan → bot tidak membuka jendela kedua (yang akan saling tendang)
//   • catatan terputus ditutup dan waktu yang hilang diganti (sama seperti join ulang otomatis)
import { cardIsAccount } from "@/lib/ramNames";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isBotRequest } from "@/lib/auth";
import { compensateDowntime } from "@/lib/ramDowntime";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isBotRequest(request)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  let body: { user_id?: unknown; place_id?: unknown; at?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Body tidak valid" }, { status: 400 });
  }
  const userId = Number(body.user_id);
  if (!Number.isFinite(userId) || userId <= 0) {
    return NextResponse.json({ success: false, message: "user_id tidak valid" }, { status: 400 });
  }
  const atSec = Number(body.at);
  const nowMs = Date.now();
  // waktu dari PC dipakai hanya kalau masuk akal (tidak di masa depan, tidak lebih dari 1 jam lalu)
  const at = Number.isFinite(atSec) && atSec * 1000 <= nowMs + 60_000 && atSec * 1000 > nowMs - 3_600_000
    ? new Date(atSec * 1000)
    : new Date(nowMs);
  const atIso = at.toISOString();

  const { data: acc } = await supabaseAdmin
    .from("ram_accounts")
    .select("username, username_lc, names")
    .eq("user_id", userId)
    .maybeSingle();
  if (!acc) return NextResponse.json({ success: true, orders: [] });

  const { data: cards, error } = await supabaseAdmin
    .from("joki_orders")
    .select("order_id, roblox_username, ram_join_status, ram_join_at, ram_shot_path, ram_autojoin_at, rf_slot")
    .not("roblox_username", "is", null)
    .eq("completed", false)
    .eq("queue_status", "processing");
  if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });

  const out: { order_id: string; username: string; need_shot: boolean }[] = [];
  for (const c of cards ?? []) {
    if (!cardIsAccount(c.roblox_username, acc)) continue;   // username asli ATAU nama lain akun (nama tampilan/alias)
    if (c.rf_slot != null) continue;                                                // dikerjakan di HP Redfinger, bukan RAM
    // sudah tercatat masuk game sesudah waktu ini → tidak ada yang perlu diubah
    if (c.ram_join_status === "joined" && c.ram_join_at && new Date(c.ram_join_at).getTime() >= at.getTime()) continue;

    // antrean yang masih menunggu / macet untuk card ini → dianggap selesai (akunnya sudah di dalam game)
    await supabaseAdmin
      .from("ram_join_jobs")
      .update({ status: "joined", error: null, finished_at: new Date().toISOString() })
      .eq("order_id", c.order_id)
      .in("status", ["queued", "launching"]);

    await supabaseAdmin
      .from("joki_orders")
      .update({
        ram_join_status: "joined",
        ram_join_error: null,
        ram_join_at: atIso,
        ...(c.ram_autojoin_at ? {} : { ram_autojoin_at: atIso }),
      })
      .eq("order_id", c.order_id);

    await compensateDowntime(c.order_id, at);
    out.push({ order_id: c.order_id, username: acc.username, need_shot: !c.ram_shot_path });
  }
  return NextResponse.json({ success: true, orders: out });
}
