// Store public assets only. Role data and tracking links always use the network.
const CACHE='yyc-pwa-v3';
const OFFLINE='/offline.html';

self.addEventListener('install',event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.add(OFFLINE)).then(()=>self.skipWaiting()));
});

self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    const keys=await caches.keys();
    await Promise.all(keys.filter(key=>key!==CACHE &&
      (key.startsWith('yyc-pwa-')||key==='yyc-v1'||key==='yyc-v2')).map(key=>caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch',event=>{
  const request=event.request;
  const url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==self.location.origin||request.headers.has('authorization'))return;
  if(/^\/(?:store\/|driver\/|broker\/)?api(?:\/|$)/.test(url.pathname))return;

  if(request.mode==='navigate'){
    event.respondWith(fetch(request).catch(async()=>{
      const cache=await caches.open(CACHE);
      return await cache.match(OFFLINE)||new Response('YYC is offline. Reconnect and reload.',{status:503});
    }));
    return;
  }

  if(/^\/shared\/(?:css|js|assets|vendor)\//.test(url.pathname)||
    /^\/(?:store|driver|broker)\/(?:main\.js|views\/[^/]+\.js)$/.test(url.pathname)){
    event.respondWith((async()=>{
      const cache=await caches.open(CACHE);
      let response;
      try{response=await fetch(request)}catch{return await cache.match(request)||Response.error()}
      if(response.ok&&response.status===200)await cache.put(request,response.clone()).catch(()=>{});
      return response;
    })());
  }
});
