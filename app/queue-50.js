/* 4.0 两条路导航：首页是主题块 + 接着看/接着听卡，点进主题后点哪条直接放哪条；
   看视频（v）与听播客（p）严格隔离，无左右滑卡片，无「全部」弹层。 */
'use strict';
(() => {
  /* ---------- 纯函数：不碰页面和存储，Node 可直接 require 测 ---------- */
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

  /* 播客播完后的下一集推算：本主题后面未听 -> 本主题其余未听 -> 下一主题未听 -> null */
  function pickNext(items, opts = {}) {
    const pool = opts.lane ? laneItems(items, opts.lane) : items;
    const { topic, fromKey = '' } = opts;
    const open = pool.filter(x => !x.done);
    if (!open.length) return { item: null };
    const T = topicsOf(pool);
    const main = T.filter(t => t !== USER_TOPIC), hasUser = T.includes(USER_TOPIC);
    const inUser = topic === USER_TOPIC;
    const mBase = !inUser && topic && main.includes(topic) ? main.indexOf(topic) : 0;

    const findInTopic = t => {
      const cand = open.filter(y => y.topic === t);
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

    const order = inUser
      ? [USER_TOPIC, ...main]
      : [...main.map((_, i) => main[(mBase + i) % main.length]), ...(hasUser ? [USER_TOPIC] : [])];
    for (const t of order) {
      const x = findInTopic(t);
      if (x) return { item: x };
    }
    return { item: open[0] };
  }

  /* 首次从 2.1 升级：只读旧 app-cur 决定初始 tab，旧键不动 */
  function migrateState(oldCur) {
    if (typeof oldCur === 'string' && oldCur.startsWith('ep:')) return { tab: 'p' };
    return { tab: 'v' };
  }

  /* 第 2 步：接着看/接着听卡：取本类最近打开过、有进度、没看完、没移出的那一条 */
  function continueItem(items, hist = {}, opts = {}) {
    const playingKey = opts.playingKey || '';
    const fallbackKey = opts.fallbackKey || '';
    const cand = items.filter(x => !x.done && ((x.pos >= 1) || (playingKey && x.key === playingKey)));
    if (!cand.length) return null;
    return [...cand].sort((a, b) => {
      const ap = playingKey && a.key === playingKey ? 1 : 0;
      const bp = playingKey && b.key === playingKey ? 1 : 0;
      if (bp !== ap) return bp - ap;
      const at = Number(hist[a.key]) || 0;
      const bt = Number(hist[b.key]) || 0;
      if (bt !== at) return bt - at;
      const af = fallbackKey && a.key === fallbackKey ? 1 : 0;
      const bf = fallbackKey && b.key === fallbackKey ? 1 : 0;
      if (bf !== af) return bf - af;
      return 0;
    })[0];
  }

  /* 第 3 步：主题大卡：先取本主题最近看过且没看完的，没有就取第一条没看的；全看完返回 null */
  function nextOfTopic(items, topic, hist = {}, opts = {}) {
    const playingKey = opts.playingKey || '';
    const g = items.filter(x => x.topic === topic);
    const inProg = g.filter(x => !x.done && ((x.pos >= 1) || (playingKey && x.key === playingKey)));
    if (inProg.length) {
      return [...inProg].sort((a, b) => {
        const ap = playingKey && a.key === playingKey ? 1 : 0;
        const bp = playingKey && b.key === playingKey ? 1 : 0;
        if (bp !== ap) return bp - ap;
        return (Number(hist[b.key]) || 0) - (Number(hist[a.key]) || 0);
      })[0];
    }
    return g.find(x => !x.done) || null;
  }

  /* 第 8 步：历史列表：有打开时间的按时间倒序；升级补进来的（有进度/笔记/看完/答题记录但无时间）排在后面 */
  function historyItems(items, hist = {}) {
    const timed = [], untimed = [];
    for (const x of items) {
      const ts = Number(hist[x.key]) || 0;
      if (ts > 0) timed.push({ x, ts });
      else if (x.done || x.pos >= 1 || x.opened || x.hasNotes || x.hasActivity) untimed.push(x);
    }
    timed.sort((a, b) => b.ts - a.ts);
    return [...timed.map(o => o.x), ...untimed];
  }

  /* 第 8 步：历史日期：今天、昨天、更早写「12 月 20 日」；无时间写「更早」 */
  function histDateLabel(ts, nowMs = Date.now()) {
    const t = Number(ts);
    if (!Number.isFinite(t) || t <= 0) return '更早';
    const d = new Date(t), now = new Date(nowMs);
    const t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const d0 = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diff = Math.round((t0 - d0) / 86400000);
    if (diff === 0) return '今天';
    if (diff === 1) return '昨天';
    return (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日';
  }

  /* 第 13 步：合并 app-hist，每条取较新时间 */
  function mergeHist(local = {}, incoming = {}) {
    const out = {};
    for (const [k, v] of Object.entries(local || {})) {
      const ts = +v;
      if (typeof k === 'string' && Number.isFinite(ts) && ts > 0) out[k] = ts;
    }
    for (const [k, v] of Object.entries(incoming || {})) {
      if (typeof k !== 'string' || (!k.startsWith('vid:') && !k.startsWith('ep:'))) continue;
      const ts = +v;
      if (!Number.isFinite(ts) || ts <= 0) continue;
      if (ts > (out[k] || 0)) out[k] = ts;
    }
    return out;
  }

  /* 播客播完后取下一集：本主题里它后面没听的，再是后面主题的。不绕回开头，听到最后一集就停；不自动跳进别人的长节目 */
  function nextPodcast(items, endedKey) {
    const pool = laneItems(items, 'p'), i = pool.findIndex(x => x.key === endedKey);
    return pool.slice(i + 1).find(x => !x.done && !(x.ext && x.topic !== pool[i]?.topic)) || null;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      USER_TOPIC, kindOf, topicsOf, laneItems, pickNext, migrateState,
      continueItem, nextOfTopic, historyItems, histDateLabel, mergeHist, nextPodcast
    };
    return;
  }
  if (typeof App === 'undefined' || !App.ep || !App.vid) return;

  /* ---------- 页面状态与连接 ---------- */
  const $ = id => document.getElementById(id);
  const { store, hist, nav, sheet, col, esc, svg, fil, clock, lg } = App;
  const barEl = $('bar'), pgEl = $('pg'), tabT = $('tab-t'), tabV = $('tab-v'), tabP = $('tab-p'), bootEl = $('boot'), miniEl = $('mini');

  /* 读取当前入口：从 3.0 升级保留 app-tab 与旧键不删，先显示首页；从未建 app-tab 时从旧 app-cur 只读迁移 */
  let tab = 'v', topic = '', tidy = false;
  if (!store.has('tab')) {
    tab = migrateState(store.get('cur', '')).tab;
    store.set('tab', tab);
  } else {
    tab = store.get('tab', 'v') === 'p' ? 'p' : 'v';
  }

  /* 平时那一页：在「今天」页时，细条仍跟着它 */
  const lane = () => tab === 't' ? (store.get('tab', 'v') === 'p' ? 'p' : 'v') : tab;
  /* 换下来的旧片单（old）只在「历史」里 */
  const listOf = (lane, all) => lane === 'p' ? laneItems(App.ep.list(), 'p') : laneItems(App.vid.list().filter(x => all || !x.old), 'v');
  const isV = () => tab === 'v';

  Object.defineProperty(App, 'tab', { get: () => tab });
  Object.defineProperty(App, 'topic', { get: () => topic });

  function leaveTopicUI() {
    topic = '';
    tidy = false;
    draw();
  }

  function openTopic(targetTab, topicName) {
    if (targetTab && targetTab !== tab) {
      tab = targetTab === 'p' ? 'p' : 'v';
      store.set('tab', tab);
    }
    const wasInTopic = !!topic;
    topic = topicName;
    tidy = false;
    if (!wasInTopic) nav.push(leaveTopicUI);
    draw();
  }

  function enterTopicUnwind(targetTab, topicName) {
    tab = targetTab === 'p' ? 'p' : 'v';
    store.set('tab', tab);
    topic = topicName;
    tidy = false;
    nav.unwindTo(1, leaveTopicUI);
    draw();
  }

  function goTopicFromFull(topicName) {
    tab = 'v';
    store.set('tab', 'v');
    topic = topicName;
    tidy = false;
    nav.unwindTo(1, leaveTopicUI);
    draw();
  }

  App.openTopic = openTopic;
  App.enterTopicUnwind = enterTopicUnwind;
  App.goTopicFromFull = goTopicFromFull;

  App.nextPodcast = endedKey => {
    const next = nextPodcast(App.ep.list(), endedKey);
    return next ? next.key : '';
  };

  App.onVideoRemoved = (removedTopic, remainInTopic) => {
    if (tab === 'v' && topic === removedTopic && !remainInTopic) {
      leaveTopicUI();
      nav.pop(1);
      return;
    }
    draw();
  };

  /* 同步打开任意条目（视频进播放页，播客同步调用 play() 进播放页） */
  function openItem(key, opts = {}) {
    if (typeof key !== 'string') return;
    /* 无论从哪里打开，下面都先垫好它所在的主题清单：返回一律先到清单，再到首页 */
    const lane = key.startsWith('ep:') ? 'p' : 'v';
    const it = listOf(lane).find(x => x.key === key);
    if (it && !(tab === lane && topic === it.topic)) {
      const had = !!topic;
      tab = lane;
      store.set('tab', tab);
      topic = it.topic;
      tidy = false;
      if (!had && opts.replaceNav) { nav.replace(leaveTopicUI); opts = { ...opts, replaceNav: false }; }
      else if (!had) nav.push(leaveTopicUI);
      opts.from = 'topic';
      draw();
    }
    if (key.startsWith('vid:')) {
      held = false;
      App.vid.open(key.slice(4), { from: opts.from || (topic ? 'topic' : 'home'), replaceNav: !!opts.replaceNav });
    } else if (key.startsWith('ep:')) {
      App.ep.openPlayer(key.slice(3), { autoPlay: opts.autoPlay !== false, replaceNav: !!opts.replaceNav });
    }
  }

  function updateTabs() {
    $('home').dataset.tab = tab;
    tabT.setAttribute('aria-current', String(tab === 't'));
    tabV.setAttribute('aria-current', String(tab === 'v'));
    tabP.setAttribute('aria-current', String(tab === 'p'));
  }

  /* 自动接到别的主题的一集时，收起后看到的清单跟着换 */
  App.followTopic = name => { if (tab === 'p' && topic && listOf('p').some(x => x.topic === name)) topic = name; };

  /* 底部细条：正在响的播客；没有就是这一类上次没看完、没听完的那条。左边按钮就地播放或暂停，其余地方点开 */
  let held = false; // 这次放过的播客，暂停了也留在细条里，直到去看视频
  function miniItem() {
    const playId = App.ep.playingId(), loud = App.ep.playing() && playId;
    if (loud) held = true;
    const ep = held && listOf('p').find(x => x.key === 'ep:' + playId);
    if (ep && (loud || !ep.done)) return ep;
    const fallbackKey = lane() === 'v' ? store.get('curv', '') : (App.ep.last() || store.get('curp', ''));
    return continueItem(listOf(lane()), hist.dump(), { fallbackKey });
  }
  function drawMini() {
    const x = tidy ? null : miniItem();
    miniEl.hidden = !x;
    if (!x) { miniEl.innerHTML = miniEl.dataset.k = ''; return; }
    const pod = x.key.startsWith('ep:'), loud = pod && App.ep.playing();
    const bad = pod && x.id === App.ep.playingId() && App.ep.trouble();
    miniEl.dataset.k = x.key;
    miniEl.setAttribute('style', col(x.topic));
    const icon = fil(loud ? 'pause' : 'play');
    miniEl.innerHTML =
      (pod ? `<button type="button" class="pp" data-a="pp" aria-label="${loud ? '暂停' : '播放'}">${icon}</button>` : '') +
      `<button type="button" class="ct" data-a="go">${pod ? '' : `<i class="pp">${icon}</i>`}<div><b>${esc(x.title)}</b><small>${bad ? esc(bad) : `${loud ? '正在播' : pod ? '接着听' : '接着看'}，<span>${clock(x.pos)}</span>`}</small></div></button>` +
      `<u style="width:${x.dur > 0 ? Math.min(100, x.pos / x.dur * 100) : 0}%"></u>`;
  }
  miniEl.addEventListener('click', e => {
    const b = e.target.closest('[data-a]'), k = miniEl.dataset.k;
    if (!b || !k) return;
    const mine = k === 'ep:' + App.ep.playingId() && App.ep.loaded();
    if (b.dataset.a === 'pp') { if (mine) App.ep.toggle(); else App.ep.start(k.slice(3)); return; }
    openItem(k, { autoPlay: !mine });
  });
  $('au').addEventListener('timeupdate', () => {
    const x = miniEl.hidden || !App.ep.playing() ? null : miniItem();
    if (!x || miniEl.dataset.k !== x.key) return;
    const s = miniEl.querySelector('span');
    if (s) s.textContent = clock(x.pos);
    miniEl.querySelector('u').style.width = Math.min(100, x.pos / x.dur * 100) + '%';
  });

  /* 重画时记住每个页面滚到哪，返回和「移出」后不跳回最上面 */
  const scrolled = {};
  let paintedAs = '', blind = false;
  function paint(html, id) {
    const box = pgEl.querySelector('.tps,.ls');
    if (box && paintedAs && !blind && !$('home').hidden) scrolled[paintedAs] = box.scrollTop;
    pgEl.innerHTML = html;
    paintedAs = id;
    blind = $('home').hidden;
    const now = pgEl.querySelector('.tps,.ls');
    if (now && scrolled[id] != null) now.scrollTop = scrolled[id];
    else if (now && !blind) now.querySelector('.nx,.cur')?.scrollIntoView({ block: 'nearest' });
  }

  function renderHome(l) {
    const vMode = isV();
    barEl.innerHTML = `<h3>${vMode ? '看视频' : '听播客'}</h3><div><button type="button" data-a="hist">历史</button><button type="button" data-a="more">更多</button></div>`;
    pgEl.removeAttribute('style');

    const T = topicsOf(l);
    let topicsHtml = '';
    if (!l.length) {
      if (!vMode && !App.ep.ready()) topicsHtml = `<p class="msg">正在取节目…</p>`;
      else if (vMode && !App.vid.ready()) topicsHtml = `<p class="msg">正在取片单…</p>`;
      else if (!vMode && App.ep.failed()) topicsHtml = `<p class="msg">播客没取到，检查网络后再试。</p><button type="button" class="go" data-a="retry">重试</button>`;
      else if (vMode) topicsHtml = `<p class="msg">还没有内容，点「更多」加一条。</p>`;
      else topicsHtml = `<p class="msg">还没有播客，联网后重试。</p>`;
    } else {
      const unit = vMode ? '条' : '集';
      const verb = vMode ? '看' : '听';
      topicsHtml = T.map(t => {
        const g = l.filter(x => x.topic === t);
        const d = g.filter(x => x.done).length;
        return `<button type="button" class="tp" data-a="topic" data-t="${esc(t)}" style="${col(t)}">` +
          `<em aria-hidden="true">${g.length}</em>` +
          `<b>${esc(t)}</b>` +
          `<p>${g.length} ${unit}${d ? `，${verb}过 ${d} ${unit}` : ''}</p>` +
          `</button>`;
      }).join('');
    }

    paint(`<div class="tps">${topicsHtml}</div>`, tab);
  }

  function renderTopic(l) {
    const vMode = isV();
    const g = l.filter(x => x.topic === topic);
    if (!g.length) {
      topic = '';
      tidy = false;
      return renderHome(l);
    }

    barEl.innerHTML =
      `<button type="button" class="bk" data-a="up">${svg('back')}${esc(topic)}</button>` +
      (vMode ? `<div><button type="button" data-a="tidy" style="color:var(--mute)">${tidy ? '好了' : '整理'}</button></div>` : '');
    pgEl.setAttribute('style', col(topic));

    const histMap = hist.dump();
    /* 细条里有本主题的一条时，「接着」就在细条上，清单里只标出它；没有时，下一条在清单原来的位置放大 */
    const inMini = miniItem()?.key, here = g.some(x => x.key === inMini);
    const next = here || tidy ? null : nextOfTopic(l, topic, histMap);

    let nxHtml = '';
    if (next) {
      const meta = vMode ? next.meta : (next.n ? `第 ${next.n} 集，${next.meta}` : next.meta);
      let cta;
      if (vMode && next.site === 'web') cta = next.opened ? '再打开' : '开始看';
      else if (next.pos >= 1) cta = '从 ' + clock(next.pos) + (vMode ? ' 接着看' : ' 接着听');
      else cta = vMode ? '开始看' : '开始听';
      nxHtml =
        `<button type="button" class="nx" data-a="go" data-k="${esc(next.key)}" data-from="topic">` +
        `<small>${esc(meta)}</small>` +
        `<b>${esc(next.title).replace(/[：，]/, '$&<br>')}</b>` +
        `<span>${fil('play')}${esc(cta)}</span>` +
        `</button>`;
    }

    const listHtml = g.map(x => {
      if (x === next) return nxHtml;
      if (vMode && tidy) {
        return `<div class="r"><span>${esc(x.title)}</span><button type="button" class="tx" data-a="out" data-id="${esc(x.id)}">移出</button></div>`;
      }
      const cur = x.key === inMini;
      const right = x.done ? '' : cur && !vMode && App.ep.playing() ? '正在播' : x.pos >= 1 ? '到 ' + clock(x.pos) : (x.dur ? lg(x.dur) : '');
      return `<button type="button" class="r${x.done ? ' ok' : ''}${cur ? ' cur' : ''}" data-a="go" data-k="${esc(x.key)}" data-from="topic">` +
        (vMode || x.ext ? '' : `<em>${x.n || ''}</em>`) +
        `<span>${esc(x.title)}</span>` +
        `<small>${esc(right)}</small>` +
        (x.done ? svg('tick') : '') +
        `</button>`;
    }).join('');

    paint(`<div class="ls">${listHtml}</div>`, tab + ':' + topic);
  }

  /* ---------- 「今天」：每天最多 3 条，看完点掉 ----------
     内容在 today.json，每天由信息源那边换。点掉的记在 app-today-seen，换天时没点掉的也收进去，都在「看视频」的历史里。
     不要这一页时把 TODAY 改成 false，其余照旧。 */
  const TODAY = true;
  let wide1 = '', lately = [], latelyAt = 0, asked = 0, askedDay = '', touched = false;
  const mem = {};
  const rd = k => mem[k] || store.get(k, null);
  const wr = (k, v) => { if (store.set(k, v)) delete mem[k]; else mem[k] = v; };
  const londonDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const dayText = d => { const t = new Date(d + 'T12:00:00Z'); return `${t.getUTCMonth() + 1} 月 ${t.getUTCDate()} 日，周${'日一二三四五六'[t.getUTCDay()]}`; };
  const s1 = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';
  const https = u => /^https:\/\/[^\s"'<>]{4,900}$/.test(u || '') ? u : '';
  const TYPES = { 看: '看', 听: '听', 读: '读', 做: '要做' };

  function cleanItem(x) {
    if (!x || typeof x !== 'object' || !s1(x.id, 80) || !s1(x.title, 200)) return null;
    return {
      id: s1(x.id, 80), type: TYPES[x.type] ? x.type : '读', topic: s1(x.topic, 40), title: s1(x.title, 200), by: s1(x.by, 80),
      lang: s1(x.lang, 40), sub: s1(x.sub, 80), src: https(x.src), ep: s1(x.ep, 80), url: https(x.url), act: s1(x.act, 30),
      dur: +x.dur > 0 ? +x.dur : 0, until: typeof x.until === 'number' ? x.until : Date.parse(x.until || '') || 0,
      text: (Array.isArray(x.text) ? x.text : [x.text]).map(t => s1(t, 300)).filter(Boolean).slice(0, 3)
    };
  }
  function cleanToday(d) {
    if (!d || !/^\d{4}-\d\d-\d\d$/.test(d.date) || isNaN(Date.parse(d.date)) || !Array.isArray(d.items)) return null;
    const ids = new Set();
    return { date: d.date, items: d.items.map(cleanItem).filter(x => x && !ids.has(x.id) && ids.add(x.id)).slice(0, 3) };
  }
  function seen() {
    const o = rd('today-seen'), out = {};
    for (const [k, v] of Object.entries(o && typeof o === 'object' ? o : {})) {
      const x = cleanItem({ ...v, id: k });
      if (x && +v.at > 0) out[k] = { ...x, at: +v.at, lapsed: !!v.lapsed };
    }
    return out;
  }
  const keep = o => wr('today-seen', Object.fromEntries(Object.entries(o).sort((a, b) => b[1].at - a[1].at).slice(0, 300)));
  const sheetOf = () => cleanToday(rd('today'));
  const fits = x => !x.until || x.until > Date.now();
  function live() {
    const d = sheetOf(), s = seen();
    return d ? d.items.filter(x => fits(x) && !(s[x.id] && !s[x.id].lapsed)) : [];
  }
  const due = () => { const d = sheetOf(); return !!d && d.date === londonDay() && live().length > 0; };

  function take(raw) {
    const d = cleanToday(raw), was = sheetOf();
    if (!d || (was && d.date < was.date)) return;
    const s = seen(), now = new Set(d.items.map(x => x.id));
    if (was && was.date !== d.date) {
      for (const x of was.items) if (!s[x.id] && !now.has(x.id) && fits(x)) s[x.id] = { ...x, at: Date.parse(was.date + 'T12:00:00Z'), lapsed: true };
      wide1 = '';
    }
    for (const id of now) if (s[id]?.lapsed) delete s[id];
    keep(s);
    wr('today', d);
  }
  async function pullToday() {
    if (Date.now() - asked < 60000 && askedDay === londonDay()) return;
    asked = Date.now(); askedDay = londonDay();
    try {
      const r = await fetch('today.json?t=' + Math.floor(Date.now() / 60000), { cache: 'no-store' });
      if (!r.ok) throw 0;
      take(await r.json());
    } catch (e) { asked = 0; }
    /* 刚打开、还没碰过屏幕才自己翻到「今天」，不抢正在用的 */
    if (tab !== 't' && !touched && !topic && !App.fullMode() && !sheet.isOpen() && !App.ep.playing() && due()) tab = 't';
    draw();
  }
  if (TODAY) {
    for (const n of ['pointerdown', 'keydown']) addEventListener(n, () => { touched = true; }, true);
    addEventListener('online', pullToday);
    addEventListener('storage', e => { if (/^app-today/.test(e.key || '')) App.changed(); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (askedDay && askedDay !== londonDay()) touched = false;
      pullToday();
    });
  }

  function dismiss(id) {
    const x = live().find(i => i.id === id), now = Date.now();
    /* 上一条刚消失、下一条补到手指底下时，连着的第二下不算 */
    if (!x || now - latelyAt < 300) return;
    const s = seen();
    s[id] = { ...x, at: now };
    keep(s);
    lately = now - latelyAt < 5000 ? [...lately, id] : [id];
    latelyAt = now;
    if (wide1 === id) wide1 = '';
    draw();
    App.toast(`点掉了 ${lately.length} 条`, '撤回', () => {
      const o = seen();
      for (const i of lately) delete o[i];
      keep(o);
      lately = []; latelyAt = 0;
      draw();
    }, 5000);
  }
  const epOf = x => x.ep && listOf('p').find(e => e.key === 'ep:' + x.ep);
  /* 站外的用真链接，主屏幕图标里也打得开；YouTube 和 App 里能放的用按钮 */
  function linkTag(x, attrs, inner) {
    const here = epOf(x) || (x.url && App.vid.linkKind(x.url) !== 'out');
    return here || !x.url
      ? `<button type="button" ${attrs} data-id="${esc(x.id)}">${inner}</button>`
      : `<a ${attrs} data-id="${esc(x.id)}" href="${esc(x.url)}" target="_blank" rel="noopener">${inner}</a>`;
  }
  /* 哪条第一次点开是什么时候，只记在这台设备上：app-today-open，{ id: 毫秒 } */
  const opened = () => Object.fromEntries(Object.entries(rd('today-open') || {}).filter(([, t]) => +t > 0).sort((a, b) => b[1] - a[1]).slice(0, 300));
  function noteOpen(id) {
    const o = opened();
    if (id && !o[id]) wr('today-open', { ...o, [id]: Date.now() });
  }
  function openToday(x) {
    if (!x) return;
    const e = epOf(x);
    if (e) openItem(e.key);
    else if (x.url) { held = false; App.vid.openLink(x); }
  }
  function untilText(ms) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).formatToParts(ms).map(o => [o.type, o.value]));
    return `${p.month} 月 ${p.day} 日 ${p.hour}:${p.minute} 前`;
  }
  function renderToday() {
    const d = sheetOf(), l = live(), today = londonDay(), old = !!d && d.date !== today;
    barEl.innerHTML = `<h3>今天</h3><span class="day">${dayText(old && l.length ? d.date : today)}</span>`;
    pgEl.removeAttribute('style');
    if (!l.length) {
      const some = d && !old && d.items.some(x => seen()[x.id]);
      const t = !d ? (asked ? '正在取…' : '没取到') : old ? '今天的还没到' : d.items.length ? '今天看完了' : '今天没有值得看的';
      const more = some ? '点掉的在「看视频」的历史里' : !d && !asked ? '联网后会自动出现' : '';
      paint(`<div class="fin"><b>${t}</b>${more ? `<span>${more}</span>` : ''}</div>`, 't');
      return;
    }
    const on = wide1 === '-' ? null : l.find(x => x.id === wide1) || l[0];
    paint(`<div class="ls td">${l.map(x => {
      const kind = x.url ? App.vid.linkKind(x.url) : '', play = x.type === '看' || x.type === '听';
      const meta = [TYPES[x.type], x.until ? untilText(x.until) : x.by, kind === 'yt' && 'YouTube', x.lang, x.dur && lg(x.dur)].filter(Boolean).join('，');
      const act = x.act || (kind === 'yt' ? '去 YouTube 看' : play ? '开始' + x.type : '看原文');
      return `<article class="nt1${x === on ? ' on' : ''}" style="${col(x.topic)}">` +
        `<button type="button" class="tt" data-a="td-open" data-id="${esc(x.id)}" aria-expanded="${x === on}"><small>${esc(meta)}</small><b>${esc(x.title)}</b></button>` +
        `<button type="button" class="ok1" data-a="td-ok" data-id="${esc(x.id)}" aria-label="看完了，点掉：${esc(x.title)}">${svg('tick')}</button>` +
        (x === on ? x.text.map(t => `<p>${esc(t)}</p>`).join('') + (epOf(x) || x.url ? linkTag(x, 'class="ta" data-a="td-go"', (play ? fil('play') : '') + esc(act) + (play ? '' : svg('chev'))) : '') : '') +
        `</article>`;
    }).join('')}</div>`, 't');
  }
  App.today = {
    dump: () => ({ day: rd('today'), seen: seen(), open: opened() }),
    merge(o) {
      if (!o || typeof o !== 'object') return;
      take(o.day);
      const a = opened(), z = o.open && typeof o.open === 'object' ? o.open : {};
      for (const [k, t] of Object.entries(z)) if (+t > 0 && !(a[k] <= +t)) a[k] = +t;
      wr('today-open', a);
      const s = seen(), got = o.seen && typeof o.seen === 'object' ? o.seen : {};
      for (const [k, v] of Object.entries(got)) if (v && +v.at > 0 && (!s[k] || (s[k].lapsed && !v.lapsed))) s[k] = { ...v, id: k };
      keep(s);
    }
  };

  function draw() {
    if (bootEl && !bootEl.hidden) bootEl.hidden = true;
    const l = tab === 't' ? [] : listOf(tab);
    updateTabs();
    if (tab === 't') renderToday();
    else if (topic) renderTopic(l);
    else renderHome(l);
    drawMini();
    App.placeToast();
    if (isV() && l.length) {
      const m = miniItem();
      const x = m && m.key.startsWith('vid:') ? m : nextOfTopic(l, topic || l[0].topic, hist.dump());
      App.vid.warm(x ? x.id : '');
    }
    if ((sheet.topName() === 'hist' || sheet.topName() === 'more') && document.activeElement?.id !== 'max') sheet.refresh();
  }

  App.changed = draw;

  /* ---------- 首页与主题页点击事件 ---------- */
  barEl.addEventListener('click', e => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const a = b.dataset.a;
    if (a === 'hist') openHistSheet();
    else if (a === 'more') openMoreSheet();
    else if (a === 'up') { leaveTopicUI(); nav.pop(1); }
    else if (a === 'tidy') { tidy = !tidy; draw(); }
  });

  pgEl.addEventListener('click', e => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const a = b.dataset.a;
    if (a === 'topic') openTopic(tab, b.dataset.t);
    else if (a === 'go') openItem(b.dataset.k, { from: b.dataset.from || (topic ? 'topic' : 'home') });
    else if (a === 'out') App.vid.remove(b.dataset.id);
    else if (a === 'retry') App.ep.retry();
    else if (a === 'td-open') { wide1 = b.getAttribute('aria-expanded') === 'true' ? '-' : b.dataset.id; draw(); }
    else if (a === 'td-ok') dismiss(b.dataset.id);
    else if (a === 'td-go') { noteOpen(b.dataset.id); if (b.tagName !== 'A') openToday(live().find(x => x.id === b.dataset.id)); }
  });

  /* ---------- 底部入口 ---------- */
  const goTab = t => () => {
    if (topic) { topic = ''; tidy = false; nav.pop(1); }
    else if (tab === t) return;
    tab = t;
    if (t !== 't') store.set('tab', t);
    draw();
  };
  tabT.onclick = goTab('t');
  tabV.onclick = goTab('v');
  tabP.onclick = goTab('p');

  /* ---------- 「历史」弹层 ---------- */
  function openHistSheet() {
    sheet.open(el => {
      const vMode = isV();
      const l = listOf(tab, true);
      const histMap = hist.dump();
      const rows = historyItems(l, histMap);
      const nowMs = Date.now();
      const vids = rows.map(x => {
        const ts = histMap[x.key] || 0;
        const dStr = histDateLabel(ts, nowMs);
        const rStr = x.done ? (vMode ? '看完了' : '听完了') : (vMode && x.site === 'web' ? '' : x.pos < 1 ? '刚打开' : '到 ' + clock(x.pos));
        return `<button type="button" class="r hist-r" data-h="go" data-k="${esc(x.key)}">` +
          `<span class="two2"><span class="ht">${esc(x.title)}</span><small>${esc(dStr)}，${esc(x.topic)}</small></span>` +
          `<small>${esc(rStr)}</small>` +
          `</button>`;
      });
      /* 「今天」里点掉的也在这儿，按时间插进去；在 App 里放过的上面已经有了 */
      const all = rows.map((x, i) => [histMap[x.key] || 0, vids[i]]), have = new Set(rows.map(x => x.id));
      if (vMode && TODAY) for (const x of Object.values(seen())) {
        if (App.vid.linkKind(x.url) === 'in' && have.has(App.vid.linkId(x.url))) continue;
        all.push([x.at, linkTag(x, 'class="r hist-r" data-h="td"',
          `<span class="two2"><span class="ht">${esc(x.title)}</span><small>${esc(histDateLabel(x.at, nowMs))}，${esc(x.topic || '今天')}</small></span><small>${x.lapsed ? '没点掉' : '点掉了'}</small>`)]);
      }
      const listHtml = all.sort((a, b) => b[0] - a[0]).map(r => r[1]).join('');
      el.innerHTML = `<div class="sh"><b>${vMode ? '看过的' : '听过的'}</b></div>${listHtml || '<p class="msg">还没有。</p>'}`;
      el.onclick = e => {
        const b = e.target.closest('[data-h]');
        if (!b) return;
        if (b.dataset.h === 'td') {
          noteOpen(b.dataset.id);
          if (b.tagName === 'A') return;
          const x = seen()[b.dataset.id];
          sheet.closeAll();
          if (x) openToday(x);
          return;
        }
        const k = b.dataset.k;
        sheet.closeAll(true);
        openItem(k, { from: 'home', replaceNav: true });
      };
    }, { name: 'hist' });
  }

  /* ---------- 「更多」弹层：看视频和听播客各只列自己用得到的 ---------- */
  function openMoreSheet() {
    let maxEl = null;
    const commitBudget = () => {
      if (!maxEl) return;
      const v = maxEl.value.trim();
      if (v !== String(App.vid.getBudget())) App.vid.setBudget(v);
    };
    sheet.open(el => {
      const vMode = isV(), rate = App.ep.getRate(), dueTotal = App.ep.totalDue();
      const row = (m, t) => `<button type="button" class="r" data-m="${m}"><span>${t}</span>${svg('chev')}</button>`;
      el.innerHTML =
        `<div class="sh"><b>更多</b></div>` +
        (vMode
          ? row('add', '加视频') + row('mark', '电脑上一键加视频') +
            `<div class="r"><span>每天最多看几分钟</span><input id="max" inputmode="numeric" value="${App.vid.getBudget()}" aria-label="每天最多看几分钟"></div>` +
            `<div class="r"><span>今天看了</span><small>${App.vid.todayMins()} 分钟</small></div>`
          : (dueTotal > 0 ? `<button type="button" class="r" data-m="quizall"><span>攒下没答的题</span><small>${dueTotal} 题</small></button>` : '') +
            `<div class="r"><span>播客速度</span></div>` +
            `<div class="seg">${[1, 1.25, 1.5, 2].map(r => `<button type="button" data-m="rate" data-v="${r}" aria-pressed="${r === rate}">${r}×</button>`).join('')}</div>`) +
        row('move', '搬到另一台设备');
      maxEl = el.querySelector('#max');
      if (maxEl) {
        maxEl.onchange = commitBudget;
        maxEl.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); maxEl.blur(); } };
      }
      el.onclick = e => {
        const b = e.target.closest('[data-m]');
        if (!b) return;
        const a = b.dataset.m;
        if (a === 'rate') { App.ep.setRate(parseFloat(b.dataset.v)); sheet.refresh(); return; }
        if (a === 'quizall') { App.ep.openDueQuiz(); return; }
        commitBudget();
        if (a === 'add') App.vid.openAddSheet();
        else if (a === 'move') App.vid.openMoveSheet();
        else if (a === 'mark') App.vid.openMarkSheet();
      };
    }, { name: 'more', onClose: commitBudget });
  }

  /* 启动：今天还有没点掉的，先到「今天」 */
  tabT.hidden = !TODAY;
  if (TODAY) { if (due()) tab = 't'; pullToday(); }
  App.ready4 = true;
  App.bootVid();
  App.boot();
  draw();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
})();
