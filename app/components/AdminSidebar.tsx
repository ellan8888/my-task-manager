"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

type Props = {
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
};

type MenuItemBelow = {
  href: string;
  icon: string;
  label: string;
  active: boolean;
  badge?: string;
  badgeColor?: "red" | "emerald" | "amber";
  badgeTitle?: string;
  superadminOnly?: boolean;
  ellanOnly?: boolean;        // ⭐ NEW — cuma ellan
  migrasiOnly?: boolean;
};

function GroupLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-4 pt-4 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
      {children}
    </p>
  );
}

export default function AdminSidebar({ sidebarOpen, setSidebarOpen }: Props) {
  const [isDark, setIsDark] = useState(true);
  const pathname = usePathname();

  // ★ State untuk dropdown menu
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);

  // ★ State buat count order gagal
  const [failedCount, setFailedCount] = useState(0);

  // ★ Jumlah pengajuan tarik saldo yang menunggu (khusus superadmin)
  const [pendingWithdrawCount, setPendingWithdrawCount] = useState(0);

  // ⭐ State user yang login
  const [currentUser, setCurrentUser] = useState<{
    username: string;
    role: string;
    display_name: string;
  } | null>(null);

  // ══════════════════════════════════════════════════════
  // THEME STATE
  // ══════════════════════════════════════════════════════
  useEffect(() => {
    const savedTheme = localStorage.getItem("theme");
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const darkMode = savedTheme ? savedTheme === "dark" : prefersDark;
    setIsDark(darkMode);

    if (darkMode) {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, []);

  // ⭐ Fetch user yang login
  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((data) => {
        if (data.success && data.user) setCurrentUser(data.user);
      })
      .catch(console.error);
  }, []);

useEffect(() => {
  if (
    pathname.startsWith("/admin/stok-pribadi") ||
    pathname.startsWith("/admin/stock") ||
    pathname.startsWith("/admin/akun-laku") ||
    pathname.startsWith("/admin/migrate") // ⭐ Tambahkan ini
  ) {
    setOpenDropdown("akun");
  }
}, [pathname]);

  // ⭐ Cek apakah user ini superadmin
  const isSuperadmin =
    currentUser?.role === "superadmin" ||
    currentUser?.username?.toLowerCase() === "ellan";
    // ⭐ Cek apakah user ini ellan
const isEllan = currentUser?.username?.toLowerCase() === "ellan";

  // ⭐ Fetch count order gagal — cuma kalau superadmin
  useEffect(() => {
    if (!isSuperadmin) return;

    const fetchFailedCount = async () => {
      try {
        const res = await fetch("/api/queue/failed");
        const data = await res.json();
        if (data.success && Array.isArray(data.data)) {
          setFailedCount(data.data.length);
        }
      } catch {
        // silent fail
      }
    };

    fetchFailedCount();
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") fetchFailedCount();
    }, 30000);
    return () => clearInterval(interval);
  }, [isSuperadmin]);

  // ⭐ Fetch jumlah pengajuan tarik saldo yang menunggu — cuma kalau superadmin
  //    Dicek tiap 20 detik, saat pindah halaman, dan saat tab dibuka lagi
  useEffect(() => {
    if (!isSuperadmin) return;

    const fetchPendingWithdraw = async () => {
      try {
        const res = await fetch("/api/withdrawals?status=pending");
        const data = await res.json();
        if (data.success && Array.isArray(data.data)) {
          setPendingWithdrawCount(
            data.data.filter((w: { note?: string | null }) => !(w.note || "").startsWith("[BELI CODE]")).length
          );
        }
      } catch {
        // silent fail
      }
    };

    fetchPendingWithdraw();
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") fetchPendingWithdraw();
    }, 20000);
    const onVisible = () => {
      if (document.visibilityState === "visible") fetchPendingWithdraw();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [isSuperadmin, pathname]);

  const toggleTheme = () => {
    const newMode = !isDark;
    setIsDark(newMode);
    localStorage.setItem("theme", newMode ? "dark" : "light");

    if (newMode) {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  };

  const toggleDropdown = (key: string) => {
    setOpenDropdown(openDropdown === key ? null : key);
  };

  // ══════════════════════════════════════════════════════
  // SUB-MENU UNTUK DROPDOWN "AKUN"
  // ══════════════════════════════════════════════════════
    // ══════════════════════════════════════════════════════
  // SUB-MENU UNTUK DROPDOWN "AKUN"
  // ══════════════════════════════════════════════════════
  
  // ⭐ Hanya ellan / superadmin yang bisa akses menu migrasi
  const canAccessMigrasi = 
    currentUser?.role === "superadmin" || 
    currentUser?.username?.toLowerCase() === "ellan";

  const akunSubMenu = [
    {
      href: "/admin/stok-pribadi",
      icon: "fa-vault",
      label: "Stok Pribadi",
      active: pathname === "/admin/stok-pribadi",
    },
    {
      href: "/admin/stock",
      icon: "fa-boxes-stacked",
      label: "Stock Itemku",
      active: pathname === "/admin/stock",
    },
    {
      href: "/admin/akun-laku",
      icon: "fa-circle-check",
      label: "Akun Laku",
      active: pathname === "/admin/akun-laku",
    },
    // ⭐ MENU BARU: Migrasi Massal (Hanya muncul untuk ellan/superadmin)
    ...(canAccessMigrasi ? [{
      href: "/admin/migrate",
      icon: "fa-people-carry-box",
      label: "Migrasi Massal",
      active: pathname === "/admin/migrate",
    }] : []),
  ];

  const isAkunActive = akunSubMenu.some((item) => item.active);

  // ══════════════════════════════════════════════════════
  // ══════════════════════════════════════════════════════
  // MENU — dikelompokkan per bagian
  // Aturan akses TIDAK berubah: ellanOnly / superadminOnly
  // ══════════════════════════════════════════════════════
  const menuGroups: { key: string; label?: string; items: MenuItemBelow[] }[] = [
    {
      key: "utama",
      items: [
        { href: "/", icon: "fa-book-open", label: "Tugas Kuliah", active: pathname === "/" },
        { href: "/admin", icon: "fa-chart-line", label: "Dashboard Admin", active: pathname === "/admin" },
      ],
    },
    {
      key: "operasional",
      label: "Operasional",
      items: [
        { href: "/joki", icon: "fa-list-check", label: "Daftar Order Jokian", active: pathname === "/joki" },
        { href: "/queue", icon: "fa-list-ol", label: "Queue Jokian", active: pathname === "/queue", badge: "Live" },
        {
          href: "/admin/jual-item",
          icon: "fa-cart-flatbed",
          label: "Jual Item",
          active: pathname === "/admin/jual-item",
          superadminOnly: true,
        },
        {
          href: "/admin/game-roblox",
          icon: "fa-gamepad",
          label: "Game Roblox",
          active: pathname === "/admin/game-roblox",
          superadminOnly: true,
        },
        {
          href: "/admin/order-gagal",
          icon: "fa-triangle-exclamation",
          label: "Order Gagal",
          active: pathname === "/admin/order-gagal",
          badge: failedCount > 0 ? String(failedCount) : undefined,
          badgeColor: "red",
          superadminOnly: true,
        },
      ],
    },
    // (dropdown "Akun" dirender di antara Operasional dan Toko — isinya tidak diubah)
    {
      key: "toko",
      label: "Toko",
      items: [
        { href: "/admin/produk-terlaris", icon: "fa-ranking-star", label: "Produk Terlaris", active: pathname === "/admin/produk-terlaris" },
        { href: "/admin/kategori", icon: "fa-folder-tree", label: "Kategori Link", active: pathname === "/admin/kategori" },
        { href: "/admin/harga-pasar", icon: "fa-chart-column", label: "Harga Pasar", active: pathname === "/admin/harga-pasar" },
        { href: "/admin/redeem", icon: "fa-ticket", label: "Code Redfinger", active: pathname === "/admin/redeem" },
        {
          href: "/admin/ganti-akun",
          icon: "fa-right-left",
          label: "Ganti Akun",
          active: pathname === "/admin/ganti-akun",
        },
        {
          href: "/admin/kirim-akun",
          icon: "fa-paper-plane",
          label: "Kirim Akun Manual",
          active: pathname === "/admin/kirim-akun",
          ellanOnly: true,
        },
      ],
    },
    {
      key: "keuangan",
      label: "Keuangan",
      items: [
        {
          href: "/admin/withdrawals",
          icon: "fa-wallet",
          label: "Penarikan",
          active: pathname === "/admin/withdrawals",
          badge: isSuperadmin && pendingWithdrawCount > 0 ? String(pendingWithdrawCount) : undefined,
          badgeColor: "amber",
          badgeTitle: `${pendingWithdrawCount} pengajuan tarik saldo menunggu persetujuan`,
        },
        {
          href: "/admin/riwayat-saldo",
          icon: "fa-clock-rotate-left",
          label: "Riwayat Saldo",
          active: pathname === "/admin/riwayat-saldo",
        },
        {
          href: "/admin/pendapatan",
          icon: "fa-people-group",
          label: "Pendapatan Tim",
          active: pathname === "/admin/pendapatan",
          ellanOnly: true,
        },
        {
          href: "/admin/fee-report",
          icon: "fa-money-bill-trend-up",
          label: "Laporan Fee",
          active: pathname === "/admin/fee-report",
          ellanOnly: true,
        },
      ],
    },
  ];

  // ⭐ Filter menu berdasarkan role (sama seperti sebelumnya)
  const canSee = (item: MenuItemBelow) => {
    if (item.ellanOnly) return isEllan; // menu khusus ellan
    if (item.superadminOnly) return isSuperadmin; // menu khusus superadmin
    return true; // menu default — semua role bisa akses
  };

  const visibleGroups = menuGroups
    .map((g) => ({ ...g, items: g.items.filter(canSee) }))
    .filter((g) => g.items.length > 0);

  // Di HP, tutup sidebar setelah klik menu
  const closeOnMobile = () => {
    if (window.innerWidth < 768) setSidebarOpen(false);
  };

  const renderItem = (item: MenuItemBelow) => (
    <Link
      key={item.href}
      href={item.href}
      onClick={closeOnMobile}
      className={`flex items-center space-x-3.5 px-4 py-3 rounded-2xl text-sm font-semibold transition-all group border ${
        item.active
          ? "bg-violet-100 dark:bg-violet-500/15 text-violet-700 dark:text-violet-200 border-violet-200 dark:border-violet-500/40"
          : "text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200 border-transparent"
      }`}
    >
      <i
        className={`fa-solid ${item.icon} w-5 text-center ${
          item.active
            ? "text-violet-600 dark:text-violet-300"
            : "group-hover:text-violet-500 dark:group-hover:text-violet-400"
        } transition`}
      ></i>
      <span>{item.label}</span>

      {item.badge && (
        <span
          title={item.badgeTitle}
          className={`ml-auto text-[10px] px-2 py-0.5 rounded font-mono ${
            item.badgeColor === "red"
              ? "bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-300"
              : item.badgeColor === "amber"
                ? "inline-flex items-center gap-1.5 font-bold bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300"
                : "bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
          }`}
        >
          {item.badgeColor === "amber" && (
            <span className="relative flex w-1.5 h-1.5">
              <span className="absolute inset-0 rounded-full bg-amber-500 animate-ping opacity-75"></span>
              <span className="relative w-1.5 h-1.5 rounded-full bg-amber-500"></span>
            </span>
          )}
          {item.badge}
        </span>
      )}

      {item.active && !item.badge && <span className="ml-auto w-2 h-2 rounded-full bg-violet-500"></span>}
    </Link>
  );


  return (
    <>
      {/* MOBILE OVERLAY */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-slate-950/40 dark:bg-slate-950/70 backdrop-blur-sm z-40 md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* SIDEBAR */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-72 h-screen bg-white dark:bg-slate-900/95 backdrop-blur-xl border-r border-slate-200 dark:border-slate-800/80 flex flex-col justify-between p-5 transform-gpu will-change-transform transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="overflow-y-auto custom-scrollbar">
          {/* Logo */}
          <div className="flex items-center justify-between pb-6 border-b border-slate-200 dark:border-slate-800/80">
            <div className="flex items-center space-x-3.5">
              <div className="w-11 h-11 rounded-2xl bg-linear-to-tr from-violet-600 via-indigo-600 to-purple-500 flex items-center justify-center text-white shadow-lg shadow-violet-600/30 ring-2 ring-violet-500/20">
                <i className="fa-solid fa-shield-halved text-xl"></i>
              </div>
              <div>
                <h1 className="font-extrabold text-lg leading-tight tracking-tight text-slate-900 dark:text-white">
                  Admin Panel
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-medium flex items-center gap-1.5 mt-0.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                  Captain Hook Sync
                </p>
              </div>
            </div>
          </div>

          {/* Menu */}
          <nav className="mt-6 space-y-1.5">
            {visibleGroups.map((group) => (
              <div key={group.key} className="space-y-1.5">
                {group.label && <GroupLabel>{group.label}</GroupLabel>}
                {group.items.map(renderItem)}

                {/* Dropdown "Akun" — isi & perilaku sama seperti sebelumnya */}
                {group.key === "operasional" && (
                  <>
                    <div className="pt-3 mt-3 border-t border-slate-200 dark:border-slate-800/80">
                      <button
                        onClick={() => toggleDropdown("akun")}
                        className={`w-full flex items-center space-x-3.5 px-4 py-3 rounded-2xl text-sm font-semibold transition-all group ${
                          isAkunActive
                            ? "bg-violet-100 dark:bg-violet-500/15 text-violet-700 dark:text-violet-200 border border-violet-200 dark:border-violet-500/40"
                            : "text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200"
                        }`}
                      >
                        <i
                          className={`fa-solid fa-user-shield w-5 text-center ${
                            isAkunActive
                              ? "text-violet-600 dark:text-violet-300"
                              : "group-hover:text-violet-500 dark:group-hover:text-violet-400"
                          } transition`}
                        ></i>
                        <span>Akun</span>
                        <i
                          className={`fa-solid fa-chevron-down ml-auto text-xs transition-transform duration-200 ${
                            openDropdown === "akun" ? "rotate-180" : ""
                          }`}
                        ></i>
                      </button>

                      <div className="collapse-grid" data-open={openDropdown === "akun"} aria-hidden={openDropdown !== "akun"} inert={openDropdown !== "akun"}>
                        <div>
                        <div className="mt-1 ml-4 pl-4 border-l-2 border-slate-200 dark:border-slate-800 space-y-1">
                          {akunSubMenu.map((item) => (
                            <Link
                              key={item.href}
                              href={item.href}
                              onClick={closeOnMobile}
                              className={`flex items-center space-x-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all group ${
                                item.active
                                  ? "bg-violet-50 dark:bg-violet-500/10 text-violet-700 dark:text-violet-200"
                                  : "text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200"
                              }`}
                            >
                              <i
                                className={`fa-solid ${item.icon} w-4 text-center text-xs ${
                                  item.active
                                    ? "text-violet-600 dark:text-violet-300"
                                    : "group-hover:text-violet-500 dark:group-hover:text-violet-400"
                                } transition`}
                              ></i>
                              <span>{item.label}</span>
                              {item.active && (
                                <span className="ml-auto w-1.5 h-1.5 rounded-full bg-violet-500"></span>
                              )}
                            </Link>
                          ))}
                        </div>
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </div>
            ))}
          </nav>
        </div>

        {/* Bottom: User + Theme */}
        <div className="space-y-4 pt-4 border-t border-slate-200 dark:border-slate-800/80">
          <Link
            href="/"
            className="flex items-center justify-between p-3 rounded-2xl bg-slate-100 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800/80 hover:border-violet-500/50 hover:bg-violet-50 dark:hover:bg-violet-500/10 transition-all group cursor-pointer"
          >
            <div className="flex items-center space-x-3">
              <div className="relative">
                <div className="w-9 h-9 rounded-xl bg-violet-100 dark:bg-violet-600/20 text-violet-600 dark:text-violet-400 border border-violet-200 dark:border-violet-500/30 flex items-center justify-center font-bold group-hover:scale-110 transition-transform">
                  {currentUser?.display_name?.[0]?.toUpperCase() ||
                    currentUser?.username?.[0]?.toUpperCase() ||
                    "E"}
                </div>
                <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 bg-emerald-500 border-2 border-white dark:border-slate-900 rounded-full"></span>
              </div>
              <div>
                <p className="text-sm font-bold text-slate-800 dark:text-slate-200 group-hover:text-violet-700 dark:group-hover:text-violet-300 transition capitalize">
                  {currentUser?.display_name || currentUser?.username || "Admin"}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                  <i className="fa-solid fa-shield-halved text-[9px]"></i>
                  {currentUser?.role === "superadmin"
                    ? "Superadmin"
                    : currentUser?.role || "Administrator"}
                </p>
              </div>
            </div>
            <i className="fa-solid fa-chevron-right text-slate-400 group-hover:text-violet-600 dark:group-hover:text-violet-400 group-hover:translate-x-0.5 transition-all text-xs"></i>
          </Link>

          <button
            onClick={toggleTheme}
            className="w-full flex items-center justify-center space-x-2 p-3 rounded-2xl bg-slate-100 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800/80 hover:bg-slate-200 dark:hover:bg-slate-800 transition"
            title={isDark ? "Mode Terang" : "Mode Gelap"}
          >
            <i
              className={`fa-solid ${
                isDark ? "fa-sun" : "fa-moon"
              } text-sm text-slate-700 dark:text-slate-300`}
            ></i>
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              {isDark ? "Mode Terang" : "Mode Gelap"}
            </span>
          </button>
        </div>
      </aside>
    </>
  );
}