/**
 * 三期职业拓展 DLC · 阶段 1 回归：底座补口 + 官方开关 + 独立专业学校引擎 + life_school。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld, LIFE_DESCRIBE } from '../src/world.ts';
import { wageTools } from './fixtures/wage-contract.mjs';
import { CERTS } from '../src/jobs.ts';
import {
  freshState, normalize, advance, applyAct, applyWork, applyCert, applyMove, applyEnrollCourse, applyAttendCourse, applyBuySpecialty, applyUseSpecialty,
  applyControlledCareerGrowth, isBusy, localDateKey,
} from '../src/state.ts';
import { activeBusyLeaseAt } from '../src/hobbies-comp.ts';
import { readLedgerV2 } from '../src/ledger.ts';
import { freshDlcCareerState, pauseDlcCareerTimers, resumeDlcCareerTimers } from '../src/dlc-career-types.ts';
import {
  CAREER_SUPPLIES, CAREER_TOOLS, CAREER_TOOL_BRIDGE, CAREER_MAJOR_SPECS, CAREER_PART_TIME_TEMPLATES,
  CAREER_LEGACY_JUNIOR_DISCOUNT, CAREER_LEGACY_UNMAPPED_CERTS,
} from '../src/dlc-career-data.ts';
import {
  buyCareerSupply, enrollCareerSchool, attendCareerClass, startCareerPlacementExam, startCareerGradExam,
  studyCareerBookAtHome, settleDlcCareerSchoolAt, buildCareerCatalog,
} from '../src/dlc-career-school.ts';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T0 = new Date(2026, 11, 25, 10, 0, 0);
const at = (offsetMs) => new Date(T0.getTime() + offsetMs);
const sha1 = (s) => createHash('sha1').update(s).digest('hex');
const lf = (s) => s.replace(/\r\n/g, '\n');

function estTokens(s) {
  let nonAscii = 0;
  let ascii = 0;
  for (const ch of s) {
    if (ch.codePointAt(0) > 0x7f) nonAscii++;
    else ascii++;
  }
  return Math.round(nonAscii * 0.7 + ascii * 0.28);
}

function payloadOf(tools) {
  return JSON.stringify(tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));
}

/** 起一份有钱、精力充足的档案；ownCash 与 allowanceCash 严格分账。 */
function mkState(ownCash = 1000) {
  const s = freshState(T0);
  s.money.ownCash = ownCash;
  s.money.allowanceCash = 5000;
  s.money.cash = ownCash + 5000;
  s.vitals.energy = 100;
  s.vitals.food = 80;
  return s;
}

const snap = (s) => JSON.stringify({ money: s.money, dlcCareer: s.dlcCareer ?? null, skills: s.skills, knowledge: s.knowledge });

function mkWorld(dir, now, cfgPatch = {}) {
  const host = {
    pushed: [],
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    store: {},
    drainPendingEvents: async () => [],
    pushEvent: async (e, opts) => { const env = { ...e, opts }; host.pushed.push(env); return env; },
    pushDeferred: () => {},
  };
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', dlcCareerAcademyEnabled: true, ...cfgPatch },
    dataDir: dir, botName: '大肥鱼', now: () => (typeof now === 'function' ? now() : now),
  });
  return { world, host };
}

/* ---------------------------------------------------------------- 1. 预算与开关正反态 ---------------------------------------------------------------- */

test('DLC3-1 关闭态 20/23/26 与 ENV_PROMPT 零字节回退；开启态 21/24/27 与 describe.json 1:1 对齐', () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-dlc3-budget-'));
  try {
    const mk = (extra) => new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, ...extra }, dataDir: dir, botName: '大肥鱼' }).tools();
    const on = { dlcCompanionEnabled: true };
    const hub = { hubUrl: 'https://hub.example.test' };
    const closed = {
      def: mk({ ...on }),
      full: mk({ ...on, dlcEstateEnabled: true, ...hub, imageEnabled: true, diaryEnabled: true }),
      all: mk({ ...on, ...hub, allowModelManageMedia: true }),
    };
    assert.deepEqual(Object.values(closed).map((t) => t.length), [20, 23, 26]);
    for (const tools of Object.values(closed)) assert.equal(tools.some((t) => t.name === 'life_school'), false, '关闭 DLC3 时不得暴露 life_school');
    // P3 提前开席扩展：life_social action 描述追加 settle/（+7 chars）后关闭态实测基线
    assert.deepEqual(Object.values(closed).map((t) => payloadOf(t).length), [18_510, 19_561, 21_454]);
    // 参数说明并入两个工具的主说明，字符数不增，非 ASCII 字符减少。还原原版仍需命中原值。
    assert.deepEqual(Object.values(closed).map((t) => estTokens(payloadOf(wageTools(t, true)))), [5918, 6279, 6895]);
    assert.deepEqual(Object.values(closed).map((t) => estTokens(payloadOf(t))), [5897, 6262, 6878]);
    assert.equal(LIFE_DEFAULTS().dlcCareerAcademyEnabled, false, '默认必须关闭');

    const open = {
      def: mk({ ...on, dlcCareerAcademyEnabled: true }),
      full: mk({ ...on, dlcCareerAcademyEnabled: true, dlcEstateEnabled: true, ...hub, imageEnabled: true, diaryEnabled: true }),
      all: mk({ ...on, dlcCareerAcademyEnabled: true, ...hub, allowModelManageMedia: true }),
    };
    // 阶段 2 追加 life_career 且 P3 扩展 life_social(settle) 后：开启态 22 / 25 / 28
    assert.deepEqual(Object.values(open).map((t) => t.length), [22, 25, 28]);
    assert.deepEqual(Object.values(open).map((t) => payloadOf(t).length), [20_182, 21_233, 23_126]);
    const single = payloadOf([open.all.at(-2)]);
    assert.equal(single.length, 721, `life_school 净荷 chars ${single.length}`);
    assert.equal(estTokens(single), 230);
    assert.equal(open.def.at(-1).optionalDlc, 'career_phase3');
    assert.equal(LIFE_DESCRIBE.tools.length, open.all.length);
    for (let i = 0; i < open.all.length; i += 1) {
      const a = open.all[i];
      const b = LIFE_DESCRIBE.tools[i];
      assert.equal(b.name, a.name);
      assert.equal(b.description, a.description, `${a.name} description 不同步`);
      assert.deepEqual(b.parameters, a.parameters, `${a.name} parameters 不同步`);
      assert.deepEqual(b.tags, [...a.tags]);
      assert.equal(b.optionalDlc, a.optionalDlc);
    }
    assert.ok(LIFE_DESCRIBE.events.some((e) => e.type === 'life.career_academy'));

    // 静态提示词零字节变动（日程与规划版 LF 归一哈希）；版本清单随发版更新，不在此冻结
    assert.equal(sha1(lf(readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8'))), /* 254 只加城镇静态原则 */ 'b2c06a1193a3319a761e36b8ed9a9a04c3c1d510');
    assert.doesNotMatch(readFileSync(new URL('../describe.json', import.meta.url), 'utf8'), /她|\b(she|her|hers)\b|芦花塘|🪙/i);

    // 静态数据表完整性
    assert.equal(CAREER_MAJOR_SPECS.length, 4);
    assert.equal(CAREER_MAJOR_SPECS.reduce((n, m) => n + m.shifts.length, 0), 32, '4 专业 × 8 档 = 32 档工单');
    assert.equal(CAREER_SUPPLIES.filter((s) => s.kind === 'book').length, 8);
    assert.equal(CAREER_SUPPLIES.filter((s) => s.kind === 'kit').length, 8);
    assert.equal(CAREER_TOOLS.length, 32);
    assert.equal(CAREER_TOOL_BRIDGE.price, 380);
    assert.equal(CAREER_PART_TIME_TEMPLATES.length, 16);
    const mapped = Object.values(CAREER_LEGACY_JUNIOR_DISCOUNT).flat();
    assert.equal(CERTS.length, 18);
    for (const c of CERTS) assert.ok(mapped.includes(c.name) !== CAREER_LEGACY_UNMAPPED_CERTS.includes(c.name), `${c.name} 映射必须且只能落一处`);
    assert.equal(mapped.includes('健康证'), false);
    assert.ok(CAREER_LEGACY_UNMAPPED_CERTS.includes('健康证'), '¥80 健康证绝不映射，防买证套利');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------------------------------------------------------------- 2. 本体补口 ---------------------------------------------------------------- */

test('DLC3-2 duty-break 放行饮食休息与热饭、硬拦截出工搬家考证；exclusive 全拦截并投影 life-public', async () => {
  const duty = mkState();
  duty.busyLease = { leaseId: 'lease-duty', kind: 'shift', mode: 'duty-break', until: at(60 * MIN).toISOString() };
  for (const id of ['eat', 'instant', 'supper', 'tea', 'rest']) {
    assert.doesNotMatch(applyAct(duty, id, T0).reason ?? '', /占用/, `duty-break 下 ${id} 应放行`);
    duty.activity = null;
  }
  assert.doesNotMatch(applyBuySpecialty(duty, '买特产', '杭州', T0, undefined, { inTrip: false }).reason ?? '', /占用/, 'duty-break 下买特产应放行');
  const dutySpec = applyUseSpecialty(duty, '享用特产', T0);
  assert.doesNotMatch(dutySpec.reason ?? '', /占用/, 'duty-break 下享用特产应放行');
  duty.activity = null;
  // duty-break 仍硬拦截：出工 / 考证 / 搬家 / 本体上课 / 爱好外出
  assert.match(applyWork(duty, '出工', T0).reason ?? '', /占用/, 'duty-break 下出工应硬拦截');
  assert.match(applyCert(duty, '健康证', T0).reason ?? '', /占用/);
  assert.match(applyMove(duty, 'old', T0).reason ?? '', /占用/);
  assert.match(applyAttendCourse(duty, 'craft', T0).reason ?? '', /占用/);
  assert.ok(activeBusyLeaseAt(duty, T0.getTime()), '爱好外出对 duty-break 同等硬拦截');
  duty.busyLease = { leaseId: 'lease-ex', kind: 'dlc_career_class', mode: 'exclusive', until: at(60 * MIN).toISOString() };

  const dir = mkdtempSync(join(tmpdir(), 'life-dlc3-busy-'));
  try {
    const { world } = mkWorld(dir, T0);
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => e, store: {}, drainPendingEvents: async () => [],
    });
    const now = world.now();
    const tool = world.tools().find((t) => t.name === 'life_school');
    const cook = world.tools().find((t) => t.name === 'life_cook');

    // exclusive：饮食休息全部硬拦截，热饭也拦截
    world.state.busyLease = { leaseId: 'lease-ex', kind: 'dlc_career_class', mode: 'exclusive', until: at(60 * MIN).toISOString() };
    world.state.asleepUntil = '';
    for (const id of ['eat', 'instant', 'supper', 'tea', 'rest']) {
      assert.match(applyAct(duty, id, now).reason ?? '', /独占占用/, `exclusive 下 ${id} 应硬拦截`);
      duty.activity = null;
    }
    assert.match(applyAct(duty, 'wash', now).reason ?? '', /独占占用/);
    assert.match(applyBuySpecialty(duty, '买特产', '杭州', now, undefined, { inTrip: false }).reason ?? '', /独占占用/);
    assert.match(applyUseSpecialty(duty, '享用特产', now).reason ?? '', /独占占用/);
    assert.equal(isBusy(duty, now, { allowDutyBreak: true }), true, 'exclusive 不吃 duty-break 放行');
    assert.match((await cook.handler({ action: 'eat_dish' })).text, /独占占用/, 'exclusive 下热饭应拦截');
    world.state.busyLease = null;

    // duty-break：热饭放行（回到无菜可热的正常拒绝语，而不是占用拒绝语）
    world.state.busyLease = { leaseId: 'lease-duty', kind: 'shift', mode: 'duty-break', until: at(60 * MIN).toISOString() };
    world.state.asleepUntil = '';
    assert.doesNotMatch((await cook.handler({ action: 'eat_dish' })).text, /占用/);

    // 投影：exclusive 租约 → life-public 顶层 busyLease + activity.occupiesPlace
    const s = world.state;
    s.busyLease = null;
    s.money.ownCash = 500;
    s.money.cash = s.money.ownCash + (s.money.allowanceCash ?? 0);
    const enrolled = enrollCareerSchool(s, 'craft', 'basic', now);
    assert.equal(enrolled.ok, true, enrolled.reason);
    const attended = attendCareerClass(s, now);
    assert.equal(attended.ok, true, attended.reason);
    world.emitLifeBroadcast(now);
    let pub = JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8'));
    assert.equal(pub.busyLease?.kind, 'dlc_career_class');
    assert.equal(pub.busyLease?.mode, 'exclusive');
    assert.equal(pub.activity?.occupiesPlace, true);
    assert.equal(pub.activity?.id, 'dlc_career_class');
    assert.equal(pub.activity?.label, '手作启蒙班第 1 节');

    // duty-break 不占 activity
    s.dlcCareer.school.activeClass = null;
    s.busyLease = { leaseId: 'lease-duty', kind: 'shift', mode: 'duty-break', until: at(60 * MIN).toISOString() };
    world.emitLifeBroadcast(now);
    pub = JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8'));
    assert.equal(pub.activity, null);
    assert.equal(pub.busyLease?.mode, 'duty-break');
    assert.equal(tool.optionalDlc, 'career_phase3');
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------------------------------------------------------------- 3. 受控成长写回 ---------------------------------------------------------------- */

test('DLC3-3 applyControlledCareerGrowth 幂等 FIFO 200 与钳制；老档缺省零污染', () => {
  const s = mkState();
  assert.equal(s.dlcCareer, undefined);
  assert.equal(applyControlledCareerGrowth(s, 'r1', { skillDomain: 'craft', skillDelta: 5, generalKnowledgeDelta: 2 }, T0.getTime()), true);
  assert.equal(s.skills.craft, 5);
  assert.equal(s.knowledge, 2);
  assert.equal(applyControlledCareerGrowth(s, 'r1', { skillDomain: 'craft', skillDelta: 5 }, T0.getTime()), false, '同 receiptId 只生效 1 次');
  assert.equal(s.skills.craft, 5);
  // 钳制 [0,100]，工龄增量钳制 [0,1.5]
  assert.equal(applyControlledCareerGrowth(s, 'r2', { skillDomain: 'craft', skillDelta: 50, generalKnowledgeDelta: 500, knowledgeDomain: 'craft', knowledgeDelta: 300, jobDaysDelta: 99 }, T0.getTime()), true);
  assert.equal(s.skills.craft, 55);
  assert.equal(s.knowledge, 100);
  assert.equal(s.knowledgeSystem.allocated.craft, 100);
  assert.equal(s.job.days, 1.5);
  assert.equal(applyControlledCareerGrowth(s, 'r3', { skillDomain: 'cooking', skillDelta: -9, jobDaysDelta: -4 }, T0.getTime()), true);
  assert.equal(applyControlledCareerGrowth(s, 'r4', { extraSkillKey: 'coding', skillDelta: 3 }, T0.getTime()), true);
  assert.equal(s.skills.cooking, 0);
  assert.equal(s.job.days, 1.5);
  assert.equal(s.dlcCareer.extraSkills.coding, 3);
  // FIFO：r1 被淘汰后可再次生效
  for (let i = 0; i < 201; i += 1) applyControlledCareerGrowth(s, `fifo-${i}`, { generalKnowledgeDelta: 0 }, T0.getTime());
  assert.equal(s.dlcCareer.appliedGrowthIds.length, 200);
  assert.equal(s.dlcCareer.appliedGrowthIds[0], 'fifo-1');
  assert.equal(applyControlledCareerGrowth(s, 'r1', { skillDomain: 'craft', skillDelta: -50 }, T0.getTime()), true);

  // 归一化：有字段保留并钳制，老档缺省保持 undefined
  const n = normalize(JSON.parse(JSON.stringify(s)), T0);
  assert.equal(n.dlcCareer.appliedGrowthIds.length, 200);
  assert.equal('dlcCareer' in normalize(mkState(), T0), false, '老档缺省 dlcCareer 保持 undefined');
  const bad = normalize({ ...JSON.parse(JSON.stringify(mkState())), dlcCareer: { school: { enrollments: [{ enrollmentId: 'e', major: 'craft', tier: 'research', enrolledAtMs: 1, expiresAtMs: 2, lessonsDone: 9 }, { x: 1 }], ownedSupplies: 'x' }, appliedGrowthIds: 'x', cycleCountByMajor: { craft: 99 } } }, T0);
  assert.equal(bad.dlcCareer.school.enrollments.length, 1);
  assert.equal(bad.dlcCareer.school.enrollments[0].lessonsDone, 2);
  assert.equal(bad.dlcCareer.cycleCountByMajor.craft, 4);
  assert.deepEqual(bad.dlcCareer.school.ownedSupplies, []);
});

/* ---------------------------------------------------------------- 4. 专业学校闭环 ---------------------------------------------------------------- */

test('DLC3-4 报名仅扣 ownCash、课时加成、溢出折算、插班考、毕业考与自习限额', () => {
  // 自有资金不足必须拒付且回滚零变更（零花钱充裕也不行）
  const poor = mkState(20);
  const before = snap(poor);
  const refused = enrollCareerSchool(poor, 'craft', 'basic', T0);
  assert.equal(refused.ok, false);
  const refusedKit = buyCareerSupply(poor, 'book-craft-base', T0);
  assert.equal(refusedKit.ok, false);
  assert.equal(snap(poor), before);

  // 第 1 节理论 1.2x + 教材加成；第 2 节实操 0.8x + 器具满配
  const s = mkState();
  assert.equal(buyCareerSupply(s, 'book-craft-base', T0).ok, true);
  assert.equal(buyCareerSupply(s, 'kit-craft-base', T0).ok, true);
  assert.equal(s.money.ownCash, 1000 - 45 - 65);
  assert.equal(s.money.allowanceCash, 5000, '教材器具绝不动零花钱');
  assert.equal(enrollCareerSchool(s, 'craft', 'basic', T0).ok, true);
  assert.equal(s.money.ownCash, 1000 - 45 - 65 - 35);
  assert.equal(attendCareerClass(s, T0).ok, true);
  assert.equal(s.dlcCareer.school.activeClass.lessonIndex, 1);
  assert.equal(s.vitals.energy, 100 - 6);
  assert.equal(s.busyLease?.kind, 'dlc_career_class');
  assert.equal(s.busyLease?.mode, 'exclusive');
  assert.equal(isBusy(s, T0), true);
  assert.equal(attendCareerClass(s, T0).ok, false, '上课期间不能再开一节');
  assert.match(settleDlcCareerSchoolAt(s, at(45 * MIN), () => 0).join('\n'), /熟练 \+9\.2、理论 \+7\.3、见识 \+3\.4/);
  assert.equal(s.busyLease, null);
  assert.equal(s.dlcCareer.school.activeClass, null);
  assert.equal(s.dlcCareer.school.enrollments[0].lessonsDone, 1);
  assert.equal(attendCareerClass(s, at(46 * MIN)).ok, true);
  assert.equal(settleDlcCareerSchoolAt(s, at(91 * MIN), () => 0).length, 1);
  assert.equal(s.dlcCareer.school.enrollments[0].lessonsDone, 2);
  // 实操：熟练 6×0.8+2 = 6.8 顶到 skillCap 15，溢出 1.0×0.45 折算理论 +0.5；理论 4×0.8+1.5+0.5 = 5.2；见识 2×0.8 = 1.6
  assert.equal(s.skills.craft, 15);
  assert.equal(s.knowledgeSystem.allocated.craft, 12.5);
  assert.equal(s.knowledge, 3.4 + 1.6);
  assert.equal(attendCareerClass(s, at(92 * MIN)).ok, false, '每天最多 2 节');
  const tomorrow = at(DAY);
  assert.match(attendCareerClass(s, tomorrow).reason, /都修满了/);
  assert.equal(attendCareerClass(mkState(), tomorrow).ok, false, '没有在读课程不能上课');

  // 仅持基础器具上专业级实操课按 0.5 半配
  const half = mkState();
  half.dlcCareer = freshDlcCareerState(T0.getTime());
  half.dlcCareer.school.diplomas.craft = ['basic', 'hobby'];
  half.dlcCareer.school.ownedSupplies = ['kit-craft-base'];
  assert.equal(enrollCareerSchool(half, 'craft', 'professional', T0).ok, true);
  attendCareerClass(half, T0);
  settleDlcCareerSchoolAt(half, at(150 * MIN), () => 0);
  attendCareerClass(half, at(151 * MIN));
  settleDlcCareerSchoolAt(half, at(301 * MIN), () => 0);
  assert.equal(half.skills.craft, 18 + 12 + 1, '理论 15×1.2 + 实操 (15×0.8+1)');

  // 溢出 0.45x 折算理论；满 theoryCap 保底 +1
  const over = mkState();
  over.skills.craft = 14;
  over.knowledgeSystem.allocated.craft = 14.8;
  enrollCareerSchool(over, 'craft', 'basic', T0);
  attendCareerClass(over, T0);
  const notes = settleDlcCareerSchoolAt(over, at(45 * MIN), () => 0);
  assert.match(notes[0], /熟练 \+1、理论 \+1、见识 \+2\.4/);
  assert.equal(over.skills.craft, 15);
  assert.equal(over.knowledgeSystem.allocated.craft, 15.8);

  // 插班考报名线：熟练 ≥28 或理论 ≥17（round(28 × 0.6)）免业余证直通专业级；通过率以本级 [enterSkill 30, enterInsight 28] 为分母再 -5%
  const place = mkState();
  assert.match(startCareerPlacementExam(place, 'craft', 'professional', T0).reason, /熟练 ≥28，或理论 ≥17/);
  place.knowledgeSystem.allocated.craft = 16;
  assert.match(startCareerPlacementExam(place, 'craft', 'professional', T0).reason, /现在还不够/, '理论 16 不到报名线');
  place.knowledgeSystem.allocated.craft = 17;
  const byTheory = startCareerPlacementExam(place, 'craft', 'professional', T0);
  assert.equal(byTheory.ok, true, byTheory.reason);
  assert.equal(place.dlcCareer.school.activeSchoolExam.passChance, Math.max(35, Math.round(40 + 30 * Math.min(1, 0 / 30) + 30 * Math.min(1, 0 / 28)) - 5));
  place.dlcCareer.school.activeSchoolExam = null;
  place.busyLease = null;
  place.vitals.energy = 100;
  place.knowledgeSystem.allocated.craft = 0;
  assert.equal(startCareerPlacementExam(place, 'craft', 'professional', T0).ok, false, '理论不足时熟练也不够，仍拒绝');
  place.skills.craft = 28;
  const base = Math.round(40 + 30 * Math.min(1, 28 / 30) + 30 * Math.min(1, 0 / 28));
  const exam = startCareerPlacementExam(place, 'craft', 'professional', T0);
  assert.equal(exam.ok, true, exam.reason);
  assert.equal(place.dlcCareer.school.activeSchoolExam.passChance, Math.max(35, base - 5));
  assert.equal(place.busyLease?.kind, 'dlc_career_school_exam');
  assert.equal(place.vitals.energy, 100 - 3);
  assert.match(settleDlcCareerSchoolAt(place, at(20 * MIN), () => 0).join('\n'), /插班考试通过了/);
  assert.deepEqual(place.dlcCareer.school.placementPassed.craft, ['professional']);
  const joined = enrollCareerSchool(place, 'craft', 'professional', at(21 * MIN));
  assert.equal(joined.ok, true, joined.reason);
  assert.equal(place.dlcCareer.school.enrollments[0].viaPlacement, true);
  assert.equal(enrollCareerSchool(place, 'photo', 'hobby', at(21 * MIN)).ok, false, '无前置、无插班不能报业余级');

  // 毕业考：失败保留 2 课时，通过发毕业证并补理论
  const grad = mkState();
  enrollCareerSchool(grad, 'craft', 'basic', T0);
  attendCareerClass(grad, T0);
  settleDlcCareerSchoolAt(grad, at(45 * MIN), () => 0);
  attendCareerClass(grad, at(46 * MIN));
  settleDlcCareerSchoolAt(grad, at(91 * MIN), () => 0);
  assert.equal(startCareerGradExam(grad, at(92 * MIN)).ok, true);
  const theoryBefore = grad.knowledgeSystem.allocated.craft;
  assert.match(settleDlcCareerSchoolAt(grad, at(123 * MIN), () => 0.99)[0], /毕业考没过，已修的 2 节课保留/);
  assert.equal(grad.dlcCareer.school.enrollments[0].lessonsDone, 2);
  assert.equal(grad.dlcCareer.school.activeSchoolExam, null);
  assert.equal(startCareerGradExam(grad, at(124 * MIN)).ok, true);
  assert.match(settleDlcCareerSchoolAt(grad, at(155 * MIN), () => 0)[0], /毕业考通过了，拿到毕业证，理论 \+2/);
  assert.deepEqual(grad.dlcCareer.school.diplomas.craft, ['basic']);
  assert.equal(grad.dlcCareer.school.enrollments.length, 0);
  assert.equal(grad.knowledgeSystem.allocated.craft, theoryBefore + 2);

  // 在家自习：每本每天 2 次，耗精 4、娱乐 +2、好心情 3 小时
  const study = mkState();
  assert.match(studyCareerBookAtHome(study, 'book-cooking-base', T0, { atHome: true }).reason, /手里没有这本教材/);
  buyCareerSupply(study, 'book-cooking-base', T0);
  buyCareerSupply(study, 'kit-cooking-base', T0);
  assert.equal(studyCareerBookAtHome(study, 'book-cooking-base', T0, { atHome: true }).ok, true);
  assert.equal(study.skills.cooking, 2, '配基础器具自习熟练 +2.0');
  assert.equal(study.knowledgeSystem.allocated.cooking, 1.6, '配基础教材自习理论 +1.6');
  assert.equal(study.vitals.fun, 75 + 2);
  assert.equal(study.vitals.energy, 100 - 4);
  assert.ok(study.moodlets.some((m) => m.kind === 'good' && Date.parse(m.expiresAt) - T0.getTime() === 3 * 3_600_000));
  assert.equal(studyCareerBookAtHome(study, 'book-cooking-base', T0, { atHome: true }).ok, true);
  assert.equal(studyCareerBookAtHome(study, 'book-cooking-base', T0, { atHome: true }).ok, false, '每本书每天最多 2 次');
  assert.equal(studyCareerBookAtHome(study, 'book-cooking-base', at(DAY), { atHome: true }).ok, true, '次日翻新');
  assert.equal(studyCareerBookAtHome(study, 'book-cooking-base', at(DAY), { atHome: false }).ok, false, '只能在家自习');

  // catalog：TS 预计算 1–2 条纯中文建议
  const cat = buildCareerCatalog(s, at(2 * MIN));
  assert.equal(cat.recommendedActions.length, 2);
  assert.match(cat.recommendedActions[0], /毕业考/);
  assert.match(cat.recommendedActions[1], /报名「烹饪启蒙班」/, '有余钱时提示可报名第二门专业的启蒙班');
  assert.doesNotMatch(cat.recommendedActions.join(''), /[a-z_]+/i, '建议必须纯中文');
  assert.match(cat.text, /手作启蒙班：在读（第 2\/2 节）/);
  assert.match(cat.text, /已购教材器具：.*《日常布艺与基础针法图解》/);
  assert.equal(buildCareerCatalog(mkState(), T0).recommendedActions.length, 2);
  assert.doesNotMatch(buildCareerCatalog(mkState(0), T0).recommendedActions.join(''), /够报名/);
});

/* ---------------------------------------------------------------- 5. 关停顺延与工具链路 ---------------------------------------------------------------- */

test('DLC3-5 关停释放 busyLease 并停表、重开顺延学籍；life_school 全链路走串行事务与 own 账本', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-dlc3-toggle-'));
  let clock = T0;
  try {
    const { world, host } = mkWorld(dir, () => clock);
    await world.start(host);
    const tool = world.tools().find((t) => t.name === 'life_school');
    const cat = await tool.handler({ action: 'catalog' });
    assert.ok(Array.isArray(cat.recommendedActions) && cat.recommendedActions.length >= 1);
    assert.equal(world.state.dlcCareer, undefined, '只读查课不创建状态');

    const bought = await tool.handler({ action: 'buy_supply', itemId: 'book-craft-base' });
    assert.equal(bought.ok, true, bought.reason);
    const allowanceBefore = world.state.money.allowanceCash;
    assert.equal((await tool.handler({ action: 'enroll', major: 'craft', tier: 'hobby' })).ok, false, '世界层同样校验前置');
    assert.equal((await tool.handler({ action: 'enroll', major: 'craft', tier: 'basic' })).ok, true);
    const ownBefore = world.state.money.ownCash;
    assert.equal((await tool.handler({ action: 'attend' })).ok, true);
    assert.ok(world.state.busyLease?.kind === 'dlc_career_class');
    assert.equal(world.state.money.allowanceCash, allowanceBefore);
    const ledger = readLedgerV2(dir);
    assert.deepEqual(ledger.map((e) => [e.purpose, e.account, e.ownDelta, e.allowanceDelta]), [['career_supply', 'own', -45, 0], ['career_tuition', 'own', -35, 0]]);
    assert.equal(world.state.money.ownCash, ownBefore);

    // 关停：释放 busyLease、记录停机时刻；在读课程只冻结不丢
    world.cfg.dlcCareerAcademyEnabled = false;
    clock = at(10 * MIN);
    await world.settleBeforeTool(clock);
    assert.equal(world.state.busyLease, null);
    assert.equal(world.state.dlcCareer.pausedAtMs, clock.getTime());
    assert.equal(world.state.dlcCareer.school.activeClass.lessonIndex, 1);
    assert.equal(isBusy(world.state, clock), false, '关停后绝不永久卡忙');
    assert.equal(world.tools().some((t) => t.name === 'life_school'), false);
    assert.match((await tool.handler({ action: 'catalog' })).text, /未开启/);

    // 停表 5 天后重开：学籍到期与课程结束时刻整体顺延
    const frozenExp = world.state.dlcCareer.school.enrollments[0].expiresAtMs;
    const frozenEnds = world.state.dlcCareer.school.activeClass.endsAtMs;
    clock = at(5 * DAY);
    world.cfg.dlcCareerAcademyEnabled = true;
    await world.settleBeforeTool(clock);
    assert.equal(world.state.dlcCareer.pausedAtMs, null);
    assert.equal(world.state.dlcCareer.school.enrollments[0].expiresAtMs, frozenExp + 5 * DAY - 10 * MIN);
    assert.equal(world.state.dlcCareer.school.activeClass?.endsAtMs ?? 0, frozenEnds + 5 * DAY - 10 * MIN);
    assert.equal(world.state.dlcCareer.fatigue.lastDecayDay, localDateKey(clock));
    // 重开：顺延后仍未下课的课程补回独占租约，标签与原课程一致
    assert.equal(world.state.busyLease?.kind, 'dlc_career_class');
    assert.equal(world.state.busyLease?.label, '手作启蒙班第 1 节');
    assert.equal(Date.parse(world.state.busyLease?.until ?? ''), frozenEnds + 5 * DAY - 10 * MIN);
    assert.equal(isBusy(world.state, clock), true, '重开后未下课的课程继续独占');
    assert.equal(world.state.dlcCareer.school.activeClass?.lessonIndex, 1, '顺延后课程尚未到点，不提前结算');
    assert.equal(host.pushed.some((e) => e.type === 'life.career_academy'), false);
    clock = at(5 * DAY + 40 * MIN);
    await world.settleBeforeTool(clock);
    assert.equal(world.state.dlcCareer.school.enrollments[0].lessonsDone, 1);
    assert.ok(world.state.dlcCareer.school.activeClass === null);
    assert.equal(world.state.busyLease, null, '下课后释放租约');
    // world 链路（经 advance 归一化）小数理论不丢
    assert.equal(world.state.knowledgeSystem.allocated.craft, 7.3);
    assert.equal(host.pushed.filter((e) => e.type === 'life.career_academy').length, 1);
    assert.match(host.pushed.filter((e) => e.type === 'life.career_academy').at(-1).text, /第 1 节理论课下课了/);

    // 纯函数层：从未启用的档案关停零污染
    const fresh = mkState();
    assert.equal(pauseDlcCareerTimers(fresh, T0.getTime()), false);
    assert.equal(resumeDlcCareerTimers(fresh, T0.getTime()), false);
    assert.equal(fresh.dlcCareer, undefined);
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------------------------------------------------------------- 6. 审计回归 ---------------------------------------------------------------- */

test('DLC3-6 审计回归：小数理论、关停/重开租约、自习上限与回执、插班考守卫、学籍保留、工单 id', () => {
  const study = (s, bookId, now) => studyCareerBookAtHome(s, bookId, now, { atHome: true });

  // P1-1 理论点数保留 1 位小数：归一化与 advance 都不再把 7.3 抹成 7
  const dec = mkState();
  dec.knowledgeSystem.allocated.craft = 7.3;
  assert.equal(normalize(JSON.parse(JSON.stringify(dec)), T0).knowledgeSystem.allocated.craft, 7.3);
  advance(dec, at(5 * MIN), { dlcCompanionEnabled: false });
  assert.equal(dec.knowledgeSystem.allocated.craft, 7.3);
  for (const [raw, want] of [[120.04, 100], [-3, 0], [7.26, 7.3]]) {
    const r = JSON.parse(JSON.stringify(dec));
    r.knowledgeSystem.allocated.craft = raw;
    assert.equal(normalize(r, T0).knowledgeSystem.allocated.craft, want);
  }

  // P1-2 ① 关停只释放三期自己的租约，二期爱好外出的 duty-break 租约不动
  const other = mkState();
  other.dlcCareer = freshDlcCareerState(T0.getTime());
  other.busyLease = { leaseId: 'l-outing', kind: 'hobby_outing', mode: 'duty-break', until: at(30 * MIN).toISOString() };
  assert.equal(pauseDlcCareerTimers(other, T0.getTime()), true);
  assert.equal(other.busyLease?.kind, 'hobby_outing');
  assert.equal(resumeDlcCareerTimers(other, T0.getTime()), true);
  assert.equal(other.busyLease?.kind, 'hobby_outing', '重开也不覆盖别的模块的租约');

  // P1-2 ② 重开：顺延后仍未下课 / 未出成绩的，补回同类独占租约；已到期的不再补
  const reopen = mkState();
  enrollCareerSchool(reopen, 'craft', 'basic', T0);
  attendCareerClass(reopen, T0);
  pauseDlcCareerTimers(reopen, at(10 * MIN).getTime());
  assert.equal(reopen.busyLease, null);
  assert.equal(isBusy(reopen, at(10 * MIN)), false, '关停后不卡忙');
  resumeDlcCareerTimers(reopen, at(DAY).getTime());
  assert.equal(reopen.busyLease?.kind, 'dlc_career_class');
  assert.equal(reopen.busyLease?.mode, 'exclusive');
  assert.equal(reopen.busyLease?.label, '手作启蒙班第 1 节');
  assert.equal(Date.parse(reopen.busyLease.until), T0.getTime() + 45 * MIN + DAY - 10 * MIN);
  assert.equal(isBusy(reopen, at(DAY)), true);
  const examReopen = mkState();
  examReopen.skills.craft = 30;
  startCareerPlacementExam(examReopen, 'craft', 'professional', T0);
  pauseDlcCareerTimers(examReopen, at(1 * MIN).getTime());
  resumeDlcCareerTimers(examReopen, at(2 * MIN).getTime());
  assert.equal(examReopen.busyLease?.kind, 'dlc_career_school_exam');
  assert.equal(examReopen.busyLease?.label, '手作专业级插班考');
  const late = mkState();
  enrollCareerSchool(late, 'craft', 'basic', T0);
  attendCareerClass(late, T0);
  pauseDlcCareerTimers(late, at(60 * MIN).getTime());
  resumeDlcCareerTimers(late, at(60 * MIN).getTime());
  assert.equal(late.busyLease, null, '顺延后已到点的课程不补发租约，交给到点结算');

  // P1-2 ③ 课程 / 考试进行中时，上课、插班考、毕业考、自习全部拒绝（即使租约丢失），零变更
  const locked = mkState();
  enrollCareerSchool(locked, 'craft', 'basic', T0);
  buyCareerSupply(locked, 'book-craft-base', at(1 * MIN));
  assert.equal(attendCareerClass(locked, at(2 * MIN)).ok, true);
  locked.busyLease = null;
  locked.skills.craft = 60;
  locked.skills.photo = 60;
  const lockedSnap = snap(locked);
  const rejections = [
    attendCareerClass(locked, at(3 * MIN)),
    startCareerPlacementExam(locked, 'photo', 'hobby', at(3 * MIN)),
    startCareerGradExam(locked, at(3 * MIN)),
    study(locked, 'book-craft-base', at(3 * MIN)),
  ];
  for (const r of rejections) {
    assert.equal(r.ok, false);
    assert.match(r.reason, /还没结束/);
  }
  assert.equal(snap(locked), lockedSnap);

  // P1-3 自习：基础教材 + 器具最多把熟练补到 15，到 15 后不再长熟练；同一毫秒连读两次两次都生效
  const cap = mkState();
  buyCareerSupply(cap, 'book-cooking-base', T0);
  buyCareerSupply(cap, 'kit-cooking-base', T0);
  cap.skills.cooking = 14.2;
  const capFirst = study(cap, 'book-cooking-base', T0);
  assert.equal(capFirst.ok, true, capFirst.reason);
  assert.equal(cap.skills.cooking, 15, '熟练只补到 15');
  assert.equal(cap.knowledgeSystem.allocated.cooking, 1.6);
  const capSecond = study(cap, 'book-cooking-base', T0);
  assert.equal(capSecond.ok, true, capSecond.reason);
  assert.doesNotMatch(capSecond.text, /熟练/);
  assert.equal(cap.skills.cooking, 15, '熟练 ≥15 后自习不再长熟练');
  assert.equal(cap.knowledgeSystem.allocated.cooking, 3.2, '第二次自习的成长不被回执去重吞掉');
  // 进阶器具向下兼容基础教材；进阶教材 + 进阶器具只涨理论
  const advKit = mkState();
  buyCareerSupply(advKit, 'book-cooking-base', T0);
  buyCareerSupply(advKit, 'kit-cooking-adv', T0);
  assert.equal(study(advKit, 'book-cooking-base', T0).ok, true);
  assert.equal(advKit.skills.cooking, 2);
  assert.equal(advKit.knowledgeSystem.allocated.cooking, 1.6);
  const adv = mkState();
  buyCareerSupply(adv, 'book-cooking-adv', T0);
  buyCareerSupply(adv, 'kit-cooking-adv', T0);
  assert.equal(study(adv, 'book-cooking-adv', T0).ok, true);
  assert.equal(adv.skills.cooking, 0);
  assert.equal(adv.knowledgeSystem.allocated.cooking, 2);

  // P1-4 插班考守卫：已有本级毕业证 / 上一级毕业证 / 本级在读，都不扣精力直接拒绝
  const guards = mkState();
  guards.dlcCareer = freshDlcCareerState(T0.getTime());
  guards.skills.craft = 60;
  guards.skills.photo = 60;
  guards.dlcCareer.school.diplomas.craft = ['basic', 'hobby', 'professional'];
  assert.match(startCareerPlacementExam(guards, 'craft', 'professional', T0).reason, /毕业证已经拿到/);
  assert.match(startCareerPlacementExam(guards, 'craft', 'research', T0).reason, /可以直接报名/);
  guards.dlcCareer.school.diplomas.photo = ['basic', 'hobby'];
  assert.equal(enrollCareerSchool(guards, 'photo', 'professional', T0).ok, true);
  assert.match(startCareerPlacementExam(guards, 'photo', 'professional', T0).reason, /已经在读了/);
  assert.equal(guards.vitals.energy, 100);
  assert.equal(guards.dlcCareer.school.activeSchoolExam, null);

  // P1-5 报名先清过期学籍；归一化优先保留未过期的在读学籍
  const stale = mkState();
  stale.dlcCareer = freshDlcCareerState(T0.getTime());
  assert.equal(enrollCareerSchool(stale, 'craft', 'basic', T0).ok, true);
  stale.dlcCareer.school.diplomas.craft = ['basic'];
  const later = at(22 * DAY);
  assert.equal(enrollCareerSchool(stale, 'craft', 'hobby', later).ok, true, '过期学籍不占「同时在读 2 门」的名额');
  assert.equal(stale.dlcCareer.school.enrollments.length, 1);
  const rawStale = JSON.parse(JSON.stringify(stale));
  rawStale.dlcCareer.school.enrollments = [
    { ...stale.dlcCareer.school.enrollments[0], enrollmentId: 'e-old', tier: 'basic', expiresAtMs: 1 },
    { ...stale.dlcCareer.school.enrollments[0], enrollmentId: 'e-live-a' },
    { ...stale.dlcCareer.school.enrollments[0], enrollmentId: 'e-live-b' },
  ];
  assert.deepEqual(normalize(rawStale, later).dlcCareer.school.enrollments.map((e) => e.enrollmentId), ['e-live-a', 'e-live-b']);
  // P2-4 catalog 的「可报名」名额按未过期学籍算
  assert.ok(buildCareerCatalog(stale, later).recommendedActions.some((t) => /够报名/.test(t)));
  const full = mkState();
  enrollCareerSchool(full, 'craft', 'basic', T0);
  enrollCareerSchool(full, 'cooking', 'basic', T0);
  assert.doesNotMatch(buildCareerCatalog(full, T0).recommendedActions.join(''), /够报名/);

  // P1-6 工单 id 与规格 §2.2 逐字一致
  const expectedIds = ['unlicensed-odd', 'unlicensed-skilled', 'assist-normal', 'typical-normal', 'typical-duty', 'core-normal', 'core-duty', 'core-intense'];
  const allIds = CAREER_MAJOR_SPECS.flatMap((m) => m.shifts.map((s) => s.id));
  assert.equal(new Set(allIds).size, 32);
  for (const m of CAREER_MAJOR_SPECS) {
    assert.deepEqual(m.shifts.map((s) => s.id), expectedIds.map((suffix) => `${m.id}-${suffix}`));
    for (const s of m.shifts) assert.equal('idSuffix' in s, false);
  }

  // P2-3 到点结算只释放学校自己的课程 / 学校考试租约，不碰阶段 2 的排班、执照考试租约
  const stage2 = mkState();
  stage2.dlcCareer = freshDlcCareerState(T0.getTime());
  for (const kind of ['dlc_career_shift', 'dlc_career_exam']) {
    stage2.busyLease = { leaseId: `l-${kind}`, kind, mode: 'exclusive', until: at(60 * MIN).toISOString() };
    settleDlcCareerSchoolAt(stage2, T0, () => 0);
    assert.equal(stage2.busyLease?.kind, kind);
  }

  // P2-2 同时在读 2 门时，上课 / 毕业考按传入的专业 + 阶梯精确选课
  const two = mkState();
  two.dlcCareer = freshDlcCareerState(T0.getTime());
  assert.equal(enrollCareerSchool(two, 'craft', 'basic', T0).ok, true);
  two.dlcCareer.school.diplomas.craft = ['basic'];
  assert.equal(enrollCareerSchool(two, 'craft', 'hobby', T0).ok, true);
  assert.match(attendCareerClass(two, T0, { major: 'photo' }).reason, /没有指定的在读课程/);
  assert.equal(attendCareerClass(two, T0, { tier: 'basic' }).ok, true);
  assert.equal(two.dlcCareer.school.activeClass.tier, 'basic');
  settleDlcCareerSchoolAt(two, at(45 * MIN), () => 0);
  assert.equal(attendCareerClass(two, at(46 * MIN), { major: 'craft', tier: 'basic' }).ok, true);
  settleDlcCareerSchoolAt(two, at(92 * MIN), () => 0);
  assert.equal(two.dlcCareer.school.enrollments.find((e) => e.tier === 'hobby').lessonsDone, 0, '精确选课不会误上另一门');
  const wrongExam = startCareerGradExam(two, at(93 * MIN), { major: 'craft', tier: 'hobby' });
  assert.equal(wrongExam.ok, false);
  assert.match(wrongExam.reason, /还没修满 2 节课/);
  const rightExam = startCareerGradExam(two, at(93 * MIN), { tier: 'basic' });
  assert.equal(rightExam.ok, true, rightExam.reason);
  assert.equal(two.dlcCareer.school.activeSchoolExam.tier, 'basic');
  settleDlcCareerSchoolAt(two, at(124 * MIN), () => 0);
  assert.equal(attendCareerClass(two, at(DAY), { tier: 'hobby' }).ok, true);
  assert.equal(two.dlcCareer.school.activeClass.tier, 'hobby');

  // P2-1 本体报班在 duty-break 下同样被拒
  const dutyEnroll = mkState();
  dutyEnroll.busyLease = { leaseId: 'l-duty', kind: 'shift', mode: 'duty-break', until: at(30 * MIN).toISOString() };
  assert.match(applyEnrollCourse(dutyEnroll, 'craft', 'basic', T0).reason, /占用/);
});
