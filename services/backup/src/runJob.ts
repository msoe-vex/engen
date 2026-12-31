import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseBackupExportOptions, selectBackupEntries, type BackupExportOptions, type EntryMetadata, type NotebookMember, type NotebookSummary } from "@engineering-notebook/shared";
import {
  beforeDeadline,
  claimBackupJob,
  failBackupJob,
  fetchCompileSnapshot,
  fetchPublications,
  fetchStorageObject,
  heartbeatBackupJob,
  uploadBackupArchive,
} from "./coreClient.js";
import { scopeSnapshot, writeBackup, type BackupSnapshot } from "./writeBackup.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function firstExisting(paths: string[]): string {
  const found = paths.find((item) => item && fs.existsSync(item));
  if (!found) throw new Error("Required backup font or template is missing");
  return found;
}

async function assembleSnapshot(orgId: string, notebookId: string, jobId: string, leaseId: string, options: BackupExportOptions): Promise<BackupSnapshot> {
  await heartbeatBackupJob(orgId, notebookId, jobId, leaseId, "Loading notebook…", 15);
  const meta = await fetchCompileSnapshot(orgId, notebookId);
  const documents: Record<string, unknown> = {};
  const entries: Record<string, EntryMetadata> = {};
  const folders = (meta.notebook.folders || {}) as NotebookSummary["folders"];
  const all = meta.entries as unknown as Record<string, EntryMetadata>;
  const wanted = options.scope === "full" ? null : options.scope === "settings" ? new Set<string>() : selectBackupEntries(folders, all, options).entryIds;
  const total = wanted ? wanted.size : Object.values(all).filter((entry) => !entry.deletedAt).length;
  let loaded = 0;
  for (const [id, entry] of Object.entries(meta.entries)) {
    if (entry.deletedAt || (wanted && !wanted.has(id))) continue;
    if (++loaded % 25 === 0) await heartbeatBackupJob(orgId, notebookId, jobId, leaseId, `Loading entries (${loaded} of ${total})…`, 15 + 25 * loaded / total);
    const raw = await fetchStorageObject(orgId, notebookId, entry.tipTapGcsPath);
    if (!raw) throw new Error(`Missing entry content for ${id}`);
    documents[id] = JSON.parse(raw.toString("utf8"));
    entries[id] = entry as unknown as EntryMetadata;
  }
  const assets: BackupSnapshot["assets"] = {};
  for (const [id, asset] of Object.entries(meta.assets)) {
    assets[id] = { contentType: asset.contentType, load: async () => {
      const bytes = await fetchStorageObject(orgId, notebookId, asset.gcsPath);
      if (!bytes) throw new Error(`Missing asset ${id}`);
      return bytes;
    } };
  }
  const publications = [];
  for (const publication of options.includePublications ? await fetchPublications(orgId, notebookId, jobId, leaseId) : []) {
    const pdf = await fetchStorageObject(orgId, notebookId, publication.gcsPath);
    if (!pdf) throw new Error(`Missing saved PDF ${publication.id}`);
    publications.push({ id: publication.id, label: publication.label, createdAt: publication.createdAt, pdf });
  }
  const members: BackupSnapshot["members"] = Object.fromEntries(meta.members.map((member) => [member.id, {
    name: member.name || "Member", role: member.role || "Member", order: member.order ?? 0, imageAssetId: member.imageAssetId || undefined,
  } satisfies Omit<NotebookMember, "id">]));
  const summary = {
    schemaVersion: 5,
    orgId,
    name: String(meta.notebook.name || "Notebook"),
    title: meta.notebook.title ?? undefined,
    subtitle: meta.notebook.subtitle ?? undefined,
    logoAssetId: meta.notebook.logoAssetId || undefined,
    folders,
    phases: (meta.notebook.phases || {}) as NotebookSummary["phases"],
    compileSettings: (meta.notebook.compileSettings || undefined) as NotebookSummary["compileSettings"],
    updatedAt: String(meta.notebook.updatedAt || new Date().toISOString()),
  } as NotebookSummary;
  return scopeSnapshot({ summary, entries, documents, members, assets, publications }, options);
}

export async function runBackupExport(opts: { orgId: string; notebookId: string; jobId: string }): Promise<{ ok: boolean; error?: string }> {
  const claim = await claimBackupJob(opts.orgId, opts.notebookId, opts.jobId);
  if (claim.state === "finished") return { ok: true };
  if (claim.state === "busy") throw Object.assign(new Error("job busy"), { statusCode: 409 });
  if (claim.state !== "claimed" || !claim.leaseId) throw Object.assign(new Error("job not found"), { statusCode: 404 });
  const leaseId = claim.leaseId;
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-job-"));
  try {
    const outputPath = path.join(workDir, "backup.zip");
    const options = parseBackupExportOptions(claim.payload);
    await beforeDeadline(async () => {
      const snapshot = await assembleSnapshot(opts.orgId, opts.notebookId, opts.jobId, leaseId, options);
      await heartbeatBackupJob(opts.orgId, opts.notebookId, opts.jobId, leaseId, "Writing backup…", 50);
      await writeBackup(snapshot, {
        outputPath,
        source: options.includeSource ? {
          templateDir: firstExisting([process.env.TEMPLATE_DIR || "", path.join(root, "compile/template"), "/app/template"]),
          emojiFontPath: firstExisting([process.env.EMOJI_FONT_PATH || "", "/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf"]),
          emojiLicensePath: firstExisting([process.env.EMOJI_LICENSE_PATH || "", "/usr/share/doc/fonts-noto-color-emoji/copyright", path.join(root, "compile/template/fonts/inter/OFL.txt")]),
        } : undefined,
      });
    });
    await heartbeatBackupJob(opts.orgId, opts.notebookId, opts.jobId, leaseId, "Saving backup…", 90);
    await uploadBackupArchive({ orgId: opts.orgId, notebookId: opts.notebookId, jobId: opts.jobId, leaseId }, outputPath);
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await failBackupJob(opts.orgId, opts.notebookId, opts.jobId, leaseId, message).catch(() => undefined);
    return { ok: false, error: message };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}
