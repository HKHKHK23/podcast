// 5.2 手势：点开、左滑收走、右滑想看、撤回、不抢竖滑和边缘返回、长按和键盘、听完的主题收起。用法：NODE_PATH=$(npm root -g) node app/swipe.test.js （SHOTS=截图目录）
'use strict';
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), OUT = process.env.SHOTS || path.join(require('os').tmpdir(), 'swipe-shots'); fs.mkdirSync(OUT, { recursive: true });
let total = 0, bad = 0; const ok = (c, m) => { total++; if (!c) bad++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.mp3': 'audio/mpeg', '.png': 'image/png' };
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(Date.now());
const X = (id, o) => ({ id, zone: '图文', topic: '生物', pub: '2026-12-21', title: '标题' + id, by: '来源', lang: '英文', text: ['这里写讲了什么，一到两句，长一点才像真的内容，大概这么长就差不多了。'], why: '有什么用，写一句。', url: 'https://example.com/' + id, ...o });
const TED = 'https://www.ted.com/talks/roman_mars_why_city_flags_may_be_the_worst_designed_thing_you_ve_never_noticed', YT = 'https://www.youtube.com/watch?v=A_5xGnBny0k&t=625s';
const items = [X('a0'), X('ted', { media: '视频', topic: '看懂世界', url: TED, lang: '中文字幕', dur: 1088 }), X('yt', { media: '视频', topic: 'AI 前沿', url: YT, dur: 2247 }), X('pod', { media: '播客', topic: '科技访谈', ep: 'new-1', url: 'https://www.youtube.com/watch?v=mh9vt-T2h9I', lang: '中文', dur: 3000 }), X('sky', { media: '视频', topic: '太空', url: 'https://www.ted.com/talks/abc_def' }), ...Array.from({ length: 10 }, (_, i) => X('b' + i))];
let feed = { v: 2, date: day, items }, shows = null;
const srv = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]); let f = path.join(ROOT, u);
  const js = o => { r.writeHead(200, { 'content-type': T['.json'], 'cache-control': 'no-store' }); r.end(JSON.stringify(o)); };
  if (/feed\.json$/.test(u)) return js(feed);
  if (/shows\.json$/.test(u)) return js(shows);
  if (/[\\/]$/.test(f)) f += 'index.html';
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': T[path.extname(f)] || 'text/plain', 'cache-control': 'no-store' }); r.end(fs.readFileSync(f));
});
(async () => {
  const real = JSON.parse(fs.readFileSync(path.join(ROOT, 'episodes/shows.json'), 'utf8'));
  const newEp = { ...real.episodes[0], id: 'new-1', title: '新到的一集', ask: true }; delete newEp.from; delete newEp.old;
  shows = { v: 1, episodes: [newEp, ...real.episodes] };
  await new Promise(r => srv.listen(0, r)); const U = `http://localhost:${srv.address().port}/app/`, b = await chromium.launch();
  const open = async (o = {}) => {
    const c = await b.newContext({ viewport: { width: o.w || 390, height: o.h || 844 }, hasTouch: true, isMobile: true, colorScheme: o.light ? 'light' : 'dark', serviceWorkers: 'block', deviceScaleFactor: 2, reducedMotion: o.calm ? 'reduce' : 'no-preference' });
    await c.route(/^https:\/\//, r => r.abort());
    await c.addInitScript(s => { window.OPENED = []; window.open = u => { OPENED.push(u); return null; }; document.addEventListener('click', e => { const a = e.target.closest?.('a[target]'); if (a) { if (!e.defaultPrevented) OPENED.push(a.href); e.preventDefault(); } }); if (!localStorage.getItem('seeded')) { localStorage.setItem('seeded', '1'); for (const [k, v] of Object.entries(s)) localStorage.setItem(k, JSON.stringify(v)); } }, o.seed || {});
    const p = await c.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message)); await p.goto(U); await p.waitForTimeout(700);
    p.cdp = await c.newCDPSession(p); return { c, p };
  };
  const ids = p => p.$$eval('.nt1', e => e.map(x => x.dataset.id)), shot = (p, n) => p.screenshot({ path: path.join(OUT, n + '.png') });
  const get = (p, k) => p.evaluate(k => JSON.parse(localStorage.getItem('app-' + k) || 'null'), k);
  const t0 = (p, type, x, y) => p.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x, y }] });
  const drag = async (p, id, dx, o = {}) => {
    const e = p.locator(`.nt1[data-id="${id}"]`); await e.scrollIntoViewIfNeeded(); const r = await e.boundingBox(), y = r.y + Math.min(r.height / 2, 60), x = o.x ?? (dx < 0 ? r.x + r.width - 40 : r.x + 40);
    await t0(p, 'touchStart', x, y); const n = o.n || 10; for (let i = 1; i <= n; i++) { await t0(p, 'touchMove', x + dx * i / n, y + (o.dy || 0) * i / n); await p.waitForTimeout(14); }
    if (o.back != null) await t0(p, 'touchMove', x + o.back, y); if (!o.stay) { await t0(p, 'touchEnd'); await p.waitForTimeout(1200); }
  };
  const toast = async p => await p.locator('#toast').isVisible() ? p.textContent('#toast span') : '';
  const tile = async (p, t) => (await p.$$eval('.tp b', e => e.map(x => x.textContent))).includes(t);
  try {
    { const { p, c } = await open();
      ok(await p.locator('.ok1,.ta').count() === 0 && await p.locator('.fd button:visible').evaluateAll(l => l.filter(e => !e.matches('.tx9,.in') && e.offsetWidth > 2).length) === 0, '每条只有两处能点：文字和圆钮');
      ok(/左滑收走/.test(await p.textContent('.sep.l')), '第一次打开说一次怎么用'); await shot(p, '1_图文');
      ok(!await p.locator('[data-id=ted]').count() && await p.locator('[data-id=a0] .in svg.f').count() === 0, '文章是文字标记，页里没有视频'); await p.tap('#tab-v'); ok(await p.locator('[data-id=ted] .in svg.f').count() === 1 && /18 分钟/.test(await p.textContent('[data-id=ted] small')) && /YouTube/.test(await p.textContent('[data-id=yt] small')), '能放的是播放标记；写着时长，去 YouTube 的先说'); await p.tap('#tab-t');
      await p.locator('.in[data-id=a0]').tap(); ok((await p.evaluate(() => OPENED)).join() === 'https://example.com/a0', '点整张卡片打开原文'); ok((await get(p, 'today-open')).a0 > 0, '记下点开过'); await p.waitForTimeout(700); ok(!(await ids(p)).includes('a0'), '点开过的走了'); await p.evaluate(() => { for (const k of ['app-today-open', 'app-today-seen']) localStorage.removeItem(k); }); await p.reload(); await p.waitForTimeout(700); await p.evaluate(() => OPENED.push('x'));
      await drag(p, 'a0', -60); ok((await ids(p))[0] === 'a0' && await p.$eval('[data-id=a0] .cd', e => e.getBoundingClientRect().left) < 25, '划一点点松手，弹回原处'); ok((await p.evaluate(() => OPENED)).length === 1, '划过不算点');
      await drag(p, 'a0', -150, { stay: 1 }); ok(await p.textContent('[data-id=a0] .un') === '收走' && await p.locator('.nt1.sw.rdy[data-id=a0]').count() === 1, '划的时候底下写着收走'); await shot(p, '2_左滑中'); await t0(p, 'touchMove', 330, 200); await t0(p, 'touchCancel'); await p.waitForTimeout(300); ok((await ids(p))[0] === 'a0', '系统打断时不收走');
      await drag(p, 'a0', -160, { back: -30 }); ok((await ids(p))[0] === 'a0', '划过去又划回来，不收走');
      await drag(p, 'a0', -200); ok(!(await ids(p)).includes('a0') && await toast(p) === '收走了 1 条', '左滑收走'); await p.tap('#toast button:has-text("撤回")'); await p.waitForTimeout(150); ok((await ids(p))[0] === 'a0', '撤回');
      await drag(p, 'a0', 200); ok((await ids(p))[0] === 'a0' && !await p.locator('.nt1.sw').count() && !await toast(p), '文章右滑没有反应');
      const y0 = await p.$eval('.fd', e => e.scrollTop); await drag(p, 'a0', -30, { dy: -260 }); await p.waitForTimeout(300); ok((await p.$eval('.fd', e => e.scrollTop)) > y0 + 100 && (await ids(p))[0] === 'a0', '斜着往上推照常滚，不收走'); await p.$eval('.fd', e => { e.scrollTop = 0; });
      await p.tap('#tab-v'); for (const x of [6, 384]) await drag(p, 'ted', x < 200 ? 220 : -220, { x }); ok((await ids(p)).includes('ted'), '从屏幕边缘起手的不管，留给系统返回');
      await drag(p, 'ted', 150, { stay: 1 }); ok(await p.textContent('[data-id=ted] .un') === '想看看懂世界' && await p.locator('.nt1.yes.rdy[data-id=ted]').count() === 1, '右滑时写着放到哪'); await shot(p, '3_右滑中'); await t0(p, 'touchEnd'); await p.waitForTimeout(1200);
      ok(!(await ids(p)).includes('ted') && await toast(p) === '放进视频的「看懂世界」了', '右滑想看'); await shot(p, '4_放进去了');
      await p.tap('#toast button:has-text("撤回")'); await p.waitForTimeout(150); ok((await ids(p)).includes('ted') && !(await p.evaluate(() => App.vid.list().some(x => /roman_mars/.test(x.id)))), '撤回后两边都还原');
      await drag(p, 'ted', 200); await drag(p, 'yt', 200); ok(await toast(p) === '放进视频的「AI 前沿」了', 'YouTube 的也能放进去'); await drag(p, 'sky', 200); ok((await ids(p)).includes('sky'), '没有的主题不新建，右滑不动');
      await p.tap('#tab-p'); ok(!await p.locator('#pg .nt1').count(), '播客页没有单独的清单'); await p.locator('.tp', { hasText: '科技访谈' }).tap(); await p.waitForTimeout(200); const n0 = (await ids(p)).length; ok((await ids(p))[0] === 'new-1', '新到的一集直接在主题最前面'); await drag(p, 'new-1', 200); ok((await ids(p)).length === n0 && !await p.locator('.nt1.sw').count(), '播客右滑没有反应'); await p.tap('.bk'); await p.waitForTimeout(300);
      await p.tap('.bar [data-a=hist]'); const hp = await p.textContent('#sheet'); await p.goBack(); await p.waitForTimeout(200); await p.tap('#tab-v'); await p.tap('.bar [data-a=hist]'); const h = await p.textContent('#sheet'); ok(/标题ted.*想看/.test(h) && !/新到的一集/.test(hp + h), '视频的「看过」里写着想看，没听的播客不在「看过」里'); await shot(p, '5_视频历史'); await p.goBack(); await p.waitForTimeout(200);
      await p.tap('#tab-v'); await p.locator('.tp', { hasText: '看懂世界' }).tap(); ok(/标题ted/.test(await p.textContent('.ls .nt1')), '视频主题里排最前'); await shot(p, '6_视频主题'); await p.goBack(); await p.waitForTimeout(200);
      await p.locator('.tp', { hasText: 'AI 前沿' }).tap(); await p.locator('.nt1', { hasText: '标题yt' }).locator('.in').tap(); await p.waitForTimeout(700); ok(/A_5xGnBny0k.*t=625/.test((await p.evaluate(() => OPENED)).at(-1)) && !await p.evaluate(() => App.fullMode()), '点它去 YouTube 那一段'); ok(!await p.locator('#pg .nt1', { hasText: '标题yt' }).count(), '去过就收走'); await p.goBack(); await p.waitForTimeout(200);
      await p.tap('#tab-p'); await p.locator('.tp', { hasText: '科技访谈' }).tap(); ok(/新到的一集/.test(await p.textContent('.ls')), '播客主题里有它'); await p.goBack();
      await p.reload(); await p.waitForTimeout(700); ok(!/左滑收走/.test(await p.textContent('#pg')) && await p.locator('.fd').count() === 1, '下次打开不再说怎么用'); ok(await p.evaluate(() => App.vid.list().some(x => /roman_mars/.test(x.id) && !x.old && x.topic === '看懂世界')) && await p.evaluate(() => App.ep.list().some(x => x.id === 'new-1' && !x.old)), '重开后都还在');
      const dump = await p.evaluate(() => JSON.stringify(App.today.dump())); ok(/roman_mars/.test(dump), '搬设备时带上'); ok(!p.errs.length, '0 报错 ' + p.errs); await c.close(); }
    { const { p, c } = await open(); ok(await p.evaluate(() => App.ep.list().some(x => x.id === 'new-1' && !x.old)), '新到的一集不用先说想听');
      await p.tap('#tab-v'); const r = await p.locator('.nt1[data-id=ted]').boundingBox(); await t0(p, 'touchStart', 200, r.y + 40); await p.waitForTimeout(700); ok(await p.locator('#sheet [data-m]').count() === 2, '长按出来想看和收走'); await t0(p, 'touchEnd'); await p.waitForTimeout(500); ok(await p.locator('#sheet [data-m]').count() === 2 && !(await p.evaluate(() => OPENED)).length, '抬手不会误点'); await shot(p, '7_长按'); await p.tap('#sheet [data-m=want]'); await p.waitForTimeout(200); ok(!(await ids(p)).includes('ted') && /看懂世界/.test(await toast(p)), '菜单里选想看'); await p.tap('#tab-t');
      await p.focus('.alt[data-id=a0]'); await p.keyboard.press('Enter'); await p.waitForTimeout(150); ok(await p.locator('#sheet [data-m]').count() === 1, '键盘和读屏也能打开，文章只有收走'); await p.tap('#sheet [data-m=off]'); await p.waitForTimeout(200); ok(!(await ids(p)).includes('a0'), '菜单里选收走'); ok(!p.errs.length, '0 报错 ' + p.errs); await c.close(); }
    { const { p, c } = await open(); for (const id of ['b0', 'b1', 'b2']) await drag(p, id, -200); ok(/^收走了 [23] 条$/.test(await toast(p)), '连着收几条，一起撤回：' + await toast(p)); await p.waitForTimeout(400); await p.tap('#toast button:has-text("撤回")'); await p.waitForTimeout(150); const l = await ids(p); ok(l.includes('b2') && l.includes('b1'), '一起回来 '); await c.close(); }
    { const { p, c } = await open({ calm: 1 }); await drag(p, 'a0', -200); ok(!(await ids(p)).includes('a0'), '系统设了减少动画时直接收走'); await c.close(); }
    { const { p, c } = await open({ w: 844, h: 390 }); await drag(p, 'a0', -200); ok(!(await ids(p)).includes('a0'), '横屏也能划'); await shot(p, '8_横屏'); await c.close(); }
    { /* 整套听完：三种旧数据 */
      const ALL = JSON.parse(fs.readFileSync(path.join(ROOT, 'episodes/index.json'), 'utf8')); const eps = ALL.episodes.filter(e => e.show === 'AI 基础'), done = Object.fromEntries(eps.map(e => [e.id, { t: 0, d: e.duration, done: true, hit: [] }]));
      shows = { v: 1, heard: ['AI 基础'], episodes: [newEp, ...real.episodes] };
      const mid = { [eps[2].id]: { t: 200, d: eps[2].duration, done: false, hit: [0], got: { 0: true }, pick: { 0: 1 } } };
      for (const [name, pos] of [['没听过', {}], ['听一半', mid], ['全听完', done]]) { const { p, c } = await open({ seed: { 'app-pos': pos, 'app-tab': 'p' } }); await p.tap('#tab-p'); await p.waitForTimeout(200); ok(!await tile(p, 'AI 基础') && await tile(p, '科技访谈'), name + '：AI 基础不在主页了'); const q = await get(p, 'pos'); ok(eps.every(e => q[e.id]?.done), name + '：14 集都算听完'); if (name === '听一半') { ok(q[eps[2].id].t === 200 && q[eps[2].id].got[0] === true, '停的位置和答过的题没动'); ok(await p.evaluate(() => App.ep.totalDue()) === 0, '没答的题不催'); }
        await p.tap('.bar [data-a=hist]'); ok(/看过的.*AI 基础.*听完了，14 集/.test(await p.textContent('#sheet')), name + '：在历史最上面'); if (name === '没听过') await shot(p, '9_播客历史'); await p.tap('#sheet [data-h=set]'); await p.waitForTimeout(200); ok(await p.locator('.ls .nt1').count() === 14 && !await p.locator('#sheet .r').count(), name + '：点进去能看到 14 集'); if (name === '没听过') await shot(p, '10_听完的主题'); await p.goBack(); await p.waitForTimeout(200); ok(await p.locator('.tps,.fd').count() === 1 && !await tile(p, 'AI 基础'), name + '：返回到播客主页');
        if (name === '没听过') { await p.evaluate(id => { const q = JSON.parse(localStorage.getItem('app-pos')); q[id] = { t: 100, d: q[id].d || 600, done: false, hit: [] }; localStorage.setItem('app-pos', JSON.stringify(q)); }, eps[0].id); await p.reload(); await p.waitForTimeout(700); await p.tap('#tab-p'); ok(!await tile(p, 'AI 基础') && (await get(p, 'pos'))[eps[0].id].done === false, '重听一集：主题不跳回来，也不再被改成听完');
          shows.episodes = [{ ...real.episodes[1], id: 'ai-15', show: 'AI 基础', title: '第 15 集', n: 15, ord: undefined, from: undefined, old: undefined }, ...shows.episodes]; await p.reload(); await p.waitForTimeout(700); await p.tap('#tab-p'); ok(await tile(p, 'AI 基础'), '来了新的一集，主题自己回来'); shows.episodes.shift(); }
        ok(!p.errs.length, name + '：0 报错 ' + p.errs); await c.close(); } }
    { const id = 'bannatie-222', { p, c } = await open({ seed: { 'app-pos': { [id]: { t: 300, d: 3000, done: false, hit: [] } }, 'app-hist': { ['ep:' + id]: Date.now() }, 'app-tab': 'p' } }); await p.tap('#tab-p'); ok(!await tile(p, '历史与故事'), '撤下的主题不出现'); await p.tap('.bar [data-a=hist]'); const hr = p.locator('.nt1[data-k="ep:' + id + '"]'); ok(await hr.count() === 1, '听过的那集还在历史里'); await hr.locator('.in').tap(); await p.waitForTimeout(400); ok(await p.locator('#full.ear-full').count() === 1, '还能接着听'); ok(!p.errs.length, '0 报错 ' + p.errs); await c.close(); }
    { /* 停在最底下时新内容才到，正看的那张不动 */
      feed = { v: 2, date: day, items: Array.from({ length: 7 }, (_, i) => X('b' + i)) }; const { p, c } = await open(); await p.evaluate(() => dispatchEvent(new Event('pointerdown'))); await p.$eval('.fd', e => { e.scrollTop = 1e6; }); await p.waitForTimeout(900); await p.$eval('.fd', e => { e.scrollTop = 1e6; }); await p.waitForTimeout(900);
      const at = () => p.$eval('[data-id=b6]', e => Math.round(e.getBoundingClientRect().top)), a = await at(); feed = { ...feed, items: [...Array.from({ length: 6 }, (_, i) => X('n' + i)), ...feed.items] }; await p.evaluate(() => { const R = Date.now; Date.now = () => R() + 61000; document.dispatchEvent(new Event('visibilitychange')); }); await p.waitForTimeout(700); const z = await at(); ok(Math.abs(a - z) <= 2 && (await ids(p)).includes('n0'), `停在最底下时来新的，正看的不挪（${a} → ${z}）`); await c.close(); }
    for (const gap of [0, 60, 120]) { feed = { v: 2, date: day, items: 'defgh'.split('').map(i => X(i)) }; const { p, c } = await open(); await p.$eval('.fd', e => { e.scrollTop = 0; });
      const pull = async id => { const r = await p.locator(`.nt1[data-id="${id}"]`).boundingBox(), y = r.y + 50; await t0(p, 'touchStart', 340, y); for (let x = 320; x >= 120; x -= 25) await t0(p, 'touchMove', x, y); await t0(p, 'touchEnd'); };
      await pull('d'); await p.waitForTimeout(gap); await pull('e'); await p.waitForTimeout(500); const l = await ids(p); ok(!l.includes('d') && !l.includes('e') && l.includes('f') && l.includes('g'), `第一张刚松手 ${gap} 毫秒就划第二张，两张都收走，别的没动：${l}`); ok(!p.errs.length, '0 报错 ' + p.errs); await c.close(); }
    feed = { v: 2, date: day, items };
    { const old = real.episodes.find(e => e.old && !real.episodes.some(x => !x.old && x.show === e.show)), { p, c } = await open(); const put = o => p.evaluate(([id, d, o]) => { localStorage.setItem('app-tab', '"p"'); localStorage.setItem('app-pos', JSON.stringify({ [id]: { t: 300, d, ...o } })); localStorage.setItem('app-last', JSON.stringify(id)); }, [old.id, old.duration, o]);
      await put({}); await p.reload(); await p.waitForTimeout(900); await p.tap('#tab-p'); await p.waitForTimeout(300); const m = await p.locator('#mini').textContent(); ok(m.includes(old.title), '听到一半的旧集，重开后底下能接着听：' + m); ok(!await tile(p, old.topic || old.show), '旧集的主题不回主页');
      await put({ done: true }); await p.reload(); await p.waitForTimeout(900); await p.tap('#tab-p'); await p.waitForTimeout(300); ok(!(await p.locator('#mini').textContent()).includes(old.title), '听完的旧集不再推'); await c.close(); }
    feed = { v: 2, date: day, items };
    for (const [w, h] of [[390, 844], [320, 568]]) for (const light of [true, false]) { const { p, c } = await open({ w, h, light }); await shot(p, `样_${w}_${light ? '浅' : '深'}`); const m = await p.evaluate(() => [document.documentElement.scrollWidth <= innerWidth, [...document.querySelectorAll('.cd')].every(e => e.offsetHeight >= 44)]); ok(m.every(Boolean), `${w} 宽${light ? '浅' : '深'}色不出屏`); await c.close(); }
  } catch (e) { ok(false, '中断：' + e.stack.split('\n').slice(0, 5).join(' ')); }
  console.log(`共 ${total} 项，失败 ${bad} 项`); await b.close(); srv.close(); process.exit(bad ? 1 : 0);
})();
