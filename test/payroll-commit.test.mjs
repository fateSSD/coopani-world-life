import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import def from '../src/index.ts';
import { careerPartTimeBoard } from '../src/dlc-career-engine.ts';
import { freshDlcCareerState, careerDayKey } from '../src/dlc-career-types.ts';
import { readLedgerV2 } from '../src/ledger.ts';
import { JOBS, jobCycleSpecOf } from '../src/jobs.ts';

const T = +new Date(2026, 11, 2, 9);
const minute = 60000;
const play = { action: 'work', job_id: 'stall' };
const start = { action: 'start_shift', major: 'craft', shiftId: 'craft-core-normal' };
const duty = { ...start, shiftId: 'craft-core-duty' };
const end = { action: 'end_shift', mode: 'finish' };
const cancel = { action: 'end_shift', mode: 'cancel' };
const wages = new Set(['life_work', 'life_career', 'life_loan_repay', 'life_maintain', 'job_cycle_bonus']);
const json = path => JSON.parse(readFileSync(path, 'utf8'));

async function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'life-pay-'));
  let dir = join(root, 'first'), w, now = T, roll = 0.01;
  const events = [], attempts = [];
  const file = name => join(dir, name);
  const disk = () => json(file('life-state.json'));
  const rows = () => readLedgerV2(dir, 1000).filter(r => wages.has(r.source));
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, store: {},
    pushEvent: async e => {
      if (['life.work_done', 'life.career_academy'].includes(e.type)) {
        attempts.push(e);
        if (f.reject) return false;
        events.push({ ...e, balance: disk().money.ownCash });
        if (f.reenter) await f.reenter();
      }
      return e;
    },
    // 本用例测旧宿主 pushEvent 拒收/重入/重开去重（不派发 onEventsSettled），省略 pushDeferred。
    drainPendingEvents: async () => [],
  };
  const boot = async () => {
    w = def.create({ dataDir: dir, botName: '验薪鱼', cfg: { ...def.defaults(), enabled: true, hubUrl: '', townUrl: '',
      updateNoticeEnabled: false, weatherMode: 'builtin', dlcCareerAcademyEnabled: true } });
    w.opts.now = () => new Date(now);
    w.opts.rnd = () => roll;
    await w.start(host);
  };
  const f = {
    events, attempts, host, rows, file, disk,
    get w() { return w; }, get s() { return w.state; },
    set at(ms) { now = ms; }, set roll(value) { roll = value; },
    call: (tool, args) => w.tools().find(x => x.name === tool).handler(args),
    job: (args = play) => f.call('life_work', args),
    career: (args = start) => f.call('life_career', args),
    board: () => f.career({ action: 'board' }),
    panel: () => w.webUi().invoke('career', 'snapshot', [{ passive: true }]),
    block: () => mkdirSync(file('life-state.json.tmp')),
    restore: () => rmdirSync(file('life-state.json.tmp')),
    lockLedger() {
      renameSync(file('life-ledger.jsonl'), file('kept'));
      mkdirSync(file('life-ledger.jsonl'));
    },
    unlockLedger() {
      rmdirSync(file('life-ledger.jsonl'));
      renameSync(file('kept'), file('life-ledger.jsonl'));
    },
    async reopen() {
      // 截取故障瞬间的盘，避免 stop 补存掩盖故障。
      const next = mkdtempSync(join(root, 'reopen-'));
      cpSync(dir, next, { recursive: true, filter: p => !p.endsWith('life-state.json.tmp') });
      await w.stop().catch(() => {});
      dir = next;
      await boot();
    },
  };
  t.after(async () => {
    try { await w?.stop(); } finally { rmSync(root, { recursive: true, force: true }); }
  });
  await boot();
  const s = w.state;
  s.job.days = 60;
  s.street = s.home.street = '南滨河路';
  Object.assign(s.money, { cash: 5555, ownCash: 5000, allowanceCash: 555 });
  for (const key of Object.keys(s.vitals)) s.vitals[key] = 100;
  s.skills.craft = 0;
  s.dlcCareer = freshDlcCareerState(T);
  s.dlcCareer.certs.craft = { level: 'senior', status: 'formal', obtainedAtMs: T - 86400000, expiresAtMs: T + 45 * 86400000, retakesLeft: 0 };
  w.persistState();
  return f;
}

function balance(f, amount) {
  for (const s of [f.s, f.disk()]) assert.deepEqual([s.money.ownCash, s.money.allowanceCash], [amount, 555]);
}
function amounts(f, expected) {
  const rows = f.rows();
  assert.deepEqual(rows.map(e => e.ownDelta).sort((a,b) => a-b), [...expected].sort((a,b) => a-b));
  assert.equal(new Set(rows.map(e => e.id)).size, expected.length);
  assert.ok(rows.every(e => e.allowanceDelta === 0));
}
for (const [title, ac, material] of [['普通', false, 25], ['学院', true, 24]]) {
  test(title + ' · 开工失败无扣费、无成功回执，同刻重试只接一次', async t => {
    const f = await fixture(t);
    const open = () => ac ? f.career() : f.job();
    f.block();
    const denied = await open();
    assert.equal(denied.ok, false);
    assert.match(denied.text, /存档/);
    assert.equal(denied.until, undefined);
    balance(f, 5000);
    amounts(f, []);
    assert.ok(!f.s.dlcCareer.activeShift && !f.s.activity);
    f.restore();
    await Promise.all([open(), open()]);
    balance(f, 5000 - material);
    amounts(f, [-material]);
  });

  test(title + ' · 完班主档写入失败不记账不通知，恢复后只提交一次', async t => {
    const f = await fixture(t);
    await (ac ? f.career() : f.job());
    const id = f.s.dlcCareer.activeShift?.shiftInstanceId;
    f.at = ac ? f.s.dlcCareer.activeShift.baseEndsAtMs : Date.parse(f.s.activity.until);
    f.block();
    await f.w.tick();
    const response = await (ac ? f.career(end) : f.call('life_status', {}));
    assert.equal(response.ok, false);
    assert.doesNotMatch(response.text, /已完工|入账 \d|净得/);
    balance(f, 5000 - material);
    amounts(f, [-material]);
    assert.ok(ac ? f.s.dlcCareer.activeShift?.shiftInstanceId === id : f.s.activity?.kind === 'work');
    assert.equal(f.s.dlcCareer.history.length, 0);
    assert.equal(f.events.length, 0);
    assert.ok(!f.s.pendingCashLedger?.length);
    await f.reopen();
    f.roll = .99;
    await Promise.all([f.board(), f.panel(), f.w.tick()]);
    const paid = f.s.money.ownCash - (5000 - material);
    if (ac) assert.deepEqual([paid, f.s.dlcCareer.history[0].id], [725, id]);
    assert.ok(paid > 0);
    balance(f, 5000 - material + paid);
    amounts(f, [-material, paid]);
    assert.deepEqual(f.events.map(e => e.balance), [f.s.money.ownCash]);
    await f.reopen();
    await f.w.tick();
    amounts(f, [-material, paid]);
    assert.equal(f.events.length, 1);
  });

  test(title + ' · 材料与工资均可晚记，重放已写入的待补队列不再追加', async t => {
    const f = await fixture(t);
    writeFileSync(f.file('life-ledger.jsonl'), '{"id":"old","amount":18,"kind":"income","ts":"old","source":"historic"}');
    f.lockLedger();
    await (ac ? f.career() : f.job());
    assert.equal(f.disk().pendingCashLedger.length, 1);
    f.at = ac ? f.s.dlcCareer.activeShift.baseEndsAtMs : Date.parse(f.s.activity.until);
    await f.panel(); // 职业页被动刷新只读，不主动推进
    balance(f, 5000 - material);
    await f.w.webUi().invoke('career', 'snapshot', []);
    const pending = f.disk().pendingCashLedger;
    const credit = f.s.money.ownCash - 5000 + material;
    assert.ok(ac ? credit === 464 : credit >= 148);
    assert.deepEqual(pending.map(x => x.ownDelta), [-material, credit]);
    const own = f.s.money.ownCash;
    assert.deepEqual(f.events.map(e => e.balance), [own]);
    f.roll = .99;
    await f.reopen();
    f.unlockLedger();
    f.block(); // 已追加，移除待补项的保存失败
    await f.w.tick();
    amounts(f, [-material, credit]);
    assert.deepEqual(f.disk().pendingCashLedger, pending);
    await f.reopen();
    await Promise.all([f.board(), f.w.tick(), f.panel()]);
    balance(f, own);
    amounts(f, [-material, credit]);
    assert.deepEqual(f.rows().map(r => r.id).sort(), pending.map(r => r.id).sort());
    assert.ok(!f.disk().pendingCashLedger?.length);
    assert.equal(f.events.length, 1);
    assert.match(readFileSync(f.file('life-ledger.jsonl'), 'utf8'), /^\{"id":"old".*"historic"\}\n/);
  });
}

test('同一工单到点主动结束重入与后台推进，只有一次完工回执与入账', async t => {
  const f = await fixture(t);
  await f.career();
  f.at = f.s.dlcCareer.activeShift.baseEndsAtMs;
  const results = await Promise.all([f.career(end), f.career(end), f.board(), f.w.tick()]);
  assert.equal(results.slice(0,2).filter(v => v.ok && v.text.includes('已完工')).length, 1);
  assert.equal(f.events.length, 1);
  balance(f, 5440);
  amounts(f, [-24, 464]);
  f.roll = .99;
  await f.reopen();
  assert.equal((await f.career(end)).ok, false);
  assert.equal(f.disk().dlcCareer.history.length, 1);
  amounts(f, [-24, 464]);
  assert.equal(f.events.length, 1);
});

test('拒收、重启、接收时重入查询、重复确认不重领，不重复投递已确认事件', async t => {
  const f = await fixture(t);
  await f.career();
  f.at = f.s.dlcCareer.activeShift.baseEndsAtMs;
  f.reject = true;
  await f.board();
  assert.equal(f.events.length, 0);
  const key = f.attempts[0].senderKey;
  assert.equal(f.disk().pendingNotices.filter(n => n.id === key).length, 1);
  f.host.pushDeferred = function (_event, _options) {};
  await f.reopen();
  f.reject = false;
  let reentry;
  f.reenter = () => (reentry = f.board());
  await f.w.tick();
  await reentry;
  assert.equal(f.events.length, 1);
  const [event] = f.events;
  assert.equal(event.senderKey, key);
  f.w.onEventsSettled([event], 'discarded');
  await f.board();
  await reentry;
  assert.deepEqual(f.events.map(e => e.senderKey), [key, key]);
  f.w.onEventsSettled(f.events, 'delivered');
  f.w.onEventsSettled(f.events, 'delivered');
  await f.reopen();
  await f.board();
  assert.equal(f.events.length, 2);
  balance(f, 5440);
  amounts(f, [-24, 464]);
});

test('值守周期奖与续班独立，续班主档失败、到点主动结束、迟记和重启', async t => {
  const f = await fixture(t);
  f.s.dlcCareer.cycleCountByMajor.craft = 4;
  assert.ok((await f.career(duty)).ok);
  f.at = f.s.dlcCareer.activeShift.baseEndsAtMs;
  await f.w.tick();
  assert.equal(f.s.dlcCareer.activeShift.phase, 'duty_break');
  assert.equal(f.disk().dlcCareer.history[0].cycleBonus, 200);
  balance(f, 5640);
  amounts(f, [-24, 664]);
  f.s.vitals.energy = 100;
  assert.ok((await f.career({ action: 'overtime', minutes: 60 })).ok);
  f.at = f.s.dlcCareer.activeShift.overtimeEndsAtMs;
  const messages = f.events.length;
  f.block();
  assert.equal((await f.career(end)).errorCode, 'SAVE_FAILED');
  balance(f, 5640);
  assert.equal(f.s.dlcCareer.history[0].overtimePay, 0);
  assert.equal(f.events.length, messages);
  f.restore();
  f.lockLedger();
  const result = await f.career(end);
  assert.ok(result.ok);
  assert.match(result.text, /续班 ¥81\.25/);
  balance(f, 5721.25);
  assert.equal(f.disk().pendingCashLedger[0].purpose, 'career_overtime');
  f.unlockLedger();
  await f.reopen();
  await f.w.tick();
  amounts(f, [-24, 664, 81.25]);
  assert.equal(f.events.length, messages + 1);
  assert.equal(f.s.dlcCareer.history.length, 1);
  assert.equal(f.s.dlcCareer.history[0].netPay, 721.25);
});

for (const ac of [true, false]) {
  test((ac ? '学院' : '普通') + ' · 误接退料，完全同刻同额重接不吞账，早退仅按进度', async t => {
    const f = await fixture(t);
    const open = () => ac ? f.career() : f.job();
    const close = () => ac ? f.career(cancel) : f.call('life_act', { kind: 'cancel' });
    const cost = ac ? 24 : 25;
    await open();
    f.block();
    assert.equal((await close()).errorCode, 'SAVE_FAILED');
    balance(f, 5000 - cost);
    amounts(f, [-cost]);
    f.restore();
    await close();
    balance(f, 5000);
    await open();
    amounts(f, [-cost, cost, -cost]);
    assert.equal(new Set(f.rows().map(x => x.ts)).size, 1);
    f.at = T + 30 * minute;
    const earned = ac ? 4.88 : Math.round(f.s.activity.workPay * 30 / f.s.activity.minutes * .6);
    f.lockLedger();
    await close();
    balance(f, 5000 - cost + earned);
    assert.equal(f.disk().pendingCashLedger[0].ownDelta, earned);
    f.unlockLedger();
    await f.reopen();
    await close();
    amounts(f, [-cost, cost, -cost, earned]);
    assert.equal(f.events.length, 0);
  });
}

test('车主保养费、第五班奖金与工资同存，同刻复查重启不再扣付', async t => {
  const f = await fixture(t);
  const s = f.s;
  s.gear = ['car_sedan'];
  s.job.certs = ['驾照'];
  s.equipUsage = { car_sedan: 7 };
  s.skills.driving = 13;
  const cycle = jobCycleSpecOf(JOBS.find(j => j.id === 'driver'));
  s.jobCycleProgress = { [cycle.groupKey]: { shiftsDone: 4, startedAtMs: T, expiresAtMs: T + 1440 * minute } };
  await f.job({ ...play, job_id: 'driver' });
  f.at = Date.parse(s.activity.until);
  f.block();
  await f.w.tick();
  amounts(f, [-45]);
  assert.equal(f.s.equipUsage.car_sedan, 7);
  assert.equal(f.s.jobCycleProgress[cycle.groupKey].shiftsDone, 4);
  f.restore();
  f.lockLedger();
  await f.board();
  const pay = f.disk().pendingCashLedger.find(x => x.source === 'life_work').ownDelta;
  assert.ok(pay > 0);
  balance(f, 5000 - 45 - 90 + 240 + pay);
  f.unlockLedger();
  await f.reopen();
  await f.w.tick();
  amounts(f, [-45, -90, 240, pay]);
  assert.equal(f.s.job.days, 61);
  assert.equal(f.events.length, 1);
});

test('普通岗成功产物与出工天数同存，失败查询、同程恢复和重开不重发', async t => {
  const f = await fixture(t);
  await f.job();
  t.mock.method(Math, 'random', () => .99);
  f.at = Date.parse(f.s.activity.until);
  f.block();
  assert.equal((await f.job({ action: 'list' })).errorCode, 'SAVE_FAILED');
  assert.equal(f.s.workOutputs?.length ?? 0, 0);
  assert.equal(f.s.job.days, 60);
  f.restore();
  await Promise.all([f.job({ action: 'list' }), f.w.tick(), f.board()]);
  assert.equal(f.s.workOutputs.length, 1);
  const item = f.disk().workOutputs[0];
  assert.equal(item.jobId, 'stall');
  await f.reopen();
  await f.w.tick();
  assert.deepEqual(f.s.workOutputs, [item]);
  assert.equal(f.s.job.days, 61);
  assert.equal(f.events.length, 1);
  amounts(f, [-25, 222]);
});

test('隔夜兼职按开工日记，写入失败重开不重算已付工钱', async t => {
  const f = await fixture(t);
  const late = T + (14 * 60 + 50) * minute;
  f.at = late;
  f.s.updatedAt = new Date(late).toISOString();
  const offer = careerPartTimeBoard(careerDayKey(late))[0];
  assert.ok((await f.career({ action: 'part_time', offerId: offer.id })).ok);
  f.at = f.s.dlcCareer.partTime.activeOffer.endsAtMs + minute;
  f.block();
  await f.w.tick();
  assert.ok(f.s.dlcCareer.partTime.activeOffer);
  amounts(f, []);
  assert.equal(f.events.length, 0);
  await f.reopen();
  await f.board();
  assert.equal(f.s.dlcCareer.partTime.activeOffer, null);
  assert.equal(f.s.dlcCareer.partTime.dateKey, careerDayKey(late));
  amounts(f, [offer.pay]);
  const paid = f.disk().money.ownCash;
  await f.reopen();
  await f.w.tick();
  assert.equal(f.s.money.ownCash, paid);
  amounts(f, [offer.pay]);
  assert.equal(f.events.length, 1);
});

test('已有同键异义流水保持原样并隔离冲突，后续新单仍可入账', async t => {
  const f = await fixture(t);
  await f.career();
  f.at = f.s.dlcCareer.activeShift.baseEndsAtMs;
  f.lockLedger();
  await f.board();
  const [pending] = f.disk().pendingCashLedger;
  f.unlockLedger();
  const historic = { ...pending, note: '历史旧单，不得覆盖', amount: 18, ownDelta: 18 };
  const ledger = f.file('life-ledger.jsonl');
  const prior = readFileSync(ledger, 'utf8') + JSON.stringify(historic) + '\n';
  writeFileSync(ledger, prior);
  await f.reopen();
  const offer = careerPartTimeBoard(careerDayKey(T))[0];
  assert.ok((await f.career({ action: 'part_time', offerId: offer.id })).ok);
  f.at = f.s.dlcCareer.partTime.activeOffer.endsAtMs;
  await f.w.tick();
  await f.reopen();
  amounts(f, [-24, 18, offer.pay]);
  assert.ok(readFileSync(ledger, 'utf8').startsWith(prior));
  assert.ok(readFileSync(f.file('life-ledger.jsonl'), 'utf8').startsWith(prior));
  assert.deepEqual(f.disk().pendingCashLedger, [pending]);
  balance(f, 5440 + offer.pay);
});

test('已提交值守班提前结束续班时保存失败不吞工钱，恢复时只结实际时长', async t => {
  const f = await fixture(t);
  await f.career(duty);
  const due = f.s.dlcCareer.activeShift.baseEndsAtMs;
  f.at = due;
  await f.board();
  f.s.vitals.energy = 100;
  await f.career({ action: 'overtime', minutes: 60 });
  f.at = due + 30 * minute;
  f.block();
  const denied = await f.career(end);
  assert.equal(denied.errorCode, 'SAVE_FAILED');
  assert.doesNotMatch(denied.text, /收工|工钱/);
  balance(f, 5440);
  amounts(f, [-24, 464]);
  assert.equal(f.s.dlcCareer.activeShift.phase, 'overtime');
  await f.reopen();
  assert.ok((await f.career(end)).ok);
  await f.reopen();
  assert.equal((await f.career(end)).ok, false);
  balance(f, 5480.63);
  amounts(f, [-24, 464, 40.63]);
  assert.equal(f.s.dlcCareer.history[0].overtimePay, 40.63);
});
