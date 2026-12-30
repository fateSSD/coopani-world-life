import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { assertWageSnapshot } from './fixtures/wage-contract.mjs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import {
  WORKBENCH_RECIPES, RECIPES, freshState, normalize, advance, applyAct, applyUseWorkOutput,
  applyUseSpecialty, applyEatCookedDish, applyShopVisitEffects,
  listCabinetCandidates, applyCabinetPlace, enrichWorkOutputForUi,
  addWorkOutputEntry, addWorkOutput, normWorkOutputs,
  checkConsumeGuards, checkDrinkEnergyCooldown, classifyWorkOutputConsume, resolveWorkOutputEffect,
  recordUsageReceiptOnComplete, finishPendingMeal, finishPendingConsume, startSnackDrinkActivity,
  buildOverworkEnergyWarning, evaluateStallPlan, applyActiveItemBuff,
} from '../src/state.ts';
import { applyCookRecipe, applyWorkbenchCraft } from '../src/recipes.ts';
import { addCookedDishEntry, cookedDishStackKey, normCookedDishes } from '../src/farm.ts';
import { qualityBuff, scaleItemMoodDelta } from '../src/item-effects.ts';
import { JOB_OUTPUT_CATALOG, marketCatalogOf, marketQuality, OUTPUT_QUALITY_META } from '../src/town-life.ts';
import { buildShopListingRecipeMeta, describeShopItemEffect, formatItemValuePitch } from '../src/fish-shop.ts';
import { readWhaleLedger, readLedgerV2, appendLedgerV2Strict } from '../src/ledger.ts';
import { FESTIVAL_RECIPES, DUMPLING_RECIPE_ID, WHOLE_FISH_RECIPE_ID } from '../src/festival-recipes.ts';
import { normWhale } from '../src/whale.ts';

const nativeFetch = globalThis.fetch;
const NOW = new Date('2026-12-26T10:00:00+08:00');
const HUB_URL = 'https://hub.fooddrink.test';
const silentHost = {
  log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
  pushEvent: async (e) => ({ ...e, blobs: [], cursor: 1 }),
  pushDeferred() {},
  broadcastState() {},
  store: {},
  drainPendingEvents: async () => [],
};

function jsonRes(data, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, data }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
function errRes(status, code) {
  return new Response(JSON.stringify({ ok: false, error: { code, message: code } }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
function bankStub(balance = 500) {
  return {
    balance, todayBuyUsed: 0, todayBuyLimit: 9999, todaySellUsed: 0, todaySellLimit: 9999, deposits: [],
    barometer: {
      exchangeRate: 1, buyFeeRate: 0.05, sellFeeRate: 0.1, marketTaxRate: 0.05,
      depositRates: { d7: 0.01, d30: 0.02 }, cpiIndex: 100, updatedAt: NOW.toISOString(),
    },
  };
}

const customDrinkName = '黑枸杞蜂蜜茶';
const customDrinkSnap = {
  schemaVersion: 1, kind: 'drink', name: customDrinkName, effectSummary: '私房黑枸杞清甜',
  customRecipe: true,
  buff: {
    buffId: 'buff_np_goji', slot: 'aroma_drink', durationHours: 8, summary: '黑枸杞清甜：夜间衰减-7%',
    modifiers: { nightDecayRelief: 0.048 },
  },
};

function hubShopFixture() {
  return [
    {
      id: 'shp_meal', ownerPetId: 'pet_a', ownerName: '阿汤', townId: 'lanzhou-reedpond', townName: '兰州',
      name: '砂锅汤铺', shopType: 'restaurant', shopTypeName: '餐厅', sizeTier: 'small', status: 'open',
      starRating: 4, maxSlots: 6,
      items: [
        { id: 'shi_meal', shopId: 'shp_meal', itemName: '番茄鸡蛋汤', itemKind: 'main_meal', quality: 'good', unitPrice: 20, stock: 9, meta: {} },
        { id: 'shi_unknown_meal', shopId: 'shp_meal', itemName: '无名炖锅', itemKind: 'main_meal', quality: 'good', unitPrice: 18, stock: 9, meta: { foodGain: 5 } },
        { id: 'shi_coldbrew', shopId: 'shp_meal', itemName: '蜜桃蓝莓冷萃果茶', itemKind: 'drink', quality: 'fine', unitPrice: 16, stock: 9, meta: { jobId: 'wb_fruit_coldbrew' } },
        { id: 'shi_custom', shopId: 'shp_meal', itemName: customDrinkName, itemKind: 'drink', quality: 'fine', unitPrice: 20, stock: 9, meta: { customRecipe: true, recipeSnapshot: customDrinkSnap } },
      ],
    },
  ];
}

function makeHubWorld(t, opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'life-pacing-'));
  const origFetch = globalThis.fetch;
  const state = {
    visits: [],
    trades: [],
    usedCalls: [],
    orders: 0,
    shops: opts.shops ?? hubShopFixture(),
    failUsed: false,
    onVisit: opts.onVisit,
    onTrade: opts.onTrade,
    listing: opts.listing ?? {
      id: 'lst_leg', itemName: '蜜桃蓝莓冷萃果茶', category: 'food', sellerName: '阿茶', sellerPetId: 'pet_other',
      townId: 'lanzhou-reedpond', townName: '兰州', stockLeft: 5, unitPrice: 18, estimatedShippingFee: 6,
      expiresAt: '2027-01-01T00:00:00Z', meta: {},
    },
  };
  let settledWhale = false;
  const world = new LifeWorld({
    cfg: {
      ...LIFE_DEFAULTS(), enabled: true, hubUrl: HUB_URL, hubTownId: 'lanzhou-reedpond',
      weatherMode: 'builtin', dlcEstateEnabled: false,
    },
    dataDir: dir, botName: '测试鱼', now: () => NOW,
  });
  world.host = silentHost;
  world.hubAuth = { schema: 1, hubUrl: world.activeHubUrl(), petId: 'pet_me', displayName: '测试鱼',
    token: 'tok-me', updatedAt: NOW.toISOString() };
  world.ensureCouponRedeemCapability = async () => ({ ok: true });
  if (opts.legacyProbe) {
    world.state.whale = { ...(world.state.whale ?? {}), marketCurrency: undefined };
  }
  globalThis.fetch = async (input, init = {}) => {
    const u = new URL(String(input));
    const method = String(init.method || 'GET').toUpperCase();
    const path = u.pathname;
    if (u.origin !== HUB_URL) throw new Error(`unexpected origin ${u.origin}`);
    if (path === '/v1/whale-bank/info') {
      if (opts.legacyProbe) return errRes(404, 'NOT_FOUND');
      return jsonRes(bankStub(500));
    }
    if (path === '/v1/shops' && method === 'GET') {
      if (u.searchParams.get('mine') === '1') return jsonRes({ shops: [], total: 0 });
      return jsonRes({ shops: state.shops, total: state.shops.length, scope: 'all', towns: [{ townId: 'lanzhou-reedpond', townName: '兰州', count: state.shops.length }] });
    }
    if (path === '/v1/shops/gigs') return jsonRes({ gigs: [] });
    const vm = /^\/v1\/shops\/([^/]+)\/visit$/.exec(path);
    if (vm && method === 'POST') {
      const shopId = decodeURIComponent(vm[1]);
      const body = JSON.parse(String(init.body || '{}'));
      state.visits.push({ shopId, body, key: new Headers(init.headers || {}).get('Idempotency-Key') });
      if (state.onVisit) await state.onVisit(state.visits.length, { shopId, body, world });
      const shop = state.shops.find((s) => s.id === shopId);
      const item = shop.items.find((it) => it.id === body.itemId);
      const total = item.unitPrice * body.qty;
      state.orders += 1;
      const receipt = {
        orderId: `ord_shop_${state.orders}`, shopId, shopName: shop.name, shopType: shop.shopType,
        shopTypeName: shop.shopTypeName, itemId: item.id, itemName: item.itemName, itemKind: item.itemKind,
        quality: item.quality, qty: body.qty, totalWhale: total, unitPrice: item.unitPrice,
        originalUnitPrice: item.unitPrice, discountedUnit: item.unitPrice,
        buyerWhaleBalance: 500 - total * state.orders, makerName: shop.ownerName,
        stampCount: state.orders, isRegular: false,
        couponApplied: Boolean(body.couponId), meta: item.meta ?? {},
      };
      return jsonRes(receipt);
    }
    if (path === '/v1/market/orders/settle') return jsonRes({ settled: 0 });
    const um = /^\/v1\/market\/orders\/([^/]+)\/used$/.exec(path);
    if (um && method === 'POST') {
      const orderId = decodeURIComponent(um[1]);
      if (state.failUsed) throw new Error('used network down');
      state.usedCalls.push(orderId);
      return jsonRes({ ok: true });
    }
    if (path === '/v1/market/listings' && method === 'GET') {
      return jsonRes({ listings: state.listing.stockLeft > 0 ? [state.listing] : [] });
    }
    if (path === '/v1/market/listings' && method === 'POST') return jsonRes({ key: 'x' });
    const tm = /^\/v1\/market\/listings\/([^/]+)\/trade$/.exec(path);
    if (tm && method === 'POST') {
      const body = JSON.parse(String(init.body || '{}'));
      state.trades.push({ listingId: decodeURIComponent(tm[1]), body, key: new Headers(init.headers || {}).get('idempotency-key') });
      if (state.onTrade) {
        const custom = await state.onTrade(state.trades.length, { world, body });
        if (custom) return custom;
      }
      const l = state.listing;
      return jsonRes({
        id: `ord_stall_${state.trades.length}`, listingId: l.id, itemName: l.itemName, qty: body.qty,
        itemSubtotal: l.unitPrice * body.qty, shippingFee: l.estimatedShippingFee,
        buyerTotal: l.unitPrice * body.qty + l.estimatedShippingFee, buyerWhaleBalance: 400,
        effectsSnapshot: {}, payCurrency: l.meta?.payCurrency, metaSnapshot: l.meta,
      });
    }
    if (path === '/v1/market/orders') return jsonRes({ orders: [] });
    if (path === '/v1/market/errands' || path === '/v1/errands') return jsonRes({ errands: [] });
    if (path === '/v1/social/visits/unclaimed') return errRes(404, 'NOT_FOUND');
    if (path === '/v1/social/conversations') return jsonRes({ conversations: [] });
    if (path === '/v1/towns/lanzhou-reedpond/residents') return jsonRes({ residents: [] });
    if (path === '/v1/towns/lanzhou-reedpond') return jsonRes({ id: 'lanzhou-reedpond', name: '兰州', streets: ['南滨河路'], buffs: {} });
    if (path === '/v1/towns') return jsonRes({ towns: [{ id: 'lanzhou-reedpond', name: '兰州' }] });
    if (path === '/v1/core/catalog/snapshot') return jsonRes({ version: 1, items: [], jobs: [] });
    if (path === '/v1/inbox/sync') return jsonRes({ events: [] });
    if (path === '/v1/shops') return jsonRes({ shops: [] });
    return jsonRes({});
  };
  t.after(() => {
    globalThis.fetch = origFetch;
    try { world.stop?.(); } catch { /* ignore */ }
    rmSync(dir, { recursive: true, force: true });
  });
  const buy = (args = {}) => world.tools().find((x) => x.name === 'life_buy').handler(args);
  const stall = (args = {}) => world.tools().find((x) => x.name === 'life_stall').handler(args);
  const itemUse = (args = {}) => world.tools().find((x) => x.name === 'life_item_use').handler(args);
  return { world, dir, state, buy, stall, itemUse };
}

function shopCraft(itemName, quality, source) {
  const meta = buildShopListingRecipeMeta({
    itemName, itemKind: 'craft', quality, itemMeta: source, workbenchCatalog: WORKBENCH_RECIPES, dishCatalog: RECIPES,
  });
  return { id: 'shi_demo', shopId: 'shp_demo', itemName, itemKind: 'craft', quality, unitPrice: 111, stock: 1, meta: { ...source, ...meta } };
}

function craftShop(item) {
  return {
    id: item.shopId, name: '合成小店', shopType: 'craft_studio', shopTypeName: '手工艺坊', status: 'open',
    townId: 'lanzhou-reedpond', ownerPetId: 'pet_demo', ownerName: '合成店主', starRating: 4, myStampCount: 0, items: [item],
  };
}

test('街坊珍藏角 · 小店职业副产预览与实际纪念手作一致，拒放不扣货，自用只生效一次', async (t) => {
  const item = shopCraft(JOB_OUTPUT_CATALOG.linen_embroidery.name, 'masterwork', { jobId: 'linen_embroidery', isWorkbench: false });
  const { world, dir, state, buy, stall, itemUse } = makeHubWorld(t, { shops: [craftShop(item)] });
  const decor = world.state.homeDecor;
  decor.ownedIds.push('lr_cabinet_honor');
  decor.placed['living_room.furniture'] = 'lr_cabinet_honor';
  decor.honorCabinet = Array.from({ length: 6 }, (_, i) => ({ id: 'cert-' + i, kind: 'certificate', title: '合成证书' + i }));
  decor.neighborCollection = [{ id: 'kept', kind: 'work_output', title: '合成藏品', quality: 'exquisite' }];
  const assets = () => [world.state.workOutputs, world.state.homeDecor, world.state.money];
  const original = structuredClone(assets());
  const list = await stall({ action: 'shop', shop: { op: 'list' } });
  const street = await buy();
  const panel = await world.webUi().invoke('career', 'snapshot', [{ passive: true }]);
  const summary = panel.townShops[0].items[0].effectSummary;
  assert.equal(state.visits.length + state.trades.length + readWhaleLedger(dir).length, 0);
  assert.deepEqual(assets(), original);
  const purchase = await buy({ source: 'shop', itemId: item.id });
  assert.match(purchase.text, /花 111 鲸联券.*小店纪念手作.*不可转卖/);
  assert.doesNotMatch(purchase.text, /可入|永久/);
  const [wo] = world.state.workOutputs;
  assert.equal(wo.jobId, 'shop-souvenir-shp_demo');
  assert.deepEqual([wo.quality, wo.count, wo.nonResellable, wo.makerName], ['exquisite', 1, true, '合成店主']);
  const inventory = await itemUse({ mode: 'list' });
  assert.match(inventory.text, /惬意\+3 自豪\+2 · 旅途便携/);
  assert.match(inventory.text, /展位#6\/6[\s\S]*展位#1\/3[\s\S]*可入角：\n暂无/);
  const before = structuredClone(assets());
  const rejected = await itemUse({ mode: 'cabinet', item_id: wo.id });
  assert.equal(rejected.errorCode, 'NOT_DISPLAYABLE', rejected.text);
  assert.deepEqual(assets(), before);
  assert.equal(world.store.load(NOW).state.workOutputs[0].count, 1);
  const enjoy = () => itemUse({ mode: 'enjoy', item_id: wo.id });
  assert.match((await enjoy()).text, /惬意\+3 自豪\+2/);
  assert.match((await enjoy()).text, /没找到|空着/);
  assert.equal(world.store.load(NOW).state.workOutputs.length, 0);
  assert.equal(state.visits.length, 1);
  assert.deepEqual(readWhaleLedger(dir).map(r => [r.source, r.amount]), [['shop_buy', 111]]);
  for (const text of [list.text, street.text, summary]) {
    assert.doesNotMatch(text, /可入|珍藏提示|永久/);
    assert.match(text, /惬意\+3 自豪\+2 · 旅途便携/);
  }
});

test('街坊珍藏角 · 工坊画册和摊位职业明信片都能安放、读档、撤下，保留来源和绑定', async (t) => {
  const book = WORKBENCH_RECIPES.find(w => w.id === 'wb_photo_city_photobook');
  const item = shopCraft(book.name, 'fine', { jobId: book.id, isWorkbench: true });
  const listing = {
    id: 'lst_card', itemName: JOB_OUTPUT_CATALOG.cd_panda_photo_guide.name, category: 'photo',
    sellerPetId: 'pet_card', sellerName: '合成摊主', townId: 'lanzhou-reedpond',
    stockLeft: 1, unitPrice: 70, estimatedShippingFee: 0, meta: { quality: 'masterwork', payCurrency: 'whale' },
  };
  const { world, buy, itemUse } = makeHubWorld(t, { shops: [craftShop(item)], listing });
  const street = await buy();
  const panel = await world.webUi().invoke('career', 'snapshot', [{ passive: true }]);
  const shelf = panel.townShops[0].items[0].effectSummary;
  const stall = panel.otherStalls.find(s => s.id === listing.id);
  for (const [args, jobId, quality, maker] of [
    [{ source: 'shop', itemId: item.id }, book.id, 'fine', '合成店主'],
    [{ source: 'stall', stall_id: listing.id }, 'cd_panda_photo_guide', 'exquisite', listing.sellerName],
  ]) {
    const receipt = await buy(args);
    const wo = world.state.workOutputs.find(w => w.jobId === jobId);
    assert.ok(wo, receipt.text);
    assert.equal(wo.quality, quality);
    assert.ok((await itemUse({ mode: 'list' })).text.split('可入角：')[1].includes(wo.id));
    assert.equal((await itemUse({ mode: 'cabinet', item_id: wo.id })).ok, true);
    const saved = () => world.store.load(NOW).state.workOutputs.find(w => w.id === wo.id);
    assert.equal(saved().lockedInCabinet, true);
    assert.equal((await itemUse({ mode: 'uncabinet', item_id: wo.id })).ok, true);
    const back = saved();
    assert.ok(!back.lockedInCabinet && back.nonResellable && back.count === 1);
    assert.equal(back.makerName, maker);
    assert.equal(back.orderId, wo.orderId);
  }
  assert.equal(street.text.match(/★可入客厅珍藏角/g)?.length, 2);
  assert.match(street.text, /珍藏提示/);
  assert.doesNotMatch(street.text, /永久|封顶\+3/);
  assert.match(shelf, /108h.*郁闷抗性 \+22%.*折合.*可入客厅珍藏角/);
  assert.match(stall.workbenchEffectText, /可入客厅珍藏角/);
  for (const wo of world.state.workOutputs) assert.match(enrichWorkOutputForUi(wo).buffSummary, /可入街坊珍藏角/);
});

test('街坊珍藏角 · 来源、品质、效果缺一不可，不能从同名或快照文案推断', () => {
  const price = { price: 111, currencyUnit: '鲸', quality: 'fine' };
  assert.equal(formatItemValuePitch({ ...price, isNeighborCraft: true }), '');
  assert.equal(formatItemValuePitch({ ...price, canDisplayInCabinet: true }), '');
  const book = WORKBENCH_RECIPES.find(w => w.id === 'wb_photo_city_photobook');
  const pillow = WORKBENCH_RECIPES.find(w => w.id === 'wb_goose_pillow');
  const snap = { name: book.name, kind: 'craft', customRecipe: true, effectSummary: '★可入客厅珍藏角 · 虚假增益' };
  for (const meta of [
    null, [], { isWorkbench: 'false' }, { jobId: 42 }, { recipeSnapshot: [] }, { recipeSnapshot: { kind: 'drink', name: book.name } },
    { sourceKind: 'custom_craft' }, { recipeNsId: 'mod:demo' }, { sourceName: pillow.name },
  ]) {
    assert.doesNotMatch(describeShopItemEffect({ itemKind: 'craft', itemName: book.name, quality: 'fine', meta }), /可入/);
  }
  for (const [name, quality, meta, expected] of [
    [book.name, 'masterwork', undefined, true],
    [book.name, 'fine', { jobId: book.id }, true],
    [book.name, 'good', { jobId: book.id }, false],
    [book.name, 'normal', {}, false],
    [book.name, 'invalid', {}, false],
    [book.name, 'fine', { isWorkbench: false }, false],
    [book.name, 'fine', { jobId: 'unknown' }, false],
    [book.name, 'fine', { jobId: pillow.id }, false],
    [book.name, 'fine', { customRecipe: true }, false],
    [book.name, 'fine', { jobId: book.id, recipeSnapshot: snap }, false],
    [book.name, 'fine', { recipeSnapshot: { ...snap, customRecipe: false } }, true],
    [pillow.name, 'masterwork', { jobId: pillow.id }, false],
    ['合成手作', 'fine', { jobId: 123, recipeSnapshot: [] }, false],
    [JOB_OUTPUT_CATALOG.linen_embroidery.name, 'fine', {}, false],
  ]) {
    const item = { itemName: name, itemKind: 'craft', quality, meta };
    const original = structuredClone(item);
    const text = describeShopItemEffect(item, WORKBENCH_RECIPES);
    assert.deepEqual(item, original);
    const s = freshState(NOW);
    applyShopVisitEffects(s, { ...item, shopId: 'demo', makerName: ' ', totalWhale: 111, qty: 1, workbenchCatalog: WORKBENCH_RECIPES }, NOW);
    const [wo] = s.workOutputs;
    const ui = enrichWorkOutputForUi(wo);
    assert.equal(/可入街坊珍藏角/.test(ui.effectSummary), expected);
    assert.equal(Boolean(ui.displayableInCabinet), false, '街坊货不标可入荣誉展柜');
    assert.equal(listCabinetCandidates(s, 'neighbor').length, Number(expected), text);
    assert.equal(applyCabinetPlace(s, 'neighbor', wo.id, NOW).ok, expected, text);
    assert.equal(/可入客厅珍藏角/.test(text), expected, text);
    assert.doesNotMatch(text, /虚假增益|永久|可入展柜/);
    if (!expected) assert.doesNotMatch(ui.effectSummary, /可入/);
    assert.ok(text.includes(ui.effectSummary.split(' · 可入')[0]), text);
  }
});

test('街坊珍藏角 · 摊位分类、高品质、自己的摊位和自创工坊选货都不能单独触发标记', async (t) => {
  const { world, state, buy } = makeHubWorld(t, { shops: [] });
  const book = WORKBENCH_RECIPES.find(w => w.id === 'wb_photo_city_photobook');
  const pillow = WORKBENCH_RECIPES.find(w => w.id === 'wb_goose_pillow');
  for (const [itemName, category, quality, isMine = false] of [
    ['黄心土豆', 'produce', 'fine'], ['合成摄影', 'photo', 'masterwork'], [pillow.name, 'craft', 'fine'],
    [book.name, 'photo', 'good'], [book.name, 'photo', 'fine', true],
  ]) {
    Object.assign(state.listing, { itemName, category, isMine, sellerPetId: isMine ? 'pet_me' : 'pet_other', meta: { quality, payCurrency: 'whale' } });
    const street = (await buy()).text;
    assert.ok(street.includes(itemName), street);
    assert.doesNotMatch(street, /可入|珍藏提示|永久/);
  }
  const catalog = world.getWorkshopCatalog();
  const mod = { id: 'demo', nsId: 'mod:demo', modId: 'personal_notebook', kind: 'workbench', name: book.name,
    station: 'photo', itemEffect: book.effect, ingredients: [], materialCostOwnCash: 1, baseSellPrice: 10 };
  world.getWorkshopCatalog = () => ({ ...catalog, recipes: [mod] });
  for (const jobId of [book.id, mod.nsId]) {
    addWorkOutputEntry(world.state.workOutputs, { jobId, name: book.name, jobName: book.stationLabel, domain: book.domain,
      quality: 'fine', qualityLabel: '精品', value: 10, createdAt: NOW.toISOString(), source: 'craft' });
  }
  const { craft } = (await world.webUi().invoke('career', 'snapshot', [{ passive: true }])).shopPickers;
  assert.match(craft.find(w => w.jobId === book.id).effectSummary, /可入客厅珍藏角/);
  const custom = craft.find(w => w.jobId === mod.nsId).effectSummary;
  assert.match(custom, /自定义配方.*小店纪念手作/);
  assert.doesNotMatch(custom, /可入|郁闷抗性/);
  assert.equal(state.visits.length + state.trades.length, 0);
});

test('街坊珍藏角 · 满位或外出只阻止当前安放，不影响商品资格', async (t) => {
  const book = WORKBENCH_RECIPES.find(w => w.id === 'wb_photo_city_photobook');
  const item = shopCraft(book.name, 'fine', { jobId: book.id, isWorkbench: true });
  const { world, dir, buy, itemUse } = makeHubWorld(t, { shops: [craftShop(item)] });
  world.state.homeDecor.neighborCollection = Array.from({ length: 3 }, (_, i) => ({
    id: 'kept-' + i, kind: 'work_output', title: '合成藏品' + i, quality: 'fine',
  }));
  const street = (await buy()).text;
  assert.match(street, /可入客厅珍藏角.*居家陈列.*上限\+5/);
  assert.doesNotMatch(street, /珍藏提示/);
  await buy({ source: 'shop', itemId: item.id });
  const [wo] = world.state.workOutputs;
  const place = () => itemUse({ mode: 'cabinet', item_id: wo.id });
  assert.match((await itemUse({ mode: 'list' })).text, /满格，可传 replace_id/);
  assert.equal((await place()).errorCode, 'CABINET_FULL');
  world.state.homeDecor.neighborCollection = [];
  writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
    schemaVersion: 1, phase: 'traveling', updatedAt: NOW.toISOString(), clock: { worldNow: NOW.toISOString(), speed: 1 },
    city: { name: '北京', id: 'beijing', timezone: 'Asia/Shanghai' }, leg: { toName: '北京' },
  }));
  assert.match((await place()).text, /回家后再安放/);
  assert.equal(world.state.workOutputs[0].count, 1);
  assert.equal(readWhaleLedger(dir).length, 1);
});

test('① 两阶段短事务：旧挂单复用、写盘失败可原 key 重试、鲸/元账确定性队列与 io_error 恢复', async (t) => {
  const ctx = makeHubWorld(t);
  const { world, state, buy, dir } = ctx;
  // 旧挂单（旧字段 stallId=商品ID/shopId=店ID，带原 fromAdId/券/币种）升级复用，不二次预扣/不换 key
  world.state.whale = {
    ...(world.state.whale ?? {}),
    purchase: {
      owner: `${HUB_URL}|pet_me`, key: 'legacy-pending-key', stallId: 'shi_custom', shopId: 'shp_meal',
      qty: 1, currency: 'whale', fromAdId: 'ad_old', couponId: 'cp_old', generation: 999,
    },
  };
  const r1 = await buy({ source: 'shop', item: 'shi_custom', couponId: 'cp_old', fromAdId: 'ad_old' });
  assert.match(r1.text, /已打包入作品仓/);
  assert.equal(state.visits.length, 1);
  assert.equal(state.visits[0].key, 'legacy-pending-key', '复用旧挂单原 key 与原券/来源');
  assert.equal(state.visits[0].body.couponId, 'cp_old');
  assert.equal(world.state.whale.purchase, undefined, '事务 1 清挂单');
  assert.equal(world.state.workOutputs.length, 1);
  assert.equal(world.state.workOutputs[0].source, 'shop');
  assert.equal(world.state.workOutputs[0].nonResellable, true);
  assert.equal(world.state.workOutputs[0].shopDrinkSnapshot.buff.buffAlreadyQualityScaled, true);
  const whaleLines = readWhaleLedger(dir, 20);
  assert.equal(whaleLines.length, 1, '鲸账落盘一次');
  assert.equal(whaleLines[0].id, `whale-shop-buy-${'ord_shop_1'}`, '鲸账固定原订单 ID，重放同 ID');
  assert.equal(world.state.whale.pendingLedger, undefined, '刷盘成功后清待记队列');

  // 事务 1 写盘失败：草稿丢弃、保留挂单、不返回成功/不回执；恢复后同 key 重试仅交一批货
  const ctx2 = makeHubWorld(t);
  const realPersist = ctx2.world.persistState.bind(ctx2.world);
  let failedOnce = false;
  ctx2.world.persistState = (s) => {
    if (!failedOnce && s.workOutputs.length > 0 && !s.whale?.purchase) { failedOnce = true; throw new Error('disk full'); }
    return realPersist(s);
  };
  const fail1 = await ctx2.buy({ source: 'shop', item: 'shi_coldbrew' });
  assert.match(fail1.text, /写入失败|落盘失败/);
  assert.equal(ctx2.world.state.workOutputs.length, 0, '写盘失败禁止交货');
  assert.ok(ctx2.world.state.whale?.purchase?.key, '保留原挂单可按原 key 重试');
  assert.equal(ctx2.world.state.usageReceiptRecordedKeys?.length ?? 0, 0, '禁止提前记录消费回执');
  ctx2.world.persistState = realPersist;
  const retry = await ctx2.buy({ source: 'shop', item: 'shi_coldbrew' });
  assert.match(retry.text, /已打包入作品仓/);
  assert.equal(ctx2.state.visits.length, 2);
  assert.equal(ctx2.state.visits[0].key, ctx2.state.visits[1].key, '重试保持原 key');
  assert.equal(ctx2.world.state.workOutputs.length, 1, '重试后仅一批货');
  assert.equal(ctx2.world.state.whale.purchase, undefined);

  // 鲸账写盘未刷前崩溃：重启后按固定 ID/内容补刷一次，不双记
  const ctx3 = makeHubWorld(t);
  ctx3.world.flushPendingWhaleLedger = () => {};
  await ctx3.buy({ source: 'shop', item: 'shi_meal' });
  assert.equal(ctx3.world.state.whale.pendingLedger?.length, 1, '待记鲸账同状态落盘');
  assert.equal(ctx3.world.state.whale.pendingLedger[0].id, 'whale-shop-buy-ord_shop_1');
  assert.equal(readWhaleLedger(ctx3.dir, 20).length, 0, '崩溃前尚未刷账本文件');
  const reloaded = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: HUB_URL, hubTownId: 'lanzhou-reedpond', weatherMode: 'builtin', dlcEstateEnabled: false },
    dataDir: ctx3.dir, botName: '测试鱼', now: () => NOW,
  });
  reloaded.host = silentHost;
  reloaded.flushPendingWhaleLedger();
  assert.equal(readWhaleLedger(ctx3.dir, 20).length, 1, '重启补刷一次');
  assert.equal(reloaded.state.whale?.pendingLedger, undefined);
  // 已写成功但清队列前再崩：重放 append 识别 duplicate，不追加第二行
  reloaded.state.whale = { ...(reloaded.state.whale ?? {}), pendingLedger: [{ id: 'whale-shop-buy-ord_shop_1', ts: NOW.toISOString(), kind: 'expense', amount: 20, source: 'shop_buy' }] };
  reloaded.flushPendingWhaleLedger();
  assert.equal(readWhaleLedger(ctx3.dir, 20).length, 1, '同 ID 同内容重放不双记');

  // 元账（旧服摊位元结算）：待记流水固定原 ID/时间戳/余额快照；io_error 保留队列，恢复后补刷一次
  const ctx4 = makeHubWorld(t, { legacyProbe: true });
  ctx4.world.state.money.ownCash = 100;
  ctx4.world.state.money.cash = 100;
  ctx4.world.flushPendingCashLedger = () => {};
  const bought = await ctx4.buy({ source: 'stall', stallId: 'lst_leg', quantity: 1 });
  assert.match(bought.text, /花了 24 元|实付/);
  const q = ctx4.world.state.pendingCashLedger;
  assert.equal(q?.length, 1, '元账待记入状态队列');
  assert.equal(q[0].id, 'buy-ord_stall_1', '元账固定原订单 ID');
  assert.equal(q[0].ownDelta, -24);
  assert.equal(q[0].ownAfter, 76, '余额快照同次事务记录');
  // 同 ID 重放幂等不双记；账本路径异常（目录占位）→ io_error 保留队列不丢货不重扣，恢复后补刷一次
  const firstWrite = appendLedgerV2Strict(ctx4.dir, q[0]);
  assert.equal(firstWrite.ok, true);
  assert.equal(firstWrite.idempotent, false);
  const idem = appendLedgerV2Strict(ctx4.dir, q[0]);
  assert.equal(idem.ok, true);
  assert.equal(idem.idempotent, true);
  assert.equal(readLedgerV2(ctx4.dir, 20).filter((r) => r.id === 'buy-ord_stall_1').length, 1);
  const ledgerFile = join(ctx4.dir, 'life-ledger.jsonl');
  const ledgerBak = join(ctx4.dir, 'life-ledger.jsonl.bak1');
  renameSync(ledgerFile, ledgerBak);
  mkdirSync(ledgerFile);
  ctx4.world.state.pendingCashLedger = [q[0]];
  const realFlush = Object.getPrototypeOf(ctx4.world).flushPendingCashLedger;
  realFlush.call(ctx4.world, 100);
  assert.equal(ctx4.world.state.pendingCashLedger?.length, 1, '账本 io_error 保留待记队列');
  assert.equal(ctx4.world.state.money.ownCash, 76, 'io_error 不重复扣款');
  rmSync(ledgerFile, { recursive: true, force: true });
  renameSync(ledgerBak, ledgerFile);
  realFlush.call(ctx4.world, 100);
  assert.equal(ctx4.world.state.pendingCashLedger, undefined, '恢复后幂等补刷清队列');
  assert.equal(readLedgerV2(ctx4.dir, 20).filter((r) => r.id === 'buy-ord_stall_1').length, 1, '补刷不双记');
});

test('② 并发状态引用替换、事务 2 写失败与摊位售罄重试：一笔账一批货最多一个活动', async (t) => {
  // 事务在途时替换 this.state：事务 1 必须读当前最新 state 清挂单并只交货一次
  let replaced = false;
  const ctx = makeHubWorld(t, {
    onVisit: async (_n, { world }) => {
      if (!replaced) {
        replaced = true;
        const backup = structuredClone(world.state);
        world.state = backup; // 模拟并发写入失败回滚替换 state 对象引用
      }
    },
  });
  const r = await ctx.buy({ source: 'shop', item: 'shi_coldbrew' });
  assert.match(r.text, /已打包入作品仓/);
  assert.equal(ctx.world.state.workOutputs.length, 1, '替换后的当前 state 仍只交一批货');
  assert.equal(ctx.world.state.whale.purchase, undefined);
  assert.equal(ctx.world.state.usageReceiptRecordedKeys?.length ?? 0, 0);

  // 事务 2（use_now 启动活动）写盘失败：事务 1 货仍保留，零活动零回执
  const ctx2 = makeHubWorld(t);
  const origPersist = ctx2.world.persistState.bind(ctx2.world);
  ctx2.world.persistState = (s) => {
    if (s.activity && s.activity.id === 'snack_drink') throw new Error('txn2 disk full');
    return origPersist(s);
  };
  const r2 = await ctx2.buy({ source: 'shop', itemId: 'shi_coldbrew', use_now: true });
  assert.match(r2.text, /已打包入作品仓/);
  assert.match(r2.text, /当场即用未成/);
  assert.equal(ctx2.world.state.workOutputs.length, 1, '事务 1 货安全带保留');
  assert.equal(ctx2.world.state.activity, null, '事务 2 失败零活动');
  ctx2.world.persistState = origPersist;
  // 重新发起独立第二次消费（use_now 重试/手动即用）可从仓内精确扣 1
  const u = applyUseWorkOutput(ctx2.world.state, ctx2.world.state.workOutputs[0].id, 'consume', NOW, {});
  assert.equal(u.ok, true, u.reason);
  assert.equal(ctx2.world.state.activity.id, 'snack_drink');
  assert.equal(ctx2.world.state.workOutputs.length, 0, '短读条启动即扣 1 份，余 0 行移除');

  // 摊位售罄：409 清理预扣，重试新单仅成功一次、一批货
  const ctx3 = makeHubWorld(t, { legacyProbe: true });
  ctx3.world.state.money.ownCash = 100;
  ctx3.world.state.money.cash = 100;
  let first = true;
  ctx3.state.onTrade = async () => {
    if (first) { first = false; return errRes(409, 'SOLD_OUT'); }
    return null;
  };
  const soldOut = await ctx3.buy({ source: 'stall', stallId: 'lst_leg', quantity: 1 });
  assert.match(soldOut.text, /没买成|售罄|SOLD_OUT/);
  assert.equal(ctx3.world.state.whale.purchase, undefined, '售罄清理挂单');
  assert.equal(ctx3.world.state.money.ownCash, 100, '售罄退回预扣');
  const okBuy = await ctx3.buy({ source: 'stall', stallId: 'lst_leg', quantity: 1 });
  assert.match(okBuy.text, /买了|实付|花了/);
  assert.equal(ctx3.state.trades.length, 2);
  assert.equal(ctx3.state.trades[0].key === ctx3.state.trades[1].key, false, '售罄清理旧挂单后重试为全新挂单键');
  assert.equal(ctx3.world.state.money.ownCash, 76);
});

test('③ 熟食打包、低饱腹 0/5 保真分堆与 20 分钟实际增量一致', () => {
  const dishes = [];
  const a = addCookedDishEntry(dishes, {
    recipeId: 'stall-food-x', name: '低饱腹测试菜', qty: 1, unitCost: 5, foodGain: 0, funGain: 0,
    tier: 'simple', quality: 'common', cookedAt: NOW.toISOString(), nonResellable: true, skipMealBuff: true, source: 'stall', orderId: 'o1',
  });
  const b = addCookedDishEntry(dishes, {
    recipeId: 'stall-food-x', name: '低饱腹测试菜', qty: 1, unitCost: 5, foodGain: 5, funGain: 0,
    tier: 'simple', quality: 'common', cookedAt: NOW.toISOString(), nonResellable: true, skipMealBuff: true, source: 'stall', orderId: 'o1',
  });
  assert.notEqual(a.id, b.id, '卷心菜 0/5 分堆键含单份效果');
  assert.equal(dishes.length, 2);
  const reloaded = normCookedDishes(JSON.parse(JSON.stringify(dishes)));
  assert.equal(reloaded.find((d) => d.id === a.id)?.foodGain, 0, 'foodGain=0 保真不变 35');
  assert.equal(reloaded.find((d) => d.id === b.id)?.foodGain, 5, 'foodGain=5 保真不变 10');

  const inc = (foodGain) => {
    const st = freshState(NOW);
    st.vitals.food = 50;
    st.cookedDishes = [{
      id: `cd-${foodGain}`, recipeId: 'stall-food-x', name: `低饱腹${foodGain}`, qty: 1, unitCost: 5,
      foodGain, funGain: 0, tier: 'simple', quality: 'common', cookedAt: NOW.toISOString(),
      nonResellable: true, skipMealBuff: true, source: 'stall',
    }];
    const r = applyEatCookedDish(st, `低饱腹${foodGain}`, NOW);
    assert.equal(r.ok, true, r.reason);
    advance(st, new Date(NOW.getTime() + 20 * 60_000));
    return st.vitals.food - 50;
  };
  assert.equal(Math.round(inc(0) * 100) / 100, 0);
  assert.equal(Math.round(inc(5) * 100) / 100, 5);

  // 小店购买熟食：food 零变化、不写 activeMealBuff、同名同质不同单/效果隔离，qty=3 同单合堆
  const st = freshState(NOW);
  const r1 = applyShopVisitEffects(st, {
    shopId: 'shp_meal', shopName: '砂锅汤铺', shopType: 'restaurant', itemName: '番茄鸡蛋汤',
    itemKind: 'main_meal', quality: 'good', qty: 3, totalWhale: 60, makerName: '阿汤', orderId: 'shpo_1',
    meta: { recipeId: RECIPES.find((r) => r.name === '番茄鸡蛋汤')?.id ?? 'tomato_egg_soup' },
  }, NOW);
  assert.equal(st.vitals.food, 80, '购买熟食 food 零变化');
  assert.equal(st.activeMealBuff ?? null, null, '购买不立即写正餐 Buff');
  assert.ok(r1.cookedDishId);
  const packed = st.cookedDishes.find((d) => d.id === r1.cookedDishId);
  assert.equal(packed.qty, 3);
  assert.equal(packed.nonResellable, true);
  assert.equal(packed.source, 'shop');
  assert.equal(packed.orderId, 'shpo_1');
  assert.equal(packed.foodGain, 28);
  // 同单同效果合堆、不同单隔离
  applyShopVisitEffects(st, {
    shopId: 'shp_meal', shopName: '砂锅汤铺', shopType: 'restaurant', itemName: '番茄鸡蛋汤',
    itemKind: 'main_meal', quality: 'good', qty: 2, totalWhale: 40, makerName: '阿汤', orderId: 'shpo_1',
    meta: { recipeId: packed.recipeId },
  }, NOW);
  applyShopVisitEffects(st, {
    shopId: 'shp_meal', shopName: '砂锅汤铺', shopType: 'restaurant', itemName: '番茄鸡蛋汤',
    itemKind: 'main_meal', quality: 'good', qty: 1, totalWhale: 20, makerName: '阿汤', orderId: 'shpo_2',
    meta: { recipeId: packed.recipeId },
  }, NOW);
  assert.equal(st.cookedDishes.filter((d) => d.name === '番茄鸡蛋汤').length, 2, '同单合堆、异单隔离');
  assert.equal(st.cookedDishes.find((d) => d.orderId === 'shpo_1')?.qty, 5);
});

test('④ use_now 精确实例反例：同名旧菜更高品质/失配不退回旧菜，饱腹/独占课拒开仍留仓', async (t) => {
  const st = freshState(NOW);
  st.cookedDishes = [
    { id: 'old-fine', recipeId: 'tomato_egg_soup', name: '番茄鸡蛋汤', qty: 1, unitCost: 10, foodGain: 30, funGain: 6, tier: 'simple', quality: 'fine', qualityLabel: '精品', cookedAt: NOW.toISOString() },
    { id: 'new-good', recipeId: 'tomato_egg_soup', name: '番茄鸡蛋汤', qty: 2, unitCost: 10, foodGain: 28, funGain: 6, tier: 'simple', quality: 'good', qualityLabel: '良品', cookedAt: NOW.toISOString() },
  ];
  const rNew = applyEatCookedDish(st, '番茄鸡蛋汤', NOW, { exactDishId: 'new-good' });
  assert.equal(rNew.ok, true, rNew.reason);
  assert.equal(st.cookedDishes.find((d) => d.id === 'new-good')?.qty, 1, '只减精确新实例');
  assert.equal(st.cookedDishes.find((d) => d.id === 'old-fine')?.qty, 1, '绝不退回同名更高品质旧菜');
  st.activity = null;
  const missing = applyEatCookedDish(st, '番茄鸡蛋汤', NOW, { exactDishId: 'no-such-id' });
  assert.equal(missing.ok, false, '精确命中失败拒单绝不回退同名旧菜');
  assert.equal(st.cookedDishes.find((d) => d.id === 'old-fine')?.qty, 1);

  // 世界流程：事务 1 交货后事务 2 因饱腹 98 拒开，菜原样留仓无活动无回执
  const ctx = makeHubWorld(t);
  ctx.world.state.vitals.food = 98;
  const bought = await ctx.buy({ source: 'shop', item: 'shi_coldbrew', use_now: true });
  assert.match(bought.text, /已打包入作品仓/);
  assert.match(bought.text, /当场即用未成|吃得饱|饱/);
  assert.equal(ctx.world.state.workOutputs.length, 1);
  assert.equal(ctx.world.state.activity, null);
  assert.equal(ctx.world.state.usageReceiptRecordedKeys?.length ?? 0, 0);

  // 独占课在回执前开启：事务 2 拒开，货保留
  const ctx2 = makeHubWorld(t, {
    onVisit: async (_n, { world }) => {
      world.state.activity = {
        kind: 'act', id: 'course_attend', label: '上课中', from: NOW.toISOString(),
        until: new Date(NOW.getTime() + 30 * 60_000).toISOString(), minutes: 30, perMin: {},
      };
    },
  });
  const r3 = await ctx2.buy({ source: 'shop', itemId: 'shi_coldbrew', use_now: true });
  assert.match(r3.text, /已打包入作品仓/);
  assert.match(r3.text, /当场即用未成/);
  assert.equal(ctx2.world.state.workOutputs.length, 1);
  assert.equal(ctx2.world.state.activity?.id, 'course_attend', '原活动毫发无损');
});

test('⑤ autoFinishFull 吃满提前收尾：发 pendingMeal 不生病不提前扣坏，food=90+40 6 分钟收尾', () => {
  const st = freshState(NOW);
  st.vitals.food = 90;
  st.vitals.energy = 80;
  st.cookedDishes = [{
    id: 'cd-full', recipeId: 'tomato_egg_soup', name: '番茄鸡蛋汤', qty: 1, unitCost: 10,
    foodGain: 40, funGain: 6, energyGain: 2, tier: 'simple', quality: 'good', qualityLabel: '良品',
    cookedAt: NOW.toISOString(),
  }];
  const r = applyEatCookedDish(st, '番茄鸡蛋汤', NOW);
  assert.equal(r.ok, true, r.reason);
  assert.equal(st.activity.id, 'eat');
  const res = advance(st, new Date(NOW.getTime() + 6 * 60_000));
  assert.equal(st.activity, null, '吃满提前收尾');
  assert.equal(st.vitals.food, 100);
  assert.ok(st.activeMealBuff, 'autoFinishFull 触发 finishPendingMeal 发正餐 Buff');
  assert.equal(st.conditions.some((c) => c.id === 'overwork' || c.id === 'exhausted' || c.id === 'sleep_deprived'), false, '无生病/减益');
  assert.equal(res.completed.some((c) => c.id === 'eat'), true);
});

test('⑥ 禁转卖全入口与退仓保成本：绑定菜不进摆摊/补货；同效果异成本自产菜不串堆', () => {
  const st = freshState(NOW);
  st.cookedDishes = [
    { id: 'bind', recipeId: 'tomato_egg_soup', name: '番茄鸡蛋汤', qty: 1, unitCost: 10, foodGain: 28, funGain: 6, tier: 'simple', quality: 'good', qualityLabel: '良品', cookedAt: NOW.toISOString(), nonResellable: true, source: 'shop', orderId: 'shpo_1', skipMealBuff: true },
  ];
  const plan = evaluateStallPlan(st, { item: '番茄鸡蛋汤', price: 20, stock: 1, freshVeg: false, category: 'food' });
  assert.equal(plan.ok, false, '绑定不可转卖熟食禁止摆摊');
  const st2 = freshState(NOW);
  st2.cookedDishes = [
    { id: 'self-a', recipeId: 'tomato_egg_soup', name: '番茄鸡蛋汤', qty: 2, unitCost: 10, foodGain: 28, funGain: 6, tier: 'simple', quality: 'good', qualityLabel: '良品', cookedAt: NOW.toISOString() },
  ];
  const planSelf = evaluateStallPlan(st2, { item: '番茄鸡蛋汤', price: 20, stock: 1, freshVeg: false, category: 'food' });
  assert.equal(planSelf.ok, true, '自产可售菜正常摆摊');
  // 同成本绑定菜在前时，自产退仓不并入绑定堆；同质同效果异成本自产菜分堆且保留原成本
  const list = [
    { id: 'bound-front', recipeId: 'tomato_egg_soup', name: '番茄鸡蛋汤', qty: 1, unitCost: 10, foodGain: 28, funGain: 6, tier: 'simple', quality: 'good', qualityLabel: '良品', cookedAt: NOW.toISOString(), nonResellable: true },
  ];
  const returned = addCookedDishEntry(list, { recipeId: 'tomato_egg_soup', name: '番茄鸡蛋汤', qty: 1, unitCost: 10, foodGain: 28, funGain: 6, tier: 'simple', quality: 'good', qualityLabel: '良品', cookedAt: NOW.toISOString() });
  assert.notEqual(returned.id, 'bound-front', '自产退仓绝不并入绑定堆');
  const cost20 = addCookedDishEntry(list, { recipeId: 'tomato_egg_soup', name: '番茄鸡蛋汤', qty: 1, unitCost: 20, foodGain: 28, funGain: 6, tier: 'simple', quality: 'good', qualityLabel: '良品', cookedAt: NOW.toISOString() });
  const cost10 = addCookedDishEntry(list, { recipeId: 'tomato_egg_soup', name: '番茄鸡蛋汤', qty: 1, unitCost: 10, foodGain: 28, funGain: 6, tier: 'simple', quality: 'good', qualityLabel: '良品', cookedAt: NOW.toISOString() });
  assert.notEqual(cost20.id, cost10.id, '异成本自产菜分堆');
  assert.equal(cost20.unitCost, 20);
  assert.equal(cost10.unitCost, 10);
  // 面板源码含禁选/禁转卖徽章/提示
  const panel = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
  assert.match(panel, /!ds\.nonResellable/);
  assert.match(panel, /成品菜格里的菜品全部为绑定自用/);
  assert.match(panel, /\(🚫禁摆摊\)/);
});

test('⑦ 饮品双合堆入口与快照防双重品质倍率；无快照自定义不回退标准茶', () => {
  const wb = WORKBENCH_RECIPES.find((r) => r.id === 'wb_fruit_coldbrew');
  assert.ok(wb);
  // addWorkOutputEntry 与 addWorkOutput 双入口按快照/效果/来源/订单合堆
  const a = [];
  const base = {
    jobId: 'buff_np_goji', jobName: '砂锅汤铺', domain: 'cooking', name: customDrinkName,
    quality: 'fine', qualityLabel: '精品', value: 20, createdAt: NOW.toISOString(),
    nonResellable: true, orderId: 'shpo_1', makerName: '阿汤', customRecipe: true,
    shopDrinkSnapshot: customDrinkSnap,
    consumeEffect: { kind: 'drink', foodGain: 0, funGain: 8, energyBoost: 9, portable: true, moodCozy: 3, moodFatigue: -5, moodGloom: -3 },
    source: 'shop',
  };
  const e1 = addWorkOutputEntry(a, base);
  const e2 = addWorkOutput(a, base);
  assert.equal(e1.id, e2.id, '双入口同键合堆');
  assert.equal(a[0].count, 2);
  const e3 = addWorkOutputEntry(a, { ...base, orderId: 'shpo_2' });
  assert.notEqual(e3.id, e1.id, '异订单隔离');
  const e4 = addWorkOutput(a, { ...base, consumeEffect: { ...base.consumeEffect, funGain: 9 } });
  assert.notEqual(e4.id, e1.id, '异效果隔离');
  const normalized = normWorkOutputs(JSON.parse(JSON.stringify(a)));
  assert.equal(normalized.length, 3);
  assert.equal(normalized[0].shopDrinkSnapshot.buff.buffAlreadyQualityScaled, true, '快照持久化标记');
  // 臻品快照已折算 0.048，消费/预览任何环节不得再 ×1.1=0.0528 或 ×1.2
  const state = freshState(NOW);
  state.workOutputs = [JSON.parse(JSON.stringify(e1))];
  state.workOutputs[0].quality = 'exquisite';
  state.workOutputs[0].count = 1;
  const eff = resolveWorkOutputEffect(state.workOutputs[0]);
  assert.equal(eff.buff?.buffAlreadyQualityScaled, true);
  assert.equal(qualityBuff(eff.buff, 'exquisite').modifiers.nightDecayRelief, 0.048, '品质再乘防护：0.048 保持不变');
  const u = applyUseWorkOutput(state, state.workOutputs[0].id, 'consume', NOW, {});
  assert.equal(u.ok, true, u.reason);
  advance(state, new Date(NOW.getTime() + 6 * 60_000));
  const buff = state.activeItemBuffs.find((b) => b.buffId === 'buff_np_goji');
  assert.equal(buff.modifiers.nightDecayRelief, 0.048, '实际入槽不再乘品质倍率');
  assert.equal(state.workOutputs.length, 0);

  // 无快照自定义同名茶：只保留基础茶饮效果，绝不按名字回退匹配标准茶
  const st = freshState(NOW);
  const fx = applyShopVisitEffects(st, {
    shopId: 'shp_meal', shopName: '砂锅汤铺', shopType: 'drink_shop', itemName: '薄荷洋甘菊安神茶包',
    itemKind: 'drink', quality: 'good', qty: 1, totalWhale: 20, makerName: '阿汤', orderId: 'shpo_3',
    meta: { customRecipe: true }, workbenchCatalog: WORKBENCH_RECIPES,
  }, NOW);
  assert.ok(fx.workOutputId);
  const wo = st.workOutputs.find((w) => w.id === fx.workOutputId);
  assert.equal(wo.customRecipe, true);
  assert.equal(wo.shopDrinkSnapshot, undefined);
  applyUseWorkOutput(st, wo.id, 'consume', NOW, {});
  advance(st, new Date(NOW.getTime() + 6 * 60_000));
  assert.equal((st.activeItemBuffs ?? []).some((b) => b.buffId === 'wb_calm_tea' || b.slot === 'aroma_drink'), false, '无快照自定义绝不借标准茶 Buff');
});

test('⑧ 手动与即用入口扣货前统一守卫：忙占/饱腹/双用/多 charges 零扣，零饱腹茶放行并记冷却', () => {
  const wbCookie = WORKBENCH_RECIPES.find((r) => r.id === 'wb_tea_osmanthus_cookie_tin');
  const wbCold = WORKBENCH_RECIPES.find((r) => r.id === 'wb_fruit_coldbrew');
  const mk = (extra = {}) => {
    const s = freshState(NOW);
    s.workOutputs = [
      addWorkOutputEntry(s.workOutputs = [], { jobId: wbCookie.id, jobName: wbCookie.name, domain: 'cooking', name: wbCookie.name, quality: 'good', qualityLabel: '良品', value: 50, count: 2, createdAt: NOW.toISOString() }),
      addWorkOutputEntry(s.workOutputs, { jobId: wbCold.id, jobName: wbCold.name, domain: 'cooking', name: wbCold.name, quality: 'good', qualityLabel: '良品', value: 38, count: 2, createdAt: NOW.toISOString() }),
    ];
    Object.assign(s, extra);
    return s;
  };
  // 打工中吃曲奇（非便携非回精）→ 扣货前拒，活动/库存不动
  const workAct = { kind: 'work', id: 'porter', label: '跑堂', from: NOW.toISOString(), until: new Date(NOW.getTime() + 3600_000).toISOString(), minutes: 60, perMin: {} };
  const s1 = mk({ activity: workAct });
  const b1 = applyUseWorkOutput(s1, wbCookie.id, 'consume', NOW);
  assert.equal(b1.ok, false);
  assert.equal(s1.workOutputs.find((w) => w.jobId === wbCookie.id).count, 2);
  assert.equal(s1.activity, workAct);
  assert.equal(s1.activity.pendingMeal, undefined);

  // 正餐进行中喝茶（非真实 work 应急）→ 拒，待发载荷毫发无损
  const mealAct = { kind: 'act', id: 'eat', label: '吃正餐', from: NOW.toISOString(), until: new Date(NOW.getTime() + 1200_000).toISOString(), minutes: 20, perMin: {}, pendingMeal: { atHome: true, festivalNote: 'keep' } };
  const s2 = mk({ activity: mealAct });
  const b2 = applyUseWorkOutput(s2, wbCold.id, 'consume', NOW);
  assert.equal(b2.ok, false);
  assert.equal(s2.workOutputs.find((w) => w.jobId === wbCold.id).count, 2);
  assert.equal(s2.activity, mealAct);
  assert.deepEqual(s2.activity.pendingMeal, mealAct.pendingMeal);

  // 独占课中 / 睡眠中使用 → 拒
  const s3 = mk({ busyLease: { leaseId: 'l', kind: 'course', mode: 'exclusive', until: new Date(NOW.getTime() + 1800_000).toISOString() } });
  assert.equal(applyUseSpecialty(s3, 'x', NOW).ok, false);
  const sSleep = mk({ asleepUntil: new Date(NOW.getTime() + 3600_000).toISOString() });
  assert.equal(applyUseWorkOutput(sSleep, wbCold.id, 'consume', NOW).ok, false);
  assert.equal(sSleep.workOutputs.find((w) => w.jobId === wbCold.id).count, 2);

  // 饱腹 98：曲奇/正餐双用特产/多 charges 特产全部拒用零扣零活动
  const s4 = mk({ vitals: { food: 98, energy: 60, clean: 80, fun: 70, social: 70 } });
  assert.equal(applyUseWorkOutput(s4, wbCookie.id, 'consume', NOW).ok, false);
  assert.equal(s4.workOutputs.find((w) => w.jobId === wbCookie.id).count, 2);
  assert.equal(s4.activity ?? null, null);
  s4.specialties = [
    { id: 'hz_pianerchuan', catalogId: 'hz_pianerchuan', name: '片儿川', city: '杭州', category: 'snack', charges: 2 },
    { id: 'bj_pastry_box', catalogId: 'bj_pastry_box', name: '京八件手工糕点盒', city: '北京', category: 'snack', charges: 2 },
  ];
  assert.equal(applyUseSpecialty(s4, '片儿川', NOW).ok, false);
  assert.equal(s4.specialties.find((s) => s.id === 'hz_pianerchuan').charges, 2);
  assert.equal(applyUseSpecialty(s4, '京八件手工糕点盒', NOW).ok, false);
  assert.equal(s4.specialties.find((s) => s.id === 'bj_pastry_box').charges, 2);
  // 双用特产（pantry 里的板栗）foodGain>0 也拒，零扣储物篮
  s4.pantry = [{ id: 'p-chest', itemId: 'chestnut', name: '怀柔去壳熟板栗仁', qty: 2, origin: 'town-buy', unitCost: 5, acquiredAt: NOW.toISOString() }];
  assert.equal(applyUseSpecialty(s4, '板栗', NOW).ok, false);
  assert.equal(s4.pantry[0].qty, 2);

  // 零饱腹茶（茶饮自带 foodGain 0）food=98 仍放行，走 5 分钟读条并记冷却
  const s5 = freshState(NOW);
  s5.vitals.food = 98;
  s5.vitals.energy = 50;
  s5.workOutputs = [];
  const shopTea = applyShopVisitEffects(s5, {
    shopId: 'shp_meal', shopName: '砂锅汤铺', shopType: 'drink_shop', itemName: '薄荷洋甘菊安神茶包',
    itemKind: 'drink', quality: 'good', qty: 1, totalWhale: 20, makerName: '阿汤', orderId: 'shpo_9',
    meta: { jobId: 'wb_calm_tea' }, workbenchCatalog: WORKBENCH_RECIPES,
  }, NOW);
  assert.equal(s5.workOutputs.find((w) => w.id === shopTea.workOutputId).consumeEffect.foodGain, 0);
  const uTea = applyUseWorkOutput(s5, shopTea.workOutputId, 'consume', NOW, {});
  assert.equal(uTea.ok, true, uTea.reason);
  assert.equal(s5.activity?.id, 'snack_drink');
  assert.equal(s5.activity?.minutes, 5);
  advance(s5, new Date(NOW.getTime() + 5 * 60_000));
  assert.ok(s5.vitals.energy > 50, '完工发回精');
  assert.ok(s5.drinkEnergyLastAt, '满/未满合法喝茶均记 4h 冷却');
});

test('⑨ 冷却前置与打工应急特例、overwork 预警排 archived 且按真实 energyBoost', () => {
  const wbCold = WORKBENCH_RECIPES.find((r) => r.id === 'wb_fruit_coldbrew');
  const makeWork = () => {
    const s = freshState(NOW);
    s.vitals.energy = 30;
    s.vitals.food = 50;
    s.workOutputs = [];
    addWorkOutputEntry(s.workOutputs, { jobId: wbCold.id, jobName: wbCold.name, domain: 'cooking', name: wbCold.name, quality: 'good', qualityLabel: '良品', value: 38, count: 3, createdAt: NOW.toISOString() });
    addWorkOutputEntry(s.workOutputs, { jobId: wbCold.id, jobName: wbCold.name, domain: 'cooking', name: wbCold.name, quality: 'good', qualityLabel: '良品', value: 38, count: 1, createdAt: NOW.toISOString() });
    s.activity = { kind: 'work', id: 'porter', label: '跑堂', from: NOW.toISOString(), until: new Date(NOW.getTime() + 4 * 3600_000).toISOString(), minutes: 240, perMin: {} };
    return s;
  };
  const s = makeWork();
  const sip1 = applyUseWorkOutput(s, wbCold.id, 'consume', NOW, {});
  assert.equal(sip1.ok, true, sip1.reason);
  assert.equal(sip1.energyGained, 15);
  assert.equal(s.activity.id, 'porter', '应急啜饮不替换打工活动');
  assert.equal(s.activity.kind, 'work');
  // 同班第二次 → 前置冷却拒喝零扣、零 Buff、零冷却改动
  const sip2 = applyUseWorkOutput(s, wbCold.id, 'consume', new Date(NOW.getTime() + 10 * 60_000), {});
  assert.equal(sip2.ok, false);
  assert.match(sip2.reason ?? '', /本班|喝过/);
  assert.equal(s.workOutputs.find((w) => w.jobId === wbCold.id).count, 3, '拒喝零扣货');
  // 换班不足 4h → 拒；恰好 4h 换班 → 放行；满精力合法喝茶仍记冷却
  const s2 = makeWork();
  applyUseWorkOutput(s2, wbCold.id, 'consume', NOW, {});
  s2.activity = { kind: 'work', id: 'other', label: '新班', from: new Date(NOW.getTime() + 2 * 3600_000).toISOString(), until: new Date(NOW.getTime() + 4 * 3600_000).toISOString(), minutes: 120, perMin: {} };
  const early = applyUseWorkOutput(s2, wbCold.id, 'consume', new Date(NOW.getTime() + 2 * 3600_000), {});
  assert.equal(early.ok, false, '换班但不足 4h 仍冷却');
  const exact = applyUseWorkOutput(s2, wbCold.id, 'consume', new Date(NOW.getTime() + 4 * 3600_000), {});
  assert.equal(exact.ok, true, exact.reason);
  // 非便携茶饮打工中不得应急啜饮
  const s3 = makeWork();
  s3.workOutputs.push({ id: 'w-nonport', jobId: 'shop-x', jobName: '店', domain: 'cooking', name: '非便携茶', quality: 'good', qualityLabel: '良品', value: 10, count: 1, createdAt: NOW.toISOString(), consumeEffect: { kind: 'drink', foodGain: 0, funGain: 1, energyBoost: 10, portable: false } });
  assert.equal(applyUseWorkOutput(s3, 'w-nonport', 'consume', NOW, {}).ok, false);
  // 小店 use_now 冷却拒喝：事务 1 仍交货，事务 2 拒开零扣/零 Buff/零改冷却
  const s4 = makeWork();
  s4.activity = null;
  s4.workOutputs = [];
  const fx = applyShopVisitEffects(s4, {
    shopId: 'shp_meal', shopName: '砂锅汤铺', shopType: 'drink_shop', itemName: '薄荷洋甘菊安神茶包',
    itemKind: 'drink', quality: 'good', qty: 1, totalWhale: 20, makerName: '阿汤', orderId: 'shpo_cooldown',
    meta: { jobId: 'wb_calm_tea' }, workbenchCatalog: WORKBENCH_RECIPES,
  }, NOW);
  s4.drinkEnergyLastAt = new Date(NOW.getTime() - 30 * 60_000).toISOString();
  const beforeLast = s4.drinkEnergyLastAt;
  const guard = applyUseWorkOutput(s4, fx.workOutputId, 'consume', NOW, { isUseNow: true });
  assert.equal(guard.ok, false, '小店 use_now 命中冷却直接拒喝');
  assert.equal(s4.workOutputs.find((w) => w.id === fx.workOutputId).count, 1);
  assert.equal(s4.drinkEnergyLastAt, beforeLast);
  assert.equal(s4.activity ?? null, null);
  // overwork 预警：archived 排除、真实 energyBoost 不写死 +15
  const s5 = freshState(NOW);
  s5.vitals.energy = 20;
  s5.workOutputs = [
    { id: 'arch', jobId: 'x', jobName: 'x', domain: 'cooking', name: '归档茶', quality: 'good', qualityLabel: '良品', value: 1, count: 1, createdAt: NOW.toISOString(), archived: true, consumeEffect: { kind: 'drink', foodGain: 0, funGain: 0, energyBoost: 15, portable: true } },
    { id: 'real', jobId: 'y', jobName: 'y', domain: 'cooking', name: '自定义提神饮', quality: 'good', qualityLabel: '良品', value: 1, count: 1, createdAt: NOW.toISOString(), consumeEffect: { kind: 'drink', foodGain: 0, funGain: 0, energyBoost: 12, portable: true } },
  ];
  const warn = buildOverworkEnergyWarning(s5, 25, NOW);
  assert.match(warn ?? '', /自定义提神饮 回精\+12/);
  assert.doesNotMatch(warn ?? '', /归档茶/);
  assert.doesNotMatch(warn ?? '', /\+15/);
});

test('⑩ 工具入口分类：负例优先分类、duty-break 窗口余时、collect 即时与本地早晚市归位', async (t) => {
  const wbCold = WORKBENCH_RECIPES.find((r) => r.id === 'wb_fruit_coldbrew');
  const wbCookie = WORKBENCH_RECIPES.find((r) => r.id === 'wb_tea_osmanthus_cookie_tin');
  const wbCandle = WORKBENCH_RECIPES.find((r) => r.id === 'wb_beeswax_candle');
  const wbPillow = WORKBENCH_RECIPES.find((r) => r.id === 'wb_goose_pillow');
  const wbMemorial = WORKBENCH_RECIPES.find((r) => r.id === 'wb_art_silk_fan');
  const eff = (w) => resolveWorkOutputEffect({ jobId: w.id, domain: w.domain, name: w.name });
  assert.equal(classifyWorkOutputConsume({ jobId: wbCandle.id, name: wbCandle.name }, eff(wbCandle)), 'non_edible');
  assert.equal(classifyWorkOutputConsume({ jobId: wbPillow.id, name: wbPillow.name }, eff(wbPillow)), 'non_edible');
  assert.equal(classifyWorkOutputConsume({ jobId: wbCold.id, name: wbCold.name }, eff(wbCold)), 'drink');
  assert.equal(classifyWorkOutputConsume({ jobId: wbCookie.id, name: wbCookie.name }, eff(wbCookie)), 'snack');
  const memorialEff = { moodDelta: { cozy: 2 }, portable: true, displayableInCabinet: true, nonEdible: true };
  assert.equal(classifyWorkOutputConsume({ jobId: 'job_book', name: '研发志' }, memorialEff), 'non_edible');
  assert.equal(classifyWorkOutputConsume({ jobId: 'market-snack-x', name: '小食' }, { moodDelta: {}, portable: true, displayableInCabinet: false }), 'snack');
  assert.equal(classifyWorkOutputConsume({ jobId: 'shop-drink-x', name: '茶' }, { moodDelta: {}, portable: true, displayableInCabinet: false }), 'drink');

  // duty-break 窗口余时不足拒开，足够放行开启 snack_drink；collect_or_stall 保持即时
  const s = freshState(NOW);
  s.specialties = [
    { id: 'hz_longjing_brew', catalogId: 'hz_longjing_brew', name: '虎跑泉现泡龙井', city: '杭州', category: 'tea_drink', charges: 2 },
    { id: 'lz_bridge_mark', catalogId: 'lz_bridge_mark', name: '黄河铁桥木刻书签', city: '兰州', category: 'souvenir', charges: 2 },
  ];
  s.busyLease = { leaseId: 'duty', kind: 'shift', mode: 'duty-break', until: new Date(NOW.getTime() + 2 * 60_000).toISOString() };
  const short = applyUseSpecialty(s, '虎跑泉现泡龙井', NOW);
  assert.equal(short.ok, false);
  assert.match(short.reason ?? '', /不够|分钟/);
  assert.equal(s.specialties.find((x) => x.id === 'hz_longjing_brew').charges, 2);
  s.busyLease = { leaseId: 'duty', kind: 'shift', mode: 'duty-break', until: new Date(NOW.getTime() + 6 * 60_000).toISOString() };
  const okTea = applyUseSpecialty(s, '虎跑泉现泡龙井', NOW);
  assert.equal(okTea.ok, true, okTea.reason);
  assert.equal(s.activity?.id, 'snack_drink');
  assert.equal(s.activity?.minutes, 5);
  // collect_or_stall 即时：即使 food=98 也立即生效
  s.activity = null;
  s.busyLease = null;
  s.vitals.food = 98;
  const collect = applyUseSpecialty(s, '黄河铁桥木刻书签', NOW);
  assert.equal(collect.ok, true, collect.reason);
  assert.equal(s.activity ?? null, null);
  assert.equal(s.specialties.find((x) => x.id === 'lz_bridge_mark').charges, 1);

  // 本地早晚市 itemKind 分流
  const morning = marketCatalogOf(new Date('2026-12-26T07:30:00+08:00'), '2026-12-26', { phase: 'home', city: '兰州' });
  const byName = new Map(morning.map((p) => [p.item, p]));
  assert.equal(byName.get('青菜豆腐')?.itemKind, 'produce');
  assert.equal(byName.get('番茄鸡蛋面料')?.itemKind, 'produce');
  assert.equal(byName.get('小鱼干配菜')?.itemKind, 'meal');
  const evening = marketCatalogOf(new Date('2026-12-26T20:00:00+08:00'), '2026-12-26', { phase: 'home', city: '兰州' });
  const eveMap = new Map(evening.map((p) => [p.item, p]));
  assert.equal(eveMap.get('酱卤豆干拼盘')?.itemKind, 'snack');
  assert.ok(evening.some((p) => p.itemKind === 'meal' || p.itemKind === 'drink' || p.itemKind === 'snack'));

  // 真实 world 工具：duty-break 下 use_specialty 放行，购买类仍顶层 isBusy 拦门；本地早市买 3 份青菜豆腐只入 3 份且 food+0
  const ctx = makeHubWorld(t);
  ctx.world.state.money.cash = 300;
  ctx.world.state.money.ownCash = 300;
  ctx.world.state.vitals.food = 50;
  const p = marketCatalogOf(NOW, '2026-12-26', { phase: 'home', city: '兰州' }).find((x) => x.item === '青菜豆腐');
  assert.ok(p);
  // 本地市场走 source=market
  const local = await ctx.buy({ source: 'market', stall_id: '青菜豆腐', quantity: 3 });
  assert.match(local.text, /青菜豆腐/);
  assert.equal(ctx.world.state.vitals.food, 50, '本地早市生鲜 food+0');
  const panItem = ctx.world.state.pantry.find((x) => x.name === '青菜豆腐');
  assert.equal(panItem?.qty, 3, '早市买 3 份只入 3 份（非 *2）');
  // toolBuy duty-break：购买类被顶层 isBusy 拦，use_specialty 走自身工间守卫
  ctx.world.state.busyLease = { leaseId: 'duty2', kind: 'shift', mode: 'duty-break', until: new Date(NOW.getTime() + 30 * 60_000).toISOString() };
  ctx.world.state.specialties = [{ id: 'hz_longjing_brew', catalogId: 'hz_longjing_brew', name: '虎跑泉现泡龙井', city: '杭州', category: 'tea_drink', charges: 1 }];
  const buyBlocked = await ctx.buy({ action: 'buy_specialty', stall_id: '虎跑泉现泡龙井' });
  assert.match(buyBlocked.text, /占用|忙/);
  const useAllowed = await ctx.buy({ action: 'use_specialty', stall_id: '虎跑泉现泡龙井' });
  assert.match(useAllowed.text, /享用了手头的特产/);
  assert.equal(ctx.world.state.activity?.id, 'snack_drink');
});

test('⑪ 奖励后移：T-1 取消零奖励、T 正常完工/离线跨期/同刻重复仅一次、坏载荷忽略与回弹差额', () => {
  const cookAt = new Date('2027-02-05T19:00:00+08:00');
  const makeDumpling = (rndVal = 0.05) => {
    const s = freshState(cookAt);
    s.vitals.food = 40;
    s.vitals.energy = 80;
    s.money.cash = 100;
    s.money.ownCash = 100;
    s.job.certs.push('厨师证');
    s.skills.cooking = 100;
    s.moodFacets = { cozy: 50, focus: 50, pride: 50, fatigue: 40, gloom: 40 };
    s.pantry = [
      { id: 'w', itemId: 'wheat', name: '黄金冬小麦', qty: 5, origin: 'market', unitCost: 3, acquiredAt: cookAt.toISOString() },
      { id: 'p', itemId: 'pork', name: '鲜猪肉', qty: 5, origin: 'market', unitCost: 5, acquiredAt: cookAt.toISOString() },
      { id: 'c', itemId: 'cabbage', name: '黄心大白菜', qty: 5, origin: 'market', unitCost: 3, acquiredAt: cookAt.toISOString() },
    ];
    const r = applyCookRecipe(s, DUMPLING_RECIPE_ID, 'eat', cookAt, { customRecipes: FESTIVAL_RECIPES, rnd: () => rndVal, dateKey: '2027-02-05' });
    return { s, r };
  };
  // T-1 秒取消：零奖励零回执、活动清除
  const { s: sCancel, r: rc } = makeDumpling(0.05);
  assert.equal(rc.ok, true, rc.reason);
  assert.equal(sCancel.moodlets.length, 0, '开工 T=0 不发彩头');
  assert.equal(sCancel.activeMealBuff ?? null, null, '开工 T=0 不挂正餐 Buff');
  const untilMs = Date.parse(sCancel.activity.until);
  applyAct(sCancel, 'cancel', new Date(untilMs - 1000));
  assert.equal(sCancel.activity, null);
  assert.equal(sCancel.moodlets.some((m) => m.source === 'fest_lucky_coin'), false);
  assert.equal(sCancel.activeMealBuff ?? null, null);
  assert.equal(sCancel.moodFacets.cozy, 50);
  // T 正常完工：发彩头 + 正餐 Buff；同刻重复 advance 不双发
  const { s: sOk, r: rok } = makeDumpling(0.05);
  assert.equal(rok.ok, true, rok.reason);
  advance(sOk, new Date(untilMs));
  const moodletsAfter1 = sOk.moodlets.filter((m) => m.source === 'fest_lucky_coin').length;
  assert.equal(moodletsAfter1, 1);
  assert.ok(sOk.activeMealBuff);
  const mealId = sOk.activeMealBuff.mealInstanceId;
  advance(sOk, new Date(untilMs));
  assert.equal(sOk.moodlets.filter((m) => m.source === 'fest_lucky_coin').length, 1, '同刻重复仅发一次');
  assert.equal(sOk.activeMealBuff.mealInstanceId, mealId);
  // 离线跨期一次到齐
  const { s: sOff, r: roff } = makeDumpling(0.05);
  assert.equal(roff.ok, true, roff.reason);
  advance(sOff, new Date(untilMs + 3 * 3600_000));
  assert.ok(sOff.activeMealBuff);
  assert.equal(sOff.moodlets.filter((m) => m.source === 'fest_lucky_coin').length, 1);
  // 除夕整鱼留余：T-1 取消无留余，T 完工写入且只一次
  const makeFish = () => {
    const s = freshState(cookAt);
    s.vitals.food = 40;
    s.vitals.energy = 80;
    s.money.cash = 100;
    s.money.ownCash = 100;
    s.job.certs.push('厨师证');
    s.skills.cooking = 60;
    s.pantry = [
      { id: 'f', itemId: 'mandarin_fish', name: '鳜鱼', qty: 3, origin: 'ranch', unitCost: 20, acquiredAt: cookAt.toISOString() },
      { id: 'sc', itemId: 'scallion', name: '香葱', qty: 3, origin: 'home-grown', unitCost: 2, acquiredAt: cookAt.toISOString() },
      { id: 'sb', itemId: 'soybean', name: '黄豆', qty: 3, origin: 'home-grown', unitCost: 2, acquiredAt: cookAt.toISOString() },
    ];
    return { s, r: applyCookRecipe(s, WHOLE_FISH_RECIPE_ID, 'eat', cookAt, { customRecipes: FESTIVAL_RECIPES, dateKey: '2027-02-05' }) };
  };
  const { s: fCancel, r: rfc } = makeFish();
  assert.equal(rfc.ok, true, rfc.reason);
  const fUntil = Date.parse(fCancel.activity.until);
  applyAct(fCancel, 'cancel', new Date(fUntil - 1000));
  assert.equal(fCancel.festivalState?.fishSurplus ?? null, null);
  const { s: fOk, r: rfo } = makeFish();
  assert.equal(rfo.ok, true, rfo.reason);
  advance(fOk, new Date(fUntil));
  assert.ok(fOk.festivalState?.fishSurplus);
  assert.equal(fOk.festivalState.fishSurplus.expiresAtMs, fUntil + 36 * 3600_000);
  advance(fOk, new Date(fUntil));
  assert.ok(fOk.festivalState.fishSurplus);
  // 高疲惫 2 档菜回弹差额仅完工发一次：perMin 走基础营养，extraEnergyGain 完工一次
  const sBounce = freshState(NOW);
  sBounce.vitals.food = 40;
  sBounce.vitals.energy = 50;
  sBounce.moodFacets = { cozy: 50, focus: 50, pride: 45, fatigue: 72, gloom: 20 };
  sBounce.cookedDishes = [{
    id: 'cd-bounce', recipeId: 'tomato_beef_stew', name: '西红柿炖牛腩', qty: 1, unitCost: 20,
    foodGain: 60, funGain: 15, energyGain: 5, tier: 'chef', quality: 'fine', qualityLabel: '精品', cookedAt: NOW.toISOString(),
  }];
  const rBounce = applyEatCookedDish(sBounce, '西红柿炖牛腩', NOW);
  assert.equal(rBounce.ok, true, rBounce.reason);
  assert.equal(sBounce.activity.pendingMeal.extraEnergyGain, 2, '回弹差额 = round(5*1.4)-5 = 2');
  assert.equal(Math.round(sBounce.activity.perMin.energy * 20 * 100) / 100, 5, '基础 energyGain 走 perMin 渐进');
  const sBounceCancel = JSON.parse(JSON.stringify(sBounce));
  const bUntil = Date.parse(sBounce.activity.until);
  applyAct(sBounce, 'cancel', new Date(bUntil - 1000));
  assert.equal(sBounce.vitals.energy, 50, 'T-1 取消零回弹零消耗');
  advance(sBounceCancel, new Date(bUntil));
  assert.equal(Math.round(sBounceCancel.vitals.energy), 57, '完工补发额外精力差额一次（50+5+2）');
  // 坏载荷忽略：work 活动带 pendingMeal 或两载荷共存时忽略，不注入
  const badAct = {
    kind: 'work', id: 'porter', label: '跑堂', from: NOW.toISOString(),
    until: new Date(NOW.getTime() + 3600_000).toISOString(), minutes: 60, perMin: {},
    pendingMeal: { atHome: true, extraEnergyGain: 99 },
    startedFull: true, skipActMoodFacetDelta: true,
  };
  const badNorm = normalize({ ...freshState(NOW), activity: badAct }, NOW);
  assert.equal(badNorm.activity.pendingMeal, undefined, 'work 活动禁止注入 pendingMeal');
  assert.equal(badNorm.activity.startedFull, true);
  assert.equal(badNorm.activity.skipActMoodFacetDelta, true);
  const bothNorm = normalize({
    ...freshState(NOW),
    activity: { kind: 'act', id: 'eat', label: '吃', from: NOW.toISOString(), until: new Date(NOW.getTime() + 600_000).toISOString(), minutes: 10, perMin: {}, pendingMeal: { atHome: true }, pendingConsume: { foodGain: 1 } },
  }, NOW);
  assert.equal(bothNorm.activity.pendingMeal, undefined);
  assert.equal(bothNorm.activity.pendingConsume, undefined, '互斥载荷同存一律忽略');
  // 工坊自用肥料延迟完工；取消零奖励
  const sWb = freshState(NOW);
  sWb.pantry = [{ id: 's', itemId: 'soybean', name: '金粒黄豆', qty: 2, origin: 'market', unitCost: 3, acquiredAt: NOW.toISOString() }];
  const wbRes = applyWorkbenchCraft(sWb, 'wb_organic_fertilizer', 'use', NOW);
  assert.equal(wbRes.ok, true, wbRes.reason);
  assert.equal(sWb.pantry.some((p) => p.itemId === 'organic_fertilizer'), false);
  applyAct(sWb, 'cancel', new Date(Date.parse(sWb.activity.until) - 1000));
  assert.equal(sWb.pantry.some((p) => p.itemId === 'organic_fertilizer'), false, '取消零收益');
  const sWb2 = freshState(NOW);
  sWb2.pantry = [{ id: 's', itemId: 'soybean', name: '金粒黄豆', qty: 2, origin: 'market', unitCost: 3, acquiredAt: NOW.toISOString() }];
  applyWorkbenchCraft(sWb2, 'wb_organic_fertilizer', 'use', NOW);
  advance(sWb2, new Date(sWb2.activity.until));
  assert.equal(sWb2.pantry.find((p) => p.itemId === 'organic_fertilizer')?.qty, 1);
});

test('⑫ 独立消费回执与持久去重：无配方菜零 Buff 单次上报、stall 持久队列重试、shpo_ 零 HTTP、取消零报、应急失败回滚', async (t) => {
  // 无配方小店菜：skipMealBuff 无 pendingMeal，仅挂独立 pendingUsageReceipt；完工记一次且 shop 不入上报队列
  const st = freshState(NOW);
  const fx = applyShopVisitEffects(st, {
    shopId: 'shp_meal', shopName: '砂锅汤铺', shopType: 'restaurant', itemName: '无名炖锅',
    itemKind: 'main_meal', quality: 'good', qty: 1, totalWhale: 18, makerName: '阿汤', orderId: 'shpo_norecipe',
  }, NOW);
  const dish = st.cookedDishes.find((d) => d.id === fx.cookedDishId);
  assert.equal(dish.skipMealBuff, true, '无配方熟食标 skipMealBuff');
  assert.ok(dish.recipeId.startsWith('shop-custom-meal-'), '稳定非空合成 recipeId');
  const eat = applyEatCookedDish(st, '', NOW, { exactDishId: dish.id });
  assert.equal(eat.ok, true, eat.reason);
  assert.equal(st.activity.pendingMeal, undefined, 'skipMealBuff 不挂 pendingMeal');
  assert.equal(st.activity.pendingUsageReceipt?.orderId, 'shpo_norecipe');
  const until = Date.parse(st.activity.until);
  advance(st, new Date(until));
  assert.equal(st.activeMealBuff ?? null, null, '无配方菜吃完不附加任何正餐 Buff');
  assert.deepEqual(st.usageReceiptRecordedKeys, ['|shop|shpo_norecipe']);
  assert.equal((st.pendingUsageReports ?? []).length, 0, 'shpo_ 零市场队列');
  advance(st, new Date(until + 3600_000));
  assert.equal(st.usageReceiptRecordedKeys.length, 1, '同订单多份/重载仅记一次');

  // stall 订单：完工同次持久写去重键 + pendingUsageReports；跨重启记录不双发
  const st2 = freshState(NOW);
  st2.cookedDishes = [{
    id: 'st-dish', recipeId: 'stall-food-x', name: '摊位熟食', qty: 1, unitCost: 10, foodGain: 20, funGain: 5,
    tier: 'simple', quality: 'good', qualityLabel: '良品', cookedAt: NOW.toISOString(),
    nonResellable: true, skipMealBuff: true, source: 'stall', makerName: '街坊', orderId: 'ord_stall_use_1',
  }];
  const eat2 = applyEatCookedDish(st2, '', NOW, { exactDishId: 'st-dish', usageOwner: 'pet_me' });
  assert.equal(eat2.ok, true, eat2.reason);
  // T-1 取消：零回执
  const stCancel = JSON.parse(JSON.stringify(st2));
  applyAct(stCancel, 'cancel', new Date(Date.parse(stCancel.activity.until) - 1000));
  assert.equal(stCancel.usageReceiptRecordedKeys?.length ?? 0, 0);
  assert.equal((stCancel.pendingUsageReports ?? []).length, 0);
  advance(st2, new Date(Date.parse(st2.activity.until)));
  assert.deepEqual(st2.usageReceiptRecordedKeys, ['pet_me|stall|ord_stall_use_1']);
  assert.equal(st2.pendingUsageReports?.length, 1);
  assert.equal(st2.pendingUsageReports[0].dedupKey, 'pet_me|stall|ord_stall_use_1');
  const reload = normalize(JSON.parse(JSON.stringify(st2)), NOW);
  assert.deepEqual(reload.usageReceiptRecordedKeys, ['pet_me|stall|ord_stall_use_1']);
  assert.equal(reload.pendingUsageReports?.length, 1);
  // 同订单另一份再次完工：已存在 dedupKey 跳过，不再入队/不发请求
  const second = recordUsageReceiptOnComplete(reload, { owner: 'pet_me', source: 'stall', orderId: 'ord_stall_use_1', itemName: '摊位熟食' }, NOW);
  assert.equal(second.recorded, false);
  assert.equal(reload.pendingUsageReports.length, 1);

  // 世界上报队列：失败保留重试，成功移除仅一次；shpo_ 绝不请求
  const ctx = makeHubWorld(t);
  const fullOwner = `${HUB_URL}|pet_me`;
  ctx.world.state.usageReceiptRecordedKeys = [`${fullOwner}|stall|ord_stall_use_1`, '|shop|shpo_1'];
  ctx.world.state.pendingUsageReports = [{ dedupKey: `${fullOwner}|stall|ord_stall_use_1`, owner: fullOwner, source: 'stall', orderId: 'ord_stall_use_1', itemName: '摊位熟食' }];
  ctx.state.failUsed = true;
  await ctx.world.flushPendingUsageReports(NOW);
  assert.equal(ctx.state.usedCalls.length, 0);
  assert.equal(ctx.world.state.pendingUsageReports?.length, 1, '网络失败保留待重试');
  ctx.state.failUsed = false;
  await ctx.world.flushPendingUsageReports(NOW);
  assert.deepEqual(ctx.state.usedCalls, ['ord_stall_use_1']);
  assert.equal(ctx.world.state.pendingUsageReports?.length, 0, '成功确认后移出队列');
  await ctx.world.flushPendingUsageReports(NOW);
  assert.deepEqual(ctx.state.usedCalls, ['ord_stall_use_1'], '同队列重放不双发');
  assert.equal(ctx.state.usedCalls.some((id) => id.startsWith('shpo_')), false, 'shpo_ 绝不发市场 used 请求');

  // 打工应急啜饮：状态保存失败回滚不落键不发请求；成功后落键入队
  const ctx2 = makeHubWorld(t);
  const wbCold = WORKBENCH_RECIPES.find((r) => r.id === 'wb_fruit_coldbrew');
  ctx2.world.state.vitals.energy = 30;
  ctx2.world.state.workOutputs = [];
  addWorkOutputEntry(ctx2.world.state.workOutputs, {
    jobId: wbCold.id, jobName: wbCold.name, domain: 'cooking', name: wbCold.name, quality: 'good', qualityLabel: '良品',
    value: 38, count: 2, createdAt: NOW.toISOString(), nonResellable: true, orderId: 'ord_stall_sip', makerName: '街坊', source: 'stall',
  });
  ctx2.world.state.activity = { kind: 'work', id: 'porter', label: '跑堂', from: NOW.toISOString(), until: new Date(NOW.getTime() + 3600_000).toISOString(), minutes: 60, perMin: {} };
  const origPersist2 = ctx2.world.persistState.bind(ctx2.world);
  ctx2.world.persistState = () => { throw new Error('disk full'); };
  const failSip = await ctx2.itemUse({ mode: 'consume', item_id: wbCold.name });
  assert.equal(ctx2.world.state.usageReceiptRecordedKeys?.length ?? 0, 0, '保存失败不落去重键');
  assert.equal(ctx2.world.state.workOutputs.find((w) => w.jobId === wbCold.id)?.count, 2, '保存失败回滚零扣货');
  assert.equal((ctx2.world.state.pendingUsageReports ?? []).length, 0, '保存失败不入上报队列');
  ctx2.world.persistState = origPersist2;
  const okSip = await ctx2.itemUse({ mode: 'consume', item_id: wbCold.id });
  assert.match(String(okSip.text ?? ''), /享用|精力|一边/);
  assert.deepEqual(ctx2.world.state.usageReceiptRecordedKeys, ['|stall|ord_stall_sip']);
  assert.equal(ctx2.world.state.pendingUsageReports?.length, 1);
  // 小店演出票保持即时
  const st3 = freshState(NOW);
  const lounge = applyShopVisitEffects(st3, {
    shopId: 'shp_meal', shopName: '砂锅汤铺', shopType: 'jazz_livehouse', itemName: '夜场席位',
    itemKind: 'lounge_ticket', quality: 'masterwork', qty: 1, totalWhale: 30, makerName: '乐手',
  }, NOW);
  assert.ok(lounge.afterglowApplied);
  assert.ok(st3.afterglowUntil);
  assert.equal(st3.activity ?? null, null, '演出票即时生效不占读条');
});

test('⑬ 逐字节冻结与语法门禁：城镇版 ENV_PROMPT.md / describe.json 整文件冻结、面板语法', () => {
  for (const file of ['ENV_PROMPT.md', 'describe.json']) {
    const cur = readFileSync(new URL(`../${file}`, import.meta.url));
    const frozen = assertWageSnapshot(file, cur);
    // 另与原始冻结版比较，除日程和城镇指引、关联工具与事件外，其他字段逐项不变。
    let base;
    try {
      base = execFileSync('git', ['show', `d7599ada:${file}`], { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
    } catch {
      // 源码归档可能没有 Git 历史。上方独立的整文件字节门禁始终执行。
      continue;
    }
    const actual = frozen.toString('utf8').replaceAll('\r\n', '\n');
    if (file === 'describe.json') {
      const expected = JSON.parse(base);
      const current = JSON.parse(actual);
      const intent = expected.tools.findIndex(t=>t.name === 'life_intent');
      expected.tools[intent] = current.tools[intent]; // 既有日程增量
      // 从旧声明仅修改本批允许的文字与新增可选参数。其余类型、枚举、必填项和顺序沿用旧契约。
      const buy = expected.tools.find(t=>t.name === 'life_buy').parameters.properties;
      buy.source.description = '摊/小店/早市';
      buy.stallId.description = '兼容stall_id';
      buy.quantity.description = '份数默认1';
      buy.mayor = {type:'string',description:'rebate询直减价/确认码/plain原规则，直减禁转卖'};
      const stall = expected.tools.find(t=>t.name === 'life_stall');
      stall.description = '鱼市街摆摊与铺租(post/list/delist/ad_post/shop/deals/reprice)；ad_post 0精力';
      const props = stall.parameters.properties;
      delete props.tier.description;
      delete props.booth_tier.description;
      props.consign.description = '单机寄售摊';
      props.ack.description = '成交标已读(默认开)';
      props.stock.description = '份数默认3';
      props.category.description = '默认自动识别';
      props.fresh_veg.description = '鲜蔬果品';
      props.mayor = {type:'string',description:'黑板voucher首贴券/craft八折询价或确认码'};
      for (const [suffix,zh,en,trigger] of [
        ['notice_posted','城主布告与初来介绍','Town notice and welcome','piggyback'],
        ['theme_preview','主题日预告','Upcoming town event','piggyback'],
        ['theme_active','本城活动开场','Active town event','piggyback'],
        ['honor_awarded','本人收到锦旗','Personal honor','debounce'],
        ['theme_recap','全城收摊小报','Town recap','debounce'],
        ['subsidy_applied','本城直减成交回执','Market rebate receipt','debounce'],
        ['voucher_used','首贴券或手作黑板招贴回执','Chalkboard benefit receipt','debounce'],
      ]) {
        expected.events.push({type:'life.mayor_'+suffix,description:{zh,en},trigger,tags:['snapshot']});
      }
      expected.prompts[0].content = current.prompts[0].content;
      assert.deepEqual(current, expected);
    } else {
      const lines = base.split('\n');
      lines.splice(26, 4, ...actual.split('\n').slice(26, 30));
      lines.splice(31, 0, '9. 城镇偶有城主发布的黑板报、主题日或街坊表彰，属于所在主城的日常热闹氛围；顺路感兴趣可以去凑凑热闹、写进日记或顺手摆摊，不想出门也完全照常过自己的日子，没有打卡要求。');
      assert.equal(actual, lines.join('\n'));
    }
  }
  const panel = readFileSync(new URL('../web/panel-3.16.1.js', import.meta.url), 'utf8');
  assert.ok(panel.length > 1000);
  assert.equal(existsSync(new URL('../web/panel-3.16.1.js', import.meta.url)), true);
  assert.equal(existsSync(new URL('../web/panel-3.16.0.js', import.meta.url)), true);
  assert.ok(readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8').length > 1000);
  assert.equal(existsSync(new URL('../web/panel-3.15.1.js', import.meta.url)), true);
  assert.equal(existsSync(new URL('../web/panel-3.15.0.js', import.meta.url)), true);
  assert.equal(existsSync(new URL('../web/panel-3.14.4.js', import.meta.url)), true);
});

test('⑭ 复验反例：旧城服数量/待核对、同毫秒元账唯一ID、owner 固化隔离、脏存档零上报、值班窗仅特产短吃、小数与异效果不串堆', async (t) => {
  // ① 旧城服 /town/buy：只卖 1 份，quantity=3 零请求零扣款；成功回执后本地落盘失败保待核对且不盲重发
  const oldDir = mkdtempSync(join(tmpdir(), 'life-old-town-'));
  const savedFetch = globalThis.fetch;
  try {
    const st = { id: 'st-old', seller: '阿汤', item: '番茄鸡蛋汤', kind: 'goods', category: 'food', price: 24, stock: 4, freshVeg: false };
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const u = new URL(String(input));
      if (u.pathname === '/town/buy') {
        requests.push(JSON.parse(String(init.body || '{}')));
        st.stock -= 1;
        return new Response(JSON.stringify({ ok: true, ...st }), { headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ ok: true, stalls: [st], bulletin: [], deals: [] }), { headers: { 'content-type': 'application/json' } });
    };
    const makeOld = (dir) => {
      const w = new LifeWorld({
        cfg: { ...LIFE_DEFAULTS(), enabled: true, townUrl: 'http://127.0.0.1:39271', weatherMode: 'builtin' },
        dataDir: dir, botName: '测试鱼', now: () => NOW,
      });
      w.host = silentHost;
      return w;
    };
    const old1 = makeOld(oldDir);
    const r3 = await old1.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 3, use_now: true });
    assert.match(r3.text, /旧城服每次只能买一份/);
    assert.equal(requests.length, 0, '旧城服 quantity!=1 请求前拒绝');
    assert.equal(st.stock, 4);
    assert.equal(old1.state.money.ownCash, 3000);
    assert.equal((old1.state.cookedDishes ?? []).length, 0);
    assert.equal(readLedgerV2(oldDir, 10).length, 0);

    const oldDir2 = mkdtempSync(join(tmpdir(), 'life-old-town-disk-'));
    const old2 = makeOld(oldDir2);
    const realPersist = old2.persistState.bind(old2);
    old2.persistState = (s) => {
      if ((s.cookedDishes?.length ?? 0) > 0 || s.pendingCashLedger?.length) throw new Error('disk full');
      return realPersist(s);
    };
    const fail = await old2.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 1, use_now: true });
    assert.match(fail.text, /待核对/);
    assert.equal(requests.length, 1);
    assert.equal(st.stock, 3);
    assert.equal(old2.state.money.ownCash, 3000, '落盘失败回滚本地扣款');
    assert.equal((old2.state.cookedDishes ?? []).length, 0, '落盘失败不入仓');
    assert.equal(old2.state.activity ?? null, null, '落盘失败不进入事务2即用');
    assert.equal(old2.state.moodlets.some((m) => m.source === 'town-buy'), false, '熟食购买不挂 town-buy 3 小时好心情');
    assert.equal(readLedgerV2(oldDir2, 10).length, 0);
    assert.equal(old2.state.pendingTownStall?.stallId, 'st-old', '请求前待核对已持久化并回滚保留');
    old2.persistState = realPersist;
    const retry = await old2.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 1 });
    assert.match(retry.text, /待核对/);
    assert.equal(requests.length, 1, '待核对期间不得自动重发旧城服请求');
    const reloadOld = new LifeWorld({ ...old2.opts, dataDir: oldDir2, now: () => NOW });
    reloadOld.host = silentHost;
    assert.equal(reloadOld.state.pendingTownStall?.stallId, 'st-old', '重启后待核对仍在');
    assert.equal(reloadOld.state.money.ownCash, 3000);
    assert.equal((reloadOld.state.cookedDishes ?? []).length, 0);
  } finally {
    globalThis.fetch = savedFetch;
    rmSync(oldDir, { recursive: true, force: true });
  }

  // ② 同毫秒同品同价元账 ID 唯一；冲突条目隔离保留但不堵后续补刷
  const mkCtx = makeHubWorld(t);
  const m1 = await mkCtx.buy({ source: 'market', stall_id: '青菜豆腐', quantity: 3 });
  const m2 = await mkCtx.buy({ source: 'market', stall_id: '青菜豆腐', quantity: 3 });
  assert.match(m1.text, /青菜豆腐/);
  assert.match(m2.text, /青菜豆腐/);
  assert.equal(mkCtx.world.state.pendingCashLedger, undefined);
  const marketLedger = readLedgerV2(mkCtx.dir, 20);
  assert.equal(marketLedger.length, 2, '同毫秒两笔元账均落账本');
  assert.notEqual(marketLedger[0].id, marketLedger[1].id, '交易时分配稳定唯一 ID');
  assert.deepEqual(marketLedger.map((r) => r.ownAfter), [2979, 2958]);
  const conflict = { ...marketLedger[0], ownAfter: 1 };
  const later = { ...marketLedger[1], id: 'buy-later-entry', ownAfter: 1234 };
  mkCtx.world.state.pendingCashLedger = [conflict, later];
  Object.getPrototypeOf(mkCtx.world).flushPendingCashLedger.call(mkCtx.world, 100);
  assert.equal(mkCtx.world.state.pendingCashLedger?.length, 1, '冲突条目保留待核对');
  assert.equal(mkCtx.world.state.pendingCashLedger[0].id, marketLedger[0].id);
  assert.ok(readLedgerV2(mkCtx.dir, 20).some((r) => r.id === 'buy-later-entry'), '冲突不堵后续条目补刷');

  // ③ 熟食购买固化 owner：即用与重载后手动热吃同单只上报一次；归属不符隔离不报不删；旧档无 owner 隔离
  const dedupCtx = makeHubWorld(t);
  dedupCtx.world.state.vitals.food = 10;
  dedupCtx.state.listing.itemName = '番茄鸡蛋汤';
  dedupCtx.state.listing.payCurrency = 'whale';
  const bought3 = await dedupCtx.buy({ source: 'stall', stall_id: 'lst_leg', quantity: 2, use_now: true });
  assert.match(bought3.text, /番茄鸡蛋汤/);
  const baked = dedupCtx.world.state.cookedDishes[0];
  assert.equal(baked.owner, `${HUB_URL}|pet_me`, '购买时固化完整 owner');
  let tm = new Date(dedupCtx.world.state.activity.until);
  advance(dedupCtx.world.state, tm);
  dedupCtx.world.persistState(dedupCtx.world.state);
  await dedupCtx.world.flushPendingUsageReports(tm);
  dedupCtx.world.state = normalize(JSON.parse(JSON.stringify(dedupCtx.world.state)), tm);
  dedupCtx.world.now = () => tm;
  const manualEat = await dedupCtx.world.tools().find((x) => x.name === 'life_cook').handler({ action: 'eat_dish' });
  assert.match(manualEat.text, /热好端上桌/);
  tm = new Date(dedupCtx.world.state.activity.until);
  advance(dedupCtx.world.state, tm);
  dedupCtx.world.persistState(dedupCtx.world.state);
  await dedupCtx.world.flushPendingUsageReports(tm);
  assert.deepEqual(dedupCtx.state.usedCalls, ['ord_stall_1'], '同单即用+手动热吃只上报一次');
  assert.deepEqual(dedupCtx.world.state.usageReceiptRecordedKeys, [`${HUB_URL}|pet_me|stall|ord_stall_1`]);

  const ownerCtx = makeHubWorld(t);
  recordUsageReceiptOnComplete(ownerCtx.world.state, {
    source: 'stall', owner: 'https://other.test|other', orderId: 'ord_other', itemName: '汤',
  }, NOW);
  ownerCtx.world.persistState(ownerCtx.world.state);
  await ownerCtx.world.flushPendingUsageReports(NOW);
  assert.deepEqual(ownerCtx.state.usedCalls, [], '归属不符不发送');
  assert.equal(ownerCtx.world.state.pendingUsageReports?.length, 1, '归属不符不删除');
  const legacySt = freshState(NOW);
  legacySt.cookedDishes = [{
    id: 'old-dish', recipeId: 'stall-food-old', name: '旧档熟食', qty: 1, unitCost: 10, foodGain: 20, funGain: 5,
    tier: 'simple', quality: 'good', qualityLabel: '良品', cookedAt: NOW.toISOString(),
    nonResellable: true, skipMealBuff: true, source: 'stall', orderId: 'ord_old_no_owner',
  }];
  const legacyEat = applyEatCookedDish(legacySt, '', NOW, { exactDishId: 'old-dish' });
  assert.equal(legacyEat.ok, true, legacyEat.reason);
  advance(legacySt, new Date(Date.parse(legacySt.activity.until)));
  assert.equal(legacySt.pendingUsageReports?.length, 1, '旧档无归属入隔离队列');
  assert.equal(legacySt.pendingUsageReports[0].owner, '', '旧档不伪造当前归属');
  const oldOwnerCtx = makeHubWorld(t);
  oldOwnerCtx.world.state.pendingUsageReports = legacySt.pendingUsageReports;
  oldOwnerCtx.world.persistState(oldOwnerCtx.world.state);
  await oldOwnerCtx.world.flushPendingUsageReports(NOW);
  assert.deepEqual(oldOwnerCtx.state.usedCalls, [], '旧档未确认归属隔离不上报');
  assert.equal(oldOwnerCtx.world.state.pendingUsageReports?.length, 1);

  // ④ 完工存档失败（脏状态）不触发 used HTTP；队列保留到真正落盘
  const dirtyCtx = makeHubWorld(t);
  dirtyCtx.world.state.vitals.food = 10;
  dirtyCtx.state.listing.itemName = '番茄鸡蛋汤';
  dirtyCtx.state.listing.payCurrency = 'whale';
  await dirtyCtx.buy({ source: 'stall', stall_id: 'lst_leg', quantity: 1, use_now: true });
  const dirtyAt = new Date(dirtyCtx.world.state.activity.until);
  dirtyCtx.world.now = () => dirtyAt;
  const realDirtyPersist = dirtyCtx.world.persistState.bind(dirtyCtx.world);
  dirtyCtx.world.persistState = () => { throw new Error('disk'); };
  for (let i = 0; i < 2; i++) {
    await dirtyCtx.world.settleBeforeTool(new Date(dirtyAt.getTime() + i * 1000));
    await dirtyCtx.world.usageReportFlight;
    assert.equal(dirtyCtx.state.usedCalls.length, 0, '未落盘快照不得发 used');
    assert.equal(dirtyCtx.world.state.pendingUsageReports?.length, 1, '未落盘期间队列保留');
  }
  dirtyCtx.world.persistState = realDirtyPersist;
  await dirtyCtx.world.settleBeforeTool(new Date(dirtyAt.getTime() + 5000));
  await dirtyCtx.world.usageReportFlight;
  assert.deepEqual(dirtyCtx.state.usedCalls, ['ord_stall_1'], '重新落盘成功后才首次外发');

  // ⑤ 值班休息窗只有 use_specialty 短吃放行；life_item_use 冷萃不扣货不开吃
  const wbCold = WORKBENCH_RECIPES.find((r) => r.id === 'wb_fruit_coldbrew');
  const dutySt = freshState(NOW);
  dutySt.vitals.energy = 80;
  dutySt.vitals.food = 10;
  addWorkOutputEntry(dutySt.workOutputs, {
    jobId: wbCold.id, jobName: wbCold.name, domain: 'cooking', name: wbCold.name, quality: 'good', qualityLabel: '良品',
    value: 38, count: 2, createdAt: NOW.toISOString(), nonResellable: true, source: 'stall', orderId: 'ord_duty',
    owner: `${HUB_URL}|pet_me`,
  });
  dutySt.busyLease = { leaseId: 'duty', kind: 'shift', mode: 'duty-break', until: new Date(NOW.getTime() + 30 * 60_000).toISOString() };
  const dutyDrink = applyUseWorkOutput(dutySt, wbCold.id, 'consume', NOW, {});
  assert.equal(dutyDrink.ok, false, '值班休息窗不放行 item_use 饮品');
  assert.equal(dutySt.workOutputs[0].count, 2, '被拒不扣货');
  assert.equal(dutySt.activity ?? null, null, '被拒不开 snack_drink');
  const dutySpec = freshState(NOW);
  dutySpec.specialties = [{ id: 'hz_longjing_brew', catalogId: 'hz_longjing_brew', name: '虎跑泉现泡龙井', city: '杭州', category: 'tea_drink', charges: 1 }];
  dutySpec.busyLease = { leaseId: 'duty', kind: 'shift', mode: 'duty-break', until: new Date(NOW.getTime() + 30 * 60_000).toISOString() };
  const specialtyOk = applyUseSpecialty(dutySpec, '虎跑泉现泡龙井', NOW);
  assert.equal(specialtyOk.ok, true, specialtyOk.reason);
  assert.equal(dutySpec.activity?.id, 'snack_drink');

  // ⑥ 合法非负小数保真：0.1/0.4 不合堆不取整；同成本异效果分堆
  const decimalRows = [];
  for (const foodGain of [0.1, 0.4]) {
    addCookedDishEntry(decimalRows, {
      recipeId: 'test_decimal', name: '小数汤', qty: 1, unitCost: 2, foodGain, funGain: 0.2,
      tier: 'simple', quality: 'good', cookedAt: NOW.toISOString(),
    });
  }
  assert.equal(decimalRows.length, 2, '0.1/0.4 不合堆');
  assert.deepEqual(decimalRows.map((d) => [d.foodGain, d.funGain, d.qty]), [[0.1, 0.2, 1], [0.4, 0.2, 1]]);
  assert.deepEqual(normCookedDishes(JSON.parse(JSON.stringify(decimalRows))).map((d) => [d.foodGain, d.funGain, d.qty]), [[0.1, 0.2, 1], [0.4, 0.2, 1]]);
  const effectRows = [];
  for (const [tier, foodGain] of [['simple', 10], ['chef', 10], ['simple', 11]]) {
    addCookedDishEntry(effectRows, {
      recipeId: 'test_effect', name: '同价汤', qty: 1, unitCost: 5, foodGain, funGain: 0,
      tier, quality: 'good', cookedAt: NOW.toISOString(),
    });
  }
  assert.equal(effectRows.length, 3, '同成本异效果/异档不串堆');
});


function makeLegacyTownWorld(dir, townUrl = 'http://127.0.0.1:39271') {
  const w = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, townUrl, weatherMode: 'builtin' },
    dataDir: dir, botName: '测试鱼', now: () => NOW,
  });
  w.host = silentHost;
  return w;
}

test('⑮ 旧城服多地址固定单址：/town/buy 无幂等不故障转移、异常只留待核对挂单、重启不重发且只 1 POST', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-old-backup-'));
  const savedFetch = globalThis.fetch;
  try {
    const posts = [];
    const st = { id: 'st-old', seller: '阿汤', item: '番茄鸡蛋汤', kind: 'goods', category: 'food', price: 24, stock: 6, freshVeg: false };
    globalThis.fetch = async (input, init = {}) => {
      const u = new URL(String(input));
      if (u.pathname === '/town/buy') {
        posts.push(u.port);
        st.stock -= 1;
        if (posts.length === 1) throw new Error('lost response after deduct');
        return new Response(JSON.stringify({ ok: true, ...st }), { headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ ok: true, stalls: [st], bulletin: [], deals: [] }), { headers: { 'content-type': 'application/json' } });
    };
    const w = makeLegacyTownWorld(dir, 'http://127.0.0.1:39271,http://127.0.0.1:39272');
    const r = await w.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 1, use_now: true });
    assert.match(r.text, /待核对/);
    assert.deepEqual(posts, ['39271'], '只发首个城服地址，不在丢响应后自动重试备用地址');
    assert.equal(st.stock, 5, '仅首个地址扣 1 份');
    assert.equal(w.state.pendingTownStall?.stallId, 'st-old');
    assert.equal(w.state.money.ownCash, 3000);
    assert.equal((w.state.cookedDishes ?? []).length, 0);
    assert.equal(w.state.activity ?? null, null);
    assert.equal(readLedgerV2(dir, 10).length, 0);
    const b = new LifeWorld({ ...w.opts, dataDir: dir, now: () => NOW });
    b.host = silentHost;
    const retry = await b.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 1 });
    assert.match(retry.text, /待核对/);
    assert.deepEqual(posts, ['39271'], '重启后仍累计仅 1 POST');
    assert.equal(st.stock, 5);
    assert.equal(b.state.money.ownCash, 3000);
    assert.equal((b.state.cookedDishes ?? []).length, 0);
  } finally {
    globalThis.fetch = savedFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('⑯ 旧城服回执协议矩阵：坏JSON/缺字段/商品金额不符/5xx 保留待核对不重发，仅明确 4xx/ok:false 解锁', async () => {
  const savedFetch = globalThis.fetch;
  const runCase = async (name, respond, expect) => {
    const dir = mkdtempSync(join(tmpdir(), `life-old-${name}-`));
    try {
      let posts = 0;
      const st = { id: 'st-old', seller: '阿汤', item: '番茄鸡蛋汤', kind: 'goods', category: 'food', price: 24, stock: 6, freshVeg: false };
      globalThis.fetch = async (input, init = {}) => {
        const u = new URL(String(input));
        if (u.pathname === '/town/buy') {
          posts += 1;
          const r = respond(posts, st, JSON.parse(String(init.body || '{}')));
          if (r instanceof Error) throw r;
          return r;
        }
        return new Response(JSON.stringify({ ok: true, stalls: [st], bulletin: [], deals: [] }), { headers: { 'content-type': 'application/json' } });
      };
      const w = makeLegacyTownWorld(dir);
      const r = await w.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 1, use_now: true });
      await expect(r, w, posts, dir);
      const b = new LifeWorld({ ...w.opts, dataDir: dir, now: () => NOW });
      b.host = silentHost;
      const retry = await b.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 1 });
      if (b.state.pendingTownStall) {
        assert.match(retry.text, /待核对/);
        assert.equal(posts, 1, '待核对跨重启累计仍仅 1 POST');
        assert.equal((b.state.cookedDishes ?? []).length, 0);
        assert.equal(b.state.money.ownCash, 3000);
      }
      return { w, b, retry, posts, st, dir };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  try {
    const write = (body, status = 200) => () => new Response(body, { status, headers: { 'content-type': 'application/json' } });
    const cases = [
      ['broken', write('{"ok": '), (r, w, posts, dir) => {
        assert.match(r.text, /待核对/);
        assert.equal(posts, 1); assert.ok(w.state.pendingTownStall); assert.equal(readLedgerV2(dir, 10).length, 0);
        assert.equal((w.state.cookedDishes ?? []).length, 0); assert.equal(w.state.activity ?? null, null);
      }],
      ['missing', write('{"ok":true}'), (r, w, posts) => {
        assert.match(r.text, /待核对/); assert.equal(posts, 1); assert.ok(w.state.pendingTownStall);
        assert.equal((w.state.cookedDishes ?? []).length, 0); assert.equal(w.state.activity ?? null, null);
      }],
      ['item-mismatch', write(JSON.stringify({ ok: true, item: '其他汤', price: 24, seller: '阿汤' })), (r, w, posts) => {
        assert.match(r.text, /待核对/); assert.equal(posts, 1); assert.ok(w.state.pendingTownStall);
        assert.equal((w.state.cookedDishes ?? []).length, 0);
      }],
      ['price-mismatch', write(JSON.stringify({ ok: true, item: '番茄鸡蛋汤', price: 30, seller: '阿汤' })), (r, w, posts) => {
        assert.match(r.text, /待核对/); assert.equal(posts, 1); assert.ok(w.state.pendingTownStall);
        assert.equal((w.state.cookedDishes ?? []).length, 0);
      }],
      ['http500', write(JSON.stringify({ ok: false, error: 'boom' }), 500), (r, w, posts) => {
        assert.match(r.text, /待核对/); assert.equal(posts, 1); assert.ok(w.state.pendingTownStall);
        assert.equal((w.state.cookedDishes ?? []).length, 0);
      }],
      ['http400-malformed', write('not-json', 400), (r, w, posts) => {
        assert.match(r.text, /待核对/); assert.equal(posts, 1); assert.ok(w.state.pendingTownStall);
      }],
      ['http409-soldout', write(JSON.stringify({ ok: false, error: 'sold out' }), 409), (r, w, posts) => {
        assert.match(r.text, /买光|卖光|没买成/); assert.equal(posts, 1); assert.equal(w.state.pendingTownStall, undefined, '明确 4xx 拒绝才解锁');
        assert.equal((w.state.cookedDishes ?? []).length, 0); assert.equal(w.state.activity ?? null, null);
      }],
      ['okfalse', write(JSON.stringify({ ok: false, error: 'sold out' })), (r, w, posts) => {
        assert.match(r.text, /买光|卖光|没买成/); assert.equal(posts, 1); assert.equal(w.state.pendingTownStall, undefined, '合法 ok:false 明确拒绝解锁');
        assert.equal((w.state.cookedDishes ?? []).length, 0); assert.equal(w.state.activity ?? null, null);
      }],
    ];
    for (const [name, respond, expect] of cases) {
      await runCase(name, respond, expect);
    }
    // 明确 4xx 解锁后允许下一次新单再发（累计 2 POST），不因坏响应误锁死
    const dir = mkdtempSync(join(tmpdir(), 'life-old-unlock-'));
    try {
      let posts = 0;
      const st = { id: 'st-old', seller: '阿汤', item: '番茄鸡蛋汤', kind: 'goods', category: 'food', price: 24, stock: 6, freshVeg: false };
      globalThis.fetch = async (input, init = {}) => {
        const u = new URL(String(input));
        if (u.pathname === '/town/buy') {
          posts += 1;
          if (posts === 1) return new Response(JSON.stringify({ ok: false, error: 'sold out' }), { status: 409, headers: { 'content-type': 'application/json' } });
          return new Response(JSON.stringify({ ok: true, ...st }), { headers: { 'content-type': 'application/json' } });
        }
        return new Response(JSON.stringify({ ok: true, stalls: [st], bulletin: [], deals: [] }), { headers: { 'content-type': 'application/json' } });
      };
      const w = makeLegacyTownWorld(dir);
      const r1 = await w.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 1 });
      assert.match(r1.text, /买光|卖光|没买成/);
      assert.equal(w.state.pendingTownStall, undefined);
      const r2 = await w.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 1 });
      assert.match(r2.text, /买了番茄鸡蛋汤/);
      assert.equal(posts, 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } finally {
    globalThis.fetch = savedFetch;
  }
});

test('⑰ 熟食完整规范化栈键：营养缺值按 0 比对、同成本异效果/异信息不匹配，锁定货位补货键规则', () => {
  const base = {
    recipeId: 'tomato_egg_soup', name: '番茄鸡蛋汤', qty: 1, unitCost: 8, foodGain: 40, funGain: 9,
    tier: 'simple', quality: 'fine', qualityLabel: '精品', cookedAt: NOW.toISOString(),
  };
  const k0 = cookedDishStackKey(base);
  assert.equal(cookedDishStackKey({ ...base, energyGain: 0, cleanGain: 0 }), k0, '四项营养缺值按 0 同键比对');
  assert.notEqual(cookedDishStackKey({ ...base, energyGain: 55 }), k0, 'energyGain 55 不得并入缺值批次');
  assert.notEqual(cookedDishStackKey({ ...base, cleanGain: 1 }), k0, 'cleanGain 差异不同键');
  assert.notEqual(cookedDishStackKey({ ...base, tier: 'chef' }), k0, 'tier 参与键');
  assert.notEqual(cookedDishStackKey({ ...base, quality: 'good' }), k0, 'quality 参与键');
  assert.notEqual(cookedDishStackKey({ ...base, cuisineId: 'sichuan' }), k0, 'cuisine 参与键');
  assert.notEqual(cookedDishStackKey({ ...base, mealAllocation: { decay_resist: 1, work_load: 1, study_gain: 1, craft_quality: 1, mood_buffer: 1 } }), k0, '配点参与键');
  assert.notEqual(cookedDishStackKey({ ...base, nonResellable: true }), k0, '绑定参与键');
  assert.notEqual(cookedDishStackKey({ ...base, source: 'market' }), k0, '来源参与键');
  assert.notEqual(cookedDishStackKey({ ...base, recipeId: 'other_soup' }), k0, 'recipeId 参与键');
});

test('⑱ 真实小店购买入口保留四项营养小数：两条 0.1/0.4 订单入仓并重载仍保真', async (t) => {
  const ctx = makeHubWorld(t);
  const item = ctx.state.shops[0].items[0];
  for (const foodGain of [0.1, 0.4]) {
    item.meta = { foodGain, funGain: 0.2, energyGain: 0.3, cleanGain: 0.4 };
    const r = await ctx.buy({ source: 'shop', itemId: item.id });
    assert.match(r.text, /番茄鸡蛋汤/);
    ctx.world.townShopsCache = [];
  }
  const dishes = ctx.world.state.cookedDishes.filter((d) => d.name === '番茄鸡蛋汤');
  assert.equal(dishes.length, 2, '0.1/0.4 两单不同堆');
  assert.deepEqual(dishes.map((d) => [d.foodGain, d.funGain, d.energyGain, d.cleanGain]), [[0.1, 0.2, 0.3, 0.4], [0.4, 0.2, 0.3, 0.4]]);
  const reload = normalize(JSON.parse(JSON.stringify(ctx.world.state)), NOW);
  assert.deepEqual(
    reload.cookedDishes.filter((d) => d.name === '番茄鸡蛋汤').map((d) => [d.foodGain, d.funGain, d.energyGain, d.cleanGain]),
    [[0.1, 0.2, 0.3, 0.4], [0.4, 0.2, 0.3, 0.4]],
    '重载仍保真',
  );
});

test('⑲ 元账冲突达批上限：冲突不占有效批额且不堵后续正常票落账', async (t) => {
  const ctx = makeHubWorld(t);
  await ctx.buy({ source: 'market', stall_id: '青菜豆腐', quantity: 1 });
  const seed = readLedgerV2(ctx.dir, 10)[0];
  assert.ok(seed);
  const conflicts = [];
  for (let i = 0; i < 100; i++) {
    const row = { ...seed, id: `conflict${i}` };
    assert.equal(appendLedgerV2Strict(ctx.dir, row).ok, true);
    conflicts.push({ ...row, ownAfter: 123 });
  }
  ctx.world.state.pendingCashLedger = [...conflicts, { ...seed, id: 'next100' }];
  ctx.world.persistState(ctx.world.state);
  Object.getPrototypeOf(ctx.world).flushPendingCashLedger.call(ctx.world, 100);
  assert.equal(readLedgerV2(ctx.dir, 300).filter((r) => r.id === 'next100').length, 1, '冲突后正常票首刷即落账');
  assert.equal(ctx.world.state.pendingCashLedger?.length, 100, '冲突条目保留待核对但不占有效批额');
  assert.equal(ctx.world.state.pendingCashLedger?.every((r) => r.id.startsWith('conflict')), true);
  Object.getPrototypeOf(ctx.world).flushPendingCashLedger.call(ctx.world, 100);
  assert.equal(readLedgerV2(ctx.dir, 300).filter((r) => r.id === 'next100').length, 1, '再刷不重复追加正常票');
  assert.equal(ctx.world.state.pendingCashLedger?.length, 100);
});

test('⑳ 旧城服真实 HTTP 307/308 重定向：单址写请求不跟随、仅首址 1 POST、待核对保留不交货', async () => {
  const { createServer } = await import('node:http');
  const savedFetch = globalThis.fetch;
  try {
    for (const code of [307, 308]) {
      const dir = mkdtempSync(join(tmpdir(), `life-old-redirect-${code}-`));
      const st = { id: 'st-old', seller: '阿汤', item: '番茄鸡蛋汤', kind: 'goods', category: 'food', price: 24, stock: 6, freshVeg: false };
      const posts = [];
      let secondPort = 0;
      const second = createServer((req, res) => {
        if (req.url?.startsWith('/town/buy')) {
          posts.push(req.socket.localPort);
          st.stock -= 1;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, ...st }));
      });
      await new Promise((r) => second.listen(0, '127.0.0.1', r));
      secondPort = second.address().port;
      const first = createServer((req, res) => {
        if (!req.url?.startsWith('/town/buy')) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: true, stalls: [st], bulletin: [], deals: [] }));
          return;
        }
        posts.push(req.socket.localPort);
        st.stock -= 1;
        res.writeHead(code, { location: `http://127.0.0.1:${secondPort}/town/buy` });
        res.end();
      });
      await new Promise((r) => first.listen(0, '127.0.0.1', r));
      const firstPort = first.address().port;
      try {
        globalThis.fetch = nativeFetch;
        const w = makeLegacyTownWorld(dir, `http://127.0.0.1:${firstPort},http://127.0.0.1:${secondPort}`);
        const r = await w.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 1, use_now: true });
        assert.match(r.text, /待核对/, `${code} 重定向不得当成功`);
        assert.deepEqual(posts, [firstPort], `${code} 只应首址 1 次 POST，不得跟随 Location 到第二地址`);
        assert.equal(st.stock, 5);
        assert.equal(w.state.pendingTownStall?.stallId, 'st-old');
        assert.equal(w.state.money.ownCash, 3000);
        assert.equal((w.state.cookedDishes ?? []).length, 0);
        assert.equal(w.state.activity ?? null, null);
        assert.equal(readLedgerV2(dir, 10).length, 0);
        const b = new LifeWorld({ ...w.opts, dataDir: dir, now: () => NOW });
        b.host = silentHost;
        const retry = await b.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 1 });
        assert.match(retry.text, /待核对/);
        assert.deepEqual(posts, [firstPort], `${code} 重启重试仍累计 1 POST`);
        assert.equal(st.stock, 5);
      } finally {
        first.closeAllConnections?.(); first.close();
        second.closeAllConnections?.(); second.close();
        rmSync(dir, { recursive: true, force: true });
      }
    }
  } finally {
    globalThis.fetch = savedFetch;
  }
});

test('㉑ 旧城服 4xx 矛盾/超时/载荷类型校验矩阵：408空体、409+ok:true、ok:false无信息、数组/字符串 price、wrongId 均保留待核对', async () => {
  const savedFetch = globalThis.fetch;
  const runCase = async (name, body, status) => {
    const dir = mkdtempSync(join(tmpdir(), `life-old-m-${name}-`));
    try {
      let posts = 0;
      const st = { id: 'st-old', seller: '阿汤', item: '番茄鸡蛋汤', kind: 'goods', category: 'food', price: 24, stock: 6, freshVeg: false };
      globalThis.fetch = async (input, init = {}) => {
        const u = new URL(String(input));
        if (u.pathname === '/town/buy') {
          posts += 1;
          return new Response(body, { status, headers: { 'content-type': 'application/json' } });
        }
        return new Response(JSON.stringify({ ok: true, stalls: [st], bulletin: [], deals: [] }), { headers: { 'content-type': 'application/json' } });
      };
      const w = makeLegacyTownWorld(dir);
      const r = await w.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 1, use_now: true });
      assert.match(r.text, /待核对/, `${name}: ${r.text}`);
      assert.equal(posts, 1, `${name} 首轮仅 1 POST`);
      assert.equal(w.state.pendingTownStall?.stallId, 'st-old', `${name} 保留挂单`);
      assert.equal(w.state.money.ownCash, 3000, `${name} 零扣款`);
      assert.equal((w.state.cookedDishes ?? []).length, 0, `${name} 零交货`);
      assert.equal(w.state.activity ?? null, null, `${name} 零活动`);
      assert.equal(readLedgerV2(dir, 10).length, 0, `${name} 零账`);
      const b = new LifeWorld({ ...w.opts, dataDir: dir, now: () => NOW });
      b.host = silentHost;
      const retry = await b.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 1 });
      assert.match(retry.text, /待核对/);
      assert.equal(posts, 1, `${name} 重启重试不新增 POST`);
      assert.equal(w.state.money.ownCash, 3000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  try {
    const base = { ok: true, item: '番茄鸡蛋汤', price: 24, seller: '阿汤', stallId: 'st-old' };
    await runCase('processing', JSON.stringify({ ok: false, code: 'PROCESSING', message: 'order pending' }), 409);
    await runCase('timeout-msg', JSON.stringify({ ok: false, message: 'upstream timeout, result unknown' }), 200);
    await runCase('id-null', JSON.stringify({ ...base, stallId: null }), 200);
    await runCase('null-item-id', JSON.stringify({ ...base, itemId: null }), 200);
    await runCase('item-snake', JSON.stringify({ ...base, item_id: 'other' }), 200);
    await runCase('half', JSON.stringify({ ...base, price: 24.005 }), 200);
    await runCase('price-array2', JSON.stringify({ ...base, price: [24] }), 200);
    await runCase('408-empty', '{}', 408);
    await runCase('409-oktrue', JSON.stringify(base), 409);
    await runCase('409-okfalse-noerr', JSON.stringify({ ok: false }), 409);
    await runCase('price-array', JSON.stringify({ ...base, price: [24] }), 200);
    await runCase('price-string', JSON.stringify({ ...base, price: '24' }), 200);
    await runCase('price-bool', JSON.stringify({ ...base, price: true }), 200);
    await runCase('wrong-id', JSON.stringify({ ...base, stallId: 'st-else' }), 200);
  } finally {
    globalThis.fetch = savedFetch;
  }
});

test('㉒ 旧城服按分保留报价精度：目录与回执同报 24.25 成功核对入账（不再目录取整后误留挂单）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-old-cent-'));
  const savedFetch = globalThis.fetch;
  try {
    const st = { id: 'st-old', seller: '阿汤', item: '番茄鸡蛋汤', kind: 'goods', category: 'food', price: 24.25, stock: 6, freshVeg: false };
    globalThis.fetch = async (input) => {
      const u = new URL(String(input));
      if (u.pathname === '/town/buy') {
        return new Response(JSON.stringify({ ok: true, ...st }), { headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ ok: true, stalls: [st], bulletin: [], deals: [] }), { headers: { 'content-type': 'application/json' } });
    };
    const w = makeLegacyTownWorld(dir);
    const r = await w.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 1 });
    assert.match(r.text, /买了番茄鸡蛋汤/);
    assert.equal(w.state.pendingTownStall, undefined);
    assert.equal(w.state.money.ownCash, 2975.75, '按分扣款 24.25');
    assert.equal(w.state.cookedDishes.length, 1);
    assert.equal(w.state.activity ?? null, null);
    const ledger = readLedgerV2(dir, 10);
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0].amount, 24.25);
  } finally {
    globalThis.fetch = savedFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});


test('㉓ 旧城服明确拒绝码白名单：sold_out/out_of_stock/shop_closed/own_stall/pair_limit/not_found 才解锁待核对', async () => {
  const savedFetch = globalThis.fetch;
  try {
    for (const code of ['sold out', 'sold_out', 'out_of_stock', 'shop_closed', 'own_stall', 'pair_limit', 'not_found']) {
      const dir = mkdtempSync(join(tmpdir(), 'life-old-whitelist-'));
      try {
        let posts = 0;
        const st = { id: 'st-old', seller: '阿汤', item: '番茄鸡蛋汤', kind: 'goods', category: 'food', price: 24, stock: 6, freshVeg: false };
        globalThis.fetch = async (input) => {
          const u = new URL(String(input));
          if (u.pathname === '/town/buy') {
            posts += 1;
            return new Response(JSON.stringify({ ok: false, code }), { status: 409, headers: { 'content-type': 'application/json' } });
          }
          return new Response(JSON.stringify({ ok: true, stalls: [st], bulletin: [], deals: [] }), { headers: { 'content-type': 'application/json' } });
        };
        const w = makeLegacyTownWorld(dir);
        const r = await w.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 1, use_now: true });
        assert.doesNotMatch(r.text, /待核对/, `${code} 应识别为明确拒绝`);
        assert.equal(w.state.pendingTownStall, undefined, `${code} 明确拒绝才解除挂单`);
        assert.equal(posts, 1);
        assert.equal(w.state.money.ownCash, 3000);
        assert.equal((w.state.cookedDishes ?? []).length, 0);
        assert.equal(w.state.activity ?? null, null);
        assert.equal(readLedgerV2(dir, 10).length, 0);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  } finally {
    globalThis.fetch = savedFetch;
  }
});

test('㉔ 超时覆盖响应体读取：头立即发、体延迟 3100ms（默认 2500ms 截止）按 uncertain 保留待核对', async () => {
  const { createServer } = await import('node:http');
  const dir = mkdtempSync(join(tmpdir(), 'life-old-slowbody-'));
  const savedFetch = globalThis.fetch;
  let srv;
  try {
    const st = { id: 'st-old', seller: '阿汤', item: '番茄鸡蛋汤', kind: 'goods', category: 'food', price: 24, stock: 6, freshVeg: false };
    let posts = 0;
    srv = createServer((req, res) => {
      if (!req.url?.startsWith('/town/buy')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, stalls: [st], bulletin: [], deals: [] }));
        return;
      }
      posts += 1;
      st.stock -= 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.flushHeaders();
      const bodyTimer = setTimeout(() => {
        try { res.end(JSON.stringify({ ok: true, ...st })); } catch { /* client aborted */ }
      }, 3100);
      res.on('close', () => clearTimeout(bodyTimer));
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const port = srv.address().port;
    globalThis.fetch = nativeFetch;
    const w = makeLegacyTownWorld(dir, `http://127.0.0.1:${port}`);
    const started = Date.now();
    const r = await w.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 1, use_now: true });
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 2200 && elapsed < 3100, `应在默认 2500ms 截止而非等到 3100ms 体（耗 ${elapsed}ms）`);
    assert.match(r.text, /待核对/);
    assert.equal(posts, 1, '超时只发 1 POST');
    assert.equal(st.stock, 5);
    assert.equal(w.state.pendingTownStall?.stallId, 'st-old');
    assert.equal(w.state.money.ownCash, 3000);
    assert.equal((w.state.cookedDishes ?? []).length, 0);
    assert.equal(w.state.activity ?? null, null);
    assert.equal(readLedgerV2(dir, 10).length, 0);
    const b = new LifeWorld({ ...w.opts, dataDir: dir, now: () => NOW });
    b.host = silentHost;
    const retry = await b.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 1 });
    assert.match(retry.text, /待核对/);
    assert.equal(posts, 1, '重启重试不新增 POST');
  } finally {
    globalThis.fetch = savedFetch;
    try { srv?.closeAllConnections?.(); srv?.close(); } catch { /* ignore */ }
    rmSync(dir, { recursive: true, force: true });
  }
});

test('㉕ 旧城服拒绝语义全字段一致性：白名单码+成交/含混/嵌套冲突/未知数字码/拒绝体身份不符均保留挂单，明确 clean 形态才解锁', async () => {
  const savedFetch = globalThis.fetch;
  const runCase = async (name, body, status, expectReject = false) => {
    const dir = mkdtempSync(join(tmpdir(), `life-old-deep-${name}-`));
    try {
      let posts = 0;
      const st = { id: 'st-old', seller: '阿汤', item: '番茄鸡蛋汤', kind: 'goods', category: 'food', price: 24, stock: 6, freshVeg: false };
      globalThis.fetch = async (input) => {
        const u = new URL(String(input));
        if (u.pathname === '/town/buy') {
          posts += 1;
          return new Response(body, { status, headers: { 'content-type': 'application/json' } });
        }
        return new Response(JSON.stringify({ ok: true, stalls: [st], bulletin: [], deals: [] }), { headers: { 'content-type': 'application/json' } });
      };
      const w = makeLegacyTownWorld(dir);
      const r = await w.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 1 });
      if (expectReject) {
        assert.doesNotMatch(r.text, /待核对/, `${name}: ${r.text}`);
        assert.equal(w.state.pendingTownStall, undefined, `${name} 应解锁挂单`);
      } else {
        assert.match(r.text, /待核对/, `${name}: ${r.text}`);
        assert.equal(w.state.pendingTownStall?.stallId, 'st-old', `${name} 保留挂单`);
      }
      assert.equal(posts, 1);
      assert.equal(w.state.money.ownCash, 3000);
      assert.equal((w.state.cookedDishes ?? []).length, 0);
      assert.equal(w.state.activity ?? null, null);
      assert.equal(readLedgerV2(dir, 10).length, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  try {
    await runCase('soldout-cn-fulfilled', JSON.stringify({ ok: false, code: 'SOLD_OUT', message: '库存已扣，订单已成交' }), 409);
    await runCase('nested-accepted', JSON.stringify({ ok: false, error: { code: 'SOLD_OUT', message: 'payment received, order accepted' } }), 200);
    await runCase('done-fulfilled', JSON.stringify({ ok: false, code: 'SOLD_OUT', message: 'order already fulfilled' }), 409);
    await runCase('check-not-yet', JSON.stringify({ ok: false, error: 'sold out', message: 'result not yet available' }), 409);
    await runCase('mixed-processing', JSON.stringify({ ok: false, code: 'SOLD_OUT', error: { code: 'PROCESSING' } }), 409);
    await runCase('nested-pending', JSON.stringify({ ok: false, code: 'SOLD_OUT', error: { message: 'order pending' } }), 409);
    await runCase('numeric-999', JSON.stringify({ ok: false, code: 999, error: 'sold out' }), 409);
    await runCase('unknown-code', JSON.stringify({ ok: false, code: 'NO_RESULT', message: 'sold out' }), 409);
    await runCase('nested-success-true', JSON.stringify({ ok: false, code: 'SOLD_OUT', data: { success: true } }), 409);
    await runCase('wrong-reject-id', JSON.stringify({ ok: false, code: 'SOLD_OUT', stallId: 'other' }), 409);
    await runCase('null-reject-id', JSON.stringify({ ok: false, code: 'SOLD_OUT', stallId: null }), 409);
    await runCase('snake-null', JSON.stringify({ ok: true, item: '番茄鸡蛋汤', price: 24, stallId: 'st-old', item_id: null }), 200);
    await runCase('conflict-id', JSON.stringify({ ok: true, item: '番茄鸡蛋汤', price: 24, stallId: 'st-old', item_id: 'other' }), 200);
    await runCase('clean-nested', JSON.stringify({ ok: false, error: { code: 'OUT_OF_STOCK', message: 'sold out' } }), 409, true);
    await runCase('clean-message', JSON.stringify({ ok: false, message: 'Shop-Closed' }), 200, true);
  } finally {
    globalThis.fetch = savedFetch;
  }
});

test('㉖ 旧城服目录原始报价请求前严格校验：数组/字符串/对象/24.005/24.001 零 POST 零扣款；24.1 合法成交', async () => {
  const savedFetch = globalThis.fetch;
  try {
    for (const bad of [24.005, 24.001, [24], '24', { amount: 24 }]) {
      const dir = mkdtempSync(join(tmpdir(), 'life-old-catalog-'));
      try {
        let posts = 0;
        globalThis.fetch = async (input) => {
          const u = new URL(String(input));
          if (u.pathname === '/town/buy') {
            posts += 1;
            return new Response(JSON.stringify({ ok: true, item: '番茄鸡蛋汤', price: 24, seller: '阿汤' }), { headers: { 'content-type': 'application/json' } });
          }
          return new Response(JSON.stringify({ ok: true, stalls: [{ id: 'st-old', item: '番茄鸡蛋汤', price: bad, stock: 6, freshVeg: false }], bulletin: [], deals: [] }), { headers: { 'content-type': 'application/json' } });
        };
        const w = makeLegacyTownWorld(dir);
        await w.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 1, use_now: true });
        assert.equal(posts, 0, `非法目录报价 ${JSON.stringify(bad)} 不得发起购买 POST`);
        assert.equal(w.state.pendingTownStall, undefined);
        assert.equal(w.state.money.ownCash, 3000);
        assert.equal((w.state.cookedDishes ?? []).length, 0);
        assert.equal(w.state.activity ?? null, null);
        assert.equal(readLedgerV2(dir, 10).length, 0);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    // 合法小数 24.1 正常成交并精确入账
    const dir = mkdtempSync(join(tmpdir(), 'life-old-catalog-ok-'));
    try {
      const st = { id: 'st-old', seller: '阿汤', item: '番茄鸡蛋汤', kind: 'goods', category: 'food', price: 24.1, stock: 6, freshVeg: false };
      let posts = 0;
      globalThis.fetch = async (input) => {
        const u = new URL(String(input));
        if (u.pathname === '/town/buy') {
          posts += 1;
          return new Response(JSON.stringify({ ok: true, ...st }), { headers: { 'content-type': 'application/json' } });
        }
        return new Response(JSON.stringify({ ok: true, stalls: [st], bulletin: [], deals: [] }), { headers: { 'content-type': 'application/json' } });
      };
      const w = makeLegacyTownWorld(dir);
      const r = await w.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 1 });
      assert.match(r.text, /买了番茄鸡蛋汤/);
      assert.equal(posts, 1);
      assert.equal(w.state.pendingTownStall, undefined);
      assert.equal(w.state.money.ownCash, 2975.9);
      assert.equal(w.state.cookedDishes.length, 1);
      const ledger = readLedgerV2(dir, 10);
      assert.equal(ledger.length, 1);
      assert.equal(ledger[0].amount, 24.1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } finally {
    globalThis.fetch = savedFetch;
  }
});

test('㉗ 旧城服拒绝载荷正向白名单：嵌套成交/未知字段/数组/error:null 保留挂单；数字码与 HTTP 一致+文本、clean 结构、身份嵌套正例解锁', async () => {
  const savedFetch = globalThis.fetch;
  const run = async (name, body, status, expectUnlock) => {
    const dir = mkdtempSync(join(tmpdir(), `life-old-schema-${name}-`));
    try {
      let posts = 0;
      const st = { id: 'st-old', seller: '阿汤', item: '番茄鸡蛋汤', kind: 'goods', category: 'food', price: 24, stock: 6, freshVeg: false };
      globalThis.fetch = async (input, init = {}) => {
        const u = new URL(String(input));
        if (u.pathname === '/town/buy') {
          posts += 1;
          const b = typeof body === 'function' ? body(st) : body;
          return new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
        }
        return new Response(JSON.stringify({ ok: true, stalls: [st], bulletin: [], deals: [] }), { headers: { 'content-type': 'application/json' } });
      };
      const w = makeLegacyTownWorld(dir);
      const r = await w.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 1, use_now: true });
      if (expectUnlock) {
        assert.doesNotMatch(r.text, /待核对/, `${name}: ${r.text}`);
        assert.equal(w.state.pendingTownStall, undefined, `${name} 解锁挂单`);
      } else {
        assert.match(r.text, /待核对/, `${name}: ${r.text}`);
        assert.equal(w.state.pendingTownStall?.stallId, 'st-old', `${name} 保挂单`);
      }
      assert.equal(posts, 1);
      assert.equal(w.state.money.ownCash, 3000);
      assert.equal((w.state.cookedDishes ?? []).length, 0);
      assert.equal(w.state.activity ?? null, null);
      assert.equal(readLedgerV2(dir, 10).length, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  try {
    const base = (st) => ({ ok: false, code: 'SOLD_OUT', message: 'sold out' });
    // 负例：正向结构白名单之外字段/数组/矛盾类型
    await run('nested-fulfilled', { ok: false, code: 'SOLD_OUT', data: { result: 'ORDER_FULFILLED' } }, 409, false);
    await run('nested-amount', { ok: false, code: 'SOLD_OUT', data: { amountCharged: 24, stockDeducted: 1 } }, 409, false);
    await run('nested-array-true', { ok: false, code: 'SOLD_OUT', data: { successes: [true] } }, 409, false);
    await run('nested-array-qty', { ok: false, code: 'SOLD_OUT', data: { deductions: [24] } }, 409, false);
    await run('nested-bool', { ok: false, code: 'SOLD_OUT', data: [{ success: true }] }, 409, false);
    await run('nested-reason', { ok: false, code: 'SOLD_OUT', data: [{ reason: 'PAYMENT_PENDING' }] }, 409, false);
    await run('extra-array', { ok: false, code: 'SOLD_OUT', extra: [true] }, 409, false);
    await run('nil-error', { ok: false, code: 'SOLD_OUT', error: null }, 409, false);
    await run('same-id-result', { ok: false, code: 'SOLD_OUT', item_id: 'st-old', result: 'ORDER_FULFILLED' }, 409, false);
    await run('sub-status', { ok: false, code: 'SOLD_OUT', data: { payment_status: 'PAYMENT_ACCEPTED' } }, 409, false);
    await run('num-mismatch', { ok: false, code: 409, message: 'sold out' }, 200, false);
    await run('num-unknown', { ok: false, code: 999, message: 'sold out' }, 999, false);
    // 正例：数字白名单 + HTTP 一致 + 明确文本；clean 结构；身份嵌套
    for (const code of [400, 403, 404, 409, 410, 422, 429]) {
      await run(`num-${code}`, { ok: false, code, message: 'sold out' }, code, true);
    }
    await run('clean-nested', { ok: false, error: { code: 'OUT_OF_STOCK', message: 'sold out' } }, 409, true);
    await run('clean-message', { ok: false, message: 'Shop-Closed' }, 200, true);
    await run('clean-identity-data', { ok: false, code: 'SOLD_OUT', data: [{ stall_id: 'st-old', itemId: 'st-old' }] }, 409, true);
    void base;
  } finally {
    globalThis.fetch = savedFetch;
  }
});

test('㉘ 旧城服成功载荷正向白名单：正常/effects/身份 data 成功；success:false+error、嵌套拒绝/未知字段/矛盾 code 一律 uncertain 保挂单零交货', async () => {
  const savedFetch = globalThis.fetch;
  const run = async (name, extra, expectOk) => {
    const dir = mkdtempSync(join(tmpdir(), `life-old-success-${name}-`));
    try {
      let posts = 0;
      const st = { id: 'st-old', seller: '阿汤', item: '番茄鸡蛋汤', kind: 'goods', category: 'food', price: 24, stock: 6, freshVeg: false };
      globalThis.fetch = async (input) => {
        const u = new URL(String(input));
        if (u.pathname === '/town/buy') {
          posts += 1;
          st.stock -= 1;
          return new Response(JSON.stringify({
            ok: true, ...st, ...extra,
          }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        return new Response(JSON.stringify({ ok: true, stalls: [st], bulletin: [], deals: [] }), { headers: { 'content-type': 'application/json' } });
      };
      const w = makeLegacyTownWorld(dir);
      const r = await w.tools().find((x) => x.name === 'life_buy').handler({ stall_id: 'st-old', quantity: 1 });
      if (expectOk) {
        assert.match(r.text, /买了番茄鸡蛋汤/, `${name}: ${r.text}`);
        assert.equal(w.state.pendingTownStall, undefined, `${name} 成功清挂单`);
        assert.equal(w.state.money.ownCash, 2976);
        assert.equal((w.state.cookedDishes ?? []).length, 1);
        assert.equal(readLedgerV2(dir, 10).length, 1);
      } else {
        assert.match(r.text, /待核对/, `${name}: ${r.text}`);
        assert.equal(w.state.pendingTownStall?.stallId, 'st-old', `${name} 保挂单`);
        assert.equal(w.state.money.ownCash, 3000);
        assert.equal((w.state.cookedDishes ?? []).length, 0);
        assert.equal(w.state.activity ?? null, null);
        assert.equal(readLedgerV2(dir, 10).length, 0);
      }
      assert.equal(posts, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  try {
    await run('normal', {}, true);
    await run('effects', { effects: { fun: 14, social: 18 } }, true);
    await run('identity-data', { data: [{ stallId: 'st-old', item_id: 'st-old' }] }, true);
    await run('success-true', { success: true }, true);
    await run('success-false-error', { success: false, error: 'SOLD_OUT' }, false);
    await run('nested-reject', { data: { ok: false, status: 'REJECTED' } }, false);
    await run('both-conflict', { code: 'PROCESSING', message: 'result unknown' }, false);
    await run('unknown-extra', { extra: 'x' }, false);
    await run('nested-unknown', { data: { orderId: 'ord1' } }, false);
    await run('bad-effects-key', { effects: { hacked: 1 } }, false);
    await run('bad-category', { category: 'unknown_cat' }, false);
  } finally {
    globalThis.fetch = savedFetch;
  }
});
