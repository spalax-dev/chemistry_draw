/**
 * `localStorage` adapter for the recent-document list. The pure list rules live
 * in `core/recentList.ts`; this service only reads and writes the browser store
 * and degrades silently when storage is unavailable or blocked.
 *
 * The canonical key is `zuro.recent`. On the first read after the Zuro rebrand,
 * an absent `zuro.recent` falls back to the legacy `chemistry-draw.recent` list
 * and promotes it to `zuro.recent` without touching the legacy key (ADR 0016).
 * A malformed or non-array value on either key yields an empty list.
 */

import { RECENT_LIMIT } from "../core/recentList";

/** Canonical `localStorage` key; a JSON array of absolute `.ket` paths. */
export const RECENT_STORAGE_KEY = "zuro.recent";

/** Legacy Chemistry Draw key read as a fallback once and left untouched. */
export const LEGACY_RECENT_STORAGE_KEY = "chemistry-draw.recent";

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
 * Parses a stored recent list; returns `null` for invalid JSON or a non-array
 * value, and a sanitized (strings only, deduped, capped) array otherwise.
 */
function parseStoredList(raw: string): string[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;

  const paths = parsed.filter((entry): entry is string => typeof entry === "string");
  return paths.filter((entry, index) => paths.indexOf(entry) === index).slice(0, RECENT_LIMIT);
}

/**
 * Reads the persisted list. A missing new key falls back to the legacy
 * `chemistry-draw.recent` list and promotes it to `zuro.recent`, leaving the
 * legacy key untouched; unwritable storage still returns the fallback list. A
 * missing, unreadable, malformed or non-array value on either key yields an
 * empty list; entries are strings, deduped and capped defensively.
 */
export function loadRecent(): string[] {
  const store = storage();
  if (!store) return [];

  let raw: string | null;
  try {
    raw = store.getItem(RECENT_STORAGE_KEY);
  } catch {
    return [];
  }
  if (raw !== null) return parseStoredList(raw) ?? [];

  let legacyRaw: string | null;
  try {
    legacyRaw = store.getItem(LEGACY_RECENT_STORAGE_KEY);
  } catch {
    return [];
  }
  if (legacyRaw === null) return [];

  const paths = parseStoredList(legacyRaw);
  if (paths === null) return [];

  try {
    store.setItem(RECENT_STORAGE_KEY, JSON.stringify(paths));
  } catch {
    // Quota exceeded or storage disabled: still return the fallback for this session.
  }
  return paths;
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
