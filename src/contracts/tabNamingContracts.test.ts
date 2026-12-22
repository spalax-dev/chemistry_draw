import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  CURATED_COMMON_NAMES_SCHEMA_VERSION,
  NAMING_LAYER_LABELS,
  NAMING_LAYER_ORDER,
  TAB_NAMING_DEBOUNCE_MS,
  TAB_NAMING_IDENTITY_MAX_CHARS,
  TAB_NAMING_NAME_MAX_CHARS,
  isValidStructureIdentity,
} from "../core/tabNaming";
import {
  TAB_NAMING_CACHE_FILE_NAME,
  TAB_NAMING_CACHE_MAX_BYTES,
  TAB_NAMING_CACHE_MAX_ENTRIES,
  TAB_NAMING_CACHE_SCHEMA_VERSION,
} from "../core/namingCache";
import { NAMING_CLIENT_TIMEOUT_MS, NAMING_PUBCHEM_ROUTE } from "../services/namingClient";

function readSource(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

const NAMING_CORE = ["tabNaming.ts", "namingCache.ts", "namingScheduler.ts"];

const NAMING_FRONTEND_FILES = [
  ...NAMING_CORE.map((name) => `../core/${name}`),
  "../services/namingClient.ts",
  "../services/namingDescribe.ts",
  "../services/namingCacheStore.ts",
  "../app/hooks/useTabNaming.ts",
];

describe("tab naming contract constants", () => {
  it("pins the documented naming, cache, client and layer bounds", () => {
    expect(TAB_NAMING_DEBOUNCE_MS).toBe(500);
    expect(TAB_NAMING_IDENTITY_MAX_CHARS).toBe(4096);
    expect(TAB_NAMING_NAME_MAX_CHARS).toBe(256);
    expect(CURATED_COMMON_NAMES_SCHEMA_VERSION).toBe(1);
    expect(TAB_NAMING_CACHE_SCHEMA_VERSION).toBe(1);
    expect(TAB_NAMING_CACHE_FILE_NAME).toBe("naming-cache.json");
    expect(TAB_NAMING_CACHE_MAX_ENTRIES).toBe(200);
    expect(TAB_NAMING_CACHE_MAX_BYTES).toBe(262144);
    expect(NAMING_PUBCHEM_ROUTE).toBe("/v2/names/pubchem");
    expect(NAMING_CLIENT_TIMEOUT_MS).toBe(6000);
    expect(NAMING_LAYER_ORDER).toEqual([
      "file",
      "curated",
      "cached",
      "online",
      "descriptor",
      "untitled",
    ]);
    expect(new Set(Object.values(NAMING_LAYER_LABELS)).size).toBe(NAMING_LAYER_ORDER.length);
  });
});

describe("shipped curated common-name index", () => {
  it("is valid schema-1 read-only data with unique bounded identities and names", () => {
    const raw = JSON.parse(readSource("../core/commonNames.json")) as {
      schema_version?: unknown;
      entries?: unknown;
    };

    expect(raw.schema_version).toBe(CURATED_COMMON_NAMES_SCHEMA_VERSION);
    expect(Array.isArray(raw.entries)).toBe(true);

    const entries = raw.entries as Array<{ identity?: unknown; name?: unknown }>;
    expect(entries.length).toBeGreaterThan(0);

    const identities = new Set<string>();
    for (const entry of entries) {
      expect(typeof entry.identity).toBe("string");
      expect(typeof entry.name).toBe("string");
      const identity = entry.identity as string;
      const name = entry.name as string;
      expect(isValidStructureIdentity(identity)).toBe(true);
      expect(identity).toBe(identity.trim());
      expect(identity.length).toBeLessThanOrEqual(TAB_NAMING_IDENTITY_MAX_CHARS);
      expect(name).toBe(name.trim());
      expect(name.length).toBeGreaterThan(0);
      expect(name.length).toBeLessThanOrEqual(TAB_NAMING_NAME_MAX_CHARS);
      expect(identities.has(identity)).toBe(false);
      identities.add(identity);
    }

    expect(identities.has("smiles:CC(=O)Oc1ccccc1C(=O)O")).toBe(true);
    expect(identities.has("smiles:CN1C=NC2=C1C(=O)N(C)C(=O)N2C")).toBe(true);
  });
});

describe("tab naming layer boundaries", () => {
  it("keeps core naming modules pure (no React, Tauri, DOM storage, network or console)", () => {
    for (const name of NAMING_CORE) {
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

  it("keeps the naming client free of Tauri imports and direct upstream hosts", () => {
    const source = readSource("../services/namingClient.ts");

    expect(source).not.toMatch(/@tauri-apps\//);
    expect(source).toContain("/v2/names/pubchem");
    expect(source).toContain("NAMING_CLIENT_TIMEOUT_MS = 6000");
    expect(source).toContain("AbortController");
    expect(source).toContain("JSON.stringify({ identity })");
    expect(source).not.toMatch(/\bconsole\./);
    expect(source).not.toMatch(/pubchem\.ncbi\.nlm\.nih\.gov/i);
    expect(source).not.toMatch(/PUG REST/i);
  });

  it("reads local Indigo data through existing loopback routes only", () => {
    const source = readSource("../services/namingDescribe.ts");

    expect(source).not.toMatch(/@tauri-apps\//);
    expect(source).toContain("/indigo/convert");
    expect(source).toContain("/indigo/calculate");
    expect(source).toContain("chemical/x-daylight-smiles");
    expect(source).not.toMatch(/\bconsole\./);
    expect(source).not.toMatch(/pubchem\.ncbi\.nlm\.nih\.gov/i);
  });

  it("keeps the naming cache adapter on app-data naming-cache.json with atomic writes and no legacy migration", () => {
    const source = readSource("../services/namingCacheStore.ts");

    expect(source).toMatch(/from\s+["']@tauri-apps\/api\/core["']/);
    expect(source).toMatch(/from\s+["']@tauri-apps\/api\/path["']/);
    expect(source).toMatch(/from\s+["']@tauri-apps\/plugin-fs["']/);
    expect(source).toContain("TAB_NAMING_CACHE_FILE_NAME");
    expect(source).toContain("appDataDir");
    expect(source).toContain("rename");
    expect(source).toContain(".tmp");
    expect(source).not.toContain("ChemistryDraw");
    expect(source).not.toMatch(/\blocalStorage\b/);
    expect(source).not.toMatch(/\bsetMolecule\b/);
    expect(source).not.toMatch(/\bcreateTab\b|\bopenTab\b/);
  });

  it("wires the naming app hook to core scheduling and adapters without UI or mutation", () => {
    const source = readSource("../app/hooks/useTabNaming.ts");

    expect(source).toMatch(/export\s+function\s+useTabNaming\b/);
    expect(source).toMatch(/createNamingScheduler/);
    expect(source).toMatch(/describeKet/);
    expect(source).toMatch(/lookupCommonName/);
    expect(source).toMatch(/loadNamingCache|saveNamingCache/);
    expect(source).toMatch(/curatedCommonName/);
    expect(source).toMatch(/\bnamingByTabId\b/);
    expect(source).not.toMatch(/from\s+["']@tauri-apps\//);
    expect(source).not.toMatch(/\bfetch\s*\(/);
    expect(source).not.toMatch(/\bsetMolecule\b/);
    expect(source).not.toMatch(/\bsetTabs\b/);
    expect(source).not.toMatch(/from\s+["'][^"']*\/ui\//);
    expect(source).not.toMatch(/\bconsole\./);
  });

  it("never sends documents, images, paths or identities to logs and never contacts PubChem from the webview", () => {
    for (const file of NAMING_FRONTEND_FILES) {
      const source = readSource(file);
      expect(source, file).not.toMatch(/pubchem\.ncbi\.nlm\.nih\.gov/i);
      expect(source, file).not.toMatch(/PUG REST/i);

      const consoleLines = source.split("\n").filter((line) => /\bconsole\./.test(line));
      for (const line of consoleLines) {
        expect(line, `${file}: ${line}`).not.toMatch(
          /\bidentity\b|\bsmiles\b|\bket\b|\bname\b|\bpath\b|\bimage\b|\bsecret\b/i,
        );
      }
    }
  });

  it("keeps the Save As and tooltip contract free of inline rename or candidate cycling", () => {
    const source = readSource("../core/tabNaming.ts");

    expect(source).toMatch(/namingSaveAsSuggestion/);
    expect(source).toMatch(/sanitizeNamingFileStem/);
    expect(source).toMatch(/NAMING_LAYER_LABELS/);
    expect(source).not.toMatch(/renameTab|inlineRename|candidatePicker/i);
  });
});
