// app/api/bot/kaitun/status/route.ts — bot di PC mengirim keadaan Kaitun (Anime Pixel Legends) per order.
// Body: { plans: [{ order_id, username, status, source, steps:[{label,start,end}], heartbeat_at?, heartbeat_step?, alert? }] }
// Peringatan baru (alert berubah & belum dikirim) → notifikasi ke penjoki order itu.
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isBotRequest } from "@/lib/auth";
import { notify } from "@/lib/notify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Step = { label?: unknown; start?: unknown; end?: unknown };
type PlanIn = {
  order_id?: unknown;
  username?: unknown;
  status?: unknown;
  source?: unknown;
  steps?: unknown;
  heartbeat_at?: unknown;
  heartbeat_step?: unknown;
  alert?: unknown;
};

const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export async function POST(request: Request) {
  if (!isBotRequest(request)) return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const list: PlanIn[] = Array.isArray(body.plans) ? body.plans.slice(0, 200) : [];
  if (!list.length) return NextResponse.json({ success: true, saved: 0 });

  const rows = list
    .map((p) => {
      const order_id = str(p.order_id, 64);
      if (!order_id) return null;
      const steps = (Array.isArray(p.steps) ? (p.steps as Step[]) : []).slice(0, 30).map((s) => ({
        label: str(s.label, 80) || "-",
        start: num(s.start),
        end: num(s.end),
      }));
      const hb = num(p.heartbeat_at);
      return {
        order_id,
        username: str(p.username, 64),
        status: str(p.status, 16),
        source: str(p.source, 16),
        steps,
        heartbeat_at: hb ? new Date(hb * 1000).toISOString() : null,
        heartbeat_step: str(p.heartbeat_step, 80),
        alert: str(p.alert, 200),
        updated_at: new Date().toISOString(),
      };
    })
    .filter((r): r is NonNullable<typeof r> => !!r);

  const ids = rows.map((r) => r.order_id);
  const { data: before } = await supabaseAdmin.from("kaitun_plans").select("order_id, alert_notified").in("order_id", ids);
  const notified = new Map((before || []).map((b) => [b.order_id as string, (b.alert_notified as string | null) ?? null]));

  const { error } = await supabaseAdmin.from("kaitun_plans").upsert(rows, { onConflict: "order_id" });
  if (error) return NextResponse.json({ success: false, message: error.message }, { status: 500 });

  // Peringatan baru → notifikasi sekali (ke penjoki order; bawaan ellan)
  const fresh = rows.filter((r) => r.alert && r.alert !== notified.get(r.order_id));
  const cleared = rows.filter((r) => !r.alert && notified.get(r.order_id));
  if (fresh.length) {
    const { data: orders } = await supabaseAdmin
      .from("joki_orders")
      .select("order_id, joki_name")
      .in("order_id", fresh.map((r) => r.order_id));
    const owner = new Map((orders || []).map((o) => [o.order_id as string, ((o.joki_name as string) || "ellan").toLowerCase()]));
    for (const r of fresh) {
      try {
        await notify({
          to: owner.get(r.order_id) || "ellan",
          title: `Kaitun bermasalah — ${r.username || r.order_id}`,
          body: `${r.alert} (order ${r.order_id})`,
          url: "/joki",
          kind: "joki",
        });
      } catch {
        /* notifikasi gagal tidak menggagalkan simpan status */
      }
      await supabaseAdmin.from("kaitun_plans").update({ alert_notified: r.alert }).eq("order_id", r.order_id);
    }
  }
  for (const r of cleared) {
    await supabaseAdmin.from("kaitun_plans").update({ alert_notified: null }).eq("order_id", r.order_id);
  }
  return NextResponse.json({ success: true, saved: rows.length, alerted: fresh.length });
}
