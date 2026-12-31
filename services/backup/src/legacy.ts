import { createHash } from "node:crypto";
import { NOTEBOOK_SCHEMA_VERSION, normalizeImportNotebook, parseCompileSettings, parseEntryTags } from "@engineering-notebook/shared";

type Rec = Record<string, unknown>;
const itemId = /^[a-zA-Z0-9_-]{1,128}$/;
const rec = (value: unknown): value is Rec => Boolean(value && typeof value === "object" && !Array.isArray(value));
const text = (value: unknown, fallback = "") => typeof value === "string" ? value : fallback;
const num = (value: unknown, fallback = 0) => typeof value === "number" && Number.isFinite(value) ? value : fallback;
const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const stem = (file: string) => (file.split("/").pop() || "").replace(/\.[^.]+$/, "");

/** Older editors allowed ids the worker does not; map those to a stable safe id. */
function legacyId(id: string): string {
  return itemId.test(id) ? id : createHash("sha256").update(id).digest("hex").slice(0, 32);
}

function records(value: unknown): Array<[string, Rec]> {
  const pairs: Array<[string, unknown]> = Array.isArray(value)
    ? value.map((item, index) => [rec(item) && text(item.id) ? text(item.id) : `item-${index}`, item])
    : rec(value) ? Object.entries(value) : [];
  return pairs.filter((pair): pair is [string, Rec] => rec(pair[1]));
}

export function guessContentType(file: string, bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return "image/png";
  if (bytes.subarray(0, 3).toString("latin1") === "GIF") return "image/gif";
  if (bytes.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  const ext = file.toLowerCase().split(".").pop() || "";
  const known: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml" };
  return Object.hasOwn(known, ext) ? known[ext] : "application/octet-stream";
}

function fileId(file: string): string {
  const parts = file.replace(/^data\//, "").split("/").slice(1);
  return parts.length === 2 && !["compressed", "original"].includes(parts[0]) ? parts[0] : stem(file);
}

/** Map every way a legacy archive names an asset to the file holding it. */
function legacyAssetFiles(names: string[]): Map<string, string> {
  const files = new Map<string, string>();
  const rank = (name: string) => name.includes("/original") ? 0 : 1;
  const candidates = names.filter((name) => /^(data\/)?assets\//.test(name) && !name.endsWith("/") && !name.endsWith("index.json"))
    .sort((a, b) => rank(a) - rank(b));
  for (const name of candidates) {
    files.set(name, name);
    files.set(fileId(name), name);
  }
  return files;
}

/**
 * Convert a pre-worker ZIP (v4 or v5) into the current shape so one validator
 * handles every archive. Only referenced assets are kept.
 */
export async function convertLegacy(raw: unknown, archive: {
  names: string[];
  empty: Set<string>;
  readJson: (name: string) => Promise<unknown>;
}): Promise<{ notebook: Rec; documents: Record<string, unknown>; assets: Map<string, { file: string } | { bytes: Buffer }>; contentTypes: Rec }> {
  if (!rec(raw) || !(rec(raw.entries) || Array.isArray(raw.entries))) throw new Error("Unsupported notebook archive");
  const version = Number(raw.schemaVersion ?? raw.version ?? 4);
  if (!Number.isFinite(version) || version > NOTEBOOK_SCHEMA_VERSION) throw new Error("Unsupported notebook schema version");

  const files = legacyAssetFiles(archive.names.filter((name) => !archive.empty.has(name)));
  const assets = new Map<string, { file: string } | { bytes: Buffer }>();
  const asset = (...refs: unknown[]): string | undefined => {
    for (const ref of refs) {
      if (typeof ref !== "string" || !ref) continue;
      const inline = /^data:image\/[a-z0-9.+-]+;base64,/i.exec(ref);
      if (inline) {
        const bytes = Buffer.from(ref.slice(inline[0].length), "base64");
        if (!bytes.length) continue;
        const id = createHash("sha256").update(bytes).digest("hex");
        assets.set(id, { bytes });
        return id;
      }
      const key = ref.replace(/^cloud:/, "");
      const file = files.get(key) || (key.includes("/") ? files.get(stem(key)) : undefined);
      if (!file) continue;
      const id = legacyId(fileId(file));
      assets.set(id, { file });
      return id;
    }
    return undefined;
  };

  const phasePairs = records(raw.phases);
  const phaseByIndex = new Map(phasePairs.map(([id, phase], index) => [num(phase.index, index + 1), id]));
  const team = rec(raw.team) ? raw.team : undefined;
  const sourceEntries = records(raw.entries);
  const sourceMembers = Object.fromEntries(records(raw.members ?? team?.members));
  const migrated = normalizeImportNotebook({
    ...raw, version,
    entries: Object.fromEntries(sourceEntries.map(([id, entry]) => [id, { ...entry, assets: strings(entry.assets) }])),
    ...(team ? { team: { ...team, members: sourceMembers } } : {}),
    members: sourceMembers,
  }, "", "");
  const now = new Date().toISOString();

  const entryFiles = new Map<string, string>();
  for (const name of archive.names) {
    if (/^(entries|data\/entr(y|ies))\/.+\.json$/.test(name)) entryFiles.set(stem(name), name);
  }
  const names = new Set(archive.names);
  const idMap = new Map(sourceEntries.map(([id]) => [id, legacyId(id)]));
  const mapId = (id: unknown) => typeof id === "string" ? idMap.get(id) ?? id : id;

  const entries: Rec = {};
  const documents: Record<string, unknown> = {};
  for (const [index, [id, source]] of sourceEntries.entries()) {
    if (source.deletedAt) continue;
    const meta = migrated.entries[id] as unknown as Rec;
    const named = text(source.filename);
    const file = names.has(named) && named.endsWith(".json") ? named : entryFiles.get(id);
    let doc: unknown = file ? await archive.readJson(file) : { type: "doc", content: [] };
    try {
      if (typeof doc === "string") doc = JSON.parse(doc);
      if (rec(doc) && doc.type !== "doc" && doc.content !== undefined) doc = typeof doc.content === "string" ? JSON.parse(doc.content) : doc.content;
    } catch { throw new Error(`Invalid entry document: ${id}`); }
    if (!rec(doc) || doc.type !== "doc") throw new Error(`Invalid entry document: ${id}`);

    const used = new Set<string>();
    const pending: Array<{ node: unknown; depth: number }> = [{ node: doc, depth: 0 }];
    let count = 0;
    while (pending.length) {
      const { node, depth } = pending.pop()!;
      if (!rec(node) || depth > 100 || ++count > 100_000) throw new Error(`Invalid entry document: ${id}`);
      if (node.type === "image") {
        const attrs = rec(node.attrs) ? node.attrs : {};
        const found = asset(attrs.filePath, attrs.src, attrs.originalFilePath, attrs.originalSrc, attrs.id);
        if (!found) throw new Error(`An image is missing from entry "${text(meta.title, id)}"`);
        used.add(found);
        delete attrs.originalSrc;
        if (!text(attrs.src).startsWith("data:")) attrs.src = "";
        node.attrs = { ...attrs, filePath: `cloud:${found}`, originalFilePath: `cloud:${found}` };
      }
      for (const mark of Array.isArray(node.marks) ? node.marks : []) {
        if (!rec(mark) || mark.type !== "link" || !rec(mark.attrs)) continue;
        const attrs = mark.attrs;
        if (text(attrs.href).startsWith("#")) attrs.href = `#${mapId(text(attrs.href).slice(1))}`;
        for (const key of ["resourceId", "entryId"]) if (attrs[key]) attrs[key] = mapId(attrs[key]);
      }
      for (const child of Array.isArray(node.content) ? node.content : []) pending.push({ node: child, depth: depth + 1 });
    }
    for (const ref of strings(source.assetIds)) {
      const found = asset(ref);
      if (found) used.add(found);
    }
    const createdAt = text(meta.createdAt) || now;
    const phase = typeof meta.phase === "number" ? phaseByIndex.get(meta.phase) : text(meta.phase);
    let tags;
    try { tags = meta.tags === undefined ? undefined : parseEntryTags(meta.tags); } catch { tags = undefined; }
    const safe = legacyId(id);
    documents[safe] = doc;
    entries[safe] = {
      title: text(meta.title, "Untitled entry"),
      authors: typeof meta.authors === "string" ? meta.authors.split(",").map((name) => name.trim()).filter(Boolean) : strings(meta.authors),
      phase: phase ? legacyId(phase) : null,
      createdAt, updatedAt: text(meta.updatedAt) || createdAt,
      date: typeof meta.date === "string" ? meta.date : createdAt.slice(0, 10),
      folderId: text(meta.folderId) ? legacyId(text(meta.folderId)) : null,
      order: num(meta.order, index),
      explorerOrder: num(meta.explorerOrder, num(meta.order, index)),
      assetIds: [...used],
      ...(meta.isTemplate === true ? { isTemplate: true } : {}),
      ...(meta.hidden === true ? { hidden: true } : {}),
      ...(rec(meta.resources) ? { resources: meta.resources } : {}),
      ...(Array.isArray(meta.references) ? { references: strings(meta.references).map(mapId) } : {}),
      ...(tags ? { tags } : {}),
    };
  }

  const { summary } = migrated;
  const logoAssetId = asset(summary.logoAssetId, team?.logo, team?.logoOriginal);
  const index = names.has("assets/index.json") ? await archive.readJson("assets/index.json") : {};
  return {
    documents, assets, contentTypes: rec(index) ? index : {},
    notebook: {
      schemaVersion: NOTEBOOK_SCHEMA_VERSION,
      name: text(summary.name).slice(0, 1000),
      ...(text(summary.title) ? { title: summary.title } : {}),
      ...(text(summary.subtitle) ? { subtitle: summary.subtitle } : {}),
      ...(logoAssetId ? { logoAssetId } : {}),
      ...(summary.compileSettings ? { compileSettings: parseCompileSettings(summary.compileSettings) } : {}),
      folders: Object.fromEntries(records(summary.folders).map(([id, folder], i) => [legacyId(id), {
        name: text(folder.name, "Folder"), parentId: text(folder.parentId) ? legacyId(text(folder.parentId)) : null, order: num(folder.order, i),
      }])),
      phases: Object.fromEntries(phasePairs.map(([id, phase], i) => [legacyId(id), {
        name: text(phase.name), description: text(phase.description), iconName: text(phase.iconName, "HelpCircle"),
        color: text(phase.color, "#747775"), order: num(phase.order, i), ...(text(phase.deletedAt) ? { deletedAt: phase.deletedAt } : {}),
      }])),
      members: Object.fromEntries(records(migrated.members).map(([id, member], i) => {
        const imageAssetId = asset(member.imageAssetId, member.image, member.imageOriginal);
        return [legacyId(id), { name: text(member.name, "Member"), role: text(member.role, "Member"), order: num(member.order, i), ...(imageAssetId ? { imageAssetId } : {}) }];
      })),
      entries,
    },
  };
}
