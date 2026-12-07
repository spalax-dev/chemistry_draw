// Pure aggregation and threshold comparison for US-02 performance measurements.
//
// The measurement driver (`scripts/perf/measure.mjs`) collects raw samples and
// writes them under `build/benchmarks/perf/<timestamp>/`. Nothing that decides a
// number lives in the driver: this module owns the percentile rule, the sample
// summary and the baseline/threshold comparison that the future `--check` mode
// (ACT-04) will call. It performs no I/O, reads no clock and touches no process,
// so its contract is unit-tested in `scripts/lib/perf-stats.test.mjs`.
//
// Contract:
//
// - `percentile(values, p)` uses the nearest-rank definition, index
//   `ceil(p / 100 * n) - 1`, the same rule as the Phase D protocol
//   (`docs/benchmarks/model-parity.md` §3.4). It returns `null` for an empty
//   sample instead of a misleading zero.
// - `summarizeRun(values)` returns `{ n, min, max, mean, p50, p95 }`. An empty
//   sample has `n: 0` and every statistic `null`.
// - Metric maps are flat objects keyed by a stable name such as
//   `"startup.sidecar_health"` or `"ocsr.warm.recognize"`. Each entry either
//   carries `p50`/`p95` (timed metrics) or `value` (sizes and point-in-time
//   measurements). A skipped entry carries `status: "skipped"` and a `reason`.
// - `compareToBaseline(actual, baseline, thresholds)` only checks the metrics
//   named in `thresholds.metrics` (plus `thresholds.default`, when supplied).
//   It never infers a gate from metrics that were not listed, so cold OCSR can
//   be recorded without gating while warm OCSR is gated.
//
// Threshold fields (all are optional per metric, at least one is required):
//
// | Field       | Meaning                                                   |
// | ----------- | --------------------------------------------------------- |
// | `p50Pct`    | allowed p50 increase over baseline, in percent            |
// | `p95Pct`    | allowed p95 increase over baseline, in percent            |
// | `valuePct`  | allowed `value` increase over baseline, in percent        |
// | `p50Abs`    | allowed p50 increase over baseline, in baseline units     |
// | `p95Abs`    | allowed p95 increase over baseline, in baseline units     |
// | `valueAbs`  | allowed `value` increase over baseline, in baseline units |
//
// `p50Pct` and `p50Abs` are mutually exclusive for the same percentile (same
// for p95/value): mixing a relative and an absolute rule would make the
// effective tolerance ambiguous. Percentages must be non-negative, because
// these metrics regress upward; an improvement passes.

/** Percentile fields and their threshold suffixes. */
const FIELDS = [
  ["p50", "p50Pct", "p50Abs"],
  ["p95", "p95Pct", "p95Abs"],
  ["value", "valuePct", "valueAbs"],
];

const ALLOWED_THRESHOLD_KEYS = new Set(FIELDS.flatMap(([, pct, abs]) => [pct, abs]));

function assertNumberArray(values, label) {
  if (!Array.isArray(values)) {
    throw new Error(`${label} expects an array of numbers`);
  }
  for (const value of values) {
    if (!Number.isFinite(value)) {
      throw new Error(`${label} contains a non-finite value: ${String(value)}`);
    }
  }
}

/**
 * Nearest-rank percentile over a copy of `values`.
 *
 * `p` is a percentage in `(0, 100]`. An empty sample returns `null`; the caller
 * must distinguish "not measured" from a real zero.
 */
export function percentile(values, p) {
  assertNumberArray(values, "percentile");
  if (values.length === 0) return null;
  if (!Number.isFinite(p) || p <= 0 || p > 100) {
    throw new Error(`percentile expects p in (0, 100], got ${String(p)}`);
  }

  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[index];
}

/**
 * Summarize one measured metric.
 *
 * Percentiles are nearest-rank. `mean` is reported for context only; gates use
 * p50/p95. An empty sample returns nulls rather than zeros so a skipped group
 * cannot be mistaken for a fast one.
 */
export function summarizeRun(values) {
  assertNumberArray(values, "summarizeRun");
  if (values.length === 0) {
    return { n: 0, min: null, max: null, mean: null, p50: null, p95: null };
  }

  const sum = values.reduce((total, value) => total + value, 0);
  return {
    n: values.length,
    min: Math.min(...values),
    max: Math.max(...values),
    mean: sum / values.length,
    p50: percentile(values, 50),
    p95: percentile(values, 95),
  };
}

function validateThresholdEntry(metric, entry) {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
    throw new Error(`threshold for ${metric} must be an object`);
  }

  let fields = 0;
  for (const key of Object.keys(entry)) {
    if (!ALLOWED_THRESHOLD_KEYS.has(key)) {
      throw new Error(`threshold for ${metric} has unknown field ${JSON.stringify(key)}`);
    }
  }

  for (const [, pctKey, absKey] of FIELDS) {
    const hasPct = entry[pctKey] !== undefined;
    const hasAbs = entry[absKey] !== undefined;
    if (hasPct && hasAbs) {
      throw new Error(`threshold for ${metric} cannot combine ${pctKey} and ${absKey}; choose one`);
    }
    if (hasPct) {
      if (!Number.isFinite(entry[pctKey]) || entry[pctKey] < 0) {
        throw new Error(`${pctKey} for ${metric} must be a non-negative number`);
      }
      fields += 1;
    }
    if (hasAbs) {
      if (!Number.isFinite(entry[absKey]) || entry[absKey] < 0) {
        throw new Error(`${absKey} for ${metric} must be a non-negative number`);
      }
      fields += 1;
    }
  }

  if (fields === 0) {
    throw new Error(`threshold for ${metric} needs at least one of the p50/p95/value rules`);
  }
}

function numeric(entry, field) {
  if (entry === null || typeof entry !== "object") return null;
  if (entry.status === "skipped") return null;
  const value = entry[field];
  return Number.isFinite(value) ? value : null;
}

function checkOne(metric, field, threshold, actualEntry, baselineEntry) {
  const [pctKey, absKey] = FIELDS.find(([name]) => name === field).slice(1);
  const actual = numeric(actualEntry, field);
  const baseline = numeric(baselineEntry, field);

  const base = {
    metric,
    field,
    actual,
    baseline,
    allowed: null,
    delta: null,
    deltaPct: null,
  };

  if (baseline === null) {
    return {
      ...base,
      status: "fail",
      reason: `baseline has no ${field} for ${metric}`,
    };
  }
  if (actual === null) {
    return {
      ...base,
      status: "fail",
      reason: `actual run has no ${field} for ${metric}`,
    };
  }

  const allowed =
    threshold[pctKey] !== undefined
      ? baseline * (1 + threshold[pctKey] / 100)
      : baseline + threshold[absKey];
  const delta = actual - baseline;
  const deltaPct = baseline === 0 ? null : (delta / baseline) * 100;

  return {
    ...base,
    allowed,
    delta,
    deltaPct,
    status: actual <= allowed ? "pass" : "fail",
    reason:
      actual <= allowed
        ? null
        : `${field} ${actual} exceeds the allowed ${allowed} (baseline ${baseline})`,
  };
}

/**
 * Compare an actual metric map against a baseline and its thresholds.
 *
 * `actual` and `baseline` are flat maps produced by `scripts/perf/measure.mjs`
 * (`summary.json.metrics`). `thresholds` is:
 *
 * ```js
 * {
 *   default: { p50Pct: 10, p95Pct: 20 },   // optional, for unlisted metrics
 *   metrics: {
 *     "startup.sidecar_health": { p50Pct: 15 },
 *     "ocsr.warm.recognize": { p50Pct: 20, p95Pct: 25 },
 *     "sizes.download.total": { valuePct: 5 },
 *   },
 * }
 * ```
 *
 * Only named metrics are checked. A metric named in `thresholds.metrics` but
 * absent from either map fails with `missing-actual`/`missing-baseline`: a gate
 * that silently disappears is worse than a red gate. Entries outside the
 * checked set land in `skipped`. Unit mismatches fail rather than comparing
 * milliseconds with bytes.
 */
export function compareToBaseline(actual, baseline, thresholds) {
  if (actual === null || typeof actual !== "object" || Array.isArray(actual)) {
    throw new Error("compareToBaseline expects an actual metric object");
  }
  if (baseline === null || typeof baseline !== "object" || Array.isArray(baseline)) {
    throw new Error("compareToBaseline expects a baseline metric object");
  }
  if (thresholds === null || typeof thresholds !== "object" || Array.isArray(thresholds)) {
    throw new Error("compareToBaseline expects a thresholds object");
  }

  const explicit = thresholds.metrics ?? {};
  if (explicit === null || typeof explicit !== "object" || Array.isArray(explicit)) {
    throw new Error("thresholds.metrics must be an object");
  }
  if (thresholds.default !== undefined) {
    validateThresholdEntry("<default>", thresholds.default);
  }
  for (const [metric, entry] of Object.entries(explicit)) {
    validateThresholdEntry(metric, entry);
  }

  const checks = [];
  const checked = new Set();

  // Explicit metrics first: they are the gate contract. Default rules apply
  // only to metrics the caller did not name.
  for (const [metric, entry] of Object.entries(explicit)) {
    checked.add(metric);
    const actualEntry = actual[metric];
    const baselineEntry = baseline[metric];

    if (baselineEntry === undefined || baselineEntry === null) {
      checks.push({
        metric,
        field: null,
        status: "fail",
        reason: `baseline is missing metric ${metric}`,
      });
      continue;
    }
    if (actualEntry === undefined || actualEntry === null || actualEntry.status === "skipped") {
      checks.push({
        metric,
        field: null,
        status: "fail",
        reason:
          actualEntry?.reason !== undefined
            ? `actual run skipped ${metric}: ${actualEntry.reason}`
            : `actual run is missing metric ${metric}`,
      });
      continue;
    }
    if (
      actualEntry.unit !== undefined &&
      baselineEntry.unit !== undefined &&
      actualEntry.unit !== baselineEntry.unit
    ) {
      checks.push({
        metric,
        field: null,
        status: "fail",
        reason: `unit mismatch for ${metric}: ${actualEntry.unit} vs ${baselineEntry.unit}`,
      });
      continue;
    }

    for (const [field, pctKey, absKey] of FIELDS) {
      if (entry[pctKey] === undefined && entry[absKey] === undefined) continue;
      checks.push(checkOne(metric, field, entry, actualEntry, baselineEntry));
    }
  }

  if (thresholds.default !== undefined) {
    for (const [metric, actualEntry] of Object.entries(actual)) {
      if (checked.has(metric)) continue;
      if (actualEntry === null || typeof actualEntry !== "object") continue;
      checked.add(metric);
      const baselineEntry = baseline[metric];
      if (baselineEntry === undefined || baselineEntry === null) {
        checks.push({
          metric,
          field: null,
          status: "fail",
          reason: `baseline is missing metric ${metric}`,
        });
        continue;
      }
      if (actualEntry.status === "skipped") {
        checks.push({
          metric,
          field: null,
          status: "fail",
          reason: `actual run skipped ${metric}: ${actualEntry.reason}`,
        });
        continue;
      }
      if (
        actualEntry.unit !== undefined &&
        baselineEntry.unit !== undefined &&
        actualEntry.unit !== baselineEntry.unit
      ) {
        checks.push({
          metric,
          field: null,
          status: "fail",
          reason: `unit mismatch for ${metric}: ${actualEntry.unit} vs ${baselineEntry.unit}`,
        });
        continue;
      }

      for (const [field, pctKey, absKey] of FIELDS) {
        if (thresholds.default[pctKey] === undefined && thresholds.default[absKey] === undefined) {
          continue;
        }
        if (numeric(actualEntry, field) === null) continue;
        checks.push(checkOne(metric, field, thresholds.default, actualEntry, baselineEntry));
      }
    }
  }

  const failures = checks.filter((check) => check.status === "fail");
  const skipped = Object.keys(actual).filter((metric) => !checked.has(metric));

  return {
    pass: failures.length === 0,
    checked: checked.size,
    skipped,
    failures,
    checks,
  };
}
