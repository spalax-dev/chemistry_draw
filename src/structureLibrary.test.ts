import { describe, expect, it, vi } from "vitest";

import { afterPaint, type AfterPaintHost } from "./structureLibrary";

describe("afterPaint", () => {
  it("defers to requestIdleCallback with the 1s timeout when it exists", () => {
    const state: { scheduled: { callback: () => void; options?: { timeout: number } } | null } = {
      scheduled: null,
    };
    const run = vi.fn();
    const host: AfterPaintHost = {
      requestIdleCallback: (callback, options) => {
        state.scheduled = { callback, options };
        return 1;
      },
      setTimeout: vi.fn(),
    };

    afterPaint(run, host);

    expect(run).not.toHaveBeenCalled();
    expect(state.scheduled?.options).toEqual({ timeout: 1_000 });
    state.scheduled?.callback();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("falls back to a 0ms macrotask when requestIdleCallback is absent", () => {
    const state: { scheduled: (() => void) | null } = { scheduled: null };
    const run = vi.fn();
    const timeout = vi.fn((callback: () => void) => {
      state.scheduled = callback;
      return 0;
    });
    afterPaint(run, { setTimeout: timeout });

    expect(run).not.toHaveBeenCalled();
    expect(timeout).toHaveBeenCalledWith(expect.any(Function), 0);
    state.scheduled?.();
    expect(run).toHaveBeenCalledTimes(1);
  });
});
