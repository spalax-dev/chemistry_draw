import { afterEach, describe, expect, it, vi } from "vitest";

import {
  TAB_NAMING_DEBOUNCE_MS,
  type NamingClientResult,
  type NamingStructureInput,
  type ResolvedTabNaming,
} from "./tabNaming";
import type { NamingCacheDocument, NamingCacheLookup } from "./namingCache";
import { createNamingScheduler, type NamingSchedulerTab } from "./namingScheduler";

const ASPIRIN_KET = '{"root":{"nodes":[{"$ref":"mol0"}]},"mol0":{"type":"molecule"}}';
const ETHANOL_KET = '{"root":{"nodes":[{"$ref":"mol0"}]},"mol0":{"type":"molecule","atoms":[]}}';
const UNKNOWN_KET = '{"root":{"nodes":[{"$ref":"mol0"}]},"mol0":{"type":"molecule","atoms":[1]}}';

const ASPIRIN: NamingStructureInput = {
  canonicalSmiles: "CC(=O)Oc1ccccc1C(=O)O",
  formula: "C9H8O4",
};
const ASPIRIN_IDENTITY = `smiles:${ASPIRIN.canonicalSmiles}`;
const ETHANOL: NamingStructureInput = { canonicalSmiles: "CCO", formula: "C2H6O" };
const ETHANOL_IDENTITY = `smiles:${ETHANOL.canonicalSmiles}`;
const UNKNOWN: NamingStructureInput = { canonicalSmiles: "CCN", formula: "C2H7N" };
const UNKNOWN_IDENTITY = `smiles:${UNKNOWN.canonicalSmiles}`;
const THREE_STRUCTURES: NamingStructureInput = {
  canonicalSmiles: "CCO.CCO.CCO",
  formula: "C6H18O3",
};

type TestTab = NamingSchedulerTab & { dirty?: boolean };

function tab(overrides: Partial<TestTab> & { id: string }): TestTab {
  return { path: null, name: null, ket: ETHANOL_KET, ...overrides };
}

function cachedLookup(cache: NamingCacheDocument | null, identity: string): NamingCacheLookup {
  if (cache === null) return { state: "miss" };
  const entry = cache.entries.find((item) => item.identity === identity);
  if (entry === undefined) return { state: "miss" };
  return entry.name === null ? { state: "negative" } : { state: "positive", name: entry.name };
}

async function settle(): Promise<void> {
  for (let index = 0; index < 12; index += 1) {
    await Promise.resolve();
  }
}

function deferredResult(): {
  promise: Promise<NamingClientResult>;
  resolve: (result: NamingClientResult) => void;
} {
  let resolve!: (result: NamingClientResult) => void;
  const promise = new Promise<NamingClientResult>((fulfill) => {
    resolve = fulfill;
  });
  return { promise, resolve };
}

function setup(
  overrides: Partial<{
    describe: (ket: string) => Promise<NamingStructureInput | null>;
    curatedName: (identity: string) => string | null;
    lookupCache: (identity: string) => NamingCacheLookup | Promise<NamingCacheLookup>;
    lookupOnline: (identity: string) => Promise<NamingClientResult>;
    onTabNaming: (tabId: string, naming: ResolvedTabNaming) => void;
    onCacheWrite: (identity: string, name: string | null) => void;
  }> = {},
) {
  const emitted: Array<{ tabId: string; name: string; layer: string }> = [];
  const cacheWrites: Array<{ identity: string; name: string | null }> = [];
  const describe =
    overrides.describe ??
    vi.fn(async (ket: string) => {
      if (ket === ASPIRIN_KET) return ASPIRIN;
      if (ket === ETHANOL_KET) return ETHANOL;
      if (ket === UNKNOWN_KET) return UNKNOWN;
      return null;
    });
  const curatedName =
    overrides.curatedName ??
    vi.fn((identity: string) => (identity === ASPIRIN_IDENTITY ? "Aspirin" : null));
  const lookupCache = overrides.lookupCache ?? vi.fn(() => ({ state: "miss" as const }));
  const lookupOnline =
    overrides.lookupOnline ??
    vi.fn(async (identity: string): Promise<NamingClientResult> => {
      if (identity === ETHANOL_IDENTITY) {
        return { ok: true, identity, source: "pubchem", name: "Ethanol" };
      }
      return { ok: true, identity, source: "pubchem", name: null };
    });
  const onTabNaming =
    overrides.onTabNaming ??
    vi.fn((tabId: string, naming: ResolvedTabNaming) => {
      emitted.push({ tabId, name: naming.name, layer: naming.layer });
    });
  const onCacheWrite =
    overrides.onCacheWrite ??
    vi.fn((identity: string, name: string | null) => {
      cacheWrites.push({ identity, name });
    });

  const scheduler = createNamingScheduler({
    describe,
    curatedName,
    lookupCache,
    lookupOnline,
    onTabNaming,
    onCacheWrite,
  });

  return {
    scheduler,
    emitted,
    cacheWrites,
    describe,
    curatedName,
    lookupCache,
    lookupOnline,
    onTabNaming,
    onCacheWrite,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("naming scheduler debounce and background all-tab naming", () => {
  it("waits 500 ms after a content change before extracting a tab", async () => {
    vi.useFakeTimers();
    const { scheduler, describe, emitted } = setup();

    scheduler.sync([tab({ id: "tab-1", ket: ETHANOL_KET })]);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS - 1);

    expect(describe).not.toHaveBeenCalled();
    expect(emitted).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    await settle();

    expect(describe).toHaveBeenCalledTimes(1);
    expect(describe).toHaveBeenCalledWith(ETHANOL_KET);
  });

  it("coalesces rapid content changes into one extraction of the latest committed ket", async () => {
    vi.useFakeTimers();
    const { scheduler, describe } = setup();

    scheduler.sync([tab({ id: "tab-1", ket: ETHANOL_KET })]);
    await vi.advanceTimersByTimeAsync(300);
    scheduler.sync([tab({ id: "tab-1", ket: UNKNOWN_KET })]);
    await vi.advanceTimersByTimeAsync(300);
    await settle();

    expect(describe).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS - 300);
    await settle();

    expect(describe).toHaveBeenCalledTimes(1);
    expect(describe).toHaveBeenCalledWith(UNKNOWN_KET);
  });

  it("schedules only the tab whose content changed", async () => {
    vi.useFakeTimers();
    const { scheduler, describe } = setup({
      describe: vi.fn(async (ket: string) => (ket === ASPIRIN_KET ? ASPIRIN : ETHANOL)),
    });

    scheduler.sync([
      tab({ id: "tab-1", ket: ASPIRIN_KET }),
      tab({ id: "tab-2", ket: ETHANOL_KET }),
    ]);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();
    expect(describe).toHaveBeenCalledTimes(2);

    vi.mocked(describe).mockClear();
    scheduler.sync([
      tab({ id: "tab-1", ket: ASPIRIN_KET }),
      tab({ id: "tab-2", ket: UNKNOWN_KET }),
    ]);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();

    expect(describe).toHaveBeenCalledTimes(1);
    expect(describe).toHaveBeenCalledWith(UNKNOWN_KET);
  });

  it("names every open tab in the background, not only the active or last one", async () => {
    vi.useFakeTimers();
    const { scheduler, describe, emitted } = setup();

    scheduler.sync([
      tab({ id: "tab-1", ket: ASPIRIN_KET }),
      tab({ id: "tab-2", ket: ETHANOL_KET }),
      tab({ id: "tab-3", ket: UNKNOWN_KET }),
    ]);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();

    expect(describe).toHaveBeenCalledTimes(3);
    expect(emitted).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tabId: "tab-1", name: "Aspirin", layer: "curated" }),
        expect.objectContaining({ tabId: "tab-2", name: "C2H6O", layer: "descriptor" }),
        expect.objectContaining({ tabId: "tab-3", name: "C2H7N", layer: "descriptor" }),
      ]),
    );
  });

  it("names saved-file context and empty canvases immediately with no extraction or lookup", async () => {
    vi.useFakeTimers();
    const { scheduler, describe, lookupCache, lookupOnline, emitted } = setup();

    scheduler.sync([
      tab({ id: "tab-file", path: "/tmp/benzene.ket", ket: ETHANOL_KET }),
      tab({ id: "tab-import", name: "benzene", ket: ETHANOL_KET }),
      tab({ id: "tab-empty", ket: "" }),
      tab({ id: "tab-empty-ket", ket: '{"root":{"nodes":[]}}' }),
    ]);
    await settle();

    expect(emitted).toEqual([
      { tabId: "tab-file", name: "benzene", layer: "file" },
      { tabId: "tab-import", name: "benzene", layer: "file" },
      { tabId: "tab-empty", name: "Untitled", layer: "untitled" },
      { tabId: "tab-empty-ket", name: "Untitled", layer: "untitled" },
    ]);
    expect(describe).not.toHaveBeenCalled();
    expect(lookupCache).not.toHaveBeenCalled();
    expect(lookupOnline).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never mutates path, ket or dirty state on the supplied tabs", async () => {
    vi.useFakeTimers();
    const { scheduler } = setup();
    const tabs: TestTab[] = [
      tab({ id: "tab-1", ket: ASPIRIN_KET, dirty: true }),
      tab({ id: "tab-2", path: "/tmp/ethanol.ket", ket: ETHANOL_KET, dirty: false }),
    ];
    const snapshot = structuredClone(tabs);
    Object.freeze(tabs[0]);
    Object.freeze(tabs[1]);

    scheduler.sync(tabs);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();

    expect(tabs).toEqual(snapshot);
  });
});

describe("naming scheduler layer resolution", () => {
  it("uses a curated local name without reading the cache or calling the sidecar", async () => {
    vi.useFakeTimers();
    const { scheduler, lookupCache, lookupOnline, emitted } = setup();

    scheduler.sync([tab({ id: "tab-1", ket: ASPIRIN_KET })]);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();

    expect(emitted).toContainEqual({ tabId: "tab-1", name: "Aspirin", layer: "curated" });
    expect(lookupCache).not.toHaveBeenCalled();
    expect(lookupOnline).not.toHaveBeenCalled();
  });

  it("uses a cached positive name before any online request", async () => {
    vi.useFakeTimers();
    const cache: NamingCacheDocument = {
      schema_version: 1,
      updated_at: "2026-12-22T12:00:00.000Z",
      entries: [
        {
          identity: ETHANOL_IDENTITY,
          name: "Cached Ethanol",
          cached_at: "2026-12-22T12:00:00.000Z",
        },
      ],
    };
    const { scheduler, lookupOnline, emitted } = setup({
      lookupCache: (identity) => cachedLookup(cache, identity),
    });

    scheduler.sync([tab({ id: "tab-1", ket: ETHANOL_KET })]);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();

    expect(emitted).toContainEqual({
      tabId: "tab-1",
      name: "Cached Ethanol",
      layer: "cached",
    });
    expect(lookupOnline).not.toHaveBeenCalled();
  });

  it("uses the descriptor without an online request for a cached no-match entry", async () => {
    vi.useFakeTimers();
    const cache: NamingCacheDocument = {
      schema_version: 1,
      updated_at: "2026-12-22T12:00:00.000Z",
      entries: [
        {
          identity: UNKNOWN_IDENTITY,
          name: null,
          cached_at: "2026-12-22T12:00:00.000Z",
        },
      ],
    };
    const { scheduler, lookupOnline, emitted } = setup({
      lookupCache: (identity) => cachedLookup(cache, identity),
    });

    scheduler.sync([tab({ id: "tab-1", ket: UNKNOWN_KET })]);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();

    expect(emitted).toContainEqual({ tabId: "tab-1", name: "C2H7N", layer: "descriptor" });
    expect(lookupOnline).not.toHaveBeenCalled();
  });

  it("shows the local descriptor immediately, then upgrades to a live online name and caches it", async () => {
    vi.useFakeTimers();
    const pending = deferredResult();
    const lookupOnline = vi.fn((identity: string) => {
      expect(identity).toBe(ETHANOL_IDENTITY);
      return pending.promise;
    });
    const { scheduler, emitted, cacheWrites } = setup({ lookupOnline });

    scheduler.sync([tab({ id: "tab-1", ket: ETHANOL_KET })]);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();

    expect(emitted).toContainEqual({ tabId: "tab-1", name: "C2H6O", layer: "descriptor" });
    expect(lookupOnline).toHaveBeenCalledTimes(1);

    pending.resolve({ ok: true, identity: ETHANOL_IDENTITY, source: "pubchem", name: "Ethanol" });
    await settle();

    expect(emitted).toContainEqual({ tabId: "tab-1", name: "Ethanol", layer: "online" });
    expect(cacheWrites).toEqual([{ identity: ETHANOL_IDENTITY, name: "Ethanol" }]);
  });

  it("renders multi-component descriptors with the exact structure grammar", async () => {
    vi.useFakeTimers();
    const { scheduler, emitted } = setup({
      describe: async () => THREE_STRUCTURES,
      curatedName: () => null,
      lookupOnline: async (identity) => ({ ok: true, identity, source: "pubchem", name: null }),
    });

    scheduler.sync([tab({ id: "tab-1", ket: UNKNOWN_KET })]);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();

    expect(emitted).toContainEqual({
      tabId: "tab-1",
      name: "3 structures · C6H18O3",
      layer: "descriptor",
    });
  });

  it("keeps the descriptor on a completed no-match result and caches the negative entry", async () => {
    vi.useFakeTimers();
    const pending = deferredResult();
    const lookupOnline = vi.fn((identity: string) => {
      expect(identity).toBe(UNKNOWN_IDENTITY);
      return pending.promise;
    });
    const { scheduler, emitted, cacheWrites } = setup({ lookupOnline });

    scheduler.sync([tab({ id: "tab-1", ket: UNKNOWN_KET })]);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();
    const beforeResult = [...emitted];

    pending.resolve({ ok: true, identity: UNKNOWN_IDENTITY, source: "pubchem", name: null });
    await settle();

    expect(emitted).toEqual(beforeResult);
    expect(emitted).toContainEqual({ tabId: "tab-1", name: "C2H7N", layer: "descriptor" });
    expect(cacheWrites).toEqual([{ identity: UNKNOWN_IDENTITY, name: null }]);
  });
});

describe("naming scheduler dedupe, stale results and failures", () => {
  it("deduplicates one in-flight online lookup per identity and updates every matching tab", async () => {
    vi.useFakeTimers();
    const pending = deferredResult();
    const lookupOnline = vi.fn((identity: string) => {
      expect(identity).toBe(ETHANOL_IDENTITY);
      return pending.promise;
    });
    const { scheduler, emitted, cacheWrites } = setup({
      lookupOnline,
      describe: async () => ETHANOL,
      curatedName: () => null,
    });

    scheduler.sync([
      tab({ id: "tab-1", ket: "ket-one" }),
      tab({ id: "tab-2", ket: "ket-two" }),
      tab({ id: "tab-3", ket: "ket-three" }),
    ]);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();

    expect(lookupOnline).toHaveBeenCalledTimes(1);
    expect(emitted.filter((item) => item.layer === "descriptor")).toHaveLength(3);

    pending.resolve({ ok: true, identity: ETHANOL_IDENTITY, source: "pubchem", name: "Ethanol" });
    await settle();

    for (const tabId of ["tab-1", "tab-2", "tab-3"]) {
      expect(emitted).toContainEqual({ tabId, name: "Ethanol", layer: "online" });
    }
    expect(cacheWrites).toEqual([{ identity: ETHANOL_IDENTITY, name: "Ethanol" }]);
  });

  it("ignores a stale online result after the tab identity changed", async () => {
    vi.useFakeTimers();
    const oldResult = deferredResult();
    const newResult = deferredResult();
    const lookupOnline = vi.fn((identity: string) =>
      identity === ETHANOL_IDENTITY ? oldResult.promise : newResult.promise,
    );
    const { scheduler, emitted } = setup({ lookupOnline });

    scheduler.sync([tab({ id: "tab-1", ket: ETHANOL_KET })]);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();

    scheduler.sync([tab({ id: "tab-1", ket: UNKNOWN_KET })]);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();

    oldResult.resolve({ ok: true, identity: ETHANOL_IDENTITY, source: "pubchem", name: "Ethanol" });
    await settle();

    expect(emitted).not.toContainEqual({ tabId: "tab-1", name: "Ethanol", layer: "online" });
    expect(emitted).toContainEqual({ tabId: "tab-1", name: "C2H7N", layer: "descriptor" });
  });

  it("retains the previous automatic name and skips cache writes on a failed lookup", async () => {
    vi.useFakeTimers();
    const lookupOnline = vi.fn(async (): Promise<NamingClientResult> => ({
      ok: false,
      error: {
        code: "unavailable",
        message: "PubChem is unreachable. Check your network connection and try again.",
        retry_after_seconds: null,
      },
    }));
    const { scheduler, emitted, cacheWrites } = setup({ lookupOnline });

    scheduler.sync([tab({ id: "tab-1", ket: ETHANOL_KET })]);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();
    const afterFailure = [...emitted];

    expect(afterFailure).toContainEqual({ tabId: "tab-1", name: "C2H6O", layer: "descriptor" });
    expect(afterFailure.some((item) => item.layer === "untitled")).toBe(false);
    expect(cacheWrites).toEqual([]);
    expect(emitted).toEqual(afterFailure);
    expect(lookupOnline).toHaveBeenCalledTimes(1);
  });

  it("retains the previous automatic name when later extraction fails", async () => {
    vi.useFakeTimers();
    let current: NamingStructureInput | null = ETHANOL;
    const { scheduler, emitted, onTabNaming } = setup({
      describe: async () => current,
      curatedName: () => null,
      lookupOnline: async (identity) => ({ ok: true, identity, source: "pubchem", name: null }),
    });

    scheduler.sync([tab({ id: "tab-1", ket: ETHANOL_KET })]);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();
    const before = [...emitted];
    vi.mocked(onTabNaming).mockClear();

    current = null;
    scheduler.sync([tab({ id: "tab-1", ket: UNKNOWN_KET })]);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();

    expect(onTabNaming).not.toHaveBeenCalled();
    expect(emitted).toEqual(before);
  });

  it("falls back to Untitled when extraction fails on a tab with no previous automatic name", async () => {
    vi.useFakeTimers();
    const { scheduler, emitted } = setup({ describe: async () => null });

    scheduler.sync([tab({ id: "tab-1", ket: UNKNOWN_KET })]);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();

    expect(emitted).toEqual([{ tabId: "tab-1", name: "Untitled", layer: "untitled" }]);
  });

  it("allows a later content change to retry after a transient failure", async () => {
    vi.useFakeTimers();
    let attempts = 0;
    const lookupOnline = vi.fn(async (identity: string): Promise<NamingClientResult> => {
      attempts += 1;
      if (attempts === 1) {
        return {
          ok: false,
          error: { code: "timeout", message: "Timed out.", retry_after_seconds: null },
        };
      }
      return { ok: true, identity, source: "pubchem", name: "Ethanol" };
    });
    const { scheduler, emitted } = setup({
      lookupOnline,
      describe: async () => ETHANOL,
      curatedName: () => null,
    });

    scheduler.sync([tab({ id: "tab-1", ket: ETHANOL_KET })]);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();
    expect(lookupOnline).toHaveBeenCalledTimes(1);

    scheduler.sync([tab({ id: "tab-1", ket: "ket-retry" })]);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();

    expect(lookupOnline).toHaveBeenCalledTimes(2);
    expect(emitted).toContainEqual({ tabId: "tab-1", name: "Ethanol", layer: "online" });
  });

  it("cancels pending work for removed tabs and on dispose", async () => {
    vi.useFakeTimers();
    const { scheduler, describe } = setup();

    scheduler.sync([tab({ id: "tab-1", ket: ETHANOL_KET })]);
    scheduler.sync([]);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();
    expect(describe).not.toHaveBeenCalled();

    scheduler.sync([tab({ id: "tab-2", ket: ETHANOL_KET })]);
    scheduler.dispose();
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();
    expect(describe).not.toHaveBeenCalled();
  });

  it("force-resyncs all tabs when the sidecar becomes available", async () => {
    vi.useFakeTimers();
    const { scheduler, describe } = setup();

    scheduler.sync([tab({ id: "tab-1", ket: ETHANOL_KET })]);
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();
    expect(describe).toHaveBeenCalledTimes(1);

    scheduler.sync([tab({ id: "tab-1", ket: ETHANOL_KET })], { force: true });
    await vi.advanceTimersByTimeAsync(TAB_NAMING_DEBOUNCE_MS);
    await settle();

    expect(describe).toHaveBeenCalledTimes(2);
  });
});
