import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import {
  NOTEBOOK_SCHEMA_VERSION,
  defaultNotebookAccess,
  memberPath,
  membersCollection,
  profilePath,
  resolveMemberIdentity,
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
  shouldResyncValidationOnPhaseChange,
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
  assertOrgAdminPlus,
  assertNotebookNotArchived,
} from "../rbac.js";

import { getUser } from "../http/authPlugin.js";
import { folderSchema, notebookCreateSchema, notebookMemberSchema, notebookPatchSchema, trashedQuerySchema } from "../http/validate.js";
import type { StoragePort } from "../storage/storagePort.js";
import { publishNotebookEvent, subscribeNotebookEvents } from "../realtime/notebookEvents.js";
import { createJobDispatch } from "../jobs/createJobDispatch.js";
import { enqueueNotebookJob } from "../jobs/enqueueJob.js";
import { getJob } from "../jobs/jobStore.js";
import {
  limitInviteSend,
  rateLimitReply,
} from "../http/rateLimit.js";
import type { NotificationPort } from "../notifications/notificationPort.js";

import {
  store, nowIso, withoutId, deleteCollectionDocs, safeDeletePath, safeDeleteObject,
  purgeNotebookStorage, syncAssetUsedBy, assertNotebookAccess, assertNotebookWritable,
  revalidateNotebookEntryMetadata,
} from "./orgHelpers.js";

export async function registerNotebooksRoutes(app: FastifyInstance, storage: StoragePort, notifications: NotificationPort) {
  app.get("/org/:orgId/notebooks", async (request) => {
    const user = getUser(request);
    const { orgId } = request.params as { orgId: string };
    const role = await requireOrgReader(user, orgId);
    const [rows, memberDoc] = await Promise.all([
      store().query(notebooksCollection(orgId)),
      isServiceAdmin(user) ? Promise.resolve(null) : store().get(memberPath(orgId, user.uid)),
    ]);
    const preloadedTeamIds = new Set(
      Array.isArray(memberDoc?.teamIds) ? (memberDoc.teamIds as string[]) : []
    );
    const out = [];
    for (const d of rows) {
      const data = withoutId(d) as unknown as NotebookSummary;
      if (await canAccessNotebook(user, orgId, data, role, preloadedTeamIds)) {
        out.push({ id: String(d.id), ...data });
      }
    }
    return out;
  });

  app.post("/org/:orgId/notebooks", { schema: { body: notebookCreateSchema }, preValidation: async (request) => { if (request.body === undefined) request.body = {}; } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId } = request.params as { orgId: string };
    // #46: create notebooks is admin+ only
    await requireOrgMember(user, orgId, "admin");
    const body = request.body as {
      name?: string;
      title?: string;
      subtitle?: string;
      logoAssetId?: string;
      access?: NotebookAccess;
    };
    const name = body.name?.trim() || "Untitled Notebook";
    const id = randomUUID();
    const ts = nowIso();
    const summary: NotebookSummary & { id: string } = {
      id,
      schemaVersion: NOTEBOOK_SCHEMA_VERSION,
      orgId,
      name,
      title: body.title?.trim() || name,
      subtitle: body.subtitle?.trim() || undefined,
      logoAssetId: body.logoAssetId,
      folders: {},
      access: body.access ?? defaultNotebookAccess(),
      phases: {},
      createdAt: ts,
      updatedAt: ts,
      createdBy: user.uid,
    };
    await store().set(notebookPath(orgId, id), omitUndefined({ ...summary }) as Record<string, unknown>);
    return summary;
  });

  app.get("/org/:orgId/notebook/:notebookId", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    const snap = await store().get(notebookPath(orgId, notebookId));
    if (!snap) return reply.code(404).send({ error: "not found" });
    const data = withoutId(snap) as NotebookSummary;
    await requireNotebookAccess(user, orgId, data);
    return { id: snap.id, ...data };
  });

  /** SSE: notebook metadata fanout (website uses fetch + Authorization; not EventSource). */
  app.get("/org/:orgId/notebook/:notebookId/events", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    await assertNotebookAccess(user, orgId, notebookId);

    // hijack() skips @fastify/cors onSend — set CORS on the raw stream or the browser
    // cannot read cross-origin SSE from the website (:3000 → :8080).
    const originHeader = request.headers.origin;
    const corsOriginEnv = process.env.CORS_ORIGIN;
    const allowedOrigins = corsOriginEnv
      ? corsOriginEnv.split(",").map((s) => s.trim()).filter(Boolean)
      : null;
    const allowOrigin =
      !allowedOrigins || allowedOrigins.includes("*")
        ? originHeader || "*"
        : originHeader && allowedOrigins.includes(originHeader)
          ? originHeader
          : allowedOrigins[0] || "*";

    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "Access-Control-Allow-Origin": allowOrigin,
      "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      Vary: "Origin",
    });
    const unsub = subscribeNotebookEvents(orgId, notebookId, reply.raw);
    const onClose = () => {
      unsub();
      if (!reply.raw.writableEnded) reply.raw.end();
    };
    request.raw.on("close", onClose);
    request.raw.on("error", onClose);
  });

  app.patch("/org/:orgId/notebook/:notebookId", { schema: { body: notebookPatchSchema } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    const refPath = notebookPath(orgId, notebookId);
    const snap = await store().get(refPath);
    if (!snap) return reply.code(404).send({ error: "not found" });
    const existing = withoutId(snap) as NotebookSummary;
    const callerRole = await requireNotebookAccess(user, orgId, existing);
    // #46: settings + contributors list are admin+ (entry auto-add stays separate)
    assertOrgAdminPlus(
      callerRole,
      user,
      "Only admins and owners can edit notebook settings and contributors"
    );
    const body = request.body as Partial<NotebookSummary>;
    if (body.phases !== undefined) {
      if (!body.phases || typeof body.phases !== "object" || Array.isArray(body.phases)) {
        return reply.code(400).send({ error: "phases must be an object" });
      }
      const previous = existing.phases || {};
      if (Object.keys(previous).some((id) => !(id in body.phases!))) {
        return reply.code(409).send({ error: "Use the phase Trash actions to remove a phase" });
      }
      if (Object.keys(previous).some((id) => Boolean(previous[id]?.deletedAt) !== Boolean(body.phases![id]?.deletedAt))) {
        return reply.code(409).send({ error: "Use the phase Trash actions to change a phase's deleted state" });
      }
    }
    const patch: Record<string, unknown> = { updatedAt: nowIso() };
    for (const key of [
      "name",
      "title",
      "subtitle",
      "logoAssetId",
      "folders",
      "access",
      "phases",
      "latestExportId",
      "publicExportId",
      "archivedAt",
    ] as const) {
      if (body[key] !== undefined) patch[key] = body[key];
    }
    if (body.contributorUids !== undefined) {
      if (!Array.isArray(body.contributorUids)) {
        return reply.code(400).send({ error: "contributorUids must be an array" });
      }
      const uids = body.contributorUids.map(String);
      for (const uid of uids) {
        const om = await store().get(memberPath(orgId, uid));
        if (!om) return reply.code(400).send({ error: `unknown org member: ${uid}` });
      }
      patch.contributorUids = uids;
    }

    // Public share link (already admin+ via assertOrgAdminPlus above)
    if (
      body.publicAccess !== undefined ||
      body.publicKey !== undefined ||
      (body as { revokePublic?: boolean }).revokePublic
    ) {
      // Link-share only: "public" is accepted as an alias of "unlisted".
      const rawAccess = body.publicAccess ?? existing.publicAccess ?? "off";
      if (rawAccess !== "off" && rawAccess !== "unlisted" && rawAccess !== "public") {
        return reply.code(400).send({ error: "invalid publicAccess" });
      }
      const access = rawAccess === "public" ? "unlisted" : rawAccess;
      const normalizePublicKey = (raw: string) =>
        raw
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, "-")
          .replace(/^-+|-+$/g, "");
      /** Full UUID (with hyphens) or 32-hex; legacy notebookId prefixes were ~12 chars. */
      const isStrongPublicKey = (k: string) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k) ||
        /^[0-9a-f]{32}$/i.test(k);
      let key = "";
      if (body.publicKey !== undefined) {
        key = normalizePublicKey(String(body.publicKey));
      } else if (existing.publicKey && isStrongPublicKey(existing.publicKey)) {
        key = normalizePublicKey(existing.publicKey);
      }
      if ((body as { revokePublic?: boolean }).revokePublic || access === "off") {
        if (existing.publicKey) {
          await safeDeletePath(publicNotebookKeyPath(orgId, existing.publicKey));
        }
        patch.publicAccess = "off";
        patch.publicKey = null;
        patch.publicExportId = null;
        patch.publishedAt = null;
        patch.publishedBy = null;
      } else {
        // Unguessable share token (full UUID). Legacy short prefixes are reminted.
        if (!key) key = randomUUID();
        if (key !== existing.publicKey) {
          const taken = await store().get(publicNotebookKeyPath(orgId, key));
          if (taken && (withoutId(taken) as { notebookId?: string }).notebookId !== notebookId) {
            return reply.code(409).send({ error: "public_key_taken" });
          }
          if (existing.publicKey) {
            await safeDeletePath(publicNotebookKeyPath(orgId, existing.publicKey));
          }
          await store().set(publicNotebookKeyPath(orgId, key), {
            notebookId,
            updatedAt: nowIso(),
          } as Record<string, unknown>);
        } else if (!existing.publicKey) {
          await store().set(publicNotebookKeyPath(orgId, key), {
            notebookId,
            updatedAt: nowIso(),
          } as Record<string, unknown>);
        }
        patch.publicAccess = "unlisted";
        patch.publicKey = key;
        patch.publishedAt = existing.publishedAt || nowIso();
        patch.publishedBy = existing.publishedBy || user.uid;
        // Bind public PDF to an explicit export, else latest compile.
        if (body.publicExportId !== undefined) {
          patch.publicExportId = body.publicExportId || null;
        } else if (!existing.publicExportId && existing.latestExportId) {
          patch.publicExportId = existing.latestExportId;
        }
      }
    }

    await store().update(refPath, omitUndefined(patch));
    const merged = { id: notebookId, ...existing, ...patch };
    publishNotebookEvent(orgId, notebookId, {
      type: "notebook.updated",
      notebook: merged as Record<string, unknown>,
      at: String(patch.updatedAt),
    });
    if (
      body.phases !== undefined &&
      shouldResyncValidationOnPhaseChange(
        existing.phases as Record<string, unknown> | undefined,
        body.phases as Record<string, unknown>
      )
    ) {
      // Await so Settings save + client refresh see updated entry validity
      // (prior fire-and-forget raced with refresh and left explorer warnings stale).
      try {
        await revalidateNotebookEntryMetadata(orgId, notebookId, body.phases);
      } catch (err: unknown) {
        console.warn("[revalidate] notebook phases", orgId, notebookId, err);
      }
    }
    return merged;
  });

  async function mutatePhase(request: import("fastify").FastifyRequest, reply: import("fastify").FastifyReply, action: "trash" | "restore" | "purge") {
    const user = getUser(request);
    const { orgId, notebookId, phaseId } = request.params as { orgId: string; notebookId: string; phaseId: string };
    const { role } = await assertNotebookWritable(user, orgId, notebookId);
    assertOrgAdminPlus(role, user, "Only admins and owners can edit notebook phases");
    const path = notebookPath(orgId, notebookId);
    const notebook = await store().get(path);
    if (!notebook) return reply.code(404).send({ error: "not found" });
    const phases = { ...((notebook.phases || {}) as NonNullable<NotebookSummary["phases"]>) };
    const phase = phases[phaseId];
    if (!phase) return reply.code(404).send({ error: "phase not found" });
    if (action === "trash" && phase.deletedAt) return { ok: true, alreadyTrashed: true };
    if (action === "restore" && !phase.deletedAt) return { ok: true, alreadyRestored: true };
    if (action === "purge") {
      if (!phase.deletedAt) return reply.code(409).send({ error: "phase must be in trash before permanent deletion" });
      delete phases[phaseId];
    } else {
      phases[phaseId] = { ...phase, deletedAt: action === "trash" ? nowIso() : null };
    }
    const updatedAt = nowIso();
    await store().update(path, { phases, updatedAt });
    if (action !== "purge") await revalidateNotebookEntryMetadata(orgId, notebookId, phases);
    publishNotebookEvent(orgId, notebookId, { type: "notebook.updated", notebook: { id: notebookId, phases, updatedAt }, at: updatedAt });
    return { ok: true, phases };
  }

  app.delete("/org/:orgId/notebook/:notebookId/phases/:phaseId", (request, reply) => mutatePhase(request, reply, "trash"));
  app.post("/org/:orgId/notebook/:notebookId/phases/:phaseId/restore", (request, reply) => mutatePhase(request, reply, "restore"));
  app.delete("/org/:orgId/notebook/:notebookId/phases/:phaseId/permanent", (request, reply) => mutatePhase(request, reply, "purge"));

  app.post("/org/:orgId/notebook/:notebookId/archive", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    const refPath = notebookPath(orgId, notebookId);
    const snap = await store().get(refPath);
    if (!snap) return reply.code(404).send({ error: "not found" });
    const existing = withoutId(snap) as NotebookSummary;
    const callerRole = await requireNotebookAccess(user, orgId, existing);
    if (callerRole !== "owner" && callerRole !== "admin" && !isServiceAdmin(user)) {
      return reply.code(403).send({ error: "Only admins and owners can archive notebooks" });
    }
    const ts = nowIso();
    const patch = { archivedAt: ts, updatedAt: ts };
    await store().update(refPath, patch);
    const merged = { id: notebookId, ...existing, ...patch };
    publishNotebookEvent(orgId, notebookId, {
      type: "notebook.updated",
      notebook: merged as Record<string, unknown>,
      at: ts,
    });
    return merged;
  });

  app.post("/org/:orgId/notebook/:notebookId/unarchive", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    const refPath = notebookPath(orgId, notebookId);
    const snap = await store().get(refPath);
    if (!snap) return reply.code(404).send({ error: "not found" });
    const existing = withoutId(snap) as NotebookSummary;
    const callerRole = await requireNotebookAccess(user, orgId, existing);
    if (callerRole !== "owner" && callerRole !== "admin" && !isServiceAdmin(user)) {
      return reply.code(403).send({ error: "Only admins and owners can unarchive notebooks" });
    }
    const ts = nowIso();
    const patch = { archivedAt: null, updatedAt: ts };
    await store().update(refPath, patch);
    const merged = { id: notebookId, ...existing, ...patch };
    publishNotebookEvent(orgId, notebookId, {
      type: "notebook.updated",
      notebook: merged as Record<string, unknown>,
      at: ts,
    });
    return merged;
  });

  app.delete("/org/:orgId/notebook/:notebookId", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    await requireOrgMember(user, orgId, "admin");
    const refPath = notebookPath(orgId, notebookId);
    const snap = await store().get(refPath);
    if (!snap) return reply.code(404).send({ error: "not found" });
    await purgeNotebookStorage(storage, orgId, notebookId);
    await store().delete(refPath);
    return { ok: true };
  });

  // ── Folders (mutate notebook.folders map without full replace) ──────────

  app.post("/org/:orgId/notebook/:notebookId/folders", { schema: { body: { ...folderSchema, required: ["name"] } } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    const body = request.body as { name?: string; parentId?: string | null; order?: number };
    const name = body.name?.trim();
    if (!name) return reply.code(400).send({ error: "name required" });
    const refPath = notebookPath(orgId, notebookId);
    const snap = await store().get(refPath);
    if (!snap) return reply.code(404).send({ error: "not found" });
    const nb = withoutId(snap) as NotebookSummary;
    await requireNotebookAccess(user, orgId, nb);
    assertNotebookNotArchived(nb);
    const id = randomUUID();
    const folder: NotebookFolder = {
      name,
      parentId: body.parentId ?? null,
      order: body.order ?? Object.keys(nb.folders ?? {}).length,
    };
    const folders = { ...(nb.folders ?? {}), [id]: folder };
    const ts = nowIso();
    await store().update(refPath, { folders, updatedAt: ts });
    publishNotebookEvent(orgId, notebookId, {
      type: "notebook.updated",
      notebook: { id: notebookId, folders, updatedAt: ts },
      at: ts,
    });
    return { id, folder, folders };
  });

  app.patch("/org/:orgId/notebook/:notebookId/folders/:folderId", { schema: { body: folderSchema } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, folderId } = request.params as {
      orgId: string;
      notebookId: string;
      folderId: string;
    };
    const body = request.body as Partial<NotebookFolder>;
    const refPath = notebookPath(orgId, notebookId);
    const snap = await store().get(refPath);
    if (!snap) return reply.code(404).send({ error: "not found" });
    const nb = withoutId(snap) as NotebookSummary;
    await requireNotebookAccess(user, orgId, nb);
    assertNotebookNotArchived(nb);
    const existing = nb.folders?.[folderId];
    if (!existing) return reply.code(404).send({ error: "folder not found" });
    const folder: NotebookFolder = {
      name: body.name?.trim() || existing.name,
      parentId: body.parentId !== undefined ? body.parentId : existing.parentId,
      order: body.order !== undefined ? body.order : existing.order,
    };
    const folders = { ...(nb.folders ?? {}), [folderId]: folder };
    const ts = nowIso();
    await store().update(refPath, { folders, updatedAt: ts });
    publishNotebookEvent(orgId, notebookId, {
      type: "notebook.updated",
      notebook: { id: notebookId, folders, updatedAt: ts },
      at: ts,
    });
    return { id: folderId, folder, folders };
  });

  app.delete("/org/:orgId/notebook/:notebookId/folders/:folderId", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, folderId } = request.params as {
      orgId: string;
      notebookId: string;
      folderId: string;
    };
    const refPath = notebookPath(orgId, notebookId);
    const snap = await store().get(refPath);
    if (!snap) return reply.code(404).send({ error: "not found" });
    const nb = withoutId(snap) as NotebookSummary;
    await requireNotebookAccess(user, orgId, nb);
    assertNotebookNotArchived(nb);
    const existingFolder = nb.folders?.[folderId];
    if (!existingFolder) return reply.code(404).send({ error: "folder not found" });
    // Promote children one level up (to this folder's parent), do not delete them.
    const promoteTo =
      existingFolder.parentId && nb.folders?.[existingFolder.parentId]
        ? existingFolder.parentId
        : null;
    const entries = await store().query(entriesCollection(orgId, notebookId), {
      where: [{ field: "folderId", op: "==", value: folderId }],
    });
    const batchOps: DocumentBatchOp[] = [];
    const ts = nowIso();
    let entriesMoved = false;
    for (const doc of entries) {
      const id = String(doc.id);
      const meta = withoutId(doc) as unknown as EntryMetadata;
      if (meta.folderId === folderId) {
        batchOps.push({
          op: "update",
          path: entryPath(orgId, notebookId, id),
          data: { folderId: promoteTo, updatedAt: ts },
        });
        entriesMoved = true;
      }
    }
    const folders = { ...(nb.folders ?? {}) };
    for (const [fid, folder] of Object.entries(folders)) {
      if (fid === folderId) continue;
      if (folder.parentId === folderId) {
        folders[fid] = { ...folder, parentId: promoteTo };
      }
    }
    delete folders[folderId];
    batchOps.push({
      op: "update",
      path: refPath,
      data: { folders, updatedAt: ts },
    });
    await store().batch(batchOps);
    publishNotebookEvent(orgId, notebookId, {
      type: "notebook.updated",
      notebook: { id: notebookId, folders, updatedAt: ts },
      at: ts,
    });
    if (entriesMoved) {
      publishNotebookEvent(orgId, notebookId, { type: "entries.changed", at: ts });
    }
    return { ok: true, folders };
  });

  // ── Notebook contributors (org member uids on notebook.contributorUids) ─



  app.get("/org/:orgId/notebook/:notebookId/members", { schema: { querystring: trashedQuerySchema } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    const trashed = String((request.query as { trashed?: string }).trashed || "") === "1";
    const nb = await store().get(notebookPath(orgId, notebookId));
    if (!nb) return reply.code(404).send({ error: "not found" });
    const nbData = withoutId(nb) as NotebookSummary;
    await requireNotebookAccess(user, orgId, nbData);

    // Soft-trashed legacy roster docs only (new model has no trash).
    if (trashed) {
      const snap = await store().query(notebookMembersCollection(orgId, notebookId));
      return snap
        .map((d) => ({ id: d.id, ...withoutId(d) }) as NotebookMember & { id: string })
        .filter((m) => Boolean(m.deletedAt));
    }

    const uids = nbData.contributorUids || [];
    if (uids.length) {
      const rows = await Promise.all(
        uids.map(async (uid, order) => {
          const omSnap = await store().get(memberPath(orgId, uid));
          if (!omSnap) return null;
          const om = withoutId(omSnap) as OrgMember;
          const profile = (await store().get(profilePath(uid))) as {
            displayName?: string;
            imageAssetId?: string;
          } | null;
          const identity = resolveMemberIdentity(om, profile);
          return {
            id: uid,
            name: identity.displayName,
            role: om.title || "Member",
            order,
            imageAssetId: identity.imageAssetId,
            useProfileAvatar: identity.useProfileAvatar,
            orgMemberUid: uid,
          };
        })
      );
      return rows.filter(Boolean);
    }

    // Legacy notebook members collection (pre–contributorUids).
    const snap = await store().query(notebookMembersCollection(orgId, notebookId));
    return snap
      .map((d) => ({ id: d.id, ...withoutId(d) }) as NotebookMember & { id: string })
      .filter((m) => !m.deletedAt);
  });

  app.post("/org/:orgId/notebook/:notebookId/members", { schema: { body: { ...notebookMemberSchema, required: ["name"] } } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    const nb = await store().get(notebookPath(orgId, notebookId));
    if (!nb) return reply.code(404).send({ error: "not found" });
    const nbData = withoutId(nb) as NotebookSummary;
    const role = await requireNotebookAccess(user, orgId, nbData);
    assertOrgAdminPlus(role, user, "Only admins and owners can edit contributors");
    assertNotebookNotArchived(nbData);
    const body = request.body as Partial<NotebookMember> & { id?: string };
    const name = body.name?.trim();
    if (!name) return reply.code(400).send({ error: "name required" });
    const id = body.id || randomUUID();
    const member: NotebookMember = omitUndefined({
      id,
      name,
      role: body.role?.trim() || "Member",
      order: body.order ?? 0,
      imageAssetId: body.imageAssetId,
      orgMemberUid: body.orgMemberUid,
    }) as NotebookMember;
    await store().set(notebookMemberPath(orgId, notebookId, id), member as Record<string, unknown>);
    return member;
  });

  app.patch("/org/:orgId/notebook/:notebookId/members/:memberId", { schema: { body: notebookMemberSchema } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, memberId } = request.params as {
      orgId: string;
      notebookId: string;
      memberId: string;
    };
    const nb = await store().get(notebookPath(orgId, notebookId));
    if (!nb) return reply.code(404).send({ error: "not found" });
    const nbData = withoutId(nb) as NotebookSummary;
    const role = await requireNotebookAccess(user, orgId, nbData);
    assertOrgAdminPlus(role, user, "Only admins and owners can edit contributors");
    assertNotebookNotArchived(nbData);
    const refPath = notebookMemberPath(orgId, notebookId, memberId);
    const snap = await store().get(refPath);
    if (!snap) return reply.code(404).send({ error: "not found" });
    const body = request.body as Partial<NotebookMember> & { orgMemberUid?: string | null };
    const patch: Record<string, unknown> = {};
    for (const key of ["name", "role", "order", "imageAssetId"] as const) {
      if (body[key] !== undefined) patch[key] = body[key];
    }
    if (body.orgMemberUid !== undefined) {
      patch.orgMemberUid = body.orgMemberUid || null;
      if (body.orgMemberUid) {
        const orgMem = await store().get(memberPath(orgId, body.orgMemberUid));
        if (!orgMem) return reply.code(400).send({ error: "org member not found" });
        const om = withoutId(orgMem) as unknown as OrgMember;
        if (body.name === undefined && om.displayName) patch.name = om.displayName;
        if (body.imageAssetId === undefined && om.imageAssetId) patch.imageAssetId = om.imageAssetId;
      }
    }
    await store().update(refPath, omitUndefined(patch));
    const next = { ...withoutId(snap), ...patch } as Record<string, unknown>;
    return { id: memberId, ...next };
  });

  app.delete("/org/:orgId/notebook/:notebookId/members/:memberId", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, memberId } = request.params as {
      orgId: string;
      notebookId: string;
      memberId: string;
    };
    const nb = await store().get(notebookPath(orgId, notebookId));
    if (!nb) return reply.code(404).send({ error: "not found" });
    const nbData = withoutId(nb) as NotebookSummary;
    const role = await requireNotebookAccess(user, orgId, nbData);
    assertOrgAdminPlus(role, user, "Only admins and owners can edit contributors");
    assertNotebookNotArchived(nbData);
    const refPath = notebookMemberPath(orgId, notebookId, memberId);
    const snap = await store().get(refPath);
    if (!snap) return reply.code(404).send({ error: "not found" });
    const existing = withoutId(snap) as NotebookMember;
    if (existing.deletedAt) {
      return { ok: true, id: memberId, deletedAt: existing.deletedAt, alreadyTrashed: true };
    }
    const ts = nowIso();
    await store().update(refPath, { deletedAt: ts });
    return { ok: true, id: memberId, deletedAt: ts };
  });

  app.post(
    "/org/:orgId/notebook/:notebookId/members/:memberId/restore",
    async (request, reply) => {
      const user = getUser(request);
      const { orgId, notebookId, memberId } = request.params as {
        orgId: string;
        notebookId: string;
        memberId: string;
      };
      const nb = await store().get(notebookPath(orgId, notebookId));
      if (!nb) return reply.code(404).send({ error: "not found" });
      const nbData = withoutId(nb) as NotebookSummary;
      const role = await requireNotebookAccess(user, orgId, nbData);
      assertOrgAdminPlus(role, user, "Only admins and owners can edit contributors");
      assertNotebookNotArchived(nbData);
      const refPath = notebookMemberPath(orgId, notebookId, memberId);
      const snap = await store().get(refPath);
      if (!snap) return reply.code(404).send({ error: "not found" });
      await store().update(refPath, { deletedAt: null });
      return { id: memberId, ...withoutId(snap), deletedAt: null };
    }
  );

  app.delete(
    "/org/:orgId/notebook/:notebookId/members/:memberId/permanent",
    async (request, reply) => {
      const user = getUser(request);
      const { orgId, notebookId, memberId } = request.params as {
        orgId: string;
        notebookId: string;
        memberId: string;
      };
      const nb = await store().get(notebookPath(orgId, notebookId));
      if (!nb) return reply.code(404).send({ error: "not found" });
      const nbData = withoutId(nb) as NotebookSummary;
      const role = await requireNotebookAccess(user, orgId, nbData);
      assertOrgAdminPlus(role, user, "Only admins and owners can edit contributors");
      assertNotebookNotArchived(nbData);
      const refPath = notebookMemberPath(orgId, notebookId, memberId);
      const snap = await store().get(refPath);
      if (!snap) return reply.code(404).send({ error: "not found" });
      if (!snap.deletedAt) return reply.code(409).send({ error: "contributor must be in trash before permanent deletion" });
      await store().delete(refPath);
      return { ok: true };
    }
  );

}
