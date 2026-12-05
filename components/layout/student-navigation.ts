import { BookOpenText, FileText, House, Lightbulb, MessageSquareText, NotebookText, UserRound } from "lucide-react";

export const studentNavigationItems = [
  { label: "Beranda", href: "/", icon: House, activePage: "home" },
  { label: "My Profile", href: "/profile", icon: UserRound, activePage: "profile" },
  { label: "Kursus Materi", href: "/kursus", icon: BookOpenText, activePage: "courses" },
  { label: "Latihan Soal", href: "/latihan", icon: NotebookText, activePage: "practice" },
  { label: "Forum", href: "/forum", icon: MessageSquareText, activePage: "forum" },
  { label: "Kritik & Saran", href: "/feedback", icon: Lightbulb, activePage: "feedback" },
  { label: "Code Editor", href: "/code", icon: FileText, activePage: null },
] as const;

export type StudentNavigationPage = (typeof studentNavigationItems)[number]["activePage"];

export function isStudentNavigationItemActive(pathname: string, href: string) {
  const currentPath = pathname.replace(/\/+$/, "") || "/";
  const targetPath = href.replace(/\/+$/, "") || "/";
  return targetPath === "/"
    ? currentPath === "/"
    : currentPath === targetPath || currentPath.startsWith(`${targetPath}/`);
}
