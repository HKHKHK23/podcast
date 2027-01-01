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
    /* config.js 里的次序；没写进去的主题排在后面，「自己加的」最后 */
    const T = (typeof App === 'object' && App.conf?.topics) || [], at = t => t === USER_TOPIC ? 1e6 : T.includes(t) ? T.indexOf(t) : 1e5;
    return [...new Set(items.map(x => x.topic))].sort((a, b) => at(a) - at(b));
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
  const { store, hist, nav, sheet, esc, svg, fil, clock, lg } = App;
  const barEl = $('bar'), pgEl = $('pg'), tabT = $('tab-t'), tabV = $('tab-v'), tabP = $('tab-p'), bootEl = $('boot'), miniEl = $('mini');

  /* 5.1 往下刷：三个页签就是图文、视频、播客三个区，内容在 feed.json。FEED 改成 false 就回到 5.0 每天 3 条的「今天」；
     TODAY 再改成 false，连「今天」也没有。 */
  const TODAY = true, FEED = TODAY && true;
  const NAMES = FEED ? { t: '文章', v: '视频', p: '播客' } : { t: '今天', v: '看视频', p: '听播客' };

  /* 读取当前入口：从 3.0 升级保留 app-tab 与旧键不删，先显示首页；从未建 app-tab 时从旧 app-cur 只读迁移 */
  let tab = 'v', topic = '', tidy = false, whole = '', openKey = ''; // whole：从「看过」打开的整个主题，看过的也列；openKey：右边开着的那条
  if (!store.has('tab')) {
    tab = migrateState(store.get('cur', '')).tab;
    store.set('tab', tab);
  } else {
    tab = store.get('tab', 'v') === 'p' ? 'p' : 'v';
  }

  /* 平时那一页：在「今天」页时，细条仍跟着它 */
  const lane = () => tab === 't' ? (store.get('tab', 'v') === 'p' ? 'p' : 'v') : tab;
  /* 换下来的旧片单（old）只在「历史」里 */
  const listOf = (lane, all) => laneItems(lane === 'p' ? podList(all) : App.vid.list().filter(x => all || !x.old), lane)
    .map(x => { const hid = dup(x); return { ...x, fin: x.done, hid, done: x.done || hid }; }); // fin 真放完的；done 连评过、收走的也算，清单里都不再出现
  const isV = () => tab === 'v';
  /* 播客页只按主题排（6.7）：外面的节目，清单里有的照清单的先后排在主题最前面，其余照 shows.json；同一个节目的挨在一起；自己做的照集数，次序不动 */
  function podList(all) {
    const l = App.ep.list().filter(x => all || !x.old), at = new Map((FEED && feedOf()?.items || []).filter(x => x.ep).map((x, i) => [x.ep, i]));
    const r = l.map((x, i) => ({ x, n: x.ext ? at.get(x.id) ?? 1e4 + i : -1, g: x.topic + showName(x) })), first = {};
    for (const o of r) first[o.g] = Math.min(first[o.g] ?? 1e9, o.n);
    return r.sort((a, b) => first[a.g] - first[b.g] || a.n - b.n).map(o => o.x);
  }
  /* 清单里单独成条的播客：节目表里没有的（比如放在 YouTube 上的），和听过的那集又推了没听过的一段 */
  const homeList = (lane = tab) => {
    if (lane !== 'p') return listOf('v');
    const l = listOf('p'), done = new Set(l.filter(x => x.done).map(x => x.id)), more = FEED && App.ep.ready() ? left('播客').filter(x => !x.ep || done.has(x.ep)) : [];
    return [...l.filter(x => !more.some(m => m.ep === x.id)), ...more];
  };
  /* 「硅谷101：AI 十倍速的一周」前面那截是节目名 */
  const showName = x => x.ext && /^([^：]{1,12})：/.exec(x.title)?.[1] || '';

  Object.defineProperty(App, 'tab', { get: () => tab });
  Object.defineProperty(App, 'topic', { get: () => topic });

  function leaveTopicUI() {
    topic = whole = '';
    tidy = false;
    draw();
  }

  function openTopic(targetTab, topicName) {
    const onTop = App.fullLayers() && !topic ? App.takeOver() : false;
    if (targetTab && targetTab !== tab) {
      tab = targetTab === 'p' ? 'p' : 'v';
      store.set('tab', tab);
    }
    const wasInTopic = !!topic;
    topic = topicName; whole = '';
    tidy = false;
    if (!wasInTopic) nav[onTop ? 'replace' : 'push'](leaveTopicUI);
    draw();
  }

  function enterTopicUnwind(targetTab, topicName) {
    App.takeOver();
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
    const next = nextPodcast(listOf('p', true).filter(x => !x.old || x.key === endedKey), endedKey);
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
    /* 分两栏时清单一直在左边；从清单点开的，返回就回清单。这两种都不用另垫主题清单 */
    const stay = opts.stay || App.two();
    opts = { ...opts, replaceNav: App.takeOver(opts.replaceNav), ...(stay && opts.from !== 'topic' ? { from: 'today' } : {}) };
    /* 无论从哪里打开，下面都先垫好它所在的主题清单：返回一律先到清单，再到首页 */
    const lane = key.startsWith('ep:') ? 'p' : 'v';
    const it = listOf(lane).find(x => x.key === key), any = lib().get(key);
    openKey = key;
    if (any?.jump) {
      if (segsIn(any).length > 1) return goSeg(any, opts.part);
      /* 去 YouTube 的点一下就过去，去过就算看过，和清单里的一样。自己加的、记过笔记的还开那一页，笔记在里面 */
      if (any.topic !== USER_TOPIC && !any.hasNotes) { held = false; App.vid.leap(any.id); return; }
    }
    if (it && !stay && !(tab === lane && topic === it.topic)) {
      const had = !!topic;
      tab = lane;
      store.set('tab', tab);
      topic = it.topic;
      whole = shutTopics(lane).now.includes(topic) ? topic : '';
      tidy = false;
      if (!had && opts.replaceNav) { nav.replace(leaveTopicUI); opts = { ...opts, replaceNav: false }; }
      else if (!had) nav.push(leaveTopicUI);
      opts.from = 'topic';
      draw();
    }
    if (key.startsWith('vid:')) {
      held = false;
      App.vid.open(key.slice(4), { from: opts.from || (topic ? 'topic' : 'home'), replaceNav: !!opts.replaceNav, part: opts.part });
      if (any?.jump) App.vid.went(any.id, true);
    } else if (key.startsWith('ep:')) {
      App.ep.openPlayer(key.slice(3), { autoPlay: opts.autoPlay !== false, replaceNav: !!opts.replaceNav, part: opts.part });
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
    /* 说过喜欢、有用但还没放完的，细条里还接着；不喜欢的、收走的不再推 */
    const l0 = lane => listOf(lane, true).map(x => { const v = rate(x.key); return { ...x, done: x.fin || (x.hid && (!(v.like > 0 || v.use > 0) || v.like < 0 || v.use < 0) && !(x.pos >= 1 && offs()[x.key]?.w === 'fin')) }; });
    const ep = held && l0('p').find(x => x.key === 'ep:' + playId);
    if (ep && (loud || !ep.done)) return ep;
    const fallbackKey = lane() === 'v' ? store.get('curv', '') : (App.ep.last() || store.get('curp', ''));
    // 撤下的旧集不推，除非上次正听到它的一半；换下来的旧片只留在历史里
    const all = l0(lane()), recent = continueItem(all, hist.dump(), { fallbackKey });
    return recent?.old && lane() === 'p' ? recent : continueItem(all.filter(x => !x.old), hist.dump(), { fallbackKey });
  }
  function drawMini() {
    const x = tidy || (App.two() && App.fullMode() === 'ear') ? null : miniItem(); // 右边开着大的播放页，左下就不重复
    miniEl.hidden = !x;
    if (!x) { miniEl.innerHTML = miniEl.dataset.k = ''; return; }
    const pod = x.key.startsWith('ep:'), loud = pod && App.ep.playing();
    const bad = pod && x.id === App.ep.playingId() && App.ep.trouble();
    miniEl.dataset.k = x.key;
    const icon = fil(loud ? 'pause' : 'play');
    miniEl.innerHTML =
      (pod ? `<button type="button" class="pp" data-a="pp" aria-label="${loud ? '暂停' : '播放'}">${icon}</button>` : '') +
      `<button type="button" class="ct" data-a="go">${pod ? '' : `<i class="pp">${icon}</i>`}<div><b>${esc(x.title)}</b><small>${bad ? esc(bad) : loud || x.pos >= 1 ? `${loud ? '正在播' : pod ? '接着听' : '接着看'}，<span>${clock(x.pos)}</span>` : pod ? '从头听' : '从头看'}</small></div></button>` +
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
  let paintedAs = '', blind = false, anew = false;
  let painted = '';
  function paint(html, id) {
    /* 内容没变就不重画，正在滑的时候不会被打断 */
    if (html === painted && id === paintedAs && !blind && !$('home').hidden) return FEED && place(true);
    painted = html;
    const box = pgEl.querySelector('.tps,.ls');
    if (box && paintedAs && !blind && !$('home').hidden && !box.classList.contains('fd')) scrolled[paintedAs] = box.scrollTop;
    pgEl.innerHTML = html;
    anew = true;
    paintedAs = id;
    blind = $('home').hidden;
    const now = pgEl.querySelector('.tps,.ls');
    if (now?.classList.contains('fd')) place();
    else if (now && scrolled[id] != null) now.scrollTop = scrolled[id];
    else if (now && !blind) now.querySelector('.cur')?.scrollIntoView({ block: 'nearest' });
  }

  /* 一个主题每条都看完、听完了，就从主页收进「历史」；app-shut 记下当时有哪些，来了新的一条才回来，重听不会 */
  function shutTopics(lane) {
    const l = homeList(lane), o = { ...rd('shut') }, now = [], fresh = [];
    for (const t of topicsOf(l)) {
      const g = l.filter(x => x.topic === t), k = lane + ':' + t, was = Array.isArray(o[k]) ? o[k] : null;
      if (was && g.every(x => was.includes(x.id))) now.push(t);
      else if (g.every(x => x.done)) { o[k] = g.map(x => x.id); now.push(t); fresh.push(t); }
      else if (was) { delete o[k]; fresh.push(''); }
    }
    if (fresh.length) wr('shut', o);
    return { now, fresh: fresh.filter(Boolean) };
  }

  function topicTiles(l) {
    const vMode = isV();
    const { now, fresh } = shutTopics(tab), T = topicsOf(l).filter(t => !now.includes(t));
    if (fresh.length && !App.fullMode()) setTimeout(() => App.toasting() || App.toast(`「${fresh.join('」「')}」${vMode ? '看' : '听'}完了，收进了「看过」`), 0);
    let topicsHtml = '';
    if (!l.length) {
      if (!vMode && !App.ep.ready()) topicsHtml = `<p class="msg">正在取节目…</p>`;
      else if (vMode && !App.vid.ready()) topicsHtml = `<p class="msg">正在取片单…</p>`;
      else if (!vMode && App.ep.failed()) topicsHtml = `<p class="msg">播客没取到，检查网络后再试。</p><button type="button" class="go" data-a="retry">重试</button>`;
      else if (vMode) topicsHtml = `<p class="msg">还没有内容，点「更多」加一条。</p>`;
      else topicsHtml = `<p class="msg">还没有播客，联网后重试。</p>`;
    } else if (!T.length) {
      topicsHtml = `<div class="fin"><b>都${vMode ? '看' : '听'}完了</b><span>想再${vMode ? '看' : '听'}，在右上角「看过」里</span></div>`;
    } else {
      const unit = vMode ? '条' : '集';
      const verb = vMode ? '看' : '听';
      topicsHtml = T.map(t => {
        const g = l.filter(x => x.topic === t);
        const d = g.filter(x => x.done).length, who = [...new Set(g.filter(x => !x.done).map(showName))].filter(Boolean).join('、');
        return `<button type="button" class="tp" data-a="topic" data-t="${esc(t)}">` +
          (App.art?.(t) || '') +
          `<b>${esc(t)}</b>` + (who ? `<p class="who">${esc(who)}</p>` : '') +
          `<p>${FEED && !vMode ? g.length - d + ' 集' /* 点进去有几集就写几集 */ : `${g.length} ${unit}${d ? `，${verb}过 ${d} ${unit}` : ''}`}</p>` +
          `</button>`;
      }).join('');
    }
    return topicsHtml;
  }

  function renderHome(l) {
    const vMode = isV();
    barEl.innerHTML = `<h3>${NAMES[vMode ? 'v' : 'p']}</h3><div><button type="button" data-a="hist">看过</button><button type="button" data-a="more">更多</button></div>`;

    const topicsHtml = topicTiles(l);

    const top = FEED && vMode ? feedHtml(topicsHtml) : '';
    paint(top || `<div class="tps">${FEED && !vMode && /class="tp"/.test(topicsHtml) ? `<div class="tg">${topicsHtml}</div>` : topicsHtml}</div>`, tab);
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

    /* 细条里正放着、接着的那条，标题加粗 */
    const inMini = miniItem()?.key, stay = App.two() && App.fullMode() ? openKey : '';
    const rows = tidy || whole === topic ? g : g.filter(x => !x.done || x.key === stay);
    const listHtml = rows.map(x => vMode && tidy
      ? `<div class="r"><span>${esc(x.title)}</span><button type="button" class="tx" data-a="out" data-id="${esc(x.id)}">移出</button></div>`
      : cardHtml(x, { no: x.ext ? 0 : x.n, cur: x.key === inMini, feed: whole !== topic })).join('');

    paint(rows.length ? `<div class="ls${tidy || whole === topic ? '' : ' swl'}">${listHtml}</div>` : `<div class="fin"><b>都${vMode ? '看' : '听'}完了</b><span>想再${vMode ? '看' : '听'}，在右上角「看过」里</span></div>`, tab + ':' + topic);
  }

  /* ---------- 「今天」：每天最多 3 条，看完点掉 ----------
     内容在 today.json，每天由信息源那边换。点掉的记在 app-today-seen，换天时没点掉的也收进去，都在「看视频」的历史里。
     这一节的取、存、点掉，5.1 的往下刷也在用。 */
  let wide1 = '', lately = [], latelyAt = 0, hidAt = 0, asked = 0, askedDay = '', touched = false;
  const mem = {};
  const rd = k => mem[k] || store.get(k, null);
  const wr = (k, v) => { const ok = store.set(k, v); if (ok) delete mem[k]; else mem[k] = v; return ok; };
  /* 手机存满了：较早看过的只留标题和网址，说明能从 one.json 找回来；还不够，清单只放在内存里，下次打开再取；再不够，就告诉使用者 */
  const slim = o => { let n = 0; const l = Object.entries(o).sort((a, b) => b[1].at - a[1].at).map(([k, v], i) => { if (i < 60) return [k, v]; const { text, more, why, odd, img, src, one, act, ...x } = v; if (String([text, more, why, odd, img, src, one, act]).replace(/,/g, '')) n++; return [k, x]; }); return n ? Object.fromEntries(l) : null; };
  let saidFull = false;
  store.room = k => {
    const o = store.get('today-seen', null), s = o && typeof o === 'object' && slim(o);
    try { if (s) { localStorage.setItem('app-today-seen', JSON.stringify(s)); seenIs = null; return true; } } catch (e) {}
    if (k === 'feed' || !store.has('feed')) return false;
    mem.feed ||= store.get('feed', null); localStorage.removeItem('app-feed'); return true;
  };
  store.full = k => { if (saidFull || k === 'feed') return; saidFull = true; setTimeout(() => App.toast('手机存满了，刚才点的关掉就会丢。先到「更多」里的「搬到另一台设备」复制一份，再清理手机空间', [], null, 12000), 6500); }; // 等「撤回」那条提示过去再说
  const londonDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: App.conf.tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const LONDON = new Intl.DateTimeFormat('en-CA', { timeZone: App.conf.tz, year: 'numeric', month: '2-digit', day: '2-digit' }), dayOf = ms => LONDON.format(ms);
  const dayText = d => { const t = new Date(d + 'T12:00:00Z'); return `${t.getUTCMonth() + 1} 月 ${t.getUTCDate()} 日，周${'日一二三四五六'[t.getUTCDay()]}`; };
  const s1 = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';
  const https = u => /^https:\/\/[^\s"'<>]{4,900}$/.test(u || '') ? u : '';
  const ZONES = ['图文', '视频', '播客'], ZONE = { t: '图文', v: '视频', p: '播客' }, ZONE_TAB = { 图文: 't', 视频: 'v', 播客: 'p' };
  const TYPES = { 看: '看', 听: '听', 读: '读', 做: '要做' };

  const cleanMore = l => Array.isArray(l) ? [0, 1, 2].map(i => s1(l[i], 300)) : [];
  function cleanItem(x) {
    if (!x || typeof x !== 'object' || !s1(x.id, 80) || !s1(x.title, 200)) return null;
    return {
      id: s1(x.id, 80), type: TYPES[x.type] ? x.type : '读', topic: s1(x.topic, 40), title: s1(x.title, 200), by: s1(x.by, 80),
      lang: s1(x.lang, 40), sub: s1(x.sub, 80), src: https(x.src), ep: s1(x.ep, 80), url: https(x.url), act: s1(x.act, 30),
      zone: !ZONES.includes(x.zone) ? '' : x.zone === '图文' && ZONES.indexOf(x.media) > 0 ? x.media : x.zone, media: [x.media, x.zone].find(m => m === '视频' || m === '播客') || '', why: s1(x.why, 200), pub: /^\d{4}(-\d\d){0,2}$/.test(x.pub) && !isNaN(Date.parse(x.pub)) ? String(x.pub) : '',
      dur: +x.dur > 0 ? +x.dur : 0, until: typeof x.until === 'number' ? x.until : Date.parse(x.until || '') || 0,
      text: (Array.isArray(x.text) ? x.text : [x.text]).map(t => s1(t, 300)).filter(Boolean).slice(0, 3),
      segs: App.cleanSegs(x.segs, +x.dur),
      one: s1(x.one, 80), more: cleanMore(x.more), odd: s1(x.odd, 120), img: https(x.img),
      zh: (Array.isArray(x.zh) ? x.zh : []).map(t => s1(t, 400)).filter(Boolean).slice(0, 12)
    };
  }
  function cleanToday(d) {
    if (!d || !/^\d{4}-\d\d-\d\d$/.test(d.date) || isNaN(Date.parse(d.date)) || !Array.isArray(d.items)) return null;
    const ids = new Set();
    return { date: d.date, items: d.items.map(cleanItem).filter(x => x && !ids.has(x.id) && ids.add(x.id)).slice(0, 3) };
  }
  let seenIs = null; // 几百条时每次重新查一遍太慢，记住上一次的结果；写入或别处改了就作废
  function seen() {
    if (seenIs) return { ...seenIs };
    const o = rd('today-seen'), out = {};
    for (const [k, v] of Object.entries(o && typeof o === 'object' ? o : {})) {
      const x = cleanItem({ ...v, id: k });
      if (x && +v.at > 0) out[k] = { ...x, at: +v.at, lapsed: !!v.lapsed, past: !!v.past, ...(v.want ? { want: 1 } : {}), ...(v.read ? { read: 1 } : {}), ...(v.fin ? { fin: 1 } : {}), ...(v.rate ? { rate: 1 } : {}) };
    }
    seenIs = { ...out };
    return out;
  }
  function keep(o) { /* 中文要点太长，不随看过的一起存，要看时到 feed.json 里找 */
    const l = Object.fromEntries(Object.entries(o).map(([k, { zh, ...v }]) => [k, v]).sort((a, b) => b[1].at - a[1].at).slice(0, 600)), s = !wr('today-seen', l) && slim(l);
    if (s) wr('today-seen', s);
    seenIs = segMap = tookIs = null;
  }
  const sheetOf = () => cleanToday(rd('today'));
  const fits = x => !x.until || x.until > Date.now();
  function live() {
    const d = sheetOf(), s = seen();
    return d ? d.items.filter(x => fits(x) && !(s[x.id] && !s[x.id].lapsed)) : [];
  }
  const due = () => { if (FEED) return left('图文').length > 0; const d = sheetOf(); return !!d && d.date === londonDay() && live().length > 0; };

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
      const r = await fetch((FEED ? 'feed' : 'today') + '.json?t=' + Math.floor(Date.now() / 60000), { cache: 'no-store' });
      if (!r.ok) throw 0;
      (FEED ? takeFeed : take)(await r.json());
    } catch (e) { asked = 0; }
    /* 刚打开、还没碰过屏幕才自己翻到「今天」，不抢正在用的 */
    if (tab !== 't' && !touched && !topic && !App.fullMode() && !sheet.isOpen() && !App.ep.playing() && due()) tab = 't';
    draw();
  }
  if (TODAY) {
    for (const n of ['pointerdown', 'keydown', 'wheel']) addEventListener(n, () => { touched = true; }, true);
    addEventListener('online', pullToday);
    addEventListener('storage', e => { if (/^app-(today|feed|off|fb$)/.test(e.key || '')) { seenIs = feedIs = segMap = tookIs = null; delete mem.off; App.changed(); } });
    if (FEED) addEventListener('pagehide', () => leave());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') { hidAt = Date.now(); if (pend) pend.left = true; if (FEED) leave(); sendFb(); return; }
      const newDay = askedDay && askedDay !== londonDay();
      if (newDay) touched = false;
      if (FEED && (newDay || (hidAt && Date.now() - hidAt > 1800000))) again(newDay);
      pullToday();
    });
  }

  function dismiss(id, want) {
    const mine = topic ? shown.get(id) : null, x = mine?.key ? mine : (FEED ? cardsOn() : live()).find(i => i.id === id), now = Date.now();
    /* 上一条刚消失、下一条补到手指底下时，连着的第二下不算 */
    if (!x || (!FEED && now - latelyAt < 300)) return;
    const back = want && wantIt(x);
    if (want && !back) return;
    const r = rate(keyFor(x)), was = snap(x);
    if (x.key) putOff(x, 'off');
    else { const s = seen(); s[id] = { ...x, at: now, ...(want ? { want: 1 } : {}) }; keep(s); }
    lately = [...(now - latelyAt < 5000 && !want && !lately[0]?.back ? lately : []), { id, was, back, x, r }];
    if (FEED && !x.key) beforeOff(id, lately.length === 1);
    latelyAt = now;
    if (wide1 === id) wide1 = '';
    draw();
    if (FEED && undoPos) undoPos.y = pgEl.querySelector('.fd')?.scrollTop || 0;
    const undo = () => {
      for (const i of lately) if (i.back) i.back();
      for (const i of [...lately].reverse()) { putBack(i.x, i.was); unlog(i.x); unrate(i.x, i.r); }
      const feed = lately.some(i => !i.x.key);
      lately = []; latelyAt = 0;
      if (FEED && feed) beforeUndo();
      draw();
    };
    log(want ? 'want' : 'off', x);
    if (want) App.toast(`放进${x.media}的「${x.topic}」了`, '撤回', undo, 5000);
    else if (FEED) askBar(x, `收走了 ${lately.length} 条`, undo);
    else App.toast(`点掉了 ${lately.length} 条`, '撤回', undo, 5000);
  }
  /* ---------- 收走（6.0） ----------
     看完、评过、左滑，三样都收走，三个页签同一套，只在「看过」里还找得到。
     清单的记在 app-today-seen，片单和播客的记在 app-off：{ 地址: { t, s: 看的是哪几段, w: fin 放完｜rate 评过｜off 左滑 } }。
     认内容不认编号：同一个视频、同一集、同一篇，换了编号也不再出现；只有一半以上是没看过的新片段才出现。 */
  let tookIs = null;
  const offs = () => rd('off') || {};
  const partsOf = x => x.all || x.whole ? [] : (x.segs || []).map(s => s.slice(0, 2)); // 空的就是整条
  function putOff(x, w, t, s = partsOf(x)) {
    wr('off', { ...offs(), [x.key]: { t: t || Date.now(), s, w } });
    tookIs = null;
  }
  /* 收走前是什么样。同一条在清单和片单里各有一份，评一份两份都会收，撤回也要两份一起 */
  function snap(x) {
    const k = keyFor(x), s = seen(), ids = new Set((feedOf()?.items || []).filter(i => keyFor(i) === k).map(i => i.id));
    if (!x.key) ids.add(x.id);
    return { off: offs()[k], seen: [...ids].map(id => [id, s[id]]) };
  }
  function putBack(x, was = {}) {
    const k = keyFor(x), o = { ...offs() }, s = seen(), l = lib().get(k);
    if (was.off) o[k] = was.off; else delete o[k];
    wr('off', o);
    for (const [id, v] of was.seen || []) { if (v) s[id] = v; else delete s[id]; }
    keep(s);
    if (l) { const shut = { ...rd('shut') }; delete shut[kindOf(k) + ':' + l.topic]; wr('shut', shut); } // 主题不再是全看完了
  }
  const baseOf = x => { const k = keyFor(x); return k.startsWith('a:') && x.url ? 'u:' + x.url.replace(/#.*$/, '').replace(/[?&]utm_[^&]*/g, '').replace(/\/$/, '') : k; };
  function took() {
    if (tookIs) return tookIs;
    tookIs = new Map();
    const add = (b, id, s) => { if (!tookIs.has(b)) tookIs.set(b, []); tookIs.get(b).push({ id, s: s || [] }); };
    const op = opened(), o = offs();
    for (const v of Object.values(seen())) if (!v.want && (!v.lapsed || (op[v.id] && oneTap(v)))) add(baseOf(v), v.id, v.segs); // 滑过以后又从「看过」点开的也算；没放完的不算
    for (const [k, v] of Object.entries(o)) add(k, '', v.s);
    for (const x of lib().values()) if (x.done && !o[x.key]) add(x.key, '', partsOf(x)); // 记过的照当时那几段，现在的片段可能已经换了
    return tookIs;
  }
  function dup(x) {
    const l = (took().get(baseOf(x)) || []).filter(o => !o.id || o.id !== x.id), segs = x.segs || [];
    if (segs.length && !x.key && isYt(x) && segs.every(s => went(x).includes(s[0]))) return true; // 这几段都去 YouTube 看过，换了编号也算
    if (!l.length) return false;
    if (!segs.length || l.some(o => !o.s.length)) return true;
    const old = l.flatMap(o => o.s).sort((a, b) => a[0] - b[0]);
    let hit = 0;
    for (const [a, b] of segs) { let at = a; for (const [c, d] of old) { const from = Math.max(at, c), to = Math.min(b, d); if (to > from) { hit += to - from; at = to; } } }
    return hit * 2 >= App.segSum(segs);
  }
  /* 放完的记下来，以后重放到一半也不回清单。评过的一定收走，5.9 里评的也补上 */
  function noteFin() {
    const s = seen(), o = offs(), f = Object.entries(rd('fb') || {}).filter(([k, v]) => (v?.like || v?.use) && !o[k]);
    let n = 0;
    for (const [k, v] of f) {
      const l = lib().get(k), t = v.t || Date.now();
      if (l) putOff(l, 'rate', t);
      if (Object.values(s).some(x => !x.lapsed && !x.want && keyFor(x) === k)) continue; // 评的是哪一条已经记着了，同一视频的其他段不跟着收
      for (const x of feedOf()?.items || []) if (keyFor(x) === k && (!l || dup(x)) && x.id !== reading && (!s[x.id] || s[x.id].lapsed)) { s[x.id] = { ...x, at: t, rate: 1 }; n++; break; }
    }
    if (n) keep(s);
    for (const x of lib().values()) {
      const p = offs()[x.key];
      if (!x.done) { if (p && !p.re) wr('off', { ...offs(), [x.key]: { ...p, re: 1 } }); continue; } // 收走以后又在放了：等放完把新听的几段并进去
      if (p && !p.re) continue;
      const t = hist.get(x.key), now = partsOf(x);
      putOff(x, 'fin', t || 1, p && p.s?.length && now.length ? [...p.s, ...now.filter(a => !p.s.some(b => b[0] === a[0] && b[1] === a[1]))] : p ? [] : now);
      if (t > Date.now() - 864e5) log('done', x);
    }
  }
  /* 评过的收走。原来就不在清单里的返回 null，不用再说一遍 */
  function putAway(x, r) {
    if (!x.key && x.id === reading) { if (oneTap(x)) sawIt(x); else reading = ''; } // 正开着的文章等合上再收
    const was = x.key ? offs()[x.key] : seen()[x.id], before = snap(x);
    if (x.key) { if (was && dup(x)) return null; putOff(x, 'rate'); }
    else {
      const s = seen(), old = gone(was) && !was.lapsed;
      s[x.id] = { ...(old ? was : x), at: old ? was.at : Date.now(), rate: 1 };
      keep(s);
      if (old) return null;
      if (tab === ZONE_TAB[x.zone] && !topic) beforeOff(x.id, true);
    }
    return () => { putBack(x, before); unrate(x, r); if (!x.key && !topic) beforeUndo(); draw(); };
  }
  /* 右滑「想看」：视频进片单。主题只进 config.js 里有的，不新建。播客本来就在主题里，不用右滑 */
  const OKT = App.conf.topics;
  function canWant(x) {
    if (x.media !== '视频' || !(OKT.includes(x.topic) || listOf('v').some(i => i.topic === x.topic))) return false;
    return !!x.url && App.vid.linkKind(x.url) !== 'out';
  }
  function wantIt(x) {
    return canWant(x) ? App.vid.want(x) : null;
  }
  const epOf = x => (x.key?.startsWith('ep:') && x) || (x.ep && lib().get('ep:' + x.ep)) || null;
  let segMap = null; // 播客的片段写在清单那一条、没写进 shows.json 时也认
  App.segsFor = id => {
    if (!segMap) { segMap = {}; for (const x of [...Object.values(seen()), ...(feedOf()?.items || [])]) if (x.ep && x.segs.length) segMap[x.ep] = x.segs; }
    return segMap[id];
  };
  const zhOf = x => x.key || x.zone !== '图文' ? null : x.zh.length ? x : (feedOf()?.items || []).find(i => i.id === x.id && i.zh.length) || null;
  /* 哪条第一次点开是什么时候，只记在这台设备上：app-today-open，{ id: 毫秒 } */
  const opened = () => Object.fromEntries(Object.entries(rd('today-open') || {}).filter(([, t]) => +t > 0).sort((a, b) => b[1] - a[1]).slice(0, 600));
  function noteOpen(id) {
    const o = opened();
    if (!id || o[id]) return;
    const l = Object.entries(o);
    wr('today-open', Object.fromEntries([[id, Date.now()], ...l.slice(0, 599)]));
    tookIs = null;
  }
  /* 这一条在哪开：在 App 里开的要占一层返回 */
  const inside = x => !!(zhOf(x) || epOf(x) || (x.key ? !x.jump : x.url && App.vid.linkKind(x.url) === 'in'));
  function openToday(x, replaceNav, part) {
    if (!x) return;
    const e = epOf(x), r = zhOf(x);
    const here = inside(x);
    if (here) replaceNav = App.takeOver(replaceNav); // 这一步会收走右边刚看过的那条，新的一条要等它之后再记
    noteOpen(x.id);
    if (FEED && here) { reading = x.id; opening = true; }
    if (r) openRead(r, replaceNav);
    else if (e) openItem(e.key, { replaceNav, stay: true, part });
    else if (x.url) { held = false; App.vid.openLink(x, { replaceNav, part }); }
    opening = false;
  }
  /* 要跳去 YouTube 的几段：记住去过哪几段（记开始的秒数），圆钮接着下一段；都去过才算看过 */
  const went = x => { const l = rd('yt-segs')?.[keyFor(x)]; return Array.isArray(l) ? l : []; };
  const many = x => !epOf(x) && segsIn(x).length > 1 && isYt(x);
  const allWent = x => segsIn(x).every(s => went(x).includes(s[0]));
  function goSeg(x, part) {
    const l = segsIn(x), k = keyFor(x), was = went(x), i = part ?? Math.max(0, l.findIndex(s => !was.includes(s[0])));
    wr('yt-segs', { ...rd('yt-segs'), [k]: [...new Set([...was, l[i][0]])] });
    held = false;
    if (!x.key) noteOpen(x.id);
    App.vid.went(k.slice(4), allWent(x));
    App.vid.goAt(x.url, l[i][0]);
  }
  /* 长文章在这里看中文要点，不跳出去；想看原文再点最后一行 */
  function openRead(x, replaceNav) {
    const part = t => { const m = /^([^：。，]{1,5})：/.exec(t); return m ? `<h3>${esc(m[1])}</h3><p>${esc(t.slice(m[0].length))}</p>` : `<p>${esc(t)}</p>`; };
    const more = x.more.some(Boolean) ? moreHtml([['能用在哪', x.more[1]], ['可信吗', x.more[2]]])
      : x.text.slice(1).map(part).join('') + (x.why ? `<h3>能用在哪</h3><p>${esc(x.why)}</p>` : '');
    fullPage([x.by, x.pub && pubText(x.pub)], x.title, `<p class="ld">${esc(x.zh[0])}</p>` +
      (x.zh.length > 1 ? `<ul>${x.zh.slice(1).map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : '') + more +
      (x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">看原文${x.lang && !/^中文/.test(x.lang) ? `（${esc(x.lang)}）` : ''}${svg('chev')}</a>` : '') + fbHtml(x), replaceNav,
    e => { const b = e.target.closest('[data-a=fb]'); if (b) { rateIt(x, b.dataset.w, +b.dataset.v); b.closest('.fb').outerHTML = fbHtml(x); } });
  }
  /* 文字页：中文要点用它 */
  function fullPage(meta, title, body, replaceNav, onclick) {
    const box = document.querySelector('.fd'), wrap = document.createElement('div');
    if (box) mark(box); // 记住正看着哪张；锁屏久了回来会重排，记像素对不上
    wrap.className = 'full-in';
    wrap.innerHTML = `<div class="hd"><button type="button">返回</button></div><div class="body"><small>${esc(meta.filter(Boolean).join('，'))}</small><h2>${esc(title)}</h2>${body}</div>`;
    if (onclick) wrap.querySelector('.body').onclick = onclick;
    const shut = () => { App.setFull(''); App.changed(); if (document.querySelector('.fd')) place(); };
    if (replaceNav) nav.replace(shut); else nav.push(shut);
    wrap.querySelector('.hd button').onclick = () => { shut(); nav.pop(1); };
    App.setFull('read', wrap);
  }
  function untilText(ms) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: App.conf.tz, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).formatToParts(ms).map(o => [o.type, o.value]));
    return `${p.month} 月 ${p.day} 日 ${p.hour}:${p.minute} 前`;
  }
  const oldLink = (x, attrs, inner) => inside(x) || (x.url && App.vid.linkKind(x.url) !== 'out') || !x.url
    ? `<button type="button" ${attrs} data-id="${esc(x.id)}">${inner}</button>`
    : `<a ${attrs} data-id="${esc(x.id)}" href="${esc(x.url)}" target="_blank" rel="noopener">${inner}</a>`;
  function renderToday() {
    const d = sheetOf(), l = live(), today = londonDay(), old = !!d && d.date !== today;
    barEl.innerHTML = `<h3>今天</h3><span class="day">${dayText(old && l.length ? d.date : today)}</span>`;
    if (!l.length) {
      const some = d && !old && d.items.some(x => seen()[x.id]);
      const t = !d ? (asked ? '正在取…' : '没取到') : old ? '今天的还没到' : d.items.length ? '今天看完了' : '今天没有值得看的';
      const more = some ? '点掉的在「看过」里' : !d && !asked ? '联网后会自动出现' : '';
      paint(`<div class="fin"><b>${t}</b>${more ? `<span>${more}</span>` : ''}</div>`, 't');
      return;
    }
    const on = wide1 === '-' ? null : l.find(x => x.id === wide1) || l[0];
    paint(`<div class="ls td">${l.map(x => {
      const kind = x.url ? App.vid.linkKind(x.url) : '', play = x.type === '看' || x.type === '听';
      const meta = [TYPES[x.type], x.until ? untilText(x.until) : x.by, kind === 'yt' && 'YouTube', x.lang, x.dur && lg(x.dur)].filter(Boolean).join('，');
      const act = x.act || (kind === 'yt' ? '去 YouTube 看' : play ? '开始' + x.type : '看原文');
      return `<article class="nt1${x === on ? ' on' : ''}">` +
        `<button type="button" class="tt" data-a="td-open" data-id="${esc(x.id)}" aria-expanded="${x === on}"><small>${esc(meta)}</small><b>${esc(x.title)}</b></button>` +
        `<button type="button" class="ok1" data-a="td-ok" data-id="${esc(x.id)}" aria-label="看完了，点掉：${esc(x.title)}">${svg('tick')}</button>` +
        (x === on ? x.text.map(t => `<p>${esc(t)}</p>`).join('') + (epOf(x) || x.url ? oldLink(x, 'class="ta" data-a="td-go"', (play ? fil('play') : '') + esc(act) + (play ? '' : svg('chev'))) : '') : '') +
        `</article>`;
    }).join('')}</div>`, 't');
  }
  App.today = {
    /* 播放页点了「看完了」又撤销：清单里也放回来 */
    undone(id) {
      const s = seen();
      for (const [k, x] of Object.entries(s)) if (x.fin && x.url && App.vid.linkId(x.url) === id) delete s[k];
      keep(s);
      const k = 'vid:' + id, x = lib().get(k);
      if (x && offs()[k]) { putBack(x); libIs = null; }
    },
    dump: () => ({ day: rd('today'), seen: seen(), open: opened(), want: store.get('want', {}), shut: rd('shut') || {}, fb: rd('fb') || {}, ytSegs: rd('yt-segs') || {}, off: offs() }),
    merge(o) {
      if (!o || typeof o !== 'object') return;
      take(o.day);
      const a = opened(), z = o.open && typeof o.open === 'object' ? o.open : {};
      for (const [k, t] of Object.entries(z)) if (+t > 0 && !(a[k] <= +t)) a[k] = +t;
      wr('today-open', a);
      for (const k of ['want', 'shut']) if (o[k] && typeof o[k] === 'object') store.set(k, { ...o[k], ...store.get(k, {}) });
      for (const [k, n] of [['fb', 'fb'], ['yt-segs', 'ytSegs'], ['off', 'off']]) if (o[n] && typeof o[n] === 'object') wr(k, { ...o[n], ...rd(k) });
      const s = seen(), got = o.seen && typeof o.seen === 'object' ? o.seen : {};
      for (const [k, v] of Object.entries(got)) if (v && +v.at > 0 && (!s[k] || (s[k].lapsed && (!v.lapsed || (v.past && !s[k].past))))) s[k] = { ...v, id: k };
      keep(s);
      if (FEED) again(true);
    }
  };

  /* ---------- 往下刷（5.1） ----------
     三页各放各的（6.5）：文章、视频、播客，同一条只在一页，各照 feed.json 的次序排。信息源那边都写 zone 图文，视频和播客另写 media，在 cleanItem 里分到自己那一页。
     文章 5 条一批，批批相接；视频、播客先放最前面 3 条，再是主题，其余的接在主题下面。
     打开时排好的批次记在 ses 里，这一次看的时候不变：划掉一条只少那一条，滑过去的还能往回翻，下次打开才不再出现。 */
  const SIZE = { 图文: 5, 视频: 3, 播客: 3 };
  let ses = null, feedIs = null;
  function feedOf() {
    if (feedIs) return feedIs;
    const d = rd('feed');
    if (!d || !/^\d{4}-\d\d-\d\d$/.test(d.date) || isNaN(Date.parse(d.date)) || !Array.isArray(d.items)) return null;
    const ids = new Set();
    return feedIs = { date: d.date, items: d.items.map(cleanItem).filter(x => x && x.zone && !ids.has(x.id) && ids.add(x.id)).slice(0, 300) };
  }
  /* 看过的不再出现。只是滑过的，当天排到没滑过的后面，第二天才收进「看过」；
     播客只按主题排，不算滑过，以前记成滑过的也还在，放完、评过、左滑才收 */
  const today = v => dayOf(v.at) === londonDay(), pastNow = v => !!v?.past && today(v);
  const gone = v => !!v && (!v.lapsed || (v.past && !today(v) && v.media !== '播客'));
  function left(zone) {
    settle();
    const d = feedOf(), s = seen();
    const l = d ? d.items.filter(x => x.zone === zone && fits(x) && !gone(s[x.id]) && !dup(x)) : [];
    return [...l.filter(x => !pastNow(s[x.id])), ...l.filter(x => pastNow(s[x.id]))];
  }
  /* 怎样算看过：文章点开、跳去 YouTube、片段放完。视频和播客点开了没放完的留在原位 */
  let reading = '', opening = false; // opening：正在打开，页面还没换好
  const oneTap = x => !x.media || (!epOf(x) && App.vid.linkKind(x.url) !== 'in' && (!many(x) || allWent(x)));
  function sawIt(x, more = { read: 1 }) {
    const s = seen();
    if (gone(s[x.id])) return;
    s[x.id] = { ...x, at: Date.now(), ...more };
    keep(s);
    if (more.fin || !x.media) log('done', x);
  }
  function settle() {
    const op = opened(), s = seen();
    for (const x of feedOf()?.items || []) {
      const v = s[x.id], t = op[x.id];
      if (gone(v)) continue;
      if (t && oneTap(x)) { sawIt(x); continue; }
      if (!x.media) continue;
      const e = epOf(x), id = !e && x.url ? App.vid.linkId(x.url) : '';
      /* 放完的是不是这几段：片段对得上，或者就是从这一条点开放完的 */
      const f = offs()[e ? e.key : 'vid:' + id];
      if ((e ? e.done : id && App.vid.doneAt(id)) && (dup(x) || (t && f?.t >= t))) sawIt(x, { read: 1, fin: 1 });
      else if (t && v?.past) { const o = seen(); delete o[x.id]; keep(o); }
    }
  }
  /* 看着的那条关掉以后才从清单拿走，下一条补到它的位置 */
  function doneReading() {
    if (!reading || opening || App.fullMode()) return;
    const id = reading;
    reading = '';
    offPage(id);
  }
  function offPage(id) {
    if (!gone(seen()[id]) || topic) return;
    place(); beforeOff(id, true); undoPos = null;
  }
  function takeFeed(raw) {
    const was = feedOf();
    if (!raw || (was && raw.date < was.date)) return;
    const kept = rd('feed');
    wr('feed', { date: raw.date, items: raw.items });
    feedIs = segMap = null;
    const d = feedOf();
    wr('feed', d || kept);
    if (!d) return;
    /* 看过的里存的是当时的写法，趁这条还在清单里补成新的 */
    { const s = seen(); let n = 0; for (const x of d.items) { const v = s[x.id]; if (v && x.one && (v.one !== x.one || String(v.more) !== String(x.more))) { s[x.id] = { ...v, one: x.one, more: x.more, odd: x.odd, img: x.img }; n++; } } if (n) keep(s); }
    /* 从 5.0 升上来：「今天」里没点掉、这边也没有的，收进历史 */
    const t = sheetOf(), s = seen(), now = new Set(d.items.map(x => x.id));
    const rest = t ? t.items.filter(x => !s[x.id] && !now.has(x.id) && fits(x)) : [];
    if (rest.length) { for (const x of rest) s[x.id] = { ...x, at: Date.parse(t.date + 'T12:00:00Z'), lapsed: true }; keep(s); }
    if (!touched) { if (!was || was.date !== d.date) pos = {}; else for (const z in pos) if (pos[z].top) delete pos[z]; /* 本来就停在最上面的，当天又放进来新的，直接露出来 */ ses = null; }
    else if (ses) for (const t of 'tvp') join(ZONE[t], t === tab);
  }
  /* 新内容比手指晚到：没在看的区、还停在最上面的，直接换成新的；已经滑开的，正看着的不动，新的接在已经排出来的后面 */
  function join(zone, here) {
    const o = ses[zone];
    if (!o) return;
    const have = new Set(o.g.flat().map(x => x.id)), l = left(zone).filter(x => !have.has(x.id));
    const box = here && !topic && pgEl.querySelector('.fd');
    if (!box || !($('home').hidden ? pos[zone] : box.scrollTop > 2)) { delete ses[zone]; if (l.length) delete pos[zone]; return; }
    if (!l.length) return;
    const add = [];
    for (let i = 0; i < l.length; i += SIZE[zone]) add.push(l.slice(i, i + SIZE[zone]));
    o.g.splice(o.reach, 0, ...add);
  }
  function groups(zone) {
    settle();
    ses ||= {};
    if (!ses[zone]) {
      const l = left(zone), n = SIZE[zone], g = [];
      if (pastNow(seen()[pos[zone]?.k])) delete pos[zone]; // 正看着的那张排到后面去了，就从头开始，不跟着跳到底
      for (let i = 0; i < l.length; i += n) g.push(l.slice(i, i + n));
      const at = g.findIndex(b => b.some(x => x.id === pos[zone]?.k));
      ses[zone] = { g, reach: Math.max(2, at + 2), dwell: {}, done: new Set() };
    }
    const s = seen(), o = ses[zone];
    return { reach: o.reach, g: o.g.map(b => b.filter(x => fits(x) && (x.id === reading || (!(s[x.id] && !s[x.id].lapsed) && !dup(x))))) };
  }
  const cardsOf = zone => groups(zone).g.flat();
  const cardsOn = () => cardsOf(ZONE[tab]);
  /* 停在哪：最上面那张露着的卡片和它露出多少。重画、转屏、半小时内重开，都照它放回去 */
  const kids = box => [...box.querySelectorAll('.nt1,.tp')], keyOf = e => e.dataset.id || e.dataset.t;
  const topOf = (e, box) => e.getBoundingClientRect().top - box.getBoundingClientRect().top;
  let pos = Object.fromEntries(Object.entries(rd('feed-pos') || {}).filter(([z, p]) => ZONES.includes(z) && p && Date.now() - p.at < 1800000)), undoPos = null, turned = 0;
  function mark(box) {
    const y = box.getBoundingClientRect().top + 8, e = kids(box).find(k => k.getBoundingClientRect().bottom > y);
    if (e) pos[ZONE[tab]] = { k: keyOf(e), off: topOf(e, box), h: e.offsetHeight, at: Date.now(), ...(box.scrollTop <= 2 ? { top: 1 } : {}) };
  }
  function place(lostOnly) {
    const box = pgEl.querySelector('.fd'), p = pos[ZONE[tab]];
    if (!box || !p || $('home').hidden || (lostOnly && box.scrollTop)) return;
    const e = kids(box).find(k => keyOf(k) === p.k);
    if (e) box.scrollTop += topOf(e, box) - (p.off < 0 ? p.off / p.h * e.offsetHeight : p.off);
    else if (p.y) box.scrollTop = p.y;
  }
  /* 划掉一条：后面那条补到它的位置，前面的不动。没再滑过就撤回，回到划掉前的样子 */
  function beforeOff(id, first) {
    const box = pgEl.querySelector('.fd'), l = box ? kids(box) : [], i = l.findIndex(e => keyOf(e) === id);
    if (i < 0) return;
    mark(box);
    if (first || !undoPos || undoPos.tab !== tab || Math.abs(undoPos.y - box.scrollTop) > 2) undoPos = first ? { tab, was: pos[ZONE[tab]] } : null;
    const a = l[i], n = l[i + 1];
    pos[ZONE[tab]] = n
      ? { k: keyOf(n), off: Math.max(0, topOf(a, box)) + n.offsetTop - a.offsetTop - a.offsetHeight - (parseFloat(getComputedStyle(box).rowGap) || 0) /* 两条之间的空 */, h: n.offsetHeight, at: Date.now() }
      : { k: '', y: box.scrollTop, at: Date.now() };
  }
  function beforeUndo() {
    const box = pgEl.querySelector('.fd');
    if (undoPos?.tab === tab && (!box || Math.abs(undoPos.y - box.scrollTop) <= 2)) pos[ZONE[tab]] = undoPos.was;
    else if (box) mark(box);
    undoPos = null;
  }
  /* 重新排批次。换天就从头开始；同一天回来，正看着的那条留在原处，它已经看过就从没看过的开始 */
  function again(top) {
    ses = null;
    if (top) pos = {};
    hint = false;
    painted = '';
    draw();
  }
  function pubText(d) {
    const [y, m, n] = d.split('-');
    return [(!m || y !== londonDay().slice(0, 4)) && y + ' 年', m && +m + ' 月', n && +n + ' 日'].filter(Boolean).join(' ');
  }
  const wantWord = x => x.media === '播客' ? '想听' : '想看';
  /* ---------- 一条的样子（5.9） ----------
     三个页签、主题清单、「看过」都一样：标题、一句话、时长。点文字在原处展开说明，点右边圆钮直接打开。
     one 一句话；more 三句：讲了什么、能用在哪、可信吗；没写时从旧的 text、ev、gain 里取。旧片的写在 one.json。 */
  let ones = {}, libIs = null, feedKeys = null, opens = ''; // opens：现在展开着哪一条
  const shown = new Map(); // 画出来的每一条，点的时候按 id 找回来；同一个视频可能分两条推不同的段，不能按地址找
  const lib = () => libIs ||= new Map([...App.ep.list(), ...App.vid.list()].map(x => [x.key, x]));
  const mediaOf = x => x.key ? (x.key.startsWith('ep:') ? '播客' : '视频') : x.media || (x.zone === '图文' ? '' : x.zone) || { 看: '视频', 听: '播客' }[x.type] || '';
  const keyFor = x => x.key || (x.ep ? 'ep:' + x.ep : mediaOf(x) && x.url && App.vid.linkKind(x.url) !== 'out' ? 'vid:' + App.vid.linkId(x.url) : 'a:' + x.id);
  const isYt = x => x.key ? !!x.jump : !!x.url && App.vid.linkKind(x.url) === 'yt';
  /* 同一条在清单里和片单里各有一份，说明互相借 */
  function inFeed(k) {
    if (!feedKeys) { feedKeys = new Map(); for (const x of [...Object.values(seen()), ...(feedOf()?.items || [])]) feedKeys.set(keyFor(x), x); }
    return feedKeys.get(k);
  }
  function segsIn(x) {
    const e = epOf(x);
    if (e) return e.all ? [] : e.segs;
    const l = lib().get(keyFor(x));
    if (!isYt(x) && (l?.all || !App.vid.canSeg(x.url || ''))) return x.key && !l?.all ? l.segs : [];
    return x.segs || [];
  }
  const firstOf = t => { const m = /^[^。！？]{6,}[。！？]/.exec(t || ''); return m ? m[0] : t || ''; };
  function info(x) {
    const k = keyFor(x), l = (x.key ? [x, inFeed(k)] : [feedOf()?.items.find(i => i.id === x.id), x, lib().get(k)]).filter(Boolean) /* 看过的存的是当时的写法，清单里有新的先用新的 */, o = [x.id, k, ...l.map(i => i.id)].map(i => ones[i]).find(Boolean) || {};
    const get = n => l.map(i => i[n]).find(Boolean) || '', more = [...l.map(i => i.more), o.more].map(cleanMore).find(m => m.some(Boolean));
    const text = l.map(i => i.text).find(t => t?.length) || [get('ev') || get('gain')].filter(Boolean);
    return { one: s1(get('one') || o.one, 80) || firstOf(text[0]), more, text, why: get('why'), odd: s1(get('odd') || o.odd, 120), img: https(get('img') || o.img), by: get('by'), pub: get('pub'), lang: get('lang'), sub: get('sub'), dur: get('dur') };
  }
  /* 第三行：是什么、要多久、要不要跳走。放到一半的写还剩多少 */
  function timeText(x) {
    const m = mediaOf(x), w = m === '播客' ? '听' : '看', e = epOf(x), yt = isYt(x), l = segsIn(x), at = yt ? null : e || lib().get(keyFor(x));
    if (!m) {
      const z = zhOf(x), far = x.lang && !/^中文/.test(x.lang);
      return ['文章', z ? '约 ' + Math.max(1, Math.round((z.zh || []).join('').length / 400)) + ' 分钟' : x.dur ? lg(x.dur) : far ? '原文是' + x.lang : '', x.until && untilText(x.until)].filter(Boolean).join('，');
    }
    const n = l.length, all = App.segSum(l), pos = at && !at.done ? at.pos : 0, dur = at?.dur || x.dur, i = App.segAt(l, pos), v = many(x) ? l.filter(s => went(x).includes(s[0])).length : 0;
    const rest = n ? (i < 0 ? all : l.slice(i).reduce((a, s, k) => a + s[1] - (k ? s[0] : pos), 0)) : dur - pos;
    const len = pos >= 1 && rest > 0 ? `接着${w}，还剩 ${App.span(rest)}` : v && v < n ? `还有 ${n - v} 段没看` : n ? (n > 1 ? n + ' 段，共 ' : '') + App.span(all) : dur ? lg(dur) : '';
    return [m, len, yt && 'YouTube', x.until && untilText(x.until)].filter(Boolean).join('，');
  }
  /* 能打开的地方：站外的用真链接，主屏幕图标里也打得开 */
  function goTag(x, cls, label, inner, seg) {
    const k = esc(keyFor(x)), a = `class="${cls}" data-k="${k}" data-id="${esc(x.id)}"${label ? ` aria-label="${esc(label)}"` : ''}`;
    if (inside(x) || x.key || App.vid.linkKind(x.url) !== 'out') return `<button type="button" ${a} data-a="in"${seg === undefined ? '' : ` data-s="${seg}"`}>${inner}</button>`;
    return `<a ${a} data-a="in" href="${esc(x.url)}" target="_blank" rel="noopener">${inner}</a>`;
  }
  const canGo = x => x.key || inside(x) || !!x.url;
  const moreHtml = l => l.filter(r => r && r[1]).map(([h, t]) => `<h3>${esc(h)}</h3><p>${esc(t)}</p>`).join('');
  function detail(x, f) {
    const m = mediaOf(x), w = m === '播客' ? '听' : '看', l = segsIn(x), yt = isYt(x), e = epOf(x), at = yt ? null : e || lib().get(keyFor(x)), z = !m && zhOf(x);
    const id = yt && /^vid:yt:([\w-]{11})/.exec(keyFor(x)), pic = id ? `https://i.ytimg.com/vi/${id[1]}/hq720.jpg` : f.img;
    const part = t => { const p = /^([^：。，]{1,5})：/.exec(t); return p ? [p[1], t.slice(p[0].length)] : ['', t]; };
    const says = f.more ? [['讲了什么', f.more[0]], ['能用在哪', f.more[1]], ['可信吗', f.more[2]]]
      : [...f.text.map(part), ['能用在哪', f.why]].map(([h, t], i) => [h || (i ? '' : '讲了什么'), t]);
    const from = [f.by && f.by.replace(/\d{4}-\d\d-\d\d/, pubText), f.pub && pubText(f.pub), !/^中文/.test(f.lang) && f.lang, f.sub, l.length && f.dur ? '全长 ' + lg(f.dur) : ''].filter(Boolean).join('，');
    const row = (name, small, seg) => goTag(x, 'gr', '', `${fil('play')}<span>${esc(name)}</span><small>${esc(small)}</small>`, seg);
    const doors = !canGo(x) ? '' : !m ? (z ? goTag(x, 'gr', '', `${svg('read')}<span>看中文要点</span>`) + (x.url ? `<a class="gr" data-a="in" data-k="${esc(keyFor(x))}" data-id="${esc(x.id)}" href="${esc(x.url)}" target="_blank" rel="noopener">${svg('chev')}<span>看原文${f.lang && !/^中文/.test(f.lang) ? '（' + esc(f.lang) + '）' : ''}</span></a>` : '') : goTag(x, 'gr', '', `${svg('chev')}<span>看原文${f.lang && !/^中文/.test(f.lang) ? '（' + esc(f.lang) + '）' : ''}</span>`))
      : l.length ? l.map((s, i) => row(s[2] || `第 ${i + 1} 段`, yt ? `${clock(s[0])} 到 ${clock(s[1])}` : App.span(s[1] - s[0]), i)).join('')
      : row(at?.pos >= 1 && !at.done ? `从 ${clock(at.pos)} 接着${w}` : `从头${w}`, x.dur ? lg(x.dur) : '');
    const face = pic ? `<img class="pic" src="${esc(pic)}" alt="" referrerpolicy="no-referrer" decoding="async" onerror="${id ? `if(this.dataset.n)this.remove();else{this.dataset.n=1;this.src='https://i.ytimg.com/vi/${id[1]}/mqdefault.jpg'}` : 'this.remove()'}">` : App.art?.(x.topic) ? `<div class="pic ln">${App.art(x.topic)}</div>` : '';
    const sec = ([h, t]) => (h ? `<h3>${esc(h)}</h3>` : '') + `<p>${esc(t)}</p>`, [lead, ...rest] = says.filter(r => r[1]);
    /* 先接着说讲了什么，再放图：图放前面会把字顶到屏幕外 */
    return `<div class="mo">` + (lead ? sec(lead) : '') + face +
      [f.odd && ['为什么推这条没见过的', f.odd], ...rest].filter(Boolean).map(sec).join('') +
      (from ? `<p class="fr">${esc(from)}</p>` : '') + `<div class="grs">${doors}</div>` + fbHtml(x) + '</div>';
  }
  function cardHtml(x, o = {}) {
    const k = keyFor(x), f = info(x), on = opens === x.id + (o.at || ''), m = mediaOf(x), yt = isYt(x), done = !!x.key && (x.fin ?? x.done);
    shown.set(x.id, x);
    const mine = App.two() && !o.at && x.id === reading, r = rate(k), said = [r.like && (r.like > 0 ? '喜欢' : '不喜欢'), r.use && (r.use > 0 ? '有用' : '没用')].filter(Boolean).join('，');
    const line = [o.when, o.word || (done && (m === '播客' ? '听完了' : '看完了')), !done && !o.word && timeText(x), said].filter(Boolean).join('，') || timeText(x);
    const word = (!m ? '打开' : m === '播客' ? '开始听' : yt ? '去 YouTube 看' : '开始看') + '：' + x.title;
    return `<article class="nt1${on ? ' ex' : ''}${mine ? ' at' : ''}${x.key && x.done ? ' ok' : ''}${o.cur ? ' cur' : ''}" data-id="${esc(x.id)}" data-k="${esc(k)}">` +
      (o.feed ? '<i class="un" aria-hidden="true"></i>' : '') +
      `<div class="cd"><div class="hd9"><button type="button" class="tx9" data-a="ex" data-k="${esc(k)}" data-at="${o.at || ''}" aria-expanded="${on}">` +
      `<b>${o.no ? `<em>${o.no}</em>` : ''}${esc(x.title)}</b>${f.one ? `<p>${esc(f.one)}</p>` : ''}<small>${f.odd ? '<i>没见过的</i>' : ''}${esc(line)}</small></button>` +
      (canGo(x) ? goTag(x, 'in', word, m ? fil('play') : svg('read')) : '') + '</div>' + (on ? detail(x, f) : '') + '</div>' +
      (o.feed ? `<button type="button" class="alt" data-a="td-menu" data-id="${esc(x.id)}">收走${canWant(x) ? '或' + wantWord(x) : ''}</button>` : '') +
      `</article>`;
  }
  /* 展开、收起：点的那一条在屏幕上不挪地方；展开后下面看不全，就往上带一点 */
  function rowTap(b) {
    const a = b.dataset.a, x = shown.get(b.closest('.nt1')?.dataset.id);
    if (!x) return;
    if (a === 'fb') return rateIt(x, b.dataset.w, +b.dataset.v);
    if (a === 'in') return enter(x, b);
    if (a !== 'ex') return;
    const box = b.closest('.fd,.ls,.sheet'), find = () => [...(box.isConnected ? box : pgEl).querySelectorAll('.nt1')].find(e => e.dataset.id === x.id), y = b.getBoundingClientRect().top;
    const id = x.id + b.dataset.at;
    opens = opens === id ? '' : id;
    if (b.dataset.at) sheet.refresh(); else draw();
    const e = find(), sc = e?.closest('.fd,.ls,.sheet');
    if (!e) return;
    sc.scrollTop += e.querySelector('.tx9').getBoundingClientRect().top - y;
    if (opens) {
      const r = e.getBoundingClientRect(), s = sc.getBoundingClientRect();
      /* 点的那条留在原处；只有下面连正文头两行都露不出来，才慢慢往上带到刚好露出 */
      const h = [...e.querySelectorAll('.mo h3')].find(t => t.textContent === '讲了什么'), t = h?.nextElementSibling || e.querySelector('.mo p,.mo .grs'), q = t.getBoundingClientRect();
      const by = Math.min(Math.min(q.bottom, q.top + 2 * (parseFloat(getComputedStyle(t).lineHeight) || 26)) - s.bottom + 8, r.top - s.top);
      if (by > 1) sc.scrollBy({ top: by, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
    if (sc.classList.contains('fd')) mark(sc);
    e.querySelector('.tx9').focus({ preventScroll: true });
  }
  /* 打开一条。seg：点的是哪一段 */
  function enter(x, b) {
    const k = keyFor(x), part = b.dataset.s === undefined ? undefined : +b.dataset.s, here = inside(x) && !isYt(x), up = sheet.isOpen();
    if (!up && part === undefined && App.two() && !x.key && reading === x.id && App.fullMode()) return; // 右边开着的就是它
    log('open', x);
    pend = { x, k, out: b.tagName === 'A' || !here };
    if (b.tagName === 'A') { if (!x.key) noteOpen(x.id); }
    else {
      if (up) sheet.closeAll(here); // 要在 App 里开的，接着用弹层那一层返回；先退再开会被一起退掉
      if (many(x)) goSeg(x, part);
      else if (x.key) openItem(k, { from: up ? 'home' : topic ? 'topic' : 'home', replaceNav: up && here, part });
      else openToday(x, up && here, part);
    }
    if (up || !FEED) return;
    if (!here || b.tagName === 'A') setTimeout(() => { settle(); if (!x.key) offPage(x.id); draw(); }, 400); // 跳走的：等跳过去再收，正点着的链接不能先没了
    else if (App.two()) draw();
  }

  /* ---------- 反馈（5.9） ----------
     喜欢、有用两样，各能点正反。放完、读完、跳出去回来时问一次，不理它就自己消失；展开的说明最下面随时能改。
     记在 app-fb；做过什么按次序记在 app-fb-out。FORM 是收反馈的地址（config.js 的 feedback，本机预览时由 mcp/server.js 给），留空时只存本机，填上以后把攒着的一次补交。
     一包 {d:本机随机码, n:第几包, e:[{i,k,a,v,t}]}，对方按缺号查漏，同一包重交不算两次。 */
  const FORM = { url: '', field: '' };
  Object.assign(FORM, App.conf.feedback);
  /* 自己加的视频不交，网址里可能有私人的东西；只交清单、片单和播客里有的 */
  const okToSend = e => !!e.i || !/^vid:/.test(e.k) || App.vid.isPick(e.k.slice(4));
  const rate = k => (rd('fb') || {})[k] || {};
  const FB = [['like', 1, '喜欢'], ['like', -1, '不喜欢'], ['use', 1, '有用'], ['use', -1, '没用']];
  const fbHtml = x => { const k = keyFor(x), r = rate(k); return `<div class="fb" role="group" aria-label="觉得怎么样">${FB.map(([w, v, t]) => `<button type="button" data-a="fb" data-k="${esc(k)}" data-w="${w}" data-v="${v}" aria-pressed="${r[w] === v}">${t}</button>`).join('')}</div>`; };
  const idIn = x => x.key ? inFeed(x.key)?.id || '' : x.id;
  function log(a, x, v) {
    wr('fb-out', [...(rd('fb-out') || []), { i: idIn(x), k: keyFor(x), a, ...(v === undefined ? {} : { v }), t: Date.now() }].slice(-3000));
  }
  /* 撤回：还没交出去的直接拿掉，交了的补记一条 */
  function unlog(x) {
    const l = rd('fb-out') || [], k = keyFor(x), i = l.findLastIndex(e => e.k === k && (e.a === 'off' || e.a === 'want'));
    if (i >= 0) wr('fb-out', l.filter((e, j) => j !== i)); else log('back', x);
  }
  function rateIt(x, w, v) {
    const k = keyFor(x), o = rd('fb') || {}, r0 = rate(k), now = o[k]?.[w] === v ? 0 : v;
    wr('fb', { ...o, [k]: { ...o[k], [w]: now, t: Date.now() } });
    log(w, x, now);
    if (pend?.k === k) pend = null;
    const undo = now ? putAway(x, r0) : null;
    draw();
    if (undo && undoPos) undoPos.y = pgEl.querySelector('.fd')?.scrollTop || 0; // 撤回时回到评之前的位置
    if (undo) askBar(x, '收进看过', undo, w);
    if (sheet.topName() === 'hist') sheet.refresh();
  }
  /* 撤回收走时，收走以后顺手点的评价也退回原样 */
  function unrate(x, was) {
    const k = keyFor(x), now = rate(k);
    for (const w of ['like', 'use']) if ((now[w] || 0) !== (was[w] || 0)) { wr('fb', { ...rd('fb'), [k]: { ...rate(k), [w]: was[w] || 0, t: Date.now() } }); log(w, x, was[w] || 0); }
  }
  function askBar(x, head, undo, said) {
    const r = rate(keyFor(x)), l = said ? FB.filter(f => f[0] !== said) : undo ? FB.filter(f => f[1] < 0) : FB;
    App.toast(head, [...l.map(([w, v, t]) => [t, () => { rateIt(x, w, v); askBar(x, head, undo, said); }, r[w] === v]), ...(undo ? [['撤回', undo]] : [])], null, undo ? 6000 : 10000);
  }
  let pend = null, askT = 0; // pend：刚打开的那条，等放完、读完或从外面回来时问
  function ask() {
    clearTimeout(askT);
    if (!pend || sheet.isOpen() || document.visibilityState !== 'visible') return;
    const { x, k, out, left } = pend, over = lib().get(k)?.done;
    if (out ? !left : zhOf(x) ? App.fullMode() : !over || (App.fullMode() && !App.two())) return;
    if (App.toasting()) { askT = setTimeout(ask, 1500); return; }
    pend = null;
    const r = rate(k);
    if (!r.like && !r.use) askBar(x, '怎么样？');
  }
  /* 听到哪了（6.9）：点开过的每一集，位置变了才记一条，v 是秒数，-1 是听完。第一次会把以前听过的一起补上。
     fb-at 记着上次报的是多少；还没交出去的同一集只留最新一条 */
  function noteAt() {
    const was = rd('fb-at') || {}, now = { ...was }, add = [];
    for (const e of App.ep.list()) {
      const t = hist.get(e.key), v = e.done ? -1 : Math.floor(e.pos);
      if (!t || !v || was[e.id] === v) continue;
      if (v > 0 && e.segs?.length && Math.abs(v - e.segs[0][0]) < 3) continue; // 打开时自动跳到第一段开头，还没真听
      now[e.id] = v; add.push({ i: idIn(e), k: e.key, a: 'at', v, t });
    }
    if (!add.length) return;
    const ks = new Set(add.map(e => e.k));
    if (wr('fb-out', [...(rd('fb-out') || []).filter(e => e.a !== 'at' || !ks.has(e.k)), ...add].slice(-3000))) wr('fb-at', now);
  }
  let sending = false;
  async function sendFb() {
    if (!FORM.url || sending || !navigator.onLine || !Object.keys(rd('fb') || {}).length) return; // 从没评过的不交，路过的人不留记录
    sending = true;
    try {
      if (!rd('fb-id')) {
        if (!wr('fb-id', Math.random().toString(36).slice(2, 10) + Date.now().toString(36))) { delete mem['fb-id']; return; } // 随机码存不住，每次都会像换了一台设备，先不交
        /* 第一次交：以前看过、收走的也补上 */
        const have = new Set((rd('fb-out') || []).map(e => e.k)), old = Object.values(seen()).filter(x => !have.has(keyFor(x))).map(x => ({ i: x.id, k: keyFor(x), a: x.want ? 'want' : x.fin || x.read ? 'done' : x.lapsed ? 'past' : 'off', t: x.at }));
        wr('fb-out', [...old, ...(rd('fb-out') || [])]);
      }
      noteAt();
      for (;;) {
        let pack = rd('fb-pack');
        if (!pack) {
          const all = rd('fb-out') || [], l = all.filter(okToSend);
          if (!l.length) { if (all.length) wr('fb-out', []); break; }
          pack = { d: rd('fb-id'), n: (rd('fb-n') || 0) + 1, e: l.slice(0, 150) };
          wr('fb-pack', pack); wr('fb-n', pack.n); wr('fb-out', l.slice(150));
          for (const [k, v] of [['fb-n', pack.n], ['fb-pack', pack]]) if (k in mem) wr(k, v); // 队列短了，腾出地方再存一次
          if ('fb-n' in mem) { wr('fb-out', all); delete mem['fb-n']; wr('fb-pack', null); break; } // 包号存不住会和下一包撞号，先不交
        }
        await fetch(FORM.url, { method: 'POST', mode: 'no-cors', keepalive: true, body: new URLSearchParams({ [FORM.field]: JSON.stringify(pack) }) });
        wr('fb-pack', null);
      }
    } catch (e) {} finally { sending = false; }
  }
  const comeText = () => {
    const d = feedOf(), h = +new Intl.DateTimeFormat('en-GB', { timeZone: App.conf.tz, hour: '2-digit', hourCycle: 'h23' }).format(new Date());
    return d && d.date === londonDay() ? '明天早上有新的' : h < 8 ? '早上有新的' : '今天新的还没到';
  };
  /* 一批的卡片；第二批起前面带一行小字，data-b 是它前面那一批 */
  function batchHtml(g, i) {
    if (!g[i].length) return '';
    const words = tab === 't', from = g.slice(0, i).flat().length, line = i && (!words || from);
    return (line ? `<p class="sep${i > 1 ? ' thin' : ''}" data-b="${i - 1}">${i > 1 ? '' : '有空再' + (tab === 'p' ? '听' : '看')}</p>` : '') + g[i].map((x, k) => cardHtml(x, { no: from + k + 1, feed: 1 })).join('');
  }
  const tailHtml = done => (done ? `<p class="sep">到底了${App.conf.daily ? '，' + comeText() : ''}</p>` : '') + '</div>';
  /* 怎么用只说一次：第一次打开时在最上面一行，下次打开就没有了 */
  let hint = null;
  const hinting = () => { if (hint === null) { hint = !store.has('told-59'); store.set('told-59', 1); } return hint; };
  function feedHtml(topics) {
    const { g, reach } = groups(ZONE[tab]);
    if (!g.some(b => b.length)) return '';
    let html = `<div class="ls td fd">` + (hinting() ? '<p class="sep l">点文字看说明，点右边圆钮直接打开，左滑收走</p>' : '') + batchHtml(g, 0);
    if (tab !== 't') html += `<p class="sep l">按主题找</p><div class="tg">${topics}</div>`;
    for (let i = 1; i < Math.min(reach, g.length); i++) html += batchHtml(g, i);
    return html + tailHtml(reach >= g.length);
  }
  function renderFeed() {
    barEl.innerHTML = `<h3>${NAMES.t}</h3><div><button type="button" data-a="hist">看过</button></div>`;
    const html = feedHtml('');
    if (html) return paint(html, 't');
    const d = feedOf(), t = d ? (d.items.length ? '都看完了' : '还没有内容') : asked ? '正在取…' : '没取到', more = d ? (App.conf.daily ? comeText() : '') : asked ? '' : '联网后会自动出现';
    paint(`<div class="fin"><b>${t}</b>${more ? `<span>${more}</span>` : ''}</div>`, 't');
  }
  /* 离底不到一屏半时先把下一批接上，滑到时已经在了；只往后加，前面的不动 */
  function fill() {
    const box = pgEl.querySelector('.fd'), o = ses?.[ZONE[tab]];
    if (!box || !o || topic || $('home').hidden) return;
    while (o.reach < o.g.length && box.scrollHeight - box.scrollTop - box.clientHeight < box.clientHeight * 1.5) {
      const add = batchHtml(groups(ZONE[tab]).g, o.reach++) + tailHtml(o.reach >= o.g.length).slice(0, -6);
      box.insertAdjacentHTML('beforeend', add);
      painted = painted.slice(0, -6) + add + '</div>';
    }
  }
  /* 怎样算滑过：分到这张卡的时间够 3 秒（一屏同时露着几张，这段时间就几张平分），它那一批下面的分批小字已经升到屏幕上半截，
     它自己也滑出了屏幕（最后一批滑到底就算）。扫一眼就滑走的没停够，不算，下次还在。视频和播客只有一批时不算，免得只是下去找主题就没了。 */
  const READ = 3000;
  let on = [], near = [], onAt = 0, onIn = null;
  function look() {
    const t = performance.now(), box = pgEl.querySelector('.fd'), o = ses?.[ZONE[tab]];
    if (onIn) for (const id of on) onIn.dwell[id] = (onIn.dwell[id] || 0) + (t - onAt) / on.length;
    on = []; onAt = t; onIn = null;
    if (!box || !o || topic || $('home').hidden || document.visibilityState !== 'visible') return;
    const r = box.getBoundingClientRect();
    onIn = o;
    for (const e of box.querySelectorAll('.nt1')) {
      const q = e.getBoundingClientRect();
      if (q.top > r.bottom - 60) break;
      if (q.bottom > r.top + 40) on.push(e.dataset.id);
    }
    near = on;
  }
  function passed() {
    const box = pgEl.querySelector('.fd'), o = ses?.[ZONE[tab]];
    if (!box || !o || !touched || topic || $('home').hidden) return;
    const r = box.getBoundingClientRect(), mid = r.top + r.height / 2;
    let upto = -1, end = false;
    for (const e of box.querySelectorAll('.sep[data-b]')) if (e.getBoundingClientRect().top < mid) upto = +e.dataset.b;
    if (o.reach >= o.g.length && (tab === 't' || o.g.length > 1) && box.scrollTop > 0 && box.scrollTop + box.clientHeight >= box.scrollHeight - 4) { upto = o.g.length - 1; end = true; }
    const l = o.g.slice(0, upto + 1).flat().filter(x => !o.done.has(x.id) && o.dwell[x.id] >= READ && (end || !near.includes(x.id)));
    if (!l.length) return;
    const s = seen(), now = Date.now();
    const op = opened();
    l.forEach((x, i) => { o.done.add(x.id); if (!gone(s[x.id]) && !pastNow(s[x.id]) && !op[x.id]) { s[x.id] = { ...x, at: now - i, lapsed: true, past: true }; log('past', x); } });
    keep(s);
  }
  function leave() {
    const box = pgEl.querySelector('.fd');
    look(); passed();
    if (box && !$('home').hidden) mark(box);
    wr('feed-pos', pos);
  }
  let ticking = false, rest = 0;
  if (FEED) {
    pgEl.addEventListener('scroll', e => {
      if (ticking || !e.target.classList?.contains('fd')) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        if (!e.target.isConnected || $('home').hidden) return;
        if (Date.now() - turned > 500) mark(e.target);
        fill(); look(); passed();
        clearTimeout(rest);
        rest = setTimeout(() => { look(); passed(); wr('feed-pos', pos); }, 600);
      });
    }, { capture: true, passive: true });
    addEventListener('resize', () => { turned = Date.now(); place(); fill(); place(); });
  }

  function draw() {
    libIs = feedKeys = tookIs = null;
    noteFin();
    if (bootEl && !bootEl.hidden) bootEl.hidden = true;
    const l = tab === 't' ? [] : homeList();
    if (FEED) { settle(); doneReading(); }
    updateTabs();
    if (tab === 't') (FEED ? renderFeed : renderToday)();
    else if (topic) renderTopic(l);
    else renderHome(l);
    $('home').toggleAttribute('data-low', tab === 't' || !!pgEl.querySelector('.fd'));
    if (FEED) { fill(); if (anew) place(); anew = false; look(); }
    drawMini();
    drawIdle(l);
    ask();
    App.placeToast();
    if (isV() && l.length) {
      const m = miniItem();
      const x = m && m.key.startsWith('vid:') ? m : nextOfTopic(l, topic || l[0].topic, hist.dump());
      App.vid.warm(x ? x.id : '');
    }
    if ((sheet.topName() === 'hist' || sheet.topName() === 'more') && document.activeElement?.id !== 'max') sheet.refresh();
  }

  /* 分两栏、右边还没打开东西时：放一幅线条画，说一句怎么用 */
  function drawIdle(l) {
    const box = $('idle');
    if (!App.two() || !App.art) { box.dataset.k = box.innerHTML = ''; return; }
    const t = topic || cardsOn()[0]?.topic || topicsOf(l)[0] || '', k = t + (App.art(t) ? 1 : 0);
    if (box.dataset.k === k) return;
    box.dataset.k = k;
    box.innerHTML = `<div>${App.art(t) || ''}</div><p>点左边圆钮，在这里打开</p>`;
  }

  App.changed = draw;

  /* ---------- 首页与主题页点击事件 ---------- */
  barEl.addEventListener('click', e => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const a = b.dataset.a;
    if (a === 'hist') openHistSheet();
    else if (a === 'more') openMoreSheet();
    else if (a === 'up') nav.shut(App.fullLayers() + 1);
    else if (a === 'tidy') { tidy = !tidy; draw(); }
  });

  pgEl.addEventListener('click', e => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const a = b.dataset.a;
    if (a === 'topic') openTopic(tab, b.dataset.t);
    else if (a === 'out') App.vid.remove(b.dataset.id);
    else if (a === 'retry') App.ep.retry();
    else if (a === 'td-open') { wide1 = b.getAttribute('aria-expanded') === 'true' ? '-' : b.dataset.id; draw(); }
    else if (a === 'td-ok') dismiss(b.dataset.id);
    else if (a === 'td-menu') openCardSheet(b.dataset.id);
    else if (a === 'td-go') { if (b.tagName === 'A') noteOpen(b.dataset.id); else openToday(live().find(i => i.id === b.dataset.id)); }
    else rowTap(b);
  });

  /* ---------- 左滑收走、右滑想看（5.2） ----------
     只认横着划：竖着滑照常滚；从屏幕两边 24 像素内起手的留给系统的返回。松手前底下写着会怎样。
     不方便划的：长按卡片，或用读屏、键盘走到「收走或想看」，出来的是同样几样。 */
  let sw = null, noTap = 0, closing = null; // closing：上一张还在滑出去，新手指一按下就先收完它
  const EDGE = 24;
  function swipeEnd(go) {
    const s = sw; sw = null;
    if (!s) return;
    clearTimeout(s.hold);
    if (!s.on) return;
    noTap = Date.now();
    const { card, art } = s, off = go && s.ready, w = art.offsetWidth;
    card.style.transition = 'transform .18s ease-out';
    card.style.transform = off ? `translateX(${s.dx < 0 ? -w : w}px)` : '';
    let done = false;
    const fin = () => {
      if (done) return; done = true; if (closing === fin) closing = null;
      card.style.transition = '';
      if (off && art.isConnected) dismiss(art.dataset.id, s.dx > 0);
      if (art.isConnected) { card.style.transform = ''; art.classList.remove('sw', 'yes', 'rdy'); }
    };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) fin(); else { closing = off ? fin : null; setTimeout(fin, 190); }
  }
  if (FEED) {
    pgEl.addEventListener('pointerdown', e => {
      if (sw) { if (e.pointerId !== sw.id) swipeEnd(false); return; }
      let card = e.target.closest?.('.fd .cd,.swl .cd');
      if (card && closing) { const id = card.parentNode.dataset.id; closing(); card = pgEl.querySelector(`.nt1[data-id="${CSS.escape(id)}"] .cd`); }
      if (!card || !e.isPrimary || e.button > 0 || e.clientX < EDGE || e.clientX > innerWidth - EDGE || card.parentNode.classList.contains('sw')) return;
      const art = card.parentNode, x = topic ? shown.get(art.dataset.id) : cardsOn().find(i => i.id === art.dataset.id);
      if (!x) return;
      sw = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), dx: 0, card, art, item: x, can: canWant(x) };
      if (e.pointerType !== 'mouse') sw.hold = setTimeout(() => { if (sw && !sw.on) { sw = null; noTap = 1 / 0; openCardSheet(x.id); } }, 550);
    });
    addEventListener('pointermove', e => {
      const s = sw;
      if (!s || e.pointerId !== s.id) return;
      const dx = e.clientX - s.x, dy = e.clientY - s.y;
      if (!s.on) {
        if (Math.hypot(dx, dy) < 10) return;
        clearTimeout(s.hold);
        if (Math.abs(dx) < Math.abs(dy) * 1.2 || (dx > 0 && !s.can)) { sw = null; return; }
        s.on = true; s.x0 = dx;
        try { s.art.setPointerCapture(s.id); } catch (err) {}
        s.art.classList.add('sw');
      }
      s.dx = dx - s.x0;
      if (s.dx > 0 && !s.can) s.dx = 0;
      const w = s.art.offsetWidth, ready = Math.abs(s.dx) > Math.min(120, w * .3), yes = s.dx > 0;
      s.ready = ready; s.at = performance.now();
      s.card.style.transform = `translateX(${s.dx}px)`;
      s.art.classList.toggle('yes', yes); s.art.classList.toggle('rdy', ready);
      const u = s.art.querySelector('.un'), word = yes ? `<b>${wantWord(s.item)}</b><small>${esc(s.item.topic)}</small>` : '<b>收走</b>';
      if (s.word !== word) u.innerHTML = s.word = word;
    }, { passive: true });
    addEventListener('pointerup', e => { if (sw && e.pointerId === sw.id) swipeEnd(true); if (noTap === 1 / 0) noTap = Date.now(); });
    addEventListener('pointercancel', e => { if (sw && e.pointerId === sw.id) swipeEnd(false); if (noTap === 1 / 0) noTap = Date.now(); });
    /* 划完、长按完抬手时跟着来的那一下点击不算 */
    addEventListener('click', e => { if (Math.abs(Date.now() - noTap) < 400 && e.detail && e.target.closest?.('#pg,#veil')) { e.preventDefault(); e.stopPropagation(); } }, true);
    pgEl.addEventListener('contextmenu', e => { const a = e.target.closest?.('.fd .nt1,.swl .nt1'); if (!a) return; e.preventDefault(); if (!sheet.isOpen()) { clearTimeout(sw?.hold); sw = null; openCardSheet(a.dataset.id); } });
  }
  function openCardSheet(id) {
    const x = topic ? shown.get(id) : cardsOn().find(i => i.id === id);
    if (!x || sheet.isOpen()) return;
    sheet.open(el => {
      const row = (m, t) => `<button type="button" class="r" data-m="${m}"><span>${t}</span></button>`;
      el.innerHTML = `<div class="sh"><b>${esc(x.title)}</b></div>` + (canWant(x) ? row('want', `${wantWord(x)}，放进「${esc(x.topic)}」`) : '') + row('off', '收走');
      el.onclick = e => {
        const m = e.target.closest('[data-m]')?.dataset.m;
        if (!m) return;
        sheet.closeAll();
        dismiss(id, m === 'want');
      };
    }, { name: 'card' });
  }

  /* ---------- 底部入口 ---------- */
  const goTab = t => () => {
    if (topic) { const n = App.fullLayers() + 1; tab = t; nav.shut(n); }
    else if (tab === t) return;
    tab = t;
    if (t !== 't') store.set('tab', t);
    draw();
  };
  tabT.onclick = goTab('t');
  tabV.onclick = goTab('v');
  tabP.onclick = goTab('p');

  /* ---------- 「看过」 ----------
     三页各列自己那一类（6.5）：看过、听过的按时间排，和清单里一个样子；收走的、只滑过的收在最后一行里。 */
  let findText = '', offOn = false;
  function pastRows() {
    const h = hist.dump(), op = opened(), out = new Map(), now = Date.now();
    const shut = ['v', 'p'].flatMap(l => shutTopics(l).now.map(t => l + ':' + t));
    const put = (x, t, word, off) => { const k = keyFor(x), was = out.get(k); if (!was || (was.off && !off)) out.set(k, { x, t: Math.max(t, was?.t || 0), word, off }); else if (!off) was.t = Math.max(t, was.t); };
    for (const lane of ['v', 'p']) for (const x of historyItems(listOf(lane, true), h)) {
      if (x.done && !x.old && shut.includes(lane + ':' + x.topic)) continue;
      const f = offs()[x.key], used = x.fin || x.opened || x.pos >= 1 || h[x.key];
      if (x.hid && !used && !f) continue; // 在清单里看过的同一条，下面那一份会列
      put(x, h[x.key] || (f?.t > 1 ? f.t : 0), !used && x.hid ? (f.w === 'off' ? '收走的' : '没点开') : x.out || (x.jump && !x.fin) ? '点开过' : x.fin ? (lane === 'v' ? '看完了' : '听完了') : x.pos < 1 ? '刚打开' : (lane === 'v' ? '看到 ' : '听到 ') + clock(x.pos), !used && f?.w === 'off' && !rate(x.key).like && !rate(x.key).use);
    }
    for (const x of Object.values(seen())) {
      if (FEED && x.past && !gone(x)) continue; // 今天滑过的还在清单里
      const word = x.want ? wantWord(x) : x.fin ? (x.media === '播客' ? '听完了' : '看完了') : x.read ? (x.media ? '点开过' : '看过') : op[x.id] ? '点开过' : x.rate ? '没点开' : !x.lapsed ? (FEED ? '收走的' : '点掉了') : '没点开';
      put(x, x.at, word, !x.want && !x.fin && !x.read && !x.rate && !op[x.id]);
    }
    const mine = tab === 't' ? '' : isV() ? '视频' : '播客', here = !FEED ? () => true : r => mediaOf(r.x) === mine;
    return { shut: FEED ? shut.filter(s => s[0] === tab) : shut, rows: [...out.values()].filter(here).sort((a, b) => b.t - a.t).map(r => ({ ...r, when: histDateLabel(r.t, now) })) };
  }
  function openHistSheet() {
    findText = ''; offOn = false; opens = '';
    sheet.open(el => {
      const { shut, rows } = pastRows(), q = findText.trim().toLowerCase();
      const hit = r => !q || [r.x.title, r.x.topic, r.x.by, info(r.x).one].join(' ').toLowerCase().includes(q);
      const html = l => l.map(r => cardHtml(r.x, { at: 'h', when: r.when, word: r.word })).join('');
      const main = rows.filter(r => !r.off && hit(r)), off = rows.filter(r => r.off && hit(r));
      const list = () => (main.length ? html(main) : `<p class="msg">${q ? '没找到。' : '还没有。'}</p>`) +
        (off.length ? `<button type="button" class="r" data-h="off" aria-expanded="${offOn}"><span>收走和滑过的</span><small>${off.length} 条</small>${svg('chev')}</button>${offOn || q ? html(off) : ''}` : '');
      const sets = q ? '' : shut.map(t => { const v = t[0] === 'v', name = t.slice(2); return `<button type="button" class="r" data-h="set" data-l="${t[0]}" data-t="${esc(name)}"><span>${esc(name)}</span><small>整个主题${v ? '看' : '听'}完了，${listOf(t[0]).filter(x => x.topic === name).length} ${v ? '条' : '集'}</small>${svg('chev')}</button>`; }).join('');
      const body = sets + list(), had = el.querySelector('.hs');
      if (had) had.innerHTML = body; // 正在打字时不动输入框
      else {
        el.innerHTML = `<div class="sh"><b>看过的</b></div>` + (rows.length > 8 ? '<input class="in2 fnd" type="search" placeholder="找标题、主题" aria-label="在看过的里面找">' : '') + `<div class="hs">${body}</div>`;
        const box = el.querySelector('.fnd');
        if (box) box.oninput = () => { findText = box.value; sheet.refresh(); };
      }
      el.onclick = e => {
        const b = e.target.closest('[data-h]'), a = e.target.closest('[data-a]');
        if (!b) { if (a) rowTap(a); return; }
        if (b.dataset.h === 'off') { offOn = !offOn; sheet.refresh(); return; }
        sheet.closeAll(true);
        App.takeOver(true);
        tab = b.dataset.l; store.set('tab', tab);
        topic = whole = b.dataset.t; tidy = false;
        nav.replace(leaveTopicUI);
        draw();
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

  /* 启动：还有没看过的，先到第一个页签 */
  tabT.hidden = !TODAY;
  for (const [b, k] of [[tabT, 't'], [tabV, 'v'], [tabP, 'p']]) b.querySelector('span').textContent = NAMES[k];
  if (TODAY) { if (due()) tab = 't'; pullToday(); }
  App.ready4 = true;
  /* 线条画最后取，不挡着打开；取到了再补上，取不到就没有画 */
  { const s = document.createElement('script'); s.src = 'art-69.js?' + (document.scripts[0]?.src.split('?')[1] || ''); s.onload = () => App.changed(); document.head.append(s); }
  fetch('one.json').then(r => r.ok ? r.json() : null).then(o => { if (o?.items) { ones = {}; for (const [k, v] of Object.entries(o.items)) ones[/^https:/.test(k) && App.vid.linkId(k) ? 'vid:' + App.vid.linkId(k) : k] = v; App.changed(); } }).catch(() => {});
  addEventListener('online', () => sendFb());
  setTimeout(sendFb, 4000);
  App.bootVid();
  App.boot();
  draw();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
})();
