/**
 * Contract for `src/core/feedback.ts`, the prefilled GitHub feedback URL
 * builder (ADR 0018, `docs/planning/contracts.md` §6.6.3, `docs/testing.md`
 * §6.6).
 *
 * The builder adds only the user-entered title and body, in that order, to the
 * fixed `spalax-dev/chemistry_draw` new-issue URL. It never calls fetch, never
 * opens a browser itself and never appends logs, diagnostics, images, document
 * content or secrets.
 */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { SIMPLE_ERRORS as DOCUMENT_ERRORS } from "./errorText";
import { SIMPLE_ERRORS as RECOGNITION_ERRORS } from "./recognizeErrors";
import {
  buildFeedbackIssueUrl,
  FEEDBACK_FORM_COPY,
  FEEDBACK_ISSUE_BASE_URL,
  FEEDBACK_REPOSITORY,
} from "./feedback";

const SUPPORT_SECTION = readFileSync(
  new URL("../ui/backstage/SupportSection.tsx", import.meta.url),
  "utf8",
);
const MODELS_SECTION = readFileSync(
  new URL("../ui/backstage/ModelsSection.tsx", import.meta.url),
  "utf8",
);
const MODEL_SETUP_DIALOG = readFileSync(
  new URL("../ui/dialogs/ModelSetupDialog.tsx", import.meta.url),
  "utf8",
);
const RECOGNIZE_ERRORS = readFileSync(new URL("./recognizeErrors.ts", import.meta.url), "utf8");
const FEEDBACK_SOURCE = readFileSync(new URL("./feedback.ts", import.meta.url), "utf8");
const DIAGNOSTICS_SOURCE = readFileSync(new URL("./diagnostics.ts", import.meta.url), "utf8");

function parsed(url: string): URL {
  return new URL(url);
}

describe("buildFeedbackIssueUrl", () => {
  it("uses the fixed spalax-dev/chemistry_draw repository", () => {
    expect(FEEDBACK_REPOSITORY).toBe("spalax-dev/chemistry_draw");
    expect(FEEDBACK_ISSUE_BASE_URL).toBe("https://github.com/spalax-dev/chemistry_draw/issues/new");
  });

  it("encodes title then body and nothing else", () => {
    const url = buildFeedbackIssueUrl({ title: "Crash on open", body: "Line 1\nLine 2 café" });
    const parsedUrl = parsed(url);

    expect(`${parsedUrl.origin}${parsedUrl.pathname}`).toBe(FEEDBACK_ISSUE_BASE_URL);
    expect(parsedUrl.hash).toBe("");
    expect([...parsedUrl.searchParams.keys()]).toEqual(["title", "body"]);
    expect(parsedUrl.searchParams.get("title")).toBe("Crash on open");
    expect(parsedUrl.searchParams.get("body")).toBe("Line 1\nLine 2 café");
    expect(parsedUrl.search).toMatch(/^\?title=Crash\+on\+open&body=/);
  });

  it("keeps empty form values as empty parameters", () => {
    expect(buildFeedbackIssueUrl({ title: "", body: "" })).toBe(
      `${FEEDBACK_ISSUE_BASE_URL}?title=&body=`,
    );
  });

  it("encodes spaces, newlines, Unicode and reserved characters with URLSearchParams", () => {
    const title = "A & B / 100%";
    const body = "line 1\nline 2\r\némoji 🧪?x=1#frag";
    const url = buildFeedbackIssueUrl({ title, body });
    const parsedUrl = parsed(url);

    expect(parsedUrl.searchParams.get("title")).toBe(title);
    expect(parsedUrl.searchParams.get("body")).toBe(body);
    expect(parsedUrl.search).toBe(
      `?title=${new URLSearchParams({ title }).toString().split("=")[1]}&body=${
        new URLSearchParams({ body }).toString().split("=")[1]
      }`,
    );
  });

  it("adds no diagnostics, logs, image, document or secret payload of its own", () => {
    const url = buildFeedbackIssueUrl({ title: "Bug", body: "Steps" });
    const body = parsed(url).searchParams.get("body");

    expect(body).toBe("Steps");
    expect(url).not.toContain("schema_version");
    expect(url).not.toContain("recent_errors");
    expect(url).not.toContain("zuro-diagnostics");
    expect(url).not.toContain("data:image");
    expect(url).not.toContain("zuro.log");
    expect(url).not.toContain("InChI=");
  });

  it("never calls fetch or any network API", () => {
    expect(FEEDBACK_SOURCE).not.toMatch(/\bfetch\(|XMLHttpRequest|sendBeacon|openUrl|window\.open/);
  });
});

describe("feedback and support copy consistency", () => {
  it("keeps the feedback form copy explicit about manual review and privacy", () => {
    expect(FEEDBACK_FORM_COPY.lead).toMatch(/review and submit/i);
    expect(FEEDBACK_FORM_COPY.lead).toMatch(/GitHub/);
    expect(FEEDBACK_FORM_COPY.privacy).toMatch(
      /logs, diagnostics JSON, images, documents and secrets are never attached automatically/i,
    );
    expect(SUPPORT_SECTION).toContain("FEEDBACK_FORM_COPY");
    expect(SUPPORT_SECTION).toContain("SUPPORT_COPY");
  });

  it("uses the Models dialog and recognition-model wording consistently", () => {
    expect(RECOGNIZE_ERRORS).toContain("Models entry in the toolbar");
    expect(RECOGNIZE_ERRORS).toContain("recognition models");
    expect(MODEL_SETUP_DIALOG).toContain("recognition models");
    expect(MODELS_SECTION).toContain("recognition models");
    expect(MODELS_SECTION).toContain("Models dialog");
    expect(MODELS_SECTION).toContain("Open model setup");
    expect(DIAGNOSTICS_SOURCE).toContain("recognition models");
    expect(DIAGNOSTICS_SOURCE).toContain("Models dialog");
    expect(SUPPORT_SECTION).toContain("SUPPORT_COPY.modelsNote");
  });

  it("keeps shared document and recognition error fragments mapped identically", () => {
    const shared = Object.keys(DOCUMENT_ERRORS).filter((key) => key in RECOGNITION_ERRORS);
    expect(shared.length).toBeGreaterThanOrEqual(4);
    for (const key of shared) {
      expect(RECOGNITION_ERRORS[key]).toBe(DOCUMENT_ERRORS[key]);
    }
  });
});
