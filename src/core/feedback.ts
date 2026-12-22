/**
 * Prefilled GitHub feedback issue URL builder (ADR 0018,
 * `docs/planning/contracts.md` §6.6.3, `docs/testing.md` §6.6).
 *
 * Pure module: it adds only the user-entered `title` and `body` query
 * parameters, in order, to the fixed `spalax-dev/chemistry_draw` new-issue URL.
 * It never calls fetch, opens a browser or appends logs, diagnostics JSON,
 * images, document content or secrets.
 */

/** Fixed repository for user feedback issues (ADR 0016, ADR 0018). */
export const FEEDBACK_REPOSITORY = "spalax-dev/chemistry_draw";

/** Fixed GitHub new-issue URL the feedback form opens in the system browser. */
export const FEEDBACK_ISSUE_BASE_URL = `https://github.com/${FEEDBACK_REPOSITORY}/issues/new`;

/** User-entered feedback fields. */
export interface FeedbackInput {
  /** Issue title text. */
  title: string;
  /** Issue body text. */
  body: string;
}

/** User-facing feedback copy pinned by Vitest and shared with the About view. */
export const FEEDBACK_FORM_COPY = {
  lead: "Opens a new GitHub issue in your browser for you to review and submit manually. There is no feedback backend and the app sends nothing on its own.",
  privacy:
    "Only the title and body you enter are included. Logs, diagnostics JSON, images, documents and secrets are never attached automatically.",
} as const;

/**
 * Builds the fixed-repository GitHub new-issue URL from the user-entered form
 * text, percent-encoded through `URLSearchParams` with `title` then `body`.
 * Empty values remain empty parameters; no other query or fragment is added.
 *
 * @param input - the user-entered feedback title and body text.
 * @returns the prefilled GitHub new-issue URL.
 */
export function buildFeedbackIssueUrl(input: FeedbackInput): string {
  const params = new URLSearchParams();
  params.set("title", input.title);
  params.set("body", input.body);
  return `${FEEDBACK_ISSUE_BASE_URL}?${params.toString()}`;
}
