import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import AdminLayoutClient from "@/app/admin/admin-layout-client";
import { getCurrentUser, type User } from "@/lib/auth";

type AdminRole = Extract<User["role"], "developer_admin" | "teacher_admin">;

const adminHome = {
  developer_admin: "/developer-admin/dashboard",
  teacher_admin: "/teacher-admin/dashboard",
} satisfies Record<AdminRole, string>;

export default async function AdminAreaLayout({
  children,
  role,
}: {
  children: ReactNode;
  role: AdminRole;
}) {
  const user = await getCurrentUser();

  if (!user) {
    redirect(`/login?next=${encodeURIComponent(adminHome[role])}`);
  }

  if (user.role !== role) {
    if (user.role === "developer_admin" || user.role === "teacher_admin") {
      redirect(adminHome[user.role]);
    }
    redirect("/dashboard");
  }

  return <AdminLayoutClient role={role}>{children}</AdminLayoutClient>;
}
