import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

function readSource(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");
}

const TAB_STRIP = readSource("./TabStrip.tsx");
const APP_VIEW = readSource("../AppView.tsx");
const BACKSTAGE = readSource("../backstage/Backstage.tsx");
const WELCOME = readSource("../backstage/WelcomeSection.tsx");
const OPEN_SECTION = readSource("../backstage/OpenSection.tsx");

describe("tab strip naming UI contract", () => {
  it("renders resolved tab names and shows the supplying layer in tooltip and accessible label", () => {
    expect(TAB_STRIP).toMatch(
      /import\s*\{[^}]*namingTooltip[^}]*\}\s*from\s*["']\.\.\/\.\.\/core\/tabNaming["']/,
    );
    expect(TAB_STRIP).toMatch(/ResolvedTabNaming/);
    expect(TAB_STRIP).toMatch(/namingForTab\s*:/);
    expect(TAB_STRIP).toMatch(/namingTooltip\(/);
    expect(TAB_STRIP).toMatch(/aria-label=\{ariaLabel\}/);
    expect(TAB_STRIP).toMatch(/title=\{title\}/);
    expect(TAB_STRIP).toMatch(/unsaved changes/);
    expect(TAB_STRIP).not.toMatch(/from\s+["'][^"']*core\/tabs["'][^;]*tabTitle/);
  });

  it("keeps the strip free of inline rename and candidate-cycling affordances", () => {
    expect(TAB_STRIP).not.toMatch(/<input\b/i);
    expect(TAB_STRIP).not.toMatch(/contentEditable/i);
    expect(TAB_STRIP).not.toMatch(/\brenameTab\b|\binlineRename\b|\bcandidatePicker\b/i);
    expect(TAB_STRIP).not.toMatch(/cycleName|nextCandidate|previousCandidate/i);
  });

  it("wires naming through AppView into the strip and backstage panes", () => {
    expect(APP_VIEW).toMatch(/namingForTab/);
    expect(APP_VIEW).toMatch(/<TabStrip[\s\S]{0,600}?namingForTab=\{namingForTab\}/);
    expect(APP_VIEW).toMatch(/<Backstage[\s\S]{0,900}?resolveTabName=/);
    expect(BACKSTAGE).toMatch(/resolveTabName\??:/);
    expect(BACKSTAGE).toMatch(/<WelcomeSection[\s\S]{0,800}?resolveTabName=\{resolveTabName\}/s);
    expect(BACKSTAGE).toMatch(/<OpenSection[\s\S]{0,600}?resolveTabName=\{resolveTabName\}/s);
  });

  it("uses resolved names in backstage panes with the dirty marker preserved", () => {
    expect(WELCOME).toMatch(/resolveTabName\??:/);
    expect(WELCOME).toMatch(/Back to editor — \{activeTitle\}/);
    expect(WELCOME).toMatch(/tabTitle\(active\)/);
    expect(WELCOME).toMatch(/\*`/);
    expect(OPEN_SECTION).toMatch(/resolveTabName\??:/);
    expect(OPEN_SECTION).toMatch(
      /resolveTabName\s*!==\s*undefined\s*\?\s*resolveTabName\(tab\)\s*:\s*tabDisplayName\(tab\)/,
    );
  });
});
