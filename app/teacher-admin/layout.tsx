import type { ReactNode } from "react";
import AdminAreaLayout from "@/components/admin/admin-area-layout";

export default function TeacherAdminLayout({ children }: { children: ReactNode }) {
  return <AdminAreaLayout role="teacher_admin">{children}</AdminAreaLayout>;
}
