#!/usr/bin/env node
/**
 * backlog.mjs — short wrapper around `harness.mjs backlog`.
 *
 * Copy to `.harness/scripts/backlog.mjs`.
 *   node .harness/scripts/backlog.mjs list
 *   node .harness/scripts/backlog.mjs get US-001
 */

import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const target = join(dirname(fileURLToPath(import.meta.url)), "harness.mjs");
const result = spawnSync(process.execPath, [target, "backlog", ...process.argv.slice(2)], {
  stdio: "inherit",
});
process.exit(result.status ?? 1);
