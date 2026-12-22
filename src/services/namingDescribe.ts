/**
 * Local Indigo describe adapter for tab naming (ADR 0020,
 * `docs/planning/contracts.md` §5.2.2).
 *
 * Reads only the local sidecar's existing Indigo capability through the
 * loopback routes: `POST /v2/indigo/convert` converts the committed `.ket`
 * text to canonical SMILES (`chemical/x-daylight-smiles`), then
 * `POST /v2/indigo/calculate` asks for the gross molecular formula of that
 * canonical SMILES. The webview performs no chemistry, never calls an external
 * host, never logs the structure/identity and returns `null` instead of
 * throwing or inventing chemistry whenever the sidecar is unavailable or a
 * response is unusable.
 */

import {
  NAMING_FORMULA_MAX_CHARS,
  normalizeCanonicalSmiles,
  type NamingStructureInput,
} from "../core/tabNaming";
import type { FetchLike } from "./modelSetup";

/** Bounded timeout for each local Indigo describe request. */
export const NAMING_DESCRIBE_TIMEOUT_MS = 6000;

/** Options for {@link describeKet}. */
export interface DescribeKetOptions {
  /** Resolved sidecar base (`http://127.0.0.1:<port>/v2/`), or `null`. */
  apiBase: string | null;
  /** Committed `.ket` document text of one tab. */
  ket: string;
  /** Injectable fetch implementation for tests; defaults to bound `fetch`. */
  fetch?: FetchLike;
  /** Per-request abort timeout in milliseconds; defaults to 6000. */
  timeoutMs?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function indigoUrl(apiBase: string, route: string): string {
  const base = apiBase.replace(/\/+$/, "");
  return base.endsWith("/v2") ? `${base}/${route}` : `${base}/v2/${route}`;
}

async function postJson(
  fetchImpl: FetchLike,
  url: string,
  body: unknown,
  timeoutMs: number,
): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch {
      return null;
    }
    if (!response.ok) return null;
    try {
      return await response.json();
    } catch {
      return null;
    }
  } finally {
    clearTimeout(timer);
  }
}

function normalizeGrossFormula(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const compact = value.replace(/\s+/g, "");
  if (compact.length === 0 || compact.length > NAMING_FORMULA_MAX_CHARS) return null;
  const hasControl = [...compact].some((char) => {
    const code = char.codePointAt(0) ?? 0;
    return code <= 0x1f || code === 0x7f;
  });
  if (hasControl) return null;
  return compact;
}

/**
 * Describes one committed `.ket` structure through the local Indigo sidecar:
 * canonical SMILES first, then the gross molecular formula of that canonical
 * SMILES. Blank text, a missing base, HTTP/transport failures and unusable
 * payloads all resolve to `null` without throwing.
 *
 * @param options - sidecar base, ket text and optional fetch/timeout seams.
 * @returns `{ canonicalSmiles, formula }`, or `null` when unavailable.
 */
export async function describeKet(
  options: DescribeKetOptions,
): Promise<NamingStructureInput | null> {
  const ket = typeof options.ket === "string" ? options.ket.trim() : "";
  if (ket.length === 0) return null;
  if (options.apiBase === null || options.apiBase.trim().length === 0) return null;

  const fetchImpl: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? NAMING_DESCRIBE_TIMEOUT_MS;

  const converted = await postJson(
    fetchImpl,
    indigoUrl(options.apiBase, "indigo/convert"),
    { struct: ket, output_format: "chemical/x-daylight-smiles" },
    timeoutMs,
  );
  if (!isRecord(converted) || typeof converted.struct !== "string") return null;
  const canonicalSmiles = normalizeCanonicalSmiles(converted.struct);
  if (canonicalSmiles === null) return null;

  const calculated = await postJson(
    fetchImpl,
    indigoUrl(options.apiBase, "indigo/calculate"),
    { struct: canonicalSmiles, properties: ["gross"] },
    timeoutMs,
  );
  if (!isRecord(calculated)) return null;
  const formula = normalizeGrossFormula(calculated.gross);
  if (formula === null) return null;

  return { canonicalSmiles, formula };
}
