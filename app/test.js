// 用法：node app/test.js   （如需指定模块路径：NODE_PATH=$(npm root -g) node app/test.js；URL=线上地址 可测线上；截图放 SHOTS）
'use strict';
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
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

// 假的 YouTube 播放器：只记下被要求做什么，真的在本机测试里不依赖外网
const YT = `window.YT={Player:class{constructor(el,o){this.o=o;this.t=o.playerVars.start||0;this.s=1;this.sets=[];window.P=this;const f=document.createElement('iframe');el.replaceWith(f);this.f=f;
 this.iv=setInterval(()=>{if(this.s===1)this.t+=.1},100);setTimeout(()=>{o.events.onReady({target:this});o.events.onStateChange({data:1,target:this});o.events.onApiChange({target:this})},50)}
 getPlayerState(){return this.s}getCurrentTime(){return this.t}getDuration(){return 300}getVideoData(){return{title:'假标题'}}seekTo(t){this.t=t}playVideo(){this.s=1}pauseVideo(){this.s=2}destroy(){clearInterval(this.iv);this.f.remove()}
 getOption(m,k){return window.TRACKS||[{languageCode:'en'}]}setOption(m,k,v){this.sets.push(v)}}};onYouTubeIframeAPIReady();`;

const BILI_HTML = `<body style="margin:0;background:#157;color:#fff;font:28px sans-serif">播放器画面<button style="position:absolute;bottom:0;right:0;font-size:28px" onclick="document.title='clicked';this.textContent='点到了'">全屏</button></body>`;

const contrastOf = (p, fgSel, bgSel) => p.evaluate(([fg, bg]) => {
  const parse = s => (s.match(/\d+/g) || [0, 0, 0]).slice(0, 3).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const l1 = lum(parse(getComputedStyle(document.querySelector(fg)).color));
  const l2 = lum(parse(getComputedStyle(document.querySelector(bg)).backgroundColor));
  return +((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2);
}, [fgSel, bgSel]);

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
  const openBox = async (p, id) => {
    const isOpen = await p.evaluate(i => document.getElementById(i).open, id);
    if (!isOpen) await p.locator(`#${id} > summary`).tap();
  };
  const closeBox = async (p, id) => {
    const isOpen = await p.evaluate(i => document.getElementById(i).open, id);
    if (isOpen) await p.locator(`#${id} > summary`).tap();
  };
  const pickFromList = async (p, text) => {
    await openBox(p, 'all');
    await p.locator('#list .item button[data-a=go]', { hasText: text }).first().tap();
    await p.waitForTimeout(200);
    await closeBox(p, 'all');
    await p.waitForTimeout(150);
  };

  const epsData = JSON.parse(fs.readFileSync(path.join(ROOT, 'episodes', 'index.json'), 'utf8')).episodes;
  const N = epsData.length;
  const K = JSON.parse(fs.readFileSync(path.join(__dirname, 'picks.json'), 'utf8')).items.length;

  // 返修 1：校验 index.html 4 个脚本版本号与 sw.js 的 VER 完全一致
  const htmlSrc = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const swSrc = fs.readFileSync(path.join(__dirname, 'sw.js'), 'utf8');
  const swVer = (swSrc.match(/const\s+VER\s*=\s*'([^']+)'/) || [])[1] || '';
  const scriptVers = ['shell.js', 'listen.js', 'watch.js', 'queue.js'].map(f => (htmlSrc.match(new RegExp(`src="${f}\\?r=([^"]+)"`)) || [])[1] || '');
  ok(!!swVer && scriptVers.every(v => v === swVer), `返修 1：index.html 4 个脚本版本号（${scriptVers.join(',')}）与 sw.js VER（${swVer}）一致`);

  try {
    /* ===== 块 1：第 1 步（新手机打开顺序、目录失败、等待时用户自选） ===== */
    {
      // 1a: 故意延迟 episodes/index.json 500ms，验证不会停错到「审美」
      const { p, c } = await open({}, null, async ctx => {
        await ctx.route(/episodes\/index\.json/, async r => {
          await new Promise(z => setTimeout(z, 500));
          await r.continue();
        });
      });
      await p.goto(BASE);
      ok(await wait(p, () => /AI 基础/.test(document.getElementById('where').textContent) && /第 1 条/.test(document.getElementById('where').textContent)), '第 1 步：播客目录晚到时仍停在「AI 基础」第 1 条');
      ok(!p.errs.length, '第 1 步（晚到）无页面报错 ' + p.errs);
      await c.close();
    }
    {
      // 1b: 播客目录取不到时停在第一条视频，不空白
      const { p, c } = await open({}, null, async ctx => {
        await ctx.route(/episodes\/index\.json/, r => r.fulfill({ status: 500, body: 'err' }));
      });
      await p.goto(BASE);
      ok(await wait(p, () => /审美/.test(document.getElementById('where').textContent) && !document.getElementById('watch').hidden), '第 1 步：播客目录取不到时停在第一条视频，不空白');
      ok(!p.errs.length, '第 1 步（失败）无页面报错 ' + p.errs);
      await c.close();
    }
    {
      // 1c: 等待播客目录时用户自己选了一条视频，播客目录到达后不许被改掉
      let releaseFeed;
      const feedGate = new Promise(r => { releaseFeed = r; });
      const { p, c } = await open({}, null, async ctx => {
        await ctx.route(/episodes\/index\.json/, async r => { await feedGate; await r.continue(); });
      });
      await p.goto(BASE);
      ok(await wait(p, k => document.querySelectorAll('#list .item[data-k^="vid:"]').length === k, K), '第 1 步：等待播客时视频已出现在全部清单');
      await pickFromList(p, '运动镜头详解');
      releaseFeed();
      ok(await wait(p, n => document.querySelectorAll('#list .item[data-k^="ep:"]').length === n, N), '第 1 步：播客目录随后到达');
      await p.waitForTimeout(300);
      ok(/运动镜头详解/.test(await p.textContent('#watch h1')), '第 1 步：等待时用户自选的条目不被改掉');
      ok(!p.errs.length, '第 1 步（自选）无页面报错 ' + p.errs);
      await c.close();
    }

    /* ===== 块 2：主流程（覆盖旧 test.js 主块 + 点一遍.js + 第 2/3/4/5/6/7 步 + 补充 1/2） ===== */
    {
      const { p, c } = await open();
      await p.goto(BASE);
      ok(await wait(p, n => document.querySelectorAll('#list .item[data-k^="ep:"]').length === n, N), `听：列出 ${N} 集`);
      ok(await wait(p, k => JSON.parse(localStorage.getItem('app-watch') || '{}').items?.length === k, K), `看：挑好的 ${K} 条自动出现`);
      ok(/第 1 集/.test(await p.textContent('#what')) && /AI 基础/.test(await p.textContent('#where')), '第一次打开停在「AI 基础」第 1 集');
      ok((await aud(p)).p && await p.locator('#mini').isHidden(), '没点之前不出声、没有小条');

      // 第 7 步：首屏结构（两个收起的条均默认关闭）
      ok(await p.evaluate(() => !document.getElementById('all').open && !document.getElementById('tools').open && document.getElementById('done').hidden), '首屏：两个条默认收起，无多余块');
      // 第 3 步：浅色模式「换主题」对比度 >= 4.5
      const crLight = await contrastOf(p, '#turn', '#strip');
      ok(crLight >= 4.5, `第 3 步：浅色模式「换主题」对比度 ${crLight}:1 >= 4.5:1`);
      await p.waitForTimeout(200);
      await p.screenshot({ path: path.join(out, '首屏听.png') });

      // 截图：首屏看（干净的首屏视频卡，无底部小条、两栏收起）
      await p.tap('#turn');
      await p.waitForTimeout(250);
      ok(await p.locator('#watch').isVisible() && /审美/.test(await p.textContent('#where')), '换主题切到「审美」视频卡片');
      await p.screenshot({ path: path.join(out, '首屏看.png') });
      await pickFromList(p, '你按下回车之后');

      // 截图：清单展开
      await openBox(p, 'all');
      await p.waitForTimeout(200);
      await p.screenshot({ path: path.join(out, '清单展开.png') });
      await closeBox(p, 'all');

      // 点清单任何一条停在那条，不自动出声
      await pickFromList(p, '一张地图');
      ok(/一张地图/.test(await p.textContent('#name')) && (await aud(p)).p, '第 5 步：点清单里任何一条停在那条，不自动出声');
      await pickFromList(p, '你按下回车之后');

      // 播放 + 文稿 + 题目待答 + 重开接续（保留全部旧断言）
      await p.tap('#play');
      ok(await wait(p, () => document.getElementById('au').currentTime > 0.4), '点一下就播');
      await p.tap('.chip[data-go=text]');
      ok(await wait(p, () => document.querySelectorAll('.line').length > 20), '文稿打开');
      await p.goBack().catch(() => {});
      await p.waitForTimeout(300);
      ok(await p.locator('#page').isHidden() && await p.locator('#play').isVisible(), '返回关掉文稿');

      await p.evaluate(() => { document.getElementById('au').currentTime = 181; });
      ok(await wait(p, () => document.getElementById('ask').textContent === '待答 1 题'), '播到题目静默记进待答');
      await p.tap('#ask');
      await p.waitForSelector('.q .o');
      const a0 = await aud(p);
      await p.tap('.q .o');
      await p.waitForTimeout(300);
      const a1 = await aud(p);
      ok(!a1.p && a1.t - a0.t < 4, '答题不动播放');
      ok(await p.locator('#mini').isVisible(), '题目页底部能暂停');
      await p.tap('#mplay');
      ok((await aud(p)).p, '小条能暂停');
      await p.tap('#close');
      await p.waitForTimeout(300);

      await p.reload();
      ok(await wait(p, () => document.getElementById('au').currentTime > 170), '重开从上次的地方接着');

      // 第 6 步 + 点一遍.js：听完第 1 集自动播第 2 集
      await p.tap('#play');
      ok(await wait(p, () => { const a = document.getElementById('au'); return !a.paused && isFinite(a.duration) && a.duration > 10; }), '第 1 集开播就绪');
      await p.evaluate(() => { const a = document.getElementById('au'); a.currentTime = a.duration - 0.6; });
      ok(await wait(p, () => /第 2 集/.test(document.getElementById('what').textContent) && !document.getElementById('au').paused), '第 6 步：听完第 1 集自动接播第 2 集');

      // 先跳过
      await p.tap('[data-skip]');
      ok(await wait(p, () => /第 3 集/.test(document.getElementById('what').textContent)), '先跳过：跳到第 3 集');

      // 回到第 2 集继续播，再换主题到看：播客接着响，底部有小条
      await pickFromList(p, '一张地图');
      await p.tap('#play');
      ok(await wait(p, () => !document.getElementById('au').paused), '第 2 集继续播');
      await p.tap('#turn');
      await p.waitForTimeout(300);
      ok(await p.locator('#watch').isVisible() && await p.locator('#mini').isVisible() && !(await aud(p)).p, '换主题到看，播客接着响，底部有小条');
      ok(await p.evaluate(() => [...document.querySelectorAll('button')].filter(el => el.offsetParent && el.offsetHeight < 44).map(el => el.textContent).join()) === '', '看：所有可见按钮高不小于 44 像素');

      // 开始看哔哩哔哩第 17 P：播客暂停，没有别的东西
      await p.tap('#watch .hall .go');
      await p.waitForTimeout(300);
      ok((await aud(p)).p, '开始看视频，播客自动暂停');
      ok(/bvid=BV17W411H77B&p=17/.test(await p.getAttribute('.stage iframe', 'src')), '哔哩哔哩第 17 P 对');
      ok(await p.locator('#foot').isHidden() && await p.locator('#strip').isHidden(), '看的时候没有别的东西');
      ok(await p.evaluate(() => document.querySelector('a.out').getBoundingClientRect().height >= 44), '返修 7：哔哩哔哩看视频页底部「在哔哩哔哩打开」点按区高不小于 44 像素');

      // 第 2/4 步 + 补充 1/2：横屏不重建 iframe、退出按钮 4 字清楚分开、>=44px、不压画面、转过来后按钮点得到、返回键两层
      await p.evaluate(() => { window._ifr = document.querySelector('.stage iframe'); });
      const biliFrame = p.frames().find(f => /bilibili/.test(f.url()));
      await biliFrame.evaluate(() => { window._alive = 99; });
      await p.tap('button:has-text("横屏")');
      await p.waitForTimeout(300);
      await p.screenshot({ path: path.join(out, '横屏.png') });

      const wideCheck = await p.evaluate(() => {
        const stRect = document.querySelector('.stage').getBoundingClientRect();
        const uw = document.querySelector('.unwide');
        const uwRect = uw.getBoundingClientRect();
        const spans = [...uw.querySelectorAll('span')].map(s => { const r = s.getBoundingClientRect(); return { t: s.textContent, l: r.left, r: r.right, top: r.top, b: r.bottom, w: r.width, h: r.height }; });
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
      ok(wideCheck.sameIframe && (await biliFrame.evaluate(() => window._alive)) === 99, '第 4 步：横屏只转样式，不移动、不重建 iframe');
      ok(wideCheck.text === '退出横屏' && wideCheck.spanCount === 4 && !wideCheck.overlap && wideCheck.singleAxis, '第 2 步+补充 1：「退出横屏」四个字一列清楚分开、不重叠');
      ok(wideCheck.uwMin44 && !wideCheck.touchStage && wideCheck.inViewport, '第 2/4 步：退出按钮 >=44px、不压住视频画面、横屏不溢出');

      // 转过来后点播放器里按钮（点一遍.js）
      await p.touchscreen.tap(wideCheck.stRect[0] + 20, wideCheck.stRect[1] + wideCheck.stRect[3] - 20);
      await p.waitForTimeout(200);
      ok((await biliFrame.textContent('button')) === '点到了', '横屏转过来后播放器里的按钮仍点得到');

      // 返回键第一下退出横屏，第二下离开视频
      await p.goBack().catch(() => {});
      await p.waitForTimeout(300);
      ok(await p.evaluate(() => !document.documentElement.classList.contains('wide') && document.querySelector('.stage iframe') === window._ifr), '第 4 步：返回键第一下退出横屏，仍在视频页');
      await p.goBack().catch(() => {});
      await p.waitForTimeout(300);
      ok(await p.locator('#strip').isVisible() && p.url().startsWith(BASE), '第 4 步：返回键第二下回到队列，不离开网页');

      // 补充 2：开视频、横屏、点「退出横屏」，再按一次返回就回到队列
      await p.tap('#watch .hall .go');
      await p.waitForTimeout(250);
      await p.tap('button:has-text("横屏")');
      await p.waitForTimeout(200);
      await p.tap('.unwide');
      await p.waitForTimeout(200);
      await p.goBack().catch(() => {});
      await p.waitForTimeout(300);
      ok(await p.locator('#strip').isVisible() && await p.locator('.stage').count() === 0, '补充 2：开视频→横屏→退出横屏→按一次返回即回到队列');

      // 加链接：YouTube、TED、Vimeo、其他网站都能加 + 返修 4：浅色下设置里「今天看了…」对比度 >= 4.5
      await openBox(p, 'tools');
      await p.locator('#toolbox summary', { hasText: '今天看了多少' }).tap();
      const crDayLight = await contrastOf(p, '#day', 'body');
      ok(crDayLight >= 4.5, `返修 4：浅色模式设置「今天看了…」对比度 ${crDayLight}:1 >= 4.5:1`);
      await p.locator('#toolbox summary', { hasText: '今天看了多少' }).tap();
      await p.fill('#paste', 'https://youtu.be/mQZB0l-rhxE\nhttps://www.ted.com/talks/julian_treasure_how_to_speak\nhttps://vimeo.com/76979871\n看看这个 https://example.com/v/1');
      await p.tap('.add .solid');
      ok(/加了 4 条/.test(await p.textContent('.say')), 'YouTube、TED、Vimeo、其他网站都能加');
      await p.waitForTimeout(300);

      // YouTube 字幕 + 自己字幕（含横屏下显示）+ 记笔记 + 看完自动退横屏并换下一条且能撤销
      await pickFromList(p, '网上取到的片名');
      await p.tap('#watch .hall .go');
      ok(await wait(p, () => window.P && P.sets.length), 'YouTube 开播');
      ok(await p.evaluate(() => document.querySelector('a.out').getBoundingClientRect().height >= 44), '返修 7：YouTube 看视频页底部「在 YouTube 打开」点按区高不小于 44 像素');
      ok(await p.evaluate(() => P.o.playerVars.cc_load_policy === 1 && P.sets.at(-1).translationLanguage?.languageCode === 'zh-Hans'), '只有英文字幕时，请播放器翻成中文');
      ok(/机器翻译/.test(await p.textContent('.caps')) && /齿轮/.test(await p.textContent('.caps')), '说明是机器翻译，并保留点齿轮手动办法');
      await p.evaluate(() => { window.TRACKS = [{ languageCode: 'en' }, { languageCode: 'zh-CN' }]; });
      await p.tap('.caps .chip:has-text("中文")');
      ok(await p.evaluate(() => P.sets.at(-1).languageCode === 'zh-CN'), '有中文字幕就用作者配的');
      await p.tap('.caps .chip:has-text("关")');
      ok(await p.evaluate(() => !P.sets.at(-1).languageCode), '字幕能关');
      await p.tap('.caps .chip:has-text("中文")');
      await p.setInputFiles('input[type=file]', { name: 'a.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:04:59,000\n自己的中文字幕\n') });
      ok(await wait(p, () => document.querySelector('.cue').textContent === '自己的中文字幕'), '自己的字幕文件跟着放');

      // 横屏里自己的字幕也显示且压在画面底部
      await p.tap('button:has-text("横屏")');
      await p.waitForTimeout(200);
      const cueWideOk = await p.evaluate(() => {
        const c = document.querySelector('.cue'), s = document.querySelector('.stage');
        const cr = c.getBoundingClientRect(), sr = s.getBoundingClientRect();
        return !c.hidden && c.textContent === '自己的中文字幕' && cr.width > 0 && cr.height > 0 && cr.left >= sr.left - 2 && cr.right <= sr.right + 2 && cr.top >= sr.top - 2 && cr.bottom <= sr.bottom + 2;
      });
      ok(cueWideOk, '第 4 步：自己加的字幕在横屏里也显示，压在画面内');
      await p.tap('.unwide');
      await p.waitForTimeout(200);

      // 记笔记自动暂停
      await p.tap('#note');
      await p.waitForTimeout(100);
      ok(await p.evaluate(() => P.s === 2), '记笔记自动暂停');
      await p.fill('#note', '一条笔记');
      await p.tap('button:has-text("记下")');
      ok(await p.locator('.note').count() === 1, '笔记记下');

      // 出错时自动退出横屏
      await p.tap('button:has-text("横屏")');
      await p.waitForTimeout(150);
      await p.evaluate(() => P.o.events.onError({ data: 100 }));
      await p.waitForTimeout(200);
      ok(await p.evaluate(() => !document.documentElement.classList.contains('wide') && /私享|删除/.test(document.querySelector('.stage').textContent)), '第 4 步：视频出错时自动退出横屏并提示');
      await p.tap('button:has-text("‹ 返回")');
      await p.waitForTimeout(250);

      // 重开刚才那条，横屏下自然播完：自动退出横屏、换下一条、不自动开播、并能撤销
      await p.tap('#watch .hall .go');
      ok(await wait(p, () => window.P && P.sets.length), 'YouTube 重开');
      await p.tap('button:has-text("横屏")');
      await p.waitForTimeout(150);
      await p.evaluate(() => P.o.events.onStateChange({ data: 0 }));
      await p.waitForTimeout(300);
      ok(await p.evaluate(() => !document.documentElement.classList.contains('wide') && !document.getElementById('strip').hidden && document.querySelectorAll('.stage').length === 0), '第 4/6 步：视频播完自动退横屏、换下一条且不自动开播');
      ok(/看完了/.test(await p.textContent('#toast')), '视频看完出现可撤销提示');
      await p.locator('#toast button', { hasText: '撤销' }).tap();
      await p.waitForTimeout(200);
      ok(/网上取到的片名/.test(await p.textContent('#watch h1')), '视频「看完了」能撤销');

      // 返修 3：真的点「看完了」按钮，验证换下一条且可撤销
      await p.tap('#watch .hall .go');
      ok(await wait(p, () => window.P && P.sets.length), 'YouTube 再次打开以真点「看完了」');
      await p.tap('button:has-text("看完了")');
      await p.waitForTimeout(300);
      ok(await p.evaluate(() => !document.getElementById('strip').hidden && document.querySelectorAll('.stage').length === 0) && !/网上取到的片名/.test(await p.textContent('#watch h1')), '返修 3：真的点「看完了」按钮后换下一条且不自动开播');
      await p.locator('#toast button', { hasText: '撤销' }).tap();
      await p.waitForTimeout(200);
      ok(/网上取到的片名/.test(await p.textContent('#watch h1')), '返修 3：真点「看完了」后可撤销回到原视频');

      // 放不了的网站给「去看」；TED 带中文字幕地址
      await pickFromList(p, '看看这个');
      await p.tap('#watch .hall .go');
      ok(await p.getAttribute('.stage a', 'href') === 'https://example.com/v/1', '放不了的网站给「去看」');
      await p.tap('button:has-text("‹ 返回")');
      await p.waitForTimeout(250);

      await pickFromList(p, 'julian');
      await p.tap('#watch .hall .go');
      ok(/embed\.ted\.com\/talks\/lang\/zh-cn\/julian/.test(await p.getAttribute('.stage iframe', 'src')), 'TED 带中文字幕地址');
      await p.goBack().catch(() => {});
      await p.waitForTimeout(250);

      // 移出当前正在看的那条 -> 换下一条；点「撤销」回到那一条；再移出后重开不会自己回来；重开还在上次那条
      await pickFromList(p, '运动镜头详解');
      await openBox(p, 'all');
      await p.locator('#list .item', { hasText: '运动镜头详解' }).locator('button[data-a=out]').tap();
      await p.waitForTimeout(250);
      ok(!/运动镜头详解/.test(await p.textContent('#watch h1')) && await p.locator('#strip').isVisible(), '第 5 步：移出正在看的那条立即换下一条');
      await p.locator('#toast button', { hasText: '撤销' }).tap();
      await p.waitForTimeout(250);
      ok(/运动镜头详解/.test(await p.textContent('#watch h1')), '返修 5：移出眼前这条后点「撤销」回到那一条');
      await openBox(p, 'all');
      await p.locator('#list .item', { hasText: '运动镜头详解' }).locator('button[data-a=out]').tap();
      await p.waitForTimeout(250);
      const curBeforeReload = await p.evaluate(() => JSON.parse(localStorage.getItem('app-cur')));
      await p.reload();
      await p.waitForTimeout(600);
      ok(!(await st(p)).items.some(i => i.vid === 'BV1Db411T7Et'), '移出的不会自己回来');
      ok((await p.evaluate(() => JSON.parse(localStorage.getItem('app-cur')))) === curBeforeReload, '重开仍停在上次那条');

      // 播客最后一集播完 -> 下一条是视频时停下，只显示卡片不自动开播
      await p.evaluate(ids => {
        const pos = JSON.parse(localStorage.getItem('app-pos') || '{}');
        for (const id of ids) pos[id] = { ...(pos[id] || {}), done: true, t: 0 };
        pos['ai-02-ai-map'] = { t: 0, d: 655.06, done: false, hit: [] };
        localStorage.setItem('app-pos', JSON.stringify(pos));
        localStorage.setItem('app-cur', JSON.stringify('ep:ai-02-ai-map'));
      }, epsData.map(e => e.id));
      await p.reload();
      ok(await wait(p, () => /第 2 集/.test(document.getElementById('what').textContent)), '准备播客最后未听集');
      await p.tap('#play');
      ok(await wait(p, () => { const a = document.getElementById('au'); return !a.paused && isFinite(a.duration) && a.duration > 10; }), '第 2 集开播');
      await p.evaluate(() => { const a = document.getElementById('au'); a.currentTime = a.duration - 0.5; });
      ok(await wait(p, () => !document.getElementById('watch').hidden && document.getElementById('listen').hidden && document.querySelectorAll('.stage').length === 0), '第 6 步：播客下一条是视频时停下，只显示卡片等人点开始看');

      // 返修 6：只剩一条没做时，不显示「先跳过」（听和看都是）
      await p.evaluate(() => {
        const pos = JSON.parse(localStorage.getItem('app-pos') || '{}');
        const eps = JSON.parse(localStorage.getItem('app-eps') || '[]');
        for (const e of eps) pos[e.id] = { ...(pos[e.id] || {}), done: true, t: 0 };
        localStorage.setItem('app-pos', JSON.stringify(pos));
        const w = JSON.parse(localStorage.getItem('app-watch'));
        w.items.forEach((it, idx) => { it.done = idx === 0 ? 0 : Date.now(); });
        localStorage.setItem('app-watch', JSON.stringify(w));
        localStorage.setItem('app-cur', JSON.stringify(''));
      });
      await p.reload();
      ok(await wait(p, () => !document.getElementById('watch').hidden && document.querySelector('#watch [data-skip]').hidden), '返修 6：只剩一条视频没做时，不显示「先跳过」');

      await p.evaluate(() => {
        const pos = JSON.parse(localStorage.getItem('app-pos') || '{}');
        const eps = JSON.parse(localStorage.getItem('app-eps') || '[]');
        for (const e of eps) pos[e.id] = { ...(pos[e.id] || {}), done: e.id !== 'ai-01-next-token', t: 0 };
        localStorage.setItem('app-pos', JSON.stringify(pos));
        const w = JSON.parse(localStorage.getItem('app-watch'));
        for (const it of w.items) it.done = Date.now();
        localStorage.setItem('app-watch', JSON.stringify(w));
        localStorage.setItem('app-cur', JSON.stringify(''));
      });
      await p.reload();
      ok(await wait(p, () => !document.getElementById('listen').hidden && document.querySelector('#listen [data-skip]').hidden), '返修 6：只剩一条播客没做时，不显示「先跳过」');

      // 第 5 步：全部过完有一句话说明，不空白 + 截图「全部过完.png」
      await p.evaluate(() => {
        const pos = JSON.parse(localStorage.getItem('app-pos') || '{}');
        const eps = JSON.parse(localStorage.getItem('app-eps') || '[]');
        for (const e of eps) pos[e.id] = { ...(pos[e.id] || {}), done: true, t: 0 };
        localStorage.setItem('app-pos', JSON.stringify(pos));
        const w = JSON.parse(localStorage.getItem('app-watch'));
        for (const it of w.items) it.done = Date.now();
        localStorage.setItem('app-watch', JSON.stringify(w));
        localStorage.setItem('app-cur', JSON.stringify(''));
      });
      await p.reload();
      ok(await wait(p, () => !document.getElementById('done').hidden && /全部过完了/.test(document.getElementById('done').textContent)), '第 5 步：全部过完显示一句说明，不空白');
      await p.waitForTimeout(200);
      await p.screenshot({ path: path.join(out, '全部过完.png') });

      ok(await p.evaluate(() => ['eps', 'pos', 'rate', 'last', 'back', 'hk-watch-v1'].every(k => !localStorage.getItem(k))), '没有往旧页面的任何存储键里写');
      ok(!p.errs.length, '主流程没有报错 ' + p.errs);
      await c.close();
    }

    /* ===== 块 3：旧数据迁移、深色模式对比度、位置换算、搬到另一台设备 ===== */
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
      ok(await wait(p, n => document.querySelectorAll('#list .item[data-k^="ep:"]').length === n, N), '旧数据迁移：播客加载完');
      ok(await wait(p, k => JSON.parse(localStorage.getItem('app-watch') || '{}').items?.length === k, K + 2), '旧片单 3 条都在，同一条不重复');
      const s = await st(p);
      ok(s.items.find(i => i.vid === 'aaaaaaaaaaa').notes.length === 1 && s.items.find(i => i.vid === 'bbbbbbbbbbb').done === 5 && s.budget === 45, '笔记、看完标记、上限都带过来');
      ok(/第 2 集/.test(await p.textContent('#what')) && await p.textContent('#rate') === '1.25×', '播客停在上次那集，语速一样');
      const d2 = epsData.find(e => e.n === 2).duration;
      ok(await wait(p, x => Math.abs(document.getElementById('au').currentTime - x) < 2, d2 / 2), '换过长度的录音，位置按比例接上');

      // 第 3 步：深色模式「换主题」对比度 >= 4.5 + 截图「深色.png」
      const crDark = await contrastOf(p, '#turn', '#strip');
      ok(crDark >= 4.5, `第 3 步：深色模式「换主题」对比度 ${crDark}:1 >= 4.5:1`);
      await p.waitForTimeout(200);
      await p.screenshot({ path: path.join(out, '深色.png') });

      // 旧片一（无主题）排在「自己加的」且进度保留
      ok(await p.evaluate(() => {
        const grps = [...document.querySelectorAll('#list .grp')].map(g => g.firstChild.textContent);
        return grps.at(-1) === '自己加的';
      }) && s.items.find(i => i.vid === 'aaaaaaaaaaa').pos === 120, '旧片一进度保留且「自己加的」排最后');
      ok(await p.evaluate(x => localStorage.getItem('hk-watch-v1') === x, JSON.stringify(oldW)), '旧片单原样没动');

      // 搬到另一台设备 + 返修 4：深色模式设置「今天看了…」对比度 >= 4.5
      await openBox(p, 'tools');
      await p.locator('#toolbox summary', { hasText: '今天看了多少' }).tap();
      const crDayDark = await contrastOf(p, '#day', 'body');
      ok(crDayDark >= 4.5, `返修 4：深色模式设置「今天看了…」对比度 ${crDayDark}:1 >= 4.5:1`);
      await p.locator('#toolbox summary', { hasText: '搬到' }).tap();
      await p.tap('button:has-text("复制全部内容")');
      const txt = await p.evaluate(() => navigator.clipboard.readText());

      const { p: q, c: c2 } = await open();
      await q.goto(BASE);
      await wait(q, n => document.querySelectorAll('#list .item[data-k^="ep:"]').length === n, N);
      await wait(q, k => JSON.parse(localStorage.getItem('app-watch') || '{}').items?.length === k, K);
      await openBox(q, 'tools');
      await q.locator('#toolbox summary', { hasText: '搬到' }).tap();
      await q.fill('#import', txt);
      await q.tap('button:has-text("合并进来")');
      ok((await st(q)).items.length === K + 2 && await q.evaluate(() => JSON.parse(localStorage.getItem('app-pos'))['ai-01-next-token'].done), '另一台设备贴进来，视频和播客记录都在');
      await q.fill('#import', JSON.stringify(oldW));
      await q.tap('button:has-text("合并进来")');
      ok((await st(q)).items.length === K + 2, '旧页面复制的内容也认');
      ok(!p.errs.length && !q.errs.length, '旧数据与迁移没有报错 ' + p.errs + q.errs);
      await c.close(); await c2.close();
    }

    /* ===== 块 4：#add=、320 宽最长标题、三尺寸 + 真横屏、电脑 ===== */
    {
      const { p, c } = await open({ viewport: { width: 320, height: 640 } });
      await p.goto(BASE + '#add=' + encodeURIComponent('https://youtu.be/aaaaaaaaaaa'));
      ok(await wait(p, () => JSON.parse(localStorage.getItem('app-watch') || '{}').items?.some(i => i.vid === 'aaaaaaaaaaa')), '#add= 链接照样能用');
      await wait(p, n => document.querySelectorAll('#list .item[data-k^="ep:"]').length === n, N);
      const noOverflow = () => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
      // 最长标题那集（第 2 集）在 320 宽不溢出
      await pickFromList(p, '一张地图');
      ok(await noOverflow() && await p.evaluate(() => { const h = document.getElementById('name'); return h.getBoundingClientRect().right <= innerWidth + 1 && h.scrollWidth <= h.clientWidth + 1; }), '第 7 步：320 宽最长标题不溢出（听）');
      await p.tap('#turn');
      await p.waitForTimeout(200);
      ok(await noOverflow(), '320 宽不溢出（看）');
      ok(!p.errs.length, '窄屏没有报错 ' + p.errs);
      await c.close();

      // 第 4 步：375×667、390×844、430×932 都不溢出 + 真横屏 844×390 不旋转
      for (const [w, h] of [[375, 667], [390, 844], [430, 932]]) {
        const { p: mp, c: mc } = await open({ viewport: { width: w, height: h } });
        await mp.goto(BASE);
        await wait(mp, k => JSON.parse(localStorage.getItem('app-watch') || '{}').items?.length === k, K);
        await wait(mp, () => !document.getElementById('strip').hidden);
        await mp.tap('#turn');
        await mp.waitForTimeout(200);
        await mp.tap('#watch .hall .go');
        await mp.waitForTimeout(200);
        await mp.tap('button:has-text("横屏")');
        await mp.waitForTimeout(200);
        const fits = await mp.evaluate(() => {
          const fr = document.querySelector('.frame').getBoundingClientRect();
          const stR = document.querySelector('.stage').getBoundingClientRect();
          const uwR = document.querySelector('.unwide').getBoundingClientRect();
          return fr.left >= -1 && fr.top >= -1 && fr.right <= innerWidth + 1 && fr.bottom <= innerHeight + 1 && stR.width > 100 && uwR.width >= 44 && uwR.height >= 44;
        });
        ok(fits && !mp.errs.length, `第 4 步：${w}×${h} 横屏不溢出且退出按钮够大`);
        await mc.close();
      }
      {
        const { p: lp, c: lc } = await open({ viewport: { width: 844, height: 390 } });
        await lp.goto(BASE);
        await wait(lp, k => JSON.parse(localStorage.getItem('app-watch') || '{}').items?.length === k, K);
        await wait(lp, () => !document.getElementById('strip').hidden);
        await lp.tap('#turn');
        await lp.waitForTimeout(200);
        await lp.tap('#watch .hall .go');
        await lp.waitForTimeout(200);
        await lp.tap('button:has-text("横屏")');
        await lp.waitForTimeout(200);
        const realLand = await lp.evaluate(() => {
          const el = document.querySelector('.frame');
          const r = el.getBoundingClientRect();
          return getComputedStyle(el).transform === 'none' && Math.abs(r.width - innerWidth) <= 2 && Math.abs(r.height - innerHeight) <= 2;
        });
        ok(realLand && !lp.errs.length, '第 4 步：真横屏（844×390）铺满且不再旋转');
        await lc.close();
      }

      // 电脑 1280×800
      const { p: d, c: c3 } = await open({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });
      await d.goto(BASE);
      await wait(d, n => document.querySelectorAll('#list .item[data-k^="ep:"]').length === n, N);
      await d.click('#turn');
      await d.waitForTimeout(300);
      ok(!d.errs.length, '电脑没有报错 ' + d.errs);
      await c3.close();
    }

    /* ===== 块 5：第 8 步（SW 范围、断网刷新、已缓存可播、未缓存提示、断网视频提示、发新版有网即新版） ===== */
    {
      // 返修 3：无论样本包还是 8 集都有 mp3 的完整站点，都主动拦掉第 3 集 mp3 确保其不在 app-audio 里
      const { p, c } = await open({}, null, async ctx => {
        await ctx.route(/ai-03-neural-net\.mp3/, r => r.fulfill({ status: 404, body: '' }));
      });
      await p.goto(BASE);
      await wait(p, n => document.querySelectorAll('#list .item[data-k^="ep:"]').length === n, N);
      ok(await waitAsync(p, async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        if (!reg || !reg.active) return false;
        const cache = await caches.open('app-audio');
        const keys = await cache.keys();
        return keys.some(k => k.url.includes('ai-01-next-token.mp3')) && keys.some(k => k.url.includes('ai-02-ai-map.mp3'));
      }, null, 15000), '第 8 步：SW 激活且已缓存有音频的集到 app-audio');
      ok(await p.evaluate(async () => !(await (await caches.open('app-audio')).keys()).some(k => k.url.includes('ai-03-neural-net.mp3'))), '返修 3：确认被拦掉的第 3 集不在 app-audio 中');

      const swScope = await p.evaluate(async () => (await navigator.serviceWorker.getRegistration()).scope);
      const cacheNames = await p.evaluate(() => caches.keys());
      ok(swScope.endsWith('/app/') && cacheNames.every(n => n === 'app-shell' || n === 'app-audio'), `第 8 步：sw.js 只管 app/，缓存仅用 app-shell/app-audio（${cacheNames.join(',')}）`);

      // 第二次打开确保 SW 接管，再断网刷新
      await p.reload();
      ok(await wait(p, () => !!navigator.serviceWorker.controller && !document.getElementById('strip').hidden), '第 8 步：第二次打开由 SW 接管');

      await c.setOffline(true);
      await p.reload();
      ok(await wait(p, () => !document.getElementById('strip').hidden && /第 1 集/.test(document.getElementById('what').textContent)), '第 8 步：断网刷新能打开');

      // 断网播已缓存的集（第 1 集）
      await wait(p, () => { const a = document.getElementById('au'); return a.readyState >= 1 || !!a.error; }, null, 3000);
      await p.tap('#play');
      const playedOffline = await wait(p, () => document.getElementById('au').currentTime > 0.3);
      let offDiag = '';
      if (!playedOffline) {
        offDiag = ' ' + JSON.stringify(await p.evaluate(async () => {
          const a = document.getElementById('au');
          const cache = await caches.open('app-audio');
          const u = new URL(a.src); u.searchParams.delete('local');
          const hit = await cache.match(u.href);
          let fetchStatus = 'skip';
          try { const r = await fetch(a.src, { headers: { Range: 'bytes=0-1023' } }); fetchStatus = r.status + ':' + (await r.arrayBuffer()).byteLength; } catch (e) { fetchStatus = 'ERR:' + e.message; }
          return { src: a.src, t: a.currentTime, paused: a.paused, rs: a.readyState, ns: a.networkState, err: a.error && a.error.code, what: document.getElementById('what').textContent, sw: !!navigator.serviceWorker.controller, hitSize: hit ? (await hit.blob()).size : -1, fetchStatus, online: navigator.onLine };
        }));
      }
      ok(playedOffline, '第 8 步：断网后已存过的集能播' + offDiag);
      if (playedOffline) await p.tap('#play');

      // 断网点未缓存的集（第 3 集已被拦掉且确认不在 app-audio 中）给一句提示
      await pickFromList(p, '神经网络');
      await p.tap('#play');
      ok(await wait(p, () => /没存到本机|联网/.test(document.getElementById('what').textContent + document.getElementById('toast').textContent)), '第 8 步：断网后没存过的集给出提示');

      // 断网时点开视频卡片说明要联网，不是一片黑
      await p.tap('#turn');
      await p.waitForTimeout(200);
      await p.tap('#watch .hall .go');
      await p.waitForTimeout(300);
      ok(await p.evaluate(() => /联网/.test(document.querySelector('.stage')?.textContent || '') && document.querySelectorAll('.stage iframe').length === 0), '第 8 步：断网时视频卡片点开后说明要联网，不是一片黑');

      // 恢复联网 + 服务器发新版 -> 下一次打开就是新版
      await c.setOffline(false);
      serverVer = 'v2';
      await p.goto(BASE);
      ok(await wait(p, () => document.documentElement.innerHTML.includes('VER:v2')), '第 8 步：发新版后有网时下一次打开就是新版');
      ok(!p.errs.length, '断网与更新没有报错 ' + p.errs);
      await c.close();
    }

    /* ===== 块 6：返修 1（起点版旧 SW 按 pathname 认+3秒兜底 + max-age=600：慢网/断网升级绝不混用、不白屏、0 报错） ===== */
    {
      const norm = s => s.replace(/\r/g, '');
      const NEW_JS = Object.fromEntries(['shell.js', 'listen.js', 'watch.js', 'queue.js'].map(f => [f, norm(fs.readFileSync(path.join(__dirname, f), 'utf8'))]));
      const OLD_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>起点旧版</title></head><body><h1 id="v1">起点旧版</h1><script src="shell.js"></script><script src="listen.js"></script><script src="watch.js"></script><script src="queue.js"></script><script>if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js');</script></body></html>`;
      const OLD_JS = name => `/* OLD_START_${name} */\nwindow.__OLD_JS = (window.__OLD_JS || []); window.__OLD_JS.push('${name}');`;
      const OLD_PICKS = JSON.stringify({ v: 1, items: [{ url: 'https://www.bilibili.com/video/BV17W411H77B?p=17', title: '旧片单条目', by: '旧作者' }] });
      // 与起点版 sw.js 完全一致的 fetch 处理：按 pathname 认、3 秒兜底旧缓存、r 参数直通
      const OLD_SW = `
        const SHELL = 'app-shell', AUDIO = 'app-audio';
        const FILES = ['./', 'shell.js', 'listen.js', 'watch.js', 'queue.js', 'picks.json', '../icon-180.png'];
        self.addEventListener('install', e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
        self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
        async function shell(e, key) {
          const c = await caches.open(SHELL), old = await c.match(key);
          const net = fetch(key, { cache: 'no-store' }).then(async r => { if (r.ok) await c.put(key, r.clone()); return r; });
          e.waitUntil(net.catch(() => {}));
          if (!old) return net;
          return Promise.race([net.then(r => (r.ok ? r : old), () => old), new Promise(z => setTimeout(() => z(old), 3000))]);
        }
        self.addEventListener('fetch', e => {
          if (e.request.method !== 'GET') return;
          const u = new URL(e.request.url), root = new URL('./', location);
          if (u.origin !== location.origin) return;
          if (u.searchParams.has('r')) { if (u.searchParams.has('local') || u.pathname.endsWith('.json')) e.respondWith(fetch(e.request)); return; }
          const name = u.pathname.slice(root.pathname.length);
          if (u.pathname === root.pathname || name === 'index.html') return e.respondWith(shell(e, root.href));
          if (u.pathname.startsWith(root.pathname) && FILES.includes(name)) e.respondWith(shell(e, u.origin + u.pathname));
        });
      `;

      const runUpgrade = async ({ label, slowRe, killRe, fullLifecycle }) => {
        let upMode = 'v1', slow = null, kill = null;
        const upSrv = http.createServer(async (q, r) => {
          const urlPath = decodeURIComponent(q.url.split('?')[0]);
          const qs = q.url.includes('?') ? q.url.slice(q.url.indexOf('?')) : '';
          if (kill && kill.test(urlPath)) return q.socket.destroy();
          if (slow && slow.test(urlPath)) await new Promise(z => setTimeout(z, 5000));
          const h = { 'cache-control': 'public, max-age=600' };
          if (upMode === 'v1') {
            if (urlPath === '/podcast/app/' || urlPath === '/podcast/app/index.html') { r.writeHead(200, { ...h, 'content-type': 'text/html; charset=utf-8' }); return r.end(OLD_HTML); }
            if (urlPath === '/podcast/app/sw.js') { r.writeHead(200, { ...h, 'content-type': 'text/javascript; charset=utf-8' }); return r.end(OLD_SW); }
            if (urlPath === '/podcast/app/picks.json') { r.writeHead(200, { ...h, 'content-type': 'application/json; charset=utf-8' }); return r.end(OLD_PICKS); }
            const m = /^\/podcast\/app\/((?:shell|listen|watch|queue)\.js)$/.exec(urlPath);
            if (m) { r.writeHead(200, { ...h, 'content-type': 'text/javascript; charset=utf-8' }); return r.end(OLD_JS(m[1])); }
          }
          if (upMode === 'v2.2-broken') {
            if (urlPath === '/podcast/app/queue.js' && qs === '?r=2.2') { r.writeHead(500); return r.end('broken'); }
            if (urlPath === '/podcast/app/' || urlPath === '/podcast/app/index.html') {
              r.writeHead(200, { ...h, 'content-type': 'text/html; charset=utf-8' });
              return r.end(htmlSrc.replaceAll(`?r=${swVer}`, '?r=2.2'));
            }
            if (urlPath === '/podcast/app/sw.js') {
              r.writeHead(200, { ...h, 'content-type': 'text/javascript; charset=utf-8' });
              return r.end(swSrc.replace(`const VER = '${swVer}'`, `const VER = '2.2'`));
            }
          }
          let f = path.join(ROOT, urlPath.replace(/^\/podcast/, ''));
          if (/[\\/]$/.test(f)) f += 'index.html';
          if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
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
          const res = { newF: [], oldF: [], otherF: [] };
          for (const [n, src] of Object.entries(ran)) {
            if (src === NEW_JS[n]) res.newF.push(n);
            else if (src === norm(OLD_JS(n))) res.oldF.push(n);
            else res.otherF.push(n);
          }
          return res;
        };

        try {
          // 1. 先开起点旧版，旧 SW 接管且 max-age=600 + app-shell 存满旧 js 与旧 picks.json
          await p.goto(UP_BASE);
          ok(await waitAsync(p, async () => {
            const reg = await navigator.serviceWorker.getRegistration();
            const cache = await caches.open('app-shell');
            const urls = (await cache.keys()).map(k => k.url);
            return !!(reg && reg.active && urls.some(u => /\/shell\.js$/.test(u)));
          }, null, 10000), `返修 1（${label}）：起点旧版打开并由旧 SW 缓存旧 js`);
          await p.reload();
          ok(await wait(p, () => !!navigator.serviceWorker.controller && Array.isArray(window.__OLD_JS) && window.__OLD_JS.length === 4), `返修 1（${label}）：旧 SW 接管起点旧版`);

          // 2. 切新版并注入慢网/断网条件，立刻刷新
          p.errs.length = 0;
          upMode = 'v2';
          slow = slowRe || null;
          kill = killRe || null;
          await p.reload({ timeout: 15000 });

          if (killRe) {
            // 传到一半断网：不白屏（提示「正在更新，请稍等」）、不混旧 js、0 报错
            ok(await wait(p, () => !document.getElementById('done')?.hidden && /正在更新/.test(document.getElementById('done')?.textContent || '')), `返修 1（${label}）：断网时提示「正在更新，请稍等」，不白屏`);
            const mid = await classify();
            ok(mid.oldF.length === 0 && mid.otherF.length === 0 && !p.errs.length, `返修 1（${label}）：断网期间绝不混用旧 js（new:${mid.newF.join(',')} old:${mid.oldF.join(',')}）且 0 报错 ${p.errs}`);
            // 恢复网络：无需手动刷新，自动补齐剩余新 js 并打开页面
            kill = null;
            ok(await wait(p, () => !document.getElementById('strip')?.hidden && /AI 基础/.test(document.getElementById('where')?.textContent || ''), null, 10000), `返修 1（${label}）：网络恢复后自动补齐新 js 并打开`);
            const fin = await classify();
            ok(fin.newF.length === 4 && fin.oldF.length === 0 && fin.otherF.length === 0 && !p.errs.length, `返修 1（${label}）：恢复后真正执行的 4 个 js 全为新版、0 混用、0 报错 ${p.errs}`);
          } else {
            ok(await wait(p, () => !document.getElementById('strip')?.hidden && /AI 基础/.test(document.getElementById('where')?.textContent || ''), null, 12000), `返修 1（${label}）：慢网升级后正常进入新版`);
            const fin = await classify();
            ok(fin.newF.length === 4 && fin.oldF.length === 0 && fin.otherF.length === 0 && !p.errs.length, `返修 1（${label}）：真正执行的 4 个 js 全为新版、0 混用、0 报错 ${p.errs}`);
          }

          if (fullLifecycle) {
            slow = null;
            // 等待新 SW 启用并清理 app-shell 里旧的无版本号 js
            ok(await waitAsync(p, async v => {
              const cache = await caches.open('app-shell');
              const urls = (await cache.keys()).map(k => k.url);
              return ['shell.js', 'listen.js', 'watch.js', 'queue.js'].every(f => urls.some(u => u.endsWith(`${f}?r=${v}`))) &&
                !urls.some(u => /\/(shell|listen|watch|queue)\.js$/.test(u));
            }, swVer, 10000), '返修 1：新一套全部存好后，旧版无版本号 js 已从 app-shell 清掉');

            // 第二次在线刷新
            await p.reload();
            const r2 = await classify();
            ok(await wait(p, () => !document.getElementById('strip')?.hidden && /AI 基础/.test(document.getElementById('where')?.textContent || '')) && r2.newF.length === 4 && r2.oldF.length === 0 && !p.errs.length, '返修 1：第二次在线刷新正常、4 个全为新版 js、0 报错 ' + p.errs);

            // 断网刷新
            await c.setOffline(true);
            await p.reload();
            const r3 = await classify();
            ok(await wait(p, () => !document.getElementById('strip')?.hidden && /AI 基础/.test(document.getElementById('where')?.textContent || '')) && r3.newF.length === 4 && r3.oldF.length === 0 && !p.errs.length, '返修 1：断网刷新正常、4 个全为新版 js、0 报错 ' + p.errs);

            // 模拟发 v2.2 存到一半失败（queue.js?r=2.2 500），断网仍完整保留旧一套 v2.1 可打开
            await c.setOffline(false);
            upMode = 'v2.2-broken';
            await p.evaluate(async () => { const reg = await navigator.serviceWorker.getRegistration(); if (reg) await reg.update().catch(() => {}); });
            await p.waitForTimeout(500);
            await c.setOffline(true);
            await p.reload();
            const r4 = await classify();
            ok(await wait(p, () => !document.getElementById('strip')?.hidden && /AI 基础/.test(document.getElementById('where')?.textContent || '')) && r4.newF.length === 4 && r4.oldF.length === 0 && !p.errs.length, '返修 1：新版存到一半失败后断网仍完整保留旧一套可打开、0 报错 ' + p.errs);
          }
        } finally {
          await c.close();
          upSrv.close();
        }
      };

      await Promise.all([
        runUpgrade({ label: 'shell.js与picks.json慢5秒', slowRe: /\/app\/(?:shell\.js|picks\.json)$/, fullLifecycle: true }),
        runUpgrade({ label: 'watch与queue慢5秒', slowRe: /\/app\/(?:watch|queue)\.js$/ }),
        runUpgrade({ label: '4个js都慢5秒', slowRe: /\/app\/(?:shell|listen|watch|queue)\.js$/ }),
        runUpgrade({ label: 'watch与queue传到一半断', killRe: /\/app\/(?:watch|queue)\.js$/ })
      ]);
    }
  } catch (e) {
    ok(false, '中断：' + e.message.split('\n').slice(0, 4).join(' '));
  }

  await b.close();
  srv.close();
  console.log(`共 ${total} 项，通过 ${total - bad} 项，失败 ${bad} 项`);
  process.exit(bad ? 1 : 0);
})();
