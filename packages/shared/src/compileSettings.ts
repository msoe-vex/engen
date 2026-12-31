/** Persisted compile layout. Missing fields use the current notebook defaults. */

export const COMPILE_SECTIONS = ["title", "members", "phases", "toc", "entries"] as const;
export type CompileSection = (typeof COMPILE_SECTIONS)[number];

export type CompileSettings = {
  version: 1;
  sections: CompileSection[];
  pageSize: "a4" | "letter";
  margin: "narrow" | "normal" | "wide";
  fontSize: 11 | 12;
  accentColor: string;
  tableStyle: "lined" | "plain";
};

export const DEFAULT_COMPILE_SETTINGS: CompileSettings = {
  version: 1,
  sections: [...COMPILE_SECTIONS],
  pageSize: "a4",
  margin: "normal",
  fontSize: 12,
  accentColor: "1E90FF",
  tableStyle: "lined",
};

export function parseCompileSettings(input: unknown): CompileSettings {
  const raw = input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const sections = Array.isArray(raw.sections) ? raw.sections.filter((item): item is CompileSection => COMPILE_SECTIONS.includes(item as CompileSection)) : [...DEFAULT_COMPILE_SETTINGS.sections];
  const unique = [...new Set(sections)];
  if (!unique.includes("entries")) unique.push("entries");
  const pageSize = raw.pageSize === "letter" ? "letter" : "a4";
  const margin = raw.margin === "narrow" || raw.margin === "wide" ? raw.margin : "normal";
  const fontSize = raw.fontSize === 11 ? 11 : 12;
  const accent = typeof raw.accentColor === "string" ? raw.accentColor.replace(/^#/, "").toUpperCase() : DEFAULT_COMPILE_SETTINGS.accentColor;
  if (!/^[0-9A-F]{6}$/.test(accent)) throw new Error("Invalid compile settings");
  return {
    version: 1,
    sections: unique,
    pageSize,
    margin,
    fontSize,
    accentColor: accent,
    tableStyle: raw.tableStyle === "plain" ? "plain" : "lined",
  };
}

export function compileSettingsEqual(a: CompileSettings, b: CompileSettings): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
