"use client";

import { upload as uploadBlob } from "@vercel/blob/client";
import { AlertTriangle, ArrowRight, ImagePlus, LoaderCircle, Paperclip, Send, Video, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { apiRequest } from "@/lib/browser-api";

type FeedbackKind = "suggestion" | "criticism" | "bug";
type Attachment = { url: string; name: string; type: string };

const maxAttachments = 4;
const imageLimit = 5 * 1024 * 1024;
const videoLimit = 50 * 1024 * 1024;

export default function FeedbackForm({ initialKind = "suggestion" }: { initialKind?: FeedbackKind }) {
  const [kind, setKind] = useState<FeedbackKind>(initialKind);
  const [userId, setUserId] = useState<number | null>(null);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [loadingUser, setLoadingUser] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    apiRequest<{ user: { id: number } }>("/api/v1/auth/me").then(({ user }) => {
      if (active) setUserId(user.id);
    }).catch((requestError) => {
      if (active) setError(requestError instanceof Error ? requestError.message : "Akun gagal dimuat.");
    }).finally(() => {
      if (active) setLoadingUser(false);
    });
    return () => { active = false; };
  }, []);

  async function handleAttachments(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (!files.length) return;
    setError("");

    if (!userId) {
      setError("Akun belum siap. Muat ulang halaman lalu coba lagi.");
      return;
    }
    if (attachments.length + files.length > maxAttachments) {
      setError(`Lampiran maksimal ${maxAttachments} file.`);
      return;
    }

    for (const file of files) {
      const isImage = ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type);
      const isVideo = ["video/mp4", "video/webm", "video/quicktime"].includes(file.type);
      if (!isImage && !isVideo) {
        setError("Format lampiran harus JPG, PNG, WebP, GIF, MP4, WebM, atau MOV.");
        return;
      }
      if (file.size > (isImage ? imageLimit : videoLimit)) {
        setError(isImage ? "Ukuran gambar maksimal 5 MB." : "Ukuran video maksimal 50 MB.");
        return;
      }
    }

    setUploading(true);
    try {
      for (const file of files) {
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80) || "attachment";
        const blob = await uploadBlob(`feedback/${userId}/${Date.now()}-${crypto.randomUUID()}-${safeName}`, file, {
          access: "public",
          handleUploadUrl: "/api/v1/blob-upload",
          clientPayload: JSON.stringify({ purpose: "feedback-attachment" }),
        });
        setAttachments((current) => [...current, { url: blob.url, name: file.name, type: file.type }]);
      }
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Lampiran gagal diunggah.");
    } finally {
      setUploading(false);
    }
  }

  function removeAttachment(url: string) {
    setAttachments((current) => current.filter((attachment) => attachment.url !== url));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      await apiRequest("/api/v1/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind,
          title: values.get("title"),
          description: values.get("description"),
          attachments: attachments.map(({ url }) => url),
        }),
      });
      form.reset();
      setAttachments([]);
      setNotice("Terima kasih! Laporanmu sudah kami terima.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Laporan gagal dikirim.");
    } finally {
      setSubmitting(false);
    }
  }

  const isBugReport = initialKind === "bug";

  return <div className="feedback-page">
    <header className="page-heading feedback-heading">
      <span className="eyebrow">{isBugReport ? <><AlertTriangle size={14} /> LAPORAN BUG</> : "SUARA KOMUNITAS"}</span>
      <h1 className="page-title">{isBugReport ? "Laporkan masalah" : "Saran dan masukan"}</h1>
      <p className="page-intro">{isBugReport
        ? "Ceritakan masalah yang kamu temukan agar tim kami bisa menyelidiki dan memperbaikinya."
        : "Masukanmu membantu kami membuat CourseUp menjadi lebih baik untuk semua."}</p>
    </header>

    {notice && <p className="status feedback-notice" role="status">{notice}</p>}
    {error && <p className="status status-error" role="alert">{error}</p>}

    <section className="surface surface-pad feedback-card">
      <form className="stack feedback-form" onSubmit={(event) => void submit(event)}>
        {!isBugReport && <label className="field">
          <span>Jenis masukan</span>
          <select className="input" value={kind} onChange={(event) => setKind(event.target.value as FeedbackKind)}>
            <option value="suggestion">Saran</option>
            <option value="criticism">Kritik</option>
          </select>
        </label>}
        <label className="field">
          <span>Judul</span>
          <input className="input" name="title" required maxLength={160} placeholder={isBugReport ? "Contoh: Tombol simpan tidak merespons" : "Ringkas masukanmu"} />
        </label>
        <label className="field">
          <span>{isBugReport ? "Langkah dan detail masalah" : "Ceritakan masukanmu"}</span>
          <textarea className="textarea feedback-description" name="description" required minLength={10} maxLength={5000} placeholder={isBugReport
            ? "Apa yang kamu lakukan, apa yang terjadi, dan apa yang seharusnya terjadi?"
            : "Jelaskan saran atau kritikmu sedetail mungkin..."} />
        </label>

        <div className="feedback-attachments">
          <div className="feedback-attachments-heading"><strong>Lampiran (opsional)</strong><span>Gambar maks. 5 MB, video maks. 50 MB · hingga 4 file</span></div>
          <input ref={inputRef} className="feedback-file-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime" multiple onChange={(event) => void handleAttachments(event)} />
          <button type="button" className="button button-secondary" disabled={uploading || attachments.length >= maxAttachments || loadingUser} onClick={() => inputRef.current?.click()}>
            {uploading ? <LoaderCircle className="feedback-spin" size={16} /> : <Paperclip size={16} />}
            {uploading ? "Mengunggah lampiran..." : "Tambah gambar atau video"}
          </button>
          {attachments.length > 0 && <div className="feedback-attachment-list">
            {attachments.map((attachment) => <article className="feedback-attachment" key={attachment.url}>
              {attachment.type.startsWith("video/") ? <a href={attachment.url} target="_blank" rel="noreferrer"><Video size={20} /><span>{attachment.name}</span></a> : <a href={attachment.url} target="_blank" rel="noreferrer"><ImagePlus size={20} /><span>{attachment.name}</span></a>}
              <button type="button" aria-label={`Hapus lampiran ${attachment.name}`} onClick={() => removeAttachment(attachment.url)}><X size={15} /></button>
            </article>)}
          </div>}
        </div>

        <div className="feedback-form-actions">
          {!isBugReport && <Link className="feedback-bug-link" href="/bug-hunter"><AlertTriangle size={16} />Menemukan bug? Laporkan di Bug Hunter <ArrowRight size={15} /></Link>}
          <button className="button button-primary" type="submit" disabled={loadingUser || uploading || submitting || !userId}>
            <Send size={15} />{submitting ? "Mengirim laporan..." : "Kirim laporan"}
          </button>
        </div>
      </form>
    </section>
  </div>;
}
