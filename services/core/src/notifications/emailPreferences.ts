import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { normalizeEmail } from "@engineering-notebook/shared";
import { getDocumentStore } from "../db/documentStore.js";

export const emailCategories = ["orgInvites", "commentMentions"] as const;
export type EmailCategory = (typeof emailCategories)[number];
export type EmailPreferences = Record<EmailCategory, boolean>;

function path(email: string) {
  return `emailPreference/${createHash("sha256").update(normalizeEmail(email)).digest("hex")}`;
}

function secret(): string {
  const value = process.env.EMAIL_UNSUBSCRIBE_SECRET || process.env.INTERNAL_SERVICE_SECRET;
  if (value) return value;
  if (process.env.NODE_ENV === "production") throw new Error("EMAIL_UNSUBSCRIBE_SECRET or INTERNAL_SERVICE_SECRET is required");
  return "local-development-email-unsubscribe-secret";
}

export async function getEmailPreferences(email: string): Promise<EmailPreferences> {
  const value = await getDocumentStore().get(path(email));
  return { orgInvites: value?.orgInvites !== false, commentMentions: value?.commentMentions !== false };
}

export async function setEmailPreference(email: string, category: EmailCategory, enabled: boolean) {
  await getDocumentStore().set(path(email), { [category]: enabled }, { merge: true });
}

export function createUnsubscribeToken(email: string, category: EmailCategory): string {
  const payload = Buffer.from(JSON.stringify({ email: normalizeEmail(email), category })).toString("base64url");
  const signature = createHmac("sha256", secret()).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function readUnsubscribeToken(token: string): { email: string; category: EmailCategory } | null {
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra) return null;
  const expected = createHmac("sha256", secret()).update(payload).digest();
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString()) as { email?: unknown; category?: unknown };
    if (typeof data.email !== "string" || !data.email || !emailCategories.includes(data.category as EmailCategory)) return null;
    return { email: data.email, category: data.category as EmailCategory };
  } catch { return null; }
}

export async function registerUnsubscribeRoutes(app: FastifyInstance) {
  app.get("/email/unsubscribe", async (request, reply) => {
    reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer");
    const token = (request.query as { token?: string }).token || "";
    const data = readUnsubscribeToken(token);
    if (!data) return reply.code(400).send({ error: "Invalid unsubscribe link" });
    return { category: data.category };
  });
  app.post("/email/unsubscribe", async (request, reply) => {
    reply.header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer");
    const token = (request.query as { token?: string }).token || "";
    const data = readUnsubscribeToken(token);
    if (!data) return reply.code(400).send({ error: "Invalid unsubscribe link" });
    await setEmailPreference(data.email, data.category, false);
    return { ok: true, category: data.category };
  });
}
