/* 断网能打开：网页文件先问网上，3 秒没回就用上次存的；播客从 app-audio 里取，按 Range 切给播放器。
   只管 app/ 这一层，不碰上一层的 ../sw.js 和它的缓存。发新版时与 index.html 同步改 VER；
   同版本号返修时改 REV 让浏览器识别 sw.js 字节变化，触发重新 install 并绕过 HTTP 缓存整套原子刷新 app-shell。 */
const VER = '6.9', REV = '6.9';
const SHELL = 'app-shell', AUDIO = 'app-audio';
const JS = ['config.js', 'shell-69.js', 'art-69.js', 'listen-69.js', 'watch-69.js', 'queue-69.js'].map(f => `${f}?r=${VER}`);
const FILES = ['./', ...JS, 'picks2.json', 'one.json', 'icon-180.png'];

/* 先把新的一套全部拉下来再一起写进 app-shell；中途断网绝不覆盖旧的一套 */
self.addEventListener('install', e => e.waitUntil((async () => {
  const root = new URL('./', location);
  const pairs = await Promise.all(FILES.map(async u => {
    const url = new URL(u, root).href;
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error('install ' + REV + ' ' + u + ' ' + r.status);
    const body = await r.arrayBuffer();
    return [url, new Response(body, { status: r.status, statusText: r.statusText, headers: r.headers })];
  }));
  const c = await caches.open(SHELL);
  /* 网页放最后写：前面有一个没存下，旧网页和旧程序还是配套的，断网照样能开 */
  const [page, ...rest] = pairs;
  await Promise.all(rest.map(([url, r]) => c.put(url, r)));
  await c.put(...page);
  await self.skipWaiting();
})()));

/* 只有新的一套全部存好并启用后，才删掉 app-shell 里版本号不同的旧文件 */
self.addEventListener('activate', e => e.waitUntil((async () => {
  const root = new URL('./', location);
  const keep = new Set(FILES.map(u => new URL(u, root).href));
  const c = await caches.open(SHELL);
  for (const k of await c.keys()) if (!keep.has(k.url)) await c.delete(k);
  await self.clients.claim();
})()));

async function saved(req) {
  const u = new URL(req.url); u.searchParams.delete('local');
  const c = await caches.open(AUDIO), hit = await c.match(u.href);
  if (!hit) return fetch(req);
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.get('range') || ''); if (!m) return hit;
  const b = await hit.blob(), a = +m[1], z = m[2] ? Math.min(+m[2], b.size - 1) : b.size - 1;
  if (a >= b.size) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${b.size}` } });
  return new Response(b.slice(a, z + 1), { status: 206, headers: { 'content-type': 'audio/mpeg', 'accept-ranges': 'bytes', 'content-range': `bytes ${a}-${z}/${b.size}`, 'content-length': String(z - a + 1) } });
}

async function shell(e, key, isHtml) {
  const c = await caches.open(SHELL), old = await c.match(key);
  const net = fetch(key, { cache: 'no-store' }).then(async r => {
    if (r.ok) {
      if (isHtml) {
        const txt = await r.clone().text();
        if (txt.includes(`shell-69.js?r=${VER}`)) await c.put(key, r.clone());
      } else {
        await c.put(key, r.clone());
      }
    }
    return r;
  });
  e.waitUntil(net.catch(() => {}));
  if (!old) return net;
  return Promise.race([net.then(r => (r.ok ? r : old), () => old), new Promise(z => setTimeout(() => z(old), 3000))]);
}

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url), root = new URL('./', location);
  if (u.origin !== location.origin) return;
  const rel = u.pathname.slice(root.pathname.length) + u.search;
  if (u.pathname === root.pathname || u.pathname === root.pathname + 'index.html') return e.respondWith(shell(e, root.href, true));
  if (u.pathname.startsWith(root.pathname) && FILES.includes(rel)) return e.respondWith(shell(e, u.origin + u.pathname + u.search, false));
  if (u.searchParams.has('r')) { if (u.searchParams.has('local') || u.pathname.endsWith('.json')) e.respondWith(saved(e.request)); return; }
});
