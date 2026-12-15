/* M Study service worker — offline shell + question packs + lecture assets */
const CACHE = "mstudy-v10-2026-12-15";
const PACKS = [
  "./pack-fficm.json",
  "./pack-sce-1.json", "./pack-sce-2.json", "./pack-sce-3.json",
  "./pack-sce-4.json", "./pack-sce-5.json",
  "./pack-self-1.json", "./pack-self-2.json", "./pack-self-3.json"
];
const SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icon.svg", ...PACKS];

/* مفتاح واحد ثابت لكل ملف: من غير query string، عشان التحديث يكتب فوق القديم */
function keyFor(url){
  const u = new URL(url, self.location.href);
  return u.origin + u.pathname;
}
function isPack(path){ return /\/pack-[a-z0-9-]+\.json$/i.test(path) || /\/lectures\/manifest\.json$/i.test(path); }
function isLecture(path){ return /\/lectures\//i.test(path); }

self.addEventListener("install", e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    const failed = [];
    await Promise.all(SHELL.map(async u => {
      try{
        const res = await fetch(new Request(u, {cache:"reload"}));
        if(!res || !res.ok) throw new Error("HTTP " + (res ? res.status : "?"));
        await c.put(keyFor(u), res.clone());
      }catch(err){ failed.push(u + " · " + (err && err.message ? err.message : err)); }
    }));
    if(failed.length){
      console.warn("[sw] precache فشل في " + failed.length + " ملف:", failed);
      self.__precacheFailed = failed;
    }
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

self.addEventListener("message", e => {
  if(e.data && e.data.type === "SKIP_WAITING") self.skipWaiting();
});

async function putCopy(req, res){
  try{
    if(res && res.ok && res.type !== "opaque"){
      const c = await caches.open(CACHE);
      await c.put(keyFor(req.url), res.clone());
    }
  }catch(err){}
  return res;
}

self.addEventListener("fetch", e => {
  const req = e.request;
  const url = new URL(req.url);
  if(url.origin !== location.origin) return;

  /* HEAD: بنجاوب من الكاش، ولو مش موجود بنجيب GET ونحفظه وبنرجّع الهيدرز بس */
  if(req.method === "HEAD"){
    e.respondWith((async () => {
      const key = keyFor(req.url);
      let hit = await caches.match(key);
      if(!hit){
        try{ const res = await fetch(req.url, {method:"GET"}); if(res && res.ok) hit = await putCopy(req, res); }catch(err){}
      }
      if(hit) return new Response(null, {status:200, statusText:"OK", headers:hit.headers});
      return new Response(null, {status:404, statusText:"offline"});
    })());
    return;
  }

  if(req.method !== "GET") return;

  if(req.mode === "navigate"){
    e.respondWith((async () => {
      try{
        const fresh = await fetch(req);
        if(fresh && fresh.ok){ await putCopy({url:keyFor("./index.html")}, fresh.clone()); }
        return fresh;
      }catch(err){
        const hit = await caches.match(keyFor("./index.html")) || await caches.match(keyFor("./"));
        if(hit) return hit;
        throw err;
      }
    })());
    return;
  }

  /* الباكدج: الشبكة الأول ومكتوبة على مفتاح ثابت، فالتحديث بيوصل؛ الكاش لو مفيش نت */
  if(isPack(url.pathname)){
    e.respondWith((async () => {
      try{
        const fresh = await fetch(req, {cache:"no-store"});
        if(fresh && fresh.ok) await putCopy(req, fresh.clone());
        return fresh;
      }catch(err){
        const hit = await caches.match(keyFor(req.url));
        if(hit) return hit;
        throw err;
      }
    })());
    return;
  }

  /* صور وصوت المحاضرات: الكاش الأول وبعدين الشبكة، بمفتاح ثابت */
  if(isLecture(url.pathname)){
    e.respondWith((async () => {
      const hit = await caches.match(keyFor(req.url));
      if(hit) return hit;
      const fresh = await fetch(req);
      if(fresh && fresh.ok) await putCopy(req, fresh.clone());
      return fresh;
    })());
    return;
  }

  e.respondWith((async () => {
    const key = keyFor(req.url);
    const cached = await caches.match(key);
    const network = fetch(req).then(res => putCopy(req, res)).catch(() => null);
    if(cached){ e.waitUntil(network); return cached; }
    const fresh = await network;
    if(fresh) return fresh;
    throw new Error("offline and not cached");
  })());
});
