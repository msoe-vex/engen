import type {
  DocumentData,
  DocumentQueryOpts,
  DocumentBatchOp,
  DocumentStore,
} from "@engineering-notebook/shared";

function getCoreUrl(): string {
  const url =
    process.env.CORE_API_INTERNAL_URL ||
    process.env.NEXT_PUBLIC_CORE_API_URL ||
    "http://127.0.0.1:8080";
  return url.replace(/\/$/, "");
}

function getInternalSecret(): string {
  return process.env.INTERNAL_SERVICE_SECRET || "local-dev-secret";
}

/**
 * HttpDocumentStore
 * Completely decouples the Next.js frontend from any concrete database implementation.
 * All persistence operations flow cleanly through the Core service via its internal metadata API.
 */
export class HttpDocumentStore implements DocumentStore {
  private baseUrl: string;
  private secret: string;

  constructor(baseUrl?: string, secret?: string) {
    this.baseUrl = baseUrl || getCoreUrl();
    this.secret = secret || getInternalSecret();
  }

  private headers(includeJson = true): Record<string, string> {
    const h: Record<string, string> = {
      "x-internal-secret": this.secret,
    };
    if (includeJson) {
      h["content-type"] = "application/json";
    }
    return h;
  }

  async get(path: string): Promise<DocumentData | null> {
    const res = await fetch(`${this.baseUrl}/internal/metadata/doc/${path}`, {
      method: "GET",
      headers: this.headers(false),
      cache: "no-store",
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`HttpDocumentStore get error: ${res.status} ${await res.text()}`);
    }
    return (await res.json()) as DocumentData;
  }

  async set(path: string, data: DocumentData, opts?: { merge?: boolean }): Promise<void> {
    const res = await fetch(`${this.baseUrl}/internal/metadata/doc/${path}`, {
      method: "PUT",
      headers: this.headers(true),
      body: JSON.stringify({ data, merge: opts?.merge ?? false }),
    });
    if (!res.ok) {
      throw new Error(`HttpDocumentStore set error: ${res.status} ${await res.text()}`);
    }
  }

  async update(path: string, data: DocumentData): Promise<void> {
    const res = await fetch(`${this.baseUrl}/internal/metadata/doc/${path}`, {
      method: "PATCH",
      headers: this.headers(true),
      body: JSON.stringify({ data }),
    });
    if (!res.ok) {
      throw new Error(`HttpDocumentStore update error: ${res.status} ${await res.text()}`);
    }
  }

  async delete(path: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/internal/metadata/doc/${path}`, {
      method: "DELETE",
      headers: this.headers(false),
    });
    if (res.status === 404) return;
    if (!res.ok) {
      throw new Error(`HttpDocumentStore delete error: ${res.status} ${await res.text()}`);
    }
  }

  async query(collectionPath: string, opts?: DocumentQueryOpts): Promise<DocumentData[]> {
    const res = await fetch(`${this.baseUrl}/internal/metadata/query/${encodeURIComponent(collectionPath)}`, {
      method: "POST",
      headers: this.headers(true),
      body: JSON.stringify(opts || {}),
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`HttpDocumentStore query error: ${res.status} ${await res.text()}`);
    }
    const json = (await res.json()) as { docs: DocumentData[] };
    return json.docs || [];
  }

  async count(collectionPath: string): Promise<number> {
    const res = await fetch(`${this.baseUrl}/internal/metadata/count/${encodeURIComponent(collectionPath)}`, {
      method: "GET",
      headers: this.headers(false),
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`HttpDocumentStore count error: ${res.status} ${await res.text()}`);
    }
    const json = (await res.json()) as { count: number };
    return json.count ?? 0;
  }

  async batch(ops: DocumentBatchOp[]): Promise<void> {
    const res = await fetch(`${this.baseUrl}/internal/metadata/batch`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ ops }),
    });
    if (!res.ok) {
      throw new Error(`HttpDocumentStore batch error: ${res.status} ${await res.text()}`);
    }
  }
}

let storeInstance: DocumentStore | null = null;

export function getWebsiteDocumentStore(): DocumentStore {
  if (!storeInstance) {
    storeInstance = new HttpDocumentStore();
  }
  return storeInstance;
}
