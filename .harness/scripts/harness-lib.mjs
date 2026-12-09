/**
 * harness-lib.mjs — pure decision logic for the two-stage harness.
 *
 * STACK: generic. Copy to `.harness/scripts/harness-lib.mjs`.
 * No I/O, no child_process, no framework imports: everything here is testable
 * with `node --test .harness/scripts/harness-lib.spec.mjs`.
 *
 * Model:
 *   PLANNING     .harness/backlog.json + docs/planning/**  (no code, no tests)
 *   DEVELOPMENT  story -> activities -> tasks
 *
 * An activity belongs to exactly one story (`storyId`). Activities declare
 * their dependencies (`dependsOn`) and the paths they are allowed to touch
 * (`touches`). The scheduler turns that into sequential batches of independent
 * activities that can run in parallel.
 */

export const STAGES = ["planning", "development"];

export const STATUSES = ["pending", "in_progress", "done", "blocked"];

/**
 * Statuses allowed in .harness/backlog.json. `done` is deliberately absent:
 * closing a story means `backlog save`, which archives it into history.json
 * and removes it from the backlog.
 */
export const BACKLOG_STATUSES = ["pending", "active", "awaiting-approval", "dropped"];

/** Ad-hoc work items (`.harness/tasks.json`). Never archived in history. */
export const WORK_STATUSES = ["pending", "in_progress", "done", "dropped"];

export const HISTORY_TYPES = ["story", "stage", "note", "migration"];

/**
 * The only reasons an ADR may exist. If a decision does not match one of
 * these, it belongs in a docstring, not in an ADR.
 */
export const ADR_TRIGGERS = [
  "contract",
  "data-model",
  "security",
  "dependency",
  "deviation",
  "cost",
];

export const ADR_SECTIONS = ["Status", "Context", "Decision", "Consequences", "Alternatives"];

/** Activities in these states are no longer scheduled. */
const CLOSED_STATUSES = ["done", "blocked"];

/** Files the orchestrator owns; executables never write them. */
export const STATE_PATHS = [".harness/"];

// ─── backlog.json ───────────────────────────────────────────────────────────

export function normalizeBacklog(data) {
  const source = data && typeof data === "object" ? data : {};
  const stories = Array.isArray(data) ? data : source.stories;
  return {
    project: source.project ?? "",
    description: source.description ?? "",
    stories: Array.isArray(stories) ? stories : [],
  };
}

export function validateAdr(adr) {
  const errors = [];
  const label = adr?.id ?? "?";
  if (!adr?.id) {
    errors.push(`ADR ${label}: missing "id"`);
  }
  if (!adr?.title) {
    errors.push(`ADR ${label}: missing "title"`);
  }
  if (!adr?.path) {
    errors.push(`ADR ${label}: missing "path"`);
  } else if (!String(adr.path).startsWith("docs/planning/adr/")) {
    errors.push(`ADR ${label}: path must live under docs/planning/adr/`);
  }
  if (!ADR_TRIGGERS.includes(adr?.trigger)) {
    errors.push(`ADR ${label}: trigger must be one of ${ADR_TRIGGERS.join(", ")}`);
  }
  return errors;
}

/**
 * Check the ADR file itself. An ADR that cannot name its trigger or has no
 * alternatives is a changelog entry, not a decision.
 */
export function validateAdrDocument(id, text) {
  const errors = [];
  const body = String(text ?? "");
  for (const section of ADR_SECTIONS) {
    const heading =
      section === "Status"
        ? /^(?:#{1,6}\s*Status\b|[-*]\s*Status:)/im
        : new RegExp(`^#{1,6}\\s*${section}\\b`, "im");
    if (!heading.test(body)) {
      errors.push(`ADR ${id}: missing "${section}" section`);
    }
  }
  const trigger = /^\s*(?:[-*]\s*)?Trigger:\s*(\S+)/im.exec(body);
  if (!trigger) {
    errors.push(`ADR ${id}: missing "Trigger:" line (${ADR_TRIGGERS.join(", ")})`);
  } else if (!ADR_TRIGGERS.includes(trigger[1].toLowerCase())) {
    errors.push(`ADR ${id}: invalid Trigger "${trigger[1]}"`);
  }
  if (body.trim().length < 200) {
    errors.push(`ADR ${id}: too short to record a real decision`);
  }
  return errors;
}

/** Returns an array of human-readable errors. Empty array means valid. */
export function validateBacklog(data) {
  const errors = [];
  const backlog = normalizeBacklog(data);
  const ids = new Set();
  let active = 0;
  let awaiting = 0;

  for (const story of backlog.stories) {
    const label = story?.id ?? "?";
    for (const field of ["id", "title", "status", "value", "acceptance"]) {
      if (!(field in (story ?? {}))) {
        errors.push(`story ${label}: missing required field "${field}"`);
      }
    }
    if (!/^US-\d+$/.test(String(story.id))) {
      errors.push(`story ${label}: id must look like US-001`);
    }
    if (ids.has(story.id)) {
      errors.push(`story ${label}: duplicate id`);
    }
    ids.add(story.id);

    if (!BACKLOG_STATUSES.includes(story.status)) {
      errors.push(
        `story ${label}: invalid status "${story.status}" ` +
          `(expected ${BACKLOG_STATUSES.join(", ")}; close a story with backlog save)`,
      );
    }
    if (story.status === "active") {
      active += 1;
    }
    if (story.status === "awaiting-approval") {
      awaiting += 1;
    }
    if (!Array.isArray(story.acceptance)) {
      errors.push(`story ${label}: "acceptance" must be an array`);
    }
    if (story.questions !== undefined && !Array.isArray(story.questions)) {
      errors.push(`story ${label}: "questions" must be an array`);
    }
    if (story.adrs !== undefined && !Array.isArray(story.adrs)) {
      errors.push(`story ${label}: "adrs" must be an array`);
    }
    for (const adr of story.adrs ?? []) {
      for (const error of validateAdr(adr)) {
        errors.push(`story ${label}: ${error}`);
      }
    }
  }

  if (active > 1) {
    errors.push(`${active} stories are active; at most one`);
  }
  if (awaiting > 1) {
    errors.push(`${awaiting} stories await approval; finish one first`);
  }
  return errors;
}

/**
 * Next story id. Reserved ids (archived stories) are never reused: the history
 * keeps pointing at them.
 */
export function nextStoryId(stories, reservedIds = []) {
  const ids = [...(stories ?? []).map((story) => story?.id), ...(reservedIds ?? [])];
  const max = ids.reduce((acc, id) => {
    const value = Number(String(id ?? "").replace(/^US-/, ""));
    return Number.isFinite(value) ? Math.max(acc, value) : acc;
  }, 0);
  return `US-${String(max + 1).padStart(3, "0")}`;
}

export function findStory(stories, storyId) {
  return (stories ?? []).find((story) => story.id === storyId) ?? null;
}

export function activeStory(stories) {
  const active = (stories ?? []).filter((story) => story.status === "active");
  return active.length === 1 ? active[0] : null;
}

export function awaitingApprovalStory(stories) {
  return (stories ?? []).find((story) => story.status === "awaiting-approval") ?? null;
}

// ─── history.json ───────────────────────────────────────────────────────────

export function normalizeHistory(data) {
  const source = data && typeof data === "object" ? data : {};
  const entries = Array.isArray(data) ? data : source.entries;
  return {
    project: source.project ?? "",
    entries: Array.isArray(entries) ? entries : [],
  };
}

/**
 * Entries are stored newest first. `at` must be non-increasing so `history get
 * last` is always `entries[0]` without sorting at read time.
 */
export function validateHistory(data) {
  const errors = [];
  const history = normalizeHistory(data);
  const ids = new Set();
  let previous = null;

  for (const entry of history.entries) {
    const label = entry?.id ?? "?";
    for (const field of ["id", "at", "type"]) {
      if (!(field in (entry ?? {}))) {
        errors.push(`entry ${label}: missing required field "${field}"`);
      }
    }
    if (ids.has(entry.id)) {
      errors.push(`entry ${label}: duplicate id`);
    }
    ids.add(entry.id);

    if (!HISTORY_TYPES.includes(entry.type)) {
      errors.push(
        `entry ${label}: invalid type "${entry.type}" (expected ${HISTORY_TYPES.join(", ")})`,
      );
    }
    if (Number.isNaN(Date.parse(entry.at))) {
      errors.push(`entry ${label}: "at" must be an ISO date`);
    } else if (previous && Date.parse(entry.at) > previous) {
      errors.push(`entry ${label}: entries must be newest first`);
    }
    if (!Number.isNaN(Date.parse(entry.at))) {
      previous = Date.parse(entry.at);
    }
    if (entry.adrs !== undefined && !Array.isArray(entry.adrs)) {
      errors.push(`entry ${label}: "adrs" must be an array`);
    }
    for (const adr of entry.adrs ?? []) {
      for (const error of validateAdr(adr)) {
        errors.push(`entry ${label}: ${error}`);
      }
    }
  }
  return errors;
}

export function nextHistoryId(entries) {
  const max = (entries ?? []).reduce((acc, entry) => {
    const value = Number(String(entry?.id ?? "").replace(/^H-/, ""));
    return Number.isFinite(value) ? Math.max(acc, value) : acc;
  }, 0);
  return `H-${String(max + 1).padStart(4, "0")}`;
}

export function latestEntries(entries, count = 1) {
  const size = Math.max(0, Number(count) || 0);
  return (entries ?? []).slice(0, size);
}

/** Case-insensitive search across every string field of the entry. */
export function searchEntries(entries, text, limit = 10) {
  const needle = String(text ?? "").toLowerCase();
  if (!needle) {
    return [];
  }
  return (entries ?? [])
    .filter((entry) => JSON.stringify(entry).toLowerCase().includes(needle))
    .slice(0, Math.max(0, Number(limit) || 10));
}

// ─── tasks.json (ad-hoc work, never archived) ───────────────────────────────

export function normalizeTasks(data) {
  const source = data && typeof data === "object" ? data : {};
  const items = Array.isArray(data) ? data : source.tasks;
  return {
    project: source.project ?? "",
    tasks: Array.isArray(items) ? items : [],
  };
}

export function validateTasks(data) {
  const errors = [];
  const store = normalizeTasks(data);
  const ids = new Set();
  for (const task of store.tasks) {
    const label = task?.id ?? "?";
    for (const field of ["id", "title", "status"]) {
      if (!(field in (task ?? {}))) {
        errors.push(`task ${label}: missing required field "${field}"`);
      }
    }
    if (ids.has(task.id)) {
      errors.push(`task ${label}: duplicate id`);
    }
    ids.add(task.id);
    if (!WORK_STATUSES.includes(task.status)) {
      errors.push(
        `task ${label}: invalid status "${task.status}" (expected ${WORK_STATUSES.join(", ")})`,
      );
    }
  }
  return errors;
}

export function nextWorkId(tasks) {
  const max = (tasks ?? []).reduce((acc, task) => {
    const value = Number(String(task?.id ?? "").replace(/^WK-/, ""));
    return Number.isFinite(value) ? Math.max(acc, value) : acc;
  }, 0);
  return `WK-${String(max + 1).padStart(3, "0")}`;
}

// ─── Rendered views (docs/harness/*.md) ─────────────────────────────────────

/** Relative link from docs/harness/ to a repo path under docs/. */
export function harnessDocsLink(path) {
  const normalized = String(path ?? "").replace(/\\/g, "/");
  if (normalized.startsWith("docs/")) {
    return `../${normalized.slice("docs/".length)}`;
  }
  return normalized;
}

function adrLine(adr) {
  const label = `[${adr.id} — ${adr.title}](${harnessDocsLink(adr.path)})`;
  return `  - ${label} (${adr.trigger})`;
}

export function renderBacklogMd(data) {
  const backlog = normalizeBacklog(data);
  const lines = [
    "# Backlog",
    "",
    "> Generated from `.harness/backlog.json`. Do not edit by hand: use",
    "> `.harness/scripts/backlog.mjs add|status|adr|save`.",
    "",
  ];

  if (backlog.stories.length === 0) {
    lines.push("_No open stories._", "");
    return `${lines.join("\n")}`;
  }

  for (const status of ["active", "awaiting-approval", "pending", "dropped"]) {
    const stories = backlog.stories.filter((story) => story.status === status);
    if (stories.length === 0) {
      continue;
    }
    lines.push(`## ${status} (${stories.length})`, "");
    for (const story of stories) {
      lines.push(`### ${story.id} — ${story.title}`, "");
      if (story.value) {
        lines.push(`- value: ${story.value}`);
      }
      if (story.acceptance?.length) {
        lines.push("- acceptance:");
        for (const item of story.acceptance) {
          lines.push(`  - ${item}`);
        }
      }
      if (story.adrs?.length) {
        lines.push("- adrs:");
        for (const adr of story.adrs) {
          lines.push(adrLine(adr));
        }
      }
      if (story.questions?.length) {
        lines.push("- open questions:");
        for (const item of story.questions) {
          lines.push(`  - ${item}`);
        }
      }
      lines.push("");
    }
  }
  return lines.join("\n");
}

export function renderHistoryMd(data) {
  const history = normalizeHistory(data);
  const lines = [
    "# History",
    "",
    "> Generated from `.harness/history.json`, newest first. Do not edit by hand:",
    "> use `.harness/scripts/history.mjs note`.",
    "",
  ];

  if (history.entries.length === 0) {
    lines.push("_No entries yet._", "");
    return lines.join("\n");
  }

  for (const entry of history.entries) {
    const label =
      entry.type === "story" && entry.storyId
        ? `${entry.id} — ${entry.storyId} ${entry.title ?? ""}`.trim()
        : `${entry.id} — ${entry.title ?? entry.type}`;
    lines.push(`## ${label}`, "");
    lines.push(`- at: ${entry.at}`);
    lines.push(`- type: ${entry.type}`);
    if (entry.approvedBy) {
      lines.push(`- approved by: ${entry.approvedBy}`);
    }
    if (entry.summary) {
      lines.push(`- summary: ${entry.summary}`);
    }
    if (entry.activities?.length) {
      lines.push(`- activities: ${entry.activities.join(", ")}`);
    }
    if (entry.adrs?.length) {
      lines.push("- adrs:");
      for (const adr of entry.adrs) {
        lines.push(adrLine(adr));
      }
    }
    lines.push("");
  }
  return lines.join("\n");
}

/**
 * Snapshot a story as a history entry. `backlog save` removes the story from
 * backlog.json, so this is the only durable copy of its value and acceptance.
 */
export function storyToHistoryEntry(story, { approvedBy, at, summary, activities } = {}) {
  return {
    id: "",
    at: at ?? new Date().toISOString(),
    type: "story",
    storyId: story.id,
    title: story.title,
    value: story.value,
    summary: summary ?? "",
    approvedBy: approvedBy ?? "",
    acceptance: [...(story.acceptance ?? [])],
    adrs: [...(story.adrs ?? [])],
    activities: [...(activities ?? [])],
  };
}

// ─── activities.json ────────────────────────────────────────────────────────

export function normalizeActivities(data) {
  if (Array.isArray(data)) {
    return data;
  }
  if (data && Array.isArray(data.activities)) {
    return data.activities;
  }
  return [];
}

const ACTIVITY_FIELDS = ["id", "storyId", "name", "status", "tasks"];
const TASK_FIELDS = ["id", "description", "status"];

/** Returns an array of human-readable errors. Empty array means valid. */
export function validateActivities(activities, stories) {
  const errors = [];
  const storyIds = new Set((stories ?? []).map((story) => story.id));
  const ids = new Set();

  for (const activity of activities ?? []) {
    const label = activity?.id ?? "?";
    for (const field of ACTIVITY_FIELDS) {
      if (!(field in (activity ?? {}))) {
        errors.push(`activity ${label}: missing required field "${field}"`);
      }
    }
    if (ids.has(activity.id)) {
      errors.push(`activity ${label}: duplicate id`);
    }
    ids.add(activity.id);

    if (!storyIds.has(activity.storyId)) {
      errors.push(
        `activity ${label}: storyId "${activity.storyId}" does not exist in .harness/backlog.json`,
      );
    }
    if (!STATUSES.includes(activity.status)) {
      errors.push(`activity ${label}: invalid status "${activity.status}"`);
    }
    if (!Array.isArray(activity.tasks) || activity.tasks.length === 0) {
      errors.push(`activity ${label}: needs at least one task`);
    }
    if (!Array.isArray(activity.touches) || activity.touches.length === 0) {
      errors.push(`activity ${label}: "touches" is required (paths this activity may write)`);
    }
    if (activity.dependsOn !== undefined && !Array.isArray(activity.dependsOn)) {
      errors.push(`activity ${label}: "dependsOn" must be an array`);
    }

    const taskIds = new Set();
    for (const task of activity.tasks ?? []) {
      for (const field of TASK_FIELDS) {
        if (!(field in (task ?? {}))) {
          errors.push(`task ${label}/${task?.id ?? "?"}: missing field "${field}"`);
        }
      }
      if (taskIds.has(task.id)) {
        errors.push(`task ${label}/${task.id}: duplicate id`);
      }
      taskIds.add(task.id);
      if (!STATUSES.includes(task.status)) {
        errors.push(`task ${label}/${task?.id}: invalid status "${task.status}"`);
      }
    }
  }

  const byId = new Map((activities ?? []).map((activity) => [activity.id, activity]));
  for (const activity of activities ?? []) {
    for (const dependency of activity.dependsOn ?? []) {
      const target = byId.get(dependency);
      if (!target) {
        errors.push(`activity ${activity.id}: dependsOn "${dependency}" does not exist`);
        continue;
      }
      if (target.storyId !== activity.storyId) {
        errors.push(
          `activity ${activity.id}: dependsOn "${dependency}" belongs to ${target.storyId}, not ${activity.storyId}`,
        );
      }
      if (dependency === activity.id) {
        errors.push(`activity ${activity.id}: depends on itself`);
      }
    }
  }

  const cycle = findCycle(activities ?? []);
  if (cycle) {
    errors.push(`dependency cycle: ${cycle.join(" -> ")}`);
  }

  return errors;
}

function findCycle(activities) {
  const byId = new Map(activities.map((activity) => [activity.id, activity]));
  const visiting = new Set();
  const visited = new Set();
  const stack = [];

  const visit = (id) => {
    if (visited.has(id)) {
      return null;
    }
    if (visiting.has(id)) {
      const start = stack.indexOf(id);
      return [...stack.slice(start), id];
    }
    const activity = byId.get(id);
    if (!activity) {
      return null;
    }
    visiting.add(id);
    stack.push(id);
    for (const dependency of activity.dependsOn ?? []) {
      const found = visit(dependency);
      if (found) {
        return found;
      }
    }
    stack.pop();
    visiting.delete(id);
    visited.add(id);
    return null;
  };

  for (const activity of activities) {
    const found = visit(activity.id);
    if (found) {
      return found;
    }
  }
  return null;
}

export function storyActivities(activities, storyId) {
  return (activities ?? []).filter((activity) => activity.storyId === storyId);
}

export function storyIsComplete(activities, storyId) {
  const scoped = storyActivities(activities, storyId);
  return scoped.length > 0 && scoped.every((activity) => activity.status === "done");
}

// ─── scheduling ─────────────────────────────────────────────────────────────

function splitPattern(pattern) {
  return String(pattern)
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .replace(/\/\*\*$/, "")
    .replace(/\*+$/, "")
    .replace(/\/+$/, "");
}

/** True when two `touches` lists can write the same path. */
export function touchesOverlap(left, right) {
  for (const rawLeft of left ?? []) {
    const a = splitPattern(rawLeft);
    if (!a) {
      return true; // an empty pattern means "everything"
    }
    for (const rawRight of right ?? []) {
      const b = splitPattern(rawRight);
      if (!b) {
        return true;
      }
      if (a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)) {
        return true;
      }
    }
  }
  return false;
}

/** True when `file` is inside one of the `touches` prefixes. */
export function pathMatchesTouches(file, touches) {
  const normalized = String(file).replace(/\\/g, "/").replace(/^\.\//, "");
  return (touches ?? []).some((pattern) => {
    const prefix = splitPattern(pattern);
    if (!prefix) {
      return true;
    }
    return normalized === prefix || normalized.startsWith(`${prefix}/`);
  });
}

function conflicts(left, right) {
  return touchesOverlap(left.touches, right.touches);
}

/**
 * Build the execution schedule for one story.
 *
 * - `ready` = pending activities whose dependsOn are all done.
 * - The first conflict-free subset of `ready` becomes the next batch.
 * - Batches are sequential; everything inside a batch can run in parallel.
 *
 * Returns `{ batches: Activity[][], blocked: [{id, missing[]}] }`.
 */
export function planBatches(activities, storyId) {
  const scoped = storyActivities(activities, storyId);
  const done = new Set(
    scoped.filter((activity) => activity.status === "done").map((activity) => activity.id),
  );
  const remaining = scoped.filter((activity) => !CLOSED_STATUSES.includes(activity.status));
  const blocked = scoped
    .filter((activity) => activity.status === "blocked")
    .map((activity) => ({
      id: activity.id,
      missing: (activity.dependsOn ?? []).filter((id) => !done.has(id)),
    }));

  const batches = [];
  let guard = 0;

  while (remaining.length > 0 && guard < scoped.length + 1) {
    guard += 1;
    const ready = remaining.filter((activity) =>
      (activity.dependsOn ?? []).every((id) => done.has(id)),
    );
    if (ready.length === 0) {
      break;
    }
    const batch = [];
    for (const activity of ready) {
      if (batch.every((other) => !conflicts(activity, other))) {
        batch.push(activity);
      }
    }
    batches.push(batch);
    for (const activity of batch) {
      done.add(activity.id);
      remaining.splice(remaining.indexOf(activity), 1);
    }
  }

  if (remaining.length > 0 && batches.length === 0) {
    for (const activity of remaining) {
      const missing = (activity.dependsOn ?? []).filter((id) => !done.has(id));
      blocked.push({ id: activity.id, missing });
    }
  }

  return { batches, blocked };
}

/** First batch that still has work; null when the story is finished. */
export function currentBatch(schedule) {
  if (!schedule || !Array.isArray(schedule.batches)) {
    return null;
  }
  return (
    schedule.batches.find((batch) => batch.some((activity) => activity.status !== "done")) ?? null
  );
}

/** Everything an executor needs to know before claiming an activity. */
export function claimErrors(activity, activities, schedule) {
  const errors = [];
  if (!activity) {
    return ["activity not found"];
  }
  if (activity.status === "done") {
    errors.push(`${activity.id} is already done`);
  }
  if (activity.status === "blocked") {
    errors.push(`${activity.id} is blocked`);
  }
  const missing = (activity.dependsOn ?? []).filter((id) => {
    const dependency = activities.find((item) => item.id === id);
    return !dependency || dependency.status !== "done";
  });
  if (missing.length > 0) {
    errors.push(`${activity.id} is not ready: waiting on ${missing.join(", ")}`);
  }
  const batch = currentBatch(schedule);
  if (!batch) {
    errors.push("no open batch; run --schedule first");
  } else if (!batch.some((item) => item.id === activity.id)) {
    errors.push(
      `${activity.id} is not in the current batch (${batch.map((item) => item.id).join(", ")})`,
    );
  }
  return errors;
}

// ─── verification steps ─────────────────────────────────────────────────────

/** `--fast`, `activity`, `story` — the three development verification steps. */
export function modeForStep(step) {
  switch (step) {
    case "story":
      return {
        step,
        format: "all",
        lint: "all",
        type: "all",
        build: "production",
        test: "all",
        contract: "yes",
        structure: "yes",
        docs: "yes",
        docsgen: "yes",
        touches: "no",
      };
    case "activity":
      return {
        step,
        format: "changed",
        lint: "changed",
        type: "affected",
        build: "skip",
        test: "targeted",
        contract: "skip",
        structure: "yes",
        docs: "yes",
        docsgen: "yes",
        touches: "yes",
      };
    case "fast":
      return {
        step,
        format: "changed",
        lint: "changed",
        type: "skip",
        build: "skip",
        test: "skip",
        contract: "skip",
        structure: "yes",
        docs: "skip",
        docsgen: "no",
        touches: "no",
      };
    case "iteration":
    default:
      return {
        step: "iteration",
        format: "changed",
        lint: "changed",
        type: "affected",
        build: "skip",
        test: "targeted",
        contract: "skip",
        structure: "yes",
        docs: "yes",
        docsgen: "no",
        touches: "no",
      };
  }
}

export function describeMode(mode) {
  return [
    `format=${mode.format}`,
    `lint=${mode.lint}`,
    `type=${mode.type}`,
    `test=${mode.test}`,
    `build=${mode.build}`,
    `contract=${mode.contract}`,
    `structure=${mode.structure}`,
    `docs=${mode.docs}`,
    `docsgen=${mode.docsgen}`,
    `touches=${mode.touches}`,
  ].join(", ");
}

/** Code changes need targeted tests; docs/config changes do not. */
export function classifyChangedFiles(files, codeRoots = ["src/", ".harness/scripts/"]) {
  const code = (files ?? []).some((file) => codeRoots.some((root) => file.startsWith(root)));
  return code ? "code" : "docs";
}
