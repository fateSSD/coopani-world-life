/**
 * 单 35 附带问题回归 + 单 44 改版：结业证书不再自动塞满荣誉展示柜前 5 格。
 * 变更原因（单 44 拍板）：自动塞满既霸占展位又与「鱼或用户自主挑选陈列」冲突；
 * 结业只写 completedCourses + 永久结业索引 completedCourseArchive（可随时手动入柜）；
 * 老档既有展品 100% 保留、不静默清空。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  freshState, applyEnrollCourse, applyAttendCourse, advance, normalize,
  applyCabinetPlace, applyCabinetRemove, listCabinetCandidates,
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

test('没买展示柜：结业证书不进 honorCabinet（不产生隐蔽占格）', () => {
  const s = completeOneCourse(freshHomeDecor());
  assert.equal(s.homeDecor.honorCabinet.length, 0, '无展柜时不得自动入柜');
  assert.ok(s.knowledgeSystem.completedCourseArchive?.course_cooking_basic, '结业写永久索引');
});

test('有展柜：结业不再自动塞柜（0 格新增），老档既有展品 100% 保留', () => {
  const d4 = withCabinet();
  d4.honorCabinet = prefilled(4);
  const s4 = completeOneCourse(d4);
  assert.equal(s4.homeDecor.honorCabinet.length, 4, '既有 4 格原样保留，不自动补第 5 格');
  assert.equal(s4.homeDecor.honorCabinet.filter((x) => /结业证书/.test(x.title)).length, 0);

  const d5 = withCabinet();
  d5.honorCabinet = prefilled(5);
  const s5 = completeOneCourse(d5, 'agri');
  assert.equal(s5.homeDecor.honorCabinet.length, 5, '既有 5 格原样保留');
});

test('结业证书可随时手动入柜 / 撤下 / 重摆（永久索引不丢）', () => {
  const s = completeOneCourse(withCabinet());
  const cand = listCabinetCandidates(s, 'honor').find((c) => c.key === 'cert:course_cooking_basic');
  assert.ok(cand, '结业证书应出现在候选里');
  assert.equal(cand.canPlace, true);
  const pl = applyCabinetPlace(s, 'honor', 'cert:course_cooking_basic', T0);
  assert.equal(pl.ok, true, pl.reason ?? '');
  assert.equal(s.homeDecor.honorCabinet.length, 1);
  const again = applyCabinetPlace(s, 'honor', 'cert:course_cooking_basic', T0);
  assert.equal(again.ok, false, '同一门课证书不可重复占格');
  assert.equal(again.errorCode, 'ALREADY_PLACED');
  const rm = applyCabinetRemove(s, 'honor', pl.slotId, T0);
  assert.equal(rm.ok, true);
  assert.equal(s.homeDecor.honorCabinet.length, 0);
  /* 撤下后重载两次仍保留重摆资格 */
  let raw = JSON.parse(JSON.stringify(s));
  for (let i = 0; i < 2; i += 1) raw = normalize(raw, T0);
  assert.ok(raw.knowledgeSystem.completedCourseArchive?.course_cooking_basic, '重载两次后永久索引仍在');
  const pl2 = applyCabinetPlace(raw, 'honor', 'cert:course_cooking_basic', T0);
  assert.equal(pl2.ok, true, pl2.reason ?? '');
});
