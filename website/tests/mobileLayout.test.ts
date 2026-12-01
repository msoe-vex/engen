import { describe, expect, it } from "vitest";
import {
  FORMAT_TOOLBAR_INNER,
  FORMAT_TOOLBAR_SCROLL_SHELL,
  MOBILE_ENTRY_LIST_DRAWER,
  MOBILE_ENTRY_LIST_PANEL,
  NOTEBOOK_CONTENT_SHELL,
  entryCommentsAsideClass,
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
});
