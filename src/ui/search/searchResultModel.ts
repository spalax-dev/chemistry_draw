/**
 * Pure display model for the Search dialog's result cards (ADR 0019,
 * `docs/planning/contracts.md` §5.1.3).
 *
 * It derives the documented source labels and normalized metadata lines from a
 * {@link SearchResult} so the presentational card stays free of branching and
 * the labels stay pinned to the contract.
 */

import type { SearchResult } from "../../core/search";

/** One labelled metadata line shown on a result card. */
export interface SearchResultMetadataLine {
  /** Display label (`Formula`, `Molecular weight`, `IUPAC name`). */
  label: string;
  /** Normalized value from the search result. */
  value: string;
}

/**
 * Returns the documented source label for a result card:
 * `Local library`, `PubChem` or `Cached PubChem`.
 *
 * @param result - normalized result source and cached flag.
 * @returns the source label text.
 */
export function searchResultSourceLabel(result: Pick<SearchResult, "source" | "cached">): string {
  if (result.cached) return "Cached PubChem";
  return result.source === "library" ? "Local library" : "PubChem";
}

/**
 * Builds the ordered metadata lines present on a result: molecular formula,
 * molecular weight and IUPAC name. Absent, missing or blank values are skipped.
 *
 * @param result - normalized search result metadata fields.
 * @returns the metadata lines to render, in display order.
 */
export function searchResultMetadata(
  result: Pick<SearchResult, "molecular_formula" | "molecular_weight" | "iupac_name">,
): SearchResultMetadataLine[] {
  const lines: SearchResultMetadataLine[] = [];
  const formula = result.molecular_formula?.trim() ?? "";
  if (formula.length > 0) lines.push({ label: "Formula", value: formula });
  if (result.molecular_weight !== null && Number.isFinite(result.molecular_weight)) {
    lines.push({ label: "Molecular weight", value: String(result.molecular_weight) });
  }
  const iupac = result.iupac_name?.trim() ?? "";
  if (iupac.length > 0) lines.push({ label: "IUPAC name", value: iupac });
  return lines;
}
