// 用法：NODE_PATH=$(npm root -g) OLD=<换新配音之前的仓库目录> node app/swap.test.js   （同一集换了新声音：重开、正在播、断网再连上都要换过去）
'use strict';
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const NEW = path.join(__dirname, '..'), OLD = process.env.OLD;
let bad = 0, total = 0, eps = OLD, delay = 0, stall = '', hits = [];
const ok = (c, m) => { total++; console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) bad++; };
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.mp3': 'audio/mpeg', '.png': 'image/png' };
const srv = http.createServer(async (q, r) => {
  const u = q.url.split('?')[0].replace(/^\/podcast/, ''); let f = path.join(/^\/episodes/.test(u) ? eps : NEW, u); if (/[\\/]$/.test(f)) f += 'index.html';
  hits.push(q.url); if (/episodes\/index\.json/.test(u) && delay) await new Promise(z => setTimeout(z, delay));
  if (stall && eps === NEW && /ai-01.*mp3/.test(u)) { if (stall === 'hang') return; r.writeHead(404); return r.end(); }
  if (/app\/(today|feed)\.json$/.test(f)) f += '.none';
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  const b = fs.readFileSync(f), h = { 'content-type': T[path.extname(f)] || 'text/plain', 'accept-ranges': 'bytes', 'cache-control': 'no-store' }, m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || '');
  if (!m) { r.writeHead(200, h); return r.end(b); }
  const a = +m[1], z = m[2] ? Math.min(+m[2], b.length - 1) : b.length - 1;
  r.writeHead(206, { ...h, 'content-range': `bytes ${a}-${z}/${b.length}`, 'content-length': z - a + 1 }); r.end(b.subarray(a, z + 1));
});
const idx = root => Object.fromEntries(JSON.parse(fs.readFileSync(path.join(root, 'episodes/index.json'))).episodes.map(e => [e.id, e]));
(async () => {
  await new Promise(z => srv.listen(0, z)); const U = `http://127.0.0.1:${srv.address().port}/podcast/app/`, O = idx(OLD), N = idx(NEW), id = 'ai-01-next-token', o = O[id], n = N[id];
  const cred = /^(IndexTTS|豆包)/.test(JSON.parse(fs.readFileSync(path.join(NEW, 'episodes', id + '.json'))).voices.A) ? 1 : 0; // AI 配音要写明
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  /* 先用旧声音听一段，并等旧音频存进手机 */
  const open = async (at = 120) => {
    eps = OLD; delay = 0; const c = await b.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true, colorScheme: 'dark' });
    await c.route(/youtube/, r => r.abort()); await c.addInitScript(() => localStorage.setItem('app-heard', '{"AI 基础":1}')); const p = await c.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message)); p.setDefaultTimeout(8000);
    await p.goto(U); await p.tap('#tab-p'); await p.tap('.tp[data-t="AI 基础"]'); await p.locator('.ls .in').first().tap();
    await p.waitForFunction(() => { const a = document.getElementById('au'); return !a.paused && a.duration; });
    await p.waitForFunction(async rev => { const c = await caches.open('app-audio'); return (await c.keys()).some(k => /ai-01.*mp3/.test(k.url) && k.url.includes(rev)); }, o.rev, { timeout: 20000 });
    await p.evaluate(t => { document.getElementById('au').currentTime = t; }, at); await p.waitForTimeout(600); return { p, c };
  };
  const au = p => p.evaluate(() => { const a = document.getElementById('au'); return { src: a.currentSrc, on: !a.paused, t: a.currentTime, d: a.duration }; });
  const isNew = p => p.waitForFunction(rev => { const a = document.getElementById('au'); return a.currentSrc.includes(rev) && a.duration > 0; }, n.rev, { timeout: 8000 }).then(() => true, () => false);
  const near = (t, w, d = 6) => Math.abs(t - w) < d;
  const reader = async (p, m) => { await p.tap('#docbtn'); const s = p.locator(`#reader-seg [data-m=${m}]`); if (await s.getAttribute('aria-pressed') !== 'true') await s.tap(); };
  const seenAgain = p => p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  try {
    ok(o.rev !== n.rev && o.duration !== n.duration, `旧新两版不同：${o.duration} 秒、${n.duration} 秒`);
    for (const d of [400, 3000]) {
      const { p, c } = await open(); await p.evaluate(() => document.getElementById('au').pause()); await p.waitForTimeout(300);
      eps = NEW; delay = d; await p.reload(); await p.tap('#mini .pp'); await p.waitForTimeout(150);
      ok((await au(p)).src.includes(o.rev), `目录慢 ${d / 1000} 秒：点播放时手机里还只有旧的`);
      ok(await isNew(p), `目录慢 ${d / 1000} 秒：目录一到就换成新声音`); await p.waitForTimeout(700); const a = await au(p);
      ok(a.on && near(a.t, 120 * n.duration / o.duration, 6 + d / 1000), `接着放，位置按总长折算（旧 120 秒，新 ${a.t.toFixed(1)} 秒）`);
      await p.waitForTimeout(1500); ok(!await p.evaluate(async rev => (await (await caches.open('app-audio')).keys()).some(k => k.url.includes(rev)), o.rev), '旧声音的存档清掉了'); ok(!p.errs.length, '0 报错 ' + p.errs); await c.close();
    }
    { const { p, c } = await open(); await reader(p, 'text'); await p.waitForSelector('.line'); ok(!await p.locator('.cred').count(), '换之前：旧文稿，没有新配音说明');
      eps = NEW; await seenAgain(p); ok(await isNew(p), '正开着文稿听：声音换新'); await p.waitForTimeout(800);
      const first = JSON.parse(fs.readFileSync(path.join(NEW, 'episodes', id + '.json'))).transcript;
      ok(await p.locator('.cred').count() === cred && await p.locator('.line').count() === first.length && await p.locator('.line').nth(3).evaluate(e => { const c = e.cloneNode(true); c.querySelectorAll('sup').forEach(x => x.remove()); return c.textContent; }) === first[3].text.replace(/\[\d+\]/g, ''), '文稿跟着换成新的一版，配音说明和声音对得上');
      await p.locator('.line').nth(6).evaluate(e => e.scrollIntoView({ block: 'center' })); await p.locator('.line').nth(6).locator('.sn').first().tap(); await p.waitForTimeout(500); const a = await au(p);
      ok(near(a.t, first[6].t, 2) && a.src.includes(n.rev), `点第 7 句从新稿的位置听（${a.t.toFixed(1)}，应为 ${first[6].t}）`); ok(!p.errs.length, '0 报错 ' + p.errs); await c.close(); }
    { const { p, c } = await open(); await reader(p, 'quiz'); await p.waitForSelector('.q[data-i="1"] .o'); await p.locator('.q[data-i="1"] .o').first().tap(); eps = NEW; await seenAgain(p); ok(await isNew(p), '正做题：声音换新'); await p.waitForTimeout(800);
      ok(await p.locator('.q[data-i="1"] .why').count() === 1, '答过的题没丢'); await p.locator('.q[data-i="1"] [data-go=hear]').tap(); await p.waitForTimeout(500); const q = JSON.parse(fs.readFileSync(path.join(NEW, 'episodes', id + '.json'))).quiz, a = await au(p); ok(a.t >= q[0].t - 1 && a.t <= q[1].t && a.src.includes(n.rev), `「重听这段」落在新声音对应的一段（${a.t.toFixed(0)} 秒，第 2 题在 ${q[1].t} 秒）`); await c.close(); }
    { const { p, c } = await open(); await p.evaluate(() => document.getElementById('au').pause()); await p.waitForTimeout(1500); eps = NEW; await c.setOffline(true); await p.reload(); await p.waitForTimeout(800); await p.tap('#mini .pp'); await p.waitForTimeout(600);
      let a = await au(p); ok(a.on && a.src.includes(o.rev), '没网重开：先放手机里存的旧声音 '); await c.setOffline(false); ok(await isNew(p), '网一回来就取新目录、换成新声音'); await p.waitForTimeout(600); a = await au(p); ok(a.on && near(a.t, 120 * n.duration / o.duration, 8), '位置接得上 ' + a.t.toFixed(1)); await c.close(); }
    { const { p, c } = await open(); await p.evaluate(() => { const f = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { const e = new DOMException('x', 'NotAllowedError'); this.pause(); return Promise.reject(e); }; window.fix = () => { HTMLMediaElement.prototype.play = f; }; });
      eps = NEW; await seenAgain(p); ok(await isNew(p), '系统不让自己出声时：也已换成新声音'); await p.waitForTimeout(500); let a = await au(p); ok(!a.on && near(a.t, 120 * n.duration / o.duration), '停在折算后的位置 ' + a.t.toFixed(1)); ok(await p.getAttribute('#play', 'aria-label') === '播放', '按钮显示「播放」'); await p.evaluate(() => fix()); await p.tap('#play'); await p.waitForTimeout(500); a = await au(p); ok(a.on && near(a.t, 120 * n.duration / o.duration, 8), '点播放接着放'); await c.close(); }
    for (const how of ['404', 'hang']) {
      const { p, c } = await open(); stall = how; eps = NEW; await reader(p, 'text'); await p.waitForSelector('.line'); await seenAgain(p); await p.waitForTimeout(2500); let a = await au(p); const w = how === '404' ? '取不到（404）' : '一直不回';
      ok(a.on && a.src.includes(o.rev) && near(a.t, 123, 5), `新声音${w}：旧声音照常放，不断（${a.t.toFixed(1)} 秒）`); ok(!await p.locator('.cred').count(), '文稿也还是和声音配套的旧稿');
      ok(await p.evaluate(async rev => (await (await caches.open('app-audio')).keys()).some(k => /ai-01.*mp3/.test(k.url) && k.url.includes(rev)), o.rev), '旧存档还留着');
      await p.evaluate(() => document.getElementById('au').pause()); await p.waitForTimeout(400); await p.evaluate(() => App.ep.toggle()); await p.waitForTimeout(500); a = await au(p); ok(a.on && a.src.includes(o.rev), '暂停再播也照常');
      stall = ''; await seenAgain(p); ok(await isNew(p), '网好了：换成新声音'); await p.waitForTimeout(1200); a = await au(p); ok(a.on && near(a.t, 124 * n.duration / o.duration, 8) && await p.locator('.cred').count() === cred, `位置接得上，文稿也换了（${a.t.toFixed(1)} 秒）`);
      ok(!await p.evaluate(async rev => (await (await caches.open('app-audio')).keys()).some(k => k.url.includes(rev)), o.rev), '旧存档清掉了'); ok(!p.errs.length, '0 报错 ' + p.errs); await c.close();
    }
    { const { p, c } = await open(); await reader(p, 'text'); await p.waitForSelector('.line'); await p.evaluate(() => { const a = document.getElementById('au'); a.currentTime = a.duration - .5; }); await p.waitForFunction(() => document.getElementById('au').ended); await p.waitForTimeout(300);
      eps = NEW; await seenAgain(p); await p.waitForTimeout(2500); await p.tap('#reader-mini .pp'); await p.waitForTimeout(1200); const a = await au(p); ok(a.on && /ai-02/.test(a.src) && a.src.includes(N['ai-02-ai-map'].rev), '听完停住后换了版：点播放仍接第 2 集，用的是新声音 ' + a.src.slice(-40));
      ok(await p.evaluate(rev => JSON.parse(localStorage['app-eps']).find(e => /ai-01/.test(e.id)).rev === rev, n.rev), '第 1 集也已是新版'); ok(!p.errs.length, '0 报错 ' + p.errs); await c.close(); }
    { const { p, c } = await open(); hits = []; await seenAgain(p); await p.waitForTimeout(800); const a = await au(p); ok(a.on && a.src.includes(o.rev) && near(a.t, 122, 4), '没换新版时：照常放，不重新装载'); await c.close(); }
  } catch (e) { ok(false, '中断：' + e.message.split('\n').slice(0, 4).join(' ')); }
  console.log(`共 ${total} 项，失败 ${bad} 项`); await b.close(); srv.close(); process.exit(bad ? 1 : 0);
})();
