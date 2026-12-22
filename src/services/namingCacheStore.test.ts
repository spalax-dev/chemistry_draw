import { describe, expect, it, vi } from "vitest";

import {
  emptyNamingCache,
  updateNamingCache,
  type NamingCacheDocument,
  type NamingCacheEntry,
} from "../core/namingCache";
import { createNamingCacheStore, type NamingCacheStoreDeps } from "./namingCacheStore";

const T0 = "2026-12-22T12:00:00.000Z";
const T1 = "2026-12-22T12:05:00.000Z";
const ASPIRIN_IDENTITY = "smiles:CC(=O)Oc1ccccc1C(=O)O";

const ENTRY: NamingCacheEntry = {
  identity: ASPIRIN_IDENTITY,
  name: "Aspirin",
  cached_at: T0,
};

function validDoc(overrides: Partial<NamingCacheDocument> = {}): NamingCacheDocument {
  return {
    schema_version: 1,
    updated_at: T0,
    entries: [ENTRY],
    ...overrides,
  };
}

interface FakeTauri {
  files: Map<string, string>;
  ops: string[];
  deps: NamingCacheStoreDeps;
  warn: ReturnType<typeof vi.fn>;
  setRenameError: (error: Error | null) => void;
  setReadError: (error: Error | null) => void;
}

function fakeTauri(overrides: Partial<NamingCacheStoreDeps> = {}): FakeTauri {
  const files = new Map<string, string>();
  const ops: string[] = [];
  const warn = vi.fn();
  let renameError: Error | null = null;
  let readError: Error | null = null;
  const deps: NamingCacheStoreDeps = {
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

describe("namingCacheStore app-data persistence", () => {
  it("reads and parses <appDataDir>/naming-cache.json", async () => {
    const fake = fakeTauri();
    fake.files.set("/app/naming-cache.json", JSON.stringify(validDoc()));
    const store = createNamingCacheStore(fake.deps);

    const loaded = await store.load();

    expect(loaded).toEqual(validDoc());
    expect(fake.ops).toContain("read:/app/naming-cache.json");
  });

  it("returns an empty cache when the file is missing, corrupt, wrong-schema or oversized", async () => {
    for (const raw of [
      undefined,
      "{broken",
      JSON.stringify({ schema_version: 2, updated_at: T0, entries: [] }),
      JSON.stringify({
        schema_version: 1,
        updated_at: T0,
        entries: [],
        padding: "x".repeat(262144),
      }),
    ]) {
      const fake = fakeTauri();
      if (raw !== undefined) fake.files.set("/app/naming-cache.json", raw);
      const store = createNamingCacheStore(fake.deps);

      const loaded = await store.load();

      expect(loaded.schema_version).toBe(1);
      expect(loaded.entries).toEqual([]);
    }
  });

  it("returns an empty cache when reading throws", async () => {
    const fake = fakeTauri();
    fake.setReadError(new Error("permission denied"));
    const store = createNamingCacheStore(fake.deps);

    expect(await store.load()).toEqual(emptyNamingCache(new Date(0)));
  });

  it("writes atomically through a temporary file renamed over the cache path", async () => {
    const fake = fakeTauri();
    const store = createNamingCacheStore(fake.deps);

    await store.save(validDoc());

    expect(fake.ops).toEqual([
      "mkdir:/app",
      "write:/app/naming-cache.json.tmp",
      "rename:/app/naming-cache.json.tmp->/app/naming-cache.json",
    ]);
    expect(fake.files.has("/app/naming-cache.json.tmp")).toBe(false);
    expect(JSON.parse(fake.files.get("/app/naming-cache.json") ?? "null")).toEqual(validDoc());
  });

  it("bounds what it writes to schema-1 limits", async () => {
    const fake = fakeTauri();
    const store = createNamingCacheStore(fake.deps);
    const huge = validDoc({
      entries: Array.from({ length: 230 }, (_, index) => ({
        identity: `smiles:${"C".repeat(2 + (index % 50))}${index}`,
        name: `Name ${index}`,
        cached_at: new Date(Date.parse(T0) + index * 1000).toISOString(),
      })),
    });

    await store.save(huge);

    const written = JSON.parse(
      fake.files.get("/app/naming-cache.json") ?? "null",
    ) as NamingCacheDocument;
    expect(written.entries).toHaveLength(200);
    expect(written.entries[0]?.name).toBe("Name 229");
  });

  it("degrades to an in-memory session cache when the atomic write fails", async () => {
    const fake = fakeTauri();
    fake.setRenameError(new Error("disk full"));
    const store = createNamingCacheStore(fake.deps);
    const doc = validDoc();

    await expect(store.save(doc)).resolves.toBeUndefined();

    expect(fake.files.has("/app/naming-cache.json")).toBe(false);
    expect(fake.warn).toHaveBeenCalledTimes(1);
    const warning = String(fake.warn.mock.calls[0]?.[0]);
    expect(warning).not.toContain("Aspirin");
    expect(warning).not.toContain(ASPIRIN_IDENTITY);
    expect(warning).not.toContain("smiles");
    expect(warning).not.toContain("/app");
    expect(await store.load()).toEqual(doc);
  });

  it("clear persists an empty schema-version-1 document using the injected clock", async () => {
    const fake = fakeTauri({ now: () => T1 });
    fake.files.set("/app/naming-cache.json", JSON.stringify(validDoc()));
    const store = createNamingCacheStore(fake.deps);

    const cleared = await store.clear();

    expect(cleared).toEqual({ schema_version: 1, updated_at: T1, entries: [] });
    expect(JSON.parse(fake.files.get("/app/naming-cache.json") ?? "null")).toEqual(cleared);
  });
});

describe("namingCacheStore browser fallback", () => {
  it("keeps the cache in memory without touching the filesystem", async () => {
    const fake = fakeTauri({ isTauri: () => false });
    const store = createNamingCacheStore(fake.deps);
    const updated = updateNamingCache(validDoc(), "smiles:CCN", null, T1);

    expect(await store.load()).toEqual(emptyNamingCache(new Date(0)));
    await store.save(updated);
    expect(await store.load()).toEqual(updated);
    expect(fake.ops).toEqual([]);

    const cleared = await store.clear();
    expect(cleared.entries).toEqual([]);
    expect(await store.load()).toEqual(cleared);
    expect(fake.ops).toEqual([]);
  });

  it("uses the app-data naming-cache.json path with no legacy migration", async () => {
    const source = await import("node:fs").then((fs) =>
      fs.readFileSync(new URL("./namingCacheStore.ts", import.meta.url), "utf8"),
    );

    expect(source).toContain("TAB_NAMING_CACHE_FILE_NAME");
    expect(source).toContain("appDataDir");
    expect(source).toContain("rename");
    expect(source).toContain(".tmp");
    expect(source).not.toContain("ChemistryDraw");
    expect(source).not.toContain("localStorage");
  });
});
