export type CompileSnapshotMeta = {
  orgId: string;
  notebookId: string;
  schema?: string;
  compile?: Record<string, unknown>;
  notebook: {
    id: string;
    name?: string;
    title?: string;
    subtitle?: string;
    logoAssetId?: string;
    compileSettings?: unknown;
    phases?: Record<
      string,
      { name: string; description?: string; iconName?: string; color?: string; order: number }
    >;
  };
  members: Array<{
    id: string;
    name: string;
    role?: string;
    order?: number;
    imageAssetId?: string;
  }>;
  entries: Record<
    string,
    {
      title?: string;
      authors?: string[];
      phase?: string | null;
      createdAt?: string;
      updatedAt?: string;
      date?: string;
      order?: number;
      isTemplate?: boolean;
      hidden?: boolean;
      tags?: Array<{ key: string; name: string }>;
      assetIds?: string[];
      deletedAt?: string | null;
      tipTapGcsPath: string;
    }
  >;
  /** Path refs only — worker downloads bytes. */
  assets: Record<string, { contentType: string; gcsPath: string }>;
};

/** Hydrated for LaTeX workspace build. */
export type CompileSnapshot = {
  orgId: string;
  notebookId: string;
  notebook: CompileSnapshotMeta["notebook"];
  members: CompileSnapshotMeta["members"];
  entries: Record<
    string,
    Omit<CompileSnapshotMeta["entries"][string], "tipTapGcsPath"> & { tipTap: unknown }
  >;
  assets: Record<string, { contentType: string; bytes: Buffer }>;
};

function coreBase(): string {
  return (process.env.CORE_API_URL || "http://core:8080").replace(/\/$/, "");
}

function internalHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  const secret = process.env.INTERNAL_SERVICE_SECRET;
  if (secret) headers["x-internal-secret"] = secret;
  return headers;
}

export async function fetchCompileSnapshotMeta(
  orgId: string,
  notebookId: string,
  jobId?: string
): Promise<CompileSnapshotMeta> {
  const q = new URLSearchParams({ orgId, notebookId });
  if (jobId) q.set("jobId", jobId);
  const url = `${coreBase()}/internal/compile/snapshot?${q.toString()}`;
  const res = await fetch(url, { headers: internalHeaders({ Accept: "application/json" }) });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`snapshot ${res.status}: ${text}`);
  }
  return (await res.json()) as CompileSnapshotMeta;
}



export async function fetchStorageObject(
  orgId: string,
  notebookId: string,
  key: string
): Promise<Buffer | null> {
  const q = new URLSearchParams({ orgId, notebookId, key });
  const url = `${coreBase()}/internal/storage/object?${q.toString()}`;
  const res = await fetch(url, { headers: internalHeaders() });
  if (res.status === 404) return null;
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`storage object ${res.status}: ${text.slice(0, 200)}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

export async function fetchAssetRef(
  orgId: string,
  notebookId: string,
  assetId: string
): Promise<{ contentType: string; gcsPath: string }> {
  const q = new URLSearchParams({ orgId, notebookId, assetId });
  const url = `${coreBase()}/internal/compile/asset-ref?${q.toString()}`;
  const res = await fetch(url, { headers: internalHeaders({ Accept: "application/json" }) });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`asset-ref ${res.status}: ${text.slice(0, 200)}`);
  }
  return (await res.json()) as { contentType: string; gcsPath: string };
}

export async function uploadCompileExport(
  orgId: string,
  notebookId: string,
  pdf: Buffer,
  jobId?: string,
  leaseId?: string
): Promise<{ createdAt: string; exportId?: string }> {
  const q = new URLSearchParams({ orgId, notebookId });
  if (jobId) q.set("jobId", jobId);
  if (leaseId) q.set("leaseId", leaseId);
  const url = `${coreBase()}/internal/compile/export?${q.toString()}`;
  const res = await fetch(url, {
    method: "PUT",
    headers: internalHeaders({ "content-type": "application/pdf" }),
    body: new Uint8Array(pdf),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `export upload ${res.status}`);
  }
  const data = (await res.json()) as { createdAt?: string; exportId?: string };
  return {
    createdAt: data.createdAt || new Date().toISOString(),
    exportId: data.exportId,
  };
}

export async function reportCompileFailed(
  orgId: string,
  notebookId: string,
  error: string,
  jobId?: string,
  leaseId?: string
): Promise<void> {
  const url = `${coreBase()}/internal/compile/failed`;
  const res = await fetch(url, {
    method: "POST",
    headers: internalHeaders({ "content-type": "application/json" }),
    body: JSON.stringify({ orgId, notebookId, error, jobId, leaseId }),
  });
  if (!res.ok) throw new Error(`Could not record compile failure (${res.status})`);
}

export async function reportCompileProgress(
  orgId: string,
  notebookId: string,
  jobId: string,
  status: string,
  progress: number,
  opts?: { stage?: string; detail?: string; leaseId?: string }
): Promise<void> {
  const url = `${coreBase()}/internal/compile/progress`;
  await fetch(url, {
    method: "POST",
    headers: internalHeaders({ "content-type": "application/json" }),
    body: JSON.stringify({
      orgId,
      notebookId,
      jobId,
      status,
      progress,
      stage: opts?.stage,
      detail: opts?.detail,
      leaseId: opts?.leaseId,
    }),
  }).catch(() => undefined);
}

async function postJob(path: string, body: Record<string, unknown>): Promise<Response> {
  return fetch(`${coreBase()}${path}`, {
    method: "POST",
    headers: internalHeaders({ "content-type": "application/json" }),
    body: JSON.stringify(body),
  });
}

export async function claimCompileJob(orgId: string, notebookId: string, jobId: string): Promise<{ state: string; leaseId?: string; payload?: Record<string, unknown> }> {
  const res = await postJob("/internal/jobs/claim", { orgId, notebookId, jobId, type: "compile" });
  const data = (await res.json().catch(() => ({}))) as { state?: string; leaseId?: string; payload?: Record<string, unknown>; error?: string };
  if (res.status === 409) return { state: "busy" };
  if (!res.ok) throw new Error(data.error || `claim ${res.status}`);
  return { state: data.state || "missing", leaseId: data.leaseId, payload: data.payload };
}

export async function heartbeatCompileJob(orgId: string, notebookId: string, jobId: string, leaseId: string, status: string, progress: number): Promise<boolean> {
  const res = await postJob("/internal/jobs/heartbeat", { orgId, notebookId, jobId, type: "compile", leaseId, status, progress });
  return res.ok;
}

export async function retryCompileJob(orgId: string, notebookId: string, jobId: string, leaseId: string): Promise<void> {
  await postJob("/internal/jobs/retry", { orgId, notebookId, jobId, type: "compile", leaseId });
}
