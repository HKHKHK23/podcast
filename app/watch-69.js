/* 看：只播自己放进来的和 picks.json 里挑好的视频，没有推荐，播完就停。
   存储、链接识别、字幕、横屏不重建 iframe 沿用 3.0，适配 4.0 主题页直点播放与播放页内「看完了，下一条」「改位置」。 */
(() => {
  'use strict';
  if (typeof App === 'undefined') return;
  const KEY = 'app-watch', OLD = 'hk-watch-v1';
  const PAUSE_SECONDS = 10;
  const { toast, nav, sheet, hist, clock, lg, svg } = App;

  /* ---------- 数据 ---------- */
  const fresh = () => ({ items: [], days: {}, budget: 60, got: {}, cap: 'zh' });
  let canSave = true, lastRaw = null, state = fresh(), view = { name: 'home' }, picksReady = false;

  function load() {
    let raw = null;
    try { raw = lastRaw = localStorage.getItem(KEY); } catch (e) { return fresh(); }
    if (!raw) return fresh();
    const d = parse(raw);
    if (!d) { try { localStorage.setItem(KEY + '-bad', raw); } catch (e) {} }
    return d || fresh();
  }
  const extra = p => ({ one: str(p.one, 80), more: Array.isArray(p.more) ? [0, 1, 2].map(i => str(p.more[i], 300)) : [], odd: str(p.odd, 120), img: /^https:/.test(p.img) ? str(p.img, 900) : '' });
  const parse = raw => { try { return clean(JSON.parse(raw)); } catch (e) { return null; } };
  function clean(d) {
    if (!d || !Array.isArray(d.items)) return null;
    const out = fresh(), seen = new Set();
    for (const x of d.items) {
      if (!x || !SITES[x.site] || !validId(x.site, x.vid)) continue;
      const it = {
        site: x.site, vid: x.vid, page: num(x.page) || 1, title: str(x.title, 300), by: str(x.by, 120),
        dur: num(x.dur), pos: x.site === 'web' ? 0 : num(x.pos), done: num(x.done), re: num(x.re), added: num(x.added) || Date.now(), sum: str(x.sum, 4000),
        topic: str(x.topic, 40), lang: str(x.lang, 20), sub: str(x.sub, 80), gain: str(x.gain, 200), ev: str(x.ev, 400), ear: !!x.ear, old: !!x.old, cc: str(x.cc, 200), src: str(x.src, 900), out: !!x.out, want: num(x.want), segs: App.cleanSegs(x.segs, num(x.dur)), all: !!x.all, ...extra(x),
        opened: !!(x.opened || (x.site === 'web' && num(x.pos) > 0)),
        notes: (Array.isArray(x.notes) ? x.notes : []).filter(n => n && n.text)
          .map(n => ({ t: n.t == null ? null : num(n.t), text: str(n.text, 4000), ask: !!n.ask, at: num(n.at) }))
      };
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
  const SITES = {
    yt: ['YouTube', /^[\w-]{11}$/],
    bili: ['哔哩哔哩', /^(BV[0-9A-Za-z]{10}|av\d{1,18})$/],
    ted: ['TED', /^[a-z0-9_]{3,150}$/],
    vimeo: ['Vimeo', /^\d{5,12}$/],
    file: ['原网站', /^https:\/\/[^\s"'<>]{4,900}\.(mp4|m4v|m3u8)(\?[^\s"'<>]*)?$/i],
    web: ['原网站', /^https?:\/\/[^\s"'<>]{4,900}$/]
  };
  const validId = (site, v) => typeof v === 'string' && SITES[site][1].test(v);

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
  const find = id => state.items.find(i => idOf(i) === id);
  const dayKey = (d = new Date()) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const todaySec = () => state.days[dayKey()] || 0;
  const mins = s => (s > 0 && s < 60 ? '不到 1 分钟' : Math.round(s / 60) + ' 分钟');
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
      share = (line.match(/【(.+)】/) || [])[1] || share;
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
    if (h + p === location.host.replace(/^(www|m|music)\./, '') + p && x.hash.startsWith('#add=')) {
      try { return { many: decodeURIComponent(x.hash.slice(5)) }; } catch (e) { return null; }
    }
    const web = { site: 'web', vid: u, page: 1, pos: 0, title: '' };
    if (validId('file', u)) return { ...web, site: 'file' };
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
    if (it.site === 'file') return it.src || it.vid;
    if (it.site === 'ted') return 'https://www.ted.com/talks/' + it.vid + (it.lang === '中文' ? '' : '?language=zh-cn');
    if (it.site === 'vimeo') return 'https://vimeo.com/' + it.vid + (t ? '#t=' + t + 's' : '');
    if (it.site === 'yt') return 'https://www.youtube.com/watch?v=' + it.vid + (t ? '&t=' + t + 's' : '');
    const q = [it.page > 1 ? 'p=' + it.page : '', t ? 't=' + t : ''].filter(Boolean).join('&');
    return 'https://www.bilibili.com/video/' + it.vid + (q ? '?' + q : '');
  }
  const siteName = it => { if (it.site !== 'web' && it.site !== 'file') return SITES[it.site][0]; try { return new URL(pageUrl(it)).hostname.replace(/^www\./, ''); } catch (e) { return SITES.web[0]; } };
  const siteLinkName = it => it.site === 'yt' ? ' YouTube ' : siteName(it);
  const nameOf = it => it.title || siteName(it) + (it.site === 'web' || it.site === 'file' ? ' 的链接' : ' 视频 ' + it.vid);
  /* 会离开这里的先说明白，从哪一分钟开始也说 */
  const jumpText = (at, w = '看') => '跳到 YouTube ' + w + (at >= 1 ? '，从 ' + clock(at) + ' 开始' : '');
  /* 只能去 YouTube 看的，那边停不下来：把看到几分几秒也说清 */
  const jumpSeg = (s, w = '看') => '跳到 YouTube，从 ' + clock(s[0]) + ' ' + w + '到 ' + clock(s[1]);
  const jumpOf = it => it.segs?.length ? (it.segs.length > 1 ? '点开选一段，跳到 YouTube 看' : jumpSeg(it.segs[0])) : jumpText(it.pos);
  /* 有片段、又能在这里放的：只放片段 */
  const partsOf = it => it.site === 'file' ? it.segs || [] : [];
  const jumps = it => it.out || (it.site === 'yt' && inApp());
  const lenOf = it => it.segs?.length && (it.site === 'file' || it.site === 'yt') ? `${it.segs.length} 段，${App.span(App.segSum(it.segs))}` : it.dur ? lg(it.dur) : '';
  const metaText = (it, go = true) => [lenOf(it), it.lang, it.sub, it.ear && '只听就够', go && jumps(it) && jumpOf(it)].filter(Boolean).join('，').replace('带中文字幕', '中文字幕');
  const blank = f => ({ site: f.site, vid: f.vid, page: f.page || 1, title: f.title || '', by: '', dur: 0, pos: f.site === 'web' ? 0 : (f.pos || 0), done: 0, re: 0, added: Date.now(), sum: '', topic: '', lang: '', sub: '', gain: '', ear: false, opened: false, notes: [] });
  const again = (it, pos) => { it.done = 0; it.all = false; it.re = Date.now(); it.pos = it.site === 'web' ? 0 : pos; };

  function addText(text) {
    const { found, bad, short } = parseLinks(text);
    let added = 0, back = 0, dup = 0, lastAdded = null;
    for (const f of found) {
      const old = find(idOf(f));
      if (old && !old.done && !old.old) { dup++; continue; }
      if (old) {
        old.old = false; again(old, f.pos); state.items = state.items.filter(i => i !== old).concat(old); back++; lastAdded = old; continue;
      }
      const it = blank(f);
      state.items.push(it); added++; lastAdded = it; fillTitle(it);
    }
    save();
    const parts = [];
    if (added) parts.push('加了 ' + added + ' 条');
    if (back) parts.push(back + ' 条以前看过，已放回片单');
    if (dup) parts.push(dup + ' 条已经在片单里');
    if (bad.length) parts.push('没认出「' + bad[0].slice(0, 30) + '」，要完整的视频链接');
    return { ok: added + back, text: parts.join('；'), short, left: bad.join('\n'), lastAdded };
  }

  function fromOld() {
    let d = null; try { d = parse(localStorage.getItem(OLD)); } catch (e) { return; }
    if (!d) return;
    const fresh1 = !Object.keys(state.got).some(k => k.startsWith('old|'));
    const come = d.items.filter(x => {
      const k = 'old|' + idOf(x), v = [x.done, x.re, x.notes.length, Math.floor(x.pos / 30), x.sum.length].join();
      if (state.got[k] === v) return false;
      const first = !state.got[k]; state.got[k] = v; return first || find(idOf(x));
    });
    if (fresh1) { state.budget = d.budget; state.got['old|'] = '1'; }
    merge({ items: come, days: d.days });
  }

  async function fromPicks() {
    try {
      const r = await fetch('picks2.json', { cache: 'no-store' }); if (!r.ok) return;
      const data = await r.json(); if (!data || !Array.isArray(data.items)) return;
      pull();
      /* 原站已经放不出来的：没记笔记的直接撤掉，记过笔记的留着 */
      const gone = (Array.isArray(data.gone) ? data.gone : []).filter(id => !(view.name === 'watch' && idOf(view.it) === id));
      state.items = state.items.filter(x => !gone.includes(idOf(x)) || x.notes.length);
      const busy = id => view.name === 'watch' && idOf(view.it) === id;
      const touched = x => x.opened || x.done || x.pos >= 1 || x.notes.length || hist.get('vid:' + idOf(x));
      /* 挪到「听播客」的：进度和笔记交给那边，这边撤掉 */
      const M = App.store.get('moved', {});
      for (const [id, ep] of Object.entries(data.moved || {})) {
        if (busy(id) || state.got['moved:' + id]) continue;
        state.got['moved:' + id] = '1'; const x = find(id); if (!x) continue;
        if (!M[ep] && touched(x)) M[ep] = { pos: x.pos, done: !!x.done, at: hist.get('vid:' + id), notes: x.notes };
        state.items = state.items.filter(i => i !== x);
      }
      App.store.set('moved', M); App.ep.adopt();
      /* 换下来的旧片单：看过的留在「历史」里，没点开过的撤掉 */
      const onNow = new Set(data.items.map(p => p && typeof p.url === 'string' ? parseLinks(p.url).found[0] : null).filter(Boolean).map(idOf));
      for (const id of Array.isArray(data.old) ? data.old : []) {
        if (busy(id) || onNow.has(id) || state.got['old:' + id]) continue;
        const x = find(id); state.got['old:' + id] = x ? '1' : '2'; if (!x) continue; // 1 是这里撤掉的，2 是那时本来就不在（没有过，或者自己移出了）
        if (touched(x)) x.old = true; else state.items = state.items.filter(i => i !== x);
      }
      for (const p of data.items) {
        if (!p || typeof p.url !== 'string') continue;
        const f = parseLinks(p.url).found[0]; if (!f) continue;
        const id = idOf(f), k = 'pick|' + id; let it = find(id);
        /* 撤掉以后又放回来的，重新出现；自己移出的不回来 */
        const back = state.got['old:' + id] === '1';
        if (!it && (!state.got[k] || back)) { it = blank(f); state.items.push(it); }
        else if (it && back) it.old = false;
        state.got[k] = '1'; delete state.got['old:' + id]; if (!it) continue;
        for (const a of ['title', 'by', 'topic', 'lang', 'sub', 'gain', 'cc', 'src']) if (p[a] || a === 'sub') it[a] = str(p[a], 300);
        it.ev = str(p.ev, 400); it.ear = !!p.ear; it.dur = num(p.dur) || it.dur; it.segs = App.cleanSegs(p.segs, it.dur); Object.assign(it, extra(p));
      }
      /* 片单里的按片单的次序排，自己加的排在后面 */
      const order = new Map(data.items.map((p, i) => [parseLinks(String(p && p.url)).found[0], i]).filter(([f]) => f).map(([f, i]) => [idOf(f), i]));
      const rank = x => order.has(idOf(x)) ? order.get(idOf(x)) : 1e6;
      state.items.sort((a, b) => rank(a) - rank(b));
      save();
    } catch (e) {}
    finally { picksReady = true; App.changed(); }
  }

  async function fillTitle(it) {
    if (it.site !== 'yt' || it.title) return;
    try {
      const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(pageUrl(it)), { credentials: 'omit' });
      if (!r.ok) return;
      const d = await r.json(), curIt = find(idOf(it));
      if (!curIt || curIt.title) return;
      curIt.title = str(d.title, 300); curIt.by = str(d.author_name, 120); save();
      App.changed();
    } catch (e) {}
  }

  /* ---------- DOM 工具 ---------- */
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
  const out = (label, url, cls = 'tx out') => h('a', { class: cls, href: url, target: '_blank', rel: 'noopener' }, label);
  const setKids = (el, ...kids) => el.replaceChildren(...kids.flat().filter(k => k != null && k !== false && k !== ''));

  async function copy(text, okMsg) {
    try { await navigator.clipboard.writeText(text); toast(okMsg); return true; }
    catch (e) {
      const t = h('textarea', { style: 'position:fixed;top:0;left:-999px' }); t.value = text;
      document.body.append(t); t.select();
      const good = document.execCommand('copy'); t.remove();
      toast(good ? okMsg : '没复制成功，请手动选中文字复制'); return good;
    }
  }

  /* ---------- 合并与备份 ---------- */
  function merge(d) {
    let n = 0;
    for (const x of d.items) {
      const o = find(idOf(x));
      if (!o) { state.items.push(x); n++; continue; }
      for (const k of x.notes) if (!o.notes.some(m => m.t === k.t && m.text === k.text)) o.notes.push(k);
      sortNotes(o); o.title = o.title || x.title; o.by = o.by || x.by; o.dur = o.dur || x.dur; o.sum = o.sum || x.sum;
      for (const k of ['topic', 'lang', 'sub', 'gain', 'ear', 'opened', 'out', 'want']) o[k] = o[k] || x[k];
      if (!o.segs?.length) o.segs = x.segs;
      const a = Math.max(o.done, o.re), b = Math.max(x.done, x.re), done = Math.max(o.done, x.done), re = Math.max(o.re, x.re);
      o.pos = o.site === 'web' ? 0 : (a === b ? Math.max(o.pos, x.pos) : a > b ? o.pos : x.pos);
      o.done = done > re ? done : 0; o.re = re;
    }
    for (const [k, v] of Object.entries(d.days)) state.days[k] = Math.max(state.days[k] || 0, v);
    return n;
  }

  /* ---------- 改位置弹层（播放页作者行右侧，只对不报进度网站出现） ---------- */
  function openFixSheet(it, outLink) {
    sheet.open(el => {
      const input = h('input', { class: 'in2', id: 'fx', type: 'text', inputmode: 'text', placeholder: '12:30', 'aria-label': '看到几分几秒' });
      input.value = clock(it.pos);
      const savePos = () => {
        const s = parseClock(input.value);
        if (s === null) { toast('写成 12:30 这样'); return; }
        if (it.dur > 0 && s > it.dur) { toast('比整条还长'); return; }
        it.pos = s; save();
        if (outLink) outLink.href = pageUrl(it, s);
        sheet.close();
        App.changed();
        toast('下次从 ' + clock(s) + ' 开始');
      };
      input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); savePos(); } });
      setKids(el,
        h('div', { class: 'sh' }, h('b', null, '看到几分几秒')),
        input,
        btn('记住', 'go', savePos, { style: 'margin-top:12px' })
      );
    }, { name: 'fix' });
  }

  /* ---------- 弹层：加视频、搬设备、电脑一键加 ---------- */
  let addDraft = '', addSaid = null;
  function openAddSheet() {
    sheet.open(el => {
      const input = h('textarea', {
        id: 'paste', rows: 3, 'aria-label': '视频链接',
        placeholder: '粘贴视频链接，哪个网站都行，一次贴几条也可以',
        oninput: e => { addDraft = e.target.value; },
        onkeydown: e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); doAdd(); } }
      });
      input.value = addDraft;
      const doAdd = () => {
        if (!addDraft.trim()) { input.focus(); return; }
        const r = addText(addDraft);
        addDraft = r.left; addSaid = r;
        if (r.ok && !r.left && !r.short) {
          addSaid = null;
          const targetTopic = r.lastAdded ? (r.lastAdded.topic || '自己加的') : '';
          if (targetTopic && App.enterTopicUnwind) {
            sheet.closeAll(true);
            App.enterTopicUnwind('v', targetTopic);
          } else {
            sheet.closeAll();
            App.changed();
          }
          toast(r.text);
        } else {
          App.changed();
          sheet.refresh();
        }
      };
      const sayBox = addSaid && (addSaid.text || addSaid.short)
        ? h('p', { class: 'say', role: 'status' }, addSaid.text,
          addSaid.short && ' 这是短链接，只能点开去原网站看。想在这里播，请点开后复制地址栏里的完整链接。')
        : null;
      setKids(el,
        h('div', { class: 'sh' }, h('b', null, '加视频')),
        input,
        btn('加入', 'go', doAdd, { style: 'margin-top:12px' }),
        sayBox
      );
    }, { name: 'add', onClose: () => { addSaid = null; } });
  }

  function openMoveSheet() {
    sheet.open(el => {
      const input = h('textarea', { rows: 3, id: 'import', placeholder: '把另一台设备复制的内容粘贴到这里', 'aria-label': '备份内容', style: 'margin-top:12px' });
      setKids(el,
        h('div', { class: 'sh' }, h('b', null, '搬到另一台设备'), btn('返回', 'tx', () => sheet.close())),
        h('p', { class: 'sheet-hint' }, '记录存在这个浏览器里。' + (App.conf.feedback ? '只要评过一次，你点的喜欢、不喜欢、看没看过、播客听到哪就会自动发给挑内容的人，发的是内容编号和时间，自己加的视频不发。' : '') + '在这边复制，到另一台设备的这个页面粘贴，两边会合在一起。旧的「只看片单」里复制的内容也能贴进来。'),
        btn('复制全部内容', 'go', () => copy(JSON.stringify({ app: 1, watch: state, listen: App.listen.dump(), moved: App.listen.dumpMoved(), hist: hist.dump(), today: App.today.dump() }), '已复制，视频和播客记录都在里面'), { style: 'margin-top:12px' }),
        input,
        btn('合并进来', 'go', () => {
          let d = null, pods = null, hmap = null, mv = null, td = null;
          try { const j = JSON.parse(input.value); d = clean(j.watch || j); pods = j.listen; mv = j.moved; hmap = j.hist; td = j.today; } catch (e) {}
          if (!d) { toast('这段内容不是从这个页面复制的，没有改动'); return; }
          const n = merge(d); save();
          if (pods && typeof pods === 'object') App.listen.merge(pods);
          if (mv && typeof mv === 'object') App.listen.mergeMoved(mv);
          if (hmap && typeof hmap === 'object') hist.merge(hmap);
          App.today.merge(td);
          App.changed();
          sheet.closeAll();
          toast('合并好了，新增 ' + n + ' 条视频');
        }, { style: 'margin-top:10px' })
      );
    }, { name: 'move' });
  }

  function openMarkSheet() {
    sheet.open(el => {
      const base = location.origin + location.pathname;
      const js = "javascript:(()=>{const t=document.title.replace(/_哔哩哔哩.*$/,'');open('" + base + "#add='+encodeURIComponent((/youtu/.test(location.host)?'':'【'+t+'】 ')+location.href))})()";
      setKids(el,
        h('div', { class: 'sh' }, h('b', null, '电脑上一键加视频'), btn('返回', 'tx', () => sheet.close())),
        h('p', { class: 'sheet-hint' }, '把下面这个按钮拖到浏览器的书签栏。看到想看的视频时点一下它，就会加进来，标题也会带上。'),
        h('a', { class: 'mark-link', href: js, onclick: e => { e.preventDefault(); toast('要拖到书签栏才能用'); } }, '加进片单')
      );
    }, { name: 'mark' });
  }

  /* ---------- 开播前：每日上限提醒 ---------- */
  function start(it, opts = {}) {
    if (state.budget && todaySec() >= state.budget * 60) return gate(it, opts);
    watch(it, opts);
  }
  function gate(it, opts = {}) {
    let left = PAUSE_SECONDS, tick = null;
    const closeGate = () => { clearInterval(tick); view = { name: 'home' }; App.setFull(''); App.changed(); };
    if (opts.replaceNav) nav.replace(closeGate);
    else nav.push(closeGate);
    const yes = btn('', 'tx', () => { clearInterval(tick); watch(it, { ...opts, replaceNav: true }); }, { disabled: true });
    const label = () => { yes.textContent = left > 0 ? '还是要看（' + left + '）' : '还是要看'; yes.disabled = left > 0; };
    label();
    tick = setInterval(() => { if (!yes.isConnected) return clearInterval(tick); left--; label(); if (left <= 0) clearInterval(tick); }, 1000);
    const box = h('div', { class: 'gate-box' },
      h('h2', null, '今天已经看了 ' + mins(todaySec())),
      h('p', null, '你给自己定的上限是 ' + state.budget + ' 分钟。「' + nameOf(it) + '」会留在片单里，明天再看也行。'),
      h('div', { class: 'gate-acts' }, btn('先不看了', 'go', () => { closeGate(); nav.pop(1); }), yes)
    );
    view = { name: 'gate' };
    App.setFull('gate', box);
  }

  /* ---------- 播放页 ---------- */
  let cueTimer = null, player = null, meter = null, ytReady = null, blurHandler = null, wideActive = false, wideLayer = 0, placeWide = null;
  const CAP_LABEL = { zh: '中文', en: '英文', off: '关' };

  function loadYT() {
    if (window.YT && YT.Player) return Promise.resolve();
    return ytReady || (ytReady = new Promise((res, rej) => {
      window.onYouTubeIframeAPIReady = () => res();
      const s = h('script', { src: 'https://www.youtube.com/iframe_api', onerror: () => { ytReady = null; s.remove(); rej(new Error('net')); } });
      document.head.append(s);
    }));
  }
  /* YouTube 播放器只建一个，先备好、一直留着：点一条时在这一下点击里就叫它放，苹果系统才允许带声音开播。
     它放在 #full 外面，盖在画面位置上；横屏只转样式，不移动、不重建 iframe。 */
  const tubeEl = document.getElementById('tube');
  let tube = null, tubeReady = false, tubeMade = false, cued = null, session = null;
  const capVars = () => state.cap === 'off' ? {} : { cc_load_policy: 1, cc_lang_pref: state.cap === 'zh' ? 'zh-Hans' : 'en' };
  const startOf = it => {
    if (it.site === 'ted') return 0; // TED 的播放器没有公开的「从某处开始」，每次从头放
    const l = it.segs || [], p = it.dur > 0 && it.pos >= it.dur - 5 ? 0 : Math.floor(it.pos);
    if (!l.length) return p;
    if (it.site === 'yt') return inApp() ? Math.floor(l[0][0]) : p;
    return it.all || App.segAt(l, p) >= 0 ? p : (l.find(s => s[0] > p) || l[0])[0];
  };
  function makeTube(first) {
    if (tubeMade) return;
    tubeMade = true;
    const auto = !!session;
    loadYT().then(() => {
      const slot = h('div'); tubeEl.querySelector('.cell').replaceChildren(slot);
      cued = first;
      tube = new YT.Player(slot, {
        width: '100%', height: '100%', videoId: first.id,
        playerVars: { rel: 0, playsinline: 1, autoplay: auto ? 1 : 0, start: first.at, origin: location.origin, hl: 'zh-CN', ...capVars() },
        events: {
          onReady: () => { tubeReady = true; if (session) session.load(auto); else if (auto) tube.stopVideo(); },
          onApiChange: () => { if (session) session.caps(); },
          onStateChange: e => { if (session) session.state(e.data); else if (e.data === 1) tube.stopVideo(); },
          onError: e => { if (session) session.error(e.data); else if (cued) cued.bad = true; }
        }
      });
    }).catch(() => { tubeMade = false; if (session) session.offline(); });
  }
  /* 停在清单上时先把最可能点的那条备好（不出声、不计时） */
  function warm(id) {
    if (session || inApp() || !navigator.onLine) return;
    const l = state.items.filter(x => x.site === 'yt' && !x.done && !x.old && !x.out), it = l.find(x => idOf(x) === id) || l[0];
    if (!it) return;
    const c = { id: it.vid, at: startOf(it) };
    if (!tubeMade) return makeTube(c);
    if (!tubeReady || (cued && cued.id === c.id && cued.at === c.at)) return;
    cued = c;
    try { tube.cueVideoById({ videoId: c.id, startSeconds: c.at }); } catch (e) { cued = null; }
  }
  function placeTube() {
    const on = !!session && session.shown, st = on && document.querySelector('#full .stage');
    tubeEl.classList.toggle('on', !!st); tubeEl.inert = !st;
    if (!st || wideActive) return;
    const r = st.getBoundingClientRect();
    for (const [k, v] of [['--x', r.left], ['--y', r.top], ['--w', r.width], ['--h', r.height]]) tubeEl.style.setProperty(k, v + 'px');
  }
  addEventListener('resize', placeTube, { passive: true });

  /* YouTube 的都跳到 YouTube App 看（本人 12-24 23:45 定）：那边认得会员，没有广告。界面上不留「在这里放」；想退回嵌入，把 app-yt-out 存成 0 */
  const APP_KEY = 'app-yt-out';
  const inApp = () => { try { return localStorage.getItem(APP_KEY) !== '0'; } catch (e) { return true; } };
  const setInApp = on => { try { localStorage.setItem(APP_KEY, on ? '1' : '0'); } catch (e) {} };
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let missTimer = null;
  function goYouTube(it) {
    clearTimeout(missTimer);
    const url = pageUrl(it, startOf(it));
    if (!isIOS) { window.open(url, '_blank', 'noopener'); return; }
    let left = false;
    const gone = () => { left = true; };
    addEventListener('blur', gone, { once: true }); addEventListener('pagehide', gone, { once: true });
    location.href = url.replace(/^https:/, 'youtube:');
    missTimer = setTimeout(() => {
      removeEventListener('blur', gone); removeEventListener('pagehide', gone);
      if (!left && document.visibilityState === 'visible') toast('没跳过去？', '用网页打开', () => window.open(url, '_blank', 'noopener'));
    }, 2500);
  }

  /* 全屏图标：小窗时四角朝外，铺满后四角朝里，点同一个角进出 */
  function faceWide(b) { b.innerHTML = svg(wideActive ? 'small' : 'big'); b.setAttribute('aria-label', wideActive ? '退出全屏' : '全屏'); return b; }
  function wideUI(on) {
    wideActive = !!on;
    document.documentElement.classList.toggle('wide', wideActive);
    if (placeWide) placeWide(wideActive);
    for (const b of document.querySelectorAll('#full .wd')) faceWide(b);
    placeTube();
  }
  /* 点全屏图标进的，加一层返回；转手机进的不加：那一刻没有手指动作，Safari 返回时会跳过这样的层，一次退两层 */
  function enterWide(byTap) {
    if (wideActive) return;
    wideUI(true);
    if (byTap) { wideLayer = 1; nav.push(() => { wideLayer = 0; wideUI(false); }); }
  }
  function exitWide(fromBtn) {
    if (!wideActive) return;
    wideUI(false);
    if (fromBtn && wideLayer) { wideLayer = 0; nav.pop(1); }
  }
  /* 手机横过来，正在看的就跟着铺满；竖回去就还原。开着方向锁定时系统不转，点全屏图标 */
  const turned = matchMedia('(orientation:landscape) and (max-height:500px)');
  function follow() {
    const b = view.name === 'watch' && document.querySelector('#full .wd');
    if (!turned.matches) exitWide(true);
    else if (b && !b.hidden && !sheet.isOpen() && document.activeElement !== document.querySelector('#note')) enterWide();
  }
  turned.addEventListener('change', follow);

  function stopPlayer() {
    if (blurHandler) { removeEventListener('blur', blurHandler); blurHandler = null; }
    clearTimeout(missTimer);
    clearInterval(meter); meter = null;
    if (session) {
      session = null; placeWide = null; placeTube();
      try { if (tubeReady) tube.stopVideo(); } catch (e) {}
      cued = null;
    }
    if (player && player.v) { const v = player.v; player = null; v.pause(); v.removeAttribute('src'); v.load(); }
    player = null;
    clearInterval(cueTimer); cueTimer = null;
    save();
  }

  /* 片源自己公开的视频文件：用浏览器自带的播放器直接放，没有广告；接口做成和 YouTube 播放器一样，笔记、计时共用 */
  const direct = v => ({ v, getPlayerState: () => v.ended ? 0 : v.paused ? 2 : 1, playVideo: () => v.play().catch(() => {}), pauseVideo: () => v.pause(), seekTo: t => { v.currentTime = t; } });
  const ytTime = it => { if (player && player.v) return player.v.currentTime || it.pos; try { return session && session.began && player.getPlayerState() > 0 ? player.getCurrentTime() || 0 : it.pos; } catch (e) { return it.pos; } };
  const ytPlaying = () => { try { return !!player && player.getPlayerState && player.getPlayerState() === 1; } catch (e) { return false; } };

  /* 画面上的控件，和手机上常见的一样：点画面出现，放着的时候 3 秒后自己收起，停着就一直在 */
  function controls(v, wideBtn, moved = () => {}) {
    const ui = h('div', { class: 'vc on' }), face = h('button', { type: 'button', class: 'vface', 'aria-label': '显示或收起控件' });
    const pp = h('button', { type: 'button', class: 'vpp' }), cur = h('span', null, '0:00'), end = h('span', null, '');
    const key = h('input', { type: 'range', min: 0, step: 5, value: 0, 'aria-label': '播放位置' }), bar = h('div', { class: 'vbar' }, h('i'), key); // 手指自己算，键盘和旁白走原生滑块
    ui.append(face, pp, h('div', { class: 'vrow' }, cur, bar, end, wideBtn));
    let hide = null, finger = null, aim = null;
    const show = on => {
      clearTimeout(hide);
      ui.classList.toggle('on', on);
      if (on && !v.paused && finger == null) hide = setTimeout(() => show(false), 3000);
    };
    const paint = () => {
      const d = isFinite(v.duration) ? v.duration : 0, t = aim ?? v.currentTime;
      cur.textContent = clock(t); end.textContent = d ? clock(d) : '';
      bar.style.setProperty('--p', (d ? Math.min(1, t / d) * 100 : 0) + '%');
      key.max = Math.round(d); key.value = t; key.setAttribute('aria-valuetext', clock(t));
    };
    const state = () => {
      pp.innerHTML = svg(v.paused ? 'play' : 'pause').replace('<svg', '<svg class="f"'); pp.setAttribute('aria-label', v.paused ? '播放' : '暂停');
      ui.classList.toggle('busy', !v.paused && v.readyState < 3);
    };
    const go = t => { v.currentTime = Math.max(0, Math.min((v.duration || 0) - .3, t)); moved(v.currentTime); paint(); show(true); };
    face.onclick = () => show(!ui.classList.contains('on'));
    pp.onclick = () => { if (v.paused) v.play().catch(() => {}); else v.pause(); show(true); };
    /* 点哪里到哪里，也能拖；锁着方向铺满时画面是转过来的，要按竖直方向算 */
    const point = ev => {
      const r = bar.getBoundingClientRect(), k = r.height > r.width ? (ev.clientY - r.top) / r.height : (ev.clientX - r.left) / r.width;
      aim = Math.max(0, Math.min(1, k)) * (v.duration || 0); paint();
    };
    bar.onpointerdown = ev => { if (finger != null || ev.button || !isFinite(v.duration)) return; finger = ev.pointerId; bar.setPointerCapture(finger); show(true); point(ev); };
    bar.onpointermove = ev => { if (ev.pointerId === finger) point(ev); };
    bar.onpointerup = ev => { if (ev.pointerId !== finger) return; point(ev); const t = aim; finger = aim = null; go(t); };
    bar.onpointercancel = ev => { if (ev.pointerId !== finger) return; finger = aim = null; paint(); show(true); };
    key.oninput = () => go(+key.value);
    ui.addEventListener('focusin', ev => { if (ev.target !== face) show(true); });
    ui.addEventListener('pointermove', ev => { if (ev.pointerType === 'mouse') show(true); });
    if (wideBtn) wideBtn.addEventListener('click', () => show(true));
    for (const n of ['play', 'pause']) v.addEventListener(n, () => { state(); show(true); });
    for (const n of ['waiting', 'playing', 'canplay', 'seeked']) v.addEventListener(n, state);
    for (const n of ['timeupdate', 'durationchange', 'seeking']) v.addEventListener(n, () => { if (aim == null) paint(); });
    state(); paint();
    return ui;
  }

  function watch(it, opts = {}) {
    stopPlayer(); wideUI(false); wideLayer = 0; App.pauseAudio();
    const here = find(idOf(it)); if (here) it = here; else state.items.unshift(it);
    if (it.done) { again(it, jumps(it) ? it.pos : 0); it.opened = false; save(); }
    const key = 'vid:' + idOf(it);
    hist.touch(key);

    const token = {};
    const file = it.site === 'file', yt = it.site === 'yt' || file;
    const canEst = it.site === 'bili' || it.site === 'ted' || it.site === 'vimeo';
    const needCap = yt && !file && it.lang !== '中文';
    const nearEnd = it.dur > 0 && it.pos >= it.dur - 5;
    const resumeAt = startOf(it), was = it.pos;
    const away = yt && !file && inApp();
    if (it.site === 'ted' || canEst && nearEnd) { it.pos = 0; save(); }

    const stage = h('div', { class: 'stage' });
    const cueBox = h('div', { class: 'cue', hidden: true, 'aria-live': 'off' });
    const list = h('ul');
    let capSayText = '';

    const closeWatchUI = () => {
      wideLayer = 0;
      if (sheet.isOpen()) sheet.closeAll(true);
      wideUI(false);
      stopPlayer();
      view = { name: 'home' };
      App.setFull('');
      App.changed();
    };
    const leave = () => {
      const extra = wideLayer + sheet.depth();
      closeWatchUI();
      nav.pop(1 + extra);
    };
    if (opts.replaceNav) nav.replace(closeWatchUI);
    else nav.push(closeWatchUI);

    /* 点「看完了，下一条」：直接打开本主题里它后面没看的，没有再从头找；视频自己播完的只回清单，不连着放 */
    const following = () => {
      if (opts.from === 'today') return undefined;
      const g = App.vid.list().filter(x => !x.old && !x.out && x.topic === (it.topic || '自己加的')), i = g.findIndex(x => x.id === idOf(it));
      return [...g.slice(i + 1), ...g.slice(0, Math.max(0, i))].find(x => !x.done);
    };
    const finish = toNext => {
      if (view.token !== token) return;
      const prevPos = it.pos, prevDone = it.done, prevRe = it.re, prevOpened = !!it.opened;
      const prevHist = hist.get(key);
      const topic = it.topic || '自己加的';
      const extra = wideLayer + sheet.depth();
      const next = toNext === true && !extra && following();
      closeWatchUI();
      it.done = Date.now(); save();
      if (next) start(find(next.id), { ...opts, replaceNav: true });
      else if (opts.from === 'topic' || opts.from === 'today') {
        nav.pop(1 + extra);
        App.changed();
      } else if (App.goTopicFromFull) {
        App.goTopicFromFull(topic);
      } else {
        nav.pop(1 + extra);
        App.changed();
      }
      const hasNext = state.items.some(x => (x.topic || '自己加的') === topic && !x.done);
      const opened = view.token;
      toast(next ? '上一条标成看完了' : hasNext || opts.from === 'today' ? '看完了' : '这个主题看完了', '撤销', () => {
        App.today.undone(idOf(it));
        it.done = prevDone;
        it.re = prevRe;
        it.pos = prevPos;
        it.opened = prevOpened;
        save();
        hist.set(key, prevHist);
        if (next && opened && view.token === opened) return watch(it, { ...opts, replaceNav: true });
        App.changed();
      });
    };

    const wideBtn = it.site !== 'web' && !away && faceWide(btn('', 'wd', () => wideActive ? exitWide(true) : enterWide(true)));
    const capBtn = needCap && !away && btn('字幕：' + CAP_LABEL[state.cap], '', () => openCapSheet());
    const fail = msg => {
      exitWide(true);
      if (wideBtn) wideBtn.hidden = true;
      if (outLink) outLink.hidden = true;
      if (session) { session.shown = false; placeTube(); }
      stage.replaceChildren(h('div', { class: 'card' }, h('div', null, msg), out('去 ' + siteName(it) + ' 看', pageUrl(it, resumeAt), 'out')));
    };

    let at = null, resume = false;
    const noteActs = h('div', { class: 'two', id: 'note-acts', style: 'justify-content:flex-start', hidden: true });
    const text = h('textarea', {
      id: 'note', rows: 2, 'aria-label': '笔记',
      placeholder: '记一句，或写下想问的',
      oninput: () => {
        const has = !!text.value.trim();
        noteActs.hidden = !has;
        keepDraft(idOf(it), has ? { text: text.value, at } : null);
      },
      onfocus: () => { if (!yt || resume) return; if (at === null) at = ytTime(it); resume = ytPlaying(); if (resume) player.pauseVideo(); },
      onblur: () => { if (!text.value.trim()) go(); },
      onkeydown: e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); put(false); } }
    });
    const kept = drafts()[idOf(it)];
    if (kept) {
      text.value = str(kept.text, 4000);
      at = kept.at == null ? null : num(kept.at);
      noteActs.hidden = !text.value.trim();
    }
    const go = () => { if (resume && view.token === token && player && player.playVideo) player.playVideo(); at = null; resume = false; };
    const put = ask => {
      const v = text.value.trim(); if (!v) { text.focus(); return; }
      it.notes.push({ t: yt ? Math.floor(at === null ? ytTime(it) : at) : (Math.floor(it.pos) || null), text: v, ask, at: Date.now() });
      sortNotes(it); save(); text.value = ''; noteActs.hidden = true; keepDraft(idOf(it), null); text.blur(); go(); drawNotes();
    };
    noteActs.append(btn('记下', 'tx', () => put(false)), btn('记成问题', 'tx', () => put(true)));

    const copyBtn = btn('复制去问 AI', 'tx', () => copy(askText(it), '已复制，粘贴到 Gemini 或 Claude 就能问'), { hidden: true });
    const drawNotes = () => {
      list.replaceChildren(...it.notes.map(n => noteRow(it, n, drawNotes, yt ? t => {
        if (player && player.seekTo) { player.seekTo(t, true); player.playVideo(); }
      } : null)));
      list.hidden = !it.notes.length;
      copyBtn.hidden = !it.notes.length;
    };

    function setCap() {
      if (!needCap || !player || !player.getOption) return;
      const own = !!readSub(it), want = own && state.cap === 'zh' ? 'en' : state.cap;
      cueBox.hidden = !own || state.cap !== 'zh';
      let tracks = []; try { tracks = player.getOption('captions', 'tracklist') || []; } catch (e) { return; }
      const by = re => tracks.find(t => re.test(t.languageCode));
      const zh = by(/^zh-?(Hans|CN)?$/i) || by(/^zh/i), en = by(/^en/i) || tracks[0];
      let track = {}, say = '';
      if (want === 'zh' && zh) { track = { languageCode: zh.languageCode }; say = '用的是作者配的中文字幕。'; }
      else if (want === 'zh' && en) { track = { languageCode: en.languageCode, translationLanguage: { languageCode: 'zh-Hans', languageName: '中文（简体）' } }; say = '这条没有中文字幕，已请 YouTube 机器翻译。画面上没出来的话，点画面里的齿轮，选「字幕」「自动翻译」「中文」。'; }
      else if (want === 'en' && en) { track = { languageCode: en.languageCode }; if (own && state.cap === 'zh') say = '画面里是英文，下面是你加的中文。'; }
      else if (want !== 'off') say = tracks.length ? '' : '还没读到字幕。播起来几秒后仍没有，就是这条没配字幕。';
      try { player.setOption('captions', 'track', track); } catch (e) { say = '这次没能切换，请点画面里的齿轮选字幕。'; }
      capSayText = say;
      if (capBtn) capBtn.textContent = '字幕：' + CAP_LABEL[state.cap];
      if (sheet.topName() === 'cap') sheet.refresh();
    }

    function openCapSheet() {
      sheet.open(el => {
        const seg = h('div', { class: 'seg' },
          ...[['zh', '中文'], ['en', '英文'], ['off', '关']].map(([k, t]) =>
            btn(t, '', () => {
              state.cap = k; save();
              if (capBtn) capBtn.textContent = '字幕：' + CAP_LABEL[state.cap];
              setCap();
              sheet.refresh();
            }, { 'aria-pressed': String(state.cap === k) }))
        );
        const fileIn = h('input', {
          type: 'file', accept: '.srt,.vtt,text/vtt,text/plain', hidden: true,
          onchange: async () => {
            const x = fileIn.files[0]; if (!x) return;
            const raw = await x.text();
            if (!parseSub(raw).length) { toast('这个文件里没读到字幕，要 .srt 或 .vtt'); return; }
            try { localStorage.setItem(subKey(it), raw); } catch (e) { toast('这台设备存不下了'); return; }
            runCue(it, cueBox, setCap);
            toast('字幕加好了');
            sheet.refresh();
          }
        });
        const ownBtn = h('button', { type: 'button', class: 'r', onclick: () => fileIn.click() },
          h('span', null, '用自己的字幕文件'));
        ownBtn.insertAdjacentHTML('beforeend', svg('chev'));
        const hint = capSayText || (state.cap === 'zh' ? '没出来的话，点画面里的齿轮，选「字幕」「自动翻译」「中文」。' : '');
        setKids(el,
          h('div', { class: 'sh' }, h('b', null, '字幕')),
          seg,
          fileIn,
          ownBtn,
          hint && h('p', { class: 'sheet-hint' }, hint)
        );
      }, { name: 'cap' });
    }

    const outLink = file ? it.src && out('来源', it.src) : yt
      ? !away && btn('去 YouTube 看，没广告', 'tx', () => {
        const t = ytTime(it); if (t > 0) it.pos = t;
        setInApp(true); watch(it, { ...opts, replaceNav: true });
      }, { 'data-a': 'app' })
      : it.site !== 'web' && out('去' + siteLinkName(it) + '看', pageUrl(it, resumeAt));
    /* 别家播放器自己管点按，图标进不了画面里，放在标题栏右边；自己放的片子，图标在画面右下角 */
    const unwideBtn = !file && h('button', { type: 'button', class: 'unwide', 'aria-label': '退出全屏', onclick: () => exitWide(true) });
    if (unwideBtn) unwideBtn.innerHTML = `<i>${svg('small')}</i>`;
    const segs = partsOf(it), segBox = segs.length ? h('div') : null;
    let part = Math.max(0, App.segAt(segs, resumeAt)), edge = null;
    const drawSegs = () => {
      if (!segBox) return;
      const on = it.all || it.done ? -1 : part, k = on + '|' + it.all;
      if (segBox.dataset.k !== k) { segBox.dataset.k = k; segBox.innerHTML = App.segRows(segs, on, it.all, '看'); }
    };
    drawSegs();
    const metaLine = [it.by || siteName(it), metaText(it)].filter(Boolean).join('，');
    const fixBtn = canEst && it.site !== 'ted' ? btn('改位置', 'tx', () => openFixSheet(it, outLink), { 'data-a': 'fix', hidden: !(it.pos >= 1) }) : null;
    const metaRow = h('div', { class: 'vmeta-row' + (fixBtn && !fixBtn.hidden ? ' has-fix' : '') },
      h('p', { class: 'vmeta' }, metaLine),
      fixBtn
    );

    const wrap = h('div', { class: 'full-in' },
      h('div', { class: 'hd' }, btn('返回', '', leave), h('div', { class: 'two' }, capBtn, !file && wideBtn)),
      h('div', { class: 'frame' + (file ? ' own' : '') }, stage, cueBox, unwideBtn),
      h('div', { class: 'body' },
        h('h2', { class: 'vt' }, nameOf(it)),
        (it.one || it.ev || it.gain) && h('p', { class: 'vgain' }, it.one || it.ev || it.gain),
        metaRow,
        segBox,
        text,
        noteActs,
        h('div', { class: 'two vacts' }, btn(following() ? '看完了，下一条' : '看完了', 'tx', () => finish(true), { 'data-a': 'fin' }), outLink),
        list,
        copyBtn
      )
    );

    App.setFull('watch', wrap);
    view = { name: 'watch', token, it, draw: drawNotes };
    drawNotes();
    if (turned.matches) follow();

    /* 非报进度网站自动估位置；每日时长算法不变 */
    let interacted = false;
    const checkFrameFocus = () => {
      if (!canEst || interacted) return;
      const ifr = stage.querySelector('iframe');
      if (ifr && document.activeElement === ifr) interacted = true;
    };
    blurHandler = checkFrameFocus;
    addEventListener('blur', blurHandler);

    let lastTick = Date.now(), nTick = 0;
    meter = setInterval(() => {
      const now = Date.now(), gap = Math.min(3, (now - lastTick) / 1000); lastTick = now;
      checkFrameFocus();
      const visible = document.visibilityState === 'visible';
      const on = yt ? ytPlaying() : visible && it.site !== 'web';
      if (on) state.days[dayKey()] = todaySec() + gap;
      if (yt && on) {
        const t = ytTime(it); if (t > 0) it.pos = t;
      } else if (canEst && interacted && visible) {
        const nextPos = (it.pos || 0) + gap;
        it.pos = it.dur > 0 ? Math.min(it.dur, nextPos) : nextPos;
        if (fixBtn && fixBtn.hidden && it.pos >= 1) {
          fixBtn.hidden = false;
          metaRow.classList.add('has-fix');
        }
      }
      if (++nTick % 5 === 0 && (on || (canEst && interacted && visible))) save();
    }, 1000);

    if (!navigator.onLine) {
      fail('现在没有联网，视频要联网才能看。');
      return;
    }
    if (it.site === 'web') {
      const extLink = h('a', {
        class: 'go', href: it.vid, target: '_blank', rel: 'noopener',
        onclick: () => { it.opened = true; it.pos = 0; save(); }
      }, '去看');
      stage.replaceChildren(h('div', { class: 'card' },
        h('div', null, siteName(it) + ' 不能放在这里播，点开去原网站看，看完回来点下面的「看完了」。'),
        extLink));
      return;
    }
    if (it.site === 'ted' || it.site === 'vimeo') {
      const zh = it.lang === '中文' ? '' : 'lang/zh-cn/';
      stage.append(h('iframe', {
        src: it.site === 'ted'
          ? 'https://embed.ted.com/talks/' + zh + it.vid
          : 'https://player.vimeo.com/video/' + it.vid + '?texttrack=zh' + (resumeAt ? '#t=' + resumeAt + 's' : ''),
        allow: 'autoplay; fullscreen; encrypted-media; picture-in-picture',
        allowfullscreen: true,
        title: nameOf(it)
      }));
      return;
    }
    if (file) {
      const v = h('video', { playsinline: true, preload: 'auto', title: nameOf(it) });
      if (it.cc) v.append(h('track', { kind: 'subtitles', srclang: 'zh', label: '中文', src: it.cc }));
      v.src = it.vid;
      if (resumeAt) v.currentTime = resumeAt;
      /* 只放片段：到这段结尾跳下一段开头，最后一段放完停在这页；拖到片段外面就当要看那里，一直放下去 */
      const toPart = i => { part = i; it.done = 0; v.currentTime = segs[i][0]; it.pos = segs[i][0]; drawSegs(); };
      const endParts = () => { it.done = Date.now(); it.all = false; it.pos = 0; v.pause(); save(); drawSegs(); App.changed(); };
      const bound = () => {
        clearTimeout(edge);
        if (view.token !== token || !segs.length || it.all || it.done || v.paused || v.seeking) return;
        const rest = segs[part][1] - v.currentTime;
        if (rest > .03) { if (rest < .6) edge = setTimeout(bound, rest * 1000); return; }
        if (part + 1 < segs.length) { toPart(part + 1); save(); } else endParts();
      };
      v.ontimeupdate = () => { if (v.currentTime > 0 && !v.ended && !(segs.length && it.done)) it.pos = v.currentTime; bound(); };
      const moved = t => {
        if (!segs.length) return;
        const i = App.segAt(segs, t);
        it.done = 0; it.pos = t;
        if (i < 0) it.all = true; else part = i;
        drawSegs();
      };
      if (segBox) segBox.onclick = e => {
        const s = e.target.closest('[data-s]')?.dataset.s;
        if (!s || (s === 'all' && it.all)) return;
        it.all = s === 'all';
        if (it.all) { it.done = 0; it.pos = 0; v.currentTime = 0; drawSegs(); } else toPart(+s);
        save(); v.play().catch(() => {});
      };
      v.onloadedmetadata = () => {
        if (isFinite(v.duration)) it.dur = Math.round(v.duration);
        /* 有的苹果系统不认加载前设的起点，这里再对一次 */
        if (resumeAt && v.currentTime < resumeAt - 2) v.currentTime = resumeAt;
      };
      /* 字幕自己画在画面下面（横屏时压在画面上），字够大；只有进了系统全屏才交给系统显示 */
      const tr = v.textTracks[0];
      if (tr) {
        cueBox.hidden = false;
        const full = on => { tr.mode = on ? 'showing' : 'hidden'; };
        full(false);
        tr.oncuechange = () => { cueBox.textContent = [...(tr.activeCues || [])].map(c => c.text).join('\n'); };
        v.addEventListener('webkitbeginfullscreen', () => full(true));
        v.addEventListener('webkitendfullscreen', () => full(false));
        v.onfullscreenchange = () => full(document.fullscreenElement === v);
      }
      v.onplay = () => { App.pauseAudio(); if (segs.length && it.done) { if (it.all) it.done = 0; else toPart(0); } };
      v.onended = () => { if (view.token !== token) return; if (segs.length) endParts(); else finish(); };
      v.onerror = () => {
        if (view.token !== token || !v.hasAttribute('src')) return;
        stopPlayer(); fail(navigator.onLine ? '这条没取到，等一下再点。' : '现在没有联网，视频要联网才能看。');
      };
      stage.append(v, controls(v, wideBtn, moved));
      player = direct(v);
      if (turned.matches) follow(); // 图标这时才在页面上
      player.playVideo();
      /* 以前整条看到一半、停在片段外面的：先放片段，原来的位置给一个回去的口子 */
      if (segs.length && !it.all && was > 5 && was < it.dur - 5 && App.segAt(segs, was) < 0) toast('上次整条看到 ' + clock(was), '回到那里', () => { if (view.token === token) { v.currentTime = was; moved(was); v.play().catch(() => {}); } });
      return;
    }
    if (!yt) {
      const q = new URLSearchParams({ [it.vid.startsWith('av') ? 'aid' : 'bvid']: it.vid.replace(/^av/, ''), p: it.page, autoplay: 1, danmaku: 0, high_quality: 1 });
      if (resumeAt) q.set('t', resumeAt);
      stage.append(h('iframe', {
        src: 'https://player.bilibili.com/player.html?' + q,
        allow: 'autoplay; fullscreen; encrypted-media; picture-in-picture',
        allowfullscreen: true,
        title: nameOf(it)
      }));
      return;
    }

    if (away) {
      stage.replaceChildren(h('div', { class: 'card' },
        h('div', null, '在 YouTube 里看，看完回来点「' + (following() ? '看完了，下一条' : '看完了') + '」。'),
        btn('打开 YouTube', 'tx', () => goYouTube(it))));
      goYouTube(it);
      return;
    }

    /* 必须在点击的这一下里同步叫播放器开播，中间不能等任何东西 */
    const me = session = {
      began: false, shown: true,
      load(auto) {
        player = tube;
        const same = cued && !cued.bad && cued.id === it.vid && cued.at === resumeAt;
        cued = null;
        try {
          if (same) { if (!auto) tube.playVideo(); }
          else tube.loadVideoById({ videoId: it.vid, startSeconds: resumeAt });
          const f = tube.getIframe && tube.getIframe(); if (f) f.title = nameOf(it);
        } catch (e) {}
      },
      caps() {
        if (needCap) setCap();
        else try { tube.setOption('captions', 'track', {}); } catch (e) {}
      },
      state(v) {
        if (v === 1) {
          App.pauseAudio();
          if (!me.began) {
            me.began = true;
            const d = tube.getVideoData ? tube.getVideoData() : {};
            it.dur = Math.round(tube.getDuration() || it.dur);
            if (!it.title && d.title) it.title = str(d.title, 300);
            save(); me.caps();
          }
        } else if (v === 0 && me.began) finish();
      },
      error(code) {
        const d = tube.getVideoData ? tube.getVideoData() : null;
        if (view.token !== token || (d && d.video_id && d.video_id !== it.vid)) return;
        fail(code === 100 ? '这条视频已被删除，或设成了私享。' : code === 101 || code === 150 ? '作者不允许在别的网页里播放这条。' : 'YouTube 没能播放这条（代码 ' + code + '）。');
        stopPlayer();
      },
      offline() { if (view.token === token) { fail('连不上 YouTube，请检查网络后再试。'); stopPlayer(); } }
    };
    placeWide = on => (on ? tubeEl : stage.parentNode).append(cueBox);
    placeTube();
    if (tubeReady) me.load(false);
    else makeTube({ id: it.vid, at: resumeAt });
    runCue(it, cueBox, setCap);
  }

  /* ---------- 字幕文件解析 ---------- */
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
  function runCue(it, box, set) {
    clearInterval(cueTimer); const raw = readSub(it); if (!raw) return;
    const cues = parseSub(raw); box.hidden = state.cap !== 'zh';
    cueTimer = setInterval(() => {
      const t = ytTime(it), c = cues.find(x => t >= x[0] && t < x[1]), v = c ? c[2] : '';
      if (box.textContent !== v) box.textContent = v;
    }, 200);
    set();
  }

  /* ---------- 笔记 ---------- */
  /* 没记下的草稿，每个视频各一份：{ 视频: { text, at } }；6.7 以前所有视频共用一份 { id, text, at } */
  function drafts() {
    let d = null; try { d = JSON.parse(localStorage.getItem(KEY + '-draft')); } catch (e) {}
    return !d || typeof d !== 'object' ? {} : typeof d.id === 'string' ? { [d.id]: { text: d.text, at: d.at } } : d;
  }
  function keepDraft(id, d) {
    const all = drafts(); if (d) all[id] = d; else delete all[id];
    try { if (Object.keys(all).length) localStorage.setItem(KEY + '-draft', JSON.stringify(all)); else localStorage.removeItem(KEY + '-draft'); } catch (e) {}
  }
  const sortNotes = it => it.notes.sort((a, b) => (a.t == null ? 1e9 : a.t) - (b.t == null ? 1e9 : b.t) || a.at - b.at);
  function noteRow(it, n, redraw, seekFn) {
    const t = n.t == null ? '' : clock(n.t);
    return h('li', { class: 'note-row' },
      seekFn && t ? btn(t, 'nt', () => seekFn(n.t), { 'aria-label': '跳到 ' + t }) : t ? h('a', { class: 'nt', href: pageUrl(it, n.t), target: '_blank', rel: 'noopener' }, t) : h('span', { class: 'nt' }),
      h('p', null, n.ask && h('span', { class: 'ask' }, '问题：'), n.text),
      btn('删除', 'tx', () => {
        const i = it.notes.indexOf(n); if (i < 0) return redraw();
        it.notes.splice(i, 1); save(); redraw();
        toast('已删除这条笔记', '撤销', () => { it.notes.splice(i, 0, n); save(); redraw(); });
      })
    );
  }
  function askText(it) {
    const line = n => '- ' + (n.t == null ? '' : '[' + clock(n.t) + '] ') + n.text;
    const asks = it.notes.filter(n => n.ask), rest = it.notes.filter(n => !n.ask);
    return ['我在看这条视频：' + nameOf(it), pageUrl(it), '',
      asks.length ? '请回答下面的问题，先看我标的时间点前后讲了什么：\n' + asks.map(line).join('\n') : '请根据视频内容检查我的笔记，指出记错和漏掉的重点。',
      rest.length ? '\n我的笔记：\n' + rest.map(line).join('\n') : '',
      '\n如果你打不开视频或读不到字幕，直接告诉我，不要猜内容。'].join('\n');
  }

  /* ---------- 移出视频（不删 app-hist，撤销后自动回到历史原位） ---------- */
  function removeItem(it) {
    const at = state.items.indexOf(it), topic = it.topic || '自己加的';
    state.items.splice(at, 1); save();
    const remainInTopic = state.items.some(x => (x.topic || '自己加的') === topic);
    App.onVideoRemoved(topic, remainInTopic);
    toast('已移出「' + nameOf(it).slice(0, 16) + '」', '撤销', () => {
      if (!find(idOf(it))) state.items.splice(Math.min(at, state.items.length), 0, it);
      save();
      App.changed();
    });
  }

  /* ---------- 暴露给 queue.js ---------- */
  const toPart = (it, i) => { if (i >= 0 && it.segs?.[i] && it.site === 'file') { it.pos = it.segs[i][0]; it.done = 0; it.all = false; } };
  App.vid = {
    list: () => [...state.items].map((it, i) => ({ it, i }))
      .sort((a, b) => !a.it.topic - !b.it.topic || (b.it.want || 0) - (a.it.want || 0) || a.i - b.i) /* 刚说想看的排在主题最前 */
      .map(({ it }) => ({
        key: 'vid:' + idOf(it),
        id: idOf(it),
        site: it.site,
        topic: it.topic || '自己加的',
        title: nameOf(it),
        meta: metaText(it, false),
        len: lenOf(it), segs: it.segs || [], all: !!it.all,
        jump: jumps(it) ? jumpOf(it) : '', /* 去那边看的：时间是从哪开始，不是看到哪 */
        gain: it.gain || '',
        ev: it.ev || '',
        one: it.one, more: it.more, odd: it.odd, img: it.img, by: it.by, lang: it.lang, sub: it.sub, url: pageUrl(it),
        dur: it.dur || 0,
        pos: it.done || jumps(it) || it.site === 'web' || it.site === 'ted' ? 0 : (it.pos || 0),
        out: !!it.out,
        done: !!it.done,
        opened: !!it.opened,
        old: !!it.old,
        hasNotes: it.notes.length > 0,
        est: it.site === 'bili' || it.site === 'ted' || it.site === 'vimeo'
      })),
    /* 只能去 YouTube 看的：过去了就算看过，那边看到哪这里不知道 */
    open(id, opts) {
      const it = find(id); if (!it) return;
      toPart(it, opts.part);
      if (!it.out) return start(it, opts);
      it.opened = true; it.done = it.done || Date.now(); hist.touch('vid:' + id); save();
      goYouTube(it); App.changed();
    },
    /* 几段都要跳去看的：去过一段就算点开，都去过才算看过 */
    went(id, all) {
      const it = find(id); if (!it) return;
      it.opened = true; if (all) it.done = it.done || Date.now();
      hist.touch('vid:' + id); save();
    },
    /* 「视频」页清单里右滑「想看」：放进片单里它那个主题。返回撤回用的函数，放不了返回 null */
    want(x) {
      const f = parseLinks(x.url).found[0]; if (!f || !(f.site === 'yt' || f.site === 'ted' || f.site === 'file')) return null;
      pull();
      const id = idOf(f), had = find(id), was = had && { old: had.old, topic: had.topic, want: had.want };
      const it = had || blank(f);
      if (!had) {
        for (const k of ['title', 'by', 'lang', 'sub', 'src']) it[k] = str(x[k], 300);
        it.gain = str(x.text[0], 200); it.ev = str(x.ev || x.why, 400); it.dur = num(x.dur); it.segs = App.cleanSegs(x.segs, it.dur); it.out = f.site === 'yt'; Object.assign(it, extra(x));
        state.items.push(it);
      }
      if (!had || had.old) it.topic = str(x.topic, 40);
      it.old = false; it.want = Date.now(); save();
      return () => {
        pull();
        const now = find(id); if (!now) return;
        if (was) Object.assign(now, was);
        else if (now.opened || now.done || now.notes.length || hist.get('vid:' + id)) now.old = true;
        else state.items = state.items.filter(i => i !== now);
        save();
      };
    },
    /* 「今天」里的视频：YouTube 的直接过去看；能在这里放的在这里放，只进历史，不进片单 */
    linkKind(url) { const f = parseLinks(url).found[0]; return !f ? 'out' : f.site === 'yt' ? 'yt' : f.site === 'ted' || f.site === 'file' ? 'in' : 'out'; },
    jump(url, w) { const f = parseLinks(url).found[0]; return jumpText(f ? f.pos : 0, w); },
    jumpSeg,
    /* 片单里去 YouTube 的：从推荐的那一段或那一秒开始，去过就算看过 */
    leap(id) { const it = find(id); if (!it) return; this.went(id, true); goYouTube(it.segs?.length ? { ...it, pos: it.segs[0][0] } : it); },
    /* 从某一段的开头跳过去 */
    goAt(url, t) { const f = parseLinks(url).found[0]; if (f) goYouTube({ ...blank(f), pos: t }); },
    canSeg(url) { const f = parseLinks(url).found[0]; return !!f && (f.site === 'yt' || f.site === 'file'); },
    at(id) { const it = find(id); return it ? { pos: it.done ? 0 : it.pos, all: it.all } : null; },
    doneAt(id) { const it = find(id); return it ? it.done : 0; },
    linkId(url) { const f = parseLinks(url).found[0]; return f ? idOf(f) : ''; },
    openLink(x, opts) {
      const f = parseLinks(x.url).found[0]; if (!f) return;
      let it = find(idOf(f));
      if (f.site === 'yt') { goYouTube(x.segs?.length ? { ...blank(f), pos: x.segs[0][0] } : f.pos || !it ? blank(f) : it); return; }
      if (!it) {
        it = blank(f); it.old = true;
        for (const k of ['title', 'by', 'topic', 'lang', 'sub', 'src']) it[k] = str(x[k], 300);
        it.gain = str(x.text[0], 200); it.dur = num(x.dur); Object.assign(it, extra(x));
        state.items.push(it); save();
      }
      if (x.segs?.length) it.segs = App.cleanSegs(x.segs, it.dur || num(x.dur));
      toPart(it, opts.part);
      start(it, { from: 'today', ...opts });
    },
    isPick: id => !!state.got['pick|' + id],
    ready: () => picksReady || state.items.length > 0,
    remove(id) { const it = find(id); if (it) removeItem(it); },
    warm,
    openAddSheet,
    openMoveSheet,
    openMarkSheet,
    getBudget: () => state.budget,
    setBudget(v) {
      const s = String(v).trim();
      if (!/^\d+$/.test(s) || +s > 1440) { toast('请填 0 到 1440 之间的整数'); return false; }
      state.budget = +s; save(); return true;
    },
    todayMins: () => Math.floor(todaySec() / 60)
  };

  /* ---------- 启动与同步 ---------- */
  function fromHash() {
    if (!location.hash.startsWith('#add=')) return false;
    let t = ''; try { t = decodeURIComponent(location.hash.slice(5)); } catch (e) {}
    history.replaceState(null, '', location.pathname);
    if (t) {
      const r = addText(t);
      if (r.lastAdded && App.openTopic) App.openTopic('v', r.lastAdded.topic || '自己加的');
      else App.changed();
      toast(r.text || '没认出链接');
    }
    return true;
  }
  addEventListener('hashchange', fromHash);
  function syncStorage() {
    if (!pull()) return;
    if (view.name === 'home') App.changed();
    else if (view.draw) view.draw();
  }
  addEventListener('storage', e => { if (e.key === KEY) syncStorage(); });
  addEventListener('app-listening', () => { if (ytPlaying()) player.pauseVideo(); });
  addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save(); else syncStorage(); });

  state = load(); fromOld(); save();
  App.bootVid = () => { fromHash(); fromPicks(); };
  state.items.filter(i => i.site === 'yt' && !i.title).slice(0, 10).forEach(fillTitle);
})();
