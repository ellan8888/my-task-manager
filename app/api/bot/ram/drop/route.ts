// app/api/bot/ram/drop/route.ts — bot di PC melapor akun terputus / kena kick / crash.
// Body: { user_id, kind: "disconnect" | "crash" | "elsewhere", code? }
// Hanya untuk card yang masih processing, di-join lewat RAM, dan tidak di HP Redfinger:
//   • disconnect / crash → join ulang otomatis (maks. MAX_PER_HOUR kali per jam per card)
//   • elsewhere (Error 273: akun dibuka di tempat lain, mis. pembeli login) → TIDAK join ulang, kabari penjoki
//   • cheat (di-kick anti-cheat game, mis. "removed for cheating | CODE BAC-…") → TIDAK join ulang (bisa berujung
//     banned di akun pembeli), kabari penjoki beserta pesan kick-nya
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isBotRequest } from "@/lib/auth";
import { loadGames, loadRamUsernames, queueJoin } from "@/lib/ramJoin";
import { notify } from "@/lib/notify";

export const dynamic = "force-dynamic";
const MAX_PER_HOUR = 3;

const hm = () =>
  new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });

export async function POST(request: Request) {
  if (!isBotRequest(request)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const userId = Number(body.user_id);
  const kind = ["disconnect", "crash", "elsewhere", "cheat"].includes(body.kind) ? (body.kind as string) : null;
  const kickMsg = String(body.message ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
  const code = /^\d{3}$/.test(String(body.code ?? "")) ? String(body.code) : "";
  if (!Number.isFinite(userId) || !kind) return NextResponse.json({ success: false, message: "Data tidak valid" }, { status: 400 });

  const { data: acc } = await supabaseAdmin.from("ram_accounts").select("username, username_lc").eq("user_id", userId).maybeSingle();
  if (!acc) return NextResponse.json({ success: true, action: "ignore" });

  const { data: orders } = await supabaseAdmin
    .from("joki_orders")
    .select("order_id, product, roblox_username, rf_slot, joki_name, ram_join_status, ram_join_at")
    .ilike("roblox_username", acc.username_lc.replace(/[%_\\]/g, "\\$&"))
    .eq("queue_status", "processing")
    .eq("completed", false)
    .is("rf_slot", null)
    .in("ram_join_status", ["joined", "failed"]);
  const order = orders?.[0];
  if (!order) return NextResponse.json({ success: true, action: "ignore" });

  // Kejadian dari sesi LAMA (sebelum akun terakhir kali berhasil masuk game) → abaikan.
  // Mencegah join ulang berulang dari jendela lama yang masih menampilkan "Disconnected".
  const at = Date.parse(String(body.at ?? ""));
  if (
    Number.isFinite(at) &&
    order.ram_join_status === "joined" &&
    order.ram_join_at &&
    new Date(order.ram_join_at).getTime() > at + 5_000
  ) {
    return NextResponse.json({ success: true, action: "ignore" });
  }
  // Error 273 tepat saat kita sendiri menjalankan akun ini (jendela lama ditendang oleh jendela baru) → abaikan
  if (
    kind === "elsewhere" &&
    Number.isFinite(at) &&
    order.ram_join_at &&
    Math.abs(new Date(order.ram_join_at).getTime() - at) < 120_000
  ) {
    return NextResponse.json({ success: true, action: "ignore" });
  }
  // Join ulang sedang antre / berjalan → jangan menambah antrean
  const { count: active } = await supabaseAdmin
    .from("ram_join_jobs")
    .select("id", { count: "exact", head: true })
    .eq("order_id", order.order_id)
    .in("status", ["queued", "launching"]);
  if ((active ?? 0) > 0) return NextResponse.json({ success: true, action: "ignore" });

  const what =
    kind === "crash" ? "Roblox tertutup tiba-tiba" : kind === "elsewhere" ? `akun dibuka di tempat lain (Error ${code})` : `terputus (Error ${code || "?"})`;
  const now = new Date().toISOString();
  const tell = (title: string, text: string) =>
    notify({ to: [...new Set([order.joki_name, "ellan"].filter(Boolean) as string[])], title, body: text, url: "/joki", kind: "joki" }).catch(
      () => {},
    );

  if (kind === "cheat") {
    await supabaseAdmin
      .from("joki_orders")
      .update({
        ram_drop_note: `${hm()} · di-kick anti-cheat — tidak join ulang`,
        ram_drop_at: now,
        ram_join_status: "failed",
        ram_join_error: `Di-kick anti-cheat: ${kickMsg || "removed for cheating"}`,
        ram_join_at: now,
      })
      .eq("order_id", order.order_id);
    await tell(
      `${acc.username} di-kick anti-cheat`,
      `${kickMsg || "Removed for cheating"}. Tidak dijoin ulang otomatis supaya akun pembeli tidak kena banned — cek dulu sebelum join lagi.`,
    );
    return NextResponse.json({ success: true, action: "notify" });
  }

  if (kind === "elsewhere") {
    await supabaseAdmin
      .from("joki_orders")
      .update({
        ram_drop_note: `${hm()} · ${what} — tidak join ulang`,
        ram_drop_at: now,
        ram_join_status: "failed",
        ram_join_error: "Akun dibuka di tempat lain — mungkin pembeli sedang login",
        ram_join_at: now,
      })
      .eq("order_id", order.order_id);
    await tell(`${acc.username} keluar dari game`, `Akun dibuka di tempat lain (Error ${code}) — mungkin pembeli sedang login. Tidak dijoin ulang otomatis.`);
    return NextResponse.json({ success: true, action: "notify" });
  }

  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await supabaseAdmin
    .from("ram_join_jobs")
    .select("id", { count: "exact", head: true })
    .eq("order_id", order.order_id)
    .eq("source", "rejoin")
    .gte("created_at", since);
  if ((count ?? 0) >= MAX_PER_HOUR) {
    await supabaseAdmin
      .from("joki_orders")
      .update({
        ram_drop_note: `${hm()} · ${what} — sudah ${MAX_PER_HOUR}x dalam 1 jam, join ulang dihentikan`,
        ram_drop_at: now,
        ram_join_status: "failed",
        ram_join_error: `Terlempar ${MAX_PER_HOUR}x dalam 1 jam — cek akunnya`,
        ram_join_at: now,
      })
      .eq("order_id", order.order_id);
    await tell(`${acc.username} terus terlempar`, `${what}. Sudah ${MAX_PER_HOUR}x dalam 1 jam, join ulang otomatis dihentikan — cek akunnya.`);
    return NextResponse.json({ success: true, action: "stop" });
  }

  const [games, ram] = await Promise.all([loadGames(), loadRamUsernames()]);
  const r = await queueJoin(order, "rejoin", { games, ramUsernames: ram.usernames, requestedBy: `rejoin:${kind}` });
  await supabaseAdmin
    .from("joki_orders")
    .update({
      ram_drop_note: `${hm()} · ${what} — ${r.ok ? "join ulang" : r.message}`,
      ram_drop_at: now,
    })
    .eq("order_id", order.order_id);
  return NextResponse.json({ success: true, action: r.ok ? "rejoin" : `skip: ${r.message}` });
}
