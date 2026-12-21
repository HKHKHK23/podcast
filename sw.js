// 信源 service worker：离线可用；打开时后台取新版 index.html，变了就通知页面。
const CACHE='xy-shell-v2';
const SHELL=['./','./index.html','./manifest.webmanifest','./icon-180.png','./icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL.map(u=>new Request(u,{cache:'reload'})))).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil((async()=>{
  const old=(await caches.keys()).filter(k=>k.startsWith('xy-shell-')&&k!==CACHE);await Promise.all(old.map(k=>caches.delete(k)));await self.clients.claim();
  // 从旧版升级：已经打开的页面还是旧的，直接换成新版
  if(old.length)for(const c of await self.clients.matchAll({type:'window'}))c.navigate(c.url).catch(()=>{})})())});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin||u.pathname.includes('/episodes/'))return; // 节目由页面存，不经过这里
  const isPage=e.request.mode==='navigate'||u.pathname.endsWith('/')||u.pathname.endsWith('/index.html');
  if(isPage){
    e.respondWith(caches.open(CACHE).then(async c=>{
      const old=await c.match('./index.html');
      const net=fetch('./index.html',{cache:'no-store'}).then(async r=>{
        if(r.ok){const txt=await r.clone().text();const prev=old?await old.clone().text():null;await c.put('./index.html',r.clone());
          if(prev!==null&&prev!==txt){await new Promise(z=>setTimeout(z,1500));const cl=await self.clients.matchAll();cl.forEach(x=>x.postMessage('updated'))}}
        return r}).catch(()=>null);
      if(old){e.waitUntil(net);return old}
      return (await net)||new Response('离线，且还没有缓存',{status:503,headers:{'content-type':'text/plain;charset=utf-8'}});
    }));return}
  e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request)));
});
