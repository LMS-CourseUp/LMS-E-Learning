import type { User } from "@/lib/auth";

export function isDeveloperAdmin(role: User["role"]) {
  return role === "developer_admin";
}

export function hasTeachingAdminAccess(role: User["role"]) {
  return role === "developer_admin" || role === "teacher_admin";
}
