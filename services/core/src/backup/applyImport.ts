import { randomUUID } from "node:crypto";
import {
  assetPath,
  entryPath,
  gcsKeys,
  notebookMemberPath,
  notebookPath,
  parseCompileSettings,
  parseEntryTags,
  type EntryMetadata,
  type NotebookMember,
} from "@engineering-notebook/shared";
import { finishBackupImport } from "../jobs/backupLease.js";
import { omitUndefined } from "../db/sanitize.js";
import type { StoragePort } from "../storage/storagePort.js";

const nowIso = () => new Date().toISOString();
const idPattern = /^[a-zA-Z0-9_-]{1,128}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
type ImportLease = { orgId: string; notebookId: string; jobId: string; leaseId: string };

const invalid = (message: string) => Object.assign(new Error(message), { statusCode: 400 });

/** Readers follow `tipTapGcsPath`, so a lease-specific object stays invisible until commit. */
function stagedContentKey({ orgId, notebookId, leaseId }: ImportLease, entryId: string): string {
  if (!idPattern.test(entryId) || !idPattern.test(leaseId)) throw invalid("Invalid imported entry");
  return `org/${orgId}/notebook/${notebookId}/entry/${entryId}/${leaseId}.json`;
}

async function eachLimited<T>(items: T[], run: (item: T) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < items.length; i += 20) await Promise.all(items.slice(i, i + 20).map(run));
}

function remap(id: unknown, assetIdMap: Record<string, string>): string | undefined {
  return typeof id === "string" ? assetIdMap[id] ?? id : undefined;
}

function remapList(ids: unknown, assetIdMap: Record<string, string>): string[] | undefined {
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string").map((id) => assetIdMap[id] ?? id) : undefined;
}

/** Publish staged backup data and finish the job in one transaction. Absent entries are kept. */
export async function applyBackupImport(opts: ImportLease & {
  orgId: string;
  notebookId: string;
  notebook: Record<string, unknown>;
  members: Record<string, Record<string, unknown>>;
  entries: Record<string, Record<string, unknown>>;
  assetIdMap: Record<string, string>;
  createdBy: string;
  storage: StoragePort;
}): Promise<boolean> {
  const ts = nowIso();
  const { orgId, notebookId, storage } = opts;
  const notebook = opts.notebook;
  const patch: Record<string, unknown> = { updatedAt: ts };
  if (typeof notebook.name === "string" && notebook.name.trim()) patch.name = notebook.name;
  if (typeof notebook.title === "string") patch.title = notebook.title;
  if (typeof notebook.subtitle === "string") patch.subtitle = notebook.subtitle;
  if (notebook.folders && typeof notebook.folders === "object") patch.folders = notebook.folders;
  if (notebook.phases && typeof notebook.phases === "object") patch.phases = notebook.phases;
  const logo = remap(notebook.logoAssetId, opts.assetIdMap);
  if (logo) patch.logoAssetId = logo;
  if (notebook.compileSettings !== undefined) {
    try { patch.compileSettings = parseCompileSettings(notebook.compileSettings); }
    catch { throw invalid("Invalid compile settings"); }
  }
  const assetIds = [...new Set(Object.values(opts.assetIdMap))];
  if (assetIds.some((id) => typeof id !== "string" || !uuidPattern.test(id))) throw invalid("Invalid imported asset");
  const entryIds = Object.keys(opts.entries);
  const contentKeys = entryIds.map((id) => stagedContentKey(opts, id));

  const assets: Array<Record<string, unknown> & { id: string }> = [];
  await eachLimited(assetIds, async (id) => {
    const gcsPath = gcsKeys.asset(orgId, notebookId, id, "compressed");
    const stat = await storage.statObject(gcsPath);
    if (!stat) throw invalid("Imported asset is missing");
    assets.push({ id, contentType: stat.contentType || "application/octet-stream", byteSize: stat.byteSize, gcsPath, createdBy: opts.createdBy, createdAt: ts, usedBy: [], status: "ready" });
  });
  await eachLimited(contentKeys, async (key) => {
    if (!await storage.exists(key)) throw invalid("Imported entry content is missing");
  });
  const tagsById = new Map<string, unknown>();
  for (const [id, meta] of Object.entries(opts.entries)) {
    if (!meta || typeof meta.title !== "string") throw invalid("Invalid imported entry");
    try { if (meta.tags !== undefined) tagsById.set(id, parseEntryTags(meta.tags)); }
    catch { throw invalid("Invalid imported entry tags"); }
  }

  const members: Array<{ path: string; row: Record<string, unknown> }> = [];
  for (const [id, member] of Object.entries(opts.members)) {
    if (!idPattern.test(id) || typeof member?.name !== "string") continue;
    const row: NotebookMember = omitUndefined({
      id,
      name: member.name,
      role: typeof member.role === "string" ? member.role : "Member",
      order: typeof member.order === "number" ? member.order : 0,
      imageAssetId: remap(member.imageAssetId, opts.assetIdMap),
    }) as NotebookMember;
    members.push({ path: notebookMemberPath(orgId, notebookId, id), row: row as Record<string, unknown> });
  }

  let replaced: string[] = [];
  const committed = await finishBackupImport(opts, opts.leaseId, {}, async (tx) => {
    replaced = [];
    const writes: Array<() => void> = [() => tx.set(notebookPath(orgId, notebookId), patch, { merge: true })];
    await eachLimited(assets, async (asset) => {
      const path = assetPath(orgId, notebookId, asset.id);
      if (await tx.get(path)) throw invalid("Imported asset already exists");
      writes.push(() => tx.set(path, asset));
    });
    await eachLimited(members, async ({ path, row }) => {
      if (!await tx.get(path)) writes.push(() => tx.set(path, row));
    });
    await eachLimited(entryIds, async (id) => {
      const meta = opts.entries[id];
      const tags = tagsById.get(id);
      const current = await tx.get(entryPath(orgId, notebookId, id));
      const previous = current as EntryMetadata | null;
      if (previous) replaced.push(previous.tipTapGcsPath || gcsKeys.tipTap(orgId, notebookId, id));
      const yjsGcsPath = gcsKeys.yjs(opts.orgId, opts.notebookId, id);
      const next = omitUndefined({
        ...(current || {}),
        title: meta.title,
        authors: Array.isArray(meta.authors) ? meta.authors : [],
        phase: meta.phase ?? null,
        date: typeof meta.date === "string" ? meta.date : ts.slice(0, 10),
        folderId: meta.folderId ?? null,
        order: typeof meta.order === "number" ? meta.order : 0,
        explorerOrder: typeof meta.explorerOrder === "number" ? meta.explorerOrder : undefined,
        isTemplate: meta.isTemplate === true ? true : meta.isTemplate === false ? false : undefined,
        hidden: typeof meta.hidden === "boolean" ? meta.hidden : undefined,
        tags,
        assetIds: remapList(meta.assetIds, opts.assetIdMap),
        resources: meta.resources,
        references: meta.references,
        tipTapGcsPath: stagedContentKey(opts, id),
        tipTapRev: Number(current?.tipTapRev || 0) + 1,
        yjsGcsPath: (current as EntryMetadata | null)?.yjsGcsPath || yjsGcsPath,
        createdAt: (current as EntryMetadata | null)?.createdAt || (typeof meta.createdAt === "string" ? meta.createdAt : ts),
        updatedAt: ts,
      }) as Record<string, unknown>;
      writes.push(() => tx.set(entryPath(orgId, notebookId, id), next));
    });
    return () => writes.forEach((write) => write());
  });
  // shortcut: staged objects from an import that never commits are left unreferenced; add a sweep if they add up.
  if (committed) await eachLimited(replaced, (key) => storage.deleteObject(key).catch(() => undefined));
  return committed;
}

/** Blob only; its metadata is created by `applyBackupImport`. */
export async function storeImportedAsset(opts: {
  orgId: string;
  notebookId: string;
  contentType: string;
  bytes: Buffer;
  storage: StoragePort;
}): Promise<string> {
  const id = randomUUID();
  await opts.storage.putObject(gcsKeys.asset(opts.orgId, opts.notebookId, id, "compressed"), opts.bytes, opts.contentType || "application/octet-stream");
  return id;
}

export async function storeImportedContent(opts: ImportLease & {
  entryId: string;
  document: unknown;
  storage: StoragePort;
}): Promise<void> {
  await opts.storage.putObject(stagedContentKey(opts, opts.entryId), JSON.stringify(opts.document), "application/json");
}
