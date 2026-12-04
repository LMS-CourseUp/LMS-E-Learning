"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, KeyRound, MailCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { apiRequest } from "@/lib/browser-api";

export default function ForgotPasswordPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirmation, setPasswordConfirmation] = useState("");
  const [step, setStep] = useState<"request" | "verify" | "reset">("request");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (step === "request") {
        const result = await apiRequest<{ message: string }>("/api/v1/auth/password-reset", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "request", email }),
        });
        setMessage(result.message);
        setStep("verify");
      } else if (step === "verify") {
        const result = await apiRequest<{ message: string }>("/api/v1/auth/password-reset", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "verify", email, code }),
        });
        setMessage(result.message);
        setStep("reset");
      } else {
        await apiRequest("/api/v1/auth/password-reset", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reset", email, password, password_confirmation: passwordConfirmation }),
        });
        router.replace("/login?reset=success");
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Permintaan gagal diproses.");
    } finally {
      setBusy(false);
    }
  }

  async function resendCode() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await apiRequest<{ message: string }>("/api/v1/auth/password-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "request", email }),
      });
      setMessage(result.message);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Kode OTP gagal dikirim.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="forgot-password-page">
      <section className="forgot-password-card">
        <Link href="/" className="forgot-password-brand">
          <Image src="/course-up-logo.png" alt="Logo CourseUp" width={42} height={42} />
          <span>Course<span>Up</span></span>
        </Link>
        <div className="forgot-password-icon">{step === "request" ? <KeyRound /> : <MailCheck />}</div>
        <h1>{step === "request" ? "Lupa password?" : step === "verify" ? "Verifikasi email" : "Password baru"}</h1>
        <p className="forgot-password-intro">
          {step === "request"
            ? "Masukkan email akun Anda. Kami akan mengirimkan kode OTP untuk membuat password baru."
            : step === "verify"
              ? `Masukkan kode 6 digit yang dikirim ke ${email}.`
              : "Kode OTP terverifikasi. Buat password baru untuk akun Anda."}
        </p>
        {message && <p className="status forgot-password-status" role="status">{message}</p>}
        {error && <p className="status status-error forgot-password-status" role="alert">{error}</p>}

        <form className="forgot-password-form" onSubmit={submit}>
          {step === "request" ? (
            <label className="field">
              <span>Email terdaftar</span>
              <input className="input" type="email" autoComplete="email" maxLength={150} value={email} onChange={(event) => setEmail(event.target.value)} placeholder="nama@email.com" required />
            </label>
          ) : step === "verify" ? (
            <label className="field">
              <span>Kode OTP</span>
              <input className="input" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="Masukkan 6 digit kode" required />
            </label>
          ) : (
            <>
              <label className="field">
                <span>Password baru</span>
                <input className="input" type="password" autoComplete="new-password" minLength={8} maxLength={256} value={password} onChange={(event) => setPassword(event.target.value)} required />
              </label>
              <label className="field">
                <span>Konfirmasi password baru</span>
                <input className="input" type="password" autoComplete="new-password" minLength={8} maxLength={256} value={passwordConfirmation} onChange={(event) => setPasswordConfirmation(event.target.value)} required />
              </label>
            </>
          )}
          <button className="button button-primary forgot-password-submit" type="submit" disabled={busy}>
            {busy ? "Memproses..." : step === "request" ? "Kirim kode OTP" : step === "verify" ? "Verifikasi OTP" : "Simpan password baru"}
          </button>
        </form>

        {step === "verify" && <button className="forgot-password-resend" type="button" onClick={() => void resendCode()} disabled={busy}>Kirim ulang kode</button>}
        {step !== "request" && <button className="forgot-password-resend" type="button" onClick={() => { setStep("request"); setCode(""); setPassword(""); setPasswordConfirmation(""); setMessage(""); setError(""); }} disabled={busy}>Ganti email / mulai ulang</button>}
        <Link className="forgot-password-back" href="/login"><ArrowLeft size={15} />Kembali ke login</Link>
      </section>
    </main>
  );
}
