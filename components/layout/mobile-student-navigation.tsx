"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { LogOut, Menu, UserRound, X } from "lucide-react";
import { studentNavigationItems, type StudentNavigationPage } from "@/components/layout/student-navigation";
import { useLogout } from "@/components/auth/use-logout";

type MobileStudentNavigationProps = {
  activePage: StudentNavigationPage;
  onLogout?: () => void;
};

export default function MobileStudentNavigation({ activePage, onLogout }: MobileStudentNavigationProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const { logout, error: logoutError } = useLogout();

  useEffect(() => {
    if (!menuOpen) return;

    const previousOverflow = document.body.style.overflow;
    const previousRootOverflow = document.documentElement.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };

    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.documentElement.style.overflow = previousRootOverflow;
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [menuOpen]);

  return (
    <>
      <header className="student-mobile-header">
        <Link href="/" aria-label="CourseUp Beranda" className="student-mobile-brand">
          <Image src="/course-up-logo.png" alt="" width={32} height={32} />
          <span>Course<strong>Up</strong></span>
        </Link>
        <div className="student-mobile-actions">
          <Link href="/profile" aria-label="Profil" title="Profil" className="student-mobile-action">
            <UserRound />
          </Link>
          <button
            type="button"
            aria-label={menuOpen ? "Tutup menu navigasi" : "Buka menu navigasi"}
            aria-controls="student-mobile-navigation"
            aria-expanded={menuOpen}
            className="student-mobile-action"
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? <X /> : <Menu />}
          </button>
        </div>
      </header>

      <button
        type="button"
        aria-label="Tutup menu navigasi"
        tabIndex={menuOpen ? 0 : -1}
        className={`student-mobile-backdrop${menuOpen ? " is-open" : ""}`}
        onClick={() => setMenuOpen(false)}
      />
      <aside
        id="student-mobile-navigation"
        role="dialog"
        aria-label="Menu navigasi"
        aria-modal={menuOpen}
        aria-hidden={!menuOpen}
        className={`student-mobile-drawer${menuOpen ? " is-open" : ""}`}
      >
        <div className="student-mobile-drawer-header">
          <button type="button" aria-label="Tutup menu navigasi" onClick={() => setMenuOpen(false)}>
            <X />
          </button>
        </div>
        <nav aria-label="Navigasi utama" className="student-mobile-drawer-links">
          {studentNavigationItems.map(({ label, href, icon: Icon, activePage: itemPage }) => (
            <Link
              key={href}
              href={href}
              aria-current={itemPage !== null && itemPage === activePage ? "page" : undefined}
              onClick={() => setMenuOpen(false)}
            >
              <Icon />
              <span>{label}</span>
            </Link>
          ))}
        </nav>
        <div className="student-mobile-drawer-footer">
          {onLogout ? (
            <button type="button" onClick={() => { setMenuOpen(false); onLogout(); }}><LogOut /><span>Logout</span></button>
          ) : (
            <button type="button" onClick={() => { setMenuOpen(false); void logout(); }}><LogOut /><span>Logout</span></button>
          )}
          {logoutError && <p className="status status-error" role="alert">{logoutError}</p>}
        </div>
      </aside>
    </>
  );
}
