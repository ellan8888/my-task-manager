"use client";

import { useMemo, useState } from "react";
import { useToast } from "@/app/components/ToastProvider";

type W = {
  id: number;
  joki_name: string;
  amount: number;
  requested_at: string;
  bank_name?: string | null;
  account_number?: string | null;
  account_holder?: string | null;
};

type Props = { items: W[]; onClose: () => void; onDone: () => void };

const rp = (n: number) => "Rp " + Number(n || 0).toLocaleString("id-ID");

/** Kelompokkan pengajuan per rekening tujuan — satu transfer (dan satu bukti) per rekening. */
export function groupByAccount(items: W[]) {
  const m = new Map<string, { key: string; joki: string; bank: string; number: string; holder: string; rows: W[]; total: number }>();
  for (const w of items) {
    const key = `${w.joki_name}|${w.bank_name || ""}|${w.account_number || ""}`;
    const g = m.get(key) || {
      key,
      joki: w.joki_name,
      bank: w.bank_name || "Rekening belum diisi",
      number: w.account_number || "",
      holder: w.account_holder || "",
      rows: [],
      total: 0,
    };
    g.rows.push(w);
    g.total += Number(w.amount) || 0;
    m.set(key, g);
  }
  return [...m.values()].sort((a, b) => b.total - a.total);
}

export default function BulkPayModal({ items, onClose, onDone }: Props) {
  const toast = useToast();
  const groups = useMemo(() => groupByAccount(items), [items]);
  const total = groups.reduce((s, g) => s + g.total, 0);

  const [action, setAction] = useState<"approve" | "reject">("approve");
  const [files, setFiles] = useState<Record<string, { file: File; url: string }>>({});
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState("");
  const [error, setError] = useState("");

  const missing = groups.filter((g) => !files[g.key]).length;

  const pick = (key: string, f?: File | null) => {
    if (!f) return;
    if (!f.type.startsWith("image/")) return setError("Bukti harus gambar (JPG/PNG)");
    if (f.size > 5 * 1024 * 1024) return setError("Ukuran bukti maksimal 5MB");
    setError("");
    setFiles((p) => {
      if (p[key]) URL.revokeObjectURL(p[key].url);
      return { ...p, [key]: { file: f, url: URL.createObjectURL(f) } };
    });
  };

  const copy = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    toast.success(`${label} disalin`);
  };

  const submit = async () => {
    setError("");
    if (action === "approve" && missing) return setError(`Upload bukti transfer untuk ${missing} rekening lagi`);
    if (action === "reject" && !reason.trim()) return setError("Alasan reject wajib diisi");
    setBusy(true);
    try {
      let body: Record<string, unknown>;
      if (action === "approve") {
        const out: { ids: number[]; payment_proof_url: string }[] = [];
        for (let i = 0; i < groups.length; i++) {
          const g = groups[i];
          setStep(`Upload bukti ${i + 1}/${groups.length}…`);
          const fd = new FormData();
          fd.append("file", files[g.key].file);
          fd.append("withdrawalId", `bulk-${g.rows[0].id}`);
          const r = await fetch("/api/upload/payment-proof", { method: "POST", body: fd });
          const j = await r.json();
          if (!j.success) throw new Error(j.message || j.error || "Gagal upload bukti");
          out.push({ ids: g.rows.map((w) => w.id), payment_proof_url: j.url });
        }
        body = { action, groups: out, transfer_note: note };
      } else {
        body = { action, ids: items.map((w) => w.id), reject_reason: reason };
      }
      setStep(action === "approve" ? "Menyetujui…" : "Menolak…");
      const res = await fetch("/api/withdrawals/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await res.json();
      if (!j.success) throw new Error(j.message || j.error || "Gagal memproses");
      const skip = (j.skipped || []).length;
      if (action === "approve") toast.success(`${j.processed} pengajuan disetujui • ${rp(j.total)}`);
      else toast.info(`${j.processed} pengajuan ditolak`);
      if (skip) toast.info(`${skip} pengajuan dilewati karena sudah diproses sebelumnya`);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Terjadi kesalahan");
    } finally {
      setBusy(false);
      setStep("");
    }
  };

  return (
    <div className="space-y-4">
      {/* TOTAL */}
      <div className="p-4 rounded-xl bg-linear-to-br from-emerald-50 to-teal-50 dark:from-emerald-500/10 dark:to-teal-500/5 border border-emerald-200 dark:border-emerald-500/25">
        <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
          {items.length} pengajuan · {groups.length} rekening tujuan
        </p>
        <div className="flex items-end justify-between gap-3 mt-1">
          <p className="text-3xl font-black text-slate-900 dark:text-white tabular-nums">{rp(total)}</p>
          <button
            onClick={() => copy(String(total), "Total")}
            className="press text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-white/70 dark:bg-slate-900/60 border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300 hover:bg-white dark:hover:bg-slate-900 transition flex items-center gap-1.5"
          >
            <i className="fa-regular fa-copy text-[10px]"></i> Salin angka
          </button>
        </div>
      </div>

      {/* ACTION */}
      <div className="grid grid-cols-2 gap-2">
        {(["approve", "reject"] as const).map((a) => (
          <button
            key={a}
            onClick={() => setAction(a)}
            className={`press p-2.5 rounded-xl font-bold text-sm transition border-2 flex items-center justify-center gap-2 ${
              action === a
                ? a === "approve"
                  ? "bg-emerald-50 dark:bg-emerald-500/10 border-emerald-500 text-emerald-700 dark:text-emerald-300"
                  : "bg-rose-50 dark:bg-rose-500/10 border-rose-500 text-rose-700 dark:text-rose-300"
                : "bg-slate-50 dark:bg-slate-950/50 border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400"
            }`}
          >
            <i className={`fa-solid ${a === "approve" ? "fa-circle-check" : "fa-circle-xmark"}`}></i>
            {a === "approve" ? "Bayar & approve" : "Reject semua"}
          </button>
        ))}
      </div>

      {/* PER REKENING */}
      <div className="space-y-2.5 max-h-[46vh] overflow-y-auto custom-scrollbar pr-0.5">
        {groups.map((g) => {
          const f = files[g.key];
          return (
            <div key={g.key} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 overflow-hidden">
              <div className="p-3 flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-blue-100 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                  <i className="fa-solid fa-building-columns text-xs"></i>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-slate-900 dark:text-white capitalize truncate">{g.joki}</p>
                  <p className="text-[11px] text-blue-600 dark:text-blue-400 truncate">
                    {g.bank}
                    {g.number && <> • <span className="font-mono">{g.number}</span></>}
                    {g.holder && <span className="text-slate-500 dark:text-slate-400"> · a/n {g.holder}</span>}
                  </p>
                  <button
                    onClick={() => setOpen((p) => ({ ...p, [g.key]: !p[g.key] }))}
                    className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 mt-0.5 flex items-center gap-1"
                  >
                    {g.rows.length} pengajuan
                    <i className={`fa-solid fa-chevron-down text-[8px] transition-transform ${open[g.key] ? "rotate-180" : ""}`}></i>
                  </button>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-sm font-black text-amber-700 dark:text-amber-400 font-mono">{rp(g.total)}</p>
                  <div className="flex gap-1 justify-end mt-1">
                    {g.number && (
                      <button
                        onClick={() => copy(g.number, "Nomor rekening")}
                        title="Salin nomor rekening"
                        className="press w-7 h-7 rounded-lg bg-blue-100 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 hover:bg-blue-200 dark:hover:bg-blue-500/30 flex items-center justify-center"
                      >
                        <i className="fa-regular fa-copy text-[10px]"></i>
                      </button>
                    )}
                    <button
                      onClick={() => copy(String(g.total), "Nominal")}
                      title="Salin nominal"
                      className="press h-7 px-2 rounded-lg bg-amber-100 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-200 dark:hover:bg-amber-500/25 text-[10px] font-bold"
                    >
                      Rp
                    </button>
                  </div>
                </div>
              </div>

              {open[g.key] && (
                <div className="px-3 pb-2 -mt-1 space-y-1">
                  {g.rows.map((w) => (
                    <div key={w.id} className="flex justify-between text-[11px] text-slate-600 dark:text-slate-400 px-2 py-1 rounded-md bg-white dark:bg-slate-900/60">
                      <span>
                        {new Date(w.requested_at).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                      </span>
                      <span className="font-mono font-semibold">{rp(w.amount)}</span>
                    </div>
                  ))}
                </div>
              )}

              {action === "approve" && (
                <label
                  className={`flex items-center gap-3 mx-3 mb-3 p-2 rounded-lg border-2 border-dashed cursor-pointer transition ${
                    f
                      ? "border-emerald-400 bg-emerald-50 dark:bg-emerald-500/10"
                      : "border-slate-300 dark:border-slate-700 hover:border-emerald-400 hover:bg-emerald-50/50 dark:hover:bg-emerald-500/5"
                  }`}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    pick(g.key, e.dataTransfer.files?.[0]);
                  }}
                >
                  {f ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={f.url} alt="" className="w-10 h-10 rounded-md object-cover bg-white" />
                  ) : (
                    <span className="w-10 h-10 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center">
                      <i className="fa-solid fa-receipt"></i>
                    </span>
                  )}
                  <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200 flex-1">
                    {f ? "Bukti transfer siap" : "Upload bukti transfer"}
                    <span className="block font-normal text-slate-500 dark:text-slate-400">
                      {f ? "Klik untuk ganti" : `Satu bukti untuk ${rp(g.total)} • klik / seret gambar`}
                    </span>
                  </span>
                  {f ? <i className="fa-solid fa-circle-check text-emerald-500"></i> : <span className="text-rose-500 text-xs font-bold">*</span>}
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => pick(g.key, e.target.files?.[0])} />
                </label>
              )}
            </div>
          );
        })}
      </div>

      {action === "approve" ? (
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Catatan transfer (opsional)"
          className="w-full px-3 py-2.5 rounded-xl text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-emerald-500"
        />
      ) : (
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={2}
          placeholder="Alasan reject (wajib, dikirim ke semua yang dipilih)"
          className="w-full px-3 py-2.5 rounded-xl text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-rose-500"
        />
      )}

      {error && (
        <p className="text-xs font-semibold text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
          <i className="fa-solid fa-circle-exclamation"></i>
          {error}
        </p>
      )}

      <div className="flex gap-2">
        <button
          onClick={onClose}
          disabled={busy}
          className="press px-4 py-3 rounded-xl text-sm font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
        >
          Batal
        </button>
        <button
          onClick={submit}
          disabled={busy || (action === "approve" && missing > 0)}
          className={`press flex-1 px-4 py-3 rounded-xl text-sm font-bold text-white transition flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed ${
            action === "approve" ? "bg-linear-to-r from-emerald-600 to-green-600 hover:from-emerald-500 hover:to-green-500" : "bg-rose-600 hover:bg-rose-500"
          }`}
        >
          {busy ? (
            <>
              <i className="fa-solid fa-spinner fa-spin"></i> {step}
            </>
          ) : action === "approve" ? (
            <>
              <i className="fa-solid fa-circle-check"></i>
              {missing ? `Upload ${missing} bukti lagi` : `Approve ${items.length} • ${rp(total)}`}
            </>
          ) : (
            <>
              <i className="fa-solid fa-circle-xmark"></i> Reject {items.length} pengajuan
            </>
          )}
        </button>
      </div>
    </div>
  );
}
