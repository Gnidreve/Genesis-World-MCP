/**
 * Minimal in-memory TTL cache for MCP resources (ROADMAP P1.5).
 *
 * Metadata, type lists, and views change rarely; caching them server-side
 * means repeated resource reads don't re-hit the upstream API.
 *
 * Responses depend on the caller's genesisWorld permissions, so entries are
 * scoped to the current identity here rather than by each caller. In
 * fixed-identity mode there is only one scope.
 */

import { credentialsStorage, identityDigest } from "../credentials.js";

export const DEFAULT_TTL_MS = 15 * 60 * 1000;

interface Entry {
  value: string;
  expires: number;
}

const store = new Map<string, Entry>();

export async function cached(
  key: string,
  fn: () => Promise<string>,
  ttlMs: number = DEFAULT_TTL_MS,
  now: () => number = Date.now
): Promise<string> {
  const creds = credentialsStorage.getStore();
  const scopedKey = `${creds ? identityDigest(creds) : ""}|${key}`;
  const hit = store.get(scopedKey);
  if (hit && hit.expires > now()) return hit.value;
  const value = await fn();
  for (const [k, entry] of store) {
    if (entry.expires <= now()) store.delete(k);
  }
  store.set(scopedKey, { value, expires: now() + ttlMs });
  return value;
}

export function clearCache(): void {
  store.clear();
}
