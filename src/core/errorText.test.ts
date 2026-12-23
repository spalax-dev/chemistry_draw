import { describe, expect, it } from "vitest";

import { describeError, friendly } from "./errorText";

describe("friendly", () => {
  it("returns the friendly hint for a known message fragment", () => {
    expect(friendly("Indigo error: already have edge between vertices (1, 2)")).toBe(
      "The structure contains duplicate bonds. Please remove overlapping bonds and try again.",
    );
  });

  it("matches the server-down fragment to its restart hint", () => {
    expect(friendly("Load failed: connect ECONNREFUSED")).toBe(
      "The chemistry server is not responding. Restart the app or check the connection.",
    );
  });

  it("maps Chromium's Failed to fetch to the same restart hint as Load failed", () => {
    expect(friendly("Failed to fetch")).toBe(
      "The chemistry server is not responding. Restart the app or check the connection.",
    );
  });

  it("returns an empty string for an unknown message", () => {
    expect(friendly("something nobody catalogued")).toBe("");
  });

  it("returns an empty string for an empty message", () => {
    expect(friendly("")).toBe("");
  });
});

describe("describeError", () => {
  it("returns an Error's message", () => {
    expect(describeError(new Error("disk is full"))).toBe("disk is full");
  });

  it("stringifies a non-Error value", () => {
    expect(describeError("plain failure")).toBe("plain failure");
    expect(describeError(42)).toBe("42");
  });

  it("returns the unknown-error fallback for an empty message", () => {
    expect(describeError(new Error(""))).toBe("unknown error");
  });
});
