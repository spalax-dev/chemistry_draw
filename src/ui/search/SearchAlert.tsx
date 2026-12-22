/**
 * Non-blocking in-dialog Search alert banner (ADR 0019,
 * `docs/planning/contracts.md` §5.1.3).
 *
 * Renders only the normalized, user-safe error text and rate-limit retry hint;
 * it never shows raw sidecar JSON, upstream bodies or the query, and never opens
 * a native dialog.
 */

import type { CSSProperties } from "react";

import { formatSearchError, type SearchError } from "../../core/search";
import { tokens } from "../tokens";

/** Props for {@link SearchAlert}. */
export interface SearchAlertProps {
  /** Normalized search failure to display. */
  error: SearchError;
}

const ALERT: CSSProperties = {
  margin: "8px 0",
  padding: "8px 10px",
  border: `${tokens.borderWidth} solid ${tokens.color.error}`,
  borderRadius: tokens.radius,
  color: tokens.color.error,
  background: tokens.color.errorWash,
};

/**
 * Renders a search timeout/rate-limit/offline/upstream failure as a `role="alert"`
 * banner while the query input and local search stay usable.
 */
export function SearchAlert({ error }: SearchAlertProps) {
  return (
    <div role="alert" data-code={error.code} style={ALERT}>
      {formatSearchError(error)}
    </div>
  );
}
