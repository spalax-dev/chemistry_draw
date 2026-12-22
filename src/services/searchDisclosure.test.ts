import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

async function loadService() {
  return import("./searchDisclosure");
}

describe("search notice localStorage adapter", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reads the seen marker from localStorage[zuro.search.notice]", async () => {
    vi.stubGlobal("localStorage", memoryStorage({ "zuro.search.notice": "seen" }));
    const { isSearchNoticeSeen, dismissSearchNotice } = await loadService();

    expect(isSearchNoticeSeen()).toBe(true);
    expect(typeof dismissSearchNotice).toBe("function");
  });

  it("reports unseen when the key is missing or holds another value", async () => {
    vi.stubGlobal("localStorage", memoryStorage({ "zuro.search.notice": "later" }));
    const { isSearchNoticeSeen } = await loadService();

    expect(isSearchNoticeSeen()).toBe(false);
  });

  it("persists the seen marker when the first-use notice is dismissed", async () => {
    const store = memoryStorage();
    vi.stubGlobal("localStorage", store);
    const { isSearchNoticeSeen, dismissSearchNotice } = await loadService();

    expect(isSearchNoticeSeen()).toBe(false);
    dismissSearchNotice();

    expect(store.getItem("zuro.search.notice")).toBe("seen");
    expect(isSearchNoticeSeen()).toBe(true);
  });

  it("keeps an in-memory flag for the session when storage writes throw", async () => {
    const store = memoryStorage();
    vi.spyOn(store, "setItem").mockImplementation(() => {
      throw new Error("quota exceeded");
    });
    vi.stubGlobal("localStorage", store);
    const { isSearchNoticeSeen, dismissSearchNotice } = await loadService();

    expect(() => dismissSearchNotice()).not.toThrow();
    expect(isSearchNoticeSeen()).toBe(true);
  });

  it("reports unseen when storage reads throw", async () => {
    const store = memoryStorage();
    vi.spyOn(store, "getItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    vi.stubGlobal("localStorage", store);
    const { isSearchNoticeSeen } = await loadService();

    expect(isSearchNoticeSeen()).toBe(false);
  });

  it("degrades to an in-memory flag when localStorage is unavailable", async () => {
    vi.stubGlobal("localStorage", undefined);
    const { isSearchNoticeSeen, dismissSearchNotice } = await loadService();

    expect(isSearchNoticeSeen()).toBe(false);
    dismissSearchNotice();
    expect(isSearchNoticeSeen()).toBe(true);
  });
});
