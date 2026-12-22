import { describe, expect, it } from "vitest";

import {
  TAB_NAMING_CACHE_FILE_NAME,
  TAB_NAMING_CACHE_MAX_BYTES,
  TAB_NAMING_CACHE_MAX_ENTRIES,
  TAB_NAMING_CACHE_SCHEMA_VERSION,
  TAB_NAMING_IDENTITY_MAX_CHARS,
  TAB_NAMING_NAME_MAX_CHARS,
  emptyNamingCache,
  lookupNamingCache,
  parseNamingCache,
  serializeNamingCache,
  updateNamingCache,
  type NamingCacheDocument,
  type NamingCacheEntry,
} from "./namingCache";

const T0 = "2026-12-22T12:00:00.000Z";
const T1 = "2026-12-22T12:05:00.000Z";
const T2 = "2026-12-22T12:10:00.000Z";

const ASPIRIN_IDENTITY = "smiles:CC(=O)Oc1ccccc1C(=O)O";
const CAFFEINE_IDENTITY = "smiles:CN1C=NC2=C1C(=O)N(C)C(=O)N2C";

function entry(overrides: Partial<NamingCacheEntry> = {}): NamingCacheEntry {
  return {
    identity: ASPIRIN_IDENTITY,
    name: "Aspirin",
    cached_at: T0,
    ...overrides,
  };
}

function doc(overrides: Partial<NamingCacheDocument> = {}): NamingCacheDocument {
  return {
    schema_version: 1,
    updated_at: T0,
    entries: [entry()],
    ...overrides,
  };
}

function utf8Size(text: string): number {
  return new TextEncoder().encode(text).length;
}

describe("naming cache contract constants", () => {
  it("pins the documented schema, file name, caps and bounds", () => {
    expect(TAB_NAMING_CACHE_SCHEMA_VERSION).toBe(1);
    expect(TAB_NAMING_CACHE_FILE_NAME).toBe("naming-cache.json");
    expect(TAB_NAMING_CACHE_MAX_ENTRIES).toBe(200);
    expect(TAB_NAMING_CACHE_MAX_BYTES).toBe(262144);
    expect(TAB_NAMING_IDENTITY_MAX_CHARS).toBe(4096);
    expect(TAB_NAMING_NAME_MAX_CHARS).toBe(256);
  });
});

describe("naming cache parse and serialize", () => {
  it("builds an empty schema-version-1 document with the supplied write time", () => {
    expect(emptyNamingCache(T1)).toEqual({
      schema_version: 1,
      updated_at: T1,
      entries: [],
    });
  });

  it("round-trips positive and negative entries", () => {
    const input = doc({
      updated_at: T2,
      entries: [
        entry({ identity: CAFFEINE_IDENTITY, name: "Caffeine", cached_at: T2 }),
        entry({ identity: "smiles:CCN", name: null, cached_at: T1 }),
        entry({ cached_at: T0 }),
      ],
    });

    expect(parseNamingCache(serializeNamingCache(input))).toEqual(input);
  });

  it("stores only normalized schema-1 fields and drops extra properties", () => {
    const raw = JSON.stringify({
      schema_version: 1,
      updated_at: T1,
      entries: [
        {
          ...entry(),
          ket: '{"root":{"nodes":[]}}',
          path: "/tmp/secret.ket",
          image: "data:image/png;base64,AAAA",
          name: "  Aspirin  ",
        },
      ],
    });

    const parsed = parseNamingCache(raw);
    const serialized = JSON.parse(serializeNamingCache(parsed)) as NamingCacheDocument;

    expect(serialized.entries).toEqual([entry()]);
    expect(serialized.entries[0]).not.toHaveProperty("ket");
    expect(serialized.entries[0]).not.toHaveProperty("path");
    expect(serialized.entries[0]).not.toHaveProperty("image");
  });

  it("degrades to an empty cache for missing, malformed, wrong-schema or oversized input", () => {
    const oversized = JSON.stringify({
      schema_version: 1,
      updated_at: T0,
      entries: [],
      padding: "x".repeat(TAB_NAMING_CACHE_MAX_BYTES),
    });

    for (const raw of [
      null,
      undefined,
      "",
      "{broken",
      "[]",
      "null",
      JSON.stringify({ schema_version: 2, updated_at: T0, entries: [] }),
      JSON.stringify({ schema_version: 1, updated_at: "not-a-date", entries: [] }),
      JSON.stringify({ schema_version: 1, updated_at: T0, entries: {} }),
      oversized,
    ]) {
      expect(parseNamingCache(raw)).toEqual({
        schema_version: 1,
        updated_at: new Date(0).toISOString(),
        entries: [],
      });
    }
  });

  it("drops malformed entries, normalizes caps, dedupes by identity and sorts newest first", () => {
    const raw = JSON.stringify({
      schema_version: 1,
      updated_at: T1,
      entries: [
        entry({ identity: "not-an-identity", cached_at: T2 }),
        entry({ identity: "smiles:CCO", name: "", cached_at: T2 }),
        { identity: "smiles:CCC", name: 42, cached_at: T2 },
        entry({ identity: "smiles:CCN", name: "Amine", cached_at: "bad-date" }),
        entry({ identity: ASPIRIN_IDENTITY, name: "Old Aspirin", cached_at: T0 }),
        entry({ identity: CAFFEINE_IDENTITY, name: "Caffeine", cached_at: T2 }),
        entry({
          identity: "smiles:CCCl",
          name: `  ${"n".repeat(TAB_NAMING_NAME_MAX_CHARS + 20)}  `,
          cached_at: T1,
        }),
        entry({ identity: "smiles:CCBr", name: null, cached_at: T1 }),
        "not an object",
      ],
    });

    const parsed = parseNamingCache(raw);

    expect(parsed.entries.map((item) => item.identity)).toEqual([
      CAFFEINE_IDENTITY,
      "smiles:CCCl",
      "smiles:CCBr",
      ASPIRIN_IDENTITY,
    ]);
    expect(parsed.entries.map((item) => item.name)).toEqual([
      "Caffeine",
      "n".repeat(TAB_NAMING_NAME_MAX_CHARS),
      null,
      "Old Aspirin",
    ]);
  });

  it("caps parsed entries at 200", () => {
    const entries = Array.from({ length: 230 }, (_, index) =>
      entry({
        identity: `smiles:${"C".repeat(index + 1)}`,
        name: `Name ${index}`,
        cached_at: new Date(Date.parse(T0) + index * 1000).toISOString(),
      }),
    );

    const parsed = parseNamingCache(JSON.stringify({ schema_version: 1, updated_at: T1, entries }));

    expect(parsed.entries).toHaveLength(200);
    expect(parsed.entries[0]?.identity).toBe(`smiles:${"C".repeat(230)}`);
    expect(parsed.entries[parsed.entries.length - 1]?.identity).toBe(`smiles:${"C".repeat(31)}`);
  });

  it("evicts oldest entries until the serialized file fits the 262,144-byte cap", () => {
    const longIdentity = `smiles:${"C".repeat(TAB_NAMING_IDENTITY_MAX_CHARS - "smiles:".length)}`;
    const entries = Array.from({ length: TAB_NAMING_CACHE_MAX_ENTRIES }, (_, index) =>
      entry({
        identity: longIdentity,
        name: `${index}-${"n".repeat(TAB_NAMING_NAME_MAX_CHARS - String(index).length - 1)}`,
        cached_at: new Date(Date.parse(T0) + index * 1000).toISOString(),
      }),
    );

    // The same identity dedupes to one entry; build unique identities that fit
    // within the 4096-character identity cap while still overflowing the byte cap.
    const uniqueEntries = Array.from({ length: TAB_NAMING_CACHE_MAX_ENTRIES }, (_, index) => {
      const suffix = String(index).padStart(4, "0");
      return entry({
        identity: `smiles:${"C".repeat(TAB_NAMING_IDENTITY_MAX_CHARS - "smiles:".length - 4)}${suffix}`,
        name: `${index}-${"n".repeat(TAB_NAMING_NAME_MAX_CHARS - String(index).length - 1)}`,
        cached_at: new Date(Date.parse(T0) + index * 1000).toISOString(),
      });
    });

    const text = serializeNamingCache(doc({ updated_at: T2, entries: uniqueEntries }));
    const parsed = JSON.parse(text) as NamingCacheDocument;

    expect(utf8Size(text)).toBeLessThanOrEqual(TAB_NAMING_CACHE_MAX_BYTES);
    expect(parsed.entries.length).toBeGreaterThan(0);
    expect(parsed.entries.length).toBeLessThan(TAB_NAMING_CACHE_MAX_ENTRIES);
    expect(parsed.entries[0]?.cached_at).toBe(uniqueEntries[uniqueEntries.length - 1]?.cached_at);
    expect(entries.length).toBe(TAB_NAMING_CACHE_MAX_ENTRIES);
  });
});

describe("naming cache lookup and updates", () => {
  it("looks up positive, negative and missing identities exactly", () => {
    const cache = doc({
      entries: [
        entry({ identity: ASPIRIN_IDENTITY, name: "Aspirin" }),
        entry({ identity: "smiles:CCN", name: null }),
      ],
    });

    expect(lookupNamingCache(cache, ASPIRIN_IDENTITY)).toEqual({
      state: "positive",
      name: "Aspirin",
    });
    expect(lookupNamingCache(cache, ` ${ASPIRIN_IDENTITY} `)).toEqual({
      state: "positive",
      name: "Aspirin",
    });
    expect(lookupNamingCache(cache, "smiles:CCN")).toEqual({ state: "negative" });
    expect(lookupNamingCache(cache, "smiles:CCO")).toEqual({ state: "miss" });
    expect(lookupNamingCache(cache, "not-an-identity")).toEqual({ state: "miss" });
  });

  it("stores a positive result newest first and dedupes by identity", () => {
    const first = updateNamingCache(emptyNamingCache(T0), ASPIRIN_IDENTITY, "Aspirin", T1);
    const second = updateNamingCache(first, CAFFEINE_IDENTITY, "Caffeine", T2);
    const updated = updateNamingCache(second, ASPIRIN_IDENTITY, "Aspirin (updated)", T2);

    expect(updated).toEqual({
      schema_version: 1,
      updated_at: T2,
      entries: [
        entry({ identity: ASPIRIN_IDENTITY, name: "Aspirin (updated)", cached_at: T2 }),
        entry({ identity: CAFFEINE_IDENTITY, name: "Caffeine", cached_at: T2 }),
      ],
    });
  });

  it("stores a completed no-match lookup as a negative entry", () => {
    const next = updateNamingCache(emptyNamingCache(T0), "smiles:CCN", null, T1);

    expect(next.entries).toEqual([{ identity: "smiles:CCN", name: null, cached_at: T1 }]);
    expect(lookupNamingCache(next, "smiles:CCN")).toEqual({ state: "negative" });
  });

  it("ignores invalid identities and blank names without mutating the input", () => {
    const cache = doc();
    const snapshot = structuredClone(cache);

    expect(updateNamingCache(cache, "not-an-identity", "Name", T1)).toEqual(cache);
    expect(updateNamingCache(cache, "smiles:CCO", "   ", T1)).toEqual(cache);
    expect(cache).toEqual(snapshot);
  });

  it("caps updates at 200 entries newest first", () => {
    let cache = emptyNamingCache(T0);
    for (let index = 0; index < 205; index += 1) {
      const identity = `smiles:${"C".repeat(2 + (index % 50))}${index}`;
      cache = updateNamingCache(
        cache,
        identity,
        `Name ${index}`,
        new Date(Date.parse(T0) + index * 1000).toISOString(),
      );
    }

    expect(cache.entries).toHaveLength(TAB_NAMING_CACHE_MAX_ENTRIES);
    expect(cache.entries[0]?.name).toBe("Name 204");
    expect(cache.entries.some((item) => item.name === "Name 0")).toBe(false);
  });
});
