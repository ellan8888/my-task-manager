// app/api/bot/chat/context/route.ts — riwayat singkat satu percakapan untuk balasan otomatis bot (header x-bot-api-key)
//   GET ?conv=<conversation_id> → { success, order_id, owner, order_at, seller: [{ text, at }] }
//   seller = 10 pesan toko terakhir (bot memutuskan sendiri mana yang balasan otomatisnya);
//   order_id/order_at = order terakhir yang terkait percakapan (dari percakapan atau pesan). Hanya baca.
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isBotRequest } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!isBotRequest(req)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  const conv = (new URL(req.url).searchParams.get("conv") || "").trim();
  if (!conv || conv.length > 200) return NextResponse.json({ success: false, message: "conv wajib" }, { status: 400 });

  const [c, s, o] = await Promise.all([
    supabaseAdmin.from("chat_conversations").select("order_id, owner").eq("conversation_id", conv).maybeSingle(),
    supabaseAdmin.from("chat_messages").select("text, sent_at").eq("conversation_id", conv).eq("sender", "seller")
      .order("sent_at", { ascending: false }).limit(10),
    supabaseAdmin.from("chat_messages").select("order_id, sent_at").eq("conversation_id", conv).not("order_id", "is", null)
      .order("sent_at", { ascending: false }).limit(1),
  ]);
  const err = c.error || s.error || o.error;
  if (err) return NextResponse.json({ success: false, message: err.message }, { status: 500 });

  const msgOrder = o.data?.[0];
  const orderId = msgOrder?.order_id || c.data?.order_id || null;
  const orderAt = msgOrder?.sent_at || null;     // percakapan.order_id saja tidak punya waktu → tidak dianggap baru
  return NextResponse.json({
    success: true,
    order_id: orderId,
    owner: c.data?.owner || null,
    order_at: orderAt,
    seller: (s.data || []).map((m) => ({ text: m.text, at: m.sent_at })),
  });
}
