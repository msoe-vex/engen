/** Compile worker: health HTTP + leased job delivery. */
import http from "node:http";
import { authorizeWorkerRequest, runHttpCompileJob } from "./httpJob.js";
import { runCompileJobSafe } from "./runJob.js";

const port = Number(process.env.PORT || 8090);

type JobBody = { orgId?: string; notebookId?: string; jobId?: string };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (req.method === "GET" && url.pathname === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: "ok", service: "compile" }));
    return;
  }

  if (req.method === "POST" && url.pathname === "/internal/jobs/run") {
    if (!(await authorizeWorkerRequest(req.headers))) {
      res.writeHead(403, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "forbidden" }));
      return;
    }
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += bytes.length;
        if (size > 16_384) {
          res.writeHead(413, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "request too large" }));
          return;
        }
        chunks.push(bytes);
      }
      const result = await runHttpCompileJob(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      res.writeHead(result.status, { "content-type": "application/json" });
      res.end(JSON.stringify(result.body));
    } catch (err) {
      console.error("[compile] http job error", err);
      res.writeHead(503, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "compile delivery failed" }));
    }
    return;
  }

  // shortcut: production still pushes Pub/Sub here; delete after Cloud Tasks cutover (#96).
  if (req.method === "POST" && url.pathname === "/pubsub") {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const envelope = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        message?: { data?: string };
      };
      const raw = envelope.message?.data
        ? Buffer.from(envelope.message.data, "base64").toString("utf8")
        : "";
      if (!raw) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "missing pubsub message.data" }));
        return;
      }
      const body = JSON.parse(raw) as JobBody;
      const orgId = body.orgId?.trim();
      const notebookId = body.notebookId?.trim();
      const jobId = body.jobId?.trim() || `job-${Date.now()}`;
      if (!orgId || !notebookId) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "orgId and notebookId required" }));
        return;
      }
      await runCompileJobSafe({ orgId, notebookId, jobId });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, jobId }));
    } catch (err) {
      console.error("[compile] pubsub push error", err);
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "compile push failed" }));
    }
    return;
  }

  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: "not found" }));
});

server.listen(port, "0.0.0.0", () => {
  console.log(`[compile] health on :${port}`);
});
