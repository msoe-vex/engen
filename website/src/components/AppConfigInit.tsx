"use client";

import { initAppConfig, type AppConfig } from "@/lib/api/appConfig";

export function AppConfigInit({ config }: { config: AppConfig }) {
  initAppConfig(config);
  return null;
}
