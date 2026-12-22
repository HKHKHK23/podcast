/* 队列：打开只有「现在这一条」。同一主题过完再到下一个主题，听完看完自动换下一条，跳过的留到下一轮。 */
'use strict';
(() => {
/* 纯函数：不碰页面和存储，Node 可直接 require 测 */
const USER_TOPIC = '自己加的';
function topicsOf(items) {
  return [...new Set(items.map(x => x.topic))].sort((a, b) => (a === USER_TOPIC) - (b === USER_TOPIC));
}

function pickNext(items, opts = {}) {
  const { topic, after = false, exclude = '' } = opts;
  const open = items.filter(x => !x.done);
  if (!open.length) return { item: null, skips: [] };
  const T = topicsOf(items);
  const main = T.filter(t => t !== USER_TOPIC), hasUser = T.includes(USER_TOPIC);
  const inUser = topic === USER_TOPIC;
  const mBase = !inUser && topic && main.includes(topic) ? main.indexOf(topic) : 0;
  let skips = (opts.skips || []).filter(k => open.some(x => x.key === k));

  if (after && T.length > 1) {
    const others = inUser
      ? [...main]
      : [...main.slice(1).map((_, i) => main[(mBase + 1 + i) % main.length]), ...(hasUser ? [USER_TOPIC] : [])];
    for (const t of others) {
      const x = open.find(y => y.topic === t && !skips.includes(y.key) && y.key !== exclude);
      if (x) return { item: x, skips };
    }
    if (others.some(t => open.some(y => y.topic === t))) {
      skips = [];
      for (const t of others) {
        const x = open.find(y => y.topic === t && (open.length === 1 || y.key !== exclude));
        if (x) return { item: x, skips };
      }
    }
  }

  /* 正常顺延：已经在「自己加的」里时照旧先过完它；否则先走完所有其他主题，最后才轮到「自己加的」 */
  const order = inUser
    ? [USER_TOPIC, ...main]
    : [...main.map((_, i) => main[(mBase + i) % main.length]), ...(hasUser ? [USER_TOPIC] : [])];
  for (const t of order) {
    const x = open.find(y => y.topic === t && !skips.includes(y.key) && y.key !== exclude);
    if (x) return { item: x, skips };
  }

  /* 整圈都跳过或只剩被排除的：清空跳过记录，从头重新来一轮，不死循环 */
  skips = [];
  for (const t of T) {
    const x = open.find(y => y.topic === t && (open.length === 1 || y.key !== exclude));
    if (x) return { item: x, skips };
  }
  return { item: open[0], skips };
}

function queueStep(items, state = {}, action = {}) {
  const cur = state.cur || '';
  let skips = [...(state.skips || [])];
  const current = items.find(x => x.key === cur) || null;

  if (action.type === 'pick') {
    const target = items.find(x => x.key === action.key);
    if (!target) return { cur, skips, item: current, autoPlay: false };
    skips = skips.filter(s => s !== target.key);
    return { cur: target.key, skips, item: target, autoPlay: false };
  }

  if (action.type === 'skip') {
    if (!current) return { cur, skips, item: null, autoPlay: false };
    if (!skips.includes(cur)) skips.push(cur);
    const r = pickNext(items, { topic: current.topic, skips, exclude: cur });
    const autoPlay = !!(action.playing && cur.startsWith('ep:') && r.item && r.item.key.startsWith('ep:'));
    return { cur: r.item ? r.item.key : '', skips: r.skips, item: r.item, autoPlay };
  }

  if (action.type === 'advance') {
    if (action.key !== cur) return { cur, skips, item: current, autoPlay: false };
    const topic = action.topic || (current && current.topic);
    const r = pickNext(items, { topic, skips });
    const autoPlay = !!(action.wantPlay && cur.startsWith('ep:') && r.item && r.item.key.startsWith('ep:'));
    return { cur: r.item ? r.item.key : '', skips: r.skips, item: r.item, autoPlay };
  }

  if (action.type === 'turn') {
    if (!current) return { cur, skips, item: null, autoPlay: false };
    const r = pickNext(items, { topic: current.topic, after: true, skips, exclude: cur });
    return { cur: r.item ? r.item.key : '', skips: r.skips, item: r.item, autoPlay: false };
  }

  if (action.type === 'removed') {
    skips = skips.filter(s => s !== action.key);
    if (action.key !== cur) return { cur, skips, item: current, autoPlay: false };
    const r = pickNext(items, { topic: action.topic, skips });
    return { cur: r.item ? r.item.key : '', skips: r.skips, item: r.item, autoPlay: false };
  }

  if (action.type === 'init') {
    if (current) return { cur, skips, item: current, autoPlay: false };
    if (!items.length) return { cur: '', skips: [], item: null, autoPlay: false };
    const last = !cur && action.lastKey && items.find(y => y.key === action.lastKey && !y.done);
    if (last) return { cur: last.key, skips, item: last, autoPlay: false };
    const r = pickNext(items, { topic: action.fallbackTopic, skips });
    return { cur: r.item ? r.item.key : '', skips: r.skips, item: r.item, autoPlay: false };
  }

  return { cur, skips, item: current, autoPlay: false };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { topicsOf, pickNext, queueStep };
  return;
}
if (typeof App === 'undefined' || !App.ep || !App.vid) return;

/* 页面连接 */
const $ = id => document.getElementById(id), store = App.store;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TICK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-label="做完了"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>', RING = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="7.5"/></svg>';
let cur = store.get('cur', ''), skips = store.get('skips', []), busy = false, html = '';
const all = () => [...App.ep.list(), ...App.vid.list()];
const keep = () => { store.set('cur', cur); store.set('skips', skips); };

function set(x, play) {
  cur = x ? x.key : ''; keep(); busy = true;
  if (cur.startsWith('ep:')) App.ep.show(cur.slice(3), play);
  App.vid.show(); busy = false; draw();
}

App.isCur = k => k === cur;
Object.defineProperty(App, 'cur', { get: () => cur });

App.pick = k => {
  const r = queueStep(all(), { cur, skips }, { type: 'pick', key: k });
  if (!r.item) return;
  skips = r.skips;
  set(r.item, false);
};

/* 做完一条：只有它正是眼前这条才换；播客接播客时直接往下播 */
App.advance = (k, play) => {
  if (k !== cur) return draw();
  const r = queueStep(all(), { cur, skips }, { type: 'advance', key: k, wantPlay: play });
  skips = r.skips;
  set(r.item, r.autoPlay);
  scrollTo(0, 0);
};

App.skip = () => {
  const l = all(), on = cur.startsWith('ep:') && App.ep.playing();
  const r = queueStep(l, { cur, skips }, { type: 'skip', playing: on });
  if (!r.item && !cur) return;
  skips = r.skips;
  if (on && !r.autoPlay) App.pauseAudio();
  set(r.item, r.autoPlay);
  scrollTo(0, 0);
};

App.onRemoved = (k, topic) => {
  const wasCur = k === cur;
  const r = queueStep(all(), { cur, skips }, { type: 'removed', key: k, topic });
  skips = r.skips;
  if (wasCur) { set(r.item, false); return true; }
  keep();
  return false;
};

App.changed = () => { if (!busy) draw(); };

function renderListDom(l, T) {
  const t = T.map(topic => {
    const g = l.filter(y => y.topic === topic), d = g.filter(y => y.done).length;
    return `<h2 class="grp">${esc(topic)}<span>${d ? `过了 ${d} 条，` : ''}共 ${g.length} 条</span></h2>` +
      g.map(y => `<div class="item${y.key === cur ? ' on' : ''}${y.done ? ' done' : ''}" data-k="${esc(y.key)}">${y.done ? TICK : RING}<button data-a="go"><b>${esc(y.title)}</b><small>${esc(y.note)}</small></button>${y.key.startsWith('vid:') ? '<button class="text" data-a="out">移出</button>' : ''}</div>`).join('');
  }).join('');
  if (t !== html) $('list').innerHTML = html = t;
}

function showBanner(title, sub) {
  $('listen').hidden = true; $('watch').hidden = true; $('strip').hidden = true; $('after').hidden = true;
  $('done-t').textContent = title; $('done-s').textContent = sub; $('done').hidden = false;
}

function draw() {
  const l = all(), T = topicsOf(l);
  renderListDom(l, T);
  const x = l.find(y => y.key === cur);
  if (!x) {
    if (!App.ep.ready()) return showBanner('正在取节目…', '马上就好，也可以先展开下面全部清单自己选一条。');
    if (!l.length) return showBanner('清单里还没有内容', '联网后重试，或在下面加一条视频链接。');
    if (l.every(y => y.done)) return showBanner('全部过完了', '想重听或重看，从下面的全部清单里点一条就行。');
    const r = queueStep(l, { cur, skips }, { type: 'init', lastKey: App.ep.last() });
    skips = r.skips;
    return set(r.item, false);
  }
  $('done').hidden = true;
  const ear = cur.startsWith('ep:');
  $('listen').hidden = !ear; $('watch').hidden = ear; $('strip').className = ear ? 'ear' : ''; $('strip').hidden = false;
  if (ear) App.ep.show(cur.slice(3));
  const g = l.filter(y => y.topic === x.topic), left = l.filter(y => !y.done);
  $('where').innerHTML = `<b>${esc(x.topic)}</b> 第 ${g.indexOf(x) + 1} 条，共 ${g.length} 条`;
  $('steps').innerHTML = g.map(y => `<i class="${y === x ? 'c' : y.done ? 'd' : ''}"></i>`).join('');
  $('turn').hidden = !left.some(y => y.topic !== x.topic);
  const canSkip = left.length > 1 && !x.done;
  for (const b of document.querySelectorAll('[data-skip]')) b.hidden = !canSkip;
  const nx = left.some(y => y.key !== cur) ? pickNext(l, { topic: x.topic, skips: [...skips, cur], exclude: cur }).item : null;
  $('after').hidden = false;
  $('after').innerHTML = nx && nx.key !== cur ? `接下来 <b>${esc(nx.title)}</b>` : left.length ? '这是最后一条了' : '全部过完了，想重看就从清单里点。';
}

$('list').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  const k = b.closest('.item').dataset.k;
  if (b.dataset.a === 'out') return App.vid.remove(k.slice(4));
  App.pick(k); scrollTo({ top: 0, behavior: 'smooth' });
};
$('turn').onclick = () => {
  const r = queueStep(all(), { cur, skips }, { type: 'turn' });
  if (!r.item) return;
  skips = r.skips;
  set(r.item, false);
};
document.querySelector('[data-skip]').onclick = App.skip;

App.bootVid(); App.boot();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
})();
