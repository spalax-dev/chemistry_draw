/**
 * Forward the frontend's console and uncaught errors to the Tauri log file and
 * the bounded recent-error buffer (ADR 0018, `docs/planning/contracts.md`
 * §6.6.4).
 *
 * The plugin writes to the platform log directory with rotation, so a user
 * reporting a problem can send the files manually (see `log_dir`/`support_info`).
 * Lines keep the readable source tags and add stable `event=<name>` plus
 * `key=value` fields; messages are scrubbed and truncated before forwarding and
 * the recent warn/error events feed the in-memory buffer shown in About.
 *
 * This is deliberately transparent: `console.*` keeps working as usual and
 * every call is mirrored into the log inside Tauri. Outside Tauri (plain
 * `pnpm dev` in a browser) the console mirror and recent-error buffer still
 * work, but no Tauri log call is made.
 */
import { debug, info, warn, error } from "@tauri-apps/plugin-log";

import { formatStructuredEvent, recentErrorBuffer, scrubLogMessage } from "../core/diagnostics";

type Level = "debug" | "info" | "warn" | "error";

const inTauri = "__TAURI_INTERNALS__" in window;

const sink: Record<Level, (message: string) => Promise<void>> = {
  debug,
  info,
  warn,
  error,
};

/** Never let logging break the app (the IPC may not be ready yet). */
function emit(level: Level, message: string): void {
  if (!inTauri) return;
  void sink[level](message).catch(() => {});
}

/** Render arbitrary console arguments as a single readable line. */
function format(args: unknown[]): string {
  return args
    .map((arg) => {
      if (typeof arg === "string") return arg;
      if (arg instanceof Error) return arg.stack ?? `${arg.name}: ${arg.message}`;
      try {
        return JSON.stringify(arg);
      } catch {
        return String(arg);
      }
    })
    .join(" ");
}

/** Records a scrubbed recent error and forwards the structured error event. */
function emitError(level: "warn" | "error", message: string): void {
  const scrubbed = scrubLogMessage(message);
  recentErrorBuffer.add({ source: "frontend", level, message: scrubbed });
  emit(
    level,
    `[frontend] ${level === "warn" ? "warning" : "error"} ${formatStructuredEvent("error", {
      component: "frontend",
      level,
      message: scrubbed,
    })}`,
  );
}

/**
 * Records a user-visible frontend error in the bounded recent-error buffer and
 * mirrors it as a structured `event=error component=frontend` log line.
 */
export function logFrontendError(message: string, level: "warn" | "error" = "error"): void {
  emitError(level, message);
}

let installed = false;

/**
 * Installs the console mirror and the uncaught-error listeners once, then logs
 * one structured session-start line. Called by `main.tsx` before render;
 * idempotent. Outside Tauri no log plugin call is made, but console mirroring
 * and recent-error capture still work for the browser fallback.
 */
export function initLogging(): void {
  if (installed) return;
  installed = true;

  const levels: Level[] = ["debug", "info", "warn", "error"];
  for (const level of levels) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      original(...args);
      const text = format(args);
      if (level === "warn" || level === "error") {
        emitError(level, text);
      } else {
        emit(level, scrubLogMessage(text));
      }
    };
  }

  window.addEventListener("error", (event) => {
    const where = event.filename ? ` (${event.filename}:${event.lineno}:${event.colno})` : "";
    emitError("error", `uncaught error: ${event.message}${where}`);
  });

  window.addEventListener("unhandledrejection", (event) => {
    emitError("error", `unhandled rejection: ${format([event.reason])}`);
  });

  const runtime = inTauri ? "desktop" : "browser";
  // Enough context to tell one report from another; keep `[frontend] session start`.
  emit(
    "info",
    `[frontend] session start ${formatStructuredEvent("session_start", {
      runtime,
      user_agent: navigator.userAgent,
      language: navigator.language,
      screen: `${window.screen.width}x${window.screen.height}@${window.devicePixelRatio}x`,
    })}`,
  );

  window.addEventListener("beforeunload", () => {
    emit("info", `[frontend] session end ${formatStructuredEvent("session_end", { runtime })}`);
  });
}
