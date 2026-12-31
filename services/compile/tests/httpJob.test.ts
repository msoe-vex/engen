import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { authorizeWorkerRequest, runHttpCompileJob } from "../src/httpJob.js";

const envelope = { version: 1, jobId: "job1", orgId: "org", notebookId: "notebook", type: "compile" };

afterEach(() => {
  delete process.env.INTERNAL_SERVICE_SECRET;
});

describe("compile HTTP jobs", () => {
  it("rejects unauthenticated and invalid envelopes", async () => {
    process.env.INTERNAL_SERVICE_SECRET = "secret";
    assert.equal(await authorizeWorkerRequest({}), false);
    assert.equal(await authorizeWorkerRequest({ "x-internal-secret": "secret" }), true);
    assert.equal(await authorizeWorkerRequest({ authorization: "Bearer good" }, async (token) => token === "good"), true);
    assert.equal(await authorizeWorkerRequest({ authorization: "Bearer bad" }, async () => false), false);
    assert.deepEqual(await runHttpCompileJob({ ...envelope, payload: { secret: true } }), { status: 400, body: { error: "invalid worker job" } });
    assert.deepEqual(await runHttpCompileJob({ ...envelope, type: "judge" }), { status: 400, body: { error: "unsupported job type" } });
  });

  it("returns finished and busy claims without running compile", async () => {
    let claims = 0;
    const original = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL) => {
      if (String(url).endsWith("/internal/jobs/claim")) {
        claims += 1;
        return new Response(JSON.stringify({ state: claims === 1 ? "finished" : "busy" }), { status: claims === 1 ? 200 : 409 });
      }
      throw new Error(`unexpected ${url}`);
    }) as typeof fetch;
    try {
      assert.deepEqual(await runHttpCompileJob(envelope), { status: 200, body: { ok: true, state: "finished" } });
      assert.deepEqual(await runHttpCompileJob(envelope), { status: 409, body: { error: "job busy" } });
    } finally {
      globalThis.fetch = original;
    }
  });
});
