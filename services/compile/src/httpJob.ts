import { parseWorkerJob, type WorkerJob } from "@engineering-notebook/shared";
import { claimCompileJob, heartbeatCompileJob, retryCompileJob } from "./coreClient.js";
import { runCompileJobSafe } from "./runJob.js";

export { authorizeWorkerRequest } from "./workerAuth.js";

const heartbeatMs = 60_000;

/** Run one compile delivery to a durable Core outcome. Non-2xx means the caller may retry. */
export async function runHttpCompileJob(input: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  let job: WorkerJob;
  try {
    job = parseWorkerJob(input);
  } catch {
    return { status: 400, body: { error: "invalid worker job" } };
  }
  if (job.type !== "compile") return { status: 400, body: { error: "unsupported job type" } };

  let claim: { state: string; leaseId?: string; payload?: Record<string, unknown> };
  try {
    claim = await claimCompileJob(job.orgId, job.notebookId, job.jobId);
  } catch (err) {
    return { status: 503, body: { error: err instanceof Error ? err.message : "claim failed" } };
  }
  if (claim.state === "finished") return { status: 200, body: { ok: true, state: "finished" } };
  if (claim.state === "busy") return { status: 409, body: { error: "job busy" } };
  if (claim.state !== "claimed" || !claim.leaseId) return { status: 404, body: { error: "job not found" } };

  const leaseId = claim.leaseId;
  const timer = setInterval(() => {
    void heartbeatCompileJob(job.orgId, job.notebookId, job.jobId, leaseId, "Compiling PDF…", 50);
  }, heartbeatMs);
  try {
    const result = await runCompileJobSafe({ orgId: job.orgId, notebookId: job.notebookId, jobId: job.jobId, leaseId, payload: claim.payload });
    return { status: 200, body: { ok: result.ok, jobId: job.jobId } };
  } catch (err) {
    await retryCompileJob(job.orgId, job.notebookId, job.jobId, leaseId).catch(() => undefined);
    return { status: 503, body: { error: err instanceof Error ? err.message : "compile delivery failed" } };
  } finally {
    clearInterval(timer);
  }
}
