/**
 * 三期职业拓展 DLC · 阶段 2 回归：职业状态机 + 32 档工单 + 3 态证书 + 32 工具 + 带薪休整 + life_career + 动态摘要。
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
import { freshState, normalize, applyWork, applyAct, isBusy } from '../src/state.ts';
import { readLedgerV2 } from '../src/ledger.ts';
import { freshDlcCareerState, pauseDlcCareerTimers, resumeDlcCareerTimers } from '../src/dlc-career-types.ts';
import { CAREER_MAJOR_SPECS, CAREER_PART_TIME_TEMPLATES, CAREER_TOOL_BRIDGE, CAREER_TOOLS, CAREER_LEGACY_JUNIOR_DISCOUNT, CAREER_LEGACY_UNMAPPED_CERTS } from '../src/dlc-career-data.ts';
import {
  CAREER_EXAM_SPECS, buildCareerAcademySummary, buildCareerBoard, careerExamBoard, careerLeaveQuota, careerPartTimeBoard,
  careerShiftAccess, endCareerShift, equipCareerTools, settleDlcCareerAt, startCareerExam, startCareerOvertime, startCareerPartTime,
  startCareerShift, takeCareerLeave,
} from '../src/dlc-career-engine.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = new Date(2026, 11, 25, 10, 0, 0);
const at = (offsetMs, base = T0) => new Date(base.getTime() + offsetMs);
const localDay = (y, m, d, h = 10, min = 0) => new Date(y, m - 1, d, h, min);
const keyOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const PASS = () => 0;
const FAIL = () => 0.999;
/** 工单结算用：必出「合格」而非次品（0 会落进次品区） */
const OK = () => 0.5;
const ENGINE_SRC = readFileSync(new URL('../src/dlc-career-engine.ts', import.meta.url), 'utf8');
const FORBIDDEN = /她|\b(she|her|hers)\b|芦花塘|🪙/i;
/** 裸英文枚举 / id（建议与摘要里不允许出现） */
const RAW_ENUM = /[a-z]+-[a-z]+|[a-z]+_[a-z]+|\b(craft|cooking|writing|photo|junior|mid|senior)\b/;

function estTokens(s) {
  let nonAscii = 0;
  let ascii = 0;
  for (const ch of s) {
    if (ch.codePointAt(0) > 0x7f) nonAscii++;
    else ascii++;
  }
  return Math.round(nonAscii * 0.7 + ascii * 0.28);
}

const payloadOf = (tools) => JSON.stringify(tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));
const sha1 = (s) => createHash('sha1').update(s).digest('hex');
const lf = (s) => s.replace(/\r\n/g, '\n');
const tplOf = (shiftId) => {
  for (const spec of CAREER_MAJOR_SPECS) {
    const tpl = spec.shifts.find((x) => x.id === shiftId);
    if (tpl) return tpl;
  }
  throw new Error(`unknown shift ${shiftId}`);
};
const shiftLevel = (tpl) => (tpl.tier === 'unlicensed_odd' || tpl.tier === 'unlicensed_skilled' ? null : tpl.tier === 'assist' ? 'junior' : tpl.tier === 'typical' ? 'mid' : 'senior');

/** 有钱、精力充足、持有指定资格的档案；ownCash 与 allowanceCash 严格分账。 */
function mkState(ownCash = 1000, certs = {}) {
  const s = freshState(T0);
  s.money.ownCash = ownCash;
  s.money.allowanceCash = 5000;
  s.money.cash = ownCash + 5000;
  s.vitals.energy = 100;
  s.vitals.food = 80;
  s.dlcCareer = freshDlcCareerState(T0.getTime());
  s.dlcCareer.fatigue.lastDecayDay = '2026-12-25';
  for (const [major, spec] of Object.entries(certs)) {
    s.dlcCareer.certs[major] = typeof spec === 'string' ? certRecord(spec) : spec;
  }
  return s;
}

function certRecord(level, status = 'formal', expiresAtMs = T0.getTime() + 20 * DAY, extra = {}) {
  return { status, level, obtainedAtMs: T0.getTime() - 30 * DAY, expiresAtMs, retakesLeft: status === 'grace' ? 2 : 0, ...extra };
}

/** 跑完一班：开班 → 推进到基础班完工（值守班停在工间休整）。 */
function runShift(s, major, shiftId, now = T0, rng = PASS, opts = {}) {
  const started = startCareerShift(s, major, shiftId, now, { rng, ...opts });
  assert.equal(started.ok, true, `${shiftId}: ${started.reason}`);
  const notes = settleDlcCareerAt(s, at(tplOf(shiftId).minutes * MIN, now), { rng, ...opts });
  return { started, notes, item: s.dlcCareer.history.at(-1) };
}

function mkWorld(dir, now, cfgPatch = {}) {
  const host = {
    pushed: [],
    deferred: [],
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    store: {},
    drainPendingEvents: async () => [],
    pushEvent: async (e, opts) => { const env = { ...e, opts }; host.pushed.push(env); return env; },
    pushDeferred: (e, opts) => { host.deferred.push({ ...e, opts }); },
  };
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', dlcCareerAcademyEnabled: true, ...cfgPatch },
    dataDir: dir, botName: '大肥鱼', now: () => (typeof now === 'function' ? now() : now), rnd: OK,
  });
  return { world, host };
}

/* ---------------------------------------------------------------- 1. 防通胀 8 档与 4 专业一致 ---------------------------------------------------------------- */

// cfb4fe6 实际五档应发（分，次品到臻品），开工熟练和疲劳均为 0。
// 次品率用千分数，质量工具按百分比调整后四档相对权重。表独立于被测报价、补足和实发。
const capped = [18200, 57600, 78800, 88436, 98500];
const intense3161 = {
  plain:     { town: 1,   research: false, defect: 80, gross: [16250, 51750, 71000, 79700, 88750] },
  town:      { town: 1.2, research: false, defect: 80, gross: [17875, 56625, 77500, 86980, 96875] },
  research:  { town: 1,   research: true,  defect: 60, gross: [16900, 53700, 73600, 82612, 92000] },
  cap:       { town: 1.2, research: true,  defect: 60, gross: capped },
  stability: { town: 1.2, research: true,  defect: 50, gross: [18200, 57600, 78800, 87562, 96680], tool: 'stability-t2', cost: 800 },
  quality:   { town: 1.2, research: true,  defect: 75, gross: capped, tool: 'quality-t2', cost: 800, tilt: 24 },
  quality1:  { town: 1.2, research: true,  defect: 68, gross: capped, tool: 'quality-t1', cost: 470, tilt: 14 },
};
const grades = ['defect', 'qualified', 'good', 'fine', 'masterpiece'];
const cents = value => Math.round(value * 100);
const sum = values => values.reduce((a, b) => a + b, 0);

function checkIntense(spec, key, N) {
  const { town, research, tool, cost = 0, defect, tilt = 0, gross } = intense3161[key];
  const weights = [10, 35, 35, 20].map((w, i) => w * (100 + (i < 2 ? -tilt : tilt)));
  const mass = [defect * sum(weights), ...weights.map(w => (1000 - defect) * w)];
  const ends = mass.map((_, i) => Math.round(N * sum(mass.slice(0, i + 1)) / sum(mass)));
  const standard = gross[2], floor = Math.round(standard * 80 / 100);
  const historical = gross.map(v => v - 3400);
  const expected = gross.map(v => Math.max(v, floor) - 3400);
  const weighted = (values, counts) => sum(values.map((v, i) => v * counts[i]));
  const preview = Math.round(weighted(expected, mass) / sum(mass)) / 100;
  const base = [16250, 48750, 65000, key === 'stability' ? 72020 : 72800, key === 'stability' ? 79625 : 81250];
  const allowance = [0, 3000, 6000, 6900, 7500];
  const hits = grades.map(() => 0), paid = [];
  let total = 0;
  for (let i = 0; i < N; i++) {
    const s = mkState(5000, { [spec.id]: 'senior' });
    if (research) s.dlcCareer.school.diplomas[spec.id] = ['research'];
    if (tool) assert.ok(equipCareerTools(s, spec.id, [`tool-${spec.id}-${tool}`, CAREER_TOOL_BRIDGE.id], T0).ok);
    assert.equal(s.money.ownCash, 5000 - cost);
    const { started, notes, item } = runShift(s, spec.id, `${spec.id}-core-intense`, T0, () => (i + 0.5) / N,
      { townPayMults: { [spec.townPayBuffKey]: town } });
    const g = ends.findIndex(end => i < end);
    assert.equal(item.grade, grades[g], `${spec.id}/${key}/${i}`);
    hits[g]++;
    if (!i) assert.ok(started.text.includes(`预计净得 ¥${preview}`), started.text);
    assert.equal(Date.parse(started.until) - T0.getTime(), 510 * MIN);
    assert.deepEqual([s.vitals.energy, s.dlcCareer.fatigue.byMajor[spec.id]], [60, 28]);
    assert.deepEqual([started.paid, item.materialCost, item.cycleBonus, item.overtimePay], [34, 34, 0, 0]);
    assert.deepEqual([cents(item.basePay), item.skillBonus, cents(item.allowance), cents(item.extraBonus)],
      [base[g], 0, allowance[g], gross[g] - base[g] - allowance[g]]);
    if (key === 'cap' || key === 'town') {
      assert.ok(Math.abs(item.extraBonus - item.basePay * (key === 'cap' ? 0.12 : 0.1)) < 0.011);
    }
    const due = Math.max(gross[g], floor);
    assert.deepEqual(item.wage, {
      standard: standard / 100, guaranteed: floor / 100, performance: (Math.min(standard, due) - floor) / 100,
      premium: Math.max(0, due - standard) / 100, gross: due / 100, topUp: (due - gross[g]) / 100,
    });
    assert.equal(notes[0].ledger.amount, due / 100);
    assert.equal(item.netPay, (due - 3400) / 100);
    assert.equal(cents(s.money.ownCash - (5000 - cost)), due - 3400);
    assert.equal(s.money.allowanceCash, 5000);
    paid[g] = cents(item.netPay);
    total += paid[g];
  }
  // 原样本均为首班。先审计扣料后的真实累计，再对历史表和实付各摊入 200 / 5。
  assert.deepEqual(hits, ends.map((end, i) => end - (ends[i - 1] ?? 0)));
  assert.equal(total, weighted(expected, hits));
  assert.equal(Math.max(...paid), Math.max(...historical), key + ' 保底不改变原臻品峰值');
  for (const counts of [hits, mass]) {
    const n = sum(counts), lower = (key === 'plain' ? 700 : 750) * 100 * n;
    const old = weighted(historical, counts) + 4000 * n;
    const actual = weighted(paid, counts) + 4000 * n;
    assert.ok(old >= lower && old <= 82000 * n, key + ' 原工资均值 ' + old / (100 * n));
    assert.equal(actual, weighted(expected, counts) + 4000 * n);
    assert.ok(actual >= lower && actual >= old && actual - old <= 4100 * n,
      `${key} 本地候选每班增加 ¥${(actual - old) / (100 * n)}，上限 ¥41`);
  }
  return { mean: total / (100 * N) + 40, peak: Math.max(...paid) / 100 };
}

test('DLC3-2.1 4 专业 32 档跑通；绝不叠乘本体薪酬倍率；城邦折半 + 研修证加法封顶 +12%；高强度原期望上限 ¥820、完班保底增量 ≤ ¥41、臻品峰值 < ¥1,000；续班封顶；连打 6 天 0.90x', () => {
  assert.doesNotMatch(ENGINE_SRC, /skillPayMultiplier\s*\(/, '执业结算绝不调用本体 skillPayMultiplier');
  const N = 1200;
  const expectations = [];
  for (const spec of CAREER_MAJOR_SPECS) {
    // 32 档逐档跑通，三账工龄按模板写入
    for (const tpl of spec.shifts) {
      const level = shiftLevel(tpl);
      const s = mkState(5000, level ? { [spec.id]: level } : {});
      s.job.days = 200;
      s.dlcCareer.domainWorkdays[spec.id] = 200;
      const { item } = runShift(s, spec.id, tpl.id);
      assert.equal(item.endMode, 'finish');
      assert.equal(s.dlcCareer.domainWorkdays[spec.id], 200 + tpl.domainWorkdays);
      assert.equal(s.job.days, 200 + tpl.generalWorkdays);
      assert.equal(s.dlcCareer.monthlyFormalShifts.byMajor[spec.id], 1);
      // 值守班基础班完工后进入工间休整，其余班次直接收工释放租约
      if (tpl.mode === 'duty') {
        assert.equal(s.dlcCareer.activeShift.phase, 'duty_break');
        assert.equal(s.busyLease.kind, 'dlc_career_duty_break');
      } else assert.equal(s.busyLease, null);
    }
    const peaks = {};
    for (const key of Object.keys(intense3161)) {
      const { mean, peak } = checkIntense(spec, key, N);
      if (key === 'plain') expectations.push(mean);
      peaks[key] = peak;
      assert.ok(peak < 1000, `${spec.label}高强度臻品峰值(${key}) ${peak} 必须 < ¥1,000`);
    }
    assert.ok(peaks.stability <= peaks.cap && peaks.quality <= peaks.cap && peaks.quality1 <= peaks.cap, '稳定 / 质量进阶工具不抬高臻品峰值');
  }
  for (const e of expectations) assert.equal(e, expectations[0], '4 专业同档数值完全一致，杜绝跨专业套利');

  // 城邦 1.20 折半为 +10%，只作用于基本班底薪，不作用于完工津贴
  const plain = mkState(5000, { craft: 'senior' });
  const p0 = runShift(plain, 'craft', 'craft-core-normal').item;
  const town = mkState(5000, { craft: 'senior' });
  const p1 = runShift(town, 'craft', 'craft-core-normal', T0, PASS, { townPayMults: { craft_pay_mult: 1.2 } }).item;
  assert.equal(p0.extraBonus, 0);
  assert.ok(Math.abs(p1.extraBonus - p1.basePay * 0.1) < 0.011, '城邦 1.20 折半为 +10%');
  assert.equal(p1.basePay, p0.basePay);
  assert.equal(p1.allowance, p0.allowance, '城邦加成不作用于完工津贴');

  // 原随机值 0 命中次品。熟练工资差额和补足差额都进入自有钱包，良品则没有补足。
  for (const [roll, grade, base, allowance, bonus, topUps] of [
    [0, 'defect', 130, 0, 23.4, [334, 385.48]],
    [0.36, 'good', 520, 60, 93.6, [0, 0]],
  ]) {
    const net = [0, 100].map((skill, i) => {
      const s = mkState(5000, { craft: 'senior' });
      s.skills.craft = skill;
      const { item } = runShift(s, 'craft', 'craft-core-normal', T0, () => roll);
      assert.equal(item.grade, grade);
      assert.deepEqual([item.basePay, item.allowance, item.skillBonus], [base, allowance, i * bonus]);
      assert.equal(item.wage.topUp, topUps[i]);
      const oldNet = cents(base + allowance + i * bonus - 24);
      assert.equal(cents(item.netPay), oldNet + cents(topUps[i]));
      assert.equal(cents(s.money.ownCash - 5000), cents(item.netPay));
      return cents(item.netPay);
    });
    assert.equal(bonus, base * 0.18);
    assert.equal(net[1] - net[0], cents(bonus) + cents(topUps[1]) - cents(topUps[0]));
  }

  // 工龄替代通道：不发完工津贴与周期奖；值守典型 / 高强度不可走替代道
  const alt = mkState(5000, { craft: 'junior' });
  alt.dlcCareer.domainWorkdays.craft = 65;
  assert.equal(careerShiftAccess(alt, 'craft', tplOf('craft-typical-normal')).viaAlt, true);
  const altItem = runShift(alt, 'craft', 'craft-typical-normal', T0, () => 0.9).item;
  assert.equal(altItem.allowance, 0);
  assert.notEqual(altItem.grade, 'defect');
  assert.equal(altItem.cycleBonus, 0);
  assert.equal(runShift(mkState(5000, { craft: 'mid' }), 'craft', 'craft-typical-normal', T0, () => 0.9).item.allowance > 0, true, '资格通道发完工津贴');
  assert.equal(alt.dlcCareer.cycleCountByMajor.craft, undefined, '替代道不计周期奖');
  for (const id of ['craft-typical-duty', 'craft-core-duty', 'craft-core-intense']) {
    assert.equal(careerShiftAccess(alt, 'craft', tplOf(id)).ok, false, `${id} 不能走工龄替代通道`);
  }
  const altCore = mkState(5000, { craft: 'mid' });
  altCore.dlcCareer.domainWorkdays.craft = 60;
  assert.equal(careerShiftAccess(altCore, 'craft', tplOf('craft-core-normal')).ok, true);
  assert.equal(careerShiftAccess(altCore, 'craft', tplOf('craft-core-normal')).viaAlt, true);
  // 核心值守可走工龄替代通道（有效中级 + 本专业工龄 ≥60 天）：无高级完工津贴与周期奖，续班照常
  const altDuty = careerShiftAccess(altCore, 'craft', tplOf('craft-core-duty'));
  assert.equal(altDuty.ok, true);
  assert.equal(altDuty.viaAlt, true);
  assert.equal(careerShiftAccess(altCore, 'craft', tplOf('craft-core-intense')).ok, false, '高强度不能走工龄替代通道');
  assert.equal(startCareerShift(altCore, 'craft', 'craft-core-duty', T0, { rng: OK }).ok, true);
  assert.equal(altCore.dlcCareer.activeShift.viaExperienceAlt, true);
  settleDlcCareerAt(altCore, at(480 * MIN), { rng: OK });
  assert.equal(altCore.dlcCareer.history.at(-1).allowance, 0);
  assert.equal(altCore.dlcCareer.history.at(-1).cycleBonus, 0);
  assert.equal(altCore.dlcCareer.cycleCountByMajor.craft, undefined, '替代道值守班不计周期奖');
  assert.equal(startCareerOvertime(altCore, 60, at(481 * MIN), { rng: OK }).ok, true);
  const grace = mkState(5000, { craft: certRecord('senior', 'grace') });
  assert.equal(careerShiftAccess(grace, 'craft', tplOf('craft-core-intense')).ok, false, '高级宽限期不能接高强度');

  // 值守续班严格 <= 底薪 × 30%，每小时耗精 12、疲劳 +5，工龄按 otMinutes / baseMinutes 追加
  for (const id of ['craft-typical-duty', 'craft-core-duty']) {
    const s = mkState(5000, { craft: 'senior' });
    const tpl = tplOf(id);
    const started = startCareerShift(s, 'craft', id, T0, { rng: PASS });
    assert.equal(started.ok, true, started.reason);
    assert.equal(s.busyLease.kind, 'dlc_career_shift');
    assert.equal(s.busyLease.mode, 'exclusive');
    assert.equal(s.dlcCareer.activeShift.lockedCertLevel, 'senior');
    assert.equal(s.dlcCareer.activeShift.lockedIdentity, 'expert');
    const baseAt = at(tpl.minutes * MIN);
    settleDlcCareerAt(s, baseAt, { rng: PASS });
    assert.equal(s.dlcCareer.activeShift.phase, 'duty_break');
    assert.equal(s.busyLease.kind, 'dlc_career_duty_break');
    assert.equal(s.busyLease.mode, 'duty-break');
    assert.equal(isBusy(s, at(MIN, baseAt), { allowDutyBreak: true }), false, '工间休整不阻塞吃饭歇息');
    assert.equal(isBusy(s, at(MIN, baseAt)), true, '工间休整期间出工 / 考证等仍然被占');
    s.activity = null;
    assert.doesNotMatch(applyAct(s, 'rest', at(MIN, baseAt)).reason ?? '', /占用/);
    s.activity = null;
    assert.match(applyWork(s, '出工', at(MIN, baseAt)).reason ?? '', /占用|出过工/);
    const energy = s.vitals.energy;
    const overtime = startCareerOvertime(s, 120, at(2 * MIN, baseAt), { rng: PASS });
    assert.equal(overtime.ok, true, overtime.reason);
    assert.equal(s.vitals.energy, energy - 24);
    assert.equal(s.busyLease.mode, 'exclusive');
    assert.equal(s.busyLease.kind, 'dlc_career_shift');
    assert.equal(isBusy(s, at(3 * MIN, baseAt)), true, '续班期间恢复独占忙碌');
    const notes = settleDlcCareerAt(s, at(123 * MIN, baseAt), { rng: PASS });
    const item = s.dlcCareer.history.at(-1);
    assert.ok(item.overtimePay > 0 && item.overtimePay <= tpl.basePay * 0.3, `${id} 续班 ${item.overtimePay} 应 ≤ 底薪 30%`);
    assert.equal(s.dlcCareer.activeShift, null);
    assert.equal(s.busyLease, null);
    assert.ok(notes.some((n) => /续班工钱/.test(n.text)));
    assert.equal(s.dlcCareer.domainWorkdays.craft, Math.round((1 + 120 / tpl.minutes) * 100) / 100);
    assert.equal(s.job.days, 1 + 120 / tpl.minutes);
    assert.equal(s.dlcCareer.fatigue.byMajor.craft, tpl.fatigueGain + 10);
  }
  // 典型值守：时薪 57.14 × 2h × 1.25 ≈ 142.86 > 120 → 封顶 120
  {
    const s = mkState(5000, { craft: 'mid' });
    assert.equal(startCareerShift(s, 'craft', 'craft-typical-duty', T0, { rng: PASS }).ok, true);
    settleDlcCareerAt(s, at(420 * MIN), { rng: PASS });
    assert.equal(startCareerOvertime(s, 120, at(421 * MIN), { rng: PASS }).ok, true);
    settleDlcCareerAt(s, at(541 * MIN), { rng: PASS });
    assert.equal(s.dlcCareer.history.at(-1).overtimePay, 120);
  }
  // 续班时长越界拒绝
  {
    const s = mkState(5000, { craft: 'mid' });
    startCareerShift(s, 'craft', 'craft-typical-duty', T0, { rng: PASS });
    settleDlcCareerAt(s, at(420 * MIN), { rng: PASS });
    for (const m of [59, 121, NaN]) assert.equal(startCareerOvertime(s, m, at(421 * MIN), { rng: PASS }).ok, false);
    assert.equal(s.dlcCareer.activeShift.phase, 'duty_break');
    assert.equal(endCareerShift(s, 'finish', at(422 * MIN), { rng: PASS }).ok, true, '工间休整里可直接结清');
    assert.equal(s.dlcCareer.activeShift, null);
  }

  // 连打 6 天高强度：第 6 天开工疲劳 65，触发 0.90x 折薪（随机点 0.36 在各档次品率下都落在「良品」，品质倍率恒定）
  const GOOD = () => 0.36;
  const streak = mkState(5000, { cooking: 'senior' });
  const pays = [];
  for (let d = 0; d < 6; d += 1) {
    const start = localDay(2026, 12, 25 + d, 9);
    streak.vitals.energy = 100;
    assert.equal(startCareerShift(streak, 'cooking', 'cooking-core-intense', start, { rng: GOOD }).ok, true);
    assert.equal(streak.dlcCareer.activeShift.startFatigue, [0, 13, 26, 39, 52, 65][d]);
    settleDlcCareerAt(streak, at(9 * HOUR, start), { rng: GOOD });
    pays.push(streak.dlcCareer.history.at(-1).basePay);
  }
  assert.equal(pays[4], pays[0], '疲劳 52 尚未触发折薪');
  assert.equal(pays[5], Math.round(pays[0] * 0.9 * 100) / 100, '疲劳 65 按 0.90x 折薪');
  assert.equal(streak.dlcCareer.fatigue.byMajor.cooking, 93, '单班 +28，次日开工前衰减 15');
  assert.equal(streak.dlcCareer.cycleCountByMajor.cooking, 1, '第 5 班发周期奖后归零');
  assert.equal(streak.dlcCareer.history[4].cycleBonus, 200);
});

/* ---------------------------------------------------------------- 9. 预算门禁与单源对齐 ---------------------------------------------------------------- */

test('DLC3-2.9 dlc3-delta ≤ 1,800 / 600；def-22 / full-25 / all-28 达标且与 LIFE_DESCRIBE.tools 1:1 deepEqual；关闭态 20/23/26 零字节回退；红线文件 0 字节 diff', () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-dlc3-s2-budget-'));
  try {
    const mk = (extra) => new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, ...extra }, dataDir: dir, botName: '大肥鱼' }).tools();
    const on = { dlcCompanionEnabled: true };
    const hub = { hubUrl: 'https://hub.example.test' };
    const closed = {
      def: mk({ ...on }),
      full: mk({ ...on, dlcEstateEnabled: true, ...hub, imageEnabled: true, diaryEnabled: true }),
      all: mk({ ...on, ...hub, allowModelManageMedia: true }),
    };
    const closedTools = Object.values(closed);
    assert.deepEqual(closedTools.map((t) => t.length), [20, 23, 26]);
    assert.deepEqual(closedTools.map((t) => payloadOf(t).length), [18_615, 19_666, 21_559], '关闭态字符数与 3.18.1 攻略+宴会合照基线一致');
    assert.deepEqual(closedTools.map((t) => estTokens(payloadOf(wageTools(t, true)))), [5946, 6307, 6922]);
    assert.deepEqual(closedTools.map((t) => estTokens(payloadOf(t))), [5933, 6299, 6914]);
    for (const tools of closedTools) assert.equal(tools.some((t) => t.name === 'life_career' || t.name === 'life_school'), false);
    const open = {
      def: mk({ ...on, dlcCareerAcademyEnabled: true }),
      full: mk({ ...on, dlcCareerAcademyEnabled: true, dlcEstateEnabled: true, ...hub, imageEnabled: true, diaryEnabled: true }),
      all: mk({ ...on, dlcCareerAcademyEnabled: true, ...hub, allowModelManageMedia: true }),
    };
    const openTools = Object.values(open);
    assert.deepEqual(openTools.map((t) => t.length), [22, 25, 28]);
    assert.deepEqual(openTools.map((t) => payloadOf(t).length), [20_287, 21_338, 23_231]);
    assert.deepEqual(openTools.map((t) => estTokens(payloadOf(wageTools(t, true)))), [6481, 6842, 7457]);
    assert.deepEqual(openTools.map((t) => estTokens(payloadOf(t))), [6468, 6834, 7449]);
    const single = payloadOf([open.all.at(-1)]);
    assert.equal(single.length, 953, `life_career 净荷 chars ${single.length}`);
    assert.equal(estTokens(single), 306);
    const deltaChars = payloadOf(open.all).length - payloadOf(closed.all).length;
    const deltaTok = estTokens(payloadOf(open.all)) - estTokens(payloadOf(closed.all));
    assert.ok(deltaChars <= 1800, `dlc3-delta chars ${deltaChars}`);
    assert.ok(deltaTok <= 600, `dlc3-delta tok ${deltaTok}`);
    assert.equal(LIFE_DESCRIBE.tools.length, 28);
    assert.equal(open.all.length, LIFE_DESCRIBE.tools.length);
    // describe.json 的工具条目多一份 summary（面板 / 宿主用），契约字段逐项 1:1
    const contract = ({ name, description, parameters, tags, optionalDlc }) => ({ name, description, parameters, tags, ...(optionalDlc ? { optionalDlc } : {}) });
    assert.deepEqual(open.all.map(contract), LIFE_DESCRIBE.tools.map(contract));
    for (const t of LIFE_DESCRIBE.tools.filter((x) => x.optionalDlc === 'career_phase3')) assert.ok(t.summary?.zh && t.summary?.en, `${t.name} 缺中英文简介`);
    assert.equal(LIFE_DESCRIBE.tools.at(-1).name, 'life_career');
    assert.equal(LIFE_DESCRIBE.tools.at(-1).optionalDlc, 'career_phase3');
    assert.doesNotMatch(readFileSync(new URL('../describe.json', import.meta.url), 'utf8'), FORBIDDEN);
    // 日程指引与 26 档预算各按已批准版本冻结。
    assert.equal(sha1(lf(readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8'))), /* 254 只加城镇静态原则 */ 'b2c06a1193a3319a761e36b8ed9a9a04c3c1d510', 'ENV_PROMPT.md 须与城镇版一致');
    assert.equal(sha1(lf(readFileSync(new URL('../test/token-budget.test.mjs', import.meta.url), 'utf8'))), '355c0d0c718a379dc21535e4a31cfb1a4fc1acf9', 'token-budget.test.mjs 须与 26 档冻结摘要一致');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------------------------------------------------------------- 2. 带薪休整 ---------------------------------------------------------------- */

const DAY_MS_ = 24 * 60 * 60 * 1000;
/** 从 base 起找第一个满足条件的日期键。 */
function dayKeyWhere(pred, base = T0, span = 120) {
  for (let i = 0; i < span; i += 1) {
    const k = keyOf(new Date(base.getTime() + i * DAY_MS_));
    if (pred(k)) return k;
  }
  throw new Error('no matching day');
}
const dateOfKey = (k, h = 10, min = 0) => {
  const [y, m, d] = k.split('-').map(Number);
  return localDay(y, m, d, h, min);
};

test('DLC3-2.2 带薪休整：资质点 2/3/5 → 每月 2/3/5 天且硬顶 5；防白嫖三条件；¥200 入自有资金 + 疲劳 −25 + 精力 +20 + 6 小时好心情；与出工 / 兼职当日硬互斥；升降级不追缴；归一化钳制', () => {
  const quota = (certs) => careerLeaveQuota(mkState(0, certs));
  assert.deepEqual(quota({}), { points: 0, days: 0 });
  assert.deepEqual(quota({ craft: 'junior' }), { points: 1, days: 0 });
  assert.deepEqual(quota({ craft: certRecord('junior', 'grace') }), { points: 0, days: 0 });
  assert.deepEqual(quota({ craft: 'mid', cooking: 'mid' }), { points: 2, days: 2 });
  assert.deepEqual(quota({ craft: 'mid', cooking: 'mid', writing: 'junior' }), { points: 3, days: 3 });
  assert.deepEqual(quota({ craft: 'senior', cooking: 'mid' }), { points: 3, days: 3 });
  assert.deepEqual(quota({ craft: certRecord('mid', 'grace'), cooking: certRecord('senior', 'grace') }), { points: 2, days: 2 });
  assert.deepEqual(quota({ craft: 'senior', cooking: 'senior', writing: 'senior' }), { points: 6, days: 5 });

  // 已满足三条件：正式资格持有 ≥7 天、本专业工龄 ≥5 天、本月已完成 1 个该专业正式班
  const ready = () => {
    const s = mkState(1000, { craft: 'junior', cooking: 'junior' });
    s.dlcCareer.domainWorkdays.craft = 6;
    s.dlcCareer.domainWorkdays.cooking = 6;
    s.dlcCareer.monthlyFormalShifts = { monthKey: '2026-12', byMajor: { craft: 1, cooking: 1 } };
    s.dlcCareer.fatigue.byMajor.craft = 90;
    s.vitals.energy = 80;
    return s;
  };
  const leaveDay = at(DAY);
  const taken = takeCareerLeave(ready(), 'craft', leaveDay, { rng: PASS });
  assert.equal(taken.ok, true, taken.reason);
  assert.deepEqual(taken.ledger, [{ kind: 'income', amount: 200, payee: '雇主', note: '带薪休整：手作', purpose: 'career_leave' }]);
  const s = ready();
  assert.equal(takeCareerLeave(s, 'craft', leaveDay, { rng: PASS }).ok, true);
  assert.equal(s.money.ownCash, 1200, '休整工资入自有资金');
  assert.equal(s.money.allowanceCash, 5000);
  assert.equal(s.dlcCareer.fatigue.byMajor.craft, 50, '当日先自然衰减 15，再 −25');
  assert.equal(s.vitals.energy, 100, '精力 +20 封顶 100');
  const mood = s.moodlets.find((m) => m.source === 'career_leave');
  assert.ok(mood?.kind === 'good' && Date.parse(mood.expiresAt) - leaveDay.getTime() === 6 * HOUR);
  assert.equal(s.job.lastAt, '2026-12-26');
  assert.equal(s.dlcCareer.leave.usedTotal, 1);
  assert.deepEqual(s.dlcCareer.leave.usedByMajor, { craft: 1 });
  assert.equal(s.dlcCareer.cycleCountByMajor.craft, undefined, '休整不影响 5 班周期奖计数');
  // 休整日：正式班 / 兼职 / 本体出工 / 再次休整全部硬互斥
  assert.equal(startCareerShift(s, 'craft', 'craft-unlicensed-odd', leaveDay, { rng: PASS }).ok, false);
  assert.equal(startCareerPartTime(s, careerPartTimeBoard('2026-12-26')[0].id, leaveDay, { rng: PASS }).ok, false);
  assert.ok(applyWork(s, '出工', leaveDay).reason, '本体出工与带薪休整共享当日名额');
  assert.equal(takeCareerLeave(s, 'craft', leaveDay, { rng: PASS }).ok, false, '同一天不能重复休整');
  // 反向：先出正式班 / 先做兼职，当天不能再休整
  const afterShift = ready();
  runShift(afterShift, 'craft', 'craft-unlicensed-odd', leaveDay);
  assert.equal(takeCareerLeave(afterShift, 'craft', leaveDay, { rng: PASS }).ok, false);
  const afterPart = ready();
  const offer = careerPartTimeBoard('2026-12-26')[0];
  assert.equal(startCareerPartTime(afterPart, offer.id, leaveDay, { rng: PASS }).ok, true);
  settleDlcCareerAt(afterPart, at(DAY + offer.minutes * MIN), { rng: PASS });
  assert.equal(takeCareerLeave(afterPart, 'craft', at(DAY + offer.minutes * MIN + MIN), { rng: PASS }).ok, false);

  // 防白嫖：正式资格 + （当月已完成 ≥1 个该专业正式班，或 资格持有 ≥7 天且本专业工龄 ≥5 天）
  const stale = ready();
  stale.dlcCareer.monthlyFormalShifts = { monthKey: '2026-11', byMajor: { craft: 1 } };
  assert.equal(takeCareerLeave(stale, 'craft', leaveDay, { rng: PASS }).ok, true, '上月出的班不算，但老资格 + 工龄 ≥5 天仍可休整');
  stale.dlcCareer.leave = { monthKey: '2026-12', usedTotal: 0, usedByMajor: {}, leaveDays: [] };
  stale.job.lastAt = '';
  stale.job.paidLeave = undefined;
  stale.dlcCareer.domainWorkdays.craft = 4;
  assert.match(takeCareerLeave(stale, 'craft', leaveDay, { rng: PASS }).reason, /正式班|工龄/);
  const freshCert = ready();
  freshCert.dlcCareer.certs.craft = certRecord('junior', 'formal', T0.getTime() + 20 * DAY, { obtainedAtMs: T0.getTime() - 2 * DAY });
  assert.equal(takeCareerLeave(freshCert, 'craft', leaveDay, { rng: PASS }).ok, true, '刚拿证但本月已出过正式班，可以休整');
  freshCert.dlcCareer.monthlyFormalShifts = { monthKey: '2026-11', byMajor: { craft: 1 } };
  assert.equal(takeCareerLeave(freshCert, 'craft', leaveDay, { rng: PASS }).ok, false, '刚拿证且当月没出过班，不能休整');
  const lowDays = ready();
  lowDays.dlcCareer.domainWorkdays.craft = 4;
  assert.equal(takeCareerLeave(lowDays, 'craft', leaveDay, { rng: PASS }).ok, true, '工龄不足 5 天，但本月已完成正式班，可以休整');
  const grace = ready();
  grace.dlcCareer.certs.craft = certRecord('junior', 'grace');
  grace.dlcCareer.certs.cooking = certRecord('mid');
  grace.dlcCareer.certs.writing = certRecord('mid');
  assert.equal(takeCareerLeave(grace, 'craft', leaveDay, { rng: PASS }).ok, false, '宽限期资格不能在其名下休整');
  const anyMajor = takeCareerLeave(grace, '', leaveDay, { rng: PASS });
  assert.equal(anyMajor.ok, true, `不指定专业时落到另一个满足条件的专业：${anyMajor.reason}`);
  assert.equal(grace.dlcCareer.leave.usedByMajor.cooking, 1);

  // 升级后按新额度补差；降级后已休天数不追缴，但不能再休
  const cap = ready();
  cap.dlcCareer.leave = { monthKey: '2026-12', usedTotal: 2, usedByMajor: { craft: 2 }, leaveDays: ['2026-12-20', '2026-12-21'] };
  assert.match(takeCareerLeave(cap, 'craft', leaveDay, { rng: PASS }).reason, /额度/);
  cap.dlcCareer.certs.writing = certRecord('junior');
  assert.equal(takeCareerLeave(cap, 'craft', leaveDay, { rng: PASS }).ok, true, '3 分 → 3 天，补回 1 天');
  cap.dlcCareer.leave = { monthKey: '2026-12', usedTotal: 3, usedByMajor: { craft: 3 }, leaveDays: [] };
  delete cap.dlcCareer.certs.writing;
  assert.equal(careerLeaveQuota(cap).days, 2);
  assert.equal(takeCareerLeave(cap, 'craft', leaveDay, { rng: PASS }).ok, false);
  assert.equal(cap.dlcCareer.leave.usedTotal, 3, '已休天数不追缴');
  const five = ready();
  five.dlcCareer.certs.cooking = certRecord('senior');
  five.dlcCareer.certs.writing = certRecord('senior');
  five.dlcCareer.leave = { monthKey: '2026-12', usedTotal: 5, usedByMajor: {}, leaveDays: [] };
  assert.equal(takeCareerLeave(five, 'craft', leaveDay, { rng: PASS }).ok, false, '全月硬顶 5 天');
  // 跨月清零
  five.dlcCareer.leave.leaveDays = [];
  assert.equal(takeCareerLeave(five, 'craft', localDay(2027, 1, 5)).ok, true, '新月未出班，但老资格 + 工龄 ≥5 天可休整');
  assert.equal(five.dlcCareer.leave.usedTotal, 1, '跨月清零');
  // 归一化钳制
  const raw = ready();
  raw.dlcCareer.leave = { monthKey: '2026-12', usedTotal: 9, usedByMajor: { craft: 9 }, leaveDays: 'x' };
  assert.equal(normalize(raw, T0).dlcCareer.leave.usedTotal, 5);
});

/* ---------------------------------------------------------------- 3. 三日确定性考场与考试 ---------------------------------------------------------------- */

test('DLC3-2.3 三日考场 sha256 确定性排表：每日 ≤10 类、任一三日窗口每个首发专业初中高级各有考位、60 天逐一验证；全天可考（02:30 / 23:45）；跨午夜不占次日考位；考费 300/500/800 仅自有资金；复核 / 补考走绿色通道', () => {
  const tags = CAREER_MAJOR_SPECS.flatMap((m) => ['junior', 'mid', 'senior'].map((l) => `${m.id}-${l}`));
  assert.equal(tags.length, 12);
  const check = (board) => {
    const flat = board.flat();
    assert.equal(board.length, 3);
    for (const day of board) {
      assert.equal(day.length, 10);
      assert.equal(new Set(day).size, 10);
      for (const t of day) assert.ok(tags.includes(t));
    }
    for (const m of CAREER_MAJOR_SPECS) {
      assert.ok(flat.includes(`${m.id}-senior`), `${m.id}-senior 三日内必须有考位`);
      assert.ok(flat.includes(`${m.id}-junior`) || flat.includes(`${m.id}-mid`), `${m.id} 三日内必须有初中级考位`);
    }
  };
  const board = careerExamBoard('2026-12-25');
  check(board);
  assert.deepEqual(board, careerExamBoard('2026-12-25'), '同一日期排表完全确定');
  for (let i = 0; i < 60; i += 1) check(careerExamBoard(keyOf(at(i * DAY))));
  // 每一天只由自己的日期决定：今天公示的「明天 / 后天」与明天再查完全一致，不存在滚动改写
  for (let i = 0; i < 30; i += 1) {
    const today = careerExamBoard(keyOf(at(i * DAY)));
    const tomorrow = careerExamBoard(keyOf(at((i + 1) * DAY)));
    assert.deepEqual(today[1], tomorrow[0]);
    assert.deepEqual(today[2], tomorrow[1]);
  }
  // 审计 P1-B：365 天内每天公示的排表零漂移，且任一连续三日窗口四个专业都各有高级位与初中级位
  const firstDays = Array.from({ length: 367 }, (_, i) => careerExamBoard(keyOf(at(i * DAY)))[0]);
  for (let i = 0; i < 365; i += 1) {
    assert.deepEqual(careerExamBoard(keyOf(at(i * DAY))), firstDays.slice(i, i + 3), `第 ${i} 天公示的三日排表与逐日结果不一致`);
    check(firstDays.slice(i, i + 3));
  }
  const h = (s) => createHash('sha256').update(s).digest('hex');
  board.forEach((day, i) => {
    const dateKey = keyOf(at(i * DAY));
    const top = [...tags].sort((a, b) => (h(`${dateKey}|${a}`) < h(`${dateKey}|${b}`) ? -1 : 1)).slice(0, 10);
    assert.ok(day.filter((t) => top.includes(t)).length >= 6, '每日至少 6 席严格来自 sha256(dateKey|tag) 升序');
  });

  // 零钟点锁：02:30 与 23:45 都能开考；考位按开考日归属
  const k = dayKeyWhere((d) => careerExamBoard(d)[0].includes('craft-junior'));
  const early = mkState();
  const started = startCareerExam(early, 'craft', 'junior', dateOfKey(k, 2, 30), { rng: PASS });
  assert.equal(started.ok, true, started.reason);
  assert.equal(started.paid, 300);
  assert.equal(started.name, '手作初级执业资格考试');
  assert.equal(early.money.ownCash, 700, '考费只扣自有资金');
  assert.equal(early.money.allowanceCash, 5000);
  assert.equal(early.vitals.energy, 94);
  assert.equal(early.dlcCareer.activeExam.examKind, 'initial');
  assert.equal(early.dlcCareer.activeExam.startedDay, k);
  assert.equal(early.busyLease.kind, 'dlc_career_exam');
  assert.equal(early.busyLease.mode, 'exclusive');
  assert.equal(isBusy(early, dateOfKey(k, 2, 40)), true);
  const late = mkState();
  assert.equal(startCareerExam(late, 'craft', 'junior', dateOfKey(k, 23, 45), { rng: PASS }).ok, true, '23:45 仍可开考');
  assert.equal(late.dlcCareer.activeExam.startedDay, k);
  assert.equal(started.ledger[0].purpose, 'career_exam');
  // 当日没排到考位的专业等级不能首考；同一考位当日只能用一次
  const off = tags.find((t) => t.endsWith('-junior') && !careerExamBoard(k)[0].includes(t));
  if (off) assert.match(startCareerExam(mkState(), off.split('-')[0], 'junior', dateOfKey(k), { rng: PASS }).reason, /考位/);
  assert.equal(settleDlcCareerAt(early, dateOfKey(k, 3, 1), { rng: FAIL }).some((n) => /没过/.test(n.text)), true, '没过不退考费');
  assert.equal(early.dlcCareer.certs.craft, undefined);
  assert.equal(early.busyLease, null);
  assert.match(startCareerExam(early, 'craft', 'junior', dateOfKey(k, 3, 2), { rng: PASS }).reason, /考位/);
  assert.equal(early.money.ownCash, 700);
  // 自有资金不足：拒绝且资金零变动
  const poor = mkState(100);
  assert.match(startCareerExam(poor, 'craft', 'junior', dateOfKey(k), { rng: PASS }).reason, /自有资金/);
  assert.equal(poor.money.ownCash, 100);
  assert.equal(poor.money.allowanceCash, 5000);
  assert.equal(poor.dlcCareer.activeExam, null);

  // 跨午夜：考试归属开考日，不占次日考位
  const kk = dayKeyWhere((d) => careerExamBoard(d)[0].includes('craft-junior') && careerExamBoard(keyOf(at(DAY, dateOfKey(d))))[0].includes('craft-junior'));
  const nextK = keyOf(at(DAY, dateOfKey(kk)));
  const cross = mkState();
  assert.equal(startCareerExam(cross, 'craft', 'junior', dateOfKey(kk, 23, 45), { rng: PASS }).ok, true);
  assert.equal(settleDlcCareerAt(cross, dateOfKey(nextK, 0, 16), { rng: FAIL }).length, 1);
  assert.equal(cross.dlcCareer.examDayUsed['craft-junior'], kk);
  assert.equal(startCareerExam(cross, 'craft', 'junior', dateOfKey(nextK, 0, 20), { rng: PASS }).ok, true, '次日考位未被跨午夜考试占用');
  assert.equal(cross.dlcCareer.examDayUsed['craft-junior'], nextK);
  // 通过：拿正式资格
  assert.equal(settleDlcCareerAt(cross, dateOfKey(nextK, 0, 51), { rng: PASS }).length, 1);
  const cert = cross.dlcCareer.certs.craft;
  assert.equal(cert.status, 'formal');
  assert.equal(cert.level, 'junior');
  assert.equal(cert.expiresAtMs - dateOfKey(nextK, 0, 51).getTime(), 30 * DAY);
  assert.equal(cross.job.days, 0, '考证不加工龄');

  // 逐级报考与门槛：中级 工龄 ≥20 且（理论 ≥10 或熟练 ≥35）；高级 工龄 ≥45 且理论达标
  assert.match(startCareerExam(mkState(), 'craft', 'mid', T0, { rng: PASS }).reason, /初级/);
  assert.match(startCareerExam(mkState(1000, { craft: 'junior' }), 'craft', 'senior', T0, { rng: PASS }).reason, /中级/);
  assert.match(startCareerExam(mkState(1000, { craft: 'junior' }), 'craft', 'junior', T0, { rng: PASS }).reason, /重复报考/);
  const km = dayKeyWhere((d) => careerExamBoard(d)[0].includes('craft-mid'));
  const ks = dayKeyWhere((d) => careerExamBoard(d)[0].includes('craft-senior'));
  const midBase = () => {
    const s = mkState(1000, { craft: 'junior' });
    s.dlcCareer.domainWorkdays.craft = 20;
    return s;
  };
  assert.match(startCareerExam(midBase(), 'craft', 'mid', dateOfKey(km), { rng: PASS }).reason, /理论|熟练/);
  const lowDomain = midBase();
  lowDomain.dlcCareer.domainWorkdays.craft = 19;
  assert.match(startCareerExam(lowDomain, 'craft', 'mid', dateOfKey(km), { rng: PASS }).reason, /工龄/);
  const bySkill = midBase();
  bySkill.skills.craft = 35;
  assert.equal(startCareerExam(bySkill, 'craft', 'mid', dateOfKey(km), { rng: PASS }).paid, 500);
  const byTheory = midBase();
  byTheory.knowledgeSystem.allocated.craft = 10;
  const seniorTry = startCareerExam(byTheory, 'craft', 'senior', dateOfKey(ks), { rng: PASS });
  assert.match(seniorTry.reason, /中级/);
  byTheory.dlcCareer.certs.craft = certRecord('mid');
  byTheory.dlcCareer.domainWorkdays.craft = 44;
  assert.match(startCareerExam(byTheory, 'craft', 'senior', dateOfKey(ks), { rng: PASS }).reason, /工龄/);
  byTheory.dlcCareer.domainWorkdays.craft = 45;
  assert.match(startCareerExam(byTheory, 'craft', 'senior', dateOfKey(ks), { rng: PASS }).reason, /理论/);
  byTheory.knowledgeSystem.allocated.craft = 30;
  const senior = startCareerExam(byTheory, 'craft', 'senior', dateOfKey(ks), { rng: PASS });
  assert.equal(senior.paid, 800);
  assert.equal(byTheory.vitals.energy, 88, '高级考试耗精 12');
  assert.equal(byTheory.dlcCareer.activeExam.endsAtMs - dateOfKey(ks).getTime(), 60 * MIN);

  // 绿色通道：到期前 7 天内复核（¥300/¥500/¥800 的 1 折），宽限期补考，均不占考位
  const renew = mkState(1000, { craft: certRecord('mid', 'formal', T0.getTime() + 5 * DAY) });
  renew.dlcCareer.examDayUsed = { 'craft-mid': '2026-12-25' };
  const renewed = startCareerExam(renew, 'craft', 'mid', T0, { rng: PASS });
  assert.equal(renewed.ok, true, renewed.reason);
  assert.equal(renewed.paid, 50);
  assert.equal(renew.dlcCareer.activeExam.examKind, 'renew');
  assert.equal(renew.dlcCareer.activeExam.passChance, 45, '无熟练无理论的基础通过率');
  assert.equal(startCareerExam(mkState(1000, { craft: certRecord('junior', 'formal', T0.getTime() + 6 * DAY) }), 'craft', 'junior', T0, { rng: PASS }).paid, 30);
  const makeup = mkState(1000, { craft: certRecord('senior', 'grace') });
  const made = startCareerExam(makeup, 'craft', 'senior', T0, { rng: PASS });
  assert.equal(made.ok, true, made.reason);
  assert.equal(made.paid, 500);
  assert.equal(makeup.dlcCareer.activeExam.examKind, 'retake');
  assert.match(startCareerExam(mkState(1000, { craft: certRecord('mid', 'grace') }), 'craft', 'junior', T0, { rng: PASS }).reason, /补考/);
  assert.equal(startCareerExam(mkState(1000, { craft: certRecord('mid', 'grace') }), 'craft', 'mid', T0, { rng: PASS }).paid, 350);
});

/* ---------------------------------------------------------------- 4. 证书三态与降级链 ---------------------------------------------------------------- */

test('DLC3-2.4 到期转 7 天宽限（按低一档接活）→ 补考 2 次失败逐级降级到无证，全程不清工龄 / 理论 / 熟练；当班中途资格变动仍按开工快照结算；到期前 3 天提醒去重；复核通过在原到期时刻顺延', () => {
  const s = mkState(5000, { craft: 'senior' });
  const cert = s.dlcCareer.certs.craft;
  cert.expiresAtMs = T0.getTime() + 2 * DAY;
  s.job.days = 77;
  s.skills.craft = 33;
  s.knowledgeSystem.allocated.craft = 44;
  s.dlcCareer.domainWorkdays.craft = 52;
  s.job.certs = ['电工证'];
  const frozen = [s.job.days, s.skills.craft, s.knowledgeSystem.allocated.craft, s.dlcCareer.domainWorkdays.craft, [...s.job.certs]];

  // 到期 → 宽限期：低一档接活，高强度不可接
  const graceAt = at(2 * DAY + MIN);
  const notes = settleDlcCareerAt(s, graceAt, { rng: PASS });
  assert.equal(notes.length, 1);
  assert.equal(notes[0].trigger, 'flush');
  assert.match(notes[0].text, /宽限期/);
  assert.equal(cert.status, 'grace');
  assert.equal(cert.level, 'senior');
  assert.equal(cert.retakesLeft, 2);
  assert.equal(cert.expiresAtMs, graceAt.getTime() + 7 * DAY);
  assert.equal(careerShiftAccess(s, 'craft', tplOf('craft-typical-normal')).ok, true, '高级宽限期按中级接活');
  assert.equal(careerShiftAccess(s, 'craft', tplOf('craft-typical-normal')).identity, 'skilled');
  assert.equal(careerShiftAccess(s, 'craft', tplOf('craft-core-normal')).ok, false, '高级宽限期不能接核心班');
  assert.equal(careerShiftAccess(s, 'craft', tplOf('craft-core-intense')).ok, false);

  // 宽限期用尽、没有补考 → 降为正式中级（30 天）
  const downAt = at(9 * DAY + 2 * MIN);
  assert.match(settleDlcCareerAt(s, downAt, { rng: PASS })[0].text, /降为正式有效的中级/);
  assert.equal(cert.status, 'formal');
  assert.equal(cert.level, 'mid');
  assert.equal(cert.retakesLeft, 0);
  assert.equal(cert.expiresAtMs, downAt.getTime() + 30 * DAY);
  assert.equal(careerLeaveQuota(s).points, 1, '降级后资质点随之下降');

  // 中级到期进宽限 → 连续 2 次补考失败 → 降为正式初级
  const midGraceAt = at(39 * DAY + 3 * MIN);
  settleDlcCareerAt(s, midGraceAt, { rng: PASS });
  assert.equal(cert.status, 'grace');
  for (const left of [1, 0]) {
    const examAt = new Date(cert.expiresAtMs - DAY + (left === 1 ? 0 : 2 * HOUR));
    const retake = startCareerExam(s, 'craft', 'mid', examAt, { rng: PASS });
    assert.equal(retake.ok, true, retake.reason);
    assert.equal(retake.paid, 350);
    const out = settleDlcCareerAt(s, at(46 * MIN, examAt), { rng: FAIL });
    assert.equal(cert.retakesLeft, left);
    if (left > 0) assert.match(out[0].text, /还剩 1 次/);
    else assert.match(out[0].text, /降为正式有效的初级/);
  }
  assert.equal(cert.status, 'formal');
  assert.equal(cert.level, 'junior');
  // 初级到期进宽限 → 宽限期按无证接活，用尽后归零
  const juniorGraceAt = new Date(cert.expiresAtMs + MIN);
  settleDlcCareerAt(s, juniorGraceAt, { rng: PASS });
  assert.equal(cert.status, 'grace');
  assert.equal(careerShiftAccess(s, 'craft', tplOf('craft-assist-normal')).ok, false, '初级宽限期不能接初级班');
  assert.equal(careerShiftAccess(s, 'craft', tplOf('craft-unlicensed-odd')).ok, true);
  assert.match(settleDlcCareerAt(s, new Date(cert.expiresAtMs + MIN), { rng: PASS })[0].text, /暂未持证/);
  assert.equal(cert.status, 'unlicensed');
  assert.equal(cert.level, null);
  assert.deepEqual(careerLeaveQuota(s), { points: 0, days: 0 });
  // 三账从未被清空
  assert.deepEqual([s.job.days, s.skills.craft, s.knowledgeSystem.allocated.craft, s.dlcCareer.domainWorkdays.craft, [...s.job.certs]], frozen);

  // 当班中途资格变动：按开工时锁定的资格快照结算
  const locked = mkState(5000, { craft: 'senior' });
  assert.equal(startCareerShift(locked, 'craft', 'craft-core-normal', T0, { rng: OK }).ok, true);
  assert.equal(locked.dlcCareer.activeShift.lockedCertLevel, 'senior');
  assert.equal(locked.dlcCareer.activeShift.lockedIdentity, 'expert');
  locked.dlcCareer.certs.craft.status = 'grace';
  settleDlcCareerAt(locked, at(480 * MIN), { rng: OK });
  const item = locked.dlcCareer.history.at(-1);
  assert.equal(item.endMode, 'finish');
  assert.ok(item.basePay > 0 && item.allowance > 0);
  assert.equal(locked.dlcCareer.cycleCountByMajor.craft, 1, '按开工时的资格通道计周期奖');

  // 到期提醒：到期前 3 天内只提醒 1 次，走 debounce
  const warned = mkState(5000, { craft: certRecord('mid', 'formal', T0.getTime() + 2 * DAY) });
  const first = settleDlcCareerAt(warned, T0, { rng: PASS });
  assert.equal(first.length, 1);
  assert.equal(first[0].trigger, 'debounce');
  assert.match(first[0].text, /还有 2 天到期/);
  assert.equal(warned.dlcCareer.certs.craft.warnedForExpiryMs, T0.getTime());
  assert.deepEqual(settleDlcCareerAt(warned, at(HOUR)), []);
  assert.deepEqual(settleDlcCareerAt(warned, at(26 * HOUR)), []);
  const far = mkState(5000, { craft: certRecord('mid', 'formal', T0.getTime() + 4 * DAY) });
  assert.deepEqual(settleDlcCareerAt(far, T0, { rng: PASS }), [], '窗口外不提醒');

  // 复核通过：在原到期时刻上顺延一个有效期，首次取得时间不变；复核没过 → 宽限期
  const renewed = mkState(1000, { craft: certRecord('mid', 'formal', T0.getTime() + 5 * DAY) });
  assert.equal(startCareerExam(renewed, 'craft', 'mid', T0, { rng: PASS }).ok, true);
  assert.match(settleDlcCareerAt(renewed, at(46 * MIN), { rng: PASS })[0].text, /复核通过/);
  assert.equal(renewed.dlcCareer.certs.craft.expiresAtMs, T0.getTime() + 35 * DAY);
  assert.equal(renewed.dlcCareer.certs.craft.obtainedAtMs, T0.getTime() - 30 * DAY);
  const failed = mkState(1000, { craft: certRecord('mid', 'formal', T0.getTime() + 5 * DAY) });
  startCareerExam(failed, 'craft', 'mid', T0, { rng: PASS });
  settleDlcCareerAt(failed, at(46 * MIN), { rng: FAIL });
  assert.equal(failed.dlcCareer.certs.craft.status, 'grace');
  assert.equal(failed.dlcCareer.certs.craft.retakesLeft, 2);
  // 补考通过：恢复正式有效，首次取得时间不变
  assert.equal(startCareerExam(failed, 'craft', 'mid', at(50 * MIN), { rng: PASS }).ok, true);
  settleDlcCareerAt(failed, at(96 * MIN), { rng: PASS });
  assert.equal(failed.dlcCareer.certs.craft.status, 'formal');
  assert.equal(failed.dlcCareer.certs.craft.obtainedAtMs, T0.getTime() - 30 * DAY);
});

/* ---------------------------------------------------------------- 5. 正交专业工具 ---------------------------------------------------------------- */

test('DLC3-2.5 正交专业工具：32 件分效率 / 品控两组各限 1 件，桥接架（¥380）解锁双槽；升进阶档保留基础档可免费切回；缩时工具不翻倍工龄；只扣自有资金，失败零变动', () => {
  const T = (axis, tier) => CAREER_TOOLS.find((t) => t.id === `tool-craft-${axis}-${tier}`);
  assert.equal(CAREER_TOOLS.length, 32);
  assert.deepEqual([...new Set(CAREER_TOOLS.map((t) => t.group))].sort(), ['efficiency', 'quality_ctrl']);
  const BRIDGE = CAREER_TOOL_BRIDGE.id;
  const s = mkState(2000);
  const snap = () => JSON.stringify([s.money, s.dlcCareer.tools, s.dlcCareer]);
  const deny = (toolIds, major = 'craft') => {
    const before = snap();
    const r = equipCareerTools(s, major, toolIds, T0);
    assert.equal(r.ok, false, `${toolIds.join('+')} 应被拒绝`);
    assert.equal(snap(), before, '失败时资金与工具零变动');
  };
  deny([T('time', 't1').id, T('quality', 't1').id], 'craft');
  deny([BRIDGE, T('time', 't1').id, T('effort', 't1').id]);
  deny([BRIDGE, T('quality', 't1').id, T('stability', 't1').id]);
  deny([BRIDGE, T('time', 't1').id, T('effort', 't1').id, T('quality', 't1').id]);
  deny(['tool-cooking-time-t1']);
  deny(['tool-bridge-ghost']);
  assert.match(equipCareerTools(s, 'craft', [T('time', 't1').id, T('quality', 't1').id], T0).reason, /1 件/);
  // 自有资金不足：零花钱再多也买不了
  const poor = mkState(100);
  assert.match(equipCareerTools(poor, 'craft', [BRIDGE], T0).reason, /自有资金/);
  assert.equal(poor.money.ownCash, 100);
  assert.equal(poor.money.allowanceCash, 5000);
  assert.deepEqual(poor.dlcCareer.tools, { bridgeOwned: false, ownedIds: [], equippedByMajor: {} });

  // 桥接架 + 省时 + 质量
  const both = equipCareerTools(s, 'craft', [BRIDGE, T('time', 't1').id, T('quality', 't1').id], T0);
  assert.equal(both.ok, true, both.reason);
  assert.equal(both.paid, 380 + 90 + 180);
  assert.equal(s.money.ownCash, 1350);
  assert.equal(s.money.allowanceCash, 5000);
  assert.deepEqual(s.dlcCareer.tools.equippedByMajor.craft, [T('time', 't1').id, T('quality', 't1').id]);
  assert.deepEqual([...s.dlcCareer.tools.ownedIds].sort(), [T('quality', 't1').id, T('time', 't1').id].sort());
  assert.equal(s.dlcCareer.tools.bridgeOwned, true);
  assert.deepEqual(both.ledger, [{ kind: 'expense', amount: 650, payee: '工具铺', note: `购置：${T('time', 't1').name}、${T('quality', 't1').name}、${CAREER_TOOL_BRIDGE.name}（${T('time', 't1').name}首件半价，减 ¥90）`, purpose: 'career_tool' }]);
  // 升进阶档：基础档保留，切回不再付费
  const up = equipCareerTools(s, 'craft', [T('time', 't2').id, T('quality', 't1').id], T0);
  assert.equal(up.paid, 420);
  assert.equal(s.dlcCareer.tools.ownedIds.includes(T('time', 't1').id), true);
  const back = equipCareerTools(s, 'craft', [T('time', 't1').id, T('quality', 't1').id], T0);
  assert.equal(back.paid, 0);
  assert.deepEqual(back.ledger, []);
  assert.equal(s.money.ownCash, 930);
  // 桥接架对所有专业生效，但工具不跨专业
  const other = equipCareerTools(s, 'cooking', ['tool-cooking-time-t1', 'tool-cooking-stability-t2'], T0);
  assert.equal(other.ok, true, other.reason);
  assert.equal(other.paid, 180 + 420);

  // 缩时工具：工时 ×0.88，工龄仍按名义工时 +1，不翻倍；省力工具只降耗精
  const timed = mkState(5000, { craft: 'senior' });
  assert.equal(equipCareerTools(timed, 'craft', [T('time', 't1').id], T0).ok, true);
  assert.equal(startCareerShift(timed, 'craft', 'craft-core-normal', T0, { rng: OK }).ok, true);
  assert.equal(timed.dlcCareer.activeShift.effectiveMinutes, Math.round(480 * 0.88));
  assert.equal(timed.dlcCareer.activeShift.effectiveEnergyCost, 38);
  settleDlcCareerAt(timed, at(Math.round(480 * 0.88) * MIN), { rng: OK });
  assert.equal(timed.dlcCareer.history.length, 1);
  assert.equal(timed.job.days, 1);
  assert.equal(timed.dlcCareer.domainWorkdays.craft, 1);
  assert.equal(timed.dlcCareer.fatigue.byMajor.craft, 16 + 2, '省时工具疲劳 +2');
  const eased = mkState(5000, { craft: 'senior' });
  equipCareerTools(eased, 'craft', [T('effort', 't1').id], T0);
  assert.equal(startCareerShift(eased, 'craft', 'craft-core-normal', T0, { rng: OK }).ok, true);
  assert.equal(eased.dlcCareer.activeShift.effectiveMinutes, Math.round(480 * 1.1));
  assert.equal(eased.dlcCareer.activeShift.effectiveEnergyCost, Math.round(38 * 0.85));
  // 稳定工具：次品率下降；同品质下完工津贴不高于裸手
  let better = 0;
  for (let i = 0; i < 400; i += 1) {
    const roll = () => (i + 0.5) / 400;
    const a = runShift(mkState(5000, { craft: 'mid' }), 'craft', 'craft-typical-normal', T0, roll).item;
    const b = mkState(5000, { craft: 'mid' });
    equipCareerTools(b, 'craft', [T('stability', 't2').id], T0);
    const c = runShift(b, 'craft', 'craft-typical-normal', T0, roll).item;
    if (c.grade !== 'defect' && a.grade === 'defect') better += 1;
    if (a.grade === c.grade && a.grade !== 'defect') assert.ok(c.allowance <= a.allowance, '稳定工具压低精品溢价');
  }
  assert.ok(better > 0 && better < 400, `稳定工具把 ${better} 个次品点救回`);
});

/* ---------------------------------------------------------------- 6. 当日名额共享 / 早退 / 每日兼职 ---------------------------------------------------------------- */

test('DLC3-2.6 正式班与本体出工共享 state.job.lastAt；早退不满 30 分钟全额退垫资并归还名额、满 30 分钟按进度六折结算；每日兼职板确定、限 0 / 1 / 2 单，成长 0.5 / 1 / 0.35 幂等', () => {
  // 本体先出工 → 正式班开不了；正式班收工后 → 本体也出不了工
  const worked = mkState(1000, { craft: 'junior' });
  worked.job.days = 20;
  worked.job.lastAt = keyOf(T0);
  assert.match(startCareerShift(worked, 'craft', 'craft-assist-normal', T0, { rng: OK }).reason, /出过工/);
  worked.job.lastAt = '';
  assert.equal(startCareerShift(worked, 'craft', 'craft-assist-normal', T0, { rng: OK }).ok, true);
  settleDlcCareerAt(worked, at(360 * MIN), { rng: OK });
  assert.equal(worked.busyLease, null);
  assert.ok(applyWork(worked, '出工', at(361 * MIN)).reason, '正式班用掉当日出工名额');

  // 不满 30 分钟早退：全额退垫资、归还名额
  const quick = mkState(1000, { craft: 'junior' });
  quick.job.days = 20;
  quick.job.lastAt = '2026-12-24';
  assert.equal(startCareerShift(quick, 'craft', 'craft-assist-normal', T0, { rng: OK }).ok, true);
  assert.equal(quick.money.ownCash, 988);
  assert.equal(endCareerShift(quick, 'finish', at(10 * MIN), { rng: OK }).ok, false, '基础班没做完不能 finish');
  const cancelled = endCareerShift(quick, 'cancel', at(10 * MIN), { rng: OK });
  assert.equal(cancelled.ok, true, cancelled.reason);
  assert.equal(quick.money.ownCash, 1000, '全额退回材料垫资');
  assert.equal(quick.job.lastAt, '2026-12-24', '归还当日出工名额');
  assert.equal(quick.dlcCareer.activeShift, null);
  assert.equal(quick.busyLease, null);
  assert.deepEqual(cancelled.ledger.map((l) => [l.kind, l.amount]), [['income', 12]]);
  assert.equal(quick.dlcCareer.monthlyFormalShifts.byMajor.craft, undefined, '早退不计入当月正式班');
  assert.equal(startCareerShift(quick, 'craft', 'craft-assist-normal', at(11 * MIN), { rng: OK }).ok, true, '名额归还后可再开班');

  // 满 30 分钟早退：按进度六折结算，名额不归还
  const late = mkState(1000, { craft: 'mid' });
  assert.equal(startCareerShift(late, 'craft', 'craft-typical-normal', T0, { rng: OK }).ok, true);
  const ref = runShift(mkState(1000, { craft: 'mid' }), 'craft', 'craft-typical-normal', T0, OK).item;
  const early = endCareerShift(late, 'cancel', at(60 * MIN), { rng: OK });
  assert.equal(early.ok, true, early.reason);
  const expected = Math.round((ref.basePay + ref.allowance) * (60 / 420) * 0.6 * 100) / 100;
  assert.ok(Math.abs(late.money.ownCash - (1000 - 16 + expected)) < 0.05, `六折结算 ${late.money.ownCash} vs ${1000 - 16 + expected}`);
  assert.equal(late.job.lastAt, keyOf(T0), '出工名额不归还');
  assert.equal(startCareerShift(late, 'craft', 'craft-unlicensed-odd', at(61 * MIN), { rng: OK }).ok, false);
  assert.equal(late.dlcCareer.history.at(-1).endMode, 'cancel');
  assert.equal(late.dlcCareer.cycleCountByMajor.craft, undefined, '早退不计周期奖');

  // 每日兼职板：3 专业（覆盖 ≥2 个专业）+ 1 通用，确定性，¥58–95
  const offers = careerPartTimeBoard(keyOf(T0));
  assert.equal(offers.length, 4);
  assert.equal(offers.filter((o) => o.major).length, 3);
  assert.ok(new Set(offers.filter((o) => o.major).map((o) => o.major)).size >= 2);
  assert.equal(offers[3].major, null);
  assert.deepEqual(offers, careerPartTimeBoard(keyOf(T0)));
  for (let i = 0; i < 60; i += 1) {
    const day = careerPartTimeBoard(keyOf(at(i * DAY)));
    assert.equal(day.filter((o) => o.major).length, 3);
    assert.ok(new Set(day.filter((o) => o.major).map((o) => o.major)).size >= 2);
  }
  for (const o of CAREER_PART_TIME_TEMPLATES) assert.ok(o.pay >= 58 && o.pay <= 95);
  // 普通日 2 单；进行中独占；成长与发薪幂等
  const general0 = offers[3];
  const p = mkState(1000);
  const majorOffer = offers.find((o) => o.major === 'craft') ?? offers.find((o) => o.major);
  const spec = CAREER_MAJOR_SPECS.find((m) => m.id === majorOffer.major);
  assert.equal(startCareerPartTime(p, majorOffer.id, T0, { rng: OK }).ok, true);
  assert.equal(p.busyLease.kind, 'dlc_career_part_time');
  assert.equal(p.busyLease.mode, 'exclusive');
  assert.equal(isBusy(p, at(MIN)), true);
  assert.equal(startCareerPartTime(p, offers[3].id, at(MIN), { rng: OK }).ok, false, '进行中不能再接');
  const doneAt = at(majorOffer.minutes * MIN + MIN);
  settleDlcCareerAt(p, doneAt, { rng: OK });
  assert.equal(p.money.ownCash, 1000 + majorOffer.pay);
  assert.equal(p.job.days, 0.5);
  assert.equal(p.dlcCareer.partTimeWorkdays, 1);
  assert.equal(p.dlcCareer.domainWorkdays[spec.id], 0.35);
  assert.equal(p.skills?.[spec.skillKey] ?? 0, 0.35);
  assert.equal(p.knowledgeSystem.allocated[spec.knowledgeDomain] ?? 0, 0.1);
  assert.equal(p.dlcCareer.fatigue.byMajor[spec.id], majorOffer.fatigueGain);
  assert.deepEqual(p.dlcCareer.partTime.completedIds, [majorOffer.id]);
  assert.equal(p.busyLease, null);
  settleDlcCareerAt(p, at(majorOffer.minutes * MIN + 2 * MIN), { rng: OK });
  assert.equal(p.money.ownCash, 1000 + majorOffer.pay, '重复结算不重复发薪');
  assert.equal(p.job.days, 0.5);
  assert.equal(startCareerPartTime(p, offers[3].id, at(majorOffer.minutes * MIN + 2 * MIN), { rng: OK }).ok, true);
  settleDlcCareerAt(p, at((majorOffer.minutes + offers[3].minutes) * MIN + 3 * MIN), { rng: OK });
  assert.equal(p.job.days, 1, '通用兼职同样 +0.5 通用工龄');
  assert.equal(p.dlcCareer.partTimeWorkdays, 2);
  assert.equal(p.dlcCareer.domainWorkdays[spec.id], 0.35, '通用兼职不加专业工龄');
  const third = offers.find((o) => o.id !== majorOffer.id && o.id !== offers[3].id);
  assert.match(startCareerPartTime(p, third.id, at((majorOffer.minutes + offers[3].minutes) * MIN + 4 * MIN), { rng: OK }).reason, /2 单/);
  // 同一单兼职当天不能重复接
  const again = mkState(1000);
  assert.equal(startCareerPartTime(again, general0.id, T0, { rng: OK }).ok, true);
  settleDlcCareerAt(again, at(general0.minutes * MIN + MIN), { rng: OK });
  assert.match(startCareerPartTime(again, general0.id, at(general0.minutes * MIN + 2 * MIN), { rng: OK }).reason, /已经做过/);
  assert.equal(again.dlcCareer.partTime.completedIds.length, 1);
  // 跨午夜：归属接单日
  const night = mkState(1000);
  const general = offers[3];
  assert.equal(startCareerPartTime(night, general.id, localDay(2026, 12, 25, 23, 30), { rng: OK }).ok, true);
  settleDlcCareerAt(night, at(general.minutes * MIN + MIN, localDay(2026, 12, 25, 23, 30)), { rng: OK });
  assert.deepEqual(night.dlcCareer.partTime.completedIds, [general.id]);
  assert.equal(night.dlcCareer.partTime.dateKey, '2026-12-25');
  assert.equal(startCareerPartTime(night, general.id, localDay(2026, 12, 26, 0, 6), { rng: OK }).ok, true, '次日名额重新计算');
  // 出过正式班的日子最多再接 1 单；精力不足拒绝且零变动
  const after = mkState(1000, { craft: 'junior' });
  runShift(after, 'craft', 'craft-unlicensed-odd', T0, OK);
  const t1 = at(90 * MIN + MIN);
  assert.equal(startCareerPartTime(after, general.id, t1, { rng: OK }).ok, true);
  settleDlcCareerAt(after, at(general.minutes * MIN + 2 * MIN, t1), { rng: OK });
  assert.match(startCareerPartTime(after, offers.find((o) => o.id !== general.id).id, at(general.minutes * MIN + 3 * MIN, t1), { rng: OK }).reason, /最多再接 1 单/);
  const tired = mkState(1000);
  tired.vitals.energy = 1;
  const energy = tired.vitals.energy;
  assert.equal(startCareerPartTime(tired, general.id, T0, { rng: OK }).ok, false);
  assert.equal(tired.vitals.energy, energy);
  assert.equal(tired.busyLease, null);
});

/* ---------------------------------------------------------------- 7. 老证优待 ---------------------------------------------------------------- */

test('DLC3-2.7 老证优待：5 张映射旧证各对应 1 个首发专业，初级首考半价 ¥150 + 通过率 +10；同专业多证不叠加；13 张未映射旧证（含健康证）绝不触发；待续期旧证不算；每专业仅 1 次且不作用于复核 / 补考', () => {
  const mapped = Object.values(CAREER_LEGACY_JUNIOR_DISCOUNT).flat();
  assert.equal(mapped.length + CAREER_LEGACY_UNMAPPED_CERTS.length, 18);
  assert.equal(new Set([...mapped, ...CAREER_LEGACY_UNMAPPED_CERTS]).size, 18);
  const junior = (major, certs, extra = {}) => {
    const k = dayKeyWhere((d) => careerExamBoard(d)[0].includes(`${major}-junior`));
    const s = mkState(1000);
    s.job.certs = certs;
    Object.assign(s, extra);
    return { s, k, res: startCareerExam(s, major, 'junior', dateOfKey(k), { rng: PASS }) };
  };
  for (const [major, names] of Object.entries(CAREER_LEGACY_JUNIOR_DISCOUNT)) {
    for (const name of names) {
      const { s, res } = junior(major, [name]);
      assert.equal(res.ok, true, res.reason);
      assert.equal(res.paid, 150, `${name} → ${major} 初级半价`);
      assert.equal(s.money.ownCash, 850);
      assert.equal(s.dlcCareer.activeExam.usedLegacyDiscount, true);
      assert.equal(s.dlcCareer.activeExam.passChance, 55);
      assert.match(res.text, /老证优待半价/);
      assert.deepEqual(s.dlcCareer.legacyJuniorDiscountMajors, [major]);
    }
  }
  for (const name of CAREER_LEGACY_UNMAPPED_CERTS) {
    const { res } = junior('craft', [name]);
    assert.equal(res.ok, true, res.reason);
    assert.equal(res.paid, 300, `${name} 不参与优待`);
  }
  assert.equal(CAREER_LEGACY_UNMAPPED_CERTS.includes('健康证'), true);
  // 同专业多证不叠加
  const stacked = junior('cooking', ['茶艺咖啡证', '厨师证', '电工证', '摄影证']);
  assert.equal(stacked.res.paid, 150, '多证不叠加');
  assert.equal(stacked.s.dlcCareer.activeExam.passChance, 55);
  // 待续期的旧证不算
  const pending = junior('craft', ['电工证'], { certExpiredPendingRenew: { 电工证: { expiredAt: '', fee: 80 } } });
  assert.equal(pending.res.paid, 300);
  // 没过之后再考：已用过优待，恢复全价
  const twice = junior('craft', ['电工证']);
  settleDlcCareerAt(twice.s, at(31 * MIN, dateOfKey(twice.k)), { rng: FAIL });
  assert.equal(twice.s.dlcCareer.certs.craft, undefined);
  const k2 = dayKeyWhere((d) => d > twice.k && careerExamBoard(d)[0].includes('craft-junior'), at(DAY, dateOfKey(twice.k)));
  assert.equal(startCareerExam(twice.s, 'craft', 'junior', dateOfKey(k2), { rng: PASS }).paid, 300);
  // 只作用于初级首考：中级不优待；复核 / 补考按各自考费
  const midK = dayKeyWhere((d) => careerExamBoard(d)[0].includes('craft-mid'));
  const mid = mkState(1000, { craft: 'junior' });
  mid.job.certs = ['电工证'];
  mid.dlcCareer.domainWorkdays.craft = 20;
  mid.skills.craft = 35;
  assert.equal(startCareerExam(mid, 'craft', 'mid', dateOfKey(midK), { rng: PASS }).paid, 500);
  const renewing = mkState(1000, { craft: certRecord('junior', 'formal', T0.getTime() + 2 * DAY) });
  renewing.job.certs = ['电工证'];
  assert.equal(startCareerExam(renewing, 'craft', 'junior', T0, { rng: PASS }).paid, 30);
});

/* ---------------------------------------------------------------- 8. 关停停表与重开顺延 ---------------------------------------------------------------- */

test('DLC3-2.8 关停释放阶段 2 的 4 类租约并停表（停表期间不结算、不误扣疲劳）；重开把进行中的正式班 / 工间休整 / 续班 / 执业考试 / 兼职与证书到期整体顺延停机时长，并按阶段补回租约', () => {
  const s = mkState(5000, { craft: 'senior', cooking: certRecord('mid', 'formal', T0.getTime() + 20 * DAY) });
  s.dlcCareer.fatigue.byMajor.craft = 70;
  assert.equal(startCareerShift(s, 'craft', 'craft-typical-duty', T0, { rng: OK }).ok, true);
  assert.equal(pauseDlcCareerTimers(s, at(10 * MIN).getTime()), true);
  assert.equal(s.busyLease, null, '关停释放租约，绝不永久卡忙');
  assert.equal(isBusy(s, at(MIN)), false);
  assert.equal(s.dlcCareer.activeShift.baseEndsAtMs, T0.getTime() + 420 * MIN, '停表期间不推进');
  assert.deepEqual(settleDlcCareerAt(s, at(30 * DAY)), [], '停表期间不结算');
  assert.equal(startCareerShift(s, 'craft', 'craft-unlicensed-odd', at(MIN), { rng: OK }).ok, false, '停表期间也不能另开班');

  const resumedAt = at(5 * DAY);
  const shiftDelta = 5 * DAY - 10 * MIN;
  assert.equal(resumeDlcCareerTimers(s, resumedAt.getTime()), true);
  assert.equal(s.dlcCareer.pausedAtMs, null);
  assert.equal(s.dlcCareer.activeShift.baseEndsAtMs, T0.getTime() + 420 * MIN + shiftDelta);
  assert.equal(s.dlcCareer.certs.cooking.expiresAtMs, T0.getTime() + 20 * DAY + shiftDelta);
  assert.equal(s.dlcCareer.fatigue.byMajor.craft, 70, '重开不误扣离线天数');
  assert.equal(s.busyLease.kind, 'dlc_career_shift');
  assert.equal(s.busyLease.mode, 'exclusive');
  assert.equal(Date.parse(s.busyLease.until), T0.getTime() + 420 * MIN + shiftDelta);
  const baseDoneMin = 420 - 10;
  assert.deepEqual(settleDlcCareerAt(s, at((baseDoneMin - 1) * MIN, resumedAt), { rng: OK }), [], '顺延后未到点不提前结算');
  settleDlcCareerAt(s, at(baseDoneMin * MIN, resumedAt), { rng: OK });
  assert.equal(s.dlcCareer.activeShift.phase, 'duty_break');
  assert.equal(s.busyLease.kind, 'dlc_career_duty_break');

  // 工间休整中关停 → 顺延并补回 duty-break 租约
  const breakAt = at((baseDoneMin + 1) * MIN, resumedAt);
  assert.equal(pauseDlcCareerTimers(s, breakAt.getTime()), true);
  resumeDlcCareerTimers(s, at(DAY, breakAt).getTime());
  assert.equal(s.dlcCareer.activeShift.dutyBreakEndsAtMs, T0.getTime() + 540 * MIN + shiftDelta + DAY);
  assert.equal(s.busyLease.kind, 'dlc_career_duty_break');
  assert.equal(s.busyLease.mode, 'duty-break');
  // 续班中关停 → 顺延并补回独占租约
  const otAt = at(2 * MIN, at(DAY, breakAt));
  assert.equal(startCareerOvertime(s, 90, otAt, { rng: OK }).ok, true);
  const pauseOt = at(10 * MIN, otAt);
  pauseDlcCareerTimers(s, pauseOt.getTime());
  resumeDlcCareerTimers(s, at(2 * DAY, pauseOt).getTime());
  assert.equal(s.dlcCareer.activeShift.overtimeEndsAtMs, otAt.getTime() + 90 * MIN + 2 * DAY);
  assert.equal(s.busyLease.kind, 'dlc_career_shift');
  assert.equal(s.busyLease.mode, 'exclusive');
  const otNotes = settleDlcCareerAt(s, at(90 * MIN + 2 * DAY, otAt), { rng: OK });
  assert.ok(otNotes.some((n) => /续班工钱/.test(n.text)));
  assert.equal(s.dlcCareer.activeShift, null);

  // 执业考试 / 兼职
  const k = dayKeyWhere((d) => careerExamBoard(d)[0].includes('craft-junior'));
  const e = mkState(1000);
  assert.equal(startCareerExam(e, 'craft', 'junior', dateOfKey(k, 23, 50), { rng: PASS }).ok, true);
  const examPause = dateOfKey(k, 23, 55);
  pauseDlcCareerTimers(e, examPause.getTime());
  assert.equal(e.busyLease, null);
  resumeDlcCareerTimers(e, at(3 * DAY, examPause).getTime());
  assert.equal(e.dlcCareer.activeExam.endsAtMs, dateOfKey(k, 23, 50).getTime() + 30 * MIN + 3 * DAY);
  assert.equal(e.busyLease.kind, 'dlc_career_exam');
  assert.equal(e.busyLease.mode, 'exclusive');
  const pt = mkState(1000);
  const offer = careerPartTimeBoard(keyOf(T0))[3];
  assert.equal(startCareerPartTime(pt, offer.id, T0, { rng: OK }).ok, true);
  pauseDlcCareerTimers(pt, at(5 * MIN).getTime());
  resumeDlcCareerTimers(pt, at(DAY + 5 * MIN).getTime());
  assert.equal(pt.dlcCareer.partTime.activeOffer.endsAtMs, T0.getTime() + offer.minutes * MIN + DAY);
  assert.equal(pt.busyLease.kind, 'dlc_career_part_time');
  assert.equal(pt.busyLease.mode, 'exclusive');
  // 重复关停 / 重开是空操作
  assert.equal(pauseDlcCareerTimers(pt, at(DAY + 6 * MIN).getTime()), true);
  assert.equal(pauseDlcCareerTimers(pt, at(DAY + 7 * MIN).getTime()), false, '停表中重复关停是空操作');
  assert.equal(resumeDlcCareerTimers(pt, at(DAY + 8 * MIN).getTime()), true);
  assert.equal(resumeDlcCareerTimers(pt, at(DAY + 9 * MIN).getTime()), false, '未停表时重复重开是空操作');
});

/* ---------------------------------------------------------------- 10. world 接线与 life_career 全链路 ---------------------------------------------------------------- */

test('DLC3-2.10 life_career 全链路：看板只读不建状态且建议纯中文；拒绝不落账本；开班 / 完工流水全部记自有资金账户；完工与到期提醒经 flush / debounce 推送；动态摘要 ≤180 字随对话搭车，关闭后渲染为空', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-dlc3-s2-world-'));
  let clock = T0;
  try {
    const { world, host } = mkWorld(dir, () => clock);
    await world.start(host);
    const tool = world.tools().find((t) => t.name === 'life_career');
    assert.ok(tool);
    assert.deepEqual(tool.tags, ['write']);
    assert.equal(tool.optionalDlc, 'career_phase3');
    const board = await tool.handler({ action: 'board' });
    assert.match(board.text, /三期执业体系/);
    assert.match(board.text, /三日考场/);
    assert.ok(board.recommendedActions.length >= 1 && board.recommendedActions.length <= 2);
    assert.doesNotMatch(board.recommendedActions.join(''), RAW_ENUM);
    assert.doesNotMatch(board.recommendedActions.join(''), FORBIDDEN);
    assert.equal(world.state.dlcCareer, undefined, '只读看板不创建状态');

    const ledgerBase = readLedgerV2(dir).length;
    const pushedBase = host.pushed.length;
    const deferredBase = host.deferred.length;
    // 拒绝：不建状态、不落账本、不推摘要
    world.state.vitals.energy = 100;
    world.state.money.ownCash = 0;
    world.state.money.cash = world.state.money.allowanceCash ?? 0;
    const rejected = await tool.handler({ action: 'start_shift', major: 'craft', shiftId: 'craft-unlicensed-odd' });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.errorCode, 'CAREER_REJECTED');
    assert.match(rejected.text, /自有资金/);
    assert.equal(readLedgerV2(dir).length, ledgerBase);
    assert.equal(host.deferred.length, deferredBase);
    assert.equal(host.pushed.length, pushedBase);
    assert.equal(world.state.dlcCareer, undefined, '被拒不创建三期状态');

    // 开班：垫资入自有账户账本
    world.state.money.ownCash = 1000;
    world.state.money.cash = 1000 + (world.state.money.allowanceCash ?? 0);
    const started = await tool.handler({ action: 'start_shift', major: 'craft', shiftId: 'craft-unlicensed-odd' });
    assert.equal(started.ok, true, started.text);
    assert.equal(started.ledger, undefined);
    assert.equal(started.paid, undefined);
    assert.equal(world.state.busyLease.kind, 'dlc_career_shift');
    const ledgers = readLedgerV2(dir).slice(ledgerBase);
    assert.equal(ledgers.length, 1);
    assert.equal(ledgers[0].source, 'life_career');
    assert.equal(ledgers[0].account, 'own');
    assert.equal(ledgers[0].ownDelta, -4);
    assert.equal(ledgers[0].allowanceDelta, 0);
    assert.equal(ledgers[0].purpose, 'career_material');
    assert.equal(host.deferred.length, deferredBase + 1, '成功后登记一条搭车摘要');
    assert.equal(host.deferred[deferredBase].opts.trigger, 'piggyback');
    const summary = host.deferred[deferredBase].render().text;
    assert.ok(summary.length <= 180, `摘要 ${summary.length} 字`);
    assert.match(summary, /^【三期职业】/);
    assert.match(summary, /建议：/);
    assert.doesNotMatch(summary, RAW_ENUM);
    assert.doesNotMatch(summary, FORBIDDEN);

    // 到点：工具前结算完工，发薪入账并即时播报
    clock = at(91 * MIN);
    await world.settleBeforeTool(clock);
    const after = readLedgerV2(dir).slice(ledgerBase);
    assert.equal(after.length, 2);
    assert.equal(after[1].kind, 'income');
    assert.equal(after[1].account, 'own');
    assert.equal(after[1].ownDelta, after[1].amount);
    assert.equal(after[1].category, 'work');
    assert.equal(after[1].purpose, 'career_shift');
    assert.equal(world.state.dlcCareer.history.length, 1);
    assert.equal(world.state.busyLease, null);
    assert.equal(host.pushed.length, pushedBase + 1);
    assert.equal(host.pushed[pushedBase].type, 'life.career_academy');
    assert.equal(host.pushed[pushedBase].opts.trigger, 'flush');
    assert.match(host.pushed[pushedBase].text, /完工/);

    // 到期提醒走 debounce，且只提醒一次
    world.state.dlcCareer.certs.craft = certRecord('mid', 'formal', clock.getTime() + 2 * DAY);
    clock = at(HOUR, clock);
    await world.settleBeforeTool(clock);
    assert.equal(host.pushed.length, pushedBase + 2);
    assert.equal(host.pushed[pushedBase + 1].opts.trigger, 'debounce');
    assert.match(host.pushed[pushedBase + 1].text, /到期/);
    await world.settleBeforeTool(at(HOUR, clock));
    assert.equal(host.pushed.length, pushedBase + 2);

    // 关停后：已登记的摘要渲染为空，工具直接回未开启
    world.cfg.dlcCareerAcademyEnabled = false;
    assert.equal(host.deferred[deferredBase].render(), null);
    assert.match((await tool.handler({ action: 'board' })).text, /未开启/);
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------------------------------------------------------------- 11. 独立审计回归 ---------------------------------------------------------------- */

test('DLC3-2.11 审计回归：关停重开后早退 / 续班按真实工作时长结算；落盘失败不写幽灵账本；复核跨过原到期日不卡宽限；续班拒绝小数分钟；桥接架单独购买不清已启用工具；不满 30 分钟取消不记次品；当月正式班按开工日归属', async () => {
  // P0-1：开工 5 分钟 → 关停 10 天 → 重开 1 分钟后取消，实际只干了 6 分钟
  const free = mkState(5000, { craft: 'mid' });
  assert.equal(startCareerShift(free, 'craft', 'craft-typical-normal', T0, { rng: OK }).ok, true);
  assert.equal(pauseDlcCareerTimers(free, at(5 * MIN).getTime()), true);
  assert.equal(resumeDlcCareerTimers(free, at(10 * DAY + 5 * MIN).getTime()), true);
  assert.equal(free.dlcCareer.activeShift.startedAtMs, at(10 * DAY).getTime(), '开工时刻随停表顺延');
  const freeOut = endCareerShift(free, 'cancel', at(10 * DAY + 6 * MIN), { rng: OK });
  assert.equal(freeOut.ok, true, freeOut.reason);
  assert.equal(free.money.ownCash, 5000, '不满 30 分钟取消：全额退垫资，没有多出来的工钱');
  assert.equal(free.job.lastAt, '');

  // 开工 31 分钟 → 关停 10 天 → 重开 1 分钟后取消：按 32 分钟的进度六折结算
  const paid = mkState(5000, { craft: 'mid' });
  startCareerShift(paid, 'craft', 'craft-typical-normal', T0, { rng: OK });
  pauseDlcCareerTimers(paid, at(31 * MIN).getTime());
  resumeDlcCareerTimers(paid, at(10 * DAY + 31 * MIN).getTime());
  const before = paid.money.ownCash;
  assert.equal(endCareerShift(paid, 'cancel', at(10 * DAY + 32 * MIN), { rng: OK }).ok, true);
  const earlyPay = paid.money.ownCash - before;
  assert.ok(earlyPay > 0 && earlyPay < 30, `32 分钟早退只应拿到几块钱，实际 ¥${earlyPay}`);

  // 续班 5 分钟 → 关停 2 天 → 重开 1 分钟后结束：只按 6 分钟发续班工钱与工龄
  const ot = mkState(5000, { craft: 'mid' });
  assert.equal(startCareerShift(ot, 'craft', 'craft-typical-duty', T0, { rng: OK }).ok, true);
  settleDlcCareerAt(ot, at(420 * MIN), { rng: OK });
  assert.equal(startCareerOvertime(ot, 120, at(421 * MIN), { rng: OK }).ok, true);
  pauseDlcCareerTimers(ot, at(426 * MIN).getTime());
  resumeDlcCareerTimers(ot, at(2 * DAY + 426 * MIN).getTime());
  const otBefore = ot.money.ownCash;
  assert.equal(endCareerShift(ot, 'finish', at(2 * DAY + 427 * MIN), { rng: OK }).ok, true);
  assert.ok(ot.money.ownCash - otBefore < 10, `6 分钟续班工钱应不到 ¥10，实际 ¥${ot.money.ownCash - otBefore}`);
  assert.equal(ot.job.days, 1 + 6 / 420);

  // P1-3：续班分钟必须是整数
  const frac = mkState(5000, { craft: 'mid' });
  startCareerShift(frac, 'craft', 'craft-typical-duty', T0, { rng: OK });
  settleDlcCareerAt(frac, at(420 * MIN), { rng: OK });
  for (const m of [90.5, 60.5, 119.9]) assert.equal(startCareerOvertime(frac, m, at(421 * MIN), { rng: OK }).ok, false, `${m} 分钟应被拒绝`);
  assert.equal(frac.dlcCareer.activeShift.phase, 'duty_break');

  // P1-2：复核考试跨过原到期日——出成绩前保持正式有效，通过后在原到期时刻上顺延，没过才进宽限
  const spanPass = mkState(1000, { craft: certRecord('mid', 'formal', T0.getTime() + 10 * MIN) });
  assert.equal(startCareerExam(spanPass, 'craft', 'mid', T0, { rng: PASS }).ok, true);
  assert.deepEqual(settleDlcCareerAt(spanPass, at(20 * MIN), { rng: PASS }), []);
  assert.equal(spanPass.dlcCareer.certs.craft.status, 'formal', '复核出成绩前不转宽限');
  assert.equal(spanPass.dlcCareer.certs.craft.expiresAtMs, T0.getTime() + 10 * MIN);
  settleDlcCareerAt(spanPass, at(46 * MIN), { rng: PASS });
  assert.equal(spanPass.dlcCareer.certs.craft.status, 'formal');
  assert.equal(spanPass.dlcCareer.certs.craft.retakesLeft, 0);
  // 原到期时刻已经过去：从出成绩时刻起算一个新的有效期
  assert.equal(spanPass.dlcCareer.certs.craft.expiresAtMs, at(46 * MIN).getTime() + 30 * DAY);
  const spanFail = mkState(1000, { craft: certRecord('mid', 'formal', T0.getTime() + 10 * MIN) });
  startCareerExam(spanFail, 'craft', 'mid', T0, { rng: PASS });
  settleDlcCareerAt(spanFail, at(46 * MIN), { rng: FAIL });
  assert.equal(spanFail.dlcCareer.certs.craft.status, 'grace');
  assert.equal(spanFail.dlcCareer.certs.craft.retakesLeft, 2);
  assert.equal(spanFail.dlcCareer.certs.craft.expiresAtMs, at(46 * MIN).getTime() + 7 * DAY);

  // P2-3：只买桥接架不改动该专业已启用的工具
  const keep = mkState(2000, { craft: 'senior' });
  assert.equal(equipCareerTools(keep, 'craft', ['tool-craft-time-t1'], T0).ok, true);
  assert.equal(equipCareerTools(keep, 'craft', [CAREER_TOOL_BRIDGE.id], T0).paid, 380);
  assert.deepEqual(keep.dlcCareer.tools.equippedByMajor.craft, ['tool-craft-time-t1']);
  assert.equal(equipCareerTools(keep, 'craft', [], T0).ok, true, '传空列表才卸下');
  assert.equal(keep.dlcCareer.tools.equippedByMajor.craft, undefined);

  // P2-1：不满 30 分钟取消不记次品，也不记垫资成本
  const quick = mkState(1000, { craft: 'junior' });
  quick.job.days = 20;
  startCareerShift(quick, 'craft', 'craft-assist-normal', T0, { rng: OK });
  endCareerShift(quick, 'cancel', at(10 * MIN), { rng: OK });
  assert.equal(quick.dlcCareer.history.at(-1).grade, null);
  assert.equal(quick.dlcCareer.history.at(-1).materialCost, 0);
  assert.equal(quick.dlcCareer.history.at(-1).netPay, 0);

  // P2-4：拒绝文案没有错字
  assert.doesNotMatch(takeCareerLeave(mkState(1000, {}), 'craft', T0, { rng: OK }).reason, /休整治/);

  // P2-5：跨月午夜收工的班记在开工那个月
  const crossMonth = mkState(5000, { craft: 'senior' });
  const newYearsEve = localDay(2026, 12, 31, 23, 30);
  assert.equal(startCareerShift(crossMonth, 'craft', 'craft-core-normal', newYearsEve, { rng: OK }).ok, true);
  settleDlcCareerAt(crossMonth, at(481 * MIN, newYearsEve), { rng: OK });
  assert.equal(crossMonth.dlcCareer.monthlyFormalShifts.monthKey, '2026-12');
  assert.equal(crossMonth.dlcCareer.monthlyFormalShifts.byMajor.craft, 1);

  // P0-2：落盘失败回滚后不写账本
  const dir = mkdtempSync(join(tmpdir(), 'life-dlc3-s2-savefail-'));
  try {
    const { world, host } = mkWorld(dir, T0);
    await world.start(host);
    const tool = world.tools().find((t) => t.name === 'life_career');
    const ledgerBase = readLedgerV2(dir).length;
    const deferredBase = host.deferred.length;
    world.state.vitals.energy = 100;
    world.state.money.ownCash = 1000;
    world.state.money.cash = 1000 + (world.state.money.allowanceCash ?? 0);
    const ownBefore = world.state.money.ownCash;
    // 工具前结算的落盘失败会直接抛出（既有行为）；这里只让「变更已写进档案之后」的提交落盘失败
    const realPersist = world.persistState.bind(world);
    world.persistState = (s) => {
      if (s.dlcCareer?.activeExam) throw new Error('disk full');
      realPersist(s);
    };
    const failed = await tool.handler({ action: 'exam', major: 'craft', level: 'junior' });
    assert.equal(failed.ok, false);
    assert.equal(failed.errorCode, 'SAVE_FAILED');
    assert.equal(readLedgerV2(dir).length, ledgerBase, '回滚的交易不落账本');
    assert.equal(world.state.money.ownCash, ownBefore);
    assert.equal(world.state.dlcCareer?.activeExam ?? null, null, '档案还原快照');
    assert.equal(host.deferred.length, deferredBase);
    world.persistState = realPersist;
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
