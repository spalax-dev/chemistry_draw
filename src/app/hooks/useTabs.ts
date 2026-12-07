/**
 * Tab-set state for the application shell.
 *
 * It owns the rendered `TabSet`, the ref the command modules read synchronously,
 * the id counter, the restore promise started before the editor initializes,
 * the combined `setTabs` (state plus ref) and the id allocator. It contains no
 * domain decisions: the tab commands own the new/close/cycle rules and every
 * dirty or load policy lives in the command modules; this hook only stores the
 * values they produce.
 */

import { useCallback, useRef, useState, type MutableRefObject } from "react";

import { emptyTabSet, type TabSet } from "../../core/tabs";
import { readTabSet, type RestoredTabSet } from "../../services/tabStore";

/** The tab state and accessors the shell and the command factories share. */
export interface UseTabsResult {
  /** The rendered tab set. */
  tabSet: TabSet;
  /** Mirrors `tabSet` so commands read it during a handler, not a render. */
  tabsRef: MutableRefObject<TabSet>;
  /** The next numeric id the allocator will hand out. */
  nextTabIdRef: MutableRefObject<number>;
  /** The tab restore read, started before the editor initializes. */
  restorePromise: Promise<RestoredTabSet | null>;
  /** Updates both the rendered state and the value handlers read. */
  setTabs: (next: TabSet) => void;
  /** Allocates the next `tab-<n>` id. */
  allocateTabId: () => string;
}

/**
 * Binds the shell's tab-set state.
 *
 * @returns the tab state, the restore promise and the accessors commands use.
 */
export function useTabs(): UseTabsResult {
  const [tabSet, setTabSetState] = useState<TabSet>(() => emptyTabSet("tab-1"));
  const tabsRef = useRef(tabSet);
  const nextTabIdRef = useRef(1);
  /** Started before the editor initializes, resolved once it is ready. */
  const [restorePromise] = useState(() => readTabSet());

  /** Updates both the rendered state and the value event handlers read. */
  const setTabs = useCallback((next: TabSet) => {
    tabsRef.current = next;
    setTabSetState(next);
  }, []);

  const allocateTabId = useCallback(() => `tab-${nextTabIdRef.current++}`, []);

  return { tabSet, tabsRef, nextTabIdRef, restorePromise, setTabs, allocateTabId };
}
