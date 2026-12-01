import { describe, it, expect } from "vitest";
import { assertSafeOutboundUrl } from "../src/ai/outboundUrl.js";

describe("assertSafeOutboundUrl (#47 S7)", () => {
  it("allows https provider hosts", () => {
    expect(assertSafeOutboundUrl("https://api.openai.com/v1").hostname).toBe("api.openai.com");
  });

  it("rejects http by default", () => {
    expect(() => assertSafeOutboundUrl("http://api.openai.com")).toThrow(/https/);
  });

  it("rejects localhost and link-local / private IPs", () => {
    expect(() => assertSafeOutboundUrl("https://localhost/v1")).toThrow();
    expect(() => assertSafeOutboundUrl("https://127.0.0.1/v1")).toThrow();
    expect(() => assertSafeOutboundUrl("https://169.254.169.254/")).toThrow();
    expect(() => assertSafeOutboundUrl("https://10.0.0.5/")).toThrow();
    expect(() => assertSafeOutboundUrl("https://192.168.1.1/")).toThrow();
  });

  it("rejects credentials in URL", () => {
    expect(() => assertSafeOutboundUrl("https://user:pass@api.openai.com")).toThrow(/credentials/);
  });
});
