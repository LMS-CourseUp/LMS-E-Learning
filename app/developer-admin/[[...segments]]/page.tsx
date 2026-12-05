import { notFound } from "next/navigation";
import AccountsPage from "@/app/admin/accounts-page";
import AccountDetailPage from "@/app/admin/accounts-detail-page";
import AdminPage from "@/app/admin/page";
import AuditPage from "@/app/admin/audit-page";
import DatabasePage from "@/app/admin/database/page";
import DeveloperPage from "@/app/admin/developer/page";
import ConsolePage from "@/app/admin/developer/console/page";
import EditQuizPage from "@/app/admin/soal/[categorySlug]/[quizSlug]/edit/page";
import StudentsPage from "@/app/admin/students-code-page";
import NotificationsPage from "@/app/admin/notifications-page";
import ForumAdminPage from "@/app/admin/forum-page";
import FeedbackAdminPage from "@/app/admin/feedback-page";

export default async function DeveloperAdminPage({
  params,
  searchParams,
}: {
  params: Promise<{ segments?: string[] }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { segments = [] } = await params;

  if (segments.length === 0 || ["dashboard", "materi", "quiz", "soal", "hasilbelajar", "kontak"].includes(segments[0])) {
    if (segments.length <= 1 || (segments.length === 2 && segments[0] === "hasilbelajar")) {
      return <AdminPage />;
    }
  }

  if (segments.length === 1 && segments[0] === "murid") return <StudentsPage />;
  if (segments.length === 1 && segments[0] === "forum") return <ForumAdminPage />;
  if (segments.length === 1 && segments[0] === "akun") return <AccountsPage />;
  if (segments.length === 3 && segments[0] === "akun" && segments[1] === "detail") {
    const query = await searchParams;
    return <AccountDetailPage
      key={`${segments[2]}-${query.edit === "account"}`}
      uuid={segments[2]}
      initiallyEditing={query.edit === "account"}
    />;
  }
  if (segments.length === 1 && segments[0] === "notifikasi") return <NotificationsPage />;
  if (segments.length === 1 && segments[0] === "feedback") return <FeedbackAdminPage />;
  if (segments.length === 1 && segments[0] === "aktivitas") return <AuditPage />;
  if (segments.length === 1 && segments[0] === "database") return <DatabasePage />;
  if (segments.length === 1 && segments[0] === "developer") return <DeveloperPage />;
  if (segments.length === 2 && segments[0] === "developer" && segments[1] === "console") return <ConsolePage />;
  if (segments.length === 4 && segments[0] === "soal" && segments[3] === "edit") return <EditQuizPage />;

  notFound();
}
