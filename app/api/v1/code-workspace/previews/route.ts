import { randomUUID } from "node:crypto";
import type { RowDataPacket } from "mysql2";
import { getRequestUser } from "@/lib/auth";
import { transaction } from "@/lib/db";
import { json, readJsonLimited } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const maxDocumentBytes = 2 * 1024 * 1024;
const maxRequestBytes = 4 * 1024 * 1024;
const maxActiveSessionsPerUser = 5;
const maxSessionCreationsPerTenMinutes = 10;

function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return Boolean(origin && origin === new URL(request.url).origin);
}

export async function POST(request: Request) {
  const user = await getRequestUser(request);
  if (!user) return json({ error: "Masuk untuk membuat preview." }, 401);
  if (!isSameOrigin(request)) return json({ error: "Origin tidak diizinkan." }, 403);

  let body: Record<string, unknown> | null;
  try {
    body = await readJsonLimited(request, maxRequestBytes);
  } catch (error) {
    if (error instanceof RangeError) return json({ error: "Ukuran request preview terlalu besar." }, 413);
    console.error("Preview session request read failed:", error);
    return json({ error: "Request preview tidak dapat dibaca." }, 400);
  }

  if (!body || typeof body.document !== "string") {
    return json({ error: "Dokumen preview tidak valid." }, 422);
  }
  const document = body.document;
  if (new TextEncoder().encode(document).byteLength > maxDocumentBytes) {
    return json({ error: "Dokumen preview melebihi batas 2 MB." }, 413);
  }

  try {
    const creation = await transaction<{ id: string } | { error: string; status: number }>(async (connection) => {
      const [accounts] = await connection.execute<RowDataPacket[]>("SELECT id FROM users WHERE id = ? FOR UPDATE", [user.id]);
      if (!accounts.length) return { error: "Akun pengguna tidak ditemukan.", status: 401 };
      const [recentSessions] = await connection.execute<(RowDataPacket & { total: number })[]>(
        "SELECT COUNT(*) AS total FROM code_preview_sessions WHERE owner_user_id = ? AND created_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 10 MINUTE)",
        [user.id],
      );
      if (Number(recentSessions[0]?.total ?? 0) >= maxSessionCreationsPerTenMinutes) {
        return { error: "Terlalu banyak sesi preview dibuat. Coba lagi beberapa menit.", status: 429 };
      }

      await connection.execute(
        "DELETE FROM code_preview_sessions WHERE owner_user_id = ? AND (status <> 'active' OR expires_at <= UTC_TIMESTAMP(3))",
        [user.id],
      );
      const [activeSessions] = await connection.execute<(RowDataPacket & { total: number })[]>(
        "SELECT COUNT(*) AS total FROM code_preview_sessions WHERE owner_user_id = ? AND status = 'active' AND expires_at > UTC_TIMESTAMP(3)",
        [user.id],
      );
      if (Number(activeSessions[0]?.total ?? 0) >= maxActiveSessionsPerUser) {
        return { error: "Batas 5 preview aktif tercapai. Hentikan preview lama terlebih dahulu.", status: 429 };
      }

      const id = randomUUID();
      await connection.execute(
        "INSERT INTO code_preview_sessions (id, owner_user_id, document, status, created_at, expires_at) VALUES (?, ?, ?, 'active', UTC_TIMESTAMP(3), DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 30 MINUTE))",
        [id, user.id, document],
      );
      return { id };
    });
    if ("error" in creation) {
      return json({ error: creation.error }, creation.status);
    }
    if (!("id" in creation)) return json({ error: "Sesi preview belum dapat dibuat." }, 503);
    return json({ id: creation.id, expiresInSeconds: 1800 }, 201, { "Cache-Control": "no-store" });
  } catch (error) {
    console.error("Preview session create failed:", error);
    return json({ error: "Sesi preview belum dapat dibuat." }, 503);
  }
}
