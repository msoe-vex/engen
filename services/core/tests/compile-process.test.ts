import os from "node:os";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { remainingMs, runProcess, withJobWorkspace } from "../../compile/src/runProcess.js";

describe("PDF compiler process", () => {
  it("keeps the event loop available while the child runs", async () => {
    let timerRan = false;
    const timer = setTimeout(() => { timerRan = true; }, 20);
    try {
      await runProcess(process.execPath, ["-e", "setTimeout(() => {}, 100)"], os.tmpdir(), 2000);
      expect(timerRan).toBe(true);
    } finally { clearTimeout(timer); }
  });

  it("stops a child that exceeds its deadline", async () => {
    await expect(runProcess(process.execPath, ["-e", "setInterval(() => {}, 1000)"], os.tmpdir(), 100))
      .rejects.toThrow("PDF compilation timed out");
  });

  it("shares one budget across compiler passes", () => {
    expect(remainingMs(1000, 400)).toBe(600);
    expect(() => remainingMs(1000, 1000)).toThrow("PDF compilation timed out");
  });

  it("reports a failed child process", async () => {
    await expect(runProcess(process.execPath, ["-e", "process.exit(2)"], os.tmpdir(), 2000))
      .rejects.toThrow("PDF compiler exited (2)");
  });

  it("isolates concurrent jobs and cleans up after success or failure", async () => {
    const directories: string[] = [];
    const work = (fail: boolean) => withJobWorkspace(async (directory) => {
      directories.push(directory);
      expect(fs.existsSync(directory)).toBe(true);
      await Promise.resolve();
      if (fail) throw new Error("failed");
    });
    const [first, second] = await Promise.allSettled([work(false), work(true)]);
    expect(first.status).toBe("fulfilled");
    expect(second.status).toBe("rejected");
    expect(new Set(directories).size).toBe(2);
    expect(directories.every((directory) => !fs.existsSync(directory))).toBe(true);
  });
});
