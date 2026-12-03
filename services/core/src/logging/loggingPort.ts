import { Logging } from "@google-cloud/logging";

export type LogSeverity = "DEFAULT" | "INFO" | "WARNING" | "ERROR";

export type LogEntryItem = {
  timestamp: string;
  severity: string;
  service: string;
  message: string;
  requestId?: string;
  details?: Record<string, unknown>;
};

export type LogQueryOptions = {
  service?: string;
  severity?: LogSeverity | string;
  search?: string;
  since?: string;
  until?: string;
  limit?: number;
  pageToken?: string;
};

export type LogQueryResult = {
  entries: LogEntryItem[];
  nextPageToken?: string;
};

export interface LoggingPort {
  queryLogs(opts?: LogQueryOptions): Promise<LogQueryResult>;
}

/** In-memory ring buffer adapter for local development and unit tests. */
export class MemoryLoggingAdapter implements LoggingPort {
  private readonly entries: LogEntryItem[] = [];
  constructor(private readonly maxEntries = 200) {}

  push(entry: LogEntryItem): void {
    this.entries.unshift(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.length = this.maxEntries;
    }
  }

  async queryLogs(opts: LogQueryOptions = {}): Promise<LogQueryResult> {
    const rank: Record<string, number> = { DEFAULT: 0, INFO: 1, WARNING: 2, ERROR: 3 };
    const minRank = opts.severity && opts.severity !== "ALL" ? (rank[opts.severity] ?? 0) : 0;
    const limit = Math.min(200, Math.max(1, opts.limit ?? 50));
    const offset = opts.pageToken ? Math.max(0, Number(opts.pageToken) || 0) : 0;
    const search = (opts.search || "").trim().toLowerCase();
    const filtered = this.entries.filter((e) => {
      if (opts.service && opts.service !== "all" && e.service !== opts.service) return false;
      if (opts.severity && opts.severity !== "ALL" && (rank[e.severity] ?? 0) < minRank) return false;
      if (opts.since && e.timestamp < opts.since) return false;
      if (opts.until && e.timestamp > opts.until) return false;
      if (search && !e.message.toLowerCase().includes(search)) return false;
      return true;
    });
    const page = filtered.slice(offset, offset + limit);
    const nextPageToken = offset + limit < filtered.length ? String(offset + limit) : undefined;
    return { entries: page, nextPageToken };
  }
}

/** Queries Google Cloud Logging for Cloud Run revisions in the current project. */
export class GcpLoggingAdapter implements LoggingPort {
  private readonly logging: Logging;

  constructor(projectId?: string) {
    this.logging = new Logging(projectId ? { projectId } : undefined);
  }

  async queryLogs(opts: LogQueryOptions = {}): Promise<LogQueryResult> {
    const limit = Math.min(200, Math.max(1, opts.limit ?? 50));
    const since = opts.since || new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const filters: string[] = [
      'resource.type="cloud_run_revision"',
      `timestamp>="${since}"`,
    ];
    if (opts.until) {
      filters.push(`timestamp<="${opts.until}"`);
    }
    if (opts.service && opts.service !== "all") {
      const safeService = opts.service.replace(/[^a-zA-Z0-9_-]/g, "");
      if (safeService) filters.push(`resource.labels.service_name="${safeService}"`);
    }
    if (opts.severity && opts.severity !== "ALL") {
      const safeSev = opts.severity.replace(/[^A-Z]/g, "");
      if (safeSev) filters.push(`severity>=${safeSev}`);
    }
    if (opts.search && opts.search.trim()) {
      const escaped = opts.search.trim().replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      filters.push(`(textPayload:"${escaped}" OR jsonPayload.msg:"${escaped}" OR jsonPayload.message:"${escaped}")`);
    }

    const [entries, , apiResponse] = await this.logging.getEntries({
      filter: filters.join(" AND "),
      orderBy: "timestamp desc",
      pageSize: limit,
      pageToken: opts.pageToken || undefined,
      autoPaginate: false,
    });

    const mapped = entries.map((entry) => {
      const meta = entry.metadata || {};
      const data = entry.data as Record<string, unknown> | string | undefined;
      const service = String(meta.resource?.labels?.service_name || "unknown");
      const severity = String(meta.severity || "DEFAULT");
      const timestamp =
        meta.timestamp instanceof Date
          ? meta.timestamp.toISOString()
          : typeof meta.timestamp === "string"
            ? meta.timestamp
            : new Date().toISOString();

      let message = "";
      let details: Record<string, unknown> | undefined;
      if (typeof data === "string") {
        message = data;
      } else if (data && typeof data === "object") {
        if ("type_url" in data && typeof data.type_url === "string") {
          const shortType = data.type_url.split(".").pop() || data.type_url;
          message = `[${shortType}] ${meta.logName ? String(meta.logName).split("/").pop() : "audit event"}`;
          details = { type_url: data.type_url, logName: meta.logName };
        } else {
          message = String(data.msg || data.message || JSON.stringify(data));
          details = data;
        }
      }
      if (!message && meta.httpRequest) {
        const h = meta.httpRequest as {
          requestMethod?: string;
          requestUrl?: string;
          status?: number;
          latency?: string | { seconds?: number; nanos?: number };
        };
        message = `${h.requestMethod || "HTTP"} ${h.requestUrl || ""} → ${h.status ?? ""}`.trim();
        details = { ...(details || {}), httpRequest: meta.httpRequest };
      }
      if (!message) {
        message = meta.logName ? `[${String(meta.logName).split("/").pop()}]` : "(empty log entry)";
      }
      return {
        timestamp,
        severity,
        service,
        message,
        requestId: typeof details?.reqId === "string" ? details.reqId : undefined,
        details,
      };
    });

    const nextPageToken =
      (apiResponse as { nextPageToken?: string } | undefined)?.nextPageToken || undefined;
    return { entries: mapped, nextPageToken };
  }
}

export function createLoggingPort(): LoggingPort {
  const projectId = process.env.GCP_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT;
  if (projectId && process.env.NODE_ENV === "production") {
    return new GcpLoggingAdapter(projectId);
  }
  const adapter = new MemoryLoggingAdapter();
  if (process.env.NODE_ENV !== "test") {
    const now = Date.now();
    adapter.push({
      timestamp: new Date(now - 120_000).toISOString(),
      severity: "INFO",
      service: "core",
      message: "Local dev mode: MemoryLoggingAdapter active (Cloud Logging used in production)",
      details: { env: process.env.NODE_ENV || "development" },
    });
    adapter.push({
      timestamp: new Date(now - 60_000).toISOString(),
      severity: "WARNING",
      service: "compile",
      message: "Example warning log for local UI preview",
      details: { sample: true },
    });
  }
  return adapter;
}
