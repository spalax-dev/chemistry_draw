/**
 * Contract for `src/core/diagnostics.ts`, the pure support-diagnostics layer
 * (ADR 0018, `docs/planning/contracts.md` §6.6, `docs/testing.md` §6.6).
 *
 * The module owns the schema-version-1 summary builder, its whitelist and
 * redaction rules, the bounded recent-error buffer, the structured log event
 * formatter and the save filename. It imports neither Tauri nor the DOM, so
 * these tests run in the Node Vitest environment without mocks.
 */
import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import {
  buildDiagnosticsSummary,
  createRecentErrorBuffer,
  DIAGNOSTICS_FILENAME,
  DIAGNOSTICS_SCHEMA_VERSION,
  formatDiagnosticsJson,
  formatStructuredEvent,
  LOG_MESSAGE_LIMIT,
  normalizeRecentErrors,
  RECENT_ERROR_LIMIT,
  RECENT_ERROR_MESSAGE_LIMIT,
  redactSensitiveData,
  scrubLogMessage,
  scrubText,
  SUPPORT_COPY,
  type DiagnosticsSummary,
  type RecentError,
  type RuntimeInfo,
  type SupportInfo,
} from "./diagnostics";

const RUNTIME: RuntimeInfo = {
  kind: "desktop",
  label: "Desktop (Tauri)",
  user_agent: "Mozilla/5.0 (X11; Linux x86_64) ZuroTest",
  ketcher: "3.21.0",
  react: "18.3.1",
};

const SUPPORT_INFO: SupportInfo = {
  app_version: "0.1.8",
  os: "Linux",
  os_version: "6.x",
  arch: "x86_64",
  runtime: "Tauri v2",
  log_dir: "/home/user/.local/share/dev.spalax.zuro/logs",
  log_files: ["zuro.log"],
};

const NOW = () => new Date("2026-12-21T12:34:56.000Z");

function fullInput() {
  return {
    supportInfo: SUPPORT_INFO,
    appVersion: "0.1.8",
    runtime: RUNTIME,
    sidecarPort: 9321,
    sidecarInfo: {
      Indigo: { version: "1.49.0" },
      indigo_version: "1.49.0",
      api_path: "http://127.0.0.1:9321/v2",
      imago_versions: ["local-ocsr"],
      access_token: "must-not-leak",
    },
    sidecarHealth: {
      status: "ok",
      version: "0.1.8",
      pid: 1234,
      port: 9321,
      uptime_seconds: 42,
      indigo_version: "1.49.0",
      onnxruntime_version: "onnxruntime api 1.31.x (ort 2.0.0-rc.15)",
      models: ["image-classifier@Iagea/d21f4cb"],
      cookie: "must-not-leak",
    },
    models: {
      catalog_version: 1,
      installed_catalog_version: 1,
      update_available: false,
      ready: true,
      manifest_present: true,
      total_bytes: 323_987_190,
      installed_bytes: 323_987_190,
      models: [
        {
          key: "image-classifier",
          id: "image-classifier@Iagea/d21f4cb",
          version: "Iagea/d21f4cb",
          license: "MIT",
          total_bytes: 8_162_917,
          installed_bytes: 8_162_917,
          installed: true,
          missing: [],
        },
      ],
      download: {
        state: "idle",
        downloaded_bytes: 0,
        total_bytes: 323_987_190,
        current_file: null,
        error: null,
      },
      authorization: "must-not-leak",
    },
    recentErrors: [] as RecentError[],
    now: NOW,
  };
}

describe("buildDiagnosticsSummary", () => {
  it("builds the exact schema-version-1 summary shape from whitelisted fields", () => {
    const summary = buildDiagnosticsSummary(fullInput());

    expect(summary.schema_version).toBe(1);
    expect(DIAGNOSTICS_SCHEMA_VERSION).toBe(1);
    expect(summary.generated_at).toBe("2026-12-21T12:34:56.000Z");
    expect(summary.app).toEqual({ name: "Zuro", version: "0.1.8" });
    expect(summary.os).toEqual({ platform: "Linux", version: "6.x", arch: "x86_64" });
    expect(summary.runtime).toEqual(RUNTIME);
    expect(Object.keys(summary).sort()).toEqual([
      "app",
      "generated_at",
      "log",
      "models",
      "os",
      "recent_errors",
      "runtime",
      "schema_version",
      "sidecar",
    ]);

    expect(summary.sidecar.port).toBe(9321);
    expect(summary.sidecar.info).toEqual({
      indigo_version: "1.49.0",
      api_path: "http://127.0.0.1:9321/v2",
      imago_versions: ["local-ocsr"],
    });
    expect(Object.keys(summary.sidecar.info ?? {}).sort()).toEqual([
      "api_path",
      "imago_versions",
      "indigo_version",
    ]);
    expect(summary.sidecar.health).toEqual({
      status: "ok",
      version: "0.1.8",
      pid: 1234,
      port: 9321,
      uptime_seconds: 42,
      indigo_version: "1.49.0",
      onnxruntime_version: "onnxruntime api 1.31.x (ort 2.0.0-rc.15)",
      models: ["image-classifier@Iagea/d21f4cb"],
    });
    expect(Object.keys(summary.sidecar.health ?? {}).sort()).toEqual([
      "indigo_version",
      "models",
      "onnxruntime_version",
      "pid",
      "port",
      "status",
      "uptime_seconds",
      "version",
    ]);

    expect(summary.models).toEqual({
      ready: true,
      manifest_present: true,
      catalog_version: 1,
      installed_catalog_version: 1,
      update_available: false,
      installed_bytes: 323_987_190,
      total_bytes: 323_987_190,
      download: {
        state: "idle",
        downloaded_bytes: 0,
        total_bytes: 323_987_190,
        current_file: null,
        error: null,
      },
      models: [
        {
          key: "image-classifier",
          id: "image-classifier@Iagea/d21f4cb",
          version: "Iagea/d21f4cb",
          installed: true,
          missing: [],
        },
      ],
    });
    expect(summary.log).toEqual({
      dir: "/home/user/.local/share/dev.spalax.zuro/logs",
      files: ["zuro.log"],
    });
    expect(summary.recent_errors).toEqual([]);

    const serialized = JSON.stringify(summary);
    expect(serialized).not.toContain("must-not-leak");
    expect(serialized).not.toContain("license");
    expect(serialized).not.toContain('Indigo":{"version"');
  });

  it("uses null and empty fallbacks when support info or endpoints are unavailable", () => {
    const summary = buildDiagnosticsSummary({
      supportInfo: null,
      appVersion: "0.1.8",
      runtime: { ...RUNTIME, kind: "browser", label: "Browser" },
      sidecarPort: null,
      sidecarInfo: null,
      sidecarHealth: null,
      models: null,
      recentErrors: [],
      now: NOW,
    });

    expect(summary.os).toBeNull();
    expect(summary.app).toEqual({ name: "Zuro", version: "0.1.8" });
    expect(summary.runtime.kind).toBe("browser");
    expect(summary.sidecar).toEqual({ port: null, info: null, health: null });
    expect(summary.models).toBeNull();
    expect(summary.log).toEqual({ dir: null, files: [] });
    expect(summary.recent_errors).toEqual([]);
  });

  it("keeps null strings inside support info and derives the port from health or api_path", () => {
    const summary = buildDiagnosticsSummary({
      ...fullInput(),
      supportInfo: {
        app_version: "0.1.8",
        os: null,
        os_version: null,
        arch: null,
        runtime: null,
        log_dir: null,
        log_files: [],
      },
      sidecarPort: null,
      sidecarInfo: { api_path: "http://127.0.0.1:9444/v2", imago_versions: [] },
      sidecarHealth: null,
    });

    expect(summary.os).toEqual({ platform: null, version: null, arch: null });
    expect(summary.sidecar.port).toBe(9444);
    expect(summary.sidecar.info).toEqual({
      indigo_version: null,
      api_path: "http://127.0.0.1:9444/v2",
      imago_versions: [],
    });
    expect(summary.log).toEqual({ dir: null, files: [] });
  });

  it("reduces log files to base names so directories cannot leak", () => {
    const summary = buildDiagnosticsSummary({
      ...fullInput(),
      supportInfo: {
        ...SUPPORT_INFO,
        log_files: ["/home/user/logs/zuro.log", "C:\\logs\\zuro.log.1", "zuro.log"],
      },
    });

    expect(summary.log.files).toEqual(["zuro.log", "zuro.log.1", "zuro.log"]);
  });

  it("formats pretty JSON with the documented save filename and whitelisted shape", () => {
    const summary = buildDiagnosticsSummary(fullInput());
    const json = formatDiagnosticsJson(summary);

    expect(DIAGNOSTICS_FILENAME).toBe("zuro-diagnostics.json");
    expect(json).toContain('\n  "schema_version": 1');
    const parsed = JSON.parse(json) as DiagnosticsSummary;
    expect(parsed).toEqual(summary);
  });
});

describe("redaction and scrubbing", () => {
  it("replaces every sensitive key recursively with [redacted]", () => {
    const redacted = redactSensitiveData({
      token: "t",
      password: "p",
      passwd: "p2",
      secret: "s",
      credential: "c",
      authorization: "auth",
      cookie: "cookie",
      api_key: "key",
      apiKey: "camel",
      session: "session",
      nested: {
        access_token: "nested-token",
        safe: "kept",
      },
      list: [{ password: "list-password", ignored: "kept" }],
    }) as Record<string, unknown>;

    for (const key of [
      "token",
      "password",
      "passwd",
      "secret",
      "credential",
      "authorization",
      "cookie",
      "api_key",
      "apiKey",
      "session",
    ]) {
      expect(redacted[key]).toBe("[redacted]");
    }
    expect(redacted.nested).toEqual({ access_token: "[redacted]", safe: "kept" });
    expect(redacted.list).toEqual([{ password: "[redacted]", ignored: "kept" }]);
  });

  it("scrubs image data URLs, document structures and secret assignments from text", () => {
    const samples = [
      "data:image/png;base64,AAAA",
      '{"root":{"nodes":[{"$ref":"mol0"}]}}',
      "\n  zuro\n\n  2  1  0  0  0  0  0  0  0  0999 V2000\nM  END",
      "CN1C=NC2=C1C(=O)N(C)C(=O)N2C",
      "CCO",
      "InChI=1S/C2H6O/c1-2-3/h3H,2H2,1H3",
      "benzene\n$$$$",
      "password=hunter2",
      "secret: topsecret",
      "Authorization: Bearer abc.def.ghi",
    ];

    for (const sample of samples) {
      const scrubbed = scrubText(sample);
      expect(scrubbed).toContain("[redacted]");
      for (const secret of [
        "AAAA",
        "mol0",
        "V2000",
        "CN1C=NC2",
        "CCO",
        "C2H6O",
        "$$$$",
        "hunter2",
        "topsecret",
        "abc.def.ghi",
      ]) {
        expect(scrubbed).not.toContain(secret);
      }
    }
  });

  it("keeps ordinary error copy, paths and version labels readable", () => {
    const message = "The chemistry server stopped unexpectedly. Restart the app.";
    expect(scrubText(message)).toBe(message);
    expect(scrubText("/home/user/.local/share/dev.spalax.zuro/logs/zuro.log")).toBe(
      "/home/user/.local/share/dev.spalax.zuro/logs/zuro.log",
    );
    expect(scrubText("Desktop (Tauri)")).toBe("Desktop (Tauri)");
    expect(scrubText("onnxruntime api 1.31.x (ort 2.0.0-rc.15)")).toBe(
      "onnxruntime api 1.31.x (ort 2.0.0-rc.15)",
    );
  });

  it("truncates log messages to 500 characters", () => {
    expect(LOG_MESSAGE_LIMIT).toBe(500);
    expect(scrubLogMessage("x".repeat(700)).length).toBe(500);
  });

  it("formats stable event=name and key=value fields on one line", () => {
    const line = formatStructuredEvent("error", {
      component: "frontend",
      level: "error",
      message: "The chemistry server stopped unexpectedly. Restart the app. password=hunter2",
      ignored: undefined,
    });

    expect(line).toContain("event=error");
    expect(line).toContain("component=frontend");
    expect(line).toContain("level=error");
    expect(line).toContain(
      'message="The chemistry server stopped unexpectedly. Restart the app. password=[redacted]"',
    );
    expect(line).not.toContain("\n");
    expect(line).not.toContain("ignored");
    expect(line).not.toContain("hunter2");
  });
});

describe("recent-error buffer", () => {
  it("keeps newest first, caps at 20 entries and drops the oldest", () => {
    const buffer = createRecentErrorBuffer({
      now: () => new Date("2026-12-21T12:34:00.000Z"),
    });

    for (let index = 0; index < RECENT_ERROR_LIMIT + 5; index += 1) {
      buffer.add({ level: index % 2 === 0 ? "error" : "warn", message: `error ${index}` });
    }

    const entries = buffer.list();
    expect(RECENT_ERROR_LIMIT).toBe(20);
    expect(entries).toHaveLength(20);
    expect(entries[0]?.message).toBe("error 24");
    expect(entries[19]?.message).toBe("error 5");
    expect(entries.map((entry) => entry.message)).not.toContain("error 0");
    expect(entries[0]?.timestamp).toBe("2026-12-21T12:34:00.000Z");
    expect(entries.every((entry) => entry.source === "frontend")).toBe(true);
  });

  it("truncates messages to 500 characters and scrubs secrets and structures", () => {
    const buffer = createRecentErrorBuffer({ now: NOW });
    buffer.add({
      level: "error",
      message: `password=hunter2 CCO ${"x".repeat(700)}`,
    });

    const entry = buffer.list()[0];
    expect(RECENT_ERROR_MESSAGE_LIMIT).toBe(500);
    expect(entry?.message.length).toBeLessThanOrEqual(500);
    expect(entry?.message).not.toContain("hunter2");
    expect(entry?.message).not.toContain("CCO");
    expect(entry?.message).toContain("[redacted]");
  });

  it("notifies subscribers and clears entries", () => {
    const buffer = createRecentErrorBuffer({ now: NOW });
    const listener = vi.fn();
    const unsubscribe = buffer.subscribe(listener);

    buffer.add({ message: "one" });
    expect(listener).toHaveBeenCalledTimes(1);

    buffer.clear();
    expect(buffer.list()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    buffer.add({ message: "two" });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("normalizes injected summaries newest first with scrubbed messages", () => {
    const entries: RecentError[] = [
      {
        timestamp: "2026-12-21T12:34:00.000Z",
        source: "frontend",
        level: "error",
        message: "older",
      },
      {
        timestamp: "2026-12-21T12:35:00.000Z",
        source: "sidecar",
        level: "warn",
        message: "newer secret=topsecret",
      },
    ];

    const normalized = normalizeRecentErrors(entries);

    expect(normalized[0]?.message).toBe("newer secret=[redacted]");
    expect(normalized[1]?.message).toBe("older");
    expect(normalized[0]?.source).toBe("sidecar");
  });

  it("keeps the summary free of secrets, images and document content", () => {
    const summary = buildDiagnosticsSummary({
      ...fullInput(),
      recentErrors: [
        {
          timestamp: "2026-12-21T12:34:00.000Z",
          source: "frontend",
          level: "error",
          message:
            "password=hunter2 data:image/png;base64,AAAA SMILES CN1C=NC2=C1C(=O)N(C)C(=O)N2C " +
            '{"root":{"nodes":[]}}',
        },
      ],
    });

    const serialized = formatDiagnosticsJson(summary);
    expect(serialized).not.toMatch(
      /hunter2|AAAA|CN1C=NC2|data:image|\{\\?"root\\?"\s*:|password=hunter2/i,
    );
    expect(serialized).toContain("[redacted]");
  });
});

describe("support and logging source contracts", () => {
  const LOGGING_SOURCE = readFileSync(new URL("../services/logging.ts", import.meta.url), "utf8");
  const SUPPORT_SOURCE = readFileSync(new URL("../services/support.ts", import.meta.url), "utf8");

  it("keeps the support privacy copy explicit about manual attachment", () => {
    expect(SUPPORT_COPY.privacy).toMatch(/never includes secrets, images, documents/i);
    expect(SUPPORT_COPY.privacy).toMatch(/manually/i);
    expect(SUPPORT_COPY.lead).toMatch(/nothing is uploaded automatically/i);
    expect(SUPPORT_COPY.modelsNote).toMatch(/Models dialog/);
    expect(SUPPORT_COPY.modelsNote).toMatch(/recognition models/);
  });

  it("keeps frontend logging on the source tag, structured events and recent errors", () => {
    expect(LOGGING_SOURCE).toContain("[frontend] session start");
    expect(LOGGING_SOURCE).toContain("formatStructuredEvent");
    expect(LOGGING_SOURCE).toContain('formatStructuredEvent("session_start"');
    expect(LOGGING_SOURCE).toContain('formatStructuredEvent("error"');
    expect(LOGGING_SOURCE).toContain('component: "frontend"');
    expect(LOGGING_SOURCE).toContain("recentErrorBuffer");
    expect(LOGGING_SOURCE).toContain("scrubLogMessage");
    expect(LOGGING_SOURCE).toMatch(/unhandledrejection/);
  });

  it("keeps the support adapter local-only and on the documented commands", () => {
    expect(SUPPORT_SOURCE).toContain('"support_info"');
    expect(SUPPORT_SOURCE).toContain('"log_dir"');
    expect(SUPPORT_SOURCE).toContain("openFeedbackIssue");
    expect(SUPPORT_SOURCE).toContain("saveDiagnosticsJson");
    expect(SUPPORT_SOURCE).toMatch(/\/v2\//);
    expect(SUPPORT_SOURCE).not.toMatch(
      /huggingface|github\.com\/spalax-dev.*fetch|fetch\([^)]*github/i,
    );
  });
});
