import { afterEach, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/email/unsubscribe/route";

afterEach(() => vi.unstubAllGlobals());

it("accepts the one-click form and forwards the token in a body", async () => {
  const mock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", mock);
  const token = "a".repeat(43);
  const response = await POST(new Request(`https://example.com/api/email/unsubscribe?token=${token}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" }));
  expect(response.status).toBe(200);
  const [url, options] = mock.mock.calls[0];
  expect(url).not.toContain(token);
  expect(JSON.parse(options.body)).toEqual({ token });
});

it("does not unsubscribe for an invalid one-click form", async () => {
  const mock = vi.fn();
  vi.stubGlobal("fetch", mock);
  const response = await POST(new Request(`https://example.com/api/email/unsubscribe?token=${"a".repeat(43)}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "other=value" }));
  expect(response.status).toBe(400);
  expect(mock).not.toHaveBeenCalled();
});
