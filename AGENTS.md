# AGENTS.md — CAS genesisWorld MCP

Guidance for any AI agent or developer working in this repository.

## What this is

An [MCP](https://modelcontextprotocol.io) server for the **CAS genesisWorld
REST Webservice v7.0** — aiming to be *the* genesisWorld MCP, not a thin
wrapper. The full upstream API surface is committed as
[`test/swagger-x17.json`](./test/swagger-x17.json) ("swagger.json" below,
x17 = genesisWorld version) and is the **single source of truth /
cross-reference** for every tool.

The project plan lives in [`ROADMAP.md`](./ROADMAP.md) (machine-readable,
stable item IDs). Current state: **P0–P8, P10–P21 done** (P6.4 OAuth2
blocked — no OAuth2-capable installation for ~6 months; P9 document
upload is the next planned phase). 69 tools: 43 read / 26 write, 7 of
them flows;
flow results are compacted by default (P7); result cap + request logging
in place; npm (`cas-genesis-world-mcp`) and Docker Hub
(`vaatu/cas-genesis-world-mcp`, same image on
`ghcr.io/gnidreve/cas-genesis-world-mcp`) publish pipelines are live, fully
automatic on a `package.json` version bump (`NPM_TOKEN` /
`DOCKERHUB_TOKEN` repo secrets already set). New work = new ROADMAP
items first.

**Release checklist:** see "Publishing" below — the short version is
bump `version` in `package.json` → commit → push to `main`. The server's
own registered name and version (`src/index.ts`) are both read from
`package.json` at runtime rather than duplicated, so there's nothing else
to keep in sync.

## Standing orders — READ FIRST

1. **Docs stay in sync, always.** Any commit that adds/changes/removes a
   tool, flow, resource, flag, or config variable **must** update
   `README.md`, the tool tables in this file, and the matching
   `ROADMAP.md` item status **in the same commit**. The maintainer will not
   remind you; this rule is the reminder.
2. **ROADMAP.md is the progress ledger.** Work items are picked from it,
   and their status is flipped when done. New scope is appended as new
   items first, then implemented.
3. **Structural proposals are manifested here before implementation.**
   If you want to change architecture/conventions, write the proposal into
   this file (or ROADMAP.md) in its own commit so the maintainer can see it
   — do not just restructure code silently.
4. **Never document unimplemented features as existing.** README.md
   describes what `main` actually does; the future lives in ROADMAP.md.

## Launch Options vs. Environments (maintainer decision, 2026-07-23)

Two disjoint configuration categories. **A setting is one or the other,
never both** — this is a hard rule, not a style preference:

- **Environments** (env vars, `GENESISWORLD_*` / `MCP_*`) describe *facts
  about the deployment*: where the API lives, who connects, how the
  server binds, operational tuning (result cap, logging verbosity). They
  never change which tools are registered or how a tool behaves.
- **Launch options** (CLI flags, parsed from `process.argv`) toggle
  *behavior* at process start. They are read **only** from argv — never
  mirrored as an environment variable, even for Docker convenience. Pass
  them after the image name / entrypoint (`docker run … image --read-only`;
  the Dockerfile's `ENTRYPOINT ["node", "dist/index.js"]` forwards `CMD`
  args straight through).

Currently: **two** launch options (`--read-only`, `--client-credentials`),
rest are Environments. When adding a new mode-like toggle, classify it
against this rule before implementing — don't default to an env var out
of habit.

## Operating modes (implemented — `isReadOnly` in `src/registry.ts`)

- **Default: read-write.** All registered tools are available, including
  mutating ones.
- **`--read-only`** launch option (CLI flag only, see above) activates
  read-only mode: tools declared `mode: "write"` are **not registered at
  all** (invisible to the client, not merely rejected).
- Classification is **semantic, not by HTTP verb**:
  - `mode: "read"` — no server-side state change. This includes some POST
    endpoints, e.g. `POST /v7.0/type/{t}/records` (bulk load by GUIDs),
    `POST /v7.0/type/address/duplicates` (duplicate *check*),
    `POST /v7.0/type/address/salutation` (formatting).
  - `mode: "write"` — anything that creates, updates, deletes, links,
    tags, or otherwise mutates CRM data.
- Every tool carries MCP annotations: `readOnlyHint`, `destructiveHint`
  (true for deletes), `idempotentHint`, `title`. `registry.test.ts`
  enforces that `readOnlyHint` matches the declared `mode`.

## Identity modes: fixed vs. per-request (`--client-credentials`, P12)

Two mutually exclusive ways the server can hold a genesisWorld identity —
orthogonal to read-only/read-write above (both combine freely):

- **Default: fixed identity.** One genesisWorld user/product-key pair, read
  once from Environments (`GENESISWORLD_USERNAME`/`PASSWORD`/`PRODUCT_KEY`)
  at process start, used for every request regardless of which MCP client
  is connected. This is the only mode stdio transport supports.
- **`--client-credentials`** launch option: the server holds **no fixed
  *user* identity of its own**. It becomes a stateless multi-tenant bridge —
  each HTTP client supplies its own genesisWorld Basic Auth credentials on
  **every request** (P16), not just on `initialize`, via request headers
  (Streamable HTTP `/mcp`, or legacy SSE `/sse` + `/messages`). Two ways to supply
  them, tried in this order by `credentialsFromHeaders()`:
  1. **`Authorization: Basic base64(user:pass)`** — the standard HTTP
     header, preferred (maintainer decision, 2026-09-02). Added because
     Claude's own "Add custom connector" flow rejects arbitrary custom
     header names unless Anthropic pre-approves them ("Benutzerdefinierte
     Header-Namen benötigen eine Genehmigung von Anthropic"), which
     blocked option 2 below for anyone connecting through it —
     `Authorization` isn't a custom header, so it isn't subject to that
     restriction, and it's already exactly the format genesisWorld's own
     Basic Auth expects.
  2. **`X-GenesisWorld-Username` / `X-GenesisWorld-Password`** (both
     required) — kept for MCP clients that support arbitrary custom
     headers but have no first-class "Basic Auth" concept in their
     connector UI. If `Authorization: Basic` is present, it wins outright
     — these two are not consulted at all in that case.
  - There is **no** `X-GenesisWorld-Product-Key` header, nor a
    product-key equivalent in the `Authorization` path (maintainer
    decision, 2026-09-02) — the product key identifies the proxy's
    product license, not the connecting user, and is deliberately
    **never** client-suppliable. It stays exactly what it always was: the
    `GENESISWORLD_PRODUCT_KEY` Environment, mandatory in every mode
    including this one.
  - Missing/incomplete credentials via *either* path, on any request →
    **HTTP 401**.
  - **A session ID is never a login.** A session belongs to the identity
    that opened it; anyone else gets the same **404** as for an unknown
    session. Anything cached per process must be scoped per identity too —
    `cached()` in `src/resources/cache.ts` does this itself.
  - **HTTP transport only.** `main()` in `src/index.ts` exits fatally if
    `--client-credentials` is combined with `MCP_TRANSPORT=stdio` (or the
    default stdio transport) — stdio has no per-request channel to carry
    credentials on.
  - Implementation: `src/credentials.ts` exports a Node
    `AsyncLocalStorage<RequestCredentials>` (`credentialsStorage`, just
    `{ username, password }`). `http.ts` extracts credentials from each
    request, checks them against the session's owner (sessions keep only
    `identityDigest()`, never the password) and wraps the
    `transport.handleRequest(...)` / `handlePostMessage(...)` call in
    `credentialsStorage.run(creds, ...)`. `lib.ts`'s
    `authHeaders()` reads `credentialsStorage.getStore()` for
    username/password only and only falls back to the module-level env
    consts when no per-request store is active; `X-CAS-PRODUCT-KEY` is
    **always** the module-level `PRODUCT_KEY` const, with no per-request
    branch at all. This is the *only* thing that changed in `lib.ts`; none
    of the 69 tool files know this mode exists.
  - `ensureConfig({ clientCredentials: true })` skips only the
    `USERNAME`/`PASSWORD` mandatory-Environment checks (those would be
    per-request, not process-wide). `GENESISWORLD_BASE_URL` and
    `GENESISWORLD_PRODUCT_KEY` are still required, unconditionally, in
    every mode.
  - Security note: this mode makes the MCP endpoint itself the trust
    boundary for *user* identity — anyone who can reach `/mcp` can
    authenticate as whatever genesisWorld user they supply credentials
    for (the product key can't be forged this way — it never leaves the
    server). Put it behind TLS and a network boundary you control; the
    server does not add its own
    authentication layer on top.

## Design pillars

1. **Native-type-first.** genesisWorld ships native record types
   (appointment/Termine, task/Aufgaben, address/Adressen, document,
   emailstore, event, gwopportunity, …) — these get dedicated typed tools
   and flows with ergonomic parameters. **Anything not native is a
   customer-created custom type** and is served exclusively through the
   generic data-object tools (`get_data_object`, `list_data_objects`,
   generic CRUD in P2). Never add per-type tools for custom types.
   Stage 1 native focus (maintainer decision, 2026-07-22): **task** and
   **address**; appointment and document/emailstore follow in P5.
2. **Flows over raw calls.** A flow (`kind: "flow"`) is one MCP tool that
   performs a bundled multi-step pattern server-side (e.g. duplicate-check →
   create; resolve self → filtered task list) and returns one compact
   result. Flows live in `src/flows/`, compose the same `lib.ts` HTTP layer,
   and never hide destructive steps: a flow that writes is `mode: "write"`.
3. **Resources for slow-moving data.** Implemented in
   `src/resources/metadata.ts` (15-min in-memory TTL cache, `cache.ts`):
   `genesisworld://types` (accessible types + permissions),
   `genesisworld://metadata/{objectType}` (field schema, template),
   `genesisworld://views/{objectType}` (saved views, template). Registered
   in every launch mode — they are reads.
4. **The `readme` tool/resource** (implemented, `src/resources/readme.ts`)
   returns a static orientation document (domain model, native vs. custom,
   navigation patterns, efficiency rules). Its description explicitly says
   content never changes during a session — read once, do not re-read.
   Served byte-identical as resource `genesisworld://readme` and as a
   `readme` tool for resource-less clients. The server also sets the MCP
   `instructions` field pointing at it.

## Source layout & conventions

```
src/
├── index.ts        # entry: config, server build (instructions, version), startup
├── http.ts         # HTTP transports, sessions, per-request identity
├── credentials.ts  # --client-credentials: header parsing, identity digest
├── lib.ts          # shared HTTP layer: apiGet/apiSend/apiBinary, results
├── types.ts        # ToolDef / ToolMode / ToolKind
├── registry.ts     # central tool registry + isReadOnly + registerTools
├── registry.test.ts# registry, mode-filtering, annotations, readme tests
├── tools/          # atomic tools — one file, one upstream operation
├── flows/          # (P3+) composite flow tools
├── resources/      # MCP resources: readme.ts, metadata.ts, cache.ts (TTL)
└── __tests__/      # shared test utils (mock server: tools + resources)
```

- **Registry:** every tool/flow module exports
  `tool: ToolDef = { name, mode, kind, ops, register }` (see
  `src/types.ts`); `src/registry.ts` collects them into `REGISTRY` and
  `registerTools(server, { readOnly })` filters by mode. `index.ts` has no
  per-tool imports.
- Atomic tools map params 1:1, keep the API's original wire param names
  (e.g. `object-type`) behind camelCase tool arguments, and return the raw
  JSON payload via `jsonResult` — no interpretation.
- Flows may reshape/project responses; that is their purpose.

## Currently implemented tools (69: 43 read / 26 write; 7 flows)

| #  | Tool                               | HTTP | Endpoint                                                          |
|----|------------------------------------|------|-------------------------------------------------------------------|
| 0  | `readme`                           | —    | server-local static orientation (also resource `genesisworld://readme`) |
| 1  | `smart_search`                     | GET  | `/v7.0/smartsearch`                                               |
| 2  | `get_data_object`                  | GET  | `/v7.0/type/{dataObjectType}/{dataObjectGGUID}`                   |
| 3  | `get_dossier`                      | GET  | `/v7.0/type/{dataObjectType}/{dataObjectGGUID}/dossier/full`      |
| 4  | `list_data_objects`                | GET  | `/v7.0/type/{dataObjectType}/list`                                |
| 5  | `list_views`                       | GET  | `/v7.0/type/{dataObjectType}/view/list`                           |
| 6  | `list_data_objects_by_view`        | GET  | `/v7.0/type/{dataObjectType}/view/{viewID}/list`                  |
| 7  | `list_available_data_object_types` | GET  | `/v7.0/user/self/dataobjecttypepermission/list`                   |
| 8  | `get_data_object_types_metadata`   | GET  | `/v7.0/metadata`                                                  |
| 9  | `list_links`                       | GET  | `/v7.0/type/{dataObjectType}/{dataObjectGGUID}/link/list`         |
| 10 | `list_recent_data_objects`         | GET  | `/v7.0/type/{dataObjectType}/recent/list`                         |
| 11 | `get_available_products`           | GET  | `/v7.0/type/gwopportunity/availableproducts`                      |
| 12 | `get_data_object_count`            | GET  | `/v7.0/type/{dataObjectType}/count`                               |
| 13 | `get_primary_link_parents`         | GET  | `/v7.0/type/{dataObjectType}/{dataObjectGGUID}/primarylinkparents`|
| 14 | `list_users`                       | GET  | `/v7.0/user/list`                                                 |
| 15 | `get_user_self`                    | GET  | `/v7.0/user/self`                                                 |
| 16 | `get_view`                         | GET  | `/v7.0/type/{dataObjectType}/view/{viewID}`                       |
| 17 | `list_tags`                        | GET  | `/v7.0/tags`                                                      |
| 18 | `get_object_tags`                  | GET  | `/v7.0/type/{dataObjectType}/{dataObjectGGUID}/tags`              |
| 19 | `get_full_data_objects`            | GET  | `/v7.0/type/{dataObjectType}/full`                                |
| 20 | `list_data_objects_by_view_full`   | GET  | `/v7.0/type/{dataObjectType}/view/{viewID}/full`                  |
| 21 | `get_data_objects_bulk`            | POST | `/v7.0/type/{dataObjectType}/records` (**read** despite POST)     |
| 21a| `get_ticket_service_agreements`    | GET  | `/v7.0/type/task/ticket/serviceagreements`                        |
| 21b| `get_vcard`                        | GET  | `/v7.0/type/address/{dataObjectGGUID}/vcard`                      |
| 21c| `get_salutation`                   | POST | `/v7.0/type/address/salutation` (**read** despite POST)           |
| 21d| `format_phone_number`              | POST | `/v7.0/type/address/formatphonenumber` (**read** despite POST)    |
| 21e| `check_appointment_conflicts`      | GET  | `/v7.0/type/appointment/conflicts`                                |
| 21f| `get_participant_summary`          | GET  | `/v7.0/type/appointment/{gguid}/participant/summary`              |
| 21g| `list_appointment_participants`    | GET  | `/v7.0/type/appointment/{gguid}/participant/full`                 |
| 21h| `get_document_file`                | GET  | `/v7.0/type/document/{gguid}/file` (always `read-only=true`, never locks) |
| 21i| `list_document_versions`           | GET  | `/v7.0/type/document/{gguid}/file/version/list`                   |
| 21j| `list_email_attachments`           | GET  | `/v7.0/type/emailstore/{gguid}/attachment/list`                   |
| 21k| `get_email_attachment`             | GET  | `/v7.0/type/emailstore/{gguid}/attachment/{attachmentId}`         |
| 21l| `get_email_file`                   | GET  | `/v7.0/type/emailstore/{gguid}/file`                              |
| 21m| `list_object_permissions`          | GET  | `/v7.0/type/{t}/{gguid}/permission/full`                          |
| 21n| `list_distributions`               | GET  | `/v7.0/type/gwdistribution/list` (`contains-address` filter)      |
| 21o| `list_distribution_addresses`      | GET  | `/v7.0/type/gwdistribution/{distributionGuid}/address/list`       |
| 21p| `list_report_templates`            | GET  | `/v7.0/type/report/template/{templateType}`                       |
| 21q| `generate_report`                  | POST | `/v7.0/type/report/template/{templateGGUID}` (**read** — renders, doesn't mutate; binary response, see below) |

### Flows (`kind: "flow"` — one tool, several upstream calls)

| Flow            | Mode  | Bundles |
|-----------------|-------|---------|
| `my_open_tasks` | read  | `GET /user/self` + `GET /type/task/list` (or `…/view/{id}/list` with `whereString`); `dueWithinDays` → `interval-end` |
| `task_overview` | read  | task record + `…/link/list` + `…/tags`, fetched in parallel |
| `create_task`   | write | `POST /type/task` + optional `POST …/link` to a target object; if the create response yields no GGUID, the flow returns a warning instead of guessing |
| `find_contact`  | read  | smartsearch (addresses) + phone-number search, in parallel |
| `contact_360`   | read  | address + collection dossier + tags + links, in parallel |
| `create_address_safe` | write | `POST /type/address/duplicates` first; creates only when no candidates found (`force: true` overrides). Unparseable duplicate responses count as hits — conservative by design |

| `create_appointment_safe` | write | optional `GET /type/appointment/conflicts` gate (skipped without `userOids`, `force: true` overrides) → `POST /type/appointment` → one `POST …/participant` per GGUID |

Also new (write, atomic): `set_contact_persons_active`
(`POST /type/address/{gguid}/contactperson/activate|deactivate`),
`add_appointment_participant`, `remove_appointment_participant`,
`set_recurrence` (POST create / PUT update in one tool),
`delete_recurrence`, `set_alarm`, `delete_alarm`,
`set_object_permission`, `delete_object_permission`,
`add_distribution_addresses`, `remove_distribution_address`,
`convert_lead`, `recalculate_opportunity_positions`.

### Flow compaction (P7)

Every flow accepts `compact` (default **true**): the combined result is
recursively pruned of null/undefined values, empty strings, empty arrays,
and empty objects (`false` and `0` are kept — see `prune` in
`src/flows/util.ts`). genesisWorld payloads are dominated by null fields,
so this cuts flow results drastically without any per-type schema
knowledge. Atomic tools stay 1:1 pass-through by design.

### Result cap & logging (P6)

- Every tool result passes through `capResult` (lib.ts): bodies above
  `GENESISWORLD_MAX_RESULT_CHARS` (default 60000, `0` disables) are
  truncated with an actionable hint (use `fields`/paging/views). Files are
  the exception, see below.
- Every upstream call logs `METHOD path?param&names -> status (ms)` to
  stderr, never parameter values (personal data);
  `GENESISWORLD_QUIET=true` disables.

Flow rules: flows never hide destructive steps (a flow that writes is
`mode: "write"`); **once a flow has written, later failures must not turn
into a plain error** — run those steps through `followUps()`
(`src/flows/util.ts`) and return the created record plus `failed` and a
`warning`, otherwise the agent creates it again (P19); sub-results are embedded as parsed JSON in one combined
document (`src/flows/util.ts`); **no hardcoded guessed field names** — the
spec defines no per-type field vocabulary (only `KEYWORD` is confirmed), so
field semantics stay caller-provided, discoverable via
`genesisworld://metadata/{objectType}`. That is also why ROADMAP item P3.4
(typed `complete_task`) was dropped.

### Files and binary responses (P11, P20)

Endpoints that return a file need `apiBinary` (lib.ts, any method), not
`apiGet`/`apiSend`, whose `res.text()` destroys binary data (seen live with
PDFs). The spec does not help here: it lists most of them as
`application/json`, only the schema `BinaryResourceInfo` gives them away.
Return the file with

- `fileResult` if it may be text (`get_document_file`, `get_email_file`,
  `get_email_attachment`, `get_vcard`): text as text, anything else like
  `binaryResult`;
- `binaryResult` if it is always binary (`generate_report`): JSON text with
  `contentType`, `extension`, `byteLengthDecoded`, `dataBase64`. MCP results
  are text, and this stays consistent with every other tool instead of
  introducing MCP's `resource`/`blob` content types.

Files above the result cap are refused with their size and type, never cut.

### Write tools (`mode: "write"` — hidden in read-only mode)

| #  | Tool                    | HTTP   | Endpoint                                                            |
|----|-------------------------|--------|---------------------------------------------------------------------|
| 22 | `create_data_object`    | POST   | `/v7.0/type/{dataObjectType}`                                       |
| 23 | `update_data_object`    | PUT    | `/v7.0/type/{dataObjectType}/{dataObjectGGUID}`                     |
| 24 | `delete_data_object`    | DELETE | `/v7.0/type/{dataObjectType}/{dataObjectGGUID}` (→ recycle bin)     |
| 25 | `restore_data_object`   | POST   | `/v7.0/type/{dataObjectType}/rbin/undelete`                         |
| 26 | `create_link`           | POST   | `/v7.0/type/{dataObjectType}/{dataObjectGGUID}/link`                |
| 27 | `delete_link`           | DELETE | `/v7.0/type/{t}/{gguid}/link/{objecttype2}/{guid2}/{attribute}`     |
| 28 | `set_object_tags`       | POST   | `/v7.0/type/{dataObjectType}/{dataObjectGGUID}/tags/user`           |
| 29 | `append_notes`          | POST   | `/v7.0/type/{t}/{gguid}/notes/{fieldName}` (text/plain or text/html body) |
| 30 | `create_dossier_entry`  | POST   | `/v7.0/type/{dataObjectType}/{dataObjectGGUID}/dossier`             |
| 31 | `delete_dossier_entry`  | DELETE | `/v7.0/type/{t}/{gguid}/dossier/{dossierEntryGGUID}`                |

Write-payload shape: create/update send `{ fields: { FIELD: value } }`;
link bodies are `{ fields: { OBJECTTYPE1, GGUID1, OBJECTTYPE2, GGUID2,
ATTRIBUTE? } }`; bulk load and undelete send a plain JSON array of GGUIDs;
the notes affix goes as a raw text body with `prepend`/`with-timestamp`
query params.

### Tool categories

**Search & Discovery (1–3):** Smart full-text search across all types, single-object fetch with field selection, dossier with linked records/activities/documents.

**List & Filter (4–6, 12, 19):** Paginated lists with `search`, time-range, and link-based filtering — list view (lean), full view (all fields), plus record counts.

**View-based (5, 6, 16, 20):** View discovery, detail, and view-filtered listing in both list and full view. Tools 6 and 20 support the `whereString` parameter for field-level filtering (syntax depends on genesisWorld API version).

**Relationships (9, 13):** Link listing with type/attribute/direction filters, and primary-link-parent resolution.

**Type & Metadata (7, 8):** Object type discovery and full field/relationship schema.

**User & Group (14, 15):** User listing and self-profile.

**Tags (17, 18):** System-wide tag listing and per-object tag assignment.

## How to add an atomic tool

1. Find the operation in `test/swagger-x17.json` (`paths` → path → method) and pick
   the matching `ROADMAP.md` item (or append a new one first).
2. Decide `mode` **semantically** (see Operating modes). If the tool writes,
   it must be gated by the mode filter and carry `destructiveHint` where
   appropriate.
3. Create `src/tools/<name>.ts` with a `register<Name>` function:
   - Map path params to `encodeURIComponent`-ed path segments.
   - Map query params 1:1, wire names preserved, camelCase tool args.
   - Set `annotations` (`readOnlyHint` must match the declared `mode`).
   - Return `jsonResult(text)`; wrap handlers in `try/catch` returning
     `errorResult(err)`.
   - Export `tool: ToolDef` (name, mode, kind, ops, register).
4. Add the entry to `REGISTRY` in `src/registry.ts`.
5. Add one entry to `TOOL_CONFIGS` in `src/tools/all-tools.test.ts`
   (name, sample args, expected path, expected query params → 4 generated
   tests). Run `npm test` — `registry.test.ts` also asserts entry counts,
   annotation/mode consistency, and mode filtering.
6. Update `README.md`, the tool table above, and the ROADMAP item status —
   same commit (standing order #1).

## Testing

```bash
npm test          # run once (CI)
npm run test:contract  # only the contract test against the OpenAPI spec
npm run test:watch  # watch mode during development
```

Vitest, upstream API mocked entirely — no real genesisWorld connection
needed. Coverage: every atomic tool is tested declaratively via
`TOOL_CONFIGS` in `src/tools/all-tools.test.ts` (4 generated tests each:
registration name, endpoint path + params, success response, error
handling); flows have hand-written tests in `src/flows/flows.test.ts`;
`src/http.test.ts` tests sessions and identity isolation over real HTTP;
`src/registry.test.ts` covers registry composition, read-only filtering,
annotation/mode consistency, and the `readme` tool/resource. See "How to
add an atomic tool" above for the exact steps when adding coverage for a
new tool.

**Contract test** (`test/contract.test.ts`, P18): sends every tool, flow
and metadata resource through the real `lib.ts` with a stubbed `fetch` and
validates each request against every `test/swagger-<version>.json`. New
tools are covered automatically via `REGISTRY`. The filename must match the
spec's `info.version`; to cover another genesisWorld version, add its file.
If it fails, fix the tool. Add to `SPEC_ERRORS` only when the spec itself is
wrong, with the evidence. It checks requests only: response schemas in the
spec are too unreliable (see "Known spec quirks").

Unit tests stay next to their source in `src/`; `test/` holds the specs and
tests that run against them.

CI runs the suite on every supported Node line (22, 24, 26; `engines` is
`>=22`). The Docker image and release workflows use the Active LTS (26).
Vitest does not type-check — run `npm run build` as well, tests can be
green while `tsc` fails.

## Configuration — Environments (runtime, not hardcoded)

All connection/deployment facts are passed at startup via environment
variables (see "Launch Options vs. Environments" above — no toggle here
duplicates a CLI flag). The demo URL in the spec
(`http://demo.cas.de/genesisrest.svc`) is **only an example** and is never
baked into the code.

| Variable                   | Required | Purpose                                          |
| -------------------------- | -------- | ------------------------------------------------ |
| `GENESISWORLD_BASE_URL`    | **yes**  | Base URL of the REST service (no trailing slash) |
| `GENESISWORLD_PRODUCT_KEY` | **yes**  | Sent as `X-CAS-PRODUCT-KEY` header on every request (maintainer decision, 2026-07-23: mandatory, not optional — `ensureConfig` exits like it does for `BASE_URL`). **Always required, in every mode** — including `--client-credentials`, where it stays proxy-side and is never client-suppliable (maintainer decision, 2026-09-02; see "Identity modes" above) |
| `GENESISWORLD_USERNAME`    | yes\*    | Basic Auth user                                  |
| `GENESISWORLD_PASSWORD`    | yes\*    | Basic Auth password                              |
| `GENESISWORLD_MAX_RESULT_CHARS` | no  | Result cap in chars (default 60000; `0` disables truncation) |
| `GENESISWORLD_QUIET`       | no       | `true` → suppress per-request stderr logging      |
| `MCP_TRANSPORT`            | no       | `http` (default in Docker) or `stdio`            |
| `MCP_HOST`                 | no       | Bind host for HTTP mode (default: `0.0.0.0`)     |
| `MCP_PORT`                 | no       | Bind port for HTTP mode (default: `3000`)        |

\* Auth scheme for now is **HTTP Basic**. The spec also documents OAuth2
(`authorizationCode`) — planned as P6.4, blocked on a live OAuth2-capable
installation. Not required at all in `--client-credentials` mode (P12) —
there the server holds no fixed *user* identity and `ensureConfig` skips
only these two checks; see "Identity modes" above.

**`GENESISWORLD_READ_ONLY` does not exist.** Read-only is a launch option
(`--read-only`) only — removed as an env var 2026-07-23 (hard break, no
deprecation window; adoption was minimal at the time). Do not re-add it.

**`GENESISWORLD_CLIENT_CREDENTIALS` does not exist either**, same rule:
identity mode is a launch option (`--client-credentials`, P12) only.

## Deployment (Docker HTTP)

The server runs as a standalone Docker container exposing a **Streamable HTTP**
endpoint. Build and run locally:

```bash
docker build -t cas-genesisworld-mcp .

docker run -d \
  --name cas-genesisworld-mcp \
  -p 8084:3000 \
  -e GENESISWORLD_BASE_URL="http://your-genesisworld-server/genesisrest.svc" \
  -e GENESISWORLD_PRODUCT_KEY="your-product-key" \
  -e GENESISWORLD_USERNAME="your-user" \
  -e GENESISWORLD_PASSWORD="your-password" \
  cas-genesisworld-mcp

# Read-only: append the launch option after the image name (no env-var form exists)
docker run -d --name cas-genesisworld-mcp -p 8084:3000 \
  -e GENESISWORLD_BASE_URL="http://your-genesisworld-server/genesisrest.svc" \
  -e GENESISWORLD_PRODUCT_KEY="your-product-key" \
  -e GENESISWORLD_USERNAME="your-user" \
  -e GENESISWORLD_PASSWORD="your-password" \
  cas-genesisworld-mcp --read-only

# Client-credentials mode: no fixed *user* identity, each HTTP client
# authenticates itself via headers on connect (see "Identity modes" above).
# Note there is no GENESISWORLD_USERNAME/PASSWORD here — but PRODUCT_KEY
# stays mandatory, it's proxy-side infrastructure, not client-suppliable.
docker run -d --name cas-genesisworld-mcp -p 8084:3000 \
  -e GENESISWORLD_BASE_URL="http://your-genesisworld-server/genesisrest.svc" \
  -e GENESISWORLD_PRODUCT_KEY="your-product-key" \
  cas-genesisworld-mcp --client-credentials
```

The container starts on port **3000** internally (exposed as 8084) and
listens on `GET /mcp` for Streamable HTTP. No auth on the MCP endpoint
itself — credentials stay inside the container as environment variables.

Sessions (P16): unknown or expired session → **404**, so clients
re-initialize (e.g. after a restart); sessions without an open request or
stream are closed after 8 h (`SESSION_IDLE_MS` in `src/http.ts`).

Rebuild after code changes: `docker build`, then stop/rm/run again with the
same env vars.

**`docker-compose.yml`** (repo root) is the equivalent `docker compose`
path for the default (fixed-identity) mode — pulls
`vaatu/cas-genesis-world-mcp:latest` by default (a commented `build:`
block is there to build from source instead), loads Environments via
`env_file: .env` (copy [`.env.example`](./.env.example) → `.env` and fill
in), and has `--read-only` as a commented `command:` line — deliberately
*not* driven by an `.env` entry, per "Launch Options vs. Environments"
above.

**`docker-compose.client-credentials.yml`** is the same shape but with
`command: ["--client-credentials"]` active rather than commented out —
kept as its own file instead of "uncomment a line in the primary one"
because that's the actual deployment shape most self-hosters running
this mode want (e.g. a shared team/proxy instance), not a one-off toggle.
Same `.env` — just leave `GENESISWORLD_USERNAME`/`PASSWORD` unset, they're
never read once a client-credentials session exists.

## Publishing (npm + Docker Hub + GHCR)

**The whole release is automatic now** (maintainer decision, 2026-09-02):
[`.github/workflows/release-on-version-bump.yml`](./.github/workflows/release-on-version-bump.yml)
watches `push` to `main` on `package.json`. If the version has no
`vX.Y.Z` tag yet, it checks the npm token and registry logins, runs the
test suite, pushes the image to Docker Hub and GHCR, publishes to npm, and
creates the tag **last**, all in that one workflow run. The tag therefore
means "completely released" (P21): if a run fails, fix the cause and re-run
it; it completes what is missing. With an existing tag it does nothing.

It does **not** just push the tag and let `publish.yml`/`docker-publish.yml`
(below) pick it up, even though those still carry the same `vX.Y.Z`-tag
trigger — a tag pushed using a workflow's own `GITHUB_TOKEN`
(`permissions: contents: write`) does **not** fire other workflows, by
design (GitHub suppresses workflow-triggering-workflow chains from the
default token, to prevent recursion). Confirmed live 2026-09-02: the v0.9.4
tag landed, `publish.yml`/`docker-publish.yml` never ran. This exists in
the first place because a sandboxed dev/agent environment's git proxy can
be blocked from pushing tags at all (confirmed failure mode, HTTP 403)
while still allowing ordinary branch pushes.

- **npm** — package `cas-genesis-world-mcp`,
  [`.github/workflows/publish.yml`](./.github/workflows/publish.yml). Needs
  repo secret `NPM_TOKEN` (npmjs.com → profile → Access Tokens →
  Automation). Still fires normally on a **human**-created tag (e.g. via
  the GitHub Releases UI — a real user action, not the restricted case
  above); also carries `workflow_dispatch` as a manual-recovery fallback
  (dispatch against the `vX.Y.Z` tag ref) if a release ever needs re-running.
- **Docker Hub** — image `vaatu/cas-genesis-world-mcp` (tagged with the
  version and `latest`),
  [`.github/workflows/docker-publish.yml`](./.github/workflows/docker-publish.yml).
  Needs repo secret `DOCKERHUB_TOKEN` (hub.docker.com → Account Settings →
  Security → New Access Token). Same tag-trigger + `workflow_dispatch`
  fallback as npm above. If the Docker Hub account is ever renamed away
  from `vaatu`, update the `IMAGE` env var in both this workflow and
  `release-on-version-bump.yml`.

- **GHCR** — `ghcr.io/gnidreve/cas-genesis-world-mcp`, the same build and
  tags as Docker Hub, pushed by the same step in both workflows. Uses the
  built-in `GITHUB_TOKEN` (`packages: write`), no extra secret. After the
  very first push, check that the package is public (package settings →
  Change visibility); GitHub creates packages as private by default.

**Release checklist, in this order:** bump `version` in `package.json` →
commit → push to `main`. That's it. The server's own registered identity
(shown to MCP clients at connect time, `{ name: ..., version: ... }` in
`src/index.ts`) reads **both** fields from `package.json` at runtime
(`JSON.parse(readFileSync(...))`, resolved relative to the file's own
location so it works identically from a source checkout, an npm install,
or the Docker image — package.json always sits one level up from
`dist/`) rather than duplicating them as string literals — there is
nothing left to keep in sync by hand, for either field. (This did change
the registered MCP name from the historical `cas-genesisworld-mcp` to
`cas-genesis-world-mcp`, 2026-09-02 — matching package.json's actual name,
which is also what npm/Docker Hub/the `bin` entry already used; the old
form was a legacy holdover from before the npm rename.) `npm publish`
fails outright on a version that's already on the registry; Docker Hub
has no such guard and will silently overwrite, so the bump is not
optional even though only npm enforces it.

## Known spec quirks (NSwag-generated)

- The pervasive `{"nullable": true, "oneOf": [{"$ref": ...}]}` pattern is just
  "optional reference to X" — not real polymorphism. There are no
  discriminators and almost no `allOf`.
- Some 200 responses carry **mislabeled** schema names (e.g. `GetDataObject`
  references `CheckForContactDuplicatesRequestData`). Because atomic tools
  are pass-throughs, we do not bind to these response types.
- `POST` ≠ write in this API — several POST endpoints are reads (bulk load,
  duplicate check, salutation formatting). Always classify semantically.
- **Optimistic concurrency is enforced but undocumented**: live
  installations reject `PUT /type/{t}/{gguid}` without a valid `If-Match`
  header (HTTP 400 `ILLEGAL_ARGUMENT_VALUE`, "Mandatory header 'If-Match'
  is missing or invalid") — swagger.json mentions neither the header nor
  the objects' `ETAG` field (live finding, 2026-07-22).
  `update_data_object` therefore accepts an `etag` argument and
  auto-fetches the ETag (`GET …?fields=ETAG`) when it's omitted; bare
  values are quoted per RFC 7232. If other PUT endpoints (alarm, image,
  recurrence) turn out to enforce it too, apply the same pattern via
  `apiSend`'s `extraHeaders` parameter.
- **`X-CAS-PRODUCT-KEY` is modeled as an auth *alternative*, required in
  practice alongside.** `securitySchemes` lists `OAuth`, `Basic Auth`, and
  `CAS Product Key` as three independent options
  (`security: [{OAuth: []}, {"Basic Auth": []}, {"CAS Product Key": []}]`
  — OpenAPI OR-semantics, each alone should suffice). Live installations
  reportedly reject requests without the product key even when Basic Auth
  is present — i.e. it's required *in addition to*, not *instead of*,
  Basic Auth (reported by the maintainer as HTTP 401 Unauthorized when
  omitted, not independently reproduced against a live server here). This
  is why `GENESISWORLD_PRODUCT_KEY` is a mandatory Environment (P10.1)
  despite the spec presenting it as optional/alternative.
- **Report generation is essentially undocumented.** `/type/report/...`
  has no description text, no `exportOptions` enum, and no keyword in the
  entire spec hints at the underlying engine — "Crystal Reports" (which
  `generate_report`'s tool description mentions) is product knowledge
  about CAS genesisWorld generally, not something swagger.json states;
  treat it as unverified. `records` (which data objects) and
  `exportOptions` (an opaque string) are the only two request fields;
  the response `Content-Type` is presumably driven by how the template
  itself is configured server-side.

## Out of scope

- Per-type tools for **custom** (non-native) data-object types — generic
  tools only, by design (pillar 1).
- Full 209-operation coverage — portal/registration, report-template, and
  admin plumbing stay out unless a concrete agent use case appears.
- OAuth2 until P6.4.
