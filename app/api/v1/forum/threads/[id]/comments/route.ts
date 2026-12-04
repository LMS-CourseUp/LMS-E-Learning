import nodemailer from "nodemailer";
import type { RowDataPacket } from "mysql2";
import { getRequestUser, type User } from "@/lib/auth";
import { execute, queryRows } from "@/lib/db";
import { json, parseId, readJson, safeString } from "@/lib/http";
import { getSmtpConfiguration, isEmail } from "@/lib/smtp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function roleGuard(request: Request, role?: User["role"]) {
  const user = await getRequestUser(request);
  if (!user) return { response: json({ error: "Silakan masuk terlebih dahulu." }, 401) };
  if (role && user.role !== role) return { response: json({ error: "Akses tidak diizinkan." }, 403) };
  return { user };
}

function escapeHtml(value: string) {
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  };
  return value.replace(/[&<>"']/g, (character) => entities[character] ?? character);
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const guard = await roleGuard(request);
    if (guard.response) return guard.response;

    const { id } = await params;
    const threadId = parseId(id);
    const body = await readJson(request);
    const message = safeString(body?.comment, 5000);
    if (!threadId || !message) return json({ error: "Thread dan komentar wajib diisi." }, 422);

    const threads = await queryRows<(RowDataPacket & {
      user_id: number | null;
      title: string;
      owner_email: string | null;
      owner_name: string | null;
      owner_username: string | null;
    })[]>(
      "SELECT t.user_id, t.title, u.email AS owner_email, u.full_name AS owner_name, u.username AS owner_username FROM forum_threads t LEFT JOIN users u ON u.id = t.user_id WHERE t.id = ? LIMIT 1",
      [threadId],
    );
    const thread = threads[0];
    if (!thread) return json({ error: "Thread tidak ditemukan." }, 404);

    const result = await execute("INSERT INTO forum_comments (thread_id, user_id, author, message) VALUES (?, ?, ?, ?)", [threadId, guard.user.id, guard.user.username, message]);
    const comments = await queryRows<(RowDataPacket & {
      id: number;
      author: string;
      message: string;
      created_at: Date | string;
    })[]>("SELECT id, author, message, created_at FROM forum_comments WHERE id = ? LIMIT 1", [result.insertId]);
    const comment = comments[0];
    if (!comment) throw new Error("Forum comment was inserted but could not be loaded.");

    let notificationStatus: "sent" | "skipped" | "failed" = "skipped";
    if (thread.user_id && Number(thread.user_id) !== guard.user.id) {
      const email = String(thread.owner_email ?? "").trim();
      const smtp = getSmtpConfiguration();
      if (!isEmail(email)) {
        notificationStatus = "failed";
        console.error("Forum reply notification failed: thread owner has no valid email.", { threadId });
      } else if (!smtp) {
        notificationStatus = "failed";
        console.error("Forum reply notification failed: SMTP configuration is incomplete.", { threadId });
      } else {
        const transporter = nodemailer.createTransport({
          host: smtp.host,
          port: smtp.port,
          secure: smtp.secure,
          auth: { user: smtp.username, pass: smtp.password },
          connectionTimeout: 15_000,
          greetingTimeout: 15_000,
          socketTimeout: 30_000,
        });
        const recipientName = thread.owner_name?.trim() || thread.owner_username || "pengguna CourseUp";
        const escapedName = escapeHtml(recipientName);
        const escapedAuthor = escapeHtml(comment.author);
        const escapedTitle = escapeHtml(thread.title);
        const escapedMessage = escapeHtml(comment.message);
        try {
          await transporter.sendMail({
            from: { name: smtp.fromName, address: smtp.from },
            to: email,
            subject: "Ada balasan baru di thread CourseUp",
            text: `Halo ${recipientName},\n\n${comment.author} baru saja membalas thread "${thread.title}".\n\nBalasan:\n${comment.message}\n\nEmail ini dikirim otomatis oleh CourseUp. Mohon tidak membalas email ini.`,
            html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#24313c"><h2>Balasan baru di forum CourseUp</h2><p>Halo ${escapedName},</p><p><strong>${escapedAuthor}</strong> baru saja membalas thread <strong>${escapedTitle}</strong>.</p><blockquote style="margin:16px 0;padding:12px 16px;border-left:3px solid #4d8793;background:#f4f8fa;white-space:pre-wrap">${escapedMessage}</blockquote><p style="color:#64748b;font-size:12px">Email ini dikirim otomatis oleh CourseUp. Mohon tidak membalas email ini.</p></div>`,
          });
          notificationStatus = "sent";
        } catch (error) {
          notificationStatus = "failed";
          console.error("Forum reply email notification failed:", error instanceof Error ? error.name : "UnknownError", { threadId });
        } finally {
          transporter.close();
        }
      }
    }

    return json({
      success: true,
      comment: {
        id: Number(comment.id),
        author: comment.author,
        message: comment.message,
        created_at: comment.created_at instanceof Date ? comment.created_at.toISOString() : comment.created_at,
      },
      notification_status: notificationStatus,
    }, 201);
  } catch (error) {
    console.error("Forum comment create error:", error);
    return json({ error: "Permintaan gagal diproses." }, 500);
  }
}