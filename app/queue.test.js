// 用法：node app/queue.test.js
'use strict';
const assert = require('assert');
const { kindOf, topicsOf, laneItems, pickNext, migrateState, queueStep } = require('./queue.js');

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

const mk = (key, topic, done = false) => ({ key, topic, done });
const base = (o = {}) => ({ tab: 'v', curv: '', curp: '', skipv: [], skipp: [], ...o });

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

test('2. 首次从 2.1 升级：旧 app-cur 按类别分到两条路，tab 跟着它；无旧键默认 v', () => {
  const m1 = migrateState('vid:bili:BV1:1', ['vid:2', 'ep:3']);
  assert.deepStrictEqual(m1, { tab: 'v', curv: 'vid:bili:BV1:1', curp: '', skipv: ['vid:2'], skipp: ['ep:3'] });

  const m2 = migrateState('ep:ai-02-ai-map', ['ep:ai-01-next-token']);
  assert.deepStrictEqual(m2, { tab: 'p', curv: '', curp: 'ep:ai-02-ai-map', skipv: [], skipp: ['ep:ai-01-next-token'] });

  const m3 = migrateState('', []);
  assert.deepStrictEqual(m3, { tab: 'v', curv: '', curp: '', skipv: [], skipp: [] });
});

test('3. 视频看完：本主题下一条没看的，没有就下一个主题，不自动开播', () => {
  const items = [
    mk('vid:1', '审美', false),
    mk('vid:2', '审美', true),
    mk('vid:3', '审美', false),
    mk('vid:4', 'AI 前沿', false),
  ];
  const r1 = queueStep(items, base({ curv: 'vid:2', curp: 'ep:1' }), { type: 'advance', key: 'vid:2', wantPlay: true });
  assert.strictEqual(r1.curv, 'vid:3');
  assert.strictEqual(r1.autoPlay, false);
  assert.strictEqual(r1.curp, 'ep:1');

  items[2].done = true;
  const r2 = queueStep(items, base({ curv: 'vid:3', curp: 'ep:1' }), { type: 'advance', key: 'vid:3' });
  assert.strictEqual(r2.curv, 'vid:1');
  assert.strictEqual(r2.autoPlay, false);

  items[0].done = true;
  const r3 = queueStep(items, base({ curv: 'vid:1', curp: 'ep:1' }), { type: 'advance', key: 'vid:1' });
  assert.strictEqual(r3.curv, 'vid:4');
  assert.strictEqual(r3.autoPlay, false);
});

test('4. 播客听完：直接往下播（autoPlay: true）', () => {
  const items = [
    mk('ep:1', 'AI 基础', true),
    mk('ep:2', 'AI 基础', false),
    mk('vid:1', '审美', false),
  ];
  const r = queueStep(items, base({ tab: 'p', curv: 'vid:1', curp: 'ep:1' }), { type: 'advance', key: 'ep:1', wantPlay: true });
  assert.strictEqual(r.curp, 'ep:2');
  assert.strictEqual(r.autoPlay, true);
  assert.strictEqual(r.curv, 'vid:1');
});

test('5. 两边互不带动：视频全看完绝不到播客，播客全听完绝不到视频', () => {
  const items = [
    mk('vid:1', '审美', true),
    mk('ep:1', 'AI 基础', false),
  ];
  const rv = queueStep(items, base({ tab: 'v', curv: 'vid:1', curp: 'ep:1' }), { type: 'advance', key: 'vid:1' });
  assert.strictEqual(rv.curv, '');
  assert.strictEqual(rv.item, null);
  assert.strictEqual(rv.curp, 'ep:1');
  assert.strictEqual(rv.autoPlay, false);

  const items2 = [
    mk('vid:1', '审美', false),
    mk('ep:1', 'AI 基础', true),
  ];
  const rp = queueStep(items2, base({ tab: 'v', curv: 'vid:1', curp: 'ep:1' }), { type: 'advance', key: 'ep:1', wantPlay: true });
  assert.strictEqual(rp.curp, '');
  assert.strictEqual(rp.item, null);
  assert.strictEqual(rp.curv, 'vid:1');
  assert.strictEqual(rp.autoPlay, false);
});

test('6. 看视频时播客在后台播完：推进播客到下一集，绝不改视频停在哪一条', () => {
  const items = [
    mk('vid:1', '审美', false),
    mk('vid:2', '审美', false),
    mk('ep:1', 'AI 基础', true),
    mk('ep:2', 'AI 基础', false),
  ];
  const r = queueStep(items, base({ tab: 'v', curv: 'vid:2', curp: 'ep:1' }), { type: 'advance', key: 'ep:1', wantPlay: true });
  assert.strictEqual(r.tab, 'v');
  assert.strictEqual(r.curv, 'vid:2');
  assert.strictEqual(r.curp, 'ep:2');
  assert.strictEqual(r.autoPlay, true);
});

test('7. 左右滑只在同一类里换条：不算跳过、不改进度、不自动出声、不动另一条路', () => {
  const items = [
    mk('vid:1', '审美', false),
    mk('vid:2', '审美', false),
    mk('ep:1', 'AI 基础', false),
    mk('ep:2', 'AI 基础', false),
  ];
  const r1 = queueStep(items, base({ tab: 'v', curv: 'vid:1', curp: 'ep:1' }), { type: 'swipe', key: 'vid:2', lane: 'v' });
  assert.strictEqual(r1.curv, 'vid:2');
  assert.deepStrictEqual(r1.skipv, []);
  assert.strictEqual(r1.curp, 'ep:1');
  assert.strictEqual(r1.autoPlay, false);

  const r2 = queueStep(items, r1, { type: 'swipe', key: 'ep:2', lane: 'v' });
  assert.strictEqual(r2.curv, 'vid:2');
  assert.strictEqual(r2.curp, 'ep:1');
});

test('8. 自己加的排最后；已经在自己加的里时先过完它再走其他未看主题', () => {
  const items = [
    mk('vid:u1', '自己加的', false),
    mk('vid:u2', '自己加的', false),
    mk('vid:1', '审美', false),
    mk('vid:2', 'AI 前沿', false),
  ];
  const init = queueStep(items, base(), { type: 'init', lane: 'v' });
  assert.strictEqual(init.curv, 'vid:1');

  items[2].done = true;
  const r1 = pickNext(items, { lane: 'v', topic: '审美' });
  assert.strictEqual(r1.item.key, 'vid:2');

  items[3].done = true;
  const r2 = pickNext(items, { lane: 'v', topic: 'AI 前沿' });
  assert.strictEqual(r2.item.key, 'vid:u1');

  items[2].done = false;
  items[0].done = true;
  const r3 = pickNext(items, { lane: 'v', topic: '自己加的', fromKey: 'vid:u1' });
  assert.strictEqual(r3.item.key, 'vid:u2');

  items[1].done = true;
  const r4 = pickNext(items, { lane: 'v', topic: '自己加的', fromKey: 'vid:u2' });
  assert.strictEqual(r4.item.key, 'vid:1');
});

test('9. 看过的跳过', () => {
  const items = [
    mk('vid:1', '审美', true),
    mk('vid:2', '审美', true),
    mk('vid:3', '审美', false),
    mk('vid:4', 'AI 前沿', true),
  ];
  const r = queueStep(items, base({ curv: 'vid:1' }), { type: 'advance', key: 'vid:1' });
  assert.strictEqual(r.curv, 'vid:3');
});

test('10. 全部过完时返回 item: null、cur 为空字符串（交由海报处显示全部看完了）', () => {
  const items = [mk('vid:1', '审美', true), mk('vid:2', 'AI 前沿', true)];
  const r1 = queueStep(items, base({ curv: 'vid:2' }), { type: 'advance', key: 'vid:2' });
  assert.strictEqual(r1.item, null);
  assert.strictEqual(r1.curv, '');

  const r2 = queueStep(items, base(), { type: 'init', lane: 'v' });
  assert.strictEqual(r2.item, null);
  assert.strictEqual(r2.curv, '');
});

test('11. 点全部清单里任何一条（含已看完）停在那条、不自动出声、不影响另一条路', () => {
  const items = [
    mk('vid:1', '审美', true),
    mk('vid:2', '审美', false),
    mk('ep:1', 'AI 基础', false),
  ];
  const r = queueStep(items, base({ curv: 'vid:2', curp: 'ep:1', skipv: ['vid:1'] }), { type: 'pick', key: 'vid:1' });
  assert.strictEqual(r.curv, 'vid:1');
  assert.deepStrictEqual(r.skipv, []);
  assert.strictEqual(r.curp, 'ep:1');
  assert.strictEqual(r.autoPlay, false);
});

test('12. 移出当前视频换同主题下一条视频，不跨到播客、不动播客停在哪一条', () => {
  const afterRemove = [
    mk('vid:2', '审美', false),
    mk('ep:1', 'AI 基础', false),
  ];
  const r1 = queueStep(afterRemove, base({ curv: 'vid:1', curp: 'ep:1' }), { type: 'removed', key: 'vid:1', topic: '审美' });
  assert.strictEqual(r1.curv, 'vid:2');
  assert.strictEqual(r1.curp, 'ep:1');

  const onlyPod = [mk('ep:1', 'AI 基础', false)];
  const r2 = queueStep(onlyPod, base({ curv: 'vid:2', curp: 'ep:1' }), { type: 'removed', key: 'vid:2', topic: '审美' });
  assert.strictEqual(r2.curv, '');
  assert.strictEqual(r2.curp, 'ep:1');
});

test('13. 移出非当前视频不影响当前视频，且清掉它的跳过记录', () => {
  const items = [mk('vid:1', '审美'), mk('vid:3', '审美')];
  const r = queueStep(items, base({ curv: 'vid:1', skipv: ['vid:2', 'vid:3'] }), { type: 'removed', key: 'vid:2', topic: '审美' });
  assert.strictEqual(r.curv, 'vid:1');
  assert.deepStrictEqual(r.skipv, ['vid:3']);
});

test('14. 返修第 3 条：播客播第 1 集、人滑到第 3 集时，第 1 集播完声音接第 2 集，画面留在第 3 集不跳', () => {
  const items = [mk('ep:1', 'AI 基础', true), mk('ep:2', 'AI 基础', false), mk('ep:3', 'AI 基础', false)];
  const r = queueStep(items, base({ tab: 'p', curp: 'ep:3' }), { type: 'advance', key: 'ep:1', wantPlay: true });
  assert.strictEqual(r.item.key, 'ep:2');
  assert.strictEqual(r.autoPlay, true);
  assert.strictEqual(r.curp, 'ep:3');
});

test('15. 初始选条：播客优先接上次未听完的 lastKey，视频停在首个主题第 1 条', () => {
  const items = [mk('ep:1', 'AI 基础'), mk('ep:2', 'AI 基础'), mk('vid:1', '审美'), mk('vid:2', 'AI 前沿')];
  const rp = queueStep(items, base(), { type: 'init', lane: 'p', lastKey: 'ep:2' });
  assert.strictEqual(rp.curp, 'ep:2');
  assert.strictEqual(rp.curv, '');

  const rv = queueStep(items, rp, { type: 'init', lane: 'v' });
  assert.strictEqual(rv.curv, 'vid:1');
  assert.strictEqual(rv.curp, 'ep:2');
});

test('16. 返修第 3 条：播第 1 集滑到第 2 集或切视频后，第 1 集播完都接第 2 集；下一集已听完则跳到第 3 集；全听完停下不报错', () => {
  const itemsA = [mk('ep:1', 'AI 基础', true), mk('ep:2', 'AI 基础', false), mk('ep:3', 'AI 基础', false)];
  const ra = queueStep(itemsA, base({ tab: 'p', curp: 'ep:2' }), { type: 'advance', key: 'ep:1', wantPlay: true });
  assert.strictEqual(ra.item.key, 'ep:2');
  assert.strictEqual(ra.autoPlay, true);
  assert.strictEqual(ra.curp, 'ep:2');

  const rb = queueStep(itemsA, base({ tab: 'v', curv: 'vid:1', curp: 'ep:2' }), { type: 'advance', key: 'ep:1', wantPlay: true });
  assert.strictEqual(rb.item.key, 'ep:2');
  assert.strictEqual(rb.autoPlay, true);
  assert.strictEqual(rb.curv, 'vid:1');
  assert.strictEqual(rb.curp, 'ep:2');

  const itemsDone2 = [mk('ep:1', 'AI 基础', true), mk('ep:2', 'AI 基础', true), mk('ep:3', 'AI 基础', false)];
  const rc = queueStep(itemsDone2, base({ tab: 'p', curp: 'ep:1' }), { type: 'advance', key: 'ep:1', wantPlay: true });
  assert.strictEqual(rc.item.key, 'ep:3');
  assert.strictEqual(rc.curp, 'ep:3');
  assert.strictEqual(rc.autoPlay, true);

  const itemsAllDone = [mk('ep:1', 'AI 基础', true), mk('ep:2', 'AI 基础', true)];
  const rd = queueStep(itemsAllDone, base({ tab: 'p', curp: 'ep:2' }), { type: 'advance', key: 'ep:1', wantPlay: true });
  assert.strictEqual(rd.item, null);
  assert.strictEqual(rd.autoPlay, false);
  assert.strictEqual(rd.curp, 'ep:2');
});

console.log(`共 ${passed + failed} 条用例，通过 ${passed} 条，失败 ${failed} 条`);
process.exit(failed ? 1 : 0);
