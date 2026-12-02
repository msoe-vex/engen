import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import { MemoryLoggingAdapter } from "../src/logging/loggingPort.js";
import { registerAdminRoutes } from "../src/routes/admin.js";

describe("LoggingPort & /admin/logs", () => {
  it("MemoryLoggingAdapter filters by service, severity, and search", async () => {
    const adapter = new MemoryLoggingAdapter(10);
    adapter.push({ timestamp: "2026-01-01T00:00:00Z", severity: "INFO", service: "core", message: "started" });
    adapter.push({ timestamp: "2026-01-01T00:01:00Z", severity: "ERROR", service: "website", message: "boom" });

    const errors = await adapter.queryLogs({ severity: "ERROR" });
    expect(errors).toHaveLength(1);
    expect(errors[0].service).toBe("website");

    const coreLogs = await adapter.queryLogs({ service: "core", search: "start" });
    expect(coreLogs).toHaveLength(1);
    expect(coreLogs[0].message).toBe("started");
  });

  it("GET /admin/logs requires service_admin", async () => {
    const app = Fastify();
    const adapter = new MemoryLoggingAdapter();
    adapter.push({ timestamp: "2026-01-01T00:00:00Z", severity: "INFO", service: "core", message: "ok" });

    let currentRole = "user";
    app.addHook("preHandler", async (req) => {
      (req as unknown as { user: unknown }).user = {
        uid: "u1",
        platformRole: currentRole,
      };
    });
    await registerAdminRoutes(app, adapter);

    const forbidden = await app.inject({ method: "GET", url: "/admin/logs" });
    expect(forbidden.statusCode).toBe(403);

    currentRole = "service_admin";
    const allowed = await app.inject({ method: "GET", url: "/admin/logs?service=core" });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json().entries).toHaveLength(1);
  });
});
