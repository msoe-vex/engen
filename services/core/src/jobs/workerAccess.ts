import { profilePath, type NotebookJob } from "@engineering-notebook/shared";
import { getDocumentStore } from "../db/documentStore.js";
import { assertNotebookNotArchived } from "../rbac.js";
import { assertNotebookAccess } from "../routes/orgHelpers.js";
import type { JobLocation } from "./workerLease.js";

/** Recheck the requester's access before a worker reads or publishes private data. */
export async function assertWorkerCreatorAccess(where: JobLocation, job: NotebookJob): Promise<void> {
  if (!job.createdBy) throw Object.assign(new Error("Job requester unavailable"), { statusCode: 403 });
  const profile = await getDocumentStore().get(profilePath(job.createdBy));
  const isAdmin = profile?.platformRole === "service_admin" || job.createdBy === process.env.SERVICE_ADMIN_UID ||
    (process.env.NODE_ENV !== "production" && job.createdBy === "service-admin");
  const { notebook } = await assertNotebookAccess({ uid: job.createdBy, ...(isAdmin ? { platformRole: "service_admin" as const } : {}) }, where.orgId, where.notebookId);
  // Exporting only reads, so archived notebooks can still be backed up.
  if (job.type !== "backup.export") assertNotebookNotArchived(notebook);
}
