import { randomUUID } from "node:crypto";

type Node = { type?: string; attrs?: Record<string, unknown>; content?: Node[]; marks?: Array<{ type?: string; attrs?: Record<string, unknown> }> };

function walk(node: Node, visit: (node: Node) => void) {
  visit(node);
  for (const child of node.content || []) walk(child, visit);
}

/** Asset referenced by an image node: `cloud:<id>` or a bare `attrs.id`. */
export function imageAssetId(attrs: Record<string, unknown> | undefined): string {
  const filePath = typeof attrs?.filePath === "string" ? attrs.filePath : "";
  return filePath.startsWith("cloud:") ? filePath.slice(6) : typeof attrs?.id === "string" ? attrs.id : "";
}

export function documentAssetIds(doc: unknown): Set<string> {
  const ids = new Set<string>();
  walk(doc as Node, (node) => {
    const id = node.type === "image" ? imageAssetId(node.attrs) : "";
    if (id) ids.add(id);
  });
  return ids;
}

/**
 * Images take their new asset id as their block id. Other blocks in a copied
 * document get new ids, so links can tell the copy from the original.
 */
export function collectBlockIds(doc: unknown, assetIdMap: Record<string, string>, copied: boolean, idMap: Map<string, string>) {
  walk(doc as Node, (node) => {
    const id = node.attrs?.id;
    if (typeof id !== "string" || !id || idMap.has(id)) return;
    const assetId = node.type === "image" ? imageAssetId(node.attrs) : "";
    if (assetId && Object.hasOwn(assetIdMap, assetId)) idMap.set(id, assetIdMap[assetId]);
    else if (copied) idMap.set(id, randomUUID());
  });
}

/** Remap image assets and internal links inside TipTap JSON. */
export function remapTipTap(doc: unknown, assetIdMap: Record<string, string>, idMap = new Map<string, string>()): unknown {
  const map = (id: unknown) => (typeof id === "string" && idMap.get(id)) || id;
  const visit = (node: Node): Node => {
    const next: Node = { ...node };
    if (node.attrs && typeof node.attrs === "object") {
      const attrs = { ...node.attrs };
      if (typeof attrs.id === "string") attrs.id = map(attrs.id);
      const assetId = node.type === "image" ? imageAssetId(node.attrs) : "";
      if (assetId && Object.hasOwn(assetIdMap, assetId)) {
        const mapped = assetIdMap[assetId];
        attrs.id = map(node.attrs.id) || mapped;
        attrs.filePath = `cloud:${mapped}`;
        attrs.originalFilePath = `cloud:${mapped}`;
      }
      next.attrs = attrs;
    }
    if (Array.isArray(node.marks)) {
      next.marks = node.marks.map((mark) => {
        if (mark?.type !== "link" || !mark.attrs) return mark;
        const attrs = { ...mark.attrs };
        if (typeof attrs.href === "string" && attrs.href.startsWith("#")) attrs.href = `#${map(attrs.href.slice(1))}`;
        for (const key of ["resourceId", "entryId"]) if (typeof attrs[key] === "string") attrs[key] = map(attrs[key]);
        return { ...mark, attrs };
      });
    }
    if (Array.isArray(node.content)) next.content = node.content.map(visit);
    return next;
  };
  return visit(doc as Node);
}
