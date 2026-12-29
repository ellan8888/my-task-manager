// Rekap PDF Jual Item: pendapatan bersih, modal, dan untung per hari / per item untuk satu periode.
// Dibuat di browser (jsPDF dimuat hanya saat tombol diklik) dari /api/jual-item/restock/report.

type Line = { product_id: number; name: string; game: string; orders: number; qty: number; income: number; cost: number; profit: number; no_cost: number };
type Day = { date: string; orders: number; qty: number; income: number; cost: number; profit: number; no_cost: number; estimated: number; items: Line[] };
type Restock = { product_name: string | null; kind: string; qty: number; price: number; currency: string; rate: number | null; cost_idr: number; avg_after: number; note: string | null; created_at: string };
export type Report = {
  from: string;
  to: string;
  game: string | null;
  totals: { orders: number; qty: number; income: number; cost: number; profit: number; no_cost: number; estimated: number } | null;
  items: Line[];
  days: Day[];
  restocks: Restock[];
};

const rp = (n: number) => (n < 0 ? "-Rp" : "Rp") + Math.round(Math.abs(n)).toLocaleString("id-ID");
const rp2 = (n: number) => "Rp" + n.toLocaleString("id-ID", { maximumFractionDigits: 2 });
const longDate = (d: string) =>
  new Date(d + "T00:00:00").toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const shortDate = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const period = (r: Report) => (r.from === r.to ? longDate(r.from) : `${shortDate(r.from)} – ${shortDate(r.to)}`);

const INK: [number, number, number] = [30, 27, 46];
const MUTED: [number, number, number] = [110, 106, 128];
const ACCENT: [number, number, number] = [109, 40, 217];
const GOOD: [number, number, number] = [4, 120, 87];
const BAD: [number, number, number] = [190, 18, 60];

export async function downloadReportPdf(r: Report) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  const M = 14;
  const t = r.totals || { orders: 0, qty: 0, income: 0, cost: 0, profit: 0, no_cost: 0, estimated: 0 };

  // ── kepala
  doc.setFillColor(...ACCENT);
  doc.rect(0, 0, W, 4, "F");
  doc.setTextColor(...INK);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("Rekap Penjualan Item", M, 18);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(...MUTED);
  doc.text(`Allan CH Store · ${r.game || "Semua game"} · ${period(r)}`, M, 25);
  doc.text(`Dibuat ${new Date().toLocaleString("id-ID", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })} WIB`, M, 30);

  // ── ringkasan
  const boxes: [string, string, [number, number, number]][] = [
    ["Pendapatan bersih", rp(t.income), INK],
    ["Modal", rp(t.cost), INK],
    ["Untung bersih", rp(t.profit), t.profit < 0 ? BAD : GOOD],
    ["Terjual", `${t.qty.toLocaleString("id-ID")} (${t.orders} order)`, INK],
  ];
  const bw = (W - 2 * M - 3 * 4) / 4;
  boxes.forEach(([label, value, color], i) => {
    const x = M + i * (bw + 4);
    doc.setDrawColor(226, 224, 236);
    doc.setFillColor(248, 247, 252);
    doc.roundedRect(x, 36, bw, 20, 2, 2, "FD");
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text(label, x + 3, 42);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(...color);
    doc.text(value, x + 3, 50.5);
    doc.setFont("helvetica", "normal");
  });
  let y = 62;
  doc.setFontSize(8.5);
  doc.setTextColor(...MUTED);
  const margin = t.cost > 0 ? ` Untung ${Math.round((t.profit / t.cost) * 100)}% dari modal.` : "";
  const notes = [
    `Pendapatan bersih = uang yang diterima dari Itemku (sudah dipotong biaya Itemku). Modal = modal rata-rata saat order terkirim.${margin}`,
  ];
  if (t.no_cost) notes.push(`${t.no_cost} order belum punya modal dan tidak dihitung dalam modal & untung.`);
  if (t.estimated) notes.push(`${t.estimated} order memakai modal rata-rata sekarang (modal belum terkunci saat order terkirim).`);
  for (const n of notes) {
    const lines = doc.splitTextToSize(n, W - 2 * M);
    doc.text(lines, M, y);
    y += lines.length * 4;
  }

  const head = (title: string, yy: number) => {
    if (yy > doc.internal.pageSize.getHeight() - 40) {
      doc.addPage(); // judul tidak tertinggal sendirian di bawah halaman
      yy = 18;
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(...INK);
    doc.text(title, M, yy);
    doc.setFont("helvetica", "normal");
    return yy + 3;
  };
  const tableStyle = {
    theme: "grid" as const,
    styles: { font: "helvetica", fontSize: 8.5, cellPadding: 1.8, textColor: INK, lineColor: [226, 224, 236] as [number, number, number], lineWidth: 0.2 },
    headStyles: { fillColor: [243, 240, 255] as [number, number, number], textColor: ACCENT, fontStyle: "bold" as const },
    margin: { left: M, right: M },
  };
  const profitCell = (v: number, noCost: number) => ({
    content: noCost && !v ? "-" : rp(v),
    styles: { textColor: v < 0 ? BAD : GOOD, fontStyle: "bold" as const },
  });
  const lastY = () => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

  if (!r.days.length) {
    head("Tidak ada order terkirim di periode ini.", y + 6);
  } else {
    // ── per hari
    autoTable(doc, {
      ...tableStyle,
      startY: head("Per hari", y + 5),
      head: [["Tanggal", "Order", "Terjual", "Pendapatan", "Modal", "Untung"]],
      body: [
        ...r.days.map((d) => [shortDate(d.date), d.orders, d.qty, rp(d.income), rp(d.cost), profitCell(d.profit, d.no_cost)]),
        [
          { content: "Total", styles: { fontStyle: "bold" } },
          t.orders,
          t.qty,
          { content: rp(t.income), styles: { fontStyle: "bold" } },
          { content: rp(t.cost), styles: { fontStyle: "bold" } },
          profitCell(t.profit, t.no_cost),
        ],
      ],
      columnStyles: { 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" }, 5: { halign: "right" } },
    });

    // ── per item (periode)
    autoTable(doc, {
      ...tableStyle,
      startY: head("Per item", lastY() + 9),
      head: [["Item", "Game", "Terjual", "Pendapatan", "Modal", "Untung"]],
      body: r.items.map((l) => [l.name, l.game, l.qty, rp(l.income), l.no_cost ? "belum diisi" : rp(l.cost), profitCell(l.profit, l.no_cost)]),
      columnStyles: { 0: { cellWidth: 62 }, 2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" }, 5: { halign: "right" } },
    });

    // ── rincian tiap hari (bila lebih dari satu hari)
    if (r.days.length > 1) {
      const body: unknown[] = [];
      for (const d of [...r.days].reverse()) {
        body.push([
          {
            content: `${longDate(d.date)} — untung ${rp(d.profit)}`,
            colSpan: 5,
            styles: { fillColor: [248, 247, 252], fontStyle: "bold", textColor: INK },
          },
        ]);
        for (const l of d.items) body.push([`   ${l.name}`, l.qty, rp(l.income), l.no_cost ? "belum diisi" : rp(l.cost), profitCell(l.profit, l.no_cost)]);
      }
      autoTable(doc, {
        ...tableStyle,
        startY: head("Rincian per hari", lastY() + 9),
        head: [["Item terjual", "Terjual", "Pendapatan", "Modal", "Untung"]],
        body: body as never,
        columnStyles: { 0: { cellWidth: 78 }, 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" } },
      });
    }
  }

  // ── restock di periode ini
  if (r.restocks.length) {
    autoTable(doc, {
      ...tableStyle,
      startY: head("Restock & modal di periode ini", (r.days.length ? lastY() : y) + 9),
      head: [["Waktu", "Item", "Jumlah", "Harga / unit", "Total", "Modal rata-rata"]],
      body: r.restocks.map((x) => [
        new Date(x.created_at).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }),
        `${x.product_name || ""}${x.note ? ` (${x.note})` : ""}`,
        x.kind === "set" ? "atur modal" : x.qty.toLocaleString("id-ID"),
        x.currency === "USDT" ? `${Number(x.price).toLocaleString("id-ID", { maximumFractionDigits: 4 })} USDT = ${rp2(Number(x.cost_idr))}` : rp2(Number(x.cost_idr)),
        x.kind === "set" ? "-" : rp(Number(x.cost_idr) * x.qty),
        rp2(Number(x.avg_after)),
      ]),
      columnStyles: { 2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" }, 5: { halign: "right" } },
    });
  }

  // ── nomor halaman
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text(`Allan CH Store · Rekap Penjualan Item · ${period(r)}`, M, doc.internal.pageSize.getHeight() - 8);
    doc.text(`${i} / ${pages}`, W - M, doc.internal.pageSize.getHeight() - 8, { align: "right" });
  }

  const slug = (r.game || "semua-game").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  doc.save(`rekap-jual-item_${slug}_${r.from}${r.from === r.to ? "" : "_" + r.to}.pdf`);
}
