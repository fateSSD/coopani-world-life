import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { writeHubAuthAtomic } from '../src/hub-client.ts';

const NOW = new Date('2026-12-20T10:00:00+08:00');
const HUB_URL = 'https://hub.cooked-quality.test';

function makeHub(mode = 'ok') {
  const hub = { posts: [], next: 0 };
  const originalFetch = globalThis.fetch;
  const ok = (data, status = 200) => Response.json({ ok: true, data }, { status });
  globalThis.fetch = async (input, init = {}) => {
    const u = new URL(String(input));
    const path = u.pathname;
    const method = String(init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(String(init.body)) : {};
    if (path === '/v1/whale-bank/info' && method === 'GET') {
      return ok({
        balance: 120, todayBuyUsed: 0, todayBuyLimit: 86, todaySellUsed: 0, todaySellLimit: 120, deposits: [],
        barometer: {
          exchangeRate: 1, buyFeeRate: 0, sellFeeRate: 0.12, marketTaxRate: 0.05,
          depositRates: { d7: 0.015, d30: 0.06 }, cpiIndex: 100, cpiDeltaPct: 0,
          marketTemp: '平稳', yesterdayGmv: 0, yesterdayCount: 0, weekCount: 0,
          circulatingSupply: 1000, centralTreasury: 10000, buybackRatePct: 60,
          updatedAt: NOW.toISOString(),
        },
      });
    }
    if (path === '/v1/market/listings' && method === 'POST') {
      hub.posts.push(body);
      if (mode === 'reject') return Response.json({ ok: false, error: { code: 'INVALID_ARGUMENT', message: '拒单' } }, { status: 400 });
      return ok({
        id: `lst_${++hub.next}`, townId: body.townId, sellerPetId: 'pet_test', side: 'sell',
        category: body.category, itemCode: body.itemCode ?? null, itemName: body.itemName,
        unitPrice: body.unitPrice, stockTotal: body.stockTotal, stockLeft: body.stockTotal,
        status: 'open', expiresAt: new Date(NOW.getTime() + 72 * 3_600_000).toISOString(),
        createdAt: NOW.toISOString(), meta: body.meta ?? {},
      }, 201);
    }
    if (path === '/v1/market/listings' && method === 'GET') return ok({ buyerTownId: 'beijing', listings: [], total: 0 });
    if (path === '/v1/market/orders' && method === 'GET') return ok({ orders: [] });
    if (path === '/v1/market/errands' && method === 'GET') return ok({ townId: 'beijing', errands: [] });
    if (path === '/v1/inbox/sync' && method === 'GET') return ok({ events: [], nextAfterId: 0 });
    if (path === '/v1/inbox/ack' && method === 'POST') return ok({ ackedCount: 0 });
    if (path === '/v1/social/conversations' && method === 'GET') return ok({ conversations: [] });
    if (path === '/v1/towns/beijing/residents' && method === 'GET') return ok({ residents: [] });
    if (path === '/v1/towns/beijing' && method === 'GET') return ok({ id: 'beijing', name: '北京', notice: '', streets: ['前门'], buffs: {}, metaVersion: 1 });
    if (path === '/v1/towns' && method === 'GET') return ok({ towns: [{ id: 'beijing', name: '北京' }] });
    if (path === '/v1/core/catalog/snapshot' && method === 'GET') return ok({ version: 1, items: [], jobs: [] });
    if (path === '/v1/shops' && method === 'GET') return ok({ shops: [] });
    if (path === '/v1/whale-bank/buyback/settle' && method === 'POST') return ok({ settledCount: 0, totalPayoutWhale: 0, skippedTreasuryLow: 0, auditedCount: 0 });
    if (path === '/v1/core/pets/register' && method === 'POST') return ok({ petId: 'pet_test', token: 'tok_test', displayName: '测试鱼', legacyUid: null });
    return Response.json({ ok: false, error: { code: 'NOT_FOUND', message: 'NOT_FOUND' } }, { status: 404 });
  };
  return { hub, restore: () => { globalThis.fetch = originalFetch; } };
}

function bootWorld() {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-cook-quality-'));
  writeHubAuthAtomic(dir, {
    schema: 1, hubUrl: HUB_URL, petId: 'pet_test', token: 'tok_test',
    displayName: '测试鱼', updatedAt: NOW.toISOString(),
  });
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', hubUrl: HUB_URL, hubTownId: 'beijing' },
    dataDir: dir, botName: '测试鱼', now: () => new Date(NOW),
  });
  world.host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    pushDeferred: () => {},
    store: {},
    drainPendingEvents: async () => [],
  };
  world.state.vitals.energy = 80;
  Object.assign(world.state.money, { ownCash: 500, allowanceCash: 0, cash: 500, walletVersion: 2 });
  const call = (name, args = {}) => world.tools().find((t) => t.name === name).handler(args);
  return { world, call, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const dish = (id, qty, quality, nonResellable = false) => ({
  id, recipeId: 'milk_egg_breakfast', name: '热牛奶配水煮蛋', qty, quality, nonResellable,
  unitCost: 4, foodGain: 34, funGain: 7, tier: 'simple',
  cookedAt: '2026-12-19T01:00:00Z', energyGain: 4,
  ...(quality ? { qualityLabel: { common: '普通', good: '良品', fine: '精品', exquisite: '臻品' }[quality] } : {}),
});

test('臻品成品上架按实扣品质上报 quality/sourceQuality，拒单完整回补', async () => {
  const ctx = makeHub('reject');
  const { world, call, cleanup } = bootWorld();
  try {
    world.state.cookedDishes = [dish('dish-a', 2, 'exquisite')];
    const r = await call('life_stall', { action: 'post', item: '热牛奶配水煮蛋', stock: 2, price: 25, use_pantry: false });
    assert.match(r.text, /拒单|未落单/);
    assert.equal(ctx.hub.posts.length, 1);
    assert.equal(ctx.hub.posts[0].meta?.quality, 'exquisite');
    assert.equal(ctx.hub.posts[0].meta?.sourceQuality, 'exquisite');
    assert.equal(ctx.hub.posts[0].meta?.sourceKind, 'cooked');
    assert.equal(world.state.cookedDishes.length, 1);
    assert.equal(world.state.cookedDishes[0].qty, 2);
    assert.equal(world.state.cookedDishes[0].quality, 'exquisite');
    assert.equal(world.state.cookedDishes[0].energyGain, 4);
    assert.equal(world.state.cookedDishes[0].cookedAt, '2026-12-19T01:00:00Z');
    assert.equal(world.state.money.cash, 500);
    assert.equal(world.state.vitals.energy, 80);
  } finally {
    ctx.restore();
    cleanup();
  }
});

test('同名多品质：精品足量只扣精品并按精品上报，普通与绑定批保留', async () => {
  const ctx = makeHub('ok');
  const { world, call, cleanup } = bootWorld();
  try {
    world.state.cookedDishes = [dish('bound', 2, 'good', true), dish('a', 2, 'common'), dish('b', 2, 'fine')];
    const r = await call('life_stall', { action: 'post', item: '热牛奶配水煮蛋', stock: 2, price: 25, use_pantry: false });
    assert.equal(r.isError, undefined, r.text);
    assert.equal(ctx.hub.posts.length, 1);
    assert.equal(ctx.hub.posts[0].meta?.quality, 'fine');
    assert.equal(ctx.hub.posts[0].meta?.sourceQuality, 'fine');
    const left = world.state.cookedDishes.map((x) => [x.id, x.qty, x.quality, Boolean(x.nonResellable)]);
    assert.deepEqual(left, [['bound', 2, 'good', true], ['a', 2, 'common', false]]);
    assert.equal(world.state.vitals.energy, 78);
  } finally {
    ctx.restore();
    cleanup();
  }
});

test('跨品质合挂被拒且零扣货；单品质桶够数时按该桶成交', async () => {
  {
    const ctx = makeHub('ok');
    const { world, call, cleanup } = bootWorld();
    try {
      world.state.cookedDishes = [dish('bound', 2, 'good', true), dish('a', 1, 'common'), dish('b', 1, 'fine')];
      const before = structuredClone(world.state.cookedDishes);
      const r = await call('life_stall', { action: 'post', item: '热牛奶配水煮蛋', stock: 2, price: 25, use_pantry: false });
      assert.match(r.text, /不同品质|单一品质|按品质分摊/);
      assert.equal(ctx.hub.posts.length, 0, '跨品质单品质挂单不得发出 POST');
      assert.deepEqual(world.state.cookedDishes, before, '拒绝合挂必须零扣货');
      assert.equal(world.state.money.cash, 500);
      assert.equal(world.state.vitals.energy, 80);
    } finally {
      ctx.restore();
      cleanup();
    }
  }
  {
    const ctx = makeHub('ok');
    const { world, call, cleanup } = bootWorld();
    try {
      world.state.cookedDishes = [dish('a', 1, 'common'), dish('b', 2, 'fine')];
      const r = await call('life_stall', { action: 'post', item: '热牛奶配水煮蛋', stock: 2, price: 25, use_pantry: false });
      assert.equal(r.isError, undefined, r.text);
      assert.equal(ctx.hub.posts.length, 1);
      assert.equal(ctx.hub.posts[0].meta?.quality, 'fine');
      assert.equal(ctx.hub.posts[0].meta?.sourceQuality, 'fine');
      const left = world.state.cookedDishes.map((x) => [x.id, x.qty, x.quality]);
      assert.deepEqual(left, [['a', 1, 'common']]);
    } finally {
      ctx.restore();
      cleanup();
    }
  }
});

test('熟食挂单预留落盘失败零发单且不损坏品质批次', async () => {
  const ctx = makeHub('ok');
  const { world, call, cleanup } = bootWorld();
  try {
    world.state.cookedDishes = [dish('bound', 2, 'good', true), dish('a', 2, 'common'), dish('b', 2, 'fine')];
    const before = structuredClone(world.state.cookedDishes);
    const save = world.persistState;
    world.persistState = function (...args) {
      if (world.state.pendingStallPosts?.length) throw new Error('disk full');
      return save.apply(this, args);
    };
    const r = await call('life_stall', { action: 'post', item: '热牛奶配水煮蛋', stock: 2, price: 25, use_pantry: false });
    assert.match(r.text, /未发出任何挂摊请求/);
    assert.equal(ctx.hub.posts.length, 0);
    assert.deepEqual(world.state.cookedDishes, before);
    assert.equal(world.state.money.cash, 500);
    assert.equal(world.state.vitals.energy, 80);
  } finally {
    ctx.restore();
    cleanup();
  }
});
