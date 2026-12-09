#!/usr/bin/env node
/**
 * task.mjs — short wrapper around `harness.mjs task`.
 *
 * Copy to `.harness/scripts/task.mjs`.
 * Ad-hoc work is never archived: use a story when the work is a product
 * capability, a task when it is a chore, refactor or fix.
 *
 *   node .harness/scripts/task.mjs add "Bump the linter"
 *   node .harness/scripts/task.mjs start WK-001 --touches tooling/
 */

import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const target = join(dirname(fileURLToPath(import.meta.url)), "harness.mjs");
const result = spawnSync(process.execPath, [target, "task", ...process.argv.slice(2)], {
  stdio: "inherit",
});
process.exit(result.status ?? 1);
