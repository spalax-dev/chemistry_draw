#!/usr/bin/env node
/**
 * Backlog → GitHub mirror.
 *
 * `BACKLOG.md` on `main` is the only source of truth. This script creates or
 * updates one issue per story, labelled by line and status, and closes the
 * issue for `done`/`dropped` stories. It never reads GitHub back into the file.
 *
 *   node scripts/backlog-sync.mjs            # dry run: print what would change
 *   node scripts/backlog-sync.mjs --apply    # create/update labels and issues
 *
 * Projects need a token with the `project` scope; without it the issues are
 * still mirrored and the script says what is missing.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const REPO = "spalax-dev/chemistry_draw";
const OWNER = REPO.split("/")[0];
const APPLY = process.argv.includes("--apply");
const PROJECT = valueAfter("--project");

const LINES = ["main", "develop"];
const STATUSES = ["pending", "active", "awaiting-approval", "done", "dropped"];
const COLORS = {
  "line:main": "1d76db",
  "line:develop": "0e8a16",
  "status:pending": "fbca04",
  "status:active": "d93f0b",
  "status:awaiting-approval": "b60205",
  "status:done": "0e8a16",
  "status:dropped": "6a737d",
};

function valueAfter(flag) {
  const index = process.argv.indexOf(flag);
  return index === -1 ? null : process.argv[index + 1];
}

function gh(args, input) {
  return execFileSync("gh", args, {
    encoding: "utf8",
    input,
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
}

function parseStories(markdown) {
  const start = markdown.indexOf("## US-");
  const end = markdown.indexOf("## How to add a story");
  const body = markdown.slice(start, end === -1 ? undefined : end);
  const heading = /^## (US-\d+) — (.+)$/gm;
  const stories = [];
  let match;
  let previous = null;
  while ((match = heading.exec(body)) !== null) {
    if (previous) {
      previous.raw = body.slice(previous.start, match.index).trim();
      stories.push(previous);
    }
    previous = { id: match[1], title: match[2].trim(), start: match.index };
  }
  if (previous) {
    previous.raw = body.slice(previous.start).trim();
    stories.push(previous);
  }
  return stories.map((story) => ({
    ...story,
    status: /^- status:\s*(\S+)/m.exec(story.raw)?.[1] ?? "pending",
    line: /^- line:\s*(\S+)/m.exec(story.raw)?.[1] ?? "develop",
  }));
}

function issueBody(story) {
  return `${story.raw}

---

_Mirrored from \`BACKLOG.md\` on \`main\`. Do not edit this issue; change the file
and run \`node scripts/backlog-sync.mjs --apply\`._
`;
}

function ensureLabels() {
  for (const [name, color] of Object.entries(COLORS)) {
    if (!APPLY) continue;
    try {
      gh(["label", "create", name, "--repo", REPO, "--color", color, "--force"]);
    } catch (error) {
      console.error(`warn: could not create label ${name}: ${error.message}`);
    }
  }
}

function findIssue(story) {
  const query = `${story.id} in:title`;
  const raw = gh([
    "issue",
    "list",
    "--repo",
    REPO,
    "--state",
    "all",
    "--search",
    query,
    "--json",
    "number,title,labels,state",
    "--limit",
    "100",
  ]);
  const issues = JSON.parse(raw || "[]");
  return issues.find((issue) => issue.title === `${story.id} — ${story.title}`) ?? null;
}

function syncStory(story) {
  const title = `${story.id} — ${story.title}`;
  const labels = [`line:${story.line}`, `status:${story.status}`];
  const existing = findIssue(story);
  const body = issueBody(story);

  if (!existing) {
    if (!APPLY) {
      console.log(`create ${title}`);
      return null;
    }
    const url = gh(
      [
        "issue",
        "create",
        "--repo",
        REPO,
        "--title",
        title,
        "--body-file",
        "-",
        ...labels.flatMap((label) => ["--label", label]),
      ],
      body,
    );
    if (story.status === "done" || story.status === "dropped") {
      const number = url.split("/").pop();
      gh(["issue", "close", String(number), "--repo", REPO]);
    }
    console.log(`created ${title} ${url}`);
    return Number(url.split("/").pop());
  }

  const stale = existing.labels
    .map((label) => label.name)
    .filter(
      (name) =>
        (name.startsWith("line:") && !labels.includes(name)) ||
        (name.startsWith("status:") && !labels.includes(name)),
    );
  const closed = story.status === "done" || story.status === "dropped";
  const alreadyClosed = existing.state === "CLOSED";

  if (!APPLY) {
    console.log(
      `update ${title} (#${existing.number})${closed !== alreadyClosed ? (closed ? " close" : " reopen") : ""}`,
    );
    return null;
  }

  gh(
    [
      "issue",
      "edit",
      String(existing.number),
      "--repo",
      REPO,
      "--title",
      title,
      "--body-file",
      "-",
      ...labels.flatMap((label) => ["--add-label", label]),
      ...stale.flatMap((label) => ["--remove-label", label]),
    ],
    body,
  );

  if (closed && !alreadyClosed) gh(["issue", "close", String(existing.number), "--repo", REPO]);
  if (!closed && alreadyClosed) gh(["issue", "reopen", String(existing.number), "--repo", REPO]);
  console.log(`updated ${title} (#${existing.number})`);
  return existing.number;
}

function projectOption(field, name) {
  const option = field?.options?.find((item) => item.name === name);
  if (!option) throw new Error(`project field "${field?.name}" has no option "${name}"`);
  return option.id;
}

function syncProject(projectNumber, stories, issueNumbers) {
  const view = JSON.parse(
    gh(["project", "view", String(projectNumber), "--owner", OWNER, "--format", "json"]),
  );
  const fields = JSON.parse(
    gh(["project", "field-list", String(projectNumber), "--owner", OWNER, "--format", "json"]),
  ).fields;
  const items = JSON.parse(
    gh([
      "project",
      "item-list",
      String(projectNumber),
      "--owner",
      OWNER,
      "--format",
      "json",
      "--limit",
      "500",
    ]),
  ).items;
  const statusField = fields.find((field) => field.name === "Backlog status");
  const lineField = fields.find((field) => field.name === "Line");
  const boardStatus = fields.find((field) => field.name === "Status");
  const boardStatusName = {
    pending: "Todo",
    active: "In Progress",
    "awaiting-approval": "In Progress",
    done: "Done",
    dropped: "Done",
  };
  if (!statusField || !lineField) {
    throw new Error('project needs "Backlog status" and "Line" single-select fields');
  }
  const itemByNumber = new Map(
    items.filter((item) => item.content?.number).map((item) => [item.content.number, item.id]),
  );

  for (const story of stories) {
    const number = issueNumbers.get(story.id);
    if (!number) continue;
    let itemId = itemByNumber.get(number);
    if (!itemId) {
      const item = JSON.parse(
        gh([
          "project",
          "item-add",
          String(projectNumber),
          "--owner",
          OWNER,
          "--url",
          `https://github.com/${REPO}/issues/${number}`,
          "--format",
          "json",
        ]),
      );
      itemId = item.id;
    }
    for (const [field, name] of [
      [statusField, story.status],
      [lineField, story.line],
      [boardStatus, boardStatusName[story.status]],
    ]) {
      if (!field) continue;
      gh([
        "project",
        "item-edit",
        "--id",
        itemId,
        "--project-id",
        view.id,
        "--field-id",
        field.id,
        "--single-select-option-id",
        projectOption(field, name),
      ]);
    }
    console.log(`project #${number} -> ${story.line}/${story.status}`);
  }
}

const stories = parseStories(readFileSync("BACKLOG.md", "utf8"));
const invalid = stories.filter(
  (story) => !LINES.includes(story.line) || !STATUSES.includes(story.status),
);
if (invalid.length > 0) {
  for (const story of invalid) {
    console.error(`${story.id}: line=${story.line} status=${story.status} is not mirrorable`);
  }
  process.exit(1);
}

console.log(`${stories.length} stories on ${APPLY ? "apply" : "dry run"}`);
ensureLabels();
const issueNumbers = new Map();
for (const story of stories) issueNumbers.set(story.id, syncStory(story));

if (PROJECT && APPLY) {
  syncProject(Number(PROJECT), stories, issueNumbers);
} else if (PROJECT) {
  console.log(`project ${PROJECT}: would add or update ${stories.length} items`);
}
