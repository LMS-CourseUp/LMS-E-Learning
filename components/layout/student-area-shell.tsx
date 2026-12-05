"use client";

import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { LogOut } from "lucide-react";
import { usePathname } from "next/navigation";
import MobileStudentNavigation from "@/components/layout/mobile-student-navigation";
import { isStudentNavigationItemActive, studentNavigationItems } from "@/components/layout/student-navigation";

export default function StudentAreaShell({
  children,
  onLogout,
}: {
  children: ReactNode;
  onLogout: () => void;
}) {
  const pathname = usePathname() || "/";
  const activeItem = studentNavigationItems.find(({ href }) => isStudentNavigationItemActive(pathname, href));
  const activePage = pathname.startsWith("/courses")
    ? "courses"
    : pathname.startsWith("/bug-hunter")
    ? "feedback"
    : activeItem?.activePage ?? null;

  return (
    <div className="student-area-layout">
      <aside className="profile-sidebar student-area-sidebar" aria-label="Navigasi siswa">
        <div>
          <Link className="profile-sidebar-brand" href="/" aria-label="CourseUp Beranda">
            <Image src="/course-up-logo.png" alt="" width={40} height={40} priority />
            <span><span>Course</span><strong>Up</strong></span>
          </Link>
          <div className="profile-sidebar-navigation">
            <p>Menu Utama</p>
            <nav aria-label="Navigasi utama">
              {studentNavigationItems.map(({ label, href, icon: Icon }) => {
                const active = isStudentNavigationItemActive(pathname, href)
                  || (href === "/feedback" && pathname.startsWith("/bug-hunter"))
                  || (href === "/kursus" && pathname.startsWith("/courses"));
                return (
                  <Link
                    key={href}
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={`profile-nav-link${active ? " is-active" : ""}`}
                  >
                    <Icon />
                    <span>{label}</span>
                  </Link>
                );
              })}
            </nav>
          </div>
        </div>
        <div className="profile-sidebar-logout">
          <button type="button" onClick={onLogout}><LogOut /><span>Logout</span></button>
        </div>
      </aside>
      <div className="student-area-main">
        <MobileStudentNavigation activePage={activePage} onLogout={onLogout} />
        {children}
      </div>
    </div>
  );
}
