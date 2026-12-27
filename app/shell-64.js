/* 两边共用的：存储、历史时间、分层返回、弹层、提示（不盖按钮）、样式常量。
   新 App 用自己的键（app- 开头），旧播客页和旧片单页的数据只读不改，换回去也不会少东西。 */
'use strict';
const App = (() => {
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem('app-' + k)) ?? d; } catch (e) { return d; } },
    set(k, v) {
      const put = () => { try { localStorage.setItem('app-' + k, JSON.stringify(v)); return true; } catch (e) { return false; } };
      if (put()) return true;
      while (store.room?.(k)) if (put()) return true;
      store.full?.(k); return false;
    },
    /* 存满时：room 先腾地方，腾出来了返回 true；还是不行，full 告诉使用者。两个都由 queue 给 */
    room: null, full: null,
    has(k) { try { return localStorage.getItem('app-' + k) !== null; } catch (e) { return false; } },
    old(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  };

  /* 打开历史：app-hist，格式 { 条目键: 毫秒时间 }，播放页一打开就写 */
  let histData = {}, lastHistRaw = null;
  function pullHist() {
    let raw = null;
    try { raw = localStorage.getItem('app-hist'); } catch (e) { return; }
    if (raw === lastHistRaw) return;
    lastHistRaw = raw;
    const clean = {};
    try {
      const parsed = JSON.parse(raw || '{}');
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof k === 'string' && Number.isFinite(+v) && +v > 0) clean[k] = +v;
        }
      }
    } catch (e) {}
    histData = clean;
  }
  function saveHist() {
    try { const raw = JSON.stringify(histData); localStorage.setItem('app-hist', raw); lastHistRaw = raw; } catch (e) {}
  }
  pullHist();
  /* 从主屏幕图标打开时，请系统别自动清掉进度和存好的声音 */
  if (navigator.standalone || matchMedia('(display-mode: standalone)').matches) navigator.storage?.persist?.().catch(() => {});
  addEventListener('storage', e => { if (e.key === 'app-hist') { pullHist(); App.changed(); } });

  const hist = {
    get(k) { pullHist(); return histData[k] || 0; },
    touch(k) {
      if (!k) return;
      pullHist();
      histData[k] = Date.now();
      saveHist();
    },
    set(k, v) {
      if (!k) return;
      pullHist();
      if (Number.isFinite(+v) && +v > 0) histData[k] = +v;
      else delete histData[k];
      saveHist();
    },
    dump() { pullHist(); return { ...histData }; },
    merge(o) {
      if (!o || typeof o !== 'object') return 0;
      pullHist();
      let n = 0;
      for (const [k, v] of Object.entries(o)) {
        if (typeof k !== 'string' || (!k.startsWith('vid:') && !k.startsWith('ep:'))) continue;
        const ts = +v;
        if (!Number.isFinite(ts) || ts <= 0) continue;
        if (ts > (histData[k] || 0)) { histData[k] = ts; n++; }
      }
      if (n) saveHist();
      return n;
    }
  };

  /* 分层返回栈：横屏 → 播放页 → 主题页 → 首页，弹层开着先关弹层，不离开网页 */
  const navStack = [];
  /* 刷新后浏览器里还留着上次的几层，先退回最底层，免得以后要多按几次没反应的返回 */
  if (history.state && history.state.deep) history.go(-history.state.deep);
  const nav = {
    push(fn) {
      navStack.push(fn);
      history.pushState({ deep: navStack.length }, '');
    },
    pop(n = 1) {
      const k = Math.min(n, navStack.length);
      if (!k) return;
      navStack.splice(navStack.length - k, k);
      history.go(-k);
    },
    replace(fn) {
      if (!navStack.length) return nav.push(fn);
      navStack[navStack.length - 1] = fn;
    },
    unwindTo(keepDepth, topFn) {
      if (keepDepth <= 0) {
        if (navStack.length) nav.pop(navStack.length);
        return;
      }
      if (navStack.length < keepDepth) {
        while (navStack.length < keepDepth - 1) nav.push(() => {});
        return nav.push(topFn);
      }
      const extra = navStack.length - keepDepth;
      navStack[keepDepth - 1] = topFn;
      if (extra > 0) nav.pop(extra);
    },
    /* 界面先一层层关掉，历史一次退到位 */
    shut(n) {
      const k = Math.min(n, navStack.length);
      if (k <= 0) return;
      const l = navStack.splice(navStack.length - k, k);
      history.go(-k);
      while (l.length) l.pop()();
    },
    swap(fn) { const old = navStack.pop(); navStack.push(fn); return old || (() => {}); },
    depth: () => navStack.length
  };
  /* 以浏览器当前停在第几层为准，把多出来的层关掉；页面上的返回按钮先关界面再退历史，不等这里 */
  addEventListener('popstate', () => {
    const deep = history.state && history.state.deep || 0;
    while (navStack.length > deep) navStack.pop()();
  });

  /* 公共小工具 */
  /* 名字、时区、主题都在 config.js；没取到时用这里的 */
  const CONF = (typeof window === 'object' && window.CONF) || {}, TOPICS = Array.isArray(CONF.topics) ? CONF.topics.filter(t => t && t.name) : [];
  const conf = { name: String(CONF.name || '信息源输入'), tz: 'Europe/London', daily: !!CONF.daily, topics: TOPICS.map(t => t.name), art: t => topicOf(t)?.art ?? t };
  { const f = CONF.feedback; if (f && f.url && (!f.host || f.host === location.hostname)) conf.feedback = { url: f.url, field: f.field }; } // 写了 host 就只有那个网址下的才交：别人复制去的、本机打开的都不交
  try { new Intl.DateTimeFormat('en', { timeZone: CONF.tz }); conf.tz = CONF.tz || conf.tz; } catch (e) {}
  const topicOf = t => TOPICS.find(x => x.name === t);
  /* 底色浅就用深字 */
  const inkOn = c => { const [r, g, b] = [1, 3, 5].map(i => { const v = parseInt(c.slice(i, i + 2), 16) / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b > .3 ? '#1c1607' : '#fff'; };
  const IC = {
    chev: 'M9 6l6 6-6 6',
    back: 'M15 6l-6 6 6 6',
    read: 'M6 6h12M6 10.5h12M6 15h12M6 19.5h7',
    tick: 'M5 12.5l4.5 4.5L19 7.5',
    no: 'M6.5 6.5l11 11M17.5 6.5l-11 11',
    big: 'M4 9V4.5h5M20 9V4.5h-5M4 15v4.5h5M20 15v4.5h-5',
    small: 'M9 4.5V9H4M15 4.5V9h5M9 19.5V15H4M15 19.5V15h5',
    play: 'M7 4.5v15l12.5-7.5z',
    pause: 'M6 4.5h4.2v15H6zM13.8 4.5H18v15h-4.2z'
  };
  const col = t => { const c = topicOf(t)?.color || (t === '太空' ? '#14304f' : ''), k = /^#[0-9a-f]{6}$/i.test(c || '') ? c : '#44464d'; return `--c:${k};--t:${inkOn(k)}`; };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const svg = n => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${IC[n]}"/></svg>`;
  const fil = n => `<svg class="f" viewBox="0 0 24 24" aria-hidden="true"><path d="${IC[n]}"/></svg>`;
  const mmss = t => { t = Math.max(0, Math.floor(t || 0)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
  const clock = s => {
    s = Math.max(0, Math.floor(s || 0));
    const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0');
    return h ? h + ':' + String(m).padStart(2, '0') + ':' + x : m + ':' + x;
  };
  /* 片段加起来多长：不到 10 分钟的写到秒 */
  const span = s => { s = Math.round(s); return s >= 3600 ? Math.floor(s / 3600) + ' 小时 ' + Math.floor(s % 3600 / 60) + ' 分' : s >= 600 || s % 60 === 0 ? Math.round(s / 60) + ' 分钟' : (s > 60 ? Math.floor(s / 60) + ' 分 ' : '') + s % 60 + ' 秒'; };
  /* 值得看、值得听的片段：[[开始秒, 结束秒, 讲什么], …]，1 到 4 段，从小到大，不重叠。写错的整份不要，照旧整条放 */
  function cleanSegs(l, dur) {
    if (!Array.isArray(l) || !l.length || l.length > 4) return [];
    const out = l.map(s => Array.isArray(s) ? [+s[0], dur > 0 ? Math.min(+s[1], dur) : +s[1], typeof s[2] === 'string' ? s[2].trim().slice(0, 60) : ''] : []);
    return out.every((s, i) => s[0] >= 0 && s[1] > s[0] && (!i || s[0] >= out[i - 1][1])) ? out : [];
  }
  const segSum = l => l.reduce((a, s) => a + s[1] - s[0], 0);
  const segAt = (l, t) => l.findIndex(s => t >= s[0] - .3 && t < s[1]);
  /* 播放页上的几段：名字、时长、正在哪一段，点哪段放哪段；最后一行是放完整的 */
  function segRows(l, on, all, w) {
    return `<div class="sgs" role="group" aria-label="值得${w}的片段">` + l.map((s, i) =>
      `<button type="button" class="r" data-s="${i}"${i === on ? ' aria-current="true"' : ''}><em>${i + 1}</em><span>${esc(s[2] || '第 ' + (i + 1) + ' 段')}</span><small>${span(s[1] - s[0])}</small></button>`).join('') +
      `<button type="button" class="r al" data-s="all"${all ? ' aria-current="true"' : ''}><span>${all ? '正在' + w + '完整的，点上面的回到片段' : w === '听' ? '听完整一集' : '看完整的'}</span></button></div>`;
  }
  const lg = s => s >= 3600 ? Math.floor(s / 3600) + ' 小时 ' + Math.round(s % 3600 / 60) + ' 分钟' : Math.max(1, Math.round(s / 60)) + ' 分钟';

  /* 底部弹层栈（支持「更多」→「设置」→ 二级设置，返回键一层一层关） */
  const veil = document.getElementById('veil'), sheetEl = document.getElementById('sheet');
  const sheets = [];
  function drawSheet() {
    sheetEl.onclick = null;
    if (!sheets.length) { veil.hidden = true; sheetEl.replaceChildren(); placeToast(); return; }
    veil.hidden = false;
    const top = sheets[sheets.length - 1];
    sheetEl.scrollTop = 0;
    top.render(sheetEl);
    placeToast();
  }
  const sheet = {
    open(render, opts = {}) {
      const entry = { render, name: opts.name || '', onClose: opts.onClose };
      if (opts.replace && sheets.length) {
        const old = sheets.pop();
        if (old.onClose) old.onClose();
        sheets.push(entry);
        nav.replace(() => { const x = sheets.pop(); if (x && x.onClose) x.onClose(); drawSheet(); });
      } else {
        sheets.push(entry);
        nav.push(() => { const x = sheets.pop(); if (x && x.onClose) x.onClose(); drawSheet(); });
      }
      drawSheet();
    },
    close() {
      if (!sheets.length) return;
      const x = sheets.pop();
      if (x && x.onClose) x.onClose();
      nav.pop(1);
      drawSheet();
    },
    closeAll(noNav) {
      if (!sheets.length) return;
      const n = sheets.length;
      while (sheets.length) { const x = sheets.pop(); if (x && x.onClose) x.onClose(); }
      if (!noNav) nav.pop(n);
      drawSheet();
    },
    refresh() {
      if (!sheets.length) return;
      const sc = sheetEl.scrollTop;
      sheetEl.onclick = null;
      sheets[sheets.length - 1].render(sheetEl);
      sheetEl.scrollTop = sc;
      placeToast();
    },
    topName: () => sheets.length ? sheets[sheets.length - 1].name : '',
    isOpen: () => sheets.length > 0,
    depth: () => sheets.length
  };
  veil.addEventListener('click', e => { if (e.target === veil) sheet.closeAll(); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && sheets.length) sheet.close(); });

  /* 全屏页切换：视频播放页、播客播放页、文稿/题目页、上限提醒 */
  const homeEl = document.getElementById('home'), fullEl = document.getElementById('full');
  let fullMode = '', tapped = null, shut = null, fullAt = 0;
  /* 够宽时分两栏：左边一直是清单，右边是打开的那一条。左边点了别的，右边直接换 */
  const two = matchMedia('(min-width:1000px) and (min-height:600px)');
  function behind() {
    homeEl.hidden = !!fullMode && fullMode !== 'ear' && !two.matches;
    homeEl.inert = fullMode === 'ear' && !two.matches;
  }
  two.addEventListener('change', () => { behind(); placeToast(); App.changed(); });
  /* 右边开着的那一条占了几层返回 */
  const fullLayers = () => fullMode ? Math.max(0, nav.depth() - fullAt + 1) : 0;
  /* 要开新的一条之前：右边开着的先收掉，它那层返回留给新的一条用 */
  function takeOver(replaceNav) {
    const n = fullLayers();
    if (!n) return !!replaceNav;
    nav.shut(n - 1);
    const top = nav.swap(() => {});
    top();
    return true;
  }
  /* 播客播放块上连点两下「返回」时，第二下会落在底下清单的同一处：收起后 0.7 秒内、同一位置的点按不算，点别处照常 */
  fullEl.addEventListener('click', e => { if (e.clientX || e.clientY) tapped = { x: e.clientX, y: e.clientY, t: Date.now() }; }, true);
  homeEl.addEventListener('click', e => {
    if (shut && Date.now() - shut.t < 700 && Math.hypot(e.clientX - shut.x, e.clientY - shut.y) < 40) { e.stopPropagation(); e.preventDefault(); }
  }, true);
  function setFull(mode, ...nodes) {
    const was = fullMode;
    fullMode = mode || '';
    if (!fullMode) {
      if (!fullEl.hidden) shut = was === 'ear' && tapped && Date.now() - tapped.t < 100 ? tapped : null;
      fullEl.hidden = true;
      fullEl.className = 'full';
      fullEl.replaceChildren();
      behind();
      placeToast();
      return;
    }
    if (!was) fullAt = nav.depth();
    /* 播客播放条只占底部一块，后面的主题和清单留着看得见但点不到 */
    behind();
    fullEl.className = 'full ' + fullMode + '-full';
    fullEl.replaceChildren(...nodes.filter(Boolean));
    fullEl.hidden = false;
    placeToast();
  }

  /* 提示条：绝不盖住任何可见按钮。
     弹层开着时在顶部安全区下方；首页/主题页/文稿页通过给内容区加顶距避开；播放页在视频帧或海报上沿。 */
  const toastBox = document.getElementById('toast');
  let toastTimer;
  function clearToastPad() {
    homeEl.classList.remove('has-toast');
    fullEl.classList.remove('has-toast');
  }
  function placeToast() {
    clearToastPad();
    if (toastBox.hidden) return;
    const inSheet = sheets.length > 0;
    toastBox.classList.toggle('in-sheet', inSheet);
    if (inSheet) {
      toastBox.style.top = '';
      return;
    }
    let topPx = 64;
    if (fullMode && !two.matches) {
      const seg = fullEl.querySelector('#reader-seg:not([hidden])');
      const bar = fullEl.querySelector('.bar, .hd');
      const ref = seg || bar;
      if (ref) topPx = Math.ceil(ref.getBoundingClientRect().bottom) + 8;
      else if (fullMode === 'ear') topPx = Math.max(8, Math.floor(fullEl.querySelector('.full-in').getBoundingClientRect().top) - 60);
      if (fullMode === 'reader') fullEl.classList.add('has-toast');
    } else if (homeEl.hasAttribute('data-low')) {
      /* 一条条划掉时，提示放底部，上面的不跳动 */
      const low = [document.getElementById('mini'), document.getElementById('tabs')].find(e => !e.hidden);
      topPx = Math.floor(low.getBoundingClientRect().top) - 58;
      homeEl.classList.add('has-toast');
    } else {
      const bar = document.getElementById('bar');
      if (bar) topPx = Math.ceil(bar.getBoundingClientRect().bottom) + 8;
      homeEl.classList.add('has-toast');
    }
    toastBox.style.top = topPx + 'px';
  }
  addEventListener('resize', placeToast, { passive: true });

  function hideToast() {
    toastBox.hidden = true;
    clearToastPad();
  }

  function toast(text, label, fn, ms) {
    clearTimeout(toastTimer);
    const s = document.createElement('span'); s.textContent = text;
    if (Array.isArray(label)) { /* 几个字的选项排一行：[字, 点了做什么, 是不是已选] */
      toastBox.replaceChildren(s, ...label.map(([t, f, on]) => {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = t;
        if (on !== undefined) b.setAttribute('aria-pressed', !!on);
        b.onclick = () => { hideToast(); f(); };
        return b;
      }));
    } else if (label) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = label;
      b.onclick = () => { hideToast(); fn(); };
      toastBox.replaceChildren(s, b);
    } else toastBox.replaceChildren(s);
    toastBox.hidden = false;
    placeToast();
    toastTimer = setTimeout(hideToast, ms || (label ? 8000 : 4000));
  }

  document.title = conf.name;
  return {
    conf, store, hist, nav, sheet, toast, toasting: () => !toastBox.hidden, placeToast, setFull,
    fullMode: () => fullMode, two: () => two.matches, fullLayers, takeOver,
    span, cleanSegs, segSum, segAt, segRows,
    col, esc, svg, fil, mmss, clock, lg,
    changed() {}, onVideoRemoved() {}
  };
})();
