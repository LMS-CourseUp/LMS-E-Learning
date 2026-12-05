import type { RowDataPacket } from "mysql2";
import { getRequestUser } from "@/lib/auth";
import { isDeveloperAdmin } from "@/lib/admin-roles";
import { queryRows } from "@/lib/db";
import { json } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const user = await getRequestUser(request);
    if (!user) return json({ error: "Silakan masuk terlebih dahulu." }, 401);
    if (!isDeveloperAdmin(user.role)) return json({ error: "Akses tidak diizinkan." }, 403);

    const feedback = await queryRows<(RowDataPacket & {
      id: number;
      user_id: number;
      username: string;
      full_name: string;
      kind: "suggestion" | "criticism" | "bug";
      title: string;
      description: string;
      attachments: string[] | string;
      status: "new" | "reviewing" | "resolved";
      created_at: string;
    })[]>(
      `SELECT f.id, f.user_id, u.username, u.full_name, f.kind, f.title, f.description,
        f.attachments, f.status, f.created_at
       FROM user_feedback f
       LEFT JOIN users u ON u.id = f.user_id
       ORDER BY f.created_at DESC
       LIMIT 250`,
    );

    return json({
      feedback: feedback.map((item) => {
        let attachments: string[] = [];
        try {
          const parsed = typeof item.attachments === "string" ? JSON.parse(item.attachments) as unknown : item.attachments;
          if (Array.isArray(parsed)) attachments = parsed.filter((url): url is string => typeof url === "string");
        } catch (error) {
          console.error("Feedback attachments parse error:", { id: item.id, errorName: error instanceof Error ? error.name : "UnknownError" });
        }
        return { ...item, attachments };
      }),
    });
  } catch (error) {
    console.error("Admin feedback list error:", error instanceof Error ? error.name : "UnknownError");
    return json({ error: "Laporan gagal dimuat." }, 500);
  }
}
