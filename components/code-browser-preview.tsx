"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type PreviewState = "loading" | "active" | "expired" | "error";

export default function CodeBrowserPreview({ previewId }: { previewId: string }) {
  const [document, setDocument] = useState("");
  const [state, setState] = useState<PreviewState>("loading");
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [errorMessage, setErrorMessage] = useState("");
  const [externalPreview, setExternalPreview] = useState<{ href: string; hostname: string } | null>(null);
  const previewFrameRef = useRef<HTMLIFrameElement>(null);

  const showExternalPreview = useCallback((href: string) => {
    try {
      const url = new URL(href);
      if (url.protocol !== "http:" && url.protocol !== "https:") return;
      setExternalPreview({ href: url.href, hostname: url.hostname });
    } catch {
      setErrorMessage("Tautan eksternal tidak valid.");
    }
  }, []);

  useEffect(() => {
    function receivePreviewMessage(event: MessageEvent) {
      if (event.source !== previewFrameRef.current?.contentWindow || event.data?.type !== "code-preview-external-navigation") return;
      if (typeof event.data.url !== "string") return;
      try {
        const url = new URL(event.data.url);
        if (url.protocol !== "http:" && url.protocol !== "https:") return;
        showExternalPreview(url.href);
      } catch {
        setErrorMessage("Tautan eksternal tidak valid.");
      }
    }

    window.addEventListener("message", receivePreviewMessage);
    return () => window.removeEventListener("message", receivePreviewMessage);
  }, [showExternalPreview]);

  useEffect(() => {
    let active = true;
    let polling = false;
    const expiresAt = { current: 0 };

    async function checkStatus(includeDocument: boolean) {
      if (polling) return;
      polling = true;
      try {
        const response = await fetch(`/api/v1/code-workspace/previews/${previewId}${includeDocument ? "" : "?status=1"}`, {
          cache: "no-store",
          credentials: "same-origin",
        });
        if (response.status === 401) {
          window.location.replace("/code/run/err?=login");
          return;
        }
        const result = await response.json() as { status?: string; document?: string; remainingSeconds?: number; error?: string };
        if (!active) return;
        if (response.status === 410 || response.status === 404) {
          setState("expired");
          setDocument("");
          setErrorMessage(result.error ?? "Tautan preview sudah tidak aktif.");
          return;
        }
        if (!response.ok || result.status !== "active") {
          throw new Error(result.error ?? "Status preview tidak dapat dimuat.");
        }
        if (includeDocument && typeof result.document === "string") setDocument(result.document);
        const remaining = Math.max(0, Number(result.remainingSeconds) || 0);
        expiresAt.current = Date.now() + remaining * 1000;
        setRemainingSeconds(remaining);
        setState("active");
      } catch (error) {
        if (!active) return;
        setErrorMessage(error instanceof Error ? error.message : "Preview tidak dapat dimuat.");
        if (includeDocument) setState("error");
      } finally {
        polling = false;
      }
    }

    void checkStatus(true);
    const countdown = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((expiresAt.current - Date.now()) / 1000));
      setRemainingSeconds(remaining);
      if (expiresAt.current && remaining === 0) {
        setDocument("");
        setState("expired");
        setErrorMessage("Sesi preview sudah berakhir.");
      }
    }, 1000);
    const statusPoll = window.setInterval(() => {
      if (expiresAt.current > Date.now()) void checkStatus(false);
    }, 60_000);

    return () => {
      active = false;
      window.clearInterval(countdown);
      window.clearInterval(statusPoll);
    };
  }, [previewId]);

  return <main className="code-browser-preview" aria-label="Preview website">
    {state === "active" && document
      ? <iframe ref={previewFrameRef} title="Preview website" sandbox="allow-scripts allow-modals" referrerPolicy="no-referrer" srcDoc={document} />
      : <section role={state === "error" ? "alert" : undefined}>
        <strong>{state === "loading" ? "Memuat preview..." : state === "expired" ? "Preview tidak tersedia" : "Preview gagal dimuat"}</strong>
        <span>{errorMessage || (state === "active" ? `Sesi aktif ${Math.floor(remainingSeconds / 60)} menit lagi.` : "Memeriksa status sesi preview.")}</span>
      </section>}
    {externalPreview && <aside className="code-browser-preview-external" role="status" aria-live="polite">
      <div>
        <strong>Situs ini tidak bisa ditampilkan di preview</strong>
        <span>Beberapa situs, termasuk Google, memblokir tampilan di dalam iframe.</span>
        <code>{externalPreview.href}</code>
        <div>
          <a href={externalPreview.href} target="_blank" rel="noopener noreferrer">Buka {externalPreview.hostname} di tab baru</a>
          <button type="button" onClick={() => setExternalPreview(null)}>Kembali ke preview</button>
        </div>
      </div>
    </aside>}
    {state === "active" && <span className="code-browser-preview-timer" aria-live="polite">
      Preview aktif {Math.floor(remainingSeconds / 60)}:{String(remainingSeconds % 60).padStart(2, "0")}
    </span>}
  </main>;
}
