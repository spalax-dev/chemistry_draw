/**
 * Structure preview for one search result card (ADR 0019,
 * `docs/planning/contracts.md` §5.1.3).
 *
 * Reuses the existing Indigo/Ketcher render path through the injected
 * `renderPreview` callback and caches object URLs per preview source for the
 * session. A failed render settles as a deterministic `No preview` placeholder
 * and never removes or disables the usable result.
 */

import { useEffect, useState, type CSSProperties } from "react";

import type { SearchPreviewSource } from "../../core/search";
import { tokens } from "../tokens";

/** State of one result preview render. */
export interface SearchPreviewState {
  /** `loading` while rendering, `ready` with a URL, or `error` on failure. */
  status: "loading" | "ready" | "error";
  /** Object URL when `status` is `ready`. */
  url?: string;
}

/** Props for {@link SearchPreview}. */
export interface SearchPreviewProps {
  /** Preview structure source, or `null` when the result is unusable. */
  source: SearchPreviewSource | null;
  /** Result name used for the image's accessible description. */
  name: string;
  /** Renders one preview source to an image object URL. */
  renderPreview: (source: SearchPreviewSource) => Promise<string>;
}

const PREVIEW_BOX: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: 88,
  height: 72,
  flex: "0 0 auto",
  boxSizing: "border-box",
  padding: "4px 6px",
  background: tokens.color.surfacePreview,
  border: `${tokens.borderWidth} solid ${tokens.color.border}`,
  borderRadius: tokens.radius,
  color: tokens.color.textSecondary,
};

const PREVIEW_IMAGE: CSSProperties = {
  display: "block",
  maxWidth: "100%",
  maxHeight: "100%",
  objectFit: "contain",
};

const PREVIEW_TEXT: CSSProperties = {
  fontSize: 11,
  lineHeight: 1.3,
  textAlign: "center",
  color: tokens.color.textSecondary,
};

/** `kind:value` → object URL, for the lifetime of the session. */
const previewCache = new Map<string, string>();

/** In-flight renders keyed by preview source, so duplicate cards share work. */
const pendingRenders = new Map<string, Promise<string>>();

function previewKey(source: SearchPreviewSource): string {
  return `${source.kind}:${source.value}`;
}

function renderOnce(
  source: SearchPreviewSource,
  render: (source: SearchPreviewSource) => Promise<string>,
): Promise<string> {
  const key = previewKey(source);
  const cached = previewCache.get(key);
  if (cached !== undefined) return Promise.resolve(cached);

  const pending = pendingRenders.get(key);
  if (pending !== undefined) return pending;

  const request = render(source)
    .then((url) => {
      previewCache.set(key, url);
      return url;
    })
    .finally(() => {
      pendingRenders.delete(key);
    });
  pendingRenders.set(key, request);
  return request;
}

/**
 * Resolves the preview state for one search result source through the
 * injected renderer, reusing cached URLs for identical sources.
 *
 * @param source - preview structure source, or `null`.
 * @param render - callback that renders the source to an object URL.
 * @returns `loading`, `ready` with URL, or `error` (deterministic placeholder).
 */
export function useSearchPreview(
  source: SearchPreviewSource | null,
  render: (source: SearchPreviewSource) => Promise<string>,
): SearchPreviewState {
  const [result, setResult] = useState<{ source: SearchPreviewSource; url?: string } | null>(null);

  const key = source === null ? null : previewKey(source);

  useEffect(() => {
    if (source === null || key === null || previewCache.has(key)) return;
    let cancelled = false;
    renderOnce(source, render).then(
      (url) => {
        if (!cancelled) setResult({ source, url });
      },
      () => {
        if (!cancelled) setResult({ source });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [source, key, render]);

  if (source === null || key === null) return { status: "error" };
  const cached = previewCache.get(key);
  if (cached !== undefined) return { status: "ready", url: cached };
  if (result !== null && previewKey(result.source) === key) {
    return result.url === undefined ? { status: "error" } : { status: "ready", url: result.url };
  }
  return { status: "loading" };
}

/**
 * Renders the result structure preview: the rendered SVG image, a muted
 * loading hint or the deterministic `No preview` placeholder.
 */
export function SearchPreview({ source, name, renderPreview }: SearchPreviewProps) {
  const preview = useSearchPreview(source, renderPreview);

  if (preview.status === "ready" && preview.url !== undefined) {
    return (
      <span style={PREVIEW_BOX}>
        <img
          src={preview.url}
          alt={`${name} structure preview`}
          draggable={false}
          style={PREVIEW_IMAGE}
        />
      </span>
    );
  }

  return (
    <span style={PREVIEW_BOX}>
      <span style={PREVIEW_TEXT} data-testid="search-preview-placeholder">
        {preview.status === "error" ? "No preview" : "Rendering…"}
      </span>
    </span>
  );
}
