import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import nodemailer from "nodemailer";
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { z } from "zod";
import { execute, queryRows, transaction } from "@/lib/db";
import { json, readJsonLimited } from "@/lib/http";
import { createOtp, hashOtp, matchesOtp } from "@/lib/otp";
import { getSmtpConfiguration } from "@/lib/smtp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const OTP_LIFETIME_SECONDS = 5 * 60;
const OTP_RESEND_SECONDS = 60;
const OTP_MAX_ATTEMPTS = 5;
const RESET_TOKEN_LIFETIME_SECONDS = 10 * 60;
const RESET_COOKIE = "courseup_password_reset";
const RESET_COOKIE_PATH = "/api/v1/auth/password-reset";

type ChallengeRow = RowDataPacket & {
  otp_hash: string | null;
  otp_active: number | string;
  attempts: number | string;
  retry_after: number | string;
};

const requestSchema = z.object({
  action: z.literal("request"),
  email: z.email().max(150).transform((value) => value.trim().toLowerCase()),
}).strict();

const verifySchema = z.object({
  action: z.literal("verify"),
  email: z.email().max(150).transform((value) => value.trim().toLowerCase()),
  code: z.string().regex(/^\d{6}$/),
}).strict();

const resetSchema = z.object({
  action: z.literal("reset"),
  email: z.email().max(150).transform((value) => value.trim().toLowerCase()),
  password: z.string().min(8).max(256),
  password_confirmation: z.string().min(8).max(256),
}).strict().refine((value) => value.password === value.password_confirmation, {
  path: ["password_confirmation"],
});

function getErrorCode(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
    ? error.code
    : null;
}

function missingTableResponse() {
  return json(
    { error: "Tabel OTP belum tersedia. Jalankan db/migrations/20261204_auth_google_profile_reset.sql pada database aplikasi." },
    503,
    { "Cache-Control": "no-store" },
  );
}

function genericRequestResponse() {
  return json(
    { success: true, message: "Jika email terdaftar, kode verifikasi akan dikirim. Periksa kotak masuk dan folder spam." },
    200,
    { "Cache-Control": "no-store" },
  );
}

function resetCookieHeader(token: string, maxAge: number) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${RESET_COOKIE}=${token}; Path=${RESET_COOKIE_PATH}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
}

function getResetCookie(request: Request) {
  return request.headers.get("cookie")?.match(/(?:^|;\s*)courseup_password_reset=([^;]+)/)?.[1];
}

async function requestReset(email: string) {
  const config = getSmtpConfiguration();
  if (!config) {
    return json({ error: "Konfigurasi SMTP belum lengkap. Periksa SMTP_* di environment server." }, 503, { "Cache-Control": "no-store" });
  }

  const accounts = await queryRows<(RowDataPacket & { id: number; account_status: string })[]>(
    "SELECT id, account_status FROM users WHERE email = ? LIMIT 1",
    [email],
  );
  const account = accounts[0];
  if (!account || account.account_status !== "active") return genericRequestResponse();

  const code = createOtp();
  const codeHash = hashOtp("password-reset-otp", String(account.id), code);
  const state = await transaction(async (connection) => {
    const [insertResult] = await connection.execute<ResultSetHeader>(
      `INSERT IGNORE INTO auth_password_reset_challenges (user_id, otp_hash, otp_expires_at, failed_attempts, resend_available_at) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ${OTP_LIFETIME_SECONDS} SECOND), 0, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ${OTP_RESEND_SECONDS} SECOND))`,
      [account.id, codeHash],
    );
    const [rows] = await connection.execute<ChallengeRow[]>(
      "SELECT otp_hash, GREATEST(TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), otp_expires_at), 0) > 0 AS otp_active, failed_attempts AS attempts, GREATEST(TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), resend_available_at), 0) AS retry_after FROM auth_password_reset_challenges WHERE user_id = ? FOR UPDATE",
      [account.id],
    );
    const challenge = rows[0];
    if (!challenge) throw new Error("PASSWORD_RESET_CHALLENGE_MISSING");
    const firstRequest = insertResult.affectedRows > 0;
    if (!firstRequest && Number(challenge.retry_after) > 0) return { kind: "cooldown" as const };
    if (!firstRequest) {
      await connection.execute(
        `UPDATE auth_password_reset_challenges SET otp_hash = ?, otp_expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL ${OTP_LIFETIME_SECONDS} SECOND), failed_attempts = 0, resend_available_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL ${OTP_RESEND_SECONDS} SECOND) WHERE user_id = ?`,
        [codeHash, account.id],
      );
    }
    return { kind: "send" as const };
  });
  if (state.kind === "cooldown") return genericRequestResponse();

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
      to: email,
      subject: "Kode OTP reset password CourseUp",
      text: `Kode reset password Anda: ${code}\n\nKode berlaku selama 5 menit dan hanya dapat digunakan sekali. Jangan bagikan kode ini kepada siapa pun.`,
      html: `<p>Kode reset password CourseUp:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>Kode berlaku selama 5 menit dan hanya dapat digunakan sekali. Jangan bagikan kode ini kepada siapa pun.</p>`,
    });
  } catch (error) {
    await execute(
      "DELETE FROM auth_password_reset_challenges WHERE user_id = ? AND otp_hash = ?",
      [account.id, codeHash],
    );
    console.error("Password reset OTP email delivery failed:", error instanceof Error ? error.name : "UnknownError");
    return json({ error: "Email OTP gagal dikirim. Periksa konfigurasi SMTP dan coba lagi." }, 502, { "Cache-Control": "no-store" });
  } finally {
    transporter.close();
  }

  return genericRequestResponse();
}

async function verifyOtp(email: string, code: string) {
  const accounts = await queryRows<(RowDataPacket & { id: number; account_status: string })[]>(
    "SELECT id, account_status FROM users WHERE email = ? LIMIT 1",
    [email],
  );
  const account = accounts[0];
  if (!account || account.account_status !== "active") {
    return json({ error: "Kode OTP tidak valid atau sudah kedaluwarsa." }, 422, { "Cache-Control": "no-store" });
  }

  const resetToken = randomBytes(32).toString("base64url");
  const resetTokenHash = hashOtp("password-reset-session", String(account.id), resetToken);
  const verified = await transaction(async (connection) => {
    const [rows] = await connection.execute<ChallengeRow[]>(
      "SELECT otp_hash, GREATEST(TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), otp_expires_at), 0) > 0 AS otp_active, failed_attempts AS attempts, 0 AS retry_after FROM auth_password_reset_challenges WHERE user_id = ? FOR UPDATE",
      [account.id],
    );
    const challenge = rows[0];
    const valid = Boolean(
      challenge?.otp_hash &&
      Number(challenge.otp_active) === 1 &&
      Number(challenge.attempts) < OTP_MAX_ATTEMPTS &&
      matchesOtp(challenge.otp_hash, "password-reset-otp", String(account.id), code),
    );
    if (!valid) {
      if (challenge) {
        if (Number(challenge.attempts) + 1 >= OTP_MAX_ATTEMPTS || Number(challenge.otp_active) !== 1) {
          await connection.execute("DELETE FROM auth_password_reset_challenges WHERE user_id = ?", [account.id]);
        } else {
          await connection.execute(
            "UPDATE auth_password_reset_challenges SET failed_attempts = failed_attempts + 1 WHERE user_id = ?",
            [account.id],
          );
        }
      }
      return false;
    }

    await connection.execute(
      `UPDATE auth_password_reset_challenges SET otp_hash = ?, otp_expires_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL ${RESET_TOKEN_LIFETIME_SECONDS} SECOND), failed_attempts = 0 WHERE user_id = ?`,
      [resetTokenHash, account.id],
    );
    return true;
  });

  if (!verified) return json({ error: "Kode OTP tidak valid atau sudah kedaluwarsa." }, 422, { "Cache-Control": "no-store" });
  const response = json({ success: true, message: "Kode OTP terverifikasi. Silakan buat password baru." }, 200, { "Cache-Control": "no-store" });
  response.headers.append("Set-Cookie", resetCookieHeader(resetToken, RESET_TOKEN_LIFETIME_SECONDS));
  return response;
}

async function resetPassword(email: string, password: string, resetToken: string | undefined) {
  if (!resetToken) return json({ error: "Verifikasi OTP terlebih dahulu." }, 401, { "Cache-Control": "no-store" });

  const accounts = await queryRows<(RowDataPacket & { id: number; account_status: string })[]>(
    "SELECT id, account_status FROM users WHERE email = ? LIMIT 1",
    [email],
  );
  const account = accounts[0];
  if (!account || account.account_status !== "active") {
    return json({ error: "Sesi reset tidak valid atau sudah kedaluwarsa." }, 401, { "Cache-Control": "no-store" });
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const changed = await transaction(async (connection) => {
    const [rows] = await connection.execute<ChallengeRow[]>(
      "SELECT otp_hash, GREATEST(TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), otp_expires_at), 0) > 0 AS otp_active, failed_attempts AS attempts, 0 AS retry_after FROM auth_password_reset_challenges WHERE user_id = ? FOR UPDATE",
      [account.id],
    );
    const challenge = rows[0];
    const valid = Boolean(
      challenge?.otp_hash &&
      Number(challenge.otp_active) === 1 &&
      matchesOtp(challenge.otp_hash, "password-reset-session", String(account.id), resetToken),
    );
    if (!valid) return false;

    await connection.execute(
      "UPDATE users SET password = ?, session_version = session_version + 1 WHERE id = ?",
      [passwordHash, account.id],
    );
    await connection.execute("DELETE FROM auth_password_reset_challenges WHERE user_id = ?", [account.id]);
    return true;
  });

  if (!changed) return json({ error: "Sesi reset tidak valid atau sudah kedaluwarsa." }, 401, { "Cache-Control": "no-store" });
  const response = json({ success: true, message: "Password berhasil diperbarui. Silakan masuk dengan password baru." }, 200, { "Cache-Control": "no-store" });
  response.headers.append("Set-Cookie", resetCookieHeader("", 0));
  return response;
}

export async function POST(request: Request) {
  let body: Record<string, unknown> | null;
  try {
    body = await readJsonLimited(request, 4_096);
  } catch {
    return json({ error: "Permintaan terlalu besar." }, 413, { "Cache-Control": "no-store" });
  }

  const requestParsed = requestSchema.safeParse(body);
  const verifyParsed = verifySchema.safeParse(body);
  const resetParsed = resetSchema.safeParse(body);
  if (!requestParsed.success && !verifyParsed.success && !resetParsed.success) {
    return json({ error: "Data permintaan OTP atau password tidak valid." }, 422, { "Cache-Control": "no-store" });
  }

  try {
    if (requestParsed.success) return await requestReset(requestParsed.data.email);
    if (verifyParsed.success) return await verifyOtp(verifyParsed.data.email, verifyParsed.data.code);
    if (resetParsed.success) {
      return await resetPassword(resetParsed.data.email, resetParsed.data.password, getResetCookie(request));
    }
    return json({ error: "Data permintaan OTP atau password tidak valid." }, 422, { "Cache-Control": "no-store" });
  } catch (error) {
    if (getErrorCode(error) === "ER_NO_SUCH_TABLE") return missingTableResponse();
    console.error("Password reset API error:", {
      name: error instanceof Error ? error.name : "UnknownError",
      code: getErrorCode(error) ?? "UNKNOWN",
    });
    return json({ error: "Permintaan reset password gagal diproses." }, 500, { "Cache-Control": "no-store" });
  }
}
