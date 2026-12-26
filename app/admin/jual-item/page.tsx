// app/admin/jual-item/page.tsx — Jual Item dipindah ke /jual-item (sidebar utama). Link lama tetap jalan.
"use client";

import { useEffect } from "react";

export default function JualItemMoved() {
  useEffect(() => {
    window.location.replace("/jual-item" + window.location.search);
  }, []);
  return null;
}
