/**
 * Life 3.15.0 审计回归：宿主写入助手 tool call 的会话文件不能当人类互动
 * - 真实宿主 ContextRecord: function_call（助手输出）不算人类回合 → 闲暇自主消费护栏仍锁住零花钱
 * - 真实宿主 ContextRecord: 带有直接来源的 user message 可接管，无来源正文只让位
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertConversationOnly, frameRows } from './fixtures/curiosity-input.mjs';
import { appendFileSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';

function makeWorld(dir, clockRef) {
  const deferred = [];
  const world = new LifeWorld({
    cfg: {
      ...LIFE_DEFAULTS(),
      enabled: true,
      weatherMode: 'builtin',
      curiosityHeartbeatMode: 'active',
      curiosityDailyCap: 1,
      curiosityDailyBudgetUsd: 0.35,
      curiositySingleSpendCap: 30,
    },
    dataDir: dir,
    botName: '测试鱼',
    now: () => clockRef.now,
  });
  return { world, deferred };
}

async function startAndDeliver(world, deferred, clockRef) {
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
    id: '去河边拍一组冬日剪影',
    what: '去河边拍一组冬日剪影',
    scale: 'small',
    kind: 'thing',
    since: new Date(clockRef.now.getTime() - 10 * 3_600_000).toISOString(),
    note: '',
  }];
  await world.tick();
  const ev = deferred.find((x) => x.item.type === 'life.curiosity');
  assert.ok(ev, 'active 模式应入队一条 life.curiosity');
  assert.equal(ev.item.render() !== null, true);
  world.onEventsSettled([{ type: 'life.curiosity', cursor: 201, meta: ev.item.meta }], 'delivered');
  assert.equal(world.state.curiosityHeartbeat?.deliveredToday, 1);
  return ev;
}

test('3.15.0 缺陷1：宿主 SessionLog 写入助手 function_call 不算人类回合，闲暇护栏仍只允许自有资金', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-human-ast-'));
  try {
    const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
    const { world, deferred } = makeWorld(dir, clockRef);
    await startAndDeliver(world, deferred, clockRef);

    // 模拟宿主 core/loop.ts + SessionLog.append(functionCall(...)) 写入助手工具调用
    clockRef.now = new Date(clockRef.now.getTime() + 20_000);
    const sessPath = join(dir, 'session-main.jsonl');
    const rec = {
      version: 2,
      item: {
        type: 'function_call', id: 'fc_audit_1', call_id: 'call_audit_1',
        name: 'life_act', arguments: '{"kind":"feast"}', status: 'completed',
      },
      context: { ts: clockRef.now.toISOString() },
    };
    writeFileSync(sessPath, `${JSON.stringify(rec)}\n`, 'utf8');
    utimesSync(sessPath, clockRef.now, clockRef.now);

    world.state.money.ownCash = 0;
    world.state.money.allowanceCash = 200;
    world.state.money.cash = 200;
    const r = await world.tools().find((t) => t.name === 'life_act').handler({ kind: 'feast' });
    assert.match(r.text, /闲暇自主消费护栏拦截/, '助手写入会话不算人类回合，护栏必须继续拦截');
    assert.equal(world.state.activity?.id, undefined);
    assert.equal(world.state.money.allowanceCash, 200);

    // 65 分钟后零花钱仍未被扣（即使活动曾若启动）
    clockRef.now = new Date(clockRef.now.getTime() + 65 * 60_000);
    await world.tools().find((t) => t.name === 'life_status').handler({});
    assert.equal(world.state.money.allowanceCash, 200, '零花钱绝不可被闲暇消费扣走');
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3.15.0 会话增量读取：跨 256KiB 块的大记录与多字节中文仍按原始字节偏移识别人类消息', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-chunk-'));
  try {
    const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
    const { world, deferred } = makeWorld(dir, clockRef);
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
    const bigAssistant = {
      version: 2,
      item: {
        type: 'function_call_output', id: 'fco_big', call_id: 'call_big', status: 'completed',
        output: `中文输出边界${'汉'.repeat(120_000)}`,
      },
      context: { ts: clockRef.now.toISOString() },
    };
    const human = {
      version: 2,
      item: {
        type: 'message', id: 'msg_after_big', status: 'completed', role: 'user',
        content: [{ type: 'input_text', text: '这么大一段之后我还在' }],
      },
      context: { ts: clockRef.now.toISOString() },
    };
    writeFileSync(join(dir, 'session-main.jsonl'), `${JSON.stringify(bigAssistant)}\n${JSON.stringify(human)}\n`, 'utf8');
    await world.tick();
    assert.equal(deferred.filter((x) => x.item.type === 'life.curiosity').length, 0, '跨块读取后仍须识别末尾真人消息并避让');
    assert.equal(world.state.curiosityHeartbeat?.lastEval?.decision, 'silent');
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

for (const direct of [true, false]) test(direct ? '3.15.0 缺陷1：真实宿主普通人类 user message 仍正常解除闲暇护栏'
  : '3.15.0 缺陷1：原 user message 只让位，idle 后恢复正常用户操作', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-human-usr-'));
  try {
    const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
    const { world, deferred } = makeWorld(dir, clockRef);
    await startAndDeliver(world, deferred, clockRef);

    // 模拟宿主真实人类输入：ContextRecord message(role=user, content=[input_text])
    clockRef.now = new Date(clockRef.now.getTime() + 20_000);
    const sessPath = join(dir, 'session-main.jsonl');
    const rec = {
      version: 2,
      item: {
        type: 'message', id: 'msg_audit_1', status: 'completed', role: 'user',
        content: [{ type: 'input_text', text: '今晚吃顿好的' }],
      },
      context: { ts: clockRef.now.toISOString() },
    };
    appendFileSync(sessPath, direct ? frameRows(clockRef.now) : `${JSON.stringify(rec)}\n`, 'utf8');
    utimesSync(sessPath, clockRef.now, clockRef.now);

    world.state.money.ownCash = 200;
    world.state.money.allowanceCash = 500;
    world.state.money.cash = 700;
    const feast = () => world.tools().find((t) => t.name === 'life_act').handler({ kind: 'feast' });
    if (!direct) {
      assert.match((await feast()).text, /闲暇自主消费护栏拦截/);
      assertConversationOnly(world, clockRef.now);
      assert.equal(world.state.activity?.id, undefined);
      assert.equal(world.state.money.allowanceCash, 500);
      world.onRunPhase({ state: 'idle' });
    }
    const r = await feast();
    assert.doesNotMatch(r.text, /闲暇自主消费护栏拦截/, '直接输入或 idle 后正常用户操作应放行');
    assert.equal(world.state.activity?.id, 'feast');
    assert.equal(world.state.activity?.walletScope, undefined);
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
