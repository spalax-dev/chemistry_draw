/**
 * Search disclosure copy and first-use notice state (ADR 0019,
 * `docs/planning/contracts.md` §5.1.3).
 *
 * Pure module: the persistent disclosure text and non-blocking first-use
 * notice are shared by the Search dialog, while `createSearchNoticeStore`
 * models the `localStorage["zuro.search.notice"] = "seen"` acknowledgement with
 * an in-memory session fallback when browser storage is unavailable or throws.
 */

/** `localStorage` key recording that the first-use notice was dismissed. */
export const SEARCH_NOTICE_STORAGE_KEY = "zuro.search.notice";

/** Storage value written when the first-use notice is dismissed. */
export const SEARCH_NOTICE_SEEN = "seen";

/** Always-visible privacy note shown in the Search dialog. */
export const SEARCH_PERSISTENT_DISCLOSURE =
  "Searches check the local library first. Only your trimmed query text is sent to PubChem when no local match exists; documents, images, logs and secrets never leave this app.";

/** Copy for the one-time, non-blocking first-use notice. */
export const SEARCH_FIRST_USE_NOTICE = {
  /** Notice heading. */
  title: "Online search sends only your query",
  /** Notice body explaining the local-first and query-only boundary. */
  body: "When the local library and cache have no match, only your query text is sent to PubChem. Documents, images, logs and secrets stay in this app.",
  /** Dismiss action label. */
  dismissLabel: "Dismiss",
} as const;

/** Minimal storage surface the notice store needs (localStorage-compatible). */
export interface SearchStorageLike {
  /** Reads a stored key, or `null` when absent. */
  getItem(key: string): string | null;
  /** Writes a stored key; may throw when storage is full or blocked. */
  setItem(key: string, value: string): void;
}

/** Persistent first-use acknowledgement state with a session fallback. */
export interface SearchNoticeStore {
  /** Whether the first-use notice was already acknowledged (persisted or this session). */
  isSeen(): boolean;
  /** Acknowledges the notice, persisting `"seen"` when storage permits. */
  dismiss(): void;
}

/**
 * Returns whether a raw stored value is the documented `"seen"` marker.
 *
 * @param raw - value read from `localStorage["zuro.search.notice"]`.
 * @returns `true` only for the exact `"seen"` value.
 */
export function isSearchNoticeSeenValue(raw: string | null | undefined): boolean {
  return raw === SEARCH_NOTICE_SEEN;
}

/**
 * Creates a first-use notice store over an injected storage surface. A missing
 * or failing storage never blocks the notice from being dismissed: the store
 * remembers the acknowledgement in memory for the session.
 *
 * @param storage - browser storage adapter, or `null` when unavailable.
 * @returns the notice acknowledgement state and dismiss action.
 */
export function createSearchNoticeStore(storage: SearchStorageLike | null): SearchNoticeStore {
  let sessionSeen = false;

  return {
    isSeen(): boolean {
      if (sessionSeen) return true;
      if (storage === null) return false;
      try {
        if (isSearchNoticeSeenValue(storage.getItem(SEARCH_NOTICE_STORAGE_KEY))) {
          sessionSeen = true;
          return true;
        }
      } catch {
        // Storage blocked or unreadable: show the non-blocking notice again.
      }
      return false;
    },
    dismiss(): void {
      sessionSeen = true;
      if (storage === null) return;
      try {
        storage.setItem(SEARCH_NOTICE_STORAGE_KEY, SEARCH_NOTICE_SEEN);
      } catch {
        // Quota/blocked storage: the in-memory flag keeps this session dismissed.
      }
    },
  };
}
