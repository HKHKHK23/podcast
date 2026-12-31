// 用法：NODE_PATH=$(npm root -g) node app/follow.test.js   （边听边看：高亮和跟着滚、点句子、退回、自己翻开、锁屏回来、每集句子时间）
'use strict';
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const ROOT = path.join(__dirname, '..'), OUT = process.env.SHOTS || path.join(os.tmpdir(), 'followshots');
fs.mkdirSync(OUT, { recursive: true });
let bad = 0, total = 0;
const ok = (c, m) => { total++; console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) bad++; };
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.mp3': 'audio/mpeg', '.png': 'image/png' };
const srv = http.createServer((q, r) => {
  let f = path.join(ROOT, q.url.split('?')[0].replace(/^\/podcast/, '')); if (/[\\/]$/.test(f)) f += 'index.html';
  if (/app\/(today|feed)\.json$/.test(f)) f += '.none';
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  const b = fs.readFileSync(f), h = { 'content-type': T[path.extname(f)] || 'text/plain', 'accept-ranges': 'bytes' }, m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || '');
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
    { // 每集的句子时间：都落在自己那段里、一句比一句晚
      const list = JSON.parse(fs.readFileSync(path.join(ROOT, 'episodes/index.json'))).episodes; let all = 0, wrong = [];
      for (const e of list) { const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'episodes', path.basename(e.json)))); let last = -1;
        d.transcript.forEach((s, i) => (s.k || [[0, s.t]]).forEach(([c, t], n) => { all++; if (c < 0 || c >= s.text.length || t <= last || t < s.t - .01 || t >= s.t + s.d || (n === 0 && c !== 0)) wrong.push(`${e.id}#${i}.${n}`); last = t; })); }
      ok(list.length >= 14 && !wrong.length, `${list.length} 集共 ${all} 句，时间都在自己那段里，且依次往后 ${wrong.slice(0, 5)}`); }
    const now = p => p.evaluate(() => { const l = [...document.querySelectorAll('.sn.now')], b = document.getElementById('reader-body').getBoundingClientRect(), r = l[0]?.getBoundingClientRect(); return { n: l.length, i: +l[0]?.dataset.i, off: r ? Math.abs((r.top + r.bottom) / 2 - (b.top + b.bottom) / 2) : 999 }; });
    const seek = (p, t) => p.evaluate(t => { document.getElementById('au').currentTime = t; }, t), has = (p, f) => p.locator(`#reader-float [data-f=${f}]`).isVisible();
    const finger = async (p, dy) => { const s = await p.context().newCDPSession(p), t = (type, y) => s.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 195, y }] });
      for (let k = 0; k < 3; k++) { let y = dy < 0 ? 480 : 220; await t('touchStart', y); for (let n = 0; n < 10; n++) { y += dy / 30; await t('touchMove', y); await p.waitForTimeout(16); } await t('touchEnd'); await p.waitForTimeout(120); } await p.waitForTimeout(700); };
    const { p, c } = await open();
    ok(await p.textContent('#docbtn') === '看文字', '入口叫「看文字」'); { const r = await p.locator('#docbtn').boundingBox(); ok(r.width >= 44 && r.height >= 44, `入口 ${Math.round(r.width)}×${Math.round(r.height)}，不小于 44`); }
    await reader(p, 'text'); await p.waitForSelector('.sn.now'); let a = await now(p); ok(a.n === 1, '一进来就亮着正在讲的一句');
    await seek(p, 200); await p.waitForTimeout(1500); a = await now(p); ok(a.n === 1 && a.off < 40, `跳到 200 秒：只亮一句，离正中 ${Math.round(a.off)} 像素`); await p.screenshot({ path: path.join(OUT, '跟着讲.png') });
    ok(!await has(p, 'here') && !await has(p, 'undo'), '平时没有多余的按钮');
    const i0 = a.i; await p.waitForFunction(i => +document.querySelector('.sn.now')?.dataset.i > i, i0, { timeout: 20000 }); await p.waitForTimeout(800); a = await now(p); ok(a.i === i0 + 1 && a.off < 40, '讲到下一句，自己换过去、滚到中间');
    await finger(p, -900); ok(await has(p, 'here'), '自己翻开：出现「回到正在讲的地方」'); ok((await p.textContent('#reader-float [data-f=here]')) === '回到正在讲的地方', '字写得明白');
    const y = await p.evaluate(() => document.getElementById('reader-body').scrollTop); await seek(p, 230); await p.waitForTimeout(1200); ok(Math.abs(await p.evaluate(() => document.getElementById('reader-body').scrollTop) - y) < 2, '自己翻的时候不抢着滚'); await p.screenshot({ path: path.join(OUT, '自己翻开.png') });
    await p.tap('#reader-float [data-f=here]'); await p.waitForTimeout(900); a = await now(p); ok(a.off < 40 && !await has(p, 'here'), '点一下就回来，接着跟');
    const t0 = (await au(p)).t, want = a.i + 3; await p.locator(`.sn[data-i="${want}"]`).tap({ position: { x: 20, y: 10 } }); await p.waitForTimeout(900); a = await now(p); let u = await au(p); ok(a.i === want && u.on && u.t > t0, `点后面第 3 句：从那句放（${t0.toFixed(0)} → ${u.t.toFixed(0)} 秒）`);
    ok(await has(p, 'undo'), '出现「退回」'); await p.tap('#reader-float [data-f=undo]'); await p.waitForTimeout(700); u = await au(p); ok(Math.abs(u.t - t0) < 3 && u.on, `一步退回原处（${u.t.toFixed(0)} 秒）`); ok(!await has(p, 'undo'), '退回后按钮收走');
    await p.tap('#reader-mini .pp'); await p.waitForTimeout(300); ok(!(await au(p)).on, '底下能直接暂停'); await seek(p, 300); await p.waitForTimeout(700); ok(!(await au(p)).on, '暂停时换位置不会自己响'); await p.tap('#reader-mini .pp');
    await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); }); await seek(p, 400); await p.waitForTimeout(500);
    await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); }); await p.waitForTimeout(500); a = await now(p); ok(a.off < 40 && (await au(p)).on, '锁屏回来：声音没断，停在正在讲的那句');
    await p.setViewportSize({ width: 664, height: 390 }); await p.waitForTimeout(700); ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '横过来不出边'); await p.setViewportSize({ width: 320, height: 568 }); await p.waitForTimeout(500); ok(await p.evaluate(() => { const b = document.getElementById('reader-body'); return b.scrollWidth <= b.clientWidth; }), '320 宽的小屏不出边');
    await p.setViewportSize({ width: 390, height: 664 }); await p.tap('#reader-mini .pp'); { const n = (await now(p)).i + 2; await p.locator(`.sn[data-i="${n}"]`).evaluate(e => { e.scrollIntoView({ block: 'center' }); e.click(); }); } await p.waitForTimeout(500); await p.evaluate(() => document.getElementById('au').pause()); ok(await has(p, 'undo'), '点一句后暂停，「退回」还在'); await p.waitForTimeout(30500); ok(!await has(p, 'undo'), '满 30 秒，暂停着也收走');
    ok(!p.errs.length, '0 报错 ' + p.errs); await c.close();
  } catch (e) { ok(false, '中断：' + e.message.split('\n').slice(0, 4).join(' ')); }
  console.log(`共 ${total} 项，失败 ${bad} 项`); await b.close(); srv.close(); process.exit(bad ? 1 : 0);
})();
