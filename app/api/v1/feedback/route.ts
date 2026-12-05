import { getRequestUser } from "@/lib/auth";
import { execute, queryRows } from "@/lib/db";
import { json, readJsonLimited, safeString } from "@/lib/http";
import type { RowDataPacket } from "mysql2";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const feedbackKinds = new Set(["suggestion", "criticism", "bug"]);
const maxAttachments = 4;

export async function POST(request: Request) {
  try {
    const user = await getRequestUser(request);
    if (!user) return json({ error: "Silakan masuk terlebih dahulu." }, 401);

    const body = await readJsonLimited(request, 32 * 1024);
    const kind = typeof body?.kind === "string" ? body.kind : "";
    const title = safeString(body?.title, 160);
    const description = safeString(body?.description, 5000);
    const rawAttachments = body?.attachments;

    if (!feedbackKinds.has(kind) || !title || description.length < 10) {
      return json({ error: "Pilih jenis laporan, isi judul, dan tuliskan detail minimal 10 karakter." }, 422);
    }
    if (!Array.isArray(rawAttachments) || rawAttachments.length > maxAttachments ||
      rawAttachments.some((value) => typeof value !== "string")) {
      return json({ error: `Lampiran maksimal ${maxAttachments} file.` }, 422);
    }

    const attachments: string[] = [];
    for (const value of rawAttachments) {
      let url: URL;
      try {
        url = new URL(value as string);
      } catch {
        return json({ error: "Lampiran feedback tidak valid." }, 422);
      }
      if (url.protocol !== "https:" || !url.hostname.endsWith(".public.blob.vercel-storage.com") ||
        !url.pathname.startsWith(`/feedback/${user.id}/`) || url.username || url.password) {
        return json({ error: "Lampiran feedback tidak valid." }, 422);
      }
      attachments.push(url.toString());
    }

    const recent = await queryRows<(RowDataPacket & { total: number })[]>(
      "SELECT COUNT(*) AS total FROM user_feedback WHERE user_id = ? AND created_at >= DATE_SUB(NOW(), INTERVAL 1 HOUR)",
      [user.id],
    );
    if (Number(recent[0]?.total ?? 0) >= 5) {
      return json({ error: "Batas laporan tercapai. Coba kirim lagi dalam satu jam." }, 429);
    }

    const result = await execute(
      "INSERT INTO user_feedback (user_id, kind, title, description, attachments) VALUES (?, ?, ?, ?, ?)",
      [user.id, kind, title, description, JSON.stringify(attachments)],
    );
    return json({ success: true, id: result.insertId }, 201);
  } catch (error) {
    if (error instanceof RangeError) return json({ error: "Ukuran data laporan terlalu besar." }, 413);
    console.error("Feedback submission error:", error instanceof Error ? error.name : "UnknownError");
    return json({ error: "Laporan gagal dikirim. Coba lagi nanti." }, 500);
  }
}
