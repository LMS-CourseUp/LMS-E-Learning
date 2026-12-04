"use client";

import Image from "next/image";
import { usePathname } from "next/navigation";
import { LogOut, Menu, UserRound, X } from "lucide-react";
import { useEffect, useState } from "react";
import { MotionButton, MotionLink } from "@/components/ui/motion";

export type SessionUser = {
  id: number;
  username: string;
  role: "developer_admin" | "teacher_admin" | "student";
};

type SiteHeaderProps = {
  user: SessionUser | null;
  onLogout: () => void;
};

export default function SiteHeader({ user, onLogout }: SiteHeaderProps) {
  const pathname = usePathname() || "/";
  const [menuOpen, setMenuOpen] = useState(false);
  const navLinks = [["Beranda", "/"], ["Kursus Materi", "/kursus"], ["Latihan Soal", "/latihan"], ["Code Editor", "/code"]];

  useEffect(() => {
    if (!menuOpen) return;

    const scrollX = window.scrollX;
    const scrollY = window.scrollY;
    const body = document.body;
    const previousPosition = body.style.position;
    const previousTop = body.style.top;
    const previousLeft = body.style.left;
    const previousWidth = body.style.width;
    const previousOverflow = document.body.style.overflow;
    const root = document.documentElement;
    const previousScrollBehavior = root.style.scrollBehavior;

    body.style.position = "fixed";
    body.style.top = `-${scrollY}px`;
    body.style.left = `-${scrollX}px`;
    body.style.width = "100%";
    body.style.overflow = "hidden";

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      body.style.position = previousPosition;
      body.style.top = previousTop;
      body.style.left = previousLeft;
      body.style.width = previousWidth;
      body.style.overflow = previousOverflow;
      root.style.scrollBehavior = "auto";
      window.scrollTo(scrollX, scrollY);
      root.style.scrollBehavior = previousScrollBehavior;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  return <header className={`site-header${menuOpen ? " is-mobile-menu-open" : ""}`}>
    <nav className="nav-inner" aria-label="Navigasi utama">
      <MotionLink href="/" className="brand"><Image src="/course-up-logo.png" alt="Logo Course Up" className="brand-logo" width={39} height={39} /><span className="brand-name"><span>Course</span>Up</span></MotionLink>
      <div className="nav-primary-nav">
        <div className="nav-links">{navLinks.map(([label, href]) => <MotionLink key={href} href={href} aria-current={pathname === href ? "page" : undefined}>{label}</MotionLink>)}</div>
      </div>
      {user ? <>
        <div className="account-actions desktop-only">
          <MotionLink className="account-action account-profile-action" href={user.role === "developer_admin" ? "/developer-admin/dashboard" : user.role === "teacher_admin" ? "/teacher-admin/dashboard" : "/dashboard"} aria-label={user.role === "student" ? "Dashboard" : user.role === "teacher_admin" ? "Panel Teacher Admin" : "Panel Developer Admin"}>
            <UserRound size={17} aria-hidden="true" />
          </MotionLink>
          <MotionButton type="button" className="account-action account-logout-action" aria-label="Keluar" title="Keluar" onClick={onLogout}>
            <LogOut size={17} aria-hidden="true" />
          </MotionButton>
        </div>
        <MotionLink className="mobile-profile-action" href={user.role === "developer_admin" ? "/developer-admin/dashboard" : user.role === "teacher_admin" ? "/teacher-admin/dashboard" : "/dashboard"} aria-label={user.role === "student" ? "Dashboard" : user.role === "teacher_admin" ? "Panel Teacher Admin" : "Panel Developer Admin"} title={user.role === "student" ? "Dashboard" : user.role === "teacher_admin" ? "Panel Teacher Admin" : "Panel Developer Admin"}>
          <UserRound size={19} aria-hidden="true" />
        </MotionLink>
      </> : <div className="nav-actions"><MotionLink className="button button-secondary button-small" href="/login">Masuk</MotionLink><MotionLink className="button button-primary button-small" href="/register">Daftar</MotionLink></div>}
      <MotionButton type="button" className="menu-button" aria-label={menuOpen ? "Tutup menu" : "Buka menu"} aria-expanded={menuOpen} aria-controls="mobile-navigation" onClick={() => setMenuOpen((open) => !open)}>{menuOpen ? <X size={19} /> : <Menu size={19} />}</MotionButton>
      <button
        type="button"
        className={`mobile-nav-backdrop${menuOpen ? " is-visible" : ""}`}
        aria-label="Tutup menu"
        aria-hidden={!menuOpen}
        tabIndex={menuOpen ? 0 : -1}
        onClick={() => setMenuOpen(false)}
      />
      <div
        id="mobile-navigation"
        className={`mobile-nav${menuOpen ? " is-open" : ""}`}
        aria-label="Menu navigasi"
        aria-hidden={!menuOpen}
        inert={!menuOpen}
      >
        {navLinks.map(([label, href]) => <MotionLink key={href} href={href} onClick={() => setMenuOpen(false)}>{label}</MotionLink>)}
        {user ? <><MotionLink href={user.role === "developer_admin" ? "/developer-admin/dashboard" : user.role === "teacher_admin" ? "/teacher-admin/dashboard" : "/dashboard"} onClick={() => setMenuOpen(false)}>{user.role === "student" ? "Dashboard" : user.role === "teacher_admin" ? "Panel Teacher Admin" : "Panel Developer Admin"}</MotionLink><MotionButton onClick={() => { setMenuOpen(false); onLogout(); }}>Keluar</MotionButton></> : <><MotionLink href="/login" onClick={() => setMenuOpen(false)}>Masuk</MotionLink><MotionLink href="/register" onClick={() => setMenuOpen(false)}>Daftar</MotionLink></>}
      </div>
    </nav>
  </header>;
}