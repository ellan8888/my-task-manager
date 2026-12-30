import { NextRequest, NextResponse } from "next/server";
import { verifySession } from "@/lib/auth";
import { cookies } from "next/headers";
import { createClient } from "@supabase/supabase-js";
import { notify } from "@/lib/notify";
import { emailWithdrawResult } from "@/lib/email";

export const runtime = "nodejs";

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const MAX_IDS = 200;

type Group = { ids: number[]; payment_proof_url?: string | null };

const rupiah = (n: number) => "Rp " + Number(n || 0).toLocaleString("id-ID");

/**
 * Proses banyak pengajuan penarikan sekaligus (superadmin).
 * approve: groups = [{ ids, payment_proof_url }] — satu bukti transfer per rekening tujuan.
 * reject : ids + reject_reason.
 * Hanya baris yang masih "pending" yang diubah (aman dari klik dobel / diproses di tab lain).
 * Notifikasi & email dikirim SEKALI per staff+rekening dengan totalnya, bukan per pengajuan.
 */
export async function POST(req: NextRequest) {
  try {
    const cookieStore = await cookies();
    const session = cookieStore.get("auth_session")?.value;
    const parsed = session ? verifySession(session, process.env.AUTH_SECRET!) : null;
    if (!parsed || parsed.role !== "superadmin") {
      return NextResponse.json({ success: false, message: "Cuma superadmin yang bisa approve" }, { status: 403 });
    }

    const body = await req.json();
    const action = body?.action;
    if (action !== "approve" && action !== "reject") {
      return NextResponse.json({ success: false, message: "action harus approve / reject" }, { status: 400 });
    }

    const cleanIds = (v: unknown) =>
      Array.from(new Set((Array.isArray(v) ? v : []).map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0)));

    let groups: Group[];
    if (action === "approve") {
      groups = (Array.isArray(body.groups) ? body.groups : [])
        .map((g: { ids?: unknown; payment_proof_url?: unknown }) => ({ ids: cleanIds(g?.ids), payment_proof_url: typeof g?.payment_proof_url === "string" ? g.payment_proof_url : null }))
        .filter((g: Group) => g.ids.length);
      if (groups.some((g) => !g.payment_proof_url)) {
        return NextResponse.json({ success: false, message: "Upload bukti transfer untuk setiap rekening dulu" }, { status: 400 });
      }
    } else {
      const reason = String(body.reject_reason || "").trim();
      if (!reason) return NextResponse.json({ success: false, message: "Alasan reject wajib diisi" }, { status: 400 });
      groups = [{ ids: cleanIds(body.ids) }];
    }

    const total = groups.reduce((s, g) => s + g.ids.length, 0);
    if (!total) return NextResponse.json({ success: false, message: "Pilih minimal satu pengajuan" }, { status: 400 });
    if (total > MAX_IDS) return NextResponse.json({ success: false, message: `Maksimal ${MAX_IDS} pengajuan sekali proses` }, { status: 400 });

    const transferNote = String(body.transfer_note || "").trim() || null;
    const rejectReason = String(body.reject_reason || "").trim() || null;
    const now = new Date().toISOString();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- baris withdrawals apa adanya (dipakai emailWithdrawResult)
    const done: any[] = [];
    for (const g of groups) {
      const update: Record<string, unknown> = {
        status: action === "approve" ? "approved" : "rejected",
        approved_at: now,
        approved_by: parsed.username,
      };
      if (action === "approve") {
        update.payment_proof_url = g.payment_proof_url;
        if (transferNote) update.transfer_note = transferNote;
      } else {
        update.reject_reason = rejectReason;
      }
      const { data, error } = await supabaseAdmin
        .from("withdrawals")
        .update(update)
        .in("id", g.ids)
        .eq("status", "pending")
        .select();
      if (error) {
        return NextResponse.json(
          { success: false, error: error.message, processed: done.map((d) => d.id) },
          { status: 500 }
        );
      }
      done.push(...(data || []));
    }

    // Satu notifikasi + email per staff & rekening, berisi total
    const bucket = new Map<string, typeof done>();
    for (const w of done) {
      const k = `${w.joki_name}|${w.bank_name || ""}|${w.account_number || ""}`;
      bucket.set(k, [...(bucket.get(k) || []), w]);
    }
    await Promise.all(
      [...bucket.values()].map(async (rows) => {
        const first = rows[0];
        const sum = rows.reduce((s, w) => s + (Number(w.amount) || 0), 0);
        const n = rows.length;
        try {
          await notify({
            to: first.joki_name,
            title: action === "approve" ? "Tarik Disetujui!" : "Tarik Ditolak",
            body:
              action === "approve"
                ? `${rupiah(sum)}${n > 1 ? ` (${n} pengajuan)` : ""} udah ditransfer${transferNote ? ` • ${transferNote}` : ""}`
                : `${rupiah(sum)}${n > 1 ? ` (${n} pengajuan)` : ""} • Alasan: ${rejectReason || "-"}`,
            url: "/admin",
            kind: "penarikan",
          });
        } catch (e) {
          console.error("[Push] bulk:", e);
        }
        const summary = {
          ...first,
          amount: sum,
          transfer_note:
            action === "approve"
              ? [n > 1 ? `${n} pengajuan dibayar sekaligus` : "", transferNote || ""].filter(Boolean).join(" • ")
              : first.transfer_note,
        };
        await emailWithdrawResult(summary, action).catch((e) => console.error("[Email] bulk:", e));
      })
    );

    const requested = groups.flatMap((g) => g.ids);
    const doneIds = new Set(done.map((d) => d.id));
    return NextResponse.json({
      success: true,
      processed: done.length,
      total: done.reduce((s, w) => s + (Number(w.amount) || 0), 0),
      skipped: requested.filter((id) => !doneIds.has(id)),
    });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
