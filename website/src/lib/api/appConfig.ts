// Client-side runtime config — initialized by the root Server Component (app/layout.tsx).
// Avoids baking service URLs into the JS bundle at build time and avoids an extra /api/config fetch.

export type AppConfig = {
  coreApiUrl: string;
  collabWsUrl: string;
};

let _config: AppConfig | null = null;

/** Initializes the runtime app config synchronously on the client. */
export function initAppConfig(cfg: AppConfig): void {
  _config = cfg;
}

/** Synchronous accessor — returns initialized config or localhost fallback. */
export function getAppConfigSync(): AppConfig {
  return (
    _config ?? {
      coreApiUrl: "http://localhost:8080",
      collabWsUrl: "ws://localhost:1234",
    }
  );
}
