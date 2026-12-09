#!/usr/bin/env node
/**
 * build_harness.mjs — create the local tracking structure.
 *
 * STACK: generic. Copy to `.harness/scripts/build_harness.mjs`.
 *
 * Creates, only if missing:
 *   - .harness/state.json      (stage=planning; the one-way decision record)
 *   - .harness/backlog.json    (user stories; the source of truth)
 *   - .harness/history.json    (durable record, newest first)
 *   - .harness/tasks.json      (ad-hoc work, never archived)
 *   - .harness/activities.json (empty plan; derived per story)
 *   - docs/harness/backlog.md  (generated view)
 *   - docs/harness/history.md  (generated view)
 *   - docs/planning/{adr,c4,sequences}/
 *
 * It never creates planning docs, source code or tests. Those are the work.
 *
 * Run with: node .harness/scripts/build_harness.mjs [project_name] [description]
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderBacklogMd, renderHistoryMd } from "./harness-lib.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const project = process.argv[2] ?? basename(ROOT);
const description = process.argv[3] ?? "Project description";
const now = new Date().toISOString();

const STATE = {
  project,
  description,
  stage: "planning",
  startedAt: null,
  approvedBy: null,
};

const BACKLOG = {
  $schema: "./backlog.schema.json",
  project,
  description,
  stories: [],
};

const HISTORY = {
  $schema: "./history.schema.json",
  project,
  description,
  entries: [],
};

const TASKS = {
  $schema: "./tasks.schema.json",
  project,
  tasks: [],
};

const ACTIVITIES = {
  $schema: "./activities.schema.json",
  project,
  description,
  activities: [],
};

function ensure(path, content) {
  const relativePath = relative(ROOT, path);
  if (existsSync(path)) {
    console.log(`exists  ${relativePath}`);
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, "utf-8");
  console.log(`created ${relativePath}`);
}

function ensureDir(path) {
  const relativePath = relative(ROOT, path);
  if (existsSync(path)) {
    console.log(`exists  ${relativePath}/`);
    return;
  }
  mkdirSync(path, { recursive: true });
  console.log(`created ${relativePath}/`);
}

console.log(`Initializing ${project} harness structure`);
ensure(join(ROOT, ".harness", "state.json"), `${JSON.stringify(STATE, null, 2)}\n`);
ensure(join(ROOT, ".harness", "backlog.json"), `${JSON.stringify(BACKLOG, null, 2)}\n`);
ensure(join(ROOT, ".harness", "history.json"), `${JSON.stringify(HISTORY, null, 2)}\n`);
ensure(join(ROOT, ".harness", "tasks.json"), `${JSON.stringify(TASKS, null, 2)}\n`);
ensure(join(ROOT, ".harness", "activities.json"), `${JSON.stringify(ACTIVITIES, null, 2)}\n`);
ensureDir(join(ROOT, ".harness", "claims"));

// Views are generated, never hand-written. Reuse the same renderer as the CLI.
ensure(join(ROOT, "docs", "harness", "backlog.md"), renderBacklogMd(BACKLOG));
ensure(join(ROOT, "docs", "harness", "history.md"), renderHistoryMd(HISTORY));

ensureDir(join(ROOT, "docs", "planning", "adr"));
ensureDir(join(ROOT, "docs", "planning", "c4"));
ensureDir(join(ROOT, "docs", "planning", "sequences"));

console.log("");
console.log("Next:");
console.log("  1. Add the first story:");
console.log('     node .harness/scripts/backlog.mjs add --title "..." --value "..."');
console.log("  2. Write docs/planning/* (PLANNING stage).");
console.log("  3. node .harness/scripts/harness.mjs --planning");
console.log("  4. Ask the user, then: --start-dev --user-approved --by <name>");
console.log("  5. `backlog list`, `backlog status US-001 active`, then `--schedule`.");
console.log(`  (initialized ${now}; tasks.json is for ad-hoc work, not stories)`);
