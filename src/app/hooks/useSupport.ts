/**
 * Support-diagnostics state for the backstage About view (ADR 0018).
 *
 * It loads the local-only diagnostics summary on demand when the About pane
 * opens (and refreshes it when the sidecar base changes after opening), keeps
 * the recent-error list live through the bounded buffer, and exposes the
 * explicit user actions (refresh, copy/save JSON and open the prefilled GitHub
 * feedback issue). All I/O stays in `src/services/support.ts`; this hook only
 * binds React state.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import packageJson from "../../../package.json";
import {
  formatDiagnosticsJson,
  normalizeRecentErrors,
  RECENT_ERROR_LIMIT,
  recentErrorBuffer,
  type DiagnosticsSummary,
} from "../../core/diagnostics";
import type { FeedbackInput } from "../../core/feedback";
import {
  copyTextToClipboard,
  loadSupportSnapshot,
  openFeedbackIssue,
  saveDiagnosticsJson,
} from "../../services/support";

/** Inputs the support hook reads from the application shell. */
export interface UseSupportOptions {
  /** Resolved sidecar base, or `null` until discovery finishes. */
  apiBase: string | null;
  /** The actually bound sidecar port, or `null`. */
  port: number | null;
}

/** Diagnostics summary plus the support view actions. */
export interface SupportController {
  /** Local diagnostics summary, or `null` before the first load completes. */
  summary: DiagnosticsSummary | null;
  /** True while a host/sidecar snapshot request is in flight. */
  loading: boolean;
  /** Safe error note when the snapshot could not be assembled. */
  error: string | null;
  /** Reloads the summary from the host and loopback sidecar routes. */
  refresh: () => void;
  /** Copies pretty-printed redacted diagnostics JSON to the clipboard. */
  copyJson: () => Promise<void>;
  /** Saves pretty-printed redacted JSON through the save dialog/download. */
  saveJson: () => Promise<void>;
  /** Opens the prefilled GitHub issue in the system browser. */
  openFeedback: (input: FeedbackInput) => Promise<void>;
}

/**
 * Binds the About support diagnostics lifecycle. Nothing is fetched until the
 * About section requests it, so startup and the editor-ready probe are not
 * disturbed; once opened, a sidecar base/port change refreshes the snapshot and
 * the recent errors stay live through the shared buffer subscription.
 */
export function useSupport({ apiBase, port }: UseSupportOptions): SupportController {
  const [baseSummary, setBaseSummary] = useState<DiagnosticsSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef(0);
  const openedRef = useRef(false);
  const recent = useSyncExternalStore(
    recentErrorBuffer.subscribe,
    recentErrorBuffer.list,
    recentErrorBuffer.list,
  );

  const load = useCallback(async () => {
    openedRef.current = true;
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setLoading(true);
    setError(null);
    try {
      const next = await loadSupportSnapshot({
        apiBase,
        port,
        appVersion: packageJson.version,
        recentErrors: recentErrorBuffer.list(),
      });
      if (requestRef.current === requestId) setBaseSummary(next);
    } catch {
      if (requestRef.current === requestId) {
        setBaseSummary(null);
        setError("Could not read support diagnostics.");
      }
    } finally {
      if (requestRef.current === requestId) setLoading(false);
    }
  }, [apiBase, port]);

  useEffect(() => {
    if (!openedRef.current) return;
    const timer = setTimeout(() => {
      void load();
    }, 0);
    return () => {
      clearTimeout(timer);
      requestRef.current += 1;
    };
  }, [apiBase, port, load]);

  const summary = useMemo<DiagnosticsSummary | null>(() => {
    if (baseSummary === null) return null;
    return {
      ...baseSummary,
      recent_errors: normalizeRecentErrors(recent, RECENT_ERROR_LIMIT),
    };
  }, [baseSummary, recent]);

  const refresh = useCallback(() => {
    void load();
  }, [load]);

  const copyJson = useCallback(async () => {
    if (summary === null) return;
    await copyTextToClipboard(formatDiagnosticsJson(summary));
  }, [summary]);

  const saveJson = useCallback(async () => {
    if (summary === null) return;
    await saveDiagnosticsJson(summary);
  }, [summary]);

  const openFeedback = useCallback((input: FeedbackInput) => openFeedbackIssue(input), []);

  return {
    summary,
    loading,
    error,
    refresh,
    copyJson,
    saveJson,
    openFeedback,
  };
}
