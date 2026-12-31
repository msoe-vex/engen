import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import {
  gcsKeys,
  judgmentPath,
  judgmentsCollection,
  notebookPath,
  rubricPath,
  rubricsCollection,
  type Judgment,
  type NotebookRubric,
  type NotebookSummary,
  type OrgRole,
  type RubricMatrix,
} from "@engineering-notebook/shared";
import { getDocumentStore } from "../db/documentStore.js";
import { omitUndefined } from "../db/sanitize.js";
import {
  isServiceAdmin,
  isOrgAdminPlus,
  requireNotebookAccess,
  assertNotebookNotArchived,
} from "../rbac.js";
import { getUser } from "../http/authPlugin.js";
import { inferenceSchema, judgeResultSchema, judgeSchema, rubricEditSchema, rubricUploadQuerySchema, trashedQuerySchema, workerSchema } from "../http/validate.js";
import { assertInternalSecret, requireInternalPreValidation } from "../http/internalAuth.js";
import { limitCompileOrJudgeJob, rateLimitReply } from "../http/rateLimit.js";
import type { StoragePort } from "../storage/storagePort.js";
import { createJobDispatch } from "../jobs/createJobDispatch.js";
import { enqueueNotebookJob } from "../jobs/enqueueJob.js";
import { jobCredentialStore } from "../jobs/createJobCredentialStore.js";
import { completeJob, failJob, getJob, updateJobProgress } from "../jobs/jobStore.js";
import { assertJudgeRubricWrite, assertLegacyCallbackAllowed } from "../jobs/jobWriteFence.js";
import { completeLeasedJudgment, completeLeasedNormalize, failLeasedWorkerJob } from "../jobs/leasedOutcomes.js";
import { jobRequiresLease } from "../jobs/workerLease.js";
import { publishNotebookEvent } from "../realtime/notebookEvents.js";

const jobDispatch = createJobDispatch();

/** Older rubric matrices and model output can contain numeric level strings. */
async function validateJudgeWorker(request: import("fastify").FastifyRequest, reply: import("fastify").FastifyReply) {
  if (await requireInternalPreValidation(request, reply)) return reply;
  const body = request.body as { matrix?: unknown; result?: { matrix?: unknown } } | undefined;
  const matrix = body?.matrix ?? body?.result?.matrix;
  if (!matrix || typeof matrix !== "object" || !("categories" in matrix) || !Array.isArray(matrix.categories)) return;
  for (const category of matrix.categories) {
    if (!category || typeof category !== "object" || !Array.isArray(category.levels)) continue;
    for (const level of category.levels) {
      if (!level || typeof level !== "object" || typeof level.points !== "string" || !level.points.trim()) continue;
      const value = Number(level.points);
      if (Number.isFinite(value)) level.points = value;
    }
  }
}

function nowIso() {
  return new Date().toISOString();
}

async function assertNotebookAccess(
  user: ReturnType<typeof getUser>,
  orgId: string,
  notebookId: string
): Promise<{ notebook: NotebookSummary; role: OrgRole }> {
  const data = await getDocumentStore().get(notebookPath(orgId, notebookId));
  if (!data) {
    const err = new Error("not found");
    (err as Error & { statusCode: number }).statusCode = 404;
    throw err;
  }
  const notebook = data as unknown as NotebookSummary;
  const role = await requireNotebookAccess(user, orgId, notebook);
  return { notebook, role };
}

async function assertNotebookWritable(
  user: ReturnType<typeof getUser>,
  orgId: string,
  notebookId: string
): Promise<{ notebook: NotebookSummary; role: OrgRole }> {
  const result = await assertNotebookAccess(user, orgId, notebookId);
  assertNotebookNotArchived(result.notebook);
  return result;
}

function extForContentType(ct: string): string {
  const c = ct.toLowerCase();
  if (c.includes("pdf")) return ".pdf";
  if (c.includes("markdown") || c.includes("md")) return ".md";
  if (c.includes("html")) return ".html";
  if (c.includes("word") || c.includes("docx")) return ".docx";
  return ".txt";
}

function emptyRubricMatrix(title = "Custom rubric"): RubricMatrix {
  const levels = [
    { id: "beginning", label: "Beginning", description: "", points: 1 },
    { id: "developing", label: "Developing", description: "", points: 2 },
    { id: "proficient", label: "Proficient", description: "", points: 3 },
    { id: "exemplary", label: "Exemplary", description: "", points: 4 },
  ];
  return {
    title,
    categories: [
      {
        id: "criterion-1",
        name: "Criterion 1",
        description: "",
        maxPoints: 4,
        levels: levels.map((l) => ({ ...l })),
      },
    ],
    totalMaxPoints: 4,
  };
}

function sanitizeMatrix(input: RubricMatrix | undefined, fallbackTitle: string): RubricMatrix | null {
  if (!input || !Array.isArray(input.categories) || input.categories.length === 0) return null;
  const categories = input.categories
    .map((cat, i) => {
      const levels = (cat.levels || [])
        .map((l, j) => ({
          id: String(l.id || `level-${j + 1}`).slice(0, 80),
          label: String(l.label || `Level ${j + 1}`).slice(0, 120),
          description: String(l.description || "").slice(0, 4000),
          points: Number(l.points) || 0,
        }))
        .slice(0, 12);
      if (!levels.length) return null;
      const maxFromLevels = Math.max(...levels.map((l) => l.points));
      return {
        id: String(cat.id || `criterion-${i + 1}`).slice(0, 80),
        name: String(cat.name || `Criterion ${i + 1}`).slice(0, 200),
        section: cat.section ? String(cat.section).slice(0, 200) : undefined,
        description: cat.description ? String(cat.description).slice(0, 2000) : undefined,
        maxPoints: Number(cat.maxPoints) || maxFromLevels,
        levels,
      };
    })
    .filter(Boolean) as RubricMatrix["categories"];
  if (!categories.length) return null;
  const sum = categories.reduce((s, c) => s + c.maxPoints, 0);
  return {
    title: String(input.title || fallbackTitle).slice(0, 200),
    sourceName: input.sourceName ? String(input.sourceName).slice(0, 200) : undefined,
    categories,
    totalMaxPoints: Number(input.totalMaxPoints) || sum,
  };
}

type InferenceBody = {
  inference?: "vertex" | "byok";
  byok?: { provider?: string; apiKey?: string; model?: string };
};

function parseInference(
  body: InferenceBody,
  user: ReturnType<typeof getUser>
):
  | { ok: true; inference: "vertex" | "byok"; dispatchPayload?: Record<string, unknown> }
  | { ok: false; status: number; error: string } {
  const inference = body.inference || "byok";
  if (inference !== "vertex" && inference !== "byok") {
    return { ok: false, status: 400, error: "inference must be vertex|byok" };
  }
  if (inference === "vertex" && !user.grants?.platformAi && !isServiceAdmin(user)) {
    return {
      ok: false,
      status: 403,
      error: "platformAi grant required for Vertex (or use BYOK)",
    };
  }
  if (inference === "byok") {
    const provider = body.byok?.provider;
    const apiKey = body.byok?.apiKey?.trim();
    const model = body.byok?.model?.trim();
    if (provider !== "openai" && provider !== "anthropic" && provider !== "gemini") {
      return {
        ok: false,
        status: 400,
        error: "byok.provider must be openai|anthropic|gemini",
      };
    }
    if (!apiKey || !model) {
      return { ok: false, status: 400, error: "byok.apiKey and byok.model required" };
    }
    return {
      ok: true,
      inference,
      dispatchPayload: { byok: { provider, apiKey, model } },
    };
  }
  return { ok: true, inference };
}

/**
 * User-facing rubric upload + judge enqueue (call from auth-scoped Fastify).
 */
export async function registerJudgeUserRoutes(app: FastifyInstance, storage: StoragePort) {
  const store = () => getDocumentStore();

  app.get("/org/:orgId/notebook/:notebookId/rubrics", { schema: { querystring: trashedQuerySchema } }, async (request) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    await assertNotebookAccess(user, orgId, notebookId);
    const trashedOnly = String((request.query as { trashed?: string }).trashed || "") === "1";
    const docs = await store().query(rubricsCollection(orgId, notebookId));
    return docs
      .map((d) => d as unknown as NotebookRubric)
      .filter((r) => {
        if (trashedOnly) return Boolean(r.deletedAt);
        // Hide in-progress extract drafts until ready (they are not "created" for the user yet).
        return !r.deletedAt && r.status === "ready";
      })
      .sort((a, b) =>
        String((b as { createdAt?: string }).createdAt || "").localeCompare(
          String((a as { createdAt?: string }).createdAt || "")
        )
      );
  });

  app.get("/org/:orgId/notebook/:notebookId/rubric/:rubricId", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, rubricId } = request.params as {
      orgId: string;
      notebookId: string;
      rubricId: string;
    };
    await assertNotebookAccess(user, orgId, notebookId);
    const doc = await store().get(rubricPath(orgId, notebookId, rubricId));
    if (!doc) return reply.code(404).send({ error: "not found" });
    return doc;
  });

  /** Upload rubric source (text/pdf/docx). Body = raw bytes; Content-Type + optional X-Rubric-Name. */
  app.post("/org/:orgId/notebook/:notebookId/rubrics", { config: { rawBody: true }, bodyLimit: 20 * 1024 * 1024, schema: {
    querystring: rubricUploadQuerySchema,
    headers: { type: "object", properties: { "x-rubric-name": { type: "string", maxLength: 500 } }, additionalProperties: true },
  } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    await assertNotebookWritable(user, orgId, notebookId);

    const contentType = String(request.headers["content-type"] || "application/octet-stream")
      .split(";")[0]
      .trim()
      .toLowerCase();
    const nameHeader = request.headers["x-rubric-name"];
    const nameQuery = (request.query as { name?: string }).name;
    const name =
      (typeof nameHeader === "string" && nameHeader.trim()) ||
      (typeof nameQuery === "string" && nameQuery.trim()) ||
      `Rubric ${new Date().toLocaleDateString()}`;

    const body = request.body as NodeJS.ReadableStream | Uint8Array | Buffer | string | undefined;
    let data: Buffer;
    if (typeof body === "string") {
      data = Buffer.from(body, "utf8");
    } else if (body instanceof Uint8Array || Buffer.isBuffer(body)) {
      data = Buffer.from(body);
    } else if (body && typeof (body as NodeJS.ReadableStream).pipe === "function") {
      const chunks: Buffer[] = [];
      for await (const chunk of body as AsyncIterable<Buffer | string>) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      data = Buffer.concat(chunks);
    } else {
      return reply.code(400).send({ error: "expected rubric file body" });
    }
    if (data.byteLength === 0) return reply.code(400).send({ error: "empty rubric" });
    if (data.byteLength > 20 * 1024 * 1024) {
      return reply.code(413).send({ error: "rubric too large (max 20 MiB)" });
    }

    const id = randomUUID();
    const ext = extForContentType(contentType);
    const key = gcsKeys.rubricSource(orgId, notebookId, id, ext);
    await storage.putObject(key, data, contentType);

    const ts = nowIso();
    // Draft only — hidden from list until extract finishes (status → ready).
    const doc: NotebookRubric = omitUndefined({
      id,
      orgId,
      notebookId,
      name: name.slice(0, 200),
      sourceContentType: contentType,
      sourceGcsPath: key,
      status: "uploaded",
      createdBy: user.uid,
      createdAt: ts,
      updatedAt: ts,
    }) as NotebookRubric;

    await store().set(rubricPath(orgId, notebookId, id), doc as unknown as Record<string, unknown>);
    return reply.code(201).send(doc);
  });

  /** Create a blank/custom rubric matrix (no source file). Ready to edit + score. */
  app.post("/org/:orgId/notebook/:notebookId/rubric/custom", { schema: { body: rubricEditSchema }, preValidation: async (request) => { request.body ??= {}; } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    await assertNotebookWritable(user, orgId, notebookId);
    const body = (request.body || {}) as { name?: string; matrix?: RubricMatrix };
    const id = randomUUID();
    const ts = nowIso();
    const name = (body.name?.trim() || `Custom rubric ${new Date().toLocaleDateString()}`).slice(
      0,
      200
    );
    const matrix = sanitizeMatrix(body.matrix, name) || emptyRubricMatrix(name);
    const doc: NotebookRubric = omitUndefined({
      id,
      orgId,
      notebookId,
      name,
      matrix,
      status: "ready",
      createdBy: user.uid,
      createdAt: ts,
      updatedAt: ts,
    }) as NotebookRubric;
    await store().set(rubricPath(orgId, notebookId, id), doc as unknown as Record<string, unknown>);
    return reply.code(201).send(doc);
  });

  /** Edit rubric name / matrix after extract (or for custom rubrics). */
  app.patch("/org/:orgId/notebook/:notebookId/rubric/:rubricId", { schema: { body: rubricEditSchema } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, rubricId } = request.params as {
      orgId: string;
      notebookId: string;
      rubricId: string;
    };
    await assertNotebookWritable(user, orgId, notebookId);
    const path = rubricPath(orgId, notebookId, rubricId);
    const existing = await store().get(path);
    if (!existing) return reply.code(404).send({ error: "not found" });
    const prev = existing as unknown as NotebookRubric;
    if (prev.deletedAt) {
      return reply.code(400).send({ error: "rubric is in trash — restore it first" });
    }
    const body = (request.body || {}) as { name?: string; matrix?: RubricMatrix };
    const patch: Record<string, unknown> = { updatedAt: nowIso() };
    if (typeof body.name === "string" && body.name.trim()) {
      patch.name = body.name.trim().slice(0, 200);
    }
    if (body.matrix) {
      const matrix = sanitizeMatrix(body.matrix, String(patch.name || prev.name || "Rubric"));
      if (!matrix) return reply.code(400).send({ error: "matrix must include categories" });
      patch.matrix = matrix;
      patch.status = "ready";
      patch.error = "";
    }
    await store().update(path, omitUndefined(patch));
    const updated = await store().get(path);
    return updated ?? { id: rubricId };
  });

  /** Soft-delete: move rubric to Trash. */
  app.delete(
    "/org/:orgId/notebook/:notebookId/rubric/:rubricId",
    async (request, reply) => {
      const user = getUser(request);
      const { orgId, notebookId, rubricId } = request.params as {
        orgId: string;
        notebookId: string;
        rubricId: string;
      };
      await assertNotebookWritable(user, orgId, notebookId);
      const path = rubricPath(orgId, notebookId, rubricId);
      const existing = await store().get(path);
      if (!existing) return reply.code(404).send({ error: "not found" });
      const prev = existing as unknown as NotebookRubric;
      if (prev.deletedAt) {
        return { ok: true, id: rubricId, deletedAt: prev.deletedAt, alreadyTrashed: true };
      }
      const ts = nowIso();
      await store().update(path, { deletedAt: ts, updatedAt: ts });
      publishNotebookEvent(orgId, notebookId, { type: "rubrics.changed", at: ts });
      return { ok: true, id: rubricId, deletedAt: ts };
    }
  );

  app.post(
    "/org/:orgId/notebook/:notebookId/rubric/:rubricId/restore",
    async (request, reply) => {
      const user = getUser(request);
      const { orgId, notebookId, rubricId } = request.params as {
        orgId: string;
        notebookId: string;
        rubricId: string;
      };
      await assertNotebookWritable(user, orgId, notebookId);
      const path = rubricPath(orgId, notebookId, rubricId);
      const existing = await store().get(path);
      if (!existing) return reply.code(404).send({ error: "not found" });
      const prev = existing as unknown as NotebookRubric;
      if (!prev.deletedAt) {
        return { ok: true, id: rubricId, ...(prev as object), alreadyRestored: true };
      }
      const ts = nowIso();
      await store().update(path, { deletedAt: null, updatedAt: ts });
      publishNotebookEvent(orgId, notebookId, { type: "rubrics.changed", at: ts });
      return { ...prev, id: rubricId, deletedAt: null, updatedAt: ts };
    }
  );

  /** Hard-delete rubric source + metadata doc (empty trash / delete forever). */
  app.delete(
    "/org/:orgId/notebook/:notebookId/rubric/:rubricId/permanent",
    async (request, reply) => {
      const user = getUser(request);
      const { orgId, notebookId, rubricId } = request.params as {
        orgId: string;
        notebookId: string;
        rubricId: string;
      };
      await assertNotebookWritable(user, orgId, notebookId);
      const path = rubricPath(orgId, notebookId, rubricId);
      const existing = await store().get(path);
      if (!existing) return reply.code(404).send({ error: "not found" });
      const prev = existing as unknown as NotebookRubric;
      if (!prev.deletedAt) return reply.code(409).send({ error: "rubric must be in trash before permanent deletion" });
      if (prev.sourceGcsPath) {
        await storage.deleteObject(prev.sourceGcsPath);
      }
      await store().delete(path);
      publishNotebookEvent(orgId, notebookId, { type: "rubrics.changed", at: nowIso() });
      return { ok: true };
    }
  );

  /**
   * Extract/normalize uploaded rubric source into the standard matrix (no notebook scoring).
   * Returns 202 { jobId }.
   */
  app.post(
    "/org/:orgId/notebook/:notebookId/rubric/:rubricId/normalize",
    { schema: { body: inferenceSchema }, preValidation: async (request) => { request.body ??= {}; } },
    async (request, reply) => {
      const user = getUser(request);
      const { orgId, notebookId, rubricId } = request.params as {
        orgId: string;
        notebookId: string;
        rubricId: string;
      };
      const { role } = await assertNotebookWritable(user, orgId, notebookId);
      const limited = limitCompileOrJudgeJob(user.uid, {
        adminPlus: isOrgAdminPlus(role, user),
        kind: "judge",
      });
      if (!limited.ok) return rateLimitReply(reply, limited);

      const path = rubricPath(orgId, notebookId, rubricId);
      const rubricDoc = await store().get(path);
      if (!rubricDoc) return reply.code(404).send({ error: "rubric not found" });
      const rubric = rubricDoc as unknown as NotebookRubric;
      if (rubric.deletedAt) {
        return reply.code(400).send({ error: "rubric is in trash — restore it first" });
      }
      if (!rubric.sourceGcsPath) {
        return reply.code(400).send({
          error: "custom rubric has no source file — edit the matrix directly",
        });
      }

      const parsed = parseInference((request.body || {}) as InferenceBody, user);
      if (!parsed.ok) return reply.code(parsed.status).send({ error: parsed.error });

      await store().update(path, {
        status: "normalizing",
        error: "",
        updatedAt: nowIso(),
      });

      const result = await enqueueNotebookJob({
        orgId,
        notebookId,
        type: "judge",
        resourceKey: `rubric-normalize:${rubricId}`,
        payload: {
          rubricId,
          phase: "normalize",
          inference: parsed.inference,
        },
        dispatchPayload: parsed.dispatchPayload,
        credentialStore: jobCredentialStore || undefined,
        createdBy: user.uid,
        dispatch: jobDispatch,
      });

      if (result.ok) {
        return reply.code(202).send({ ok: true, jobId: result.job.jobId, rubricId });
      }
      if (result.status === 409) {
        return reply.code(409).send({
          error: "job_in_flight",
          jobId: result.job.jobId,
        });
      }
      await store().update(path, {
        status: "failed",
        error: result.error,
        updatedAt: nowIso(),
      });
      return reply.code(result.status).send({
        error: result.code,
        message: result.error,
        jobId: "jobId" in result ? result.jobId : undefined,
      });
    }
  );

  app.get("/org/:orgId/notebook/:notebookId/judgments", { schema: { querystring: trashedQuerySchema } }, async (request) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    await assertNotebookAccess(user, orgId, notebookId);
    const trashed = String((request.query as { trashed?: string }).trashed || "") === "1";
    const docs = await store().query(judgmentsCollection(orgId, notebookId));
    return docs.filter((doc) => Boolean(doc.deletedAt) === trashed).sort((a, b) =>
      String((b as { createdAt?: string }).createdAt || "").localeCompare(
        String((a as { createdAt?: string }).createdAt || "")
      )
    );
  });

  app.get(
    "/org/:orgId/notebook/:notebookId/judgments/:judgmentId",
    async (request, reply) => {
      const user = getUser(request);
      const { orgId, notebookId, judgmentId } = request.params as {
        orgId: string;
        notebookId: string;
        judgmentId: string;
      };
      await assertNotebookAccess(user, orgId, notebookId);
      const doc = await store().get(judgmentPath(orgId, notebookId, judgmentId));
      if (!doc || doc.deletedAt) return reply.code(404).send({ error: "not found" });
      return doc;
    }
  );

  app.patch("/org/:orgId/notebook/:notebookId/judgments/:judgmentId", {
    schema: { body: { type: "object", additionalProperties: false, required: ["name"], properties: { name: { type: "string", minLength: 1, maxLength: 200, pattern: "\\S" } } } },
  }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId, judgmentId } = request.params as { orgId: string; notebookId: string; judgmentId: string };
    await assertNotebookWritable(user, orgId, notebookId);
    const path = judgmentPath(orgId, notebookId, judgmentId);
    const existing = await store().get(path);
    if (!existing || existing.deletedAt) return reply.code(404).send({ error: "not found" });
    if (existing.status === "running") return reply.code(409).send({ error: "cannot rename a running grade" });
    const name = (request.body as { name: string }).name.trim();
    if (name === existing.name) return existing;
    const updated = { ...existing, name, updatedAt: nowIso() };
    await store().update(path, { name, updatedAt: updated.updatedAt });
    return updated;
  });

  /** Delete one past grade (judgment). */
  app.delete(
    "/org/:orgId/notebook/:notebookId/judgments/:judgmentId",
    async (request, reply) => {
      const user = getUser(request);
      const { orgId, notebookId, judgmentId } = request.params as {
        orgId: string;
        notebookId: string;
        judgmentId: string;
      };
      await assertNotebookWritable(user, orgId, notebookId);
      const path = judgmentPath(orgId, notebookId, judgmentId);
      const existing = await store().get(path);
      if (!existing) return reply.code(404).send({ error: "not found" });
      if (existing.status === "running") return reply.code(409).send({ error: "cannot trash a running grade" });
      if (existing.deletedAt) return { ok: true, alreadyTrashed: true };
      await store().update(path, { deletedAt: nowIso() });
      return { ok: true };
    }
  );

  /** Clear all past grades for the notebook. */
  app.delete("/org/:orgId/notebook/:notebookId/judgments", async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    await assertNotebookWritable(user, orgId, notebookId);
    const docs = await store().query(judgmentsCollection(orgId, notebookId));
    const active = docs.filter((d) => !d.deletedAt && d.status !== "running");
    const deletedAt = nowIso();
    await store().batch(
      active.map((d) => ({
        op: "update" as const,
        path: judgmentPath(orgId, notebookId, String(d.id)),
        data: { deletedAt },
      }))
    );
    return { ok: true, deleted: active.length };
  });

  app.post("/org/:orgId/notebook/:notebookId/judgments/:judgmentId/restore", async (request, reply) => {
    const { orgId, notebookId, judgmentId } = request.params as { orgId: string; notebookId: string; judgmentId: string };
    await assertNotebookWritable(getUser(request), orgId, notebookId);
    const path = judgmentPath(orgId, notebookId, judgmentId);
    const existing = await store().get(path);
    if (!existing) return reply.code(404).send({ error: "not found" });
    if (existing.deletedAt) await store().update(path, { deletedAt: null });
    return { ok: true };
  });

  app.delete("/org/:orgId/notebook/:notebookId/judgments/:judgmentId/permanent", async (request, reply) => {
    const { orgId, notebookId, judgmentId } = request.params as { orgId: string; notebookId: string; judgmentId: string };
    await assertNotebookWritable(getUser(request), orgId, notebookId);
    const path = judgmentPath(orgId, notebookId, judgmentId);
    const existing = await store().get(path);
    if (!existing) return reply.code(404).send({ error: "not found" });
    if (!existing.deletedAt) return reply.code(409).send({ error: "grade must be in trash before permanent deletion" });
    await store().delete(path);
    return { ok: true };
  });

  /**
   * Score the notebook against a ready rubric matrix (does not re-extract the PDF).
   * Returns 202 { jobId, judgmentId }.
   *
   * inference: `vertex` | `byok` (keys dispatch-only).
   */
  app.post("/org/:orgId/notebook/:notebookId/judge", { schema: { body: judgeSchema } }, async (request, reply) => {
    const user = getUser(request);
    const { orgId, notebookId } = request.params as { orgId: string; notebookId: string };
    const { role } = await assertNotebookWritable(user, orgId, notebookId);
    const limited = limitCompileOrJudgeJob(user.uid, {
      adminPlus: isOrgAdminPlus(role, user),
      kind: "judge",
    });
    if (!limited.ok) return rateLimitReply(reply, limited);

    const body = (request.body || {}) as InferenceBody & { rubricId?: string };
    const rubricId = body.rubricId?.trim();
    if (!rubricId) return reply.code(400).send({ error: "rubricId required" });

    const parsed = parseInference(body, user);
    if (!parsed.ok) return reply.code(parsed.status).send({ error: parsed.error });

    const rubricDoc = await store().get(rubricPath(orgId, notebookId, rubricId));
    if (!rubricDoc) return reply.code(404).send({ error: "rubric not found" });
    const rubric = rubricDoc as unknown as NotebookRubric;
    if (rubric.deletedAt) {
      return reply.code(400).send({ error: "rubric is in trash — restore it first" });
    }
    if (!rubric.matrix?.categories?.length || rubric.status !== "ready") {
      return reply.code(400).send({
        error: "rubric_not_ready",
        message:
          "Extract or edit the rubric matrix first (status must be ready with categories).",
      });
    }

    const judgmentId = randomUUID();
    const ts = nowIso();
    const placeholder: Judgment = {
      id: judgmentId,
      orgId,
      notebookId,
      rubricId,
      rubricName: rubric.name,
      matrix: rubric.matrix,
      categories: [],
      totalPoints: 0,
      totalMaxPoints: rubric.matrix.totalMaxPoints || 0,
      summary: "",
      status: "running",
      createdBy: user.uid,
      createdAt: ts,
      updatedAt: ts,
    };
    const jPath = judgmentPath(orgId, notebookId, judgmentId);
    await store().set(jPath, placeholder as unknown as Record<string, unknown>);

    const result = await enqueueNotebookJob({
      orgId,
      notebookId,
      type: "judge",
      resourceKey: `rubric-score:${rubricId}`,
      payload: {
        rubricId,
        judgmentId,
        phase: "score",
        inference: parsed.inference,
      },
      dispatchPayload: parsed.dispatchPayload,
      credentialStore: jobCredentialStore || undefined,
      createdBy: user.uid,
      dispatch: jobDispatch,
    });

    if (result.ok) {
      await store().update(jPath, { jobId: result.job.jobId, updatedAt: nowIso() });
      return reply.code(202).send({
        ok: true,
        jobId: result.job.jobId,
        judgmentId,
      });
    }
    if (result.status === 409) {
      await store().delete(jPath).catch(() => undefined);
      return reply.code(409).send({
        error: "job_in_flight",
        jobId: result.job.jobId,
      });
    }
    await store().update(jPath, {
      status: "failed",
      error: result.error,
      updatedAt: nowIso(),
    });
    return reply.code(result.status).send({
      error: result.code,
      message: result.error,
      judgmentId,
      jobId: "jobId" in result ? result.jobId : undefined,
    });
  });
}

/** Internal worker callbacks (no user auth — x-internal-secret). */
export async function registerJudgeInternalRoutes(app: FastifyInstance, storage: StoragePort) {
  const store = () => getDocumentStore();

  async function discardRubricSource(orgId: string, notebookId: string, rubricId: string) {
    const path = rubricPath(orgId, notebookId, rubricId);
    const existing = await store().get(path);
    if (!existing) return;
    const prev = existing as unknown as NotebookRubric & { rawText?: string };
    if (prev.sourceGcsPath) {
      try {
        await storage.deleteObject(prev.sourceGcsPath);
      } catch (err) {
        console.warn("[judge] discard rubric source failed", prev.sourceGcsPath, err);
      }
    }
    await store().update(path, {
      sourceGcsPath: "",
      sourceContentType: "",
      rawText: "",
      updatedAt: nowIso(),
    });
  }

  async function deleteDraftRubric(orgId: string, notebookId: string, rubricId: string) {
    const path = rubricPath(orgId, notebookId, rubricId);
    const existing = await store().get(path);
    if (!existing) return;
    const prev = existing as unknown as NotebookRubric;
    // Only auto-delete incomplete extract drafts — never wipe a ready rubric.
    if (prev.status === "ready" && prev.matrix?.categories?.length) return;
    if (prev.sourceGcsPath) {
      try {
        await storage.deleteObject(prev.sourceGcsPath);
      } catch (err) {
        console.warn("[judge] delete draft source failed", prev.sourceGcsPath, err);
      }
    }
    await store().delete(path);
  }

  app.get("/internal/judge/rubric", { preValidation: requireInternalPreValidation, schema: { querystring: workerSchema(["orgId", "notebookId", "rubricId"], ["orgId", "notebookId", "rubricId"]) } }, async (request, reply) => {
    const denied = assertInternalSecret(
      request as { headers: Record<string, unknown> },
      reply
    );
    if (denied) return denied;
    const q = request.query as { orgId?: string; notebookId?: string; rubricId?: string };
    if (!q.orgId || !q.notebookId || !q.rubricId) {
      return reply.code(400).send({ error: "orgId, notebookId, rubricId required" });
    }
    const doc = await store().get(rubricPath(q.orgId, q.notebookId, q.rubricId));
    if (!doc) return reply.code(404).send({ error: "rubric not found" });
    return doc;
  });

  app.patch("/internal/judge/rubric", { preValidation: validateJudgeWorker, schema: { body: {
    ...workerSchema(["orgId", "notebookId", "rubricId"], ["orgId", "notebookId", "rubricId", "error", "jobId", "leaseId"]),
    properties: { ...workerSchema([], ["orgId", "notebookId", "rubricId", "error", "jobId", "leaseId"]).properties,
      status: { enum: ["uploaded", "normalizing", "ready", "failed"] }, matrix: rubricEditSchema.properties.matrix },
  } } }, async (request, reply) => {
    const denied = assertInternalSecret(
      request as { headers: Record<string, unknown> },
      reply
    );
    if (denied) return denied;
    const body = request.body as {
      orgId?: string;
      notebookId?: string;
      rubricId?: string;
      jobId?: string;
      leaseId?: string;
      status?: NotebookRubric["status"];
      matrix?: RubricMatrix;
      error?: string;
    };
    if (!body.orgId || !body.notebookId || !body.rubricId) {
      return reply.code(400).send({ error: "orgId, notebookId, rubricId required" });
    }
    await assertJudgeRubricWrite(body.orgId, body.notebookId, body.rubricId, body.jobId, body.leaseId);
    const path = rubricPath(body.orgId, body.notebookId, body.rubricId);
    const existing = await store().get(path);
    if (!existing) return reply.code(404).send({ error: "rubric not found" });
    await assertJudgeRubricWrite(body.orgId, body.notebookId, body.rubricId, body.jobId, body.leaseId);
    const patch = omitUndefined({
      status: body.status,
      matrix: body.matrix,
      error: body.error,
      updatedAt: nowIso(),
    });
    await store().update(path, patch);
    const updated = await store().get(path);
    return { ok: true, ...(updated ?? {}) };
  });

  /** Mark a normalize-only job succeeded; discard temp source file. */
  app.post("/internal/judge/normalize-complete", { preValidation: requireInternalPreValidation, schema: { body: workerSchema(["orgId", "notebookId", "jobId"], ["orgId", "notebookId", "jobId", "rubricId", "leaseId"]) } }, async (request, reply) => {
    const denied = assertInternalSecret(
      request as { headers: Record<string, unknown> },
      reply
    );
    if (denied) return denied;
    const body = request.body as {
      orgId?: string;
      notebookId?: string;
      jobId?: string;
      rubricId?: string;
      leaseId?: string;
    };
    if (!body.orgId || !body.notebookId || !body.jobId) {
      return reply.code(400).send({ error: "orgId, notebookId, jobId required" });
    }
    const job = await getJob(body.orgId, body.notebookId, body.jobId);
    if (!job) return reply.code(404).send({ error: "job not found" });
    if (jobRequiresLease(job)) {
      if (!body.rubricId) return reply.code(400).send({ error: "rubricId required" });
      const outcome = await completeLeasedNormalize(body as { orgId: string; notebookId: string; jobId: string }, body.leaseId || "", body.rubricId);
      if (outcome.state === "missing") return reply.code(404).send({ error: "job not found" });
      if (outcome.state === "conflict") return reply.code(409).send({ error: "lease expired or job does not match" });
    } else {
      assertLegacyCallbackAllowed(job, body.leaseId);
      await completeJob({
        orgId: body.orgId,
        notebookId: body.notebookId,
        jobId: body.jobId,
        result: { rubricId: body.rubricId, phase: "normalize" },
      });
    }
    if (body.rubricId) await discardRubricSource(body.orgId, body.notebookId, body.rubricId);
    return { ok: true };
  });

  app.post("/internal/judge/complete", { preValidation: validateJudgeWorker, schema: { body: {
    ...workerSchema(["orgId", "notebookId", "judgmentId", "jobId", "result"], ["orgId", "notebookId", "judgmentId", "jobId", "leaseId", "result"]),
    properties: { ...workerSchema([], ["orgId", "notebookId", "judgmentId", "jobId", "leaseId"]).properties, result: judgeResultSchema },
  } } }, async (request, reply) => {
    const denied = assertInternalSecret(
      request as { headers: Record<string, unknown> },
      reply
    );
    if (denied) return denied;
    const body = request.body as {
      orgId?: string;
      notebookId?: string;
      judgmentId?: string;
      jobId?: string;
      leaseId?: string;
      result?: Omit<Judgment, "id" | "orgId" | "notebookId" | "createdBy" | "createdAt">;
    };
    if (!body.orgId || !body.notebookId || !body.judgmentId || !body.jobId || !body.result) {
      return reply.code(400).send({ error: "orgId, notebookId, judgmentId, jobId, result required" });
    }
    const job = await getJob(body.orgId, body.notebookId, body.jobId);
    if (!job) return reply.code(404).send({ error: "job not found" });
    if (jobRequiresLease(job)) {
      const outcome = await completeLeasedJudgment(body as { orgId: string; notebookId: string; jobId: string }, body.leaseId || "", body.judgmentId, body.result as Record<string, unknown>);
      if (outcome.state === "missing") return reply.code(404).send({ error: "judgment not found" });
      if (outcome.state === "conflict") return reply.code(409).send({ error: "lease expired or job does not match" });
      return { ok: true, judgment: outcome.state === "completed" ? outcome.judgment : await store().get(judgmentPath(body.orgId, body.notebookId, body.judgmentId)) };
    }
    assertLegacyCallbackAllowed(job, body.leaseId);
    const path = judgmentPath(body.orgId, body.notebookId, body.judgmentId);
    const existing = await store().get(path);
    if (!existing) return reply.code(404).send({ error: "judgment not found" });
    const prev = existing as unknown as Judgment;
    const ts = nowIso();
    const merged: Judgment = {
      ...prev,
      ...body.result,
      id: body.judgmentId,
      orgId: body.orgId,
      notebookId: body.notebookId,
      status: "completed",
      jobId: body.jobId || prev.jobId,
      updatedAt: ts,
    };
    await store().set(path, omitUndefined(merged) as unknown as Record<string, unknown>);

    await completeJob({
      orgId: body.orgId,
      notebookId: body.notebookId,
      jobId: body.jobId,
      result: {
        judgmentId: body.judgmentId,
        totalPoints: merged.totalPoints,
        totalMaxPoints: merged.totalMaxPoints,
      },
    });

    publishNotebookEvent(body.orgId, body.notebookId, {
      type: "notebook.updated",
      notebook: { id: body.notebookId },
      at: ts,
    });

    return { ok: true, judgment: merged };
  });

  app.post("/internal/judge/failed", { preValidation: requireInternalPreValidation, schema: { body: workerSchema(["orgId", "notebookId", "jobId"], ["orgId", "notebookId", "judgmentId", "jobId", "rubricId", "error", "leaseId"]) } }, async (request, reply) => {
    const denied = assertInternalSecret(
      request as { headers: Record<string, unknown> },
      reply
    );
    if (denied) return denied;
    const body = request.body as {
      orgId?: string;
      notebookId?: string;
      judgmentId?: string;
      jobId?: string;
      rubricId?: string;
      error?: string;
      leaseId?: string;
    };
    if (!body.orgId || !body.notebookId || !body.jobId) {
      return reply.code(400).send({ error: "orgId, notebookId, and jobId required" });
    }
    const job = await getJob(body.orgId, body.notebookId, body.jobId);
    if (!job) return reply.code(404).send({ error: "job not found" });
    if (["succeeded", "failed", "cancelled"].includes(job.status)) return { ok: true };
    if (jobRequiresLease(job)) {
      const state = await failLeasedWorkerJob({ orgId: body.orgId, notebookId: body.notebookId, jobId: body.jobId }, "judge", body.leaseId || "", body.error || "");
      if (state === "conflict") return reply.code(409).send({ error: "lease expired" });
      if (state === "unsupported") return reply.code(400).send({ error: "unsupported job failure" });
      if (body.rubricId && !body.judgmentId) {
        const lockBusy = await getJob(body.orgId, body.notebookId, body.jobId);
        if (lockBusy?.status === "failed") await deleteDraftRubric(body.orgId, body.notebookId, body.rubricId);
      }
      return { ok: true, state };
    }
    assertLegacyCallbackAllowed(job, body.leaseId);
    const ts = nowIso();
    if (body.judgmentId) {
      const path = judgmentPath(body.orgId, body.notebookId, body.judgmentId);
      const existing = await store().get(path);
      if (existing) {
        await store().update(path, {
          status: "failed",
          error: body.error || "judge failed",
          updatedAt: ts,
        });
      }
    }
    // Extract drafts that never became ready are removed so they never appear as "created".
    if (body.rubricId && !body.judgmentId) {
      await deleteDraftRubric(body.orgId, body.notebookId, body.rubricId);
    }
    if (body.jobId) {
      await failJob({
        orgId: body.orgId,
        notebookId: body.notebookId,
        jobId: body.jobId,
        error: body.error || "judge failed",
      });
    }
    return { ok: true };
  });

  app.post("/internal/judge/progress", { preValidation: requireInternalPreValidation, schema: { body: workerSchema(["orgId", "notebookId", "jobId"], ["orgId", "notebookId", "jobId", "status", "progress", "stage", "detail", "leaseId"]) } }, async (request, reply) => {
    const denied = assertInternalSecret(
      request as { headers: Record<string, unknown> },
      reply
    );
    if (denied) return denied;
    const body = request.body as {
      orgId?: string;
      notebookId?: string;
      jobId?: string;
      status?: string;
      progress?: number;
      stage?: string;
      detail?: string;
      leaseId?: string;
    };
    if (!body.orgId || !body.notebookId || !body.jobId) {
      return reply.code(400).send({ error: "orgId, notebookId, jobId required" });
    }
    const job = await getJob(body.orgId, body.notebookId, body.jobId);
    if (!job) return reply.code(404).send({ error: "job not found" });
    assertLegacyCallbackAllowed(job, body.leaseId);
    await updateJobProgress({
      orgId: body.orgId,
      notebookId: body.notebookId,
      jobId: body.jobId,
      statusMessage: body.status,
      progress: body.progress,
      stage: body.stage,
      detail: body.detail,
      leaseId: body.leaseId,
    });
    return { ok: true };
  });
}
