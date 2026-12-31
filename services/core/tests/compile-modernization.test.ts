import { describe, expect, it } from "vitest";
import {
  DEFAULT_COMPILE_SETTINGS,
  convertTableToLatex,
  entryMatchesCompileFilter,
  parseCompileSettings,
  parseCompileTagFilter,
  parseEntryTags,
} from "../../../packages/shared/src/index.js";

describe("compile modernization contracts", () => {
  it("normalizes tags and applies include/exclude compile filters", () => {
    expect(parseEntryTags(["  Design  ", "design", "Build"])).toEqual([
      { key: "design", name: "Design" },
      { key: "build", name: "Build" },
    ]);
    const filter = parseCompileTagFilter({ include: ["design"], exclude: ["draft"] });
    expect(entryMatchesCompileFilter({ tags: [{ key: "design", name: "Design" }] }, filter)).toBe(true);
    expect(entryMatchesCompileFilter({ tags: [{ key: "design", name: "Design" }, { key: "draft", name: "Draft" }] }, filter)).toBe(false);
    expect(entryMatchesCompileFilter({ hidden: true, tags: [{ key: "design", name: "Design" }] }, filter)).toBe(false);
    expect(entryMatchesCompileFilter({}, parseCompileTagFilter({}))).toBe(true);
  });

  it("defaults compile settings and keeps the entries section", () => {
    expect(parseCompileSettings(undefined)).toEqual(DEFAULT_COMPILE_SETTINGS);
    expect(parseCompileSettings({ sections: ["toc"], pageSize: "letter", accentColor: "#112233" })).toMatchObject({
      sections: ["toc", "entries"],
      pageSize: "letter",
      accentColor: "112233",
    });
  });

  it("renders wrapped headers and merged cells", () => {
    const latex = convertTableToLatex({
      type: "table",
      attrs: { title: "Loads", caption: "Cases", id: "t1" },
      content: [
        { type: "tableRow", content: [
          { type: "tableHeader", attrs: { colspan: 2, rowspan: 1 }, content: [{ type: "paragraph", content: [{ type: "text", text: "Header" }] }] },
        ] },
        { type: "tableRow", content: [
          { type: "tableCell", attrs: { colspan: 1, rowspan: 1 }, content: [{ type: "paragraph", content: [{ type: "text", text: "A very long cell value that should wrap" }] }] },
          { type: "tableCell", attrs: { colspan: 1, rowspan: 1 }, content: [{ type: "paragraph", content: [{ type: "text", text: "B" }] }] },
        ] },
      ],
    });
    expect(latex).toContain("\\textbf{Header}");
    expect(latex).toContain("\\multicolumn{2}");
    expect(latex).toContain("p{\\dimexpr");
    expect(latex).toContain("A very long cell value that should wrap");
  });

  it("uses a floating table when merged rows would break across longtable pages", () => {
    const rows = Array.from({ length: 13 }, (_, index) => ({
      type: "tableRow",
      content: [{ type: "tableCell", attrs: { colspan: 1, rowspan: index === 0 ? 2 : 1 }, content: [{ type: "paragraph", content: [{ type: "text", text: `Row ${index}` }] }] }],
    }));
    expect(convertTableToLatex({ type: "table", content: rows })).toContain("\\notebooktable");
    expect(convertTableToLatex({ type: "table", content: rows.map((row) => ({ ...row, content: [{ type: "tableCell", content: row.content[0].content }] })) })).toContain("\\notebooklongtable");
  });
});
