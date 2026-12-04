import type { RowDataPacket } from "mysql2";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { createSession, sessionCookieHeader, type User } from "@/lib/auth";
import { execute, queryRows } from "@/lib/db";
import { json, readJsonLimited } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const loginSchema = z.object({
  identity: z.string().trim().min(1).max(150).transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(256),
  remember: z.boolean().optional(),
}).strict();

async function loginUser(request: Request) {
  let body: Record<string, unknown> | null;
  try {
    body = await readJsonLimited(request, 8192);
  } catch {
    return json({ error: "Ukuran permintaan login maksimal 8 KB." }, 413);
  }
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) return json({ error: "Masukkan username/email dan password yang valid." }, 422);

  const { identity, password } = parsed.data;

  const users = await queryRows<(User & { password: string; account_status: string; session_version: number } & RowDataPacket)[]>(
    "SELECT id, username, email, password, full_name, profile_photo, role, account_status, session_version FROM users WHERE username = ? OR email = ? LIMIT 1",
    [identity, identity],
  );

  const account = users[0];
  if (!account || !(await bcrypt.compare(password, account.password))) {
    return json({ error: "Username/email atau password salah." }, 422);
  }
  if (account.account_status !== "active") {
    return json({ error: "Akun ini sedang dinonaktifkan. Hubungi administrator." }, 403);
  }
  await execute("UPDATE users SET last_active_at = NOW() WHERE id = ?", [account.id]);

  const user = {
    id: Number(account.id),
    username: String(account.username),
    email: String(account.email),
    full_name: String(account.full_name ?? ""),
    profile_photo: String(account.profile_photo ?? ""),
    role: account.role as User["role"],
  };

  const persistent = parsed.data.remember === true;
  const token = await createSession(user.id, persistent, Number(account.session_version));
  const response = json({ success: true, user });
  response.headers.append("Set-Cookie", sessionCookieHeader(token, persistent));
  return response;
}

export async function POST(request: Request) {
  try {
    return await loginUser(request);
  } catch (error) {
    console.error("Login API error:", error);
    return json({ error: "Permintaan gagal diproses." }, 500);
  }
}