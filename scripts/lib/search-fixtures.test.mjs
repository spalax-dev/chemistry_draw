// Contract tests for the US-004 molecule-search fixtures and mock boundary
// (ADR 0019, docs/planning/contracts.md §3.7, §5.1 and §6.5).
//
// The committed Playwright support mocks `POST /v2/search/pubchem`, the
// `<appDataDir>/search-cache.json` file and the `zuro.search.notice` first-use
// state. These tests pin the documented normalized shapes, error codes and
// retry hints, cache schema/bounds, convert inputs and the no-network rule.
// They read the fixture modules and planning docs; they never launch
// Playwright, contact PubChem or touch the real filesystem.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(relativePath) {
  return readFileSync(path.join(ROOT, relativePath), "utf8");
}

test("search result fixtures match the documented normalized PubChem shape", async () => {
  const search = await import("../../e2e/support/search.ts");
  const sidecar = await import("../../e2e/support/sidecar.ts");

  assert.equal(search.SEARCH_PUBCHEM_ROUTE, "/v2/search/pubchem");
  const results = search.pubchemSearchResultsFixture();
  const aspirin = results.find((result) => result.id === "2244");
  assert.ok(aspirin, "the default search fixture includes the contract Aspirin example");
  assert.deepEqual(aspirin, {
    source: "pubchem",
    id: "2244",
    name: "Aspirin",
    aliases: ["acetylsalicylic acid"],
    smiles: "CC(=O)Oc1ccccc1C(=O)O",
    inchikey: "BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
    identity: "inchikey:BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
    molecular_formula: "C9H8O4",
    molecular_weight: 180.16,
    iupac_name: "2-acetyloxybenzoic acid",
  });

  const expectedKeys = [
    "aliases",
    "id",
    "identity",
    "inchikey",
    "iupac_name",
    "molecular_formula",
    "molecular_weight",
    "name",
    "smiles",
    "source",
  ];
  for (const result of [
    search.SEARCH_ASPIRIN,
    search.SEARCH_CAFFEINE,
    search.SEARCH_FALLBACK_IDENTITY,
  ]) {
    assert.deepEqual(Object.keys(result).sort(), expectedKeys);
    assert.equal(result.source, "pubchem");
    assert.match(result.id, /^\d+$/);
    assert.ok(result.smiles.length > 0 && result.smiles.length <= 4096);
    assert.ok(result.name.length > 0 && result.name.length <= 256);
    assert.ok(
      result.aliases.every((alias) => typeof alias === "string" && alias.length <= 256),
      "aliases are bounded strings",
    );
    if (result.inchikey === null) {
      assert.equal(result.identity, `pubchem:${result.id}`);
    } else {
      assert.match(result.inchikey, /^[A-Z]{14}-[A-Z]{10}-[A-Z]$/);
      assert.equal(result.identity, `inchikey:${result.inchikey}`);
    }
    assert.ok(result.molecular_weight === null || typeof result.molecular_weight === "number");
  }

  assert.equal(search.SEARCH_FALLBACK_IDENTITY.inchikey, null);
  assert.equal(search.SEARCH_CAFFEINE.smiles, sidecar.CAFFEINE_SMILES);

  const response = search.searchResponseFixture();
  assert.deepEqual(Object.keys(response), ["results"]);
  assert.deepEqual(response.results, results);
  assert.deepEqual(search.searchEmptyResponseFixture(), { results: [] });

  results[0].aliases.push("mutated");
  assert.deepEqual(search.pubchemSearchResultsFixture()[0].aliases, ["acetylsalicylic acid"]);

  const custom = search.searchResultFixture({
    id: "1234",
    name: "Custom",
    inchikey: null,
    identity: "pubchem:1234",
  });
  assert.equal(custom.name, "Custom");
  assert.equal(custom.id, "1234");
  assert.notEqual(custom, search.SEARCH_ASPIRIN);
});

test("search error fixtures map every documented condition to its code and retry hint", async () => {
  const search = await import("../../e2e/support/search.ts");

  const cases = [
    ["invalid_query", 400, null],
    ["rate_limited", 429, 5],
    ["timeout", 503, null],
    ["unavailable", 503, null],
    ["upstream_error", 503, null],
  ];
  for (const [code, status, retry] of cases) {
    assert.equal(search.searchErrorStatus(code), status);
    const error = search.searchErrorFixture(code);
    assert.deepEqual(Object.keys(error).sort(), ["code", "error", "retry_after_seconds"]);
    assert.equal(error.code, code);
    assert.equal(error.retry_after_seconds, retry);
    assert.ok(error.error.length > 0);

    const mock = search.searchMockResponse({ outcome: code });
    assert.equal(mock.kind, "json");
    assert.equal(mock.status, status);
    assert.deepEqual(mock.body, error);
  }

  assert.equal(search.searchErrorFixture("rate_limited", 17).retry_after_seconds, 17);
  assert.equal(search.searchMockResponse({ outcome: "success" }).status, 200);
  assert.deepEqual(search.searchMockResponse({ outcome: "success" }).body, {
    results: search.pubchemSearchResultsFixture(),
  });
  assert.deepEqual(search.searchMockResponse({ outcome: "empty" }).body, { results: [] });
  assert.deepEqual(
    search.searchMockResponse({ outcome: "success", results: [search.SEARCH_CAFFEINE] }).body
      .results,
    [search.SEARCH_CAFFEINE],
  );
  const limited = search.searchMockResponse({ outcome: "rate_limited", retryAfterSeconds: 12 });
  assert.equal(limited.body.retry_after_seconds, 12);

  const malformed = search.searchMockResponse({ outcome: "malformed" });
  assert.equal(malformed.kind, "raw");
  assert.equal(malformed.status, 200);
  assert.equal(malformed.contentType, "application/json; charset=utf-8");
  assert.throws(() => JSON.parse(malformed.body));
  assert.deepEqual(search.searchMockResponse({ outcome: "offline" }), { kind: "abort" });

  const serialized = JSON.stringify(cases.map(([code]) => search.searchErrorFixture(code)));
  assert.doesNotMatch(
    serialized,
    /https?:\/\/|CC\(=O\)|aspirin|molfile|password|secret|authorization|cookie|api[-_]?key/i,
    "error fixtures never echo the query, upstream URL, structures or secrets",
  );
});

test("Indigo convert fixtures map search structures to KET and molfile input", async () => {
  const search = await import("../../e2e/support/search.ts");
  const sidecar = await import("../../e2e/support/sidecar.ts");

  assert.equal(sidecar.CAFFEINE_SMILES, search.SEARCH_CAFFEINE.smiles);

  const cases = [
    [search.SEARCH_ASPIRIN.smiles, 13],
    [search.SEARCH_CAFFEINE.smiles, 14],
    [search.SEARCH_FALLBACK_IDENTITY.smiles, 1],
  ];
  for (const [smiles, expectedAtoms] of cases) {
    const ketText = search.searchKetForSmiles(smiles);
    assert.equal(typeof ketText, "string");
    const ket = JSON.parse(ketText);
    assert.equal(ket.ket_version, "2.0.0");
    assert.equal(ket.mol0.type, "molecule");
    assert.equal(ket.mol0.atoms.length, expectedAtoms);

    const molfile = search.searchMolfileForSmiles(smiles);
    assert.equal(typeof molfile, "string");
    assert.ok(molfile.includes("V2000"));
    assert.ok(molfile.includes("M  END"));
  }

  assert.equal(search.searchKetForSmiles("unknown-smiles"), null);
  assert.equal(search.searchMolfileForSmiles("unknown-smiles"), null);
  assert.ok(JSON.parse(search.SEARCH_FALLBACK_KET).root);

  const sidecarSource = read("e2e/support/sidecar.ts");
  assert.match(sidecarSource, /\/v2\/search\/pubchem/);
  assert.match(sidecarSource, /"search\/pubchem"/);
  assert.match(sidecarSource, /chemical\/x-indigo-ket/);
  assert.match(sidecarSource, /searchKetForSmiles/);
  assert.match(sidecarSource, /searchMolfileForSmiles/);
  assert.match(sidecarSource, /setSearch/);
  assert.match(sidecarSource, /setSearchResults/);
});

test("search cache fixtures, bounds and notice state match schema 1", async () => {
  const search = await import("../../e2e/support/search.ts");
  const support = await import("../../e2e/support/support.ts");

  assert.equal(search.SEARCH_CACHE_SCHEMA_VERSION, 1);
  assert.equal(search.SEARCH_QUERY_MAX_CHARS, 256);
  assert.equal(search.SEARCH_MAX_RESULTS, 10);
  assert.equal(search.SEARCH_CACHE_MAX_RECENT, 20);
  assert.equal(search.SEARCH_CACHE_MAX_STARRED, 50);
  assert.equal(search.SEARCH_CACHE_MAX_BYTES, 524288);
  assert.equal(search.SEARCH_CACHE_FILE_NAME, "search-cache.json");
  assert.equal(search.searchCachePath(), `${support.SUPPORT_APP_DATA_DIR}/search-cache.json`);
  assert.equal(search.searchCachePath("/tmp/zuro-app/"), "/tmp/zuro-app/search-cache.json");

  const document = search.searchCacheDocumentFixture();
  assert.deepEqual(Object.keys(document).sort(), [
    "recent",
    "schema_version",
    "starred",
    "updated_at",
  ]);
  assert.equal(document.schema_version, 1);
  assert.match(document.updated_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.ok(document.recent.length >= 1);
  assert.ok(document.starred.length >= 1);

  const resultKeys = [
    "aliases",
    "id",
    "identity",
    "inchikey",
    "iupac_name",
    "molecular_formula",
    "molecular_weight",
    "name",
    "smiles",
    "source",
  ];
  for (const entry of [...document.recent, ...document.starred]) {
    assert.deepEqual(Object.keys(entry).sort(), [...resultKeys, "cached_at"].sort());
    assert.equal(entry.source, "pubchem");
    assert.match(entry.cached_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.ok(entry.aliases.length >= 1);
    assert.equal("ket" in entry, false);
    assert.equal("cached" in entry, false);
    assert.equal("cache_bucket" in entry, false);
    assert.equal("starred" in entry, false);
  }
  assert.ok(document.recent[0].aliases.includes("aspirin"));
  assert.ok(document.starred[0].aliases.includes("caffeine"));

  assert.deepEqual(search.emptySearchCacheDocumentFixture().recent, []);
  assert.deepEqual(search.emptySearchCacheDocumentFixture().starred, []);
  assert.deepEqual(JSON.parse(search.searchCacheJsonFixture()), document);

  document.recent[0].aliases.push("mutated");
  assert.equal(search.searchCacheDocumentFixture().recent[0].aliases.includes("mutated"), false);

  assert.throws(() => JSON.parse(search.SEARCH_CACHE_CORRUPT_JSON));
  assert.equal(JSON.parse(search.SEARCH_CACHE_WRONG_SCHEMA_JSON).schema_version, 2);
  assert.ok(search.oversizedSearchCacheJsonFixture().length > search.SEARCH_CACHE_MAX_BYTES);

  assert.equal(search.SEARCH_NOTICE_STORAGE_KEY, "zuro.search.notice");
  assert.equal(search.SEARCH_NOTICE_SEEN, "seen");
  assert.equal(search.SEARCH_TOOLBAR_BUTTON_ID, "zuro:search");
  assert.equal(search.SEARCH_DIALOG_NAME, "Search molecules");
  assert.equal(search.SEARCH_QUERY_INPUT_NAME, "Search query");
  assert.deepEqual(search.SEARCH_SOURCE_LABELS, {
    library: "Local library",
    pubchem: "PubChem",
    cachedPubChem: "Cached PubChem",
  });
});

test("search fixtures and mocks keep only documented fields and never touch the network", async () => {
  const search = await import("../../e2e/support/search.ts");

  const publicPayload = JSON.stringify({
    results: search.pubchemSearchResultsFixture(),
    errors: search.SEARCH_ERROR_MESSAGES,
    cache: search.searchCacheDocumentFixture(),
  });
  assert.doesNotMatch(
    publicPayload,
    /data:image|base64|ket_version|molfile|"ket"|"document"|"image"|"logs"|password|secret|authorization|cookie|api[-_]?key/i,
    "search fixtures carry only normalized public molecule metadata",
  );

  for (const file of ["e2e/support/search.ts", "e2e/support/sidecar.ts", "e2e/support/tauri.ts"]) {
    const source = read(file);
    assert.doesNotMatch(
      source,
      /\bfetch\(|XMLHttpRequest|sendBeacon/,
      `${file} must not issue a real network request`,
    );
    assert.doesNotMatch(
      source,
      /https?:\/\/pubchem/i,
      `${file} must not contact a real PubChem host`,
    );
  }

  const searchSource = read("e2e/support/search.ts");
  for (const marker of [
    "addInitScript",
    "removeFile",
    "search-cache.json",
    "zuro.search.notice",
    "searchToolbarButton",
    "searchDialog",
  ]) {
    assert.ok(searchSource.includes(marker), `search.ts must expose ${marker} support`);
  }
  for (const helper of [
    "seedSearchCache",
    "readSearchCacheRaw",
    "readSearchCache",
    "clearSearchCacheFile",
    "resetSearchNoticeStorage",
    "seedSearchNoticeSeen",
    "clearSearchNotice",
    "readSearchNotice",
    "searchToolbarButton",
    "searchDialog",
    "searchQueryInput",
  ]) {
    assert.equal(typeof search[helper], "function", `search.ts must export ${helper}()`);
  }

  const sidecarSource = read("e2e/support/sidecar.ts");
  assert.match(sidecarSource, /\/v2\/search\/pubchem/);
  assert.match(sidecarSource, /searchMockResponse/);
  assert.match(sidecarSource, /searchErrorFixture/);
  assert.match(read("e2e/support/tauri.ts"), /removeFile/);

  const contracts = read("docs/planning/contracts.md");
  assert.ok(contracts.includes("/v2/search/pubchem"));
  assert.ok(contracts.includes("search-cache.json"));
  assert.ok(contracts.includes("zuro.search.notice"));
  assert.ok(contracts.includes("zuro:search"));
});
