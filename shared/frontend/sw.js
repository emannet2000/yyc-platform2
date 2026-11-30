// Each release has its own complete app shell. Personal API data is never cached here.
const CACHE='yyc-__APP_VERSION__';
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const response=await fetch('/offline-assets.json',{cache:'no-store'});if(!response.ok)throw new Error('Offline asset list unavailable');
 const assets=await response.json();const cache=await caches.open(CACHE);await cache.addAll(assets);
})()));
self.addEventListener('message',event=>{if(event.data?.type==='SKIP_WAITING')self.skipWaiting()});
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const key of await caches.keys())if(key.startsWith('yyc-')&&key!==CACHE)await caches.delete(key);
 await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url);
 if(event.request.method!=='GET'||url.origin!==location.origin||url.pathname==='/api'||url.pathname.startsWith('/api/')||url.pathname.startsWith('/t/'))return;
 event.respondWith((async()=>{
  const cache=await caches.open(CACHE);
  const hit=await cache.match(event.request);if(hit)return hit;
  try{return await fetch(event.request)}catch{return event.request.mode==='navigate'?(await cache.match('/'))||Response.error():Response.error()}
 })());
});
