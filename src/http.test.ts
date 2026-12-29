/**
 * End-to-end tests for session and identity handling (P16): real HTTP
 * against createHttpApp, with a fake genesisWorld that answers every call
 * with the username it was called as.
 */

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

const listen = (s: Server) =>
  new Promise<string>((resolve) =>
    s.listen(0, "127.0.0.1", () =>
      resolve(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)
    )
  );
const close = (s: Server) =>
  new Promise<void>((resolve) => {
    s.close(() => resolve());
    s.closeAllConnections();
  });

const basic = (user: string, pass = "pw") => ({
  Authorization: `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`,
});

const INIT = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  },
};
const READ_TYPES = {
  jsonrpc: "2.0",
  id: 2,
  method: "resources/read",
  params: { uri: "genesisworld://types" },
};
const CALL_SELF = {
  jsonrpc: "2.0",
  id: 3,
  method: "tools/call",
  params: { name: "get_user_self", arguments: {} },
};

let upstream: Server;
let http: typeof import("./http.js");
let buildServer: () => McpServer;
let clearCache: () => void;
let web: Server | undefined;
let base: string;

beforeAll(async () => {
  upstream = createServer((req, res) => {
    const token = (req.headers.authorization ?? "").replace("Basic ", "");
    const user = Buffer.from(token, "base64").toString().split(":")[0];
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ seenAs: user }));
  });
  // lib.ts reads its config on import, hence the dynamic imports below.
  vi.stubEnv("GENESISWORLD_BASE_URL", await listen(upstream));
  vi.stubEnv("GENESISWORLD_PRODUCT_KEY", "key");
  vi.stubEnv("GENESISWORLD_USERNAME", "fixed");
  vi.stubEnv("GENESISWORLD_PASSWORD", "pw");
  vi.stubEnv("GENESISWORLD_QUIET", "true");
  vi.resetModules();
  http = await import("./http.js");
  const { registerTools } = await import("./registry.js");
  const { registerMetadataResources } = await import("./resources/metadata.js");
  ({ clearCache } = await import("./resources/cache.js"));
  buildServer = () => {
    const s = new McpServer({ name: "test", version: "1" });
    registerTools(s, { readOnly: true });
    registerMetadataResources(s);
    return s;
  };
});

afterAll(async () => {
  await close(upstream);
  vi.unstubAllEnvs();
});

beforeEach(() => clearCache());
afterEach(async () => {
  if (web) await close(web);
  web = undefined;
});

async function start(clientCredentials: boolean, sessionIdleMs?: number) {
  web = createServer(
    http.createHttpApp({
      createServer: buildServer,
      clientCredentials,
      host: "127.0.0.1",
      sessionIdleMs,
    })
  );
  base = await listen(web);
}

const post = (body: unknown, headers: Record<string, string> = {}, path = "/mcp") =>
  fetch(base + path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify(body),
  });

async function init(headers: Record<string, string> = {}) {
  const res = await post(INIT, headers);
  expect(res.status).toBe(200);
  await res.text();
  return { "mcp-session-id": res.headers.get("mcp-session-id")! };
}

async function seenAs(body: unknown, headers: Record<string, string>) {
  const res = await post(body, headers);
  expect(res.status).toBe(200);
  return /seenAs\W+(\w+)/.exec(await res.text())?.[1];
}

describe("--client-credentials", () => {
  beforeEach(() => start(true));

  it("rejects initialize without credentials", async () => {
    expect((await post(INIT)).status).toBe(401);
  });

  it("does not serve one user's cached resources to another", async () => {
    const alice = { ...(await init(basic("alice"))), ...basic("alice") };
    const bob = { ...(await init(basic("bob"))), ...basic("bob") };
    expect(await seenAs(READ_TYPES, alice)).toBe("alice");
    expect(await seenAs(READ_TYPES, bob)).toBe("bob");
    expect(await seenAs(READ_TYPES, alice)).toBe("alice");
  });

  it("does not accept a session ID as a login", async () => {
    const session = await init(basic("alice"));
    expect((await post(CALL_SELF, session)).status).toBe(401);
    expect(await seenAs(CALL_SELF, { ...session, ...basic("alice") })).toBe("alice");
  });

  it("answers for someone else's session exactly like for an unknown one", async () => {
    const session = await init(basic("alice"));
    const unknown = await post(CALL_SELF, { "mcp-session-id": "nope", ...basic("bob") });
    expect(unknown.status).toBe(404);
    const expected = await unknown.text();
    for (const intruder of [basic("bob"), basic("alice", "wrong")]) {
      const res = await post(CALL_SELF, { ...session, ...intruder });
      expect(res.status).toBe(404);
      expect(await res.text()).toBe(expected);
    }
  });

  it("does not let others terminate or listen to a session", async () => {
    const session = await init(basic("alice"));
    for (const method of ["DELETE", "GET"]) {
      const headers = { accept: "text/event-stream", ...session };
      expect((await fetch(`${base}/mcp`, { method, headers })).status).toBe(401);
      const asBob = await fetch(`${base}/mcp`, { method, headers: { ...headers, ...basic("bob") } });
      expect(asBob.status).toBe(404);
    }
    expect(await seenAs(CALL_SELF, { ...session, ...basic("alice") })).toBe("alice");
  });

  it("accepts either header style for the same identity", async () => {
    const session = await init(basic("alice"));
    const custom = { "x-genesisworld-username": "alice", "x-genesisworld-password": "pw" };
    expect(await seenAs(CALL_SELF, { ...session, ...custom })).toBe("alice");
  });

  it("protects legacy SSE sessions the same way", async () => {
    expect((await fetch(`${base}/sse`)).status).toBe(401);
    const stream = await fetch(`${base}/sse`, { headers: basic("alice") });
    const reader = stream.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    const path = /data: (\S+)/.exec(first)![1];
    expect((await post(INIT, {}, path)).status).toBe(401);
    expect((await post(INIT, basic("bob"), path)).status).toBe(404);
    expect((await post(INIT, basic("alice"), path)).status).toBe(202);
    await reader.cancel();
  });
});

describe("fixed identity", () => {
  it("needs no client credentials", async () => {
    await start(false);
    expect(await seenAs(CALL_SELF, await init())).toBe("fixed");
  });

  it("answers 404 for unknown sessions and 400 without any session", async () => {
    await start(false);
    expect((await post(CALL_SELF, { "mcp-session-id": "nope" })).status).toBe(404);
    expect((await post(CALL_SELF)).status).toBe(400);
  });

  it("closes idle sessions but keeps those with an open stream", async () => {
    await start(false, 100);
    const idle = await init();
    const streaming = await init();
    const stream = await fetch(`${base}/mcp`, {
      headers: { accept: "text/event-stream", ...streaming },
    });
    expect(stream.status).toBe(200);
    await new Promise((r) => setTimeout(r, 400));
    expect((await post(CALL_SELF, idle)).status).toBe(404);
    expect(await seenAs(CALL_SELF, streaming)).toBe("fixed");
    await stream.body!.cancel();
  });
});
