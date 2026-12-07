/**
 * `localStorage` adapter for the recent-document list. The pure list rules live
 * in `core/recentList.ts`; this service only reads and writes the browser store
 * and degrades silently when storage is unavailable or blocked.
 */

import { RECENT_LIMIT } from "../core/recentList";

/** `localStorage` key; a JSON array of absolute `.ket` paths. */
export const RECENT_STORAGE_KEY = "chemistry-draw.recent";

/** The browser storage, or `null` when it is unavailable or blocked. */
function storage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    // Access can throw when storage is disabled (private mode, policy).
    return null;
  }
}

/**
 * Reads the persisted list. A missing, unreadable, malformed or non-array value
 * yields an empty list; entries are strings, deduped and capped defensively.
 */
export function loadRecent(): string[] {
  const store = storage();
  if (!store) return [];

  try {
    const raw = store.getItem(RECENT_STORAGE_KEY);
    if (raw === null) return [];

    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const paths = parsed.filter((entry): entry is string => typeof entry === "string");
    return paths.filter((entry, index) => paths.indexOf(entry) === index).slice(0, RECENT_LIMIT);
  } catch {
    return [];
  }
}

/** Persists `paths`; an unavailable or full storage degrades silently. */
export function saveRecent(paths: string[]): void {
  const store = storage();
  if (!store) return;

  try {
    store.setItem(RECENT_STORAGE_KEY, JSON.stringify(paths));
  } catch {
    // Quota exceeded or storage disabled: the menu must never fail.
  }
}
