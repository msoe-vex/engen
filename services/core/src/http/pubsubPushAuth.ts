import { OAuth2Client } from "google-auth-library";
import type { FastifyRequest } from "fastify";
import {
  allowInsecureInternal,
  assertInternalSecret,
  internalSecretConfigured,
} from "./internalAuth.js";

type ReplyLike = {
  code: (n: number) => { send: (b: unknown) => unknown };
};

const oauth = new OAuth2Client();

function bearerToken(request: { headers: Record<string, unknown> }): string {
  const raw = request.headers.authorization;
  const v = typeof raw === "string" ? raw : Array.isArray(raw) ? String(raw[0] || "") : "";
  const m = /^Bearer\s+(.+)$/i.exec(v.trim());
  return m?.[1]?.trim() || "";
}

/**
 * Auth for Pub/Sub → Core dead-letter push (#47 S8).
 * Accepts either `X-Internal-Secret` (workers/tests) or a Google OIDC token for the
 * configured Pub/Sub push service account (Cloud Run push).
 */
export async function assertInternalOrPubSubPush(
  request: FastifyRequest | { headers: Record<string, unknown> },
  reply: ReplyLike
): Promise<unknown | null> {
  const headers = (request as { headers: Record<string, unknown> }).headers;

  // Prefer shared secret when provided (unit tests / manual ops).
  if (headerHasInternalSecret(headers) || !bearerToken({ headers })) {
    return assertInternalSecret(request as FastifyRequest, reply);
  }

  const expectedSa = process.env.PUBSUB_PUSH_SERVICE_ACCOUNT?.trim() || "";
  const audience =
    process.env.PUBSUB_OIDC_AUDIENCE?.trim() ||
    process.env.CORE_PUBLIC_URL?.trim() ||
    "";

  if (!expectedSa || !audience) {
    if (allowInsecureInternal() && !internalSecretConfigured()) return null;
    return reply.code(403).send({
      error: "forbidden",
      code: "pubsub_oidc_unconfigured",
    });
  }

  const token = bearerToken({ headers });
  try {
    const ticket = await oauth.verifyIdToken({ idToken: token, audience });
    const email = ticket.getPayload()?.email || "";
    if (email !== expectedSa) {
      return reply.code(403).send({
        error: "forbidden",
        code: "pubsub_oidc_sa_mismatch",
      });
    }
    return null;
  } catch {
    return reply.code(403).send({
      error: "forbidden",
      code: "pubsub_oidc_invalid",
    });
  }
}

function headerHasInternalSecret(headers: Record<string, unknown>): boolean {
  const raw = headers["x-internal-secret"];
  return Boolean(typeof raw === "string" ? raw : Array.isArray(raw) ? raw[0] : "");
}
