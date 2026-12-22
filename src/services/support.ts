/**
 * Thin local support adapter for the About support view (ADR 0018,
 * `docs/planning/contracts.md` §6.6).
 *
 * It reads the host `support_info` command (falling back to `log_dir` when the
 * additive command is unavailable) and the existing loopback `/v2/info`,
 * `/v2/health` and `/v2/models` routes, then delegates the schema, whitelist and
 * redaction rules to `src/core/diagnostics.ts`. It also performs the explicit
 * user actions: copy/save diagnostics JSON locally and open the prefilled
 * GitHub feedback issue through the system browser. There is no upload,
 * telemetry or feedback backend.
 */
import { invoke, isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";

import packageJson from "../../package.json";
import { declaredVersion } from "../core/backstage";
import {
  buildDiagnosticsSummary,
  DIAGNOSTICS_FILENAME,
  formatDiagnosticsJson,
  type DiagnosticsSummary,
  type RecentError,
  type RuntimeInfo,
  type SupportInfo,
} from "../core/diagnostics";
import { buildFeedbackIssueUrl, type FeedbackInput } from "../core/feedback";
import { parseModelsStatus, type FetchLike } from "./modelSetup";
import { saveBlobAs } from "./fileSaver";

/** Injectable seams used by the support adapter (production defaults below). */
export interface SupportAdapterDeps {
  /** Whether the app runs inside Tauri. */
  desktop: boolean;
  /** Tauri IPC invoker. */
  invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  /** Bound fetch implementation. */
  fetch: FetchLike;
  /** Webview user agent included in the runtime summary. */
  userAgent: string;
  /** Declared Ketcher version. */
  ketcherVersion: string;
  /** Declared React version. */
  reactVersion: string;
  /** Per-request timeout for the loopback sidecar routes. */
  timeoutMs: number;
}

/** Options for {@link loadSupportSnapshot}. */
export interface LoadSupportOptions {
  /** Resolved sidecar base (`http://127.0.0.1:<port>/v2/`) or `null`. */
  apiBase: string | null;
  /** The actually bound sidecar port, or `null` before discovery. */
  port: number | null;
  /** `package.json.version`, used when support info is unavailable. */
  appVersion: string;
  /** Recent-error buffer entries for the summary. */
  recentErrors?: readonly RecentError[];
  /** Injectable clock for deterministic summary timestamps. */
  now?: () => Date | string;
  /** Optional test seams. */
  deps?: Partial<SupportAdapterDeps>;
}

function defaultDeps(): SupportAdapterDeps {
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  return {
    desktop: isTauri(),
    invoke: (cmd, args) => invoke(cmd, args),
    fetch: (input, init) => fetch(input, init),
    userAgent: nav?.userAgent ?? "Unavailable",
    ketcherVersion: declaredVersion(packageJson.dependencies["ketcher-react"]),
    reactVersion: declaredVersion(packageJson.dependencies.react),
    timeoutMs: 3_000,
  };
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function parseSupportInfo(raw: unknown): SupportInfo | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const files = Array.isArray(record.log_files)
    ? record.log_files.filter((entry): entry is string => typeof entry === "string")
    : [];
  return {
    app_version: typeof record.app_version === "string" ? record.app_version : "",
    os: stringOrNull(record.os),
    os_version: stringOrNull(record.os_version),
    arch: stringOrNull(record.arch),
    runtime: stringOrNull(record.runtime),
    log_dir: stringOrNull(record.log_dir),
    log_files: [...files],
  };
}

/**
 * Reads `support_info`; if the command is unavailable (for example on an older
 * host build), falls back to the existing `log_dir` command so the log location
 * still appears. Browser fallback returns `null`.
 */
async function readSupportInfo(
  deps: SupportAdapterDeps,
  appVersion: string,
): Promise<SupportInfo | null> {
  if (!deps.desktop) return null;

  try {
    const info = parseSupportInfo(await deps.invoke<unknown>("support_info"));
    if (info !== null) return info;
  } catch {
    // Additive command unavailable: fall back to log_dir below.
  }

  try {
    const dir = await deps.invoke<string | null>("log_dir");
    if (dir === null || typeof dir === "string") {
      return {
        app_version: appVersion,
        os: null,
        os_version: null,
        arch: null,
        runtime: null,
        log_dir: dir,
        log_files: [],
      };
    }
  } catch {
    // Neither support command answered; keep the safe null fallback.
  }

  return null;
}

async function fetchJson(
  url: string,
  deps: SupportAdapterDeps,
): Promise<Record<string, unknown> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs);
  try {
    const response = await deps.fetch(url, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    return typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function withBase(apiBase: string): string {
  return apiBase.endsWith("/") ? apiBase : `${apiBase}/`;
}

async function readSidecar(
  apiBase: string | null,
  deps: SupportAdapterDeps,
): Promise<{ info: unknown | null; health: unknown | null; models: unknown | null }> {
  if (apiBase === null) return { info: null, health: null, models: null };
  const base = withBase(apiBase);

  const [info, health, modelsBody] = await Promise.all([
    fetchJson(`${base}info`, deps),
    fetchJson(`${base}health`, deps),
    fetchJson(`${base}models`, deps),
  ]);

  return {
    info,
    health,
    models: modelsBody === null ? null : parseModelsStatus(modelsBody),
  };
}

function runtimeInfo(deps: SupportAdapterDeps): RuntimeInfo {
  return {
    kind: deps.desktop ? "desktop" : "browser",
    label: deps.desktop ? "Desktop (Tauri)" : "Browser",
    user_agent: deps.userAgent,
    ketcher: deps.ketcherVersion,
    react: deps.reactVersion,
  };
}

/**
 * Loads the local-only diagnostics summary from the host support commands and
 * the loopback sidecar routes. Every unavailable source degrades to `null` (or
 * `[]` for lists); no request leaves the loopback host.
 */
export async function loadSupportSnapshot(
  options: LoadSupportOptions,
): Promise<DiagnosticsSummary> {
  const deps = { ...defaultDeps(), ...(options.deps ?? {}) };
  const [supportInfo, sidecar] = await Promise.all([
    readSupportInfo(deps, options.appVersion),
    readSidecar(options.apiBase, deps),
  ]);

  return buildDiagnosticsSummary({
    supportInfo,
    appVersion: options.appVersion,
    runtime: runtimeInfo(deps),
    sidecarPort: options.port,
    sidecarInfo: sidecar.info,
    sidecarHealth: sidecar.health,
    models: sidecar.models,
    recentErrors: options.recentErrors,
    now: options.now,
  });
}

/**
 * Copies text to the clipboard, using the async Clipboard API when available
 * and a hidden textarea fallback in constrained webviews.
 */
export async function copyTextToClipboard(text: string): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to the DOM fallback.
    }
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "0";
  textarea.style.left = "0";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  try {
    if (!document.execCommand("copy")) {
      throw new Error("The copy command was rejected.");
    }
  } finally {
    document.body.removeChild(textarea);
  }
}

/**
 * Saves the pretty-printed diagnostics JSON through the existing save dialog
 * path with the `zuro-diagnostics.json` suggestion (browser fallback
 * downloads). It writes UTF-8 JSON only and never uploads it.
 */
export async function saveDiagnosticsJson(summary: DiagnosticsSummary): Promise<void> {
  const blob = new Blob([formatDiagnosticsJson(summary)], {
    type: "application/json",
  });
  await saveBlobAs(blob, DIAGNOSTICS_FILENAME);
}

/**
 * Builds the prefilled feedback URL from the user-entered title/body and opens
 * it in the system browser through the Tauri opener (a new browser tab outside
 * Tauri). The app adds no logs, diagnostics, images, documents or secrets.
 */
export async function openFeedbackIssue(input: FeedbackInput): Promise<void> {
  const url = buildFeedbackIssueUrl(input);
  if (isTauri()) {
    await openUrl(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}
