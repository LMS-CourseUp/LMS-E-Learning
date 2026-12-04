import { requireAdminDatabaseAccess } from "@/lib/admin-database-access";
import { queryRows } from "@/lib/db";
import { json } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const guard = await requireAdminDatabaseAccess(request);
    if (guard.response) return guard.response;

    const startedAt = performance.now();
    await queryRows("SELECT 1 AS ping");
    const latencyMs = Math.round((performance.now() - startedAt) * 10) / 10;

    return json({
      latencyMs,
      measuredAt: new Date().toISOString(),
      scope: "application-server-to-database",
    }, 200, { "Cache-Control": "no-store" });
  } catch (error) {
    console.error("Admin database ping error:", error instanceof Error ? error.name : "UnknownError");
    return json({ error: "Ping database gagal. Periksa koneksi server aplikasi ke MySQL." }, 503, { "Cache-Control": "no-store" });
  }
}
