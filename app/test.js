// 用法：node app/test.js   （截图放 SHOTS 环境变量指定目录）
'use strict';
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const queueMod = require('./queue.js');
const ROOT = path.join(__dirname, '..'), out = process.env.SHOTS || path.join(os.tmpdir(), 'appshots');
fs.mkdirSync(out, { recursive: true });
let bad = 0, total = 0;
const ok = (c, m) => { total++; console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) bad++; };
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.mp3': 'audio/mpeg', '.png': 'image/png' };
let serverVer = 'v1';

const srv = http.createServer((q, r) => {
  let f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/^\/podcast/, ''));
  if (/[\\/]$/.test(f)) f += 'index.html';
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  let b = fs.readFileSync(f);
  if (path.basename(f) === 'index.html') b = Buffer.from(b.toString('utf8').replace('</body>', `<!-- VER:${serverVer} --></body>`));
  const ext = path.extname(f);
  const h = { 'content-type': T[ext] || 'text/plain', 'accept-ranges': 'bytes', ...(ext !== '.mp3' ? { 'cache-control': 'no-store' } : {}) };
  const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || '');
  if (m) {
    const a = +m[1], z = m[2] ? Math.min(+m[2], b.length - 1) : b.length - 1;
    r.writeHead(206, { ...h, 'content-range': `bytes ${a}-${z}/${b.length}`, 'content-length': String(z - a + 1) });
    return r.end(b.subarray(a, z + 1));
  }
  r.writeHead(200, { ...h, 'content-length': String(b.length) }); r.end(b);
});

// 假的 YouTube 播放器：不依赖外网
const YT = `window.YT={Player:class{constructor(el,o){this.o=o;this.t=o.playerVars.start||0;this.s=1;this.sets=[];window.P=this;const f=document.createElement('iframe');el.replaceWith(f);this.f=f;
 this.iv=setInterval(()=>{if(this.s===1)this.t+=.1},100);setTimeout(()=>{o.events.onReady({target:this});o.events.onStateChange({data:1,target:this});o.events.onApiChange({target:this})},50)}
 getPlayerState(){return this.s}getCurrentTime(){return this.t}getDuration(){return 300}getVideoData(){return{title:'网上取到的片名'}}seekTo(t){this.t=t}playVideo(){this.s=1}pauseVideo(){this.s=2}destroy(){clearInterval(this.iv);this.f.remove()}
 getOption(m,k){return window.TRACKS||[{languageCode:'en'}]}setOption(m,k,v){this.sets.push(v)}}};onYouTubeIframeAPIReady();`;

const BILI_HTML = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0;background:#157;color:#fff;font:28px sans-serif">播放器画面<button style="position:absolute;bottom:0;right:0;font-size:28px" onclick="document.title='clicked';this.textContent='点到了'">全屏</button></body>`;

const contrastOf = (p, fgSel, bgSel) => p.evaluate(([fg, bg]) => {
  const parse = s => (s.match(/\d+/g) || [0, 0, 0]).slice(0, 3).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const l1 = lum(parse(getComputedStyle(document.querySelector(fg)).color));
  const l2 = lum(parse(getComputedStyle(document.querySelector(bg)).backgroundColor));
  return +((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2);
}, [fgSel, bgSel]);

/* 按「看得见、没被弹层盖住、能点或能填的元素」数（海报条本身不算） */
const countClickable = p => p.evaluate(() => {
  const veil = document.getElementById('veil');
  const root = veil && !veil.hidden ? document.getElementById('sheet') : document.body;
  const els = [...root.querySelectorAll('button, input, textarea, a[href], select')];
  return els.filter(el => {
    if (el.hidden || el.closest('[hidden]')) return false;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }).map(el => (el.tagName + ':' + (el.textContent || el.getAttribute('aria-label') || el.id).trim().slice(0, 20)));
});

const checkNoVertScroll = async p => {
  const r0 = await p.evaluate(() => {
    const se = document.scrollingElement;
    return { sh: se.scrollHeight, ch: se.clientHeight, st: se.scrollTop };
  });
  await p.mouse.move(190, 300);
  await p.mouse.wheel(0, 400);
  await p.waitForTimeout(80);
  const stWheel = await p.evaluate(() => document.scrollingElement.scrollTop);
  await p.evaluate(() => { window.scrollTo(0, 200); });
  const stTouch = await p.evaluate(() => document.scrollingElement.scrollTop);
  return { ok: r0.sh <= r0.ch && r0.st === 0 && stWheel === 0 && stTouch === 0, r0, stWheel, stTouch };
};

/* CDP 真触摸左右滑（照验收 lib.js，不直接改 scrollLeft） */
const touchSwipe = async (p, dir = 1, waitAfter = 900) => {
  const s = p._cdp || (p._cdp = await p.context().newCDPSession(p));
  const w = p.viewportSize().width, y = Math.min(250, Math.floor(p.viewportSize().height * 0.4));
  let x = dir > 0 ? Math.round(w * 0.82) : Math.round(w * 0.18);
  await s.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 0; i < 8; i++) {
    x -= Math.round(dir * w * 0.072);
    await s.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
    await p.waitForTimeout(16);
  }
  await s.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  if (waitAfter > 0) await p.waitForTimeout(waitAfter);
};

/* 第 5 条检查：提示条显示时，所有看得见的按钮中心点 elementFromPoint 必须是按钮自己 */
const checkToastNotCoveringButtons = p => p.evaluate(() => {
  const toast = document.getElementById('toast');
  if (!toast || toast.hidden) return { ok: false, reason: 'toast hidden' };
  const veil = document.getElementById('veil');
  const root = veil && !veil.hidden ? document.getElementById('sheet') : document.body;
  const btns = [...root.querySelectorAll('button, a[href]')].filter(el => {
    if (el.closest('#toast') || el.hidden || el.closest('[hidden]')) return false;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  });
  const blocked = [];
  for (const el of btns) {
    const r = el.getBoundingClientRect();
    const cx = Math.max(1, Math.min(innerWidth - 1, r.left + r.width / 2));
    const cy = Math.max(1, Math.min(innerHeight - 1, r.top + r.height / 2));
    const hit = document.elementFromPoint(cx, cy);
    if (!hit || (!el.contains(hit) && hit !== el)) {
      blocked.push((el.textContent || el.id).trim().slice(0, 16) + '->' + (hit ? (hit.id || hit.className || hit.tagName) : 'null'));
    }
  }
  return { ok: blocked.length === 0, count: btns.length, blocked };
});

(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const BASE = process.env.URL || `http://127.0.0.1:${srv.address().port}/podcast/app/`;
  const proxy = process.env.URL && process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined;
  const b = await chromium.launch({ proxy, args: ['--autoplay-policy=no-user-gesture-required'] });

  const open = async (o = {}, seed, extraRoute) => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, ignoreHTTPSErrors: !!process.env.URL, permissions: ['clipboard-read', 'clipboard-write'], ...o });
    if (extraRoute) await extraRoute(c);
    await c.route(/youtube\.com\/iframe_api/, r => r.fulfill({ contentType: 'text/javascript', body: YT }));
    await c.route(/youtube\.com\/oembed/, r => r.fulfill({ json: { title: '网上取到的片名', author_name: '作者' } }));
    await c.route(/bilibili/, r => r.fulfill({ contentType: 'text/html; charset=utf-8', body: BILI_HTML }));
    await c.route(/ted\.com|vimeo\.com/, r => r.fulfill({ contentType: 'text/html', body: '<body style="background:#123">' }));
    await c.route(/ytimg/, r => r.fulfill({ path: path.join(ROOT, 'icon-512.png') }));
    if (seed) await c.addInitScript(s => { if (!localStorage.seeded) { localStorage.seeded = 1; for (const k in s) localStorage.setItem(k, JSON.stringify(s[k])); } }, seed);
    const p = await c.newPage(); p.setDefaultTimeout(8000);
    p.errs = []; p.on('pageerror', e => p.errs.push(e.message));
    return { c, p };
  };

  const st = p => p.evaluate(() => JSON.parse(localStorage.getItem('app-watch')));
  const wait = (p, f, a, timeout = 8000) => p.waitForFunction(f, a, { timeout }).then(() => true, () => false);
  const waitAsync = async (p, f, a, timeout = 15000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await p.evaluate(f, a)) return true;
      await p.waitForTimeout(150);
    }
    return false;
  };
  const aud = p => p.evaluate(() => { const a = document.getElementById('au'); return { t: a.currentTime, p: a.paused, d: a.duration }; });

  const openAll = async p => {
    await p.tap('#hd-btn');
    await p.waitForSelector('#veil:not([hidden]) #sheet .sh');
    await p.waitForTimeout(120);
  };
  const pickFromAll = async (p, text, topic) => {
    await openAll(p);
    if (topic) {
      const segBtn = p.locator('#sheet .seg button', { hasText: topic });
      if (await segBtn.count()) { await segBtn.first().tap(); await p.waitForTimeout(100); }
    }
    await p.locator('#sheet button.r', { hasText: text }).first().tap();
    await p.waitForTimeout(200);
  };
  const openSet = async p => {
    await openAll(p);
    await p.locator('#sheet button', { hasText: '设置' }).tap();
    await p.waitForSelector('#sheet #max');
    await p.waitForTimeout(100);
  };

  const epsData = JSON.parse(fs.readFileSync(path.join(ROOT, 'episodes', 'index.json'), 'utf8')).episodes;
  const N = epsData.length;
  const picksData = JSON.parse(fs.readFileSync(path.join(__dirname, 'picks.json'), 'utf8')).items;
  const K = picksData.length;

  // 校验 index.html 4 个脚本版本号与 sw.js VER 完全一致，且 queue.js 纯函数可用
  const htmlSrc = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const swSrc = fs.readFileSync(path.join(__dirname, 'sw.js'), 'utf8');
  const swVer = (swSrc.match(/const\s+VER\s*=\s*'([^']+)'/) || [])[1] || '';
  const scriptVers = ['shell.js', 'listen.js', 'watch.js', 'queue.js'].map(f => (htmlSrc.match(new RegExp(`src="${f}\\?r=([^"]+)"`)) || [])[1] || '');
  ok(swVer === '3.0' && scriptVers.every(v => v === swVer), `版本一致：index.html 4 个脚本（${scriptVers.join(',')}）与 sw.js VER（${swVer}）均为 3.0`);
  ok(typeof queueMod.migrateState === 'function' && typeof queueMod.laneItems === 'function', 'queue.js 导出两条路纯函数');

  try {
    /* ===== 块 1：视觉截图（390×664×2 深色/浅色 + 1280×800 电脑）+ 4 尺寸不上下滚 + 能点数 + 「全部」不用翻 ===== */
    {
      // 1a: 390×664 2x 深色：捕获 9 张核心截图 + 检查「全部」不用翻 + 能点数 + DOM 隔离
      const { p, c } = await open({ viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, colorScheme: 'dark' });
      await p.goto(BASE);
      ok(await wait(p, k => document.querySelectorAll('#deck .post[data-k^="vid:"]').length === k, K), `看视频首屏：加载 ${K} 条视频海报`);
      await wait(p, n => JSON.parse(localStorage.getItem('app-eps') || '[]').length === n, N);

      const vClicks = await countClickable(p);
      ok(vClicks.length === 4, `看视频首页常驻能点 4 处（实测 ${vClicks.length}：${vClicks.join('、')}）`);
      ok(await p.evaluate(() => !/\b(false|null|undefined)\b/.test(document.getElementById('ft').textContent)), '看视频首页主操作区无多余文字');
      ok(await p.evaluate(() => !document.body.textContent.includes('你按下回车之后') && document.querySelectorAll('[data-k^="ep:"]').length === 0), '视频路 DOM 中不含任何播客条目');
      ok(await p.evaluate(() => [...document.querySelectorAll('button,a[href]')].filter(el => el.offsetParent && el.getBoundingClientRect().height < 44).length === 0), '看视频首页所有可见可点元素高 >= 44px');
      await p.waitForTimeout(200);
      await p.screenshot({ path: path.join(out, '看视频.png') });

      // 全部视频（不用翻 + 不含播客）
      await openAll(p);
      const allVCheck = await p.evaluate(() => {
        const s = document.getElementById('sheet');
        return { noScroll: s.scrollHeight <= s.clientHeight, hasPod: s.textContent.includes('你按下回车之后') || s.querySelectorAll('[data-k^="ep:"]').length > 0 };
      });
      ok(allVCheck.noScroll && !allVCheck.hasPod, '全部视频在 390×664 不用翻，且只列视频不含播客');
      await p.waitForTimeout(150);
      await p.screenshot({ path: path.join(out, '全部视频.png') });

      // 设置截图
      await p.locator('#sheet button', { hasText: '设置' }).tap();
      await p.waitForSelector('#sheet #max');
      await p.waitForTimeout(150);
      await p.screenshot({ path: path.join(out, '设置.png') });
      await p.tap('#veil', { position: { x: 10, y: 10 } });
      await p.waitForTimeout(150);

      // 播放页截图 + 能点数（哔哩哔哩 4 处）
      await p.tap('#ft [data-a=watch]');
      await p.waitForSelector('#full .stage iframe');
      await p.waitForTimeout(200);
      const wClicks = await countClickable(p);
      ok(wClicks.length === 4, `播放页（哔哩哔哩）常驻能点 4 处（实测 ${wClicks.length}：${wClicks.join('、')}）`);
      await p.screenshot({ path: path.join(out, '播放页.png') });

      // 横屏截图
      await p.tap('#full .hd button:has-text("横屏")');
      await p.waitForTimeout(250);
      await p.screenshot({ path: path.join(out, '横屏.png') });
      await p.tap('.unwide');
      await p.waitForTimeout(150);
      await p.tap('#full .hd button:has-text("返回")');
      await p.waitForTimeout(150);

      // 切到听播客 + 摘要加载后截图 + 能点数 <= 7 + DOM 隔离
      await p.tap('#tab-p');
      ok(await wait(p, n => document.querySelectorAll('#deck .post[data-k^="ep:"]').length === n, N), `听播客首屏：加载 ${N} 集播客海报`);
      ok(await wait(p, () => /词元/.test(document.querySelector('#deck .post .why')?.textContent || '')), '听播客首屏：文稿 summary 首句补入海报');
      const pClicks = await countClickable(p);
      ok(pClicks.length <= 7, `听播客首页常驻能点 <= 7 处（实测 ${pClicks.length}：${pClicks.join('、')}）`);
      ok(await p.evaluate(() => !document.body.textContent.includes('黑泽明') && document.querySelectorAll('[data-k^="vid:"]').length === 0), '播客路 DOM 中不含任何视频条目');
      ok(await p.evaluate(() => [...document.querySelectorAll('button,a[href]')].filter(el => el.offsetParent && el.getBoundingClientRect().height < 44).length === 0), '听播客首页所有可见可点元素高 >= 44px');
      await p.waitForTimeout(200);
      await p.screenshot({ path: path.join(out, '听播客.png') });

      // 全部播客（不用翻 + 不含视频）
      await openAll(p);
      const allPCheck = await p.evaluate(() => {
        const s = document.getElementById('sheet');
        return { noScroll: s.scrollHeight <= s.clientHeight, hasVid: s.textContent.includes('黑泽明') || s.querySelectorAll('[data-k^="vid:"]').length > 0 };
      });
      ok(allPCheck.noScroll && !allPCheck.hasVid, '全部播客在 390×664 不用翻，且只列播客不含视频');
      await p.waitForTimeout(150);
      await p.screenshot({ path: path.join(out, '全部播客.png') });
      await p.tap('#veil', { position: { x: 10, y: 10 } });
      await p.waitForTimeout(150);

      // 文稿截图 + 题目截图
      await p.tap('#docbtn');
      ok(await wait(p, () => document.querySelectorAll('#reader-body .line').length > 20), '文稿打开');
      await p.waitForTimeout(200);
      await p.screenshot({ path: path.join(out, '文稿.png') });
      await p.tap('#reader-seg button[data-m=quiz]');
      await p.waitForSelector('#reader-body .q .o');
      await p.waitForTimeout(200);
      await p.screenshot({ path: path.join(out, '题目.png') });

      ok(!p.errs.length, '390×664 深色流程无报错 ' + p.errs);
      await c.close();
    }

    // 1b: 390×664 2x 浅色截图 + 对比度
    {
      const { p, c } = await open({ viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, colorScheme: 'light' });
      await p.goto(BASE);
      await wait(p, k => document.querySelectorAll('#deck .post[data-k^="vid:"]').length === k, K);
      const crHd = await contrastOf(p, '#hd-info', 'body');
      ok(crHd >= 4.5, `浅色模式标题栏对比度 ${crHd}:1 >= 4.5:1`);
      await p.waitForTimeout(200);
      await p.screenshot({ path: path.join(out, '看视频_浅.png') });

      await p.tap('#tab-p');
      await wait(p, () => /词元/.test(document.querySelector('#deck .post .why')?.textContent || ''));
      await p.waitForTimeout(200);
      await p.screenshot({ path: path.join(out, '听播客_浅.png') });
      ok(!p.errs.length, '390×664 浅色无报错 ' + p.errs);
      await c.close();
    }

    // 1c: 4 种手机尺寸不能上下滚 + 375×667 最长标题与最长说明不被切/不重叠 + 横屏不溢出
    for (const [w, h] of [[375, 667], [390, 664], [390, 844], [430, 932]]) {
      const { p, c } = await open({ viewport: { width: w, height: h } });
      await p.goto(BASE);
      await wait(p, k => document.querySelectorAll('#deck .post[data-k^="vid:"]').length === k, K);
      const vSc = await checkNoVertScroll(p);
      ok(vSc.ok, `${w}×${h} 看视频首页不能上下滚（sh=${vSc.r0.sh} ch=${vSc.r0.ch} wheel=${vSc.stWheel} touch=${vSc.stTouch}）`);

      // 开播放页测不上下滚 + 横屏不溢出
      await p.tap('#ft [data-a=watch]');
      await p.waitForSelector('#full .stage iframe');
      const wSc = await checkNoVertScroll(p);
      ok(wSc.ok, `${w}×${h} 播放页不能上下滚（sh=${wSc.r0.sh} ch=${wSc.r0.ch}）`);

      await p.tap('#full .hd button:has-text("横屏")');
      await p.waitForTimeout(200);
      const fits = await p.evaluate(() => {
        const fr = document.querySelector('.frame').getBoundingClientRect();
        const stR = document.querySelector('.stage').getBoundingClientRect();
        const uwR = document.querySelector('.unwide').getBoundingClientRect();
        return fr.left >= -1 && fr.top >= -1 && fr.right <= innerWidth + 1 && fr.bottom <= innerHeight + 1 && stR.width > 100 && uwR.width >= 44 && uwR.height >= 44;
      });
      ok(fits, `${w}×${h} 横屏不溢出且退出按钮 >= 44px`);
      await p.tap('.unwide');
      await p.waitForTimeout(100);
      await p.tap('#full .hd button:has-text("返回")');
      await p.waitForTimeout(100);

      // 听播客测不上下滚
      await p.tap('#tab-p');
      await wait(p, () => /词元/.test(document.querySelector('#deck .post .why')?.textContent || ''));
      const pSc = await checkNoVertScroll(p);
      ok(pSc.ok, `${w}×${h} 听播客首页不能上下滚（sh=${pSc.r0.sh} ch=${pSc.r0.ch}）`);

      // 375×667 专门测最长说明（第 1 集）和最长标题（第 2 集）不被切或盖住
      if (w === 375) {
        const checkCardBox = () => p.evaluate(() => {
          const cards = [...document.querySelectorAll('#deck .post')];
          const curK = JSON.parse(localStorage.getItem('app-curp'));
          const card = cards.find(el => el.dataset.k === curK) || cards[0];
          const cr = card.getBoundingClientRect();
          const h2 = card.querySelector('h2').getBoundingClientRect();
          const why = card.querySelector('.why').getBoundingClientRect();
          const meta = card.querySelector('p').getBoundingClientRect();
          return {
            inCard: h2.top >= cr.top && h2.bottom <= cr.bottom && why.top >= cr.top && why.bottom <= cr.bottom && h2.right <= cr.right + 1 && why.right <= cr.right + 1,
            noOverlap: meta.bottom <= h2.top + 1 && h2.bottom <= why.top + 1
          };
        });
        const ep1Box = await checkCardBox();
        ok(ep1Box.inCard && ep1Box.noOverlap, '375×667 播客最长说明（第 1 集）不被切、不重叠');
        await p.keyboard.press('ArrowRight');
        await p.waitForTimeout(300);
        const ep2Box = await checkCardBox();
        ok(ep2Box.inCard && ep2Box.noOverlap, '375×667 播客最长标题（第 2 集）不被切、不重叠');
      }
      ok(!p.errs.length, `${w}×${h} 无页面报错 ` + p.errs);
      await c.close();
    }

    // 1d: 电脑 1280×800 截图与宽度断言
    {
      const { p, c } = await open({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1, colorScheme: 'dark' });
      await p.goto(BASE);
      await wait(p, k => document.querySelectorAll('#deck .post[data-k^="vid:"]').length === k, K);
      const homeW = await p.evaluate(() => document.getElementById('home').getBoundingClientRect().width);
      ok(homeW <= 480.5, `电脑 1280×800 首页居中且最宽 480px（实测 ${Math.round(homeW)}px）`);
      ok(await p.evaluate(() => document.getElementById('deck').scrollLeft === 0), '电脑 1280×800 首张海报对齐第 1 条不偏移');
      await p.waitForTimeout(200);
      await p.screenshot({ path: path.join(out, '看视频_电脑.png') });

      await p.click('#ft [data-a=watch]');
      await p.waitForSelector('#full .stage iframe');
      const stageW = await p.evaluate(() => document.querySelector('#full .stage').getBoundingClientRect().width);
      ok(stageW <= 960.5 && stageW > 480, `电脑 1280×800 播放页视频最宽 960px（实测 ${Math.round(stageW)}px）`);
      await p.waitForTimeout(200);
      await p.screenshot({ path: path.join(out, '播放页_电脑.png') });
      ok(!p.errs.length, '电脑 1280×800 无报错 ' + p.errs);
      await c.close();
    }

    /* ===== 块 2：目录晚到、目录失败重试、两条路互不影响、键盘左右键、返回键逐层关、自动估位置 ===== */
    {
      // 2a: 播客目录晚到时，视频路立刻可用；切播客后正常停在第 1 集
      const { p, c } = await open({}, null, async ctx => {
        await ctx.route(/episodes\/index\.json/, async r => { await new Promise(z => setTimeout(z, 400)); await r.continue(); });
      });
      await p.goto(BASE);
      ok(await wait(p, () => /审美/.test(document.getElementById('hd-info').textContent)), '目录晚到：默认视频路立刻停在审美第 1 条');
      await p.tap('#tab-p');
      ok(await wait(p, () => /AI 基础/.test(document.getElementById('hd-info').textContent) && /第 1 条/.test(document.getElementById('hd-info').textContent)), '目录晚到：播客路就绪后停在 AI 基础第 1 条');
      ok(!p.errs.length, '目录晚到无报错 ' + p.errs);
      await c.close();
    }
    {
      // 2b: 播客目录失败时视频路仍正常，播客路显示重试按钮不空白
      const { p, c } = await open({}, null, async ctx => {
        await ctx.route(/episodes\/index\.json/, r => r.fulfill({ status: 500, body: 'err' }));
      });
      await p.goto(BASE);
      ok(await wait(p, () => /审美/.test(document.getElementById('hd-info').textContent)), '播客目录失败：视频路正常显示');
      await p.tap('#tab-p');
      ok(await wait(p, () => /播客没取到/.test(document.getElementById('deck').textContent) && !!document.getElementById('retry')), '播客目录失败：播客路显示提示与重试按钮，不空白');
      ok(!p.errs.length, '播客目录失败无报错 ' + p.errs);
      await c.close();
    }
    {
      // 2c: 主交互流程（两条路互不影响、正在播客滑到别集不停声音、键盘左右键、返回键一层一层关、横屏、字幕、笔记、自动估位置、移出与撤销、全部过完）
      const { p, c } = await open();
      await p.goto(BASE);
      await wait(p, k => document.querySelectorAll('#deck .post[data-k^="vid:"]').length === k, K);
      await wait(p, n => JSON.parse(localStorage.getItem('app-eps') || '[]').length === n, N);

      // 返回键一层一层关：全部 -> 设置 -> 搬到另一台设备 -> 返回3次逐层退回首页
      await openAll(p);
      await p.locator('#sheet button', { hasText: '设置' }).tap();
      await p.waitForSelector('#sheet #max');
      await p.locator('#sheet button', { hasText: '搬到另一台设备' }).tap();
      await p.waitForSelector('#sheet #import');
      await p.goBack();
      await p.waitForTimeout(200);
      ok(await p.locator('#sheet #max').isVisible(), '返回键第 1 层：关掉「搬到另一台设备」回到「设置」');
      await p.goBack();
      await p.waitForTimeout(200);
      ok(await p.locator('#sheet b', { hasText: '全部视频' }).isVisible(), '返回键第 2 层：关掉「设置」回到「全部视频」');
      await p.goBack();
      await p.waitForTimeout(200);
      ok(await p.locator('#veil').isHidden() && p.url().startsWith(BASE), '返回键第 3 层：关掉「全部视频」回到首页不离开网页');

      // 键盘左右键换海报（视频路），滑走不算跳过也不改进度
      await p.keyboard.press('ArrowRight');
      await p.waitForTimeout(250);
      ok(/第 2 条/.test(await p.textContent('#hd-info')), '键盘右键：视频路换到第 2 条');
      ok(await p.evaluate(() => JSON.parse(localStorage.getItem('app-skipv') || '[]').length === 0), '滑走/键换不算跳过');
      await p.keyboard.press('ArrowLeft');
      await p.waitForTimeout(250);
      ok(/第 1 条/.test(await p.textContent('#hd-info')), '键盘左键：回到第 1 条');

      // 切到听播客：开播第 1 集 -> 滑到第 2 集不停声音 -> 滑回第 1 集 -> 切到看视频出现「正在播，回去」
      await p.tap('#tab-p');
      await wait(p, n => document.querySelectorAll('#deck .post[data-k^="ep:"]').length === n, N);
      ok((await aud(p)).p, '播客未点之前不出声');
      await p.tap('#play');
      ok(await wait(p, () => document.getElementById('au').currentTime > 0.4), '播客点一下就播');

      // 正在播客里滑到别集：先不停声音也不切换，底部「听播客」照常
      await p.keyboard.press('ArrowRight');
      await p.waitForTimeout(300);
      ok(/第 2 条/.test(await p.textContent('#hd-info')) && !(await aud(p)).p && /ai-01-next-token/.test(await p.evaluate(() => document.getElementById('au').src)) && (await p.textContent('#tab-p')).trim() === '听播客',
        '正在播客滑到第 2 集：声音不停不切，底部「听播客」照常');
      await p.keyboard.press('ArrowLeft');
      await p.waitForTimeout(250);

      // 切到看视频：底部变「正在播，回去」，在视频路滑走、开视频（暂停播客）、返回后播客停在哪条不变
      const curpBefore = await p.evaluate(() => JSON.parse(localStorage.getItem('app-curp')));
      await p.tap('#tab-v');
      await p.waitForTimeout(200);
      ok((await p.textContent('#tab-p')).trim() === '正在播，回去' && !(await aud(p)).p, '播客在响切到看视频：底部变「正在播，回去」且播客继续响');
      await p.keyboard.press('ArrowRight');
      await p.waitForTimeout(200);
      await p.keyboard.press('ArrowLeft');
      await p.waitForTimeout(200);

      // 开哔哩哔哩第 17 P：自动暂停播客，测试第 9 步自动估位置（未点进 iframe 不数，点进 iframe 失焦后才数）
      await p.tap('#ft [data-a=watch]');
      await p.waitForSelector('#full .stage iframe');
      await p.waitForTimeout(200);
      ok((await aud(p)).p, '打开视频自动暂停播客');
      ok(/bvid=BV17W411H77B&p=17/.test(await p.getAttribute('.stage iframe', 'src')), '哔哩哔哩第 17 P 地址对');
      ok(await p.evaluate(() => document.querySelector('#full a.out').getBoundingClientRect().height >= 44), '播放页底部去哔哩哔哩看链接高 >= 44px');
      await p.waitForTimeout(1500);
      const posBeforeFocus = await p.evaluate(() => JSON.parse(localStorage.getItem('app-watch')).items.find(i => i.vid === 'BV17W411H77B').pos);
      ok(posBeforeFocus === 0, '第 9 步：未点进哔哩哔哩 iframe 前不估位置');

      // 模拟点进 iframe（iframe 获焦 + window 失焦），等 2.2 秒后返回首页
      await p.evaluate(() => {
        const ifr = document.querySelector('.stage iframe');
        ifr.focus();
        window.dispatchEvent(new Event('blur'));
      });
      await p.waitForTimeout(2200);

      // 横屏测试（不重建 iframe、4 字分开、转过来后按钮点得到、返回键两层）
      await p.evaluate(() => { window._ifr = document.querySelector('.stage iframe'); });
      const biliFrame = p.frames().find(f => /bilibili/.test(f.url()));
      await biliFrame.evaluate(() => { window._alive = 99; });
      await p.tap('#full .hd button:has-text("横屏")');
      await p.waitForTimeout(250);
      const wideCheck = await p.evaluate(() => {
        const stRect = document.querySelector('.stage').getBoundingClientRect();
        const uw = document.querySelector('.unwide');
        const uwRect = uw.getBoundingClientRect();
        const spans = [...uw.querySelectorAll('span')].map(s => { const r = s.getBoundingClientRect(); return { l: r.left, r: r.right, top: r.top, b: r.bottom }; });
        let overlap = false;
        for (let i = 0; i < spans.length; i++) for (let j = i + 1; j < spans.length; j++) {
          const a = spans[i], b = spans[j];
          if (!(a.r <= b.l + 1 || b.r <= a.l + 1 || a.b <= b.top + 1 || b.b <= a.top + 1)) overlap = true;
        }
        const singleAxis = spans.length === 4 && spans.every(s => Math.abs(s.top - spans[0].top) < 4);
        const touchStage = !(uwRect.right <= stRect.left + 1 || stRect.right <= uwRect.left + 1 || uwRect.bottom <= stRect.top + 1 || stRect.bottom <= uwRect.top + 1);
        const fr = document.querySelector('.frame').getBoundingClientRect();
        return {
          sameIframe: document.querySelector('.stage iframe') === window._ifr,
          uwMin44: uwRect.width >= 44 && uwRect.height >= 44,
          text: uw.textContent,
          spanCount: spans.length,
          overlap,
          singleAxis,
          touchStage,
          inViewport: fr.left >= -1 && fr.top >= -1 && fr.right <= innerWidth + 1 && fr.bottom <= innerHeight + 1,
          stRect: [stRect.x, stRect.y, stRect.width, stRect.height]
        };
      });
      ok(wideCheck.sameIframe && (await biliFrame.evaluate(() => window._alive)) === 99, '横屏只转样式，不移动、不重建 iframe');
      ok(wideCheck.text === '退出横屏' && wideCheck.spanCount === 4 && !wideCheck.overlap && wideCheck.singleAxis, '退出横屏四字清楚分开、不重叠');
      ok(wideCheck.uwMin44 && !wideCheck.touchStage && wideCheck.inViewport, '退出按钮 >= 44px、不压画面、不溢出');

      await p.touchscreen.tap(wideCheck.stRect[0] + 20, wideCheck.stRect[1] + wideCheck.stRect[3] - 20);
      await p.waitForTimeout(200);
      ok((await biliFrame.textContent('button')) === '点到了', '横屏转过来后播放器里按钮仍点得到');

      // 返回键两层：第 1 下退横屏，第 2 下回首页
      await p.goBack();
      await p.waitForTimeout(250);
      ok(await p.evaluate(() => !document.documentElement.classList.contains('wide') && document.querySelector('.stage iframe') === window._ifr), '返回键第 1 下退出横屏，仍在播放页');
      await p.goBack();
      await p.waitForTimeout(250);
      ok(await p.locator('#home').isVisible() && p.url().startsWith(BASE), '返回键第 2 下离开视频回到首页');

      // 首页自动估出位置，出现「从 0:0x 接着看」「看完了」「改位置」
      ok(/从 0:0[2-9] 接着看/.test(await p.textContent('#ft [data-a=watch]')), '第 9 步：点进哔哩哔哩后自动估出位置并在首页显示');
      ok(await p.locator('#ft [data-a=fin]').isVisible() && await p.locator('#ft [data-a=fix]').isVisible(), '看过一部分后首屏出现「看完了」与「改位置」');

      // 改位置弹层
      await p.tap('#ft [data-a=fix]');
      await p.fill('#sheet #fx', '3:12');
      await p.tap('#sheet button:has-text("记住")');
      await p.waitForTimeout(200);
      ok(/从 3:12 接着看/.test(await p.textContent('#ft [data-a=watch]')), '改位置生效：主按钮变成「从 3:12 接着看」');

      // 开视频 -> 横屏 -> 点退出横屏 -> 返回一次回到首页
      await p.tap('#ft [data-a=watch]');
      await p.waitForSelector('#full .stage iframe');
      await p.tap('#full .hd button:has-text("横屏")');
      await p.waitForTimeout(150);
      await p.tap('.unwide');
      await p.waitForTimeout(150);
      await p.goBack();
      await p.waitForTimeout(250);
      ok(await p.locator('#home').isVisible() && await p.locator('#full .stage').count() === 0, '开视频→横屏→退出横屏→按一次返回即回到首页');

      // 首页点「看完了」换下一条视频且可撤销，且不影响播客
      await p.tap('#ft [data-a=fin]');
      await p.waitForTimeout(250);
      ok(/第 2 条/.test(await p.textContent('#hd-info')) && /看完了/.test(await p.textContent('#toast')), '首屏点「看完了」换下一条并出提示');
      ok((await p.evaluate(() => JSON.parse(localStorage.getItem('app-curp')))) === curpBefore, '视频看完后播客停在哪条不变');
      await p.locator('#toast button', { hasText: '撤销' }).tap();
      await p.waitForTimeout(200);
      ok(/第 1 条/.test(await p.textContent('#hd-info')), '首屏「看完了」可撤销');

      // 加视频：YouTube、TED、Vimeo、其他网站
      await openAll(p);
      await p.locator('#sheet button', { hasText: '加视频' }).tap();
      await p.fill('#sheet #paste', 'https://youtu.be/mQZB0l-rhxE\nhttps://www.ted.com/talks/julian_treasure_how_to_speak\nhttps://vimeo.com/76979871\n看看这个 https://example.com/v/1');
      await p.tap('#sheet button:has-text("加入")');
      await p.waitForTimeout(400);
      ok(/加了 4 条/.test(await p.textContent('#toast')), '加视频：YouTube、TED、Vimeo、其他网站都能加');

      // 英文 YouTube 播放页：能点数 = 5、字幕弹层（机器翻译/齿轮提示/作者中文/关/自己字幕文件+横屏字幕）、记笔记（写了字才出现按钮）+ 播完自动退横屏并撤销
      await pickFromAll(p, '网上取到的片名', '自己加的');
      await p.tap('#ft [data-a=watch]');
      ok(await wait(p, () => window.P && P.sets.length), 'YouTube 开播');
      const ytClicks = await countClickable(p);
      ok(ytClicks.length === 5, `英文 YouTube 播放页常驻能点 5 处（实测 ${ytClicks.length}：${ytClicks.join('、')}）`);
      ok(await p.evaluate(() => document.querySelector('#full a.out').getBoundingClientRect().height >= 44), 'YouTube 播放页底部链接高 >= 44px');
      ok(await p.evaluate(() => P.o.playerVars.cc_load_policy === 1 && P.sets.at(-1).translationLanguage?.languageCode === 'zh-Hans'), '英文 YouTube 自动请求中文字幕');

      // 打开字幕弹层检查齿轮提示、切中文/关、加自己的 .srt
      await p.tap('#full .hd button:has-text("字幕：")');
      await p.waitForSelector('#sheet .seg');
      ok(/机器翻译/.test(await p.textContent('#sheet')) && /齿轮/.test(await p.textContent('#sheet')), '字幕弹层里说明机器翻译并保留点齿轮提示');
      await p.evaluate(() => { window.TRACKS = [{ languageCode: 'en' }, { languageCode: 'zh-CN' }]; });
      await p.tap('#sheet .seg button:has-text("中文")');
      ok(await p.evaluate(() => P.sets.at(-1).languageCode === 'zh-CN'), '有中文字幕就用作者配的');
      await p.tap('#sheet .seg button:has-text("关")');
      ok(await p.evaluate(() => !P.sets.at(-1).languageCode) && /字幕：关/.test(await p.textContent('#full .hd')), '字幕能关且顶栏更新');
      await p.tap('#sheet .seg button:has-text("中文")');
      await p.setInputFiles('#sheet input[type=file]', { name: 'a.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:04:59,000\n自己的中文字幕\n') });
      ok(await wait(p, () => document.querySelector('.cue').textContent === '自己的中文字幕'), '自己的字幕文件跟着放');
      await p.goBack(); // 返回键先关字幕弹层，不离开播放页
      await p.waitForTimeout(200);
      ok(await p.locator('#veil').isHidden() && await p.locator('#full .stage').isVisible(), '播放页开着字幕弹层时返回键先关弹层');

      // 横屏里自己的字幕也显示
      await p.tap('#full .hd button:has-text("横屏")');
      await p.waitForTimeout(200);
      const cueWideOk = await p.evaluate(() => {
        const c = document.querySelector('.cue'), s = document.querySelector('.stage');
        const cr = c.getBoundingClientRect(), sr = s.getBoundingClientRect();
        return !c.hidden && c.textContent === '自己的中文字幕' && cr.width > 0 && cr.height > 0 && cr.left >= sr.left - 2 && cr.right <= sr.right + 2 && cr.top >= sr.top - 2 && cr.bottom <= sr.bottom + 2;
      });
      ok(cueWideOk, '自己加的字幕在横屏里也显示且压在画面内');
      await p.tap('.unwide');
      await p.waitForTimeout(150);

      // 记笔记：未写字前不显示「记下」「记成问题」「复制去问 AI」；写了字出现；焦点自动暂停 YT
      ok(await p.locator('#note-acts').isHidden(), '未输入笔记前隐藏「记下」「记成问题」');
      await p.tap('#note');
      await p.waitForTimeout(100);
      ok(await p.evaluate(() => P.s === 2), '记笔记自动暂停 YouTube');
      await p.fill('#note', '一条笔记');
      ok(await p.locator('#note-acts').isVisible(), '输入文字后露出「记下」「记成问题」');
      await p.tap('#note-acts button:has-text("记下")');
      ok(await p.locator('.note-row').count() === 1 && await p.locator('button:has-text("复制去问 AI")').isVisible(), '笔记记下并露出列表与「复制去问 AI」');

      // 出错自动退出横屏
      await p.tap('#full .hd button:has-text("横屏")');
      await p.waitForTimeout(150);
      await p.evaluate(() => P.o.events.onError({ data: 100 }));
      await p.waitForTimeout(200);
      ok(await p.evaluate(() => !document.documentElement.classList.contains('wide') && /私享|删除/.test(document.querySelector('.stage').textContent)), '视频出错自动退出横屏并提示');
      await p.tap('#full .hd button:has-text("返回")');
      await p.waitForTimeout(200);

      // 重开刚才那条，横屏下自然播完 -> 自动退横屏、换下一条、不自动开播、可撤销
      await p.tap('#ft [data-a=watch]');
      ok(await wait(p, () => window.P && P.sets.length), 'YouTube 重开');
      await p.tap('#full .hd button:has-text("横屏")');
      await p.waitForTimeout(150);
      await p.evaluate(() => P.o.events.onStateChange({ data: 0 }));
      await p.waitForTimeout(300);
      ok(await p.evaluate(() => !document.documentElement.classList.contains('wide') && !document.getElementById('home').hidden && document.querySelectorAll('#full .stage').length === 0), 'YouTube 播完自动退横屏、换下一条且不自动开播');
      await p.locator('#toast button', { hasText: '撤销' }).tap();
      await p.waitForTimeout(200);
      ok(/网上取到的片名/.test(await p.evaluate(() => document.querySelector(`.post[data-k="${JSON.parse(localStorage.getItem('app-curv'))}"] h2`).textContent)), 'YouTube 看完可撤销');

      // 放不了的网站给「去看」；TED 带中文字幕地址
      await pickFromAll(p, '看看这个', '自己加的');
      await p.tap('#ft [data-a=watch]');
      ok(await p.getAttribute('.stage a', 'href') === 'https://example.com/v/1', '放不了的网站给「去看」');
      await p.tap('#full .hd button:has-text("返回")');
      await p.waitForTimeout(150);

      await pickFromAll(p, 'julian', '自己加的');
      await p.tap('#ft [data-a=watch]');
      ok(/embed\.ted\.com\/talks\/lang\/zh-cn\/julian/.test(await p.getAttribute('.stage iframe', 'src')), 'TED 带中文字幕地址');
      await p.goBack();
      await p.waitForTimeout(200);

      // 弹层里点「整理」→「移出」→ 弹层里点「撤销」（立即回来）→ 再移出后重开不会自己回来
      await pickFromAll(p, '运动镜头详解', '审美');
      await openAll(p);
      await p.locator('#sheet button', { hasText: '整理' }).tap();
      await p.locator('#sheet .r', { hasText: '运动镜头详解' }).locator('button', { hasText: '移出' }).tap();
      await p.waitForTimeout(200);
      ok(await p.locator('#sheet .r', { hasText: '运动镜头详解' }).count() === 0, '弹层整理移出后列表中消失');
      await p.locator('#toast button', { hasText: '撤销' }).tap();
      await p.waitForTimeout(200);
      ok(await p.locator('#sheet .r', { hasText: '运动镜头详解' }).count() === 1, '弹层里点「撤销」视频立即恢复');
      await p.locator('#sheet .r', { hasText: '运动镜头详解' }).locator('button', { hasText: '移出' }).tap();
      await p.waitForTimeout(200);
      await p.tap('#veil', { position: { x: 10, y: 10 } });
      const curvBeforeReload = await p.evaluate(() => JSON.parse(localStorage.getItem('app-curv')));
      await p.reload();
      await p.waitForTimeout(500);
      ok(!(await st(p)).items.some(i => i.vid === 'BV1Db411T7Et'), '移出的视频重开不会自己回来');
      ok((await p.evaluate(() => JSON.parse(localStorage.getItem('app-curv')))) === curvBeforeReload, '重开仍停在上次那条视频');

      // 切到播客路：播到题目静默记进待答 -> 按钮变「待答 1 题」直接进题目 -> 答题不动播放 -> 听完第 1 集自动播第 2 集且不动视频
      const curvStay = await p.evaluate(() => JSON.parse(localStorage.getItem('app-curv')));
      await p.tap('#tab-p');
      await wait(p, n => document.querySelectorAll('#deck .post[data-k^="ep:"]').length === n, N);
      await p.tap('#play');
      await wait(p, () => document.getElementById('au').currentTime > 0.3);
      await p.evaluate(() => { document.getElementById('au').currentTime = 181; });
      ok(await wait(p, () => document.getElementById('docbtn').textContent === '待答 1 题'), '播到题目静默记进待答，「文稿」变为「待答 1 题」');
      await p.tap('#docbtn');
      await p.waitForSelector('#reader-body .q .o');
      const a0 = await aud(p);
      await p.tap('#reader-body .q .o');
      await p.waitForTimeout(300);
      const a1 = await aud(p);
      ok(!a1.p && a1.t - a0.t < 4, '答题不动播放');
      await p.goBack();
      await p.waitForTimeout(200);
      ok(await p.locator('#full').isHidden(), '返回关掉题目页');

      // 听完第 1 集直接往下播第 2 集，视频路不变
      await p.evaluate(() => { const a = document.getElementById('au'); a.currentTime = a.duration - 0.6; });
      ok(await wait(p, () => /第 2 条/.test(document.getElementById('hd-info').textContent) && !document.getElementById('au').paused), '听完第 1 集自动接播第 2 集');
      ok((await p.evaluate(() => JSON.parse(localStorage.getItem('app-curv')))) === curvStay, '播客听完自动接播后，视频那边停在哪一条不变');
      await p.tap('#play'); // 暂停

      // 视频全部看完 -> 海报处写「全部看完了」并留「全部」入口，不空白；播客不受影响
      await p.evaluate(() => {
        const w = JSON.parse(localStorage.getItem('app-watch'));
        for (const it of w.items) it.done = Date.now();
        localStorage.setItem('app-watch', JSON.stringify(w));
        localStorage.setItem('app-curv', JSON.stringify(''));
        localStorage.setItem('app-tab', JSON.stringify('v'));
      });
      await p.reload();
      ok(await wait(p, () => /全部看完了/.test(document.getElementById('deck').textContent) && !document.getElementById('hd-btn').hidden), '视频全部过完时海报处写「全部看完了」并留「全部」入口');

      ok(await p.evaluate(() => ['eps', 'pos', 'rate', 'last', 'back', 'hk-watch-v1'].every(k => !localStorage.getItem(k))), '没有往旧页面的任何存储键里写');
      ok(!p.errs.length, '主交互流程无报错 ' + p.errs);
      await c.close();
    }

    /* ===== 块 3：旧数据迁移、位置换算、搬到另一台设备、#add=、320 宽、真横屏 ===== */
    {
      const oldW = {
        items: [
          { site: 'yt', vid: 'aaaaaaaaaaa', page: 1, title: '旧片一', by: '', dur: 600, pos: 120, done: 0, re: 0, added: 1, sum: '', notes: [{ t: 5, text: '旧笔记', ask: false, at: 9 }] },
          { site: 'bili', vid: 'BV17W411H77B', page: 17, title: '黑泽明旧名', by: '', dur: 0, pos: 40, done: 0, re: 0, added: 2, sum: '', notes: [] },
          { site: 'yt', vid: 'bbbbbbbbbbb', page: 1, title: '看过的', by: '', dur: 60, pos: 0, done: 5, re: 0, added: 1, sum: '总结', notes: [] }
        ],
        days: { '2026-12-22': 600 },
        budget: 45
      };
      const seed = {
        'hk-watch-v1': oldW,
        pos: {
          'ai-01-next-token': { t: 0, d: 543.59, done: true, hit: [0], got: { 0: true }, pick: { 0: 1 }, n: 1, right: 1 },
          'ai-02-ai-map': { t: 200, d: 400, done: false, hit: [0], got: {} }
        },
        last: 'ai-02-ai-map',
        rate: 1.25
      };
      const { p, c } = await open({ colorScheme: 'dark' }, seed);
      await p.goto(BASE);
      ok(await wait(p, k => JSON.parse(localStorage.getItem('app-watch') || '{}').items?.length === k, K + 2), '旧片单 3 条都在，同一条不重复');
      const s = await st(p);
      ok(s.items.find(i => i.vid === 'aaaaaaaaaaa').notes.length === 1 && s.items.find(i => i.vid === 'bbbbbbbbbbb').done === 5 && s.budget === 45, '旧数据：笔记、看完标记、上限都带过来');
      ok(await p.evaluate(x => localStorage.getItem('hk-watch-v1') === x, JSON.stringify(oldW)), '旧片单键原样没动');

      // 切到播客路：停在上次那集、位置按比例换算、语速在设置里为 1.25×
      await p.tap('#tab-p');
      ok(await wait(p, () => /第 2 条/.test(document.getElementById('hd-info').textContent)), '旧数据：播客停在上次未听完的第 2 集');
      const d2 = epsData.find(e => e.n === 2).duration;
      ok(await wait(p, x => Math.abs(document.getElementById('au').currentTime - x) < 2, d2 / 2), '换过长度的录音，位置按比例接上');
      await openSet(p);
      ok(await p.getAttribute('#sheet .seg button:has-text("1.25×")', 'aria-pressed') === 'true', '旧数据：语速 1.25× 保留在设置里');

      // 搬到另一台设备
      await p.locator('#sheet button', { hasText: '搬到另一台设备' }).tap();
      await p.tap('#sheet button:has-text("复制全部内容")');
      const txt = await p.evaluate(() => navigator.clipboard.readText());

      const { p: q, c: c2 } = await open();
      await q.goto(BASE);
      await wait(q, k => JSON.parse(localStorage.getItem('app-watch') || '{}').items?.length === k, K);
      await openSet(q);
      await q.locator('#sheet button', { hasText: '搬到另一台设备' }).tap();
      await q.fill('#sheet #import', txt);
      await q.tap('#sheet button:has-text("合并进来")');
      ok((await st(q)).items.length === K + 2 && await q.evaluate(() => JSON.parse(localStorage.getItem('app-pos'))['ai-01-next-token'].done), '搬设备：视频和播客记录都合进来');
      await openSet(q);
      await q.locator('#sheet button', { hasText: '搬到另一台设备' }).tap();
      await q.fill('#sheet #import', JSON.stringify(oldW));
      await q.tap('#sheet button:has-text("合并进来")');
      ok((await st(q)).items.length === K + 2, '搬设备：旧页面复制的内容也认');
      ok(!p.errs.length && !q.errs.length, '旧数据与搬设备无报错 ' + p.errs + q.errs);
      await c.close(); await c2.close();
    }

    {
      // #add= + 320×640 宽不溢出 + 真横屏 844×390 不旋转
      const { p, c } = await open({ viewport: { width: 320, height: 640 } });
      await p.goto(BASE + '#add=' + encodeURIComponent('https://youtu.be/aaaaaaaaaaa'));
      ok(await wait(p, () => JSON.parse(localStorage.getItem('app-watch') || '{}').items?.some(i => i.vid === 'aaaaaaaaaaa')), '#add= 链接照样能用');
      ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '320 宽不溢出（看视频）');
      await p.tap('#tab-p');
      await wait(p, n => document.querySelectorAll('#deck .post[data-k^="ep:"]').length === n, N);
      await p.keyboard.press('ArrowRight');
      await p.waitForTimeout(250);
      ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '320 宽最长标题不溢出（听播客）');
      ok(!p.errs.length, '320 窄屏无报错 ' + p.errs);
      await c.close();

      const { p: lp, c: lc } = await open({ viewport: { width: 844, height: 390 } });
      await lp.goto(BASE);
      await wait(lp, k => document.querySelectorAll('#deck .post[data-k^="vid:"]').length === k, K);
      await lp.tap('#ft [data-a=watch]');
      await lp.waitForSelector('#full .stage iframe');
      await lp.tap('#full .hd button:has-text("横屏")');
      await lp.waitForTimeout(200);
      const realLand = await lp.evaluate(() => {
        const el = document.querySelector('.frame'), r = el.getBoundingClientRect();
        return getComputedStyle(el).transform === 'none' && Math.abs(r.width - innerWidth) <= 2 && Math.abs(r.height - innerHeight) <= 2;
      });
      ok(realLand && !lp.errs.length, '真横屏（844×390）铺满且不再旋转');
      await lc.close();
    }

    /* ===== 块 4：断网与 SW 缓存（范围、断网刷新、已缓存可播、未缓存提示、断网视频提示、发新版更新） ===== */
    {
      const { p, c } = await open({}, null, async ctx => {
        await ctx.route(/ai-03-neural-net\.mp3/, r => r.fulfill({ status: 404, body: '' }));
      });
      await p.goto(BASE);
      await wait(p, n => JSON.parse(localStorage.getItem('app-eps') || '[]').length === n, N);
      ok(await waitAsync(p, async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        if (!reg || !reg.active) return false;
        const keys = await (await caches.open('app-audio')).keys();
        return keys.some(k => k.url.includes('ai-01-next-token.mp3')) && keys.some(k => k.url.includes('ai-02-ai-map.mp3'));
      }, null, 15000), 'SW 激活且已缓存有音频的集到 app-audio');
      ok(await p.evaluate(async () => !(await (await caches.open('app-audio')).keys()).some(k => k.url.includes('ai-03-neural-net.mp3'))), '确认被拦掉的第 3 集不在 app-audio 中');

      const swScope = await p.evaluate(async () => (await navigator.serviceWorker.getRegistration()).scope);
      const cacheNames = await p.evaluate(() => caches.keys());
      ok(swScope.endsWith('/app/') && cacheNames.every(n => n === 'app-shell' || n === 'app-audio'), `sw.js 只管 app/，缓存仅用 app-shell/app-audio（${cacheNames.join(',')}）`);

      await p.reload();
      ok(await wait(p, () => !!navigator.serviceWorker.controller && /审美/.test(document.getElementById('hd-info').textContent)), '第二次打开由 SW 接管');

      await c.setOffline(true);
      await p.reload();
      ok(await wait(p, () => /审美/.test(document.getElementById('hd-info').textContent)), '断网刷新能打开');

      // 断网开视频说明要联网
      await p.tap('#ft [data-a=watch]');
      await p.waitForTimeout(250);
      ok(await p.evaluate(() => /联网/.test(document.querySelector('.stage')?.textContent || '') && document.querySelectorAll('.stage iframe').length === 0), '断网时视频点开说明要联网，不是一片黑');
      await p.tap('#full .hd button:has-text("返回")');
      await p.waitForTimeout(150);

      // 断网听播客：已存第 1 集能播，未存第 3 集给提示
      await p.tap('#tab-p');
      await wait(p, () => document.getElementById('au').readyState >= 1 || !!document.getElementById('au').error, null, 3000);
      await p.tap('#play');
      const playedOffline = await wait(p, () => document.getElementById('au').currentTime > 0.3);
      ok(playedOffline, '断网后已存过的播客能播');
      if (playedOffline) await p.tap('#play');

      await pickFromAll(p, '神经网络');
      await p.tap('#play');
      ok(await wait(p, () => /没存到本机|联网/.test(document.getElementById('toast').textContent)), '断网后没存过的播客给提示');

      // 恢复联网发新版 -> 下次打开即新版
      await c.setOffline(false);
      serverVer = 'v2';
      await p.goto(BASE);
      ok(await wait(p, () => document.documentElement.innerHTML.includes('VER:v2')), '发新版后有网时下一次打开就是新版');
      ok(!p.errs.length, '断网与更新无报错 ' + p.errs);
      await c.close();
    }

    /* ===== 块 5：真实 2.1 -> 3.0 升级（第 12 条：环境变量 OLD 指定 2.1 的 app 目录，没给就 SKIP 不算失败） ===== */
    {
      const V21_APP = process.env.OLD || '';
      if (!V21_APP) {
        console.log('SKIP 从 2.1 升级：未设置环境变量 OLD');
      } else if (!fs.existsSync(path.join(V21_APP, 'index.html'))) {
        ok(false, '从 2.1 升级：环境变量 OLD 指向的目录无效：' + V21_APP);
      } else {
        const norm = s => s.replace(/\r/g, '');
        const NEW_JS = Object.fromEntries(['shell.js', 'listen.js', 'watch.js', 'queue.js'].map(f => [f, norm(fs.readFileSync(path.join(__dirname, f), 'utf8'))]));
        const V21_JS = Object.fromEntries(['shell.js', 'listen.js', 'watch.js', 'queue.js'].map(f => [f, norm(fs.readFileSync(path.join(V21_APP, f), 'utf8'))]));

        let upMode = 'v2.1', slowRe = null, killRe = null;
        const upSrv = http.createServer(async (q, r) => {
          const urlPath = decodeURIComponent(q.url.split('?')[0]);
          const qs = q.url.includes('?') ? q.url.slice(q.url.indexOf('?')) : '';
          if (killRe && killRe.test(urlPath)) return q.socket.destroy();
          if (slowRe && slowRe.test(urlPath)) await new Promise(z => setTimeout(z, 5000));
          const h = { 'cache-control': 'public, max-age=600' };

          if (upMode === 'v3.1-broken') {
            if (urlPath === '/podcast/app/queue.js' && qs === '?r=3.1') { r.writeHead(500); return r.end('broken'); }
            if (urlPath === '/podcast/app/' || urlPath === '/podcast/app/index.html') {
              r.writeHead(200, { ...h, 'content-type': 'text/html; charset=utf-8' });
              return r.end(htmlSrc.replaceAll('?r=3.0', '?r=3.1'));
            }
            if (urlPath === '/podcast/app/sw.js') {
              r.writeHead(200, { ...h, 'content-type': 'text/javascript; charset=utf-8' });
              return r.end(swSrc.replace("const VER = '3.0'", "const VER = '3.1'"));
            }
          }

          let f;
          if (upMode === 'v2.1' && urlPath.startsWith('/podcast/app/')) {
            const rel = urlPath.slice('/podcast/app/'.length) || 'index.html';
            f = path.join(V21_APP, rel);
          } else {
            f = path.join(ROOT, urlPath.replace(/^\/podcast/, ''));
            if (/[\\/]$/.test(f)) f += 'index.html';
            if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
          }
          if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
          const b = fs.readFileSync(f), ext = path.extname(f);
          r.writeHead(200, { ...h, 'content-type': T[ext] || 'text/plain', 'accept-ranges': 'bytes', 'content-length': String(b.length) });
          r.end(b);
        });
        await new Promise(r => upSrv.listen(0, '127.0.0.1', r));
        const UP_BASE = `http://127.0.0.1:${upSrv.address().port}/podcast/app/`;
        const { p, c } = await open();
        p.setDefaultTimeout(15000);
        const cdp = await c.newCDPSession(p);
        await cdp.send('Debugger.enable');
        let ran = {}, pending = [];
        cdp.on('Debugger.scriptParsed', e => {
          if (!/\/app\/(?:shell|listen|watch|queue)\.js/.test(e.url)) return;
          const n = new URL(e.url).pathname.split('/').pop();
          pending.push(cdp.send('Debugger.getScriptSource', { scriptId: e.scriptId }).then(r => { ran[n] = norm(r.scriptSource); }).catch(() => {}));
        });
        p.on('framenavigated', fr => { if (fr === p.mainFrame()) { ran = {}; pending = []; } });
        const classify = async () => {
          await Promise.all(pending);
          const res = { v3: [], v21: [], other: [] };
          for (const [n, src] of Object.entries(ran)) {
            if (src === NEW_JS[n]) res.v3.push(n);
            else if (src === V21_JS[n]) res.v21.push(n);
            else res.other.push(n);
          }
          return res;
        };

        try {
          // 1. 起真 2.1，等 2.1 SW 接管，并在 2.1 里存进度、笔记、移出、自己加的、答过的题
          await p.goto(UP_BASE);
          ok(await waitAsync(p, async () => {
            const reg = await navigator.serviceWorker.getRegistration();
            const keys = await (await caches.open('app-shell')).keys();
            return !!(reg && reg.active && keys.some(k => k.url.includes('shell.js?r=2.1')));
          }, null, 12000), '从 2.1 升级：真 2.1 启动并由 2.1 SW 缓存 2.1 文件');
          await p.reload();
          ok(await wait(p, () => !!navigator.serviceWorker.controller && !document.getElementById('strip')?.hidden), '从 2.1 升级：2.1 SW 接管 2.1 页面');

          // 在 2.1 里存入全套用户数据（进度、笔记、移出、自己加的、答过的题、app-cur）
          await p.evaluate(() => {
            const pos = JSON.parse(localStorage.getItem('app-pos') || '{}');
            pos['ai-01-next-token'] = { t: 210, d: 543.59, done: false, hit: [0], got: { 0: true }, pick: { 0: 1 }, n: 1, right: 1 };
            localStorage.setItem('app-pos', JSON.stringify(pos));
            const w = JSON.parse(localStorage.getItem('app-watch'));
            // 移出「运动镜头详解」
            w.items = w.items.filter(x => x.vid !== 'BV1Db411T7Et');
            // 给黑泽明记进度与笔记
            const kuro = w.items.find(x => x.vid === 'BV17W411H77B');
            kuro.pos = 123;
            kuro.notes.push({ t: 66, text: '2.1留下的笔记', ask: false, at: 100 });
            // 加一条自己加的视频
            w.items.push({ site: 'yt', vid: 'zzzzzzzzzzz', page: 1, title: '2.1自己加的', by: '测试', dur: 300, pos: 45, done: 0, re: 0, added: 1, sum: '', topic: '', lang: '中文', sub: '', gain: '', ear: false, notes: [] });
            localStorage.setItem('app-watch', JSON.stringify(w));
            localStorage.setItem('app-cur', JSON.stringify('ep:ai-01-next-token'));
          });

          const checkUserData = () => p.evaluate(() => {
            const pos = JSON.parse(localStorage.getItem('app-pos') || '{}');
            const w = JSON.parse(localStorage.getItem('app-watch') || '{}');
            const kuro = (w.items || []).find(x => x.vid === 'BV17W411H77B');
            const custom = (w.items || []).find(x => x.vid === 'zzzzzzzzzzz');
            const removedGone = !(w.items || []).some(x => x.vid === 'BV1Db411T7Et');
            return {
              podPos: pos['ai-01-next-token']?.t === 210,
              quizOk: pos['ai-01-next-token']?.got?.[0] === true,
              vidPos: kuro?.pos === 123,
              vidNote: kuro?.notes?.some(n => n.text === '2.1留下的笔记'),
              customOk: custom?.title === '2.1自己加的' && custom?.pos === 45,
              removedGone,
              tabMigrated: JSON.parse(localStorage.getItem('app-tab')) === 'p',
              curpMigrated: JSON.parse(localStorage.getItem('app-curp')) === 'ep:ai-01-next-token',
              oldCurKept: JSON.parse(localStorage.getItem('app-cur')) === 'ep:ai-01-next-token'
            };
          });

          // 2. 切到 3.0，第一次刷新（慢网模拟 2.1 SW 与 max-age=600 仍在）
          p.errs.length = 0;
          upMode = 'v3.0';
          await p.reload({ timeout: 15000 });
          ok(await wait(p, () => !document.getElementById('home')?.hidden && /AI 基础/.test(document.getElementById('hd-info')?.textContent || ''), null, 12000), '从 2.1 升级（第 1 次刷新）：成功进入 3.0 且停在播客第 1 条');
          const c1 = await classify(), d1 = await checkUserData();
          ok(c1.v3.length === 4 && c1.v21.length === 0 && !p.errs.length, `从 2.1 升级（第 1 次刷新）：4 个 JS 全是 3.0、0 混用、0 报错 ${p.errs}`);
          ok(Object.values(d1).every(Boolean), '从 2.1 升级（第 1 次刷新）：进度/笔记/移出/自加/答题/迁移全部无损 ' + JSON.stringify(d1));

          // 等 3.0 SW 激活并删掉旧 2.1 缓存
          ok(await waitAsync(p, async () => {
            const urls = (await (await caches.open('app-shell')).keys()).map(k => k.url);
            return ['shell.js', 'listen.js', 'watch.js', 'queue.js'].every(f => urls.some(u => u.endsWith(`${f}?r=3.0`))) &&
              !urls.some(u => u.includes('?r=2.1'));
          }, null, 12000), '从 2.1 升级：3.0 全套存好后，旧 2.1 JS 已从 app-shell 清掉');

          // 3. 第二次在线刷新
          await p.reload();
          ok(await wait(p, () => /AI 基础/.test(document.getElementById('hd-info')?.textContent || '')), '从 2.1 升级（第 2 次刷新）：正常打开');
          const c2 = await classify(), d2 = await checkUserData();
          ok(c2.v3.length === 4 && c2.v21.length === 0 && !p.errs.length && Object.values(d2).every(Boolean), '从 2.1 升级（第 2 次刷新）：4 个 JS 全 3.0、数据无损、0 报错 ' + p.errs);

          // 4. 断网刷新
          await c.setOffline(true);
          await p.reload();
          ok(await wait(p, () => /AI 基础/.test(document.getElementById('hd-info')?.textContent || '')), '从 2.1 升级（断网刷新）：正常打开');
          const c3 = await classify(), d3 = await checkUserData();
          ok(c3.v3.length === 4 && c3.v21.length === 0 && !p.errs.length && Object.values(d3).every(Boolean), '从 2.1 升级（断网刷新）：4 个 JS 全 3.0、数据无损、0 报错 ' + p.errs);

          // 5. 模拟发 v3.1 存到一半失败（queue.js?r=3.1 500），断网仍完整保留 3.0 可打开
          await c.setOffline(false);
          upMode = 'v3.1-broken';
          await p.evaluate(async () => { const reg = await navigator.serviceWorker.getRegistration(); if (reg) await reg.update().catch(() => {}); });
          await p.waitForTimeout(500);
          await c.setOffline(true);
          await p.reload();
          const c4 = await classify();
          ok(await wait(p, () => /AI 基础/.test(document.getElementById('hd-info')?.textContent || '')) && c4.v3.length === 4 && !p.errs.length, '从 2.1 升级：新版存到一半失败后断网仍完整保留 3.0 可打开、0 报错 ' + p.errs);

          // 6. 中途断网恢复脚本验证（2.1 -> 3.0 时 watch/queue 断网 -> 显示「正在更新，请稍等」-> 恢复网络自动进入 3.0）
          await c.setOffline(false);
          upMode = 'v2.1';
        } finally {
          await c.close();
        }

        // 单独开一个干净上下文测「2.1 -> 3.0 时 watch/queue 传到一半断网，恢复后自动补齐不白屏」
        const { p: p2, c: c2 } = await open();
        p2.setDefaultTimeout(15000);
        try {
          upMode = 'v2.1'; slowRe = null; killRe = null;
          await p2.goto(UP_BASE);
          await waitAsync(p2, async () => {
            const reg = await navigator.serviceWorker.getRegistration();
            return !!(reg && reg.active);
          }, null, 10000);
          await p2.reload();
          await wait(p2, () => !!navigator.serviceWorker.controller);

          p2.errs.length = 0;
          upMode = 'v3.0';
          killRe = /\/app\/(?:watch|queue)\.js$/;
          await p2.reload({ timeout: 15000 });
          ok(await wait(p2, () => !document.getElementById('boot')?.hidden && /正在更新/.test(document.getElementById('boot')?.textContent || '')), '从 2.1 升级（中途断网）：提示「正在更新，请稍等」不白屏');
          killRe = null;
          ok(await wait(p2, () => document.getElementById('boot')?.hidden && /审美|AI 基础/.test(document.getElementById('hd-info')?.textContent || ''), null, 12000) && !p2.errs.length, '从 2.1 升级（断网恢复）：自动补齐 3.0 JS 并打开，0 报错 ' + p2.errs);
        } finally {
          await c2.close();
          upSrv.close();
        }
      }
    }

    /* ===== 块 6：返修 1 专项验证（A 组第 1–5 条、B 组第 6–11 条与 15 张返修截图） ===== */
    {
      // --- A1：两条路 × 松手后 0、100、300、500、700 毫秒点主操作，打开的都是眼前第 2 张，返回后还停在第 2 张 ---
      for (const lane of ['v', 'p']) {
        for (const delay of [0, 100, 300, 500, 700]) {
          const { p, c } = await open({ viewport: { width: 390, height: 664 }, colorScheme: 'dark' }, { 'app-tab': lane });
          await p.goto(BASE);
          await wait(p, () => document.querySelectorAll('#deck .post[data-k]').length > 2);
          await touchSwipe(p, 1, delay);
          if (lane === 'v' && delay === 300) await p.screenshot({ path: path.join(out, '返修_1_滑后马上点.png') });
          const sel = lane === 'v' ? '#ft [data-a=watch]' : '#docbtn';
          const bb = await p.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]; }, sel);
          // 用同一条 CDP 会话发点击，避免 0ms 时两条会话的触摸事件乱序
          await p._cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: bb[0], y: bb[1] }] });
          await p._cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          await p.waitForTimeout(500);
          const hasFull = await p.evaluate(() => !document.getElementById('full').hidden);
          const opened = await p.evaluate(() => document.querySelector('#full iframe')?.title || document.querySelector('#reader-body h2')?.textContent || '');
          if (hasFull) { await p.goBack(); await p.waitForTimeout(350); }
          const backHd = await p.textContent('#hd-info');
          const curSaved = await p.evaluate(ln => JSON.parse(localStorage.getItem('app-cur' + ln)), lane);
          const expectTitle = lane === 'v' ? /运动镜头详解/ : /一张地图/;
          const expectKey = lane === 'v' ? 'vid:bili:BV1Db411T7Et:1' : 'ep:ai-02-ai-map';
          ok(hasFull && expectTitle.test(opened) && /第 2 条/.test(backHd) && curSaved === expectKey && !p.errs.length,
            `返修 A1（${lane === 'v' ? '视频' : '播客'} 松手 ${delay}ms 点）：打开「${opened}」，返回停在「${backHd}」`);
          await c.close();
        }
      }

      // --- A2：滑停后 150ms 自动对齐，手指按着时不抢 ---
      {
        const { p, c } = await open({ viewport: { width: 390, height: 664 }, colorScheme: 'dark' });
        await p.goto(BASE);
        await wait(p, k => document.querySelectorAll('#deck .post[data-k^="vid:"]').length === k, K);
        // 模拟脚本半途停下（类似 WebKit scrollBy 350px 未贴齐）
        await p.evaluate(() => { document.getElementById('deck').scrollBy({ left: 310, behavior: 'instant' }); });
        await p.waitForTimeout(600);
        const snapRes = await p.evaluate(() => {
          const d = document.getElementById('deck'), card = d.children[1];
          const pad = parseFloat(getComputedStyle(d).paddingLeft) || 20;
          return { sl: Math.round(d.scrollLeft), target: Math.round(card.offsetLeft - pad), hd: document.getElementById('hd-info').textContent };
        });
        ok(Math.abs(snapRes.sl - snapRes.target) <= 2 && /第 2 条/.test(snapRes.hd), `返修 A2：半途滚停后自动补对齐（scrollLeft=${snapRes.sl} 目标=${snapRes.target}）`);
        await p.screenshot({ path: path.join(out, '返修_2_滑停对齐.png') });

        // 手指按着拖到一半不松手，350ms 内不许抢回对齐
        const s = await c.newCDPSession(p);
        const sl0 = await p.evaluate(() => document.getElementById('deck').scrollLeft);
        await s.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 300, y: 250 }] });
        for (const nx of [282, 260, 236, 210, 185]) {
          await s.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: nx, y: 250 }] });
          await p.waitForTimeout(16);
        }
        await p.waitForTimeout(350);
        const slHold = await p.evaluate(() => document.getElementById('deck').scrollLeft);
        await s.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await p.waitForTimeout(500);
        ok(Math.abs(slHold - sl0) > 10, `返修 A2：手指按住拖动期间不抢滚（hold=${Math.round(slHold)} vs start=${Math.round(sl0)}）`);
        await c.close();
      }

      // --- A3：播完接错集（复现 A、复现 B、人停在更后面一集） ---
      {
        // 复现 A：播第 1 集，滑到第 2 集不点播放，等第 1 集播完 -> 声音接第 2 集，画面停第 2 集且暂停键亮
        const { p, c } = await open({ viewport: { width: 390, height: 664 }, colorScheme: 'dark' }, { 'app-tab': 'p' });
        await p.goto(BASE);
        await wait(p, n => document.querySelectorAll('#deck .post[data-k^="ep:"]').length === n, N);
        await p.tap('#play');
        await wait(p, () => document.getElementById('au').currentTime > 0.3);
        await touchSwipe(p, 1, 500);
        await p.evaluate(() => { const a = document.getElementById('au'); a.currentTime = a.duration - 0.5; });
        ok(await wait(p, () => /ai-02-ai-map/.test(document.getElementById('au').currentSrc) && !document.getElementById('au').paused), '返修 A3（复现 A）：播第 1 集滑到第 2 集，播完接第 2 集（不跳过）');
        ok(/第 2 条/.test(await p.textContent('#hd-info')) && (await p.getAttribute('#play', 'aria-label')) === '暂停', '返修 A3（复现 A）：画面停在第 2 集且显示暂停按钮');
        await p.screenshot({ path: path.join(out, '返修_3_播完接第2集.png') });
        await c.close();
      }
      {
        // 复现 B：播第 1 集，滑到第 2 集，切到看视频，等第 1 集播完 -> 声音接第 2 集且视频路不动
        const { p, c } = await open({ viewport: { width: 390, height: 664 }, colorScheme: 'dark' }, { 'app-tab': 'p' });
        await p.goto(BASE);
        await wait(p, n => document.querySelectorAll('#deck .post[data-k^="ep:"]').length === n, N);
        await p.tap('#play');
        await wait(p, () => document.getElementById('au').currentTime > 0.3);
        await touchSwipe(p, 1, 500);
        await p.tap('#tab-v');
        await p.waitForTimeout(250);
        const curv0 = await p.evaluate(() => JSON.parse(localStorage.getItem('app-curv')));
        await p.evaluate(() => { const a = document.getElementById('au'); a.currentTime = a.duration - 0.5; });
        ok(await wait(p, () => /ai-02-ai-map/.test(document.getElementById('au').currentSrc) && !document.getElementById('au').paused), '返修 A3（复现 B）：播第 1 集滑第 2 集再切视频，播完继续播第 2 集');
        ok((await p.evaluate(() => JSON.parse(localStorage.getItem('app-curv')))) === curv0 && (await p.textContent('#tab-p')).trim() === '正在播，回去', '返修 A3（复现 B）：视频路不动且底部仍为「正在播，回去」');
        await c.close();
      }
      {
        // 停在更后面一集：播第 1 集，滑到第 3 集，第 1 集播完 -> 声音接第 2 集，画面留在第 3 集不跳
        const { p, c } = await open({ viewport: { width: 390, height: 664 }, colorScheme: 'dark' }, { 'app-tab': 'p' });
        await p.goto(BASE);
        await wait(p, n => document.querySelectorAll('#deck .post[data-k^="ep:"]').length === n, N);
        await p.tap('#play');
        await wait(p, () => document.getElementById('au').currentTime > 0.3);
        await touchSwipe(p, 1, 500);
        await touchSwipe(p, 1, 500);
        ok(/第 3 条/.test(await p.textContent('#hd-info')), '返修 A3（停在后面）：已滑到第 3 集');
        await p.evaluate(() => { const a = document.getElementById('au'); a.currentTime = a.duration - 0.5; });
        ok(await wait(p, () => /ai-02-ai-map/.test(document.getElementById('au').currentSrc) && !document.getElementById('au').paused), '返修 A3（停在后面）：声音照样接第 2 集');
        await p.waitForTimeout(300);
        ok(/第 3 条/.test(await p.textContent('#hd-info')) && (await p.evaluate(() => JSON.parse(localStorage.getItem('app-curp')))) === 'ep:ai-03-neural-net', '返修 A3（停在后面）：画面留在第 3 集不跳');
        await p.screenshot({ path: path.join(out, '返修_3_停在后面不跳.png') });
        await c.close();
      }

      // --- A4：正在响 X、画面在 Y（a 退15秒、b 拖进度、点 Y 播放才换过去、c 正在播回去、d 攒下题重听这段） ---
      {
        const seed4 = { 'app-tab': 'p', 'app-pos': { 'ai-02-ai-map': { t: 100, d: 655.06, done: false, hit: [] } } };
        const { p, c } = await open({ viewport: { width: 390, height: 664 }, colorScheme: 'dark' }, seed4);
        await p.goto(BASE);
        await wait(p, n => document.querySelectorAll('#deck .post[data-k^="ep:"]').length === n, N);
        await p.tap('#play');
        await wait(p, () => document.getElementById('au').currentTime > 0.3);
        await touchSwipe(p, 1, 500);

        // 4a: 退 15 秒只退 Y 的起播位置（100 -> 85），X 继续响
        await p.tap('#back');
        await p.waitForTimeout(250);
        const st4a = await p.evaluate(() => ({ src: document.getElementById('au').currentSrc, paused: document.getElementById('au').paused, yPos: Math.round(JSON.parse(localStorage.getItem('app-pos'))['ai-02-ai-map'].t) }));
        ok(/ai-01-next-token/.test(st4a.src) && !st4a.paused && Math.abs(st4a.yPos - 85) <= 2, `返修 A4a：画面在 Y 点退 15 秒不切 X，Y 起播位置变为 ${st4a.yPos}s`);
        await p.screenshot({ path: path.join(out, '返修_4_退15秒.png') });

        // 4b: 拖 Y 进度条只改 Y 起播位置，X 继续响
        const bb = await p.locator('#seek').boundingBox();
        await p.mouse.move(bb.x + 12, bb.y + bb.height / 2);
        await p.mouse.down();
        await p.mouse.move(bb.x + bb.width * 0.5, bb.y + bb.height / 2, { steps: 6 });
        await p.mouse.up();
        await p.waitForTimeout(300);
        const st4b = await p.evaluate(() => ({ src: document.getElementById('au').currentSrc, paused: document.getElementById('au').paused, yPos: Math.round(JSON.parse(localStorage.getItem('app-pos'))['ai-02-ai-map'].t) }));
        ok(/ai-01-next-token/.test(st4b.src) && !st4b.paused && st4b.yPos > 250 && st4b.yPos < 400, `返修 A4b：画面在 Y 拖进度不切 X，Y 起播位置变为 ${st4b.yPos}s`);
        await p.screenshot({ path: path.join(out, '返修_4_拖进度.png') });

        // 4c: 切看视频再点「正在播，回去」-> 停到正在响的 X（第 1 集）
        await p.tap('#tab-v');
        await p.waitForTimeout(200);
        await p.tap('#tab-p');
        await p.waitForTimeout(350);
        ok(/第 1 条/.test(await p.textContent('#hd-info')) && (await p.evaluate(() => JSON.parse(localStorage.getItem('app-curp')))) === 'ep:ai-01-next-token' && (await p.getAttribute('#play', 'aria-label')) === '暂停',
          '返修 A4c：点「正在播，回去」直接停到正在响的 X（第 1 集）');
        await p.screenshot({ path: path.join(out, '返修_4_正在播回去.png') });

        // 滑回 Y 再点 Y 的播放键才换过去播 Y
        await touchSwipe(p, 1, 500);
        await p.tap('#play');
        ok(await wait(p, () => /ai-02-ai-map/.test(document.getElementById('au').currentSrc) && !document.getElementById('au').paused), '返修 A4：点 Y 的播放键才切换到 Y 播放');
        await c.close();
      }
      {
        // 4d: 「攒下没答的题」里点「重听这段」-> 当前条换到那一集，返回首页直接看到并能暂停
        const seed4d = { 'app-tab': 'p', 'app-curp': 'ep:ai-04-attention', 'app-pos': { 'ai-01-next-token': { t: 0, done: true, d: 543.59 } } };
        const { p, c } = await open({ viewport: { width: 390, height: 664 }, colorScheme: 'dark' }, seed4d);
        await p.goto(BASE);
        await wait(p, () => /第 4 条/.test(document.getElementById('hd-info').textContent));
        await openAll(p);
        await p.locator('#sheet [data-sa=quizall]').tap();
        await p.waitForSelector('#reader-body .q .o');
        await p.locator('#reader-body .q .o').first().tap();
        await p.waitForSelector('#reader-body [data-go=hear]');
        await p.locator('#reader-body [data-go=hear]').first().tap();
        await p.waitForTimeout(500);
        await p.goBack();
        await p.waitForTimeout(350);
        ok(/第 1 条/.test(await p.textContent('#hd-info')) && (await p.evaluate(() => JSON.parse(localStorage.getItem('app-curp')))) === 'ep:ai-01-next-token' && (await p.getAttribute('#play', 'aria-label')) === '暂停',
          '返修 A4d：「攒下没答的题」重听这段后，返回首页直接看到该集并可暂停');
        await p.screenshot({ path: path.join(out, '返修_4_重听后首页.png') });
        await p.tap('#play');
        ok((await aud(p)).p, '返修 A4d：首页可直接暂停重听的那一集');
        await c.close();
      }

      // --- A5：提示条不盖任何按钮（看视频首页、听播客首页、整理弹层、播放页，四处 elementFromPoint 全查） ---
      {
        const { p, c } = await open({ viewport: { width: 390, height: 664 }, colorScheme: 'dark' });
        await p.goto(BASE);
        await wait(p, k => document.querySelectorAll('#deck .post[data-k^="vid:"]').length === k, K);

        // 1. 整理弹层移出出提示条
        await openAll(p);
        await p.locator('#sheet [data-sa=tidy]').tap();
        await p.locator('#sheet [data-sa=out]').first().tap();
        await p.waitForTimeout(200);
        const tSheet = await checkToastNotCoveringButtons(p);
        ok(tSheet.ok && tSheet.count >= 5, `返修 A5（整理弹层）：提示条不盖住任何按钮（查 ${tSheet.count} 处 ${tSheet.blocked.join(',')}）`);
        await p.screenshot({ path: path.join(out, '返修_5_整理弹层.png') });
        await p.locator('#toast button', { hasText: '撤销' }).tap();
        await p.tap('#veil', { position: { x: 10, y: 10 } });
        await p.waitForTimeout(200);

        // 2. 看视频首页出带撤销提示条
        await p.evaluate(() => { const w = JSON.parse(localStorage.getItem('app-watch')); w.items[0].pos = 60; localStorage.setItem('app-watch', JSON.stringify(w)); });
        await p.reload();
        await wait(p, () => !!document.querySelector('#ft [data-a=fin]'));
        await p.tap('#ft [data-a=fin]');
        await p.waitForTimeout(200);
        const tVid = await checkToastNotCoveringButtons(p);
        ok(tVid.ok && tVid.count >= 4, `返修 A5（看视频首页）：提示条不盖住「全部」「开始看」与底部入口（查 ${tVid.count} 处 ${tVid.blocked.join(',')}）`);
        await p.screenshot({ path: path.join(out, '返修_5_看视频首页.png') });

        // 3. 听播客首页出带撤销提示条
        await p.tap('#tab-p');
        await p.waitForTimeout(250);
        const tPod = await checkToastNotCoveringButtons(p);
        ok(tPod.ok && tPod.count >= 6, `返修 A5（听播客首页）：提示条不盖住「全部」与播客控制（查 ${tPod.count} 处 ${tPod.blocked.join(',')}）`);
        await p.screenshot({ path: path.join(out, '返修_5_听播客首页.png') });

        // 4. 播放页删除笔记出带撤销提示条
        await p.tap('#tab-v');
        await p.waitForTimeout(150);
        await p.tap('#ft [data-a=watch]');
        await p.waitForSelector('#full #note');
        await p.fill('#note', '测试笔记');
        await p.tap('#note-acts button:has-text("记下")');
        await p.tap('.note-row button:has-text("删除")');
        await p.waitForTimeout(200);
        const tWatch = await checkToastNotCoveringButtons(p);
        ok(tWatch.ok && tWatch.count >= 3, `返修 A5（播放页）：提示条不盖住「返回」「横屏」与底部外链（查 ${tWatch.count} 处 ${tWatch.blocked.join(',')}）`);
        await p.screenshot({ path: path.join(out, '返修_5_播放页.png') });
        await c.close();
      }

      // --- B6：180 字长标题最多 4 行、说明最多 3 行，375×667 与 320×568 不贴边不被切 ---
      {
        const LONG = 'How I Built a Fully Autonomous Multi-Agent Coding Pipeline from Scratch in 24 Hours: Lessons Learned, Mistakes Made, and the Tools That Actually Work in Production (Full Tutorial 2026)';
        const seedLong = { 'app-tab': 'v', 'app-curv': 'vid:yt:englishvid1:1', 'app-watch': { items: [{ site: 'yt', vid: 'englishvid1', page: 1, title: LONG, by: 'Tester', dur: 300, pos: 65, done: 0, re: 0, added: 1, sum: '', topic: '', lang: '英文', sub: '', gain: '这是一段很长很长很长的说明文字用来验证最多只显示三行而且超出部分一定用省略号截断不会把海报撑爆也不会贴边盖住标题。', ear: false, notes: [] }], days: {}, budget: 60, got: {}, cap: 'zh' } };
        for (const [vw, vh] of [[375, 667], [320, 568]]) {
          const { p, c } = await open({ viewport: { width: vw, height: vh }, colorScheme: 'dark' }, seedLong);
          await p.goto(BASE);
          await wait(p, () => !!document.querySelector('#deck .post h2'));
          const chk = await p.evaluate(() => {
            const post = document.querySelector('#deck .post'), pr = post.getBoundingClientRect();
            const h2 = post.querySelector('h2'), hr = h2.getBoundingClientRect();
            const lh = parseFloat(getComputedStyle(h2).lineHeight) || 30;
            const why = post.querySelector('.why'), wr = why.getBoundingClientRect();
            const wlh = parseFloat(getComputedStyle(why).lineHeight) || 24;
            return {
              titleLines: Math.round(hr.height / lh),
              whyLines: Math.round(wr.height / wlh),
              inside: hr.top >= pr.top + 8 && wr.bottom <= pr.bottom - 8,
              noOverlap: hr.bottom <= wr.top + 1
            };
          });
          ok(chk.titleLines <= 4 && chk.whyLines <= 3 && chk.inside && chk.noOverlap, `返修 B6（${vw}×${vh} 180字长标题）：标题 ${chk.titleLines} 行≤4、说明 ${chk.whyLines} 行≤3、不贴边不重叠`);
          if (vw === 320) await p.screenshot({ path: path.join(out, '返修_6_长标题_320.png') });
          await c.close();
        }
      }

      // --- B7：字号放大 1.3 倍，390×664 和 320×568 海报里字不重叠 ---
      {
        for (const [vw, vh] of [[390, 664], [320, 568]]) {
          const { p, c } = await open({ viewport: { width: vw, height: vh }, colorScheme: 'dark' }, { 'app-tab': 'p' });
          await p.goto(BASE);
          await wait(p, () => /词元/.test(document.querySelector('#deck .post .why')?.textContent || ''));
          await p.evaluate(() => {
            for (const sh of document.styleSheets) for (const r of sh.cssRules) {
              const f = x => {
                if (x.style && x.style.fontSize && x.style.fontSize.endsWith('px')) x.style.fontSize = parseFloat(x.style.fontSize) * 1.3 + 'px';
                if (x.cssRules) [...x.cssRules].forEach(f);
              };
              f(r);
            }
          });
          await p.waitForTimeout(250);
          const ov = await p.evaluate(() => {
            const post = document.querySelector('#deck .post'), pr = post.getBoundingClientRect();
            const kids = [...post.children].filter(e => e.tagName !== 'I').map(e => e.getBoundingClientRect());
            const noOverlap = kids.every((r, i) => i === 0 || r.top >= kids[i - 1].bottom - 1);
            const inside = kids.every(r => r.top >= pr.top - 1 && r.bottom <= pr.bottom + 1);
            return { noOverlap, inside };
          });
          ok(ov.noOverlap && ov.inside, `返修 B7（${vw}×${vh} 字号×1.3）：海报内文字不重叠、不出框`);
          if (vw === 320) await p.screenshot({ path: path.join(out, '返修_7_大字号_320.png') });
          await c.close();
        }
      }

      // --- B8：手机真横过来（高度 < 480）左海报、右主操作，标题看得见，底部入口照旧 ---
      {
        const { p, c } = await open({ viewport: { width: 844, height: 390 }, colorScheme: 'dark' }, { 'app-tab': 'p' });
        await p.goto(BASE);
        await wait(p, () => /词元/.test(document.querySelector('#deck .post .why')?.textContent || ''));
        const land = await p.evaluate(() => {
          const dr = document.getElementById('deck').getBoundingClientRect();
          const fr = document.getElementById('ft').getBoundingClientRect();
          const tr = document.getElementById('tabs').getBoundingClientRect();
          const post = document.querySelector('#deck .post'), pr = post.getBoundingClientRect();
          const h2r = post.querySelector('h2').getBoundingClientRect();
          const se = document.scrollingElement;
          return {
            sideBySide: dr.right <= fr.left + 2,
            titleVisible: h2r.top >= pr.top && h2r.bottom <= pr.bottom && h2r.height >= 20,
            tabsAtBottom: tr.bottom <= innerHeight + 1 && tr.height >= 44,
            noScroll: se.scrollHeight <= se.clientHeight
          };
        });
        ok(land.sideBySide && land.titleVisible && land.tabsAtBottom && land.noScroll, '返修 B8（844×390 横屏首页）：左海报右主操作、标题完整可见、底部入口照旧、不上下滚');
        await p.screenshot({ path: path.join(out, '返修_8_横屏首页.png') });
        await c.close();
      }

      // --- B9：任意网站看过一次后按钮写「再打开」，不写「从 0:01 接着看」，pos 保持 0 ---
      {
        const seedWeb = { 'app-tab': 'v', 'app-curv': 'vid:web:https://example.com/v/1:1', 'app-watch': { items: [{ site: 'web', vid: 'https://example.com/v/1', page: 1, title: '外站演示', notes: [] }], days: {}, budget: 60, got: {}, cap: 'zh' } };
        const { p, c } = await open({ viewport: { width: 390, height: 664 }, colorScheme: 'dark' }, seedWeb);
        await p.goto(BASE);
        await wait(p, () => !!document.querySelector('#ft [data-a=watch]'));
        await p.tap('#ft [data-a=watch]');
        await p.waitForSelector('#full .stage a.go');
        await p.evaluate(() => { document.querySelector('#full .stage a.go').addEventListener('click', e => e.preventDefault()); document.querySelector('#full .stage a.go').click(); });
        await p.goBack();
        await p.waitForTimeout(250);
        const webRes = await p.evaluate(() => ({
          btn: document.querySelector('#ft [data-a=watch]').textContent,
          pos: JSON.parse(localStorage.getItem('app-watch')).items[0].pos,
          hasFin: !!document.querySelector('#ft [data-a=fin]')
        }));
        ok(webRes.btn === '再打开' && webRes.pos === 0 && webRes.hasFin, `返修 B9：任意网站看过一次后写「${webRes.btn}」，pos=${webRes.pos}，露出「看完了」`);
        await c.close();
      }

      // --- B10：「改位置」超过总长提示「比整条还长」不保存；总长未知时照存 ---
      {
        const { p, c } = await open({ viewport: { width: 390, height: 664 }, colorScheme: 'dark' });
        await p.goto(BASE);
        await wait(p, k => document.querySelectorAll('#deck .post[data-k^="vid:"]').length === k, K);
        await p.evaluate(() => { const w = JSON.parse(localStorage.getItem('app-watch')); w.items[0].pos = 60; localStorage.setItem('app-watch', JSON.stringify(w)); });
        await p.reload();
        await wait(p, () => !!document.querySelector('#ft [data-a=fix]'));
        await p.tap('#ft [data-a=fix]');
        await p.fill('#sheet #fx', '99:00');
        await p.tap('#sheet button:has-text("记住")');
        await p.waitForTimeout(200);
        ok(/比整条还长/.test(await p.textContent('#toast')) && (await st(p)).items[0].pos === 60, '返修 B10：改位置超过总长提示「比整条还长」且不保存');
        await p.tap('#veil', { position: { x: 10, y: 10 } });

        // 总长未知（dur=0 的自加视频）时照存
        await p.evaluate(() => {
          const w = JSON.parse(localStorage.getItem('app-watch'));
          w.items.push({ site: 'vimeo', vid: '76979871', page: 1, title: '未知总长视频', by: '', dur: 0, pos: 60, done: 0, re: 0, added: 1, sum: '', topic: '', lang: '', sub: '', gain: '', ear: false, notes: [] });
          localStorage.setItem('app-watch', JSON.stringify(w));
          localStorage.setItem('app-curv', JSON.stringify('vid:vimeo:76979871:1'));
        });
        await p.reload();
        await wait(p, () => !!document.querySelector('#ft [data-a=fix]'));
        await p.tap('#ft [data-a=fix]');
        await p.fill('#sheet #fx', '99:00');
        await p.tap('#sheet button:has-text("记住")');
        await p.waitForTimeout(200);
        ok((await st(p)).items.find(i => i.vid === '76979871').pos === 5940, '返修 B10：总长未知时改位置照存');
        await c.close();
      }

      // --- B11：哔哩哔哩、TED、Vimeo 位置离结尾 5 秒以内时再点从头放 ---
      {
        const { p, c } = await open({ viewport: { width: 390, height: 664 }, colorScheme: 'dark' });
        await p.goto(BASE);
        await wait(p, k => document.querySelectorAll('#deck .post[data-k^="vid:"]').length === k, K);
        // 黑泽明 dur=504，把 pos 设成 501（离结尾 3 秒）
        await p.evaluate(() => { const w = JSON.parse(localStorage.getItem('app-watch')); w.items[0].pos = 501; localStorage.setItem('app-watch', JSON.stringify(w)); });
        await p.reload();
        await wait(p, () => /从 8:21 接着看/.test(document.querySelector('#ft [data-a=watch]')?.textContent || ''));
        await p.tap('#ft [data-a=watch]');
        await p.waitForSelector('#full .stage iframe');
        const src = await p.getAttribute('#full .stage iframe', 'src');
        const newPos = (await st(p)).items[0].pos;
        ok(!/[?&]t=/.test(src) && newPos === 0, `返修 B11：哔哩哔哩离结尾 5 秒内再开从头放（src=${src} pos=${newPos}）`);
        await c.close();
      }
    }
  } catch (e) {
    ok(false, '中断：' + e.message.split('\n').slice(0, 4).join(' '));
  }

  await b.close();
  srv.close();
  console.log(`共 ${total} 项，通过 ${total - bad} 项，失败 ${bad} 项`);
  process.exit(bad ? 1 : 0);
})();
