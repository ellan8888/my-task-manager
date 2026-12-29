// app/api/market/rate/route.ts — kurs USDT → Rupiah real-time untuk Harga Pasar (staff yang login)
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { usdtRate } from "@/lib/usdtRate";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!getSession(req)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  try {
    return NextResponse.json({ success: true, rate: await usdtRate() });
  } catch (e) {
    return NextResponse.json({ success: false, message: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
