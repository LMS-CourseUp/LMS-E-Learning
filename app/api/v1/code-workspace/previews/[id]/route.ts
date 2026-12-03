import { getRequestUser } from "@/lib/auth";
import { execute, queryRows } from "@/lib/db";
import { json, readJsonLimited } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PreviewSession = import("mysql2").RowDataPacket & {
  status: "active" | "stopped";
  remaining_seconds: number | string;
};

function validPreviewId(id: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
}

function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return Boolean(origin && origin === new URL(request.url).origin);
}

export async function GET(request: Request, context: RouteContext<"/api/v1/code-workspace/previews/[id]">) {
  const user = await getRequestUser(request);
  if (!user) return json({ error: "Masuk untuk membuka preview." }, 401, { "Cache-Control": "no-store" });

  const { id } = await context.params;
  if (!validPreviewId(id)) return json({ error: "Preview tidak ditemukan." }, 404, { "Cache-Control": "no-store" });

  try {
    const rows = await queryRows<PreviewSession[]>(
      "SELECT status, GREATEST(0, TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(3), expires_at)) AS remaining_seconds FROM code_preview_sessions WHERE id = ? AND owner_user_id = ? LIMIT 1",
      [id, user.id],
    );
    const session = rows[0];
    if (!session) return json({ error: "Preview tidak ditemukan.", status: "expired" }, 404, { "Cache-Control": "no-store" });
    const remainingSeconds = Number(session.remaining_seconds);
    if (session.status !== "active" || remainingSeconds <= 0) {
      return json({ error: "Sesi preview sudah berakhir.", status: session.status === "stopped" ? "stopped" : "expired" }, 410, { "Cache-Control": "no-store" });
    }

    if (new URL(request.url).searchParams.get("status") === "1") {
      return json({ status: "active", remainingSeconds }, 200, { "Cache-Control": "no-store" });
    }

    const documents = await queryRows<(import("mysql2").RowDataPacket & { document: string })[]>(
      "SELECT document FROM code_preview_sessions WHERE id = ? AND owner_user_id = ? AND status = 'active' AND expires_at > UTC_TIMESTAMP(3) LIMIT 1",
      [id, user.id],
    );
    if (!documents[0]) return json({ error: "Sesi preview sudah berakhir.", status: "expired" }, 410, { "Cache-Control": "no-store" });
    return json({ status: "active", remainingSeconds, document: documents[0].document }, 200, { "Cache-Control": "no-store" });
  } catch (error) {
    console.error("Preview session read failed:", error);
    return json({ error: "Status preview tidak dapat dimuat." }, 503, { "Cache-Control": "no-store" });
  }
}

export async function PATCH(request: Request, context: RouteContext<"/api/v1/code-workspace/previews/[id]">) {
  const { id } = await context.params;
  if (!validPreviewId(id)) return json({ error: "Preview tidak ditemukan." }, 404);

  const user = await getRequestUser(request);
  if (!user) return json({ error: "Masuk untuk menghentikan preview." }, 401);
  if (!isSameOrigin(request)) return json({ error: "Origin tidak diizinkan." }, 403);

  let body: Record<string, unknown> | null;
  try {
    body = await readJsonLimited(request, 1024);
  } catch (error) {
    if (error instanceof RangeError) return json({ error: "Request terlalu besar." }, 413);
    console.error("Preview session update read failed:", error);
    return json({ error: "Request tidak dapat dibaca." }, 400);
  }
  if (body?.status !== "stopped") return json({ error: "Status preview tidak valid." }, 422);

  try {
    const result = await execute(
      "UPDATE code_preview_sessions SET status = 'stopped' WHERE id = ? AND owner_user_id = ? AND status = 'active'",
      [id, user.id],
    );
    if (result.affectedRows === 0) {
      const ownedSession = await queryRows<(import("mysql2").RowDataPacket & { status: string })[]>(
        "SELECT status FROM code_preview_sessions WHERE id = ? AND owner_user_id = ? LIMIT 1",
        [id, user.id],
      );
      if (!ownedSession[0]) return json({ error: "Preview tidak ditemukan." }, 404);
      return json({ status: ownedSession[0].status }, 200, { "Cache-Control": "no-store" });
    }
    return json({ status: "stopped" }, 200, { "Cache-Control": "no-store" });
  } catch (error) {
    console.error("Preview session stop failed:", error);
    return json({ error: "Preview belum dapat dihentikan." }, 503);
  }
}
