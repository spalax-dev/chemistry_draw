import { describe, expect, it } from "vitest";

import type { SearchResult } from "../../core/search";
import { searchResultMetadata, searchResultSourceLabel } from "./searchResultModel";

function result(overrides: Partial<SearchResult> = {}): SearchResult {
  return {
    source: "library",
    id: "acetic-acid",
    name: "Acetic acid",
    aliases: ["AcOH"],
    smiles: "CC(=O)O",
    ket: "KET",
    inchikey: null,
    identity: "library:acetic-acid",
    molecular_formula: null,
    molecular_weight: null,
    iupac_name: null,
    cached: false,
    cache_bucket: null,
    starred: false,
    ...overrides,
  };
}

describe("search result source labels", () => {
  it("labels local library, live PubChem and cached PubChem results", () => {
    expect(searchResultSourceLabel(result())).toBe("Local library");
    expect(searchResultSourceLabel(result({ source: "pubchem", cached: false }))).toBe("PubChem");
    expect(
      searchResultSourceLabel(result({ source: "pubchem", cached: true, cache_bucket: "recent" })),
    ).toBe("Cached PubChem");
    expect(
      searchResultSourceLabel(result({ source: "pubchem", cached: true, cache_bucket: "starred" })),
    ).toBe("Cached PubChem");
  });
});

describe("search result metadata", () => {
  it("returns normalized metadata in display order when present", () => {
    const lines = searchResultMetadata(
      result({
        source: "pubchem",
        molecular_formula: "C9H8O4",
        molecular_weight: 180.16,
        iupac_name: "2-acetyloxybenzoic acid",
      }),
    );

    expect(lines).toEqual([
      { label: "Formula", value: "C9H8O4" },
      { label: "Molecular weight", value: "180.16" },
      { label: "IUPAC name", value: "2-acetyloxybenzoic acid" },
    ]);
  });

  it("skips absent or blank metadata values", () => {
    expect(searchResultMetadata(result())).toEqual([]);
    expect(
      searchResultMetadata(
        result({ molecular_formula: "  ", molecular_weight: null, iupac_name: null }),
      ),
    ).toEqual([]);
  });
});
