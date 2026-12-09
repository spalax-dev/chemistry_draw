#!/usr/bin/env node
/**
 * harness.mjs — two-stage verification harness.
 *
 * STACK: generic (Node/npm example).
 * Copy to `.harness/scripts/harness.mjs` and replace the CONFIG block with your
 * stack.
 *
 * Stages (`.harness/state.json`) are exclusive and one-way:
 *
 *   PLANNING     docs/planning/** + .harness/backlog.json. No code, no tests.
 *   DEVELOPMENT  stories -> activities -> tasks. Code, tests, docs generator.
 *
 * State is JSON under `.harness/`; the markdown in `docs/harness/` is generated.
 * Never read the JSON directly: use the `backlog`, `history` and `task`
 * subcommands, which print only what was asked for.
 *
 * Commands:
 *   backlog list|get|add|status|adr add|save|render
 *   history get last|N|<id> | search "text" | note "text" | render
 *   task list|get|add|start|done|drop
 *   (default)                  stage-aware: planning gates | iteration gates
 *   --stage                    print stage, backlog and schedule summary
 *   --planning                 planning gate set (planning stage only)
 *   --start-dev                PLANNING -> DEVELOPMENT (needs --user-approved)
 *   --schedule [US-x]          compute batches, write .harness/schedule.json
 *   --claim ACT-x              register an executor claim for the current batch
 *   --activity ACT-x           activity gates + touches diff check
 *   --story US-x               story gates (full) + approval check
 *   --approve-story US-x       record the user's approval (needs --by <name>)
 *   --fast                     changed format/lint + structure
 *   --changed                  iteration gates from the working tree
 *   --explain                  print the gate set, run nothing
 *
 * Exit codes: 0 green, 1 failed, 3 green but awaiting user approval.
 */

import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ADR_TRIGGERS,
  BACKLOG_STATUSES,
  activeStory,
  claimErrors,
  describeMode,
  findStory,
  latestEntries,
  modeForStep,
  nextHistoryId,
  nextStoryId,
  nextWorkId,
  normalizeActivities,
  normalizeBacklog,
  normalizeHistory,
  normalizeTasks,
  pathMatchesTouches,
  planBatches,
  renderBacklogMd,
  renderHistoryMd,
  searchEntries,
  storyActivities,
  storyIsComplete,
  storyToHistoryEntry,
  validateActivities,
  validateAdrDocument,
  validateBacklog,
  validateHistory,
  validateTasks,
  STATE_PATHS,
} from "./harness-lib.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const HARNESS_DIR = join(ROOT, ".harness");
const STATE_PATH = join(HARNESS_DIR, "state.json");
const BACKLOG_PATH = join(HARNESS_DIR, "backlog.json");
const HISTORY_PATH = join(HARNESS_DIR, "history.json");
const TASKS_PATH = join(HARNESS_DIR, "tasks.json");
const ACTIVITIES_PATH = join(HARNESS_DIR, "activities.json");
const BACKLOG_VIEW = join(ROOT, "docs", "harness", "backlog.md");
const HISTORY_VIEW = join(ROOT, "docs", "harness", "history.md");
const SCHEDULE_PATH = join(HARNESS_DIR, "schedule.json");
const APPROVALS_PATH = join(HARNESS_DIR, "approvals.json");
const CLAIMS_DIR = join(HARNESS_DIR, "claims");
const LAST_STORY_PATH = join(HARNESS_DIR, "last-story.json");

// ─── CONFIG ─────────────────────────────────────────────────────────────────
// Replace this block. Keep the shape; set an optional gate to null to skip it.
const CONFIG = {
  stack: "Tauri v2 (React + Vite) + native Indigo/ONNX Rust sidecar",

  // Changed files under these roots are code and select the targeted path.
  codeRoots: ["src/", "src-tauri/src/", "src-tauri/sidecar/src/", "scripts/"],

  // Only files under these roots are searched for sibling specs.
  testRoots: ["src/", "scripts/lib/", "src-tauri/sidecar/src/"],

  // GATE: startup-budget — AGENTS.md stays under 16 KB (~4k tokens).
  startup: { path: "AGENTS.md", maxBytes: 16000 },

  // GATE: planning-docs — foundation documents and minimum word counts.
  planning: {
    stories: "BACKLOG.md",
    docs: [
      { path: "docs/planning/overview.md", minWords: 80 },
      { path: "docs/planning/architecture.md", minWords: 120 },
      { path: "docs/planning/stack.md", minWords: 80 },
      { path: "docs/planning/structure.md", minWords: 80 },
      { path: "docs/planning/contracts.md", minWords: 60 },
      { path: "docs/planning/adr/README.md", minWords: 30 },
      { path: "docs/planning/c4/context.puml", minWords: 8 },
      { path: "docs/planning/c4/container.puml", minWords: 8 },
      { path: "docs/planning/c4/component.puml", minWords: 8 },
      // Sequence diagrams are enforced by the puml gate + requiredDirs; this
      // project has no login flow, so no single sequence file is hardcoded.
    ],
    requiredDirs: [
      "docs/planning",
      "docs/planning/adr",
      "docs/planning/c4",
      "docs/planning/sequences",
    ],
  },

  // GATE: structure — tree rules for this repository.
  structure: {
    ignoreDirs: [
      "node_modules",
      ".git",
      ".harness",
      "dist",
      "build",
      "out",
      "coverage",
      "target",
      ".ort",
      "models",
      ".pnpm-store",
      "src-tauri/target",
      "src-tauri/lib",
      "src-tauri/gen",
      "public",
      "patches",
    ],
    requiredDirs: [
      "src",
      "src-tauri/src",
      "src-tauri/sidecar/src",
      "scripts",
      "docs/planning",
      "docs/harness",
    ],
    // { dir, extensions, pattern, message }
    forbidden: [
      {
        dir: "src",
        extensions: [".ts", ".tsx"],
        pattern: /\b(?:describe|it|test)\.only\s*\(/,
        message: "focused test (.only); remove it before closing the activity",
      },
      {
        dir: "src",
        extensions: [".ts", ".tsx"],
        pattern: /@ts-ignore\b/,
        message: "@ts-ignore; use @ts-expect-error with a reason",
      },
      {
        dir: "scripts",
        extensions: [".mjs", ".js", ".ts"],
        pattern: /\b(?:describe|it|test)\.only\s*\(/,
        message: "focused test (.only); remove it before closing the activity",
      },
      {
        dir: "src-tauri/sidecar/src",
        extensions: [".rs"],
        pattern: /\bdbg!\(/,
        message: "dbg! macro; remove it before closing the activity",
      },
    ],
    // { dir, extensions, limit, exclude }
    maxLines: [
      { dir: "src", extensions: [".ts", ".tsx"], limit: 1200, exclude: [/\.test\./] },
      { dir: "src-tauri/src", extensions: [".rs"], limit: 400 },
      { dir: "src-tauri/sidecar/src/service", extensions: [".rs"], limit: 1300 },
    ],
  },

  // Development docs (the harness contract itself).
  docs: [
    { path: "AGENTS.md", minWords: 60 },
    { path: "docs/harness/verification.md", minWords: 80 },
    { path: "docs/harness/structure.md", minWords: 60 },
    { path: "docs/harness/testing.md", minWords: 60 },
    { path: "docs/harness/backlog.md", minWords: 3 },
    { path: "docs/harness/history.md", minWords: 3 },
  ],

  // GATE: test — sibling spec discovery and targeted command.
  specs: {
    // Vitest/node:test sibling specs plus the sidecar integration suite.
    pattern:
      /(?:\.(?:spec|test)\.(?:[cm]?[jt]sx?)$)|(?:^src-tauri\/sidecar\/src\/tests\/[^/]+\.rs$)/,
    candidates(file) {
      if (/\.(?:[cm]?[jt]sx?)$/.test(file)) {
        const base = file.replace(/\.(?:[cm]?[jt]sx?)$/, "");
        return [
          ".spec.ts",
          ".spec.tsx",
          ".spec.js",
          ".spec.jsx",
          ".test.ts",
          ".test.tsx",
          ".test.js",
          ".test.jsx",
        ].map((suffix) => `${base}${suffix}`);
      }
      if (
        file.endsWith(".rs") &&
        file.startsWith("src-tauri/sidecar/src/") &&
        !file.startsWith("src-tauri/sidecar/src/tests/")
      ) {
        return [`src-tauri/sidecar/src/tests/${basename(file, ".rs")}.rs`];
      }
      return [];
    },
    command(specs) {
      return [["bash", "scripts/harness-test.sh", "targeted", ...specs]];
    },
    fallback: [["bash", "scripts/harness-test.sh", "full"]],
  },

  // GATE: format / lint / type / build / test / contract / docsgen.
  gates: {
    format: {
      full: [
        ["pnpm", "run", "format:check"],
        ["cargo", "fmt", "--all", "--check"],
      ],
      changed: (files) => {
        const commands = [];
        const prettierFiles = files.filter((file) => !file.endsWith(".rs"));
        if (prettierFiles.length > 0) {
          commands.push([
            "pnpm",
            "exec",
            "prettier",
            "--check",
            "--ignore-unknown",
            ...prettierFiles,
          ]);
        }
        if (files.some((file) => file.endsWith(".rs"))) {
          commands.push(["cargo", "fmt", "--all", "--check"]);
        }
        return commands;
      },
    },
    lint: {
      full: [
        ["pnpm", "run", "lint"],
        ["cargo", "clippy", "--workspace", "--all-targets", "--", "-D", "warnings"],
      ],
      filter: (file) => /\.(?:[cm]?[jt]sx?)$/.test(file),
      changed: (files) => {
        const commands = [];
        const lintFiles = files.filter((file) => /\.(?:[cm]?[jt]sx?)$/.test(file));
        if (lintFiles.length > 0) {
          commands.push(["pnpm", "exec", "eslint", ...lintFiles, "--max-warnings", "0"]);
        }
        if (files.some((file) => file.endsWith(".rs"))) {
          commands.push([
            "cargo",
            "clippy",
            "--workspace",
            "--all-targets",
            "--",
            "-D",
            "warnings",
          ]);
        }
        if (files.some((file) => file.endsWith(".sh"))) {
          commands.push([
            "shellcheck",
            "--severity=warning",
            ...files.filter((file) => file.endsWith(".sh")),
          ]);
        }
        return commands;
      },
    },
    type: {
      full: [
        ["pnpm", "run", "typecheck"],
        ["cargo", "check", "--workspace", "--all-targets"],
      ],
      affected: (files) => {
        const commands = [];
        if (files.some((file) => file.startsWith("src/"))) {
          commands.push(["pnpm", "run", "typecheck"]);
        }
        if (files.some((file) => file.startsWith("src-tauri/"))) {
          commands.push(["cargo", "check", "--workspace", "--all-targets"]);
        }
        return commands.length > 0 ? commands : null;
      },
    },
    build: {
      full: [["pnpm", "run", "build"]],
    },
    test: {
      // Vitest + node:test contract suites + sidecar cargo tests, with the
      // native lib/ model / ONNX Runtime environment set by the wrapper.
      full: [["bash", "scripts/harness-test.sh", "full"]],
    },
    // GATE: contract [OPTIONAL] — no schema/API contract gate in this repo.
    contract: null,
    // GATE: docsgen [REQUIRED] — created by the planning/docsgen activity.
    docsgen: [["bash", "scripts/docsgen.sh"]],
    // GATE: docblocks — fails only on new/changed symbols; legacy debt is
    // baselined in docs/harness/docblock-baseline.txt.
    docblocks: [["node", "scripts/check-docblocks.mjs"]],
  },

  // Pure-logic self-test; cheap enough to run on every step.
  selfTest: ["node", "--test", ".harness/scripts/harness-lib.spec.mjs"],
};

// ─── CLI ────────────────────────────────────────────────────────────────────
const RED = "\x1b[0;31m";
const GREEN = "\x1b[0;32m";
const YELLOW = "\x1b[0;33m";
const GREY = "\x1b[0;90m";
const CYAN = "\x1b[0;36m";
const NC = "\x1b[0m";

const argv = process.argv.slice(2);
let exitCode = 0;
let changedFilesCache = null;

function ok(message) {
  console.log(`${GREEN}[OK]${NC}    ${message}`);
}
function warn(message) {
  console.log(`${YELLOW}[WARN]${NC}  ${message}`);
}
function skip(message) {
  console.log(`${GREY}[SKIP]${NC}  ${message}`);
}
function fail(message) {
  console.log(`${RED}[FAIL]${NC}  ${message}`);
  exitCode = 1;
}
function info(message) {
  console.log(`${CYAN}[INFO]${NC}  ${message}`);
}

const BOOLEAN_FLAGS = new Set([
  "--help",
  "--stage",
  "--planning",
  "--start-dev",
  "--user-approved",
  "--fast",
  "--changed",
  "--explain",
  "--force",
  "--check",
  "--json",
]);

const VALUE_FLAGS = new Set([
  "--schedule",
  "--claim",
  "--activity",
  "--story",
  "--approve-story",
  "--by",
  "--title",
  "--value",
  "--acceptance",
  "--question",
  "--summary",
  "--note",
  "--trigger",
  "--path",
  "--limit",
  "--status",
  "--touches",
  "--reason",
]);

const KNOWN_FLAGS = new Set([...BOOLEAN_FLAGS, ...VALUE_FLAGS]);

/** Flags may repeat (--acceptance). Positionals are the subcommand path. */
function parseArgs(args) {
  const flags = new Map();
  const positionals = [];
  const unknown = [];
  const push = (name, value) => {
    const list = flags.get(name) ?? [];
    list.push(value);
    flags.set(name, list);
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    const [name, inline] = arg.split("=");
    if (!KNOWN_FLAGS.has(name)) {
      unknown.push(name);
      continue;
    }
    if (inline !== undefined) {
      push(name, inline);
      continue;
    }
    if (
      VALUE_FLAGS.has(name) &&
      args[index + 1] !== undefined &&
      !args[index + 1].startsWith("--")
    ) {
      push(name, args[index + 1]);
      index += 1;
      continue;
    }
    push(name, BOOLEAN_FLAGS.has(name) ? true : null);
  }
  return { flags, positionals, unknown };
}

const parsed = parseArgs(argv);
const positionals = parsed.positionals;
const COMMAND = ["backlog", "history", "task"].includes(positionals[0]) ? positionals[0] : null;
const SUBCOMMAND = COMMAND ? (positionals[1] ?? null) : null;
const REST = COMMAND ? positionals.slice(2) : [];

function hasFlag(flag) {
  return parsed.flags.has(flag);
}

function flagValues(flag) {
  return parsed.flags.get(flag) ?? [];
}

function argvValue(flag) {
  const list = flagValues(flag);
  return list.length ? list[list.length - 1] : null;
}

const HELP = hasFlag("--help");
const STAGE = hasFlag("--stage");
const PLANNING = hasFlag("--planning");
const START_DEV = hasFlag("--start-dev");
const USER_APPROVED = hasFlag("--user-approved");
const SCHEDULE = hasFlag("--schedule");
const SCHEDULE_STORY = argvValue("--schedule");
const CLAIM = argvValue("--claim");
const ACTIVITY = argvValue("--activity");
const STORY = argvValue("--story");
const APPROVE_STORY = argvValue("--approve-story");
const BY = argvValue("--by");
const FAST = hasFlag("--fast");
const CHANGED = hasFlag("--changed");
const EXPLAIN = hasFlag("--explain");

function printHelp() {
  console.log(`Usage: node .harness/scripts/harness.mjs [command]

Backlog (never read .harness/backlog.json directly):
  backlog list                  ids, status and titles only
  backlog get US-001            one story, including its ADRs
  backlog add --title T --value V [--acceptance A]...
  backlog status US-001 active  pending|active|awaiting-approval|dropped
  backlog adr add US-001 docs/planning/adr/0001-x.md --trigger security
  backlog save US-001           archive to history and remove from backlog
  backlog render [--check]      regenerate/verify docs/harness/backlog.md

History (never read .harness/history.json directly):
  history get last              newest entry
  history get 2                 the two newest entries
  history get H-0004            one entry by id
  history search "text"         matching entries (default limit 10)
  history note "text"           free note, no story required
  history render [--check]      regenerate/verify docs/harness/history.md

Ad-hoc work (never archived):
  task list | get WK-001 | add "title" | start | done | drop

Gates:
  (default)                 Stage-aware: planning gates | iteration gates
  --stage                   Print stage, backlog and schedule summary
  --planning                Planning gates (planning stage only)
  --start-dev               PLANNING -> DEVELOPMENT (requires --user-approved)
  --schedule [US-x]         Compute batches and write .harness/schedule.json
  --claim ACT-x             Register an executor claim for the current batch
  --activity ACT-x          Activity gates + touches diff check
  --story US-x              Story gates (full) + approval check
  --approve-story US-x      Record user approval (requires --by <name>)
  --fast                    Changed format/lint + structure
  --changed                 Iteration gates from the working tree
  --explain                 Print the gate set and run nothing
  --help                    Show this help

The stage is exclusive and one-way. Development cannot return to planning.`);
}

if (HELP) {
  printHelp();
  process.exit(0);
}

for (const name of parsed.unknown) {
  warn(`Unknown flag ${name} ignored.`);
}

// ─── Async process runner ───────────────────────────────────────────────────
function run(cmd, args, { cwd = ROOT, env = process.env, timeout = 15 * 60_000 } = {}) {
  return new Promise((resolvePromise) => {
    const child = spawn(cmd, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timer = null;
    const finish = (code, signal) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer) {
        clearTimeout(timer);
      }
      resolvePromise({ code, signal, stdout, stderr });
    };
    timer = setTimeout(() => {
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 2000);
    }, timeout);
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      stderr += `\n${error.message}`;
      finish(127, null);
    });
    child.on("close", (code, signal) => finish(code ?? 1, signal));
  });
}

async function runCommands(commands) {
  let last = { code: 0, stdout: "", stderr: "" };
  for (const [cmd, ...args] of commands) {
    last = await run(cmd, args);
    if (last.code !== 0) {
      return last;
    }
  }
  return last;
}

function printFailure(result) {
  const text = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim();
  if (!text) {
    return;
  }
  console.log(text.split("\n").slice(-200).join("\n"));
}

async function executeGate(label, commands) {
  if (!commands || commands.length === 0) {
    return { label, skipped: true };
  }
  const result = await runCommands(commands);
  return { label, ok: result.code === 0, result };
}

async function runGates(entries) {
  const results = await Promise.all(
    entries.map(([label, commands]) => executeGate(label, commands)),
  );
  for (const result of results) {
    if (result.skipped) {
      skip(`${result.label}: not configured`);
    } else if (result.ok) {
      ok(result.label);
    } else {
      fail(result.label);
      printFailure(result.result);
    }
  }
}

// ─── State, backlog, activities ─────────────────────────────────────────────
function loadState() {
  if (!existsSync(STATE_PATH)) {
    return { stage: "planning", missing: true };
  }
  const data = JSON.parse(readFileSync(STATE_PATH, "utf-8"));
  if (!["planning", "development"].includes(data.stage)) {
    throw new Error(`invalid stage "${data.stage}" in .harness/state.json`);
  }
  return data;
}

function saveState(state) {
  mkdirSync(HARNESS_DIR, { recursive: true });
  writeFileSync(STATE_PATH, `${JSON.stringify(state, null, 2)}\n`, "utf-8");
}

function readJson(path, fallback) {
  if (!existsSync(path)) {
    return fallback;
  }
  return JSON.parse(readFileSync(path, "utf-8"));
}

function writeJson(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`, "utf-8");
}

function readBacklog() {
  return normalizeBacklog(readJson(BACKLOG_PATH, { project: "", stories: [] }));
}

function loadBacklog() {
  const backlog = readBacklog();
  return { ...backlog, errors: validateBacklog(backlog) };
}

function readHistory() {
  return normalizeHistory(readJson(HISTORY_PATH, { entries: [] }));
}

function loadHistory() {
  const history = readHistory();
  return { ...history, errors: validateHistory(history) };
}

function readTasks() {
  return normalizeTasks(readJson(TASKS_PATH, { tasks: [] }));
}

function loadTasks() {
  const store = readTasks();
  return { ...store, errors: validateTasks(store) };
}

/** Regenerate the two human-readable views from their JSON sources. */
function renderBacklogView({ check = false } = {}) {
  const expected = renderBacklogMd(readBacklog());
  return writeView(BACKLOG_VIEW, expected, check, "docs/harness/backlog.md");
}

function renderHistoryView({ check = false } = {}) {
  const expected = renderHistoryMd(readHistory());
  return writeView(HISTORY_VIEW, expected, check, "docs/harness/history.md");
}

function writeView(path, expected, check, label) {
  if (check) {
    const actual = existsSync(path) ? readFileSync(path, "utf-8") : null;
    if (actual !== expected) {
      fail(`${label} is stale or missing; run the matching render command`);
      return false;
    }
    ok(`${label} matches its JSON source`);
    return true;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, expected, "utf-8");
  return true;
}

function appendHistory(entry) {
  const history = readHistory();
  const full = { ...entry, id: entry.id || nextHistoryId(history.entries) };
  history.entries.unshift(full);
  writeJson(HISTORY_PATH, history);
  renderHistoryView();
  return full;
}

function loadActivities() {
  if (!existsSync(ACTIVITIES_PATH)) {
    warn("activities.json missing; create it from .harness/activities.schema.json.");
    return [];
  }
  return normalizeActivities(JSON.parse(readFileSync(ACTIVITIES_PATH, "utf-8")));
}

function saveActivities(activities) {
  writeJson(ACTIVITIES_PATH, {
    $schema: "./activities.schema.json",
    activities,
  });
}

function loadApprovals() {
  if (!existsSync(APPROVALS_PATH)) {
    return { stories: {} };
  }
  try {
    return JSON.parse(readFileSync(APPROVALS_PATH, "utf-8"));
  } catch {
    return { stories: {} };
  }
}

function requireDevelopment(context) {
  if (stage !== "development") {
    fail(
      `${context} is blocked: stage=${stage}. Only PLANNING gates run until ` +
        "the user approves `--start-dev`.",
    );
    process.exit(1);
  }
}

function validatePlan(activities, stories) {
  const errors = validateActivities(activities, stories);
  for (const error of errors) {
    fail(`activities.json: ${error}`);
  }
  if (errors.length === 0) {
    ok(`activities.json valid (${activities.length} activities)`);
  }
  return errors.length === 0;
}

const stageState = (() => {
  try {
    return loadState();
  } catch (error) {
    fail(error.message);
    process.exit(1);
  }
})();
const stage = stageState.stage;
if (stageState.missing) {
  warn("No .harness/state.json; assuming PLANNING. Run scripts/build_harness.mjs.");
}

// ─── Planning gates ─────────────────────────────────────────────────────────
function walkFiles(dir, extensions, out = []) {
  if (!existsSync(dir)) {
    return out;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (CONFIG.structure.ignoreDirs.includes(entry.name)) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, extensions, out);
    } else if (extensions.includes(extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

function countWords(source) {
  return source.trim().split(/\s+/).filter(Boolean).length;
}

function runStartupBudget() {
  const path = join(ROOT, CONFIG.startup.path);
  if (!existsSync(path)) {
    fail(`startup: missing ${CONFIG.startup.path}`);
    return;
  }
  const bytes = readFileSync(path).length;
  if (bytes > CONFIG.startup.maxBytes) {
    fail(
      `startup: ${CONFIG.startup.path} is ${bytes} bytes (budget ` +
        `${CONFIG.startup.maxBytes} ≈ 4k tokens). Move detail into ` +
        "docs/harness/* and keep the entry point short.",
    );
  } else {
    ok(`startup budget (${bytes}/${CONFIG.startup.maxBytes} bytes)`);
  }
}

/** Cross-check the ADR files the backlog and history point at. */
function adrFileErrors(adrs, label) {
  const errors = [];
  for (const adr of adrs ?? []) {
    const path = join(ROOT, adr.path);
    if (!existsSync(path)) {
      errors.push(`${label} ${adr.id}: file ${adr.path} does not exist`);
      continue;
    }
    const text = readFileSync(path, "utf-8");
    for (const error of validateAdrDocument(adr.id, text)) {
      errors.push(`${label}: ${error}`);
    }
    const declared = /^\s*(?:[-*]\s*)?Trigger:\s*(\S+)/im.exec(text);
    if (declared && declared[1].toLowerCase() !== adr.trigger) {
      errors.push(
        `${label} ${adr.id}: backlog says trigger "${adr.trigger}" but the ADR says "${declared[1]}"`,
      );
    }
  }
  return errors;
}

function runBacklogGate() {
  const backlog = loadBacklog();
  for (const error of backlog.errors) {
    fail(`backlog: ${error}`);
  }
  const history = loadHistory();
  for (const error of history.errors) {
    fail(`history: ${error}`);
  }
  const tasks = loadTasks();
  for (const error of tasks.errors) {
    fail(`task: ${error}`);
  }

  const adrErrors = [
    ...backlog.stories.flatMap((story) =>
      adrFileErrors(story.adrs, story.id).map((error) => `backlog ${error}`),
    ),
    ...history.entries.flatMap((entry) =>
      adrFileErrors(entry.adrs, entry.id).map((error) => `history ${error}`),
    ),
  ];
  for (const error of adrErrors) {
    fail(error);
  }

  renderBacklogView({ check: true });
  renderHistoryView({ check: true });

  if (backlog.errors.length === 0) {
    ok(`backlog (${backlog.stories.length} open stories)`);
  }
  if (history.errors.length === 0) {
    ok(`history (${history.entries.length} entries)`);
  }
  return backlog;
}

function runPlanningDocs() {
  let docsOk = true;
  for (const doc of CONFIG.planning.docs) {
    const path = join(ROOT, doc.path);
    if (!existsSync(path)) {
      fail(`planning docs: missing ${doc.path}`);
      docsOk = false;
      continue;
    }
    const words = countWords(readFileSync(path, "utf-8"));
    if (words < (doc.minWords ?? 50)) {
      fail(`planning docs: ${doc.path} looks like a placeholder (${words} words)`);
      docsOk = false;
    }
  }
  if (docsOk) {
    ok(`planning docs (${CONFIG.planning.docs.length} files)`);
  }
}

function runPlanningStructure() {
  let structureOk = true;
  for (const dir of CONFIG.planning.requiredDirs) {
    if (!existsSync(join(ROOT, dir))) {
      fail(`planning structure: missing ${dir}`);
      structureOk = false;
    }
  }
  if (structureOk) {
    ok("planning structure");
  }
}

function runPuml() {
  const files = walkFiles(join(ROOT, "docs", "planning"), [".puml", ".plantuml"]);
  if (files.length === 0) {
    fail("puml: no diagrams under docs/planning (C4 and sequences are required)");
    return;
  }
  let pumlOk = true;
  for (const file of files) {
    const source = readFileSync(file, "utf-8");
    const start = (source.match(/@startuml/g) ?? []).length;
    const end = (source.match(/@enduml/g) ?? []).length;
    if (start === 0 || start !== end) {
      fail(`puml: ${relative(ROOT, file)} has unbalanced @startuml/@enduml (${start}/${end})`);
      pumlOk = false;
    }
    if (/@startuml\s*\n\s*@enduml/.test(source)) {
      fail(`puml: ${relative(ROOT, file)} is empty`);
      pumlOk = false;
    }
  }
  if (pumlOk) {
    ok(`puml (${files.length} diagrams)`);
  }
}

function runDocsgenConfig() {
  if (!CONFIG.gates.docsgen || CONFIG.gates.docsgen.length === 0) {
    fail(
      "docsgen: no documentation generator configured. Choose one (TypeDoc, " +
        "Sphinx, rustdoc, godoc, Dokka, Doxygen) and set CONFIG.gates.docsgen " +
        "before leaving PLANNING.",
    );
    return;
  }
  ok("docsgen: generator configured");
}

async function runPlanningGates() {
  info("stage=planning — foundation only; code, tests and gates are locked.");
  runStartupBudget();
  runPlanningStructure();
  runBacklogGate();
  runPlanningDocs();
  runPuml();
  runDocsgenConfig();
  if (CONFIG.selfTest && existsSync(join(ROOT, CONFIG.selfTest.at(-1) ?? ""))) {
    await runGates([["harness self-test", [CONFIG.selfTest]]]);
  }
}

// ─── Change detection ───────────────────────────────────────────────────────
async function gitFileList(args) {
  const result = await run("git", args);
  if (result.code !== 0) {
    return [];
  }
  return result.stdout
    .split("\n")
    .map((file) => file.trim())
    .filter(Boolean);
}

async function getChangedFiles({ includeLastCommit = false } = {}) {
  const files = new Set();
  for (const args of [
    ["diff", "--name-only", "HEAD"],
    ["diff", "--cached", "--name-only"],
    ["ls-files", "--others", "--exclude-standard"],
  ]) {
    for (const file of await gitFileList(args)) {
      files.add(file);
    }
  }
  if (files.size === 0 && includeLastCommit) {
    for (const file of await gitFileList(["diff", "--name-only", "HEAD~1"])) {
      files.add(file);
    }
  }
  return [...files].sort();
}

async function changedFilesForRun(includeLastCommit = false) {
  if (changedFilesCache) {
    return changedFilesCache;
  }
  changedFilesCache = await getChangedFiles({ includeLastCommit });
  return changedFilesCache;
}

function isStatePath(file) {
  return STATE_PATHS.some((prefix) => file === prefix || file.startsWith(prefix));
}

function runTouchesCheck(allowedTouches, label, files) {
  const offenders = files.filter(
    (file) => !isStatePath(file) && !pathMatchesTouches(file, allowedTouches),
  );
  if (offenders.length > 0) {
    fail(`touches: ${label} changed files outside the batch scope:\n  ` + offenders.join("\n  "));
  } else {
    ok(`touches (${label} stayed inside ${allowedTouches.join(", ")})`);
  }
}

// ─── Gate assembly ──────────────────────────────────────────────────────────
async function fileCheckEntries(mode) {
  const entries = [];
  if (mode.format === "skip" && mode.lint === "skip") {
    skip("format/lint: skipped");
    return entries;
  }
  if (mode.format === "all") {
    entries.push(["format", CONFIG.gates.format.full]);
  }
  if (mode.lint === "all") {
    entries.push(["lint", CONFIG.gates.lint.full]);
  }
  if (mode.format === "changed" || mode.lint === "changed") {
    const files = (await changedFilesForRun(mode.step === "activity")).filter((file) =>
      existsSync(join(ROOT, file)),
    );
    if (files.length === 0) {
      skip("format/lint: no changed files");
      return entries;
    }
    if (mode.format === "changed") {
      entries.push(["format (changed)", CONFIG.gates.format.changed(files)]);
    }
    if (mode.lint === "changed") {
      const lintFiles = files.filter((file) => CONFIG.gates.lint.filter?.(file) ?? true);
      if (lintFiles.length === 0) {
        skip("lint: no lintable changed files");
      } else {
        entries.push(["lint (changed)", CONFIG.gates.lint.changed(lintFiles)]);
      }
    }
  }
  return entries;
}

async function typeEntry(mode) {
  if (mode.type === "skip") {
    skip("type: skipped");
    return null;
  }
  if (mode.type === "all") {
    return ["type", CONFIG.gates.type.full];
  }
  const files = await changedFilesForRun(mode.step === "activity");
  const commands = CONFIG.gates.type.affected(files);
  if (!commands) {
    skip("type: no affected package");
    return null;
  }
  return ["type (affected)", commands];
}

async function testEntry(mode) {
  if (mode.test === "skip") {
    skip("test: skipped");
    return null;
  }
  if (mode.test === "all") {
    return ["test", CONFIG.gates.test.full];
  }
  const files = await changedFilesForRun(mode.step === "activity");
  if (files.length === 0) {
    warn("test: no changed files; using fallback");
    return ["test (fallback)", CONFIG.specs.fallback];
  }
  const specs = new Set();
  const unmapped = [];
  for (const file of files) {
    if (!CONFIG.testRoots.some((root) => file.startsWith(root))) {
      continue;
    }
    if (CONFIG.specs.pattern.test(file)) {
      if (existsSync(join(ROOT, file))) {
        specs.add(file);
      }
      continue;
    }
    const candidate = CONFIG.specs.candidates(file).find((item) => existsSync(join(ROOT, item)));
    if (candidate) {
      specs.add(candidate);
    } else {
      unmapped.push(file);
    }
  }
  if (unmapped.length > 0 || specs.size === 0) {
    warn(
      unmapped.length > 0
        ? `test: no sibling spec for ${unmapped.join(", ")}; using fallback`
        : "test: no targeted spec matched; using fallback",
    );
    return ["test (fallback)", CONFIG.specs.fallback];
  }
  return ["test (targeted)", CONFIG.specs.command([...specs].sort())];
}

function runStructure() {
  const rules = CONFIG.structure;
  if (
    rules.requiredDirs.length === 0 &&
    rules.forbidden.length === 0 &&
    rules.maxLines.length === 0
  ) {
    ok("structure: no project-specific rules configured");
    return;
  }
  let structureOk = true;
  for (const dir of rules.requiredDirs) {
    if (!existsSync(join(ROOT, dir))) {
      fail(`structure: missing required directory ${dir}`);
      structureOk = false;
    }
  }
  for (const rule of rules.forbidden) {
    for (const file of walkFiles(join(ROOT, rule.dir), rule.extensions)) {
      if (rule.pattern.test(readFileSync(file, "utf-8"))) {
        fail(`structure: ${relative(ROOT, file)} violates ${rule.message}`);
        structureOk = false;
      }
    }
  }
  for (const rule of rules.maxLines) {
    for (const file of walkFiles(join(ROOT, rule.dir), rule.extensions)) {
      if (rule.exclude?.some((pattern) => pattern.test(file))) {
        continue;
      }
      const lines = readFileSync(file, "utf-8")
        .split("\n")
        .filter((line) => line.trim() && !/^\s*(\/\/|#|\/\*)/.test(line)).length;
      if (lines > rule.limit) {
        fail(`structure: ${relative(ROOT, file)} has ${lines} code lines (limit ${rule.limit})`);
        structureOk = false;
      }
    }
  }
  if (structureOk) {
    ok("structure");
  }
}

function runDocsGate() {
  if (CONFIG.docs.length === 0) {
    skip("docs: no required docs configured");
    return;
  }
  let docsOk = true;
  for (const doc of CONFIG.docs) {
    const path = join(ROOT, doc.path);
    if (!existsSync(path)) {
      fail(`docs: missing ${doc.path}`);
      docsOk = false;
      continue;
    }
    const words = countWords(readFileSync(path, "utf-8"));
    if (words < (doc.minWords ?? 50)) {
      fail(`docs: ${doc.path} looks like a placeholder (${words} words)`);
      docsOk = false;
    }
  }
  if (docsOk) {
    ok(`docs (${CONFIG.docs.length} files)`);
  }
}

async function runDocsgen() {
  if (!CONFIG.gates.docsgen || CONFIG.gates.docsgen.length === 0) {
    fail("docsgen: not configured; the documentation system is mandatory");
    return;
  }
  await runGates([["docsgen", CONFIG.gates.docsgen]]);
}

async function runDevGates(mode) {
  if (CONFIG.selfTest && existsSync(join(ROOT, CONFIG.selfTest.at(-1) ?? ""))) {
    await runGates([["harness self-test", [CONFIG.selfTest]]]);
  }

  const phase1 = await fileCheckEntries(mode);
  const type = await typeEntry(mode);
  if (type) {
    phase1.push(type);
  }
  if (phase1.length > 0) {
    await runGates(phase1);
  }

  if (mode.structure !== "skip") {
    runStructure();
  }
  if (mode.docs !== "skip") {
    runDocsGate();
  }

  const heavy = [];
  const test = await testEntry(mode);
  if (test) {
    heavy.push(test);
  }
  if (mode.build !== "skip") {
    heavy.push(["build", CONFIG.gates.build.full]);
  }
  if (heavy.length > 0) {
    await runGates(heavy);
  }

  if (mode.contract !== "skip" && CONFIG.gates.contract) {
    await runGates([["contract", CONFIG.gates.contract]]);
  } else if (mode.contract !== "skip") {
    skip("contract: not configured");
  }

  if (mode.docsgen === "yes") {
    await runDocsgen();
  }

  if (CONFIG.gates.docblocks) {
    await runGates([["docblocks", CONFIG.gates.docblocks]]);
  }
}

// ─── Story and activity commands ────────────────────────────────────────────
function resolveStory(ref) {
  const backlog = loadBacklog();
  for (const error of backlog.errors) {
    fail(`backlog: ${error}`);
  }
  const story = ref ? findStory(backlog.stories, ref) : activeStory(backlog.stories);
  if (!story) {
    fail(
      ref
        ? `story ${ref} not found in .harness/backlog.json`
        : "no active story; pick one with `backlog status US-xxx active`",
    );
    process.exit(1);
  }
  return { story, backlog };
}

function writeSchedule(story, batches, blocked) {
  mkdirSync(HARNESS_DIR, { recursive: true });
  const payload = {
    storyId: story.id,
    generatedAt: new Date().toISOString(),
    batches: batches.map((batch) => batch.map((activity) => activity.id)),
    blocked,
  };
  writeFileSync(SCHEDULE_PATH, `${JSON.stringify(payload, null, 2)}\n`, "utf-8");
  return payload;
}

function printSchedule(payload) {
  if (payload.batches.length === 0) {
    info("no pending batches: the story is complete");
  }
  payload.batches.forEach((batch, index) => {
    const label = batch.length > 1 ? "parallel" : "serial  ";
    console.log(`batch ${index + 1}  ${label}  ${batch.join(" | ")}`);
  });
  for (const item of payload.blocked ?? []) {
    warn(`${item.id} is blocked; missing: ${item.missing.join(", ") || "unknown"}`);
  }
  if (payload.batches[0]?.length > 1) {
    info(
      `batch 1 has ${payload.batches[0].length} independent activities: launch ` +
        `${payload.batches[0].length} task-executor subagents in ONE message.`,
    );
  }
}

function writeClaim(activity, batch) {
  mkdirSync(CLAIMS_DIR, { recursive: true });
  const payload = {
    activityId: activity.id,
    storyId: activity.storyId,
    batch: batch.map((item) => item.id),
    batchSize: batch.length,
    touches: activity.touches,
    at: new Date().toISOString(),
  };
  writeFileSync(
    join(CLAIMS_DIR, `${activity.id}.json`),
    `${JSON.stringify(payload, null, 2)}\n`,
    "utf-8",
  );
}

function readClaims() {
  if (!existsSync(CLAIMS_DIR)) {
    return [];
  }
  const claims = [];
  for (const name of readdirSync(CLAIMS_DIR)) {
    if (!name.endsWith(".json")) {
      continue;
    }
    try {
      const claim = JSON.parse(readFileSync(join(CLAIMS_DIR, name), "utf-8"));
      if (claim?.activityId) {
        claims.push(claim);
      }
    } catch {
      warn(`ignoring unreadable claim ${name}`);
    }
  }
  return claims;
}

function clearClaims() {
  if (!existsSync(CLAIMS_DIR)) {
    return;
  }
  for (const name of readdirSync(CLAIMS_DIR)) {
    if (name.endsWith(".json")) {
      unlinkSync(join(CLAIMS_DIR, name));
    }
  }
}

function releaseClaim(activityId) {
  const path = join(CLAIMS_DIR, `${activityId}.json`);
  if (existsSync(path)) {
    unlinkSync(path);
  }
}

async function commandStage() {
  console.log(`stage: ${stage}`);
  try {
    const tasks = loadTasks();
    const openTasks = tasks.tasks.filter(
      (task) => task.status !== "done" && task.status !== "dropped",
    );
    console.log(`tasks: ${openTasks.length} open (${tasks.tasks.length} total)`);
  } catch (error) {
    warn(`tasks: ${error.message}`);
  }
  try {
    const { stories } = loadBacklog();
    const counts = {};
    for (const story of stories) {
      counts[story.status] = (counts[story.status] ?? 0) + 1;
    }
    console.log(
      `stories: ${stories.length} (${
        Object.entries(counts)
          .map(([key, value]) => `${key}=${value}`)
          .join(", ") || "none"
      })`,
    );
    const active = activeStory(stories);
    console.log(`active story: ${active ? `${active.id} — ${active.title}` : "none"}`);
    const history = loadHistory();
    const lastEntry = history.entries[0];
    console.log(
      `history: ${history.entries.length} entries` +
        (lastEntry ? ` (last: ${lastEntry.id} — ${lastEntry.title ?? lastEntry.type})` : ""),
    );
  } catch (error) {
    warn(`backlog: ${error.message}`);
  }

  if (stage === "development") {
    try {
      const activities = loadActivities();
      const active = activeStory(loadBacklog().stories);
      if (active) {
        const { batches, blocked } = planBatches(activities, active.id);
        console.log(
          `next batch: ${batches[0]?.map((activity) => activity.id).join(", ") || "none"}`,
        );
        if (blocked.length > 0) {
          console.log(`blocked: ${blocked.map((item) => item.id).join(", ")}`);
        }
      }
      const claims = readClaims().filter((claim) => claim.activityId);
      console.log(`claims: ${claims.map((claim) => claim.activityId).join(", ") || "none"}`);
    } catch (error) {
      warn(`activities: ${error.message}`);
    }
  }
}

async function commandSchedule() {
  requireDevelopment("--schedule");
  const { story } = resolveStory(SCHEDULE_STORY);
  if (story.status !== "active") {
    fail(`story ${story.id} is ${story.status}; only an active story is scheduled`);
    process.exit(1);
  }
  const activities = loadActivities();
  const { stories } = loadBacklog();
  validatePlan(activities, stories);
  const { batches, blocked } = planBatches(activities, story.id);
  clearClaims();
  const payload = writeSchedule(story, batches, blocked);
  printSchedule(payload);
  if (exitCode !== 0) {
    process.exit(1);
  }
}

async function commandClaim() {
  requireDevelopment("--claim");
  if (!CLAIM) {
    fail("--claim requires an activity id (example: --claim ACT-01)");
    process.exit(1);
  }
  const { story } = resolveStory(null);
  const activities = loadActivities();
  const { stories } = loadBacklog();
  validatePlan(activities, stories);
  const activity = activities.find((item) => item.id === CLAIM);
  if (!activity) {
    fail(`activity ${CLAIM} not found`);
    process.exit(1);
  }
  if (activity.storyId !== story.id) {
    fail(`activity ${CLAIM} belongs to ${activity.storyId}, not the active story ${story.id}`);
    process.exit(1);
  }
  const { batches } = planBatches(activities, story.id);
  const batch = batches.find((items) => items.some((item) => item.id === CLAIM));
  const schedule = { batches };
  const errors = claimErrors(activity, activities, schedule);
  if (errors.length > 0) {
    for (const error of errors) {
      fail(error);
    }
    process.exit(1);
  }
  writeClaim(activity, batch);
  const batchKey = batch.map((item) => item.id).join(",");
  const claims = readClaims().filter((claim) => (claim.batch ?? []).join(",") === batchKey);
  ok(
    `claimed ${CLAIM} — batch ${batch.map((item) => item.id).join(", ")} ` +
      `(${claims.length}/${batch.length} claimed)`,
  );
  if (claims.length < batch.length) {
    info(
      `batch incomplete: launch the remaining ${batch.length - claims.length} ` +
        "task-executor subagent(s) before editing; the plugin blocks edits until " +
        "the whole batch is claimed.",
    );
  }
}

async function commandApproveStory() {
  requireDevelopment("--approve-story");
  if (!APPROVE_STORY) {
    fail("--approve-story requires a story id (example: --approve-story US-001)");
    process.exit(1);
  }
  if (!BY) {
    fail("--approve-story requires --by <name> (record who approved)");
    process.exit(1);
  }
  const { story } = resolveStory(APPROVE_STORY);
  if (story.status !== "awaiting-approval") {
    fail(
      `story ${story.id} is ${story.status}; run ` +
        `\`backlog status ${story.id} awaiting-approval\` after presenting the ` +
        "evidence, then ask the user.",
    );
    process.exit(1);
  }
  const approvals = loadApprovals();
  approvals.stories[story.id] = { by: BY, at: new Date().toISOString() };
  mkdirSync(HARNESS_DIR, { recursive: true });
  writeFileSync(APPROVALS_PATH, `${JSON.stringify(approvals, null, 2)}\n`, "utf-8");
  ok(`recorded user approval for ${story.id} (by ${BY})`);
  info(
    `run \`--story ${story.id}\` to confirm the full gate, then ` +
      `\`backlog save ${story.id}\` to archive it.`,
  );
}

async function commandActivity() {
  requireDevelopment("--activity");
  if (!ACTIVITY) {
    fail("--activity requires an activity id (example: --activity ACT-01)");
    process.exit(1);
  }
  const { story } = resolveStory(null);
  const activities = loadActivities();
  const { stories } = loadBacklog();
  validatePlan(activities, stories);
  const activity = activities.find((item) => item.id === ACTIVITY);
  if (!activity) {
    fail(`activity ${ACTIVITY} not found`);
    process.exit(1);
  }
  if (activity.storyId !== story.id) {
    fail(`${ACTIVITY} belongs to ${activity.storyId}, not the active story ${story.id}`);
    process.exit(1);
  }
  if (!readClaims().some((claim) => claim.activityId === ACTIVITY)) {
    warn(`${ACTIVITY} was not claimed with --claim; the plugin cannot verify the batch`);
  }
  const claim = readClaims().find((item) => item.activityId === ACTIVITY);
  const batchIds = claim?.batch?.length ? claim.batch : [ACTIVITY];
  const allowedTouches = batchIds
    .map((id) => activities.find((item) => item.id === id)?.touches ?? [])
    .flat();
  info(`activity ${ACTIVITY} — ${activity.name}`);
  const mode = modeForStep("activity");
  if (EXPLAIN) {
    console.log(`checks: ${describeMode(mode)}`);
    return;
  }
  await runDevGates(mode);
  runTouchesCheck(
    allowedTouches,
    `${ACTIVITY} (batch ${batchIds.join(", ")})`,
    await getChangedFiles(),
  );
  if (exitCode === 0) {
    releaseClaim(ACTIVITY);
    ok(`activity ${ACTIVITY} is green; mark its tasks and the activity done`);
    info("verify the remaining batch members, then run --schedule again");
  }
  process.exit(exitCode);
}

async function commandStory() {
  requireDevelopment("--story");
  if (!STORY) {
    fail("--story requires a story id (example: --story US-001)");
    process.exit(1);
  }
  const { story } = resolveStory(STORY);
  const activities = loadActivities();
  const { stories } = loadBacklog();
  validatePlan(activities, stories);

  if (story.status !== "awaiting-approval" && story.status !== "active") {
    fail(`story ${story.id} is ${story.status}; it cannot be closed`);
    process.exit(1);
  }
  const scoped = storyActivities(activities, story.id);
  if (scoped.length === 0) {
    fail(`story ${story.id} has no activities`);
    process.exit(1);
  }
  const pending = scoped.filter((activity) => activity.status !== "done");
  if (pending.length > 0) {
    fail(
      `story ${story.id} still has open activities: ` +
        pending.map((activity) => `${activity.id} (${activity.status})`).join(", "),
    );
    process.exit(1);
  }
  if (!storyIsComplete(activities, story.id)) {
    fail(`story ${story.id} is not complete`);
    process.exit(1);
  }

  const approval = loadApprovals().stories[story.id];
  info(`story ${story.id} — ${story.title}`);
  const mode = modeForStep("story");
  if (EXPLAIN) {
    console.log(`checks: ${describeMode(mode)}`);
    return;
  }
  await runDevGates(mode);

  if (exitCode !== 0) {
    process.exit(1);
  }
  if (!approval) {
    console.log(
      `${YELLOW}[WAITING]${NC} gates are green. User approval is required: ` +
        "present the evidence, ask the user, then run " +
        `\`--approve-story ${story.id} --by <name>\`.`,
    );
    process.exit(3);
  }
  ok(
    `story ${story.id} is green and approved by ${approval.by} ` +
      `(${approval.at}); close it with \`backlog save ${story.id}\``,
  );
  writeFileSync(
    LAST_STORY_PATH,
    `${JSON.stringify({ storyId: story.id, at: new Date().toISOString() }, null, 2)}\n`,
    "utf-8",
  );
  process.exit(0);
}

async function commandStartDev() {
  if (stage === "development") {
    fail("already in development; the transition is one-way and cannot repeat");
    process.exit(1);
  }
  if (!USER_APPROVED) {
    fail(
      "--start-dev requires --user-approved. Ask the user first: development " +
        "locks out PLANNING, and implementation/tests become the focus.",
    );
    process.exit(1);
  }
  await runPlanningGates();
  if (exitCode !== 0) {
    fail("planning gates must be green before entering development");
    process.exit(1);
  }
  const now = new Date().toISOString();
  saveState({
    stage: "development",
    startedAt: now,
    approvedBy: BY ?? "user",
    previousStage: "planning",
  });
  appendHistory({
    at: now,
    type: "stage",
    title: "PLANNING -> DEVELOPMENT",
    summary: "planning is closed: it cannot be re-entered",
    approvedBy: BY ?? "user",
  });
  ok("stage=development. Planning artifacts stay editable, but the stage does not.");
  info("next: `backlog list`, then `backlog status US-xxx active`, then `--schedule`");
}

// ─── Backlog, history and task commands ─────────────────────────────────────
function printEntries(entries) {
  if (entries.length === 0) {
    info("no history entries matched");
    return;
  }
  for (const entry of entries) {
    const label = entry.storyId
      ? `${entry.storyId} ${entry.title ?? ""}`.trim()
      : (entry.title ?? entry.type);
    console.log(`${entry.id}  ${entry.at}  ${entry.type}  ${label}`);
    if (entry.approvedBy) {
      console.log(`  approved by: ${entry.approvedBy}`);
    }
    if (entry.summary) {
      console.log(`  ${entry.summary}`);
    }
    for (const adr of entry.adrs ?? []) {
      console.log(`  adr: ${adr.id} (${adr.trigger}) ${adr.path}`);
    }
  }
}

function readAdrId(path) {
  const match = /(\d{3,4})/.exec(basename(path));
  return match ? `ADR-${match[1].padStart(4, "0")}` : null;
}

async function commandBacklog() {
  const action = SUBCOMMAND;
  if (!action) {
    fail("backlog needs a subcommand: list|get|add|status|adr|save|render");
    process.exit(1);
  }

  if (action === "list") {
    const backlog = loadBacklog();
    for (const error of backlog.errors) {
      warn(error);
    }
    if (backlog.stories.length === 0) {
      info("no open stories");
      return;
    }
    for (const story of backlog.stories) {
      console.log(`${story.id}  ${story.status.padEnd(18)} ${story.title}`);
    }
    return;
  }

  if (action === "get") {
    const id = REST[0];
    if (!id) {
      fail("backlog get requires a story id (example: backlog get US-001)");
      process.exit(1);
    }
    const story = findStory(readBacklog().stories, id);
    if (!story) {
      fail(`story ${id} is not in the backlog; try \`history get ${id}\``);
      process.exit(1);
    }
    console.log(JSON.stringify(story, null, 2));
    return;
  }

  if (action === "add") {
    const title = argvValue("--title");
    const value = argvValue("--value");
    if (!title || !value) {
      fail('backlog add requires --title "..." and --value "..."');
      process.exit(1);
    }
    const backlog = readBacklog();
    const now = new Date().toISOString();
    const archived = readHistory()
      .entries.map((entry) => entry.storyId)
      .filter(Boolean);
    const story = {
      id: nextStoryId(backlog.stories, archived),
      title,
      status: "pending",
      value,
      acceptance: flagValues("--acceptance"),
      questions: flagValues("--question"),
      adrs: [],
      createdAt: now,
      updatedAt: now,
    };
    backlog.stories.push(story);
    writeJson(BACKLOG_PATH, backlog);
    renderBacklogView();
    ok(`added ${story.id} — ${story.title}`);
    return;
  }

  if (action === "status") {
    const id = REST[0];
    const status = REST[1] ?? argvValue("--status");
    if (!id || !status) {
      fail("backlog status requires an id and a status (example: backlog status US-001 active)");
      process.exit(1);
    }
    if (!BACKLOG_STATUSES.includes(status)) {
      fail(`invalid status "${status}" (expected ${BACKLOG_STATUSES.join(", ")})`);
      process.exit(1);
    }
    const backlog = readBacklog();
    const story = findStory(backlog.stories, id);
    if (!story) {
      fail(`story ${id} is not in the backlog`);
      process.exit(1);
    }
    if (status === "active") {
      const other = activeStory(backlog.stories.filter((item) => item.id !== id));
      if (other) {
        fail(`${other.id} is already active; finish or park it first`);
        process.exit(1);
      }
      const foreign = loadActivities().filter((item) => item.storyId !== id);
      if (foreign.length > 0) {
        fail(
          `activities.json still holds ${foreign.map((item) => item.id).join(", ")}; ` +
            "close that story before switching",
        );
        process.exit(1);
      }
    }
    if (status === "awaiting-approval") {
      const other = backlog.stories.find(
        (item) => item.id !== id && item.status === "awaiting-approval",
      );
      if (other) {
        fail(`${other.id} is already awaiting approval; close it first`);
        process.exit(1);
      }
    }
    story.status = status;
    story.updatedAt = new Date().toISOString();
    writeJson(BACKLOG_PATH, backlog);
    renderBacklogView();
    ok(`${story.id} -> ${status}`);
    return;
  }

  if (action === "adr") {
    const adrAction = REST[0];
    if (adrAction !== "add") {
      fail("backlog adr only supports `add <story> <path> --trigger <kind>`");
      process.exit(1);
    }
    const storyId = REST[1];
    const adrPath = REST[2];
    const trigger = argvValue("--trigger");
    if (!storyId || !adrPath || !trigger) {
      fail(
        "backlog adr add requires a story, a path and --trigger " + `(${ADR_TRIGGERS.join(", ")})`,
      );
      process.exit(1);
    }
    if (!ADR_TRIGGERS.includes(trigger)) {
      fail(`invalid trigger "${trigger}" (expected ${ADR_TRIGGERS.join(", ")})`);
      process.exit(1);
    }
    const backlog = readBacklog();
    const story = findStory(backlog.stories, storyId);
    if (!story) {
      fail(`story ${storyId} is not in the backlog`);
      process.exit(1);
    }
    if (!existsSync(join(ROOT, adrPath))) {
      fail(`ADR file ${adrPath} does not exist`);
      process.exit(1);
    }
    const text = readFileSync(join(ROOT, adrPath), "utf-8");
    const problems = validateAdrDocument(readAdrId(adrPath) ?? "?", text);
    for (const problem of problems) {
      fail(problem);
    }
    const declared = /^\s*(?:[-*]\s*)?Trigger:\s*(\S+)/im.exec(text);
    if (declared && declared[1].toLowerCase() !== trigger) {
      fail(`the ADR declares trigger "${declared[1]}", not "${trigger}"`);
    }
    if (problems.length > 0 || (declared && declared[1].toLowerCase() !== trigger)) {
      process.exit(1);
    }
    if (story.adrs.some((adr) => adr.path === adrPath)) {
      fail(`${adrPath} is already linked to ${storyId}`);
      process.exit(1);
    }
    const id = readAdrId(adrPath) ?? `ADR-${story.adrs.length + 1}`;
    const heading = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? "";
    const title =
      argvValue("--title") ?? (heading.replace(/^\d{3,4}\s*[—–-]\s*/, "").trim() || `ADR ${id}`);
    const adr = { id, title, path: adrPath, trigger };
    story.adrs.push(adr);
    story.updatedAt = new Date().toISOString();
    writeJson(BACKLOG_PATH, backlog);
    renderBacklogView();
    ok(`linked ${id} (${trigger}) to ${storyId}`);
    return;
  }

  if (action === "save") {
    const id = REST[0];
    if (!id) {
      fail("backlog save requires a story id (example: backlog save US-001)");
      process.exit(1);
    }
    requireDevelopment("backlog save");
    const backlog = readBacklog();
    const story = findStory(backlog.stories, id);
    if (!story) {
      fail(`story ${id} is not in the backlog; it may already be archived`);
      process.exit(1);
    }
    if (story.status !== "awaiting-approval") {
      fail(
        `story ${story.id} is ${story.status}; only an awaiting-approval story ` +
          "can be archived",
      );
      process.exit(1);
    }
    const approval = loadApprovals().stories[id];
    if (!approval) {
      fail(
        `story ${id} has no recorded approval; run ` +
          `\`--approve-story ${id} --by <name>\` first`,
      );
      process.exit(1);
    }
    const activities = loadActivities();
    const scoped = storyActivities(activities, id);
    if (scoped.length === 0) {
      fail(`story ${id} has no activities; nothing to archive`);
      process.exit(1);
    }
    const pending = scoped.filter((activity) => activity.status !== "done");
    if (pending.length > 0) {
      fail(
        `story ${id} still has open activities: ` +
          pending.map((activity) => `${activity.id} (${activity.status})`).join(", "),
      );
      process.exit(1);
    }
    const adrErrors = adrFileErrors(story.adrs, id);
    for (const error of adrErrors) {
      fail(error);
    }
    if (adrErrors.length > 0) {
      process.exit(1);
    }

    const entry = appendHistory(
      storyToHistoryEntry(story, {
        approvedBy: approval.by,
        summary: argvValue("--summary") ?? "",
        activities: scoped.map((activity) => activity.id),
      }),
    );
    backlog.stories = backlog.stories.filter((item) => item.id !== id);
    writeJson(BACKLOG_PATH, backlog);
    renderBacklogView();
    saveActivities(activities.filter((activity) => activity.storyId !== id));
    clearClaims();
    if (existsSync(LAST_STORY_PATH)) {
      unlinkSync(LAST_STORY_PATH);
    }
    ok(`archived ${story.id} as ${entry.id} and removed it from the backlog`);
    info(`docs/harness/history.md updated; \`history get ${story.id}\` still works`);
    return;
  }

  if (action === "render") {
    renderBacklogView({ check: hasFlag("--check") });
    process.exit(exitCode);
  }

  fail(`unknown backlog subcommand "${action}"`);
  process.exit(1);
}

async function commandHistory() {
  const action = SUBCOMMAND;
  if (!action) {
    fail("history needs a subcommand: get|search|note|render");
    process.exit(1);
  }
  const entries = readHistory().entries;

  if (action === "get") {
    const ref = REST[0];
    if (!ref) {
      fail("history get requires `last`, a number or an entry id");
      process.exit(1);
    }
    let selected;
    if (ref === "last") {
      selected = latestEntries(entries, 1);
    } else if (/^\d+$/.test(ref)) {
      selected = latestEntries(entries, Number(ref));
    } else {
      selected = entries.filter((entry) => entry.id === ref || entry.storyId === ref);
    }
    printEntries(selected);
    return;
  }

  if (action === "search") {
    const text = REST[0];
    if (!text) {
      fail('history search requires a text (example: history search "login")');
      process.exit(1);
    }
    const limit = Number(argvValue("--limit") ?? 10);
    printEntries(searchEntries(entries, text, limit));
    return;
  }

  if (action === "note") {
    const text = REST[0];
    if (!text) {
      fail('history note requires a text (example: history note "spike finished")');
      process.exit(1);
    }
    const now = new Date().toISOString();
    const entry = appendHistory({
      at: now,
      type: "note",
      title: text.length > 60 ? `${text.slice(0, 57)}...` : text,
      summary: text,
    });
    ok(`added note ${entry.id}`);
    return;
  }

  if (action === "render") {
    renderHistoryView({ check: hasFlag("--check") });
    process.exit(exitCode);
  }

  fail(`unknown history subcommand "${action}"`);
  process.exit(1);
}

async function commandTask() {
  const action = SUBCOMMAND;
  if (!action) {
    fail("task needs a subcommand: list|get|add|start|done|drop");
    process.exit(1);
  }
  const store = readTasks();
  const now = new Date().toISOString();

  if (action === "list") {
    if (store.tasks.length === 0) {
      info("no ad-hoc tasks");
      return;
    }
    for (const task of store.tasks) {
      console.log(`${task.id}  ${task.status.padEnd(12)} ${task.title}`);
    }
    return;
  }

  if (action === "get") {
    const id = REST[0];
    const task = store.tasks.find((item) => item.id === id);
    if (!task) {
      fail(`task ${id ?? ""} not found`);
      process.exit(1);
    }
    console.log(JSON.stringify(task, null, 2));
    return;
  }

  if (action === "add") {
    const title = REST[0] ?? argvValue("--title");
    if (!title) {
      fail('task add requires a title (example: task add "Bump the linter")');
      process.exit(1);
    }
    const task = {
      id: nextWorkId(store.tasks),
      title,
      status: "pending",
      touches: flagValues("--touches"),
      createdAt: now,
    };
    store.tasks.push(task);
    writeJson(TASKS_PATH, store);
    ok(`added ${task.id} — ${task.title}`);
    return;
  }

  const id = REST[0];
  const task = store.tasks.find((item) => item.id === id);
  if (!task) {
    fail(`task ${id ?? ""} not found (try \`task list\`)`);
    process.exit(1);
  }

  if (action === "start") {
    if (readClaims().some((claim) => claim.kind !== "work")) {
      fail("a story batch is claimed; close it before starting ad-hoc work");
      process.exit(1);
    }
    task.status = "in_progress";
    task.startedAt = now;
    const touches = flagValues("--touches");
    if (touches.length > 0) {
      task.touches = touches;
    }
    writeJson(TASKS_PATH, store);
    if (task.touches?.length) {
      mkdirSync(CLAIMS_DIR, { recursive: true });
      writeJson(join(CLAIMS_DIR, `${task.id}.json`), {
        kind: "work",
        activityId: task.id,
        batch: [task.id],
        batchSize: 1,
        touches: task.touches,
        at: now,
      });
      info(`scope locked to ${task.touches.join(", ")} until \`task done\``);
    }
    ok(`${task.id} started`);
    return;
  }

  if (action === "done") {
    task.status = "done";
    task.doneAt = now;
    writeJson(TASKS_PATH, store);
    const claim = join(CLAIMS_DIR, `${task.id}.json`);
    if (existsSync(claim)) {
      unlinkSync(claim);
    }
    ok(`${task.id} done (not archived: tasks are not history)`);
    return;
  }

  if (action === "drop") {
    task.status = "dropped";
    task.dropReason = argvValue("--reason") ?? "";
    task.droppedAt = now;
    writeJson(TASKS_PATH, store);
    const claim = join(CLAIMS_DIR, `${task.id}.json`);
    if (existsSync(claim)) {
      unlinkSync(claim);
    }
    ok(`${task.id} dropped`);
    return;
  }

  fail(`unknown task subcommand "${action}"`);
  process.exit(1);
}

// ─── Main ───────────────────────────────────────────────────────────────────
async function main() {
  if (COMMAND === "backlog") {
    await commandBacklog();
    process.exit(exitCode);
  }
  if (COMMAND === "history") {
    await commandHistory();
    process.exit(exitCode);
  }
  if (COMMAND === "task") {
    await commandTask();
    process.exit(exitCode);
  }

  if (STAGE) {
    await commandStage();
    process.exit(exitCode);
  }

  if (START_DEV) {
    await commandStartDev();
    process.exit(exitCode);
  }

  if (stage === "planning") {
    const devCommands = SCHEDULE || CLAIM || ACTIVITY || STORY || APPROVE_STORY || FAST || CHANGED;
    if (devCommands) {
      fail(
        "[BLOCKED] development commands are not available in stage=planning. " +
          "Finish the foundation, ask the user, then run " +
          "--start-dev --user-approved.",
      );
      process.exit(1);
    }
    if (EXPLAIN) {
      console.log("stage=planning");
      console.log(
        "checks: planning-structure, backlog, planning-docs, puml, docsgen-config, harness self-test",
      );
      process.exit(0);
    }
    await runPlanningGates();
    if (exitCode === 0) {
      info(
        "planning is not the end state: ask the user for approval, then run " +
          "`--start-dev --user-approved --by <name>`.",
      );
    }
    process.exit(exitCode);
  }

  // stage === development
  if (PLANNING) {
    fail(
      "[BLOCKED] development cannot return to planning. Edit docs/planning/** " +
        "in place if a decision changes; the stage stays development.",
    );
    process.exit(1);
  }

  if (SCHEDULE) {
    await commandSchedule();
    process.exit(exitCode);
  }
  if (CLAIM) {
    await commandClaim();
    process.exit(exitCode);
  }
  if (APPROVE_STORY) {
    await commandApproveStory();
    process.exit(exitCode);
  }
  if (ACTIVITY) {
    await commandActivity();
    return;
  }
  if (STORY) {
    await commandStory();
    return;
  }

  const mode = FAST ? modeForStep("fast") : modeForStep("iteration");
  if (EXPLAIN) {
    console.log(`stage=development, step=${mode.step}`);
    console.log(`checks: ${describeMode(mode)}`);
    process.exit(0);
  }
  info(`stage=development, step=${mode.step}`);
  await runDevGates(mode);
  if (exitCode === 0) {
    ok("green. Iterate with --fast; close an activity with --activity ACT-x.");
  } else {
    fail("red. Fix the code or the gate before advancing.");
  }
  process.exit(exitCode);
}

main().catch((error) => {
  fail(error.stack ?? error.message);
  process.exit(1);
});
