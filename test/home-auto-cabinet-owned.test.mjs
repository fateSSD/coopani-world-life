/**
 * 单 35 附带问题回归：结业证书自动入柜必须有荣誉展示柜（拥有/已摆放），
 * 且自动入柜封顶 5 格（第 6 格留给手动纯展示，实际加成本来就只算前 5 格）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  freshState, applyEnrollCourse, applyAttendCourse, advance,
} from '../src/state.ts';
import { freshHomeDecor, hasOwnedHonorCabinet } from '../src/home-decor.ts';

const T0 = new Date('2026-12-19T09:00:00.000+08:00');

function completeOneCourse(decor, domain = 'cooking') {
  const s = freshState(T0);
  s.money.ownCash = 2000;
  s.money.cash = 2000;
  s.vitals = { food: 90, energy: 90, clean: 90, fun: 90, social: 90 };
  s.homeDecor = decor;
  assert.equal(applyEnrollCourse(s, domain, 'basic', T0).ok, true, '报班应成功');
  s.knowledgeSystem.activeCourses.at(-1).sessionsLeft = 1;
  const att = applyAttendCourse(s, domain, T0);
  assert.equal(att.ok, true, `开始上课应成功：${att.reason ?? ''}`);
  const tEnd = new Date(T0.getTime() + 70 * 60_000);
  advance(s, tEnd);
  assert.equal(s.knowledgeSystem.activeCourses.length, 0, '课时归零后应结业');
  assert.equal(s.knowledgeSystem.completedCourses.length, 1);
  return s;
}

function withCabinet() {
  const d = freshHomeDecor();
  d.ownedIds.push('lr_cabinet_honor');
  d.placed['living_room.furniture'] = 'lr_cabinet_honor';
  return d;
}

function prefilled(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: `pre-${i}`, kind: 'certificate', title: `预置证书${i}`, note: '总心情基线 +1',
  }));
}

test('helper：拥有/摆放展示柜才判定有柜；两者皆无返回 false', () => {
  assert.equal(hasOwnedHonorCabinet(freshHomeDecor()), false);
  assert.equal(hasOwnedHonorCabinet(undefined), false);
  assert.equal(hasOwnedHonorCabinet(withCabinet()), true);
  const placedOnly = freshHomeDecor();
  placedOnly.placed['living_room.furniture'] = 'lr_cabinet_honor';
  assert.equal(hasOwnedHonorCabinet(placedOnly), true);
});

test('没买展示柜：结业证书不再自动塞进 honorCabinet（不产生隐蔽占格）', () => {
  const s = completeOneCourse(freshHomeDecor());
  assert.equal(s.homeDecor.honorCabinet.length, 0, '无展柜时不得自动入柜');
});

test('有展柜：自动入柜最多到 5 格；已有 5 格时不再自动塞第 6 格', () => {
  const d4 = withCabinet();
  d4.honorCabinet = prefilled(4);
  const s4 = completeOneCourse(d4);
  assert.equal(s4.homeDecor.honorCabinet.length, 5, '第 4→5 格应由结业证书自动补上');
  assert.match(s4.homeDecor.honorCabinet[4].title, /结业证书/);

  const d5 = withCabinet();
  d5.honorCabinet = prefilled(5);
  const s5 = completeOneCourse(d5, 'agri');
  assert.equal(s5.homeDecor.honorCabinet.length, 5, '自动入柜封顶 5 格，第 6 格留给手动展示');
});
