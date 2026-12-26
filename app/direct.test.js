// 用法：NODE_PATH=$(npm root -g) node app/direct.test.js   （没广告的直接播放、别人节目的公开音频、从视频挪到听、旧片单进历史；要有 ffmpeg）
'use strict';
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const ROOT = path.join(__dirname, '..'), OUT = process.env.SHOTS || path.join(os.tmpdir(), 'directshots');
fs.mkdirSync(OUT, { recursive: true });
let bad = 0, total = 0;
const ok = (c, m) => { total++; console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) bad++; };
const make = (n, a) => { const f = path.join(OUT, n); if (!fs.existsSync(f)) cp.execFileSync('ffmpeg', ['-v', 'error', '-y', ...a, f]); return fs.readFileSync(f); };
/* 测试用浏览器不带 H.264，片子用 VP9 装进 mp4 */
const MP4 = make('v.mp4', ['-f', 'lavfi', '-i', 'testsrc=s=640x360:r=10:d=60', '-f', 'lavfi', '-i', 'sine=d=60', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '200k', '-c:a', 'libopus', '-movflags', '+faststart']);
const MP3 = make('a.mp3', ['-f', 'lavfi', '-i', 'sine=d=5457', '-ac', '1', '-ar', '8000', '-b:a', '8k']);
const VTT = 'WEBVTT\n\n00:00:00.000 --> 00:00:20.000\n第一句中文字幕\n\n00:00:20.000 --> 00:00:59.000\n第二句中文字幕\n';
const V = n => `https://film.test/${n}.mp4`;
const PICKS = { v: 1, gone: [], old: ['yt:oooooooooo1:1', 'yt:oooooooooo2:1', 'yt:oooooooooo3:1'], moved: { 'yt:mh9vt-T2h9I:1': 'sv101-e265' }, items: [
  { url: V('one'), title: '第一部', by: '甲工作室', dur: 60, topic: '审美', lang: '英文', sub: '中文字幕', gain: '看点一', cc: 'cc-test.vtt', src: 'https://film.test/one' },
  { url: V('two'), title: '第二部', by: '乙', dur: 60, topic: '审美', gain: '看点二' },
  { url: V('none'), title: '取不到的', by: '丙', dur: 60, topic: '看懂世界', gain: '看点三', src: 'https://film.test/none' }] };
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.mp3': 'audio/mpeg' };
const srv = http.createServer((q, r) => {
  let f = path.join(ROOT, q.url.split('?')[0].replace(/^\/podcast/, '')); if (/[\\/]$/.test(f)) f += 'index.html';
  if (/picks2\.json$/.test(f)) { r.writeHead(200, { 'content-type': T['.json'] }); return r.end(JSON.stringify(PICKS)); }
  if (/cc-test\.vtt$/.test(f)) { r.writeHead(200, { 'content-type': 'text/vtt' }); return r.end(VTT); }
  if (/shows\.json$/.test(f)) { const d = JSON.parse(fs.readFileSync(f)); for (const e of d.episodes) delete e.segs; r.writeHead(200, { 'content-type': T['.json'] }); return r.end(JSON.stringify(d)); } // 每天换的片段不影响这里
  if (/app\/(today|feed)\.json$/.test(f)) f += '.none';
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': T[path.extname(f)] || 'text/plain' }); r.end(fs.readFileSync(f));
});
const serve = (buf, type) => r => {
  const m = /bytes=(\d+)-(\d*)/.exec(r.request().headers().range || ''), h = { 'content-type': type, 'accept-ranges': 'bytes' };
  if (!m) return r.fulfill({ status: 200, headers: h, body: buf });
  const a = +m[1], z = Math.min(m[2] ? +m[2] : buf.length - 1, a + 4e6, buf.length - 1);
  return r.fulfill({ status: 206, headers: { ...h, 'content-range': `bytes ${a}-${z}/${buf.length}` }, body: buf.subarray(a, z + 1) });
};
const it = (vid, o) => ({ site: 'yt', vid, page: 1, title: '旧片 ' + vid, by: '', dur: 300, pos: 0, done: 0, topic: '审美', notes: [], added: 1, ...o });
const SEED = { items: [it('oooooooooo1', { done: 5, pos: 300 }), it('oooooooooo2', { pos: 80, notes: [{ t: 9, text: '记一句', ask: false, at: 3 }] }), it('oooooooooo3', {}),
  it('mh9vt-T2h9I', { topic: 'AI 前沿', dur: 5398, pos: 757, ear: true, notes: [{ t: 600, text: '这里没听懂', ask: true, at: 4 }] })], days: {}, budget: 600, got: {}, cap: 'zh' };
(async () => {
  await new Promise(z => srv.listen(0, z)); const U = `http://127.0.0.1:${srv.address().port}/podcast/app/`;
  const b = await chromium.launch();
  const open = async (seed, o = {}) => {
    const c = await b.newContext({ viewport: { width: o.w || 390, height: o.h || 664 }, hasTouch: true, isMobile: true, colorScheme: 'dark', deviceScaleFactor: 2, serviceWorkers: 'block' });
    await c.route(/youtube|google/, r => r.abort()); await c.route(/film\.test/, r => /none/.test(r.request().url()) ? r.fulfill({ status: 404 }) : serve(MP4, 'video/mp4')(r));
    await c.route(/aphid\.fireside/, async r => { if (o.slow) await new Promise(z => setTimeout(z, o.slow)); return serve(MP3, 'audio/mpeg')(r); });
    if (seed) await c.addInitScript(s => { if (!localStorage.getItem('app-watch')) { localStorage.setItem('app-watch', JSON.stringify(s)); localStorage.setItem('app-hist', JSON.stringify({ 'vid:yt:mh9vt-T2h9I:1': Date.now() - 6e4, 'vid:yt:oooooooooo1:1': Date.now() - 9e4 })); } }, seed);
    const p = await c.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message)); p.setDefaultTimeout(8000);
    await p.goto(U); await p.waitForSelector('.tp'); await p.waitForTimeout(500); return { p, c };
  };
  const vid = p => p.evaluate(() => { const v = document.querySelector('.stage video'); return v && { on: !v.paused, t: v.currentTime, d: v.duration, muted: v.muted }; });
  const st = p => p.evaluate(() => JSON.parse(localStorage.getItem('app-watch')));
  const ui = async p => { if (!await p.locator('.vc.on').count()) { await p.locator('.vface').tap(); await p.waitForTimeout(250); } }, big = async p => { await ui(p); await p.tap('.wd'); await p.waitForTimeout(300); };
  const shot = (p, n) => p.screenshot({ path: path.join(OUT, n + '.png') });
  try {
    { const { p, c } = await open();
      await p.tap('.tp[data-t="审美"]'); await shot(p, '清单'); await p.tap('.ls .in'); await p.waitForFunction(() => document.querySelector('.stage video')?.currentTime > .3);
      let v = await vid(p); ok(v.on && !v.muted, '点一次就放，带声音'); ok(!await p.locator('iframe').count(), '没有嵌别家的播放器');
      ok(await p.locator('.cue').textContent() === '第一句中文字幕', '画面下面有中文字幕'); ok(await p.locator('text=来源').getAttribute('href') === 'https://film.test/one' && !await p.locator('text=去 YouTube').count(), '只有一个「来源」链接'); await shot(p, '播放');
      await p.evaluate(() => { document.querySelector('.stage video').currentTime = 25; }); await p.waitForFunction(() => document.querySelector('.cue').textContent === '第二句中文字幕'); ok(true, '拖到后面，字幕跟着换');
      await ui(p); const near = () => p.evaluate(() => { const q = document.querySelector('.wd').getBoundingClientRect(), s = document.querySelector('.stage').getBoundingClientRect(), w = document.documentElement.classList.contains('wide'); return w ? [q.left - s.left, s.bottom - q.bottom] : [s.bottom - q.bottom, s.right - q.right]; });
      const e0 = await near(); ok(e0.every(d => d >= 0 && d < 16) && await p.getAttribute('.wd', 'aria-label') === '全屏' && !await p.locator('text=横屏').count(), `全屏图标在画面右下角（离边 ${e0.map(Math.round)}），没有「横屏」两个字`);
      await p.waitForTimeout(3400); ok(!await p.locator('.vc.on').count() && !await p.locator('.wd').isVisible(), '放着 3 秒后控件自己收起'); await p.locator('.vface').tap(); await p.waitForTimeout(250); ok(await p.locator('.wd').isVisible() && (await vid(p)).on, '点一下画面，控件出现，不暂停'); await p.locator('.vface').tap({ position: { x: 20, y: 20 } }); await p.waitForTimeout(250); ok(!await p.locator('.wd').isVisible(), '再点一下收起');
      await ui(p); await p.tap('.vpp'); await p.waitForTimeout(3400); ok(!(await vid(p)).on && await p.locator('.vpp').isVisible() && await p.getAttribute('.vpp', 'aria-label') === '播放', '停着时控件一直在'); await p.tap('.vpp'); await p.waitForTimeout(200); ok((await vid(p)).on, '点中间接着放');
      const tapAt = async (k, down) => { await ui(p); const q = await p.locator('.vbar').boundingBox(); await p.touchscreen.tap(q.x + q.width * (down ? .5 : k), q.y + q.height * (down ? k : .5)); await p.waitForTimeout(300); return (await vid(p)).t; };
      let t = await tapAt(.25); ok(Math.abs(t - 15) < 1.5, `点进度条四分之一处就到（${t.toFixed(1)} 秒）`);
      await big(p); await ui(p); const r = await p.locator('.stage video').boundingBox(), vp = p.viewportSize(), e1 = await near(); await shot(p, '横屏');
      ok(r.height > vp.height * .95 && r.width > vp.width * .95 && (await vid(p)).on, `方向锁定开着也铺满、不断（${Math.round(r.width)}×${Math.round(r.height)}）`); ok(e1.every(d => d >= 0 && d < 24) && await p.getAttribute('.wd', 'aria-label') === '退出全屏', `退出也在画面右下角（离边 ${e1.map(Math.round)}）`);
      const apart = () => p.evaluate(() => { const c = document.querySelector('.cue').getBoundingClientRect(), v = document.querySelector('.vrow').getBoundingClientRect(); return c.left >= v.right - 1; }); ok(await p.locator('.cue').isVisible() && await apart(), '铺满时有字幕，不压进度条');
      t = await tapAt(.7, 1); ok(Math.abs(t - 42) < 1.5, `画面转过来时点进度条也准（${t.toFixed(1)} 秒）`); await ui(p); await p.tap('.wd'); await p.waitForTimeout(300); ok(!await p.evaluate(() => document.documentElement.classList.contains('wide')) && (await vid(p)).on, '同一个角退出，不断'); await p.evaluate(() => { document.querySelector('.stage video').currentTime = 26; }); await p.waitForTimeout(300);
      await p.fill('#note', '记到这里'); await p.tap('text=记下'); const s = await st(p); ok(Math.abs(s.items.find(i => /one/.test(i.vid)).notes[0].t - 26) < 3, '笔记带时间');
      await p.waitForTimeout(1200); await p.tap('.hd button:has-text("返回")'); const s1 = (await st(p)).items.find(i => /one/.test(i.vid)); ok(s1.pos > 25 && s1.cc, `记住看到 ${Math.round(s1.pos)} 秒`); ok(!await p.locator('.stage video').count(), '返回后停掉');
      await p.tap('#mini .ct'); await p.waitForFunction(() => document.querySelector('.stage video')?.currentTime > 25); ok((await vid(p)).on, '从上次的位置接着放');
      await p.tap('[data-a=fin]'); await p.waitForFunction(() => /第二部/.test(document.querySelector('.vt').textContent) && document.querySelector('.stage video')?.currentTime > .2); ok((await vid(p)).on, '「看完了，下一条」接着放第二部');
      ok(!await p.locator('.cue').isVisible(), '没字幕的不留空'); await p.evaluate(() => { const v = document.querySelector('.stage video'); v.currentTime = v.duration - .5; }); await p.waitForFunction(() => !document.querySelector('.stage')); ok((await st(p)).items.find(i => /two/.test(i.vid)).done > 0, '放完记成看完');
      await p.tap('[data-a=up]'); await p.waitForTimeout(800); await p.tap('.tp[data-t="看懂世界"]'); await p.tap('.ls .in'); await p.waitForSelector('.stage .card'); ok(/没取到/.test(await p.textContent('.stage .card')), '取不到时说清楚：' + await p.textContent('.stage .card')); ok(!p.errs.length, '0 报错 ' + p.errs); await c.close(); }
    { /* 手机真的转过来：自动铺满；竖回去还原；返回不多退一层 */
      const { p, c } = await open(); const P0 = { width: 390, height: 844 }, L0 = { width: 844, height: 390 }, wide = () => p.evaluate(() => document.documentElement.classList.contains('wide')), turn = async v => { await p.setViewportSize(v); await p.waitForTimeout(400); };
      await turn(L0); ok(!await wide(), '首页横过来不受影响'); await turn(P0);
      await p.tap('.tp[data-t="审美"]'); await p.tap('.ls .in'); await p.waitForFunction(() => document.querySelector('.stage video')?.currentTime > .3);
      await turn(L0); let r = await p.locator('.stage video').boundingBox(); await shot(p, '转过来');
      ok(await wide() && r.width > 740 && r.height > 380 && (await vid(p)).on, `转过来自动铺满、不断（${Math.round(r.width)}×${Math.round(r.height)}）`);
      await turn(P0); ok(!await wide() && (await vid(p)).on, '竖回去还原、不断');
      await big(p); await turn(L0); r = await p.locator('.stage video').boundingBox(); ok(await wide() && r.width > 740, '先点全屏再转也铺满'); await turn(P0); ok(!await wide(), '再竖回去还原');
      const deep = () => p.evaluate(() => history.length); const h0 = await deep(); await turn(L0); ok(await deep() === h0, '转手机不加返回层'); await p.goBack(); await p.waitForTimeout(400); ok(!await wide() && !await p.locator('.stage').count() && await p.locator('.ls .in').count() > 0, '横着返回直接回清单，只退一层'); await turn(P0); await p.locator('.ls .in').first().tap(); await p.waitForTimeout(500); await big(p); await p.goBack(); await p.waitForTimeout(400); ok(!await wide() && await p.locator('.stage').count() === 1, '点图标进的，返回先退铺满'); await p.tap('.hd button:has-text("返回")'); await p.waitForTimeout(400); ok(await p.locator('.ls .in').count() > 0 && !await p.locator('.stage').count(), '再返回回到清单');
      await turn(L0); await p.locator('.ls .in').first().tap(); await p.waitForTimeout(700); ok(await wide(), '本来就横着，点开直接铺满'); await turn(P0);
      await p.locator('#note').focus(); await turn(L0); ok(!await wide(), '正在写笔记时不抢画面'); ok(!p.errs.length, '0 报错 ' + p.errs); await c.close(); }
    { const { p, c } = await open(SEED); const s = await st(p), ids = s.items.map(i => i.vid);
      ok(!ids.includes('mh9vt-T2h9I'), '只能听的从视频里撤掉'); ok(ids.includes('oooooooooo1') && ids.includes('oooooooooo2') && !ids.includes('oooooooooo3'), '看过的旧片留着，没点开过的撤掉');
      await p.tap('.tp[data-t="审美"]'); ok(!await p.locator('text=旧片').count(), '旧片不在清单里'); await p.tap('[data-a=up]'); await p.waitForTimeout(800);
      await p.tap('[data-a=hist]'); ok(await p.locator('.nt1:has-text("旧片")').count() === 2, '旧片都在「历史」里'); await shot(p, '历史'); await p.mouse.click(195, 20); await p.waitForTimeout(400);
      await p.tap('#tab-p'); await p.waitForTimeout(300); ok(/12:37|13:36/.test(await p.textContent('#mini')) && /硅谷101/.test(await p.textContent('#mini')), '听播客的细条就是它：' + await p.textContent('#mini')); await shot(p, '听_首页');
      await p.tap('.tp[data-t="科技访谈"]'); await shot(p, '听_清单'); await p.tap('#mini .ct'); await p.waitForFunction(() => { const a = document.getElementById('au'); return !a.paused && a.currentTime > 816.2; });
      const a = await p.evaluate(() => { const a = document.getElementById('au'); return { t: a.currentTime, s: a.src }; }); ok(Math.abs(a.t - 816) < 3, `从 13:36 接着放（视频里的 12:37），现在 ${a.t.toFixed(1)}`); ok(/^https:\/\/aphid\.fireside\.fm\/.*\.mp3$/.test(a.s), '用的是节目公开的音频地址，不改它');
      ok(await p.textContent('#docbtn') === '看章节', '按钮叫「看章节」'); await shot(p, '听_播放'); await p.tap('#docbtn'); await p.waitForSelector('.line'); await p.waitForTimeout(300); ok(!await p.locator('#reader-seg').isVisible(), '没有题目这一栏'); ok(/想问：这里没听懂/.test(await p.textContent('#reader-body')), '笔记带过来了'); await p.evaluate(() => { document.getElementById('reader-body').scrollTop = 0; }); await shot(p, '听_章节');
      const n0 = p.locator('.sn[data-t]').first(); ok(await n0.getAttribute('data-t') === '659', '笔记的时间也换算了：' + await n0.getAttribute('data-t') + ' 秒'); await n0.tap(); await p.waitForTimeout(500); ok(Math.abs(await p.evaluate(() => document.getElementById('au').currentTime) - 659) < 3, '点笔记跳到那一处');
      await p.locator('.sn[data-i="18"]').tap(); await p.waitForTimeout(400); { const s = await p.textContent('#reader-mini small'); ok(/1:02:2/.test(s), '点章节跳过去，超过 1 小时的时间写成 ' + s); }
      await p.evaluate(() => document.getElementById('au').pause()); await p.waitForTimeout(300); const t0 = await p.evaluate(() => document.getElementById('au').currentTime); await p.reload(); await p.waitForSelector('.tp,.nt1'); await p.waitForTimeout(600); const P = await p.evaluate(() => JSON.parse(localStorage.getItem('app-pos'))['sv101-e265']); ok(Math.abs(P.t - t0) < 2, `重开后位置还在，不会再换算一次（${P.t.toFixed(0)} 秒）`); await p.tap('#tab-v'); await p.tap('[data-a=more]'); await p.waitForTimeout(200);
      const dump = await p.evaluate(() => { let t = ''; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async x => { t = x; } } }); App.vid.openMoveSheet(); document.querySelector('#sheet .go').click(); return t; }); const two = await open(); await two.p.evaluate(t => { App.vid.openMoveSheet(); document.getElementById('import').value = t; document.querySelectorAll('#sheet .go')[1].click(); }, dump); await two.p.waitForTimeout(400);
      const M = await two.p.evaluate(() => [JSON.parse(localStorage.getItem('app-moved'))['sv101-e265'], JSON.parse(localStorage.getItem('app-pos'))['sv101-e265']]); ok(M[0].notes.length === 1 && M[0].notes[0].t === 659 && Math.abs(M[1].t - t0) < 2, '搬到另一台：挪过来的笔记和位置都在，不重复换算'); await two.c.close();
      await p.goto(U + '#add=' + encodeURIComponent('https://www.youtube.com/watch?v=mh9vt-T2h9I')); await p.reload(); await p.waitForTimeout(900); ok((await st(p)).items.some(i => i.vid === 'mh9vt-T2h9I'), '自己再加回来的不会又被撤掉'); ok(!p.errs.length, '0 报错 ' + p.errs); await c.close(); }
    // 有的浏览器在声音没取到时不认跳转，从头响起：存好的位置不能被盖掉，取到后要跳过去
    { const { p, c } = await open(null, { slow: 2500 }); /* 声音没取到就按「退 15 秒」 */
      await p.addInitScript(() => { const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime'); Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', { configurable: true, get: d.get, set(v) { if (this.readyState >= 1) d.set.call(this, v); } }); });
      await p.evaluate(() => { localStorage.setItem('app-pos', JSON.stringify({ 'sv101-e265': { t: 816, d: 5456.9, done: false, hit: [] } })); localStorage.setItem('app-tab', '"p"'); localStorage.setItem('app-last', '"sv101-e265"'); }); await p.reload(); await p.waitForTimeout(900); await p.tap('#mini .ct'); await p.waitForTimeout(400);
      ok(/13:36/.test(await p.textContent('#full')), '还没取到声音，时间轴写 13:36，不写 0:00'); await p.tap('#back'); await p.waitForTimeout(200); ok(/13:21/.test(await p.textContent('#full')), '退 15 秒是 13:21');
      await p.waitForFunction(() => document.getElementById('au').currentTime > 801.5, null, { timeout: 9000 }).catch(() => {}); const t = await p.evaluate(() => document.getElementById('au').currentTime); ok(t > 800 && t < 812, `取到后从 13:21 放（${t.toFixed(0)}）`); await c.close(); }
    for (const lazy of [1, 3]) for (const slow of [0, 2500]) { const { p, c } = await open(null, { slow });
      const set = o => p.evaluate(o => { for (const k in o) localStorage.setItem(k, JSON.stringify(o[k])); }, o), T = () => p.evaluate(() => JSON.parse(localStorage.getItem('app-pos') || '{}')['sv101-e265']?.t);
      await p.addInitScript(n => { const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime'); Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', { configurable: true, get: d.get, set(v) { if (this.readyState >= n) d.set.call(this, v); } }); }, lazy);
      await set({ 'app-pos': { 'sv101-e265': { t: 816, d: 5456.9, done: false, hit: [] } }, 'app-tab': 'p' }); await p.reload(); await p.waitForTimeout(900); await p.tap('#tab-p'); await p.evaluate(() => localStorage.setItem('app-last', '"sv101-e265"')); await p.locator('#mini .pp').first().tap(); await p.waitForTimeout(400);
      if (slow) { await p.evaluate(() => document.getElementById('au').pause()); await p.waitForTimeout(400); ok(await T() >= 815, `不认跳转（${lazy}），还没取到就暂停：位置没丢 ${await T()}`); await p.evaluate(() => document.getElementById('au').play()); }
      await p.waitForFunction(() => { const a = document.getElementById('au'); return !a.paused && a.currentTime > 816.5; }, null, { timeout: 9000 }).catch(() => {}); await p.waitForTimeout(4500); const t = await p.evaluate(() => document.getElementById('au').currentTime); ok(t > 818 && t < 832 && await T() > 816, `不认跳转（${lazy}），慢 ${slow} 毫秒：取到后从 13:36 接着放，现在 ${t.toFixed(0)}，存的 ${(await T()).toFixed(0)}`); await c.close(); }
    { const { p, c } = await open(); await p.evaluate(() => { localStorage.setItem('app-moved', JSON.stringify({ 'sv101-e265': { pos: 757, notes: [], in: 1 } })); localStorage.setItem('app-pos', JSON.stringify({ 'sv101-e265': { t: .4, d: 5456.9, done: false, hit: [] } })); }); await p.reload(); await p.waitForTimeout(900);
      const g = () => p.evaluate(() => JSON.parse(localStorage.getItem('app-pos'))['sv101-e265'].t); ok(Math.abs(await g() - 816) < 1, '被盖成开头的，按原来看到的 12:37 补回 13:36'); await p.tap('#tab-p'); ok(/接着听，13:36/.test(await p.textContent('#mini')), '底下写着接着听 13:36');
      await p.evaluate(() => localStorage.setItem('app-pos', JSON.stringify({ 'sv101-e265': { t: 5, d: 5456.9, done: false, hit: [] } }))); await p.reload(); await p.waitForTimeout(900); ok(await g() === 5, '只补一次，之后自己从头听的不动'); ok(!p.errs.length, '0 报错 ' + p.errs); await c.close(); }
    { const { p, c } = await open(); await p.waitForTimeout(600);
      for (const v of ['mh9vt-T2h9I', 'oooooooooo3']) { await p.goto('about:blank'); await p.goto(U + '#add=' + encodeURIComponent('https://www.youtube.com/watch?v=' + v)); await p.waitForTimeout(700); await p.reload(); await p.waitForTimeout(900); ok((await st(p)).items.some(i => i.vid === v), '新设备上第一次自己贴 ' + v + ' 就留得住'); }
      await c.close(); }
  } catch (e) { ok(false, '中断：' + e.message.split('\n').slice(0, 4).join(' ')); }
  console.log(`共 ${total} 项，失败 ${bad} 项`); await b.close(); srv.close(); process.exit(bad ? 1 : 0);
})();
