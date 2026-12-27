/**
 * Life 3.15.0 审计回归：无证申请岗位的奖学金报价与自动待办必须按折后价 ¥190
 * - 音乐学识 60（need+15）触发艺文奖学金五折：拒单提示 ¥190 而非 ¥380
 * - 自动待办按折后价判断资金：自有 200 不应记为缺钱；自有 100 记缺钱 cost=190
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshState, applyWork } from '../src/state.ts';

function makeState(ownCash) {
  const t = new Date('2026-12-27T09:00:00+08:00');
  const s = freshState(t);
  Object.assign(s.money, { ownCash, allowanceCash: 500, cash: ownCash + 500 });
  s.vitals.energy = 95;
  s.knowledgeSystem.allocated.music = 60;
  return { s, t };
}

test('3.15.0 缺陷4：奖学金折后报价与缺钱待办按 ¥190 判断', () => {
  const { s: s200, t } = makeState(200);
  const r200 = applyWork(s200, 'arts_singer_3', t);
  assert.equal(r200.ok, false);
  assert.match(r200.reason, /缺音乐执业证|要音乐执业证/);
  assert.match(r200.reason, /¥?190 元/, `拒单提示应按折后价 ¥190：${r200.reason}`);
  assert.doesNotMatch(r200.reason, /380 元/, `不应再报原价 ¥380：${r200.reason}`);
  const p200 = s200.pending.find((p) => p.what.includes('考音乐执业证'));
  assert.ok(p200, '应记录考证待办');
  assert.notEqual(p200.blocked, 'money', '自有 200 已够折后 190，不应记为缺钱');
  assert.equal(p200.cost, 0);

  const { s: s100, t: t2 } = makeState(100);
  const r100 = applyWork(s100, 'arts_singer_3', t2);
  assert.equal(r100.ok, false);
  assert.match(r100.reason, /190/);
  const p100 = s100.pending.find((p) => p.what.includes('考音乐执业证'));
  assert.ok(p100);
  assert.equal(p100.blocked, 'money');
  assert.equal(p100.cost, 190, '缺钱待办 cost 应为折后价 190');
});
