import { describe, expect, it } from "vitest";

import {
  CURATED_COMMON_NAMES,
  CURATED_COMMON_NAMES_SCHEMA_VERSION,
  NAMING_LAYER_LABELS,
  NAMING_LAYER_ORDER,
  NAMING_SAVE_EXTENSION,
  NAMING_SAVE_FALLBACK_STEM,
  TAB_NAMING_DEBOUNCE_MS,
  TAB_NAMING_IDENTITY_MAX_CHARS,
  TAB_NAMING_NAME_MAX_CHARS,
  curatedCommonName,
  describeNamingStructure,
  fileContextName,
  isValidStructureIdentity,
  namingDescriptor,
  namingLayerLabel,
  namingSaveAsSuggestion,
  namingTooltip,
  normalizeCanonicalSmiles,
  normalizeStructureIdentity,
  parseCuratedCommonNames,
  resolveTabNaming,
  sanitizeNamingFileStem,
  structureComponentCount,
  structureIdentityForCanonicalSmiles,
  type NamingLayer,
} from "./tabNaming";

const ASPIRIN_SMILES = "CC(=O)Oc1ccccc1C(=O)O";
const ASPIRIN_IDENTITY = `smiles:${ASPIRIN_SMILES}`;
const CAFFEINE_SMILES = "CN1C=NC2=C1C(=O)N(C)C(=O)N2C";

describe("tab naming contract constants", () => {
  it("pins the documented debounce, identity, name, layer and Save As values", () => {
    expect(TAB_NAMING_DEBOUNCE_MS).toBe(500);
    expect(TAB_NAMING_IDENTITY_MAX_CHARS).toBe(4096);
    expect(TAB_NAMING_NAME_MAX_CHARS).toBe(256);
    expect(NAMING_SAVE_FALLBACK_STEM).toBe("untitled");
    expect(NAMING_SAVE_EXTENSION).toBe(".ket");
    expect(NAMING_LAYER_ORDER).toEqual([
      "file",
      "curated",
      "cached",
      "online",
      "descriptor",
      "untitled",
    ]);
    expect(NAMING_LAYER_LABELS).toEqual({
      file: "Saved file",
      curated: "Curated common name",
      cached: "Cached common name",
      online: "Online common name",
      descriptor: "Local descriptor",
      untitled: "Untitled",
    });
  });

  it("gives every naming layer a distinct human label and tooltip", () => {
    const labels = NAMING_LAYER_ORDER.map((layer) => namingLayerLabel(layer));
    expect(new Set(labels).size).toBe(NAMING_LAYER_ORDER.length);
    expect(labels).toEqual([
      "Saved file",
      "Curated common name",
      "Cached common name",
      "Online common name",
      "Local descriptor",
      "Untitled",
    ]);
    for (const layer of NAMING_LAYER_ORDER) {
      const tooltip = namingTooltip({ name: "Example", layer });
      expect(tooltip).toContain(NAMING_LAYER_LABELS[layer]);
    }
  });
});

describe("tab naming layer precedence", () => {
  it("lets a saved file path base name win over every automatic layer", () => {
    const resolved = resolveTabNaming({
      path: "/tmp/drawn/benzene.ket",
      name: "imported-name",
      emptyCanvas: true,
      curatedName: "Aspirin",
      cached: { state: "positive", name: "CachedAspirin" },
      onlineName: "OnlineAspirin",
      descriptor: "C9H8O4",
    });

    expect(resolved).toEqual({ name: "benzene", layer: "file" });
  });

  it("lets an imported source name win over automatic layers", () => {
    const resolved = resolveTabNaming({
      path: null,
      name: "benzene",
      curatedName: "Aspirin",
      descriptor: "C9H8O4",
    });

    expect(resolved).toEqual({ name: "benzene", layer: "file" });
  });

  it("returns Untitled for an empty canvas with no extraction or lookup candidates", () => {
    expect(
      resolveTabNaming({
        path: null,
        name: null,
        emptyCanvas: true,
        curatedName: "Aspirin",
        descriptor: "C9H8O4",
        previous: { name: "Ethanol", layer: "online" },
      }),
    ).toEqual({ name: "Untitled", layer: "untitled" });
  });

  it("prefers a curated exact name over cached, online and descriptor names", () => {
    const resolved = resolveTabNaming({
      path: null,
      name: null,
      emptyCanvas: false,
      curatedName: "Aspirin",
      cached: { state: "positive", name: "CachedAspirin" },
      onlineName: "OnlineAspirin",
      descriptor: "C9H8O4",
    });

    expect(resolved).toEqual({ name: "Aspirin", layer: "curated" });
  });

  it("prefers a cached positive name over online and descriptor names", () => {
    const resolved = resolveTabNaming({
      path: null,
      name: null,
      emptyCanvas: false,
      curatedName: null,
      cached: { state: "positive", name: "CachedAspirin" },
      onlineName: "OnlineAspirin",
      descriptor: "C9H8O4",
    });

    expect(resolved).toEqual({ name: "CachedAspirin", layer: "cached" });
  });

  it("uses a live online name over a descriptor when no curated or cached positive exists", () => {
    const resolved = resolveTabNaming({
      path: null,
      name: null,
      emptyCanvas: false,
      curatedName: null,
      cached: { state: "miss" },
      onlineName: "Ethanol",
      descriptor: "C2H6O",
    });

    expect(resolved).toEqual({ name: "Ethanol", layer: "online" });
  });

  it("shows the local descriptor for a cached no-match even if a stale online name is supplied", () => {
    const resolved = resolveTabNaming({
      path: null,
      name: null,
      emptyCanvas: false,
      curatedName: null,
      cached: { state: "negative" },
      onlineName: "StaleOnlineName",
      descriptor: "C2H6O",
    });

    expect(resolved).toEqual({ name: "C2H6O", layer: "descriptor" });
  });

  it("keeps the previous automatic name when no current local layer is derivable", () => {
    const previous = { name: "Ethanol", layer: "online" as const };

    expect(
      resolveTabNaming({
        path: null,
        name: null,
        emptyCanvas: false,
        descriptor: null,
        previous,
      }),
    ).toEqual(previous);
  });

  it("falls back to Untitled when there is no usable layer and no previous automatic name", () => {
    expect(
      resolveTabNaming({
        path: null,
        name: null,
        emptyCanvas: false,
        curatedName: null,
        cached: { state: "negative" },
        descriptor: null,
        previous: { name: "Untitled", layer: "untitled" },
      }),
    ).toEqual({ name: "Untitled", layer: "untitled" });
  });
});

describe("structure identity and canonical SMILES", () => {
  it("builds a trimmed smiles:<canonical SMILES> identity within the contract bounds", () => {
    expect(structureIdentityForCanonicalSmiles(`  ${ASPIRIN_SMILES}  `)).toBe(ASPIRIN_IDENTITY);
    expect(normalizeStructureIdentity(` ${ASPIRIN_IDENTITY} `)).toBe(ASPIRIN_IDENTITY);
    expect(normalizeCanonicalSmiles(` ${ASPIRIN_SMILES} `)).toBe(ASPIRIN_SMILES);
    expect(isValidStructureIdentity(ASPIRIN_IDENTITY)).toBe(true);

    const maxSmiles = "C".repeat(TAB_NAMING_IDENTITY_MAX_CHARS - "smiles:".length);
    expect(isValidStructureIdentity(`smiles:${maxSmiles}`)).toBe(true);
    expect(isValidStructureIdentity(`smiles:${maxSmiles}C`)).toBe(false);
  });

  it("rejects missing prefixes, empty values, whitespace, control characters and over-long identities", () => {
    for (const value of [
      null,
      undefined,
      42,
      "",
      "   ",
      ASPIRIN_SMILES,
      "inchikey:BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
      "smiles:",
      "smiles:   ",
      "smiles:CC O",
      "smiles:CC\nO",
      "smiles:CC\u0001O",
      `smiles:${"C".repeat(TAB_NAMING_IDENTITY_MAX_CHARS)}`,
    ]) {
      expect(normalizeStructureIdentity(value)).toBeNull();
      expect(isValidStructureIdentity(value)).toBe(false);
    }
  });

  it("counts dot-separated disconnected components of a canonical SMILES", () => {
    expect(structureComponentCount(ASPIRIN_SMILES)).toBe(1);
    expect(structureComponentCount("CCO.CCO")).toBe(2);
    expect(structureComponentCount("CCO.CCO.CCO")).toBe(3);
    expect(structureComponentCount("")).toBe(0);
    expect(structureComponentCount("not a smiles")).toBe(0);
  });

  it("renders the exact single and multi-component descriptor grammar", () => {
    expect(namingDescriptor("C9H8O4", 1)).toBe("C9H8O4");
    expect(namingDescriptor("C8H10N4O2", 3)).toBe("3 structures · C8H10N4O2");
    expect(namingDescriptor(" C2H6O ", 1)).toBe("C2H6O");
    expect(namingDescriptor("", 1)).toBeNull();
    expect(namingDescriptor("C2H6O", 0)).toBeNull();
    expect(namingDescriptor("C2H6O", 1.5)).toBeNull();
  });

  it("describes a structure with canonical identity, formula, component count and descriptor", () => {
    const described = describeNamingStructure({
      canonicalSmiles: ` ${ASPIRIN_SMILES} `,
      formula: " C9H8O4 ",
    });

    expect(described).toEqual({
      canonicalSmiles: ASPIRIN_SMILES,
      identity: ASPIRIN_IDENTITY,
      formula: "C9H8O4",
      components: 1,
      descriptor: "C9H8O4",
    });

    const mixture = describeNamingStructure({
      canonicalSmiles: "CCO.CCO.CCO",
      formula: "C6H18O3",
    });
    expect(mixture?.components).toBe(3);
    expect(mixture?.descriptor).toBe("3 structures · C6H18O3");
  });

  it("returns null instead of inventing chemistry for underivable structures", () => {
    expect(describeNamingStructure({ canonicalSmiles: "", formula: "C9H8O4" })).toBeNull();
    expect(
      describeNamingStructure({ canonicalSmiles: "not a smiles", formula: "C9H8O4" }),
    ).toBeNull();
    expect(describeNamingStructure({ canonicalSmiles: ASPIRIN_SMILES, formula: "   " })).toBeNull();
    expect(
      describeNamingStructure({ canonicalSmiles: ASPIRIN_SMILES, formula: "x".repeat(65) }),
    ).toBeNull();
  });
});

describe("file context precedence", () => {
  it("derives the file context from a .ket path before an imported name", () => {
    expect(fileContextName({ path: "/tmp/benzene.ket", name: "imported" })).toBe("benzene");
    expect(fileContextName({ path: "C:\\work\\ethanol.ket", name: null })).toBe("ethanol");
    expect(fileContextName({ path: null, name: "benzene" })).toBe("benzene");
    expect(fileContextName({ path: null, name: "   " })).toBeNull();
    expect(fileContextName({ path: null, name: null })).toBeNull();
  });
});

describe("curated local common-name index", () => {
  it("ships a valid read-only schema-1 index with the curated Aspirin and Caffeine entries", () => {
    expect(CURATED_COMMON_NAMES_SCHEMA_VERSION).toBe(1);
    expect(CURATED_COMMON_NAMES.get(ASPIRIN_IDENTITY)).toBe("Aspirin");
    expect(CURATED_COMMON_NAMES.get(`smiles:${CAFFEINE_SMILES}`)).toBe("Caffeine");
    expect(curatedCommonName(ASPIRIN_IDENTITY)).toBe("Aspirin");
    expect(curatedCommonName(`smiles:${CAFFEINE_SMILES}`)).toBe("Caffeine");
    expect(curatedCommonName("smiles:CCO")).toBeNull();
    expect(curatedCommonName("Aspirin")).toBeNull();
  });

  it("parses valid entries and ignores malformed, duplicate or over-bound entries", () => {
    const index = parseCuratedCommonNames({
      schema_version: 1,
      entries: [
        { identity: ASPIRIN_IDENTITY, name: "  Aspirin  " },
        { identity: ASPIRIN_IDENTITY, name: "Duplicate Aspirin" },
        { identity: "smiles:CCO", name: "" },
        { identity: "CCO", name: "No Prefix" },
        { identity: "smiles:CCC", name: "x".repeat(TAB_NAMING_NAME_MAX_CHARS + 1) },
        { identity: `smiles:${"C".repeat(TAB_NAMING_IDENTITY_MAX_CHARS)}`, name: "Too Long" },
        { identity: 42, name: "Bad Identity" },
        { identity: "smiles:CCO", name: "Ethanol" },
      ],
    });

    expect(Array.from(index.entries())).toEqual([
      [ASPIRIN_IDENTITY, "Aspirin"],
      ["smiles:CCO", "Ethanol"],
    ]);
  });

  it("yields an empty index for a wrong schema or malformed document", () => {
    expect(parseCuratedCommonNames({ schema_version: 2, entries: [] }).size).toBe(0);
    expect(parseCuratedCommonNames({ schema_version: 1, entries: "no" }).size).toBe(0);
    expect(parseCuratedCommonNames("not an object").size).toBe(0);
    expect(parseCuratedCommonNames(null).size).toBe(0);
  });
});

describe("Save As filename suggestion", () => {
  it("sanitizes automatic names into a filesystem-safe .ket filename", () => {
    const examples: Array<[string | null | undefined, string]> = [
      ["Aspirin", "Aspirin.ket"],
      ["3 structures · C8H10N4O2", "3 structures · C8H10N4O2.ket"],
      [null, "untitled.ket"],
      ["  a<b>:c/d\\e|f?g*h..  ", "abcdefgh.ket"],
      ["alpha   beta", "alpha beta.ket"],
      ["name...   ", "name.ket"],
      ["\u0000\u0001\u007f", "untitled.ket"],
      ["", "untitled.ket"],
      [undefined, "untitled.ket"],
    ];

    for (const [automaticName, suggested] of examples) {
      expect(sanitizeNamingFileStem(automaticName)).toBe(suggested.replace(/\.ket$/, ""));
      expect(namingSaveAsSuggestion(automaticName)).toBe(suggested);
    }
  });

  it("keeps the layer type exhaustive", () => {
    const layers: NamingLayer[] = ["file", "curated", "cached", "online", "descriptor", "untitled"];
    expect(layers.every((layer) => typeof namingLayerLabel(layer) === "string")).toBe(true);
  });
});
