import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { jsonResult, errorResult, capResult } from "./lib.js";

describe("ensureConfig — mandatory Environments", () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
  let exitSpy: ReturnType<typeof vi.spyOn>;
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    exitSpy = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    exitSpy.mockRestore();
    process.env = { ...ORIGINAL_ENV };
  });

  it("exits when GENESISWORLD_BASE_URL is missing", async () => {
    delete process.env.GENESISWORLD_BASE_URL;
    process.env.GENESISWORLD_PRODUCT_KEY = "key";
    const { ensureConfig } = await import("./lib.js");
    ensureConfig();
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      expect.stringContaining("GENESISWORLD_BASE_URL")
    );
  });

  it("exits when GENESISWORLD_PRODUCT_KEY is missing (mandatory, not optional)", async () => {
    process.env.GENESISWORLD_BASE_URL = "http://api.test/svc";
    delete process.env.GENESISWORLD_PRODUCT_KEY;
    const { ensureConfig } = await import("./lib.js");
    ensureConfig();
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      expect.stringContaining("GENESISWORLD_PRODUCT_KEY")
    );
    expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining("401"));
  });

  it("warns but does not exit when Basic Auth credentials are missing", async () => {
    process.env.GENESISWORLD_BASE_URL = "http://api.test/svc";
    process.env.GENESISWORLD_PRODUCT_KEY = "key";
    delete process.env.GENESISWORLD_USERNAME;
    delete process.env.GENESISWORLD_PASSWORD;
    const { ensureConfig } = await import("./lib.js");
    ensureConfig();
    expect(exitSpy).not.toHaveBeenCalled();
    expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining("WARNING"));
  });

  it("passes cleanly with all required config present", async () => {
    process.env.GENESISWORLD_BASE_URL = "http://api.test/svc";
    process.env.GENESISWORLD_PRODUCT_KEY = "key";
    process.env.GENESISWORLD_USERNAME = "u";
    process.env.GENESISWORLD_PASSWORD = "p";
    const { ensureConfig } = await import("./lib.js");
    ensureConfig();
    expect(exitSpy).not.toHaveBeenCalled();
  });

  it("--client-credentials mode: USERNAME/PASSWORD are not required", async () => {
    process.env.GENESISWORLD_BASE_URL = "http://api.test/svc";
    process.env.GENESISWORLD_PRODUCT_KEY = "key";
    delete process.env.GENESISWORLD_USERNAME;
    delete process.env.GENESISWORLD_PASSWORD;
    const { ensureConfig } = await import("./lib.js");
    ensureConfig({ clientCredentials: true });
    expect(exitSpy).not.toHaveBeenCalled();
  });

  it("--client-credentials mode still requires GENESISWORLD_PRODUCT_KEY (proxy-side, never client-supplied)", async () => {
    process.env.GENESISWORLD_BASE_URL = "http://api.test/svc";
    delete process.env.GENESISWORLD_PRODUCT_KEY;
    const { ensureConfig } = await import("./lib.js");
    ensureConfig({ clientCredentials: true });
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      expect.stringContaining("GENESISWORLD_PRODUCT_KEY")
    );
  });

  it("--client-credentials mode still requires GENESISWORLD_BASE_URL", async () => {
    delete process.env.GENESISWORLD_BASE_URL;
    const { ensureConfig } = await import("./lib.js");
    ensureConfig({ clientCredentials: true });
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      expect.stringContaining("GENESISWORLD_BASE_URL")
    );
  });
});

describe("apiSend", () => {
  let apiSend: typeof import("./lib.js").apiSend;
  const fetchMock = vi.fn();

  beforeAll(async () => {
    process.env.GENESISWORLD_BASE_URL = "http://api.test/svc";
    process.env.GENESISWORLD_PRODUCT_KEY = "test-product-key";
    vi.resetModules();
    ({ apiSend } = await import("./lib.js"));
    vi.stubGlobal("fetch", fetchMock);
  });

  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      statusText: "OK",
      text: async () => '{"done":true}',
    });
  });

  it("JSON-encodes the body and sets Content-Type", async () => {
    await apiSend("POST", "/v7.0/type/TASK", { q: 1 }, { fields: { A: "b" } });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("http://api.test/svc/v7.0/type/TASK?q=1");
    expect(init.method).toBe("POST");
    expect(init.headers["Content-Type"]).toBe("application/json");
    expect(init.body).toBe('{"fields":{"A":"b"}}');
  });

  it("sends raw text bodies with a custom content type", async () => {
    await apiSend("POST", "/p", {}, "hello", "text/plain");
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers["Content-Type"]).toBe("text/plain");
    expect(init.body).toBe("hello");
  });

  it("always sends X-CAS-PRODUCT-KEY", async () => {
    await apiSend("POST", "/p", {}, {});
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers["X-CAS-PRODUCT-KEY"]).toBe("test-product-key");
  });

  it("merges extra headers (e.g. If-Match) into the request", async () => {
    await apiSend("PUT", "/p", {}, { a: 1 }, "application/json", {
      "If-Match": '"etag-123"',
    });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers["If-Match"]).toBe('"etag-123"');
    expect(init.headers["Content-Type"]).toBe("application/json");
  });

  it("omits body and Content-Type when no body is given", async () => {
    await apiSend("DELETE", "/p", {});
    const [, init] = fetchMock.mock.calls[0];
    expect(init.body).toBeUndefined();
    expect(init.headers["Content-Type"]).toBeUndefined();
  });

  it("normalizes empty upstream responses to a JSON status object", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 204,
      statusText: "No Content",
      text: async () => "",
    });
    const text = await apiSend("DELETE", "/p", {});
    expect(JSON.parse(text)).toEqual({ ok: true, status: 204 });
  });

  it("throws with status and body excerpt on HTTP errors", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 403,
      statusText: "Forbidden",
      text: async () => "denied",
    });
    await expect(apiSend("PUT", "/p", {}, {})).rejects.toThrow(/HTTP 403.*PUT.*denied/s);
  });

  it("uses per-request username/password from credentialsStorage over env config (P12)", async () => {
    const { credentialsStorage } = await import("./credentials.js");
    await credentialsStorage.run({ username: "alice", password: "secret" }, async () => {
      await apiSend("POST", "/p", {}, {});
    });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers["Authorization"]).toBe(
      `Basic ${Buffer.from("alice:secret").toString("base64")}`
    );
  });

  it("always sends the env product key, even with per-request credentials active — never client-overridable (P12)", async () => {
    const { credentialsStorage } = await import("./credentials.js");
    await credentialsStorage.run({ username: "bob", password: "pw" }, async () => {
      await apiSend("POST", "/p", {}, {});
    });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers["X-CAS-PRODUCT-KEY"]).toBe("test-product-key");
  });
});

describe("files: apiBinary, binaryResult, fileResult", () => {
  let lib: typeof import("./lib.js");
  const fetchMock = vi.fn();
  // Not valid UTF-8, so decoding it as text would destroy it.
  const PDF = Buffer.from("255044462d312e370a25fffe8000e2", "hex");

  beforeAll(async () => {
    process.env.GENESISWORLD_BASE_URL = "http://api.test/svc";
    process.env.GENESISWORLD_PRODUCT_KEY = "test-product-key";
    vi.resetModules();
    lib = await import("./lib.js");
    vi.stubGlobal("fetch", fetchMock);
  });
  beforeEach(() => fetchMock.mockReset());
  afterEach(() => {
    delete process.env.GENESISWORLD_MAX_RESULT_CHARS;
  });

  const respond = (body: BodyInit | null, headers: Record<string, string> = {}) =>
    fetchMock.mockResolvedValue(new Response(body, { headers }));

  it("GET keeps every byte and reports type and extension", async () => {
    respond(PDF, { "content-type": "application/pdf", "CAS-FILE-EXTENSION": "pdf" });
    const file = await lib.apiBinary("GET", "/p", { version: 3 });
    expect(file.bytes.equals(PDF)).toBe(true);
    expect(file).toMatchObject({ contentType: "application/pdf", extension: "pdf" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("http://api.test/svc/p?version=3");
    expect(init).toMatchObject({ method: "GET" });
    expect(init.body).toBeUndefined();
  });

  it("POST sends a JSON body", async () => {
    respond(PDF);
    const file = await lib.apiBinary("POST", "/p", {}, { a: 1 });
    expect(file.contentType).toBe("application/octet-stream");
    const init = fetchMock.mock.calls[0][1];
    expect(init.headers["Content-Type"]).toBe("application/json");
    expect(init.body).toBe('{"a":1}');
  });

  it("throws with status and body excerpt on HTTP errors", async () => {
    fetchMock.mockResolvedValue(new Response("no such file", { status: 404 }));
    await expect(lib.apiBinary("GET", "/p", {})).rejects.toThrow(/HTTP 404.*GET.*no such file/s);
  });

  it("returns binary files as base64 that decodes to the original", () => {
    const result = lib.fileResult({ bytes: PDF, contentType: "application/pdf" });
    const parsed = JSON.parse(result.content[0].text);
    expect(parsed).toMatchObject({ contentType: "application/pdf", byteLengthDecoded: PDF.length });
    expect(Buffer.from(parsed.dataBase64, "base64").equals(PDF)).toBe(true);
  });

  it("returns text files as text, honoring the charset", () => {
    const text = (bytes: Buffer, contentType: string) =>
      lib.fileResult({ bytes, contentType }).content[0].text;
    expect(text(Buffer.from("Grüße"), "application/octet-stream")).toBe("Grüße");
    expect(text(Buffer.from("Grüße", "latin1"), "text/html; charset=iso-8859-1")).toBe("Grüße");
  });

  it("does not mistake data with NUL bytes for text", () => {
    const result = lib.fileResult({ bytes: Buffer.from("PK\0\0"), contentType: "application/zip" });
    expect(JSON.parse(result.content[0].text).byteLengthDecoded).toBe(4);
  });

  it("refuses files above the cap instead of cutting them", () => {
    process.env.GENESISWORLD_MAX_RESULT_CHARS = "200";
    const file = { bytes: Buffer.alloc(1000, 0xff), contentType: "application/pdf" };
    const refused = lib.binaryResult(file);
    expect(refused).toMatchObject({ isError: true });
    expect(refused.content[0].text).toMatch(/1000 bytes \(application\/pdf\).*GENESISWORLD_MAX_RESULT_CHARS/s);
    process.env.GENESISWORLD_MAX_RESULT_CHARS = "0";
    expect(JSON.parse(lib.binaryResult(file).content[0].text).byteLengthDecoded).toBe(1000);
  });

  it("logs query parameter names but never their values", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    respond("{}");
    await lib.apiGet("/search", { query: "Mustermann", page: 1 });
    expect(log.mock.calls[0][0]).toMatch(/GET \/svc\/search\?query&page -> 200/);
    expect(log.mock.calls.flat().join()).not.toContain("Mustermann");
    log.mockRestore();
  });
});

describe("jsonResult", () => {
  it("pretty-prints JSON", () => {
    const result = jsonResult('{"hello":"world"}');
    expect(result.content[0].text).toBe('{\n  "hello": "world"\n}');
  });

  it("returns plain text for non-JSON", () => {
    const result = jsonResult("plain text");
    expect(result.content[0].text).toBe("plain text");
  });
});

describe("capResult / jsonResult truncation", () => {
  beforeEach(() => {
    delete process.env.GENESISWORLD_MAX_RESULT_CHARS;
  });

  it("passes small bodies through untouched", () => {
    expect(capResult("short")).toBe("short");
  });

  it("truncates oversized bodies with an actionable hint", () => {
    process.env.GENESISWORLD_MAX_RESULT_CHARS = "10";
    const out = capResult("x".repeat(50));
    expect(out.startsWith("x".repeat(10))).toBe(true);
    expect(out).toMatch(/truncated: response was 50 chars/);
    expect(out).toMatch(/GENESISWORLD_MAX_RESULT_CHARS/);
  });

  it("can be disabled with 0", () => {
    process.env.GENESISWORLD_MAX_RESULT_CHARS = "0";
    const big = "x".repeat(100_000);
    expect(capResult(big)).toBe(big);
  });

  it("applies inside jsonResult", () => {
    process.env.GENESISWORLD_MAX_RESULT_CHARS = "20";
    const result = jsonResult(JSON.stringify({ data: "y".repeat(100) }));
    expect(result.content[0].text).toMatch(/truncated/);
  });
});

describe("errorResult", () => {
  it("formats Error instances", () => {
    const result = errorResult(new Error("Something broke"));
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe("Something broke");
  });

  it("formats plain strings", () => {
    const result = errorResult("fail");
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe("fail");
  });
});
