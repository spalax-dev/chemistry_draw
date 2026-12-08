// Contract tests for the US-02 performance gate (`scripts/perf/check.mjs`).
//
// The gate owns four rules that must not silently disappear:
//
// 1. Only the metrics named in the baseline thresholds are checked.
// 2. OCSR warm inference gates; the cold first-load is recorded but never gated.
// 3. A gated metric that is missing or skipped — in the run or in the baseline —
//    fails instead of passing by omission.
// 4. A run from another machine class fails unless the caller opts in.
//
// Fixtures are synthetic: no sidecar, no model, no clock and no network.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { buildBaseline, checkRun, compareMachineClass, formatReport } from "../perf/check.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CHECK = path.join(REPO_ROOT, "scripts", "perf", "check.mjs");

const CPU = { model: "Benchmark CPU @ 3.0GHz", sockets: "1", coresPerSocket: "4", logicalCpus: 8 };
const LOCAL_RUNNER = { provider: null, imageOs: null, imageVersion: null, name: null };
const CI_RUNNER = {
  provider: "github-actions",
  imageOs: "ubuntu24",
  imageVersion: "20251201.1",
  name: "GitHub Actions 2",
};

function timed(p50, p95, n = 10) {
  return {
    status: "measured",
    unit: "ms",
    n,
    p50,
    p95,
    min: p50,
    max: p95,
    mean: (p50 + p95) / 2,
    source: "test",
  };
}

function point(value) {
  return { status: "measured", unit: "bytes", n: 1, value, source: "test" };
}

function skipped(reason, unit = "ms") {
  return { status: "skipped", unit, reason, prerequisite: "test prerequisite" };
}

function measure(overrides = {}) {
  return {
    schema: 1,
    kind: "perf-measure",
    runId: "2026-12-07T18-00-00-000Z",
    date: "2026-12-07T18:00:00.000Z",
    groups: ["startup"],
    machine: {
      platform: "linux 6.8.0-test",
      arch: "x64",
      cpu: CPU,
      logicalCpus: 8,
      memoryBytes: 16_000_000_000,
      node: "v22.0.0",
      runner: LOCAL_RUNNER,
    },
    repo: { commit: "abc1234", dirty: false },
    metrics: {},
    skips: [],
    ...overrides,
  };
}

function summaryWith(metrics, overrides = {}) {
  return measure({ metrics, ...overrides });
}

function baselineWith(metrics, thresholds, overrides = {}) {
  return buildBaseline(summaryWith(metrics), { thresholds, ...overrides });
}

// --- Recording -------------------------------------------------------------

test("buildBaseline copies the ACT-02 metric shape and records a provisional capture", () => {
  const metrics = {
    "startup.sidecar_health": timed(900, 1000),
    "sizes.install.sidecar": point(2_000_000),
  };
  const summary = summaryWith(metrics, { groups: ["startup", "sizes"] });

  const baseline = buildBaseline(summary, { capturedAt: "2026-12-07T19:00:00.000Z" });

  assert.equal(baseline.schema, 1);
  assert.equal(baseline.kind, "perf-baseline");
  assert.equal(baseline.status, "provisional");
  assert.match(baseline.label, /PROVISIONAL local capture/);
  assert.equal(baseline.captured_at, "2026-12-07T19:00:00.000Z");
  assert.equal(baseline.machine.kind, "local-provisional");
  assert.equal(baseline.machine.runnerClass, null);
  assert.equal(baseline.machine.runner.provider, null);
  assert.deepEqual(baseline.sources.groups, ["startup", "sizes"]);
  assert.equal(baseline.sources.run, summary.runId);
  assert.equal(baseline.sources.summary, "summary.json.metrics");
  assert.deepEqual(baseline.metrics["startup.sidecar_health"], metrics["startup.sidecar_health"]);
  assert.deepEqual(baseline.metrics["sizes.install.sidecar"], metrics["sizes.install.sidecar"]);
  assert.equal(Object.hasOwn(baseline.thresholds.metrics, "ocsr.cold.first_request"), false);
  assert.equal(Object.hasOwn(baseline.thresholds.metrics, "ocsr.cold.spawn_to_response"), false);
  assert.ok(baseline.thresholds.metrics["ocsr.warm.recognize"]);
});

test("buildBaseline records the image class from a GitHub Actions run", () => {
  const summary = summaryWith({}, { machine: { ...measure().machine, runner: CI_RUNNER } });

  const baseline = buildBaseline(summary);

  assert.equal(baseline.status, "authoritative");
  assert.match(baseline.label, /Authoritative baseline/);
  assert.equal(baseline.machine.kind, "ci-runner");
  assert.equal(baseline.machine.runnerClass, "ubuntu-24.04");
  assert.equal(baseline.machine.runner.provider, "github-actions");
  assert.equal(baseline.machine.runner.imageOs, "ubuntu24");
  assert.equal(baseline.machine.runner.imageVersion, "20251201.1");
});

test("buildBaseline keeps the existing history when the baseline is re-recorded", () => {
  const history = [{ action: "initial-capture", reason: "first" }];

  const baseline = buildBaseline(summaryWith({ "startup.sidecar_health": timed(900, 1000) }), {
    history,
  });

  assert.deepEqual(baseline.history, history);
});

test("buildBaseline rejects an authoritative status outside the canonical classes", () => {
  assert.throws(
    () =>
      buildBaseline(summaryWith({}), {
        status: "authoritative",
        kind: "local-provisional",
      }),
    /authoritative baseline must be captured on the ci-runner or local-canonical class/,
  );
});

test("buildBaseline records an authoritative local-canonical baseline", () => {
  const baseline = buildBaseline(summaryWith({}), {
    kind: "local-canonical",
    status: "authoritative",
  });

  assert.equal(baseline.status, "authoritative");
  assert.match(baseline.label, /reference VM/);
  assert.equal(baseline.machine.kind, "local-canonical");
  assert.equal(baseline.machine.runnerClass, "reference-vm");
  assert.equal(baseline.machine.runner.provider, null);
});

// --- Comparison ------------------------------------------------------------

test("checkRun passes when the run stays inside the p50 and p95 thresholds", () => {
  const thresholds = { metrics: { "startup.sidecar_health": { p50Pct: 10, p95Pct: 20 } } };
  const baseline = baselineWith({ "startup.sidecar_health": timed(1000, 1200) }, thresholds);
  const actual = summaryWith({ "startup.sidecar_health": timed(1080, 1400) });

  const result = checkRun(actual, baseline);

  assert.equal(result.pass, true);
  assert.equal(result.failures.length, 0);
  assert.equal(result.checked, 1);
  assert.equal(result.checks.length, 2);
  assert.deepEqual(result.gated, ["startup.sidecar_health"]);
});

test("checkRun fails when p95 regresses above the threshold", () => {
  const thresholds = { metrics: { "startup.sidecar_health": { p50Pct: 10, p95Pct: 20 } } };
  const baseline = baselineWith({ "startup.sidecar_health": timed(1000, 1200) }, thresholds);
  const actual = summaryWith({ "startup.sidecar_health": timed(1010, 1500) });

  const result = checkRun(actual, baseline);

  assert.equal(result.pass, false);
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0].field, "p95");
  assert.ok(result.failures[0].allowed < 1500);
});

test("checkRun gates warm OCSR and leaves the cold first-load ungated", () => {
  const thresholds = { metrics: { "ocsr.warm.recognize": { p50Pct: 20, p95Pct: 30 } } };
  const baseline = baselineWith(
    {
      "ocsr.cold.first_request": timed(92_000, 92_000, 1),
      "ocsr.cold.spawn_to_response": timed(95_000, 95_000, 1),
      "ocsr.warm.recognize": timed(1500, 2000),
    },
    thresholds,
  );
  const actual = summaryWith({
    "ocsr.cold.first_request": timed(500_000, 500_000, 1),
    "ocsr.cold.spawn_to_response": timed(510_000, 510_000, 1),
    "ocsr.warm.recognize": timed(1600, 2100),
  });

  const result = checkRun(actual, baseline);

  assert.equal(result.pass, true);
  assert.deepEqual(result.gated, ["ocsr.warm.recognize"]);
  assert.ok(result.skipped.includes("ocsr.cold.first_request"));
  assert.ok(result.skipped.includes("ocsr.cold.spawn_to_response"));
});

test("checkRun fails when a gated metric is skipped in the run", () => {
  const thresholds = { metrics: { "ocsr.warm.recognize": { p50Pct: 20 } } };
  const baseline = baselineWith({ "ocsr.warm.recognize": timed(1500, 2000) }, thresholds);
  const actual = summaryWith({
    "ocsr.warm.recognize": skipped("models/manifest.json does not declare ocsr-handdrawn"),
  });

  const result = checkRun(actual, baseline);

  assert.equal(result.pass, false);
  assert.equal(result.failures[0].metric, "ocsr.warm.recognize");
  assert.match(result.failures[0].reason, /actual run skipped ocsr\.warm\.recognize/);
});

test("checkRun fails when a gated metric is missing from the run", () => {
  const thresholds = { metrics: { "filter.classify": { p50Pct: 20 } } };
  const baseline = baselineWith({ "filter.classify": timed(200, 300) }, thresholds);
  const actual = summaryWith({});

  const result = checkRun(actual, baseline);

  assert.equal(result.pass, false);
  assert.match(result.failures[0].reason, /actual run is missing metric filter\.classify/);
});

test("checkRun fails when the gated metric was skipped at capture time", () => {
  const thresholds = { metrics: { "ocsr.warm.recognize": { p50Pct: 20 } } };
  const baseline = baselineWith(
    { "ocsr.warm.recognize": skipped("stale sidecar does not list the model") },
    thresholds,
  );
  const actual = summaryWith({ "ocsr.warm.recognize": timed(1500, 2000) });

  const result = checkRun(actual, baseline);

  assert.equal(result.pass, false);
  assert.match(result.failures[0].reason, /baseline has no p50 for ocsr\.warm\.recognize/);
});

test("checkRun fails a cross-class comparison against the CI baseline", () => {
  const thresholds = { metrics: { "startup.sidecar_health": { p50Pct: 50 } } };
  const baseline = baselineWith({ "startup.sidecar_health": timed(1000, 1200) }, thresholds, {
    kind: "ci-runner",
    runnerClass: "ubuntu-24.04",
  });
  const actual = summaryWith({ "startup.sidecar_health": timed(1000, 1200) });

  const result = checkRun(actual, baseline);

  assert.equal(result.machine.sameClass, false);
  assert.equal(result.pass, false);
  assert.match(result.failures.at(-1).reason, /not a GitHub Actions job/);
  assert.equal(checkRun(actual, baseline, { allowCrossClass: true }).pass, true);
});

test("checkRun accepts the reference VM and rejects a CI run for it", () => {
  const thresholds = { metrics: { "startup.sidecar_health": { p50Pct: 50 } } };
  const baseline = baselineWith({ "startup.sidecar_health": timed(1000, 1200) }, thresholds, {
    kind: "local-canonical",
    status: "authoritative",
  });

  const local = summaryWith({ "startup.sidecar_health": timed(1000, 1200) });
  assert.equal(checkRun(local, baseline).pass, true);

  const ci = summaryWith(
    { "startup.sidecar_health": timed(1000, 1200) },
    { machine: { ...measure().machine, runner: CI_RUNNER } },
  );
  const cross = checkRun(ci, baseline);
  assert.equal(cross.machine.sameClass, false);
  assert.match(
    cross.failures.at(-1).reason,
    /baseline is local-canonical but this run is a GitHub Actions job/,
  );
});

test("checkRun rejects a different CPU count or memory on the reference VM", () => {
  const thresholds = { metrics: { "startup.sidecar_health": { p50Pct: 50 } } };
  const baseline = baselineWith({ "startup.sidecar_health": timed(1000, 1200) }, thresholds, {
    kind: "local-canonical",
    status: "authoritative",
  });
  const smaller = summaryWith(
    { "startup.sidecar_health": timed(1000, 1200) },
    { machine: { ...measure().machine, logicalCpus: 4, memoryBytes: 2_000_000_000 } },
  );

  const result = checkRun(smaller, baseline);

  assert.equal(result.machine.sameClass, false);
  assert.match(result.failures.at(-1).reason, /logical CPUs mismatch/);
});

test("compareMachineClass warns but stays in class when only ImageVersion changes", () => {
  const baseline = buildBaseline(
    summaryWith({}, { machine: { ...measure().machine, runner: CI_RUNNER } }),
  );
  const actual = summaryWith(
    {},
    {
      machine: {
        ...measure().machine,
        runner: { ...CI_RUNNER, imageVersion: "20260101.2" },
      },
    },
  );

  const machine = compareMachineClass(actual, baseline);

  assert.equal(machine.sameClass, true);
  assert.match(machine.warning, /ImageVersion differs/);
});

test("compareMachineClass rejects a different local CPU for a provisional baseline", () => {
  const baseline = buildBaseline(summaryWith({}));
  const actual = summaryWith(
    {},
    {
      machine: {
        ...measure().machine,
        cpu: { ...CPU, model: "Another CPU" },
      },
    },
  );

  const machine = compareMachineClass(actual, baseline);

  assert.equal(machine.sameClass, false);
  assert.match(machine.reason, /CPU model mismatch/);
});

test("formatReport prints passing checks, failures and the skipped set", () => {
  const thresholds = {
    metrics: {
      "startup.sidecar_health": { p50Pct: 10 },
      "ocsr.warm.recognize": { p50Pct: 20 },
    },
  };
  const baseline = baselineWith(
    {
      "startup.sidecar_health": timed(1000, 1200),
      "ocsr.cold.first_request": timed(92_000, 92_000, 1),
      "ocsr.warm.recognize": timed(1500, 2000),
    },
    thresholds,
  );
  const actual = summaryWith({
    "startup.sidecar_health": timed(1000, 1200),
    "ocsr.cold.first_request": timed(92_000, 92_000, 1),
    "ocsr.warm.recognize": timed(2000, 2500),
  });

  const report = formatReport(checkRun(actual, baseline));

  assert.match(report, /perf check: baseline provisional/);
  assert.match(report, /pass {2}startup\.sidecar_health p50/);
  assert.match(report, /fail {2}ocsr\.warm\.recognize p50/);
  assert.match(report, /not gated: ocsr\.cold\.first_request/);
  assert.match(report, /result: FAIL \(1 failure\)/);
});

// --- CLI -------------------------------------------------------------------

function tempRun(summary) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "chemistry-perf-check-"));
  const file = path.join(dir, "summary.json");
  writeFileSync(file, `${JSON.stringify(summary, null, 2)}\n`);
  return { dir, file };
}

function runCheckCli(args) {
  return spawnSync(process.execPath, [CHECK, ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
}

test("the CLI exits 0 for a passing run and 1 for a breach", () => {
  const thresholds = { metrics: { "startup.sidecar_health": { p50Pct: 10 } } };
  const baselineFile = path.join(
    mkdtempSync(path.join(os.tmpdir(), "chemistry-perf-baseline-")),
    "baseline.json",
  );
  const baseline = baselineWith({ "startup.sidecar_health": timed(1000, 1200) }, thresholds);
  writeFileSync(baselineFile, `${JSON.stringify(baseline, null, 2)}\n`);

  const passing = tempRun(summaryWith({ "startup.sidecar_health": timed(1050, 1250) }));
  const failing = tempRun(summaryWith({ "startup.sidecar_health": timed(1200, 1300) }));

  const pass = runCheckCli(["--run", passing.file, "--baseline", baselineFile]);
  const fail = runCheckCli(["--run", failing.file, "--baseline", baselineFile]);

  assert.equal(pass.status, 0, pass.stderr);
  assert.match(pass.stdout, /result: PASS/);
  assert.equal(fail.status, 1);
  assert.match(fail.stdout, /result: FAIL/);
});

test("the CLI exits 2 for a missing run and for a refused provisional overwrite", () => {
  const missing = runCheckCli(["--run", "/no/such/summary.json"]);

  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /run not found/);

  const run = tempRun(summaryWith({ "startup.sidecar_health": timed(1000, 1200) }));
  const baselineFile = path.join(
    mkdtempSync(path.join(os.tmpdir(), "chemistry-perf-baseline-")),
    "baseline.json",
  );
  writeFileSync(
    baselineFile,
    `${JSON.stringify(
      baselineWith(
        { "startup.sidecar_health": timed(1000, 1200) },
        { metrics: { "startup.sidecar_health": { p50Pct: 10 } } },
        { kind: "ci-runner", runnerClass: "ubuntu-24.04" },
      ),
      null,
      2,
    )}\n`,
  );

  const refused = runCheckCli([
    "--record",
    "--run",
    run.file,
    "--baseline",
    baselineFile,
    "--status",
    "provisional",
    "--kind",
    "local-provisional",
  ]);

  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /refusing to replace an authoritative baseline/);
});

test("the CLI records a baseline from a run and appends history", () => {
  const run = tempRun(summaryWith({ "startup.sidecar_health": timed(900, 1000) }));
  const baselineFile = path.join(
    mkdtempSync(path.join(os.tmpdir(), "chemistry-perf-baseline-")),
    "baseline.json",
  );

  const recorded = runCheckCli([
    "--record",
    "--run",
    run.file,
    "--baseline",
    baselineFile,
    "--reason",
    "provisional capture",
  ]);

  assert.equal(recorded.status, 0, recorded.stderr);
  const baseline = JSON.parse(readFileSync(baselineFile, "utf8"));
  assert.equal(baseline.kind, "perf-baseline");
  assert.equal(baseline.status, "provisional");
  assert.equal(baseline.machine.kind, "local-provisional");
  assert.equal(baseline.history.length, 1);
  assert.equal(baseline.history[0].reason, "provisional capture");
  assert.equal(baseline.metrics["startup.sidecar_health"].p50, 900);
});
