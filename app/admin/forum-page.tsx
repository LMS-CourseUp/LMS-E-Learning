"use client";

import { ChevronDown, ChevronUp, MessageCircle, Pencil, Save, Search, Send, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { MotionButton } from "@/components/ui/motion";
import { apiRequest } from "@/lib/browser-api";

type ForumComment = {
  id: number;
  author: string;
  message: string;
  created_at: string;
};

type ForumThread = {
  id: number;
  author: string;
  title: string;
  message: string;
  comment_count: number;
  created_at: string;
  comments: ForumComment[];
};

export default function ForumAdminPage() {
  const [threads, setThreads] = useState<ForumThread[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [expandedThreads, setExpandedThreads] = useState<Set<number>>(() => new Set());
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [editingThreadId, setEditingThreadId] = useState<number | null>(null);
  const [threadTitleDraft, setThreadTitleDraft] = useState("");
  const [threadMessageDraft, setThreadMessageDraft] = useState("");
  const [replyDrafts, setReplyDrafts] = useState<Record<number, string>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    apiRequest<{ threads: ForumThread[] }>("/api/v1/forum").then(({ threads: loaded }) => {
      if (active) setThreads(loaded);
    }).catch((requestError) => {
      if (active) setError(requestError instanceof Error ? requestError.message : "Forum gagal dimuat.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  const visibleThreads = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("id-ID");
    return threads.filter((thread) =>
      `${thread.title} ${thread.message} ${thread.author}`.toLocaleLowerCase("id-ID").includes(query),
    );
  }, [search, threads]);

  async function deleteThread(thread: ForumThread) {
    if (!window.confirm(`Hapus thread "${thread.title}" beserta seluruh komentarnya? Tindakan ini tidak dapat dibatalkan.`)) return;

    setBusyAction(`thread-${thread.id}`);
    setError("");
    setNotice("");
    try {
      await apiRequest(`/api/v1/forum/threads/${thread.id}`, { method: "DELETE" });
      setThreads((current) => current.filter(({ id }) => id !== thread.id));
      setNotice(`Thread "${thread.title}" berhasil dihapus.`);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Thread gagal dihapus.");
    } finally {
      setBusyAction(null);
    }
  }

  async function deleteComment(thread: ForumThread, comment: ForumComment) {
    if (!window.confirm(`Hapus balasan dari ${comment.author}? Tindakan ini tidak dapat dibatalkan.`)) return;

    setBusyAction(`comment-${comment.id}`);
    setError("");
    setNotice("");
    try {
      await apiRequest(`/api/v1/forum/comments/${comment.id}`, { method: "DELETE" });
      setThreads((current) => current.map((item) => item.id === thread.id
        ? {
            ...item,
            comments: item.comments.filter(({ id }) => id !== comment.id),
            comment_count: Math.max(item.comment_count - 1, 0),
          }
        : item));
      setNotice(`Balasan dari ${comment.author} berhasil dihapus.`);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Balasan gagal dihapus.");
    } finally {
      setBusyAction(null);
    }
  }

  function startEditingThread(thread: ForumThread) {
    setEditingThreadId(thread.id);
    setThreadTitleDraft(thread.title);
    setThreadMessageDraft(thread.message);
    setExpandedThreads((current) => new Set(current).add(thread.id));
  }

  function cancelEditingThread() {
    setEditingThreadId(null);
    setThreadTitleDraft("");
    setThreadMessageDraft("");
  }

  async function saveThread(event: FormEvent<HTMLFormElement>, thread: ForumThread) {
    event.preventDefault();
    setBusyAction(`edit-${thread.id}`);
    setError("");
    setNotice("");
    try {
      const updated = await apiRequest<{ title: string; message: string }>(`/api/v1/forum/threads/${thread.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: threadTitleDraft, message: threadMessageDraft }),
      });
      setThreads((current) => current.map((item) => item.id === thread.id
        ? { ...item, title: updated.title, message: updated.message }
        : item));
      cancelEditingThread();
      setNotice("Thread berhasil diperbarui.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Thread gagal diperbarui.");
    } finally {
      setBusyAction(null);
    }
  }

  async function replyToThread(event: FormEvent<HTMLFormElement>, thread: ForumThread) {
    event.preventDefault();
    const message = (replyDrafts[thread.id] ?? "").trim();
    if (!message) {
      setError("Isi balasan wajib diisi.");
      return;
    }

    setBusyAction(`reply-${thread.id}`);
    setError("");
    setNotice("");
    try {
      const result = await apiRequest<{
        comment: ForumComment;
        notification_status: "sent" | "skipped" | "failed";
      }>(`/api/v1/forum/threads/${thread.id}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ comment: message }),
      });
      setThreads((current) => current.map((item) => item.id === thread.id
        ? {
            ...item,
            comments: [...item.comments, result.comment],
            comment_count: item.comment_count + 1,
          }
        : item));
      setReplyDrafts((current) => {
        const next = { ...current };
        delete next[thread.id];
        return next;
      });
      setNotice(result.notification_status === "failed"
        ? "Balasan admin terkirim, tetapi notifikasi email ke pemilik thread gagal dikirim."
        : "Balasan admin berhasil dikirim.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Balasan gagal dikirim.");
    } finally {
      setBusyAction(null);
    }
  }

  function toggleThreadDetails(threadId: number) {
    setExpandedThreads((current) => {
      const next = new Set(current);
      if (next.has(threadId)) next.delete(threadId);
      else next.add(threadId);
      return next;
    });
  }

  return <div className="admin-page">
    <header className="page-heading admin-heading">
      <span className="eyebrow"><MessageCircle size={14} /> MODERASI KOMUNITAS</span>
      <h1 className="page-title">Forum</h1>
      <p className="page-intro">Tinjau, edit, dan balas diskusi komunitas, atau hapus thread yang tidak sesuai.</p>
    </header>
    {notice && <p className="status" role="status">{notice}</p>}
    {error && <p className="status status-error" role="alert">{error}</p>}
    <section className="surface surface-pad admin-section">
      <div className="admin-section-heading">
        <div><span className="list-meta">DISKUSI KOMUNITAS</span><h2 className="surface-title">Semua thread</h2></div>
        <span className="admin-count">{visibleThreads.length} dari {threads.length}</span>
      </div>
      <label className="account-search">
        <Search size={16} />
        <input className="input" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cari judul, isi, atau penulis" aria-label="Cari thread forum" />
      </label>
      {loading ? <p className="empty-state" role="status">Sedang memuat thread...</p> : visibleThreads.length ? (
        <div className="stack admin-forum-list">
          {visibleThreads.map((thread) => <article className="surface surface-pad admin-forum-thread" key={thread.id}>
            <div className="admin-forum-thread-heading">
              <div>
                <h3 className="surface-title">{thread.title}</h3>
                <p className="list-meta">oleh {thread.author} · {thread.comment_count} komentar · {new Date(thread.created_at).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })}</p>
              </div>
              <div className="admin-row-actions">
                <MotionButton type="button" className="button button-secondary button-small" aria-expanded={expandedThreads.has(thread.id)} aria-controls={`forum-thread-details-${thread.id}`} disabled={busyAction !== null} onClick={() => toggleThreadDetails(thread.id)}>
                  {expandedThreads.has(thread.id) ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  {expandedThreads.has(thread.id) ? "Tutup detail" : "Detail"}
                </MotionButton>
                <MotionButton type="button" className="button button-secondary button-small" disabled={busyAction !== null} onClick={() => editingThreadId === thread.id ? cancelEditingThread() : startEditingThread(thread)}>
                  {editingThreadId === thread.id ? <X size={14} /> : <Pencil size={14} />}
                  {editingThreadId === thread.id ? "Batal edit" : "Edit"}
                </MotionButton>
                <MotionButton type="button" className="button button-danger button-small" disabled={busyAction !== null} onClick={() => void deleteThread(thread)}>
                  <Trash2 size={14} />{busyAction === `thread-${thread.id}` ? "Menghapus..." : "Hapus thread"}
                </MotionButton>
              </div>
            </div>
            {expandedThreads.has(thread.id) && <div className="admin-forum-details" id={`forum-thread-details-${thread.id}`}>
              {editingThreadId === thread.id ? <form className="stack admin-forum-edit-form" onSubmit={(event) => void saveThread(event, thread)}>
                <label className="field"><span>Judul thread</span><input className="input" value={threadTitleDraft} onChange={(event) => setThreadTitleDraft(event.target.value)} maxLength={255} required /></label>
                <label className="field"><span>Pesan thread</span><textarea className="textarea" value={threadMessageDraft} onChange={(event) => setThreadMessageDraft(event.target.value)} maxLength={10_000} required /></label>
                <MotionButton type="submit" className="button button-primary button-small" disabled={busyAction !== null}><Save size={14} />{busyAction === `edit-${thread.id}` ? "Menyimpan..." : "Simpan perubahan"}</MotionButton>
              </form> : <section>
                <h4 className="list-meta">ISI THREAD</h4>
                <p className="admin-forum-thread-message">{thread.message}</p>
              </section>}
              <section>
                <h4 className="list-meta">BALASAN ({thread.comments.length})</h4>
                {thread.comments.length ? <div className="stack admin-forum-comments">
                  {thread.comments.map((comment) => <article className="admin-forum-comment" key={comment.id}>
                    <div>
                      <strong>{comment.author}</strong>
                      <p>{comment.message}</p>
                      <small>{new Date(comment.created_at).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })}</small>
                    </div>
                    <MotionButton type="button" className="button button-danger button-small" disabled={busyAction !== null} onClick={() => void deleteComment(thread, comment)}>
                      <Trash2 size={14} />{busyAction === `comment-${comment.id}` ? "Menghapus..." : "Hapus balasan"}
                    </MotionButton>
                  </article>)}
                </div> : <p className="empty-state">Belum ada balasan.</p>}
                <form className="admin-forum-reply-form" onSubmit={(event) => void replyToThread(event, thread)}>
                  <label className="field"><span>Balas sebagai admin</span><textarea className="textarea" value={replyDrafts[thread.id] ?? ""} onChange={(event) => setReplyDrafts((current) => ({ ...current, [thread.id]: event.target.value }))} maxLength={5000} placeholder="Tulis balasan untuk thread ini..." required /></label>
                  <MotionButton type="submit" className="button button-primary button-small" disabled={busyAction !== null}><Send size={14} />{busyAction === `reply-${thread.id}` ? "Mengirim..." : "Kirim balasan"}</MotionButton>
                </form>
              </section>
            </div>}
          </article>)}
        </div>
      ) : <p className="empty-state">{threads.length ? "Tidak ada thread yang cocok." : "Belum ada thread di forum."}</p>}
    </section>
  </div>;
}
