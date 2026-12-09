/**
 * harness-lib.spec.mjs — pure logic tests for the two-stage harness.
 *
 * Copy to `.harness/scripts/harness-lib.spec.mjs`. No dependencies; runs in <1 s:
 *   node --test .harness/scripts/harness-lib.spec.mjs
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activeStory,
  claimErrors,
  classifyChangedFiles,
  currentBatch,
  describeMode,
  findStory,
  latestEntries,
  modeForStep,
  nextHistoryId,
  nextStoryId,
  nextWorkId,
  pathMatchesTouches,
  planBatches,
  renderBacklogMd,
  renderHistoryMd,
  searchEntries,
  storyActivities,
  storyIsComplete,
  storyToHistoryEntry,
  touchesOverlap,
  validateActivities,
  validateAdrDocument,
  validateBacklog,
  validateHistory,
  validateTasks,
} from "./harness-lib.mjs";

const STORIES = [
  {
    id: "US-001",
    title: "Log in",
    status: "active",
    value: "access the product without asking support",
    acceptance: [
      "email and password authenticate a user",
      "invalid credentials return a safe error",
    ],
    questions: ["password reset in this story?"],
    adrs: [
      {
        id: "ADR-0001",
        title: "Session tokens",
        path: "docs/planning/adr/0001-session-tokens.md",
        trigger: "security",
      },
    ],
  },
  {
    id: "US-002",
    title: "Export reports",
    status: "pending",
    value: "deliver reports without opening the system",
    acceptance: ["export the current report"],
    questions: [],
    adrs: [],
  },
];

function backlog(overrides = {}) {
  return {
    project: "demo",
    description: "demo",
    stories: structuredClone(STORIES),
    ...overrides,
  };
}

const ADR_DOC = `# 0001 — Session tokens

- Trigger: security
- Status: Accepted

## Context

Sessions must survive a reload without storing credentials in the browser. The
product runs on one origin and has no third-party auth provider yet.

## Decision

Issue an httpOnly session cookie signed with a server-side key.

## Consequences

Every request validates the signature. Rotating the key logs everyone out.

## Alternatives

Local storage tokens were rejected: they expose the token to any script on the
page and cannot be revoked server-side.
`;

function activities() {
  return [
    {
      id: "ACT-01",
      storyId: "US-001",
      name: "user-model",
      status: "pending",
      dependsOn: [],
      touches: ["src/auth/model/", "db/migrations/"],
      tasks: [{ id: "T-01", description: "users table", status: "pending" }],
    },
    {
      id: "ACT-02",
      storyId: "US-001",
      name: "auth-contract",
      status: "pending",
      dependsOn: ["ACT-01"],
      touches: ["src/auth/http/", "docs/openapi/"],
      tasks: [{ id: "T-01", description: "OpenAPI", status: "pending" }],
    },
    {
      id: "ACT-03",
      storyId: "US-001",
      name: "auth-tests",
      status: "pending",
      dependsOn: ["ACT-02"],
      touches: ["src/auth/http/"],
      tasks: [{ id: "T-01", description: "specs", status: "pending" }],
    },
    {
      id: "ACT-04",
      storyId: "US-001",
      name: "auth-ui",
      status: "pending",
      dependsOn: [],
      touches: ["src/auth/ui/"],
      tasks: [{ id: "T-01", description: "login form", status: "pending" }],
    },
  ];
}

// ─── backlog.json ───────────────────────────────────────────────────────────

test("validateBacklog accepts a coherent backlog", () => {
  assert.deepEqual(validateBacklog(backlog()), []);
  assert.equal(activeStory(backlog().stories).id, "US-001");
  assert.equal(findStory(backlog().stories, "US-002").title, "Export reports");
});

test("validateBacklog rejects done, duplicate ids and two active stories", () => {
  const data = backlog();
  data.stories[0].status = "done";
  data.stories.push({ ...structuredClone(data.stories[1]), id: "US-002" });
  const errors = validateBacklog(data);
  assert.ok(errors.some((error) => /invalid status "done"/.test(error)));
  assert.ok(errors.some((error) => /duplicate id/.test(error)));

  const twoActive = backlog();
  twoActive.stories[1].status = "active";
  assert.ok(validateBacklog(twoActive).some((error) => /at most one/.test(error)));
});

test("validateBacklog requires an ADR trigger from the closed list", () => {
  const data = backlog();
  data.stories[0].adrs[0].trigger = "because-i-felt-like-it";
  const errors = validateBacklog(data);
  assert.ok(errors.some((error) => /trigger must be one of/.test(error)));
});

test("nextStoryId continues the sequence and never reuses archived ids", () => {
  assert.equal(nextStoryId([]), "US-001");
  assert.equal(nextStoryId(backlog().stories), "US-003");
  assert.equal(nextStoryId([{ id: "US-010" }]), "US-011");
  assert.equal(nextStoryId([], ["US-001", "US-007"]), "US-008");
  assert.equal(nextStoryId([{ id: "US-002" }], ["US-009"]), "US-010");
});

test("validateAdrDocument enforces sections, trigger and substance", () => {
  assert.deepEqual(validateAdrDocument("ADR-0001", ADR_DOC), []);
  assert.ok(
    validateAdrDocument("ADR-0001", ADR_DOC.replace("## Alternatives", "## Notes")).some((error) =>
      /missing "Alternatives" section/.test(error),
    ),
  );
  assert.ok(
    validateAdrDocument("ADR-0001", ADR_DOC.replace("security", "vibes")).some((error) =>
      /invalid Trigger/.test(error),
    ),
  );
  assert.ok(validateAdrDocument("ADR-0001", "# tiny").some((error) => /too short/.test(error)));
});

// ─── history.json ───────────────────────────────────────────────────────────

test("validateHistory requires newest first and known types", () => {
  const ordered = {
    entries: [
      { id: "H-0002", at: "2026-02-02T00:00:00Z", type: "story" },
      { id: "H-0001", at: "2026-01-01T00:00:00Z", type: "note" },
    ],
  };
  assert.deepEqual(validateHistory(ordered), []);

  const reversed = { entries: [...ordered.entries].reverse() };
  assert.ok(validateHistory(reversed).some((error) => /newest first/.test(error)));

  const badType = { entries: [{ id: "H-0001", at: "2026-01-01T00:00:00Z", type: "chore" }] };
  assert.ok(validateHistory(badType).some((error) => /invalid type/.test(error)));
});

test("nextHistoryId and latestEntries keep the newest entry at index 0", () => {
  const entries = [
    { id: "H-0007", at: "2026-03-01T00:00:00Z" },
    { id: "H-0006", at: "2026-02-01T00:00:00Z" },
    { id: "H-0005", at: "2026-01-01T00:00:00Z" },
  ];
  assert.equal(nextHistoryId(entries), "H-0008");
  assert.deepEqual(
    latestEntries(entries, 2).map((entry) => entry.id),
    ["H-0007", "H-0006"],
  );
  assert.deepEqual(
    latestEntries(entries, 1).map((entry) => entry.id),
    ["H-0007"],
  );
});

test("searchEntries matches text case-insensitively and respects the limit", () => {
  const entries = [
    { id: "H-0002", type: "story", storyId: "US-001", title: "Login" },
    { id: "H-0001", type: "note", title: "harness migration" },
  ];
  assert.deepEqual(
    searchEntries(entries, "LOGIN").map((entry) => entry.id),
    ["H-0002"],
  );
  assert.deepEqual(
    searchEntries(entries, "harness").map((entry) => entry.id),
    ["H-0001"],
  );
  assert.deepEqual(searchEntries(entries, "missing"), []);
  assert.equal(searchEntries(entries, "h", 1).length, 1);
});

test("storyToHistoryEntry keeps value, acceptance and ADRs before removal", () => {
  const story = backlog().stories[0];
  const entry = storyToHistoryEntry(story, {
    approvedBy: "jorge",
    at: "2026-03-01T00:00:00Z",
    summary: "shipped",
    activities: ["ACT-01"],
  });
  assert.equal(entry.storyId, "US-001");
  assert.equal(entry.value, story.value);
  assert.equal(entry.acceptance.length, 2);
  assert.deepEqual(entry.adrs, story.adrs);
  assert.equal(entry.approvedBy, "jorge");
  assert.equal(entry.activities[0], "ACT-01");
});

// ─── tasks.json ─────────────────────────────────────────────────────────────

test("validateTasks and nextWorkId cover ad-hoc work", () => {
  const store = {
    tasks: [{ id: "WK-001", title: "Bump linter", status: "in_progress" }],
  };
  assert.deepEqual(validateTasks(store), []);
  assert.equal(nextWorkId(store.tasks), "WK-002");
  assert.ok(validateTasks({ tasks: [{ id: "WK-001", title: "x", status: "done" }] }).length === 0);
  assert.ok(
    validateTasks({ tasks: [{ id: "WK-001", title: "x", status: "shipped" }] }).some((error) =>
      /invalid status/.test(error),
    ),
  );
});

// ─── rendered views ─────────────────────────────────────────────────────────

test("renderBacklogMd is deterministic and links ADRs from docs/harness", () => {
  const first = renderBacklogMd(backlog());
  assert.equal(first, renderBacklogMd(backlog()));
  assert.match(first, /### US-001 — Log in/);
  assert.match(first, /\(\.\.\/planning\/adr\/0001-session-tokens\.md\) \(security\)/);
  assert.match(renderBacklogMd({ stories: [] }), /_No open stories\._/);
  assert.equal(renderBacklogMd({ stories: [] }).includes("US-001"), false);
});

test("renderHistoryMd lists entries in the order stored (newest first)", () => {
  const md = renderHistoryMd({
    entries: [
      {
        id: "H-0002",
        at: "2026-02-01T00:00:00Z",
        type: "story",
        storyId: "US-001",
        title: "Log in",
      },
      { id: "H-0001", at: "2026-01-01T00:00:00Z", type: "note", title: "kickoff" },
    ],
  });
  assert.ok(md.indexOf("H-0002") < md.indexOf("H-0001"));
  assert.match(md, /## H-0002 — US-001 Log in/);
  assert.match(renderHistoryMd({ entries: [] }), /_No entries yet\._/);
});

// ─── activities and scheduling ──────────────────────────────────────────────

test("validateActivities accepts a coherent plan", () => {
  assert.deepEqual(validateActivities(activities(), backlog().stories), []);
});

test("validateActivities rejects a missing storyId and unknown story", () => {
  const plan = activities();
  delete plan[0].storyId;
  plan[1].storyId = "US-999";
  const errors = validateActivities(plan, backlog().stories);
  assert.ok(errors.some((error) => /missing required field "storyId"/.test(error)));
  assert.ok(errors.some((error) => /US-999/.test(error)));
});

test("validateActivities rejects dependency cycles and self-dependency", () => {
  const plan = activities();
  plan[0].dependsOn = ["ACT-04"];
  plan[3].dependsOn = ["ACT-01"];
  const errors = validateActivities(plan, backlog().stories);
  assert.ok(errors.some((error) => /dependency cycle/.test(error)));
});

test("validateActivities requires at least one task and touches", () => {
  const plan = activities();
  plan[0].tasks = [];
  plan[0].touches = [];
  const errors = validateActivities(plan, backlog().stories);
  assert.ok(errors.some((error) => /at least one task/.test(error)));
  assert.ok(errors.some((error) => /"touches" is required/.test(error)));
});

test("planBatches parallelizes independent activities and serializes conflicts", () => {
  const { batches } = planBatches(activities(), "US-001");
  assert.deepEqual(
    batches.map((batch) => batch.map((activity) => activity.id)),
    [["ACT-01", "ACT-04"], ["ACT-02"], ["ACT-03"]],
  );
});

test("planBatches keeps conflicting ready activities in separate batches", () => {
  const plan = activities();
  plan[3].touches = ["src/auth/model/entities/"];
  const { batches } = planBatches(plan, "US-001");
  assert.deepEqual(
    batches.map((batch) => batch.map((activity) => activity.id)),
    [["ACT-01"], ["ACT-02", "ACT-04"], ["ACT-03"]],
  );
});

test("planBatches only schedules the requested story", () => {
  const plan = activities();
  plan.push({
    id: "ACT-09",
    storyId: "US-002",
    name: "export",
    status: "pending",
    dependsOn: [],
    touches: ["src/reports/"],
    tasks: [{ id: "T-01", description: "export", status: "pending" }],
  });
  const { batches } = planBatches(plan, "US-002");
  assert.deepEqual(
    batches.map((batch) => batch.map((activity) => activity.id)),
    [["ACT-09"]],
  );
});

test("planBatches reports a blocked activity and its missing dependency", () => {
  const plan = activities();
  plan[1].status = "blocked";
  const { blocked } = planBatches(plan, "US-001");
  assert.deepEqual(blocked, [{ id: "ACT-02", missing: ["ACT-01"] }]);
});

test("currentBatch returns the first batch with pending work", () => {
  const { batches } = planBatches(activities(), "US-001");
  const schedule = { batches };
  assert.deepEqual(
    currentBatch(schedule).map((activity) => activity.id),
    ["ACT-01", "ACT-04"],
  );
  schedule.batches[0].forEach((activity) => (activity.status = "done"));
  assert.deepEqual(
    currentBatch(schedule).map((activity) => activity.id),
    ["ACT-02"],
  );
});

test("claimErrors enforces dependencies, batch membership and status", () => {
  const plan = activities();
  const schedule = { batches: planBatches(plan, "US-001").batches };
  assert.deepEqual(claimErrors(plan[0], plan, schedule), []);
  assert.ok(claimErrors(plan[1], plan, schedule).some((error) => /not ready/.test(error)));
  assert.ok(
    claimErrors(plan[1], plan, schedule).some((error) => /not in the current batch/.test(error)),
  );
  plan[0].status = "done";
  assert.ok(claimErrors(plan[0], plan, schedule).some((error) => /already done/.test(error)));
});

test("storyIsComplete requires every scoped activity to be done", () => {
  const plan = activities();
  assert.equal(storyIsComplete(plan, "US-001"), false);
  plan.forEach((activity) => (activity.status = "done"));
  assert.equal(storyIsComplete(plan, "US-001"), true);
  assert.equal(storyActivities(plan, "US-002").length, 0);
});

test("touchesOverlap compares path prefixes, not raw strings", () => {
  assert.equal(touchesOverlap(["src/auth/"], ["src/auth/http/"]), true);
  assert.equal(touchesOverlap(["src/auth/**"], ["src/auth"]), true);
  assert.equal(touchesOverlap(["src/auth/"], ["src/reports/"]), false);
  assert.equal(touchesOverlap(["docs/adr/"], ["docs/adr/README.md"]), true);
  assert.equal(touchesOverlap([""], ["src/"]), true);
});

test("pathMatchesTouches accepts files under a declared prefix", () => {
  assert.equal(pathMatchesTouches("src/auth/http/login.ts", ["src/auth/"]), true);
  assert.equal(pathMatchesTouches("./src/auth/http/login.ts", ["src/auth"]), true);
  assert.equal(pathMatchesTouches("src/reports/a.ts", ["src/auth/"]), false);
});

test("modeForStep keeps story gates strict and fast gates cheap", () => {
  const story = modeForStep("story");
  assert.equal(story.test, "all");
  assert.equal(story.build, "production");
  assert.equal(story.docsgen, "yes");
  assert.equal(story.touches, "no");

  const activity = modeForStep("activity");
  assert.equal(activity.test, "targeted");
  assert.equal(activity.touches, "yes");
  assert.equal(activity.build, "skip");

  const fast = modeForStep("fast");
  assert.equal(fast.test, "skip");
  assert.equal(fast.type, "skip");
  assert.equal(fast.docsgen, "no");

  assert.match(describeMode(story), /test=all/);
});

test("classifyChangedFiles separates code from docs", () => {
  assert.equal(classifyChangedFiles(["src/a.ts"]), "code");
  assert.equal(classifyChangedFiles(["docs/planning/overview.md"]), "docs");
});
