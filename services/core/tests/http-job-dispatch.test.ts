import { describe, expect, it, vi } from "vitest";
import { HttpJobDispatch } from "../src/jobs/httpJobDispatch.js";
import { MemoryJobCredentialStore } from "../src/jobs/memoryJobCredentialStore.js";

describe("local HTTP dispatch", () => {
  it("posts only the worker envelope", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const dispatch = new HttpJobDispatch({ secret: "secret", workers: { compile: "http://compile:8090" } });
    await dispatch.enqueue({ jobId: "job1", orgId: "org", notebookId: "notebook", type: "compile", payload: { private: "nope" } });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://compile:8090/internal/jobs/run");
    expect(JSON.parse(String(init.body))).toEqual({ version: 1, jobId: "job1", orgId: "org", notebookId: "notebook", type: "compile" });
    expect(String(init.body)).not.toContain("nope");
    vi.unstubAllGlobals();
  });

  it("keeps BYOK credentials out of the job envelope", async () => {
    const store = new MemoryJobCredentialStore();
    const storedExpiry = Date.now() + 60_000;
    await store.put("job1", { provider: "openai", apiKey: "secret-key", model: "model" }, storedExpiry);
    expect(await store.get("job1", storedExpiry + 1)).toBeNull();
    const expiresAt = Date.now() + 60_000;
    await store.put("job1", { provider: "openai", apiKey: "secret-key", model: "model" }, expiresAt);
    expect(await store.get("job1", expiresAt)).toEqual({ provider: "openai", apiKey: "secret-key", model: "model" });
  });
});
