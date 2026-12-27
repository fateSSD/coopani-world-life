/**
 * Life 3.15.0 复验阻塞回归 3：跨日/跨时区回跳与重启保持近期各日计数
 * - A→B→A（含重启）同日不能突破日 cap，B 静默也不清空 A 的已送达计数
 * - cap=6 时 A 已送 6 次，B 送 1 次，回到 A 第 7 次仍拦截
 * - 旧档没有 dailyCounts 字段时兼容并保留旧计数
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import {
  bumpCuriosityDayCount,
  buildCuriosityPanelSummary,
  commitCuriosityDelivered,
  evaluateCuriosityHeartbeat,
  freshCuriosityHeartbeatState,
  getCuriosityDayCounts,
  normCuriosityHeartbeatState,
  rolloverCuriosityDay,
} from '../src/curiosity-heartbeat.ts';
import { LifeWorld } from '../src/world.ts';

function writeJourney(dir, now, tz) {
  const shanghai = tz === 'Asia/Shanghai';
  writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
    phase: 'staying',
    city: { id: shanghai ? 'shanghai' : 'new_york', name: shanghai ? '上海' : '纽约', timezone: tz },
    clock: { worldNow: now.toISOString(), speed: 1 },
    updatedAt: now.toISOString(),
  }), 'utf8');
}

function makeWorld(dir, clockRef, cap = 1) {
  const q = [];
  const world = new LifeWorld({
    cfg: {
      ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin',
      curiosityHeartbeatMode: 'active', curiosityDailyCap: cap,
    },
    dataDir: dir, botName: '测试鱼', now: () => clockRef.now,
  });
  return { world, q };
}

async function startWorld(world, q) {
  await world.start({
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    store: {},
    drainPendingEvents: async () => [],
    pushEvent: async (e) => e,
    pushDeferred: (item) => { q.push(item); },
  });
}

function setWant(world, id, now) {
  world.state.wants = [{
    id, what: id, scale: 'small', kind: 'thing',
    since: new Date(now.getTime() - 10 * 3_600_000).toISOString(), note: '',
  }];
}

test('3.15.0 阻塞3：状态层 A→B→A 保留各日计数与独立主题冷却，旧档安全兼容', () => {
  const t0 = Date.parse('2026-12-27T01:00:00Z');
  let s = freshCuriosityHeartbeatState('2026-12-26');
  commitCuriosityDelivered(s, '2026-12-26', 'want:a', t0);
  assert.equal(s.deliveredToday, 1);
  assert.equal(Object.keys(s.topicCooldowns).length, 1);

  s = normCuriosityHeartbeatState(JSON.parse(JSON.stringify(s)));
  rolloverCuriosityDay(s, '2026-12-27', t0 + 12 * 60_000);
  assert.equal(s.dayKey, '2026-12-27');
  assert.equal(s.deliveredToday, 0, 'B 日正常从 0 开始');
  assert.equal(s.dailyCounts?.['2026-12-26']?.deliveredToday, 1, 'A 日计数保留在独立桶');
  assert.equal(Object.keys(s.topicCooldowns).length, 1, '主题冷却独立于日期桶');
  bumpCuriosityDayCount(s, 'filteredToday');
  assert.equal(s.filteredToday, 1);

  s = normCuriosityHeartbeatState(JSON.parse(JSON.stringify(s)));
  rolloverCuriosityDay(s, '2026-12-26', t0 + 24 * 60_000);
  assert.equal(s.dayKey, '2026-12-26');
  assert.equal(s.deliveredToday, 1, '回跳 A 恢复已送达计数');
  assert.equal(s.dailyCounts?.['2026-12-27']?.filteredToday, 1);
  assert.equal(Object.keys(s.topicCooldowns).length, 1);

  // 旧档：没有 dailyCounts 字段也能读，并把旧顶层计数落入日期桶
  const old = normCuriosityHeartbeatState({
    dayKey: '2026-12-26', deliveredToday: 1, shadowHitsToday: 2, filteredToday: 3,
    topicCooldowns: { 'want:a': t0 + 3_600_000 },
  });
  assert.equal(old.deliveredToday, 1);
  assert.equal(old.shadowHitsToday, 2);
  assert.equal(old.filteredToday, 3);
  assert.equal(old.dailyCounts?.['2026-12-26']?.deliveredToday, 1);
  rolloverCuriosityDay(old, '2026-12-27', t0 + 60_000);
  assert.equal(old.deliveredToday, 0);
  rolloverCuriosityDay(old, '2026-12-26', t0 + 120_000);
  assert.equal(old.deliveredToday, 1);
  assert.equal(old.shadowHitsToday, 2);
  assert.equal(old.filteredToday, 3);
  const empty = normCuriosityHeartbeatState({ dayKey: '', deliveredToday: 0 });
  assert.equal(empty.deliveredToday, 0);
  assert.deepEqual(empty.dailyCounts, {});
});

test('3.15.0 阻塞3：世界层 A→B 静默→A 含重启，同日第二次不得送达', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-day-ab-'));
  try {
    const clockRef = { now: new Date('2026-12-27T23:30:00Z') }; // 纽约 2026-12-27 18:30
    writeJourney(dir, clockRef.now, 'America/New_York');
    let { world, q } = makeWorld(dir, clockRef, 1);
    await startWorld(world, q);
    world.state.vitals = { food: 82, energy: 85, clean: 80, fun: 52, social: 55 };
    world.state.job.lastAt = '2026-12-27';
    setWant(world, '整理明信片', clockRef.now);

    await world.tick();
    let sent = q.filter((x) => x.type === 'life.curiosity' && x.render());
    assert.equal(sent.length, 1);
    world.onEventsSettled([{ type: sent[0].type, cursor: 1, meta: sent[0].meta }], 'delivered');
    assert.equal(world.state.curiosityHeartbeat?.deliveredToday, 1);
    const cd1 = world.state.curiosityHeartbeat?.topicCooldowns ?? {};
    const ck1 = Object.keys(cd1).sort();
    assert.equal(ck1.length, 2);
    assert.ok(ck1.includes(world.state.curiosityHeartbeat?.lastEval?.topicKey), '主展示主题键必须入冷却');
    for (const exp of Object.values(cd1)) assert.equal(exp, clockRef.now.getTime() + 86_400_000, '主次展示键均锁 24h');

    // 切到上海：本地 07:42 静默，当前桶归 0，但 A 日（12-27）计数不能丢
    clockRef.now = new Date(clockRef.now.getTime() + 12 * 60_000);
    writeJourney(dir, clockRef.now, 'Asia/Shanghai');
    q = [];
    await world.tick();
    assert.equal(q.filter((x) => x.type === 'life.curiosity').length, 0, 'B 日静默不得投递');
    assert.match(world.state.curiosityHeartbeat?.lastEval?.reason || '', /夜间静默/);
    assert.equal(world.state.curiosityHeartbeat?.deliveredToday, 0);
    assert.equal(world.state.curiosityHeartbeat?.dailyCounts?.['2026-12-27']?.deliveredToday, 1, '静默不误清 A 日计数');

    await world.stop();
    // 重启回到纽约 A 日同一自然日
    clockRef.now = new Date(clockRef.now.getTime() + 12 * 60_000);
    writeJourney(dir, clockRef.now, 'America/New_York');
    ({ world, q } = makeWorld(dir, clockRef, 1));
    await startWorld(world, q);
    setWant(world, '冬日剪影', clockRef.now);
    await world.tick();
    assert.equal(q.filter((x) => x.type === 'life.curiosity').length, 0, '重启回到 A 日同日必须守住 cap=1');
    assert.equal(world.state.curiosityHeartbeat?.deliveredToday, 1);
    assert.equal(world.state.curiosityHeartbeat?.lastEval?.decision, 'cap_reached');
    const cd2 = world.state.curiosityHeartbeat?.topicCooldowns ?? {};
    assert.deepEqual(Object.keys(cd2).sort(), ck1, '重启后主次冷却键集合不变');
    for (const exp of Object.values(cd2)) assert.equal(exp, clockRef.now.getTime() - 24 * 60_000 + 86_400_000, '重启不重置冷却到期');
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3.15.0 阻塞3：cap=6 时 A 日送满 6 次、B 日送 1 次，回 A 第 7 次仍拦截', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-day-six-'));
  try {
    const clockRef = { now: new Date('2026-12-27T01:00:00Z') }; // 纽约 2026-12-26 20:00
    writeJourney(dir, clockRef.now, 'America/New_York');
    const { world, q } = makeWorld(dir, clockRef, 6);
    await startWorld(world, q);
    world.state.vitals = { food: 82, energy: 85, clean: 80, fun: 52, social: 55 };
    world.state.job.lastAt = '2026-12-26';

    for (let i = 0; i < 6; i++) {
      writeJourney(dir, clockRef.now, 'America/New_York');
      setWant(world, `读书手记${i}`, clockRef.now);
      q.length = 0;
      await world.tick();
      const sent = q.filter((x) => x.type === 'life.curiosity' && x.render());
      assert.equal(sent.length, 1, `A 日第 ${i + 1} 次应送达`);
      world.onEventsSettled([{ type: sent[0].type, cursor: i + 1, meta: sent[0].meta }], 'delivered');
      assert.equal(world.state.curiosityHeartbeat?.deliveredToday, i + 1);
      clockRef.now = new Date(clockRef.now.getTime() + 12 * 60_000);
    }

    // 切到上海 2026-12-27 10:xx：独立 B 日桶允许再送 1 次
    writeJourney(dir, clockRef.now, 'Asia/Shanghai');
    setWant(world, '读书手记6', clockRef.now);
    q.length = 0;
    await world.tick();
    const sentB = q.filter((x) => x.type === 'life.curiosity' && x.render());
    assert.equal(sentB.length, 1, 'B 日独立额度应允许第 1 次');
    world.onEventsSettled([{ type: sentB[0].type, cursor: 7, meta: sentB[0].meta }], 'delivered');
    assert.equal(world.state.curiosityHeartbeat?.deliveredToday, 1);

    // 回到纽约 A 日：A 桶已满 6 次，第 7 次不得送达
    clockRef.now = new Date(clockRef.now.getTime() + 12 * 60_000);
    writeJourney(dir, clockRef.now, 'America/New_York');
    setWant(world, '读书手记7', clockRef.now);
    q.length = 0;
    await world.tick();
    assert.equal(q.filter((x) => x.type === 'life.curiosity').length, 0, 'A 日第 7 次必须被 cap=6 拦截');
    assert.equal(world.state.curiosityHeartbeat?.deliveredToday, 6);
    assert.equal(world.state.curiosityHeartbeat?.dailyCounts?.['2026-12-27']?.deliveredToday, 1);
    assert.equal(world.state.curiosityHeartbeat?.lastEval?.decision, 'cap_reached');
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3.15.0 P1-3：getCuriosityDayCounts 同日取顶层、异日回查日期桶', () => {
  const target = '2026-12-27';
  const state = normCuriosityHeartbeatState({
    dayKey: '2026-12-26', deliveredToday: 0, shadowHitsToday: 0, filteredToday: 0,
    dailyCounts: { [target]: { deliveredToday: 2, shadowHitsToday: 1, filteredToday: 3 } },
  });
  assert.deepEqual(getCuriosityDayCounts(state, '2026-12-26'), { deliveredToday: 0, shadowHitsToday: 0, filteredToday: 0 });
  assert.deepEqual(getCuriosityDayCounts(state, target), { deliveredToday: 2, shadowHitsToday: 1, filteredToday: 3 });
  assert.deepEqual(getCuriosityDayCounts(state, '2026-12-25'), { deliveredToday: 0, shadowHitsToday: 0, filteredToday: 0 });
  // 同日顶层是权威值（即使桶里旧）
  const same = {
    dayKey: target, deliveredToday: 3, shadowHitsToday: 4, filteredToday: 5,
    dailyCounts: { [target]: { deliveredToday: 1, shadowHitsToday: 1, filteredToday: 1 } },
    topicCooldowns: {},
  };
  assert.deepEqual(getCuriosityDayCounts(same, target), { deliveredToday: 3, shadowHitsToday: 4, filteredToday: 5 });
});

test('3.15.0 P1-3：evaluateCuriosityHeartbeat 异日回跳按目标日期桶守 cap', () => {
  const target = '2026-12-27';
  const now = new Date('2026-12-27T14:30:00+08:00');
  const state = normCuriosityHeartbeatState({
    dayKey: '2026-12-26', deliveredToday: 0, shadowHitsToday: 0, filteredToday: 0,
    dailyCounts: { [target]: { deliveredToday: 1, shadowHitsToday: 0, filteredToday: 0 } },
  });
  const res = evaluateCuriosityHeartbeat({
    now,
    localMoment: { dateKey: target, hour: 14, minute: 30, dayPartLabel: '午后', tzOffsetMin: 480 },
    cityName: '兰州', weatherSky: '晴', phase: 'home',
    asleep: false, busy: false, sick: false,
    lastInteractionMs: now.getTime() - 30 * 60_000,
    vitals: { food: 80, energy: 82, clean: 78, fun: 55, social: 58 },
    wants: [{ id: 'w1', what: '画明信片', since: new Date(now.getTime() - 8 * 3_600_000).toISOString(), kind: 'thing' }],
    watches: [], asks: [], skills: { cooking: 20 },
    upcomingFestival: { id: 'new_years_eve', name: '跨年夜', daysLeft: 4, recipeCount: 3 },
    localSpecialtyCount: 8, marketOpenCount: 0,
    state,
    config: { mode: 'active', dailyCap: 1, dailyBudgetUsd: 0.35, singleSpendCap: 30 },
    dailyUsageUsd: 0.05,
  });
  assert.equal(res.code, 'CAP_REACHED', '异日评估必须回查目标日期的 dailyCounts');
});

test('3.15.0 P1-3：buildCuriosityPanelSummary 异日回跳按目标日期桶显示计数', () => {
  const target = '2026-12-27';
  const nowMs = Date.parse('2026-12-27T14:30:00+08:00');
  const state = normCuriosityHeartbeatState({
    dayKey: '2026-12-26', deliveredToday: 0, shadowHitsToday: 0, filteredToday: 0,
    dailyCounts: { [target]: { deliveredToday: 2, shadowHitsToday: 1, filteredToday: 3 } },
  });
  const panel = buildCuriosityPanelSummary(
    state,
    { mode: 'active', dailyCap: 2, dailyBudgetUsd: 0.35, singleSpendCap: 30 },
    { spentUsd: 0, records: 0, parseErrors: 0, unknownCurrencyLines: 0, fileExists: true },
    target,
    nowMs,
  );
  assert.equal(panel.deliveredToday, 2);
  assert.equal(panel.shadowHitsToday, 1);
  assert.equal(panel.filteredToday, 3);
});

test('3.15.0 P1-3：renderCuriosity 未 tick 的异日回跳也回查目标日期桶，不绕过 cap', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-p13-render-'));
  try {
    const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
    const { world, q } = makeWorld(dir, clockRef, 1);
    await startWorld(world, q);
    world.state.vitals = { food: 82, energy: 85, clean: 80, fun: 52, social: 55 };
    world.state.job.lastAt = '2026-12-27';
    setWant(world, '尝试想头', clockRef.now);
    await world.tick();
    const items = q.filter((x) => x.type === 'life.curiosity');
    assert.equal(items.length, 1);
    const cState = world.state.curiosityHeartbeat;
    assert.ok(cState);
    const target = cState.dayKey;
    const other = target === '2026-12-26' ? '2026-12-25' : '2026-12-26';
    // 模拟未 tick 时的异日顶层 + 目标日期桶已满 cap=1
    world.state.curiosityHeartbeat = {
      ...cState,
      dayKey: other,
      deliveredToday: 0,
      shadowHitsToday: 0,
      filteredToday: 0,
      dailyCounts: {
        ...(cState.dailyCounts ?? {}),
        [target]: { deliveredToday: 1, shadowHitsToday: 0, filteredToday: 0 },
      },
    };
    assert.equal(items[0].render(), null, 'render 异日回跳必须回查目标日期桶，不能绕过日限');
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
