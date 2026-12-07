import { describe, expect, it } from "vitest";
import { takeSecondaryEmailToken } from "../src/lib/auth/secondaryEmailVerification";

describe("secondary email verification links", () => {
  it("reads the fragment token and removes it while preserving other URL fields", () => {
    const url = new URL("https://example.com/account?tab=profile#token=secret&other=value");
    expect(takeSecondaryEmailToken(url)).toBe("secret");
    expect(url.search).toBe("?tab=profile");
    expect(url.hash).toBe("#other=value");
    expect(takeSecondaryEmailToken(url)).toBeNull();
  });

  it("does not accept legacy query-string tokens", () => {
    const url = new URL("https://example.com/account?verifyEmail=old-secret");
    expect(takeSecondaryEmailToken(url)).toBeNull();
    expect(takeSecondaryEmailToken(new URL("https://example.com/account#verifyEmail=old-secret"))).toBeNull();
  });
});
