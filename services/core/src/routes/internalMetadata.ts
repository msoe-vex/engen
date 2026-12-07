import type { FastifyInstance } from "fastify";
import { getDocumentStore } from "../db/documentStore.js";
import type { DocumentBatchOp, DocumentQueryOpts } from "@engineering-notebook/shared";
import { assertInternalSecret, requireInternalPreValidation } from "../http/internalAuth.js";

const documentPath = { type: "string", minLength: 3, maxLength: 2048, pattern: "^(?!.*(?:^|/)\\.{1,2}(?:/|$))[^/]+/[^/]+(?:/[^/]+/[^/]+)*$" };
const collectionPath = { type: "string", minLength: 1, maxLength: 2048, pattern: "^(?!.*(?:^|/)\\.{1,2}(?:/|$))[^/]+(?:/[^/]+/[^/]+)*$" };
const documentParams = { type: "object", required: ["*"], properties: { "*": documentPath } };
const collectionParams = { type: "object", required: ["collection"], properties: { collection: collectionPath } };
const objectData = { type: "object", additionalProperties: true };
const writeBody = { type: "object", properties: { data: objectData, merge: { type: "boolean" } }, additionalProperties: false };
const queryBody = { type: "object", properties: {
  where: { type: "array", maxItems: 100, items: { type: "object", required: ["field", "op", "value"], properties: {
    field: { type: "string", minLength: 1, maxLength: 512 }, op: { enum: ["==", "!=", "<", "<=", ">", ">=", "in", "array-contains"] }, value: {},
  }, additionalProperties: false } },
  orderBy: { type: "object", required: ["field"], properties: { field: { type: "string", minLength: 1, maxLength: 512 }, direction: { enum: ["asc", "desc"] } }, additionalProperties: false },
  limit: { type: "integer", minimum: 1 }, startAfter: {}, select: { type: "array", maxItems: 500, items: { type: "string", minLength: 1, maxLength: 512 } },
}, additionalProperties: false };
const batchBody = { type: "object", required: ["ops"], properties: { ops: { type: "array", maxItems: 10000, items: {
  type: "object", required: ["op", "path"], properties: { op: { enum: ["set", "update", "delete"] }, path: documentPath, data: objectData, merge: { type: "boolean" } },
  allOf: [{ if: { properties: { op: { enum: ["set", "update"] } } }, then: { required: ["data"] } }], additionalProperties: false,
} } }, additionalProperties: false };

async function optionalInternalBody(request: import("fastify").FastifyRequest, reply: import("fastify").FastifyReply) {
  if (await requireInternalPreValidation(request, reply)) return reply;
  request.body ??= {};
}

export async function registerInternalMetadataRoutes(app: FastifyInstance) {
  const store = getDocumentStore();

  // GET document
  app.get("/internal/metadata/doc/*", { preValidation: requireInternalPreValidation, schema: { params: documentParams } }, async (request, reply) => {
    const denied = assertInternalSecret(request, reply);
    if (denied) return denied;

    const path = (request.params as { "*": string })["*"];
    if (!path) return reply.code(400).send({ error: "missing path" });

    const doc = await store.get(path);
    if (!doc) return reply.code(404).send({ error: "not found" });
    return doc;
  });

  // SET document
  app.put("/internal/metadata/doc/*", { preValidation: optionalInternalBody, schema: { params: documentParams, body: writeBody } }, async (request, reply) => {
    const denied = assertInternalSecret(request, reply);
    if (denied) return denied;

    const path = (request.params as { "*": string })["*"];
    if (!path) return reply.code(400).send({ error: "missing path" });

    const body = request.body as { data: Record<string, unknown>; merge?: boolean };
    await store.set(path, body?.data ?? {}, { merge: body?.merge ?? false });
    return { ok: true };
  });

  // UPDATE document
  app.patch("/internal/metadata/doc/*", { preValidation: optionalInternalBody, schema: { params: documentParams, body: writeBody } }, async (request, reply) => {
    const denied = assertInternalSecret(request, reply);
    if (denied) return denied;

    const path = (request.params as { "*": string })["*"];
    if (!path) return reply.code(400).send({ error: "missing path" });

    const body = request.body as { data: Record<string, unknown> };
    await store.update(path, body?.data ?? {});
    return { ok: true };
  });

  // DELETE document
  app.delete("/internal/metadata/doc/*", { preValidation: requireInternalPreValidation, schema: { params: documentParams } }, async (request, reply) => {
    const denied = assertInternalSecret(request, reply);
    if (denied) return denied;

    const path = (request.params as { "*": string })["*"];
    if (!path) return reply.code(400).send({ error: "missing path" });

    await store.delete(path);
    return { ok: true };
  });

  // QUERY collection
  app.post("/internal/metadata/query/:collection", { preValidation: optionalInternalBody, schema: { params: collectionParams, body: queryBody } }, async (request, reply) => {
    const denied = assertInternalSecret(request, reply);
    if (denied) return denied;

    const { collection } = request.params as { collection: string };
    const opts = request.body as DocumentQueryOpts | undefined;

    const docs = await store.query(collection, opts);
    return { docs };
  });

  // COUNT collection
  app.get("/internal/metadata/count/:collection", { preValidation: requireInternalPreValidation, schema: { params: collectionParams } }, async (request, reply) => {
    const denied = assertInternalSecret(request, reply);
    if (denied) return denied;

    const { collection } = request.params as { collection: string };
    const count = store.count ? await store.count(collection) : (await store.query(collection)).length;
    return { count };
  });

  // BATCH operations
  app.post("/internal/metadata/batch", { preValidation: requireInternalPreValidation, schema: { body: batchBody } }, async (request, reply) => {
    const denied = assertInternalSecret(request, reply);
    if (denied) return denied;

    const body = request.body as { ops: DocumentBatchOp[] };
    await store.batch(body.ops || []);
    return { ok: true };
  });
}
