import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(import.meta.dirname, "../../..");

describe("job dispatch deploy default", () => {
  it("defaults GitHub deploys and Terraform to Cloud Tasks", () => {
    const workflow = readFileSync(resolve(repoRoot, ".github/workflows/deploy.yml"), "utf8");
    const variables = readFileSync(resolve(repoRoot, "infra/terraform/variables.tf"), "utf8");
    expect(workflow).toContain(`job_dispatch=\${{ vars.JOB_DISPATCH || 'tasks' }}`);
    expect(variables).toMatch(/variable "job_dispatch" \{[\s\S]*?default\s+=\s+"tasks"/);
  });
});
