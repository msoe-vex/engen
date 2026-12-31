import { gcsKeys, jobLockPath } from "@engineering-notebook/shared";
import { getDocumentStore } from "../db/documentStore.js";
import { completeJob, getJob } from "../jobs/jobStore.js";
import { completeLeasedCompile } from "../jobs/leasedOutcomes.js";
import { assertJobWriteBoundary } from "../jobs/jobWriteFence.js";
import { jobRequiresLease } from "../jobs/workerLease.js";
import type { StoragePort } from "../storage/storagePort.js";
import { recordCompilePreview } from "./recordCompileExport.js";

export async function deleteCompileJobPdf(storage: StoragePort, orgId: string, notebookId: string, jobId: string): Promise<void> {
  await storage.deleteObject(gcsKeys.compileJobPdf(orgId, notebookId, jobId)).catch(() => undefined);
}

/**
 * Stage the PDF, recheck the write boundary, then promote to the preview key.
 * In-flight signed URLs keep resolving `export/latest.pdf`; they never point at the staging object.
 */
export async function publishCompileJob(opts: {
  orgId: string;
  notebookId: string;
  jobId: string;
  leaseId?: string;
  pdf: Buffer;
  storage: StoragePort;
}): Promise<{ createdAt: string; exportId: string; byteSize: number; gcsPath: string }> {
  const { orgId, notebookId, jobId, storage, pdf } = opts;
  if (pdf.subarray(0, 1024).indexOf("%PDF-") < 0) {
    throw Object.assign(new Error("Invalid PDF content"), { statusCode: 400 });
  }
  const stagedKey = gcsKeys.compileJobPdf(orgId, notebookId, jobId);
  const latestKey = gcsKeys.exportPdf(orgId, notebookId, "latest");
  await storage.putObject(stagedKey, pdf, "application/pdf");
  try {
    const job = await assertJobWriteBoundary({ orgId, notebookId, jobId }, { type: "compile", leaseId: opts.leaseId });
    const previous = await storage.getObject(latestKey);
    const recorded = await recordCompilePreview({
      orgId,
      notebookId,
      storage,
      pdf,
      settings: job.payload?.settings as import("@engineering-notebook/shared").CompileSettings | undefined,
      filter: job.payload?.filter as import("@engineering-notebook/shared").CompileTagFilter | undefined,
    });
    const lock = await getDocumentStore().get(jobLockPath(orgId, notebookId, "compile", job.resourceKey));
    if (lock?.jobId !== jobId) {
      if (previous) await storage.putObject(latestKey, previous, "application/pdf");
      else await storage.deleteObject(latestKey).catch(() => undefined);
      throw Object.assign(new Error("job lock lost"), { statusCode: 409 });
    }
    const result = { createdAt: recorded.createdAt, exportId: recorded.exportId, byteSize: recorded.byteSize, gcsPath: latestKey };
    const finished = jobRequiresLease(job)
      ? (await completeLeasedCompile({ orgId, notebookId, jobId }, opts.leaseId || "", result)).state === "completed"
      : Boolean(await completeJob({ orgId, notebookId, jobId, result }));
    const current = await getJob(orgId, notebookId, jobId);
    if (!finished || current?.status !== "succeeded") {
      if (previous) await storage.putObject(latestKey, previous, "application/pdf");
      else await storage.deleteObject(latestKey).catch(() => undefined);
      throw Object.assign(new Error("lease expired or job does not match"), { statusCode: 409 });
    }
    return result;
  } finally {
    await deleteCompileJobPdf(storage, orgId, notebookId, jobId);
  }
}
