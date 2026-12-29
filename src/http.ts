/**
 * HTTP transport: Streamable HTTP (`/mcp`) and legacy SSE (`/sse` +
 * `/messages`), including session and identity handling.
 *
 * Kept apart from index.ts so it can be tested over real HTTP (index.ts
 * runs main() on import).
 *
 * In `--client-credentials` mode a session belongs to the identity that
 * created it, and every request has to prove that identity again. The
 * session ID only selects the session; it is never a login by itself.
 */

import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import {
  credentialsFromHeaders,
  credentialsStorage,
  identityDigest,
  type RequestCredentials,
} from "./credentials.js";

export const MCP_ENDPOINT = "/mcp";

/**
 * Sessions without an open request or stream are closed after this time.
 * Clients that vanish without a DELETE would otherwise leak forever. Long
 * on purpose: not every client re-initializes on its own after a 404.
 */
export const SESSION_IDLE_MS = 8 * 60 * 60 * 1000;

export interface HttpAppOptions {
  createServer: () => McpServer;
  clientCredentials: boolean;
  host: string;
  sessionIdleMs?: number;
}

type Transport = StreamableHTTPServerTransport | SSEServerTransport;

interface Session {
  transport: Transport;
  /** Digest of the owning identity; undefined in fixed-identity mode. */
  owner: string | undefined;
  openRequests: number;
  lastSeen: number;
}

const rpcError = (message: string) => ({
  jsonrpc: "2.0",
  error: { code: -32000, message },
  id: null,
});

const MISSING_CREDENTIALS =
  "Missing credentials: this server runs in --client-credentials mode and " +
  "requires, on every request, either an Authorization: Basic header or " +
  "the X-GenesisWorld-Username and X-GenesisWorld-Password headers.";

export function createHttpApp({
  createServer,
  clientCredentials,
  host,
  sessionIdleMs = SESSION_IDLE_MS,
}: HttpAppOptions) {
  const app = createMcpExpressApp({ host });
  const sessions = new Map<string, Session>();

  const sweep = setInterval(() => {
    const cutoff = Date.now() - sessionIdleMs;
    for (const s of sessions.values()) {
      if (s.openRequests === 0 && s.lastSeen <= cutoff) {
        s.transport.close().catch(() => {});
      }
    }
  }, Math.min(sessionIdleMs, 60_000));
  sweep.unref();

  /** Mark a session as in use until the response (or stream) has ended. */
  const track = (session: Session, res: any) => {
    session.openRequests++;
    res.once("close", () => {
      session.openRequests--;
      session.lastSeen = Date.now();
    });
  };

  const newSession = (
    transport: Transport,
    creds: RequestCredentials | undefined
  ): Session => ({
    transport,
    owner: creds && identityDigest(creds),
    openRequests: 0,
    lastSeen: Date.now(),
  });

  /**
   * Look up a session for this caller. A session owned by someone else is
   * reported exactly like a non-existent one, so IDs can't be probed.
   */
  const findSession = (
    id: unknown,
    creds: RequestCredentials | undefined
  ): Session | undefined => {
    const session = typeof id === "string" ? sessions.get(id) : undefined;
    if (!session) return undefined;
    if (clientCredentials && (!creds || session.owner !== identityDigest(creds))) {
      return undefined;
    }
    return session;
  };

  const connect = async (transport: Transport) => {
    const server = createServer();
    let closing = false;
    transport.onclose = () => {
      if (closing) return;
      closing = true;
      if (transport.sessionId) sessions.delete(transport.sessionId);
      server.close().catch(() => {});
    };
    await server.connect(transport as Parameters<McpServer["connect"]>[0]);
  };

  const runAs = (creds: RequestCredentials | undefined, fn: () => Promise<void>) =>
    creds ? credentialsStorage.run(creds, fn) : fn();

  /**
   * Wrap a route: resolve the caller's identity first (401 without one in
   * --client-credentials mode), and turn unexpected errors into a 500.
   */
  const route =
    (handler: (req: any, res: any, creds: RequestCredentials | undefined) => Promise<void>) =>
    async (req: any, res: any) => {
      try {
        let creds: RequestCredentials | undefined;
        if (clientCredentials) {
          creds = credentialsFromHeaders(req.headers);
          if (!creds) {
            res.status(401).json(rpcError(MISSING_CREDENTIALS));
            return;
          }
        }
        await handler(req, res, creds);
      } catch (err) {
        console.error("[cas-genesisworld-mcp] request failed:", err);
        if (!res.headersSent) res.status(500).end();
      }
    };

  app.all(
    MCP_ENDPOINT,
    route(async (req, res, creds) => {
      const sessionId = req.headers["mcp-session-id"];
      let transport: StreamableHTTPServerTransport;

      if (sessionId !== undefined) {
        const session = findSession(sessionId, creds);
        if (!(session?.transport instanceof StreamableHTTPServerTransport)) {
          // 404 (not 400) tells clients to start a new session (MCP spec).
          res.status(404).json(rpcError("Session not found"));
          return;
        }
        transport = session.transport;
        track(session, res);
      } else if (req.method === "POST" && isInitializeRequest(req.body)) {
        transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (id) => {
            const session = newSession(transport, creds);
            sessions.set(id, session);
            track(session, res);
          },
        });
        await connect(transport);
      } else {
        res.status(400).json(rpcError("No session"));
        return;
      }
      await runAs(creds, () => transport.handleRequest(req, res, req.body));
    })
  );

  app.get(
    "/sse",
    route(async (_req, res, creds) => {
      const transport = new SSEServerTransport("/messages", res);
      const session = newSession(transport, creds);
      sessions.set(transport.sessionId, session);
      track(session, res);
      await connect(transport);
    })
  );

  app.post(
    "/messages",
    route(async (req, res, creds) => {
      const transport = findSession(req.query?.sessionId, creds)?.transport;
      if (!(transport instanceof SSEServerTransport)) {
        res.status(404).json(rpcError("Session not found"));
        return;
      }
      await runAs(creds, () => transport.handlePostMessage(req, res, req.body));
    })
  );

  return app;
}
