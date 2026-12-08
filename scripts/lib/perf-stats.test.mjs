// Contract tests for the pure performance aggregation layer.
//
// These tests own the rules the measurement driver and the future `--check`
// mode rely on: nearest-rank percentiles, the sample summary, and the
// baseline/threshold comparison. Every fixture is synthetic; no sidecar, no
// model, no clock and no network.

import assert from "node:assert/strict";
import test from "node:test";

import { compareToBaseline, percentile, summarizeRun } from "./perf-stats.mjs";

// --- Percentiles -----------------------------------------------------------

test("percentile uses the nearest-rank index with four samples", () => {
  const values = [40, 10, 30, 20];

  assert.equal(percentile(values, 50), 20);
  assert.equal(percentile(values, 95), 40);
  assert.equal(percentile(values, 100), 40);
});

test("percentile keeps the pinned Phase D ranks for n=300", () => {
  const values = Array.from({ length: 300 }, (_, index) => index + 1);

  assert.equal(percentile(values, 50), 150);
  assert.equal(percentile(values, 95), 285);
});

test("percentile returns null for an empty sample instead of zero", () => {
  assert.equal(percentile([], 50), null);
});

test("percentile rejects an invalid p or a non-numeric sample", () => {
  assert.throws(() => percentile([1, 2], 0), /p in \(0, 100\]/);
  assert.throws(() => percentile([1, 2], 101), /p in \(0, 100\]/);
  assert.throws(() => percentile("1,2", 50), /array of numbers/);
  assert.throws(() => percentile([1, Number.NaN], 50), /non-finite/);
});

// --- Run summary -----------------------------------------------------------

test("summarizeRun reports n, min, max, mean, p50 and p95", () => {
  assert.deepEqual(summarizeRun([4, 1, 3, 2]), {
    n: 4,
    min: 1,
    max: 4,
    mean: 2.5,
    p50: 2,
    p95: 4,
  });
});

test("summarizeRun keeps every statistic null for an empty sample", () => {
  assert.deepEqual(summarizeRun([]), {
    n: 0,
    min: null,
    max: null,
    mean: null,
    p50: null,
    p95: null,
  });
});

test("summarizeRun rejects a non-finite sample", () => {
  assert.throws(() => summarizeRun([1, Infinity]), /non-finite/);
});

// --- Threshold comparison --------------------------------------------------

function metrics(entries) {
  return Object.fromEntries(
    Object.entries(entries).map(([key, value]) => [
      key,
      { status: "measured", unit: "ms", ...value },
    ]),
  );
}

test("compareToBaseline passes when p50 and p95 stay inside their thresholds", () => {
  const actual = metrics({ "startup.sidecar_health": { p50: 105, p95: 118 } });
  const baseline = metrics({ "startup.sidecar_health": { p50: 100, p95: 100 } });

  const result = compareToBaseline(actual, baseline, {
    metrics: { "startup.sidecar_health": { p50Pct: 10, p95Pct: 20 } },
  });

  assert.equal(result.pass, true);
  assert.equal(result.checked, 1);
  assert.equal(result.checks.length, 2);
  assert.equal(result.failures.length, 0);
});

test("compareToBaseline fails on a p50 regression above the relative threshold", () => {
  const actual = metrics({ "startup.sidecar_health": { p50: 111, p95: 111 } });
  const baseline = metrics({ "startup.sidecar_health": { p50: 100, p95: 100 } });

  const result = compareToBaseline(actual, baseline, {
    metrics: { "startup.sidecar_health": { p50Pct: 10 } },
  });

  assert.equal(result.pass, false);
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0].field, "p50");
  assert.equal(result.failures[0].actual, 111);
  assert.ok(Math.abs(result.failures[0].allowed - 110) < 1e-9);
});

test("compareToBaseline supports an absolute allowance", () => {
  const baseline = metrics({ "startup.sidecar_health": { p50: 100, p95: 200 } });
  const thresholds = {
    metrics: { "startup.sidecar_health": { p50Abs: 5, p95Abs: 10 } },
  };

  assert.equal(
    compareToBaseline(
      metrics({ "startup.sidecar_health": { p50: 105, p95: 210 } }),
      baseline,
      thresholds,
    ).pass,
    true,
  );
  assert.equal(
    compareToBaseline(
      metrics({ "startup.sidecar_health": { p50: 106, p95: 210 } }),
      baseline,
      thresholds,
    ).pass,
    false,
  );
});

test("compareToBaseline fails when the actual metric was skipped", () => {
  const actual = {
    "ocsr.warm.recognize": { status: "skipped", unit: "ms", reason: "sidecar is missing" },
  };
  const baseline = metrics({ "ocsr.warm.recognize": { p50: 1000, p95: 2000 } });

  const result = compareToBaseline(actual, baseline, {
    metrics: { "ocsr.warm.recognize": { p50Pct: 20 } },
  });

  assert.equal(result.pass, false);
  assert.equal(
    result.failures[0].reason,
    "actual run skipped ocsr.warm.recognize: sidecar is missing",
  );
});

test("compareToBaseline fails when the actual run is missing a gated metric", () => {
  const baseline = metrics({ "ocsr.warm.recognize": { p50: 1000, p95: 2000 } });

  const result = compareToBaseline({}, baseline, {
    metrics: { "ocsr.warm.recognize": { p50Pct: 20 } },
  });

  assert.equal(result.pass, false);
  assert.match(result.failures[0].reason, /actual run is missing/);
});

test("compareToBaseline fails when the baseline is missing a gated metric", () => {
  const actual = metrics({ "ocsr.warm.recognize": { p50: 1000, p95: 2000 } });

  const result = compareToBaseline(
    actual,
    {},
    {
      metrics: { "ocsr.warm.recognize": { p50Pct: 20 } },
    },
  );

  assert.equal(result.pass, false);
  assert.match(result.failures[0].reason, /baseline is missing/);
});

test("compareToBaseline only checks explicitly named metrics", () => {
  const actual = metrics({
    "ocsr.cold.first_request": { p50: 92000, p95: 92000 },
    "ocsr.warm.recognize": { p50: 1700, p95: 3500 },
  });
  const baseline = metrics({
    "ocsr.cold.first_request": { p50: 90000, p95: 90000 },
    "ocsr.warm.recognize": { p50: 1600, p95: 3300 },
  });

  const result = compareToBaseline(actual, baseline, {
    metrics: { "ocsr.warm.recognize": { p50Pct: 10, p95Pct: 10 } },
  });

  assert.equal(result.pass, true);
  assert.equal(result.checked, 1);
  assert.deepEqual(result.skipped, ["ocsr.cold.first_request"]);
});

test("compareToBaseline applies default thresholds only to unlisted metrics", () => {
  const actual = metrics({ a: { p50: 110, p95: 500 } });
  const baseline = metrics({ a: { p50: 100, p95: 100 } });

  const result = compareToBaseline(actual, baseline, {
    default: { p50Pct: 20 },
    metrics: {},
  });

  assert.equal(result.pass, true);
  assert.equal(result.checks.length, 1);
  assert.equal(result.checks[0].field, "p50");
});

test("compareToBaseline fails on a unit mismatch instead of comparing units", () => {
  const actual = {
    "sizes.download.total": { status: "measured", unit: "bytes", value: 100 },
  };
  const baseline = {
    "sizes.download.total": { status: "measured", unit: "ms", value: 100 },
  };

  const result = compareToBaseline(actual, baseline, {
    metrics: { "sizes.download.total": { valuePct: 5 } },
  });

  assert.equal(result.pass, false);
  assert.match(result.failures[0].reason, /unit mismatch/);
});

test("compareToBaseline compares a point-in-time value", () => {
  const actual = {
    "sizes.download.total": { status: "measured", unit: "bytes", value: 105 },
  };
  const baseline = {
    "sizes.download.total": { status: "measured", unit: "bytes", value: 100 },
  };

  assert.equal(
    compareToBaseline(actual, baseline, {
      metrics: { "sizes.download.total": { valuePct: 5 } },
    }).pass,
    true,
  );
  assert.equal(
    compareToBaseline(
      { "sizes.download.total": { status: "measured", unit: "bytes", value: 106 } },
      baseline,
      { metrics: { "sizes.download.total": { valuePct: 5 } } },
    ).pass,
    false,
  );
});

test("compareToBaseline fails when the baseline value is zero and the actual grows", () => {
  const actual = {
    "sizes.download.total": { status: "measured", unit: "bytes", value: 1 },
  };
  const baseline = {
    "sizes.download.total": { status: "measured", unit: "bytes", value: 0 },
  };

  const result = compareToBaseline(actual, baseline, {
    metrics: { "sizes.download.total": { valuePct: 5 } },
  });

  assert.equal(result.pass, false);
  assert.equal(result.failures[0].deltaPct, null);
});

test("compareToBaseline rejects ambiguous or malformed thresholds", () => {
  const actual = metrics({ a: { p50: 1, p95: 1 } });
  const baseline = metrics({ a: { p50: 1, p95: 1 } });

  assert.throws(
    () => compareToBaseline(actual, baseline, { metrics: { a: { p50Pct: 5, p50Abs: 5 } } }),
    /cannot combine/,
  );
  assert.throws(
    () => compareToBaseline(actual, baseline, { metrics: { a: { p50pct: 5 } } }),
    /unknown field/,
  );
  assert.throws(
    () => compareToBaseline(actual, baseline, { metrics: { a: { p50Pct: -1 } } }),
    /non-negative/,
  );
  assert.throws(() => compareToBaseline(actual, baseline, { metrics: { a: {} } }), /at least one/);
});

test("compareToBaseline does not mutate its inputs", () => {
  const actual = metrics({ a: { p50: 100, p95: 200 } });
  const baseline = metrics({ a: { p50: 100, p95: 200 } });
  const thresholds = { metrics: { a: { p50Pct: 10 } } };
  const snapshot = JSON.stringify({ actual, baseline, thresholds });

  compareToBaseline(actual, baseline, thresholds);

  assert.equal(JSON.stringify({ actual, baseline, thresholds }), snapshot);
});
