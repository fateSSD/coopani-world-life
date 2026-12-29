/**
 * Life 3.15.0 复验阻塞回归 2：真实宿主桌宠真人消息识别与渲染前避让
 * - desktop-pet.message 工具事件帧（external_event_frame 的 function_call_output + frame）算人类
 * - 带 frame 的 user（userframe）算人类；裸 user 只让位
 * - 助手 function_call 写入仍不算人类
 * - 入队后渲染前写入真人消息，render 必须检测并放弃送达
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertConversationOnly, frameRows } from './fixtures/curiosity-input.mjs';
import { appendFileSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';

function makeHostWorld(dir, clockRef) {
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

function writeHostRecord(dir, clockRef, rec) {
  const path = join(dir, 'session-main.jsonl');
  appendFileSync(path, `${JSON.stringify(rec)}\n`, 'utf8');
  utimesSync(path, clockRef.now, clockRef.now);
}

const desktopFrame = (clockRef) => ({
  events: [{
    cursor: 98, type: 'desktop-pet.message', source: 'desktop-pet',
    ts: clockRef.now.toISOString(), start: 0, chars: 6,
  }],
});

function writeDesktopPetFrame(dir, clockRef, frame) {
  // 与宿主 core/loop.ts appendEventFrame 完全同构：functionCall + functionResult(frame)
  const id = 'evf_98';
  writeHostRecord(dir, clockRef, {
    version: 2,
    item: { type: 'function_call', id: 'fc_frame', call_id: id, name: 'external_event_frame', arguments: '{}', status: 'completed' },
    context: { ts: clockRef.now.toISOString() },
  });
  writeHostRecord(dir, clockRef, {
    version: 2,
    item: {
      type: 'function_call_output', id: 'fco_frame', call_id: id, status: 'completed',
      output: '[外部事件 1 条]\n[desktop-pet] 请吃顿好的',
    },
    context: { ts: clockRef.now.toISOString(), frame },
  });
}

function writeUserMessage(dir, clockRef, text, frame) {
  writeHostRecord(dir, clockRef, {
    version: 2,
    item: {
      type: 'message', id: `msg_${Date.now()}`, status: 'completed', role: 'user',
      content: [{ type: 'input_text', text }],
    },
    context: { ts: clockRef.now.toISOString(), ...(frame ? { frame } : {}) },
  });
}

for (const kind of ['frame', 'userframe']) {
  test(`3.15.0 阻塞2：tick 前写入桌面宠物真人事件（${kind}）必须避让 10 分钟，不入队`, async () => {
    const dir = mkdtempSync(join(tmpdir(), `life-315-${kind}-before-`));
    try {
      const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
      const { world, deferred } = makeHostWorld(dir, clockRef);
      await boot(world, deferred, clockRef);
      const frame = desktopFrame(clockRef);
      if (kind === 'frame') writeDesktopPetFrame(dir, clockRef, frame);
      else writeUserMessage(dir, clockRef, '请吃顿好的', frame);

      await world.tick();
      assert.equal(deferred.filter((x) => x.item.type === 'life.curiosity').length, 0, '真人桌宠消息应触发互动避让');
      assert.equal(world.state.curiosityHeartbeat?.lastEval?.decision, 'silent');
      assert.match(world.state.curiosityHeartbeat?.lastEval?.reason || '', /互动不足 10 分钟|距上次互动不足 10 分钟/);
      await world.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test(`3.15.0 阻塞2：送达后 20 秒写入桌面宠物真人事件（${kind}）应解除闲暇护栏并放行 feast`, async () => {
    const dir = mkdtempSync(join(tmpdir(), `life-315-${kind}-after-`));
    try {
      const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
      const { world, deferred } = makeHostWorld(dir, clockRef);
      await boot(world, deferred, clockRef);
      await world.tick();
      const ev = deferred.find((x) => x.item.type === 'life.curiosity');
      assert.ok(ev && ev.item.render());
      world.onEventsSettled([{ type: 'life.curiosity', cursor: 601, meta: ev.item.meta }], 'delivered');
      assert.equal(world.state.curiosityHeartbeat?.deliveredToday, 1);

      clockRef.now = new Date(clockRef.now.getTime() + 20_000);
      const frame = desktopFrame(clockRef);
      if (kind === 'frame') writeDesktopPetFrame(dir, clockRef, frame);
      else writeUserMessage(dir, clockRef, '请吃顿好的', frame);
      world.state.money.ownCash = 0;
      world.state.money.allowanceCash = 200;
      world.state.money.cash = 200;
      const r = await world.tools().find((t) => t.name === 'life_act').handler({ kind: 'feast' });
      assert.doesNotMatch(r.text, /闲暇自主消费护栏拦截/, '桌面宠物真人消息必须解除闲暇窗口');
      assert.equal(world.state.activity?.id, 'feast');
      await world.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

for (const direct of [true, false]) test(direct ? '3.15.0 阻塞2：裸 user 人类放行、助手 function_call 写入仍不算人类、非桌宠事件帧不算人类'
  : '3.15.0 阻塞2：原裸 user 对话优先，不能授权，助手及非桌宠隔离仍生效', async () => {
  // 保留历史测试名。放行需直接来源，另跑原无来源样本。
  const dirPlain = mkdtempSync(join(tmpdir(), 'life-315-plain-after-'));
  try {
    const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
    const { world, deferred } = makeHostWorld(dirPlain, clockRef);
    await boot(world, deferred, clockRef);
    await world.tick();
    const ev = deferred.find((x) => x.item.type === 'life.curiosity');
    assert.ok(ev && ev.item.render());
    world.onEventsSettled([{ type: 'life.curiosity', cursor: 602, meta: ev.item.meta }], 'delivered');
    clockRef.now = new Date(clockRef.now.getTime() + 20_000);
    if (direct) appendFileSync(join(dirPlain, 'session-main.jsonl'), frameRows(clockRef.now, { format: 'tool' }));
    else writeUserMessage(dirPlain, clockRef, '今晚吃顿好的');
    world.state.money.ownCash = 0;
    world.state.money.allowanceCash = 200;
    world.state.money.cash = 200;
    const r = await world.tools().find((t) => t.name === 'life_act').handler({ kind: 'feast' });
    if (direct) {
      assert.doesNotMatch(r.text, /闲暇自主消费护栏拦截/);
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
    rmSync(dirPlain, { recursive: true, force: true });
  }

  // 助手 function_call 隔离 + 非人类事件帧隔离
  const dirAst = mkdtempSync(join(tmpdir(), 'life-315-assistant-'));
  try {
    const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
    const { world, deferred } = makeHostWorld(dirAst, clockRef);
    await boot(world, deferred, clockRef);
    await world.tick();
    const ev = deferred.find((x) => x.item.type === 'life.curiosity');
    assert.ok(ev && ev.item.render());
    world.onEventsSettled([{ type: 'life.curiosity', cursor: 603, meta: ev.item.meta }], 'delivered');
    clockRef.now = new Date(clockRef.now.getTime() + 20_000);
    writeHostRecord(dirAst, clockRef, {
      version: 2,
      item: { type: 'function_call', id: 'fc_assistant', call_id: 'abc', name: 'life_act', arguments: '{"kind":"feast"}', status: 'completed' },
      context: { ts: clockRef.now.toISOString() },
    });
    // 生命/系统事件帧不算人类
    writeHostRecord(dirAst, clockRef, {
      version: 2,
      item: { type: 'function_call_output', id: 'fco_life', call_id: 'evf_life', status: 'completed', output: 'life event' },
      context: { ts: clockRef.now.toISOString(), frame: { events: [{ cursor: 1, type: 'life.curiosity', source: 'life', ts: clockRef.now.toISOString(), start: 0, chars: 3 }] } },
    });
    world.state.money.ownCash = 0;
    world.state.money.allowanceCash = 200;
    world.state.money.cash = 200;
    const r = await world.tools().find((t) => t.name === 'life_act').handler({ kind: 'feast' });
    assert.match(r.text, /闲暇自主消费护栏拦截/, '助手工具调用与非人类事件帧不得解除护栏');
    assert.equal(world.state.activity?.id, undefined);
    await world.stop();
  } finally {
    rmSync(dirAst, { recursive: true, force: true });
  }
});

test('3.15.0 阻塞2：入队后渲染前写入裸 user，render 必须避让放弃送达', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-prerender-'));
  try {
    const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
    const { world, deferred } = makeHostWorld(dir, clockRef);
    await boot(world, deferred, clockRef);
    await world.tick();
    const ev = deferred.find((x) => x.item.type === 'life.curiosity');
    assert.ok(ev);

    writeUserMessage(dir, clockRef, '先别播报，我在打字');
    assert.equal(ev.item.render(), null, '入队后渲染前真人输入必须被检测并拦截');
    world.onEventsSettled([{ type: 'life.curiosity', cursor: 604, meta: ev.item.meta }], 'delivered');
    assert.equal(world.state.curiosityHeartbeat?.deliveredToday ?? 0, 0);
    assert.equal(Object.keys(world.state.curiosityHeartbeat?.topicCooldowns ?? {}).length, 0);
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
