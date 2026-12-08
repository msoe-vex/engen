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
import { assetCreateSchema } from "../http/validate.js";
import { MemoryStorage, type StoragePort } from "../storage/storagePort.js";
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
} from "./orgHelpers.js";

const MAX_ASSET_BYTES = Number(process.env.MAX_ASSET_BYTES || 50 * 1024 * 1024);

async function buildUploadResponse(
  storage: StoragePort,
  asset: AssetMetadata,
  fallbackPath: string
) {
  if (!(storage instanceof MemoryStorage)) {
    const expiresMs = 15 * 60_000;
    const uploadUrl = await storage.getSignedUrl(
      asset.gcsPath,
      "write",
      expiresMs,
      asset.contentType
    );
    const uploadMethod = uploadUrl.includes("/upload/storage/v1/") ? ("POST" as const) : ("PUT" as const);
    return {
      asset,
      uploadUrl,
      uploadMethod,
      requiredHeaders: { "content-type": asset.contentType },
      expiresAt: new Date(Date.now() + expiresMs).toISOString(),
    };
  }
  return {
    asset,
    uploadPath: fallbackPath,
    uploadUrl: fallbackPath,
    uploadMethod: "PUT" as const,
    requiredHeaders: { "content-type": asset.contentType },
  };
}

async function handleContentUpload(
  request: import("fastify").FastifyRequest,
  reply: import("fastify").FastifyReply,
  storage: StoragePort,
  refPath: string,
  asset: AssetMetadata
) {
  if (!(storage instanceof MemoryStorage)) {
    return reply.code(403).send({ error: "direct upload required" });
  }
  const contentType =
    (typeof request.headers["content-type"] === "string"
      ? request.headers["content-type"].split(";")[0].trim()
      : null) || asset.contentType;
  const body = request.body as NodeJS.ReadableStream | Uint8Array | Buffer | undefined;
  let byteSize: number;
  if (body && typeof (body as NodeJS.ReadableStream).pipe === "function") {
    const result = await storage.putObjectStream(
      asset.gcsPath,
      body as import("node:stream").Readable,
      contentType
    );
    byteSize = result.byteSize;
  } else if (body instanceof Uint8Array || Buffer.isBuffer(body)) {
    const data = Buffer.from(body);
    await storage.putObject(asset.gcsPath, data, contentType);
    byteSize = data.byteLength;
  } else {
    return reply.code(400).send({ error: "expected binary body stream" });
  }
  if (byteSize > MAX_ASSET_BYTES) {
    await safeDeleteObject(storage, asset.gcsPath);
    return reply.code(400).send({ error: "asset exceeds max size" });
  }
  await store().update(refPath, { byteSize, contentType, status: "ready" });
  return { ok: true, byteSize };
}

async function completeAssetUpload(
  reply: import("fastify").FastifyReply,
  storage: StoragePort,
  refPath: string,
  assetId: string,
  asset: AssetMetadata & { status?: string }
) {
  const withId = { ...asset, id: asset.id || assetId };
  if (withId.status === "ready") {
    return { ok: true, asset: withId };
  }
  const stat = await storage.statObject(withId.gcsPath);
  if (!stat) {
    return reply.code(404).send({ error: "uploaded object not found" });
  }
  if (stat.byteSize <= 0 || stat.byteSize > MAX_ASSET_BYTES) {
    await safeDeleteObject(storage, withId.gcsPath);
    return reply.code(400).send({ error: "invalid object size" });
  }
  const expectedType = withId.contentType;
  const actualType = stat.contentType?.split(";")[0].trim();
  if (
    expectedType &&
    expectedType !== "application/octet-stream" &&
    actualType &&
    actualType !== expectedType
  ) {
    await safeDeleteObject(storage, withId.gcsPath);
    return reply.code(400).send({ error: "content-type mismatch" });
  }
  const contentType = actualType || withId.contentType;
  await store().update(refPath, {
    byteSize: stat.byteSize,
    contentType,
    status: "ready",
  });
  return {
    ok: true,
    asset: { ...withId, byteSize: stat.byteSize, contentType, status: "ready" },
  };
}

export async function registerAssetsRoutes(app: FastifyInstance, storage: StoragePort, notifications: NotificationPort) {
  app.post("/org/:orgId/assets", { schema: { body: assetCreateSchema } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId } = request.params as { orgId: string };
    await requireOrgMember(user, orgId, "admin");
    const body = request.body as { contentType?: string; byteSize?: number };
    const id = randomUUID();
    const gcsPath = gcsKeys.orgAsset(orgId, id, "compressed");
    const asset: AssetMetadata & { status?: string } = {
      id,
      contentType: body.contentType || "application/octet-stream",
      byteSize: body.byteSize ?? 0,
      gcsPath,
      createdBy: user.uid,
      createdAt: nowIso(),
      usedBy: [],
      status: "pending",
    };
    await store().set(orgAssetPath(orgId, id), omitUndefined({ ...asset }) as Record<string, unknown>);
    return buildUploadResponse(storage, asset, `/org/${orgId}/assets/${id}/content`);
  });

  app.put("/org/:orgId/assets/:assetId/content", { config: { rawBody: true } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, assetId } = request.params as { orgId: string; assetId: string };
    await requireOrgMember(user, orgId, "admin");
    const refPath = orgAssetPath(orgId, assetId);
    const snap = await store().get(refPath);
    if (!snap) return reply.code(404).send({ error: "not found" });
    return handleContentUpload(request, reply, storage, refPath, withoutId(snap) as AssetMetadata);
  });

  app.post("/org/:orgId/assets/:assetId/complete", async (request, reply) => {
    const user = getUser(request);
    const { orgId, assetId } = request.params as { orgId: string; assetId: string };
    await requireOrgMember(user, orgId, "admin");
    const refPath = orgAssetPath(orgId, assetId);
    const snap = await store().get(refPath);
    if (!snap) return reply.code(404).send({ error: "not found" });
    return completeAssetUpload(reply, storage, refPath, assetId, withoutId(snap) as AssetMetadata & { status?: string });
  });

  app.get("/org/:orgId/assets", async (request) => {
    const user = getUser(request);
    const { orgId } = request.params as { orgId: string };
    await requireOrgMember(user, orgId);
    const snap = await store().query(orgAssetsCollection(orgId));
    return snap.map((d) => withoutId(d));
  });

  app.get("/org/:orgId/assets/:assetId/url", async (request, reply) => {
    const user = getUser(request);
    const { orgId, assetId } = request.params as { orgId: string; assetId: string };
    await requireOrgMember(user, orgId);
    const snap = await store().get(orgAssetPath(orgId, assetId));
    if (!snap) return reply.code(404).send({ error: "not found" });
    const asset = withoutId(snap) as AssetMetadata;
    const url = await storage.getSignedUrl(asset.gcsPath, "read");
    return { url, asset };
  });

  app.delete("/org/:orgId/assets/:assetId", async (request, reply) => {
    const user = getUser(request);
    const { orgId, assetId } = request.params as { orgId: string; assetId: string };
    await requireOrgMember(user, orgId, "admin");
    const refPath = orgAssetPath(orgId, assetId);
    const snap = await store().get(refPath);
    if (!snap) return reply.code(404).send({ error: "not found" });
    const asset = withoutId(snap) as AssetMetadata;
    await safeDeleteObject(storage, asset.gcsPath);
    await safeDeleteObject(storage, asset.gcsPathOriginal);
    await store().delete(refPath);
    return { ok: true };
  });

  app.post("/org/:orgId/notebook/:notebookId/assets", { schema: { body: assetCreateSchema } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    await assertNotebookWritable(user, orgId, notebookId);
    const body = request.body as {
      contentType?: string;
      byteSize?: number;
      usedByEntryId?: string;
    };
    const id = randomUUID();
    const gcsPath = gcsKeys.asset(orgId, notebookId, id, "compressed");
    const usedBy = body.usedByEntryId ? [body.usedByEntryId] : [];
    const asset: AssetMetadata & { status?: string } = {
      id,
      contentType: body.contentType || "application/octet-stream",
      byteSize: body.byteSize ?? 0,
      gcsPath,
      createdBy: user.uid,
      createdAt: nowIso(),
      usedBy,
      status: "pending",
    };
    await store().set(assetPath(orgId, notebookId, id), omitUndefined({ ...asset }) as Record<string, unknown>);
    return buildUploadResponse(
      storage,
      asset,
      `/org/${orgId}/notebook/${notebookId}/assets/${id}/content`
    );
  });

  app.put("/org/:orgId/notebook/:notebookId/assets/:assetId/content", { config: { rawBody: true } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, assetId } = request.params as {
      orgId: string;
      notebookId: string;
      assetId: string;
    };
    await assertNotebookWritable(user, orgId, notebookId);
    const refPath = assetPath(orgId, notebookId, assetId);
    const snap = await store().get(refPath);
    if (!snap) return reply.code(404).send({ error: "not found" });
    return handleContentUpload(request, reply, storage, refPath, withoutId(snap) as AssetMetadata);
  });

  app.post("/org/:orgId/notebook/:notebookId/assets/:assetId/complete", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, assetId } = request.params as {
      orgId: string;
      notebookId: string;
      assetId: string;
    };
    await assertNotebookWritable(user, orgId, notebookId);
    const refPath = assetPath(orgId, notebookId, assetId);
    const snap = await store().get(refPath);
    if (!snap) return reply.code(404).send({ error: "not found" });
    return completeAssetUpload(reply, storage, refPath, assetId, withoutId(snap) as AssetMetadata & { status?: string });
  });

  app.get("/org/:orgId/notebook/:notebookId/assets", async (request) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    await assertNotebookAccess(user, orgId, notebookId);
    const snap = await store().query(assetsCollection(orgId, notebookId));
    return snap.map((d) => withoutId(d));
  });

  app.get("/org/:orgId/notebook/:notebookId/assets/:assetId/url", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, assetId } = request.params as {
      orgId: string;
      notebookId: string;
      assetId: string;
    };
    await assertNotebookAccess(user, orgId, notebookId);
    const snap = await store().get(assetPath(orgId, notebookId, assetId));
    if (!snap) return reply.code(404).send({ error: "not found" });
    const asset = withoutId(snap) as AssetMetadata;
    const url = await storage.getSignedUrl(asset.gcsPath, "read");
    return { url, asset };
  });

  app.delete("/org/:orgId/notebook/:notebookId/assets/:assetId", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, assetId } = request.params as {
      orgId: string;
      notebookId: string;
      assetId: string;
    };
    await assertNotebookWritable(user, orgId, notebookId);
    const refPath = assetPath(orgId, notebookId, assetId);
    const snap = await store().get(refPath);
    if (!snap) return reply.code(404).send({ error: "not found" });
    const asset = withoutId(snap) as AssetMetadata;
    await safeDeleteObject(storage, asset.gcsPath);
    await safeDeleteObject(storage, asset.gcsPathOriginal);
    await store().delete(refPath);
    return { ok: true };
  });

  // ── Compiled PDF exports (versioned) ─────────────────────────────────────

}
