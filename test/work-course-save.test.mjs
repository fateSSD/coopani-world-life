import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import def from '../src/index.ts';
import { applySwitchJob, applyWork, normalize } from '../src/state.ts';
import { freshDlcCareerState } from '../src/dlc-career-types.ts';
import { readLedgerV2 } from '../src/ledger.ts';
import { JOBS, evaluateJobEligibility } from '../src/jobs.ts';

const T = +new Date(2026, 11, 2, 9);
const minute = 60000;
const enroll = { kind: 'enroll', action: 'enroll', course_id: 'course_cooking_basic' };
const attend = { kind: 'attend', course_id: 'course_cooking_basic' };
const list = { kind: 'enroll', action: 'list' };
const play = { action: 'work', job_id: 'stall' };
const start = { action: 'start_shift', major: 'craft', shiftId: 'craft-core-normal' };
const wages = new Set(['life_course_enroll', 'life_work', 'life_career', 'life_loan_repay', 'life_maintain', 'job_cycle_bonus']);
const json = path => JSON.parse(readFileSync(path, 'utf8'));

async function fixture(t, initial = T) {
  const root = mkdtempSync(join(tmpdir(), 'life-combined-'));
  let dir = join(root, 'first'), w, now = initial, roll = 0.01;
  const events = [], attempts = [];
  const file = name => join(dir, name);
  const disk = () => json(file('life-state.json'));
  const rows = () => readLedgerV2(dir, 1000).filter(r => wages.has(r.source));
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, store: {},
    pushEvent: async e => {
      if (['life.course_done', 'life.work_done', 'life.career_academy'].includes(e.type)) {
        attempts.push(e);
        if (f.reject) return false;
        events.push({ ...e, balance: disk().money.ownCash });
        if (f.reenter) await f.reenter();
      }
      return e;
    },
    pushDeferred(_event, _options) {}, drainPendingEvents: async () => [],
  };
  const boot = async () => {
    // 新档的租金锚点和旧档活动归一都在构造时读取时钟，必须与后续 tick 同刻。
    const NativeDate = Date;
    globalThis.Date = class extends NativeDate {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return now; }
    };
    try {
      w = def.create({ dataDir: dir, botName: '验薪鱼', cfg: { ...def.defaults(), enabled: true, hubUrl: '', townUrl: '',
        updateNoticeEnabled: false, weatherMode: 'builtin', dlcCareerAcademyEnabled: true } });
    } finally { globalThis.Date = NativeDate; }
    w.opts.now = () => new Date(now);
    w.opts.rnd = () => roll;
    await w.start(host);
  };
  const f = {
    events, attempts, host, rows, file, disk,
    growth: args => f.call('life_growth', args),
    probe: () => w.webUi().invoke('career', 'snapshot', [{ passive: true, workOnly: true }]),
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

test('缺装备旧档：原值及归一后列表、换岗和开工遵循相同装备门禁与租金', async t => {
  const f = await fixture(t);
  for (const id of ['arts_singer_2', 'driver', 'garden_trimmer']) {
    const job = JOBS.find(j => j.id === id);
    const raw = f.disk();
    raw.job.certs = job.cert ? [job.cert] : [];
    delete raw.gear;
    const now = new Date(T);
    for (const s of [raw, normalize(structuredClone(raw), now)]) {
      const view = evaluateJobEligibility(s, { phase: 'home' }, job, T);
      const sw = applySwitchJob(s, id, now);
      const work = applyWork(s, id, now);
      assert.deepEqual([view.eligible, sw.ok, work.ok], Array(3).fill(id !== 'garden_trimmer'));
      assert.equal(view.sharedRental?.fee, id === 'arts_singer_2' ? 20 : undefined);
      assert.equal(sw.quote?.dailyPay, work.quote?.dailyPay);
      assert.equal(sw.quote?.sharedRental?.fee, view.sharedRental?.fee);
    }
  }
});

test('司机三处报价与实收：换岗不扣钱，开工锁定街道前，完班分档后计算街道', async t => {
  const f = await fixture(t);
  f.s.job.certs = ['驾照'];
  f.s.gear = ['car_sedan'];
  f.s.street = f.s.home.street = '张掖路';
  f.s.skills.driving = 0;
  f.w.town = { ...f.w.town, buffs: { driving_pay_mult: 1.13 } };
  const drive = action => f.job({ action, job_id: 'driver' });
  const listing = (await drive('list')).text;
  assert.match(listing, /基础日薪 295 元.*达标日薪 432 元.*净 387 元/);
  f.block();
  assert.match((await drive('switch')).text, /未提交/);
  assert.notEqual(f.s.job.id, 'driver');
  f.restore();
  const sw = (await drive('switch')).text;
  balance(f, 5000);
  const open = (await drive('work')).text;
  for (const receipt of [sw, open]) {
    for (const part of ['基础日薪 295 元', receipt === sw ? '街道前 393 元' : '街道前预计标准工钱 393 元', '街道倍率 ×1.1', '预计标准工钱 432 元', '垫资 45 元', '按标准预计净得 387 元', '完班保底 ¥346＋达标绩效 ¥86']) assert.ok(receipt.includes(part), receipt);
  }
  assert.equal(f.disk().activity.workPay, 393);
  f.at = Date.parse(f.s.activity.until);
  f.roll = .99;
  t.mock.method(Math, 'random', () => .99);
  await f.w.tick();
  balance(f, 5474);
  amounts(f, [-45, 519]);
  t.diagnostic(JSON.stringify({ listing, sw, open, ledger: f.rows() }));
});

for (const ac of [false, true]) {
  test((ac ? '学院' : '普通岗') + ' · 同时明确报名和开工各付一笔，只有报名不能视作出席', async t => {
    const f = await fixture(t);
    const original = await f.probe();
    assert.deepEqual(Object.keys(original).sort(), [
      'activity', 'asleep', 'careerActivity', 'isSleeping',
      'snapshotAtMs', 'travelWorkout', 'workKey', 'workOnly',
      'workoutCooldownMinutes', 'workoutCooldownUntil',
    ]);
    assert.equal(original.workKey, (await f.panel()).workKey);
    const results = await Promise.all([f.growth(enroll), ac ? f.career() : f.job()]);
    const material = ac ? 24 : 25;
    assert.match(results[0].text, /报好了/);
    assert.ok(ac ? f.s.dlcCareer.activeShift : f.s.activity?.kind === 'work');
    const begun = await f.probe();
    assert.notEqual(begun.workKey, original.workKey);
    assert.equal(begun.workKey, (await f.panel()).workKey);
    assert.doesNotMatch((await f.growth(attend)).text, /已经开始上/);
    assert.equal(f.disk().knowledgeSystem.activeCourses[0].sessionsLeft, 3);
    balance(f, 5000 - 130 - material);
    amounts(f, [-130, -material]);
    f.at = ac ? f.s.dlcCareer.activeShift.baseEndsAtMs : Date.parse(f.s.activity.until);
    const due = await f.probe();
    assert.equal(due.workOnly, true);
    assert.equal(f.events.length, 0);
    balance(f, 5000 - 130 - material);
    await f.w.tick();
    assert.notEqual(begun.workKey, (await f.probe()).workKey);
    assert.equal(f.events.length, 1);
    assert.equal(f.disk().knowledgeSystem.activeCourses[0].sessionsLeft, 3);
    t.diagnostic(JSON.stringify({ results, rows: f.rows(), events: f.events }));
  });

  test((ac ? '学院' : '普通岗') + ' · 已上课不出工，首次结课写失败后重启，再接班只扣一次', async t => {
    const f = await fixture(t);
    await f.growth(enroll);
    await f.growth(attend);
    await (ac ? f.career() : f.job());
    assert.ok(f.s.activity.courseAttend);
    assert.equal(f.s.dlcCareer.activeShift, null);
    amounts(f, [-130]);
    f.at = Date.parse(f.s.activity.until);
    f.block();
    const response = await f.growth(list);
    assert.match(response.text, /结课待保存/);
    assert.equal(f.events.length, 0);
    assert.equal(f.disk().knowledgeSystem.activeCourses[0].sessionsLeft, 3);
    assert.equal(f.s.knowledgeSystem.activeCourses[0].sessionsLeft, 3);
    await f.reopen();
    await Promise.all([f.growth(list), f.w.tick(), f.growth(list)]);
    assert.equal(f.disk().knowledgeSystem.activeCourses[0].sessionsLeft, 2);
    assert.equal(f.events.length, 1);
    assert.equal(f.events[0].type, 'life.course_done');
    f.w.onEventsSettled(f.events, 'delivered');
    await (ac ? f.career() : f.job());
    amounts(f, [-130, ac ? -24 : -25]);
    assert.equal(f.disk().knowledgeSystem.activeCourses[0].sessionsLeft, 2);
  });
}

test('旧档两个任务同日到点，跨日故障、迟记、拒收和重复确认不吞账不重发', async t => {
  const f = await fixture(t);
  // 只在合成旧档合并两份真实在途记录，正常工具不能同时开课和上班。
  const other = await fixture(t);
  await other.growth(enroll);
  await other.growth(attend);
  await f.growth(enroll);
  await f.career();
  f.s.activity = structuredClone(other.s.activity);
  f.s.knowledgeSystem = structuredClone(other.s.knowledgeSystem);
  f.w.persistState();
  const initial = f.disk();
  f.at = T + 24 * 60 * minute;
  f.block();
  const failure = await f.growth(list);
  assert.match(failure.text, /待保存/);
  for (const s of [f.s, f.disk()]) {
    assert.ok(s.activity.courseAttend && s.dlcCareer.activeShift);
    assert.equal(s.dlcCareer.history.length, 0);
    assert.equal(s.knowledgeSystem.activeCourses[0].sessionsLeft, 3);
  }
  assert.equal(f.attempts.length, 0);
  amounts(f, [-130, -24]);
  balance(f, 4846);
  await f.reopen();
  f.lockLedger();
  f.reject = true;
  await Promise.all([f.w.tick(), f.growth(list), f.board()]);
  const saved = f.disk();
  const notes = saved.pendingNotices.filter(n => ['life.course_done', 'life.career_academy'].includes(n.type));
  assert.deepEqual(notes.map(n => n.type).sort(), ['life.career_academy', 'life.course_done']);
  assert.equal(saved.knowledgeSystem.activeCourses[0].sessionsLeft, 2);
  assert.equal(saved.dlcCareer.history.length, 1);
  assert.equal(saved.dlcCareer.history[0].id, initial.dlcCareer.activeShift.shiftInstanceId);
  assert.equal(saved.pendingCashLedger.filter(r => r.source === 'life_career').length, 1);
  const credit = saved.pendingCashLedger.find(r => r.source === 'life_career').amount;
  assert.equal(credit, 464);
  assert.equal(f.events.length, 0);
  f.unlockLedger();
  f.roll = .99;
  await f.reopen();
  f.reject = false;
  let reentry;
  f.reenter = () => (reentry = f.board());
  await f.w.tick();
  await reentry;
  amounts(f, [-130, -24, 464]);
  assert.deepEqual(f.events.map(e => e.senderKey).sort(), notes.map(n => n.id).sort());
  f.w.onEventsSettled(f.events, 'delivered');
  f.w.onEventsSettled(f.events, 'delivered');
  await f.reopen();
  await Promise.all([f.w.tick(), f.growth(list), f.board()]);
  amounts(f, [-130, -24, 464]);
  assert.equal(f.events.length, 2);
  assert.equal(f.disk().dlcCareer.history.length, 1);
  assert.equal(f.disk().knowledgeSystem.activeCourses[0].sessionsLeft, 2);
  assert.equal(f.disk().money.ownCash, saved.money.ownCash);
  assert.equal(f.disk().pendingNotices.filter(n => notes.some(x => x.id === n.id)).length, 0);
  t.diagnostic(JSON.stringify({ failure, notes, credit, events: f.events, rows: f.rows() }));
});

for (const ac of [false, true]) {
  test((ac ? '学院' : '普通岗') + ' · 并发时先开工，事后不再报名，余款不足不动零花', async t => {
    const material = ac ? 24 : 25;
    for (const funds of [130 + material, 129 + material]) {
      const f = await fixture(t);
      Object.assign(f.s.money, { ownCash: funds, cash: funds + 555 });
      f.w.persistState();
      const [, res] = await Promise.all([ac ? f.career() : f.job(), f.growth(enroll)]);
      assert.ok(ac ? f.s.dlcCareer.activeShift : f.s.activity?.kind === 'work');
      if (funds === 130 + material) {
        assert.match(res.text, /报好了/);
        balance(f, 0);
        amounts(f, [-material, -130]);
      } else {
        assert.doesNotMatch(res.text, /报好了/);
        balance(f, 129);
        amounts(f, [-material]);
      }
      const late = await f.growth({ ...enroll, course_id: 'course_general_basic' });
      assert.doesNotMatch(late.text, /报好了/);
      assert.doesNotMatch((await f.growth(attend)).text, /已经开始上/);
    }
  });
}

test('课程回执延迟到达，丢弃后沿用原键，确认后跨日、重入、重启不重送', async t => {
  const f = await fixture(t);
  await f.growth(enroll);
  await f.growth(attend);
  const due = Date.parse(f.s.activity.until);
  f.at = due + minute;
  await f.growth(list);
  await Promise.all([f.w.tick(), f.board(), f.growth(list)]);
  assert.equal(f.events.length, 1);
  const [first] = f.events;
  assert.equal(first.type, 'life.course_done');
  assert.equal(f.disk().pendingNotices.filter(n => n.id === first.senderKey).length, 1);
  f.w.onEventsSettled([first], 'discarded');
  f.at = due + 1440 * minute;
  await f.reopen();
  await f.w.tick();
  assert.deepEqual(f.events.map(e => e.senderKey), [first.senderKey, first.senderKey]);
  f.w.onEventsSettled([f.events[1]], 'delivered');
  await f.reopen();
  await f.w.tick();
  assert.equal(f.events.length, 2);
  assert.equal(f.disk().knowledgeSystem.activeCourses[0].sessionsLeft, 2);
  amounts(f, [-130]);
});

const rents = f => readLedgerV2(f.file('.'), 1000).filter(r => r.source === 'life_rent');
const night = +new Date(2026, 11, 31, 23, 30);

for (const fault of ['passive', 'query', 'both', 'state', 'ledger', 'late', 'idle']) {
  test('跨月课表 · ' + fault + ' 仅到点推进，房租与结课同存且保留钱包来源', async t => {
    const f = await fixture(t, night);
    Object.assign(f.s.money, { ownCash: 2000, allowanceCash: 900, cash: 2900 });
    f.w.persistState();
    const refresh = () => f.w.webUi().invoke('growth', 'snapshot', [{ passive: true, courseOnly: true }]);
    const ask = () => f.growth(list);
    if (fault === 'idle') {
      f.at = night + 60 * minute;
      await Promise.all([refresh(), refresh()]);
      assert.equal(f.disk().money.allowanceCash, 900);
      assert.equal(rents(f).length, 0);
      return;
    }
    await f.growth(enroll);
    await f.growth(attend);
    const due = Date.parse(f.s.activity.until);
    assert.equal(due, night + 60 * minute);
    f.at = due - 1000;
    const pre = readFileSync(f.file('life-state.json'), 'utf8');
    await Promise.all([refresh(), refresh()]);
    assert.equal(readFileSync(f.file('life-state.json'), 'utf8'), pre);
    assert.equal(f.disk().money.allowanceCash, 900);
    f.at = due;
    if (fault === 'state' || fault === 'late') {
      f.block();
      for (let n = 0; n < 2; n++) {
        const [snap, res] = await Promise.all([refresh(), ask()]);
        assert.match(snap.courseSavePending, /待保存/);
        assert.match(res.text, /待保存/);
        for (const s of [f.s, f.disk()]) {
          assert.equal(s.money.allowanceCash, 900);
          assert.equal(s.knowledgeSystem.activeCourses[0].sessionsLeft, 3);
          assert.equal(s.knowledgeSystem.unspentPoints, 0);
        }
        assert.equal(rents(f).length + f.events.length, 0);
      }
      f.restore();
      if (fault === 'late') f.at = due + 1440 * minute;
    }
    if (fault === 'ledger') f.lockLedger();
    if (fault === 'passive') await refresh();
    else if (fault === 'query') await ask();
    else await Promise.all([refresh(), ask(), refresh(), f.w.tick()]);
    const paid = fault === 'late' ? 30 : 15;
    const pending = f.disk().pendingCashLedger?.find(r => r.source === 'life_rent');
    if (fault === 'ledger') {
      assert.equal(pending.allowanceDelta, -paid);
      assert.equal(pending.ownDelta, 0);
      f.unlockLedger();
    }
    for (let n = 0; n < 3; n++) {
      if (n) await f.reopen();
      await Promise.all([refresh(), ask(), f.w.tick()]);
      const saved = f.disk();
      assert.deepEqual([saved.money.ownCash, saved.money.allowanceCash], [1870, 900 - paid]);
      assert.equal(saved.knowledgeSystem.activeCourses[0].sessionsLeft, 2);
      assert.equal(saved.knowledgeSystem.unspentPoints, 1);
      assert.equal(f.events.filter(e => e.type === 'life.course_done').length, 1);
      f.w.onEventsSettled(f.events, 'delivered');
      amounts(f, [-130]);
      assert.deepEqual(rents(f).map(r => [r.ownDelta, r.allowanceDelta]), [[0, -paid]]);
      if (pending) assert.equal(rents(f)[0].id, pending.id);
      assert.ok(!saved.pendingCashLedger?.length);
    }
    t.diagnostic(JSON.stringify({ fault, due, pending, rent: rents(f), money: f.disk().money, notices: f.events }));
  });
}

test('无工资日跨日扣租：单日、追补上限、部分余额、免租和零余额，主档失败无幽灵流水', async t => {
  for (const [days, own, allow, monthly, ownPaid, allowPaid] of [
    [1, 5000, 0, 450, 15, 0], [2, 5000, 10, 450, 20, 10],
    [9, 5000, 0, 450, 105, 0], [1, 6, 2, 450, 6, 2],
    [1, 0, 0, 450, 0, 0], [1, 5000, 0, 0, 0, 0],
  ]) {
    const f = await fixture(t, night);
    Object.assign(f.s.money, { ownCash: own, allowanceCash: allow, cash: own + allow });
    f.s.home.monthly = monthly;
    f.w.persistState();
    f.at = night + days * 1440 * minute;
    if (ownPaid + allowPaid) {
      f.block();
      await f.w.tick();
      assert.equal(f.s.money.ownCash, own);
      assert.equal(f.disk().money.allowanceCash, allow);
      assert.equal(rents(f).length, 0);
      f.restore();
    }
    await f.w.tick();
    await f.w.tick();
    const r = rents(f);
    assert.equal(r.length, (ownPaid + allowPaid) ? 1 : 0);
    if (r.length) assert.deepEqual([r[0].ownDelta || 0, r[0].allowanceDelta || 0], [-ownPaid || 0, -allowPaid || 0]);
    assert.equal(f.disk().money.ownCash, own - ownPaid);
    assert.equal(f.disk().money.allowanceCash, allow - allowPaid);
    t.diagnostic(JSON.stringify({ days, own, allow, monthly, rent: r, final: f.disk().money }));
  }
});

for (const [kind, job, field, cost] of [
  ['career', '', 'townPayMultSnapshot', 24],
  ['career', '', 'materialPaid', 24],
  ['career', '', 'equippedToolIds', 24],
  ['career', '', 'lockedBasePay', 24],
  ['work', 'stall', 'workPay', 25],
  ['work', 'stall', 'workMaterialPaid', 25],
  ['work', 'arts_singer_2', 'workSharedRental', 14],
]) test('旧单缺 ' + field + ' 时保持原单，失败可重试，交给核对后不阻塞其他业务', async t => {
  const f = await fixture(t);
  const academy = kind === 'career';
  if (academy) await f.career();
  else await f.job({ action: 'work', job_id: job });
  const active = s => academy ? s.dlcCareer.activeShift : s.activity;
  const order = active(f.s);
  assert.ok(field in order);
  delete order[field];
  f.w.persistState();
  const bad = active(f.disk());
  f.at = academy ? order.baseEndsAtMs : Date.parse(order.until);
  f.block();
  assert.match((await f.growth(list)).text, /待保存/);
  for (const s of [f.s, f.disk()]) {
    assert.equal(s.payrollReview?.length ?? 0, 0);
    assert.ok(active(s));
    assert.equal(s.dlcCareer.history.length, 0);
  }
  await f.reopen();
  for (let i = 0; i < 3; i++) {
    await f.w.tick();
    const r = academy ? await f.career({ action: 'end_shift', mode: 'finish' })
      : await f.job({ action: 'list', job_id: job });
    assert.match(r.text, /工单待核对/);
    assert.doesNotMatch(r.text, /NaN|已到账|已发薪/);
    assert.match((await f.panel()).job.payrollWarning, /待核对/);
    const d = f.disk();
    assert.ok(!active(d));
    assert.equal(d.payrollReview.length, 1);
    assert.equal(d.payrollReview[0].kind, kind);
    for (const [k, v] of Object.entries(bad)) assert.deepEqual(d.payrollReview[0].order[k], v, k);
    assert.equal(d.dlcCareer.history.length, 0);
    assert.equal(f.attempts.length, 0);
    balance(f, 5000 - cost);
    amounts(f, [-cost]);
    if (i < 2) await f.reopen();
  }
  await f.growth(enroll);
  await f.growth(attend);
  assert.ok(f.disk().activity.courseAttend);
  amounts(f, [-cost, -130]);
});

for (const mode of ['normal', 'duty']) test('只余毕业证字段的' + mode + '工单，保存失败后两次重开只待核一次', async t => {
  const f = await fixture(t);
  f.s.skills.craft = 50;
  f.s.dlcCareer.cycleCountByMajor.craft = 4;
  await f.career({ ...start, shiftId:'craft-core-' + mode });
  const shift = f.s.dlcCareer.activeShift;
  assert.deepEqual([shift.lockedBasePay, shift.startSkill, shift.startDiploma], [520, 50, -1]);
  delete shift.startSkill;
  delete shift.lockedBasePay;
  f.w.persistState();
  const order = f.disk().dlcCareer.activeShift;
  f.at = order.baseEndsAtMs - 1000;
  await f.reopen();
  assert.match((await f.board()).text, /工单待核对/);
  f.at = order.baseEndsAtMs;
  f.block();
  assert.match((await f.growth(list)).text, /待保存/);
  assert.deepEqual(f.disk().dlcCareer.activeShift, order);
  amounts(f, [-24]);
  for (const roll of [0.01, 0.99]) {
    f.roll = roll;
    await f.reopen();
    await f.w.tick();
    assert.match((await f.board()).text, /工单待核对/);
    const d = f.disk();
    assert.equal(d.payrollReview.length, 1);
    assert.deepEqual(d.payrollReview[0].order, order);
    assert.equal(d.dlcCareer.activeShift, null);
    assert.equal(d.dlcCareer.history.length, 0);
    assert.equal(d.dlcCareer.cycleCountByMajor.craft, 4);
    assert.equal(f.attempts.length, 0);
    balance(f, 4976);
    amounts(f, [-24]);
  }
});

// 同毫秒的两次明确消费是两笔；故障重放的同一笔只有一个身份。
async function specialtyFixture(t, own = 2000) {
  const f = await fixture(t);
  Object.assign(f.s.money, { ownCash: own, allowanceCash: 900, cash: own + 900 });
  f.w.persistState();
  const pick = { action: 'buy_specialty', stall_id: 'lz_sanpaotai' };
  const buy = () => f.call('life_buy', pick);
  const list = () => f.call('life_buy', { action: 'buy_specialty' });
  const rows = () => readLedgerV2(f.w.opts.dataDir, 1000).filter(r => r.source === 'life_specialty');
  const check = (count, paid = count) => {
    for (const s of [f.s, f.disk()]) {
      assert.deepEqual([s.money.ownCash, s.money.allowanceCash], [own - count * 22, 900]);
      assert.equal(s.specialties.reduce((n, r) => n + r.charges, 0), count);
    }
    assert.deepEqual(rows().map(x => x.ownDelta), Array(paid).fill(-22));
    assert.equal(new Set(rows().map(x => x.id)).size, paid);
    assert.ok(rows().every(x => x.allowanceDelta === 0 && x.account === 'own'));
  };
  return { f, buy, list, check, rows };
}

test('特产各买各记，同毫秒串行、并行和相隔一毫秒，空查无消费', async t => {
  for (const mode of ['same', 'parallel', 'later']) {
    const { f, buy, list, check } = await specialtyFixture(t);
    await list(); check(0);
    if (mode === 'parallel') {
      // 注册入口原有的 purchaseBusy 拒绝重入；同轮 Core 等上一条返回再发下一条。
      const replies = await Promise.all([buy(), buy()]);
      assert.equal(replies.filter(r => r.text.includes('上一笔购买尚未完成')).length, 1);
      assert.equal(replies.filter(r => r.text.includes('买下了')).length, 1);
      check(1);
      await buy();
    } else {
      await buy(); check(1);
      if (mode === 'later') f.at = T + 1;
      await buy();
    }
    check(2);
    await f.reopen(); await list(); check(2);
  }
});

test('特产钱只够一份，不借用零花，失败与空查不留待补', async t => {
  const { f, buy, list, check } = await specialtyFixture(t, 22);
  await buy();
  assert.match((await buy()).text, /自有资金/);
  await list(); check(1);
  assert.ok(!f.disk().pendingCashLedger?.length);
});

test('特产主档故障不留假流水、不丢货款，恢复后重试一次', async t => {
  const { f, buy, check } = await specialtyFixture(t);
  f.block();
  try {
    assert.match((await buy()).text, /未扣款/);
    check(0);
    assert.ok(!f.s.pendingCashLedger?.length);
  } finally { f.restore(); }
  await f.reopen(); check(0);
  await buy(); check(1);
});

test('特产两行随主档待补，首行实际已写时重开按原键去重，再重开仍只两笔', async t => {
  const { f, buy, rows, list, check } = await specialtyFixture(t);
  const ledger = f.file('life-ledger.jsonl');
  mkdirSync(ledger);
  let pending;
  try {
    for (let n = 1; n <= 2; n++) {
      assert.match((await buy()).text, /待补/);
      check(n, 0);
    }
    pending = f.disk().pendingCashLedger;
    assert.equal(pending.length, 2);
    assert.notEqual(pending[0].id, pending[1].id);
  } finally { rmdirSync(ledger); }
  writeFileSync(ledger, JSON.stringify(pending[0]) + '\n');
  for (let n = 0; n < 2; n++) {
    await f.reopen(); await list(); check(2);
    assert.deepEqual(rows().map(r => r.id), pending.map(r => r.id));
    assert.ok(!f.disk().pendingCashLedger?.length);
  }
});
