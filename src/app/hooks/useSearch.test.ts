import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const SOURCE = readFileSync(new URL("./useSearch.ts", import.meta.url), "utf8");

describe("useSearch app hook contract", () => {
  it("wires core local-first search, the sidecar client, the cache and notice state", () => {
    expect(SOURCE).toMatch(
      /import\s*\{[\s\S]*?searchLocalFirst[\s\S]*?\}\s*from\s*["']\.\.\/\.\.\/core\/search["']/,
    );
    expect(SOURCE).toMatch(
      /import\s*\{[\s\S]*?searchPubChem[\s\S]*?\}\s*from\s*["']\.\.\/\.\.\/services\/searchClient["']/,
    );
    expect(SOURCE).toMatch(/searchCacheStore|loadSearchCache/);
    expect(SOURCE).toMatch(/dismissSearchNotice/);
    expect(SOURCE).toMatch(/isSearchNoticeSeen/);
    expect(SOURCE).toMatch(/SEARCH_PERSISTENT_DISCLOSURE/);
  });

  it("exposes the state and actions ACT-05's dialog consumes without owning any UI or placement", () => {
    for (const field of [
      "query",
      "results",
      "stage",
      "loading",
      "error",
      "cache",
      "noticeSeen",
      "disclosure",
      "search",
      "clearSearch",
      "dismissNotice",
      "toggleStar",
      "recordPlacement",
      "clearCache",
    ]) {
      expect(SOURCE).toMatch(new RegExp(`\\b${field}\\b`));
    }

    expect(SOURCE).not.toMatch(/from\s+["']@tauri-apps\//);
    expect(SOURCE).not.toMatch(/\bfetch\s*\(/);
    expect(SOURCE).not.toMatch(/\bsetMolecule\b/);
    expect(SOURCE).not.toMatch(/from\s+["'][^"']*src\/ui|from\s+["']\.\.\/\.\.\/ui\//);
    expect(SOURCE).not.toMatch(/\bconsole\./);
    expect(SOURCE).not.toMatch(/\bnew\s+Tab\b|\bopenTab\b|\bcreateTab\b/);
  });

  it("reads the latest query/templates/api base through refs and ignores stale search responses", () => {
    expect(SOURCE).toMatch(/useRef/);
    expect(SOURCE).toMatch(/requestRef|requestIdRef/);
    expect(SOURCE).toMatch(/cancelled|cancel/);
  });
});
