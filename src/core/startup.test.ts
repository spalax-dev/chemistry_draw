import { describe, expect, it } from "vitest";

import { describeStartup, STARTUP_UNAVAILABLE_MESSAGE } from "./startup";

describe("describeStartup", () => {
  it("reports connecting with no message while the sidecar is unresolved", () => {
    expect(describeStartup(null)).toEqual({ state: "connecting", message: null });
  });

  it("reports ready with no message when the sidecar answered", () => {
    expect(describeStartup(true)).toEqual({ state: "ready", message: null });
  });

  it("reports unavailable with the user-facing message when the sidecar did not answer", () => {
    expect(describeStartup(false)).toEqual({
      state: "unavailable",
      message: STARTUP_UNAVAILABLE_MESSAGE,
    });
  });

  it("names the engine and the degraded behaviour in the unavailable message", () => {
    expect(STARTUP_UNAVAILABLE_MESSAGE).toContain("Indigo");
    expect(STARTUP_UNAVAILABLE_MESSAGE).toContain("unavailable");
  });
});
