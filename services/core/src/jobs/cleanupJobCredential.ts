import type { NotebookJob } from "@engineering-notebook/shared";
import { jobCredentialStore } from "./createJobCredentialStore.js";
import type { JobCredentialStore } from "./jobCredentialStore.js";

/** Expiration remains the backstop if deletion is temporarily unavailable. */
export async function cleanupJobCredential(job: NotebookJob, store: JobCredentialStore | null = jobCredentialStore): Promise<void> {
  if (job.type !== "judge" || !job.credentialExpiresAtMs || !store) return;
  try { await store.delete(job.jobId); }
  catch { console.warn(`[jobs] could not delete job credential job=${job.jobId}`); }
}
