// 听到哪会不会报给挑内容的人。用法：NODE_PATH=$(npm root -g) node app/at.test.js （要有 ffmpeg）
'use strict';
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), cp = require('child_process'), os = require('os');
const ROOT = path.join(__dirname, '..'), A = path.join(os.tmpdir(), 'at40.mp3'); if (!fs.existsSync(A)) cp.execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=d=40', '-ac', '1', '-ar', '16000', '-b:a', '32k', A]);
const MP3 = fs.readFileSync(A), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
let bad = 0, n = 0; const ok = (c, m) => { n++; if (!c) bad++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const EP = id => ({ id, ext: true, ord: 1, rev: '1', json: 'episodes/ext/none.json', audio: `https://pod.test/${id}.mp3`, show: '科技访谈', title: '节目' + id, date: '2026-12-20', duration: 40 });
const srv = http.createServer((q, r) => {
  let f = path.join(ROOT, q.url.split('?')[0]); if (/[\\/]$/.test(f)) f += 'index.html';
  const j = /shows\.json$/.test(f) ? { v: 1, episodes: [...['e1', 'e2', 'e3', 'e4'].map(EP), { ...EP('e5'), segs: [[10, 20, '一段']] }, { ...EP('e6'), segs: [[10, 20, '一段']] }] } : /episodes\/index\.json$/.test(f) ? { episodes: [] } : /app\/feed\.json$/.test(f) ? { v: 2, date: '2026-12-20', items: [] } : null;
  if (j) { r.writeHead(200, { 'content-type': T['.json'] }); return r.end(JSON.stringify(j)); }
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  let b = fs.readFileSync(f); if (/queue-69\.js$/.test(f)) b = String(b).replace("FORM = { url: '', field: '' }", "FORM = { url: '', field: '' }, X9 = 1").replace('Object.assign(FORM, App.conf.feedback);', "Object.assign(FORM, { url: 'https://form.test/x', field: 'entry.1' });");
  r.writeHead(200, { 'content-type': T[path.extname(f)] || 'text/plain', 'cache-control': 'no-store' }); r.end(b);
});
(async () => {
  await new Promise(z => srv.listen(0, z)); const U = `http://127.0.0.1:${srv.address().port}/app/`, b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--host-resolver-rules=MAP docs.google.com 127.0.0.1'] });
  const open = async (seed, down) => {
    const c = await b.newContext({ viewport: { width: 390, height: 664 }, serviceWorkers: 'block' }), s = { posts: [], down };
    await c.route(/^https:\/\//, r => { const u = r.request().url(); if (/form\.test/.test(u)) { if (s.down) return r.abort(); s.posts.push(JSON.parse(new URLSearchParams(r.request().postData()).get('entry.1'))); return r.fulfill({ status: 200, body: 'ok' }); } if (!/pod\.test/.test(u)) return r.abort(); const m = /bytes=(\d+)-(\d*)/.exec(r.request().headers().range || ''), a = m ? +m[1] : 0, z = m && m[2] ? Math.min(+m[2], MP3.length - 1) : MP3.length - 1; return r.fulfill({ status: m ? 206 : 200, headers: { 'content-type': 'audio/mpeg', 'accept-ranges': 'bytes', ...(m ? { 'content-range': `bytes ${a}-${z}/${MP3.length}` } : {}) }, body: MP3.subarray(a, z + 1) }); });
    await c.addInitScript(x => { if (!localStorage.seeded) { localStorage.seeded = 1; for (const [k, v] of Object.entries(x)) localStorage.setItem(k, JSON.stringify(v)); } }, seed);
    const p = await c.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message)); await p.goto(U); await p.waitForTimeout(5000); return { p, c, s };
  };
  const ats = s => s.posts.flatMap(x => x.e).filter(e => e.a === 'at'), hide = (p, v) => p.evaluate(v => { Object.defineProperty(document, 'visibilityState', { value: v, configurable: true }); Object.defineProperty(document, 'hidden', { value: v === 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, v);
  const T0 = Date.now() - 3 * 864e5, pos = { e1: { t: 21.7, d: 40, done: false }, e2: { t: 0, d: 40, done: true }, e4: { t: 0, d: 40, done: true }, e5: { t: 10.2, d: 40, done: false }, e6: { t: 17, d: 40, done: false } }, hist = { 'ep:e5': T0, 'ep:e6': T0, 'ep:e1': T0, 'ep:e2': T0 + 5 };
  const HK = Object.fromEntries([['app-hist', hist], ['app-pos', pos]]), FB = { 'ep:zz': { like: 1, t: 1 } };
  try {
    { const { p, c, s } = await open({ ...HK, 'app-fb': FB, 'app-fb-id': 'dev1', 'app-fb-n': 7 }), l = ats(s);
      ok(l.length === 3 && l.some(e => e.k === 'ep:e6' && e.v === 17) && l.some(e => e.k === 'ep:e1' && e.v === 21 && e.t === T0) && l.some(e => e.k === 'ep:e2' && e.v === -1 && e.t === T0 + 5), '第一次打开：以前听到一半和听完的都补报，时间是当时的 ' + JSON.stringify(l));
      ok(!l.some(e => e.k === 'ep:e4') && !l.some(e => e.k === 'ep:e3' || e.k === 'ep:e5'), '没点开过的不报，哪怕被标成听完；刚跳到片段开头、没真听的也不报');
      const k = s.posts.length; await p.reload(); await p.waitForTimeout(4600); ok(s.posts.length === k, '没有变化，再打开不重复报');
      await p.evaluate(() => App.ep.start('e3')); await p.waitForTimeout(3500); await p.evaluate(() => App.pauseAudio()); await p.waitForTimeout(300); await hide(p, 'hidden'); await p.waitForTimeout(500);
      const m = ats(s).filter(e => e.k === 'ep:e3'); ok(m.length === 1 && m[0].v >= 1 && m[0].v <= 5, '听几秒、暂停、切走：报一条听到第几秒 ' + JSON.stringify(m)); ok(!p.errs.length, '没有报错 ' + p.errs); await c.close(); }
    { const { p, c, s } = await open(HK); ok(!s.posts.length, '从没评过的人什么都不交'); ok(!await p.evaluate(() => localStorage['app-fb-at']), '也不留待交的记录'); await c.close(); }
    { const { p, c, s } = await open({ ...HK, 'app-fb': FB, 'app-fb-id': 'dev2' }, true);
      for (let i = 0; i < 2; i++) { await hide(p, 'visible'); await p.evaluate(() => App.ep.start('e3')); await p.waitForTimeout(2500); await p.evaluate(() => App.pauseAudio()); await p.waitForTimeout(200); await hide(p, 'hidden'); await p.waitForTimeout(300); }
      s.down = false; await p.evaluate(() => dispatchEvent(new Event('online'))); await p.waitForTimeout(800); const l = ats(s), e1 = l.filter(e => e.k === 'ep:e1'), e3 = l.filter(e => e.k === 'ep:e3');
      ok(e1.length === 1 && e3.length >= 1 && e3.length <= 2, '断网时攒着，联网后补交，不成堆 ' + JSON.stringify(l)); await c.close(); }
    { const { p, c, s } = await open({ ...HK, 'app-fb': FB }), e = s.posts.flatMap(x => x.e); ok(ats(s).length === 3, '第一次交反馈的设备也补报'); await c.close(); }
  } finally { await b.close(); srv.close(); }
  console.log(`${n - bad}/${n}`); process.exit(bad ? 1 : 0);
})();
