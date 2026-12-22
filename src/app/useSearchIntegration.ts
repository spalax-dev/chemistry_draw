/**
 * The Search dialog wiring for the application shell (ADR 0019,
 * `docs/planning/contracts.md` §5.1).
 *
 * It binds `useSearch` (local-first lookup, cache/star/clear, disclosure and
 * first-use notice state), builds the dependency-injected search controller
 * with the mounted editor and sidecar base, and supplies the preview renderer
 * that draws a result's KET or converted SMILES through Ketcher's existing
 * Indigo render path. Placement goes through Ketcher's template tool only —
 * this module never creates a tab, changes a document path or calls
 * `setMolecule`.
 */

import { useCallback, type MutableRefObject } from "react";
import type { Ketcher } from "ketcher-core";

import type { SearchPreviewSource, SearchResult } from "../core/search";
import { previewKetWithoutSgroups, type LibraryTemplate } from "../core/templateLibrary";
import { createSearchController } from "../controllers/searchController";
import { armSearchResult, cancelActiveTool, convertSmilesToKet } from "../services/ketcherOptions";
import { useSearch, type SearchController as SearchState } from "./hooks/useSearch";

/** Inputs the shell provides to the search integration. */
export interface UseSearchIntegrationOptions {
  /** Resolved sidecar base (`http://127.0.0.1:<port>/v2/`), or `null`. */
  apiBase: string | null;
  /** Local Structure Library templates, or `null` while still loading. */
  templates: readonly LibraryTemplate[] | null;
  /** The mounted editor, read through its ref. */
  ketcherRef: MutableRefObject<Ketcher | null>;
  /** Whether the Search dialog is open. */
  searchOpen: boolean;
  /** Opens or closes the Search dialog. */
  setSearchOpen: (open: boolean) => void;
  /** Reports a user-visible error in the existing in-app error dialog. */
  showError: (text: string) => void;
}

/** Search state and commands the shell exposes to the presentational view. */
export interface UseSearchIntegrationResult {
  /** Whether the Search dialog is open. */
  searchOpen: boolean;
  /** Cancels any armed tool, clears stale state and opens the dialog. */
  openSearch: () => void;
  /** Closes the dialog and clears search state. */
  closeSearch: () => void;
  /** Local-first search, cache, notice and dialog state from `useSearch`. */
  search: SearchState;
  /** Closes the dialog, arms the chosen result and records online placements. */
  chooseSearchResult: (result: SearchResult, query: string) => Promise<void>;
  /** Renders one result preview source to an image object URL. */
  renderSearchPreview: (source: SearchPreviewSource) => Promise<string>;
}

/**
 * Binds the shell's Search dialog state, commands and preview renderer.
 *
 * @param options - sidecar base, library templates, editor ref, dialog state
 * and error reporter.
 * @returns the dialog open flag, actions, search state and preview renderer.
 */
export function useSearchIntegration({
  apiBase,
  templates,
  ketcherRef,
  searchOpen,
  setSearchOpen,
  showError,
}: UseSearchIntegrationOptions): UseSearchIntegrationResult {
  const search = useSearch({ apiBase, templates, open: searchOpen });
  const { recordPlacement, clearSearch } = search;

  const armResult = useCallback(
    (result: SearchResult) => armSearchResult(ketcherRef.current, apiBase, result),
    [apiBase, ketcherRef],
  );

  const makeController = useCallback(
    () =>
      createSearchController({
        getKetcher: () => ketcherRef.current,
        cancelActiveTool,
        armResult,
        setSearchOpen,
        recordPlacement,
        clearSearch,
        showError,
      }),
    [armResult, clearSearch, ketcherRef, recordPlacement, setSearchOpen, showError],
  );

  const openSearch = useCallback(() => makeController().openSearch(), [makeController]);
  const closeSearch = useCallback(() => makeController().closeSearch(), [makeController]);
  const chooseSearchResult = useCallback(
    (result: SearchResult, query: string) => makeController().chooseResult(result, query),
    [makeController],
  );

  const renderSearchPreview = useCallback(
    async (source: SearchPreviewSource): Promise<string> => {
      const ketcher = ketcherRef.current;
      if (!ketcher) throw new Error("The editor is not ready to render a search preview.");
      const struct =
        source.kind === "ket"
          ? previewKetWithoutSgroups(source.value)
          : await convertSmilesToKet(apiBase, source.value);
      const image = await ketcher.generateImage(struct, { outputFormat: "svg" });
      return URL.createObjectURL(image);
    },
    [apiBase, ketcherRef],
  );

  return {
    searchOpen,
    openSearch,
    closeSearch,
    search,
    chooseSearchResult,
    renderSearchPreview,
  };
}
