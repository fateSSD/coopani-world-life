import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld, LIFE_DEFAULTS } from '../src/index.ts';

const start = new Date(2026, 11, 27, 15).getTime();
const user = text => ({ type: 'message', role: 'user', content: [{ type: 'input_text', text }] });

async function fixture(t, mode = 'active') {
  const dir = mkdtempSync(join(tmpdir(), 'life-event-source-'));
  const file = join(dir, 'session-main.jsonl');
  const queued = [];
  let time = start, seq = 0;
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', updateNoticeEnabled: false, curiosityHeartbeatMode: mode },
    dataDir: dir, botName: '测试鱼', now: () => new Date(time),
  });
  world.versionCheck.startupRefresh = async () => {};
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    store: {}, pushEvent: async e => e,
    pushDeferred(item, opts) { if (item.type === 'life.curiosity') queued.push(item); },
  };
  t.after(async () => {
    await world.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  await world.start(host);
  world.state.vitals = { food: 82, energy: 85, clean: 80, fun: 52, social: 55 };
  world.state.job.lastAt = '2026-12-27';
  world.state.wants = [{ id: 'w', what: '去河边拍照', scale: 'small', kind: 'thing', since: new Date(time - 36_000_000).toISOString() }];

  function append(item, frame) {
    const context = { ts: new Date(time).toISOString(), frame };
    appendFileSync(file, JSON.stringify({ version: 2, item: { id: String(++seq), ...item }, context }) + '\n');
    utimesSync(file, new Date(time), new Date(time));
  }
  // Coo 的 user 计数通知与外部事件帧。正文和类型刻意冒充目标，只有 sidecar 提供来源。
  function batch(format, sources, extra = '') {
    const n = sources.length;
    const count = `${n} new event${n === 1 ? '' : 's'}`;
    const notice = extra + `[system] ${count}, 2026-12-27 Sun 15:00.`;
    let body = format === 'tool' ? `[${count}]` : notice;
    const events = sources.map((source, i) => {
      const text = `[life] journey_arrive ${i}`;
      const ev = { cursor: seq + i + 1, ts: '2026-12-27T15:00:00+08:00', type: source === 'desktop-pet' ? 'desktop-pet.message' : 'life.day',
        source, start: body.length + 1, chars: text.length };
      body += '\n' + text;
      return ev;
    });
    if (format === 'user') return append(user(body), { events });
    const call_id = 'evf_' + events.at(-1).cursor;
    append(user(notice));
    append({ type: 'function_call', call_id, name: 'external_event_frame', arguments: '{}' });
    append({ type: 'function_call_output', call_id, output: body }, { events });
  }
  return { world, queued, file, host, append, batch, advance(ms) { time += ms; } };
}

for (const format of ['tool', 'user']) {
  test(`${format} 纯第三方连续通知、未知与近似来源不刷新避让，影子照常评估`, async t => {
    const f = await fixture(t, 'shadow');
    for (const sources of [['music'], ['hearthstone'], ['agent-bridge'], [undefined, null, '', ['life']], ['life-x', 'journey#1', 'life ', 'Journey', 'other']]) {
      f.batch(format, sources);
      const before = readFileSync(f.file);
      await f.world.tick();
      assert.equal(f.world.curiosityInteractionMs(), 0);
      assert.equal(f.world.state.curiosityHeartbeat.lastEval.decision, 'shadow_hit');
      assert.equal(f.world.state.curiosityHeartbeat.filteredToday, 0);
      assert.deepEqual(readFileSync(f.file), before);
      f.advance(60_000);
    }
    assert.equal(f.world.state.curiosityHeartbeat.shadowHitsToday, 1);
    assert.equal(f.queued.length, 0);
  });

  for (const sources of [['life'], ['journey'], ['life', 'journey'], ['music', 'life'], ['journey', 'music']]) {
    test(`${format} ${sources} 仅触发原 10 分钟避让，不冒充真人，重放和别的通知不续期`, async t => {
      const f = await fixture(t);
      f.batch(format, sources);
      await f.world.tick();
      const hb = f.world.state.curiosityHeartbeat;
      assert.equal(hb.filteredToday, 1);
      assert.match(hb.lastEval.reason, /互动不足 10 分钟/);
      assert.equal(f.world.lastHumanSessionMs, 0);
      assert.equal(f.world.lastHumanAvoidanceMs, 0);
      assert.equal(f.world.lastToolInteractionMs, 0);
      f.advance(600_000);
      appendFileSync(f.file, readFileSync(f.file));
      f.batch(format, ['agent-bridge']);
      await f.world.tick();
      assert.equal(f.world.curiosityInteractionMs(), start);
      assert.equal(f.queued.length, 1);
      assert.equal(hb.filteredToday, 1);
    });
  }

  test(`${format} 渲染前音乐不撤销，送达自身事件仅计一次，真人仍可接管`, async t => {
    const f = await fixture(t);
    await f.world.tick();
    const item = f.queued[0];
    f.batch(format, ['music']);
    assert.ok(item.render()?.text);
    f.batch(format, ['life', 'hearthstone']);
    const receipt = { type: item.type, source: 'life', cursor: 7, meta: item.meta };
    f.world.onEventsSettled([receipt, receipt], 'delivered');
    assert.equal(f.world.state.curiosityHeartbeat.deliveredToday, 1);
    assert.equal(f.world.isInCuriosityIdleWindow(new Date(start)), true);
    f.advance(1000);
    f.batch(format, ['music', 'desktop-pet']);
    assert.equal(f.world.isInCuriosityIdleWindow(new Date(start + 1000)), false);
    assert.equal(f.world.lastHumanSessionMs, start + 1000);
  });

  test(`${format} 渲染前收到巡游仍取消，真人正文与通知合批优先`, async t => {
    const f = await fixture(t);
    await f.world.tick();
    f.batch(format, ['music', 'journey']);
    assert.equal(f.queued[0].render(), null);
    assert.equal(f.world.lastHumanSessionMs, 0);
    assert.equal(f.world.state.curiosityHeartbeat.deliveredToday, 0);
    assert.equal(f.world.deliveryAttempts.has(f.queued[0].meta.lifeAttempt), false);
    f.advance(1000);
    f.batch(format, ['music'], '在吗？\n');
    await f.world.tick();
    assert.equal(f.world.lastHumanSessionMs, start + 1000);
  });

  test(`${format} 同次轮询里晚到的第三方通知不把先前的真人互动推迟到文件末尾`, async t => {
    const f = await fixture(t);
    f.append(user('等会再聊'));
    f.advance(600_000);
    f.batch(format, ['hearthstone']);
    await f.world.tick();
    assert.equal(f.world.lastHumanSessionMs, start);
    assert.equal(f.world.curiosityInteractionMs(), start);
    assert.equal(f.queued.length, 1);
  });
}

test('启动基线与替换重扫同口径，裸 user 即使照抄通知仍优先', async t => {
  const f = await fixture(t);
  await f.world.stop();
  f.batch('tool', ['hearthstone']);
  await f.world.start(f.host);
  assert.equal(f.world.curiosityInteractionMs(), 0);
  f.batch('user', ['journey']);
  writeFileSync(f.file + '.tmp', readFileSync(f.file));
  renameSync(f.file + '.tmp', f.file);
  await f.world.tick();
  assert.equal(f.world.curiosityInteractionMs(), start);
  assert.equal(f.world.lastHumanSessionMs, 0);
  f.advance(1000);
  f.append(user('[system] 1 new event, 2026-12-27 Sun 15:00.'));
  await f.world.tick();
  assert.equal(f.world.lastHumanSessionMs, start + 1000);
});

test('无会话时点的混合通知只用目标事件时间兜底，随后无换行旧 user 仍优先', async t => {
  const f = await fixture(t);
  f.advance(600_000);
  const notice = '[system] 2 条新事件。\n';
  const events = [
    { source: 'life', type: 'life.day', cursor: 1, start: notice.length, chars: 1, ts: new Date(start).toISOString() },
    { source: 'music', type: 'music.track', cursor: 2, start: notice.length + 2, chars: 1, ts: new Date(start + 600_000).toISOString() },
  ];
  writeFileSync(f.file, JSON.stringify({ version: 2, item: user(notice + '甲\n乙'), context: { frame: { events } } }) + '\n');
  await f.world.tick();
  assert.equal(f.world.curiosityInteractionMs(), start);
  assert.equal(f.queued.length, 1);
  appendFileSync(f.file, JSON.stringify({ role: 'user', content: '你好', timestamp: new Date(start + 600_000).toISOString() }));
  assert.equal(f.queued[0].render(), null);
  assert.equal(f.world.lastHumanSessionMs, start + 600_000);
});

test('off 不评估，切换 active 后旧宿主即时发送不假记送达或主题冷却', async t => {
  const f = await fixture(t, 'off');
  f.batch('tool', ['music']);
  await f.world.tick();
  assert.equal(f.world.state.curiosityHeartbeat?.lastEval, undefined);
  assert.equal(f.queued.length, 0);
  f.world.cfg.curiosityHeartbeatMode = 'active';
  delete f.host.pushDeferred;
  const sent = [];
  f.host.pushEvent = async e => { sent.push(e); return e; };
  await f.world.tick();
  assert.equal(sent.filter(e => e.type === 'life.curiosity' && e.source === 'life').length, 1);
  assert.equal(f.world.state.curiosityHeartbeat.deliveredToday, 0);
  assert.deepEqual(f.world.state.curiosityHeartbeat.topicCooldowns, {});
});
