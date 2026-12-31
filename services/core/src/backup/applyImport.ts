import { createHash, randomUUID } from "node:crypto";
import {
  MAX_COMPILE_EXPORTS,
  isValidPdf,
  compileExportPath,
  compileExportsCollection,
  entriesCollection,
  selectBackupEntries,
  type BackupImportOptions,
  type BackupImportResult,
  type BackupPreview,
  type BackupScope,
  type CompileExport,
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
import { getDocumentStore } from "../db/documentStore.js";
import { publishNotebookEvent } from "../realtime/notebookEvents.js";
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
  return typeof id === "string" && Object.hasOwn(assetIdMap, id) ? assetIdMap[id] : undefined;
}

function remapList(ids: unknown, assetIdMap: Record<string, string>): string[] | undefined {
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string").flatMap((id) => remap(id, assetIdMap) ?? []) : undefined;
}

type PublicationRef = { id: string; sha256: string };
type ImportedPublication = PublicationRef & { stagedId: string; label?: string; createdAt: string };

/** Existing versions, with a digest for each so restored duplicates can be skipped. */
async function existingPublications(orgId: string, notebookId: string, storage: StoragePort, digest: boolean) {
  const rows = (await getDocumentStore().query(compileExportsCollection(orgId, notebookId))).filter((row) => !row.deletedAt) as unknown as CompileExport[];
  if (digest) await eachLimited(rows.filter((row) => !row.sha256), async (row) => {
    const pdf = await storage.getObject(gcsKeys.exportPdf(orgId, notebookId, String(row.id)));
    if (pdf) row.sha256 = createHash("sha256").update(pdf).digest("hex");
  });
  return rows;
}

function isDuplicate(rows: CompileExport[], item: PublicationRef): boolean {
  return rows.some((row) => row.id === item.id || row.sourceId === item.id || (row.sha256 && row.sha256 === item.sha256));
}

export async function importDestination(orgId: string, notebookId: string, storage: StoragePort, digest: boolean) {
  const entries = await getDocumentStore().query(entriesCollection(orgId, notebookId));
  const rows = await existingPublications(orgId, notebookId, storage, digest);
  return {
    entries: Object.fromEntries(entries.map((row) => [String(row.id), { trashed: Boolean(row.deletedAt) }])),
    publications: rows.map((row) => ({ id: String(row.id), sourceId: row.sourceId, sha256: row.sha256 })),
    freePublicationSlots: Math.max(0, MAX_COMPILE_EXPORTS - rows.length),
  };
}

export type WorkerPreview = Omit<BackupPreview, "conflictCount" | "trashedConflictCount" | "conflictTitles" | "publications" | "freePublicationSlots"> & {
  entries: Record<string, string>;
  publications: Array<PublicationRef & { label?: string; createdAt: string; byteSize: number }>;
};

/** Compare the worker's summary of an archive with the destination and finish the preview job. */
export async function finishImportPreview(opts: ImportLease & { preview: WorkerPreview; storage: StoragePort }): Promise<boolean> {
  const { entries, publications, ...summary } = opts.preview;
  if (!entries || typeof entries !== "object" || !Array.isArray(publications)) throw invalid("Invalid import preview");
  const destination = await importDestination(opts.orgId, opts.notebookId, opts.storage, publications.length > 0);
  const conflicts = Object.keys(entries).filter((id) => Object.hasOwn(destination.entries, id));
  const count = (value: unknown) => Number.isSafeInteger(value) ? value as number : 0;
  const preview: BackupPreview = {
    name: String(summary.name || "").slice(0, 1000), scope: summary.scope, legacy: summary.legacy === true,
    exportedAt: typeof summary.exportedAt === "string" ? summary.exportedAt : null,
    entryCount: Object.keys(entries).length, folderCount: count(summary.folderCount), phaseCount: count(summary.phaseCount),
    assetCount: count(summary.assetCount), memberCount: count(summary.memberCount), hasLayout: summary.hasLayout === true,
    conflictCount: conflicts.length,
    trashedConflictCount: conflicts.filter((id) => destination.entries[id].trashed).length,
    conflictTitles: conflicts.slice(0, 5).map((id) => String(entries[id] || "Untitled").slice(0, 200)),
    publications: publications.slice(0, 100).map((item) => ({
      id: item.id, label: item.label ? String(item.label).slice(0, 200) : null, createdAt: item.createdAt, byteSize: count(item.byteSize),
      duplicate: isDuplicate(destination.publications as CompileExport[], item),
    })),
    freePublicationSlots: destination.freePublicationSlots,
  };
  return finishBackupImport(opts, opts.leaseId, { result: preview });
}

/** Publish staged backup data and finish the job in one transaction. Absent entries are kept. */
export async function applyBackupImport(opts: ImportLease & {
  notebook: Record<string, unknown>;
  members: Record<string, Record<string, unknown>>;
  entries: Record<string, Record<string, unknown>>;
  assetIdMap: Record<string, string>;
  options: BackupImportOptions;
  scope?: BackupScope;
  /** Ids in `entries` that are copies of conflicting entries. */
  copiedIds?: string[];
  skipped?: number;
  publications?: ImportedPublication[];
  createdBy: string;
  storage: StoragePort;
}): Promise<boolean> {
  const ts = nowIso();
  const { orgId, notebookId, storage, options } = opts;
  const notebook = opts.notebook;
  const scope = opts.scope || "full";
  const entriesOnly = scope === "entries" || (scope === "full" && options.mode === "entries");
  const patch: Record<string, unknown> = { updatedAt: ts };
  if (scope === "full" && !entriesOnly) {
    if (typeof notebook.name === "string" && notebook.name.trim()) patch.name = notebook.name;
    if (typeof notebook.title === "string") patch.title = notebook.title;
    if (typeof notebook.subtitle === "string") patch.subtitle = notebook.subtitle;
    const logo = remap(notebook.logoAssetId, opts.assetIdMap);
    if (logo) patch.logoAssetId = logo;
  }
  if (!entriesOnly && notebook.compileSettings !== undefined) {
    try { patch.compileSettings = parseCompileSettings(notebook.compileSettings); }
    catch { throw invalid("Invalid compile settings"); }
  }
  const assetIds = [...new Set(Object.values(opts.assetIdMap))];
  if (assetIds.some((id) => typeof id !== "string" || !uuidPattern.test(id))) throw invalid("Invalid imported asset");
  const entryIds = scope === "settings" ? [] : Object.keys(opts.entries);
  const contentKeys = entryIds.map((id) => stagedContentKey(opts, id));
  const copied = new Set(opts.copiedIds || []);

  const assets: Array<Record<string, unknown> & { id: string }> = [];
  await eachLimited(assetIds, async (id) => {
    const gcsPath = gcsKeys.asset(orgId, notebookId, id, "compressed");
    const stat = await storage.statObject(gcsPath);
    if (!stat) throw invalid("Imported asset is missing");
    const usedBy = entryIds.filter((entryId) => remapList(opts.entries[entryId]?.assetIds, opts.assetIdMap)?.includes(id));
    assets.push({ id, contentType: stat.contentType || "application/octet-stream", byteSize: stat.byteSize, gcsPath, createdBy: opts.createdBy, createdAt: ts, usedBy, status: "ready" });
  });
  await eachLimited(contentKeys, async (key) => {
    if (!await storage.exists(key)) throw invalid("Imported entry content is missing");
  });
  const tagsById = new Map<string, unknown>();
  for (const id of entryIds) {
    const meta = opts.entries[id];
    if (!meta || typeof meta.title !== "string") throw invalid("Invalid imported entry");
    try { if (meta.tags !== undefined) tagsById.set(id, parseEntryTags(meta.tags)); }
    catch { throw invalid("Invalid imported entry tags"); }
  }

  const members: Array<{ path: string; row: Record<string, unknown> }> = [];
  for (const [id, member] of Object.entries(scope === "full" && !entriesOnly ? opts.members : {})) {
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

  const requested = (opts.publications || []).filter((item) => options.publicationIds.includes(item?.id));
  const existing = requested.length ? await existingPublications(orgId, notebookId, storage, true) : [];
  const restored: CompileExport[] = [];
  for (const item of requested) {
    if (typeof item.stagedId !== "string" || !uuidPattern.test(item.stagedId) || !Number.isFinite(Date.parse(item.createdAt))) throw invalid("Invalid imported PDF");
    const pdf = await storage.getObject(gcsKeys.exportPdf(orgId, notebookId, item.stagedId));
    if (!pdf || !isValidPdf(pdf)) throw invalid("Invalid imported PDF");
    const sha256 = createHash("sha256").update(pdf).digest("hex");
    if (isDuplicate([...existing, ...restored], { id: item.id, sha256 })) continue;
    restored.push(omitUndefined({
      id: item.stagedId, createdAt: new Date(Math.min(Date.parse(item.createdAt), Date.now())).toISOString(), createdBy: opts.createdBy,
      byteSize: pdf.byteLength, label: typeof item.label === "string" ? item.label.trim().slice(0, 80) || undefined : undefined,
      imported: true, sourceId: item.id, sha256,
    }) as CompileExport);
  }
  if (restored.length && existing.length + restored.length > MAX_COMPILE_EXPORTS) {
    throw invalid(`Version limit reached (${MAX_COMPILE_EXPORTS}). Choose fewer PDFs or delete an older version.`);
  }

  type Tree = Record<string, Record<string, unknown> & { parentId?: string | null }>;
  const folders = (notebook.folders || {}) as Tree;
  const phases = (notebook.phases || {}) as Tree;
  let replaced: string[] = [];
  const result: BackupImportResult = { added: 0, copied: 0, replaced: 0, skipped: 0, publications: restored.length };
  const committed = await finishBackupImport(opts, opts.leaseId, { result }, async (tx) => {
    replaced = [];
    Object.assign(result, { added: 0, copied: 0, replaced: 0, skipped: Number(opts.skipped) || 0 });
    const destination = await tx.get(notebookPath(orgId, notebookId));
    if (!destination) throw invalid("Notebook not found");
    const writes: Array<() => void> = [];
    await eachLimited(assets, async (asset) => {
      const path = assetPath(orgId, notebookId, asset.id);
      if (await tx.get(path)) throw invalid("Imported asset already exists");
      writes.push(() => tx.set(path, asset));
    });
    await eachLimited(members, async ({ path, row }) => {
      if (!await tx.get(path)) writes.push(() => tx.set(path, row));
    });
    for (const item of restored) {
      const path = compileExportPath(orgId, notebookId, item.id);
      if (await tx.get(path)) throw invalid("Imported PDF already exists");
      writes.push(() => tx.set(path, item));
    }
    const applied: Record<string, { folderId?: string | null; phase?: string | null }> = {};
    await eachLimited(entryIds, async (id) => {
      const meta = opts.entries[id];
      const current = await tx.get(entryPath(orgId, notebookId, id));
      const previous = current as EntryMetadata | null;
      if (previous && options.conflict === "skip") { result.skipped++; return; }
      if (previous && options.conflict !== "replace") throw invalid("An entry was added while importing. Start the import again.");
      const baseKey = gcsKeys.yjs(orgId, notebookId, id);
      if (previous) replaced.push(previous.tipTapGcsPath || gcsKeys.tipTap(orgId, notebookId, id), previous.yjsGcsPath || baseKey);
      result[previous ? "replaced" : copied.has(id) ? "copied" : "added"]++;
      applied[id] = { folderId: meta.folderId as string | null, phase: meta.phase as string | null };
      const next = omitUndefined({
        ...(current || {}),
        deletedAt: undefined,
        title: meta.title,
        authors: Array.isArray(meta.authors) ? meta.authors : [],
        phase: meta.phase ?? null,
        date: typeof meta.date === "string" ? meta.date : ts.slice(0, 10),
        folderId: meta.folderId ?? null,
        order: typeof meta.order === "number" ? meta.order : 0,
        explorerOrder: typeof meta.explorerOrder === "number" ? meta.explorerOrder : undefined,
        isTemplate: meta.isTemplate === true ? true : meta.isTemplate === false ? false : undefined,
        hidden: typeof meta.hidden === "boolean" ? meta.hidden : undefined,
        tags: tagsById.get(id),
        assetIds: remapList(meta.assetIds, opts.assetIdMap),
        resources: meta.resources,
        references: meta.references,
        tipTapGcsPath: stagedContentKey(opts, id),
        tipTapRev: Number(current?.tipTapRev || 0) + 1,
        // A fresh editor session is seeded from the imported content.
        yjsGcsPath: previous ? `${baseKey}.snapshot-${opts.leaseId}` : baseKey,
        yjsRev: 0,
        contentGeneration: previous ? opts.leaseId : undefined,
        createdAt: previous?.createdAt || (typeof meta.createdAt === "string" ? meta.createdAt : ts),
        updatedAt: ts,
      }) as Record<string, unknown>;
      writes.push(() => tx.set(entryPath(orgId, notebookId, id), next));
    });

    let nextFolders = folders;
    let nextPhases = phases;
    if (entriesOnly) {
      // Bring only missing folders and phases; keep the destination's own versions.
      const used = scope === "entries" ? new Set(Object.keys(folders)) : selectBackupEntries(folders, applied, { entryIds: Object.keys(applied), folderIds: [] }).folderIds;
      const usedPhases = new Set(scope === "entries" ? Object.keys(phases) : Object.values(applied).map((entry) => entry.phase));
      const missing = (items: Tree, have: unknown, keep: Set<unknown>) =>
        Object.fromEntries(Object.entries(items).filter(([id]) => keep.has(id) && !Object.hasOwn((have || {}) as Tree, id)));
      nextFolders = missing(folders, destination.folders, used);
      nextPhases = missing(phases, destination.phases, usedPhases);
    }
    writes.push(() => tx.set(notebookPath(orgId, notebookId), {
      ...patch,
      ...(Object.keys(nextFolders).length ? { folders: nextFolders } : {}),
      ...(Object.keys(nextPhases).length ? { phases: nextPhases } : {}),
    }, { merge: true }));
    return () => writes.forEach((write) => write());
  });
  // shortcut: staged objects from an import that never commits are left unreferenced; add a sweep if they add up.
  if (committed) {
    await eachLimited(replaced, (key) => storage.deleteObject(key).catch(() => undefined));
    publishNotebookEvent(orgId, notebookId, { type: "entries.changed", at: ts });
  }
  return committed;
}

/** Blob only; `applyBackupImport` validates it and creates its metadata. */
export async function storeImportedPdf(opts: { orgId: string; notebookId: string; bytes: Buffer; storage: StoragePort }): Promise<string> {
  if (!isValidPdf(opts.bytes)) throw invalid("Invalid imported PDF");
  const id = randomUUID();
  await opts.storage.putObject(gcsKeys.exportPdf(opts.orgId, opts.notebookId, id), opts.bytes, "application/pdf");
  return id;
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
