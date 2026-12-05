"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { Database, HardDrive, Info, KeyRound, Mail, Play, RefreshCw, Search, ShieldAlert, Table2 } from "lucide-react";
import { apiRequest } from "@/lib/browser-api";

type DatabaseOverview = {
  database: {
    name: string;
    version: string;
    versionComment: string;
    engine: string;
    connectionDriver: string;
    host: string;
    port: number;
    serverPort: number;
    serverHostname: string;
    hostingProvider: string | null;
    sslConfigured: boolean;
    configuredCharset: string;
    configuredCollation: string;
    charset: string;
    collation: string;
    globalTimeZone: string;
    sessionTimeZone: string;
    maxConnections: number;
    maxUserConnections: number;
    maxAllowedPacket: number;
    appPoolLimitPerInstance: number;
  };
  tables: { table_name: string; engine: string | null; estimated_rows: number; data_bytes: number; index_bytes: number }[];
  totals: { tableCount: number; estimatedRows: number; dataBytes: number; indexBytes: number; totalBytes: number };
  storageLimitBytes: number | null;
};

type DatabaseAccess = {
  granted: boolean;
  expiresAt: number | null;
};

type QueryResult = {
  kind: "rows" | "write";
  command: string;
  columns?: string[];
  rows?: Record<string, unknown>[];
  rowCount?: number;
  affectedRows?: number;
  insertId?: number;
  durationMs: number;
  auditWarning?: string | null;
};

type PingSample = {
  timestamp: number;
  latencyMs: number;
};

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(2)} ${units[unitIndex]}`;
}

function formatCell(value: unknown) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "string") return value;
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function getApiStatus(error: unknown) {
  return error instanceof Error && "status" in error && typeof error.status === "number" ? error.status : undefined;
}

export default function DatabaseAdminPage() {
  const router = useRouter();
  const [overview, setOverview] = useState<DatabaseOverview | null>(null);
  const [access, setAccess] = useState<DatabaseAccess>({ granted: false, expiresAt: null });
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpError, setOtpError] = useState("");
  const [otpNotice, setOtpNotice] = useState("");
  const [activeTab, setActiveTab] = useState<"query" | "tables" | "info">("query");
  const [sql, setSql] = useState("SHOW TABLES;");
  const [queryBusy, setQueryBusy] = useState(false);
  const [queryError, setQueryError] = useState("");
  const [queryResult, setQueryResult] = useState<QueryResult | null>(null);
  const [tableSearch, setTableSearch] = useState("");
  const [pingSamples, setPingSamples] = useState<PingSample[]>([]);
  const [pingError, setPingError] = useState("");
  const editorRef = useRef<HTMLTextAreaElement>(null);

  const loadOverview = useCallback(async () => {
    return apiRequest<DatabaseOverview>("/api/v1/admin/database");
  }, []);

  const recordPing = useCallback(async () => {
    try {
      const sample = await apiRequest<{ latencyMs: number }>("/api/v1/admin/database/ping");
      setPingSamples((current) => [...current.slice(-29), { timestamp: Date.now(), latencyMs: sample.latencyMs }]);
      setPingError("");
    } catch (error) {
      const status = getApiStatus(error);
      if (status === 401) router.replace("/login");
      else if (status === 403) router.replace("/dashboard");
      else if (status === 428) {
        setAccess({ granted: false, expiresAt: null });
        setOverview(null);
        setOtpSent(false);
        setOtpError("Akses kedaluwarsa. Minta dan masukkan OTP baru untuk melanjutkan.");
      } else setPingError(error instanceof Error ? error.message : "Ping database gagal.");
    }
  }, [router]);

  useEffect(() => {
    if (!access.granted) return;

    let active = true;
    let timeout: ReturnType<typeof setTimeout>;
    const sampleAndSchedule = async () => {
      await recordPing();
      if (active) timeout = setTimeout(sampleAndSchedule, 10_000);
    };

    void sampleAndSchedule();
    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [access.granted, recordPing]);

  async function refreshOverview() {
    setRefreshing(true);
    try {
      setOverview(await loadOverview());
      setQueryError("");
    } catch (error) {
      const status = getApiStatus(error);
      if (status === 401) router.replace("/login");
      else if (status === 403) router.replace("/dashboard");
      else if (status === 428) {
        setAccess({ granted: false, expiresAt: null });
        setOverview(null);
        setOtpSent(false);
        setOtpNotice("");
        setOtpError("Akses kedaluwarsa. Minta dan masukkan OTP baru untuk melanjutkan.");
      } else setQueryError(error instanceof Error ? error.message : "Informasi database gagal dimuat.");
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  }

  async function sendOtp() {
    setOtpBusy(true);
    setOtpError("");
    setOtpNotice("");
    try {
      const result = await apiRequest<{ granted?: boolean; expiresAt?: number | null; emailHint?: string }>(
        "/api/v1/admin/database/access",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "send" }),
        },
      );
      if (result.granted) {
        setAccess({ granted: true, expiresAt: result.expiresAt ?? null });
        setOtpSent(false);
        setOtpNotice("");
        setLoading(true);
        await refreshOverview();
        return;
      }
      setOtpSent(true);
      setOtpNotice(`Kode dikirim ke ${result.emailHint ?? "alamat keamanan terdaftar"}. Kode berlaku selama 5 menit.`);
    } catch (error) {
      const status = getApiStatus(error);
      if (status === 401) router.replace("/login");
      else if (status === 403) router.replace("/dashboard");
      else setOtpError(error instanceof Error ? error.message : "Email OTP gagal dikirim.");
    } finally {
      setOtpBusy(false);
    }
  }

  async function verifyOtp() {
    if (otpBusy) return;
    setOtpBusy(true);
    setOtpError("");
    try {
      const result = await apiRequest<DatabaseAccess>(
        "/api/v1/admin/database/access",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "verify", code: otpCode }),
        },
      );
      setAccess(result);
      setOtpSent(false);
      setOtpCode("");
      setOtpError("");
      setOtpNotice("");
      setLoading(true);
      await refreshOverview();
    } catch (error) {
      const status = getApiStatus(error);
      if (status === 401) router.replace("/login");
      else if (status === 403) router.replace("/dashboard");
      else setOtpError(error instanceof Error ? error.message : "Kode OTP gagal diverifikasi.");
    } finally {
      setOtpBusy(false);
    }
  }

  async function runQuery() {
    const statement = sql.trim();
    if (!statement || queryBusy) return;
    const isCreateTable = /^CREATE\s+TABLE\b/i.test(statement);
    const isAlterTable = /^ALTER\s+TABLE\b/i.test(statement);
    const isWrite = /^(INSERT|UPDATE|CREATE|ALTER)\b/i.test(statement);
    const confirmation = isCreateTable
      ? "CREATE TABLE akan menambah struktur database secara permanen. Periksa nama dan definisi kolom sebelum melanjutkan."
      : isAlterTable
        ? "ALTER TABLE akan mengubah struktur database. Hanya operasi ADD yang didukung; pastikan tabel dan kolom sudah benar."
        : "Query ini akan mengubah data database. Pastikan tabel dan kondisi WHERE sudah benar.";
    if (isWrite && !window.confirm(confirmation)) return;

    setQueryBusy(true);
    setQueryError("");
    setQueryResult(null);
    try {
      const result = await apiRequest<QueryResult>("/api/v1/admin/database", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sql: statement, confirmWrite: isWrite }),
      });
      setQueryResult(result);
      if (isWrite) await refreshOverview();
      if (result.auditWarning) setQueryError(result.auditWarning);
    } catch (error) {
      const status = getApiStatus(error);
      if (status === 401) router.replace("/login");
      else if (status === 403) router.replace("/dashboard");
      else if (status === 428) {
        setAccess({ granted: false, expiresAt: null });
        setOverview(null);
        setOtpSent(false);
        setOtpNotice("");
        setOtpError("Akses kedaluwarsa. Minta dan masukkan OTP baru untuk melanjutkan.");
      } else setQueryError(error instanceof Error ? error.message : "Query gagal dijalankan.");
    } finally {
      setQueryBusy(false);
    }
  }

  function handleEditorKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      void runQuery();
    }
  }

  function queryTable(tableName: string) {
    const escapedName = tableName.replaceAll("`", "``");
    setSql(`SELECT * FROM \`${escapedName}\` LIMIT 50;`);
    setActiveTab("query");
    editorRef.current?.focus();
  }

  const visibleTables = overview?.tables.filter((table) =>
    table.table_name.toLowerCase().includes(tableSearch.trim().toLowerCase()),
  ) ?? [];
  const latestPing = pingSamples[pingSamples.length - 1];
  const pingScaleMax = Math.max(100, ...pingSamples.map((sample) => sample.latencyMs));
  const pingGraphPoints = pingSamples.map((sample, index) => ({
    ...sample,
    x: 42 + (index * 578) / Math.max(1, pingSamples.length - 1),
    y: 138 - (Math.min(sample.latencyMs, pingScaleMax) / pingScaleMax) * 102,
  }));
  const pingGraphLine = pingGraphPoints.map((point) => `${point.x},${point.y}`).join(" ");
  const storageUsagePercent = overview?.storageLimitBytes
    ? (overview.totals.totalBytes / overview.storageLimitBytes) * 100
    : null;
  const storageRemainingBytes = overview?.storageLimitBytes
    ? Math.max(0, overview.storageLimitBytes - overview.totals.totalBytes)
    : null;
  const storageOverLimit = Boolean(
    overview?.storageLimitBytes && overview.totals.totalBytes > overview.storageLimitBytes,
  );

  return <div className="admin-page database-admin-page">
    <header className="page-heading admin-heading">
      <span className="eyebrow">ADMIN OPERATIONS</span>
      <h1 className="page-title">Database &amp; SQL</h1>
      <p className="page-intro">Lihat metadata server, estimasi penyimpanan, latency koneksi, dan jalankan query terkontrol.</p>
    </header>

    {queryError && <p className="status status-error" role="alert">{queryError}</p>}

    <section className="database-panel">
      <div className="database-panel-heading">
        <div>
          <h2><Database size={18} />Database &amp; SQL Studio</h2>
          <p>Query hanya berjalan ke database yang dikonfigurasi untuk aplikasi ini.</p>
        </div>
        {access?.granted && <button className="database-refresh" type="button" onClick={() => void refreshOverview()} disabled={refreshing}>
          <RefreshCw size={15} className={refreshing ? "database-spinning" : undefined} />Segarkan metrik
        </button>}
      </div>

      {access?.granted ? <>
      <div className="database-tabs" role="tablist" aria-label="Database tools">
        <button type="button" role="tab" aria-selected={activeTab === "query"} className={activeTab === "query" ? "is-active" : ""} onClick={() => setActiveTab("query")}><Database size={15} />SQL Editor Interaktif</button>
        <button type="button" role="tab" aria-selected={activeTab === "tables"} className={activeTab === "tables" ? "is-active" : ""} onClick={() => setActiveTab("tables")}><Table2 size={15} />Daftar Tabel &amp; Penyimpanan ({overview?.totals.tableCount ?? 0})</button>
        <button type="button" role="tab" aria-selected={activeTab === "info"} className={activeTab === "info" ? "is-active" : ""} onClick={() => setActiveTab("info")}><Info size={15} />Informasi lebih lanjut</button>
        <span className="database-policy"><ShieldAlert size={14} />Struktur database dilindungi</span>
      </div>

      {activeTab === "query" ? <section className="database-query-section" aria-label="SQL editor">
        <div className="database-query-heading">
          <div><strong>Tulis &amp; jalankan perintah SQL</strong><span>Ctrl + Enter untuk menjalankan</span></div>
          <label>Template cepat
            <select className="select" defaultValue="" onChange={(event) => {
              const templates: Record<string, string> = {
                tables: "SHOW TABLES;",
                users: "SELECT id, username, email, role, account_status FROM users LIMIT 50;",
                recent: "SELECT id, username, created_at FROM users ORDER BY created_at DESC LIMIT 20;",
                create: "CREATE TABLE IF NOT EXISTS contoh_tabel (\n  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,\n  nama VARCHAR(150) NOT NULL,\n  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,\n  PRIMARY KEY (id)\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;",
              };
              if (templates[event.target.value]) setSql(templates[event.target.value]);
              event.target.value = "";
            }}>
              <option value="" disabled>Pilih query...</option>
              <option value="tables">Daftar tabel</option>
              <option value="users">Akun pengguna</option>
              <option value="recent">Pengguna terbaru</option>
              <option value="create">Contoh CREATE TABLE</option>
            </select>
          </label>
        </div>
        <div className="database-sql-console">
          <div className="database-sql-toolbar"><span><i /><i /><i />SQL Console</span><button type="button" onClick={() => { setSql(""); setQueryResult(null); setQueryError(""); }}>Bersihkan</button></div>
          <textarea
            ref={editorRef}
            value={sql}
            onChange={(event) => setSql(event.target.value)}
            onKeyDown={handleEditorKeyDown}
            aria-label="SQL query"
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            placeholder="SELECT * FROM nama_tabel LIMIT 50;"
          />
          <div className="database-sql-footer">
            <p><ShieldAlert size={14} />SELECT wajib memakai LIMIT (maks. 200 baris). UPDATE wajib memakai WHERE. CREATE TABLE dan ALTER TABLE ADD diizinkan dengan konfirmasi; DELETE, DROP, TRUNCATE, GRANT, dan REVOKE diblokir.</p>
            <button type="button" onClick={() => void runQuery()} disabled={queryBusy || !sql.trim()}><Play size={14} fill="currentColor" />{queryBusy ? "Menjalankan..." : "Jalankan Query"}</button>
          </div>
        </div>
        {queryResult && <section className="database-results" aria-live="polite">
          <div className="database-results-heading">
            <strong>Hasil {queryResult.command}</strong>
            <span>{queryResult.kind === "rows" ? `${queryResult.rowCount} baris` : `${queryResult.affectedRows} baris berubah`} · {queryResult.durationMs} ms</span>
          </div>
          {queryResult.kind === "rows" ? (
            <div className="database-results-scroll">
              {queryResult.rows?.length ? <table>
                <thead><tr>{queryResult.columns?.map((column) => <th key={column}>{column}</th>)}</tr></thead>
                <tbody>{queryResult.rows.map((row, rowIndex) => <tr key={rowIndex}>
                  {queryResult.columns?.map((column) => <td key={column}>{formatCell(row[column])}</td>)}
                </tr>)}</tbody>
              </table> : <p className="database-empty">Query berhasil. Tidak ada baris hasil.</p>}
            </div>
          ) : <p className="database-write-summary">Perubahan berhasil diterapkan.{queryResult.insertId ? ` ID baru: ${queryResult.insertId}.` : ""}</p>}
        </section>}
      </section> : activeTab === "tables" ? <section className="database-tables-section" aria-label="Daftar tabel database">
        <div className="database-tables-heading">
          <div><strong>Rincian struktur &amp; kapasitas tabel</strong><span>Estimasi jumlah baris MySQL dapat berubah sesuai engine tabel.</span></div>
          <label className="database-table-search"><Search size={15} /><input value={tableSearch} onChange={(event) => setTableSearch(event.target.value)} placeholder="Cari nama tabel..." /></label>
        </div>
        <div className="database-table-scroll">
          <table>
            <thead><tr><th>Nama tabel</th><th>Engine</th><th>Estimasi baris</th><th>Ukuran data</th><th>Ukuran indeks</th><th>Total</th><th>Aksi</th></tr></thead>
            <tbody>{visibleTables.map((table) => <tr key={table.table_name}>
              <td><span className="database-table-name"><Table2 size={14} />{table.table_name}</span></td>
              <td><span className="database-engine">{table.engine || "—"}</span></td>
              <td>{table.estimated_rows.toLocaleString("id-ID")}</td>
              <td>{formatBytes(table.data_bytes)}</td>
              <td>{formatBytes(table.index_bytes)}</td>
              <td><strong>{formatBytes(table.data_bytes + table.index_bytes)}</strong></td>
              <td><button className="database-table-query" type="button" onClick={() => queryTable(table.table_name)}><Play size={12} fill="currentColor" />Query tabel ini</button></td>
            </tr>)}
            {!visibleTables.length && <tr><td colSpan={7} className="database-empty">{loading ? "Memuat daftar tabel..." : "Tidak ada tabel yang cocok."}</td></tr>}</tbody>
          </table>
        </div>
        <p className="database-table-note"><HardDrive size={14} />Total: {overview?.totals.estimatedRows.toLocaleString("id-ID") ?? "—"} estimasi baris · ukuran dihitung dari metadata MySQL.</p>
      </section> : <section className="database-info-section" aria-label="Informasi detail database">
        <div className="database-metrics">
          <article className="database-metric">
            <span>Jenis database</span><strong>{overview?.database.engine || "MySQL-compatible"}</strong>
            <small>{overview ? (overview.database.sslConfigured ? "SSL aktif di konfigurasi aplikasi" : "SSL nonaktif di konfigurasi aplikasi") : "Status SSL aplikasi"}</small>
          </article>
          <article className="database-metric">
            <span>Versi database</span><strong>{overview?.database.version || (loading ? "Memuat..." : "—")}</strong>
            <small>{overview?.database.versionComment || "Versi server database"}</small>
          </article>
          <article className="database-metric">
            <span>Ukuran data &amp; indeks</span><strong>{overview ? formatBytes(overview.totals.totalBytes) : (loading ? "Memuat..." : "—")}</strong>
            <small>{overview?.storageLimitBytes
              ? `${storageOverLimit ? "Melebihi batas konfigurasi" : `Sisa sekitar ${formatBytes(storageRemainingBytes ?? 0)}`} · ${storageUsagePercent?.toFixed(1)}% terpakai`
              : "Estimasi tabel; kuota hosting tidak dilaporkan MySQL"}</small>
          </article>
          <article className="database-metric">
            <span>Host &amp; database</span><strong>{overview?.database.name || (loading ? "Memuat..." : "—")}</strong>
            <small>{overview ? `${overview.database.host}:${overview.database.port}` : "Host terkonfigurasi"}</small>
          </article>
          <article className="database-metric">
            <span>Hosting provider</span><strong>{overview?.database.hostingProvider || "Tidak diketahui"}</strong>
            <small>Server: {overview?.database.serverHostname || overview?.database.host || "—"}</small>
          </article>
          <article className="database-metric">
            <span>Batas koneksi MySQL</span><strong>{overview ? overview.database.maxConnections.toLocaleString("id-ID") : (loading ? "Memuat..." : "—")}</strong>
            <small>{overview ? `Pool aplikasi ${overview.database.appPoolLimitPerInstance} koneksi per instance` : "Batas global server"}</small>
          </article>
          <article className="database-metric">
            <span>Charset &amp; collation</span><strong>{overview?.database.charset || (loading ? "Memuat..." : "—")}</strong>
            <small>{overview?.database.collation || "Konfigurasi server database"}</small>
          </article>
          <article className="database-metric">
            <span>Zona waktu database</span><strong>{overview?.database.sessionTimeZone || (loading ? "Memuat..." : "—")}</strong>
            <small>Global: {overview?.database.globalTimeZone || "—"}</small>
          </article>
        </div>

        <section className="database-ping-panel" aria-label="Grafik ping database">
          <div className="database-ping-heading">
            <div>
              <h3>Kecepatan koneksi database</h3>
              <p>Waktu query ringan dari server aplikasi ke MySQL; diperbarui setiap 10 detik, menyimpan 30 sampel terakhir.</p>
            </div>
            <strong>{latestPing ? `${latestPing.latencyMs.toFixed(1)} ms` : "Mengukur..."}</strong>
          </div>
          <svg className="database-ping-chart" viewBox="0 0 640 170" role="img" aria-label="Grafik waktu respons query database">
            {[36, 87, 138].map((y, index) => (
              <g key={y}>
                <line x1="42" y1={y} x2="620" y2={y} />
                <text x="4" y={y + 4}>{Math.round(pingScaleMax * (1 - index / 2))} ms</text>
              </g>
            ))}
            {pingGraphPoints.length > 1 && <polyline points={pingGraphLine} />}
            {pingGraphPoints.map((point) => (
              <circle key={point.timestamp} cx={point.x} cy={point.y} r="3.5">
                <title>{`${point.latencyMs.toFixed(1)} ms · ${new Date(point.timestamp).toLocaleTimeString("id-ID")}`}</title>
              </circle>
            ))}
          </svg>
          <div className="database-ping-footer">
            <span>{latestPing ? `Sampel terbaru ${new Date(latestPing.timestamp).toLocaleTimeString("id-ID")}` : "Grafik akan terisi setelah pengukuran pertama."}</span>
            {pingError && <span role="alert">{pingError}</span>}
          </div>
        </section>

        <header className="database-info-heading">
          <div>
            <h3><Info size={16} />Informasi koneksi &amp; server</h3>
            <p>Data konfigurasi dan server yang dibaca dari environment aplikasi serta MySQL.</p>
          </div>
        </header>
        <div className="database-info-grid">
          <article><span>Driver konfigurasi</span><strong>{overview?.database.connectionDriver || "—"}</strong><small>DB_CONNECTION</small></article>
          <article><span>Host koneksi aplikasi</span><strong>{overview?.database.host || "—"}</strong><small>DB_HOST</small></article>
          <article><span>Port koneksi aplikasi</span><strong>{overview?.database.port || "—"}</strong><small>DB_PORT</small></article>
          <article><span>Nama database</span><strong>{overview?.database.name || "—"}</strong><small>Schema aktif pada koneksi ini</small></article>
          <article><span>Enkripsi koneksi SSL</span><strong>{overview ? (overview.database.sslConfigured ? "Aktif" : "Nonaktif") : "—"}</strong><small>DB_SSL</small></article>
          <article><span>Provider hosting</span><strong>{overview?.database.hostingProvider || "Belum dikonfigurasi"}</strong><small>Atur DB_HOSTING_PROVIDER dari panel hosting</small></article>
          <article><span>Nama server database</span><strong>{overview?.database.serverHostname || "—"}</strong><small>Nilai @@hostname dari MySQL</small></article>
          <article><span>Port server database</span><strong>{overview?.database.serverPort || "—"}</strong><small>Nilai @@port dari MySQL</small></article>
          <article><span>Produk &amp; versi</span><strong>{overview?.database.engine || "—"}</strong><small>{overview?.database.version || "Versi belum tersedia"}</small></article>
          <article><span>Info build server</span><strong>{overview?.database.versionComment || "—"}</strong><small>@@version_comment</small></article>
          <article><span>Charset dari environment</span><strong>{overview?.database.configuredCharset || "Tidak diatur"}</strong><small>DB_CHARSET</small></article>
          <article><span>Collation dari environment</span><strong>{overview?.database.configuredCollation || "Tidak diatur"}</strong><small>DB_COLLATION</small></article>
          <article><span>Charset server</span><strong>{overview?.database.charset || "—"}</strong><small>@@character_set_server</small></article>
          <article><span>Collation server</span><strong>{overview?.database.collation || "—"}</strong><small>@@collation_server</small></article>
          <article><span>Zona waktu sesi</span><strong>{overview?.database.sessionTimeZone || "—"}</strong><small>@@session.time_zone</small></article>
          <article><span>Zona waktu global</span><strong>{overview?.database.globalTimeZone || "—"}</strong><small>@@global.time_zone</small></article>
          <article><span>Batas koneksi global</span><strong>{overview?.database.maxConnections.toLocaleString("id-ID") || "—"}</strong><small>@@max_connections</small></article>
          <article><span>Batas koneksi per user</span><strong>{overview ? (overview.database.maxUserConnections === 0 ? "Tidak dibatasi" : overview.database.maxUserConnections.toLocaleString("id-ID")) : "—"}</strong><small>@@max_user_connections</small></article>
          <article><span>Batas paket query</span><strong>{overview?.database.maxAllowedPacket ? formatBytes(overview.database.maxAllowedPacket) : "—"}</strong><small>@@max_allowed_packet</small></article>
          <article><span>Pool aplikasi per instance</span><strong>{overview?.database.appPoolLimitPerInstance ?? "—"}</strong><small>Koneksi maksimal yang dibuat pool aplikasi</small></article>
          <article><span>Ukuran data tabel</span><strong>{overview ? formatBytes(overview.totals.dataBytes) : "—"}</strong><small>Estimasi dari information_schema</small></article>
          <article><span>Ukuran indeks tabel</span><strong>{overview ? formatBytes(overview.totals.indexBytes) : "—"}</strong><small>Estimasi dari information_schema</small></article>
          <article><span>Total estimasi tabel</span><strong>{overview ? formatBytes(overview.totals.totalBytes) : "—"}</strong><small>{overview?.totals.tableCount ?? 0} tabel · {overview?.totals.estimatedRows.toLocaleString("id-ID") ?? "0"} estimasi baris</small></article>
          <article><span>Kuota paket hosting</span><strong>{overview?.storageLimitBytes ? formatBytes(overview.storageLimitBytes) : "Tidak tersedia"}</strong><small>{overview?.storageLimitBytes ? "Dari DB_STORAGE_LIMIT_MB" : "MySQL tidak menyediakan kuota paket; set DB_STORAGE_LIMIT_MB jika diketahui"}</small></article>
          <article><span>Estimasi sisa kuota</span><strong>{storageRemainingBytes === null ? "Tidak diketahui" : formatBytes(storageRemainingBytes)}</strong><small>{storageOverLimit ? "Pemakaian terukur melebihi batas yang dikonfigurasi" : "Kuota paket dikurangi ukuran data dan indeks tabel"}</small></article>
        </div>
        <p className="database-info-security">Username dan password database tidak ditampilkan di browser untuk menjaga keamanan kredensial.</p>
      </section>}
      </> : <section className="database-otp-gate">
        <div className="database-otp-icon"><KeyRound size={23} /></div>
        <h3>Verifikasi OTP diperlukan</h3>
        <p>Kirim kode ke alamat keamanan yang sudah dikonfigurasi di environment server. Kode berlaku 5 menit dan akses database terbuka selama 15 menit.</p>
        {otpNotice && <p className="database-otp-notice" role="status">{otpNotice}</p>}
        {otpError && <p className="status status-error" role="alert">{otpError}</p>}
        <form className="database-otp-form" onSubmit={(event) => {
          event.preventDefault();
          void verifyOtp();
        }}>
          <label htmlFor="database-otp-code">Kode OTP 6 digit</label>
          <input
            id="database-otp-code"
            value={otpCode}
            onChange={(event) => setOtpCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            required
            aria-label="Kode OTP 6 digit"
          />
          <button type="submit" disabled={otpBusy || !otpSent || otpCode.length !== 6}>
            <KeyRound size={15} />{otpBusy ? "Memverifikasi..." : "Verifikasi OTP"}
          </button>
        </form>
        <button className="database-otp-send" type="button" onClick={() => void sendOtp()} disabled={otpBusy}>
          <Mail size={15} />{otpBusy ? "Memproses..." : otpSent ? "Kirim ulang OTP" : "Kirim OTP ke email terdaftar"}
        </button>
      </section>}
    </section>
  </div>;
}
