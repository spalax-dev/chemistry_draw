/**
 * One search result card (ADR 0019, `docs/planning/contracts.md` §5.1.3).
 *
 * Shows the Indigo-rendered structure preview (placeholder on failure), the
 * result name, its source label (`Local library`, `PubChem` or `Cached
 * PubChem`), normalized metadata when present, a Place action and, for
 * online/cached results, a Star/Unstar cache control. Presentational only: the
 * Search dialog owns the commands and navigation.
 */

import type { CSSProperties } from "react";

import {
  searchPreviewSource,
  type SearchPreviewSource,
  type SearchResult,
} from "../../core/search";
import { Button } from "../Button";
import { tokens } from "../tokens";
import { SearchPreview } from "./SearchPreview";
import { searchResultMetadata, searchResultSourceLabel } from "./searchResultModel";

/** Props for {@link SearchResultCard}. */
export interface SearchResultCardProps {
  /** Normalized result to display. */
  result: SearchResult;
  /** Arms this result for click-to-place placement on the current canvas. */
  onChoose: (result: SearchResult) => void;
  /** Stars or unstars this online/cached result in the local cache. */
  onToggleStar: (result: SearchResult) => void;
  /** Renders one preview source to an image object URL. */
  renderPreview: (source: SearchPreviewSource) => Promise<string>;
}

const CARD: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: 12,
  padding: 10,
  borderRadius: tokens.radius,
  border: `${tokens.borderWidth} solid ${tokens.color.border}`,
  background: tokens.color.surface,
};

const BODY: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  flex: "1 1 auto",
  minWidth: 0,
};

const HEADER: CSSProperties = {
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: 6,
};

const NAME: CSSProperties = {
  fontSize: tokens.fontSize.body,
  fontWeight: 600,
  color: tokens.color.text,
};

const SOURCE: CSSProperties = {
  padding: "1px 6px",
  borderRadius: tokens.radius,
  background: tokens.color.accentWash,
  color: tokens.color.link,
  fontSize: 10,
  fontWeight: 600,
  letterSpacing: "0.04em",
  textTransform: "uppercase",
};

const META: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: "2px 10px",
  fontSize: 11,
  color: tokens.color.textSecondary,
};

const ALIASES: CSSProperties = {
  fontSize: 11,
  color: tokens.color.muted,
};

const ACTIONS: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  marginTop: 2,
};

/**
 * Renders one result card with its preview, metadata and choose/star actions.
 */
export function SearchResultCard({
  result,
  onChoose,
  onToggleStar,
  renderPreview,
}: SearchResultCardProps) {
  const metadata = searchResultMetadata(result);
  const sourceLabel = searchResultSourceLabel(result);
  const previewSource = searchPreviewSource(result);

  return (
    <li style={CARD}>
      <SearchPreview source={previewSource} name={result.name} renderPreview={renderPreview} />
      <div style={BODY}>
        <div style={HEADER}>
          <span style={NAME}>{result.name}</span>
          <span style={SOURCE}>{sourceLabel}</span>
        </div>
        {metadata.length > 0 ? (
          <div style={META}>
            {metadata.map((line) => (
              <span key={line.label}>
                {line.label}: {line.value}
              </span>
            ))}
          </div>
        ) : null}
        {result.aliases.length > 0 ? <div style={ALIASES}>{result.aliases.join(", ")}</div> : null}
        <div style={ACTIONS}>
          <Button
            variant="primary"
            style={{ minHeight: 24 }}
            title={`Place ${result.name}`}
            onClick={() => onChoose(result)}
          >
            Place
          </Button>
          {result.source === "pubchem" ? (
            <Button
              style={{ minHeight: 24 }}
              title={`${result.starred ? "Unstar" : "Star"} ${result.name}`}
              aria-pressed={result.starred}
              onClick={() => onToggleStar(result)}
            >
              {result.starred ? "Unstar" : "Star"}
            </Button>
          ) : null}
        </div>
      </div>
    </li>
  );
}
