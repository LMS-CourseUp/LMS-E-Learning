"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { apiRequest } from "@/lib/browser-api";

type GoogleProfile = { email: string; full_name: string };
type CompletedUser = { role: "student" | "teacher_admin" | "developer_admin" };

function usernameFromGoogleEmail(email: string) {
  const localPart = email.split("@")[0]?.toLowerCase() ?? "";
  return localPart
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 100);
}

function roleHome(role: CompletedUser["role"]) {
  if (role === "developer_admin") return "/developer-admin/dashboard";
  if (role === "teacher_admin") return "/teacher-admin/dashboard";
  return "/dashboard";
}

export default function CompleteProfilePage() {
  const [googleProfile, setGoogleProfile] = useState<GoogleProfile | null>(null);
  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [setupError, setSetupError] = useState("");

  useEffect(() => {
    apiRequest<GoogleProfile>("/api/v1/auth/login/google/complete-profile")
      .then((profile) => {
        setGoogleProfile(profile);
        setFullName(profile.full_name);
        setUsername(usernameFromGoogleEmail(profile.email));
      })
      .catch(() => setSetupError("Sesi Google sudah kedaluwarsa. Mulai lagi dari tombol Masuk dengan Google."))
      .finally(() => setLoading(false));
  }, []);

  async function completeProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await apiRequest<{ user: CompletedUser }>("/api/v1/auth/login/google/complete-profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, full_name: fullName }),
      });
      window.location.replace(roleHome(result.user.role));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Profil gagal disimpan.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <main className="forgot-password-page"><p className="page-loading">Memeriksa sesi Google...</p></main>;
  if (!googleProfile) {
    return (
      <main className="forgot-password-page">
        <section className="forgot-password-card">
          <h1>Lengkapi profil</h1>
          <p className="forgot-password-intro" role="alert">{setupError || "Sesi Google tidak tersedia."}</p>
          <Link className="forgot-password-submit button button-primary" href="/login">Kembali ke login</Link>
        </section>
      </main>
    );
  }

  return (
    <main className="forgot-password-page">
      <section className="forgot-password-card">
        <Link href="/" className="forgot-password-brand">
          <Image src="/course-up-logo.png" alt="Logo CourseUp" width={42} height={42} />
          <span>Course<span>Up</span></span>
        </Link>
        <h1>Lengkapi profil Anda</h1>
        <p className="forgot-password-intro">Satu langkah lagi. Isi nama lengkap dan username sebelum melanjutkan ke CourseUp.</p>
        {error && <p className="status status-error forgot-password-status" role="alert">{error}</p>}
        <form className="forgot-password-form" onSubmit={completeProfile}>
          <label className="field">
            <span>Email Google</span>
            <input className="input google-profile-email" type="email" value={googleProfile.email} readOnly aria-readonly="true" />
            <small>Email dari Google tidak dapat diubah.</small>
          </label>
          <label className="field">
            <span>Nama lengkap</span>
            <input className="input" type="text" autoComplete="name" maxLength={150} value={fullName} onChange={(event) => setFullName(event.target.value)} required />
          </label>
          <label className="field">
            <span>Username</span>
            <input className="input" type="text" autoComplete="username" maxLength={100} value={username} onChange={(event) => setUsername(event.target.value)} required />
          </label>
          <button className="button button-primary forgot-password-submit" type="submit" disabled={busy}>
            {busy ? "Menyimpan profil..." : "Simpan dan lanjutkan"}
          </button>
        </form>
        <Link className="forgot-password-back" href="/login">Kembali ke login</Link>
      </section>
    </main>
  );
}
