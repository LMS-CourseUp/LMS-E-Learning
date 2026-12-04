import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import type { RowDataPacket } from "mysql2/promise";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  createSession,
  GOOGLE_PROFILE_SETUP_COOKIE,
  GOOGLE_PROFILE_SETUP_PATH,
  readGoogleProfileSetupToken,
  SESSION_COOKIE,
  type User,
} from "@/lib/auth";
import { transaction } from "@/lib/db";
import { json, readJsonLimited } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type AccountRow = RowDataPacket & {
  id: number;
  username: string;
  email: string;
  full_name: string;
  profile_photo: string;
  role: User["role"];
  account_status: string;
  session_version: number;
  google_subject: string | null;
};

const completionSchema = z.object({
  username: z.string().trim().min(1).max(100),
  full_name: z.string().trim().min(1).max(150),
}).strict();

function getSetupCookie(request: Request) {
  const value = request.headers.get("cookie")?.match(/(?:^|;\s*)courseup_google_profile_setup=([^;]+)/)?.[1];
  return value ? decodeURIComponent(value) : undefined;
}

export async function GET(request: Request) {
  const setup = await readGoogleProfileSetupToken(getSetupCookie(request));
  if (!setup) return json({ error: "Sesi pendaftaran Google telah berakhir. Silakan mulai lagi." }, 401, { "Cache-Control": "no-store" });
  return json({ email: setup.email, full_name: setup.fullName }, 200, { "Cache-Control": "no-store" });
}

export async function POST(request: Request) {
  let body: Record<string, unknown> | null;
  try {
    body = await readJsonLimited(request, 4_096);
  } catch {
    return json({ error: "Permintaan terlalu besar." }, 413, { "Cache-Control": "no-store" });
  }

  const parsed = completionSchema.safeParse(body);
  if (!parsed.success) return json({ error: "Nama lengkap dan username wajib diisi." }, 422, { "Cache-Control": "no-store" });

  const setup = await readGoogleProfileSetupToken(getSetupCookie(request));
  if (!setup) return json({ error: "Sesi pendaftaran Google telah berakhir. Silakan mulai lagi." }, 401, { "Cache-Control": "no-store" });

  try {
    const passwordHash = await bcrypt.hash(randomBytes(32).toString("hex"), 12);
    const account = await transaction(async (connection) => {
      const email = setup.email.trim().toLowerCase();
      const username = parsed.data.username.trim();
      const fullName = parsed.data.full_name.trim();
      let existing: AccountRow | undefined;

      if (setup.existingUserId) {
        const [rows] = await connection.execute<AccountRow[]>(
          "SELECT id, username, email, full_name, profile_photo, role, account_status, session_version, google_subject FROM users WHERE id = ? FOR UPDATE",
          [setup.existingUserId],
        );
        existing = rows[0];
        if (!existing || existing.email.toLowerCase() !== email || (existing.google_subject && existing.google_subject !== setup.googleSubject)) {
          throw new Error("GOOGLE_PROFILE_ACCOUNT_CHANGED");
        }
      } else {
        const [subjectRows] = await connection.execute<AccountRow[]>(
          "SELECT id, username, email, full_name, profile_photo, role, account_status, session_version, google_subject FROM users WHERE google_subject = ? LIMIT 1 FOR UPDATE",
          [setup.googleSubject],
        );
        existing = subjectRows[0];
        if (!existing) {
          const [emailRows] = await connection.execute<AccountRow[]>(
            "SELECT id, username, email, full_name, profile_photo, role, account_status, session_version, google_subject FROM users WHERE email = ? LIMIT 1 FOR UPDATE",
            [email],
          );
          existing = emailRows[0];
        }
        if (existing?.google_subject && existing.google_subject !== setup.googleSubject) {
          throw new Error("GOOGLE_PROFILE_ACCOUNT_CHANGED");
        }
      }

      if (existing) {
        if (existing.account_status !== "active") throw new Error("GOOGLE_PROFILE_ACCOUNT_INACTIVE");
        const [duplicates] = await connection.execute<(RowDataPacket & { id: number })[]>(
          "SELECT id FROM users WHERE username = ? AND id <> ? LIMIT 1",
          [username, existing.id],
        );
        if (duplicates.length) throw new Error("GOOGLE_PROFILE_USERNAME_TAKEN");
        await connection.execute(
          "UPDATE users SET username = ?, full_name = ?, google_subject = ?, last_active_at = NOW() WHERE id = ?",
          [username, fullName, setup.googleSubject, existing.id],
        );
        return {
          ...existing,
          username,
          full_name: fullName,
          google_subject: setup.googleSubject,
        };
      }

      await connection.execute(
        "INSERT INTO users (account_uuid, username, email, password, full_name, profile_photo, role, google_subject, last_active_at) VALUES (?, ?, ?, ?, ?, '', 'student', ?, NOW())",
        [randomUUID(), username, email, passwordHash, fullName, setup.googleSubject],
      );
      const [createdRows] = await connection.execute<AccountRow[]>(
        "SELECT id, username, email, full_name, profile_photo, role, account_status, session_version, google_subject FROM users WHERE google_subject = ? LIMIT 1",
        [setup.googleSubject],
      );
      if (!createdRows[0]) throw new Error("GOOGLE_PROFILE_ACCOUNT_CREATE_FAILED");
      return createdRows[0];
    });

    const session = await createSession(Number(account.id), false, Number(account.session_version));
    const response = NextResponse.json({ success: true, user: { id: account.id, role: account.role } });
    response.cookies.set(SESSION_COOKIE, session, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
    });
    response.cookies.set(GOOGLE_PROFILE_SETUP_COOKIE, "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: GOOGLE_PROFILE_SETUP_PATH,
      maxAge: 0,
    });
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    if (error instanceof Error && error.message === "GOOGLE_PROFILE_USERNAME_TAKEN") {
      return json({ error: "Username sudah digunakan. Pilih username lain." }, 409, { "Cache-Control": "no-store" });
    }
    if (error instanceof Error && error.message === "GOOGLE_PROFILE_ACCOUNT_INACTIVE") {
      return json({ error: "Akun ini sedang dinonaktifkan. Hubungi administrator." }, 403, { "Cache-Control": "no-store" });
    }
    if (error instanceof Error && error.message === "GOOGLE_PROFILE_ACCOUNT_CHANGED") {
      return json({ error: "Akun Google tidak dapat digunakan untuk melengkapi profil ini." }, 409, { "Cache-Control": "no-store" });
    }
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ER_DUP_ENTRY"
    ) {
      return json({ error: "Username atau akun Google sudah digunakan." }, 409, { "Cache-Control": "no-store" });
    }
    console.error("Google profile completion failed:", error instanceof Error ? error.name : "UnknownError");
    return json({ error: "Profil Google gagal disimpan. Coba lagi." }, 500, { "Cache-Control": "no-store" });
  }
}
