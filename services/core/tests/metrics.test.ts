import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/db/documentStore.js", () => ({ getDocumentStore: vi.fn() }));

describe("endpoint metrics", () => {
  it("groups requests by method and route and reports latency independently", async () => {
    vi.resetModules();
    const { observeRequest, getMetrics } = await import("../src/metrics/store.js");
    observeRequest(200, 10, "GET", "/org/:orgId");
    observeRequest(500, 30, "GET", "/org/:orgId");
    observeRequest(200, 5, "POST", "/org/:orgId");
    expect(getMetrics().endpoints).toEqual([
      { method: "GET", route: "/org/:orgId", requests: 2, averageLatencyMs: 20, maxLatencyMs: 30 },
      { method: "POST", route: "/org/:orgId", requests: 1, averageLatencyMs: 5, maxLatencyMs: 5 },
    ]);
    expect(getMetrics().status5xx).toBe(1);
  });
  it("groups real requests by route template and hides unmatched paths", async () => {
    vi.resetModules();
    const { observeResponse, getMetrics } = await import("../src/metrics/store.js");
    const app = Fastify();
    app.addHook("onResponse", observeResponse);
    app.get("/org/:id", async () => ({ ok: true }));
    await app.inject({ method: "GET", url: "/org/first?token=secret" });
    await app.inject({ method: "GET", url: "/org/second" });
    await app.inject({ method: "GET", url: "/private-id" });
    expect(getMetrics().endpoints).toEqual(expect.arrayContaining([
      expect.objectContaining({ method: "GET", route: "/org/:id", requests: 2 }),
      expect.objectContaining({ method: "GET", route: "<unmatched>", requests: 1 }),
    ]));
    expect(JSON.stringify(getMetrics().endpoints)).not.toContain("secret");
    await app.close();
  });
});
