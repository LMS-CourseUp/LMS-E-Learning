import type { ReactNode } from "react";
import AdminAreaLayout from "@/components/admin/admin-area-layout";

export default function DeveloperAdminLayout({ children }: { children: ReactNode }) {
  return <AdminAreaLayout role="developer_admin">{children}</AdminAreaLayout>;
}
