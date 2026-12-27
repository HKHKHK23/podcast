// 用法：NODE_PATH=$(npm root -g) node app/tube.test.js   （看视频页：点一次就播、去 YouTube 看、横屏进出同一处、失效条目撤掉）
'use strict';
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const ROOT = path.join(__dirname, '..'), OUT = process.env.SHOTS || path.join(os.tmpdir(), 'tubeshots');
fs.mkdirSync(OUT, { recursive: true });
let bad = 0, total = 0;
const ok = (c, m) => { total++; console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) bad++; };
const src = fs.readFileSync(path.join(__dirname, 'test.js'), 'utf8');
const YT = new Function('return ' + /const YT = (`[\s\S]*?`);/.exec(src)[1])();
const PICKS = { v: 1, gone: ['bili:BV1Db411T7Et:1', 'bili:BV1zMHizuEri:1'], items: [
  { url: 'https://www.youtube.com/watch?v=aaaaaaaaaa1', title: '第一条', by: '甲', dur: 300, topic: '审美', lang: '英文', gain: '看点一' },
  { url: 'https://www.youtube.com/watch?v=aaaaaaaaaa2', title: '第二条', by: '乙', dur: 300, topic: '审美', lang: '中文', gain: '看点二' },
  { url: 'https://www.youtube.com/watch?v=aaaaaaaaaa3', title: '第三条', by: '丙', dur: 300, topic: '审美', lang: '英文', gain: '看点三' },
  { url: 'https://www.youtube.com/watch?v=bbbbbbbbbb1', title: '智能一', by: '丁', dur: 300, topic: 'AI 前沿', lang: '中文', gain: '看点' },
  { url: 'https://www.youtube.com/watch?v=cccccccccc1', title: '世界一', by: '戊', dur: 300, topic: '看懂世界', lang: '中文', gain: '看点' }] };
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
const srv = http.createServer((q, r) => {
  let f = path.join(ROOT, q.url.split('?')[0].replace(/^\/podcast/, '')); if (/[\\/]$/.test(f)) f += 'index.html';
  if (/picks2\.json$/.test(f)) { r.writeHead(200, { 'content-type': T['.json'] }); return r.end(JSON.stringify(PICKS)); }
  if (/app\/(today|feed)\.json$|app\/config\.js$/.test(f)) f += '.none'; // 主题照上面片单的次序，不用 config.js 的
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': T[path.extname(f)] || 'text/plain' }); r.end(fs.readFileSync(f));
});
(async () => {
  await new Promise(z => srv.listen(0, z)); const URL0 = `http://127.0.0.1:${srv.address().port}/podcast/app/`;
  const b = await chromium.launch();
  const open = async (o = {}) => {
    const c = await b.newContext({ viewport: { width: o.w || 390, height: o.h || 664 }, hasTouch: true, isMobile: true, colorScheme: 'dark', deviceScaleFactor: 2, serviceWorkers: 'block', userAgent: o.ua });
    await c.route(/youtube\.com\/iframe_api/, r => setTimeout(() => r.fulfill({ contentType: 'text/javascript', body: YT }).catch(() => {}), o.slow || 0));
    await c.route(/youtube\.com\/(oembed|watch)/, r => r.fulfill({ contentType: 'text/html', body: '<title>yt</title>' }));
    /* 现在默认跳到 YouTube；嵌入那条老路留着，这里大多数用例验它 */
    if (!o.jump) await c.addInitScript(() => { if (localStorage.getItem('app-yt-out') === null) localStorage.setItem('app-yt-out', '0'); });
    if (o.init) await c.addInitScript(o.init);
    const p = await c.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message)); p.setDefaultTimeout(6000);
    await p.goto(URL0); await p.waitForSelector('.tp'); return { p, c };
  };
  const wait = (p, f, a) => p.waitForFunction(f, a, { timeout: 5000 }).then(() => true, () => false);
  const topic = (p, t) => p.tap(`.tp[data-t="${t}"]`);
  const st = p => p.evaluate(() => JSON.parse(localStorage.getItem('app-watch') || '{}'));
  try {
    { /* 点一次就播 */
      const { p, c } = await open();
      ok(await wait(p, () => window.P && P.id === 'aaaaaaaaaa1' && P.o.playerVars.autoplay === 0 && P.s === 5), '停在首页时播放器已备好，不出声');
      const fits = await p.evaluate(() => { const t = document.querySelector('.tps'); return t.scrollHeight <= t.clientHeight + 1 && document.querySelectorAll('.tp').length === 3; });
      ok(fits, '3 个主题一屏看全，不用滚'); await p.screenshot({ path: path.join(OUT, '首页.png') });
      await topic(p, '审美'); await p.screenshot({ path: path.join(OUT, '主题.png') });
      await p.waitForTimeout(100); await p.tap('.ls .in');
      ok(await wait(p, () => P.s === 1), '点一次就开播'); 
      ok(await p.evaluate(() => { const l = P.log.at(-1); return l[0] === 'play' && l[2] === true; }), '在点击的那一下里叫的播放');
      ok(await p.evaluate(() => { const a = document.querySelector('#tube').getBoundingClientRect(), s = document.querySelector('#full .stage').getBoundingClientRect(); return document.querySelector('#tube.on') && ['x', 'y', 'width', 'height'].every(k => Math.abs(a[k] - s[k]) < 1); }), '播放器正好盖住画面位置');
      ok(await p.evaluate(() => { const r = document.querySelector('#full .stage').getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).tagName === 'IFRAME'; }), '画面点得到播放器');
      await p.screenshot({ path: path.join(OUT, '播放页.png') });
      await p.waitForTimeout(1200); await p.tap('#full .hd button:has-text("返回")');
      ok(await p.evaluate(() => P.s !== 1 && !document.querySelector('#tube.on') && document.querySelector('#tube').inert), '返回后停播并收起');
      ok((await st(p)).items.find(x => x.vid === 'aaaaaaaaaa1').pos > 0.5, '记住看到哪');
      await p.tap('.nt1:has-text("第三条") .in');
      ok(await wait(p, () => P.s === 1 && P.id === 'aaaaaaaaaa3') && await p.evaluate(() => { const l = P.log.at(-1); return l[0] === 'load' && l[2] === true; }), '换点别的条也是点一次就播');
      await p.tap('[data-a=fin]');
      ok(await wait(p, () => P.s === 1 && P.id === 'aaaaaaaaaa1' && /第一条/.test(document.querySelector('.vt').textContent)), '「看完了，下一条」接着放下一条');
      ok(await p.evaluate(() => MADE === 1), '全程只建一个播放器');
      /* 位置：进和出在手机上的同一处 */
      const A = await p.evaluate(() => { const r = document.querySelector('.wd').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
      await p.tap('.wd'); await p.waitForTimeout(100); await p.screenshot({ path: path.join(OUT, '横屏.png') });
      const B = await p.evaluate(() => { const r = document.querySelector('.unwide i').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
      ok(Math.abs(A[0] - B[0]) < 12 && Math.abs(A[1] - B[1]) < 24, `横屏的进和出在同一处（${A.map(Math.round)} 与 ${B.map(Math.round)}）`);
      ok(await p.evaluate(() => { const r = document.querySelector('#tube .cell').getBoundingClientRect(), s = document.querySelector('#full .stage').getBoundingClientRect(); return ['x', 'y', 'width', 'height'].every(k => Math.abs(r[k] - s[k]) < 1) && P.s === 1; }), '横屏时播放器铺在画面区，继续放');
      await p.touchscreen.tap(...A); ok(await p.evaluate(() => !document.documentElement.classList.contains('wide')) && await p.evaluate(() => P.s === 1), '同一处再点一下就退出横屏，继续放');
      /* 看完自动回清单 */
      await p.evaluate(() => P.o.events.onStateChange({ data: 0 })); await p.waitForTimeout(200);
      ok(await p.evaluate(() => document.getElementById('full').hidden && P.s !== 1), '自然播完回清单，不连着放');
      ok(!p.errs.length, '0 报错 ' + p.errs); await c.close();
    }
    { /* 中文片不挂字幕、坏的有说明、坏过之后别的照放 */
      const { p, c } = await open({ init: () => { window.BAD = 'aaaaaaaaaa2'; } });
      await wait(p, () => window.P); await topic(p, '审美'); await p.tap('.nt1:has-text("第二条") .in');
      ok(await wait(p, () => /已被删除/.test(document.querySelector('.stage')?.textContent)) && await p.evaluate(() => !document.querySelector('#tube.on')), '放不出来的有说明，说明没被盖住');
      await p.tap('#full .hd button:has-text("返回")'); await p.tap('.nt1:has-text("第三条") .in');
      ok(await wait(p, () => P.s === 1 && document.querySelector('#tube.on')), '坏一条之后别的照样点一次就播');
      await p.tap('#full .hd button:has-text("返回")'); await p.evaluate(() => { window.BAD = ''; }); await p.tap('#bar [data-a=up]'); await topic(p, '看懂世界'); await p.tap('.ls .in');
      await wait(p, () => P.s === 1 && P.id === 'cccccccccc1'); await p.waitForTimeout(100);
      ok(await p.evaluate(() => !P.sets.at(-1).languageCode) && !/字幕/.test(await p.textContent('#full .hd')), '中文片不挂字幕');
      ok(!p.errs.length, '0 报错 ' + p.errs); await c.close();
    }
    { /* 播放器还没备好就点，和点了马上退出 */
      const { p, c } = await open({ slow: 1500 });
      await topic(p, '审美'); await p.tap('.ls .in'); ok(await wait(p, () => window.P && P.s === 1), '还没备好时点，备好后接着放');
      await c.close(); const o = await open({ slow: 1500 });
      await topic(o.p, '审美'); await o.p.tap('.ls .in'); await o.p.tap('#full .hd button:has-text("返回")'); await o.p.waitForTimeout(2200);
      ok(await o.p.evaluate(() => window.P && P.s !== 1), '没备好就退出，之后不会自己响'); await o.c.close();
    }
    { /* 去 YouTube 看：电脑和安卓开新标签；记住选择；能换回 */
      const { p, c } = await open(); await wait(p, () => window.P); await topic(p, '审美'); await p.tap('.ls .in'); await wait(p, () => P.s === 1); await p.waitForTimeout(1300);
      const [n] = await Promise.all([c.waitForEvent('page'), p.tap('[data-a=app]')]);
      ok(/youtube\.com\/watch\?v=aaaaaaaaaa1/.test(n.url()), '「去 YouTube 看」打开同一条'); await n.close();
      ok(await p.evaluate(() => P.s !== 1 && !document.querySelector('#tube.on')), '这边停下，不会两边同时响');
      await p.screenshot({ path: path.join(OUT, '去YouTube.png') });
      await p.tap('#full .hd button:has-text("返回")');
      const [m] = await Promise.all([c.waitForEvent('page'), p.tap('.nt1:has-text("第三条") .in')]);
      ok(/aaaaaaaaaa3/.test(m.url()), '以后点一条直接去 YouTube'); await m.close(); await p.waitForTimeout(700); ok(await p.locator('#full').isHidden() && !await p.locator('.nt1:has-text("第三条")').count(), '不多开一页，去过的收走');
      ok(await p.locator('button:has-text("在这里放")').count() === 0, '没有「在这里放」');
      ok(!p.errs.length, '0 报错 ' + p.errs); await c.close();
    }
    { /* 默认：不嵌入、不连播放器，点一条直接跳 */
      const { p, c } = await open({ jump: true }); await topic(p, '审美'); await p.waitForTimeout(600);
      ok(/视频，.*YouTube/.test(await p.textContent('#pg .nt1 small')) && /去 YouTube 看/.test(await p.getAttribute('#pg .in', 'aria-label')), '点之前写明会跳到 YouTube'); ok(await p.evaluate(() => !window.P), '没去加载 YouTube 播放器');
      const [n] = await Promise.all([c.waitForEvent('page'), p.tap('.ls .in')]); ok(/aaaaaaaaaa1/.test(n.url()), '点一下就去 YouTube'); await n.close();
      ok(await p.locator('.wd').count() === 0, '跳走的没有全屏图标'); ok(!p.errs.length, '0 报错 ' + p.errs); await c.close();
    }
    { /* 值得看的证据：点开前就有，全文显示，看完收起；YouTube 的开始时间不当成看到哪 */
      const EV = '2026-10-06 发布。' + '第 33 分钟说清了一件事。'.repeat(14) + '存疑：没给数据。';
      Object.assign(PICKS.items[0], { ev: EV, url: PICKS.items[0].url + '&t=125s' }); Object.assign(PICKS.items[1], { ev: '<b>第二段</b>', url: PICKS.items[1].url + '&t=65s' });
      const { p, c } = await open({ jump: true }); ok(await p.locator('#mini').isHidden(), '没点开过的不进「接着看」'); await topic(p, '审美');
ok(await p.locator('.nt1').count() === 3 && await p.locator('.nt1 .mo').count() === 0 && (await p.$$eval('.nt1 small', e => e.map(x => x.textContent))).every(t => /^视频.*YouTube$/.test(t)), '几条一个样子，写明是 YouTube'); await p.locator('.nt1 .tx9').first().tap(); await p.waitForTimeout(500); ok((await p.textContent('.mo')).includes(EV), '展开后证据显示全'); await p.locator('.nt1 .tx9').nth(1).tap(); await p.waitForTimeout(500); ok(await p.locator('.mo').count() === 1 && (await p.textContent('.mo')).includes('<b>第二段</b>'), '展开另一条，前一条收起；证据当文字');
      ok(await p.evaluate(() => { const e = document.querySelector('.ls'); return e.scrollWidth <= e.clientWidth; }), '不能左右滑');
      const [n] = await Promise.all([c.waitForEvent('page'), p.tap('.ls .in')]); ok(/aaaaaaaaaa1&t=125s/.test(n.url()), '从 2:05 开始'); await n.close();
      await p.waitForTimeout(700); ok(await p.locator('.nt1').count() === 2, '去过的收走'); await p.tap('#bar [data-a=up]'); await p.waitForTimeout(300); await p.tap('#bar [data-a=hist]'); await p.waitForTimeout(300);
      const [m] = await Promise.all([c.waitForEvent('page'), p.tap('#sheet .nt1 .in')]); ok(/&t=125s/.test(m.url()), '看完再点，还是从推荐那一秒'); ok(!p.errs.length, '0 报错 ' + p.errs); await c.close();
      for (const x of PICKS.items) { delete x.ev; x.url = x.url.replace(/&t=.*/, ''); }
    }
    { /* iPhone 用 youtube:// */
      const { p, c } = await open({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1' });
      const cdp = await c.newCDPSession(p); await cdp.send('Network.enable'); await cdp.send('Page.enable'); const seen = [];
      cdp.on('Page.frameRequestedNavigation', e => seen.push(e.url)); cdp.on('Page.frameScheduledNavigation', e => seen.push(e.url));
      await wait(p, () => window.P); await topic(p, '审美'); await p.tap('.ls .in'); await wait(p, () => P.s === 1); await p.tap('[data-a=app]'); await p.waitForTimeout(400);
      ok(seen.some(u => /^youtube:\/\/www\.youtube\.com\/watch\?v=aaaaaaaaaa1/.test(u)), 'iPhone 用 youtube:// 直接叫 App：' + seen);
      ok(await wait(p, () => /没跳过去/.test(document.getElementById('toast').textContent) && !document.getElementById('toast').hidden), '没跳过去时给「用网页打开」');
await c.close();
    }
    { /* 失效条目：没笔记撤掉，有笔记留着 */
      const mk = (vid, notes) => ({ site: 'bili', vid, page: 1, title: '旧条' + vid, by: '', dur: 1, pos: 5, done: 0, re: 0, added: 1, sum: '', topic: '审美', notes });
      const { p, c } = await open({ init: `if(!localStorage.getItem('app-watch'))localStorage.setItem('app-watch',${JSON.stringify(JSON.stringify({ v: 1, items: [mk('BV1Db411T7Et', []), mk('BV1zMHizuEri', [{ t: 1, text: '记过', at: 1 }])], days: {}, got: {} }))})` });
      await wait(p, () => window.P); const v = (await st(p)).items.map(x => x.vid);
      ok(!v.includes('BV1Db411T7Et') && v.includes('BV1zMHizuEri') && v.length === 6, '失效的撤掉，记过笔记的留着'); ok(!p.errs.length, '0 报错 ' + p.errs); await c.close();
    }
    for (const [w, h] of [[320, 568], [375, 553], [430, 932]]) {
      const { p, c } = await open({ w, h }); await wait(p, () => window.P); await topic(p, '审美'); await p.tap('.ls .in'); await wait(p, () => P.s === 1);
      const r = await p.evaluate(() => { const b = document.querySelector('.body'), w = document.querySelector('.wd').getBoundingClientRect(); return [b.scrollHeight - b.clientHeight, w.bottom <= innerHeight, document.documentElement.scrollWidth <= innerWidth]; });
      ok(r[0] <= 1 && r[1] && r[2], `${w}×${h} 播放页一屏放下（${r}）`); await p.screenshot({ path: path.join(OUT, `播放页_${w}.png`) }); await c.close();
    }
    { /* 手机真横过来 */
      const { p, c } = await open({ w: 844, h: 390 }); await wait(p, () => window.P);
      ok(await p.evaluate(() => [...document.querySelectorAll('.tp')].every(e => e.offsetWidth > 300 && e.offsetHeight >= 110)), '真横屏首页主题不缩成小方块'); await p.screenshot({ path: path.join(OUT, '真横_首页.png') });
      await topic(p, '审美'); await p.tap('.ls .in'); await wait(p, () => P.s === 1); await p.waitForTimeout(150);
      const same = () => p.evaluate(() => { const a = document.querySelector('#tube iframe').getBoundingClientRect(), s = document.querySelector('#full .stage').getBoundingClientRect(); return s.width > 300 && ['x', 'y', 'width', 'height'].every(k => Math.abs(a[k] - s[k]) < 1); });
      ok(await same(), '真横屏时播放器铺满画面区'); await p.screenshot({ path: path.join(OUT, '真横_横屏.png') });
      await p.setViewportSize({ width: 390, height: 664 }); await p.waitForTimeout(150); ok(await same(), '横着转回竖着，仍铺满');
      await p.setViewportSize({ width: 844, height: 390 }); await p.waitForTimeout(150); ok(await same(), '竖着转成横着，仍铺满');
      await p.tap('.unwide'); await p.waitForTimeout(100); ok(await same(), '退出横屏后对齐'); await c.close();
    }
  } catch (e) { ok(false, '中断：' + e.message.split('\n').slice(0, 4).join(' ')); }
  console.log(`共 ${total} 项，失败 ${bad} 项`); await b.close(); srv.close(); process.exit(bad ? 1 : 0);
})();
