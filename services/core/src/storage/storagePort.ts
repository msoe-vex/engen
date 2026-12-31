import type { Readable } from "node:stream";

export interface StorageObjectStat {
  byteSize: number;
  contentType?: string;
}

export interface StoragePort {
  /** Signed URLs work for workers too, so large objects can bypass Core's request limits. */
  directTransfer?: boolean;
  putObject(key: string, data: Buffer | string, contentType?: string): Promise<void>;
  /**
   * Stream bytes to storage without buffering the entire body in Core memory.
   * Returns total byte size written.
   */
  putObjectStream(
    key: string,
    stream: Readable,
    contentType?: string
  ): Promise<{ byteSize: number }>;
  getObject(key: string): Promise<Buffer | null>;
  exists(key: string): Promise<boolean>;
  statObject(key: string): Promise<StorageObjectStat | null>;
  copyObject(srcKey: string, dstKey: string): Promise<void>;
  deleteObject(key: string): Promise<void>;
  getSignedUrl(
    key: string,
    action: "read" | "write",
    expiresMs?: number,
    contentType?: string
  ): Promise<string>;
  publicUrl(key: string): string;
}

/**
 * In-memory / local-file style storage for tests; used when GCS is unavailable.
 */
export class MemoryStorage implements StoragePort {
  private objects = new Map<string, { data: Buffer; contentType: string }>();
  private baseUrl: string;

  constructor(baseUrl = "http://localhost:4443") {
    this.baseUrl = baseUrl.replace(/\/$/, "");
  }

  async putObject(key: string, data: Buffer | string, contentType = "application/octet-stream") {
    this.objects.set(key, {
      data: typeof data === "string" ? Buffer.from(data) : data,
      contentType,
    });
  }

  async putObjectStream(key: string, stream: Readable, contentType = "application/octet-stream") {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const data = Buffer.concat(chunks);
    await this.putObject(key, data, contentType);
    return { byteSize: data.byteLength };
  }

  async getObject(key: string) {
    return this.objects.get(key)?.data ?? null;
  }

  async exists(key: string) {
    return this.objects.has(key);
  }

  async statObject(key: string): Promise<StorageObjectStat | null> {
    const entry = this.objects.get(key);
    if (!entry) return null;
    return { byteSize: entry.data.byteLength, contentType: entry.contentType };
  }

  async copyObject(srcKey: string, dstKey: string) {
    const entry = this.objects.get(srcKey);
    if (!entry) throw new Error(`Object not found: ${srcKey}`);
    this.objects.set(dstKey, { data: Buffer.from(entry.data), contentType: entry.contentType });
  }

  async deleteObject(key: string) {
    this.objects.delete(key);
  }

  async getSignedUrl(
    key: string,
    _action: "read" | "write",
    _expiresMs = 3600_000,
    _contentType?: string
  ) {
    return this.publicUrl(key);
  }

  publicUrl(key: string) {
    const bucket = process.env.GCS_BUCKET || "engineering-notebook";
    return `${this.baseUrl}/storage/v1/b/${bucket}/o/${encodeURIComponent(key)}?alt=media`;
  }

  getRaw(key: string) {
    return this.objects.get(key);
  }
}
