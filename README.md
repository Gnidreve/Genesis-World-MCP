<p align="center">
  <img src="https://www.acp-gruppe.com/hs-fs/hubfs/cas_genesis_world-1.png?width=1600&height=600&name=cas_genesis_world-1.png" alt="CAS genesisWorld" width="100%" />
</p>

# cas-genesisworld-mcp

[![npm](https://img.shields.io/npm/v/cas-genesis-world-mcp?logo=npm&label=npm)](https://www.npmjs.com/package/cas-genesis-world-mcp)
[![Docker](https://img.shields.io/docker/v/vaatu/cas-genesis-world-mcp?logo=docker&label=docker)](https://hub.docker.com/r/vaatu/cas-genesis-world-mcp)
[![GHCR](https://img.shields.io/badge/ghcr.io-image-blue?logo=github)](https://github.com/Gnidreve/Genesis-World-MCP/pkgs/container/cas-genesis-world-mcp)
[![CI](https://github.com/Gnidreve/Genesis-World-MCP/actions/workflows/ci.yml/badge.svg)](https://github.com/Gnidreve/Genesis-World-MCP/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/Gnidreve/Genesis-World-MCP)](./LICENSE)

Connect Claude, Cursor, or any [MCP](https://modelcontextprotocol.io)-compatible
AI agent to your **CAS genesisWorld** CRM.

- **69 tools** for contacts, tasks, appointments, documents and any custom type
- **7 flows** that bundle multi-step work into one call, e.g. a duplicate
  check before creating a contact
- **Read-only mode** for safe exploration
- Runs via **npx** or **Docker**

## Quick start

Add this to your MCP client's config (e.g. `claude_desktop_config.json`) and
restart the client. Requires Node.js 22 or newer.

```json
{
  "mcpServers": {
    "cas-genesisworld": {
      "command": "npx",
      "args": ["-y", "cas-genesis-world-mcp"],
      "env": {
        "GENESISWORLD_BASE_URL": "http://your-genesisworld-server/genesisrest.svc",
        "GENESISWORLD_PRODUCT_KEY": "your-product-key",
        "GENESISWORLD_USERNAME": "your-username",
        "GENESISWORLD_PASSWORD": "your-password"
      }
    }
  }
}
```

> [!TIP]
> Prefer one persistent server for all your clients? See
> [Self-hosting with Docker](#self-hosting-with-docker).

## What you can ask

- *"Find Jane Doe's contact info and show me everything linked to her."*
- *"Create a follow-up task for this lead and link it to their contact."*
- *"Book a meeting next Tuesday at 10am, but check for conflicts first."*
- *"Is Acme Corp already in the CRM? If not, add them."*

## Tools & flows

| Flow            | Mode  | What it does |
|-----------------|-------|--------------|
| `my_open_tasks` | read  | Current user + their task list (due window, saved view, or full-text filter) in one call |
| `task_overview` | read  | Task record + links + tags, fetched in parallel |
| `create_task`   | write | Create a task and optionally link it to another object (e.g. a contact) |
| `find_contact`  | read  | Contact search by name and/or phone number, in parallel |
| `contact_360`   | read  | Contact + collection dossier + tags + links, fetched in parallel |
| `create_address_safe` | write | Duplicate check first — creates only when no candidates are found |
| `create_appointment_safe` | write | Optional conflict check → create → add participants, in one call |

<details>
<summary><strong>Full tool reference (62 atomic tools)</strong></summary>

#### Read (39)

| Tool                               | Endpoint                                                          |
|-------------------------------------|-------------------------------------------------------------------|
| `smart_search`                     | `GET /v7.0/smartsearch`                                           |
| `get_data_object`                  | `GET /v7.0/type/{dataObjectType}/{dataObjectGGUID}`               |
| `get_dossier`                      | `GET /v7.0/type/{dataObjectType}/{dataObjectGGUID}/dossier/full`  |
| `list_data_objects`                | `GET /v7.0/type/{dataObjectType}/list`                            |
| `list_views`                       | `GET /v7.0/type/{dataObjectType}/view/list`                       |
| `list_data_objects_by_view`        | `GET /v7.0/type/{dataObjectType}/view/{viewID}/list`              |
| `list_available_data_object_types` | `GET /v7.0/user/self/dataobjecttypepermission/list`               |
| `get_data_object_types_metadata`   | `GET /v7.0/metadata`                                              |
| `list_links`                       | `GET /v7.0/type/{dataObjectType}/{dataObjectGGUID}/link/list`     |
| `list_recent_data_objects`         | `GET /v7.0/type/{dataObjectType}/recent/list`                     |
| `get_available_products`           | `GET /v7.0/type/gwopportunity/availableproducts`                  |
| `get_data_object_count`            | `GET /v7.0/type/{dataObjectType}/count`                           |
| `get_primary_link_parents`         | `GET /v7.0/type/{dataObjectType}/{dataObjectGGUID}/primarylinkparents` |
| `list_users`                       | `GET /v7.0/user/list`                                             |
| `get_user_self`                    | `GET /v7.0/user/self`                                             |
| `get_view`                         | `GET /v7.0/type/{dataObjectType}/view/{viewID}`                   |
| `list_tags`                        | `GET /v7.0/tags`                                                  |
| `get_object_tags`                  | `GET /v7.0/type/{dataObjectType}/{dataObjectGGUID}/tags`          |
| `get_full_data_objects`            | `GET /v7.0/type/{dataObjectType}/full`                            |
| `list_data_objects_by_view_full`   | `GET /v7.0/type/{dataObjectType}/view/{viewID}/full`              |
| `get_data_objects_bulk`            | `POST /v7.0/type/{dataObjectType}/records` (read despite POST)    |
| `get_ticket_service_agreements`    | `GET /v7.0/type/task/ticket/serviceagreements`                    |
| `get_vcard`                        | `GET /v7.0/type/address/{dataObjectGGUID}/vcard`                  |
| `get_salutation`                   | `POST /v7.0/type/address/salutation` (read despite POST)          |
| `format_phone_number`              | `POST /v7.0/type/address/formatphonenumber` (read despite POST)   |
| `check_appointment_conflicts`      | `GET /v7.0/type/appointment/conflicts`                            |
| `get_participant_summary`          | `GET /v7.0/type/appointment/{gguid}/participant/summary`          |
| `list_appointment_participants`    | `GET /v7.0/type/appointment/{gguid}/participant/full`             |
| `get_document_file`                | `GET /v7.0/type/document/{gguid}/file` (never locks)              |
| `list_document_versions`           | `GET /v7.0/type/document/{gguid}/file/version/list`               |
| `list_email_attachments`           | `GET /v7.0/type/emailstore/{gguid}/attachment/list`               |
| `get_email_attachment`             | `GET /v7.0/type/emailstore/{gguid}/attachment/{attachmentId}`     |
| `get_email_file`                   | `GET /v7.0/type/emailstore/{gguid}/file`                          |
| `list_object_permissions`          | `GET /v7.0/type/{t}/{gguid}/permission/full`                      |
| `list_distributions`               | `GET /v7.0/type/gwdistribution/list`                              |
| `list_distribution_addresses`      | `GET /v7.0/type/gwdistribution/{distributionGuid}/address/list`   |
| `list_report_templates`            | `GET /v7.0/type/report/template/{templateType}`                   |
| `generate_report`                  | `POST /v7.0/type/report/template/{templateGGUID}` (read despite POST — renders, doesn't mutate) |
| `readme` (tool form)                | server-local static orientation document                          |

#### Write (23 — hidden in read-only mode, along with the write flows above)

| Tool                    | Endpoint                                                             |
|-------------------------|------------------------------------------------------------------------|
| `create_data_object`    | `POST /v7.0/type/{dataObjectType}`                                   |
| `update_data_object`    | `PUT /v7.0/type/{dataObjectType}/{dataObjectGGUID}`                  |
| `delete_data_object`    | `DELETE /v7.0/type/{dataObjectType}/{dataObjectGGUID}`               |
| `restore_data_object`   | `POST /v7.0/type/{dataObjectType}/rbin/undelete`                     |
| `create_link`           | `POST /v7.0/type/{dataObjectType}/{dataObjectGGUID}/link`            |
| `delete_link`           | `DELETE /v7.0/type/{t}/{gguid}/link/{objecttype2}/{guid2}/{attribute}` |
| `set_object_tags`       | `POST /v7.0/type/{dataObjectType}/{dataObjectGGUID}/tags/user`       |
| `append_notes`          | `POST /v7.0/type/{t}/{gguid}/notes/{fieldName}`                      |
| `create_dossier_entry`  | `POST /v7.0/type/{dataObjectType}/{dataObjectGGUID}/dossier`         |
| `delete_dossier_entry`  | `DELETE /v7.0/type/{t}/{gguid}/dossier/{dossierEntryGGUID}`          |
| `set_contact_persons_active` | `POST /v7.0/type/address/{gguid}/contactperson/activate\|deactivate` |
| `add_appointment_participant`    | `POST /v7.0/type/appointment/{gguid}/participant`                |
| `remove_appointment_participant` | `DELETE /v7.0/type/appointment/{gguid}/participant/{participantGGUID}` |
| `set_recurrence`        | `POST /v7.0/type/{t}/recurrence` / `PUT …/recurrence/{periodGuid}`   |
| `delete_recurrence`     | `DELETE /v7.0/type/{t}/recurrence/{periodGuid}`                      |
| `set_alarm`             | `PUT /v7.0/type/{t}/{gguid}/alarm/self`                              |
| `delete_alarm`          | `DELETE /v7.0/type/{t}/{gguid}/alarm/self`                           |
| `set_object_permission` | `POST /v7.0/type/{t}/{gguid}/permission`                             |
| `delete_object_permission` | `DELETE /v7.0/type/{t}/{gguid}/permission/{permissionGGUID}`      |
| `add_distribution_addresses`  | `POST /v7.0/type/gwdistribution/{distributionGuid}/address`    |
| `remove_distribution_address` | `DELETE /v7.0/type/gwdistribution/{distributionGuid}/address/{addressGGUID}` |
| `convert_lead`          | `POST /v7.0/type/gwsllead/{dataObjectGGUID}/convert`                 |
| `recalculate_opportunity_positions` | `PUT /v7.0/type/gwopportunitypos/recalculatevalues`      |

The full upstream API this is built on is committed as
[`test/swagger-x17.json`](./test/swagger-x17.json).

</details>

## Resources

Cached reference data (15 min), so agents don't spend tool calls on it:

| Resource | Content |
|----------|---------|
| `genesisworld://readme` | Orientation for the agent (static) |
| `genesisworld://types` | Accessible object types and permissions |
| `genesisworld://metadata/{objectType}` | Field schema of a type, e.g. `ADDRESS` |
| `genesisworld://views/{objectType}` | Saved views of a type, e.g. `TASK` |

## Self-hosting with Docker

```bash
docker run -d --name cas-genesisworld-mcp -p 8084:3000 \
  -e GENESISWORLD_BASE_URL="http://your-genesisworld-server/genesisrest.svc" \
  -e GENESISWORLD_PRODUCT_KEY="your-product-key" \
  -e GENESISWORLD_USERNAME="your-username" \
  -e GENESISWORLD_PASSWORD="your-password" \
  vaatu/cas-genesis-world-mcp
```

Then point your client at it:

```json
{
  "mcpServers": {
    "cas-genesisworld": {
      "url": "http://localhost:8084/mcp"
    }
  }
}
```

> [!WARNING]
> The endpoint has no login of its own: anyone who can reach it acts as the
> configured genesisWorld user. Don't expose it to the internet.

**Docker Compose:** copy [`.env.example`](./.env.example) to `.env`, fill it in
and run `docker compose up -d`.

**Images:** [`vaatu/cas-genesis-world-mcp`](https://hub.docker.com/r/vaatu/cas-genesis-world-mcp)
on Docker Hub, or the identical
[`ghcr.io/gnidreve/cas-genesis-world-mcp`](https://github.com/Gnidreve/Genesis-World-MCP/pkgs/container/cas-genesis-world-mcp).

### Multi-tenant

With `--client-credentials`, the server has no genesisWorld user of its own.
Every client logs in as itself:

```bash
docker run -d --name cas-genesisworld-mcp -p 8084:3000 \
  -e GENESISWORLD_BASE_URL="http://your-genesisworld-server/genesisrest.svc" \
  -e GENESISWORLD_PRODUCT_KEY="your-product-key" \
  vaatu/cas-genesis-world-mcp --client-credentials
```

```json
{
  "mcpServers": {
    "cas-genesisworld": {
      "url": "http://localhost:8084/mcp",
      "headers": {
        "Authorization": "Basic base64(your-username:your-password)"
      }
    }
  }
}
```

If your client can't set `Authorization`, send `X-GenesisWorld-Username` and
`X-GenesisWorld-Password` instead. For Compose, use
[`docker-compose.client-credentials.yml`](./docker-compose.client-credentials.yml).

> [!IMPORTANT]
> Credentials are sent with every request, so put the server behind HTTPS.
> The product key always stays on the server.

## Configuration

### Environment variables

| Variable | Required | Purpose |
|----------|----------|---------|
| `GENESISWORLD_BASE_URL` | **yes** | REST service URL, e.g. `http://demo.cas.de/genesisrest.svc` |
| `GENESISWORLD_PRODUCT_KEY` | **yes** | Your CAS product key |
| `GENESISWORLD_USERNAME` | yes\* | genesisWorld user |
| `GENESISWORLD_PASSWORD` | yes\* | genesisWorld password |
| `MCP_TRANSPORT` | no | `stdio` (default) or `http` (default in Docker) |
| `MCP_HOST` / `MCP_PORT` | no | HTTP bind address (default `0.0.0.0:3000`) |
| `GENESISWORLD_MAX_RESULT_CHARS` | no | Limit for results; longer ones are cut, larger files refused (default `60000`, `0` disables) |
| `GENESISWORLD_QUIET` | no | `true` disables request logging |

\* Not used with `--client-credentials`.

### Launch options

| Flag | Purpose |
|------|---------|
| `--read-only` | Write tools are not registered at all |
| `--client-credentials` | Each client brings its own login, see [Multi-tenant](#multi-tenant) (HTTP only) |

> [!NOTE]
> Pass launch options on the command line, or after the image name in
> `docker run`. They have no environment variable equivalent, by design.

## Contributing

See [AGENTS.md](./AGENTS.md) for the architecture and [ROADMAP.md](./ROADMAP.md)
for the plan. Licensed under [MIT](./LICENSE).
