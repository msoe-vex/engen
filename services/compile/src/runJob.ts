import { remainingMs, runProcess, withJobWorkspace } from "./runProcess.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildWorkspace } from "./buildWorkspace.js";
import {
  fetchCompileSnapshotMeta,
  reportCompileFailed,
  reportCompileProgress,
  uploadCompileExport,
} from "./coreClient.js";
import { hydrateCompileSnapshot } from "./hydrateSnapshot.js";
import { LATEX_ARGS } from "./latexArgs.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveTemplateDir(): string {
  const fromEnv = process.env.TEMPLATE_DIR;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  const candidates = [
    path.resolve(__dirname, "../template"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, "main.tex")) && fs.existsSync(path.join(c, "notebook.sty"))) {
      return c;
    }
  }
  throw new Error("notebook template not found (main.tex + notebook.sty)");
}

function latexLogTail(workDir: string, maxChars = 2500): string {
  const logPath = path.join(workDir, "main.log");
  if (!fs.existsSync(logPath)) return "";
  const text = fs.readFileSync(logPath, "utf8");
  const errIdx = text.lastIndexOf("!");
  const slice = errIdx >= 0 ? text.slice(Math.max(0, errIdx - 200)) : text.slice(-maxChars);
  return slice.slice(-maxChars).trim();
}

// Leave a minute of the 600s delivery deadline to upload or record failure.
const jobBudgetMs = 9 * 60_000;

async function runPdfCompiler(workDir: string, deadline: number) {
  const runs = Number(process.env.LATEX_RUNS || 2);
  if (!Number.isInteger(runs) || runs < 1 || runs > 2) throw new Error("Invalid PDF compilation pass count");
  for (let i = 0; i < runs; i++) {
    console.log(`[compile] PDF pass ${i + 1}/${runs}…`);
    const timeoutMs = remainingMs(deadline);
    try {
      // #47 S6: never allow \write18 / shell-escape from notebook TeX
      await runProcess("lualatex", LATEX_ARGS, workDir, timeoutMs);
    } catch (err) {
      const tail = latexLogTail(workDir);
      console.error("[compile] PDF compiler failed", err);
      const message = err instanceof Error && err.message === "PDF compilation timed out" ? err.message : "PDF compilation failed";
      throw new Error(tail ? `${message}\n--- main.log ---\n${tail}` : message);
    }
  }
  const pdfPath = path.join(workDir, "main.pdf");
  if (!fs.existsSync(pdfPath)) {
    const tail = latexLogTail(workDir);
    throw new Error(tail ? `main.pdf was not produced\n--- main.log ---\n${tail}` : "main.pdf was not produced");
  }
  return fs.readFileSync(pdfPath);
}

async function runCompileJob(opts: {
  orgId: string;
  notebookId: string;
  jobId: string;
  leaseId?: string;
  payload?: Record<string, unknown>;
}): Promise<{ createdAt: string; exportId?: string }> {
  const { orgId, notebookId, jobId, leaseId } = opts;
  const deadline = Date.now() + jobBudgetMs;
  const templateDir = resolveTemplateDir();

  await reportCompileProgress(orgId, notebookId, jobId, "Loading notebook…", 12, {
    stage: "prepare",
    leaseId,
  });
  const meta = await fetchCompileSnapshotMeta(orgId, notebookId, jobId);
  console.log(
    `[compile] meta: ${Object.keys(meta.entries).length} entries, ${Object.keys(meta.assets).length} asset refs`
  );

  const snapshot = await hydrateCompileSnapshot(meta, {
    onProgress: (message, progress) => {
      void reportCompileProgress(orgId, notebookId, jobId, message, progress, {
        stage: "prepare",
        leaseId,
      });
    },
  });
  console.log(
    `[compile] hydrated: ${Object.keys(snapshot.entries).length} entries, ${Object.keys(snapshot.assets).length} assets downloaded`
  );

  await reportCompileProgress(orgId, notebookId, jobId, "Preparing pages…", 40, {
    stage: "prepare",
    leaseId,
  });
  return withJobWorkspace(async (workDir) => {
    const { parseCompileSettings, parseCompileTagFilter } = await import("@engineering-notebook/shared");
    buildWorkspace({
      workDir, templateDir, snapshot,
      settings: parseCompileSettings(opts.payload?.settings || meta.compile?.settings || snapshot.notebook.compileSettings),
      filter: parseCompileTagFilter(opts.payload?.filter || meta.compile?.filter),
    });
    console.log(`[compile] workspace=${workDir}`);

    await reportCompileProgress(orgId, notebookId, jobId, "Building PDF…", 55, {
      stage: "build",
      leaseId,
    });
    const pdf = await runPdfCompiler(workDir, deadline);
    console.log(`[compile] pdf bytes=${pdf.byteLength}`);

    await reportCompileProgress(orgId, notebookId, jobId, "Saving version…", 90, {
      stage: "save",
      leaseId,
    });
    const uploaded = await uploadCompileExport(orgId, notebookId, pdf, jobId, leaseId);
    console.log(`[compile] uploaded createdAt=${uploaded.createdAt}`);
    return uploaded;
  });
}

export async function runCompileJobSafe(opts: {
  orgId: string;
  notebookId: string;
  jobId: string;
  leaseId?: string;
  payload?: Record<string, unknown>;
}): Promise<{ ok: true; createdAt: string } | { ok: false; error: string }> {
  try {
    const uploaded = await runCompileJob(opts);
    return { ok: true, createdAt: uploaded.createdAt };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[compile] failed: ${message}`);
    await reportCompileFailed(opts.orgId, opts.notebookId, message, opts.jobId, opts.leaseId);
    return { ok: false, error: message };
  }
}
