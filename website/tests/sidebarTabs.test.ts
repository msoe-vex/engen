import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SidebarTabs } from "../src/components/shell/SidebarTabs";
import { getGradeActions, getRubricActions } from "../src/lib/objectActions";

describe("notebook sidebar controls", () => {
  it("renders accessible selected state and nonzero counts", () => {
    const html = renderToStaticMarkup(createElement(SidebarTabs, {
      tabs: [{ id: "rubrics", label: "Rubrics", count: 2 }, { id: "grades", label: "Grades", count: 0 }],
      value: "rubrics", onChange: () => {},
    }));
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain(">2</span>");
    expect(html).not.toContain(">0</span>");
  });

  it("offers renaming only for editable rubrics and grades", () => {
    const rename = () => {};
    expect(getRubricActions({}, { canEdit: true, onRename: rename }).map((x) => x.id)).toContain("rename");
    expect(getRubricActions({}, { canEdit: false, onRename: rename }).map((x) => x.id)).not.toContain("rename");
    expect(getGradeActions({}, { canManage: true, onView: rename, onRename: rename }).map((x) => x.id)).toContain("rename");
    expect(getGradeActions({}, { canManage: false, onView: rename, onRename: rename }).map((x) => x.id)).not.toContain("rename");
  });

  it("keeps sidebar tabs and collapse controls above other actions", () => {
    const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
    const entries = read("src/components/notebook/NotebookEntryList.tsx");
    const entryHeader = entries.slice(entries.indexOf("<SidebarTabs"), entries.indexOf('aria-label="Toggle filters"'));
    expect(entryHeader).toContain('aria-label="Collapse entry list"');
    expect(entryHeader.indexOf('aria-label="Collapse entry list"')).toBeLessThan(entryHeader.indexOf('placeholder="Search… (/)"'));
    const judge = read("src/components/notebook/CloudNotebookJudge.tsx");
    expect(judge).not.toContain("headerActions={");
    expect(judge.indexOf('aria-label="New rubric"')).toBeGreaterThan(judge.indexOf("<SidebarTabs"));
    expect(judge).toContain('<h1 className="sr-only">Judge</h1>');
    const compile = read("src/components/notebook/CloudNotebookCompiler.tsx");
    expect(compile).toContain('<h1 className="sr-only">Compile</h1>');
    expect(compile.indexOf("<header className=")).toBeGreaterThan(compile.indexOf("</NotebookSideRail>"));
  });
});
