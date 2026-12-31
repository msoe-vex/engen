import { createHash } from "node:crypto";
import { CloudTasksClient, type protos } from "@google-cloud/tasks";
import { parseWorkerJob } from "@engineering-notebook/shared";
import type { EnqueueJobInput, JobDispatchPort } from "./jobDispatchPort.js";

type TaskRequest = protos.google.cloud.tasks.v2.ICreateTaskRequest;
type TasksClient = {
  queuePath(project: string, location: string, queue: string): string;
  taskPath(project: string, location: string, queue: string, task: string): string;
  createTask(request: TaskRequest): Promise<unknown>;
};

export type CloudTasksDispatchConfig = {
  projectId: string;
  location: string;
  serviceAccountEmail: string;
  workers: Record<string, { queue: string; url: string }>;
  deadlineSeconds: number;
  audience?: string;
};

/** Cloud Tasks is an implementation detail of Core; workers receive ordinary HTTP. */
export class CloudTasksJobDispatch implements JobDispatchPort {
  readonly usesOutbox = true;
  constructor(private readonly config: CloudTasksDispatchConfig, private readonly client: TasksClient = new CloudTasksClient()) {
    if (!config.projectId || !config.location || !config.serviceAccountEmail ||
        !Number.isInteger(config.deadlineSeconds) || config.deadlineSeconds < 1 || config.deadlineSeconds > 1800) {
      throw new Error("Invalid Cloud Tasks dispatch configuration");
    }
    for (const [type, worker] of Object.entries(config.workers)) {
      const url = new URL(worker.url);
      if (!["compile", "judge", "backup.export", "backup.import"].includes(type) || !worker.queue || url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
        throw new Error("Invalid Cloud Tasks worker configuration");
      }
    }
  }

  supports(type: string): boolean { return Object.hasOwn(this.config.workers, type); }

  async enqueue(job: EnqueueJobInput): Promise<void> {
    const worker = this.supports(job.type) ? this.config.workers[job.type] : undefined;
    if (!worker) throw Object.assign(new Error("Worker is not configured"), { statusCode: 503, code: "job_worker_unconfigured" });
    const payload = job.payload;
    if (payload && typeof payload === "object" && "byok" in payload) {
      throw Object.assign(new Error("User-provided credentials require a secure handoff before this worker can be enabled"), { statusCode: 503, code: "job_credentials_unavailable" });
    }
    const envelope = parseWorkerJob({ version: 1, jobId: job.jobId, orgId: job.orgId, notebookId: job.notebookId, type: job.type });
    const { projectId, location, serviceAccountEmail, deadlineSeconds } = this.config;
    const taskId = `job-${createHash("sha256").update(job.jobId).digest("hex")}`;
    try {
      await this.client.createTask({
        parent: this.client.queuePath(projectId, location, worker.queue),
        task: {
          name: this.client.taskPath(projectId, location, worker.queue, taskId),
          dispatchDeadline: { seconds: deadlineSeconds },
          httpRequest: {
            httpMethod: "POST", url: new URL("/internal/jobs/run", worker.url).toString(),
            headers: { "Content-Type": "application/json" }, body: Buffer.from(JSON.stringify(envelope)),
            oidcToken: { serviceAccountEmail, audience: (this.config.audience || worker.url).replace(/\/$/, "") },
          },
        },
      });
    } catch (error) {
      // Reusing the deterministic task name makes an ambiguous create response safe to retry.
      if (error && typeof error === "object" && "code" in error && error.code === 6) return;
      throw Object.assign(new Error("Could not dispatch worker job"), { statusCode: 502, code: "job_worker_error" });
    }
  }
}
