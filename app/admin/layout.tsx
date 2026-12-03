import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import AdminLayoutClient from "./admin-layout-client";
import { getCurrentUser } from "@/lib/auth";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/login?next=%2Fadmin%2Fdashboard");
  }

  if (user.role !== "admin") {
    redirect("/dashboard");
  }

  return <AdminLayoutClient>{children}</AdminLayoutClient>;
}
