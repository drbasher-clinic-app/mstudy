/* M Study service worker — offline shell + question packs */
const CACHE = "mstudy-v5-2026-12-15";
const PACKS = [
  "./pack-fficm.json",
  "./pack-sce-1.json", "./pack-sce-2.json", "./pack-sce-3.json",
  "./pack-sce-4.json", "./pack-sce-5.json",
  "./pack-self-1.json", "./pack-self-2.json", "./pack-self-3.json"
];
const SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icon.svg", ...PACKS];

self.addEventListener("install", e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(SHELL.map(u => c.add(new Request(u, {cache:"reload"})).catch(() => null)));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  if (req.mode === "navigate") {
    e.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        const c = await caches.open(CACHE); c.put("./index.html", fresh.clone());
        return fresh;
      } catch (err) {
        const hit = await caches.match("./index.html", {ignoreSearch:true}) || await caches.match("./");
        if (hit) return hit;
        throw err;
      }
    })());
    return;
  }

  e.respondWith((async () => {
    const cached = await caches.match(req, {ignoreSearch:true});
    const network = fetch(req).then(res => {
      if (res && res.ok) caches.open(CACHE).then(c => c.put(req, res.clone())).catch(()=>{});
      return res;
    }).catch(() => null);
    if (cached) { network; return cached; }
    const fresh = await network;
    if (fresh) return fresh;
    throw new Error("offline and not cached");
  })());
});
