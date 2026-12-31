import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import {
  notebookPath,
  donorsCollection,
  projectsCollection,
  eventsCollection,
  socialLinksCollection,
  gcsKeys,
  type NotebookSummary,
  compileExportPath,
  compileExportsCollection,
  entriesCollection,
  entryMatchesCompileFilter,
  parseCompileSettings,
  parseCompileTagFilter,
  type EntryMetadata,
} from "@engineering-notebook/shared";
import {
  deleteCompileExport,
  deleteCompileExportFiles,
  recordCompilePreview,
  saveCurrentPreviewAsVersion,
  resolveExportPdfKey,
} from "../compile/recordCompileExport.js";
import {
  createShareLink,
  listShareLinks,
  revokeShareLink,
  updateShareLink,
} from "../compile/shareLinks.js";
import { omitUndefined } from "../db/sanitize.js";
import {
  requireOrgMember,
  requireNotebookAccess,
  isServiceAdmin,
  isOrgAdminPlus,
  assertNotebookNotArchived,
} from "../rbac.js";

import { getUser } from "../http/authPlugin.js";
import { catalogItemSchema, compileSettingsSchema, compileStartSchema, exportLabelSchema, jobCreateSchema, shareLinkQuerySchema, shareLinkSchema, trashedQuerySchema } from "../http/validate.js";
import type { StoragePort } from "../storage/storagePort.js";
import { publishNotebookEvent } from "../realtime/notebookEvents.js";
import { enqueueNotebookJob } from "../jobs/enqueueJob.js";
import { getJob } from "../jobs/jobStore.js";
import {
  limitCompileOrJudgeJob,
  rateLimitReply,
} from "../http/rateLimit.js";
import type { NotificationPort } from "../notifications/notificationPort.js";

import {
  store, nowIso, withoutId, assertNotebookAccess, assertNotebookWritable,
  jobDispatch,
} from "./orgHelpers.js";

export async function registerExportsRoutes(app: FastifyInstance, storage: StoragePort, notifications: NotificationPort) {
  app.get("/org/:orgId/notebook/:notebookId/exports", { schema: { querystring: trashedQuerySchema } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    await assertNotebookAccess(user, orgId, notebookId);
    const rows = await store().query(compileExportsCollection(orgId, notebookId));
    const trashed = String((request.query as { trashed?: string }).trashed || "") === "1";
    const exports = rows
      .filter((d) => Boolean(d.deletedAt) === trashed)
      .map((d) => {
        const { id, ...rest } = d;
        return { id: String(id), ...(rest as Record<string, unknown>) } as {
          id: string;
          createdAt?: string;
          createdBy?: string;
          byteSize?: number;
          label?: string;
          deletedAt?: string | null;
        };
      })
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    const nb = await store().get(notebookPath(orgId, notebookId));
    return {
      exports,
      latestExportId: nb?.latestExportId ?? null,
      publicExportId: nb?.publicExportId ?? null,
      publicAccess: nb?.publicAccess ?? "off",
      publicKey: nb?.publicKey ?? null,
    };
  });

  app.put("/org/:orgId/notebook/:notebookId/exports/:exportId/content", { config: { rawBody: true } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as {
      orgId: string;
      notebookId: string;
    };
    await assertNotebookAccess(user, orgId, notebookId);
    const body = request.body as NodeJS.ReadableStream | Uint8Array | Buffer | undefined;
    let pdf: Buffer;
    if (body && typeof (body as NodeJS.ReadableStream).pipe === "function") {
      const chunks: Buffer[] = [];
      for await (const chunk of body as AsyncIterable<Buffer | Uint8Array | string>) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      pdf = Buffer.concat(chunks);
    } else if (body instanceof Uint8Array || Buffer.isBuffer(body)) {
      pdf = Buffer.from(body);
    } else {
      return reply.code(400).send({ error: "expected binary body stream" });
    }
    let recorded: Awaited<ReturnType<typeof recordCompilePreview>>;
    try {
      recorded = await recordCompilePreview({
        orgId,
        notebookId,
        storage,
        pdf,
        createdBy: user.uid,
      });
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode || 500;
      const message = err instanceof Error ? err.message : String(err);
      return reply.code(status).send({
        error: message,
        code: (err as { code?: string }).code,
      });
    }
    publishNotebookEvent(orgId, notebookId, {
      type: "notebook.updated",
      notebook: {
        id: notebookId,
        updatedAt: recorded.createdAt,
      },
      at: recorded.createdAt,
    });
    return {
      ok: true,
      exportId: recorded.exportId,
      gcsPath: gcsKeys.exportPdf(orgId, notebookId, recorded.exportId),
      createdAt: recorded.createdAt,
      byteSize: recorded.byteSize,
    };
  });

  app.post("/org/:orgId/notebook/:notebookId/exports/save", { schema: { body: exportLabelSchema }, preValidation: async (request) => { request.body ??= {}; } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as {
      orgId: string;
      notebookId: string;
    };
    await assertNotebookWritable(user, orgId, notebookId);
    const body = (request.body as { label?: string | null } | undefined) ?? {};
    try {
      const saved = await saveCurrentPreviewAsVersion({
        orgId,
        notebookId,
        storage,
        createdBy: user.uid,
        label: body.label,
      });
      publishNotebookEvent(orgId, notebookId, {
        type: "notebook.updated",
        notebook: {
          id: notebookId,
          latestExportId: saved.exportId,
          updatedAt: saved.createdAt,
        },
        at: saved.createdAt,
      });
      return {
        ok: true,
        export: saved.exportMeta,
      };
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode || 500;
      const message = err instanceof Error ? err.message : String(err);
      return reply.code(status).send({
        error: message,
        code: (err as { code?: string }).code,
      });
    }
  });

  app.get("/org/:orgId/notebook/:notebookId/exports/:exportId/pdf", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, exportId } = request.params as {
      orgId: string;
      notebookId: string;
      exportId: string;
    };
    await assertNotebookAccess(user, orgId, notebookId);
    const resolved = await resolveExportPdfKey(orgId, notebookId, exportId, storage);
    if (!resolved) return reply.code(404).send({ error: "export not found" });

    const bytes = await storage.getObject(resolved.key);
    if (!bytes) return reply.code(404).send({ error: "export bytes not found" });

    const nbSnap = await store().get(notebookPath(orgId, notebookId));
    const nb = nbSnap as NotebookSummary | null;
    const filename = `${(nb?.title || nb?.name || "notebook").replace(/[^\w.-]+/g, "_")}.pdf`;

    return reply
      .header("Content-Type", "application/pdf")
      .header("Content-Disposition", `inline; filename="${filename}"`)
      .header("Cache-Control", "private, no-cache")
      .header("Content-Length", String(bytes.byteLength))
      .send(bytes);
  });

  app.get("/org/:orgId/notebook/:notebookId/exports/:exportId/url", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, exportId } = request.params as {
      orgId: string;
      notebookId: string;
      exportId: string;
    };
    await assertNotebookAccess(user, orgId, notebookId);
    const resolved = await resolveExportPdfKey(orgId, notebookId, exportId, storage);
    if (!resolved) return reply.code(404).send({ error: "export not found" });
    const url = await storage.getSignedUrl(resolved.key, "read");
    return { url, exportId: resolved.exportId, gcsPath: resolved.key };
  });

  app.delete("/org/:orgId/notebook/:notebookId/exports/:exportId", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, exportId } = request.params as {
      orgId: string;
      notebookId: string;
      exportId: string;
    };
    await assertNotebookWritable(user, orgId, notebookId);
    try {
      const result = await deleteCompileExport({ orgId, notebookId, exportId, storage });
      publishNotebookEvent(orgId, notebookId, {
        type: "notebook.updated",
        notebook: {
          id: notebookId,
          latestExportId: result.latestExportId,
          publicExportId: result.publicExportId,
          publicAccess: result.publicAccess,
          updatedAt: new Date().toISOString(),
        },
        at: new Date().toISOString(),
      });
      return result;
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode || 500;
      return reply.code(status).send({ error: (err as Error).message });
    }
  });

  app.post("/org/:orgId/notebook/:notebookId/exports/:exportId/restore", async (request, reply) => {
    const { orgId, notebookId, exportId } = request.params as { orgId: string; notebookId: string; exportId: string };
    await assertNotebookWritable(getUser(request), orgId, notebookId);
    const path = compileExportPath(orgId, notebookId, exportId);
    const existing = await store().get(path);
    if (!existing) return reply.code(404).send({ error: "export not found" });
    if (existing.deletedAt) await store().update(path, { deletedAt: null });
    return { ok: true };
  });

  app.delete("/org/:orgId/notebook/:notebookId/exports/:exportId/permanent", async (request, reply) => {
    const { orgId, notebookId, exportId } = request.params as { orgId: string; notebookId: string; exportId: string };
    await assertNotebookWritable(getUser(request), orgId, notebookId);
    const existing = await store().get(compileExportPath(orgId, notebookId, exportId));
    if (!existing) return reply.code(404).send({ error: "export not found" });
    if (!existing.deletedAt) return reply.code(409).send({ error: "publication must be in trash before permanent deletion" });
    await deleteCompileExportFiles(orgId, notebookId, exportId, storage);
    return { ok: true };
  });

  /**
   * Generic notebook job enqueue. Compile shortcut below uses type "compile".
   * Progress/done/failed arrive on notebook SSE as job.*.
   */
  app.post("/org/:orgId/notebook/:notebookId/jobs", { schema: { body: jobCreateSchema } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    const { role } = await assertNotebookWritable(user, orgId, notebookId);

    const body = (request.body || {}) as {
      type?: string;
      resourceKey?: string;
      payload?: Record<string, unknown>;
    };
    const type = body.type?.trim();
    if (!type) return reply.code(400).send({ error: "type required" });
    if (type === "judge") return reply.code(400).send({ error: "Use the judgment or rubric endpoints to start judge jobs." });
    if (type.startsWith("backup.")) return reply.code(400).send({ error: "Use the backup endpoints to start import and export jobs." });

    if (type === "compile" || type === "judge") {
      const limited = limitCompileOrJudgeJob(user.uid, {
        adminPlus: isOrgAdminPlus(role, user),
      });
      if (!limited.ok) return rateLimitReply(reply, limited);
    }

    const resourceKey =
      body.resourceKey?.trim() ||
      (type === "compile" ? "notebook" : type);

    const result = await enqueueNotebookJob({
      orgId,
      notebookId,
      type,
      resourceKey,
      payload: body.payload || {},
      createdBy: user.uid,
      dispatch: jobDispatch,
    });

    if (result.ok) {
      return reply.code(202).send({ ok: true, jobId: result.job.jobId, job: result.job });
    }
    if (result.status === 409) {
      return reply.code(409).send({
        error: "job_in_flight",
        jobId: result.job.jobId,
        job: result.job,
      });
    }
    if (result.status === 503) {
      return reply.code(503).send({
        error: result.code,
        message: result.error,
      });
    }
    return reply.code(502).send({
      error: result.code,
      jobId: result.jobId,
      message: result.error,
      detail: result.detail,
    });
  });

  app.get("/org/:orgId/notebook/:notebookId/jobs/:jobId", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, jobId } = request.params as {
      orgId: string;
      notebookId: string;
      jobId: string;
    };
    await assertNotebookAccess(user, orgId, notebookId);
    const job = await getJob(orgId, notebookId, jobId);
    if (!job) return reply.code(404).send({ error: "job not found" });
    return { job };
  });

  /**
   * Shortcut: enqueue type=compile (LuaLaTeX worker).
   * Returns 202 + jobId; 409 if compile already in flight; 503 if no worker.
   */
  app.post("/org/:orgId/notebook/:notebookId/compile", { schema: { body: compileStartSchema }, preValidation: async (request) => { request.body ??= {}; } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    const { role } = await assertNotebookWritable(user, orgId, notebookId);
    const body = (request.body || {}) as { filter?: unknown; confirmEmpty?: boolean };
    let filter;
    try { filter = parseCompileTagFilter(body.filter); }
    catch { return reply.code(400).send({ error: "invalid compile filter" }); }
    const notebook = await store().get(notebookPath(orgId, notebookId)) as NotebookSummary | null;
    const settings = parseCompileSettings(notebook?.compileSettings);
    const rows = await store().query(entriesCollection(orgId, notebookId));
    const entryIds = rows.filter((row) => entryMatchesCompileFilter(row as unknown as EntryMetadata, filter)).map((row) => String(row.id));
    if (!entryIds.length && body.confirmEmpty !== true) {
      return reply.code(409).send({ error: "no_matching_entries", matchCount: 0 });
    }
    const limited = limitCompileOrJudgeJob(user.uid, {
      adminPlus: isOrgAdminPlus(role, user),
    });
    if (!limited.ok) return rateLimitReply(reply, limited);

    const result = await enqueueNotebookJob({
      orgId,
      notebookId,
      type: "compile",
      resourceKey: "notebook",
      payload: { filter, settings, entryIds },
      createdBy: user.uid,
      dispatch: jobDispatch,
    });

    if (result.ok) {
      return reply.code(202).send({ ok: true, jobId: result.job.jobId });
    }
    if (result.status === 409) {
      return reply.code(409).send({
        error: "job_in_flight",
        jobId: result.job.jobId,
      });
    }
    if (result.status === 503) {
      return reply.code(503).send({
        error: "compile_service_unavailable",
        message: result.error,
      });
    }
    return reply.code(502).send({
      error: "compile_worker_error",
      jobId: result.jobId,
      message: result.error,
      detail: result.detail,
    });
  });

  app.get("/org/:orgId/notebook/:notebookId/compile/settings", async (request) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    await assertNotebookAccess(user, orgId, notebookId);
    const notebook = await store().get(notebookPath(orgId, notebookId)) as NotebookSummary | null;
    return { settings: parseCompileSettings(notebook?.compileSettings) };
  });

  app.put("/org/:orgId/notebook/:notebookId/compile/settings", { schema: { body: compileSettingsSchema } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    await assertNotebookWritable(user, orgId, notebookId);
    let settings;
    try { settings = parseCompileSettings(request.body); }
    catch { return reply.code(400).send({ error: "invalid compile settings" }); }
    await store().update(notebookPath(orgId, notebookId), { compileSettings: settings, updatedAt: nowIso() });
    return { settings };
  });

  // ── Compile export labels ───────────────────────────────────────────────

  app.patch("/org/:orgId/notebook/:notebookId/exports/:exportId", { schema: { body: exportLabelSchema } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, exportId } = request.params as {
      orgId: string;
      notebookId: string;
      exportId: string;
    };
    await assertNotebookWritable(user, orgId, notebookId);
    if (!exportId || exportId === "latest") {
      return reply.code(400).send({ error: "cannot rename latest alias" });
    }
    const body = request.body as { label?: string | null };
    const refPath = compileExportPath(orgId, notebookId, exportId);
    const snap = await store().get(refPath);
    if (!snap) return reply.code(404).send({ error: "export not found" });
    if (snap.deletedAt) return reply.code(409).send({ error: "publication is in trash" });
    const label =
      body.label === null || body.label === undefined
        ? null
        : String(body.label).trim().slice(0, 80) || null;
    await store().update(refPath, omitUndefined({ label, updatedAt: nowIso() }));
    const { id: _id, ...rest } = { ...withoutId(snap), id: exportId, label: label || undefined };
    void _id;
    return { id: exportId, ...rest, label: label || undefined };
  });

  // ── Explicit PDF share links ────────────────────────────────────────────

  app.get("/org/:orgId/notebook/:notebookId/share-links", { schema: { querystring: shareLinkQuerySchema } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    await assertNotebookAccess(user, orgId, notebookId);
    const includeRevoked =
      String((request.query as { includeRevoked?: string }).includeRevoked || "") === "1";
    const links = await listShareLinks(orgId, notebookId, { includeRevoked });
    return { links };
  });

  app.post("/org/:orgId/notebook/:notebookId/share-links", { schema: { body: { ...shareLinkSchema, required: ["exportId"] } } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    const nbSnap = await store().get(notebookPath(orgId, notebookId));
    if (!nbSnap) return reply.code(404).send({ error: "not found" });
    const callerRole = await requireNotebookAccess(
      user,
      orgId,
      withoutId(nbSnap) as NotebookSummary
    );
    if (callerRole !== "owner" && callerRole !== "admin" && !isServiceAdmin(user)) {
      return reply.code(403).send({ error: "Only admins and owners can create share links" });
    }
    await assertNotebookNotArchived(nbSnap as NotebookSummary);
    const body = request.body as { name?: string; exportId?: string; visibility?: "unlisted" | "public" };
    try {
      const link = await createShareLink({
        orgId,
        notebookId,
        name: String(body.name || "Share link"),
        exportId: String(body.exportId || ""),
        visibility: body.visibility,
        createdBy: user.uid,
      });
      return reply.code(201).send(link);
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode || 500;
      return reply.code(status).send({ error: (err as Error).message });
    }
  });

  app.patch("/org/:orgId/notebook/:notebookId/share-links/:linkId", { schema: { body: shareLinkSchema } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, linkId } = request.params as {
      orgId: string;
      notebookId: string;
      linkId: string;
    };
    const nbSnap = await store().get(notebookPath(orgId, notebookId));
    if (!nbSnap) return reply.code(404).send({ error: "not found" });
    const callerRole = await requireNotebookAccess(
      user,
      orgId,
      withoutId(nbSnap) as NotebookSummary
    );
    if (callerRole !== "owner" && callerRole !== "admin" && !isServiceAdmin(user)) {
      return reply.code(403).send({ error: "Only admins and owners can edit share links" });
    }
    await assertNotebookNotArchived(nbSnap as NotebookSummary);
    const body = request.body as { name?: string; exportId?: string; visibility?: "unlisted" | "public" };
    try {
      const link = await updateShareLink({
        orgId,
        notebookId,
        linkId,
        name: body.name,
        exportId: body.exportId,
        visibility: body.visibility,
      });
      return link;
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode || 500;
      return reply.code(status).send({ error: (err as Error).message });
    }
  });

  app.delete("/org/:orgId/notebook/:notebookId/share-links/:linkId", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, linkId } = request.params as {
      orgId: string;
      notebookId: string;
      linkId: string;
    };
    const nbSnap = await store().get(notebookPath(orgId, notebookId));
    if (!nbSnap) return reply.code(404).send({ error: "not found" });
    const callerRole = await requireNotebookAccess(
      user,
      orgId,
      withoutId(nbSnap) as NotebookSummary
    );
    if (callerRole !== "owner" && callerRole !== "admin" && !isServiceAdmin(user)) {
      return reply.code(403).send({ error: "Only admins and owners can revoke share links" });
    }
    try {
      const link = await revokeShareLink({ orgId, notebookId, linkId });
      return { ok: true, link };
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode || 500;
      return reply.code(status).send({ error: (err as Error).message });
    }
  });

  // ── Org catalogs (donors / projects / events / social-links) ───────────
  const catalogCollections = {
    donors: donorsCollection,
    projects: projectsCollection,
    events: eventsCollection,
    "social-links": socialLinksCollection,
  } as const;

  type CatalogSection = keyof typeof catalogCollections;

  function normalizeCatalogBody(body: Record<string, unknown>) {
    const next = { ...body };
    if (next.public === undefined) next.public = true;
    else next.public = next.public === false ? false : true;
    return next;
  }

  for (const section of Object.keys(catalogCollections) as CatalogSection[]) {
    const coll = catalogCollections[section];

    app.get(`/org/:orgId/${section}`, async (request, reply) => {
      const user = getUser(request);
      const { orgId } = request.params as { orgId: string };
      await requireOrgMember(user, orgId, "admin");
      const snap = await store().query(coll(orgId));
      return snap
        .map((d) => ({ ...withoutId(d), id: d.id }))
        .sort((a, b) => Number((a as { order?: number }).order ?? 0) - Number((b as { order?: number }).order ?? 0));
    });

    app.put(`/org/:orgId/${section}/:itemId`, { schema: { body: catalogItemSchema }, preValidation: async (request) => { request.body ??= {}; } }, async (request, reply) => {
      const user = getUser(request);
      const { orgId, itemId } = request.params as { orgId: string; itemId: string };
      await requireOrgMember(user, orgId, "admin");
      const body = normalizeCatalogBody((request.body || {}) as Record<string, unknown>);
      const id = itemId === "new" ? randomUUID() : itemId;
      const doc = omitUndefined({ ...body, id, updatedAt: nowIso() });
      await store().set(`${coll(orgId)}/${id}`, doc as Record<string, unknown>, { merge: true });
      return { id, ...doc };
    });

    app.delete(`/org/:orgId/${section}/:itemId`, async (request, reply) => {
      const user = getUser(request);
      const { orgId, itemId } = request.params as { orgId: string; itemId: string };
      await requireOrgMember(user, orgId, "admin");
      await store().delete(`${coll(orgId)}/${itemId}`);
      return { ok: true };
    });
  }
}
