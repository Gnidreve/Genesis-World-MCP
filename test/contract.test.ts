/**
 * Contract test: every request our tools, flows and resources send must be
 * valid against the genesisWorld OpenAPI spec.
 *
 * The real handlers run through the real HTTP layer; only `fetch` is
 * replaced, and what it receives is checked. Tools are taken from REGISTRY
 * and arguments are derived from their input schemas, so new tools are
 * covered without touching this file.
 *
 * Runs against every `swagger-<version>.json` in this folder. To cover
 * another genesisWorld version, add its spec file.
 */

import { readdirSync, readFileSync } from "node:fs";
import { Ajv, type ValidateFunction } from "ajv";
import { afterAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createMockServer } from "../src/__tests__/test-utils.js";

/**
 * Where the spec is wrong, not the tool. Entries that no longer apply fail
 * the test, so this list cannot rot.
 */
const SPEC_ERRORS: { violation: RegExp; reason: string }[] = [
  {
    violation: /^GET \/v7\.0\/(tags|type\/\{dataObjectType\}\/(count|\{dataObjectGGUID\}\/tags)): missing required query param/,
    reason: "Marks every filter as required; a live server answers without them (2026-12-29).",
  },
  {
    violation: /\/notes\/\{fieldName\}: content type 'text\/(plain|html)' not accepted$/,
    reason: "Lists only JSON, but its own description says 'plain, html or multipart'.",
  },
];

/** .NET types the spec describes as objects but the API binds from strings. */
const STRING_TYPES = ["TableName", "ViewColumnOrder"];

/** Arguments a tool needs beyond what its input schema can express. */
const EXTRA_ARGS: Record<string, Record<string, unknown>> = {
  find_contact: { query: "1" },
  recalculate_opportunity_positions: {
    container: { changedFieldName: "1", newfieldValue: 1, positions: [] },
  },
};

const BASE = "http://contract.test/genesisrest.svc";
// lib.ts reads its config on import, hence the dynamic imports.
vi.stubEnv("GENESISWORLD_BASE_URL", BASE);
vi.stubEnv("GENESISWORLD_PRODUCT_KEY", "key");
vi.stubEnv("GENESISWORLD_QUIET", "true");
const { REGISTRY } = await import("../src/registry.js");
const { registerMetadataResources } = await import("../src/resources/metadata.js");
afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// --- Capturing requests ----------------------------------------------------

interface Sent {
  method: string;
  path: string;
  query: URLSearchParams;
  contentType: string | undefined;
  body: string | undefined;
}

async function capture(run: () => Promise<any>): Promise<Sent[]> {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
    sent.push({
      method: init.method!,
      path: url.pathname.replace(new URL(BASE).pathname, ""),
      query: url.searchParams,
      contentType: (init.headers as Record<string, string>)["Content-Type"],
      body: init.body as string | undefined,
    });
    return Response.json({ id: "1", fields: { GGUID: "1", ETAG: "1" } });
  });
  const result = await run();
  expect(result.isError, result.content?.[0]?.text).toBeFalsy();
  return sent;
}

/** Sample value for a JSON schema. "1" is valid as a string and an integer. */
function sample(schema: any, bool: boolean, onlyRequired: boolean): any {
  if (schema.enum) return schema.enum[0];
  switch (schema.type) {
    case "string":
      return "1";
    case "integer":
    case "number":
      return 1;
    case "boolean":
      return bool;
    case "array":
      return [sample(schema.items, bool, onlyRequired)];
    case "object":
      return Object.fromEntries(
        Object.entries(schema.properties ?? {})
          .filter(([key]) => !onlyRequired || schema.required?.includes(key))
          .map(([key, value]) => [key, sample(value, bool, onlyRequired)])
      );
    default:
      throw new Error(`No sample for schema ${JSON.stringify(schema)}`);
  }
}

/** Everything a tool sends: all args with booleans on/off, then required only. */
async function requestsOf(tool: (typeof REGISTRY)[number]): Promise<Sent[]> {
  const server = createMockServer();
  tool.register(server as any);
  const input = z.object(server.registrations[0].schema.inputSchema ?? {});
  const schema = z.toJSONSchema(input);
  const sent: Sent[] = [];
  for (const [bool, onlyRequired] of [[true, false], [false, false], [false, true]]) {
    const args = input.parse({
      ...sample(schema, bool, onlyRequired),
      ...EXTRA_ARGS[tool.name],
    });
    sent.push(...(await capture(() => server.callHandler(tool.name, args))));
  }
  return sent;
}

async function requestsOfResources(): Promise<Sent[]> {
  const server = createMockServer();
  registerMetadataResources(server as any);
  const sent: Sent[] = [];
  for (const r of server.resources) {
    const uri = new URL(`genesisworld://${r.name}/1`);
    sent.push(...(await capture(() => r.readCallback(uri, { objectType: "1" }))));
  }
  return sent;
}

// --- Checking them against a spec ------------------------------------------

function loadSpec(file: string) {
  const spec = JSON.parse(
    readFileSync(new URL(file, import.meta.url), "utf-8"),
    // Ajv rejects OpenAPI's `nullable` next to `oneOf`; we never send null.
    (key, value) => (key === "nullable" ? undefined : value)
  );
  for (const name of STRING_TYPES) spec.components.schemas[name] = { type: "string" };
  // Query values arrive as strings, so those are validated with coercion.
  const ajvs = [false, true].map((coerceTypes) => {
    const ajv = new Ajv({ strict: false, validateFormats: false, allErrors: true, coerceTypes });
    return ajv.addSchema(spec, "spec");
  });
  const compiled = new Map<string, ValidateFunction>();
  const validate = (schema: any, value: unknown, coerce: boolean): string | undefined => {
    const key = `${coerce}${JSON.stringify(schema)}`;
    if (!compiled.has(key)) {
      const absolute = JSON.parse(key.slice(String(coerce).length), (k, v) =>
        k === "$ref" ? `spec${v}` : v
      );
      compiled.set(key, ajvs[Number(coerce)].compile(absolute));
    }
    const fn = compiled.get(key)!;
    return fn(value) ? undefined : ajvs[0].errorsText(fn.errors);
  };

  const deref = (schema: any): any => {
    if (schema?.$ref) {
      const parts = schema.$ref.slice(2).split("/");
      return deref(parts.reduce((node: any, part: string) => node[part], spec));
    }
    return schema?.oneOf?.length === 1 ? deref(schema.oneOf[0]) : schema;
  };

  /** Spec path for a concrete path; literal segments beat placeholders. */
  const resolve = (method: string, path: string): string | undefined => {
    const segments = path.split("/");
    const placeholders = (p: string) => p.split("{").length;
    // A trailing path param with `required: false` may be left out entirely.
    const optionalTail = (p: string) => {
      const name = /\{([^}]+)\}$/.exec(p)?.[1];
      return spec.paths[p][method.toLowerCase()].parameters?.some(
        (x: any) => x.in === "path" && x.name === name && !x.required
      );
    };
    return Object.keys(spec.paths)
      .filter((p) => spec.paths[p][method.toLowerCase()])
      .filter((p) => {
        const template = p.split("/");
        return (
          (template.length === segments.length ||
            (template.length === segments.length + 1 && optionalTail(p))) &&
          segments.every((s, i) => template[i].startsWith("{") || template[i] === s)
        );
      })
      .sort((a, b) => placeholders(a) - placeholders(b))[0];
  };

  /** All contract violations of one request. */
  const violations = (sent: Sent): string[] => {
    const path = resolve(sent.method, sent.path);
    if (!path) return [`${sent.method} ${sent.path}: not in spec`];
    const op = spec.paths[path][sent.method.toLowerCase()];
    const out: string[] = [];
    const report = (msg: string) => out.push(`${sent.method} ${path}: ${msg}`);

    const params = (op.parameters ?? []).filter((p: any) => p.in === "query");
    for (const name of new Set(sent.query.keys())) {
      const param = params.find((p: any) => p.name === name);
      if (!param) {
        report(`unknown query param '${name}'`);
        continue;
      }
      const values = sent.query.getAll(name);
      const isArray = deref(param.schema)?.type === "array";
      if (!isArray && values.length > 1) report(`query param '${name}' sent repeatedly`);
      const schema = { type: "object", properties: { value: param.schema } };
      const error = validate(schema, { value: isArray ? values : values[0] }, true);
      if (error) report(`query param '${name}' invalid: ${error}`);
    }
    for (const param of params) {
      if (param.required && !sent.query.has(param.name)) {
        report(`missing required query param '${param.name}'`);
      }
    }

    if (sent.body === undefined) {
      if (op.requestBody?.required) report("missing required body");
      return out;
    }
    if (!op.requestBody) {
      report("unexpected body");
      return out;
    }
    const content = op.requestBody.content[sent.contentType!];
    if (!content) {
      report(`content type '${sent.contentType}' not accepted`);
      return out;
    }
    if (sent.contentType !== "application/json") return out;
    const body = JSON.parse(sent.body);
    const error = validate(content.schema, body, false);
    if (error) report(`body invalid: ${error}`);
    // Most schemas allow extra properties, which would hide misspelled ones.
    const known = deref(content.schema)?.properties;
    if (known && !Array.isArray(body)) {
      for (const key of Object.keys(body)) {
        if (!(key in known)) report(`unknown body property '${key}'`);
      }
    }
    return out;
  };

  return { version: spec.info.version as string, resolve, violations };
}

const unexpected = (found: string[]) =>
  found.filter((v) => !SPEC_ERRORS.some((e) => e.violation.test(v)));

// --- Tests -----------------------------------------------------------------

const specFiles = readdirSync(new URL(".", import.meta.url)).filter((f) =>
  /^swagger-.+\.json$/.test(f)
);

it("has at least one spec", () => expect(specFiles).not.toEqual([]));

describe.each(specFiles)("%s", (file) => {
  const spec = loadSpec(file);
  const seen = new Set<string>();
  const check = (sent: Sent[]) => {
    const found = [...new Set(sent.flatMap(spec.violations))];
    found.forEach((v) => seen.add(v));
    expect(unexpected(found)).toEqual([]);
  };

  it("is named after the version it describes", () => {
    expect(file).toBe(`swagger-${spec.version}.json`);
  });

  it.each(REGISTRY.map((tool) => [tool.name, tool] as const))("%s", async (_name, tool) => {
    const sent = await requestsOf(tool);
    check(sent);
    // `ops` must list exactly the operations the tool really calls.
    const called = sent.map((s) => `${s.method} ${spec.resolve(s.method, s.path)}`);
    const declared = tool.ops.map((op) => {
      const [method, path] = op.split(" ");
      return `${method} ${spec.resolve(method, path)}`;
    });
    expect(new Set(called)).toEqual(new Set(declared));
  });

  it("metadata resources", async () => check(await requestsOfResources()));

  it("has no outdated SPEC_ERRORS entries", () => {
    expect(SPEC_ERRORS.filter((e) => ![...seen].some((v) => e.violation.test(v)))).toEqual([]);
  });
});
