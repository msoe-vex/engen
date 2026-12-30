import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { EntryMetadata, NotebookMember, NotebookSummary } from "@engineering-notebook/shared";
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
import { writeBackup, type BackupSnapshot } from "./writeBackup.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function firstExisting(paths: string[]): string {
  const found = paths.find((item) => item && fs.existsSync(item));
  if (!found) throw new Error("Required backup font or template is missing");
  return found;
}

async function assembleSnapshot(orgId: string, notebookId: string, jobId: string, leaseId: string): Promise<BackupSnapshot> {
  await heartbeatBackupJob(orgId, notebookId, jobId, leaseId, "Loading notebook…", 15);
  const meta = await fetchCompileSnapshot(orgId, notebookId);
  const documents: Record<string, unknown> = {};
  const entries: Record<string, EntryMetadata> = {};
  for (const [id, entry] of Object.entries(meta.entries)) {
    if (entry.deletedAt) continue;
    const raw = await fetchStorageObject(orgId, notebookId, entry.tipTapGcsPath);
    if (!raw) throw new Error(`Missing entry content for ${id}`);
    documents[id] = JSON.parse(raw.toString("utf8"));
    entries[id] = entry as unknown as EntryMetadata;
  }
  const assets: BackupSnapshot["assets"] = {};
  for (const [id, asset] of Object.entries(meta.assets)) {
    const bytes = await fetchStorageObject(orgId, notebookId, asset.gcsPath);
    if (!bytes) throw new Error(`Missing asset ${id}`);
    assets[id] = { contentType: asset.contentType, bytes };
  }
  const publications = [];
  for (const publication of await fetchPublications(orgId, notebookId, jobId, leaseId)) {
    const pdf = await fetchStorageObject(orgId, notebookId, publication.gcsPath);
    if (!pdf) throw new Error(`Missing saved PDF ${publication.id}`);
    publications.push({ id: publication.id, label: publication.label, createdAt: publication.createdAt, pdf });
  }
  const members: BackupSnapshot["members"] = Object.fromEntries(meta.members.map((member) => [member.id, {
    name: member.name || "Member", role: member.role || "Member", order: member.order ?? 0, imageAssetId: member.imageAssetId,
  } satisfies Omit<NotebookMember, "id">]));
  const summary = {
    schemaVersion: 5,
    orgId,
    name: String(meta.notebook.name || "Notebook"),
    title: meta.notebook.title,
    subtitle: meta.notebook.subtitle,
    logoAssetId: meta.notebook.logoAssetId,
    folders: (meta.notebook.folders || {}) as NotebookSummary["folders"],
    phases: meta.notebook.phases as NotebookSummary["phases"],
    updatedAt: String(meta.notebook.updatedAt || new Date().toISOString()),
  } as NotebookSummary;
  return { summary, entries, documents, members, assets, publications };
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
    await beforeDeadline(async () => {
      const snapshot = await assembleSnapshot(opts.orgId, opts.notebookId, opts.jobId, leaseId);
      await heartbeatBackupJob(opts.orgId, opts.notebookId, opts.jobId, leaseId, "Writing backup…", 60);
      await writeBackup(snapshot, {
        outputPath,
        templateDir: firstExisting([process.env.TEMPLATE_DIR || "", path.join(root, "compile/template"), "/app/template"]),
        emojiFontPath: firstExisting([process.env.EMOJI_FONT_PATH || "", "/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf"]),
        emojiLicensePath: firstExisting([process.env.EMOJI_LICENSE_PATH || "", "/usr/share/doc/fonts-noto-color-emoji/copyright", path.join(root, "compile/template/fonts/inter/OFL.txt")]),
      });
    });
    await uploadBackupArchive(opts.orgId, opts.notebookId, opts.jobId, leaseId, fs.readFileSync(outputPath));
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await failBackupJob(opts.orgId, opts.notebookId, opts.jobId, leaseId, message).catch(() => undefined);
    return { ok: false, error: message };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}
