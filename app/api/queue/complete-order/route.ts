import { NextResponse } from "next/server";
import { verifySession } from "@/lib/auth";
import { completeOrderCard } from "@/lib/completeOrder";
import { promoteQueue } from "@/lib/queuePromote";
import { cookies } from "next/headers";
import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

// ⭐ Helper verify signed cookie


export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { order_id, token } = body;

    if (!order_id) {
      return NextResponse.json(
        { success: false, message: "order_id wajib" },
        { status: 400 }
      );
    }

    // === AUTH: Admin (session valid) ATAU Buyer dengan token ===
    const cookieStore = await cookies();
    const session = cookieStore.get("auth_session")?.value;
    
    // ⭐ FIX: verify signed cookie
    const parsedSession = session
      ? verifySession(session, process.env.AUTH_SECRET!)
      : null;
    const isAdmin = !!parsedSession;

    console.log(
      `[CompleteOrder] order=${order_id} | isAdmin=${isAdmin} | session=${parsedSession?.username || "none"}`
    );

    // Ambil order
    const { data: order, error: fetchError } = await supabaseAdmin
      .from("joki_orders")
      .select("*")
      .eq("order_id", order_id)
      .maybeSingle();

    // Kalau order nggak ketemu → mungkin udah dihapus → return success (idempotent)
    if (fetchError || !order) {
      console.log(`[CompleteOrder] Order ${order_id} udah nggak ada (idempotent)`);
      return NextResponse.json({
        success: true,
        message: "Order sudah selesai",
        already_deleted: true,
      });
    }

    // Validasi auth
    if (!isAdmin) {
      if (!token || token !== order.confirm_token) {
        return NextResponse.json(
          { success: false, message: "Unauthorized" },
          { status: 401 }
        );
      }
      if (order.token_expires_at && new Date(order.token_expires_at) < new Date()) {
        return NextResponse.json(
          { success: false, message: "Token expired" },
          { status: 401 }
        );
      }
    }

    // === Tutup Roblox, hapus log egg, hapus card, kabari Discord ===
    const by = isAdmin ? "Admin" : "Buyer (auto)";
    const r = await completeOrderCard(order, by);
    if (r.error) {
      return NextResponse.json({ success: false, message: r.error }, { status: 500 });
    }
    if (r.already_deleted) {
      return NextResponse.json({ success: true, message: "Order sudah dihapus", already_deleted: true });
    }
    await promoteQueue().catch((e) => console.error("[CompleteOrder] promote gagal:", e));

    return NextResponse.json({ success: true, message: "Order selesai" });
  } catch (err: any) {
    console.error("[CompleteOrder] error:", err);
    return NextResponse.json(
      { success: false, message: err.message },
      { status: 500 }
    );
  }
}