/* 两边共用的：存储、页签、返回。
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

  const tabs = document.getElementById('tabs'), at = {}, onTab = [];
  let tab = '';
  function go(name) {
    if (tab === name) { scrollTo({ top: 0, behavior: 'smooth' }); return; }
    at[tab] = scrollY; tab = name; store.set('tab', name);
    for (const id of ['listen', 'watch']) document.getElementById(id).hidden = id !== name;
    for (const b of tabs.children) b.setAttribute('aria-selected', b.dataset.tab === name);
    scrollTo(0, at[name] || 0); onTab.forEach(f => f(name));
  }
  tabs.onclick = e => { const b = e.target.closest('button'); if (!b) return; if (!document.getElementById('page').hidden) document.getElementById('close').click(); go(b.dataset.tab); };
  const foot = document.getElementById('foot');
  new ResizeObserver(() => { if (foot.offsetHeight) document.documentElement.style.setProperty('--foot', foot.offsetHeight + 'px'); }).observe(foot);
  return { store, nav, go, onTab, get tab() { return tab; }, start() { go(store.get('tab', 'listen') === 'watch' ? 'watch' : 'listen'); } };
})();
