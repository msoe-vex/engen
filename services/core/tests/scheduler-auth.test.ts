import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OAuth2Client } from "google-auth-library";
import { assertInternalOrSchedulerOidc } from "../src/http/pubsubPushAuth.js";

async function check(headers: Record<string, string>) {
  let result: unknown = null;
  const reply = { code: (status: number) => ({ send: (body: unknown) => (result = { status, ...(body as object) }) }) };
  await assertInternalOrSchedulerOidc({ headers }, reply);
  return result;
}

beforeEach(() => {
  vi.stubEnv("INTERNAL_SERVICE_SECRET", "secret");
  vi.stubEnv("SCHEDULER_SERVICE_ACCOUNT", "scheduler@example.com");
  vi.stubEnv("SCHEDULER_OIDC_AUDIENCE", "engen-core-scheduler");
  vi.stubEnv("PUBSUB_PUSH_SERVICE_ACCOUNT", "push@example.com");
  vi.spyOn(OAuth2Client.prototype, "verifyIdToken").mockImplementation((async ({ idToken, audience }: { idToken: string; audience: string }) => {
    if (idToken === "bad" || audience !== "engen-core-scheduler") throw new Error("invalid");
    return { getPayload: () => ({ email: `${idToken}@example.com` }) };
  }) as never);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("scheduler authentication", () => {
  it("accepts the scheduler identity or the internal secret", async () => {
    expect(await check({ authorization: "Bearer scheduler" })).toBeNull();
    expect(await check({ "x-internal-secret": "secret" })).toBeNull();
  });

  it("rejects missing, invalid, foreign, and unconfigured credentials", async () => {
    expect(await check({})).toMatchObject({ status: 403 });
    expect(await check({ authorization: "Bearer bad" })).toMatchObject({ code: "scheduler_oidc_invalid" });
    expect(await check({ authorization: "Bearer push" })).toMatchObject({ code: "scheduler_oidc_sa_mismatch" });
    vi.stubEnv("SCHEDULER_SERVICE_ACCOUNT", "");
    expect(await check({ authorization: "Bearer scheduler" })).toMatchObject({ code: "scheduler_oidc_unconfigured" });
  });
});
