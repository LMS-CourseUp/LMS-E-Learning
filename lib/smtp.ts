import "server-only";

export type SmtpConfiguration = {
  host: string;
  port: number;
  secure: boolean;
  username: string;
  password: string;
  from: string;
  fromName: string;
};

export function isEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function getSmtpConfiguration(): SmtpConfiguration | null {
  const host = process.env.SMTP_HOST?.trim();
  const port = Number(process.env.SMTP_PORT);
  const secureValue = process.env.SMTP_SECURE?.toLowerCase();
  const username = process.env.SMTP_USERNAME?.trim();
  const password = process.env.SMTP_PASSWORD;
  const from = process.env.SMTP_FROM?.trim();

  if (!host || !Number.isInteger(port) || port < 1 || port > 65535 ||
    (secureValue !== "true" && secureValue !== "false") ||
    !username || !password || !from || !isEmail(from)) {
    return null;
  }

  return {
    host,
    port,
    secure: secureValue === "true",
    username,
    password,
    from,
    fromName: process.env.SMTP_FROM_NAME?.trim() || "CourseUp",
  };
}
