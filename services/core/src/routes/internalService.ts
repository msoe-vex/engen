import type { FastifyInstance } from "fastify";
import type { AuthPort } from "../auth/authPort.js";
import type { StoragePort } from "../storage/storagePort.js";
import type { NotificationPort } from "../notifications/notificationPort.js";
import { MAX_UPLOAD_BYTES } from "@engineering-notebook/shared";
import { assertInternalSecret, requireInternalPreValidation } from "../http/internalAuth.js";
import { entryContentSchema, workerSchema } from "../http/validate.js";
import { setActiveCollaborationConnections } from "../metrics/store.js";

export async function registerInternalServiceRoutes(app: FastifyInstance, auth: AuthPort, storage: StoragePort, notifications: NotificationPort) {
  app.post("/internal/notify", { preValidation: requireInternalPreValidation, schema: { body: {
    type: "object", required: ["to"], properties: {
      to: { type: "string", minLength: 1, maxLength: 320 }, template: { type: "string", maxLength: 128 },
      subject: { type: "string", maxLength: 1000 }, text: { type: "string", maxLength: 2_000_000 },
      html: { type: "string", maxLength: 2_000_000 }, data: { type: "object" },
    }, additionalProperties: false,
  } } }, async (request, reply) => {
    const body = (request.body || {}) as {
      to?: string;
      template?: string;
      data?: Record<string, unknown>;
      subject?: string;
      text?: string;
      html?: string;
    };
    if (!body.to) {
      return reply.code(400).send({ error: "to required" });
    }
    await notifications.send({
      to: body.to,
      template: body.template,
      data: body.data,
      subject: body.subject,
      text: body.text,
      html: body.html,
    });
    return { ok: true };
  });

  app.post("/internal/collab/connections", { preValidation: async (request, reply) => {
    if (await requireInternalPreValidation(request, reply)) return reply;
    request.body ??= {};
  }, schema: { body: { type: "object", properties: { activeConnections: { type: "integer", minimum: 0 } }, additionalProperties: false } } }, async (request, reply) => {
    const denied = assertInternalSecret(request, reply);
    if (denied) return denied;
    const body = request.body as { activeConnections?: number };
    setActiveCollaborationConnections(body.activeConnections ?? 0);
    return { ok: true };
  });

  /**
   * Collab authorization — verify bearer via AuthPort + org membership via DocumentStore/rbac.
   * Collab must not fork Firebase Admin membership checks.
   */
  app.post("/internal/collab/authorize", { preValidation: requireInternalPreValidation, schema: { body: {
    ...workerSchema(["orgId", "token"], ["orgId", "notebookId", "entryId"]),
    properties: { ...workerSchema([], ["orgId", "notebookId", "entryId"]).properties, token: { type: "string", minLength: 1, maxLength: 16384 } },
  } } }, async (request, reply) => {
    const denied = assertInternalSecret(request, reply);
    if (denied) return denied;
    const body = request.body as {
      token?: string;
      orgId?: string;
      notebookId?: string;
      entryId?: string;
    };
    if (!body.token || !body.orgId) {
      return reply.code(400).send({ error: "token and orgId required" });
    }
    let user;
    try {
      user = await auth.verifySession(body.token);
    } catch {
      return reply.code(401).send({ error: "invalid token" });
    }
    const { requireOrgReader, canAccessNotebook } = await import("../rbac.js");
    const { notebookPath } = await import("@engineering-notebook/shared");
    const { getDocumentStore } = await import("../db/documentStore.js");
    try {
      await requireOrgReader(user, body.orgId);
    } catch {
      return reply.code(403).send({ error: "forbidden" });
    }
    if (body.notebookId) {
      const nb = await getDocumentStore().get(notebookPath(body.orgId, body.notebookId));
      if (!nb) return reply.code(404).send({ error: "notebook not found" });
      const ok = await canAccessNotebook(
        user,
        body.orgId,
        nb as { access?: import("@engineering-notebook/shared").NotebookAccess }
      );
      if (!ok) return reply.code(403).send({ error: "forbidden" });
    }
    return { ok: true, uid: user.uid, email: user.email };
  });

  /** Collab loads persisted Yjs from Core storage (works with memory backend + fake-gcs). */
  app.get("/internal/collab/yjs", { preValidation: requireInternalPreValidation, schema: { querystring: workerSchema(["orgId", "notebookId", "entryId"], ["orgId", "notebookId", "entryId"]) } }, async (request, reply) => {
    const denied = assertInternalSecret(request, reply);
    if (denied) return denied;
    const q = request.query as { orgId?: string; notebookId?: string; entryId?: string };
    if (!q.orgId || !q.notebookId || !q.entryId) {
      return reply.code(400).send({ error: "orgId, notebookId, entryId required" });
    }
    const { entryPath, gcsKeys } = await import("@engineering-notebook/shared");
    const { getDocumentStore } = await import("../db/documentStore.js");
    const snap = await getDocumentStore().get(entryPath(q.orgId, q.notebookId, q.entryId));
    if (!snap) return reply.code(404).send({ error: "entry not found" });
    const meta = snap as { yjsGcsPath?: string };
    const key = meta.yjsGcsPath || gcsKeys.yjs(q.orgId, q.notebookId, q.entryId);
    const buf = await storage.getObject(key);
    if (!buf) return reply.code(404).send({ error: "yjs not found" });
    return { yjsBase64: buf.toString("base64"), yjsGcsPath: key };
  });

  /** Internal flush helper used by collab service. */
  app.post("/internal/collab/flush", { preValidation: requireInternalPreValidation, schema: { body: {
    ...workerSchema(["orgId", "notebookId", "entryId"], ["orgId", "notebookId", "entryId"]),
    properties: { ...workerSchema([], ["orgId", "notebookId", "entryId"]).properties,
      tipTapJson: { anyOf: [entryContentSchema, { type: "null" }] },
      yjsBase64: { type: "string", maxLength: MAX_UPLOAD_BYTES, pattern: "^[A-Za-z0-9+/]*={0,2}$" }, meta: { type: "object" },
    },
  } } }, async (request, reply) => {
    const denied = assertInternalSecret(request, reply);
    if (denied) return denied;
    const body = request.body as {
      orgId: string;
      notebookId: string;
      entryId: string;
      tipTapJson?: unknown;
      yjsBase64?: string;
      meta?: Record<string, unknown>;
    };
    const { entryPath, gcsKeys } = await import("@engineering-notebook/shared");
    const { getDocumentStore } = await import("../db/documentStore.js");
    const entryDocPath = entryPath(body.orgId, body.notebookId, body.entryId);
    const snap = await getDocumentStore().get(entryDocPath);
    if (!snap) return reply.code(404).send({ error: "entry not found" });
    const existing = snap as { tipTapRev?: number; yjsRev?: number };
    const tipTapKey = gcsKeys.tipTap(body.orgId, body.notebookId, body.entryId);
    const yjsKey = gcsKeys.yjs(body.orgId, body.notebookId, body.entryId);
    const tipTapRev = (existing.tipTapRev ?? 0) + 1;
    const yjsRev = (existing.yjsRev ?? 0) + 1;
    // Only persist real TipTap JSON — collab used to flush a stub that wiped content.
    if (body.tipTapJson !== undefined && body.tipTapJson !== null) {
      const stubby =
        typeof body.tipTapJson === "object" &&
        body.tipTapJson !== null &&
        Array.isArray((body.tipTapJson as { content?: unknown[] }).content) &&
        String(
          (
            (body.tipTapJson as { content?: Array<{ content?: Array<{ text?: string }> }> })
              .content?.[0]?.content?.[0]?.text
          ) || ""
        ).startsWith("[yjs-fragment");
      if (!stubby) {
        await storage.putObject(tipTapKey, JSON.stringify(body.tipTapJson), "application/json");
      }
    }
    if (body.yjsBase64) {
      await storage.putObject(yjsKey, Buffer.from(body.yjsBase64, "base64"), "application/octet-stream");
    }
    // Do not apply body.meta title/authors/phase/date — those are owned by entry PATCH.
    const patch: Record<string, unknown> = {
      tipTapGcsPath: tipTapKey,
      yjsGcsPath: yjsKey,
      tipTapRev,
      yjsRev,
      updatedAt: new Date().toISOString(),
    };
    await getDocumentStore().update(entryDocPath, patch);
    return { ok: true, tipTapRev, yjsRev };
  });

}
