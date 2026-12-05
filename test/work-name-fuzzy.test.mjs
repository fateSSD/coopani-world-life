/**
 * 2026-12-05 读者来信（Coopanion 0.2.28 / life 2.1.14）：
 * 面板「生计」页写着「古建采风跟拍 ¥339/日 影像 垫资 ¥18」，
 * 她调 life_work 传这个名字，回执却是「工时 240 分钟、预计标准工钱 90 元」、没有垫资。
 *
 * 根因两层：
 * 1) 她传进来的是「古建采风跟拍（跟人哋去影老建築，340 元一日）」—— 带括号说明，
 *    findJob 只做精确匹配，直接 null；
 * 2) findJob 为 null 后 applyWork 落进「未知零工」兜底：240 分钟 + state.job.daily
 *    （freshState 的初始值就是 90），于是回执看起来像「接了这个岗但只给 90」。
 *
 * 这里钉两条：带说明的名字必须能命中；确实没有这条岗时，兜底仍保留，但必须自报 unknownJob。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { findJob } = await import('../src/jobs.ts');
const { freshState, applyWork } = await import('../src/state.ts');

/** 陈老师（读者）那只鱼：有摄影证与相机，人在兰州家里。 */
function makeFish(now, { cert = true } = {}) {
  const st = freshState(now);
  st.vitals.energy = 100;
  if (cert) {
    st.job.certs.push('摄影证');
    st.gear.push('camera');
  }
  return st;
}

test('findJob：名字后面带括号说明也要命中（读者原串）', () => {
  assert.equal(findJob('古建采风跟拍（跟人哋去影老建築，340 元一日）')?.id, 'arch_photo');
  assert.equal(findJob('古建采风跟拍')?.id, 'arch_photo');
  assert.equal(findJob('古建采风跟拍（垫资 18）')?.id, 'arch_photo');
  assert.equal(findJob('古建采风跟拍【影像岗】')?.id, 'arch_photo');
  assert.equal(findJob('「古建采风跟拍」')?.id, 'arch_photo');
  assert.equal(findJob('暗房胶片冲印(300 分钟)')?.id, 'darkroom_print');
});

test('findJob：没有这条岗仍然是 null，不许硬凑一个出来', () => {
  assert.equal(findJob('海边捡贝壳'), null);
  assert.equal(findJob('帮邻居修电脑'), null);
  assert.equal(findJob(''), null);
});

test('applyWork：带括号说明的名字按岗位定价，不落兜底', () => {
  const now = new Date(2026, 11, 5, 10, 0, 0);
  const st = makeFish(now);
  const r = applyWork(st, '古建采风跟拍（跟人哋去影老建築，340 元一日）', now, 'home');
  assert.equal(r.ok, true);
  assert.equal(r.unknownJob, undefined, '命中标准岗位时不许标 unknownJob');
  assert.equal(r.minutes, 360, '工时必须是该岗的 360 分钟，不是兜底的 240');
  assert.ok(r.expectedPay >= 300, `日薪应接近面板价（实际 ${r.expectedPay}）`);
  assert.equal(st.job.id, 'arch_photo');
  assert.equal(r.materialPaid, 18, '垫资 18 元要照扣');
});

test('applyWork：确实没这条岗时保留临时零工，但必须自报 unknownJob', () => {
  const now = new Date(2026, 11, 5, 10, 0, 0);
  const st = makeFish(now);
  const r = applyWork(st, '海边捡贝壳', now, 'home');
  assert.equal(r.ok, true, '临时零工是既有设计，不许直接拒绝');
  assert.equal(r.unknownJob, true);
  assert.equal(r.minutes, 240);
});

test('applyWork：不填名字的顺手零工不算 unknownJob', () => {
  const now = new Date(2026, 11, 5, 10, 0, 0);
  const st = makeFish(now, { cert: false });
  const r = applyWork(st, '', now, 'home');
  assert.equal(r.ok, true);
  assert.equal(r.unknownJob, undefined);
});
