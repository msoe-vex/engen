/** Cache only the visited entry shell and its static assets, never API responses. */
async function send(worker: ServiceWorker, message: Record<string, unknown>, signal?: AbortSignal): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const channel = new MessageChannel();
    const abort = () => { channel.port1.close(); reject(new DOMException("Cancelled", "AbortError")); };
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener("abort", abort, { once: true });
    channel.port1.onmessage = (event: MessageEvent<{ ok: boolean; error?: string }>) => {
      signal?.removeEventListener("abort", abort);
      channel.port1.close();
      if (event.data.ok) resolve(); else reject(new Error(event.data.error || "Offline app cache failed"));
    };
    worker.postMessage(message, [channel.port2]);
  });
}

export async function warmOfflineApp(accountId: string, generation: number, url: string): Promise<void> {
  if (process.env.NODE_ENV !== "production" || !navigator.onLine) return;
  if (!("serviceWorker" in navigator)) throw new Error("Offline app cache is unavailable in this browser");
  const registration = await navigator.serviceWorker.register("/offline-recovery-worker.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  const worker = registration.active;
  if (!worker) throw new Error("Offline app worker is not active");
  await send(worker, { type: "activate-account", accountId, generation });
  const assets = performance.getEntriesByType("resource").map((entry) => entry.name).filter((name) => new URL(name).pathname.startsWith("/_next/static/"));
  await send(worker, { type: "warm-entry", accountId, generation, url, assets });
}

export async function clearOfflineApp(accountId: string, signal?: AbortSignal): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration("/");
  if (registration?.active && new URL(registration.active.scriptURL).pathname === "/offline-recovery-worker.js") {
    await send(registration.active, { type: "clear-account", accountId }, signal);
  }
}
