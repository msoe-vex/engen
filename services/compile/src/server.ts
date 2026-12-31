/** Compile worker: health HTTP + leased job delivery. */
import http from "node:http";
import { authorizeWorkerRequest, runHttpCompileJob } from "./httpJob.js";

const port = Number(process.env.PORT || 8090);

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

  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: "not found" }));
});

server.listen(port, "0.0.0.0", () => {
  console.log(`[compile] health on :${port}`);
});
