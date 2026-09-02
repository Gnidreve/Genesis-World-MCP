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

describe("apiSendBinary", () => {
  let apiSendBinary: typeof import("./lib.js").apiSendBinary;
  const fetchMock = vi.fn();

  beforeAll(async () => {
    process.env.GENESISWORLD_BASE_URL = "http://api.test/svc";
    process.env.GENESISWORLD_PRODUCT_KEY = "test-product-key";
    vi.resetModules();
    ({ apiSendBinary } = await import("./lib.js"));
    vi.stubGlobal("fetch", fetchMock);
  });

  beforeEach(() => {
    fetchMock.mockReset();
  });

  it("base64-encodes the body and reports content-type/length", async () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // "%PDF"
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      statusText: "OK",
      arrayBuffer: async () => bytes.buffer,
      headers: { get: (name: string) => (name.toLowerCase() === "content-type" ? "application/pdf" : null) },
    });
    const result = await apiSendBinary("POST", "/p", {}, { a: 1 });
    expect(result.contentType).toBe("application/pdf");
    expect(result.byteLength).toBe(4);
    expect(Buffer.from(result.base64, "base64")).toEqual(Buffer.from(bytes));

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("http://api.test/svc/p");
    expect(init.headers["Content-Type"]).toBe("application/json");
    expect(init.body).toBe('{"a":1}');
  });

  it("falls back to application/octet-stream without a content-type header", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      statusText: "OK",
      arrayBuffer: async () => new ArrayBuffer(0),
      headers: { get: () => null },
    });
    const result = await apiSendBinary("POST", "/p", {});
    expect(result.contentType).toBe("application/octet-stream");
    expect(result.byteLength).toBe(0);
  });

  it("throws with status and body excerpt on HTTP errors", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 404,
      statusText: "Not Found",
      text: async () => "no such template",
    });
    await expect(apiSendBinary("POST", "/p", {}, {})).rejects.toThrow(
      /HTTP 404.*POST.*no such template/s
    );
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
