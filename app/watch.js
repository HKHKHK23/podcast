/* 看：只播自己放进来的和 picks.json 里挑好的视频，没有推荐，播完就停。逻辑来自 ../watch/app.js */
(() => {
'use strict';
const KEY = 'app-watch', OLD = 'hk-watch-v1';
const PAUSE_SECONDS = 10;              // 超过每日预算后，开播前停几秒
const app = document.getElementById('watch'), toastBox = document.getElementById('toast');

/* ---------- 数据 ---------- */
const fresh = () => ({ items: [], days: {}, budget: 60, got: {}, cap: 'zh' });
let canSave = true, lastRaw = null, state = fresh(), view = { name: 'home' };   // 真正的读取在最后「启动」里

function load() {
  let raw = null;
  try { raw = lastRaw = localStorage.getItem(KEY); } catch (e) { return fresh(); }
  if (!raw) return fresh();
  const d = parse(raw);
  if (!d) { try { localStorage.setItem(KEY + '-bad', raw); } catch (e) { /* 存不下就算了 */ } }
  return d || fresh();
}
const parse = raw => { try { return clean(JSON.parse(raw)); } catch (e) { return null; } };
/* 导入的内容和存下的内容走同一道检查：认不出的条目直接丢掉 */
function clean(d) {
  if (!d || !Array.isArray(d.items)) return null;
  const out = fresh(), seen = new Set();
  for (const x of d.items) {
    if (!x || !SITES[x.site] || !validId(x.site, x.vid)) continue;
    const it = { site: x.site, vid: x.vid, page: num(x.page) || 1, title: str(x.title, 300), by: str(x.by, 120),
      dur: num(x.dur), pos: num(x.pos), done: num(x.done), re: num(x.re), added: num(x.added) || Date.now(), sum: str(x.sum, 4000),
      topic: str(x.topic, 40), lang: str(x.lang, 20), sub: str(x.sub, 80), gain: str(x.gain, 200), ear: !!x.ear,
      notes: (Array.isArray(x.notes) ? x.notes : []).filter(n => n && n.text)
        .map(n => ({ t: n.t == null ? null : num(n.t), text: str(n.text, 4000), ask: !!n.ask, at: num(n.at) })) };
    if (seen.has(idOf(it))) continue;
    seen.add(idOf(it)); out.items.push(it);
  }
  for (const [k, v] of Object.entries(d.days || {})) if (/^\d{4}-\d\d-\d\d$/.test(k)) out.days[k] = num(v);
  for (const [k, v] of Object.entries(d.got || {})) out.got[k] = str(v, 60) || '1';
  if (['zh', 'en', 'off'].includes(d.cap)) out.cap = d.cap;
  if (d.budget != null) out.budget = Math.min(1440, Math.max(0, Math.round(num(d.budget))));
  return out;
}
const num = v => (Number.isFinite(+v) && +v > 0 ? +v : 0);
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const idOf = it => it.site + ':' + it.vid + ':' + it.page;
const SITES = { yt: ['YouTube', /^[\w-]{11}$/], bili: ['哔哩哔哩', /^(BV[0-9A-Za-z]{10}|av\d{1,18})$/], ted: ['TED', /^[a-z0-9_]{3,150}$/], vimeo: ['Vimeo', /^\d{5,12}$/], web: ['原网站', /^https?:\/\/[^\s"'<>]{4,900}$/] };
const validId = (site, v) => typeof v === 'string' && SITES[site][1].test(v);
/* 两个标签页同时开着：以上次读写的内容为底，只把别的标签页改过的并进来，自己没存的改动留着。
   条目对象保持原来那个，正开着的页面手里拿的就不会过期。 */
function pull() {
  let raw = null; try { raw = localStorage.getItem(KEY); } catch (e) { return false; }
  if (raw === null || raw === lastRaw) return false;
  const theirs = parse(raw), base = parse(lastRaw) || fresh(); lastRaw = raw;
  if (!theirs) return false;
  const ids = d => d.items.map(idOf), index = d => new Map(d.items.map(i => [idOf(i), i]));
  const B = index(base), M = index(state), T = index(theirs), order = ids(state), moved = order.join() !== ids(base).join();
  const key = n => n.at + '|' + n.t + '|' + n.text;
  let items = [];
  for (const [id, t] of T) {
    const m = M.get(id), b = B.get(id);
    if (!m) { if (!b) items.push(t); continue; }
    for (const k of Object.keys(t)) if (k !== 'notes' && (b ? m[k] === b[k] : !m[k])) m[k] = t[k];
    const was = new Set((b ? b.notes : []).map(key)), mine = new Map(m.notes.map(n => [key(n), n])), there = new Set(t.notes.map(key));
    m.notes = t.notes.filter(n => mine.has(key(n)) || !was.has(key(n))).map(n => mine.get(key(n)) || n).concat(m.notes.filter(n => !there.has(key(n)) && !was.has(key(n))));
    sortNotes(m); items.push(m);
  }
  for (const [id, m] of M) if (!T.has(id)) { if (view.it === m) items.unshift(m); else if (!B.has(id)) items.push(m); }
  if (moved) { const at = i => { const n = order.indexOf(idOf(i)); return n < 0 ? 1e9 : n; }; items.sort((x, y) => at(x) - at(y)); }
  for (const [k, v] of Object.entries(theirs.days)) state.days[k] = v + Math.max(0, (state.days[k] || 0) - (base.days[k] || 0));
  for (const k of ['budget', 'cap']) if (state[k] === base[k]) state[k] = theirs[k];
  Object.assign(state.got, theirs.got);
  state.items = items;
  return true;
}
function save() {
  pull();
  try { const raw = JSON.stringify(state); localStorage.setItem(KEY, raw); lastRaw = raw; canSave = true; }
  catch (e) { if (canSave) toast('这台设备存不下新内容了，请先备份'); canSave = false; }
}
const queue = () => state.items.filter(i => !i.done);
const seen = () => state.items.filter(i => i.done).sort((a, b) => b.done - a.done);
const find = id => state.items.find(i => idOf(i) === id);
const dayKey = (d = new Date()) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const todaySec = () => state.days[dayKey()] || 0;
const mins = s => (s > 0 && s < 60 ? '不到 1 分钟' : Math.round(s / 60) + ' 分钟');
function clock(s) {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0');
  return h ? h + ':' + String(m).padStart(2, '0') + ':' + x : m + ':' + x;
}
function parseClock(v) {
  const p = v.trim().replace(/：/g, ':').split(':');
  if (!p.length || p.length > 3 || p.some(x => !/^\d{1,5}$/.test(x))) return null;
  return p.reduce((a, b) => a * 60 + +b, 0);
}

/* ---------- 识别链接 ---------- */
function parseLinks(text) {
  const found = [], bad = [];
  let short = null, share = '';
  for (const one of text.split(/\n+/)) {
    const line = one.replace(/(^|[\s，。】：:])((?:(?:www|m|music|player)\.)?(?:youtube(?:-nocookie)?\.com|youtu\.be|bilibili\.com|b23\.tv|bili2233\.cn)\/)/gi, '$1https://$2');
    share = (line.match(/【(.+)】/) || [])[1] || share;      // 分享文字可能单独占一行，标题留给下一行的链接
    const urls = line.match(/https?:\/\/[^\s【】<>"'，。）]+/g) || [];
    const bare = line.replace(/https?:\/\/\S+/g, ' ').match(/\b(BV[0-9A-Za-z]{10})\b/);
    let hit = 0;
    for (const u of urls) {
      const r = parseUrl(u);
      if (!r) continue;
      if (r.many) { const m = parseLinks(r.many); found.push(...m.found); bad.push(...m.bad); hit++; continue; }
      if (r.short) short = u;
      if (r.site !== 'yt') r.title = share.replace(/-哔哩哔哩$/, '') || (r.site === 'ted' ? r.vid.replace(/_/g, ' ') : r.site === 'web' ? one.replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) : '');
      found.push(r); hit++;
    }
    if (!hit && bare) { found.push({ site: 'bili', vid: bare[1], page: 1, pos: 0, title: share }); hit++; }
    if (hit) share = '';
    else if (one.trim()) bad.push({ text: one.trim(), url: urls.length > 0 });
  }
  /* 已经认出链接时，旁边的纯文字是分享语，不用报错 */
  return { found, bad: bad.filter(b => b.url || !(found.length || short)).map(b => b.text), short };
}
function parseUrl(u) {
  let x; try { x = new URL(u); } catch (e) { return null; }
  const h = x.hostname.replace(/^(www|m|music)\./, ''), p = x.pathname;
  if (h === 'youtu.be' || h === 'youtube.com' || h === 'youtube-nocookie.com') {
    const v = h === 'youtu.be' ? p.slice(1, 12) : x.searchParams.get('v') || (p.match(/^\/(?:embed|shorts|live|v)\/([\w-]{11})/) || [])[1];
    if (!validId('yt', v)) return { site: 'web', vid: u, page: 1, pos: 0, title: '' };
    return { site: 'yt', vid: v, page: 1, pos: secs(x.searchParams.get('t') || x.searchParams.get('start')), title: '' };
  }
  if (h + p === location.host.replace(/^(www|m|music)\./, '') + p && x.hash.startsWith('#add=')) { try { return { many: decodeURIComponent(x.hash.slice(5)) }; } catch (e) { return null; } }
  const web = { site: 'web', vid: u, page: 1, pos: 0, title: '' };
  if (h === 'ted.com' || h === 'embed.ted.com') {
    const v = (p.match(/\/talks\/(?:lang\/[\w-]+\/)?([a-z0-9_]+)/) || [])[1];
    return validId('ted', v) ? { site: 'ted', vid: v, page: 1, pos: 0, title: '' } : web;
  }
  if (h === 'vimeo.com' || h === 'player.vimeo.com') {
    const v = (p.match(/^\/(?:video\/|channels\/[\w-]+\/)?(\d{5,12})\/?$/) || [])[1];
    return v ? { site: 'vimeo', vid: v, page: 1, pos: 0, title: '' } : web;
  }
  if (h === 'b23.tv' || h === 'bili2233.cn') return { ...web, short: true };
  if (h === 'bilibili.com' || h === 'player.bilibili.com') {
    const v = (p.match(/\/video\/(BV[0-9A-Za-z]{10}|av\d+)/) || [])[1] || x.searchParams.get('bvid');
    if (!validId('bili', v)) return web;
    return { site: 'bili', vid: v, page: num(x.searchParams.get('p')) || 1, pos: num(x.searchParams.get('t')), title: '' };
  }
  return validId('web', u) ? web : null;
}
function secs(v) {
  if (!v) return 0;
  if (/^\d+s?$/.test(v)) return parseInt(v, 10);
  const m = v.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
}
function pageUrl(it, t) {
  t = Math.floor(t || 0);
  if (it.site === 'web') return it.vid;
  if (it.site === 'ted') return 'https://www.ted.com/talks/' + it.vid + (it.lang === '中文' ? '' : '?language=zh-cn');
  if (it.site === 'vimeo') return 'https://vimeo.com/' + it.vid + (t ? '#t=' + t + 's' : '');
  if (it.site === 'yt') return 'https://www.youtube.com/watch?v=' + it.vid + (t ? '&t=' + t + 's' : '');
  const q = [it.page > 1 ? 'p=' + it.page : '', t ? 't=' + t : ''].filter(Boolean).join('&');
  return 'https://www.bilibili.com/video/' + it.vid + (q ? '?' + q : '');
}
const siteName = it => { if (it.site !== 'web') return SITES[it.site][0]; try { return new URL(it.vid).hostname.replace(/^www\./, ''); } catch (e) { return SITES.web[0]; } };
const nameOf = it => it.title || siteName(it) + (it.site === 'web' ? ' 的链接' : ' 视频 ' + it.vid);
const blank = f => ({ site: f.site, vid: f.vid, page: f.page || 1, title: f.title || '', by: '', dur: 0, pos: f.pos || 0, done: 0, re: 0, added: Date.now(), sum: '', topic: '', lang: '', sub: '', gain: '', ear: false, notes: [] });

const again = (it, pos) => { it.done = 0; it.re = Date.now(); it.pos = pos; };      // 放回片单
function addText(text) {
  const { found, bad, short } = parseLinks(text);
  let added = 0, back = 0, dup = 0;
  for (const f of found) {
    const old = find(idOf(f));
    if (old && !old.done) { dup++; continue; }
    if (old) {                             // 看过的再加一次：回到片单，笔记还在
      again(old, f.pos); state.items = state.items.filter(i => i !== old).concat(old); back++; continue;
    }
    const it = blank(f);
    state.items.push(it); added++; fillTitle(it);
  }
  save();
  const parts = [];
  if (added) parts.push('加了 ' + added + ' 条');
  if (back) parts.push(back + ' 条以前看过，已放回片单');
  if (dup) parts.push(dup + ' 条已经在片单里');
  if (bad.length) parts.push('没认出「' + bad[0].slice(0, 30) + '」，要完整的视频链接');
  return { ok: added + back, text: parts.join('；'), short, left: bad.join('\n') };
}
/* 旧片单页（只看片单）：那边新加的、改过的并进来，只读不写。在这边移出过的不会再回来 */
function fromOld() {
  let d = null; try { d = parse(localStorage.getItem(OLD)); } catch (e) { return; }
  if (!d) return;
  const fresh1 = !Object.keys(state.got).some(k => k.startsWith('old|'));
  const come = d.items.filter(x => { const k = 'old|' + idOf(x), v = [x.done, x.re, x.notes.length, Math.floor(x.pos / 30), x.sum.length].join(); if (state.got[k] === v) return false; const first = !state.got[k]; state.got[k] = v; return first || find(idOf(x)); });
  if (fresh1) { state.budget = d.budget; state.got['old|'] = '1'; }
  merge({ items: come, days: d.days });
}
/* 挑好的片子：写在 picks.json，每台设备打开就有。每条只进来一次 */
async function fromPicks() {
  try {
    const r = await fetch('picks.json', { cache: 'no-store' }); if (!r.ok) return;
    let n = 0; pull();
    for (const p of (await r.json()).items) {
      const f = parseLinks(p.url).found[0]; if (!f) continue;
      const id = idOf(f), k = 'pick|' + id; let it = find(id);
      if (!it && !state.got[k]) { it = blank(f); state.items.push(it); n++; }
      state.got[k] = '1'; if (!it) continue;
      for (const a of ['title', 'by', 'topic', 'lang', 'sub', 'gain']) if (p[a]) it[a] = str(p[a], 300);
      it.ear = !!p.ear; it.dur = it.dur || num(p.dur);
    }
    save(); if (view.name === 'home' && !(document.activeElement || {}).matches?.('#watch input,#watch textarea')) home();
  } catch (e) { /* 没网就用已经存下的 */ }
}
async function fillTitle(it) {
  if (it.site !== 'yt' || it.title) return;
  try {
    const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(pageUrl(it)), { credentials: 'omit' });
    if (!r.ok) return;
    const d = await r.json(), now = find(idOf(it));
    if (!now || now.title) return;
    now.title = str(d.title, 300); now.by = str(d.author_name, 120); save();
    if (view.name === 'home') home();
  } catch (e) { /* 没网时先用编号当名字，打开时会再补 */ }
}

/* ---------- 小工具 ---------- */
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter(k => k != null && k !== false));
  return e;
}
const btn = (label, cls, fn, more) => h('button', { type: 'button', class: cls, onclick: fn, ...more }, label);
const out = (label, url) => h('a', { href: url, target: '_blank', rel: 'noopener' }, label);
function pic(it, tag, more) {
  const box = h(tag || 'div', { class: 'pic', ...more }, it.dur ? long(it.dur) : siteName(it));   // 没有封面图的，写时长
  if (it.site === 'yt') {
    const img = h('img', { alt: '', loading: 'lazy', src: 'https://i.ytimg.com/vi/' + it.vid + '/hqdefault.jpg', onerror: () => img.remove() });
    box.append(img);
  }
  return box;
}
let toastTimer;
function toast(text, label, fn) {
  clearTimeout(toastTimer);
  toastBox.replaceChildren(h('span', null, text), label ? btn(label, '', () => { toastBox.hidden = true; fn(); }) : '');
  toastBox.hidden = false;
  toastTimer = setTimeout(() => { toastBox.hidden = true; }, label ? 8000 : 4000);
}
async function copy(text, ok) {
  try { await navigator.clipboard.writeText(text); toast(ok); return true; }
  catch (e) {
    const t = h('textarea', { style: 'position:fixed;top:0;left:-999px' }); t.value = text;
    document.body.append(t); t.select();
    const good = document.execCommand('copy'); t.remove();
    toast(good ? ok : '没复制成功，请手动选中文字复制'); return good;
  }
}
function show(name, ...nodes) {
  document.body.className = name === 'home' ? '' : 'deep' + (name === 'watch' ? ' watching' : '');
  app.className = name === 'home' ? '' : 'deep-in';
  app.replaceChildren(...nodes); if (view.name !== name) scrollTo(0, 0);
}
const enter = () => App.nav.enter(() => { stopPlayer(); home(); });
const leave = () => { stopPlayer(); home(); App.nav.leave(); };
function dayLine() {
  const over = state.budget && todaySec() >= state.budget * 60;
  return h('p', { class: 'sub', id: 'day' }, '今天看了' + (todaySec() > 0 && todaySec() < 60 ? '' : ' ') + mins(todaySec()) + (state.budget ? (over ? '，已到上限 ' : '，上限 ') + state.budget + ' 分钟' : ''));
}
const long = s => s >= 3600 ? Math.floor(s / 3600) + ' 小时 ' + Math.round(s % 3600 / 60) + ' 分钟' : Math.max(1, Math.round(s / 60)) + ' 分钟';
const progress = it => [it.ear && '只听就够', it.dur && long(it.dur), it.lang, it.sub, it.by || siteName(it), it.pos > 5 && !it.done && '看到 ' + clock(it.pos), it.notes.length && it.notes.length + ' 条笔记'].filter(Boolean).join(' · ');

/* ---------- 首页 ---------- */
let draft = '', said = null, openBox = {};
function home() {
  const q = queue(), first = q[0], old = seen(), typing = document.activeElement && document.activeElement.id === 'paste';
  const input = h('textarea', { id: 'paste', rows: 1, 'aria-label': '视频链接', placeholder: '粘贴视频链接，哪个网站都行', oninput: e => { draft = e.target.value; },
    onkeydown: e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); add(); } } });
  input.value = draft;
  const add = () => {
    if (!draft.trim()) { input.focus(); return; }
    const r = addText(draft); draft = r.left; said = r; home();
  };
  const hero = h('header', { class: 'hall' }, h('div', { class: 'wrap' }, first ? h('div', { class: 'lead' + (first.site === 'yt' ? '' : ' plain') },
      first.site === 'yt' && pic(first, 'button', { type: 'button', onclick: () => start(first), 'aria-label': '播放 ' + nameOf(first) }),
      h('div', null, h('h1', null, nameOf(first)), h('p', { class: 'sub' }, progress(first)), first.gain && h('p', { class: 'gain' }, first.gain),
        h('div', { class: 'acts' }, btn(first.pos > 5 ? '接着看' : '开始看', 'go', () => start(first)),
          q.length > 1 && btn('换一条', 'text', () => { state.items = state.items.filter(i => i !== first).concat(first); save(); home(); }),
          btn('移出', 'text', () => removeItem(first)))))
      : h('div', { class: 'end' }, h('h1', null, '没有要看的了'), h('p', { class: 'sub' }, '想看什么，把链接贴在下面。'))));
  const rest = q.slice(1), topics = [...new Set(rest.map(i => i.topic))].sort((a, b) => !a - !b);

  const sayBox = said && (said.text || said.short) ? h('p', { class: 'say', role: 'status' }, said.text,
    said.short && ' 这是短链接，只能点开去原网站看。想在这里播，请点开后复制地址栏里的完整链接。') : null;
  const body = h('main', { class: 'wrap' },
    topics.map(t => h('section', null, h('h2', { class: 'grp' }, t || '自己加的', h('span', null, rest.filter(i => i.topic === t).length + ' 条')), h('ul', null, rest.filter(i => i.topic === t).map(row)))),
    h('section', { class: 'sec' }, h('div', { class: 'add' }, input, btn('加入', 'solid', add)), sayBox),
    h('div', { class: 'sec' },
      old.length > 0 && box('old', '看过的 ' + old.length + ' 条', h('ul', null, old.slice(0, view.all ? undefined : 30).map(oldRow)),
        old.length > 30 && !view.all && btn('显示全部', 'text', () => { view.all = true; home(); })),
      box('set', '今天看了多少，每天的上限', dayLine(), h('p', null, '到了上限不会锁住，只是开播前先停 ' + PAUSE_SECONDS + ' 秒，让你再想一下。填 0 就不提醒。'), budgetRow()),
      box('move', '搬到另一台设备', h('p', null, '记录只存在这个浏览器里。在这边复制，到另一台设备的这个页面粘贴，两边会合在一起。旧的「只看片单」里复制的内容也能贴进来。'), moveRow()),
      box('mark', '电脑上一键加入', h('p', null, '把下面这个按钮拖到浏览器的书签栏。看到想看的视频时点一下它，就会加进来，标题也会带上。'), markRow())));
  show('home', hero, body);
  view = { name: 'home', all: view.all };
  if (typing) { input.focus(); input.setSelectionRange(draft.length, draft.length); }
}
function box(id, title, ...kids) {
  return h('details', { open: openBox[id], ontoggle: e => { openBox[id] = e.target.open; } }, h('summary', null, title), ...kids);
}
function row(it) {
  return h('li', { class: 'row' }, pic(it, 'button', { type: 'button', onclick: () => start(it), 'aria-label': '播放 ' + nameOf(it) }),
    btn([h('strong', null, nameOf(it)), h('small', null, progress(it))], 'name', () => start(it)),
    h('div', { class: 'acts' }, btn('排到最前', 'text', () => { state.items = [it, ...state.items.filter(i => i !== it)]; save(); home(); scrollTo(0, 0); }),
      btn('移出', 'text', () => removeItem(it))));
}
function oldRow(it) {
  const d = new Date(it.done);
  return h('li', { class: 'row' }, pic(it, 'button', { type: 'button', onclick: () => notesView(it), 'aria-label': '看笔记 ' + nameOf(it) }),
    btn([h('strong', null, nameOf(it)), h('small', null, (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日看完' + (it.notes.length ? ' · ' + it.notes.length + ' 条笔记' : '') + (it.sum ? ' · ' + it.sum.slice(0, 60) : ''))], 'name', () => notesView(it)),
    h('div', { class: 'acts' }, btn('再看', 'text', () => { again(it, 0); state.items = [it, ...state.items.filter(i => i !== it)]; save(); home(); scrollTo(0, 0); }),
      btn('删除', 'text', () => removeItem(it))));
}
function removeItem(it) {
  const at = state.items.indexOf(it);
  state.items.splice(at, 1); save(); home();
  toast('已移出「' + nameOf(it).slice(0, 16) + '」', '撤销', () => { if (!find(idOf(it))) state.items.splice(at, 0, it); save(); if (view.name === 'home') home(); });
}
function budgetRow() {
  const i = h('input', { type: 'number', min: 0, max: 1440, inputmode: 'numeric', 'aria-label': '每天最多看几分钟', id: 'budget' }); i.value = state.budget;
  return h('div', { class: 'pos' }, i, '分钟', btn('保存', 'chip', () => {
    const v = i.value.trim();
    if (!/^\d+$/.test(v) || +v > 1440) { toast('请填 0 到 1440 之间的整数'); return; }
    state.budget = +v; save(); home(); toast(+v ? '每天上限改成 ' + v + ' 分钟' : '已关掉上限提醒');
  }));
}
function moveRow() {
  const i = h('textarea', { rows: 3, id: 'import', placeholder: '把另一台设备复制的内容粘贴到这里', 'aria-label': '备份内容' });
  return h('div', { class: 'write' }, h('div', { class: 'pos' }, btn('复制全部内容', 'chip', () => copy(JSON.stringify({ app: 1, watch: state, listen: App.listen.dump() }), '已复制，视频和播客记录都在里面'))), i,
    h('div', { class: 'pos' }, btn('合并进来', 'chip', () => {
      let d = null, pods = null; try { const j = JSON.parse(i.value); d = clean(j.watch || j); pods = j.listen; } catch (e) { /* 下面统一提示 */ }
      if (!d) { toast('这段内容不是从这个页面复制的，没有改动'); return; }
      const n = merge(d); save(); if (pods && typeof pods === 'object') App.listen.merge(pods); home(); toast('合并好了，新增 ' + n + ' 条视频');
    })));
}
function merge(d) {
  let n = 0;
  for (const x of d.items) {
    const o = find(idOf(x));
    if (!o) { state.items.push(x); n++; continue; }
    for (const k of x.notes) if (!o.notes.some(m => m.t === k.t && m.text === k.text)) o.notes.push(k);
    sortNotes(o); o.title = o.title || x.title; o.by = o.by || x.by; o.dur = o.dur || x.dur; o.sum = o.sum || x.sum; for (const k of ['topic', 'lang', 'sub', 'gain', 'ear']) o[k] = o[k] || x[k];
    const a = Math.max(o.done, o.re), b = Math.max(x.done, x.re), done = Math.max(o.done, x.done), re = Math.max(o.re, x.re);
    o.pos = a === b ? Math.max(o.pos, x.pos) : a > b ? o.pos : x.pos;      // 「看完」和「再看」谁后点听谁的
    o.done = done > re ? done : 0; o.re = re;
  }
  for (const [k, v] of Object.entries(d.days)) state.days[k] = Math.max(state.days[k] || 0, v);
  return n;
}
function markRow() {
  const base = location.origin + location.pathname;
  const js = "javascript:(()=>{const t=document.title.replace(/_哔哩哔哩.*$/,'');open('" + base + "#add='+encodeURIComponent((/youtu/.test(location.host)?'':'【'+t+'】 ')+location.href))})()";
  return h('p', null, h('a', { class: 'mark', href: js, onclick: e => { e.preventDefault(); toast('要拖到书签栏才能用'); } }, '加进片单'));
}

/* ---------- 开播前 ---------- */
function start(it) {
  if (state.budget && todaySec() >= state.budget * 60) return gate(it);
  watch(it);
}
function gate(it) {
  enter();
  let left = PAUSE_SECONDS;
  const yes = btn('', 'text', () => { clearInterval(tick); watch(it); }, { disabled: true });
  const label = () => { yes.textContent = left > 0 ? '还是要看（' + left + '）' : '还是要看'; yes.disabled = left > 0; };
  label();
  const tick = setInterval(() => { if (!yes.isConnected) return clearInterval(tick); left--; label(); if (left <= 0) clearInterval(tick); }, 1000);
  show('gate', h('header', { class: 'hall' }, h('div', { class: 'wrap' }, 
    h('div', { class: 'end' }, h('h1', null, '今天已经看了 ' + mins(todaySec())), h('p', { class: 'sub' }, '你给自己定的上限是 ' + state.budget + ' 分钟。「' + nameOf(it) + '」会留在片单里，明天再看也行。'),
      h('div', { class: 'acts' }, btn('先不看了', 'go', () => { clearInterval(tick); leave(); }), yes)))));
  view = { name: 'gate' };
}

/* ---------- 播放 ---------- */
let cueTimer = null, player = null, meter = null, ytReady = null;
function loadYT() {
  if (window.YT && YT.Player) return Promise.resolve();
  return ytReady || (ytReady = new Promise((res, rej) => {
    window.onYouTubeIframeAPIReady = () => res();
    const s = h('script', { src: 'https://www.youtube.com/iframe_api', onerror: () => { ytReady = null; s.remove(); rej(new Error('net')); } });
    document.head.append(s);
  }));
}
function stopPlayer() {
  clearInterval(meter); meter = null;
  if (player) { try { if (player.destroy) player.destroy(); } catch (e) { /* 已经关掉了 */ } }
  player = null; clearInterval(cueTimer); save();
}
/* 放广告时 getPlayerState() 是 -1，getCurrentTime() 给的是广告的时间，不能用（12-22 实测） */
const ytTime = it => { try { return player.getPlayerState() > 0 ? player.getCurrentTime() || 0 : it.pos; } catch (e) { return it.pos; } };
const ytPlaying = () => { try { return !!player && player.getPlayerState && player.getPlayerState() === 1; } catch (e) { return false; } };

function watch(it) {
  stopPlayer(); App.pauseAudio(); enter();
  const here = find(idOf(it)); if (here) it = here; else state.items.unshift(it);      // 停在别的页面时，另一个标签页可能已经把它移出
  const token = {}; view = { name: 'opening' };
  const yt = it.site === 'yt';
  const stage = h('div', { class: 'stage' });
  const title = h('h1', null, nameOf(it));
  const list = h('ul');
  const finish = () => { if (view.token !== token) return; stopPlayer(); it.done = Date.now(); save(); ended(it); };
  const fail = msg => { stage.replaceChildren(h('div', { class: 'card' }, h('div', null, msg), out('去 ' + siteName(it) + ' 看', pageUrl(it, it.pos)))); };

  /* 记笔记：点进输入框就记住当时的时间并暂停，记完接着放 */
  let at = null, resume = false;
  const text = h('textarea', { id: 'note', 'aria-label': '笔记', placeholder: yt ? '记一句，或写下想问的。点进来会自动暂停' : '记一句，或写下想问的',
    oninput: () => keepDraft(text.value.trim() ? { id: idOf(it), text: text.value, at } : null),
    onfocus: () => { if (!yt || resume) return; if (at === null) at = ytTime(it); resume = ytPlaying(); if (resume) player.pauseVideo(); },
    onblur: () => { if (!text.value.trim()) go(); },
    onkeydown: e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); put(false); } } });
  const kept = readDraft(); if (kept && kept.id === idOf(it)) { text.value = str(kept.text, 4000); at = kept.at == null ? null : num(kept.at); }
  const go = () => { if (resume && view.token === token && player && player.playVideo) player.playVideo(); at = null; resume = false; };
  const put = ask => {
    const v = text.value.trim(); if (!v) { text.focus(); return; }
    if (!yt) { const s = parseClock(where.value); if (s !== null) it.pos = s; }
    it.notes.push({ t: yt ? Math.floor(at === null ? ytTime(it) : at) : (it.pos || null), text: v, ask, at: Date.now() });
    sortNotes(it); save(); text.value = ''; keepDraft(null); text.blur(); go(); draw();
  };
  const draw = () => {
    list.replaceChildren(...it.notes.map(n => noteRow(it, n, draw, yt ? t => { if (player && player.seekTo) { player.seekTo(t, true); player.playVideo(); scrollTo({ top: 0, behavior: 'smooth' }); } } : null)));
    copyBtn.hidden = !it.notes.length;
  };
  const copyBtn = btn('复制去问 AI', 'chip', () => copy(askText(it), '已复制，粘贴到 Gemini 或 Claude 就能问'));

  const where = h('input', { type: 'text', inputmode: 'text', placeholder: '12:30', 'aria-label': '看到几分几秒', id: 'where' }); where.value = it.pos ? clock(it.pos) : '';
  const biliRow = !yt && h('div', { class: 'pos' }, h('label', { for: 'where' }, '看到'), where, btn('记住位置', 'chip', () => {
    const s = parseClock(where.value); if (s === null) { toast('写成 12:30 这样'); return; }
    it.pos = s; save(); toast('下次从 ' + clock(s) + ' 开始');
  }), h('small', { class: 'hint' }, siteName(it) + '不告诉网页播到哪了，要手动记。'));

  /* 字幕：YouTube 自带中文就用自带的，只有英文就请它翻成中文（播放器里的翻译功能，官方没写进文档，可能失效） */
  const cueBox = h('div', { class: 'cue', hidden: true, 'aria-live': 'off' }), capSay = h('span', { class: 'hint' });
  const caps = yt && it.lang !== '中文' && h('section', { class: 'sec caps' }, h('span', null, '字幕'),
    [['zh', '中文'], ['en', '英文'], ['off', '关']].map(([k, t]) => btn(t, 'chip', e => { state.cap = k; save(); for (const b of caps.querySelectorAll('.chip')) b.setAttribute('aria-pressed', b === e.currentTarget); setCap(); }, { 'aria-pressed': String(state.cap === k) })),
    subFile(it, () => runCue(it, cueBox, setCap)), capSay);
  function setCap() {
    if (!caps || !player || !player.getOption) return;
    const own = !cueBox.hidden || !!readSub(it), want = own && state.cap === 'zh' ? 'en' : state.cap; cueBox.hidden = !readSub(it) || state.cap !== 'zh';
    let list = []; try { list = player.getOption('captions', 'tracklist') || []; } catch (e) { return; }
    const by = re => list.find(t => re.test(t.languageCode)), zh = by(/^zh-?(Hans|CN)?$/i) || by(/^zh/i), en = by(/^en/i) || list[0];
    let track = {}, say = '';
    if (want === 'zh' && zh) { track = { languageCode: zh.languageCode }; say = '用的是作者配的中文字幕。'; }
    else if (want === 'zh' && en) { track = { languageCode: en.languageCode, translationLanguage: { languageCode: 'zh-Hans', languageName: '中文（简体）' } }; say = '这条没有中文字幕，已请 YouTube 机器翻译。画面上没出来的话，点画面里的齿轮，选「字幕」「自动翻译」「中文」。'; }
    else if (want === 'en' && en) { track = { languageCode: en.languageCode }; if (own && state.cap === 'zh') say = '画面里是英文，下面是你加的中文。'; }
    else if (want !== 'off') say = list.length ? '' : '还没读到字幕。播起来几秒后仍没有，就是这条没配字幕。';
    try { player.setOption('captions', 'track', track); } catch (e) { say = '这次没能切换，请点画面里的齿轮选字幕。'; }
    capSay.textContent = say;
  }

  show('watch', h('header', { class: 'hall' }, h('div', { class: 'wrap' }, btn('‹ 返回', 'text', leave), stage, cueBox,
    h('div', { class: 'now' }, title, btn('看完了', 'chip', finish)), h('p', { class: 'sub' }, progress(it)))),
    h('main', { class: 'wrap' }, caps,
      h('section', { class: 'write sec' }, biliRow, text,
        h('div', { class: 'pos' }, btn('记下', 'solid', () => put(false)), btn('记成问题', 'chip', () => put(true)), copyBtn)),
      h('section', { class: 'sec' }, list), h('p', { class: 'sec' }, out('在 ' + siteName(it) + ' 打开', pageUrl(it)))));
  view = { name: 'watch', token, it, draw };
  draw();

  let last = Date.now(), n = 0;
  meter = setInterval(() => {
    const now = Date.now(), gap = Math.min(3, (now - last) / 1000); last = now;
    const on = yt ? ytPlaying() : document.visibilityState === 'visible' && it.site !== 'web';
    if (!on) return;
    state.days[dayKey()] = todaySec() + gap;
    if (yt) { const t = ytTime(it); if (t > 0) it.pos = t; }
    if (++n % 5 === 0) { save(); const d = document.getElementById('day'); if (d) d.replaceWith(dayLine()); }
  }, 1000);

  if (it.site === 'web') {
    stage.replaceChildren(h('div', { class: 'card' }, h('div', null, siteName(it) + ' 不能放在这里播，点开去原网站看，看完回来点「看完了」。'), h('a', { class: 'go', href: it.vid, target: '_blank', rel: 'noopener' }, '去看')));
    return;
  }
  if (it.site === 'ted' || it.site === 'vimeo') {
    const zh = it.lang === '中文' ? '' : 'lang/zh-cn/';
    stage.append(h('iframe', { src: it.site === 'ted' ? 'https://embed.ted.com/talks/' + zh + it.vid : 'https://player.vimeo.com/video/' + it.vid + '?texttrack=zh' + (it.pos ? '#t=' + Math.floor(it.pos) + 's' : ''), allow: 'autoplay; fullscreen; encrypted-media; picture-in-picture', allowfullscreen: true, title: nameOf(it) }));
    return;
  }
  if (!yt) {
    const q = new URLSearchParams({ [it.vid.startsWith('av') ? 'aid' : 'bvid']: it.vid.replace(/^av/, ''), p: it.page, autoplay: 0, danmaku: 0, high_quality: 1 });
    if (it.pos) q.set('t', Math.floor(it.pos));
    stage.append(h('iframe', { src: 'https://player.bilibili.com/player.html?' + q, allow: 'fullscreen; encrypted-media; picture-in-picture', allowfullscreen: true, title: nameOf(it) }));
    return;
  }
  let capDone = false; runCue(it, cueBox, setCap);
  const slot = h('div'); stage.append(slot);
  loadYT().then(() => {
    if (view.token !== token) return;
    const resumeAt = it.dur && it.pos > it.dur - 5 ? 0 : Math.floor(it.pos);
    player = new YT.Player(slot, { width: '100%', height: '100%', videoId: it.vid,
      playerVars: { rel: 0, playsinline: 1, autoplay: 1, start: resumeAt, origin: location.origin, hl: 'zh-CN',
        ...(caps && state.cap !== 'off' ? { cc_load_policy: 1, cc_lang_pref: state.cap === 'zh' ? 'zh-Hans' : 'en' } : {}) },
      events: {
        onReady: e => {
          if (view.token !== token) return;
          const d = e.target.getVideoData ? e.target.getVideoData() : {};
          it.dur = Math.round(e.target.getDuration() || it.dur);
          if (!it.title && d.title) { it.title = str(d.title, 300); title.textContent = it.title; }
          save();
        },
        onApiChange: () => { if (view.token === token && !capDone) { capDone = true; setCap(); } },
        onStateChange: e => { if (e.data === 1) App.pauseAudio(); if (e.data === 0) finish(); else if (e.data === 1 && !it.dur) it.dur = Math.round(e.target.getDuration() || 0); },
        onError: e => {
          if (view.token !== token) return;
          stopPlayer();
          fail(e.data === 100 ? '这条视频已被删除，或设成了私享。' : e.data === 101 || e.data === 150 ? '作者不允许在别的网页里播放这条。' : 'YouTube 没能播放这条（代码 ' + e.data + '）。');
        } } });
  }).catch(() => { if (view.token === token) fail('连不上 YouTube，请检查网络后再试。'); });
}
/* 自己的字幕文件（.srt / .vtt）：只存在这台设备，跟着时间显示在画面下面 */
const subKey = it => 'app-sub-' + idOf(it);
const readSub = it => { try { return localStorage.getItem(subKey(it)); } catch (e) { return null; } };
function parseSub(raw) {
  const cues = [], time = /(?:(\d+):)?(\d\d):(\d\d)[.,](\d{3})/, at = m => (+m[1] || 0) * 3600 + +m[2] * 60 + +m[3] + m[4] / 1000;
  for (const b of raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    const L = b.split('\n'), i = L.findIndex(x => x.includes('-->')); if (i < 0) continue;
    const [a, z] = L[i].split('-->').map(x => x.match(time)), text = L.slice(i + 1).join('\n').replace(/<[^>]+>|\{\\[^}]*\}/g, '').trim();
    if (a && z && text) cues.push([at(a), at(z), text]);
  }
  return cues.sort((x, y) => x[0] - y[0]);
}
function subFile(it, done) {
  const f = h('input', { type: 'file', accept: '.srt,.vtt,text/vtt,text/plain', hidden: true, onchange: async () => {
    const x = f.files[0]; if (!x) return;
    const t = await x.text(); if (!parseSub(t).length) { toast('这个文件里没读到字幕，要 .srt 或 .vtt'); return; }
    try { localStorage.setItem(subKey(it), t); } catch (e) { toast('这台设备存不下了'); return; }
    done(); toast('字幕加好了');
  } });
  return h('span', null, f, btn('用自己的字幕文件', 'text', () => f.click()));
}
function runCue(it, box, set) {
  clearInterval(cueTimer); const raw = readSub(it); if (!raw) return;
  const cues = parseSub(raw); box.hidden = state.cap !== 'zh';
  cueTimer = setInterval(() => { const t = ytTime(it), c = cues.find(c => t >= c[0] && t < c[1]), v = c ? c[2] : ''; if (box.textContent !== v) box.textContent = v; }, 200);
  set();
}
/* 还没点「记下」的那句，刷新后还在 */
function keepDraft(d) { try { if (d) localStorage.setItem(KEY + '-draft', JSON.stringify(d)); else localStorage.removeItem(KEY + '-draft'); } catch (e) { /* 存不下就算了 */ } }
function readDraft() { try { return JSON.parse(localStorage.getItem(KEY + '-draft')); } catch (e) { return null; } }
const sortNotes = it => it.notes.sort((a, b) => (a.t == null ? 1e9 : a.t) - (b.t == null ? 1e9 : b.t) || a.at - b.at);
function noteRow(it, n, redraw, seek) {
  const t = n.t == null ? '' : clock(n.t);
  return h('li', { class: 'note' }, seek && t ? btn(t, 't', () => seek(n.t), { 'aria-label': '跳到 ' + t }) : t ? h('a', { class: 't', href: pageUrl(it, n.t), target: '_blank', rel: 'noopener' }, t) : h('span'),
    h('p', null, n.ask && h('span', { class: 'ask' }, '问题：'), n.text),
    btn('删除', 'text', () => { const i = it.notes.indexOf(n); if (i < 0) return redraw(); it.notes.splice(i, 1); save(); redraw(); toast('已删除这条笔记', '撤销', () => { it.notes.splice(i, 0, n); save(); redraw(); }); }));
}
function askText(it) {
  const line = n => '- ' + (n.t == null ? '' : '[' + clock(n.t) + '] ') + n.text;
  const asks = it.notes.filter(n => n.ask), rest = it.notes.filter(n => !n.ask);
  return ['我在看这条视频：' + nameOf(it), pageUrl(it), '',
    asks.length ? '请回答下面的问题，先看我标的时间点前后讲了什么：\n' + asks.map(line).join('\n') : '请根据视频内容检查我的笔记，指出记错和漏掉的重点。',
    rest.length ? '\n我的笔记：\n' + rest.map(line).join('\n') : '',
    '\n如果你打不开视频或读不到字幕，直接告诉我，不要猜内容。'].join('\n');
}

/* ---------- 看完 / 笔记页 ---------- */
function ended(it) {
  const t = h('textarea', { id: 'sum', placeholder: '用一句话说：这条讲了什么？可以不写', 'aria-label': '一句话总结', oninput: () => { it.sum = t.value.trim().slice(0, 4000); save(); } }); t.value = it.sum;
  show('ended', h('header', { class: 'hall' }, h('div', { class: 'wrap' },
    h('div', { class: 'end' }, h('h1', null, '这条看完了'), h('p', { class: 'sub' }, nameOf(it)), t,
      h('div', { class: 'acts' }, btn('返回', 'go', leave), it.notes.length > 0 && btn('复制去问 AI', 'chip', () => copy(askText(it), '已复制，粘贴到 Gemini 或 Claude 就能问')),
        btn('还没看完', 'text', () => { again(it, it.pos); save(); leave(); }))))));
  view = { name: 'ended', it };
}
function notesView(it) {
  enter();
  const list = h('ul'), draw = () => list.replaceChildren(...it.notes.map(n => noteRow(it, n, draw, null)));
  draw();
  show('notes', h('header', { class: 'hall' }, h('div', { class: 'wrap' }, btn('‹ 返回', 'text', leave),
    h('h1', null, nameOf(it)), h('p', { class: 'sub' }, it.sum || '没有写总结'))),
    h('main', { class: 'wrap' }, h('section', null, it.notes.length ? list : h('p', { class: 'say' }, '这条没有笔记。')),
      h('div', { class: 'sec pos' }, it.notes.length > 0 && btn('复制去问 AI', 'chip', () => copy(askText(it), '已复制，粘贴到 Gemini 或 Claude 就能问')), out('在 ' + siteName(it) + ' 打开', pageUrl(it)))));
  view = { name: 'notes', draw };
}

/* ---------- 启动 ---------- */
function fromHash() {
  if (!location.hash.startsWith('#add=')) return false;
  let t = ''; try { t = decodeURIComponent(location.hash.slice(5)); } catch (e) { /* 坏链接当作空 */ }
  history.replaceState(null, '', location.pathname);
  if (t) { App.go('watch'); said = addText(t); if (view.name === 'home') home(); else toast(said.text || '没认出链接'); }
  return true;
}
addEventListener('hashchange', fromHash);
/* 另一个标签页改了片单（比如书签按钮新开的那页）：并进来，只重画会变的部分 */
function sync() {
  if (!pull()) return;
  if (view.name === 'home') { if (!/^(budget|import)$/.test((document.activeElement || {}).id)) home(); } else if (view.draw) view.draw();
}
addEventListener('storage', e => { if (e.key === KEY) sync(); });
/* 播客一响，视频就停；哔哩哔哩这类内嵌的停不了，要手动 */
addEventListener('app-listening', () => { if (ytPlaying()) player.pauseVideo(); });
App.onTab.push(n => { if (n === 'watch' && view.name === 'home') home(); });
addEventListener('pagehide', save);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save(); else sync(); });
state = load(); fromOld(); save(); home(); App.start(); fromHash(); fromPicks();
state.items.filter(i => i.site === 'yt' && !i.title).slice(0, 10).forEach(fillTitle);
})();
