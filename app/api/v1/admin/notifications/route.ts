import { randomUUID } from "node:crypto";
import type { RowDataPacket } from "mysql2";
import { getRequestUser } from "@/lib/auth";
import { isDeveloperAdmin } from "@/lib/admin-roles";
import { queryRows, transaction } from "@/lib/db";
import { json, readJson, safeString } from "@/lib/http";
import { notificationPlainText, sanitizeNotificationHtml } from "@/lib/admin-email-notifications";
import { getSmtpConfiguration, isEmail } from "@/lib/smtp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const maxRecipients = 1000;
const accountUuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type AccountRecipient = RowDataPacket & {
  uuid: string;
  username: string;
  email: string;
};

export async function POST(request: Request) {
  try {
    const user = await getRequestUser(request);
    if (!user) return json({ error: "Silakan masuk terlebih dahulu." }, 401);
    if (!isDeveloperAdmin(user.role)) return json({ error: "Akses tidak diizinkan." }, 403);

    const body = await readJson(request);
    const subject = safeString(body?.subject, 160).replace(/[\r\n]+/g, " ");
    const rawHtml = typeof body?.html === "string" ? body.html : "";
    const sendToAll = body?.send_to_all === true;
    const rawUuids = body?.account_uuids;

    if (!subject || !rawHtml.trim() || rawHtml.length > 100_000) {
      return json({ error: "Subjek dan isi pesan wajib diisi; isi pesan maksimal 100 KB." }, 422);
    }

    let accountUuids: string[] = [];
    if (!sendToAll) {
      if (!Array.isArray(rawUuids) || rawUuids.length === 0 || rawUuids.length > maxRecipients ||
        rawUuids.some((uuid) => typeof uuid !== "string" || !accountUuidPattern.test(uuid))) {
        return json({ error: `Pilih 1 sampai ${maxRecipients} penerima dengan ID akun yang valid.` }, 422);
      }
      accountUuids = rawUuids as string[];
      if (new Set(accountUuids).size !== accountUuids.length) {
        return json({ error: "Daftar penerima berisi pilihan duplikat." }, 422);
      }
    }

    if (!getSmtpConfiguration()) {
      return json({ error: "SMTP belum lengkap. Atur SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USERNAME, SMTP_PASSWORD, dan SMTP_FROM di environment server." }, 503);
    }

    const recipients = sendToAll
      ? await queryRows<AccountRecipient[]>("SELECT account_uuid AS uuid, username, email FROM users ORDER BY id")
      : await queryRows<AccountRecipient[]>(
        `SELECT account_uuid AS uuid, username, email FROM users WHERE account_uuid IN (${accountUuids.map(() => "?").join(", ")}) ORDER BY id`,
        accountUuids,
      );

    if (!sendToAll && recipients.length !== accountUuids.length) {
      return json({ error: "Sebagian akun penerima tidak ditemukan. Perbarui daftar akun lalu coba lagi." }, 404);
    }
    if (!recipients.length) return json({ error: "Tidak ada akun penerima." }, 422);
    if (recipients.length > maxRecipients) {
      return json({ error: `Pengiriman dibatasi maksimal ${maxRecipients} akun per pesan.` }, 422);
    }
    if (recipients.some((recipient) => !accountUuidPattern.test(String(recipient.uuid ?? "")))) {
      return json({ error: "Ada akun yang belum memiliki ID penerima yang valid. Muat ulang daftar akun lalu coba lagi." }, 409);
    }

    const html = sanitizeNotificationHtml(rawHtml);
    if (!html.trim()) return json({ error: "Isi pesan tidak berisi konten yang dapat dikirim." }, 422);
    const text = notificationPlainText(html);
    const jobId = randomUUID();

    await transaction(async (connection) => {
      await connection.execute(
        "INSERT INTO admin_email_jobs (id, created_by, subject, html, text) VALUES (?, ?, ?, ?, ?)",
        [jobId, user.id, subject, html, text],
      );

      for (let offset = 0; offset < recipients.length; offset += 100) {
        const batch = recipients.slice(offset, offset + 100);
        const values = batch.flatMap((recipient) => {
          const valid = isEmail(String(recipient.email ?? "").trim());
          return [
            jobId,
            recipient.uuid,
            String(recipient.username ?? "akun").slice(0, 100),
            String(recipient.email ?? "").trim().slice(0, 255),
            valid ? "pending" : "failed",
            valid ? null : "Alamat email tidak valid",
          ];
        });
        const placeholders = batch.map(() => "(?, ?, ?, ?, ?, ?)").join(", ");
        await connection.execute(
          `INSERT INTO admin_email_job_recipients (job_id, account_uuid, username, email, status, last_error) VALUES ${placeholders}`,
          values,
        );
      }
    });

    return json({
      job_id: jobId,
      total: recipients.length,
      sent: 0,
      failed: recipients.filter((recipient) => !isEmail(String(recipient.email ?? "").trim())).length,
      status: "queued",
    }, 202);
  } catch (error) {
    console.error("Admin notification queue error:", error instanceof Error ? error.name : "UnknownError");
    return json({ error: "Pesan gagal dimasukkan ke antrean." }, 500);
  }
}
