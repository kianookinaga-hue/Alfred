const CACHE="oye-offline-v1";
const FILES=["/offline.html","/offline.js"];
self.addEventListener("install",event=>event.waitUntil((async()=>{const c=await caches.open(CACHE);await c.addAll(FILES.map(p=>new Request(p,{cache:"reload",credentials:"omit"})));await self.skipWaiting();})()));
self.addEventListener("activate",event=>event.waitUntil(self.clients.claim()));
self.addEventListener("fetch",event=>{const u=new URL(event.request.url);if(event.request.method!=="GET"||u.origin!==self.location.origin||u.search||!FILES.includes(u.pathname))return;event.respondWith((async()=>{const c=await caches.open(CACHE);const hit=await c.match(u.pathname);if(hit)return hit;return fetch(event.request);})());});