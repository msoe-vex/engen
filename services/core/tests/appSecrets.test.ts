import { describe, expect, it } from "vitest";
import { loadAppSecretsFromEnv } from "@engineering-notebook/shared";

describe("loadAppSecretsFromEnv", () => {
  it("is a no-op when APP_SECRETS_JSON is missing or empty", () => {
    const env: NodeJS.ProcessEnv = { INTERNAL_SERVICE_SECRET: "local" };
    loadAppSecretsFromEnv(env);
    expect(env.INTERNAL_SERVICE_SECRET).toBe("local");
    expect(env.BETTER_AUTH_SECRET).toBeUndefined();

    env.APP_SECRETS_JSON = "   ";
    loadAppSecretsFromEnv(env);
    expect(env.BETTER_AUTH_SECRET).toBeUndefined();
  });

  it("expands JSON keys into env when unset", () => {
    const env: NodeJS.ProcessEnv = {
      APP_SECRETS_JSON: JSON.stringify({
        INTERNAL_SERVICE_SECRET: "from-json",
        BETTER_AUTH_SECRET: "auth-from-json",
        RESEND_API_KEY: "re_xxx",
      }),
    };
    loadAppSecretsFromEnv(env);
    expect(env.INTERNAL_SERVICE_SECRET).toBe("from-json");
    expect(env.BETTER_AUTH_SECRET).toBe("auth-from-json");
    expect(env.RESEND_API_KEY).toBe("re_xxx");
  });

  it("does not overwrite non-empty existing env", () => {
    const env: NodeJS.ProcessEnv = {
      INTERNAL_SERVICE_SECRET: "compose-wins",
      APP_SECRETS_JSON: JSON.stringify({
        INTERNAL_SERVICE_SECRET: "from-json",
        BETTER_AUTH_SECRET: "auth-from-json",
      }),
    };
    loadAppSecretsFromEnv(env);
    expect(env.INTERNAL_SERVICE_SECRET).toBe("compose-wins");
    expect(env.BETTER_AUTH_SECRET).toBe("auth-from-json");
  });

  it("skips empty JSON string values", () => {
    const env: NodeJS.ProcessEnv = {
      APP_SECRETS_JSON: JSON.stringify({
        INTERNAL_SERVICE_SECRET: "ok",
        GOOGLE_CLIENT_SECRET: "",
      }),
    };
    loadAppSecretsFromEnv(env);
    expect(env.INTERNAL_SERVICE_SECRET).toBe("ok");
    expect(env.GOOGLE_CLIENT_SECRET).toBeUndefined();
  });

  it("throws on invalid JSON or non-object", () => {
    expect(() =>
      loadAppSecretsFromEnv({ APP_SECRETS_JSON: "{not-json" })
    ).toThrow(/not valid JSON/);
    expect(() =>
      loadAppSecretsFromEnv({ APP_SECRETS_JSON: '["x"]' })
    ).toThrow(/JSON object/);
  });
});
