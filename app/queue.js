/* 两条路队列：看视频（v）和听播客（p）完全分开，每条路各自记住停在哪一条、互不带动。 */
'use strict';
(() => {
  /* 纯函数：不碰页面和存储，Node 可直接 require 测 */
  const USER_TOPIC = '自己加的';

  function kindOf(key) {
    if (typeof key !== 'string') return '';
    if (key.startsWith('ep:')) return 'p';
    if (key.startsWith('vid:')) return 'v';
    return '';
  }

  function topicsOf(items) {
    return [...new Set(items.map(x => x.topic))].sort((a, b) => (a === USER_TOPIC) - (b === USER_TOPIC));
  }

  function laneItems(items, lane) {
    const filtered = items.filter(x => kindOf(x.key) === lane);
    const T = topicsOf(filtered);
    return T.flatMap(t => filtered.filter(x => x.topic === t));
  }

  function pickNext(items, opts = {}) {
    const pool = opts.lane ? laneItems(items, opts.lane) : items;
    const { topic, after = false, exclude = '', fromKey = '' } = opts;
    const open = pool.filter(x => !x.done);
    if (!open.length) return { item: null, skips: [] };
    const T = topicsOf(pool);
    const main = T.filter(t => t !== USER_TOPIC), hasUser = T.includes(USER_TOPIC);
    const inUser = topic === USER_TOPIC;
    const mBase = !inUser && topic && main.includes(topic) ? main.indexOf(topic) : 0;
    let skips = (opts.skips || []).filter(k => open.some(x => x.key === k));

    const findInTopic = (t, useSkips) => {
      const cand = open.filter(y => y.topic === t && (!useSkips || !skips.includes(y.key)) && (useSkips ? y.key !== exclude : (open.length === 1 || y.key !== exclude)));
      if (!cand.length) return null;
      if (fromKey && t === topic) {
        const g = pool.filter(y => y.topic === t);
        const idx = g.findIndex(y => y.key === fromKey);
        if (idx >= 0) {
          const afterHit = cand.find(y => g.indexOf(y) > idx);
          if (afterHit) return afterHit;
        }
      }
      return cand[0];
    };

    if (after && T.length > 1) {
      const others = inUser
        ? [...main]
        : [...main.slice(1).map((_, i) => main[(mBase + 1 + i) % main.length]), ...(hasUser ? [USER_TOPIC] : [])];
      for (const t of others) {
        const x = findInTopic(t, true);
        if (x) return { item: x, skips };
      }
      if (others.some(t => open.some(y => y.topic === t))) {
        skips = [];
        for (const t of others) {
          const x = findInTopic(t, false);
          if (x) return { item: x, skips };
        }
      }
    }

    const order = inUser
      ? [USER_TOPIC, ...main]
      : [...main.map((_, i) => main[(mBase + i) % main.length]), ...(hasUser ? [USER_TOPIC] : [])];
    for (const t of order) {
      const x = findInTopic(t, true);
      if (x) return { item: x, skips };
    }

    skips = [];
    for (const t of T) {
      const x = findInTopic(t, false);
      if (x) return { item: x, skips };
    }
    return { item: open[0], skips };
  }

  /* 首次从 2.1 升级：读旧的 app-cur / app-skips 分到两条路，旧键不动 */
  function migrateState(oldCur, oldSkips) {
    const sk = Array.isArray(oldSkips) ? oldSkips : [];
    const skipv = sk.filter(k => kindOf(k) === 'v');
    const skipp = sk.filter(k => kindOf(k) === 'p');
    if (typeof oldCur === 'string' && oldCur.startsWith('ep:')) {
      return { tab: 'p', curv: '', curp: oldCur, skipv, skipp };
    }
    if (typeof oldCur === 'string' && oldCur.startsWith('vid:')) {
      return { tab: 'v', curv: oldCur, curp: '', skipv, skipp };
    }
    return { tab: 'v', curv: '', curp: '', skipv, skipp };
  }

  function queueStep(items, state = {}, action = {}) {
    const s = {
      tab: state.tab === 'p' ? 'p' : 'v',
      curv: state.curv || '',
      curp: state.curp || '',
      skipv: [...(state.skipv || [])],
      skipp: [...(state.skipp || [])]
    };
    const lane = action.lane || kindOf(action.key) || s.tab;
    const ck = lane === 'p' ? 'curp' : 'curv';
    const sk = lane === 'p' ? 'skipp' : 'skipv';
    const pool = laneItems(items, lane);
    const cur = s[ck];
    const current = pool.find(x => x.key === cur) || null;

    if (action.type === 'pick') {
      const target = pool.find(x => x.key === action.key);
      if (!target) return { ...s, item: current, autoPlay: false };
      s[ck] = target.key;
      s[sk] = s[sk].filter(k => k !== target.key);
      return { ...s, item: target, autoPlay: false };
    }

    /* 左右滑 / 键盘左右键：只在当前类内换条，不算跳过、不改进度 */
    if (action.type === 'swipe') {
      const target = pool.find(x => x.key === action.key);
      if (!target) return { ...s, item: current, autoPlay: false };
      s[ck] = target.key;
      return { ...s, item: target, autoPlay: false };
    }

    if (action.type === 'advance') {
      if (lane === 'p') {
        /* 播客播完：始终从真正播完的那一集往后算下一集并直接播；只有画面正停在播完那集时才跟着切画面 */
        const ended = pool.find(x => x.key === action.key) || null;
        const topic = action.topic || (ended && ended.topic) || (current && current.topic);
        const r = pickNext(pool, { topic, fromKey: action.key, skips: s.skipp });
        s.skipp = r.skips;
        if (s.curp === action.key) s.curp = r.item ? r.item.key : '';
        const autoPlay = !!(action.wantPlay && r.item && kindOf(r.item.key) === 'p');
        return { ...s, item: r.item, autoPlay };
      }
      if (action.key !== cur) return { ...s, item: current, autoPlay: false };
      const topic = action.topic || (current && current.topic);
      const r = pickNext(pool, { topic, fromKey: cur, skips: s.skipv });
      s.curv = r.item ? r.item.key : '';
      s.skipv = r.skips;
      return { ...s, item: r.item, autoPlay: false };
    }

    if (action.type === 'removed') {
      s[sk] = s[sk].filter(k => k !== action.key);
      if (action.key !== cur) return { ...s, item: current, autoPlay: false };
      const r = pickNext(pool, { topic: action.topic, skips: s[sk] });
      s[ck] = r.item ? r.item.key : '';
      s[sk] = r.skips;
      return { ...s, item: r.item, autoPlay: false };
    }

    if (action.type === 'init') {
      if (current) return { ...s, item: current, autoPlay: false };
      if (!pool.length) { s[ck] = ''; s[sk] = []; return { ...s, item: null, autoPlay: false }; }
      const last = !cur && lane === 'p' && action.lastKey && pool.find(y => y.key === action.lastKey && !y.done);
      if (last) { s[ck] = last.key; return { ...s, item: last, autoPlay: false }; }
      const r = pickNext(pool, { topic: action.fallbackTopic, skips: s[sk] });
      s[ck] = r.item ? r.item.key : '';
      s[sk] = r.skips;
      return { ...s, item: r.item, autoPlay: false };
    }

    return { ...s, item: current, autoPlay: false };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { USER_TOPIC, kindOf, topicsOf, laneItems, pickNext, migrateState, queueStep };
    return;
  }
  if (typeof App === 'undefined' || !App.ep || !App.vid) return;

  /* ---------- 页面连接 ---------- */
  const $ = id => document.getElementById(id);
  const { store, sheet, col, esc, svg, mmss, lg } = App;
  const homeEl = $('home'), deckEl = $('deck'), ftEl = $('ft'), hdBtn = $('hd-btn'), hdInfo = $('hd-info');
  const tabV = $('tab-v'), tabP = $('tab-p'), bootEl = $('boot');

  /* 读取或首次从 2.1 迁移状态（旧键 app-cur、app-skips 只读不删不写） */
  let st;
  if (!store.has('tab')) {
    const m = migrateState(store.get('cur', ''), store.get('skips', []));
    st = {
      tab: m.tab,
      curv: store.has('curv') ? store.get('curv', '') : m.curv,
      curp: store.has('curp') ? store.get('curp', '') : m.curp,
      skipv: store.has('skipv') ? store.get('skipv', []) : m.skipv,
      skipp: store.has('skipp') ? store.get('skipp', []) : m.skipp
    };
    keep();
  } else {
    st = {
      tab: store.get('tab', 'v') === 'p' ? 'p' : 'v',
      curv: store.get('curv', ''),
      curp: store.get('curp', ''),
      skipv: store.get('skipv', []),
      skipp: store.get('skipp', [])
    };
  }

  function keep() {
    store.set('tab', st.tab);
    store.set('curv', st.curv);
    store.set('curp', st.curp);
    store.set('skipv', st.skipv);
    store.set('skipp', st.skipp);
  }

  const listOf = lane => lane === 'p' ? laneItems(App.ep.list(), 'p') : laneItems(App.vid.list(), 'v');
  const curKeyOf = lane => lane === 'p' ? st.curp : st.curv;
  const allItems = () => [...App.ep.list(), ...App.vid.list()];

  let busy = false, deckSig = '', scrollLock = 0, lockTarget = -1, lockSmooth = false, rafId = 0, snapTimer = 0, resizeTimer = 0, touchDown = false, mouseDown = false;
  const isTouching = () => touchDown || mouseDown;

  function cancelDeckTimers() {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    if (snapTimer) { clearTimeout(snapTimer); snapTimer = 0; }
  }
  App.cancelDeckTimers = cancelDeckTimers;

  function applyLane(lane, play, picked) {
    keep();
    busy = true;
    if (lane === 'p' && st.curp) {
      if (picked && App.ep.pickLoad) App.ep.pickLoad(st.curp.slice(3));
      else App.ep.view(st.curp.slice(3), !!play);
    }
    busy = false;
    draw(lane === st.tab);
  }

  Object.defineProperty(App, 'cur', { get: () => curKeyOf(st.tab) });
  Object.defineProperty(App, 'tab', { get: () => st.tab });
  App.curOf = lane => curKeyOf(lane);
  App.isCur = k => {
    const lane = kindOf(k);
    return lane ? curKeyOf(lane) === k : false;
  };
  App.setTab = t => {
    const next = t === 'p' ? 'p' : 'v';
    if (st.tab === next) return;
    cancelDeckTimers();
    st.tab = next;
    keep();
    draw(true);
  };

  App.pick = k => {
    const lane = kindOf(k);
    if (!lane) return;
    cancelDeckTimers();
    const r = queueStep(allItems(), st, { type: 'pick', key: k, lane });
    st = { tab: st.tab, curv: r.curv, curp: r.curp, skipv: r.skipv, skipp: r.skipp };
    applyLane(lane, false, true);
  };

  App.advance = (k, play) => {
    const lane = kindOf(k);
    if (!lane) return;
    const prevCur = curKeyOf(lane);
    const r = queueStep(allItems(), st, { type: 'advance', key: k, lane, wantPlay: play });
    st = { tab: st.tab, curv: r.curv, curp: r.curp, skipv: r.skipv, skipp: r.skipp };
    keep();
    if (lane === 'p') {
      const movedScreen = prevCur !== st.curp;
      busy = true;
      if (r.autoPlay && r.item) {
        if (movedScreen && st.curp) App.ep.view(st.curp.slice(3), false);
        App.ep.playNext(r.item.id);
      } else if (movedScreen && st.curp) {
        App.ep.view(st.curp.slice(3), false);
      }
      busy = false;
      draw(st.tab === 'p' && movedScreen);
      return;
    }
    if (prevCur !== k) return draw(false);
    draw(st.tab === 'v');
  };

  App.onRemoved = (k, topic) => {
    const lane = kindOf(k);
    if (!lane) return false;
    const wasCur = curKeyOf(lane) === k;
    const r = queueStep(allItems(), st, { type: 'removed', key: k, lane, topic });
    st = { tab: st.tab, curv: r.curv, curp: r.curp, skipv: r.skipv, skipp: r.skipp };
    if (wasCur) { applyLane(lane, false); return true; }
    keep();
    draw(false);
    return false;
  };

  App.changed = () => { if (!busy) draw(false); };
  App.syncDeck = () => alignDeck(false);

  function padLeft() {
    return parseFloat(getComputedStyle(deckEl).paddingLeft) || 20;
  }

  function targetLeftFor(card) {
    const maxL = Math.max(0, deckEl.scrollWidth - deckEl.clientWidth);
    return Math.max(0, Math.min(card.offsetLeft - padLeft(), maxL));
  }

  function alignDeck(smooth) {
    if (homeEl.hidden || deckEl.clientWidth <= 0) return;
    const l = listOf(st.tab), key = curKeyOf(st.tab);
    const idx = l.findIndex(x => x.key === key);
    if (idx < 0) return;
    const card = deckEl.children[idx];
    if (!card) return;
    cancelDeckTimers();
    const target = targetLeftFor(card);
    lockTarget = target;
    lockSmooth = !!smooth;
    scrollLock = Date.now() + (smooth ? 600 : 80);
    deckEl.scrollTo({ left: target, behavior: smooth ? 'smooth' : 'instant' });
  }

  function posterHtml(x, idxInTopic, isPod) {
    const meta = x.done ? `<span class="ok">${svg('tick')}${isPod ? '听完了' : '看完了'}</span>` : esc(x.meta);
    const num = x.n || (idxInTopic + 1);
    const titleHtml = esc(x.title).replace(/[：，]/, '$&<br>');
    return `<article class="post${isPod ? ' is-p' : ''}" data-k="${esc(x.key)}" style="${col(x.topic)}">` +
      `<i aria-hidden="true">${num}</i>` +
      `<p>${meta}</p>` +
      `<div class="title-box"><h2 class="${x.title.length > 15 ? 'l' : ''}">${titleHtml}</h2></div>` +
      `<div class="why-box"><p class="why">${esc(x.gain)}</p></div>` +
      `</article>`;
  }

  function updateHeader(l, curItem) {
    if (curItem) {
      const g = l.filter(y => y.topic === curItem.topic);
      hdInfo.innerHTML = `<b>${esc(curItem.topic)}</b>第 ${g.indexOf(curItem) + 1} 条，共 ${g.length} 条`;
      hdBtn.hidden = false;
    } else if (l.length) {
      hdInfo.innerHTML = `<b>${st.tab === 'v' ? '看视频' : '听播客'}</b>共 ${l.length} 条`;
      hdBtn.hidden = false;
    } else {
      hdInfo.innerHTML = `<b>${st.tab === 'v' ? '看视频' : '听播客'}</b>`;
      hdBtn.hidden = false;
    }
  }

  function updateTabs() {
    tabV.setAttribute('aria-current', String(st.tab === 'v'));
    tabP.setAttribute('aria-current', String(st.tab === 'p'));
    tabP.querySelector('span').textContent = (App.ep.playing() && st.tab === 'v') ? '正在播，回去' : '听播客';
  }

  function ensureInit(lane, l) {
    const cur = curKeyOf(lane);
    if (cur && l.some(x => x.key === cur)) return l.find(x => x.key === cur);
    if (!l.length) return null;
    if (l.every(x => x.done)) {
      if (cur) {
        if (lane === 'p') st.curp = ''; else st.curv = '';
        keep();
      }
      return null;
    }
    const r = queueStep(l, st, { type: 'init', lane, lastKey: lane === 'p' ? App.ep.last() : '' });
    st = { tab: st.tab, curv: r.curv, curp: r.curp, skipv: r.skipv, skipp: r.skipp };
    keep();
    return r.item;
  }

  function draw(snapNow) {
    if (bootEl && !bootEl.hidden) bootEl.hidden = true;
    const isPod = st.tab === 'p';
    const l = listOf(st.tab);
    const curItem = ensureInit(st.tab, l);

    if (isPod && curItem) {
      busy = true;
      App.ep.view(curItem.id, false);
      busy = false;
    }

    updateTabs();
    updateHeader(l, curItem);

    let sig, htmlStr;
    if (!l.length) {
      if (isPod && !App.ep.ready()) {
        sig = 'p:loading';
        htmlStr = `<article class="post solo"><p></p><div class="title-box"><h2>正在取节目…</h2></div><div class="why-box"><p class="why">马上就好。</p></div></article>`;
      } else if (!isPod && !App.vid.ready()) {
        sig = 'v:loading';
        htmlStr = `<article class="post solo"><p></p><div class="title-box"><h2>正在取片单…</h2></div><div class="why-box"><p class="why">马上就好。</p></div></article>`;
      } else if (isPod && App.ep.failed()) {
        sig = 'p:fail';
        htmlStr = `<article class="post solo"><p></p><div class="title-box"><h2>播客没取到</h2></div><div class="why-box"><p class="why">检查网络后再试。</p></div></article>`;
      } else if (!isPod) {
        sig = 'v:empty';
        htmlStr = `<article class="post solo"><p></p><div class="title-box"><h2>还没有视频</h2></div><div class="why-box"><p class="why">点下面加一条。</p></div></article>`;
      } else {
        sig = 'p:empty';
        htmlStr = `<article class="post solo"><p></p><div class="title-box"><h2>还没有播客</h2></div><div class="why-box"><p class="why">联网后重试。</p></div></article>`;
      }
    } else if (!curItem) {
      sig = st.tab + ':alldone:' + l.length;
      htmlStr = `<article class="post solo"><p></p><div class="title-box"><h2>${isPod ? '全部听完了' : '全部看完了'}</h2></div><div class="why-box"><p class="why">想${isPod ? '重听' : '重看'}，点右上角「全部」挑一条。</p></div></article>`;
    } else {
      sig = st.tab + ':' + l.map(x => `${x.key}|${x.topic}|${x.title}|${x.meta}|${x.done ? 1 : 0}|${x.n || 0}`).join(';');
      if (sig !== deckSig) {
        const topicIdx = {};
        htmlStr = l.map(x => {
          const idx = topicIdx[x.topic] || 0;
          topicIdx[x.topic] = idx + 1;
          return posterHtml(x, idx, isPod);
        }).join('');
      }
    }

    const rebuilt = sig !== deckSig;
    if (rebuilt) {
      deckSig = sig;
      deckEl.innerHTML = htmlStr;
    } else if (curItem) {
      for (const x of l) {
        if (!x.gain) continue;
        const why = deckEl.querySelector(`.post[data-k="${CSS.escape(x.key)}"] .why`);
        if (why && why.textContent !== x.gain) why.textContent = x.gain;
      }
    }

    if (curItem && (rebuilt || snapNow)) alignDeck(false);

    if (!l.length) {
      ftEl.dataset.mode = 'empty';
      if (!isPod && App.vid.ready()) {
        ftEl.innerHTML = `<button type="button" class="go" id="empty-add">加视频</button>`;
        $('empty-add').onclick = () => App.vid.openAddSheet();
      } else if (isPod && App.ep.failed()) {
        ftEl.innerHTML = `<button type="button" class="go" id="retry">重试</button>`;
        $('retry').onclick = () => App.ep.retry();
      } else {
        ftEl.replaceChildren();
      }
    } else if (!curItem) {
      ftEl.dataset.mode = 'done';
      ftEl.replaceChildren();
    } else if (isPod) {
      App.ep.renderFoot(ftEl, curItem);
    } else {
      App.vid.renderFoot(ftEl, curItem);
    }

    if (sheet.topName() === 'all') sheet.refresh();
  }

  /* ---------- 左右滑实时结算、补对齐与键盘左右键（首页隐藏时一律忽略） ---------- */
  function resolveVisibleIndex() {
    if (homeEl.hidden || deckEl.clientWidth <= 0) return -1;
    const cards = [...deckEl.children];
    if (!cards.length || !cards[0].dataset.k) return -1;
    const m = deckEl.scrollLeft + padLeft();
    let best = 0;
    cards.forEach((c, i) => { if (Math.abs(c.offsetLeft - m) < Math.abs(cards[best].offsetLeft - m)) best = i; });
    if (deckEl.scrollWidth > deckEl.clientWidth + 2 && deckEl.scrollLeft + deckEl.clientWidth >= deckEl.scrollWidth - 2) {
      best = cards.length - 1;
    }
    return best;
  }

  function onSwipeIndex(idx) {
    if (homeEl.hidden || deckEl.clientWidth <= 0) return;
    const l = listOf(st.tab);
    const target = l[idx];
    if (!target || target.key === curKeyOf(st.tab)) return;
    const r = queueStep(l, st, { type: 'swipe', key: target.key, lane: st.tab });
    st = { tab: st.tab, curv: r.curv, curp: r.curp, skipv: r.skipv, skipp: r.skipp };
    keep();
    updateHeader(l, target);
    if (st.tab === 'p') {
      busy = true;
      App.ep.view(target.id, false);
      busy = false;
      App.ep.renderFoot(ftEl, target);
    } else {
      App.vid.renderFoot(ftEl, target);
    }
    updateTabs();
  }

  function settleDeck() {
    const best = resolveVisibleIndex();
    if (best >= 0) onSwipeIndex(best);
  }
  App.settleDeck = settleDeck;

  function scheduleSnap() {
    clearTimeout(snapTimer);
    snapTimer = setTimeout(() => {
      snapTimer = 0;
      if (isTouching() || homeEl.hidden || deckEl.clientWidth <= 0 || Date.now() < scrollLock) return;
      settleDeck();
      const l = listOf(st.tab), idx = l.findIndex(x => x.key === curKeyOf(st.tab));
      if (idx < 0) return;
      const card = deckEl.children[idx];
      if (!card) return;
      const target = targetLeftFor(card);
      if (Math.abs(deckEl.scrollLeft - target) > 1.5) alignDeck(true);
    }, 150);
  }

  /* 触摸滚动开始时浏览器会发 pointercancel，必须把 touch 与非 touch pointer 分开记，避免手指还按着就误判松手 */
  deckEl.addEventListener('touchstart', () => { touchDown = true; scrollLock = 0; clearTimeout(snapTimer); snapTimer = 0; }, { passive: true });
  for (const ev of ['touchend', 'touchcancel']) {
    addEventListener(ev, () => { if (!touchDown) return; touchDown = false; settleDeck(); scheduleSnap(); }, { passive: true });
  }
  deckEl.addEventListener('pointerdown', e => { if (e.pointerType === 'touch') return; mouseDown = true; scrollLock = 0; clearTimeout(snapTimer); snapTimer = 0; }, { passive: true });
  for (const ev of ['pointerup', 'pointercancel']) {
    addEventListener(ev, e => { if (e.pointerType === 'touch' || !mouseDown) return; mouseDown = false; settleDeck(); scheduleSnap(); }, { passive: true });
  }

  deckEl.addEventListener('scroll', () => {
    if (homeEl.hidden || deckEl.clientWidth <= 0) return;
    if (Date.now() < scrollLock) {
      if (lockSmooth || Math.abs(deckEl.scrollLeft - lockTarget) <= 2) return;
      scrollLock = 0;
    }
    if (!rafId) rafId = requestAnimationFrame(() => { rafId = 0; settleDeck(); });
    if (!isTouching()) scheduleSnap();
  }, { passive: true });

  /* 转屏或改窗口宽度时，浏览器会自己挪滚动条；这段时间不认条，排好后仍停在原来那条 */
  let lastWidth = innerWidth;
  addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    if (innerWidth !== lastWidth) {
      lastWidth = innerWidth;
      cancelDeckTimers();
      scrollLock = Date.now() + 300;
      lockSmooth = true;
    }
    resizeTimer = setTimeout(() => {
      if (!homeEl.hidden && deckEl.clientWidth > 0) alignDeck(false);
    }, 80);
  }, { passive: true });

  addEventListener('keydown', e => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    if (sheet.isOpen() || App.fullMode()) return;
    const tag = (document.activeElement || {}).tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    settleDeck();
    const l = listOf(st.tab);
    const i = l.findIndex(x => x.key === curKeyOf(st.tab));
    const step = e.key === 'ArrowRight' ? 1 : -1;
    if (i < 0 || !l[i + step]) return;
    e.preventDefault();
    onSwipeIndex(i + step);
    alignDeck(true);
  });

  /* ---------- 底部两条路入口 ---------- */
  tabV.onclick = () => { settleDeck(); App.setTab('v'); };
  tabP.onclick = () => {
    settleDeck();
    if (st.tab === 'v' && App.ep.playing() && App.ep.playingId()) {
      /* 第 4c 条：点「正在播，回去」直接停到正在响的那一集 */
      st.curp = 'ep:' + App.ep.playingId();
      keep();
    }
    App.setTab('p');
  };

  /* ---------- 「全部」弹层与「设置」弹层 ---------- */
  let allSeg = '', tidy = false;

  function openAllSheet() {
    settleDeck();
    const isVid = st.tab === 'v';
    const l = listOf(st.tab);
    const curItem = l.find(x => x.key === curKeyOf(st.tab));
    allSeg = curItem ? curItem.topic : (topicsOf(l)[0] || '');
    tidy = false;

    sheet.open(el => {
      const list = listOf(st.tab);
      const T = topicsOf(list);
      if (!T.includes(allSeg)) allSeg = T[0] || '';
      const dueTotal = !isVid ? App.ep.totalDue() : 0;
      const curK = curKeyOf(st.tab);

      let html = `<div class="sh"><b>${isVid ? '全部视频' : '全部播客'}</b>${isVid && list.length ? `<button type="button" class="tx" data-sa="tidy">${tidy ? '好了' : '整理'}</button>` : ''}</div>`;
      if (T.length > 1) {
        html += `<div class="seg">${T.map(t => `<button type="button" data-sa="seg" data-v="${esc(t)}" aria-pressed="${t === allSeg}">${esc(t)}</button>`).join('')}</div>`;
      }
      if (!isVid && dueTotal) {
        html += `<button type="button" class="r" data-sa="quizall"><span>攒下没答的题</span><small>${dueTotal} 题</small></button>`;
      }
      const rows = list.filter(x => !T.length || x.topic === allSeg);
      html += rows.map(x => {
        if (isVid && tidy) {
          return `<div class="r"><span>${esc(x.title)}</span><button type="button" class="tx" data-sa="out" data-id="${esc(x.id)}">移出</button></div>`;
        }
        const right = x.done ? '' : x.pos > 5 ? '到 ' + mmss(x.pos) : (x.dur ? lg(x.dur) : '');
        return `<button type="button" class="r${x.key === curK ? ' on' : ''}${x.done ? ' ok' : ''}" style="${col(x.topic)}" data-sa="pick" data-k="${esc(x.key)}"><span>${esc(x.title)}</span><small>${esc(right)}</small>${x.done ? svg('tick') : ''}</button>`;
      }).join('');
      html += `<div class="end">${isVid ? '<button type="button" class="tx" data-sa="add">加视频</button>' : '<span></span>'}<button type="button" class="tx" data-sa="set">设置</button></div>`;

      el.innerHTML = html;
      el.onclick = e => {
        const b = e.target.closest('[data-sa]'); if (!b) return;
        const a = b.dataset.sa;
        if (a === 'tidy') { tidy = !tidy; sheet.refresh(); }
        else if (a === 'seg') { allSeg = b.dataset.v; sheet.refresh(); }
        else if (a === 'pick') { App.pick(b.dataset.k); sheet.closeAll(); }
        else if (a === 'out') { App.vid.remove(b.dataset.id); }
        else if (a === 'quizall') { App.ep.openDueQuiz(); }
        else if (a === 'add') { App.vid.openAddSheet(); }
        else if (a === 'set') { openSettingsSheet(); }
      };
    }, { name: 'all' });
  }

  function openSettingsSheet() {
    let maxEl = null;
    const commitBudget = () => {
      if (!maxEl) return;
      const v = maxEl.value.trim();
      if (v !== String(App.vid.getBudget())) App.vid.setBudget(v);
    };
    sheet.open(el => {
      const rate = App.ep.getRate();
      const rates = [1, 1.25, 1.5, 2];
      el.innerHTML =
        `<div class="sh"><b>设置</b></div>` +
        `<div class="r"><span>播客速度</span></div>` +
        `<div class="seg">${rates.map(r => `<button type="button" data-st="rate" data-v="${r}" aria-pressed="${r === rate}">${r}×</button>`).join('')}</div>` +
        `<div class="r"><span>每天最多看几分钟</span><input id="max" inputmode="numeric" value="${App.vid.getBudget()}" aria-label="每天最多看几分钟"></div>` +
        `<div class="r"><span>今天看了</span><small>${App.vid.todayMins()} 分钟</small></div>` +
        `<button type="button" class="r" data-st="move"><span>搬到另一台设备</span>${svg('chev')}</button>` +
        `<button type="button" class="r" data-st="mark"><span>电脑上一键加视频</span>${svg('chev')}</button>`;
      maxEl = el.querySelector('#max');
      maxEl.onchange = commitBudget;
      maxEl.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); commitBudget(); maxEl.blur(); } };
      el.onclick = e => {
        const b = e.target.closest('[data-st]'); if (!b) return;
        const a = b.dataset.st;
        if (a === 'rate') { App.ep.setRate(parseFloat(b.dataset.v)); sheet.refresh(); }
        else if (a === 'move') { commitBudget(); App.vid.openMoveSheet(); }
        else if (a === 'mark') { commitBudget(); App.vid.openMarkSheet(); }
      };
    }, { name: 'set', onClose: commitBudget });
  }

  hdBtn.onclick = openAllSheet;

  /* 启动 */
  App.bootVid();
  App.boot();
  draw(true);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
})();
