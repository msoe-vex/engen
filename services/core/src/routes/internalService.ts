import type { FastifyInstance } from "fastify";
import type { AuthPort } from "../auth/authPort.js";
import type { StoragePort } from "../storage/storagePort.js";
import type { NotificationPort } from "../notifications/notificationPort.js";
import { MAX_UPLOAD_BYTES } from "@engineering-notebook/shared";
import { assertInternalSecret, requireInternalPreValidation } from "../http/internalAuth.js";
import { workerSchema } from "../http/validate.js";
import { setActiveCollaborationConnections } from "../metrics/store.js";
import { createHash, randomUUID } from "node:crypto";
import { acquireCollabLease, COLLAB_LEASE_PATH } from "../collab/lease.js";
import { getDocumentStore } from "../db/documentStore.js";

export async function registerInternalServiceRoutes(app: FastifyInstance, auth: AuthPort, storage: StoragePort, notifications: NotificationPort) {

  app.post("/internal/collab/lease", { preValidation: requireInternalPreValidation, schema: { body: {
    type: "object", required: ["ownerId"], properties: { ownerId: { type: "string", format: "uuid" } }, additionalProperties: false,
  } } }, async (request, reply) => {
    const denied = assertInternalSecret(request, reply);
    if (denied) return denied;
    const { ownerId } = request.body as { ownerId: string };
    const lease = await acquireCollabLease(getDocumentStore(), ownerId);
    if (!lease) return reply.code(409).send({ error: "collab instance already active" });
    return lease;
  });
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
    properties: { ...workerSchema([], ["orgId", "notebookId", "entryId", "generation"]).properties, token: { type: "string", minLength: 1, maxLength: 16384 } },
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
  app.get("/internal/collab/yjs", { preValidation: requireInternalPreValidation, schema: { querystring: workerSchema(["orgId", "notebookId", "entryId"], ["orgId", "notebookId", "entryId", "generation"]) } }, async (request, reply) => {
    const denied = assertInternalSecret(request, reply);
    if (denied) return denied;
    const q = request.query as { orgId?: string; notebookId?: string; entryId?: string; generation?: string };
    if (!q.orgId || !q.notebookId || !q.entryId) {
      return reply.code(400).send({ error: "orgId, notebookId, entryId required" });
    }
    const { entryPath, gcsKeys } = await import("@engineering-notebook/shared");
    const path = entryPath(q.orgId, q.notebookId, q.entryId);
    for (let attempt = 0; attempt < 3; attempt++) {
      const snap = await getDocumentStore().get(path);
      if (!snap) return reply.code(404).send({ error: "entry not found" });
      if ((snap.contentGeneration || "") !== (q.generation || "")) return reply.code(410).send({ error: "entry content was replaced" });
      const key = (snap.yjsGcsPath as string | undefined) || gcsKeys.yjs(q.orgId, q.notebookId, q.entryId);
      let buf: Buffer | null;
      try {
        buf = await storage.getObject(key);
      } catch (error) {
        if ((error as { code?: number }).code !== 404) throw error;
        buf = null;
      }
      if (buf) return { yjsBase64: buf.toString("base64"), yjsGcsPath: key };
      const latest = await getDocumentStore().get(path);
      if (!latest) return reply.code(404).send({ error: "entry not found" });
      if (latest.yjsGcsPath === snap.yjsGcsPath) {
        if (typeof snap.yjsRev === "number" && snap.yjsRev > 0) return reply.code(503).send({ error: "saved yjs unavailable" });
        return reply.code(404).send({ error: "yjs not found" });
      }
    }
    return reply.code(503).send({ error: "saved yjs changed during load; retry" });
  });

  /** Internal flush helper used by collab service. */
  app.post("/internal/collab/flush", { preValidation: requireInternalPreValidation, schema: { body: {
    ...workerSchema(["orgId", "notebookId", "entryId", "leaseToken", "sequence", "yjsBase64"], ["orgId", "notebookId", "entryId"]),
    properties: { ...workerSchema([], ["orgId", "notebookId", "entryId", "generation"]).properties,
      leaseToken: { type: "string", format: "uuid" }, sequence: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
      yjsBase64: { type: "string", minLength: 1, maxLength: MAX_UPLOAD_BYTES, pattern: "^[A-Za-z0-9+/]*={0,2}$" },
    },
  } } }, async (request, reply) => {
    const denied = assertInternalSecret(request, reply);
    if (denied) return denied;
    const body = request.body as {
      orgId: string;
      notebookId: string;
      entryId: string;
      leaseToken: string;
      sequence: number;
      yjsBase64: string;
      generation?: string;
    };
    const { entryPath, gcsKeys } = await import("@engineering-notebook/shared");
    const entryDocPath = entryPath(body.orgId, body.notebookId, body.entryId);
    const fencePath = `${COLLAB_LEASE_PATH}/entry/${createHash("sha256").update(entryDocPath).digest("hex")}`;
    const baseKey = gcsKeys.yjs(body.orgId, body.notebookId, body.entryId);
    const snapshotKey = `${baseKey}.snapshot-${randomUUID()}`;
    await storage.putObject(snapshotKey, Buffer.from(body.yjsBase64, "base64"), "application/octet-stream");
    const result = await getDocumentStore().runTransaction(async (tx) => {
      const lease = await tx.get(COLLAB_LEASE_PATH);
      const entry = await tx.get(entryDocPath);
      const fence = await tx.get(fencePath);
      if (!entry) return { error: "entry not found", status: 404 } as const;
      if (lease?.token !== body.leaseToken || typeof lease.expiresAt !== "number" || lease.expiresAt <= Date.now()) {
        return { error: "collab lease expired", status: 409 } as const;
      }
      if ((entry.contentGeneration || "") !== (body.generation || "")) return { error: "entry content was replaced", status: 410 } as const;
      if (fence?.token === body.leaseToken && typeof fence.sequence === "number" && fence.sequence >= body.sequence) {
        return { error: "stale snapshot", status: 409 } as const;
      }
      const yjsRev = (typeof entry.yjsRev === "number" ? entry.yjsRev : 0) + 1;
      tx.set(entryDocPath, { yjsGcsPath: snapshotKey, yjsRev, updatedAt: new Date().toISOString() }, { merge: true });
      tx.set(fencePath, { token: body.leaseToken, sequence: body.sequence });
      return { yjsRev, previousKey: typeof entry.yjsGcsPath === "string" ? entry.yjsGcsPath : baseKey } as const;
    });
    if (result.status !== undefined) {
      await storage.deleteObject(snapshotKey).catch(() => undefined);
      return reply.code(result.status).send({ error: result.error });
    }
    if (result.previousKey === baseKey || result.previousKey.startsWith(`${baseKey}.snapshot-`)) {
      await storage.deleteObject(result.previousKey).catch((err) => request.log.warn({ err }, "collab snapshot cleanup failed"));
    }
    return { ok: true, yjsRev: result.yjsRev };
  });

}
