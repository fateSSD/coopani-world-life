import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { WORKBENCH_RECIPES, RECIPES, freshState, applyUseWorkOutput, applyEatCookedDish, advance } from '../src/state.ts';
import {
  buildShopListingRecipeMeta,
  normalizeShopRecipeSnapshot,
  describeShopItemEffect,
  applyShopVisitEffects,
} from '../src/fish-shop.ts';
import { normalizeCityName } from '../src/jobs.ts';
import { cityTagOf, CITY_TAGS_COUNT, CITY_TAGS } from '../src/city-tags.ts';
import { defaultDlcEstateState } from '../src/dlc-estate.ts';
import { specialtiesForCity, findSpecialty } from '../src/town-life.ts';
import { applyBuySpecialty } from '../src/state.ts';

const NOW = new Date('2026-12-24T14:00:00+08:00');
const drinkNow = (st, fx) => {
  const u = applyUseWorkOutput(st, fx.workOutputId, 'consume', NOW, {});
  assert.equal(u.ok, true, u.reason);
  advance(st, new Date(NOW.getTime() + 6 * 60_000));
  st.activity = null;
};
const eatNow = (st, fx) => {
  const e = applyEatCookedDish(st, '', NOW, { exactDishId: fx.cookedDishId });
  assert.equal(e.ok, true, e.reason);
  advance(st, new Date(NOW.getTime() + 21 * 60_000));
  st.activity = null;
};
const HUB_URL = 'https://hub.shop-unit.test';

function jsonRes(data, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, data }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function errRes(message, status = 400, code = 'TEST_ERR') {
  return new Response(JSON.stringify({ ok: false, error: { code, message } }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function bankInfoStub(balance = 500) {
  return {
    balance,
    todayBuyUsed: 0,
    todayBuyLimit: 9999,
    todaySellUsed: 0,
    todaySellLimit: 9999,
    deposits: [],
    barometer: {
      exchangeRate: 1, buyFeeRate: 0.05, sellFeeRate: 0.1, marketTaxRate: 0.05,
      depositRates: { d7: 0.01, d30: 0.02 }, cpiIndex: 100, updatedAt: NOW.toISOString(),
    },
  };
}

function makeShop(over = {}) {
  return {
    id: 'shp_bj_1',
    ownerPetId: 'pet_other_bj',
    ownerName: '京爷鱼',
    townId: 'beijing',
    townName: '北京',
    name: '北海茶寮',
    shopType: 'drink_shop',
    shopTypeName: '茶饮铺',
    sizeTier: 'small',
    status: 'open',
    starRating: 4.5,
    maxSlots: 6,
    visitCount: 3,
    items: [],
    ...over,
  };
}

function makeWorld(tmp, extraCfg = {}) {
  const world = new LifeWorld({
    cfg: {
      ...LIFE_DEFAULTS(),
      enabled: true,
      hubUrl: HUB_URL,
      hubTownId: 'lanzhou-reedpond',
      weatherMode: 'builtin',
      dlcEstateEnabled: true,
      ...extraCfg,
    },
    dataDir: tmp,
    botName: '测试鱼',
    now: () => NOW,
  });
  world.host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => ({ ...e, cursor: 1, blobs: [] }),
    pushDeferred() {},
    broadcastState() {},
    store: {},
    drainPendingEvents: async () => [],
  };
  world.ensureHubReady = async () => ({ petId: 'me', displayName: '测试鱼', token: 'tok-me' });
  if (world.cfg.dlcEstateEnabled) world.state.dlcEstate = defaultDlcEstateState(true);
  return world;
}

const callTool = (world, name, args) => world.tools().find((t) => t.name === name).handler(args);

async function waitUntil(cond, timeoutMs = 3000, label = 'condition') {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error(`waitUntil timeout: ${label}`);
    await new Promise((r) => setTimeout(r, 15));
  }
}

test('城市别名：香港/澳门/澳門/特别行政区 在所有直接入口都解析到正式城市与专属特产，且不污染 267 键表', () => {
  assert.equal(normalizeCityName('香港'), '中国香港');
  assert.equal(normalizeCityName('香港市'), '中国香港');
  assert.equal(normalizeCityName('澳门'), '中国澳门');
  assert.equal(normalizeCityName('澳門'), '中国澳门');
  assert.equal(normalizeCityName('澳门特别行政区'), '中国澳门');
  // 直接调 cityTagOf（不经 normalizeCityName 预处理）也必须命中
  assert.equal(cityTagOf('香港')?.id, 'xianggang');
  assert.equal(cityTagOf('澳门')?.id, 'aomen');
  assert.equal(cityTagOf('澳門')?.id, 'aomen');
  assert.equal(cityTagOf('香港特别行政区')?.id, 'xianggang');
  assert.equal(cityTagOf('澳门特别行政区')?.id, 'aomen');
  // 特产列表与精确查找直接传简称也必须拿到港澳专属特产（4 条 = 2 专属 + 2 通用）
  assert.equal(specialtiesForCity('香港').length, specialtiesForCity('中国香港').length);
  assert.equal(specialtiesForCity('澳门').length, specialtiesForCity('中国澳门').length);
  assert.ok(specialtiesForCity('香港').some((s) => s.name === '港式手工牛油曲奇盒'), '香港简称能搜到香港专属伴手礼');
  assert.ok(specialtiesForCity('澳門').some((s) => s.name === '炭烧粒粒杏仁饼盒'), '繁体澳门简称能搜到澳门专属伴手礼');
  assert.equal(findSpecialty('牛油曲奇', '香港')?.city, '中国香港', 'findSpecialty 在简称城市池内优先命中当地特产');
  // applyBuySpecialty 本地购买「香港」作为当前城市也可直接买下香港专属手信
  const stBuy = freshState(NOW);
  const buyR = applyBuySpecialty(stBuy, '牛油曲奇', '香港', NOW);
  assert.equal(buyR.ok, true, `在「香港」直接购买当地特产成功：${buyR.reason || ''}`);
  assert.equal(buyR.spec?.city, '中国香港');
  // CITY_TAGS 本体键数不被别名污染（仍 267）
  assert.equal(CITY_TAGS_COUNT, 267);
  assert.equal(Object.keys(CITY_TAGS).length, 267);
});

test('配方快照：个人笔记本饮品生成 customRecipe 快照，买家无本地配方时按快照展示与挂 buff、防串同名标准茶', () => {
  const std = WORKBENCH_RECIPES.find((r) => r.id === 'wb_calm_tea');
  const customWb = {
    ...std,
    id: 'nb_goji_tea',
    nsId: 'nb_goji_tea',
    modId: 'personal_notebook',
    name: '黑枸杞蜂蜜茶',
    aliases: [],
    effect: {
      ...std.effect,
      buff: {
        ...std.effect.buff,
        buffId: 'buff_custom_goji',
        durationHours: 10,
        summary: '黑枸杞花青素：专注回甘',
        modifiers: { nightDecayRelief: 0.08 },
      },
    },
  };
  const metaBuilt = buildShopListingRecipeMeta({
    itemName: '黑枸杞蜂蜜茶',
    itemKind: 'drink',
    quality: 'fine',
    itemMeta: { jobId: customWb.id, isWorkbench: true, fromWorkOutput: true },
    workbenchCatalog: [customWb],
    dishCatalog: [],
    nowMs: NOW.getTime(),
  });
  assert.equal(metaBuilt.customRecipe, true);
  assert.equal(metaBuilt.sourceKind, 'custom_notebook');
  assert.equal(metaBuilt.recipeNsId, 'nb_goji_tea');
  assert.equal(metaBuilt.recipeSnapshot.kind, 'drink');
  assert.equal(metaBuilt.recipeSnapshot.buff.buffId, 'buff_custom_goji');
  assert.equal(metaBuilt.recipeSnapshot.buff.modifiers.nightDecayRelief, 0.088, 'fine 品质按 qualityBuff 1.1 折算写进快照');

  // 买家本机只有核心配方（无 nb_goji_tea），且 meta 带 jobId + 快照
  const buyerCatalog = [...WORKBENCH_RECIPES];
  const desc = describeShopItemEffect(
    { itemName: '黑枸杞蜂蜜茶', itemKind: 'drink', quality: 'fine', meta: { ...metaBuilt, jobId: customWb.id } },
    buyerCatalog,
  );
  assert.ok(desc.startsWith('【自定义配方】'), `快照描述以【自定义配方】开头：${desc}`);
  assert.ok(desc.includes('黑枸杞花青素'), '展示快照 summary');

  const st = freshState(NOW);
  const fxGoji = applyShopVisitEffects(st, {
    shopId: 'shp_1', shopName: '兰州茶铺', shopType: 'drink_shop',
    itemName: '黑枸杞蜂蜜茶', itemKind: 'drink', quality: 'fine', qty: 1, totalWhale: 24, makerName: '店主',
    meta: { ...metaBuilt, jobId: customWb.id }, workbenchCatalog: buyerCatalog, atHome: true,
  }, NOW);
  assert.ok(fxGoji.workOutputId, '饮品打包入作品仓');
  drinkNow(st, fxGoji);
  const applied = (st.activeItemBuffs || []).find((b) => b.buffId === 'buff_custom_goji');
  assert.ok(applied, '买家 activeItemBuffs 真实写入快照 buffId');
  assert.equal(applied.itemId, customWb.id, 'itemId 取 meta.jobId（兼容按 itemId 查配方的下游逻辑）');
  assert.equal(applied.modifiers.nightDecayRelief, 0.088, 'buff modifiers 来自快照');

  // 防串名 1：自定义配方故意叫标准茶的名字 + 有自定义快照 -> 不借标准茶的 buffId 与 summary
  const clashSnapMeta = {
    customRecipe: true,
    recipeNsId: 'nb_clash',
    recipeSnapshot: {
      schemaVersion: 1,
      kind: 'drink',
      name: std.name,
      effectSummary: '私房特调：精气神大幅提升（非标准安神茶）',
      customRecipe: true,
      buff: { buffId: 'buff_nb_clash_only', slot: 'aroma_drink', durationHours: 6, summary: '私房特调增益', modifiers: { nightDecayRelief: 0.12 } },
    },
  };
  const descClash = describeShopItemEffect(
    { itemName: std.name, itemKind: 'drink', quality: 'good', meta: clashSnapMeta },
    buyerCatalog,
  );
  assert.ok(descClash.startsWith('【自定义配方】') && descClash.includes('私房特调'));
  assert.ok(!descClash.includes('夜间入睡基础消耗'), '同名标准茶的 summary 不得串入快照描述');

  const stClash = freshState(NOW);
  const fxClash = applyShopVisitEffects(stClash, {
    shopId: 'shp_2', shopName: '另一家店', shopType: 'drink_shop',
    itemName: std.name, itemKind: 'drink', quality: 'good', qty: 1, totalWhale: 20, makerName: '店主',
    meta: clashSnapMeta, workbenchCatalog: buyerCatalog, atHome: true,
  }, NOW);
  drinkNow(stClash, fxClash);
  assert.ok((stClash.activeItemBuffs || []).some((b) => b.buffId === 'buff_nb_clash_only'), '挂的是自定义快照 buff');
  assert.ok(!(stClash.activeItemBuffs || []).some((b) => b.buffId === std.id), '绝不借标准 wb_calm_tea buff');

  // 防串名 2：customRecipe 无快照时只给基础茶饮效果，不按名字借标准茶 buff
  const noSnapMeta = { customRecipe: true };
  const descNoSnap = describeShopItemEffect({ itemName: std.name, itemKind: 'drink', quality: 'good', meta: noSnapMeta }, buyerCatalog);
  assert.match(descNoSnap, /自定义配方（未附效果快照，仅基础饮品效果）/);
  const stNoSnap = freshState(NOW);
  const rNoSnap = applyShopVisitEffects(stNoSnap, {
    shopId: 'shp_2', shopName: '另一家店', shopType: 'drink_shop',
    itemName: std.name, itemKind: 'drink', quality: 'good', qty: 1, totalWhale: 20, makerName: '店主',
    meta: noSnapMeta, workbenchCatalog: buyerCatalog, atHome: true,
  }, NOW);
  assert.ok(rNoSnap.summaryParts.some((s) => s.includes('自定义配方（仅基础茶饮效果）')));
  drinkNow(stNoSnap, rNoSnap);
  assert.equal((stNoSnap.activeItemBuffs || []).filter((b) => b.slot === 'aroma_drink').length, 0, '无快照自定义饮品不挂标准茶 buff');

  // 标准配方无 customRecipe 时保持原行为（仍按本地目录匹配标准茶 buff）
  const stStd = freshState(NOW);
  const fxStd = applyShopVisitEffects(stStd, {
    shopId: 'shp_std', shopName: '标准茶铺', shopType: 'drink_shop',
    itemName: std.name, itemKind: 'drink', quality: 'good', qty: 1, totalWhale: 20, makerName: '店主',
    meta: { jobId: std.id }, workbenchCatalog: buyerCatalog, atHome: true,
  }, NOW);
  drinkNow(stStd, fxStd);
  assert.ok((stStd.activeItemBuffs || []).some((b) => b.buffId === std.id && b.itemId === std.id), '标准配方仍正常挂标准 buff');
});

test('配方快照读取侧限幅清洗：超幅时长/系数、非法 slot、残缺 mealAllocation 一律拦截', () => {
  const cleaned = normalizeShopRecipeSnapshot({
    kind: 'drink',
    name: '测试特调',
    effectSummary: '测试',
    buff: {
      buffId: 'buff_x',
      slot: 'aroma_drink',
      durationHours: 999,
      summary: 'x',
      modifiers: { nightDecayRelief: 5, decayRelief: -9, 'bad key!': 0.2 },
    },
  });
  assert.equal(cleaned.buff.durationHours, 72);
  assert.deepEqual(cleaned.buff.modifiers, { nightDecayRelief: 0.5, decayRelief: -0.5 });

  const tooShort = normalizeShopRecipeSnapshot({
    kind: 'drink', name: 't', buff: { buffId: 'b', slot: 'aroma_drink', durationHours: 0.01, modifiers: {} },
  });
  assert.equal(tooShort.buff.durationHours, 0.25);

  const badSlot = normalizeShopRecipeSnapshot({
    kind: 'drink', name: 't', buff: { buffId: 'b', slot: 'illegalslot', durationHours: 2, modifiers: {} },
  });
  assert.equal(badSlot.buff, undefined, '非白名单 slot 不生成 buff');

  const badMeal = normalizeShopRecipeSnapshot({
    kind: 'main_meal', name: 'm', mealAllocation: { decay_resist: 3, work_load: 3, study_gain: 99, craft_quality: 0, mood_buffer: 0 },
  });
  assert.equal(badMeal.mealAllocation, undefined, '单维超 50 上限的 mealAllocation 整体丢弃');
});

test('自定义正餐快照：故意与标准菜同名也不借标准菜 recipeId，配点按快照 allocations 复现；标准菜对照不变', () => {
  const stdMeal = RECIPES[0];
  const metaCustom = buildShopListingRecipeMeta({
    itemName: stdMeal.name,
    itemKind: 'main_meal',
    quality: 'good',
    itemMeta: { customRecipe: true, recipeId: 'nb_meal_custom' },
    workbenchCatalog: [],
    dishCatalog: RECIPES,
    nowMs: NOW.getTime(),
  });
  assert.equal(metaCustom.customRecipe, true, 'meta.customRecipe=true 强制标记自定义，即使名字撞上标准菜');

  const stCustom = freshState(NOW);
  const fxCustomMeal = applyShopVisitEffects(stCustom, {
    shopId: 'shp_meal', shopName: '私房菜馆', shopType: 'restaurant',
    itemName: stdMeal.name, itemKind: 'main_meal', quality: 'good', qty: 1, totalWhale: 35, makerName: '店主',
    meta: metaCustom, workbenchCatalog: [], atHome: true,
  }, NOW);
  assert.ok(fxCustomMeal.cookedDishId, '正餐打包入成品菜格');
  eatNow(stCustom, fxCustomMeal);
  assert.ok(stCustom.activeMealBuff, '正餐 buff 已写入');
  assert.notEqual(stCustom.activeMealBuff.recipeId, stdMeal.id, '自定义正餐不得挂标准菜 recipeId');
  assert.deepEqual(stCustom.activeMealBuff.allocations, metaCustom.recipeSnapshot.mealAllocation, '配点精确复现快照配点');

  const stStd = freshState(NOW);
  const fxStdMeal = applyShopVisitEffects(stStd, {
    shopId: 'shp_meal', shopName: '家常菜馆', shopType: 'restaurant',
    itemName: stdMeal.name, itemKind: 'main_meal', quality: 'good', qty: 1, totalWhale: 35, makerName: '店主',
    meta: { recipeId: stdMeal.id }, workbenchCatalog: [], atHome: true,
  }, NOW);
  eatNow(stStd, fxStdMeal);
  assert.equal(stStd.activeMealBuff.recipeId, stdMeal.id, '非自定义标准菜仍按本地 recipeId 落 buff');
});

test('life_stall 真实上架链路：工坊/个人笔记本自创饮品 payload 带快照，跨城 list 默认 scope=all 并支持 town_id 透传', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'life-snap-list-'));
  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
    rmSync(tmp, { recursive: true, force: true });
  });

  const modCustomDrink = {
    id: 'goji_honey_tea',
    nsId: 'nb_coffee_mod.goji_honey_tea',
    modId: 'personal_notebook',
    kind: 'workbench',
    station: 'tea',
    name: '黑枸杞蜂蜜茶',
    effects: { hunger: 0, cozy: 4 },
    ingredients: [{ id: 'tea_leaf', qty: 1 }],
    materialCostOwnCash: 6,
    baseSellPrice: 28,
    tier: 'chef',
    itemEffect: {
      moodDelta: { cozy: 4 },
      buff: {
        buffId: 'buff_nb_goji_wb', slot: 'aroma_drink', stackKey: 'drink', durationHours: 12,
        summary: '枸杞蜜润：夜间衰减-6%', modifiers: { nightDecayRelief: 0.06 },
      },
      portable: true,
      displayableInCabinet: false,
    },
  };

  const mineShop = makeShop({
    id: 'shp_my', ownerPetId: 'me', ownerName: '测试鱼', townId: 'lanzhou-reedpond', townName: '兰州', name: '我的私房茶铺', items: [],
  });
  const bjShop = makeShop({
    id: 'shp_bj_custom',
    items: [{
      id: 'shi_bj_custom_1', shopId: 'shp_bj_custom', itemName: '黑枸杞蜂蜜茶', itemKind: 'drink',
      quality: 'normal', unitPrice: 26, stock: 5,
      meta: {
        customRecipe: true, recipeNsId: 'nb_coffee_mod.goji_honey_tea',
        recipeSnapshot: {
          schemaVersion: 1, kind: 'drink', name: '黑枸杞蜂蜜茶',
          effectSummary: '枸杞蜜润：夜间衰减-6%', customRecipe: true,
        },
      },
    }],
  });
  const lzShop = makeShop({
    id: 'shp_lz_other', ownerPetId: 'pet_lz_other', townId: 'lanzhou-reedpond', townName: '兰州', name: '黄河茶摊',
    items: [{ id: 'shi_lz_1', shopId: 'shp_lz_other', itemName: '三炮台', itemKind: 'drink', quality: 'good', unitPrice: 15, stock: 4, meta: {} }],
  });

  const shopQueries = [];
  const postedBodies = [];
  globalThis.fetch = async (input, init = {}) => {
    const u = new URL(String(input));
    const method = String(init.method || 'GET').toUpperCase();
    if (u.pathname === '/v1/shops' && method === 'GET') {
      if (u.searchParams.get('mine') === '1') return jsonRes({ shops: [mineShop], total: 1 });
      shopQueries.push(Object.fromEntries(u.searchParams.entries()));
      const tid = u.searchParams.get('townId');
      const list = tid === 'beijing' ? [bjShop] : tid === 'lanzhou-reedpond' ? [lzShop] : [bjShop, lzShop];
      return jsonRes({
        shops: list,
        total: list.length,
        scope: u.searchParams.get('scope') || 'town',
        towns: [{ townId: 'beijing', townName: '北京', count: 1 }, { townId: 'lanzhou-reedpond', townName: '兰州', count: 1 }],
      });
    }
    if (u.pathname === '/v1/shops/gigs') return jsonRes({ gigs: [] });
    if (u.pathname === '/v1/shops/shp_my/items' && method === 'POST') {
      const body = JSON.parse(String(init.body || '{}'));
      postedBodies.push(body);
      return jsonRes({
        item: { id: 'shi_my_new1', shopId: 'shp_my', ...body }, returnedStock: 0,
      }, 201);
    }
    return jsonRes({});
  };

  const world = makeWorld(tmp);
  world.state.dlcEstate.shop = {
    ...world.state.dlcEstate.shop,
    shopId: 'shp_my', name: '我的私房茶铺', shopType: 'drink_shop', shopTypeName: '茶饮铺', sizeTier: 'small',
    status: 'open', hubUrl: HUB_URL, ownerPetId: 'me', townId: 'lanzhou-reedpond',
    hibernatedByDlc: false, pendingSyncStatus: null, itemCount: 0,
  };
  world.state.money.ownCash = 500;
  world.state.vitals.energy = 90;
  world.getWorkshopCatalog = () => ({
    mods: [], installedPacks: [], cities: [], specialties: [], jobs: [],
    recipes: [modCustomDrink], furniture: [], photos: [], warnings: [], degradedPhotos: [],
  });

  const upRes = await callTool(world, 'life_stall', {
    action: 'shop',
    shop: { op: 'item', item_kind: 'drink', item_name: '黑枸杞蜂蜜茶', price: 28, stock: 2 },
  });
  assert.equal(postedBodies.length, 1, `真实上架应打到 POST /items，回执：${upRes.text}`);
  const sentMeta = postedBodies[0].meta;
  assert.equal(sentMeta.customRecipe, true, '上架 payload meta 标记 customRecipe=true');
  assert.equal(sentMeta.recipeNsId, 'nb_coffee_mod.goji_honey_tea');
  assert.equal(sentMeta.recipeSnapshot.buff.buffId, 'buff_nb_goji_wb');
  assert.ok(sentMeta.recipeSnapshot.effectSummary.includes('枸杞蜜润'), '店主本机算好快照摘要');

  // 默认 list 全服跨城
  const listRes = await callTool(world, 'life_stall', { action: 'shop', shop: { op: 'list' } });
  assert.ok(shopQueries.some((q) => q.scope === 'all' && !q.townId), '默认 list 向 Hub 传 scope=all 且不锁 townId');
  assert.match(listRes.text, /全服跨城/);
  assert.match(listRes.text, /北京/, '包含北京店城市');
  assert.match(listRes.text, /shp_bj_custom/, '含北京店 shop_id');
  assert.match(listRes.text, /【自定义配方】/, '他店自定义货品展示【自定义配方】而非按名乱猜');
  const mineLine = listRes.text.split('\n').find((l) => l.startsWith('【自家店铺】'));
  assert.ok(mineLine && mineLine.includes('shop_id:shp_my') && mineLine.includes('所在:'), '自家店铺行保留原前缀并标注所在城市与 shop_id');

  // town_id 透传修复验证：shop: { op: 'list', scope: 'town', town_id: 'beijing' } 必须真正传到 Hub 查询参数
  shopQueries.length = 0;
  const townRes = await callTool(world, 'life_stall', { action: 'shop', shop: { op: 'list', scope: 'town', town_id: 'beijing' } });
  assert.ok(shopQueries.some((q) => q.scope === 'town' && q.townId === 'beijing'), `scope/town_id 透传到 Hub：${JSON.stringify(shopQueries)}`);
  assert.match(townRes.text, /shp_bj_custom/);
  assert.doesNotMatch(townRes.text, /黄河茶摊.*shp_lz_other/, '指定 town_id=beijing 时不混入兰州他店');
});

test('缓存治理：并发慢响应晚回不覆盖新缓存；拉取失败如实报错并标明旧缓存、面板 townShopsError 同步可见', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'life-cache-guard-'));
  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
    rmSync(tmp, { recursive: true, force: true });
  });

  const world = makeWorld(tmp);
  const shopA = makeShop({ id: 'shp_old', name: '慢响应的旧店' });
  const shopB = makeShop({ id: 'shp_new', name: '快响应的新店' });

  // 1) 并发乱序：第一次请求慢、第二次请求快，慢响应回来后必须 discarded 且不覆盖 townShopsCache
  const deferreds = [];
  globalThis.fetch = async (input) => {
    const u = new URL(String(input));
    if (u.pathname === '/v1/shops' && u.searchParams.get('mine') !== '1') {
      return new Promise((resolve) => deferreds.push((shops) => resolve(jsonRes({ shops, total: shops.length, scope: 'all', towns: [] }))));
    }
    return jsonRes({});
  };

  const p1 = world.refreshShopsCatalog({ scope: 'all', fetchAllPages: false });
  await waitUntil(() => deferreds.length === 1, 2000, 'req1 fetch started');
  const p2 = world.refreshShopsCatalog({ scope: 'all', fetchAllPages: false });
  await waitUntil(() => deferreds.length === 2, 2000, 'req2 fetch started');

  deferreds[1]([shopB]);
  const r2 = await p2;
  assert.equal(r2.ok, true);
  assert.equal(world.townShopsCache[0]?.id, 'shp_new');

  deferreds[0]([shopA]);
  const r1 = await p1;
  assert.equal(r1.discarded, true, '旧序号慢响应返回 discarded=true');
  assert.equal(world.townShopsCache[0]?.id, 'shp_new', '旧响应没有覆盖新缓存');
  assert.equal(world.townShopsLoading, false, 'loading 标志未被旧响应乱置');

  // 2) 失败保留旧缓存且如实报错（HTTP 400 不触发重试退避，快速返回）
  world.townShopsUpdatedAt = Date.now() - 90_000;
  globalThis.fetch = async (input) => {
    const u = new URL(String(input));
    if (u.pathname === '/v1/shops' && u.searchParams.get('mine') === '1') return jsonRes({ shops: [], total: 0 });
    if (u.pathname === '/v1/shops') return errRes('模拟总服拒绝目录查询', 400, 'TEST_SHOP_FAIL');
    return jsonRes({});
  };
  const failList = await callTool(world, 'life_stall', { action: 'shop', shop: { op: 'list' } });
  assert.match(failList.text, /鱼的小店目录这次没拉成功/);
  assert.match(failList.text, /旧缓存/, '文案明示下方旧缓存未被当作最新结果');
  assert.ok(world.townShopsError, 'townShopsError 已记录失败原因');
  assert.equal(world.townShopsCache.length, 1, '失败不清空既有缓存');

  // 面板 marketPayload 同步暴露 townShopsError（listShops 失败时 reason 为完整错误说明）
  const panelRes = await world.panelInvoke('market', 'listShops', [{}]);
  assert.equal(panelRes.ok, false);
  assert.ok(panelRes.townShopsError, '面板 payload 带 townShopsError');
  assert.match(panelRes.reason, /这次没拉成功/);
  assert.equal(panelRes.townShops.length, 1, '面板缓存项仍保留上次数据供界面明示');
});

test('迁居与自愈：moveHubTown 清缓存并返回 shopRelocation 随迁提示；mine 触发 sync-town 失败留提示、成功对齐 townId', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'life-move-heal-'));
  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
    rmSync(tmp, { recursive: true, force: true });
  });

  let syncMode = 'fail';
  let syncCalls = 0;
  const mineShop = makeShop({
    id: 'shp_my', ownerPetId: 'me', ownerName: '测试鱼', townId: 'lanzhou-reedpond', townName: '兰州', name: '迁居测试店', items: [],
  });

  globalThis.fetch = async (input, init = {}) => {
    const u = new URL(String(input));
    const method = String(init.method || 'GET').toUpperCase();
    if (u.pathname === '/v1/towns' && method === 'GET') {
      return jsonRes({ towns: [{ id: 'beijing', name: '北京' }, { id: 'lanzhou-reedpond', name: '兰州' }] });
    }
    if (u.pathname === '/v1/towns/beijing' && method === 'GET') {
      return jsonRes({
        id: 'beijing', name: '北京', originDesc: '', notice: '', rules: ['遵守城规'],
        streets: [{ id: 'qianmen', name: '前门大街' }, { id: 'nanluoguxiang', name: '南锣鼓巷' }],
      });
    }
    if (u.pathname === '/v1/towns/beijing/join' && method === 'POST') {
      return jsonRes({
        townId: 'beijing', townName: '北京', street: 'qianmen', streetName: '前门大街',
        shopRelocation: { shopId: 'shp_my', fromTownId: 'lanzhou-reedpond', toTownId: 'beijing' },
      });
    }
    if (u.pathname === '/v1/core/catalog/snapshot') return jsonRes({ version: 1, items: [], jobs: [] });
    if (u.pathname === '/v1/shops/sync-town' && method === 'POST') {
      syncCalls += 1;
      if (syncMode === 'fail') return errRes('模拟 sync-town 维护中', 400, 'SYNC_MAINT');
      return jsonRes({ moved: true, hasShop: true, townId: 'beijing', townName: '北京', shopId: 'shp_my', previousTownId: 'lanzhou-reedpond' });
    }
    if (u.pathname === '/v1/shops' && method === 'GET') {
      if (u.searchParams.get('mine') === '1') {
        return jsonRes({ shops: [{ ...mineShop, townId: world.state.dlcEstate.shop.townId || 'lanzhou-reedpond' }], total: 1 });
      }
      return jsonRes({ shops: [], total: 0, scope: 'all', towns: [] });
    }
    if (u.pathname === '/v1/shops/gigs') return jsonRes({ gigs: [] });
    if (u.pathname === '/v1/whale-bank/info') return jsonRes(bankInfoStub());
    return jsonRes({});
  };

  const world = makeWorld(tmp);
  world.state.dlcEstate.shop = {
    ...world.state.dlcEstate.shop,
    shopId: 'shp_my', name: '迁居测试店', shopType: 'drink_shop', shopTypeName: '茶饮铺', sizeTier: 'small',
    status: 'open', hubUrl: HUB_URL, ownerPetId: 'me', townId: 'lanzhou-reedpond',
    hibernatedByDlc: false, pendingSyncStatus: null,
  };
  world.myShopCache = { id: 'shp_my', townId: 'lanzhou-reedpond', name: '迁居测试店', ownerPetId: 'me' };
  world.myShopCacheOwner = world.shopIdentityKey(HUB_URL, 'me');
  world.townShopsCache = [makeShop({ id: 'shp_stale_old' })];
  world.townShopsCacheKey = 'old-key';
  world.townShopsTotal = 5;

  const mr = await world.moveHubTown('beijing', NOW, world.stateGeneration);
  assert.equal(mr.ok, true, `迁居应成功：${mr.reason || ''}`);
  assert.equal(mr.townName, '北京');
  assert.match(mr.shopNote || '', /随迁居一起迁到「北京」/, 'shopNote 包含随迁城市说明');
  assert.match(mr.shopNote || '', /shp_my/);
  assert.equal(world.state.dlcEstate.shop.townId, 'beijing', '本地缓存店铺 townId 按 shopRelocation 更新');
  assert.equal(world.hubTownId, 'beijing');

  // 模拟存量异常：Hub 自家店仍挂旧城 lanzhou-reedpond（比如旧版迁居未随迁留下的历史店）
  mineShop.townId = 'lanzhou-reedpond';
  // 覆盖 GET /v1/shops?mine=1 让它返回 townId=lanzhou-reedpond（上面闭包读了 shop.townId，直接改 state 模拟不一致期间值）
  world.state.dlcEstate.shop.townId = 'lanzhou-reedpond';

  const prevHubList = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const u = new URL(String(input));
    if (u.pathname === '/v1/shops' && u.searchParams.get('mine') === '1') {
      return jsonRes({ shops: [mineShop], total: 1 });
    }
    return prevHubList(input, init);
  };

  // 1) 自愈失败：写 myShopTownNotice 且不进入 5 分钟成功冷却
  await world.execShopOp('mine', {}, NOW, world.stateGeneration);
  await waitUntil(() => !world.shopTownHealInflight && world.myShopTownNotice.includes('自动对齐到当前城市失败'), 3000, 'heal fail notice');
  assert.match(world.myShopTownNotice, /自家店仍挂在旧城/);
  assert.match(world.myShopTownNotice, /townId:lanzhou-reedpond/);
  const callsAfterFail = syncCalls;

  // 2) 紧接着第二次 mine：上次失败未冷却，允许立即重试并成功对齐
  syncMode = 'ok';
  mineShop.townId = 'lanzhou-reedpond';
  await world.execShopOp('mine', {}, NOW, world.stateGeneration);
  await waitUntil(() => !world.shopTownHealInflight && world.myShopTownNotice.includes('已自动从旧城迁回当前城市'), 3000, 'heal ok notice');
  assert.ok(syncCalls >= callsAfterFail + 1, '失败未设冷却，第二次可立即重试 sync-town');
  assert.equal(world.state.dlcEstate.shop.townId, 'beijing');
  assert.match(world.myShopTownNotice, /北京/);
});

test('FIX-395-01: 自定义 craft 补齐配方快照且买家端不按同名误配标准工坊', () => {
  const stdCraft = WORKBENCH_RECIPES.find((w) => w.station !== 'tea' && w.effect?.buff?.summary);
  assert.ok(stdCraft, '应存在带 buff 的标准工坊手作');
  const meta = buildShopListingRecipeMeta({
    itemName: stdCraft.name,
    itemKind: 'craft',
    quality: 'fine',
    itemMeta: { customRecipe: true },
    workbenchCatalog: WORKBENCH_RECIPES,
    dishCatalog: RECIPES,
  });
  assert.equal(meta.customRecipe, true);
  assert.equal(meta.recipeSnapshot?.kind, 'craft');
  assert.equal(meta.recipeSnapshot?.customRecipe, true);

  const desc = describeShopItemEffect(
    { itemName: stdCraft.name, itemKind: 'craft', quality: 'fine', meta },
    WORKBENCH_RECIPES,
  );
  assert.match(desc, /【自定义配方】/);
  assert.ok(!desc.includes(stdCraft.effect.buff.summary), '不应混入同名标准工坊 Buff');

  const descNoSnap = describeShopItemEffect(
    { itemName: stdCraft.name, itemKind: 'craft', quality: 'fine', meta: { customRecipe: true } },
    WORKBENCH_RECIPES,
  );
  assert.match(descNoSnap, /自定义配方（不套用同名标准工坊）/);

  const state = freshState();
  const res = applyShopVisitEffects(state, {
    shopId: 'shp_custom_craft',
    shopName: '手艺小馆',
    makerName: '阿猫',
    itemName: stdCraft.name,
    itemKind: 'craft',
    quality: 'fine',
    qty: 1,
    totalWhale: 30,
    orderId: 'ord_custom_craft_1',
    isRegular: false,
    meta,
    workbenchCatalog: WORKBENCH_RECIPES,
  }, NOW);
  const saved = state.workOutputs.find((w) => w.id === res.workOutputId);
  assert.ok(saved, '应写入作品仓');
  assert.equal(saved.jobId, 'shop-souvenir-shp_custom_craft', '不应套用同名标准工坊 jobId');
});

test('FIX-395-02/03/04: 饮品快照保留 stackKey、拦截 main_meal 槽位、老档 activeItemBuffs 未初始化不丢 Buff', () => {
  // FIX-395-02: stackKey 往返透传
  const norm = normalizeShopRecipeSnapshot({
    schemaVersion: 1,
    kind: 'drink',
    name: '特调冷萃',
    effectSummary: '提神',
    customRecipe: true,
    buff: {
      buffId: 'b_cold_brew',
      slot: 'aroma_drink',
      stackKey: 'coffee_boost_1',
      durationHours: 6,
      summary: '专注+5%',
      modifiers: { study_gain: 0.05 },
    },
  });
  assert.equal(norm?.buff?.stackKey, 'coffee_boost_1');

  // FIX-395-03: main_meal 槽位被拦截
  const blocked = normalizeShopRecipeSnapshot({
    schemaVersion: 1,
    kind: 'drink',
    name: '伪装正餐饮',
    effectSummary: '伪装',
    buff: {
      buffId: 'b_fake_meal',
      slot: 'main_meal',
      durationHours: 12,
      summary: '不应该生效',
      modifiers: { work_load: -0.1 },
    },
  });
  assert.equal(blocked?.buff, undefined, '饮品快照不得放行 main_meal 槽位');

  // FIX-395-04: 老档 activeItemBuffs === undefined 时快照分支与标准分支均自动初始化并写入
  const oldStateSnap = freshState();
  delete oldStateSnap.activeItemBuffs;
  const oldFx1 = applyShopVisitEffects(oldStateSnap, {
    shopId: 'shp_drink_1',
    shopName: '街角茶铺',
    makerName: '阿白',
    itemName: '特调冷萃',
    itemKind: 'drink',
    quality: 'fine',
    qty: 1,
    totalWhale: 15,
    orderId: 'ord_drink_snap',
    isRegular: false,
    meta: { customRecipe: true, recipeSnapshot: norm },
    workbenchCatalog: WORKBENCH_RECIPES,
  }, NOW);
  drinkNow(oldStateSnap, oldFx1);
  assert.ok(Array.isArray(oldStateSnap.activeItemBuffs) && oldStateSnap.activeItemBuffs.length === 1);
  assert.equal(oldStateSnap.activeItemBuffs[0].stackKey, 'coffee_boost_1');

  const stdDrink = WORKBENCH_RECIPES.find((w) => w.station === 'tea' && w.effect?.buff);
  assert.ok(stdDrink, '应存在标准茶饮配方');
  const oldStateStd = freshState();
  delete oldStateStd.activeItemBuffs;
  const oldFx2 = applyShopVisitEffects(oldStateStd, {
    shopId: 'shp_drink_2',
    shopName: '街角茶铺',
    makerName: '阿白',
    itemName: stdDrink.name,
    itemKind: 'drink',
    quality: 'good',
    qty: 1,
    totalWhale: 12,
    orderId: 'ord_drink_std',
    isRegular: false,
    meta: { jobId: stdDrink.id },
    workbenchCatalog: WORKBENCH_RECIPES,
  }, NOW);
  drinkNow(oldStateStd, oldFx2);
  assert.ok(Array.isArray(oldStateStd.activeItemBuffs) && oldStateStd.activeItemBuffs.length === 1);
});

test('FIX-395-05: refreshShopsCatalog 分页中途失败不覆盖已有缓存并返回 ok: false', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'life-page-fail-'));
  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
    rmSync(tmp, { recursive: true, force: true });
  });

  const world = makeWorld(tmp);
  const existingCache = [makeShop({ id: 'shp_prev_good', name: '旧完整缓存店' })];
  world.townShopsCache = existingCache;
  world.townShopsUpdatedAt = 123456;
  world.townShopsTotal = 1;

  globalThis.fetch = async (input) => {
    const u = new URL(String(input));
    if (u.pathname === '/v1/shops') {
      const offset = Number(u.searchParams.get('offset') || '0');
      if (offset === 0) {
        const page1 = Array.from({ length: 100 }, (_, i) => makeShop({ id: `shp_p1_${i}`, name: `第一页店${i}` }));
        return jsonRes({ shops: page1, total: 150, scope: 'all', towns: [] });
      }
      return errRes('第2页超时', 503, 'PAGE_FAIL');
    }
    return jsonRes({});
  };

  const res = await world.refreshShopsCatalog({ scope: 'all', force: true, fetchAllPages: true });
  assert.equal(res.ok, false, '分页中断应返回 ok: false');
  assert.equal(res.staleCache, true);
  assert.equal(world.townShopsCache.length, 1, '不应覆盖已有完整缓存');
  assert.equal(world.townShopsCache[0].id, 'shp_prev_good');
  assert.equal(world.townShopsUpdatedAt, 123456);
  assert.ok(world.townShopsError.length > 0, '应记录 townShopsError');
});
