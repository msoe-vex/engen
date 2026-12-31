import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { yXmlFragmentToProseMirrorRootNode } from "@tiptap/y-tiptap";
import { collabFragment, seedCollabDoc } from "../src/lib/editor/seedCollabDoc";

const schema = getSchema([StarterKit]);
const read = (doc: Y.Doc) => yXmlFragmentToProseMirrorRootNode(collabFragment(doc), schema);
const para = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

describe("seeding a shared document", () => {
  it("merges simultaneous seeds into one copy and never overwrites", () => {
    const [a, b] = [new Y.Doc(), new Y.Doc()];
    const content = { type: "doc", content: [para("Hello")] };
    seedCollabDoc(a, schema, content);
    seedCollabDoc(b, schema, content);
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    seedCollabDoc(a, schema, { type: "doc", content: [para("Other")] });
    expect(read(a).textContent).toBe("Hello");
  });

  it("leaves blank entries empty", () => {
    const doc = new Y.Doc();
    for (const content of [null, { type: "doc", content: [] }, { type: "doc", content: [{ type: "paragraph" }] }]) seedCollabDoc(doc, schema, content);
    expect(collabFragment(doc).length).toBe(0);
  });

  it("keeps the text of unknown nodes and drops unknown marks", () => {
    const doc = new Y.Doc();
    seedCollabDoc(doc, schema, { type: "doc", content: [
      { type: "mystery", content: [para("kept")] },
      { type: "paragraph", content: [{ type: "text", text: "" }, { type: "text", text: "!", marks: [{ type: "nope" }, { type: "bold" }] }] },
    ] });
    const root = read(doc);
    root.check();
    expect(root.textContent).toBe("kept!");
  });
});
