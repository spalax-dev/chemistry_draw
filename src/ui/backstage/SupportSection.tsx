/**
 * Backstage → About → Support: local-only diagnostics, log location, recent
 * errors and the prefilled GitHub feedback form (ADR 0018,
 * `docs/planning/contracts.md` §6.6).
 *
 * Presentational only: the snapshot and actions arrive as props from the shell
 * support hook. Copy/Save JSON are explicit user actions; diagnostics are never
 * persisted or uploaded automatically, and the feedback form only opens the
 * fixed-repository GitHub new-issue URL built from the entered title and body.
 */

import { useState, type CSSProperties, type FormEvent } from "react";

import {
  formatDiagnosticsJson,
  SUPPORT_COPY,
  type DiagnosticsSummary,
  type ModelsSummary,
} from "../../core/diagnostics";
import { FEEDBACK_FORM_COPY, type FeedbackInput } from "../../core/feedback";
import { Button } from "../Button";
import { tokens } from "../tokens";
import {
  ACTION_BUTTON,
  ACTION_LIST,
  CARD,
  EMPTY_HINT,
  ROW,
  ROW_DIVIDER,
  ROW_META,
  SECTION_LEAD,
  SUBHEADING,
} from "./sectionStyles";

/** Props for {@link SupportSection}: the loaded summary plus explicit actions. */
export interface SupportSectionProps {
  /** Local-only diagnostics summary, or `null` before the first load completes. */
  summary: DiagnosticsSummary | null;
  /** True while the snapshot request is in flight. */
  loading: boolean;
  /** Safe error note when the snapshot could not be assembled. */
  error: string | null;
  /** Reloads the summary from host and loopback sidecar sources. */
  refresh: () => void;
  /** Copies the pretty-printed redacted JSON to the clipboard. */
  copyJson: () => Promise<void>;
  /** Saves the pretty-printed redacted JSON through the save dialog/download. */
  saveJson: () => Promise<void>;
  /** Opens the prefilled GitHub issue in the system browser. */
  openFeedback: (input: FeedbackInput) => Promise<void>;
}

const VALUE: CSSProperties = {
  flex: "1 1 auto",
  minWidth: 0,
  textAlign: "right",
  color: tokens.color.text,
  overflowWrap: "anywhere",
};

const MUTED_NOTE: CSSProperties = {
  margin: "0 0 12px",
  maxWidth: 720,
  fontSize: tokens.fontSize.body,
  lineHeight: 1.5,
  color: tokens.color.muted,
};

const STATUS: CSSProperties = {
  margin: "8px 0 12px",
  fontSize: tokens.fontSize.body,
  color: tokens.color.textSecondary,
};

const ERROR_TEXT: CSSProperties = {
  margin: "8px 0 12px",
  fontSize: tokens.fontSize.body,
  color: tokens.color.error,
};

const PREVIEW: CSSProperties = {
  margin: "8px 0 12px",
  padding: 10,
  maxWidth: 720,
  maxHeight: 240,
  overflow: "auto",
  border: `${tokens.borderWidth} solid ${tokens.color.border}`,
  borderRadius: tokens.radius,
  background: tokens.color.surfaceSubtle,
  color: tokens.color.textSecondary,
  fontFamily: "monospace",
  fontSize: 11,
  lineHeight: 1.45,
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
};

const FIELD: CSSProperties = {
  display: "grid",
  gap: 4,
  maxWidth: 720,
  marginBottom: 10,
  fontSize: tokens.fontSize.body,
  color: tokens.color.text,
};

const INPUT: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "6px 8px",
  border: `${tokens.borderWidth} solid ${tokens.color.border}`,
  borderRadius: tokens.radius,
  background: tokens.color.surface,
  color: tokens.color.text,
  fontFamily: tokens.fontFamily,
  fontSize: tokens.fontSize.body,
  outlineColor: tokens.color.accent,
};

function osLabel(summary: DiagnosticsSummary): string {
  if (summary.os === null) return "Unavailable";
  const parts = [summary.os.platform, summary.os.version, summary.os.arch].filter(
    (part): part is string => typeof part === "string" && part.length > 0,
  );
  return parts.length > 0 ? parts.join(" · ") : "Unavailable";
}

function sidecarLabel(summary: DiagnosticsSummary): string {
  const { port, info, health } = summary.sidecar;
  if (info === null && health === null) {
    return port === null ? "Unavailable" : `:${port} · Unavailable`;
  }
  const parts: string[] = [];
  if (port !== null) parts.push(`:${port}`);
  if (health?.status) parts.push(`health ${health.status}`);
  if (health?.version) parts.push(`v${health.version}`);
  return parts.length > 0 ? parts.join(" · ") : "Unavailable";
}

function modelsLabel(models: ModelsSummary | null): string {
  if (models === null) return "Unavailable";
  if (models.ready === true) return "Ready";
  if (models.download.state === "downloading") return "Downloading";
  if (models.download.state === "verifying") return "Verifying";
  if (models.download.state === "failed") return "Download failed";
  if (models.download.state === "cancelled") return "Download paused";
  if (models.ready === false) return "Not ready";
  return "Unavailable";
}

/**
 * Renders the About support section: diagnostic summary rows, log location and
 * files, copy/save JSON actions, recent errors and the feedback form.
 */
export function SupportSection({
  summary,
  loading,
  error,
  refresh,
  copyJson,
  saveJson,
  openFeedback,
}: SupportSectionProps) {
  const [busy, setBusy] = useState<"copy" | "save" | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [feedbackStatus, setFeedbackStatus] = useState<string | null>(null);

  async function handleCopy(): Promise<void> {
    setBusy("copy");
    setStatus(null);
    try {
      await copyJson();
      setStatus("Copied diagnostics JSON to the clipboard.");
    } catch {
      setStatus("Could not copy diagnostics JSON.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSave(): Promise<void> {
    setBusy("save");
    setStatus(null);
    try {
      await saveJson();
    } catch {
      setStatus("Could not save diagnostics JSON.");
    } finally {
      setBusy(null);
    }
  }

  async function handleFeedback(event: { preventDefault: () => void }): Promise<void> {
    event.preventDefault();
    setFeedbackStatus(null);
    try {
      await openFeedback({ title, body });
    } catch {
      setFeedbackStatus("Could not open the browser. Try again.");
    }
  }

  const rows = summary
    ? [
        { label: "App", value: `${summary.app.name} ${summary.app.version}` },
        { label: "OS", value: `${osLabel(summary)} · ${summary.runtime.label}` },
        { label: "Sidecar", value: sidecarLabel(summary) },
        { label: "Models", value: modelsLabel(summary.models) },
        { label: "Log location", value: summary.log.dir ?? "Unavailable" },
        {
          label: "Log files",
          value: summary.log.files.length > 0 ? summary.log.files.join(", ") : "No log files",
        },
      ]
    : [];

  return (
    <section aria-labelledby="backstage-support-title">
      <h3 id="backstage-support-title" style={SUBHEADING}>
        Support
      </h3>
      <p style={SECTION_LEAD}>{SUPPORT_COPY.lead}</p>

      {error !== null ? (
        <p role="alert" style={ERROR_TEXT}>
          {error}
        </p>
      ) : null}

      {summary === null ? (
        <p style={EMPTY_HINT}>
          {loading ? "Reading support diagnostics..." : "Support unavailable."}
        </p>
      ) : (
        <>
          <ul style={CARD}>
            {rows.map((row, index) => (
              <li key={row.label} style={index === 0 ? ROW : { ...ROW, borderTop: ROW_DIVIDER }}>
                <span style={{ ...ROW_META, flex: "0 0 auto", whiteSpace: "nowrap" }}>
                  {row.label}
                </span>
                <span style={VALUE} title={row.value}>
                  {row.value}
                </span>
              </li>
            ))}
          </ul>

          <p style={MUTED_NOTE}>{SUPPORT_COPY.modelsNote}</p>
          <p style={MUTED_NOTE}>{SUPPORT_COPY.logNote}</p>

          <div style={{ ...ACTION_LIST, marginBottom: 12 }}>
            <Button style={ACTION_BUTTON} disabled={loading} onClick={refresh}>
              Refresh
            </Button>
            <Button
              style={ACTION_BUTTON}
              disabled={busy !== null || loading}
              onClick={() => void handleCopy()}
            >
              Copy JSON
            </Button>
            <Button
              style={ACTION_BUTTON}
              disabled={busy !== null || loading}
              onClick={() => void handleSave()}
            >
              Save JSON
            </Button>
          </div>

          {status !== null ? (
            <p role="status" style={STATUS}>
              {status}
            </p>
          ) : null}

          <p style={MUTED_NOTE}>{SUPPORT_COPY.privacy}</p>

          <details style={{ maxWidth: 720, marginBottom: 8 }}>
            <summary style={{ cursor: "pointer", fontSize: tokens.fontSize.body }}>
              Preview JSON
            </summary>
            <pre style={PREVIEW}>{formatDiagnosticsJson(summary)}</pre>
          </details>
        </>
      )}

      <h3 style={SUBHEADING}>Recent errors</h3>
      {summary !== null && summary.recent_errors.length > 0 ? (
        <ul aria-label="Recent errors" style={CARD}>
          {summary.recent_errors.map((entry, index) => (
            <li
              key={`${entry.timestamp}-${index}`}
              style={index === 0 ? ROW : { ...ROW, borderTop: ROW_DIVIDER }}
            >
              <span style={VALUE}>
                {entry.timestamp} · {entry.source} · {entry.level}: {entry.message}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p style={EMPTY_HINT}>No recent errors.</p>
      )}

      <h3 style={SUBHEADING}>Feedback</h3>
      <p style={SECTION_LEAD}>{FEEDBACK_FORM_COPY.lead}</p>
      <form
        onSubmit={(event: FormEvent) => {
          void handleFeedback(event);
        }}
      >
        <label style={FIELD} htmlFor="support-feedback-title">
          Title
          <input
            id="support-feedback-title"
            style={INPUT}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label style={FIELD} htmlFor="support-feedback-body">
          Body
          <textarea
            id="support-feedback-body"
            style={{ ...INPUT, minHeight: 84, resize: "vertical" }}
            value={body}
            rows={4}
            onChange={(event) => setBody(event.target.value)}
          />
        </label>
        <div style={{ ...ACTION_LIST, marginBottom: 8 }}>
          <Button
            variant="primary"
            style={ACTION_BUTTON}
            onClick={(event) => {
              void handleFeedback(event);
            }}
          >
            Open GitHub issue
          </Button>
        </div>
      </form>
      <p style={MUTED_NOTE}>{FEEDBACK_FORM_COPY.privacy}</p>
      {feedbackStatus !== null ? (
        <p role="status" style={STATUS}>
          {feedbackStatus}
        </p>
      ) : null}
    </section>
  );
}
