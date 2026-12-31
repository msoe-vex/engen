import * as Y from "yjs";
import { prosemirrorToYXmlFragment } from "@tiptap/y-tiptap";
import { Fragment, type Mark, type Node as PMNode, type NodeType, type Schema } from "@tiptap/pm/model";
import type { TipTapNode } from "@/lib/notebook/metadata";

export const collabFragment = (doc: Y.Doc) => doc.getXmlFragment("default");

function textOf(node: TipTapNode): string {
  return (typeof node.text === "string" ? node.text : "") + (node.content || []).map(textOf).join("");
}

/** Build a node the schema accepts, keeping the text of anything it does not know. */
function fit(raw: TipTapNode, schema: Schema, inline: boolean): PMNode[] {
  const asText = (text: string, marks?: readonly Mark[]) => {
    if (!text) return [];
    return [inline ? schema.text(text, marks) : schema.nodes.paragraph.create(null, schema.text(text, marks))];
  };
  if (raw.type === "text") {
    let marks: readonly Mark[] = [];
    for (const mark of raw.marks || []) {
      if (Object.hasOwn(schema.marks, mark.type)) marks = schema.marks[mark.type].create(mark.attrs).addToSet(marks);
    }
    return asText(textOf(raw), marks);
  }
  const type: NodeType | undefined = Object.hasOwn(schema.nodes, raw.type) ? schema.nodes[raw.type] : undefined;
  if (!type || type.isInline !== inline) return asText(textOf(raw));
  const children = (raw.content || []).flatMap((child) => fit(child, schema, type.inlineContent));
  return [type.createAndFill(raw.attrs, Fragment.fromArray(children)) ?? type.create(raw.attrs, children)];
}

/**
 * Fill an empty shared document from stored content. Every client derives the
 * same Yjs client id from that content, so simultaneous seeds merge into one.
 */
export function seedCollabDoc(doc: Y.Doc, schema: Schema, content: TipTapNode | null): void {
  if (collabFragment(doc).length || !content?.content?.length) return;
  const root = schema.topNodeType.createAndFill(content.attrs, content.content.flatMap((child) => fit(child, schema, false)));
  if (!root || (root.childCount === 1 && root.firstChild?.type.name === "paragraph" && !root.firstChild.content.size)) return;
  root.check();
  const json = JSON.stringify(root.toJSON());
  let hash = 0x811c9dc5;
  for (let i = 0; i < json.length; i++) hash = Math.imul(hash ^ json.charCodeAt(i), 0x01000193) >>> 0;
  const seed = new Y.Doc();
  seed.clientID = hash;
  prosemirrorToYXmlFragment(root, collabFragment(seed));
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(seed));
}
