// 用法：NODE_PATH=$(npm root -g) node app/end.test.js   （看文稿、做题时这一集播完就停；平时和锁屏照常连播；题目状态跟着声音走）
'use strict';
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const ROOT = path.join(__dirname, '..'), OUT = process.env.SHOTS || path.join(os.tmpdir(), 'endshots');
fs.mkdirSync(OUT, { recursive: true });
let bad = 0, total = 0;
const ok = (c, m) => { total++; console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) bad++; };
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.mp3': 'audio/mpeg', '.png': 'image/png' };
const srv = http.createServer((q, r) => {
  let f = path.join(ROOT, q.url.split('?')[0].replace(/^\/podcast/, '')); if (/[\\/]$/.test(f)) f += 'index.html';
  if (/app\/(today|feed)\.json$/.test(f)) f += '.none';
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  let b = fs.readFileSync(f); if (/episodes\/index\.json$/.test(f)) b = Buffer.from(JSON.stringify({ ...JSON.parse(b), episodes: JSON.parse(b).episodes.filter(e => e.show === 'AI 基础') })); // 只测这一档
  const h = { 'content-type': T[path.extname(f)] || 'text/plain', 'accept-ranges': 'bytes' }, m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || '');
  if (!m) { r.writeHead(200, h); return r.end(b); }
  const a = +m[1], z = m[2] ? Math.min(+m[2], b.length - 1) : b.length - 1;
  r.writeHead(206, { ...h, 'content-range': `bytes ${a}-${z}/${b.length}`, 'content-length': z - a + 1 }); r.end(b.subarray(a, z + 1));
});
(async () => {
  await new Promise(z => srv.listen(0, z));
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const open = async () => {
    const c = await b.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true, colorScheme: 'dark', deviceScaleFactor: 2, serviceWorkers: 'block' });
    await c.route(/youtube/, r => r.abort());
    await c.addInitScript(() => localStorage.setItem('app-heard', '{"AI 基础":1}'));
    const p = await c.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message)); p.setDefaultTimeout(6000);
    await p.goto(`http://127.0.0.1:${srv.address().port}/podcast/app/`); await p.tap('#tab-p'); await p.tap('.tp[data-t="AI 基础"]'); await p.locator('.ls .in').first().tap();
    await p.waitForFunction(() => { const a = document.getElementById('au'); return !a.paused && a.duration; }); return { p, c };
  };
  const reader = async (p, m) => { await p.tap('#docbtn'); const s = p.locator(`#reader-seg [data-m=${m}]`); if (await s.getAttribute('aria-pressed') !== 'true') await s.tap(); };
  const au = p => p.evaluate(() => { const a = document.getElementById('au'); return { src: /(ai-\d\d)/.exec(a.currentSrc)?.[1], on: !a.paused, t: a.currentTime }; });
  const end = async p => { await p.evaluate(() => { const a = document.getElementById('au'); a.currentTime = a.duration - 0.6; }); await p.waitForTimeout(2200); };
  const st = p => p.$$eval('.q[data-i] .st span:last-child', l => l.map(x => x.textContent));
  try {
    for (const kind of ['题目', '文稿']) {
      const { p, c } = await open(); await reader(p, kind === '题目' ? 'quiz' : 'text'); await p.waitForSelector(kind === '题目' ? '.q[data-i]' : '.line');
      if (kind === '题目') {
        ok((await st(p)).every(x => /还没讲到/.test(x)), '刚开始播：各题写「还没讲到」');
        const m = await p.evaluate(() => App.ep.list()[0].id).then(id => JSON.parse(fs.readFileSync(path.join(ROOT, 'episodes', id + '.json'))).quiz[0].t);
        await p.evaluate(t => { document.getElementById('au').currentTime = t - .5; }, m); await p.waitForTimeout(2000);
        const s = await st(p); ok(s[0] === '待答' && /还没讲到/.test(s[1]), '讲过第 1 题那里，第 1 题自己变成「待答」：' + s);
        await p.locator('.q[data-i="1"] .o').first().tap();
      }
      await end(p); let a = await au(p);
      ok(a.src === 'ai-01' && !a.on, `开着${kind}播完：停在第 1 集，不跳下一集`);
      if (kind === '题目') { const s = await st(p); ok(!s.some(x => /还没讲到/.test(x)), '播完后没有题还写「还没讲到」：' + s); ok(await p.locator('.q[data-i="1"] .why').count() === 1, '答过的题和讲解还在'); }
      ok(/这集听完了，点播放接着听第 2 集/.test(await p.textContent('#reader-mini')), '底下写明这集听完了');
      await p.screenshot({ path: path.join(OUT, `播完_${kind}.png`) });
      if (kind === '题目') { await p.tap('#reader-mini .pp'); await p.waitForTimeout(700); a = await au(p); ok(a.src === 'ai-02' && a.on, '点播放才接着第 2 集'); }
      else { await p.tap('#reader-close'); await p.waitForTimeout(300); ok(!(await au(p)).on, '返回后不会自己响'); await p.screenshot({ path: path.join(OUT, '播完_返回.png') }); await p.tap('#play'); await p.waitForTimeout(700); a = await au(p); ok(a.src === 'ai-02' && a.on && /地图/.test(await p.textContent('#full .ep h2')), '返回播放区点播放：接着第 2 集，标题对得上'); }
      ok(!p.errs.length, '0 报错 ' + p.errs); await c.close();
    }
    { const { p, c } = await open(); await end(p); const a = await au(p); ok(a.src === 'ai-02' && a.on, '没开文稿和题目：照常连播第 2 集'); await c.close(); }
    { const { p, c } = await open(); await reader(p, 'text'); await p.evaluate(() => Object.defineProperty(document, 'hidden', { get: () => true })); await end(p); const a = await au(p); ok(a.src === 'ai-02' && a.on, '开着文稿锁了屏：照常连播'); await c.close(); }
    { const { p, c } = await open(); await reader(p, 'text'); await p.waitForSelector('.line'); await end(p);
      await p.evaluate(() => { document.querySelector('.line').scrollIntoView(); }); await p.locator('.line').nth(1).locator('.sn').first().tap(); await p.waitForTimeout(700); const a = await au(p);
      ok(a.src === 'ai-01' && a.on, '播完后点第 2 段：仍听第 1 集'); await p.tap('#reader-mini .pp'); await p.tap('#reader-mini .pp'); await p.waitForTimeout(300); ok((await au(p)).src === 'ai-01', '之后暂停再播也还是第 1 集'); await c.close(); }
  } catch (e) { ok(false, '中断：' + e.message.split('\n').slice(0, 4).join(' ')); }
  console.log(`共 ${total} 项，失败 ${bad} 项`); await b.close(); srv.close(); process.exit(bad ? 1 : 0);
})();
