// Lets the game open without a connection once it has been played.
const shelf = "gus";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || !url.href.startsWith(self.registration.scope) || e.request.headers.has("range")) return;
  // The page keeps the big packed files itself. The rest of the build is named after its contents as well.
  if (/\.gz$/.test(url.pathname)) return;
  e.respondWith(/\.(loader\.js|bundle)$/.test(url.pathname) ? lasting(e.request) : latest(e.request));
});

async function lasting(request) {
  const store = await caches.open(shelf), kept = await store.match(request.url);
  if (kept) return kept;
  const fresh = await fetch(request);
  if (fresh.ok) store.put(request.url, fresh.clone()).catch(() => { });
  return fresh;
}

async function latest(request) {
  const store = await caches.open(shelf), name = request.url.split("?")[0];
  try {
    const fresh = await fetch(request);
    if (fresh.ok) store.put(name, fresh.clone()).catch(() => { });
    return fresh;
  } catch (e) {
    const kept = await store.match(name);
    if (kept) return kept;
    throw e;
  }
}
