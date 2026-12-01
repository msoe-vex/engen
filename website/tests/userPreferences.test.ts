import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  LEGACY_AUTHOR_KEYS,
  PREF_DEFAULT_AUTHORS_KEY,
  collectLocalPreferences,
  preferencesPayloadContainsSecrets,
  scrubLegacyPreferenceKeys,
  applyServerPreferences,
} from "@/lib/workspace/userPreferences";
import { GENAI_STORAGE_KEY } from "@/lib/genai";

function installMemoryLocalStorage() {
  const map = new Map<string, string>();
  const store = {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
  vi.stubGlobal("localStorage", store);
  vi.stubGlobal("window", { localStorage: store, dispatchEvent: () => true });
}

describe("user preferences consolidation (#41)", () => {
  beforeEach(() => {
    installMemoryLocalStorage();
    localStorage.clear();
  });

  it("scrubLegacyPreferenceKeys removes old author keys (break/reset)", () => {
    localStorage.setItem("nb-last-authors", JSON.stringify(["Ada"]));
    localStorage.setItem("nb-last-author", "Ada");
    scrubLegacyPreferenceKeys();
    for (const key of LEGACY_AUTHOR_KEYS) {
      expect(localStorage.getItem(key)).toBeNull();
    }
  });

  it("collectLocalPreferences never includes API keys", () => {
    localStorage.setItem(
      GENAI_STORAGE_KEY,
      JSON.stringify({
        enabled: true,
        provider: "openai",
        keys: { openai: "sk-secret-should-not-sync" },
        models: { openai: "gpt-4o-mini" },
        baseUrls: {},
      })
    );
    localStorage.setItem(PREF_DEFAULT_AUTHORS_KEY, JSON.stringify(["Ada"]));
    const prefs = collectLocalPreferences("dark");
    expect(prefs.theme).toBe("dark");
    expect(prefs.defaultAuthors).toEqual(["Ada"]);
    expect(prefs.genai?.enabled).toBe(true);
    expect(prefs.genai?.provider).toBe("openai");
    expect(prefs.genai?.models?.openai).toBe("gpt-4o-mini");
    expect(prefs.genai).not.toHaveProperty("keys");
    expect(JSON.stringify(prefs)).not.toContain("sk-secret");
  });

  it("preferencesPayloadContainsSecrets detects key material", () => {
    expect(preferencesPayloadContainsSecrets({ genai: { keys: { openai: "sk-x" } } })).toBe(
      true
    );
    expect(preferencesPayloadContainsSecrets({ genai: { provider: "openai" } })).toBe(false);
  });

  it("applyServerPreferences restores non-secrets without touching local keys", () => {
    localStorage.setItem(
      GENAI_STORAGE_KEY,
      JSON.stringify({
        enabled: false,
        provider: "gemini",
        keys: { openai: "sk-keep-local" },
        models: {},
        baseUrls: {},
      })
    );
    const setTheme = vi.fn();
    applyServerPreferences(
      {
        theme: "light",
        defaultAuthors: ["Grace"],
        genai: { enabled: true, provider: "openai", models: { openai: "gpt-4o" } },
      },
      setTheme
    );
    expect(setTheme).toHaveBeenCalledWith("light");
    expect(JSON.parse(localStorage.getItem(PREF_DEFAULT_AUTHORS_KEY) || "[]")).toEqual([
      "Grace",
    ]);
    const stored = JSON.parse(localStorage.getItem(GENAI_STORAGE_KEY) || "{}") as {
      keys?: Record<string, string>;
      enabled?: boolean;
      provider?: string;
    };
    expect(stored.keys?.openai).toBe("sk-keep-local");
    expect(stored.enabled).toBe(true);
    expect(stored.provider).toBe("openai");
  });
});
