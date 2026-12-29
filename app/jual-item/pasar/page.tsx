// app/jual-item/pasar/page.tsx — Jual Item → Pasar: harga item pesaing per game (APL, Chop a Tree, game lain
// yang ditambahkan dari pengaturan Pasar), kurs USDT, harga modal & untung bersih.
"use client";

import AppShell from "@/app/components/AppShell";
import { useCurrentUser } from "@/app/hooks/useCurrentUser";
import MarketView from "../MarketView";

export default function PasarPage() {
  const { user: currentUser } = useCurrentUser();
  return (
    <AppShell
      active="jual-pasar"
      title="Pasar"
      subtitle="Harga item pesaing di Itemku, dibandingkan dengan produk kita"
      currentUser={currentUser}
    >
      <MarketView />
    </AppShell>
  );
}
