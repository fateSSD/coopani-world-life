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
  commitCuriosityDelivered,
  freshCuriosityHeartbeatState,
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
    assert.equal(Object.keys(world.state.curiosityHeartbeat?.topicCooldowns ?? {}).length, 1);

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
    assert.equal(Object.keys(world.state.curiosityHeartbeat?.topicCooldowns ?? {}).length, 1);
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
