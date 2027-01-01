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
import { applyBuyCopy, applyDescribeAlign3170, applyGrowthCopy, applyPartyCopy, applyWithdrawCopy } from './fixtures/schedule-contract.mjs';
import { applyCertifyEvents3181Copy, applyCopy3174, applyPaidLeaveCopy, applyGuide3181Copy, applyPartyPhoto3181Copy, wageTools, assertWageSnapshot } from './fixtures/wage-contract.mjs';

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

test('赠礼照的界面说明完整且 describe.json 与 Cortico 自描述对齐，日程快照仅另更新次卡、市场和聚会指引', (t) => {
  const { w } = fixture(t);
  const key = 'worlds.life.autoSouvenirGiftPhoto';
  const setting = w.webUi().config.find(group => group.id === 'life.main').schema.properties[key];
  assert.equal(setting.type, 'boolean');
  assert.equal(setting.default, true);
  assert.equal(LIFE.defaults().autoSouvenirGiftPhoto, true);
  assert.match(setting.description, /拍照不会送出实物/);
  assert.equal('config' in LIFE.describe, false, 'describe.json 不应含非标准顶层 config 键（须对齐 Cortico checkDescribe）');
  const lf = readFileSync(new URL('../describe.json', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  for (const text of [lf, lf.replaceAll('\n', '\r\n')]) {
    const old = assertWageSnapshot('describe.json', Buffer.from(text));
    const withCopy = applyBuyCopy(applyGrowthCopy(old.toString('utf8')));
    const legacyGift = withCopy.replace(
      '旅行归来（phase=home）自动把带回的纪念品送出去并拍一张赠礼合照；单趟最多 1 张，可在家园「旅行陈列角」手动补拍或重拍。',
      setting.description,
    );
    const expected = JSON.parse(applyCopy3174(applyWithdrawCopy(applyPartyCopy(applyDescribeAlign3170(legacyGift)))));
    expected.tools = wageTools(expected.tools);
    const expectedWithLeave = applyPaidLeaveCopy(JSON.stringify(expected, null, 2) + '\n');
    const expectedWithGuide = applyGuide3181Copy(expectedWithLeave);
    const expectedWithPartyPhoto = applyPartyPhoto3181Copy(expectedWithGuide);
    const expectedWithCertifyEvents = JSON.parse(applyCertifyEvents3181Copy(expectedWithPartyPhoto));
    assert.throws(() => assertWageSnapshot('describe.json', Buffer.from(applyBuyCopy(text, true))));
    assert.deepEqual(JSON.parse(text), expectedWithCertifyEvents);
    assert.throws(() => assertWageSnapshot('describe.json', old));
  }
  for (const bad of [lf.replace('"additionalProperties": false', '"additionalProperties": true'), lf.replace('\n', '\r\n'), lf + ' ']) {
    assert.throws(() => assertWageSnapshot('describe.json', Buffer.from(bad)));
  }
});

test('正式工具说明与模块模板明确区分日程、愿望、备忘、闹钟和行动，整文件冻结', (t) => {
  const { w } = fixture(t);
  for (const file of ['ENV_PROMPT.md', 'describe.json']) {
    assertWageSnapshot(file, readFileSync(new URL(`../${file}`, import.meta.url)));
  }
  const prompt = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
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
  assert.match(tool.description, /明确写日程与规划\(schedule\)用add_event，成功才确认/);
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
  w.opts.cfg.curiosityDailyBudgetUsd = 0;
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

function delayedSchedule({ w, at, dataDir }) {
  const queue = [];
  w.host = {
    pushDeferred(item, opts) { queue.push({ item, opts }); },
    pushEvent: async (e) => e, broadcastState() {},
  };
  const tick = (woke = false) => w.tickSchedule(at, woke, readJourney(dataDir, at));
  const scheduled = () => queue.filter((x) => x.item.type === 'life.schedule');
  return { queue, tick, scheduled };
}

for (const first of ['snapshot', 'scheduleSnapshot', 'tool', 'tick']) {
  test(`自然醒由 ${first} 先结算，晨间摘要只搭载一次原清醒消息，投递前按现状展开`, async (t) => {
    const f = fixture(t);
    const { w, at, add, call, panel } = f;
    const id = getId(await add('早晨临时项', '2026-12-27 11:00'));
    getId(await add('午后约定', '2026-12-27 14:00'));
    const { queue, scheduled } = delayedSchedule(f);
    w.state.asleepFrom = new Date(at.getTime() - 8 * 3600000).toISOString();
    w.state.asleepUntil = at.toISOString();
    w.state.updatedAt = new Date(at.getTime() - 60000).toISOString();
    w.state.vitals.food = 90;
    if (first === 'tick') await w.tick();
    else if (first === 'tool') await call();
    else await panel(first);
    assert.equal(w.state.asleepUntil, '');
    const wake = queue.filter(({ item }) => item.senderKey === 'life:natural-wake');
    assert.equal(wake.length, 1);
    assert.equal(wake[0].opts.trigger, 'piggyback');
    assert.equal(wake[0].item.type, 'life.handoff');
    await call({ action: 'drop', id });
    const text = wake[0].item.render().text;
    assert.match(text, /已自然睡醒/);
    assert.match(text, /今日日程.*午后约定/);
    assert.doesNotMatch(text, /早晨临时项/);
    assert.doesNotMatch(wake[0].item.render()?.text || '', /午后约定/);
    at.setMinutes(1);
    await w.tick();
    await panel();
    assert.equal(scheduled().length, 0, '不另发一条日程消息');
    assert.equal(w.state.schedule.remindedKeys.filter((k) => k === 'morning:2026-12-27').length, 1);
    await w.stop();
    assert.ok(f.create().state.schedule.remindedKeys.includes('morning:2026-12-27'));
  });
}

for (const action of ['drop', 'done', 'postpone', 'deleteEvent', 'reschedule', 'sleep', 'newDay', 'travel', 'clear']) {
  test(`日程延迟投递前 ${action}，过期单项不得渲染或消耗之后的提醒`, async (t) => {
    const f = fixture(t);
    const { w, at, dataDir, panel, call, add } = f;
    const id = getId(await add('失效事项', '2026-12-27 10:00'));
    const { tick, scheduled } = delayedSchedule(f);
    tick();
    tick();
    assert.equal(scheduled().length, 1);
    const old = scheduled()[0].item;
    if (action === 'deleteEvent') assert.equal((await panel('deleteEvent', { id })).ok, true);
    else if (action === 'reschedule') {
      assert.equal((await panel('saveEvent', { id, title: '改期新事项', kind: 'task', dateKey: '2026-12-27', remindTime: '11:00' })).ok, true);
    } else if (action === 'sleep') {
      w.state.asleepFrom = at.toISOString();
      w.state.asleepUntil = new Date(at.getTime() + 3600000).toISOString();
    } else if (action === 'newDay') at.setDate(28);
    else if (action === 'travel') {
      const worldNow = '2026-12-27T05:00:00Z';
      writeFileSync(join(dataDir, 'journey-public.json'), JSON.stringify({
        schema: 1, phase: 'staying', city: { name: '洛杉矶', id: 'la', timezone: 'America/Los_Angeles' },
        updatedAt: at.toISOString(), clock: { worldNow, speed: 1 },
      }));
      assert.equal(herLocalMoment(readJourney(dataDir, at), at).dateKey, '2026-12-26');
    } else if (action === 'clear') {
      w.webUi().storage.find((x) => x.key === 'life.state').clear();
      getId(await add('新档事项', '2026-12-27 10:00'));
      tick();
    } else assert.ok(!(await call({ action, id })).failed);
    assert.equal(old.render(), null);
    if (action === 'reschedule' || action === 'sleep') {
      at.setHours(11);
      tick();
      assert.equal(scheduled().length, 2);
      assert.match(scheduled().at(-1).item.render().text, action === 'sleep' ? /失效事项/ : /11:00.*改期新事项/);
    }
    if (action === 'clear') {
      assert.equal(scheduled().length, 2);
      assert.match(scheduled().at(-1).item.render().text, /新档事项/);
    }
  });
}

test('同名周模板与单次提醒合并后按编号重验，暂挂和取消项安静，保留有效项', async (t) => {
  const f = fixture(t);
  const { call, weekly, add, panel, at } = f;
  const event = getId(await add('拉伸', '2026-12-27 10:00'));
  const routine = getId(await weekly('拉伸', '0 10:00'));
  getId(await weekly('已停用', '0 10:00'));
  const { tick, scheduled } = delayedSchedule(f);
  tick();
  await call({ action: 'drop', id: event });
  const r = f.w.state.schedule.routines[1];
  await panel('saveRoutine', { ...r, enabled: false });
  getId(await add('后来合并', '2026-12-27 10:01'));
  at.setMinutes(1);
  tick();
  const result = scheduled().at(-1).item.render().text;
  assert.ok(result.includes(routine) && result.includes('后来合并'));
  assert.ok(!result.includes(event) && !result.includes('已停用'));
  assert.equal(scheduled()[0].item.render(), null);
  getId(await weekly('临时搁置', '0 10:01'));
  tick();
  await panel('setDayOverride', { dateKey: '2026-12-27', mode: 'rest' });
  assert.equal(scheduled().at(-1).item.render(), null);
});

test('睡前与重要日期不缓存旧文本，延迟渲染前重新核对未完事项和已取消的预告', async (t) => {
  const f = fixture(t);
  const { w, at, add, call } = f;
  const id = getId(await add('过期复盘', '2026-12-27'));
  w.journeyPledgeSummary = () => ({ targetDateKey: '2026-12-28', withPets: ['合成同行'], cityName: '重庆' });
  const { tick, scheduled } = delayedSchedule(f);
  tick();
  assert.equal(scheduled().length, 1);
  w.journeyPledgeSummary = () => null;
  assert.equal(scheduled()[0].item.render(), null);
  at.setHours(21);
  tick();
  await call({ action: 'done', id });
  getId(await add('新增复盘', '2026-12-27'));
  const text = scheduled().at(-1).item.render().text;
  assert.match(text, /复盘.*新增复盘/);
  assert.doesNotMatch(text, /过期复盘|合成同行/);
});

test('快照逐项比较保护改名、时间、完成、停用、删除、覆盖和清档，旧调用协议仍可用', async (t) => {
  const { w, panel, weekly, add, at, disk } = fixture(t);
  const id = getId(await add('初始', '2026-12-27 19:00'));
  const rid = getId(await weekly('周日练习', '0 17:00'));
  const start = await panel();
  const expectedEpoch = start.scheduleEpoch;
  assert.ok(expectedEpoch);
  const old = { id, expectedEpoch, expectedVersion: start.calendar[0].version };
  const template = { ...w.state.schedule.routines[0], id: rid, expectedEpoch, expectedVersion: start.routines[0].version };
  const changed = await panel('saveEvent', { id, title: '初始', kind: 'task', dateKey: '2026-12-27', remindTime: '21:00' });
  assert.equal(changed.ok, true, '无版本条件的旧客户端仍兼容');
  assert.equal((await panel('saveRoutine', { ...template, enabled: false })).ok, true);
  const after = disk().schedule;
  for (const [method, args] of [
    ['postponeEvent', old], ['deleteEvent', old],
    ['saveEvent', { ...old, title: '初始', dateKey: '2026-12-27', kind: 'task', remindTime: '19:00', done: true }],
    ['saveRoutine', template], ['deleteRoutine', template], ['toggleRoutineCheck', { ...template, dateKey: '2026-12-27' }],
  ]) {
    const res = await panel(method, args);
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'SCHEDULE_STALE');
    assert.equal(res.calendar[0].remindTime, '21:00');
    assert.equal(res.routines[0].enabled, false);
    assert.deepEqual(disk().schedule, after);
  }
  at.setDate(28);
  const expired = await panel('postponeEvent', { id, expectedEpoch, expectedVersion: changed.calendar[0].version, expectedToday: start.today.dateKey });
  assert.equal(expired.errorCode, 'SCHEDULE_STALE');
  assert.equal(expired.today.dateKey, '2026-12-28');
  const entry = { kind: 'day_override', overrideMode: 'rest', dateKey: '2026-12-30', expectedEpoch, expectedVersion: null };
  assert.equal((await panel('saveEvent', entry)).ok, true);
  assert.equal((await panel('saveEvent', { ...entry, overrideMode: 'travel' })).errorCode, 'SCHEDULE_STALE');
  w.webUi().storage.find((x) => x.key === 'life.state').clear();
  const stale = await panel('setTravelGate', { minOwnCashForTravel: 1000, expectedEpoch, expectedVersion: 0 });
  assert.equal(stale.errorCode, 'SCHEDULE_STALE');
  assert.equal(stale.minOwnCashForTravel, 0);
  assert.equal(stale.calendar.length, 0);
});

test('清醒回调与同日到点队列不复述，旧档和跨日清醒回调不带新档摘要', async (t) => {
  const f = fixture(t);
  const { w, at, add, panel } = f;
  getId(await add('提前排队', '2026-12-27 10:00'));
  getId(await add('晚点散步', '2026-12-27 17:00'));
  const { queue, scheduled, tick } = delayedSchedule(f);
  w.state.asleepFrom = new Date(at.getTime() - 8 * 3600000).toISOString();
  w.state.asleepUntil = at.toISOString();
  w.state.updatedAt = new Date(at.getTime() - 60000).toISOString();
  w.state.vitals.food = 90;
  await panel('scheduleSnapshot', { passive: true });
  tick();
  const wake = queue.find(({ item }) => item.senderKey === 'life:natural-wake').item;
  const awake = wake.render().text;
  assert.match(awake, /晚点散步/);
  assert.doesNotMatch(awake, /提前排队/);
  assert.match(scheduled()[0].item.render().text, /提前排队/);
  at.setDate(28);
  getId(await add('次日新事', '2026-12-28'));
  assert.doesNotMatch(wake.render()?.text || '', /今日日程|次日新事/);
  w.webUi().storage.find((x) => x.key === 'life.state').clear();
  getId(await add('清档新事', '2026-12-28'));
  assert.equal(wake.render(), null);
});

for (const n of [120, 200, 201]) {
  test(`越额档同刻 ${n} 项只投递一批，紧接着冷启动和重复结算不重发、不删待办`, (t) => {
    const f = fixture(t);
    f.w.state.schedule.events = Array.from({ length: n }, (_, i) => ({
      id: 'e' + i, dateKey: '2026-12-27', remindTime: '09:00', title: '旧档' + i,
      kind: 'task', createdBy: 'user', doneAtMs: null,
    }));
    f.w.state.schedule.remindedKeys.push('d:pledge:同行:2026-12-28');
    f.store.save(f.w.state);
    const w = f.create();
    const { tick, scheduled } = delayedSchedule({ ...f, w });
    tick();
    assert.equal(scheduled().length, 1);
    assert.equal(scheduled()[0].opts.trigger, 'debounce');
    assert.match(scheduled()[0].item.render().text, /旧档/);
    assert.equal(scheduled()[0].item.render(), null);
    const cold = f.create(); // 不靠下一次 tick 或 stop 补写
    const after = delayedSchedule({ ...f, w: cold });
    for (let i = 0; i < 4; i++) {
      f.at.setMinutes(i + 1);
      tick();
      after.tick();
    }
    assert.equal(scheduled().length, 1);
    assert.equal(after.scheduled().length, 0);
    assert.equal(cold.state.schedule.events.length, n);
    assert.equal(cold.state.schedule.remindedKeys.filter((k) => k.startsWith('e:')).length, n);
    assert.ok(cold.state.schedule.remindedKeys.includes('d:pledge:同行:2026-12-28'));
    assert.equal(f.disk().schedule.events.filter((e) => e.doneAtMs === null).length, n);
  });
}

test('暂挂日双方拒勾，周模板按编号或日期明示进度及单日例外，已完成记录按日独立', async (t) => {
  const { weekly, call, panel, disk, create } = fixture(t);
  const id = getId(await weekly('拉伸', '0,1 11:00'));
  const dateKey = '2026-12-27';
  const status = async (args, pattern) => assert.match((await call({ action: 'list', ...args })).text, pattern);
  await status({ id }, /拉伸.*2026-12-27 待完成/);
  await panel('setDayOverride', { dateKey, mode: 'rest' });
  rejected(await call({ action: 'done', id }), /暂挂/);
  const response = await panel('toggleRoutineCheck', { id, dateKey });
  assert.equal(response.ok, false);
  assert.match(response.message, /暂挂/);
  assert.deepEqual(disk().schedule.dailyChecks, {});
  await status({ when: dateKey }, /拉伸.*已暂挂/);
  await status({ id }, /拉伸.*已暂挂/);
  await panel('setDayOverride', { dateKey, mode: 'clear' });
  await status({ when: dateKey }, /拉伸.*待完成/);
  assert.equal((await panel('toggleRoutineCheck', { id, dateKey: '2026-12-28' })).ok, false);
  assert.match((await call({ action: 'done', id })).text, /已勾选/);
  await status({ id }, /拉伸.*已完成/);
  await status({ when: dateKey }, /拉伸.*已完成/);
  await status({ when: '2026-12-28' }, /拉伸.*待完成/);
  await panel('setDayOverride', { dateKey: '2026-12-28', mode: 'travel' });
  await status({ when: '2026-12-28' }, /拉伸.*已暂挂/);
  assert.deepEqual(create().state.schedule.dailyChecks, { [dateKey]: [id] });
  assert.equal((await panel('deleteRoutine', { id })).ok, true);
  assert.deepEqual(disk().schedule.dailyChecks, {});
});

test('模板清理无效勾选，旧档第 61 个有效勾选在重新载入后保留', async (t) => {
  const { w, at, store, create, disk, weekly, call, panel } = fixture(t);
  const dateKey = '2026-12-27';
  const id = getId(await weekly('第六十一项', '0'));
  w.state.schedule.dailyChecks[dateKey] = Array.from({ length: 60 }, (_, i) => 'expired' + i);
  await call({ action: 'done', id });
  assert.equal(disk().schedule.dailyChecks[dateKey][60], id);
  const cold = create();
  assert.deepEqual(cold.state.schedule.dailyChecks, { [dateKey]: [id] });
  assert.equal(cold.schedulePanelSnapshot(at, cold.journey).today.routines[0].status, 'done');
  w.state.schedule.dailyChecks = { [dateKey]: [id], '2026-12-20': [id] };
  const template = w.state.schedule.routines[0];
  assert.equal((await panel('saveRoutine', { ...template, category: 'wash' })).ok, true);
  assert.deepEqual(disk().schedule.dailyChecks, {});
  // 超额旧档的第 61 个模板本身也必须保留，不能直接把每天的勾选截到 60 条。
  w.state.schedule.routines = Array.from({ length: 61 }, (_, i) => ({ ...template, id: 'r' + i, title: '有效' + i }));
  w.state.schedule.dailyChecks[dateKey] = w.state.schedule.routines.map((r) => r.id);
  store.save(w.state);
  assert.equal(create().state.schedule.dailyChecks[dateKey].length, 61);
});

test('纯不可见名称拒绝写入，保留正常组合文字和表情，工具与两个面板入口一致', async (t) => {
  const { add, weekly, panel, disk } = fixture(t);
  for (const what of ['\u200b', '\u200d\u2060', '\u2800\ufeff', '\u0301\uFE0F', '\u0000\u202e']) {
    rejected(await add(what, '2026-12-27'), /事项/);
    rejected(await weekly(what, '0'), /事项/);
    assert.equal((await panel('saveEvent', { kind: 'task', title: what, dateKey: '2026-12-27' })).ok, false);
    assert.equal((await panel('saveRoutine', { category: 'custom', title: what, weekdays: [0], slot: 'any' })).ok, false);
  }
  getId(await add('👩‍💻', '2026-12-27'));
  getId(await weekly('e\u0301', '0'));
  assert.equal(disk().schedule.events.length, 1);
  assert.equal(disk().schedule.routines.length, 1);
});

test('非法目的地时区在工具与面板均明确显示本机时区', async (t) => {
  const { at, dataDir, call, panel } = fixture(t);
  writeFileSync(join(dataDir, 'journey-public.json'), JSON.stringify({
    schema: 1, phase: 'staying', city: { name: '测试城', id: 'zz', timezone: 'Invalid/Somewhere' },
    updatedAt: at.toISOString(), clock: { worldNow: at.toISOString(), speed: 1 },
  }));
  assert.equal(readJourney(dataDir, at).cityTz, 'Invalid/Somewhere');
  assert.match((await call()).text, /2026-12-27 10:00（本机时区）/);
  assert.equal((await panel()).timezone, '本机时区');
});

test('公开文件故障时主档成功与待同步分开回执，重试只更新公开值，不重做工具操作', async (t) => {
  const { w, dataDir, panel, call, add, disk, create } = fixture(t);
  const file = join(dataDir, 'life-public.json');
  const readGate = () => JSON.parse(readFileSync(file, 'utf8')).travelGate.minOwnCash;
  const fault = file + '.tmp-' + process.pid;
  const id = getId(await add('仅一次', '2026-12-27'));
  await panel('setTravelGate', { minOwnCashForTravel: 1500 });
  assert.equal(readGate(), 1500);
  mkdirSync(fault);
  const result = await panel('setTravelGate', { minOwnCashForTravel: 2250 });
  assert.equal(result.ok, true, '主档已保存，不能误导客户端重提');
  assert.equal(result.publicSyncPending, true);
  assert.match(result.message, /主档已保存.*公开信息待同步.*重试/);
  assert.match(result.message, /巡游可能仍按原门槛判断/);
  assert.equal(readGate(), 1500);
  assert.equal(disk().schedule.minOwnCashForTravel, 2250);
  const res = await call({ action: 'postpone', id });
  assert.ok(!res.failed && !res.isError);
  assert.match(res.text, /已顺延.*2026-12-28.*公开信息待同步/);
  assert.match((await call({ action: 'list', id })).text, /仅查询.*公开信息待同步/);
  assert.equal((await panel('snapshot', { passive: true })).uiV2.scheduleToday.publicSyncPending, true);
  assert.equal(create().state.schedule.minOwnCashForTravel, 2250);
  const rev = w.scheduleRevision;
  rmdirSync(fault);
  const next = await panel('scheduleSnapshot', { passive: true });
  assert.equal(next.publicSyncPending, false);
  assert.equal(readGate(), 2250);
  assert.equal(w.scheduleRevision, rev);
  assert.equal(create().state.schedule.events[0].dateKey, '2026-12-28');
  assert.doesNotMatch((await call()).text, /待同步/);
});

test('旧页仅传编号时已从今天顺延的事项拒绝重复操作，合法旧调用和显式日期仍可用', async (t) => {
  const { add, call, panel, disk } = fixture(t);
  const id = getId(await add('盲顺延', '2026-12-27 19:00'));
  await call({ action: 'postpone', id });
  const stale = await panel('postponeEvent', { id });
  assert.equal(stale.errorCode, 'SCHEDULE_STALE');
  assert.match(stale.message, /2026-12-28 19:00/);
  assert.equal(disk().schedule.events[0].dateKey, '2026-12-28');
  assert.equal((await panel('postponeEvent', { id, dateKey: '2026-12-30' })).ok, true);
  const second = getId(await add('旧按钮首次', '2026-12-27'));
  assert.equal((await panel('postponeEvent', { id: second })).ok, true);
  assert.deepEqual(disk().schedule.events.map((e) => e.dateKey), ['2026-12-30', '2026-12-28']);
});

test('异常旧档的重复编号不能让面板和工具误改第一条，逐日查询保留原文', async (t) => {
  const { w, add, call, panel, store, disk, create } = fixture(t);
  const id = getId(await add('第一项', '2026-12-27'));
  w.state.schedule.events.push({ ...w.state.schedule.events[0], title: '第二项' });
  store.save(w.state);
  w.state = create().state;
  rejected(await call({ action: 'done', id }), /无法唯一定位/);
  assert.equal((await panel('deleteEvent', { id })).ok, false);
  const result = await call({ action: 'list', when: '2026-12-27' });
  assert.match(result.text, /第一项/);
  assert.match(result.text, /第二项/);
  assert.deepEqual(disk().schedule.events.map((e) => e.doneAtMs), [null, null]);
});

test('公开信息故障跨 World 重建，冷读会保留新门槛并在后续刷新同步', async (t) => {
  const { panel, dataDir, create } = fixture(t);
  const file = join(dataDir, 'life-public.json');
  const fault = file + '.tmp-' + process.pid;
  await panel('setTravelGate', { minOwnCashForTravel: 800 });
  mkdirSync(fault);
  assert.equal((await panel('setTravelGate', { minOwnCashForTravel: 900 })).publicSyncPending, true);
  const w = create();
  const read = () => w.webUi().invoke('now', 'scheduleSnapshot', [{ passive: true }]);
  const first = await read();
  assert.equal(first.minOwnCashForTravel, 900);
  assert.equal(first.publicSyncPending, true);
  rmdirSync(fault);
  assert.equal((await read()).publicSyncPending, false);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).travelGate.minOwnCash, 900);
  assert.equal(w.scheduleRevision, 0, '补发公开信息不能重新执行原写入');
});

async function sleepingSchedule(t, food = 40, timed = false, prepare) {
  const f = fixture(t, new Date(2027, 0, 31, 1, 3, 30));
  f.w.state.vitals.food = food;
  const id = getId(await f.add('晨间散步', '2027-01-31'));
  await prepare?.(f);
  if (timed) {
    const time = food === 40 ? '08:00' : '09:03';
    getId(await f.add('到点单次', '2027-01-31 ' + time));
    getId(await f.weekly('到点日常', '0 ' + time));
  }
  const sleep = f.w.tools().find((x) => x.name === 'life_act');
  assert.match((await sleep.handler({ kind: 'sleep' })).text, /睡下了/);
  const { queue, scheduled } = delayedSchedule(f);
  const pushed = [];
  f.w.host.pushEvent = async (e, opts) => { pushed.push([e, opts]); return e; };
  f.at.setHours(...(food === 40 ? [7, 59, 55] : [9, 3, 15]));
  await f.w.tick();
  assert.ok(f.w.state.asleepUntil);
  f.at.setHours(...(food === 40 ? [8, 0, 20] : [9, 3, 40]));
  return { ...f, queue, scheduled, pushed, id };
}

for (const first of ['tick', 'snapshot', 'scheduleSnapshot', 'list']) {
  test(`饿醒先由 ${first} 结算，只借原有通知被动投递一份晨报`, async (t) => {
    const { at, w, call, panel, pushed, queue, scheduled, create } = await sleepingSchedule(t);
    if (first === 'tick') await w.tick();
    else if (first === 'list') await call({ action: 'list' });
    else await panel(first, { passive: true });
    assert.equal(w.state.asleepUntil, '');
    assert.equal(scheduled().length, 1, '第一次结算即挂上摘要');
    assert.equal(scheduled()[0].opts.trigger, 'piggyback');
    assert.deepEqual(pushed.filter(([e]) => e.text.includes('饿醒')).map(([e, opts]) => [e.type, opts.trigger]), [['life.low', 'flush']]);
    assert.equal(queue.some(({ item }) => item.senderKey === 'life:natural-wake'), false);
    at.setSeconds(55);
    await w.tick();
    const text = scheduled()[0].item.render().text;
    assert.match(text, /今日日程.*晨间散步/);
    assert.doesNotMatch(text, /自然睡醒|清醒状态更新/);
    assert.equal(scheduled()[0].item.render(), null);
    at.setMinutes(3);
    await w.tick();
    assert.equal(scheduled().length, 1);
    assert.deepEqual(create().state.schedule.remindedKeys, ['morning:2027-01-31']);
  });
}

for (const change of ['删除', '跨日', '再睡']) {
  test(`饿醒挂起摘要后${change}，投递重新取当前日程`, async (t) => {
    const { at, w, id, panel, scheduled } = await sleepingSchedule(t);
    await panel('scheduleSnapshot', { passive: true });
    const pending = scheduled()[0]?.item;
    assert.ok(pending);
    if (change === '删除') {
      assert.equal((await panel('deleteEvent', { id })).ok, true);
      assert.doesNotMatch(pending.render().text, /晨间散步|自然睡醒/);
    } else {
      if (change === '跨日') at.setDate(at.getDate() + 1);
      else {
        w.state.asleepFrom = at.toISOString();
        w.state.asleepUntil = new Date(at.getTime() + 3600000).toISOString();
      }
      assert.equal(pending.render(), null);
      assert.deepEqual(w.state.schedule.remindedKeys, []);
    }
  });
}

for (const food of [40, 80]) {
  test(`早于首次 tick 的${food === 40 ? '饿醒' : '自然醒'}摘要将同刻到点事项留给提醒，较晚事项仍可预览`, async (t) => {
    const { at, w, add, panel, queue, scheduled } = await sleepingSchedule(t, food, true);
    await panel('snapshot', { passive: true });
    getId(await add('午间计划', '2027-01-31 12:00'));
    const before = queue.filter(({ item }) => item.type === 'life.schedule' || item.senderKey === 'life:natural-wake');
    assert.equal(before.length, 1);
    assert.equal(before[0].opts.trigger, 'piggyback');
    const text = before[0].item.render().text;
    assert.match(text, /晨间散步/);
    assert.match(text, /午间计划/);
    assert.doesNotMatch(text, /到点单次|到点日常/);
    assert.deepEqual(w.state.schedule.remindedKeys, ['morning:2027-01-31']);
    at.setSeconds(55);
    await w.tick();
    const due = scheduled().filter(({ opts }) => opts.trigger === 'debounce');
    assert.equal(due.length, 1);
    const reminder = due[0].item.render().text;
    assert.match(reminder, /到点单次/);
    assert.match(reminder, /到点日常/);
    assert.doesNotMatch(reminder, /晨间散步|今日日程|午间计划/);
    assert.equal(w.state.schedule.remindedKeys.length, 3);
  });
}

for (const operation of ['done', 'postpone']) {
  test(`旧页仅传 id 在工具 ${operation} 和重启后拒绝重放，保留现值并提示重新加载客户端界面`, async (t) => {
    const { at, w, add, panel, call, disk, create } = fixture(t, new Date(2027, 0, 31, 23, 59, 55));
    const id = getId(await add('旧页操作', '2027-01-31 18:30'));
    const old = await panel();
    assert.equal(old.today.events[0].done, false);
    assert.ok(!(await call({ action: operation, id })).failed);
    const expected = disk().schedule.events[0];
    if (operation === 'postpone') at.setSeconds(65); // 2 月 1 日
    for (const world of [w, create()]) {
      const revision = world.scheduleRevision;
      const result = await world.webUi().invoke('now', 'postponeEvent', [{ id }]);
      assert.equal(result.ok, false);
      assert.equal(result.errorCode, 'SCHEDULE_STALE');
      assert.match(result.message, /重新加载客户端界面/);
      assert.equal(result.calendar[0].id, id);
      assert.doesNotMatch(result.message, /重试|再点|清空/);
      assert.match(result.message, operation === 'done' ? /^已完成，/ : /^已顺延过，/);
      assert.ok(result.message.includes(expected.dateKey + ' 18:30'));
      assert.equal(result.calendar[0].dateKey, expected.dateKey);
      assert.equal(result.calendar[0].done, operation === 'done');
      assert.deepEqual(world.state.schedule.events[0], expected);
      assert.deepEqual(disk().schedule.events[0], expected);
      assert.equal(world.scheduleRevision, revision);
    }
    if (operation === 'postpone') {
      const current = await panel();
      const request = { id, expectedToday: current.today.dateKey, expectedVersion: current.calendar[0].version, expectedEpoch: current.scheduleEpoch };
      const next = await panel('postponeEvent', request);
      assert.equal(next.ok, true, next.message);
      assert.equal(next.calendar[0].dateKey, '2027-02-02');
      assert.equal((await panel('postponeEvent', request)).errorCode, 'SCHEDULE_STALE');
    }
    const target = await panel('postponeEvent', { id, dateKey: '2027-02-05' });
    assert.equal(target.ok, true);
    assert.equal(target.calendar[0].dateKey, '2027-02-05');
    assert.equal(target.calendar[0].done, false);
  });
}

const wakeItems = (queue) => queue.filter(({ item }) => item.type === 'life.schedule' || item.senderKey === 'life:natural-wake');
const deliverWake = (items) => items.map(({ item }) => item.render()?.text ?? '').join('\n');

async function quietWake(t, food, prepare) {
  let event, routine;
  const f = await sleepingSchedule(t, food, false, async (f) => {
    f.w.opts.cfg.notify = 'off';
    f.w.opts.cfg.dlcCompanionEnabled = false;
    event = getId(await f.add('早间单次', '2027-01-31 07:10'));
    routine = getId(await f.weekly('早间周项', '0 07:15'));
    await prepare?.(f);
  });
  return { ...f, event, routine };
}

for (const food of [90, 40]) {
  for (const first of ['snapshot', 'scheduleSnapshot', 'list', 'tick']) {
    test(`静音${food === 40 ? '饿醒' : '自然醒'}由 ${first} 先结算，当天唯一一条普通消息须附两项到点提醒`, async (t) => {
      const { w, at, call, panel, queue, pushed, disk, create, event, routine } = await quietWake(t, food);
      if (first === 'tick') await w.tick();
      else if (first === 'list') await call({ action: 'list' });
      else await panel(first, { passive: true });
      assert.deepEqual(disk().schedule.remindedKeys, [], '入队不能算投递');
      const pending = wakeItems(queue);
      assert.ok(pending.every(({ opts }) => opts.trigger === 'piggyback'));
      assert.equal(pushed.some(([e]) => e.type === 'life.schedule'), false);
      const body = deliverWake(pending); // 普通消息早于下一次 tick
      assert.equal(body.split('今日日程').length, 2);
      assert.equal(body.split('早间单次').length, 2);
      assert.equal(body.split('早间周项').length, 2);
      assert.match(body, /【日程提醒 07:10】.*早间单次/);
      assert.match(body, /【日程提醒 07:15】.*早间周项/);
      assert.equal(body.includes('自然睡醒'), food === 90);
      const keys = [`e:${event}:2027-01-31`, `r:${routine}:2027-01-31`, 'morning:2027-01-31'].sort();
      assert.deepEqual([...w.state.schedule.remindedKeys].sort(), keys);
      assert.deepEqual(disk().schedule.remindedKeys.sort(), keys);
      assert.deepEqual(create().state.schedule.remindedKeys.sort(), keys);
      at.setHours(...(food === 40 ? [8, 0, 55] : [9, 4, 15]));
      await w.tick();
      assert.equal(wakeItems(queue).length, pending.length, '未变化不应另排一轮');
      at.setHours(21, 1);
      await w.tick();
      assert.equal(wakeItems(queue).length, pending.length + 1, '晚间复盘仍须排队');
      assert.equal(wakeItems(queue).at(-1).opts.trigger, 'piggyback');
      at.setDate(at.getDate() + 1);
      assert.doesNotMatch(deliverWake(wakeItems(queue).slice(pending.length)), /早间单次|早间周项|复盘/);
      assert.deepEqual(disk().schedule.remindedKeys.sort(), keys);
    });
  }
}

for (const reverse of [false, true]) {
  test(`静音自然醒与到点批次${reverse ? '倒序' : '顺序'}投递，按身份复核，预览不抵扣未来提醒`, async (t) => {
    const { w, at, panel, call, event, queue, disk } = await quietWake(t, 90, async ({ add, weekly }) => {
      getId(await add('早间周项', '2027-01-31 07:15'));
      getId(await weekly('午后周项', '0 13:00'));
    });
    await panel('scheduleSnapshot', { passive: true });
    at.setHours(9, 4, 15);
    await w.tick();
    const pending = wakeItems(queue);
    assert.equal(pending.length, 2);
    await call({ action: 'drop', id: event });
    const body = deliverWake(reverse ? pending.reverse() : pending);
    assert.doesNotMatch(body, /早间单次/);
    assert.equal(body.split('早间周项').length, 3, '同名周项与单次各一条');
    assert.match(body, /今日日程.*午后周项/);
    assert.equal(disk().schedule.remindedKeys.length, 3);
    at.setHours(13);
    await w.tick();
    const later = deliverWake(wakeItems(queue).slice(2));
    assert.match(later, /【日程提醒 13:00】.*午后周项/);
    assert.doesNotMatch(later, /早间周项|早间单次/);
  });
}

test('静音饿醒投递复核完成、改期和新到点事项，已送达项改时间后按新时间提醒', async (t) => {
  const { w, at, panel, call, queue, event, routine, disk } = await quietWake(t, 40, async ({ add }) => {
    getId(await add('稍后到点', '2027-01-31 08:01'));
  });
  await panel('snapshot', { passive: true });
  assert.ok(!(await call({ action: 'done', id: routine })).failed);
  const move = (id, title, remindTime) => panel('saveEvent', { id, title, remindTime, dateKey: '2027-01-31', kind: 'task' });
  assert.ok((await move(event, '改为下午', '14:00')).ok);
  at.setMinutes(1);
  const body = deliverWake(wakeItems(queue));
  assert.doesNotMatch(body, /早间单次|早间周项|【日程提醒 14:00】/);
  assert.match(body, /【日程提醒 08:01】.*稍后到点/);
  const updated = w.state.schedule.events.find((e) => e.title === '稍后到点');
  assert.equal(disk().schedule.remindedKeys.length, 2);
  assert.ok((await move(updated.id, updated.title, '14:10')).ok);
  at.setHours(14, 10);
  await w.tick();
  const later = deliverWake(wakeItems(queue).slice(1));
  assert.match(later, /【日程提醒 14:00】.*改为下午/);
  assert.match(later, /【日程提醒 14:10】.*稍后到点/);
  assert.doesNotMatch(later, /早间周项/);
});

test('静音晨报限长时只记真正输出的提醒，未显示的事项冷启动后仍可被动送达', async (t) => {
  const { w, at, panel, queue, create, disk, dataDir } = await quietWake(t, 90, async ({ add }) => {
    for (let i = 0; i < 7; i++) getId(await add('清单' + i, '2027-01-31 07:30'));
  });
  await panel('snapshot', { passive: true });
  const first = deliverWake(wakeItems(queue));
  assert.match(first, /另有.*action=list/);
  const count = (s) => s.split('【日程提醒').length - 1;
  assert.ok(count(first) > 0 && count(first) < 9);
  assert.equal(disk().schedule.remindedKeys.length, count(first) + 1);
  await w.stop();
  const cold = create();
  cold.opts.cfg.notify = 'off';
  const { scheduled, tick } = delayedSchedule({ w: cold, at, dataDir });
  let body = first;
  for (let i = 0; i < 3; i++) {
    at.setMinutes(at.getMinutes() + 1);
    const n = scheduled().length;
    tick();
    body += deliverWake(scheduled().slice(n));
  }
  assert.ok(scheduled().every(({ opts }) => opts.trigger === 'piggyback'));
  assert.equal(count(body), 9);
  for (const title of ['早间单次', '早间周项', ...Array.from({ length: 7 }, (_, i) => '清单' + i)]) {
    assert.equal(body.split(title).length, 2, title);
  }
  assert.equal(disk().schedule.remindedKeys.length, 10);
});

for (const first of ['tick', 'snapshot']) {
  test(`非静音 ${first} 先到，原提醒和白天出工消息都送达，同批不复述到点标题`, async (t) => {
    const { w, panel, at, queue } = await sleepingSchedule(t, 90, true);
    if (first === 'snapshot') {
      await panel('snapshot', { passive: true });
      assert.match(deliverWake(wakeItems(queue)), /今日日程/);
      at.setHours(9, 4, 15);
    }
    const start = queue.length;
    await w.tick();
    const batch = queue.slice(start).filter(({ item }) => ['life.day', 'life.handoff', 'life.schedule'].includes(item.type));
    for (const type of ['life.day', 'life.schedule']) assert.equal(batch.find((x) => x.item.type === type)?.opts.trigger, 'debounce');
    const body = deliverWake(batch);
    assert.match(body, /现在是白天/);
    for (const title of ['到点单次', '到点日常']) {
      assert.ok(body.split('\n').some((s) => s.startsWith('【日程提醒') && s.includes(title)));
      assert.equal(body.split(title).length, 2, title);
    }
  });
}

test('非静音并发结算后下一轮才送出工提示，保留提示且不复读刚送达的日程', async (t) => {
  const { w, at, panel, queue } = await sleepingSchedule(t, 90, true);
  await Promise.all([panel('snapshot', { passive: true }), panel('scheduleSnapshot', { passive: true }), w.tick()]);
  const first = deliverWake(wakeItems(queue));
  assert.match(first, /今日日程/);
  assert.match(first, /【日程提醒.*到点日常/);
  at.setHours(9, 4, 15);
  await w.tick();
  const day = queue.filter(({ item }) => item.type === 'life.day');
  assert.equal(day.length, 1);
  const body = deliverWake(day);
  assert.match(body, /现在是白天/);
  assert.doesNotMatch(body, /到点日常|到点单次/);
});

test('静音已提醒的周项普通保存不重发，改时间后重启按新时刻送达，晚间复盘仍可搭载', async (t) => {
  const { at, panel, create, dataDir, routine, disk, queue } = await quietWake(t, 90);
  await panel('scheduleSnapshot', { passive: true });
  assert.match(deliverWake(wakeItems(queue)), /早间周项/);
  const template = disk().schedule.routines.find((r) => r.id === routine);
  assert.ok((await panel('saveRoutine', template)).ok);
  assert.equal(disk().schedule.remindedKeys.length, 3);
  assert.ok((await panel('saveRoutine', { ...template, remindTime: '16:00' })).ok);
  const w = create();
  w.opts.cfg.notify = 'off';
  const { tick, scheduled } = delayedSchedule({ w, at, dataDir });
  tick();
  assert.equal(scheduled().length, 0);
  at.setHours(16);
  tick();
  assert.equal(scheduled().length, 1);
  assert.match(deliverWake(scheduled()), /【日程提醒 16:00】.*早间周项/);
  at.setHours(21);
  tick();
  assert.equal(scheduled().length, 2);
  assert.match(scheduled()[1].item.render().text, /今天的复盘.*早间周项/);
  assert.ok(scheduled().every(({ opts }) => opts.trigger === 'piggyback'));
  assert.equal(disk().schedule.reviewedDay, '2027-01-31');
});

for (const food of [90, 40]) {
  for (const first of ['tick', 'snapshot', 'scheduleSnapshot']) {
    test(`晨报空判断：${food === 40 ? '饿醒' : '自然醒'}由 ${first} 先结算，单次已完成但周项仍到点`, async (t) => {
      const { w, call, panel, queue, id, event, routine, disk } = await quietWake(t, food);
      if (first === 'tick') await w.tick();
      else await panel(first, { passive: true });
      assert.ok(!(await call({ action: 'drop', id })).failed);
      assert.ok(!(await call({ action: 'done', id: event })).failed);
      const body = deliverWake(wakeItems(queue));
      assert.match(body, /今日日程：到点事项单独提醒/);
      assert.doesNotMatch(body, /没有安排|全部完成|早间单次|晨间散步/);
      assert.match(body, /【日程提醒 07:15】.*早间周项/);
      assert.equal(body.split('早间周项').length, 2);
      assert.deepEqual(disk().schedule.remindedKeys.sort(), ['morning:2027-01-31', `r:${routine}:2027-01-31`]);
    });
  }
}

for (const action of ['done', 'drop', 'postpone']) {
  test(`晨报空判断：投递前对唯一单次执行 ${action}`, async (t) => {
    const { panel, queue, call, id } = await sleepingSchedule(t, 90);
    await panel('snapshot', { passive: true });
    assert.ok(!(await call({ action, id })).failed);
    const body = deliverWake(wakeItems(queue));
    assert.doesNotMatch(body, /到点事项单独提醒|【日程提醒/);
    if (action === 'done') {
      assert.match(body, /今日日程：.*已完成/);
      assert.doesNotMatch(body, /没有安排|晨间散步/);
    } else {
      assert.match(body, /今日日程：没有安排，轻松过一天/);
      assert.equal(body.includes('晨间散步'), action === 'postpone', '改至明天只在临近预览保留');
    }
  });
}

test('晨报空判断：周项已完成时保留计数，到点单次只在提醒里出现', async (t) => {
  const { panel, call, queue, id, routine } = await quietWake(t, 90);
  await panel('snapshot', { passive: true });
  assert.ok(!(await call({ action: 'drop', id })).failed);
  assert.ok(!(await call({ action: 'done', id: routine })).failed);
  const body = deliverWake(wakeItems(queue));
  assert.match(body, /今日日程：日常已完成 1 项/);
  assert.match(body, /【日程提醒 07:10】.*早间单次/);
  assert.equal(body.split('早间单次').length, 2);
  assert.doesNotMatch(body, /早间周项|没有安排|所有安排都已完成/);
});
