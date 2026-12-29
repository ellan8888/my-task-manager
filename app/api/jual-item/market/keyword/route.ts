// app/api/jual-item/market/keyword/route.ts — kata cari satu dagangan kita di Pasar (mode "cari per item kita").
//   POST { product_id, keyword } → beberapa kata cari dipisah koma; kosong = kembali memakai nama produk. Dipakai worker paling lambat 5 menit.
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSession, isSuperadmin } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const s = getSession(req);
  if (!s) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  if (!isSuperadmin(s)) return NextResponse.json({ success: false, message: "Khusus superadmin" }, { status: 403 });
  const b = await req.json().catch(() => ({}));
  const id = Number(b.product_id);
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ success: false, message: "Produk tidak valid" }, { status: 400 });
  const kw = typeof b.keyword === "string" ? b.keyword.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  const { error } = await supabaseAdmin.from("item_own_products").update({ search_keyword: kw || null }).eq("product_id", id);
  if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  return NextResponse.json({ success: true, keyword: kw || null });
}
