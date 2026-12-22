/**
 * Deterministic support diagnostics and feedback fixtures for the committed
 * Playwright suite (US-003, ADR 0018, `docs/planning/contracts.md` §6.6).
 *
 * The Tauri IPC mock serves `support_info`/`log_dir` from these values and the
 * sidecar mock serves `/v2/info`, `/v2/health` and `/v2/models` from the
 * contract shapes. The fixtures carry versions, the log directory and log file
 * base names only: no secrets, images, documents, raw document content or raw
 * log contents. Feedback helpers pin the fixed GitHub new-issue URL that opens
 * only the user-entered title and body.
 */

/** App version reported by the support fixtures. */
export const SUPPORT_APP_VERSION = "0.1.8";

/** Operating system label in the `support_info` fixture. */
export const SUPPORT_OS = "Linux";

/** Operating system version label in the `support_info` fixture. */
export const SUPPORT_OS_VERSION = "6.x";

/** CPU architecture label in the `support_info` fixture. */
export const SUPPORT_ARCH = "x86_64";

/** Runtime description in the `support_info` fixture. */
export const SUPPORT_RUNTIME = "Tauri v2";

/** Default deterministic app-data root used by the mocked Tauri path plugin. */
export const SUPPORT_APP_DATA_DIR = "/home/zuro/.local/share/dev.spalax.zuro";

/** Deterministic log directory reported by `log_dir` and `support_info`. */
export const SUPPORT_LOG_DIR = `${SUPPORT_APP_DATA_DIR}/logs`;

/** Deterministic log file base names reported by `support_info`, newest first. */
export const SUPPORT_LOG_FILES = ["zuro.log"] as const;

/** Fixed repository for the prefilled feedback issue (ADR 0016, ADR 0018). */
export const FEEDBACK_REPOSITORY = "spalax-dev/chemistry_draw";

/** Fixed GitHub new-issue URL the feedback form opens in the user's browser. */
export const FEEDBACK_ISSUE_BASE_URL = `https://github.com/${FEEDBACK_REPOSITORY}/issues/new`;

/** The host `support_info` command response (`docs/planning/contracts.md` §6.6.1). */
export interface SupportInfo {
  /** App version. */
  app_version: string;
  /** OS name, or `null` when the host cannot resolve it. */
  os: string | null;
  /** OS version, or `null` when the host cannot resolve it. */
  os_version: string | null;
  /** CPU architecture, or `null` when the host cannot resolve it. */
  arch: string | null;
  /** Runtime description, or `null` when the host cannot resolve it. */
  runtime: string | null;
  /** App log directory, or `null` when the host cannot resolve it. */
  log_dir: string | null;
  /** Existing log file base names, newest first; `[]` when the directory is missing or empty. */
  log_files: string[];
}

/** One entry in the bounded in-app recent-error buffer. */
export interface SupportRecentError {
  /** ISO-8601 UTC timestamp. */
  timestamp: string;
  /** Component that produced the error. */
  source: "frontend" | "host" | "sidecar";
  /** Severity level. */
  level: "warn" | "error";
  /** Scrubbed, truncated user-safe message. */
  message: string;
}

/**
 * Builds a fresh deterministic `support_info` response.
 *
 * @param overrides - fields to replace; `log_files` is copied so callers never
 * share array state with the fixture.
 * @returns a `support_info` object shaped like `docs/planning/contracts.md` §6.6.1.
 */
export function supportInfoFixture(overrides: Partial<SupportInfo> = {}): SupportInfo {
  const logDir = overrides.log_dir === undefined ? SUPPORT_LOG_DIR : overrides.log_dir;
  const logFiles =
    overrides.log_files === undefined
      ? logDir === null
        ? []
        : [...SUPPORT_LOG_FILES]
      : [...overrides.log_files];
  return {
    app_version: overrides.app_version ?? SUPPORT_APP_VERSION,
    os: overrides.os === undefined ? SUPPORT_OS : overrides.os,
    os_version: overrides.os_version === undefined ? SUPPORT_OS_VERSION : overrides.os_version,
    arch: overrides.arch === undefined ? SUPPORT_ARCH : overrides.arch,
    runtime: overrides.runtime === undefined ? SUPPORT_RUNTIME : overrides.runtime,
    log_dir: logDir,
    log_files: logFiles,
  };
}

/** Deterministic scrubbed recent-error entry shown by the About support view. */
export const SUPPORT_RECENT_ERRORS: readonly SupportRecentError[] = [
  {
    timestamp: "2026-12-21T12:34:00.000Z",
    source: "frontend",
    level: "error",
    message: "The chemistry server stopped unexpectedly. Restart the app.",
  },
];

/**
 * Returns a fresh copy of the deterministic recent-error entries.
 *
 * @returns recent-error entries shaped like `docs/planning/contracts.md` §6.6.2.
 */
export function supportRecentErrorsFixture(): SupportRecentError[] {
  return SUPPORT_RECENT_ERRORS.map((entry) => ({ ...entry }));
}

/**
 * Builds the documented GitHub new-issue URL for the in-app feedback form.
 *
 * Only the user-entered `title` and `body` values are added, in that order.
 * No logs, diagnostics JSON, attachments, images, document content or secrets
 * are appended, and the fixtures never send a network request.
 *
 * @param input - the user-entered feedback title and body text.
 * @returns the percent-encoded GitHub new-issue URL.
 */
export function feedbackIssueUrlFixture(input: { title: string; body: string }): string {
  const params = new URLSearchParams();
  params.set("title", input.title);
  params.set("body", input.body);
  return `${FEEDBACK_ISSUE_BASE_URL}?${params.toString()}`;
}
