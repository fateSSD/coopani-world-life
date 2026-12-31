import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld, LIFE_DESCRIBE } from '../src/world.ts';
// 三期（career_phase3）默认关闭：既有 26 工具契约按关闭态比对
const DESCRIBE_TOOLS_DLC3_OFF = LIFE_DESCRIBE.tools.filter((t) => t.optionalDlc !== 'career_phase3');
import { StateStore, freshState, advance as advanceState, isBusy, collectedSouvenirCatalogIds } from '../src/state.ts';
import {
  HOBBY_IDS, HOBBY_LABEL, HOBBY_FLOOR, HOBBY_INITIAL_VALUE, HOBBY_OUTING_GAIN, HOBBY_SHOP_GAIN,
  hobbyWeekKey, weeklyVenueSchedule, getWeeklyVenueSchedule, formatWeeklyVenuePreview,
  decayHobbiesOnAdvance, ensureHobbyRecords, peekHobbyRecords, settleHobbyTaskOnComplete,
  reserveCreativeQuota, commitCreativeQuota, releaseCreativeQuota, ensureCreativeQuota, peekCreativeQuota,
  creativeQuotaView,
  validateHobbyActArgs, HOBBY_ACT_ACTIONS, HOBBY_ACT_TOOL_PARAMETERS,
  compCycleFor, compCycleRevealAtMs, enterHobbyCompetition, submitHobbyCompetition,
  settleDueHobbyCompetitions, hasDueHobbyCompetitions, hobbyCompRewardCash, compEntryScore,
  ensureLocalEntrantId, reconcileEntrantBinding,
  buildHobbiesCompetitionView, COMP_TRACKS, COMP_TRACK_LABEL, COMP_ENTRY_FEE,
} from '../src/hobbies-comp.ts';
import { writeArtifact, readArtifact, listArtifacts } from '../src/artifacts.ts';
import { buildUiSnapshotV2 } from '../src/ui-v2.ts';

const DAY_MS = 86_400_000;

function estTokens(s) {
  let nonAscii = 0;
  let ascii = 0;
  for (const ch of s) {
    if (ch.codePointAt(0) > 0x7f) nonAscii++;
    else ascii++;
  }
  return Math.round(nonAscii * 0.7 + ascii * 0.28);
}

function cleanupDir(dir) {
  rmSync(dir, { recursive: true, force: true });
}

function makeHost() {
  const pushed = [];
  const deferred = [];
  const warnings = [];
  return {
    pushed,
    deferred,
    warnings,
    log: {
      trace() {}, debug() {}, info() {},
      warn: (...a) => warnings.push(a.join(' ')),
      error: (...a) => warnings.push(a.join(' ')),
    },
    pushEvent: async (e, opts) => {
      const env = { ...e, ...(opts ? { trigger: opts.trigger } : {}), cursor: pushed.length + 1 };
      pushed.push(env);
      return env;
    },
    pushDeferred: (spec, opts) => { deferred.push({ spec, opts }); },
    store: {},
    drainPendingEvents: async () => [],
  };
}

async function startWorld(dir, nowSource, cfgPatch = {}, host = makeHost()) {
  const getNow = typeof nowSource === 'function' ? nowSource : () => nowSource;
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', ...cfgPatch },
    dataDir: dir,
    botName: '大肥鱼',
    now: getNow,
  });
  await world.start(host);
  return { world, host };
}

function getTool(world, name) {
  const t = world.tools().find((x) => x.name === name);
  assert.ok(t, `缺少工具 ${name}`);
  return t;
}

function makeDom() {
  class Node {
    constructor(tag = 'div') {
      this.tagName = String(tag).toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attrs = {};
      this.style = { cssText: '' };
      this.className = '';
      this.id = '';
      this.hidden = false;
      this.disabled = false;
      this.open = false;
      this.checked = false;
      this.value = '';
      this.type = '';
      this.title = '';
      this.src = '';
      this.alt = '';
      this._text = '';
      this.listeners = {};
      this.ownerDocument = null;
    }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    append(...nodes) {
      for (const n of nodes) {
        if (n === null || n === undefined) continue;
        if (typeof n === 'string' || typeof n === 'number') {
          const t = new Node('#text');
          t._text = String(n);
          this.children.push(t);
        } else {
          n.parentNode = this;
          this.children.push(n);
        }
      }
    }
    prepend(...nodes) {
      for (const n of [...nodes].reverse()) {
        if (!n) continue;
        if (typeof n === 'string' || typeof n === 'number') {
          const t = new Node('#text'); t._text = String(n);
          this.children.unshift(t);
        } else {
          n.parentNode = this;
          this.children.unshift(n);
        }
      }
    }
    addEventListener(ev, fn) { (this.listeners[ev] ??= []).push(fn); }
    click() { for (const fn of this.listeners.click || []) fn({ target: this }); }
    set innerHTML(v) { this.children = []; this._text = ''; if (v) this._text = String(v); }
    get innerHTML() { return this.textContent; }
    set textContent(v) { this.children = []; this._text = String(v ?? ''); }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  }
  const doc = {
    head: new Node('head'),
    body: new Node('body'),
    createElement(t) { const n = new Node(t); n.ownerDocument = doc; return n; },
    createTextNode(txt) { const n = new Node('#text'); n._text = String(txt ?? ''); return n; },
    getElementById(id) { return findOne(doc.head, (x) => x.id === id) || findOne(doc.body, (x) => x.id === id); },
    execCommand() { return true; },
  };
  doc.head.ownerDocument = doc;
  doc.body.ownerDocument = doc;
  return { doc, Node };
}

function findOne(node, pred) {
  if (!node) return null;
  if (pred(node)) return node;
  for (const ch of node.children || []) {
    const hit = findOne(ch, pred);
    if (hit) return hit;
  }
  return null;
}

function findAll(node, pred, out = []) {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const ch of node.children || []) findAll(ch, pred, out);
  return out;
}

function localNoonWithinCycle(baseIso = '2026-12-20T12:00:00+08:00') {
  const c = compCycleFor(new Date(baseIso).getTime());
  return { cycle: c, at: new Date(c.startAtMs + 12 * 3_600_000) };
}

function findLivehouseDate() {
  let d = new Date('2026-12-20T12:00:00+08:00');
  for (let i = 0; i < 80; i += 1) {
    const schedule = getWeeklyVenueSchedule(d.getTime(), '兰州');
    if (schedule.slots.some((s) => s.venueId === 'venue_livehouse')) return new Date(d.getTime());
    d = new Date(d.getTime() + DAY_MS);
  }
  throw new Error('80 天内未找到 Livehouse 场次');
}

/* ================================================================== */
/* 判据 1：顶层 busyLease、并发扣费与活动原子完工                        */
/* ================================================================== */

test('判据1：busyLease 跨重启/duty-break 硬拦截 outing 与 shop；在途/睡觉/已有活动全拦', async () => {
  const T0 = findLivehouseDate();
  const dir = mkdtempSync(join(tmpdir(), 'life-hb-busy-'));
  const store = new StateStore(dir);
  try {
    const until = new Date(T0.getTime() + 2 * 3_600_000).toISOString();
    const st = freshState(T0);
    st.busyLease = { leaseId: 'lease-duty-1', kind: 'street_duty', mode: 'duty-break', until, label: '街区值班' };
    store.save(st);

    // 未过期跨重启保留；过期 normalize 自动失效
    const loaded = store.load(new Date(T0.getTime() + 10 * 60_000));
    assert.equal(loaded.state.busyLease.leaseId, 'lease-duty-1');
    assert.equal(loaded.state.busyLease.mode, 'duty-break');
    assert.equal(loaded.state.busyLease.until, until);
    assert.equal(loaded.state.busyLease.label, '街区值班');
    assert.equal(isBusy(loaded.state, new Date(T0.getTime() + 10 * 60_000)), true, 'busyLease 未过期必须判忙');
    const expired = store.load(new Date(T0.getTime() + 3 * 3_600_000));
    assert.equal(expired.state.busyLease, null, '过期 busyLease 必须自动失效');
    assert.equal(isBusy(expired.state, new Date(T0.getTime() + 3 * 3_600_000)), false);

    // 用含活跃 duty-break 的存档启动世界
    store.save(st);
    let nowDate = new Date(T0.getTime() + 10 * 60_000);
    const { world } = await startWorld(dir, () => nowDate, { dlcCompanionEnabled: true });
    world.state.money.ownCash = 500;
    world.state.money.allowanceCash = 120;
    world.state.money.cash = 620;
    const tool = getTool(world, 'life_hobby_act');
    const schedule = getWeeklyVenueSchedule(nowDate.getTime(), world.town.name);
    const live = schedule.slots.find((s) => s.venueId === 'venue_livehouse');
    assert.ok(live, '本周应包含 Livehouse 场次');
    const shopSlot = schedule.slots.find((s) => s.kind === 'shop');
    assert.ok(shopSlot, '本周应包含逛店场次');

    const ownBefore = world.state.money.ownCash;
    const rOut = await tool.handler({ action: 'outing', hobbyId: live.hobbyId, venueId: live.venueId });
    assert.equal(rOut.ok, false);
    assert.equal(rOut.errorCode, 'BUSY');
    assert.match(rOut.text, /街区值班|duty-break|值班|占用|租约/);
    assert.equal(world.state.activity, null);
    assert.equal(world.state.money.ownCash, ownBefore, '被 busyLease 拦截不得扣费');

    const rShop = await tool.handler({ action: 'shop', hobbyId: shopSlot.hobbyId, venueId: shopSlot.venueId });
    assert.equal(rShop.ok, false);
    assert.equal(rShop.errorCode, 'BUSY');
    assert.equal(world.state.money.ownCash, ownBefore, 'duty-break 同样硬拦截 shop');
    assert.equal(world.state.money.allowanceCash, 120);

    // 过期 lease 不再拦截；随后验证睡觉/已有活动/在途三种拒绝
    world.state.busyLease = { leaseId: 'expired', kind: 'duty', mode: 'extra', until: new Date(nowDate.getTime() - 1000).toISOString() };
    assert.equal(isBusy(world.state, nowDate), false);

    world.state.asleepFrom = new Date(nowDate.getTime() - 3_600_000).toISOString();
    world.state.asleepUntil = new Date(nowDate.getTime() + 3_600_000).toISOString();
    world.state.sleepSessionId = 'sleep-busy-test';
    const rSleep = await tool.handler({ action: 'outing', hobbyId: live.hobbyId, venueId: live.venueId });
    assert.equal(rSleep.ok, false);
    assert.equal(rSleep.errorCode, 'ASLEEP');
    world.state.asleepFrom = '';
    world.state.asleepUntil = '';
    world.state.sleepSessionId = null;

    world.state.activity = {
      kind: 'act', id: 'study', label: '看书', from: new Date(nowDate.getTime() - 10 * 60_000).toISOString(),
      until: new Date(nowDate.getTime() + 20 * 60_000).toISOString(), minutes: 30, perMin: {},
    };
    const rAct = await tool.handler({ action: 'outing', hobbyId: live.hobbyId, venueId: live.venueId });
    assert.equal(rAct.ok, false);
    assert.equal(rAct.errorCode, 'BUSY');
    world.state.activity = null;

    writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
      schema: 1, phase: 'traveling', city: { id: 'x', name: '外地' }, destinationCity: '外地', updatedAt: nowDate.toISOString(),
      clock: { worldNow: nowDate.toISOString(), speed: 1 },
      tripId: 'trip-busy-test', modeId: 'bus',
    }), 'utf8');
    world.state.updatedAt = nowDate.toISOString();
    const rTrip = await tool.handler({ action: 'outing', hobbyId: live.hobbyId, venueId: live.venueId });
    assert.equal(rTrip.ok, false);
    assert.equal(rTrip.errorCode, 'NOT_HOME');
    unlinkSync(join(dir, 'journey-public.json'));
    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('判据1：余额仅够 1 张 Livehouse 门票时并发两次 outing 仅 1 笔成功；完工重载/重复 advance 只结算 1 次', async () => {
  const T0 = findLivehouseDate();
  const dir = mkdtempSync(join(tmpdir(), 'life-hb-conc-'));
  try {
    let nowDate = new Date(T0.getTime());
    const { world, host } = await startWorld(dir, () => nowDate, { dlcCompanionEnabled: true });
    const schedule = getWeeklyVenueSchedule(nowDate.getTime(), world.town.name);
    const live = schedule.slots.find((s) => s.venueId === 'venue_livehouse');
    assert.ok(live);
    assert.ok(live.durationMin >= 90 && live.durationMin <= 120, `outing 时长须 90–120，实际 ${live.durationMin}`);
    const tool = getTool(world, 'life_hobby_act');
    world.state.money.ownCash = live.ticketPrice;
    world.state.money.allowanceCash = 500;
    world.state.money.cash = live.ticketPrice + 500;

    const [a, b] = await Promise.all([
      tool.handler({ action: 'outing', hobbyId: 'music_art', venueId: 'venue_livehouse' }),
      tool.handler({ action: 'outing', hobbyId: 'music_art', venueId: 'venue_livehouse' }),
    ]);
    const okCount = [a, b].filter((r) => r.ok).length;
    assert.equal(okCount, 1, `并发双请求必须严格仅 1 笔成功：${JSON.stringify([a.ok, b.ok])}`);
    const failed = [a, b].find((r) => !r.ok);
    assert.equal(failed.errorCode, 'BUSY');
    assert.equal(world.state.money.ownCash, 0, 'ownCash 恰好扣一张门票');
    assert.equal(world.state.money.allowanceCash, 500, '绝不动用 allowanceCash');
    assert.equal(world.state.money.cash, 500);

    const act = world.state.activity;
    assert.ok(act, '成功请求必须写入在途活动');
    assert.equal(act.kind, 'act', '必须使用合法 kind:act');
    assert.equal(act.id, 'hobby_outing');
    assert.equal(act.minutes, live.durationMin);
    assert.equal(Date.parse(act.until) - Date.parse(act.from), live.durationMin * 60_000);
    assert.ok(act.hobbyTask, '必须附带持久化 hobbyTask');
    assert.equal(act.hobbyTask.hobbyId, 'music_art');
    assert.equal(act.hobbyTask.action, 'outing');
    assert.equal(act.hobbyTask.venueId, 'venue_livehouse');
    const taskId = act.hobbyTask.taskId;
    // 落盘可重载保留 hobbyTask
    const disk = JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
    assert.deepEqual(disk.activity.hobbyTask, act.hobbyTask, 'hobbyTask 必须白名单持久化到 state.activity');

    const musicBefore = ensureHobbyRecords(world.state).find((r) => r.hobbyId === 'music_art');
    const valBefore = musicBefore.value;
    const moodletsBefore = world.state.moodlets.length;
    const styleCountBefore = world.state.dlcCompanion.styleProfile?.sampleCount ?? 0;
    const pushesBefore = host.pushed.length;

    // 到期完工
    nowDate = new Date(Date.parse(act.until) + 5 * 60_000);
    await getTool(world, 'life_status').handler({});
    const musicAfter = ensureHobbyRecords(world.state).find((r) => r.hobbyId === 'music_art');
    assert.equal(musicAfter.value, Math.min(100, valBefore + HOBBY_OUTING_GAIN), '完工加爱好值 1 次');
    assert.equal(musicAfter.drops.length, 1, '掉落票根/摆件 1 份');
    assert.equal(musicAfter.drops[0].kind, 'ticket_stub');
    assert.equal(musicAfter.drops[0].taskId, taskId);
    assert.ok(musicAfter.drops[0].name.length > 0);
    assert.equal(world.state.moodlets.length, moodletsBefore + 1, '单次爱好完工只新增 1 条好心情胶囊');
    assert.equal(world.state.moodlets.some((m) => m.id === `hobby-${taskId}`), true, '情绪胶囊按 taskId 写入');
    assert.equal(world.state.moodlets.some((m) => m.source === 'hobby_outing' || m.source === 'hobby_shop'), false, '不得与通用活动心情双写重复胶囊');
    const styleAfter = world.state.dlcCompanion.styleProfile;
    assert.ok(styleAfter && styleAfter.sampleCount >= styleCountBefore + 1, '完工应调用单 38 recordStyleBehavior');
    assert.equal(styleAfter.processedEventIds.filter((id) => id === `hobby:act:${taskId}`).length, 1);
    assert.ok(world.state.dlcCompanion.hobbySettlements[taskId], '持久幂等台账应记录 taskId');
    assert.equal(world.state.dlcCompanion.hobbySettlements[taskId].settledAtMs > 0, true);
    assert.equal(world.state.activity, null);

    // 重复 advance + 重载后再次触发：绝不重复加分/掉宝
    const savedUpdated = world.state.updatedAt;
    world.state.updatedAt = new Date(nowDate.getTime() - 60_000).toISOString();
    advanceState(world.state, new Date(nowDate.getTime() + 60_000), {});
    assert.equal(ensureHobbyRecords(world.state).find((r) => r.hobbyId === 'music_art').value, musicAfter.value);
    assert.equal(ensureHobbyRecords(world.state).find((r) => r.hobbyId === 'music_art').drops.length, 1);
    world.state.updatedAt = savedUpdated;

    await world.stop();
    nowDate = new Date(nowDate.getTime() + 2 * 60_000);
    const { world: w2 } = await startWorld(dir, () => nowDate, { dlcCompanionEnabled: true });
    const reloadedMusic = ensureHobbyRecords(w2.state).find((r) => r.hobbyId === 'music_art');
    assert.equal(reloadedMusic.value, musicAfter.value, '重载后不重复加分');
    assert.equal(reloadedMusic.drops.length, 1, '重载后不重复掉宝');
    await getTool(w2, 'life_status').handler({});
    assert.equal(ensureHobbyRecords(w2.state).find((r) => r.hobbyId === 'music_art').value, musicAfter.value);
    assert.equal(ensureHobbyRecords(w2.state).find((r) => r.hobbyId === 'music_art').drops.length, 1);

    // 纯函数重复结算同一 hobbyTask 幂等
    const dupTask = { taskId: 'fixed-task-1', hobbyId: 'photography', action: 'shop', venueId: 'venue_darkroom' };
    const first = settleHobbyTaskOnComplete(w2.state, dupTask, nowDate.getTime());
    const second = settleHobbyTaskOnComplete(w2.state, dupTask, nowDate.getTime());
    assert.equal(first.settled, true);
    assert.equal(second.settled, false);
    assert.equal(second.duplicate, true);
    const photoRec = ensureHobbyRecords(w2.state).find((r) => r.hobbyId === 'photography');
    assert.equal(photoRec.drops.filter((d) => d.id === 'fixed-task-1').length, 1);
    await w2.stop();
  } finally {
    cleanupDir(dir);
  }
});

/* ================================================================== */
/* 判据 2：幂等衰减与真实每日配额                                        */
/* ================================================================== */

test('判据2：爱好 45 满 14 天后同周重复 advance 仅衰减 1 次；多周后保底 20 不再降，从未超过 20 不降', () => {
  const T0 = new Date('2026-12-01T10:00:00+08:00').getTime();
  const st = freshState(new Date(T0));
  const recs = ensureHobbyRecords(st);
  const journal = recs.find((r) => r.hobbyId === 'reading_journal');
  journal.value = 45;
  journal.lastActiveAtMs = T0;
  const craft = recs.find((r) => r.hobbyId === 'craft_diy');
  craft.value = 12;
  craft.lastActiveAtMs = T0;
  const board = recs.find((r) => r.hobbyId === 'collect_boardgame');
  board.value = 20;
  board.lastActiveAtMs = T0;

  const advanceAt = (ms) => {
    const d = new Date(ms);
    st.updatedAt = new Date(ms - 60_000).toISOString();
    advanceState(st, d, {});
  };

  const day14 = T0 + 14 * DAY_MS;
  advanceAt(day14);
  assert.equal(journal.value, 43, '满 14 天衰减 1 次 -2');
  assert.equal(journal.lastDecayWeekKey, hobbyWeekKey(day14));
  // 同一周内重复 advance（含加 1 小时、同周不同日）绝不连扣
  advanceAt(day14 + 3_600_000);
  advanceAt(day14 + 12 * 3_600_000);
  assert.equal(journal.value, 43, '同一周内重复 advance 只衰减 1 次');
  // 多周：每周跨一个新周 -2，直到保底 20
  advanceAt(day14 + 7 * DAY_MS);
  assert.equal(journal.value, 41, '第 21 天再 -2');
  advanceAt(day14 + 14 * DAY_MS);
  assert.equal(journal.value, 39);
  advanceAt(day14 + 120 * DAY_MS);
  assert.equal(journal.value, 20, '多周后必须保底 20，永不归零');
  advanceAt(day14 + 200 * DAY_MS);
  assert.equal(journal.value, 20, '保底 20 不再降');
  assert.equal(craft.value, 12, '从未超过 20 的爱好不衰减');
  assert.equal(board.value, 20, '恰好 20 的爱好不降');
  assert.ok(HOBBY_IDS.length === 6);
  assert.equal(HOBBY_FLOOR, 20);
});

test('判据2：dailyArticleQuota=2 并发 3 次 write_artifact 第 3 次被拦；写盘失败释放预占并重试成功', async () => {
  const now = new Date('2026-12-20T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-hb-quota-'));
  const dirFail = mkdtempSync(join(tmpdir(), 'life-hb-quota-fail-'));
  try {
    assert.equal(LIFE_DEFAULTS().dailyArticleQuota, 2);
    assert.equal(LIFE_DEFAULTS().dailyImageQuota, 3);
    const { world } = await startWorld(dir, now, { dlcCompanionEnabled: true });
    const tool = getTool(world, 'life_hobby_act');
    const results = await Promise.all([
      tool.handler({ action: 'write_artifact', hobbyId: 'reading_journal', title: '第一篇', content: '第一篇手记正文，记录清晨的光。' }),
      tool.handler({ action: 'write_artifact', hobbyId: 'reading_journal', title: '第二篇', content: '第二篇手记正文，记录午后的风。' }),
      tool.handler({ action: 'write_artifact', hobbyId: 'reading_journal', title: '第三篇', content: '第三篇手记正文，记录夜里的灯。' }),
    ]);
    const oks = results.filter((r) => r.ok);
    const rejected = results.filter((r) => !r.ok);
    assert.equal(oks.length, 2, '并发 3 次仅 2 次成功');
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].errorCode, 'QUOTA_EXCEEDED');
    const q = world.state.dlcCompanion.creativeQuota;
    assert.equal(q.dateKey, '2026-12-20');
    assert.equal(q.articlesReserved, 0, '完成后预占清零');
    assert.equal(q.articlesUsed, 2, '当日已用 2 篇');
    assert.equal(q.imagesUsed, 0);
    assert.equal(q.imagesReserved, 0);
    const listed = listArtifacts(dir);
    assert.equal(listed.ok, true);
    assert.equal(listed.articles.length, 2, '仅 2 篇落盘到 artifacts/*.md');
    for (const r of oks) {
      assert.equal(existsSync(join(dir, 'life-artifacts', `${r.artifactId}.md`)), true);
      const readBack = readArtifact(dir, r.artifactId);
      assert.equal(readBack.ok, true);
    }

    // 面板配额设置：0 = 关闭，自定义上限生效且持久化
    const offRes = await world.panelInvoke('extensions', 'setCreativeLimits', [{ dailyArticleQuota: 0, dailyImageQuota: 0 }]);
    assert.equal(offRes.ok, true);
    assert.equal(world.cfg.dailyArticleQuota, 0);
    assert.equal(world.cfg.dailyImageQuota, 0);
    const disabled = await tool.handler({ action: 'write_artifact', hobbyId: 'reading_journal', title: '关闭测试', content: '不应落盘' });
    assert.equal(disabled.ok, false);
    assert.equal(disabled.errorCode, 'QUOTA_DISABLED');
    assert.equal(listArtifacts(dir).articles.length, 2);
    // 生图配额同样受 0/关闭拦截（纯函数验证）
    const stImg = freshState(now);
    assert.equal(reserveCreativeQuota(stImg, 'image', now.getTime(), 0).ok, false);
    for (let i = 0; i < 3; i += 1) {
      const r = reserveCreativeQuota(stImg, 'image', now.getTime(), 3);
      assert.equal(r.ok, true);
      commitCreativeQuota(stImg, r.reservation, now.getTime());
    }
    const r4 = reserveCreativeQuota(stImg, 'image', now.getTime(), 3);
    assert.equal(r4.ok, false);
    assert.equal(r4.errorCode, 'QUOTA_EXCEEDED');
    assert.equal(peekCreativeQuota(stImg, now.getTime()).imagesUsed, 3);

    const restored = await world.panelInvoke('extensions', 'setCreativeLimits', [{ dailyArticleQuota: 4, dailyImageQuota: 3 }]);
    assert.equal(restored.ok, true);
    const badTrue = await world.panelInvoke('extensions', 'setCreativeLimits', [{ dailyArticleQuota: true }]);
    assert.equal(badTrue.ok, false);
    assert.equal(badTrue.errorCode, 'INVALID_LIMIT');
    const badArr = await world.panelInvoke('extensions', 'setCreativeLimits', [{ dailyImageQuota: [] }]);
    assert.equal(badArr.ok, false);
    assert.equal(badArr.errorCode, 'INVALID_LIMIT');
    assert.equal(world.cfg.dailyArticleQuota, 4, '非数字强转入参不得改写配额');
    assert.equal(world.cfg.dailyImageQuota, 3);
    const fourth = await tool.handler({ action: 'write_artifact', hobbyId: 'photography', title: '第四篇', content: '自定义上限 4 篇应允许落盘。' });
    assert.equal(fourth.ok, true, fourth.text);
    assert.equal(world.state.dlcCompanion.creativeQuota.articlesUsed, 3);
    await world.stop();

    // 写盘失败：释放预占不白耗，移除障碍后重试成功
    const { world: wFail } = await startWorld(dirFail, now, { dlcCompanionEnabled: true });
    const toolFail = getTool(wFail, 'life_hobby_act');
    writeFileSync(join(dirFail, 'life-artifacts'), 'blocker-file', 'utf8');
    const failed = await toolFail.handler({ action: 'write_artifact', hobbyId: 'reading_journal', title: '失败篇', content: '这次写盘会失败。' });
    assert.equal(failed.ok, false);
    let qf = peekCreativeQuota(wFail.state, now.getTime());
    assert.equal(qf.articlesReserved, 0, '失败后必须在 finally 释放预占');
    assert.equal(qf.articlesUsed, 0, '失败不计入已用');
    assert.equal(wFail.state.dlcCompanion.creativeQuota.articlesReserved, 0);
    unlinkSync(join(dirFail, 'life-artifacts'));
    const retried = await toolFail.handler({ action: 'write_artifact', hobbyId: 'reading_journal', title: '重试篇', content: '释放后重试应成功落盘。' });
    assert.equal(retried.ok, true, retried.text);
    qf = peekCreativeQuota(wFail.state, now.getTime());
    assert.equal(qf.articlesUsed, 1);
    assert.equal(qf.articlesReserved, 0);
    assert.equal(existsSync(join(dirFail, 'life-artifacts', `${retried.artifactId}.md`)), true);
    await wFail.stop();
  } finally {
    cleanupDir(dir);
    cleanupDir(dirFail);
  }
});

test('判据2：跨本地零点旧日预占回调按原 dateKey 核对，绝不误减新日计数或造成负数', () => {
  const d1 = new Date('2026-12-20T23:59:50+08:00').getTime();
  const d2 = new Date('2026-12-21T00:00:10+08:00').getTime();
  const st = freshState(new Date(d1));
  const r1 = reserveCreativeQuota(st, 'article', d1, 2);
  assert.equal(r1.ok, true);
  assert.equal(r1.reservation.dateKey, '2026-12-20');
  assert.equal(st.dlcCompanion.creativeQuota.articlesReserved, 1);

  // 跨零点：新日配额独立清零（并另有一次新日预占）
  const r2 = reserveCreativeQuota(st, 'article', d2, 2);
  assert.equal(r2.ok, true);
  assert.equal(r2.reservation.dateKey, '2026-12-21');
  assert.equal(st.dlcCompanion.creativeQuota.dateKey, '2026-12-21');
  assert.equal(st.dlcCompanion.creativeQuota.articlesReserved, 1);
  assert.equal(st.dlcCompanion.creativeQuota.articlesUsed, 0);

  // 旧日成功回调迟到：按原 dateKey 核对 → 跳过，不改新日计数
  const oldCommit = commitCreativeQuota(st, r1.reservation, d2);
  assert.equal(oldCommit.applied, false);
  assert.equal(oldCommit.skippedByDateRollover, true);
  assert.equal(st.dlcCompanion.creativeQuota.articlesReserved, 1, '新日预占不被旧回调误减');
  assert.equal(st.dlcCompanion.creativeQuota.articlesUsed, 0, '新日已用不被旧回调误加');

  // 旧日失败释放迟到：同样跳过，不误减新日预占、不出现负数
  const oldRelease = releaseCreativeQuota(st, r1.reservation, d2);
  assert.equal(oldRelease.applied, false);
  assert.equal(oldRelease.skippedByDateRollover, true);
  assert.equal(st.dlcCompanion.creativeQuota.articlesReserved, 1);
  assert.equal(st.dlcCompanion.creativeQuota.articlesUsed, 0);

  // 新日自己的预占可正常提交并夹到非负
  const newCommit = commitCreativeQuota(st, r2.reservation, d2);
  assert.equal(newCommit.applied, true);
  assert.equal(st.dlcCompanion.creativeQuota.articlesReserved, 0);
  assert.equal(st.dlcCompanion.creativeQuota.articlesUsed, 1);
  releaseCreativeQuota(st, r2.reservation, d2);
  assert.equal(st.dlcCompanion.creativeQuota.articlesReserved, 0, '重复释放/多减必须夹到 0，绝不出现负数');
  assert.ok(st.dlcCompanion.creativeQuota.articlesReserved >= 0);
  assert.ok(st.dlcCompanion.creativeQuota.articlesUsed >= 0);

  // 同日预占成功 → 失败释放，重复释放不出现负值
  const r3 = reserveCreativeQuota(st, 'image', d2, 3);
  assert.equal(r3.ok, true);
  releaseCreativeQuota(st, r3.reservation, d2);
  releaseCreativeQuota(st, r3.reservation, d2);
  assert.equal(st.dlcCompanion.creativeQuota.imagesReserved, 0);
  assert.equal(st.dlcCompanion.creativeQuota.imagesUsed, 0);
});

/* ================================================================== */
/* 判据 3：双周赛全边界                                                 */
/* ================================================================== */

test('判据3：无 Hub 持久 localEntrantId；重复报名拒零扣费；交稿冻结；离线报名后绑定 petId 不丢单不重复', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-hb-comp-'));
  const dirBind = mkdtempSync(join(tmpdir(), 'life-hb-comp-bind-'));
  try {
    const { cycle, at } = localNoonWithinCycle();
    let nowDate = new Date(at.getTime());
    const { world, host } = await startWorld(dir, () => nowDate, { dlcCompanionEnabled: true });
    const tool = getTool(world, 'life_hobby_act');
    world.state.money.ownCash = 500;
    world.state.money.allowanceCash = 100;
    world.state.money.cash = 600;

    const enter = await tool.handler({ action: 'comp_enter', track: 'cooking' });
    assert.equal(enter.ok, true, enter.text);
    const localId = world.state.dlcCompanion.localEntrantId;
    assert.match(localId, /^[0-9a-f-]{36}$/i, '首次参赛应生成持久 UUID');
    assert.equal(enter.entry.entrantId, localId);
    assert.equal(enter.entry.cycleId, cycle.cycleId);
    assert.equal(world.state.money.ownCash, 470, '报名费 ¥30 own_only');
    assert.equal(world.state.money.allowanceCash, 100, '零花钱不动');

    // 同周期同赛道重复报名被拒且零扣费
    const again = await tool.handler({ action: 'comp_enter', track: 'cooking' });
    assert.equal(again.ok, false);
    assert.equal(again.errorCode, 'ALREADY_ENTERED');
    assert.equal(world.state.money.ownCash, 470, '重复报名不得再扣费');
    assert.equal(world.state.dlcCompanion.competitions.filter((e) => e.cycleId === cycle.cycleId && e.track === 'cooking').length, 1);

    // 交稿冻结
    const rec = ensureHobbyRecords(world.state).find((r) => r.hobbyId === 'garden_cook');
    rec.value = 73;
    world.state.knowledge = 31;
    const submit = await tool.handler({ action: 'comp_submit', track: 'cooking', workSummary: '一锅慢炖的番茄牛腩，汤汁收得刚好。' });
    assert.equal(submit.ok, true, submit.text);
    const entry = world.state.dlcCompanion.competitions.find((e) => e.cycleId === cycle.cycleId && e.track === 'cooking');
    assert.equal(entry.submitted, true);
    assert.equal(entry.frozenHobbyVal, 73);
    assert.equal(entry.frozenKnowledge, 31);
    assert.ok(entry.frozenWorkQuality >= 20);
    assert.ok(entry.submittedAtMs > 0);
    const frozenSnapshot = { ...entry };

    // 交稿后爱好衰减/知识变动绝不改冻结成绩
    rec.value = 25;
    world.state.knowledge = 5;
    advanceState(world.state, new Date(nowDate.getTime() + 2 * DAY_MS), {});
    const entryAfterDecay = world.state.dlcCompanion.competitions.find((e) => e.cycleId === cycle.cycleId && e.track === 'cooking');
    assert.equal(entryAfterDecay.frozenHobbyVal, frozenSnapshot.frozenHobbyVal, '冻结爱好值不得被后续衰减篡改');
    assert.equal(entryAfterDecay.frozenKnowledge, frozenSnapshot.frozenKnowledge, '冻结见识不得被后续变动篡改');
    assert.equal(entryAfterDecay.frozenWorkQuality, frozenSnapshot.frozenWorkQuality);
    const submitAgain = await tool.handler({ action: 'comp_submit', track: 'cooking', workSummary: '再次交稿' });
    assert.equal(submitAgain.ok, false);
    assert.equal(submitAgain.errorCode, 'ALREADY_SUBMITTED');
    await world.stop();

    // 重载：localEntrantId 不漂移，重复报名仍被拒零扣费
    const { world: w2 } = await startWorld(dir, () => nowDate, { dlcCompanionEnabled: true });
    assert.equal(w2.state.dlcCompanion.localEntrantId, localId);
    const tool2 = getTool(w2, 'life_hobby_act');
    const ownBeforeDup = w2.state.money.ownCash;
    const dupReload = await tool2.handler({ action: 'comp_enter', track: 'cooking' });
    assert.equal(dupReload.ok, false);
    assert.equal(dupReload.errorCode, 'ALREADY_ENTERED');
    assert.equal(w2.state.money.ownCash, ownBeforeDup);
    await w2.stop();

    // 离线报名后绑定 Hub petId：主体迁移稳定、可结算、不丢单、不重复参赛
    let nowBind = new Date(at.getTime());
    const { world: wb, host: hostB } = await startWorld(dirBind, () => nowBind, { dlcCompanionEnabled: true });
    const toolB = getTool(wb, 'life_hobby_act');
    wb.state.money.ownCash = 400;
    wb.state.money.allowanceCash = 50;
    wb.state.money.cash = 450;
    const eB = await toolB.handler({ action: 'comp_enter', track: 'photo' });
    assert.equal(eB.ok, true, eB.text);
    const localB = wb.state.dlcCompanion.localEntrantId;
    const sB = await toolB.handler({ action: 'comp_submit', track: 'photo', workSummary: '一组清晨河岸的胶片纪实。' });
    assert.equal(sB.ok, true, sB.text);
    const frozenB = wb.state.dlcCompanion.competitions.find((e) => e.cycleId === cycle.cycleId && e.track === 'photo');
    const expectedReward = hobbyCompRewardCash(frozenB);
    const ownBeforeBind = wb.state.money.ownCash;

    // 模拟 Hub 登录绑定 petId
    wb.hubAuth = {
      schema: 1, hubUrl: 'https://hub.example.test', petId: 'pet-hub-12345', token: 'tok', displayName: '大肥鱼',
      updatedAt: nowBind.toISOString(),
    };
    const dupBind = await toolB.handler({ action: 'comp_enter', track: 'photo' });
    assert.equal(dupBind.ok, false);
    assert.equal(dupBind.errorCode, 'ALREADY_ENTERED');
    assert.equal(wb.state.money.ownCash, ownBeforeBind, '绑定后同周期同赛道重复报名必须拒收且零扣费');
    const entriesAfterBind = wb.state.dlcCompanion.competitions.filter((e) => e.cycleId === cycle.cycleId && e.track === 'photo');
    assert.equal(entriesAfterBind.length, 1, '离线记录与绑定身份必须合并为同一主体，不重复参赛');
    assert.equal(entriesAfterBind[0].entrantId, 'pet-hub-12345', '已报名周期主体迁移到绑定 petId');
    assert.equal(entriesAfterBind[0].frozenHobbyVal, frozenB.frozenHobbyVal);
    assert.notEqual(localB, 'pet-hub-12345');

    // 到揭晓日结算：不丢单，只发 1 次奖
    const ownBeforeSettle = wb.state.money.ownCash;
    nowBind = new Date(cycle.revealAtMs + 3_600_000);
    wb.state.updatedAt = nowBind.toISOString();
    const prePushed = hostB.pushed.length;
    const trigger = await toolB.handler({ action: 'practice', hobbyId: 'photography' });
    assert.equal(trigger.ok, true, trigger.text);
    const settledEntry = wb.state.dlcCompanion.competitions.find((e) => e.cycleId === cycle.cycleId && e.track === 'photo');
    assert.ok(settledEntry.settledAtMs > 0, '已报名周期必须可结算');
    assert.equal(wb.state.money.ownCash, ownBeforeSettle + expectedReward, '奖金只入账 1 次');
    assert.equal(wb.state.dlcCompanion.unpackQueue.filter((q) => q.cycleId === cycle.cycleId && q.track === 'photo').length, 1);
    const flushEv = hostB.pushed.slice(prePushed).filter((e) => e.type === 'life.hobby_comp' && e.senderKey === `hobby-comp:${cycle.cycleId}:result`);
    assert.equal(flushEv.length, 1);
    assert.equal(flushEv[0].trigger, 'flush');
    assert.match(flushEv[0].text, /摄影/);
    await wb.stop();
  } finally {
    cleanupDir(dir);
    cleanupDir(dirBind);
  }
});

test('判据3：离线跨 2 周期×全 4 赛道 + 重复 advance + 关开 DLC + 满 6 格荣誉柜 + 存盘失败重放', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-hb-comp-big-'));
  try {
    const cA = compCycleFor(new Date('2026-12-20T12:00:00+08:00').getTime());
    const TA = new Date(cA.startAtMs + 12 * 3_600_000);
    const cB = compCycleFor(cA.revealAtMs + 12 * 3_600_000);
    const TB = new Date(cB.startAtMs + 12 * 3_600_000);
    const TAfterB = new Date(cB.revealAtMs + 12 * 3_600_000);
    assert.notEqual(cA.cycleId, cB.cycleId);
    assert.ok(compCycleFor(TB.getTime()).cycleId === cB.cycleId);
    assert.equal(compCycleRevealAtMs(cA.cycleId), cA.revealAtMs);
    assert.equal(compCycleRevealAtMs(cB.cycleId), cB.revealAtMs);

    let nowDate = new Date(TA.getTime());
    const { world, host } = await startWorld(dir, () => nowDate, { dlcCompanionEnabled: true });
    const tool = getTool(world, 'life_hobby_act');
    world.state.money.ownCash = 5000;
    world.state.money.allowanceCash = 300;
    world.state.money.cash = 5300;
    world.state.knowledge = 22;
    // 预置满 6 格荣誉柜（单 44：display_cabinet 强校验购柜，此处补购柜夹具）
    world.state.homeDecor.ownedIds.push('lr_cabinet_honor');
    world.state.homeDecor.placed['living_room.furniture'] = 'lr_cabinet_honor';
    world.state.homeDecor.honorCabinet = Array.from({ length: 6 }, (_, i) => ({
      id: `pre-cab-${i}`, kind: 'souvenir', title: `旧藏纪念 ${i + 1}`, note: '既有收藏',
    }));

    // 周期 A：工具报名并交稿全 4 赛道（含作品编号冻结）
    const artA = writeArtifact(dir, { id: 'comp-art-a', title: '双周写作稿', dateKey: '2026-12-20', summary: '写作赛道稿件', body: '一段关于清晨河谷的散文，反复修改了很多遍，字句之间留着风声。', updatedAtMs: TA.getTime() });
    assert.equal(artA.ok, true);
    const hobbyVals = { cooking: 61, craft: 72, photo: 83, writing: 94 };
    const recs = ensureHobbyRecords(world.state);
    const trackHobby = { cooking: 'garden_cook', craft: 'craft_diy', photo: 'photography', writing: 'reading_journal' };
    for (const tr of COMP_TRACKS) recs.find((r) => r.hobbyId === trackHobby[tr]).value = hobbyVals[tr];
    for (const tr of COMP_TRACKS) {
      const e = await tool.handler({ action: 'comp_enter', track: tr });
      assert.equal(e.ok, true, `${tr} enter: ${e.text}`);
      const s = await tool.handler({
        action: 'comp_submit', track: tr,
        ...(tr === 'writing' ? { artifactId: 'comp-art-a' } : {}),
        workSummary: `${COMP_TRACK_LABEL[tr]}赛道交稿摘要`,
      });
      assert.equal(s.ok, true, `${tr} submit: ${s.text}`);
    }

    // 关 DLC（此时未到揭晓日，不触发结算）
    const off = await world.panelInvoke('extensions', 'toggleDlcCompanion', [{ enabled: false }]);
    assert.equal(off.ok, true);
    assert.equal(world.tools().some((t) => t.name === 'life_hobby_act'), false);
    const disabledCall = await tool.handler({ action: 'practice', hobbyId: 'photography' });
    assert.equal(disabledCall.ok, false);
    assert.equal(disabledCall.errorCode, 'DLC_DISABLED');

    // 离线到达周期 B 时间：以纯函数在 state 上为周期 B 全 4 赛道报名+交稿
    nowDate = new Date(TB.getTime());
    for (const tr of COMP_TRACKS) {
      const e = enterHobbyCompetition(world.state, { track: tr, nowMs: TB.getTime(), townName: world.town.name });
      assert.equal(e.ok, true, `B ${tr} enter: ${e.text}`);
      const s = submitHobbyCompetition(world.state, { track: tr, nowMs: TB.getTime(), workSummary: `B 周期 ${tr} 交稿摘要，内容更长一些以提升质量。`, townName: world.town.name, dataDir: dir });
      assert.equal(s.ok, true, `B ${tr} submit: ${s.text}`);
    }
    // 记录两周期期望奖金（从当前 state 原始 entries 计算）
    const rawEntries = world.state.dlcCompanion.competitions;
    const expectedRewards = new Map();
    for (const e of rawEntries) {
      if ((e.cycleId === cA.cycleId || e.cycleId === cB.cycleId) && e.submittedAtMs) {
        expectedRewards.set(`${e.cycleId}|${e.track}`, hobbyCompRewardCash(e));
      }
    }
    assert.equal(expectedRewards.size, 8, '两周期×四赛道应共 8 条已交稿记录');
    const expectedTotal = [...expectedRewards.values()].reduce((a, b) => a + b, 0);

    // 离线跨过 B 揭晓日：先在 DLC 关闭态触发普通推进清掉期间生活开销，再注入结算存盘失败
    nowDate = new Date(TAfterB.getTime());
    await getTool(world, 'life_status').handler({});
    const ownBeforeSettle = world.state.money.ownCash;
    world.state.updatedAt = nowDate.toISOString();
    world.store.save(world.state);
    world.stateSaveDirty = false;
    const origSave = world.store.save.bind(world.store);
    let failSave = true;
    world.store.save = (...args) => {
      if (failSave) throw new Error('injected settle save failure');
      return origSave(...args);
    };
    const prePushed = host.pushed.length;
    const on = await world.panelInvoke('extensions', 'toggleDlcCompanion', [{ enabled: true }]);
    assert.equal(on.ok, true, '开启回调本身应返回 ok（结算失败仅回滚待重放）');
    // 原子回滚内存：未结算/未发奖/未入队列/未推通知
    assert.equal(world.state.money.ownCash, ownBeforeSettle, '结算存盘失败不得入账奖金');
    assert.equal(world.state.dlcCompanion.unpackQueue.length, 0, '结算存盘失败不得写入奖杯队列');
    const rolledEntries = world.state.dlcCompanion.competitions.filter((e) => e.cycleId === cA.cycleId || e.cycleId === cB.cycleId);
    assert.equal(rolledEntries.length, 8);
    assert.ok(rolledEntries.every((e) => !e.settledAtMs), '回滚后全部条目必须保持未结算');
    assert.equal(host.pushed.slice(prePushed).filter((e) => e.type === 'life.hobby_comp').length, 0, '回滚后不得推送赛果');

    // 恢复存盘并重放：精确补发 1 次
    failSave = false;
    world.store.save = origSave;
    const replay = await tool.handler({ action: 'practice', hobbyId: 'music_art' });
    assert.equal(replay.ok, true, replay.text);
    const afterEntries = world.state.dlcCompanion.competitions.filter((e) => e.cycleId === cA.cycleId || e.cycleId === cB.cycleId);
    assert.equal(afterEntries.length, 8);
    assert.ok(afterEntries.every((e) => e.settledAtMs > 0), '全部 8 条必须结算并标记 settledAtMs');
    for (const e of afterEntries) {
      assert.equal(e.rewardCash, expectedRewards.get(`${e.cycleId}|${e.track}`), `${e.cycleId}/${e.track} 奖金精确`);
    }
    assert.equal(world.state.money.ownCash, ownBeforeSettle + expectedTotal, '两周期四赛道奖金精确各发 1 次');
    assert.equal(world.state.dlcCompanion.unpackQueue.length, 8, '8 座奖杯/徽章全部落入 unpackQueue');
    for (const q of world.state.dlcCompanion.unpackQueue) {
      assert.equal(q.kind, 'souvenir', '奖杯/徽章必须以可上柜的 souvenir 形态入队');
      assert.equal(q.nonResellable, true);
      assert.equal(q.status, 'queued');
      assert.ok(q.name.includes('双周雅集'));
      assert.ok(q.bundleItemId.startsWith('hobby-comp:'));
    }
    const compPushes = host.pushed.slice(prePushed).filter((e) => e.type === 'life.hobby_comp');
    assert.equal(compPushes.length, 2, '每个 cycleId 合并 1 条 flush 通知');
    const byCycle = new Map(compPushes.map((e) => [e.senderKey, e]));
    for (const cid of [cA.cycleId, cB.cycleId]) {
      const ev = byCycle.get(`hobby-comp:${cid}:result`);
      assert.ok(ev, `缺少 ${cid} 赛果通知`);
      assert.equal(ev.trigger, 'flush');
      for (const label of ['烹饪', '手作', '摄影', '写作']) assert.match(ev.text, new RegExp(label));
    }
    // 持久化到磁盘可重载
    const diskState = JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
    assert.equal(diskState.dlcCompanion.unpackQueue.length, 8);
    assert.equal(diskState.dlcCompanion.competitions.filter((e) => e.settledAtMs > 0).length >= 8, true);

    // 重复 advance / 重复触发结算：绝不重复发奖
    const creditAfterSettle = world.state.money.ownCash;
    const pushCountAfter = host.pushed.filter((e) => e.type === 'life.hobby_comp').length;
    world.state.updatedAt = new Date(nowDate.getTime() - 60_000).toISOString();
    advanceState(world.state, new Date(nowDate.getTime() + 60_000), {});
    const again = await tool.handler({ action: 'practice', hobbyId: 'garden_cook' });
    assert.equal(again.ok, true, again.text);
    assert.equal(world.state.money.ownCash, creditAfterSettle, '重复推进/重复结算不得重复发奖');
    assert.equal(world.state.dlcCompanion.unpackQueue.length, 8, '队列不重复增长');
    assert.equal(host.pushed.filter((e) => e.type === 'life.hobby_comp').length, pushCountAfter, '通知不重复发送');

    // 满 6 格荣誉柜：安全留存于队列，腾位后可用 life_journey_unpack 取出上柜
    const unpackTool = getTool(world, 'life_journey_unpack');
    const firstTrophy = world.state.dlcCompanion.unpackQueue[0];
    const fullRes = await unpackTool.handler({ action: 'display_cabinet', bundleItemId: firstTrophy.bundleItemId });
    assert.equal(fullRes.ok, false);
    assert.equal(fullRes.errorCode, 'CABINET_FULL');
    assert.equal(world.state.dlcCompanion.unpackQueue.length, 8, '满柜拒收但条目完整留存');
    assert.equal(world.state.homeDecor.honorCabinet.some((x) => x.title === firstTrophy.name), false);
    world.state.homeDecor.honorCabinet.pop();
    const upRes = await unpackTool.handler({ action: 'display_cabinet', bundleItemId: firstTrophy.bundleItemId });
    assert.equal(upRes.ok, true, upRes.text);
    assert.equal(world.state.dlcCompanion.unpackQueue.length, 7, '上柜成功后移出队列');
    assert.equal(world.state.homeDecor.honorCabinet.length, 6);
    assert.ok(world.state.homeDecor.honorCabinet.some((x) => x.title === firstTrophy.name), '奖杯应可上荣誉柜');
    /* 单 44：雅集奖杯一律写 kind:'trophy' + sourceId=unpackItemId，绝不进 state.specialties，也不污染纪念品收集册。 */
    const placedTrophy = world.state.homeDecor.honorCabinet.find((x) => x.title === firstTrophy.name);
    assert.equal(placedTrophy.kind, 'trophy', '奖杯格 kind 必须是 trophy');
    assert.equal(placedTrophy.sourceId, firstTrophy.bundleItemId, 'sourceId 复用结算键 unpackItemId');
    assert.equal(world.state.specialties.some((s) => /^hc-/.test(s.id) || /^hobby-comp/.test(s.tripId ?? '')), false, '奖杯不得进 specialties');
    assert.equal(collectedSouvenirCatalogIds(world.state).has(`hobby-comp-${firstTrophy.track}`), false, '奖杯不得计入纪念品收集册');
    assert.ok(world.state.dlcCompanion.unpackedHistory.some((h) => h.bundleItemId === firstTrophy.bundleItemId), '入柜同步结清队列并记入历史');

    // 新周期可正常报名
    const cycleC = compCycleFor(TAfterB.getTime());
    assert.notEqual(cycleC.cycleId, cA.cycleId);
    assert.notEqual(cycleC.cycleId, cB.cycleId);
    const ownBeforeNew = world.state.money.ownCash;
    const newEnter = await tool.handler({ action: 'comp_enter', track: 'cooking' });
    assert.equal(newEnter.ok, true, newEnter.text);
    assert.equal(newEnter.entry.cycleId, cycleC.cycleId);
    assert.equal(world.state.money.ownCash, ownBeforeNew - COMP_ENTRY_FEE, '新周期报名可正常扣费');
    assert.equal(world.state.dlcCompanion.competitions.some((e) => e.cycleId === cycleC.cycleId && e.track === 'cooking' && !e.settledAtMs), true);
    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});

/* ================================================================== */
/* 判据 4：六动作严格 Schema、预算与无头 DOM                             */
/* ================================================================== */

test('判据4：6 动作严格判别联合 Schema 合法/缺必填/错位拒收 + 关闭 15/18/21 零变化 + 开启 1:1 与预算', async () => {
  // 纯校验：6 动作合法 + 各类非法
  assert.equal(HOBBY_ACT_ACTIONS.length, 6);
  assert.equal(HOBBY_ACT_TOOL_PARAMETERS.oneOf.length, 6);
  const validSamples = [
    { action: 'practice', hobbyId: 'photography' },
    { action: 'outing', hobbyId: 'music_art', venueId: 'venue_livehouse' },
    { action: 'shop', hobbyId: 'photography', venueId: 'venue_darkroom' },
    { action: 'write_artifact', hobbyId: 'reading_journal', title: '标题', content: '正文' },
    { action: 'comp_enter', track: 'cooking' },
    { action: 'comp_submit', track: 'cooking', artifactId: 'art-1', workSummary: '摘要' },
  ];
  for (const s of validSamples) {
    const v = validateHobbyActArgs(s);
    assert.equal(v.ok, true, `合法样例被拒：${JSON.stringify(s)} -> ${v.ok ? '' : v.text}`);
  }
  const invalidSamples = [
    [{}, 'UNKNOWN_ACTION'],
    [{ action: 'bogus' }, 'UNKNOWN_ACTION'],
    [{ action: 'practice' }, 'MISSING_FIELD'],
    [{ action: 'practice', hobbyId: 'nope' }, 'INVALID_HOBBY_ID'],
    [{ action: 'practice', hobbyId: 123 }, 'INVALID_FIELD_TYPE'],
    [{ action: 'practice', hobbyId: 'photography', venueId: 'venue_darkroom' }, 'UNEXPECTED_FIELD'],
    [{ action: 'practice', hobbyId: 'photography', track: 'cooking' }, 'UNEXPECTED_FIELD'],
    [{ action: 'practice', hobbyId: 'photography', title: 'x' }, 'UNEXPECTED_FIELD'],
    [{ action: 'practice', hobbyId: 'photography', content: 'x' }, 'UNEXPECTED_FIELD'],
    [{ action: 'outing', venueId: 'venue_livehouse' }, 'MISSING_FIELD'],
    [{ action: 'outing', hobbyId: 'music_art', track: 'cooking' }, 'UNEXPECTED_FIELD'],
    [{ action: 'shop', hobbyId: 'photography', content: 'x' }, 'UNEXPECTED_FIELD'],
    [{ action: 'write_artifact', hobbyId: 'reading_journal', title: '只有标题' }, 'MISSING_FIELD'],
    [{ action: 'write_artifact', hobbyId: 'reading_journal', content: '只有正文' }, 'MISSING_FIELD'],
    [{ action: 'write_artifact', hobbyId: 'reading_journal', title: 't', content: 'c', track: 'craft' }, 'UNEXPECTED_FIELD'],
    [{ action: 'write_artifact', hobbyId: 'reading_journal', title: 't', content: 'c', venueId: 'venue_darkroom' }, 'UNEXPECTED_FIELD'],
    [{ action: 'comp_enter' }, 'MISSING_FIELD'],
    [{ action: 'comp_enter', track: 'cooking', hobbyId: 'garden_cook' }, 'UNEXPECTED_FIELD'],
    [{ action: 'comp_enter', track: 'nope' }, 'INVALID_TRACK'],
    [{ action: 'comp_submit' }, 'MISSING_FIELD'],
    [{ action: 'comp_submit', track: 'cooking', venueId: 'venue_darkroom' }, 'UNEXPECTED_FIELD'],
    [{ action: 'comp_submit', track: 'cooking', hobbyId: 'garden_cook' }, 'UNEXPECTED_FIELD'],
    [{ action: 'outing', hobbyId: 'music_art', venueId: null }, 'INVALID_FIELD_TYPE'],
    [{ action: 'shop', hobbyId: 'photography', venueId: null }, 'INVALID_FIELD_TYPE'],
    [{ action: 'comp_submit', track: 'cooking', artifactId: null }, 'INVALID_FIELD_TYPE'],
    [{ action: 'comp_submit', track: 'cooking', workSummary: null }, 'INVALID_FIELD_TYPE'],
  ];
  for (const [sample, code] of invalidSamples) {
    const v = validateHobbyActArgs(sample);
    assert.equal(v.ok, false, `非法样例应拒绝：${JSON.stringify(sample)}`);
    assert.equal(v.errorCode, code, `错误码不符：${JSON.stringify(sample)} -> ${v.errorCode}`);
  }

  // 关闭态 15/18/21 零变化
  const dir = mkdtempSync(join(tmpdir(), 'life-hb-budget-'));
  try {
    const wDef = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: false }, dataDir: dir, botName: '大肥鱼' });
    assert.equal(wDef.tools().length, 15);
    assert.equal(wDef.tools().some((t) => t.optionalDlc === 'companion_phase2'), false);
    const wFull = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: false, dlcEstateEnabled: true, hubUrl: 'https://hub.example.test', imageEnabled: true, diaryEnabled: true, allowModelManageMedia: false },
      dataDir: dir, botName: '大肥鱼',
    });
    assert.equal(wFull.tools().length, 18);
    const wAll = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: false, hubUrl: 'https://hub.example.test', allowModelManageMedia: true },
      dataDir: dir, botName: '大肥鱼',
    });
    assert.equal(wAll.tools().length, 21);
    const closedSnap = await wAll.panelInvoke('now', 'snapshot', []);
    assert.equal(closedSnap.uiV2.hobbiesAndCompetition, undefined, '关闭二期时 hobbiesAndCompetition 必须 undefined');
    assert.equal((closedSnap.uiV2.modSlotCards || []).some((c) => String(c.modId || '').includes('hobb')), false);

    // 开启态 20/23/26 + harness-sync 1:1 + 二期 5 工具预算
    const wOnDef = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: true }, dataDir: dir, botName: '大肥鱼' });
    assert.equal(wOnDef.tools().length, 20);
    const wOnFull = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: true, hubUrl: 'https://hub.example.test', imageEnabled: true, diaryEnabled: true, allowModelManageMedia: false, dlcCompanionEnabled: true },
      dataDir: dir, botName: '大肥鱼',
    });
    assert.equal(wOnFull.tools().length, 23);
    const wOnDir = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: true, hubUrl: 'https://hub.example.test', allowModelManageMedia: true },
      dataDir: dir, botName: '大肥鱼',
    });
    const onDirTools = wOnDir.tools();
    assert.equal(onDirTools.length, 26);
    assert.equal(DESCRIBE_TOOLS_DLC3_OFF.length, onDirTools.length, '开启态完整集合应与 describe.json 1:1 同长');
    for (let i = 0; i < onDirTools.length; i += 1) {
      const a = onDirTools[i];
      const b = DESCRIBE_TOOLS_DLC3_OFF[i];
      assert.equal(b.name, a.name);
      assert.equal(b.description, a.description, `${a.name} description 不同步`);
      assert.deepEqual(b.parameters, a.parameters, `${a.name} parameters 不同步`);
      assert.deepEqual(b.tags, [...a.tags], `${a.name} tags 不同步`);
      assert.equal(b.optionalDlc, a.optionalDlc, `${a.name} optionalDlc 不同步`);
    }
    const p2 = onDirTools.filter((t) => t.optionalDlc === 'companion_phase2');
    assert.equal(p2.length, 5);
    assert.deepEqual(p2.map((t) => t.name), ['life_pet_manage', 'life_artifact_read', 'life_journey_unpack', 'life_style_note', 'life_hobby_act']);
    const phase2Payload = JSON.stringify(p2.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));
    assert.ok(phase2Payload.length <= 4_600, `二期 5 工具净荷 chars 超标：${phase2Payload.length}`);
    assert.ok(estTokens(phase2Payload) <= 1_550, `二期 5 工具净荷 token 超标：${estTokens(phase2Payload)}`);
  } finally {
    cleanupDir(dir);
  }
});

test('判据4：6 动作 handler 逐一合法通过与缺必填/错位拒收，且无误触扣费/落盘', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-hb-schema-'));
  try {
    const c = compCycleFor(new Date('2026-12-20T12:00:00+08:00').getTime());
    const now = new Date(c.startAtMs + 12 * 3_600_000);
    const { world } = await startWorld(dir, now, { dlcCompanionEnabled: true });
    const tool = getTool(world, 'life_hobby_act');
    world.state.money.ownCash = 800;
    world.state.money.allowanceCash = 50;
    world.state.money.cash = 850;
    const sched = getWeeklyVenueSchedule(now.getTime(), world.town.name);
    const outingSlot = sched.slots.find((s) => s.kind === 'outing');
    const shopSlot = sched.slots.find((s) => s.kind === 'shop');
    const clearAct = () => { world.state.activity = null; world.state.updatedAt = now.toISOString(); };

    const rPractice = await tool.handler({ action: 'practice', hobbyId: 'photography' });
    assert.equal(rPractice.ok, true, rPractice.text);
    const rWrite = await tool.handler({ action: 'write_artifact', hobbyId: 'reading_journal', title: '示例作品', content: '一段正文。' });
    assert.equal(rWrite.ok, true, rWrite.text);
    const rEnter = await tool.handler({ action: 'comp_enter', track: 'craft' });
    assert.equal(rEnter.ok, true, rEnter.text);
    const rSubmit = await tool.handler({ action: 'comp_submit', track: 'craft', workSummary: '手作小摆件摘要' });
    assert.equal(rSubmit.ok, true, rSubmit.text);
    const rOuting = await tool.handler({ action: 'outing', hobbyId: outingSlot.hobbyId, venueId: outingSlot.venueId });
    assert.equal(rOuting.ok, true, rOuting.text);
    clearAct();
    const rShop = await tool.handler({ action: 'shop', hobbyId: shopSlot.hobbyId, venueId: shopSlot.venueId });
    assert.equal(rShop.ok, true, rShop.text);
    clearAct();

    const artCount = listArtifacts(dir).articles.length;
    const ownBefore = world.state.money.ownCash;
    const quotaBefore = JSON.stringify(peekCreativeQuota(world.state, now.getTime()));
    const badCases = [
      [{ action: 'practice' }, 'MISSING_FIELD'],
      [{ action: 'practice', hobbyId: 'photography', venueId: shopSlot.venueId }, 'UNEXPECTED_FIELD'],
      [{ action: 'practice', hobbyId: 'photography', track: 'cooking' }, 'UNEXPECTED_FIELD'],
      [{ action: 'practice', hobbyId: 'photography', title: 't', content: 'c' }, 'UNEXPECTED_FIELD'],
      [{ action: 'outing', venueId: outingSlot.venueId }, 'MISSING_FIELD'],
      [{ action: 'outing', hobbyId: 'photography', track: 'cooking' }, 'UNEXPECTED_FIELD'],
      [{ action: 'outine', hobbyId: 'music_art' }, 'UNKNOWN_ACTION'],
      [{ action: 'shop', hobbyId: 'photography', content: 'x' }, 'UNEXPECTED_FIELD'],
      [{ action: 'write_artifact', hobbyId: 'photography', title: 't' }, 'MISSING_FIELD'],
      [{ action: 'write_artifact', hobbyId: 'photography', title: 't', content: 'c', track: 'photo' }, 'UNEXPECTED_FIELD'],
      [{ action: 'write_artifact', hobbyId: 'photography', content: 'c' }, 'MISSING_FIELD'],
      [{ action: 'comp_enter' }, 'MISSING_FIELD'],
      [{ action: 'comp_enter', track: 'cooking', hobbyId: 'garden_cook' }, 'UNEXPECTED_FIELD'],
      [{ action: 'comp_submit' }, 'MISSING_FIELD'],
      [{ action: 'comp_submit', track: 'cooking', venueId: shopSlot.venueId }, 'UNEXPECTED_FIELD'],
      [{ action: 'comp_submit', track: 'cooking', hobbyId: 'garden_cook' }, 'UNEXPECTED_FIELD'],
      [{ action: 'comp_enter', track: 'invalid' }, 'INVALID_TRACK'],
      [{ action: 'practice', hobbyId: ['photography'] }, 'INVALID_FIELD_TYPE'],
      [{ action: 'outing', hobbyId: outingSlot.hobbyId, venueId: null }, 'INVALID_FIELD_TYPE'],
      [{ action: 'shop', hobbyId: shopSlot.hobbyId, venueId: null }, 'INVALID_FIELD_TYPE'],
      [{ action: 'comp_submit', track: 'craft', artifactId: null }, 'INVALID_FIELD_TYPE'],
      [{ action: 'comp_submit', track: 'craft', workSummary: null }, 'INVALID_FIELD_TYPE'],
    ];
    for (const [args, code] of badCases) {
      const r = await tool.handler(args);
      assert.equal(r.ok, false, `非法入参需拒绝：${JSON.stringify(args)}`);
      assert.equal(r.errorCode, code, `错误码不符：${JSON.stringify(args)} -> ${r.errorCode} ${r.text}`);
    }
    assert.equal(world.state.money.ownCash, ownBefore, '被拒调用不得扣费');
    assert.equal(world.state.activity, null, '被拒调用不得写活动');
    assert.equal(listArtifacts(dir).articles.length, artCount, '被拒 write_artifact 不得落盘');
    assert.equal(JSON.stringify(peekCreativeQuota(world.state, now.getTime())), quotaBefore, '被拒调用不得改变配额');
    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('判据4：无头 DOM 正式只读卡片、overview_widgets、配额区、零遥控按钮与 6 主导航不变', async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const dirOn = mkdtempSync(join(tmpdir(), 'life-hb-dom-on-'));
  const dirOff = mkdtempSync(join(tmpdir(), 'life-hb-dom-off-'));
  try {
    const c = compCycleFor(new Date('2026-12-20T12:00:00+08:00').getTime());
    const now = new Date(c.startAtMs + 12 * 3_600_000);
    const { world } = await startWorld(dirOn, now, { dlcCompanionEnabled: true });
    const tool = getTool(world, 'life_hobby_act');
    world.state.money.ownCash = 600;
    world.state.money.allowanceCash = 80;
    world.state.money.cash = 680;
    const sched = getWeeklyVenueSchedule(now.getTime(), world.town.name);

    const wr = await tool.handler({ action: 'write_artifact', hobbyId: 'reading_journal', title: '夜航手记', content: '夜里沿着河岸走了一圈，风把灯影吹得很碎。' });
    assert.equal(wr.ok, true, wr.text);
    assert.equal((await tool.handler({ action: 'practice', hobbyId: 'photography' })).ok, true);
    assert.equal((await tool.handler({ action: 'comp_enter', track: 'photo' })).ok, true);
    assert.equal((await tool.handler({ action: 'comp_submit', track: 'photo', workSummary: '河岸夜色的几张试拍' })).ok, true);

    const ui = world.webUi();
    assert.deepEqual(ui.panels.map((p) => p.id), ['now', 'home', 'career', 'growth', 'mail', 'extensions'], '6 主导航不变');
    assert.equal(ui.panels.length, 6);

    const growthSnap = await world.panelInvoke('growth', 'snapshot', []);
    assert.ok(growthSnap.uiV2.hobbiesAndCompetition, '开启后快照应包含 hobbiesAndCompetition');
    assert.equal(growthSnap.uiV2.hobbiesAndCompetition.hobbies.length, 6);
    assert.equal(growthSnap.uiV2.hobbiesAndCompetition.readOnly, true);
    const hb = growthSnap.uiV2.hobbiesAndCompetition;
    assert.equal(hb.weeklyVenueSchedule.slots.length, sched.slots.length);
    assert.equal(hb.competition.tracks.length, 4);
    assert.ok(hb.works.some((w) => w.title === '夜航手记'));

    const nowSnap = await world.panelInvoke('now', 'snapshot', []);
    const overviewCard = (nowSnap.uiV2.modSlotCards || []).find((x) => x.modId === 'dlc_companion_hobbies' && x.slot === 'overview_widgets');
    assert.ok(overviewCard, '开启后应推送 overview_widgets 只读摘要卡');
    assert.equal(overviewCard.readOnly, true);
    assert.equal(JSON.stringify(overviewCard).includes('button'), false);
    assert.ok(overviewCard.blocks.some((b) => b.type === 'progress' || b.type === 'kv'));

    const extSnap = await world.panelInvoke('extensions', 'snapshot', []);
    assert.equal(extSnap.dlcCompanion.creativeQuota.articles.limit, 2);
    assert.equal(extSnap.dlcCompanion.creativeQuota.images.limit, 3);
    assert.equal(extSnap.dlcCompanion.creativeQuota.articles.used, 1);

    const { doc } = makeDom();
    globalThis.document = doc;
    globalThis.window = { document: doc };
    const panelMod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?hb=${Date.now()}`);
    const panels = panelMod.default.panels;
    const growthRoot = doc.createElement('div');
    await panels.growth.mount({
      root: growthRoot, language: 'zh',
      invoke: (method, args) => world.panelInvoke('growth', method, args ?? []),
      timeout: () => 0,
    });
    const hobbyTab = findAll(growthRoot, (n) => n.attrs?.['data-sub-tab'] === 'hobby');
    assert.equal(hobbyTab.length, 1, '开启后应出现「🎨 爱好与赛事」胶囊');
    assert.match(hobbyTab[0].textContent, /爱好与赛事/);
    const hbCard = findAll(growthRoot, (n) => n.attrs?.['data-hobbies-card'] === '1')[0];
    assert.ok(hbCard, '成长页应渲染正式爱好卡片');
    assert.equal(findAll(hbCard, (n) => n.tagName === 'PRE').length, 0, '不得再使用 <pre> 占位');
    const hobbyBars = findAll(hbCard, (n) => Boolean(n.attrs?.['data-hobby-id']));
    assert.equal(hobbyBars.length, 6, '6 大爱好进度条齐全');
    for (const id of HOBBY_IDS) {
      assert.ok(hobbyBars.some((n) => n.attrs['data-hobby-id'] === id), `缺少爱好进度条 ${id}`);
    }
    assert.ok(findAll(hbCard, (n) => n.attrs?.['data-hobby-id'] === 'reading_journal')[0].textContent.includes(HOBBY_LABEL.reading_journal));
    const venueBox = findAll(hbCard, (n) => n.attrs?.['data-weekly-venues'] === '1')[0];
    assert.ok(venueBox, '应渲染本周城镇预告卡片');
    assert.match(venueBox.textContent, /¥\d+/);
    assert.match(venueBox.textContent, /分钟/);
    assert.ok(sched.slots.some((s) => venueBox.textContent.includes(s.venueName)), '预告须来自同一张确定场次表');
    const compBox = findAll(hbCard, (n) => n.attrs?.['data-competition-card'] === '1')[0];
    assert.ok(compBox, '应渲染双周赛倒计时卡片');
    assert.match(compBox.textContent, /兰州双周雅集/);
    assert.match(compBox.textContent, /天/);
    const trackChips = findAll(compBox, (n) => Boolean(n.attrs?.['data-comp-track']));
    assert.equal(trackChips.length, 4, '四赛道状态齐全');
    assert.match(compBox.textContent, /摄影：已交稿|摄影：已结算/);
    const worksBox = findAll(hbCard, (n) => n.attrs?.['data-hobby-works'] === '1')[0];
    assert.ok(worksBox, '应渲染历史作品区');
    assert.match(worksBox.textContent, /夜航手记/);
    const buttons = findAll(hbCard, (n) => n.tagName === 'BUTTON');
    assert.ok(buttons.length >= 1);
    for (const btn of buttons) {
      assert.equal(btn.attrs?.['data-artifact-read'], '1', '爱好卡片只允许阅读全文按钮');
      assert.match(btn.textContent, /阅读全文/);
      assert.doesNotMatch(btn.textContent, /一键|替她|练习|报名|交稿|出门|逛店|参加/);
    }
    // 点击历史作品走 ArtifactViewerModal
    const readBtn = buttons.find((b) => b.textContent === '阅读全文');
    assert.ok(readBtn);
    readBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    const modal = findOne(growthRoot, (n) => n.attrs?.['data-modal-viewer'] === '1');
    assert.ok(modal, '应打开 ArtifactViewerModal');
    assert.equal(modal.hidden, false);
    assert.match(modal.textContent, /夜航手记|风把灯影吹得很碎/);

    // now 面板 overview_widgets 只读摘要卡渲染
    const nowRoot = doc.createElement('div');
    await panels.now.mount({
      root: nowRoot, language: 'zh',
      invoke: (method, args) => world.panelInvoke('now', method, args ?? []),
      timeout: () => 0,
    });
    const slotEl = findAll(nowRoot, (n) => n.attrs?.['data-mod-slot'] === 'overview_widgets')[0];
    assert.ok(slotEl, '此刻页应渲染 overview_widgets 插槽');
    assert.match(slotEl.textContent, /爱好与赛事速览/);
    assert.match(slotEl.textContent, /本周场次/);
    assert.match(slotEl.textContent, /双周雅集/);
    assert.equal(findAll(slotEl, (n) => n.tagName === 'BUTTON').length, 0, 'overview_widgets 摘要卡零按钮');

    // 扩展 → 创作与偏好：每日配额设置完整
    const extRoot = doc.createElement('div');
    await panels.extensions.mount({
      root: extRoot, language: 'zh',
      invoke: (method, args) => world.panelInvoke('extensions', method, args ?? []),
      timeout: () => 0,
    });
    const quotaCard = findAll(extRoot, (n) => n.attrs?.['data-creative-quota-card'] === '1')[0];
    assert.ok(quotaCard, '扩展→创作与偏好应展示每日创作配额卡片');
    const artRow = findAll(quotaCard, (n) => n.attrs?.['data-creative-quota'] === 'articles')[0];
    const imgRow = findAll(quotaCard, (n) => n.attrs?.['data-creative-quota'] === 'images')[0];
    assert.ok(artRow && imgRow);
    const artLimitInput = findAll(artRow, (n) => n.attrs?.['data-quota-limit'] === 'articles')[0];
    const imgLimitInput = findAll(imgRow, (n) => n.attrs?.['data-quota-limit'] === 'images')[0];
    const artCheck = findAll(artRow, (n) => n.attrs?.['data-quota-enabled'] === 'articles')[0];
    const imgCheck = findAll(imgRow, (n) => n.attrs?.['data-quota-enabled'] === 'images')[0];
    assert.ok(artLimitInput && imgLimitInput && artCheck && imgCheck);
    assert.equal(String(artLimitInput.value), '2');
    assert.equal(String(imgLimitInput.value), '3');
    assert.equal(artCheck.checked, true);
    assert.equal(imgCheck.checked, true);
    assert.match(artRow.textContent, /今日已用 1/);
    assert.match(artRow.textContent, /上限 2/);
    // DOM 手点保存配额（如关闭生图配额）
    imgCheck.checked = false;
    const saveBtn = findAll(quotaCard, (n) => n.tagName === 'BUTTON' && n.textContent.includes('保存每日配额'))[0];
    assert.ok(saveBtn);
    saveBtn.click();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(world.cfg.dailyImageQuota, 0, '面板可关闭每日生图配额（0）');
    assert.equal(world.cfg.dailyArticleQuota, 2);
    await world.stop();

    // 关闭二期：成长页零占位、扩展页无配额区
    const { world: wOff } = await startWorld(dirOff, now, { dlcCompanionEnabled: false });
    const offSnap = await wOff.panelInvoke('growth', 'snapshot', []);
    assert.equal(offSnap.uiV2.hobbiesAndCompetition, undefined);
    const offGrowthRoot = doc.createElement('div');
    await panels.growth.mount({
      root: offGrowthRoot, language: 'zh',
      invoke: (method, args) => wOff.panelInvoke('growth', method, args ?? []),
      timeout: () => 0,
    });
    assert.equal(findAll(offGrowthRoot, (n) => n.attrs?.['data-sub-tab'] === 'hobby').length, 0, '关闭时成长页零占位');
    assert.equal(findAll(offGrowthRoot, (n) => n.attrs?.['data-hobbies-card'] === '1').length, 0);
    const offExtRoot = doc.createElement('div');
    await panels.extensions.mount({
      root: offExtRoot, language: 'zh',
      invoke: (method, args) => wOff.panelInvoke('extensions', method, args ?? []),
      timeout: () => 0,
    });
    assert.equal(findAll(offExtRoot, (n) => n.attrs?.['data-creative-quota-card'] === '1').length, 0);
    await wOff.stop();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    cleanupDir(dirOn);
    cleanupDir(dirOff);
  }
});

test('判据3终修（P1-2）：同周连续完工掉落 100% 命中公告 lootItem（含落盘重载）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-hb-loot-'));
  try {
    let day = new Date('2026-12-20T00:05:00+08:00');
    while ((Math.floor(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()) / DAY_MS) % 7) !== 0) {
      day = new Date(day.getTime() + DAY_MS);
    }
    let nowDate = new Date(day.getTime());
    const { world } = await startWorld(dir, () => nowDate, { dlcCompanionEnabled: true });
    const tool = getTool(world, 'life_hobby_act');
    world.state.money.ownCash = 5000;
    world.state.money.allowanceCash = 0;
    world.state.money.cash = 5000;
    const schedule = getWeeklyVenueSchedule(nowDate.getTime(), world.town.name);
    const outingSlot = schedule.slots.find((s) => s.kind === 'outing');
    const shopSlot = schedule.slots.find((s) => s.kind === 'shop');
    assert.ok(outingSlot && shopSlot, '本周应含 outing 与 shop 场次');
    const weekKey0 = hobbyWeekKey(day.getTime());
    for (let i = 0; i < 10; i += 1) {
      const slot = i % 2 === 0 ? outingSlot : shopSlot;
      const r = await tool.handler({ action: slot.kind, hobbyId: slot.hobbyId, venueId: slot.venueId });
      assert.equal(r.ok, true, `cycle ${i}: ${r.text}`);
      assert.equal(r.hobbyTask.lootItem, slot.lootItem, 'hobbyTask 必须记录公告 lootItem');
      assert.equal(world.state.activity.props, slot.lootItem);
      if (i === 0) {
        const disk = JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
        assert.equal(disk.activity.hobbyTask.lootItem, slot.lootItem, 'lootItem 必须白名单落盘');
        const loaded = new StateStore(dir).load(nowDate).state;
        assert.equal(loaded.activity?.hobbyTask?.lootItem, slot.lootItem, '重载/normActivity 必须保留 lootItem');
      }
      const taskId = r.taskId;
      const until = world.state.activity.until;
      nowDate = new Date(Date.parse(until) + 60_000);
      assert.equal(hobbyWeekKey(nowDate.getTime()), weekKey0, '10 次完工需保持同一周');
      await getTool(world, 'life_status').handler({});
      const rec = ensureHobbyRecords(world.state).find((x) => x.hobbyId === slot.hobbyId);
      const drop = rec.drops.find((d) => d.id === taskId);
      assert.ok(drop, `cycle ${i} 缺少掉落`);
      assert.equal(drop.name, slot.lootItem, `cycle ${i} 实际掉落「${drop.name}」必须等于公告「${slot.lootItem}」`);
    }
    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('判据3终修（P1-3）：离线报名→绑定Hub→断Hub回离线不可重复报名/交稿，单宠每赛道只发 1 次奖', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-hb-rebind-'));
  try {
    const { cycle, at } = localNoonWithinCycle();
    let nowDate = new Date(at.getTime());
    const { world, host } = await startWorld(dir, () => nowDate, { dlcCompanionEnabled: true });
    const tool = getTool(world, 'life_hobby_act');
    world.state.money.ownCash = 500;
    world.state.money.allowanceCash = 0;
    world.state.money.cash = 500;
    const e1 = await tool.handler({ action: 'comp_enter', track: 'craft' });
    assert.equal(e1.ok, true, e1.text);
    const s1 = await tool.handler({ action: 'comp_submit', track: 'craft', workSummary: '离线手作小摆件，打磨细致。' });
    assert.equal(s1.ok, true, s1.text);
    assert.equal(world.state.money.ownCash, 470);
    const localId = world.state.dlcCompanion.localEntrantId;
    // 绑定 Hub petId 并触发主体迁移
    world.hubAuth = {
      schema: 1, hubUrl: 'https://hub.example.test', petId: 'pet-hub-777', token: 'tok',
      displayName: '大肥鱼', updatedAt: nowDate.toISOString(),
    };
    const pr = await tool.handler({ action: 'practice', hobbyId: 'photography' });
    assert.equal(pr.ok, true, pr.text);
    const migrated = world.state.dlcCompanion.competitions.find((e) => e.cycleId === cycle.cycleId && e.track === 'craft');
    assert.equal(migrated.entrantId, 'pet-hub-777', '绑定后主体迁移到 petId');
    // 断开 Hub 回离线：同周期同赛道再报/再交稿必须复用既有条目并拒绝
    world.hubAuth = null;
    const ownAfterBind = world.state.money.ownCash;
    const e2 = await tool.handler({ action: 'comp_enter', track: 'craft' });
    assert.equal(e2.ok, false);
    assert.equal(e2.errorCode, 'ALREADY_ENTERED');
    assert.equal(world.state.money.ownCash, ownAfterBind, '断 Hub 再报名必须零扣费');
    const s2 = await tool.handler({ action: 'comp_submit', track: 'craft', workSummary: '断网后重复交稿' });
    assert.equal(s2.ok, false);
    assert.equal(s2.errorCode, 'ALREADY_SUBMITTED');
    const entries = world.state.dlcCompanion.competitions.filter((e) => e.cycleId === cycle.cycleId && e.track === 'craft');
    assert.equal(entries.length, 1, '单宠同周期同赛道只保留 1 条记录');
    const frozen = { ...entries[0] };
    const expectedReward = hobbyCompRewardCash(frozen);
    // 到期结算：只发 1 次奖金、1 座奖杯、1 条合并通知
    nowDate = new Date(cycle.revealAtMs + 3_600_000);
    world.state.updatedAt = nowDate.toISOString();
    const prePush = host.pushed.length;
    const trigger = await tool.handler({ action: 'practice', hobbyId: 'photography' });
    assert.equal(trigger.ok, true, trigger.text);
    const settledEntry = world.state.dlcCompanion.competitions.find((e) => e.cycleId === cycle.cycleId && e.track === 'craft');
    assert.ok(settledEntry.settledAtMs > 0);
    assert.equal(world.state.money.ownCash, ownAfterBind + expectedReward, '单宠每周期每赛道只发 1 次奖金');
    const trophies = world.state.dlcCompanion.unpackQueue.filter((q) => q.cycleId === cycle.cycleId && q.track === 'craft');
    assert.equal(trophies.length, 1, '单宠每周期每赛道只发 1 座奖杯');
    const flushes = host.pushed.slice(prePush).filter((e) => e.type === 'life.hobby_comp' && e.senderKey === `hobby-comp:${cycle.cycleId}:result`);
    assert.equal(flushes.length, 1);
    assert.notEqual(localId, 'pet-hub-777');
    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('判据2终修（P1-4）：关闭二期 DLC 期间 advance 冻结爱好衰减且不写入未开 DLC 存档', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-hb-dlc-off-'));
  const dirFresh = mkdtempSync(join(tmpdir(), 'life-hb-dlc-off-fresh-'));
  try {
    const T0 = new Date('2026-12-20T12:00:00+08:00');
    let nowDate = new Date(T0.getTime());
    const { world } = await startWorld(dir, () => nowDate, { dlcCompanionEnabled: true });
    const rec = ensureHobbyRecords(world.state).find((r) => r.hobbyId === 'music_art');
    rec.value = 60;
    rec.lastActiveAtMs = T0.getTime();
    delete rec.lastDecayWeekKey;
    world.state.updatedAt = T0.toISOString();
    world.store.save(world.state);
    const off = await world.panelInvoke('extensions', 'toggleDlcCompanion', [{ enabled: false }]);
    assert.equal(off.ok, true);
    assert.equal(world.cfg.dlcCompanionEnabled, false);
    nowDate = new Date(T0.getTime() + 30 * DAY_MS);
    await getTool(world, 'life_status').handler({});
    const after = world.state.dlcCompanion.hobbies.find((r) => r.hobbyId === 'music_art');
    assert.equal(after.value, 60, '关闭二期 DLC 推进 30 天 music_art 必须保持 60');
    await world.stop();
    const disk = JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
    assert.equal(disk.dlcCompanion.hobbies.find((r) => r.hobbyId === 'music_art').value, 60);

    // 从未开启二期 DLC 的存档：推进 30 天不得被写入 6 条爱好数组
    let nowFresh = new Date(T0.getTime());
    const { world: wOff } = await startWorld(dirFresh, () => nowFresh, { dlcCompanionEnabled: false });
    nowFresh = new Date(T0.getTime() + 30 * DAY_MS);
    await getTool(wOff, 'life_status').handler({});
    assert.equal((wOff.state.dlcCompanion?.hobbies ?? []).length, 0, '未开 DLC 存档不得被 advance 填充爱好数组');
    await wOff.stop();
    const diskFresh = JSON.parse(readFileSync(join(dirFresh, 'life-state.json'), 'utf8'));
    assert.equal((diskFresh.dlcCompanion?.hobbies ?? []).length, 0, '未开 DLC 落盘存档不写入 6 条爱好数组');

    // 兼容核对：显式 ext.dlcCompanionEnabled=false 冻结；缺省/true 仍按旧直接 advance 语义衰减
    const stOff = freshState(new Date(T0.getTime()));
    const rOff = ensureHobbyRecords(stOff).find((r) => r.hobbyId === 'music_art');
    rOff.value = 60;
    rOff.lastActiveAtMs = T0.getTime();
    advanceState(stOff, new Date(T0.getTime() + 30 * DAY_MS), { dlcCompanionEnabled: false });
    assert.equal(rOff.value, 60, '显式关闭 ext 不衰减');
    const stDefault = freshState(new Date(T0.getTime()));
    const rDef = ensureHobbyRecords(stDefault).find((r) => r.hobbyId === 'music_art');
    rDef.value = 60;
    rDef.lastActiveAtMs = T0.getTime();
    advanceState(stDefault, new Date(T0.getTime() + 30 * DAY_MS), {});
    assert.ok(rDef.value < 60, '缺省 ext 保持既有直接 advance 衰减语义');
  } finally {
    cleanupDir(dir);
    cleanupDir(dirFresh);
  }
});

test('判据4终修（P1-1）：关闭态静态 ENV/describe prompts 严禁出现 5 个二期工具名；开启态动态规则含对应引导', async () => {
  const envMd = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8');
  const desc = JSON.parse(readFileSync(new URL('../describe.json', import.meta.url), 'utf8'));
  const phase2Names = ['life_pet_manage', 'life_artifact_read', 'life_journey_unpack', 'life_style_note', 'life_hobby_act'];
  for (const name of phase2Names) {
    assert.equal(envMd.includes(name), false, `静态 ENV_PROMPT.md 不得出现隐藏二期工具 ${name}`);
    assert.equal(String(desc.prompts?.[0]?.content ?? '').includes(name), false, `describe prompts[0] 不得出现隐藏二期工具 ${name}`);
  }
  assert.equal(desc.prompts[0].content, envMd.replace(/\r\n/g, '\n'), 'describe prompts[0] 必须与 LF ENV_PROMPT.md 逐字同步');
  assert.equal(envMd.replace(/\r/g, '').length, 3054, '静态 ENV_PROMPT.md 只增加城镇原则');
  const dir = mkdtempSync(join(tmpdir(), 'life-hb-env-gate-'));
  try {
    const now = new Date('2026-12-20T10:00:00+08:00');
    const { world: wOff } = await startWorld(dir, now, { dlcCompanionEnabled: false });
    const varsOff = wOff.envPromptVars();
    assert.equal(Object.prototype.hasOwnProperty.call(varsOff, 'life.companionRules'), false, '关闭态不得注入动态规则');
    const renderedOff = envMd.replace(/\{\{([^}]+)\}\}/g, (_, k) => String(varsOff[k.trim()] ?? ''));
    for (const name of phase2Names) {
      assert.equal(renderedOff.includes(name), false, `关闭态渲染提示词不得出现 ${name}`);
    }
    await wOff.stop();
    const { world: wOn } = await startWorld(dir, now, { dlcCompanionEnabled: true });
    const rules = String(wOn.envPromptVars()['life.companionRules'] ?? '');
    assert.ok(rules.includes('life_style_note'), '开启态动态规则须含 life_style_note 引导');
    assert.ok(rules.includes('life_hobby_act'), '开启态动态规则须含 life_hobby_act 引导');
    assert.match(rules, /偏好风格|风格种子/);
    assert.match(rules, /爱好练习|本城场次/);
    assert.equal(rules.split('\n').filter((l) => /^\d\. /.test(l)).length, 5, '动态规则仍为 5 条编号硬约束');
    await wOn.stop();
  } finally {
    cleanupDir(dir);
  }
});

const INTRO_TIME = new Date('2026-12-20T10:00:00+08:00');
const introEnvelope = (item, cursor) => ({ type: 'life.hobby_venues', senderKey: 'hobby:intro', cursor, meta: item.spec.meta });
function awakeIdle(world) {
  world.state.asleepFrom = '';
  world.state.asleepUntil = '';
  world.state.activity = null;
}
function introCount(host) {
  return host.deferred.filter((d) => d.spec.senderKey === 'hobby:intro').length;
}

test('默认开启二期：首个醒闲 tick 仅发一次 hobby:intro（life.hobby_venues / debounce）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-hb-intro-def-'));
  try {
    const host = makeHost();
    const { world } = await startWorld(dir, INTRO_TIME, {}, host);
    assert.equal(world.cfg.dlcCompanionEnabled, true, '默认应开启伴居・寻味・本色');
    awakeIdle(world);
    await world.tick();
    assert.equal(introCount(host), 1, '首个醒闲 tick 应发且仅发一条 hobby:intro');
    const item = host.deferred.find((d) => d.spec.senderKey === 'hobby:intro');
    assert.equal(item.spec.type, 'life.hobby_venues');
    assert.equal(item.opts.trigger, 'debounce');
    const text = item.spec.render().text;
    for (const id of HOBBY_IDS) assert.ok(text.includes(`${HOBBY_LABEL[id]}(${id})`), `引导须列出 ${id}`);
    assert.match(text, /本周本城场次/);
    assert.match(text, /life_hobby_act/);
    assert.match(text, /也可先不做/);
    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('hobby:intro 仅 delivered 落盘持久去重，discarded 释放后下一跳可重试', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-hb-intro-settle-'));
  try {
    const host = makeHost();
    const { world } = await startWorld(dir, INTRO_TIME, {}, host);
    awakeIdle(world);
    await world.tick();
    const first = host.deferred.find((d) => d.spec.senderKey === 'hobby:intro');
    assert.ok(first, '首跳应入队');
    world.onEventsSettled([introEnvelope(first, 1)], 'discarded');
    assert.equal(world.state.nagged['hobby:intro'], undefined, 'discarded 不得落盘');
    host.deferred.length = 0;
    await world.tick();
    const retry = host.deferred.find((d) => d.spec.senderKey === 'hobby:intro');
    assert.ok(retry, 'discarded 后下一跳必须重试');
    world.onEventsSettled([introEnvelope(retry, 2)], 'delivered');
    assert.equal(world.state.nagged['hobby:intro'], '1', 'delivered 后持久化防重键');
    host.deferred.length = 0;
    await world.tick();
    assert.equal(introCount(host), 0, '送达后不再重发');
    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('已有任一爱好痕迹或参赛记录则永久停发 hobby:intro', async () => {
  const dirA = mkdtempSync(join(tmpdir(), 'life-hb-intro-act-'));
  const dirC = mkdtempSync(join(tmpdir(), 'life-hb-intro-comp-'));
  try {
    const hostA = makeHost();
    const { world: a } = await startWorld(dirA, INTRO_TIME, {}, hostA);
    /* 单 40：start() 也会尝试引导；本用例只判 tick 时「已有痕迹」是否停发，清掉启动期那一条。 */
    hostA.deferred.length = 0;
    awakeIdle(a);
    const rec = ensureHobbyRecords(a.state)[0];
    rec.lastActiveAtMs = INTRO_TIME.getTime() - 1000;
    await a.tick();
    assert.equal(introCount(hostA), 0, '任一爱好 lastActiveAtMs > 0 即停发');
    await a.stop();

    const hostC = makeHost();
    const { world: c } = await startWorld(dirC, INTRO_TIME, {}, hostC);
    hostC.deferred.length = 0;
    awakeIdle(c);
    c.state.dlcCompanion.competitions = [{}];
    await c.tick();
    assert.equal(introCount(hostC), 0, '任一参赛记录即停发');
    await c.stop();
  } finally {
    cleanupDir(dirA);
    cleanupDir(dirC);
  }
});

test('睡着或忙碌时跳过 hobby:intro', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-hb-intro-busy-'));
  try {
    const host = makeHost();
    const { world } = await startWorld(dir, INTRO_TIME, {}, host);
    host.deferred.length = 0;
    world.state.asleepFrom = new Date(INTRO_TIME.getTime() - 60_000).toISOString();
    world.state.asleepUntil = new Date(INTRO_TIME.getTime() + 3_600_000).toISOString();
    await world.tick();
    assert.equal(introCount(host), 0, '睡着跳过');
    world.state.asleepFrom = '';
    world.state.asleepUntil = '';
    world.state.activity = {
      id: 'busy', kind: 'work', label: '帮工',
      from: new Date(INTRO_TIME.getTime() - 60_000).toISOString(),
      until: new Date(INTRO_TIME.getTime() + 3_600_000).toISOString(),
    };
    await world.tick();
    assert.equal(introCount(host), 0, '忙碌跳过');
    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('显式 dlcCompanionEnabled:false 零 hobby:intro 且 15/18/21 隔离不变', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-hb-intro-off-'));
  try {
    const host = makeHost();
    const { world } = await startWorld(dir, INTRO_TIME, { dlcCompanionEnabled: false }, host);
    awakeIdle(world);
    await world.tick();
    assert.equal(introCount(host), 0, '关开关不得推送兴趣引导');
    assert.equal(world.tools().length, 15);
    assert.equal(world.tools().some((t) => t.optionalDlc === 'companion_phase2'), false);
    const wFull = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: false, dlcEstateEnabled: true, hubUrl: 'https://hub.example.test', imageEnabled: true, diaryEnabled: true, allowModelManageMedia: false },
      dataDir: dir, botName: '大肥鱼',
    });
    assert.equal(wFull.tools().length, 18);
    const wAll = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: false, hubUrl: 'https://hub.example.test', allowModelManageMedia: true },
      dataDir: dir, botName: '大肥鱼',
    });
    assert.equal(wAll.tools().length, 21);
    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});
