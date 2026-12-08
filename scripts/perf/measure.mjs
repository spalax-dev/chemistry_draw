#!/usr/bin/env node
/**
 * US-02 performance measurement driver.
 *
 * This is a repeatable measurement tool, not a test. It launches the shipped
 * sidecar locally, times the production endpoints and records the raw samples
 * under `build/benchmarks/perf/<timestamp>/` (gitignored). It never uses the
 * network: every request goes to a loopback port allocated by the driver, and
 * it never downloads a model or an ONNX Runtime.
 *
 * ## Metric groups
 *
 * Run one group or several with `--groups`, or all of them with `all`:
 *
 * | Group       | Metric keys                                   | What is measured |
 * | ----------- | --------------------------------------------- | ---------------- |
 * | `startup`   | `startup.sidecar_health`                      | Wall time from spawning `target/release/indigo-server` until `GET /v2/health` answers 200, over `--startup-runs` fresh processes. This is sidecar readiness, not the Tauri window's first paint. |
 * | `draw`      | `indigo.*` (alias `indigo`)                   | Full HTTP round trip for convert, layout, clean, aromatize, dearomatize, calculate, check, render SVG/PNG, calculate-CIP and automap on fixed structures. `indigo.all` pools all successful operations. |
 * | `filter`    | `filter.classify`                             | Full HTTP round trip for `POST /v2/filter/classify` on Phase D pilot images (or the packaged fixture), after one warm-up. |
 * | `ocsr-cold` | `ocsr.cold.first_request`, `ocsr.cold.spawn_to_response` | The first OCSR request on a **fresh** sidecar: the request pays the model-pair load and is recorded separately from warm inference. `spawn_to_response` also includes process start and health. |
 * | `ocsr-warm` | `ocsr.warm.recognize`                         | `POST /v2/ocsr/recognize` after a separate warm-up (the cold request when both OCSR groups run), p50/p95 over `--samples` calls. Only this figure is intended to gate later. |
 * | `resources` | `resources.rss.*`, `resources.cpu.*`, `resources.workload.request_ms` | RSS in bytes and CPU seconds/percent for the sidecar child while it runs a fixed workload (classifier if available, otherwise Indigo convert), sampled from Linux `/proc` (RSS also has a `ps` fallback). CPU 100% is one full core. |
 * | `sizes`     | `sizes.install.*`, `sizes.download.*`         | On-disk installer artifacts (`build/packages`, `target/release/bundle`), the release sidecar binary, the model root and the ONNX Runtime directory. Installer sizes are compressed artifacts, not installed footprint; `download.total` is models + ONNX Runtime. |
 *
 * Every measured latency is a full HTTP round trip timed by this process: the
 * timer starts before `fetch` and stops after the response body is read. That
 * includes loopback HTTP, the sidecar's decode/preprocess, the model or Indigo
 * call and JSON encoding. It does not include the driver's file read because
 * image bodies are buffered before the timer starts.
 *
 * ## Prerequisites and graceful degradation
 *
 * - `startup`, `draw`: `target/release/indigo-server` (override `--sidecar`).
 *   Without it those groups are skipped with that prerequisite named.
 * - `filter`, `ocsr-*`: a sidecar plus a model manifest that declares the
 *   corresponding model (`models/manifest.json`, override `--models`) and a
 *   loadable ONNX Runtime (`ORT_DYLIB_PATH` or `.ort/linux-x86_64/...`,
 *   override `--ort`). A missing model or a `503` skips only those metrics;
 *   the run continues.
 * - `resources`: Linux process stats. On another platform the RSS/CPU metrics
 *   are skipped with the reason, while the workload latency can still be
 *   measured.
 * - `sizes`: whatever artifacts/models happen to exist. Missing artifacts are
 *   skipped, not reported as zero.
 * - Phase D pilot images are optional. With `--source auto` the driver looks
 *   for the toolchain checkout (`--toolchain`, `$DECIMER_TOOLCHAIN_DIR` or
 *   `../decimer-onnx-toolchain`); if the frozen pilot cannot be read it falls
 *   back to `src-tauri/sidecar/fixtures/caffeine.png` and records that source.
 *   `--source pilot` makes a missing pilot a skip; `--source fixtures` forces
 *   the fixture.
 *
 * ## Reuse of the Phase D model-parity runner
 *
 * `scripts/model-parity.mjs` remains the accuracy gate and is not duplicated
 * here. This driver reuses:
 *
 * - `scripts/lib/model-parity.mjs` (`selectSplit`, `parseLabelsJsonl`,
 *   `resolveImage`, `needsConversion`) to pick the **same frozen pilot IDs in
 *   frozen order** and the same label/image resolution as the parity run;
 * - the production endpoints `/v2/filter/classify` and
 *   `/v2/ocsr/recognize` (never `/v2/imago`), which the parity pilot calls;
 * - the nearest-rank percentile contract from
 *   `docs/benchmarks/model-parity.md` §3.4, implemented for this driver in
 *   `scripts/lib/perf-stats.mjs`.
 *
 * TIFF pilot rows are skipped rather than converted: the parity runner uses the
 * toolchain Pillow to convert them, while this driver deliberately needs no
 * Python and no network. The output records `pilot.source` and the selected
 * IDs so a run against the fixture cannot be mistaken for a pilot run. Latency
 * and resource numbers from this driver do not replace the parity report; they
 * answer US-02's "is it slower?" question.
 *
 * ## Output shape
 *
 * ```text
 * build/benchmarks/perf/<timestamp>/
 *   summary.json   metadata, flat `metrics`, per-group `details`, `skips`
 *   runs.jsonl     one JSON row per raw timed sample
 *   logs/          sidecar stdout/stderr per launched process (diagnostic)
 * ```
 *
 * `summary.json`:
 *
 * ```json
 * {
 *   "schema": 1,
 *   "kind": "perf-measure",
 *   "runId": "2026-12-07T18-00-00-000Z",
 *   "date": "2026-12-07T18:00:00.000Z",
 *   "groups": ["startup", "sizes"],
 *   "machine": { "platform": "...", "cpu": { ... }, "memoryBytes": 0,
 *                "runner": { "provider": null, "imageOs": null,
 *                            "imageVersion": null } },
 *   "repo": { "commit": "...", "dirty": false },
 *   "sidecar": { "binary": "...", "exists": true, "sha256": "...", "bytes": 0 },
 *   "models": { "root": "...", "manifest": true },
 *   "ort": { "path": "...", "exists": true },
 *   "pilot": { "classifier": { "source": "pilot", "ids": ["..."] }, "ocsr": { ... } },
 *   "metrics": {
 *     "startup.sidecar_health": {
 *       "status": "measured", "unit": "ms", "n": 3,
 *       "p50": 1234.5, "p95": 1300.0, "min": 1200, "max": 1300,
 *       "mean": 1245.0, "source": "spawn -> /v2/health 200"
 *     },
 *     "ocsr.cold.first_request": { "status": "skipped", "unit": "ms",
 *       "reason": "sidecar is missing: target/release/indigo-server" }
 *   },
 *   "details": { "startup": { ... }, "draw": { ... }, "filter": { ... },
 *                "ocsr": { ... }, "resources": { ... }, "sizes": { ... } },
 *   "skips": [{ "group": "filter", "metrics": ["filter.classify"],
 *               "reason": "..." }],
 *   "notes": ["..."]
 * }
 * ```
 *
 * A point-in-time metric (sizes, RSS) uses `value` instead of `p50`/`p95`; a
 * timed metric uses nearest-rank `p50`/`p95`. `scripts/lib/perf-stats.mjs`
 * consumes this flat map directly, so ACT-04's `--check` can compare an actual
 * `summary.json.metrics` against `perf/baseline.json` without reshaping either
 * side. Only the metrics named in the threshold file are gated; cold OCSR can
 * be recorded without being gated while `ocsr.warm.recognize` gates.
 *
 * Usage:
 *   node scripts/perf/measure.mjs [options]
 *   node scripts/perf/measure.mjs --help
 */

import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

import {
  needsConversion,
  parseLabelsJsonl,
  resolveImage,
  selectSplit,
} from "../lib/model-parity.mjs";
import { summarizeRun } from "../lib/perf-stats.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const BENCHMARK_ROOT = path.join(REPO_ROOT, "build", "benchmarks");
const PERF_ROOT = path.join(BENCHMARK_ROOT, "perf");
const DEFAULT_SIDECAR = path.join("target", "release", "indigo-server");
const FIXTURE_IMAGE = path.join(REPO_ROOT, "src-tauri", "sidecar", "fixtures", "caffeine.png");

const ALL_GROUPS = ["startup", "draw", "filter", "ocsr-cold", "ocsr-warm", "resources", "sizes"];

const GROUP_METRICS = {
  startup: ["startup.sidecar_health"],
  draw: [
    "indigo.convert",
    "indigo.layout",
    "indigo.clean",
    "indigo.aromatize",
    "indigo.dearomatize",
    "indigo.calculate",
    "indigo.check",
    "indigo.render_svg",
    "indigo.render_png",
    "indigo.calculate_cip",
    "indigo.automap",
    "indigo.all",
  ],
  filter: ["filter.classify"],
  "ocsr-cold": ["ocsr.cold.first_request", "ocsr.cold.spawn_to_response"],
  "ocsr-warm": ["ocsr.warm.recognize"],
  resources: [
    "resources.rss.idle",
    "resources.rss.after_model_load",
    "resources.rss.peak",
    "resources.cpu.seconds",
    "resources.cpu.percent",
    "resources.workload.request_ms",
  ],
  sizes: [
    "sizes.install.packages",
    "sizes.install.sidecar",
    "sizes.download.models",
    "sizes.download.onnxruntime",
    "sizes.download.total",
  ],
};

const METRIC_GROUP = Object.fromEntries(
  Object.entries(GROUP_METRICS).flatMap(([group, keys]) => keys.map((key) => [key, group])),
);

const METRIC_UNITS = {
  "startup.sidecar_health": "ms",
  "indigo.convert": "ms",
  "indigo.layout": "ms",
  "indigo.clean": "ms",
  "indigo.aromatize": "ms",
  "indigo.dearomatize": "ms",
  "indigo.calculate": "ms",
  "indigo.check": "ms",
  "indigo.render_svg": "ms",
  "indigo.render_png": "ms",
  "indigo.calculate_cip": "ms",
  "indigo.automap": "ms",
  "indigo.all": "ms",
  "filter.classify": "ms",
  "ocsr.cold.first_request": "ms",
  "ocsr.cold.spawn_to_response": "ms",
  "ocsr.warm.recognize": "ms",
  "resources.rss.idle": "bytes",
  "resources.rss.after_model_load": "bytes",
  "resources.rss.peak": "bytes",
  "resources.cpu.seconds": "seconds",
  "resources.cpu.percent": "percent",
  "resources.workload.request_ms": "ms",
  "sizes.install.packages": "bytes",
  "sizes.install.sidecar": "bytes",
  "sizes.download.models": "bytes",
  "sizes.download.onnxruntime": "bytes",
  "sizes.download.total": "bytes",
};

const ASPIRIN = "CC(=O)Oc1ccccc1C(=O)O";
const ALANINE = "C[C@H](N)C(=O)O";
const ESTER_REACTION = "CCO.CC(=O)O>>CC(=O)OCC";

const INDIGO_OPERATIONS = [
  {
    name: "convert",
    metric: "indigo.convert",
    route: "/v2/indigo/convert",
    body: { struct: ASPIRIN, output_format: "chemical/x-mdl-molfile" },
  },
  {
    name: "layout",
    metric: "indigo.layout",
    route: "/v2/indigo/layout",
    body: { struct: ASPIRIN, output_format: "chemical/x-mdl-molfile" },
  },
  {
    name: "clean",
    metric: "indigo.clean",
    route: "/v2/indigo/clean",
    body: { struct: ASPIRIN, output_format: "chemical/x-mdl-molfile" },
  },
  {
    name: "aromatize",
    metric: "indigo.aromatize",
    route: "/v2/indigo/aromatize",
    body: { struct: ASPIRIN, output_format: "chemical/x-mdl-molfile" },
  },
  {
    name: "dearomatize",
    metric: "indigo.dearomatize",
    route: "/v2/indigo/dearomatize",
    body: { struct: ASPIRIN, output_format: "chemical/x-mdl-molfile" },
  },
  {
    name: "calculate",
    metric: "indigo.calculate",
    route: "/v2/indigo/calculate",
    body: {
      struct: ASPIRIN,
      properties: ["molecular-weight", "gross", "monoisotopic-mass"],
    },
  },
  {
    name: "check",
    metric: "indigo.check",
    route: "/v2/indigo/check",
    body: { struct: ASPIRIN, types: ["valence", "stereo"] },
  },
  {
    name: "render_svg",
    metric: "indigo.render_svg",
    route: "/v2/indigo/render",
    body: {
      struct: ASPIRIN,
      output_format: "image/svg+xml",
      options: { "render-output-format": "svg" },
    },
  },
  {
    name: "render_png",
    metric: "indigo.render_png",
    route: "/v2/indigo/render",
    body: {
      struct: ASPIRIN,
      output_format: "image/png",
      options: { "render-output-format": "png" },
    },
  },
  {
    name: "calculate_cip",
    metric: "indigo.calculate_cip",
    route: "/v2/indigo/calculate_cip",
    body: { struct: ALANINE, output_format: "chemical/x-mdl-molfile" },
  },
  {
    name: "automap",
    metric: "indigo.automap",
    route: "/v2/indigo/automap",
    body: { struct: ESTER_REACTION, output_format: "chemical/x-mdl-rxnfile" },
  },
];

// --- CLI -------------------------------------------------------------------

const OPTION_KEYS = new Set([
  "groups",
  "samples",
  "startup-runs",
  "warmup",
  "out",
  "sidecar",
  "models",
  "ort",
  "toolchain",
  "source",
  "timeout",
]);

function parseOptions(argv) {
  const options = {};

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (!arg.startsWith("--")) {
      throw new Error(`unexpected argument ${JSON.stringify(arg)}`);
    }

    const equals = arg.indexOf("=");
    let key;
    let value;
    if (equals === -1) {
      key = arg.slice(2);
      value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`--${key} needs a value`);
      }
      index += 1;
    } else {
      key = arg.slice(2, equals);
      value = arg.slice(equals + 1);
    }

    if (!OPTION_KEYS.has(key)) {
      throw new Error(`unknown option --${key}`);
    }
    options[key] = value;
  }

  return options;
}

function printHelp() {
  console.log(`Usage: node scripts/perf/measure.mjs [options]

Groups (--groups accepts a comma list; default: all):
  startup       Sidecar spawn -> GET /v2/health 200
  draw          Indigo HTTP operations (alias: indigo)
  filter        Image classifier endpoint
  ocsr-cold     First OCSR request on a fresh sidecar (model-pair load)
  ocsr-warm     Warm OCSR requests after a warm-up (alias: ocsr for both)
  resources     Sidecar RSS/CPU during a fixed workload
  sizes         Installer, sidecar, model and ONNX Runtime bytes

Options:
  --groups <list>        Comma list of groups, "all", "indigo" or "ocsr"
                         (default: all)
  --samples <n>          Timed samples per metric (default: 10)
  --startup-runs <n>     Fresh sidecar starts for the startup group (default: 3)
  --warmup <n>           Warm-up requests per Indigo operation (default: 1;
                         filter and OCSR always use one separate warm-up)
  --out <dir>            Run directory under build/benchmarks/perf/ (default:
                         build/benchmarks/perf/<timestamp>)
  --sidecar <file>       Sidecar binary (default: target/release/indigo-server)
  --models <dir>         Model root (default: $CHEMISTRY_MODELS_DIR or models)
  --ort <file>           ONNX Runtime (default: $ORT_DYLIB_PATH or
                         .ort/linux-x86_64/libonnxruntime.so)
  --toolchain <dir>      Phase D toolchain checkout (default:
                         $DECIMER_TOOLCHAIN_DIR or ../decimer-onnx-toolchain)
  --source <mode>        auto | pilot | fixtures (default: auto)
  --timeout <ms>         Per-request timeout (default: 300000)
  --help                 Show this help

Raw runs stay under build/benchmarks/perf/<timestamp>/ (gitignored). The
driver uses loopback only and never downloads models or ONNX Runtime.
Check a run against perf/baseline.json with:
  node scripts/perf/check.mjs --run build/benchmarks/perf/<timestamp>/summary.json`);
}

function expandGroups(value) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error("--groups needs at least one group");
  }

  const requested = new Set();
  for (const raw of value.split(",")) {
    const token = raw.trim().toLowerCase();
    if (token === "") continue;
    if (token === "all") {
      for (const group of ALL_GROUPS) requested.add(group);
    } else if (token === "indigo" || token === "draw/indigo") {
      requested.add("draw");
    } else if (token === "ocsr") {
      requested.add("ocsr-cold");
      requested.add("ocsr-warm");
    } else if (ALL_GROUPS.includes(token)) {
      requested.add(token);
    } else {
      throw new Error(
        `unknown group ${JSON.stringify(raw)}; expected one of ${ALL_GROUPS.join(", ")}, indigo, ocsr or all`,
      );
    }
  }

  if (requested.size === 0) throw new Error("--groups needs at least one group");
  return ALL_GROUPS.filter((group) => requested.has(group));
}

function positiveInteger(value, label) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) {
    throw new Error(`${label} must be a positive integer, got ${value}`);
  }
  return number;
}

function resolveConfig(options) {
  const groups = expandGroups(options.groups ?? "all");
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const defaultOut = path.join(PERF_ROOT, timestamp);
  const out = path.resolve(REPO_ROOT, options.out ?? path.relative(REPO_ROOT, defaultOut));
  if (!out.startsWith(`${PERF_ROOT}${path.sep}`)) {
    throw new Error(`--out must stay under build/benchmarks/perf/ (gitignored), got ${out}`);
  }

  const source = options.source ?? "auto";
  if (!["auto", "pilot", "fixtures"].includes(source)) {
    throw new Error(`--source must be auto, pilot or fixtures, got ${JSON.stringify(source)}`);
  }

  const sidecar = path.resolve(REPO_ROOT, options.sidecar ?? DEFAULT_SIDECAR);
  const models = path.resolve(
    REPO_ROOT,
    options.models ?? process.env.CHEMISTRY_MODELS_DIR ?? "models",
  );
  const ort = path.resolve(
    REPO_ROOT,
    options.ort ??
      process.env.ORT_DYLIB_PATH ??
      path.join(".ort", "linux-x86_64", "libonnxruntime.so"),
  );
  const toolchain = path.resolve(
    REPO_ROOT,
    options.toolchain ?? process.env.DECIMER_TOOLCHAIN_DIR ?? "../decimer-onnx-toolchain",
  );

  return {
    repoRoot: REPO_ROOT,
    groups,
    samples: positiveInteger(options.samples ?? 10, "--samples"),
    startupRuns: positiveInteger(options["startup-runs"] ?? 3, "--startup-runs"),
    warmup: positiveInteger(options.warmup ?? 1, "--warmup"),
    out,
    runId: path.basename(out),
    sidecar,
    models,
    ort,
    toolchain,
    source,
    timeout: positiveInteger(options.timeout ?? 300_000, "--timeout"),
    argv: process.argv.slice(2),
  };
}

// --- Small utilities -------------------------------------------------------

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

function sha256File(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function truncate(text, length = 300) {
  const value = typeof text === "string" ? text : String(text);
  return value.length <= length ? value : `${value.slice(0, length)}...`;
}

function round(value, digits = 3) {
  if (value === null || value === undefined) return null;
  return Number(value.toFixed(digits));
}

function fileBytes(file) {
  try {
    return statSync(file).size;
  } catch {
    return null;
  }
}

function walkFiles(root) {
  const files = [];
  if (!existsSync(root)) return files;

  const stack = [root];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        files.push(full);
      }
      // Symlinks are skipped: the ONNX Runtime directory contains symlinks to
      // the same library, and following them would double-count its bytes.
    }
  }

  return files.sort();
}

function sumBytes(files) {
  let total = 0;
  for (const file of files) {
    const bytes = fileBytes(file);
    if (bytes === null) continue;
    total += bytes;
  }
  return total;
}

function cpuDescription() {
  try {
    const text = execFileSync("lscpu", { encoding: "utf8" });
    return {
      model: /^Model name:\s+(.+)$/m.exec(text)?.[1]?.trim() ?? os.cpus()[0]?.model ?? "unknown",
      sockets: /^Socket\(s\):\s+(.+)$/m.exec(text)?.[1]?.trim() ?? null,
      coresPerSocket: /^Core\(s\) per socket:\s+(.+)$/m.exec(text)?.[1]?.trim() ?? null,
      logicalCpus: os.cpus().length,
    };
  } catch {
    return { model: os.cpus()[0]?.model ?? "unknown", logicalCpus: os.cpus().length };
  }
}

/**
 * Identify the machine class the run happened on.
 *
 * The baseline is pinned to the GitHub-hosted `ubuntu-24.04` runner class
 * (ADR 0013). GitHub exposes `ImageOS`/`ImageVersion` to the job, so recording
 * them lets `scripts/perf/check.mjs` reject a cross-class comparison instead of
 * comparing a laptop with the runner. On a developer machine every field is
 * null except the provider.
 */
function runnerIdentity() {
  const provider = process.env.GITHUB_ACTIONS === "true" ? "github-actions" : null;
  return {
    provider,
    imageOs: process.env.ImageOS ?? null,
    imageVersion: process.env.ImageVersion ?? null,
    name: process.env.RUNNER_NAME ?? null,
    os: process.env.RUNNER_OS ?? null,
    arch: process.env.RUNNER_ARCH ?? null,
  };
}

function repoIdentity() {
  try {
    const commit = execFileSync("git", ["-C", REPO_ROOT, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
    const dirty = execFileSync("git", ["-C", REPO_ROOT, "status", "--porcelain"], {
      encoding: "utf8",
    }).trim();
    return { commit, dirty: dirty !== "" };
  } catch {
    return { commit: null, dirty: null };
  }
}

// --- Metric helpers --------------------------------------------------------

class SkipError extends Error {
  constructor(prerequisite, message) {
    super(message);
    this.name = "SkipError";
    this.prerequisite = prerequisite;
  }
}

class HttpError extends Error {
  constructor(status, route, body) {
    super(`${route} returned HTTP ${status}: ${truncate(body)}`);
    this.name = "HttpError";
    this.status = status;
    this.route = route;
    this.body = body;
  }
}

function timedMetric(samples, unit, source, note) {
  const summary = summarizeRun(samples);
  return {
    status: "measured",
    unit,
    n: summary.n,
    p50: round(summary.p50),
    p95: round(summary.p95),
    min: round(summary.min),
    max: round(summary.max),
    mean: round(summary.mean),
    source,
    ...(note === undefined ? {} : { note }),
  };
}

function pointMetric(value, unit, source, note) {
  return {
    status: "measured",
    unit,
    n: 1,
    value,
    source,
    ...(note === undefined ? {} : { note }),
  };
}

function skippedMetric(unit, reason, prerequisite) {
  return {
    status: "skipped",
    unit,
    reason,
    ...(prerequisite === undefined ? {} : { prerequisite }),
  };
}

function record(rows, group, metric, iteration, latencyMs, extra = {}) {
  rows.push({
    group,
    metric,
    iteration,
    ms: round(latencyMs),
    ...extra,
  });
}

// --- Sidecar lifecycle -----------------------------------------------------

async function freeLoopbackPort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  return address.port;
}

async function terminateChild(child) {
  if (child.pid === undefined) return;
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([
    once(child, "close").catch(() => {}),
    delay(5_000).then(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }),
  ]);
}

function sidecarEnv(config, port) {
  const env = {
    ...process.env,
    INDIGO_PORT: String(port),
    CHEMISTRY_MODELS_DIR: config.models,
    ORT_DYLIB_PATH: config.ort,
  };
  const libDir = path.join(REPO_ROOT, "src-tauri", "lib", "linux-x86_64");
  env.LD_LIBRARY_PATH = env.LD_LIBRARY_PATH ? `${libDir}:${env.LD_LIBRARY_PATH}` : libDir;
  return env;
}

let logCounter = 0;

async function launchSidecar(config, label) {
  if (!existsSync(config.sidecar)) {
    throw new SkipError(
      `sidecar binary ${path.relative(REPO_ROOT, config.sidecar)}`,
      `sidecar is missing: ${config.sidecar}`,
    );
  }

  const requestedPort = await freeLoopbackPort();
  const logPath = path.join(
    config.out,
    "logs",
    `${label}-${String((logCounter += 1)).padStart(2, "0")}.log`,
  );
  mkdirSync(path.dirname(logPath), { recursive: true });
  const log = createWriteStream(logPath, { flags: "a" });
  log.on("error", () => {
    // Diagnostic only; a late write must not mask the startup error.
  });

  const startedAt = performance.now();
  const child = spawn(config.sidecar, [], {
    cwd: REPO_ROOT,
    env: sidecarEnv(config, requestedPort),
    stdio: ["ignore", "pipe", "pipe"],
  });

  let settled = false;
  let stdout = "";
  let port;
  try {
    port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error(`sidecar did not report INDIGO_PORT within 30 s (log: ${logPath})`));
      }, 30_000);

      child.stdout.on("data", (chunk) => {
        stdout += chunk.toString();
        log.write(chunk);
        const match = /^INDIGO_PORT=(\d+)$/m.exec(stdout);
        if (match && !settled) {
          settled = true;
          clearTimeout(timer);
          const reported = Number(match[1]);
          if (reported === 0) {
            reject(new Error("sidecar reported port 0 and cannot be reached"));
            return;
          }
          resolve(reported);
        }
      });
      child.stderr.on("data", (chunk) => log.write(chunk));
      child.once("error", (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`sidecar failed to start: ${error.message} (log: ${logPath})`));
      });
      child.once("exit", (code, signal) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(
          new Error(
            `sidecar exited before reporting a port (code ${code}, signal ${signal}; log: ${logPath})`,
          ),
        );
      });
    });

    const portMs = performance.now() - startedAt;
    const health = await waitForHealth(`http://127.0.0.1:${port}`);
    const healthMs = performance.now() - startedAt;
    return { child, log, logPath, port, startedAt, portMs, healthMs, health };
  } catch (error) {
    await terminateChild(child);
    await new Promise((resolve) => log.end(resolve));
    throw error;
  }
}

async function stopSidecar(session) {
  if (session === null) return;
  await terminateChild(session.child);
  await new Promise((resolve) => session.log.end(resolve));
}

async function withSidecar(config, label, fn) {
  const session = await launchSidecar(config, label);
  try {
    return await fn(session);
  } finally {
    await stopSidecar(session);
  }
}

async function waitForHealth(baseUrl) {
  const deadline = Date.now() + 30_000;
  let lastError = null;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/v2/health`, {
        signal: AbortSignal.timeout(5_000),
      });
      if (response.ok) return await response.json();
      lastError = new Error(`health returned HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await delay(200);
  }

  throw new Error(`sidecar health never became ready: ${lastError?.message ?? "timeout"}`);
}

function hasModel(health, prefix) {
  return (
    Array.isArray(health?.models) &&
    health.models.some((id) => typeof id === "string" && id.startsWith(prefix))
  );
}

// --- Process statistics (RSS/CPU) -----------------------------------------

let clockTicks = null;

function getClockTicks() {
  if (clockTicks !== null) return clockTicks;
  try {
    clockTicks = Number(execFileSync("getconf", ["CLK_TCK"], { encoding: "utf8" }).trim()) || 100;
  } catch {
    clockTicks = 100;
  }
  return clockTicks;
}

function readProcessStats(pid) {
  let rssBytes = null;
  let cpuSeconds = null;

  try {
    const status = readFileSync(`/proc/${pid}/status`, "utf8");
    const match = /^VmRSS:\s+(\d+)\s+kB$/m.exec(status);
    if (match) rssBytes = Number(match[1]) * 1024;
  } catch {
    try {
      const text = execFileSync("ps", ["-o", "rss=", "-p", String(pid)], {
        encoding: "utf8",
      }).trim();
      if (text !== "") rssBytes = Number(text) * 1024;
    } catch {
      // Process stats are optional; the group records the skip.
    }
  }

  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const close = stat.lastIndexOf(")");
    if (close !== -1) {
      const fields = stat
        .slice(close + 2)
        .trim()
        .split(/\s+/);
      const utime = Number(fields[11]);
      const stime = Number(fields[12]);
      if (Number.isFinite(utime) && Number.isFinite(stime)) {
        cpuSeconds = (utime + stime) / getClockTicks();
      }
    }
  } catch {
    // CPU is Linux-only; macOS keeps RSS via ps and skips CPU.
  }

  return { rssBytes, cpuSeconds };
}

// --- HTTP ------------------------------------------------------------------

function mediaType(file) {
  switch (path.extname(file).toLowerCase()) {
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    default:
      throw new Error(`unsupported benchmark image: ${file}`);
  }
}

const imageCache = new Map();

function imageBody(file) {
  if (!imageCache.has(file)) imageCache.set(file, readFileSync(file));
  return imageCache.get(file);
}

async function timedFetch(url, init, timeout) {
  const started = performance.now();
  let response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw new Error(`request to ${url} timed out after ${timeout} ms`, { cause: error });
    }
    throw new Error(`request to ${url} failed: ${error.message}`, { cause: error });
  }
  const text = await response.text();
  return { status: response.status, text, latencyMs: performance.now() - started };
}

async function postJsonRaw(baseUrl, route, payload, config) {
  const response = await timedFetch(
    `${baseUrl}${route}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
    config.timeout,
  );
  if (response.status !== 200) throw new HttpError(response.status, route, response.text);
  return response;
}

async function postImage(baseUrl, route, file, config) {
  return timedFetch(
    `${baseUrl}${route}`,
    {
      method: "POST",
      headers: { "Content-Type": mediaType(file) },
      body: imageBody(file),
    },
    config.timeout,
  );
}

// --- Phase D pilot inputs --------------------------------------------------

function stripNamespace(id) {
  const separator = id.indexOf("::");
  return separator === -1 ? id : id.slice(separator + 2);
}

function fixtureImageSet(kind, note) {
  if (!existsSync(FIXTURE_IMAGE)) {
    throw new SkipError(
      "src-tauri/sidecar/fixtures/caffeine.png",
      `fixture image is missing: ${FIXTURE_IMAGE}`,
    );
  }
  return {
    source: "fixtures",
    images: [{ id: "fixture::caffeine", file: FIXTURE_IMAGE }],
    requested: 1,
    skippedConversion: 0,
    ...(note === undefined ? {} : { fallbackReason: note }),
    kind,
  };
}

/**
 * Resolve benchmark images the same way the Phase D pilot does.
 *
 * The frozen split order is authoritative; TIFF rows are skipped because the
 * parity runner converts them with the toolchain Pillow and this driver must
 * not depend on Python. On `auto`, any missing pilot input falls back to the
 * packaged caffeine fixture and records why.
 */
function resolvePilotImages(config, kind, count) {
  if (config.source === "fixtures") {
    return fixtureImageSet(kind, "forced by --source fixtures");
  }

  try {
    const data = path.join(config.toolchain, "data");
    const spec =
      kind === "classifier"
        ? {
            frozen: path.join(data, "manifests", "frozen", "classifier.frozen.json"),
            labels: path.join(data, "benchmark", "classifier-curated", "labels.jsonl"),
            root: path.join(data, "benchmark", "classifier-curated"),
          }
        : {
            frozen: path.join(data, "manifests", "frozen", "handdrawn.frozen.json"),
            labels: path.join(data, "benchmark", "handdrawn-hdm", "labels.jsonl"),
            root: path.join(data, "benchmark", "handdrawn-hdm"),
          };

    if (!existsSync(spec.frozen)) throw new Error(`frozen manifest is missing: ${spec.frozen}`);
    if (!existsSync(spec.labels)) throw new Error(`labels file is missing: ${spec.labels}`);

    const frozen = readJson(spec.frozen);
    const labels = parseLabelsJsonl(readFileSync(spec.labels, "utf8"));
    const ids = selectSplit(frozen, "pilot");
    const images = [];
    let skippedConversion = 0;

    for (const id of ids) {
      if (images.length >= count) break;
      const label = labels.get(id) ?? labels.get(stripNamespace(id));
      if (!label) continue;
      const file = resolveImage(spec.root, label);
      if (!existsSync(file)) continue;
      if (needsConversion(file)) {
        skippedConversion += 1;
        continue;
      }
      images.push({ id, file });
    }

    if (images.length === 0) {
      throw new Error(`no app-decodable pilot image found for ${kind}`);
    }

    return {
      source: "pilot",
      kind,
      toolchain: config.toolchain,
      frozenManifest: spec.frozen,
      labels: spec.labels,
      root: spec.root,
      requested: count,
      images,
      skippedConversion,
      totalPilotIds: ids.length,
    };
  } catch (error) {
    if (config.source === "pilot") {
      throw new SkipError("Phase D pilot dataset", `pilot inputs unavailable: ${error.message}`);
    }
    return fixtureImageSet(kind, `pilot unavailable (${error.message})`);
  }
}

function pilotSummary(imageSet) {
  return {
    source: imageSet.source,
    kind: imageSet.kind,
    images: imageSet.images.map((image) => image.id),
    ...(imageSet.toolchain === undefined ? {} : { toolchain: imageSet.toolchain }),
    ...(imageSet.frozenManifest === undefined
      ? {}
      : { frozenManifest: imageSet.frozenManifest, labels: imageSet.labels }),
    ...(imageSet.skippedConversion === undefined
      ? {}
      : { skippedConversion: imageSet.skippedConversion }),
    ...(imageSet.fallbackReason === undefined ? {} : { fallbackReason: imageSet.fallbackReason }),
  };
}

// --- Groups ----------------------------------------------------------------

async function measureStartup(config) {
  const samples = [];
  const runs = [];

  for (let index = 0; index < config.startupRuns; index += 1) {
    let session = null;
    try {
      session = await launchSidecar(config, `startup-${index + 1}`);
      samples.push(session.healthMs);
      runs.push({
        iteration: index + 1,
        healthMs: round(session.healthMs),
        portMs: round(session.portMs),
        port: session.port,
        log: path.relative(REPO_ROOT, session.logPath),
      });
    } catch (error) {
      runs.push({ iteration: index + 1, status: "failed", reason: error.message });
      if (samples.length === 0 && index === config.startupRuns - 1) throw error;
    } finally {
      await stopSidecar(session);
    }
  }

  if (samples.length === 0) {
    throw new SkipError("sidecar binary", "no sidecar start succeeded");
  }

  const rows = [];
  for (const [index, value] of samples.entries()) {
    record(rows, "startup", "startup.sidecar_health", index + 1, value);
  }

  return {
    metrics: {
      "startup.sidecar_health": timedMetric(
        samples,
        "ms",
        "spawn -> GET /v2/health 200",
        "Sidecar readiness only; the Tauri window's first paint is not measured.",
      ),
    },
    rows,
    details: { runs, successes: samples.length, attempts: config.startupRuns },
  };
}

async function measureIndigo(config) {
  const metrics = {};
  const rows = [];
  const operations = {};
  const allSamples = [];

  try {
    await withSidecar(config, "draw", async (session) => {
      const baseUrl = `http://127.0.0.1:${session.port}`;

      for (const operation of INDIGO_OPERATIONS) {
        const samples = [];
        try {
          for (let index = 0; index < config.warmup; index += 1) {
            const warmup = await postJsonRaw(baseUrl, operation.route, operation.body, config);
            if (warmup.text.length === 0) {
              throw new Error(`${operation.route} returned an empty body`);
            }
          }

          for (let index = 0; index < config.samples; index += 1) {
            const response = await postJsonRaw(baseUrl, operation.route, operation.body, config);
            if (response.text.length === 0) {
              throw new Error(`${operation.route} returned an empty body`);
            }
            samples.push(response.latencyMs);
            record(rows, "draw", operation.metric, index + 1, response.latencyMs, {
              operation: operation.name,
            });
          }

          metrics[operation.metric] = timedMetric(
            samples,
            "ms",
            `POST ${operation.route}`,
            `Fixed input (${operation.name}); full HTTP round trip.`,
          );
          operations[operation.name] = {
            status: "measured",
            route: operation.route,
            n: samples.length,
          };
          allSamples.push(...samples);
        } catch (error) {
          metrics[operation.metric] = skippedMetric(
            "ms",
            `${operation.route} failed: ${error.message}`,
            "sidecar Indigo operation",
          );
          operations[operation.name] = {
            status: "skipped",
            route: operation.route,
            reason: error.message,
          };
        }
      }
    });
  } catch (error) {
    for (const operation of INDIGO_OPERATIONS) {
      if (metrics[operation.metric] !== undefined) continue;
      metrics[operation.metric] = skippedMetric(
        "ms",
        `sidecar unavailable: ${error.message}`,
        error instanceof SkipError ? error.prerequisite : "sidecar binary",
      );
    }
    if (allSamples.length > 0) {
      metrics["indigo.all"] = timedMetric(
        allSamples,
        "ms",
        "pooled successful Indigo operations before the sidecar stopped",
      );
    } else if (metrics["indigo.all"] === undefined) {
      metrics["indigo.all"] = skippedMetric(
        "ms",
        `sidecar unavailable: ${error.message}`,
        error instanceof SkipError ? error.prerequisite : "sidecar binary",
      );
    }
    return {
      metrics,
      rows,
      details: {
        status: "partial",
        reason: error.message,
        prerequisite: error instanceof SkipError ? error.prerequisite : undefined,
        operations,
      },
    };
  }

  if (allSamples.length > 0) {
    metrics["indigo.all"] = timedMetric(
      allSamples,
      "ms",
      "pooled successful Indigo operations",
      "Coarse aggregate across different operations; use the per-operation keys for diagnosis.",
    );
  } else {
    metrics["indigo.all"] = skippedMetric(
      "ms",
      "no Indigo operation completed",
      "sidecar Indigo operation",
    );
  }

  return { metrics, rows, details: { operations } };
}

async function measureFilter(config, context) {
  const imageSet = resolvePilotImages(config, "classifier", Math.max(1, config.samples));
  context.pilot.classifier = pilotSummary(imageSet);

  return withSidecar(config, "filter", async (session) => {
    const baseUrl = `http://127.0.0.1:${session.port}`;
    const metric = "filter.classify";
    if (!hasModel(session.health, "image-classifier")) {
      return {
        metrics: {
          [metric]: skippedMetric(
            "ms",
            "GET /v2/health does not list the image-classifier model",
            "models/manifest.json declaring image-classifier",
          ),
        },
        rows: [],
        details: { status: "skipped", source: imageSet.source, images: imageSet.images },
      };
    }

    let warmup;
    try {
      warmup = await postImage(baseUrl, "/v2/filter/classify", imageSet.images[0].file, config);
    } catch (error) {
      return {
        metrics: {
          [metric]: skippedMetric("ms", `filter warm-up failed: ${error.message}`, "filter model"),
        },
        rows: [],
        details: { status: "skipped", reason: error.message, source: imageSet.source },
      };
    }
    if (warmup.status === 503) {
      return {
        metrics: {
          [metric]: skippedMetric(
            "ms",
            `filter endpoint is unavailable (HTTP 503): ${truncate(warmup.text)}`,
            "loadable ONNX Runtime and image-classifier model",
          ),
        },
        rows: [],
        details: { status: "skipped", source: imageSet.source },
      };
    }
    if (warmup.status !== 200) {
      throw new Error(`filter warm-up returned HTTP ${warmup.status}: ${truncate(warmup.text)}`);
    }

    const rows = [];
    const samples = [];
    const categories = {};
    let failure = null;

    for (let index = 0; index < config.samples; index += 1) {
      const image = imageSet.images[index % imageSet.images.length];
      try {
        const response = await postImage(baseUrl, "/v2/filter/classify", image.file, config);
        if (response.status === 503) {
          throw new Error(`HTTP 503: ${truncate(response.text)}`);
        }
        if (response.status !== 200) {
          throw new Error(`HTTP ${response.status}: ${truncate(response.text)}`);
        }
        let json;
        try {
          json = JSON.parse(response.text);
        } catch {
          throw new Error(`non-JSON response: ${truncate(response.text)}`);
        }
        if (typeof json.category !== "string" || typeof json.score !== "number") {
          throw new Error(`malformed classifier response: ${truncate(response.text)}`);
        }
        categories[json.category] = (categories[json.category] ?? 0) + 1;
        samples.push(response.latencyMs);
        record(rows, "filter", metric, index + 1, response.latencyMs, {
          image: image.id,
          status: response.status,
          category: json.category,
        });
      } catch (error) {
        failure = error;
        break;
      }
    }

    if (samples.length === 0) {
      throw failure ?? new Error("filter produced no samples");
    }

    return {
      metrics: {
        [metric]: timedMetric(
          samples,
          "ms",
          "POST /v2/filter/classify",
          `Images: ${imageSet.source}; one warm-up at ${round(warmup.latencyMs)} ms.${
            failure === null ? "" : ` Partial run stopped early: ${failure.message}`
          }`,
        ),
      },
      rows,
      details: {
        status: "measured",
        source: imageSet.source,
        images: imageSet.images.map((image) => image.id),
        warmupMs: round(warmup.latencyMs),
        categories,
        skippedConversion: imageSet.skippedConversion,
        fallbackReason: imageSet.fallbackReason,
        ...(failure === null ? {} : { partialError: failure.message }),
      },
    };
  });
}

async function measureOcsr(config, context, wantCold, wantWarm) {
  const metrics = {};
  const rows = [];
  const details = { status: "measured" };
  const imageSet = resolvePilotImages(config, "ocsr", Math.max(1, config.samples));
  context.pilot.ocsr = pilotSummary(imageSet);

  const coldMetrics = GROUP_METRICS["ocsr-cold"];
  const warmMetric = "ocsr.warm.recognize";

  let session = null;
  try {
    session = await launchSidecar(config, "ocsr");
    const baseUrl = `http://127.0.0.1:${session.port}`;

    if (!hasModel(session.health, "ocsr-handdrawn")) {
      const reason = "GET /v2/health does not list the ocsr-handdrawn model";
      const prerequisite = "models/manifest.json declaring ocsr-handdrawn";
      for (const key of coldMetrics) {
        if (wantCold) metrics[key] = skippedMetric("ms", reason, prerequisite);
      }
      if (wantWarm) metrics[warmMetric] = skippedMetric("ms", reason, prerequisite);
      details.status = "skipped";
      details.reason = reason;
      return { metrics, rows, details };
    }

    let first = null;
    if (wantCold || wantWarm) {
      try {
        first = await postImage(baseUrl, "/v2/ocsr/recognize", imageSet.images[0].file, config);
      } catch (error) {
        const reason = `OCSR request failed: ${error.message}`;
        const prerequisite = "loadable ONNX Runtime and ocsr-handdrawn model";
        if (wantCold) {
          for (const key of coldMetrics) metrics[key] = skippedMetric("ms", reason, prerequisite);
        }
        if (wantWarm) metrics[warmMetric] = skippedMetric("ms", reason, prerequisite);
        details.status = "skipped";
        details.reason = reason;
        return { metrics, rows, details };
      }

      if (first.status === 503) {
        const reason = `OCSR endpoint is unavailable (HTTP 503): ${truncate(first.text)}`;
        const prerequisite = "loadable ONNX Runtime and ocsr-handdrawn model";
        if (wantCold) {
          for (const key of coldMetrics) metrics[key] = skippedMetric("ms", reason, prerequisite);
        }
        if (wantWarm) metrics[warmMetric] = skippedMetric("ms", reason, prerequisite);
        details.status = "skipped";
        details.reason = reason;
        return { metrics, rows, details };
      }
      if (first.status !== 200 && first.status !== 422) {
        throw new Error(`OCSR warm-up returned HTTP ${first.status}: ${truncate(first.text)}`);
      }
    }

    if (wantCold && first !== null) {
      const spawnToResponse = performance.now() - session.startedAt;
      metrics["ocsr.cold.first_request"] = timedMetric(
        [first.latencyMs],
        "ms",
        "first POST /v2/ocsr/recognize on a fresh sidecar",
        "Single cold event: the request pays the OCSR model-pair load. Not a p50/p95 distribution (n=1).",
      );
      metrics["ocsr.cold.spawn_to_response"] = timedMetric(
        [spawnToResponse],
        "ms",
        "spawn + health + first OCSR response",
        "Single cold event including process start and health (n=1).",
      );
      record(rows, "ocsr-cold", "ocsr.cold.first_request", 1, first.latencyMs, {
        status: first.status,
        image: imageSet.images[0].id,
      });
      record(rows, "ocsr-cold", "ocsr.cold.spawn_to_response", 1, spawnToResponse, {
        status: first.status,
        image: imageSet.images[0].id,
      });
      details.cold = {
        status: "measured",
        responseStatus: first.status,
        latencyMs: round(first.latencyMs),
        spawnToResponseMs: round(spawnToResponse),
        image: imageSet.images[0].id,
        model: first.status === 200 ? (safeJson(first.text)?.model ?? null) : null,
      };
    }

    if (wantWarm) {
      // When only warm is requested, pay the cold load in a separate warm-up
      // request so it never enters the warm sample. When cold is also measured,
      // the first request above already paid it.
      let warmupMs = null;
      if (!wantCold && first !== null) {
        warmupMs = first.latencyMs;
      }

      const samples = [];
      let failure = null;
      const statuses = {};

      for (let index = 0; index < config.samples; index += 1) {
        const image = imageSet.images[index % imageSet.images.length];
        try {
          const response = await postImage(baseUrl, "/v2/ocsr/recognize", image.file, config);
          if (response.status === 503) {
            throw new Error(`HTTP 503: ${truncate(response.text)}`);
          }
          if (response.status !== 200 && response.status !== 422) {
            throw new Error(`HTTP ${response.status}: ${truncate(response.text)}`);
          }
          statuses[response.status] = (statuses[response.status] ?? 0) + 1;
          samples.push(response.latencyMs);
          record(rows, "ocsr-warm", warmMetric, index + 1, response.latencyMs, {
            image: image.id,
            status: response.status,
          });
        } catch (error) {
          failure = error;
          break;
        }
      }

      if (samples.length === 0) {
        metrics[warmMetric] = skippedMetric(
          "ms",
          `warm OCSR produced no samples: ${failure?.message ?? "unknown error"}`,
          "warm OCSR inference",
        );
        details.warm = { status: "skipped", reason: failure?.message ?? "no samples" };
      } else {
        metrics[warmMetric] = timedMetric(
          samples,
          "ms",
          "POST /v2/ocsr/recognize after a separate warm-up",
          `Images: ${imageSet.source}; warm-up at ${
            warmupMs === null ? "cold first request" : `${round(warmupMs)} ms`
          }.${failure === null ? "" : ` Partial run stopped early: ${failure.message}`}`,
        );
        details.warm = {
          status: "measured",
          source: imageSet.source,
          images: imageSet.images.map((image) => image.id),
          warmup: wantCold && first !== null ? "cold first request" : "separate warm-up request",
          warmupMs: wantCold && first !== null ? round(first.latencyMs) : round(warmupMs),
          statuses,
          skippedConversion: imageSet.skippedConversion,
          fallbackReason: imageSet.fallbackReason,
          ...(failure === null ? {} : { partialError: failure.message }),
        };
      }
    }

    return { metrics, rows, details };
  } catch (error) {
    const reason = `OCSR session failed: ${error.message}`;
    const prerequisite = error instanceof SkipError ? error.prerequisite : "sidecar binary";
    if (wantCold) {
      for (const key of coldMetrics) metrics[key] = skippedMetric("ms", reason, prerequisite);
    }
    if (wantWarm) metrics[warmMetric] = skippedMetric("ms", reason, prerequisite);
    return {
      metrics,
      rows,
      details: { status: "skipped", reason, prerequisite },
    };
  } finally {
    await stopSidecar(session);
  }
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function measureResources(config, context) {
  const metrics = {};
  const rows = [];
  const details = {};

  return withSidecar(config, "resources", async (session) => {
    const baseUrl = `http://127.0.0.1:${session.port}`;
    const pid = session.child.pid;
    const idle = readProcessStats(pid);

    let workload = "indigo.convert";
    let modelLoaded = false;
    let afterLoad = null;
    let imageSet = null;
    let fallbackReason = null;

    if (hasModel(session.health, "image-classifier")) {
      try {
        imageSet = resolvePilotImages(config, "classifier", 1);
        context.pilot.classifier = pilotSummary(imageSet);
        const warmup = await postImage(
          baseUrl,
          "/v2/filter/classify",
          imageSet.images[0].file,
          config,
        );
        if (warmup.status === 200) {
          modelLoaded = true;
          workload = "filter.classify";
          afterLoad = readProcessStats(pid);
        } else {
          fallbackReason = `classifier warm-up returned HTTP ${warmup.status}; using Indigo`;
        }
      } catch (error) {
        fallbackReason = `classifier warm-up failed (${error.message}); using Indigo`;
      }
    } else {
      fallbackReason = "health does not list the classifier; using Indigo";
    }

    const latencies = [];
    let peakRss = idle.rssBytes;
    const cpuStart = readProcessStats(pid).cpuSeconds;
    const wallStart = performance.now();

    let workloadError = null;
    for (let index = 0; index < config.samples; index += 1) {
      try {
        let latency;
        if (workload === "filter.classify" && imageSet !== null) {
          const image = imageSet.images[index % imageSet.images.length];
          const response = await postImage(baseUrl, "/v2/filter/classify", image.file, config);
          if (response.status !== 200) {
            throw new Error(`resource workload returned HTTP ${response.status}`);
          }
          latency = response.latencyMs;
        } else {
          const response = await postJsonRaw(
            baseUrl,
            "/v2/indigo/convert",
            { struct: ASPIRIN, output_format: "chemical/x-mdl-molfile" },
            config,
          );
          latency = response.latencyMs;
        }

        latencies.push(latency);
        record(rows, "resources", "resources.workload.request_ms", index + 1, latency, {
          workload,
        });
        const stats = readProcessStats(pid);
        if (stats.rssBytes !== null && (peakRss === null || stats.rssBytes > peakRss)) {
          peakRss = stats.rssBytes;
        }
      } catch (error) {
        workloadError = error;
        break;
      }
    }

    const wallMs = performance.now() - wallStart;
    const cpuEnd = readProcessStats(pid).cpuSeconds;

    const rssIdle = idle.rssBytes;
    const rssAfterLoad = afterLoad?.rssBytes ?? null;

    metrics["resources.rss.idle"] =
      rssIdle === null
        ? skippedMetric("bytes", "process RSS is unavailable on this platform", "Linux /proc or ps")
        : pointMetric(rssIdle, "bytes", "sidecar child RSS after health");
    metrics["resources.rss.after_model_load"] =
      !modelLoaded || rssAfterLoad === null
        ? skippedMetric(
            "bytes",
            modelLoaded
              ? "process RSS is unavailable on this platform"
              : "no classifier model was loaded; the workload used Indigo",
            "classifier model and process RSS",
          )
        : pointMetric(rssAfterLoad, "bytes", "sidecar child RSS after the classifier warm-up");
    metrics["resources.rss.peak"] =
      peakRss === null
        ? skippedMetric("bytes", "process RSS is unavailable on this platform", "Linux /proc or ps")
        : pointMetric(peakRss, "bytes", "peak RSS sampled during the workload");

    const cpuSeconds = cpuStart === null || cpuEnd === null ? null : Math.max(0, cpuEnd - cpuStart);
    metrics["resources.cpu.seconds"] =
      cpuSeconds === null
        ? skippedMetric(
            "seconds",
            "process CPU time is unavailable on this platform",
            "Linux /proc/<pid>/stat",
          )
        : pointMetric(
            round(cpuSeconds, 3),
            "seconds",
            `${workload} workload CPU time`,
            cpuSeconds === 0
              ? "0 means below the /proc clock-tick resolution (about 10 ms), not an idle process."
              : undefined,
          );
    const cpuPercent =
      cpuSeconds === null || wallMs <= 0 ? null : (cpuSeconds / (wallMs / 1000)) * 100;
    metrics["resources.cpu.percent"] =
      cpuPercent === null
        ? skippedMetric(
            "percent",
            "process CPU time is unavailable on this platform",
            "Linux /proc/<pid>/stat",
          )
        : pointMetric(
            round(cpuPercent, 2),
            "percent",
            "100% = one fully used core; the process may exceed 100% on multicore",
          );

    details.workload = workload;
    details.modelLoaded = modelLoaded;
    if (fallbackReason !== null) details.fallbackReason = fallbackReason;
    details.samples = latencies.length;
    if (workloadError !== null) details.workloadError = workloadError.message;
    details.wallMs = round(wallMs);
    details.cpuSeconds = round(cpuSeconds, 3);
    details.rssBytes = {
      idle: rssIdle,
      afterModelLoad: rssAfterLoad,
      peak: peakRss,
    };
    if (imageSet !== null) {
      details.images = imageSet.images.map((image) => image.id);
      details.source = imageSet.source;
    }

    if (latencies.length > 0) {
      metrics["resources.workload.request_ms"] = timedMetric(
        latencies,
        "ms",
        `sidecar workload: ${workload}`,
        `Request latency while RSS/CPU were sampled; not a model-quality metric.${
          workloadError === null ? "" : ` Partial run stopped early: ${workloadError.message}`
        }`,
      );
    } else {
      metrics["resources.workload.request_ms"] = skippedMetric(
        "ms",
        `resource workload produced no samples: ${workloadError?.message ?? "unknown error"}`,
        workload,
      );
    }

    return { metrics, rows, details };
  });
}

const INSTALLER_PATTERN = /\.(appimage|deb|rpm|msi|dmg|exe)$/i;

function measureSizes(config) {
  const metrics = {};
  const packageRoots = [
    path.join(REPO_ROOT, "build", "packages"),
    path.join(REPO_ROOT, "target", "release", "bundle"),
  ];
  const packageFiles = [];
  const seen = new Set();

  for (const root of packageRoots) {
    for (const file of walkFiles(root)) {
      if (!INSTALLER_PATTERN.test(file)) continue;
      if (seen.has(file)) continue;
      seen.add(file);
      packageFiles.push(file);
    }
  }

  const packages = packageFiles
    .map((file) => ({
      file: path.relative(REPO_ROOT, file),
      bytes: fileBytes(file),
    }))
    .filter((entry) => entry.bytes !== null);

  if (packages.length === 0) {
    metrics["sizes.install.packages"] = skippedMetric(
      "bytes",
      "no installer artifact found under build/packages or target/release/bundle",
      "packaged installers (task packages / pnpm tauri build)",
    );
  } else {
    metrics["sizes.install.packages"] = pointMetric(
      packages.reduce((total, entry) => total + entry.bytes, 0),
      "bytes",
      "sum of installer artifacts on disk",
      "Compressed installers, not the installed footprint.",
    );
  }

  const sidecarBytes = fileBytes(config.sidecar);
  metrics["sizes.install.sidecar"] =
    sidecarBytes === null
      ? skippedMetric(
          "bytes",
          `sidecar binary is missing: ${path.relative(REPO_ROOT, config.sidecar)}`,
          "release sidecar binary",
        )
      : pointMetric(
          sidecarBytes,
          "bytes",
          `release sidecar ${path.relative(REPO_ROOT, config.sidecar)}`,
        );

  const modelFiles = walkFiles(config.models);
  const modelBytes = modelFiles.length === 0 ? null : sumBytes(modelFiles);
  metrics["sizes.download.models"] =
    modelBytes === null
      ? skippedMetric(
          "bytes",
          `model root is empty or missing: ${path.relative(REPO_ROOT, config.models)}`,
          "models/ directory",
        )
      : pointMetric(
          modelBytes,
          "bytes",
          `regular files under ${path.relative(REPO_ROOT, config.models)}`,
        );

  const ortDir = path.dirname(config.ort);
  const ortFiles = walkFiles(ortDir);
  const ortBytes = ortFiles.length === 0 ? fileBytes(config.ort) : sumBytes(ortFiles);
  metrics["sizes.download.onnxruntime"] =
    ortBytes === null
      ? skippedMetric(
          "bytes",
          `ONNX Runtime is missing: ${path.relative(REPO_ROOT, config.ort)}`,
          "ONNX Runtime directory",
        )
      : pointMetric(ortBytes, "bytes", `regular files under ${path.relative(REPO_ROOT, ortDir)}`);

  const downloadTotal = modelBytes !== null && ortBytes !== null ? modelBytes + ortBytes : null;
  metrics["sizes.download.total"] =
    downloadTotal === null
      ? skippedMetric(
          "bytes",
          "models and ONNX Runtime must both be present for a download total",
          "models/ and ONNX Runtime",
        )
      : pointMetric(
          downloadTotal,
          "bytes",
          "models + ONNX Runtime",
          "Runtime-downloaded payload; excludes the installer.",
        );

  return {
    metrics,
    rows: [],
    details: {
      packages,
      sidecar: sidecarBytes === null ? null : path.relative(REPO_ROOT, config.sidecar),
      models: {
        root: path.relative(REPO_ROOT, config.models),
        files: modelFiles.length,
        bytes: modelBytes,
      },
      onnxruntime: {
        path: path.relative(REPO_ROOT, config.ort),
        files: ortFiles.length,
        bytes: ortBytes,
      },
    },
  };
}

// --- Main ------------------------------------------------------------------

async function runGroup(context, group, keys, fn) {
  try {
    const result = await fn();
    for (const [metric, entry] of Object.entries(result.metrics ?? {})) {
      context.metrics[metric] = entry;
    }
    context.rows.push(...(result.rows ?? []));
    context.details[group] = result.details ?? {};

    const missing = keys.filter((key) => context.metrics[key] === undefined);
    if (missing.length > 0) {
      const reason = `${group} did not produce ${missing.join(", ")}`;
      for (const key of missing) {
        context.metrics[key] = skippedMetric(METRIC_UNITS[key] ?? "unknown", reason);
      }
      context.skips.push({ group, metrics: missing, reason });
    }
  } catch (error) {
    const prerequisite = error instanceof SkipError ? error.prerequisite : undefined;
    for (const key of keys) {
      context.metrics[key] = skippedMetric(
        METRIC_UNITS[key] ?? "unknown",
        error.message,
        prerequisite,
      );
    }
    context.details[group] = {
      status: "skipped",
      reason: error.message,
      ...(prerequisite === undefined ? {} : { prerequisite }),
    };
    context.skips.push({
      group,
      metrics: keys,
      reason: error.message,
      ...(prerequisite === undefined ? {} : { prerequisite }),
    });
  }
}

function printSummary(summary) {
  console.log(`perf: run directory ${summary.runId}`);
  for (const [metric, entry] of Object.entries(summary.metrics)) {
    if (entry.status === "skipped") {
      console.log(`  ${metric}: skipped (${entry.reason})`);
    } else if (entry.value !== undefined) {
      console.log(`  ${metric}: ${entry.value} ${entry.unit}`);
    } else {
      console.log(
        `  ${metric}: p50 ${entry.p50} ${entry.unit}, p95 ${entry.p95} ${entry.unit}, n ${entry.n}`,
      );
    }
  }
  const skippedMetrics = Object.values(summary.metrics).filter(
    (entry) => entry.status === "skipped",
  ).length;
  if (skippedMetrics > 0) {
    console.log(`  skipped metrics: ${skippedMetrics}; see summary.skips for reasons`);
  }
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  const config = resolveConfig(options);
  const summaryPath = path.join(config.out, "summary.json");
  if (existsSync(summaryPath)) {
    throw new Error(`run directory already contains a summary: ${config.out}`);
  }
  mkdirSync(config.out, { recursive: true });

  const startedAt = new Date();
  const context = {
    metrics: {},
    rows: [],
    details: {},
    skips: [],
    pilot: {},
  };

  const wantOcsrCold = config.groups.includes("ocsr-cold");
  const wantOcsrWarm = config.groups.includes("ocsr-warm");
  const ocsrKeys = [
    ...(wantOcsrCold ? GROUP_METRICS["ocsr-cold"] : []),
    ...(wantOcsrWarm ? GROUP_METRICS["ocsr-warm"] : []),
  ];

  if (config.groups.includes("startup")) {
    await runGroup(context, "startup", GROUP_METRICS.startup, () => measureStartup(config));
  }
  if (config.groups.includes("draw")) {
    await runGroup(context, "draw", GROUP_METRICS.draw, () => measureIndigo(config));
  }
  if (config.groups.includes("filter")) {
    await runGroup(context, "filter", GROUP_METRICS.filter, () => measureFilter(config, context));
  }
  if (wantOcsrCold || wantOcsrWarm) {
    await runGroup(context, "ocsr", ocsrKeys, () =>
      measureOcsr(config, context, wantOcsrCold, wantOcsrWarm),
    );
  }
  if (config.groups.includes("resources")) {
    await runGroup(context, "resources", GROUP_METRICS.resources, () =>
      measureResources(config, context),
    );
  }
  if (config.groups.includes("sizes")) {
    await runGroup(context, "sizes", GROUP_METRICS.sizes, () => measureSizes(config));
  }

  const groupSkippedMetrics = new Set(context.skips.flatMap((skip) => skip.metrics ?? []));
  const skips = [...context.skips];
  for (const [metric, entry] of Object.entries(context.metrics)) {
    if (entry.status !== "skipped" || groupSkippedMetrics.has(metric)) continue;
    skips.push({
      group: METRIC_GROUP[metric] ?? "unknown",
      metric,
      reason: entry.reason,
      ...(entry.prerequisite === undefined ? {} : { prerequisite: entry.prerequisite }),
    });
  }

  const sidecarExists = existsSync(config.sidecar);
  const summary = {
    schema: 1,
    kind: "perf-measure",
    runId: config.runId,
    date: startedAt.toISOString(),
    groups: config.groups,
    machine: {
      platform: `${os.platform()} ${os.release()}`,
      arch: os.arch(),
      cpu: cpuDescription(),
      logicalCpus: os.cpus().length,
      memoryBytes: os.totalmem(),
      node: process.version,
      runner: runnerIdentity(),
    },
    repo: repoIdentity(),
    sidecar: {
      binary: path.relative(REPO_ROOT, config.sidecar),
      exists: sidecarExists,
      sha256: sidecarExists ? sha256File(config.sidecar) : null,
      bytes: sidecarExists ? fileBytes(config.sidecar) : null,
    },
    models: {
      root: path.relative(REPO_ROOT, config.models),
      manifest: existsSync(path.join(config.models, "manifest.json")),
    },
    ort: {
      path: path.relative(REPO_ROOT, config.ort),
      exists: existsSync(config.ort),
    },
    pilot: context.pilot,
    args: config.argv,
    metrics: context.metrics,
    details: context.details,
    skips,
    notes: [
      "Latency is a full loopback HTTP round trip timed by the driver; bodies are buffered before the timer.",
      "startup.sidecar_health measures sidecar readiness, not the Tauri window's first paint.",
      "OCSR cold and warm are separate metrics; only warm is intended to gate in ACT-04.",
      "No network: models and ONNX Runtime are read from local paths and never downloaded.",
      "Installer sizes are compressed artifacts; sizes.download.total excludes the installer.",
    ],
  };

  writeFileSync(
    path.join(config.out, "runs.jsonl"),
    context.rows.length === 0
      ? ""
      : `${context.rows.map((row) => JSON.stringify(row)).join("\n")}\n`,
  );
  writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);

  printSummary(summary);
  console.log(`summary: ${summaryPath}`);
  console.log(`runs: ${path.join(config.out, "runs.jsonl")}`);
}

main().catch((error) => {
  console.error(`perf: ${error.message}`);
  process.exitCode = 1;
});
