import type { FastifyReply, FastifyRequest } from "fastify";
import { getDocumentStore } from "../db/documentStore.js";

export type EndpointMetrics = { method: string; route: string; requests: number; averageLatencyMs: number; maxLatencyMs: number };

export type MetricsSnapshot = {
  endpoints: EndpointMetrics[];
  totalRequests: number;
  status2xx: number;
  status4xx: number;
  status5xx: number;
  totalLatencyMs: number;
  activeCollaborationConnections: number;
  /** Last successful persist (ISO), if any. */
  persistedAt?: string;
};

const METRICS_PATH = "system/metrics";

const endpoints = new Map<string, { method: string; route: string; requests: number; totalLatencyMs: number; maxLatencyMs: number }>();

const metrics: MetricsSnapshot = {
  endpoints: [],
  totalRequests: 0,
  status2xx: 0,
  status4xx: 0,
  status5xx: 0,
  totalLatencyMs: 0,
  activeCollaborationConnections: 0,
};

let dirty = false;
let flushTimer: ReturnType<typeof setInterval> | null = null;
let loaded = false;

export function observeRequest(statusCode: number, latencyMs: number, method: string, route: string) {
  const key = `${method} ${route}`;
  const endpoint = endpoints.get(key) ?? { method, route, requests: 0, totalLatencyMs: 0, maxLatencyMs: 0 };
  endpoint.requests += 1;
  endpoint.totalLatencyMs += latencyMs;
  endpoint.maxLatencyMs = Math.max(endpoint.maxLatencyMs, latencyMs);
  endpoints.set(key, endpoint);
  metrics.totalRequests += 1;
  metrics.totalLatencyMs += latencyMs;
  if (statusCode >= 500) metrics.status5xx += 1;
  else if (statusCode >= 400) metrics.status4xx += 1;
  else metrics.status2xx += 1;
  dirty = true;
}

export async function observeResponse(request: FastifyRequest, reply: FastifyReply) {
  const start = (request as FastifyRequest & { _start?: number })._start ?? Date.now();
  observeRequest(reply.statusCode, Date.now() - start, request.method, request.routeOptions.url ?? "<unmatched>");
}

export function setActiveCollaborationConnections(count: number) {
  metrics.activeCollaborationConnections = Math.max(0, Math.floor(count));
  dirty = true;
}

export function getMetrics(): MetricsSnapshot {
  return { ...metrics, endpoints: Array.from(endpoints.values(), ({ totalLatencyMs, ...endpoint }) => ({
    ...endpoint, averageLatencyMs: Number((totalLatencyMs / endpoint.requests).toFixed(2)),
  })).sort((a, b) => b.averageLatencyMs - a.averageLatencyMs) };
}

/** Load counters from DocumentStore once at boot (best-effort). */
export async function loadPersistedMetrics(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    const doc = await getDocumentStore().get(METRICS_PATH);
    if (!doc) return;
    metrics.totalRequests = Number(doc.totalRequests) || 0;
    metrics.status2xx = Number(doc.status2xx) || 0;
    metrics.status4xx = Number(doc.status4xx) || 0;
    metrics.status5xx = Number(doc.status5xx) || 0;
    metrics.totalLatencyMs = Number(doc.totalLatencyMs) || 0;
    if (typeof doc.persistedAt === "string") metrics.persistedAt = doc.persistedAt;
    dirty = false;
  } catch (err) {
    console.warn("[metrics] load failed", err);
  }
}

export async function persistMetrics(): Promise<void> {
  if (!dirty) return;
  const ts = new Date().toISOString();
  const payload = {
    totalRequests: metrics.totalRequests,
    status2xx: metrics.status2xx,
    status4xx: metrics.status4xx,
    status5xx: metrics.status5xx,
    totalLatencyMs: metrics.totalLatencyMs,
    persistedAt: ts,
  };
  try {
    await getDocumentStore().set(METRICS_PATH, payload, { merge: true });
    metrics.persistedAt = ts;
    dirty = false;
  } catch (err) {
    console.warn("[metrics] persist failed", err);
  }
}

/** Periodic flush + process signal hooks. Safe to call once at startup. */
export function startMetricsPersistence(intervalMs = 30_000): void {
  void loadPersistedMetrics();
  if (flushTimer) return;
  flushTimer = setInterval(() => {
    void persistMetrics();
  }, intervalMs);
  if (typeof flushTimer.unref === "function") flushTimer.unref();

  const flush = () => {
    void persistMetrics();
  };
  process.once("beforeExit", flush);
  process.once("SIGTERM", flush);
  process.once("SIGINT", flush);
}
