import { parseWorkerJob } from "@engineering-notebook/shared";
import { runBackupImport } from "./runImport.js";
import { runBackupExport } from "./runJob.js";

export { authorizeWorkerRequest } from "./workerAuth.js";

export async function runHttpBackupJob(input: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  let job;
  try { job = parseWorkerJob(input); }
  catch { return { status: 400, body: { error: "invalid worker job" } }; }
  if (job.type !== "backup.export" && job.type !== "backup.import") return { status: 400, body: { error: "unsupported job type" } };
  try {
    const result = job.type === "backup.import" ? await runBackupImport(job) : await runBackupExport(job);
    return { status: 200, body: { ok: result.ok, jobId: job.jobId } };
  } catch (error) {
    const status = error && typeof error === "object" && "statusCode" in error ? Number((error as { statusCode: number }).statusCode) : 503;
    return { status, body: { error: error instanceof Error ? error.message : "backup delivery failed" } };
  }
}
