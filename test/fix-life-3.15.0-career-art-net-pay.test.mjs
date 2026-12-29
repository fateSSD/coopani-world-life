/**
 * Life 3.15.0 审计回归：艺术净收入展示口径统一（随机档位前估算）
 * - 共享日租驻唱（基础 160 / 材料 14 / 租 20）：清单净、面板净、开工回执预计净得均为 126
 * - 自有时开工与面板 173：清单日薪/净同步为 173/159
 * - 有熟练度加成时清单日薪与面板一致，且净收入已减材料
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { JOBS, evaluateJobEligibility, formatJobEligibilityList, partitionAndSortJobs } from '../src/jobs.ts';
import { applyWork, buildCareerOverview, freshState } from '../src/state.ts';
import { LifeWorld } from '../src/world.ts';

const T0 = new Date('2026-12-27T09:00:00+08:00');
const job = JOBS.find((j) => j.id === 'arts_singer_2');

function baseState() {
  const s = freshState(T0);
  s.money.ownCash = 200;
  s.money.allowanceCash = 500;
  s.money.cash = 700;
  s.vitals.energy = 95;
  return s;
}

test('3.15.0 缺陷7：共享日租清单净收入、面板净收入与开工回执统一为 126', async () => {
  const s = baseState();
  const ov = buildCareerOverview(s, T0, { phase: 'home', currentCity: '兰州' }).jobs.find((j) => j.id === job.id);
  assert.equal(ov.pay, 160);
  assert.equal(ov.sharedRental.netPay, 126, '面板共享日租净得必须扣材料 14 与日租 20');
  const ev = evaluateJobEligibility(s, { phase: 'home', city: '兰州' }, job, T0.getTime());
  assert.equal(ev.dailyPay, 160);
  assert.equal(ev.netPay, 126, '工具清单净收入与面板一致');
  const txt = formatJobEligibilityList(partitionAndSortJobs(s, { phase: 'home', city: '兰州' }, JOBS, T0.getTime()), { eligibleLimit: 200, ineligibleLimit: 200 });
  const line = txt.split('\n').find((l) => l.includes(`id:${job.id}`)) || '';
  assert.match(line, /日薪 160 元\/净 126 元/);
  assert.equal(applyWork(s, job.id, T0).expectedPay, 160);

  const dir = mkdtempSync(join(tmpdir(), 'life-315-net-'));
  try {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' },
      dataDir: dir, botName: '测试鱼', now: () => T0, rnd: () => 0.5,
    });
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      store: {},
      drainPendingEvents: async () => [],
      pushEvent: async (e) => e,
      pushDeferred: () => {},
    });
    world.state.money.ownCash = 200;
    world.state.money.allowanceCash = 500;
    world.state.money.cash = 700;
    world.state.vitals.energy = 95;
    // 126 是无街道倍率的参考价，显式固定，避免随机街道加成。
    world.state.street = world.state.home.street = '南滨河路';
    world.state.job.lastAt = '';
    const r = await world.tools().find((t) => t.name === 'life_work').handler({ what: job.name });
    assert.match(r.text, /预计净得 126 元/, `开工回执预计净得应扣材料与日租：${r.text}`);
    assert.match(r.text, /完班保底 ¥128＋达标绩效 ¥32，失利最低净得 ¥94/);
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3.15.0 缺陷7：自有器材驻唱清单日薪/净与开工、面板一致为 173/159', () => {
  const s = baseState();
  s.gear = ['vocal_rig'];
  const ov = buildCareerOverview(s, T0, { phase: 'home', currentCity: '兰州' }).jobs.find((j) => j.id === job.id);
  assert.equal(ov.pay, 173);
  assert.equal(ov.hasOwnedGearBonus, true);
  const ev = evaluateJobEligibility(s, { phase: 'home', city: '兰州' }, job, T0.getTime());
  assert.equal(ev.dailyPay, 173, '自有时清单日薪应叠加 +8% 自有器材提效');
  assert.equal(ev.netPay, 159, '自有时净收入 = 173 - 材料 14，且免日租');
  const txt = formatJobEligibilityList(partitionAndSortJobs(s, { phase: 'home', city: '兰州' }, JOBS, T0.getTime()), { eligibleLimit: 200, ineligibleLimit: 200 });
  const line = txt.split('\n').find((l) => l.includes(`id:${job.id}`)) || '';
  assert.match(line, /日薪 173 元\/净 159 元/);
  assert.equal(applyWork(s, job.id, T0).expectedPay, 173);
});

test('3.15.0 缺陷7：有熟练度加成时清单日薪与面板分母一致并已减材料', () => {
  const s = baseState();
  s.gear = ['vocal_rig'];
  s.skills.arts = 20; // 熟练度倍率 1.1 → 176 + 自有 14 = 190，净 190 - 14 = 176
  const ov = buildCareerOverview(s, T0, { phase: 'home', currentCity: '兰州' }).jobs.find((j) => j.id === job.id);
  assert.equal(ov.pay, 190);
  const ev = evaluateJobEligibility(s, { phase: 'home', city: '兰州' }, job, T0.getTime());
  assert.equal(ev.dailyPay, 190);
  assert.equal(ev.netPay, 176);
  assert.equal(applyWork(s, job.id, T0).expectedPay, 190);
});
