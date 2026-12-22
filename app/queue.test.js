// 用法：node app/queue.test.js
'use strict';
const assert = require('assert');
const { topicsOf, pickNext, queueStep } = require('./queue.js');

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

test('1. 一个主题过完才到下一个主题', () => {
  const items = [
    mk('ep:1', 'AI 基础', true),
    mk('ep:2', 'AI 基础', false),
    mk('vid:1', '审美', false),
    mk('vid:2', 'AI 前沿', false),
  ];
  const r1 = pickNext(items, { topic: 'AI 基础' });
  assert.strictEqual(r1.item.key, 'ep:2');
  items[1].done = true;
  const r2 = pickNext(items, { topic: 'AI 基础' });
  assert.strictEqual(r2.item.key, 'vid:1');
  items[2].done = true;
  const r3 = pickNext(items, { topic: '审美' });
  assert.strictEqual(r3.item.key, 'vid:2');
});

test('2. 自己加的排在所有主题最后', () => {
  const items = [
    mk('vid:u1', '自己加的'),
    mk('ep:1', 'AI 基础'),
    mk('vid:1', '审美'),
    mk('vid:u2', '自己加的'),
    mk('vid:2', 'AI 前沿'),
  ];
  assert.deepStrictEqual(topicsOf(items), ['AI 基础', '审美', 'AI 前沿', '自己加的']);
  const init = queueStep(items, { cur: '', skips: [] }, { type: 'init' });
  assert.strictEqual(init.cur, 'ep:1');
  items[1].done = true; items[2].done = true; items[4].done = true;
  const last = pickNext(items, { topic: 'AI 前沿' });
  assert.strictEqual(last.item.key, 'vid:u1');
});

test('3. 跳过的条目留到整圈走完再回来', () => {
  const items = [
    mk('ep:1', 'AI 基础'),
    mk('ep:2', 'AI 基础'),
    mk('vid:1', '审美'),
    mk('vid:u1', '自己加的'),
  ];
  let st = { cur: 'ep:1', skips: [] };
  // 跳过 ep:1 -> 先走同主题 ep:2
  st = queueStep(items, st, { type: 'skip' });
  assert.strictEqual(st.cur, 'ep:2');
  assert.deepStrictEqual(st.skips, ['ep:1']);
  // ep:2 做完 -> 去审美 vid:1，不回到 ep:1
  items[1].done = true;
  st = queueStep(items, st, { type: 'advance', key: 'ep:2', wantPlay: true });
  assert.strictEqual(st.cur, 'vid:1');
  // vid:1 做完 -> 去自己加的 vid:u1，不回到 ep:1
  items[2].done = true;
  st = queueStep(items, st, { type: 'advance', key: 'vid:1' });
  assert.strictEqual(st.cur, 'vid:u1');
  // vid:u1 做完 -> 整圈走完，ep:1 回来且 skips 清空
  items[3].done = true;
  st = queueStep(items, st, { type: 'advance', key: 'vid:u1' });
  assert.strictEqual(st.cur, 'ep:1');
  assert.deepStrictEqual(st.skips, []);
});

test('4. 全部跳过时重新来一轮，不卡住、不死循环', () => {
  const items = [
    mk('ep:1', 'AI 基础'),
    mk('ep:2', 'AI 基础'),
    mk('vid:1', '审美'),
  ];
  let st = { cur: 'ep:1', skips: [] };
  const visited = [];
  for (let i = 0; i < 6; i++) {
    st = queueStep(items, st, { type: 'skip' });
    visited.push(st.cur);
  }
  assert.deepStrictEqual(visited, ['ep:2', 'vid:1', 'ep:1', 'ep:2', 'vid:1', 'ep:1']);
});

test('5. 只剩 1 条未做时跳过，返回自身且不死循环', () => {
  const items = [mk('ep:1', 'AI 基础', true), mk('vid:1', '审美', false)];
  const st = queueStep(items, { cur: 'vid:1', skips: [] }, { type: 'skip' });
  assert.strictEqual(st.cur, 'vid:1');
  assert.deepStrictEqual(st.skips, []);
});

test('6. 移出正在看的那条就换同主题下一条（同主题空了再到下一主题）', () => {
  const itemsAfterRemove = [
    mk('ep:1', 'AI 基础'),
    mk('vid:2', '审美'),
    mk('vid:3', 'AI 前沿'),
  ];
  const r1 = queueStep(itemsAfterRemove, { cur: 'vid:1', skips: [] }, { type: 'removed', key: 'vid:1', topic: '审美' });
  assert.strictEqual(r1.cur, 'vid:2');
  assert.strictEqual(r1.autoPlay, false);

  const itemsAfterRemoveLastInTopic = [
    mk('ep:1', 'AI 基础'),
    mk('vid:3', 'AI 前沿'),
  ];
  const r2 = queueStep(itemsAfterRemoveLastInTopic, { cur: 'vid:2', skips: [] }, { type: 'removed', key: 'vid:2', topic: '审美' });
  assert.strictEqual(r2.cur, 'ep:1'); // 审美已不在主题列表，回到开头或下一可用主题，不为空
});

test('7. 移出非当前条目时，当前条目保持不变且清掉它的跳过记录', () => {
  const items = [mk('ep:1', 'AI 基础'), mk('vid:2', '审美')];
  const r = queueStep(items, { cur: 'ep:1', skips: ['vid:1', 'vid:2'] }, { type: 'removed', key: 'vid:1', topic: '审美' });
  assert.strictEqual(r.cur, 'ep:1');
  assert.deepStrictEqual(r.skips, ['vid:2']);
});

test('8. 全部过完时返回 item: null、cur: ""（交由页面显示一句说明，不空白）', () => {
  const items = [mk('ep:1', 'AI 基础', true), mk('vid:1', '审美', true)];
  const r1 = pickNext(items, { topic: '审美' });
  assert.strictEqual(r1.item, null);
  const r2 = queueStep(items, { cur: 'vid:1', skips: [] }, { type: 'advance', key: 'vid:1' });
  assert.strictEqual(r2.item, null);
  assert.strictEqual(r2.cur, '');
  assert.strictEqual(r2.autoPlay, false);
});

test('9. 点清单里的任何一条（未做或已做）都停在那条，不自动出声，并清掉它的跳过记录', () => {
  const items = [mk('ep:1', 'AI 基础', true), mk('ep:2', 'AI 基础', false), mk('vid:1', '审美', true)];
  const r1 = queueStep(items, { cur: 'ep:1', skips: ['ep:2'] }, { type: 'pick', key: 'ep:2' });
  assert.strictEqual(r1.cur, 'ep:2');
  assert.strictEqual(r1.autoPlay, false);
  assert.deepStrictEqual(r1.skips, []);

  const r2 = queueStep(items, { cur: 'ep:2', skips: [] }, { type: 'pick', key: 'vid:1' });
  assert.strictEqual(r2.cur, 'vid:1');
  assert.strictEqual(r2.autoPlay, false);
});

test('10. 换主题切换到下一个有未做条目的主题（即使该主题此前被跳过）', () => {
  const items = [mk('ep:1', 'AI 基础'), mk('ep:2', 'AI 基础'), mk('vid:1', '审美')];
  const r1 = queueStep(items, { cur: 'ep:1', skips: [] }, { type: 'turn' });
  assert.strictEqual(r1.cur, 'vid:1');
  assert.strictEqual(r1.autoPlay, false);

  const r2 = queueStep(items, { cur: 'ep:1', skips: ['vid:1'] }, { type: 'turn' });
  assert.strictEqual(r2.cur, 'vid:1');
  assert.deepStrictEqual(r2.skips, []);
});

test('11. 自动接下一条：播客接播客直接往下播（autoPlay: true）', () => {
  const items = [mk('ep:1', 'AI 基础', true), mk('ep:2', 'AI 基础', false)];
  const r = queueStep(items, { cur: 'ep:1', skips: [] }, { type: 'advance', key: 'ep:1', wantPlay: true });
  assert.strictEqual(r.cur, 'ep:2');
  assert.strictEqual(r.autoPlay, true);
});

test('12. 自动接下一条：播客播完后下一条是视频时停下不自动播（autoPlay: false）', () => {
  const items = [mk('ep:1', 'AI 基础', true), mk('vid:1', '审美', false)];
  const r = queueStep(items, { cur: 'ep:1', skips: [] }, { type: 'advance', key: 'ep:1', wantPlay: true });
  assert.strictEqual(r.cur, 'vid:1');
  assert.strictEqual(r.autoPlay, false);
});

test('13. 自动接下一条：视频播完换成下一条（无论是视频还是播客）都不自动开播', () => {
  const items1 = [mk('vid:1', '审美', true), mk('vid:2', '审美', false)];
  const r1 = queueStep(items1, { cur: 'vid:1', skips: [] }, { type: 'advance', key: 'vid:1', wantPlay: true });
  assert.strictEqual(r1.cur, 'vid:2');
  assert.strictEqual(r1.autoPlay, false);

  const items2 = [mk('ep:1', 'AI 基础', false), mk('vid:1', '审美', true)];
  const r2 = queueStep(items2, { cur: 'vid:1', skips: ['ep:1'] }, { type: 'advance', key: 'vid:1', wantPlay: true });
  assert.strictEqual(r2.cur, 'ep:1');
  assert.strictEqual(r2.autoPlay, false);
});

test('14. 播客播完时若当前停在别条，不抢占当前条目', () => {
  const items = [mk('ep:1', 'AI 基础', true), mk('ep:2', 'AI 基础', false), mk('vid:1', '审美', false)];
  const r = queueStep(items, { cur: 'vid:1', skips: [] }, { type: 'advance', key: 'ep:1', wantPlay: true });
  assert.strictEqual(r.cur, 'vid:1');
  assert.strictEqual(r.autoPlay, false);
});

test('15. 初始选条：优先接上次未听完的播客，否则停在首个主题第 1 条', () => {
  const items = [mk('ep:1', 'AI 基础'), mk('ep:2', 'AI 基础'), mk('vid:1', '审美')];
  const r1 = queueStep(items, { cur: '', skips: [] }, { type: 'init', lastKey: 'ep:2' });
  assert.strictEqual(r1.cur, 'ep:2');
  const r2 = queueStep(items, { cur: '', skips: [] }, { type: 'init', lastKey: '' });
  assert.strictEqual(r2.cur, 'ep:1');
});

test('16. 播客目录取不到（只剩视频）时，停在第一条视频不空白', () => {
  const items = [mk('vid:1', '审美'), mk('vid:2', 'AI 前沿')];
  const r = queueStep(items, { cur: '', skips: [] }, { type: 'init', lastKey: '' });
  assert.strictEqual(r.cur, 'vid:1');
  assert.strictEqual(r.autoPlay, false);
});

test('17. 当前在中间主题（「审美」），看完后先到其他未完成主题（「AI 基础」），最后才到「自己加的」', () => {
  const items = [
    mk('ep:1', 'AI 基础', false),
    mk('vid:1', '审美', true),
    mk('vid:2', 'AI 前沿', false),
    mk('vid:u1', '自己加的', false),
  ];
  // 从「审美」看完先到「AI 前沿」
  const r1 = pickNext(items, { topic: '审美' });
  assert.strictEqual(r1.item.key, 'vid:2');
  // 「AI 前沿」看完后，先回到未听的「AI 基础」，不到「自己加的」
  items[2].done = true;
  const r2 = pickNext(items, { topic: 'AI 前沿' });
  assert.strictEqual(r2.item.key, 'ep:1');
  // 只有当「AI 基础」也做完，其他主题都没有可放的了，才轮到「自己加的」
  items[0].done = true;
  const r3 = pickNext(items, { topic: 'AI 基础' });
  assert.strictEqual(r3.item.key, 'vid:u1');
});

test('18. 当前已经在「自己加的」里时，先过完「自己加的」再走到其他未完成主题', () => {
  const items = [
    mk('ep:1', 'AI 基础', false),
    mk('vid:1', '审美', false),
    mk('vid:u1', '自己加的', true),
    mk('vid:u2', '自己加的', false),
  ];
  // 已经在「自己加的」里，先继续过「自己加的」剩余条目
  const r1 = pickNext(items, { topic: '自己加的' });
  assert.strictEqual(r1.item.key, 'vid:u2');
  // 「自己加的」过完后，走到其他未完成主题（「AI 基础」）
  items[3].done = true;
  const r2 = pickNext(items, { topic: '自己加的' });
  assert.strictEqual(r2.item.key, 'ep:1');
});

console.log(`共 ${passed + failed} 条用例，通过 ${passed} 条，失败 ${failed} 条`);
process.exit(failed ? 1 : 0);
