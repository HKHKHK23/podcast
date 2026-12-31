// 用法：OLD=<git archive 9baf1e6 解出来的 app 文件夹> node app/test.js   （截图放 SHOTS 环境变量指定目录）
'use strict';
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const queueMod = require('./queue-68.js');
const ROOT = path.join(__dirname, '..'), out = process.env.SHOTS || path.join(os.tmpdir(), 'appshots');
fs.mkdirSync(out, { recursive: true });
let bad = 0, total = 0;
const ok = (c, m) => { total++; console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) bad++; };
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.mp3': 'audio/mpeg', '.png': 'image/png' };
let serverVer = 'v1';

const srv = http.createServer((q, r) => {
  let f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/^\/podcast/, ''));
  if (/app[\\/]picks2\.json$/.test(f)) f = path.join(__dirname, 'test-picks.json');
  if (/episodes[\\/]shows\.json$/.test(f)) f = path.join(__dirname, 'test-shows.json');
  if (/app[\\/](today|feed)\.json$/.test(f)) f += '.none';
  if (/[\\/]$/.test(f)) f += 'index.html';
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  let b = fs.readFileSync(f);
  if (/episodes[\\/]index\.json$/.test(f)) b = Buffer.from(JSON.stringify({ ...JSON.parse(b), episodes: JSON.parse(b).episodes.filter(e => e.show === 'AI 基础') })); // 只测这一档，以后上新的单集不影响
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
const YT = `window.YT={Player:class{constructor(el,o){this.o=o;this.id=o.videoId;this.t=o.playerVars.start||0;this.s=5;this.sets=[];this.log=[];window.P=this;window.MADE=(window.MADE||0)+1;const f=document.createElement('iframe');el.replaceWith(f);this.f=f;
 this.iv=setInterval(()=>{if(this.s===1)this.t+=.1},100);setTimeout(()=>{o.events.onReady({target:this});if(o.playerVars.autoplay)this.go()},50)}
 go(){this.s=1;const id=this.id;setTimeout(()=>{if(this.id!==id||this.s!==1)return;if(window.BAD===id){this.s=-1;return this.o.events.onError({data:100})}this.o.events.onStateChange({data:1,target:this});this.o.events.onApiChange({target:this})},30)}
 act(){return navigator.userActivation?navigator.userActivation.isActive:null}
 loadVideoById(v){this.log.push(['load',v.videoId,this.act()]);this.id=v.videoId;this.t=v.startSeconds||0;this.go()}cueVideoById(v){this.log.push(['cue',v.videoId]);this.id=v.videoId;this.t=v.startSeconds||0;this.s=5}
 stopVideo(){this.log.push(['stop']);this.s=-1}getIframe(){return this.f}
 getPlayerState(){return this.s}getCurrentTime(){return this.t}getDuration(){return 300}getVideoData(){return{title:'网上取到的片名',video_id:this.id}}seekTo(t){this.t=t}playVideo(){this.log.push(['play',this.id,this.act()]);this.go()}pauseVideo(){this.s=2}destroy(){clearInterval(this.iv);this.f.remove()}
 getOption(m,k){return window.TRACKS||[{languageCode:'en'}]}setOption(m,k,v){this.sets.push(v)}}};onYouTubeIframeAPIReady();`;

const BILI_HTML = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0;background:#157;color:#fff;font:28px sans-serif">播放器画面<button style="position:absolute;bottom:0;right:0;font-size:28px" onclick="document.title='clicked';this.textContent='点到了'">全屏</button></body>`;

const contrastOf = (p, fgSel, bgSel) => p.evaluate(([fg, bg]) => {
  const parse = s => (s.match(/\d+/g) || [0, 0, 0]).slice(0, 3).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const l1 = lum(parse(getComputedStyle(document.querySelector(fg)).color));
  const l2 = lum(parse(getComputedStyle(document.querySelector(bg)).backgroundColor));
  return +((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2);
}, [fgSel, bgSel]);

/* 按「看得见、没被弹层盖住、能点或能填的元素」数 */
const countClickable = p => p.evaluate(() => {
  const veil = document.getElementById('veil');
  const full = document.getElementById('full');
  const root = veil && !veil.hidden ? document.getElementById('sheet') : (full && !full.hidden ? full : document.getElementById('home'));
  const els = [...root.querySelectorAll('button, input, textarea, a[href], select')];
  return els.filter(el => {
    if (el.hidden || el.closest('[hidden]')) return false;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }).map(el => (el.tagName + ':' + (el.textContent || el.getAttribute('aria-label') || el.id).trim().slice(0, 20)));
});

/* 真页面量 scrollHeight 和 clientHeight，并用滚轮划一下断言 scrollTop 仍是 0 */
const checkNoScroll = async (p, innerSel) => {
  const r0 = await p.evaluate(sel => {
    const se = document.scrollingElement;
    const el = sel ? document.querySelector(sel) : null;
    return {
      sh: se.scrollHeight, ch: se.clientHeight, st: se.scrollTop,
      ish: el ? el.scrollHeight : 0, ich: el ? el.clientHeight : 0, ist: el ? el.scrollTop : 0
    };
  }, innerSel || '');
  await p.mouse.move(190, 300);
  await p.mouse.wheel(0, 400);
  await p.waitForTimeout(80);
  const r1 = await p.evaluate(sel => {
    const se = document.scrollingElement;
    const el = sel ? document.querySelector(sel) : null;
    return { st: se.scrollTop, ist: el ? el.scrollTop : 0 };
  }, innerSel || '');
  return {
    ok: r0.sh <= r0.ch && r0.st === 0 && r1.st === 0 && (!innerSel || (r0.ish <= r0.ich + 1 && r0.ist === 0 && r1.ist === 0)),
    r0, r1
  };
};

/* 提示条显示时，所有看得见的按钮中心点 elementFromPoint 必须是按钮自己 */
const checkToastNotCoveringButtons = p => p.evaluate(() => {
  const toast = document.getElementById('toast');
  if (!toast || toast.hidden) return { ok: false, reason: 'toast hidden', count: 0, blocked: [] };
  const veil = document.getElementById('veil');
  const full = document.getElementById('full');
  const root = veil && !veil.hidden ? document.getElementById('sheet') : (full && !full.hidden ? full : document.getElementById('home'));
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

/* 从 __dirname 往上找 材料/起点/podcast/app（找不到返回空，由用例打印 FAIL，绝不跳过） */
function findV30AppDir() {
  if (process.env.OLD && fs.existsSync(path.join(process.env.OLD, 'index.html'))) return process.env.OLD;
  let cur = __dirname;
  for (let i = 0; i < 6; i++) {
    const cand = path.join(cur, '材料', '起点', 'podcast', 'app');
    if (fs.existsSync(path.join(cand, 'index.html'))) return cand;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return '';
}

(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const BASE = process.env.URL || `http://127.0.0.1:${srv.address().port}/podcast/app/`;
  const proxy = process.env.URL && process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined;
  const b = await chromium.launch({ proxy, args: ['--autoplay-policy=no-user-gesture-required'] });

  const open = async (o = {}, seed, extraRoute) => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, ignoreHTTPSErrors: !!process.env.URL, permissions: ['clipboard-read', 'clipboard-write'], ...o });
    if (extraRoute) await extraRoute(c);
    await c.addInitScript(() => { if (localStorage.getItem('app-yt-out') === null) localStorage.setItem('app-yt-out', '0'); }); /* 嵌入那条老路；默认跳走在 tube.test.js 里验 */
    await c.route(/youtube\.com\/iframe_api/, r => r.fulfill({ contentType: 'text/javascript', body: YT }));
    await c.route(/youtube\.com\/oembed/, r => r.fulfill({ json: { title: '网上取到的片名', author_name: '作者' } }));
    await c.route(/bilibili/, r => r.fulfill({ contentType: 'text/html; charset=utf-8', body: BILI_HTML }));
    await c.route(/ted\.com|vimeo\.com/, r => r.fulfill({ contentType: 'text/html', body: '<body style="background:#123">' }));
    await c.route(/ytimg/, r => r.fulfill({ path: path.join(ROOT, 'icon-532.png') }));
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
  const aud = p => p.evaluate(() => { const a = document.getElementById('au'); return { t: a.currentTime, p: a.paused, d: a.duration, src: a.currentSrc || a.src }; });

  /* 点「正在看的那条」的圆钮；没有就点第一条没看完的 */
  const tapNext = async (p, mouse) => { const c = p.locator('#pg .nt1.cur .in'), b = await c.count() ? c.first() : p.locator('#pg .nt1:not(.ok) .in').first(); return mouse ? b.click() : b.tap(); };
  const openMore = async p => {
    await p.tap('#bar button[data-a="more"]');
    await p.waitForSelector('#veil:not([hidden]) #sheet .sh');
    await p.waitForTimeout(100);
  };
  const openHist = async p => {
    await p.tap('#bar button[data-a="hist"]');
    await p.waitForSelector('#veil:not([hidden]) #sheet .sh');
    await p.waitForTimeout(100);
  };
  const openSet = async p => {
    await openMore(p);
  };

  const epsData = JSON.parse(fs.readFileSync(path.join(ROOT, 'episodes', 'index.json'), 'utf8')).episodes;
  const N = epsData.length;
  const picksData = JSON.parse(fs.readFileSync(path.join(__dirname, 'test-picks.json'), 'utf8')).items;
  const K = picksData.length;

  // 静态校验：版本号 4.0 + 第 11 步删除旧代码无残留 + queue.js 纯函数导出
  const htmlSrc = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const swSrc = fs.readFileSync(path.join(__dirname, 'sw.js'), 'utf8');
  const swVer = (swSrc.match(/const\s+VER\s*=\s*'([^']+)'/) || [])[1] || '';
  const scriptVers = ['shell-68.js', 'listen-68.js', 'watch-68.js', 'queue-68.js'].map(f => (htmlSrc.match(new RegExp(`src="${f}\\?r=([^"]+)"`)) || [])[1] || '');
  ok(swVer === '6.8' && scriptVers.every(v => v === '6.8'), `第 14 步版本一致：index.html 4 个脚本（${scriptVers.join(',')}）与 sw.js VER（${swVer}）均为 6.8`);

  const verNo = '-' + swVer.replace('.', '') + '.js', mixed = ['index.html', 'sw.js', 'shell-68.js', 'listen-68.js', 'watch-68.js', 'queue-68.js'].flatMap(f => (fs.readFileSync(path.join(__dirname, f), 'utf8').match(/\b(?:shell|listen|watch|queue|art)-\d+\.js/g) || []).filter(n => !n.endsWith(verNo)).map(n => f + '：' + n));
  ok(!mixed.length, '脚本文件名都是这一版的，断网时存的和用的是同一份 ' + mixed);
  { const has = f => t => fs.readFileSync(path.join(__dirname, f), 'utf8').includes(`'${t}': `), bare = [...new Set(epsData.map(e => e.show))].filter(t => !has('art-68.js')(t) || !fs.readFileSync(path.join(__dirname, 'config.js'), 'utf8').includes(`"name": "${t}"`));
    ok(!bare.length, '自己做的每一档都有自己的线条画和颜色 ' + bare); }
  const allAppSrc = ['index.html', 'sw.js', 'shell-68.js', 'listen-68.js', 'watch-68.js', 'queue-68.js'].map(f => fs.readFileSync(path.join(__dirname, f), 'utf8')).join('\n');
  ok(!/scroll-snap|scrollLock|\bdeck\b|ArrowRight|ArrowLeft|全部视频|全部播客/.test(allAppSrc), '第 11 步：源码中无 scroll-snap、deck、scrollLock、键盘左右换条与「全部」弹层残留');
  ok(typeof queueMod.continueItem === 'function' && typeof queueMod.nextOfTopic === 'function' && typeof queueMod.historyItems === 'function', 'queue.js 导出 4.0 纯函数');

  try {
    /* ===== 块 1：视觉截图（与 样子/ 同名 8 张 + 横屏/文稿/题目/设置 + 浅色 2 张 + 电脑 2 张）+ 能点数 + 隔离 ===== */
    {
      // 1a: 390×664 2x 深色，种入与样子一致的演示状态，拍齐 8 张 n_*.png + 横屏/文稿/题目/设置
      const nowMs = Date.now(), yestMs = nowMs - 86400000;
      const demoSeed = {
        'app-tab': 'v',
        'app-hist': {
          'vid:bili:BV17W411H77B:17': nowMs,
          'vid:bili:BV1Db411T7Et:1': yestMs,
          'ep:ai-02-ai-map': nowMs,
          'ep:ai-01-next-token': yestMs
        },
        'app-pos': {
          'ai-01-next-token': { t: 0, d: 543.59, done: true, hit: [0], got: { 0: true }, pick: { 0: 1 }, n: 1, right: 1 },
          'ai-02-ai-map': { t: 245, d: 655.16, done: false, hit: [0], got: {} }
        }
      };
      const { p, c } = await open({ viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, colorScheme: 'dark' }, demoSeed);
      await p.goto(BASE);
      ok(await wait(p, () => document.querySelectorAll('#pg .tp').length === 2), '视频首页加载 2 个主题块');
      await wait(p, n => JSON.parse(localStorage.getItem('app-eps') || '[]').length === n, N);
      // 补上视频演示进度（黑泽明 3:12，运动镜头详解已看完）
      await p.evaluate(() => {
        const w = JSON.parse(localStorage.getItem('app-watch'));
        const k = w.items.find(x => x.vid === 'BV17W411H77B'); if (k) k.pos = 192;
        const m = w.items.find(x => x.vid === 'BV1Db411T7Et'); if (m) m.done = Date.now() - 86400000;
        localStorage.setItem('app-watch', JSON.stringify(w));
      });
      await p.reload();
      ok(await wait(p, () => !!document.querySelector('#mini .ct') && /3:12/.test(document.querySelector('#mini .ct').textContent)), '第 2 步：视频首页出现「接着看，从 3:12」卡');
      const vHomeClicks = await countClickable(p);
      ok(vHomeClicks.length <= 8, `视频首页常驻能点 <= 8 处（实测 ${vHomeClicks.length}：${vHomeClicks.join('、')}）`);
      ok(await p.evaluate(() => !document.body.textContent.includes('AI 基础') && !document.body.textContent.includes('你按下回车之后')), '视频首页搜不到播客条目');
      ok(await p.evaluate(() => [...document.querySelectorAll('#home button')].filter(el => el.offsetParent && el.getBoundingClientRect().height < 44).length === 0), '视频首页所有可点元素高 >= 44px');
      await p.waitForTimeout(150);
      await p.screenshot({ path: path.join(out, 'n_打开看视频.png') });

      // 历史弹层截图
      await openHist(p);
      ok(await p.evaluate(() => /看过的/.test(document.getElementById('sheet').textContent) && document.querySelectorAll('#sheet .nt1').length > 0), '看过的有内容');
      await p.waitForTimeout(150);
      await p.screenshot({ path: path.join(out, 'n_历史.png') });
      await p.tap('#veil', { position: { x: 10, y: 10 } });
      await p.waitForTimeout(120);

      // 更多弹层截图 + 设置截图
      await openMore(p);
      await p.waitForTimeout(150);
      await p.screenshot({ path: path.join(out, 'n_更多.png') });
      ok(await p.locator('#sheet #max').isVisible(), '视频「更多」一层就能改每天上限');
      await p.tap('#veil', { position: { x: 10, y: 10 } });
      await p.waitForTimeout(120);

      // 进「审美」主题页截图
      await p.locator('#pg .tp', { hasText: '审美' }).tap();
      await p.waitForSelector('#pg .nt1');
      ok(await p.evaluate(() => !document.body.textContent.includes('AI 基础') && document.querySelectorAll('#pg .ls .nt1').length === 4), '视频主题页只列视频，没看过的 4 条都在，看完的那条收走了');
      await p.waitForTimeout(150);
      await p.screenshot({ path: path.join(out, 'n_进一个主题.png') });

      // 点大卡进视频播放页截图 + 横屏截图
      await tapNext(p);
      await p.waitForSelector('#full .stage iframe');
      await p.waitForTimeout(200);
      await p.screenshot({ path: path.join(out, 'n_正在看.png') });
      await p.tap('#full .wd');
      await p.waitForTimeout(200);
      await p.screenshot({ path: path.join(out, '横屏.png') });
      await p.tap('.unwide');
      await p.waitForTimeout(120);
      await p.tap('#full .hd button:has-text("返回")');
      await p.waitForTimeout(120);

      // 切到听播客首页截图 + 能点数 <= 6 + 隔离
      await p.tap('#tab-p');
      // 存的是旧配音里的 245 秒 / 655.16 秒，重新配音后要按现在的总长换算
      const now2 = JSON.parse(fs.readFileSync(path.join(__dirname, '../episodes/index.json'), 'utf8')).episodes.find(e => e.id === 'ai-02-ai-map').duration;
      const at2 = Math.floor(245 / 655.16 * now2), from2 = Math.floor(at2 / 60) + ':' + String(at2 % 60).padStart(2, '0');
      ok(await wait(p, t => !!document.querySelector('#mini .ct') && document.querySelector('#mini .ct').textContent.includes(t), from2), `第 2 步：播客首页出现「接着听，从 ${from2}」卡`);
      const pHomeClicks = await countClickable(p);
      ok(pHomeClicks.length === 8, `播客首页常驻能点 8 处（含细条上的播放）（实测 ${pHomeClicks.length}：${pHomeClicks.join('、')}）`);
      ok(await p.evaluate(() => !document.body.textContent.includes('黑泽明') && !document.body.textContent.includes('审美')), '播客首页搜不到视频条目');
      await p.waitForTimeout(150);
      await p.screenshot({ path: path.join(out, 'n_打开听播客.png') });

      // 进「AI 基础」主题页截图
      await p.locator('#pg .tp', { hasText: 'AI 基础' }).tap();
      await p.waitForSelector('#pg .nt1');
      ok(await p.evaluate(want => !document.body.textContent.includes('黑泽明') && [...document.querySelectorAll('#pg .ls .nt1 b em')].map(e => e.textContent).join() === want && document.querySelectorAll('#pg .cur').length === 1, epsData.map(e => e.n).filter(n => n !== 1).sort((x, y) => x - y).join()), '播客主题页只列播客，没听过的按顺序都在，只标出 1 条正在听的');
      await p.waitForTimeout(150);
      await p.screenshot({ path: path.join(out, 'n_播客主题.png') });

      // 点大卡进播客播放页截图 + 能点数 === 5 + 文稿/题目截图
      await p.tap('#mini .ct');
      ok(await wait(p, () => !document.getElementById('full').hidden && /四个词/.test(document.querySelector('#full .ep .why')?.textContent || '')), '播客播放页打开并加载 summary 首句');
      const pPlayClicks = await countClickable(p);
      ok(pPlayClicks.length === 5, `播客播放页常驻能点 5 处（实测 ${pPlayClicks.length}：${pPlayClicks.join('、')}）`);
      await p.waitForTimeout(200);
      await p.screenshot({ path: path.join(out, 'n_播一集播客.png') });

      // 「看文字」进文字页，切题目截图，再切回来
      await p.tap('#docbtn');
      await p.tap('#reader-seg button[data-m=quiz]');
      await p.waitForSelector('#reader-body .q .o');
      await p.waitForTimeout(150);
      await p.screenshot({ path: path.join(out, '题目.png') });
      await p.tap('#reader-seg button[data-m=text]');
      ok(await wait(p, () => document.querySelectorAll('#reader-body .line').length > 20), '文稿加载完成');
      await p.waitForTimeout(150);
      await p.screenshot({ path: path.join(out, '文稿.png') });

      ok(!p.errs.length, '390×664 深色全套截图流程无报错 ' + p.errs);
      await c.close();
    }

    // 1b: 390×664 2x 浅色截图 + 对比度 + 无进度时视频播放页常驻能点数 === 5
    {
      const { p, c } = await open({ viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, colorScheme: 'light' });
      await p.goto(BASE);
      await wait(p, () => document.querySelectorAll('#pg .tp').length === 2);
      await wait(p, n => JSON.parse(localStorage.getItem('app-eps') || '[]').length === n, N);
      ok(await p.locator('#mini .ct').count() === 0, '第 2 步：无进度时不显示接着看卡，不留空白');
      const crHd = await contrastOf(p, '#bar h3', 'body');
      ok(crHd >= 4.5, `浅色模式标题对比度 ${crHd}:1 >= 4.5:1`);
      await p.waitForTimeout(150);
      await p.screenshot({ path: path.join(out, '看视频_浅.png') });

      // 进「审美」点黑泽明（pos=0）验证视频播放页常驻能点 === 5 处
      await p.locator('#pg .tp', { hasText: '审美' }).tap();
      await p.waitForSelector('#pg .nt1');
      await tapNext(p);
      await p.waitForSelector('#full .stage iframe');
      const vPlayClicks = await countClickable(p);
      ok(vPlayClicks.length === 5, `视频播放页常驻能点 5 处（实测 ${vPlayClicks.length}：${vPlayClicks.join('、')}）`);
      await p.tap('#full .hd button:has-text("返回")');
      await p.waitForTimeout(100);

      await p.tap('#tab-p');
      await wait(p, () => document.querySelectorAll('#pg .tp').length === 1);
      await p.waitForTimeout(150);
      await p.screenshot({ path: path.join(out, '听播客_浅.png') });
      ok(!p.errs.length, '390×664 浅色无报错 ' + p.errs);
      await c.close();
    }

    // 1c: 4 种手机尺寸不滚动检查（390×664, 390×844, 430×932 全页不滚；375×553 首页与播放页不滚，主题页仅 .ls 滚）+ 横屏不溢出 + 主题多时只有主题区滚
    for (const [w, h] of [[390, 664], [390, 844], [430, 932], [375, 553]]) {
      const small = w === 375 && h === 553;
      const seedSc = {
        'app-hist': { 'vid:bili:BV17W411H77B:17': Date.now(), 'ep:ai-02-ai-map': Date.now() },
        'app-pos': { 'ai-02-ai-map': { t: 245, d: 655.16, done: false, hit: [] } }
      };
      const { p, c } = await open({ viewport: { width: w, height: h } }, seedSc);
      await p.goto(BASE);
      await wait(p, () => document.querySelectorAll('#pg .tp').length === 2);
      await wait(p, n => JSON.parse(localStorage.getItem('app-eps') || '[]').length === n, N);
      await p.evaluate(() => {
        const w = JSON.parse(localStorage.getItem('app-watch'));
        w.items[0].pos = 192;
        localStorage.setItem('app-watch', JSON.stringify(w));
      });
      await p.reload();
      await wait(p, () => !!document.querySelector('#mini .ct'));

      const vh = await checkNoScroll(p, '#pg .tps');
      ok(vh.ok, `${w}×${h} 视频首页不用滚（outer=${vh.r0.sh}/${vh.r0.ch} tps=${vh.r0.ish}/${vh.r0.ich}）`);

      // 进视频主题页
      await p.locator('#pg .tp', { hasText: '审美' }).tap();
      await p.waitForSelector('#pg .nt1');
      const vt = await checkNoScroll(p, '');
      ok(vt.ok, `${w}×${h} 视频主题页外层不用滚（outer=${vt.r0.sh}/${vt.r0.ch} ls=${vt.r0.ish}/${vt.r0.ich}）`);
      ok(await p.evaluate(() => document.getElementById('pg').scrollWidth <= document.getElementById('pg').clientWidth + 1), `${w}×${h} 视频主题页不能左右滑`);

      // 进视频播放页 + 横屏不溢出
      await tapNext(p);
      await p.waitForSelector('#full .stage iframe');
      const vw = await checkNoScroll(p, '#full .body');
      ok(vw.ok, `${w}×${h} 视频播放页不用滚（outer=${vw.r0.sh}/${vw.r0.ch} body=${vw.r0.ish}/${vw.r0.ich}）`);
      await p.tap('#full .wd');
      await p.waitForTimeout(180);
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

      // 切到播客首页 -> 播客主题页 -> 播客播放页
      await p.tap('#tab-p');
      await wait(p, () => !!document.querySelector('#mini .ct') && document.querySelectorAll('#pg .tp').length === 1);
      const ph = await checkNoScroll(p, '#pg .tps');
      ok(ph.ok, `${w}×${h} 播客首页不用滚（outer=${ph.r0.sh}/${ph.r0.ch} tps=${ph.r0.ish}/${ph.r0.ich}）`);

      await p.locator('#pg .tp', { hasText: 'AI 基础' }).tap();
      await p.waitForSelector('#pg .nt1');
      // 第 10 集起小屏一屏放不下：外层不滚，只有清单自己滚
      const long = small || N > 9;
      const pt = await checkNoScroll(p, long ? '' : '#pg .ls');
      if (long) {
        const onlyLs = await p.evaluate(() => {
          const pg = document.getElementById('pg'), ls = document.querySelector('#pg .ls'), nx = null;
          return pg.scrollHeight <= pg.clientHeight + 1 && (!nx || nx.scrollHeight <= nx.clientHeight + 1) && ls.getBoundingClientRect().bottom <= pg.getBoundingClientRect().bottom + 1;
        });
        ok(pt.ok && onlyLs, `${w}×${h} 播客主题页外层不滚、大卡完整、清单不越界`);
      } else {
        ok(pt.ok, `${w}×${h} 播客主题页不用滚（outer=${pt.r0.sh}/${pt.r0.ch} ls=${pt.r0.ish}/${pt.r0.ich}）`);
      }

      await tapNext(p);
      await p.waitForSelector('#full #play');
      const pe = await checkNoScroll(p, '');
      ok(pe.ok && await p.evaluate(() => document.getElementById('full').scrollWidth <= document.getElementById('full').clientWidth + 1), `${w}×${h} 播客播放页不用上下滚也不能左右滑`);
      await p.tap('#play'); // 暂停
      ok(!p.errs.length, `${w}×${h} 无报错 ` + p.errs);
      await c.close();
    }

    // 1d: 电脑 1280×800 截图与宽度断言（内容居中 <= 480px，视频 <= 960px）
    {
      const { p, c } = await open({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1, colorScheme: 'dark' });
      await p.goto(BASE);
      await wait(p, () => document.querySelectorAll('#pg .tp').length === 2);
      const homeW = await p.evaluate(() => document.getElementById('home').getBoundingClientRect().width);
      ok(homeW <= 480.5, `第 15 步 电脑 1280×800 首页居中且最宽 480px（实测 ${Math.round(homeW)}px）`);
      await p.waitForTimeout(150);
      await p.screenshot({ path: path.join(out, '看视频_电脑.png') });

      await p.locator('#pg .tp', { hasText: '审美' }).click();
      await p.waitForSelector('#pg .nt1');
      await tapNext(p, true);
      await p.waitForSelector('#full .stage iframe');
      const stageW = await p.evaluate(() => document.querySelector('#full .stage').getBoundingClientRect().width);
      ok(stageW <= 960.5 && stageW > 480, `第 15 步 电脑 1280×800 播放页视频最宽 960px（实测 ${Math.round(stageW)}px）`);
      await p.waitForTimeout(150);
      await p.screenshot({ path: path.join(out, '播放页_电脑.png') });
      ok(!p.errs.length, '电脑 1280×800 无报错 ' + p.errs);
      await c.close();
    }

    /* ===== 块 2：第 4 步同步 play() & 点清单里的一条放第 3 条 + 第 5/6/7/8/9/10/12 步全交互 ===== */
    {
      const { p, c } = await open({ viewport: { width: 390, height: 664 }, colorScheme: 'dark' });
      // 在 click 派发期间监视 HTMLMediaElement.prototype.play 是否被同步调用
      await p.addInitScript(() => {
        window.__playSyncLog = [];
        let inClick = false;
        document.addEventListener('click', () => { inClick = true; }, true);
        document.addEventListener('click', () => { setTimeout(() => { inClick = false; }, 0); }, false);
        const orig = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function (...args) {
          window.__playSyncLog.push({ inClick, src: this.src });
          return orig.apply(this, args);
        };
      });
      await p.goto(BASE);
      await wait(p, () => document.querySelectorAll('#pg .tp').length === 2);
      await wait(p, n => JSON.parse(localStorage.getItem('app-eps') || '[]').length === n, N);

      // --- 第 4 步（视频）：点清单里的一条（大卡是第 1 条黑泽明，清单第 1=运动镜头、第 2=苹果排版、第 3=YC 设计点评），放的就是第 3 条！ ---
      await p.locator('#pg .tp', { hasText: '审美' }).tap();
      await p.waitForSelector('#pg .ls .nt1');
      const thirdVidTitle = (await p.locator('#pg .ls .nt1', { hasText: 'YC 设计点评' }).locator('b').textContent()).trim();
      await p.locator('#pg .ls .nt1', { hasText: 'YC 设计点评' }).locator('.in').tap();
      await p.waitForSelector('#full .stage iframe');
      const playedVidTitle = await p.getAttribute('#full .stage iframe', 'title');
      ok(playedVidTitle === thirdVidTitle && /YC 设计点评/.test(playedVidTitle), `第 4 步（视频）：点清单里的一条「${thirdVidTitle}」，放的就是「${playedVidTitle}」`);

      // 从主题页进播放页 -> 返回应回主题页
      await p.goBack();
      await p.waitForTimeout(180);
      ok(await p.locator('#full').isHidden() && /审美/.test(await p.textContent('#bar')), '第 12 步：从主题页进视频播放页，按返回键回到主题页');
      // 点已选中底部入口 -> 回到主题首页
      await p.tap('#tab-v');
      await p.waitForTimeout(120);
      ok(await p.locator('#pg .tp').count() === 2, '第 7 步：点已选中的「看视频」回到主题首页');

      // --- 第 4 步（播客）：点清单里的一条（大卡=第1集，清单第 1=第2集、第 2=第3集、第 3=第4集「注意力」），放的就是第 4 集，且 play() 在 click 同步调用！ ---
      await p.tap('#tab-p');
      await wait(p, () => document.querySelectorAll('#pg .tp').length === 1);
      await p.locator('#pg .tp', { hasText: 'AI 基础' }).tap();
      await p.waitForSelector('#pg .ls .nt1');
      const thirdPodTitle = (await p.locator('#pg .ls .nt1').nth(3).locator('b').textContent()).trim();
      await p.evaluate(() => { window.__playSyncLog = []; });
      await p.locator('#pg .ls .nt1').nth(3).locator('.in').click();
      ok(await wait(p, () => document.getElementById('au').currentTime > 0.2), '第 4 步（播客）：点清单里的一条立即出声');
      const podPlayCheck = await p.evaluate(() => ({
        title: document.querySelector('#full .ep h2')?.textContent || '',
        src: document.getElementById('au').currentSrc || document.getElementById('au').src,
        syncLog: window.__playSyncLog
      }));
      ok(/注意力/.test(podPlayCheck.title) && /ai-04-attention/.test(podPlayCheck.src) && /注意力/.test(thirdPodTitle), `第 4 步（播客）：点清单里的一条「${thirdPodTitle}」，放的就是第 4 集`);
      ok(podPlayCheck.syncLog.length > 0 && podPlayCheck.syncLog[0].inClick === true, `第 4 步（iPhone 同步播放）：play() 在 click 事件派发期间同步调用（log=${JSON.stringify(podPlayCheck.syncLog)}）`);

      // --- 第 12 步：从播客播放页进文稿 -> 返回回播客播放页 -> 再返回回主题页（声音不停！） ---
      await p.tap('#docbtn');
      ok(await wait(p, () => document.querySelectorAll('#reader-body .line').length > 10), '从播客播放页进文稿');
      await p.goBack();
      await p.waitForTimeout(180);
      ok(await p.locator('#full.ear-full #play').isVisible() && !(await aud(p)).p, '返回第 1 层：退出文稿回到播客播放页，声音不停');
      await p.tap('#ear-back');
      await p.waitForTimeout(180);
      ok(await p.locator('#full').isHidden() && /AI 基础/.test(await p.textContent('#bar')) && !(await aud(p)).p, '返回第 2 层：从播客播放页回到主题页，声音不停');
      // 再回播客首页：接着听卡图标为暂停样式，点开不打断声音，退回播客首页
      await p.tap('#bar [data-a=up]');
      await p.waitForTimeout(150);
      const tBeforeCont = (await aud(p)).t;
      ok(await p.evaluate(() => !!document.querySelector('#mini .pp svg path[d*="M6 4.5h4.2"]')), '第 2 步：播客正在播时接着听卡图标是暂停样式');
      await p.tap('#mini .ct');
      await p.waitForTimeout(180);
      ok(await p.locator('#full.ear-full #play').isVisible() && !(await aud(p)).p && (await aud(p)).t >= tBeforeCont - 0.1, '第 2 步：点正在播的接着听卡只打开播放页，不打断声音');
      await p.goBack();
      await p.waitForTimeout(180);
      ok(await p.locator('#full').isHidden() && /AI 基础/.test(await p.textContent('#bar')) && !(await aud(p)).p, '从首页细条进播放页，退一次先到主题清单，声音不停');
      await p.goBack();
      await p.waitForTimeout(180);
      ok(await p.locator('#pg .tp').count() === 1, '再退一次到播客首页');
      await p.tap('#mini .pp');
      await p.waitForTimeout(150);
      ok((await aud(p)).p && await p.locator('#full').isHidden(), '细条左边按钮就地暂停，不打开播放页');
      await p.tap('#mini .pp');
      await p.waitForTimeout(250);
      ok(!(await aud(p)).p, '再点就地继续');
      // 连点两下返回：停在主题清单，不误放别的
      await p.locator('#pg .tp', { hasText: 'AI 基础' }).tap();
      await p.tap('#mini .ct');
      await p.waitForTimeout(500);
      const rb = await p.locator('#ear-back').boundingBox(), rx = rb.x + 30, ry = rb.y + 22, src0 = (await aud(p)).src;
      await p.touchscreen.tap(rx, ry);
      await p.waitForTimeout(150);
      await p.touchscreen.tap(rx, ry);
      await p.waitForTimeout(150);
      ok(await p.locator('#full').isHidden() && /AI 基础/.test(await p.textContent('#bar')) && (await aud(p)).src === src0 && !(await aud(p)).p, '连点两下返回，停在主题清单，还是原来那一集在响');
      await p.tap('#bar [data-a=up]');
      // 在「看视频」暂停播客，细条仍是这一集，再点就继续
      await p.tap('#tab-v');
      await p.tap('#mini .pp');
      await p.waitForTimeout(150);
      ok((await aud(p)).p && /注意力/.test(await p.textContent('#mini')), '在「看视频」用细条暂停后，细条里还是这一集');
      await p.tap('#mini .pp');
      await p.waitForTimeout(200);
      ok(!(await aud(p)).p && await p.locator('#full').isHidden(), '再点同一处，播客接着响，没有打开视频');
      await p.tap('#tab-p');

      // --- 第 7 步 & 第 12 步：播客在响切到「看视频」，底部右边写「正在播」，点了直开正在播的那集，退一次回到看视频 ---
      await p.tap('#tab-v');
      await p.waitForTimeout(150);
      ok(/正在播/.test(await p.textContent('#mini')) && !(await aud(p)).p, '播客在响、人在「看视频」时细条写「正在播」');
      await p.tap('#tab-p');
      await p.waitForTimeout(180);
      ok(await p.locator('#full').isHidden() && await p.locator('#pg .tp').count() === 1, '播客在响时点「听播客」到的是播客首页，不会被直接带进播放页');
      await p.tap('#tab-v');
      await p.tap('#mini .ct');
      await p.waitForTimeout(180);
      ok(await p.locator('#full.ear-full #play').isVisible() && /注意力/.test(await p.textContent('#full .ep h2')) && !(await aud(p)).p, '在「看视频」点细条打开正在播的那一集');
      await p.tap('#ear-back');
      await p.waitForTimeout(180);
      ok(await p.locator('#full').isHidden() && /AI 基础/.test(await p.textContent('#bar')), '从「看视频」的细条进播放页，返回先到这一集的主题清单');

      // --- 从「历史」进播放页，退一次到主题清单，再退到首页（不重开历史弹层，不多出空层） ---
      await p.tap('#tab-v');
      await openHist(p);
      await p.locator('#sheet .nt1[data-k^="vid:"] .in').first().tap();
      await p.waitForSelector('#full .stage iframe');
      ok((await aud(p)).p, '第 7 步：打开视频时播客自动暂停');
      await p.goBack();
      await p.waitForTimeout(180);
      ok(await p.locator('#full').isHidden() && await p.locator('#veil').isHidden() && /审美|AI 前沿/.test(await p.textContent('#bar')), '从历史进播放页，退一次到主题清单，不重开弹层');
      await p.goBack();
      await p.waitForTimeout(180);
      ok(/视频/.test(await p.textContent('#bar')) && await p.evaluate(() => App.nav.depth()) === 0, '再退一次到首页，没有多余的层');

      // --- 第 5 步：哔哩哔哩位置估算 + 「改位置」只对不报进度网站出现 + 「看完了，下一条」与撤销（进度/完成/历史/大卡全恢复） ---
      await p.locator('#pg .tp', { hasText: '审美' }).tap();
      await p.waitForSelector('#pg .nt1');
      await tapNext(p); // 黑泽明 BV17W411H77B?p=17
      await p.waitForSelector('#full .stage iframe');
      ok(/bvid=BV17W411H77B&p=17/.test(await p.getAttribute('.stage iframe', 'src')), '哔哩哔哩第 17 P 地址对');
      ok(await p.evaluate(() => document.querySelector('#full a.out').getBoundingClientRect().height >= 44), '播放页外链高 >= 44px');
      ok(await p.locator('#full [data-a=fix]').isHidden(), '位置为 0 时暂不露出「改位置」');
      // 模拟点进 iframe 估位置
      await p.evaluate(() => { document.querySelector('.stage iframe').focus(); window.dispatchEvent(new Event('blur')); });
      await p.waitForTimeout(2200);
      ok(await p.locator('#full [data-a=fix]').isVisible(), '第 5 步：哔哩哔哩估出位置后作者行右边出现「改位置」');
      await p.tap('#full [data-a=fix]');
      await p.fill('#sheet #fx', '3:12');
      await p.tap('#sheet button:has-text("记住")');
      await p.waitForTimeout(180);
      ok((await st(p)).items.find(x => x.vid === 'BV17W411H77B').pos === 192, '第 5 步：「改位置」保存 3:12（192 秒）');

      // 横屏不重建 iframe + 画面按钮点得到 + 返回键退横屏
      await p.evaluate(() => { window._ifr = document.querySelector('.stage iframe'); });
      const biliFrame = p.frames().find(f => /bilibili/.test(f.url()));
      await biliFrame.evaluate(() => { window._alive = 99; });
      await p.tap('#full .wd');
      await p.waitForTimeout(200);
      const wideCheck = await p.evaluate(() => {
        const stRect = document.querySelector('.stage').getBoundingClientRect();
        const uw = document.querySelector('.unwide'), uwRect = uw.getBoundingClientRect();
        return { sameIframe: document.querySelector('.stage iframe') === window._ifr, text: uw.textContent, name: uw.getAttribute('aria-label'), icon: !!uw.querySelector('svg'), size: [uwRect.width, uwRect.height], stRect: [stRect.x, stRect.y, stRect.width, stRect.height] };
      });
      ok(wideCheck.sameIframe && (await biliFrame.evaluate(() => window._alive)) === 99, '横屏只转样式，不移动、不重建 iframe');
      ok(!wideCheck.text && wideCheck.icon && wideCheck.name === '退出全屏' && wideCheck.size.every(n => n >= 44), '退出是图标，不写字，点得到');
      await p.touchscreen.tap(wideCheck.stRect[0] + 20, wideCheck.stRect[1] + wideCheck.stRect[3] - 20);
      await p.waitForTimeout(150);
      ok((await biliFrame.textContent('button')) === '点到了', '横屏转过来后播放器里按钮仍点得到');
      await p.goBack();
      await p.waitForTimeout(180);
      ok(await p.evaluate(() => !document.documentElement.classList.contains('wide') && document.querySelector('.stage iframe') === window._ifr), '第 12 步：返回键先退横屏，留在播放页');

      // 点「看完了，下一条」-> 标看完、回主题页、下一条上大卡、不自动播、带撤销 -> 点撤销全部恢复！
      const beforeFin = await p.evaluate(() => {
        const w = JSON.parse(localStorage.getItem('app-watch'));
        const k = w.items.find(x => x.vid === 'BV17W411H77B');
        const h = JSON.parse(localStorage.getItem('app-hist') || '{}');
        return { pos: k.pos, hist: h['vid:bili:BV17W411H77B:17'] || 0 };
      });
      await p.tap('#full [data-a=fin]');
      await p.waitForTimeout(200);
      ok(/运动镜头详解/.test(await p.textContent('#full .vt')) && /BV1Db411T7Et/.test(await p.getAttribute('#full iframe', 'src')) && /标成看完了/.test(await p.textContent('#toast')) && (await st(p)).items.find(x => x.vid === 'BV17W411H77B').done > 0,
        '第 5 步：点「看完了，下一条」标看完，直接打开本主题下一条，能撤销');
      await p.locator('#toast button', { hasText: '撤销' }).tap();
      await p.waitForTimeout(180);
      const afterUndo = await p.evaluate(() => {
        const w = JSON.parse(localStorage.getItem('app-watch'));
        const k = w.items.find(x => x.vid === 'BV17W411H77B');
        const h = JSON.parse(localStorage.getItem('app-hist') || '{}');
        return { done: k.done, pos: k.pos, hist: h['vid:bili:BV17W411H77B:17'] || 0, nx: document.querySelector('#full .vt')?.textContent + document.querySelector('#mini')?.textContent };
      });
      const expectMmss = Math.floor(afterUndo.pos / 60) + ':' + String(Math.floor(afterUndo.pos) % 60).padStart(2, '0');
      ok(afterUndo.done === 0 && afterUndo.pos >= beforeFin.pos && afterUndo.pos <= beforeFin.pos + 3 && afterUndo.hist >= beforeFin.hist && /黑泽明/.test(afterUndo.nx) && afterUndo.nx.includes(expectMmss),
        `第 5 步：「看完了，下一条」撤销后进度、完成标记、历史与大卡完全恢复（pos=${Math.floor(afterUndo.pos)}s）`);

      // 验证重看已看完条目从 0 开始，且在重新看完前仍留在历史里
      await p.tap('#full [data-a=fin]');
      await p.waitForTimeout(200);
      await p.goBack();
      await p.waitForTimeout(200);
      ok(await p.locator('#full').isHidden() && /审美/.test(await p.textContent('#bar')), '在下一条里返回，先到主题清单');
      // 黑泽明看完了，从清单收走；要重看到「看过」里点
      ok(!await p.locator('#pg .ls .nt1', { hasText: '黑泽明' }).count(), '6.0：看完的从清单收走');
      await p.tap('#bar [data-a=up]');
      await openHist(p);
      await p.locator('#sheet .nt1', { hasText: '黑泽明' }).locator('.in').tap();
      await p.waitForSelector('#full .stage iframe');
      const rewatchSrc = await p.getAttribute('#full .stage iframe', 'src');
      await p.tap('#full .hd button:has-text("返回")');
      await p.tap('#bar [data-a=up]');
      await openHist(p);
      const rewatchInHist = await p.evaluate(() => {
        const rows = [...document.querySelectorAll('#sheet .nt1')];
        return rows.length > 0 && /黑泽明/.test(rows[0].textContent) && !/看完了/.test(rows[0].textContent);
      });
      ok(!/[?&]t=/.test(rewatchSrc) && rewatchInHist, '第 4 & 8 步：点已看完条目从 0 重看，且在重新看完前仍留在历史最前');
      await p.tap('#veil', { position: { x: 10, y: 10 } });

      // --- 第 9 步：更多 -> 返回键逐层退回 + 加视频（YT/TED/Vimeo/web）后自动进入「自己加的」主题页 ---
      await openMore(p);
      await p.waitForSelector('#sheet #max');
      await p.locator('#sheet button', { hasText: '搬到另一台设备' }).tap();
      await p.waitForSelector('#sheet #import');
      await p.goBack();
      await p.waitForTimeout(150);
      ok(await p.locator('#sheet #max').isVisible(), '第 12 步：返回键第 1 层退回「更多」');
      await p.goBack();
      await p.waitForTimeout(150);
      ok(await p.locator('#veil').isHidden() && p.url().startsWith(BASE), '第 12 步：返回键第 2 层退回首页不离开网页');

      await openMore(p);
      await p.locator('#sheet button', { hasText: /^加视频/ }).tap();
      await p.fill('#sheet #paste', 'https://youtu.be/mQZB0l-rhxE\nhttps://www.ted.com/talks/julian_treasure_how_to_speak\nhttps://vimeo.com/76979871\n看看这个 https://example.com/v/1');
      await p.tap('#sheet button:has-text("加入")');
      await p.waitForTimeout(350);
      ok(/自己加的/.test(await p.textContent('#bar')) && /加了 4 条/.test(await p.textContent('#toast')), '第 9 步：加视频（YT/TED/Vimeo/web）成功后自动进入「自己加的」主题页');

      // 英文 YouTube：能点 === 6 处、无「改位置」、字幕弹层（机器翻译/齿轮/作者中文/关/自己.srt+横屏字幕）、笔记、出错退横屏、播完退横屏回主题页可撤销
      await p.locator('#pg .ls .nt1', { hasText: '网上取到的片名' }).first().locator('.in').tap();
      ok(await wait(p, () => window.P && P.sets.length), '英文 YouTube 开播');
      const ytClicks = await countClickable(p);
      ok(ytClicks.length === 6, `英文 YouTube 播放页常驻能点 6 处（实测 ${ytClicks.length}：${ytClicks.join('、')}）`);
      ok(await p.locator('#full [data-a=fix]').count() === 0, '第 5 步：YouTube 不出现「改位置」');
      ok(await p.evaluate(() => P.o.playerVars.cc_load_policy === 1 && P.sets.at(-1).translationLanguage?.languageCode === 'zh-Hans'), '英文 YouTube 自动请求中文字幕');

      await p.tap('#full .hd button:has-text("字幕：")');
      await p.waitForSelector('#sheet .seg');
      ok(/机器翻译/.test(await p.textContent('#sheet')) && /齿轮/.test(await p.textContent('#sheet')), '字幕弹层保留机器翻译与齿轮提示');
      await p.evaluate(() => { window.TRACKS = [{ languageCode: 'en' }, { languageCode: 'zh-CN' }]; });
      await p.tap('#sheet .seg button:has-text("中文")');
      ok(await p.evaluate(() => P.sets.at(-1).languageCode === 'zh-CN'), '有作者中文字幕优先用作者配的');
      await p.tap('#sheet .seg button:has-text("关")');
      ok(await p.evaluate(() => !P.sets.at(-1).languageCode) && /字幕：关/.test(await p.textContent('#full .hd')), '字幕能关');
      await p.tap('#sheet .seg button:has-text("中文")');
      await p.setInputFiles('#sheet input[type=file]', { name: 'a.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:04:59,000\n自己的中文字幕\n') });
      ok(await wait(p, () => document.querySelector('.cue').textContent === '自己的中文字幕'), '自定义 .srt 字幕跟着放');
      await p.goBack();
      await p.waitForTimeout(150);
      ok(await p.locator('#veil').isHidden() && await p.locator('#full .stage').isVisible(), '播放页返回键先关字幕弹层');

      await p.tap('#full .wd');
      await p.waitForTimeout(180);
      ok(await p.evaluate(() => {
        const c = document.querySelector('.cue'), s = document.querySelector('.stage');
        const cr = c.getBoundingClientRect(), sr = s.getBoundingClientRect();
        return !c.hidden && c.textContent === '自己的中文字幕' && cr.top >= sr.top - 2 && cr.bottom <= sr.bottom + 2;
      }), '横屏里自定义字幕压在画面内显示');
      await p.tap('.unwide');

      // 记笔记 + 删除笔记提示条不盖按钮
      ok(await p.locator('#note-acts').isHidden(), '未输入笔记前隐藏「记下」「记成问题」');
      await p.tap('#note');
      await p.waitForTimeout(100);
      ok(await p.evaluate(() => P.s === 2), '记笔记自动暂停 YouTube');
      await p.fill('#note', '一条笔记');
      ok(await p.locator('#note-acts').isVisible(), '输入后出现「记下」「记成问题」');
      await p.tap('#note-acts button:has-text("记下")');
      ok(await p.locator('.note-row').count() === 1 && await p.locator('button:has-text("复制去问 AI")').isVisible(), '笔记保存并显示「复制去问 AI」');
      await p.tap('.note-row button:has-text("删除")');
      await p.waitForTimeout(150);
      const tWatch = await checkToastNotCoveringButtons(p);
      ok(tWatch.ok, `播放页提示条不盖住任何按钮（${tWatch.blocked.join(',')}）`);
      await p.locator('#toast button', { hasText: '撤销' }).tap();

      // 出错退横屏
      await p.tap('#full .wd');
      await p.waitForTimeout(150);
      await p.evaluate(() => P.o.events.onError({ data: 100 }));
      await p.waitForTimeout(180);
      ok(await p.evaluate(() => !document.documentElement.classList.contains('wide') && /私享|删除/.test(document.querySelector('.stage').textContent)), '视频出错自动退横屏并提示');
      await p.tap('#full .hd button:has-text("返回")');

      // 重开 YouTube 横屏播完 -> 退横屏回主题页、下一条上大卡、可撤销
      await p.locator('#pg .ls .nt1', { hasText: '网上取到的片名' }).first().locator('.in').tap();
      await wait(p, () => window.P && P.sets.length);
      await p.tap('#full .wd');
      await p.waitForTimeout(150);
      await p.evaluate(() => P.o.events.onStateChange({ data: 0 }));
      await p.waitForTimeout(220);
      ok(await p.evaluate(() => !document.documentElement.classList.contains('wide') && document.getElementById('full').hidden && /自己加的/.test(document.getElementById('bar').textContent)), '第 5 步：YouTube 播完自动退横屏、回主题页不自动开播');
      await p.locator('#toast button', { hasText: '撤销' }).tap();
      await p.waitForTimeout(150);
      ok(/网上取到的片名/.test(await p.textContent('#pg .ls')), 'YouTube 播完可撤销，这条又回到「接着看」');

      // web 外链（「去看」->「再打开」，pos 保持 0）& TED 中文地址
      await p.locator('#pg .ls .nt1', { hasText: '看看这个' }).first().locator('.in').tap();
      await p.waitForSelector('#full .stage a.go');
      ok(await p.getAttribute('#full .stage a.go', 'href') === 'https://example.com/v/1', '放不了的网站给「去看」');
      await p.evaluate(() => { document.querySelector('#full .stage a.go').addEventListener('click', e => e.preventDefault()); document.querySelector('#full .stage a.go').click(); });
      await p.tap('#full .hd button:has-text("返回")');
      ok((await st(p)).items.find(x => x.site === 'web').pos === 0, '返修 B9：任意网站 pos 保持 0');

      await p.locator('#pg .ls .nt1', { hasText: 'julian' }).first().locator('.in').tap();
      await p.waitForSelector('#full .stage iframe');
      ok(/embed\.ted\.com\/talks\/lang\/zh-cn\/julian/.test(await p.getAttribute('#full .stage iframe', 'src')), 'TED 带中文字幕地址');
      await p.goBack();

      // --- 第 10 步 & 第 8 步：主题页「整理」移出 -> 提示条不盖按钮 -> 历史中隐藏 -> 撤销回到历史原位；移空主题自动回首页 ---
      await p.tap('#bar [data-a=up]'); // 回首页
      await p.locator('#pg .tp', { hasText: '审美' }).tap();
      await p.tap('#bar [data-a=tidy]');
      await p.locator('#pg .ls .r', { hasText: 'YC 设计点评' }).locator('[data-a=out]').tap();
      await p.waitForTimeout(180);
      const tTidy = await checkToastNotCoveringButtons(p);
      ok(tTidy.ok && await p.locator('#pg .ls .r', { hasText: 'YC 设计点评' }).count() === 0, `第 10 步：整理移出后消失且提示条不盖按钮（${tTidy.blocked.join(',')}）`);
      await p.locator('#toast button', { hasText: '撤销' }).tap();
      await p.waitForTimeout(150);
      ok(await p.locator('#pg .ls .r', { hasText: 'YC 设计点评' }).count() === 1, '第 10 步：整理移出可撤销');
      await p.tap('#bar [data-a=tidy]'); // 点「好了」结束整理
      ok(await p.locator('#pg [data-a=out]').count() === 0, '第 10 步：点「好了」结束整理');

      // 移出后验证历史中不显示，撤销后回到原来位置
      await p.tap('#bar [data-a=up]');
      await openHist(p);
      const histOrderBefore = await p.evaluate(() => [...document.querySelectorAll('#sheet .nt1')].map(el => el.dataset.k));
      await p.tap('#veil', { position: { x: 10, y: 10 } });
      await p.locator('#pg .tp', { hasText: '审美' }).tap();
      await p.tap('#bar [data-a=tidy]');
      await p.locator('#pg .ls .r', { hasText: 'YC 设计点评' }).locator('[data-a=out]').tap();
      await p.waitForTimeout(150);
      // 此时不撤销，先退回首页查历史确认已隐藏，再点撤销确认回原位
      await p.tap('#bar [data-a=up]');
      await openHist(p);
      const hiddenInHist = await p.evaluate(() => ![...document.querySelectorAll('#sheet .nt1')].some(el => el.dataset.k.includes('BV1698dzUEHt')));
      await p.locator('#toast button', { hasText: '撤销' }).tap();
      await p.waitForTimeout(180);
      const histOrderAfter = await p.evaluate(() => [...document.querySelectorAll('#sheet .nt1')].map(el => el.dataset.k));
      ok(hiddenInHist && JSON.stringify(histOrderAfter) === JSON.stringify(histOrderBefore), '第 8 步：移出条目在历史中不显示，撤销后回到原来位置');
      await p.tap('#veil', { position: { x: 10, y: 10 } });

      // 移空一个主题（自己加的 4 条全部移出）-> 自动回首页
      await p.locator('#pg .tp', { hasText: '自己加的' }).tap();
      await p.tap('#bar [data-a=tidy]');
      for (let i = 0; i < 4; i++) {
        await p.locator('#pg .ls [data-a=out]').first().tap();
        await p.waitForTimeout(80);
      }
      ok(await p.locator('#pg .tp').count() === 2 && /视频/.test(await p.textContent('#bar')), '第 10 步：主题被移空后自动回首页');

      // --- 播客待答题、更多 0 题隐藏、播完自动连播、全部看完无大卡 ---
      await p.tap('#tab-p');
      await openMore(p);
      ok(!/攒下没答的题/.test(await p.textContent('#sheet')), '第 9 步：0 题时「更多」不显示攒下没答的题');
      await p.tap('#veil', { position: { x: 10, y: 10 } });

      await p.locator('#pg .tp', { hasText: 'AI 基础' }).tap();
      await p.locator('#pg .ls .nt1', { hasText: '你按下回车之后' }).first().locator('.in').tap();
      await wait(p, () => document.getElementById('au').currentTime > 0.2);
      await p.evaluate(async () => { // 跳到第一题前半秒；重新配音后题目的时刻会变，不写死
        const l = (await (await fetch('../episodes/index.json')).json()).episodes;
        document.getElementById('au').currentTime = l.find(e => e.id === 'ai-01-next-token').marks[0] - 0.6;
      });
      await p.waitForTimeout(1500);
      ok(await p.textContent('#docbtn') === '看文字', '播到题目静默记进待答，入口一直叫「看文字」');
      await p.tap('#docbtn');
      ok(await p.textContent('#reader-seg [data-m=quiz]') === '题目，1 道没答', '题目那栏写着「1 道没答」');
      await p.tap('#reader-seg [data-m=quiz]');
      await p.waitForSelector('#reader-body .q .o');
      const a0 = await aud(p);
      await p.tap('#reader-body .q .o');
      await p.waitForTimeout(250);
      const a1 = await aud(p);
      ok(!a1.p && a1.t - a0.t < 4, '答题不动播放');
      await p.goBack();
      await p.waitForTimeout(150);
      ok(await p.evaluate(() => { const d = document.querySelector('#dots i.yes,#dots i.not').getBoundingClientRect(); return d.width === 8 && d.height === 8; }), '答过题的圆点还是 8×8 的小点');

      // 播完第 1 集自动连播下一集，且画面显示的条目与正在播的条目一致（回归 3.0 旧毛病 #2）
      await p.evaluate(() => { const a = document.getElementById('au'); a.currentTime = a.duration - 0.5; });
      ok(await wait(p, () => /ai-02-ai-map/.test(document.getElementById('au').currentSrc) && !document.getElementById('au').paused), '第 6 步：播客听完自动放本主题下一集');
      ok(/一张地图/.test(await p.textContent('#full .ep h2')), '回归校验：自动连播后播客播放页显示的条目与正在播的是同一条');
      await p.tap('#play'); // 暂停

      // 回归校验 3.0 旧毛病 #1：手机转横屏再转回来不跳到别的条
      await p.setViewportSize({ width: 844, height: 390 });
      await p.waitForTimeout(200);
      await p.setViewportSize({ width: 390, height: 664 });
      await p.waitForTimeout(200);
      ok(/一张地图/.test(await p.textContent('#full .ep h2')) && /ai-02-ai-map/.test((await aud(p)).src), '回归校验：手机转横屏再转回来仍停在同一集，不跳条');

      // 第 12 步：刷新后停在原来入口的首页，不自动出声
      await p.reload();
      await wait(p, () => document.querySelectorAll('#pg .tp').length === 1);
      ok(/播客/.test(await p.textContent('#bar')) && (await aud(p)).p && await p.locator('#full').isHidden(), '第 12 步：刷新后停在原来入口（听播客）的首页且不自动出声');

      // 第 3 步：主题全部看完，清单里都标看完，各条可重看
      await p.evaluate(() => {
        const w = JSON.parse(localStorage.getItem('app-watch'));
        for (const it of w.items) if (it.topic === '审美') it.done = Date.now();
        localStorage.setItem('app-watch', JSON.stringify(w));
        localStorage.setItem('app-tab', JSON.stringify('v'));
      });
      await p.reload();
      await wait(p, () => document.querySelectorAll('#pg .tp').length === 1);
      ok(!/审美/.test(await p.textContent('#pg')), '5.2：整个主题看完就从主页收走');
      await p.tap('#bar [data-a=hist]');
      await p.locator('#sheet [data-h=set]', { hasText: '审美' }).tap();
      await p.waitForSelector('#pg .ls .nt1');
      ok(await p.locator('#pg .ls .nt1.ok').count() === 5, '第 3 步：主题全部看完，清单里都标看完');
      await p.locator('#pg .ls .in').first().tap();
      await p.waitForSelector('#full .stage iframe');
      ok(!/[?&]t=/.test(await p.getAttribute('#full .stage iframe', 'src')), '第 3 步：全看完的主题清单各条可点重看');

      ok(await p.evaluate(() => ['eps', 'pos', 'rate', 'last', 'back', 'hk-watch-v1'].every(k => !localStorage.getItem(k))), '没有往旧页面的任何存储键里写');
      ok(!p.errs.length, '主交互流程无报错 ' + p.errs);
      await c.close();
    }

    /* ===== 块 3：旧数据迁移、位置换算、搬到另一台设备（含 app-hist 合并与旧版兼容）、#add=、320 宽、真横屏、B10/B11 ===== */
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

      // 升级补进历史：旧片一/黑泽明/看过的均写「更早」
      await openHist(p);
      ok(await p.evaluate(() => {
        const rows = [...document.querySelectorAll('#sheet .nt1')];
        return rows.length >= 3 && rows.every(r => /更早/.test(r.textContent));
      }), '第 8 步：无打开时间的旧记录补进历史，日期处写「更早」');
      await p.tap('#veil', { position: { x: 10, y: 10 } });

      // 播客位置按比例换算 + 语速 1.25× + 「更多」里出现待答 1 题
      await p.tap('#tab-p');
      await wait(p, n => JSON.parse(localStorage.getItem('app-eps') || '[]').length === n, N);
      const d2 = epsData.find(e => e.n === 2).duration;
      await p.tap('#mini .ct');
      ok(await wait(p, x => Math.abs(document.getElementById('au').currentTime - x) < 2, d2 / 2), '换过长度的录音，位置按比例接上');
      await p.tap('#play'); // 暂停
      // 进度条：点哪里就到哪里，跳后能回到刚才的位置；按住能拖；松手前不跳
      const box = await p.locator('.sl').boundingBox(), y = box.y + box.height / 2, X = f => box.x + 9 + f * (box.width - 18);
      const now = () => p.evaluate(() => { const a = document.getElementById('au'); return a.currentTime / a.duration; });
      ok(box.height >= 44, '进度条可点高度不小于 44 像素');
      for (const f of [0.8, 0.1, 0.62]) {
        await p.touchscreen.tap(X(f), y);
        await p.waitForTimeout(120);
        ok(Math.abs(await now() - f) < 0.01, `点进度条 ${f * 100}% 处就跳到那里（实际 ${(await now() * 100).toFixed(1)}%）`);
      }
      ok(/回到刚才的位置/.test(await p.textContent('#undo')) && await p.locator('#undo').isVisible(), '点跳以后有「回到刚才的位置」');
      const cdpS = await c.newCDPSession(p), touch = (type, x, yy) => cdpS.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: yy }] });
      await touch('touchStart', X(0.62), y);
      for (let i = 1; i <= 8; i++) await touch('touchMove', X(0.62 - i * 0.05), y + i * 3);
      ok(Math.abs(await now() - 0.62) < 0.01, '拖着没松手时声音位置不动');
      await touch('touchEnd');
      await p.waitForTimeout(120);
      ok(Math.abs(await now() - 0.22) < 0.01 && await p.locator('#full').isVisible(), '拖动松手后到那里，手指往下偏也不会收起播放页');
      // 往下划收起
      const top = await p.locator('.ear-stage').boundingBox();
      await touch('touchStart', 200, top.y + 10);
      for (let i = 1; i <= 6; i++) await touch('touchMove', 200, top.y + 10 + i * 20);
      await touch('touchEnd');
      await p.waitForTimeout(200);
      ok(await p.locator('#full').isHidden() && /AI 基础/.test(await p.textContent('#bar')), '在播放页往下划，收起到主题清单');
      await p.waitForTimeout(1500); // Chromium 会吞掉合成快划后的第一下点按，空白页也一样
      await p.tap('#bar [data-a=up]');
      await openMore(p);
      ok(/攒下没答的题\s*1 题/.test(await p.textContent('#sheet')), '第 9 步：有待答题时播客「更多」显示「攒下没答的题 1 题」');
      ok(await p.getAttribute('#sheet .seg button:has-text("1.25×")', 'aria-pressed') === 'true', '旧数据：语速 1.25× 保留在设置里');

      // 第 13 步：搬到另一台设备（导出含 app-hist、导入取较新时间、兼容旧版无 app-hist 备份）
      await p.evaluate(() => {
        const h = JSON.parse(localStorage.getItem('app-hist') || '{}');
        h['vid:yt:aaaaaaaaaaa:1'] = 2000000000000;
        h['ep:ai-01-next-token'] = 1000000000000;
        localStorage.setItem('app-hist', JSON.stringify(h));
      });
      await p.locator('#sheet button', { hasText: '搬到另一台设备' }).tap();
      await p.tap('#sheet button:has-text("复制全部内容")');
      const txt = await p.evaluate(() => navigator.clipboard.readText());
      const exported = JSON.parse(txt);
      ok(exported.hist && exported.hist['vid:yt:aaaaaaaaaaa:1'] === 2000000000000, '第 13 步：搬设备导出内容包含 app-hist');

      const { p: q, c: c2 } = await open({}, { 'app-hist': { 'vid:yt:aaaaaaaaaaa:1': 1500000000000, 'ep:ai-01-next-token': 3000000000000 } });
      await q.goto(BASE);
      await wait(q, k => JSON.parse(localStorage.getItem('app-watch') || '{}').items?.length === k, K);
      await openSet(q);
      await q.locator('#sheet button', { hasText: '搬到另一台设备' }).tap();
      await q.fill('#sheet #import', txt);
      await q.tap('#sheet button:has-text("合并进来")');
      const mergedH = await q.evaluate(() => JSON.parse(localStorage.getItem('app-hist') || '{}'));
      ok((await st(q)).items.length === K + 2 && mergedH['vid:yt:aaaaaaaaaaa:1'] === 2000000000000 && mergedH['ep:ai-01-next-token'] === 3000000000000, '第 13 步：搬设备合并 app-hist 每条取较新时间');
      await openSet(q);
      await q.locator('#sheet button', { hasText: '搬到另一台设备' }).tap();
      await q.fill('#sheet #import', JSON.stringify(oldW));
      await q.tap('#sheet button:has-text("合并进来")');
      ok((await st(q)).items.length === K + 2, '第 13 步：旧版无 app-hist 的备份照样能导入');
      ok(!p.errs.length && !q.errs.length, '旧数据与搬设备无报错 ' + p.errs + q.errs);
      await c.close(); await c2.close();
    }

    {
      // #add= + 320 宽不溢出 + 真横屏 844×390 + B10 改位置超总长/未知总长 + B11 离结尾 5 秒内从头放
      const { p, c } = await open({ viewport: { width: 320, height: 640 } });
      await p.goto(BASE + '#add=' + encodeURIComponent('https://youtu.be/aaaaaaaaaaa'));
      ok(await wait(p, () => JSON.parse(localStorage.getItem('app-watch') || '{}').items?.some(i => i.vid === 'aaaaaaaaaaa')), '#add= 链接照样能用');
      ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '320 宽不溢出（视频主题页）');
      await p.tap('#tab-p');
      await wait(p, () => document.querySelectorAll('#pg .tp').length === 1);
      await p.locator('#pg .tp').first().tap();
      await p.waitForSelector('#pg .nt1');
      ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '320 宽不溢出（播客主题页）');
      ok(!p.errs.length, '320 窄屏无报错 ' + p.errs);
      await c.close();

      // 真横屏 844×390 + B10 + B11
      const { p: lp, c: lc } = await open({ viewport: { width: 844, height: 390 } });
      await lp.goto(BASE);
      await wait(lp, () => document.querySelectorAll('#pg .tp').length === 2);
      await lp.evaluate(() => {
        const w = JSON.parse(localStorage.getItem('app-watch'));
        w.items[0].pos = 60; // 黑泽明 dur=504
        w.items.push({ site: 'vimeo', vid: '76979871', page: 1, title: '未知总长视频', by: '', dur: 0, pos: 60, done: 0, re: 0, added: 1, sum: '', topic: '', lang: '', sub: '', gain: '', ear: false, notes: [] });
        localStorage.setItem('app-watch', JSON.stringify(w));
      });
      await lp.reload();
      await wait(lp, () => document.querySelectorAll('#pg .tp').length === 3);
      await lp.locator('#pg .tp', { hasText: '审美' }).tap();
      await lp.tap('#mini .ct');
      await lp.waitForSelector('#full .stage iframe');
      // 真横屏自动铺满、不旋转
      await lp.waitForTimeout(180);
      const realLand = await lp.evaluate(() => {
        const el = document.querySelector('.frame'), r = el.getBoundingClientRect();
        return getComputedStyle(el).transform === 'none' && Math.abs(r.width - innerWidth) <= 2 && Math.abs(r.height - innerHeight) <= 2;
      });
      ok(realLand, '真横屏（844×390）铺满且不再旋转');
      await lp.tap('.unwide');

      // B10: 超过总长提示「比整条还长」不保存
      await lp.tap('#full [data-a=fix]');
      await lp.fill('#sheet #fx', '99:00');
      await lp.tap('#sheet button:has-text("记住")');
      await lp.waitForTimeout(150);
      ok(/比整条还长/.test(await lp.textContent('#toast')) && (await st(lp)).items[0].pos === 60, '返修 B10：改位置超过总长提示「比整条还长」不保存');
      // 设成 501（离 504 结尾 3 秒）再退回重开 -> 验证 B11 从头放
      await lp.fill('#sheet #fx', '8:21');
      await lp.tap('#sheet button:has-text("记住")');
      await lp.tap('#full .hd button:has-text("返回")');
      await lp.tap('#mini .ct');
      await lp.tap('.unwide');
      await lp.waitForSelector('#full .stage iframe');
      ok(!/[?&]t=/.test(await lp.getAttribute('#full .stage iframe', 'src')) && (await st(lp)).items[0].pos === 0, '返修 B11：哔哩哔哩离结尾 5 秒内再开从头放');
      await lp.tap('#full .hd button:has-text("返回")');
      await lp.tap('#bar [data-a=up]');

      // B10: 总长未知时照存
      await lp.locator('#pg .tp', { hasText: '自己加的' }).tap();
      await lp.tap('#mini .ct');
      await lp.tap('.unwide');
      await lp.waitForSelector('#full [data-a=fix]');
      await lp.tap('#full [data-a=fix]');
      await lp.fill('#sheet #fx', '99:00');
      await lp.tap('#sheet button:has-text("记住")');
      await lp.waitForTimeout(150);
      ok((await st(lp)).items.find(i => i.vid === '76979871').pos === 5940 && !lp.errs.length, '返修 B10：总长未知时改位置照存');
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
      }, null, 15000), 'SW 激活且已缓存播客音频到 app-audio');

      const swScope = await p.evaluate(async () => (await navigator.serviceWorker.getRegistration()).scope);
      const cacheNames = await p.evaluate(() => caches.keys());
      ok(swScope.endsWith('/app/') && cacheNames.every(n => n === 'app-shell' || n === 'app-audio'), `sw.js 只管 app/，缓存仅用 app-shell/app-audio（${cacheNames.join(',')}）`);

      await p.reload();
      ok(await wait(p, () => !!navigator.serviceWorker.controller && document.querySelectorAll('#pg .tp').length === 2), '第二次打开由 SW 接管');

      await c.setOffline(true);
      await p.reload();
      ok(await wait(p, () => document.querySelectorAll('#pg .tp').length === 2), '断网刷新能打开');

      // 断网开视频说明要联网
      await p.locator('#pg .tp', { hasText: '审美' }).tap();
      await tapNext(p);
      await p.waitForTimeout(200);
      ok(await p.evaluate(() => /联网/.test(document.querySelector('.stage')?.textContent || '') && document.querySelectorAll('.stage iframe').length === 0), '断网时视频点开说明要联网，不是一片黑');
      await p.tap('#full .hd button:has-text("返回")');

      // 断网听播客：已存第 1 集能播，未存第 3 集给提示
      await p.tap('#tab-p');
      await p.locator('#pg .tp', { hasText: 'AI 基础' }).tap();
      await tapNext(p);
      const playedOffline = await wait(p, () => document.getElementById('au').currentTime > 0.3);
      ok(playedOffline, '断网后已存过的播客能播');
      if (playedOffline) await p.tap('#play');
      await p.tap('#ear-back');

      await p.locator('#pg .ls .nt1', { hasText: '神经网络' }).first().locator('.in').tap();
      ok(await wait(p, () => /没存到本机|联网/.test(document.getElementById('toast').textContent)), '断网后没存过的播客给提示');

      // 恢复联网发新版 -> 下次打开即新版
      await c.setOffline(false);
      serverVer = 'v2';
      await p.goto(BASE);
      ok(await wait(p, () => document.documentElement.innerHTML.includes('VER:v2')), '发新版后有网时下一次打开就是新版');
      ok(!p.errs.length, '断网与更新无报错 ' + p.errs);
      await c.close();
    }

    /* ===== 块 5：真实 3.0 -> 4.0 升级（从 __dirname 往上找 材料/起点/podcast/app，找不到打印 FAIL 不跳过） ===== */
    {
      const V30_APP = findV30AppDir();
      if (!V30_APP) {
        ok(false, '从 3.0 升级：未找到 材料/起点/podcast/app（按要求打印 FAIL 不跳过）');
      } else {
        const norm = s => s.replace(/\r/g, '');
        const NEW_JS = Object.fromEntries(['shell-68.js', 'listen-68.js', 'watch-68.js', 'queue-68.js'].map(f => [f, norm(fs.readFileSync(path.join(__dirname, f), 'utf8'))]));
        const V30_JS = Object.fromEntries(['shell.js', 'listen.js', 'watch.js', 'queue.js'].map(f => [f, norm(fs.readFileSync(path.join(V30_APP, f), 'utf8'))]));

        let upMode = 'v3.0', killRe = null;
        const upSrv = http.createServer((q, r) => {
          const urlPath = decodeURIComponent(q.url.split('?')[0]);
          const qs = q.url.includes('?') ? q.url.slice(q.url.indexOf('?')) : '';
          if (killRe && killRe.test(urlPath)) return q.socket.destroy();
          const h = { 'cache-control': 'public, max-age=600' };

          if (upMode === 'v6.0-broken') {
            if (urlPath === '/podcast/app/queue-68.js' && qs === '?r=6.8') { r.writeHead(500); return r.end('broken'); }
            if (urlPath === '/podcast/app/' || urlPath === '/podcast/app/index.html') {
              r.writeHead(200, { ...h, 'content-type': 'text/html; charset=utf-8' });
              return r.end(htmlSrc.replaceAll('?r=6.8', '?r=6.8'));
            }
            if (urlPath === '/podcast/app/sw.js') {
              r.writeHead(200, { ...h, 'content-type': 'text/javascript; charset=utf-8' });
              return r.end(swSrc.replace("const VER = '6.8'", "const VER = '6.8'"));
            }
          }

          let f;
          if (upMode === 'v3.0' && urlPath.startsWith('/podcast/app/')) {
            const rel = urlPath.slice('/podcast/app/'.length) || 'index.html';
            f = path.join(V30_APP, rel);
          } else {
            f = path.join(ROOT, urlPath.replace(/^\/podcast/, ''));
            if (/app[\\/]picks2\.json$/.test(f)) f = path.join(__dirname, 'test-picks.json');
            if (/app[\\/](today|feed)\.json$/.test(f)) f += '.none';
            if (/episodes[\\/]shows\.json$/.test(f)) f = path.join(__dirname, 'test-shows.json');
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
          if (!/\/app\/(?:shell|listen|watch|queue)(?:-68)?\.js/.test(e.url)) return;
          const n = new URL(e.url).pathname.split('/').pop();
          pending.push(cdp.send('Debugger.getScriptSource', { scriptId: e.scriptId }).then(r => { ran[n] = norm(r.scriptSource); }).catch(() => {}));
        });
        p.on('framenavigated', fr => { if (fr === p.mainFrame()) { ran = {}; pending = []; } });
        const classify = async () => {
          await Promise.all(pending);
          const res = { v4: [], v30: [], other: [] };
          for (const [n, src] of Object.entries(ran)) {
            if (src === NEW_JS[n]) res.v4.push(n);
            else if (src === V30_JS[n]) res.v30.push(n);
            else res.other.push(n);
          }
          return res;
        };

        try {
          // 1. 起真 3.0，等 3.0 SW 接管
          await p.goto(UP_BASE);
          ok(await waitAsync(p, async () => {
            const reg = await navigator.serviceWorker.getRegistration();
            const keys = await (await caches.open('app-shell')).keys();
            return !!(reg && reg.active && keys.some(k => k.url.includes('shell.js?r=3.0')));
          }, null, 12000), '从 3.0 升级：真 3.0 启动并由 3.0 SW 缓存 3.0 文件');
          await p.reload();
          ok(await wait(p, () => !!navigator.serviceWorker.controller && !!document.getElementById('hd-info')), '从 3.0 升级：3.0 SW 接管 3.0 页面');

          // 在 3.0 里存好进度、笔记、移出过的、自己加的、答过的题、待答的题、旧键 app-curv/curp/skipv/skipp
          await p.evaluate(() => {
            const pos = JSON.parse(localStorage.getItem('app-pos') || '{}');
            pos['ai-01-next-token'] = { t: 290, d: 543.59, done: false, hit: [0, 1], got: { 0: true }, pick: { 0: 1 }, n: 1, right: 1 };
            localStorage.setItem('app-pos', JSON.stringify(pos));
            const w = JSON.parse(localStorage.getItem('app-watch'));
            w.items = w.items.filter(x => x.vid !== 'BV1Db411T7Et'); // 移出运动镜头详解
            const kuro = w.items.find(x => x.vid === 'BV17W411H77B');
            kuro.pos = 123;
            kuro.notes.push({ t: 66, text: '3.0留下的笔记', ask: false, at: 100 });
            w.items.push({ site: 'yt', vid: 'zzzzzzzzzzz', page: 1, title: '3.0自己加的', by: '测试', dur: 300, pos: 45, done: 0, re: 0, added: 1, sum: '', topic: '', lang: '中文', sub: '', gain: '', ear: false, notes: [] });
            localStorage.setItem('app-watch', JSON.stringify(w));
            localStorage.setItem('app-tab', JSON.stringify('v'));
            localStorage.setItem('app-curv', JSON.stringify('vid:bili:BV17W411H77B:17'));
            localStorage.setItem('app-curp', JSON.stringify('ep:ai-01-next-token'));
            localStorage.setItem('app-skipv', JSON.stringify(['vid:1']));
            localStorage.setItem('app-skipp', JSON.stringify(['ep:2']));
          });

          const checkUserData = () => p.evaluate(() => {
            const pos = JSON.parse(localStorage.getItem('app-pos') || '{}');
            const w = JSON.parse(localStorage.getItem('app-watch') || '{}');
            const kuro = (w.items || []).find(x => x.vid === 'BV17W411H77B');
            const custom = (w.items || []).find(x => x.vid === 'zzzzzzzzzzz');
            const removedGone = !(w.items || []).some(x => x.vid === 'BV1Db411T7Et');
            return {
              podPos: pos['ai-01-next-token']?.t === 290,
              quizAnswered: pos['ai-01-next-token']?.got?.[0] === true,
              quizDue: Array.isArray(pos['ai-01-next-token']?.hit) && pos['ai-01-next-token'].hit.includes(1) && !(1 in (pos['ai-01-next-token'].got || {})),
              vidPos: kuro?.pos === 123,
              vidNote: kuro?.notes?.some(n => n.text === '3.0留下的笔记'),
              customOk: custom?.title === '3.0自己加的' && custom?.pos === 45,
              removedGone,
              oldKeysKept: localStorage.getItem('app-curv') !== null && localStorage.getItem('app-curp') !== null && localStorage.getItem('app-skipv') !== null && localStorage.getItem('app-skipp') !== null,
              onHome: !document.getElementById('home')?.hidden && document.querySelectorAll('#pg .tp').length === 3
            };
          });

          // 2. 换成 4.0，第 1 次刷新
          p.errs.length = 0;
          upMode = 'v4.0';
          await p.reload({ timeout: 15000 });
          ok(await wait(p, () => document.querySelectorAll('#pg .tp').length === 3 && !!document.querySelector('#mini .ct'), null, 12000), '从 3.0 升级（第 1 次刷新）：先显示 4.0 首页（3 个主题 + 接着看卡）');
          const c1 = await classify(), d1 = await checkUserData();
          ok(c1.v4.length === 4 && c1.v30.length === 0 && !p.errs.length, `从 3.0 升级（第 1 次刷新）：4 个 JS 全是 4.0、0 混用、0 报错 ${p.errs}`);
          ok(Object.values(d1).every(Boolean), '从 3.0 升级（第 1 次刷新）：进度/笔记/移出/自加/答过/待答/旧键全部无损 ' + JSON.stringify(d1));

          // 检查升级补进来的历史排在有时间的后面且写「更早」
          await p.locator('#pg .tp', { hasText: 'AI 前沿' }).tap();
          await tapNext(p); // 刚在 4.0 打开一条有时间戳的
          await p.waitForSelector('#full .stage iframe');
          await p.tap('#full .hd button:has-text("返回")');
          await p.tap('#bar [data-a=up]');
          await openHist(p);
          const upHistOk = await p.evaluate(() => {
            const rows = [...document.querySelectorAll('#sheet .nt1')];
            return rows.length >= 3 && /今天/.test(rows[0].textContent) && /更早/.test(rows[1].textContent) && /黑泽明|3\.0自己加的/.test(rows[1].textContent);
          });
          ok(upHistOk, '第 8 & 14 步：3.0 升级补进来的历史项写「更早」，排在有时间的后面');
          await p.tap('#veil', { position: { x: 10, y: 10 } });

          // 等 4.0 SW 激活并删掉旧 3.0 缓存
          ok(await waitAsync(p, async () => {
            const urls = (await (await caches.open('app-shell')).keys()).map(k => k.url);
            return ['shell-68.js', 'listen-68.js', 'watch-68.js', 'queue-68.js'].every(f => urls.some(u => u.endsWith(`${f}?r=6.8`))) &&
              !urls.some(u => u.includes('?r=3.0'));
          }, null, 12000), '从 3.0 升级：4.0 全套存好后，旧 3.0 JS 已从 app-shell 清掉');

          // 3. 第 2 次在线刷新
          await p.reload();
          ok(await wait(p, () => document.querySelectorAll('#pg .tp').length === 3), '从 3.0 升级（第 2 次刷新）：正常打开首页');
          const c2 = await classify(), d2 = await checkUserData();
          ok(c2.v4.length === 4 && c2.v30.length === 0 && !p.errs.length && Object.values(d2).every(Boolean), '从 3.0 升级（第 2 次刷新）：4 个 JS 全 4.0、数据无损、0 报错 ' + p.errs);

          // 4. 断网刷新
          await c.setOffline(true);
          await p.reload();
          ok(await wait(p, () => document.querySelectorAll('#pg .tp').length === 3), '从 3.0 升级（断网刷新）：正常打开首页');
          const c3 = await classify(), d3 = await checkUserData();
          ok(c3.v4.length === 4 && c3.v30.length === 0 && !p.errs.length && Object.values(d3).every(Boolean), '从 3.0 升级（断网刷新）：4 个 JS 全 4.0、数据无损、0 报错 ' + p.errs);

          // 5. 模拟发 5.9 存到一半失败 -> 断网仍完整保留 4.0
          await c.setOffline(false);
          upMode = 'v6.0-broken';
          await p.evaluate(async () => { const reg = await navigator.serviceWorker.getRegistration(); if (reg) await reg.update().catch(() => {}); });
          await p.waitForTimeout(500);
          await c.setOffline(true);
          await p.reload();
          const ok4 = await wait(p, () => document.querySelectorAll('#pg .tp').length === 3 && typeof App === 'object' && App.ready4);
          await p.waitForTimeout(100);
          const c4 = await classify();
          ok(ok4 && c4.v4.length === 4 && !p.errs.length, `从 3.0 升级：新版存到一半失败后断网仍完整保留 4.0、0 报错（ok4=${ok4} v4=${c4.v4.join(',')} other=${c4.other.join(',')} errs=${p.errs}）`);
        } finally {
          await c.close();
        }

        // 6. 单独测「3.0 -> 4.0 中途 watch/queue 断网，恢复脚本显示更新提示并在恢复网络后自动补齐」
        const { p: p2, c: c2 } = await open();
        p2.setDefaultTimeout(15000);
        try {
          upMode = 'v3.0'; killRe = null;
          await p2.goto(UP_BASE);
          await waitAsync(p2, async () => { const reg = await navigator.serviceWorker.getRegistration(); return !!(reg && reg.active); }, null, 10000);
          await p2.reload();
          await wait(p2, () => !!navigator.serviceWorker.controller);

          p2.errs.length = 0;
          upMode = 'v4.0';
          killRe = /\/app\/(?:watch|queue)-68\.js$/;
          await p2.reload({ timeout: 15000 });
          ok(await wait(p2, () => !document.getElementById('boot')?.hidden && /正在更新/.test(document.getElementById('boot')?.textContent || '')), '从 3.0 升级（中途断网）：恢复脚本提示「正在更新，请稍等」不白屏');
          killRe = null;
          ok(await wait(p2, () => document.getElementById('boot')?.hidden && document.querySelectorAll('#pg .tp').length >= 2, null, 12000) && !p2.errs.length, '从 3.0 升级（断网恢复）：自动补齐 4.0 JS 并打开，0 报错 ' + p2.errs);
        } finally {
          await c2.close();
          upSrv.close();
        }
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
