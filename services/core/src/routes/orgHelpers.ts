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
  inviteCreateSchema,
  parseBody,
} from "../http/validate.js";
import type { NotificationPort } from "../notifications/notificationPort.js";

export async function ensureNotebookContributor(orgId: string, notebookId: string, uid: string) {
  if (!uid) return;
  try {
    const nbRef = notebookPath(orgId, notebookId);
    const nb = (await store().get(nbRef)) as NotebookSummary | null;
    if (!nb) return;
    const existingUids = Array.isArray(nb.contributorUids) ? [...nb.contributorUids] : [];
    if (!existingUids.includes(uid)) {
      existingUids.push(uid);
      const ts = nowIso();
      await store().update(nbRef, { contributorUids: existingUids, updatedAt: ts });
      publishNotebookEvent(orgId, notebookId, {
        type: "notebook.updated",
        notebook: { id: notebookId, contributorUids: existingUids, updatedAt: ts },
        at: ts,
      });
    }
  } catch (err) {
    console.warn("failed to auto-add notebook contributor", { err, orgId, notebookId, uid });
  }
}

export const store = () => getDocumentStore();

export const jobDispatch = createJobDispatch();

export const RESERVED_SLUGS = new Set([
  "admin",
  "api",
  "o",
  "orgs",
  "n",
  "help",
  "about",
  "account",
  "login",
  "public",
]);

export function normalizeOrgSlug(raw: string): string | null {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  if (!slug || slug.length < 2) return null;
  return slug;
}

/** Generate a unique slug from an organization name with automatic collision resolution. */
export async function generateUniqueOrgSlug(
  name: string,
  store: ReturnType<typeof getDocumentStore>
): Promise<string> {
  let base = normalizeOrgSlug(name);
  if (!base || RESERVED_SLUGS.has(base)) {
    base = base ? `org-${base}` : "org";
  }
  // Try base first
  let candidate = base.slice(0, 64);
  const existing = await store.get(orgSlugPath(candidate));
  if (!existing && !RESERVED_SLUGS.has(candidate)) {
    return candidate;
  }
  // Collision loop with increasing -2, -3 suffix
  let suffix = 2;
  while (suffix < 10000) {
    const suffixStr = `-${suffix}`;
    const truncatedBase = base.slice(0, 64 - suffixStr.length).replace(/-+$/, "");
    candidate = `${truncatedBase}${suffixStr}`;
    const taken = await store.get(orgSlugPath(candidate));
    if (!taken && !RESERVED_SLUGS.has(candidate)) {
      return candidate;
    }
    suffix++;
  }
  return `${base.slice(0, 50)}-${randomUUID().slice(0, 8)}`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function resolveInviteStatus(invite: Invite): InviteStatus {
  if (invite.status === "accepted" || invite.status === "revoked" || invite.status === "pending") {
    return invite.status;
  }
  if (invite.acceptedAt) return "accepted";
  return "pending";
}

/** Strip DocumentStore `id` so the remaining fields match prior `.data()` shapes. */
export function withoutId<T extends Record<string, unknown>>(doc: T): Omit<T, "id"> {
  const { id: _id, ...rest } = doc;
  return rest;
}

export async function safeDeletePath(path: string) {
  try {
    await getDocumentStore().delete(path);
  } catch {
    // ignore missing / race
  }
}

/** Recompute title/authors/date/phase validity for all entries (keeps resource/ref errors). */
export async function revalidateNotebookEntryMetadata(
  orgId: string,
  notebookId: string,
  phases: NotebookSummary["phases"] | undefined
) {
  const store = getDocumentStore();
  const docs = await store.query(entriesCollection(orgId, notebookId));
  if (docs.length === 0) return;
  const phaseMap = (phases || {}) as Record<string, unknown>;
  const ts = nowIso();
  let ops: DocumentBatchOp[] = [];
  const flush = async () => {
    if (ops.length === 0) return;
    await store.batch(ops);
    ops = [];
  };
  const changed: Array<{ id: string; entry: EntryMetadata }> = [];
  for (const doc of docs) {
    const id = String(doc.id);
    const entry = withoutId(doc) as unknown as EntryMetadata;
    const metaErrors = validateEntryMetadataFields(entry, phaseMap);
    const { validationErrors, isValid } = mergeMetadataValidationErrors(
      entry.validationErrors,
      metaErrors
    );
    const prev = entry.validationErrors || [];
    const same =
      entry.isValid === isValid &&
      prev.length === validationErrors.length &&
      prev.every((e, i) => e === validationErrors[i]);
    if (same) continue;
    const next = { ...entry, validationErrors, isValid, updatedAt: ts };
    ops.push({
      op: "update",
      path: entryPath(orgId, notebookId, id),
      data: { validationErrors, isValid, updatedAt: ts },
    });
    changed.push({ id, entry: next });
    if (ops.length >= 400) await flush();
  }
  await flush();
  for (const row of changed) {
    publishNotebookEvent(orgId, notebookId, {
      type: "entry.upserted",
      entryId: row.id,
      entry: { id: row.id, ...row.entry } as Record<string, unknown>,
      at: ts,
    });
  }
}

export async function deleteCollectionDocs(collectionPath: string) {
  const store = getDocumentStore();
  const docs = await store.query(collectionPath);
  if (docs.length === 0) return;
  await store.batch(
    docs.map((d) => ({ op: "delete" as const, path: `${collectionPath}/${d.id}` }))
  );
}

export async function safeDeleteObject(storage: StoragePort, key: string | undefined | null) {
  if (!key) return;
  try {
    await storage.deleteObject(key);
  } catch (err) {
    console.warn("[storage] deleteObject failed", key, err);
  }
}

/** Delete metadata children + GCS blobs for one notebook. */
export async function purgeNotebookStorage(
  storage: StoragePort,
  orgId: string,
  notebookId: string
) {
  const store = getDocumentStore();
  const entries = await store.query(entriesCollection(orgId, notebookId));
  for (const doc of entries) {
    const id = String(doc.id);
    const meta = withoutId(doc) as unknown as EntryMetadata;
    await safeDeleteObject(storage, meta.tipTapGcsPath || gcsKeys.tipTap(orgId, notebookId, id));
    await safeDeleteObject(storage, meta.yjsGcsPath || gcsKeys.yjs(orgId, notebookId, id));
    await deleteCollectionDocs(entryCommentsCollection(orgId, notebookId, id));
  }
  const assets = await store.query(assetsCollection(orgId, notebookId));
  for (const doc of assets) {
    const asset = withoutId(doc) as unknown as AssetMetadata;
    await safeDeleteObject(storage, asset.gcsPath);
    await safeDeleteObject(storage, asset.gcsPathOriginal);
  }
  const rubrics = await store.query(rubricsCollection(orgId, notebookId));
  for (const doc of rubrics) {
    const sourceGcsPath = typeof doc.sourceGcsPath === "string" ? doc.sourceGcsPath : undefined;
    if (sourceGcsPath) await safeDeleteObject(storage, sourceGcsPath);
  }
  const exports = await store.query(compileExportsCollection(orgId, notebookId));
  for (const doc of exports) {
    const pdfGcsPath = typeof doc.pdfGcsPath === "string" ? doc.pdfGcsPath : undefined;
    if (pdfGcsPath) await safeDeleteObject(storage, pdfGcsPath);
  }
  await safeDeleteObject(storage, gcsKeys.exportPdf(orgId, notebookId, "latest"));
  await deleteCollectionDocs(judgmentsCollection(orgId, notebookId));
  await deleteCollectionDocs(rubricsCollection(orgId, notebookId));
  await deleteCollectionDocs(compileExportsCollection(orgId, notebookId));
  await deleteCollectionDocs(notebookShareLinksCollection(orgId, notebookId));
  await deleteCollectionDocs(jobsCollection(orgId, notebookId));
  await deleteCollectionDocs(`${notebookPath(orgId, notebookId)}/jobLock`);
  await deleteCollectionDocs(entriesCollection(orgId, notebookId));
  await deleteCollectionDocs(assetsCollection(orgId, notebookId));
  await deleteCollectionDocs(notebookMembersCollection(orgId, notebookId));
}

export async function syncAssetUsedBy(
  orgId: string,
  notebookId: string,
  entryId: string,
  oldIds: string[],
  newIds: string[]
) {
  const store = getDocumentStore();
  const oldSet = new Set(oldIds);
  const newSet = new Set(newIds);
  for (const id of newSet) {
    if (oldSet.has(id)) continue;
    const path = assetPath(orgId, notebookId, id);
    const snap = await store.get(path);
    if (!snap) continue;
    const usedBy = [...(((snap as unknown as AssetMetadata).usedBy || []) as string[])];
    if (!usedBy.includes(entryId)) {
      usedBy.push(entryId);
      await store.update(path, { usedBy });
    }
  }
  for (const id of oldSet) {
    if (newSet.has(id)) continue;
    const path = assetPath(orgId, notebookId, id);
    const snap = await store.get(path);
    if (!snap) continue;
    const usedBy = (((snap as unknown as AssetMetadata).usedBy || []) as string[]).filter(
      (e) => e !== entryId
    );
    await store.update(path, { usedBy });
  }
}

export async function assertNotebookAccess(
  user: ReturnType<typeof getUser>,
  orgId: string,
  notebookId: string,
  opts?: { write?: boolean }
): Promise<{ notebook: NotebookSummary; role: OrgRole }> {
  const data = await getDocumentStore().get(notebookPath(orgId, notebookId));
  if (!data) {
    const err = new Error("not found");
    (err as Error & { statusCode: number }).statusCode = 404;
    throw err;
  }
  const notebook = data as unknown as NotebookSummary;
  const role = await requireNotebookAccess(user, orgId, notebook, {
    write: opts?.write === true,
  });
  return { notebook, role };
}

export async function assertNotebookWritable(
  user: ReturnType<typeof getUser>,
  orgId: string,
  notebookId: string
): Promise<{ notebook: NotebookSummary; role: OrgRole }> {
  const result = await assertNotebookAccess(user, orgId, notebookId, { write: true });
  assertNotebookNotArchived(result.notebook);
  return result;
}
