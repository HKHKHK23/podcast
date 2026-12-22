/* 两边共用的：存储、分层返回、弹层、提示（不盖按钮）、样式常量。
   新 App 用自己的键（app- 开头），旧播客页和旧片单页的数据只读不改，换回去也不会少东西。 */
'use strict';
const App = (() => {
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem('app-' + k)) ?? d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('app-' + k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    has(k) { try { return localStorage.getItem('app-' + k) !== null; } catch (e) { return false; } },
    old(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  };

  /* 分层返回栈：横屏、弹层、全屏页逐层关闭，不离开网页 */
  const navStack = [];
  let skipPop = 0;
  if (history.state && history.state.deep) history.replaceState(null, '');
  const nav = {
    push(fn) {
      navStack.push(fn);
      history.pushState({ deep: navStack.length }, '');
    },
    pop(n = 1) {
      const k = Math.min(n, navStack.length);
      if (!k) return;
      navStack.splice(navStack.length - k, k);
      skipPop++;
      history.go(-k);
    },
    replace(fn) {
      if (!navStack.length) return nav.push(fn);
      navStack[navStack.length - 1] = fn;
    },
    depth: () => navStack.length
  };
  addEventListener('popstate', () => {
    if (skipPop > 0) { skipPop--; return; }
    const f = navStack.pop();
    if (f) f();
  });

  /* 公共小工具 */
  const COL = { '审美': ['#c63a22', '#fff'], 'AI 前沿': ['#1d4fd8', '#fff'], 'AI 基础': ['#f0b429', '#1c1607'], '自己加的': ['#44464d', '#fff'] };
  const IC = {
    chev: 'M9 6l6 6-6 6',
    tick: 'M5 12.5l4.5 4.5L19 7.5',
    no: 'M6.5 6.5l11 11M17.5 6.5l-11 11',
    play: 'M7 4.5v15l12.5-7.5z',
    pause: 'M6 4.5h4.2v15H6zM13.8 4.5H18v15h-4.2z'
  };
  const col = t => { const c = COL[t] || COL['自己加的']; return `--c:${c[0]};--t:${c[1]}`; };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const svg = n => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${IC[n]}"/></svg>`;
  const fil = n => `<svg class="f" viewBox="0 0 24 24" aria-hidden="true"><path d="${IC[n]}"/></svg>`;
  const mmss = t => { t = Math.max(0, Math.floor(t || 0)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
  const lg = s => s >= 3600 ? Math.floor(s / 3600) + ' 小时 ' + Math.round(s % 3600 / 60) + ' 分钟' : Math.max(1, Math.round(s / 60)) + ' 分钟';

  /* 底部弹层栈（支持「全部」→「设置」→ 二级设置，返回键一层一层关） */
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

  /* 全屏页切换：打开前先取消首页滑屏计时器，再隐藏首页，避免 0 宽度误判 */
  const homeEl = document.getElementById('home'), fullEl = document.getElementById('full');
  let fullMode = '';
  function setFull(mode, ...nodes) {
    fullMode = mode || '';
    if (!fullMode) {
      fullEl.hidden = true;
      fullEl.className = 'full';
      fullEl.replaceChildren();
      homeEl.hidden = false;
      if (App.syncDeck) App.syncDeck();
      placeToast();
      return;
    }
    if (App.cancelDeckTimers) App.cancelDeckTimers();
    homeEl.hidden = true;
    fullEl.className = 'full ' + fullMode + '-full';
    fullEl.replaceChildren(...nodes.filter(Boolean));
    fullEl.hidden = false;
    placeToast();
  }

  /* 提示条：动态定位在标题栏下方/海报上沿，弹层开着时在顶部安全区下方，横屏首页在左海报列，绝不盖按钮 */
  const toastBox = document.getElementById('toast');
  let toastTimer;
  function placeToast() {
    if (toastBox.hidden) return;
    const inSheet = sheets.length > 0;
    const homeLand = !inSheet && !fullMode && innerHeight < 480;
    toastBox.classList.toggle('in-sheet', inSheet);
    toastBox.classList.toggle('home-land', homeLand);
    if (inSheet) {
      toastBox.style.top = '';
      return;
    }
    let topPx = 60;
    if (fullMode) {
      const seg = fullEl.querySelector('#reader-seg:not([hidden])');
      const hd = fullEl.querySelector('.hd');
      const ref = seg || hd;
      if (ref) topPx = Math.ceil(ref.getBoundingClientRect().bottom) + 8;
    } else {
      const hd = document.getElementById('hd-btn');
      if (hd) topPx = Math.ceil(hd.getBoundingClientRect().bottom) + 8;
    }
    toastBox.style.top = topPx + 'px';
  }
  addEventListener('resize', placeToast, { passive: true });

  function toast(text, label, fn) {
    clearTimeout(toastTimer);
    const s = document.createElement('span'); s.textContent = text;
    if (label) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = label;
      b.onclick = () => { toastBox.hidden = true; fn(); };
      toastBox.replaceChildren(s, b);
    } else toastBox.replaceChildren(s);
    toastBox.hidden = false;
    placeToast();
    toastTimer = setTimeout(() => { toastBox.hidden = true; }, label ? 8000 : 4000);
  }

  return {
    store, nav, sheet, toast, setFull,
    fullMode: () => fullMode,
    col, esc, svg, fil, mmss, lg,
    changed() {}, onRemoved() {}, syncDeck() {}, settleDeck() {}, cancelDeckTimers() {}
  };
})();
