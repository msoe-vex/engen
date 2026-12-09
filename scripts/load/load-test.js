import http from "k6/http";
import ws from "k6/ws";
import { check, sleep } from "k6";
import { Trend } from "k6/metrics";

export const options = {
  thresholds: { checks: ["rate==1"] },
  stages: [
    { duration: "15s", target: 10 },
    { duration: "30s", target: 50 },
    { duration: "30s", target: 100 },
    { duration: "15s", target: 0 },
  ],
};

const BASE_URL = (__ENV.BASE_URL || "https://api.engen.msoevex.com").replace(/\/$/, "");
const COLLAB_URL = __ENV.COLLAB_URL || "wss://collab.engen.msoevex.com";
const TOKEN = __ENV.TOKEN || "";
const ORG_ID = __ENV.ORG_ID || "";
const NOTEBOOK_ID = __ENV.NOTEBOOK_ID || "";
const latency = {
  health: new Trend("endpoint_health_ms", true),
  user: new Trend("endpoint_user_ms", true),
  orgs: new Trend("endpoint_orgs_ms", true),
  org: new Trend("endpoint_org_ms", true),
  notebooks: new Trend("endpoint_notebooks_ms", true),
  entries: new Trend("endpoint_entries_ms", true),
};

function get(path, name, authenticated = false) {
  const response = http.get(`${BASE_URL}${path}`, {
    headers: authenticated ? { Authorization: `Bearer ${TOKEN}` } : {},
    tags: { name },
  });
  latency[name].add(response.timings.duration);
  check(response, { [`${name} 200`]: (r) => r.status === 200 });
}

export default function () {
  get("/health", "health");
  if (TOKEN) {
    get("/user/me", "user", true);
    get("/org", "orgs", true);
    if (ORG_ID) {
      const org = `/org/${encodeURIComponent(ORG_ID)}`;
      get(org, "org", true);
      get(`${org}/notebooks`, "notebooks", true);
      if (NOTEBOOK_ID) get(`${org}/notebook/${encodeURIComponent(NOTEBOOK_ID)}/entries`, "entries", true);
    }
    if (__ENV.TEST_WEBSOCKET === "1") {
      const wsRes = ws.connect(`${COLLAB_URL}/?token=${encodeURIComponent(TOKEN)}`, {}, (socket) => {
        socket.setTimeout(() => socket.close(), 1000);
      });
      check(wsRes, { "ws 101": (r) => r && r.status === 101 });
    }
  }
  sleep(0.5);
}
