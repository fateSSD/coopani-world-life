import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync } from 'node:fs';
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
    dir, shop, requests: [], flags: {}, reads: [],
    reload() {
      const w = new LifeWorld({ dataDir: dir, botName: '合成店主', cfg: config, now: () => new Date(now) });
      w.hubAuth = { schema: 1, hubUrl, petId: 'me', token: 'stub', displayName: '合成店主', updatedAt: now.toISOString() };
      w.ensureHubReady = async () => w.hubAuth;
      syncDlcEstateToggle(w.state, true, now);
      env.w = w;
      w.bankInfo = { balance: 100, barometer: { exchangeRateBps: 10000, buyFeeBps: 0, sellFeeBps: 1000,
        marketTaxBps: 300, buybackRateBps: 8000, depositRates: { d7: 0.01, d30: 0.05 } } };
      env.bank ??= structuredClone(w.bankInfo);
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
    if (method === 'GET' && (path === '/v1/shops' || path === '/v1/whale-bank/info')) {
      const kind = path === '/v1/shops' ? (url.searchParams.has('mine') ? 'mine' : 'list') : 'bank';
      env.reads.push(kind);
      if ((kind === 'bank' ? env.flags.bankDown : env.flags.offline)) throw Error('offline');
      const result = good(kind === 'bank' ? env.bank : { shops: env.shops ?? [shop], towns: [] });
      return env.read?.(kind, result) ?? result;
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
          : await e.post({ itemName: name, itemKind: kind, stock: 1, unitPrice: 18,
            produceBatchKey: kind === 'produce' && allowed.includes(kind) ? (await produceOptions(e))[0].batchKey : undefined,
            sourceMode: kind === 'main_meal' ? 'recipe' : undefined });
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
    const fallback = await e.post({ itemName: names[allowed[0]], stock: 1,
      produceBatchKey: allowed[0] === 'produce' ? (await produceOptions(e))[0].batchKey : undefined,
      sourceMode: allowed[0] === 'main_meal' ? 'recipe' : undefined });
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
      const mealBatchKey = kind === 'main_meal' && sourceMode === 'inventory' ? (await mealOptions(e))[0].batchKey : undefined;
      const produceBatchKey = kind === 'produce' ? (await produceOptions(e))[0].batchKey : undefined;
      const r = await e.post({ itemName: names[kind], itemKind: kind, sourceMode, mealBatchKey, produceBatchKey, stock: 2, unitPrice: 31 });
      assert.equal(r.ok, false);
      assert.match(r.reason, /总服确认.*退回/);
      assert.deepEqual(e.assets(), before, kind + ' ' + sourceMode);
    }
  }
});

for (const kind of ['main_meal', 'drink']) {
  for (const original of ['inventory', 'recipe']) {
    test('在售货位不能换来源混补 · ' + kind + ' · ' + original, async t => {
      const e = setup(t, 'restaurant');
      meals(e.w, 8);
      Object.assign(e.w.state.cookedDishes[0], { recipeId: 'duck_egg_gold_noodle', source: 'cook' });
      const post = { itemKind: kind, itemName: names[kind], stock: 2, unitPrice: 12, sourceMode: original };
      const mealBatchKey = kind === 'main_meal' && original === 'inventory' ? (await mealOptions(e))[0].batchKey : undefined;
      assert.equal((await e.post({ ...post, mealBatchKey })).ok, true);
      const item = { ...e.requests[0].body, id: 'live', shopId, status: 'active' };
      e.shop.items = [item];
      const before = e.assets();
      const opposite = original === 'inventory' ? 'recipe' : 'inventory';
      const tool = await e.tool({ op: 'item', item_id: item.id, item_kind: kind, item_name: names[kind],
        stock: 4, source_mode: opposite });
      assert.match(tool.text, /混补.*另开/);
      const panel = await e.post({ ...post, itemId: item.id, stock: undefined, stockDelta: 1, sourceMode: opposite });
      assert.match(panel.reason, /混补.*另开/);
      assert.equal((await e.post({ ...post, itemId: item.id, stock: 3, source_mode: opposite })).ok, false);
      assert.equal(e.requests.length, 1);
      assert.deepEqual(e.assets(), before);
      const plus = await e.post({ ...post, stock: 3, itemId: item.id, sourceMode: original === 'inventory' ? undefined : original });
      assert.equal(plus.ok, true, plus.reason);
      assert.equal(e.requests.length, 2);
      assert.equal(e.requests[1].body.stockDelta, 1);
      assert.equal(e.requests[1].body.meta[kind === 'drink' ? 'fromWorkOutput' : 'fromCookedDish'], original === 'inventory');
    });
  }
}

const sobaPost = { itemName: '跨年清汤荞麦长寿面', itemKind: 'main_meal', quality: 'common',
  sourceMode: 'inventory', unitPrice: 13, stock: 1 };
function soba(id, unitCost, qty = 2, foodGain = 42) {
  return { id, unitCost, qty, foodGain, funGain: 16, name: sobaPost.itemName, recipeId: 'fest_nye_toshikoshi_soba',
    tier: 'simple', quality: 'common', qualityLabel: '普通', cookedAt: now.toISOString() };
}
const mealOptions = async e => (await e.panel('listShops')).shopPickers.mealInventory;
const mealStock = e => e.w.state.cookedDishes.map(d => [d.unitCost, d.foodGain, d.qty]).sort();

for (const [first, second] of [[5, 10], [10, 5]]) {
  test('两锅同品质荞麦面按面板选批上架，调序和重启不改成本 · ' + first + ' 元在前', async t => {
    const e = setup(t, 'restaurant');
    e.w.state.cookedDishes = [soba('a', first), soba('b', second)];
    const [a, b] = await mealOptions(e);
    assert.ok(a.batchKey && b.batchKey && a.batchKey !== b.batchKey);
    assert.equal((await e.post({ ...sobaPost, unitPrice: 19, mealBatchKey: a.batchKey })).ok, true);
    const picked = (await mealOptions(e)).find(m => m.qty === 2);
    assert.equal(picked.unitCost, second);
    if (first === 10) e.w.state.cookedDishes.reverse();
    const r = await e.post({ ...sobaPost, mealBatchKey: picked.batchKey, unitCost: 1, sourceUnitCost: 99 });
    assert.equal(r.ok, true, r.reason);
    assert.deepEqual(e.requests.map(({ body }) => [body.unitPrice, body.meta.sourceUnitCost]), [[19, first], [13, second]]);
    e.reload();
    assert.deepEqual(mealStock(e), [[5, 42, 1], [10, 42, 1]].sort());
    assert.equal((await mealOptions(e)).find(m => m.unitCost === second).batchKey, b.batchKey);
  });
}

test('过期、歧义、缺量、错店、错货和现备冲突均不扣其他批次或备料，未选批的工具仍按原规则', async t => {
  const e = setup(t, 'restaurant');
  const target = soba('b', 10);
  e.w.state.cookedDishes = [soba('a', 5, 4), target];
  const [a, b] = await mealOptions(e);
  const post = { ...sobaPost, mealBatchKey: b.batchKey };
  const refused = async change => {
    const before = e.assets();
    const r = await e.post({ ...post, ...change });
    assert.equal(r.ok, false, JSON.stringify(change));
    assert.deepEqual(e.assets(), before);
    assert.equal(e.requests.length, 0);
    return r.reason;
  };
  assert.match(await refused({ stock: 3 }), /仅剩 2 份.*需要 3 份.*未从其他批次补足/);
  for (const bad of [{ quality: 'fine' }, { itemName: '荞麦' }, { itemKind: 'drink' }, { workOutputId: 'latte' },
    { sourceMode: 'recipe' }, { mealBatchKey: undefined }, { mealBatchKey: null }, { meal_batch_key: a.batchKey }]) {
    await refused(bad);
  }
  e.shop.shopType = 'agro_shop';
  await refused({});
  e.shop.shopType = 'restaurant';
  for (const change of [{ unitCost: 9 }, { foodGain: 41 }, { id: 'new' }, { nonResellable: true }, { qty: 0 }]) {
    Object.assign(target, change);
    assert.match(await refused({ sourceMode: undefined }), /批次.*重新选择/);
    Object.assign(target, soba('b', 10), { nonResellable: false });
  }
  e.w.state.cookedDishes.reverse();
  await e.tool({ op: 'item', item_name: sobaPost.itemName, item_kind: 'main_meal', stock: 3, price: 19 });
  assert.equal(e.requests[0].body.meta.sourceUnitCost, 5);
  e.w.state.cookedDishes = [target];
  const [single] = await mealOptions(e);
  assert.equal((await e.post({ ...sobaPost, mealBatchKey: single.batchKey })).ok, true);
  assert.equal(e.requests[1].body.meta.sourceUnitCost, 10);
});

test('旧面板无选批信息时，工具取尽原锅后不能猜扣另一锅，也不能改现备', async t => {
  const e = setup(t, 'restaurant');
  e.w.state.cookedDishes = [soba('chosen', 10), soba('other', 5, 6)];
  const [selected] = await mealOptions(e);
  await e.tool({ op: 'item', item_name: sobaPost.itemName, item_kind: 'main_meal', stock: 2, price: 19,
    source_mode: 'inventory', meal_batch_key: selected.batchKey });
  assert.equal(e.requests[0].body.meta.sourceUnitCost, 10);
  assert.deepEqual(mealStock(e), [[5, 42, 6]]);
  for (const rows of [e.w.state.cookedDishes, [], [soba('single', 10)]]) {
    e.w.state.cookedDishes = rows;
    const before = e.assets();
    for (const change of [{}, { sourceMode: undefined }, { mealBatchKey: '' }, { sourceUnitCost: 10, shelfRevision: 0 }]) {
      const r = await e.post({ ...sobaPost, ...change });
      assert.equal(r.ok, false);
      assert.match(r.reason, /已更新.*重新加载.*界面.*重新选批.*未扣库存/);
      assert.equal(e.requests.length, 1);
      assert.deepEqual(e.assets(), before);
    }
  }
  const recipe = await e.post({ ...sobaPost, sourceMode: 'recipe' });
  assert.equal(recipe.ok, true, recipe.reason);
  assert.equal(e.requests[1].body.meta.fromCookedDish, false);
  assert.deepEqual(mealStock(e), [[10, 42, 2]]);
});

test('无键旧单重启仍先按原参数核对，核销后不能再新上，原货位仍可按锁定来源补货', async t => {
  const e = setup(t, 'restaurant');
  e.w.state.cookedDishes = [soba('single', 10, 3)];
  e.handle = () => { throw Error('lost after commit'); };
  const lost = await e.tool({ op: 'item', item_name: sobaPost.itemName, item_kind: 'main_meal',
    source_mode: 'inventory', stock: 1, price: 13 });
  assert.match(lost.text, /回执未确认/);
  const first = e.requests[0];
  const item = { ...first.body, shopId, id: 'original', status: 'active' };
  e.reload();
  e.handle = () => good(item);
  assert.equal((await e.post(sobaPost)).ok, true);
  assert.deepEqual(e.requests, [first, first]);
  assert.deepEqual(mealStock(e), [[10, 42, 2]]);
  assert.equal((await e.post(sobaPost)).ok, false);
  delete e.handle;
  e.shop.items = [item];
  e.w.state.cookedDishes.unshift(soba('other', 5));
  const refill = { ...sobaPost, stock: undefined, itemId: item.id, stockDelta: 1 };
  const [other] = await mealOptions(e);
  assert.equal((await e.post({ ...refill, mealBatchKey: other.batchKey })).ok, false);
  assert.equal((await e.post(refill)).ok, true);
  assert.equal(e.requests.length, 3);
  assert.equal(e.requests[2].body.meta.sourceUnitCost, 10);
  assert.deepEqual(mealStock(e), [[5, 42, 2], [10, 42, 1]].sort());
});

test('旧档未标品质不与显式普通混选，库存行编号重复时拒单仍退回对应成本和效果', async t => {
  const e = setup(t, 'restaurant');
  const legacy = soba('reused', 5);
  delete legacy.quality;
  delete legacy.qualityLabel;
  e.w.state.cookedDishes = [legacy, soba('reused', 5), soba('reused', 10)];
  const choices = await mealOptions(e);
  assert.deepEqual(choices.map(m => [m.unitCost, m.quality]), [[5, 'good'], [5, 'common'], [10, 'common']]);
  e.handle = () => fail('SHOP_ITEM_KIND_UNSUPPORTED');
  const before = e.assets();
  const r = await e.post({ ...sobaPost, stock: 2, mealBatchKey: choices[2].batchKey });
  assert.match(r.reason, /总服确认.*退回/);
  assert.deepEqual(e.assets(), before);
  assert.equal((await e.post({ ...sobaPost, stock: 2, mealBatchKey: choices[1].batchKey })).ok, false);
  assert.deepEqual(e.w.state.cookedDishes.map(d => [d.quality, d.unitCost, d.qty]),
    [[undefined, 5, 2], ['common', 10, 2], ['common', 5, 2]]);
  delete e.handle;
  assert.equal((await e.post({ ...sobaPost, quality: 'good', mealBatchKey: choices[0].batchKey })).ok, true);
  assert.deepEqual(e.w.state.cookedDishes.map(d => d.qty), [1, 2, 2]);
});

test('同价不同效果不混批，等价库存可合并，补货锁原批次，拒单回滚，重启按原键只退未售量', async t => {
  const e = setup(t, 'restaurant');
  e.w.state.cookedDishes = [soba('a', 5), soba('b', 5, 1, 47), soba('c', 5, 2, 47)];
  const options = await mealOptions(e);
  assert.deepEqual(options.map(m => [m.foodGain, m.qty]), [[42, 2], [47, 3]]);
  const post = { ...sobaPost, mealBatchKey: options[1].batchKey };
  e.w.state.cookedDishes.reverse();
  const before = e.assets();
  e.handle = () => fail('SHOP_ITEM_KIND_UNSUPPORTED');
  assert.equal((await e.post({ ...post, stock: 3 })).ok, false);
  assert.equal(e.requests[0].body.meta.foodGain, 47);
  // 整批划空后回滚可能改变菜格顺序，逐行比较全部原属性。
  const restored = e.assets();
  for (const state of [restored, before]) state.cookedDishes.sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(restored, before);
  delete e.handle;
  assert.equal((await e.post(post)).ok, true);
  const item = { ...e.requests[1].body, id: 'soba', shopId, status: 'active' };
  e.shop.items = [item];
  const wrong = { ...post, itemId: item.id, mealBatchKey: options[0].batchKey };
  assert.equal((await e.post({ ...wrong, stock: 2 })).ok, false);
  assert.equal((await e.post({ ...wrong, stock: undefined, stockDelta: 1 })).ok, false);
  assert.equal(e.requests.length, 2);
  let receipt;
  e.handle = ({ body }) => {
    receipt = { ...body, id: item.id, shopId, status: 'active', returnedStock: 0 };
    throw Error('lost');
  };
  const plus = await e.tool({ op: 'item', item_id: item.id, item_name: post.itemName, stock_delta: 2,
    source_mode: 'inventory', meal_batch_key: post.mealBatchKey });
  assert.match(plus.text, /回执未确认/);
  assert.equal(receipt.meta.foodGain, 47);
  e.reload();
  assert.deepEqual(mealStock(e), [[5, 42, 2]]);
  e.handle = () => good(receipt);
  const [retry] = (await e.panel('snapshot')).myShop.pendingShopOps;
  assert.equal((await e.post({ ...retry, reconcile: true })).ok, true);
  assert.deepEqual(e.requests[2], e.requests[3]);
  assert.equal((await e.post({ ...retry, reconcile: true })).ok, false);
  assert.deepEqual(mealStock(e), [[5, 42, 2]]);
  e.shop.items = [receipt];
  // 请求减两份时已卖掉两份，按服务端回执只退最后一份。
  e.handle = () => good({ ...receipt, stock: 0, returnedStock: 1, previousStock: 1 });
  assert.equal((await e.post({ itemName: post.itemName, itemId: item.id, stockDelta: -2 })).ok, true);
  e.reload();
  assert.deepEqual(mealStock(e), [[5, 42, 2], [5, 47, 1]]);
  assert.equal(e.assets().money.ownCash, before.money.ownCash);
  assert.equal(e.assets().energy, before.energy);
  assert.deepEqual(e.assets().cashLog, before.cashLog);
});

test('旧私房成品只在原货位证据齐全时兼容缺失标记，不串官方菜或不同效果，拒单退原件', async t => {
  const e = setup(t, 'restaurant');
  const name = names.main_meal;
  const saved = await e.w.tools().find(x => x.name === 'life_cook').handler({ action: 'save_custom', custom: {
    id: 'golden_two', name, kind: 'dish', tier: 'simple', ingredients: [{ id: 'scallion', qty: 1 }, { id: 'wheat', qty: 1 }],
    material_cost: 2, hunger: 35, cozy: 4,
  } });
  assert.match(saved.text, /个人笔记本/);
  const recipeId = 'mod:personal_notebook:golden_two';
  const dish = { ...soba('old', 4, 2, 35), name, recipeId, funGain: 4 };
  e.w.state.cookedDishes = [dish];
  const post = { ...sobaPost, itemName: name, unitPrice: 14, mealBatchKey: (await mealOptions(e))[0].batchKey };
  assert.equal((await e.post(post)).ok, true);
  const first = { ...e.requests[0].body, id: 'slot', shopId, status: 'active' };
  const meta = first.meta;
  assert.deepEqual([meta.sourceKind, meta.recipeNsId, meta.customRecipe], ['custom_notebook', recipeId, true]);
  e.shop.items = [first];
  e.reload();
  const [old] = e.w.state.cookedDishes;
  assert.equal(old.customRecipe, undefined);
  const plus = { ...post, itemId: first.id, stock: undefined, stockDelta: 1 };
  const reject = async (row, changes = {}) => {
    e.w.state.cookedDishes = [row];
    e.shop.items = [{ ...first, meta: { ...meta, ...changes } }];
    const [option] = await mealOptions(e);
    const before = e.assets();
    const r = await e.post({ ...plus, mealBatchKey: option?.batchKey ?? plus.mealBatchKey });
    assert.equal(r.ok, false, JSON.stringify({ row, changes }));
    assert.deepEqual(e.assets(), before);
    assert.equal(e.requests.length, 1);
  };
  for (const change of [{ recipeId: 'duck_egg_gold_noodle' }, { customRecipe: false }, { foodGain: 36 },
    { energyGain: 3 }, { unitCost: 5 }, { skipMealBuff: true }, { nonResellable: true },
    { mealAllocation: { decay_resist: 2, work_load: 0, craft_quality: 0, study_gain: 0, mood_buffer: 0 } },
    { cookedAt: '2026-12-24T01:00:00.000Z' }]) await reject({ ...old, ...change });
  for (const change of [{ recipeNsId: undefined }, { recipeId: undefined }, { sourceKind: 'standard_dish' },
    { fromCookedDish: false }, { fromCookedDish: undefined }, { recipeSnapshot: undefined }, { sourceUnitCost: undefined },
    { customRecipe: false }, { recipeSnapshot: { ...meta.recipeSnapshot, customRecipe: false } }]) {
    await reject(old, change);
  }
  const missing = 'mod:personal_notebook:missing';
  await reject({ ...old, recipeId: missing }, { recipeId: missing, recipeNsId: missing });
  e.w.state.cookedDishes = [old];
  e.shop.items = [first];
  const before = e.assets();
  e.handle = () => fail('SHOP_ITEM_KIND_UNSUPPORTED');
  assert.match((await e.post(plus)).reason, /总服确认.*退回/);
  assert.deepEqual(e.assets(), before);
  e.handle = ({ body }) => good({ ...body, id: first.id, shopId });
  const result = await e.post(plus);
  assert.equal(result.ok, true, result.reason);
  const filled = { ...first, stock: 2 };
  assert.deepEqual(e.requests.at(-1).body.meta, meta);
  assert.equal(e.requests.at(-1).body.stock, 2);
  assert.equal(e.reload().state.cookedDishes.length, 0);
  e.shop.items = [filled];
  e.handle = () => good({ ...filled, status: 'paused', returnedStock: 2 });
  assert.equal((await e.panel('removeShopItem', { shopId, itemId: first.id })).ok, true);
  e.reload();
  assert.deepEqual(mealStock(e), [[4, 35, 2]]);
  assert.equal(e.w.state.cookedDishes[0].recipeId, recipeId);
  assert.deepEqual(e.assets().money, before.money);
  assert.equal(e.assets().energy, before.energy);
});

function seedProduce(e) {
  seed(e.w, 6);
  const cheap = e.w.state.pantry[0];
  cheap.unitCost = 4;
  e.w.state.pantry.push({ ...cheap, id: 'cost-9', qty: 2, unitCost: 9 });
}

const produceStock = e => e.w.state.pantry.map(x => [x.unitCost, x.qty]).sort(([a], [b]) => a - b);

const produceOptions = async e => (await e.panel('listShops')).shopPickers.produce;
const oldProducePost = { itemName: names.produce, itemKind: 'produce', quality: 'fine',
  sourceMode: 'inventory', unitPrice: 13, stock: 2 };

test('旧页农产无键新上架不猜批次，两批换序、工具取尽所选批或只剩单批均提示重载', async t => {
  const e = setup(t);
  seedProduce(e);
  const nine = (await produceOptions(e)).find(o => o.unitCost === 9);
  const reject = async change => {
    const before = e.assets(), n = e.requests.length;
    const quota = () => [e.w.state.curiositySpendBuckets, e.w.state.curiositySpendReservations];
    const reserved = structuredClone(quota());
    const r = await e.post({ ...oldProducePost, ...change });
    assert.deepEqual(quota(), reserved);
    assert.equal(r.ok, false);
    assert.match(r.reason, /已更新.*重新加载界面.*重新选批.*未扣库存/);
    assert.equal(e.requests.length, n);
    assert.deepEqual(e.assets(), before);
  };
  await reject({});
  e.w.state.pantry.reverse();
  await reject({ itemKind: undefined, sourceMode: undefined });
  await reject({ produceBatchKey: '', sourceUnitCost: 9 });
  await e.tool({ op: 'item', item_name: names.produce, item_kind: 'produce', stock: 2, price: 19,
    produce_batch_key: nine.batchKey });
  assert.equal(e.requests[0].body.meta.sourceUnitCost, 9);
  assert.deepEqual(produceStock(e), [[4, 6]]);
  await reject({});
  const original = { ...e.requests[0].body, shopId, id: 'sold', status: 'active' };
  e.shop.items = [{ ...original, stock: 0 }];
  await reject({ itemId: original.id });
  for (const missing of [{ sourceUnitCost: undefined }, { sourceName: undefined }, { origin: undefined },
    { sourceQuality: undefined }, { itemId: undefined }, { itemId: '  ' }]) {
    e.shop.items = [{ ...original, meta: { ...original.meta, ...missing } }];
    await reject({ itemId: original.id, stock: undefined, stockDelta: 1 });
  }
  const [only] = await produceOptions(e);
  assert.equal((await e.post({ ...oldProducePost, produceBatchKey: only.batchKey })).ok, true);
  assert.deepEqual(produceStock(e), [[4, 4]]);
});

test('旧页农产无键先续原单，核销后只能按已证实的货位补货，仍可调价减量下架', async t => {
  const e = setup(t);
  seedProduce(e);
  const original = { ...oldProducePost, stock: 1 };
  e.handle = () => { throw Error('offline'); };
  const r = await e.tool({ op: 'item', item_name: names.produce, item_kind: 'produce', quality: 'fine',
    price: 13, stock: 1, produce_batch_key: (await produceOptions(e)).find(o => o.unitCost === 9).batchKey });
  assert.match(r.text, /回执未确认/);
  const first = e.requests[0];
  const slot = { ...first.body, shopId, id: 'nine', status: 'active' };
  assert.equal(slot.meta.sourceUnitCost, 9);
  e.reload();
  e.handle = () => good(slot);
  assert.equal((await e.post({ ...original, unitPrice: 17 })).ok, false);
  assert.equal((await e.post(original)).ok, true);
  assert.deepEqual(e.requests, [first, first]);
  e.reload();
  assert.match((await e.post(original)).reason, /重新加载界面/);
  assert.deepEqual(produceStock(e), [[4, 6], [9, 1]]);
  delete e.handle;
  const refill = { ...original, itemId: slot.id, stock: undefined, stockDelta: 1 };
  for (const change of [{ kind: 'fruit' }, { freshVeg: false }]) {
    e.shop.items = [{ ...slot, meta: { ...slot.meta, ...change } }];
    assert.equal((await e.post(refill)).ok, false);
  }
  assert.equal(e.requests.length, 2);
  e.shop.items = [slot];
  assert.equal((await e.post(refill)).ok, true);
  assert.equal(e.requests[2].body.meta.sourceUnitCost, 9);
  assert.deepEqual(produceStock(e), [[4, 6]]);
  const price = { itemId: slot.id, itemName: names.produce, unitPrice: 16 };
  e.shop.items = [{ ...slot, stock: 2 }];
  assert.equal((await e.post(price)).ok, true);
  assert.equal(e.requests.at(-1).body.unitPrice, 16);
  e.handle = ({ body }) => good({ ...slot, ...body, previousStock: 2, returnedStock: 1 });
  const reduced = await e.post({ ...price, stockDelta: -1 });
  assert.equal(reduced.ok, true, reduced.reason);
  e.shop.items = [{ ...slot, unitPrice: 16 }];
  e.handle = () => good({ ...slot, status: 'paused', returnedStock: 1 });
  assert.equal((await e.panel('removeShopItem', { shopId, itemId: slot.id })).ok, true);
  e.reload();
  assert.equal(e.w.state.pantry.filter(x => x.unitCost === 9).reduce((n, x) => n + x.qty, 0), 2);
  assert.equal(e.w.state.pantry.find(x => x.unitCost === 4).qty, 6);
});

test('按所选农产批次扣货，乱序、余量不足、同名过期和伪造成本均不能改扣另一批', async t => {
  const e = setup(t);
  seedProduce(e);
  const options = (await e.panel('listShops')).shopPickers.produce;
  assert.equal(new Set(options.map(o => o.batchKey)).size, 2);
  const post = { itemName: names.produce, itemKind: 'produce', quality: 'fine', stock: 2, unitPrice: 22,
    sourceMode: 'inventory', produceBatchKey: options.find(o => o.unitCost === 9).batchKey };
  const before = e.assets();
  for (const bad of [{ stock: 3 }, { quality: 'common' }, { produceBatchKey: null }, { produceBatchKey: '过期' },
    { itemName: '其他番茄' }, { produce_batch_key: options[0].batchKey }]) {
    assert.equal((await e.post({ ...post, ...bad })).ok, false);
    assert.deepEqual(e.assets(), before);
  }
  e.w.state.pantry.reverse();
  const wanted = e.w.state.pantry[0];
  wanted.unitCost = 8;
  assert.match((await e.post(post)).reason, /批次.*变化/);
  wanted.unitCost = 9;
  assert.equal(e.requests.length, 0);
  const r = await e.post({ ...post, unitCost: 4, sourceUnitCost: 123 });
  assert.equal(r.ok, true, r.reason);
  assert.equal(e.requests[0].body.meta.sourceUnitCost, 9);
  assert.deepEqual(produceStock(e), [[4, 6]]);
  const original = { ...e.requests[0].body, id: 'expensive', shopId, status: 'active' };
  e.shop.items = [original];
  assert.equal((await e.post({ ...post, stock: 3, itemId: original.id, produceBatchKey: options[0].batchKey })).ok, false);
  assert.equal((await e.post(post)).ok, false);
  assert.deepEqual(produceStock(e), [[4, 6]]);
  assert.equal(e.requests.length, 1);
  // 无批次参数的生活工具仍按原规则自动选批。
  assert.match((await e.tool({ op: 'item', item_name: names.produce, item_kind: 'produce',
    source_mode: 'inventory', stock: 2, price: 22, quality: 'fine' })).text, /摆进/);
  assert.equal(e.requests[1].body.meta.sourceUnitCost, 4);
  assert.deepEqual(produceStock(e), [[4, 4]]);
});

for (const via of ['下架', '转行']) {
  test('同品质不同成本农产丢包重启原键核销，' + via + '仅退未售原批', async t => {
    const e = setup(t);
    seedProduce(e);
    const options = (await e.panel('listShops')).shopPickers.produce;
    const post = { itemName: names.produce, itemKind: 'produce', stock: 2, unitPrice: 21,
      produceBatchKey: options.find(o => o.unitCost === 9).batchKey };
    let receipt;
    e.handle = ({ body }) => {
      receipt = { ...body, id: 'expensive', shopId, status: 'active', returnedStock: 0 };
      throw Error('lost');
    };
    assert.match((await e.post(post)).reason, /回执未确认/);
    e.reload();
    assert.deepEqual(produceStock(e), [[4, 6]]);
    e.handle = () => good(receipt);
    const checked = await e.post({ ...post, reconcile: true });
    assert.equal(checked.ok, true, checked.reason);
    assert.deepEqual(e.requests[0], e.requests[1]);
    assert.equal(receipt.meta.sourceUnitCost, 9);
    assert.equal((await e.post({ ...post, reconcile: true })).ok, false);
    assert.deepEqual(produceStock(e), [[4, 6]]);
    const unsold = { ...receipt, stock: 1 };
    e.shop.items = [unsold];
    if (via === '下架') {
      e.handle = () => good({ ...unsold, status: 'paused', returnedStock: 1 });
      const deleted = await e.panel('removeShopItem', { shopId, itemId: unsold.id });
      assert.equal(deleted.ok, true, deleted.reason);
    } else {
      e.handle = ({ key }) => good(commitRemodel(e, key, 'drink_shop'));
      const changed = await e.change({ shopType: 'drink_shop' });
      assert.equal(changed.ok, true, changed.reason);
    }
    e.reload();
    assert.deepEqual(produceStock(e), [[4, 6], [9, 1]]);
    const restored = e.w.state.pantry.find(p => p.unitCost === 9);
    assert.equal(restored.quality, 'fine');
    assert.equal(restored.origin, 'home-grown');
    assert.equal(e.requests.length, 3);
  });
}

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

for (const fault of ['元账不可写', '提交后存档失败', '清队列存档失败', '丢回包再遇元账不可写', '首次预扣存档失败', '明确拒绝']) {
  test('现备小店元账只按原上架键入账一次 · ' + fault, async t => {
    const e = setup(t, 'restaurant');
    const input = { itemKind: 'drink', itemName: names.drink, stock: 2, unitPrice: 12, sourceMode: 'recipe' };
    const before = e.assets();
    const path = join(e.dir, 'life-ledger.jsonl');
    const save = e.w.store.save.bind(e.w.store);
    let committed, savedWithQueue = false;
    e.w.store.save = state => {
      if (fault === '首次预扣存档失败' && state.whale?.shopRestock) throw Error('pre');
      if (committed && fault === '提交后存档失败') throw Error('post');
      if (committed && fault === '清队列存档失败' && savedWithQueue && !state.pendingCashLedger?.length) throw Error('cleanup');
      const result = save(state);
      if (committed && state.pendingCashLedger?.length) savedWithQueue = true;
      return result;
    };
    if (fault.includes('元账不可写')) mkdirSync(path);
    e.handle = ({ body }) => {
      if (fault === '明确拒绝') return fail('SHOP_ITEM_KIND_UNSUPPORTED');
      committed ??= { ...body, id: 'latte', shopId, returnedStock: 0 };
      if (fault.startsWith('丢回包') && e.requests.length === 1) throw Error('lost');
      return good(committed);
    };
    let r = await e.post(input);
    if (!committed) {
      assert.equal(r.ok, false);
      assert.equal(e.requests.length, fault === '明确拒绝' ? 1 : 0);
      assert.deepEqual(e.assets(), before);
      assert.equal(e.w.state.pendingCashLedger?.length ?? 0, 0);
      return;
    }
    const key = e.requests[0].key;
    assert.ok(key);
    if (fault.startsWith('丢回包') || fault === '提交后存档失败') {
      e.reload();
      assert.equal(e.w.state.whale.shopRestock.key, key);
      assert.equal(e.w.state.pendingCashLedger?.length ?? 0, 0);
      e.w.state.dlcEstate.shop.name = '后来改名';
      assert.equal(e.w.state.whale.shopRestock.prepAt, now.toISOString());
      // 让回放时间与原交易不同，排除这 1 分钟的日常精力流逝。
      e.w.opts.now = () => new Date(now.getTime() + 60_000);
      e.w.state.updatedAt = e.w.opts.now().toISOString();
      r = await e.post({ ...input, sourceMode: 'inventory', reconcile: true });
      assert.deepEqual(e.requests[1], e.requests[0]);
    }
    assert.equal(r.ok, true, r.reason);
    if (fault.includes('元账不可写')) {
      assert.match(r.message, /元账待补记/);
      assert.equal(e.w.state.pendingCashLedger?.[0].id, key);
      e.w.flushPendingCashLedger();
      rmdirSync(path);
      assert.equal(readLedgerV2(e.dir).length, 0);
    }
    const count = e.requests.length;
    const restored = e.reload();
    assert.equal(restored.state.whale?.shopRestock, undefined);
    if (fault === '清队列存档失败' || fault.includes('元账不可写')) {
      assert.equal(restored.state.pendingCashLedger?.[0].id, key);
    }
    restored.flushPendingCashLedger();
    restored.flushPendingCashLedger();
    e.reload().flushPendingCashLedger();
    assert.equal((await e.post({ ...input, reconcile: true })).ok, false);
    assert.equal(e.requests.length, count);
    assert.equal(e.w.state.pendingCashLedger?.length ?? 0, 0);
    assert.equal(e.w.state.money.ownCash, before.money.ownCash - 14);
    assert.equal(e.w.state.money.spent, (before.money.spent ?? 0) + 14);
    assert.equal(e.w.state.vitals.energy, before.energy - 4);
    assert.equal(committed.stock, 2);
    assert.deepEqual(readLedgerV2(e.dir).map(x => [x.id, x.ts, x.amount, x.ownDelta, x.source, x.payee]),
      [[key, now.toISOString(), 14, -14, 'life_shop_restock', '招牌叫餐厅备货']]);
  });
}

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
    e.bank.balance = 70;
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
  e.bank.balance = w.bankInfo.balance = 177;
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

function holdFirstRead(e, kind) {
  let signal, release;
  const started = new Promise(resolve => { signal = resolve; });
  const finish = new Promise(resolve => { release = resolve; });
  e.read = (read, response) => {
    if (read !== kind) return;
    delete e.read;
    signal();
    return finish.then(() => response);
  };
  return { started, release };
}

function commitRemodel(e, key, shopType = 'agro_shop') {
  const feeChargedWhale = shopType === 'agro_shop' ? 20 : 30;
  const removedItems = e.shop.items;
  Object.assign(e.shop, { shopType, items: [] });
  e.bank.balance -= feeChargedWhale;
  return { requestId: key, shop: structuredClone(e.shop), feeChargedWhale, whaleBalance: e.bank.balance, removedItems };
}

const queryBank = e => e.w.tools().find(x => x.name === 'life_whale_bank_info').handler({ includeDeposits: false });
const status = async e => (await e.w.tools().find(x => x.name === 'life_status').handler({})).text;

for (const retry of [false, true]) {
  for (const newer of [61.4, 21.4]) {
    test('转行晚回保留新店况与收支方向 · ' + (retry ? 'GET' : 'PATCH') + ' · ' + newer, async t => {
      const e = setup(t, 'restaurant');
      e.bank.balance = e.w.bankInfo.balance = 80;
      let receipt;
      e.handle = async ({ key, method }) => {
        if (method === 'PATCH') {
          receipt = commitRemodel(e, key, 'drink_shop');
          if (retry) throw Error('lost');
        }
        e.bank.balance = newer;
        if (newer < 50) e.shop.shopType = 'cozy_bar';
        await queryBank(e);
        await e.panel('listShops');
        return good(receipt);
      };
      const change = () => e.change({ shopType: 'drink_shop' });
      if (retry) assert.equal((await change()).ok, false);
      const result = await change();
      assert.equal(result.ok, true, result.reason);
      assert.equal(result.myShop.shopType, newer < 50 ? 'cozy_bar' : 'drink_shop');
      assert.equal(result.money.whaleBalance, newer);
      assert.ok((await status(e)).includes('最近余额 ' + newer + ' 鲸'));
      assert.deepEqual(e.requests.map(q => q.method), retry ? ['PATCH', 'GET'] : ['PATCH']);
      assert.deepEqual(readWhaleLedger(e.dir).map(r => [r.id, r.amount, r.balanceAfter]), [[receipt.requestId, 30, 50]]);
    });
  }
}

test('原键核销即更新货架和鲸余额，晚到的旧列表、旧按钮和同名店不能复活旧货', async t => {
  const e = setup(t, 'restaurant', [stockedDrink(4)]);
  e.bank.balance = e.w.bankInfo.balance = 80;
  seed(e.w);
  const old = (await e.panel('listShops')).myShop;
  const gate = holdFirstRead(e, 'mine');
  const list = e.panel('listShops');
  await gate.started;
  let receipt;
  e.handle = ({ key, method }) => {
    if (method === 'PATCH') {
      receipt = commitRemodel(e, key);
      throw Error('lost');
    }
    return good(receipt);
  };
  assert.equal((await e.change()).ok, false);
  e.reads.length = 0;
  const result = await e.change({ reconcile: true });
  gate.release();
  const late = await list;
  assert.deepEqual(e.reads, ['mine', 'bank']);
  for (const r of [result, late]) {
    assert.equal(r.myShop.shelfReady, true);
    assert.equal(r.myShop.shopType, 'agro_shop');
    assert.deepEqual(r.myShop.items, []);
    assert.equal(r.myShop.name, old.name);
    assert.equal(r.money.whaleBalance, 60);
    assert.ok(r.townShops.every(s => s.shopType === 'agro_shop'));
  }
  assert.deepEqual(e.requests.map(q => [q.method, q.key]), [['PATCH', receipt.requestId], ['GET', receipt.requestId]]);
  assert.equal(e.w.state.workOutputs.find(x => x.jobId === 'drink_237').count, 4);
  const before = e.assets();
  const p = { itemName: names.produce, itemKind: 'produce', stock: 1, unitPrice: 18,
    produceBatchKey: result.shopPickers.produce[0].batchKey };
  assert.equal((await e.post({ ...p, shelfRevision: old.shelfRevision })).ok, false);
  assert.equal((await e.post({ ...p, expectedShopType: old.shopType })).ok, false);
  assert.equal((await e.post({ ...p, itemName: names.drink, itemKind: 'drink' })).ok, false);
  assert.equal((await e.change({ reconcile: true })).ok, false);
  assert.deepEqual(e.assets(), before);
  assert.equal(e.requests.length, 2);
  delete e.handle;
  assert.equal((await e.post({ ...p, shelfRevision: result.myShop.shelfRevision })).ok, true);
  assert.match(await status(e), /最近余额 60 鲸/);
});

test('已确认转行后目录及查账失败，旧货架和旧余额失效，刷新与重启不再扣费退货', async t => {
  const e = setup(t, 'restaurant', [stockedDrink(2)]);
  await e.panel('listShops');
  e.handle = ({ key }) => {
    e.flags.offline = e.flags.bankDown = true;
    return good(commitRemodel(e, key));
  };
  const r = await e.change();
  assert.equal(r.ok, true, r.reason);
  assert.match(r.message, /刷新小店.*鲸联储查账/);
  assert.equal(r.myShop.shelfReady, false);
  assert.deepEqual(r.myShop.items, []);
  assert.deepEqual(r.shopPickers, {});
  assert.equal(r.money.whaleBalance, null);
  assert.doesNotMatch(await status(e), /最近余额/);
  assert.equal(e.w.state.whale.shopRemodel, undefined);
  assert.equal(e.w.state.workOutputs[0].count, 2);
  e.flags = {};
  assert.equal((await e.panel('listShops')).myShop.shopType, 'agro_shop');
  assert.equal((await queryBank(e)).balance, 80);
  assert.equal(e.reload().state.workOutputs[0].count, 2);
  assert.equal((await e.change({ reconcile: true })).ok, false);
  assert.equal(readWhaleLedger(e.dir).length, 1);
  assert.equal(e.requests.length, 1);
});

for (const viaReceipt of [false, true]) {
  for (const income of [false, true]) {
    test('转行前的查账在回执前才返回，附带查账失败 · ' + (viaReceipt ? 'GET' : 'PATCH') + (income ? ' · 有新入账' : ''), async t => {
      const e = setup(t, 'restaurant');
      e.bank.balance = e.w.bankInfo.balance = 80;
      const old = holdFirstRead(e, 'bank');
      const early = queryBank(e);
      await old.started;
      let receipt, stale;
      e.handle = async ({ key, method }) => {
        if (method === 'PATCH') {
          receipt = commitRemodel(e, key, 'drink_shop');
          if (viaReceipt) throw Error('lost after commit');
        }
        if (income) {
          e.bank.balance = 61.4;
          await queryBank(e);
        }
        old.release();
        stale = await early;
        e.flags.bankDown = true;
        return good(receipt);
      };
      if (viaReceipt) assert.equal((await e.change({ shopType: 'drink_shop' })).ok, false);
      const result = await e.change({ shopType: 'drink_shop', reconcile: viaReceipt });
      assert.equal(result.ok, true, result.reason);
      assert.equal(stale.balance, undefined);
      assert.equal(result.money.whaleBalance, income ? 61.4 : null);
      assert.equal(result.myShop.bankRefreshNeeded, !income);
      assert.match(await status(e), income ? /最近余额 61\.4 鲸/ : /鲸余额待刷新/);
      assert.equal((await e.panel('listShops')).money.whaleBalance, income ? 61.4 : null);
      e.flags.bankDown = false;
      assert.equal((await queryBank(e)).balance, income ? 61.4 : 50);
      assert.equal((await e.panel('listShops')).myShop.bankRefreshNeeded, false);
      e.reload().bankInfo = undefined;
      assert.match(await status(e), /鲸余额待刷新/);
      e.w.hubAuth = { ...e.w.hubAuth, petId: 'other' };
      assert.doesNotMatch(await status(e), /鲸余额待刷新/);
      e.w.hubAuth = { ...e.w.hubAuth, petId: 'me' };
      assert.equal((await queryBank(e)).balance, income ? 61.4 : 50);
      assert.deepEqual(e.requests.map(q => q.method), viaReceipt ? ['PATCH', 'GET'] : ['PATCH']);
      assert.deepEqual(readWhaleLedger(e.dir).map(q => [q.amount, q.balanceAfter]), [[30, 50]]);
    });
  }
}

test('转行待核时先收起供货，刷新后按当前业态供货并保留原键核对', async t => {
  const e = setup(t, 'jazz_livehouse', [stockedDrink(3)]);
  seed(e.w);
  const old = (await e.panel('listShops')).myShop;
  let receipt;
  e.handle = ({ key }) => {
    receipt = commitRemodel(e, key);
    throw Error('dropped');
  };
  const lost = await e.change();
  assert.equal(lost.ok, false);
  assert.equal(lost.myShop.shelfReady, false);
  assert.deepEqual(lost.shopPickers, {});
  assert.equal(lost.myShop.pendingShopOps[0].method, 'changeShopType');
  assert.equal(lost.myShop.items[0].stock, 3, '待核时保留旧货的核查与下架入口');
  const args = { itemName: names.produce, itemKind: 'produce', stock: 1, unitPrice: 17 };
  assert.equal((await e.post({ ...args, shelfRevision: old.shelfRevision })).ok, false);
  assert.equal(e.requests.length, 1);
  const current = await e.panel('listShops');
  assert.equal(current.myShop.shopType, 'agro_shop');
  assert.equal(current.myShop.shelfReady, true);
  assert.equal(current.myShop.pendingShopOps.length, 1);
  delete e.handle;
  const added = await e.post({ ...args, shelfRevision: current.myShop.shelfRevision,
    produceBatchKey: current.shopPickers.produce[0].batchKey });
  assert.equal(added.ok, true, added.reason);
  assert.equal(e.w.state.pantry[0].qty, 1);
  assert.equal(e.w.state.whale.shopRemodel.key, receipt.requestId);
  e.handle = () => good(receipt);
  assert.equal((await e.change({ reconcile: true })).ok, true);
  assert.deepEqual(e.requests.map(q => q.method), ['PATCH', 'POST', 'GET']);
  assert.equal(e.requests.at(-1).key, receipt.requestId);
  assert.equal(readWhaleLedger(e.dir).length, 1);
});

test('核销前在途的查账丢弃，核销后在途的自动查账不得覆盖后来手动查账', async t => {
  const e = setup(t, 'restaurant');
  const old = holdFirstRead(e, 'bank');
  const early = queryBank(e);
  await old.started;
  const latest = holdFirstRead(e, 'bank');
  e.handle = ({ key }) => good(commitRemodel(e, key));
  const pending = e.change();
  await latest.started;
  e.bank.balance = 23;
  assert.equal((await queryBank(e)).balance, 23);
  old.release();
  latest.release();
  assert.equal((await early).balance, undefined);
  assert.equal((await pending).money.whaleBalance, 23);
  assert.equal(e.requests.length, 1);
});

test('已核销后读取期间切换身份，不写入后一个店主的店况和余额', async t => {
  const e = setup(t, 'restaurant');
  e.handle = ({ key }) => {
    e.read = () => {
      e.w.hubAuth = { ...e.w.hubAuth, petId: 'other' };
      e.w.bankInfo = { ...e.bank, balance: 222 };
    };
    return good(commitRemodel(e, key));
  };
  const r = await e.change();
  assert.equal(r.ok, true);
  assert.match(r.message, /切换/);
  assert.equal(r.myShop.shopId, undefined);
  assert.equal(e.w.bankInfo.balance, 222);
  assert.equal(e.w.myShopCache, null);
  assert.equal(e.requests.length, 1);
  assert.equal(readWhaleLedger(e.dir).length, 1);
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
