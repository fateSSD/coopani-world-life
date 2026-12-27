/**
 * Life 3.15.0 审计回归：排队期间日限额与日预算不能失效
 * - cap=1 时第一条入队未回执期间替换想头，不得再排第二条；最终 deliveredToday 最多 1
 * - 入队后追加超预算 costUsd 或工具刚互动，render 必须返回 null 不送达
 * - 回执阶段预算已超也不得提交 delivered 计数
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { clearLocalUsageCache } from '../src/curiosity-heartbeat.ts';
import { LifeWorld } from '../src/world.ts';

function makeCuriosityWorld(dir, clockRef, overrides = {}) {
  const deferred = [];
  const world = new LifeWorld({
    cfg: {
      ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin',
      curiosityHeartbeatMode: 'active', curiosityDailyCap: 1,
      curiosityDailyBudgetUsd: 0.35, curiositySingleSpendCap: 30,
      ...overrides,
    },
    dataDir: dir, botName: '测试鱼', now: () => clockRef.now,
  });
  return { world, deferred };
}

async function boot(world, deferred, wantText, clockRef) {
  await world.start({
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    store: {},
    drainPendingEvents: async () => [],
    pushEvent: async (e) => e,
    pushDeferred: (item, opts) => { deferred.push({ item, opts }); },
  });
  world.state.vitals = { food: 82, energy: 85, clean: 80, fun: 52, social: 55 };
  world.state.job.lastAt = '2026-12-27';
  world.state.wants = [{
    id: wantText, what: wantText, scale: 'small', kind: 'thing',
    since: new Date(clockRef.now.getTime() - 10 * 3_600_000).toISOString(), note: '',
  }];
}

test('3.15.0 缺陷3：排队未回执的 curiosity 计入日 cap，替换想头也不能再入队', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-queue-cap-'));
  try {
    const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
    const { world, deferred } = makeCuriosityWorld(dir, clockRef);
    await boot(world, deferred, '去河边拍一组冬日剪影', clockRef);
    await world.tick();
    const first = deferred.filter((x) => x.item.type === 'life.curiosity');
    assert.equal(first.length, 1);

    // 未回执前换一个完全不同主题再 tick：cap=1 已占满，不得再排第二条
    clockRef.now = new Date(clockRef.now.getTime() + 60_000);
    world.state.wants = [{
      id: '整理明信片', what: '整理明信片', scale: 'small', kind: 'thing',
      since: new Date(clockRef.now.getTime() - 10 * 3_600_000).toISOString(), note: '',
    }];
    await world.tick();
    const events = deferred.filter((x) => x.item.type === 'life.curiosity');
    assert.equal(events.length, 1, '排队中 cap=1 不得再入队第二个主题');
    assert.equal(world.state.curiosityHeartbeat?.lastEval?.decision, 'cap_reached');

    // 第一条正常渲染并回执，deliveredToday 恰好 1
    assert.ok(events[0].item.render());
    world.onEventsSettled([{ type: 'life.curiosity', cursor: 201, meta: events[0].item.meta }], 'delivered');
    assert.equal(world.state.curiosityHeartbeat?.deliveredToday, 1);
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3.15.0 缺陷3：入队后追加超预算 costUsd 或工具刚互动，render 必须拦截', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-queue-stale-'));
  try {
    const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
    const { world, deferred } = makeCuriosityWorld(dir, clockRef, { curiosityDailyCap: 1 });
    await boot(world, deferred, '去河边拍一组冬日剪影', clockRef);
    await world.tick();
    const ev = deferred.find((x) => x.item.type === 'life.curiosity');
    assert.ok(ev);

    // 排队期间追加宿主可识别的 costUsd=1（独立于 charges 口径）并模拟工具刚互动
    writeFileSync(join(dir, 'usage.jsonl'), JSON.stringify({ version: 2, ts: clockRef.now.toISOString(), costUsd: 1 }) + '\n', 'utf8');
    clearLocalUsageCache();
    world.lastToolInteractionMs = clockRef.now.getTime();
    assert.equal(ev.item.render(), null, '超预算且刚互动的排队事件不得渲染送达');
    assert.equal(world.state.curiosityHeartbeat?.deliveredToday ?? 0, 0);
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3.15.0 缺陷3：回执阶段预算已超仍按已送达计次并保留自主消费隔离', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-settle-budget-'));
  try {
    const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
    const { world, deferred } = makeCuriosityWorld(dir, clockRef, { curiosityDailyCap: 1 });
    await boot(world, deferred, '去河边拍一组冬日剪影', clockRef);
    await world.tick();
    const ev = deferred.find((x) => x.item.type === 'life.curiosity');
    assert.ok(ev && ev.item.render());

    writeFileSync(join(dir, 'usage.jsonl'), JSON.stringify({ version: 2, ts: clockRef.now.toISOString(), costUsd: 1 }) + '\n', 'utf8');
    clearLocalUsageCache();
    world.onEventsSettled([{ type: 'life.curiosity', cursor: 301, meta: ev.item.meta }], 'delivered');
    assert.equal(world.state.curiosityHeartbeat?.deliveredToday, 1, '已送达事件不能因回执时预算越线而漏计');
    const cd = world.state.curiosityHeartbeat?.topicCooldowns ?? {};
    const ck = Object.keys(cd).sort();
    assert.equal(ck.length, 2);
    assert.ok(ck.includes(world.state.curiosityHeartbeat?.lastEval?.topicKey), '主展示主题键必须入冷却');
    for (const exp of Object.values(cd)) assert.equal(exp, clockRef.now.getTime() + 86_400_000, '主次展示键均锁 24h');

    clockRef.now = new Date(clockRef.now.getTime() + 20_000);
    world.state.money.ownCash = 0;
    world.state.money.allowanceCash = 200;
    world.state.money.cash = 200;
    const blocked = await world.tools().find((t) => t.name === 'life_act').handler({ kind: 'feast' });
    assert.match(blocked.text, /闲暇自主消费护栏拦截/);
    assert.equal(world.state.money.allowanceCash, 200);
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
