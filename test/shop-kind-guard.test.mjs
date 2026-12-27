import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { syncDlcEstateToggle, FISH_SHOP_TYPES, WORKBENCH_RECIPES } from '../src/state.ts';
import { readLedgerV2, readWhaleLedger } from '../src/ledger.ts';

const now = new Date('2026-12-24T12:00:00+08:00');
const hubUrl = 'http://127.0.0.1:17819';
const shopId = 'shop_237';
const names = { drink: '肉桂焙香燕麦暖拿铁', main_meal: '咸蛋黄流沙拌面', produce: '甜霜番茄', craft: '手工纸花', lounge_ticket: '夜航微醺座' };
const matrix = {
  agro_shop: ['produce'],
  drink_shop: ['drink'],
  restaurant: ['main_meal', 'drink'],
  craft_studio: ['craft'],
  jazz_livehouse: ['lounge_ticket', 'drink'],
  cozy_bar: ['lounge_ticket', 'drink', 'main_meal'],
};
const good = data => Response.json({ ok: true, data });
const fail = (code, status = 409) => Response.json({ ok: false, error: { code, message: 'conflict' } }, { status });

function stockedDrink(stock = 5) {
  return {
    id: 'shelf', shopId, itemKind: 'drink', itemName: names.drink, quality: 'good', unitPrice: 23, stock,
    buffSlot: 'aroma_drink', portable: true,
    meta: { fromWorkOutput: true, jobId: 'drink_237', sourceName: '原批冷泡茶', sourceValue: 7, domain: 'cooking', jobName: '茶饮' },
  };
}

function setup(t, shopType = 'agro_shop', items = []) {
  const dir = mkdtempSync(join(tmpdir(), 'life-shop-kind-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const shop = { id: shopId, ownerPetId: 'me', name: '招牌叫餐厅', shopType, shopTypeName: '餐厅', items,
    status: 'open', townId: 'beijing', sizeTier: 'small', maxSlots: 6, starRating: 3 };
  const config = { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', hubUrl, hubTownId: 'beijing',
    dlcEstateEnabled: true, updateNoticeEnabled: false };
  const env = {
    dir, shop, requests: [], flags: {},
    reload() {
      const w = new LifeWorld({ dataDir: dir, botName: '合成店主', cfg: config, now: () => new Date(now) });
      w.hubAuth = { schema: 1, hubUrl, petId: 'me', token: 'stub', displayName: '合成店主', updatedAt: now.toISOString() };
      w.ensureHubReady = async () => w.hubAuth;
      syncDlcEstateToggle(w.state, true, now);
      env.w = w;
      w.bankInfo = { balance: 100, barometer: { exchangeRateBps: 10000, buyFeeBps: 0, sellFeeBps: 1000,
        marketTaxBps: 300, buybackRateBps: 8000, depositRates: { d7: 0.01, d30: 0.05 } } };
      return w;
    },
    tool(args) { return env.w.tools().find(x => x.name === 'life_stall').handler({ action: 'shop', shop: args }); },
    panel(method, args = {}) { return env.w.panelInvoke('career', method, [args]); },
    post(p) { return env.panel('upsertShopItem', { shopId, ...p }); },
    change(p = {}) { return env.panel('changeShopType', { shopId, shopType: 'agro_shop', ...p }); },
    assets() {
      const { money, vitals, pantry, cookedDishes, workOutputs, whale } = env.w.state;
      return structuredClone({ money, energy: vitals.energy, pantry, cookedDishes, workOutputs, balance: env.w.bankInfo.balance,
        restock: whale?.shopRestock, remove: whale?.shopRemove, remodel: whale?.shopRemodel,
        cashLog: readLedgerV2(dir), whaleLog: readWhaleLedger(dir) });
    },
  };
  const w = env.reload();
  w.state.dlcEstate.shop = { ...shop, shopId, shopType: 'restaurant', hubUrl };
  w.state.money.ownCash = w.state.money.cash = 5000;
  w.state.money.allowanceCash = 0;
  w.state.vitals.energy = 100;
  w.state.home.tier = 'new';
  w.state.pantry = [];
  w.state.workOutputs = [];
  w.state.cookedDishes = [];
  t.mock.method(globalThis, 'fetch', async (input, init = {}) => {
    const url = new URL(String(input));
    const path = url.pathname;
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    const key = new Headers(init.headers).get('Idempotency-Key');
    if (path === '/v1/shops' && method === 'GET') {
      if (env.flags.offline) throw Error('offline');
      return good({ shops: env.shops ?? [shop], towns: [] });
    }
    if (path === '/v1/shops/gigs') return good({ gigs: [] });
    if (!path.startsWith('/v1/shops/')) return good({});
    const call = { path, method, body, key };
    env.requests.push(call);
    if (env.handle) return env.handle(call);
    if (method === 'POST' && path.endsWith('/items')) {
      return good({ ...body, id: body.itemId ?? 'new', shopId, returnedStock: 0 });
    }
    return fail('UNEXPECTED');
  });
  return env;
}

function seed(w, qty = 2) {
  const stamp = now.toISOString();
  w.state.pantry = [{ id: 'tomato', itemId: 'tomato', kind: 'veg', origin: 'home-grown', name: names.produce,
    qty, unitCost: 3, acquiredAt: stamp, freshVeg: true, quality: 'fine', qualityLabel: '精品' }];
  w.state.workOutputs = [{ id: 'paper', jobId: 'craft_paper', jobName: '工艺', name: names.craft, domain: 'craft',
    quality: 'good', qualityLabel: '良品', count: qty, value: 9, makerName: '合成店主', createdAt: stamp }];
}
function meals(w, qty = 2) {
  const wb = WORKBENCH_RECIPES.find(x => x.name === names.drink);
  w.state.workOutputs = [{ id: 'latte', jobId: wb.id, jobName: wb.stationLabel, name: wb.name, domain: 'cooking',
    count: qty, quality: 'good', qualityLabel: '良品', value: 14, createdAt: now.toISOString() }];
  w.state.cookedDishes = [{ id: 'noodle', recipeId: 'noodle', name: names.main_meal, qty, tier: 'simple',
    unitCost: 8, foodGain: 30, funGain: 10, quality: 'good', qualityLabel: '良品', cookedAt: now.toISOString() }];
}

for (const [type, allowed] of Object.entries(matrix)) {
  test('六店五类 · 工具与面板按真实业态准入 · ' + type, async t => {
    const e = setup(t, type);
    assert.deepEqual(FISH_SHOP_TYPES[type].supportedItemKinds, allowed);
    for (const [kind, name] of Object.entries(names)) {
      for (const via of ['tool', 'panel']) {
        seed(e.w);
        const before = e.assets();
        const posts = e.requests.length;
        const r = via === 'tool'
          ? await e.tool({ op: 'item', shop_id: shopId, item_kind: kind, item_name: name, stock: 1, price: 18 })
          : await e.post({ itemName: name, itemKind: kind, stock: 1, unitPrice: 18 });
        const label = [type, kind, via, r.text ?? r.message ?? r.reason].join(' ');
        if (!allowed.includes(kind)) {
          assert.match(r.text ?? r.reason, /只可上架/, label);
          assert.equal(e.requests.length, posts);
          assert.deepEqual(e.assets(), before, label);
          continue;
        }
        assert.match(r.text ?? r.message, /摆进/, label);
        assert.equal(e.requests.length, posts + 1, label);
        assert.equal(e.requests.at(-1).body.itemKind, kind);
        if (kind === 'produce') assert.equal(e.w.state.pantry[0].qty, 1);
        else if (kind === 'craft') assert.equal(e.w.state.workOutputs[0].count, 1);
        else {
          assert.ok(e.w.state.money.ownCash < before.money.ownCash);
          assert.ok(e.w.state.vitals.energy < before.energy);
          assert.equal(readLedgerV2(e.dir).length, before.cashLog.length + 1);
        }
      }
    }
    seed(e.w);
    const fallback = await e.post({ itemName: names[allowed[0]], stock: 1 });
    assert.equal(fallback.ok, true, fallback.reason);
    assert.equal(e.requests.at(-1).body.itemKind, allowed[0]);
  });
}

test('显式非法品类、查不到原店、陌生服或缺失业态均不能按默认项新增', async t => {
  const e = setup(t, 'restaurant');
  const before = e.assets();
  for (const kind of ['', ' ', null, 0, {}, 'constructor', 'food', 'monster']) {
    assert.equal((await e.post({ itemName: '测试菜', itemKind: kind })).ok, false);
    assert.match((await e.tool({ op: 'item', item_name: '测试菜', item_kind: kind })).text, /无效/);
  }
  assert.equal((await e.post({ itemName: '测试菜', itemKind: 'drink', item_kind: 'produce' })).ok, false);
  for (const shops of [[], [{ ...e.shop, id: 'other' }], [{ ...e.shop, ownerPetId: 'other' }],
    [e.shop, e.shop], [{ ...e.shop, items: null }], [{ ...e.shop, shopType: '餐厅' }], [{ ...e.shop, shopType: undefined }]]) {
    e.shops = shops;
    assert.equal((await e.post({ itemName: '测试菜', itemKind: 'main_meal', shopType: 'restaurant' })).ok, false);
  }
  e.flags.offline = true;
  assert.equal((await e.post({ itemName: '测试菜' })).ok, false);
  assert.deepEqual(e.assets(), before);
  assert.equal(e.requests.length, 0);
});

test('明确 409 退回本次备料、精力、累计开销及现货原批次，账本无新增', async t => {
  const e = setup(t);
  e.handle = () => fail('SHOP_ITEM_KIND_UNSUPPORTED');
  for (const kind of ['produce', 'craft', 'main_meal', 'drink', 'lounge_ticket']) {
    e.shop.shopType = Object.keys(matrix).find(type => matrix[type].includes(kind));
    for (const sourceMode of (['drink', 'main_meal'].includes(kind) ? ['recipe', 'inventory'] : [undefined])) {
      seed(e.w);
      if (sourceMode === 'inventory') meals(e.w);
      const before = e.assets();
      const r = await e.post({ itemName: names[kind], itemKind: kind, sourceMode, stock: 2, unitPrice: 31 });
      assert.equal(r.ok, false);
      assert.match(r.reason, /总服确认.*退回/);
      assert.deepEqual(e.assets(), before, kind + ' ' + sourceMode);
    }
  }
});

test('旧货不可补回、换货或复活，允许仅改价和按服务器实际未售量减量', async t => {
  const old = stockedDrink();
  const e = setup(t, 'agro_shop', [old]);
  const input = { itemId: old.id, itemName: old.itemName, itemKind: 'drink' };
  seed(e.w);
  const before = e.assets();
  for (const change of [
    { stock: 6 }, { stockDelta: 1 }, { stockDelta: -1, stock: 6 }, { stock: 4, stockDelta: 1 },
    { stock: 4, itemName: '新冷泡茶' }, { stock: 4, itemKind: 'produce', itemName: names.produce },
    { stock: 5, quality: 'fine' }, { stock: 4, workOutputId: 'other' }, { stock: 3, sourceMode: 'recipe' },
  ]) {
    assert.equal((await e.post({ ...input, ...change })).ok, false, JSON.stringify(change));
  }
  const restored = await e.tool({ op: 'item', item_name: old.itemName, item_id: old.id, stock_delta: 2 });
  assert.match(restored.text, /不可|不支持|只可/);
  old.stock = 0;
  assert.equal((await e.post({ ...input, stock: 1 })).ok, false);
  assert.equal((await e.post({ itemName: names.produce, itemKind: 'produce', itemId: old.id, stock: 1 })).ok, false);
  e.shop.items = [];
  assert.equal((await e.post({ ...input, stockDelta: 2 })).ok, false);
  assert.equal((await e.post({ itemName: names.produce, itemKind: 'produce', itemId: old.id, stock: 1 })).ok, false);
  assert.equal(e.requests.length, 0);
  assert.deepEqual(e.assets(), before);
  old.stock = 5;
  e.shop.items = [old];
  e.handle = ({ body }) => good({ ...old, previousUnitPrice: old.unitPrice, unitPrice: body.unitPrice });
  assert.equal((await e.panel('repriceShopItem', { shopId, itemId: old.id, unitPrice: 31 })).ok, true);
  assert.equal(e.requests.at(-1).method, 'PATCH');
  assert.deepEqual(e.requests.at(-1).body, { unitPrice: 31 });
  assert.equal((await e.post({ ...input, unitPrice: 30 })).ok, true);
  assert.equal(e.requests.at(-1).body.stockDelta, 0);
  assert.deepEqual(e.assets(), before);
  // 减 3 份期间有买家买走 3 份，只能返还 2 份。新的回执以服务端原批次为准。
  const receipt = { ...old, stock: 0, previousStock: 2, returnedStock: 2 };
  const reduce = { ...input, stockDelta: -3, meta: { sourceName: '伪造来源', sourceValue: 100 } };
  e.handle = () => { throw Error('response lost'); };
  assert.match((await e.post(reduce)).reason, /回执未确认/);
  const first = e.requests.at(-1);
  assert.equal(first.body.unitPrice, old.unitPrice);
  assert.equal(first.body.stockDelta, -3);
  assert.deepEqual(first.body.meta, old.meta);
  assert.equal(first.body.buffSlot, old.buffSlot);
  e.reload();
  e.shop.items = [];
  e.flags.offline = true;
  e.handle = () => good({ ...receipt, returnedStock: 3 });
  assert.equal((await e.post(reduce)).ok, false);
  assert.equal(e.w.state.whale.shopRestock.key, first.key);
  e.handle = () => good({ ...receipt, meta: undefined });
  assert.match((await e.post(reduce)).reason, /未确认/);
  assert.equal(e.w.state.whale.shopRestock.key, first.key);
  e.handle = () => good(receipt);
  const r = await e.post({ ...reduce, reconcile: true });
  assert.equal(r.ok, true, r.reason);
  assert.match(r.message, /退回未售库存 2/);
  assert.deepEqual(e.requests.at(-1), first);
  assert.equal(e.w.state.whale.shopRestock, undefined);
  assert.equal((await e.post({ ...reduce, reconcile: true })).ok, false);
  const returned = e.reload().state.workOutputs.filter(x => x.jobId === 'drink_237');
  assert.equal(returned.length, 1);
  assert.equal(returned[0].name, old.meta.sourceName);
  assert.equal(returned[0].value, 7);
  assert.equal(returned[0].count, 2);
});

test('现备旧货减量和下架不产生实物或补偿，断线按原键仅核对一次', async t => {
  const old = { ...stockedDrink(), meta: { fromWorkOutput: false } };
  const e = setup(t, 'agro_shop', [old]);
  const before = e.assets();
  e.handle = () => good({ ...old, previousStock: 5, stock: 3, returnedStock: 2 });
  const r = await e.tool({ op: 'item', item_id: old.id, item_name: old.itemName, stock: 3 });
  assert.match(r.text, /不入本地库存/);
  assert.deepEqual(e.assets(), before);
  const rm = { shopId, itemId: old.id };
  e.handle = () => good({});
  assert.match((await e.panel('removeShopItem', rm)).reason, /回执未确认/);
  const first = e.requests.at(-1);
  e.reload();
  e.handle = () => good({ ...old, status: 'paused', returnedStock: 3 });
  const done = await e.panel('removeShopItem', { ...rm, reconcile: true });
  assert.equal(done.ok, true);
  assert.match(done.message, /不入本地库存/);
  assert.deepEqual(e.requests.at(-1), first);
  assert.equal(e.w.state.workOutputs.length, 0);
  assert.equal(e.w.state.money.cash, before.money.cash);
  assert.equal(e.w.state.vitals.energy, before.energy);
  assert.equal(readLedgerV2(e.dir).length, 0);
  assert.equal((await e.panel('removeShopItem', { ...rm, reconcile: true })).ok, false);
  assert.equal(e.requests.length, 3);
});

test('现备上架丢回执后换店型，重启无货架也按旧单原键重放，只扣一次', async t => {
  const e = setup(t, 'restaurant');
  const params = { op: 'item', item_name: names.main_meal, item_kind: 'main_meal', stock: 2, price: 30 };
  const before = e.assets();
  e.handle = () => { throw Error('reply lost'); };
  assert.match((await e.tool(params)).text, /回执未确认/);
  const first = e.requests[0];
  assert.ok(first.key);
  assert.equal(e.w.state.money.cash, before.money.cash - 36);
  assert.equal(readLedgerV2(e.dir).length, 0);
  assert.equal((await e.change()).ok, false);
  assert.equal(e.requests.length, 1);
  e.shop.shopType = 'agro_shop';
  const w = e.reload();
  w.state.dlcEstate.shop = { status: 'none' };
  e.flags.offline = true;
  e.handle = () => good({ ...first.body, id: 'done', shopId });
  const mismatch = await e.tool({ ...params, stock: 3 });
  assert.match(mismatch.text, /待核对/);
  const snap = await e.panel('snapshot');
  const [retry] = snap.myShop.pendingShopOps;
  assert.equal(retry.method, 'upsertShopItem');
  assert.ok(!JSON.stringify(retry).includes(first.key));
  assert.equal((await e.panel(retry.method, { ...retry, reconcile: true })).ok, true);
  assert.deepEqual(e.requests, [first, first]);
  assert.equal((await e.panel(retry.method, { ...retry, reconcile: true })).ok, false);
  assert.equal(e.requests.length, 2);
  assert.equal(e.reload().state.money.cash, before.money.cash - 36);
  assert.equal(e.w.state.money.spent, before.money.spent + 36);
  assert.equal(e.w.state.vitals.energy, before.energy - 4);
  assert.equal(e.w.state.whale?.shopRestock, undefined);
  assert.deepEqual(readLedgerV2(e.dir).map(x => [x.id, x.amount]), [[first.key, 36]]);
});

test('上架超时后明确拒绝只回滚原预扣，重启后仍保留其它收支', async t => {
  const e = setup(t, 'restaurant');
  const p = { itemName: names.drink, itemKind: 'drink', stock: 2 };
  const before = e.assets();
  e.handle = () => fail('TIMEOUT', 504);
  assert.equal((await e.post(p)).ok, false);
  const key = e.w.state.whale.shopRestock.key;
  const w = e.reload();
  w.state.money.ownCash -= 3;
  w.state.money.cash -= 3;
  w.state.money.spent += 3;
  w.state.vitals.energy -= 1;
  e.handle = () => fail('SHOP_ITEM_KIND_UNSUPPORTED');
  const r = await e.post(p);
  assert.match(r.reason, /预扣已退回/);
  assert.equal(e.requests.at(-1).key, key);
  assert.equal(w.state.money.cash, before.money.cash - 3);
  assert.equal(w.state.money.spent, before.money.spent + 3);
  assert.equal(w.state.vitals.energy, before.energy - 1);
  assert.equal(readLedgerV2(e.dir).length, 0);
  assert.equal(e.reload().state.whale?.shopRestock, undefined);
});

test('转行只阻止需清退的现备、门票或来源不明的正库存，服务端拒绝不动本地资产', async t => {
  const e = setup(t, 'restaurant');
  const old = stockedDrink();
  const before = e.assets();
  for (const legacy of [
    { ...old, meta: { fromWorkOutput: false } },
    { ...old, itemKind: 'main_meal', meta: { fromCookedDish: false } },
    { ...old, itemKind: 'lounge_ticket', meta: {} },
    { ...old, meta: undefined },
    { ...old, itemKind: 'unknown' },
    { ...old, itemKind: 'produce', meta: {} },
  ]) {
    e.shop.items = [legacy];
    const r = await e.change({ shopType: legacy.itemKind === 'produce' ? 'drink_shop' : 'agro_shop' });
    assert.equal(r.ok, false);
    assert.match(r.reason, /先卖完.*下架.*备料费.*精力/);
    assert.deepEqual(e.assets(), before);
  }
  assert.equal(e.requests.length, 0);
  e.shop.items = [{ ...old, stock: 0, meta: { fromWorkOutput: false } }];
  e.handle = () => fail('SHOP_REMODEL_UNRETURNABLE_STOCK');
  const r = await e.tool({ op: 'change_type', shop_type: 'agro_shop' });
  assert.match(r.text, /先卖完.*未扣鲸联券/);
  assert.equal(e.requests.length, 1);
  assert.deepEqual(e.assets(), before);
  e.shop.items = [{ ...old, meta: { fromWorkOutput: false } }];
  e.handle = ({ body }) => {
    e.shop.shopType = body.shopType;
    return good({ shop: e.shop, feeChargedWhale: 30, whaleBalance: 70, removedItems: [] });
  };
  const compatible = await e.change({ shopType: 'drink_shop' });
  assert.equal(compatible.ok, true, compatible.reason);
  assert.equal(e.w.bankInfo.balance, 70);
  assert.equal(e.shop.items[0].stock, 5);
  assert.equal(e.w.state.workOutputs.length, 0);
  assert.equal(e.requests.length, 2);
  e.reload();
  assert.match((await e.change({ shopType: 'restaurant' })).reason, /冷却/);
  assert.equal(e.requests.length, 2);
});

test('转行 PATCH 成功丢包，重启只读原键，老服、错单、缺字段均留待核，历史回执不覆盖当前余额或店况', async t => {
  const old = stockedDrink();
  const e = setup(t, 'restaurant', [old]);
  let receipt;
  e.handle = ({ key }) => {
    receipt = { requestId: key, shop: { ...e.shop, shopType: 'agro_shop', items: [] },
      feeChargedWhale: 20, whaleBalance: 80, removedItems: [old] };
    throw Error('lost after COMMIT');
  };
  const first = await e.change();
  assert.match(first.reason, /待|回执未确认/);
  const { key, body, path, method } = e.requests[0];
  assert.ok(key);
  assert.deepEqual(body, { shopType: 'agro_shop', autoRemoveIncompatible: true });
  assert.equal(method, 'PATCH');
  assert.equal(path, '/v1/shops/' + shopId);
  assert.equal(e.w.state.whale.shopRemodel.key, key);
  assert.equal(readWhaleLedger(e.dir).length, 0);
  const w = e.reload();
  w.state.dlcEstate.shop.shopType = 'cozy_bar';
  w.state.dlcEstate.shop.name = '后来改名的店';
  w.bankInfo.balance = 177;
  w.hubAuth.petId = 'other';
  assert.equal((await e.change()).ok, false);
  w.hubAuth.petId = 'me';
  assert.equal((await e.change({ shopId: 'wrong' })).ok, false);
  assert.equal((await e.change({ shopType: 'restaurant' })).ok, false);
  assert.equal(e.requests.length, 1);
  e.flags.offline = true;
  const snapshot = await e.panel('snapshot');
  const [retry] = snapshot.myShop.pendingShopOps;
  assert.equal(retry.method, 'changeShopType');
  const reconcile = () => e.panel(retry.method, { ...retry, reconcile: true });
  for (const bad of [
    () => new Response('not supported', { status: 405 }),
    () => fail('SHOP_REMODEL_RECEIPT_NOT_FOUND', 404),
    () => { throw Error('timeout'); },
    () => good({ ...receipt, requestId: 'other' }),
    () => good({ ...receipt, shop: { ...receipt.shop, id: 'other' } }),
    () => good({ ...receipt, shop: { ...receipt.shop, ownerPetId: 'other' } }),
    () => good({ ...receipt, shop: { ...receipt.shop, shopType: 'restaurant' } }),
    () => good({ ...receipt, feeChargedWhale: undefined }),
    () => good({ ...receipt, removedItems: undefined }),
    () => good({ ...receipt, removedItems: [old, old] }),
    () => good({ ...receipt, removedItems: [{ ...old, meta: undefined }] }),
  ]) {
    e.handle = bad;
    const result = await reconcile();
    assert.match(result.reason, /回执未确认/);
    assert.equal(w.state.whale.shopRemodel.key, key);
    assert.equal(w.state.workOutputs.length, 0);
    assert.equal(w.bankInfo.balance, 177);
    assert.equal(readWhaleLedger(e.dir).length, 0);
  }
  e.handle = () => good(receipt);
  const [done, duplicate] = await Promise.all([reconcile(), reconcile()]);
  assert.equal(done.ok, true, done.reason);
  assert.equal(duplicate.ok, false);
  assert.match(done.message, /退回现货 5 份/);
  assert.equal(w.state.dlcEstate.shop.name, '后来改名的店');
  assert.equal(w.state.dlcEstate.shop.shopType, 'cozy_bar');
  assert.equal(w.bankInfo.balance, 177);
  assert.equal(e.requests.filter(x => x.method === 'PATCH').length, 1);
  for (const req of e.requests.slice(1)) assert.deepEqual(req, {
    method: 'GET', path: path + '/remodel-receipt', key, body: undefined,
  });
  const reloaded = e.reload().state;
  assert.equal(reloaded.whale?.shopRemodel, undefined);
  assert.equal(reloaded.workOutputs.length, 1);
  assert.equal(reloaded.workOutputs[0].count, 5);
  assert.equal(reloaded.workOutputs[0].value, old.meta.sourceValue);
  assert.deepEqual(readWhaleLedger(e.dir).map(x => [x.id, x.source, x.amount]), [[key, 'shop_remodel', 20]]);
  const count = e.requests.length;
  assert.equal((await reconcile()).ok, false);
  assert.equal(e.requests.length, count);
});

test('转行持久化失败不发 PATCH，首次 2xx 残缺只能查单，不可重复收费', async t => {
  const e = setup(t, 'restaurant', [stockedDrink()]);
  const original = e.w.persistState;
  e.w.persistState = () => { throw Error('cannot write'); };
  assert.match((await e.change()).reason, /无法保存转行请求号/);
  assert.equal(e.requests.length, 0);
  assert.equal(e.w.state.whale?.shopRemodel, undefined);
  e.w.persistState = original;
  e.handle = () => good({ shop: { ...e.shop, shopType: 'agro_shop' } });
  assert.match((await e.change()).reason, /回执未确认/);
  const key = e.requests[0].key;
  assert.ok(key);
  assert.equal(e.reload().state.whale.shopRemodel.key, key);
  e.handle = () => fail('UNSUPPORTED', 404);
  assert.match((await e.tool({ op: 'change_type', shop_type: 'agro_shop' })).text, /回执未确认/);
  assert.deepEqual(e.requests.map(x => [x.method, x.key]), [['PATCH', key], ['GET', key]]);
});

test('空号、暂停或售空换货、手作冒用作品仓饮品均在扣货前拒绝', async t => {
  const old = stockedDrink(0);
  const e = setup(t, 'restaurant', [old]);
  meals(e.w);
  const before = e.assets();
  const base = { itemId: old.id, itemName: names.drink, itemKind: 'drink', stock: 1 };
  assert.equal((await e.post({ ...base, itemId: '' })).ok, false);
  assert.equal((await e.post({ ...base, item_id: 'other' })).ok, false);
  assert.equal((await e.post({ ...base, itemKind: 'main_meal', itemName: names.main_meal })).ok, false);
  old.status = 'paused';
  assert.equal((await e.post(base)).ok, false);
  e.shop.shopType = 'craft_studio';
  e.shop.items = [];
  assert.match((await e.tool({ op: 'item', item_name: '拿铁挂件', work_output_id: 'latte', item_kind: 'craft', stock: 1 })).text, /饮品/);
  assert.deepEqual(e.assets(), before);
  assert.equal(e.requests.length, 0);
});

test('原店主或档案切换后原回包不能记在当前档，核对仍须原身份', async t => {
  const e = setup(t, 'restaurant', [stockedDrink()]);
  e.handle = ({ key }) => {
    e.w.hubAuth = { ...e.w.hubAuth, petId: 'other' };
    return good({ requestId: key, shop: { ...e.shop, shopType: 'agro_shop' },
      feeChargedWhale: 20, whaleBalance: 80, removedItems: e.shop.items });
  };
  assert.match((await e.change()).reason, /已切换/);
  assert.equal(e.w.state.workOutputs.length, 0);
  assert.equal(readWhaleLedger(e.dir).length, 0);
  assert.equal((await e.change()).ok, false);
  assert.equal(e.requests.length, 1);
  assert.equal(e.reload().state.whale.shopRemodel.key, e.requests[0].key);
});

test('闲暇供货日限 60 元：已花 40 后主菜 12 被拒，仍能花 11 上饮品且不重复退回', async t => {
  const day = '2026-12-24';
  for (const reject of [false, true]) {
    await t.test(reject ? '预检通过后店型变化，原单 409' : '无拒单对照', async t => {
      const e = setup(t, 'restaurant');
      const w = e.w;
      Object.assign(w.opts.cfg, { curiosityHeartbeatMode: 'active', curiositySingleSpendCap: 30, curiosityDailySpendCap: 60 });
      const start = now.getTime() - 1000;
      w.state.curiosityHeartbeat = {
        dayKey: day, deliveredToday: 1, shadowHitsToday: 0, filteredToday: 0, topicCooldowns: {},
        lastDeliveredAtMs: start, idleTurnStartedAtMs: start,
      };
      w.curiosityIdleTurnActive = true;
      w.curiosityIdleTurnStartedMs = start;
      Object.assign(w.state.money, { ownCash: 400, allowanceCash: 500, cash: 900 });
      w.state.vitals.energy = 82;
      const duck = '嫩煎蜜桃鸭胸';
      const post = (item_name, price, item_kind = 'main_meal') =>
        e.tool({ op: 'item', shop_id: shopId, item_name, item_kind, stock: 1, price });
      const inFlight = [];
      e.handle = ({ key, body }) => {
        const { whale, curiositySpendBuckets, curiositySpendReservations } =
          JSON.parse(readFileSync(join(e.dir, 'life-state.json'), 'utf8'));
        const active = (curiositySpendReservations ?? []).filter(x => x.status === 'active');
        inFlight.push({ key, pending: whale.shopRestock.key, id: whale.shopRestock.rollback?.curiosityReservationId,
          cents: curiositySpendBuckets?.[day] ?? 0, active });
        if (body.itemName === duck) return fail('SHOP_ITEM_KIND_UNSUPPORTED');
        return good({ ...body, id: 'item-' + key, shopId });
      };
      assert.ok(w.isInCuriosityIdleWindow(now));
      for (const meal of ['浓油焖葱白五花', names.main_meal]) assert.match((await post(meal, 33)).text, /摆进/);
      assert.equal(w.state.curiositySpendBuckets[day], 4000);
      const paid = e.assets();
      if (reject) {
        assert.match((await post(duck, 20)).text, /总服确认.*退回/);
        assert.deepEqual(e.assets(), paid);
        assert.equal(w.state.curiositySpendBuckets[day], 4000);
        assert.equal((await e.post({ itemName: duck, itemKind: 'main_meal', unitPrice: 20, stock: 1, reconcile: true })).ok, false);
        assert.equal(e.requests.length, 3);
        assert.deepEqual(e.assets(), paid);
      }
      assert.match((await post(names.drink, 20, 'drink')).text, /摆进/);
      const costs = reject ? [2000, 2000, 1200, 1100] : [2000, 2000, 1100];
      assert.deepEqual(inFlight.map(x => x.cents), reject ? [0, 2000, 4000, 4000] : [0, 2000, 4000]);
      assert.equal(new Set(inFlight.map(x => x.key)).size, costs.length);
      for (const [i, { key, pending, id, active }] of inFlight.entries()) {
        assert.equal(pending, key);
        assert.equal(active.length, 1);
        const [hold] = active;
        assert.deepEqual([hold.reservationId, hold.opId, hold.dateKey, hold.amountCents, hold.remainingCents],
          [id, key, day, costs[i], costs[i]]);
      }
      const s = e.reload().state;
      assert.equal(s.whale.shopRestock, undefined);
      assert.equal(s.curiositySpendReservations.some(x => x.status === 'active'), false);
      assert.equal(s.curiositySpendBuckets[day], 5100);
      assert.deepEqual([s.money.ownCash, s.money.allowanceCash, s.money.spent, s.vitals.energy], [349, 500, 51, 74]);
      const receipts = readLedgerV2(e.dir).filter(r => r.source === 'life_shop_restock');
      assert.deepEqual(receipts.map(r => r.amount).sort((a, b) => a - b), [11, 20, 20]);
      assert.deepEqual(receipts.map(r => r.id).sort(), [inFlight[0].key, inFlight[1].key, inFlight.at(-1).key].sort());
    });
  }
});
