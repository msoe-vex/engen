import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { MenuList } from "../src/components/ui/MenuList";

it("highlights the first enabled menu item when disabled items precede it", () => {
  const html = renderToStaticMarkup(createElement(MenuList, {
    items: [
      { id: "disabled", label: "Unavailable", disabled: true },
      { id: "enabled", label: "Available" },
    ],
    activeIndex: 0,
    onItemSelect: () => {},
  }));
  const buttons = html.match(/<button[^>]*>.*?<\/button>/g) ?? [];
  expect(buttons[0]).not.toContain("bg-nb-surface-low");
  expect(buttons[1]).toContain("bg-nb-surface-low");
});
