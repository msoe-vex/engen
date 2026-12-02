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
  limit?: number;
};

export interface LoggingPort {
  queryLogs(opts?: LogQueryOptions): Promise<LogEntryItem[]>;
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

  async queryLogs(opts: LogQueryOptions = {}): Promise<LogEntryItem[]> {
    const limit = Math.min(200, Math.max(1, opts.limit ?? 50));
    const search = (opts.search || "").trim().toLowerCase();
    return this.entries
      .filter((e) => {
        if (opts.service && opts.service !== "all" && e.service !== opts.service) return false;
        if (opts.severity && opts.severity !== "ALL" && e.severity !== opts.severity) return false;
        if (search && !e.message.toLowerCase().includes(search)) return false;
        return true;
      })
      .slice(0, limit);
  }
}

/** Queries Google Cloud Logging for Cloud Run revisions in the current project. */
export class GcpLoggingAdapter implements LoggingPort {
  private readonly logging: Logging;

  constructor(projectId?: string) {
    this.logging = new Logging(projectId ? { projectId } : undefined);
  }

  async queryLogs(opts: LogQueryOptions = {}): Promise<LogEntryItem[]> {
    const limit = Math.min(200, Math.max(1, opts.limit ?? 50));
    const filters: string[] = ['resource.type="cloud_run_revision"'];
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

    const [entries] = await this.logging.getEntries({
      filter: filters.join(" AND "),
      orderBy: "timestamp desc",
      pageSize: limit,
    });

    return entries.map((entry) => {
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
        message = String(data.msg || data.message || JSON.stringify(data));
        details = data;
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
  }
}

export function createLoggingPort(): LoggingPort {
  const projectId = process.env.GCP_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT;
  if (projectId && process.env.NODE_ENV === "production") {
    return new GcpLoggingAdapter(projectId);
  }
  return new MemoryLoggingAdapter();
}
