// 离线可用：网页先开缓存版，后台取新版；音频和文稿由页面存进 xy-audio，这里按 Range 切给播放器。
const CACHE='xy-shell-v5',AUDIO='xy-audio';
const SHELL=['./','./index.html','./manifest.webmanifest','./icon-180.png','./icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL.map(u=>new Request(u,{cache:'reload'})))).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil((async()=>{
  const old=(await caches.keys()).filter(k=>k.startsWith('xy-shell-')&&k!==CACHE);await Promise.all(old.map(k=>caches.delete(k)));await self.clients.claim();
  // 从旧版升级：已经打开的页面还是旧的，直接换成新版
  if(old.length)for(const c of await self.clients.matchAll({type:'window'}))c.navigate(c.url).catch(()=>{})})())});
async function saved(req){
  const hit=await caches.match(req.url.replace(/&local$/,''),{cacheName:AUDIO});if(!hit)return fetch(req);
  const m=/bytes=(\d+)-(\d*)/.exec(req.headers.get('range')||'');if(!m)return hit;
  const b=await hit.blob(),a=+m[1],z=m[2]?Math.min(+m[2],b.size-1):b.size-1;
  return new Response(b.slice(a,z+1),{status:206,headers:{'content-type':'audio/mpeg','accept-ranges':'bytes','content-range':`bytes ${a}-${z}/${b.size}`,'content-length':String(z-a+1)}});
}
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET')return;
  const u=new URL(e.request.url);
  if(u.searchParams.has('r')){if(u.searchParams.has('local')||u.pathname.endsWith('.json'))e.respondWith(saved(e.request));return}
  if(u.origin!==location.origin||u.pathname.includes('/episodes/'))return;
  const root=new URL('./',location).pathname;
  if(u.pathname===root||u.pathname===root+'index.html'){
    e.respondWith(caches.open(CACHE).then(async c=>{
      const old=await c.match('./index.html'),keep=old&&old.clone();
      const net=fetch('./index.html',{cache:'no-store'}).then(async r=>{
        if(r.ok){const txt=await r.clone().text();const prev=keep?await keep.text():null;await c.put('./index.html',r.clone());
          if(prev!==null&&prev!==txt){await new Promise(z=>setTimeout(z,1500));(await self.clients.matchAll()).forEach(x=>x.postMessage('updated'))}}
        return r}).catch(()=>null);
      if(old){e.waitUntil(net);return old}
      return (await net)||new Response('离线，且还没有缓存',{status:503,headers:{'content-type':'text/plain;charset=utf-8'}});
    }));return}
  e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request)));
});
