import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import { build } from "esbuild";
import { chromium, type Browser } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

describe.skipIf(process.env.RUN_BROWSER_TESTS !== "1")("offline app shell in Chromium", () => {
  let server: Server;
  let browser: Browser;
  let base: string;
  beforeAll(async () => {
    const worker = await readFile("public/offline-recovery-worker.js", "utf8");
    const result = await build({ stdin: { resolveDir: process.cwd(), loader: "ts", contents: `
      import * as Y from "yjs";
      import { openOfflineEntry } from "./src/lib/notebook/offlineEntryPersistence";
      import { registerRecoveryWriter, coordinateRecoverySignOut } from "./src/lib/notebook/offlineSignOutCoordinator";
      import { clearOfflineEntries, listOfflineEntries } from "./src/lib/notebook/offlineEntryCache";
      const doc = new Y.Doc(); let recovery; let release; window.paused = false;
      window.startWriter = async () => {
        release = await registerRecoveryWriter("tabs", async () => { window.paused = true; await recovery.flush(); }, () => { window.paused = false; }, () => { window.signedOut = true; }, (error) => { window.error = String(error); });
        recovery = await openOfflineEntry(doc, "tabs", "doc", (error) => { window.error = String(error); });
        recovery.markInitialized(); await recovery.flush();
      };
      window.writeText = (text) => doc.getText("body").insert(doc.getText("body").length, text);
      window.runSignOut = () => coordinateRecoverySignOut("tabs", async () => { const entries = await listOfflineEntries("tabs"); await clearOfflineEntries("tabs", true); return entries.some((entry) => entry.pending); }, new AbortController().signal);
      window.readSaved = async () => { const entries = await listOfflineEntries("tabs"); const result = new Y.Doc(); if (entries[0]) Y.applyUpdate(result, entries[0].update); return result.getText("body").toString(); };
      window.disposeWriter = () => release?.();
    ` }, bundle: true, platform: "browser", write: false, format: "iife" });
    const bundle = result.outputFiles[0].text;
    server = createServer((request, response) => {
      if (request.url === "/bundle.js") { response.writeHead(200, { "content-type": "application/javascript" }); response.end(bundle); return; }
      if (request.url === "/offline-recovery-worker.js") { response.writeHead(200, { "content-type": "application/javascript" }); response.end(worker); return; }
      response.writeHead(200, { "content-type": "text/html" });
      response.end("<!doctype html><title>Offline test</title><p>Entry shell</p><script src='/bundle.js'></script>");
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    browser = await chromium.launch({ headless: true });
  });
  afterAll(async () => { await browser?.close(); server?.close(); });

  it("reopens a visited entry offline and removes its shell on sign-out", async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const url = `${base}/org/o/notebook/n/entry/e`;
    await page.goto(url);
    await page.evaluate(async ({ url }) => {
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("engen-offline-entries", 3);
        request.onupgradeneeded = () => { request.result.createObjectStore("generations"); };
        request.onsuccess = () => { request.result.close(); resolve(); };
        request.onerror = () => reject(request.error);
      });
      const registration = await navigator.serviceWorker.register("/offline-recovery-worker.js");
      await navigator.serviceWorker.ready;
      const send = (message: object) => new Promise<void>((resolve, reject) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = (event) => event.data.ok ? resolve() : reject(new Error(event.data.error));
        registration.active!.postMessage(message, [channel.port2]);
      });
      await send({ type: "activate-account", accountId: "alice", generation: 0 });
      await send({ type: "warm-entry", accountId: "alice", generation: 0, url, assets: [] });
    }, { url });
    await context.setOffline(true);
    await page.reload();
    expect(await page.locator("p").textContent()).toBe("Entry shell");
    await context.setOffline(false);
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      await new Promise<void>((resolve, reject) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = (event) => event.data.ok ? resolve() : reject(new Error(event.data.error));
        registration.active!.postMessage({ type: "clear-account", accountId: "alice" }, [channel.port2]);
      });
    });
    await context.setOffline(true);
    await expect(page.reload()).rejects.toThrow();
    await context.close();
  }, 30_000);
  it("flushes a second tab before sign-out keeps its edits", async () => {
    const context = await browser.newContext();
    const first = await context.newPage();
    const second = await context.newPage();
    await Promise.all([first.goto(`${base}/fixture`), second.goto(`${base}/fixture`)]);
    await Promise.all([first.evaluate(() => (window as unknown as { startWriter: () => Promise<void> }).startWriter()), second.evaluate(() => (window as unknown as { startWriter: () => Promise<void> }).startWriter())]);
    await second.evaluate(() => (window as unknown as { writeText: (text: string) => void }).writeText("other tab edit"));
    const pending = await first.evaluate(() => (window as unknown as { runSignOut: () => Promise<boolean> }).runSignOut());
    expect(pending).toBe(true);
    expect(await first.evaluate(() => (window as unknown as { readSaved: () => Promise<string> }).readSaved())).toContain("other tab edit");
    await vi.waitFor(async () => expect(await second.evaluate(() => (window as unknown as { signedOut?: boolean }).signedOut)).toBe(true));
    await first.evaluate(() => (window as unknown as { disposeWriter: () => void }).disposeWriter());
    await second.evaluate(() => (window as unknown as { disposeWriter: () => void }).disposeWriter());
    await context.close();
  }, 30_000);

});
