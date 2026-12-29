/**
 * Per-request credentials for `--client-credentials` mode (ROADMAP P12).
 *
 * Normal mode: one fixed genesisWorld identity for the whole process, read
 * once from Environments (GENESISWORLD_USERNAME/PASSWORD/PRODUCT_KEY).
 *
 * Client-credentials mode: the server holds no fixed *user* identity — each
 * HTTP client supplies its own Basic Auth credentials via request headers,
 * and the server is a stateless bridge that forwards them to genesisWorld.
 * The product key stays a server-side Environment (GENESISWORLD_PRODUCT_KEY)
 * even in this mode — it identifies the proxy's product license, not the
 * connecting user, and clients cannot set or override it. HTTP-only — see
 * index.ts.
 *
 * Two ways for a client to supply credentials, tried in this order:
 *
 * 1. Standard `Authorization: Basic base64(user:pass)` — the preferred
 *    path (maintainer decision, 2026-09-02). Claude's own "Add custom
 *    connector" flow rejects arbitrary custom header names unless
 *    Anthropic pre-approves them ("Benutzerdefinierte Header-Namen
 *    benötigen eine Genehmigung von Anthropic"), which blocked option 2
 *    below for anyone connecting through it. `Authorization` is a
 *    standard, not custom, header, so it isn't subject to that
 *    restriction — and it happens to already be exactly the format
 *    genesisWorld's own Basic Auth expects.
 * 2. `X-GenesisWorld-Username` / `X-GenesisWorld-Password` — kept for MCP
 *    clients that support arbitrary custom headers but have no first-class
 *    "Basic Auth" concept in their connector UI.
 *
 * Threading per-request credentials down into `lib.ts`'s `authHeaders()`
 * (called deep inside every tool handler, none of which know about HTTP
 * request context) uses Node's AsyncLocalStorage rather than a context
 * parameter — that would mean touching every tool file for a concern that
 * belongs entirely to the HTTP transport layer.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac, randomBytes } from "node:crypto";

export interface RequestCredentials {
  username: string;
  password: string;
}

export const credentialsStorage = new AsyncLocalStorage<RequestCredentials>();

/** Random per process, so digests are useless outside of it. */
const DIGEST_KEY = randomBytes(32);

/**
 * Opaque key for one identity: ties sessions and cache entries to their
 * owner without keeping the password around. Covers the password too, so
 * knowing only a username never matches someone else's entries.
 */
export function identityDigest({ username, password }: RequestCredentials): string {
  return createHmac("sha256", DIGEST_KEY)
    .update(JSON.stringify([username, password]))
    .digest("hex");
}

const USERNAME_HEADER = "x-genesisworld-username";
const PASSWORD_HEADER = "x-genesisworld-password";
const AUTHORIZATION_HEADER = "authorization";

export const CREDENTIAL_HEADERS = {
  username: USERNAME_HEADER,
  password: PASSWORD_HEADER,
  authorization: AUTHORIZATION_HEADER,
} as const;

function firstHeaderValue(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/** Parse `Authorization: Basic base64(user:pass)`. Malformed/absent/non-Basic → undefined, never throws. */
function credentialsFromAuthorizationHeader(
  headers: Record<string, string | string[] | undefined>
): RequestCredentials | undefined {
  const raw = firstHeaderValue(headers[AUTHORIZATION_HEADER]);
  if (!raw) return undefined;
  const match = /^Basic\s+(.+)$/i.exec(raw.trim());
  if (!match) return undefined;

  let decoded: string;
  try {
    decoded = Buffer.from(match[1], "base64").toString("utf-8");
  } catch {
    return undefined;
  }

  const sep = decoded.indexOf(":");
  if (sep < 0) return undefined;
  const username = decoded.slice(0, sep);
  const password = decoded.slice(sep + 1);
  if (!username || !password) return undefined;
  return { username, password };
}

/**
 * Extract client-supplied credentials from HTTP request headers, trying
 * the standard `Authorization: Basic ...` header first, then falling back
 * to the `X-GenesisWorld-Username`/`Password` pair — see the module
 * docstring for why both exist. Returns undefined (not a partial object)
 * unless a complete username+password pair was found by either path —
 * client-credentials mode has no partial-identity concept, and callers
 * should treat undefined as "reject the request", not "fall back to
 * something".
 */
export function credentialsFromHeaders(
  headers: Record<string, string | string[] | undefined>
): RequestCredentials | undefined {
  const fromAuthorization = credentialsFromAuthorizationHeader(headers);
  if (fromAuthorization) return fromAuthorization;

  const username = firstHeaderValue(headers[USERNAME_HEADER]);
  const password = firstHeaderValue(headers[PASSWORD_HEADER]);
  if (!username || !password) return undefined;
  return { username, password };
}
