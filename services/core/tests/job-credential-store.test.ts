import { afterEach, describe, expect, it, vi } from "vitest";
import { SecretManagerJobCredentialStore } from "../src/jobs/secretManagerJobCredentialStore.js";
import { cleanupJobCredential } from "../src/jobs/cleanupJobCredential.js";
import type { NotebookJob } from "@engineering-notebook/shared";

const id = "12345678-1234-4234-8234-123456789abc";
const credential = { provider: "openai", apiKey: "private-user-key", model: "example" };

function setup() {
  let encoded = "";
  const requests: Array<{ url: string; method: string; data?: unknown }> = [];
  let failVersion = false;
  const api = { async request<T>(options: { url: string; method: "GET" | "POST" | "DELETE"; data?: unknown }): Promise<{ data: T }> {
    requests.push(options);
    if (options.url.endsWith(":addVersion")) {
      if (failVersion) throw new Error("upstream contained private-user-key");
      encoded = (options.data as { payload: { data: string } }).payload.data;
    }
    if (options.method === "GET") return { data: { payload: { data: encoded } } as T };
    return { data: {} as T };
  } };
  return { requests, store: new SecretManagerJobCredentialStore("example-project", api), failVersion: () => { failVersion = true; } };
}

afterEach(() => vi.useRealTimers());

describe("short-lived job credentials", () => {
  it("stores and retrieves a credential without placing it in secret names", async () => {
    const { store, requests } = setup();
    const expiresAt = Date.now() + 60_000;
    await store.put(id, credential, expiresAt);
    expect(requests[0].data).toMatchObject({ expireTime: new Date(expiresAt).toISOString() });
    expect(requests.every((request) => !request.url.includes(credential.apiKey))).toBe(true);
    expect(await store.get(id, expiresAt)).toEqual(credential);
    await store.delete(id);
    expect(requests.at(-1)?.method).toBe("DELETE");
  });

  it("refuses expired or excessive lifetimes and never reads an expired credential", async () => {
    const { store, requests } = setup();
    await expect(store.put(id, credential, Date.now() + 31 * 60_000)).rejects.toThrow("expiry");
    await expect(store.get(id, Date.now() - 1)).resolves.toBeNull();
    expect(requests).toHaveLength(0);
  });

  it("cleans up a partial secret and hides upstream error details", async () => {
    const { store, requests, failVersion } = setup();
    failVersion();
    await expect(store.put(id, credential, Date.now() + 60_000)).rejects.toThrow("Could not store job credential");
    expect(requests.map((request) => request.method)).toEqual(["POST", "POST", "DELETE"]);
  });

  it("rejects identifiers that could address other secrets", async () => {
    const { store, requests } = setup();
    await expect(store.get("../other", Date.now() + 60_000)).rejects.toThrow("identifier");
    expect(requests).toHaveLength(0);
  });

  it("does not return a credential that expired during the request", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const expiresAt = Date.now() + 1000;
    const api = { async request<T>() {
      vi.advanceTimersByTime(1000);
      return { data: { payload: { data: Buffer.from(JSON.stringify(credential)).toString("base64") } } as T };
    } };
    const store = new SecretManagerJobCredentialStore("example-project", api);
    expect(await store.get(id, expiresAt)).toBeNull();
  });

  it("treats missing secrets as unavailable without exposing provider errors", async () => {
    const api = { async request<T>(): Promise<{ data: T }> { throw { response: { status: 404 } }; } };
    const store = new SecretManagerJobCredentialStore("example-project", api);
    expect(await store.get(id, Date.now() + 60_000)).toBeNull();
    await expect(store.delete(id)).resolves.toBeUndefined();
  });

  it("cleans up only judge jobs that have credential metadata", async () => {
    const store = { put: vi.fn(), get: vi.fn(), delete: vi.fn() };
    const job = { type: "judge", jobId: id, credentialExpiresAtMs: Date.now() + 1000 } as NotebookJob;
    await cleanupJobCredential(job, store);
    await cleanupJobCredential({ ...job, type: "compile" }, store);
    await cleanupJobCredential({ ...job, credentialExpiresAtMs: undefined }, store);
    expect(store.delete).toHaveBeenCalledTimes(1);
    expect(store.delete).toHaveBeenCalledWith(id);
  });
});
