import { jwtVerify } from "jose";
import { NextResponse, type NextRequest } from "next/server";

const SESSION_COOKIE = "courseup_session";
const PUBLIC_PATHS = new Set(["/login", "/register", "/forgot-password", "/complete-profile", "/code/run/err"]);
const DEVELOPMENT_SESSION_SECRET = "courseup-local-development-session-secret";

function redirectToLogin(request: NextRequest) {
  const loginUrl = request.nextUrl.clone();
  loginUrl.pathname = "/login";
  loginUrl.search = "";
  loginUrl.searchParams.set(
    "next",
    `${request.nextUrl.pathname}${request.nextUrl.search}`,
  );
  return NextResponse.redirect(loginUrl);
}

export async function proxy(request: NextRequest) {
  if (PUBLIC_PATHS.has(request.nextUrl.pathname)) {
    return NextResponse.next();
  }

  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token) {
    return redirectToLogin(request);
  }

  const configuredSecret = process.env.APP_SESSION_SECRET;
  if (!configuredSecret && process.env.NODE_ENV === "production") {
    throw new Error("APP_SESSION_SECRET is required in production");
  }
  const secret = new TextEncoder().encode(
    configuredSecret || DEVELOPMENT_SESSION_SECRET,
  );

  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ["HS256"] });
    const userId = Number(payload.sub);
    const sessionVersion = payload.session_version;
    if (
      Number.isSafeInteger(userId) &&
      userId > 0 &&
      Number.isSafeInteger(sessionVersion) &&
      Number(sessionVersion) >= 0
    ) {
      return NextResponse.next();
    }
  } catch {
    return redirectToLogin(request);
  }

  return redirectToLogin(request);
}

export const config = {
  matcher: [
    "/((?!api/|_next/|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|mjs|map|woff2?|ttf|otf|pdf|txt|xml)$).*)",
  ],
};
