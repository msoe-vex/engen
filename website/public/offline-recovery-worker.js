/* Cache only visited entry shells and public Next assets. Notebook data stays in IndexedDB. */
const META = "engen-offline-meta-v1";
const ASSETS = "engen-offline-assets-v1";
const ACCOUNT_KEY = "/__engen_offline_active__";
const accountCache = (id) => `engen-offline-shell-v1:${encodeURIComponent(id)}`;
let operations = Promise.resolve();
const serial = (operation) => {
  const result = operations.then(operation);
  operations = result.catch(() => {});
  return result;
};
const activeAccount = async () => {
  const response = await (await caches.open(META)).match(ACCOUNT_KEY);
  return response ? response.text() : "";
};
const generationFor = (accountId) => new Promise((resolve, reject) => {
  const open = indexedDB.open("engen-offline-entries", 3);
  open.onerror = () => reject(open.error);
  open.onupgradeneeded = () => { open.transaction.abort(); reject(new Error("Offline storage is not initialized")); };
  open.onsuccess = () => {
    const db = open.result;
    const tx = db.transaction("generations", "readonly");
    const request = tx.objectStore("generations").get(accountId);
    tx.oncomplete = () => { db.close(); resolve(request.result ?? 0); };
    tx.onabort = () => { db.close(); reject(tx.error); };
  };
});
const isEntry = (url) => url.origin === self.location.origin && /^\/org\/[^/]+\/notebook\/[^/]+\/entry\/[^/]+\/?$/.test(url.pathname);
const isAsset = (url) => url.origin === self.location.origin && url.pathname.startsWith("/_next/static/");

self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("message", (event) => {
  const message = event.data;
  if (!message || typeof message.accountId !== "string" || !message.accountId) return;
  const result = serial(async () => {
    if ((message.type === "activate-account" || message.type === "warm-entry") && await generationFor(message.accountId) !== message.generation) throw new Error("Offline recovery session ended");
    if (message.type === "activate-account") {
      await (await caches.open(META)).put(ACCOUNT_KEY, new Response(message.accountId));
    } else if (message.type === "clear-account") {
      if (await activeAccount() === message.accountId) await (await caches.open(META)).delete(ACCOUNT_KEY);
      await caches.delete(accountCache(message.accountId));
    } else if (message.type === "warm-entry" && await activeAccount() === message.accountId) {
      const url = new URL(message.url, self.location.origin);
      if (!isEntry(url)) throw new Error("Invalid entry URL");
      const response = await fetch(url.href, { credentials: "same-origin", headers: { accept: "text/html" } });
      if (!response.ok || response.redirected || new URL(response.url).pathname !== url.pathname || !response.headers.get("content-type")?.includes("text/html")) throw new Error("Could not cache entry shell");
      await (await caches.open(accountCache(message.accountId))).put(url.href, response);
      const urls = Array.isArray(message.assets) ? message.assets : [];
      const assets = await caches.open(ASSETS);
      await Promise.all(urls.filter((value) => typeof value === "string" && isAsset(new URL(value, self.location.origin))).map(async (value) => {
        const request = new Request(new URL(value, self.location.origin).href);
        if (!await assets.match(request)) {
          const asset = await fetch(request);
          if (asset.ok) await assets.put(request, asset);
        }
      }));
    }
  });
  event.waitUntil(result.then(() => event.ports[0]?.postMessage({ ok: true }), (error) => event.ports[0]?.postMessage({ ok: false, error: String(error) })));
});
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET") return;
  if (event.request.mode === "navigate" && isEntry(url)) {
    event.respondWith(fetch(event.request).catch(async () => {
      const accountId = await activeAccount();
      const cached = accountId && await (await caches.open(accountCache(accountId))).match(event.request.url);
      return cached || Response.error();
    }));
  } else if (isAsset(url)) {
    event.respondWith((async () => {
      const cache = await caches.open(ASSETS);
      const cached = await cache.match(event.request);
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response.ok) await cache.put(event.request, response.clone()).catch(() => {});
      return response;
    })());
  }
});
