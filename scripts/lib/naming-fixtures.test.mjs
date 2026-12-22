// Contract tests for the US-005 tab-naming fixtures and mock boundary
// (ADR 0020, docs/planning/contracts.md §3.8, §5.2 and §6.5).
//
// The committed Playwright support mocks `POST /v2/names/pubchem`, the local
// Indigo describe data and the `<appDataDir>/naming-cache.json` file. These
// tests pin the documented layers, curated names, descriptor grammar, lookup
// shapes and error codes, cache schema/bounds, tooltip labels and Save As
// sanitizer. They read the fixture modules and planning docs; they never launch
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

test("naming fixtures pin the layer order, curated names, identity and descriptor grammar", async () => {
  const naming = await import("../../e2e/support/naming.ts");

  assert.equal(naming.NAMING_PUBCHEM_ROUTE, "/v2/names/pubchem");
  assert.equal(naming.NAMING_IDENTITY_PREFIX, "smiles:");
  assert.equal(naming.TAB_NAMING_DEBOUNCE_MS, 500);
  assert.equal(naming.TAB_NAMING_IDENTITY_MAX_CHARS, 4096);
  assert.equal(naming.TAB_NAMING_NAME_MAX_CHARS, 256);
  assert.equal(naming.NAMING_CLIENT_TIMEOUT_MS, 6000);
  assert.equal(naming.NAMING_FIXED_TIMESTAMP, "2026-12-22T12:00:00.000Z");

  assert.equal(naming.namingDescriptorFixture("C9H8O4"), "C9H8O4");
  assert.equal(
    naming.namingDescriptorFixture("C8H10N4O2", 3),
    "3 structures · C8H10N4O2",
    "multi-component descriptors keep the base-10 count and middle dot",
  );
  assert.equal(naming.namingDescriptorFixture("C8H10N4O2", 1), "C8H10N4O2");

  assert.deepEqual(naming.NAMING_LAYER_ORDER, [
    "file",
    "curated",
    "cached",
    "online",
    "descriptor",
    "untitled",
  ]);
  const labels = Object.values(naming.NAMING_LAYER_LABELS);
  assert.equal(labels.length, 6);
  assert.ok(labels.every((label) => typeof label === "string" && label.length > 0));
  assert.equal(new Set(labels).size, labels.length, "every layer has a distinct tooltip label");
  assert.equal(naming.namingLayerLabel("file"), naming.NAMING_LAYER_LABELS.file);
  assert.equal(naming.namingLayerLabel("untitled"), naming.NAMING_LAYER_LABELS.untitled);
  assert.equal(naming.NAMING_LAYER_SCENARIOS.length, 6);
  assert.deepEqual(
    naming.NAMING_LAYER_SCENARIOS.map((scenario) => scenario.layer),
    [...naming.NAMING_LAYER_ORDER],
  );
  for (const scenario of naming.NAMING_LAYER_SCENARIOS) {
    assert.equal(scenario.tooltip, naming.NAMING_LAYER_LABELS[scenario.layer]);
    assert.ok(scenario.name.length > 0);
  }

  const expectedMolecules = [
    ["Aspirin", "CC(=O)Oc1ccccc1C(=O)O", "C9H8O4", 1, "Aspirin"],
    ["Caffeine", "CN1C=NC2=C1C(=O)N(C)C(=O)N2C", "C8H10N4O2", 1, "Caffeine"],
    ["Ethanol", "CCO", "C2H6O", 1, null],
    ["no-match", "CCN", "C2H7N", 1, null],
    ["three structures", "CCO.CCO.CCO", "C6H18O3", 3, null],
  ];
  for (const [label, smiles, formula, components, curatedName] of expectedMolecules) {
    const molecule = naming.NAMING_MOLECULES.find(
      (candidate) => candidate.canonicalSmiles === smiles,
    );
    assert.ok(molecule, `the naming fixtures include the ${label} molecule`);
    assert.equal(molecule.identity, `smiles:${smiles}`);
    assert.ok(molecule.identity.length <= naming.TAB_NAMING_IDENTITY_MAX_CHARS);
    assert.equal(molecule.formula, formula);
    assert.equal(molecule.components, components);
    assert.equal(molecule.components, molecule.canonicalSmiles.split(".").length);
    assert.equal(molecule.descriptor, naming.namingDescriptorFixture(formula, components));
    assert.equal(molecule.curatedName, curatedName);
  }

  const aspirin = naming.NAMING_ASPIRIN;
  const caffeine = naming.NAMING_CAFFEINE;
  const ethanol = naming.NAMING_ETHANOL;
  const three = naming.NAMING_THREE_STRUCTURES;
  assert.equal(aspirin.descriptor, "C9H8O4");
  assert.equal(caffeine.curatedName, "Caffeine");
  assert.equal(ethanol.curatedName, null);
  assert.equal(ethanol.descriptor, "C2H6O");
  assert.equal(three.components, 3);
  assert.equal(three.descriptor, "3 structures · C6H18O3");

  const curated = naming.curatedCommonNamesFixture();
  assert.deepEqual(curated, [
    { identity: aspirin.identity, name: "Aspirin" },
    { identity: caffeine.identity, name: "Caffeine" },
  ]);
  const identities = curated.map((entry) => entry.identity);
  assert.equal(new Set(identities).size, identities.length, "curated identities are unique");
  for (const entry of curated) {
    assert.ok(entry.identity.startsWith("smiles:"));
    assert.ok(entry.name.trim().length > 0);
    assert.ok(entry.name.length <= naming.TAB_NAMING_NAME_MAX_CHARS);
  }
  assert.equal(naming.curatedCommonNameForIdentity(aspirin.identity), "Aspirin");
  assert.equal(naming.curatedCommonNameForIdentity(caffeine.identity), "Caffeine");
  assert.equal(naming.curatedCommonNameForIdentity(ethanol.identity), null);
  assert.equal(naming.curatedCommonNameForIdentity("smiles:unknown"), null);

  curated[0].name = "Mutated";
  assert.equal(
    naming.curatedCommonNamesFixture()[0].name,
    "Aspirin",
    "callers must not share curated fixture state",
  );
});

test("naming lookup fixtures cover found, no-match and every documented error", async () => {
  const naming = await import("../../e2e/support/naming.ts");
  const ethanol = naming.NAMING_ETHANOL;

  assert.deepEqual(Object.keys(naming.NAMING_ERROR_MESSAGES).sort(), [
    "invalid_identity",
    "rate_limited",
    "timeout",
    "unavailable",
    "upstream_error",
  ]);

  const found = naming.namingLookupResponseFixture(ethanol.identity, "Ethanol");
  assert.deepEqual(Object.keys(found).sort(), ["identity", "name", "source"]);
  assert.equal(found.identity, ethanol.identity);
  assert.equal(found.source, "pubchem");
  assert.equal(found.name, "Ethanol");

  const noMatch = naming.namingNoMatchResponseFixture(ethanol.identity);
  assert.deepEqual(noMatch, {
    identity: ethanol.identity,
    source: "pubchem",
    name: null,
  });

  const cases = [
    ["invalid_identity", 400, null],
    ["rate_limited", 429, 5],
    ["timeout", 503, null],
    ["unavailable", 503, null],
    ["upstream_error", 503, null],
  ];
  for (const [code, status, retry] of cases) {
    assert.equal(naming.namingErrorStatus(code), status);
    const error = naming.namingErrorFixture(code);
    assert.deepEqual(Object.keys(error).sort(), ["code", "error", "retry_after_seconds"]);
    assert.equal(error.code, code);
    assert.equal(error.retry_after_seconds, retry);
    assert.ok(error.error.length > 0);
    assert.ok(error.error.length <= 500);

    const mock = naming.namingMockResponse({ outcome: code }, ethanol.identity);
    assert.equal(mock.kind, "json");
    assert.equal(mock.status, status);
    assert.deepEqual(mock.body, error);
  }

  assert.equal(naming.namingErrorFixture("rate_limited", 17).retry_after_seconds, 17);

  const foundMock = naming.namingMockResponse({ outcome: "found" }, ethanol.identity);
  assert.equal(foundMock.kind, "json");
  assert.equal(foundMock.status, 200);
  assert.deepEqual(foundMock.body, {
    identity: ethanol.identity,
    source: "pubchem",
    name: "Ethanol",
  });

  const explicit = naming.namingMockResponse(
    { outcome: "found", name: "Acetylsalicylic acid" },
    naming.NAMING_ASPIRIN.identity,
  );
  assert.deepEqual(explicit.body, {
    identity: naming.NAMING_ASPIRIN.identity,
    source: "pubchem",
    name: "Acetylsalicylic acid",
  });

  const pinned = naming.namingMockResponse(
    { outcome: "found", identity: naming.NAMING_CAFFEINE.identity },
    ethanol.identity,
  );
  assert.equal(pinned.body.identity, naming.NAMING_CAFFEINE.identity);
  assert.equal(pinned.body.name, "Caffeine");

  const noMatchMock = naming.namingMockResponse({ outcome: "no_match" }, ethanol.identity);
  assert.equal(noMatchMock.kind, "json");
  assert.equal(noMatchMock.status, 200);
  assert.deepEqual(noMatchMock.body, {
    identity: ethanol.identity,
    source: "pubchem",
    name: null,
  });

  const limited = naming.namingMockResponse(
    { outcome: "rate_limited", retryAfterSeconds: 12 },
    ethanol.identity,
  );
  assert.equal(limited.body.retry_after_seconds, 12);

  const malformed = naming.namingMockResponse({ outcome: "malformed" }, ethanol.identity);
  assert.equal(malformed.kind, "raw");
  assert.equal(malformed.status, 200);
  assert.equal(malformed.contentType, "application/json; charset=utf-8");
  assert.throws(() => JSON.parse(malformed.body));
  assert.deepEqual(naming.namingMockResponse({ outcome: "offline" }), { kind: "abort" });

  const serialized = JSON.stringify({
    errors: cases.map(([code]) => naming.namingErrorFixture(code)),
    messages: naming.NAMING_ERROR_MESSAGES,
  });
  assert.doesNotMatch(
    serialized,
    /https?:\/\/|CC\(=O\)|CCO|CCN|aspirin|caffeine|ethanol|molfile|password|secret|authorization|cookie|api[-_]?key/i,
    "error fixtures never echo an identity/SMILES, upstream URL, structure or secret",
  );

  const publicPayload = JSON.stringify({
    found,
    noMatch,
    mockFound: foundMock.body,
    mockNoMatch: noMatchMock.body,
  });
  assert.doesNotMatch(
    publicPayload,
    /data:image|base64|ket_version|molfile|"ket"|"document"|"image"|"logs"|"path"|password|secret|authorization|cookie|api[-_]?key/i,
    "lookup response fixtures carry only identity, source and name",
  );
});

test("naming cache fixtures match schema 1, bounds and safe-fallback shapes", async () => {
  const naming = await import("../../e2e/support/naming.ts");
  const support = await import("../../e2e/support/support.ts");

  assert.equal(naming.TAB_NAMING_CACHE_SCHEMA_VERSION, 1);
  assert.equal(naming.TAB_NAMING_CACHE_FILE_NAME, "naming-cache.json");
  assert.equal(naming.TAB_NAMING_CACHE_MAX_ENTRIES, 200);
  assert.equal(naming.TAB_NAMING_CACHE_MAX_BYTES, 262144);
  assert.equal(naming.namingCachePath(), `${support.SUPPORT_APP_DATA_DIR}/naming-cache.json`);
  assert.equal(naming.namingCachePath("/tmp/zuro-app/"), "/tmp/zuro-app/naming-cache.json");

  const document = naming.namingCacheDocumentFixture();
  assert.deepEqual(Object.keys(document).sort(), ["entries", "schema_version", "updated_at"]);
  assert.equal(document.schema_version, 1);
  assert.match(document.updated_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(document.entries.length, 2);

  const positive = document.entries.find((entry) => entry.name !== null);
  const negative = document.entries.find((entry) => entry.name === null);
  assert.ok(positive, "the cache fixture includes a positive common-name entry");
  assert.ok(negative, "the cache fixture includes a completed no-match entry");
  assert.equal(positive.identity, naming.NAMING_ASPIRIN.identity);
  assert.equal(positive.name, "Aspirin");
  assert.equal(negative.identity, naming.NAMING_NO_MATCH.identity);
  assert.equal(negative.name, null);

  const entryIdentities = document.entries.map((entry) => entry.identity);
  assert.equal(new Set(entryIdentities).size, entryIdentities.length);
  for (const entry of document.entries) {
    assert.deepEqual(Object.keys(entry).sort(), ["cached_at", "identity", "name"]);
    assert.ok(entry.identity.startsWith("smiles:"));
    assert.ok(entry.identity.length <= naming.TAB_NAMING_IDENTITY_MAX_CHARS);
    assert.ok(
      entry.name === null ||
        (typeof entry.name === "string" &&
          entry.name.trim().length > 0 &&
          entry.name.length <= naming.TAB_NAMING_NAME_MAX_CHARS),
    );
    assert.match(entry.cached_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.equal("ket" in entry, false);
    assert.equal("path" in entry, false);
    assert.equal("document" in entry, false);
    assert.equal("image" in entry, false);
  }

  assert.deepEqual(naming.emptyNamingCacheDocumentFixture().entries, []);
  assert.deepEqual(JSON.parse(naming.namingCacheJsonFixture()), document);
  assert.deepEqual(naming.namingCacheEntryFixture({ identity: "smiles:C", name: null }), {
    identity: "smiles:C",
    name: null,
    cached_at: naming.NAMING_FIXED_TIMESTAMP,
  });

  document.entries[0].name = "Mutated";
  assert.equal(
    naming.namingCacheDocumentFixture().entries[0].name,
    naming.NAMING_CACHE_POSITIVE_ENTRY.name,
    "callers must not share cache entry state",
  );

  assert.throws(() => JSON.parse(naming.NAMING_CACHE_CORRUPT_JSON));
  assert.equal(JSON.parse(naming.NAMING_CACHE_WRONG_SCHEMA_JSON).schema_version, 2);
  const oversized = naming.oversizedNamingCacheJsonFixture();
  assert.ok(Buffer.byteLength(oversized, "utf8") > naming.TAB_NAMING_CACHE_MAX_BYTES);

  for (const helper of [
    "seedNamingCache",
    "readNamingCacheRaw",
    "readNamingCache",
    "clearNamingCacheFile",
    "namingSaveDialogDefaults",
    "namingDocumentTabs",
    "namingDocumentTab",
    "namingDescribeFixture",
    "namingDescribeForStructure",
  ]) {
    assert.equal(typeof naming[helper], "function", `naming.ts must export ${helper}()`);
  }
});

test("Save As suggestion fixtures sanitize invalid characters and fall back to untitled.ket", async () => {
  const naming = await import("../../e2e/support/naming.ts");

  assert.equal(naming.NAMING_SAVE_EXTENSION, ".ket");
  assert.equal(naming.NAMING_SAVE_FALLBACK_STEM, "untitled");
  assert.equal(naming.namingSaveAsSuggestionFixture("Aspirin"), "Aspirin.ket");
  assert.equal(
    naming.namingSaveAsSuggestionFixture("3 structures · C8H10N4O2"),
    "3 structures · C8H10N4O2.ket",
  );
  assert.equal(naming.namingSaveAsSuggestionFixture(null), "untitled.ket");
  assert.equal(naming.namingSaveAsSuggestionFixture(undefined), "untitled.ket");
  assert.equal(naming.namingSaveAsSuggestionFixture(""), "untitled.ket");
  assert.equal(naming.namingSaveAsSuggestionFixture("   "), "untitled.ket");
  assert.equal(naming.namingSaveAsSuggestionFixture(" . . "), "untitled.ket");
  assert.equal(
    naming.namingSaveAsSuggestionFixture("  caffeine   hydrate  "),
    "caffeine hydrate.ket",
  );
  assert.equal(naming.namingSaveAsSuggestionFixture("name..  "), "name.ket");
  assert.equal(naming.namingSaveAsSuggestionFixture("a..b.."), "a..b.ket");
  assert.equal(naming.namingSaveAsSuggestionFixture('a<b>c:d"e/f\\g|h?i*j'), "abcdefghij.ket");
  assert.equal(naming.namingSaveAsSuggestionFixture("a\u0000b\u001fc\nd"), "abcd.ket");
  assert.equal(naming.sanitizeNamingFileStem("name.ket"), "name.ket");

  assert.ok(naming.NAMING_SAVE_AS_EXAMPLES.length >= 3);
  for (const example of naming.NAMING_SAVE_AS_EXAMPLES) {
    assert.equal(naming.namingSaveAsSuggestionFixture(example.automaticName), example.suggested);
    assert.ok(example.suggested.endsWith(".ket"));
  }
});

test("naming describe fixtures resolve canonical SMILES, KET and molfile inputs", async () => {
  const naming = await import("../../e2e/support/naming.ts");
  const documents = await import("../../e2e/support/documents.ts");
  const search = await import("../../e2e/support/search.ts");

  for (const molecule of naming.NAMING_MOLECULES) {
    const describe = naming.namingDescribeFixture(molecule);
    assert.deepEqual(describe, {
      canonicalSmiles: molecule.canonicalSmiles,
      grossFormula: molecule.formula,
      components: molecule.components,
    });
    assert.equal(naming.namingDescribeForStructure(molecule.canonicalSmiles), molecule);
    assert.equal(naming.namingDescribeForStructure(molecule.identity), molecule);
  }

  assert.equal(naming.namingDescribeForStructure(documents.ETHANOL_KET), naming.NAMING_ETHANOL);
  assert.equal(naming.namingDescribeForStructure(documents.ETHANOL_MOLFILE), naming.NAMING_ETHANOL);
  assert.equal(naming.namingDescribeForStructure(search.SEARCH_ASPIRIN_KET), naming.NAMING_ASPIRIN);
  assert.equal(
    naming.namingDescribeForStructure(search.SEARCH_ASPIRIN_MOLFILE),
    naming.NAMING_ASPIRIN,
  );
  assert.equal(
    naming.namingDescribeForStructure(search.SEARCH_CAFFEINE_KET),
    naming.NAMING_CAFFEINE,
  );
  assert.equal(naming.namingDescribeForStructure(search.CAFFEINE_MOLFILE), naming.NAMING_CAFFEINE);

  // Atom coordinates and formatting differences do not change the structure match.
  const reordered = JSON.stringify({
    ket_version: "2.0.0",
    root: { nodes: [{ $ref: "mol0" }], connections: [], templates: [] },
    mol0: {
      type: "molecule",
      atoms: [
        { label: "C", location: [10, 10, 0] },
        { label: "C", location: [12, 10, 0] },
        { label: "O", location: [14, 10, 0] },
      ],
      bonds: [
        { type: 1, atoms: [0, 1] },
        { type: 1, atoms: [1, 2] },
      ],
    },
  });
  assert.equal(naming.namingDescribeForStructure(reordered), naming.NAMING_ETHANOL);

  assert.equal(naming.namingDescribeForStructure(""), null);
  assert.equal(naming.namingDescribeForStructure("unknown-smiles"), null);
  assert.equal(naming.namingDescribeForStructure("not a structure"), null);
});

test("naming fixtures and mocks keep the privacy boundary and never touch the network", async () => {
  const naming = await import("../../e2e/support/naming.ts");

  const publicPayload = JSON.stringify({
    curated: naming.curatedCommonNamesFixture(),
    cache: naming.namingCacheDocumentFixture(),
    layers: naming.NAMING_LAYER_SCENARIOS,
    saveAs: naming.NAMING_SAVE_AS_EXAMPLES,
  });
  assert.doesNotMatch(
    publicPayload,
    /data:image|base64|ket_version|molfile|"ket"|"document"|"image"|"logs"|"path"|password|secret|authorization|cookie|api[-_]?key/i,
    "naming fixtures carry only structure identity, names, layers and suggestions",
  );
  assert.doesNotMatch(
    JSON.stringify(naming.NAMING_LAYER_LABELS),
    /rename|candidate|cycle/i,
    "the layer tooltip fixtures add no inline rename or candidate cycling",
  );

  for (const file of [
    "e2e/support/naming.ts",
    "e2e/support/sidecar.ts",
    "e2e/support/tauri.ts",
    "e2e/support/search.ts",
  ]) {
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

  const namingSource = read("e2e/support/naming.ts");
  for (const marker of [
    "naming-cache.json",
    "seedNamingCache",
    "readNamingCacheRaw",
    "readNamingCache",
    "clearNamingCacheFile",
    "namingSaveDialogDefaults",
    "namingDocumentTabs",
    "namingLayerLabel",
    "namingSaveAsSuggestionFixture",
    "namingDescribeForStructure",
  ]) {
    assert.ok(namingSource.includes(marker), `naming.ts must expose ${marker}`);
  }

  const sidecarSource = read("e2e/support/sidecar.ts");
  for (const marker of [
    "/v2/names/pubchem",
    "names/pubchem",
    "namingMockResponse",
    "namingErrorFixture",
    "namingDescribeForStructure",
    "indigo/calculate",
    "chemical/x-daylight-smiles",
    "setNaming",
    "setNamingName",
  ]) {
    assert.ok(sidecarSource.includes(marker), `sidecar.ts must expose ${marker} support`);
  }
  assert.match(sidecarSource, /setNaming\(fixture\)/);
  assert.match(sidecarSource, /setNamingName\(name\)/);

  const tauriSource = read("e2e/support/tauri.ts");
  for (const marker of [
    "plugin:dialog|save",
    "plugin:fs|write_text_file",
    "plugin:fs|rename",
    "plugin:fs|remove",
    "saveCalls",
  ]) {
    assert.ok(
      tauriSource.includes(marker),
      `tauri.ts must support ${marker} for Save As/cache flows`,
    );
  }

  const contracts = read("docs/planning/contracts.md");
  for (const marker of [
    "/v2/names/pubchem",
    "naming-cache.json",
    "TAB_NAMING_DEBOUNCE_MS = 500",
    "TAB_NAMING_CACHE_MAX_ENTRIES = 200",
    "TAB_NAMING_CACHE_MAX_BYTES = 262144",
    "3 structures · C8H10N4O2",
    "curated index",
  ]) {
    assert.ok(contracts.includes(marker), `contracts.md must document ${marker}`);
  }
  assert.ok(contracts.includes("src/core/commonNames.json"));
  assert.ok(contracts.includes("naming-cache.json"));

  const testing = read("docs/testing.md");
  assert.ok(testing.includes("e2e/tab-naming.spec.ts"));
  assert.ok(testing.includes("/v2/names/pubchem"));
  const adr = read("docs/planning/adr/0020-tab-naming.md");
  assert.ok(adr.includes("/v2/names/pubchem"));
  assert.ok(adr.includes("naming-cache.json"));
});
