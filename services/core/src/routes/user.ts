import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import {
  gcsKeys,
  normalizeEmail,
  profilePath,
  type SecondaryEmail,
  type UserPreferences,
  type UserProfile,
} from "@engineering-notebook/shared";
import { getDocumentStore } from "../db/documentStore.js";
import { omitUndefined } from "../db/sanitize.js";
import { getUser } from "../http/authPlugin.js";
import {
  limitPrimaryEmailResend,
  limitSecondaryEmailSend,
  rateLimitReply,
} from "../http/rateLimit.js";
import {
  secondaryEmailSchema,
  secondaryEmailVerifySchema,
  profilePatchSchema,
  profileBootstrapSchema,
  emailPreferencesSchema,
} from "../http/validate.js";
import type { NotificationPort } from "../notifications/notificationPort.js";
import { emailCategories, getEmailPreferences, setEmailPreference, type EmailCategory } from "../notifications/emailPreferences.js";
import type { StoragePort } from "../storage/storagePort.js";
import {
  cascadeDeleteUser,
  claimEmail,
  listSoleOwnedOrgIds,
  PROFILE_AVATAR_ID,
  releaseEmailClaim,
  type HttpishError,
} from "./cascades.js";
import { safeDeleteObject } from "./orgHelpers.js";

function publicSecondaryEmails(list: SecondaryEmail[] | undefined) {
  return (list || []).map(({ email, verified, verifiedAt, addedAt }) => ({
    email,
    verified,
    verifiedAt,
    addedAt,
  }));
}

function sanitizePreferences(raw: unknown): UserPreferences | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const body = raw as Record<string, unknown>;
  const prefs: UserPreferences = {};
  if (body.theme === "light" || body.theme === "dark" || body.theme === "system") {
    prefs.theme = body.theme;
  }
  if (Array.isArray(body.defaultAuthors)) {
    prefs.defaultAuthors = body.defaultAuthors
      .filter((a): a is string => typeof a === "string")
      .map((a) => a.trim())
      .filter(Boolean)
      .slice(0, 64);
  }
  if (body.genai && typeof body.genai === "object") {
    const g = body.genai as Record<string, unknown>;
    // Never accept API keys from the client into Firestore.
    prefs.genai = omitUndefined({
      enabled: typeof g.enabled === "boolean" ? g.enabled : undefined,
      provider: typeof g.provider === "string" ? g.provider : undefined,
      models:
        g.models && typeof g.models === "object" && !Array.isArray(g.models)
          ? Object.fromEntries(
              Object.entries(g.models as Record<string, unknown>).filter(
                ([, v]) => typeof v === "string"
              ) as [string, string][]
            )
          : undefined,
      baseUrls:
        g.baseUrls && typeof g.baseUrls === "object" && !Array.isArray(g.baseUrls)
          ? Object.fromEntries(
              Object.entries(g.baseUrls as Record<string, unknown>).filter(
                ([, v]) => typeof v === "string"
              ) as [string, string][]
            )
          : undefined,
    });
  }
  if (typeof body.lastOrgId === "string") prefs.lastOrgId = body.lastOrgId;
  if (body.explorerSort && typeof body.explorerSort === "object") {
    const s = body.explorerSort as Record<string, unknown>;
    if (
      (s.by === "date" || s.by === "title" || s.by === "order") &&
      (s.direction === "asc" || s.direction === "desc")
    ) {
      prefs.explorerSort = { by: s.by, direction: s.direction };
    }
  }
  return prefs;
}

export async function registerUserRoutes(
  app: FastifyInstance,
  notifications: NotificationPort,
  storage?: StoragePort
) {
  const store = () => getDocumentStore();
  const sendVerification = async (email: string, token: string) => {
    const site = (process.env.PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");
    await notifications.send({ to: email, template: "secondary_email_verify", data: { verifyUrl: `${site}/account#token=${encodeURIComponent(token)}`, siteUrl: site } });
  };

  app.get("/user/me/email-preferences", async (request, reply) => {
    const user = getUser(request);
    if (!user.email || !user.emailVerified) return reply.code(403).send({ error: "A verified email address is required" });
    return getEmailPreferences(user.email);
  });
  app.patch("/user/me/email-preferences", { schema: { body: emailPreferencesSchema } }, async (request, reply) => {
    const user = getUser(request);
    if (!user.email || !user.emailVerified) return reply.code(403).send({ error: "A verified email address is required" });
    const body = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body) || !Object.keys(body).length || Object.entries(body).some(([key, value]) => !emailCategories.includes(key as EmailCategory) || typeof value !== "boolean")) {
      return reply.code(400).send({ error: "Invalid email preferences" });
    }
    for (const [category, enabled] of Object.entries(body)) await setEmailPreference(user.email, category as EmailCategory, enabled as boolean);
    return getEmailPreferences(user.email);
  });

  app.post("/user/me/bootstrap", { schema: { body: profileBootstrapSchema }, preValidation: async (request) => { request.body ??= {}; } }, async (request) => {
    const user = getUser(request);
    const body = (request.body as { displayName?: string } | undefined) ?? {};
    const displayName = body.displayName?.trim() || user.displayName;
    const path = profilePath(user.uid);
    const existing = (await store().get(path)) as UserProfile | null;
    const ts = new Date().toISOString();
    if (existing) {
      const updates: Partial<UserProfile> = {};
      if (displayName && !existing.displayName) {
        updates.displayName = displayName;
        existing.displayName = displayName;
      }
      if (user.email && !existing.email) {
        updates.email = user.email;
        existing.email = user.email;
      }
      if (Object.keys(updates).length > 0) {
        await store().set(path, { ...existing, ...updates, updatedAt: ts }, { merge: true });
      }
      return existing;
    }
    const serviceAdminUid = process.env.SERVICE_ADMIN_UID;
    const isAdmin =
      (serviceAdminUid && user.uid === serviceAdminUid) || user.uid === "service-admin";
    const profile = omitUndefined({
      uid: user.uid,
      email: user.email,
      displayName,
      platformRole: isAdmin ? ("service_admin" as const) : undefined,
      grants: {},
      preferences: {},
      createdAt: ts,
      updatedAt: ts,
    }) as UserProfile;
    await store().set(path, profile as unknown as Record<string, unknown>);
    if (profile.email) {
      try {
        await claimEmail(profile.email, user.uid, "primary");
      } catch {
        // Best-effort claim on bootstrap; conflicts surface on secondary-email add.
      }
    }
    return profile;
  });

  app.get("/user/me", async (request, reply) => {
    const user = getUser(request);
    const profile = (await store().get(profilePath(user.uid))) as UserProfile | null;
    if (!profile) {
      return reply.code(404).send({ error: "bootstrap required" });
    }
    return {
      ...profile,
      secondaryEmails: publicSecondaryEmails(profile.secondaryEmails),
    };
  });

  /**
   * Rate-limit gate for primary email verification resend (IdP/Better Auth still sends the mail).
   */
  app.post("/user/me/verification/resend-gate", async (request, reply) => {
    const user = getUser(request);
    const limited = limitPrimaryEmailResend(user.uid);
    if (!limited.ok) return rateLimitReply(reply, limited);
    return { ok: true, cooldownSec: 60 };
  });

  app.post("/user/me/secondary-emails", { schema: { body: secondaryEmailSchema }, preValidation: async (request) => {
    const body = request.body;
    if (body && typeof body === "object" && "email" in body && typeof body.email === "string") body.email = body.email.trim();
  } }, async (request, reply) => {
    const user = getUser(request);
    const limited = limitSecondaryEmailSend(user.uid);
    if (!limited.ok) return rateLimitReply(reply, limited);
    const path = profilePath(user.uid);
    const profile = (await store().get(path)) as UserProfile | null;
    if (!profile) return reply.code(404).send({ error: "bootstrap required" });
    const body = request.body as { email: string };
    const email = normalizeEmail(body.email);
    const primary = normalizeEmail(user.email || profile.email || "");
    if (email === primary) {
      return reply.code(400).send({ error: "email is already your primary" });
    }
    const existing = profile.secondaryEmails || [];
    if (existing.some((e) => e.email === email)) {
      return reply.code(400).send({ error: "email already added" });
    }
    try {
      await claimEmail(email, user.uid, "secondary");
    } catch (err) {
      const e = err as HttpishError;
      if (e.statusCode === 409 || e.code === "email_taken") {
        return reply.code(409).send({ error: "email_taken" });
      }
      throw err;
    }
    const verifyToken = randomUUID();
    const entry: SecondaryEmail = {
      email,
      verified: false,
      verifyToken,
      verifyExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      addedAt: new Date().toISOString(),
    };
    const next = [...existing, entry];
    await store().set(
      path,
      { ...profile, secondaryEmails: next, updatedAt: new Date().toISOString() } as unknown as Record<
        string,
        unknown
      >,
      { merge: true }
    );
    try {
      await sendVerification(email, verifyToken);
    } catch (err) {
      request.log.warn({ err }, "secondary email verify send failed");
    }
    return { secondaryEmails: publicSecondaryEmails(next) };
  });

  app.post("/user/me/secondary-emails/resend", { schema: { body: secondaryEmailSchema } }, async (request, reply) => {
    const user = getUser(request);
    const limited = limitSecondaryEmailSend(user.uid);
    if (!limited.ok) return rateLimitReply(reply, limited);
    const path = profilePath(user.uid);
    const profile = (await store().get(path)) as UserProfile | null;
    if (!profile) return reply.code(404).send({ error: "bootstrap required" });
    const email = normalizeEmail((request.body as { email: string }).email);
    const list = profile.secondaryEmails || [];
    const index = list.findIndex((entry) => entry.email === email && !entry.verified);
    if (index < 0) return reply.code(404).send({ error: "unverified email not found" });
    const token = randomUUID();
    const next = list.map((entry, i) => i === index ? { ...entry, verifyToken: token, verifyExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() } : entry);
    await store().set(path, { ...profile, secondaryEmails: next, updatedAt: new Date().toISOString() }, { merge: true });
    try { await sendVerification(email, token); }
    catch (err) { request.log.warn({ err }, "secondary email verify send failed"); return reply.code(502).send({ error: "Could not send verification email" }); }
    return { ok: true };
  });

  app.post("/user/me/secondary-emails/verify", { schema: { body: secondaryEmailVerifySchema } }, async (request, reply) => {
    const user = getUser(request);
    const path = profilePath(user.uid);
    const profile = (await store().get(path)) as UserProfile | null;
    if (!profile) return reply.code(404).send({ error: "bootstrap required" });
    const body = request.body as { token: string };
    const token = body.token;
    const list = profile.secondaryEmails || [];
    const idx = list.findIndex((e) => e.verifyToken === token);
    if (idx < 0) return reply.code(404).send({ error: "invalid token" });
    if (!list[idx].verifyExpiresAt || list[idx].verifyExpiresAt! <= new Date().toISOString()) return reply.code(410).send({ error: "Verification link expired. Request a new link in your account." });
    try {
      await claimEmail(list[idx].email, user.uid, "secondary");
    } catch (err) {
      const e = err as HttpishError;
      if (e.statusCode === 409 || e.code === "email_taken") {
        return reply.code(409).send({ error: "email_taken" });
      }
      throw err;
    }
    const next = list.map((e, i) =>
      i === idx
        ? {
            ...e,
            verified: true,
            verifiedAt: new Date().toISOString(),
            verifyToken: undefined,
            verifyExpiresAt: undefined,
          }
        : e
    );
    await store().set(
      path,
      { ...profile, secondaryEmails: next, updatedAt: new Date().toISOString() } as unknown as Record<
        string,
        unknown
      >,
      { merge: true }
    );
    return { secondaryEmails: publicSecondaryEmails(next) };
  });

  app.delete("/user/me/secondary-emails/:email", async (request, reply) => {
    const user = getUser(request);
    const path = profilePath(user.uid);
    const profile = (await store().get(path)) as UserProfile | null;
    if (!profile) return reply.code(404).send({ error: "bootstrap required" });
    const email = normalizeEmail(
      decodeURIComponent((request.params as { email: string }).email)
    );
    const next = (profile.secondaryEmails || []).filter((e) => e.email !== email);
    await store().set(
      path,
      { ...profile, secondaryEmails: next, updatedAt: new Date().toISOString() } as unknown as Record<
        string,
        unknown
      >,
      { merge: true }
    );
    await releaseEmailClaim(email, user.uid);
    return { secondaryEmails: publicSecondaryEmails(next) };
  });

  app.patch("/user/me", { schema: { body: profilePatchSchema } }, async (request, reply) => {
    const user = getUser(request);
    const path = profilePath(user.uid);
    const existing = (await store().get(path)) as UserProfile | null;
    if (!existing) {
      return reply.code(404).send({ error: "bootstrap required" });
    }
    const body = (request.body ?? {}) as {
      displayName?: string;
      /** Set/clear default avatar marker; does not mutate org member overrides. */
      imageAssetId?: string | null;
      preferences?: unknown;
    };
    const patch: Record<string, unknown> = { updatedAt: new Date().toISOString() };
    if (typeof body.displayName === "string") {
      patch.displayName = body.displayName.trim() || undefined;
    }
    if (body.imageAssetId !== undefined) {
      patch.imageAssetId = body.imageAssetId || null;
    }
    if (body.preferences !== undefined) {
      const next = sanitizePreferences(body.preferences);
      patch.preferences = omitUndefined({
        ...(existing.preferences || {}),
        ...(next || {}),
        genai:
          next?.genai !== undefined
            ? { ...(existing.preferences?.genai || {}), ...next.genai }
            : existing.preferences?.genai,
      });
    }
    const merged = omitUndefined({ ...existing, ...patch }) as UserProfile;
    // Full replace when clearing imageAssetId so merge:true cannot leave the old key.
    const clearingImage = body.imageAssetId === null;
    if (clearingImage) {
      delete (merged as { imageAssetId?: string }).imageAssetId;
    }
    await store().set(path, merged as unknown as Record<string, unknown>, {
      merge: !clearingImage,
    });
    return merged;
  });

  /** Upload account default avatar (independent of org member photos). */
  app.put("/user/me/avatar", { config: { rawBody: true } }, async (request, reply) => {
    if (!storage) return reply.code(503).send({ error: "storage unavailable" });
    const user = getUser(request);
    const path = profilePath(user.uid);
    const existing = (await store().get(path)) as UserProfile | null;
    if (!existing) return reply.code(404).send({ error: "bootstrap required" });
    const contentType =
      (typeof request.headers["content-type"] === "string"
        ? request.headers["content-type"].split(";")[0].trim()
        : null) || "image/jpeg";
    if (!contentType.startsWith("image/")) {
      return reply.code(400).send({ error: "image content-type required" });
    }
    const key = gcsKeys.profileAvatar(user.uid);
    const body = request.body as NodeJS.ReadableStream | Uint8Array | Buffer | undefined;
    let byteSize: number;
    if (body && typeof (body as NodeJS.ReadableStream).pipe === "function") {
      const result = await storage.putObjectStream(
        key,
        body as import("node:stream").Readable,
        contentType
      );
      byteSize = result.byteSize;
    } else if (body instanceof Uint8Array || Buffer.isBuffer(body)) {
      const data = Buffer.from(body);
      await storage.putObject(key, data, contentType);
      byteSize = data.byteLength;
    } else {
      return reply.code(400).send({ error: "expected binary body stream" });
    }
    const updated = omitUndefined({
      ...existing,
      imageAssetId: PROFILE_AVATAR_ID,
      updatedAt: new Date().toISOString(),
    }) as UserProfile;
    await store().set(path, updated as unknown as Record<string, unknown>, { merge: true });
    return { ok: true, byteSize, imageAssetId: PROFILE_AVATAR_ID };
  });

  app.get("/user/me/avatar/url", async (request, reply) => {
    if (!storage) return reply.code(503).send({ error: "storage unavailable" });
    const user = getUser(request);
    const profile = (await store().get(profilePath(user.uid))) as UserProfile | null;
    if (!profile?.imageAssetId) return reply.code(404).send({ error: "not found" });
    const url = await storage.getSignedUrl(gcsKeys.profileAvatar(user.uid), "read");
    return { url, imageAssetId: profile.imageAssetId };
  });

  app.delete("/user/me/avatar", async (request, reply) => {
    if (!storage) return reply.code(503).send({ error: "storage unavailable" });
    const user = getUser(request);
    const path = profilePath(user.uid);
    const existing = (await store().get(path)) as UserProfile | null;
    if (!existing) return reply.code(404).send({ error: "bootstrap required" });
    await safeDeleteObject(storage, gcsKeys.profileAvatar(user.uid));
    const { imageAssetId: _drop, ...rest } = existing;
    await store().set(
      path,
      { ...rest, updatedAt: new Date().toISOString() } as unknown as Record<string, unknown>,
      { merge: false }
    );
    return { ok: true };
  });

  /**
   * Self-service account delete (#48 P1). Removes Core profile/memberships/email claims.
   * Website must then delete Better Auth sessions/accounts (`DELETE /api/account`).
   * Refuses when the caller is the sole owner of any organization.
   */
  app.delete("/user/me", async (request, reply) => {
    const user = getUser(request);
    const soleOwned = await listSoleOwnedOrgIds(user.uid);
    if (soleOwned.length > 0) {
      return reply.code(409).send({
        error: "sole_owner",
        message:
          "Transfer ownership or delete organizations you solely own before deleting your account.",
        orgIds: soleOwned,
      });
    }
    await cascadeDeleteUser(user.uid, storage ?? null);
    return { status: "deleted", uid: user.uid };
  });
}
