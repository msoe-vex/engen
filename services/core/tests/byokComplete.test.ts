import { afterEach, expect, it, vi } from "vitest";
import { byokComplete } from "../src/ai/byokComplete.js";

afterEach(() => vi.unstubAllGlobals());

it("sends Gemini API keys in a header rather than the request URL", async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
    candidates: [{ content: { parts: [{ text: "result" }] } }],
  }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);

  const result = await byokComplete({ provider: "gemini", apiKey: "test-secret", model: "gemini-test", prompt: "hello" });
  expect(result).toMatchObject({ ok: true, text: "result" });
  const [url, options] = fetchMock.mock.calls[0];
  expect(url).not.toContain("test-secret");
  expect(new URL(url).search).toBe("");
  expect(options.headers["x-goog-api-key"]).toBe("test-secret");
});
