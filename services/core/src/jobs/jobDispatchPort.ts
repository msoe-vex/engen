export type EnqueueJobInput = {
  jobId: string;
  type: string;
  orgId: string;
  notebookId: string;
  payload: unknown;
};

/**
 * Delivers a queued job wake to workers.
 * Core routes depend on this port — never on emulator vs GCP details.
 */
export interface JobDispatchPort {
  /** When true, Core atomically records a delivery intent with the job. */
  readonly usesOutbox?: boolean;
  /** True when this adapter can enqueue the given job type. */
  supports(type: string): boolean;
  enqueue(job: EnqueueJobInput): Promise<void>;
}
