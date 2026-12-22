/**
 * Privacy-safe support diagnostics, bounded recent errors and structured log
 * formatting (ADR 0018, `docs/planning/contracts.md` §6.6, `docs/testing.md`
 * §6.6).
 *
 * This module is pure: it imports neither Tauri nor the DOM and performs no
 * network request. `src/services/support.ts` collects the local host/sidecar
 * inputs, this module builds the schema-version-1 summary with its whitelist and
 * redaction rules, and `src/services/logging.ts` forwards structured frontend
 * events to the Tauri log file.
 */

/** Schema version of the local-only diagnostics summary JSON. */
export const DIAGNOSTICS_SCHEMA_VERSION = 1;

/** Suggested filename for a manually saved diagnostics JSON file. */
export const DIAGNOSTICS_FILENAME = "zuro-diagnostics.json";

/** Maximum number of entries kept in the in-memory recent-error buffer. */
export const RECENT_ERROR_LIMIT = 20;

/** Maximum length of a recent-error or log message after truncation. */
export const RECENT_ERROR_MESSAGE_LIMIT = 500;

/** Maximum length of any structured log message after truncation. */
export const LOG_MESSAGE_LIMIT = 500;

/** Component labels accepted by the recent-error buffer and summary. */
export type RecentErrorSource = "frontend" | "host" | "sidecar";

/** Severity labels accepted by the recent-error buffer and summary. */
export type RecentErrorLevel = "warn" | "error";

/** One entry in the bounded recent-error buffer and diagnostics summary. */
export interface RecentError {
  /** ISO-8601 UTC timestamp. */
  timestamp: string;
  /** Component that produced the error. */
  source: RecentErrorSource;
  /** Severity level. */
  level: RecentErrorLevel;
  /** Scrubbed, truncated user-safe message. */
  message: string;
}

/** Input accepted when recording a recent frontend error. */
export interface RecentErrorInput {
  /** Message text; scrubbed and truncated before storage. */
  message: string;
  /** Severity; defaults to `error`. */
  level?: RecentErrorLevel;
  /** Source; defaults to `frontend`. */
  source?: RecentErrorSource;
  /** ISO-8601 timestamp; defaults to the buffer clock. */
  timestamp?: string;
}

/** Observable bounded buffer of recent frontend errors (newest first). */
export interface RecentErrorBuffer {
  /** Records one entry, drops the oldest past the cap and notifies subscribers. */
  add(input: RecentErrorInput): RecentError;
  /** Returns the current newest-first snapshot (stable reference until a change). */
  list(): RecentError[];
  /** Removes every entry and notifies subscribers. */
  clear(): void;
  /** Registers a change listener; returns its unsubscribe function. */
  subscribe(listener: () => void): () => void;
}

/** Host `support_info` response shape (contracts §6.6.1). */
export interface SupportInfo {
  /** App version reported by the host. */
  app_version: string;
  /** OS name, or `null` when unresolved. */
  os: string | null;
  /** OS version, or `null` when unresolved. */
  os_version: string | null;
  /** CPU architecture, or `null` when unresolved. */
  arch: string | null;
  /** Runtime description, or `null` when unresolved. */
  runtime: string | null;
  /** App log directory, or `null` when unresolved. */
  log_dir: string | null;
  /** Existing log file base names, newest first. */
  log_files: string[];
}

/** Runtime metadata included in the diagnostics summary. */
export interface RuntimeInfo {
  /** `desktop` inside Tauri, `browser` in the browser fallback. */
  kind: "desktop" | "browser";
  /** Human label (`Desktop (Tauri)` or `Browser`). */
  label: string;
  /** Webview user agent. */
  user_agent: string;
  /** Declared Ketcher version from `package.json`. */
  ketcher: string;
  /** Declared React version from `package.json`. */
  react: string;
}

/** Whitelisted `GET /v2/info` fields in the diagnostics summary. */
export interface SidecarInfo {
  /** Linked Indigo version, or `null` when unknown. */
  indigo_version: string | null;
  /** Loopback API base built from the bound port. */
  api_path: string | null;
  /** Synthetic recognition capability list. */
  imago_versions: string[];
}

/** Whitelisted `GET /v2/health` fields in the diagnostics summary. */
export interface SidecarHealth {
  /** Health status. */
  status: string | null;
  /** Sidecar version. */
  version: string | null;
  /** Sidecar process id. */
  pid: number | null;
  /** Bound loopback port. */
  port: number | null;
  /** Uptime in seconds. */
  uptime_seconds: number | null;
  /** Linked Indigo version. */
  indigo_version: string | null;
  /** ONNX Runtime API generation label. */
  onnxruntime_version: string | null;
  /** Model ids whose required artifacts exist. */
  models: string[];
}

/** Whitelisted `download` status in the diagnostics summary. */
export interface ModelDownloadSummary {
  /** Download state machine label. */
  state: string | null;
  /** Cumulative downloaded bytes. */
  downloaded_bytes: number | null;
  /** Total bytes for the run. */
  total_bytes: number | null;
  /** Catalog-relative current file, or `null`. */
  current_file: string | null;
  /** Scrubbed download error, or `null`. */
  error: string | null;
}

/** Whitelisted per-model status entry in the diagnostics summary. */
export interface DiagnosticsModelEntry {
  /** Manifest key. */
  key: string | null;
  /** Provenance id. */
  id: string | null;
  /** Upstream version string. */
  version: string | null;
  /** Whether every artifact exists. */
  installed: boolean | null;
  /** Missing catalog-relative artifact paths. */
  missing: string[];
}

/** Whitelisted `GET /v2/models` status in the diagnostics summary. */
export interface ModelsSummary {
  /** Whether the manifest parses and every artifact exists. */
  ready: boolean | null;
  /** Whether a manifest exists and parses. */
  manifest_present: boolean | null;
  /** Active catalog version. */
  catalog_version: number | null;
  /** Installed catalog version, or `null`. */
  installed_catalog_version: number | null;
  /** Whether the installed catalog is older than the active one. */
  update_available: boolean | null;
  /** Bytes present on disk. */
  installed_bytes: number | null;
  /** Declared catalog bytes. */
  total_bytes: number | null;
  /** Download progress summary. */
  download: ModelDownloadSummary;
  /** Per-model whitelisted rows. */
  models: DiagnosticsModelEntry[];
}

/** Local-only diagnostics summary JSON, schema version 1. */
export interface DiagnosticsSummary {
  /** Schema version: always `1`. */
  schema_version: typeof DIAGNOSTICS_SCHEMA_VERSION;
  /** ISO-8601 UTC generation timestamp. */
  generated_at: string;
  /** Product identity and version. */
  app: { name: "Zuro"; version: string };
  /** OS metadata, or `null` when support info is unavailable. */
  os: { platform: string | null; version: string | null; arch: string | null } | null;
  /** Runtime metadata. */
  runtime: RuntimeInfo;
  /** Sidecar port and whitelisted endpoint bodies; fields are `null` when unavailable. */
  sidecar: { port: number | null; info: SidecarInfo | null; health: SidecarHealth | null };
  /** Whitelisted model status, or `null` when unavailable. */
  models: ModelsSummary | null;
  /** Log directory and base file names only; never log contents. */
  log: { dir: string | null; files: string[] };
  /** Bounded recent errors, newest first, scrubbed and capped at 20. */
  recent_errors: RecentError[];
}

/** Inputs consumed by {@link buildDiagnosticsSummary}. */
export interface DiagnosticsInput {
  /** Host `support_info` body, or `null` when the command was unavailable. */
  supportInfo: SupportInfo | null;
  /** `package.json.version`, used when support info does not report a version. */
  appVersion: string;
  /** Runtime metadata computed by the support adapter. */
  runtime: RuntimeInfo;
  /** Sidecar port, or `null` before discovery. */
  sidecarPort: number | null;
  /** Raw `GET /v2/info` body or `null`. */
  sidecarInfo: unknown | null;
  /** Raw `GET /v2/health` body or `null`. */
  sidecarHealth: unknown | null;
  /** Raw `GET /v2/models` body or `null`. */
  models: unknown | null;
  /** Recent-error buffer entries. */
  recentErrors?: readonly RecentError[];
  /** Injectable clock for deterministic `generated_at` in tests. */
  now?: () => Date | string;
}

/**
 * User-facing copy for the About support view (ADR 0018). Kept here so the
 * privacy wording is pinned by Vitest together with the summary contract.
 */
export const SUPPORT_COPY = {
  lead: "Local support diagnostics. Nothing is uploaded automatically; copy or save the summary and attach it manually.",
  privacy:
    "Attach the summary and log files manually after reviewing them. It never includes secrets, images, documents, document content or raw log contents.",
  logNote:
    "Logs stay on this machine in the app log folder (zuro.log, up to 5 files of 2 MB each). Attach log files manually after reviewing them.",
  modelsNote:
    "Manage or repair recognition models in the Models dialog from the Models entry in the toolbar.",
} as const;

const SENSITIVE_KEY =
  /secret|token|password|passwd|credential|authorization|cookie|api[-_]?key|session/i;

/**
 * Whether a field name must be redacted before diagnostics serialization.
 * Matches the contract regex `(?i)(secret|token|password|passwd|credential|authorization|cookie|api[-_]?key|session)`.
 */
export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key);
}

/** Returns whether a whitespace token looks like a raw SMILES structure. */
function looksLikeStructureToken(token: string): boolean {
  if (token.length < 3 || token.length > 1000) return false;
  if (token.includes("[redacted]")) return false;
  if (!/^[A-Za-z0-9@+\-()[\]=#$:%]+$/.test(token)) return false;

  if (/^[A-Za-z]+$/.test(token)) {
    return /^[CNOSPFI]{3,}$/.test(token);
  }

  const hasSignal = /[+0-9=#@[\]()%:$]/.test(token);
  if (!hasSignal) return false;
  const upperCount = (token.match(/[A-Z]/g) ?? []).length;
  if (upperCount >= 2) return true;
  if (upperCount >= 1 && /[+0-9=#@[\]%:$]/.test(token)) return true;

  const stripped = token.replace(/[^A-Za-z]/g, "");
  return /^[cnosp]+$/.test(stripped) && /[0-9]/.test(token);
}

/** Returns whether a whole string looks like raw document content. */
function looksLikeWholeStructure(value: string): boolean {
  const trimmed = value.trim();
  if (/^\{[\s\S]*"root"\s*:/.test(trimmed)) return true;
  if ((/(?:V2000|V3000)/.test(value) && /M\s+END/.test(value)) || value.includes("$$$$")) {
    return true;
  }
  return /^InChI=/i.test(trimmed);
}

/**
 * Scrubs sensitive values and raw structures from text and optionally truncates
 * it. Sensitive key/value assignments become `key=[redacted]`, data URLs, image
 * payloads, InChIs and structure-looking tokens are replaced with `[redacted]`,
 * and whole `.ket`/Molfile/SDF documents are replaced entirely.
 *
 * @param value - text to scrub.
 * @param limit - maximum length after scrubbing; omitted means no truncation.
 * @returns the scrubbed text with line breaks collapsed to spaces.
 */
export function scrubText(value: string, limit = Number.POSITIVE_INFINITY): string {
  const raw = typeof value === "string" ? value : String(value);
  if (looksLikeWholeStructure(raw)) return truncate("[redacted]", limit);

  let text = raw
    .replace(/data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi, "[redacted]")
    .replace(/data:image\/[a-z0-9.+-]+[^\s"'<>]*/gi, "[redacted]")
    .replace(/\{\s*"root"\s*:[\s\S]*\}/g, "[redacted]")
    .replace(/InChI=[^\s"']+/gi, "[redacted]")
    .replace(/\b(authorization\s*[:=]\s*)(?:bearer\s+)?[^\s,;]+/gi, "$1[redacted]")
    .replace(/\b(bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[redacted]")
    .replace(
      /\b(secret|token|password|passwd|credential|api[-_]?key|cookie|session)\s*([:=])\s*[^\s,;]+/gi,
      "$1$2[redacted]",
    );

  text = text.replace(/\S+/g, (token) => (looksLikeStructureToken(token) ? "[redacted]" : token));
  text = text.replace(/[\r\n]+/g, " ");
  return truncate(text, limit);
}

function truncate(value: string, limit: number): string {
  return value.length > limit ? value.slice(0, limit) : value;
}

/**
 * Scrubs and truncates a log or recent-error message to the documented 500
 * characters.
 */
export function scrubLogMessage(value: string): string {
  return scrubText(value, LOG_MESSAGE_LIMIT);
}

function redactValue(value: unknown): unknown {
  if (typeof value === "string") return scrubText(value);
  if (Array.isArray(value)) return value.map(redactValue);
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      out[key] = isSensitiveKey(key) ? "[redacted]" : redactValue(nested);
    }
    return out;
  }
  return value;
}

/**
 * Recursively replaces sensitive object keys with `"[redacted]"` and scrubs
 * string values that look like images, raw structures or secret assignments.
 * Used before diagnostics JSON serialization.
 */
export function redactSensitiveData<T>(value: T): T {
  return redactValue(value) as T;
}

/**
 * Normalizes recent-error entries: validates source/level, scrubs and truncates
 * messages, orders newest first and caps at `limit` entries.
 */
export function normalizeRecentErrors(
  entries: readonly RecentError[],
  limit = RECENT_ERROR_LIMIT,
): RecentError[] {
  const normalized = entries.map((entry, index) => {
    const source: RecentErrorSource =
      entry.source === "host" || entry.source === "sidecar" ? entry.source : "frontend";
    const level: RecentErrorLevel = entry.level === "warn" ? "warn" : "error";
    const timestamp =
      typeof entry.timestamp === "string" && entry.timestamp.length > 0
        ? entry.timestamp
        : new Date(0).toISOString();
    return {
      entry: {
        timestamp,
        source,
        level,
        message: scrubText(entry.message ?? "", RECENT_ERROR_MESSAGE_LIMIT),
      },
      index,
      time: Date.parse(timestamp),
    };
  });

  normalized.sort((left, right) => {
    const leftTime = Number.isFinite(left.time) ? left.time : Number.NEGATIVE_INFINITY;
    const rightTime = Number.isFinite(right.time) ? right.time : Number.NEGATIVE_INFINITY;
    if (leftTime === rightTime) return left.index - right.index;
    return rightTime - leftTime;
  });

  return normalized.slice(0, limit).map((item) => item.entry);
}

/**
 * Creates an observable bounded recent-error buffer. The default clock is
 * `Date`; tests inject a deterministic clock. Entries are newest first and
 * messages are scrubbed and capped at 500 characters.
 */
export function createRecentErrorBuffer(
  options: { limit?: number; now?: () => Date } = {},
): RecentErrorBuffer {
  const limit = options.limit ?? RECENT_ERROR_LIMIT;
  const now = options.now ?? (() => new Date());
  let entries: RecentError[] = [];
  let snapshot: RecentError[] = [];
  const listeners = new Set<() => void>();

  function notify(): void {
    for (const listener of listeners) listener();
  }

  function update(next: RecentError[]): void {
    entries = next;
    snapshot = entries.map((entry) => ({ ...entry }));
    notify();
  }

  return {
    add(input: RecentErrorInput): RecentError {
      const source: RecentErrorSource =
        input.source === "host" || input.source === "sidecar" ? input.source : "frontend";
      const level: RecentErrorLevel = input.level === "warn" ? "warn" : "error";
      const timestamp =
        typeof input.timestamp === "string" && input.timestamp.length > 0
          ? input.timestamp
          : now().toISOString();
      const entry: RecentError = {
        timestamp,
        source,
        level,
        message: scrubText(input.message ?? "", RECENT_ERROR_MESSAGE_LIMIT),
      };
      update([entry, ...entries].slice(0, limit));
      return { ...entry };
    },
    list(): RecentError[] {
      return snapshot;
    },
    clear(): void {
      update([]);
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Module-level recent-error buffer shown in About and exported in diagnostics. */
export const recentErrorBuffer: RecentErrorBuffer = createRecentErrorBuffer();

/**
 * Records one frontend error in the module-level recent-error buffer and returns
 * the stored entry.
 */
export function recordRecentError(input: RecentErrorInput): RecentError {
  return recentErrorBuffer.add(input);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringOrNull(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0) return null;
  return scrubText(value);
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function booleanOrNull(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => scrubText(entry));
}

function baseName(value: string): string {
  const parts = value.trim().split(/[\\/]/);
  return parts[parts.length - 1] ?? "";
}

function filterSidecarInfo(raw: unknown): SidecarInfo | null {
  const record = asRecord(raw);
  if (record === null) return null;
  return {
    indigo_version: stringOrNull(record.indigo_version),
    api_path: stringOrNull(record.api_path),
    imago_versions: stringArray(record.imago_versions),
  };
}

function filterSidecarHealth(raw: unknown): SidecarHealth | null {
  const record = asRecord(raw);
  if (record === null) return null;
  return {
    status: stringOrNull(record.status),
    version: stringOrNull(record.version),
    pid: numberOrNull(record.pid),
    port: numberOrNull(record.port),
    uptime_seconds: numberOrNull(record.uptime_seconds),
    indigo_version: stringOrNull(record.indigo_version),
    onnxruntime_version: stringOrNull(record.onnxruntime_version),
    models: stringArray(record.models),
  };
}

function filterModels(raw: unknown): ModelsSummary | null {
  const record = asRecord(raw);
  if (record === null) return null;
  const download = asRecord(record.download) ?? {};
  const models = Array.isArray(record.models) ? record.models : [];
  return {
    ready: booleanOrNull(record.ready),
    manifest_present: booleanOrNull(record.manifest_present),
    catalog_version: numberOrNull(record.catalog_version),
    installed_catalog_version: numberOrNull(record.installed_catalog_version),
    update_available: booleanOrNull(record.update_available),
    installed_bytes: numberOrNull(record.installed_bytes),
    total_bytes: numberOrNull(record.total_bytes),
    download: {
      state: stringOrNull(download.state),
      downloaded_bytes: numberOrNull(download.downloaded_bytes),
      total_bytes: numberOrNull(download.total_bytes),
      current_file: stringOrNull(download.current_file),
      error: stringOrNull(download.error),
    },
    models: models.map((entry) => {
      const item = asRecord(entry) ?? {};
      return {
        key: stringOrNull(item.key),
        id: stringOrNull(item.id),
        version: stringOrNull(item.version),
        installed: booleanOrNull(item.installed),
        missing: stringArray(item.missing),
      };
    }),
  };
}

function portFromApiPath(apiPath: string | null): number | null {
  if (apiPath === null) return null;
  try {
    const parsed = new URL(apiPath);
    if (parsed.port === "") return null;
    const port = Number(parsed.port);
    return Number.isFinite(port) ? port : null;
  } catch {
    return null;
  }
}

function generatedAt(now?: () => Date | string): string {
  const value = now ? now() : new Date();
  return value instanceof Date ? value.toISOString() : value;
}

/**
 * Builds the local-only schema-version-1 diagnostics summary from host, sidecar,
 * runtime and recent-error inputs. Only the whitelisted fields documented in
 * `docs/planning/contracts.md` §6.6.2 are copied; unavailable values become
 * `null` (or `[]` for lists), and log files are reduced to base names.
 */
export function buildDiagnosticsSummary(input: DiagnosticsInput): DiagnosticsSummary {
  const info = filterSidecarInfo(input.sidecarInfo);
  const health = filterSidecarHealth(input.sidecarHealth);
  const port =
    numberOrNull(input.sidecarPort) ?? health?.port ?? portFromApiPath(info?.api_path ?? null);
  const supportInfo = input.supportInfo;
  const appVersion = stringOrNull(supportInfo?.app_version) ?? input.appVersion;
  const os =
    supportInfo === null
      ? null
      : {
          platform: stringOrNull(supportInfo.os),
          version: stringOrNull(supportInfo.os_version),
          arch: stringOrNull(supportInfo.arch),
        };
  const logFiles =
    supportInfo !== null && Array.isArray(supportInfo.log_files)
      ? supportInfo.log_files
          .filter((entry): entry is string => typeof entry === "string")
          .map((entry) => baseName(entry))
          .filter((entry) => entry.length > 0)
      : [];

  return {
    schema_version: DIAGNOSTICS_SCHEMA_VERSION,
    generated_at: generatedAt(input.now),
    app: { name: "Zuro", version: appVersion },
    os,
    runtime: {
      kind: input.runtime.kind,
      label: input.runtime.label,
      user_agent: input.runtime.user_agent,
      ketcher: input.runtime.ketcher,
      react: input.runtime.react,
    },
    sidecar: {
      port,
      info,
      health,
    },
    models: filterModels(input.models),
    log: {
      dir: supportInfo === null ? null : stringOrNull(supportInfo.log_dir),
      files: logFiles,
    },
    recent_errors: normalizeRecentErrors(input.recentErrors ?? [], RECENT_ERROR_LIMIT),
  };
}

/**
 * Serializes a diagnostics summary as pretty-printed JSON after applying the
 * redaction rules. The result contains only the summary builder's whitelisted
 * fields plus the scrubbed recent-error buffer.
 */
export function formatDiagnosticsJson(summary: DiagnosticsSummary): string {
  return JSON.stringify(redactSensitiveData(summary), null, 2);
}

/** Formats one structured log field value, quoting values with whitespace. */
export function formatLogFieldValue(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const text = scrubLogMessage(String(value));
  if (text.length === 0) return '""';
  return /^[A-Za-z0-9_./:@+-]+$/.test(text) ? text : JSON.stringify(text);
}

/**
 * Formats stable `event=<name>` plus `key=value` fields for one single-line
 * structured log entry. Strings are scrubbed and capped at 500 characters;
 * `undefined` fields are omitted.
 */
export function formatStructuredEvent(event: string, fields: Record<string, unknown> = {}): string {
  const safeEvent = event.replace(/[^A-Za-z0-9_:.-]/g, "_");
  const parts = [`event=${safeEvent}`];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    const safeKey = key.replace(/[^A-Za-z0-9_]/g, "_");
    parts.push(`${safeKey}=${formatLogFieldValue(value)}`);
  }
  return parts.join(" ");
}
