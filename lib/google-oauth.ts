import "server-only";

export const GOOGLE_OAUTH_STATE_COOKIE = "courseup_google_oauth_state";
export const GOOGLE_PROFILE_COOKIE_MAX_AGE = 15 * 60;
export const GOOGLE_CALLBACK_PATH = "/api/v1/auth/login/google/callback";
export const DEFAULT_GOOGLE_REDIRECT_URI = `https://lms.xi-rekayasa.my.id${GOOGLE_CALLBACK_PATH}`;

export type GoogleOAuthConfiguration = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

export function getGoogleOAuthConfiguration(): GoogleOAuthConfiguration | null {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;

  const redirectUri = process.env.GOOGLE_REDIRECT_URI?.trim() || DEFAULT_GOOGLE_REDIRECT_URI;
  const parsedRedirectUri = new URL(redirectUri);
  if (
    parsedRedirectUri.pathname !== GOOGLE_CALLBACK_PATH ||
    (process.env.NODE_ENV === "production" && parsedRedirectUri.protocol !== "https:")
  ) {
    throw new Error(`GOOGLE_REDIRECT_URI must use ${GOOGLE_CALLBACK_PATH} and HTTPS in production.`);
  }

  return { clientId, clientSecret, redirectUri };
}
