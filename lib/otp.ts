import "server-only";

import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

function otpSecret() {
  const secret = process.env.APP_SESSION_SECRET;
  if (!secret && process.env.NODE_ENV === "production") {
    throw new Error("APP_SESSION_SECRET must be configured in production.");
  }
  return secret || "courseup-local-development-session-secret";
}

export function createOtp() {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function hashOtp(purpose: string, subject: string, code: string) {
  return createHmac("sha256", otpSecret())
    .update(`${purpose}:${subject}:${code}`)
    .digest("hex");
}

export function matchesOtp(storedHash: string, purpose: string, subject: string, code: string) {
  if (!/^[\da-f]{64}$/i.test(storedHash)) return false;
  const stored = Buffer.from(storedHash, "hex");
  const submitted = Buffer.from(hashOtp(purpose, subject, code), "hex");
  return stored.length === submitted.length && timingSafeEqual(stored, submitted);
}
