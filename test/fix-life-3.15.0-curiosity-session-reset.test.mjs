/**
 * Life 3.15.0 退修 P1-2 对抗单测：宿主 dropEphemeral/session.reset 重写 session-main.jsonl 后仍识别新真人消息
 * - 删 2KB ephemeral + 追加真人行（文件缩容，size < 旧偏移）
 * - 删约 100B ephemeral + 追加更长真人行（文件扩容但旧偏移落在新行中部）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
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

const msgRecord = (id, text, extraContext = {}) => ({
  version: 2,
  item: {
    type: 'message', id, status: 'completed', role: 'user',
    content: [{ type: 'input_text', text }],
  },
  context: { ts: '2026-12-27T06:00:00.000Z', ...extraContext },
});

const assistantRecord = (id, output) => ({
  version: 2,
  item: { type: 'function_call_output', id, call_id: `call_${id}`, status: 'completed', output },
  context: { ts: '2026-12-27T06:00:00.000Z' },
});

test('3.15.0 P1-2：删 2KB ephemeral + 追加真人行（缩容）仍识别人类消息并避让', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-reset-shrink-'));
  try {
    const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
    const oldHuman = msgRecord('h_old_shrink', '早上好');
    const ephemeral = msgRecord('e_old_shrink', `临时上下文${'水'.repeat(2200)}`, { ephemeral: true });
    const assistant = assistantRecord('a_old_shrink', '助手回复保留内容');
    const sessPath = join(dir, 'session-main.jsonl');
    writeFileSync(sessPath, [oldHuman, ephemeral, assistant].map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');
    const oldMtime = new Date(clockRef.now.getTime() - 3_600_000);
    utimesSync(sessPath, oldMtime, oldMtime);

    const { world, deferred } = makeWorld(dir, clockRef);
    await boot(world, deferred, clockRef);

    // 宿主 dropEphemeral：保留旧记录重写（缩容），再追加新真人消息
    const newHuman = msgRecord('h_new_shrink', '请吃顿好的');
    writeFileSync(sessPath, [oldHuman, assistant].map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');
    appendFileSync(sessPath, `${JSON.stringify(newHuman)}\n`, 'utf8');
    utimesSync(sessPath, clockRef.now, clockRef.now);

    await world.tick();
    assert.equal(deferred.filter((x) => x.item.type === 'life.curiosity').length, 0, '缩容重写后追加的真人消息必须被识别并避让');
    assert.equal(world.state.curiosityHeartbeat?.lastEval?.decision, 'silent');
    assert.match(world.state.curiosityHeartbeat?.lastEval?.reason || '', /互动不足 10 分钟/);
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3.15.0 P1-2：删 100B ephemeral + 追加真人行（扩容左移，旧偏移落行中）仍识别并避让', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-reset-expand-'));
  try {
    const clockRef = { now: new Date('2026-12-27T15:00:00+08:00') };
    const oldHuman = msgRecord('h_old_expand', '早');
    const ephemeral = msgRecord('e_old_expand', '临');
    const assistant = assistantRecord('a_old_expand', '助手消息');
    const sessPath = join(dir, 'session-main.jsonl');
    const initialText = [oldHuman, ephemeral, assistant].map((x) => JSON.stringify(x)).join('\n') + '\n';
    writeFileSync(sessPath, initialText, 'utf8');
    const oldSize = Buffer.byteLength(initialText, 'utf8');
    const oldMtime = new Date(clockRef.now.getTime() - 3_600_000);
    utimesSync(sessPath, oldMtime, oldMtime);

    const { world, deferred } = makeWorld(dir, clockRef);
    await boot(world, deferred, clockRef);

    // 删 ephemeral 后追加更长的新真人行：新文件比旧文件更大，但旧偏移落在新真人行 JSON 中部
    const newHuman = msgRecord('h_new_expand', `请吃顿好的${'，顺便歇一会儿'.repeat(60)}`);
    const kept = [oldHuman, assistant].map((x) => JSON.stringify(x)).join('\n') + '\n';
    const rewritten = kept + `${JSON.stringify(newHuman)}\n`;
    assert.ok(Buffer.byteLength(rewritten, 'utf8') > oldSize, '测试前提：扩容后新文件应大于旧偏移');
    writeFileSync(sessPath, rewritten, 'utf8');
    utimesSync(sessPath, clockRef.now, clockRef.now);

    await world.tick();
    assert.equal(deferred.filter((x) => x.item.type === 'life.curiosity').length, 0, '扩容左移重写后追加的真人消息必须被识别并避让');
    assert.equal(world.state.curiosityHeartbeat?.lastEval?.decision, 'silent');
    assert.match(world.state.curiosityHeartbeat?.lastEval?.reason || '', /互动不足 10 分钟/);
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
