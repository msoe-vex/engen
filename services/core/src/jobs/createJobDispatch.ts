import type { JobDispatchPort } from "./jobDispatchPort.js";
import { CloudTasksJobDispatch } from "./cloudTasksJobDispatch.js";
import { HttpJobDispatch } from "./httpJobDispatch.js";
import { PubSubJobDispatch } from "./pubsubJobDispatch.js";

class NoopJobDispatch implements JobDispatchPort {
  supports(_type: string): boolean {
    return false;
  }

  async enqueue(): Promise<void> {
    throw Object.assign(new Error("job dispatch is disabled (JOB_DISPATCH=none)"), {
      code: "job_dispatch_unavailable",
      statusCode: 503,
    });
  }
}

function workerUrls(): Record<string, string> {
  const workers: Record<string, string> = {};
  const compile = process.env.COMPILE_WORKER_URL?.trim();
  const judge = process.env.JUDGE_WORKER_URL?.trim();
  const backup = process.env.BACKUP_WORKER_URL?.trim();
  if (compile) workers.compile = compile;
  if (judge) workers.judge = judge;
  if (backup) {
    workers["backup.export"] = backup;
    workers["backup.import"] = backup;
  }
  return workers;
}

/**
 * Factory — swap via env without changing Core routes.
 * - `pubsub` (default): publish to Pub/Sub topics (GCP prod until cutover)
 * - `http`: local HTTP POST to worker receivers
 * - `tasks`: Cloud Tasks HTTP delivery
 * - `none`: always 503
 */
export function createJobDispatch(): JobDispatchPort {
  const mode = (process.env.JOB_DISPATCH || "pubsub").toLowerCase().trim();
  if (mode === "none") return new NoopJobDispatch();
  if (mode === "http") {
    return new HttpJobDispatch({
      workers: workerUrls(),
      secret: process.env.INTERNAL_SERVICE_SECRET?.trim() || "",
    });
  }
  if (mode === "tasks") {
    const workers = workerUrls();
    return new CloudTasksJobDispatch({
      projectId: process.env.CLOUD_TASKS_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || process.env.GCP_PROJECT_ID || "",
      location: process.env.CLOUD_TASKS_LOCATION || "",
      serviceAccountEmail: process.env.CLOUD_TASKS_SERVICE_ACCOUNT || "",
      audience: process.env.CLOUD_TASKS_OIDC_AUDIENCE?.trim() || undefined,
      deadlineSeconds: Number(process.env.CLOUD_TASKS_DEADLINE_SECONDS || 600),
      workers: Object.fromEntries(Object.entries(workers).map(([type, url]) => [type, {
        queue: process.env[`CLOUD_TASKS_QUEUE_${type.startsWith("backup.") ? "BACKUP" : type.toUpperCase()}`] || type.replace(".", "-"),
        url,
      }])),
    });
  }
  return new PubSubJobDispatch();
}
