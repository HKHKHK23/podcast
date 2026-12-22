/* 听：播客。播放、离线缓存、位置换算、文稿与题目逻辑沿用 2.1；
   严格区分「正在响的那集（playingEp）」和「画面停的那集（viewId）」。 */
'use strict';
(() => {
  if (typeof App === 'undefined') return;
  const FEEDS = ['../episodes/index.json'];
  const AUDIO = 'app-audio';
  const au = document.getElementById('au');
  const { store, nav, esc, svg, fil, mmss, lg } = App;
  const ICON = {
    no: svg('no'),
    done: svg('tick'),
    play: fil('play'),
    pause: fil('pause')
  };

  let eps = store.get('eps', []), pos = store.get('pos', {}), rate = store.get('rate', 1);
  let playingEp = null, doc = null, now = -1, epReady = eps.length > 0, lastFail = false;
  let viewId = '';
  const summaries = {};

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
    store.set('imp', imp); store.set('pos', pos);
    if (!store.get('last')) store.set('last', store.old('last'));
    if (!store.get('rate')) store.set('rate', rate = store.old('rate') || 1);
  })();

  const firstSentence = s => {
    if (!s || typeof s !== 'string') return '';
    const t = s.split(/[；。]/)[0].trim();
    return t ? t + '。' : '';
  };

  const dotsHtml = (e, g = {}) => (e.marks || []).map((t, i) =>
    `<i style="left:${t / e.duration * 100}%"${i in g ? ` class="${g[i] ? 'r' : 'w'}"` : ''}></i>`).join('');
  const due = e => {
    const p = pos[e.id] || {}, M = e.marks || [];
    const m = p.done ? 1 / 0 : Math.max(p.t || 0, p.m || 0) * (p.d ? e.duration / p.d : 1);
    return (p.hit || M.map((t, i) => i).filter(i => p.t != null && M[i] <= m))
      .filter(i => i < M.length && !(i in (p.got || {})));
  };
  const series = g => {
    const l = eps.filter(e => (e.show || '其他') === g);
    return l.every(e => e.n) ? l.sort((a, b) => a.n - b.n) : l;
  };
  const fit = (id, t, d) => {
    const n = (playingEp?.id === id ? playingEp : eps.find(e => e.id === id))?.duration;
    return d && n ? t * n / d : t;
  };
  const mixed = () => playingEp && isFinite(au.duration) && Math.abs(au.duration - playingEp.duration) > 3;

  function applySummary(id, d) {
    const s = firstSentence(d && d.summary);
    if (!s || summaries[id] === s) return;
    summaries[id] = s;
    const el = document.querySelector(`.post[data-k="ep:${CSS.escape(id)}"] .why`);
    if (el) el.textContent = s;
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

  async function sync() {
    const got = await Promise.all(FEEDS.map(async f => {
      const base = /^https?:/.test(f) ? f : new URL('../', location.href).href;
      const r = await fetch(f, { cache: 'no-store' });
      if (!r.ok) throw 0;
      return (await r.json()).episodes
        .filter(e => e && /^[\w-]+$/.test(e.id) && e.title && e.json && e.audio && e.duration > 0)
        .map(e => ({ ...e, json: new URL(e.json + '?r=' + e.rev, base).href, audio: new URL(e.audio + '?r=' + e.rev, base).href, feed: f }));
    }).map(p => p.catch(() => null)));
    const bad = FEEDS.filter((f, i) => !got[i]);
    const seenIds = new Set();
    eps = [...got.filter(Boolean).flat(), ...eps.filter(e => bad.includes(e.feed))]
      .filter(e => !seenIds.has(e.id) && seenIds.add(e.id))
      .sort((a, b) => String(b.date + b.id).localeCompare(a.date + a.id));
    epReady = true;
    lastFail = bad.length > 0 && !eps.length;
    store.set('eps', eps);
    backs();
    renew();
    App.changed();
    warmSummaries(viewId || (playingEp && playingEp.id));
    if (!bad.length) keepOffline();
  }

  function renew() {
    if (!playingEp || dead) return;
    const e = eps.find(x => x.id === playingEp.id);
    if (e && e.audio !== playingEp.audio && (au.paused || mixed())) load(e.id, !au.paused);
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
      const keep = [...(playingEp ? [playingEp] : []), ...rest].slice(0, 30);
      const need = new Set([...keep.flatMap(e => [e.audio, e.json]), ...eps.filter(e => due(e).length).map(e => e.json)]);
      for (const k of await c.keys()) {
        if (need.has(k.url)) have.add(k.url);
        else { have.delete(k.url); await c.delete(k); }
      }
      for (const u of need) {
        if (!await c.match(u)) {
          const r = await fetch(u);
          if (r.ok) { await c.put(u, r); have.add(u); }
        }
      }
      for (const e of keep.slice(0, 8)) loadSummary(e);
    } catch (err) {}
  }

  const source = l => { local = l; tried = false; au.src = playingEp.audio + (l ? '&local' : ''); };

  function load(id, play) {
    const e = eps.find(x => x.id === id);
    if (!e) return;
    save();
    playingEp = e; doc = null; now = -1; dead = false; count = ''; want = !!play;
    source(have.has(e.audio) || !navigator.onLine);
    au.playbackRate = au.defaultPlaybackRate = rate;
    const p = pos[id];
    seen = p && !p.done && p.t > 0 ? Math.min(p.t * (p.d ? e.duration / p.d : 1), e.duration - 2) : 0;
    if (seen) au.currentTime = seen;
    if (play) au.play().catch(() => {});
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

  const rec = id => {
    const p = pos[id] ??= { t: 0, hit: [] };
    if (!p.hit) {
      const e = eps.find(x => x.id === id), g = p.got;
      p.got = {}; p.hit = e ? due(e) : []; p.got = g || {};
    }
    return p;
  };

  function heard() {
    if (!playingEp || dead || au.seeking || au.currentTime <= seen || mixed()) return;
    const t = au.currentTime, p = rec(playingEp.id);
    (playingEp.marks || []).forEach((m, i) => { if (m > seen && m <= t && !p.hit.includes(i)) p.hit.push(i); });
    seen = t;
  }

  function save(done) {
    heard();
    done = done || au.ended;
    if (!playingEp || !(done || au.currentTime) || mixed()) return;
    const p = rec(playingEp.id), keep = !done && p.done && au.currentTime < 30;
    Object.assign(p, { t: done || keep ? 0 : au.currentTime, d: playingEp.duration, done: !!done || !!keep });
    store.set('pos', pos);
  }

  const dur = () => isFinite(au.duration) && au.duration || (playingEp ? playingEp.duration : 0);
  const seek = t => { heard(); at = seen = au.currentTime = Math.max(0, Math.min(dur() - .3, t)); ui(); };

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
      const curE = viewedEp();
      btn.textContent = (curE && b.id === curE.id || !e ? '回到刚才的位置 ' : `回到《${e.title}》`) + mmss(fit(b.id, b.t, b.d));
    }
  }
  const drop = b => { back = back.filter(x => x !== b); backs(); };

  function jump(t, id = playingEp.id) {
    const t0 = dead ? at : au.currentTime;
    const old = back.find(b => b.id === playingEp?.id), same = playingEp?.id === id;
    const b = playingEp && (old && Date.now() - hop < 6e4 ? old : { id: playingEp.id, t: t0, d: playingEp.duration });
    const q = pos[id], was = q && !q.done && q.t > 5 && !same ? { id, t: q.t, d: q.d } : null;
    if (!same || dead) { const d = playingEp?.duration; load(id, true); if (same) t = fit(id, t, d); }
    seek(t); hop = Date.now();
    if (was && !back.some(x => x.id === id)) back = [was, ...back];
    if (b && (b === old || t0 > 5 || !same) && !(same && Math.abs(fit(b.id, b.t, b.d) - t) < 5))
      back = back.filter(x => x.id !== b.id).concat(b).slice(-5);
    backs();
  }

  /* 当前画面停的那一集（与正在响的 playingEp 严格分开） */
  function viewedEp() {
    const curK = App.curOf ? App.curOf('p') : '';
    const id = viewId || (curK.startsWith('ep:') ? curK.slice(3) : '');
    return eps.find(x => x.id === id) || playingEp || null;
  }
  const isViewingPlaying = () => !!(playingEp && viewedEp()?.id === playingEp.id);

  function savedPosOf(e) {
    const p = pos[e.id];
    return p && !p.done && p.t > 0 ? Math.min(fit(e.id, p.t, p.d), e.duration) : 0;
  }

  let drag = false, dead = false, seen = 0, count = '', fromX = null;

  function ensureFootDom(box) {
    if (box.dataset.mode === 'p') return;
    box.dataset.mode = 'p';
    box.innerHTML =
      `<button type="button" id="undo" hidden></button>` +
      `<div class="sl"><input id="seek" type="range" min="0" max="1000" value="0" aria-label="进度"><span id="dots"></span></div>` +
      `<div class="tm"><span id="cur-t">0:00</span><span id="rem-t">-0:00</span></div>` +
      `<div class="ctl"><button type="button" id="back">退 15 秒</button><button type="button" class="pl" id="play" aria-label="播放">${ICON.play}</button><button type="button" id="docbtn">文稿</button></div>`;

    const sk = document.getElementById('seek');
    sk.onpointerdown = e => { fromX = e.clientX; };
    sk.onpointermove = e => { if (fromX != null && Math.abs(e.clientX - fromX) > 8) fromX = null; };
    sk.oninput = () => {
      if (fromX != null) return;
      drag = true;
      const ve = viewedEp(), d = isViewingPlaying() ? dur() : (ve?.duration || 0);
      const t = sk.value / 1000 * d;
      sk.style.setProperty('--p', sk.value / 10 + '%');
      document.getElementById('cur-t').textContent = mmss(t);
      document.getElementById('rem-t').textContent = '-' + mmss(Math.max(0, d - t));
    };
    sk.onchange = () => {
      App.settleDeck();
      const ve = viewedEp(); if (!ve) return;
      const same = isViewingPlaying();
      const d = same ? dur() : (ve.duration || 0);
      const t = sk.value / 1000 * d;
      drag = false;
      if (fromX != null) { fromX = null; return ui(); }
      if (same) {
        jump(t);
      } else {
        /* 第 4b 条：声音在播 X、画面在 Y 时拖 Y 进度条，只改 Y 起播位置，不切声音 X */
        const p = rec(ve.id);
        p.t = Math.max(0, Math.min(Math.max(0, ve.duration - 0.3), t));
        p.d = ve.duration;
        p.done = false;
        store.set('pos', pos);
        ui();
      }
    };
    for (const ev of ['pointerup', 'pointercancel', 'touchend']) {
      sk.addEventListener(ev, () => setTimeout(() => { fromX = null; if (drag) { drag = false; ui(); } }, 60));
    }

    document.getElementById('play').onclick = () => {
      App.settleDeck();
      const ve = viewedEp();
      if (!ve) return;
      /* 只有点 Y 的播放按钮，才从正在响的 X 换到 Y */
      if (!isViewingPlaying()) {
        if (!navigator.onLine && haveReady && !have.has(ve.audio)) {
          App.toast('这集还没存到本机，联网后才能听');
          return;
        }
        const p = pos[ve.id];
        if (p && p.done) { p.done = false; p.t = 0; store.set('pos', pos); App.changed(); }
        load(ve.id, true);
        return;
      }
      if (dead) {
        if (!navigator.onLine && haveReady && !have.has(playingEp.audio)) {
          App.toast('这集还没存到本机，联网后才能听');
          return;
        }
        return load(playingEp.id, true);
      }
      if (au.paused) {
        const p = pos[playingEp.id];
        if (p && p.done) { p.done = false; p.t = 0; store.set('pos', pos); au.currentTime = 0; seen = 0; App.changed(); }
        want = true;
        au.play().catch(() => {});
      } else {
        au.pause();
      }
    };

    document.getElementById('back').onclick = () => {
      App.settleDeck();
      const ve = viewedEp(); if (!ve) return;
      if (isViewingPlaying()) {
        seek(au.currentTime - 15);
      } else {
        /* 第 4a 条：声音在播 X、画面在 Y 时点退 15 秒，不碰 X，只把 Y 的起播位置退 15 秒 */
        const p = rec(ve.id);
        const curT = savedPosOf(ve);
        p.t = Math.max(0, curT - 15);
        p.d = ve.duration;
        p.done = false;
        store.set('pos', pos);
        ui();
      }
    };

    document.getElementById('docbtn').onclick = () => {
      App.settleDeck();
      const ve = viewedEp(); if (!ve) return;
      openReader(due(ve).length ? 'quiz' : 'text', false, ve);
    };

    document.getElementById('undo').onclick = () => {
      const b = back.at(-1); if (!b) return;
      drop(b);
      if (!eps.some(e => e.id === b.id)) return;
      viewId = b.id;
      App.pick('ep:' + b.id);
      if (playingEp?.id !== b.id || dead) load(b.id, !au.paused || dead);
      seek(fit(b.id, b.t, b.d));
      backs();
    };
  }

  function ui() {
    const ve = viewedEp();
    const same = isViewingPlaying();
    const sk = document.getElementById('seek');
    if (sk && ve) {
      const t = same ? au.currentTime : savedPosOf(ve);
      const d = same ? dur() : (ve.duration || 0);
      const playBtn = document.getElementById('play');
      const isPlayingThis = same && !au.paused;
      playBtn.innerHTML = isPlayingThis ? ICON.pause : ICON.play;
      playBtn.setAttribute('aria-label', isPlayingThis ? '暂停' : '播放');
      if (!drag) {
        sk.value = d ? t / d * 1000 : 0;
        sk.style.setProperty('--p', (d ? t / d * 100 : 0) + '%');
        document.getElementById('cur-t').textContent = mmss(t);
      }
      document.getElementById('rem-t').textContent = '-' + mmss(Math.max(0, d - t));
      const p = pos[ve.id] || {};
      const n = due(ve).length;
      const docBtn = document.getElementById('docbtn');
      docBtn.textContent = n ? `待答 ${n} 题` : '文稿';
      docBtn.classList.toggle('due', !!n);
      const dotsEl = document.getElementById('dots');
      const sig = `${ve.id}|${n}|${Object.entries(p.got || {}).map(([k, v]) => k + ':' + v).join(',')}`;
      if (dotsEl.dataset.sig !== sig) {
        dotsEl.dataset.sig = sig;
        dotsEl.innerHTML = dotsHtml(ve, p.got);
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
    follow();
  }

  /* 锁屏/耳机按键：始终控制正在响的 playingEp，不切换到画面停的 Y */
  function media() {
    if (!('mediaSession' in navigator) || !playingEp) return;
    const m = navigator.mediaSession;
    m.metadata = new MediaMetadata({
      title: playingEp.title,
      artist: playingEp.show || '信源',
      artwork: [{ src: '../icon-512.png', sizes: '512x512', type: 'image/png' }]
    });
    for (const [a, f] of Object.entries({
      play: () => au.play(),
      pause: () => au.pause(),
      seekbackward: () => seek(au.currentTime - 15),
      seekforward: () => seek(au.currentTime + 15),
      seekto: d => seek(d.seekTime)
    })) try { m.setActionHandler(a, f); } catch (err) {}
  }

  let lastSave = 0, at = 0, want = false;
  au.onplaying = () => { want = true; tried = false; };
  au.onseeking = () => { seen = at = au.currentTime; };
  au.ontimeupdate = () => {
    if (!au.error) at = au.currentTime;
    if (!au.paused) heard();
    ui();
    if (Date.now() - lastSave > 4000) { lastSave = Date.now(); if (!au.paused) save(); }
  };
  au.onplay = () => { want = true; dispatchEvent(new Event('app-listening')); ui(); App.changed(); };
  au.onloadedmetadata = () => { ui(); renew(); };
  au.onpause = () => { if (!au.error) want = false; ui(); if (!au.ended) { save(); renew(); App.changed(); } };
  au.onended = () => {
    /* 第 3 条：先记住真正播完的那一集，标为听完，再从它往后推下一集直接播 */
    const ended = playingEp;
    save(true);
    if (!ended) return;
    App.advance('ep:' + ended.id, true);
    ui();
  };
  au.onerror = () => {
    if (playingEp && !tried) {
      const t = at, on = want;
      source(!local); tried = true;
      au.playbackRate = au.defaultPlaybackRate = rate;
      if (t > 1) au.currentTime = t;
      if (on) au.play().catch(() => {});
      return;
    }
    if (playingEp) {
      const tip = !navigator.onLine ? '这集还没存到本机，联网后才能听' : '这一期没取到，检查网络后再点一次';
      if (want) App.toast(tip);
    }
    dead = true;
  };
  au.onseeked = () => save();
  addEventListener('pagehide', () => save());
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); else { if (playingEp) ui(); sync(); } });

  /* 全屏文稿与题目页 */
  let page = '', total = false, allQuiz = [], readerEp = null, readerDoc = null, hand = 0, turn = 0;
  let bodyEl = null, segEl = null;

  const getDoc = e => (e === playingEp && doc) ? Promise.resolve(doc) : fetch(e.json).then(r => r.json()).then(d => { applySummary(e.id, d); return d; });

  function quizCard(e, d, i) {
    const q = d.quiz[i], p = pos[e.id] || {}, open = i in (p.got || {}), k0 = p.pick?.[i], ok = p.got?.[i];
    return `<section class="q" data-e="${esc(e.id)}" data-i="${i}"><div class="st"><span>第 ${i + 1} 题</span><span>${open ? '' : due(e).includes(i) ? '待答' : '还没讲到，想答也行'}</span></div><p class="qt">${esc(q.q)}</p>` +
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
      /* 第 4d 条：点「重听这段」先跳转播那一集（保留原位置到 back），再把当前条换成那一集 */
      const t0 = i ? d.quiz[i - 1].t : 0;
      const t = Math.max(t0, ...(d.chapters || []).filter(c => c.seg <= d.quiz[i].seg && c.t != null).map(c => c.t));
      jump(fit(e.id, t, d.duration), e.id);
      viewId = e.id;
      App.pick('ep:' + e.id);
      au.play().catch(() => {});
      return;
    }
    p.got ??= {}; p.pick ??= {};
    if (b.dataset.go === 'redo') { delete p.got[i]; delete p.pick[i]; }
    else { p.pick[i] = +b.dataset.k; p.got[i] = p.pick[i] === d.quiz[i].answer; }
    const g = Object.values(p.got);
    p.n = g.length; p.right = g.filter(Boolean).length;
    store.set('pos', pos);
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

  function renderText(wait = '文稿没取到，检查网络。') {
    if (!bodyEl) return;
    const d = readerEp === playingEp ? (doc || readerDoc) : readerDoc;
    if (!d) { bodyEl.innerHTML = `<p class="msg">${wait}</p>`; return; }
    const ch = new Map((d.chapters || []).map(c => [c.seg, c.title]));
    bodyEl.innerHTML = `<h2>${esc(d.title)}</h2>` +
      d.transcript.map((s, i) => (ch.has(i) ? `<h3>${esc(ch.get(i))}</h3>` : '') + `<button type="button" class="line${s.sp === 'B' ? ' b' : ''}" data-i="${i}">${esc(s.text)}</button>`).join('') +
      (d.sources?.length ? '<h3>来源</h3><ol>' + d.sources.map(s => `<li value="${+s.n}">${/^https?:/.test(s.url) ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title || s.url)}</a>` : esc(s.title)}<small>${esc([s.date, s.note].filter(Boolean).join(' · '))}</small></li>`).join('') + '</ol>' : '');
    now = -1;
    follow(true);
  }

  function follow(jumpView) {
    if (page !== 'text' || !bodyEl || !readerEp || playingEp !== readerEp) return;
    const d = doc || readerDoc;
    if (!d) return;
    const i = times(d).findLastIndex(t => t <= au.currentTime + .05);
    if (i === now) return;
    now = i;
    bodyEl.querySelector('.line.now')?.classList.remove('now');
    const l = bodyEl.querySelector(`.line[data-i="${i}"]`);
    if (l) {
      l.classList.add('now');
      if (jumpView || (!au.paused && Date.now() - hand > 8000)) l.scrollIntoView({ block: 'center', behavior: jumpView ? 'auto' : 'smooth' });
    }
  }

  function hideReader() {
    turn++; page = ''; allQuiz = []; total = false; readerEp = null; readerDoc = null; bodyEl = null; segEl = null;
    App.setFull('');
    ui();
  }

  function shutReader() {
    if (!page) return;
    hideReader();
    nav.pop(1);
  }

  function updateSeg() {
    if (!segEl) return;
    segEl.hidden = total;
    for (const b of segEl.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.m === page));
  }

  async function loadReaderBody() {
    const my = ++turn;
    updateSeg();
    if (!bodyEl) return;
    bodyEl.scrollTop = 0;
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
    if (my === turn && page === 'quiz') { allQuiz = l; renderQuiz(); }
  }

  function openReader(kind, every, targetEp, replaceNav) {
    readerEp = targetEp || viewedEp();
    if (!every && !readerEp) return;
    page = kind;
    total = !!every;
    readerDoc = (readerEp && readerEp === playingEp) ? doc : null;

    const wrap = document.createElement('div');
    wrap.className = 'full-in reader';
    wrap.innerHTML =
      `<div class="hd"><button type="button" id="reader-close">返回</button></div>` +
      `<div class="seg-wrap" id="reader-seg"><div class="seg"><button type="button" data-m="text" aria-pressed="${kind === 'text'}">文稿</button><button type="button" data-m="quiz" aria-pressed="${kind === 'quiz'}">题目</button></div></div>` +
      `<div class="body" id="reader-body"></div>`;

    if (replaceNav) nav.replace(hideReader);
    else nav.push(hideReader);
    App.setFull('reader', wrap);

    bodyEl = wrap.querySelector('#reader-body');
    segEl = wrap.querySelector('#reader-seg');
    wrap.querySelector('#reader-close').onclick = shutReader;
    segEl.onclick = e => {
      const b = e.target.closest('button[data-m]');
      if (!b || b.dataset.m === page) return;
      page = b.dataset.m;
      loadReaderBody();
    };
    for (const ev of ['touchmove', 'wheel']) bodyEl.addEventListener(ev, () => { hand = Date.now(); }, { passive: true });
    bodyEl.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.closest('.q')) return answer(b);
      if (b.className === 'jump') {
        const t = +b.dataset.t;
        b.remove();
        if (readerEp && playingEp?.id !== readerEp.id) {
          jump(t, readerEp.id);
          viewId = readerEp.id;
          App.pick('ep:' + readerEp.id);
        } else {
          jump(t);
        }
        au.play().catch(() => {});
        return;
      }
      const d = readerEp === playingEp ? (doc || readerDoc) : readerDoc;
      if (!d || !b.classList.contains('line')) return;
      const was = bodyEl.querySelector('.jump'), i = +b.dataset.i;
      was?.remove(); hand = Date.now();
      if (was && +was.dataset.i === i) return;
      const t = times(d)[i] + .01;
      b.insertAdjacentHTML('afterend', `<button type="button" class="jump" data-i="${i}" data-t="${t}">从这里听 ${mmss(t)}</button>`);
    };

    loadReaderBody();
  }

  /* 暴露给 queue.js 与 watch.js */
  App.pauseAudio = () => au.pause();
  App.ep = {
    list: () => orderedEps().map(e => {
      const p = pos[e.id], w = due(e).length;
      const pSec = p && !p.done && p.t > 5 ? fit(e.id, p.t, p.d) : 0;
      return {
        key: 'ep:' + e.id,
        id: e.id,
        topic: e.show || '其他',
        n: e.n || 0,
        title: e.title,
        meta: lg(e.duration),
        gain: summaries[e.id] || '',
        dur: e.duration,
        pos: pSec,
        done: !!p?.done,
        due: w
      };
    }),
    ready: () => epReady,
    failed: () => lastFail,
    retry: () => sync(),
    last: () => store.get('last') && 'ep:' + store.get('last'),
    playing: () => !au.paused,
    playingId: () => playingEp ? playingEp.id : '',
    totalDue: () => eps.reduce((a, e) => a + due(e).length, 0),
    getRate: () => rate,
    setRate(r) {
      rate = r;
      au.playbackRate = au.defaultPlaybackRate = rate;
      store.set('rate', rate);
    },
    view(id, play) {
      viewId = id || '';
      if (!id) return;
      warmSummaries(id);
      if (play) {
        load(id, true);
      } else if (!playingEp) {
        /* 首次启动装入音频以便恢复上次播放位置；已有 playingEp 时滑屏绝不篡改 playingEp */
        load(id, false);
      } else {
        ui();
      }
    },
    pickLoad(id) {
      viewId = id || '';
      if (!id) return;
      warmSummaries(id);
      if (!playingEp || au.paused) {
        if (playingEp?.id !== id) load(id, false);
        else ui();
      } else {
        ui();
      }
    },
    playNext(id) {
      if (!id) return;
      load(id, true);
    },
    renderFoot(box) {
      ensureFootDom(box);
      ui();
    },
    openDueQuiz() {
      const hadSheet = App.sheet.depth();
      if (hadSheet > 1) {
        App.sheet.closeAll();
        openReader('quiz', true, viewedEp(), false);
      } else if (hadSheet === 1) {
        App.sheet.closeAll(true);
        openReader('quiz', true, viewedEp(), true);
      } else {
        openReader('quiz', true, viewedEp(), false);
      }
    }
  };

  App.listen = {
    dump: () => pos,
    merge(o) {
      let n = 0;
      for (const id in o) {
        const b = o[id], a = pos[id];
        if (!/^[\w-]+$/.test(id) || !b || typeof b !== 'object') continue;
        const c = (x, k) => x && typeof x[k] === 'object' && x[k] || {};
        const num = v => Number.isFinite(+v) && +v > 0 ? +v : 0;
        const bt = num(b.t), got = { ...c(b, 'got'), ...c(a, 'got') };
        const far = !a || (!a.done && (b.done || bt / (num(b.d) || 1) > a.t / (a.d || 1)));
        const r = pos[id] = {
          ...(a || {}),
          ...(far ? { t: bt, d: num(b.d) || undefined, done: !!b.done } : {}),
          got,
          pick: { ...c(b, 'pick'), ...c(a, 'pick') },
          hit: [...new Set([].concat(a?.hit || [], Array.isArray(b.hit) ? b.hit.map(Number) : []))]
        };
        const g = Object.values(got);
        if (g.length) { r.n = g.length; r.right = g.filter(Boolean).length; }
        n++;
      }
      store.set('pos', pos);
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
