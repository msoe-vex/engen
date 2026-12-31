import type { BackupExportOptions, BackupImportResult, BackupPreview, NotebookJob } from "@engineering-notebook/shared";
import { cloudApi } from "@/lib/api/api";

export type BackupSelection = Pick<BackupExportOptions, "entryIds" | "folderIds">;

/** The worker stops after 10 minutes; allow a little extra for queueing. */
const JOB_WAIT_MS = 11 * 60_000;

export function countLabel(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** Poll a backup job until it finishes and return its result. */
export async function waitForBackupJob<T>(
  orgId: string,
  notebookId: string,
  jobId: string,
  onProgress: (message: string) => void,
): Promise<T> {
  const deadline = Date.now() + JOB_WAIT_MS;
  let failures = 0;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    let job: NotebookJob;
    try {
      job = (await cloudApi.getJob(orgId, notebookId, jobId)).job as unknown as NotebookJob;
      failures = 0;
    } catch (err) {
      if (++failures > 5) throw err;
      continue;
    }
    if (job.status === "succeeded") return job.result as T;
    if (job.status === "failed" || job.status === "cancelled") throw new Error(job.error || "The backup job failed");
    if (job.status === "running" && job.statusMessage) {
      onProgress(job.progress ? `${job.statusMessage} ${Math.round(job.progress)}%` : job.statusMessage);
    }
  }
  throw new Error("This is taking too long. Check back in a few minutes or try again.");
}

export function importResultMessage(result: BackupImportResult): string {
  const parts = (["added", "copied", "replaced", "skipped"] as const)
    .filter((key) => result[key] > 0)
    .map((key) => `${countLabel(result[key], "entry", "entries")} ${key}`);
  if (result.publications) parts.push(`${countLabel(result.publications, "PDF")} restored`);
  return parts.length ? `Import finished: ${parts.join(", ")}` : "Import finished";
}

/** Newest PDFs that are not already in the notebook, as many as fit. */
export function defaultPublications(preview: BackupPreview): string[] {
  return preview.publications
    .filter((item) => !item.duplicate)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, preview.freePublicationSlots)
    .map((item) => item.id);
}
