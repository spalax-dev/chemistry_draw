import { describe, expect, it } from "vitest";

import { matchShortcut, type ShortcutInput } from "./shortcuts";

/** An idle matcher input: the modifier is held and no UI state blocks it. */
function input(overrides: Partial<ShortcutInput> = {}): ShortcutInput {
  return {
    ctrlOrMeta: true,
    alt: false,
    shift: false,
    key: "",
    dialogOpen: false,
    busy: false,
    fileMenuOpen: false,
    ...overrides,
  };
}

describe("matchShortcut: the documented table", () => {
  it.each([
    ["n", false, "new"],
    ["o", false, "open"],
    ["s", false, "save"],
    ["s", true, "save-as"],
    ["w", false, "close-tab"],
    ["t", false, "new-tab"],
    ["tab", false, "next-tab"],
    ["tab", true, "prev-tab"],
  ] as const)("maps Cmd/Ctrl+%s to %s", (key, shift, command) => {
    expect(matchShortcut(input({ key, shift }))).toEqual({ command, consume: true });
  });

  it("accepts the upper-case key value", () => {
    expect(matchShortcut(input({ key: "S" }))).toEqual({ command: "save", consume: true });
  });

  it("ignores Shift for W, T and plain Save", () => {
    expect(matchShortcut(input({ key: "w", shift: true }))?.command).toBe("close-tab");
    expect(matchShortcut(input({ key: "t", shift: true }))?.command).toBe("new-tab");
  });
});

describe("matchShortcut: ignored keys", () => {
  it("returns null when neither Ctrl nor Cmd is held", () => {
    expect(matchShortcut(input({ ctrlOrMeta: false, key: "s" }))).toBeNull();
  });

  it("returns null when Alt is held", () => {
    expect(matchShortcut(input({ alt: true, key: "s" }))).toBeNull();
    expect(matchShortcut(input({ alt: true, key: "tab" }))).toBeNull();
  });

  it("returns null for an unrelated key", () => {
    expect(matchShortcut(input({ key: "x" }))).toBeNull();
  });

  it("does not claim Shift+O or Shift+N, which have no command", () => {
    expect(matchShortcut(input({ key: "o", shift: true }))).toBeNull();
    expect(matchShortcut(input({ key: "n", shift: true }))).toBeNull();
  });
});

describe("matchShortcut: matched keys are always consumed", () => {
  it.each([
    ["s", false],
    ["o", false],
    ["n", false],
    ["w", false],
    ["t", false],
    ["tab", false],
  ] as const)("consumes %s while a dialog is open", (key, shift) => {
    expect(matchShortcut(input({ key, shift, dialogOpen: true }))).toEqual({
      command: "none",
      consume: true,
    });
  });

  it.each(["s", "o", "n", "w", "t", "tab"])("consumes %s while a save is busy", (key) => {
    expect(matchShortcut(input({ key, busy: true }))).toEqual({
      command: "none",
      consume: true,
    });
  });

  it("treats the File menu like a dialog before the blocked check", () => {
    expect(
      matchShortcut(input({ key: "s", fileMenuOpen: true, dialogOpen: true, busy: true })),
    ).toEqual({ command: "dismiss-file-menu", consume: true });
  });

  it("does not dismiss the File menu for an unmatched key", () => {
    expect(matchShortcut(input({ key: "x", fileMenuOpen: true }))).toBeNull();
  });
});
