import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Breadcrumbs } from "../src/components/ui/Breadcrumbs";
import { mobileNotebookSections } from "../src/components/shell/NotebookSectionNav";
import { ObjectListRow } from "../src/components/shell/ObjectListRow";

describe("narrow-screen object names", () => {
  it("gives the entry title its own row on mobile while retaining the desktop layout", () => {
    const source = readFileSync(resolve(process.cwd(), "src/app/(app)/org/[orgId]/notebook/[notebookId]/entry/[entryId]/page.tsx"), "utf8");
    const header = source.slice(source.indexOf('<header className="relative z-30'), source.indexOf("</header>"));
    expect(header).toContain("w-full items-center gap-2 md:w-auto md:flex-1");
    expect(header).toContain('className="flex min-w-0 flex-wrap items-center gap-2"');
    expect(header.indexOf('placeholder="Untitled entry"')).toBeLessThan(header.indexOf("<ViewToggle"));
  });
  it.each([
    ["src/app/(app)/org/[orgId]/notebook/[notebookId]/page.tsx", "{notebookSummary?.title || notebookName}"],
    ["src/app/(app)/org/[orgId]/people/page.tsx", "{m.displayName || m.email || \"Member\"}"],
    ["src/app/(app)/org/[orgId]/notebook/[notebookId]/members/page.tsx", "{row.name}"],
    ["src/app/(app)/org/[orgId]/notebook/[notebookId]/members/page.tsx", "{row.title || \"Member\"}"],
    ["src/app/(app)/org/[orgId]/teams/page.tsx", "{team.name}"],
    ["src/app/(app)/org/[orgId]/notebook/[notebookId]/page.tsx", "{e.title || \"Untitled\"}"],
    ["src/app/(app)/org/[orgId]/notebook/[notebookId]/trash/page.tsx", "{e.title || \"Untitled\"}"],
    ["src/app/(app)/org/[orgId]/notebook/[notebookId]/trash/page.tsx", "{r.name || \"Untitled rubric\"}"],
    ["src/components/notebook/CloudNotebookJudge.tsx", "\n                          {r.name || r.id}"],
    ["src/components/notebook/CloudNotebookCompiler.tsx", "{formatExportLabel(exp)}"],
    ["src/components/notebook/AccessAllowlistPicker.tsx", "{p.displayName || p.email || p.uid}"],
    ["src/components/judge/RubricsGridView.tsx", "{r.name || \"Rubric\"}"],
  ])("wraps %s: %s", (file, content) => {
    const source = readFileSync(resolve(process.cwd(), file), "utf8");
    const beforeContent = source.slice(0, source.indexOf(content));
    expect(beforeContent.slice(beforeContent.lastIndexOf("className="))).toContain("break-words");
  });

  it("keeps primary notebook tabs visible and places the remaining sections in More", () => {
    const items = ["entries", "schedule", "compile", "judge", "members", "trash", "setup"].map((id) => ({ id, label: id, href: `/${id}` }));
    const { primary, more } = mobileNotebookSections(items);
    expect(primary.map((item) => item.id)).toEqual(["entries", "schedule", "compile", "judge"]);
    expect(more.map((item) => item.href)).toEqual(["/members", "/trash", "/setup"]);
    expect(mobileNotebookSections(items.slice(0, 3)).more).toEqual([]);
    const source = readFileSync(resolve(process.cwd(), "src/components/shell/NotebookSectionNav.tsx"), "utf8");
    const mobile = source.slice(source.indexOf("export function NotebookSectionBottomTabs"));
    expect(mobile).toContain("More notebook sections");
    expect(mobile).not.toContain("overflow-x-auto");
    expect(mobile).toContain('triggerCurrent={activeMore ? "page" : undefined}');
  });

  it("lets long unbroken home and notebook names wrap without shrinking their icons", () => {
    const home = readFileSync(resolve(process.cwd(), "src/app/(app)/page.tsx"), "utf8");
    const organization = readFileSync(resolve(process.cwd(), "src/app/(app)/org/[orgId]/page.tsx"), "utf8");
    expect(home).toContain("grid min-w-0 grid-cols-1");
    expect(home).toContain("<ObjectListRow");
    expect(organization).toContain("<ObjectListRow");
    const html = renderToStaticMarkup(createElement(ObjectListRow, {
      kind: "notebook", orgId: "org", notebookId: "notebook", href: "/notebook",
      title: "AReallyLongUnbrokenNotebookName", subtitle: "AReallyLongUnbrokenOrganizationName", items: [],
    }));
    expect(html).toContain("[overflow-wrap:anywhere]");
    expect(html).toContain("whitespace-normal");
    expect(html).toContain("h-10 w-10 shrink-0");
    expect(html).toContain("AReallyLongUnbrokenNotebookName");
    expect(html).toContain("AReallyLongUnbrokenOrganizationName");
  });

  it("distinguishes home sections and groups organization actions with their heading", () => {
    const home = readFileSync(resolve(process.cwd(), "src/app/(app)/page.tsx"), "utf8");
    const notebookHeading = home.indexOf("<BookOpen size={20} aria-hidden /> Recent notebooks");
    const orgHeading = home.indexOf("<Building2 size={20} aria-hidden /> Organizations");
    expect(notebookHeading).toBeGreaterThan(-1);
    expect(orgHeading).toBeGreaterThan(notebookHeading);
    expect(home.indexOf("Accept invite", orgHeading)).toBeGreaterThan(orgHeading);
    expect(home.indexOf("Create organization", orgHeading)).toBeGreaterThan(orgHeading);
  });

  it("keeps the mobile calendar date control on one line while allowing controls to wrap", () => {
    const css = readFileSync(resolve(process.cwd(), "src/app/globals.css"), "utf8");
    const mobileTitle = css.match(/\.nb-cal-title\s*\{[^}]*min-width:\s*max-content;[^}]*\}/)?.[0];
    expect(mobileTitle).toContain("white-space: nowrap");
  });

  it("opens the full path from the compact current breadcrumb", () => {
    const html = renderToStaticMarkup(createElement(Breadcrumbs, {
      compactOnMobile: true,
      items: [{ label: "Home", href: "/" }, { label: "A very long organization name" }],
    }));
    expect(html).toContain('aria-label="A very long organization name: show breadcrumb path"');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain("A very long organization name");
    expect(html).not.toContain("overflow-x-auto");
  });

  it("prevents settings and organization tabs from scrolling vertically", () => {
    const tabs = readFileSync(resolve(process.cwd(), "src/components/ui/TabNav.tsx"), "utf8");
    expect(tabs).toContain("overflow-x-auto overflow-y-hidden");
  });
});
