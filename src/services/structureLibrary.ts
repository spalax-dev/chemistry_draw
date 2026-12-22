/**
 * The real Structure Library entries and their deferred, shared build
 * (`docs/architecture.md` §5.11).
 *
 * Ketcher appends salts and solvents to the functional-groups list, so
 * `readLibraryTemplates` classifies salts first and serializes every struct to
 * KET. Building the library is expensive, so `loadLibraryTemplates` runs it
 * after the first paint, caches a non-empty result and shares the in-flight
 * promise between concurrent openers.
 */

import {
  FunctionalGroupsProvider,
  KetSerializer,
  SaltsAndSolventsProvider,
  type Struct,
} from "ketcher-core";

import {
  buildLibraryTemplates,
  type LibraryTemplate,
  type TemplateSource,
} from "../core/templateLibrary";

/**
 * The host scheduling hooks `afterPaint` uses. Production passes the real
 * `globalThis`/timers; tests inject fakes so no idle callback or timer leaks.
 */
export interface AfterPaintHost {
  /** The idle scheduler when the WebView has one. */
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  /** The macrotask fallback when there is no idle scheduler. */
  setTimeout: (callback: () => void, ms: number) => unknown;
}

/** The real host: `requestIdleCallback` when available, else `setTimeout`. */
function defaultHost(): AfterPaintHost {
  const idle = (
    globalThis as {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
    }
  ).requestIdleCallback;
  return {
    requestIdleCallback: idle,
    setTimeout: (callback, ms) => setTimeout(callback, ms),
  };
}

/**
 * Defers `run` to the next idle slot (timeout 1s), falling back to a 0ms
 * macrotask. Welcome therefore paints placeholders before the library build
 * starts.
 */
export function afterPaint(run: () => void, host: AfterPaintHost = defaultHost()): void {
  const idle = host.requestIdleCallback;
  if (typeof idle === "function") {
    idle(run, { timeout: 1_000 });
    return;
  }
  host.setTimeout(run, 0);
}

/**
 * Reads Ketcher's real Structure Library (§5.11). Ketcher appends salts and
 * solvents to the functional-groups list, so the salts are classified first
 * and their names are skipped when mapping groups. Every entry keeps its own
 * KET, the only structure a card previews or inserts.
 */
function readLibraryTemplates(): LibraryTemplate[] {
  const salts = SaltsAndSolventsProvider.getInstance().getSaltsAndSolventsList();
  const groups = FunctionalGroupsProvider.getInstance().getFunctionalGroupsList();
  const serializer = new KetSerializer();

  const nameOf = (struct: Struct): string => (struct.abbreviation || struct.name).trim();
  const aliasesOf = (struct: Struct): string[] =>
    [struct.abbreviation, struct.name]
      .filter((value): value is string => typeof value === "string")
      .map((value) => value.trim())
      .filter((value) => value.length > 0);
  const saltNames = new Set(salts.map((struct) => nameOf(struct).toLowerCase()));
  const entries: TemplateSource[] = [];

  // A struct the serializer cannot handle is skipped: one bad library entry
  // must not empty or crash the whole Welcome grid (§5.11).
  const serialize = (struct: Struct): string | null => {
    try {
      return serializer.serializeMicromolecules(struct);
    } catch {
      return null;
    }
  };

  for (const struct of groups) {
    const name = nameOf(struct);
    if (saltNames.has(name.toLowerCase())) continue;
    const ket = serialize(struct);
    if (ket === null) continue;
    entries.push({
      name,
      group: "functional-group",
      ket,
      aliases: aliasesOf(struct),
    });
  }
  for (const struct of salts) {
    const ket = serialize(struct);
    if (ket === null) continue;
    entries.push({
      name: nameOf(struct),
      group: "salt-solvent",
      ket,
      aliases: aliasesOf(struct),
    });
  }

  return buildLibraryTemplates(entries);
}

/**
 * The shared Structure Library build (§5.11). Building it serializes every
 * entry, so it runs after the first paint and its result is reused by every
 * later backstage open; the in-flight promise keeps two openers from reading
 * the providers twice.
 */
let libraryCache: LibraryTemplate[] | null = null;

/**
 * The in-flight shared build, or `null` when idle. Exported so the backstage
 * retry effect can skip a concurrent build without starting a second read.
 */
export let libraryBuild: Promise<LibraryTemplate[]> | null = null;

/** Resolves the cached library, scheduling one deferred build when absent. */
export function loadLibraryTemplates(): Promise<LibraryTemplate[]> {
  if (libraryCache !== null) return Promise.resolve(libraryCache);
  if (libraryBuild !== null) return libraryBuild;

  libraryBuild = new Promise<LibraryTemplate[]>((resolve) => {
    afterPaint(() => {
      let entries: LibraryTemplate[];
      try {
        entries = readLibraryTemplates();
        // An empty read is not cached: the providers may not be populated yet,
        // so a later backstage open gets to try again (§5.11).
        if (entries.length > 0) libraryCache = entries;
      } catch (error) {
        // Not cached, so a later open retries once the providers are usable.
        console.warn("[zuro] could not read the structure library:", error);
        entries = [];
      }
      libraryBuild = null;
      resolve(entries);
    });
  });
  return libraryBuild;
}
