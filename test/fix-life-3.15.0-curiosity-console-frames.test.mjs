/**
 * Life 3.15.0 退修 P1-1 对抗单测：console.message / console.invite 真人帧与 user 模式混合批
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertConversationOnly, frameRows } from './fixtures/curiosity-input.mjs';
import { appendFileSync, mkdtempSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';

function makeWorld(dir, clockRef) {
  const deferred = [];
  const world = new LifeWorld({
    cfg: {
      ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin',
      curiosityHeartbeatMode: 'active', curiosityDailyCap: 1,
      curiosityDailyBudgetUsd: 0.35, curiositySingleSpendCap: 30,
    },
    dataDir: dir, botName: '测试鱼', now: () => clockRef.now,
  });
  return { world, deferred };
}

async function boot(world, deferred, clockRef) {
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
}

function appendRecord(dir, clockRef, rec) {
  const path = join(dir, 'session-main.jsonl');
  appendFileSync(path, `${JSON.stringify(rec)}\n`, 'utf8');
  utimesSync(path, clockRef.now, clockRef.now);
}

for (const type of ['console.message', 'console.invite']) {
  test(`3.15.0 P1-1：${type} 工具事件帧（source=console）算真人输入并避让`, async () => {
    const dir = mkdtempSync(join(tmpdir(), `life-315-${type}-`));
    try {
      const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
      const { world, deferred } = makeWorld(dir, clockRef);
      await boot(world, deferred, clockRef);
      appendRecord(dir, clockRef, {
        version: 2,
        item: { type: 'function_call', id: 'fc_c', call_id: 'evf_c', name: 'external_event_frame', arguments: '{}', status: 'completed' },
        context: { ts: clockRef.now.toISOString() },
      });
      appendRecord(dir, clockRef, {
        version: 2,
        item: { type: 'function_call_output', id: 'fco_c', call_id: 'evf_c', status: 'completed', output: '操作员：今晚吃顿好的' },
        context: {
          ts: clockRef.now.toISOString(),
          frame: { events: [{ cursor: 9, type, source: 'console', ts: clockRef.now.toISOString(), start: 0, chars: 8 }] },
        },
      });
      await world.tick();
      assert.equal(deferred.filter((x) => x.item.type === 'life.curiosity').length, 0, `${type} 应触发真人互动避让`);
      assert.equal(world.state.curiosityHeartbeat?.lastEval?.decision, 'silent');
      await world.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

for (const direct of [true, false]) test(direct ? '3.15.0 P1-1：eventDelivery=user 混合批（外部 music.track 块 start>0，前有真人正文）算真人输入'
  : '3.15.0 P1-1：原 music.track 前无标记正文只让位，不能解除护栏', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-user-mixed-'));
  try {
    const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
    const { world, deferred } = makeWorld(dir, clockRef);
    await boot(world, deferred, clockRef);
    await world.tick();
    const ev = deferred.find((x) => x.item.type === 'life.curiosity');
    assert.ok(ev && ev.item.render());
    world.onEventsSettled([{ type: 'life.curiosity', cursor: 701, meta: ev.item.meta }], 'delivered');

    clockRef.now = new Date(clockRef.now.getTime() + 20_000);
    if (direct) {
      // 现宿主的内部控制台正文无来源。同批桌宠直接输入可核实，音乐不干预。
      appendFileSync(join(dir, 'session-main.jsonl'), frameRows(clockRef.now, {
        prefix: '[15:00] 主人: 今晚吃顿好的\n',
        events: [{ source: 'music', type: 'music.track', text: '正在播放' }, { cursor: 11 }],
      }));
    } else appendRecord(dir, clockRef, {
      version: 2,
      item: {
        type: 'message', id: 'msg_mixed_1', status: 'completed', role: 'user',
        content: [{ type: 'input_text', text: '[15:00] 主人: 今晚吃顿好的\n[外部事件] music.track 正在播放' }],
      },
      context: {
        ts: clockRef.now.toISOString(),
        frame: {
          events: [{
            cursor: 10, type: 'music.track', source: 'music',
            ts: clockRef.now.toISOString(), start: 19, chars: 26,
          }],
        },
      },
    });
    world.state.money.ownCash = 0;
    world.state.money.allowanceCash = 200;
    world.state.money.cash = 200;
    const r = await world.tools().find((t) => t.name === 'life_act').handler({ kind: 'feast' });
    if (direct) {
      assert.doesNotMatch(r.text, /闲暇自主消费护栏拦截/, '同批桌宠真人输入必须解除护栏');
      assert.equal(world.state.activity?.id, 'feast');
      assert.equal(world.lastDirectInputMs, +clockRef.now);
    } else {
      assertConversationOnly(world, clockRef.now);
      assert.match(r.text, /闲暇自主消费护栏拦截/);
      assert.equal(world.state.activity?.id, undefined);
      assert.equal(world.state.money.allowanceCash, 200);
    }
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3.15.0 P1-1：user 帧只有 start=0 的非人类外部事件时不算真人输入，防误放行', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-user-nonhuman-'));
  try {
    const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
    const { world, deferred } = makeWorld(dir, clockRef);
    await boot(world, deferred, clockRef);
    await world.tick();
    const ev = deferred.find((x) => x.item.type === 'life.curiosity');
    assert.ok(ev && ev.item.render());
    world.onEventsSettled([{ type: 'life.curiosity', cursor: 702, meta: ev.item.meta }], 'delivered');

    clockRef.now = new Date(clockRef.now.getTime() + 20_000);
    appendRecord(dir, clockRef, {
      version: 2,
      item: {
        type: 'message', id: 'msg_nonhuman_1', status: 'completed', role: 'user',
        content: [{ type: 'input_text', text: '[外部事件] music.track 正在播放' }],
      },
      context: {
        ts: clockRef.now.toISOString(),
        frame: {
          events: [{
            cursor: 11, type: 'music.track', source: 'music',
            ts: clockRef.now.toISOString(), start: 0, chars: 26,
          }],
        },
      },
    });
    world.state.money.ownCash = 0;
    world.state.money.allowanceCash = 200;
    world.state.money.cash = 200;
    const r = await world.tools().find((t) => t.name === 'life_act').handler({ kind: 'feast' });
    assert.match(r.text, /闲暇自主消费护栏拦截/, '外部事件从 start=0 起且非真人时不得误放行');
    assert.equal(world.state.activity?.id, undefined);
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
