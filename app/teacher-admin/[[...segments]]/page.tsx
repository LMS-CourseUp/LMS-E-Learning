import { notFound } from "next/navigation";
import AdminPage from "@/app/admin/page";
import EditQuizPage from "@/app/admin/soal/[categorySlug]/[quizSlug]/edit/page";
import StudentsPage from "@/app/admin/students-code-page";
import ForumAdminPage from "@/app/admin/forum-page";

export default async function TeacherAdminPage({
  params,
}: {
  params: Promise<{ segments?: string[] }>;
}) {
  const { segments = [] } = await params;

  if (segments.length === 0 || (segments.length === 1 && ["dashboard", "materi", "quiz", "soal", "hasilbelajar"].includes(segments[0]))) {
    return <AdminPage />;
  }

  if (segments.length === 1 && segments[0] === "murid") {
    return <StudentsPage />;
  }

  if (segments.length === 1 && segments[0] === "forum") {
    return <ForumAdminPage />;
  }

  if (segments.length === 2 && segments[0] === "hasilbelajar") {
    return <AdminPage />;
  }

  if (segments.length === 4 && segments[0] === "soal" && segments[3] === "edit") {
    return <EditQuizPage />;
  }

  notFound();
}
