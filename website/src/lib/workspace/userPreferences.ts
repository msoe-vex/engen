/**
 * Sole hydrate/sync bridge for user preferences (#41).
 *
 * Audit matrix (single source of truth per setting):
 *
 * | Setting              | Owner store                         | localStorage key              | Sync |
 * | -------------------- | ----------------------------------- | ----------------------------- | ---- |
 * | theme                | server (cache local via next-themes)| (next-themes)                 | yes  |
 * | defaultAuthors       | server + local cache                | nb-pref-default-authors       | yes  |
 * | genai.enabled/provider/models/baseUrls | server + local cache     | nb-genai-settings (non-keys)  | yes  |
 * | genai API keys       | **local only** (ADR-003)            | nb-genai-settings.keys        | never|
 * | lastOrgId            | server + local cache                | nb-pref-last-org-id           | yes  |
 * | explorerSort         | server + local cache                | nb-pref-explorer-sort         | yes  |
 * | onboarding           | local only                          | ene:onboarding:v1             | no   |
 * | side-rail width/collapse | local only (per notebook)       | ene:rail:*                    | no   |
 * | explorer filters UI  | session only                        | nb-explorer-filters:*         | no   |
 *
 * Break/reset: legacy author keys (`nb-last-authors`, `nb-last-author`) are deleted on sight; no migration.
 */
import type { UserPreferences, UserProfile } from "@engineering-notebook/shared";
import { cloudApi } from "@/lib/api/api";
import {
  GENAI_STORAGE_KEY,
  getGenAISettings,
  setGenAIBaseUrl,
  setGenAIEnabled,
  setGenAIModel,
  setGenAIProvider,
  type GenAIProviderId,
  isGenAIProviderId,
} from "@/lib/genai";
import { readDefaultAuthors, writeDefaultAuthors } from "@/lib/notebook/metadata";

export type ThemeId = "light" | "dark" | "system";

export const PREF_DEFAULT_AUTHORS_KEY = "nb-pref-default-authors";
export const PREF_LAST_ORG_KEY = "nb-pref-last-org-id";
export const PREF_EXPLORER_SORT_KEY = "nb-pref-explorer-sort";
/** Removed (#41) — break/reset; do not migrate. */
export const LEGACY_AUTHOR_KEYS = ["nb-last-authors", "nb-last-author"] as const;

export function scrubLegacyPreferenceKeys(): void {
  if (typeof window === "undefined") return;
  for (const key of LEGACY_AUTHOR_KEYS) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }
}

export function readLastOrgId(): string | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const v = localStorage.getItem(PREF_LAST_ORG_KEY);
    return v?.trim() || undefined;
  } catch {
    return undefined;
  }
}

export function writeLastOrgId(orgId: string | undefined): void {
  if (typeof window === "undefined") return;
  try {
    if (!orgId?.trim()) localStorage.removeItem(PREF_LAST_ORG_KEY);
    else localStorage.setItem(PREF_LAST_ORG_KEY, orgId.trim());
  } catch {
    /* ignore */
  }
}

export function readExplorerSort(): UserPreferences["explorerSort"] | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = localStorage.getItem(PREF_EXPLORER_SORT_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as UserPreferences["explorerSort"];
    if (
      parsed &&
      (parsed.by === "date" || parsed.by === "title" || parsed.by === "order") &&
      (parsed.direction === "asc" || parsed.direction === "desc")
    ) {
      return parsed;
    }
  } catch {
    /* ignore */
  }
  return undefined;
}

export function writeExplorerSort(sort: UserPreferences["explorerSort"] | undefined): void {
  if (typeof window === "undefined") return;
  try {
    if (!sort) localStorage.removeItem(PREF_EXPLORER_SORT_KEY);
    else localStorage.setItem(PREF_EXPLORER_SORT_KEY, JSON.stringify(sort));
  } catch {
    /* ignore */
  }
}

/** Build Firestore-safe prefs from current local settings (never includes API keys). */
export function collectLocalPreferences(theme?: string | null): UserPreferences {
  scrubLegacyPreferenceKeys();
  const genai = getGenAISettings();
  return {
    theme: theme === "light" || theme === "dark" || theme === "system" ? theme : "system",
    defaultAuthors: readDefaultAuthors(),
    genai: {
      enabled: genai.enabled === true,
      provider: genai.provider,
      models: { ...genai.models },
      baseUrls: { ...genai.baseUrls },
      // Intentionally omit keys — ADR-003.
    },
    lastOrgId: readLastOrgId(),
    explorerSort: readExplorerSort(),
  };
}

/** True if a preferences payload contains API key material (must never PATCH). */
export function preferencesPayloadContainsSecrets(prefs: unknown): boolean {
  if (!prefs || typeof prefs !== "object") return false;
  const g = (prefs as { genai?: unknown }).genai;
  if (!g || typeof g !== "object") return false;
  const keys = (g as { keys?: unknown }).keys;
  if (!keys || typeof keys !== "object") return false;
  return Object.values(keys as Record<string, unknown>).some(
    (v) => typeof v === "string" && v.trim().length > 0
  );
}

/** Apply server prefs onto local storage / theme. Keys are never taken from the server. */
export function applyServerPreferences(
  prefs: UserPreferences | undefined,
  setTheme: (theme: string) => void
) {
  scrubLegacyPreferenceKeys();
  if (!prefs) return;
  if (prefs.theme) setTheme(prefs.theme);
  if (prefs.defaultAuthors) writeDefaultAuthors(prefs.defaultAuthors);
  if (prefs.lastOrgId !== undefined) writeLastOrgId(prefs.lastOrgId || undefined);
  if (prefs.explorerSort !== undefined) writeExplorerSort(prefs.explorerSort);
  if (prefs.genai) {
    if (typeof prefs.genai.enabled === "boolean") setGenAIEnabled(prefs.genai.enabled);
    if (prefs.genai.provider && isGenAIProviderId(prefs.genai.provider)) {
      setGenAIProvider(prefs.genai.provider);
    }
    const provider = (prefs.genai.provider && isGenAIProviderId(prefs.genai.provider)
      ? prefs.genai.provider
      : getGenAISettings().provider) as GenAIProviderId;
    if (prefs.genai.models) {
      for (const [id, model] of Object.entries(prefs.genai.models)) {
        if (isGenAIProviderId(id) && model) setGenAIModel(model, id);
      }
      if (prefs.genai.models[provider]) setGenAIModel(prefs.genai.models[provider], provider);
    }
    if (prefs.genai.baseUrls) {
      for (const [id, url] of Object.entries(prefs.genai.baseUrls)) {
        if (isGenAIProviderId(id) && url) setGenAIBaseUrl(url, id);
      }
    }
    // Never apply keys from server even if a buggy client stored them.
  }
}

let syncTimer: ReturnType<typeof setTimeout> | null = null;

export function schedulePreferencesSync(theme?: string | null) {
  if (typeof window === "undefined") return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    const preferences = collectLocalPreferences(theme);
    if (preferencesPayloadContainsSecrets(preferences)) {
      console.error("refusing to sync preferences that contain API keys");
      return;
    }
    void cloudApi
      .patchMe({ preferences })
      .catch((err) => console.warn("preferences sync failed", err));
  }, 600);
}

/**
 * Hydrate non-secret prefs from server (server wins). API keys stay in localStorage.
 * Break/reset: no legacy migration — scrub old keys and apply server fields.
 */
export async function hydratePreferencesFromServer(
  setTheme: (theme: string) => void
): Promise<UserProfile | null> {
  scrubLegacyPreferenceKeys();
  try {
    const profile = (await cloudApi.me()) as UserProfile;
    applyServerPreferences(profile.preferences, setTheme);
    return profile;
  } catch {
    return null;
  }
}

/** Exported for tests — GenAI storage key must remain the only place for API keys. */
export { GENAI_STORAGE_KEY };
