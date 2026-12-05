"use client";

import { AlertTriangle, Check, Clock3, Lightbulb, MessageSquareWarning, RefreshCw, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiRequest } from "@/lib/browser-api";

type FeedbackItem = {
  id: number;
  username: string | null;
  full_name: string | null;
  kind: "suggestion" | "criticism" | "bug";
  title: string;
  description: string;
  attachments: string[];
  status: "new" | "reviewing" | "resolved";
  created_at: string;
};

const kindLabels = {
  suggestion: "Saran",
  criticism: "Kritik",
  bug: "Bug",
};

const statusLabels = {
  new: "Baru",
  reviewing: "Ditinjau",
  resolved: "Selesai",
};

export default function FeedbackAdminPage() {
  const router = useRouter();
  const [items, setItems] = useState<FeedbackItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadFeedback() {
    const result = await apiRequest<{ feedback: FeedbackItem[] }>("/api/v1/admin/feedback");
    setItems(result.feedback);
  }

  useEffect(() => {
    let active = true;
    apiRequest<{ feedback: FeedbackItem[] }>("/api/v1/admin/feedback").then(({ feedback }) => {
      if (active) setItems(feedback);
    }).catch((requestError) => {
      if (!active) return;
      const status = (requestError as { status?: number }).status;
      if (status === 401) router.replace("/login");
      else if (status === 403) router.replace("/dashboard");
      else setError(requestError instanceof Error ? requestError.message : "Laporan gagal dimuat.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [router]);

  async function updateStatus(item: FeedbackItem, status: FeedbackItem["status"]) {
    setBusyId(item.id);
    setError("");
    setNotice("");
    try {
      await apiRequest(`/api/v1/admin/feedback/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, status } : entry));
      setNotice("Status laporan diperbarui.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Status laporan gagal diperbarui.");
    } finally {
      setBusyId(null);
    }
  }

  async function deleteItem(item: FeedbackItem) {
    if (!window.confirm(`Hapus laporan "${item.title}"?`)) return;
    setBusyId(item.id);
    setError("");
    setNotice("");
    try {
      await apiRequest(`/api/v1/admin/feedback/${item.id}`, { method: "DELETE" });
      setItems((current) => current.filter((entry) => entry.id !== item.id));
      setNotice("Laporan dihapus.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Laporan gagal dihapus.");
    } finally {
      setBusyId(null);
    }
  }

  return <div className="admin-page">
    <header className="page-heading admin-heading">
      <span className="eyebrow"><MessageSquareWarning size={14} /> MASUKAN PENGGUNA</span>
      <h1 className="page-title">Feedback &amp; Bug Hunter</h1>
      <p className="page-intro">Tinjau saran, kritik, dan laporan bug yang dikirim pengguna CourseUp.</p>
    </header>
    {notice && <p className="status" role="status">{notice}</p>}
    {error && <p className="status status-error" role="alert">{error}</p>}
    <section className="surface surface-pad admin-section feedback-admin-list">
      <div className="admin-section-heading">
        <div><span className="list-meta">LAPORAN TERBARU</span><h2 className="surface-title">Kotak masuk feedback</h2></div>
        <div className="feedback-admin-heading-actions"><span className="admin-count">{items.length} laporan</span><button type="button" className="button button-secondary button-small" disabled={loading} onClick={() => { setLoading(true); void loadFeedback().catch((loadError) => setError(loadError instanceof Error ? loadError.message : "Laporan gagal dimuat.")).finally(() => setLoading(false)); }}><RefreshCw size={14} />Muat ulang</button></div>
      </div>
      {loading ? <p className="empty-state" role="status">Memuat laporan...</p> : items.length ? items.map((item) => {
        const KindIcon = item.kind === "bug" ? AlertTriangle : item.kind === "suggestion" ? Lightbulb : MessageSquareWarning;
        return <article className="feedback-admin-item" key={item.id}>
          <div className="feedback-admin-item-heading">
            <span className={`feedback-kind-badge is-${item.kind}`}><KindIcon size={14} />{kindLabels[item.kind]}</span>
            <span className={`feedback-status-badge is-${item.status}`}><Clock3 size={13} />{statusLabels[item.status]}</span>
            <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })}</time>
          </div>
          <h3>{item.title}</h3>
          <p className="feedback-admin-author">{item.full_name || item.username || "Akun dihapus"}{item.username ? ` · @${item.username}` : ""}</p>
          <p className="feedback-admin-description">{item.description}</p>
          {item.attachments.length > 0 && <div className="feedback-admin-attachments">
            {item.attachments.map((url, index) => <a key={url} href={url} target="_blank" rel="noreferrer">
              {/\.(?:mp4|webm|mov)(?:$|\?)/i.test(url) ? <span>Video</span> : <span>Gambar</span>} lampiran {index + 1}
            </a>)}
          </div>}
          <div className="feedback-admin-actions">
            {item.status !== "reviewing" && item.status !== "resolved" && <button type="button" className="button button-secondary button-small" disabled={busyId === item.id} onClick={() => void updateStatus(item, "reviewing")}><Clock3 size={14} />Tandai ditinjau</button>}
            {item.status !== "resolved" && <button type="button" className="button button-primary button-small" disabled={busyId === item.id} onClick={() => void updateStatus(item, "resolved")}><Check size={14} />Tandai selesai</button>}
            <button type="button" className="button button-danger button-small" disabled={busyId === item.id} onClick={() => void deleteItem(item)}><Trash2 size={14} />Hapus</button>
          </div>
        </article>;
      }) : <p className="empty-state">Belum ada laporan feedback.</p>}
    </section>
  </div>;
}
