import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  applyBackupImport,
  beforeDeadline,
  claimBackupJob,
  failBackupJob,
  fetchImportArchive,
  heartbeatBackupJob,
  putImportContent,
  uploadImportAsset,
} from "./coreClient.js";
import { readBackup } from "./readBackup.js";
import { remapTipTapAssetIds } from "./remap.js";

export async function runBackupImport(opts: { orgId: string; notebookId: string; jobId: string }): Promise<{ ok: boolean; error?: string }> {
  const claim = await claimBackupJob(opts.orgId, opts.notebookId, opts.jobId, "backup.import");
  if (claim.state === "finished") return { ok: true };
  if (claim.state === "busy") throw Object.assign(new Error("job busy"), { statusCode: 409 });
  if (claim.state !== "claimed" || !claim.leaseId) throw Object.assign(new Error("job not found"), { statusCode: 404 });
  const leaseId = claim.leaseId;
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-import-"));
  let stagingDir: string | undefined;
  try {
    const assetIdMap: Record<string, string> = {};
    const validated = await beforeDeadline(async () => {
      await heartbeatBackupJob(opts.orgId, opts.notebookId, opts.jobId, leaseId, "Validating backup…", 15);
      const archivePath = path.join(workDir, "backup.zip");
      fs.writeFileSync(archivePath, await fetchImportArchive(opts.orgId, opts.notebookId, opts.jobId, leaseId));
      const validated = await readBackup(archivePath);
      stagingDir = validated.stagingDir;
      await heartbeatBackupJob(opts.orgId, opts.notebookId, opts.jobId, leaseId, "Preparing assets…", 40);
      for (const [oldId, asset] of Object.entries(validated.assets)) {
        assetIdMap[oldId] = await uploadImportAsset(opts.orgId, opts.notebookId, opts.jobId, leaseId, fs.readFileSync(asset.stagedPath), asset.contentType);
      }
      await heartbeatBackupJob(opts.orgId, opts.notebookId, opts.jobId, leaseId, "Preparing entries…", 75);
      for (const [id, document] of Object.entries(validated.documents)) {
        await putImportContent(opts.orgId, opts.notebookId, opts.jobId, leaseId, id, remapTipTapAssetIds(document, assetIdMap));
      }
      return validated;
    });
    const notebook = validated.notebook;
    await applyBackupImport(opts.orgId, opts.notebookId, opts.jobId, leaseId, {
      notebook: {
        name: notebook.name, title: notebook.title, subtitle: notebook.subtitle, logoAssetId: notebook.logoAssetId,
        folders: notebook.folders, phases: notebook.phases, compileSettings: notebook.compileSettings,
      },
      members: (notebook.members || {}) as Record<string, Record<string, unknown>>,
      entries: (notebook.entries || {}) as Record<string, Record<string, unknown>>,
      assetIdMap,
    });
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await failBackupJob(opts.orgId, opts.notebookId, opts.jobId, leaseId, message).catch(() => undefined);
    return { ok: false, error: message };
  } finally {
    if (stagingDir) fs.rmSync(stagingDir, { recursive: true, force: true });
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}
