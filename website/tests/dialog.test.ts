import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import TextPromptDialog from "@/components/dialogs/TextPromptDialog";
import ConfirmationDialog from "@/components/dialogs/ConfirmationDialog";
import { NotebookSideRail } from "@/components/shell/NotebookSideRail";

it("labels the dialog with its title and makes it focusable", () => {
  const html = renderToStaticMarkup(createElement(ConfirmationDialog, {
    isOpen: true, onConfirm: () => {}, onCancel: () => {}, title: "Share", message: "Body",
  }));
  const id = html.match(/aria-labelledby="([^"]+)"/)?.[1];
  expect(id).toBeTruthy();
  expect(html).toContain(`<h3 id="${id}"`);
  expect(html).toContain('tabindex="-1"');
});

it("keeps the collapse control off mobile, where the expand strip is hidden", () => {
  const railProps = { storageKey: "rail", children: "" };
  const html = renderToStaticMarkup(createElement(NotebookSideRail, railProps, ""));
  expect(html).toMatch(/<button[^>]*max-md:hidden[^>]*aria-label="Collapse sidebar"/);
});

it("accepts an empty prompt only when allowed", () => {
  const render = (allowEmpty: boolean) => renderToStaticMarkup(createElement(TextPromptDialog, {
    isOpen: true, title: "Entry tags", allowEmpty, onConfirm: () => {}, onCancel: () => {},
  }));
  expect(render(false)).toContain('disabled=""');
  expect(render(true)).not.toContain('disabled=""');
  expect(render(true)).toContain('aria-label="Entry tags"');
});
