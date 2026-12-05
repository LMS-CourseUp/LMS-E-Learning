import { getRequestUser } from "@/lib/auth";
import { isDeveloperAdmin } from "@/lib/admin-roles";
import { execute } from "@/lib/db";
import { json, parseId, readJson } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function roleGuard(request: Request) {
  const user = await getRequestUser(request);
  if (!user) return { response: json({ error: "Silakan masuk terlebih dahulu." }, 401) };
  if (!isDeveloperAdmin(user.role)) return { response: json({ error: "Akses tidak diizinkan." }, 403) };
  return { user };
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const guard = await roleGuard(request);
    if (guard.response) return guard.response;

    const { id } = await params;
    const feedbackId = parseId(id);
    if (!feedbackId) return json({ error: "Laporan tidak ditemukan." }, 404);
    const body = await readJson(request);
    const status = body?.status;
    if (status !== "new" && status !== "reviewing" && status !== "resolved") {
      return json({ error: "Status laporan tidak valid." }, 422);
    }

    const result = await execute("UPDATE user_feedback SET status = ? WHERE id = ?", [status, feedbackId]);
    if (!result.affectedRows) return json({ error: "Laporan tidak ditemukan." }, 404);
    return json({ success: true });
  } catch (error) {
    console.error("Admin feedback update error:", error instanceof Error ? error.name : "UnknownError");
    return json({ error: "Status laporan gagal diperbarui." }, 500);
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const guard = await roleGuard(request);
    if (guard.response) return guard.response;

    const { id } = await params;
    const feedbackId = parseId(id);
    if (!feedbackId) return json({ error: "Laporan tidak ditemukan." }, 404);
    const result = await execute("DELETE FROM user_feedback WHERE id = ?", [feedbackId]);
    if (!result.affectedRows) return json({ error: "Laporan tidak ditemukan." }, 404);
    return json({ success: true });
  } catch (error) {
    console.error("Admin feedback delete error:", error instanceof Error ? error.name : "UnknownError");
    return json({ error: "Laporan gagal dihapus." }, 500);
  }
}
