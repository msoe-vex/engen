import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createJobDispatch } from "../src/jobs/createJobDispatch.js";

const repoRoot = resolve(import.meta.dirname, "../../..");

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("job dispatch deploy default", () => {
  it("deploys Cloud Tasks without a Pub/Sub job_dispatch override", () => {
    const workflow = readFileSync(resolve(repoRoot, ".github/workflows/deploy.yml"), "utf8");
    const variables = readFileSync(resolve(repoRoot, "infra/terraform/variables.tf"), "utf8");
    const terraform = readFileSync(resolve(repoRoot, "infra/terraform/main.tf"), "utf8");
    expect(workflow).not.toContain("job_dispatch=");
    expect(variables).not.toContain('variable "job_dispatch"');
    expect(terraform).toMatch(/name\s+=\s+"JOB_DISPATCH"\s+value\s+=\s+"tasks"/);
  });

  it("moves the counted reconcile scheduler before the targeted registry apply", () => {
    const workflow = readFileSync(resolve(repoRoot, ".github/workflows/deploy.yml"), "utf8");
    const tasks = readFileSync(resolve(repoRoot, "infra/terraform/tasks.tf"), "utf8");
    expect(tasks).toContain("from = google_cloud_scheduler_job.reconcile_dispatch[0]");
    expect(tasks).toContain("to   = google_cloud_scheduler_job.reconcile_dispatch");
    expect(workflow).toContain("terraform state mv");
    expect(workflow).toContain("google_cloud_scheduler_job.reconcile_dispatch[0]");
    expect(workflow.indexOf("terraform state mv")).toBeLessThan(
      workflow.indexOf("terraform apply -target=google_artifact_registry_repository.repo"),
    );
  });

  it("defaults unset Core JOB_DISPATCH to Cloud Tasks and rejects pubsub", () => {
    const factory = readFileSync(resolve(repoRoot, "services/core/src/jobs/createJobDispatch.ts"), "utf8");
    expect(factory).toContain('process.env.JOB_DISPATCH || "tasks"');
    vi.stubEnv("JOB_DISPATCH", "tasks");
    vi.stubEnv("COMPILE_WORKER_URL", "https://compile.example.com");
    vi.stubEnv("CLOUD_TASKS_PROJECT", "project");
    vi.stubEnv("CLOUD_TASKS_LOCATION", "region");
    vi.stubEnv("CLOUD_TASKS_SERVICE_ACCOUNT", "tasks@example.com");
    expect(createJobDispatch().supports("compile")).toBe(true);
    vi.stubEnv("JOB_DISPATCH", "pubsub");
    expect(() => createJobDispatch()).toThrow(/unsupported JOB_DISPATCH=pubsub/);
  });
});
