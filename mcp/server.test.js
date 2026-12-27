/* AI 接口从头走一遍：复制一份仓库 → 清空换成自己的 → 加内容、排次序 → 浏览器里看、点喜欢 → AI 读到 → 发布到临时仓库。
   用法：NODE_PATH=$(npm root -g) node mcp/server.test.js   （要 playwright、git；SHOTS=文件夹 存截图） */
const { spawn, execFileSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), { chromium } = require('playwright');
let bad = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) bad++; };
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-')), HUB = T + '/hub.git', ME = T + '/my-feed', SRC = path.resolve(__dirname, '..');
const git = (d, ...a) => execFileSync('git', a, { cwd: d, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
function client(dir) {
  const p = spawn('node', [dir + '/mcp/server.js'], { cwd: os.tmpdir() }), wait = new Map(); let n = 0;
  p.stderr.on('data', d => console.log('stderr ' + d));
  require('readline').createInterface({ input: p.stdout }).on('line', l => { const m = JSON.parse(l); wait.get(m.id)?.(m); wait.delete(m.id); });
  const ask = (method, params) => new Promise(z => { wait.set(++n, z); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n'); });
  return { ask, end: () => p.stdin.end(), tell: method => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method }) + '\n'), use: async (name, args) => { const { result: r } = await ask('tools/call', { name, arguments: args }); return r.isError ? { error: r.content[0].text } : r.structuredContent; } };
}
const more = ['讲了什么。', '能用在哪。', '可信吗。'];
(async () => {
  execFileSync('git', ['clone', '-q', '--bare', SRC, HUB]); const branch = git(HUB, 'symbolic-ref', '--short', 'HEAD');
  execFileSync('git', ['clone', '-q', HUB, ME]); git(ME, 'config', 'user.name', 'demo'); git(ME, 'config', 'user.email', 'demo@example.com');
  const c = client(ME), i = await c.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } }); c.tell('notifications/initialized');
  ok(i.result.protocolVersion === '2025-06-18' && i.result.capabilities.tools, '握手'); const { tools } = (await c.ask('tools/list')).result;
  ok(tools.length === 12 && tools.every(t => t.description && t.inputSchema.type === 'object' && !('run' in t)), `列出 ${tools.length} 个工具`);
  ok((await c.ask('nope')).error.code === -32601 && (await c.ask('tools/call', { name: 'nope' })).error.code === -32602, '不认识的方法和工具照规矩报错');
  const g0 = await c.use('get_app', {}); ok(!g0.problems.length && g0.topics.length > 5, '原来的内容查不出问题 ' + g0.problems);

  /* 原仓库里不许清空、不许发布 */
  git(ME, 'remote', 'set-url', 'origin', T + '/没有权限/HKHKHK23/podcast.git'); // 样子像原仓库、但推不上去的地址；别写真网址，这台电脑可能真有权限
  const fresh = { confirm: true, name: '晚饭后', tz: 'Asia/Shanghai', topics: [{ name: '做菜', art: '生物' }, { name: '园艺' }] };
  ok(/Fork/.test((await c.use('start_fresh', fresh)).error), '接在原仓库上不许清空');
  { const h = git(ME, 'rev-parse', 'HEAD'), e = (await c.use('publish', { confirm: true, message: 'x' })).error; ok(/Fork/.test(e) && git(ME, 'rev-parse', 'HEAD') === h, '没有原仓库的权限：推不上去，也没留下提交：' + String(e).slice(0, 60)); } git(ME, 'remote', 'set-url', 'origin', HUB);
  ok(/confirm/.test((await c.use('start_fresh', { ...fresh, confirm: false })).error), '没得到同意不清空');
  await c.use('set_app', { tz: 'Asia/Tokyo' }); ok(/还没提交/.test((await c.use('start_fresh', fresh)).error), '有没提交的改动时不清空'); git(ME, 'checkout', '--', '.');
  /* 先开着原来的内容看过，再清空：旧片单不留在页面里 */
  const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN' }), p = await ctx.newPage(), errs = [];
  p.on('pageerror', e => errs.push(e.message)); await p.route(u => !/localhost|127\.0\.0\.1/.test(u.hostname), r => r.abort());
  const shot = n => process.env.SHOTS && p.screenshot({ path: `${process.env.SHOTS}/${n}.png` }), go = async t => { await p.reload(); await p.waitForTimeout(1300); if (t) { await p.tap('#tab-' + t); await p.waitForTimeout(400); } }, tiles = () => p.$$eval('.tp b', l => l.map(e => e.textContent)), titles = () => p.$$eval('#pg .nt1 .tx9 b', l => l.map(e => e.textContent));
  const { url } = await c.use('preview', {}); await p.goto(url); await p.waitForTimeout(1500); await shot('1_原来的内容'); ok((await titles()).length > 0, '本机能打开原来的内容');
  const r = await c.use('start_fresh', fresh); ok(!r.error && r.removed.feed > 0, '清空并换名：' + JSON.stringify(r)); ok(!/feedback"|docs\.google/.test(fs.readFileSync(ME + '/app/config.js', 'utf8').split('window.CONF')[1]), '原作者收反馈的表单没带走');
  ok(!fs.readdirSync(ME + '/episodes').some(f => /mp3/.test(f)) && !(await c.use('get_app', {})).problems.length, '旧的声音文件都删了，查不出问题');
  await go('t'); await shot('2_清空后'); ok(await p.title() === '晚饭后' && !(await titles()).length && /还没有内容/.test(await p.textContent('#pg')), '清空后页面是空的，名字换了'); await go('v'); ok(!(await tiles()).length, '「视频」页没有旧主题');

  /* 参数写错时说得清，文件不动 */
  const base = { place: 'feed', topic: '做菜', title: '甲', one: '一句话甲', more, url: 'https://example.com/a' }, before = fs.readFileSync(ME + '/app/feed.json', 'utf8');
  for (const [a, w] of [[{ ...base, topic: '太空' }, /没有「太空」/], [{ ...base, url: 'http://example.com' }, /https/], [{ ...base, one: '长'.repeat(81) }, /80/], [{ ...base, more: ['一句'] }, /more/], [{ place: 'feed', title: '缺' , topic: '做菜' }, /还缺/], [{ ...base, ep: 'nope' }, /没有这一集/], [{ ...base, segs: [[9, 3, 'x']], dur: 60 }, /片段/], [{ ...base, foo: 1 }, /foo/], [{ ...base, place: 'video' }, /只收/]]) { const e = (await c.use('save_item', a)).error; ok(w.test(e || ''), '写错会说清：' + e); }
  ok(fs.readFileSync(ME + '/app/feed.json', 'utf8') === before, '写错时文件一个字没动');

  /* 加内容、排次序 */
  const A = await c.use('save_item', base), B = await c.use('save_item', { ...base, title: '乙', topic: '园艺', url: 'https://example.com/b', zh: ['要点一。', '要点二。'] });
  ok(A.saved && B.position === 1, '加了两条，新的在前'); ok(/已经有/.test((await c.use('save_item', base)).error), '同一条不会加两次');
  { const v = { ...base, title: '同一个视频', id: undefined, media: undefined, dur: 900, segs: [[100, 200, '甲']], url: 'https://www.youtube.com/watch?v=abcdefghijk' }, a = await c.use('save_item', v), b1 = await c.use('save_item', { ...v, url: 'https://youtu.be/abcdefghijk' }), b2 = await c.use('save_item', { ...v, id: 'other-part', url: 'https://youtu.be/abcdefghijk', segs: [[400, 500, '乙']] }); ok(a.saved && /已经有/.test(b1.error) && b2.saved, '同一个视频换种网址写法不会重复放，另一段可以放 ' + [a.error, b1.error, b2.error]); for (const id of [a.saved, b2.saved]) await c.use('remove_item', { place: 'feed', id }); }
  ok((await c.use('save_item', { place: 'feed', id: A.saved, position: 1, title: '甲改' })).position === 1, '改标题、挪到第 1');
  { /* 一份清单分三页：次序按同一页数，删掉不影响别的 */
    const v = { ...base, title: '视频一', dur: 60, url: 'https://www.youtube.com/watch?v=bbbbbbbbbb1' }, a = await c.use('save_item', v), b2 = await c.use('save_item', { ...v, title: '视频二', url: 'https://www.youtube.com/watch?v=bbbbbbbbbb2', position: 2 }), l = (await c.use('list_items', { place: 'feed' })).items;
    ok(a.page === '视频' && b2.page === '视频' && b2.position === 2 && A.page === '文章' && l.map(x => x.page + x.position + x.title).join() === '视频1视频一,视频2视频二,文章1甲改,文章2乙' || l.map(x => x.page + x.position + x.title).sort().join() === '文章1甲改,文章2乙,视频1视频一,视频2视频二', '清单里写着在哪一页、排第几：' + JSON.stringify([a.position, b2, l.map(x => x.page + x.position + x.title)]));
    for (const x of [a, b2]) await c.use('remove_item', { place: 'feed', id: x.saved }); }
  const V = await c.use('save_item', { place: 'video', topic: '园艺', title: '修枝', one: '先剪枯枝。', more, url: 'https://www.youtube.com/watch?v=aaaaaaaaaa1', dur: 300, by: '演示频道' }); ok(V.saved === 'yt:aaaaaaaaaa1:1', '加视频');
  const P = await c.use('save_item', { place: 'podcast', topic: '做菜', title: '外面的节目', one: '讲盐。', more, url: 'https://example.com/a.mp3', dur: 1800, chapters: [[0, '开场'], [60, '什么时候放盐']] }); ok(P.saved, '加别人的播客 ' + (P.error || ''));
  const mp3 = T + '/say.mp3'; execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=12', '-b:a', '64k', mp3]);
  const O = await c.use('save_item', { place: 'podcast', id: 'my-01', topic: '做菜', one: '自己录的一集。', more, audio_file: mp3, script: '# 盐什么时候放\n> 先说结论。\n## 开头\nA: 今天只讲一件事，盐什么时候放。\nA: 先看两种锅。\n## 来源\n- [1] 演示来源 | 2027-01-01 | https://example.com/s | 网页' }); ok(O.saved === 'my-01' && O.notes, '加自己录的播客 ' + (O.error || ''));
  await c.use('save_item', { place: 'podcast', id: 'my-01', position: 1 }); ok((await c.use('list_items', { place: 'podcast' })).items.map(x => x.id).join() === 'my-01,' + P.saved, '播客挪到第 1');
  await c.use('save_topic', { name: '园艺', new_name: '阳台种菜', art: '设计和好玩', position: 1 }); ok(!(await c.use('check', {})).problems.length, '改主题名，内容一起跟着改');
  await go('t'); await shot('3_文章'); ok((await titles()).map(t => t.replace(/^\d+/, '')).join() === '甲改,乙', '「文章」照给的次序：' + await titles());
  await p.locator('.nt1', { hasText: '乙' }).locator('.tx9').tap(); await p.waitForTimeout(500); await shot('4_展开');
  await p.locator('.nt1', { hasText: '乙' }).locator('[data-w=like][data-v="1"]').tap(); await p.waitForTimeout(4500);
  await p.tap('#tab-v'); await p.waitForTimeout(400); await shot('5_视频'); ok((await tiles()).join() === '阳台种菜', '「视频」页：' + await tiles());
  await p.tap('#tab-p'); await p.waitForTimeout(400); await shot('6_播客'); ok((await tiles()).join() === '做菜', '「播客」页：' + await tiles());
  await p.locator('.tp').first().tap(); await p.waitForTimeout(500); await p.locator('.nt1 .in').first().tap(); await p.waitForTimeout(1500); await shot('7_放自己的播客'); ok(await p.evaluate(() => { const a = document.getElementById('au'); return !a.paused && a.currentTime > .2; }), '自己录的那集放得出来');

  /* 反馈 */
  let f = {}; for (let n = 0; n < 8 && !f.items?.length; n++) { f = await c.use('read_feedback', {}); if (!f.items.length) { await p.reload(); await p.waitForTimeout(5000); } }
  ok(f.items?.some(x => x.title === '乙' && x.like === '喜欢' && x.topic === '阳台种菜'), 'AI 读到「喜欢」：' + JSON.stringify(f.items));
  { const r = await c.use('read_feedback', { text: await p.evaluate(() => JSON.stringify({ app: 1, today: App.today.dump() })) }), x = r.items.find(i => i.like); ok(x && !x.did, '点了喜欢的不会说成没看就收走：' + JSON.stringify(x)); }
  ok((await c.use('read_feedback', { text: await p.evaluate(() => JSON.stringify({ app: 1, today: App.today.dump() })) })).topics['阳台种菜'].喜欢 === 1, '从手机复制来的那段也能读'); ok(/复制全部内容/.test((await c.use('read_feedback', { text: '{' })).error), '贴错了会说');

  /* 停在最上面时放进来一条新的：重开就在眼前，不用往上翻 */
  await go('t'); await c.use('save_item', { ...base, title: '刚放的', url: 'https://example.com/new' }); await go('t'); ok(await p.evaluate(() => { const b = document.querySelector('.fd').getBoundingClientRect(), e = document.querySelector('.fd .nt1'); return /刚放的/.test(e.textContent) && e.getBoundingClientRect().top >= b.top - 1; }), '刚放进来的一条，重开就在最上面');

  /* 删、发布 */
  ok(/move_to/.test((await c.use('remove_topic', { name: '做菜' })).error), '还有内容的主题不会直接删'); await c.use('remove_item', { place: 'podcast', id: P.saved }); await c.use('remove_item', { place: 'video', id: V.saved }); await go('v'); ok(!(await tiles()).length, '删掉的视频不在页面里了');
  ok(/公开可见/.test((await c.use('publish', { confirm: false, message: '换成我的' })).error) && git(HUB, 'log', '-1', '--format=%s') !== '换成我的', '没得到同意不发布');
  const pub = await c.use('publish', { confirm: true, message: '换成我的' }), out = T + '/live'; execFileSync('git', ['clone', '-q', HUB, out]);
  ok(pub.published && git(HUB, 'log', '-1', '--format=%s', branch) === '换成我的' && /晚饭后/.test(fs.readFileSync(out + '/app/index.html', 'utf8')) && fs.existsSync(out + '/episodes/my-01.mp3') && !fs.existsSync(out + '/.data') && !fs.existsSync(out + '/episodes/ai-01-next-token.mp3'), '发布到自己的仓库，反馈没有跟着传上去 ' + (pub.error || ''));

  /* 别处先推过新内容：接上再推，两边都在 */
  git(out, 'config', 'user.name', 'x'); git(out, 'config', 'user.email', 'x@example.com'); fs.writeFileSync(out + '/别处加的.txt', '1'); git(out, 'add', '-A'); git(out, 'commit', '-qm', '别处'); git(out, 'push', '-q', 'origin', 'HEAD');
  await c.use('save_item', { ...base, title: '丙', url: 'https://example.com/c' }); const pub2 = await c.use('publish', { confirm: true, message: '再放一条' }); ok(pub2.published && ['再放一条', '别处'].every(m => git(HUB, 'log', '-4', '--format=%s', branch).split('\n').includes(m)), '别处先推过时接上再推 ' + (pub2.error || ''));

  /* 两份副本都放内容：后发的那份也发得出去，两边的都在 */
  const DB = T + '/b'; execFileSync('git', ['clone', '-q', '--depth', '1', 'file://' + HUB, DB]); git(DB, 'config', 'user.name', 'b'); git(DB, 'config', 'user.email', 'b@example.com');
  const d = client(DB), t1 = { place: 'feed', topic: '做菜', one: '一句。', more }, feed = async () => { fs.rmSync(out, { recursive: true, force: true }); execFileSync('git', ['clone', '-q', HUB, out]); return JSON.parse(fs.readFileSync(out + '/app/feed.json')).items.map(x => x.title); };
  await c.use('save_item', { ...t1, title: 'A1', url: 'https://example.com/a1' }); await c.use('save_item', { place: 'podcast', topic: '做菜', title: 'A播', one: '一', more, url: 'https://example.com/ap.mp3', dur: 60 }); await c.use('save_topic', { name: '读书' }); ok((await c.use('publish', { confirm: true, message: 'A 发' })).published, 'A 先发');
  await d.use('save_item', { ...t1, title: 'B1', url: 'https://example.com/b1' }); await d.use('save_item', { place: 'podcast', topic: '做菜', title: 'B播', one: '一', more, url: 'https://example.com/bp.mp3', dur: 60 }); await d.use('save_topic', { name: '跑步' });
  const cId = (await d.use('list_items', { place: 'feed' })).items.find(x => x.title === '丙').id; await d.use('remove_item', { place: 'feed', id: cId }); const r1 = await d.use('publish', { confirm: true, message: 'B 发' }), l1 = await feed();
  ok(r1.published && l1.includes('A1') && l1.includes('B1') && !l1.includes('丙'), 'B 后发也成，两边放的都在，B 删的没回来：' + (r1.error || l1)); const g1 = await d.use('get_app', {});
  ok(!g1.problems.length && ['读书', '跑步'].every(n => g1.topics.some(t => t.name === n)) && new Set(JSON.parse(fs.readFileSync(out + '/episodes/shows.json')).episodes.map(e => e.ord)).size === 2, '主题和播客也合上了，集数不重号 ' + g1.problems);
  await d.use('save_item', { ...t1, title: 'B2', url: 'https://example.com/b2' }); ok((await d.use('publish', { confirm: true, message: 'B 再发' })).published, 'B 接着还能发');
  const g2 = await c.use('get_app', {}); ok(g2.updated && (await c.use('list_items', { place: 'feed' })).items.some(x => x.title === 'B2'), 'A 没有改动时，看现状会先更新到最新');
  const idOf = async (w, n) => (await w.use('list_items', { place: 'feed' })).items.find(x => x.title === n).id, a1 = await idOf(c, 'A1'); await c.use('save_item', { place: 'feed', id: a1, one: 'A 改的一句。' }); await c.use('publish', { confirm: true, message: 'A 改字' }); await d.use('save_item', { place: 'feed', id: a1, by: 'B 写的作者' }); await d.use('save_item', { place: 'feed', id: await idOf(d, 'B1'), position: 1 });
  const r2 = await d.use('publish', { confirm: true, message: 'B 改作者' }), l2 = await feed(), x2 = JSON.parse(fs.readFileSync(out + '/app/feed.json')).items.find(x => x.id === a1); ok(r2.published && x2.one === 'A 改的一句。' && x2.by === 'B 写的作者' && l2[0] === 'B1', '同一条两边改了不同的字段都留下，B 排的次序也在 ' + (r2.error || l2));
  /* 两台各放同一集外面的播客，说明写得不一样：合成一条 */
  { const same = { place: 'podcast', topic: '做菜', more, url: 'https://example.com/same.mp3', dur: 60 }; await c.use('get_app', {}); await c.use('save_item', { ...same, title: '同一集', one: 'A 写的' }); await d.use('save_item', { ...same, title: '同一集', one: 'B 写的' }); await c.use('publish', { confirm: true, message: 'A 同一集' }); const r = await d.use('publish', { confirm: true, message: 'B 同一集' }); await feed(); ok(r.published && JSON.parse(fs.readFileSync(out + '/episodes/shows.json')).episodes.filter(e => e.title === '同一集').length === 1, '两台放了同一集：合成一条发出去 ' + (r.error || '')); }
  /* 两台各放一集，声音文件同名 */
  await c.use('get_app', {}); const say = (w, n, hz) => { execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=5`, '-b:a', '64k', T + '/out.mp3']); return w.use('save_item', { place: 'podcast', topic: '做菜', title: n, one: '一', more, audio_file: T + '/out.mp3', script: 'A: ' + n }); };
  const s1 = await say(c, '同名一', 200), s2 = await say(c, '同名二', 400), again = await say(c, '同名二', 400); ok(s1.saved && s2.saved && s1.saved !== s2.saved && /已经有/.test(again.error), '同一个文件名放两集不同的声音，两集都在；同一集放两次会说'); await say(d, '同名三', 600);
  await c.use('publish', { confirm: true, message: 'A 两集' }); const r3 = await d.use('publish', { confirm: true, message: 'B 一集' }); await feed(); const own = JSON.parse(fs.readFileSync(out + '/episodes/index.json')).episodes.filter(e => /^同名/.test(e.title));
  ok(r3.published && own.length === 3 && new Set(own.map(e => fs.readFileSync(out + '/' + e.audio).toString('base64'))).size === 3, '两台各放同名文件，三集各有各的声音 ' + (r3.error || ''));
  /* 合不成时本机原样 */
  const state = () => git(DB, 'rev-parse', 'HEAD') + git(DB, 'status', '--porcelain') + git(DB, 'worktree', 'list').split('\n').length;
  await c.use('get_app', {}); await c.use('start_fresh', { confirm: true, name: '清空了', topics: [{ name: '新主题' }] }); await c.use('publish', { confirm: true, message: 'A 清空' }); await d.use('save_item', { ...t1, title: 'B3', url: 'https://example.com/b3' });
  const e1 = (await d.use('publish', { confirm: true, message: 'B 三' })).error, w1 = state(), e2 = (await d.use('publish', { confirm: true, message: 'B 三' })).error; ok(/新主题/.test(e1) && e1 === e2 && w1 === state() && !/\n?[ MADU]{2} /.test(git(DB, 'status', '--porcelain')) && !fs.existsSync(DB + '/.git/MERGE_HEAD'), '对面清空过：说清现有主题，本机原样，再发还是同一句：' + e1);
  await d.use('save_topic', { name: '新主题' }); for (const x of (await d.use('list_items', { place: 'feed' })).items.filter(x => x.title === 'B3')) await d.use('save_item', { place: 'feed', id: x.id, topic: '新主题' }); const r4 = await d.use('publish', { confirm: true, message: 'B 挪了主题' }); ok(r4.published && (await feed()).join() === 'B3', '照它说的挪了主题，就发得出去 ' + (r4.error || ''));
  await c.use('get_app', {}); for (const [w, dir, n] of [[c, ME, 'A'], [d, DB, 'B']]) { const F = dir + '/app/sw.js'; fs.writeFileSync(F, fs.readFileSync(F, 'utf8').replace(/^\/\*/, `/*${n} `)); if (w === c) await c.use('publish', { confirm: true, message: 'A 改程序' }); }
  await d.use('publish', { confirm: true, message: 'B 改程序' }); const w5 = state(), e5 = (await d.use('publish', { confirm: true, message: 'B 改程序' })).error; ok(/app\/sw\.js/.test(e5) && w5 === state() && !git(DB, 'status', '--porcelain') && /^\/\*B /.test(fs.readFileSync(DB + '/app/sw.js', 'utf8')), '两边改了同一行程序：说清哪个文件，本机原样'); d.end();
  /* 清单的日期比当地今天晚（跨时区的晚上）：放进去的照样看得到 */
  { const F = ME + '/app/feed.json', j = JSON.parse(fs.readFileSync(F)); j.date = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10); fs.writeFileSync(F, JSON.stringify(j)); await go('t'); await c.use('save_item', { ...base, topic: '新主题', title: '晚上放的', url: 'https://example.com/late' }); await go('t'); ok((await titles()).some(t => /晚上放的/.test(t)), '清单日期比当地今天晚，新放的也看得到'); }

  /* git 可以设几个推送地址，会全推：问本人时都要写出来 */
  git(ME, 'remote', 'set-url', '--add', '--push', 'origin', HUB); git(ME, 'remote', 'set-url', '--add', '--push', 'origin', T + '/另一处.git'); { const e = (await c.use('publish', { confirm: false, message: 'x' })).error; ok(e.includes(HUB) && e.includes('另一处.git'), '几个推送地址都写出来：' + e); } git(ME, 'config', '--unset-all', 'remote.origin.pushurl');

  /* 本机网址不外泄 */
  const get = async u => (await fetch(new URL(u, url))).status; ok(await get('/.data/feedback.jsonl') === 404 && await get('/.git/config') === 404 && await get('/..%2f..%2fetc/passwd') === 404 && await get('/a%00b.js') === 400 && await get('/app/') === 200, '本机网址打不开隐藏文件和仓库外的文件');
  /* 怪请求只回错，不把整个接口弄停 */
  for (const [m, u, h] of [['GET', '//'], ['GET', '//a:99999/'], ['GET', 'http://['], ['GET', '/%'], ['GET', '/a%00b.js'], ['POST', '/__feedback', { origin: 'null' }], ['POST', '/__feedback', { origin: 'x' }]]) await new Promise(z => { const q = require('http').request({ host: '127.0.0.1', port: new URL(url).port, method: m, path: u, headers: h || {} }, r => { r.resume(); r.on('end', z); }); q.on('error', z); q.end('p=1'); });
  ok(await get('/app/') === 200 && !(await c.use('check', {})).problems.length, '7 种怪请求之后预览和接口都照常');
  ok((await fetch(new URL('/__feedback', url), { method: 'POST', headers: { origin: 'https://evil.example' }, body: 'p={}' })).status === 403, '别的网站不能往反馈里写'); ok(!errs.length, '页面 0 个报错 ' + errs);
  await b.close(); c.end(); fs.rmSync(T, { recursive: true, force: true }); console.log(bad ? `有 ${bad} 项没过` : '全过'); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.stack); process.exit(1); });
