// 信源 service worker：离线可用；打开时后台取新版 index.html，变了就通知页面。
const CACHE='xy-shell-v1';
const SHELL=['./','./index.html','./manifest.webmanifest','./icon-180.png','./icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin)return;
  const isPage=e.request.mode==='navigate'||u.pathname.endsWith('/')||u.pathname.endsWith('/index.html');
  if(isPage){
    e.respondWith(caches.open(CACHE).then(async c=>{
      const old=await c.match('./index.html');
      const net=fetch('./index.html',{cache:'no-store'}).then(async r=>{
        if(r.ok){const txt=await r.clone().text();const prev=old?await old.clone().text():null;await c.put('./index.html',r.clone());
          if(prev!==null&&prev!==txt){const cl=await self.clients.matchAll();cl.forEach(x=>x.postMessage('updated'))}}
        return r}).catch(()=>null);
      if(old){e.waitUntil(net);return old}
      return (await net)||new Response('离线，且还没有缓存',{status:503,headers:{'content-type':'text/plain;charset=utf-8'}});
    }));return}
  e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request)));
});
