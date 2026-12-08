import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

function source(file: string) {
  return ts.createSourceFile(file, readFileSync(resolve(process.cwd(), file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function generalPanel(file: string) {
  const tree = source(file);
  let panel = "";
  function visit(node: ts.Node) {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && node.left.getText(tree) === 'tab === "general"') {
      panel = node.right.getText(tree);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return { tree, panel };
}

describe("settings sections", () => {
  it("keeps organization deletion in General with its owner guard and confirmation", () => {
    const { tree, panel } = generalPanel("src/app/(app)/org/[orgId]/settings/page.tsx");
    expect(panel).toContain('title="Delete organization"');
    expect(panel).toContain("canDeleteOrg");
    expect(panel).toContain("setDeleteConfirmOpen(true)");
    expect(tree.text).toContain('title="Delete organization?"');
    expect(tree.text).not.toContain('id: "danger"');
  });

  it("keeps notebook archive and deletion in General with the admin guard and confirmations", () => {
    const { tree, panel } = generalPanel("src/app/(app)/org/[orgId]/notebook/[notebookId]/setup/page.tsx");
    expect(panel).toContain("canManage");
    for (const action of ["setShowArchiveConfirm(true)", "setShowUnarchiveConfirm(true)", "setShowDeleteConfirm(true)"]) expect(panel).toContain(action);
    expect(tree.text).not.toContain('id: "danger"');
    expect(tree.text).toContain("<ConfirmationDialog");
  });

  it("uses shared section headings across preferences and account security", () => {
    for (const file of ["src/components/pages/SettingsPage.tsx", "src/app/(app)/account/preferences/page.tsx", "src/app/(app)/account/security/page.tsx"]) {
      expect(source(file).text).toContain("<FormSection");
    }
    const preferences = source("src/components/pages/SettingsPage.tsx").text;
    expect(preferences).toContain('title="Generative AI"');
    expect(preferences).not.toContain("border-2 border-amber-500/70");
  });
});
