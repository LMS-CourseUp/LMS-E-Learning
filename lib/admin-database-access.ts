import "server-only";

import type { RowDataPacket } from "mysql2/promise";
import { getRequestUser, type User } from "@/lib/auth";
import { isDeveloperAdmin } from "@/lib/admin-roles";
import { queryRows } from "@/lib/db";
import { json } from "@/lib/http";

type AdminDatabaseGuard =
  | { user: User; response?: never }
  | { user?: never; response: Response };

export async function requireAdminDatabaseAccess(request: Request): Promise<AdminDatabaseGuard> {
  const user = await getRequestUser(request);
  if (!user) return { response: json({ error: "Silakan masuk terlebih dahulu." }, 401) };
  if (!isDeveloperAdmin(user.role)) return { response: json({ error: "Akses tidak diizinkan." }, 403) };

  const rows = await queryRows<(RowDataPacket & { access_granted: number | string })[]>(
    "SELECT access_expires_at > UTC_TIMESTAMP() AS access_granted FROM admin_database_access WHERE admin_user_id = ? LIMIT 1",
    [user.id],
  );
  if (Number(rows[0]?.access_granted ?? 0) !== 1) {
    return {
      response: json(
        { error: "Verifikasi OTP diperlukan untuk mengakses database.", code: "DATABASE_OTP_REQUIRED" },
        428,
        { "Cache-Control": "no-store" },
      ),
    };
  }

  return { user };
}
