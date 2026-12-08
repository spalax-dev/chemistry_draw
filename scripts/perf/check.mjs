#!/usr/bin/env node
/**
 * US-02 performance gate: compare a measured run with `perf/baseline.json`.
 *
 * `scripts/perf/measure.mjs` produces `build/benchmarks/perf/<runId>/summary.json`
 * with a flat `metrics` map. This tool loads that map and the recorded baseline,
 * calls `compareToBaseline` from `scripts/lib/perf-stats.mjs` with the baseline's
 * explicit thresholds, and prints the checks and failures.
 *
 * The gate rules come from ADR 0013:
 *
 * - Only the metrics named in `baseline.thresholds.metrics` are checked.
 * - `ocsr.warm.recognize` is gated; `ocsr.cold.*` is recorded and reported but
 *   deliberately absent from the thresholds.
 * - A gated metric that is missing or skipped in the run fails the gate. A gated
 *   metric whose baseline entry was skipped at capture time also fails: a gate
 *   that silently disappears is worse than a red gate.
 * - Comparisons happen only within the baseline machine class. A run from
 *   another class fails unless `--allow-cross-class` is given for diagnosis.
 *
 * Exit codes: `0` pass, `1` gate failure, `2` usage or read error.
 *
 * Modes:
 *
 *   node scripts/perf/check.mjs --run <summary.json|run-dir>
 *   node scripts/perf/check.mjs --record --run <summary.json|run-dir> [options]
 *
 * `--record` writes `perf/baseline.json` from a run, preserving the existing
 * thresholds and appending a `history` entry. It is the documented replacement
 * and accepted-regression path in `docs/harness/perf.md`; it refuses to
 * overwrite an authoritative baseline with a provisional one without `--force`.
 *
 * Usage:
 *   node scripts/perf/check.mjs --help
 */

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { compareToBaseline } from "../lib/perf-stats.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DEFAULT_BASELINE = path.join(REPO_ROOT, "perf", "baseline.json");

/** Metadata shape written by `measure.mjs`; a baseline without it is rejected. */
export const SUMMARY_KIND = "perf-measure";

/** Marker for the recorded artifact. */
export const BASELINE_KIND = "perf-baseline";

/** `machine.kind` values. */
export const MACHINE_KINDS = new Set(["local-provisional", "local-canonical", "ci-runner"]);

/** Baseline `status` values. */
export const BASELINE_STATUSES = new Set(["provisional", "authoritative"]);

const INDIGO_OPERATIONS = [
  "convert",
  "layout",
  "clean",
  "aromatize",
  "dearomatize",
  "calculate",
  "check",
  "render_svg",
  "render_png",
  "calculate_cip",
  "automap",
];

function latency(p50Pct, p95Pct) {
  return { p50Pct, p95Pct };
}

/**
 * Starting tolerances for the gate.
 *
 * The baseline records the measured values; these are the allowed increases.
 * They are intentionally looser than run-to-run noise on a shared runner, and
 * they may be tightened after the authoritative `ubuntu-24.04` capture. Cold
 * OCSR is absent on purpose: it is reported, not gated.
 */
export const DEFAULT_THRESHOLDS = {
  metrics: {
    "startup.sidecar_health": latency(25, 35),
    ...Object.fromEntries(
      INDIGO_OPERATIONS.map((operation) => [`indigo.${operation}`, latency(25, 35)]),
    ),
    "indigo.all": latency(25, 35),
    "filter.classify": latency(25, 35),
    "ocsr.warm.recognize": latency(20, 30),
    "resources.workload.request_ms": latency(25, 35),
    "resources.rss.peak": { valuePct: 15 },
    "resources.cpu.percent": { valuePct: 25 },
    "sizes.install.packages": { valuePct: 5 },
    "sizes.install.sidecar": { valuePct: 5 },
    "sizes.download.models": { valuePct: 5 },
    "sizes.download.onnxruntime": { valuePct: 5 },
    "sizes.download.total": { valuePct: 5 },
  },
};

/** Metric fields copied from `summary.json.metrics`; the shape is not reshaped. */
const METRIC_FIELDS = [
  "status",
  "unit",
  "n",
  "p50",
  "p95",
  "min",
  "max",
  "mean",
  "value",
  "source",
  "note",
  "reason",
  "prerequisite",
];

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function copyMetric(entry) {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
    return { status: "skipped", reason: "malformed metric entry in the run summary" };
  }
  const copy = {};
  for (const field of METRIC_FIELDS) {
    if (entry[field] !== undefined) copy[field] = entry[field];
  }
  return copy;
}

function assertSummary(summary) {
  if (summary === null || typeof summary !== "object" || Array.isArray(summary)) {
    throw new Error("a perf run must be a summary.json object");
  }
  if (summary.kind !== SUMMARY_KIND) {
    throw new Error(
      `expected kind ${JSON.stringify(SUMMARY_KIND)}, got ${JSON.stringify(summary.kind)}`,
    );
  }
  if (
    summary.metrics === null ||
    typeof summary.metrics !== "object" ||
    Array.isArray(summary.metrics)
  ) {
    throw new Error("the run summary has no metrics object");
  }
}

function assertBaseline(baseline) {
  if (baseline === null || typeof baseline !== "object" || Array.isArray(baseline)) {
    throw new Error("perf/baseline.json must be an object");
  }
  if (baseline.kind !== BASELINE_KIND) {
    throw new Error(
      `expected baseline kind ${JSON.stringify(BASELINE_KIND)}, got ${JSON.stringify(baseline.kind)}`,
    );
  }
  if (baseline.metrics === null || typeof baseline.metrics !== "object") {
    throw new Error("the baseline has no metrics object");
  }
  if (
    baseline.thresholds === null ||
    typeof baseline.thresholds !== "object" ||
    baseline.thresholds.metrics === null ||
    typeof baseline.thresholds.metrics !== "object"
  ) {
    throw new Error("the baseline has no thresholds.metrics object");
  }
  if (Object.keys(baseline.thresholds.metrics).length === 0) {
    throw new Error("the baseline thresholds.metrics is empty; there would be nothing to gate");
  }
}

function normalizeThresholds(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("--thresholds must contain a thresholds object");
  }
  const thresholds = value.thresholds ?? value;
  if (
    thresholds === null ||
    typeof thresholds !== "object" ||
    thresholds.metrics === null ||
    typeof thresholds.metrics !== "object" ||
    Array.isArray(thresholds.metrics) ||
    Object.keys(thresholds.metrics).length === 0
  ) {
    throw new Error("--thresholds needs a non-empty metrics object");
  }
  return clone(thresholds);
}

function describeMachine(machine) {
  const source = machine ?? {};
  const parts = [source.kind];
  if (source.runnerClass) parts.push(source.runnerClass);
  if (source.imageOs) parts.push(source.imageOs);
  if (source.imageVersion) parts.push(source.imageVersion);
  if (source.platform) parts.push(source.platform);
  if (source.cpu?.model) parts.push(source.cpu.model);
  return parts.filter(Boolean).join(", ");
}

function actualMachine(summary) {
  const machine = summary.machine ?? {};
  const runner = machine.runner ?? {};
  return {
    kind: runner.provider === "github-actions" ? "ci-runner" : "local-provisional",
    provider: runner.provider ?? null,
    runnerClass: runner.imageOs === "ubuntu24" ? "ubuntu-24.04" : (runner.imageOs ?? null),
    imageOs: runner.imageOs ?? null,
    imageVersion: runner.imageVersion ?? null,
    platform: machine.platform ?? null,
    arch: machine.arch ?? null,
    cpuModel: machine.cpu?.model ?? null,
    logicalCpus: machine.logicalCpus ?? machine.cpu?.logicalCpus ?? null,
    memoryBytes: machine.memoryBytes ?? null,
  };
}

/**
 * Decide whether a run and the baseline came from the same machine class.
 *
 * The baseline is pinned to one class (ADR 0013), so a cross-class comparison
 * measures the machine, not the change. A differing `ImageVersion` is reported
 * as a warning (the class is still `ubuntu-24.04`) but does not fail by itself.
 */
export function compareMachineClass(summary, baseline) {
  const baseMachine = baseline.machine ?? {};
  const baseKind = baseMachine.kind ?? "local-provisional";
  const expected = {
    kind: baseKind,
    runnerClass: baseMachine.runnerClass ?? null,
    imageOs: baseMachine.runner?.imageOs ?? null,
    imageVersion: baseMachine.runner?.imageVersion ?? null,
    platform: baseMachine.platform ?? null,
    arch: baseMachine.arch ?? null,
    cpuModel: baseMachine.cpu?.model ?? null,
    logicalCpus: baseMachine.logicalCpus ?? baseMachine.cpu?.logicalCpus ?? null,
    memoryBytes: baseMachine.memoryBytes ?? null,
  };
  const actual = actualMachine(summary);

  if (baseKind === "ci-runner") {
    if (actual.provider !== "github-actions") {
      return {
        sameClass: false,
        expected,
        actual,
        warning: null,
        reason: `baseline was captured on the ${expected.runnerClass ?? "CI runner"} class but this run is not a GitHub Actions job`,
      };
    }
    if (
      expected.imageOs !== null &&
      actual.imageOs !== null &&
      expected.imageOs !== actual.imageOs
    ) {
      return {
        sameClass: false,
        expected,
        actual,
        warning: null,
        reason: `runner image class mismatch: baseline ${expected.imageOs}, run ${actual.imageOs}`,
      };
    }
    const warning =
      expected.imageVersion !== null &&
      actual.imageVersion !== null &&
      expected.imageVersion !== actual.imageVersion
        ? `runner ImageVersion differs: baseline ${expected.imageVersion}, run ${actual.imageVersion}; re-capture if the numbers moved`
        : null;
    return { sameClass: true, expected, actual, warning, reason: null };
  }

  if (baseKind === "local-provisional" || baseKind === "local-canonical") {
    if (actual.provider !== null) {
      return {
        sameClass: false,
        expected,
        actual,
        warning: null,
        reason: `baseline is ${baseKind} but this run is a GitHub Actions job`,
      };
    }
    for (const [label, expectedValue, actualValue] of [
      ["platform", expected.platform, actual.platform],
      ["arch", expected.arch, actual.arch],
      ["CPU model", expected.cpuModel, actual.cpuModel],
      ["logical CPUs", expected.logicalCpus, actual.logicalCpus],
      ["memory bytes", expected.memoryBytes, actual.memoryBytes],
    ]) {
      if (expectedValue !== null && actualValue !== null && expectedValue !== actualValue) {
        return {
          sameClass: false,
          expected,
          actual,
          warning: null,
          reason: `${label} mismatch: baseline ${expectedValue}, run ${actualValue}`,
        };
      }
    }
    return { sameClass: true, expected, actual, warning: null, reason: null };
  }

  return {
    sameClass: false,
    expected,
    actual,
    warning: null,
    reason: `unknown baseline machine kind ${JSON.stringify(baseKind)}`,
  };
}

/**
 * Check one measured run against a baseline.
 *
 * `options.thresholds` overrides the recorded thresholds; `options.allowCrossClass`
 * downgrades the machine-class failure for diagnosis only.
 */
export function checkRun(summary, baseline, options = {}) {
  assertSummary(summary);
  assertBaseline(baseline);

  const thresholds = options.thresholds ?? baseline.thresholds;
  const comparison = compareToBaseline(summary.metrics, baseline.metrics ?? {}, thresholds);
  const machine = compareMachineClass(summary, baseline);
  const machineAllowed = machine.sameClass || options.allowCrossClass === true;

  const failures = [...comparison.failures];
  if (!machineAllowed) {
    failures.push({
      metric: null,
      field: "machine",
      status: "fail",
      reason: machine.reason,
    });
  }

  return {
    pass: failures.length === 0,
    baseline: {
      status: baseline.status ?? null,
      machineKind: baseline.machine?.kind ?? "local-provisional",
      runnerClass: baseline.machine?.runnerClass ?? null,
      capturedAt: baseline.captured_at ?? null,
      run: baseline.sources?.run ?? null,
    },
    run: {
      id: summary.runId ?? null,
      date: summary.date ?? null,
      groups: Array.isArray(summary.groups) ? summary.groups : [],
    },
    machine,
    gated: Object.keys(thresholds.metrics),
    checked: comparison.checked,
    skipped: comparison.skipped,
    checks: comparison.checks,
    failures,
  };
}

function round(value, digits = 2) {
  if (value === null || value === undefined) return "n/a";
  return Number(value.toFixed(digits));
}

function formatDelta(check) {
  if (check.deltaPct === null || check.deltaPct === undefined) return "n/a";
  const sign = check.deltaPct >= 0 ? "+" : "";
  return `${sign}${check.deltaPct.toFixed(1)}%`;
}

/** Render a `checkRun` result as the text the gate prints. */
export function formatReport(result) {
  const lines = [];
  const baseline = result.baseline;
  lines.push(
    `perf check: baseline ${baseline.status ?? "unknown"} (${baseline.machineKind}${
      baseline.runnerClass === null ? "" : `, ${baseline.runnerClass}`
    })`,
  );
  lines.push(
    `  captured ${baseline.capturedAt ?? "unknown"} from run ${baseline.run ?? "unknown"}`,
  );

  const groups = result.run.groups.length === 0 ? "no groups" : result.run.groups.join(", ");
  lines.push(`run: ${result.run.id ?? "unknown"} (${groups})`);

  if (result.machine.sameClass) {
    lines.push(`machine: same class (${describeMachine(result.machine.actual)})`);
  } else {
    lines.push(`machine: DIFFERENT class: ${result.machine.reason}`);
  }
  if (result.machine.warning !== null) lines.push(`warning: ${result.machine.warning}`);

  lines.push(`gated: ${result.gated.length} metrics; checked: ${result.checked}`);

  for (const check of result.checks) {
    const label = check.metric === null ? "machine" : `${check.metric} ${check.field}`;
    if (check.status === "pass") {
      lines.push(
        `  pass  ${label} ${round(check.actual)} <= ${round(check.allowed)} (baseline ${round(
          check.baseline,
        )}, ${formatDelta(check)})`,
      );
    } else {
      lines.push(`  fail  ${label}: ${check.reason}`);
    }
  }
  for (const failure of result.failures) {
    if (failure.metric === null) lines.push(`  fail  machine: ${failure.reason}`);
  }

  if (result.skipped.length > 0) {
    lines.push(`not gated: ${result.skipped.join(", ")}`);
  }

  const failureCount = result.failures.length;
  lines.push(
    `result: ${result.pass ? "PASS" : `FAIL (${failureCount} failure${failureCount === 1 ? "" : "s"})`}`,
  );
  return lines.join("\n");
}

/**
 * Build a `perf/baseline.json` object from a run summary.
 *
 * `metrics` is copied from `summary.json.metrics` unchanged; `sources` records
 * the run and the groups that were actually measured, and `history` keeps the
 * accepted-change trail.
 */
export function buildBaseline(summary, options = {}) {
  assertSummary(summary);

  const runner = summary.machine?.runner ?? {};
  const kind =
    options.kind ?? (runner.provider === "github-actions" ? "ci-runner" : "local-provisional");
  if (!MACHINE_KINDS.has(kind)) {
    throw new Error(`machine kind must be one of ${[...MACHINE_KINDS].join(", ")}, got ${kind}`);
  }

  const status =
    options.status ??
    (kind === "ci-runner" || kind === "local-canonical" ? "authoritative" : "provisional");
  if (!BASELINE_STATUSES.has(status)) {
    throw new Error(`status must be one of ${[...BASELINE_STATUSES].join(", ")}, got ${status}`);
  }
  if (status === "authoritative" && kind !== "ci-runner" && kind !== "local-canonical") {
    throw new Error(
      "an authoritative baseline must be captured on the ci-runner or local-canonical class",
    );
  }

  const runnerClass =
    options.runnerClass ??
    (kind === "ci-runner" ? "ubuntu-24.04" : kind === "local-canonical" ? "reference-vm" : null);
  if (kind === "ci-runner" && !runnerClass) {
    throw new Error("a ci-runner baseline needs --runner-class");
  }

  const thresholds = clone(normalizeThresholds(options.thresholds ?? DEFAULT_THRESHOLDS));

  const metrics = {};
  for (const [metric, entry] of Object.entries(summary.metrics)) {
    metrics[metric] = copyMetric(entry);
  }

  const machine = summary.machine ?? {};
  return {
    schema: 1,
    kind: BASELINE_KIND,
    status,
    label:
      status === "authoritative"
        ? kind === "local-canonical"
          ? "Authoritative baseline captured on the reference VM."
          : `Authoritative baseline captured on ${runnerClass ?? "the CI runner class"}.`
        : "PROVISIONAL local capture: shape and thresholds only, not a release gate. Replace with a canonical capture (docs/harness/perf.md section 7).",
    captured_at: options.capturedAt ?? summary.date ?? new Date().toISOString(),
    machine: {
      kind,
      runnerClass,
      runner: {
        provider: runner.provider ?? null,
        imageOs: runner.imageOs ?? null,
        imageVersion: options.imageVersion ?? runner.imageVersion ?? null,
        name: runner.name ?? null,
      },
      platform: machine.platform ?? null,
      arch: machine.arch ?? null,
      cpu: clone(machine.cpu ?? {}),
      logicalCpus: machine.logicalCpus ?? null,
      memoryBytes: machine.memoryBytes ?? null,
      node: machine.node ?? null,
    },
    sources: {
      run: options.runId ?? summary.runId ?? null,
      groups: Array.isArray(summary.groups) ? [...summary.groups] : [],
      summary: "summary.json.metrics",
      commit: summary.repo?.commit ?? null,
      dirty: summary.repo?.dirty ?? null,
      skipped: (Array.isArray(summary.skips) ? summary.skips : []).map((skip) => ({
        group: skip.group ?? null,
        metrics: Array.isArray(skip.metrics) ? [...skip.metrics] : [],
        reason: skip.reason ?? null,
      })),
    },
    metrics,
    thresholds,
    history: Array.isArray(options.history) ? clone(options.history) : [],
    notes: [
      "Metrics are copied from summary.json.metrics (ACT-02 shape): p50/p95 for timed metrics, value for sizes and RSS.",
      "Only metrics listed in thresholds.metrics gate; ocsr.cold.* is recorded and reported but never gated.",
      "Comparisons are valid only within machine.kind and machine.runnerClass; see docs/harness/perf.md.",
    ],
  };
}

// --- CLI -------------------------------------------------------------------

const FLAG_OPTIONS = new Set(["record", "allow-cross-class", "json", "force", "help"]);

const VALUE_OPTIONS = new Set([
  "run",
  "baseline",
  "status",
  "kind",
  "runner-class",
  "image-version",
  "reason",
  "thresholds",
]);

function parseOptions(argv) {
  const options = {};

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "-h") {
      options.help = true;
      continue;
    }
    if (!arg.startsWith("--")) {
      throw new Error(`unexpected argument ${JSON.stringify(arg)}`);
    }

    const equals = arg.indexOf("=");
    const key = equals === -1 ? arg.slice(2) : arg.slice(2, equals);

    if (FLAG_OPTIONS.has(key)) {
      if (equals !== -1) throw new Error(`--${key} does not take a value`);
      options[key] = true;
      continue;
    }
    if (!VALUE_OPTIONS.has(key)) {
      throw new Error(`unknown option --${key}`);
    }

    let value;
    if (equals === -1) {
      value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`--${key} needs a value`);
      }
      index += 1;
    } else {
      value = arg.slice(equals + 1);
    }
    options[key] = value;
  }

  return options;
}

function printHelp() {
  console.log(`Usage: node scripts/perf/check.mjs --run <summary.json> [options]
       node scripts/perf/check.mjs --record --run <summary.json> [options]

Checks a measured run against perf/baseline.json (the release gate), or records
a new baseline from the run. Only metrics named in the baseline thresholds are
gated; ocsr.cold.* is reported but never gated.

Options:
  --run <path>            summary.json or a run directory containing it
  --baseline <file>       baseline file (default: perf/baseline.json)
  --thresholds <file>     thresholds to use instead of the baseline's own
  --allow-cross-class     compare across machine classes (diagnosis only)
  --json                  print the result as JSON

Record options (--record):
  --status <s>            provisional | authoritative
  --kind <k>              local-provisional | local-canonical | ci-runner
  --runner-class <c>      reference-vm (local-canonical) or ubuntu-24.04 (ci-runner)
  --image-version <v>     runner ImageVersion to record
  --reason <text>         why the baseline changed (kept in history)
  --force                 allow overwriting an authoritative baseline

  --help                  Show this help

Exit codes: 0 pass, 1 gate failure, 2 usage or read error.`);
}

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

function resolveRunPath(value) {
  const resolved = path.resolve(REPO_ROOT, value);
  if (!existsSync(resolved)) throw new Error(`run not found: ${resolved}`);
  if (statSync(resolved).isDirectory()) {
    const summary = path.join(resolved, "summary.json");
    if (!existsSync(summary)) throw new Error(`no summary.json in run directory: ${resolved}`);
    return summary;
  }
  return resolved;
}

function runRecord(options) {
  const runPath = resolveRunPath(options.run);
  const summary = readJson(runPath);
  const baselinePath = path.resolve(
    REPO_ROOT,
    options.baseline ?? path.relative(REPO_ROOT, DEFAULT_BASELINE),
  );

  let existing = null;
  if (existsSync(baselinePath)) {
    existing = readJson(baselinePath);
    if (existing.kind !== BASELINE_KIND) {
      throw new Error(`refusing to overwrite ${baselinePath}: it is not a ${BASELINE_KIND}`);
    }
  }

  const runner = summary.machine?.runner ?? {};
  const kind =
    options.kind ?? (runner.provider === "github-actions" ? "ci-runner" : "local-provisional");
  const status =
    options.status ??
    (kind === "ci-runner" || kind === "local-canonical" ? "authoritative" : "provisional");

  if (existing?.status === "authoritative" && status === "provisional" && options.force !== true) {
    throw new Error(
      "refusing to replace an authoritative baseline with a provisional one; pass --force if that is intended",
    );
  }

  let thresholds = existing?.thresholds ?? DEFAULT_THRESHOLDS;
  if (options.thresholds !== undefined) {
    thresholds = normalizeThresholds(readJson(path.resolve(REPO_ROOT, options.thresholds)));
  }

  const history = Array.isArray(existing?.history) ? existing.history : [];
  history.push({
    recorded_at: new Date().toISOString(),
    action: existing === null ? "initial-capture" : "recapture",
    status,
    machine: kind,
    runnerClass:
      options["runner-class"] ??
      (kind === "ci-runner" ? "ubuntu-24.04" : kind === "local-canonical" ? "reference-vm" : null),
    run: summary.runId ?? null,
    previous_status: existing?.status ?? null,
    previous_captured_at: existing?.captured_at ?? null,
    reason: options.reason ?? null,
  });

  const baseline = buildBaseline(summary, {
    status,
    kind,
    runnerClass: options["runner-class"],
    imageVersion: options["image-version"],
    thresholds,
    history,
    runId: summary.runId,
  });

  mkdirSync(path.dirname(baselinePath), { recursive: true });
  writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`);

  const measured = Object.values(baseline.metrics).filter(
    (entry) => entry.status !== "skipped",
  ).length;
  const skipped = Object.keys(baseline.metrics).length - measured;
  console.log(`perf baseline: ${baseline.status} (${baseline.machine.kind})`);
  console.log(`  metrics: ${measured} measured, ${skipped} skipped`);
  console.log(`  gated: ${Object.keys(baseline.thresholds.metrics).length} metrics`);
  console.log(`  run: ${baseline.sources.run}`);
  console.log(`  written: ${path.relative(REPO_ROOT, baselinePath)}`);
  console.log(`next: node scripts/perf/check.mjs --run ${path.relative(REPO_ROOT, runPath)}`);
}

function runCheck(options) {
  if (options.run === undefined) {
    throw new Error("--run is required (or pass --record with --run)");
  }
  const runPath = resolveRunPath(options.run);
  const baselinePath = path.resolve(
    REPO_ROOT,
    options.baseline ?? path.relative(REPO_ROOT, DEFAULT_BASELINE),
  );
  const summary = readJson(runPath);
  const baseline = readJson(baselinePath);

  const thresholds =
    options.thresholds === undefined
      ? undefined
      : normalizeThresholds(readJson(path.resolve(REPO_ROOT, options.thresholds)));

  const result = checkRun(summary, baseline, {
    thresholds,
    allowCrossClass: options["allow-cross-class"] === true,
  });

  if (options.json === true) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(formatReport(result));
  }

  if (!result.pass) process.exitCode = 1;
}

function main() {
  const options = parseOptions(process.argv.slice(2));
  if (options.help === true) {
    printHelp();
    return;
  }
  if (options.record === true) {
    if (options.run === undefined) throw new Error("--record needs --run");
    runRecord(options);
    return;
  }
  runCheck(options);
}

const invokedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  try {
    main();
  } catch (error) {
    console.error(`perf check: ${error.message}`);
    process.exitCode = 2;
  }
}
