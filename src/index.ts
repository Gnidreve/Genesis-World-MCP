#!/usr/bin/env node
/**
 * CAS genesisWorld REST Webservice — MCP server.
 *
 * Exposes the CAS genesisWorld REST API v7.0 as MCP tools, flows, and
 * resources. Tools are collected in src/registry.ts and registered filtered
 * by launch mode: with the `--read-only` launch option, only tools declared
 * `mode: "read"` are registered.
 *
 * Configuration is split by kind (see AGENTS.md "Launch Options vs.
 * Environments"):
 *
 * Environments (connection/config facts, env vars only):
 *   GENESISWORLD_BASE_URL    (required) e.g. http://demo.cas.de/genesisrest.svc
 *   GENESISWORLD_USERNAME    Basic Auth user (ignored in --client-credentials mode)
 *   GENESISWORLD_PASSWORD    Basic Auth password (ignored in --client-credentials mode)
 *   GENESISWORLD_PRODUCT_KEY (required, always — even in --client-credentials mode)
 *                             sent as X-CAS-PRODUCT-KEY on every request
 *   MCP_TRANSPORT / MCP_HOST / MCP_PORT  server bind config
 *
 * Launch options (behavior switches, CLI flags only, never env vars):
 *   --read-only               registers only mode:"read" tools
 *   --client-credentials      server holds no fixed genesisWorld *user*
 *                             identity; each HTTP client supplies its own
 *                             Basic Auth via an `Authorization: Basic ...`
 *                             header, or via X-GenesisWorld-Username/
 *                             Password (see src/credentials.ts). The
 *                             product key stays a server-side Environment
 *                             — never client-supplied. HTTP transport only.
 *
 * The base URL is NOT hardcoded — the demo URL above is only an example.
 *
 * See AGENTS.md for the scope/classification rules, ROADMAP.md for the
 * project plan, and swagger.json (repo root) for the full API surface.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ensureConfig, getBaseUrl } from "./lib.js";
import { isReadOnly, isClientCredentials, registerTools } from "./registry.js";
import { README_URI } from "./resources/readme.js";
import { registerMetadataResources } from "./resources/metadata.js";
import { createHttpApp, MCP_ENDPOINT } from "./http.js";

/**
 * package.json is the single source of truth for the server's registered
 * MCP name and version — read at runtime rather than duplicated as string
 * literals here, so a release (which only ever bumps package.json — see
 * "Publishing" in AGENTS.md) can't drift them out of sync. Resolved
 * relative to this file's own location (not cwd) so it works the same
 * from `dist/index.js` whether run from a source checkout, an
 * npm-installed package, or the Docker image — package.json always sits
 * one level up from dist/.
 */
const PACKAGE_JSON: { name: string; version: string } = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf-8")
);
const SERVER_NAME = PACKAGE_JSON.name;
const SERVER_VERSION = PACKAGE_JSON.version;

const INSTRUCTIONS =
  "CAS genesisWorld CRM access. Start by reading the static orientation " +
  `resource ${README_URI} (or the 'readme' tool) once — it explains the ` +
  "domain model (data-object types, GGUIDs, views, links, dossiers, tags) " +
  "and the cheapest navigation patterns. In read-only mode, mutating tools " +
  "are not registered.";

function buildServer(readOnly: boolean): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { instructions: INSTRUCTIONS }
  );
  registerTools(server, { readOnly });
  registerMetadataResources(server);
  return server;
}

async function main() {
  const clientCredentials = isClientCredentials();
  const transport = process.env.MCP_TRANSPORT ?? "stdio";

  if (clientCredentials && transport !== "http") {
    console.error(
      "[cas-genesisworld-mcp] FATAL: --client-credentials requires " +
        "MCP_TRANSPORT=http (per-request credentials only make sense over " +
        "per-request HTTP headers; stdio has no such channel)."
    );
    process.exit(1);
  }

  ensureConfig({ clientCredentials });

  const BASE_URL = getBaseUrl();
  const readOnly = isReadOnly();
  const mode = readOnly ? "read-only" : "read-write";
  const createServer = () => buildServer(readOnly);

  if (transport === "http") {
    const host = process.env.MCP_HOST ?? "0.0.0.0";
    const port = parseInt(process.env.MCP_PORT ?? "3000", 10);

    const app = createHttpApp({ createServer, clientCredentials, host });

    await new Promise<void>((resolve, reject) => {
      const srv = app.listen(port, host, () => resolve());
      srv.once("error", reject);
    });

    const modeSuffix = clientCredentials ? ", identity=per-request (--client-credentials)" : "";
    console.error(`[cas-genesisworld-mcp] running on http://${host}:${port}${MCP_ENDPOINT} (mode=${mode}, base_url=${BASE_URL}${modeSuffix})`);
  } else {
    const t = new StdioServerTransport();
    await createServer().connect(t);
    console.error(`[cas-genesisworld-mcp] running on stdio (mode=${mode}, base_url=${BASE_URL})`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
