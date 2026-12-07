import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { normalizeEmail } from "@engineering-notebook/shared";
import { getDocumentStore } from "../db/documentStore.js";
import { checkRateLimit, rateLimitReply } from "../http/rateLimit.js";
import type { NotificationPort } from "./notificationPort.js";

export const emailCategories = ["orgInvites", "commentMentions"] as const;
export type EmailCategory = (typeof emailCategories)[number];
export type EmailPreferences = Record<EmailCategory, boolean>;

function hash(value: string) { return createHash("sha256").update(value).digest("hex"); }
function preferencePath(email: string) { return `emailPreference/${hash(normalizeEmail(email))}`; }
function generationKey(category: EmailCategory) { return `${category}Generation`; }
function tokenPath(token: string) { return `emailUnsubscribeToken/${hash(token)}`; }
function isToken(token: unknown): token is string { return typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token); }

export async function getEmailPreferences(email: string): Promise<EmailPreferences> {
  const value = await getDocumentStore().get(preferencePath(email));
  return { orgInvites: value?.orgInvites !== false, commentMentions: value?.commentMentions !== false };
}

export async function setEmailPreference(email: string, category: EmailCategory, enabled: boolean) {
  await getDocumentStore().set(preferencePath(email), {
    [category]: enabled,
    ...(enabled ? { [generationKey(category)]: randomBytes(16).toString("hex") } : {}),
  }, { merge: true });
}

export async function createUnsubscribeToken(email: string, category: EmailCategory): Promise<string> {
  const store = getDocumentStore();
  const prefPath = preferencePath(email);
  const preference = await store.get(prefPath);
  const token = randomBytes(32).toString("base64url");
  await store.set(tokenPath(token), {
    preferenceId: prefPath.slice("emailPreference/".length), category,
    generation: preference?.[generationKey(category)] ?? null,
  });
  return token;
}

type TokenRecord = { preferenceId: string; category: EmailCategory; generation: string | null };
function validRecord(value: Record<string, unknown> | null): value is Record<string, unknown> & TokenRecord {
  return Boolean(value && typeof value.preferenceId === "string" && /^[a-f0-9]{64}$/.test(value.preferenceId) &&
    emailCategories.includes(value.category as EmailCategory) && (value.generation === null || typeof value.generation === "string"));
}

export async function inspectUnsubscribeToken(token: unknown): Promise<EmailCategory | null> {
  if (!isToken(token)) return null;
  const store = getDocumentStore();
  const data = await store.get(tokenPath(token));
  if (!validRecord(data)) return null;
  const preference = await store.get(`emailPreference/${data.preferenceId}`);
  return (preference?.[generationKey(data.category)] ?? null) === data.generation ? data.category : null;
}

export async function consumeUnsubscribeToken(token: unknown): Promise<EmailCategory | null> {
  if (!isToken(token)) return null;
  return getDocumentStore().runTransaction(async (tx) => {
    const recordPath = tokenPath(token);
    const data = await tx.get(recordPath);
    if (!validRecord(data)) return null;
    const prefPath = `emailPreference/${data.preferenceId}`;
    const preference = await tx.get(prefPath);
    if ((preference?.[generationKey(data.category)] ?? null) !== data.generation) return null;
    tx.set(prefPath, { [data.category]: false }, { merge: true });
    return data.category;
  });
}

export async function registerUnsubscribeRoutes(app: FastifyInstance, notifications?: NotificationPort) {
  const schema = { body: { type: "object", required: ["token"], properties: { token: { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" } }, additionalProperties: false } };
  app.post("/email/unsubscribe/inspect", { schema }, async (request, reply) => {
    reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer");
    const category = await inspectUnsubscribeToken((request.body as { token: string }).token);
    if (!category) return reply.code(400).send({ error: "Invalid unsubscribe link" });
    return { category };
  });
  app.post("/email/unsubscribe", { schema }, async (request, reply) => {
    reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer");
    const category = await consumeUnsubscribeToken((request.body as { token: string }).token);
    if (!category) return reply.code(400).send({ error: "Invalid unsubscribe link" });
    return { ok: true, category };
  });
  app.post("/email/unsubscribe/resend", { schema: { body: { type: "object", required: ["email", "category"], properties: { email: { type: "string", format: "email", maxLength: 320 }, category: { type: "string", enum: emailCategories } }, additionalProperties: false } } }, async (request, reply) => {
    const { email, category } = request.body as { email: string; category: EmailCategory };
    const ipLimit = checkRateLimit(`unsubscribe-resend:ip:${request.ip}`, { windowMs: 60 * 60 * 1000, max: 5 });
    if (!ipLimit.ok) return rateLimitReply(reply, ipLimit);
    const emailLimit = checkRateLimit(`unsubscribe-resend:email:${hash(normalizeEmail(email))}`, { windowMs: 60 * 60 * 1000, max: 3 });
    if (!emailLimit.ok) return rateLimitReply(reply, emailLimit);
    if (!notifications) return reply.code(503).send({ error: "Email unavailable" });
    const site = (process.env.PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");
    const link = `${site}/unsubscribe#token=${await createUnsubscribeToken(email, category)}`;
    try { await notifications.send({ to: normalizeEmail(email), subject: "Your email preferences link", text: `Use this link to change your ${category === "orgInvites" ? "organization invitation" : "comment mention"} email preference:\n${link}\n` }); }
    catch { request.log.warn("unsubscribe link resend failed"); return reply.code(502).send({ error: "Could not send email" }); }
    return { ok: true };
  });
}
