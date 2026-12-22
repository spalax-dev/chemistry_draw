import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { SEARCH_MAX_RESULTS, SEARCH_QUERY_MAX_CHARS } from "../core/search";
import {
  SEARCH_NOTICE_SEEN,
  SEARCH_NOTICE_STORAGE_KEY,
  SEARCH_PERSISTENT_DISCLOSURE,
} from "../core/searchDisclosure";
import {
  SEARCH_CACHE_FILE_NAME,
  SEARCH_CACHE_MAX_BYTES,
  SEARCH_CACHE_MAX_RECENT,
  SEARCH_CACHE_MAX_STARRED,
  SEARCH_CACHE_SCHEMA_VERSION,
} from "../core/searchCache";

function readSource(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

const CORE_SEARCH = ["search.ts", "searchIdentity.ts", "searchCache.ts", "searchDisclosure.ts"];

describe("search contract constants", () => {
  it("pins the documented search, cache and disclosure constants", () => {
    expect(SEARCH_QUERY_MAX_CHARS).toBe(256);
    expect(SEARCH_MAX_RESULTS).toBe(10);
    expect(SEARCH_CACHE_SCHEMA_VERSION).toBe(1);
    expect(SEARCH_CACHE_FILE_NAME).toBe("search-cache.json");
    expect(SEARCH_CACHE_MAX_RECENT).toBe(20);
    expect(SEARCH_CACHE_MAX_STARRED).toBe(50);
    expect(SEARCH_CACHE_MAX_BYTES).toBe(524288);
    expect(SEARCH_NOTICE_STORAGE_KEY).toBe("zuro.search.notice");
    expect(SEARCH_NOTICE_SEEN).toBe("seen");
    expect(SEARCH_PERSISTENT_DISCLOSURE).toMatch(/only your query|query text/i);
  });
});

describe("search layer boundaries", () => {
  it("keeps the webview from ever calling PubChem or another host directly", () => {
    const files = [
      ...CORE_SEARCH.map((name) => `../core/${name}`),
      "../services/searchClient.ts",
      "../services/searchCacheStore.ts",
      "../services/searchDisclosure.ts",
      "../app/hooks/useSearch.ts",
      "../core/templateLibrary.ts",
      "../services/structureLibrary.ts",
    ];

    for (const file of files) {
      const source = readSource(file);
      expect(source, file).not.toMatch(/pubchem\.ncbi\.nlm\.nih\.gov/i);
      expect(source, file).not.toMatch(/PUG REST/i);
      expect(source, file).not.toMatch(/\bpsp\b/i);
    }
  });

  it("keeps core search modules pure (no React, Tauri, DOM storage or network)", () => {
    for (const name of CORE_SEARCH) {
      const source = readSource(`../core/${name}`);
      const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      expect(code, name).not.toMatch(/from\s+["']react["']/);
      expect(code, name).not.toMatch(/from\s+["']@tauri-apps\//);
      expect(code, name).not.toMatch(/\blocalStorage\b/);
      expect(code, name).not.toMatch(/\bfetch\s*\(/);
      expect(code, name).not.toMatch(/\bXMLHttpRequest\b/);
      expect(code, name).not.toMatch(/\bconsole\./);
    }
  });

  it("keeps the sidecar search client free of Tauri imports and raw logging", () => {
    const source = readSource("../services/searchClient.ts");

    expect(source).not.toMatch(/@tauri-apps\//);
    expect(source).toContain("/v2/search/pubchem");
    expect(source).toContain("SEARCH_CLIENT_TIMEOUT_MS = 6000");
    expect(source).toContain("AbortController");
    expect(source).toContain("JSON.stringify({ query })");
    expect(source).not.toMatch(/\bconsole\./);
    expect(source).not.toMatch(/pubchem\.ncbi\.nlm\.nih\.gov/i);
  });

  it("keeps the cache adapter on the app-data search-cache.json path with atomic writes and no legacy migration", () => {
    const source = readSource("../services/searchCacheStore.ts");

    expect(source).toMatch(/from\s+["']@tauri-apps\/api\/core["']/);
    expect(source).toMatch(/from\s+["']@tauri-apps\/api\/path["']/);
    expect(source).toMatch(/from\s+["']@tauri-apps\/plugin-fs["']/);
    expect(source).toContain("appDataDir");
    expect(source).toContain("SEARCH_CACHE_FILE_NAME");
    expect(source).toContain("rename");
    expect(source).toContain(".tmp");
    expect(source).not.toContain("ChemistryDraw");
    expect(source).not.toMatch(/\blocalStorage\b/);
    expect(source).not.toMatch(/\bsetMolecule\b/);
    expect(source).not.toMatch(/\bcreateTab\b|\bopenTab\b/);
    expect(source).not.toMatch(/console\.log\(/);
  });

  it("wires the search app hook to core orchestration and adapters without UI or placement logic", () => {
    const source = readSource("../app/hooks/useSearch.ts");

    expect(source).toMatch(/export\s+function\s+useSearch\b/);
    expect(source).toMatch(/searchLocalFirst/);
    expect(source).toMatch(/searchPubChem/);
    expect(source).toMatch(/searchCacheStore|loadSearchCache/);
    expect(source).toMatch(/isSearchNoticeSeen/);
    expect(source).toMatch(/dismissSearchNotice/);
    expect(source).toMatch(/SEARCH_PERSISTENT_DISCLOSURE/);
    expect(source).toMatch(/\bsearch\s*:/);
    expect(source).toMatch(/\btoggleStar\s*:/);
    expect(source).toMatch(/\brecordPlacement\s*:/);
    expect(source).toMatch(/\bclearCache\s*:/);
    expect(source).toMatch(/\bdismissNotice\s*:/);
    expect(source).toMatch(/\bnoticeSeen\s*:/);
    expect(source).toMatch(/\berror\s*:/);
    expect(source).not.toMatch(/from\s+["']@tauri-apps\//);
    expect(source).not.toMatch(/\bfetch\s*\(/);
    expect(source).not.toMatch(/\bsetMolecule\b/);
    expect(source).not.toMatch(/from\s+["'][^"']*\/ui\//);
    expect(source).not.toMatch(/\bconsole\./);
  });

  it("exposes library aliases from Ketcher's structure data for local search", () => {
    const source = readSource("../services/structureLibrary.ts");

    expect(source).toMatch(/abbreviation/);
    expect(source).toMatch(/aliases/);
  });

  it("never logs search queries or result structures", () => {
    const files = [
      ...CORE_SEARCH.map((name) => `../core/${name}`),
      "../services/searchClient.ts",
      "../services/searchCacheStore.ts",
      "../app/hooks/useSearch.ts",
    ];

    for (const file of files) {
      const source = readSource(file);
      const consoleLines = source.split("\n").filter((line) => /\bconsole\./.test(line));
      for (const line of consoleLines) {
        expect(line, `${file}: ${line}`).not.toMatch(/\bquery\b|\bsmiles\b|\bname\b/i);
      }
    }
  });
});
