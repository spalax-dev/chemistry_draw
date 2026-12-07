import { describe, expect, it } from "vitest";

import { addRecent, RECENT_LIMIT, recentName, removeRecent } from "./recentList";

const BENZENE = "/home/jorge/Documents/benzene.ket";
const TOLUENE = "/home/jorge/Documents/toluene.ket";
const PHENOL = "/home/jorge/Documents/phenol.ket";

describe("recent list constants", () => {
  it("caps the list at ten documents by default", () => {
    expect(RECENT_LIMIT).toBe(10);
  });
});

describe("addRecent", () => {
  it("creates a one-entry list from an empty list", () => {
    expect(addRecent([], BENZENE)).toEqual([BENZENE]);
  });

  it("inserts a new path at the front and keeps the existing order", () => {
    expect(addRecent([TOLUENE, PHENOL], BENZENE)).toEqual([BENZENE, TOLUENE, PHENOL]);
  });

  it("moves an existing path to the front without duplicating it", () => {
    expect(addRecent([TOLUENE, PHENOL], PHENOL)).toEqual([PHENOL, TOLUENE]);
  });

  it("moves the trailing path to the front and leaves the rest in order", () => {
    const existing = ["a", "b", "c", "d"];

    expect(addRecent(existing, "d")).toEqual(["d", "a", "b", "c"]);
  });

  it("caps the list at ten entries and drops the oldest", () => {
    const existing = Array.from({ length: 10 }, (_, index) => `doc-${index}`);

    const next = addRecent(existing, "newest");

    expect(next).toHaveLength(10);
    expect(next[0]).toBe("newest");
    expect(next).not.toContain("doc-9");
    expect(next.slice(1)).toEqual(existing.slice(0, 9));
  });

  it("honours a custom limit", () => {
    expect(addRecent(["a", "b", "c"], "d", 2)).toEqual(["d", "a"]);
  });

  it("does not duplicate the path when it already sits at the front", () => {
    expect(addRecent([BENZENE, TOLUENE], BENZENE)).toEqual([BENZENE, TOLUENE]);
  });

  it("dedupes by the exact string only", () => {
    const sibling = "/home/jorge/Documents/Benzene.ket";

    expect(addRecent([BENZENE], sibling)).toEqual([sibling, BENZENE]);
  });

  it("leaves the input list untouched", () => {
    const existing = [TOLUENE, PHENOL];

    addRecent(existing, BENZENE);

    expect(existing).toEqual([TOLUENE, PHENOL]);
  });
});

describe("removeRecent", () => {
  it("removes only the matching path", () => {
    expect(removeRecent([BENZENE, TOLUENE, PHENOL], TOLUENE)).toEqual([BENZENE, PHENOL]);
  });

  it("removes the matching path from the front", () => {
    expect(removeRecent([BENZENE, TOLUENE], BENZENE)).toEqual([TOLUENE]);
  });

  it("returns the list unchanged for an unknown path", () => {
    expect(removeRecent([BENZENE, TOLUENE], PHENOL)).toEqual([BENZENE, TOLUENE]);
  });

  it("returns an empty list when the only entry is removed", () => {
    expect(removeRecent([BENZENE], BENZENE)).toEqual([]);
  });

  it("leaves the input list untouched", () => {
    const existing = [BENZENE, TOLUENE];

    removeRecent(existing, BENZENE);

    expect(existing).toEqual([BENZENE, TOLUENE]);
  });
});

describe("recentName", () => {
  it("drops the .ket extension from a POSIX path", () => {
    expect(recentName(BENZENE)).toBe("benzene");
  });

  it("drops a .mol extension from a POSIX path", () => {
    expect(recentName("/home/jorge/Documents/benzene.mol")).toBe("benzene");
  });

  it("drops the extension from a Windows path", () => {
    expect(recentName("C:\\Users\\jorge\\Documents\\benzene.ket")).toBe("benzene");
  });

  it("returns a base name that has no extension unchanged", () => {
    expect(recentName("/home/jorge/Documents/benzene")).toBe("benzene");
  });

  it("drops only the last extension", () => {
    expect(recentName("/home/jorge/Documents/benzene.v2.mol")).toBe("benzene.v2");
  });

  it("keeps a dotfile name intact", () => {
    expect(recentName("/home/jorge/.ketrc")).toBe(".ketrc");
  });

  it("drops the extension after a leading-dot base name", () => {
    expect(recentName("/home/jorge/.archive.ket")).toBe(".archive");
  });
});
