// Contract tests for the pure threshold-calibration layer (US-08).
//
// Every fixture is synthetic: no sidecar, no model, no dataset and no clock.
// The tests pin the direction of the classifier score (structure when
// `score <= threshold`), the F1-at-recall-floor selection, the confidence
// percentiles/gate and the before/after Markdown shape.

import assert from "node:assert/strict";
import test from "node:test";

import { NO_STRUCTURE, STRUCTURE } from "./model-parity.mjs";
import {
  confidenceGateEffect,
  pointAtThreshold,
  precisionRecallCurve,
  renderBeforeAfterTable,
  selectThresholdAtRecallFloor,
  summarizeConfidence,
} from "./threshold-calibration.mjs";

// Positives at 0.1/0.2/0.3; negatives at 0.25/0.4/0.9 (ascending scores).
const CURVE_ROWS = [
  { score: 0.1, expected: STRUCTURE },
  { score: 0.2, expected: STRUCTURE },
  { score: 0.25, expected: NO_STRUCTURE },
  { score: 0.3, expected: STRUCTURE },
  { score: 0.4, expected: NO_STRUCTURE },
  { score: 0.9, expected: NO_STRUCTURE },
];

// Equal best F1 at 0.1 and 0.9; 0.1 has the lower recall.
const TIE_ROWS = [
  { score: 0.1, expected: STRUCTURE },
  { score: 0.2, expected: NO_STRUCTURE },
  { score: 0.3, expected: NO_STRUCTURE },
  { score: 0.9, expected: STRUCTURE },
];

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} != ${expected}`);
}

// --- Precision/recall curve -------------------------------------------------

test("precisionRecallCurve walks distinct scores in ascending order", () => {
  const curve = precisionRecallCurve(CURVE_ROWS);

  assert.deepEqual(
    curve.map((point) => point.threshold),
    [0.1, 0.2, 0.25, 0.3, 0.4, 0.9],
  );
});

test("a threshold includes the score equal to it (score <= threshold)", () => {
  const curve = precisionRecallCurve(CURVE_ROWS);
  const at025 = curve.find((point) => point.threshold === 0.25);

  assert.deepEqual(
    { tp: at025.tp, fp: at025.fp, fn: at025.fn, tn: at025.tn },
    { tp: 2, fp: 1, fn: 1, tn: 2 },
  );
  close(at025.precision, 2 / 3);
  close(at025.recall, 2 / 3);
});

test("precisionRecallCurve reports precision, recall and F1 per point", () => {
  const curve = precisionRecallCurve(CURVE_ROWS);
  const at03 = curve.find((point) => point.threshold === 0.3);

  close(at03.precision, 0.75);
  close(at03.recall, 1);
  close(at03.f1, 6 / 7);
});

test("recall never decreases as the threshold grows", () => {
  const curve = precisionRecallCurve(CURVE_ROWS);

  for (let index = 1; index < curve.length; index += 1) {
    assert.ok(curve[index].recall >= curve[index - 1].recall);
    assert.ok(curve[index].precision >= 0 && curve[index].precision <= 1);
  }
});

test("precisionRecallCurve rejects an empty sample or a missing class", () => {
  assert.throws(() => precisionRecallCurve([]), /at least one row/);
  assert.throws(
    () => precisionRecallCurve([{ score: 0.1, expected: STRUCTURE }]),
    /negative class/,
  );
  assert.throws(
    () => precisionRecallCurve([{ score: 0.1, expected: NO_STRUCTURE }]),
    /positive class/,
  );
});

test("precisionRecallCurve rejects malformed rows", () => {
  assert.throws(
    () => precisionRecallCurve([{ score: Number.NaN, expected: STRUCTURE }]),
    /finite score/,
  );
  assert.throws(
    () => precisionRecallCurve([{ score: 0.1, expected: "maybe" }]),
    /expected "maybe"/,
  );
  assert.throws(() => precisionRecallCurve([null]));
});

// --- Selection at a recall floor -------------------------------------------

test("selection maximises F1 among the points that reach the recall floor", () => {
  const curve = precisionRecallCurve(CURVE_ROWS);
  const selected = selectThresholdAtRecallFloor(curve, 0.95);

  assert.equal(selected.threshold, 0.3);
  assert.equal(selected.recallFloor, 0.95);
  close(selected.recall, 1);
  close(selected.precision, 0.75);
});

test("selection ignores a high-F1 point below the floor", () => {
  const curve = precisionRecallCurve(CURVE_ROWS);
  const withLowFloor = selectThresholdAtRecallFloor(curve, 0.3);
  const withHighFloor = selectThresholdAtRecallFloor(curve, 0.95);

  assert.equal(withLowFloor.threshold, 0.3);
  assert.equal(withHighFloor.threshold, 0.3);
});

test("selection keeps the lowest threshold when F1 ties", () => {
  const curve = precisionRecallCurve(TIE_ROWS);

  assert.equal(selectThresholdAtRecallFloor(curve, 0.5).threshold, 0.1);
  assert.equal(selectThresholdAtRecallFloor(curve, 0.95).threshold, 0.9);
});

test("selection fails when the floor is unreachable instead of inventing one", () => {
  const curve = precisionRecallCurve(CURVE_ROWS);

  assert.throws(
    () => selectThresholdAtRecallFloor([{ threshold: 0.1, recall: 0.5, f1: 0.6 }], 0.95),
    /no candidate threshold reaches recall 0.95; the highest attainable recall is 0.5/,
  );
  assert.throws(() => selectThresholdAtRecallFloor(curve, 0), /recall floor must be in \(0, 1\]/);
  assert.throws(() => selectThresholdAtRecallFloor(curve, 1.5), /recall floor must be in \(0, 1\]/);
  assert.throws(() => selectThresholdAtRecallFloor([], 0.95), /non-empty curve/);
});

// --- Point at the current threshold ----------------------------------------

test("pointAtThreshold repeats the curve counts at the current manifest value", () => {
  const point = pointAtThreshold(CURVE_ROWS, 0.25);

  assert.equal(point.threshold, 0.25);
  assert.deepEqual(
    { tp: point.tp, fp: point.fp, fn: point.fn, tn: point.tn },
    { tp: 2, fp: 1, fn: 1, tn: 2 },
  );
  close(point.f1, 2 / 3);
});

test("pointAtThreshold below every score predicts no structure", () => {
  const point = pointAtThreshold(CURVE_ROWS, 0.05);

  assert.deepEqual(
    { tp: point.tp, fp: point.fp, fn: point.fn, tn: point.tn },
    { tp: 0, fp: 0, fn: 3, tn: 3 },
  );
  close(point.precision, 0);
  close(point.recall, 0);
});

test("pointAtThreshold rejects a non-finite threshold or a missing class", () => {
  assert.throws(() => pointAtThreshold(CURVE_ROWS, Number.NaN), /finite threshold/);
  assert.throws(() => pointAtThreshold([{ score: 0.1, expected: STRUCTURE }], 0.5), /both classes/);
});

// --- Confidence distribution ------------------------------------------------

test("summarizeConfidence reports nearest-rank percentiles", () => {
  assert.deepEqual(summarizeConfidence([0.5, 0.6, 0.7, 0.8, 0.9]), {
    n: 5,
    min: 0.5,
    max: 0.9,
    mean: 0.7,
    p10: 0.5,
    p50: 0.7,
    p90: 0.9,
    p95: 0.9,
  });
});

test("summarizeConfidence returns nulls for an empty sample", () => {
  assert.deepEqual(summarizeConfidence([]), {
    n: 0,
    min: null,
    max: null,
    mean: null,
    p10: null,
    p50: null,
    p90: null,
    p95: null,
  });
});

test("summarizeConfidence rejects non-finite values", () => {
  assert.throws(() => summarizeConfidence([0.5, Infinity]), /finite numbers/);
});

test("confidenceGateEffect rejects strictly below the threshold, not at it", () => {
  const effect = confidenceGateEffect([0.5, 0.6, 0.7, 0.8, 0.9], 0.7);

  assert.deepEqual(effect, {
    n: 5,
    threshold: 0.7,
    below: 2,
    atOrAbove: 3,
    belowRate: 2 / 5,
    atOrAboveRate: 3 / 5,
  });
  assert.equal(confidenceGateEffect([0.7], 0.7).below, 0);
});

test("confidenceGateEffect reports null rates for an empty sample", () => {
  assert.deepEqual(confidenceGateEffect([], 0.901), {
    n: 0,
    threshold: 0.901,
    below: 0,
    atOrAbove: 0,
    belowRate: null,
    atOrAboveRate: null,
  });
});

// --- Before/after Markdown --------------------------------------------------

test("renderBeforeAfterTable renders the current and measured values", () => {
  const table = renderBeforeAfterTable([
    { metric: "Threshold", before: "0.000089", after: "0.42" },
    { metric: "Recall", before: 0.58, after: 0.96 },
  ]);

  assert.match(table, /^\| Metric \| Before \| After \| Δ \|$/m);
  assert.ok(table.includes("| Threshold | 0.000089 | 0.42 | — |"));
  assert.ok(table.includes("| Recall | 0.58 | 0.96 | +0.38 |"));
});

test("renderBeforeAfterTable honours an explicit delta and escapes pipes", () => {
  const table = renderBeforeAfterTable([
    { metric: "a | b", before: "x", after: "y", delta: "n/a" },
  ]);

  assert.ok(table.includes("| a \\| b | x | y | n/a |"));
});

test("renderBeforeAfterTable rejects an empty or malformed table", () => {
  assert.throws(() => renderBeforeAfterTable([]), /at least one row/);
  assert.throws(() => renderBeforeAfterTable([{ before: 1 }]), /string metric/);
});
