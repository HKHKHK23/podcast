// 6.8 修的几处：合并备份、两个标签页、草稿不丢记录；取不到声音、返回、前进、拖动、时长照实显示。用法：NODE_PATH=$(npm root -g) node app/keep.test.js
'use strict';
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const ROOT = process.env.ROOT || path.join(__dirname, '..'), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.mp3': 'audio/mpeg' };
let total = 0, bad = 0; const ok = (c, m) => { total++; if (!c) bad++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const [A, B] = JSON.parse(fs.readFileSync(path.join(ROOT, 'episodes/index.json'))).episodes.filter(e => (e.marks || []).length > 2 && e.duration > 400);
const srv = http.createServer((q, r) => {
  let f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (/[\\/]$/.test(f)) f += 'index.html';
  if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  const b = fs.readFileSync(f), h = { 'content-type': T[path.extname(f)] || 'text/plain', 'cache-control': 'no-store', 'accept-ranges': 'bytes' }, m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || '');
  if (!m) { r.writeHead(200, h); return r.end(b); }
  const s = +m[1], e = m[2] ? +m[2] : b.length - 1; r.writeHead(206, { ...h, 'content-range': `bytes ${s}-${e}/${b.length}` }); r.end(b.subarray(s, e + 1));
});
(async () => {
  await new Promise(z => srv.listen(0, z));
  const U = `http://127.0.0.1:${srv.address().port}/app/`, b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }), errs = [];
  const open = async (seed = {}) => {
    const c = await b.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
    await c.route(/^https:\/\//, r => r.abort());
    await c.addInitScript(s => { if (self !== top) return; if (!localStorage.seeded) { localStorage.seeded = 1; for (const k in s) localStorage.setItem(k, JSON.stringify(s[k])); } }, { 'app-heard': { [A.show]: 1, [B.show]: 1 }, ...seed });
    const tab = async () => { const p = await c.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', e => errs.push(e.message)); await p.goto(U); await p.waitForTimeout(900); return p; };
    return { c, tab, p: await tab() };
  };
  const get = (p, k) => p.evaluate(k => JSON.parse(localStorage['app-' + k] || 'null'), k), wait = (p, n = 500) => p.waitForTimeout(n);
  const hide = p => p.evaluate(() => dispatchEvent(new Event('pagehide')));
  const play = async (p, id) => { await p.evaluate(id => App.ep.start(id), id); await wait(p, 1200); };
  const pause = async p => { if (await p.evaluate(() => App.ep.playing())) await p.evaluate(() => App.ep.toggle()); await wait(p, 300); };
  const merge = (p, o) => p.evaluate(o => App.listen.merge(o), o);
  const near = (x, y) => Math.abs(x - y) < 6;
  const part = async (name, f) => { try { await f(); } catch (e) { ok(false, name + ' 没走完：' + e.message.split('\n')[0]); } };

  await part('合并', async () => {
    for (const [name, on] of [['停着', false], ['放着', true]]) {
      const { c, p } = await open({ 'app-pos': { [A.id]: { t: 60, d: A.duration, hit: [] } } });
      await play(p, A.id); if (!on) await pause(p);
      await merge(p, { [A.id]: { t: 300, d: A.duration, hit: [0] } }); await wait(p, 700); await hide(p);
      ok(near((await get(p, 'pos'))[A.id].t, 300), `${name}时合并进更远的进度，不被写回去：${(await get(p, 'pos'))[A.id].t} 秒`);
      ok(await p.evaluate(() => App.ep.playing()) === on, `${name}时合并，声音照旧${on ? '放着' : '停着'}`);
      await merge(p, { [A.id]: { t: 100, d: A.duration, hit: [] } }); await hide(p);
      ok((await get(p, 'pos'))[A.id].t > 290, `${name}时合并进更近的进度，留自己的`);
      await merge(p, { [A.id]: { t: 0, d: A.duration, done: true, hit: [0, 1] } }); await wait(p, 700); await hide(p);
      ok((await get(p, 'pos'))[A.id].done === true, `${name}时合并进「听完」，不被写回去`);
      ok(!await p.evaluate(() => App.ep.playing()), `${name}时合并进「听完」，声音停下`);
      await play(p, A.id); ok(await p.evaluate(() => App.ep.playing()), '听完的那集还能从头再放'); await c.close();
    }
  });
  await part('旧记录', async () => {
    const { c, p } = await open(), due = () => p.evaluate(id => App.ep.list().find(e => e.id === id).due, A.id);
    await merge(p, { [A.id]: { t: 30, m: A.marks[2] + 5, d: A.duration } });
    ok(await due() === 3, '旧记录没有 hit，合并后 3 道待答的题还在：' + await due());
    await merge(p, { [A.id]: { t: 10, d: A.duration, hit: [A.marks.length - 1] } });
    ok(await due() === (A.marks.length > 3 ? 4 : 3), '再合并一份有 hit 的，两边听到的题都算：' + await due());
    await c.close();
  });
  await part('两个标签页', async () => {
    const { c, p, tab } = await open(), q = await tab();
    await merge(p, { [A.id]: { t: 200, d: A.duration, hit: [0], got: { 0: true }, pick: { 0: 1 } } });
    await wait(q, 300); await play(q, B.id); await pause(q); await hide(q);
    let r = await get(q, 'pos'); ok(near(r[A.id]?.t, 200) && r[A.id].got[0] === true && r[B.id]?.t > 0, '一页听 A，另一页听 B，两边都在 ' + Object.keys(r));
    await play(p, B.id); await pause(p); await hide(p); r = await get(p, 'pos'); ok(near(r[A.id]?.t, 200) && r[A.id].got[0] === true, '换回来再写一次也在');
    /* 同一集：另一页听得更远，这一页停着旧位置，切到后台不盖回去；另一页点了「重答」不被带回来 */
    await play(p, A.id); await pause(p); await hide(p);
    await q.evaluate(([id]) => { const o = JSON.parse(localStorage['app-pos']); o[id].t = 350; o[id].got = { 0: true, 1: false }; localStorage['app-pos'] = JSON.stringify(o); }, [A.id]); await wait(p); await hide(p);
    r = await get(p, 'pos'); ok(near(r[A.id].t, 350) && r[A.id].got[1] === false, '同一集在另一页听得更远，这一页停着的旧位置不盖回去 ' + r[A.id].t);
    await c.close();
  });
  await part('草稿', async () => {
    const V = [111111111, 222222222];
    const { c, p } = await open({ 'app-watch-draft': { id: 'vimeo:' + V[0] + ':1', text: '旧格式的草稿', at: null } });
    const go = async v => { await p.evaluate(u => App.vid.openLink({ url: u, title: 'v', text: [''] }, {}), 'https://vimeo.com/' + v); await wait(p); };
    const back = async () => { await p.goBack(); await wait(p); };
    const N = p.locator('#note');
    await go(V[0]); const old = await N.inputValue(); await N.fill('甲的草稿'); await back(); await go(V[1]); await N.fill('乙的草稿'); await back(); await go(V[0]);
    ok(old === '旧格式的草稿', '以前存的草稿还在 ' + old); ok(await N.inputValue() === '甲的草稿', '写了乙的，甲的草稿还在 ' + await N.inputValue());
    await p.locator('#note-acts button').first().tap(); await back(); await go(V[1]); ok(await N.inputValue() === '乙的草稿', '记下甲的，乙的草稿还在 ' + await N.inputValue());
    await back(); await go(V[0]); ok(await N.inputValue() === '', '记下以后，自己的草稿清掉'); await c.close();
  });
  await part('取不到声音', async () => {
    const { c, p } = await open(); await c.route(/\.mp3/, r => r.abort());
    await p.evaluate(id => App.ep.openPlayer(id, { autoPlay: true }), A.id); await wait(p, 1500);
    ok(await p.locator('#play').getAttribute('aria-label') === '播放', '取不到时是「播放」键'); ok(!await p.evaluate(() => App.ep.playing()), '取不到不算正在播');
    ok(!/正在播/.test(await p.evaluate(() => document.body.innerText)), '页面上没有「正在播」'); await c.close();
  });
  await part('文稿', async () => {
    const { c, p } = await open(); await play(p, A.id); await p.evaluate(() => App.ep.retry()); await wait(p, 800);
    await p.evaluate(id => App.ep.openPlayer(id), A.id); await wait(p, 300); await p.locator('#docbtn').tap(); await wait(p, 1500);
    if (!await p.locator('#reader-body .sn').count()) { await p.locator('[data-m=text]').tap(); await wait(p, 1000); }
    ok(await p.locator('#reader-body .sn.now').count() === 1, '节目单刷新以后再进来，正在讲的那句照样亮'); await c.close();
  });
  await part('返回', async () => {
    const { c, p } = await open(); await play(p, A.id); await p.evaluate(id => App.ep.openPlayer(id), B.id); await wait(p, 300);
    const title = () => p.evaluate(() => document.querySelector('#full').innerText); ok((await title()).includes(B.title), '放着甲，打开乙');
    await p.locator('#docbtn').tap(); await wait(p, 800); await p.locator('#reader-close').tap(); await wait(p); ok((await title()).includes(B.title), '从乙的文稿返回，还是乙');
    await p.locator('#docbtn').tap(); await wait(p, 800); if (!await p.locator('#reader-body .sn').count()) { await p.locator('[data-m=text]').tap(); await wait(p, 800); }
    await p.locator('#reader-body .sn').nth(3).tap(); await wait(p, 900); await p.locator('#reader-close').tap(); await wait(p); ok((await title()).includes(B.title) && await p.evaluate(() => App.ep.playingId()) === B.id, '在乙的文稿里点一句，放的和返回的都是乙'); await c.close();
  });
  await part('前进', async () => {
    const { c, p } = await open(); await p.tap('#tab-p'); await wait(p, 300); await p.locator('.tp').first().tap(); await wait(p, 300); await p.evaluate(id => App.ep.openPlayer(id), A.id); await wait(p);
    const deep = () => p.evaluate(() => [history.state?.deep || 0, !!document.querySelector('#bar .bk'), !!document.querySelector('#seek')].join());
    ok(await deep() === '2,true,true', '主题里打开一集 ' + await deep()); await p.goBack(); await wait(p); ok(await deep() === '1,true,false', '后退到主题 ' + await deep());
    await p.evaluate(() => history.forward()); await wait(p, 700); ok(await deep() === '1,true,false', '前进：留在主题 ' + await deep());
    await p.evaluate(() => history.back()); await wait(p, 700); ok(await deep() === '0,false,false', '再后退一次就回到首页 ' + await deep()); await c.close();
  });
  await part('拖动', async () => {
    const { c, p } = await open(); await p.evaluate(id => App.ep.openPlayer(id, { autoPlay: true }), A.id); await wait(p, 1200);
    const s = await p.locator('.sl').boundingBox(); await p.mouse.move(s.x + 30, s.y + s.height / 2); await p.mouse.down(); await p.mouse.move(s.x + s.width * .7, s.y + s.height / 2, { steps: 4 }); await wait(p, 1200);
    const sec = t => t.replace('-', '').split(':').reduce((a, x) => a * 60 + +x, 0), [a, b2] = await p.evaluate(() => [document.querySelector('#cur-t').textContent, document.querySelector('#rem-t').textContent]);
    ok(sec(a) > 60 && Math.abs(sec(a) + sec(b2) - A.duration) < 4, `按住不放，两边时间对得上：${a} ${b2}`); await p.mouse.up(); await c.close();
  });
  await part('TED', async () => {
    const { c, p } = await open({ 'app-watch': { v: 3, items: [{ site: 'ted', vid: 'some_talk', page: 1, title: 'T', pos: 120, dur: 900, opened: true, notes: [] }] } });
    const x = await p.evaluate(() => App.vid.list().find(x => x.id.startsWith('ted:'))); ok(x && x.pos === 0, 'TED 每次从头放，不说「接着看」 ' + (x && x.pos));
    await p.evaluate(id => App.vid.open(id, {}), x.id); await wait(p); ok(await p.locator('[data-a=fix]').count() === 0, 'TED 没有「改位置」'); await c.close();
  });
  await part('时长', async () => {
    const { c, p } = await open(); const l = await p.evaluate(() => [App.lg(7185), App.lg(3600), App.lg(3570), App.lg(5400), App.lg(20)]);
    ok(l.join() === '2 小时,1 小时,1 小时,1 小时 30 分钟,1 分钟', '时长进位 ' + l); await c.close();
  });
  await part('报错', async () => ok(!errs.length, '页面报错 ' + errs.length + ' 个 ' + errs.join('；')));
  await b.close(); srv.close(); console.log(`${total - bad}/${total}`); process.exit(bad ? 1 : 0);
})();
