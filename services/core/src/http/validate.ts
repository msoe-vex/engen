import type { FastifyInstance } from "fastify";

const stringOrNull = (maxLength: number) => ({ anyOf: [{ type: "string", maxLength }, { type: "null" }] });
const stringArray = (maxItems: number, maxLength: number) => ({ type: "array", maxItems, items: { type: "string", maxLength } });

const entryProperties = {
  title: { type: "string", maxLength: 500 },
  authors: stringArray(64, 200),
  phase: stringOrNull(120), date: { type: "string", maxLength: 32 },
  folderId: stringOrNull(128), order: { type: "number" }, explorerOrder: { type: "number" },
  isTemplate: { type: "boolean" }, tipTapJson: {},
  tags: { type: "array", maxItems: 20, items: { anyOf: [{ type: "string", maxLength: 40 }, { type: "object", properties: { key: { type: "string", maxLength: 40 }, name: { type: "string", maxLength: 40 } }, additionalProperties: false }] } },
};

export const entryCreateSchema = { type: "object", properties: { ...entryProperties, id: { type: "string", minLength: 1, maxLength: 128, pattern: "^(?!\\.{1,2}$)[^/]+$" } }, additionalProperties: false };
export const entryPatchSchema = { type: "object", properties: {
  ...entryProperties, hidden: { type: "boolean" }, deletedAt: { anyOf: [{ type: "string" }, { type: "null" }] },
  assetIds: { type: "array", maxItems: 500, items: { type: "string", minLength: 1, maxLength: 128 } },
  resources: { type: "object", additionalProperties: true }, references: stringArray(500, 500),
  openCommentCount: { type: "integer", minimum: 0 }, commentCount: { type: "integer", minimum: 0 },
}, additionalProperties: false };
export const inviteCreateSchema = { type: "object", properties: {
  email: { anyOf: [{ type: "string", format: "email" }, { const: "" }] },
  role: { enum: ["owner", "admin", "member"] }, expiresInDays: { type: "integer", minimum: 1, maximum: 90 },
}, additionalProperties: false };
export const secondaryEmailSchema = { type: "object", required: ["email"], properties: { email: { type: "string", format: "email" } }, additionalProperties: false };
export const secondaryEmailVerifySchema = { type: "object", required: ["token"], properties: { token: { type: "string", minLength: 8, maxLength: 200 } }, additionalProperties: false };

export const assetCreateSchema = { type: "object", properties: {
  contentType: { type: "string", minLength: 1, maxLength: 255 },
  byteSize: { type: "integer", minimum: 0 },
  usedByEntryId: { type: "string", minLength: 1, maxLength: 128 },
}, additionalProperties: false };
export const memberCreateSchema = { type: "object", required: ["uid"], properties: {
  uid: { type: "string", minLength: 1, maxLength: 128 }, email: { type: "string", maxLength: 320 },
  role: { enum: ["owner", "admin", "member"] },
}, additionalProperties: false };
export const memberPatchSchema = { type: "object", properties: {
  role: { enum: ["owner", "admin", "member"] }, status: { enum: ["active", "alumni"] },
  imageAssetId: stringOrNull(128), displayName: { type: "string", maxLength: 200 },
  title: stringOrNull(200), public: { type: ["boolean", "null"] },
}, additionalProperties: false };
export const entryReorderSchema = { type: "object", required: ["mode", "orderedIds"], properties: {
  mode: { enum: ["explorer", "day"] },
  orderedIds: { type: "array", minItems: 1, maxItems: 10000, items: { type: "string", minLength: 1, maxLength: 128 } },
  folderId: stringOrNull(128), date: { type: "string", maxLength: 32 },
}, additionalProperties: false };

const notebookAccess = { type: "object", required: ["mode"], properties: {
  mode: { enum: ["org", "restricted"] }, teamIds: stringArray(200, 128), userIds: stringArray(200, 128),
}, additionalProperties: false };
const phase = { type: "object", properties: {
  name: { type: "string", maxLength: 500 }, description: { type: "string", maxLength: 5000 },
  iconName: { type: "string", maxLength: 128 }, color: { type: "string", maxLength: 64 },
  order: { type: "number" }, deletedAt: stringOrNull(64),
}, additionalProperties: true };
const folder = { type: "object", properties: {
  name: { type: "string", maxLength: 500 }, parentId: stringOrNull(128), order: { type: "number" },
}, additionalProperties: true };
export const notebookCreateSchema = { type: "object", properties: {
  name: { type: "string", maxLength: 500 }, title: { type: "string", maxLength: 500 },
  subtitle: { type: "string", maxLength: 1000 }, logoAssetId: { type: "string", maxLength: 128 },
  access: notebookAccess,
}, additionalProperties: false };
export const notebookPatchSchema = { type: "object", properties: {
  ...notebookCreateSchema.properties,
  folders: { type: "object", additionalProperties: folder }, phases: { type: "object", additionalProperties: phase },
  contributorUids: stringArray(500, 128), latestExportId: stringOrNull(128), publicExportId: stringOrNull(128),
  publicKey: stringOrNull(128), archivedAt: stringOrNull(64), publicAccess: { enum: ["off", "unlisted", "public"] },
  revokePublic: { type: "boolean" },
}, additionalProperties: false };
export const folderSchema = { type: "object", properties: folder.properties, additionalProperties: false };
export const commentCreateSchema = { type: "object", required: ["body"], properties: {
  body: { type: "string", minLength: 1, maxLength: 20000 }, anchorQuote: { type: "string", maxLength: 5000 },
  id: { type: "string", minLength: 1, maxLength: 128, pattern: "^(?!\\.{1,2}$)[^/]+$" },
  mentionedUids: stringArray(200, 128),
}, additionalProperties: false };
export const commentPatchSchema = { type: "object", properties: {
  body: { type: "string", minLength: 1, maxLength: 20000 }, resolved: { type: "boolean" },
}, additionalProperties: false };
export const shareLinkSchema = { type: "object", properties: {
  name: { type: "string", maxLength: 500 }, exportId: { type: "string", maxLength: 128 },
  visibility: { enum: ["unlisted", "public"] },
}, additionalProperties: false };
export const profilePatchSchema = { type: "object", properties: {
  displayName: { type: "string", maxLength: 500 }, imageAssetId: stringOrNull(128),
  preferences: { type: "object" },
}, additionalProperties: false };
const shortText = { type: "string", maxLength: 500 };
export const nameSchema = { type: "object", properties: { name: shortText }, additionalProperties: false };
export const orgPatchSchema = { type: "object", properties: {
  name: shortText, slug: { type: "string", maxLength: 128 }, publicPage: { type: "object", properties: {
    visibility: { enum: ["public", "hidden"] }, about: { type: "string", maxLength: 20000 },
    mission: { type: "string", maxLength: 20000 }, logoAssetId: { type: "string", maxLength: 128 },
    announcement: { type: "object", properties: { text: shortText, href: shortText }, additionalProperties: false },
    cta: { type: "object", properties: { title: shortText, body: shortText, joinUrl: shortText, donateUrl: shortText }, additionalProperties: false },
    sections: { type: "object", properties: Object.fromEntries(["about", "donors", "projects", "events", "members", "social", "publications"].map((key) => [key, { type: "boolean" }])), additionalProperties: false },
  }, additionalProperties: false },
}, additionalProperties: false };
export const profileBootstrapSchema = { type: "object", properties: { displayName: shortText }, additionalProperties: false };
export const emailPreferencesSchema = { type: "object", minProperties: 1, properties: {
  orgInvites: { type: "boolean" }, commentMentions: { type: "boolean" },
}, additionalProperties: true };
const rubricLevel = { type: "object", properties: {
  id: shortText, label: shortText, description: { type: "string", maxLength: 4000 }, points: { type: "number" },
}, additionalProperties: false };
const rubricCategory = { type: "object", properties: {
  id: shortText, name: shortText, section: shortText, description: { type: "string", maxLength: 4000 },
  maxPoints: { type: "number" }, levels: { type: "array", maxItems: 100, items: rubricLevel },
}, additionalProperties: false };
export const rubricEditSchema = { type: "object", properties: {
  name: shortText, matrix: { type: "object", properties: {
    title: shortText, sourceName: shortText, totalMaxPoints: { type: "number" },
    categories: { type: "array", maxItems: 500, items: rubricCategory },
  }, additionalProperties: false },
}, additionalProperties: false };
const inferenceProperties = {
  inference: { enum: ["vertex", "byok"] },
  byok: { type: "object", properties: {
    provider: { enum: ["openai", "anthropic", "gemini"] },
    apiKey: { type: "string", maxLength: 4096 }, model: { type: "string", maxLength: 200 },
  }, additionalProperties: false },
};
export const inferenceSchema = { type: "object", properties: inferenceProperties, additionalProperties: false };
export const judgeSchema = { type: "object", required: ["rubricId"], properties: { ...inferenceProperties, rubricId: { type: "string", minLength: 1, maxLength: 128 } }, additionalProperties: false };
export const catalogItemSchema = { type: "object", properties: {
  id: shortText, name: shortText, title: shortText, label: shortText, url: shortText, tier: shortText,
  season: shortText, summary: { type: "string", maxLength: 20000 }, highlights: stringArray(200, 1000),
  externalUrl: shortText, kind: shortText, location: shortText, date: shortText, day: shortText, time: shortText,
  imageAssetId: stringOrNull(128), order: { type: "number" }, public: { type: "boolean" }, updatedAt: shortText,
}, additionalProperties: false };
export const paginationQuerySchema = { type: "object", properties: {
  limit: { type: "string", pattern: "^[0-9]{1,3}$" }, cursor: { type: "string", maxLength: 1000 },
}, additionalProperties: false };
export const adminLogQuerySchema = { type: "object", properties: Object.fromEntries(
  ["service", "severity", "search", "since", "until", "limit", "pageToken"].map((key) => [key, { type: "string", maxLength: 1000 }])
), additionalProperties: false };
export const adminUserPatchSchema = { type: "object", properties: {
  platformRole: { enum: ["service_admin", null] }, displayName: shortText,
  grants: { type: "object", properties: { platformAi: { type: "boolean" } }, additionalProperties: false },
}, additionalProperties: false };
export const takedownSchema = { type: "object", required: ["reason"], properties: {
  orgId: shortText, notebookId: shortText, assetId: shortText, uid: shortText,
  reason: { type: "string", minLength: 1, maxLength: 500 },
}, additionalProperties: false };
export const exportLabelSchema = { type: "object", properties: { label: stringOrNull(500) }, additionalProperties: false };
const compileTagList = { type: "array", maxItems: 20, items: { type: "string", maxLength: 40 } };
export const compileStartSchema = { type: "object", properties: {
  filter: { type: "object", properties: { include: compileTagList, exclude: compileTagList }, additionalProperties: false },
  confirmEmpty: { type: "boolean" },
}, additionalProperties: false };
export const compileSettingsSchema = { type: "object", properties: {
  version: { type: "number" },
  sections: { type: "array", maxItems: 5, items: { enum: ["title", "members", "phases", "toc", "entries"] } },
  pageSize: { enum: ["a4", "letter"] },
  margin: { enum: ["narrow", "normal", "wide"] },
  fontSize: { enum: [11, 12] },
  accentColor: { type: "string", maxLength: 7 },
  tableStyle: { enum: ["lined", "plain"] },
}, additionalProperties: false };
export const jobCreateSchema = { type: "object", required: ["type"], properties: {
  type: { type: "string", minLength: 1, maxLength: 128 }, resourceKey: { type: "string", maxLength: 500 }, payload: { type: "object" },
}, additionalProperties: false };
const backupIds = (maxItems: number) => ({ type: "array", maxItems, items: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,128}$" } });
export const backupExportSchema = { type: "object", properties: {
  scope: { enum: ["full", "entries", "settings"] }, entryIds: backupIds(10_000), folderIds: backupIds(10_000),
  includePublications: { type: "boolean" }, includeSource: { type: "boolean" },
}, additionalProperties: false };
export const backupUploadSchema = { type: "object", required: ["byteSize"], properties: { byteSize: { type: "integer", minimum: 1, maximum: 1024 * 1024 * 1024 } }, additionalProperties: false };
export const backupPreviewSchema = { type: "object", required: ["uploadId"], properties: { uploadId: { type: "string", format: "uuid" } }, additionalProperties: false };
export const backupImportSchema = { type: "object", properties: {
  mode: { enum: ["all", "entries"] }, conflict: { enum: ["copy", "replace", "skip"] }, publicationIds: backupIds(10),
}, additionalProperties: false };
export const trashedQuerySchema = { type: "object", properties: { trashed: { type: "string", maxLength: 16 } }, additionalProperties: false };
export const shareLinkQuerySchema = { type: "object", properties: { includeRevoked: { type: "string", maxLength: 16 } }, additionalProperties: false };
export const rubricUploadQuerySchema = { type: "object", properties: { name: { type: "string", maxLength: 500 } }, additionalProperties: false };
export const publicPdfQuerySchema = { type: "object", properties: { json: { type: "string", maxLength: 16 } }, additionalProperties: false };
export const notebookMemberSchema = { type: "object", properties: {
  id: { type: "string", minLength: 1, maxLength: 128, pattern: "^(?!\\.{1,2}$)[^/]+$" },
  name: shortText, role: shortText, order: { type: "number" }, imageAssetId: stringOrNull(128), orgMemberUid: stringOrNull(128),
}, additionalProperties: false };
export const aiRequestSchema = { type: "object", anyOf: [{ required: ["prompt"] }, { required: ["messages"] }], properties: {
  provider: { enum: ["vertex", "openai", "anthropic", "gemini"] }, prompt: { type: "string", maxLength: 2_000_000 },
  system: { type: "string", maxLength: 1_000_000 }, model: shortText, temperature: { type: "number" },
  apiKey: { type: "string", maxLength: 4096 }, baseUrl: { type: "string", maxLength: 2048 },
  messages: { type: "array", maxItems: 1000, items: { type: "object", properties: { role: shortText, content: { type: "string", maxLength: 2_000_000 } }, additionalProperties: false } },
}, additionalProperties: false };
export const entryContentSchema = { type: "object", properties: {
  type: { type: "string", maxLength: 128 }, content: { type: "array", items: { type: "object" } },
}, additionalProperties: true };

const internalId = { type: "string", minLength: 1, maxLength: 512, pattern: "^(?!\\.{1,2}$)[^/]+$" };
const workerProperties = {
  orgId: internalId, notebookId: internalId, entryId: internalId, jobId: internalId, rubricId: internalId, judgmentId: internalId,
  assetId: internalId, exportId: internalId, leaseId: internalId, key: { type: "string", minLength: 1, maxLength: 2048 },
  type: { enum: ["compile", "judge", "backup.export", "backup.import"] },
  status: { type: "string", maxLength: 4000 }, stage: { type: "string", maxLength: 500 },
  detail: { type: "string", maxLength: 20000 }, error: { type: "string", maxLength: 20000 },
  transfer: { enum: ["read-archive", "write-archive", "finish-archive", "write-pdf"] },
  progress: { type: "number" }, result: { type: "object" }, generation: { type: "string", maxLength: 128 },
};
export function workerSchema(required: string[], allowed: Array<keyof typeof workerProperties>) {
  return { type: "object", required, properties: Object.fromEntries(allowed.map((key) => [key, workerProperties[key]])), additionalProperties: false };
}
const nullableText = stringOrNull(500);
export const judgeResultSchema = { type: "object", properties: {
  rubricId: internalId, rubricName: { type: "string", maxLength: 500 }, jobId: internalId,
  matrix: rubricEditSchema.properties.matrix,
  categories: { type: "array", maxItems: 500, items: { type: "object", properties: {
    categoryId: nullableText, categoryName: nullableText, awardedPoints: { type: "number" }, maxPoints: { type: "number" },
    levelId: nullableText, levelLabel: nullableText, rationale: { type: "string", maxLength: 20000 }, entryIds: stringArray(1000, 512),
  }, additionalProperties: false } },
  totalPoints: { type: "number" }, totalMaxPoints: { type: "number" }, summary: { type: "string", maxLength: 200000 },
  status: { enum: ["running", "completed", "failed"] }, error: { type: "string", maxLength: 20000 },
  updatedAt: { type: "string", maxLength: 64 }, deletedAt: stringOrNull(64),
}, additionalProperties: false };
/** Apply shared body rules and parameter bounds; route schemas may be stricter. */
export function registerRequestValidation(app: FastifyInstance) {
  app.addHook("onRoute", (route) => {
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    const hasDeclaredBody = Boolean(route.schema?.body);
    if (methods.some((method) => ["POST", "PUT", "PATCH", "DELETE"].includes(method)) && !route.schema?.body && !(route.config as { rawBody?: boolean } | undefined)?.rawBody) {
      // Some clients send an empty JSON object for actions without options.
      route.schema = { ...route.schema, body: { type: "object", maxProperties: 0, additionalProperties: true } };
      const normalizeEmptyBody = async (request: { body?: unknown }) => { if (request.body === undefined) request.body = {}; };
      route.preValidation = [...(Array.isArray(route.preValidation) ? route.preValidation : route.preValidation ? [route.preValidation] : []), normalizeEmptyBody];
    }
    const body = route.schema?.body;
    if (hasDeclaredBody && methods.includes("PATCH") && body && typeof body === "object" && !Array.isArray(body) && (body as { type?: unknown }).type === "object") {
      route.schema = { ...route.schema, body: { ...body, minProperties: Math.max(1, Number((body as { minProperties?: number }).minProperties ?? 0)) } };
    }
    const names = [...route.url.matchAll(/:([A-Za-z][A-Za-z0-9_]*)/g)].map((match) => match[1]);
    if (route.url.includes("*")) names.push("*");
    if (!names.length || route.schema?.params) return;
    const properties = Object.fromEntries(names.map((name) => [name, name === "*" || (name === "collection" && route.url.startsWith("/internal/metadata/"))
      ? { type: "string", minLength: 1, maxLength: 2048 }
      : { type: "string", minLength: 1, maxLength: 512, pattern: "^(?!\\.{1,2}$)[^/]+$" }]));
    route.schema = { ...route.schema, params: { type: "object", required: names, properties } };
  });
}
