/**
 * `App.tsx` is the composition root: it builds the application shell and hands
 * it to the presentational view. These source contracts keep that thin while
 * there is no DOM test runner, so a command or lifecycle body creeping back into
 * `App.tsx` fails the suite.
 *
 * The last block pins the frontend tree itself: `src/` holds exactly two files
 * (`main.tsx`, `vite-env.d.ts`) and grows by adding a module folder, never by
 * dropping a module or a test beside `main.tsx`.
 */
import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const SRC_ROOT = new URL("..", import.meta.url);
const APP_SOURCE = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
const APP_SHELL_SOURCE = readFileSync(new URL("./useAppShell.ts", import.meta.url), "utf8");

/** The only files allowed directly at the `src/` root. */
const ROOT_FILES = ["main.tsx", "vite-env.d.ts"] as const;

/** The only top-level folders allowed at the `src/` root. */
const ROOT_FOLDERS = ["app", "controllers", "contracts", "core", "services", "ui"] as const;

/**
 * Every folder that may exist anywhere under `src/`, relative to it. The five
 * module folders add a `hooks/` under `app/` and the five `ui/` surfaces;
 * `contracts/` is a flat suite folder.
 */
const SRC_FOLDERS = [
  "app",
  "app/hooks",
  "controllers",
  "contracts",
  "core",
  "services",
  "ui",
  "ui/backstage",
  "ui/dialogs",
  "ui/menu",
  "ui/search",
  "ui/tabs",
] as const;

interface RootEntry {
  name: string;
  isDirectory: boolean;
}

/**
 * The harness code-line counter: non-blank lines that do not start with `//`,
 * `#` or `/*` after optional indentation.
 */
function codeLineCount(source: string): number {
  return source.split("\n").filter((line) => line.trim() && !/^\s*(\/\/|#|\/\*)/.test(line)).length;
}

/** Root files that the contract does not allow. */
function extraRootFiles(entries: RootEntry[]): string[] {
  const allowed = ROOT_FILES as readonly string[];
  return entries
    .filter((entry) => !entry.isDirectory)
    .map((entry) => entry.name)
    .filter((name) => !allowed.includes(name))
    .sort();
}

/** Root folders that the contract does not allow. */
function extraRootFolders(entries: RootEntry[]): string[] {
  const allowed = ROOT_FOLDERS as readonly string[];
  return entries
    .filter((entry) => entry.isDirectory)
    .map((entry) => entry.name)
    .filter((name) => !allowed.includes(name))
    .sort();
}

/** All directories under `src/`, relative to it, sorted. */
function allSourceFolders(directory: URL, prefix = ""): string[] {
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      return [path, ...allSourceFolders(new URL(`${entry.name}/`, directory), path)];
    })
    .sort();
}

function actualRootEntries(): RootEntry[] {
  return readdirSync(SRC_ROOT, { withFileTypes: true }).map((entry) => ({
    name: entry.name,
    isDirectory: entry.isDirectory(),
  }));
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

describe("src root contract", () => {
  it("keeps exactly main.tsx and vite-env.d.ts at the root", () => {
    const entries = actualRootEntries();
    const files = entries
      .filter((entry) => !entry.isDirectory)
      .map((entry) => entry.name)
      .sort();

    expect(files).toEqual([...ROOT_FILES].sort());
  });

  it("has exactly the six module folders at the root", () => {
    const folders = actualRootEntries()
      .filter((entry) => entry.isDirectory)
      .map((entry) => entry.name)
      .sort();

    expect(folders).toEqual([...ROOT_FOLDERS].sort());
  });

  it("keeps every nested folder inside the declared trees", () => {
    expect(allSourceFolders(SRC_ROOT)).toEqual([...SRC_FOLDERS].sort());
  });

  it("flags a stray root file, including a misplaced test", () => {
    expect(
      extraRootFiles([
        { name: "main.tsx", isDirectory: false },
        { name: "vite-env.d.ts", isDirectory: false },
        { name: "capabilities.test.ts", isDirectory: false },
        { name: "index.ts", isDirectory: false },
      ]),
    ).toEqual(["capabilities.test.ts", "index.ts"]);
  });

  it("flags an unexpected top-level folder", () => {
    expect(
      extraRootFolders([
        { name: "main.tsx", isDirectory: false },
        ...ROOT_FOLDERS.map((name) => ({ name, isDirectory: true })),
        { name: "model", isDirectory: true },
      ]),
    ).toEqual(["model"]);
  });

  it("allows the declared root and nested folders", () => {
    expect(
      extraRootFolders([
        { name: "main.tsx", isDirectory: false },
        { name: "vite-env.d.ts", isDirectory: false },
        ...ROOT_FOLDERS.map((name) => ({ name, isDirectory: true })),
      ]),
    ).toEqual([]);
  });
});
