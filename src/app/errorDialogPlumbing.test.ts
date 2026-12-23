/**
 * Source contracts for the in-app error dialog plumbing (`docs/testing.md`
 * §6.1): `useDialogs` stores a title plus message, `useModelIntegration` hands
 * the `describeError` title and friendly copy to `showError` without a body
 * prefix, `AppView` renders both onto `ErrorDialog`, and the shell exposes the
 * error-open flag to the model integration. Vitest does not render React.
 */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const DIALOGS = readFileSync(new URL("./hooks/useDialogs.ts", import.meta.url), "utf8");
const APP_VIEW = readFileSync(new URL("../ui/AppView.tsx", import.meta.url), "utf8");
const APP_SHELL = readFileSync(new URL("./useAppShell.ts", import.meta.url), "utf8");
const MODEL_INTEGRATION = readFileSync(
  new URL("./useModelIntegration.ts", import.meta.url),
  "utf8",
);

describe("error dialog state plumbing", () => {
  it("stores a title and message and defaults showError's title to Error", () => {
    expect(DIALOGS).toMatch(/error:\s*\{\s*title:\s*string;\s*message:\s*string\s*\}\s*\|\s*null;/);
    expect(DIALOGS).toMatch(/showError:\s*\(message:\s*string,\s*title\?:\s*string\)\s*=>\s*void;/);
    expect(DIALOGS).toMatch(/useCallback\(\(message:\s*string,\s*title\s*=\s*"Error"\)/);
    expect(DIALOGS).toMatch(/setError\(\{\s*title,\s*message\s*\}\)/);
    expect(DIALOGS).toMatch(/logFrontendError\(message,/);
  });

  it("renders both the stored title and message on ErrorDialog", () => {
    expect(APP_VIEW).toMatch(
      /<ErrorDialog[\s\S]{0,200}?title=\{error\.title\}[\s\S]{0,200}?message=\{error\.message\}[\s\S]{0,200}?onClose=\{clearError\}/,
    );
    expect(APP_VIEW).not.toMatch(/\berrorText\b/);
  });

  it("passes the error-open flag and title/message to the model integration", () => {
    expect(MODEL_INTEGRATION).toMatch(/errorOpen:\s*boolean;/);
    expect(MODEL_INTEGRATION).not.toMatch(/\berrorText\b/);
    expect(MODEL_INTEGRATION).toMatch(/showError\(described\.message,\s*described\.title\)/);
    expect(MODEL_INTEGRATION).not.toContain("Structure problem:");
    expect(MODEL_INTEGRATION).not.toMatch(/described\.title\s*===/);
    expect(APP_SHELL).toMatch(/errorOpen:\s*error\s*!==\s*null/);
  });
});
