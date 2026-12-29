import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { advance, applyAct, applyLearn, computeEffectivePassives, freshState, normalize, LOW, CRITICAL } from '../src/state.ts';
import { CAREER_MAJOR_SPECS } from '../src/dlc-career-data.ts';
import { freshDlcCareerState, pauseDlcCareerTimers, resumeDlcCareerTimers } from '../src/dlc-career-types.ts';
import {
  buildCareerBoard, careerPartTimeBoard, endCareerShift, equipCareerTools, quoteCareerShift, settleDlcCareerAt,
  startCareerOvertime, startCareerShift, startCareerPartTime,
} from '../src/dlc-career-engine.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { readLedgerV2 } from '../src/ledger.ts';

const T = new Date(2026, 11, 2, 9);
const at = minutes => new Date(+T + minutes * 60_000);
const good = { rng: () => 0.36 };
const [craft] = CAREER_MAJOR_SPECS;
const near = (a, b, eps = 1e-7) => assert.ok(Math.abs(a - b) < eps, `${a} 应接近 ${b}`);
const buff = (modifiers, end = 720) => ({
  slot: 'wear_carry', buffId: 'test-item', appliedAtMs: +T, expiresAtMs: +at(end), modifiers,
});

function ready(skill = 50) {
  const s = freshState(T);
  for (const key in s.vitals) s.vitals[key] = 100;
  s.job.days = 60;
  s.dlcCareer = freshDlcCareerState(+T);
  for (const { id, skillKey } of CAREER_MAJOR_SPECS) {
    s.skills[skillKey] = skill;
    s.dlcCareer.certs[id] = { level: 'senior', status: 'formal', obtainedAtMs: +T - 86400000, expiresAtMs: +at(45 * 1440), retakesLeft: 0 };
  }
  return s;
}

function open(s, index, opts = {}, spec = craft, now = T) {
  const tpl = spec.shifts[index];
  const q = quoteCareerShift(s, spec, tpl, now, opts);
  const res = startCareerShift(s, spec.id, tpl.id, now, opts);
  assert.equal(res.ok, true, res.reason);
  assert.ok(res.text.includes(q.text));
  assert.deepEqual(s.dlcCareer.activeShift, q.shift);
  return q;
}

test('244 · 四专业八档，三种减耗，整段与逐时推进五维；工单只扣一次直耗与垫料', () => {
  for (const spec of CAREER_MAJOR_SPECS) for (const [i, tpl] of spec.shifts.entries()) {
    assert.equal(tpl.minutes, [90, 150, 360, 420, 420, 480, 480, 510][i]);
    assert.equal(tpl.energyCost, [12, 20, 40, 37, 37, 38, 38, 40][i]);
    assert.equal(tpl.basePay, [55, 105, 300, 400, 400, 520, 520, 650][i]);
    for (const rate of [0, 0.15, 0.30]) for (const step of [30, tpl.minutes]) {
      const s = ready();
      s.activeItemBuffs = [buff({ decayRelief: rate })];
      const own = s.money.ownCash;
      const q = open(s, i, {}, spec);
      const hours = tpl.minutes / 60 * (1 - rate);
      near(q.work.natural, 4.6 * hours);
      assert.equal(q.work.risk, false);
      assert.equal(s.vitals.energy, 100 - tpl.energyCost);
      assert.equal(s.money.ownCash, own - tpl.materialCost);
      for (let m = step; m <= tpl.minutes; m += step) advance(s, at(m));
      for (const [key, perHour] of Object.entries({ energy: 4.6, food: 3.6, clean: 2.6, fun: 2.8, social: 1.8 })) {
        near(s.vitals[key], 100 - (key === 'energy' ? tpl.energyCost : 0) - perHour * hours);
      }
      near(s.vitals.energy, q.work.remaining);
      assert.ok(s.vitals.energy >= 20);
      settleDlcCareerAt(s, at(tpl.minutes), good);
      settleDlcCareerAt(s, at(tpl.minutes), good);
      assert.equal(s.dlcCareer.history.length, 1);
      near(s.money.ownCash - own, s.dlcCareer.history[0].netPay);
      assert.equal(s.money.allowanceCash, 0);
    }
  }
});

test('244 · 减负只在开工抵扣，省力延时、餐食与道具不同刻到期、街道与城邦封顶、冷启不吞增益', () => {
  const s = ready();
  equipCareerTools(s, 'craft', ['tool-craft-effort-t2'], T);
  s.activeItemBuffs = [buff({ loadRelief: 0.1, decayRelief: 0.15 }, 240)];
  s.activeMealBuff = { recipeName: '面', tier: 2, startedAtMs: +T, expiresAtMs: +at(120), totalPoints: 8, allocations: { decay_resist: 4 }, affinities: ['decay_resist'] };
  const ext = { streetMods: { energy: 5 }, townBuffs: { energy_decay_mult: 0.9 } };
  const q = open(s, 7, { ext });
  assert.equal(q.work.minutes, 592);
  assert.equal(q.work.direct, 27);
  assert.equal(q.shift.effectiveFatigueGain, 23);
  const relief = computeEffectivePassives(s.homeDecor, s.activeItemBuffs, +T, undefined, { activeMealBuff: s.activeMealBuff }).decayRelief;
  assert.ok(relief > 0.23);
  near(q.work.natural, 4.6 * 0.95 * (2 * 0.7 + 2 * 0.9 * 0.85 + (592 - 240) / 60 * 0.9));
  const restart = normalize(structuredClone(s), at(592));
  advance(restart, at(592), ext);
  for (const m of [77, 150, 270, 592]) advance(s, at(m), ext);
  for (const v of [restart, s]) {
    near(v.vitals.energy, q.work.remaining);
    assert.equal(v.activeMealBuff, null);
    assert.equal(v.activeItemBuffs.length, 0);
    settleDlcCareerAt(v, at(592), good);
    assert.equal(v.dlcCareer.fatigue.byMajor.craft, 23);
  }
  const plain = ready();
  equipCareerTools(plain, 'craft', ['tool-craft-effort-t2'], T);
  const p = open(plain, 7);
  near(p.work.total, 30 + 4.6 * 592 / 60);
  const away = ready();
  const a = open(away, 3, { ext: { strictHome: false, streetMods: { energy: 50 } } });
  near(a.work.natural, 32.2);
});

test('244 · 下班余量 20 是软预警，保留 30/15 跨线、真实直耗门槛、休息与短班选择', () => {
  assert.deepEqual([LOW, CRITICAL], [30, 15]);
  const s = ready();
  s.vitals.energy = 99.1;
  assert.equal(quoteCareerShift(s, craft, craft.shifts[7], T).work.risk, false);
  s.vitals.energy = 99.09;
  const board = buildCareerBoard(s, T);
  assert.match(board.text, /下班约余 19\.9（低于 20/);
  assert.match(board.recommendedActions[0], /低于 20/);
  assert.ok(!board.recommendedActions.join('').includes(craft.shifts[7].name));
  s.vitals.energy = 93;
  const q = open(s, 7);
  assert.equal(q.work.risk, true);
  assert.ok(advance(s, at(360)).crossed.includes('energy'));
  assert.ok(advance(s, at(510), { rnd: () => 1 }).critical.includes('energy'));
  near(s.vitals.energy, q.work.remaining);
  const tired = ready();
  tired.vitals.energy = 30;
  assert.match(buildCareerBoard(tired, T).recommendedActions[0], /先休息/);
  const denied = startCareerShift(tired, 'craft', 'craft-core-intense', T);
  assert.match(denied.reason, /精力不够/);
  assert.equal(tired.money.spent, 0);
  assert.equal(tired.job.lastAt, '');
  assert.equal(open(tired, 0).work.risk, true);
  const crossed = ready();
  crossed.vitals.energy = 52;
  open(crossed, 7);
  assert.deepEqual(crossed.deferred, ['energy']);
  assert.deepEqual(crossed.deferredCritical, ['energy']);
  const zero = ready();
  zero.vitals.energy = 40;
  open(zero, 7);
  assert.deepEqual(zero.deferredBottomed, ['energy']);
});

test('244 · 兼职也只扣一次开工精力，跨增益到期按当前状态估算，完工按约定发薪', () => {
  const s = ready();
  const [job] = careerPartTimeBoard('2026-12-02');
  s.vitals.energy = job.energyCost + 21;
  s.activeItemBuffs = [buff({ decayRelief: 0.3, loadRelief: 0.1 }, 20)];
  const own = s.money.ownCash;
  const row = buildCareerBoard(s, T).partTime[0];
  assert.equal(row.risk, true);
  const result = startCareerPartTime(s, job.id, T);
  assert.equal(result.ok, true, result.reason);
  assert.ok(result.text.includes(row.text.split(' · 疲劳')[0]));
  near(s.vitals.energy, 21);
  const work = buildCareerBoard(s, at(5));
  assert.match(work.current[0], /开工已扣精力/);
  assert.match(work.recommendedActions[0], /低于 20/);
  advance(s, at(job.minutes));
  near(s.vitals.energy, 21 - 4.6 * (job.minutes - 6) / 60);
  settleDlcCareerAt(s, at(job.minutes), good);
  near(s.money.ownCash - own, job.pay);
  assert.equal(startCareerPartTime(s, job.id, at(job.minutes)).ok, false);
});

test('244 · 值守基础段与续班分开，休整不预支，不在进食时重叠开班，提前收工据实给薪', () => {
  const s = ready();
  const own = s.money.ownCash;
  const base = open(s, 6);
  advance(s, at(480));
  settleDlcCareerAt(s, at(480), good);
  near(s.vitals.energy, 25.2);
  near(s.vitals.energy, base.work.remaining);
  const firstPay = s.money.ownCash - own;
  assert.match(buildCareerBoard(s, at(480)).text, /续班 60 分钟 · 开工耗精 12.*下班约余 8.6（低于 20/);
  assert.equal(applyAct(s, 'eat', at(480)).ok, true);
  assert.match(startCareerOvertime(s, 60, at(480)).reason, /结束后/);
  advance(s, at(520));
  const start = s.vitals.energy;
  const res = startCareerOvertime(s, 60, at(520));
  assert.equal(res.ok, true, res.reason);
  assert.match(res.text, /低于 20/);
  const before = s.money.ownCash;
  near(s.vitals.energy, start - 12);
  advance(s, at(550));
  near(s.vitals.energy, start - 12 - 2.3);
  endCareerShift(s, 'finish', at(550));
  near(s.money.ownCash - before, 40.63);
  near(s.dlcCareer.history[0].netPay, firstPay + 40.63);
  assert.equal(s.dlcCareer.history[0].materialCost, 24);
  assert.equal(s.dlcCareer.fatigue.byMajor.craft, 18.5);
  assert.equal(normalize(s, at(550)).dlcCareer.fatigue.byMajor.craft, 18.5);
});

test('244 · 旧档中途、早退、休整和续班均保留原价；新单锁薪与开工熟练，替代道不混入奖项', () => {
  for (const cancel of [true, false]) {
    let s = ready(100);
    open(s, 4);
    const shift = s.dlcCareer.activeShift;
    for (const key of ['lockedBasePay', 'startSkill', 'startDiploma']) delete shift[key];
    shift.effectiveEnergyCost = 48;
    s.vitals.energy = 52;
    s = normalize(s, at(210));
    if (cancel) {
      endCareerShift(s, 'cancel', at(210), good);
      assert.equal(s.dlcCareer.history[0].basePay, 99);
    } else {
      settleDlcCareerAt(s, at(420), good);
      assert.equal(s.dlcCareer.history[0].basePay, 330);
      assert.equal(startCareerOvertime(s, 120, at(421)).ok, true);
      settleDlcCareerAt(s, at(541), good);
      assert.equal(s.dlcCareer.history[0].overtimePay, 99);
    }
    assert.equal(s.dlcCareer.history[0].skillBonus, 0);
  }
  const alt = ready(50);
  alt.dlcCareer.certs.craft.level = 'mid';
  alt.dlcCareer.domainWorkdays.craft = 61;
  alt.dlcCareer.cycleCountByMajor.craft = 4;
  const q = open(alt, 5);
  assert.equal(q.bonus, 0);
  alt.skills.craft = 100;
  alt.dlcCareer.school.diplomas.craft = ['research'];
  settleDlcCareerAt(alt, at(480), good);
  const h = alt.dlcCareer.history[0];
  assert.deepEqual([h.basePay, h.skillBonus, h.extraBonus, h.allowance, h.cycleBonus], [520, 46.8, 0, 0, 0]);
  assert.equal(alt.dlcCareer.cycleCountByMajor.craft, 4);
});

test('244 · 培训给下一班加薪，城邦与证书合计封顶，疲劳、品质、工时和满班奖独立', () => {
  const s = ready(0);
  const before = quoteCareerShift(s, craft, craft.shifts[3], T);
  assert.equal(applyLearn(s, 'course-craft', T).ok, true);
  const end = new Date(s.activity.until);
  advance(s, end);
  assert.equal(s.skills.craft, 12);
  const after = open(s, 3, {}, craft, end);
  assert.ok(after.net > before.net);
  settleDlcCareerAt(s, new Date(after.shift.baseEndsAtMs), good);
  assert.equal(s.dlcCareer.history[0].skillBonus, 8.64);
  for (const fatigue of [0, 60, 80]) {
    const v = ready(100);
    v.dlcCareer.fatigue.byMajor.craft = fatigue;
    v.dlcCareer.cycleCountByMajor.craft = 4;
    v.dlcCareer.school.diplomas.craft = ['research'];
    equipCareerTools(v, 'craft', ['tool-craft-quality-t2'], T);
    open(v, 7, { townPayMults: { craft_pay_mult: 1.2 } });
    settleDlcCareerAt(v, at(510), { rng: () => 0.999 });
    const pay = v.dlcCareer.history[0];
    near(pay.skillBonus, 39 * (fatigue < 60 ? 1 : fatigue < 80 ? 0.9 : 0.85));
    near(pay.extraBonus, pay.basePay * 0.12, 0.006);
    assert.equal(pay.cycleBonus, 200);
    assert.ok(pay.netPay - 200 < 1000);
  }
});

test('244 · 跨日看板按开工日算疲劳，读预估不改档，实扣与折薪一致', () => {
  const s = ready();
  s.dlcCareer.fatigue.byMajor.craft = 82;
  const tomorrow = at(1440);
  const board = buildCareerBoard(s, tomorrow);
  assert.match(board.groups[0].title, /疲劳 67（折薪至 90%）/);
  assert.equal(s.dlcCareer.fatigue.byMajor.craft, 82);
  const q = open(s, 5, {}, craft, tomorrow);
  assert.equal(q.shift.startFatigue, 67);
  assert.equal(q.text, board.groups[0].jobs[5].text);
  settleDlcCareerAt(s, at(1920), good);
  assert.equal(s.dlcCareer.history[0].basePay, 468);
});

test('244 · 品质加权预估与逐档实发一致，含疲劳、垫料、熟练、证书、城邦与本班周期奖', () => {
  for (const counter of [0, 4]) {
    const s = ready(66);
    const c = s.dlcCareer;
    c.fatigue.byMajor.craft = 75;
    c.cycleCountByMajor.craft = counter;
    c.school.diplomas.craft = ['research'];
    const opts = { townPayMults: { craft_pay_mult: 1.2 } };
    const before = s.money.ownCash;
    const q = open(s, 3, opts);
    assert.equal(q.bonus, counter ? 150 : 0);
    const defect = 0.065 + 40 * 0.0022 - 0.02;
    const weights = [defect, ...[0.1, 0.35, 0.35, 0.2].map(w => w * (1 - defect))];
    let mean = 0, lower = 0;
    for (const [index, w] of weights.entries()) {
      const copy = structuredClone(s);
      settleDlcCareerAt(copy, at(420), { rng: () => lower + w / 2 });
      const h = copy.dlcCareer.history[0];
      assert.equal(h.grade, ['defect', 'qualified', 'good', 'fine', 'masterpiece'][index]);
      near(h.netPay, copy.money.ownCash - before);
      mean += w * h.netPay;
      lower += w;
    }
    near(q.net, mean, 0.0051);
  }
});

test('244 · 工具优惠仅首购一件、工龄合计严格小于 20 天，跨专业、跨档、退款与开关不重置', () => {
  const s = ready();
  s.money = { ...s.money, ownCash: 89.99, allowanceCash: 900, cash: 989.99 };
  const buy = st => equipCareerTools(st, 'craft', ['tool-craft-time-t1', 'tool-craft-time-t1'], T);
  assert.match(buy(s).reason, /需要 ¥90/);
  assert.equal(s.dlcCareer.tools.starterDiscountUsed, undefined);
  s.money.ownCash = 90;
  s.money.cash = 990;
  const r = buy(s);
  assert.deepEqual([r.paid, r.ledger[0].amount, s.money.ownCash, s.money.allowanceCash], [90, 90, 0, 900]);
  assert.equal(buy(s).paid, 0);
  s.money.ownCash = 500;
  s.money.cash = 1400;
  open(s, 0);
  endCareerShift(s, 'cancel', at(1));
  assert.equal(s.money.ownCash, 500);
  pauseDlcCareerTimers(s, +at(2));
  const reopened = normalize(s, at(12));
  resumeDlcCareerTimers(reopened, +at(12));
  assert.equal(equipCareerTools(reopened, 'cooking', ['tool-cooking-effort-t1'], at(12)).paid, 180);
  reopened.dlcCareer.tools.ownedIds = [];
  assert.equal(buy(normalize(reopened, at(12))).paid, 180);
  const old = ready();
  old.dlcCareer.tools.ownedIds = ['tool-photo-time-t2'];
  assert.equal(buy(normalize(old, T)).paid, 180);
  const veteran = ready();
  veteran.dlcCareer.domainWorkdays = { craft: 8.75, cooking: 11.25 };
  assert.equal(buy(veteran).paid, 180);
});

test('244 · 真实工具、面板、工资流水，离线日间地板不预支，同日重复不多领，关闭后不影响普通生活', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-career-244-'));
  let clock = T;
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', dlcCareerAcademyEnabled: true },
    dataDir: dir, botName: '桌宠', now: () => clock, rnd: good.rng,
  });
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, store: {},
    drainPendingEvents: async () => [], pushEvent: async e => e, pushDeferred() {},
  };
  try {
    const guides = [];
    host.pushDeferred = event => { if (event.type === 'life.feature_guide') guides.push(event); };
    await world.start(host);
    const guide = guides[0].render().text;
    assert.match(guide, /职业学院可查下班精力/);
    assert.ok(guide.length <= 180);
    world.state = ready(50);
    const s = world.state;
    s.activeItemBuffs = [buff({ decayRelief: 0.15 }, 120)];
    const tool = world.tools().find(t => t.name === 'life_career');
    const call = args => tool.handler(args);
    const snap = () => world.panelInvoke('career', 'snapshot', [{ passive: true }]);
    const board = await call({ action: 'board' });
    const job = (await snap()).careerAcademySnapshot.groups[0].jobs[7];
    assert.ok(board.text.includes(job.text));
    const own = s.money.ownCash;
    const start = () => call({ action: 'start_shift', major: 'craft', shiftId: 'craft-core-intense' });
    const result = await start();
    assert.ok(result.text.includes(job.text), result.text);
    assert.equal((await start()).ok, false);
    clock = at(510);
    const stamp = world.state.updatedAt;
    await snap();
    assert.equal(world.state.updatedAt, stamp, '被动面板不触发世界结算');
    assert.equal(world.state.dlcCareer.history.length, 0);
    await world.tick();
    const done = await snap();
    near(world.state.vitals.energy, 100 - 40 - 4.6 * (2 * 0.85 + 6.5));
    const h = world.state.dlcCareer.history[0];
    near(world.state.money.ownCash - own, h.netPay);
    assert.ok(JSON.stringify(done.uiV2.modSlotCards).includes('熟练工资 ¥19.5'));
    await snap();
    const rows = readLedgerV2(dir).filter(r => r.source === 'life_career');
    assert.deepEqual(rows.map(r => r.purpose).sort(), ['career_material', 'career_shift']);
    near(rows.reduce((sum, x) => sum + x.ownDelta, 0), h.netPay);
    assert.ok(rows.every(r => r.allowanceDelta === 0));
    const buy = () => call({ action: 'equip_tools', major: 'craft', tools: ['tool-craft-effort-t1'] });
    const persist = world.persistState;
    world.persistState = st => {
      if (st.dlcCareer?.tools.starterDiscountUsed) throw new Error('模拟存盘失败');
      return persist.call(world, st);
    };
    const failed = await buy();
    assert.equal(failed.errorCode, 'SAVE_FAILED');
    world.persistState = persist;
    assert.equal(world.state.dlcCareer.tools.starterDiscountUsed, undefined);
    const [r1, r2] = await Promise.all([buy(), buy()]);
    assert.ok(r1.ok && r2.ok);
    assert.equal([r1, r2].filter(r => r.text.includes('实付 ¥90')).length, 1);
    const gearRows = readLedgerV2(dir).filter(r => r.purpose === 'career_tool');
    assert.deepEqual(gearRows.map(r => [r.ownDelta, r.allowanceDelta]), [[-90, 0]]);
    near(world.state.money.ownCash - own, h.netPay - 90);
    assert.match((await snap()).careerAcademySnapshot.groups[0].jobs[7].text, /561 分钟/);
    const offline = ready();
    const q = open(offline, 7);
    near(q.work.remaining, 20.9);
    advance(offline, at(510), { awayMs: 510 * 60000 });
    assert.equal(offline.vitals.energy, 30);
    settleDlcCareerAt(offline, at(2 * 1440), good);
    assert.equal(offline.dlcCareer.fatigue.byMajor.craft, 0);
    const off = await world.panelInvoke('extensions', 'toggleDlcCareerAcademy', [{ enabled: false }]);
    assert.equal(off.ok, true);
    assert.ok(!world.tools().some(t => t.name === 'life_career'));
    assert.deepEqual((await snap()).careerAcademySnapshot, { enabled: false });
    const ordinary = ready();
    const control = structuredClone(ordinary);
    delete control.dlcCareer;
    pauseDlcCareerTimers(ordinary, +T);
    for (const st of [ordinary, control]) advance(st, at(90));
    assert.deepEqual(ordinary.vitals, control.vitals);
  } finally {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
