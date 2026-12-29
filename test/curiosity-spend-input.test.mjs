import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld, LIFE_DEFAULTS } from '../src/index.ts';

const T = new Date(2026, 11, 29, 11).getTime();
const message = text => ({ type: 'message', role: 'user', content: [{ type: 'input_text', text }] });
const notice = '[system] 1 条新事件。';
const call = { type: 'function_call', name: 'external_event_frame', call_id: 'evf_1', arguments: '{}' };
const result = { type: 'function_call_output', call_id: call.call_id, output: '[1 new event]\n甲' };
const direct = { source: 'desktop-pet', type: 'desktop-pet.message' };
const duo = { source: 'duo', type: 'duo.human_say' };

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'life-spend-input-'));
  const file = join(dir, 'session-main.jsonl');
  let time = T, seq = 0;
  const now = () => new Date(time);
  const w = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', updateNoticeEnabled: false, curiosityHeartbeatMode: 'active' },
    dataDir: dir, botName: '测试鱼', now,
  });
  w.versionCheck.startupRefresh = async () => {};
  const queue = [];
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, store: {},
    pushEvent: async e => e, pushDeferred(item, opts) { if (item.type === 'life.curiosity') queue.push(item); },
  };
  t.after(async () => { await w.stop(); rmSync(dir, { recursive: true, force: true }); });
  await w.start(host);
  w.state.vitals = { food: 82, energy: 85, clean: 80, fun: 52, social: 55 };
  w.state.job.lastAt = '2026-12-29';
  w.state.wants = [{ id: 'w', what: '去河边拍照', scale: 'small', kind: 'thing', since: new Date(T - 36_000_000).toISOString() }];
  Object.assign(w.state.money, { ownCash: 0, allowanceCash: 200, cash: 200 });
  function append(item, events, ts = now().toISOString()) {
    const row = { version: 2, item: { id: String(++seq), ...item }, context: { ts, frame: events && { events } } };
    appendFileSync(file, JSON.stringify(row) + '\n');
    utimesSync(file, now(), now());
  }
  async function render() {
    await w.tick();
    assert.ok(queue[0].render()?.text);
    return (outcome = 'delivered') => w.onEventsSettled([{ cursor: 1, source: 'life', type: queue[0].type, meta: queue[0].meta }], outcome);
  }
  return { w, file, host, now, append, render, advance(ms) { time += ms; },
    guard: () => w.isInCuriosityIdleWindow(now()),
    feast: () => w.tools().find(t => t.name === 'life_act').handler({ kind: 'feast' }),
  };
}

for (const phase of ['render 后回执前', '送达后 20 秒']) {
  for (const kind of ['内部 user', '旧 user', '带前文的外部帧', 'Duo 真人', '无来源', '未配对计数']) {
    test(phase + ' · ' + kind + ' 不结束自主消费保护或伪造历史授权', async t => {
      const f = await fixture(t), { w, append } = f;
      const settle = await f.render();
      const later = phase === '送达后 20 秒';
      if (later) settle();
      f.advance(20000);
      if (kind === '内部 user') append(message('今晚吃顿好的'));
      if (kind === '旧 user') appendFileSync(f.file, JSON.stringify({ role: 'user', content: '你好', timestamp: f.now().toISOString() }) + '\n');
      if (kind === '带前文的外部帧') append(message('内部正文\n' + notice + '\n甲'), [{ source: 'music', type: 'music.track', start: 6 + notice.length }]);
      if (kind === 'Duo 真人') append(result, [duo]);
      if (kind === '无来源') append(result, [{ type: 'desktop-pet.message' }]);
      if (kind === '未配对计数') { append(message(notice)); append(call); }
      if (!later) settle();
      settle();
      f.advance(1000);
      assert.equal(f.guard(), true);
      const hb = w.state.curiosityHeartbeat;
      assert.equal(hb.deliveredToday, 1);
      assert.equal(hb.idleTurnEndedAtMs, undefined);
      assert.equal(hb.lastHumanAtMs, undefined);
      assert.equal(w.idleTurnStatusAt(f.now().getTime()).idle, true);
      assert.match((await f.feast()).text, /闲暇自主消费护栏拦截/);
      assert.ok(!w.state.activity);
      w.onRunPhase({ state: 'idle' });
      assert.equal(f.guard(), false);
      f.advance(61 * 60000);
      await w.tick();
      assert.equal(w.state.money.allowanceCash, 200);
      assert.deepEqual(w.state.curiositySpendReservations ?? [], []);
    });
  }
}

test('Duo 真人与 Life 合批只让位，不能让后到的旁人或扩展替自己刷新时间', async t => {
  const f = await fixture(t);
  f.append(result, [duo, { source: 'life' }]);
  f.advance(180000);
  f.append(message(notice)); f.append(call); f.append(result, [{ source: 'music' }]);
  await f.w.tick();
  assert.equal(f.w.lastCuriosityEventMs, 0);
  assert.equal(f.w.curiosityInteractionMs(), T);
  assert.equal(f.w.state.curiosityHeartbeat.lastEval.decision, 'silent');
  assert.equal(f.w.state.curiosityHeartbeat.lastHumanAtMs, undefined);
});

test('其他来源冒用 Duo 类型、近似 id、转述和摘要不取得发言优先或消费接管', async t => {
  const f = await fixture(t);
  (await f.render())();
  f.advance(20000);
  f.append(result, [{ ...duo, source: 'music' }, { ...duo, source: 'duo2' }, { ...duo, source: ['duo'] },
    { ...duo, type: 'duo.message' }, { ...duo, type: 'duo.digest' }, { ...duo, type: ['duo.human_say'] }]);
  assert.equal(f.guard(), true);
  assert.equal(f.w.curiosityInteractionMs(), 0);
});

for (const ev of [direct, { source: 'console', type: 'console.invite' }]) {
  test(ev.type + ' 可靠真人与自动正文、Duo 同批仍可接管，正文像通知也不吞', async t => {
    const f = await fixture(t);
    const settle = await f.render();
    f.append(message(notice), [{ ...ev, start: 0 }, duo]);
    settle();
    assert.equal(f.guard(), false);
    assert.equal(f.w.state.curiosityHeartbeat.lastHumanAtMs, T);
    assert.doesNotMatch((await f.feast()).text, /护栏拦截/);
    f.advance(61 * 60000); await f.w.tick();
    assert.equal(f.w.state.money.allowanceCash, 160);
  });
}

test('重扫的旧直接输入不借旁人时点、文件 mtime 或轮询时点取得支付接管', async t => {
  const f = await fixture(t);
  const settle = await f.render();
  f.append({ type: 'message', role: 'assistant', content: [] });
  f.w.checkPresence(f.now());
  f.advance(1000);
  f.append(result, [{ ...direct, ts: new Date(T - 1000).toISOString() }, { ...duo, ts: f.now().toISOString() }], null);
  writeFileSync(f.file + '.tmp', readFileSync(f.file)); renameSync(f.file + '.tmp', f.file);
  settle();
  assert.equal(f.guard(), true);
  f.advance(1000);
  f.append(result, [direct, { source: 'music', ts: f.now().toISOString() }], null);
  assert.equal(f.guard(), true);
  f.advance(1000);
  f.append(result, [direct]);
  assert.equal(f.guard(), false);
});

test('丢弃并重放无保护窗口，普通回合开销不被误锁', async t => {
  const f = await fixture(t);
  const settle = await f.render();
  f.append(message('内部提示'));
  settle('discarded'); settle();
  assert.equal(f.w.state.curiosityHeartbeat.deliveredToday, 0);
  assert.equal(f.guard(), false);
  assert.doesNotMatch((await f.feast()).text, /护栏拦截/);
});

for (const source of ['music', 'journey']) {
  test(source + ' 计数、保留调用、结果分三次轮询仍按完整通知判断', async t => {
    const f = await fixture(t);
    (await f.render())();
    f.advance(1000);
    f.append(message(notice));
    f.w.checkPresence(f.now());
    f.append(call);
    f.w.checkPresence(f.now());
    f.append(result, [{ source, type: 'life.day' }]);
    assert.equal(f.guard(), true);
    assert.equal(f.w.lastHumanSessionMs, 0);
    assert.equal(f.w.lastCuriosityEventMs, source === 'journey' ? T + 1000 : 0);
  });
}

for (const source of ['journey', 'desktop-pet']) {
  test(source + ' 尾窗仅截断固定头时可恢复让位，截断行绝不能提供消费授权', async t => {
    const f = await fixture(t);
    (await f.render())();
    f.advance(1000);
    f.append(message(notice + '\n甲'), [{ ...direct, source, start: notice.length + 1 }]);
    const row = readFileSync(f.file);
    const pad = text => JSON.stringify({ role: 'assistant', content: text }) + '\n';
    const size = 2 * 1024 * 1024 + 8;
    writeFileSync(f.file + '.tmp', row);
    appendFileSync(f.file + '.tmp', pad('a'.repeat(size - row.length - pad('').length)));
    renameSync(f.file + '.tmp', f.file);
    assert.equal(f.w.rescanSessionTailForHuman({ size, ino: 0, mtimeMs: T + 1000 }), source === 'desktop-pet');
    if (source === 'desktop-pet') f.w.noteHumanSessionInput(f.now());
    assert.equal(f.w.curiosityInteractionMs(), T + 1000);
    assert.equal(f.w.lastCuriosityEventMs, source === 'journey' ? T + 1000 : 0);
    assert.equal(f.w.state.curiosityHeartbeat.lastHumanAtMs, undefined);
    assert.equal(f.guard(), true);
  });
}

test('冻结的自主来源保持自有 15% 限制，真实桌宠晚到后在途授权必须拒绝', async t => {
  const f = await fixture(t);
  (await f.render())();
  Object.assign(f.w.state.money, { ownCash: 80, allowanceCash: 200, cash: 280 });
  const source = f.w.captureSpendSource(f.now());
  const initial = f.w.recheckSpendSource(source, 12, 'test');
  assert.equal(initial.idle, true);
  assert.equal(initial.authorizedMaxCents, 1200);
  assert.equal(f.w.recheckSpendSource(source, 13, 'test').ok, false);
  f.advance(500);
  f.append(result, [direct]);
  f.w.cfg.curiosityHeartbeatMode = 'shadow';
  assert.equal(f.w.recheckFrozenSpendSource(source, initial.authorizedMaxCents, 12).code, 'COOP_UNTRUSTED_SOURCE');
  assert.equal(f.w.recheckSpendSource(source, 12, 'test').code, 'COOP_UNTRUSTED_SOURCE');
});

test('自动正文不延长自主保护，15 分钟边界与下一毫秒仍按原规则', async t => {
  const f = await fixture(t);
  (await f.render())();
  f.advance(15 * 60000);
  f.append(message('未标来源'));
  assert.equal(f.guard(), true);
  f.advance(1);
  assert.equal(f.guard(), false);
  assert.equal(f.w.state.curiosityHeartbeat.idleTurnEndedAtMs, T + 15 * 60000);
});

test('重载时裸 user、Duo 和新文件时间不能把历史自主发起改成人工放行', async t => {
  const f = await fixture(t);
  (await f.render())();
  f.advance(20000);
  f.append(message('未知内部输入'));
  f.append(result, [duo]);
  await f.w.stop();
  await f.w.start(f.host);
  assert.equal(f.w.idleTurnStatusAt(T + 21000).idle, true);
  assert.equal(f.w.authorizeAutonomousSpend(40, T + 21000, 'test', 'late').ok, false);
  assert.equal(f.w.state.money.allowanceCash, 200);
});
