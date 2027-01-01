// app/jual-item/page.tsx — Jual Item → Order & Bot (order aktif, riwayat, stok akun). Pengaturan: /jual-item/pengaturan.
"use client";

import JualItemView from "./JualItemView";

export default function JualItemPage() {
  return <JualItemView view="orders" />;
}
