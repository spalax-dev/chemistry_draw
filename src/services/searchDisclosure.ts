/**
 * Browser-storage adapter for the search first-use notice (ADR 0019,
 * `docs/planning/contracts.md` §5.1.3).
 *
 * It reads and writes `localStorage["zuro.search.notice"] = "seen"` and keeps
 * an in-memory session flag when storage is unavailable, blocked or full, so
 * the one-time notice never blocks local search or closing the dialog.
 */

import {
  isSearchNoticeSeenValue,
  SEARCH_NOTICE_SEEN,
  SEARCH_NOTICE_STORAGE_KEY,
  type SearchStorageLike,
} from "../core/searchDisclosure";

/** Session fallback when browser storage cannot be read or written. */
let sessionSeen = false;

function browserStorage(): SearchStorageLike | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

/**
 * Returns whether the first-use notice was already acknowledged, checking the
 * in-memory session flag first and then `localStorage["zuro.search.notice"]`.
 *
 * @returns `true` when the notice should stay hidden.
 */
export function isSearchNoticeSeen(): boolean {
  if (sessionSeen) return true;
  const storage = browserStorage();
  if (storage === null) return false;
  try {
    if (isSearchNoticeSeenValue(storage.getItem(SEARCH_NOTICE_STORAGE_KEY))) {
      sessionSeen = true;
      return true;
    }
  } catch {
    // Storage blocked or unreadable: show the non-blocking notice and degrade.
  }
  return false;
}

/**
 * Acknowledges/dismisses the first-use notice: always records the session flag
 * and persists `"seen"` when browser storage permits.
 */
export function dismissSearchNotice(): void {
  sessionSeen = true;
  const storage = browserStorage();
  if (storage === null) return;
  try {
    storage.setItem(SEARCH_NOTICE_STORAGE_KEY, SEARCH_NOTICE_SEEN);
  } catch {
    // Quota exceeded or storage disabled: the session flag keeps it dismissed.
  }
}
