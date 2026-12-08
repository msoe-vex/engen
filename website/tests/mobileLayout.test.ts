import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  FORMAT_TOOLBAR_INNER,
  FORMAT_TOOLBAR_SCROLL_SHELL,
  MOBILE_ENTRY_LIST_DRAWER,
  MOBILE_ENTRY_LIST_PANEL,
  NOTEBOOK_CONTENT_SHELL,
  entryCommentsAsideClass,
  phaseMenuBounds,
} from "../src/lib/notebook/mobileLayout";

describe("notebook mobileLayout contracts", () => {
  it("content shell is a column that clips overflow and allows shrink", () => {
    expect(NOTEBOOK_CONTENT_SHELL).toContain("flex-col");
    expect(NOTEBOOK_CONTENT_SHELL).toContain("min-w-0");
    expect(NOTEBOOK_CONTENT_SHELL).toContain("overflow-hidden");
  });

  it("format toolbar scrolls horizontally with a max-content inner row", () => {
    expect(FORMAT_TOOLBAR_SCROLL_SHELL).toContain("overflow-x-auto");
    expect(FORMAT_TOOLBAR_SCROLL_SHELL).toContain("min-w-0");
    expect(FORMAT_TOOLBAR_INNER).toContain("min-w-max");
  });

  it("entry list drawer overlays on narrow without forcing page width", () => {
    expect(MOBILE_ENTRY_LIST_DRAWER).toContain("absolute");
    expect(MOBILE_ENTRY_LIST_DRAWER).toContain("inset-0");
    expect(MOBILE_ENTRY_LIST_PANEL).toContain("w-[min(100%,20rem)]");
    expect(MOBILE_ENTRY_LIST_PANEL).toContain("max-w-full");
  });

  it("animates the drawer in both directions while making the closed drawer inert", () => {
    const shell = readFileSync(resolve(process.cwd(), "src/components/shell/NotebookShell.tsx"), "utf8");
    expect(shell).toContain("inert={!mobileExplorerOpen}");
    expect(shell).not.toContain("aria-hidden={!mobileExplorerOpen}");
    expect(shell).toContain('button[aria-label="Open entry list"]');
    expect(shell).toContain('mobileExplorerOpen ? "translate-x-0" : "-translate-x-full"');
    expect(shell).toContain('mobileExplorerOpen ? "opacity-100" : "opacity-0"');
    expect(shell).toContain("motion-reduce:transition-none");
    expect(shell).toContain("motion-reduce:delay-0");
  });

  it("keeps the desktop editor panel mounted while the entry list collapses", () => {
    const shell = readFileSync(resolve(process.cwd(), "src/components/shell/NotebookShell.tsx"), "utf8");
    expect(shell).toContain("explorerPanelRef.current?.collapse()");
    expect(shell).toContain("explorerPanelRef.current?.expand()");
    expect(shell).toContain("onCollapse={() => setListCollapsed(true)}");
    expect(shell).toContain("onExpand={() => setListCollapsed(false)}");
    expect(shell).toContain("transition-[flex-grow]");
    expect(shell).not.toContain("showEntryList && listCollapsed ?");
  });

  it("shows editor connection and recovery in the entry header", () => {
    const page = readFileSync(resolve(process.cwd(), "src/app/(app)/org/[orgId]/notebook/[notebookId]/entry/[entryId]/page.tsx"), "utf8");
    expect(page).toContain("Editor connected");
    expect(page).toContain("Editor connecting…");
    expect(page).toContain("Editor offline");
    expect(page).toContain("onClick={onReconnect}");
    const chrome = readFileSync(resolve(process.cwd(), "src/components/shell/AppChrome.tsx"), "utf8");
    expect(chrome).not.toContain('"Connected"');
    expect(page).toContain("<EditorPresence orgId={orgId} peers={peers}");
    const presence = readFileSync(resolve(process.cwd(), "src/components/notebook/EditorPresence.tsx"), "utf8");
    expect(presence).toContain("other editors present");
    expect(presence).toContain("peers.map((peer)");
    expect(chrome).not.toContain("editorChrome.peers.map");
  });

  it("renders cursor labels above the editor using a viewport overlay with touch support", () => {
    const editor = readFileSync(resolve(process.cwd(), "src/components/editor/RichTextArea.tsx"), "utf8");
    expect(editor).toContain('event.pointerType === "touch"');
    expect(editor).toContain('role="tooltip"');
    expect(editor).toContain("fixed z-[1001]");
    expect(editor).toContain("document.body");
    expect(editor).toContain('window.addEventListener("scroll", hide, true)');
  });

  it("comments panel overlays on narrow and docks on desktop", () => {
    const narrow = entryCommentsAsideClass(true);
    const wide = entryCommentsAsideClass(false);
    expect(narrow).toContain("absolute");
    expect(narrow).toContain("w-[min(100%,20rem)]");
    expect(narrow).not.toMatch(/(?:^|\s)w-72(?:\s|$)/);
    expect(wide).toContain("relative");
    expect(wide).toMatch(/(?:^|\s)w-72(?:\s|$)/);
    expect(wide).not.toContain("absolute");
  });

  it("keeps the phase menu within narrow viewports near the right and bottom edges", () => {
    const bounds = phaseMenuBounds({ left: 280, bottom: 630, width: 140 }, 320, 640);
    expect(bounds.left).toBeGreaterThanOrEqual(8);
    expect(bounds.left + bounds.width).toBeLessThanOrEqual(312);
    expect(bounds.top + bounds.maxHeight).toBeLessThanOrEqual(632);
    expect(bounds.maxHeight).toBeGreaterThan(0);
    expect(phaseMenuBounds({ left: 0, bottom: 20, width: 400 }, 160, 640).width).toBe(144);
  });
});
