import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS, LifeWorld } from '../src/index.ts';
import { frameRows } from './fixtures/curiosity-input.mjs';

const T = +new Date(2026, 11, 29, 11);
const iso = ms => new Date(ms).toISOString();

async function setup(t, format) {
  const dir = mkdtempSync(join(tmpdir(), 'life-direct-'));
  const file = join(dir, 'session-main.jsonl');
  let time = T;
  let cursor = 0;
  const now = () => new Date(time);
  const cfg = { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', updateNoticeEnabled: false, curiosityHeartbeatMode: 'active' };
  const opts = { cfg, now, dataDir: dir, botName: '测试鱼' };
  let w = new LifeWorld(opts);
  const queued = [];
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, store: {},
    pushEvent: async e => e, pushDeferred(item) { if (item.type === 'life.curiosity') queued.push(item); },
  };
  t.after(async () => { await w.stop(); rmSync(dir, { recursive: true, force: true }); });
  await w.start(host);
  w.state.vitals = { food: 82, energy: 85, clean: 80, fun: 52, social: 55 };
  w.state.job.lastAt = '2026-12-29';
  w.state.wants = [{ id: 'w', what: '去河边拍照', scale: 'small', kind: 'thing', since: iso(T - 36_000_000) }];
  Object.assign(w.state.money, { ownCash: 0, allowanceCash: 200, cash: 200 });
  time = T + 200;
  await w.tick();
  time = T + 600;
  const item = queued[0];
  assert.ok(item.render()?.text);
  return {
    get world() { return w; },
    set(ms) { time = T + ms; },
    write(events) {
      appendFileSync(file, frameRows(time, { format, events: events.map(e => ({ ...e, cursor: ++cursor })) }));
      utimesSync(file, now(), now());
    },
    settle() {
      w.onEventsSettled([{ type: item.type, source: 'life', cursor, meta: item.meta }], 'delivered');
      assert.equal(w.state.curiosityHeartbeat.deliveredToday, 1);
    },
    async reload(mode) {
      if (mode === 'restart') {
        await w.stop();
        w = new LifeWorld(opts);
        await w.start(host);
      } else if (mode === 'reset') {
        writeFileSync(file + '.next', readFileSync(file));
        renameSync(file + '.next', file);
      }
    },
  };
}

for (const format of ['tool', 'user']) {
  for (const kind of ['旧帧补投', '旧帧与新真人', '同批先到的真人', '旧帧与客厅发言', '旧帧与第三方']) {
    test(`${format} · ${kind}按直接事件自身时点裁定，结算后核对零花钱`, async t => {
      const f = await setup(t, format);
      const fresh = kind === '旧帧与新真人' || kind === '同批先到的真人';
      const events = kind === '同批先到的真人' ? [] : [{ ts: iso(T - 86400000) }];
      if (fresh) events.push({ ts: iso(T + 100) });
      if (kind === '旧帧与客厅发言') events.push({ source: 'duo', type: 'duo.human_say' });
      if (kind === '旧帧与第三方') events.push({ source: 'music', type: 'desktop-pet.message' });
      f.write([...events, { source: 'life', type: 'life.curiosity' }]);
      f.settle();
      const w = f.world;
      assert.equal(w.lastHumanSessionMs, T + 600);
      assert.equal(w.lastCuriosityEventMs, 0);
      assert.equal(w.state.curiosityHeartbeat.lastHumanAtMs, fresh ? T + 600 : undefined);
      f.set(3000);
      const r = await w.tools().find(t => t.name === 'life_act').handler({ kind: 'feast' });
      assert.equal(r.text.includes('闲暇自主消费护栏拦截'), !fresh);
      assert.equal(w.state.activity?.id, fresh ? 'feast' : undefined);
      w.onRunPhase({ state: 'idle' });
      f.set(61 * 60000);
      await w.tick();
      assert.equal(w.state.money.allowanceCash, fresh ? 160 : 200);
      assert.deepEqual(w.state.curiositySpendReservations ?? [], []);
      assert.deepEqual(w.state.curiositySpendBuckets ?? {}, {});
      assert.ok(!w.state.activity);
    });
  }

  for (const mode of ['append', 'reset', 'restart']) {
    test(`${format} · ${mode} 延迟轮询仍以回合内首条接管为准，后一句不抹去先发授权`, async t => {
      const f = await setup(t, format);
      f.write([{ source: 'life', type: 'life.curiosity' }]);
      f.settle();
      f.set(1000); f.write([{}]);
      f.set(2500); f.write([{}]);
      f.set(3000); await f.reload(mode);
      const w = f.world;
      const auth = ms => w.authorizeAutonomousSpend(10, T + ms, 'coop_preauth:gift_roommate', 'op-' + ms);
      assert.equal(auth(900).code, 'COOP_UNTRUSTED_SOURCE', '先发自主票不因接管改成人工');
      assert.deepEqual(auth(2000), { ok: true, idle: false }, '两次直接输入之间的请求已属人工');
      assert.equal(w.state.curiosityHeartbeat.idleTurnEndedAtMs, T + 1000);
      assert.equal(w.lastDirectInputMs, T + 2500);
      assert.equal(w.curiosityInteractionMs(), T + 2500);
      assert.deepEqual(w.state.curiositySpendReservations ?? [], []);
      assert.equal(w.state.money.allowanceCash, 200);
    });
  }
}
