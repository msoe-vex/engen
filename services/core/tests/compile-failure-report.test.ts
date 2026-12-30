import { afterEach, describe, expect, it, vi } from "vitest";
import { reportCompileFailed } from "../../compile/src/coreClient.js";

afterEach(() => vi.unstubAllGlobals());

describe("compile failure reporting", () => {
  it("succeeds only when Core accepts the failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
    await expect(reportCompileFailed("org", "notebook", "failed", "job")).resolves.toBeUndefined();
  });

  it("propagates rejected and unavailable reports so delivery can be retried", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 503 }));
    await expect(reportCompileFailed("org", "notebook", "failed", "job")).rejects.toThrow("503");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("unavailable")));
    await expect(reportCompileFailed("org", "notebook", "failed", "job")).rejects.toThrow("unavailable");
  });
});
