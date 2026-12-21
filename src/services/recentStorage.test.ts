import { afterEach, describe, expect, it, vi } from "vitest";

import { RECENT_LIMIT } from "../core/recentList";
import {
  LEGACY_RECENT_STORAGE_KEY,
  loadRecent,
  RECENT_STORAGE_KEY,
  saveRecent,
} from "./recentStorage";

const BENZENE = "/home/jorge/Documents/benzene.ket";
const TOLUENE = "/home/jorge/Documents/toluene.ket";
const PHENOL = "/home/jorge/Documents/phenol.ket";

/** A `Storage` stand-in backed by a `Map`, enough for load/save. */
function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));

  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key: string) => data.get(key) ?? null,
    key: (index: number) => Array.from(data.keys())[index] ?? null,
    removeItem: (key: string) => {
      data.delete(key);
    },
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

describe("storage keys", () => {
  it("uses zuro.recent as the canonical key and keeps the legacy key as fallback", () => {
    expect(RECENT_STORAGE_KEY).toBe("zuro.recent");
    expect(LEGACY_RECENT_STORAGE_KEY).toBe("chemistry-draw.recent");
  });
});

describe("loadRecent", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns an empty list when the key is missing", () => {
    vi.stubGlobal("localStorage", memoryStorage());

    expect(loadRecent()).toEqual([]);
  });

  it("returns an empty list for invalid JSON", () => {
    vi.stubGlobal("localStorage", memoryStorage({ [RECENT_STORAGE_KEY]: "{not json" }));

    expect(loadRecent()).toEqual([]);
  });

  it("returns an empty list when the stored value is not an array", () => {
    vi.stubGlobal(
      "localStorage",
      memoryStorage({ [RECENT_STORAGE_KEY]: JSON.stringify({ path: BENZENE }) }),
    );

    expect(loadRecent()).toEqual([]);
  });

  it("drops non-string entries and duplicates", () => {
    vi.stubGlobal(
      "localStorage",
      memoryStorage({
        [RECENT_STORAGE_KEY]: JSON.stringify([BENZENE, 42, null, BENZENE, TOLUENE]),
      }),
    );

    expect(loadRecent()).toEqual([BENZENE, TOLUENE]);
  });

  it("caps a long stored list at ten entries", () => {
    const paths = Array.from({ length: 15 }, (_, index) => `/doc-${index}.ket`);
    vi.stubGlobal("localStorage", memoryStorage({ [RECENT_STORAGE_KEY]: JSON.stringify(paths) }));

    expect(loadRecent()).toHaveLength(RECENT_LIMIT);
    expect(loadRecent()[0]).toBe(paths[0]);
  });

  it("returns an empty list when getItem throws", () => {
    const store = memoryStorage();
    vi.spyOn(store, "getItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    vi.stubGlobal("localStorage", store);

    expect(loadRecent()).toEqual([]);
  });

  it("returns an empty list when storage is unavailable", () => {
    vi.stubGlobal("localStorage", undefined);

    expect(loadRecent()).toEqual([]);
  });

  it("reads and promotes the legacy list when the new key is absent", () => {
    const legacyRaw = JSON.stringify([BENZENE, TOLUENE]);
    const store = memoryStorage({ [LEGACY_RECENT_STORAGE_KEY]: legacyRaw });
    vi.stubGlobal("localStorage", store);

    expect(loadRecent()).toEqual([BENZENE, TOLUENE]);
    expect(store.getItem(RECENT_STORAGE_KEY)).toBe(JSON.stringify([BENZENE, TOLUENE]));
    expect(store.getItem(LEGACY_RECENT_STORAGE_KEY)).toBe(legacyRaw);
  });

  it("prefers zuro.recent over the legacy key when both exist", () => {
    const store = memoryStorage({
      [RECENT_STORAGE_KEY]: JSON.stringify([PHENOL]),
      [LEGACY_RECENT_STORAGE_KEY]: JSON.stringify([BENZENE, TOLUENE]),
    });
    vi.stubGlobal("localStorage", store);

    expect(loadRecent()).toEqual([PHENOL]);
    expect(store.getItem(RECENT_STORAGE_KEY)).toBe(JSON.stringify([PHENOL]));
    expect(store.getItem(LEGACY_RECENT_STORAGE_KEY)).toBe(JSON.stringify([BENZENE, TOLUENE]));
  });

  it("returns an empty list and does not promote a malformed legacy value", () => {
    const store = memoryStorage({ [LEGACY_RECENT_STORAGE_KEY]: "{not json" });
    vi.stubGlobal("localStorage", store);

    expect(loadRecent()).toEqual([]);
    expect(store.getItem(RECENT_STORAGE_KEY)).toBeNull();
    expect(store.getItem(LEGACY_RECENT_STORAGE_KEY)).toBe("{not json");
  });

  it("returns an empty list and does not promote a non-array legacy value", () => {
    const store = memoryStorage({
      [LEGACY_RECENT_STORAGE_KEY]: JSON.stringify({ path: BENZENE }),
    });
    vi.stubGlobal("localStorage", store);

    expect(loadRecent()).toEqual([]);
    expect(store.getItem(RECENT_STORAGE_KEY)).toBeNull();
  });

  it("sanitizes the legacy list when promoting it", () => {
    const paths = Array.from({ length: 15 }, (_, index) => `/legacy-${index}.ket`);
    const legacyRaw = JSON.stringify([paths[0], 42, null, paths[0], ...paths.slice(1)]);
    const store = memoryStorage({ [LEGACY_RECENT_STORAGE_KEY]: legacyRaw });
    vi.stubGlobal("localStorage", store);

    const loaded = loadRecent();

    expect(loaded).toHaveLength(RECENT_LIMIT);
    expect(loaded[0]).toBe(paths[0]);
    expect(store.getItem(RECENT_STORAGE_KEY)).toBe(JSON.stringify(loaded));
    expect(store.getItem(LEGACY_RECENT_STORAGE_KEY)).toBe(legacyRaw);
  });

  it("does not fall back when the new key exists but is malformed", () => {
    const store = memoryStorage({
      [RECENT_STORAGE_KEY]: "{not json",
      [LEGACY_RECENT_STORAGE_KEY]: JSON.stringify([BENZENE]),
    });
    vi.stubGlobal("localStorage", store);

    expect(loadRecent()).toEqual([]);
    expect(store.getItem(RECENT_STORAGE_KEY)).toBe("{not json");
    expect(store.getItem(LEGACY_RECENT_STORAGE_KEY)).toBe(JSON.stringify([BENZENE]));
  });

  it("still returns the legacy list when promotion cannot be written", () => {
    const store = memoryStorage({ [LEGACY_RECENT_STORAGE_KEY]: JSON.stringify([BENZENE]) });
    vi.spyOn(store, "setItem").mockImplementation(() => {
      throw new Error("quota exceeded");
    });
    vi.stubGlobal("localStorage", store);

    expect(loadRecent()).toEqual([BENZENE]);
    expect(store.getItem(RECENT_STORAGE_KEY)).toBeNull();
  });
});

describe("saveRecent", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("writes a JSON array under the document key", () => {
    const store = memoryStorage();
    vi.stubGlobal("localStorage", store);

    saveRecent([BENZENE, TOLUENE]);

    expect(store.getItem(RECENT_STORAGE_KEY)).toBe(JSON.stringify([BENZENE, TOLUENE]));
  });

  it("writes only the new key and leaves the legacy key untouched", () => {
    const legacyRaw = JSON.stringify([PHENOL]);
    const store = memoryStorage({ [LEGACY_RECENT_STORAGE_KEY]: legacyRaw });
    vi.stubGlobal("localStorage", store);

    saveRecent([BENZENE, TOLUENE]);

    expect(store.getItem(RECENT_STORAGE_KEY)).toBe(JSON.stringify([BENZENE, TOLUENE]));
    expect(store.getItem(LEGACY_RECENT_STORAGE_KEY)).toBe(legacyRaw);
  });

  it("round-trips through loadRecent", () => {
    vi.stubGlobal("localStorage", memoryStorage());

    saveRecent([BENZENE, TOLUENE, PHENOL]);

    expect(loadRecent()).toEqual([BENZENE, TOLUENE, PHENOL]);
  });

  it("degrades silently when setItem throws", () => {
    const store = memoryStorage();
    vi.spyOn(store, "setItem").mockImplementation(() => {
      throw new Error("quota exceeded");
    });
    vi.stubGlobal("localStorage", store);

    expect(() => saveRecent([BENZENE])).not.toThrow();
  });

  it("degrades silently when storage is unavailable", () => {
    vi.stubGlobal("localStorage", undefined);

    expect(() => saveRecent([BENZENE])).not.toThrow();
  });
});
