"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { Bell, BookOpen, Brain, ChartNoAxesColumn, ChevronLeft, ChevronRight, ContactRound, Database, GraduationCap, History, LayoutDashboard, ListChecks, LogOut, Menu, MessageSquareText, MessageSquareWarning, Terminal, UsersRound, X } from "lucide-react";
import { Suspense, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { apiRequest } from "@/lib/browser-api";

const menu = [
  { path: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { path: "murid", label: "Murid", icon: GraduationCap },
  { path: "materi", label: "Materi", icon: BookOpen },
  { path: "quiz", label: "Kategori Quiz", icon: Brain },
  { path: "forum", label: "Forum", icon: MessageSquareText },
  { path: "hasilbelajar", label: "Hasil belajar", icon: ChartNoAxesColumn },
  { path: "soal", label: "Quiz", icon: ListChecks },
  { path: "kontak", label: "Kontak", icon: ContactRound, developerOnly: true },
  { path: "akun", label: "Akun", icon: UsersRound, developerOnly: true },
  { path: "notifikasi", label: "Notifikasi Email", icon: Bell, developerOnly: true },
  { path: "feedback", label: "Feedback & Bug", icon: MessageSquareWarning, developerOnly: true },
  { path: "aktivitas", label: "Aktivitas", icon: History, developerOnly: true },
  { path: "developer/console", label: "Terminal", icon: Terminal, developerOnly: true },
  { path: "database", label: "Database & SQL", icon: Database, developerOnly: true },
];
type AdminRole = "developer_admin" | "teacher_admin";
const adminSidebarStorageKey = "courseup-admin-sidebar-collapsed";
const adminSidebarStorageEvent = "courseup-admin-sidebar-change";
let collapsedFallback = false;

function getCollapsedSnapshot() {
  try { return window.localStorage.getItem(adminSidebarStorageKey) === "true"; } catch { return collapsedFallback; }
}

function subscribeToCollapsedChange(onChange: () => void) {
  const notify = () => onChange();
  window.addEventListener("storage", notify);
  window.addEventListener(adminSidebarStorageEvent, notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(adminSidebarStorageEvent, notify);
  };
}

export default function AdminLayoutClient({ children, role }: { children: ReactNode; role: AdminRole }) {
  const basePath = role === "teacher_admin" ? "/teacher-admin" : "/developer-admin";
  const roleLabel = role === "teacher_admin" ? "Teacher Admin" : "Developer Admin";
  const pathname = usePathname() || `${basePath}/dashboard`;
  const visibleMenu = menu
    .filter(({ developerOnly }) => role === "developer_admin" || !developerOnly)
    .map(({ path, ...item }) => ({ ...item, href: `${basePath}/${path}` }));
  const collapsed = useSyncExternalStore(subscribeToCollapsedChange, getCollapsedSnapshot, () => false);
  const [drawerRoute, setDrawerRoute] = useState<string | null>(null);
  const drawerOpen = drawerRoute === pathname;
  const [logoutError, setLogoutError] = useState("");

  useEffect(() => {
    if (!drawerOpen) return;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerRoute(null);
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [drawerOpen]);

  function toggleCollapsed() {
    const next = !collapsed;
    collapsedFallback = next;
    try { window.localStorage.setItem(adminSidebarStorageKey, String(next)); } catch {}
    window.dispatchEvent(new Event(adminSidebarStorageEvent));
  }

  async function logout() {
    setLogoutError("");
    try {
      await apiRequest("/api/v1/auth/logout", { method: "POST" });
      window.location.replace("/login");
    } catch (error) {
      setLogoutError(error instanceof Error ? error.message : "Gagal keluar. Silakan coba lagi.");
    }
  }

  return <div className={`admin-layout${collapsed ? " is-collapsed" : ""}${drawerOpen ? " is-drawer-open" : ""}`}>
    <button className={`admin-drawer-backdrop${drawerOpen ? " is-open" : ""}`} type="button" aria-label="Tutup navigasi" tabIndex={drawerOpen ? 0 : -1} onClick={() => setDrawerRoute(null)} />
    <aside className="admin-sidebar" aria-label={`Navigasi ${roleLabel}`}>
      <div className="admin-sidebar-header">
        <Link className="admin-sidebar-brand" href={`${basePath}/dashboard`} aria-label={`CourseUp ${roleLabel}`}>
          <Image className="brand-logo" src="/course-up-logo.png" alt="" width={40} height={40} priority />
          <span className="admin-brand-copy"><span className="brand-name"><span>Course</span>Up</span></span>
        </Link>
        <button className="admin-drawer-close" type="button" aria-label="Tutup navigasi" onClick={() => setDrawerRoute(null)}><X size={20} /></button>
      </div>
      <nav className="admin-nav" aria-label="Navigasi admin">
        <p className="admin-sidebar-label">{role === "teacher_admin" ? "MENU PENGAJAR" : "MENU ADMIN"}</p>
        {visibleMenu.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`) || (href === `${basePath}/dashboard` && pathname === basePath);
          return <Link
            href={href}
            key={href}
            aria-current={active ? "page" : undefined}
            aria-label={label}
            title={collapsed ? label : undefined}
            className={active ? "is-active" : undefined}
            onClick={() => setDrawerRoute(null)}
          ><span className="admin-nav-link"><Icon size={18} strokeWidth={1.8} /><span className="admin-nav-text">{label}</span></span></Link>;
        })}
      </nav>
      {logoutError && <p className="admin-logout-error" role="alert">{logoutError}</p>}
      <button className="admin-logout" type="button" aria-label="Logout" title={collapsed ? "Logout" : undefined} onClick={() => void logout()}>
        <LogOut size={18} aria-hidden="true" />
        <span>Logout</span>
      </button>
      <button className="admin-sidebar-collapse" type="button" aria-label={collapsed ? "Perluas sidebar" : "Ciutkan sidebar"} aria-expanded={!collapsed} title={collapsed ? "Perluas sidebar" : "Ciutkan sidebar"} onClick={toggleCollapsed}>
        {collapsed ? <ChevronRight size={19} /> : <ChevronLeft size={19} />}
      </button>
    </aside>
    <main className="admin-main">
      <header className="admin-topbar" aria-label={`Header ${roleLabel}`}>
        <Link className="admin-mobile-brand" href={`${basePath}/dashboard`} aria-label={`CourseUp ${roleLabel}`}>
          <Image src="/course-up-logo.png" alt="" width={36} height={36} />
          <span className="brand-name"><span>Course</span>Up</span>
        </Link>
        <button className="admin-mobile-toggle" type="button" aria-label={drawerOpen ? "Tutup navigasi" : "Buka navigasi"} aria-expanded={drawerOpen} onClick={() => setDrawerRoute(drawerOpen ? null : pathname)}>{drawerOpen ? <X size={20} /> : <Menu size={20} />}</button>
      </header>
      <div className="admin-content"><Suspense fallback={null}>{children}</Suspense></div>
    </main>
  </div>;
}
