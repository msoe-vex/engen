import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { beforeDeadline } from "../src/coreClient.js";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { authorizeWorkerRequest, runHttpBackupJob } from "../src/httpJob.js";

describe("backup HTTP jobs", () => {
  it("rejects unauthenticated and invalid envelopes", async () => {
    process.env.INTERNAL_SERVICE_SECRET = "secret";
    assert.equal(await authorizeWorkerRequest({ "x-internal-secret": "nope" }), false);
    assert.equal(await authorizeWorkerRequest({ "x-internal-secret": "secret" }), true);
    assert.equal(await authorizeWorkerRequest({ authorization: "Bearer good" }, async (token) => token === "good"), true);
    assert.equal(await authorizeWorkerRequest({ authorization: "Bearer bad" }, async () => false), false);
    assert.deepEqual(await runHttpBackupJob({ version: 1 }), { status: 400, body: { error: "invalid worker job" } });
    assert.deepEqual(await runHttpBackupJob({ version: 1, jobId: "job", orgId: "org", notebookId: "notebook", type: "compile" }), {
      status: 400, body: { error: "unsupported job type" },
    });
  });

  it("fails work that exceeds the job budget", async () => {
    const keepAlive = setTimeout(() => undefined, 5000);
    try {
      assert.equal(await beforeDeadline(async () => 1), 1);
      await assert.rejects(beforeDeadline(() => new Promise((resolve) => setTimeout(resolve, 50)), 5), /took too long/);
    } finally { clearTimeout(keepAlive); }
  });

  it("loads the Cloud Run secrets bundle at startup", async () => {
    const server = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
      cwd: new URL("..", import.meta.url),
      env: { ...process.env, PORT: "18092", INTERNAL_SERVICE_SECRET: "", CORE_API_URL: "http://127.0.0.1:9", APP_SECRETS_JSON: JSON.stringify({ INTERNAL_SERVICE_SECRET: "from-json" }) },
      stdio: ["ignore", "pipe", "inherit"],
    });
    try {
      await new Promise((resolve, reject) => { createInterface({ input: server.stdout }).once("line", resolve); server.once("exit", reject); });
      const res = await fetch("http://127.0.0.1:18092/internal/jobs/run", { method: "POST", headers: { "x-internal-secret": "from-json" }, body: "{}" });
      assert.equal(res.status, 400);
    } finally { server.kill(); }
  });
});
