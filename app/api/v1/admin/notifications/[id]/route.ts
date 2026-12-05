import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import type { RowDataPacket } from "mysql2";
import { getRequestUser } from "@/lib/auth";
import { isDeveloperAdmin } from "@/lib/admin-roles";
import { execute, queryRows } from "@/lib/db";
import { json } from "@/lib/http";
import { buildNotificationEmail } from "@/lib/admin-email-notifications";
import { getSmtpConfiguration } from "@/lib/smtp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const jobIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const batchSize = 5;

type Job = RowDataPacket & {
  id: string;
  subject: string;
  html: string;
  text: string;
  status: "queued" | "processing" | "completed";
  lease_token: string | null;
  sent: number;
  failed: number;
  pending: number;
  sending: number;
  total: number;
};

type Recipient = RowDataPacket & {
  account_uuid: string;
  username: string;
  email: string;
};

type FailedRecipient = RowDataPacket & {
  account_uuid: string;
  username: string;
  last_error: string;
};

function getSmtpFailure(error: unknown) {
  const code = error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : "SMTP_ERROR";
  const responseCode = error instanceof Error && "responseCode" in error && typeof error.responseCode === "number"
    ? error.responseCode
    : null;
  if (code === "EAUTH" || responseCode === 535) {
    return { code, systemic: true, reason: "SMTP menolak autentikasi. Periksa mailbox, password, dan izin SMTP AUTH." };
  }
  if (code === "EDNS" || code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return { code, systemic: true, reason: "Host SMTP tidak ditemukan. Periksa SMTP_HOST dan DNS." };
  }
  if (["ECONNECTION", "ECONNREFUSED", "ETIMEDOUT", "ESOCKET", "ETLS"].includes(code)) {
    return { code, systemic: true, reason: "Koneksi SMTP gagal. Periksa host, port, dan mode TLS." };
  }
  return { code, systemic: false, reason: `Pengiriman SMTP gagal (${code}).` };
}

async function roleGuard(request: Request) {
  const user = await getRequestUser(request);
  if (!user) return { response: json({ error: "Silakan masuk terlebih dahulu." }, 401) };
  if (!isDeveloperAdmin(user.role)) return { response: json({ error: "Akses tidak diizinkan." }, 403) };
  return { user };
}

async function getJob(jobId: string, userId: number) {
  const jobs = await queryRows<Job[]>(
    `SELECT j.id, j.subject, j.html, j.text, j.status, j.lease_token,
      SUM(r.status = 'sent') AS sent, SUM(r.status = 'failed') AS failed,
      SUM(r.status = 'pending') AS pending, SUM(r.status = 'sending') AS sending,
      COUNT(r.account_uuid) AS total
     FROM admin_email_jobs j
     LEFT JOIN admin_email_job_recipients r ON r.job_id = j.id
     WHERE j.id = ? AND j.created_by = ?
     GROUP BY j.id`,
    [jobId, userId],
  );
  return jobs[0] ?? null;
}

async function jobResult(job: Job) {
  const failed = job.status === "completed"
    ? await queryRows<FailedRecipient[]>(
      "SELECT account_uuid, username, last_error FROM admin_email_job_recipients WHERE job_id = ? AND status = 'failed' ORDER BY username",
      [job.id],
    )
    : [];
  return {
    job_id: job.id,
    subject: job.subject,
    sent: Number(job.sent ?? 0),
    failed_count: Number(job.failed ?? 0),
    pending: Number(job.pending ?? 0),
    sending: Number(job.sending ?? 0),
    total: Number(job.total ?? 0),
    status: job.status,
    failed: failed.map((recipient) => ({
      account_uuid: recipient.account_uuid,
      username: recipient.username,
      reason: recipient.last_error || "Email gagal dikirim",
    })),
  };
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const guard = await roleGuard(request);
    if (guard.response) return guard.response;

    const { id } = await params;
    if (!jobIdPattern.test(id)) return json({ error: "Antrean email tidak ditemukan." }, 404);
    const job = await getJob(id, guard.user.id);
    if (!job) return json({ error: "Antrean email tidak ditemukan." }, 404);
    return json(await jobResult(job));
  } catch (error) {
    console.error("Admin notification job status error:", error instanceof Error ? error.name : "UnknownError");
    return json({ error: "Status pengiriman gagal dimuat." }, 500);
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const guard = await roleGuard(request);
    if (guard.response) return guard.response;

    const { id } = await params;
    if (!jobIdPattern.test(id)) return json({ error: "Antrean email tidak ditemukan." }, 404);
    const job = await getJob(id, guard.user.id);
    if (!job) return json({ error: "Antrean email tidak ditemukan." }, 404);
    if (job.status === "completed") return json(await jobResult(job));

    const config = getSmtpConfiguration();
    if (!config) return json({ error: "Konfigurasi SMTP tidak tersedia. Antrean tersimpan dan dapat dilanjutkan setelah SMTP diperbaiki." }, 503);

    const leaseToken = randomUUID();
    const lease = await execute(
      "UPDATE admin_email_jobs SET status = 'processing', lease_token = ?, lease_until = DATE_ADD(NOW(3), INTERVAL 120 SECOND) WHERE id = ? AND created_by = ? AND status <> 'completed' AND (lease_token IS NULL OR lease_until < NOW(3))",
      [leaseToken, id, guard.user.id],
    );
    if (!lease.affectedRows) {
      const current = await getJob(id, guard.user.id);
      if (!current) return json({ error: "Antrean email tidak ditemukan." }, 404);
      return json(await jobResult(current), 202);
    }

    const transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: { user: config.username, pass: config.password },
      pool: true,
      maxConnections: batchSize,
      maxMessages: batchSize,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
    });

    try {
      await execute("UPDATE admin_email_job_recipients SET status = 'pending' WHERE job_id = ? AND status = 'sending'", [id]);
      const recipients = await queryRows<Recipient[]>(
        "SELECT account_uuid, username, email FROM admin_email_job_recipients WHERE job_id = ? AND status = 'pending' ORDER BY account_uuid LIMIT ?",
        [id, batchSize],
      );

      if (recipients.length) {
        await execute(
          `UPDATE admin_email_job_recipients SET status = 'sending', attempts = attempts + 1
           WHERE job_id = ? AND account_uuid IN (${recipients.map(() => "?").join(", ")}) AND status = 'pending'`,
          [id, ...recipients.map((recipient) => recipient.account_uuid)],
        );

        const message = buildNotificationEmail(job.html, job.text, job.subject);
        const results = await Promise.allSettled(recipients.map((recipient) => transporter.sendMail({
          from: { name: config.fromName, address: config.from },
          replyTo: config.from,
          to: recipient.email,
          ...message,
          headers: { "X-Entity-Ref-ID": `${id}-${recipient.account_uuid}` },
        })));
        let systemicFailure: string | null = null;

        for (const [index, result] of results.entries()) {
          if (result.status === "fulfilled") {
            await execute(
              "UPDATE admin_email_job_recipients SET status = 'sent', sent_at = NOW(3), last_error = NULL WHERE job_id = ? AND account_uuid = ? AND status = 'sending'",
              [id, recipients[index].account_uuid],
            );
          } else {
            const failure = getSmtpFailure(result.reason);
            if (failure.systemic) systemicFailure = failure.reason;
            await execute(
              "UPDATE admin_email_job_recipients SET status = 'failed', last_error = ? WHERE job_id = ? AND account_uuid = ? AND status = 'sending'",
              [failure.reason, id, recipients[index].account_uuid],
            );
            console.error("Admin notification delivery failed:", {
              jobId: id,
              accountUuid: recipients[index].account_uuid,
              errorName: result.reason instanceof Error ? result.reason.name : "UnknownError",
              errorCode: failure.code,
            });
          }
        }
        if (systemicFailure) {
          await execute(
            "UPDATE admin_email_job_recipients SET status = 'failed', last_error = ? WHERE job_id = ? AND status = 'pending'",
            [systemicFailure, id],
          );
        }
      }

      const counts = await queryRows<(RowDataPacket & { pending: number; sending: number })[]>(
        "SELECT SUM(status = 'pending') AS pending, SUM(status = 'sending') AS sending FROM admin_email_job_recipients WHERE job_id = ?",
        [id],
      );
      const stillPending = Number(counts[0]?.pending ?? 0) + Number(counts[0]?.sending ?? 0) > 0;
      await execute(
        "UPDATE admin_email_jobs SET status = ?, lease_token = NULL, lease_until = NULL WHERE id = ? AND created_by = ? AND lease_token = ?",
        [stillPending ? "queued" : "completed", id, guard.user.id, leaseToken],
      );
    } finally {
      transporter.close();
      await execute(
        "UPDATE admin_email_jobs SET lease_token = NULL, lease_until = NULL, status = IF(status = 'completed', status, 'queued') WHERE id = ? AND created_by = ? AND lease_token = ?",
        [id, guard.user.id, leaseToken],
      );
    }

    const updated = await getJob(id, guard.user.id);
    if (!updated) return json({ error: "Antrean email tidak ditemukan." }, 404);
    return json(await jobResult(updated), updated.status === "completed" ? 200 : 202);
  } catch (error) {
    console.error("Admin notification batch error:", error instanceof Error ? error.name : "UnknownError");
    return json({ error: "Batch email gagal diproses. Antrean tetap tersimpan dan dapat dilanjutkan." }, 500);
  }
}
