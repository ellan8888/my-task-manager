// app/api/bot/scripts/route.ts — script game per akun yang ditentukan dari jenis order.
//   GET → { assign: [{ username, script, order_id }] }
// Bot menulis tiap baris ke workspace Potassium (tokoku_script/<username>.txt); autoexec bigfroot_tokoku.luau
// membacanya saat akun masuk game. Akun tanpa baris di sini memakai BigFroot seperti biasa.
//   venyx: order PROGRESS di Steal An Egg (bukan Break and Steal An Egg).
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isBotRequest } from "@/lib/auth";
import { findRamAccount } from "@/lib/ramNames";

export const dynamic = "force-dynamic";

/** "… | Steal An Egg" tapi bukan "… | Break and Steal An Egg" */
const isStealAnEgg = (product: string | null) => /(^|[^a-z])steal an egg/i.test(product || "") && !/break\s*(and|&|n)\s*steal an egg/i.test(product || "");

export async function GET(request: Request) {
  if (!isBotRequest(request)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  const { data, error } = await supabaseAdmin
    .from("joki_orders")
    .select("order_id, product, roblox_username, order_type, queue_status")
    .eq("completed", false)
    .eq("order_type", "progress")
    .in("queue_status", ["waiting", "processing"])
    .ilike("product", "%steal an egg%")
    .limit(200);
  if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  const picked = (data || []).filter(
    (o) => isStealAnEgg(o.product as string | null) && (o.roblox_username as string | null)?.trim(),
  );
  // kartu boleh memakai nama lain akun (nama tampilan / alias RoALT) → kirim username ASLI (dibaca script di game)
  const assign = await Promise.all(
    picked.map(async (o) => {
      const card = String(o.roblox_username).trim().replace(/^@/, "");
      const acc = await findRamAccount(card);
      return { username: acc?.username ?? card, card_name: card, script: "venyx", order_id: o.order_id as string };
    }),
  );
  return NextResponse.json({ success: true, assign });
}
