/* 听：播客。播放、离线缓存、位置换算、文稿与题目逻辑沿用 3.0；
   播放页是底部升起的一小块，点击条目时在同一次点击里同步调用 play()，并保证正在播与画面显示始终为同一集。 */
'use strict';
(() => {
  if (typeof App === 'undefined') return;
  /* shows.json 是别人做的节目：声音直接用节目自己公开的播客地址（ext），不存到本机，没有题目 */
  const FEEDS = ['../episodes/index.json', '../episodes/shows.json'];
  const AUDIO = 'app-audio';
  const au = document.getElementById('au');
  const { store, hist, nav, esc, svg, fil, clock: mmss, lg } = App;
  const ICON = {
    no: svg('no'),
    done: svg('tick'),
    play: fil('play'),
    pause: fil('pause')
  };

  let eps = store.get('eps', []), pos = store.get('pos', {}), rate = store.get('rate', 1);
  let playingEp = null, doc = null, now = -1, epReady = eps.length > 0, lastFail = false;
  let earOpen = false, earEp = null, earWrap = null;
  const summaries = {};
  /* 播放区标题下面那行字：平时是一句话介绍；没取到、正在取、听完最后一集时，说明留在这里 */
  let note = null, slow = false, slowTimer, upNext = '';
  const say = (id, text, bad) => { note = { id, text, bad }; ui(); App.changed(); };
  const lineOf = e => note?.id === e.id ? note.text : slow && playingEp?.id === e.id ? '正在取声音…' : summaries[e.id] || '';
  const offline = e => { const s = e.ext ? '没联网，这档节目要联网听' : '没联网，这集还没存到本机'; say(e.id, s + '。连上后点播放。', true); if (!earOpen) App.toast(s); };
  function watchSlow() {
    clearTimeout(slowTimer);
    slowTimer = setTimeout(() => { slow = !au.paused && au.readyState < 3 && !dead; ui(); }, 1200);
  }

  /* 收听记录在几个标签页里各有一份，写之前先把别的页改过的并进来，不整份盖掉。
     base 是上次读写时的样子：只有别的页改了就用它的；两边都改了，位置用自己的，听到的题和答过的题合起来 */
  let base = {};
  const markPos = () => { base = {}; for (const id in pos) base[id] = JSON.stringify(pos[id]); };
  function pullPos() {
    const now = store.get('pos', {}), took = [];
    for (const id in now) {
      const b = now[id], was = base[id], mine = pos[id];
      if (!b || typeof b !== 'object' || JSON.stringify(b) === was) continue;
      if (!mine) pos[id] = b;
      else if (JSON.stringify(mine) === was) { for (const k in mine) delete mine[k]; Object.assign(mine, b); } // 别处拿着这个对象，原地换内容
      else {
        const old = was ? JSON.parse(was) : {};
        for (const k of ['got', 'pick']) if (b[k] || mine[k]) {
          const all = { ...b[k], ...mine[k] };
          for (const i in old[k]) if (!(i in (mine[k] || {}))) delete all[i]; // 自己点了「重答」的，不从别的页带回来
          mine[k] = all;
        }
        if (b.hit && mine.hit) mine.hit = [...new Set([...mine.hit, ...b.hit])];
        count1(mine);
      }
      took.push(id);
    }
    if (took.length) markPos();
    return took;
  }
  const count1 = p => { const g = Object.values(p.got || {}); if (g.length) { p.n = g.length; p.right = g.filter(Boolean).length; } };
  function keepPos() { pullPos(); store.set('pos', pos); markPos(); }

  /* 旧播客页收听记录：只读不写，并入 app-pos */
  (() => {
    const old = store.old('pos') || {}, imp = store.get('imp', {});
    for (const id in old) {
      const k = JSON.stringify(old[id]);
      if (imp[id] === k) continue;
      imp[id] = k;
      const a = pos[id], b = old[id];
      if (!b || typeof b !== 'object') continue;
      pos[id] = a ? {
        ...a, ...b,
        got: { ...a.got, ...b.got },
        pick: { ...a.pick, ...b.pick },
        hit: a.hit || b.hit ? [...new Set([...(a.hit || []), ...(b.hit || [])])] : undefined
      } : b;
      const g = Object.values(pos[id].got || {});
      if (g.length) { pos[id].n = g.length; pos[id].right = g.filter(Boolean).length; }
    }
    store.set('imp', imp); store.set('pos', pos); markPos();
    if (!store.get('last')) store.set('last', store.old('last'));
    if (!store.get('rate')) store.set('rate', rate = store.old('rate') || 1);
  })();

  const firstSentence = s => {
    if (!s || typeof s !== 'string') return '';
    const t = s.split(/[；。]/)[0].trim();
    return t ? t + '。' : '';
  };

  const dotsHtml = (e, g = {}) => (e.marks || []).map((t, i) =>
    `<i style="left:calc(9px + (100% - 18px) * ${t / e.duration})"${i in g ? ` class="${g[i] ? 'yes' : 'not'}"` : ''}></i>`).join('');
  const due = e => {
    const p = pos[e.id] || {}, M = e.marks || [];
    const m = p.done ? 1 / 0 : Math.max(p.t || 0, p.m || 0) * (p.d ? e.duration / p.d : 1);
    return (p.hit || M.map((t, i) => i).filter(i => p.t != null && M[i] <= m))
      .filter(i => i < M.length && !(i in (p.got || {})));
  };
  const series = g => {
    const l = eps.filter(e => (e.show || '其他') === g);
    return l.every(e => e.n || e.ord) ? l.sort((a, b) => (a.n || a.ord) - (b.n || b.ord)) : l;
  };
  const fit = (id, t, d) => {
    const n = (playingEp?.id === id ? playingEp : eps.find(e => e.id === id))?.duration;
    return d && n ? t * n / d : t;
  };
  const mixed = () => playingEp && !playingEp.ext && isFinite(au.duration) && Math.abs(au.duration - playingEp.duration) > 3;

  function applySummary(id, d) {
    const s = firstSentence(d && d.summary);
    if (!s || summaries[id] === s) return;
    summaries[id] = s;
    if (earEp?.id === id) ui();
  }

  const fetchingSum = new Set();
  async function loadSummary(e) {
    if (!e || summaries[e.id] || fetchingSum.has(e.id)) return;
    fetchingSum.add(e.id);
    try {
      if (window.caches) {
        const c = await caches.open(AUDIO);
        const hit = await c.match(e.json);
        if (hit) { applySummary(e.id, await hit.json()); return; }
      }
      const r = await fetch(e.json);
      if (r.ok) applySummary(e.id, await r.json());
    } catch (err) {}
    finally { fetchingSum.delete(e.id); }
  }

  function warmSummaries(id) {
    const ordered = orderedEps();
    const idx = ordered.findIndex(e => e.id === id);
    const pick = idx >= 0 ? [ordered[idx], ordered[idx + 1], ordered[idx - 1]] : ordered.slice(0, 2);
    for (const e of pick) if (e) loadSummary(e);
  }

  function orderedEps() {
    return [...new Set(eps.map(e => e.show || '其他'))]
      .sort((a, b) => !!series(b)[0].n - !!series(a)[0].n)
      .flatMap(g => series(g));
  }

  /* 他说整套听完了的主题：每台设备只记一次「听完」，停的位置、答过的题都不动；以后重听照常 */
  function heardAll(topics) {
    const H = store.get('heard', {});
    for (const g of Array.isArray(topics) ? topics : []) {
      const l = eps.filter(e => e.show === g);
      if (H[g] || !l.length || (playingEp?.show === g && !au.paused)) continue;
      for (const e of l) {
        const p = pos[e.id];
        if (p?.done) continue;
        const hit = due(e);
        pos[e.id] = { t: 0, ...p, hit, done: true };
      }
      H[g] = Date.now();
      keepPos(); store.set('heard', H);
    }
  }

  async function sync() {
    const got = await Promise.all(FEEDS.map(async f => {
      const base = /^https?:/.test(f) ? f : new URL('../', location.href).href;
      const r = await fetch(f, { cache: 'no-store' });
      if (!r.ok) throw 0;
      const j = await r.json(), l = j.episodes
        .filter(e => e && /^[\w-]+$/.test(e.id) && e.title && e.json && e.audio && e.duration > 0)
        .map(e => ({ ...e, json: new URL(e.json + '?r=' + e.rev + (e.doc ? '.' + e.doc : ''), base).href, audio: e.ext ? new URL(e.audio, base).href : new URL(e.audio + '?r=' + e.rev, base).href, feed: f }));
      l.heard = j.heard;
      return l;
    }).map(p => p.catch(() => null)));
    const bad = FEEDS.filter((f, i) => !got[i]);
    const seenIds = new Set();
    eps = [...got.filter(Boolean).flat(), ...eps.filter(e => bad.includes(e.feed))]
      .filter(e => !seenIds.has(e.id) && seenIds.add(e.id))
      .sort((a, b) => String(b.date + b.id).localeCompare(a.date + a.id));
    if (got[1]) heardAll(got[1].heard);
    epReady = true;
    lastFail = bad.length > 0 && !eps.length;
    hold();
    store.set('eps', eps);
    adopt();
    backs();
    renew();
    App.changed();
    warmSummaries((earEp && earEp.id) || (playingEp && playingEp.id));
    if (got[0]) keepOffline();
  }

  /* 正在听的旧声音本机就有、新声音还没存好：先接着放旧的，新的一版放在 fresh，存好（keepOffline）再换，网差也不断。
     开着文稿听完停住时也先留着，免得换版后又从头放 */
  let fresh = null;
  const rested = () => !!upNext && au.ended;

  function hold() {
    fresh = null;
    const i = playingEp ? eps.findIndex(e => e.id === playingEp.id) : -1, e = eps[i];
    if (!e || e.audio === playingEp.audio || dead) return;
    const heardOld = !au.paused || au.played.length;
    if (rested() || (heardOld && have.has(playingEp.audio) && !have.has(e.audio))) { fresh = e; eps[i] = playingEp; }
  }

  /* 从视频片单挪过来的：视频里看到哪、记的笔记都接过来（add 是音频比视频多出的片头秒数） */
  function adopt() {
    const M = store.get('moved', {});
    let n = 0;
    for (const id in M) {
      const m = M[id], e = eps.find(x => x.id === id), fix = t => Math.min(t > (e.from?.after || 0) ? t + (e.from?.add || 0) : t, e.duration - 2);
      if (!e || m.in) continue;
      m.in = 1; n++;
      if (!pos[id] && (m.pos >= 1 || m.done)) pos[id] = { t: m.done ? 0 : fix(m.pos), d: e.duration, done: !!m.done, hit: [] };
      m.notes = (m.notes || []).map(x => ({ ...x, t: x.t == null ? null : fix(x.t) }));
      if (m.at && !hist.get('ep:' + id)) hist.set('ep:' + id, m.at);
    }
    /* 5.4 以前，挪过来的那集第一次点播放可能从头响起，把视频里看到的位置盖掉。原来的位置还记在 moved 里：现在停在开头 30 秒内的，补回来，每集只补一次 */
    for (const id in M) {
      const m = M[id], e = eps.find(x => x.id === id), p = pos[id];
      if (!e || !m.in || m.re || playingEp?.id === id) continue;
      m.re = 1; n++;
      const t = m.pos > (e.from?.after || 0) ? m.pos + (e.from?.add || 0) : m.pos;
      if (p && !p.done && !m.done && t >= 60 && p.t < 30) Object.assign(p, { t: Math.min(t, e.duration - 2), d: e.duration });
    }
    if (n) { keepPos(); store.set('moved', M); }
    return n;
  }

  function settle() {
    if (!fresh) return;
    const e = fresh;
    fresh = null;
    eps = eps.map(x => x.id === e.id ? e : x);
    store.set('eps', eps);
  }

  function renew() {
    /* 这一集换了新声音：正在播也马上换过去，位置按总长折算（load 里做），不等他暂停 */
    if (playingEp && !dead) {
      const e = eps.find(x => x.id === playingEp.id);
      if (e && e.audio !== playingEp.audio) load(e.id, !au.paused);
    }
    /* 打开着的播放区、文稿和题目也换到新的一版 */
    const now2 = o => o && (playingEp?.id === o.id ? playingEp : eps.find(x => x.id === o.id && x.json !== o.json)) || o;
    earEp = now2(earEp);
    const was = readerEp;
    readerEp = now2(readerEp);
    if (page === 'text' && readerEp && readerEp.json !== was.json) { readerDoc = null; loadReaderBody(); }
    if (page === 'quiz') for (const a of allQuiz) {
      const e = eps.find(x => x.id === a.e.id);
      if (e && e.json !== a.e.json) getDoc(a.e = e).then(d => { a.doc = d; }).catch(() => {});
    }
  }

  const have = new Set();
  let haveReady = false, local = false, tried = false;
  if (window.caches) {
    caches.open(AUDIO).then(c => c.keys()).then(l => l.forEach(k => have.add(k.url)))
      .catch(() => {}).finally(() => { haveReady = true; });
  } else haveReady = true;

  async function keepOffline() {
    if (!window.caches) return;
    try {
      const c = await caches.open(AUDIO);
      const rest = eps.filter(e => (!pos[e.id]?.done || e.id === playingEp?.id) && e.id !== playingEp?.id);
      const old = fresh && playingEp;
      const cur = fresh || playingEp && (eps.find(e => e.id === playingEp.id) || playingEp);
      const keep = [...(cur ? [cur] : []), ...rest].slice(0, 30);
      const need = new Set([...keep.flatMap(e => e.ext ? [e.json] : [e.audio, e.json]), ...eps.filter(e => due(e).length).map(e => e.json)]);
      const using = old ? [old.audio, old.json] : [];
      for (const k of await c.keys()) {
        if (need.has(k.url) || using.includes(k.url)) have.add(k.url);
        else { have.delete(k.url); await c.delete(k); }
      }
      for (const u of need) {
        if (!await c.match(u)) {
          const r = await fetch(u);
          if (!r.ok) continue;
          try { await c.put(u, r); have.add(u); }
          finally {
            if (fresh?.audio === u && !rested()) {
              settle();
              renew();
              App.changed();
              for (const k of using) { have.delete(k); await c.delete(k); }
            }
          }
        }
      }
      for (const e of keep.slice(0, 8)) loadSummary(e);
    } catch (err) {}
  }

  /* ---------- 只放值得听的几段 ----------
     片段写在 shows.json（或清单那一条）的 segs 里。放到一段结尾跳到下一段开头，最后一段放完就停，不接下一集。
     点了「听完整一集」，或自己拖到片段外面，pos 里记 all，从那里一直放到真的结尾；点某一段就回到只放片段。 */
  let part = 0, halted = false, edge = null;
  const segsOf = e => !e ? [] : App.cleanSegs(e.segs || App.segsFor?.(e.id), e.duration);
  const bySeg = e => segsOf(e).length > 0 && !pos[e.id]?.all;
  /* 这一集从哪开始：停在某一段里就接着；停在片段外面（多半是以前整集听的），去它后面最近的一段，原来的位置留在「回到刚才的位置」 */
  function startAt(e) {
    const p = pos[e.id], t = p && !p.done && p.t > 0 ? Math.min(p.t * (p.d ? e.duration / p.d : 1), e.duration - 2) : 0;
    if (!bySeg(e)) return t;
    const l = segsOf(e);
    if (App.segAt(l, t) >= 0) return t;
    if (t > 5) back = [...back.filter(b => b.id !== e.id), { id: e.id, t, d: e.duration }].slice(-5);
    return (l.find(s => s[0] > t) || l[0])[0];
  }
  function toPart(i) {
    heard();
    part = i; halted = false;
    at = seen = segsOf(playingEp)[i][0];
    goTo(at);
    ui();
  }
  /* 声音自己报的时间约四分之一秒一次，快到结尾时另外掐一下表 */
  function bound() {
    clearTimeout(edge);
    if (!playingEp || dead || halted || au.paused || au.seeking || aim || !bySeg(playingEp)) return;
    const l = segsOf(playingEp), s = l[part];
    if (!s) { part = Math.max(0, App.segAt(l, au.currentTime)); return; }
    const rest = (s[1] - au.currentTime) / rate;
    if (rest > .03) { if (rest < .6) edge = setTimeout(bound, rest * 1000); return; }
    if (part + 1 < l.length) { toPart(part + 1); save(); App.changed(); } else endParts();
  }
  function endParts() {
    save(true);
    halted = true;
    au.pause();
    say(playingEp.id, segsOf(playingEp).length > 1 ? '这几段都听完了。' : '这一段听完了。');
  }
  /* 听完停住以后再点播放：有片段的从第一段重来 */
  function again() {
    if (!playingEp || !pos[playingEp.id]?.done || !segsOf(playingEp).length) return;
    const p = pos[playingEp.id];
    p.done = false; p.t = 0; keepPos();
    if (bySeg(playingEp)) toPart(0); else { halted = false; goTo(0); at = seen = 0; }
  }
  function playPart(e, i) {
    if (!navigator.onLine && haveReady && !have.has(e.audio)) return offline(e);
    const p = rec(e.id), all = i === 'all';
    if (all && p.all) return;
    if (all) p.all = 1; else delete p.all;
    save();
    Object.assign(p, { t: all ? 0 : segsOf(e)[i][0], d: e.duration, done: false });
    keepPos();
    hist.touch('ep:' + e.id);
    if (playingEp?.id === e.id && !dead) {
      note = null; upNext = '';
      if (all) { halted = false; at = seen = 0; aim = 0; au.currentTime = 0; } else toPart(i);
      want = true;
      au.play().catch(() => {});
    } else load(e.id, true);
    keepPos();
    ui(); App.changed();
  }

  /* 从存的位置接着放：有的浏览器在声音还没取到时不认跳转，会从头响起，接着把存好的位置盖掉。
     aim 是要去的位置，没到之前不存进度，取到声音后再跳；试 12 次都到不了（对方服务器不让跳），就照实从头放 */
  let aim = 0, aimed = 0;
  const goTo = t => { aim = t > 3 ? t : 0; aimed = 0; if (t > 0) au.currentTime = t; };
  /* 现在算在哪：还没跳到位时，按要去的位置算，不按播放器报的 0 */
  const spot = () => dead ? at : aim && au.currentTime < aim - 3 ? aim : au.currentTime;
  function landed() {
    if (!aim) return true;
    if (au.readyState < 1 || au.seeking) return false;
    if (au.currentTime >= aim - 3) { if (au.readyState > 2 || au.currentTime > aim + .3) aim = 0; return true; } // Safari 放着时 readyState 也可能停在 2，看时间真的在走就算到了
    if (++aimed > 12) { aim = 0; return true; }
    au.currentTime = aim;
    return false;
  }

  const source = l => { local = l; tried = false; au.src = playingEp.audio + (l && !playingEp.ext ? '&local' : ''); };

  /* play() 必须在点击内同步调用，不能等 json 取完再调 */
  function load(id, play) {
    settle();
    const e = eps.find(x => x.id === id);
    if (!e) return;
    save();
    if (earEp?.id === id) earEp = e;
    if (readerEp?.id === id && readerEp !== e) { if (readerEp.json !== e.json) readerDoc = null; readerEp = e; }
    playingEp = e; doc = null; now = -1; dead = false; count = ''; want = !!play; note = null; slow = false; upNext = '';
    source(have.has(e.audio) || !navigator.onLine);
    au.playbackRate = au.defaultPlaybackRate = rate;
    halted = false;
    seen = startAt(e);
    part = Math.max(0, App.segAt(segsOf(e), seen));
    at = seen;
    goTo(seen);
    /* 系统不让自己出声时，停在原位置等他点播放 */
    if (play) au.play().catch(err => { if (err.name === 'NotAllowedError' && playingEp === e) { want = false; ui(); App.changed(); } });
    store.set('last', id);
    backs();
    ui();
    media();
    if (page === 'text' && readerEp?.id === e.id) renderText('正在取文稿…');
    fetch(e.json).then(r => r.json()).then(d => {
      applySummary(e.id, d);
      if (playingEp === e) {
        doc = d;
        ui();
        if (page === 'text' && readerEp?.id === e.id) renderText();
      }
    }).catch(() => { if (playingEp === e && page === 'text' && readerEp?.id === e.id) renderText(); });
  }

  /* 记录从外面变了（合并备份、别的标签页听过）：装着的声音跟到新位置，免得接着把旧位置写回去 */
  function reseat() {
    const p = playingEp && pos[playingEp.id];
    if (!p || dead) return;
    if (p.done) au.pause();
    halted = !!p.done && segsOf(playingEp).length > 0;
    at = seen = startAt(playingEp);
    part = Math.max(0, App.segAt(segsOf(playingEp), at));
    aim = 0; goTo(at);
    if (!at) au.currentTime = 0;
  }
  /* 别的标签页写了记录 */
  function pulled() {
    const l = pullPos();
    if (!l.length) return;
    if (playingEp && au.paused && l.includes(playingEp.id)) reseat();
    ui(); App.changed();
  }
  addEventListener('storage', e => { if (e.key === 'app-pos') pulled(); });

  const rec = id => {
    const p = pos[id] ??= { t: 0, hit: [] };
    if (!p.hit) {
      const e = eps.find(x => x.id === id), g = p.got;
      p.got = {}; p.hit = e ? due(e) : []; p.got = g || {};
    }
    return p;
  };

  function heard() {
    if (!playingEp || dead || au.seeking || !landed() || au.currentTime <= seen || mixed()) return;
    const t = au.currentTime, p = rec(playingEp.id);
    (playingEp.marks || []).forEach((m, i) => { if (m > seen && m <= t && !p.hit.includes(i)) p.hit.push(i); });
    seen = t;
  }

  function save(done, just) { // just：刚按下暂停。这时位置以播放器为准，不跟着别的页跳
    if (!done && !just && !au.ended && playingEp && au.paused && pullPos().includes(playingEp.id)) reseat();
    heard();
    done = done || au.ended;
    if (halted && !done) return;
    if (!playingEp || !(done || au.currentTime) || (!done && aim && au.currentTime < aim - 3) || mixed()) return;
    const p = rec(playingEp.id), keep = !done && p.done && au.currentTime < 30;
    Object.assign(p, { t: done || keep ? 0 : au.currentTime, d: playingEp.duration, done: !!done || !!keep });
    if (done) { if (p.all) p.whole = 1; else delete p.whole; delete p.all; } // whole：听完的是整集，不只是那几段
    keepPos();
  }

  const dur = () => isFinite(au.duration) && au.duration || (playingEp ? playingEp.duration : 0);
  /* 自己挑了片段外面的地方，就当要听那里：不弹回来，从那里一直放下去 */
  const strayed = (e, t) => { const l = segsOf(e); if (!l.length) return -1; const i = App.segAt(l, t); if (i < 0) rec(e.id).all = 1; return i; };
  const seek = t => { heard(); at = seen = Math.max(0, Math.min(dur() - .3, t)); aim = 0; if (playingEp) { part = Math.max(0, strayed(playingEp, at)); if (halted) { halted = false; rec(playingEp.id).done = false; } } if (au.readyState < 3) goTo(at); au.currentTime = at; ui(); };

  /* 退、进 15 秒：放片段时不越过这一段的头，越过尾就是下一段 */
  function step(d) {
    let t = spot() + d;
    if (playingEp && bySeg(playingEp)) {
      const l = segsOf(playingEp), s = l[part] || l[0];
      if (t >= s[1]) { if (part + 1 < l.length) toPart(part + 1); else endParts(); return; }
      t = Math.max(s[0], t);
    }
    seek(t);
  }

  /* 「回到刚才的位置」栈 */
  let back = [].concat(store.get('back', [])), hop = 0;
  for (const b of back) b.d = b.d || pos[b.id]?.d || eps.find(e => e.id === b.id)?.duration;
  function backs() {
    store.set('back', back);
    const btn = document.getElementById('undo');
    if (!btn) return;
    const b = back.at(-1);
    btn.hidden = !b;
    if (b) {
      const e = eps.find(x => x.id === b.id);
      const curE = activeEp();
      btn.textContent = (curE && b.id === curE.id || !e ? '回到刚才的位置 ' : `回到《${e.title}》`) + mmss(fit(b.id, b.t, b.d));
    }
  }
  const drop = b => { back = back.filter(x => x !== b); backs(); };

  function jump(t, id = playingEp?.id) {
    if (!id) return;
    const t0 = spot();
    const old = back.find(b => b.id === playingEp?.id), same = playingEp?.id === id;
    const b = playingEp && (old && Date.now() - hop < 6e4 ? old : { id: playingEp.id, t: t0, d: playingEp.duration });
    const q = pos[id], was = q && !q.done && q.t > 5 && !same ? { id, t: q.t, d: q.d } : null;
    if (!same || dead) { const d = playingEp?.duration; load(id, true); if (same) t = fit(id, t, d); }
    seek(t); hop = Date.now();
    hist.touch('ep:' + id);
    if (earOpen && playingEp) {
      earEp = playingEp;
      if (!page) updateEarPoster();
    }
    if (was && !back.some(x => x.id === id)) back = [was, ...back];
    if (b && (b === old || t0 > 5 || !same) && !(same && Math.abs(fit(b.id, b.t, b.d) - t) < 5))
      back = back.filter(x => x.id !== b.id).concat(b).slice(-5);
    backs();
    App.changed();
  }

  function activeEp() {
    return earEp || playingEp || null;
  }
  const isShowingPlaying = () => !!(playingEp && activeEp()?.id === playingEp.id);

  function savedPosOf(e) {
    const p = pos[e.id];
    return p && !p.done && p.t > 0 ? Math.min(fit(e.id, p.t, p.d), e.duration) : 0;
  }

  let drag = false, dead = false, seen = 0, count = '';

  /* ---------- 播客播放条：从底部升起一小块，返回、往下划、点上面空处都能收起 ---------- */
  function earHeadHtml(e) {
    return `<article class="ep" data-k="ep:${esc(e.id)}">` +
      `<i aria-hidden="true">${e.n || (e.ext ? esc(e.title[0]) : '')}</i>` +
      `<div><h2>${esc(e.title)}</h2><p class="why">${esc(lineOf(e))}</p></div>` +
      `</article>`;
  }

  /* 声音还没重录、先写出来的更正：index.json 里那一集的 fix，{ date, items: [一句一条] } */
  const fixes = e => (Array.isArray(e?.fix?.items) ? e.fix.items : []).filter(t => typeof t === 'string' && t.trim());
  const fixHtml = (e, open) => { const l = fixes(e); return l.length ? `<details class="fix"${open ? ' open' : ''}><summary>这一集有 ${l.length} 处更正${svg('chev')}</summary><ol>${l.map(t => `<li>${esc(t)}</li>`).join('')}</ol><p>${e.fix.date ? esc(e.fix.date) + ' 更正，' : ''}声音里还是旧说法</p></details>` : ''; };

  function updateEarPoster() {
    if (!earWrap || !earEp) return;
    const fx = earWrap.querySelector('#fix');
    if (fx) fx.innerHTML = fixHtml(earEp);
    const stg = earWrap.querySelector('.ear-stage');
    if (stg) stg.innerHTML = earHeadHtml(earEp);
    warmSummaries(earEp.id);
    ui();
  }

  function buildEarDom(e) {
    const wrap = document.createElement('div');
    wrap.className = 'full-in';
    wrap.innerHTML =
      `<button type="button" id="ear-back">${svg('back')}返回</button>` +
      `<div class="ear-stage">${earHeadHtml(e)}</div><div id="fix">${fixHtml(e)}</div><div id="parts"></div>` +
      `<div class="ft">` +
        `<button type="button" id="undo" hidden></button>` +
        `<div class="sl"><input id="seek" type="range" min="0" max="1000" value="0" aria-label="进度"><span id="dots"></span></div>` +
        `<div class="tm"><span id="cur-t">0:00</span><span id="rem-t">-0:00</span></div>` +
        `<div class="ctl"><button type="button" id="back">退 15 秒</button><button type="button" class="pl" id="play" aria-label="播放">${ICON.play}</button><button type="button" id="docbtn" class="see">看文字</button></div>` +
      `</div>`;

    wrap.querySelector('#ear-back').onclick = leaveEar;
    wrap.querySelector('#parts').onclick = ev => { const b = ev.target.closest('[data-s]'), ae = activeEp(); if (b && ae) playPart(ae, b.dataset.s === 'all' ? 'all' : +b.dataset.s); };

    /* 往下划或往旁边划也能收起（进度条上的拖动不算） */
    let from = null;
    wrap.onpointerdown = ev => { from = ev.target.closest('.sl,.sgs,.fix') || App.two() ? null : { x: ev.clientX, y: ev.clientY, id: ev.pointerId }; };
    wrap.onpointermove = ev => {
      if (!from || ev.pointerId !== from.id) return;
      const dx = ev.clientX - from.x, dy = ev.clientY - from.y;
      if (dy > 0 && dy > Math.abs(dx)) wrap.style.transform = `translateY(${dy}px)`;
      if (Math.abs(dx) > 70 && Math.abs(dx) > 1.5 * Math.abs(dy)) { from = null; leaveEar(); }
    };
    wrap.onpointerup = wrap.onpointercancel = ev => {
      if (!from || ev.pointerId !== from.id) return;
      const dy = ev.clientY - from.y;
      from = null;
      wrap.style.transform = '';
      if (dy > 60 && ev.type === 'pointerup') leaveEar();
    };

    /* 进度条：点哪里就到哪里，按住也能拖。手势自己算（iPhone 自带滑块点空处不跳），键盘和旁白仍走原生滑块。 */
    const sk = wrap.querySelector('#seek'), sl = wrap.querySelector('.sl');
    const showDur = () => isShowingPlaying() ? dur() : (activeEp()?.duration || 0);
    const show = () => {
      drag = true;
      const d = showDur(), t = sk.value / 1000 * d;
      sk.style.setProperty('--p', sk.value / 10 + '%');
      wrap.querySelector('#cur-t').textContent = mmss(t);
      wrap.querySelector('#rem-t').textContent = '-' + mmss(Math.max(0, d - t));
    };
    const commit = () => {
      drag = false;
      const ae = activeEp(); if (!ae) return;
      const t = sk.value / 1000 * showDur();
      if (isShowingPlaying()) return jump(t);
      const p = rec(ae.id);
      p.t = Math.max(0, Math.min(Math.max(0, ae.duration - 0.3), t));
      p.d = ae.duration;
      p.done = false;
      strayed(ae, p.t);
      keepPos();
      ui();
    };
    sk.oninput = show;
    sk.onchange = commit;

    let finger = null, held = '';
    const toPoint = ev => {
      const r = sl.getBoundingClientRect(), half = 9;
      sk.value = Math.max(0, Math.min(1, (ev.clientX - r.left - half) / (r.width - half * 2))) * 1000;
      show();
    };
    sl.onpointerdown = ev => {
      if (finger != null || ev.button) return;
      finger = ev.pointerId;
      held = activeEp()?.id;
      sl.setPointerCapture(finger);
      toPoint(ev);
    };
    sl.onpointermove = ev => { if (ev.pointerId === finger) toPoint(ev); };
    sl.onpointerup = ev => {
      if (ev.pointerId !== finger) return;
      finger = null;
      /* 拖着的时候正好自动换到下一集：不把旧位置用到新一集上 */
      if (held !== activeEp()?.id) { drag = false; return ui(); }
      toPoint(ev);
      commit();
    };
    sl.onpointercancel = ev => { if (ev.pointerId === finger) { finger = null; drag = false; ui(); } };

    wrap.querySelector('#play').onclick = () => {
      const ae = activeEp();
      if (!ae) return;
      if (!isShowingPlaying()) {
        if (!navigator.onLine && haveReady && !have.has(ae.audio)) {
          offline(ae);
          return;
        }
        const p = pos[ae.id];
        if (p && p.done) { p.done = false; p.t = 0; keepPos(); }
        hist.touch('ep:' + ae.id);
        load(ae.id, true);
        App.changed();
        return;
      }
      if (dead) {
        if (!navigator.onLine && haveReady && !have.has(playingEp.audio)) {
          offline(playingEp);
          return;
        }
        return load(playingEp.id, true);
      }
      if (upNext && au.ended) return goNext(upNext);
      if (au.paused) {
        again();
        const p = pos[playingEp.id];
        if (p && p.done) { p.done = false; p.t = 0; keepPos(); au.currentTime = 0; seen = 0; }
        want = true;
        au.play().catch(() => {});
        App.changed();
      } else {
        au.pause();
      }
    };

    wrap.querySelector('#back').onclick = () => {
      const ae = activeEp(); if (!ae) return;
      if (isShowingPlaying()) {
        step(-15);
      } else {
        const p = rec(ae.id);
        const curT = savedPosOf(ae), l = bySeg(ae) ? segsOf(ae) : [], s = l[App.segAt(l, curT)] || l[0];
        p.t = Math.max(s ? s[0] : 0, curT - 15);
        p.d = ae.duration;
        p.done = false;
        keepPos();
        ui();
      }
    };

    wrap.querySelector('#docbtn').onclick = () => {
      const ae = activeEp(); if (!ae) return;
      openReader(due(ae).length ? 'quiz' : 'text', false, ae, false, true);
    };

    wrap.querySelector('#undo').onclick = () => {
      const b = back.at(-1); if (!b) return;
      drop(b);
      const target = eps.find(x => x.id === b.id);
      if (!target) return;
      earEp = target;
      hist.touch('ep:' + b.id);
      if (playingEp?.id !== b.id || dead) load(b.id, !au.paused || dead);
      seek(fit(b.id, b.t, b.d));
      updateEarPoster();
      backs();
      App.changed();
    };

    return wrap;
  }

  function closeEarUI() {
    if (earEp) App.followTopic(earEp.show || '其他');
    earOpen = false;
    earWrap = null;
    App.setFull('');
    App.changed();
  }

  function leaveEar() {
    if (!earOpen) return;
    closeEarUI();
    nav.pop(1);
  }

  /* 点播放条上面的空处收起；刚打开的一瞬间不算，免得连点两下又关掉 */
  let openedAt = 0;
  document.getElementById('full').addEventListener('click', ev => {
    if (earOpen && !page && !App.two() && ev.target.id === 'full' && Date.now() - openedAt > 400) leaveEar();
  });

  /* 在点击里同步调用 play()，iPhone 才肯出声 */
  function startPlay(e) {
    const id = e.id;
    if (playingEp?.id === id && !au.paused && !dead) {
      /* 已在播这一集：不打断声音 */
    } else if (!navigator.onLine && haveReady && !have.has(e.audio)) {
      offline(e);
    } else if (playingEp?.id === id && !dead) {
      again();
      const p = pos[id];
      if (p && p.done) { p.done = false; p.t = 0; keepPos(); au.currentTime = 0; seen = 0; }
      want = true;
      au.play().catch(() => {});
    } else {
      const p = pos[id];
      if (p && p.done) { p.done = false; p.t = 0; keepPos(); }
      load(id, true);
    }
  }

  function openPlayer(id, opts = {}) {
    const e = eps.find(x => x.id === id);
    if (!e) return;
    const autoPlay = !!opts.autoPlay;
    hist.touch('ep:' + id);
    earEp = e;

    if (opts.part >= 0 && segsOf(e)[opts.part]) playPart(e, opts.part);
    else if (autoPlay) {
      startPlay(e);
    } else if (!playingEp || (au.paused && playingEp.id !== id)) {
      if (navigator.onLine || !haveReady || have.has(e.audio)) load(id, false);
    }

    earWrap = buildEarDom(earEp);
    if (!earOpen) {
      earOpen = true;
      if (opts.replaceNav) nav.replace(closeEarUI);
      else nav.push(closeEarUI);
    }
    App.setFull('ear', earWrap);
    openedAt = Date.now();
    warmSummaries(earEp.id);
    ui();
    App.changed();
  }

  function ui() {
    const ae = activeEp();
    const same = isShowingPlaying();
    const sk = document.getElementById('seek');
    if (sk && ae) {
      const t = same && !dead ? spot() : savedPosOf(ae);
      const why = earWrap?.querySelector('.why'), line = lineOf(ae);
      if (why && why.textContent !== line) why.textContent = line;
      why?.classList.toggle('note', note?.id === ae.id);
      const d = same ? dur() : (ae.duration || 0);
      const playBtn = document.getElementById('play');
      const isPlayingThis = same && !au.paused && !dead;
      playBtn.innerHTML = isPlayingThis ? ICON.pause : ICON.play;
      playBtn.setAttribute('aria-label', isPlayingThis ? '暂停' : '播放');
      if (!drag) {
        sk.value = d ? t / d * 1000 : 0;
        sk.style.setProperty('--p', (d ? t / d * 100 : 0) + '%');
        document.getElementById('cur-t').textContent = mmss(t);
        document.getElementById('rem-t').textContent = '-' + mmss(Math.max(0, d - t));
      }
      const p = pos[ae.id] || {};
      const n = due(ae).length;
      const docBtn = document.getElementById('docbtn');
      docBtn.textContent = ae.ext && !hasWords(ae) ? '看章节' : '看文字';
      const dotsEl = document.getElementById('dots');
      const segs = segsOf(ae), all = !!p.all, on = !segs.length || all || p.done ? -1 : same && !dead ? part : App.segAt(segs, t);
      const box = document.getElementById('parts'), k = segs.length ? JSON.stringify([ae.id, on, all, segs]) : '';
      if (box && box.dataset.k !== k) { box.dataset.k = k; box.innerHTML = k ? App.segRows(segs, on, all, '听') : ''; }
      const sig = `${ae.id}|${k}|${n}|${Object.entries(p.got || {}).map(([k, v]) => k + ':' + v).join(',')}`;
      if (dotsEl.dataset.sig !== sig) {
        dotsEl.dataset.sig = sig;
        dotsEl.innerHTML = segs.map(s => `<b style="left:calc(9px + (100% - 18px) * ${s[0] / ae.duration});width:calc((100% - 18px) * ${(s[1] - s[0]) / ae.duration})"></b>`).join('') + dotsHtml(ae, p.got);
      }
      backs();
    }

    if (playingEp) {
      const p = pos[playingEp.id] || {};
      const c = due(playingEp).length + '/' + Object.keys(p.got || {}).length + playingEp.id;
      if (c !== count) { count = c; App.changed(); }
      const b = back.find(x => x.id === playingEp.id);
      if (b && !au.paused && !au.seeking && au.currentTime >= fit(b.id, b.t, b.d) && au.currentTime < fit(b.id, b.t, b.d) + 2) drop(b);
    }
    drawReaderBar();
    follow();
  }

  /* 锁屏/耳机按键：始终控制正在响的 playingEp */
  function media() {
    if (!('mediaSession' in navigator) || !playingEp) return;
    const m = navigator.mediaSession;
    m.metadata = new MediaMetadata({
      title: playingEp.title,
      artist: playingEp.show || App.conf.name,
      artwork: [{ src: '../icon-512.png', sizes: '512x512', type: 'image/png' }]
    });
    for (const [a, f] of Object.entries({
      play: () => { if (upNext && au.ended) goNext(upNext); else { again(); au.play(); } },
      pause: () => au.pause(),
      seekbackward: () => step(-15),
      seekforward: () => step(15),
      seekto: d => seek(d.seekTime)
    })) try { m.setActionHandler(a, f); } catch (err) {}
  }

  let lastSave = 0, at = 0, want = false, failedAt = 0;
  au.onplaying = () => { want = true; tried = false; slow = false; if (note?.id === playingEp?.id) note = null; ui(); };
  au.onwaiting = watchSlow;
  au.onseeking = () => { if (!aim) seen = at = au.currentTime; };
  au.ontimeupdate = () => {
    if (!landed()) return;
    if (!au.error) at = au.currentTime;
    if (!au.paused) heard();
    bound();
    freshSt();
    ui();
    if (Date.now() - lastSave > 4000) { lastSave = Date.now(); if (!au.paused) save(); }
  };
  au.onplay = () => { want = true; watchSlow(); dispatchEvent(new Event('app-listening')); ui(); App.changed(); };
  au.onloadedmetadata = () => { landed(); ui(); renew(); };
  au.oncanplay = () => landed();
  au.onpause = () => { if (!au.error) want = false; ui(); if (!au.ended) { save(false, true); renew(); App.changed(); } };
  function goNext(id) {
    hist.touch('ep:' + id);
    load(id, true);
    if (earOpen && playingEp) {
      earEp = playingEp;
      if (!page) updateEarPoster();
    }
    App.changed();
  }
  au.onended = () => {
    /* 播完自动放本主题下一集；没有就放下一个主题的；全部听完就停。
       正看着文稿或题目时也停：声音不能自己跳到下一集，眼前的题还是这一集的。再点播放才接着下一集；锁屏在听的照常连播 */
    const ended = playingEp, parts = ended && bySeg(ended);
    if (parts) return endParts();
    save(true);
    if (!ended) return;
    if (segsOf(ended).length) { halted = true; say(ended.id, '听完了。'); return; }
    const nextKey = App.nextPodcast ? App.nextPodcast('ep:' + ended.id) : '';
    if (nextKey && nextKey.startsWith('ep:')) {
      const next = eps.find(e => e.id === nextKey.slice(3));
      if (page && !document.hidden && next) {
        say(ended.id, `这集听完了，点播放接着听${next.show !== ended.show ? `「${next.show || '其他'}」` : next.n ? `第 ${next.n} 集` : '下一集'}`);
        upNext = next.id;
      } else goNext(nextKey.slice(3));
    } else {
      const left = series(ended.show || '其他').filter(e => !pos[e.id]?.done && !e.old);
      say(ended.id, !left.length ? '全部听完了。' : '听到最后一集了，还有' + (left.length <= 3 && left.every(e => e.n) ? `第 ${left.map(e => e.n).join('、')} 集` : ` ${left.length} 集`) + '没听。');
    }
    freshSt();
    ui();
    App.changed();
  };
  au.onerror = () => {
    if (playingEp && !tried) {
      const t = aim || at, on = want;
      source(!local); tried = true;
      au.playbackRate = au.defaultPlaybackRate = rate;
      if (t > 1) goTo(t);
      if (on) au.play().catch(() => {});
      return;
    }
    if (playingEp) {
      dead = true; slow = false; failedAt = Date.now();
      if (!navigator.onLine) offline(playingEp);
      else say(playingEp.id, '声音没取到。看看网络，再点播放。', true);
    }
    dead = true;
  };
  au.onseeked = () => save();
  /* 本来在播、因为断网停下的：3 分钟内连上、页面也正开着，才自己接着放；否则等人点，免得过很久手机突然出声 */
  addEventListener('online', () => { if (dead && want && playingEp && !document.hidden && Date.now() - failedAt < 18e4) load(playingEp.id, true); sync(); });
  addEventListener('pagehide', () => save());
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); else { pulled(); if (playingEp) ui(); if (page === 'text' && !free) follow(true); sync(); } });

  /* 全屏文稿与题目页 */
  let page = '', total = false, allQuiz = [], readerEp = null, readerDoc = null, readerFromEar = false, turn = 0;
  let bodyEl = null, segEl = null;

  const getDoc = e => (e === playingEp && doc) ? Promise.resolve(doc) : fetch(e.json).then(r => r.json()).then(d => { applySummary(e.id, d); return d; });

  const stOf = (e, i) => i in (pos[e.id]?.got || {}) ? '' : due(e).includes(i) ? '待答' : pos[e.id]?.done ? '跳过了，想答也行' : '还没讲到，想答也行';
  /* 题目页开着时，讲到哪题，哪题的「还没讲到」就换成「待答」 */
  function freshSt() {
    if (page !== 'quiz' || !bodyEl) return;
    for (const q of bodyEl.querySelectorAll('.q[data-i]')) {
      const e = eps.find(x => x.id === q.dataset.e), el = q.querySelector('.st').lastElementChild, v = e ? stOf(e, +q.dataset.i) : '';
      if (el.textContent !== v) el.textContent = v;
    }
  }

  function quizCard(e, d, i) {
    const q = d.quiz[i], p = pos[e.id] || {}, open = i in (p.got || {}), k0 = p.pick?.[i], ok = p.got?.[i];
    return `<section class="q" data-e="${esc(e.id)}" data-i="${i}"><div class="st"><span>第 ${i + 1} 题</span><span>${stOf(e, i)}</span></div><p class="qt">${esc(q.q)}</p>` +
      q.options.map((o, k) => `<button type="button" class="o${open && k === q.answer ? ' y' : open && k === k0 ? ' n' : ''}" data-k="${k}"${open ? ' disabled' : ''}><em>${open && k === q.answer ? ICON.done : open && k === k0 ? ICON.no : k + 1}</em><span>${esc(o)}</span></button>`).join('') +
      (open ? `<div class="why">${ok ? '<b>答对了。</b>' : '<b class="x">答错了。</b>'}${esc(q.explain)}</div><div class="qfoot"><button type="button" class="tx" data-go="hear">重听这段</button><button type="button" class="tx" data-go="redo">重做</button></div>` : '') + '</section>';
  }
  const sayCard = d => d.say ? `<section class="q"><div class="st"><span>自己讲一遍</span></div><p class="qt">${esc(d.say)}</p><p class="why">用语音讲一遍，看看有没有讲漏的地方。</p></section>` : '';

  function renderQuiz() {
    if (!bodyEl) return;
    bodyEl.innerHTML = (total ? '<h2>攒下没答的题</h2>' : '') +
      (allQuiz.map(a => (total ? `<h3>${esc(a.e.title)}</h3>` : `<h2>${esc(a.e.title)}</h2>`) +
        a.ids.map(i => quizCard(a.e, a.doc, i)).join('') + sayCard(a.doc)).join('') || '<p class="msg">题目没取到，检查网络。</p>');
  }

  function answer(b) {
    const q = b.closest('.q'), e = eps.find(x => x.id === q.dataset.e), i = +q.dataset.i;
    const item = allQuiz.find(a => a.e.id === q.dataset.e);
    if (!e || !item) return;
    const d = item.doc, p = rec(e.id);
    if (b.dataset.go === 'hear') {
      const t0 = i ? d.quiz[i - 1].t : 0;
      const t = Math.max(t0, ...(d.chapters || []).filter(c => c.seg <= d.quiz[i].seg && c.t != null).map(c => c.t));
      jump(fit(e.id, t, d.duration), e.id);
      au.play().catch(() => {});
      return;
    }
    p.got ??= {}; p.pick ??= {};
    if (b.dataset.go === 'redo') { delete p.got[i]; delete p.pick[i]; }
    else { p.pick[i] = +b.dataset.k; p.got[i] = p.pick[i] === d.quiz[i].answer; }
    const g = Object.values(p.got);
    p.n = g.length; p.right = g.filter(Boolean).length;
    keepPos();
    q.outerHTML = quizCard(e, d, i);
    App.changed();
    ui();
  }

  const clean = t => t.replace(/\[[\d\s,，、]+\]/g, '');
  function times(d) {
    const L = d.transcript;
    if (L.every(s => s.t != null)) return L.map(s => s.t);
    const n = L.map(s => clean(s.text).length), sum = n.reduce((a, b) => a + b, 0) || 1;
    let k = 0;
    const totalDur = (readerEp && readerEp.duration) || dur();
    return n.map(x => { const t = k / sum * totalDur; k += x; return t; });
  }

  /* 一句一句的清单：{ i 第几段, t 开始秒 }。录音换过、还没重新对时间的，没有句子时间，就按段跟 */
  let lines = [];
  const hasWords = e => !e.ext;
  const cite = t => esc(t).replace(/\[([\d\s,，、]+)\]/g, '<sup>$1</sup>');
  function linesHtml(d) {
    const T = times(d), ch = new Map((d.chapters || []).map(c => [c.seg, c.title]));
    lines = [];
    return d.transcript.map((s, i) => {
      const k = Array.isArray(s.k) && s.k.length > 1 && s.k.every((x, n) => x[0] >= 0 && x[0] < s.text.length && x[1] >= s.t - .01 && x[1] < s.t + s.d && (!n || (x[0] > s.k[n - 1][0] && x[1] > s.k[n - 1][1]))) ? s.k : [[0, T[i]]];
      return (ch.has(i) ? `<h3>${esc(ch.get(i))}</h3>` : '') + `<p class="line${s.sp === 'B' ? ' b' : ''}">` + k.map((x, n) => {
        lines.push({ t: x[1] });
        return `<span class="sn" role="button" tabindex="0" data-i="${lines.length - 1}">${cite(s.text.slice(x[0], k[n + 1]?.[0]))}</span>`;
      }).join('') + '</p>';
    }).join('');
  }

  function renderText(wait = '文稿没取到，检查网络。') {
    if (!bodyEl) return;
    const d = readerEp === playingEp ? (doc || readerDoc) : readerDoc;
    if (!d) { bodyEl.innerHTML = `<p class="msg">${wait}</p>`; return; }
    const mine = store.get('moved', {})[readerEp.id]?.notes || [];
    bodyEl.innerHTML = `<h2>${esc(d.title)}</h2>` + fixHtml(readerEp, true) +
      (mine.length ? '<h3>你记的</h3>' + mine.map(n => `<p class="line"><span class="sn" role="button" tabindex="0" data-t="${n.t ?? 0}">${esc((n.ask ? '想问：' : '') + n.text)}</span></p>`).join('') + '<h3>章节</h3>' : '') +
      linesHtml(d) +
      (d.sources?.length ? '<h3>来源</h3><ol>' + d.sources.map(s => `<li value="${+s.n}">${/^https?:/.test(s.url) ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title || s.url)}</a>` : esc(s.title)}<small>${esc([s.date, s.note].filter(Boolean).join(' · '))}</small></li>`).join('') + '</ol>' : '') +
      (/^IndexTTS/.test(d.voices?.A || '') ? '<p class="cred">配音由 IndexTTS-2.5 生成，原模型权利人不对本作品背书或担保</p>' : /^豆包/.test(d.voices?.A || '') ? '<p class="cred">豆包 AI 配音，不是真人录音</p>' : '');
    now = -1;
    follow(true);
  }

  function follow(jumpView) {
    if (page !== 'text' || !bodyEl || !readerEp || playingEp !== readerEp) return;
    const d = doc || readerDoc;
    if (!d) return;
    const i = lines.findLastIndex(l => l.t <= au.currentTime + .05);
    if (i === now && !jumpView) return;
    now = i;
    bodyEl.querySelector('.sn.now')?.classList.remove('now');
    const l = bodyEl.querySelector(`.sn[data-i="${i}"]`);
    if (l) {
      l.classList.add('now');
      if (!free) toMiddle(l, jumpView);
    }
    floats();
  }
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  function toMiddle(l, atOnce) {
    const r = l.getBoundingClientRect(), b = bodyEl.getBoundingClientRect();
    bodyEl.scrollTo({ top: bodyEl.scrollTop + r.top - b.top - (b.height - Math.min(r.height, b.height)) / 2, behavior: atOnce || calm.matches ? 'auto' : 'smooth' });
  }
  /* 自己翻开了就不跟，点「回到正在讲的地方」才接着跟；跳过一句后，能一步退回 */
  let free = false, hopped = null, hopTimer;
  function floats() {
    const f = document.getElementById('reader-float');
    if (!f) return;
    const live = page === 'text' && readerEp && playingEp === readerEp && !dead, l = live && free && bodyEl.querySelector('.sn.now');
    let far = false;
    if (l) { const r = l.getBoundingClientRect(), b = bodyEl.getBoundingClientRect(); far = r.bottom < b.top + 8 || r.top > b.bottom - 60; }
    if (hopped && (!live || hopped.id !== readerEp.id || Date.now() - hopped.at > 30000)) hopped = null;
    const html = (hopped ? `<button type="button" data-f="undo">退回 ${mmss(hopped.t)}</button>` : '') + (free && live ? `<button type="button" data-f="here">${far ? '回到正在讲的地方' : '接着跟'}</button>` : '');
    if (f.dataset.h !== html) { f.dataset.h = html; f.innerHTML = html; f.hidden = !html; }
  }
  function hear(t) {
    const same = playingEp?.id === readerEp.id && !dead, t0 = same ? spot() : 0;
    free = false;
    jump(t, readerEp.id);
    hopped = same && Math.abs(t0 - t) > 1 ? { id: readerEp.id, t: hopped && Date.now() - hopped.at < 30000 && hopped.id === readerEp.id ? hopped.t : t0, at: Date.now() } : null;
    clearTimeout(hopTimer); if (hopped) hopTimer = setTimeout(floats, 30050);
    au.play().catch(() => {});
    follow(true);
    floats();
  }

  /* 看文稿、做题时，底下留一条正在播的，能直接暂停 */
  function drawReaderBar() {
    const m = document.getElementById('reader-mini');
    if (!m) return;
    m.hidden = !playingEp;
    if (!playingEp) return;
    const on = !au.paused && !dead, k = playingEp.id + on, b = m.querySelector('.pp');
    if (m.dataset.k !== k) {
      m.dataset.k = k;
      b.innerHTML = on ? ICON.pause : ICON.play;
      b.setAttribute('aria-label', on ? '暂停' : '播放');
      m.querySelector('b').textContent = playingEp.title;
    }
    const t = dead ? savedPosOf(playingEp) : spot();
    m.querySelector('small').textContent = note?.id === playingEp.id ? note.text : (on ? '正在播，' : '停在 ') + mmss(t);
    m.querySelector('u').style.width = t / playingEp.duration * 100 + '%';
  }

  function hideReader() {
    const backToEar = readerFromEar && earOpen, on = playingEp && (fromLive || readerEp?.id === playingEp.id);
    turn++; page = ''; allQuiz = []; total = false; readerEp = null; readerDoc = null; readerFromEar = false; bodyEl = null; segEl = null;
    if (backToEar) {
      if (on) earEp = playingEp; // 从没在放的那集进来、也没在里面点播放，就回那一集
      earWrap = buildEarDom(earEp);
      App.setFull('ear', earWrap);
      warmSummaries(earEp.id);
      ui();
    } else {
      App.setFull('');
      App.changed();
    }
  }

  function shutReader() {
    if (!page) return;
    hideReader();
    nav.pop(1);
  }

  function updateSeg() {
    if (!segEl) return;
    segEl.hidden = total || !!readerEp?.ext || !(readerEp?.marks || []).length;
    const n = !total && readerEp ? due(readerEp).length : 0;
    segEl.querySelector('[data-m=quiz]').textContent = n ? `题目，${n} 道没答` : '题目';
    for (const b of segEl.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.m === page));
  }

  async function loadReaderBody() {
    const my = ++turn;
    updateSeg();
    if (!bodyEl) return;
    bodyEl.scrollTop = 0; bodyEl.classList.toggle('words', page === 'text'); floats();
    if (page === 'text') {
      if (readerEp === playingEp && doc) { readerDoc = doc; return renderText(); }
      renderText('正在取文稿…');
      try {
        const d = await getDoc(readerEp);
        if (my === turn && page === 'text') { readerDoc = d; if (readerEp === playingEp) doc = d; renderText(); }
      } catch (err) {
        if (my === turn && page === 'text') renderText();
      }
      return;
    }
    allQuiz = [];
    bodyEl.innerHTML = '<p class="msg">正在取题目…</p>';
    const L = total ? eps.filter(e => due(e).length) : [readerEp];
    const l = (await Promise.all(L.map(e => getDoc(e).then(d => ({ e, doc: d, ids: total ? due(e) : (d.quiz || []).map((_, i) => i) })).catch(() => null)))).filter(Boolean);
    if (my === turn && page === 'quiz') { 
      allQuiz = l; renderQuiz();
      /* 直接停在第一道待答的题上 */
      const first = !total && due(readerEp)[0];
      if (first) bodyEl.querySelector(`.q[data-i="${first}"]`)?.scrollIntoView();
    }
  }

  let fromLive = false;
  function openReader(kind, every, targetEp, replaceNav, fromEar) {
    readerEp = targetEp || activeEp();
    if (!every && !readerEp) return;
    /* 节目单刷新会换掉对象；是正在放的同一集，就用正在放的那个，文稿才跟着亮 */
    if (readerEp && playingEp?.id === readerEp.id && playingEp.json === readerEp.json) readerEp = playingEp;
    fromLive = !!playingEp && readerEp?.id === playingEp.id;
    page = kind;
    total = !!every;
    readerFromEar = !!fromEar;
    readerDoc = (readerEp && readerEp === playingEp) ? doc : null;

    const wrap = document.createElement('div');
    wrap.className = 'full-in reader';
    wrap.innerHTML =
      `<div class="hd"><button type="button" id="reader-close">返回</button></div>` +
      `<div class="seg-wrap" id="reader-seg"><div class="seg"><button type="button" data-m="text" aria-pressed="${kind === 'text'}">文字</button><button type="button" data-m="quiz" aria-pressed="${kind === 'quiz'}">题目</button></div></div>` +
      `<div class="body" id="reader-body"></div>` +
      `<div class="float" id="reader-float" hidden></div>` +
      `<div class="mini" id="reader-mini" hidden><button type="button" class="pp" aria-label="播放"></button><div><b></b><small></small></div><u></u></div>`;

    if (replaceNav) nav.replace(hideReader);
    else nav.push(hideReader);
    App.setFull('reader', wrap);

    bodyEl = wrap.querySelector('#reader-body');
    segEl = wrap.querySelector('#reader-seg');
    wrap.querySelector('#reader-close').onclick = shutReader;
    wrap.querySelector('#reader-mini .pp').onclick = () => { if (dead) load(playingEp.id, true); else App.ep.toggle(); };
    drawReaderBar();
    segEl.onclick = e => {
      const b = e.target.closest('button[data-m]');
      if (!b || b.dataset.m === page) return;
      page = b.dataset.m;
      loadReaderBody();
    };
    free = false; hopped = null;
    for (const ev of ['touchmove', 'wheel']) bodyEl.addEventListener(ev, () => { if (page === 'text') { free = true; floats(); } }, { passive: true });
    bodyEl.addEventListener('scroll', () => { if (free) floats(); }, { passive: true });
    bodyEl.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.classList.contains('sn')) e.target.click(); });
    wrap.querySelector('#reader-float').onclick = e => {
      const f = e.target.closest('[data-f]')?.dataset.f;
      if (f === 'here') { free = false; follow(true); }
      else if (f === 'undo') { const b = back.at(-1); const t = hopped.t; hopped = null; free = false; if (b?.id === readerEp.id) drop(b); seek(t); follow(true); }
      floats();
    };
    bodyEl.onclick = e => {
      const b = e.target.closest('button,.sn'); if (!b) return;
      if (b.closest('.q')) return answer(b);
      if (!b.classList.contains('sn') || String(getSelection())) return;
      hear(b.dataset.t ? +b.dataset.t : lines[+b.dataset.i].t);
    };

    loadReaderBody();
  }

  /* 暴露给 queue.js 与 watch.js */
  App.pauseAudio = () => au.pause();
  App.ep = {
    adopt() { if (adopt()) App.changed(); },
    has: id => eps.some(e => e.id === id),
    list: () => orderedEps().map(e => {
      const p = pos[e.id], w = due(e).length;
      let pSec = p && !p.done && p.t >= 1 ? Math.min(fit(e.id, p.t, p.d), e.duration) : 0;
      if (playingEp?.id === e.id && !au.paused && !dead && !p?.done) pSec = Math.max(pSec, au.currentTime);
      return {
        key: 'ep:' + e.id,
        id: e.id,
        topic: e.show || '其他',
        n: e.n || 0,
        ext: !!e.ext,
        old: !!e.old,
        title: e.title,
        meta: lg(e.duration),
        gain: summaries[e.id] || '',
        ev: typeof e.ev === 'string' ? e.ev.slice(0, 400) : '',
        one: e.one, more: e.more, odd: e.odd, img: e.img, by: e.by, date: e.date,
        dur: e.duration,
        pos: pSec,
        done: !!p?.done,
        segs: segsOf(e),
        all: !!p?.all,
        whole: !!(p?.done && p.whole),
        due: w,
        hasActivity: !!(p && (p.done || p.t >= 1 || Object.keys(p.got || {}).length > 0))
      };
    }),
    ready: () => epReady,
    failed: () => lastFail,
    retry: () => sync(),
    last: () => store.get('last') && 'ep:' + store.get('last'),
    playing: () => !au.paused && !dead,
    trouble: () => note?.bad && playingEp?.id === note.id ? note.text : '',
    toggle() { if (upNext && au.ended) goNext(upNext); else if (au.paused) { again(); want = true; au.play().catch(() => {}); } else au.pause(); },
    start(id) { const e = eps.find(x => x.id === id); if (e) { hist.touch('ep:' + id); earEp = e; startPlay(e); App.changed(); } },
    loaded: () => !!playingEp && !dead,
    playingId: () => playingEp ? playingEp.id : '',
    totalDue: () => eps.reduce((a, e) => a + due(e).length, 0),
    getRate: () => rate,
    setRate(r) {
      rate = r;
      au.playbackRate = au.defaultPlaybackRate = rate;
      store.set('rate', rate);
    },
    openPlayer,
    openDueQuiz() {
      const hadSheet = App.sheet.depth();
      if (App.fullLayers()) { App.sheet.closeAll(true); openReader('quiz', true, activeEp(), App.takeOver(), false); return; }
      if (hadSheet > 1) {
        App.sheet.closeAll(true);
        nav.unwindTo(1, hideReader);
        openReader('quiz', true, activeEp(), true, false);
      } else if (hadSheet === 1) {
        App.sheet.closeAll(true);
        openReader('quiz', true, activeEp(), true, false);
      } else {
        openReader('quiz', true, activeEp(), false, false);
      }
    }
  };

  App.listen = {
    dump: () => { pullPos(); return pos; },
    dumpMoved: () => store.get('moved', {}),
    /* 从视频挪过来的笔记也一起搬；时间已经换算过，不再换算 */
    mergeMoved(o) {
      const M = store.get('moved', {});
      for (const id in o) {
        const b = o[id];
        if (!/^[\w-]+$/.test(id) || !b || typeof b !== 'object') continue;
        const come = (Array.isArray(b.notes) ? b.notes : []).filter(n => n && typeof n.text === 'string' && n.text)
          .map(n => ({ t: Number.isFinite(n.t) ? n.t : null, text: n.text.slice(0, 4000), ask: !!n.ask, at: +n.at || 0 }));
        if (!M[id]) { M[id] = { pos: +b.pos || 0, done: !!b.done, at: +b.at || 0, notes: come, ...(b.in ? { in: 1 } : {}) }; continue; }
        if (!!M[id].in !== !!b.in) continue;
        const have = new Set(M[id].notes.map(n => n.at + '|' + n.text));
        M[id].notes = M[id].notes.concat(come.filter(n => !have.has(n.at + '|' + n.text)));
      }
      store.set('moved', M);
      adopt();
    },
    merge(o) {
      save(); pullPos();
      let n = 0, moved = false;
      /* 听到过哪几题：旧记录没有 hit，按听到的位置推；推不了就还空着，不写成「一题都没听到」 */
      const hitOf = (r, M, d) => {
        if (!r) return;
        if (Array.isArray(r.hit)) return r.hit.map(Number);
        if (!M || (r.t == null && !r.m && !r.done)) return;
        const m = r.done ? 1 / 0 : Math.max(+r.t || 0, +r.m || 0) * (r.d ? d / r.d : 1);
        return M.map((t, i) => i).filter(i => M[i] <= m);
      };
      for (const id in o) {
        const b = o[id], a = pos[id];
        if (!/^[\w-]+$/.test(id) || !b || typeof b !== 'object') continue;
        const c = (x, k) => x && typeof x[k] === 'object' && x[k] || {};
        const num = v => Number.isFinite(+v) && +v > 0 ? +v : 0;
        const bt = num(b.t), got = { ...c(b, 'got'), ...c(a, 'got') };
        const far = !a || (!a.done && (b.done || bt / (num(b.d) || 1) > a.t / (a.d || 1)));
        const ep = eps.find(e => e.id === id), ha = hitOf(a, ep?.marks, ep?.duration), hb = hitOf(b, ep?.marks, ep?.duration);
        const d = far ? num(b.d) : a.d, m = Math.max(num(a?.m) * (d && a?.d ? d / a.d : 1), num(b.m) * (d && num(b.d) ? d / b.d : 1));
        const r = pos[id] = {
          ...(a || {}),
          ...(far ? { t: bt, d: num(b.d) || undefined, done: !!b.done } : {}),
          got,
          pick: { ...c(b, 'pick'), ...c(a, 'pick') },
          ...(m ? { m } : {}),
          hit: ha || hb ? [...new Set([...(ha || []), ...(hb || [])])] : undefined
        };
        count1(r);
        if (far && id === playingEp?.id) moved = true;
        n++;
      }
      keepPos();
      if (moved) { reseat(); ui(); }
      App.changed();
      return n;
    }
  };

  App.boot = () => {
    App.changed();
    if (!epReady) setTimeout(() => { if (!epReady) { epReady = true; App.changed(); } }, 4000);
    sync();
  };
})();
