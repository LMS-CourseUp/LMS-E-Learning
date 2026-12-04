"use client";

import { upload as uploadBlob } from "@vercel/blob/client";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { BookOpenText, ChevronDown, FileText, House, LogOut, NotebookText, Upload, UserRound } from "lucide-react";
import { apiRequest } from "@/lib/browser-api";
import MobileStudentNavigation from "@/components/layout/mobile-student-navigation";
import { useLogout } from "@/components/auth/use-logout";

type ProfileUser = {
  id: number;
  username: string;
  full_name: string;
  email: string;
  profile_photo: string;
  gender: "Perempuan" | "Laki-laki" | null;
  birth_place: string | null;
  birth_date: string | null;
  address: string | null;
  phone: string | null;
};

type ProfileForm = {
  fullName: string;
  gender: "" | "Perempuan" | "Laki-laki";
  birthPlace: string;
  birthDate: string;
  email: string;
  address: string;
  phone: string;
};

const defaultProfile: ProfileForm = {
  fullName: "",
  gender: "",
  birthPlace: "",
  birthDate: "",
  email: "",
  address: "",
  phone: "",
};

function formFromUser(user: ProfileUser): ProfileForm {
  return {
    fullName: user.full_name ?? "",
    gender: user.gender ?? "",
    birthPlace: user.birth_place ?? "",
    birthDate: user.birth_date ?? "",
    email: user.email ?? "",
    address: user.address ?? "",
    phone: user.phone ?? "",
  };
}

export default function MyProfilePage() {
  const router = useRouter();
  const { logout, error: logoutError } = useLogout();
  const [form, setForm] = useState<ProfileForm>(defaultProfile);
  const [initialForm, setInitialForm] = useState<ProfileForm>(defaultProfile);
  const [user, setUser] = useState<ProfileUser | null>(null);
  const [accountName, setAccountName] = useState("user CourseUp");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [initialPhoto, setInitialPhoto] = useState<string | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [selectedFileName, setSelectedFileName] = useState("JPG, PNG, atau WebP (Maks 2MB)");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiRequest<{ user: ProfileUser }>("/api/v1/profile")
      .then(({ user: profile }) => {
        const nextForm = formFromUser(profile);
        setUser(profile);
        setForm(nextForm);
        setInitialForm(nextForm);
        setAccountName(profile.full_name.trim() || profile.username);
        setPhotoPreview(profile.profile_photo || null);
        setInitialPhoto(profile.profile_photo || null);
        if (profile.profile_photo) setSelectedFileName("Foto tersimpan");
      })
      .catch((requestError: unknown) => {
        if ((requestError as { status?: number }).status === 401) {
          router.replace("/login?next=%2Fprofile");
          return;
        }
        setError(requestError instanceof Error ? requestError.message : "Profil gagal dimuat.");
      })
      .finally(() => setLoading(false));
  }, [router]);

  useEffect(() => {
    if (!photoPreview?.startsWith("blob:")) return;
    return () => URL.revokeObjectURL(photoPreview);
  }, [photoPreview]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Element | null;
      const button = document.getElementById("profileDropdownBtn");
      const menu = document.getElementById("profileDropdownMenu");
      if (!button?.contains(target) && !menu?.contains(target)) setDropdownOpen(false);
    };
    document.addEventListener("click", handleClickOutside);
    return () => document.removeEventListener("click", handleClickOutside);
  }, []);

  const headerInitial = useMemo(() => {
    const name = form.fullName.trim() || accountName.trim();
    return name ? name.charAt(0).toUpperCase() : "U";
  }, [accountName, form.fullName]);

  function handleFieldChange(field: keyof ProfileForm, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function handlePhotoSelect(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setError("Format file tidak didukung. Harap pilih file JPG, PNG, atau WebP.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError("Ukuran file melebihi 2 MB. Silakan pilih foto yang lebih kecil.");
      return;
    }
    setError("");
    setSuccess("");
    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));
    setSelectedFileName(`${file.name} (${(file.size / 1024).toFixed(1)} KB)`);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      let photoUrl: string | undefined;
      if (photoFile) {
        const filename = photoFile.name.replace(/[^a-zA-Z0-9._-]/g, "").slice(-100) || "profile-photo";
        const blob = await uploadBlob(`profiles/${user.id}/${Date.now()}-${filename}`, photoFile, {
          access: "public",
          handleUploadUrl: "/api/v1/blob-upload",
          clientPayload: JSON.stringify({ purpose: "profile" }),
        });
        photoUrl = blob.url;
      }

      const result = await apiRequest<{ user: ProfileUser }>("/api/v1/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: form.fullName,
          gender: form.gender,
          birth_place: form.birthPlace,
          birth_date: form.birthDate,
          email: form.email,
          address: form.address,
          phone: form.phone,
          ...(photoUrl ? { profile_photo_url: photoUrl } : {}),
        }),
      });
      const nextForm = formFromUser(result.user);
      setUser(result.user);
      setForm(nextForm);
      setInitialForm(nextForm);
      setAccountName(result.user.full_name.trim() || result.user.username);
      setPhotoPreview(result.user.profile_photo || null);
      setInitialPhoto(result.user.profile_photo || null);
      setPhotoFile(null);
      setSelectedFileName(result.user.profile_photo ? "Foto tersimpan" : "JPG, PNG, atau WebP (Maks 2MB)");
      setSuccess("Profil berhasil disimpan.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Profil gagal disimpan.");
    } finally {
      setBusy(false);
    }
  }

  function handleCancel() {
    setForm(initialForm);
    setPhotoPreview(initialPhoto);
    setPhotoFile(null);
    setSelectedFileName(initialPhoto ? "Foto tersimpan" : "JPG, PNG, atau WebP (Maks 2MB)");
    setError("");
    setSuccess("");
  }

  if (loading) return <div className="page-loading">Memuat profil...</div>;

  return (
    <main className="profile-page">
      <aside className="profile-sidebar">
        <div>
          <div className="profile-sidebar-brand">
            <Image src="/course-up-logo.png" alt="CourseUp Logo" width={40} height={40} />
            <span><span>Course</span><strong>Up</strong></span>
          </div>
          <div className="profile-sidebar-navigation">
            <p>Menu Utama</p>
            <nav aria-label="Navigasi profil">
              <Link href="/" className="profile-nav-link"><House /><span>Beranda</span></Link>
              <Link href="/profile" aria-current="page" className="profile-nav-link is-active"><UserRound /><span>My Profile</span></Link>
              <Link href="/kursus" className="profile-nav-link"><BookOpenText /><span>Kursus Materi</span></Link>
              <Link href="/latihan" className="profile-nav-link"><NotebookText /><span>Latihan Soal</span></Link>
              <Link href="/code" className="profile-nav-link"><FileText /><span>Code Editor</span></Link>
            </nav>
          </div>
        </div>
        <div className="profile-sidebar-logout">
          <button type="button" onClick={() => void logout()}><LogOut /><span>Logout</span></button>
        </div>
      </aside>

      <div className="profile-main">
        <MobileStudentNavigation activePage="profile" onLogout={logout} />
        <header className="profile-topbar">
          <div className="profile-breadcrumb">
            <span>Ruang Belajar Anda</span>
            <span className="profile-breadcrumb-separator">/</span>
            <span className="profile-breadcrumb-current">My Profile Siswa</span>
          </div>
          <div className="profile-menu-anchor">
            <button
              id="profileDropdownBtn"
              type="button"
              onClick={() => setDropdownOpen((value) => !value)}
              aria-label={`Profil ${form.fullName || "siswa"}`}
              aria-expanded={dropdownOpen}
              aria-controls="profileDropdownMenu"
              className="relative flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border-2 border-slate-200 bg-slate-100 p-0.5 shadow-sm transition-all hover:border-[#527F95] focus:outline-none focus:ring-2 focus:ring-[#527F95]/20"
            >
              <span className="flex h-full w-full items-center justify-center rounded-full bg-[#527F95] text-xs font-bold tracking-wider text-white" style={{ backgroundColor: "rgb(114, 158, 179)" }}>
                {headerInitial}
              </span>
            </button>
            <div id="profileDropdownMenu" className={`profile-dropdown${dropdownOpen ? " is-open" : ""}`} aria-hidden={!dropdownOpen}>
              <div className="p-1.5">
                <button type="button" onClick={() => void logout()} className="flex w-full items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-left text-xs font-semibold text-rose-600 transition-colors hover:bg-rose-50">
                  <LogOut className="h-4 w-4 text-rose-500" />
                  <span>Logout</span>
                </button>
              </div>
            </div>
          </div>
        </header>

        <div className="profile-content">
          <section className="profile-card">
            <form className="profile-form" onSubmit={handleSubmit}>
              <div className="profile-intro">
                <div className="profile-avatar">
                  {photoPreview
                    ? <Image src={photoPreview} alt="Foto profil" width={80} height={80} unoptimized className="profile-avatar-photo" />
                    : <span>{headerInitial}</span>}
                </div>
                <h1>{form.fullName || "Nama Pengguna"}</h1>
              </div>

              {error && <p className="profile-error" role="alert">{error}</p>}
              {logoutError && <p className="profile-error" role="alert">{logoutError}</p>}
              {success && <p className="status" role="status">{success}</p>}

              <div className="profile-fields">
                <div className="profile-field">
                  <label htmlFor="fullName" className="profile-label">Nama Lengkap</label>
                  <input id="fullName" type="text" value={form.fullName} onChange={(event) => handleFieldChange("fullName", event.target.value)} className="profile-input" placeholder="Masukkan Nama Lengkap..." maxLength={150} required />
                </div>
                <div className="profile-field">
                  <label htmlFor="jenisKelamin" className="profile-label">Jenis Kelamin</label>
                  <div className="profile-select-wrap">
                    <select id="jenisKelamin" value={form.gender} onChange={(event) => handleFieldChange("gender", event.target.value)} className="profile-input profile-select">
                      <option value="">Pilih Jenis Kelamin</option>
                      <option value="Perempuan">Perempuan</option>
                      <option value="Laki-laki">Laki-laki</option>
                    </select>
                    <ChevronDown className="profile-select-icon" />
                  </div>
                </div>
                <div className="profile-field">
                  <label htmlFor="birthPlace" className="profile-label">Tempat Lahir</label>
                  <input id="birthPlace" type="text" value={form.birthPlace} onChange={(event) => handleFieldChange("birthPlace", event.target.value)} className="profile-input" placeholder="Masukkan Tempat Lahir..." maxLength={150} />
                </div>
                <div className="profile-field">
                  <label htmlFor="birthDate" className="profile-label">Tanggal Lahir</label>
                  <input id="birthDate" type="date" value={form.birthDate} onChange={(event) => handleFieldChange("birthDate", event.target.value)} className="profile-input" />
                </div>
                <div className="profile-field">
                  <label htmlFor="email" className="profile-label">Email</label>
                  <input id="email" type="email" value={form.email} onChange={(event) => handleFieldChange("email", event.target.value)} className="profile-input" placeholder="Masukkan Email..." maxLength={150} required />
                </div>
                <div className="profile-field">
                  <label htmlFor="profilePhoto" className="profile-label">Foto Profil</label>
                  <div className="profile-upload-row">
                    <label htmlFor="profilePhoto" className="profile-upload-button"><Upload className="profile-upload-icon" /><span>Pilih Foto</span></label>
                    <input id="profilePhoto" type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={handlePhotoSelect} />
                    <span className="profile-file-name">{selectedFileName}</span>
                  </div>
                </div>
                <div className="profile-field">
                  <label htmlFor="address" className="profile-label">Alamat Lengkap</label>
                  <input id="address" type="text" value={form.address} onChange={(event) => handleFieldChange("address", event.target.value)} className="profile-input" placeholder="Masukkan Alamat Lengkap..." maxLength={2000} />
                </div>
                <div className="profile-field">
                  <label htmlFor="phone" className="profile-label">Nomor Telepon</label>
                  <input id="phone" type="tel" value={form.phone} onChange={(event) => handleFieldChange("phone", event.target.value)} className="profile-input" placeholder="Masukkan Nomor Telepon..." maxLength={30} />
                </div>
              </div>

              <div className="profile-form-footer">
                <p>Pastikan seluruh data diri Anda telah sesuai dengan dokumen resmi kesiswaan.</p>
                <div className="profile-form-actions">
                  <button type="button" onClick={handleCancel} className="profile-cancel-button" disabled={busy}>Batal</button>
                  <button type="submit" id="simpanProfilBtn" className={`profile-save-button${success ? " is-saved" : ""}`} disabled={busy}>
                    <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24">
                      <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <span>{busy ? "Menyimpan..." : success ? "Profil Tersimpan" : "Simpan Profil"}</span>
                  </button>
                </div>
              </div>
            </form>
          </section>

          <footer className="profile-footer">
            <p>© 2026 CourseUp. Ruang belajar siswa.</p>
            <Link href="/contact">Hubungi kami</Link>
          </footer>
        </div>
      </div>
    </main>
  );
}
