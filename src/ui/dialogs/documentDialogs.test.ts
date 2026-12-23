/**
 * Source contract for `ErrorDialog`'s title prop (`docs/testing.md` §6.1,
 * `docs/conventions.md` §6): Vitest does not render React, so the component
 * source pins the optional title default (`Error`) and the separate title /
 * message handoff to the shared `Dialog`. The rendered accessible name and
 * body are asserted by the Playwright recognition and search specs.
 */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const SOURCE = readFileSync(new URL("./DocumentDialogs.tsx", import.meta.url), "utf8");

describe("ErrorDialog title contract", () => {
  it("declares an optional title on ErrorDialogProps", () => {
    expect(SOURCE).toMatch(/export interface ErrorDialogProps \{[\s\S]*?title\?: string;/);
  });

  it("defaults the title to Error and keeps the message separate", () => {
    expect(SOURCE).toMatch(
      /export function ErrorDialog\(\{[\s\S]{0,160}?title = "Error"[\s\S]{0,160}?\}: ErrorDialogProps\)/,
    );
    expect(SOURCE).toMatch(/<Dialog\s+title=\{title\}/);
    expect(SOURCE).not.toMatch(/<Dialog\s+title="Error"/);
    expect(SOURCE).toContain("<p style={PARAGRAPH}>{message}</p>");
  });

  it("keeps one Close action and Escape dismissal", () => {
    expect(SOURCE).toMatch(/onCancel=\{onClose\}/);
    expect(SOURCE).toMatch(/>\s*Close\s*</);
  });
});
