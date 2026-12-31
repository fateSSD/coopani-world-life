/**
 * 单 290 专项回归（含 R1 盲审返修跨时区红队用例与 P2 回归）：
 * 1. 奈良（nara）第 268 城标签、2 条专属伴手礼（592 -> 594）与 inferStallCategory 强守卫；
 * 2. 《模拟鱼生》月度 8 天带薪休假 / 双休日全边界单测（连休、换岗/早退/取消/兼职/请假不改基准、
 *    DLC3 core-intense 折算 core-normal、外地低薪短活不覆盖高薪常驻基准、30 天过期与 DLC3 ¥200 保底、
 *    在家与旅途放行、生病静养拦截、当日双向互斥、周期奖顺延 +1 天幂等、DLC3 共享 8 天池与老档无损迁移、
 *    跨自然月归零、正面情绪 <= +10 封顶与 ownCash/paid_leave 账本不直发鲸）；
 * 3. R1 跨时区红队（L-P0-1 / L-P1-1 / L-P1-2）：
 *    - 纽约旅途（America/New_York）跨日界同分钟 leave -> work 锁死；
 *    - 奈良旅途（Asia/Tokyo）跨日界同分钟 leave -> work 锁死；
 *    - 奈良旅途（Asia/Tokyo）跨日界同分钟 leave -> take_leave / part_time / start_shift / overtime 全锁死；
 *    - 奈良旅途（Asia/Tokyo）周六 11:00 JST -> 周日 07:30 JST（同一 UTC 日）连休两天 100% 通过；
 * 4. R1 P2 顺修校验（L-P2-1 / L-P2-2 / L-P2-3 / L-P2-4）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CITY_TAGS, CITY_TAGS_COUNT, cityTagOf } from '../src/city-tags.ts';
import { CITY_SPECIALTIES, specialtiesForCity } from '../src/town-life.ts';
import { inferStallCategory } from '../src/farm.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { JOBS, quoteJobPay, localDayEndExclusiveMs } from '../src/jobs.ts';
import {
  PAID_LEAVE_MONTHLY_LIMIT,
  advance,
  applyAct,
  applyBuySpecialty,
  applyPaidLeave,
  applySwitchJob,
  applyWork,
  extendActiveJobCyclesOnPaidLeave,
  freshState,
  isPaidLeaveDay,
  normalize,
  recordCompletedWorkBaseline,
} from '../src/state.ts';
import {
  applyUnifiedPaidLeave,
  buildPaidLeaveView,
  careerPartTimeBoard,
  careerStandardNetPay,
  settleDlcCareerAt,
  startCareerOvertime,
  startCareerPartTime,
  startCareerShift,
  takeCareerLeave,
} from '../src/dlc-career-engine.ts';
import { ensureDlcCareerState } from '../src/dlc-career-types.ts';
import { readLedgerV2 } from '../src/ledger.ts';

const noopHost = {
  log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
  pushEvent: async (e) => e,
  pushDeferred: () => {},
  store: {},
  drainPendingEvents: async () => [],
};

function writeJourneySnapshot(dir, nowIso, { phase = 'home', cityId = 'shanghai', cityName = '上海', timezone = 'Asia/Shanghai', country = 'CN', homeId = 'shanghai', homeName = '上海', tripId = '' } = {}) {
  const payload = {
    v: 2,
    updatedAt: nowIso,
    phase,
    home: { id: homeId, name: homeName },
    city: { id: cityId, name: cityName, timezone, country },
    clock: { worldNow: nowIso, speed: 1 },
    ...(tripId ? { tripId } : {}),
  };
  writeFileSync(join(dir, 'journey-public.json'), JSON.stringify(payload, null, 2), 'utf8');
}

function mkWorld(t, nowIso = '2026-12-26T10:00:00+08:00', extraCfg = {}, journeySpec = null) {
  const dir = mkdtempSync(join(tmpdir(), 'life-290-'));
  let nowMs = Date.parse(nowIso);
  let curJourneySpec = journeySpec ? { ...journeySpec } : {
    phase: 'home', cityId: 'shanghai', cityName: '上海', timezone: 'Asia/Shanghai', country: 'CN',
  };
  writeJourneySnapshot(dir, nowIso, curJourneySpec);
  const world = new LifeWorld({
    cfg: {
      ...LIFE_DEFAULTS(),
      enabled: true,
      hubUrl: '',
      townUrl: '',
      weatherMode: 'builtin',
      updateNoticeEnabled: false,
      ...extraCfg,
    },
    dataDir: dir,
    botName: '小银鱼',
    now: () => new Date(nowMs),
  });
  t.after(async () => {
    try { await world.stop(); } catch { /* ignore */ }
    rmSync(dir, { recursive: true, force: true });
  });
  const tool = (name, args = {}) => world.tools().find((x) => x.name === name).handler(args);
  return {
    world,
    dir,
    tool,
    setNow: (iso) => {
      nowMs = Date.parse(iso);
      writeJourneySnapshot(dir, iso, curJourneySpec);
    },
    setJourney: (spec, iso) => {
      curJourneySpec = { ...curJourneySpec, ...spec };
      const atIso = iso ?? new Date(nowMs).toISOString();
      nowMs = Date.parse(atIso);
      writeJourneySnapshot(dir, atIso, curJourneySpec);
    },
    advanceMs: (ms) => {
      nowMs += ms;
      writeJourneySnapshot(dir, new Date(nowMs).toISOString(), curJourneySpec);
    },
    now: () => new Date(nowMs),
  };
}

function seedDlcCert(state, major, level, nowMs, daysAgo = 14) {
  const c = ensureDlcCareerState(state, nowMs);
  c.certs[major] = {
    level,
    status: 'formal',
    obtainedAtMs: nowMs - daysAgo * 86_400_000,
    expiresAtMs: nowMs + 30 * 86_400_000,
    graceEndsAtMs: 0,
    graceRetakesUsed: 0,
    expiryWarned: false,
  };
  c.domainWorkdays[major] = Math.max(c.domainWorkdays[major] ?? 0, 10);
  return c;
}

/* ================================================================== */
/* 1. 奈良城标签与 2 条伴手礼强守卫                                     */
/* ================================================================== */

test('单 290-1：奈良城标签 268 城与 2 条专属伴手礼（594 条）严格通过 inferStallCategory 强守卫', () => {
  assert.equal(CITY_TAGS_COUNT, 268);
  assert.equal(Object.keys(CITY_TAGS).length, 268);
  const nara = cityTagOf('奈良');
  assert.ok(nara);
  assert.equal(nara.id, 'nara');
  assert.equal(nara.country, 'JP');
  assert.deepEqual([...nara.tags], ['古都', '鹿群', '寺院', '奈良町']);
  assert.equal(nara.isCoastal, false);
  assert.equal(nara.isHistoric, true);
  assert.equal(cityTagOf('奈良市')?.id, 'nara');

  assert.equal(CITY_SPECIALTIES.length, 594);
  const own = CITY_SPECIALTIES.filter((s) => s.city === '奈良');
  assert.equal(own.length, 2);
  assert.equal(specialtiesForCity('奈良').filter((s) => s.city === '奈良').length, 2);

  for (const sp of own) {
    assert.equal(inferStallCategory(sp.name, false), sp.stallCategory, `强守卫失败：${sp.name}`);
  }

  const small = own.find((s) => s.price <= 80);
  const large = own.find((s) => s.price > 80);
  assert.ok(small && large);
  assert.equal(small.name, '柿叶茶点礼盒');
  assert.equal(small.price, 58);
  assert.equal(small.stallCategory, 'food');
  assert.equal(small.bundleCategory, 'travel_souvenir_small');

  assert.equal(large.name, '奈良松烟墨');
  assert.equal(large.price, 138);
  assert.equal(large.stallCategory, 'craft');
  assert.equal(large.bundleCategory, 'travel_shopping');
  assert.equal(large.payRule, 'own_only');
  assert.equal(large.nonResellable, false);

  // >80 高价档禁止动用零花钱
  const t0 = new Date('2026-12-26T04:00:00Z');
  const st = freshState(t0);
  st.money = { ...st.money, ownCash: 0, allowanceCash: 1000, cash: 1000 };
  const denied = applyBuySpecialty(st, large.name, '奈良', t0, undefined, { inTrip: true, tripId: 'nara-1' });
  assert.equal(denied.ok, false);
});

/* ================================================================== */
/* 2. 基础完班基准、连休两天、不改基准的 4 类操作与情绪/ownCash 封顶     */
/* ================================================================== */

test('单 290-2：完整完班写入标准净日薪；连休周六日两天顺畅；换岗/早退/取消/兼职/请假本身不改基准；正面情绪 <= +10 且入 ownCash 不直发鲸', async (t) => {
  const { world, tool, setNow } = mkWorld(t, '2026-12-25T09:00:00+08:00');
  await world.start(noopHost);
  world.state.homeTimezone = 'Asia/Shanghai';
  world.state.lastKnownTimezone = 'Asia/Shanghai';
  Object.assign(world.state.money, { ownCash: 1000, allowanceCash: 500, cash: 1500 });
  world.state.home.monthly = 0;
  world.state.vitals.energy = 100;
  world.state.vitals.food = 100;
  world.state.job.certs = ['厨师证', '电工证'];
  world.state.job.days = 30;
  world.state.skills.cooking = 20;

  // 选一个带材料垫资或标准净日薪明确的正式岗
  const jobDef = JOBS.find((j) => j.id === 'chef_commis') || JOBS.find((j) => j.tier === 'certified' && j.cert === '厨师证');
  assert.ok(jobDef);
  const expectedQuote = quoteJobPay(jobDef, world.state.skills[jobDef.domain] ?? 0, world.state.gear ?? [], {}, 1);
  const expectedStdNet = expectedQuote.netPay;

  // 周五完整完班（掷极高随机品质，但基准必须剔除品质暴击只留标准净日薪）
  const friStart = new Date('2026-12-25T09:00:00+08:00');
  const started = applyWork(world.state, jobDef.name, friStart, 'home');
  assert.equal(started.ok, true, started.reason);
  const friEnd = new Date(friStart.getTime() + (jobDef.minutes + 5) * 60_000);
  advance(world.state, friEnd, { gradeRoll: 0.99, qualityRoll: 0.99 });

  assert.ok(world.state.job.lastCompletedWork);
  assert.equal(world.state.job.lastCompletedWork.dayKey, '2026-12-25');
  assert.equal(world.state.job.lastCompletedWork.jobId, jobDef.id);
  assert.equal(world.state.job.lastCompletedWork.standardNetPay, expectedStdNet);

  // 1) applySwitchJob 换高薪岗不改基准
  const higherJob = JOBS.find((j) => j.cert === '电工证' && !j.cities?.length && !j.equip && j.pay > jobDef.pay)
    || JOBS.find((j) => j.id !== jobDef.id && !j.cities?.length && !j.equip && j.tier === 'odd');
  assert.ok(higherJob);
  const sw = applySwitchJob(world.state, higherJob.name, friEnd, 'home');
  assert.equal(sw.ok, true, sw.reason);
  assert.equal(world.state.job.lastCompletedWork.jobId, jobDef.id, '换岗不得改写 lastCompletedWork');
  assert.equal(world.state.job.lastCompletedWork.standardNetPay, expectedStdNet);

  // 2) 周六（2026-12-26）连休第 1 天
  setNow('2026-12-26T10:00:00+08:00');
  world.state.updatedAt = new Date('2026-12-26T10:00:00+08:00').toISOString();
  world.state.vitals.energy = 60;
  world.state.vitals.food = 80;
  world.persistState();
  const ownBeforeSat = world.state.money.ownCash;
  const allowBeforeSat = world.state.money.allowanceCash;
  const cozyBeforeSat = world.state.moodFacets?.cozy ?? 0;

  // 验证 life.who 周末提示
  const envBefore = world.envPromptVars();
  assert.match(envBefore['life.who'], /周末·余假8\/8天/);

  const satRes = await tool('life_work', { action: 'leave' });
  assert.equal(satRes.ok, true, satRes.text);
  assert.match(satRes.text, /不直发鲸/);
  assert.equal(world.state.money.ownCash, ownBeforeSat + expectedStdNet);
  assert.equal(world.state.money.allowanceCash, allowBeforeSat, '不动用也不发零花钱');
  assert.equal(world.state.vitals.energy, 60, '普通带薪假不凭空刷精力');
  const cozyGain = (world.state.moodFacets?.cozy ?? 0) - cozyBeforeSat;
  assert.ok(cozyGain > 0 && cozyGain <= 10, `单次正面情绪增幅须 <= +10，实际 +${cozyGain}`);
  assert.ok(world.state.moodlets.some((m) => m.id === 'm-paid-leave-2026-12-26'));
  assert.equal(world.state.job.lastCompletedWork.dayKey, '2026-12-25', '请假本身不得改写基准');
  assert.equal(world.state.whale?.wages?.length ?? 0, 0, '不产生直发鲸记录');

  // 核查账本 purpose === 'paid_leave' & account === 'own'
  const ledgerRows = readLedgerV2(world.opts.dataDir);
  const plRow = ledgerRows.find((r) => r.purpose === 'paid_leave');
  assert.ok(plRow, '账本应写入 purpose=paid_leave 记录');
  assert.equal(plRow.account, 'own');
  assert.equal(plRow.amount, expectedStdNet);
  assert.equal(plRow.ownDelta, expectedStdNet);

  // 3) 周日（2026-12-27）连休第 2 天（物理昨天没上班，仍顺畅生效）
  setNow('2026-12-27T10:00:00+08:00');
  const envSun = world.envPromptVars();
  assert.match(envSun['life.who'], /周末·余假7\/8天/);
  const sunRes = await tool('life_work', { action: 'leave' });
  assert.equal(sunRes.ok, true, sunRes.text);
  assert.equal(world.state.money.ownCash, ownBeforeSat + expectedStdNet * 2);
  assert.deepEqual(world.state.job.paidLeave?.days, ['2026-12-26', '2026-12-27']);
  assert.match(world.envPromptVars()['life.who'], /今日带薪假/);

  // 4) 周一（2026-12-28）开工 <30 分钟取消、>=30 分钟早退均不改基准
  const monStart = new Date('2026-12-28T09:00:00+08:00');
  world.state.vitals.energy = 90;
  const oddJob = JOBS.find((j) => j.tier === 'odd');
  assert.equal(applyWork(world.state, oddJob.name, monStart, 'home').ok, true);
  // <30m 取消
  applyAct(world.state, 'cancel', new Date(monStart.getTime() + 10 * 60_000));
  assert.equal(world.state.job.lastCompletedWork.jobId, jobDef.id, '<30m 取消不得改写基准');
  // >=30m 早退六折
  assert.equal(applyWork(world.state, oddJob.name, new Date(monStart.getTime() + 15 * 60_000), 'home').ok, true);
  applyAct(world.state, 'cancel', new Date(monStart.getTime() + 65 * 60_000));
  assert.equal(world.state.job.lastCompletedWork.jobId, jobDef.id, '>=30m 早退不得改写基准');
});

/* ================================================================== */
/* 3. DLC3 core-intense 折算 core-normal & 兼职不改基准                 */
/* ================================================================== */

test('单 290-3：DLC3 core-intense 完班折算同专业 core-normal 标准净日薪；兼职完单不改基准', () => {
  const t0 = new Date('2026-12-20T09:00:00+08:00');
  const st = freshState(t0);
  st.homeTimezone = 'Asia/Shanghai';
  st.lastKnownTimezone = 'Asia/Shanghai';
  st.money = { ...st.money, ownCash: 2000, allowanceCash: 0, cash: 2000 };
  st.vitals.energy = 100;
  st.vitals.food = 100;
  st.gear = ['sewing'];
  st.skills.craft = 40;
  const c = seedDlcCert(st, 'craft', 'senior', t0.getTime());

  // 开一单 craft-core-intense（底薪 650，垫料 34）
  const rIntense = startCareerShift(st, 'craft', 'craft-core-intense', t0, { rng: () => 0.99 });
  assert.equal(rIntense.ok, true, rIntense.reason);
  const activeShift = structuredClone(c.activeShift);
  const expectedNormalNet = careerStandardNetPay(c, activeShift);

  // 对比直接构造 core-normal 标准净日薪
  const normalShift = { ...activeShift, shiftId: 'craft-core-normal', mode: 'normal', lockedBasePay: 520, materialPaid: 24 };
  assert.equal(expectedNormalNet, careerStandardNetPay(c, normalShift), 'core-intense 必须折算为同专业 core-normal 标准净日薪');
  assert.ok(expectedNormalNet < 650 - 34, `折算值 ¥${expectedNormalNet} 应低于 core-intense 纯底薪净额`);

  // 结算完班（随机 roll=0.99 臻品，仍只记录标准净日薪）
  settleDlcCareerAt(st, new Date(activeShift.baseEndsAtMs + 60_000), { rng: () => 0.99 });
  assert.equal(st.job.lastCompletedWork?.source, 'career');
  assert.equal(st.job.lastCompletedWork?.standardNetPay, expectedNormalNet);

  // 兼职完单不得改写基准
  const tPart = new Date('2026-12-21T10:00:00+08:00');
  st.vitals.energy = 100;
  const offer = careerPartTimeBoard('2026-12-21')[0];
  assert.equal(startCareerPartTime(st, offer.id, tPart, { rng: () => 0.5 }).ok, true);
  settleDlcCareerAt(st, new Date(tPart.getTime() + (offer.minutes + 5) * 60_000), { rng: () => 0.5 });
  assert.equal(st.job.lastCompletedWork?.standardNetPay, expectedNormalNet, '兼职完单不得改写基准');
});

/* ================================================================== */
/* 4. 外地低薪短活不覆盖常驻高薪基准；旅途放行 & 生病禁止               */
/* ================================================================== */

test('单 290-4：外地低薪短活不覆盖 30 天内高薪常驻基准；在家/staying/traveling 均放行；生病静养禁止请假不扣额度', async () => {
  const t0 = new Date('2026-12-20T09:00:00+08:00');
  const st = freshState(t0);
  st.homeTimezone = 'Asia/Shanghai';
  st.lastKnownTimezone = 'Asia/Shanghai';
  st.money = { ...st.money, ownCash: 1000, allowanceCash: 0, cash: 1000 };
  st.vitals.energy = 100;
  st.vitals.food = 100;

  // 先建立 30 天内高薪常驻基准（¥360）
  recordCompletedWorkBaseline(st, {
    dayKey: '2026-12-18', source: 'work', jobId: 'chef_commis', jobName: '厨师', standardNetPay: 360, place: 'home',
  });

  // 找一个纯外地短活（place === 'destination' && !cities）
  const destJob = JOBS.find((j) => j.place === 'destination' && !(j.cities && j.cities.length > 0));
  assert.ok(destJob, '职业表应存在纯外地短活');
  assert.ok(destJob.pay < 360);

  const started = applyWork(st, destJob.name, t0, 'staying', undefined, '奈良');
  assert.equal(started.ok, true, started.reason);
  advance(st, new Date(t0.getTime() + (destJob.minutes + 5) * 60_000));
  assert.equal(st.job.lastCompletedWork?.standardNetPay, 360, '纯外地低薪短活不得覆盖 30 天内高薪常驻基准');
  assert.equal(st.job.lastCompletedWork?.jobName, '厨师');

  // staying & traveling 均放行请假
  const rStay = applyPaidLeave(st, new Date('2026-12-21T10:00:00+08:00'), { phase: 'staying' });
  assert.equal(rStay.ok, true, rStay.reason);
  assert.equal(rStay.pay, 360);

  const rTravel = applyPaidLeave(st, new Date('2026-12-22T10:00:00+08:00'), { phase: 'traveling' });
  assert.equal(rTravel.ok, true, rTravel.reason);
  assert.equal(rTravel.pay, 360);

  // 生病静养期间禁止请假且不消耗额度
  const sickNow = new Date('2026-12-23T10:00:00+08:00');
  st.conditions.push({
    id: 'cold',
    since: sickNow.toISOString(),
    until: new Date(sickNow.getTime() + 24 * 3_600_000).toISOString(),
    text: '感冒静养中',
  });
  const ownBeforeSick = st.money.ownCash;
  const rSick = applyPaidLeave(st, sickNow, { phase: 'home' });
  assert.equal(rSick.ok, false);
  assert.match(rSick.reason, /生病|静养/);
  assert.equal(st.money.ownCash, ownBeforeSick, '生病拒单不发薪');
  assert.equal(st.job.paidLeave?.days.includes('2026-12-23'), false, '生病拒单不扣额度');
});

/* ================================================================== */
/* 5. 30 天过期拒单与 DLC3 ¥200 保底；当日双向互斥                     */
/* ================================================================== */

test('单 290-5：30 天过期基础模式拒单，开启 DLC3 达标资格仍保底 ¥200；本体/带薪假/DLC3 正式班/续班/兼职双向互斥', () => {
  const today = new Date('2026-12-31T10:00:00+08:00');
  const stBase = freshState(today);
  stBase.homeTimezone = 'Asia/Shanghai';
  stBase.lastKnownTimezone = 'Asia/Shanghai';
  stBase.money = { ...stBase.money, ownCash: 500, allowanceCash: 0, cash: 500 };
  recordCompletedWorkBaseline(stBase, {
    dayKey: '2026-11-29', source: 'work', jobId: 'dishwasher', jobName: '洗碗工', standardNetPay: 100, place: 'home',
  }); // 距 2026-12-31 为 32 天 > 30 天

  const rExpBase = applyUnifiedPaidLeave(stBase, today, { dlcCareerAcademyEnabled: false });
  assert.equal(rExpBase.ok, false);
  assert.match(rExpBase.reason, /超过 30 天/);
  assert.equal(stBase.money.ownCash, 500);

  // 开启 DLC3 且达资质点（>=2 分）+ 防白嫖门槛 -> 即使基准过期仍保底 ¥200 + 学院增益
  const stDlc = freshState(today);
  stDlc.homeTimezone = 'Asia/Shanghai';
  stDlc.lastKnownTimezone = 'Asia/Shanghai';
  stDlc.money = { ...stDlc.money, ownCash: 500, allowanceCash: 0, cash: 500 };
  stDlc.vitals.energy = 60;
  recordCompletedWorkBaseline(stDlc, {
    dayKey: '2026-11-29', source: 'work', jobId: 'dishwasher', jobName: '洗碗工', standardNetPay: 100, place: 'home',
  });
  const c = seedDlcCert(stDlc, 'craft', 'senior', today.getTime());
  c.fatigue.byMajor.craft = 40;
  const rExpDlc = applyUnifiedPaidLeave(stDlc, today, { dlcCareerAcademyEnabled: true });
  assert.equal(rExpDlc.ok, true, rExpDlc.reason);
  assert.equal(rExpDlc.pay, 200);
  assert.equal(rExpDlc.academyBoostApplied, true);
  assert.equal(stDlc.money.ownCash, 700);
  assert.equal(stDlc.vitals.energy, 80);

  // 当日双向互斥：已请基础带薪假（非学院增益）同样锁死本体打工 + DLC3 正式班 + 续班 + 兼职
  const stLock = freshState(today);
  stLock.homeTimezone = 'Asia/Shanghai';
  stLock.lastKnownTimezone = 'Asia/Shanghai';
  stLock.money = { ...stLock.money, ownCash: 1000, allowanceCash: 0, cash: 1000 };
  stLock.vitals.energy = 100;
  stLock.gear = ['sewing'];
  seedDlcCert(stLock, 'craft', 'junior', today.getTime()); // 仅 1 资质点 -> 无学院增益，仅走基础带薪假
  recordCompletedWorkBaseline(stLock, {
    dayKey: '2026-12-30', source: 'work', jobId: 'dishwasher', jobName: '洗碗工', standardNetPay: 110, place: 'home',
  });
  const rLeave = applyUnifiedPaidLeave(stLock, today, { dlcCareerAcademyEnabled: true });
  assert.equal(rLeave.ok, true, rLeave.reason);
  assert.equal(rLeave.academyBoostApplied, false);
  assert.equal(isPaidLeaveDay(stLock, '2026-12-31'), true);
  assert.equal(applyWork(stLock, '洗碗工', today, 'home').ok, false);
  assert.equal(startCareerShift(stLock, 'craft', 'craft-unlicensed-odd', today, { rng: () => 0.5 }).ok, false);
  assert.equal(startCareerPartTime(stLock, careerPartTimeBoard('2026-12-31')[0].id, today, { rng: () => 0.5 }).ok, false);
  assert.equal(startCareerOvertime(stLock, 60, today, { rng: () => 0.5 }).ok, false);
  assert.equal(takeCareerLeave(stLock, 'craft', today, { rng: () => 0.5 }).ok, false);
});

/* ================================================================== */
/* 6. 周期奖截止日顺延 +1 天幂等、DLC3 共享 8 天池、老档迁移与跨月归零  */
/* ================================================================== */

test('单 290-6：周期奖截止日顺延 +1 天且同日幂等（shiftsDone 不变）；老档 dlcCareer.leave 无损并入 8 天池不叠加；跨自然月归零', () => {
  const sat = new Date('2026-12-26T10:00:00+08:00');
  const st = freshState(sat);
  st.homeTimezone = 'Asia/Shanghai';
  st.lastKnownTimezone = 'Asia/Shanghai';
  st.money = { ...st.money, ownCash: 1000, allowanceCash: 0, cash: 1000 };
  st.job.certs = ['厨师证'];
  recordCompletedWorkBaseline(st, {
    dayKey: '2026-12-25', source: 'work', jobId: 'chef_commis', jobName: '厨师', standardNetPay: 320, place: 'home',
  });
  st.jobCycleProgress = {
    cert_chef: {
      shiftsDone: 2,
      startedAtMs: Date.parse('2026-12-24T09:00:00+08:00'),
      expiresAtMs: localDayEndExclusiveMs('2026-12-27'),
      startedDay: '2026-12-24',
      expiresDay: '2026-12-27',
      windowDays: 4,
    },
  };

  // 周六请假：expiresDay 2026-12-27 -> 2026-12-28，shiftsDone 保持 2
  const rSat = applyPaidLeave(st, sat);
  assert.equal(rSat.ok, true, rSat.reason);
  assert.deepEqual(rSat.extendedCycleKeys, ['cert_chef']);
  assert.equal(st.jobCycleProgress.cert_chef.expiresDay, '2026-12-28');
  assert.equal(st.jobCycleProgress.cert_chef.shiftsDone, 2);
  assert.equal(st.jobCycleProgress.cert_chef.lastExtendedOnDay, '2026-12-26');

  // 同日再次调用顺延函数：严格幂等
  assert.deepEqual(extendActiveJobCyclesOnPaidLeave(st, '2026-12-26'), []);
  assert.equal(st.jobCycleProgress.cert_chef.expiresDay, '2026-12-28');

  // 周日续休：2026-12-28 -> 2026-12-29，连休双休不断档
  const rSun = applyPaidLeave(st, new Date('2026-12-27T10:00:00+08:00'));
  assert.equal(rSun.ok, true, rSun.reason);
  assert.equal(st.jobCycleProgress.cert_chef.expiresDay, '2026-12-29');
  assert.equal(st.jobCycleProgress.cert_chef.shiftsDone, 2);

  // 老档迁移：已有 dlcCareer.leave 3 天（2026-12），normalize 后无损并入 8 天总池，仅剩 5 天（不叠加为 11 天）
  const legacyRaw = freshState(new Date('2026-12-10T10:00:00+08:00'));
  legacyRaw.homeTimezone = 'Asia/Shanghai';
  legacyRaw.lastKnownTimezone = 'Asia/Shanghai';
  const cLegacy = seedDlcCert(legacyRaw, 'craft', 'senior', Date.parse('2026-12-10T10:00:00+08:00'));
  seedDlcCert(legacyRaw, 'cooking', 'senior', Date.parse('2026-12-10T10:00:00+08:00'));
  cLegacy.leave = {
    monthKey: '2026-12',
    usedTotal: 3,
    usedByMajor: { craft: 3 },
    leaveDays: ['2026-12-01', '2026-12-02', '2026-12-03'],
  };
  delete legacyRaw.job.paidLeave;
  recordCompletedWorkBaseline(legacyRaw, {
    dayKey: '2026-12-09', source: 'work', jobId: 'chef_commis', jobName: '厨师', standardNetPay: 300, place: 'home',
  });

  const migrated = normalize(legacyRaw, new Date('2026-12-10T10:00:00+08:00'));
  assert.deepEqual(migrated.job.paidLeave?.days, ['2026-12-01', '2026-12-02', '2026-12-03']);
  assert.equal(migrated.job.paidLeave?.academyBoostUsed, 3);

  const viewBefore = buildPaidLeaveView(migrated, '2026-12-10', { dlcCareerAcademyEnabled: true, nowMs: Date.parse('2026-12-10T10:00:00+08:00') });
  assert.equal(viewBefore.used, 3);
  assert.equal(viewBefore.remaining, 5);
  assert.equal(viewBefore.academyBoostCap, 3); // 4 分 -> 3 天阶梯

  // 再休 5 天（12-10 ~ 12-14）填满 8 天硬顶（第 4~8 天均无学院增益，仅普通带薪假），第 9 天（12-15）被拒
  for (let d = 10; d <= 14; d += 1) {
    const dt = new Date(`2026-12-${String(d).padStart(2, '0')}T10:00:00+08:00`);
    const res = applyUnifiedPaidLeave(migrated, dt, { dlcCareerAcademyEnabled: true });
    assert.equal(res.ok, true, `12-${d} 应成功：${res.reason}`);
    assert.equal(res.academyBoostApplied, false, '学院 3 次增益已满，后续 5 天不重复触发学院增益');
    assert.equal(res.pay, 300);
  }
  const r9th = applyUnifiedPaidLeave(migrated, new Date('2026-12-15T10:00:00+08:00'), { dlcCareerAcademyEnabled: true });
  assert.equal(r9th.ok, false, '单自然月硬顶 8 天，第 9 天必须拒绝');
  assert.match(r9th.reason, /8 天带薪假已全部用完/);

  // 跨自然月（2027-01-01）自动归零不结转，基准仍在 30 天内（12-09 到 01-01 为 23 天）
  const rNextMonth = applyUnifiedPaidLeave(migrated, new Date('2027-01-01T10:00:00+08:00'), { dlcCareerAcademyEnabled: true });
  assert.equal(rNextMonth.ok, true, rNextMonth.reason);
  assert.equal(rNextMonth.usedThisMonth, 1);
  assert.equal(rNextMonth.remainingThisMonth, PAID_LEAVE_MONTHLY_LIMIT - 1);
  assert.equal(rNextMonth.academyBoostApplied, true, '跨月后学院增益次数同步重置');
  assert.equal(rNextMonth.pay, 300, '有基础基准 ¥300 时与 ¥200 取高得 ¥300');
});

/* ================================================================== */
/* 7. R1 跨时区红队 #1：纽约旅途跨日界同分钟 leave -> work 锁死         */
/* ================================================================== */

test('单 290-7（跨时区红队 #1）：上海主机跨日界 + 纽约旅途（2026-12-26 15:00 EST / 12-27 04:00 +08:00）同分钟 leave -> work 严格拦截', async (t) => {
  // 2026-12-27T04:00:00+08:00 == 2026-12-26T20:00:00Z == 2026-12-26 15:00 America/New_York
  const nyIso = '2026-12-27T04:00:00+08:00';
  const { world, tool } = mkWorld(t, nyIso, {}, {
    phase: 'staying', cityId: 'new_york', cityName: '纽约', timezone: 'America/New_York', country: 'US', tripId: 'trip-ny-1',
  });
  await world.start(noopHost);
  world.state.home.monthly = 0;
  Object.assign(world.state.money, { ownCash: 1000, allowanceCash: 0, cash: 1000 });
  world.state.vitals.energy = 100;
  world.state.vitals.food = 100;
  const destJob = JOBS.find((j) => j.place === 'destination' && !(j.cities && j.cities.length > 0));
  assert.ok(destJob);
  world.state.job.id = destJob.id;
  world.state.job.what = destJob.name;
  recordCompletedWorkBaseline(world.state, {
    dayKey: '2026-12-24', source: 'work', jobId: 'chef_commis', jobName: '厨师', standardNetPay: 300, place: 'home',
  });

  const leaveRes = await tool('life_work', { action: 'leave' });
  assert.equal(leaveRes.ok, true, leaveRes.text);
  assert.equal(world.state.money.ownCash, 1300);
  assert.equal(world.state.job.lastAt, '2026-12-26', '应按纽约当地自然日 2026-12-26 落盘');
  assert.deepEqual(world.state.job.paidLeave?.days, ['2026-12-26']);

  // 同分钟立刻调 life_work(action="work")：必须被拦截且不开工不发钱
  const workRes = await tool('life_work', { action: 'work', what: destJob.name });
  assert.match(workRes.text, /带薪假|已经请过/);
  assert.equal(world.state.activity, null, '拦截后不得开启工作读条');
  assert.equal(world.state.money.ownCash, 1300, '拦截后不得额外入账');
  assert.match(world.envPromptVars()['life.who'], /今日带薪假/, 'life.who 须按宠物当地钟显示今日带薪假');
});

/* ================================================================== */
/* 8. R1 跨时区红队 #2：UTC + 奈良旅途跨日界同分钟 leave -> work 锁死   */
/* ================================================================== */

test('单 290-8（跨时区红队 #2）：UTC 主机 + 奈良旅途（2026-12-26T22:30:00Z = 2026-12-27 07:30 JST）同分钟 leave -> work 严格拦截', async (t) => {
  const naraIso = '2026-12-26T22:30:00Z';
  const { world, tool } = mkWorld(t, naraIso, {}, {
    phase: 'staying', cityId: 'nara', cityName: '奈良', timezone: 'Asia/Tokyo', country: 'JP', tripId: 'trip-nara-1',
  });
  await world.start(noopHost);
  world.state.home.monthly = 0;
  Object.assign(world.state.money, { ownCash: 1000, allowanceCash: 0, cash: 1000 });
  world.state.vitals.energy = 100;
  world.state.vitals.food = 100;
  const destJob = JOBS.find((j) => j.place === 'destination' && !(j.cities && j.cities.length > 0));
  assert.ok(destJob);
  world.state.job.id = destJob.id;
  world.state.job.what = destJob.name;
  recordCompletedWorkBaseline(world.state, {
    dayKey: '2026-12-25', source: 'work', jobId: 'chef_commis', jobName: '厨师', standardNetPay: 300, place: 'home',
  });

  const leaveRes = await tool('life_work', { action: 'leave' });
  assert.equal(leaveRes.ok, true, leaveRes.text);
  assert.equal(world.state.money.ownCash, 1300);
  assert.equal(world.state.job.lastAt, '2026-12-27', '应按奈良当地自然日 2026-12-27 落盘');
  assert.deepEqual(world.state.job.paidLeave?.days, ['2026-12-27']);

  const workRes = await tool('life_work', { action: 'work', what: destJob.name });
  assert.match(workRes.text, /带薪假|已经请过/);
  assert.equal(world.state.activity, null);
  assert.equal(world.state.money.ownCash, 1300);
});

/* ================================================================== */
/* 9. R1 跨时区红队 #3：UTC + 奈良旅途同分钟 leave -> DLC3 全入口锁死   */
/* ================================================================== */

test('单 290-9（跨时区红队 #3）：UTC + 奈良旅途（2026-12-26T22:30:00Z = 12-27 07:30 JST）同分钟 leave -> take_leave/part_time/start_shift/overtime 全部拦截', async (t) => {
  const naraIso = '2026-12-26T22:30:00Z';
  const { world, tool, now } = mkWorld(t, naraIso, { dlcCareerAcademyEnabled: true }, {
    phase: 'staying', cityId: 'nara', cityName: '奈良', timezone: 'Asia/Tokyo', country: 'JP', tripId: 'trip-nara-2',
  });
  await world.start(noopHost);
  world.state.home.monthly = 0;
  Object.assign(world.state.money, { ownCash: 1000, allowanceCash: 0, cash: 1000 });
  world.state.vitals.energy = 100;
  world.state.vitals.food = 100;
  world.state.gear = ['sewing'];
  seedDlcCert(world.state, 'craft', 'senior', Date.parse(naraIso));
  recordCompletedWorkBaseline(world.state, {
    dayKey: '2026-12-25', source: 'work', jobId: 'chef_commis', jobName: '厨师', standardNetPay: 300, place: 'home',
  });

  // 先走 life_work(leave) 领当日假薪（¥300，落盘 2026-12-27）
  const leaveRes = await tool('life_work', { action: 'leave' });
  assert.equal(leaveRes.ok, true, leaveRes.text);
  assert.equal(world.state.money.ownCash, 1300);
  assert.deepEqual(world.state.job.paidLeave?.days, ['2026-12-27']);

  // 1) 同分钟 life_career(take_leave) 必须被拦截，不得双领 ¥300 -> ¥600
  const careerLeaveRes = await tool('life_career', { action: 'take_leave', major: 'craft' });
  assert.match(careerLeaveRes.text, /带薪休假|带薪假|不能重复请假/);
  assert.equal(world.state.money.ownCash, 1300, '严禁同分钟双领假薪');

  // 2) 同分钟 life_career(part_time) 必须被拦截
  const ptOffer = careerPartTimeBoard('2026-12-27')[0];
  const ptRes = await tool('life_career', { action: 'part_time', offerId: ptOffer.id });
  assert.match(ptRes.text, /带薪假|休假|休整|无法接兼职/);
  assert.equal(world.state.dlcCareer?.activePartTime ?? null, null, '拦截后不得开启兼职');

  // 3) 同分钟 life_career(start_shift) 必须被拦截
  const shiftRes = await tool('life_career', { action: 'start_shift', major: 'craft', shiftId: 'craft-unlicensed-odd' });
  assert.match(shiftRes.text, /带薪假|休假|休整/);
  assert.equal(world.state.dlcCareer?.activeShift ?? null, null, '拦截后不得开启正式班');

  // 4) 同分钟 startCareerOvertime（传入宠物当地 dayKey）同样拦截
  const otRes = startCareerOvertime(world.state, 60, now(), { dayKey: '2026-12-27', rng: () => 0.5 });
  assert.equal(otRes.ok, false);
  assert.equal(world.state.money.ownCash, 1300);
});

/* ================================================================== */
/* 10. R1 跨时区红队 #4：UTC + 奈良旅途周六 11:00 JST -> 周日 07:30 JST 连休 */
/* ================================================================== */

test('单 290-10（跨时区红队 #4）：UTC + 奈良旅途周六 11:00 JST -> 周日 07:30 JST（同一 UTC 日 12-26）连休两天 100% 通过', async (t) => {
  const satJstIso = '2026-12-26T02:00:00Z'; // 2026-12-26 11:00 JST（周六）
  const sunJstIso = '2026-12-26T22:30:00Z'; // 2026-12-27 07:30 JST（周日，但 UTC 仍是 2026-12-26！）
  const { world, tool, setNow } = mkWorld(t, satJstIso, {}, {
    phase: 'staying', cityId: 'nara', cityName: '奈良', timezone: 'Asia/Tokyo', country: 'JP', tripId: 'trip-nara-weekend',
  });
  await world.start(noopHost);
  world.state.home.monthly = 0;
  Object.assign(world.state.money, { ownCash: 1000, allowanceCash: 0, cash: 1000 });
  world.state.vitals.energy = 80;
  world.state.vitals.food = 80;
  recordCompletedWorkBaseline(world.state, {
    dayKey: '2026-12-25', source: 'work', jobId: 'chef_commis', jobName: '厨师', standardNetPay: 300, place: 'home',
  });

  // 周六 11:00 JST 请假
  const rSat = await tool('life_work', { action: 'leave' });
  assert.equal(rSat.ok, true, rSat.text);
  assert.equal(world.state.money.ownCash, 1300);
  assert.deepEqual(world.state.job.paidLeave?.days, ['2026-12-26']);

  // 周日 07:30 JST（22:30Z）连休次日：严禁被 UTC hostDay (2026-12-26) 误拦截！
  setNow(sunJstIso);
  const rSun = await tool('life_work', { action: 'leave' });
  assert.equal(rSun.ok, true, `周日 07:30 JST 连休次日不得被 hostDay 误拦截：${rSun.text}`);
  assert.equal(world.state.money.ownCash, 1600);
  assert.deepEqual(world.state.job.paidLeave?.days, ['2026-12-26', '2026-12-27']);
});

/* ================================================================== */
/* 11. R1 P2 顺修校验：降级原因文案、休假日 switchForTomorrow 文案与 phase 透传 */
/* ================================================================== */

test('单 290-11（R1 P2 顺修）：不达标专业降级说明、休假日切常做职业不误报已出工、toolCareer 透传 phase', async (t) => {
  // L-P2-1 & L-P2-3(phase): 奈良旅途 staying 下调 life_career(take_leave, major='craft')，craft 仅初级 1 分不达学院增益门槛 -> 降级为普通带薪假并写明原因
  const tIso = '2026-12-26T02:00:00Z'; // 2026-12-26 11:00 JST
  const { world: wCareer, tool: careerTool } = mkWorld(t, tIso, { dlcCareerAcademyEnabled: true }, {
    phase: 'staying', cityId: 'nara', cityName: '奈良', timezone: 'Asia/Tokyo', country: 'JP', tripId: 'trip-nara-p2',
  });
  await wCareer.start(noopHost);
  Object.assign(wCareer.state.money, { ownCash: 500, allowanceCash: 0, cash: 500 });
  seedDlcCert(wCareer.state, 'craft', 'junior', Date.parse(tIso)); // 仅 1 资质点（门槛 >= 2）
  recordCompletedWorkBaseline(wCareer.state, {
    dayKey: '2026-12-25', source: 'work', jobId: 'chef_commis', jobName: '厨师', standardNetPay: 280, place: 'home',
  });
  const resDowngrade = await careerTool('life_career', { action: 'take_leave', major: 'craft' });
  assert.equal(wCareer.state.money.ownCash, 780, '降级为普通带薪假应按基准 ¥280 发放');
  assert.match(resDowngrade.text, /普通带薪假/, '回执须说明已按普通带薪假办理');
  assert.match(resDowngrade.text, /手艺|资质点/, '回执须说明所选专业未触发学院增益的具体原因');

  // L-P2-3(switchForTomorrow): 居家带薪休假日，切常做职业命中 switchForTomorrow 时文案写「今天已带薪休假，已先将」而非「今天已经出过工了」
  const { world: wHome, tool: homeTool } = mkWorld(t, '2026-12-26T10:00:00+08:00');
  await wHome.start(noopHost);
  Object.assign(wHome.state.money, { ownCash: 1000, allowanceCash: 0, cash: 1000 });
  wHome.state.job.certs = ['厨师证'];
  const j1 = JOBS.find((j) => j.tier === 'odd');
  const j2 = JOBS.find((j) => j.id === 'chef_commis') || JOBS.find((j) => j.tier === 'certified' && j.cert === '厨师证');
  assert.ok(j1 && j2);
  wHome.state.job.id = j1.id;
  wHome.state.job.what = j1.name;
  recordCompletedWorkBaseline(wHome.state, {
    dayKey: '2026-12-25', source: 'work', jobId: j1.id, jobName: j1.name, standardNetPay: 100, place: 'home',
  });
  const lv = await homeTool('life_work', { action: 'leave' });
  assert.equal(lv.ok, true, lv.text);
  const swTomorrow = await homeTool('life_work', { action: 'work', what: j2.name });
  assert.match(swTomorrow.text, /今天已带薪休假，已先将常做职业切换为/);
  assert.doesNotMatch(swTomorrow.text, /今天已经出过工了/);
});
