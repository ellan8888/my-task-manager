// app/api/bot/ram/report/route.ts — bot di PC melaporkan hasil satu antrean join.
// Body: { id, status: "joined" | "failed", error? }
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isBotRequest } from "@/lib/auth";
import { extendOrderTime } from "@/lib/extendTime";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isBotRequest(request)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  let body: { id?: unknown; status?: unknown; error?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Body tidak valid" }, { status: 400 });
  }
  const id = Number(body.id);
  const status = body.status === "joined" ? "joined" : body.status === "failed" ? "failed" : null;
  if (!Number.isFinite(id) || !status) return NextResponse.json({ success: false, message: "id / status tidak valid" }, { status: 400 });
  const err = status === "failed" ? String(body.error ?? "Gagal join").slice(0, 300) : null;
  const now = new Date().toISOString();

  const { data: job, error } = await supabaseAdmin
    .from("ram_join_jobs")
    .update({ status, error: err, finished_at: now })
    .eq("id", id)
    .in("status", ["launching", "queued"])
    .select("order_id")
    .maybeSingle();
  if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  if (!job) return NextResponse.json({ success: true, ignored: true });

  await supabaseAdmin
    .from("joki_orders")
    .update({ ram_join_status: status, ram_join_error: err, ram_join_at: now })
    .eq("order_id", job.order_id);

  if (status === "joined") await compensateDowntime(job.order_id);
  return NextResponse.json({ success: true });
}

const MIN_COMPENSATE_SEC = 30;

/** Akun masuk game lagi setelah terputus → waktu joki diperpanjang sebesar lama akun di luar game. */
async function compensateDowntime(orderId: string) {
  const { data: o } = await supabaseAdmin
    .from("joki_orders")
    .select("ram_down_since, ram_downtime_sec, estimated_end_at, queue_status, completed, ram_drop_note")
    .eq("order_id", orderId)
    .maybeSingle();
  if (!o) return;
  if (!o.ram_down_since) {
    // tidak ada catatan waktu terputus, tapi kartu masih bertuliskan "join ulang" → tandai sudah masuk lagi
    if (o.ram_drop_note && / — join ulang$/.test(o.ram_drop_note)) {
      const hm = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
      await supabaseAdmin
        .from("joki_orders")
        .update({ ram_drop_note: `${o.ram_drop_note.split(" — ")[0]} — masuk lagi ${hm}` })
        .eq("order_id", orderId);
    }
    return;
  }
  const sec = Math.round((Date.now() - new Date(o.ram_down_since).getTime()) / 1000);
  const hmNow = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
  // order progress (tanpa hitung mundur), sudah selesai, atau terputus sebentar saja → tanpa tambah waktu,
  // tapi catatannya tetap ditutup ("— masuk lagi HH.MM") supaya card tidak terus terlihat "join ulang"
  if (!o.estimated_end_at || o.completed || o.queue_status !== "processing" || sec < MIN_COMPENSATE_SEC) {
    const patch: Record<string, unknown> = { ram_down_since: null };
    if (o.ram_drop_note) patch.ram_drop_note = `${o.ram_drop_note.split(" — ")[0]} — masuk lagi ${hmNow}`;
    await supabaseAdmin.from("joki_orders").update(patch).eq("order_id", orderId);
    return;
  }
  const minutes = Math.ceil(sec / 60);
  const note = `${(o.ram_drop_note || "").split(" — ")[0]} — masuk lagi ${hmNow}, waktu +${minutes} menit`;
  const r = await extendOrderTime(orderId, minutes, {
    ram_down_since: null,
    ram_downtime_sec: (o.ram_downtime_sec || 0) + minutes * 60,
    ram_drop_note: note,
  });
  if (!r.ok) console.error("[RAM report] ganti waktu gagal:", r.message);
}
