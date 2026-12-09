#!/usr/bin/env node
/**
 * history.mjs — short wrapper around `harness.mjs history`.
 *
 * Copy to `.harness/scripts/history.mjs`.
 *   node .harness/scripts/history.mjs get last
 *   node .harness/scripts/history.mjs search "login"
 */

import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const target = join(dirname(fileURLToPath(import.meta.url)), "harness.mjs");
const result = spawnSync(process.execPath, [target, "history", ...process.argv.slice(2)], {
  stdio: "inherit",
});
process.exit(result.status ?? 1);
