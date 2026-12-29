import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import def from '../src/index.ts';
import { JOBS, jobCycleSpecOf, splitShiftPay } from '../src/jobs.ts';
import { advance, applyAct, applyWork, freshState, normalize } from '../src/state.ts';
import { readLedgerV2, normLedgerRecordV2 } from '../src/ledger.ts';
import { applyBorrowLoan } from '../src/loan.ts';
import { CAREER_MAJOR_SPECS, CAREER_TOOL_BRIDGE } from '../src/dlc-career-data.ts';
import { freshDlcCareerState } from '../src/dlc-career-types.ts';
import {
  careerQuoteIssue, careerWageText, endCareerShift, equipCareerTools, quoteCareerShift, settleDlcCareerAt, startCareerOvertime, startCareerShift,
} from '../src/dlc-career-engine.ts';

const T = new Date(2026, 11, 2, 9);
const at = minutes => new Date(+T + minutes * 60_000);
const cents = amount => Math.round(amount * 100);

function checkReceipt(text, wage) {
  assert.ok(text.includes(`保底 ¥${wage.guaranteed}＋绩效 ¥${wage.performance}`), text);
  assert.ok(text.includes(`＝应发 ¥${wage.gross}`), text);
  if (wage.premium) assert.ok(text.includes(`优质奖励 ¥${wage.premium}`), text);
  if (wage.performance > 0) assert.doesNotMatch(text, /未获绩效|没拿到绩效|没有绩效/);
  if (wage.gross < wage.standard) assert.match(text, wage.performance ? /只得部分绩效/ : /未获绩效/);
}

function ready() {
  const s = freshState(T);
  Object.assign(s.money, { cash: 5555, ownCash: 5000, allowanceCash: 555 });
  s.street = s.home.street = '南滨河路';
  s.job.days = 60;
  for (const key in s.vitals) s.vitals[key] = 100;
  s.dlcCareer = freshDlcCareerState(+T);
  for (const spec of CAREER_MAJOR_SPECS) {
    s.skills[spec.skillKey] = 50;
    s.dlcCareer.certs[spec.id] = { level: 'senior', status: 'formal', obtainedAtMs: +T - 86400000, expiresAtMs: +at(45 * 1440), retakesLeft: 0 };
  }
  return s;
}

test('265 · 元、分各拆一次，余数归绩效，旧价优先且优质奖励单列', () => {
  for (const scale of [1, 100]) {
    assert.deepEqual([20, 85, 100, 120].map(n => splitShiftPay(100, n, scale).gross), [80, 85, 100, 120]);
    for (let unit = 1; unit <= 300; unit++) {
      const w = splitShiftPay(unit / scale, unit / scale, scale);
      assert.equal(Math.round(w.guaranteed * scale), Math.round(unit * 0.8));
      assert.equal(Math.round(w.guaranteed * scale) + Math.round(w.performance * scale), unit);
    }
  }
});

test('265 · 逐岗开工、完班与钱包。固定岗无绩效，浮动岗保底，材料与日租只扣一次', () => {
  for (const j of JOBS) {
    const s = ready();
    s.skills[j.domain] = 0;
    s.job.certs = j.cert ? [j.cert] : [];
    const city = j.cities?.[0] ?? '兰州';
    const phase = j.place === 'destination' ? 'staying' : 'home';
    if (j.equip && !['arts', 'photo'].includes(j.domain)) s.gear = [j.equip];
    const start = applyWork(s, j.id, T, phase, undefined, city);
    assert.ok(start.ok, j.id + ' ' + start.reason);
    const end = at(j.minutes);
    for (const gradeRoll of [0, 0.4, 0.7, 0.999]) {
      const copy = normalize(structuredClone(s), T);
      const r = advance(copy, end, { gradeRoll, phase });
      const task = r.completed.find(t => t.kind === 'work');
      assert.equal(task?.id, j.id);
      const mult = j.hasVariance ? { smash: 0.8, passable: 0.8, decent: 0.9, good: 1.2, brilliant: 1.6 }[task.gradeKind] : 1;
      const gross = Math.round(start.expectedPay * mult);
      const earned = gross - (start.sharedRental?.fee ?? 0);
      assert.equal(task.workEarned, earned, j.id);
      assert.equal(copy.money.ownCash - 5000, earned - (j.materialCost ?? 0), j.id);
      assert.equal(copy.money.allowanceCash, 555);
      assert.equal(copy.job.days, 61);
      if (j.hasVariance) {
        assert.equal(task.wage.guaranteed, Math.round(start.expectedPay * 0.8));
        assert.equal(task.wage.guaranteed + task.wage.performance + task.wage.premium, gross);
        assert.equal(task.wage.performance, Math.min(start.expectedPay, gross) - task.wage.guaranteed);
        checkReceipt(task.wageText, task.wage);
        if (gradeRoll === 0) {
          assert.equal(task.gradeKind, 'smash');
          assert.equal(task.wage.performance, 0);
          assert.equal(task.outputItem, undefined);
          assert.ok(earned - (j.materialCost ?? 0) > 0, j.id);
        }
      } else {
        assert.equal(task.wage, undefined);
        assert.equal(task.gradeKind, undefined);
        assert.equal(start.quote.payPreview, undefined);
      }
      assert.equal(advance(copy, end, { gradeRoll }).completed.length, 0);
    }
  }
});

test('265 · 旧档缺 gear 等同空装备，共享日租、自备门槛和车薪按实际持有核算', () => {
  const old = ready();
  delete old.gear;
  const loaded = normalize(structuredClone(old), T);
  assert.deepEqual(loaded.gear, []);
  assert.deepEqual(ready().gear, []);
  for (const state of [old, loaded, ready()]) {
    state.job.certs = ['驾照'];
    const courier = applyWork(state, 'courier_ebike', T);
    assert.equal(courier.ok, false);
    assert.match(courier.reason, /需要自备/);
    assert.equal(state.money.ownCash, 5000);
    const driver = applyWork(structuredClone(state), 'driver', T);
    assert.equal(driver.expectedPay, 295);
    const singer = applyWork(state, 'arts_singer_2', T);
    assert.equal(singer.expectedPay, 160);
    assert.equal(singer.sharedRental.fee, 20);
    assert.match(singer.quote.payPreview, /失利最低净得 ¥94/);
    advance(state, at(singer.minutes), { gradeRoll: 0 });
    assert.equal(state.money.ownCash, 5094);
    assert.equal(state.money.allowanceCash, 555);
  }
  const owned = ready();
  owned.gear = ['vocal_rig'];
  const singer = applyWork(owned, 'arts_singer_2', T);
  assert.equal(singer.expectedPay, 173);
  assert.equal(singer.sharedRental, undefined);
  assert.match(singer.quote.payPreview, /失利最低净得 ¥124/);
});

test('265 · 固定时点校验开工锁薪、街道取整、私家车、周期奖与保养，拒接与中止不保底', () => {
  const s = ready();
  assert.equal(applyWork(s, 'driver', T).ok, false);
  assert.equal(s.money.ownCash, 5000);
  s.gear = ['car_sedan'];
  s.job.certs = ['驾照'];
  s.equipUsage = { car_sedan: 7 };
  s.skills.driving = 13;
  const j = JOBS.find(j => j.id === 'driver');
  const cycle = jobCycleSpecOf(j);
  s.jobCycleProgress = { [cycle.groupKey]: { shiftsDone: 4, startedAtMs: +T, expiresAtMs: +at(1440) } };
  const start = applyWork(s, j.id, T, 'home', { work: 10 }, '兰州', undefined, true, undefined, { driving_pay_mult: 1.13 });
  assert.equal(start.expectedPay, 421); // 295 × 1.07 → 316 × 1.18 → 373 × 1.13 → 421
  const locked = s.activity.workPay;
  const standard = Math.round(locked * 1.1);
  const floor = Math.round(standard * 0.8);
  for (const m of [4, 5, 29, 30, 359]) {
    const copy = structuredClone(s);
    const quit = applyAct(copy, 'cancel', at(m));
    assert.ok(quit.ok);
    assert.equal(copy.money.ownCash, 5000 - (m < 5 ? 0 : 45) + (m < 30 ? 0 : Math.round(locked * m / 360 * 0.6)));
    assert.equal(copy.job.days, 60);
    assert.equal(copy.jobCycleProgress[cycle.groupKey].shiftsDone, 4);
  }
  const r = advance(s, at(360), { gradeRoll: 0, streetMods: { work: -10 } });
  assert.equal(r.completed[0].wage.guaranteed, floor);
  assert.equal(r.completed[0].workEarned, floor);
  assert.equal(r.completed[0].maintainPaid, 90);
  assert.equal(r.cycleBonuses[0].bonus, 240);
  assert.equal(s.money.ownCash, 5000 + floor + 240 - 45 - 90);
  assert.equal(s.money.allowanceCash, 555);
});

test('265 · 四专业八档五种品质，同条件保留旧高档与高于下限的次品，低于目标仅扣绩效', () => {
  // 熟练 50。各档按次品、合格、良品、精品、臻品列出整班应发，不含材料与周期奖。
  const odd = [46.75, 55, 60.5, 66, 71.5], skilled = [89.25, 105, 115.5, 126, 136.5];
  const assist = [286.95, 345, 381, 413.7, 454.5], typical = [376.8, 423.9, 471, 536.25, 599.75];
  const core = [501.44, 501.44, 626.8, 698.2, 771.8], intense = [583.6, 583.6, 729.5, 816.5, 907];
  for (const spec of CAREER_MAJOR_SPECS) for (const [i, tpl] of spec.shifts.entries()) {
    const pays = [odd, skilled, assist, typical, typical, core, core, intense][i];
    const rolls = i === 0 ? [0, 0.2, 0.65, 0.9, 0.99] : i < 3 ? [0, 0.2, 0.4, 0.8, 0.99] : [0, 0.15, 0.4, 0.7, 0.99];
    const s = ready();
    s.dlcCareer.cycleCountByMajor[spec.id] = 4;
    const quote = quoteCareerShift(s, spec, tpl, T);
    const start = startCareerShift(s, spec.id, tpl.id, T);
    assert.ok(start.ok && start.text.includes(quote.text), tpl.id);
    assert.equal(tpl.qualityTarget, i < 3 ? '合格' : '良品');
    const standard = pays[i < 3 ? 1 : 2];
    const floor = cents(standard * 0.8) / 100;
    assert.ok(start.text.includes('完班保底 ¥' + floor));
    assert.ok(start.text.includes('次品应发 ¥' + pays[0]));
    for (const [k, roll] of rolls.entries()) {
      const copy = normalize(structuredClone(s), T);
      const notes = settleDlcCareerAt(copy, at(tpl.minutes), { rng: () => roll });
      const h = copy.dlcCareer.history[0];
      assert.equal(h.grade, ['defect', 'qualified', 'good', 'fine', 'masterpiece'][k]);
      const w = h.wage;
      assert.equal(w.standard, standard);
      assert.equal(w.guaranteed, floor);
      assert.equal(w.gross, pays[k], tpl.id + h.grade);
      assert.equal(cents(w.performance), cents(Math.min(standard, pays[k])) - cents(floor));
      assert.equal(cents(w.premium), Math.max(0, cents(pays[k]) - cents(standard)));
      checkReceipt(notes[0].text, w);
      checkReceipt(careerWageText(h), w);
      assert.equal(cents(w.guaranteed) + cents(w.performance) + cents(w.premium), cents(w.gross));
      assert.equal(cents(h.basePay + h.skillBonus + h.allowance + h.extraBonus + w.topUp), cents(w.gross));
      assert.equal(h.cycleBonus, [80, 80, 120, 150, 150, 200, 200, 200][i]);
      assert.equal(h.materialCost, [4, 8, 12, 16, 16, 24, 24, 34][i]);
      assert.equal(cents(notes[0].ledger.amount), cents(w.gross + h.cycleBonus));
      assert.ok(notes[0].text.includes(`入账 ¥${notes[0].ledger.amount}，已垫材料 ¥${h.materialCost}，净入 ¥${h.netPay}`));
      assert.equal(cents(copy.money.ownCash - 5000), cents(w.gross + h.cycleBonus - tpl.materialCost));
      assert.equal(cents(h.netPay), cents(copy.money.ownCash - 5000));
      assert.equal(copy.money.allowanceCash, 555);
      assert.equal(settleDlcCareerAt(copy, at(tpl.minutes)).length, 0);
    }
  }
});

test('265 · 起始疲劳为零，同条件次品扣料后，高强度净得和时薪均不低于普通核心', () => {
  const quality = [null, 'quality-t1', 'quality-t2', 'stability-t1', 'stability-t2'];
  const efficiency = [null, 'time-t1', 'time-t2', 'effort-t1', 'effort-t2'];
  const kits = quality.flatMap(q => efficiency.map(e => [q, e].filter(Boolean)));
  for (const spec of CAREER_MAJOR_SPECS) for (const skill of [0, 50, 100]) for (const town of [1, 1.2]) {
    for (const diploma of [null, 'basic', 'hobby', 'professional', 'research']) for (const kit of kits) {
      const s = ready();
      s.skills[spec.skillKey] = skill;
      if (diploma) s.dlcCareer.school.diplomas[spec.id] = [diploma];
      const ids = kit.map(axis => `tool-${spec.id}-${axis}`);
      if (ids.length === 2) assert.ok(equipCareerTools(s, spec.id, [CAREER_TOOL_BRIDGE.id], T).ok);
      if (ids.length) assert.ok(equipCareerTools(s, spec.id, ids, T).ok);
      const run = mode => {
        const copy = structuredClone(s);
        const opts = { townPayMults: { [spec.townPayBuffKey]: town } };
        const start = startCareerShift(copy, spec.id, `${spec.id}-core-${mode}`, T, opts);
        assert.ok(start.ok, start.reason);
        settleDlcCareerAt(copy, new Date(start.until), { rng: () => 0 });
        const h = copy.dlcCareer.history[0];
        assert.equal(h.grade, 'defect');
        assert.equal(cents(copy.money.ownCash - s.money.ownCash), cents(h.netPay));
        return { net: cents(h.netPay), minutes: (Date.parse(start.until) - +T) / 60000 };
      };
      const high = run('intense'), normal = run('normal');
      const scenario = [spec.id, skill, town, diploma, ...ids].join('/');
      assert.ok(high.net >= normal.net, scenario);
      assert.ok(high.net * normal.minutes >= normal.net * high.minutes, scenario);
    }
  }
});

test('265 · 逾期扣款走原有自有资金还贷，材料不重扣，零花不动', () => {
  const s = ready();
  assert.ok(applyBorrowLoan(s, { amount: 300, termDays: 7, purpose: '周转' }, T).ok);
  s.loans[0].status = 'overdue';
  const own = s.money.ownCash;
  s.skills.cooking = 0;
  assert.ok(applyWork(s, 'stall', T).ok);
  const done = advance(s, at(270), { gradeRoll: 0 }).completed[0];
  assert.equal(done.workEarned, 148);
  assert.equal(done.loanGarnished.deductedTotal, 74);
  assert.match(done.wageText, /净得 123 元，另还逾期贷款 ¥74/);
  assert.equal(s.money.ownCash, own + 123 - 74);
  assert.equal(s.money.allowanceCash, 555);
});

test('265 · 学院低品质旧锁价、替代道、早退、疲劳、工具和续班', () => {
  const s = ready();
  const id = 'craft-core-duty';
  s.dlcCareer.certs.craft.level = 'mid';
  s.dlcCareer.domainWorkdays.craft = 60;
  s.dlcCareer.cycleCountByMajor.craft = 4;
  assert.ok(startCareerShift(s, 'craft', id, T).ok);
  for (const elapsed of [0, 29, 30, 479]) {
    const copy = structuredClone(s);
    const result = endCareerShift(copy, 'cancel', at(elapsed), { rng: () => 0 });
    const h = copy.dlcCareer.history[0];
    assert.ok(result.ok);
    assert.equal(h.wage, undefined);
    assert.equal(h.endMode, 'cancel');
    assert.equal(h.basePay, elapsed < 30 ? 0 : cents(130 * elapsed / 480 * 0.6) / 100);
    assert.equal(h.cycleBonus, 0);
    assert.equal(h.materialCost, elapsed < 30 ? 0 : 24);
    assert.equal(cents(h.netPay), cents(copy.money.ownCash - 5000));
  }
  const old = structuredClone(s);
  delete old.dlcCareer.activeShift.startSkill;
  delete old.dlcCareer.activeShift.lockedBasePay;
  // 原双缺样本仍有毕业证字段，须留核。旧价与续班断言用 3.15 的整组缺失工单。
  const broken = structuredClone(old);
  settleDlcCareerAt(broken, at(480), { rng: () => 0 });
  assert.deepEqual(broken.payrollReview[0].order, old.dlcCareer.activeShift);
  assert.equal(broken.dlcCareer.history.length, 0);
  assert.equal(broken.money.ownCash, 4976);
  delete old.dlcCareer.activeShift.startDiploma;
  settleDlcCareerAt(old, at(480), { rng: () => 0 });
  const item = old.dlcCareer.history[0];
  assert.deepEqual([item.wage.standard, item.wage.gross, item.skillBonus, item.allowance, item.cycleBonus], [455, 364, 0, 0, 0]);
  assert.equal(old.dlcCareer.cycleCountByMajor.craft, 4);
  assert.ok(startCareerOvertime(old, 60, at(480)).ok);
  settleDlcCareerAt(old, at(540));
  assert.equal(item.overtimePay, 71.09);
  assert.equal(item.netPay, 411.09);
  assert.equal(item.wage.gross, 364);
  const high = ready();
  high.dlcCareer.fatigue.byMajor.craft = 80;
  high.dlcCareer.school.diplomas.craft = ['research'];
  assert.ok(equipCareerTools(high, 'craft', ['tool-craft-effort-t2'], T).ok);
  assert.ok(startCareerShift(high, 'craft', 'craft-core-intense', T, { townPayMults: { craft_pay_mult: 1.2 } }).ok);
  high.skills.craft = 100;
  settleDlcCareerAt(high, at(600), { rng: () => 0 });
  const h = high.dlcCareer.history[0];
  assert.deepEqual([h.wage.standard, h.wage.guaranteed, h.wage.gross], [695.38, 556.3, 556.3]);
  assert.equal(h.skillBonus, 4.14);
  assert.equal(h.extraBonus, 16.58);
  assert.equal(high.dlcCareer.fatigue.byMajor.craft, 100);
});

test('265 · World 工具与面板，学院开关、跨日断档、重复唤醒与旧流水', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'life-wages-'));
  const cfg = { ...def.defaults(), enabled: true, weatherMode: 'builtin', updateNoticeEnabled: false };
  let clock = T;
  const notices = [];
  const host = {
    log: { info() {}, warn() {}, error() {}, debug() {}, trace() {} }, store: {},
    drainPendingEvents: async () => [], pushEvent: async e => { notices.push(e); return e; }, pushDeferred() {},
  };
  async function boot() {
    const w = def.create({ dataDir, cfg, botName: '测试鱼' });
    w.opts.now = () => clock;
    w.opts.rnd = () => 0.01;
    await w.start(host);
    return w;
  }
  let w = await boot();
  const tool = name => w.tools().find(t => t.name === name);
  const snap = () => w.webUi().invoke('career', 'snapshot', [{ passive: true }]);
  try {
    assert.ok(!tool('life_career'));
    w.state = ready();
    assert.match((await tool('life_work').handler({ job_id: 'missing' })).text, /没找到岗位/);
    assert.equal(w.state.activity, null);
    cfg.dlcCareerAcademyEnabled = true;
    await w.tick();
    const call = args => tool('life_career').handler(args);
    const job = (await snap()).careerAcademySnapshot.groups[0].jobs[5];
    assert.ok((await call({ action: 'board' })).text.includes(job.text));
    const start = { action: 'start_shift', major: 'craft', shiftId: 'craft-core-normal' };
    assert.ok((await call(start)).text.includes(job.text));
    assert.equal((await call(start)).ok, false);
    assert.equal((await call({ action: 'end_shift' })).ok, false);
    clock = at(60);
    cfg.dlcCareerAcademyEnabled = false;
    await w.tick();
    clock = at(120);
    await w.tick();
    assert.equal((await snap()).careerAcademySnapshot.enabled, false);
    assert.equal(w.state.dlcCareer.history.length, 0);
    cfg.dlcCareerAcademyEnabled = true;
    await w.tick();
    assert.equal(w.state.dlcCareer.activeShift.baseEndsAtMs, +at(540));
    await w.stop();
    clock = at(1441);
    w = await boot();
    await Promise.all([call({ action: 'board' }), call({ action: 'board' })]);
    await w.tick();
    const h = w.state.dlcCareer.history.at(-1);
    assert.equal(h.wage.gross, 501.44);
    assert.equal(h.netPay, 477.44);
    assert.equal(h.dateKey, '2026-12-02');
    assert.equal(w.state.dlcCareer.fatigue.byMajor.craft, 1);
    assert.ok(JSON.stringify((await snap()).uiV2.modSlotCards).includes('保底 ¥501.44＋绩效 ¥0'));
    const rows = readLedgerV2(dataDir).filter(r => r.source === 'life_career');
    assert.deepEqual(rows.map(r => r.ownDelta).sort((a,b) => a-b), [-24, 501.44]);
    assert.ok(rows.every(r => r.allowanceDelta === 0));
    assert.equal(notices.filter(e => e.type === 'life.career_academy' && e.text.includes('完工：次品')).length, 1);
    const money = structuredClone(w.state.money);
    await w.stop();
    w = await boot();
    await w.tick();
    assert.deepEqual(w.state.money, money);
    assert.deepEqual(w.state.dlcCareer.history, [h]);
    assert.deepEqual(readLedgerV2(dataDir).filter(r => r.source === 'life_career'), rows);
    const old = normLedgerRecordV2({ id: 'old', kind: 'income', ts: T.toISOString(), source: 'life_work', purpose: 'work_smash', amount: 0 });
    assert.equal(old.ownDelta, 0);

    // 同步结算在 end_shift 事务之前执行，只读刚完成的那张工单，不重复写工资。
    w.state.vitals.energy = 100;
    assert.ok((await call(start)).ok);
    clock = new Date(w.state.dlcCareer.activeShift.baseEndsAtMs);
    const finish = await call({ action: 'end_shift', mode: 'finish' });
    assert.ok(finish.ok);
    assert.match(finish.text, /次品，保底 ¥.*未达到良品，未获绩效.*净得/);
    assert.equal((await call({ action: 'end_shift' })).ok, false);
    assert.equal(readLedgerV2(dataDir).filter(r => r.purpose === 'career_shift').length, 2);
  } finally {
    await w.stop();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('265 · 锁薪三键只有同存或全无才可结算，毕业证 -1 和零值都属于新式', () => {
  const fields = ['lockedBasePay', 'startSkill', 'startDiploma'];
  for (const mode of ['normal', 'duty']) {
    const base = ready();
    base.dlcCareer.cycleCountByMajor.craft = 4;
    assert.ok(startCareerShift(base, 'craft', 'craft-core-' + mode, T).ok);
    const full = base.dlcCareer.activeShift;
    assert.deepEqual(fields.map(key => full[key]), [520, 50, -1]);
    for (let mask = 0; mask < 8; mask++) {
      const s = structuredClone(base), c = s.dlcCareer;
      const order = c.activeShift;
      fields.forEach((key, i) => { if (!(mask & (1 << i))) delete order[key]; });
      const original = structuredClone(order);
      const partial = mask !== 0 && mask !== 7;
      if (partial) {
        const early = endCareerShift(s, 'cancel', at(30));
        assert.equal(early.ok, false, mode + ' mask=' + mask);
        assert.match(early.reason, /工单待核对/);
        assert.deepEqual(c.activeShift, original);
      }
      let rolls = 0;
      for (const time of [480, 481, 482]) settleDlcCareerAt(s, at(time), {rng: () => { rolls++; return 0.01; }});
      if (partial) {
        assert.equal(rolls, 0, mode + mask);
        assert.equal(s.payrollReview.length, 1);
        assert.deepEqual(s.payrollReview[0].order, original);
        assert.equal(c.history.length, 0);
        assert.equal(c.cycleCountByMajor.craft, 4);
        assert.equal(c.activeShift, null);
        assert.equal(s.money.ownCash, 4976);
      } else {
        assert.equal(s.payrollReview?.length ?? 0, 0);
        assert.equal(c.history.length, 1);
        assert.equal(c.history[0].cycleBonus, 200);
        assert.equal(s.money.ownCash, mask ? 5677.44 : 5588);
      }
    }
    assert.equal(careerQuoteIssue({...full, startSkill:0, startDiploma:0}), undefined);
    for (const bad of [{startSkill:-1}, {startSkill:101}, {startDiploma:-2}, {startDiploma:4}]) {
      assert.match(careerQuoteIssue({...full, ...bad}), /待核对/);
    }
    for (const value of [null, undefined]) {
      assert.match(careerQuoteIssue({...full, startSkill:value, startDiploma:value, lockedBasePay:value}), /待核对/);
    }
  }
});

test('265 · 已结基础班后发现部分锁薪字段缺失，保留历史且不另算续班', () => {
  for (const overtime of [false, true]) {
    const s = ready();
    assert.ok(startCareerShift(s, 'craft', 'craft-core-duty', T).ok);
    settleDlcCareerAt(s, at(480), { rng: () => 0.01 });
    if (overtime) assert.ok(startCareerOvertime(s, 60, at(480)).ok);
    const before = structuredClone(s.dlcCareer.history), money = s.money.ownCash;
    delete s.dlcCareer.activeShift.startSkill;
    delete s.dlcCareer.activeShift.lockedBasePay;
    const order = structuredClone(s.dlcCareer.activeShift);
    settleDlcCareerAt(s, at(540));
    assert.deepEqual(s.payrollReview[0].order, order);
    assert.deepEqual(s.dlcCareer.history, before);
    assert.equal(s.money.ownCash, money);
  }
});
