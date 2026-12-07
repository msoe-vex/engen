import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

it("puts password and local-token inputs in submit forms", () => {
  const source = ts.createSourceFile("AppChrome.tsx", readFileSync(resolve(process.cwd(), "src/components/shell/AppChrome.tsx"), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = new Map<string, boolean>();
  function visit(node: ts.Node) {
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(source) === "TextField") {
      const placeholder = node.attributes.properties.find((property) => ts.isJsxAttribute(property) && property.name.getText(source) === "placeholder");
      const label = placeholder && ts.isJsxAttribute(placeholder) && placeholder.initializer && ts.isStringLiteral(placeholder.initializer) ? placeholder.initializer.text : "";
      if (label === "Password" || label === "Local uid") {
        let parent: ts.Node | undefined = node.parent;
        while (parent && !(ts.isJsxElement(parent) && parent.openingElement.tagName.getText(source) === "form")) parent = parent.parent;
        found.set(label, Boolean(parent && ts.isJsxElement(parent) && parent.openingElement.attributes.properties.some((property) => ts.isJsxAttribute(property) && property.name.getText(source) === "onSubmit")));
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  expect(Object.fromEntries(found)).toEqual({ Password: true, "Local uid": true });
});

it("handles Enter in profile, secondary email, and typed confirmation fields", () => {
  for (const [file, marker] of [
    ["src/app/(app)/account/page.tsx", "label=\"Display name\""],
    ["src/app/(app)/account/page.tsx", "label=\"Add email\""],
    ["src/components/dialogs/ConfirmationDialog.tsx", "value={typedText}"],
  ]) {
    const text = readFileSync(resolve(process.cwd(), file), "utf8");
    const field = text.slice(text.lastIndexOf("<TextField", text.indexOf(marker)), text.indexOf("/>", text.indexOf(marker)));
    expect(field).toContain("onKeyDown");
    expect(field).toContain('"Enter"');
    expect(field).toContain("isComposing");
  }
});

it("uses submit forms for member, catalog, date, and share-link editors", () => {
  for (const [file, form] of [
    ["src/app/(app)/org/[orgId]/people/page.tsx", "edit-org-member"],
    ["src/components/org/OrgCatalogManager.tsx", "org-catalog-editor"],
    ["src/components/pages/CalendarView.tsx", "moveEntryToDate(id, date)"],
    ["src/components/notebook/CloudNotebookCompiler.tsx", "void createLink()"],
  ]) {
    const source = readFileSync(resolve(process.cwd(), file), "utf8");
    expect(source).toContain("<form");
    expect(source).toContain(form);
    expect(source).toContain("type=\"submit\"");
  }
});

it("lets text fields submit organization and notebook settings", () => {
  for (const file of ["src/app/(app)/org/[orgId]/settings/page.tsx", "src/app/(app)/org/[orgId]/notebook/[notebookId]/setup/page.tsx"]) {
    const source = readFileSync(resolve(process.cwd(), file), "utf8");
    const fields = source.match(/<TextField\s+[\s\S]*?\/>/g) ?? [];
    expect(fields.length).toBeGreaterThan(0);
    for (const field of fields) expect(field).toContain("onKeyDown={handleSettingsEnter}");
    expect(source).toContain('event.key === "Enter"');
    expect(source).toContain("!event.nativeEvent.isComposing");
  }
});
