import { getRequestUser, type User } from "@/lib/auth";
import { hasTeachingAdminAccess } from "@/lib/admin-roles";
import { transaction } from "@/lib/db";
import { json, parseId, readJson, safeString } from "@/lib/http";
import type { ResultSetHeader, RowDataPacket } from "mysql2";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function roleGuard(request: Request, role?: User["role"]) {
  const user = await getRequestUser(request);
  if (!user) return { response: json({ error: "Silakan masuk terlebih dahulu." }, 401) };
  if (role && user.role !== role) return { response: json({ error: "Akses tidak diizinkan." }, 403) };
  return { user };
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const guard = await roleGuard(request);
    if (guard.response) return guard.response;
    if (!hasTeachingAdminAccess(guard.user.role)) return json({ error: "Akses tidak diizinkan." }, 403);

    const { id } = await params;
    const threadId = parseId(id);
    if (!threadId) return json({ error: "Thread tidak ditemukan." }, 404);

    const body = await readJson(request);
    const title = safeString(body?.title, 255);
    const message = safeString(body?.message, 10_000);
    if (!title || !message) return json({ error: "Judul dan pesan thread wajib diisi." }, 422);

    const result = await transaction(async (connection) => {
      const [threads] = await connection.execute<(RowDataPacket & { id: number })[]>(
        "SELECT id FROM forum_threads WHERE id = ? FOR UPDATE",
        [threadId],
      );
      if (!threads[0]) return false;
      await connection.execute("UPDATE forum_threads SET title = ?, message = ? WHERE id = ?", [title, message, threadId]);
      return true;
    });
    if (!result) return json({ error: "Thread tidak ditemukan." }, 404);
    return json({ success: true, title, message });
  } catch (error) {
    console.error("Forum thread update error:", error);
    return json({ error: "Thread gagal diperbarui." }, 500);
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const guard = await roleGuard(request);
    if (guard.response) return guard.response;

    const { id } = await params;
    const threadId = parseId(id);
    if (!threadId) return json({ error: "Thread tidak ditemukan." }, 404);

    const result = await transaction(async (connection) => {
      const [threads] = await connection.execute<(RowDataPacket & { user_id: number | null })[]>(
        "SELECT user_id FROM forum_threads WHERE id = ? FOR UPDATE",
        [threadId],
      );
      if (!threads[0]) return { error: "missing" as const };
      if (!hasTeachingAdminAccess(guard.user.role) && Number(threads[0].user_id) !== guard.user.id) {
        return { error: "forbidden" as const };
      }

      await connection.execute("DELETE FROM forum_comments WHERE thread_id = ?", [threadId]);
      const [deleted] = await connection.execute<ResultSetHeader>("DELETE FROM forum_threads WHERE id = ?", [threadId]);
      if (deleted.affectedRows !== 1) throw new Error("Forum thread deletion did not remove the selected thread.");
      return { success: true as const };
    });
    if ("error" in result) {
      if (result.error === "missing") return json({ error: "Thread tidak ditemukan." }, 404);
      return json({ error: "Akses tidak diizinkan." }, 403);
    }
    return json({ success: true });
  } catch (error) {
    console.error("Forum thread delete error:", error);
    return json({ error: "Permintaan gagal diproses." }, 500);
  }
}