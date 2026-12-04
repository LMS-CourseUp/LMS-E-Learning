import { createRemoteJWKSet, jwtVerify } from "jose";
import type { RowDataPacket } from "mysql2/promise";
import { NextResponse } from "next/server";
import {
  createGoogleProfileSetupToken,
  createSession,
  GOOGLE_PROFILE_SETUP_COOKIE,
  GOOGLE_PROFILE_SETUP_PATH,
  SESSION_COOKIE,
  type User,
} from "@/lib/auth";
import { execute, queryRows } from "@/lib/db";
import {
  DEFAULT_GOOGLE_REDIRECT_URI,
  GOOGLE_OAUTH_STATE_COOKIE,
  GOOGLE_PROFILE_COOKIE_MAX_AGE,
  getGoogleOAuthConfiguration,
} from "@/lib/google-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type GoogleAccount = RowDataPacket & {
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

const googleKeys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

function appOrigin(request: Request) {
  if (process.env.NODE_ENV !== "production") return new URL(request.url).origin;
  try {
    return new URL(process.env.GOOGLE_REDIRECT_URI?.trim() || DEFAULT_GOOGLE_REDIRECT_URI).origin;
  } catch {
    return new URL(DEFAULT_GOOGLE_REDIRECT_URI).origin;
  }
}

function expiredCookie(name: string, path: string) {
  return {
    name,
    value: "",
    options: {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax" as const,
      path,
      maxAge: 0,
    },
  };
}

function clearOAuthState(response: NextResponse) {
  const expired = expiredCookie(GOOGLE_OAUTH_STATE_COOKIE, "/api/v1/auth/login/google/callback");
  response.cookies.set(expired.name, expired.value, expired.options);
}

function loginRedirect(request: Request, error: string) {
  const response = NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(error)}`, appOrigin(request)));
  clearOAuthState(response);
  const expiredSetup = expiredCookie(GOOGLE_PROFILE_SETUP_COOKIE, GOOGLE_PROFILE_SETUP_PATH);
  response.cookies.set(expiredSetup.name, expiredSetup.value, expiredSetup.options);
  return response;
}

function roleHome(role: User["role"]) {
  if (role === "developer_admin") return "/developer-admin/dashboard";
  if (role === "teacher_admin") return "/teacher-admin/dashboard";
  return "/dashboard";
}

async function signIn(request: Request, account: GoogleAccount) {
  if (account.account_status !== "active") return loginRedirect(request, "account-inactive");
  const token = await createSession(Number(account.id), false, Number(account.session_version));
  const response = NextResponse.redirect(new URL(roleHome(account.role), appOrigin(request)));
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  });
  clearOAuthState(response);
  const expiredSetup = expiredCookie(GOOGLE_PROFILE_SETUP_COOKIE, GOOGLE_PROFILE_SETUP_PATH);
  response.cookies.set(expiredSetup.name, expiredSetup.value, expiredSetup.options);
  return response;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  const stateCookie = request.headers.get("cookie")
    ?.match(/(?:^|;\s*)courseup_google_oauth_state=([^;]+)/)?.[1];

  if (!state || !stateCookie || state !== stateCookie) {
    return loginRedirect(request, "google");
  }
  if (url.searchParams.has("error") || !code) return loginRedirect(request, "google");

  try {
    const config = getGoogleOAuthConfiguration();
    if (!config) return loginRedirect(request, "google");

    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.redirectUri,
        grant_type: "authorization_code",
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!tokenResponse.ok) return loginRedirect(request, "google");

    const tokenBody = await tokenResponse.json() as { id_token?: unknown };
    if (typeof tokenBody.id_token !== "string") return loginRedirect(request, "google");

    const { payload } = await jwtVerify(tokenBody.id_token, googleKeys, {
      algorithms: ["RS256"],
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      audience: config.clientId,
    });
    const googleSubject = payload.sub;
    const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
    const emailVerified = payload.email_verified === true;
    const googleName = typeof payload.name === "string" ? payload.name.trim().slice(0, 150) : "";

    if (!googleSubject || !email || !emailVerified) return loginRedirect(request, "google");

    const bySubject = await queryRows<GoogleAccount[]>(
      "SELECT id, username, email, full_name, profile_photo, role, account_status, session_version, google_subject FROM users WHERE google_subject = ? LIMIT 1",
      [googleSubject],
    );
    if (bySubject[0]) return signIn(request, bySubject[0]);

    const byEmail = await queryRows<GoogleAccount[]>(
      "SELECT id, username, email, full_name, profile_photo, role, account_status, session_version, google_subject FROM users WHERE email = ? LIMIT 1",
      [email],
    );
    const existing = byEmail[0];
    if (existing?.google_subject && existing.google_subject !== googleSubject) {
      return loginRedirect(request, "google-linked");
    }
    if (existing && existing.account_status !== "active") {
      return loginRedirect(request, "account-inactive");
    }

    if (existing && existing.full_name.trim() && existing.username.trim()) {
      if (!existing.google_subject) {
        await execute("UPDATE users SET google_subject = ? WHERE id = ? AND google_subject IS NULL", [googleSubject, existing.id]);
      }
      const linked = await queryRows<GoogleAccount[]>(
        "SELECT id, username, email, full_name, profile_photo, role, account_status, session_version, google_subject FROM users WHERE google_subject = ? LIMIT 1",
        [googleSubject],
      );
      if (linked[0]) return signIn(request, linked[0]);
    }

    const setupToken = await createGoogleProfileSetupToken({
      googleSubject,
      email,
      fullName: googleName || existing?.full_name || "",
      existingUserId: existing ? Number(existing.id) : null,
    });
    const response = NextResponse.redirect(new URL("/complete-profile", appOrigin(request)));
    clearOAuthState(response);
    response.cookies.set(GOOGLE_PROFILE_SETUP_COOKIE, setupToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: GOOGLE_PROFILE_SETUP_PATH,
      maxAge: GOOGLE_PROFILE_COOKIE_MAX_AGE,
    });
    return response;
  } catch (error) {
    console.error("Google OAuth callback failed:", error instanceof Error ? error.name : "UnknownError");
    return loginRedirect(request, "google");
  }
}
