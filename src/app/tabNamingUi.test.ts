import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

function readSource(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");
}

const APP_SHELL = readSource("./useAppShell.ts");
const SHELL_EFFECTS = readSource("./useShellEffects.ts");
const APP_COMMANDS = readSource("./useAppCommands.ts");

describe("tab naming app shell integration", () => {
  it("binds useTabNaming to every open tab and the resolved sidecar base", () => {
    expect(APP_SHELL).toMatch(/useTabNaming\(\{\s*tabs:\s*tabSet\.tabs,\s*apiBase,?\s*\}\)/);
    expect(APP_SHELL).toMatch(/namingForTab/);
    expect(APP_SHELL).toMatch(/suggestedSaveAsName/);
  });

  it("passes naming into window titles, dialog copy and Save As without mutating tabs", () => {
    expect(SHELL_EFFECTS).toMatch(/namingForTab/);
    expect(SHELL_EFFECTS).toMatch(
      /windowTitleTarget\(\s*tabSet,\s*isTauri\(\),\s*\(tab\)\s*=>\s*namingForTab\(tab\)\.name,?\s*\)/,
    );
    expect(SHELL_EFFECTS).toMatch(/\[tabSet,\s*namingForTab\]/);
    expect(APP_COMMANDS).toMatch(/suggestSaveAsName:\s*suggestedSaveAsName|suggestedSaveAsName/);
    expect(APP_COMMANDS).toMatch(/displayNameForTab/);
    expect(APP_COMMANDS).not.toMatch(/setTabs\([^)]*naming|namingByTabId/);
  });

  it("commits the active tab's ket after a short debounce so background naming follows edits", () => {
    expect(SHELL_EFFECTS).toMatch(/const NAMING_KET_COMMIT_MS\s*=\s*\d+/);
    expect(SHELL_EFFECTS).toMatch(/ketcher\.\s*getKet\(\)/);
    expect(SHELL_EFFECTS).toMatch(/updateTab\(current,\s*tabId,\s*\{\s*ket\s*\}\)/);
    expect(SHELL_EFFECTS).toMatch(/current\.activeId\s*!==\s*tabId/);
    expect(SHELL_EFFECTS).toMatch(/clearTimeout\(namingCommitTimer\)/);
  });
});
