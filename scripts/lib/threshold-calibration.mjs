// Pure threshold-calibration layer for US-08.
//
// The calibration driver (`scripts/calibrate/thresholds.mjs`) needs the
// toolchain datasets, the installed models and a running sidecar, so every rule
// that can be decided from the measured scores alone lives here and is
// unit-tested by `scripts/lib/threshold-calibration.test.mjs`.
//
// Contract (see `docs/benchmarks/threshold-calibration.md`, written by ACT-04):
//
// - The classifier calls `POST /v2/filter/classify` once per curated image and
//   records the response `score`. The sidecar predicts `structure` exactly when
//   `score <= threshold`, so a candidate threshold **includes** every row whose
//   score is less than or equal to it. The curve walks the distinct scores in
//   ascending order, which makes recall monotonically non-decreasing; precision
//   moves with every added true or false positive and is not monotonic.
// - `precisionRecallCurve` returns one point per distinct score, in ascending
//   threshold order. `pointAtThreshold` evaluates the same counts at an
//   arbitrary threshold (the current manifest value) so the before/after table
//   compares like with like.
// - `selectThresholdAtRecallFloor` maximises F1 among the points whose recall is
//   at least the floor (default 0.95). Ties keep the **lowest** threshold, which
//   is the more conservative gate (equal F1, no extra structure predictions).
//   If no point reaches the floor the function throws: a threshold is never
//   invented.
// - `summarizeConfidence` and `confidenceGateEffect` describe the OCSR
//   `confidence` distribution. The gate rejects `confidence < threshold` (the
//   comparison is strict; the boundary is accepted), matching
//   `service::recognition::accept_prediction`.
// - `renderBeforeAfterTable` is the Markdown shape the report uses for the
//   current value against the measured proposal.
//
// All inputs are plain objects; nothing here opens a file, a socket or a model.

import { NO_STRUCTURE, STRUCTURE, percentile } from "./model-parity.mjs";

/** Default recall floor for the classifier selection. */
export const DEFAULT_RECALL_FLOOR = 0.95;

/** Percentiles reported for a confidence sample. */
const CONFIDENCE_PERCENTILES = [10, 50, 90, 95];

function assertRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("threshold calibration needs at least one row");
  }
}

function assertScore(row, index) {
  if (row === null || typeof row !== "object" || Array.isArray(row)) {
    throw new Error(`row ${index} is not an object`);
  }
  if (!Number.isFinite(row.score)) {
    throw new Error(`row ${index} has a non-finite score`);
  }
  if (row.expected !== STRUCTURE && row.expected !== NO_STRUCTURE) {
    throw new Error(
      `row ${index} has expected ${JSON.stringify(row.expected)}; ` +
        `expected ${STRUCTURE} or ${NO_STRUCTURE}`,
    );
  }
}

function metricsFromCounts({ tp, fp, fn, tn }) {
  const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { tp, fp, fn, tn, precision, recall, f1 };
}

/**
 * Build the precision/recall curve over `{ score, expected }` rows.
 *
 * `expected` is the binary ground truth (`structure` is the positive class).
 * Reactions are not passed in: the driver drops rows whose category has no
 * binary label. Both classes must be present, otherwise recall or precision is
 * undefined and the threshold would be meaningless.
 *
 * Returns an ascending array of
 * `{ threshold, tp, fp, fn, tn, precision, recall, f1 }`. A threshold equal to a
 * score includes that score (`score <= threshold`).
 */
export function precisionRecallCurve(rows) {
  assertRows(rows);

  let positives = 0;
  let negatives = 0;
  const scored = rows.map((row, index) => {
    assertScore(row, index);
    if (row.expected === STRUCTURE) positives += 1;
    else negatives += 1;
    return { score: row.score, positive: row.expected === STRUCTURE };
  });

  if (positives === 0) {
    throw new Error(`the curve needs at least one ${STRUCTURE} row (positive class)`);
  }
  if (negatives === 0) {
    throw new Error(`the curve needs at least one ${NO_STRUCTURE} row (negative class)`);
  }

  scored.sort((a, b) => a.score - b.score);

  const points = [];
  let tp = 0;
  let fp = 0;
  let index = 0;
  while (index < scored.length) {
    const threshold = scored[index].score;
    while (index < scored.length && scored[index].score === threshold) {
      if (scored[index].positive) tp += 1;
      else fp += 1;
      index += 1;
    }
    points.push({
      threshold,
      ...metricsFromCounts({ tp, fp, fn: positives - tp, tn: negatives - fp }),
    });
  }

  return points;
}

/**
 * Evaluate the classifier at an arbitrary threshold.
 *
 * Used for the "before" side of the report (the current manifest threshold),
 * which generally is not one of the measured scores. The inclusivity matches the
 * sidecar: `score <= threshold` predicts `structure`.
 */
export function pointAtThreshold(rows, threshold) {
  assertRows(rows);
  if (!Number.isFinite(threshold)) {
    throw new Error(`pointAtThreshold expects a finite threshold, got ${threshold}`);
  }

  let positives = 0;
  let negatives = 0;
  let tp = 0;
  let fp = 0;
  rows.forEach((row, index) => {
    assertScore(row, index);
    const positive = row.expected === STRUCTURE;
    if (positive) positives += 1;
    else negatives += 1;
    if (row.score <= threshold) {
      if (positive) tp += 1;
      else fp += 1;
    }
  });

  if (positives === 0 || negatives === 0) {
    throw new Error("pointAtThreshold needs both classes to compute precision and recall");
  }

  return {
    threshold,
    ...metricsFromCounts({ tp, fp, fn: positives - tp, tn: negatives - fp }),
  };
}

/**
 * Select the threshold that maximises F1 subject to a recall floor.
 *
 * `curve` is the output of `precisionRecallCurve`. A floor of `0` is rejected
 * because it would make the selection independent of recall; a floor above the
 * highest attainable recall throws instead of returning a made-up value.
 *
 * Ties on F1 keep the lowest threshold (ascending order keeps the first), which
 * is the conservative operating point: equal F1 with fewer `structure` rows.
 */
export function selectThresholdAtRecallFloor(curve, recallFloor = DEFAULT_RECALL_FLOOR) {
  if (!Array.isArray(curve) || curve.length === 0) {
    throw new Error("selectThresholdAtRecallFloor needs a non-empty curve");
  }
  if (!Number.isFinite(recallFloor) || recallFloor <= 0 || recallFloor > 1) {
    throw new Error(`recall floor must be in (0, 1], got ${recallFloor}`);
  }

  const feasible = curve.filter((point) => point.recall >= recallFloor);
  if (feasible.length === 0) {
    const best = curve[curve.length - 1];
    throw new Error(
      `no candidate threshold reaches recall ${recallFloor}; ` +
        `the highest attainable recall is ${best?.recall ?? "unknown"}`,
    );
  }

  let selected = feasible[0];
  for (const point of feasible.slice(1)) {
    if (point.f1 > selected.f1) selected = point;
  }

  return { ...selected, recallFloor };
}

/**
 * Summarise a confidence sample with nearest-rank percentiles.
 *
 * An empty sample returns `n: 0` and null statistics instead of zeros; the
 * driver fails when a dataset produced no confidence at all.
 */
export function summarizeConfidence(values) {
  if (!Array.isArray(values)) {
    throw new Error("summarizeConfidence expects an array of numbers");
  }
  if (values.some((value) => !Number.isFinite(value))) {
    throw new Error("summarizeConfidence expects only finite numbers");
  }
  if (values.length === 0) {
    return { n: 0, min: null, max: null, mean: null, ...percentileFields(values) };
  }

  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return {
    n: values.length,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    mean,
    ...percentileFields(values),
  };
}

function percentileFields(values) {
  const fields = {};
  for (const p of CONFIDENCE_PERCENTILES) {
    fields[`p${p}`] = values.length === 0 ? null : percentile(values, p);
  }
  return fields;
}

/**
 * Effect of the OCSR confidence gate on a sample.
 *
 * The pipeline rejects `confidence < threshold` (strict), so a confidence equal
 * to the threshold is accepted. Rates are null for an empty sample.
 */
export function confidenceGateEffect(values, threshold) {
  if (!Array.isArray(values)) {
    throw new Error("confidenceGateEffect expects an array of numbers");
  }
  if (values.some((value) => !Number.isFinite(value))) {
    throw new Error("confidenceGateEffect expects only finite numbers");
  }
  if (!Number.isFinite(threshold)) {
    throw new Error(`confidenceGateEffect expects a finite threshold, got ${threshold}`);
  }

  const n = values.length;
  const below = values.filter((value) => value < threshold).length;
  return {
    n,
    threshold,
    below,
    atOrAbove: n - below,
    belowRate: n === 0 ? null : below / n,
    atOrAboveRate: n === 0 ? null : (n - below) / n,
  };
}

/**
 * Render a before/after Markdown table.
 *
 * Rows are `{ metric, before, after, delta? }`. `before`/`after` are strings or
 * numbers; `delta` is optional and defaults to `after - before` when both sides
 * are numbers. Null/undefined renders as `—`. Pipes are escaped so a metric name
 * cannot break the table.
 */
export function renderBeforeAfterTable(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("renderBeforeAfterTable needs at least one row");
  }

  const lines = ["| Metric | Before | After | Δ |", "| --- | --- | --- | --- |"];
  for (const row of rows) {
    if (row === null || typeof row !== "object" || typeof row.metric !== "string") {
      throw new Error("each before/after row needs a string metric");
    }
    lines.push(
      `| ${cell(row.metric)} | ${cell(row.before)} | ${cell(row.after)} | ${deltaCell(row)} |`,
    );
  }
  return lines.join("\n");
}

function cell(value) {
  if (value === null || value === undefined) return "—";
  return String(value).replace(/\|/g, "\\|");
}

function deltaCell(row) {
  if (row.delta !== undefined) return cell(row.delta);
  if (typeof row.before !== "number" || typeof row.after !== "number") return "—";
  const delta = Number((row.after - row.before).toFixed(4));
  const sign = delta > 0 ? "+" : "";
  return `${sign}${delta}`;
}
