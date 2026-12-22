import { describe, expect, it } from "vitest";

import {
  SEARCH_CACHE_FILE_NAME,
  SEARCH_CACHE_MAX_ALIAS_CHARS,
  SEARCH_CACHE_MAX_ALIASES,
  SEARCH_CACHE_MAX_BYTES,
  SEARCH_CACHE_MAX_FORMULA_CHARS,
  SEARCH_CACHE_MAX_IUPAC_CHARS,
  SEARCH_CACHE_MAX_NAME_CHARS,
  SEARCH_CACHE_MAX_RECENT,
  SEARCH_CACHE_MAX_SMILES_CHARS,
  SEARCH_CACHE_MAX_STARRED,
  SEARCH_CACHE_SCHEMA_VERSION,
  clearSearchCache,
  emptySearchCache,
  isSearchResultStarred,
  parseSearchCache,
  serializeSearchCache,
  setSearchCacheStarred,
  updateSearchCacheRecent,
  type SearchCacheCandidate,
  type SearchCacheDocument,
  type SearchCacheEntry,
} from "./searchCache";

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

const CAFFEINE: SearchCacheCandidate = {
  source: "pubchem",
  id: "2519",
  name: "Caffeine",
  aliases: ["1,3,7-trimethylxanthine"],
  smiles: "CN1C=NC2=C1C(=O)N(C)C(=O)N2C",
  inchikey: "RYYVLZVUVIJVGH-UHFFFAOYSA-N",
  molecular_formula: "C8H10N4O2",
  molecular_weight: 194.19,
  iupac_name: "1,3,7-trimethylpurine-2,6-dione",
};

function entry(
  overrides: Partial<SearchCacheEntry> & Partial<SearchCacheCandidate> = {},
): SearchCacheEntry {
  const base = overrides.name === "Caffeine" ? CAFFEINE : ASPIRIN;
  const source = overrides.source ?? base.source;
  const id = overrides.id ?? base.id;
  const inchikey = overrides.inchikey === undefined ? base.inchikey : overrides.inchikey;
  const identity =
    inchikey !== null && inchikey !== undefined
      ? `inchikey:${inchikey.toUpperCase()}`
      : `${source}:${id}`;
  return {
    source: "pubchem",
    id,
    name: overrides.name ?? base.name,
    aliases: [...(overrides.aliases ?? base.aliases ?? [])],
    smiles: overrides.smiles ?? base.smiles ?? "",
    inchikey: inchikey ?? null,
    identity: overrides.identity ?? identity,
    molecular_formula: overrides.molecular_formula ?? base.molecular_formula ?? null,
    molecular_weight: overrides.molecular_weight ?? base.molecular_weight ?? null,
    iupac_name: overrides.iupac_name ?? base.iupac_name ?? null,
    cached_at: overrides.cached_at ?? T0,
  };
}

function doc(overrides: Partial<SearchCacheDocument> = {}): SearchCacheDocument {
  return {
    schema_version: 1,
    updated_at: T0,
    recent: [],
    starred: [],
    ...overrides,
  };
}

function utf8Size(text: string): number {
  return new TextEncoder().encode(text).length;
}

describe("search cache contract constants", () => {
  it("pins the documented schema, file name, caps and bounds", () => {
    expect(SEARCH_CACHE_SCHEMA_VERSION).toBe(1);
    expect(SEARCH_CACHE_FILE_NAME).toBe("search-cache.json");
    expect(SEARCH_CACHE_MAX_RECENT).toBe(20);
    expect(SEARCH_CACHE_MAX_STARRED).toBe(50);
    expect(SEARCH_CACHE_MAX_BYTES).toBe(524288);
    expect(SEARCH_CACHE_MAX_ALIASES).toBe(8);
    expect(SEARCH_CACHE_MAX_ALIAS_CHARS).toBe(256);
    expect(SEARCH_CACHE_MAX_NAME_CHARS).toBe(256);
    expect(SEARCH_CACHE_MAX_SMILES_CHARS).toBe(4096);
    expect(SEARCH_CACHE_MAX_IUPAC_CHARS).toBe(512);
    expect(SEARCH_CACHE_MAX_FORMULA_CHARS).toBe(64);
  });
});

describe("empty and clear search cache", () => {
  it("builds an empty schema-version-1 document", () => {
    expect(emptySearchCache(T0)).toEqual({
      schema_version: 1,
      updated_at: T0,
      recent: [],
      starred: [],
    });
  });

  it("clears both lists and updates the timestamp", () => {
    expect(clearSearchCache(T1)).toEqual({
      schema_version: 1,
      updated_at: T1,
      recent: [],
      starred: [],
    });
  });
});

describe("search cache parse and serialize", () => {
  it("round-trips a schema-version-1 document", () => {
    const input = doc({
      updated_at: T1,
      recent: [entry({ aliases: ["acetylsalicylic acid", "aspirin"] })],
      starred: [entry({ name: "Caffeine" })],
    });

    const parsed = parseSearchCache(serializeSearchCache(input));

    expect(parsed).toEqual(input);
  });

  it("stores only normalized online fields and never UI/placement fields", () => {
    const candidate = {
      ...ASPIRIN,
      ket: '{"root":{}}',
      cached: true,
      cache_bucket: "recent",
      starred: true,
      extra: "ignored",
    } as unknown as SearchCacheCandidate;

    const updated = updateSearchCacheRecent(doc(), candidate, "aspirin", T0);
    const raw = serializeSearchCache(updated);
    const stored = (JSON.parse(raw) as SearchCacheDocument).recent[0];

    expect(stored).not.toHaveProperty("ket");
    expect(stored).not.toHaveProperty("cached");
    expect(stored).not.toHaveProperty("cache_bucket");
    expect(stored).not.toHaveProperty("starred");
    expect(stored).not.toHaveProperty("extra");
    expect(JSON.parse(raw)).toMatchObject({ schema_version: 1 });
  });

  it("returns an empty cache for missing, malformed, wrong-schema or oversized input", () => {
    const wrongSchema = JSON.stringify({
      schema_version: 2,
      updated_at: T0,
      recent: [],
      starred: [],
    });
    const missingLists = JSON.stringify({ schema_version: 1, updated_at: T0 });
    const oversized = JSON.stringify({
      schema_version: 1,
      updated_at: T0,
      recent: [],
      starred: [],
      padding: "x".repeat(SEARCH_CACHE_MAX_BYTES),
    });

    for (const raw of [
      null,
      undefined,
      "",
      "{not json",
      "[]",
      "null",
      wrongSchema,
      missingLists,
      oversized,
    ]) {
      const parsed = parseSearchCache(raw);
      expect(parsed.schema_version).toBe(1);
      expect(parsed.recent).toEqual([]);
      expect(parsed.starred).toEqual([]);
    }
  });

  it("drops malformed entries and keeps valid ones", () => {
    const valid = entry();
    const raw = JSON.stringify({
      schema_version: 1,
      updated_at: T0,
      recent: [
        valid,
        { ...valid, id: "1", smiles: "" },
        { ...valid, id: "2", source: "library", identity: "library:x" },
        { ...valid, id: "3", cached_at: "not-a-date" },
        { ...valid, id: "4", name: "" },
        "not an object",
      ],
      starred: [{ ...entry({ name: "Caffeine" }), cached_at: T1 }],
    });

    const parsed = parseSearchCache(raw);

    expect(parsed.recent).toHaveLength(1);
    expect(parsed.recent[0]?.id).toBe(valid.id);
    expect(parsed.starred).toHaveLength(1);
  });

  it("caps aliases, string fields, invalid InChIKey fallback and identity derivation", () => {
    const aliases = Array.from({ length: 12 }, (_, index) => `${index}-${"a".repeat(300)}`);
    const raw = JSON.stringify({
      schema_version: 1,
      updated_at: T0,
      recent: [
        entry({
          id: "297",
          name: "n".repeat(400),
          aliases,
          smiles: "s".repeat(5000),
          inchikey: "bad-key",
          identity: "inchikey:BAD",
          iupac_name: "i".repeat(700),
          molecular_formula: "f".repeat(100),
          molecular_weight: Number.NaN,
        }),
      ],
      starred: [],
    });

    const stored = parseSearchCache(raw).recent[0];

    expect(stored).toBeDefined();
    if (stored === undefined) return;
    expect(stored.name).toHaveLength(SEARCH_CACHE_MAX_NAME_CHARS);
    expect(stored.aliases).toHaveLength(SEARCH_CACHE_MAX_ALIASES);
    expect(stored.aliases.every((alias) => alias.length <= SEARCH_CACHE_MAX_ALIAS_CHARS)).toBe(
      true,
    );
    expect(stored.smiles).toHaveLength(SEARCH_CACHE_MAX_SMILES_CHARS);
    expect(stored.iupac_name).toHaveLength(SEARCH_CACHE_MAX_IUPAC_CHARS);
    expect(stored.molecular_formula).toHaveLength(SEARCH_CACHE_MAX_FORMULA_CHARS);
    expect(stored.inchikey).toBeNull();
    expect(stored.identity).toBe("pubchem:297");
    expect(stored.molecular_weight).toBeNull();
  });

  it("caps both lists and dedupes by identity keeping the first entry", () => {
    const recent = Array.from({ length: 24 }, (_, index) =>
      entry({ id: `r${index}`, inchikey: null, name: `Recent ${index}`, cached_at: T0 }),
    );
    recent.splice(
      1,
      0,
      entry({ id: "r0", inchikey: null, name: "Duplicate recent", cached_at: T0 }),
    );
    const starred = Array.from({ length: 60 }, (_, index) =>
      entry({ id: `s${index}`, inchikey: null, name: `Starred ${index}`, cached_at: T0 }),
    );

    const parsed = parseSearchCache(serializeSearchCache(doc({ recent, starred })));

    expect(parsed.recent).toHaveLength(SEARCH_CACHE_MAX_RECENT);
    expect(parsed.starred).toHaveLength(SEARCH_CACHE_MAX_STARRED);
    expect(parsed.recent[0]?.id).toBe("r0");
    expect(parsed.recent[0]?.name).toBe("Recent 0");
    expect(parsed.recent.filter((item) => item.id === "r0")).toHaveLength(1);
    expect(parsed.recent[SEARCH_CACHE_MAX_RECENT - 1]?.id).toBe("r19");
    expect(parsed.starred[0]?.id).toBe("s0");
  });

  it("trims the oldest entries until the serialized file fits 524,288 bytes", () => {
    const base = Date.parse(T0);
    const recent = Array.from({ length: 20 }, (_, index) =>
      entry({
        id: `recent-${index}`,
        inchikey: null,
        name: `Recent ${index}`,
        aliases: Array.from({ length: 8 }, (_, alias) => `${alias}${"\u0001".repeat(255)}`),
        smiles: "C".repeat(4096),
        iupac_name: "i".repeat(512),
        molecular_formula: "C".repeat(64),
        cached_at: new Date(base + (100 - index) * 1000).toISOString(),
      }),
    );
    const starred = Array.from({ length: 50 }, (_, index) =>
      entry({
        id: `starred-${index}`,
        inchikey: null,
        name: `Starred ${index}`,
        aliases: Array.from({ length: 8 }, (_, alias) => `${alias}${"\u0001".repeat(255)}`),
        smiles: "C".repeat(4096),
        iupac_name: "i".repeat(512),
        molecular_formula: "C".repeat(64),
        cached_at: new Date(base + (50 - index) * 1000).toISOString(),
      }),
    );

    const text = serializeSearchCache(doc({ recent, starred }));
    const parsed = parseSearchCache(text);

    expect(utf8Size(text)).toBeLessThanOrEqual(SEARCH_CACHE_MAX_BYTES);
    expect(parsed.recent.length + parsed.starred.length).toBeLessThan(70);
    expect(parsed.recent[0]?.id).toBe("recent-0");
    expect(parsed.starred[0]?.id).toBe("starred-0");
    expect(parsed.starred.map((item) => item.id)).not.toContain("starred-49");
  });
});

describe("updateSearchCacheRecent", () => {
  it("prepends a placed online result, sets cached_at/updated_at and keeps the query alias", () => {
    const next = updateSearchCacheRecent(doc(), ASPIRIN, "  aspirin  ", T0);

    expect(next.updated_at).toBe(T0);
    expect(next.recent).toHaveLength(1);
    expect(next.recent[0]).toMatchObject({
      id: "2244",
      name: "Aspirin",
      cached_at: T0,
      identity: "inchikey:BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
    });
    expect(next.recent[0]?.aliases).toContain("aspirin");
    expect(next.starred).toEqual([]);
  });

  it("moves an existing identity to the front and updates cached_at", () => {
    const previous = doc({
      recent: [entry({ name: "Caffeine" }), entry({ cached_at: T0 })],
    });

    const next = updateSearchCacheRecent(previous, ASPIRIN, "aspirin", T1);

    expect(next.recent.map((item) => item.id)).toEqual(["2244", "2519"]);
    expect(next.recent[0]?.cached_at).toBe(T1);
    expect(previous.recent[0]?.id).toBe("2519");
  });

  it("caps recent at 20 entries and aliases at 8 entries of 256 characters", () => {
    const recent = Array.from({ length: 20 }, (_, index) =>
      entry({
        id: `p${index}`,
        inchikey: null,
        name: `Molecule ${index}`,
        cached_at: T0,
      }),
    );
    const candidate: SearchCacheCandidate = {
      ...CAFFEINE,
      aliases: Array.from({ length: 8 }, (_, index) => `alias-${index}-${"x".repeat(260)}`),
    };

    const next = updateSearchCacheRecent(doc({ recent }), candidate, "q".repeat(300), T1);

    expect(next.recent).toHaveLength(SEARCH_CACHE_MAX_RECENT);
    expect(next.recent[0]?.id).toBe("2519");
    expect(next.recent[SEARCH_CACHE_MAX_RECENT - 1]?.id).toBe("p18");
    const aliases = next.recent[0]?.aliases ?? [];
    expect(aliases).toHaveLength(SEARCH_CACHE_MAX_ALIASES);
    expect(aliases.every((alias) => alias.length <= SEARCH_CACHE_MAX_ALIAS_CHARS)).toBe(true);
    expect(aliases).toContain("q".repeat(SEARCH_CACHE_MAX_ALIAS_CHARS));
  });

  it("ignores library results and results without usable SMILES without mutating input", () => {
    const previous = doc({ recent: [entry()] });

    const library = updateSearchCacheRecent(previous, { ...ASPIRIN, source: "library" }, "x", T1);
    const noSmiles = updateSearchCacheRecent(previous, { ...ASPIRIN, smiles: "   " }, "x", T1);

    expect(library).toEqual(previous);
    expect(noSmiles).toEqual(previous);
    expect(previous.recent).toHaveLength(1);
  });
});

describe("setSearchCacheStarred", () => {
  it("stars an online result in starred only, without adding it to recent", () => {
    const next = setSearchCacheStarred(doc({ recent: [entry()] }), CAFFEINE, true, " caff ", T1);

    expect(next.updated_at).toBe(T1);
    expect(next.recent.map((item) => item.id)).toEqual(["2244"]);
    expect(next.starred).toHaveLength(1);
    expect(next.starred[0]).toMatchObject({ id: "2519", cached_at: T1 });
    expect(next.starred[0]?.aliases).toContain("caff");
  });

  it("unstars by removing only from starred and leaves recent untouched", () => {
    const starredEntry = entry({ name: "Caffeine", cached_at: T0 });
    const previous = doc({ recent: [entry()], starred: [starredEntry] });

    const next = setSearchCacheStarred(previous, CAFFEINE, false, "caffeine", T1);

    expect(next.starred).toEqual([]);
    expect(next.recent).toEqual(previous.recent);
    expect(previous.starred).toHaveLength(1);
  });

  it("keeps at most 50 starred entries, newest first", () => {
    const starred = Array.from({ length: 50 }, (_, index) =>
      entry({ id: `s${index}`, inchikey: null, name: `Star ${index}`, cached_at: T0 }),
    );

    const next = setSearchCacheStarred(doc({ starred }), CAFFEINE, true, "caffeine", T1);

    expect(next.starred).toHaveLength(SEARCH_CACHE_MAX_STARRED);
    expect(next.starred[0]?.id).toBe("2519");
    expect(next.starred[SEARCH_CACHE_MAX_STARRED - 1]?.id).toBe("s48");
  });

  it("ignores library results", () => {
    const previous = doc();
    expect(
      setSearchCacheStarred(previous, { ...ASPIRIN, source: "library" }, true, "x", T1),
    ).toEqual(previous);
  });
});

describe("isSearchResultStarred", () => {
  it("checks the starred bucket by canonical identity", () => {
    const cache = doc({ starred: [entry({ name: "Caffeine" })] });

    expect(isSearchResultStarred(cache, "inchikey:RYYVLZVUVIJVGH-UHFFFAOYSA-N")).toBe(true);
    expect(isSearchResultStarred(cache, "inchikey:BSYNRYMUTXBXSQ-UHFFFAOYSA-N")).toBe(false);
  });
});
