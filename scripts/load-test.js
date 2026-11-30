import http from "k6/http";
import ws from "k6/ws";
import { check, sleep } from "k6";

export const options = {
  stages: [
    { duration: "15s", target: 10 },  // warm-up
    { duration: "30s", target: 50 },  // moderate load
    { duration: "30s", target: 100 }, // peak load
    { duration: "15s", target: 0 },   // ramp-down
  ],
};

const BASE_URL = __ENV.BASE_URL || "https://api.engen.msoevex.com";
const COLLAB_URL = __ENV.COLLAB_URL || "wss://collab.engen.msoevex.com";
const TOKEN = __ENV.TOKEN || "";

export default function () {
  const health = http.get(`${BASE_URL}/health`);
  check(health, { "health 200": (r) => r.status === 200 });

  if (TOKEN) {
    const orgs = http.get(`${BASE_URL}/org`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    check(orgs, { "org 200": (r) => r.status === 200 });

    const wsRes = ws.connect(`${COLLAB_URL}/?token=${TOKEN}`, {}, (socket) => {
      socket.setTimeout(() => socket.close(), 1000);
    });
    check(wsRes, { "ws 101": (r) => r && r.status === 101 });
  }

  sleep(0.5);
}
