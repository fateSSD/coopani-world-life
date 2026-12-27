import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import LIFE, { LifeWorld } from '../src/index.ts';
import { creditWallet } from '../src/wallet.ts';
import { herLocalMoment, readJourney } from '../src/bridge.ts';
import { emptySchedule, recordCompletedActivity, scheduleFocus } from '../src/schedule.ts';
import { StateStore } from '../src/state.ts';
import { assertScheduleSnapshot } from './fixtures/schedule-contract.mjs';

function fixture(t, at = new Date(2026, 11, 27, 10)) {
  const dataDir = mkdtempSync(join(tmpdir(), 'life-schedule-write-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const create = () => new LifeWorld({
    dataDir, cfg: { ...LIFE.defaults(), enabled: true, weatherMode: 'builtin' },
    botName: '合成鱼', now: () => new Date(at),
  });
  const w = create();
  const intent = (args) => w.tools().find((tool) => tool.name === 'life_intent').handler(args);
  const call = (args = {}) => intent({ topic: 'schedule', ...args });
  const add = (what, when, extra) => call({ action: 'add_event', what, when, ...extra });
  const weekly = (what, when, extra) => call({ action: 'add_routine', what, when, ...extra });
  const panel = (method = 'scheduleSnapshot', args) => w.webUi().invoke('now', method, args ? [args] : []);
  const store = new StateStore(dataDir);
  const disk = () => JSON.parse(readFileSync(store.file, 'utf8'));
  return { w, call, intent, add, weekly, panel, dataDir, create, disk, store, at };
}
const getId = (res) => {
  assert.ok(!res.failed && !res.isError, res.text);
  const id = /编号 ([A-Za-z0-9_-]+)/.exec(res.text)?.[1];
  assert.ok(id, res.text);
  return id;
};
const rejected = (res, reason) => {
  assert.equal(res.failed, true);
  assert.equal(res.isError, true);
  assert.match(res.text, reason);
  assert.doesNotMatch(res.text, /已写入/);
};

test('正式工具说明与模块模板明确区分日程、愿望、备忘、闹钟和行动，整文件冻结', (t) => {
  const { w } = fixture(t);
  for (const file of ['ENV_PROMPT.md', 'describe.json']) {
    assertScheduleSnapshot(file, readFileSync(new URL(`../${file}`, import.meta.url)));
  }
  const prompt = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8').replaceAll('\r', '').trim();
  assert.equal(LIFE.describe.prompts[0].content, prompt);
  assert.match(prompt, /明确要求写「日程与规划」才用 life_intent\(topic=schedule,action=add_event,what,when=当地YYYY-MM-DD\[ HH:mm\]\)/);
  assert.match(prompt, /每周用add_routine，查用list。沿用前文，只问缺的事项或日期。成功才确认，行动自主。备忘、承诺、闹钟不能代替日程/);
  const tools = w.tools();
  assert.equal(tools.length, 20);
  const { handler, ...tool } = tools.find((x) => x.name === 'life_intent');
  assert.deepEqual(tool, LIFE.describe.tools.find((x) => x.name === tool.name));
  assert.equal(tool.parameters.additionalProperties, false);
  assert.deepEqual(tool.parameters.required, ['topic']);
  assert.match(tool.description, /日程与规划\(schedule\)/);
  assert.match(tool.parameters.properties.action.description, /add_event.*add_routine.*what,when.*list/);
  assert.match(tool.parameters.properties.when.description, /YYYY-MM-DD\[ HH:mm\].*每周.*0周日/);
});

test('只查、漏动作、拒单、误选与确实落盘的回执不同，按编号、日期、状态和面板核对', async (t) => {
  const { w, call, intent, add, panel, disk, create } = fixture(t);
  assert.match((await call()).text, /仅查询，未新增/);
  const fields = { what: '散步', when: '2026-12-28 19:00' };
  for (const args of [fields, { when: fields.when }, { ...fields, action: 'list' }]) {
    assert.match((await call(args)).text, /仅查询，未新增.*action=add_event.*what.*when/);
  }
  for (const topic of ['pledge', 'want', 'habit']) await intent({ topic, ...fields, what: '其他计划' });
  for (const when of [undefined, '明晚七点', '2026-02-29', '2026-12-28T19:00Z', '2026-12-28 24:00']) {
    rejected(await add('散步', when), /YYYY-MM-DD/);
  }
  rejected(await add('', fields.when), /事项/);
  rejected(await add('散步', fields.when, { source: 'unknown' }), /agreement/);
  assert.equal((await panel()).eventCount, 0);
  const res = await add(' 散步 ', fields.when, { source: 'agreement' });
  assert.match(res.text, /已写入 Life 日程与规划.*2026-12-28 19:00.*用户约定/);
  const id = getId(res);
  rejected(await add('散步', '2026-12-28 21:00'), new RegExp(`已有同名.*19:00.*${id}`));
  assert.equal(disk().schedule.events.length, 1);
  assert.equal(disk().schedule.events[0].source, 'agreement');
  assert.equal((await panel()).calendar[0].id, id);
  assert.equal(create().state.schedule.events[0].id, id);
  for (const args of [{}, { id }, { when: '2026-12-28' }]) {
    assert.match((await call({ action: 'list', ...args })).text, new RegExp(`2026-12-28 19:00.*${id}.*散步`));
  }
  assert.match((await w.tools().find((x) => x.name === 'life_status').handler({})).text, /2026-12-28 19:00.*散步/);
  assert.match((await w.tools().find((x) => x.name === 'life_status').handler({})).text, /散步·用户约定/);
  const hint = w.envPromptVars()['life.has'];
  assert.match(hint, /日程未完1项.*schedule\/list/);
  assert.doesNotMatch(hint, /散步/);
  assert.match((await call({ drop: true, id, ...fields })).text, /仅查询，未新增.*action=add_event/);
  assert.equal(disk().schedule.events[0].id, id);
  assert.match((await add('画画', fields.when, { source: 'self' })).text, /自订/);
  assert.match((await add('读书', '2026-12-28')).text, /未定时/);
  assert.equal((await panel('saveEvent', { kind: 'task', title: '散步', dateKey: '2026-12-28' })).ok, false);
  getId(await add('散步', '2026-12-29'));
  rejected(await call({ action: 'postpone', id }), /同名/);
  assert.equal((await panel('postponeEvent', { id })).ok, false);
  assert.equal(disk().schedule.events.find((e) => e.id === id).dateKey, '2026-12-28');
});

test('周模板仅可新增自定义日常，按当地星期、暂挂、手动完成与下一周独立求值', async (t) => {
  const { w, weekly, panel, call, create, disk, at } = fixture(t);
  for (const when of [undefined, [], '每天', '0,0', '7', '1,2,3,4,5,6,0,1', '1,3 24:01', '1,3 7:30', '2026-12-28']) {
    rejected(await weekly('拉伸', when), /星期/);
  }
  for (const extra of [{ id: 'r1' }, { category: 'work' }, { enabled: false }, { autoSuspendWhenAwayOrSick: false },
    { minOwnCashForTravel: 100 }, { kind: 'day_override' }, { done: true }, { createdBy: 'user' }]) {
    rejected(await weekly('拉伸', '0 09:10', extra), /不能|门槛/);
  }
  assert.equal(w.state.schedule.routines.length, 0);
  const res = await weekly('拉伸', '3,0 09:10', { source: 'self' });
  const id = getId(res);
  assert.match(res.text, /周日、周三 09:10.*自订/);
  rejected(await weekly(' 拉伸 ', '1,3 19:00'), /同名/);
  rejected(await call({ action: 'drop', id }), /找不到/);
  rejected(await call({ action: 'postpone', id }), /找不到/);
  const r = disk().schedule.routines[0];
  assert.equal(r.category, 'custom');
  assert.equal(r.autoSuspendWhenAwayOrSick, true);
  assert.equal(r.createdBy, 'pet');
  assert.deepEqual(create().state.schedule.routines[0], r);
  assert.deepEqual((await panel()).routines[0].weekdayNumbers, [0, 3]);
  assert.match((await call({ action: 'list', id })).text, /周日、周三 09:10/);
  assert.match((await call({ action: 'list', when: '2026-12-30' })).text, /周模板.*拉伸/);
  await panel('setDayOverride', { dateKey: '2026-12-27', mode: 'rest' });
  rejected(await call({ action: 'done', id }), /暂挂/);
  await panel('setDayOverride', { dateKey: '2026-12-27', mode: 'clear' });
  assert.equal(getId(await call({ action: 'done', id })), id);
  assert.equal((await panel()).today.routines[0].status, 'done');
  at.setDate(at.getDate() + 1);
  assert.deepEqual((await panel()).today.routines, []);
  at.setDate(at.getDate() + 6);
  assert.equal((await panel()).today.routines[0].status, 'pending');
  assert.equal((await panel('saveRoutine', { ...r, enabled: false })).ok, true);
  assert.equal((await panel()).today.routines.length, 0);
  rejected(await weekly('拉伸', '0'), /同名/);
  for (let i = 1; i < 30; i++) getId(await weekly('日常' + i, '0'));
  rejected(await weekly('再加', '0'), /30/);
  assert.equal(create().state.schedule.routines.length, 30);
  const legacy = { ...r, id: 'r31', title: '原有超额模板' };
  delete legacy.source;
  delete legacy.createdBy;
  w.state.schedule.routines.push(legacy);
  w.store.save(w.state);
  w.state = create().state;
  assert.equal(w.state.schedule.routines.length, 31);
  assert.equal((await panel()).routines.at(-1).sourceLabel, '原有安排');
  rejected(await weekly('仍然满额', '1'), /30/);
  assert.equal((await panel('deleteRoutine', { id: 'r31' })).ok, true);
  assert.equal(create().state.schedule.routines.length, 30);
  assert.equal(w.state.schedule.minOwnCashForTravel, 0);
});

test('真实文件故障下工具、面板、门槛和周模板全部回滚，读回和重试不会夹带失败数据', async (t) => {
  const { w, add, weekly, panel, disk, create, call, store } = fixture(t);
  const id = getId(await add('先写入', '2026-12-28'));
  const before = structuredClone(w.state.schedule);
  const logs = [];
  w.log = { warn: (s) => logs.push(s), info() {}, debug() {}, error() {} };
  const dir = store.file + '.tmp';
  mkdirSync(dir);
  rejected(await add('私密标记', '2026-12-29'), /未保存/);
  rejected(await call({ action: 'postpone', id }), /未保存/);
  rejected(await weekly('私密标记', '1'), /未保存/);
  for (const [method, args] of [
    ['saveEvent', { title: '私密标记', dateKey: '2026-12-28', kind: 'task' }],
    ['setDayOverride', { dateKey: '2026-12-28', mode: 'rest' }],
    ['setTravelGate', { minOwnCashForTravel: 100 }],
    ['deleteEvent', { id }],
  ]) {
    const res = await panel(method, args);
    assert.equal(res.ok, false);
    assert.match(res.message, /未保存/);
    assert.equal(res.calendar.length, 1);
    assert.equal(res.calendar[0].id, id);
    assert.equal(res.minOwnCashForTravel, 0);
  }
  assert.doesNotMatch(logs.join('\n'), /私密标记/);
  assert.doesNotMatch((await call()).text, /私密标记/);
  assert.deepEqual(w.state.schedule, before);
  assert.deepEqual(disk().schedule, before);
  assert.deepEqual(create().state.schedule, before);
  rmdirSync(dir);
  const next = getId(await add('私密标记', '2026-12-29'));
  await w.stop();
  assert.deepEqual(create().state.schedule.events.map((e) => e.id), [id, next]);
});

test('工具前结算等候期间面板和其他写入已成功，后续工具失败不撤回已提交项或污染补存', async (t) => {
  const { w, add, panel, disk, store } = fixture(t);
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const settle = w.settleBeforeTool.bind(w);
  w.settleBeforeTool = async (...args) => { await settle(...args); entered.resolve(); await release.promise; };
  const pending = add('失败条目', '2026-12-28');
  await entered.promise;
  creditWallet(w.state, 17);
  const ownCash = w.state.money.ownCash;
  const saved = await panel('saveEvent', { title: '面板成功', dateKey: '2026-12-28', kind: 'task' });
  assert.equal(saved.ok, true);
  mkdirSync(store.file + '.tmp');
  w.stateSaveDirty = true;
  release.resolve();
  rejected(await pending, /未保存/);
  assert.equal(w.stateSaveDirty, true);
  assert.equal(w.state.money.ownCash, ownCash);
  assert.deepEqual(w.state.schedule.events.map((x) => x.title), ['面板成功']);
  rmdirSync(store.file + '.tmp');
  await w.stop();
  assert.deepEqual(disk().schedule.events.map((x) => x.title), ['面板成功']);
  assert.equal(disk().money.ownCash, ownCash);
});

test('旧档缺字段、满额、超额覆盖和替换不挤掉在先的未完记录，清理后可恢复新增', async (t) => {
  const { w, store, create, panel, add, disk } = fixture(t);
  const old = structuredClone(w.state);
  delete old.schedule;
  store.save(old);
  assert.deepEqual(create().state.schedule, emptySchedule());
  const sched = w.state.schedule;
  for (let i = 0; i < 120; i++) sched.events.push({ title: '旧档' + i, dateKey: '2026-12-28', kind: 'task', createdBy: 'pet', id: 'e' + i, doneAtMs: null });
  store.save(w.state);
  const ov = (mode) => panel('setDayOverride', { mode, dateKey: '2026-12-31' });
  assert.equal((await ov('rest')).ok, false);
  rejected(await add('溢出', '2026-12-30'), /120/);
  assert.equal(disk().schedule.events[0].id, 'e0');
  sched.events.push({ id: 'o1', kind: 'day_override', dateKey: '2026-12-31', title: '出游日', overrideMode: 'travel', createdBy: 'user' });
  store.save(w.state);
  w.state = create().state;
  assert.equal(w.state.schedule.events.length, 121);
  assert.equal((await ov('rest')).ok, true);
  assert.equal(create().state.schedule.events.length, 121);
  assert.equal(create().state.schedule.events[0].id, 'e0');
  assert.equal((await ov('clear')).eventCount, 120);
  assert.equal((await panel('deleteEvent', { id: 'e119' })).ok, true);
  assert.equal((await ov('rest')).eventCount, 120);
  assert.equal((await ov('travel')).eventCount, 120);
  assert.equal((await ov('clear')).eventCount, 119);
  getId(await add('收尾', '2026-12-31'));
  assert.equal(create().state.schedule.events[0].id, 'e0');
  assert.equal(create().state.schedule.events[0].source, undefined);
});

test('断更和加速时的日程、ENV、工具与状态同钟，历史完工仍按当时当地归日', async (t) => {
  const { w, at, dataDir, call, panel, create, add } = fixture(t, new Date('2026-12-27T02:00:00Z'));
  const journey = (age, worldNow = at.toISOString()) => {
    writeFileSync(join(dataDir, 'journey-public.json'), JSON.stringify({
      schema: 1, phase: 'staying', city: { name: '洛杉矶', id: 'la', timezone: 'America/Los_Angeles' },
      updatedAt: new Date(at.getTime() - age).toISOString(), clock: { worldNow, speed: 1 },
    }));
  };
  journey(0);
  recordCompletedActivity(w.state, 'wash', 'w1', at, 'America/Los_Angeles');
  getId(await add('当地散步', '2026-12-26 19:00'));
  const check = async (date, hhmm) => {
    const snap = await panel();
    assert.equal(snap.today.dateKey, date);
    assert.equal(snap.today.hhmm, hhmm);
    assert.equal(w.envPromptVars()['life.now'].slice(0, 10), date);
    assert.ok((await call()).text.includes(`${date} ${hhmm}`));
    const status = await w.tools().find((x) => x.name === 'life_status').handler({});
    assert.ok(status.text.includes(`今日日程与近期计划：${date}`));
    assert.ok(status.text.includes(`当前时刻 ${hhmm}`));
    assert.equal(w.state.completedActivities[0].day, '2026-12-26');
  };
  await check('2026-12-26', '18:00');
  journey(2 * 3600000);
  const hm = herLocalMoment(readJourney(dataDir, at), at);
  await check(hm.dateKey, `${String(hm.hour).padStart(2, '0')}:${String(hm.minute).padStart(2, '0')}`);
  const restored = create();
  assert.equal((await restored.webUi().invoke('now', 'scheduleSnapshot', [])).today.dateKey, hm.dateKey);
  assert.equal(restored.state.lastKnownTimezone, 'America/Los_Angeles');
  assert.equal(restored.state.completedActivities[0].day, '2026-12-26');
  journey(0, '2026-12-27T13:00:00Z');
  await check('2026-12-27', '05:00');
});

test('跨月和远期按日期时分排序，超过摘要范围按日期或编号能查，面板快照不截断', async (t) => {
  const { add, panel, call } = fixture(t, new Date(2026, 11, 31, 10));
  for (let i = 0; i < 16; i++) getId(await add('后排' + i, '2027-01-16'));
  const id = getId(await add('跨月散步', '2027-01-01 19:00'));
  getId(await add('早餐', '2027-01-01 08:30'));
  getId(await add('无时刻', '2027-01-01'));
  const far = getId(await add('远期', '2027-06-30 07:30'));
  getId(await add('七天', '2027-01-07'));
  getId(await add('八天', '2027-01-08'));
  getId(await add('旧事', '2026-09-01'));
  const { calendar } = await panel();
  assert.equal(calendar.length, 23);
  assert.deepEqual(calendar.slice(0, 4).map((e) => e.title), ['旧事', '早餐', '跨月散步', '无时刻']);
  assert.equal(calendar[2].id, id);
  const list = (await call()).text;
  assert.match(list, /08:30.*19:00.*跨月散步.*七天/);
  assert.doesNotMatch(list, /八天|远期/);
  assert.match((await call({ action: 'list', id: far })).text, /远期/);
  assert.match((await call({ action: 'list', when: '2027-06-30' })).text, /07:30.*远期/);
  assert.match((await call({ action: 'list', when: '2026-09-01' })).text, /旧事/);
});

test('已有晨间、白天、闲暇和睡前入口搭载简短日程，不登记愿望、不额外唤醒，主动提醒按日去重', async (t) => {
  const { w, at, add, weekly, dataDir } = fixture(t);
  getId(await add('今天散步', '2026-12-27 17:00', { source: 'agreement' }));
  getId(await add('明日写生', '2026-12-28', { source: 'self' }));
  getId(await add('昨日未完', '2026-12-26'));
  getId(await weekly('周日拉伸', '0'));
  const calls = [];
  w.host = {
    pushDeferred: (item, opts) => { calls.push({ item, opts, text: item.render()?.text }); },
    pushEvent: async (e) => e, broadcastState() {},
  };
  const j = readJourney(dataDir, at);
  const events = () => calls.filter((x) => x.item.type === 'life.schedule');
  w.tickSchedule(at, false, j);
  assert.equal(events().length, 0);
  w.tickSchedule(at, true, j);
  w.tickSchedule(at, true, j);
  assert.equal(events().length, 1);
  assert.equal(events()[0].opts.trigger, 'piggyback');
  assert.match(events()[0].text, /今天散步.*周日拉伸.*明日写生.*昨日未完/);
  const focus = scheduleFocus(w.state, (await w.webUi().invoke('now', 'scheduleSnapshot', [])).today);
  assert.ok(focus.length < 180);
  assert.match(focus, /用户约定.*今天散步.*周日拉伸.*桌宠自订.*明日写生.*昨日未完/);
  w.opts.cfg.curiosityHeartbeatMode = 'active';
  w.opts.cfg.curiosityDailyCap = 2;
  w.state.vitals = { food: 82, energy: 85, clean: 80, fun: 52, social: 55 };
  w.state.wants = [{ id: 'w-act', what: '去河边拍一组冬日剪影', scale: 'small', kind: 'thing', since: new Date(at.getTime() - 10 * 3600000).toISOString(), note: '' }];
  at.setHours(15);
  await w.tick();
  const idle = calls.find((x) => x.item.type === 'life.curiosity');
  assert.ok(idle?.text?.includes('今天散步'), w.state.curiosityHeartbeat?.lastEval?.reason);
  const day = calls.find((x) => x.item.type === 'life.day');
  assert.match(day.text, /日程参考.*今天散步/);
  assert.equal(events().length, 1);
  assert.equal(w.state.schedule.events.length, 3);
  assert.doesNotMatch(JSON.stringify(w.state.schedule), /冬日剪影/);
  at.setHours(17);
  w.tickSchedule(at, false, j);
  w.tickSchedule(at, false, j);
  assert.equal(events().length, 2);
  assert.equal(events()[1].opts.trigger, 'debounce');
  assert.match(events()[1].text, /日程提醒 17:00.*今天散步/);
  at.setHours(21);
  w.tickSchedule(at, false, j);
  w.tickSchedule(at, false, j);
  assert.equal(events().length, 3);
  assert.match(events()[2].text, /复盘.*今天散步.*没有惩罚.*明日写生.*昨日未完/);
  assert.equal(w.state.activity ?? null, null);
  assert.equal(w.state.schedule.events.length, 3);
});

test('同一分钟多项到期，合并限长并提示查表，晨间不重复播报同一到点内容', async (t) => {
  const { w, add, at, dataDir } = fixture(t);
  for (let i = 0; i < 12; i++) getId(await add('计划' + String(i).padStart(2, '0'), '2026-12-27 10:00'));
  const pushed = [];
  w.host = { pushDeferred: (item) => pushed.push(item.render().text) };
  const j = readJourney(dataDir, at);
  w.tickSchedule(at, true, j);
  w.tickSchedule(at, false, j);
  assert.equal(pushed.length, 1);
  assert.ok(pushed[0].length < 900);
  assert.equal(pushed[0].split('计划00').length, 2);
  assert.match(pushed[0], /另有.*action=list/);
});
