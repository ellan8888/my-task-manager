// app/api/bot/ram/next/route.ts — bot di PC minta antrean join berikutnya.
// Sekalian memasukkan card yang baru processing ke antrean (join otomatis). Satu per satu: kalau masih ada yang
// "launching", tidak ada antrean baru yang diberikan.
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isBotRequest } from "@/lib/auth";
import { queueAutoJoins } from "@/lib/ramJoin";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isBotRequest(request)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  let autoQueued = 0;
  try {
    autoQueued = await queueAutoJoins();
  } catch (e) {
    console.error("[RAM next] join otomatis gagal:", e);
  }

  // Perintah "susun jendela" yang menunggu (diambil sekali, perintah ganda digabung)
  let arrange: "all" | "visible" | null = null;
  const { data: cmds } = await supabaseAdmin
    .from("ram_commands")
    .update({ taken_at: new Date().toISOString() })
    .is("taken_at", null)
    .select("kind, user_id");
  const arr = (cmds ?? []).filter((c) => c.kind === "arrange" || c.kind === "arrange_all");
  if (arr.length) arrange = arr.some((c) => c.kind === "arrange_all") ? "all" : "visible";
  // Perintah "tutup jendela Roblox akun ini" (order selesai) — UserID unik
  const close = [...new Set((cmds ?? []).filter((c) => c.kind === "close" && c.user_id).map((c) => String(c.user_id)))];

  const { data, error } = await supabaseAdmin.rpc("ram_join_claim");
  if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  const job = Array.isArray(data) ? data[0] : null;

  if (job) {
    await supabaseAdmin
      .from("joki_orders")
      .update({ ram_join_status: "launching", ram_join_error: null, ram_join_at: new Date().toISOString() })
      .eq("order_id", job.order_id);
    // foto bukti masuk game hanya sekali per card (join ulang tidak memotret lagi)
    const { data: ord } = await supabaseAdmin
      .from("joki_orders")
      .select("ram_shot_path")
      .eq("order_id", job.order_id)
      .maybeSingle();
    const { data: acc } = await supabaseAdmin
      .from("ram_accounts")
      .select("username, user_id")
      .eq("username_lc", String(job.username).toLowerCase())
      .maybeSingle();
    return NextResponse.json({
      success: true,
      auto_queued: autoQueued,
      arrange,
      close,
      // RAM mencocokkan nama akun persis (huruf besar/kecil) → pakai ejaan dari RAM
      job: {
        ...job,
        username: acc?.username ?? job.username,
        place_id: String(job.place_id),
        user_id: acc?.user_id ? String(acc.user_id) : null,
        need_shot: !!ord && !ord.ram_shot_path,
      },
    });
  }
  // Tidak ada antrean join → ada permintaan foto ulang?
  const { data: shot } = await supabaseAdmin
    .from("joki_orders")
    .select("order_id, roblox_username")
    .not("ram_shot_requested_at", "is", null)
    .is("ram_shot_path", null)
    .eq("completed", false)
    .limit(1)
    .maybeSingle();
  if (shot) {
    await supabaseAdmin.from("joki_orders").update({ ram_shot_requested_at: null }).eq("order_id", shot.order_id);
    const { data: acc } = await supabaseAdmin
      .from("ram_accounts")
      .select("username, user_id")
      .eq("username_lc", String(shot.roblox_username || "").toLowerCase())
      .maybeSingle();
    if (acc?.user_id)
      return NextResponse.json({
        success: true,
        auto_queued: autoQueued,
        arrange,
      close,
        job: null,
        shot_request: { order_id: shot.order_id, username: acc.username, user_id: String(acc.user_id) },
      });
    await supabaseAdmin
      .from("joki_orders")
      .update({ ram_shot_error: "Akun tidak ada di RAM" })
      .eq("order_id", shot.order_id);
  }
  return NextResponse.json({ success: true, auto_queued: autoQueued, arrange, close, job: null });
}
