/* M Study service worker — offline shell + question packs + lecture assets */
const CACHE = "mstudy-v32-2026-12-21";
const PACKS = [
  "./pack-fficm.json",
  "./pack-sce-1.json", "./pack-sce-2.json", "./pack-sce-3.json",
  "./pack-sce-4.json", "./pack-sce-5.json",
  "./pack-self-1.json", "./pack-self-2.json", "./pack-self-3.json"
];
const SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icon.svg", "./literata-latin.woff2", ...PACKS];

/* مفتاح واحد ثابت لكل ملف: من غير query string، عشان التحديث يكتب فوق القديم */
function keyFor(url){
  const u = new URL(url, self.location.href);
  return u.origin + u.pathname;
}
function isPack(path){ return /\/pack-[a-z0-9-]+\.json$/i.test(path) || /\/lectures\/(manifest|timings)\.json$/i.test(path); }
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
  if(e.data && e.data.type === "mstudy-check"){
    maybeNotify(!!e.data.force).then(ok => { try{ if(e.source) e.source.postMessage({type:"mstudy-check-done", shown:!!ok}); }catch(err){} });
  }
});
/* ===================== إشعار المذاكرة (محلي، من غير سيرفر) ===================== */
const META_DB = "mstudy-meta";
function metaRead(){
  return new Promise(res => {
    let done = false;
    const finish = v => { if(!done){ done = true; res(v); } };
    try{
      const r = indexedDB.open(META_DB, 1);
      r.onupgradeneeded = () => { const d = r.result; if(!d.objectStoreNames.contains("kv")) d.createObjectStore("kv"); };
      r.onsuccess = () => {
        const db = r.result;
        if(!db.objectStoreNames.contains("kv")){ db.close(); return finish(null); }
        try{
          const q = db.transaction("kv","readonly").objectStore("kv").get("summary");
          q.onsuccess = () => finish(q.result || null);
          q.onerror = () => finish(null);
        }catch(e){ finish(null); }
      };
      r.onerror = () => finish(null);
    }catch(e){ finish(null); }
  });
}
async function maybeNotify(force){
  const s = await metaRead();
  if(!s) return false;
  const q = Math.max(0, (s.due|0) + (s.fresh|0));
  const c = Math.max(0, s.casesLeft|0);
  if(!force && (q + c) <= 0) return false;          /* مفيش حاجة مستنية → مفيش إشعار */
  const parts = [];
  if(q > 0) parts.push(q + " سؤال مستني");
  if(c > 0) parts.push(c + " حالة لسه" + (s.section ? " · " + s.section : ""));
  if(!parts.length) parts.push("افتح واعمل جلسة سريعة");
  await self.registration.showNotification("وقت المذاكرة", {
    body: parts.join(" · "),
    tag: "mstudy-due",
    renotify: false,
    icon: "./icon.svg",
    badge: "./icon.svg",
    lang: "ar",
    dir: "rtl",
    data: { url: "./#/questions" }
  });
  return true;
}
self.addEventListener("periodicsync", e => {
  if(e.tag === "mstudy-due") e.waitUntil(maybeNotify());
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const scope = self.registration.scope;
  const target = new URL("./#/questions", scope).href;
  e.waitUntil((async () => {
    const list = await clients.matchAll({ type:"window", includeUncontrolled:true });
    for(const c of list){
      if(c.url && c.url.indexOf(scope) === 0){
        try{ await c.focus(); }catch(err){}
        try{ if("navigate" in c) await c.navigate(target); }catch(err){}
        return;
      }
    }
    await clients.openWindow(target);
  })());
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

const SHARE_CACHE = "mstudy-share";
const SHARE_KEY = "__shared_pack";

self.addEventListener("fetch", e => {
  const req = e.request;
  const url = new URL(req.url);
  if(url.origin !== location.origin) return;

  /* ===== استقبال مشاركة ملف من تطبيق تاني (Web Share Target) ===== */
  if(req.method === "POST" && url.pathname.indexOf("/share-target") >= 0){
    e.respondWith((async () => {
      try{
        const fd = await req.formData();
        let file = fd.get("pack");
        if(!file || typeof file === "string"){
          for(const v of fd.values()){ if(v && typeof v === "object" && "size" in v){ file = v; break; } }
        }
        if(file && typeof file === "object" && "text" in file){
          const txt = await file.text();
          const c = await caches.open(SHARE_CACHE);
          await c.put(new Request(new URL("./" + SHARE_KEY, self.registration.scope).href),
                      new Response(txt, {headers:{"Content-Type":"application/json"}}));
        }
      }catch(err){}
      return Response.redirect(new URL("./index.html#/cases?shared=1", self.registration.scope).href, 303);
    })());
    return;
  }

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

  /* صوت سلسلة ECG: بيتخزن في IndexedDB جوه التطبيق — مفيش كاش هنا خالص */
  if(/\/ecg\//i.test(url.pathname)){ return; }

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
