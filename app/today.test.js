// 总开关 FEED 关掉后的「今天」页（5.0 的样子）：点掉、撤回、历史、换天、断网、过期、条数、长标题、升级。用法：NODE_PATH=$(npm root -g) node app/today.test.js （SHOTS=截图目录）
'use strict';
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), OUT = process.env.SHOTS || path.join(require('os').tmpdir(), 'today-shots'); fs.mkdirSync(OUT, { recursive: true });
let total = 0, bad = 0; const ok = (c, m) => { total++; if (!c) bad++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.mp3': 'audio/mpeg', '.png': 'image/png' };
const day = n => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(Date.now() + n * 864e5);
const X = (id, o) => ({ id, type: '读', topic: '生物', title: '标题' + id, by: '来源', text: ['第一句。', '第二句。'], url: 'https://example.com/' + id, act: '看原文', ...o });
const THREE = [X('a', { type: '看', topic: '看懂世界', title: '全球陷入国债危机，各国政府怎么救？', by: '小Lin说', url: 'https://www.youtube.com/watch?v=6YIsxfqqMiU', act: '去 YouTube 看' }),
  X('b', { type: '做', topic: 'AI 前沿', title: '领 Claude 送的一次额度重置', until: new Date(Date.now() + 3 * 864e5).toISOString() }), X('c', { title: 'AI 提了几百个生物学猜想，有一个讲 RNA 剪接', lang: '原文是英文' })];
let today = null;
const srv = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]); let f = path.join(ROOT, u);
  if (/today\.json$/.test(u)) { if (!today) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': T['.json'] }); return r.end(typeof today === 'string' ? today : JSON.stringify(today)); }
  if (/queue-59\.js$/.test(u)) { r.writeHead(200, { 'content-type': T['.js'], 'cache-control': 'no-store' }); return r.end(fs.readFileSync(f, 'utf8').replace('FEED = TODAY && true', 'FEED = false')); }
  if (/picks2\.json$/.test(u)) f = path.join(__dirname, 'test-picks.json');
  if (/[\\/]$/.test(f)) f += 'index.html';
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': T[path.extname(f)] || 'text/plain', 'cache-control': 'no-store' }); r.end(fs.readFileSync(f));
});
(async () => {
  await new Promise(r => srv.listen(0, r)); const U = `http://localhost:${srv.address().port}/app/`, b = await chromium.launch();
  const open = async (o = {}) => {
    const c = await b.newContext({ viewport: { width: o.w || 390, height: o.h || 664 }, hasTouch: true, isMobile: true, colorScheme: o.dark ? 'dark' : 'light', serviceWorkers: o.sw ? 'allow' : 'block', deviceScaleFactor: 2 });
    await c.route(/^https:\/\//, r => r.abort()); if (o.seed) await c.addInitScript(s => { if (!localStorage.getItem('seeded')) { localStorage.setItem('seeded', '1'); for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); } }, o.seed);
    const p = await c.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message)); await p.addInitScript(() => { window.OPENED = []; window.open = u => { OPENED.push(u); return null; }; });
    p.on('console', m => process.env.DBG && console.log(m.text())); await p.goto(U); await p.waitForTimeout(900); return { c, p };
  };
  const cards = p => p.$$eval('.nt1 b', e => e.map(x => x.textContent)), shot = (p, n) => p.screenshot({ path: path.join(OUT, n + '.png') });
  const cur = p => p.getAttribute('.tabs [aria-current=true]', 'data-tab'), tick = (p, i = 0) => p.locator('.nt1 .ok1').nth(i).tap();
  const inside = p => p.evaluate(() => { const W = innerWidth, t = document.getElementById('tabs').getBoundingClientRect(); return document.documentElement.scrollWidth <= W && t.bottom <= innerHeight + 1 && [...document.querySelectorAll('.nt1,.tabs button,.day')].every(e => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= W + 1; }); });
  try {
    today = { v: 1, date: day(0), items: THREE };
    { const { p, c } = await open({ dark: true }); ok(await cur(p) === 't', '有没点掉的，打开先到「今天」'); ok((await cards(p)).length === 3, '3 条都在'); ok(await p.locator('.nt1.on').count() === 1 && await p.locator('.nt1.on p').count() === 2, '只有第一条展开'); await shot(p, '1_打开');
      ok(await p.locator('#home button:visible, #home a:visible').count() === 10, '能点的：3 条、3 个对勾、1 个去看、3 个页签');
      await p.locator('.nt1 .tt').nth(1).tap(); ok(await p.locator('.nt1').nth(1).evaluate(e => e.classList.contains('on')) && await p.locator('.nt1.on').count() === 1, '点第二条，它展开，第一条收起'); ok(/要做，\d+ 月 \d+ 日 \d\d:\d\d 前/.test(await p.locator('.nt1 small').nth(1).textContent()), '要做的写明到几点'); await shot(p, '2_展开第二条');
      await p.locator('.nt1 .tt').nth(0).tap(); await p.tap('.ta'); ok((await p.evaluate(() => OPENED))[0] === 'https://www.youtube.com/watch?v=6YIsxfqqMiU', 'YouTube 的直接过去看'); ok((await cards(p)).length === 3 && !await p.locator('iframe').count(), '点开不会自己点掉，也没有嵌播放器');
      const op = () => p.evaluate(() => JSON.parse(localStorage.getItem('app-today-open') || '{}')); const o1 = await op(); ok(o1.a > 0 && Object.keys(o1).length === 1, '点开过的只在本机记下 id 和时间'); await p.tap('.ta'); ok((await op()).a === o1.a, '再点开不改第一次的时间'); await p.evaluate(() => { OPENED.length = 1; });
      await tick(p); ok((await cards(p)).length === 2 && /点掉了 1 条/.test(await p.textContent('#toast')), '点对勾，那条消失'); await shot(p, '3_点掉');
      ok(await p.evaluate(() => { const t = document.getElementById('toast').getBoundingClientRect(); return [...document.querySelectorAll('.nt1 button,.tabs button,.mini button')].every(e => { const r = e.getBoundingClientRect(); return r.bottom <= t.top || r.top >= t.bottom; }); }), '提示不盖住按钮');
      await p.tap('#toast button'); ok((await cards(p)).length === 3, '撤回就回来'); await p.waitForTimeout(350);
      await tick(p); await p.waitForTimeout(350); await tick(p); ok(/点掉了 2 条/.test(await p.textContent('#toast')) && (await cards(p)).length === 1, '连着点掉两条'); await p.tap('#toast button'); ok((await cards(p)).length === 3, '一次撤回两条');
      await p.waitForTimeout(350); await p.locator('.nt1 .ok1').first().evaluate(e => e.click()); await p.locator('.nt1 .ok1').first().evaluate(e => e.click()); ok((await cards(p)).length === 2, '手抖连点两下只掉一条');
      await p.waitForTimeout(5300); ok(await p.locator('#toast').isHidden(), '提示约 5 秒后自己消失'); await tick(p); await p.waitForTimeout(350); await tick(p); ok(/今天看完了/.test(await p.textContent('#pg')), '全点掉显示看完了'); await p.waitForTimeout(5200); await shot(p, '4_看完');
      await p.reload(); await p.waitForTimeout(800); ok(await cur(p) === 'v', '看完后打开回到平时那页'); await p.tap('[data-a=hist]'); if (await p.locator('[data-h=off]').count()) await p.tap('[data-h=off]'); const H = await p.$$eval('#sheet .nt1 b', e => e.map(x => x.textContent)); ok(H.length === 3 && H.some(t => /国债/.test(t)), '3 条都进了「历史」'); await shot(p, '5_历史');
      ok(await p.locator('#sheet .nt1:has-text("RNA") .in').getAttribute('href') === 'https://example.com/c', '历史里能再打开原文'); await p.locator('#sheet .nt1:has-text("RNA") .in').evaluate(e => { e.addEventListener('click', v => v.preventDefault()); e.click(); }); ok(await p.evaluate(() => JSON.parse(localStorage.getItem('app-today-open')).c > 0), '点原文链接也记下'); await p.locator('#sheet .nt1:has-text("国债") .in').tap(); ok((await p.evaluate(() => OPENED)).length === 1, '历史里的 YouTube 也能再打开'); ok(!p.errs.length, '0 报错 ' + p.errs); await c.close(); }
    { const { p, c } = await open(); await tick(p);
      today = { v: 1, date: day(1), items: [X('n1')] }; await p.evaluate(d => { const R = Date.now, D = 864e5; Date.now = () => R() + D; const F = Intl.DateTimeFormat; Intl.DateTimeFormat = function (l, o) { const f = new F(l, o); return { format: x => f.format(x instanceof Date || x == null ? new Date(Date.now()) : x), formatToParts: x => f.formatToParts(x) }; }; document.dispatchEvent(new Event('visibilitychange')); });
      await p.waitForTimeout(600); ok((await cards(p)).join() === '标题n1', '换天后只剩新的一条'); await p.tap('#tab-v'); await p.tap('[data-a=hist]'); if (await p.locator('[data-h=off]').count()) await p.tap('[data-h=off]'); const h = await p.$$eval('#sheet .nt1', e => e.map(x => x.textContent)); ok(h.length === 3 && h.filter(t => /没点开/.test(t)).length === 2 && h.filter(t => /点掉了/.test(t)).length === 1, '前一天没点掉的也进历史，并写明'); ok(!p.errs.length, '0 报错 ' + p.errs); await c.close(); }
    { today = { v: 1, date: day(0), items: THREE }; const { p, c } = await open({ sw: true }); await p.waitForTimeout(1200); await c.setOffline(true); await p.reload(); await p.waitForTimeout(1200); ok(await cur(p) === 't' && (await cards(p)).length === 3, '断网打开还有上次存下的'); await c.setOffline(false); today = null; await c.close(); }
    { today = { v: 1, date: day(-1), items: THREE }; const { p, c } = await open(); ok(await cur(p) === 'v', '只有昨天的，不抢着打开'); await p.tap('#tab-t'); const [, m, d] = day(-1).split('-'); ok((await p.textContent('.day')).startsWith(`${+m} 月 ${+d} 日`), '标的是它自己的日期'); for (let i = 0; i < 3; i++) { await tick(p); await p.waitForTimeout(350); } ok(/今天的还没到/.test(await p.textContent('#pg')), '昨天的点完，说明今天的还没到'); await c.close(); }
    { today = { v: 1, date: day(0), items: [X('x', { until: '2020-01-01T00:00:00Z' }), X('y')] }; const { p, c } = await open(); ok((await cards(p)).join() === '标题y', '过期的不显示'); await c.close(); }
    { today = { v: 1, date: day(0), items: [] }; const { p, c } = await open(); ok(await cur(p) === 'v', '0 条时打开照旧'); await p.tap('#tab-t'); ok(/今天没有值得看的/.test(await p.textContent('#pg')), '0 条写没有值得看的'); await shot(p, '6_没有'); await c.close(); }
    { today = '{坏的'; const { p, c } = await open(); await p.tap('#tab-t'); ok(/没取到/.test(await p.textContent('#pg')) && !p.errs.length, '文件坏了不出错'); await c.close(); }
    { today = { v: 1, date: day(0), items: [X('evil', { title: '<img src=x onerror=alert(1)>', url: 'javascript:alert(1)' }), X('evil'), { id: 'no' }, X('p', { type: '看', url: 'https://film.test/a.mp4', title: '能在这里放的', topic: '太空' }), X('q'), X('r')] }; const { p, c } = await open(); const cs = await cards(p);
      ok(cs.length === 3 && cs[0] === '<img src=x onerror=alert(1)>' && !await p.locator('.nt1 img').count(), '标题当文字，重复和缺标题的跳过，最多 3 条'); ok(!await p.locator('.ta').count(), '不是 https 的链接不收');
      await p.locator('.nt1 .tt').nth(1).tap(); await p.tap('.ta'); await p.waitForTimeout(400); ok(await p.locator('.stage').count() === 1 && /能在这里放的/.test(await p.textContent('.vt')), '能在 App 里放的在 App 里放'); ok(await p.textContent('[data-a=fin]') === '看完了', '看完不会接到别的片'); await p.tap('.hd button:has-text("返回")'); await p.waitForTimeout(400); ok(await cur(p) === 't' && (await cards(p)).length === 3, '返回还在「今天」');
      await p.tap('#tab-v'); await p.waitForTimeout(200); ok(!/太空/.test(await p.textContent('#pg')), '不混进片单的主题'); await tick2(p); ok(await p.locator('#sheet .nt1:has-text("能在这里放的")').count() === 1, '历史里不重复 ' + await p.textContent('#sheet')); ok(!p.errs.length, '0 报错 ' + p.errs); await c.close(); }
    { today = { v: 1, date: day(0), items: THREE.map(x => ({ ...x, title: x.title + '，'.concat('这是一个特别特别长的标题'.repeat(3)) })) };
      for (const [w, h] of [[390, 844], [375, 553], [320, 568], [568, 320], [750, 340]]) for (const dark of [false, true]) { const { p, c } = await open({ w, h, dark }); ok(await inside(p), `${w}×${h} ${dark ? '深色' : '浅色'} 长标题不出屏`); const last = p.locator('.nt1 .ok1').nth(2); await last.scrollIntoViewIfNeeded(); await last.tap(); ok((await cards(p)).length === 2, '最后一条滚得到、点得掉'); await c.close(); }
      today.items = THREE; for (const [w, h] of [[390, 844], [375, 553], [568, 320]]) for (const dark of [false, true]) { const { p, c } = await open({ w, h, dark }); await shot(p, `${w}x${h}_${dark ? '深' : '浅'}`); await c.close(); } }
    { const { p, c } = await open({ seed: { 'app-heard': '{"AI 基础":1}', 'app-tab': '"p"', 'app-pos': JSON.stringify({ 'ai-03-neural-net': { t: 150, at: Date.now() } }), 'app-hist': JSON.stringify({ 'ep:ai-03-neural-net': Date.now() }) } }); ok(await cur(p) === 't' && /神经网络/.test(await p.textContent('#mini')), '接着听的细条还在'); await p.locator('#mini .ct').waitFor(); await tick(p); await p.waitForTimeout(350); await tick(p); await p.waitForTimeout(350); await tick(p); await p.reload(); await p.waitForTimeout(800); ok(await cur(p) === 'p', '点完后回到平时用的「听播客」');
      const dump = await p.evaluate(() => { let t = ''; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async x => { t = x; } } }); App.vid.openMoveSheet(); document.querySelector('#sheet .go').click(); return t; }); const q = await open(); await q.p.evaluate(t => { App.vid.openMoveSheet(); document.getElementById('import').value = t; document.querySelectorAll('#sheet .go')[1].click(); }, dump); await q.p.waitForTimeout(400); ok(/今天看完了/.test(await q.p.textContent('#pg')), '搬到另一台，点掉的也跟着'); await q.c.close(); await c.close(); }
  } catch (e) { ok(false, '中断：' + e.stack.split('\n').slice(0, 6).join(' ')); }
  console.log(`共 ${total} 项，失败 ${bad} 项`); await b.close(); srv.close(); process.exit(bad ? 1 : 0);
  async function tick2(p) { await p.tap('#tab-t'); await p.locator('.nt1 .ok1').nth(1).tap(); await p.tap('#tab-v'); await p.tap("[data-a=hist]"); if (await p.locator("[data-h=off]").count()) await p.tap("[data-h=off]"); }
})();
