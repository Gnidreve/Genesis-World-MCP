/**
 * Shared utilities for the CAS genesisWorld MCP server.
 */

import { credentialsStorage } from "./credentials.js";

type QueryValue = string | number | boolean | undefined | null;
type QueryParams = Record<string, QueryValue | QueryValue[]>;

const BASE_URL = process.env.GENESISWORLD_BASE_URL?.replace(/\/+$/, "");
const USERNAME = process.env.GENESISWORLD_USERNAME ?? "";
const PASSWORD = process.env.GENESISWORLD_PASSWORD ?? "";
const PRODUCT_KEY = process.env.GENESISWORLD_PRODUCT_KEY;

export interface EnsureConfigOptions {
  /**
   * `--client-credentials` mode (ROADMAP P12): the server holds no fixed
   * genesisWorld *user* identity of its own, so GENESISWORLD_USERNAME/
   * PASSWORD are not required — each request supplies its own. The product
   * key is unaffected and stays mandatory: it identifies the proxy's
   * product license, not the connecting user, and is never client-supplied
   * (see src/credentials.ts).
   */
  clientCredentials?: boolean;
}

export function ensureConfig(opts: EnsureConfigOptions = {}): void {
  if (!BASE_URL) {
    console.error(
      "[cas-genesisworld-mcp] FATAL: GENESISWORLD_BASE_URL is not set. " +
        "Provide it as an environment variable, e.g. " +
        "http://your-server/genesisrest.svc"
    );
    process.exit(1);
  }

  if (!PRODUCT_KEY) {
    console.error(
      "[cas-genesisworld-mcp] FATAL: GENESISWORLD_PRODUCT_KEY is not set. " +
        "It is mandatory and is sent as the X-CAS-PRODUCT-KEY header on " +
        "every request — even with Basic Auth credentials present, the " +
        "genesisWorld server is reported to reject requests without it " +
        "(HTTP 401 Unauthorized)."
    );
    process.exit(1);
  }

  if (opts.clientCredentials) {
    console.error(
      "[cas-genesisworld-mcp] --client-credentials mode: this server holds " +
        "no fixed genesisWorld user identity. Each request must supply its " +
        "own Basic Auth credentials via headers; the product key stays " +
        "server-side (see AGENTS.md)."
    );
    return;
  }

  if (!USERNAME && !PASSWORD) {
    console.error(
      "[cas-genesisworld-mcp] WARNING: no Basic Auth credentials set " +
        "(GENESISWORLD_USERNAME / GENESISWORLD_PASSWORD). Requests will be " +
        "sent unauthenticated and will most likely fail."
    );
  }
}

export function getBaseUrl(): string {
  if (!BASE_URL) throw new Error("GENESISWORLD_BASE_URL not configured");
  return BASE_URL;
}

function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const override = credentialsStorage.getStore();
  const username = override?.username ?? USERNAME;
  const password = override?.password ?? PASSWORD;
  if (username || password) {
    const token = Buffer.from(`${username}:${password}`).toString("base64");
    headers["Authorization"] = `Basic ${token}`;
  }
  headers["X-CAS-PRODUCT-KEY"] = PRODUCT_KEY ?? "";
  return headers;
}

function buildUrl(path: string, query: QueryParams): URL {
  const baseUrl = getBaseUrl();
  const url = new URL(`${baseUrl}${path}`);
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null && item !== "") {
          url.searchParams.append(key, String(item));
        }
      }
    } else {
      url.searchParams.set(key, String(value));
    }
  }
  return url;
}

/**
 * Log one upstream call to stderr unless GENESISWORLD_QUIET=true. Query
 * values are left out: they can be personal data (searched names, phone
 * numbers).
 */
function logCall(method: string, url: URL, status: number, startedAt: number): void {
  if ((process.env.GENESISWORLD_QUIET ?? "").toLowerCase() === "true") return;
  const ms = Date.now() - startedAt;
  const params = [...new Set(url.searchParams.keys())].join("&");
  console.error(
    `[cas-genesisworld-mcp] ${method} ${url.pathname}${params && `?${params}`} -> ${status} (${ms}ms)`
  );
}

type Method = "GET" | "POST" | "PUT" | "DELETE";

interface RequestOptions {
  /** JSON-encoded unless `contentType` says otherwise. */
  body?: unknown;
  contentType?: string;
  extraHeaders?: Record<string, string>;
}

/**
 * The one request cycle against the genesisWorld REST API: URL, auth,
 * logging, and HTTP errors as exceptions. Returns the unread response so
 * callers decide between text and bytes.
 */
async function request(
  method: Method,
  path: string,
  query: QueryParams,
  { body, contentType = "application/json", extraHeaders }: RequestOptions = {}
): Promise<Response> {
  const url = buildUrl(path, query);
  const headers = { ...authHeaders(), ...extraHeaders };
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    headers["Content-Type"] = contentType;
    init.body = contentType === "application/json" ? JSON.stringify(body) : String(body);
  }

  const startedAt = Date.now();
  const res = await fetch(url, init);
  logCall(method, url, res.status, startedAt);

  if (!res.ok) {
    const text = await res.text();
    throw new Error(
      `HTTP ${res.status} ${res.statusText} for ${method} ${url.pathname}${url.search}\n` +
        text.slice(0, 4000)
    );
  }
  return res;
}

/** GET a text (usually JSON) response. */
export async function apiGet(path: string, query: QueryParams): Promise<string> {
  return (await request("GET", path, query)).text();
}

/**
 * POST/PUT/DELETE with a text (usually JSON) response.
 *
 * `body` is JSON-encoded unless a non-JSON `contentType` is given, in which
 * case it is sent as-is (e.g. the notes-affix endpoint takes text/plain or
 * text/html). An empty upstream response body is normalized to a small JSON
 * status object so tool results are never blank.
 */
export async function apiSend(
  method: "POST" | "PUT" | "DELETE",
  path: string,
  query: QueryParams,
  body?: unknown,
  contentType?: string,
  extraHeaders?: Record<string, string>
): Promise<string> {
  const res = await request(method, path, query, { body, contentType, extraHeaders });
  return (await res.text()) || JSON.stringify({ ok: true, status: res.status });
}

export interface BinaryFile {
  bytes: Buffer;
  contentType: string;
  /** From the CAS-FILE-EXTENSION header, when the server sends it. */
  extension?: string;
}

/**
 * Any request whose response is a file. The bytes are never decoded here;
 * return them with `binaryResult` or `fileResult`.
 */
export async function apiBinary(
  method: Method,
  path: string,
  query: QueryParams,
  body?: unknown
): Promise<BinaryFile> {
  const res = await request(method, path, query, { body });
  return {
    bytes: Buffer.from(await res.arrayBuffer()),
    contentType: res.headers.get("content-type") ?? "application/octet-stream",
    extension: res.headers.get("cas-file-extension") ?? undefined,
  };
}

/**
 * Quote an ETag value for use in an If-Match header (RFC 7232). The API
 * returns the bare value in the object's ETAG field; the header wants it
 * quoted. Already-quoted or weak (W/"...") values pass through unchanged.
 */
export function formatIfMatch(etag: string): string {
  const v = etag.trim();
  if (v.startsWith('"') || v.startsWith("W/")) return v;
  return `"${v}"`;
}

/** Best-effort ETAG extraction from a data-object payload. */
export function extractEtag(parsed: unknown): string | undefined {
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const obj = parsed as Record<string, any>;
  const candidate = obj.fields?.ETAG ?? obj.ETAG ?? obj.etag ?? undefined;
  return typeof candidate === "string" && candidate ? candidate : undefined;
}

/**
 * Maximum characters a tool result may carry before being truncated
 * (guards against runaway payloads eating the agent's context). Configured
 * via GENESISWORLD_MAX_RESULT_CHARS; 0 disables truncation.
 */
export function maxResultChars(): number {
  const raw = process.env.GENESISWORLD_MAX_RESULT_CHARS;
  if (raw === undefined || raw === "") return 60_000;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n >= 0 ? n : 60_000;
}

/** Truncate an outgoing result body with an actionable hint appended. */
export function capResult(body: string): string {
  const cap = maxResultChars();
  if (cap === 0 || body.length <= cap) return body;
  return (
    body.slice(0, cap) +
    `\n... [truncated: response was ${body.length} chars, cap is ${cap}. ` +
    "Narrow the result with 'fields', 'page'/'entriesPerPage', or a view; " +
    "raise/disable the cap via GENESISWORLD_MAX_RESULT_CHARS.]"
  );
}

export function jsonResult(text: string) {
  let body = text;
  try {
    body = JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    // Not JSON — return the raw body unchanged.
  }
  return { content: [{ type: "text" as const, text: capResult(body) }] };
}

/**
 * A file as base64 inside JSON. Cut base64 is useless, so a file above the
 * result cap is refused instead of truncated.
 */
export function binaryResult({ bytes, contentType, extension }: BinaryFile) {
  const text = JSON.stringify(
    {
      contentType,
      extension,
      byteLengthDecoded: bytes.byteLength,
      dataBase64: bytes.toString("base64"),
    },
    null,
    2
  );
  const cap = maxResultChars();
  if (cap !== 0 && text.length > cap) {
    return errorResult(
      `File not returned: ${bytes.byteLength} bytes (${contentType}) need ${text.length} ` +
        `characters as base64, the result cap is ${cap}. Raise or disable it via ` +
        "GENESISWORLD_MAX_RESULT_CHARS on the server."
    );
  }
  return { content: [{ type: "text" as const, text }] };
}

/** The file's text if decoding it loses nothing, otherwise undefined. */
function losslessText({ bytes, contentType }: BinaryFile): string | undefined {
  if (bytes.includes(0)) return undefined;
  const charset = /^text\/.*;\s*charset="?([^";\s]+)/i.exec(contentType)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset, { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

/** A file that may be text (vCard, mail body): readable if possible, else base64. */
export function fileResult(file: BinaryFile) {
  const text = losslessText(file);
  return text === undefined ? binaryResult(file) : jsonResult(text);
}

export function errorResult(err: unknown) {
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: err instanceof Error ? err.message : String(err),
      },
    ],
  };
}
