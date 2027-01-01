// 6.4 修的几处：同一集推新的一段、评一段不带走别的段、手机存满、换编号、撤掉又放回来、更正。用法：NODE_PATH=$(npm root -g) node app/fixes.test.js （要有 ffmpeg；SHOTS=截图目录）
'use strict';
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), cp = require('child_process');
const ROOT = path.join(__dirname, '..'), OUT = process.env.SHOTS || path.join(require('os').tmpdir(), 'fixshots'); fs.mkdirSync(OUT, { recursive: true });
let total = 0, bad = 0; const ok = (c, m) => { total++; if (!c) bad++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const make = (n, a) => { const f = path.join(OUT, n); if (!fs.existsSync(f)) cp.execFileSync('ffmpeg', ['-v', 'error', '-y', ...a, f]); return fs.readFileSync(f); };
const MP4 = make('v6.mp4', ['-f', 'lavfi', '-i', 'testsrc=s=320x180:r=10:d=6', '-f', 'lavfi', '-i', 'sine=d=6', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus', '-movflags', '+faststart']);
const MP3 = make('a6.mp3', ['-f', 'lavfi', '-i', 'sine=d=6', '-ac', '1', '-ar', '16000', '-b:a', '32k']);
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
const day = n => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(Date.now() + n * 864e5);
const ONE = '一句话说清这条讲了什么，二十来个字就够了', MORE = ['它讲了三件事，这里稍微详细一点。', '写作业时能用上。', '原始论文，可信。'];
const X = (id, o) => ({ id, zone: '图文', topic: '科技访谈', pub: '2026-12-21', title: '标题' + id, by: '来源' + id, lang: '英文', text: ['旧的说明。'], why: '旧的用处。', url: 'https://example.com/' + id, zh: ['结论：一句。', '要点一。'], one: ONE, more: MORE, ...o });
const YT = 'https://www.youtube.com/watch?v=h_eoe--f5Jk', SEG = [[1, 2, '甲段'], [3, 4, '乙段']];
const EP = (id, o) => ({ id, ext: true, ord: 1, rev: '1', json: 'episodes/ext/none.json', audio: `https://pod.test/${id}.mp3`, show: '科技访谈', title: '节目' + id, date: '2026-12-20', duration: 6, ...o });
let on = 't', picks = null, feed, eps = [EP('e1', { one: ONE, more: MORE }), EP('e2'), EP('e3')], ones, form = '';
const srv = http.createServer((q, r) => {
  let f = path.join(ROOT, q.url.split('?')[0]); if (/[\\/]$/.test(f)) f += 'index.html';
  const j = /app\/feed\.json$/.test(f) ? feed : /app\/one\.json$/.test(f) ? ones : /shows\.json$/.test(f) ? { v: 1, episodes: eps } : /episodes\/index\.json$/.test(f) ? { episodes: [] } : /picks2\.json$/.test(f) && picks ? picks : /picks2\.json$/.test(f) ? { v: 1, items: [{ url: 'https://film.test/two.mp4', title: '片单一', dur: 6, topic: '审美' }, { url: YT, title: '片单二', dur: 900, topic: '审美', segs: SEG }, { url: 'https://film.test/three.mp4', title: '片单三', dur: 6, topic: '审美' }, { url: 'https://www.youtube.com/watch?v=ccccccccccc', title: '片单四', dur: 600, topic: '审美' }] } : null;
  if (j) { r.writeHead(200, { 'content-type': T['.json'] }); return r.end(JSON.stringify(j)); }
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  let b = fs.readFileSync(f); if (form && /queue-69\.js$/.test(f)) b = String(b).replace("FORM = { url: '', field: '' }", `FORM = { url: '${form}', field: 'entry.1' }`);
  r.writeHead(200, { 'content-type': T[path.extname(f)] || 'text/plain', 'cache-control': 'no-store' }); r.end(b);
});
const serve = (buf, type) => r => { const m = /bytes=(\d+)-(\d*)/.exec(r.request().headers().range || ''), h = { 'content-type': type, 'accept-ranges': 'bytes' }; if (!m) return r.fulfill({ status: 200, headers: h, body: buf }); const a = +m[1], z = Math.min(m[2] ? +m[2] : buf.length - 1, buf.length - 1); return r.fulfill({ status: 206, headers: { ...h, 'content-range': `bytes ${a}-${z}/${buf.length}` }, body: buf.subarray(a, z + 1) }); };
(async () => {
  await new Promise(z => srv.listen(0, z)); const U = `http://127.0.0.1:${srv.address().port}/app/`, b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const go = async p => { await p.tap('#tab-' + on); await p.waitForTimeout(150); if (on === 'p' && await p.locator('.tp', { hasText: '科技访谈' }).count()) { await p.locator('.tp', { hasText: '科技访谈' }).tap(); await p.waitForTimeout(250); } }; /* 播客在主题里 */
  const open = async (o = {}) => {
    const c = await b.newContext({ viewport: { width: o.w || 390, height: o.h || 664 }, hasTouch: true, isMobile: true, colorScheme: o.light ? 'light' : 'dark', serviceWorkers: 'block' }), sent = { posts: [], tries: 0, down: !!o.down, all: [] };
    await c.route(/^https:\/\//, r => { const u = r.request().url(); sent.all.push(u); if (/form\.test/.test(u)) { sent.tries++; if (sent.down) return r.abort(); sent.posts.push(JSON.parse(new URLSearchParams(r.request().postData()).get('entry.1'))); return r.fulfill({ status: 200, body: 'ok' }); } return /pod\.test/.test(u) ? serve(MP3, 'audio/mpeg')(r) : /film\.test/.test(u) ? serve(MP4, 'video/mp4')(r) : r.abort(); });
    await c.addInitScript(s => { if (!localStorage.seeded) { localStorage.seeded = 1; for (const [k, v] of Object.entries(s || {})) localStorage.setItem(k, JSON.stringify(v)); } window.OPENED = []; window.open = u => { OPENED.push(u); return null; }; }, o.seed);
    const p = await c.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message)); p.setDefaultTimeout(8000); await p.goto(U); await p.waitForTimeout(700); await go(p); return { p, c, sent };
  };
  const row = (p, id) => p.locator(`#pg .nt1[data-id="${id}"]`), ids = p => p.$$eval('#pg .nt1', e => e.map(x => x.dataset.id).join()), get = (p, k) => p.evaluate(k => JSON.parse(localStorage['app-' + k] || 'null'), k), shot = (p, n) => p.screenshot({ path: path.join(OUT, n + '.png') });
  const toast = (p, t) => p.locator('#toast button', { hasText: new RegExp(`^${t}$`) }), words = async p => (await p.$$eval('#toast button', e => e.map(x => x.textContent))).join();
  const names = p => p.$$eval('#pg .nt1 b', e => e.map(x => x.textContent.trim()).join()), fb = (p, r, t) => r.locator('.fb button', { hasText: new RegExp(`^${t}$`) }).tap();
  const swipe = async (p, c, r) => { if (await r.locator('.mo').count()) await r.locator('.tx9').tap(); await p.waitForTimeout(700); await r.locator('.tx9').scrollIntoViewIfNeeded(); const e = await r.boundingBox(), s = await c.newCDPSession(p), y = e.y + 30, x = e.x + e.width - 80, T = (type, a) => s.send('Input.dispatchTouchEvent', { type, touchPoints: a == null ? [] : [{ x: a, y }] }); await T('touchStart', x); for (let i = 1; i <= 8; i++) { await T('touchMove', x - 25 * i); await p.waitForTimeout(12); } await T('touchEnd'); await p.waitForTimeout(1200); };
  const topic = async (p, t, name) => { await p.tap('#tab-' + t); await p.waitForTimeout(150); if (await p.locator('#bar .bk').count()) return; await p.locator('.tp', { hasText: name }).tap(); await p.waitForTimeout(250); };
  const past = async p => { if (await p.locator('#bar .bk').count()) { await p.tap('.bk'); await p.waitForTimeout(300); } await p.tap('.bar [data-a=hist]'); await p.waitForTimeout(250); if (await p.locator('[data-h=off]').count()) await p.tap('[data-h=off]'); const h = await p.$$eval('#sheet .nt1', e => e.map(x => x.querySelector('b').textContent + '|' + x.querySelector('small').textContent)); await p.goBack(); await p.waitForTimeout(250); return h.join('；'); };
  try {
    /* 三页各放各的：考视频、播客时，陪衬的那条 a0 也用同一类，都在那一页上看 */
    const again = async p => { await p.reload(); await p.waitForTimeout(900); await go(p); }, feedIs = (...l) => { const m = l[0].media; on = m === '视频' ? 'v' : m === '播客' ? 'p' : 't'; feed = { v: 2, date: day(0), items: l.map(x => m ? { ...x, media: m } : x) }; }, A = [[0, 1, '旧的一段']], B = [[3, 4, '新的一段']];
    const pod = (id, segs) => X(id, { media: '播客', ep: 'e1', dur: 6, zh: [], url: '', segs }), yt = (id, segs) => X(id, { media: '视频', zh: [], url: YT, dur: 900, segs }), end = p => p.waitForFunction(() => JSON.parse(localStorage['app-pos'] || '{}').e1?.done, null, { timeout: 15000 });
    ones = { v: 1, items: {} };
    { /* 同一集：听完一段，换编号推另一段 */
      eps = [EP('e1', { segs: A })]; feedIs(pod('p1', A), X('a0')); const { p, c } = await open(); await row(p, 'e1').locator('.in').tap(); await end(p); await again(p); ok(await ids(p) === 'a0', '听完这一段就收走 ' + await ids(p));
      eps = [EP('e1', { segs: B })]; feedIs(pod('p2', B), X('a0')); await again(p); await again(p); ok(await ids(p) === 'p2,a0' && !(await get(p, 'today-seen'))?.p2, '同一集没听过的新一段照样出现 ' + await ids(p));
      feedIs(pod('p1b', A), X('a0')); await again(p); ok(await ids(p) === 'a0', '听过的那段换了编号不出现 ' + await ids(p));
      feedIs(pod('p2', B), X('a0')); await again(p); await row(p, 'p2').locator('.in').tap(); await p.waitForTimeout(1500); await end(p); await again(p); ok(await ids(p) === 'a0', '新的一段听完也收走 ' + await ids(p));
      feedIs(pod('p3', A), pod('p4', B), pod('p5', [[5, 5.8, '又一段']]), X('a0')); eps = [EP('e1', { segs: [[5, 5.8, '又一段']] })]; await again(p); ok(await ids(p) === 'p5,a0', '听过的两段都记着，没听过的第三段出现 ' + await ids(p) + JSON.stringify((await get(p, 'off'))['ep:e1'])); ok(!p.errs.length, '0 报错 ' + p.errs); await c.close(); }
    { /* 整集听完的，推哪一段都不出现 */
      eps = [EP('e1', { segs: A })]; feedIs(pod('p1', A), X('a0')); const { p, c } = await open({ seed: { 'app-pos': { e1: { t: 5, d: 6, hit: [], all: 1 } } } }); await p.evaluate(() => App.ep.start('e1')); await end(p); await again(p); eps = [EP('e1', { segs: B })]; feedIs(pod('p2', B), X('a0')); await again(p); ok(await ids(p) === 'a0', '整集听完的，它的片段不再推 ' + await ids(p)); await c.close(); }
    { /* 评一段不带走同一视频的别的段；撤回能回来 */
      eps = [EP('e2')]; feedIs(yt('y1', [[100, 200, '甲']]), yt('y2', [[400, 500, '乙']]), X('a0')); const { p, c } = await open(); await row(p, 'y1').locator('.tx9').tap(); await p.waitForTimeout(300); await fb(p, row(p, 'y1'), '喜欢'); await p.waitForTimeout(400); ok(await ids(p) === 'y2,a0', '评了甲段，乙段还在 ' + await ids(p));
      await toast(p, '撤回').tap(); await p.waitForTimeout(400); ok(await ids(p) === 'y1,y2,a0', '撤回后原样 ' + await ids(p)); await fb(p, row(p, 'y1'), '没用'); await p.waitForTimeout(300); feedIs(yt('y1b', [[100, 200, '甲']]), yt('y3', [[600, 700, '丙']]), X('a0')); await again(p); ok(await ids(p) === 'y3,a0', '甲段换编号不出现，新推的丙段出现 ' + await ids(p)); await c.close(); }
    { /* 两段只去过一段，换编号只推去过的那段 */
      feedIs(yt('z', [[100, 200, '甲'], [300, 400, '乙']]), X('a0')); const { p, c } = await open(); await row(p, 'z').locator('.in').tap(); await p.waitForTimeout(500); ok(await ids(p) === 'z,a0', '还有一段没去，留着'); feedIs(yt('z1', [[100, 200, '甲']]), yt('z2', [[300, 400, '乙']]), X('a0')); await again(p); ok(await ids(p) === 'z2,a0', '去过的那段不再推，没去过的出现 ' + await ids(p)); await c.close(); }
    { /* 滑过、又从「看过」点开的文章，换编号 */
      const old = { b0: { ...X('b0', { url: 'https://example.com/same' }), at: Date.now() - 2 * 864e5, lapsed: true, past: true }, b9: { ...X('b9', { url: 'https://example.com/nine' }), at: Date.now() - 2 * 864e5, lapsed: true, past: true } };
      feedIs(X('b1', { url: 'https://example.com/same?utm_source=x' }), X('b8', { url: 'https://example.com/nine' }), X('a0')); const { p, c } = await open({ seed: { 'app-today-seen': old, 'app-today-open': { b0: Date.now() - 864e5 } } }); ok(await ids(p) === 'b8,a0', '点开读过的换编号不出现，只滑过没读的照旧出现 ' + await ids(p)); await c.close(); }
    { /* 手机存满 */
      feedIs(...Array.from({ length: 6 }, (_, i) => X('a' + i))); const old = Object.fromEntries(Array.from({ length: 200 }, (_, i) => ['o' + i, { ...X('o' + i, { zh: undefined, more: ['长'.repeat(200), '', ''] }), at: Date.now() - (i + 1) * 36e5, read: 1 }]));
      const fill = p => p.evaluate(() => { let s = 'x'.repeat(1 << 20), n = 0; while (s.length) { try { localStorage.setItem('fill' + n++, s); } catch (e) { s = s.slice(s.length >> 1 || 1); } } });
      const { p, c } = await open({ seed: { 'app-today-seen': old } }); await fill(p); await row(p, 'a0').locator('.tx9').tap(); await p.waitForTimeout(300); await fb(p, row(p, 'a0'), '喜欢'); await p.waitForTimeout(300); await swipe(p, c, row(p, 'a1')); await p.waitForTimeout(500); await again(p);
      ok(!/a0|a1/.test(await ids(p)) && (await get(p, 'fb'))['a:a0'].like === 1, '存满时评过、收走的，重开还记着 ' + await ids(p)); const s = await get(p, 'today-seen'); ok(Object.keys(s).length === 202 && s.o199.title && s.o199.url && !s.o199.more?.some(Boolean), `看过的 ${Object.keys(s).length} 条一条没少，早的只留标题和网址`);
      for (let i = 0; i < 3; i++) { await fill(p); await row(p, 'a' + (i + 2)).locator('.tx9').tap(); await p.waitForTimeout(300); await fb(p, row(p, 'a' + (i + 2)), '有用'); await p.waitForTimeout(300); } await p.waitForTimeout(7000); const said = /存满/.test(await p.textContent('#toast')); await again(p); const kept = !/a2|a3|a4/.test(await ids(p)); ok(said || kept, `再也腾不出来时：${kept ? '还记着' : '没记住'}，${said ? '说了' : '没说'}`); ok(!p.errs.length, '0 报错 ' + p.errs); await c.close(); }
    { /* 片单里撤掉又放回来 */
      const item = (n, t) => ({ url: `https://film.test/${n}.mp4`, title: t, dur: 6, topic: '审美' }), id = 'file:https://film.test/back.mp4:1'; feedIs(X('a0')); picks = { v: 1, items: [item('back', '回来的'), item('stay', '一直在')] }; const { p, c } = await open(), list = () => p.evaluate(() => App.vid.list().filter(x => !x.old).map(x => x.title).join()); ok(await list() === '回来的,一直在', '一开始两条');
      picks = { v: 1, items: [item('stay', '一直在')], old: [id] }; await again(p); ok(await list() === '一直在', '撤掉'); picks = { v: 1, items: [item('back', '回来的'), item('stay', '一直在')], old: [] }; await again(p); ok(await list() === '回来的,一直在', '放回来又出现 ' + await list()); picks = { v: 1, items: [item('stay', '一直在')], old: [id] }; await again(p); ok(await list() === '一直在', '还能再撤');
      picks = { v: 1, items: [item('back', '回来的'), item('stay', '一直在')], old: [] }; await again(p); await p.evaluate(() => App.vid.remove(App.vid.linkId('https://film.test/stay.mp4'))); picks = { v: 1, items: [item('back', '回来的')], old: ['file:https://film.test/stay.mp4:1'] }; await again(p); picks = { v: 1, items: [item('back', '回来的'), item('stay', '一直在')], old: [] }; await again(p); ok(await list() === '回来的', '自己移出的，放回来也不出现 ' + await list()); await c.close(); }
    { /* 更正 */
      eps = [EP('e1', { fix: { date: '2026-12-27', items: ['说法一，实际是二。', '<b>第二条'] } }), EP('e2')]; feedIs(X('a0')); const { p, c } = await open(); await p.evaluate(() => App.ep.start('e1')); await p.waitForTimeout(400); await p.tap('#mini .ct'); await p.waitForTimeout(600); ok(/2 处更正/.test(await p.textContent('#fix summary')) && !await p.locator('#fix li').first().isVisible(), '打开这一集就有一行更正'); await p.tap('#fix summary'); await p.waitForTimeout(200); ok(await p.locator('#fix li').first().isVisible() && await p.locator('#fix b').count() === 0 && await p.locator('#play').isVisible(), '点开是全文，播放键还在'); await shot(p, '更正'); await p.evaluate(() => App.ep.start('e2')); await p.waitForTimeout(400); ok(!p.errs.length, '0 报错 ' + p.errs); await c.close(); }
  } catch (e) { ok(false, '跑断了：' + e.stack.split('\n').slice(0, 5).join(' ')); }
  await b.close(); srv.close(); console.log(`共 ${total} 项，失败 ${bad} 项`); process.exit(bad ? 1 : 0);
})();
