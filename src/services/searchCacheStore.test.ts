import { describe, expect, it, vi } from "vitest";

import { createSearchCacheStore, type SearchCacheStoreDeps } from "./searchCacheStore";
import {
  emptySearchCache,
  setSearchCacheStarred,
  type SearchCacheCandidate,
  type SearchCacheDocument,
  type SearchCacheEntry,
} from "../core/searchCache";

const T0 = "2026-12-21T12:34:56.000Z";
const T1 = "2026-12-21T12:35:00.000Z";

const ASPIRIN: SearchCacheCandidate = {
  source: "pubchem",
  id: "2244",
  name: "Aspirin",
  aliases: ["acetylsalicylic acid"],
  smiles: "CC(=O)Oc1ccccc1C(=O)O",
  inchikey: "BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
  molecular_formula: "C9H8O4",
  molecular_weight: 180.16,
  iupac_name: "2-acetyloxybenzoic acid",
};

const ENTRY: SearchCacheEntry = {
  source: "pubchem",
  id: "2244",
  name: "Aspirin",
  aliases: ["acetylsalicylic acid", "aspirin"],
  smiles: "CC(=O)Oc1ccccc1C(=O)O",
  inchikey: "BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
  identity: "inchikey:BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
  molecular_formula: "C9H8O4",
  molecular_weight: 180.16,
  iupac_name: "2-acetyloxybenzoic acid",
  cached_at: T0,
};

function validDoc(overrides: Partial<SearchCacheDocument> = {}): SearchCacheDocument {
  return {
    schema_version: 1,
    updated_at: T0,
    recent: [ENTRY],
    starred: [],
    ...overrides,
  };
}

interface FakeTauri {
  files: Map<string, string>;
  ops: string[];
  deps: SearchCacheStoreDeps;
  warn: ReturnType<typeof vi.fn>;
  setRenameError: (error: Error | null) => void;
  setReadError: (error: Error | null) => void;
}

function fakeTauri(overrides: Partial<SearchCacheStoreDeps> = {}): FakeTauri {
  const files = new Map<string, string>();
  const ops: string[] = [];
  const warn = vi.fn();
  let renameError: Error | null = null;
  let readError: Error | null = null;
  const deps: SearchCacheStoreDeps = {
    isTauri: () => true,
    appDataDir: async () => "/app",
    join: async (...parts: string[]) => parts.join("/"),
    readTextFile: async (path) => {
      ops.push(`read:${path}`);
      if (readError !== null) throw readError;
      const text = files.get(path);
      if (text === undefined) throw new Error(`missing ${path}`);
      return text;
    },
    writeTextFile: async (path, text) => {
      ops.push(`write:${path}`);
      files.set(path, text);
    },
    rename: async (from, to) => {
      ops.push(`rename:${from}->${to}`);
      if (renameError !== null) throw renameError;
      const text = files.get(from);
      if (text === undefined) throw new Error(`missing ${from}`);
      files.delete(from);
      files.set(to, text);
    },
    mkdir: async (path) => {
      ops.push(`mkdir:${path}`);
    },
    remove: async (path) => {
      ops.push(`remove:${path}`);
      files.delete(path);
    },
    now: () => T0,
    warn,
    ...overrides,
  };
  return {
    files,
    ops,
    deps,
    warn,
    setRenameError(error) {
      renameError = error;
    },
    setReadError(error) {
      readError = error;
    },
  };
}

describe("searchCacheStore app-data persistence", () => {
  it("reads and parses <appDataDir>/search-cache.json", async () => {
    const fake = fakeTauri();
    fake.files.set("/app/search-cache.json", JSON.stringify(validDoc()));
    const store = createSearchCacheStore(fake.deps);

    const loaded = await store.load();

    expect(loaded).toEqual(validDoc());
    expect(fake.ops).toContain("read:/app/search-cache.json");
  });

  it("returns an empty cache when the file is missing, corrupt, wrong-schema or oversized", async () => {
    for (const raw of [
      undefined,
      "{broken",
      JSON.stringify({ schema_version: 2, updated_at: T0, recent: [], starred: [] }),
      JSON.stringify({
        schema_version: 1,
        updated_at: T0,
        recent: [],
        starred: [],
        padding: "x".repeat(524288),
      }),
    ]) {
      const fake = fakeTauri();
      if (raw !== undefined) fake.files.set("/app/search-cache.json", raw);
      const store = createSearchCacheStore(fake.deps);

      const loaded = await store.load();

      expect(loaded.schema_version).toBe(1);
      expect(loaded.recent).toEqual([]);
      expect(loaded.starred).toEqual([]);
    }
  });

  it("returns an empty cache when reading throws", async () => {
    const fake = fakeTauri();
    fake.setReadError(new Error("permission denied"));
    const store = createSearchCacheStore(fake.deps);

    const loaded = await store.load();

    expect(loaded).toEqual(emptySearchCache(new Date(0)));
  });

  it("writes atomically through a temporary file renamed over the cache path", async () => {
    const fake = fakeTauri();
    const store = createSearchCacheStore(fake.deps);

    await store.save(validDoc());

    expect(fake.ops).toEqual([
      "mkdir:/app",
      "write:/app/search-cache.json.tmp",
      "rename:/app/search-cache.json.tmp->/app/search-cache.json",
    ]);
    expect(fake.files.has("/app/search-cache.json.tmp")).toBe(false);
    expect(JSON.parse(fake.files.get("/app/search-cache.json") ?? "null")).toEqual(validDoc());
  });

  it("bounds what it writes to the schema 1 limits", async () => {
    const fake = fakeTauri();
    const store = createSearchCacheStore(fake.deps);
    const huge = validDoc({
      recent: Array.from({ length: 24 }, (_, index) => ({
        ...ENTRY,
        id: `id-${index}`,
        inchikey: null,
        identity: `pubchem:id-${index}`,
        cached_at: T0,
      })),
    });

    await store.save(huge);

    const written = JSON.parse(
      fake.files.get("/app/search-cache.json") ?? "null",
    ) as SearchCacheDocument;
    expect(written.recent).toHaveLength(20);
  });

  it("degrades to an in-memory session cache when the atomic write fails", async () => {
    const fake = fakeTauri();
    fake.setRenameError(new Error("disk full"));
    const store = createSearchCacheStore(fake.deps);
    const doc = validDoc();

    await expect(store.save(doc)).resolves.toBeUndefined();

    expect(fake.files.has("/app/search-cache.json")).toBe(false);
    expect(fake.warn).toHaveBeenCalledTimes(1);
    expect(String(fake.warn.mock.calls[0]?.[0])).not.toContain("Aspirin");
    expect(String(fake.warn.mock.calls[0]?.[0])).not.toContain(ASPIRIN.smiles);
    expect(await store.load()).toEqual(doc);
  });

  it("clear persists the empty schema-version-1 document using the injected clock", async () => {
    const fake = fakeTauri({ now: () => T1 });
    fake.files.set("/app/search-cache.json", JSON.stringify(validDoc()));
    const store = createSearchCacheStore(fake.deps);

    const cleared = await store.clear();

    expect(cleared).toEqual({ schema_version: 1, updated_at: T1, recent: [], starred: [] });
    expect(JSON.parse(fake.files.get("/app/search-cache.json") ?? "null")).toEqual(cleared);
  });
});

describe("searchCacheStore browser fallback", () => {
  it("keeps the cache in memory without touching the filesystem", async () => {
    const fake = fakeTauri({ isTauri: () => false });
    const store = createSearchCacheStore(fake.deps);
    const starred = setSearchCacheStarred(validDoc(), ASPIRIN, true, "aspirin", T1);

    expect(await store.load()).toEqual(emptySearchCache(new Date(0)));
    await store.save(starred);
    expect(await store.load()).toEqual(starred);
    expect(fake.ops).toEqual([]);

    const cleared = await store.clear();
    expect(cleared.recent).toEqual([]);
    expect(cleared.starred).toEqual([]);
    expect(await store.load()).toEqual(cleared);
    expect(fake.ops).toEqual([]);
  });
});

describe("searchCacheStore default wiring", () => {
  it("uses the Tauri app-data search-cache.json path and no legacy directory", async () => {
    const source = await import("node:fs").then((fs) =>
      fs.readFileSync(new URL("./searchCacheStore.ts", import.meta.url), "utf8"),
    );

    expect(source).toContain("SEARCH_CACHE_FILE_NAME");
    expect(source).toContain("appDataDir");
    expect(source).toContain("rename");
    expect(source).toContain(".tmp");
    expect(source).not.toContain("ChemistryDraw");
  });
});
