import { describe, expect, it } from "vitest";

import { deriveSearchIdentity, isValidInchikey, normalizeInchikey } from "./searchIdentity";

const ASPIRIN_KEY = "BSYNRYMUTXBXSQ-UHFFFAOYSA-N";

describe("normalizeInchikey", () => {
  it("trims and upper-cases a valid InChIKey", () => {
    expect(normalizeInchikey(`  ${ASPIRIN_KEY.toLowerCase()}  `)).toBe(ASPIRIN_KEY);
  });

  it("returns null for empty, non-string or malformed keys", () => {
    for (const value of [null, undefined, 42, "", "   ", "not-a-key", "SHORT-KEY-N"]) {
      expect(normalizeInchikey(value)).toBeNull();
    }
  });
});

describe("isValidInchikey", () => {
  it("accepts the 27-character dashed InChIKey shape", () => {
    expect(isValidInchikey(ASPIRIN_KEY)).toBe(true);
    expect(isValidInchikey(ASPIRIN_KEY.toLowerCase())).toBe(false);
  });

  it("rejects a key with the wrong block lengths", () => {
    expect(isValidInchikey("BSYNRYMUTXBXS-UHFFFAOYSA-N")).toBe(false);
    expect(isValidInchikey("BSYNRYMUTXBXSQ-UHFFFAOYSA")).toBe(false);
  });
});

describe("deriveSearchIdentity", () => {
  it("uses the canonical InChIKey identity when a valid key is provided", () => {
    expect(
      deriveSearchIdentity({ source: "pubchem", id: "2244", inchikey: ASPIRIN_KEY.toLowerCase() }),
    ).toBe(`inchikey:${ASPIRIN_KEY}`);
  });

  it("falls back to source:id for library entries without an InChIKey", () => {
    expect(deriveSearchIdentity({ source: "library", id: "acetic-acid", inchikey: null })).toBe(
      "library:acetic-acid",
    );
  });

  it("falls back to source:id for online results without a valid InChIKey", () => {
    expect(deriveSearchIdentity({ source: "pubchem", id: "297", inchikey: null })).toBe(
      "pubchem:297",
    );
    expect(deriveSearchIdentity({ source: "pubchem", id: "297", inchikey: "broken" })).toBe(
      "pubchem:297",
    );
  });
});
