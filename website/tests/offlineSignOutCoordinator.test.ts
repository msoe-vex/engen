import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { coordinateRecoverySignOut, registerRecoveryWriter } from "@/lib/notebook/offlineSignOutCoordinator";

/** Minimal lock manager with ordered shared/exclusive requests. */
class TestLocks {
  private active = 0;
  private exclusive = false;
  private queue: Array<{ mode: string; start: () => void; signal?: AbortSignal; reject: (error: unknown) => void }> = [];
  request<T>(_name: string, options: { mode: string; signal?: AbortSignal }, callback: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const item = { mode: options.mode, signal: options.signal, reject, start: () => {
        if (options.mode === "exclusive") this.exclusive = true; else this.active++;
        void callback().then(resolve, reject).finally(() => {
          if (options.mode === "exclusive") this.exclusive = false; else this.active--;
          this.drain();
        });
      } };
      this.queue.push(item);
      options.signal?.addEventListener("abort", () => {
        const index = this.queue.indexOf(item);
        if (index >= 0) { this.queue.splice(index, 1); reject(new DOMException("cancelled", "AbortError")); this.drain(); }
      }, { once: true });
      this.drain();
    });
  }
  private drain() {
    while (this.queue.length && !this.exclusive) {
      const item = this.queue[0];
      if (item.mode === "exclusive" && this.active) return;
      this.queue.shift();
      if (item.signal?.aborted) { item.reject(new DOMException("cancelled", "AbortError")); continue; }
      item.start();
      if (item.mode === "exclusive") return;
    }
  }
}
class TestChannel {
  onmessage: ((event: MessageEvent) => void) | null = null;
  postMessage() { /* same-tab participants are notified directly */ }
  close() {}
}

describe("offline sign-out coordination", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("waits for an editor to finish queued writes before cleanup", async () => {
    vi.stubGlobal("navigator", { locks: new TestLocks() });
    vi.stubGlobal("BroadcastChannel", TestChannel);
    let finish!: () => void;
    const pause = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const dispose = await registerRecoveryWriter("account", pause, vi.fn(), vi.fn(), vi.fn());
    const cleanup = vi.fn(async () => "done");
    const operation = coordinateRecoverySignOut("account", cleanup, new AbortController().signal);
    await vi.waitFor(() => expect(pause).toHaveBeenCalledOnce());
    expect(cleanup).not.toHaveBeenCalled();
    finish();
    expect(await operation).toBe("done");
    expect(cleanup).toHaveBeenCalledOnce();
    dispose();
  });

  it("resumes a paused editor when sign-out is cancelled", async () => {
    vi.stubGlobal("navigator", { locks: new TestLocks() });
    vi.stubGlobal("BroadcastChannel", TestChannel);
    let finish!: () => void;
    const pause = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const resume = vi.fn();
    const dispose = await registerRecoveryWriter("cancel", pause, resume, vi.fn(), vi.fn());
    const controller = new AbortController();
    const operation = coordinateRecoverySignOut("cancel", vi.fn(), controller.signal);
    await vi.waitFor(() => expect(pause).toHaveBeenCalledOnce());
    controller.abort();
    await expect(operation).rejects.toMatchObject({ name: "AbortError" });
    finish();
    await vi.waitFor(() => expect(resume).toHaveBeenCalledOnce());
    dispose();
  });
  it("keeps sign-out waiting after a write failure and resumes when cancelled", async () => {
    vi.stubGlobal("navigator", { locks: new TestLocks() });
    vi.stubGlobal("BroadcastChannel", TestChannel);
    const error = vi.fn();
    const resume = vi.fn();
    const dispose = await registerRecoveryWriter("failed-flush", async () => { throw new Error("storage full"); }, resume, vi.fn(), error);
    const controller = new AbortController();
    const cleanup = vi.fn();
    const operation = coordinateRecoverySignOut("failed-flush", cleanup, controller.signal);
    await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
    expect(cleanup).not.toHaveBeenCalled();
    controller.abort();
    await expect(operation).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(resume).toHaveBeenCalledOnce());
    dispose();
  });

});
