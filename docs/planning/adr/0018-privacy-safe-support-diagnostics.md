# 0018 — Privacy-safe support diagnostics, feedback and structured logging

- Trigger: security
- Status: accepted
- Date: 2026-12-21
- Activity: ACT-01 (US-003, support-contract)
- Deciders: Repository owner
- Base line: `develop` (1.x)

## Context

Zuro is an offline-first desktop application with no accounts, no telemetry and
no backend service. Support for a user report currently depends on three
separate surfaces: the rotating file log (`<appDataDir>/logs/zuro.log`, 2 MB × 5
through `tauri-plugin-log`), the `log_dir` Tauri command, and
`GET /v2/health`. The log captures host lifecycle, frontend console output and
the forwarded sidecar stdout/stderr, but its lifecycle, model-state and error
lines are mostly free text. There is no support view that collects the app,
OS, runtime, sidecar and model state into one local summary, no in-app feedback
path, and no explicit redaction contract for what a diagnostics export may
contain.

US-003 improves logs and user feedback without changing the product's privacy
promise. The approved decisions settle the boundary:

- a **local-only diagnostics summary** contains app/OS/runtime versions, the
  sidecar port plus `/v2/info` and `/v2/health`, model state, recent errors and
  the log location/files; it excludes secrets, images, documents and raw
  document content;
- the user **saves or copies** that JSON manually and attaches it manually;
  there is no automatic upload or telemetry;
- the summary is exposed in the backstage **About** pane together with the log
  location, recent errors and the support view;
- an **in-app feedback form** opens the system browser to a prefilled new
  GitHub issue in `spalax-dev/chemistry_draw`; the user reviews and submits it
  manually; there is no backend and the app never automatically sends logs,
  images, document content or secrets;
- app and sidecar logs are **structured** around lifecycle, model state and
  recent errors while keeping the existing log location and 2 MB × 5 rotation;
- no secrets, images or document content ever enter the logs.

The privacy boundary is a security decision and the diagnostics JSON, feedback
URL, host command and log fields are contracts. This ADR records both; the
detailed shapes live in `docs/planning/contracts.md` §6.6.

## Decision

Support diagnostics stay local, feedback opens a user-reviewed GitHub issue, and
logs carry stable structured fields under the existing rotation policy.

### 1. Local-only diagnostics summary

- The webview assembles a **schema version 1** JSON summary in memory from
  `support_info`, `GET /v2/info`, `GET /v2/health`, `GET /v2/models` and the
  bounded recent-error buffer. It is exposed in the backstage **About** pane
  with **Copy JSON** and **Save JSON** actions and is never persisted or
  uploaded automatically.
- The summary contains:
  - `schema_version: 1` and an ISO-8601 UTC `generated_at`;
  - `app` (`name: "Zuro"`, `version`);
  - `os` (`platform`, `version`, `arch`);
  - `runtime` (`kind: "desktop" | "browser"`, `label`, `user_agent`, Ketcher
    and React versions);
  - `sidecar` (`port`, `info`, `health`) from the documented endpoint shapes,
    or `null` when the sidecar is unavailable;
  - `models` model state from `GET /v2/models`, or `null` when unavailable;
  - `log` (`dir`, `files` base names) from the host support info/log directory;
  - `recent_errors` (newest first, at most 20 entries with timestamp, source,
    level and scrubbed message).
- The summary **excludes** secrets/credentials/environment values, images and
  image payloads, uploaded files, documents and raw document content (`.ket`,
  Molfile, SMILES, InChI, SDF), tab titles/paths and recent-document lists. It
  contains the log location and file names, never raw log contents. Sensitive
  field names are redacted if a future endpoint or error adds them.
- Saving uses the existing in-app save dialog path with a `.json` suggestion
  (`zuro-diagnostics.json`); the browser fallback downloads the JSON. Copy and
  save are explicit user actions. There is no network request.

### 2. Feedback opens a prefilled GitHub issue

- The in-app feedback form opens the system browser (Tauri opener, or a new
  browser tab outside Tauri) at
  `https://github.com/spalax-dev/chemistry_draw/issues/new`. The fixed
  repository is the project's existing GitHub URL.
- The URL carries only the `title` and `body` query parameters from the
  user-entered form text, percent-encoded. The app adds no logs, diagnostics
  JSON, file attachments, images, document content or secrets automatically.
- The user reviews the prefilled issue on GitHub and submits it manually. The
  app has no backend for feedback, sends no request on its own and cannot
  observe whether an issue was filed.

### 3. Structured logs, location and rotation

- The log location stays the per-user app log directory reported by Tauri/app
  data conventions (`<appDataDir>/logs/zuro.log`; Linux
  `~/.local/share/dev.spalax.zuro/logs/zuro.log`, Windows
  `%LOCALAPPDATA%\dev.spalax.zuro\logs\zuro.log`), with
  **2,000,000 bytes × 5 rotated files** via `tauri-plugin-log`, plus stdout.
  The host keeps forwarding sidecar stdout/stderr line by line with ANSI
  stripped.
- Existing tags (`[zuro]`, `[frontend]`, `indigo-server`) and readable messages
  stay; lifecycle, model-state and error lines gain stable `event=<name>` and
  `key=value` fields. Required coverage is host/frontend/sidecar startup and
  shutdown, sidecar spawn/ready/exit, model state and download/verify
  transitions, and recent warn/error events with a component and scrubbed
  message.
- Logs never contain secrets/credentials/authorization headers/tokens or
  environment values, image bytes/base64/data URLs, or raw document content
  (`.ket`, Molfile, SMILES, InChI, SDF). A shared scrub helper replaces
  sensitive fields and truncates long messages; `/v2/health` remains unchanged
  and is one of the diagnostic sources.

### 4. Host support command

- The Tauri host adds an additive, read-only `support_info` command returning
  app version, OS/arch, runtime description, log directory and the base names
  of existing log files (newest first). `log_dir` remains available. The command
  needs no new capability or filesystem grant; it resolves paths and lists
  metadata only, never log contents.
- No new sidecar route is added: `GET /v2/info`, `GET /v2/health` and
  `GET /v2/models` already provide the versions, health and model state the
  summary needs.

## Alternatives considered

| Alternative                                                   | Why not                                                                                                                                                                              |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Auto-upload diagnostics or add telemetry                      | Violates the offline-first, no-telemetry, no-account promise; there is no backend to receive data and no consent boundary.                                                           |
| Include logs or diagnostics automatically in the feedback URL | Logs and URL bodies can carry document content, paths, images or secrets; GitHub URLs also have length limits. Manual review and manual attachment stay required.                    |
| Add an in-app feedback backend or hosted form                 | Adds a server, account/network surface and a new privacy boundary for a local desktop tool. The existing GitHub repository is the approved channel.                                  |
| Add a sidecar `/v2/support` diagnostics endpoint              | Duplicates existing `/v2/info`, `/v2/health` and `/v2/models`; the host owns log location/files and the webview already has the sidecar data.                                        |
| Log JSON lines instead of tagged key=value text               | The log mixes Tauri host text, forwarded sidecar tracing and frontend lines; tagged key=value fields preserve existing tooling and manual checks while still being machine-readable. |
| Change rotation or move the log directory                     | The current 2 MB × 5 rotation and documented app log location already work; changing them breaks existing support instructions and manual checks.                                    |
| Keep free-text lifecycle/model/error logs                     | Makes support diagnosis and redaction tests brittle; stable event names and fields are testable and keep sensitive payload rules explicit.                                           |

## Consequences

- **Positive:** support can ask for one reviewed JSON summary plus the log files
  without any hidden upload; the About pane gives users actionable state and
  recent errors; feedback goes through the existing GitHub repo with an explicit
  review step; logs are structured and their privacy rules are testable.
- **Negative:** the webview gains a diagnostics/redaction helper and support UI
  to maintain; the host command and sidecar structured events expand the
  automated test matrix; log format changes must keep the existing human
  tags/checks working; no server-side visibility into feedback unless the user
  submits the issue.
- **Follow-up:** ACT-02 extends the Playwright mocks/fixtures for `support_info`,
  `log_dir`, diagnostics/model data and feedback opener calls; ACT-03 adds the
  host `support_info` command and structured host/sidecar events while keeping
  rotation; ACT-04 adds the pure diagnostics/redaction/recent-error helpers, the
  feedback URL builder, frontend structured logging and the About support view
  with tests. Manual packaged checks remain in `docs/verification.md`.

## References

- `docs/planning/contracts.md` §1, §3.1, §5, §6.1, §6.3, §6.5, §6.6, §8 —
  support command, diagnostics/feedback/log privacy contracts, ownership.
- `docs/planning/architecture.md` §1–§6 — containers, About support flow, data,
  cross-cutting privacy and logging.
- `docs/planning/structure.md` §1–§6 — planned diagnostics/support modules,
  host command home and test locations.
- `docs/planning/sequences/support-diagnostics.puml` — diagnostics export and
  feedback flow.
- `docs/planning/adr/0016-zuro-identity-contract.md` — Zuro identity and
  preserved GitHub repository URL.
- `docs/planning/adr/0017-playwright-integration-tests.md` — mocked Playwright
  boundary extended for support fixtures.
- `docs/testing.md` §6.6 and `docs/harness/testing-notes.md` §4.5, §5.4 —
  diagnostics, redaction, logging and Playwright support tests.
