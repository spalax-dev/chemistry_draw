/**
 * The search command controller: opens/closes the Search dialog and arms a
 * chosen result for click-to-place placement on the current canvas (ADR 0019,
 * `docs/planning/contracts.md` §5.1.4).
 *
 * Dependency-injected and stateless so the command ordering is exercised
 * directly in `searchController.test.ts`. Opening cancels any armed template
 * tool before showing the dialog; choosing closes and clears the dialog before
 * arming the structure through the injected placement seam, records online
 * placements in the cache with the trimmed query and reports failures through
 * the existing in-app error surface. It owns no React state, no tabs, no
 * document path and never calls `setMolecule`.
 */

import { describeError } from "../core/errorText";
import { normalizeSearchQuery, type SearchResult } from "../core/search";
import type { Ketcher } from "ketcher-core";

/** Everything the search controller reads or triggers. */
export interface SearchControllerDeps {
  /** The mounted Ketcher editor, or `null` before initialization. */
  getKetcher: () => Ketcher | null;
  /** Cancels an armed template tool before the dialog opens. */
  cancelActiveTool: (ketcher: Ketcher | null) => void;
  /** Arms one result for click-to-place placement on the current canvas. */
  armResult: (result: SearchResult) => Promise<void>;
  /** Shows or hides the Search dialog. */
  setSearchOpen: (open: boolean) => void;
  /** Records a placed PubChem result in the recent cache with the query alias. */
  recordPlacement: (result: SearchResult, query: string) => Promise<void>;
  /** Clears the query, results and any in-flight search. */
  clearSearch: () => void;
  /** Reports a user-visible error through the in-app error dialog. */
  showError: (message: string) => void;
}

/** The public commands the Search dialog and toolbar entry call. */
export interface SearchController {
  /** Cancels any armed template tool, clears stale state and opens the dialog. */
  openSearch: () => void;
  /** Closes the dialog and clears search state without touching the document. */
  closeSearch: () => void;
  /** Closes the dialog, arms the chosen result and records online placements. */
  chooseResult: (result: SearchResult, query: string) => Promise<void>;
}

/**
 * Creates the stateless search command controller over the injected editor,
 * dialog, placement, cache and error seams.
 *
 * @param deps - editor, dialog, placement, cache and error hooks.
 * @returns the open, close and choose commands used by the shell.
 */
export function createSearchController(deps: SearchControllerDeps): SearchController {
  return {
    openSearch(): void {
      // An armed result/template must not follow the pointer over the dialog.
      deps.cancelActiveTool(deps.getKetcher());
      deps.clearSearch();
      deps.setSearchOpen(true);
    },

    closeSearch(): void {
      deps.setSearchOpen(false);
      deps.clearSearch();
    },

    async chooseResult(result: SearchResult, query: string): Promise<void> {
      const trimmed = normalizeSearchQuery(query);
      deps.setSearchOpen(false);
      deps.clearSearch();
      try {
        await deps.armResult(result);
      } catch (error) {
        deps.showError(`Could not place ${result.name}: ${describeError(error)}`);
        return;
      }
      if (result.source === "pubchem") {
        await deps.recordPlacement(result, trimmed);
      }
    },
  };
}
