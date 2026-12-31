import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BackupPreview } from "@engineering-notebook/shared";
import { cloudApi } from "../src/lib/api/api";
import { defaultPublications, importResultMessage, waitForBackupJob } from "../src/lib/export/backup";

vi.mock("../src/lib/api/api", () => ({ cloudApi: { getJob: vi.fn() } }));
const getJob = vi.mocked(cloudApi.getJob);

describe("backup jobs", () => {
  beforeEach(() => { vi.useFakeTimers(); getJob.mockReset(); });
  afterEach(() => vi.useRealTimers());

  it("reports progress, rides out a failed poll, and returns the result", async () => {
    getJob.mockResolvedValueOnce({ job: { status: "queued", statusMessage: "Queued…" } })
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ job: { status: "running", statusMessage: "Writing backup…", progress: 50.4 } })
      .mockResolvedValueOnce({ job: { status: "succeeded", result: { added: 1 } } });
    const progress = vi.fn();
    const done = waitForBackupJob("o", "n", "j", progress);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(done).resolves.toEqual({ added: 1 });
    expect(progress.mock.calls).toEqual([["Writing backup… 50%"]]);
  });

  it("surfaces the worker's error and waits out the full worker deadline", async () => {
    getJob.mockResolvedValueOnce({ job: { status: "failed", error: "This file is not a valid ZIP archive" } });
    const failed = expect(waitForBackupJob("o", "n", "j", vi.fn())).rejects.toThrow("not a valid ZIP");
    await vi.advanceTimersByTimeAsync(2000);
    await failed;

    getJob.mockResolvedValue({ job: { status: "running" } });
    const settled = vi.fn();
    const slow = waitForBackupJob("o", "n", "j", vi.fn()).catch(settled);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    await slow;
    expect(settled).toHaveBeenCalledOnce();
  });

  it("summarizes an import and preselects new PDFs that fit", () => {
    expect(importResultMessage({ added: 2, copied: 1, replaced: 0, skipped: 0, publications: 1 }))
      .toBe("Import finished: 2 entries added, 1 entry copied, 1 PDF restored");
    expect(importResultMessage({ added: 0, copied: 0, replaced: 0, skipped: 0, publications: 0 })).toBe("Import finished");
    const pdf = (id: string, day: number, duplicate = false) => ({ id, label: null, createdAt: `2026-01-0${day}`, byteSize: 1, duplicate });
    const preview = { publications: [pdf("old", 1), pdf("dup", 3, true), pdf("new", 2)], freePublicationSlots: 1 } as BackupPreview;
    expect(defaultPublications(preview)).toEqual(["new"]);
  });
});

it("keeps a loading overlay on screen for the whole ZIP job", () => {
  const source = readFileSync(resolve(process.cwd(), "src/components/notebook/BackupDialogs.tsx"), "utf8");
  expect(source).toContain("setBusy(message)");
  expect(source).toContain("setBusy(next)");
  expect(source).toContain("setBusy(null)");
  expect(source).toMatch(/busy && \([\s\S]*role="status"[\s\S]*aria-busy="true"[\s\S]*\{busy\}/);
});
