/**
 * The app's own Search dialog (ADR 0019, `docs/planning/contracts.md` §5.1.3).
 *
 * Presentational only: `useSearchIntegration` owns the local-first search,
 * cache/star/clear actions and placement command. The dialog always shows the
 * persistent privacy disclosure, shows the one-time non-blocking first-use
 * notice until dismissed, renders result cards with previews and metadata,
 * offers Clear cache and closes on Escape/Close without saving, switching tabs
 * or replacing the canvas. Errors/timeouts/rate limits/offline states render as
 * an in-dialog alert while the input and local search stay usable.
 */

import { useEffect, useState, type CSSProperties } from "react";

import type { SearchError, SearchPreviewSource, SearchResult, SearchStage } from "../core/search";
import type { SEARCH_FIRST_USE_NOTICE } from "../core/searchDisclosure";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { SearchAlert } from "./search/SearchAlert";
import { SearchNotice } from "./search/SearchNotice";
import { SearchResultCard } from "./search/SearchResultCard";
import { tokens } from "./tokens";

/** Props for {@link SearchDialog}. */
export interface SearchDialogProps {
  /** Winning local-first stage (`empty`, `library`, `cache`, `pubchem`). */
  stage: SearchStage;
  /** Usable results for the current query (at most 10). */
  results: SearchResult[];
  /** True while a cache read or remote fallback is in flight. */
  loading: boolean;
  /** Normalized non-blocking failure for the alert banner, or `null`. */
  error: SearchError | null;
  /** Whether the first-use notice was already acknowledged. */
  noticeSeen: boolean;
  /** Always-visible local-first/query-only privacy disclosure. */
  disclosure: string;
  /** First-use notice copy. */
  firstUseNotice: typeof SEARCH_FIRST_USE_NOTICE;
  /** Runs the local-first search for the current input text. */
  onSearch: (rawQuery: string) => void | Promise<void>;
  /** Closes the dialog and clears the query/results. */
  onClose: () => void;
  /** Dismisses and persists the first-use notice acknowledgement. */
  onDismissNotice: () => void;
  /** Stars/unstars an online or cached result. */
  onToggleStar: (result: SearchResult) => void | Promise<void>;
  /** Clears both cache lists and persists the empty schema. */
  onClearCache: () => void | Promise<void>;
  /** Closes the dialog and arms the chosen result for canvas placement. */
  onChoose: (result: SearchResult, query: string) => void | Promise<void>;
  /** Renders one result structure source to an image object URL. */
  renderPreview: (source: SearchPreviewSource) => Promise<string>;
}

const FIELD: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  marginBottom: 8,
};

const INPUT: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "8px 10px",
  border: `${tokens.borderWidth} solid ${tokens.color.border}`,
  borderRadius: tokens.radius,
  fontFamily: tokens.fontFamily,
  fontSize: tokens.fontSize.body,
  color: tokens.color.text,
  background: tokens.color.surface,
  outlineColor: tokens.color.accent,
};

const DISCLOSURE: CSSProperties = {
  margin: "8px 0",
  padding: "6px 8px",
  borderRadius: tokens.radius,
  background: tokens.color.surfaceSubtle,
  color: tokens.color.textSecondary,
  fontSize: 11,
  lineHeight: 1.45,
};

const LIST: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  margin: "8px 0 0",
  padding: 0,
  listStyle: "none",
};

const STATUS: CSSProperties = {
  margin: "8px 0",
  color: tokens.color.muted,
  fontSize: tokens.fontSize.body,
};

/**
 * Renders the Search dialog: query input, persistent disclosure, first-use
 * notice, non-blocking status/alert states, result cards and cache/close
 * actions.
 */
export function SearchDialog({
  stage,
  results,
  loading,
  error,
  noticeSeen,
  disclosure,
  firstUseNotice,
  onSearch,
  onClose,
  onDismissNotice,
  onToggleStar,
  onClearCache,
  onChoose,
  renderPreview,
}: SearchDialogProps) {
  const [input, setInput] = useState("");
  const trimmed = input.trim();

  useEffect(() => {
    // Escape must close the dialog even after an inline action (such as the
    // notice's Dismiss) leaves focus outside the dialog panel.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  return (
    <Dialog
      title="Search molecules"
      width={600}
      onCancel={onClose}
      actions={
        <>
          <Button onClick={() => void onClearCache()}>Clear cache</Button>
          <Button variant="primary" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      {!noticeSeen ? <SearchNotice notice={firstUseNotice} onDismiss={onDismissNotice} /> : null}

      <div style={FIELD}>
        <input
          type="text"
          aria-label="Search query"
          data-autofocus="true"
          placeholder="Search molecules by name"
          autoComplete="off"
          spellCheck={false}
          value={input}
          onChange={(event) => {
            const value = event.target.value;
            setInput(value);
            void onSearch(value);
          }}
          style={INPUT}
        />
      </div>

      <p style={DISCLOSURE} data-testid="search-disclosure">
        {disclosure}
      </p>

      {error !== null ? <SearchAlert error={error} /> : null}
      {loading ? (
        <p role="status" style={STATUS}>
          Searching…
        </p>
      ) : null}

      {trimmed.length === 0 ? (
        <p style={STATUS}>Type a molecule name to search the local library and PubChem.</p>
      ) : results.length > 0 ? (
        <ul aria-label="Search results" style={LIST}>
          {results.map((result) => (
            <SearchResultCard
              key={result.identity}
              result={result}
              onChoose={(chosen) => void onChoose(chosen, trimmed)}
              onToggleStar={(chosen) => void onToggleStar(chosen)}
              renderPreview={renderPreview}
            />
          ))}
        </ul>
      ) : loading ? null : (
        <p style={STATUS} data-stage={stage}>
          No matches found.
        </p>
      )}
    </Dialog>
  );
}
