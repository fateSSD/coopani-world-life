import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { writeHubAuthAtomic } from '../src/hub-client.ts';

const NOW = new Date('2026-12-20T10:00:00+08:00');
const HUB_URL = 'https://hub.bound-identity.test';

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

function bootWorld(withHub = true) {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-bound-'));
  if (withHub) {
    writeHubAuthAtomic(dir, {
      schema: 1, hubUrl: HUB_URL, petId: 'pet_test', token: 'tok_test',
      displayName: '测试鱼', updatedAt: NOW.toISOString(),
    });
  }
  const world = new LifeWorld({
    cfg: withHub
      ? { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', hubUrl: HUB_URL, hubTownId: 'beijing' }
      : { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', townUrl: '' },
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

const cooked = (id, qty, nonResellable = false, quality = 'common') => ({
  id, recipeId: 'milk_egg_breakfast', name: '热牛奶配水煮蛋', qty, quality, nonResellable,
  qualityLabel: quality === 'common' ? '普通' : quality === 'fine' ? '精品' : '良品',
  unitCost: 4, foodGain: 34, funGain: 7, tier: 'simple', cookedAt: '2026-12-19T01:00:00Z', energyGain: 4,
});
const boundPantry = (overrides = {}) => ({
  id: 'p-bound', qty: 1, itemId: 'milk_egg_breakfast', name: '热牛奶配水煮蛋', kind: 'snack',
  origin: 'town-buy', nonResellable: true, unitCost: 5, acquiredAt: NOW.toISOString(), ...overrides,
});

test('可售同名熟食不被绑定储物篮/绑定熟食阻断：全名、部分名、use_pantry=false 均扣可售菜', async () => {
  for (const run of [
    { item: '热牛奶配水煮蛋', use_pantry: false },
    { item: '热牛奶配水煮蛋', use_pantry: true },
    { item: '热牛奶', use_pantry: false },
  ]) {
    const ctx = makeHub('ok');
    const { world, call, cleanup } = bootWorld();
    try {
      world.state.pantry = [boundPantry()];
      world.state.cookedDishes = [cooked('bound-dish', 2, true, 'good'), cooked('sellable', 2, false, 'common')];
      const r = await call('life_stall', { action: 'post', item: run.item, stock: 2, price: 25, use_pantry: run.use_pantry });
      assert.equal(/挂上鱼市街|拒绝|歧义|已绑定/.test(r.text), true, r.text);
      assert.match(r.text, /摊子挂上鱼市街了/, `${JSON.stringify(run)} 应正常挂单：${r.text}`);
      assert.equal(ctx.hub.posts.length, 1);
      assert.equal(ctx.hub.posts[0].meta?.sourceKind, 'cooked');
      assert.equal(ctx.hub.posts[0].meta?.quality, 'common');
      assert.equal(ctx.hub.posts[0].meta?.sourceQuality, 'common');
      assert.equal(world.state.pantry.length, 1);
      assert.equal(world.state.pantry[0].id, 'p-bound');
      assert.equal(world.state.pantry[0].qty, 1, '绑定储物篮绝不可被扣');
      const dishes = world.state.cookedDishes.map((d) => [d.id, d.qty, Boolean(d.nonResellable)]);
      assert.deepEqual(dishes, [['bound-dish', 2, true]], '只扣可售成品菜，绑定成品菜原样保留');
    } finally {
      ctx.restore();
      cleanup();
    }
  }
});

test('同名可售储物篮不被绑定储物篮连坐（含显式 food 分类）', async () => {
  const { world, call, cleanup } = bootWorld(false);
  try {
    const pan = (id, qty, quality, nonResellable = false) => ({
      id, qty, quality, name: '街坊桂花糕', itemId: 'osmanthus_cake', kind: 'snack',
      origin: nonResellable ? 'town-buy' : 'home-grown', nonResellable,
      unitCost: 3, acquiredAt: NOW.toISOString(),
    });
    world.state.pantry = [pan('bound', 1, 'common', true), pan('a', 1, 'common'), pan('b', 4, 'good')];
    const r = await call('life_stall', { action: 'post', item: '街坊桂花糕', price: 12, stock: 3, category: 'food', use_pantry: true });
    assert.match(r.text, /直接卖出|摊子挂上鱼市街了/, r.text);
    const left = world.state.pantry.map((p) => [p.id, p.qty]);
    assert.deepEqual(left, [['bound', 1], ['a', 1], ['b', 1]], '只扣可售同名批，绑定批不动');
  } finally {
    cleanup();
  }
});

test('仅绑定库存（储物篮/成品菜/跨来源同名/别名）绝对不可卖且零扣零 POST', async () => {
  const cases = [
    {
      label: '仅绑定储物篮（全名 use_pantry=false）',
      setup: (s) => { s.pantry = [boundPantry()]; },
      args: { action: 'post', item: '热牛奶配水煮蛋', stock: 1, price: 25, use_pantry: false },
      pantryExpected: [['p-bound', 1]],
      cookedExpected: [],
    },
    {
      label: '仅绑定储物篮（部分名）',
      setup: (s) => { s.pantry = [boundPantry()]; },
      args: { action: 'post', item: '热牛奶', stock: 1, price: 25, use_pantry: true },
      pantryExpected: [['p-bound', 1]],
      cookedExpected: [],
    },
    {
      label: '仅绑定成品菜',
      setup: (s) => { s.cookedDishes = [cooked('bound-dish', 2, true)]; },
      args: { action: 'post', item: '热牛奶配水煮蛋', stock: 2, price: 25, use_pantry: false },
      pantryExpected: [],
      cookedExpected: [['bound-dish', 2]],
    },
    {
      label: '绑定储物篮+绑定成品菜同名同时存在',
      setup: (s) => {
        s.pantry = [boundPantry()];
        s.cookedDishes = [cooked('bound-dish', 2, true)];
      },
      args: { action: 'post', item: '热牛奶配水煮蛋', stock: 2, price: 25, use_pantry: false },
      pantryExpected: [['p-bound', 1]],
      cookedExpected: [['bound-dish', 2]],
    },
    {
      label: '绑定储物篮别名（油菜）按规范名（鲜嫩小青菜）查询',
      setup: (s) => {
        s.pantry = [{
          id: 'p-rape', qty: 2, itemId: 'bokchoy', name: '油菜', kind: 'veg',
          origin: 'town-buy', nonResellable: true, unitCost: 4, acquiredAt: NOW.toISOString(),
        }];
      },
      args: { action: 'post', item: '鲜嫩小青菜', stock: 2, price: 8, category: 'produce', use_pantry: true },
      pantryExpected: [['p-rape', 2]],
      cookedExpected: [],
    },
  ];
  for (const c of cases) {
    const { world, call, cleanup } = bootWorld(false);
    try {
      c.setup(world.state);
      const r = await call('life_stall', c.args);
      assert.match(r.text, /已绑定|仅限自用|不可二次转卖/, `${c.label} 应明确拒卖：${r.text}`);
      assert.deepEqual(world.state.pantry.map((p) => [p.id, p.qty]), c.pantryExpected, `${c.label} 储物篮零扣`);
      assert.deepEqual(world.state.cookedDishes.map((d) => [d.id, d.qty]), c.cookedExpected, `${c.label} 成品菜零扣`);
      assert.equal(world.state.money.cash, 500);
      assert.equal(world.state.vitals.energy, 80);
      assert.equal(world.state.stallRecords.length, 0, `${c.label} 不得写摊位记录`);
    } finally {
      cleanup();
    }
  }
});
