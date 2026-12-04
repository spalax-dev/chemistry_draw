import { afterEach, describe, expect, it, vi } from "vitest";

import { RECENT_LIMIT } from "../core/recentList";
import { loadRecent, RECENT_STORAGE_KEY, saveRecent } from "./recentStorage";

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
});

describe("saveRecent", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("writes a JSON array under the documented key", () => {
    const store = memoryStorage();
    vi.stubGlobal("localStorage", store);

    saveRecent([BENZENE, TOLUENE]);

    expect(store.getItem(RECENT_STORAGE_KEY)).toBe(JSON.stringify([BENZENE, TOLUENE]));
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
