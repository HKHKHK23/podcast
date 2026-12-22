/* 两边共用的：存储、返回。
   新 App 用自己的键（app- 开头），旧播客页和旧片单页的数据只读不改，换回去也不会少东西。 */
'use strict';
const App = (() => {
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem('app-' + k)) ?? d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('app-' + k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    old(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } } };
  /* 返回键、左滑、页面上的返回按钮走同一条路。同时只有一层 */
  let close = null, skip = 0;
  if (history.state && history.state.deep) history.replaceState(null, '');
  const nav = {
    enter(fn) { if (!close) history.pushState({ deep: 1 }, ''); close = fn; },
    leave() { if (!close) return; close = null; skip++; history.back(); } };
  addEventListener('popstate', () => { if (skip) { skip--; return; } const f = close; close = null; if (f) f(); });

  const foot = document.getElementById('foot'), toastBox = document.getElementById('toast');
  let toastTimer;
  function toast(text, label, fn) {
    clearTimeout(toastTimer);
    const s = document.createElement('span'); s.textContent = text;
    if (label) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = label;
      b.onclick = () => { toastBox.hidden = true; fn(); };
      toastBox.replaceChildren(s, b);
    } else toastBox.replaceChildren(s);
    toastBox.hidden = false;
    toastTimer = setTimeout(() => { toastBox.hidden = true; }, label ? 8000 : 4000);
  }
  new ResizeObserver(() => { document.documentElement.style.setProperty('--foot', foot.offsetHeight + 'px'); }).observe(foot);
  return { store, nav, toast, changed() {}, onRemoved() {} };
})();
