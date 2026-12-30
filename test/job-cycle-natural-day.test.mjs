import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  JOBS,
  addCalendarDays,
  buildJobCycleViews,
  evaluateCycleWindow,
  evaluateJobEligibility,
  isValidDayKey,
  jobCycleSpecOf,
  localDayEndExclusiveMs,
  resolveJobCycleEntry,
} from '../src/jobs.ts';
import {
  advance,
  applyWork,
  freshState,
  localDateKey,
  normalize,
  snapshot,
} from '../src/state.ts';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';

function prepState(now, opts = {}) {
  const s = normalize(freshState(now), now);
  s.money.ownCash = 5000;
  s.money.allowanceCash = 500;
  s.money.cash = 5500;
  s.job.days = 80;
  s.job.certs = opts.certs ?? ['护工证', '驾照', '商用飞行执照', '音乐执业证', '美术执业证', '健康证'];
  s.gear = opts.gear ?? ['car_sedan', 'piano_key', 'easel_set', 'flight_kit'];
  s.knowledge = 120;
  if (s.knowledgeSystem?.allocated) {
    for (const k of Object.keys(s.knowledgeSystem.allocated)) s.knowledgeSystem.allocated[k] = 80;
  }
  s.vitals = { food: 95, energy: 95, clean: 95, fun: 90, social: 90 };
  return s;
}

function runShift(state, job, startDate, opts = {}) {
  state.vitals = { food: 95, energy: 95, clean: 95, fun: 90, social: 90 };
  const startRes = applyWork(
    state,
    job.id,
    startDate,
    opts.phase ?? 'home',
    undefined,
    opts.city ?? '兰州',
    opts.extraJobs,
  );
  assert.equal(startRes.ok, true, `applyWork(${job.id}) 失败: ${startRes.reason}`);
  const endDate = opts.endDate ?? new Date(startDate.getTime() + (job.minutes + 5) * 60_000);
  const advRes = advance(state, endDate, {
    phase: opts.phase ?? 'home',
    inTrip: Boolean(opts.inTrip),
    extraJobs: opts.extraJobs,
    gradeRoll: 0.6,
  });
  return { startRes, advRes, endDate };
}

test('周期奖自然日 · 1. 跨零点前 1 分钟有效 vs 跨零点后 1 分钟过期重置', () => {
  const job = JOBS.find((j) => j.cert === '护工证' && (!j.cities || j.cities.length === 0));
  assert.ok(job);
  const spec = jobCycleSpecOf(job);
  assert.deepEqual(spec, { groupKey: 'cert_caregiver', cycleShifts: 3, windowDays: 4, bonusAmount: 105 });

  // 场景 A：第 1 班 2026-12-31 09:00（3班/4天，expiresDay=2027-01-03）；第 3 班在 2027-01-03 23:59:00 开工（跨零点前 1 分钟）
  const sA = prepState(new Date('2026-12-31T08:00:00+08:00'));
  runShift(sA, job, new Date('2026-12-31T09:00:00+08:00'));
  assert.equal(sA.jobCycleProgress?.[spec.groupKey]?.startedDay, '2026-12-31');
  assert.equal(sA.jobCycleProgress?.[spec.groupKey]?.expiresDay, '2027-01-03');
  assert.equal(sA.jobCycleProgress?.[spec.groupKey]?.shiftsDone, 1);

  runShift(sA, job, new Date('2027-01-01T10:00:00+08:00'));
  assert.equal(sA.jobCycleProgress?.[spec.groupKey]?.shiftsDone, 2);

  // 第 3 班 2027-01-03 23:59:00 开工，归属开工日 2027-01-03 -> 达标领奖
  const rA = runShift(sA, job, new Date('2027-01-03T23:59:00+08:00'));
  assert.equal(rA.advRes.cycleBonuses?.length, 1);
  assert.equal(rA.advRes.cycleBonuses[0].bonus, 105);
  assert.equal(sA.jobCycleProgress?.[spec.groupKey], undefined);

  // 场景 B：第 3 班在 2027-01-03 当天开工并在 23:59:00（零点前 1 分钟）完班同样达标
  const sB = prepState(new Date('2026-12-31T08:00:00+08:00'));
  runShift(sB, job, new Date('2026-12-31T09:00:00+08:00'));
  runShift(sB, job, new Date('2027-01-01T10:00:00+08:00'));
  const endB = new Date('2027-01-03T23:59:00+08:00');
  const startB = new Date(endB.getTime() - (job.minutes + 5) * 60_000);
  const rB = runShift(sB, job, startB, { endDate: endB });
  assert.equal(rB.advRes.cycleBonuses?.length, 1);

  // 场景 C：第 3 班在 2027-01-04 00:01:00 开工（跨零点后 1 分钟）-> 判过期重置为 1/3，新截止 2027-01-07
  const sC = prepState(new Date('2026-12-31T08:00:00+08:00'));
  runShift(sC, job, new Date('2026-12-31T09:00:00+08:00'));
  runShift(sC, job, new Date('2027-01-01T10:00:00+08:00'));
  const rC = runShift(sC, job, new Date('2027-01-04T00:01:00+08:00'));
  assert.equal(rC.advRes.cycleBonuses, undefined);
  assert.equal(sC.jobCycleProgress?.[spec.groupKey]?.shiftsDone, 1);
  assert.equal(sC.jobCycleProgress?.[spec.groupKey]?.startedDay, '2027-01-04');
  assert.equal(sC.jobCycleProgress?.[spec.groupKey]?.expiresDay, '2027-01-07');
});

test('周期奖自然日 · 2. 不再卡精确钟点（第 4 自然日晚于首班时刻完班仍达标）', () => {
  const job = JOBS.find((j) => j.cert === '护工证' && (!j.cities || j.cities.length === 0));
  assert.ok(job);
  const s = prepState(new Date('2026-12-31T07:00:00+08:00'));
  // 首班早上 08:00 开工
  runShift(s, job, new Date('2026-12-31T08:00:00+08:00'));
  runShift(s, job, new Date('2027-01-01T18:00:00+08:00'));
  // 第 4 天晚上 22:00 完班（远晚于首班钟点，但仍在 expiresDay=2027-01-03 内）
  const r3 = runShift(s, job, new Date('2027-01-03T16:00:00+08:00'), {
    endDate: new Date('2027-01-03T22:00:00+08:00'),
  });
  assert.equal(r3.advRes.cycleBonuses?.length, 1);
  assert.equal(r3.advRes.cycleBonuses[0].bonus, 105);
});

test('周期奖自然日 · 3&4. 跨午夜班次归属开工日 + 班中重启 normalize 显式保留 workStartedDay', () => {
  const job = JOBS.find((j) => j.cert === '护工证' && (!j.cities || j.cities.length === 0));
  assert.ok(job);
  const spec = jobCycleSpecOf(job);
  const s = prepState(new Date('2026-12-31T08:00:00+08:00'));
  runShift(s, job, new Date('2026-12-31T09:00:00+08:00'));
  runShift(s, job, new Date('2027-01-01T09:00:00+08:00'));

  // 截止日 2027-01-03 22:30 开第 3 班
  s.vitals = { food: 95, energy: 95, clean: 95, fun: 90, social: 90 };
  const start = applyWork(s, job.id, new Date('2027-01-03T22:30:00+08:00'), 'home');
  assert.equal(start.ok, true);
  assert.equal(s.activity?.workStartedDay, '2027-01-03');

  // 模拟班中跨零点重启：经 JSON 序列化与 normalize()
  const serialized = JSON.parse(JSON.stringify(s));
  const reloaded = normalize(serialized, new Date('2027-01-04T01:00:00+08:00'));
  assert.equal(reloaded.activity?.workStartedDay, '2027-01-03', 'normalize() 必须显式透传保留 activeTask.workStartedDay');

  // 非法日期格式 workStartedDay 应被 normalize() 过滤，结算时安全回退 aFrom 本地自然日
  const badCopy = JSON.parse(JSON.stringify(s));
  badCopy.activity.workStartedDay = '2027-02-30';
  const badReloaded = normalize(badCopy, new Date('2027-01-04T01:00:00+08:00'));
  assert.equal(badReloaded.activity?.workStartedDay, undefined);
  const advFallback = advance(badReloaded, new Date('2027-01-04T05:30:00+08:00'), { phase: 'home', inTrip: false, gradeRoll: 0.6 });
  assert.equal(advFallback.cycleBonuses?.length, 1, '缺失 workStartedDay 时回退 aFrom 开工自然日仍达标');

  // 正常重启态于次日 05:30 完班，仍归属 2027-01-03 达标领奖
  const advRes = advance(reloaded, new Date('2027-01-04T05:30:00+08:00'), { phase: 'home', inTrip: false, gradeRoll: 0.6 });
  assert.equal(advRes.cycleBonuses?.length, 1);
  assert.equal(reloaded.jobCycleLastAwarded?.[spec.groupKey]?.workDayKey, '2027-01-03');
  assert.equal(reloaded.jobCycleLastAwarded?.[spec.groupKey]?.awardDayKey, '2027-01-04');
});

test('周期奖自然日 · 5. D5 双键分离：凌晨 05:30 发昨日奖后，同日白天新开一轮不误锁且喜报不遮挡新轮', () => {
  const job = JOBS.find((j) => j.cert === '护工证' && (!j.cities || j.cities.length === 0));
  assert.ok(job);
  const spec = jobCycleSpecOf(job);
  const s = prepState(new Date('2026-12-31T08:00:00+08:00'));
  runShift(s, job, new Date('2026-12-31T09:00:00+08:00'));
  runShift(s, job, new Date('2027-01-01T09:00:00+08:00'));

  // 昨日 23:30 开工，今日 05:30 完班触发发奖
  const overnight = runShift(s, job, new Date('2027-01-03T23:30:00+08:00'), {
    endDate: new Date('2027-01-04T05:30:00+08:00'),
  });
  assert.equal(overnight.advRes.cycleBonuses?.length, 1);
  assert.equal(s.jobCycleLastAwarded?.[spec.groupKey]?.workDayKey, '2027-01-03');
  assert.equal(s.jobCycleLastAwarded?.[spec.groupKey]?.awardDayKey, '2027-01-04');

  // 今日 06:00 快照：无新开周期，展示 1 条当日喜报
  const snapMorning = snapshot(s, new Date('2027-01-04T06:00:00+08:00'));
  assert.equal(snapMorning.cycleTodayKey, '2027-01-04');
  assert.equal(snapMorning.jobCycleViews.length, 0);
  assert.equal(snapMorning.jobCycleAwardedToday.length, 1);
  assert.equal(snapMorning.jobCycleAwardedToday[0].groupKey, spec.groupKey);

  // 同日白天 10:00 新开同组一班（job.lastAt 为 2027-01-03，今日允许出工）
  const daytime = runShift(s, job, new Date('2027-01-04T10:00:00+08:00'));
  assert.equal(daytime.advRes.cycleBonuses, undefined);
  assert.equal(s.jobCycleProgress?.[spec.groupKey]?.shiftsDone, 1, '绝不能被昨日开工日的防重锁误锁今日新轮');
  assert.equal(s.jobCycleProgress?.[spec.groupKey]?.startedDay, '2027-01-04');
  assert.equal(s.jobCycleProgress?.[spec.groupKey]?.expiresDay, '2027-01-07');

  // 新开周期后，同日 16:00 快照：显示新周期进度，且喜报不再遮挡该分组
  const snapAfternoon = snapshot(s, new Date('2027-01-04T16:00:00+08:00'));
  assert.equal(snapAfternoon.jobCycleViews.length, 1);
  assert.equal(snapAfternoon.jobCycleViews[0].shiftsDone, 1);
  assert.equal(snapAfternoon.jobCycleViews[0].daysLeft, 4);
  assert.equal(snapAfternoon.jobCycleAwardedToday.length, 0, '该分组已新开周期，喜报不得遮挡新轮');

  // 验证同开工日防重发锁：强行构造同 workDayKey='2027-01-03' 的完班不得重复发奖
  const sDup = normalize(JSON.parse(JSON.stringify(s)), new Date('2027-01-04T16:00:00+08:00'));
  delete sDup.jobCycleProgress[spec.groupKey];
  sDup.jobCycleProgress[spec.groupKey] = {
    shiftsDone: 2,
    startedAtMs: Date.parse('2026-12-31T09:00:00+08:00'),
    expiresAtMs: localDayEndExclusiveMs('2027-01-03'),
    startedDay: '2026-12-31',
    expiresDay: '2027-01-03',
    windowDays: 4,
  };
  const ownBefore = sDup.money.ownCash;
  sDup.activity = {
    kind: 'work',
    id: job.id,
    label: job.name,
    from: '2027-01-03T10:00:00+08:00',
    until: '2027-01-03T14:00:00+08:00',
    minutes: 240,
    perMin: {},
    workPay: 100,
    workTier: 'certified',
    workStartedDay: '2027-01-03',
  };
  sDup.updatedAt = '2027-01-03T10:00:00+08:00';
  const dupAdv = advance(sDup, new Date('2027-01-03T15:00:00+08:00'), { phase: 'home', inTrip: false, gradeRoll: 0.6 });
  assert.equal(dupAdv.cycleBonuses, undefined, '同一开工日严禁重复发奖');
  assert.ok(sDup.money.ownCash - ownBefore < 200, '余额不含重复周期奖');
});

test('周期奖自然日 · 6. 全部 4 档内置（含音乐+美术共用 cert_arts）与工坊自定义 3 档', () => {
  // (a) 5/6 cert_driver
  const driver = JOBS.find((j) => j.id === 'driver');
  assert.ok(driver);
  const sDrv = prepState(new Date('2026-12-01T08:00:00+08:00'));
  let drvBonus = 0;
  for (let i = 0; i < 5; i++) {
    const day = addCalendarDays('2026-12-01', i + (i >= 3 ? 1 : 0)); // 跳过 1 天，第 6 天刚好完成第 5 班
    const r = runShift(sDrv, driver, new Date(`${day}T09:00:00+08:00`));
    if (r.advRes.cycleBonuses?.length) drvBonus += r.advRes.cycleBonuses[0].bonus;
  }
  assert.equal(drvBonus, 240);

  // (b) 5/7 cert_pilot_cpl
  const cpl = JOBS.find((j) => j.cert === '商用飞行执照');
  assert.ok(cpl);
  const sCpl = prepState(new Date('2026-12-01T08:00:00+08:00'));
  let cplBonus = 0;
  for (const offset of [0, 1, 3, 5, 6]) { // 7 天闭区间第 1..7 天内打满 5 班
    const day = addCalendarDays('2026-12-01', offset);
    const r = runShift(sCpl, cpl, new Date(`${day}T09:00:00+08:00`));
    if (r.advRes.cycleBonuses?.length) cplBonus += r.advRes.cycleBonuses[0].bonus;
  }
  assert.equal(cplBonus, 560);

  // (c) 7/9 cert_arts：音乐岗与美术岗混打共用 cert_arts
  const musicJob = JOBS.find((j) => j.cert === '音乐执业证' && (!j.cities || j.cities.length === 0));
  const artJob = JOBS.find((j) => j.cert === '美术执业证' && (!j.cities || j.cities.length === 0));
  assert.ok(musicJob && artJob);
  const sArts = prepState(new Date('2026-12-01T08:00:00+08:00'));
  let artsBonus = 0;
  for (const [idx, offset] of [0, 1, 2, 4, 5, 7, 8].entries()) {
    const day = addCalendarDays('2026-12-01', offset);
    const jobPick = idx % 2 === 0 ? musicJob : artJob;
    const r = runShift(sArts, jobPick, new Date(`${day}T09:00:00+08:00`));
    if (r.advRes.cycleBonuses?.length) artsBonus += r.advRes.cycleBonuses[0].bonus;
  }
  assert.equal(artsBonus, 880);

  // (d) 工坊自定义 3 档（3/4、5/6、7/9）与脱敏展示名
  const customJobs = [
    {
      id: 'mod:tea_pack:roaster', name: '古法焙茶师', tier: 'certified', domain: 'cooking',
      pay: 180, minutes: 180, load: { energy: 18, clean: 8, fun: 4, social: 2, food: 10, know: 0 },
      place: 'home', customCycleBonus: { groupKey: 'mod:tea_pack:grp_3_4', cycleShifts: 3, windowDays: 4, bonusAmount: 140 },
    },
    {
      id: 'mod:tea_pack:ceramist', name: '青瓷拉坯师', tier: 'certified', domain: 'craft',
      pay: 220, minutes: 180, load: { energy: 18, clean: 8, fun: 4, social: 2, food: 10, know: 0 },
      place: 'home', customCycleBonus: { groupKey: 'mod:tea_pack:grp_5_6', cycleShifts: 5, windowDays: 6, bonusAmount: 350 },
    },
    {
      id: 'mod:tea_pack:restorer', name: '古籍修复师', tier: 'professional', domain: 'writing',
      pay: 300, minutes: 180, load: { energy: 18, clean: 8, fun: 4, social: 2, food: 10, know: 0 },
      place: 'home', customCycleBonus: { groupKey: 'mod:tea_pack:grp_7_9', cycleShifts: 7, windowDays: 9, bonusAmount: 780 },
    },
  ];
  const sMod = prepState(new Date('2026-12-01T08:00:00+08:00'));
  runShift(sMod, customJobs[0], new Date('2026-12-01T09:00:00+08:00'), { extraJobs: customJobs });
  const viewsMod = buildJobCycleViews(sMod, new Date('2026-12-02T10:00:00+08:00'), customJobs);
  assert.equal(viewsMod.jobCycleViews.length, 1);
  assert.equal(viewsMod.jobCycleViews[0].groupLabel, '古法焙茶师周期');
  assert.equal(viewsMod.jobCycleViews[0].daysLeft, 3);
  assert.ok(!viewsMod.jobCycleViews[0].groupLabel.includes('mod:'), '不得泄露 mod: 工程命名空间');

  // 完成 3/4、5/6、7/9 三档均正常达标
  let mod34 = 0;
  for (const d of ['2026-12-02', '2026-12-04']) {
    const r = runShift(sMod, customJobs[0], new Date(`${d}T09:00:00+08:00`), { extraJobs: customJobs });
    if (r.advRes.cycleBonuses?.length) mod34 += r.advRes.cycleBonuses[0].bonus;
  }
  assert.equal(mod34, 140);

  let mod56 = 0;
  for (const offset of [0, 1, 2, 4, 5]) {
    const d = addCalendarDays('2026-12-10', offset);
    const r = runShift(sMod, customJobs[1], new Date(`${d}T09:00:00+08:00`), { extraJobs: customJobs });
    if (r.advRes.cycleBonuses?.length) mod56 += r.advRes.cycleBonuses[0].bonus;
  }
  assert.equal(mod56, 350);

  let mod79 = 0;
  for (const offset of [0, 1, 2, 3, 5, 7, 8]) {
    const d = addCalendarDays('2026-12-20', offset);
    const r = runShift(sMod, customJobs[2], new Date(`${d}T09:00:00+08:00`), { extraJobs: customJobs });
    if (r.advRes.cycleBonuses?.length) mod79 += r.advRes.cycleBonuses[0].bonus;
  }
  assert.equal(mod79, 780);
});

test('周期奖自然日 · 7. 跨月/跨年/闰年日历加减与时钟回拨钳制', () => {
  assert.equal(addCalendarDays('2026-12-30', 3), '2027-01-02');
  assert.equal(addCalendarDays('2028-02-28', 2), '2028-03-01'); // 闰年 2028 有 2/29
  assert.equal(addCalendarDays('2027-02-28', 1), '2027-03-01'); // 平年
  assert.equal(isValidDayKey('2028-02-29'), true);
  assert.equal(isValidDayKey('2027-02-29'), false);

  // 时钟回拨：todayKey < startedDay 不报错、不清空、daysLeft 钳制 <= windowDays
  const winBack = evaluateCycleWindow({ startedDay: '2026-12-31', expiresDay: '2027-01-03', windowDays: 4 }, '2026-12-20');
  assert.equal(winBack.expired, false);
  assert.equal(winBack.daysLeft, 4);

  const s = prepState(new Date('2026-12-31T08:00:00+08:00'));
  s.jobCycleProgress = {
    cert_caregiver: {
      shiftsDone: 2,
      startedAtMs: Date.parse('2026-12-31T09:00:00+08:00'),
      expiresAtMs: localDayEndExclusiveMs('2027-01-03'),
      startedDay: '2026-12-31',
      expiresDay: '2027-01-03',
      windowDays: 4,
    },
  };
  const snapBack = snapshot(s, new Date('2026-12-20T10:00:00+08:00'));
  assert.equal(snapBack.jobCycleViews.length, 1);
  assert.equal(snapBack.jobCycleViews[0].daysLeft, 4);
  assert.equal(s.jobCycleProgress.cert_caregiver.shiftsDone, 2, '时钟回拨不得清空原进度');
});

test('周期奖自然日 · 8. 老档时间戳无损迁移（绝不吞进度、过期不显、异常满班不在 normalize 补发）', () => {
  const job = JOBS.find((j) => j.cert === '护工证' && (!j.cities || j.cities.length === 0));
  assert.ok(job);
  const spec = jobCycleSpecOf(job);

  // 旧档：12/31 14:00 启动 4 天窗口 -> 旧 expiresAtMs = 1/4 14:00（缺 startedDay/expiresDay）
  const raw = prepState(new Date('2027-01-04T10:00:00+08:00'));
  raw.jobCycleProgress = {
    [spec.groupKey]: {
      shiftsDone: 2,
      startedAtMs: Date.parse('2026-12-31T14:00:00+08:00'),
      expiresAtMs: Date.parse('2027-01-04T14:00:00+08:00'),
    },
    cert_chef: {
      shiftsDone: 2,
      startedAtMs: Date.parse('2026-12-20T10:00:00+08:00'),
      expiresAtMs: Date.parse('2026-12-24T10:00:00+08:00'),
    },
    // 异常残留满班旧档：normalize 不得自动补发
    cert_guide: {
      shiftsDone: 3,
      startedAtMs: Date.parse('2027-01-03T10:00:00+08:00'),
      expiresAtMs: Date.parse('2027-01-07T10:00:00+08:00'),
    },
  };
  raw.jobCycleLastAwarded = {
    bad_entry: { workDayKey: '2027-02-30', awardDayKey: '2027-01-04', bonus: 100, shiftsDone: 3, windowDays: 4 },
    zero_bonus: { workDayKey: '2027-01-03', awardDayKey: '2027-01-04', bonus: 0, shiftsDone: 3, windowDays: 4 },
  };
  const ownBefore = raw.money.ownCash;
  const migrated = normalize(raw, new Date('2027-01-04T10:00:00+08:00'));

  assert.equal(migrated.money.ownCash, ownBefore, 'normalize() 严禁自动补发残留满班奖金');
  assert.equal(Object.keys(migrated.jobCycleLastAwarded ?? {}).length, 0, '非法 jobCycleLastAwarded 条目应过滤');
  assert.equal(migrated.jobCycleProgress?.[spec.groupKey]?.startedDay, '2026-12-31');
  assert.equal(migrated.jobCycleProgress?.[spec.groupKey]?.expiresDay, '2027-01-04', '老档取 max(oldExpireDay, naturalEndDay) 绝不吞进度');
  assert.equal(migrated.jobCycleProgress?.[spec.groupKey]?.expiresAtMs, localDayEndExclusiveMs('2027-01-04'));

  // 已过期旧档 cert_chef 不出现在有效视图中
  const snap = snapshot(migrated, new Date('2027-01-04T10:00:00+08:00'));
  assert.ok(snap.jobCycleViews.some((v) => v.groupKey === spec.groupKey && v.daysLeft === 1));
  assert.ok(!snap.jobCycleViews.some((v) => v.groupKey === 'cert_chef'));

  // 2027-01-04 20:00 完成第 3 班仍正常领奖
  const endMig = new Date('2027-01-04T20:00:00+08:00');
  const startMig = new Date(endMig.getTime() - (job.minutes + 5) * 60_000);
  const r = runShift(migrated, job, startMig, { endDate: endMig });
  assert.equal(r.advRes.cycleBonuses?.length, 1);
  assert.equal(r.advRes.cycleBonuses[0].bonus, 105);
});

test('周期奖自然日 · 9. 公告板本地自然日 dedupeKey（东八区 01:00 不归 UTC 前一天）', () => {
  const job = JOBS.find((j) => j.cert === '护工证' && (!j.cities || j.cities.length === 0));
  assert.ok(job);
  const spec = jobCycleSpecOf(job);
  const s = prepState(new Date('2026-12-31T08:00:00+08:00'));
  runShift(s, job, new Date('2026-12-31T09:00:00+08:00'));
  runShift(s, job, new Date('2027-01-01T09:00:00+08:00'));

  // 东八区 2027-01-03 01:00（UTC 为 2027-01-02 17:00）开工并在 UTC 当日 23:xx 前完班
  const startTz = new Date('2027-01-03T01:00:00+08:00');
  const r = runShift(s, job, startTz);
  assert.equal(r.advRes.cycleBonuses?.length, 1);
  const notice = (s.noticeBoard ?? []).find((n) => n.dedupeKey?.startsWith(`cycle-${spec.groupKey}-`));
  assert.ok(notice, '应写入周期奖公告');
  assert.equal(notice.dedupeKey, `cycle-${spec.groupKey}-2027-01-03`);
});

test('周期奖自然日 · 10. 旅途期间不累计、未到期保留、跨过 expiresDay 温柔清零', () => {
  const job = JOBS.find((j) => j.cert === '护工证' && (!j.cities || j.cities.length === 0));
  assert.ok(job);
  const spec = jobCycleSpecOf(job);
  const s = prepState(new Date('2026-12-31T08:00:00+08:00'));
  runShift(s, job, new Date('2026-12-31T09:00:00+08:00'));
  runShift(s, job, new Date('2027-01-01T09:00:00+08:00'));
  assert.equal(s.jobCycleProgress?.[spec.groupKey]?.shiftsDone, 2);

  // 旅途期间（未到期 2027-01-02）：保留进度且不推进
  const sStay = normalize(JSON.parse(JSON.stringify(s)), new Date('2027-01-02T10:00:00+08:00'));
  const ownStay = sStay.money.ownCash;
  advance(sStay, new Date('2027-01-02T18:00:00+08:00'), { phase: 'staying', inTrip: true });
  assert.equal(sStay.jobCycleProgress?.[spec.groupKey]?.shiftsDone, 2, '未到期旅途应保留进度');
  assert.equal(sStay.money.ownCash, ownStay);
  // 归家后在 2027-01-03 续完第 3 班领奖
  const rHome = runShift(sStay, job, new Date('2027-01-03T10:00:00+08:00'));
  assert.equal(rHome.advRes.cycleBonuses?.length, 1);

  // 旅途中跨过 expiresDay（2027-01-04 00:10）：温柔清零、零扣款
  const sExp = normalize(JSON.parse(JSON.stringify(s)), new Date('2027-01-03T20:00:00+08:00'));
  const ownBeforeExp = sExp.money.ownCash;
  advance(sExp, new Date('2027-01-04T00:10:00+08:00'), { phase: 'traveling', inTrip: true });
  assert.equal(sExp.jobCycleProgress?.[spec.groupKey], undefined, '旅途中跨过 expiresDay 应温柔清零');
  assert.equal(sExp.money.ownCash, ownBeforeExp, '清零零扣款');
});

test('周期奖自然日 · 11. 空态与无周期奖岗位（零工/健康证）不写 jobCycleProgress', () => {
  const oddJob = JOBS.find((j) => !jobCycleSpecOf(j) && j.tier === 'odd' && !j.equip && (!j.cities || j.cities.length === 0));
  const healthJob = JOBS.find((j) => j.cert === '健康证' && !jobCycleSpecOf(j) && !j.equip && (!j.cities || j.cities.length === 0));
  assert.ok(oddJob && healthJob);

  const s = prepState(new Date('2026-12-31T08:00:00+08:00'), { certs: ['健康证'] });
  runShift(s, oddJob, new Date('2026-12-31T09:00:00+08:00'));
  runShift(s, healthJob, new Date('2027-01-01T09:00:00+08:00'));
  assert.deepEqual(s.jobCycleProgress, {});
  const snap = snapshot(s, new Date('2027-01-01T18:00:00+08:00'));
  assert.deepEqual(snap.jobCycleViews, []);
  assert.deepEqual(snap.jobCycleAwardedToday, []);
  assert.equal(snap.hasCycleCert, false);
});

test('周期奖自然日 · 12. life_work(action="list") 含剩余天数与截止日，且 workKey 覆盖周期进度/喜报变化', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-cycle-world-'));
  let curNow = new Date('2027-01-01T12:00:00+08:00');
  try {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, townUrl: '', weatherMode: 'builtin', homeCity: '兰州' },
      dataDir: dir,
      botName: '测试鱼',
      now: () => new Date(curNow),
    });
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => e,
      pushDeferred() {},
      store: {},
      drainPendingEvents: async () => [],
    });

    const job = JOBS.find((j) => j.cert === '护工证' && (!j.cities || j.cities.length === 0));
    assert.ok(job);
    const spec = jobCycleSpecOf(job);
    world.state.job.certs = ['护工证'];
    world.state.job.days = 30;
    world.state.money.ownCash = world.state.money.cash = 1000;
    world.state.jobCycleProgress = {
      [spec.groupKey]: {
        shiftsDone: 2,
        startedAtMs: Date.parse('2026-12-31T09:00:00+08:00'),
        expiresAtMs: localDayEndExclusiveMs('2027-01-03'),
        startedDay: '2026-12-31',
        expiresDay: '2027-01-03',
        windowDays: 4,
      },
    };

    const elig = evaluateJobEligibility(world.state, { phase: 'home', city: '兰州' }, job, curNow.getTime());
    assert.match(elig.cycleSummary, /当前 2\/3/);
    assert.match(elig.cycleSummary, /还剩 3 天含今天/);
    assert.match(elig.cycleSummary, /截至 2027-01-03/);

    const workTool = world.tools().find((t) => t.name === 'life_work');
    assert.ok(workTool);
    const listRes = await workTool.handler({ action: 'list' });
    assert.match(listRes.text, /还剩 3 天含今天，截至 2027-01-03/);

    // workKey() 覆盖 jobCycleProgress 与 jobCycleLastAwarded 变更
    const k1 = (await world.panelInvoke('career', 'snapshot', [{ passive: true, workOnly: true }]))?.workKey;
    assert.ok(typeof k1 === 'string' && k1.length > 0);

    world.state.jobCycleProgress[spec.groupKey].shiftsDone = 1;
    const k2 = (await world.panelInvoke('career', 'snapshot', [{ passive: true, workOnly: true }]))?.workKey;
    assert.notEqual(k1, k2, 'jobCycleProgress 变更必须驱动 workKey 变化');

    delete world.state.jobCycleProgress[spec.groupKey];
    world.state.jobCycleLastAwarded = {
      [spec.groupKey]: {
        workDayKey: '2027-01-01',
        awardDayKey: '2027-01-01',
        bonus: 105,
        shiftsDone: 3,
        windowDays: 4,
        jobLabel: job.name,
      },
    };
    const k3 = (await world.panelInvoke('career', 'snapshot', [{ passive: true, workOnly: true }]))?.workKey;
    assert.notEqual(k2, k3, 'jobCycleLastAwarded 变更必须驱动 workKey 变化');

    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
