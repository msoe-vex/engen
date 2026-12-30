import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Run without blocking lease heartbeats; bound a stuck compiler process. */
export function runProcess(command: string, args: readonly string[], cwd: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args], { cwd, stdio: "inherit" });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.once("error", (error) => { clearTimeout(timer); reject(error); });
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      if (timedOut) reject(new Error("PDF compilation timed out"));
      else if (code === 0) resolve();
      else reject(new Error(`PDF compiler exited (${code ?? signal ?? "unknown"})`));
    });
  });
}

/** Time left in one job budget shared by every compiler pass. */
export function remainingMs(deadline: number, now = Date.now()): number {
  if (deadline <= now) throw new Error("PDF compilation timed out");
  return deadline - now;
}

export async function withJobWorkspace<T>(run: (directory: string) => Promise<T>, parent = process.env.WORK_DIR || os.tmpdir()): Promise<T> {
  fs.mkdirSync(parent, { recursive: true });
  const directory = fs.mkdtempSync(path.join(parent, "nb-compile-"));
  try { return await run(directory); }
  finally { fs.rmSync(directory, { recursive: true, force: true }); }
}
