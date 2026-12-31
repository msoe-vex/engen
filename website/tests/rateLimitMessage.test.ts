import { describe, expect, it } from "vitest";
import { formatCloudError, formatRetryWait, rateLimitMessage } from "../src/lib/api/errors";

describe("rate limit notices", () => {
  it("formats the wait in seconds and minutes", () => {
    expect(formatRetryWait(8)).toBe("8s");
    expect(formatRetryWait(60)).toBe("1m");
    expect(formatRetryWait(72)).toBe("1m 12s");
  });

  it("tells the user when to try again", () => {
    expect(rateLimitMessage(72)).toBe("Rate limit reached. Try again in 1m 12s.");
    expect(rateLimitMessage()).toBe("Rate limit reached. Try again later.");
  });

  it("standardizes Core 429 payloads and rewritten fetch errors", () => {
    const err = Object.assign(new Error('429 {"code":"rate_limited","retryAfterSec":45}'), {
      status: 429,
      retryAfterSec: 45,
    });
    expect(formatCloudError(err)).toBe("Rate limit reached. Try again in 45s.");
    expect(formatCloudError('429 {"error":"too many requests","code":"rate_limited","retryAfterSec":12}')).toBe(
      "Rate limit reached. Try again in 12s."
    );
    expect(formatCloudError("Rate limit reached. Try again in 9s.")).toBe("Rate limit reached. Try again in 9s.");
  });
});
