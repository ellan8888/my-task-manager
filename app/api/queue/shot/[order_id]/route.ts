// app/api/queue/shot/[order_id]/route.ts — foto bukti masuk game untuk card & halaman pembeli (link antrean).
// Sama seperti halaman pembeli: cukup tahu nomor order. Diarahkan ke link sementara (5 menit) di penyimpanan privat.
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { shotUrl } from "@/lib/joinShot";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ order_id: string }> }) {
  const { order_id } = await ctx.params;
  const id = decodeURIComponent(order_id || "").replace(/\s*\([A-Z]{2}\)\s*$/, "").trim();
  if (!/^OD\d{6,}$/.test(id)) return NextResponse.json({ success: false }, { status: 400 });
  const { data } = await supabaseAdmin.from("joki_orders").select("ram_shot_path").eq("order_id", id).maybeSingle();
  const url = data?.ram_shot_path ? await shotUrl(data.ram_shot_path) : null;
  if (!url) return NextResponse.json({ success: false, message: "Belum ada foto" }, { status: 404 });
  return NextResponse.redirect(url, { status: 302, headers: { "Cache-Control": "no-store" } });
}
