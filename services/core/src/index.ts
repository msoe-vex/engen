import Fastify from "fastify";
import cors from "@fastify/cors";
import {
  loadAppSecretsFromEnv,
  MAX_UPLOAD_BYTES,
} from "@engineering-notebook/shared";
import { BetterAuthAdapter } from "./auth/betterAuthAdapter.js";
import { initFirestore } from "./db/firestore.js";
import { createStorage } from "./storage/gcsStorage.js";
import { createAuthGuard } from "./http/authPlugin.js";
import {
  assertInternalSecretBootConfig,
} from "./http/internalAuth.js";
import { limitAuthIp, rateLimitReply } from "./http/rateLimit.js";
import {
  observeResponse,
  startMetricsPersistence,
} from "./metrics/store.js";
import { createNotificationPort } from "./notifications/notificationPort.js";
import { registerOrgRoutes } from "./routes/org.js";
import { registerAdminRoutes } from "./routes/admin.js";
import { registerUserRoutes } from "./routes/user.js";
import { registerUnsubscribeRoutes } from "./notifications/emailPreferences.js";
import { registerAiRoutes, registerInternalAiRoutes } from "./routes/ai.js";
import { registerInternalCompileRoutes } from "./routes/internalCompile.js";
import { registerInternalBackupRoutes } from "./routes/internalBackup.js";
import { registerInternalServiceRoutes } from "./routes/internalService.js";
import { registerInternalJobRoutes } from "./routes/internalJobs.js";
import { registerInternalMetadataRoutes } from "./routes/internalMetadata.js";
import { registerJudgeInternalRoutes, registerJudgeUserRoutes } from "./routes/judge.js";
import { registerPublicRoutes } from "./routes/public.js";
import { coreLogRedaction } from "./http/logRedaction.js";
import { registerRequestValidation } from "./http/validate.js";
import { registerBinaryParsers } from "./http/binaryParser.js";

loadAppSecretsFromEnv();

/** Default 64 MiB — assets, logos, and compiled PDF exports share this Fastify limit. */
const bodyLimit = Number(process.env.BODY_LIMIT_BYTES || MAX_UPLOAD_BYTES);
if (!Number.isSafeInteger(bodyLimit) || bodyLimit <= 0) throw new Error("BODY_LIMIT_BYTES must be a positive integer");
const app = Fastify({
  ajv: { customOptions: { coerceTypes: false } },
  logger: {
    redact: coreLogRedaction,
  },
  bodyLimit,
});

registerRequestValidation(app);

assertInternalSecretBootConfig(app.log);

/** Browser client (website :3000) calls this API cross-origin with Authorization. */
const corsOrigin = process.env.CORS_ORIGIN?.trim();
const isProd = process.env.NODE_ENV === "production";
if (isProd && !corsOrigin) {
  app.log.warn(
    "[core] CORS_ORIGIN unset in production — defaulting to deny-all browser origins (set comma-separated allowlist)"
  );
}
await app.register(cors, {
  origin: corsOrigin
    ? corsOrigin.split(",").map((s) => s.trim()).filter(Boolean)
    : isProd
      ? false
      : true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: [
    "Authorization",
    "Content-Type",
    "Accept",
    "X-Internal-Secret",
    "X-Rubric-Name",
  ],
});

const auth = new BetterAuthAdapter();
const requireAuth = createAuthGuard(auth);
const notifications = createNotificationPort();

await initFirestore();
const storage = await createStorage();

app.addHook("onRequest", async (request) => {
  (request as { _start?: number })._start = Date.now();
});

app.addHook("onSend", async (_request, reply, payload) => {
  reply.header("x-content-type-options", "nosniff");
  reply.header("x-frame-options", "DENY");
  reply.header("referrer-policy", "no-referrer");
  reply.header("permissions-policy", "camera=(), microphone=(), geolocation=()");
  if (!reply.getHeader("cache-control")) {
    reply.header("cache-control", "no-store");
  }
  return payload;
});

app.addHook("onResponse", observeResponse);

app.setErrorHandler(async (error, _request, reply) => {
  const err = error as Error & { statusCode?: number; code?: string };
  const status = err.statusCode ?? 500;
  if (status === 403) {
    return reply.code(403).send({ error: "forbidden", code: err.code });
  }
  if (status === 401) {
    return reply.code(401).send({ error: "unauthorized", code: err.code });
  }
  if (status >= 500) {
    app.log.error(error);
    return reply.code(status).send({ error: "internal error" });
  }
  return reply.code(status).send({ error: err.message || "request error", code: err.code });
});

app.get("/health", async () => ({ status: "ok", service: "core" }));

app.get("/auth/session", async (request, reply) => {
  const ip = request.ip || "unknown";
  const limited = limitAuthIp(ip);
  if (!limited.ok) return rateLimitReply(reply, limited);
  const header = request.headers.authorization;
  const token = typeof header === "string" ? header.replace(/^Bearer\s+/i, "") : "";
  if (!token) return reply.code(401).send({ error: "missing token" });
  return auth.verifySession(token);
});

// Raw binary bodies are bounded while streaming to storage.
registerBinaryParsers(app, bodyLimit);

app.register(async (scoped) => {
  scoped.addHook("preHandler", requireAuth);
  await registerUserRoutes(scoped, notifications, storage);
  await registerOrgRoutes(scoped, storage, notifications);
  await registerJudgeUserRoutes(scoped, storage);
  await registerAiRoutes(scoped);
  await registerAdminRoutes(scoped, undefined, storage);
});

await registerUnsubscribeRoutes(app, notifications);
await registerPublicRoutes(app, storage);
await registerInternalJobRoutes(app);
await registerInternalMetadataRoutes(app);
await registerInternalCompileRoutes(app, storage);
await registerInternalBackupRoutes(app, storage);
await registerJudgeInternalRoutes(app, storage);

await registerInternalServiceRoutes(app, auth, storage, notifications);
await registerInternalAiRoutes(app);

startMetricsPersistence();

const { jobDispatch } = await import("./routes/orgHelpers.js");
if (jobDispatch.usesOutbox) {
  const { reconcileDispatchOutbox } = await import("./jobs/dispatchOutbox.js");
  setInterval(() => {
    void reconcileDispatchOutbox(jobDispatch).catch((error) => app.log.warn(error));
  }, 30_000).unref();
}

const port = Number(process.env.PORT || 8080);
await app.listen({ port, host: "0.0.0.0" });
