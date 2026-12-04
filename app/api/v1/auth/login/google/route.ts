import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { GOOGLE_CALLBACK_PATH, GOOGLE_OAUTH_STATE_COOKIE, getGoogleOAuthConfiguration } from "@/lib/google-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const config = getGoogleOAuthConfiguration();
    if (!config) {
      return NextResponse.json(
        { error: "Google Sign-In belum dikonfigurasi di environment server." },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }

    const state = randomBytes(32).toString("base64url");
    const authorizationUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    authorizationUrl.search = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      response_type: "code",
      scope: "openid email profile",
      state,
    }).toString();

    const response = NextResponse.redirect(authorizationUrl);
    response.cookies.set(GOOGLE_OAUTH_STATE_COOKIE, state, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: GOOGLE_CALLBACK_PATH,
      maxAge: 10 * 60,
    });
    return response;
  } catch (error) {
    console.error("Google OAuth initialization failed:", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json(
      { error: "Google Sign-In tidak dapat dimulai. Periksa konfigurasi callback server." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
