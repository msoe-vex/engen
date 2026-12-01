import { describe, expect, it } from "vitest";
import {
  buildPasskeyPluginOptions,
  normalizeAuthBaseUrl,
  passkeyAuthenticatorSelection,
  resolvePasskeyOrigin,
  resolvePasskeyRpID,
} from "../src/lib/auth/passkeyConfig";

describe("passkeyConfig", () => {
  it("strips trailing slashes from auth base URL", () => {
    expect(normalizeAuthBaseUrl("https://engen.example.com/")).toBe("https://engen.example.com");
    expect(normalizeAuthBaseUrl("https://engen.example.com///")).toBe("https://engen.example.com");
    expect(normalizeAuthBaseUrl("http://localhost:3000/")).toBe("http://localhost:3000");
  });

  it("adds https scheme when missing and falls back for empty", () => {
    expect(normalizeAuthBaseUrl("engen.example.com")).toBe("https://engen.example.com");
    expect(normalizeAuthBaseUrl("")).toBe("http://localhost:3000");
    expect(normalizeAuthBaseUrl(undefined)).toBe("http://localhost:3000");
  });

  it("resolves rpID from hostname without path or port noise for https default", () => {
    expect(resolvePasskeyRpID("https://engen.example.com/")).toBe("engen.example.com");
    expect(resolvePasskeyRpID("http://localhost:3000")).toBe("localhost");
    expect(resolvePasskeyRpID(undefined)).toBe("localhost");
  });

  it("resolves WebAuthn origin as scheme+host+port (no path or trailing slash)", () => {
    expect(resolvePasskeyOrigin("https://engen.example.com/app/")).toBe("https://engen.example.com");
    expect(resolvePasskeyOrigin("https://engen.example.com/")).toBe("https://engen.example.com");
    expect(resolvePasskeyOrigin("http://localhost:3000/")).toBe("http://localhost:3000");
  });

  it("uses preferred residentKey/userVerification and omits authenticatorAttachment", () => {
    const selection = passkeyAuthenticatorSelection();
    expect(selection).toEqual({
      residentKey: "preferred",
      userVerification: "preferred",
    });
    expect("authenticatorAttachment" in selection).toBe(false);
  });

  it("buildPasskeyPluginOptions prefers BETTER_AUTH_URL and keeps Bitwarden-friendly selection", () => {
    const opts = buildPasskeyPluginOptions({
      BETTER_AUTH_URL: "https://notebook.example.com/",
      NEXT_PUBLIC_APP_URL: "https://ignored.example.com/",
    });
    expect(opts.rpID).toBe("notebook.example.com");
    expect(opts.origin).toBe("https://notebook.example.com");
    expect(opts.rpName).toBe("Engineering Notebook");
    expect(opts.authenticatorSelection).toEqual({
      residentKey: "preferred",
      userVerification: "preferred",
    });
    expect(
      Object.prototype.hasOwnProperty.call(opts.authenticatorSelection, "authenticatorAttachment")
    ).toBe(false);
  });
});
