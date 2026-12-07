import { afterEach, describe, expect, it, vi } from "vitest";
import { Writable } from "node:stream";
import Fastify from "fastify";
import { coreLogRedaction, redactLogValue } from "../src/http/logRedaction.js";
import { ConsoleNotificationAdapter, ResendNotificationAdapter } from "../src/notifications/notificationPort.js";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("sensitive log data", () => {
  it("removes all request query strings and redacts credentials", () => {
    expect(redactLogValue("/any/path?token=secret&other=value", ["req", "url"])).toBe("/any/path");
    expect(redactLogValue("Bearer secret", ["req", "headers", "authorization"])).toBe("[Redacted]");
  });

  it("redacts actual Fastify log output", async () => {
    let output = "";
    const stream = new Writable({ write(chunk, _encoding, callback) { output += chunk.toString(); callback(); } });
    const app = Fastify({ logger: { stream, redact: coreLogRedaction } });
    app.get("/redaction-test", async (request) => {
      request.log.info({ req: { url: request.url, headers: request.headers } });
      return { ok: true };
    });
    await app.inject({ method: "GET", url: "/redaction-test?token=querysecret", headers: { authorization: "Bearer headersecret", "x-internal-secret": "internalsecret", cookie: "session=cookiesecret" } });
    await app.close();
    expect(output).toContain("/redaction-test");
    for (const secret of ["querysecret", "headersecret", "internalsecret", "cookiesecret"]) expect(output).not.toContain(secret);
  });

  it("does not log message bodies by default or in production", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const adapter = new ConsoleNotificationAdapter();
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NOTIFICATION_LOG_BODY", "");
    await adapter.send({ to: "user@example.com", text: "secret-verification-code" });
    expect(log.mock.calls.flat().join(" ")).not.toContain("secret-verification-code");
    log.mockClear();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NOTIFICATION_LOG_BODY", "1");
    await adapter.send({ to: "user@example.com", text: "secret-verification-code" });
    expect(log.mock.calls.flat().join(" ")).not.toContain("secret-verification-code");
  });

  it("redacts unsubscribe tokens even when local body logging is explicitly enabled", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NOTIFICATION_LOG_BODY", "1");
    await new ConsoleNotificationAdapter().send({ to: "user@example.com", text: "https://example.com/unsubscribe#token=secret" });
    const output = log.mock.calls.flat().join(" ");
    expect(output).not.toContain("secret");
    expect(output).toContain("[redacted]");
  });

  it("adds one-click headers to optional emails sent through Resend", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await new ResendNotificationAdapter("key", "from@example.com").send({ to: "user@example.com", template: "comment_mention", data: { unsubscribeUrl: `https://example.com/unsubscribe#token=${"a".repeat(43)}` } });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(body.headers["List-Unsubscribe"]).toBe(`<https://example.com/api/email/unsubscribe?token=${"a".repeat(43)}>`);
  });

  it("never adds unsubscribe links or headers to verification emails", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    for (const template of ["primary_email_verify", "secondary_email_verify", "email_verification"]) {
      await new ResendNotificationAdapter("key", "from@example.com").send({ to: "user@example.com", template, data: { verifyUrl: "https://example.com/account#token=verify", unsubscribeUrl: `https://example.com/unsubscribe#token=${"a".repeat(43)}` } });
      const body = JSON.parse(fetchMock.mock.calls.at(-1)![1].body);
      expect(body.headers).toBeUndefined();
      expect(body.text).not.toContain("unsubscribe");
      expect(body.html).not.toContain("unsubscribe");
    }
  });
});
