import http from "node:http";
import { loadAppSecretsFromEnv } from "@engineering-notebook/shared";
import { authorizeWorkerRequest, runHttpBackupJob } from "./httpJob.js";

// Cloud Run mounts secrets as APP_SECRETS_JSON. Modules imported above read env lazily.
loadAppSecretsFromEnv();

const port = Number(process.env.PORT || 8092);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  if (req.method === "GET" && url.pathname === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: "ok", service: "backup" }));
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
      const result = await runHttpBackupJob(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      res.writeHead(result.status, { "content-type": "application/json" });
      res.end(JSON.stringify(result.body));
    } catch (error) {
      console.error("[backup] http job error", error);
      res.writeHead(503, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "backup delivery failed" }));
    }
    return;
  }
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: "not found" }));
});

server.listen(port, "0.0.0.0", () => {
  console.log(`[backup] health on :${port}`);
});
