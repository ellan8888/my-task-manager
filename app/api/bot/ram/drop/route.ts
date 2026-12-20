// app/api/bot/ram/drop/route.ts — bot di PC melapor akun terputus / kena kick / crash.
// Body: { user_id, kind: "disconnect" | "crash" | "elsewhere" | "cheat", code?, rejoin_by?: "roalt" | "bot" }
//   rejoin_by "roalt" → join ulang diurus RoALT di PC; di sini hanya dicatat (catatan card + hitung waktu hilang),
//   KECUALI elsewhere: RoALT tidak pernah menjoin ulang Error 264/273, jadi tetap dijoin ulang lewat antrean bot
// Hanya untuk card yang masih processing, di-join lewat RAM, dan tidak di HP Redfinger:
//   • disconnect / crash → join ulang otomatis (maks. MAX_PER_HOUR kali per jam per card)
//   • elsewhere (Error 273: akun dibuka di tempat lain, mis. pembeli login) → join ulang selama waktu joki berjalan (maks 3x/jam), waktu hilang tidak diganti
//   • cheat (di-kick anti-cheat game, mis. "removed for cheating | CODE BAC-…") → tetap join ulang seperti terputus
//     biasa (keputusan pemilik), hanya catatannya di card yang berbeda
import { cardIsAccount } from "@/lib/ramNames";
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

  const { data: acc } = await supabaseAdmin
    .from("ram_accounts")
    .select("username, username_lc, names")
    .eq("user_id", userId)
    .maybeSingle();
  if (!acc) return NextResponse.json({ success: true, action: "ignore" });

  const { data: orders } = await supabaseAdmin
    .from("joki_orders")
    .select("order_id, product, roblox_username, rf_slot, joki_name, ram_join_status, ram_join_at, ram_down_since")
    .not("roblox_username", "is", null)
    .eq("queue_status", "processing")
    .eq("completed", false)
    .is("rf_slot", null)
    .in("ram_join_status", ["joined", "failed"]);
  // username asli ATAU nama lain akun (nama tampilan / alias RoALT)
  const order = (orders ?? []).find((o) => cardIsAccount(o.roblox_username, acc));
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
    kind === "crash"
      ? "Roblox tertutup tiba-tiba"
      : kind === "elsewhere"
        ? `akun dibuka di tempat lain (Error ${code})`
        : kind === "cheat"
          ? `di-kick anti-cheat${kickMsg.match(/BAC-\d+/) ? ` (${kickMsg.match(/BAC-\d+/)![0]})` : ""}`
          : `terputus (Error ${code || "?"})`;
  const now = new Date().toISOString();
  const tell = (title: string, text: string) =>
    notify({ to: [...new Set([order.joki_name, "ellan"].filter(Boolean) as string[])], title, body: text, url: "/joki", kind: "joki" }).catch(
      () => {},
    );

  // "Akun dibuka di tempat lain" (Error 273, biasanya pembeli login) selagi waktu joki masih berjalan → tetap
  // dijoin ulang (permintaan pemilik toko). Batas MAX_PER_HOUR per jam mencegah saling tendang tanpa henti.
  // Waktu yang hilang karena pembeli login TIDAK diganti (ram_down_since tidak diisi).
  if (kind === "elsewhere") {
    await tell(
      `${acc.username} dibuka di tempat lain`,
      `Akun dibuka di perangkat lain (Error ${code}) — mungkin pembeli login. Waktu joki belum habis, jadi dijoin ulang otomatis.`,
    );
  }

  // Mulai menghitung waktu yang hilang (diganti saat akun berhasil masuk lagi) — pakai jam dari log Roblox.
  // Dibuka di tempat lain (pembeli login) → tidak diganti.
  const downSince =
    kind === "elsewhere"
      ? order.ram_down_since ?? null
      : order.ram_down_since ?? new Date(Number.isFinite(at) && at < Date.now() ? at : Date.now()).toISOString();

  // Join ulang diurus pengelola akun di PC (RoALT, sesuai pilihan pemilik) → di sini hanya dicatat: catatan di card dan
  // mulai menghitung waktu yang hilang. Saat RoALT berhasil memasukkan akunnya lagi, bot melapor lewat /bot/ram/joined
  // → card "Masuk game", catatan jadi "— masuk lagi HH.MM", dan waktunya diganti.
  // RoALT sendiri TIDAK pernah menjoin ulang "dibuka di tempat lain" (Error 264/273), jadi kasus itu tetap diurus
  // dari sini lewat antrean join bot (yang meluncurkan lewat RoALT) — dengan batas MAX_PER_HOUR yang sama.
  if (body.rejoin_by === "roalt" && kind !== "elsewhere") {
    await supabaseAdmin
      .from("joki_orders")
      .update({ ram_drop_note: `${hm()} · ${what} — join ulang oleh RoALT`, ram_drop_at: now, ram_down_since: downSince })
      .eq("order_id", order.order_id);
    return NextResponse.json({ success: true, action: "roalt" });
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
        ram_down_since: downSince,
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
      ram_down_since: downSince,
    })
    .eq("order_id", order.order_id);
  return NextResponse.json({
    success: true,
    action: r.ok ? "rejoin" : `skip: ${r.message}`,
    // bot mengabari pembeli lewat chat Itemku (hanya untuk "dibuka di tempat lain")
    order_id: kind === "elsewhere" && r.ok ? order.order_id : undefined,
  });
}
