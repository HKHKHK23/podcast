// 用法：node app/queue.test.js
'use strict';
const assert = require('assert');
const {
  kindOf, topicsOf, laneItems, pickNext, migrateState,
  continueItem, nextOfTopic, historyItems, histDateLabel, mergeHist, nextPodcast
} = require('./queue-41.js');

let passed = 0, failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log('PASS ' + name);
    passed++;
  } catch (e) {
    console.log('FAIL ' + name + ' -> ' + e.message);
    failed++;
  }
}

const mk = (key, topic, opts = {}) => ({
  key, topic, done: false, pos: 0, opened: false, hasNotes: false, hasActivity: false, ...opts
});

test('1. 两条路隔离：视频路只含视频、播客路只含播客，且按主题归组、自己加的排最后', () => {
  const items = [
    mk('vid:u1', '自己加的'),
    mk('ep:1', 'AI 基础'),
    mk('vid:1', '审美'),
    mk('ep:2', 'AI 基础'),
    mk('vid:2', 'AI 前沿'),
    mk('vid:3', '审美'),
  ];
  assert.strictEqual(kindOf('vid:1'), 'v');
  assert.strictEqual(kindOf('ep:1'), 'p');
  assert.deepStrictEqual(laneItems(items, 'v').map(x => x.key), ['vid:1', 'vid:3', 'vid:2', 'vid:u1']);
  assert.deepStrictEqual(laneItems(items, 'p').map(x => x.key), ['ep:1', 'ep:2']);
  assert.deepStrictEqual(topicsOf(laneItems(items, 'v')), ['审美', 'AI 前沿', '自己加的']);
});

test('2. 首次从 2.1 升级：旧 app-cur 按类别决定初始 tab；无旧键默认 v', () => {
  assert.deepStrictEqual(migrateState('vid:bili:BV1:1'), { tab: 'v' });
  assert.deepStrictEqual(migrateState('ep:ai-02-ai-map'), { tab: 'p' });
  assert.deepStrictEqual(migrateState(''), { tab: 'v' });
});

test('3. 第 2 步 接着看/接着听卡：取本类最近打开、有进度、没看完的条目；无则不显示', () => {
  const items = [
    mk('vid:1', '审美', { pos: 120 }),
    mk('vid:2', '审美', { pos: 60, done: true }),
    mk('vid:3', 'AI 前沿', { pos: 30 }),
    mk('vid:4', 'AI 前沿', { pos: 0 }),
  ];
  assert.strictEqual(continueItem(items, { 'vid:1': 1000, 'vid:2': 3000, 'vid:3': 2000 }).key, 'vid:3');
  assert.strictEqual(continueItem(items, { 'vid:1': 5000, 'vid:3': 2000 }).key, 'vid:1');
  // 全部无进度或已看完 -> null
  const none = [mk('vid:1', '审美', { done: true }), mk('vid:2', '审美', { pos: 0 })];
  assert.strictEqual(continueItem(none, { 'vid:1': 1000 }), null);
  // 正在播的播客优先出现在接着听卡（即使进度刚起步）
  const eps = [mk('ep:1', 'AI 基础', { pos: 200 }), mk('ep:2', 'AI 基础', { pos: 0.4 })];
  assert.strictEqual(continueItem(eps, { 'ep:1': 1000 }, { playingKey: 'ep:2' }).key, 'ep:2');
  // 3.0 升级无 app-hist 时间时，用 fallbackKey 兜底
  const up = [mk('vid:1', '审美', { pos: 50 }), mk('vid:2', '审美', { pos: 80 })];
  assert.strictEqual(continueItem(up, {}, { fallbackKey: 'vid:2' }).key, 'vid:2');
});

test('4. 第 3 步 主题大卡：先取本主题最近看过未看完的，没有就取第一条没看的，全看完返回 null', () => {
  const items = [
    mk('vid:1', '审美', { done: true }),
    mk('vid:2', '审美', { pos: 0 }),
    mk('vid:3', '审美', { pos: 95 }),
    mk('vid:4', '审美', { pos: 40 }),
    mk('vid:5', 'AI 前沿', { pos: 200 }),
  ];
  assert.strictEqual(nextOfTopic(items, '审美', { 'vid:3': 1000, 'vid:4': 2000 }).key, 'vid:4');
  // 本主题均无进度时取第一条未看的
  const fresh = [mk('vid:1', '审美', { done: true }), mk('vid:2', '审美'), mk('vid:3', '审美')];
  assert.strictEqual(nextOfTopic(fresh, '审美', {}).key, 'vid:2');
  // 全看完返回 null
  const allDone = [mk('vid:1', '审美', { done: true }), mk('vid:2', '审美', { done: true })];
  assert.strictEqual(nextOfTopic(allDone, '审美', {}), null);
});

test('5. 第 6 步 播客听完自动推下一集：本主题下一集 -> 本主题前面未听 -> 下一主题 -> 全听完停且不跨到视频', () => {
  const items = [
    mk('ep:1', 'AI 基础', { done: false }),
    mk('ep:2', 'AI 基础', { done: true }),
    mk('ep:3', 'AI 基础', { done: false }),
    mk('ep:4', '第二辑', { done: false }),
    mk('vid:1', '审美', { done: false }),
  ];
  assert.strictEqual(nextPodcast(items, 'ep:2').key, 'ep:3');
  items[2].done = true;
  assert.strictEqual(nextPodcast(items, 'ep:3').key, 'ep:1');
  items[0].done = true;
  assert.strictEqual(nextPodcast(items, 'ep:1').key, 'ep:4');
  items[3].done = true;
  assert.strictEqual(nextPodcast(items, 'ep:4'), null);
});

test('6. 自己加的排最后；已在自己加的里时先过完它再走其他未看主题', () => {
  const items = [
    mk('vid:u1', '自己加的'),
    mk('vid:u2', '自己加的'),
    mk('vid:1', '审美'),
    mk('vid:2', 'AI 前沿'),
  ];
  assert.strictEqual(pickNext(items, { lane: 'v' }).item.key, 'vid:1');
  items[2].done = true;
  assert.strictEqual(pickNext(items, { lane: 'v', topic: '审美' }).item.key, 'vid:2');
  items[3].done = true;
  assert.strictEqual(pickNext(items, { lane: 'v', topic: 'AI 前沿' }).item.key, 'vid:u1');
  items[2].done = false;
  items[0].done = true;
  assert.strictEqual(pickNext(items, { lane: 'v', topic: '自己加的', fromKey: 'vid:u1' }).item.key, 'vid:u2');
  items[1].done = true;
  assert.strictEqual(pickNext(items, { lane: 'v', topic: '自己加的', fromKey: 'vid:u2' }).item.key, 'vid:1');
});

test('7. 看过的跳过', () => {
  const items = [
    mk('ep:1', 'AI 基础', { done: true }),
    mk('ep:2', 'AI 基础', { done: true }),
    mk('ep:3', 'AI 基础', { done: false }),
    mk('ep:4', '第二辑', { done: true }),
  ];
  assert.strictEqual(nextPodcast(items, 'ep:1').key, 'ep:3');
});

test('8. 第 8 步 历史排序与日期：有时间按倒序、升级无时间补在后面写「更早」、移出条目不显示', () => {
  const items = [
    mk('vid:1', '审美', { pos: 100 }),           // 升级无时间（有进度）
    mk('vid:2', '审美', { done: true }),          // 有时间（昨天）
    mk('vid:3', 'AI 前沿', { pos: 0 }),           // 未看过且无时间 -> 不在历史
    mk('vid:4', 'AI 前沿', { hasNotes: true }),   // 升级无时间（有笔记）
    mk('vid:5', '审美', { pos: 0 }),              // 重看已清 done 但有最新打开时间 -> 在历史最前
  ];
  const hist = { 'vid:2': 1000, 'vid:5': 5000, 'vid:removed': 9999 };
  const ordered = historyItems(items, hist).map(x => x.key);
  assert.deepStrictEqual(ordered, ['vid:5', 'vid:2', 'vid:1', 'vid:4']);

  const now = new Date(2026, 11, 22, 18, 0, 0).getTime(); // 2026-12-22
  const today = new Date(2026, 11, 22, 9, 0, 0).getTime();
  const yest = new Date(2026, 11, 21, 23, 30, 0).getTime();
  const earlier = new Date(2026, 11, 20, 12, 0, 0).getTime();
  assert.strictEqual(histDateLabel(today, now), '今天');
  assert.strictEqual(histDateLabel(yest, now), '昨天');
  assert.strictEqual(histDateLabel(earlier, now), '12 月 20 日');
  assert.strictEqual(histDateLabel(0, now), '更早');
  assert.strictEqual(histDateLabel(undefined, now), '更早');
});

test('9. 第 13 步 合并 app-hist：每条取较新时间，兼容无 hist 的旧备份', () => {
  const local = { 'vid:1': 1000, 'ep:1': 5000 };
  const incoming = { 'vid:1': 3000, 'ep:1': 2000, 'vid:2': 4000, bad: 9999, 'vid:nan': 'x' };
  assert.deepStrictEqual(mergeHist(local, incoming), { 'vid:1': 3000, 'ep:1': 5000, 'vid:2': 4000 });
  assert.deepStrictEqual(mergeHist(local, undefined), { 'vid:1': 1000, 'ep:1': 5000 });
});

console.log(`共 ${passed + failed} 条用例，通过 ${passed} 条，失败 ${failed} 条`);
process.exit(failed ? 1 : 0);
