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
  const barEl = $('bar'), pgEl = $('pg'), tabV = $('tab-v'), tabP = $('tab-p'), bootEl = $('boot'), miniEl = $('mini');

  /* 读取当前入口：从 3.0 升级保留 app-tab 与旧键不删，先显示首页；从未建 app-tab 时从旧 app-cur 只读迁移 */
  let tab = 'v', topic = '', tidy = false;
  if (!store.has('tab')) {
    tab = migrateState(store.get('cur', '')).tab;
    store.set('tab', tab);
  } else {
    tab = store.get('tab', 'v') === 'p' ? 'p' : 'v';
  }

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
    const fallbackKey = isV() ? store.get('curv', '') : (App.ep.last() || store.get('curp', ''));
    return continueItem(listOf(tab), hist.dump(), { fallbackKey });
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

  function draw() {
    if (bootEl && !bootEl.hidden) bootEl.hidden = true;
    const l = listOf(tab);
    updateTabs();
    if (topic) renderTopic(l);
    else renderHome(l);
    drawMini();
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
  });

  /* ---------- 底部两条路入口 ---------- */
  tabV.onclick = () => {
    if (tab === 'v') {
      if (topic) { leaveTopicUI(); nav.pop(1); }
      return;
    }
    if (topic) { topic = ''; tidy = false; nav.pop(1); }
    tab = 'v';
    store.set('tab', 'v');
    draw();
  };

  tabP.onclick = () => {
    if (tab === 'p') {
      if (topic) { leaveTopicUI(); nav.pop(1); }
      return;
    }
    if (topic) { topic = ''; tidy = false; nav.pop(1); }
    tab = 'p';
    store.set('tab', 'p');
    draw();
  };

  /* ---------- 「历史」弹层 ---------- */
  function openHistSheet() {
    sheet.open(el => {
      const vMode = isV();
      const l = listOf(tab, true);
      const histMap = hist.dump();
      const rows = historyItems(l, histMap);
      const nowMs = Date.now();
      const listHtml = rows.map(x => {
        const ts = histMap[x.key] || 0;
        const dStr = histDateLabel(ts, nowMs);
        const rStr = x.done ? (vMode ? '看完了' : '听完了') : (vMode && x.site === 'web' ? '' : x.pos < 1 ? '刚打开' : '到 ' + clock(x.pos));
        return `<button type="button" class="r hist-r" data-h="go" data-k="${esc(x.key)}">` +
          `<span class="two2"><span class="ht">${esc(x.title)}</span><small>${esc(dStr)}，${esc(x.topic)}</small></span>` +
          `<small>${esc(rStr)}</small>` +
          `</button>`;
      }).join('');
      el.innerHTML = `<div class="sh"><b>${vMode ? '看过的' : '听过的'}</b></div>${listHtml || '<p class="msg">还没有。</p>'}`;
      el.onclick = e => {
        const b = e.target.closest('[data-h="go"]');
        if (!b) return;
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

  /* 启动 */
  App.ready4 = true;
  App.bootVid();
  App.boot();
  draw();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
})();
