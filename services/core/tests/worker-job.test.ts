import { describe, expect, it } from "vitest";
import { parseWorkerJob } from "../../../packages/shared/src/workerJob.js";

const valid = [
  { version: 1, jobId: "job-123", orgId: "org_1", notebookId: "nb-1", type: "compile" },
  { version: 1, jobId: "j", orgId: "o", notebookId: "n", type: "judge" },
  { version: 1, jobId: "j", orgId: "o", notebookId: "n", type: "backup.export" },
  { version: 1, jobId: "j", orgId: "o", notebookId: "n", type: "backup.import" },
];
const invalid = [
  null,
  { version: 2, jobId: "j", orgId: "o", notebookId: "n", type: "compile" },
  { version: 1, jobId: "../escape", orgId: "o", notebookId: "n", type: "compile" },
  { version: 1, jobId: "j", orgId: "o", notebookId: "n", type: "other" },
  { version: 1, jobId: "j", orgId: "o", notebookId: "n", type: "judge", payload: { apiKey: "secret" } },
  { version: 1, jobId: " j", orgId: "o", notebookId: "n", type: "judge" },
];

describe("worker HTTP job contract", () => {
  it("accepts valid job requests", () => {
    for (const job of valid) expect(parseWorkerJob(job)).toEqual(job);
  });
  it("rejects malformed, unsupported and credential-bearing envelopes", () => {
    for (const job of invalid) expect(() => parseWorkerJob(job)).toThrow("Invalid worker job");
  });
});
