import { createHash } from "node:crypto";
import type { RowDataPacket } from "mysql2/promise";
import { requireAdminDatabaseAccess } from "@/lib/admin-database-access";
import { DB_POOL_CONNECTION_LIMIT, execute, queryRows, runAdminSql } from "@/lib/db";
import { json, readJsonLimited } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const READ_COMMANDS = new Set(["SELECT", "SHOW", "DESCRIBE", "DESC", "EXPLAIN"]);
const WRITE_COMMANDS = new Set(["INSERT", "UPDATE"]);
const DDL_COMMANDS = new Set(["CREATE", "ALTER"]);
const BLOCKED_COMMANDS = new Set(["DELETE", "DROP", "TRUNCATE", "GRANT", "REVOKE"]);
const MAX_QUERY_LENGTH = 10_000;
const MAX_RESULT_ROWS = 200;

type TableRow = RowDataPacket & {
  table_name: string;
  engine: string | null;
  estimated_rows: number | string | null;
  data_bytes: number | string | null;
  index_bytes: number | string | null;
};

type DatabaseInfoRow = RowDataPacket & {
  database_name: string;
  server_version: string;
  version_comment: string;
  server_port: number | string;
  server_hostname: string;
  server_charset: string;
  server_collation: string;
  global_time_zone: string;
  session_time_zone: string;
  max_connections: number | string;
  max_user_connections: number | string;
  max_allowed_packet: number | string;
};

function inspectSql(sql: string) {
  let quote: "'" | '"' | "`" | null = null;
  let code = "";
  let keywordCode = "";

  for (let index = 0; index < sql.length; index += 1) {
    const character = sql[index];
    const next = sql[index + 1];

    if (quote) {
      if (quote !== "`" && character === "\\") {
        index += 1;
        continue;
      }
      if (character === quote) {
        if (next === quote) {
          if (quote === "`") code += character;
          index += 1;
          continue;
        }
        quote = null;
        code += " ";
        keywordCode += " ";
        continue;
      }
      if (quote === "`") code += character;
      continue;
    }

    if ((character === "-" && next === "-") || character === "#" || (character === "/" && next === "*")) {
      return { error: "Komentar SQL tidak didukung di editor ini." };
    }
    if (character === ";") {
      if (sql.slice(index + 1).trim()) return { error: "Jalankan satu perintah SQL setiap kali." };
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      code += " ";
      keywordCode += " ";
      continue;
    }
    if (character === "`") {
      quote = "`";
      code += " ";
      keywordCode += " ";
      continue;
    }
    code += character;
    keywordCode += character;
  }

  if (quote) return { error: "String atau nama kolom SQL belum ditutup." };

  const normalized = code.trim();
  const command = normalized.match(/^([a-z]+)/i)?.[1]?.toUpperCase();
  if (command && BLOCKED_COMMANDS.has(command)) {
    return { error: `${command} tidak diizinkan di SQL editor.` };
  }
  if (!command || (!READ_COMMANDS.has(command) && !WRITE_COMMANDS.has(command) && !DDL_COMMANDS.has(command))) {
    return { error: "Perintah yang diizinkan: SELECT, SHOW, DESCRIBE, EXPLAIN, INSERT, UPDATE, CREATE TABLE, dan ALTER TABLE ADD." };
  }
  if (command === "CREATE") {
    const createTable = normalized.match(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z0-9_$-]+)(?:\s*\.\s*([a-z0-9_$-]+))?\s*(.*)$/i);
    if (!createTable) {
      return { error: "Hanya CREATE TABLE dengan definisi kolom eksplisit yang diizinkan." };
    }
    if (createTable[2] && createTable[1].toLowerCase() !== (process.env.DB_DATABASE ?? "").toLowerCase()) {
      return { error: "Tabel hanya boleh dibuat di database aplikasi yang sedang terhubung." };
    }
    if (!createTable[3].startsWith("(")) {
      return { error: "CREATE TABLE harus berisi definisi kolom eksplisit; nama database tidak perlu ditulis." };
    }
    if (/\b(?:SELECT|LIKE)\b/i.test(createTable[3])) {
      return { error: "CREATE TABLE ... SELECT dan CREATE TABLE ... LIKE tidak diizinkan." };
    }
    if (/\b(?:DATA\s+DIRECTORY|INDEX\s+DIRECTORY|TABLESPACE|CONNECTION)\b|\bENGINE\s*=\s*FEDERATED\b/i.test(createTable[3])) {
      return { error: "CREATE TABLE tidak boleh mengakses file, tablespace, atau storage eksternal." };
    }
  }
  if (command === "ALTER") {
    const alterTable = normalized.match(/^ALTER\s+TABLE\s+`?([a-z0-9_$-]+)`?(?:\s*\.\s*`?([a-z0-9_$-]+)`?)?\s+([\s\S]+)$/i);
    if (!alterTable || !/^ADD\s+(?:COLUMN|INDEX|KEY|CONSTRAINT)\b|^ADD\s+PRIMARY\s+KEY\b|^ADD\s+UNIQUE\s+(?:INDEX|KEY)\b/i.test(alterTable[3])) {
      return { error: "ALTER hanya mendukung satu operasi ALTER TABLE ADD COLUMN/INDEX/KEY/CONSTRAINT." };
    }
    if (alterTable[2] && alterTable[1].toLowerCase() !== (process.env.DB_DATABASE ?? "").toLowerCase()) {
      return { error: "Tabel hanya boleh diubah di database aplikasi yang sedang terhubung." };
    }
    if (/\b(?:DROP|MODIFY|CHANGE|RENAME|CONVERT|DISABLE|ENABLE)\b|,\s*ADD\b/i.test(alterTable[3])) {
      return { error: "ALTER hanya mendukung satu operasi ADD yang tidak menghapus atau mengubah kolom yang ada." };
    }
  }
  if (/\b(?:PASSWORD|OUTFILE|DUMPFILE|LOAD_FILE|SLEEP|BENCHMARK|GET_LOCK|RELEASE_LOCK|FOR\s+UPDATE|LOCK\s+IN\s+SHARE\s+MODE)\b/i.test(normalized)) {
    return { error: "Query tersebut menyentuh kolom sensitif atau fungsi yang tidak diizinkan." };
  }
  if (command === "EXPLAIN" && /\bANALYZE\b/i.test(normalized)) {
    return { error: "EXPLAIN ANALYZE tidak diizinkan karena menjalankan query yang dianalisis." };
  }
  if (/\b(?:SHOW\s+DATABASES|INFORMATION_SCHEMA|PERFORMANCE_SCHEMA|MYSQL|SYS)\b/i.test(normalized)) {
    return { error: "Query hanya boleh mengakses database aplikasi yang sedang terhubung." };
  }
  const schemaReferences = normalized.matchAll(/\b(?:FROM|JOIN|UPDATE|INTO|REFERENCES|ALTER\s+TABLE)\s+`?([a-z0-9_$-]+)`?\s*\.\s*`?[a-z0-9_$-]+`?/gi);
  for (const reference of schemaReferences) {
    if (reference[1].toLowerCase() !== (process.env.DB_DATABASE ?? "").toLowerCase()) {
      return { error: "Query hanya boleh mengakses database aplikasi yang sedang terhubung." };
    }
  }
  const describedTable = normalized.match(/^\s*(?:DESC(?:RIBE)?\s+|SHOW\s+(?:CREATE\s+TABLE|COLUMNS|INDEX|INDEXES|KEYS)\s+(?:FROM\s+)?)([a-z0-9_$-]+)`?\s*\./i);
  if (describedTable?.[1] && describedTable[1].toLowerCase() !== (process.env.DB_DATABASE ?? "").toLowerCase()) {
    return { error: "Query hanya boleh mengakses database aplikasi yang sedang terhubung." };
  }
  if (command === "SHOW" && /\bSHOW\s+(?:FULL\s+)?TABLES\s+(?:FROM|IN)\s+`?([a-z0-9_$-]+)`?/i.test(normalized)) {
    const schema = normalized.match(/\bSHOW\s+(?:FULL\s+)?TABLES\s+(?:FROM|IN)\s+`?([a-z0-9_$-]+)`?/i)?.[1];
    if (schema?.toLowerCase() !== (process.env.DB_DATABASE ?? "").toLowerCase()) {
      return { error: "Query hanya boleh mengakses database aplikasi yang sedang terhubung." };
    }
  }
  if (command === "INSERT" && /\bSELECT\b/i.test(normalized)) {
    return { error: "INSERT ... SELECT tidak diizinkan. Gunakan INSERT ... VALUES." };
  }
  if (command === "UPDATE" && !hasTopLevelWhere(keywordCode)) {
    return { error: `${command} wajib memiliki klausa WHERE.` };
  }
  if (command === "SELECT") {
    const limit = normalized.match(/\bLIMIT\s+(?:(\d+)\s*,\s*)?(\d+)(?:\s+OFFSET\s+\d+)?\s*$/i);
    if (!limit) return { error: "SELECT wajib memakai LIMIT di akhir query." };
    const rowCount = Number(limit[2]);
    if (!Number.isSafeInteger(rowCount) || rowCount < 1 || rowCount > MAX_RESULT_ROWS) {
      return { error: `LIMIT harus antara 1 dan ${MAX_RESULT_ROWS} baris.` };
    }
  }

  return { command };
}

function hasTopLevelWhere(sql: string) {
  let depth = 0;
  for (let index = 0; index < sql.length; index += 1) {
    const character = sql[index];
    if (character === "(") {
      depth += 1;
      continue;
    }
    if (character === ")") {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth !== 0 || sql.slice(index, index + 5).toUpperCase() !== "WHERE") continue;
    const before = sql[index - 1];
    const after = sql[index + 5];
    if ((!before || !/[a-z0-9_$]/i.test(before)) && (!after || !/[a-z0-9_$]/i.test(after))) {
      return true;
    }
  }
  return false;
}

function sanitizeCell(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (Buffer.isBuffer(value)) return `[data biner, ${value.byteLength} byte]`;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" && value.length > 2_000) {
    return `${value.slice(0, 2_000)}… [dipotong]`;
  }
  return value;
}

function sanitizeRows(rows: RowDataPacket[]) {
  return rows.slice(0, MAX_RESULT_ROWS).map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => [
        key,
        /password/i.test(key) ? "[disembunyikan]" : sanitizeCell(value),
      ]),
    ),
  );
}

export async function GET(request: Request) {
  try {
    const guard = await requireAdminDatabaseAccess(request);
    if (guard.response) return guard.response;

    const [databaseRows, tables] = await Promise.all([
      queryRows<DatabaseInfoRow[]>(
        "SELECT DATABASE() AS database_name, VERSION() AS server_version, @@version_comment AS version_comment, @@port AS server_port, @@hostname AS server_hostname, @@character_set_server AS server_charset, @@collation_server AS server_collation, @@global.time_zone AS global_time_zone, @@session.time_zone AS session_time_zone, @@max_connections AS max_connections, @@max_user_connections AS max_user_connections, @@max_allowed_packet AS max_allowed_packet",
      ),
      queryRows<TableRow[]>(
        "SELECT TABLE_NAME AS table_name, ENGINE AS engine, TABLE_ROWS AS estimated_rows, DATA_LENGTH AS data_bytes, INDEX_LENGTH AS index_bytes FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME",
      ),
    ]);

    const normalizedTables = tables.map((table) => ({
      ...table,
      estimated_rows: Number(table.estimated_rows ?? 0),
      data_bytes: Number(table.data_bytes ?? 0),
      index_bytes: Number(table.index_bytes ?? 0),
    }));
    const totalDataBytes = normalizedTables.reduce((total, table) => total + table.data_bytes, 0);
    const totalIndexBytes = normalizedTables.reduce((total, table) => total + table.index_bytes, 0);

    const version = databaseRows[0]?.server_version ?? "";
    const versionComment = databaseRows[0]?.version_comment ?? "";
    const storageLimitMb = Number(process.env.DB_STORAGE_LIMIT_MB);
    const storageLimitBytes = Number.isFinite(storageLimitMb) && storageLimitMb > 0 &&
      Number.isSafeInteger(Math.round(storageLimitMb * 1024 * 1024))
      ? Math.round(storageLimitMb * 1024 * 1024)
      : null;

    return json({
      database: {
        name: databaseRows[0]?.database_name ?? "",
        version,
        versionComment,
        engine: /mariadb/i.test(`${version} ${versionComment}`)
          ? "MariaDB"
          : /mysql/i.test(versionComment)
            ? versionComment
            : "MySQL-compatible",
        connectionDriver: process.env.DB_CONNECTION?.trim() || "mysql",
        host: process.env.DB_HOST ?? "",
        port: Number(process.env.DB_PORT || 3306),
        serverPort: Number(databaseRows[0]?.server_port ?? 0),
        serverHostname: databaseRows[0]?.server_hostname ?? "",
        hostingProvider: process.env.DB_HOSTING_PROVIDER?.trim().slice(0, 100) || null,
        sslConfigured: process.env.DB_SSL === "true",
        configuredCharset: process.env.DB_CHARSET?.trim() || "",
        configuredCollation: process.env.DB_COLLATION?.trim() || "",
        charset: databaseRows[0]?.server_charset ?? "",
        collation: databaseRows[0]?.server_collation ?? "",
        globalTimeZone: databaseRows[0]?.global_time_zone ?? "",
        sessionTimeZone: databaseRows[0]?.session_time_zone ?? "",
        maxConnections: Number(databaseRows[0]?.max_connections ?? 0),
        maxUserConnections: Number(databaseRows[0]?.max_user_connections ?? 0),
        maxAllowedPacket: Number(databaseRows[0]?.max_allowed_packet ?? 0),
        appPoolLimitPerInstance: DB_POOL_CONNECTION_LIMIT,
      },
      tables: normalizedTables,
      storageLimitBytes,
      totals: {
        tableCount: normalizedTables.length,
        estimatedRows: normalizedTables.reduce((total, table) => total + table.estimated_rows, 0),
        dataBytes: totalDataBytes,
        indexBytes: totalIndexBytes,
        totalBytes: totalDataBytes + totalIndexBytes,
      },
    }, 200, { "Cache-Control": "no-store" });
  } catch (error) {
    console.error("Admin database overview error:", error);
    return json({ error: "Informasi database gagal dimuat." }, 500, { "Cache-Control": "no-store" });
  }
}

export async function POST(request: Request) {
  try {
    const guard = await requireAdminDatabaseAccess(request);
    if (guard.response) return guard.response;

    let body: Record<string, unknown> | null;
    try {
      body = await readJsonLimited(request, 12_000);
    } catch {
      return json({ error: "Ukuran query maksimal 12 KB." }, 413);
    }
    const sql = typeof body?.sql === "string" ? body.sql.trim() : "";
    if (!sql || sql.length > MAX_QUERY_LENGTH) {
      return json({ error: `Query wajib diisi dan maksimal ${MAX_QUERY_LENGTH} karakter.` }, 422);
    }

    const inspection = inspectSql(sql);
    if (inspection.error) return json({ error: inspection.error }, 422);
    const command = inspection.command!;
    const isWrite = WRITE_COMMANDS.has(command) || DDL_COMMANDS.has(command);
    if (isWrite && body?.confirmWrite !== true) {
      return json({ error: "Konfirmasi diperlukan untuk menjalankan query yang mengubah data." }, 422);
    }

    const startedAt = performance.now();
    const result = await runAdminSql(sql);
    const durationMs = Math.round(performance.now() - startedAt);

    if (READ_COMMANDS.has(command)) {
      const rows = sanitizeRows(result.rows);
      return json({
        kind: "rows",
        command,
        columns: result.columns,
        rows,
        rowCount: rows.length,
        durationMs,
      }, 200, { "Cache-Control": "no-store" });
    }

    let auditWarning: string | null = null;
    try {
      await execute(
        "INSERT INTO admin_audit_logs (actor_user_id, action, entity_type, entity_id, details) VALUES (?, ?, 'database', NULL, ?)",
        [guard.user.id, `database.${command.toLowerCase()}`, JSON.stringify({
          command,
          query_sha256: createHash("sha256").update(sql).digest("hex"),
          affected_rows: result.affectedRows,
        })],
      );
    } catch (error) {
      console.error("Admin database query audit log failed:", error);
      auditWarning = "Data sudah berubah, tetapi log audit gagal disimpan.";
    }

    return json({
      kind: "write",
      command,
      affectedRows: result.affectedRows,
      insertId: result.insertId,
      durationMs,
      auditWarning,
    }, 200, { "Cache-Control": "no-store" });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof error.code === "string" &&
      error.code.startsWith("ER_") &&
      "message" in error &&
      typeof error.message === "string"
    ) {
      return json({ error: error.message }, 422, { "Cache-Control": "no-store" });
    }
    console.error("Admin database query error:", error);
    return json({ error: "Query gagal dijalankan." }, 500, { "Cache-Control": "no-store" });
  }
}
