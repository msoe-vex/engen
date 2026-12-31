import type { JobCredentialStore, JudgeCredential } from "./jobCredentialStore.js";

/** Process-local BYOK handoff for local HTTP dispatch. Lost on Core restart. */
export class MemoryJobCredentialStore implements JobCredentialStore {
  private readonly values = new Map<string, { credential: JudgeCredential; expiresAt: number }>();

  async put(jobId: string, credential: JudgeCredential, expiresAt: number): Promise<void> {
    this.values.set(jobId, { credential, expiresAt });
  }

  async get(jobId: string, expiresAt: number): Promise<JudgeCredential | null> {
    const row = this.values.get(jobId);
    if (!row || row.expiresAt !== expiresAt || row.expiresAt <= Date.now()) return null;
    return row.credential;
  }

  async delete(jobId: string): Promise<void> {
    this.values.delete(jobId);
  }
}
