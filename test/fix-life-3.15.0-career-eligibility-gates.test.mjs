/**
 * Life 3.15.0 审计回归（旧问题）：扭伤或自有资金不足时，面板与工具资格不得再显示可接
 * - 扭伤时 skilled 岗 arts_singer_2：career overview qualified=false 且带扭伤缺口；列表/工具资格同样不可接
 * - 自有资金 13 < 垫付 14：面板/工具资格与实接 applyWork 一致拒绝；自有 14 恢复正常
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { JOBS, evaluateJobEligibility, formatJobEligibilityList, partitionAndSortJobs } from '../src/jobs.ts';
import { applyWork, buildCareerOverview, freshState } from '../src/state.ts';

const T0 = new Date('2026-12-27T09:00:00+08:00');
const job = JOBS.find((j) => j.id === 'arts_singer_2');

function makeState(ownCash) {
  const s = freshState(T0);
  s.money.ownCash = ownCash;
  s.money.allowanceCash = 500;
  s.money.cash = ownCash + 500;
  s.vitals.energy = 95;
  s.gear = ['vocal_rig'];
  return s;
}

test('3.15.0 旧缺陷：扭伤时面板与工具资格均不可接驻唱，且与实接一致', () => {
  const s = makeState(200);
  s.conditions.push({ id: 'injury', since: T0.toISOString(), until: new Date(T0.getTime() + 86_400_000).toISOString(), text: '扭伤' });
  const ovJob = buildCareerOverview(s, T0, { phase: 'home', currentCity: '兰州' }).jobs.find((j) => j.id === job.id);
  assert.equal(ovJob.qualified, false);
  assert.ok(ovJob.missing.some((m) => /扭伤/.test(m)), `面板缺口应提示扭伤，实际 ${ovJob.missing.join('；')}`);
  const ev = evaluateJobEligibility(s, { phase: 'home', city: '兰州' }, job);
  assert.equal(ev.eligible, false);
  assert.ok(ev.blockReasons.some((r) => /扭伤/.test(r)));
  const txt = formatJobEligibilityList(partitionAndSortJobs(s, { phase: 'home', city: '兰州' }, JOBS, T0.getTime()), { eligibleLimit: 200, ineligibleLimit: 200 });
  const line = txt.split('\n').find((l) => l.includes(`id:${job.id}`)) || '';
  assert.match(line, /扭伤/);
  assert.equal(applyWork(s, job.id, T0).ok, false);
});

test('3.15.0 旧缺陷：自有资金不足垫付时面板与工具资格不可接驻唱，资金够则一致放行', () => {
  const poor = makeState(13);
  const ovPoor = buildCareerOverview(poor, T0, { phase: 'home', currentCity: '兰州' }).jobs.find((j) => j.id === job.id);
  assert.equal(ovPoor.qualified, false, '自有 13 < 垫付 14 时面板不得显示可接');
  assert.ok(ovPoor.missing.some((m) => /自有资金|垫付/.test(m)), `面板缺口应提示资金/垫付：${ovPoor.missing.join('；')}`);
  const evPoor = evaluateJobEligibility(poor, { phase: 'home', city: '兰州' }, job);
  assert.equal(evPoor.eligible, false, '自有 13 < 垫付 14 时工具资格不得为真');
  assert.ok(evPoor.blockReasons.some((r) => /自有资金|垫付/.test(r)));
  const workPoor = applyWork(poor, job.id, T0);
  assert.equal(workPoor.ok, false);
  assert.match(workPoor.reason, /垫付 14 元/);

  const ok = makeState(14);
  const ovOk = buildCareerOverview(ok, T0, { phase: 'home', currentCity: '兰州' }).jobs.find((j) => j.id === job.id);
  assert.equal(ovOk.qualified, true);
  assert.equal(evaluateJobEligibility(ok, { phase: 'home', city: '兰州' }, job).eligible, true);
  assert.equal(applyWork(ok, job.id, T0).ok, true);
});
