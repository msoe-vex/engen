/** Remap image asset ids inside TipTap JSON after backup import. */
export function remapTipTapAssetIds(doc: unknown, idMap: Record<string, string>): unknown {
  const walk = (node: Record<string, unknown>): Record<string, unknown> => {
    if (node.type === "image" && node.attrs && typeof node.attrs === "object" && !Array.isArray(node.attrs)) {
      const attrs = { ...(node.attrs as Record<string, unknown>) };
      const fp = String(attrs.filePath || "");
      const id = String(attrs.id || "");
      if (fp.startsWith("cloud:")) {
        const next = idMap[fp.slice(6)];
        if (next) {
          attrs.filePath = `cloud:${next}`;
          attrs.originalFilePath = `cloud:${next}`;
          attrs.id = next;
        }
      } else if (id && idMap[id]) {
        const next = idMap[id];
        attrs.id = next;
        if (typeof attrs.filePath === "string") attrs.filePath = attrs.filePath.replace(id, next);
        if (typeof attrs.originalFilePath === "string") attrs.originalFilePath = attrs.originalFilePath.replace(id, next);
      }
      return { ...node, attrs };
    }
    return { ...node, content: Array.isArray(node.content) ? node.content.map((child) => walk(child as Record<string, unknown>)) : node.content };
  };
  return doc && typeof doc === "object" && !Array.isArray(doc) ? walk(doc as Record<string, unknown>) : doc;
}
