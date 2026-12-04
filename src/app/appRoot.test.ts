/**
 * `App.tsx` is the composition root: it builds the application shell and hands
 * it to the presentational view. These source contracts keep that thin while
 * there is no DOM test runner, so a command or lifecycle body creeping back into
 * `App.tsx` fails the suite.
 */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const APP_SOURCE = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
const APP_SHELL_SOURCE = readFileSync(new URL("./useAppShell.ts", import.meta.url), "utf8");

/**
 * The harness code-line counter: non-blank lines that do not start with `//`,
 * `#` or `/*` after optional indentation.
 */
function codeLineCount(source: string): number {
  return source.split("\n").filter((line) => line.trim() && !/^\s*(\/\/|#|\/\*)/.test(line)).length;
}

describe("App.tsx composition root", () => {
  it("stays at or under the 200 code-line ceiling", () => {
    expect(codeLineCount(APP_SOURCE)).toBeLessThanOrEqual(200);
  });

  it("renders the presentational AppView with the shell", () => {
    expect(APP_SOURCE).toMatch(/import\s*\{\s*AppView\s*\}\s*from\s*["']\.\.\/ui\/AppView["']/);
    expect(APP_SOURCE).toMatch(/<AppView\b/);
  });

  it("builds its state with the useAppShell hook", () => {
    expect(APP_SOURCE).toMatch(/import\s*\{\s*useAppShell\s*\}\s*from\s*["']\.\/useAppShell["']/);
    expect(APP_SOURCE).toMatch(/useAppShell\(\)/);
  });

  it("contains no command dispatch or Ketcher lifecycle body", () => {
    expect(APP_SOURCE).not.toMatch(/switch\s*\(/);
    expect(APP_SOURCE).not.toMatch(/changeEvent\.(add|remove)/);
    expect(APP_SOURCE).not.toMatch(/onCloseRequested/);
    expect(APP_SOURCE).not.toMatch(/structService\.check/);
  });
});

describe("useAppShell composition", () => {
  it("stays at or under the 250 code-line ceiling", () => {
    expect(codeLineCount(APP_SHELL_SOURCE)).toBeLessThanOrEqual(250);
  });

  it("composes the state and command hooks", () => {
    for (const hook of [
      "useDialogs",
      "useTabs",
      "useRecents",
      "useLibrary",
      "useEditorSession",
      "useAppCommands",
      "useShellEffects",
    ]) {
      expect(APP_SHELL_SOURCE).toMatch(new RegExp(`\\b${hook}\\s*\\(`));
    }
  });

  it("contains no controller construction", () => {
    expect(APP_SHELL_SOURCE).not.toMatch(/create[A-Za-z]*Controller\s*\(/);
    expect(APP_SHELL_SOURCE).not.toMatch(/create[A-Za-z]*Commands\s*\(/);
  });
});
