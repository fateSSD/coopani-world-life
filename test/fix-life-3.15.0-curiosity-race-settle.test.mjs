/**
 * Life 3.15.0 复验阻塞回归 1：渲染到回执之间的竞态
 * - 成功 render 后、delivered 前追加宿主 charges 超预算：仍计入 delivered/冷却并保持闲暇资金隔离
 * - render 后、delivered 前追加人类 user 消息：计次/冷却成立，但人类互动不被迟到回执重锁
 * - 被 render 拦截或未送达的事件不能误计 delivered
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertConversationOnly, frameRows } from './fixtures/curiosity-input.mjs';
import { appendFileSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { clearLocalUsageCache } from '../src/curiosity-heartbeat.ts';
import { LifeWorld } from '../src/world.ts';

function makeRaceWorld(dir, clockRef, overrides = {}) {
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

async function bootAndQueue(world, deferred, clockRef) {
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
    id: '去河边拍一组冬日剪影', what: '去河边拍一组冬日剪影', scale: 'small', kind: 'thing',
    since: new Date(clockRef.now.getTime() - 10 * 3_600_000).toISOString(), note: '',
  }];
  await world.tick();
  const ev = deferred.find((x) => x.item.type === 'life.curiosity');
  assert.ok(ev, '应入队一条 life.curiosity');
  return ev;
}

const HOST_CHARGE_ROW = (ts) => JSON.stringify({
  version: 2, ts,
  charges: [{ quote: { currency: 'USD', basis: 'marginal' }, amount: 0.4, knownAmount: 0.4, missing: [], lines: [] }],
}) + '\n';

test('3.15.0 阻塞1：render 后回执前追加超预算宿主 charges 仍保护零花钱并正确计次', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-race-budget-'));
  try {
    const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
    const { world, deferred } = makeRaceWorld(dir, clockRef);
    const ev = await bootAndQueue(world, deferred, clockRef);
    assert.ok(ev.item.render());
    writeFileSync(join(dir, 'usage.jsonl'), HOST_CHARGE_ROW(clockRef.now.toISOString()), 'utf8');
    clearLocalUsageCache();
    world.onEventsSettled([{ type: 'life.curiosity', cursor: 501, meta: ev.item.meta }], 'delivered');

    assert.equal(world.state.curiosityHeartbeat?.deliveredToday, 1);
    {
      const cd = world.state.curiosityHeartbeat?.topicCooldowns ?? {};
      const ck = Object.keys(cd).sort();
      assert.equal(ck.length, 2);
      assert.ok(ck.includes(world.state.curiosityHeartbeat?.lastEval?.topicKey), '主展示主题键必须入冷却');
      for (const exp of Object.values(cd)) assert.equal(exp, clockRef.now.getTime() + 86_400_000, '主次展示键均锁 24h');
    }

    clockRef.now = new Date(clockRef.now.getTime() + 20_000);
    world.state.money.ownCash = 0;
    world.state.money.allowanceCash = 200;
    world.state.money.cash = 200;
    const r = await world.tools().find((t) => t.name === 'life_act').handler({ kind: 'feast' });
    assert.match(r.text, /闲暇自主消费护栏拦截/, '回执时预算越线也不能丢失闲暇自主消费隔离');
    assert.equal(world.state.activity?.id, undefined);
    assert.equal(world.state.money.allowanceCash, 200);
    clockRef.now = new Date(clockRef.now.getTime() + 65 * 60_000);
    await world.tools().find((t) => t.name === 'life_status').handler({});
    assert.equal(world.state.money.allowanceCash, 200, '零花钱绝不能被扣');
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

for (const direct of [true, false]) test(direct ? '3.15.0 阻塞1：render 后回执前有真人 user 消息，计次成立但人类互动不被迟到回执重锁'
  : '3.15.0 阻塞1：原无来源 user 只让位，回执仍计次、冷却并保护零花钱', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-race-human-'));
  try {
    const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
    const { world, deferred } = makeRaceWorld(dir, clockRef);
    const ev = await bootAndQueue(world, deferred, clockRef);
    assert.ok(ev.item.render());

    clockRef.now = new Date(clockRef.now.getTime() + 10_000);
    const sessPath = join(dir, 'session-main.jsonl');
    if (direct) appendFileSync(sessPath, frameRows(clockRef.now));
    else appendFileSync(sessPath, `${JSON.stringify({
      version: 2,
      item: {
        type: 'message', id: 'msg_race_human', status: 'completed', role: 'user',
        content: [{ type: 'input_text', text: '今晚吃顿好的' }],
      },
      context: { ts: clockRef.now.toISOString() },
    })}\n`, 'utf8');
    utimesSync(sessPath, clockRef.now, clockRef.now);
    world.onEventsSettled([{ type: 'life.curiosity', cursor: 502, meta: ev.item.meta }], 'delivered');
    assert.equal(world.state.curiosityHeartbeat?.deliveredToday, 1);
    {
      const cd = world.state.curiosityHeartbeat?.topicCooldowns ?? {};
      const ck = Object.keys(cd).sort();
      assert.equal(ck.length, 2);
      assert.ok(ck.includes(world.state.curiosityHeartbeat?.lastEval?.topicKey), '主展示主题键必须入冷却');
      for (const exp of Object.values(cd)) assert.equal(exp, clockRef.now.getTime() + 86_400_000, '主次展示键均锁 24h');
    }

    clockRef.now = new Date(clockRef.now.getTime() + 10_000);
    world.state.money.ownCash = 0;
    world.state.money.allowanceCash = 200;
    world.state.money.cash = 200;
    const r = await world.tools().find((t) => t.name === 'life_act').handler({ kind: 'feast' });
    if (direct) {
      assert.doesNotMatch(r.text, /闲暇自主消费护栏拦截/, '真人已发话，迟到回执不能重新锁住正常消费');
      assert.equal(world.state.activity?.id, 'feast');
      assert.equal(world.lastDirectInputMs, +clockRef.now - 10_000);
    } else {
      assertConversationOnly(world, +clockRef.now - 10_000);
      assert.match(r.text, /闲暇自主消费护栏拦截/);
      assert.equal(world.state.activity?.id, undefined);
      assert.equal(world.state.money.allowanceCash, 200);
    }
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3.15.0 阻塞1：被 render 拦截或未送达的事件不能误计 delivered/冷却', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-race-blocked-'));
  try {
    const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
    const { world, deferred } = makeRaceWorld(dir, clockRef);
    const ev = await bootAndQueue(world, deferred, clockRef);
    writeFileSync(join(dir, 'usage.jsonl'), HOST_CHARGE_ROW(clockRef.now.toISOString()), 'utf8');
    clearLocalUsageCache();
    assert.equal(ev.item.render(), null, '渲染前预算越线必须拦截');
    world.onEventsSettled([{ type: 'life.curiosity', cursor: 503, meta: ev.item.meta }], 'delivered');
    assert.equal(world.state.curiosityHeartbeat?.deliveredToday ?? 0, 0);
    assert.equal(Object.keys(world.state.curiosityHeartbeat?.topicCooldowns ?? {}).length, 0);
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
