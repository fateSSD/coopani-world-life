/**
 * Life 3.15.0 审计回归（旧问题）：司机持驾照且名下 car_sedan 待保养时，工具资格与实接一致拦截
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { JOBS, evaluateJobEligibility } from '../src/jobs.ts';
import { applyWork, buildCareerOverview, freshState } from '../src/state.ts';

const T0 = new Date('2026-12-27T09:00:00+08:00');

test('3.15.0 旧缺陷：司机持驾照+待保养 car_sedan 工具资格为假且需 ¥90 保养', () => {
  const s = freshState(T0);
  s.money.ownCash = 500;
  s.money.allowanceCash = 500;
  s.money.cash = 1000;
  s.vitals.energy = 95;
  s.gear = ['car_sedan'];
  s.job.certs = ['驾照'];
  s.job.days = 100;
  s.equipPendingMaintain = ['car_sedan'];

  const driver = JOBS.find((j) => j.id === 'driver');
  const ev = evaluateJobEligibility(s, { phase: 'home', city: '兰州' }, driver, T0.getTime());
  assert.equal(ev.eligible, false, 'car_sedan 待保养时工具资格不得为真');
  assert.ok(ev.blockReasons.some((r) => /待保养/.test(r)), `缺口应说明待保养：${ev.blockReasons.join('；')}`);

  const ov = buildCareerOverview(s, T0, { phase: 'home', currentCity: '兰州' }).jobs.find((j) => j.id === 'driver');
  assert.equal(ov.qualified, false);
  assert.ok(ov.missing.some((m) => /待保养|90/.test(m)));

  const work = applyWork(s, 'driver', T0);
  assert.equal(work.ok, false);
  assert.match(work.reason, /保养费 90 元/);

  // 保养完成后恢复可接
  s.equipPendingMaintain = [];
  assert.equal(evaluateJobEligibility(s, { phase: 'home', city: '兰州' }, driver, T0.getTime()).eligible, true);
  assert.equal(applyWork(s, 'driver', T0).ok, true);
});
