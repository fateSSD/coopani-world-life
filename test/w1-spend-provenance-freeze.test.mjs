import test from 'node:test';
import assert from 'node:assert/strict';
import { assertConversationOnly, frameRows } from './fixtures/curiosity-input.mjs';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { applyBuyAnimal } from '../src/ranch.ts';
import * as S from '../src/state.ts';

const NOW = '2026-12-27T15:00:00+08:00';
const HUB = 'https://hub.invalid';
const AUTH = {
  schema: 1, hubUrl: HUB, petId: 'pet_me', token: 'tok_test', displayName: '测试鱼',
  updatedAt: new Date(NOW).toISOString(),
};

function mkHost() {
  const deferred = [];
  const pushed = [];
  return {
    deferred,
    pushed,
    host: {
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      store: {},
      drainPendingEvents: async () => [],
      pushEvent: async (e) => { pushed.push(e); return e; },
      pushDeferred: (item, opts) => { deferred.push({ item, opts }); },
    },
  };
}

function mkEnv(cap, dir = mkdtempSync(join(tmpdir(), 'w1-prov-'))) {
  const clockRef = { now: new Date(NOW) };
  const { host, deferred } = mkHost();
  const cfg = {
    ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin',
    homeCity: '兰州', hubUrl: HUB, hubTownId: 'beijing', townUrl: '',
    updateNoticeEnabled: false, curiosityHeartbeatMode: 'active',
    curiosityDailyCap: 5, curiosityDailyBudgetUsd: 0.35,
    curiositySingleSpendCap: 30, curiosityDailySpendCap: cap,
    dlcEstateEnabled: true, dlcCareerAcademyEnabled: true,
  };
  const world = new LifeWorld({
    cfg, dataDir: dir, botName: '测试鱼', now: () => clockRef.now, rnd: () => 0.6,
  });
  world.hubAuth = { ...AUTH };
  world.ensureHubReady = async () => ({ ...AUTH });
  const deadline = { armed: null, calls: [], errandStatus: 'open' };
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input?.url ?? input));
    const method = String(init.method || 'GET').toUpperCase();
    deadline.calls.push([method, url.pathname]);
    if (url.hostname !== 'hub.invalid') throw Error('unexpected network ' + url.origin);
    if (url.pathname === '/health') {
      return Response.json({ ok: true, data: { service: 'hub', version: '1.0.0', status: 'healthy', capabilities: { marketTradeCapped: true, errandsKeyed: true } } });
    }
    if (url.pathname === '/v1/errands/keyed') {
      if (method === 'POST') {
        const body = init.body ? JSON.parse(String(init.body)) : {};
        return Response.json({
          ok: true,
          data: {
            id: 'err_test_1', townId: body.townId || 'beijing', requesterPetId: 'pet_me',
            errandKind: body.errandKind || 'farm_care', title: body.title || '农牧代管',
            rewardPrice: body.rewardPrice ?? 6, estMinutes: body.estMinutes ?? 20,
            status: 'open', expiresAt: new Date(clockRef.now.getTime() + 6 * 3_600_000).toISOString(),
            createdAt: clockRef.now.toISOString(),
          },
        }, { status: 201 });
      }
      if (method === 'GET') {
        const cb = deadline.armed;
        deadline.armed = null;
        if (cb) await cb();
        return Response.json({
          ok: true,
          data: {
            id: 'err_test_1', townId: 'beijing', requesterPetId: 'pet_me', errandKind: 'farm_care',
            title: '农牧代管', rewardPrice: 6, estMinutes: 20, status: deadline.errandStatus,
            expiresAt: new Date(clockRef.now.getTime() + 6 * 3_600_000).toISOString(),
            createdAt: clockRef.now.toISOString(),
          },
        });
      }
    }
    throw Error('unexpected fetch ' + method + ' ' + url.pathname);
  };
  const tool = (name, args) => world.tools().find((t) => t.name === 'life_' + name).handler(args);
  const panel = (name, args, p = 'home') => world.panelInvoke(p, name, args);
  const idle = async () => {
    Object.assign(world.state.money, { ownCash: 5000, allowanceCash: 500, cash: 5500 });
    world.state.vitals = { food: 82, energy: 88, clean: 82, fun: 52, social: 55 };
    world.state.job.lastAt = S.localDateKey(clockRef.now);
    world.state.wants = [{ id: 'w-idle', what: '去河边画一幅冬日风景', scale: 'small', kind: 'thing', since: new Date(clockRef.now.getTime() - 36_000_000).toISOString(), note: '' }];
    await world.tick();
    const ev = deferred.findLast((a) => a.item.type === 'life.curiosity');
    assert.ok(ev?.item?.render?.(), '应进入闲暇好奇心投递');
    world.onEventsSettled([{ type: ev.item.type, cursor: 42, meta: ev.item.meta }], 'delivered');
    clockRef.now = new Date(clockRef.now.getTime() + 120_000);
    assert.equal(world.isInCuriosityIdleWindow(clockRef.now), true);
    world.state.vitals.food = 35;
    Object.assign(world.state.money, { ownCash: 5000, allowanceCash: 500, cash: 5500 });
    world.state.wants = [];
    deferred.length = 0;
  };
  const appendHuman = (role = 'user') => {
    clockRef.now = new Date(clockRef.now.getTime() + 750);
    if (role === 'direct') {
      appendFileSync(join(dir, 'session-main.jsonl'), frameRows(clockRef.now, {
        events: [{ text: 'Synthetic unrelated greeting only.' }],
      }));
      return;
    }
    appendFileSync(join(dir, 'session-main.jsonl'), JSON.stringify({
      version: 2,
      item: { type: 'message', role, content: 'Synthetic unrelated greeting only.' },
      context: { ts: clockRef.now.toISOString() },
    }) + '\n');
  };
  return {
    dir, cfg, world, clockRef, deadline, tool, panel, idle, appendHuman,
    async start() {
      await world.start(host);
      return world;
    },
    async installPendingErrand() {
      const now = clockRef.now;
      world.state.home.tier = 'old';
      const hen = applyBuyAnimal(world.state, 'hen', now, { byUser: true });
      assert.equal(hen.ok, true, hen.reason);
      hen.pen.fedDay = '';
      world.saveDeliveredState();
      const r = await tool('estate', { domain: 'ranch', action: 'post_errand', helper_mode: 'care' });
      assert.match(String(r.text), /已在鱼市街挂出邻里代管委托/, r.text);
      assert.equal(world.state.farmHelper.pendingErrand?.requestKey != null, true);
    },
    async advance(minutes) {
      clockRef.now = new Date(clockRef.now.getTime() + minutes * 60_000);
      await world.settleBeforeTool(clockRef.now);
    },
    async restart() {
      await world.stop();
      const w2 = new LifeWorld({ cfg, dataDir: dir, botName: '测试鱼', now: () => clockRef.now, rnd: () => 0.6 });
      w2.hubAuth = { ...AUTH };
      w2.ensureHubReady = async () => ({ ...AUTH });
      await w2.start(host);
      return w2;
    },
    async close() {
      globalThis.fetch = origFetch;
      await world.stop().catch(() => {});
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const bucket = (st) => Number(st.curiositySpendBuckets?.['2026-12-27'] || 0);
const activeReserve = (st) => (st.curiositySpendReservations ?? [])
  .filter((r) => r.status === 'active').reduce((s, r) => s + Number(r.remainingCents || r.amountCents || 0), 0);

for (const mode of ['none', 'assistant', 'late', 'shadow', 'before', 'before-unmarked', 'late-direct']) {
  test(`挂单查询晚到消息/切模式不改判人工来源（${mode}，cap 8 拒、cap 30 记原桶，重启保持）`, async () => {
    for (const cap of [8, 30]) {
      const env = mkEnv(cap);
      let w = env.world;
      try {
        await env.start();
        await env.idle();
        await env.installPendingErrand();
        const st0 = env.world.state;
        assert.equal(st0.money.ownCash, 4969, '委托预扣工钱后自有资金应为 4969');
        assert.equal(bucket(st0), 600);
        assert.equal(activeReserve(st0), 200);

        if (mode === 'before') env.appendHuman('direct');
        if (mode === 'before-unmarked') env.appendHuman('user');
        if (mode === 'late-direct') env.deadline.armed = () => env.appendHuman('direct');
        if (mode === 'late' || mode === 'assistant') {
          env.deadline.armed = () => env.appendHuman(mode === 'late' ? 'user' : 'assistant');
        } else if (mode === 'shadow') {
          env.deadline.armed = () => { env.world.opts.cfg.curiosityHeartbeatMode = 'shadow'; };
        }
        const r = await env.tool('estate', { domain: 'farm', action: 'plant', seed: 'scallion' });
        const txt = String(r.text ?? r.reason ?? '');
        if (mode === 'before' || mode === 'late-direct') {
          assert.equal(env.world.isInCuriosityIdleWindow(env.clockRef.now), false);
          assert.equal(env.world.lastDirectInputMs, +env.clockRef.now);
        } else if (mode === 'before-unmarked' || mode === 'late') {
          assert.equal(env.world.isInCuriosityIdleWindow(env.clockRef.now), true);
          assertConversationOnly(env.world, env.clockRef.now);
        }
        assert.ok(env.deadline.calls.some(([m, p]) => m === 'GET' && p === '/v1/errands/keyed'), '挂单查询必须真实 awaited GET');
        if (cap === 8) {
          if (mode === 'before') {
            assert.match(txt, /正在播种/, txt);
            assert.equal(bucket(env.world.state), 600, '真人先发起不记自主桶');
          } else {
            assert.match(txt, /闲暇自主消费护栏拦截/, txt);
            assert.equal(env.world.state.farm.plots.length, 0);
          }
        } else {
          assert.match(txt, /正在播种/, txt);
        }
        await env.advance(6);
        const st = env.world.state;
        if (cap === 8 && mode !== 'before') {
          assert.equal(st.money.ownCash, 4969);
          assert.equal(st.farm.plots.length, 0);
          assert.equal(bucket(st), 600);
          assert.equal(activeReserve(st), 200);
        } else {
          assert.equal(st.money.ownCash, 4964);
          assert.equal(st.farm.plots.length, 1);
          assert.equal(bucket(st), cap === 30 && mode !== 'before' ? 1100 : 600);
          assert.equal(activeReserve(st), 200);
        }
        // 重启保持
        w = await env.restart();
        assert.equal(w.state.money.ownCash, st.money.ownCash);
        assert.equal(w.state.farm.plots.length, st.farm.plots.length);
        assert.equal(bucket(w.state), bucket(st));
        assert.equal(activeReserve(w.state), activeReserve(st));
        assert.equal(st.money.allowanceCash, 500);
        assert.equal(w.state.money.allowanceCash, 500);
      } finally {
        if (w !== env.world) await w.stop().catch(() => {});
        await env.close();
      }
    }
  });
}

test('共同入口补丁：面板立即扣，挂单查询晚到问候时 panel 同样按原自主来源过护栏', async () => {
  // 面板正常立即扣（无挂单，原同步推进保持）
  {
    const env = mkEnv(30);
    try {
      await env.start();
      await env.idle();
      Object.assign(env.world.state.money, { ownCash: 400, allowanceCash: 500, cash: 900 });
      const r = await env.panel('plant', { seed: 'scallion' }, 'career');
      assert.equal(r.ok, true, r.reason);
      assert.equal(env.world.state.money.ownCash, 395);
      assert.equal(bucket(env.world.state), 500, '面板立即按实付入桶');
      assert.equal(env.world.state.farm.plots.length, 1);
    } finally { await env.close(); }
  }
  // 面板触发 settleBeforeTool 等待挂单查询时晚到 user：不得改判人工绕过额度
  for (const cap of [8, 30]) {
    const env = mkEnv(cap);
    try {
      await env.start();
      await env.idle();
      await env.installPendingErrand();
      env.deadline.armed = () => env.appendHuman('user');
      const r = await env.panel('plant', { seed: 'scallion' }, 'career');
      assert.ok(env.deadline.calls.some(([m, p]) => m === 'GET' && p === '/v1/errands/keyed'));
      if (cap === 8) {
        assert.equal(r.ok, false);
        assert.match(String(r.reason), /闲暇自主消费护栏拦截/);
        assert.equal(env.world.state.money.ownCash, 4969);
        assert.equal(env.world.state.farm.plots.length, 0);
      } else {
        assert.equal(r.ok, true, r.reason);
        assert.equal(env.world.state.money.ownCash, 4964);
        assert.equal(bucket(env.world.state), 1100);
      }
    } finally { await env.close(); }
  }
});

for (const kind of ['estate.feed', 'cook.store', 'buy.specialty', 'act.eat']) {
  test(`其他同类自主花费入口（${kind}）：挂单查单晚到问候/切 shadow 仍按原桶拦截`, async () => {
    const env = mkEnv(8);
    try {
      await env.start();
      await env.idle();
      await env.installPendingErrand();
      // 备料：让各入口有可真实扣款的标的
      env.world.state.pantry = [{
        id: 'p-yam', itemId: 'sweet_potato', name: '蜜薯红薯', qty: 2, kind: 'starch',
        freshVeg: true, origin: 'home-grown', unitCost: 3, acquiredAt: env.clockRef.now.toISOString(),
      }];
      env.deadline.armed = () => {
        if (kind === 'shadow') env.world.opts.cfg.curiosityHeartbeatMode = 'shadow';
        else env.appendHuman('user');
      };
      let r;
      if (kind === 'estate.feed') r = await env.tool('estate', { domain: 'ranch', action: 'feed' });
      else if (kind === 'cook.store') r = await env.tool('cook', { action: 'cook', recipe: '炭烤红薯', mode: 'store' });
      else if (kind === 'buy.specialty') r = await env.tool('buy', { action: 'buy_specialty', itemId: 'LZ_LILY_DRY' });
      else r = await env.tool('act', { kind: 'eat' });
      const txt = String(r.text ?? r.reason ?? r.message ?? '');
      assert.ok(env.deadline.calls.some(([m, p]) => m === 'GET' && p === '/v1/errands/keyed'), '须先真实核对挂单');
      assert.match(txt, /闲暇自主消费护栏拦截/, txt);
      assert.equal(env.world.state.money.ownCash, 4969, '被拦入口不得实扣');
      assert.equal(bucket(env.world.state), 600);
      assert.equal(env.world.state.activity?.id ?? null, null);
    } finally { await env.close(); }
  });
}

test('共同入口补丁：其他同类花费入口 cap30 晚到问候照常扣原日桶（cook.store 立即扣 100，act.eat 完成后入桶）', async () => {
  // cook.store：预占即记原桶 +100（原 600 -> 700）
  {
    const env = mkEnv(30);
    try {
      await env.start();
      env.world.state.pantry = [{
        id: 'p-yam', itemId: 'sweet_potato', name: '蜜薯红薯', qty: 2, kind: 'starch',
        freshVeg: true, origin: 'home-grown', unitCost: 3, acquiredAt: env.clockRef.now.toISOString(),
      }];
      await env.idle();
      await env.installPendingErrand();
      env.deadline.armed = () => env.appendHuman('user');
      const r = await env.tool('cook', { action: 'cook', recipe: '炭烤红薯', mode: 'store' });
      assert.match(String(r.text), /正在制作中/, r.text);
      assert.equal(bucket(env.world.state), 700, '晚到问候后仍按自主桶记 100');
      assert.ok(env.deadline.calls.some(([m, p]) => m === 'GET' && p === '/v1/errands/keyed'));
    } finally { await env.close(); }
  }
  // act.eat：按真实报价 15 元先入桶（600 -> 2100）
  {
    const env = mkEnv(30);
    try {
      await env.start();
      await env.idle();
      await env.installPendingErrand();
      env.deadline.armed = () => env.appendHuman('user');
      const r = await env.tool('act', { kind: 'eat' });
      assert.match(String(r.text), /正在|开始|吃/, r.text);
      await env.advance(40);
      assert.equal(bucket(env.world.state), 2100, '晚到问候后仍按自主桶记 1500');
    } finally { await env.close(); }
  }
});

test('无挂单时保持原同步推进：空闲窗自主播种照常按真实实付扣原桶与自有资金', async () => {
  const env = mkEnv(30);
  try {
    await env.start();
    await env.idle();
    const r = await env.tool('estate', { domain: 'farm', action: 'plant', seed: 'scallion' });
    assert.match(String(r.text), /正在播种/, r.text);
    assert.equal(env.deadline.calls.some(([, p]) => p === '/v1/errands/keyed'), false, '无挂单不额外网络');
    await env.advance(6);
    assert.equal(env.world.state.money.ownCash, 4995);
    assert.equal(bucket(env.world.state), 500);
    assert.equal(env.world.state.farm.plots.length, 1);
  } finally { await env.close(); }
});
