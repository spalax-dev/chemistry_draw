/**
 * Pure recent-document list operations (`docs/architecture.md` §5.9,
 * `docs/conventions.md` §6.4).
 *
 * The list operations never mutate their input, dedupe by the exact path
 * string and keep the newest path first, capped at `RECENT_LIMIT`. Persistence
 * lives in `services/recentStorage.ts`; this module touches no storage.
 */

/** Maximum number of remembered documents. */
export const RECENT_LIMIT = 10;

/**
 * Puts `path` at the front of `list`, removing any earlier occurrence, and
 * trims the result to `limit` entries (the oldest fall off).
 */
export function addRecent(list: string[], path: string, limit: number = RECENT_LIMIT): string[] {
  const withoutPath = list.filter((entry) => entry !== path);
  return [path, ...withoutPath].slice(0, limit);
}

/** Removes every occurrence of `path`; an unknown path leaves the list as-is. */
export function removeRecent(list: string[], path: string): string[] {
  return list.filter((entry) => entry !== path);
}

/** The visible label for a path: its base name without the last extension. */
export function recentName(path: string): string {
  const baseName = path.split(/[\\/]/).pop() ?? path;
  const dot = baseName.lastIndexOf(".");

  // `dot === 0` is a dotfile (`.ketrc`) with no extension to drop.
  return dot > 0 ? baseName.slice(0, dot) : baseName;
}
