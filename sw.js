/* M Study service worker — offline shell (atomic) + persistent offline content */
const SHELL_CACHE = "mstudy-shell-v40";
const CONTENT_CACHE = "mstudy-content-v1";
const LEGACY_RE = /^mstudy-v\d/;              /* أسماء الكاش القديمة */
const PACKS = [
  "./pack-fficm.json",
  "./pack-sce-1.json", "./pack-sce-2.json", "./pack-sce-3.json",
  "./pack-sce-4.json", "./pack-sce-5.json",
  "./pack-self-1.json", "./pack-self-2.json", "./pack-self-3.json"
];
const SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icon.svg", "./literata-latin.woff2", ...PACKS];

function keyFor(url){
  const u = new URL(url, self.location.href);
  return u.origin + u.pathname;
}
function isPack(path){ return /\/pack-[a-z0-9-]+\.json$/i.test(path) || /\/lectures\/(manifest|timings)\.json$/i.test(path); }
function isLecture(path){ return /\/lectures\//i.test(path); }
function isMap(path){ return /\/irwin\//i.test(path); }
function isContent(path){ return isLecture(path) || isMap(path); }
function isAudio(path){ return /\.(ogg|mp3|m4a|opus|wav|aac)$/i.test(path); }

async function post(msg){
  try{
    const list = await self.clients.matchAll({type:"window", includeUncontrolled:true});
    for(const c of list){ try{ c.postMessage(msg); }catch(e){} }
  }catch(e){}
}

/* ============ تثبيت ذرّي: لو أي ملف أساسي فشل، النسخة الجديدة ما تتفعّلش ============ */
self.addEventListener("install", e => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL_CACHE);
    const failed = [];
    await Promise.all(SHELL.map(async u => {
      try{
        const res = await fetch(new Request(u, {cache:"reload"}));
        if(!res || !res.ok) throw new Error("HTTP " + (res ? res.status : "?"));
        await c.put(keyFor(u), res.clone());
      }catch(err){ failed.push(u + " · " + (err && err.message ? err.message : err)); }
    }));
    if(failed.length){
      /* نمسح اللي اتحمّل ناقص، ونفشل التثبيت — النسخة القديمة تفضل شغالة */
      try{ await caches.delete(SHELL_CACHE); }catch(err){}
      throw new Error("[sw] precache فشل في " + failed.length + " ملف: " + failed.join(" | "));
    }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    /* ننقل المحاضرات/الخرايط المخزّنة في الكاش القديم للكاش الدائم قبل الحذف */
    try{
      const keys = await caches.keys();
      const dest = await caches.open(CONTENT_CACHE);
      for(const k of keys){
        if(!LEGACY_RE.test(k)) continue;
        const src = await caches.open(k);
        const reqs = await src.keys();
        for(const r of reqs){
          const p = new URL(r.url).pathname;
          if(!isContent(p)) continue;
          try{
            const hit = await src.match(r);
            if(hit && hit.ok) await dest.put(keyFor(r.url), hit.clone());
          }catch(err){}
        }
      }
    }catch(err){}
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== SHELL_CACHE && k !== CONTENT_CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
    await post({type:"mstudy-sw-ready", shell:SHELL_CACHE});
  })());
});

/* ===================== التحميل للأوفلاين ===================== */
async function offlineList(){
  const c = await caches.open(CONTENT_CACHE);
  const reqs = await c.keys();
  const urls = reqs.map(r => new URL(r.url).pathname).filter(p => isContent(p));
  let bytes = 0;
  for(const r of reqs){
    try{ const hit = await c.match(r); if(hit){ const b = await hit.clone().blob(); bytes += b.size; } }catch(e){}
  }
  return {urls, bytes};
}
async function offlineGet(urls, group){
  const c = await caches.open(CONTENT_CACHE);
  let done = 0, bytes = 0; const failed = [];
  for(const u of urls){
    try{
      const res = await fetch(new Request(u, {cache:"reload"}));
      if(!res || !res.ok || res.status === 206) throw new Error("HTTP " + (res ? res.status : "?"));
      const b = await res.clone().blob();
      await c.put(keyFor(u), res);
      bytes += b.size;
    }catch(err){ failed.push(u); }
    done++;
    await post({type:"mstudy-offline-progress", group:group||"", done, total:urls.length, bytes, failed:failed.length});
  }
  await post({type:"mstudy-offline-done", group:group||"", done, total:urls.length, bytes, failed});
  return {done, total:urls.length, bytes, failed};
}
async function offlineDel(urls){
  const c = await caches.open(CONTENT_CACHE);
  let n = 0;
  for(const u of (urls||[])){
    try{ if(await c.delete(keyFor(u))) n++; }catch(e){}
  }
  return {deleted:n};
}

self.addEventListener("message", e => {
  const d = e.data || {};
  if(d.type === "SKIP_WAITING") self.skipWaiting();
  if(d.type === "mstudy-check"){
    maybeNotify(!!d.force).then(ok => { try{ if(e.source) e.source.postMessage({type:"mstudy-check-done", shown:!!ok}); }catch(err){} });
  }
  if(d.type === "mstudy-offline-list"){
    e.waitUntil((async () => { const r = await offlineList(); try{ if(e.source) e.source.postMessage(Object.assign({type:"mstudy-offline-list-done", id:d.id}, r)); }catch(err){} })());
  }
  if(d.type === "mstudy-offline-get"){
    e.waitUntil(offlineGet(d.urls||[], d.group));
  }
  if(d.type === "mstudy-offline-del"){
    e.waitUntil((async () => { const r = await offlineDel(d.urls||[]); const l = await offlineList();
      try{ if(e.source) e.source.postMessage(Object.assign({type:"mstudy-offline-del-done", id:d.id, bytes:l.bytes}, r)); }catch(err){} })());
  }
  if(d.type === "mstudy-offline-clear"){
    e.waitUntil((async () => { try{ await caches.delete(CONTENT_CACHE); }catch(err){}
      try{ if(e.source) e.source.postMessage({type:"mstudy-offline-del-done", id:d.id, bytes:0, deleted:-1}); }catch(err){} })());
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
  if(!force && (q + c) <= 0) return false;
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

/* ===================== شبكة ===================== */
async function putContent(req, res){
  try{
    if(res && res.ok && res.status !== 206 && res.type !== "opaque"){
      const c = await caches.open(CONTENT_CACHE);
      await c.put(keyFor(req.url), res.clone());
    }
  }catch(err){}
  return res;
}
async function putShell(req, res){
  try{
    if(res && res.ok && res.type !== "opaque"){
      const c = await caches.open(SHELL_CACHE);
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
        let body = null, meta = null;
        if(file && typeof file === "object" && "size" in file){
          /* الملف بيتخزن كـbytes زي ما هو — من غير ما نحوّله نص في الـservice worker */
          body = file;
          meta = {name:file.name||"", type:file.type||"", size:file.size||0};
        } else {
          /* بعض التطبيقات بتبعت الـJSON كنص مش كملف */
          const tx = fd.get("text") || fd.get("url") || "";
          if(typeof tx === "string" && tx.trim().charAt(0) === "{"){
            body = new Blob([tx], {type:"application/json"});
            meta = {name:"shared-text.json", type:"application/json", size:tx.length, text:true};
          }
        }
        if(body){
          const c = await caches.open(SHARE_CACHE);
          await c.put(new Request(new URL("./" + SHARE_KEY, self.registration.scope).href),
                      new Response(body, {headers:{"Content-Type":"application/json"}}));
          await c.put(new Request(new URL("./__shared_meta", self.registration.scope).href),
                      new Response(JSON.stringify(meta), {headers:{"Content-Type":"application/json"}}));
        }
      }catch(err){}
      return Response.redirect(new URL("./index.html#/cases?shared=1", self.registration.scope).href, 303);
    })());
    return;
  }

  /* HEAD: من الكاش، ولو مش موجود نجيب GET ونحفظه */
  if(req.method === "HEAD"){
    e.respondWith((async () => {
      const key = keyFor(req.url);
      let hit = await caches.match(key);
      if(!hit){
        try{
          const res = await fetch(req.url, {method:"GET"});
          if(res && res.ok) hit = isContent(url.pathname) ? await putContent(req, res) : await putShell(req, res);
        }catch(err){}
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
        if(fresh && fresh.ok){ await putShell({url:keyFor("./index.html")}, fresh.clone()); }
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

  /* الباكدج: الشبكة الأول (عشان التحديث يوصل)، والكاش لو مفيش نت */
  if(isPack(url.pathname)){
    e.respondWith((async () => {
      try{
        const fresh = await fetch(req, {cache:"no-store"});
        if(fresh && fresh.ok) await putShell(req, fresh.clone());
        return fresh;
      }catch(err){
        const hit = await caches.match(keyFor(req.url));
        if(hit) return hit;
        throw err;
      }
    })());
    return;
  }

  /* محتوى أوفلاين (محاضرات/خرايط): من كاش المحتوى الدائم، والصوت كاش-أولاً، والصور كاش + تحديث في الخلفية */
  if(isContent(url.pathname)){
    e.respondWith((async () => {
      const key = keyFor(req.url);
      const hit = await caches.match(key);
      if(hit){
        if(!isAudio(url.pathname)){
          const bg = fetch(req).then(res => putContent(req, res)).catch(() => null);
          e.waitUntil(bg);
        }
        return hit;
      }
      const fresh = await fetch(req);
      return putContent(req, fresh);
    })());
    return;
  }

  /* الباقي: كاش أولاً + تحديث في الخلفية */
  e.respondWith((async () => {
    const key = keyFor(req.url);
    const cached = await caches.match(key);
    const network = fetch(req).then(res => putShell(req, res)).catch(() => null);
    if(cached){ e.waitUntil(network); return cached; }
    const fresh = await network;
    if(fresh) return fresh;
    throw new Error("offline and not cached");
  })());
});
