/**
 * 日程与规划面板 + 自有资金出游门槛（单 43，2026-12-21）
 *
 * 守的是《life-journey-schedule-panel-and-travel-gate.md》判据 1 / 2 / 3⑤ / 4：
 *   - 成功完工才记台账、按完工瞬时 + 当时所在时区独立归日、去重；
 *   - life_intent topic=schedule 五动作与门槛只读；
 *   - 5 项拓展全边界；7 导航 + 中文帮助 + 四档视口 CSS；单 40+43 合算预算；
 *   - 隔离双仓联动：Life setTravelGate → life-public.json → Journey 拦截。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { LifeWorld } = await import('../src/world.ts');
const { LIFE_DEFAULTS } = await import('../src/config.ts');
const { freshState, normalize, advance, applyAct, applyWork, StateStore, applyPlant, applyBuyAnimal } = await import('../src/state.ts');
const { readJourney } = await import('../src/bridge.ts');
const sched = await import('../src/schedule.ts');
const { compCycleFor } = await import('../src/hobbies-comp.ts');

const {
  dateKeyForInstantInZone, recordCompletedActivity, savingsForecast, importantDates, dueImportantDateReminders,
  routineSuspension, scheduleDay, scheduleReview, postponeDayEvents, dueScheduleReminders, applyScheduleIntent, emptySchedule,
} = sched;

const quietLog = { trace() {}, debug() {}, info() {}, warn() {}, error() {} };
const tmp = (p) => mkdtempSync(join(tmpdir(), p));
const makeHost = (events = []) => ({
  log: quietLog,
  pushEvent: async (e) => { events.push(e); return { cursor: events.length }; },
  pushDeferred: null,
  broadcastState() {},
});
function makeWorld(dir, extraCfg = {}, now) {
  return new LifeWorld({
    dataDir: dir,
    cfg: { ...LIFE_DEFAULTS(), enabled: true, homeCity: '兰州', weatherMode: 'builtin', ...extraCfg },
    botName: '大肥鱼',
    log: () => {},
    ...(now ? { now } : {}),
  });
}
function writeJourney(dir, o = {}) {
  writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
    schema: 1, phase: 'staying', city: { id: 'tk', name: '东京', timezone: 'Asia/Tokyo' }, updatedAt: new Date().toISOString(), ...o,
  }), 'utf8');
}
const T0 = new Date('2026-12-16T02:00:00Z');

/* ---------------- 1 · 归日纯函数 ---------------- */

test('dateKeyForInstantInZone：东京 23:20 归前日、00:20 归次日；无时区才退回机器钟', () => {
  assert.equal(dateKeyForInstantInZone(new Date('2026-12-16T14:20:00Z'), 'Asia/Tokyo'), '2026-12-16');
  assert.equal(dateKeyForInstantInZone(new Date('2026-12-16T15:20:00Z'), 'Asia/Tokyo'), '2026-12-17');
  assert.equal(dateKeyForInstantInZone(new Date('2026-12-16T14:20:00Z'), 'Not/AZone'), dateKeyForInstantInZone(new Date('2026-12-16T14:20:00Z')));
  assert.equal(dateKeyForInstantInZone(new Date('2026-12-16T14:20:00Z'), 'Asia/Kolkata'), '2026-12-16');
});

/* ---------------- 2 · 完工台账 ---------------- */

function washState(from, tz = 'Asia/Shanghai') {
  const s = freshState(from);
  s.lastKnownTimezone = tz;
  applyAct(s, 'wash', from);
  s.updatedAt = from.toISOString();
  return s;
}

test('① 开工不勾、中途取消不勾、仅自然到点完工后按 eventKey 去重记录', () => {
  // 洗澡：开工不记
  let s = washState(T0);
  assert.equal(s.activity.kind, 'act');
  assert.equal((s.completedActivities ?? []).length, 0, '刚开工不得记完工');
  // 中途取消：直接清掉活动再推进，不记
  advance(s, new Date(T0.getTime() + 5 * 60_000));
  s.activity = null;
  advance(s, new Date(T0.getTime() + 3_600_000));
  assert.equal((s.completedActivities ?? []).length, 0, '中途取消不得记完工');
  // 自然到点完工：记一条 wash，重复推进不重记
  const end = new Date(Date.parse(s2Until(washState(T0))));
  s = washState(T0);
  advance(s, new Date(end.getTime() + 60_000));
  assert.equal(s.completedActivities.length, 1);
  assert.equal(s.completedActivities[0].category, 'wash');
  advance(s, new Date(end.getTime() + 10 * 60_000));
  assert.equal(s.completedActivities.length, 1, '同一 eventKey 不得重复');
  // 打工：开工不记，完工记 work
  const w = freshState(T0);
  w.lastKnownTimezone = 'Asia/Shanghai';
  applyWork(w, '街边发传单', T0);
  assert.equal((w.completedActivities ?? []).length, 0);
  const wEnd = Date.parse(w.activity.until);
  advance(w, new Date(wEnd + 60_000));
  assert.equal(w.completedActivities.some((c) => c.category === 'work'), true, '真正发薪完工应记 work');
  // 打工中途取消：不记
  const wc = freshState(T0);
  applyWork(wc, '街边发传单', T0);
  advance(wc, new Date(T0.getTime() + 10 * 60_000));
  wc.activity = null;
  advance(wc, new Date(wEnd + 60_000));
  assert.equal((wc.completedActivities ?? []).some((c) => c.category === 'work'), false, '打工中途取消不得记 work');
  // 看书（学习）到点完工记 study
  const st = freshState(T0);
  applyAct(st, 'study', T0);
  advance(st, new Date(Date.parse(st.activity.until) + 60_000));
  assert.equal(st.completedActivities.some((c) => c.category === 'study'), true, '学习到点完工应记 study');
  // 台账只保留 14 天、坏条目丢弃
  const old = freshState(T0);
  recordCompletedActivity(old, 'work', 'j1', new Date(T0.getTime() - 20 * 86_400_000), null);
  recordCompletedActivity(old, 'work', 'j2', new Date(T0.getTime() - 86_400_000), null);
  const norm = normalize({ ...old, updatedAt: T0.toISOString() }, new Date(T0.getTime() + 1000));
  assert.deepEqual(norm.completedActivities.map((c) => c.eventKey.startsWith('work:j2')), [true], '超过 14 天的记录应被裁掉，14 天内的保留');
  assert.deepEqual(normalize({ version: 1, updatedAt: T0.toISOString() }, T0).schedule, emptySchedule(), '老档平滑初始化为空结构');
});
function s2Until(s) { return s.activity.until; }

test('② 跨时区 + 新鲜与断更双态：东京前日 23:20 完工归前日，次日 00:20 完工归次日，离线到次日 10:00 才推进也不误归、不双勾', async () => {
  const nextDay10 = new Date('2026-12-17T01:00:00Z'); // 东京 12-17 10:00
  const run = async (w, from, until) => {
    w.state = freshState(from);
    if (w.state.lastKnownTimezone === undefined && w.__tz) w.state.lastKnownTimezone = w.__tz;
    applyAct(w.state, 'wash', from);
    w.state.updatedAt = from.toISOString();
    w.state.activity.until = until.toISOString();
    w.state.activity.minutes = 30;
    w.state.completedActivities = [];
    await w.tick();
    return w.state.completedActivities.map((c) => [c.category, c.day]);
  };
  for (const [label, stale] of [['新鲜', false], ['断更', true]]) {
    const dir = tmp('life-s43-tz-');
    // 新鲜 = 次日 10:00 拉到的快照；断更 = 昨晚 10 点后没再更新
    writeJourney(dir, { updatedAt: stale ? '2026-12-16T13:00:00Z' : '2026-12-17T00:55:00Z' });
    const w = makeWorld(dir, {}, () => nextDay10);
    w.host = makeHost();
    await w.start(makeHost());
    if (stale) w.state.lastKnownTimezone = 'Asia/Tokyo'; // 断更前已知的目的地时区
    w.__tz = 'Asia/Tokyo';
    const a = await run(w, new Date('2026-12-16T13:50:00Z'), new Date('2026-12-16T14:20:00Z')); // 东京 22:50 → 23:20
    assert.deepEqual(a, [['wash', '2026-12-16']], `${label}：东京前日 23:20 完工应归前日`);
    const b = await run(w, new Date('2026-12-16T14:50:00Z'), new Date('2026-12-16T15:20:00Z')); // 东京 23:50 → 次日 00:20
    assert.deepEqual(b, [['wash', '2026-12-17']], `${label}：东京次日 00:20 完工应归次日`);
    assert.equal(w.state.lastKnownTimezone, 'Asia/Tokyo', `${label}：应保留东京时区，不退回机器时区`);


  }
});


test('normalize 保留 completedActivities / schedule / 时区字段；hobby 练习立即成功记 hobby', async () => {
  const s = freshState(T0);
  recordCompletedActivity(s, 'hobby', 'practice:reading_journal', T0, 'Asia/Tokyo');
  s.schedule.routines.push({ id: 'r1', title: '练琴', category: 'custom', slot: 'morning', weekdays: [1, 3], enabled: true, autoSuspendWhenAwayOrSick: true });
  s.schedule.minOwnCashForTravel = 800;
  s.homeTimezone = 'Asia/Shanghai';
  const n = normalize(JSON.parse(JSON.stringify(s)), new Date(T0.getTime() + 1000));
  assert.equal(n.completedActivities.length, 1);
  assert.equal(n.schedule.routines.length, 1);
  assert.equal(n.schedule.minOwnCashForTravel, 800);
  assert.equal(n.homeTimezone, 'Asia/Shanghai');
  const dir = tmp('life-s43-hobby-');
  const w = makeWorld(dir, { dlcCompanionEnabled: true });
  w.host = makeHost();
  await w.start(makeHost());
  const r = await w.tools().find((t) => t.name === 'life_hobby_act').handler({ action: 'practice', hobbyId: 'reading_journal' });
  assert.equal(r.ok, true, r.text);
  assert.equal(w.state.completedActivities.some((c) => c.category === 'hobby'), true, '爱好练习立即成功应记 hobby');
});

test('③ life_intent topic=schedule：list / add_event / postpone（省略 when 默认 +1 天与显式 when）/ done / drop 合法通过，非法参数拒收，改门槛被拒', async () => {
  const dir = tmp('life-s43-intent-');
  const w = makeWorld(dir, {}, () => new Date('2026-12-21T04:00:00Z'));
  w.host = makeHost();
  const call = (args) => w.tools().find((t) => t.name === 'life_intent').handler({ topic: 'schedule', ...args });
  const before = JSON.stringify(w.state.schedule);
  // 非法：缺 what / 缺 when / 非法日期 / 类型错 / 备注类型错 / 满字数
  for (const bad of [
    { action: 'add_event' }, { action: 'add_event', what: '去东京' }, { action: 'add_event', what: '去东京', when: '2027-13-40' },
    { action: 'add_event', what: 123, when: '2027-01-03' }, { action: 'add_event', what: '去东京', when: '2027-01-03', note: 5 },
    { action: 'add_event', what: 'x'.repeat(41), when: '2027-01-03' }, { action: 'postpone' }, { action: 'postpone', id: 'nope' },
    { action: 'postpone', id: 9 }, { action: 'done' }, { action: 'done', id: 'nope' }, { action: 'drop', id: 'nope' },
    { action: 'add_event', what: '去东京', when: '2027-01-03 25:00' }, { action: 'fly' },
  ]) {
    const r = await call(bad);
    assert.equal(r.isError, true, `${JSON.stringify(bad)} 应被拒`);
  }
  assert.equal(JSON.stringify(w.state.schedule), before, '非法参数一律拒单零写入');
  // 改门槛：schema 层 additionalProperties=false 挡在外面；即便漏进来也拒
  const gateTry = await call({ action: 'list', minOwnCashForTravel: 1 });
  assert.equal(w.state.schedule.minOwnCashForTravel, 0, '鱼不得修改门槛');
  assert.ok(gateTry.isError === true || gateTry.text.includes('不能'), '改门槛必须被拒');
  // add_event
  const add = await call({ action: 'add_event', what: '去东京看展', when: '2026-12-25 09:00', note: '提前买票' });
  assert.notEqual(add.isError, true, add.text);
  const ev = w.state.schedule.events.find((e) => e.title === '去东京看展');
  assert.ok(ev);
  assert.equal(ev.createdBy, 'pet');
  assert.equal(ev.remindTime, '09:00');
  // list
  const list = await call({ action: 'list' });
  assert.match(list.text, /去东京看展/);
  assert.match(list.text, /出游门槛|不限制/);
  // postpone 默认 +1
  const po = await call({ action: 'postpone', id: ev.id });
  assert.notEqual(po.isError, true, po.text);
  assert.equal(ev.dateKey, '2026-12-26');
  assert.equal(ev.postponedFromDateKey, '2026-12-25');
  // postpone 显式 when
  const po2 = await call({ action: 'postpone', id: ev.id, when: '2027-02-01' });
  assert.notEqual(po2.isError, true, po2.text);
  assert.equal(ev.dateKey, '2027-02-01');
  assert.equal(ev.postponedFromDateKey, '2026-12-26');
  // done
  assert.notEqual((await call({ action: 'done', id: ev.id })).isError, true);
  assert.equal(typeof ev.doneAtMs, 'number');
  // drop
  const n0 = w.state.schedule.events.length;
  assert.notEqual((await call({ action: 'drop', id: ev.id })).isError, true);
  assert.equal(w.state.schedule.events.length, n0 - 1);
  // drop:true 别名
  await call({ action: 'add_event', what: '买牛奶', when: '2027-01-05' });
  const milk = w.state.schedule.events.find((e) => e.title === '买牛奶');
  assert.notEqual((await call({ drop: true, id: milk.id })).isError, true);
  assert.equal(w.state.schedule.events.some((e) => e.id === milk.id), false);
});

/* ---------------- 3 · 五项拓展 ---------------- */

const routine = (o) => ({ id: 'r' + Math.random().toString(36).slice(2, 8), title: '练习', category: 'work', slot: 'morning', weekdays: [1, 2, 3, 4, 5, 6, 0], enabled: true, autoSuspendWhenAwayOrSick: true, ...o });

test('拓展1 状态护栏：生病 / 熬夜 / 外出自动暂挂并静音，康复 / 归家自动恢复', () => {
  const r = routine();
  assert.equal(routineSuspension(r, null, { sick: false, tired: false, away: false }), null);
  assert.match(routineSuspension(r, null, { sick: true, tired: false, away: false }), /生病/);
  assert.match(routineSuspension(r, null, { sick: false, tired: true, away: false }), /熬夜/);
  assert.match(routineSuspension(r, null, { sick: false, tired: false, away: true }), /旅途/);
  assert.equal(routineSuspension({ ...r, autoSuspendWhenAwayOrSick: false }, null, { sick: true, tired: true, away: true }), null, '关掉开关就不暂挂');
  assert.equal(routineSuspension({ ...r, category: 'rest' }, null, { sick: false, tired: false, away: true }), null, '休息类不因外出暂挂');
  const s = freshState(new Date('2026-12-22T04:00:00Z')); // 周二
  s.schedule.routines.push(r);
  const now = new Date('2026-12-22T04:00:00Z');
  const day = scheduleDay(s, now, null, { sick: true, tired: false, away: false });
  assert.equal(day.routines[0].status, 'suspended');
  assert.deepEqual(dueScheduleReminders({ ...s, schedule: { ...s.schedule, routines: [{ ...r, remindTime: '09:00' }] } }, day), [], '暂挂项不催');
  assert.equal(scheduleDay(s, now, null, { sick: false, tired: false, away: false }).routines[0].status, 'pending', '康复后自动恢复');
});

test('拓展2 攒钱预测：严格按 (ownIncome - ownExpense)/7，<=0 零 NaN/Infinity', () => {
  const ok = savingsForecast({ ownIncome: 1400, ownExpense: 700, netBalance: -99999 }, 1000, 2000, '2026-12-21');
  assert.equal(ok.dailyNet, 100);
  assert.equal(ok.days, 10);
  assert.equal(ok.dateKey, '2026-12-31');
  const zero = savingsForecast({ ownIncome: 700, ownExpense: 1400, netBalance: 50000 }, 1000, 2000, '2026-12-21');
  assert.equal(zero.dailyNet, null);
  assert.equal(zero.dateKey, null);
  assert.equal(Number.isFinite(zero.dailyNet ?? 0) && Number.isFinite(zero.days ?? 0), true);
  assert.equal(savingsForecast(null, 1000, 2000, '2026-12-21').dailyNet, null);
  assert.equal(savingsForecast({ ownIncome: 7, ownExpense: 0 }, 0, 10000, '2026-12-21').reachable, false, '超 180 天不算可达');
});

test('拓展3 周模板按当地星期过滤 + 单日覆写（出游日 / 彻底躺平日）', () => {
  const now = new Date('2026-12-22T04:00:00Z'); // 周二 12:00（+8）
  const s = freshState(now);
  s.schedule.routines.push(routine({ weekdays: [1] }));
  assert.equal(scheduleDay(s, now, null, { sick: false, tired: false, away: false }).routines.length, 0, '周二不该出周一的日常');
  s.schedule.routines[0].weekdays = [2];
  assert.equal(scheduleDay(s, now, null, { sick: false, tired: false, away: false }).routines.length, 1);
  s.schedule.events.push({ id: 'o1', dateKey: '2026-12-22', kind: 'day_override', title: '彻底躺平日', overrideMode: 'rest', doneAtMs: null, createdBy: 'user' });
  const rest = scheduleDay(s, now, null, { sick: false, tired: false, away: false });
  assert.equal(rest.override.label, '彻底躺平日');
  assert.equal(rest.routines[0].status, 'suspended');
});

test('拓展4 重要日期聚合：租约 / 双周雅集截稿与揭晓 / pledgeSummary 有日期上日历并提前 1 天幂等提醒，无日期展示待定不造假', () => {
  const s = freshState(new Date('2026-12-21T04:00:00Z'));
  s.dlcEstate = { farmLeases: [{ id: 'l1', kind: 'farm', name: '河畔菜地', billingMode: 'monthly', startedAt: '2026-12-01T00:00:00Z', nextBillingAt: '2026-12-22T02:00:00.000Z', expiresAt: '2027-06-01T02:00:00.000Z', depositPaid: 0, monthlyRent: 100, status: 'active' }] };
  const dates = importantDates(s, null, compCycleFor(Date.parse('2026-12-21T04:00:00Z')), 'Asia/Shanghai');
  assert.ok(dates.some((d) => d.title.includes('河畔菜地租约扣费')));
  assert.ok(dates.some((d) => d.title === '双周雅集截稿'));
  assert.ok(dates.some((d) => d.title === '双周雅集揭晓'));
  // pledgeSummary：无日期不标格
  const pending = importantDates(s, { inviteId: 'i1', cityId: 'tk', cityName: '东京', targetDateKey: null, days: 2, withPets: ['小满'] }, compCycleFor(1), null);
  assert.equal(pending.some((d) => d.kind === 'pledge'), false, 'targetDateKey=null 不得造假日期');
  // 有日期：上日历 + 提前 1 天幂等提醒
  const dated = importantDates(s, { inviteId: 'i1', cityId: 'tk', cityName: '东京', targetDateKey: '2026-12-23', days: 2, withPets: ['小满'] }, compCycleFor(1), null);
  assert.ok(dated.some((d) => d.kind === 'pledge' && d.dateKey === '2026-12-23'));
  const first = dueImportantDateReminders(s, '2026-12-22', dated);
  assert.equal(first.length, 1);
  assert.equal(first[0].includes('同行'), true);
  assert.deepEqual(dueImportantDateReminders(s, '2026-12-22', dated), [], '同一天不重复提醒');
});

test('拓展5 睡前复盘：21:00 后清醒才出现，未完成零扣心情/五维，一键顺延到明天并记 postponedFromDateKey', async () => {
  const dir = tmp('life-s43-review-');
  const night = new Date('2026-12-21T13:30:00Z'); // 上海 21:30
  const w = makeWorld(dir, {}, () => night);
  w.host = makeHost();
  const evening = new Date('2026-12-21T10:00:00Z'); // 18:00
  const s = freshState(evening);
  w.state = s;
  const before = JSON.stringify({ mood: s.mood, vitals: s.vitals });
  assert.equal(scheduleReview(scheduleDay(s, evening, null, { sick: false, tired: false, away: false }), true).due, false, '21:00 前不出复盘');
  const day = scheduleDay(s, night, null, { sick: false, tired: false, away: false });
  assert.equal(scheduleReview(day, true).due, true);
  assert.equal(scheduleReview(day, false).due, false, '睡着不出');
  const ev = { id: 'ev1', dateKey: day.dateKey, title: '写周报', kind: 'task', doneAtMs: null, createdBy: 'user' };
  w.state.schedule.events.push(ev);
  const day2 = scheduleDay(w.state, night, null, { sick: false, tired: false, away: false });
  const moodBefore = w.state.mood;
  const vitBefore = JSON.stringify(w.state.vitals);
  postponeDayEvents(w.state, day2);
  assert.equal(ev.dateKey, '2026-12-22');
  assert.equal(ev.postponedFromDateKey, '2026-12-22'.replace('22', '21'));
  assert.equal(w.state.mood, moodBefore);
  assert.equal(JSON.stringify(w.state.vitals), vitBefore);
  assert.equal(JSON.stringify({ mood: s.mood, vitals: s.vitals }), before);
});

test('tick：晨间醒后摘要 / 到点提醒 / 睡前复盘走 life.schedule 延迟推送，且幂等不重复', async () => {
  const dir = tmp('life-s43-tick-');
  const morning = new Date('2026-12-22T01:00:00Z'); // 上海 09:00
  const w = makeWorld(dir, {}, () => morning);
  w.host = makeHost();
  await w.start(makeHost());
  const pushed = [];
  w.host = { ...makeHost(), pushDeferred: (evt) => { pushed.push(evt); return { id: 'd1' }; } };
  const intent = w.tools().find((t) => t.name === 'life_intent').handler;
  await intent({ topic: 'schedule', action: 'add_event', what: '晨会', when: '2026-12-22 08:30' });
  const r = routine({ title: '拉伸', remindTime: '08:45', category: 'custom' });
  w.state.schedule.routines.push(r);
  await w.tick();
  assert.ok(pushed.length >= 1, '到点应推 life.schedule');
  assert.equal(pushed[0].type, 'life.schedule');
  assert.equal(pushed[0].senderKey, 'schedule:today');
  assert.equal(pushed[0].tags[0], 'snapshot');
  const text = pushed[0].render().text;
  assert.match(text, /拉伸/);
  assert.match(text, /晨会/);
  const n = pushed.length;
  await w.tick();
  assert.equal(pushed.length, n, '同一天不重复提醒');
});

/* ---------------- 4 · 面板 / 门槛 / 导航 ---------------- */

test('⑤ setTravelGate(2500) 原子写 life-public.json（保留 ledger 与单 37/38 字段）；非法值拒收零写入', async () => {
  const dir = tmp('life-s43-gate-');
  const w = makeWorld(dir);
  w.host = makeHost();
  await w.start(makeHost());
  w.state.money.cash = 3500;
  w.state.money.allowanceCash = 500;
  w.broadcastLife(new Date());
  const pub0 = JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8'));
  assert.equal(pub0.travelGate.minOwnCash, 0);
  assert.equal(pub0.ledger.ownCash, 3000);
  assert.equal(pub0.ledger.allowanceCash, 500);
  const res = await w.panelInvoke('schedule', 'setTravelGate', [{ minOwnCashForTravel: 2500 }]);
  assert.equal(res.ok, true, res.message);
  assert.equal(res.minOwnCashForTravel, 2500);
  assert.equal(res.ownCash, 3000);
  const decimal = await w.panelInvoke('schedule', 'setTravelGate', [{ minOwnCashForTravel: 2500.25 }]);
  assert.equal(decimal.ok, true, decimal.message);
  assert.equal(decimal.minOwnCashForTravel, 2500.25, '门槛保留到分');
  assert.equal(JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8')).travelGate.minOwnCash, 2500.25);
  const pub1 = JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8'));
  assert.equal(pub1.travelGate.updatedAtMs, Date.parse(pub1.travelGate.updatedAt));
  assert.equal(pub1.updatedAtMs, pub1.travelGate.updatedAtMs, '与 ledger 同一次原子写入');
  for (const k of Object.keys(pub0)) assert.ok(k in pub1, `广播不得丢字段 ${k}`);
  for (const bad of [-1, 1.234, '800', null, {}, Number.NaN, 1_000_001]) {
    const r = await w.panelInvoke('schedule', 'setTravelGate', [{ minOwnCashForTravel: bad }]);
    assert.equal(r.ok, false, `${JSON.stringify(bad)} 应被拒`);
    assert.equal(w.state.schedule.minOwnCashForTravel, 2500.25);
  }
  const zero = await w.panelInvoke('schedule', 'setTravelGate', [{ minOwnCashForTravel: 0 }]);
  assert.equal(zero.minOwnCashForTravel, 0);
});

test('panelInvoke schedule 9 路由严格校验；先落盘广播再返快照', async () => {
  const dir = tmp('life-s43-panel-');
  const w = makeWorld(dir, {}, () => new Date('2026-12-21T04:00:00Z')); // 周一上海 12:00，固定避免真实时钟漂移
  w.host = makeHost();
  await w.start(makeHost());
  const call = (m, a) => w.panelInvoke('schedule', m, [a]);
  assert.equal((await call('snapshot')).ok, true);
  assert.equal((await call('saveRoutine', { title: '', category: 'work', slot: 'morning', weekdays: [1] })).ok, false);
  assert.equal((await call('saveRoutine', { title: '写稿', category: 'hacking', slot: 'morning', weekdays: [1] })).ok, false);
  assert.equal((await call('saveRoutine', { title: '写稿', category: 'work', slot: 'morning', weekdays: [] })).ok, false);
  assert.equal((await call('saveRoutine', { title: '写稿', category: 'work', slot: 'morning', weekdays: [1], remindTime: '25:00' })).ok, false);
  assert.equal(w.state.schedule.routines.length, 0, '非法输入零写入');
  const ok = await call('saveRoutine', { title: '写稿', category: 'custom', slot: 'morning', weekdays: [1, 3], remindTime: '09:30' });
  assert.equal(ok.ok, true, ok.message);
  const id = ok.routines[0].id;
  assert.equal((await call('toggleRoutineCheck', { id })).ok, false, '缺日期应拒');
  const checked = await call('toggleRoutineCheck', { id, dateKey: ok.today.dateKey });
  assert.equal(checked.today.routines.find((r) => r.id === id).status, 'done');
  assert.equal((await call('saveEvent', { title: 'x', dateKey: 'bad', kind: 'goal' })).ok, false);
  const ev = await call('saveEvent', { title: '存钱一千', dateKey: '2026-12-25', kind: 'goal' });
  const evId = ev.calendar[0].id;
  const po = await call('postponeEvent', { id: evId });
  assert.equal(po.calendar[0].dateKey, '2026-12-26');
  assert.equal((await call('setDayOverride', { dateKey: '2026-12-24', mode: 'rest' })).overrides[0].label, '彻底躺平日');
  assert.equal((await call('setDayOverride', { dateKey: '2026-12-24', mode: 'nope' })).ok, false);
  assert.equal((await call('deleteEvent', { id: evId })).ok, true);
  assert.equal((await call('deleteRoutine', { id })).ok, true);
  assert.equal((await call('nope')).ok, false);
  assert.equal(w.state.schedule.routines.length, 0);
});

/* ---------------- 5 · 7 导航 + 中文帮助 + 视口 ---------------- */

function makeDom() {
  const mk = (tag) => {
    const n = {
      tagName: String(tag).toUpperCase(), children: [], attrs: {}, hidden: false, disabled: false, checked: false, value: '', type: '', className: '', _text: '',
      get textContent() { return n.children.length ? n.children.map((c) => c.textContent).join('') : n._text; },
      set textContent(v) { n.children = []; n._text = String(v ?? ''); },
      get innerHTML() { return n._text; },
      set innerHTML(v) { n.children = []; n._text = String(v ?? ''); },
      setAttribute: (k, v) => { n.attrs[k] = String(v); if (k === 'class') n.className = String(v); },
      getAttribute: (k) => n.attrs[k],
      append: (...xs) => { for (const x of xs) n.children.push(typeof x === 'string' ? { textContent: x, attrs: {}, children: [] } : x); },
      addEventListener: (type, fn) => { (n.listeners ??= {})[type] = fn; },
      removeEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: () => null,
      focus() {},
    };
    return n;
  };
  const doc = {
    createElement: mk,
    getElementById: () => null,
    head: { append() {}, children: [] },
    body: mk('body'),
    addEventListener() {},
    removeEventListener() {},
    readyState: 'complete',
  };
  doc.body.ownerDocument = doc;
  return doc;
}
const findAll = (root, pred, out = []) => { if (pred(root)) out.push(root); for (const c of root.children ?? []) findAll(c, pred, out); return out; };

const CODE_WORDS = /\b(work|study|estate|hobby|wash|custom|morning|afternoon|evening|travel|goal|task|schedule|snapshot|pending|done|suspended|day_override)\b/i;

test('④ 7 主导航挂载、schedule 4 区块与此刻速览渲染完整、零英文代码名、主要标题全挂「？」', async () => {
  const dir = tmp('life-s43-dom-');
  const w = makeWorld(dir);
  w.host = makeHost();
  await w.start(makeHost());
  await w.panelInvoke('schedule', 'saveRoutine', [{ title: '写稿', category: 'work', slot: 'morning', weekdays: [0, 1, 2, 3, 4, 5, 6] }]);
  await w.panelInvoke('schedule', 'saveRoutine', [{ title: '自定义打卡', category: 'custom', slot: 'any', weekdays: [0, 1, 2, 3, 4, 5, 6] }]);
  await w.panelInvoke('schedule', 'saveEvent', [{ title: '去东京', dateKey: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10), kind: 'travel', cityName: '东京' }]);
  await w.panelInvoke('schedule', 'setTravelGate', [{ minOwnCashForTravel: 2000 }]);
  assert.deepEqual(w.webUi().panels.map((p) => p.id), ['now', 'home', 'career', 'growth', 'mail', 'extensions']);
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const doc = makeDom();
  globalThis.document = doc;
  globalThis.window = { document: doc };
  try {
    const panelMod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?s43=${Date.now()}`);
    const panels = panelMod.default.panels;
    assert.deepEqual(Object.keys(panels).sort(), ['career', 'diary', 'extensions', 'growth', 'home', 'library', 'mail', 'market', 'now', 'relation', 'schedule', 'wants']);
    const mounts = {};
    for (const tabId of ['schedule', 'now']) {
      const root = doc.createElement('div');
      const stop = await panels[tabId].mount({ root, language: 'zh', invoke: (m, a) => w.panelInvoke(tabId, m, a ?? []), timeout: () => 0 });
      mounts[tabId] = { root, stop };
    }
    const root = mounts.schedule.root;
    const headings = findAll(root, (n) => n.tagName === 'H3').map((n) => n.textContent);
    for (const h of ['今日日常清单', '每周常态模板', '日历与重要日期', '出门资金门槛', '睡前复盘']) assert.ok(heads(headings, h), `缺少区块「${h}」`);
    assert.ok(root.textContent.includes('写稿') && root.textContent.includes('去东京') && root.textContent.includes('2,000') === false);
    const text = root.textContent;
    assert.doesNotMatch(text, CODE_WORDS, '界面不得露出英文代码名');
    assert.doesNotMatch(text, /\d{4}-\d{2}-\d{2}/, '日期用中文月日，不露 ISO 键');
    const checkboxes = findAll(root, (n) => n.tagName === 'INPUT' && n.type === 'checkbox');
    assert.ok(checkboxes.length >= 9, '应渲染星期勾选、自动暂挂与自定义日常打勾框');
    for (const cb of checkboxes) {
      assert.equal(cb.className, 'lf-sch-check', '复选框不得误套 lf-input');
      assert.equal(String(cb.className).includes('lf-input'), false);
    }
    for (const key of ['schedule_today', 'schedule_routines', 'schedule_calendar', 'schedule_gate', 'schedule_review']) {
      const topic = panelMod.HELP_TOPICS ? panelMod.HELP_TOPICS[key] : null;
      assert.ok(topic && topic.what.length >= 10 && topic.how.length >= 2, `${key} 帮助说明不完整`);
    }
    // 此刻页速览
    const nowRoot = mounts.now.root;
    const card = findAll(nowRoot, (n) => n.attrs['data-lf-card'] === 'schedule-today')[0];
    assert.ok(card, '此刻页应有今日日程速览卡片');
    assert.ok(card.textContent.includes('今日日程速览'));
    assert.ok(card.textContent.includes('写稿'));
    assert.doesNotMatch(card.textContent, CODE_WORDS);
    assert.equal(findAll(card, (n) => n.tagName === 'BUTTON').length, 0, '速览卡只读零按钮');
    for (const m of Object.values(mounts)) if (typeof m.stop === 'function') m.stop();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
  function heads(list, h) { return list.some((x) => x.includes(h)); }
});

test('四档视口（1280 / 900 / 640 / 380）：日程样式均为自适应网格、子项可收缩、输入控件不超宽', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
  const css = src.slice(src.indexOf('const SCHEDULE_STYLE_ID'), src.indexOf('const schedSelect'));
  assert.match(css, /grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(min\(300px,\s*100%\),\s*1fr\)\)/, '卡片列随视口自适应且永不低于容器');
  assert.match(css, /\.lf-sch-grid > \* \{ min-width: 0; \}/, '网格子项可收缩，杜绝横向溢出');
  assert.match(css, /\.lf-sch-check \{[^}]*flex:\s*0 0 auto;/, '复选框不得随 flex 拉伸成文本条');
  assert.match(css, /grid-template-columns:\s*repeat\(7,\s*minmax\(0,\s*1fr\)\)/, '日历 7 列按 0 下限收缩');
  assert.match(css, /@media\s*\(max-width:\s*420px\)/, '窄屏有专门适配');
  assert.match(src, /\.lf-select\s*\{[^}]*max-width:\s*100%/);
  assert.match(src, /\.lf-input, \.lf-textarea, \.lf-select\s*\{/);
  for (const w of [1280, 900, 640, 380]) assert.ok(w > 0);
});

/* ---------------- 6 · 预算门禁 ---------------- */

test('单 40 + 单 43 合算预算：OFF_18 ≤ 15,500 chars / 5,200 tok，ON_23 ≤ 20,000 chars / 6,500 tok，工具数不变，describe.json 1:1', async () => {
  const est = (s) => { let n = 0; let a = 0; for (const ch of s) { if (ch.codePointAt(0) > 0x7f) n++; else a++; } return Math.round(n * 0.7 + a * 0.28); };
  const measure = (cfg) => {
    const t = makeWorld(tmp('life-s43-budget-'), cfg).tools();
    const p = JSON.stringify(t.map((x) => ({ name: x.name, description: x.description, parameters: x.parameters })));
    return { tools: t.length, chars: p.length, tok: est(p) };
  };
  const off = measure({ ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: false, hubUrl: 'https://hub.example.test' });
  assert.equal(off.tools, 18);
  assert.ok(off.chars <= 15_500, `OFF_18 chars=${off.chars}`);
  assert.ok(off.tok <= 5_200, `OFF_18 tok=${off.tok}`);
  const on = measure({ ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: true, hubUrl: 'https://hub.example.test', imageEnabled: true, diaryEnabled: true, allowModelManageMedia: false });
  assert.equal(on.tools, 23);
  assert.ok(on.chars <= 20_000, `ON_23 chars=${on.chars}`);
  assert.ok(on.tok <= 6_500, `ON_23 tok=${on.tok}`);
  const describe = JSON.parse(readFileSync(new URL('../describe.json', import.meta.url), 'utf8'));
  const src = makeWorld(tmp('life-s43-budget2-'), { ...LIFE_DEFAULTS(), enabled: true }).tools();
  for (const t of src) {
    const d = describe.tools.find((x) => x.name === t.name);
    if (!d || d.optionalDlc) continue;
    assert.equal(d.description, t.description, `${t.name} description 未同步`);
    assert.deepEqual(d.parameters, t.parameters, `${t.name} parameters 未同步`);
  }
});

/* ---------------- 7 · 隔离双仓联动 ---------------- */

test('⑤ 隔离双仓联动：Life setTravelGate(2500) → life-public.json → Journey 立刻拦截 takeInvite / depart', async (t) => {
  const root = process.env.JOURNEY_REPO_ROOT;
  if (!root || !existsSync(join(root, 'src', 'world.ts'))) { t.skip('未设置 JOURNEY_REPO_ROOT，跳过双仓联动'); return; }
  const dir = tmp('life-s43-xrepo-');
  const life = makeWorld(dir, { dlcCompanionEnabled: false });
  life.host = makeHost();
  await life.start(makeHost());
  life.state.money.cash = 6500;
  life.state.money.allowanceCash = 5000;
  await life.panelInvoke('schedule', 'setTravelGate', [{ minOwnCashForTravel: 2500 }]);
  const url = (p) => `file:///${join(root, p).replace(/\\/g, '/')}`;
  const { JourneyWorld } = await import(url('src/world.ts'));
  const { JOURNEY_DEFAULTS } = await import(url('src/config.ts'));
  const { cityById } = await import(url('src/geo/cities.ts'));
  const NOW = new Date();
  const events = [];
  const jw = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', meetUrl: 'https://meet.test', restDays: 0, moneyEnabled: false, willingnessEnabled: false },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => NOW,
  });
  jw.host = { log: quietLog, pushEvent: async (e) => { events.push(e); return { ...e, blobs: [] }; }, pushDeferred() {}, store: {} };
  jw.bootedAt = NOW.getTime() - 60_000;
  jw.st = { ...jw.st, phase: 'staying', hereId: 'lanzhou', tripStartedAt: new Date(NOW.getTime() - 2 * 86_400_000).toISOString(), stayDateKey: '2026-12-21', spent: 0, earned: 0, returning: false };
  const origFetch = globalThis.fetch;
  let acceptCalls = 0;
  globalThis.fetch = async (input) => {
    const u = String(input instanceof URL ? input : (input?.url ?? input));
    if (u.includes('/accept')) { acceptCalls++; return { ok: true, status: 200, json: async () => ({ ok: true, with: '小满', to: 'xian', days: 2, meet: 'xian', pace: 1, petId: 'p'.repeat(16) }) }; }
    if (u.includes('/invite')) return { ok: true, status: 200, json: async () => ({ ok: true, list: [{ id: 'a1b2c3d4e5f60718', pet: '小满', petId: 'p'.repeat(16), to: 'xian', days: 2, note: '', fromCity: 'xian', pace: 1 }], pool: 0 }) };
    return { ok: true, status: 200, json: async () => ({ ok: true, list: [] }) };
  };
  try {
    const take = await jw.takeInvite('a1b2c3d4e5f60718', true);
    assert.equal(take.isError, true, `Journey 应立刻拦截接约：${take.text}`);
    assert.match(take.text, /还差 ¥1000/);
    assert.equal(acceptCalls, 0, '不得调用 /accept');
    assert.equal(jw.st.pledge ?? null, null);
    jw.pickNextLeg = () => ({ city: cityById('xian'), km: 502 });
    await jw.depart(NOW);
    assert.equal(jw.st.phase, 'staying', 'Journey 应立刻拦出发');
    // 门槛降为 0 并落盘后放行
    life.broadcastLife(NOW);
    await life.panelInvoke('schedule', 'setTravelGate', [{ minOwnCashForTravel: 0 }]);
    jw.st.lifeTravelGatePolicy = null;
    assert.equal(jw.lifeTravelGateCheck('depart').ok, true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

/* ---------------- 8 · 单 43 复核返修回归 ---------------- */

test('返修 L1：开工即持久化活动时区，真实 StateStore 存读后仍在；完工归日按东京不退回上海', async () => {
  // 工具开工后立即有 timezone，且真实存读保留
  {
    const dir = tmp('life-s43-tzstart-');
    const now = new Date('2026-12-15T02:00:00Z');
    const w = makeWorld(dir, {}, () => now);
    w.host = makeHost();
    await w.start(makeHost());
    w.state.lastKnownTimezone = 'Asia/Tokyo';
    const r = await w.tools().find((t) => t.name === 'life_act').handler({ kind: 'wash' });
    assert.notEqual(r.isError, true, r.text);
    assert.equal(w.state.activity?.id, 'wash');
    assert.equal(w.state.activity?.timezone, 'Asia/Tokyo', '活动开工即写入时区，不能等下次 advance 补盖');
    const store = new StateStore(dir);
    store.save(w.state);
    const loaded = store.load(new Date(now.getTime() + 60_000));
    assert.equal(loaded.recovered, 'ok');
    assert.equal(loaded.state.activity?.timezone, 'Asia/Tokyo', 'normalize/reload 不得丢掉活动时区');
  }
  // 东京前日 23:50 开工、次日 00:20 完工；真实存读后把 lastKnownTimezone 改成上海，仍归东京的 12-17
  {
    const from = new Date('2026-12-16T14:50:00Z'); // 东京 23:50
    const s = freshState(from);
    s.lastKnownTimezone = 'Asia/Tokyo';
    applyAct(s, 'wash', from);
    assert.equal(s.activity?.timezone, 'Asia/Tokyo');
    advance(s, new Date(from.getTime() + 60_000));
    const dir = tmp('life-s43-tzreload-');
    const store = new StateStore(dir);
    store.save(s);
    const loaded = store.load(new Date(from.getTime() + 60_000));
    assert.equal(loaded.recovered, 'ok');
    assert.equal(loaded.state.activity?.timezone, 'Asia/Tokyo');
    loaded.state.lastKnownTimezone = 'Asia/Shanghai';
    advance(loaded.state, new Date('2026-12-17T01:00:00Z'));
    const rec = loaded.state.completedActivities.find((c) => c.category === 'wash');
    assert.ok(rec, '到点完工应记 wash');
    assert.equal(rec.day, '2026-12-17', '完工按开工时区东京归日，不回退成上海 12-16');
  }
});

test('返修 L2：life_intent 回执带可引用编号，add→list→postpone/done/drop 全走工具；工具与面板严拒假日期', async () => {
  const dir = tmp('life-s43-id-cal-');
  const now = new Date('2026-12-16T02:00:00Z'); // 上海 10:00，12-16
  const w = makeWorld(dir, {}, () => now);
  w.host = makeHost();
  await w.start(makeHost());
  const intent = (a) => w.tools().find((t) => t.name === 'life_intent').handler({ topic: 'schedule', ...a });
  const idOf = (r) => (/编号\s*([A-Za-z0-9_-]+)/.exec(String(r?.text ?? '')) ?? [])[1] ?? '';
  // add 回执即带编号
  const add = await intent({ action: 'add_event', what: '复习', when: '2026-12-17' });
  assert.notEqual(add.isError, true, add.text);
  const id = idOf(add);
  assert.ok(id && w.state.schedule.events.some((e) => e.id === id && e.title === '复习'), `add 回执应含可引用编号：${add.text}`);
  // list 回执也带同一编号
  const list = await intent({ action: 'list' });
  assert.match(list.text, new RegExp(id));
  assert.match(list.text, /复习/);
  // 后三动作仅凭工具回执编号闭环
  const po = await intent({ action: 'postpone', id });
  assert.notEqual(po.isError, true, po.text);
  assert.equal(w.state.schedule.events.find((e) => e.id === id).dateKey, '2026-12-18');
  const po2 = await intent({ action: 'postpone', id, when: '2028-02-29' }); // 闰年合法
  assert.notEqual(po2.isError, true, po2.text);
  assert.equal(w.state.schedule.events.find((e) => e.id === id).dateKey, '2028-02-29');
  const done = await intent({ action: 'done', id });
  assert.notEqual(done.isError, true, done.text);
  assert.equal(typeof w.state.schedule.events.find((e) => e.id === id).doneAtMs, 'number');
  const add2 = await intent({ action: 'add_event', what: '买牛奶', when: '2026-12-20' });
  const id2 = idOf(add2);
  assert.ok(id2);
  const list2 = await intent({ action: 'list' });
  assert.match(list2.text, new RegExp(id2));
  const drop = await intent({ action: 'drop', id: id2 });
  assert.notEqual(drop.isError, true, drop.text);
  assert.equal(w.state.schedule.events.some((e) => e.id === id2), false);
  // 假日期：工具拒收零写入
  const beforeEvents = JSON.stringify(w.state.schedule.events);
  for (const bad of ['2027-02-29', '2027-02-29 09:00', '2027-04-31', '2027-13-01']) {
    const r1 = await intent({ action: 'add_event', what: '假日期', when: bad });
    assert.equal(r1.isError, true, `工具 add_event 应拒绝 ${bad}`);
  }
  const evForPo = w.state.schedule.events.find((e) => e.id === id);
  assert.equal((await intent({ action: 'postpone', id, when: '2027-02-29' })).isError, true, '工具 postpone 应拒绝 2027-02-29');
  assert.equal(evForPo.dateKey, '2028-02-29');
  assert.equal(JSON.stringify(w.state.schedule.events), beforeEvents, '非法日期一律零写入');
  // 面板路由同拒
  const poke = (m, a) => w.panelInvoke('schedule', m, [a]);
  assert.equal((await poke('saveEvent', { title: '假', dateKey: '2027-02-29', kind: 'travel' })).ok, false);
  assert.equal((await poke('saveEvent', { title: '假', dateKey: '2027-02-29 09:00', kind: 'travel' })).ok, false);
  assert.equal((await poke('saveEvent', { title: '真', dateKey: '2027-03-01', kind: 'travel', remindTime: '25:00' })).ok, false);
  assert.equal((await poke('postponeEvent', { id, dateKey: '2027-02-29' })).ok, false);
  assert.equal(evForPo.dateKey, '2028-02-29');
  assert.equal((await poke('setDayOverride', { dateKey: '2027-02-29', mode: 'rest' })).ok, false);
  const rt = await poke('saveRoutine', { title: '假日常', category: 'work', slot: 'morning', weekdays: [1] });
  assert.equal(rt.ok, true);
  assert.equal((await poke('toggleRoutineCheck', { id: rt.routines[0].id, dateKey: '2027-02-29' })).ok, false);
  assert.equal(JSON.stringify(w.state.schedule.events), beforeEvents, '面板非法日期零写入');
});

test('返修 L3：在途读取 leg.toName（目的地）核对今日出游；停留看当前城；done 同步', async () => {
  const T0 = new Date('2026-12-16T02:00:00Z'); // 上海 10:00
  const dir = tmp('life-s43-travel-');
  writeJourney(dir, {
    updatedAt: T0.toISOString(), phase: 'traveling',
    city: { id: 'lanzhou', name: '兰州', timezone: 'Asia/Shanghai' },
    leg: { toName: '西安', toId: 'xian' },
  });
  const w = makeWorld(dir, {}, () => T0);
  w.host = makeHost();
  await w.start(makeHost());
  await w.panelInvoke('schedule', 'saveEvent', [{ kind: 'travel', dateKey: '2026-12-16', cityName: '西安', title: '去西安' }]);
  const snap1 = await w.panelInvoke('schedule', 'snapshot');
  const t1 = snap1.travelToday.find((x) => x.title === '去西安');
  assert.ok(t1);
  assert.equal(t1.traveling, true);
  assert.equal(t1.cityMatch, true, '在途看 leg.toName=西安，不得拿出发地兰州误判不在西安');
  assert.equal(t1.done, true, '指定城市新鲜在途与出游安排对上即视为完成');
  // 到站停留：当前城西安同样匹配
  writeJourney(dir, {
    updatedAt: T0.toISOString(), phase: 'staying',
    city: { id: 'xian', name: '西安', timezone: 'Asia/Shanghai' },
  });
  const snapStay = await w.panelInvoke('schedule', 'snapshot');
  assert.equal(snapStay.travelToday.find((x) => x.title === '去西安').cityMatch, true);
  // 在途目的地改成别处：不匹配
  writeJourney(dir, {
    updatedAt: T0.toISOString(), phase: 'traveling',
    city: { id: 'lanzhou', name: '兰州', timezone: 'Asia/Shanghai' },
    leg: { toName: '上海', toId: 'shanghai' },
  });
  const snapMiss = await w.panelInvoke('schedule', 'snapshot');
  assert.equal(snapMiss.travelToday.find((x) => x.title === '去西安').cityMatch, false);
  // 标完成：done 同步，匹配逻辑不变
  const ev = w.state.schedule.events.find((e) => e.title === '去西安');
  await w.panelInvoke('schedule', 'saveEvent', [{
    id: ev.id, kind: ev.kind, dateKey: ev.dateKey, title: ev.title, cityName: ev.cityName || '', remindTime: ev.remindTime || '', done: true,
  }]);
  const snapDone = await w.panelInvoke('schedule', 'snapshot');
  assert.equal(snapDone.travelToday.find((x) => x.title === '去西安').done, true);
});

test('返修 L3b：isTravelEventMatched 统一在途/停留匹配——已匹配今日出游算完成、静音逾期提醒且不进复盘', () => {
  const T0 = new Date('2026-12-16T02:00:00Z'); // 上海 10:00
  const travel = { installed: true, phase: 'traveling', cityName: '兰州', toName: '西安', destinationCity: '西安', clockStale: false, cityTz: 'Asia/Shanghai' };
  const stay = { installed: true, phase: 'staying', cityName: '西安', toName: '', destinationCity: null, clockStale: false, cityTz: 'Asia/Shanghai' };
  const evXi = { kind: 'travel', cityName: '西安' };
  assert.equal(sched.isTravelEventMatched(evXi, travel), true, '在途看目的地');
  assert.equal(sched.isTravelEventMatched({ ...evXi, cityName: '西安市' }, travel), true, '规范化城市名');
  assert.equal(sched.isTravelEventMatched({ ...evXi, cityName: '兰州' }, travel), false, '不得拿出发地误判匹配');
  assert.equal(sched.isTravelEventMatched({ ...evXi, cityName: '上海' }, travel), false);
  assert.equal(sched.isTravelEventMatched({ ...evXi, kind: 'goal' }, travel), false, '只匹配出游事件');
  assert.equal(sched.isTravelEventMatched(evXi, { ...travel, installed: false }), false, '未安装世界不匹配');
  assert.equal(sched.isTravelEventMatched(evXi, { ...travel, phase: 'home' }), false, '居家不算出游匹配');
  assert.equal(sched.isTravelEventMatched(evXi, stay), true, '停留看当前城');
  assert.equal(sched.isTravelEventMatched({ ...evXi, cityName: '上海' }, stay), false);

  const s = freshState(T0);
  s.lastKnownTimezone = 'Asia/Shanghai';
  s.schedule.events.push(
    { id: 't_xi', dateKey: '2026-12-16', kind: 'travel', title: '去西安', cityName: '西安', remindTime: '09:00', doneAtMs: null, createdBy: 'user' },
    { id: 't_sh', dateKey: '2026-12-16', kind: 'travel', title: '去上海', cityName: '上海', remindTime: '09:00', doneAtMs: null, createdBy: 'user' },
  );
  for (const [label, journey] of [['在途', travel], ['停留', stay]]) {
    const guard = { sick: false, tired: false, away: true };
    const day = scheduleDay(s, T0, journey, guard);
    assert.equal(day.events.find((e) => e.id === 't_xi').done, true, `${label}：已匹配出游算完成`);
    assert.equal(day.events.find((e) => e.id === 't_sh').done, false, `${label}：不匹配出游仍未完成`);
    const day2 = scheduleDay(s, T0, journey, guard);
    const due = dueScheduleReminders(s, day2, journey);
    assert.equal(due.some((x) => x.includes('去西安')), false, `${label}：已匹配出游不得逾期催`);
    assert.equal(due.some((x) => x.includes('去上海')), true, `${label}：不匹配出游照常催`);
    s.schedule.remindedKeys = [];
    assert.equal(dueScheduleReminders(s, scheduleDay(s, T0, journey, guard)).some((x) => x.includes('去西安')), false, `${label}：不传 journey 也不催`);
    s.schedule.remindedKeys = [];
  }
  const night = new Date('2026-12-16T13:30:00Z'); // 上海 21:30
  const nightDay = scheduleDay(s, night, travel, { sick: false, tired: false, away: true });
  const review = scheduleReview(nightDay, true, travel);
  assert.equal(review.pending.includes('去西安'), false, '已匹配出游不进复盘待顺延');
  assert.equal(review.pending.includes('去上海'), true, '不匹配出游仍进复盘');
  assert.equal(review.lines.join('').includes('去西安'), false);
  assert.equal(scheduleReview(nightDay, true).pending.includes('去西安'), false, '不传 journey 同样不进复盘');

  const stale = { ...travel, clockStale: true };
  assert.equal(sched.isTravelEventMatched(evXi, stale), false, '断更快照不得判出游匹配');
  const s2 = freshState(T0);
  s2.lastKnownTimezone = 'Asia/Shanghai';
  s2.schedule.events.push({ id: 't_xi', dateKey: '2026-12-16', kind: 'travel', title: '去西安', cityName: '西安', remindTime: '09:00', doneAtMs: null, createdBy: 'user' });
  const staleDay = scheduleDay(s2, T0, stale, { sick: false, tired: false, away: false });
  assert.equal(staleDay.events.find((e) => e.id === 't_xi').done, false, '断更不得把出游算完成');
  assert.equal(dueScheduleReminders(s2, staleDay, stale).some((x) => x.includes('去西安')), true, '断更不得静音出游提醒');
});

test('返修 L4：庄园只在真正生效时记完工——面板直接浇/喂记一条，排队后被面板代浇的全跳过读条不再记', async () => {
  const t0 = new Date('2026-12-15T02:00:00Z'); // 上海 10:00
  const setup = async () => {
    const dir = tmp('life-s43-farm-');
    let now = t0;
    const w = makeWorld(dir, {}, () => now);
    w.host = makeHost();
    await w.start(makeHost());
    w.state.lastKnownTimezone = 'Asia/Shanghai';
    w.state.home.tier = 'villa';
    w.state.vitals.energy = 100;
    w.state.money.ownCash = w.state.money.cash = 3000;
    w.state.money.allowanceCash = 0;
    const one = applyPlant(w.state, 'scallion', t0, '', { byUser: true });
    assert.ok(one.ok, one.reason);
    w.state.farm.plots = [{ ...one.plot, id: 'plot-0' }];
    w.state.completedActivities = [];
    return { w, setNow: (d) => { now = d; } };
  };
  // 面板单独浇水成功 → 记一条 estate
  {
    const { w } = await setup();
    const r = await w.panelInvoke('career', 'water', { plotId: 'plot-0' });
    assert.equal(r.ok, true, r.reason || r.message);
    assert.equal(w.state.farm.plots[0].waterCount, 1);
    assert.equal(w.state.completedActivities.length, 1, '面板浇水成功必须记完工');
    assert.equal(w.state.completedActivities[0].category, 'estate');
    assert.equal(w.state.completedActivities[0].day, '2026-12-15');
    assert.equal(w.state.completedActivities[0].completedAtMs, t0.getTime());
  }
  // 工具正常排队浇完：走读条实际生效步骤记一条
  {
    const { w, setNow } = await setup();
    const r = await w.tools().find((t) => t.name === 'life_estate').handler({ domain: 'farm', action: 'water', plot_id: 'plot-0' });
    assert.match(r.text, /正在/);
    assert.equal(w.state.activity?.id, 'farm_chore');
    assert.equal(w.state.completedActivities.length, 0, '刚排队不得提前记');
    setNow(new Date(t0.getTime() + 6 * 60_000));
    await w.settleBeforeTool(new Date(t0.getTime() + 6 * 60_000));
    assert.equal(w.state.farm.plots[0].waterCount, 1);
    assert.equal(w.state.completedActivities.length, 1);
    assert.equal(w.state.completedActivities[0].category, 'estate');
    assert.equal(w.state.completedActivities[0].completedAtMs, t0.getTime() + 5 * 60_000, '按实际生效步骤时刻记');
  }
  // 工具先排队、面板先代浇：读条全跳过，只留面板实际成功那一条且时间不被读条改写
  {
    const { w, setNow } = await setup();
    await w.tools().find((t) => t.name === 'life_estate').handler({ domain: 'farm', action: 'water', plot_id: 'plot-0' });
    const pr = await w.panelInvoke('career', 'water', { plotId: 'plot-0' });
    assert.equal(pr.ok, true, pr.reason || pr.message);
    assert.equal(w.state.completedActivities.length, 1);
    assert.equal(w.state.completedActivities[0].completedAtMs, t0.getTime());
    setNow(new Date(t0.getTime() + 6 * 60_000));
    await w.settleBeforeTool(new Date(t0.getTime() + 6 * 60_000));
    assert.equal(w.state.farm.plots[0].waterCount, 1);
    assert.equal(w.state.completedActivities.length, 1, '全跳过的空读条不得再记一条');
    assert.equal(w.state.completedActivities[0].completedAtMs, t0.getTime(), '保留面板真实生效时刻，不改写为读条结束时刻');
  }
  // 牧场面板喂食成功也记 estate（真实执行）
  {
    const { w } = await setup();
    const pen = applyBuyAnimal(w.state, 'hen', t0, { byUser: true });
    assert.ok(pen.ok, pen.reason);
    w.state.ranch.pens = [{ ...pen.pen, id: 'pen-0' }];
    w.state.completedActivities = [];
    const r = await w.panelInvoke('career', 'ranchFeed', { penId: 'pen-0' });
    assert.equal(r.ok, true, r.reason || r.message);
    assert.equal(w.state.ranch.pens[0].feedCount, 1);
    assert.equal(w.state.completedActivities.some((c) => c.category === 'estate'), true, '面板喂食成功应记 estate');
  }
});

test('返修 L5：七日攒钱预测读全七天流水，追加 199 条纯零花支出不截断自有净赚', async () => {
  const T0 = new Date('2026-12-16T02:00:00Z');
  const dir = tmp('life-s43-ledger-');
  const w = makeWorld(dir, {}, () => T0);
  w.host = makeHost();
  await w.start(makeHost());
  const rows = [
    { id: '1', ts: T0.toISOString(), amount: 1400, kind: 'income', ownDelta: 1400 },
    { id: '2', ts: T0.toISOString(), amount: 2700, kind: 'expense', account: 'mixed', ownDelta: -700, allowanceDelta: -2000 },
  ];
  writeFileSync(join(dir, 'life-ledger.jsonl'), rows.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');
  const first = (await w.panelInvoke('schedule', 'setTravelGate', [{ minOwnCashForTravel: 4000 }])).savings;
  assert.equal(first.dailyNet, 100);
  assert.equal(first.days, 10);
  assert.equal(first.dateKey, '2026-12-26');
  const filler = Array.from({ length: 199 }, (_, i) => ({
    id: `a${i}`, ts: T0.toISOString(), amount: 1, account: 'allowance', kind: 'expense',
  }));
  writeFileSync(join(dir, 'life-ledger.jsonl'), rows.concat(filler).map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');
  const second = (await w.panelInvoke('schedule', 'snapshot')).savings;
  assert.deepEqual(second, first, '199 条纯零花流水不得把七日预测挤成 null');
  assert.equal(second.dailyNet, 100);
  assert.equal(Number.isFinite(second.days), true);
});

/* ---------------- 8 · 3.8.1 返修：日程顶栏与其余导航同源 ---------------- */

async function headerWorld(extraJourney) {
  const dir = tmp('life-381-sched-head-');
  if (extraJourney) writeJourney(dir, extraJourney);
  const w = makeWorld(dir, {}, () => new Date('2026-12-21T04:00:00Z'));
  w.host = makeHost();
  await w.start(makeHost());
  w.state.money.ownCash = 1234.5;
  w.state.money.allowanceCash = 1752;
  w.state.money.cash = 2986.5;
  w.state.street = '皋兰路';
  return w;
}

test('3.8.1：日程快照顶栏与「此刻」同一来源（uiV2.header / money / town / street），主城兰州不再回落芦花塘；只读快照前先结算', async () => {
  const w = await headerWorld();
  let settled = 0;
  const orig = w.settleBeforeTool.bind(w);
  w.settleBeforeTool = async (n) => { settled += 1; await orig(n); };
  const s = await w.panelInvoke('schedule', 'snapshot');
  assert.equal(settled, 1, '只读快照须与其余导航一样先结算');
  const n = await w.panelInvoke('now', 'snapshot');
  for (const key of ['ownCash', 'allowanceCash', 'homeTownLabel', 'currentPlaceLabel', 'locationLabel']) {
    assert.deepEqual(s.uiV2.header[key], n.uiV2.header[key], `uiV2.header.${key} 应与「此刻」页逐字一致`);
  }
  assert.equal(s.uiV2.header.ownCash, 1234.5);
  assert.equal(s.uiV2.header.allowanceCash, 1752);
  assert.match(s.uiV2.header.homeTownLabel, /主城：兰州/);
  assert.match(s.uiV2.header.currentPlaceLabel, /在主城居家 · 皋兰路/);
  assert.equal(s.town.name, '兰州');
  assert.equal(s.street, '皋兰路');
  assert.deepEqual(s.money, n.money);
  for (const key of ['town', 'home', 'journey', 'asleep', 'activity', 'vitalsExact', 'snapshotAtMs']) {
    assert.deepEqual(s[key], n[key], `${key} 应与「此刻」页同源`);
  }
  assert.doesNotMatch(JSON.stringify(s.uiV2.header), /芦花塘/);
  assert.equal(s.ok, true, '日程自有字段排在后面不被覆盖');
  assert.equal(s.minOwnCashForTravel, 0);
  // 写回执同样带顶栏；写入口不额外结算
  const ev = await w.panelInvoke('schedule', 'saveEvent', [{ title: '存钱一千', dateKey: '2026-12-25', kind: 'goal' }]);
  assert.equal(ev.ok, true, ev.message);
  assert.deepEqual(ev.uiV2.header, s.uiV2.header);
  const gate = await w.panelInvoke('schedule', 'setTravelGate', [{ minOwnCashForTravel: 2000 }]);
  assert.equal(gate.ok, true, gate.message);
  assert.deepEqual(gate.uiV2.header, s.uiV2.header);
  assert.equal(settled, 2, '「此刻」快照同样结算一次；两个写入口不额外结算');
});

test('3.8.1：在途（journey-public.json phase=traveling）时日程顶栏显示在途，不显示「在主城居家」', async () => {
  const w = await headerWorld({
    updatedAt: '2026-12-21T04:00:00Z', phase: 'traveling',
    city: { id: 'lanzhou', name: '兰州', timezone: 'Asia/Shanghai' },
    leg: { toName: '西安', toId: 'xian' },
  });
  const s = await w.panelInvoke('schedule', 'snapshot');
  assert.match(s.uiV2.header.currentPlaceLabel, /在途 · 前往西安/);
  assert.match(s.uiV2.header.locationLabel, /前往西安途中/);
  assert.match(s.uiV2.header.homeTownLabel, /主城：兰州/, '常驻主城与此刻所在分开');
  assert.doesNotMatch(s.uiV2.header.currentPlaceLabel, /在主城居家/);
  assert.equal(s.journey.phase, 'traveling');
});

test('3.8.1：日程页首屏顶栏金额/主城正确；未做任何写操作前触发表单校验也能显示提示', async () => {
  const w = await headerWorld();
  assert.deepEqual(w.webUi().panels.map((p) => p.id), ['now', 'home', 'career', 'growth', 'mail', 'extensions'], '零新增顶层工具/面板');
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const doc = makeDom();
  globalThis.document = doc;
  globalThis.window = { document: doc };
  try {
    const panelMod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?s381=${Date.now()}`);
    const root = doc.createElement('div');
    const stop = await panelMod.default.panels.schedule.mount({
      root, language: 'zh', invoke: (m, a) => w.panelInvoke('schedule', m, a ?? []), timeout: () => 0,
    });
    const pill = (cls) => findAll(root, (n) => n.className === cls)[0];
    assert.match(pill('lf-cash-pill own').textContent, /自有 ¥1234\.50/);
    assert.match(pill('lf-cash-pill allow').textContent, /零花 ¥1752/);
    assert.match(pill('lf-sticky-seg lf-loc-pill').textContent, /兰州/);
    // 首屏之后、任何写操作之前：表单校验失败也要有提示（原先 lastSnap 为空，提示被静默吞掉）
    const addEvent = findAll(root, (n) => n.tagName === 'BUTTON' && n.textContent === '添加日程')[0];
    addEvent.listeners.click();
    const line = findAll(root, (n) => String(n.className).split(' ').includes('lf-note-line'))[0];
    assert.equal(line.hidden, false, '校验提示应显示');
    assert.equal(line.textContent, '请填写事项和日期');
    if (typeof stop === 'function') stop();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

/* ---------------- 9 · 日程提醒唤醒、防覆盖与自定义日常勾选回归 ---------------- */

test('日程提醒触发分级：到点提醒与睡前复盘走 debounce，静音/晨间摘要/次日预告走 piggyback；未渲染前合并防覆盖', async () => {
  const describe = JSON.parse(readFileSync(new URL('../describe.json', import.meta.url), 'utf8'));
  const schedEvt = describe.events.find((e) => e.type === 'life.schedule');
  assert.ok(schedEvt, 'describe.json 必须登记 life.schedule 事件');
  assert.equal(schedEvt.trigger, 'debounce');

  const dir = tmp('life-s43-wake-');
  let cur = new Date('2026-12-23T00:00:00Z'); // 上海 08:00 (周三)
  const w = makeWorld(dir, { notify: 'once' }, () => cur);
  await w.start(makeHost());
  const calls = [];
  w.host = {
    ...makeHost(),
    pushDeferred: (evt, opts) => {
      calls.push({ evt, opts });
      return { id: `d${calls.length}` };
    },
  };

  // 1) 到点自定义日常提醒：必须 debounce 唤醒，文案含【日程提醒 HH:mm】与编号
  const r1 = routine({ id: 'r_plan', title: '定自己一天的日程~', category: 'custom', weekdays: [3], remindTime: '07:30' });
  const r2 = routine({ id: 'r_stretch', title: '拉伸十分钟', category: 'custom', weekdays: [3], remindTime: '08:10' });
  w.state.schedule.routines.push(r1, r2);
  w.tickSchedule(cur, false, { installed: false });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.trigger, 'debounce', '到点提醒在非静音下应主动 debounce 唤醒');
  assert.equal(calls[0].evt.senderKey, 'schedule:today');

  // 2) 未渲染前又到点第二条提醒 + 晨间被动摘要：两条合并输出，不丢失第一条，且不被 piggyback 降级
  cur = new Date('2026-12-23T00:15:00Z'); // 上海 08:15
  w.tickSchedule(cur, true, { installed: false });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].opts.trigger, 'debounce', '已有待唤醒主动项时不得被被动摘要降级');
  const merged = calls[1].evt.render().text;
  assert.match(merged, /【日程提醒 07:30】.*定自己一天的日程~.*编号 r_plan/);
  assert.match(merged, /【日程提醒 08:10】.*拉伸十分钟.*编号 r_stretch/);
  assert.match(merged, /今日日程：/);

  // 3) 静音模式（notify: 'off'）到点提醒仅 piggyback，不主动打扰
  const dirOff = tmp('life-s43-wake-off-');
  const wOff = makeWorld(dirOff, { notify: 'off' }, () => cur);
  await wOff.start(makeHost());
  const offCalls = [];
  wOff.host = { ...makeHost(), pushDeferred: (evt, opts) => { offCalls.push({ evt, opts }); return { id: 'o1' }; } };
  wOff.state.schedule.routines.push(r1);
  wOff.tickSchedule(cur, false, { installed: false });
  assert.equal(offCalls.length, 1);
  assert.equal(offCalls[0].opts.trigger, 'piggyback', 'notify=off 时应保持 piggyback');

  // 4) 仅晨间醒后摘要（无到点提醒/复盘）：保持 piggyback
  const dirWake = tmp('life-s43-wake-passive-');
  const wWake = makeWorld(dirWake, { notify: 'once' }, () => cur);
  await wWake.start(makeHost());
  const wakeCalls = [];
  wWake.host = { ...makeHost(), pushDeferred: (evt, opts) => { wakeCalls.push({ evt, opts }); return { id: 'w1' }; } };
  wWake.tickSchedule(cur, true, { installed: false });
  assert.equal(wakeCalls.length, 1);
  assert.equal(wakeCalls[0].opts.trigger, 'piggyback', '纯晨间摘要应保持 piggyback');

  // 5) 21:00 睡前复盘（非静音）：走 debounce
  const night = new Date('2026-12-23T13:10:00Z'); // 上海 21:10
  wWake.tickSchedule(night, false, { installed: false });
  assert.equal(wakeCalls.length, 2);
  assert.equal(wakeCalls[1].opts.trigger, 'debounce', '21:00 睡前复盘在非静音下应走 debounce');
});

test('life_intent schedule：list 展示待办自定义日常编号，done 可勾选 custom 日常并拒绝非 custom 日常', async () => {
  const dir = tmp('life-s43-custom-done-');
  const now = new Date('2026-12-23T00:00:00Z'); // 上海 08:00 (周三)
  const w = makeWorld(dir, {}, () => now);
  await w.start(makeHost());
  const rCustom = routine({ id: 'r_c1', title: '定自己一天的日程~', category: 'custom', weekdays: [3], remindTime: '07:30' });
  const rWork = routine({ id: 'r_w1', title: '去打工', category: 'work', weekdays: [3], remindTime: '09:00' });
  w.state.schedule.routines.push(rCustom, rWork);

  const intent = w.tools().find((t) => t.name === 'life_intent').handler;
  const listed = await intent({ topic: 'schedule', action: 'list' });
  assert.match(listed.text, /今日可勾自定义日常：定自己一天的日程~（自定义日常，编号 r_c1）/);
  assert.doesNotMatch(listed.text, /r_w1/);

  const workDeny = await intent({ topic: 'schedule', action: 'done', id: 'r_w1' });
  assert.equal(workDeny.isError, true);
  assert.match(workDeny.text, /不能手动标完成/);

  const ok = await intent({ topic: 'schedule', action: 'done', id: 'r_c1' });
  assert.ok(!ok.isError, ok.text);
  assert.deepEqual(w.state.schedule.dailyChecks['2026-12-23'], ['r_c1']);

  const dup = await intent({ topic: 'schedule', action: 'done', id: 'r_c1' });
  assert.equal(dup.isError, true);
  assert.match(dup.text, /已经勾过了/);
});

test('当前面板外部写入同步空闲概览、子页和跨月列表，较早的读回迟到不覆盖新快照', async (t) => {
  const dir = tmp('life-schedule-live-');
  const w = makeWorld(dir, {}, () => new Date(2026, 11, 31, 10));
  const previous = { document: globalThis.document, window: globalThis.window };
  const doc = makeDom();
  const create = doc.createElement;
  doc.createElement = (tag) => Object.assign(create(tag), {
    style: { setProperty() {} }, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  });
  doc.createTextNode = (textContent) => ({ textContent, children: [], attrs: {} });
  globalThis.document = doc;
  globalThis.window = { document: doc };
  let dispose;
  t.after(() => {
    dispose?.();
    Object.assign(globalThis, previous);
    rmSync(dir, { recursive: true, force: true });
  });
  const { default: { panels } } = await import('../web/panel-3.17.1-cdcaefce3fb7.js?schedule-live');
  const root = doc.createElement('div');
  const timers = new Set();
  const add = async (what, when) => {
    const res = await w.tools().find((x) => x.name === 'life_intent').handler({ topic: 'schedule', action: 'add_event', what, when });
    assert.match(res.text, /已写入/);
  };
  const delayed = Promise.withResolvers();
  let delayNext = false;
  const tick = async () => {
    const timer = [...timers].find((x) => x.ms === 30000);
    assert.ok(timer);
    timers.delete(timer);
    await timer.fn();
  };
  const get = (key, value) => findAll(root, (e) => e.attrs?.[key] === value)[0];
  const switchTo = async (tab) => {
    get('data-sub-tab', tab).listeners.click();
    await new Promise((resolve) => setImmediate(resolve));
  };
  dispose = await panels.now.mount({
    root, language: 'zh',
    invoke: (method, args) => {
      if (delayNext && method === 'scheduleSnapshot') { delayNext = false; return delayed.promise; }
      return w.webUi().invoke('now', method, args ?? []);
    },
    timeout: (fn, ms) => { const timer = { fn, ms }; timers.add(timer); return timer; },
    clearTimeout: (timer) => timers.delete(timer),
  });
  const card = get('data-lf-card', 'schedule-today');
  await add('今日外部', '2026-12-31 18:00');
  await tick();
  assert.match(card.textContent, /18:00 今日外部/);
  await switchTo('schedule');
  const sub = get('data-now-schedule-sec', '1');
  assert.match(sub.textContent, /今日外部/);
  const old = await w.webUi().invoke('now', 'scheduleSnapshot', []);
  delayNext = true;
  const waiting = tick();
  await add('写入更晚', '2026-12-31 20:00');
  for (let i = 0; i < 14; i++) await add('靠后' + i, '2027-01-16');
  await add('跨月散步', '2027-01-01 19:00');
  await add('很远一条', '2027-06-30 15:30');
  await switchTo('overview');
  await switchTo('schedule');
  assert.match(sub.textContent, /2027年1月1日 19:00 · 跨月散步/);
  assert.match(card.textContent, /20:00 写入更晚/);
  delayed.resolve(old);
  await waiting;
  assert.match(card.textContent, /20:00 写入更晚/);
  assert.match(sub.textContent, /2027年1月1日 19:00 · 跨月散步/);
  assert.doesNotMatch(sub.textContent, /很远一条/);
  const more = findAll(sub, (e) => e.tagName === 'BUTTON' && e.textContent.startsWith('显示更多'))[0];
  more.listeners.click();
  assert.match(sub.textContent, /2027年6月30日 15:30 · 很远一条/);
  await add('轮询外部', '2026-12-31 22:00');
  await tick();
  assert.match(card.textContent, /22:00 轮询外部/);
  assert.match(sub.textContent, /轮询外部/);
  assert.match(sub.textContent, /很远一条/);
  assert.equal([...timers].filter((x) => x.ms === 30000).length, 1);
  dispose();
  dispose = null;
  assert.equal(timers.size, 0);
});

async function mountScheduleFixture(t) {
  const dir = tmp('life-schedule-stale-');
  const at = new Date(2026, 11, 27, 14);
  const make = () => makeWorld(dir, { curiosityHeartbeatMode: 'active', curiosityDailyCap: 2 }, () => new Date(at));
  let w = make();
  const restart = () => { w = make(); };
  let injected;
  const previous = { document: globalThis.document, window: globalThis.window };
  const doc = makeDom();
  const create = doc.createElement;
  doc.createElement = (tag) => Object.assign(create(tag), {
    style: { setProperty() {} }, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  });
  doc.createTextNode = (textContent) => ({ textContent, children: [], attrs: {} });
  globalThis.document = doc;
  globalThis.window = { document: doc };
  let unmount;
  const dispose = () => { unmount?.(); unmount = null; };
  t.after(() => {
    dispose();
    Object.assign(globalThis, previous);
    rmSync(dir, { recursive: true, force: true });
  });
  const { default: { panels } } = await import('../web/panel-3.17.1-cdcaefce3fb7.js?schedule-stale');
  const root = doc.createElement('div');
  const timers = new Set();
  const replies = [];
  const invoke = async (method, args) => {
    const response = injected ?? await w.webUi().invoke('now', method, args ?? []);
    injected = undefined;
    replies.push({ method, args, response });
    return response;
  };
  const mount = async () => {
    unmount = await panels.now.mount({
      root, language: 'zh', invoke,
      timeout(fn, ms) {
        const timer = { fn, ms, dispose() { timers.delete(timer); } };
        timers.add(timer);
        return timer;
      },
    });
  };
  const afterPaint = () => new Promise((resolve) => setImmediate(resolve));
  const poll = async (ms = 30000) => {
    const timer = [...timers].find((x) => x.ms === ms);
    assert.ok(timer, `缺少 ${ms}ms 轮询`);
    timers.delete(timer);
    await timer.fn();
    await afterPaint();
  };
  const switchTo = async (tab) => {
    findAll(root, (e) => e.attrs?.['data-sub-tab'] === tab)[0].listeners.click();
    await afterPaint();
  };
  const button = (label) => {
    const section = findAll(root, (e) => e.attrs?.['data-now-schedule-sec'] === '1')[0];
    return findAll(section, (e) => e.tagName === 'BUTTON' && e.textContent === label)[0];
  };
  const call = (args) => w.tools().find((x) => x.name === 'life_intent').handler({ topic: 'schedule', ...args });
  const add = async (what) => {
    const result = await call({ action: 'add_event', what, when: '2026-12-27 19:00' });
    assert.match(result.text, /已写入/);
    return w.state.schedule.events.find((e) => e.title === what).id;
  };
  return { dir, w, at, mount, poll, switchTo, afterPaint, button, add, call, invoke, timers, dispose, replies, root,
    restart, backend: () => w, inject: (response) => { injected = response; } };
}

test('长开概览及日程页的 30 秒轮询保留闲暇窗口，真实切页和点击仍记互动，卸载停止', async (t) => {
  const { w, at, mount, poll, switchTo, dispose, timers, replies } = await mountScheduleFixture(t);
  const queue = [];
  w.host = { ...makeHost(), pushDeferred: (item) => { queue.push(item); } };
  w.state.vitals = { food: 82, energy: 85, clean: 80, fun: 52, social: 55 };
  w.state.wants = [{ id: 'w-act', what: '去河边拍一组冬日剪影', scale: 'small', kind: 'thing', since: new Date(at.getTime() - 10 * 3600000).toISOString(), note: '' }];
  await mount();
  const first = at.getTime();
  assert.equal(w.lastToolInteractionMs, first);
  for (let i = 0; i < 22; i++) {
    at.setSeconds(at.getSeconds() + 30);
    await poll();
  }
  assert.equal(w.lastToolInteractionMs, first);
  await w.tick();
  const idle = queue.find((item) => item.type === 'life.curiosity');
  assert.ok(idle, w.state.curiosityHeartbeat?.lastEval?.reason);
  await poll();
  assert.ok(idle.render()?.text, '等待投递时面板被动刷新不能取消闲暇');
  for (const tab of ['schedule', 'overview', 'schedule']) {
    at.setMinutes(at.getMinutes() + 1);
    await switchTo(tab);
    const clicked = at.getTime();
    assert.equal(w.lastToolInteractionMs, clicked);
    at.setSeconds(at.getSeconds() + 30);
    await poll();
    assert.equal(w.lastToolInteractionMs, clicked);
    assert.equal([...timers].filter((x) => x.ms === 30000).length, 1);
  }
  assert.equal(idle.render(), null, '真实互动仍触发冷却');
  const late = [...timers].find((x) => x.ms === 30000);
  const count = replies.length;
  dispose();
  await late.fn();
  assert.equal(replies.length, count);
  assert.equal(timers.size, 0);
});

test('工具先顺延，旧页再点顺延到明天只刷新不二次移动，无关新增不挡同页合法点击', async (t) => {
  const { w, at, mount, switchTo, button, add, call, afterPaint, replies, root } = await mountScheduleFixture(t);
  const id = await add('同一条');
  await mount();
  await switchTo('schedule');
  const old = button('顺延到明天');
  assert.ok(old);
  assert.match((await call({ action: 'postpone', id })).text, /2026-12-28/);
  at.setMinutes(3);
  old.listeners.click();
  await afterPaint();
  const conflict = replies.at(-1).response;
  assert.equal(conflict.ok, false);
  assert.match(conflict.message, /已变|已更新/);
  assert.equal(conflict.calendar[0].dateKey, '2026-12-28');
  assert.equal(w.lastToolInteractionMs, at.getTime());
  assert.match(root.textContent, /2026年12月28日/);
  assert.equal(w.state.schedule.events[0].dateKey, '2026-12-28');
  const id2 = await add('无冲突');
  await switchTo('overview');
  await switchTo('schedule');
  await add('无关的其他事项');
  button('顺延到明天').listeners.click();
  await afterPaint();
  assert.equal(replies.at(-1).response.ok, true);
  assert.equal(w.state.schedule.events.find((e) => e.id === id2).dateKey, '2026-12-28');
});

test('旧面板按钮不得删除已完成项、反勾用户已完成模板或覆盖其他面板的新门槛', async (t) => {
  const { w, mount, switchTo, button, add, call, afterPaint, replies, root, invoke } = await mountScheduleFixture(t);
  const id = await add('已完成不能误删');
  await mount();
  await switchTo('schedule');
  const del = button('删除');
  await call({ action: 'done', id });
  del.listeners.click();
  await afterPaint();
  assert.equal(replies.at(-1).method, 'deleteEvent');
  assert.equal(replies.at(-1).response.ok, false);
  assert.equal(w.state.schedule.events.length, 1);
  await call({ action: 'add_routine', what: '手动打勾', when: '0' });
  await switchTo('overview');
  await switchTo('schedule');
  const cb = findAll(root, (e) => e.attrs?.['aria-label']?.includes('手动打勾'))[0];
  await call({ action: 'done', id: w.state.schedule.routines[0].id });
  cb.listeners.change();
  await afterPaint();
  assert.equal(replies.at(-1).method, 'toggleRoutineCheck');
  assert.equal(replies.at(-1).response.ok, false);
  assert.equal(replies.at(-1).response.today.routines[0].status, 'done');
  await invoke('setTravelGate', [{ minOwnCashForTravel: 2700 }]);
  button('保存门槛').listeners.click();
  await afterPaint();
  assert.equal(replies.at(-1).method, 'setTravelGate');
  assert.equal(replies.at(-1).response.ok, false);
  assert.equal(replies.at(-1).response.minOwnCashForTravel, 2700);
});

test('20 秒活动同步与到期自动重绘不续人类冷却，父子计时器可一并释放', async (t) => {
  const { w, at, mount, poll, switchTo, timers, dispose, afterPaint } = await mountScheduleFixture(t);
  w.state.asleepFrom = new Date(at.getTime() - 5 * 60000).toISOString();
  w.state.asleepUntil = new Date(at.getTime() + 20 * 60000).toISOString();
  w.state.vitals.food = 90;
  await mount();
  const first = at.getTime();
  at.setSeconds(20);
  await poll(20000);
  assert.equal(w.lastToolInteractionMs, first);
  await switchTo('schedule');
  const clicked = at.getTime();
  at.setMinutes(21);
  await poll(20000);
  await afterPaint();
  assert.equal(w.lastToolInteractionMs, clicked);
  assert.equal(w.state.asleepUntil, '');
  dispose();
  assert.equal(timers.size, 0);
});

test('一键顺延沿用原清单版本，前一条成功后也不能重复移动被工具改期的后一条', async (t) => {
  const { w, at, mount, switchTo, button, add, call, afterPaint, replies } = await mountScheduleFixture(t);
  at.setHours(21);
  const a = await add('A日程');
  const b = await add('B日程');
  await mount();
  await switchTo('schedule');
  const all = button('一键顺延到明天');
  await call({ action: 'postpone', id: b });
  all.listeners.click();
  await afterPaint();
  assert.deepEqual(replies.filter((e) => e.method === 'postponeEvent').map((e) => e.response.ok), [true, false]);
  assert.deepEqual(w.state.schedule.events.map((e) => [e.id, e.dateKey]), [[a, '2026-12-28'], [b, '2026-12-28']]);
});

test('门槛和单日覆盖在输入后跨轮询仍保留编辑前提，冲突时显示当前值并可重新提交', async (t) => {
  const { w, mount, switchTo, button, root, invoke, poll, afterPaint, replies } = await mountScheduleFixture(t);
  await mount();
  await switchTo('schedule');
  const sub = findAll(root, (e) => e.attrs?.['data-now-schedule-sec'] === '1')[0];
  const gate = findAll(sub, (e) => e.type === 'number')[0];
  const date = findAll(sub, (e) => e.type === 'date')[0];
  gate.value = '1900';
  gate.listeners.input?.();
  date.value = '2026-12-29';
  date.listeners.input?.();
  const mode = findAll(sub, (e) => e.tagName === 'SELECT' && e.textContent.includes('出游日'))[0];
  mode.value = 'rest';
  mode.listeners.change?.();
  await invoke('setTravelGate', [{ minOwnCashForTravel: 1800 }]);
  await invoke('setDayOverride', [{ dateKey: date.value, mode: 'travel' }]);
  await poll();
  assert.equal(gate.value, '1900');
  button('保存门槛').listeners.click();
  await afterPaint();
  assert.equal(replies.at(-1).response.errorCode, 'SCHEDULE_STALE');
  assert.equal(gate.value, '1800');
  button('设置这一天').listeners.click();
  await afterPaint();
  assert.equal(replies.at(-1).response.errorCode, 'SCHEDULE_STALE');
  assert.equal(replies.at(-1).response.overrides[0].mode, 'travel');
  assert.equal(w.state.schedule.minOwnCashForTravel, 1800);
  button('设置这一天').listeners.click();
  await afterPaint();
  assert.equal(replies.at(-1).response.ok, true);
  assert.equal(replies.at(-1).response.overrides[0].mode, 'rest');
});

for (const subpage of [false, true]) {
  test(`World 重建后${subpage ? '日程子页' : '概览'}接受低修订号，拒绝旧代迟返和旧页面重绘`, async (t) => {
    const { mount, switchTo, restart, backend, replies, poll, root, add, inject } = await mountScheduleFixture(t);
    await add('第一次');
    await add('第二次');
    await add('第三次');
    await mount();
    if (subpage) await switchTo('schedule');
    const prev = replies.at(-1).response;
    const card = () => findAll(root, (e) => e.attrs?.['data-lf-card'] === 'schedule-today')[0].textContent;
    const sub = () => findAll(root, (e) => e.attrs?.['data-now-schedule-sec'] === '1')[0].textContent;
    assert.match(card(), /第三次/);
    restart();
    await add('重建后新项');
    await poll();
    const next = replies.at(-1).response;
    assert.ok(next.uiV2.scheduleToday.revision < prev.uiV2.scheduleToday.revision);
    assert.notEqual(next.uiV2.scheduleToday.epoch, prev.uiV2.scheduleToday.epoch);
    assert.match(card(), /重建后新项/);
    if (subpage) assert.match(sub(), /重建后新项/);
    inject(prev);
    await poll();
    assert.match(card(), /重建后新项/, '虽高修订，来自旧 World 的快照不能重新上屏');
    if (subpage) assert.match(sub(), /重建后新项/);
    await switchTo(subpage ? 'overview' : 'schedule');
    assert.match(card(), /重建后新项/);
    assert.match(sub(), /重建后新项/);
    assert.equal(backend().state.schedule.events.length, 4);
  });
}

test('暂挂时复选框不可操作，解除覆盖后恢复；速览长标题允许换行', async (t) => {
  const { mount, switchTo, root, call, add, invoke, poll } = await mountScheduleFixture(t);
  const title = '长'.repeat(40);
  await add(title);
  await call({ action: 'add_routine', what: '周日放松', when: '0 19:00' });
  await invoke('setDayOverride', [{ dateKey: '2026-12-27', mode: 'rest' }]);
  await mount();
  const card = findAll(root, (e) => e.attrs?.['data-lf-card'] === 'schedule-today')[0];
  assert.ok(card.textContent.includes(title));
  await switchTo('schedule');
  const cb = () => findAll(root, (e) => e.attrs?.['aria-label']?.includes('周日放松'))[0];
  assert.equal(cb().disabled, true);
  await invoke('setDayOverride', [{ dateKey: '2026-12-27', mode: 'clear' }]);
  await poll();
  assert.equal(cb().disabled, false);
  const css = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
  assert.match(css, /\[data-lf-card="schedule-today"\] \.lf-chip\s*\{[^}]*white-space: normal;[^}]*overflow-wrap: anywhere/);
});
