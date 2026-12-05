import nodemailer from "nodemailer";
import type { RowDataPacket } from "mysql2/promise";
import { getRequestUser } from "@/lib/auth";
import { isDeveloperAdmin } from "@/lib/admin-roles";
import { execute, queryRows, transaction } from "@/lib/db";
import { json, readJsonLimited } from "@/lib/http";
import { getDatabaseOtpSmtpConfiguration, getSmtpDiagnostic, isEmail, smtpFailureMessage } from "@/lib/smtp";
import { createOtp, hashOtp, matchesOtp } from "@/lib/otp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const OTP_LIFETIME_SECONDS = 5 * 60;
const OTP_RESEND_SECONDS = 60;
const OTP_MAX_ATTEMPTS = 5;
const ACCESS_LIFETIME_SECONDS = 15 * 60;

type AccessRow = RowDataPacket & {
  otp_hash: string | null;
  failed_attempts: number | string;
  access_active: number | string;
  expires_at: number | string | null;
  retry_after: number | string | null;
};

function maskEmail(email: string) {
  const [localPart, domain] = email.split("@");
  if (!localPart || !domain) return "alamat email terdaftar";
  return `${localPart[0]}***@${domain}`;
}

function getErrorCode(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
    ? error.code
    : null;
}

function isMissingOtpTable(error: unknown) {
  return getErrorCode(error) === "ER_NO_SUCH_TABLE" &&
    error instanceof Error &&
    error.message.includes("admin_database_access");
}

function missingOtpTableResponse() {
  return json(
    { error: "Tabel OTP belum tersedia. Jalankan db/migrations/20261204_admin_database_otp.sql pada database aplikasi, lalu coba lagi." },
    503,
    { "Cache-Control": "no-store" },
  );
}

async function requireAdmin(request: Request) {
  const user = await getRequestUser(request);
  if (!user) return { response: json({ error: "Silakan masuk terlebih dahulu." }, 401) };
  if (!isDeveloperAdmin(user.role)) return { response: json({ error: "Akses tidak diizinkan." }, 403) };
  return { user };
}

export async function POST(request: Request) {
  try {
    const guard = await requireAdmin(request);
    if (guard.response) return guard.response;

    let body: Record<string, unknown> | null;
    try {
      body = await readJsonLimited(request, 1_024);
    } catch {
      return json({ error: "Permintaan terlalu besar." }, 413);
    }

    if (body?.action === "send") {
      const recipient = process.env.DATABASE_ADMIN_OTP_EMAIL?.trim();
      const config = getDatabaseOtpSmtpConfiguration();
      if (!recipient || !isEmail(recipient)) {
        return json({ error: "Atur DATABASE_ADMIN_OTP_EMAIL ke alamat keamanan yang valid." }, 503);
      }
      if (!config) {
        return json({
          error: "Konfigurasi Gmail OTP belum lengkap. Atur DATABASE_ADMIN_OTP_GMAIL_USER dan DATABASE_ADMIN_OTP_GMAIL_APP_PASSWORD di environment server.",
        }, 503);
      }

      const code = createOtp();
      const codeHash = hashOtp("admin-database-otp", String(guard.user.id), code);
      const state = await transaction(async (connection) => {
        await connection.execute(
          "INSERT IGNORE INTO admin_database_access (admin_user_id) VALUES (?)",
          [guard.user.id],
        );
        const [rows] = await connection.execute<AccessRow[]>(
          "SELECT access_expires_at > UTC_TIMESTAMP() AS access_active, UNIX_TIMESTAMP(access_expires_at) * 1000 AS expires_at, GREATEST(TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), resend_available_at), 0) AS retry_after FROM admin_database_access WHERE admin_user_id = ? FOR UPDATE",
          [guard.user.id],
        );
        const access = rows[0];
        if (Number(access?.access_active ?? 0) === 1) {
          return { kind: "already-granted" as const, expiresAt: Number(access.expires_at) };
        }
        const retryAfter = Number(access?.retry_after ?? 0);
        if (retryAfter > 0) return { kind: "cooldown" as const, retryAfter };

        await connection.execute(
          `UPDATE admin_database_access SET otp_hash = ?, otp_expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL ${OTP_LIFETIME_SECONDS} SECOND), failed_attempts = 0, resend_available_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL ${OTP_RESEND_SECONDS} SECOND), access_expires_at = NULL WHERE admin_user_id = ?`,
          [codeHash, guard.user.id],
        );
        return { kind: "send" as const };
      });

      if (state.kind === "already-granted") {
        return json({ sent: false, granted: true, expiresAt: state.expiresAt }, 200, { "Cache-Control": "no-store" });
      }
      if (state.kind === "cooldown") {
        return json(
          { error: "Tunggu sebelum meminta kode OTP baru.", retryAfter: state.retryAfter },
          429,
          { "Retry-After": String(state.retryAfter), "Cache-Control": "no-store" },
        );
      }

      const transporter = nodemailer.createTransport({
        host: config.host,
        port: config.port,
        secure: config.secure,
        auth: { user: config.username, pass: config.password },
        connectionTimeout: 15_000,
        greetingTimeout: 15_000,
        socketTimeout: 30_000,
      });

      try {
        await transporter.sendMail({
          from: { name: config.fromName, address: config.from },
          to: recipient,
          subject: "Kode OTP akses Database & SQL CourseUp",
          text: `Kode OTP Anda: ${code}\n\nKode berlaku selama 5 menit dan hanya dapat digunakan sekali. Jangan bagikan kode ini kepada siapa pun.`,
          html: `<p>Kode OTP akses Database &amp; SQL CourseUp:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>Kode berlaku selama 5 menit dan hanya dapat digunakan sekali. Jangan bagikan kode ini kepada siapa pun.</p>`,
        });
      } catch (error) {
        await execute(
          "UPDATE admin_database_access SET otp_hash = NULL, otp_expires_at = NULL, failed_attempts = 0, resend_available_at = NULL WHERE admin_user_id = ? AND otp_hash = ?",
          [guard.user.id, codeHash],
        );
        const diagnostic = getSmtpDiagnostic(error);
        console.error("Admin database OTP email delivery failed:", diagnostic);
        return json({ error: smtpFailureMessage(diagnostic), smtpCode: diagnostic.code }, 502);
      } finally {
        transporter.close();
      }

      return json({
        sent: true,
        emailHint: maskEmail(recipient),
        expiresInSeconds: OTP_LIFETIME_SECONDS,
        resendAfterSeconds: OTP_RESEND_SECONDS,
      }, 200, { "Cache-Control": "no-store" });
    }

    if (body?.action === "verify") {
      const code = typeof body.code === "string" ? body.code.trim() : "";
      if (!/^\d{6}$/.test(code)) {
        return json({ error: "Masukkan kode OTP 6 digit." }, 422);
      }

      const rows = await queryRows<AccessRow[]>(
        "SELECT otp_hash, failed_attempts, otp_expires_at > UTC_TIMESTAMP() AS access_active FROM admin_database_access WHERE admin_user_id = ? LIMIT 1",
        [guard.user.id],
      );
      const access = rows[0];
      const storedHash = access?.otp_hash;
      const attempts = Number(access?.failed_attempts ?? OTP_MAX_ATTEMPTS);
      const valid = storedHash && Number(access?.access_active ?? 0) === 1 && attempts < OTP_MAX_ATTEMPTS
        ? matchesOtp(storedHash, "admin-database-otp", String(guard.user.id), code)
        : false;

      if (valid) {
        const result = await execute(
          `UPDATE admin_database_access SET otp_hash = NULL, otp_expires_at = NULL, failed_attempts = 0, access_expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL ${ACCESS_LIFETIME_SECONDS} SECOND) WHERE admin_user_id = ? AND otp_hash = ? AND otp_expires_at > UTC_TIMESTAMP() AND failed_attempts < ${OTP_MAX_ATTEMPTS}`,
          [guard.user.id, storedHash],
        );
        if (result.affectedRows === 1) {
          const granted = await queryRows<AccessRow[]>(
            "SELECT 1 AS access_active, UNIX_TIMESTAMP(access_expires_at) * 1000 AS expires_at FROM admin_database_access WHERE admin_user_id = ? AND access_expires_at > UTC_TIMESTAMP() LIMIT 1",
            [guard.user.id],
          );
          return json({
            granted: true,
            expiresAt: granted[0] ? Number(granted[0].expires_at) : null,
          }, 200, { "Cache-Control": "no-store" });
        }
      } else if (storedHash && Number(access?.access_active ?? 0) === 1 && attempts < OTP_MAX_ATTEMPTS) {
        await execute(
          "UPDATE admin_database_access SET otp_hash = IF(failed_attempts + 1 >= 5, NULL, otp_hash), otp_expires_at = IF(failed_attempts + 1 >= 5, NULL, otp_expires_at), failed_attempts = failed_attempts + 1 WHERE admin_user_id = ? AND otp_hash = ? AND otp_expires_at > UTC_TIMESTAMP() AND failed_attempts < 5",
          [guard.user.id, storedHash],
        );
      }

      return json({ error: "Kode OTP salah, kedaluwarsa, atau sudah digunakan." }, 422, { "Cache-Control": "no-store" });
    }

    return json({ error: "Aksi OTP tidak valid." }, 422);
  } catch (error) {
    if (isMissingOtpTable(error)) return missingOtpTableResponse();
    console.error("Admin database OTP error:", getErrorCode(error) ?? (error instanceof Error ? error.name : "UnknownError"));
    return json({ error: "Permintaan OTP gagal diproses." }, 500, { "Cache-Control": "no-store" });
  }
}
