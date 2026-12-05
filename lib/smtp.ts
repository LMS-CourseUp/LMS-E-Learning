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

export type SmtpDiagnostic = {
  code: string;
  responseCode: number | null;
  command: string;
};

export function getSmtpDiagnostic(error: unknown): SmtpDiagnostic {
  const details = typeof error === "object" && error !== null ? error : {};
  const rawCode = "code" in details && typeof details.code === "string" ? details.code : "UNKNOWN";
  const rawResponseCode = "responseCode" in details && typeof details.responseCode === "number"
    ? details.responseCode
    : null;
  const rawCommand = "command" in details && typeof details.command === "string" ? details.command : "";
  return {
    code: /^[A-Z0-9_]{1,32}$/.test(rawCode) ? rawCode : "UNKNOWN",
    responseCode: rawResponseCode !== null && Number.isInteger(rawResponseCode) ? rawResponseCode : null,
    command: /^[A-Z ]{1,32}$/.test(rawCommand) ? rawCommand : "UNKNOWN",
  };
}

export function smtpFailureMessage({ code, responseCode, command }: SmtpDiagnostic) {
  if (code === "EAUTH" || responseCode === 535 || command.startsWith("AUTH")) {
    return "SMTP menolak autentikasi. Periksa username/password mailbox dan pastikan SMTP AUTH diaktifkan.";
  }
  if (code === "EDNS" || code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return "Host SMTP tidak ditemukan. Periksa SMTP_HOST dan DNS dari penyedia email.";
  }
  if (code === "ECONNREFUSED") {
    return "Koneksi SMTP ditolak. Periksa host dan port; jika nilainya benar, tanyakan hosting apakah koneksi keluar SMTP diblokir.";
  }
  if (code === "ETIMEDOUT" || code === "ECONNECTION") {
    return "Koneksi ke SMTP timeout/gagal. Periksa host, port, firewall, dan apakah hosting mengizinkan koneksi keluar SMTP.";
  }
  if (code === "ESOCKET" || code === "ETLS") {
    return "Negosiasi TLS SMTP gagal. Cocokkan port dan mode TLS; umumnya port 465 memakai SMTP_SECURE=true dan port 587 memakai false.";
  }
  if (code === "EENVELOPE" && command === "RCPT TO") {
    return "Server SMTP menolak alamat penerima. Periksa alamat tujuan dan batas pengiriman SMTP.";
  }
  if (code === "EENVELOPE" && command === "MAIL FROM") {
    return "Server SMTP menolak alamat pengirim. Pastikan SMTP_FROM cocok dengan akun SMTP.";
  }
  if (code === "EENVELOPE" || responseCode === 550 || responseCode === 553) {
    return "Server SMTP menolak alamat pengirim atau penerima. Periksa alamat dan kebijakan SMTP provider.";
  }
  return `Email OTP gagal dikirim (SMTP ${code}${responseCode ? `/${responseCode}` : ""}, ${command}). Periksa konfigurasi SMTP dan log penyedia email.`;
}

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

export function getDatabaseOtpSmtpConfiguration(): SmtpConfiguration | null {
  const username = process.env.DATABASE_ADMIN_OTP_GMAIL_USER?.trim();
  const password = process.env.DATABASE_ADMIN_OTP_GMAIL_APP_PASSWORD?.trim();

  if (!username || !isEmail(username) || !password) return null;

  return {
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    username,
    password,
    from: username,
    fromName: "CourseUp",
  };
}
