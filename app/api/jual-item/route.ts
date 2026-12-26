// app/api/jual-item/route.ts — menu Jual Item (khusus superadmin).
//   GET  ?view=active|history&q=&limit=   → { orders, state, state_at, settings, commands }
//   POST { kind: "settings", config }      → simpan pengaturan (bot menerapkannya ±10 dtk)
//   POST { kind: "command", order_id, action, payload? } → aksi order (dijalankan bot ±10 dtk)
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSession, isSuperadmin } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LIVE = ["new", "need_username", "queued", "waiting_stock", "problem", "unmapped", "manual"];
const ACTIONS = ["deliver", "requeue", "set_username", "reprocess", "close"];

function guard(req: Request) {
  const s = getSession(req);
  if (!s) return { error: NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 }) };
  if (!isSuperadmin(s)) return { error: NextResponse.json({ success: false, message: "Khusus superadmin" }, { status: 403 }) };
  return { s };
}

export async function GET(req: Request) {
  const g = guard(req);
  if (g.error) return g.error;
  const u = new URL(req.url);
  if (u.searchParams.get("view") === "count") {
    // badge sidebar: order item yang sedang berjalan & yang perlu dicek
    const [live, attention] = await Promise.all([
      supabaseAdmin.from("item_orders").select("id", { count: "exact", head: true }).in("status", LIVE),
      supabaseAdmin.from("item_orders").select("id", { count: "exact", head: true }).in("status", ["problem", "unmapped", "waiting_stock"]),
    ]);
    return NextResponse.json({ success: true, live: live.count || 0, attention: attention.count || 0 });
  }
  const view = u.searchParams.get("view") === "history" ? "history" : "active";
  const q = (u.searchParams.get("q") || "").trim().slice(0, 60);
  const limit = Math.min(300, Math.max(10, Number(u.searchParams.get("limit")) || 100));

  let oq = supabaseAdmin.from("item_orders").select("*");
  if (view === "active") oq = oq.in("status", LIVE).order("created_at", { ascending: true }).limit(300);
  else {
    if (q) {
      const like = `%${q.replace(/[%_,()]/g, " ")}%`;
      oq = oq.or(`id.ilike.${like},title.ilike.${like},buyer.ilike.${like},buyer_display.ilike.${like},form_username.ilike.${like}`);
    }
    oq = oq.order("created_at", { ascending: false }).limit(limit);
  }
  const since = new Date(Date.now() - 86400_000).toISOString();
  const [orders, state, settings, commands, delivered24] = await Promise.all([
    oq,
    supabaseAdmin.from("item_bot_state").select("state, updated_at").eq("id", 1).maybeSingle(),
    supabaseAdmin.from("item_settings").select("config, version, updated_by, updated_at").eq("id", 1).maybeSingle(),
    supabaseAdmin
      .from("item_commands")
      .select("id, order_id, action, status, result, requested_by, created_at, done_at")
      .order("id", { ascending: false })
      .limit(30),
    supabaseAdmin.from("item_orders").select("id", { count: "exact", head: true }).eq("status", "delivered").gte("delivered_at", since),
  ]);
  if (orders.error) return NextResponse.json({ success: false, message: orders.error.message }, { status: 500 });
  return NextResponse.json({
    success: true,
    orders: orders.data || [],
    state: state.data?.state || null,
    state_at: state.data?.updated_at || null,
    settings: settings.data || null,
    commands: commands.data || [],
    delivered_24h: delivered24.count || 0,
  });
}

const cleanList = (v: unknown) =>
  Array.isArray(v)
    ? v.map((x) => String(x ?? "").trim().replace(/^@/, "").slice(0, 60)).filter(Boolean).slice(0, 50)
    : [];

export async function POST(req: Request) {
  const g = guard(req);
  if (g.error) return g.error;
  const who = g.s!.username;
  const b = await req.json().catch(() => ({}));

  if (b.kind === "settings") {
    const c = b.config && typeof b.config === "object" ? b.config : null;
    if (!c) return NextResponse.json({ success: false, message: "pengaturan kosong" }, { status: 400 });
    const stock = cleanList(c.stock_accounts);
    if (!stock.length) return NextResponse.json({ success: false, message: "Akun stok APL wajib diisi" }, { status: 400 });
    const chop = c.chop && typeof c.chop === "object" ? c.chop : {};
    if (chop.enabled && !String(chop.stock_account || "").trim())
      return NextResponse.json({ success: false, message: "Akun stok Chop a Tree wajib diisi kalau Chop aktif" }, { status: 400 });
    const { data: cur } = await supabaseAdmin.from("item_settings").select("config, version").eq("id", 1).maybeSingle();
    const merged = { ...(cur?.config || {}), ...c, stock_accounts: stock, restock_accounts: cleanList(c.restock_accounts), friend_whitelist: cleanList(c.friend_whitelist) };
    const version = (cur?.version || 0) + 1;
    const { error } = await supabaseAdmin
      .from("item_settings")
      .upsert({ id: 1, config: merged, version, updated_by: who, updated_at: new Date().toISOString() }, { onConflict: "id" });
    if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    return NextResponse.json({ success: true, version });
  }

  if (b.kind === "command") {
    const orderId = typeof b.order_id === "string" ? b.order_id.trim() : "";
    const action = typeof b.action === "string" ? b.action : "";
    if (!orderId || !ACTIONS.includes(action)) return NextResponse.json({ success: false, message: "aksi tidak valid" }, { status: 400 });
    const payload: Record<string, string> = {};
    if (action === "set_username") {
      const un = String(b.payload?.username || "").trim().replace(/^@/, "");
      if (!/^[A-Za-z0-9_]{3,20}$/.test(un))
        return NextResponse.json({ success: false, message: "Username Roblox tidak valid" }, { status: 400 });
      payload.username = un;
    }
    const { data: open } = await supabaseAdmin
      .from("item_commands")
      .select("id")
      .eq("order_id", orderId)
      .in("status", ["pending", "sent"])
      .limit(1);
    if (open?.length) return NextResponse.json({ success: false, message: "Masih ada aksi yang sedang dijalankan untuk order ini" }, { status: 409 });
    const { data, error } = await supabaseAdmin
      .from("item_commands")
      .insert({ order_id: orderId, action, payload, requested_by: who })
      .select("id")
      .single();
    if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    return NextResponse.json({ success: true, id: data.id });
  }

  return NextResponse.json({ success: false, message: "permintaan tidak dikenal" }, { status: 400 });
}
