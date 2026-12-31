import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseBackupImportOptions, type BackupImportOptions, type EntryMetadata } from "@engineering-notebook/shared";
import {
  applyBackupImport,
  beforeDeadline,
  claimBackupJob,
  failBackupJob,
  fetchImportArchive,
  fetchImportDestination,
  finishImportPreview,
  heartbeatBackupJob,
  putImportContent,
  uploadImportAsset,
  uploadImportPdf,
  type Lease,
} from "./coreClient.js";
import { readBackup, type ValidatedBackup } from "./readBackup.js";
import { collectBlockIds, documentAssetIds, remapTipTap } from "./remap.js";

type Rec = Record<string, Record<string, unknown>>;
const count = (value: unknown) => Object.keys((value || {}) as object).length;

function summarize(backup: ValidatedBackup) {
  const { notebook } = backup;
  const entries = notebook.entries as Record<string, EntryMetadata>;
  return {
    name: notebook.name, scope: backup.scope, legacy: backup.legacy, exportedAt: backup.exportedAt,
    folderCount: count(notebook.folders), phaseCount: count(notebook.phases), assetCount: count(backup.assets),
    memberCount: count(notebook.members), hasLayout: notebook.compileSettings !== undefined,
    entries: Object.fromEntries(Object.entries(entries).map(([id, entry]) => [id, entry.title])),
    publications: backup.publications.map(({ id, label, createdAt, pdf }) => ({ id, label, createdAt, byteSize: pdf.byteSize, sha256: pdf.sha256 })),
  };
}

async function stageImport(lease: Lease, backup: ValidatedBackup, options: BackupImportOptions) {
  const { orgId, notebookId, jobId, leaseId } = lease;
  const progress = (message: string, value: number) => heartbeatBackupJob(orgId, notebookId, jobId, leaseId, message, value);
  const { notebook } = backup;
  const source = (backup.scope === "settings" ? {} : notebook.entries) as Record<string, EntryMetadata>;
  const full = backup.scope === "full" && options.mode === "all";
  const members = (full ? notebook.members : {}) as Rec;
  const destination = await fetchImportDestination(lease);

  const publications = backup.publications.filter((item) => options.publicationIds.includes(item.id) &&
    !destination.publications.some((row) => row.id === item.id || row.sourceId === item.id || row.sha256 === item.pdf.sha256));
  if (publications.length > destination.freePublicationSlots) throw new Error("There is not enough room for the chosen PDFs. Choose fewer or delete an older version.");

  const targets = new Map<string, string>();
  const idMap = new Map<string, string>();
  let skipped = 0;
  for (const id of Object.keys(source)) {
    if (!Object.hasOwn(destination.entries, id) || options.conflict === "replace") targets.set(id, id);
    else if (options.conflict === "skip") skipped++;
    else {
      const copy = randomUUID();
      targets.set(id, copy);
      idMap.set(id, copy);
    }
  }

  const needed = new Set<string>();
  for (const id of targets.keys()) {
    for (const assetId of [...(source[id].assetIds || []), ...documentAssetIds(backup.documents[id])]) needed.add(assetId);
  }
  if (full && typeof notebook.logoAssetId === "string") needed.add(notebook.logoAssetId);
  for (const member of Object.values(members)) if (typeof member.imageAssetId === "string") needed.add(member.imageAssetId);

  const assetIdMap: Record<string, string> = {};
  await progress("Preparing images…", 30);
  let done = 0;
  for (const id of needed) {
    const asset = backup.assets[id];
    assetIdMap[id] = await uploadImportAsset(orgId, notebookId, jobId, leaseId, fs.readFileSync(asset.stagedPath), asset.contentType);
    if (++done % 10 === 0) await progress(`Preparing images (${done} of ${needed.size})…`, 30 + 25 * done / needed.size);
  }

  const copiedIds = [...idMap.values()];
  for (const [id, target] of targets) collectBlockIds(backup.documents[id], assetIdMap, id !== target, idMap);
  const map = (id: string) => idMap.get(id) ?? id;

  const entries: Record<string, EntryMetadata> = {};
  await progress("Preparing entries…", 55);
  done = 0;
  for (const [id, target] of targets) {
    const meta = source[id];
    await putImportContent(orgId, notebookId, jobId, leaseId, target, remapTipTap(backup.documents[id], assetIdMap, idMap));
    entries[target] = {
      ...meta,
      title: id === target ? meta.title : `${meta.title} (copy)`,
      resources: meta.resources && Object.fromEntries(Object.entries(meta.resources).map(([key, value]) => [map(key), value])),
      references: meta.references?.map(map),
    };
    if (++done % 25 === 0) await progress(`Preparing entries (${done} of ${targets.size})…`, 55 + 30 * done / targets.size);
  }

  const staged = [];
  if (publications.length) await progress("Preparing PDFs…", 88);
  for (const item of publications) {
    staged.push({ id: item.id, label: item.label, createdAt: item.createdAt, sha256: item.pdf.sha256, stagedId: await uploadImportPdf(lease, item.stagedPath) });
  }
  await progress("Saving import…", 95);
  return {
    scope: backup.scope,
    notebook: {
      name: notebook.name, title: notebook.title, subtitle: notebook.subtitle, logoAssetId: notebook.logoAssetId,
      folders: notebook.folders, phases: notebook.phases, compileSettings: notebook.compileSettings,
    },
    members, entries, assetIdMap, copiedIds, skipped, publications: staged,
  };
}

export async function runBackupImport(opts: { orgId: string; notebookId: string; jobId: string }): Promise<{ ok: boolean; error?: string }> {
  const claim = await claimBackupJob(opts.orgId, opts.notebookId, opts.jobId, "backup.import");
  if (claim.state === "finished") return { ok: true };
  if (claim.state === "busy") throw Object.assign(new Error("job busy"), { statusCode: 409 });
  if (claim.state !== "claimed" || !claim.leaseId) throw Object.assign(new Error("job not found"), { statusCode: 404 });
  const lease: Lease = { orgId: opts.orgId, notebookId: opts.notebookId, jobId: opts.jobId, leaseId: claim.leaseId };
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-import-"));
  let stagingDir: string | undefined;
  try {
    const finish = await beforeDeadline(async () => {
      await heartbeatBackupJob(opts.orgId, opts.notebookId, opts.jobId, lease.leaseId, "Checking backup…", 15);
      const archivePath = path.join(workDir, "backup.zip");
      await fetchImportArchive(lease, archivePath);
      const validated = await readBackup(archivePath);
      stagingDir = validated.stagingDir;
      if (claim.payload.phase === "preview") return () => finishImportPreview(lease, summarize(validated));
      const body = await stageImport(lease, validated, parseBackupImportOptions(claim.payload.options));
      return () => applyBackupImport(lease, body);
    });
    await finish();
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await failBackupJob(opts.orgId, opts.notebookId, opts.jobId, lease.leaseId, message).catch(() => undefined);
    return { ok: false, error: message };
  } finally {
    if (stagingDir) fs.rmSync(stagingDir, { recursive: true, force: true });
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}
