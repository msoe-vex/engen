import { parseWorkerJob } from "@engineering-notebook/shared";
import type { EnqueueJobInput, JobDispatchPort } from "./jobDispatchPort.js";

export type HttpDispatchConfig = {
  workers: Record<string, string>;
  secret: string;
};

/** Local/dev adapter: POST the transport-neutral envelope to each worker. Not a durable queue. */
export class HttpJobDispatch implements JobDispatchPort {
  readonly usesOutbox = true;
  constructor(private readonly config: HttpDispatchConfig) {
    if (!config.secret) throw new Error("Invalid HTTP dispatch configuration");
    for (const [type, url] of Object.entries(config.workers)) {
      const parsed = new URL(url);
      if (!["compile", "judge", "backup.export", "backup.import"].includes(type) || !["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
        throw new Error("Invalid HTTP worker configuration");
      }
    }
  }

  supports(type: string): boolean {
    return Object.hasOwn(this.config.workers, type);
  }

  async enqueue(job: EnqueueJobInput): Promise<void> {
    const worker = this.supports(job.type) ? this.config.workers[job.type] : undefined;
    if (!worker) throw Object.assign(new Error("Worker is not configured"), { statusCode: 503, code: "job_worker_unconfigured" });
    const envelope = parseWorkerJob({ version: 1, jobId: job.jobId, orgId: job.orgId, notebookId: job.notebookId, type: job.type });
    const target = new URL("/internal/jobs/run", worker.endsWith("/") ? worker : `${worker}/`).toString();
    // Delivery runs after the user request returns; Cloud Tasks provides durable retries in production.
    void fetch(target, {
      method: "POST",
      headers: { "content-type": "application/json", "x-internal-secret": this.config.secret },
      body: JSON.stringify(envelope),
    }).catch((error) => {
      console.warn(`[jobs] local HTTP dispatch failed type=${job.type} job=${job.jobId}`, error instanceof Error ? error.message : error);
    });
  }
}
