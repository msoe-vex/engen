import { MemoryJobCredentialStore } from "./memoryJobCredentialStore.js";
import { SecretManagerJobCredentialStore } from "./secretManagerJobCredentialStore.js";
import type { JobCredentialStore } from "./jobCredentialStore.js";

const projectId = process.env.JOB_CREDENTIAL_PROJECT?.trim();
const mode = (process.env.JOB_DISPATCH || "pubsub").toLowerCase().trim();

/** Secret Manager in production; in-memory store for local HTTP/Tasks until scoped secrets exist. */
export const jobCredentialStore: JobCredentialStore | null = projectId
  ? new SecretManagerJobCredentialStore(projectId)
  : mode === "http" || mode === "tasks"
    ? new MemoryJobCredentialStore()
    : null;
