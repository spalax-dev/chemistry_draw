import { describe, expect, it } from "vitest";

import {
  SEARCH_NOTICE_SEEN,
  SEARCH_NOTICE_STORAGE_KEY,
  SEARCH_PERSISTENT_DISCLOSURE,
  SEARCH_FIRST_USE_NOTICE,
  createSearchNoticeStore,
  isSearchNoticeSeenValue,
  type SearchStorageLike,
} from "./searchDisclosure";

function memoryStorage(initial: Record<string, string> = {}): SearchStorageLike & {
  data: Map<string, string>;
} {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

describe("search disclosure copy", () => {
  it("uses the documented first-use storage key and value", () => {
    expect(SEARCH_NOTICE_STORAGE_KEY).toBe("zuro.search.notice");
    expect(SEARCH_NOTICE_SEEN).toBe("seen");
  });

  it("pins the persistent disclosure wording about the local-first, query-only boundary", () => {
    expect(SEARCH_PERSISTENT_DISCLOSURE).toMatch(/local library first/i);
    expect(SEARCH_PERSISTENT_DISCLOSURE).toMatch(/query/i);
    expect(SEARCH_PERSISTENT_DISCLOSURE).toMatch(/PubChem/);
    expect(SEARCH_PERSISTENT_DISCLOSURE).toMatch(/documents, images, logs and secrets/i);
    expect(SEARCH_PERSISTENT_DISCLOSURE).toMatch(/never leave this app/i);
  });

  it("provides a non-blocking first-use notice with a dismiss label", () => {
    expect(SEARCH_FIRST_USE_NOTICE.title.length).toBeGreaterThan(0);
    expect(SEARCH_FIRST_USE_NOTICE.body).toMatch(/query/i);
    expect(SEARCH_FIRST_USE_NOTICE.dismissLabel).toMatch(/dismiss/i);
  });
});

describe("isSearchNoticeSeenValue", () => {
  it("only treats the exact seen marker as acknowledged", () => {
    expect(isSearchNoticeSeenValue("seen")).toBe(true);
    expect(isSearchNoticeSeenValue(null)).toBe(false);
    expect(isSearchNoticeSeenValue(undefined)).toBe(false);
    expect(isSearchNoticeSeenValue("")).toBe(false);
    expect(isSearchNoticeSeenValue("SEEN")).toBe(false);
    expect(isSearchNoticeSeenValue("other")).toBe(false);
  });
});

describe("createSearchNoticeStore", () => {
  it("reports unseen when storage is empty and persists acknowledgement on dismiss", () => {
    const storage = memoryStorage();
    const store = createSearchNoticeStore(storage);

    expect(store.isSeen()).toBe(false);
    store.dismiss();

    expect(store.isSeen()).toBe(true);
    expect(storage.data.get(SEARCH_NOTICE_STORAGE_KEY)).toBe(SEARCH_NOTICE_SEEN);
    expect(createSearchNoticeStore(storage).isSeen()).toBe(true);
  });

  it("reads a previously persisted seen marker", () => {
    const storage = memoryStorage({ [SEARCH_NOTICE_STORAGE_KEY]: SEARCH_NOTICE_SEEN });

    expect(createSearchNoticeStore(storage).isSeen()).toBe(true);
  });

  it("ignores an unknown stored value", () => {
    const storage = memoryStorage({ [SEARCH_NOTICE_STORAGE_KEY]: "later" });

    expect(createSearchNoticeStore(storage).isSeen()).toBe(false);
  });

  it("falls back to an in-memory flag when writing storage throws", () => {
    const storage: SearchStorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota exceeded");
      },
    };
    const store = createSearchNoticeStore(storage);

    expect(() => store.dismiss()).not.toThrow();
    expect(store.isSeen()).toBe(true);
  });

  it("reports unseen when reading storage throws", () => {
    const storage: SearchStorageLike = {
      getItem: () => {
        throw new Error("storage blocked");
      },
      setItem: () => undefined,
    };
    const store = createSearchNoticeStore(storage);

    expect(store.isSeen()).toBe(false);
  });

  it("degrades to an in-memory flag when storage is unavailable", () => {
    const store = createSearchNoticeStore(null);

    expect(store.isSeen()).toBe(false);
    store.dismiss();
    expect(store.isSeen()).toBe(true);
  });
});
