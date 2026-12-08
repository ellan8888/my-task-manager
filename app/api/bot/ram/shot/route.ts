// app/api/bot/ram/shot/route.ts — bot di PC mengirim foto bukti masuk game.
//   POST ?order_id=OD…  body: PNG/JPEG mentah        → disimpan, tampil di card & halaman pembeli
//   POST JSON { order_id, error }                    → foto gagal diambil (ditampilkan di card)
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isBotRequest } from "@/lib/auth";
import { SHOT_MAX_BYTES, saveShot, sendShotToChat, sniffImage } from "@/lib/joinShot";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isBotRequest(request)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  const now = new Date().toISOString();

  if ((request.headers.get("content-type") || "").includes("application/json")) {
    const body = await request.json().catch(() => ({}));
    const orderId = String(body.order_id ?? "");
    const err = String(body.error ?? "Foto gagal diambil").slice(0, 200);
    if (!/^OD\d{6,}$/.test(orderId)) return NextResponse.json({ success: false, message: "order_id tidak valid" }, { status: 400 });
    await supabaseAdmin.from("joki_orders").update({ ram_shot_error: err }).eq("order_id", orderId);
    return NextResponse.json({ success: true });
  }

  const orderId = new URL(request.url).searchParams.get("order_id") || "";
  if (!/^OD\d{6,}$/.test(orderId)) return NextResponse.json({ success: false, message: "order_id tidak valid" }, { status: 400 });
  const buf = new Uint8Array(await request.arrayBuffer());
  if (!buf.length || buf.length > SHOT_MAX_BYTES)
    return NextResponse.json({ success: false, message: "Ukuran foto tidak valid" }, { status: 400 });
  const mime = sniffImage(buf);
  if (!mime) return NextResponse.json({ success: false, message: "Bukan PNG/JPEG" }, { status: 400 });

  const { data: order } = await supabaseAdmin.from("joki_orders").select("order_id").eq("order_id", orderId).maybeSingle();
  if (!order) return NextResponse.json({ success: false, message: "Order tidak ada (mungkin sudah selesai)" }, { status: 404 });

  try {
    const path = await saveShot(orderId, buf, mime);
    await supabaseAdmin
      .from("joki_orders")
      .update({ ram_shot_path: path, ram_shot_at: now, ram_shot_error: null })
      .eq("order_id", orderId);
    // kirim ke chat pembeli — sekali per card (foto ulang tidak dikirim lagi)
    const chat = await sendShotToChat(orderId).catch((e) => ({ ok: false, message: String(e) }));
    return NextResponse.json({ success: true, path, chat });
  } catch (e) {
    return NextResponse.json({ success: false, message: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
