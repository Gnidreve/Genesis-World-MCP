import { describe, it, expect } from "vitest";
import { credentialsStorage, credentialsFromHeaders, CREDENTIAL_HEADERS } from "./credentials.js";

describe("credentialsFromHeaders", () => {
  it("returns undefined when username is missing", () => {
    expect(
      credentialsFromHeaders({ [CREDENTIAL_HEADERS.password]: "pw" })
    ).toBeUndefined();
  });

  it("returns undefined when password is missing", () => {
    expect(
      credentialsFromHeaders({ [CREDENTIAL_HEADERS.username]: "u" })
    ).toBeUndefined();
  });

  it("returns undefined when both are missing", () => {
    expect(credentialsFromHeaders({})).toBeUndefined();
  });

  it("extracts username/password without a product key", () => {
    expect(
      credentialsFromHeaders({
        [CREDENTIAL_HEADERS.username]: "alice",
        [CREDENTIAL_HEADERS.password]: "secret",
      })
    ).toEqual({ username: "alice", password: "secret" });
  });

  it("ignores an unrelated product-key header — product key is proxy-side only, never client-supplied (maintainer decision)", () => {
    expect(
      credentialsFromHeaders({
        [CREDENTIAL_HEADERS.username]: "alice",
        [CREDENTIAL_HEADERS.password]: "secret",
        "x-genesisworld-product-key": "pk-123",
      })
    ).toEqual({ username: "alice", password: "secret" });
  });

  it("takes the first value when a header repeats (array form)", () => {
    expect(
      credentialsFromHeaders({
        [CREDENTIAL_HEADERS.username]: ["alice", "eve"],
        [CREDENTIAL_HEADERS.password]: ["secret"],
      })
    ).toEqual({ username: "alice", password: "secret" });
  });

  it("treats an empty-string username or password as missing", () => {
    expect(
      credentialsFromHeaders({
        [CREDENTIAL_HEADERS.username]: "",
        [CREDENTIAL_HEADERS.password]: "secret",
      })
    ).toBeUndefined();
  });
});

describe("credentialsFromHeaders — Authorization: Basic (2026-09-02)", () => {
  const basic = (user: string, pass: string) =>
    `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;

  it("extracts credentials from a standard Authorization: Basic header", () => {
    expect(
      credentialsFromHeaders({ [CREDENTIAL_HEADERS.authorization]: basic("alice", "secret") })
    ).toEqual({ username: "alice", password: "secret" });
  });

  it("is case-insensitive on the Basic scheme keyword", () => {
    expect(
      credentialsFromHeaders({ [CREDENTIAL_HEADERS.authorization]: "basic " + Buffer.from("bob:pw").toString("base64") })
    ).toEqual({ username: "bob", password: "pw" });
  });

  it("takes precedence over X-GenesisWorld-Username/Password when both are present", () => {
    expect(
      credentialsFromHeaders({
        [CREDENTIAL_HEADERS.authorization]: basic("from-authz", "pw1"),
        [CREDENTIAL_HEADERS.username]: "from-custom-header",
        [CREDENTIAL_HEADERS.password]: "pw2",
      })
    ).toEqual({ username: "from-authz", password: "pw1" });
  });

  it("falls back to X-GenesisWorld-Username/Password when Authorization is absent", () => {
    expect(
      credentialsFromHeaders({
        [CREDENTIAL_HEADERS.username]: "alice",
        [CREDENTIAL_HEADERS.password]: "secret",
      })
    ).toEqual({ username: "alice", password: "secret" });
  });

  it("a password containing a colon stays intact (splits only on the first colon)", () => {
    expect(
      credentialsFromHeaders({ [CREDENTIAL_HEADERS.authorization]: basic("alice", "p:a:ss") })
    ).toEqual({ username: "alice", password: "p:a:ss" });
  });

  it("rejects a non-Basic Authorization scheme (e.g. Bearer) rather than throwing", () => {
    expect(
      credentialsFromHeaders({ [CREDENTIAL_HEADERS.authorization]: "Bearer sometoken" })
    ).toBeUndefined();
  });

  it("rejects malformed base64 rather than throwing", () => {
    expect(
      credentialsFromHeaders({ [CREDENTIAL_HEADERS.authorization]: "Basic %%%not-base64%%%" })
    ).toBeUndefined();
  });

  it("rejects a decoded value with no colon separator", () => {
    expect(
      credentialsFromHeaders({
        [CREDENTIAL_HEADERS.authorization]: `Basic ${Buffer.from("nocolonhere").toString("base64")}`,
      })
    ).toBeUndefined();
  });

  it("rejects an empty username or password inside the decoded value", () => {
    expect(
      credentialsFromHeaders({
        [CREDENTIAL_HEADERS.authorization]: `Basic ${Buffer.from(":onlypassword").toString("base64")}`,
      })
    ).toBeUndefined();
    expect(
      credentialsFromHeaders({
        [CREDENTIAL_HEADERS.authorization]: `Basic ${Buffer.from("onlyusername:").toString("base64")}`,
      })
    ).toBeUndefined();
  });
});

describe("credentialsStorage", () => {
  it("isolates concurrent async contexts", async () => {
    const results: string[] = [];
    await Promise.all([
      credentialsStorage.run({ username: "a", password: "1" }, async () => {
        await new Promise((r) => setTimeout(r, 10));
        results.push(credentialsStorage.getStore()!.username);
      }),
      credentialsStorage.run({ username: "b", password: "2" }, async () => {
        results.push(credentialsStorage.getStore()!.username);
      }),
    ]);
    expect(results.sort()).toEqual(["a", "b"]);
  });

  it("is undefined outside of a .run() context", () => {
    expect(credentialsStorage.getStore()).toBeUndefined();
  });
});
