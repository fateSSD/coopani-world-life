/**
 * 生活想头能划掉。（2026-12-05 读者反馈）
 *
 * 原来只有 `life_want(action=add)`：清单只增不减，办成的事还赖在「想要」里，
 * 想删只能手改 state.json。
 *
 * 钉三条：
 * 1. 办到了能划掉，划掉要留一句话（不下记忆，她明天就不记得自己办到过）；
 * 2. 匹配不到时**一条都不动**，把现有清单报回去让她挑 —— 静默删错比删不掉更坏；
 * 3. 模糊匹配：id / 全名 / 双向包含都认（她不会记得 id）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { freshState, dropWant } = await import('../src/state.ts');

const NOW = new Date('2026-12-05T12:00:00+08:00');

function withWants(list) {
  const s = freshState(NOW);
  s.wants = list.map((what, i) => ({
    id: `a-test${i}`,
    what,
    scale: 'small',
    kind: 'thing',
    since: NOW.toISOString(),
    note: '',
  }));
  return s;
}

test('办到了就能划掉：按全名', () => {
  const s = withWants(['一只毛绒兔子', '学做拉花']);
  const r = dropWant(s, '学做拉花', NOW);
  assert.equal(r.ok, true, r.text);
  assert.deepEqual(s.wants.map((w) => w.what), ['一只毛绒兔子']);
  assert.match(r.text, /还剩 1 件/, r.text);
});

test('按 id、按片段也能划掉（她不会背 id）', () => {
  const s = withWants(['一只毛绒兔子', '学做拉花']);
  assert.equal(dropWant(s, 'a-test0', NOW).ok, true, 'id 精确匹配');
  assert.equal(dropWant(s, '拉花', NOW).ok, true, '片段匹配');
  assert.equal(s.wants.length, 0);
});

test('划掉要留一句话：办成的事不能无声消失', () => {
  const s = withWants(['学做拉花']);
  dropWant(s, '学做拉花', NOW);
  assert.equal(
    s.tellable.some((t) => /学做拉花/.test(t.text) && /划掉/.test(t.text)),
    true,
    `tellable 里没有痕迹：${JSON.stringify(s.tellable)}`,
  );
});

test('匹配不到：一条都不动，把清单报回去', () => {
  const s = withWants(['一只毛绒兔子', '学做拉花']);
  const r = dropWant(s, '学开飞机', NOW);
  assert.equal(r.ok, false);
  assert.equal(s.wants.length, 2, '没匹配上不许顺手删别的');
  assert.match(r.text, /毛绒兔子/, `回执要列出现在的想头：${r.text}`);
});

test('空清单：说清楚是空的，不报错', () => {
  const s = withWants([]);
  const r = dropWant(s, '随便什么', NOW);
  assert.equal(r.ok, false);
  assert.match(r.text, /空的/);
});
