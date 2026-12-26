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

  /* 5.1 往下刷：三个页签就是图文、视频、播客三个区，内容在 feed.json。FEED 改成 false 就回到 5.0 每天 3 条的「今天」；
     TODAY 再改成 false，连「今天」也没有。 */
  const TODAY = true, FEED = TODAY && true;
  const NAMES = FEED ? { t: '该看', v: '视频', p: '播客' } : { t: '今天', v: '看视频', p: '听播客' };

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
  const listOf = (lane, all) => laneItems((lane === 'p' ? App.ep : App.vid).list().filter(x => all || !x.old), lane);
  const isV = () => tab === 'v';

  Object.defineProperty(App, 'tab', { get: () => tab });
  Object.defineProperty(App, 'topic', { get: () => topic });

  function leaveTopicUI() {
    topic = '';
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
    topic = topicName;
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
    /* 分两栏时清单一直在左边；从「该看」点开的，返回就回「该看」。这两种都不用另垫主题清单 */
    const stay = opts.stay || App.two();
    opts = { ...opts, replaceNav: App.takeOver(opts.replaceNav), ...(stay && opts.from !== 'topic' ? { from: 'today' } : {}) };
    /* 无论从哪里打开，下面都先垫好它所在的主题清单：返回一律先到清单，再到首页 */
    const lane = key.startsWith('ep:') ? 'p' : 'v';
    const it = listOf(lane).find(x => x.key === key);
    if (it && !stay && !(tab === lane && topic === it.topic)) {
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
    const ep = held && listOf('p', true).find(x => x.key === 'ep:' + playId);
    if (ep && (loud || !ep.done)) return ep;
    const fallbackKey = lane() === 'v' ? store.get('curv', '') : (App.ep.last() || store.get('curp', ''));
    // 撤下的旧集不推，除非上次正听到它的一半；换下来的旧片只留在历史里
    const all = listOf(lane(), true), recent = continueItem(all, hist.dump(), { fallbackKey });
    return recent?.old && lane() === 'p' ? recent : continueItem(all.filter(x => !x.old), hist.dump(), { fallbackKey });
  }
  function drawMini() {
    const x = tidy || (App.two() && App.fullMode() === 'ear') ? null : miniItem(); // 右边开着大的播放页，左下就不重复
    miniEl.hidden = !x;
    if (!x) { miniEl.innerHTML = miniEl.dataset.k = ''; return; }
    const pod = x.key.startsWith('ep:'), loud = pod && App.ep.playing();
    const bad = pod && x.id === App.ep.playingId() && App.ep.trouble();
    miniEl.dataset.k = x.key;
    miniEl.setAttribute('style', col(x.topic));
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
    else if (now && !blind) now.querySelector('.nx,.cur')?.scrollIntoView({ block: 'nearest' });
  }

  /* 一个主题每条都看完、听完了，就从主页收进「历史」；app-shut 记下当时有哪些，来了新的一条才回来，重听不会 */
  function shutTopics(lane) {
    const l = listOf(lane), o = { ...rd('shut') }, now = [], fresh = [];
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
    if (fresh.length && !App.fullMode()) setTimeout(() => App.toast(`「${fresh.join('」「')}」${vMode ? '看' : '听'}完了，收进了历史`), 0);
    let topicsHtml = '';
    if (!l.length) {
      if (!vMode && !App.ep.ready()) topicsHtml = `<p class="msg">正在取节目…</p>`;
      else if (vMode && !App.vid.ready()) topicsHtml = `<p class="msg">正在取片单…</p>`;
      else if (!vMode && App.ep.failed()) topicsHtml = `<p class="msg">播客没取到，检查网络后再试。</p><button type="button" class="go" data-a="retry">重试</button>`;
      else if (vMode) topicsHtml = `<p class="msg">还没有内容，点「更多」加一条。</p>`;
      else topicsHtml = `<p class="msg">还没有播客，联网后重试。</p>`;
    } else if (!T.length) {
      topicsHtml = `<div class="fin"><b>都${vMode ? '看' : '听'}完了</b><span>想再${vMode ? '看' : '听'}，在右上角「历史」里</span></div>`;
    } else {
      const unit = vMode ? '条' : '集';
      const verb = vMode ? '看' : '听';
      topicsHtml = T.map(t => {
        const g = l.filter(x => x.topic === t);
        const d = g.filter(x => x.done).length;
        return `<button type="button" class="tp" data-a="topic" data-t="${esc(t)}" style="${col(t)}">` +
          (App.art?.(t) || '') +
          `<b>${esc(t)}</b>` +
          `<p>${g.length} ${unit}${d ? `，${verb}过 ${d} ${unit}` : ''}</p>` +
          `</button>`;
      }).join('');
    }
    return topicsHtml;
  }

  function renderHome(l) {
    const vMode = isV();
    barEl.innerHTML = `<h3>${NAMES[vMode ? 'v' : 'p']}</h3><div><button type="button" data-a="hist">历史</button><button type="button" data-a="more">更多</button></div>`;
    pgEl.removeAttribute('style');

    const topicsHtml = topicTiles(l);

    const top = FEED ? feedHtml(topicsHtml) : '';
    paint(top || `<div class="tps">${topicsHtml}</div>`, tab);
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
      else if (next.jump) cta = next.jump;
      else if (next.pos >= 1) cta = '从 ' + clock(next.pos) + (vMode ? ' 接着看' : ' 接着听');
      else cta = vMode ? '开始看' : '开始听';
      nxHtml =
        `<button type="button" class="nx" data-a="go" data-k="${esc(next.key)}" data-from="topic">` +
        `<small>${esc(meta)}</small>` +
        `<b>${esc(next.title).replace(/[：，]/, '$&<br>')}</b>` +
        (next.ev ? `<p>${esc(next.ev)}</p>` : '') +
        `<span>${fil('play')}${esc(cta)}</span>` +
        `</button>`;
    }

    const listHtml = g.map(x => {
      if (x === next) return nxHtml;
      if (vMode && tidy) {
        return `<div class="r"><span>${esc(x.title)}</span><button type="button" class="tx" data-a="out" data-id="${esc(x.id)}">移出</button></div>`;
      }
      const cur = x.key === inMini;
      const right = x.done ? '' : cur && !vMode && App.ep.playing() ? '正在播' : x.pos >= 1 ? '到 ' + clock(x.pos) : [x.segs?.length ? `${x.segs.length} 段，${App.span(App.segSum(x.segs))}` : x.dur && lg(x.dur), x.jump && '跳到 YouTube'].filter(Boolean).join('，');
      /* 为什么值得看，点开之前就看得到；看完的不再占地方 */
      const ev = x.done ? '' : x.ev;
      return `<button type="button" class="r${x.done ? ' ok' : ''}${cur ? ' cur' : ''}${ev ? ' ev' : ''}" data-a="go" data-k="${esc(x.key)}" data-from="topic">` +
        (vMode || x.ext ? '' : `<em>${x.n || ''}</em>`) +
        `<span>${esc(x.title)}</span>` +
        `<small>${esc(right)}</small>` +
        (x.done ? svg('tick') : '') +
        (ev ? `<p>${esc(ev)}</p>` : '') +
        `</button>`;
    }).join('');

    paint(`<div class="ls">${listHtml}</div>`, tab + ':' + topic);
  }

  /* ---------- 「今天」：每天最多 3 条，看完点掉 ----------
     内容在 today.json，每天由信息源那边换。点掉的记在 app-today-seen，换天时没点掉的也收进去，都在「看视频」的历史里。
     这一节的取、存、点掉，5.1 的往下刷也在用。 */
  let wide1 = '', lately = [], latelyAt = 0, hidAt = 0, asked = 0, askedDay = '', touched = false;
  const mem = {};
  const rd = k => mem[k] || store.get(k, null);
  const wr = (k, v) => { if (store.set(k, v)) delete mem[k]; else mem[k] = v; };
  const londonDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const LONDON = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }), dayOf = ms => LONDON.format(ms);
  const dayText = d => { const t = new Date(d + 'T12:00:00Z'); return `${t.getUTCMonth() + 1} 月 ${t.getUTCDate()} 日，周${'日一二三四五六'[t.getUTCDay()]}`; };
  const s1 = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';
  const https = u => /^https:\/\/[^\s"'<>]{4,900}$/.test(u || '') ? u : '';
  const ZONES = ['图文', '视频', '播客'], ZONE = { t: '图文', v: '视频', p: '播客' };
  const TYPES = { 看: '看', 听: '听', 读: '读', 做: '要做' };

  function cleanItem(x) {
    if (!x || typeof x !== 'object' || !s1(x.id, 80) || !s1(x.title, 200)) return null;
    return {
      id: s1(x.id, 80), type: TYPES[x.type] ? x.type : '读', topic: s1(x.topic, 40), title: s1(x.title, 200), by: s1(x.by, 80),
      lang: s1(x.lang, 40), sub: s1(x.sub, 80), src: https(x.src), ep: s1(x.ep, 80), url: https(x.url), act: s1(x.act, 30),
      zone: ZONES.includes(x.zone) ? x.zone : '', media: x.media === '视频' || x.media === '播客' ? x.media : '', why: s1(x.why, 200), pub: /^\d{4}(-\d\d){0,2}$/.test(x.pub) && !isNaN(Date.parse(x.pub)) ? String(x.pub) : '',
      dur: +x.dur > 0 ? +x.dur : 0, until: typeof x.until === 'number' ? x.until : Date.parse(x.until || '') || 0,
      text: (Array.isArray(x.text) ? x.text : [x.text]).map(t => s1(t, 300)).filter(Boolean).slice(0, 3),
      segs: App.cleanSegs(x.segs, +x.dur),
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
      if (x && +v.at > 0) out[k] = { ...x, at: +v.at, lapsed: !!v.lapsed, past: !!v.past, ...(v.want ? { want: 1 } : {}), ...(v.read ? { read: 1 } : {}), ...(v.fin ? { fin: 1 } : {}) };
    }
    seenIs = { ...out };
    return out;
  }
  function keep(o) { /* 中文要点太长，不随看过的一起存，要看时到 feed.json 里找 */
    wr('today-seen', Object.fromEntries(Object.entries(o).map(([k, { zh, ...v }]) => [k, v]).sort((a, b) => b[1].at - a[1].at).slice(0, 600)));
    seenIs = segMap = null;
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
    addEventListener('storage', e => { if (/^app-(today|feed)/.test(e.key || '')) { seenIs = feedIs = segMap = null; App.changed(); } });
    if (FEED) addEventListener('pagehide', () => leave());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') { hidAt = Date.now(); if (FEED) leave(); return; }
      const newDay = askedDay && askedDay !== londonDay();
      if (newDay) touched = false;
      if (FEED && (newDay || (hidAt && Date.now() - hidAt > 1800000))) again(newDay);
      pullToday();
    });
  }

  function dismiss(id, want) {
    const x = (FEED ? cardsOn() : live()).find(i => i.id === id), now = Date.now();
    /* 上一条刚消失、下一条补到手指底下时，连着的第二下不算 */
    if (!x || (!FEED && now - latelyAt < 300)) return;
    const back = want && wantIt(x);
    if (want && !back) return;
    const s = seen(), was = s[id];
    s[id] = { ...x, at: now, ...(want ? { want: 1 } : {}) };
    keep(s);
    lately = [...(now - latelyAt < 5000 && !want && !lately[0]?.back ? lately : []), { id, was, back }];
    if (FEED) beforeOff(id, lately.length === 1);
    latelyAt = now;
    if (wide1 === id) wide1 = '';
    draw();
    if (FEED && undoPos) undoPos.y = pgEl.querySelector('.fd')?.scrollTop || 0;
    App.toast(want ? `放进${x.media}的「${x.topic}」了` : `${FEED ? '收走' : '点掉'}了 ${lately.length} 条`, '撤回', () => {
      const o = seen();
      for (const i of lately) if (i.back) i.back();
      for (const i of lately) if (i.was) o[i.id] = i.was; else delete o[i.id];
      keep(o);
      lately = []; latelyAt = 0;
      if (FEED) beforeUndo();
      draw();
    }, 5000);
  }
  /* 右滑「想看」「想听」：视频进片单，播客那一集在「播客」里露出来。主题只进已有的和本人点过头的，不新建 */
  const OKT = ['动画和短片', 'AI 前沿', '看懂世界', '生物', '设计和好玩', '审美', 'AI 基础', '科技访谈'];
  function canWant(x) {
    if (!x.media || !(OKT.includes(x.topic) || listOf(x.media === '播客' ? 'p' : 'v').some(i => i.topic === x.topic))) return false;
    return x.media === '播客' ? !!x.ep && App.ep.has(x.ep) : !!x.url && App.vid.linkKind(x.url) !== 'out';
  }
  function wantIt(x) {
    if (!canWant(x)) return null;
    if (x.media === '视频') return App.vid.want(x);
    if (!App.ep.waiting(x.ep)) return () => {};
    App.ep.want(x.ep, true);
    return () => App.ep.want(x.ep, false);
  }
  const epOf = x => x.ep && listOf('p', true).find(e => e.key === 'ep:' + x.ep);
  /* 站外的用真链接，主屏幕图标里也打得开；YouTube 和 App 里能放的用按钮 */
  let segMap = null; // 播客的片段写在清单那一条、没写进 shows.json 时也认
  App.segsFor = id => {
    if (!segMap) { segMap = {}; for (const x of [...Object.values(seen()), ...(feedOf()?.items || [])]) if (x.ep && x.segs.length) segMap[x.ep] = x.segs; }
    return segMap[id];
  };
  const zhOf = x => x.zone !== '图文' || x.media ? null : x.zh.length ? x : (feedOf()?.items || []).find(i => i.id === x.id && i.zh.length) || null;
  function linkTag(x, attrs, inner) {
    const here = inside(x) || (x.url && App.vid.linkKind(x.url) !== 'out');
    return here || !x.url
      ? `<button type="button" ${attrs} data-id="${esc(x.id)}">${inner}</button>`
      : `<a ${attrs} data-id="${esc(x.id)}" href="${esc(x.url)}" target="_blank" rel="noopener">${inner}</a>`;
  }
  /* 哪条第一次点开是什么时候，只记在这台设备上：app-today-open，{ id: 毫秒 } */
  const opened = () => Object.fromEntries(Object.entries(rd('today-open') || {}).filter(([, t]) => +t > 0).sort((a, b) => b[1] - a[1]).slice(0, 600));
  function noteOpen(id) {
    const o = opened();
    if (!id || o[id]) return;
    const l = Object.entries(o);
    wr('today-open', Object.fromEntries([[id, Date.now()], ...l.slice(0, 599)]));
  }
  /* 放片段要跳 YouTube、又不止一段的：先开一页，一段一行 */
  const partPage = x => x.segs?.length > 1 && !epOf(x) && App.vid.linkKind(x.url) === 'yt';
  /* 这一条在哪开：在 App 里开的要占一层返回 */
  const inside = x => !!(zhOf(x) || epOf(x) || partPage(x) || (x.url && App.vid.linkKind(x.url) === 'in'));
  function openToday(x, replaceNav) {
    if (!x) return;
    const e = epOf(x), r = zhOf(x);
    const here = inside(x);
    if (here) replaceNav = App.takeOver(replaceNav); // 这一步会收走右边刚看过的那条，新的一条要等它之后再记
    noteOpen(x.id);
    if (FEED && here) { reading = x.id; opening = true; }
    if (r) openRead(r, replaceNav);
    else if (e) openItem(e.key, { replaceNav, stay: true });
    else if (partPage(x)) App.openSegs(x, replaceNav, () => sawIt(x));
    else if (x.url) { held = false; App.vid.openLink(x, { replaceNav }); }
    opening = false;
  }
  /* 要跳去 YouTube 的几段：点哪行从哪段开头跳 */
  App.openSegs = (x, replaceNav, went) => {
    const w = x.media === '播客' ? '听' : '看';
    fullPage([x.by, x.pub && pubText(x.pub)], x.title, `<p class="ld">${esc(x.text[0] || '')}</p>` +
      `<div class="sgs yt">${x.segs.map((s, i) => `<button type="button" class="r" data-s="${i}"><em>${i + 1}</em><span>${esc(s[2] || '第 ' + (i + 1) + ' 段')}<small>${App.span(s[1] - s[0])}，${App.vid.jumpSeg(s, w)}</small></span>${svg('chev')}</button>`).join('')}</div>` +
      (x.why ? `<h3>用处</h3><p>${esc(x.why)}</p>` : ''), replaceNav,
    e => { const b = e.target.closest('[data-s]'); if (b) { went(); held = false; App.vid.goAt(x.url, x.segs[+b.dataset.s][0]); } });
  };
  /* 长文章在这里看中文要点，不跳出去；想看原文再点最后一行 */
  function openRead(x, replaceNav) {
    const part = t => { const m = /^([^：。，]{1,5})：/.exec(t); return m ? `<h3>${esc(m[1])}</h3><p>${esc(t.slice(m[0].length))}</p>` : `<p>${esc(t)}</p>`; };
    fullPage([x.by, x.pub && pubText(x.pub)], x.title, `<p class="ld">${esc(x.zh[0])}</p>` +
      (x.zh.length > 1 ? `<ul>${x.zh.slice(1).map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : '') + x.text.slice(1).map(part).join('') + (x.why ? `<h3>用处</h3><p>${esc(x.why)}</p>` : '') +
      (x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">看原文${x.lang && !/^中文/.test(x.lang) ? `（${esc(x.lang)}）` : ''}${svg('chev')}</a>` : ''), replaceNav);
  }
  /* 文字页：中文要点、选段都用它 */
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
    /* 播放页点了「看完了」又撤销：清单里也放回来 */
    undone(id) {
      const s = seen();
      for (const [k, x] of Object.entries(s)) if (x.fin && x.url && App.vid.linkId(x.url) === id) delete s[k];
      keep(s);
    },
    dump: () => ({ day: rd('today'), seen: seen(), open: opened(), want: store.get('want', {}), shut: rd('shut') || {} }),
    merge(o) {
      if (!o || typeof o !== 'object') return;
      take(o.day);
      const a = opened(), z = o.open && typeof o.open === 'object' ? o.open : {};
      for (const [k, t] of Object.entries(z)) if (+t > 0 && !(a[k] <= +t)) a[k] = +t;
      wr('today-open', a);
      for (const k of ['want', 'shut']) if (o[k] && typeof o[k] === 'object') store.set(k, { ...o[k], ...store.get(k, {}) });
      const s = seen(), got = o.seen && typeof o.seen === 'object' ? o.seen : {};
      for (const [k, v] of Object.entries(got)) if (v && +v.at > 0 && (!s[k] || (s[k].lapsed && (!v.lapsed || (v.past && !s[k].past))))) s[k] = { ...v, id: k };
      keep(s);
      if (FEED) again(true);
    }
  };

  /* ---------- 往下刷（5.1） ----------
     图文 5 条一批，批批相接；视频、播客先放最新 3 条，再是主题，更早的接在主题下面。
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
  /* 看过的不再出现。「该看」里只是滑过的，当天排到没滑过的后面，第二天才收进历史；视频、播客两页滑过就算 */
  const gone = v => !!v && (!v.lapsed || (v.past && (v.zone !== '图文' || dayOf(v.at) !== londonDay())));
  function left(zone) {
    settle();
    const d = feedOf(), s = seen();
    const l = d ? d.items.filter(x => x.zone === zone && fits(x) && !gone(s[x.id])) : [];
    return [...l.filter(x => !s[x.id]?.past), ...l.filter(x => s[x.id]?.past)];
  }
  /* 「该看」里怎样算看过：文章点开、跳去 YouTube、片段放完。视频和播客点开了没放完的留在原位 */
  let reading = '', opening = false; // opening：正在打开，页面还没换好
  const oneTap = x => !x.media || (!partPage(x) && !epOf(x) && App.vid.linkKind(x.url) !== 'in');
  function sawIt(x, more = { read: 1 }) {
    const s = seen();
    if (gone(s[x.id])) return;
    s[x.id] = { ...x, at: Date.now(), ...more };
    keep(s);
  }
  function settle() {
    const op = opened(), s = seen();
    for (const x of feedOf()?.items || []) {
      if (x.zone !== '图文') continue;
      const v = s[x.id], t = op[x.id];
      if (gone(v)) continue;
      if (t && oneTap(x)) { sawIt(x); continue; }
      if (!x.media) continue;
      const e = epOf(x), id = !e && x.url ? App.vid.linkId(x.url) : '';
      if (e ? e.done : id && App.vid.doneAt(id)) sawIt(x, { read: 1, fin: 1 });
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
    if (!gone(seen()[id]) || tab !== 't' || topic) return;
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
    /* 从 5.0 升上来：「今天」里没点掉、这边也没有的，收进历史 */
    const t = sheetOf(), s = seen(), now = new Set(d.items.map(x => x.id));
    const rest = t ? t.items.filter(x => !s[x.id] && !now.has(x.id) && fits(x)) : [];
    if (rest.length) { for (const x of rest) s[x.id] = { ...x, at: Date.parse(t.date + 'T12:00:00Z'), lapsed: true }; keep(s); }
    if (!touched) { if (!was || was.date !== d.date) pos = {}; ses = null; }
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
      if (zone === '图文' && seen()[pos[zone]?.k]?.past) delete pos[zone]; // 正看着的那张排到后面去了，就从头开始，不跟着跳到底
      for (let i = 0; i < l.length; i += n) g.push(l.slice(i, i + n));
      const at = g.findIndex(b => b.some(x => x.id === pos[zone]?.k));
      ses[zone] = { g, reach: Math.max(2, at + 2), dwell: {}, done: new Set() };
    }
    const s = seen(), o = ses[zone];
    return { reach: o.reach, g: o.g.map(b => b.filter(x => fits(x) && (x.id === reading || !(s[x.id] && !s[x.id].lapsed)))) };
  }
  const cardsOf = zone => groups(zone).g.flat();
  const cardsOn = () => cardsOf(ZONE[tab]);
  /* 停在哪：最上面那张露着的卡片和它露出多少。重画、转屏、半小时内重开，都照它放回去 */
  const kids = box => [...box.querySelectorAll('.nt1,.tp')], keyOf = e => e.dataset.id || e.dataset.t;
  const topOf = (e, box) => e.getBoundingClientRect().top - box.getBoundingClientRect().top;
  let pos = Object.fromEntries(Object.entries(rd('feed-pos') || {}).filter(([z, p]) => ZONES.includes(z) && p && Date.now() - p.at < 1800000)), undoPos = null, turned = 0;
  function mark(box) {
    const y = box.getBoundingClientRect().top + 8, e = kids(box).find(k => k.getBoundingClientRect().bottom > y);
    if (e) pos[ZONE[tab]] = { k: keyOf(e), off: topOf(e, box), h: e.offsetHeight, at: Date.now() };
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
      ? { k: keyOf(n), off: Math.max(0, topOf(a, box)) + n.offsetTop - a.offsetTop - a.offsetHeight - 10 /* 卡片之间的空 */, h: n.offsetHeight, at: Date.now() }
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
  /* 时间说清：放几段、共多久、全长多久；放到一半的写还剩多少；要跳走的写从几分几秒到几分几秒 */
  function timeText(x, e, kind) {
    const w = (x.media || x.zone) === '播客' ? '听' : '看', yt = !e && kind === 'yt', mine = !e && kind === 'in' && App.vid.at(App.vid.linkId(x.url));
    const l = e ? (e.segs.length && !e.all ? e.segs : []) : kind === 'in' && !App.vid.canSeg(x.url) ? [] : mine?.all ? [] : x.segs, dur = e?.dur || x.dur;
    const n = l.length, all = App.segSum(l), on = tab === 't' && !yt && (e || mine) && (opened()[x.id] || (e || mine).pos >= 1);
    const pos = (e || mine)?.pos || 0, i = App.segAt(l, pos), rest = i < 0 ? all : l.slice(i).reduce((a, s, k) => a + s[1] - (k ? s[0] : pos), 0);
    const full = n && dur ? '；全长 ' + App.span(Math.round(dur / 60) * 60 || dur) : '';
    const len = on ? '接着' + w + (n ? '，还剩 ' + App.span(rest) + full : pos >= 1 ? '，从 ' + clock(pos) + ' 开始' : dur ? '，' + lg(dur) : '')
      : n ? `${w} ${n} 段，${n > 1 ? '共 ' : ''}${App.span(all)}${full}` : dur ? lg(dur) : '';
    const jump = yt && (n > 1 ? `点开选一段，跳到 YouTube ${w}` : n ? App.vid.jumpSeg(l[0], w) : App.vid.jump(x.url, w));
    const far = x.lang && !/^中文/.test(x.lang) && x.lang;
    return [[len, !jump && far], [jump, jump && far]].map(l => l.filter(Boolean).join('，')).filter(Boolean);
  }
  function cardHtml(x, no) {
    const e = epOf(x), kind = x.url ? App.vid.linkKind(x.url) : '', play = (x.media || x.zone) !== '图文' && !!(x.media || x.zone);
    const meta = [x.by, x.pub && pubText(x.pub), x.until && untilText(x.until)].filter(Boolean).join('，');
    /* 点之前要知道的：多长、什么语言、是不是要去别处 */
    const far = x.lang && !/^中文/.test(x.lang), need = play
      ? timeText(x, e, kind).join('\n')
      : zhOf(x) ? '看中文要点' : far && x.url ? '原文是' + x.lang : '';
    const inner = `<small>${no ? `<em>${no}</em>` : ''}${esc(meta)}</small><b>${esc(x.title)}</b>` + (zhOf(x) ? x.text.slice(0, 1) : x.text).map(t => `<p>${esc(t)}</p>`).join('') + (x.why ? `<p class="wy">${esc(x.why)}</p>` : '') +
      (play || need ? `<span class="nd">${play ? fil('play') : ''}<span>${esc(need).replace('\n', '<br>')}</span></span>` : '');
    return `<article class="nt1${App.two() && x.id === reading ? ' at' : ''}" data-id="${esc(x.id)}" style="${col(x.topic)}">` +
      `<i class="un" aria-hidden="true"></i>` +
      (e || x.url ? linkTag(x, 'class="cd" data-a="td-go" draggable="false"', inner) : `<div class="cd">${inner}</div>`) +
      `<button type="button" class="alt" data-a="td-menu" data-id="${esc(x.id)}">收走${canWant(x) ? '或' + wantWord(x) : ''}</button>` +
      `</article>`;
  }
  const comeText = () => {
    const d = feedOf(), h = +new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', hourCycle: 'h23' }).format(new Date());
    return d && d.date === londonDay() ? '明天早上有新的' : h < 8 ? '早上有新的' : '今天新的还没到';
  };
  /* 一批的卡片；第二批起前面带一行小字，data-b 是它前面那一批 */
  function batchHtml(g, i) {
    if (!g[i].length) return '';
    const words = tab === 't', from = g.slice(0, i).flat().length, line = i && (!words || g.slice(0, i).some(b => b.length));
    return (line ? `<p class="sep" data-b="${i - 1}">${words ? '接着滑是下一批' : '接着是更早的'}</p>` : '') + g[i].map((x, k) => cardHtml(x, words ? from + k + 1 : 0)).join('');
  }
  const tailHtml = done => (done && tab === 't' ? `<p class="sep">到底了，${comeText()}</p>` : '') + '</div>';
  /* 怎么用只说一次：第一次打开时在最上面一行，下次打开就没有了 */
  let hint = null;
  const hinting = () => { if (hint === null) { hint = !store.has('swipe-told'); store.set('swipe-told', 1); } return hint; };
  function feedHtml(topics) {
    const { g, reach } = groups(ZONE[tab]);
    if (!g.some(b => b.length)) return '';
    let html = `<div class="${tab === 't' ? 'ls td' : 'tps'} fd">` + (hinting() ? '<p class="sep l">点一下打开，左滑收走，视频和播客右滑想看</p>' : '') + batchHtml(g, 0);
    if (tab !== 't') html += `<p class="sep l">按主题找</p>${topics}`;
    for (let i = 1; i < Math.min(reach, g.length); i++) html += batchHtml(g, i);
    return html + tailHtml(reach >= g.length);
  }
  function renderFeed() {
    barEl.innerHTML = `<h3>${NAMES.t}</h3><div><button type="button" data-a="hist">历史</button></div>`;
    pgEl.removeAttribute('style');
    const html = feedHtml('');
    if (html) return paint(html, 't');
    const d = feedOf(), t = d ? '都看完了' : asked ? '正在取…' : '没取到', more = d ? comeText() : asked ? '' : '联网后会自动出现';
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
  /* 怎样算看过：那张卡在屏幕上停过半秒，它那一批下面的分批小字已经升到屏幕上半截，它自己也滑出了屏幕（最后一批滑到底就算）。
     猛滑过去的没停够，不算，下次还在。视频和播客只有一批时不算，免得只是下去找主题就没了。 */
  let on = [], near = [], onAt = 0, onIn = null;
  function look() {
    const t = performance.now(), box = pgEl.querySelector('.fd'), o = ses?.[ZONE[tab]];
    if (onIn) for (const id of on) onIn.dwell[id] = (onIn.dwell[id] || 0) + t - onAt;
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
    const l = o.g.slice(0, upto + 1).flat().filter(x => !o.done.has(x.id) && o.dwell[x.id] >= 500 && (end || !near.includes(x.id)));
    if (!l.length) return;
    const s = seen(), now = Date.now();
    const op = opened();
    l.forEach((x, i) => { o.done.add(x.id); if (!gone(s[x.id]) && !s[x.id]?.past && !(tab === 't' && op[x.id])) s[x.id] = { ...x, at: now - i, lapsed: true, past: true }; });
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
    if (bootEl && !bootEl.hidden) bootEl.hidden = true;
    const l = tab === 't' ? [] : listOf(tab);
    if (FEED) { settle(); doneReading(); }
    updateTabs();
    if (tab === 't') (FEED ? renderFeed : renderToday)();
    else if (topic) renderTopic(l);
    else renderHome(l);
    $('home').toggleAttribute('data-low', tab === 't' || !!pgEl.querySelector('.fd'));
    if (FEED) { fill(); if (anew) place(); anew = false; look(); }
    drawMini();
    drawIdle(l);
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
    const t = topic || (tab === 't' ? cardsOn()[0]?.topic : topicsOf(l)[0]) || 'AI 前沿', k = t + (App.art(t) ? 1 : 0);
    if (box.dataset.k === k) return;
    box.dataset.k = k;
    box.setAttribute('style', col(t));
    box.innerHTML = `<div>${App.art(t) || ''}</div><p>点左边任意一条，在这里打开</p>`;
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
    else if (a === 'go') openItem(b.dataset.k, { from: b.dataset.from || (topic ? 'topic' : 'home') });
    else if (a === 'out') App.vid.remove(b.dataset.id);
    else if (a === 'retry') App.ep.retry();
    else if (a === 'td-open') { wide1 = b.getAttribute('aria-expanded') === 'true' ? '-' : b.dataset.id; draw(); }
    else if (a === 'td-ok') dismiss(b.dataset.id);
    else if (a === 'td-menu') openCardSheet(b.dataset.id);
    else if (a === 'td-go') {
      const x = (FEED ? cardsOn() : live()).find(i => i.id === b.dataset.id);
      if (!x) return;
      if (App.two() && reading === x.id && App.fullMode()) return; // 右边开着的就是它
      if (b.tagName === 'A') noteOpen(x.id); else openToday(x);
      if (FEED && !inside(x)) setTimeout(() => { offPage(x.id); draw(); }, 400); // 跳走的：等跳过去再收，正点着的链接不能先没了
      else if (FEED && App.two()) draw();
    }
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
      let card = e.target.closest?.('.fd .cd');
      if (card && closing) { const id = card.parentNode.dataset.id; closing(); card = pgEl.querySelector(`.fd .nt1[data-id="${CSS.escape(id)}"] .cd`); }
      if (!card || !e.isPrimary || e.button > 0 || e.clientX < EDGE || e.clientX > innerWidth - EDGE || card.parentNode.classList.contains('sw')) return;
      const art = card.parentNode, x = cardsOn().find(i => i.id === art.dataset.id);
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
    pgEl.addEventListener('contextmenu', e => { const a = e.target.closest?.('.fd .nt1'); if (!a) return; e.preventDefault(); if (!sheet.isOpen()) { clearTimeout(sw?.hold); sw = null; openCardSheet(a.dataset.id); } });
  }
  function openCardSheet(id) {
    const x = cardsOn().find(i => i.id === id);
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

  /* ---------- 「历史」弹层 ---------- */
  function openHistSheet() {
    sheet.open(el => {
      const vMode = isV(), words = tab === 't';
      const l = words ? [] : listOf(tab, true);
      const histMap = hist.dump();
      const shutNow = words ? [] : shutTopics(tab).now, rows = historyItems(l, histMap).filter(x => !x.done || x.old || !shutNow.includes(x.topic));
      const nowMs = Date.now();
      const vids = rows.map(x => {
        const ts = histMap[x.key] || 0;
        const dStr = histDateLabel(ts, nowMs);
        const rStr = x.out || (x.jump && !x.done) ? '点开过' : x.done ? (vMode ? '看完了' : '听完了') : (vMode && x.site === 'web' ? '' : x.pos < 1 ? '刚打开' : '到 ' + clock(x.pos));
        return `<button type="button" class="r hist-r" data-h="go" data-k="${esc(x.key)}">` +
          `<span class="two2"><span class="ht">${esc(x.title)}</span><small>${esc(dStr)}，${esc(x.topic)}</small></span>` +
          `<small>${esc(rStr)}</small>` +
          `</button>`;
      });
      /* 「今天」里点掉的也在这儿，按时间插进去；在 App 里放过的上面已经有了 */
      const all = rows.map((x, i) => [histMap[x.key] || 0, vids[i]]), have = new Set(rows.map(x => x.id));
      const op = FEED ? opened() : {};
      if (FEED || (vMode && TODAY)) for (const x of Object.values(seen())) {
        if (FEED && x.past && !gone(x)) continue; // 今天滑过的还在清单里
        if (FEED && (x.zone || (x.type === '看' ? '视频' : x.type === '听' ? '播客' : '图文')) !== ZONE[tab]) continue;
        if (App.vid.linkKind(x.url) === 'in' && have.has(App.vid.linkId(x.url))) continue;
        all.push([x.at, linkTag(x, 'class="r hist-r" data-h="td"',
          `<span class="two2"><span class="ht">${esc(x.title)}</span><small>${esc(histDateLabel(x.at, nowMs))}，${esc(x.topic || '今天')}</small></span><small>${!FEED ? (x.lapsed ? '没点掉' : '点掉了') : x.want ? wantWord(x) : x.fin ? (x.media === '播客' ? '听完了' : '看完了') : x.read ? (x.media ? '点开过' : '看过') : !x.lapsed ? '收走的' : op[x.id] ? '点开过' : '没点开'}</small>`)]);
      }
      const listHtml = all.sort((a, b) => b[0] - a[0]).map(r => r[1]).join('');
      const g = shutNow, whole = listOf(tab);
      const sets = g.length ? `<div class="sh"><b>${vMode ? '看' : '听'}完的主题</b></div>` + g.map(t => `<button type="button" class="r" data-h="set" data-t="${esc(t)}"><span>${esc(t)}</span><small>${whole.filter(x => x.topic === t).length} ${vMode ? '条' : '集'}</small>${svg('chev')}</button>`).join('') : '';
      el.innerHTML = sets + `<div class="sh"><b>${vMode || words ? '看过的' : '听过的'}</b></div>${listHtml || (sets ? '<p class="msg">别的还没有。</p>' : '<p class="msg">还没有。</p>')}`;
      el.onclick = e => {
        const b = e.target.closest('[data-h]');
        if (!b) return;
        if (b.dataset.h === 'set') {
          sheet.closeAll(true);
          App.takeOver(true);
          topic = b.dataset.t; tidy = false;
          nav.replace(leaveTopicUI);
          return draw();
        }
        if (b.dataset.h === 'td') {
          noteOpen(b.dataset.id);
          if (b.tagName === 'A') return;
          const x = seen()[b.dataset.id];
          const stay = x && inside(x); // 要在 App 里开的，接着用弹层那一层返回；先退再开会被一起退掉
          sheet.closeAll(!!stay);
          if (x) openToday(x, !!stay);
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

  /* 启动：还有没看过的，先到第一个页签 */
  tabT.hidden = !TODAY;
  for (const [b, k] of [[tabT, 't'], [tabV, 'v'], [tabP, 'p']]) b.querySelector('span').textContent = NAMES[k];
  if (TODAY) { if (due()) tab = 't'; pullToday(); }
  App.ready4 = true;
  /* 线条画最后取，不挡着打开；取到了再补上，取不到就没有画 */
  { const s = document.createElement('script'); s.src = 'art-58.js?' + (document.scripts[0]?.src.split('?')[1] || ''); s.onload = () => App.changed(); document.head.append(s); }
  App.bootVid();
  App.boot();
  draw();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
})();
