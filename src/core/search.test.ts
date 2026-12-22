import { describe, expect, it, vi } from "vitest";

import {
  SEARCH_ERROR_MESSAGES,
  SEARCH_MAX_RESULTS,
  SEARCH_QUERY_MAX_CHARS,
  createLibrarySearchIndex,
  formatSearchError,
  isUsableSearchResult,
  mergeSearchResults,
  normalizePubChemResults,
  normalizeSearchQuery,
  searchCache,
  searchErrorFor,
  searchLibrary,
  searchLocalFirst,
  searchPreviewSource,
  toLibrarySearchResult,
  toOnlineSearchResult,
  type SearchCacheBucket,
  type SearchClientResult,
  type SearchResult,
} from "./search";
import { emptySearchCache, type SearchCacheDocument, type SearchCacheEntry } from "./searchCache";
import { buildLibraryTemplates } from "./templateLibrary";
import type { LibraryTemplate } from "./templateLibrary";

const T0 = "2026-12-21T12:34:56.000Z";

const ACETIC: LibraryTemplate = {
  id: "acetic-acid",
  name: "Acetic Acid",
  group: "functional-group",
  ket: '{"root":{"nodes":[]}}',
  aliases: ["AcOH", "ethanoic acid"],
};

const BENZENE: LibraryTemplate = {
  id: "benzene",
  name: "Benzene",
  group: "salt-solvent",
  ket: '{"root":{"nodes":[]}}',
};

const ASPIRIN: SearchResult = {
  source: "pubchem",
  id: "2244",
  name: "Aspirin",
  aliases: ["acetylsalicylic acid"],
  smiles: "CC(=O)Oc1ccccc1C(=O)O",
  ket: null,
  inchikey: "BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
  identity: "inchikey:BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
  molecular_formula: "C9H8O4",
  molecular_weight: 180.16,
  iupac_name: "2-acetyloxybenzoic acid",
  cached: false,
  cache_bucket: null,
  starred: false,
};

const CAFFEINE: SearchResult = {
  ...ASPIRIN,
  id: "2519",
  name: "Caffeine",
  aliases: ["1,3,7-trimethylxanthine"],
  smiles: "CN1C=NC2=C1C(=O)N(C)C(=O)N2C",
  inchikey: "RYYVLZVUVIJVGH-UHFFFAOYSA-N",
  identity: "inchikey:RYYVLZVUVIJVGH-UHFFFAOYSA-N",
  molecular_formula: "C8H10N4O2",
  molecular_weight: 194.19,
  iupac_name: "1,3,7-trimethylpurine-2,6-dione",
};

function cacheEntry(
  result: SearchResult,
  overrides: Partial<SearchCacheEntry> = {},
): SearchCacheEntry {
  return {
    source: "pubchem",
    id: result.id,
    name: result.name,
    aliases: [...result.aliases],
    smiles: result.smiles ?? "",
    inchikey: result.inchikey,
    identity: result.identity,
    molecular_formula: result.molecular_formula,
    molecular_weight: result.molecular_weight,
    iupac_name: result.iupac_name,
    cached_at: T0,
    ...overrides,
  };
}

function cacheDoc(overrides: Partial<SearchCacheDocument> = {}): SearchCacheDocument {
  return { ...emptySearchCache(T0), ...overrides };
}

function liveResult(overrides: Partial<SearchResult> = {}): SearchResult {
  return { ...ASPIRIN, aliases: [...ASPIRIN.aliases], ...overrides };
}

describe("search contract constants and query normalization", () => {
  it("pins query and result caps", () => {
    expect(SEARCH_QUERY_MAX_CHARS).toBe(256);
    expect(SEARCH_MAX_RESULTS).toBe(10);
  });

  it("trims the query and keeps inner text", () => {
    expect(normalizeSearchQuery("  acetic  acid  ")).toBe("acetic  acid");
  });

  it("maps error codes to the documented user-safe messages", () => {
    expect(SEARCH_ERROR_MESSAGES.invalid_query).toBe(
      "Enter a search query between 1 and 256 characters.",
    );
    expect(SEARCH_ERROR_MESSAGES.rate_limited).toBe(
      "Too many searches at once. Wait a moment and try again.",
    );
    expect(SEARCH_ERROR_MESSAGES.timeout).toBe("The PubChem search timed out. Try again.");
    expect(SEARCH_ERROR_MESSAGES.unavailable).toBe(
      "PubChem is unreachable. Check your network connection and try again.",
    );
    expect(SEARCH_ERROR_MESSAGES.upstream_error).toBe(
      "PubChem returned an unexpected response. Try again.",
    );
  });

  it("builds normalized search errors and formats the rate-limit retry hint", () => {
    expect(searchErrorFor("rate_limited", 5)).toEqual({
      code: "rate_limited",
      message: SEARCH_ERROR_MESSAGES.rate_limited,
      retry_after_seconds: 5,
    });
    expect(searchErrorFor("rate_limited", -3).retry_after_seconds).toBeNull();
    expect(searchErrorFor("timeout")).toEqual({
      code: "timeout",
      message: SEARCH_ERROR_MESSAGES.timeout,
      retry_after_seconds: null,
    });
    expect(formatSearchError(searchErrorFor("rate_limited", 5))).toMatch(/5 s/);
    expect(formatSearchError(searchErrorFor("timeout"))).toBe(SEARCH_ERROR_MESSAGES.timeout);
  });
});

describe("local library search index", () => {
  it("matches display names and aliases case-insensitively by substring", () => {
    const index = createLibrarySearchIndex([ACETIC, BENZENE]);

    expect(index.search("ACID").map((result) => result.id)).toEqual(["acetic-acid"]);
    expect(index.search("acoh").map((result) => result.id)).toEqual(["acetic-acid"]);
    expect(index.search("  ethanoic  ").map((result) => result.id)).toEqual(["acetic-acid"]);
    expect(index.search("benz").map((result) => result.id)).toEqual(["benzene"]);
  });

  it("ranks exact name/alias matches before substring matches and keeps input order on ties", () => {
    const library: LibraryTemplate[] = [
      { ...BENZENE, id: "benzene-derivative", name: "Benzene derivative" },
      { ...BENZENE, id: "benzene", name: "Benzene" },
    ];

    const results = createLibrarySearchIndex(library).search("benzene");

    expect(results.map((result) => result.id)).toEqual(["benzene", "benzene-derivative"]);
  });

  it("ignores empty queries and skips unusable entries without a KET", () => {
    const library: LibraryTemplate[] = [
      { ...ACETIC, id: "empty-ket", name: "Acetic empty", ket: "   " },
      ACETIC,
    ];

    expect(searchLibrary(library, "   ")).toEqual([]);
    expect(searchLibrary(library, "acetic").map((result) => result.id)).toEqual(["acetic-acid"]);
  });

  it("returns normalized usable library results with fallback identity", () => {
    const [result] = searchLibrary([ACETIC], "acetic");

    expect(result).toEqual({
      source: "library",
      id: "acetic-acid",
      name: "Acetic Acid",
      aliases: ["AcOH", "ethanoic acid"],
      smiles: null,
      ket: ACETIC.ket,
      inchikey: null,
      identity: "library:acetic-acid",
      molecular_formula: null,
      molecular_weight: null,
      iupac_name: null,
      cached: false,
      cache_bucket: null,
      starred: false,
    });
  });

  it("uses a provided InChIKey for library identity when present", () => {
    const [result] = searchLibrary(
      [{ ...ACETIC, inchikey: "QTBSBXVTEAMEQO-UHFFFAOYSA-N" }],
      "acetic",
    );

    expect(result?.identity).toBe("inchikey:QTBSBXVTEAMEQO-UHFFFAOYSA-N");
  });

  it("caps library results at 10", () => {
    const library = Array.from({ length: 14 }, (_, index) => ({
      ...ACETIC,
      id: `acid-${index}`,
      name: `Acid ${index}`,
    }));

    expect(searchLibrary(library, "acid")).toHaveLength(SEARCH_MAX_RESULTS);
  });

  it("preserves declared aliases and identity inputs through the template mapper", () => {
    const templates = buildLibraryTemplates([
      {
        name: "Acetic Acid",
        group: "functional-group",
        ket: ACETIC.ket,
        aliases: ["AcOH", " acetic acid ", "ACOH", "ethanoic acid"],
        inchikey: "QTBSBXVTEAMEQO-UHFFFAOYSA-N",
      },
    ]);

    expect(templates[0]?.aliases).toEqual(["AcOH", "ethanoic acid"]);
    expect(templates[0]?.inchikey).toBe("QTBSBXVTEAMEQO-UHFFFAOYSA-N");
  });
});

describe("online result normalization and preview metadata", () => {
  it("normalizes the wire shape with defaults and canonical identity", () => {
    const result = toOnlineSearchResult({
      source: "pubchem",
      id: "2244",
      name: "Aspirin",
      smiles: "CC(=O)Oc1ccccc1C(=O)O",
      inchikey: "bsynrymutxbxsq-uhfffaoysa-n",
    });

    expect(result).toEqual({
      source: "pubchem",
      id: "2244",
      name: "Aspirin",
      aliases: [],
      smiles: "CC(=O)Oc1ccccc1C(=O)O",
      ket: null,
      inchikey: "BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
      identity: "inchikey:BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
      molecular_formula: null,
      molecular_weight: null,
      iupac_name: null,
      cached: false,
      cache_bucket: null,
      starred: false,
    });
  });

  it("marks cached/starred options and derives the source:id fallback", () => {
    const result = toOnlineSearchResult(
      {
        source: "pubchem",
        id: "297",
        name: "Methane",
        smiles: "C",
        inchikey: null,
      },
      { cached: true, cacheBucket: "starred", starred: true },
    );

    expect(result).toMatchObject({
      identity: "pubchem:297",
      cached: true,
      cache_bucket: "starred",
      starred: true,
    });
  });

  it("rejects records without a usable SMILES or a supported source", () => {
    expect(
      toOnlineSearchResult({ source: "pubchem", id: "1", name: "X", smiles: "  " }),
    ).toBeNull();
    expect(toOnlineSearchResult({ source: "library", id: "1", name: "X", smiles: "C" })).toBeNull();
    expect(toOnlineSearchResult({ source: "pubchem", id: "", name: "X", smiles: "C" })).toBeNull();
    expect(toOnlineSearchResult(null)).toBeNull();
  });

  it("filters, dedupes and caps normalized PubChem results", () => {
    const raw = [
      {
        source: "pubchem",
        id: "2244",
        name: "Aspirin",
        smiles: ASPIRIN.smiles,
        inchikey: ASPIRIN.inchikey,
      },
      { source: "pubchem", id: "bad", name: "No SMILES", smiles: "" },
      {
        source: "pubchem",
        id: "2244-dup",
        name: "Aspirin duplicate",
        smiles: ASPIRIN.smiles,
        inchikey: ASPIRIN.inchikey,
        molecular_formula: "C9H8O4",
      },
      ...Array.from({ length: 12 }, (_, index) => ({
        source: "pubchem",
        id: `extra-${index}`,
        name: `Extra ${index}`,
        smiles: "C",
        inchikey: null,
      })),
    ];

    const results = normalizePubChemResults(raw);

    expect(results).toHaveLength(SEARCH_MAX_RESULTS);
    expect(results[0]).toMatchObject({
      id: "2244",
      name: "Aspirin",
      molecular_formula: "C9H8O4",
    });
    expect(results.filter((result) => result.id === "2244")).toHaveLength(1);
  });

  it("selects the structure preview source and usability", () => {
    const library = toLibrarySearchResult(ACETIC);
    const online = liveResult();

    expect(isUsableSearchResult(library)).toBe(true);
    expect(isUsableSearchResult({ ...library, ket: "  " })).toBe(false);
    expect(isUsableSearchResult(online)).toBe(true);
    expect(isUsableSearchResult({ ...online, smiles: "" })).toBe(false);
    expect(searchPreviewSource(library)).toEqual({ kind: "ket", value: ACETIC.ket });
    expect(searchPreviewSource(online)).toEqual({ kind: "smiles", value: online.smiles });
    expect(searchPreviewSource({ ...library, ket: "" })).toBeNull();
  });
});

describe("local cache search", () => {
  it("matches cached names, aliases, IUPAC names and stored query aliases", () => {
    const cache = cacheDoc({
      recent: [
        cacheEntry(ASPIRIN, {
          aliases: ["acetylsalicylic acid", "aspirin"],
          cached_at: T0,
        }),
      ],
    });

    expect(searchCache(cache, "aspirin").map((result) => result.id)).toEqual(["2244"]);
    expect(searchCache(cache, "acetyl").map((result) => result.id)).toEqual(["2244"]);
    expect(searchCache(cache, "benzOIC").map((result) => result.id)).toEqual(["2244"]);
    expect(searchCache(cache, "   ")).toEqual([]);
  });

  it("marks cached results with the cache bucket and starred flag", () => {
    const cache = cacheDoc({
      recent: [cacheEntry(ASPIRIN, { cached_at: T0 })],
      starred: [cacheEntry(CAFFEINE, { cached_at: T0 })],
    });

    const [recent] = searchCache(cache, "aspirin");
    const [starred] = searchCache(cache, "caffeine");

    expect(recent).toMatchObject({
      id: "2244",
      cached: true,
      cache_bucket: "recent",
      starred: false,
    });
    expect(starred).toMatchObject({
      id: "2519",
      cached: true,
      cache_bucket: "starred",
      starred: true,
    });
  });

  it("gives starred precedence when the same identity is starred and recent", () => {
    const cache = cacheDoc({
      recent: [cacheEntry(ASPIRIN, { name: "Aspirin recent", cached_at: T0 })],
      starred: [cacheEntry(ASPIRIN, { name: "Aspirin starred", cached_at: T0 })],
    });

    const results = searchCache(cache, "aspirin");

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      name: "Aspirin starred",
      cached: true,
      cache_bucket: "starred",
      starred: true,
    });
  });

  it("skips entries without usable SMILES and ranks exact matches before substrings", () => {
    const cache = cacheDoc({
      recent: [
        cacheEntry({ ...ASPIRIN, id: "subset", name: "Aspirin derivative", inchikey: null }),
        cacheEntry({ ...ASPIRIN, id: "unusable", name: "Aspirin broken", smiles: "" }),
        cacheEntry(ASPIRIN),
      ],
    });

    const results = searchCache(cache, "aspirin");

    expect(results.map((result) => result.id)).toEqual(["2244", "subset"]);
  });

  it("caps cached matches at 10", () => {
    const recent = Array.from({ length: 14 }, (_, index) =>
      cacheEntry({
        ...ASPIRIN,
        id: `cached-${index}`,
        name: `Aspirin ${index}`,
        inchikey: null,
        identity: `pubchem:cached-${index}`,
      }),
    );

    expect(searchCache(cacheDoc({ recent }), "aspirin")).toHaveLength(SEARCH_MAX_RESULTS);
  });
});

describe("mergeSearchResults", () => {
  it("dedupes by identity with library > starred > recent > live precedence", () => {
    const identity = ASPIRIN.identity;
    const live = liveResult({ name: "Live" });
    const recent = {
      ...liveResult({ name: "Recent" }),
      cached: true,
      cache_bucket: "recent" as SearchCacheBucket,
    };
    const starred = {
      ...liveResult({ name: "Starred" }),
      cached: true,
      cache_bucket: "starred" as SearchCacheBucket,
      starred: true,
    };
    const library: SearchResult = {
      ...liveResult({
        name: "Library",
        ket: '{"root":{}}',
        smiles: null,
        source: "library",
        id: "aspirin",
      }),
      identity,
    };

    expect(mergeSearchResults([live, recent, starred]).map((result) => result.name)).toEqual([
      "Starred",
    ]);
    expect(mergeSearchResults([live, recent, library]).map((result) => result.name)).toEqual([
      "Library",
    ]);
    expect(mergeSearchResults([recent, starred]).map((result) => result.name)).toEqual(["Starred"]);
  });

  it("fills missing metadata from later duplicates without mutating inputs", () => {
    const library: SearchResult = {
      source: "library",
      id: "aspirin-library",
      name: "Aspirin",
      aliases: [],
      smiles: null,
      ket: '{"root":{}}',
      inchikey: "BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
      identity: "inchikey:BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
      molecular_formula: null,
      molecular_weight: null,
      iupac_name: null,
      cached: false,
      cache_bucket: null,
      starred: false,
    };
    const live = liveResult({ aliases: ["acetylsalicylic acid"] });
    const snapshot = structuredClone(library);

    const [merged] = mergeSearchResults([library, live]);

    expect(merged).toMatchObject({
      source: "library",
      name: "Aspirin",
      ket: library.ket,
      smiles: live.smiles,
      molecular_formula: "C9H8O4",
      molecular_weight: 180.16,
      iupac_name: "2-acetyloxybenzoic acid",
      aliases: ["acetylsalicylic acid"],
      cached: false,
    });
    expect(library).toEqual(snapshot);
    expect(live.aliases).toEqual(["acetylsalicylic acid"]);
  });

  it("preserves first occurrence order and caps at 10", () => {
    const first = liveResult({ id: "a", identity: "pubchem:a", name: "First" });
    const second = liveResult({ id: "b", identity: "pubchem:b", name: "Second" });
    const libraryFirst: SearchResult = {
      ...first,
      source: "library",
      id: "library-a",
      ket: '{"root":{}}',
      name: "First library",
    };

    expect(mergeSearchResults([first, second, libraryFirst]).map((result) => result.name)).toEqual([
      "First library",
      "Second",
    ]);

    const many = Array.from({ length: 14 }, (_, index) =>
      liveResult({ id: String(index), identity: `pubchem:${index}`, name: `M${index}` }),
    );
    expect(mergeSearchResults(many)).toHaveLength(SEARCH_MAX_RESULTS);
    expect(mergeSearchResults(many).map((result) => result.name)).toEqual(
      many.slice(0, SEARCH_MAX_RESULTS).map((result) => result.name),
    );
  });
});

describe("searchLocalFirst orchestration", () => {
  function deps(overrides: Partial<Parameters<typeof searchLocalFirst>[1]> = {}) {
    const loadCache = vi.fn(async () => cacheDoc());
    const searchRemote = vi.fn(async (): Promise<SearchClientResult> => ({
      ok: true,
      results: [],
    }));
    return {
      library: [ACETIC, BENZENE],
      loadCache,
      searchRemote,
      ...overrides,
    };
  }

  it("returns empty results for an empty or whitespace query without any I/O", async () => {
    const options = deps();

    const outcome = await searchLocalFirst("   ", options);

    expect(outcome).toEqual({ query: "", results: [], stage: "empty", error: null });
    expect(options.loadCache).not.toHaveBeenCalled();
    expect(options.searchRemote).not.toHaveBeenCalled();
  });

  it("shows local library hits and never reads cache or calls PubChem", async () => {
    const options = deps();

    const outcome = await searchLocalFirst(" acetic ", options);

    expect(outcome.stage).toBe("library");
    expect(outcome.query).toBe("acetic");
    expect(outcome.results.map((result) => result.id)).toEqual(["acetic-acid"]);
    expect(outcome.error).toBeNull();
    expect(options.loadCache).not.toHaveBeenCalled();
    expect(options.searchRemote).not.toHaveBeenCalled();
  });

  it("ignores unusable library entries and checks cache next", async () => {
    const options = deps({
      library: [{ ...ACETIC, ket: "   " }],
      loadCache: vi.fn(async () =>
        cacheDoc({
          recent: [cacheEntry(ASPIRIN, { aliases: ["acetylsalicylic acid", "acetic"] })],
        }),
      ),
    });

    const outcome = await searchLocalFirst("acetic", options);

    expect(outcome.stage).toBe("cache");
    expect(outcome.results.map((result) => result.id)).toEqual(["2244"]);
    expect(outcome.results[0]?.cached).toBe(true);
    expect(options.loadCache).toHaveBeenCalledTimes(1);
    expect(options.searchRemote).not.toHaveBeenCalled();
  });

  it("calls PubChem with the trimmed query only when library and cache miss", async () => {
    const remote = vi.fn(async (): Promise<SearchClientResult> => ({
      ok: true,
      results: [liveResult()],
    }));
    const options = deps({ searchRemote: remote });

    const outcome = await searchLocalFirst("  aspirin  ", options);

    expect(outcome.stage).toBe("pubchem");
    expect(outcome.results.map((result) => result.id)).toEqual(["2244"]);
    expect(outcome.error).toBeNull();
    expect(options.loadCache).toHaveBeenCalledTimes(1);
    expect(remote).toHaveBeenCalledWith("aspirin");
  });

  it("marks live results that exist in the starred cache as starred", async () => {
    const cachedStarred = cacheEntry(CAFFEINE, { aliases: ["caffeine"] });
    const options = deps({
      loadCache: vi.fn(async () => cacheDoc({ starred: [cachedStarred] })),
      searchRemote: vi.fn(async (): Promise<SearchClientResult> => ({
        ok: true,
        results: [liveResult(CAFFEINE)],
      })),
    });

    const outcome = await searchLocalFirst("2519", options);

    expect(outcome.results[0]?.starred).toBe(true);
    expect(outcome.results[0]?.cached).toBe(false);
  });

  it("returns a normalized error when the online source fails and keeps local search usable", async () => {
    const error = searchErrorFor("timeout");
    const options = deps({
      searchRemote: vi.fn(async (): Promise<SearchClientResult> => ({ ok: false, error })),
    });

    const outcome = await searchLocalFirst("unknown", options);
    const local = await searchLocalFirst("benzene", options);

    expect(outcome).toEqual({ query: "unknown", results: [], stage: "pubchem", error });
    expect(local.stage).toBe("library");
    expect(local.error).toBeNull();
    expect(local.results.map((result) => result.id)).toEqual(["benzene"]);
  });

  it("maps a rejected remote call to an unavailable error without throwing", async () => {
    const options = deps({
      searchRemote: vi.fn(async () => {
        throw new Error("sidecar offline");
      }),
    });

    const outcome = await searchLocalFirst("unknown", options);

    expect(outcome.stage).toBe("pubchem");
    expect(outcome.results).toEqual([]);
    expect(outcome.error?.code).toBe("unavailable");
  });

  it("continues to the online fallback when the cache read fails", async () => {
    const remote = vi.fn(async (): Promise<SearchClientResult> => ({
      ok: true,
      results: [liveResult()],
    }));
    const options = deps({
      loadCache: vi.fn(async () => {
        throw new Error("permission denied");
      }),
      searchRemote: remote,
    });

    const outcome = await searchLocalFirst("aspirin", options);

    expect(remote).toHaveBeenCalledWith("aspirin");
    expect(outcome.results[0]?.id).toBe("2244");
  });
});
