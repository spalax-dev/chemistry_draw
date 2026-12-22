/**
 * Non-blocking first-use privacy notice for the Search dialog
 * (ADR 0019, `docs/planning/contracts.md` §5.1.3).
 *
 * Rendered inline inside the dialog only until acknowledged; it never blocks
 * typing, local search or closing the dialog.
 */

import type { CSSProperties } from "react";

import { Button } from "../Button";
import { tokens } from "../tokens";

/** Props for {@link SearchNotice}. */
export interface SearchNoticeProps {
  /** First-use notice copy (`title`, `body`, `dismissLabel`). */
  notice: {
    /** Notice heading. */
    title: string;
    /** Notice body copy. */
    body: string;
    /** Dismiss action label. */
    dismissLabel: string;
  };
  /** Acknowledges the notice and persists the `seen` marker. */
  onDismiss: () => void;
}

const NOTICE: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: 12,
  padding: "8px 10px",
  marginBottom: 10,
  border: `${tokens.borderWidth} solid ${tokens.color.accentLight}`,
  borderRadius: tokens.radius,
  background: tokens.color.accentWash,
  color: tokens.color.text,
};

const TEXT: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 2,
  minWidth: 0,
};

/**
 * Renders the inline first-use notice with its Dismiss action.
 */
export function SearchNotice({ notice, onDismiss }: SearchNoticeProps) {
  return (
    <div role="note" aria-label="First-use search privacy notice" style={NOTICE}>
      <div style={TEXT}>
        <strong>{notice.title}</strong>
        <span>{notice.body}</span>
      </div>
      <Button style={{ minHeight: 24, flex: "0 0 auto" }} onClick={onDismiss}>
        {notice.dismissLabel}
      </Button>
    </div>
  );
}
