import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import {
  NOTEBOOK_SCHEMA_VERSION,
  defaultNotebookAccess,
  memberPath,
  membersCollection,
  orgMembershipPath,
  orgMembershipsCollection,
  notebooksCollection,
  notebookPath,
  notebookMemberPath,
  notebookMembersCollection,
  orgPath,
  orgSlugPath,
  publicNotebookKeyPath,
  publicNotebookKeysCollection,
  userPath,
  invitePath,
  donorsCollection,
  projectsCollection,
  eventsCollection,
  socialLinksCollection,
  entriesCollection,
  entryPath,
  entryCommentPath,
  entryCommentsCollection,
  assetsCollection,
  assetPath,
  orgAssetsCollection,
  orgAssetPath,
  judgmentsCollection,
  rubricsCollection,
  jobsCollection,
  notebookShareLinksCollection,
  teamPath,
  teamsCollection,
  teamMemberPath,
  teamMembersCollection,
  gcsKeys,
  mergeMetadataValidationErrors,
  validateEntryMetadataFields,
  type Organization,
  type OrgMember,
  type OrgRole,
  type NotebookSummary,
  type NotebookAccess,
  type NotebookMember,
  type Team,
  type TeamMembership,
  type EntryMetadata,
  type EntryComment,
  type AssetMetadata,
  type Invite,
  type InviteStatus,
  type NotebookFolder,
  compileExportPath,
  compileExportsCollection,
} from "@engineering-notebook/shared";
import { getDocumentStore, type DocumentBatchOp } from "../db/documentStore.js";
import {
  deleteCompileExport,
  recordCompileExport,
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
  requireOrgReader,
  requireNotebookAccess,
  canAccessNotebook,
  isServiceAdmin,
  assertNotebookNotArchived,
} from "../rbac.js";

import { getUser } from "../http/authPlugin.js";
import { createUnsubscribeToken, getEmailPreferences } from "../notifications/emailPreferences.js";
import type { StoragePort } from "../storage/storagePort.js";
import { publishNotebookEvent, subscribeNotebookEvents } from "../realtime/notebookEvents.js";
import { createJobDispatch } from "../jobs/createJobDispatch.js";
import { enqueueNotebookJob } from "../jobs/enqueueJob.js";
import { getJob } from "../jobs/jobStore.js";
import {
  limitInviteSend,
  rateLimitReply,
} from "../http/rateLimit.js";
import {
  entryCreateSchema,
  entryPatchSchema,
  entryReorderSchema,
  entryContentSchema,
  commentCreateSchema,
  commentPatchSchema,
} from "../http/validate.js";
import type { NotificationPort } from "../notifications/notificationPort.js";

import {
  store, nowIso, withoutId, deleteCollectionDocs, safeDeletePath, safeDeleteObject,
  purgeNotebookStorage, syncAssetUsedBy, assertNotebookAccess, assertNotebookWritable,
  ensureNotebookContributor,
} from "./orgHelpers.js";

export async function registerEntriesRoutes(app: FastifyInstance, storage: StoragePort, notifications: NotificationPort) {
  app.get("/org/:orgId/notebook/:notebookId/entries", async (request) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    await assertNotebookAccess(user, orgId, notebookId);
    const snap = await store().query(entriesCollection(orgId, notebookId));
    const entries: Record<string, EntryMetadata> = {};
    for (const doc of snap) {
      entries[String(doc.id)] = withoutId(doc) as unknown as EntryMetadata;
    }
    return { entries };
  });

  /**
   * Reassign sibling indices without touching the other axis:
   * - explorer: `explorerOrder` (+ optional `folderId`) within a folder
   * - day: `order` (+ optional `date`) within a calendar day
   */
  app.post("/org/:orgId/notebook/:notebookId/entry/reorder", { schema: { body: entryReorderSchema } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    await assertNotebookWritable(user, orgId, notebookId);
    const body = request.body as {
      mode?: "explorer" | "day";
      orderedIds?: string[];
      folderId?: string | null;
      date?: string;
    };
    const mode = body.mode;
    const orderedIds = body.orderedIds ?? [];
    if (mode !== "explorer" && mode !== "day") {
      return reply.code(400).send({ error: "mode must be explorer or day" });
    }
    if (!orderedIds.length) return reply.code(400).send({ error: "orderedIds required" });

    const ts = nowIso();
    const batchOps: DocumentBatchOp[] = [];
    for (let i = 0; i < orderedIds.length; i++) {
      const id = orderedIds[i];
      if (mode === "explorer") {
        const patch: Record<string, unknown> = { explorerOrder: i, updatedAt: ts };
        if (body.folderId !== undefined) patch.folderId = body.folderId;
        batchOps.push({
          op: "update",
          path: entryPath(orgId, notebookId, id),
          data: omitUndefined(patch),
        });
      } else {
        const patch: Record<string, unknown> = { order: i, updatedAt: ts };
        if (body.date !== undefined) patch.date = body.date;
        batchOps.push({
          op: "update",
          path: entryPath(orgId, notebookId, id),
          data: omitUndefined(patch),
        });
      }
    }
    try {
      await store().batch(batchOps);
    } catch (err) {
      return reply.code(400).send({
        error: "reorder failed",
        detail: err instanceof Error ? err.message : String(err),
      });
    }
    publishNotebookEvent(orgId, notebookId, { type: "entries.changed", at: ts });
    return { ok: true, mode, orderedIds };
  });

  app.post("/org/:orgId/notebook/:notebookId/entries", { schema: { body: entryCreateSchema }, preValidation: async (request) => { request.body ??= {}; } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    await assertNotebookWritable(user, orgId, notebookId);
    const body = request.body as Partial<EntryMetadata> & { id?: string };
    const id = (request.body as { id?: string } | undefined)?.id || randomUUID();
    const ts = nowIso();
    const tipTapGcsPath = gcsKeys.tipTap(orgId, notebookId, id);
    const yjsGcsPath = gcsKeys.yjs(orgId, notebookId, id);
    const entry = omitUndefined({
      title: body.title ?? "Untitled Entry",
      authors: body.authors ?? (user.displayName || user.email ? [user.displayName || user.email!] : []),
      phase: body.phase ?? null,
      createdAt: ts,
      updatedAt: ts,
      date: body.date ?? ts.slice(0, 10),
      folderId: body.folderId ?? null,
      order: body.order ?? 0,
      explorerOrder: body.explorerOrder ?? body.order ?? 0,
      isTemplate: body.isTemplate === true ? true : body.isTemplate === false ? false : undefined,
      tipTapGcsPath,
      tipTapRev: 0,
      yjsGcsPath,
      yjsRev: 0,
    }) as EntryMetadata;
    const nbSnap = await store().get(notebookPath(orgId, notebookId));
    const phases = nbSnap
      ? (withoutId(nbSnap) as unknown as NotebookSummary).phases
      : undefined;
    const metaErrors = validateEntryMetadataFields(entry, (phases || {}) as Record<string, unknown>);
    const { validationErrors, isValid } = mergeMetadataValidationErrors(
      (body as { validationErrors?: string[] }).validationErrors,
      metaErrors
    );
    entry.validationErrors = validationErrors;
    entry.isValid = isValid;
    await store().set(entryPath(orgId, notebookId, id), entry as Record<string, unknown>);
    await storage.putObject(
      tipTapGcsPath,
      JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] }),
      "application/json"
    );
    const result = { id, ...entry };
    publishNotebookEvent(orgId, notebookId, {
      type: "entry.upserted",
      entryId: id,
      entry: result as Record<string, unknown>,
      at: ts,
    });
    void ensureNotebookContributor(orgId, notebookId, user.uid);
    return result;
  });

  app.get("/org/:orgId/notebook/:notebookId/entry/:entryId", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, entryId } = request.params as {
      orgId: string;
      notebookId: string;
      entryId: string;
    };
    await assertNotebookAccess(user, orgId, notebookId);
    const snap = await store().get(entryPath(orgId, notebookId, entryId));
    if (!snap) return reply.code(404).send({ error: "not found" });
    return snap;
  });

  app.patch("/org/:orgId/notebook/:notebookId/entry/:entryId", { schema: { body: entryPatchSchema } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, entryId } = request.params as {
      orgId: string;
      notebookId: string;
      entryId: string;
    };
    await assertNotebookWritable(user, orgId, notebookId);
    const body = request.body as Partial<EntryMetadata>;
    const refPath = entryPath(orgId, notebookId, entryId);
    const snap = await store().get(refPath);
    if (!snap) return reply.code(404).send({ error: "not found" });
    const allowed = [
      "title",
      "authors",
      "phase",
      "date",
      "folderId",
      "order",
      "explorerOrder",
      "isTemplate",
      "hidden",
      "resources",
      "references",
      "assetIds",
      "isValid",
      "validationErrors",
      "tipTapGcsPath",
      "tipTapRev",
      "yjsGcsPath",
      "yjsRev",
    ] as const;
    const existing = withoutId(snap) as EntryMetadata;
    const patch: Record<string, unknown> = { updatedAt: nowIso() };
    for (const key of allowed) {
      if (body[key] !== undefined) patch[key] = body[key];
    }

    const metaTouched =
      body.title !== undefined ||
      body.authors !== undefined ||
      body.date !== undefined ||
      body.phase !== undefined ||
      body.isTemplate !== undefined;
    if (metaTouched) {
      const nbSnap = await store().get(notebookPath(orgId, notebookId));
      const phases = nbSnap
        ? (withoutId(nbSnap) as unknown as NotebookSummary).phases
        : undefined;
      const merged = { ...existing, ...patch } as EntryMetadata;
      const metaErrors = validateEntryMetadataFields(merged, (phases || {}) as Record<string, unknown>);
      const { validationErrors, isValid } = mergeMetadataValidationErrors(
        // Prefer incoming content validation if this patch also sets it; else existing.
        (body.validationErrors as string[] | undefined) ?? existing.validationErrors,
        metaErrors
      );
      patch.validationErrors = validationErrors;
      patch.isValid = isValid;
    }

    await store().update(refPath, omitUndefined(patch));
    if (body.assetIds !== undefined) {
      await syncAssetUsedBy(
        orgId,
        notebookId,
        entryId,
        existing.assetIds ?? [],
        body.assetIds ?? []
      );
    }
    // Re-read so SSE/clients never get a stale snapshot from a concurrent patch race.
    const fresh = await store().get(refPath);
    const result = {
      id: entryId,
      ...(withoutId(fresh || {}) as unknown as EntryMetadata),
    };
    publishNotebookEvent(orgId, notebookId, {
      type: "entry.upserted",
      entryId,
      entry: result as Record<string, unknown>,
      at: String(result.updatedAt || patch.updatedAt),
    });
    void ensureNotebookContributor(orgId, notebookId, user.uid);
    return result;
  });

  async function permanentlyDeleteEntry(
    orgId: string,
    notebookId: string,
    entryId: string,
    meta: EntryMetadata
  ) {
    const refPath = entryPath(orgId, notebookId, entryId);
    await storage.deleteObject(meta.tipTapGcsPath || gcsKeys.tipTap(orgId, notebookId, entryId));
    await storage.deleteObject(meta.yjsGcsPath || gcsKeys.yjs(orgId, notebookId, entryId));
    if (meta.assetIds?.length) {
      await syncAssetUsedBy(orgId, notebookId, entryId, meta.assetIds, []);
    }
    await deleteCollectionDocs(entryCommentsCollection(orgId, notebookId, entryId));
    await store().delete(refPath);
    const ts = nowIso();
    publishNotebookEvent(orgId, notebookId, {
      type: "entry.deleted",
      entryId,
      at: ts,
    });
    return ts;
  }

  /** Soft-delete: move entry to Trash (keeps TipTap/Yjs until permanent purge). */
  app.delete("/org/:orgId/notebook/:notebookId/entry/:entryId", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, entryId } = request.params as {
      orgId: string;
      notebookId: string;
      entryId: string;
    };
    await assertNotebookWritable(user, orgId, notebookId);
    const refPath = entryPath(orgId, notebookId, entryId);
    const snap = await store().get(refPath);
    if (!snap) return reply.code(404).send({ error: "not found" });
    const meta = withoutId(snap) as EntryMetadata;
    if (meta.deletedAt) {
      return { ok: true, id: entryId, deletedAt: meta.deletedAt, alreadyTrashed: true };
    }
    const ts = nowIso();
    await store().update(refPath, { deletedAt: ts, updatedAt: ts });
    const result = { id: entryId, ...meta, deletedAt: ts, updatedAt: ts };
    publishNotebookEvent(orgId, notebookId, {
      type: "entry.upserted",
      entryId,
      entry: result as Record<string, unknown>,
      at: ts,
    });
    return { ok: true, id: entryId, deletedAt: ts };
  });

  app.post("/org/:orgId/notebook/:notebookId/entry/:entryId/restore", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, entryId } = request.params as {
      orgId: string;
      notebookId: string;
      entryId: string;
    };
    await assertNotebookWritable(user, orgId, notebookId);
    const refPath = entryPath(orgId, notebookId, entryId);
    const snap = await store().get(refPath);
    if (!snap) return reply.code(404).send({ error: "not found" });
    const meta = withoutId(snap) as EntryMetadata;
    if (!meta.deletedAt) {
      return { ok: true, id: entryId, ...(meta as object), alreadyRestored: true };
    }
    const ts = nowIso();
    await store().update(refPath, { deletedAt: null, updatedAt: ts });
    const result = { id: entryId, ...meta, deletedAt: null, updatedAt: ts };
    publishNotebookEvent(orgId, notebookId, {
      type: "entry.upserted",
      entryId,
      entry: result as Record<string, unknown>,
      at: ts,
    });
    return result;
  });

  /** Hard-delete TipTap/Yjs + metadata (empty trash / delete forever). */
  app.delete(
    "/org/:orgId/notebook/:notebookId/entry/:entryId/permanent",
    async (request, reply) => {
      const user = getUser(request);
      const { orgId, notebookId, entryId } = request.params as {
        orgId: string;
        notebookId: string;
        entryId: string;
      };
      await assertNotebookWritable(user, orgId, notebookId);
      const refPath = entryPath(orgId, notebookId, entryId);
      const snap = await store().get(refPath);
      if (!snap) return reply.code(404).send({ error: "not found" });
      const meta = withoutId(snap) as EntryMetadata;
      if (!meta.deletedAt) return reply.code(409).send({ error: "entry must be in trash before permanent deletion" });
      await permanentlyDeleteEntry(orgId, notebookId, entryId, meta);
      return { ok: true };
    }
  );

  async function recountEntryComments(orgId: string, notebookId: string, entryId: string) {
    const coll = entryCommentsCollection(orgId, notebookId, entryId);
    const s = store();
    let openCommentCount = 0;
    let commentCount = 0;
    if (s.count) {
      const [total, resolved] = await Promise.all([
        s.count(coll),
        s.count(coll, { where: [{ field: "resolvedAt", op: ">", value: "" }] }),
      ]);
      commentCount = total;
      openCommentCount = Math.max(0, total - resolved);
    } else {
      const rows = await s.query(coll);
      commentCount = rows.length;
      for (const row of rows) {
        const c = withoutId(row) as EntryComment;
        if (!c.resolvedAt) openCommentCount += 1;
      }
    }
    const refPath = entryPath(orgId, notebookId, entryId);
    const snap = await store().get(refPath);
    if (!snap) return;
    const ts = nowIso();
    await store().update(refPath, { openCommentCount, commentCount, updatedAt: ts });
    const result = {
      id: entryId,
      ...(withoutId(snap) as EntryMetadata),
      openCommentCount,
      commentCount,
      updatedAt: ts,
    };
    publishNotebookEvent(orgId, notebookId, {
      type: "entry.upserted",
      entryId,
      entry: result as Record<string, unknown>,
      at: ts,
    });
  }

  app.get(
    "/org/:orgId/notebook/:notebookId/entry/:entryId/comments",
    async (request, reply) => {
      const user = getUser(request);
      const { orgId, notebookId, entryId } = request.params as {
        orgId: string;
        notebookId: string;
        entryId: string;
      };
      await assertNotebookAccess(user, orgId, notebookId);
      const entrySnap = await store().get(entryPath(orgId, notebookId, entryId));
      if (!entrySnap) return reply.code(404).send({ error: "not found" });
      const rows = await store().query(entryCommentsCollection(orgId, notebookId, entryId));
      return rows
        .map((d) => {
          const { id, ...rest } = d as EntryComment & { id: string };
          return { id, ...rest };
        })
        .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
    }
  );

  app.post(
    "/org/:orgId/notebook/:notebookId/entry/:entryId/comments",
    { schema: { body: commentCreateSchema } },
    async (request, reply) => {
      const user = getUser(request);
      const { orgId, notebookId, entryId } = request.params as {
        orgId: string;
        notebookId: string;
        entryId: string;
      };
      await assertNotebookWritable(user, orgId, notebookId);
      const entrySnap = await store().get(entryPath(orgId, notebookId, entryId));
      if (!entrySnap) return reply.code(404).send({ error: "not found" });
      const body = request.body as {
        body?: string;
        anchorQuote?: string;
        id?: string;
        mentionedUids?: string[];
      };
      const text = (body.body || "").trim();
      if (!text) return reply.code(400).send({ error: "body required" });
      const id = (body.id || "").trim() || randomUUID();
      const ts = nowIso();
      const mentionedUids = Array.from(
        new Set((body.mentionedUids || []).map(String).filter((uid) => uid && uid !== user.uid))
      );
      for (const uid of mentionedUids) {
        const om = await store().get(memberPath(orgId, uid));
        if (!om) return reply.code(400).send({ error: `unknown mention: ${uid}` });
      }
      const comment: EntryComment = omitUndefined({
        id,
        entryId,
        body: text,
        createdBy: user.uid,
        createdAt: ts,
        updatedAt: ts,
        anchorQuote: body.anchorQuote?.trim() || undefined,
        mentionedUids: mentionedUids.length ? mentionedUids : undefined,
      }) as EntryComment;
      await store().set(entryCommentPath(orgId, notebookId, entryId, id), comment as unknown as Record<string, unknown>);
      publishNotebookEvent(orgId, notebookId, {
        type: "comment.upserted",
        entryId,
        comment: comment as unknown as Record<string, unknown>,
        at: ts,
      });
      await recountEntryComments(orgId, notebookId, entryId);

      if (mentionedUids.length) {
        const site = (process.env.PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");
        const entryPathUrl = `${site}/org/${orgId}/notebook/${notebookId}/entry/${entryId}`;
        const authorName =
          (await store().get(userPath(user.uid)))?.displayName ||
          user.email ||
          "Someone";
        for (const uid of mentionedUids) {
          if (uid === user.uid) continue;
          const om = withoutId((await store().get(memberPath(orgId, uid)))!) as OrgMember;
          const profile = (await store().get(userPath(uid))) as
            | { email?: string; displayName?: string }
            | null;
          const to = om.email || profile?.email;
          if (!to) continue;
          try {
            if (!(await getEmailPreferences(to)).commentMentions) continue;
            const unsubscribeUrl = `${site}/unsubscribe#token=${await createUnsubscribeToken(to, "commentMentions")}`;
            await notifications.send({
              to,
              template: "comment_mention",
              data: {
                orgId,
                notebookId,
                entryId,
                commentId: id,
                authorName,
                entryPathUrl,
                snippet: text.slice(0, 500),
                siteUrl: site,
                unsubscribeUrl,
              },
            });
          } catch (err) {
            request.log.warn({ err, uid }, "comment mention notify failed");
          }
        }
      }
      return comment;
    }
  );

  app.patch(
    "/org/:orgId/notebook/:notebookId/entry/:entryId/comments/:commentId",
    { schema: { body: commentPatchSchema } },
    async (request, reply) => {
      const user = getUser(request);
      const { orgId, notebookId, entryId, commentId } = request.params as {
        orgId: string;
        notebookId: string;
        entryId: string;
        commentId: string;
      };
      await assertNotebookWritable(user, orgId, notebookId);
      const path = entryCommentPath(orgId, notebookId, entryId, commentId);
      const snap = await store().get(path);
      if (!snap) return reply.code(404).send({ error: "not found" });
      const existing = withoutId(snap) as EntryComment;
      const body = request.body as {
        body?: string;
        resolved?: boolean;
      };
      const ts = nowIso();
      const patch: Record<string, unknown> = { updatedAt: ts };
      if (body.body !== undefined) {
        const text = body.body.trim();
        if (!text) return reply.code(400).send({ error: "body required" });
        patch.body = text;
      }
      if (body.resolved === true) {
        patch.resolvedAt = ts;
        patch.resolvedBy = user.uid;
      } else if (body.resolved === false) {
        patch.resolvedAt = null;
        patch.resolvedBy = null;
      }
      await store().update(path, omitUndefined(patch));
      const comment = { ...existing, ...patch, id: commentId } as EntryComment;
      publishNotebookEvent(orgId, notebookId, {
        type: "comment.upserted",
        entryId,
        comment: comment as unknown as Record<string, unknown>,
        at: ts,
      });
      await recountEntryComments(orgId, notebookId, entryId);
      return comment;
    }
  );

  app.delete(
    "/org/:orgId/notebook/:notebookId/entry/:entryId/comments/:commentId",
    async (request, reply) => {
      const user = getUser(request);
      const { orgId, notebookId, entryId, commentId } = request.params as {
        orgId: string;
        notebookId: string;
        entryId: string;
        commentId: string;
      };
      await assertNotebookWritable(user, orgId, notebookId);
      const path = entryCommentPath(orgId, notebookId, entryId, commentId);
      const snap = await store().get(path);
      if (!snap) return reply.code(404).send({ error: "not found" });
      await store().delete(path);
      const ts = nowIso();
      publishNotebookEvent(orgId, notebookId, {
        type: "comment.deleted",
        entryId,
        commentId,
        at: ts,
      });
      await recountEntryComments(orgId, notebookId, entryId);
      return { ok: true };
    }
  );

  app.get("/org/:orgId/notebook/:notebookId/entry/:entryId/content", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, entryId } = request.params as {
      orgId: string;
      notebookId: string;
      entryId: string;
    };
    await assertNotebookAccess(user, orgId, notebookId);
    const snap = await store().get(entryPath(orgId, notebookId, entryId));
    if (!snap) return reply.code(404).send({ error: "not found" });
    const meta = withoutId(snap) as EntryMetadata;
    const key = meta.tipTapGcsPath || gcsKeys.tipTap(orgId, notebookId, entryId);
    const buf = await storage.getObject(key);
    if (!buf) return reply.code(404).send({ error: "content not found" });
    return JSON.parse(buf.toString("utf8"));
  });

  app.put("/org/:orgId/notebook/:notebookId/entry/:entryId/content", { schema: { body: entryContentSchema } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, entryId } = request.params as {
      orgId: string;
      notebookId: string;
      entryId: string;
    };
    await assertNotebookWritable(user, orgId, notebookId);
    const refPath = entryPath(orgId, notebookId, entryId);
    const snap = await store().get(refPath);
    if (!snap) return reply.code(404).send({ error: "not found" });
    const meta = withoutId(snap) as EntryMetadata;
    const key = meta.tipTapGcsPath || gcsKeys.tipTap(orgId, notebookId, entryId);
    const tipTapRev = (meta.tipTapRev ?? 0) + 1;
    await storage.putObject(key, JSON.stringify(request.body), "application/json");
    await store().update(refPath, { tipTapGcsPath: key, tipTapRev, updatedAt: nowIso() });
    void ensureNotebookContributor(orgId, notebookId, user.uid);
    return { ok: true, tipTapRev, tipTapGcsPath: key };
  });

  // Binary content-type parsers are registered once on the root Fastify app (index.ts).

  // ── Org-scoped assets (People avatars / public CMS media) ───────────────

}
