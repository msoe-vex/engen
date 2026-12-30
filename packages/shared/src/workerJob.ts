/** Transport-neutral wake-up. Worker payloads and credentials are obtained from Core. */
export type WorkerJob = {
  version: 1;
  jobId: string;
  orgId: string;
  notebookId: string;
  type: "compile" | "judge" | "backup.export" | "backup.import";
};

const fields = ["version", "jobId", "orgId", "notebookId", "type"];
const types = new Set(["compile", "judge", "backup.export", "backup.import"]);

export function parseWorkerJob(input: unknown): WorkerJob {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid worker job");
  const value = input as Record<string, unknown>;
  if (Object.keys(value).some((key) => !fields.includes(key)) || value.version !== 1 || !types.has(String(value.type))) {
    throw new Error("Invalid worker job");
  }
  for (const key of ["jobId", "orgId", "notebookId"]) {
    const id = value[key];
    if (typeof id !== "string" || id.length === 0 || id.length > 512 || id.trim() !== id ||
        id === "." || id === ".." || /[\/\x00-\x1f\x7f]/.test(id)) throw new Error("Invalid worker job");
  }
  return value as WorkerJob;
}
