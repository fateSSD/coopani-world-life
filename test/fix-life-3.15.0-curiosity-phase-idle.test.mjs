/**
 * Life 3.15.0 审计回归：宿主真实 RunPhase 对象 {state:'idle',running:[],enteredAt} 必须解除闲暇限制
 * 同时保持旧字符串 'idle' 行为不回归，非 idle 阶段不得误放行。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';

async function deliveredWorld(dir, clockRef) {
  const deferred = [];
  const world = new LifeWorld({
    cfg: {
      ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin',
      curiosityHeartbeatMode: 'active', curiosityDailyCap: 1,
      curiosityDailyBudgetUsd: 0.35, curiositySingleSpendCap: 30,
    },
    dataDir: dir, botName: '测试鱼', now: () => clockRef.now,
  });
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
    id: '整理明信片', what: '整理明信片', scale: 'small', kind: 'thing',
    since: new Date(clockRef.now.getTime() - 10 * 3_600_000).toISOString(), note: '',
  }];
  await world.tick();
  const ev = deferred.find((x) => x.item.type === 'life.curiosity');
  assert.ok(ev && ev.item.render());
  world.onEventsSettled([{ type: 'life.curiosity', cursor: 401, meta: ev.item.meta }], 'delivered');
  return world;
}

test('3.15.0 缺陷5：宿主 RunPhase 对象 idle 解除闲暇限制，字符串旧行为保留', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-phase-obj-'));
  try {
    const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
    const world = await deliveredWorld(dir, clockRef);
    clockRef.now = new Date(clockRef.now.getTime() + 60_000);
    world.state.money.ownCash = 200;
    world.state.money.allowanceCash = 500;
    world.state.money.cash = 700;

    // 非 idle 阶段不得误解除
    world.onRunPhase({ state: 'tools', running: ['life_act'], enteredAt: clockRef.now.toISOString() });
    const blocked = await world.tools().find((t) => t.name === 'life_act').handler({ kind: 'feast' });
    assert.match(blocked.text, /闲暇自主消费护栏拦截/);

    // 宿主真实 RunPhase 对象 idle
    world.onRunPhase({ state: 'idle', running: [], enteredAt: clockRef.now.toISOString() });
    const allowed = await world.tools().find((t) => t.name === 'life_act').handler({ kind: 'feast' });
    assert.doesNotMatch(allowed.text, /闲暇自主消费护栏拦截/);
    assert.equal(world.state.activity?.id, 'feast');
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const dir2 = mkdtempSync(join(tmpdir(), 'life-315-phase-str-'));
  try {
    const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
    const world = await deliveredWorld(dir2, clockRef);
    clockRef.now = new Date(clockRef.now.getTime() + 60_000);
    world.state.money.ownCash = 200;
    world.state.money.cash = 200;
    world.onRunPhase('idle');
    const allowed = await world.tools().find((t) => t.name === 'life_act').handler({ kind: 'feast' });
    assert.doesNotMatch(allowed.text, /闲暇自主消费护栏拦截/);
    assert.equal(world.state.activity?.id, 'feast');
    await world.stop();
  } finally {
    rmSync(dir2, { recursive: true, force: true });
  }
});
