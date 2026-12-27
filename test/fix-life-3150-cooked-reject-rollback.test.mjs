import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { writeHubAuthAtomic } from '../src/hub-client.ts';
import { applyCookRecipe, finishPendingCraft } from '../src/recipes.ts';
import { consumeCookedDish, normStallReturnItems } from '../src/farm.ts';
import { freshState, refundPendingStallPostReservation } from '../src/state.ts';

const NOW = new Date('2026-12-20T10:00:00+08:00');
const HUB_URL = 'https://hub.cooked-reject.test';

function makeHub(mode) {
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
  const dir = mkdtempSync(join(tmpdir(), 'life-315-cook-reject-'));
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

function prepareCookedDishes(state) {
  const prep = freshState(NOW);
  Object.assign(prep.money, { cash: 500, ownCash: 500, allowanceCash: 0 });
  prep.pantry = ['milk', 'egg'].map((itemId, i) => ({
    itemId, name: ['鲜牛奶', '鲜鸡蛋'][i], id: `i${i}`, qty: 1, origin: 'ranch', kind: 'egg', unitCost: 2,
    acquiredAt: NOW.toISOString(),
  }));
  const cooked = applyCookRecipe(prep, 'milk_egg_breakfast', 'store', NOW, { roll: 0.99 });
  assert.ok(cooked.ok, JSON.stringify(cooked));
  finishPendingCraft(prep, prep.activity.pendingCraft, new Date(+NOW + 900_000));
  state.cookedDishes = prep.cookedDishes;
}

test('熟食挂单被 Hub 拒单后完整回滚 energyGain 与 cookedAt 等原属性', async () => {
  const ctx = makeHub('reject');
  const { world, call, cleanup } = bootWorld();
  try {
    prepareCookedDishes(world.state);
    const before = structuredClone(world.state.cookedDishes[0]);
    assert.equal(before.energyGain, 4, '前置：菜谱应写入 energyGain');
    assert.equal(before.quality, 'exquisite');
    const r = await call('life_stall', { action: 'post', item: '热牛奶配水煮蛋', stock: 2, price: 25, use_pantry: false });
    assert.match(r.text, /拒单|未落单/);
    assert.equal(ctx.hub.posts.length, 1);
    assert.equal(ctx.hub.posts[0].meta?.sourceKind, 'cooked');
    assert.equal(world.state.cookedDishes.length, 1);
    const after = world.state.cookedDishes[0];
    assert.equal(after.name, before.name);
    assert.equal(after.recipeId, before.recipeId);
    assert.equal(after.qty, before.qty);
    assert.equal(after.unitCost, before.unitCost);
    assert.equal(after.foodGain, before.foodGain);
    assert.equal(after.funGain, before.funGain);
    assert.equal(after.energyGain, before.energyGain, 'energyGain 必须保留，食用不得按 0 处理');
    assert.equal(after.tier, before.tier);
    assert.equal(after.quality, before.quality);
    assert.equal(after.qualityLabel, before.qualityLabel);
    assert.equal(after.cookedAt, before.cookedAt, 'cookedAt 必须保持原值，不被当前时间覆盖');
    assert.equal(world.state.vitals.energy, 80);
    assert.equal(world.state.money.cash, 500);
    assert.equal(world.state.pendingStallPosts?.length ?? 0, 0);
  } finally {
    ctx.restore();
    cleanup();
  }
});

test('熟食挂单预留落盘失败仍原样恢复且零 POST', async () => {
  const ctx = makeHub('ok');
  const { world, call, cleanup } = bootWorld();
  try {
    prepareCookedDishes(world.state);
    const before = structuredClone(world.state.cookedDishes);
    const save = world.persistState;
    world.persistState = function (...args) {
      if (world.state.pendingStallPosts?.length) throw new Error('disk full');
      return save.apply(this, args);
    };
    const r = await call('life_stall', { action: 'post', item: '热牛奶配水煮蛋', stock: 2, price: 25, use_pantry: false });
    assert.match(r.text, /未发出任何挂摊请求/);
    assert.equal(ctx.hub.posts.length, 0, '落盘失败不得发出 POST');
    assert.deepEqual(world.state.cookedDishes, before, '库存与全部属性原样恢复');
    assert.equal(world.state.money.cash, 500);
    assert.equal(world.state.vitals.energy, 80);
    assert.equal(world.state.pendingStallPosts?.length ?? 0, 0);
  } finally {
    ctx.restore();
    cleanup();
  }
});

test('consumeCookedDish → 落盘校验 → 拒单退回保留全套成品菜附加字段', () => {
  const rich = {
    id: 'dish-rich-1',
    recipeId: 'milk_egg_breakfast',
    name: '热牛奶配水煮蛋',
    qty: 2,
    unitCost: 3,
    foodGain: 46,
    funGain: 10,
    energyGain: 4,
    cleanGain: 1.5,
    tier: 'simple',
    quality: 'exquisite',
    qualityLabel: '臻品',
    cookedAt: '2026-12-20T02:15:00.000Z',
    cuisineId: 'cantonese',
    customRecipe: true,
    skipMealBuff: true,
    fromShop: '街角小馆',
    makerName: '测试鱼',
    orderId: 'ord-1',
    source: 'cook',
    owner: 'https://hub.test|pet_a',
  };
  const dishes = [{ ...rich }];
  const used = consumeCookedDish(dishes, 2, '热牛奶配水煮蛋', { resellableOnly: true, strictMatch: true });
  assert.equal(used.consumed, 2);
  assert.equal(dishes.length, 0);
  const persisted = normStallReturnItems(JSON.parse(JSON.stringify(used.items)));
  assert.equal(persisted.length, 1);
  const pending = {
    itemName: rich.name, qty: 0,
    reservedCooked: persisted,
  };
  const state = freshState(NOW);
  const refund = refundPendingStallPostReservation(state, {
    itemName: pending.itemName, stock: 2, unitPrice: 25, reservedCash: 0,
    reservedPantry: [], reservedCooked: pending.reservedCooked, reservedWorkOutputs: [], reservedSpecialties: [],
    category: 'food',
  }, NOW);
  assert.equal(refund.returned, 2);
  assert.equal(state.cookedDishes.length, 1);
  const restored = state.cookedDishes[0];
  assert.equal(restored.qty, 2);
  assert.equal(restored.energyGain, 4);
  assert.equal(restored.cleanGain, 1.5);
  assert.equal(restored.cookedAt, rich.cookedAt);
  assert.equal(restored.cuisineId, 'cantonese');
  assert.equal(restored.customRecipe, true);
  assert.equal(restored.skipMealBuff, true);
  assert.equal(restored.fromShop, '街角小馆');
  assert.equal(restored.makerName, '测试鱼');
  assert.equal(restored.orderId, 'ord-1');
  assert.equal(restored.source, 'cook');
  assert.equal(restored.owner, rich.owner);
});
