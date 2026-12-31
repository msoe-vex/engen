import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

// Raw streams are bounded and checked by the binary parser and upload handlers.
const binaryBodies = new Set([
  "PUT /org/:orgId/assets/:assetId/content",
  "PUT /org/:orgId/notebook/:notebookId/assets/:assetId/content",
  "PUT /org/:orgId/notebook/:notebookId/exports/:exportId/content",
  "PUT /internal/compile/export",
  "PUT /internal/backup/archive",
  "PUT /internal/backup/import/asset",
  "PUT /org/:orgId/notebook/:notebookId/backup/import/upload/:uploadId",
  "PUT /internal/backup/import/pdf",
  "PUT /user/me/avatar",
  "POST /org/:orgId/notebook/:notebookId/rubrics",
]);

it("declares Fastify schemas for structured bodies and query strings read by route handlers", () => {
  const files = ["index.ts", "notifications/emailPreferences.ts", ...readdirSync(resolve("src/routes")).filter((name) => name.endsWith(".ts")).map((name) => `routes/${name}`)];
  const missing: string[] = [];
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(resolve("src", file), "utf8"), ts.ScriptTarget.Latest, true);
    const variables = new Map<string, ts.Expression>();
    function collect(node: ts.Node) {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) variables.set(node.name.text, node.initializer);
      ts.forEachChild(node, collect);
    }
    collect(source);
    function object(value: ts.Expression | undefined): ts.ObjectLiteralExpression | undefined {
      if (!value) return undefined;
      if (ts.isIdentifier(value)) return object(variables.get(value.text));
      return ts.isObjectLiteralExpression(value) ? value : undefined;
    }
    function property(value: ts.ObjectLiteralExpression | undefined, name: string): ts.Expression | undefined {
      const found = value?.properties.find((part) => part.name?.getText(source) === name);
      if (found && ts.isPropertyAssignment(found)) return found.initializer;
      if (found && ts.isShorthandPropertyAssignment(found)) return variables.get(found.name.text);
      return undefined;
    }
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
          ts.isIdentifier(node.expression.expression) && node.expression.expression.text === "app" &&
          ["get", "post", "put", "patch", "delete"].includes(node.expression.name.text)) {
        const path = node.arguments[0];
        const handler = node.arguments.slice(1).map((argument) =>
          ts.isIdentifier(argument) ? variables.get(argument.text) : argument
        ).find((argument): argument is ts.ArrowFunction => Boolean(argument && ts.isArrowFunction(argument)));
        if (path && (ts.isStringLiteral(path) || ts.isNoSubstitutionTemplateLiteral(path) || ts.isTemplateExpression(path)) && handler) {
          const routePath = ts.isTemplateExpression(path) ? path.getText(source).slice(1, -1) : path.text;
          const route = `${node.expression.name.text.toUpperCase()} ${routePath}`;
          const options = object(node.arguments[1]);
          const schema = object(property(options, "schema"));
          if (binaryBodies.has(route) && property(object(property(options, "config")), "rawBody")?.getText(source) !== "true") missing.push(`${file}: ${route} raw-body declaration`);
          const reads = new Set<string>();
          function findReads(part: ts.Node) {
            if (ts.isPropertyAccessExpression(part) && ts.isIdentifier(part.expression) && part.expression.text === "request" && ["body", "query"].includes(part.name.text)) reads.add(part.name.text);
            ts.forEachChild(part, findReads);
          }
          findReads(handler);
          if (reads.has("body") && !property(schema, "body") && !binaryBodies.has(route)) missing.push(`${file}: ${route} body`);
          if (reads.has("query") && !property(schema, "querystring") && !property(schema, "query")) missing.push(`${file}: ${route} query`);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  expect(missing).toEqual([]);
});
