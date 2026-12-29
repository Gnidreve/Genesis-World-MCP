# ROADMAP.md — cas-genesisworld-mcp

Machine-readable game plan for building the definitive CAS genesisWorld MCP
server. This file is the **single source of truth for project progress**.

## How to read / maintain this file

- **Item ID** — stable, never reused, never renumbered. Format `P<phase>.<n>`.
- **Status** — one of: `done` | `next` (the active work front) | `planned` |
  `blocked` | `dropped`. Exactly one phase should hold `next` items at a time.
- **Deps** — item IDs that must be `done` first.
- **Ops** — upstream operations from [`test/swagger-x17.json`](./test/swagger-x17.json)
  (`METHOD path`), the cross-reference for every implementation.
- Status updates happen **in the same commit** as the implementation
  (standing order, see [`AGENTS.md`](./AGENTS.md)).
- New scope = new items appended to the matching phase (or a new phase).
  Never rewrite history of `done` items.

## Design pillars (summary — normative version in AGENTS.md)

1. **Read-write by default, `--read-only` throttles.** Mutating tools are
   registered unless read-only mode is active. Classification is
   **semantic** (`mode: read | write` per tool), not by HTTP verb —
   e.g. `POST /type/{t}/records` is a bulk *read*.
2. **Native-type-first.** Native genesisWorld record types (Termine/appointment,
   Aufgaben/task, Adressen/address, Dokumente/document, …) get dedicated,
   ergonomic tools and flows. Everything non-native is a customer-created
   custom type and is served **only** through the generic data-object tools.
3. **Flows over raw calls.** Composite tools that bundle the multi-step
   patterns an agent would otherwise burn 3–5 tool calls on.
4. **Resources for slow-moving data.** Metadata, views, users, and the static
   server overview are MCP resources, not repeated tool calls.

---

## P0 — Foundation `done`

| ID   | Item                                                        | Status | Deps | Ops |
|------|-------------------------------------------------------------|--------|------|-----|
| P0.1 | 20 generic GET tools (search, objects, views, links, tags, users, metadata) | done | — | 20× `GET` (see AGENTS.md tool table) |
| P0.2 | Vitest suite: declarative per-tool tests + lib tests        | done   | —    | — |
| P0.3 | Transports: stdio + Streamable HTTP (+SSE), Docker image    | done   | —    | — |
| P0.4 | Config via env vars, Basic Auth, optional product key       | done   | —    | — |

## P1 — Server core: modes, registry, resources `done`

Goal: the structural upgrade every later phase builds on.

| ID   | Item | Status | Deps | Ops |
|------|------|--------|------|-----|
| P1.1 | **Tool registry**: each tool module exports `{ name, mode: "read"\|"write", kind: "atomic"\|"flow", ops: string[] }`; `index.ts` registers from the registry instead of 20 hand-written imports | done | — | — |
| P1.2 | **Launch modes**: CLI flag `--read-only` + env `GENESISWORLD_READ_ONLY=true` (either activates). In read-only mode, `mode: "write"` tools are not registered | done | P1.1 | — |
| P1.3 | **MCP tool annotations** on every tool: `readOnlyHint`, `destructiveHint`, `idempotentHint`, `title` | done | P1.1 | — |
| P1.4 | **`readme` tool + resource**: static server overview (what this server is, type system, native vs. custom types, how to navigate, flow index). Description states: *"Static — content never changes during a session. Read once, do not re-read."* Served as resource `genesisworld://readme` and mirrored as a `readme` tool for resource-less clients | done | — | — |
| P1.5 | **Metadata resources**: object types, field metadata, view lists as MCP resources (cached, TTL) so agents stop paying tool calls for schema discovery | done | P1.1 | `GET /v7.0/metadata`, `GET /v7.0/user/self/dataobjecttypepermission/list`, `GET /v7.0/type/{t}/view/list` |
| P1.6 | **Server `instructions`** field populated at init (compact navigation hints for clients that surface it) | done | P1.4 | — |

**Acceptance P1:** server starts in both modes; read-only registers exactly the
`mode: "read"` set; tests assert registry filtering; `readme` content served
byte-identical from resource and tool.

## P2 — Generic write layer `done`

Goal: full CRUD for *any* data-object type (native and custom alike) —
this is the substrate the native flows in P3/P4 compose over.

| ID   | Item | Status | Deps | Ops |
|------|------|--------|------|-----|
| P2.1 | `create_data_object` | done | P1.2 | `POST /v7.0/type/{dataObjectType}` |
| P2.2 | `update_data_object` | done | P1.2 | `PUT /v7.0/type/{dataObjectType}/{dataObjectGGUID}` |
| P2.3 | `delete_data_object` (→ recycle bin; `destructiveHint: true`) | done | P1.2 | `DELETE /v7.0/type/{dataObjectType}/{dataObjectGGUID}` |
| P2.4 | `create_link` / `delete_link` | done | P1.2 | `POST /v7.0/type/{t}/{gguid}/link`, `DELETE /v7.0/type/{t}/{gguid}/link/{t2}/{guid2}/{attribute}` |
| P2.5 | `set_object_tags` (write/delete user tag assignments) | done | P1.2 | `POST /v7.0/type/{t}/{gguid}/tags/user` |
| P2.6 | `append_notes` (affix to notes field) | done | P1.2 | `POST /v7.0/type/{t}/{gguid}/notes/{fieldName}` |
| P2.7 | `create_dossier_entry` / `delete_dossier_entry` | done | P1.2 | `POST /v7.0/type/{t}/{gguid}/dossier`, `DELETE /v7.0/type/{t}/{gguid}/dossier/{entryGGUID}` |
| P2.8 | `get_data_objects_bulk` (bulk read by GUID list — POST but `mode: "read"`) | done | P1.1 | `POST /v7.0/type/{dataObjectType}/records` |
| P2.9 | `restore_data_object` (recycle bin undelete) | done | P2.3 | `POST /v7.0/type/{dataObjectType}/rbin/undelete` |
| P2.10 | **ETag/If-Match** on `update_data_object`: live servers reject PUT without `If-Match` (undocumented in swagger.json). Optional `etag` arg + auto-fetch via `GET …?fields=ETAG` | done | P2.2 | `PUT /v7.0/type/{dataObjectType}/{dataObjectGGUID}` |

**Acceptance P2:** every write tool carries correct annotations, is absent in
read-only mode, and has declarative tests (path, verb, body mapping, error path).

## P3 — Native stage 1a: Aufgaben (task) `done`

| ID   | Item | Status | Deps | Ops |
|------|------|--------|------|-----|
| P3.1 | Flow `my_open_tasks`: resolve self → filtered task list (open, due window, sorted by due date), compact projection | done | P1.1 | `GET /v7.0/user/self`, `GET /v7.0/type/task/list` |
| P3.2 | Flow `task_overview`: task + links + tags in one call | done | P1.1 | `GET /v7.0/type/task/{gguid}`, `…/link/list`, `…/tags` |
| P3.3 | Flow `create_task` (typed args: subject, due, priority, responsible, optional link target → create + link) | done | P2.1, P2.4 | `POST /v7.0/type/task`, `POST …/link` |
| P3.4 | Flow `complete_task` / `update_task_status` (typed field mapping) | dropped | P2.2 | — (spec defines no task field vocabulary; hardcoding status field names would break per installation. Covered by `update_data_object` + `genesisworld://metadata/task`) |
| P3.5 | Tool `get_ticket_service_agreements` (task/ticket extension) | done | — | `GET /v7.0/type/task/ticket/serviceagreements` |

## P4 — Native stage 1b: Adressen (address) `done`

| ID   | Item | Status | Deps | Ops |
|------|------|--------|------|-----|
| P4.1 | Flow `find_contact`: smart search + phone-number search fallback → deduplicated compact hit list | done | P1.1 | `GET /v7.0/smartsearch`, `GET /v7.0/type/address/search/phonenumber` |
| P4.2 | Flow `contact_360`: address + collection dossier + tags + primary links in one call | done | P1.1 | `GET /v7.0/type/address/{gguid}`, `…/collectiondossier/full`, `…/tags` |
| P4.3 | Flow `create_address_safe`: duplicate check first; on hits return candidates instead of creating; else create | done | P2.1 | `POST /v7.0/type/address/duplicates`, `POST /v7.0/type/address` |
| P4.4 | Tools: `get_vcard`, `get_salutation`, `format_phone_number` | done | — | `GET …/vcard`, `POST /v7.0/type/address/salutation`, `POST …/formatphonenumber` |
| P4.5 | Contact person activate/deactivate | done | P1.2 | `POST …/contactperson/activate`, `…/deactivate` |

## P5 — Native stage 2: Termine (appointment) + Dokumente `done`

Deliberately after stage 1 (maintainer decision, 2026-07-22).

| ID   | Item | Status | Deps | Ops |
|------|------|--------|------|-----|
| P5.1 | Flow `check_conflicts_and_create_appointment`: conflict check → create → add participants | done | P2.1 | `GET /v7.0/type/appointment/conflicts`, `POST /v7.0/type/appointment`, `POST …/participant` |
| P5.2 | Participant tools (summary, full, add/remove; count & single-get skipped — no agent value) | done | P1.2 | 5× `…/appointment/{gguid}/participant…` |
| P5.3 | Recurrence support (create/update/delete recurrent events) | done | P2.1 | `POST/PUT/DELETE /v7.0/type/{t}/recurrence…` |
| P5.4 | Alarm tools (set/delete own alarm) | done | P1.2 | `PUT/DELETE /v7.0/type/{t}/{gguid}/alarm/self` |
| P5.5 | Document/email read tools: file fetch, versions, attachments | done | — | `GET /v7.0/type/document/{gguid}/file…`, `GET /v7.0/type/emailstore/{gguid}/attachment…` |

## P6 — Hardening & efficiency `blocked` (remaining items need maintainer input)

| ID   | Item | Status | Deps | Ops |
|------|------|--------|------|-----|
| P6.1 | Response projection: opt-in field allowlists on list/full tools to cut token bloat | done | P1.1 | — (server-side `fields` params existed; added a global result cap: GENESISWORLD_MAX_RESULT_CHARS, default 60000, truncates with an actionable hint) |
| P6.2 | Pagination guardrails: sane default page sizes, `has_more` surfacing | done | — | — (flows default to 25/page; atomic tools stay 1:1 pass-through by design — the result cap catches runaway payloads; `has_more` impossible without response schemas) |
| P6.3 | Object permissions read/write | done | P1.2 | `GET …/permission/full`, `POST …/permission`, `DELETE …/permission/{permissionGGUID}` |
| P6.4 | OAuth2 authorization-code support as alternative to Basic Auth | blocked | — | — (no OAuth2-capable installation exists yet; expected within ~6 months, revisit then; notes below) |
| P6.5 | Structured logging + request timing to stderr | done | — | — (method/path/status/duration per call; GENESISWORLD_QUIET=true disables) |
| P6.6 | npm + Docker Hub publish / release pipeline | done | — | — (package renamed `cas-genesis-world-mcp`, free on the registry; image `vaatu/cas-genesis-world-mcp`. Both publish on tag `v*` via `.github/workflows/publish.yml` / `docker-publish.yml`; maintainer added `NPM_TOKEN` and `DOCKERHUB_TOKEN` repo secrets, see README "Publishing") |

**Notes for P6.4 (OAuth2):**

- **Goal:** users act with their own genesisWorld identity; the MCP server
  keeps no user store of its own.
- **Clarify first, from the installation's OAuth setup:** authorization
  server, supported flows and PKCE, expected audience, scopes, client
  registration and redirect URIs.
- **Plain token passthrough is not an option:** the MCP spec
  ([2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization))
  explicitly forbids forwarding the client's token to the upstream API.
  Candidates are token exchange, or the server being an OAuth client of
  genesisWorld itself (it then has to hold tokens per session).
- **Constraints:** never log tokens or authorization codes; the upstream URL
  stays a server-side Environment; forward only the headers that are needed.

## P7 — Response shaping `done`

Lean, shape-agnostic by design — no per-type schema knowledge required.

| ID   | Item | Status | Deps | Ops |
|------|------|--------|------|-----|
| P7.1 | `compact` param (default **true**) on all flows: recursive prune of null/undefined/empty-string/empty-array/empty-object values (`false` and `0` are kept). genesisWorld payloads are dominated by null fields — this cuts flow results drastically | done | P3–P5 | — |

## P8 — Native stage 3: Verteiler, Leads, Opportunity-Positionen `done`

| ID   | Item | Status | Deps | Ops |
|------|------|--------|------|-----|
| P8.1 | Distribution lists: `list_distributions` (incl. `contains-address` filter), `list_distribution_addresses`, `add_distribution_addresses`, `remove_distribution_address` | done | P1.2 | `GET /v7.0/type/gwdistribution/list`, `GET/POST …/{distributionGuid}/address…`, `DELETE …/address/{addressGGUID}` |
| P8.2 | `convert_lead` (gwsllead → opportunity) | done | P1.2 | `POST /v7.0/type/gwsllead/{dataObjectGGUID}/convert` |
| P8.3 | `recalculate_opportunity_positions` (OpportunityContainer pass-through) | done | P1.2 | `PUT /v7.0/type/gwopportunitypos/recalculatevalues` |

## P9 — Dokument-Upload `planned`

Deliberately its own phase (maintainer decision, 2026-07-23): file uploads
are multipart/binary and need live verification of the upload contract
before implementation.

| ID   | Item | Status | Deps | Ops |
|------|------|--------|------|-----|
| P9.1 | Upload file for a document record (new version incl.) | planned | — | `POST /v7.0/type/document/{gguid}/file/version`, `PUT/POST …/file` |
| P9.2 | Temp file upload + standalone file create | planned | P9.1 | `POST /v7.0/type/document/file/temp`, `POST /v7.0/type/document/file` |
| P9.3 | File locking (lock/unlock) + version restore | planned | P9.1 | `PUT/DELETE …/file/lock`, `POST …/file/version/{documentVersion}/restore` |

## P10 — Launch Options vs. Environments cleanup `done`

Maintainer decision, 2026-07-23: config settings are exactly one of
"Environment" (deployment fact, env var) or "Launch option" (behavior
toggle, CLI flag) — never both. Corrects the duplication introduced by
P1.2, which gave read-only mode both an env var and a CLI flag.

| ID    | Item | Status | Deps | Ops |
|-------|------|--------|------|-----|
| P10.1 | `GENESISWORLD_PRODUCT_KEY` becomes mandatory (was optional) — `ensureConfig` now exits if unset, same as `BASE_URL` | done | — | — |
| P10.2 | `GENESISWORLD_READ_ONLY` env var removed (hard break, no deprecation window — minimal adoption at the time). `--read-only` launch option is now the only way to activate read-only mode | done | P1.2 | — |
| P10.3 | `MCP_TRANSPORT` / `MCP_HOST` / `MCP_PORT` reaffirmed as Environments, not converted to launch options (maintainer decision: they're network/bind facts, not behavior switches) | done | — | — |

## P11 — Reports `done`

Maintainer decision, 2026-07-24: `/type/report/...` was previously
unexamined. swagger.json documents no report-related keywords at all
(`Crystal`, `PDF` do not appear); the underlying engine is not confirmed
by the API — treat any "Crystal Reports" framing as informed speculation
about the CAS genesisWorld product, not a spec fact.

| ID    | Item | Status | Deps | Ops |
|-------|------|--------|------|-----|
| P11.1 | `list_report_templates` — list templates by (commonly data-object) type | done | — | `GET /v7.0/type/report/template/{templateType}` |
| P11.2 | `generate_report` — render a template for a set of records, returned as base64. `mode: "read"` despite POST (no CRM mutation). New `apiSendBinary` primitive in `lib.ts` for `application/octet-stream` responses — MCP results are text, so binary output is base64-wrapped in JSON (`contentType`, `byteLengthDecoded`, `dataBase64`), capped via the existing `capResult` like every other tool | done | — | `POST /v7.0/type/report/template/{templateGGUID}` |

**Known unknowns** (undocumented in swagger.json, unverified against a
live server): the `exportOptions` request field is a bare string with no
enum — valid values (e.g. a format name) are unknown; the response
`Content-Type` — and therefore the actual output format (PDF vs. DOCX vs.
something else) — is presumably determined by how the template itself is
configured in genesisWorld's report designer, not solely by
`exportOptions`. `generate_report`'s tool description says as much so an
agent doesn't present guessed values as fact.

## P12 — Client-credentials mode (multi-tenant identity) `done`

Maintainer request, 2026-08: a second, opt-in operating mode where the
server holds **no fixed genesisWorld *user* identity of its own** and
instead acts as a stateless bridge — each HTTP client authenticates
itself. Orthogonal to `--read-only` (both combine freely); see AGENTS.md
"Identity modes: fixed vs. per-request" for the full design.

**Amendment, 2026-09-02 (maintainer decision):** the product key was
originally optionally client-suppliable (falling back to the server's
Environment when omitted). Changed to server-only, always: the product
key identifies the *proxy's* product license, not the connecting user, so
it is never read from request headers, even when present. Clients now
supply only `X-GenesisWorld-Username`/`Password`;
`GENESISWORLD_PRODUCT_KEY` stays a mandatory Environment in **every**
mode, including this one.

| ID    | Item | Status | Deps | Ops |
|-------|------|--------|------|-----|
| P12.1 | `src/credentials.ts`: `RequestCredentials` (`{ username, password }`), `credentialsStorage` (Node `AsyncLocalStorage`), `credentialsFromHeaders()` extracting `X-GenesisWorld-Username`/`Password` from HTTP headers only — no product-key header exists | done | — | — |
| P12.2 | `lib.ts`: `authHeaders()` consults `credentialsStorage.getStore()` for username/password only, falling back to the env-config identity when no per-request store is active; `X-CAS-PRODUCT-KEY` is always the env `PRODUCT_KEY`, with no per-request override path at all. `ensureConfig({ clientCredentials })` skips only the `USERNAME`/`PASSWORD` mandatory checks (still requires `BASE_URL` and `PRODUCT_KEY`) | done | P12.1 | — |
| P12.3 | `--client-credentials` launch option (`isClientCredentials` in `registry.ts`, same CLI-flag-only rule as `--read-only`) | done | — | — |
| P12.4 | `index.ts`: fail fast if `--client-credentials` is combined with stdio transport; extract + validate credentials once per session on `initialize` (Streamable HTTP and legacy SSE), reject incomplete credentials with HTTP 401, store per-session in a `Map`, wrap every `handleRequest`/`handlePostMessage` call for that session in `credentialsStorage.run(...)`, clean up on session close | done | P12.2, P12.3 | — |
| P12.5 | Tests: `src/credentials.test.ts` (header extraction — product-key-shaped headers are ignored, `AsyncLocalStorage` isolation across concurrent contexts); extended `lib.test.ts` (`ensureConfig` relaxation still requires `PRODUCT_KEY`, `authHeaders` uses per-request username/password but always the env product key) and `registry.test.ts` (`isClientCredentials` flag resolution) | done | P12.1–P12.4 | — |

## P13 — Release automation: version bump releases itself `done`

Maintainer request, 2026-09-02: a sandboxed dev/agent git proxy can be
blocked from pushing tags (confirmed failure mode, HTTP 403) while
ordinary branch pushes to `main` still work — this made the previous
"bump version → tag → push tag" release checklist a manual hand-off every
time. Fix: let CI create the tag itself.

**Amendment, same day:** the first cut (`tag-on-version-bump.yml`) only
created and pushed the tag, expecting the existing tag-triggered
`publish.yml`/`docker-publish.yml` to pick it up — confirmed live on
v0.9.4 that they don't: a tag pushed by a workflow's own `GITHUB_TOKEN`
does not trigger other workflows (GitHub's anti-recursion guard).
Replaced with `release-on-version-bump.yml`, which publishes directly
(tag + npm + Docker Hub, one workflow, no inter-workflow trigger
dependency). `publish.yml`/`docker-publish.yml` stay as-is for a
human-created tag (a real user action, not subject to that restriction)
and both gained `workflow_dispatch` as a manual-recovery fallback.

| ID    | Item | Status | Deps | Ops |
|-------|------|--------|------|-----|
| P13.1 | `.github/workflows/release-on-version-bump.yml`: on push to `main` touching `package.json`, diff the version against `github.event.before`; if changed, create + push the matching `vX.Y.Z` tag, then run the test suite, `npm publish`, and build/push the Docker Hub image — all directly in this one workflow (`permissions: contents: write`). Idempotent: skips cleanly if the tag already exists or the version didn't change | done | — | — |
| P13.2 | `publish.yml` / `docker-publish.yml` gain `workflow_dispatch` as a manual-recovery trigger, documented as such | done | — | — |
| P13.3 | Release checklist in AGENTS.md updated: bump `package.json` + `src/index.ts` version strings → commit → push to `main`. No manual `git tag`/`git push <tag>` step anymore | done | P13.1 | — |
| P13.4 | Amendment, 2026-09-02: `src/index.ts` no longer hardcodes its own name/version string literals — `{ name, version }` passed to `McpServer` is read from `package.json` at runtime (resolved relative to the file's own location, works from a source checkout, npm install, or the Docker image alike). Removes the last manual sync point from the release checklist. Side effect: the registered MCP name changed from the legacy `cas-genesisworld-mcp` to `cas-genesis-world-mcp`, now matching package.json/npm/Docker Hub/`bin` everywhere else | done | P13.1 | — |
| P13.5 | Self-hosting via `docker compose`: `docker-compose.yml` (default fixed-identity mode, `--read-only` as a commented `command:` line) and `docker-compose.client-credentials.yml` (same shape, `--client-credentials` active — its own file rather than "uncomment a line", since that's the actual deployment shape self-hosters running this mode want) — both `env_file: .env` against the existing `.env.example`. README/AGENTS.md updated with both as first-class self-hosting paths alongside the existing `docker run` examples | done | — | — |

## P14 — Client-credentials: standard Authorization header `done`

Maintainer finding, 2026-09-02: live-tested `--client-credentials` mode
against Claude's own "Add custom connector" flow (the actual first
real-world client for this mode) and hit a hard block — Claude rejects
arbitrary custom header names unless Anthropic pre-approves them
("Benutzerdefinierte Header-Namen benötigen eine Genehmigung von
Anthropic"), which meant `X-GenesisWorld-Username`/`Password` (P12)
couldn't be configured through it at all.

| ID    | Item | Status | Deps | Ops |
|-------|------|--------|------|-----|
| P14.1 | `src/credentials.ts`: `credentialsFromHeaders()` now tries a standard `Authorization: Basic base64(user:pass)` header first (parses/validates, never throws on malformed input — case-insensitive scheme, splits the decoded value on the first `:` only so a password containing `:` survives intact), falling back to `X-GenesisWorld-Username`/`Password` only when `Authorization` is absent. `Authorization` isn't a custom header, so it isn't subject to Claude's restriction, and it's already exactly genesisWorld's own Basic Auth format | done | P12.1 | — |
| P14.2 | Confirmed the MCP SDK's own OAuth/bearer-auth code (`server/auth/*`) is never wired into this server (no `mcp.auth` router, no `bearerAuth` middleware in `index.ts`) — nothing else touches or contests the `Authorization` header | done | — | — |
| P14.3 | Tests: `src/credentials.test.ts` — extraction, case-insensitive scheme, precedence over the custom-header fallback, colon-containing passwords, and malformed input (non-Basic scheme, bad base64, missing colon, empty username/password) all return `undefined` rather than throwing | done | P14.1 | — |
| P14.4 | README/AGENTS.md updated: `Authorization: Basic` documented as the preferred path (with the Claude-connector rationale), custom headers kept as the documented fallback for clients without first-class Basic Auth support | done | P14.1 | — |

## P15 — Runtime & dependency refresh `done`

Maintainer request, 2026-12-29: Node 20 has been end-of-life since
2026-04-30, and `npm audit` reported 17 vulnerable packages (10 of them
runtime dependencies).

| ID    | Item | Status | Deps | Ops |
|-------|------|--------|------|-----|
| P15.1 | Node: Docker image and release workflows move 20 → 26 (Active LTS); `engines` raised `>=18` → `>=22` (**breaking** for npm users on 18/20); CI runs a 22/24/26 matrix | done | — | — |
| P15.2 | Dependencies: MCP SDK 1.32, zod 3 → 4, vitest 3 → 5; `npm audit` reports 0. `z.record()` calls gained the explicit key schema zod 4 requires. Generated tool schemas are equivalent except: `additionalProperties: false` is no longer emitted, integers carry safe-integer bounds, records carry `propertyNames` | done | — | — |
| P15.3 | Docker image: `npm ci` (lockfile-exact) instead of `npm install`, dev dependencies pruned from the final image | done | P15.1 | — |

## P16 — Multi-user isolation (`--client-credentials`) `done`

Findings, 2026-12-29, both reproduced against a fake upstream: (a) the
metadata resource cache is process-global, so one user is served another
user's cached types/permissions/views; (b) credentials are checked only on
`initialize`, so a session ID alone acts as a login for that user.

**Structural proposal:** move the Express wiring from `src/index.ts` into
`src/http.ts` (`createHttpApp(...)`). `index.ts` runs `main()` on import
and therefore cannot be tested; the session/identity logic needs
end-to-end tests over real HTTP.

| ID    | Item | Status | Deps | Ops |
|-------|------|--------|------|-----|
| P16.1 | Extract `src/http.ts`, `index.ts` keeps config/startup only | done | — | — |
| P16.2 | Resource cache keyed per identity (keyed digest of username + password, never plaintext); expired entries are evicted | done | — | — |
| P16.3 | Every request in `--client-credentials` mode must carry credentials: missing → 401; not matching the session → same 404 as an unknown session. Sessions store only a digest, no plaintext password | done | P16.1 | — |
| P16.4 | Unknown/expired session → HTTP 404 (MCP spec, lets clients re-initialize) instead of 400; idle sessions without open streams are closed after 8 h | done | P16.1 | — |

## P17 — GHCR publishing `done`

Maintainer request, 2026-12-29.

| ID    | Item | Status | Deps | Ops |
|-------|------|--------|------|-----|
| P17.1 | Version bump also publishes the Docker image to `ghcr.io/gnidreve/cas-genesis-world-mcp` (same build, `X.Y.Z` + `latest`), via `GITHUB_TOKEN`; `docker-publish.yml` does the same for manual recovery | done | P13.1 | — |

## P18 — Contract tests against the OpenAPI spec `done`

Maintainer request, 2026-12-29.

| ID    | Item | Status | Deps | Ops |
|-------|------|--------|------|-----|
| P18.1 | `swagger.json` → `test/swagger-x17.json`: spec files are named after their `info.version`; further genesisWorld versions can sit next to it | done | — | — |
| P18.2 | `test/contract.test.ts`: runs every registered tool, flow and metadata resource through the real HTTP layer and validates each request (path, method, query params, content type, body, declared `ops`) against every spec in `test/`. Own CI job, also part of `npm test` and therefore of the release | done | P18.1 | — |
| P18.3 | Tool bugs it found: `list_links` now offers the three valid `linkDirection` values (live servers reject anything else with HTTP 400); `get_salutation` takes `letter` as a string instead of a boolean and documents that `fields` must include `GWGENDER` (live finding) | done | P18.2 | `GET …/link/list`, `POST /v7.0/type/address/salutation` |

## P19 — Write flows report partial success `done`

Finding, 2026-12-29 (architecture review, reproduced): when a step after
the create fails, `create_appointment_safe` and `create_task` return only
that error. The agent never learns the record exists and may create it
again.

| ID    | Item | Status | Deps | Ops |
|-------|------|--------|------|-----|
| P19.1 | `followUps()` in `src/flows/util.ts`: runs the steps after a write, never throws, reports what succeeded and what failed. Used by both flows; remaining steps still run after a failure | done | — | — |
| P19.2 | `create_task` rejects a half-specified link target before writing instead of silently creating an unlinked task | done | — | — |

## P20 — One request cycle for text and binary `done`

Finding, 2026-12-29 (confirmed live with a PDF): `get_document_file` and
its siblings decode binary bodies as text, which destroys the file, and
base64 results are cut mid-string by the result cap.

**Structural proposal:** `lib.ts` gets one private request function;
`apiGet`, `apiSend` and `apiBinary` (replaces `apiSendBinary`, any method)
only shape its response.

| ID    | Item | Status | Deps | Ops |
|-------|------|--------|------|-----|
| P20.1 | Single request cycle in `lib.ts` (auth, logging, errors) | done | — | — |
| P20.2 | File tools (`get_document_file`, `get_email_file`, `get_email_attachment`, `get_vcard`) are byte-safe: text is returned as text, anything else as base64 JSON like `generate_report` | done | P20.1 | 4× `GET`, see AGENTS.md |
| P20.3 | A file above the result cap is refused with its size and type instead of being returned as unusable, cut base64 | done | P20.1 | — |
| P20.4 | Request log shows query parameter names only; values can contain personal data (names, phone numbers) | done | P20.1 | — |

## P21 — Release tag only after publishing `done`

Finding, 2026-12-29: the v0.10.0 run created the tag first, then `npm
publish` failed on an expired token. The re-run saw the tag, skipped
everything and went green with nothing published.

| ID    | Item | Status | Deps | Ops |
|-------|------|--------|------|-----|
| P21.1 | `release-on-version-bump.yml`: check npm token and registry logins first, create the tag last, make every step repeatable so a re-run completes a failed release. Replaces the version diff from P13.1: an existing tag alone decides | done | P13.1 | — |
| P21.2 | Remove `publish.yml` and `docker-publish.yml`: they duplicated the upload steps and never ran in a normal release. `release-on-version-bump.yml` gains `workflow_dispatch` instead (supersedes P13.2) | done | P21.1 | — |
| P21.3 | Regression test for the step order: `test/release-workflow.test.ts` | done | P21.1 | — |

---

## Coverage ledger

Upstream API: **209 operations** (133 GET / 46 POST / 17 DELETE / 13 PUT).

| Milestone | Tools/Flows | Upstream ops covered |
|-----------|-------------|----------------------|
| after P0 (today) | 20 atomic read | 20 |
| after P2  | ~30 | ~31 |
| after P4  | ~40 (incl. 7 flows) | ~45 |
| after P5  | ~55 | ~65 |

Full 209-op coverage is a **non-goal**: many operations are portal/registration,
report-template, or admin plumbing with no agent value. Items get added here
when a concrete use case exists — not to grow the number.
