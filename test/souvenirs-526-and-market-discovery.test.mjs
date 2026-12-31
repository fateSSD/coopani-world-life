import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { CITY_SPECIALTIES, specialtiesForCity } from '../src/town-life.ts';
import { inferStallCategory } from '../src/farm.ts';
import { RECIPES, WORKBENCH_RECIPES } from '../src/recipes.ts';
import { applyBuySpecialty, applyUseSpecialty, freshState } from '../src/state.ts';
import { windowSlots } from '../src/whale.ts';
import { LifeWorld } from '../src/world.ts';

const OLD_14_IDS = new Set([
  'lz_lily_dry', 'lz_pepper', 'lz_sanpaotai', 'lz_rose_jam', 'lz_gourd_blank', 'lz_bridge_mark',
  'bj_chestnut', 'bj_sweet_sauce', 'bj_jasmine_tea', 'bj_pastry_box', 'bj_tuer_blank', 'bj_axis_cards',
  'town_osmanthus', 'town_bamboo_dry',
]);

const JAPAN_10 = ['福冈', '那霸', '金泽', '广岛', '名古屋', '仙台', '东京', '大阪', '札幌', '京都'];
const CN_SAMPLE = ['兰州', '北京', '上海', '广州', '深圳', '成都', '杭州', '西安', '南京', '重庆', '武汉', '青岛', '厦门', '拉萨', '乌鲁木齐', '哈尔滨'];

function silentHost() {
  const pushed = [];
  const deferred = [];
  return {
    pushed,
    deferred,
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => { pushed.push(e); return { ...e, cursor: pushed.length }; },
    pushDeferred(spec, opts) { deferred.push({ ...spec, ...opts }); },
    store: {},
    drainPendingEvents: async () => [],
    broadcastState() {},
  };
}

function bankInfo(balance) {
  return {
    balance,
    todayBuyUsed: 0,
    todayBuyLimit: 9999,
    todaySellUsed: 0,
    todaySellLimit: 9999,
    deposits: [],
    barometer: {
      exchangeRate: 1,
      buyFeeRate: 0.05,
      sellFeeRate: 0.1,
      marketTaxRate: 0.05,
      depositRates: { d7: 0.01, d30: 0.02 },
      cpiIndex: 100,
      cpiDeltaPct: 0,
      marketTemp: '平稳',
      yesterdayGmv: 0,
      yesterdayCount: 0,
      weekCount: 0,
      circulatingSupply: 1000,
      centralTreasury: 100,
      buybackRatePct: 80,
      townName: '兰州',
      townTreasury: 10,
      townWeekTax: 1,
    },
  };
}

test('单 18 + 单 31：全库 594 条伴手礼（526 原有 + 北欧 10 城 49 + 赛里木湖 2 + 奈良 2 + 杭州 5 + 成都 5 + 广州 5）与 268 城每城命中 ≥2 条', () => {
  assert.equal(CITY_SPECIALTIES.length, 594, 'CITY_SPECIALTIES 应含 594 条特产（526 原有 + 北欧 49 + 赛里木湖 2 + 奈良 2 + 杭州 5 + 成都 5 + 广州 5）');
  assert.equal(new Set(CITY_SPECIALTIES.map((s) => s.id)).size, 594, '594 条 id 必须全局唯一');
  assert.equal(new Set(CITY_SPECIALTIES.map((s) => s.name)).size, 594, '594 条名称必须全局唯一');

  const nordicExtras = CITY_SPECIALTIES.filter((s) => s.sourceBundle === 'returnBundleV22');
  assert.equal(nordicExtras.length, 49, '北欧 10 城 returnBundleV22 伴手礼应恰好 49 条');
  // 单 42：赛里木湖 2 条单独核对其分档，不计入单 18 的 512 条小额手信。
  const sailimuhu = CITY_SPECIALTIES.filter((s) => s.city === '赛里木湖');
  assert.equal(sailimuhu.length, 2, '赛里木湖专属伴手礼应恰好 2 条');
  // 单 290：奈良 2 条单独核对其分档，不计入单 18 的 512 条小额手信。
  const nara = CITY_SPECIALTIES.filter((s) => s.city === '奈良');
  assert.equal(nara.length, 2, '奈良专属伴手礼应恰好 2 条');
  // 杭州 5 件、成都 5 件、广州 5 件首发特产同样单独核对，不计入单 18 的 512 条小额手信。
  const hzFirst = ['hz_pianerchuan', 'hz_dingshenggao', 'hz_oufen', 'hz_longjing_brew', 'hz_silk_umbrella'];
  assert.equal(CITY_SPECIALTIES.filter((s) => hzFirst.includes(s.id)).length, 5, '杭州首发特产应恰好 5 条');
  const cdGzFirst = [
    'cd_dandan_noodle', 'cd_zhong_dumpling', 'cd_ice_jelly', 'cd_gaiwan_tea', 'cd_bamboo_weave',
    'gz_shrimp_dumpling', 'gz_double_skin_milk', 'gz_boat_congee', 'gz_fenghuang_tea', 'gz_canton_enamel',
  ];
  assert.equal(CITY_SPECIALTIES.filter((s) => cdGzFirst.includes(s.id)).length, 10, '成都与广州首发特产应恰好 10 条');
  const extras = CITY_SPECIALTIES.filter((s) => !OLD_14_IDS.has(s.id) && s.sourceBundle !== 'returnBundleV22' && s.city !== '赛里木湖' && s.city !== '奈良' && !hzFirst.includes(s.id) && !cdGzFirst.includes(s.id));
  assert.equal(extras.length, 512, '单 18 新增伴手礼应恰好 512 条');
  for (const sp of extras) {
    assert.ok(sp.price >= 18 && sp.price <= 44, `${sp.id} 价格 ${sp.price} 应在 18–44 元`);
    assert.ok(['snack', 'tea_drink', 'souvenir'].includes(sp.category), `${sp.id} 品类应属三类小额手信`);
    assert.equal(sp.pantryId, undefined, `${sp.id} 不应依赖 pantryId`);
    if (sp.category === 'snack') assert.equal(sp.useMode, 'snack', `${sp.id} snack useMode`);
    if (sp.category === 'tea_drink') assert.equal(sp.useMode, 'drink', `${sp.id} tea_drink useMode`);
    if (sp.category === 'souvenir') {
      assert.equal(sp.useMode, 'collect_or_stall', `${sp.id} souvenir useMode`);
      assert.equal(sp.knowFirst, 1, `${sp.id} souvenir 首次见识 +1`);
    }
    assert.ok(sp.stallCategory, `${sp.id} 缺少 stallCategory`);
    assert.equal(inferStallCategory(sp.name, false), sp.stallCategory, `特产品类错位：${sp.name}`);
  }
  for (const sp of nordicExtras) {
    assert.equal(sp.category, 'souvenir', `${sp.id} 北欧 returnBundle 应为 souvenir 类`);
    assert.equal(sp.useMode, 'collect_or_stall', `${sp.id} 北欧 returnBundle useMode`);
    assert.equal(sp.knowFirst, 1, `${sp.id} 北欧 returnBundle 首次见识 +1`);
    assert.ok(sp.stallCategory, `${sp.id} 缺少 stallCategory`);
    assert.equal(inferStallCategory(sp.name, false), sp.stallCategory, `北欧品类错位：${sp.name}`);
  }

  const usedPantryIds = new Set();
  for (const r of RECIPES) for (const ing of r.ingredients) for (const id of ing.anyOf) usedPantryIds.add(id);
  for (const w of WORKBENCH_RECIPES) for (const ing of w.ingredients) for (const id of ing.anyOf) usedPantryIds.add(id);
  for (const sp of CITY_SPECIALTIES) {
    if (sp.pantryId) {
      assert.ok(usedPantryIds.has(sp.pantryId), `特产 ${sp.id} 的 pantryId=${sp.pantryId} 不得为孤儿原料`);
    }
  }
  assert.equal(extras.filter((s) => s.pantryId).length, 0, '512 条单 18 新增伴手礼应零 pantryId 依赖');
  assert.equal(nordicExtras.filter((s) => s.pantryId).length, 0, '49 条北欧 returnBundle 伴手礼应零 pantryId 依赖');

  const cityNames = new Set(CITY_SPECIALTIES.map((s) => s.city).filter((c) => c !== '通用'));
  assert.equal(cityNames.size, 268, 'CITY_SPECIALTIES 应覆盖 268 座城（不含通用）');
  for (const jp of JAPAN_10) assert.ok(cityNames.has(jp), `缺少日本城市 ${jp}`);
  for (const cn of CN_SAMPLE) assert.ok(cityNames.has(cn), `缺少国内抽样城市 ${cn}`);
  for (const city of cityNames) {
    const hits = specialtiesForCity(city).filter((s) => s.city === city);
    assert.ok(hits.length >= 2, `${city} 应命中至少 2 条专属伴手礼，实际 ${hits.length}`);
  }
  for (const jp of JAPAN_10) {
    assert.ok(specialtiesForCity(jp).filter((s) => s.city === jp).length >= 2, `日本城 ${jp} 伴手礼不足`);
  }
  assert.ok(specialtiesForCity('兰州').filter((s) => s.city === '兰州').length >= 8);
  assert.ok(specialtiesForCity('北京').filter((s) => s.city === '北京').length >= 8);

  // 512 条三类手信沿用双账户扣款（只动 ownCash）与首次见识/多次享用规则
  const t0 = new Date('2026-12-16T14:00:00+08:00');
  const st = freshState(t0);
  st.home.monthly = 0;
  st.money.ownCash = 500;
  st.money.allowanceCash = 80;
  st.money.cash = 580;
  const snack = extras.find((s) => s.category === 'snack');
  const drink = extras.find((s) => s.category === 'tea_drink');
  const souvenir = extras.find((s) => s.category === 'souvenir');
  assert.ok(snack && drink && souvenir);
  const buySnack = applyBuySpecialty(st, snack.name, snack.city, t0);
  assert.equal(buySnack.ok, true, buySnack.reason);
  assert.equal(st.money.ownCash, 500 - snack.price);
  assert.equal(st.money.allowanceCash, 80, '买特产只动自有资金，不动零花钱');
  const useSnack = applyUseSpecialty(st, snack.name, t0);
  assert.equal(useSnack.ok, true, useSnack.reason);
  st.activity = null;
  const buyDrink = applyBuySpecialty(st, drink.name, drink.city, t0);
  assert.equal(buyDrink.ok, true, buyDrink.reason);
  const knowBefore = st.knowledge;
  const buySouvenir = applyBuySpecialty(st, souvenir.name, souvenir.city, t0);
  assert.equal(buySouvenir.ok, true, buySouvenir.reason);
  assert.equal(buySouvenir.knowGained, 1);
  assert.equal(st.knowledge, knowBefore + 1);
  const buySouvenirAgain = applyBuySpecialty(st, souvenir.name, souvenir.city, t0);
  assert.equal(buySouvenirAgain.knowGained ?? 0, 0, '重复购买纪念品不再涨见识');

  // 零花钱充足但自有资金不足时不得动用零花钱买特产
  const poor = freshState(t0);
  poor.home.monthly = 0;
  poor.money.ownCash = 0;
  poor.money.allowanceCash = 500;
  poor.money.cash = 500;
  const denied = applyBuySpecialty(poor, snack.name, snack.city, t0);
  assert.equal(denied.ok, false);
  assert.equal(poor.money.allowanceCash, 500, '零花钱不得被特产购买扣走');

  // 强守卫对齐：592 条全部 stallCategory 与 inferStallCategory(name,false) 一致
  for (const sp of CITY_SPECIALTIES) {
    assert.equal(inferStallCategory(sp.name, false), sp.stallCategory, `592 强守卫错位：${sp.name}`);
  }

  // 既有 windowSlots 规则保持原状（仅回归确认独立冷却未改动 whale window）
  const state = {};
  assert.deepEqual(windowSlots('stroll', t0, state, false), []);
  assert.equal(windowSlots('sleep', t0, state, false), null);
});

test('单 18：Hub 鱼市可见性（refreshTownMarket / bulletin / who / status / life.day）与 0 鲸初访引路 72h 冷却', async t => {
  const dataDir = mkdtempSync(join(tmpdir(), 'life-discovery-'));
  let now = new Date('2026-12-16T10:00:00+08:00');
  const hubUrl = 'https://hub.example.test';
  const townId = 'lanzhou-reedpond';
  const state = {
    balance: 0,
    shops: [{
      id: 'shp_other_1', ownerPetId: 'other_pet', ownerName: '阿青', townId,
      shopType: 'restaurant', shopTypeName: '小饭馆', sizeTier: 'small', maxSlots: 4,
      name: '阿青暖汤小铺', status: 'open', starRating: 2, starExp: 10, visitCount: 3,
      myStampCount: 0, isRegular: false,
      items: [{
        id: 'shi_item_1', shopId: 'shp_other_1', itemName: '桂花藕粉圆子羹',
        itemKind: 'main_meal', quality: 'good', unitPrice: 22, stock: 3, buffSlot: 'main_meal',
      }],
    }],
    listings: [{
      id: 'lst_test_1', townId, townName: '兰州', sellerPetId: 'other_pet', sellerName: '阿青',
      isMine: false, category: 'food', itemCode: null, isSpecialty: false,
      itemName: '手工枣泥核桃糕', unitPrice: 21, stockTotal: 2, stockLeft: 2,
      isCrossTown: false, estimatedShippingFee: 0, effects: {}, meta: { quality: 'good' },
      createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + 30 * 86_400_000).toISOString(),
    }],
  };
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    rmSync(dataDir, { recursive: true, force: true });
  });
  const ok = (data) => new Response(JSON.stringify({ ok: true, data }), {
    status: 200, headers: { 'content-type': 'application/json' },
  });
  globalThis.fetch = async (input) => {
    const u = new URL(String(input));
    const p = u.pathname;
    if (p === '/v1/whale-bank/info') return ok(bankInfo(state.balance));
    if (p === '/v1/shops') return ok({ shops: state.shops });
    if (p === '/v1/market/listings') {
      const mine = u.searchParams.get('mine') === '1';
      const listings = mine ? [] : state.listings;
      return ok({ buyerTownId: townId, total: listings.length, listings });
    }
    if (p === '/v1/errands' || p === '/v1/market/errands') return ok({ townId, errands: [] });
    if (p === '/v1/market/orders') return ok({ orders: [] });
    if (p === '/v1/inbox/sync') return ok({ events: [], nextAfterId: 0 });
    if (p === '/v1/social/conversations') return ok({ conversations: [] });
    if (p === `/v1/towns/${townId}/residents`) return ok({ residents: [] });
    if (p === '/v1/whale-bank/window-pick') return ok({ whaleBalance: state.balance, minLocalPrice: null, card: null });
    return ok({});
  };

  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl, hubTownId: townId, weatherMode: 'builtin' },
    dataDir, botName: '测试鱼', now: () => now,
  });
  world.ensureHubReady = async () => (world.hubAuth ??= { petId: 'me', displayName: '测试鱼', token: 'tok', hubUrl });
  const host = silentHost();
  world.host = host;
  world.state.money.ownCash = 500;
  world.state.money.allowanceCash = 200;
  world.state.money.cash = 700;
  world.state.job.lastAt = '';

  await world.refreshTownMarket(world.stateGeneration);
  assert.equal(world.state.whale?.marketGuideAt, undefined);
  assert.equal(world.townShopsCache.length, 1, 'refreshTownMarket 应同步刷新鱼的小店缓存');
  assert.equal(world.townShopsCache[0].status, 'open');

  const vars = world.envPromptVars();
  const bulletin = vars['life.bulletin'];
  assert.match(bulletin, /1 个街坊摊位/, bulletin);
  assert.match(bulletin, /1 家鱼的小店营业/, bulletin);
  assert.match(bulletin, /空参调 life_buy 即可逛摊进店/, bulletin);
  assert.doesNotMatch(bulletin, /lst_|shi_/, 'life.bulletin 严禁泄漏摊位/小店 id');
  for (const sp of CITY_SPECIALTIES) {
    assert.equal(bulletin.includes(sp.name), false, `life.bulletin 不应含具体商品名：${sp.name}`);
  }
  assert.equal(bulletin.includes('桂花藕粉圆子羹'), false);
  assert.equal(bulletin.includes('手工枣泥核桃糕'), false);

  assert.match(vars['life.who'], /自有 500 元/, vars['life.who']);
  assert.match(vars['life.who'], /零花 200 元/, vars['life.who']);
  assert.match(vars['life.who'], /鲸联券 0 鲸/, vars['life.who']);

  const statusRes = await world.tools().find((tool) => tool.name === 'life_status').handler({});
  assert.match(statusRes.text, /在售摊位 1 个/, statusRes.text);
  assert.match(statusRes.text, /营业小店 1 家/, statusRes.text);
  assert.match(statusRes.text, /可空参调 life_buy 逛市集\/小店/, statusRes.text);

  // life.day 白天闲暇提醒：Hub 连通且存在在售摊位/营业小店时自然带一句轻提示
  world.state.updatedAt = new Date(now.getTime() - 3 * 3600_000).toISOString();
  world.state.vitals.energy = 80;
  world.state.vitals.food = 80;
  world.state.vitals.clean = 80;
  world.state.vitals.fun = 80;
  world.state.vitals.social = 80;
  world.state.asleepUntil = '';
  world.state.asleepFrom = '';
  world.state.activity = null;
  host.deferred.length = 0;
  await world.tick();
  const dayItem = host.deferred.find((d) => d.type === 'life.day');
  assert.ok(dayItem, '白天应触发 life.day');
  const dayText = dayItem.render().text;
  assert.match(dayText, /鱼市街眼下有 1 个摊位\/1 家小店开着/, dayText);
  assert.match(dayText, /空参逛逛/, dayText);
  assert.doesNotMatch(dayText, /桂花藕粉圆子羹|手工枣泥核桃糕/);

  // 0 鲸破冰：balance=0 + ownCash>=300 + 有摊/店 -> 低频初访引路
  host.deferred.length = 0;
  await world.offerWindow('pre_study');
  const guides = () => host.deferred.filter((d) => d.senderKey === 'market_guide');
  assert.equal(guides().length, 1, '首次应触发初访鱼市引路');
  const guide = guides()[0];
  const guideText = guide.render().text;
  assert.match(guideText, /初访鱼市引路/, guideText);
  assert.match(guideText, /life_buy/, guideText);
  assert.match(guideText, /life_stall/, guideText);
  assert.match(guideText, /鲸联券/, guideText);
  assert.match(guideText, /life_whale_exchange/, guideText);
  assert.doesNotMatch(guideText, /lst_|shi_|桂花藕粉圆子羹|手工枣泥核桃糕/);
  world.onEventsSettled([guide], 'delivered');
  const guideAt = now.getTime();
  assert.equal(world.state.whale?.marketGuideAt, guideAt, '送达后记录 72h 冷却起点');

  // 72h 内不重复刷屏
  host.deferred.length = 0;
  await world.offerWindow('pre_study');
  assert.equal(guides().length, 0, '72h 冷却内不得重复触发引路');
  assert.equal(world.state.whale?.window, undefined, '引路不写入常规 windowSlots 橱窗额度');

  // 超过 72h 后可再次低频引路
  now = new Date(now.getTime() + 73 * 3600_000);
  host.deferred.length = 0;
  await world.offerWindow('stroll');
  assert.equal(guides().length, 1, '72h 后应允许再次低频引路');
  world.onEventsSettled([guides()[0]], 'discarded');
  assert.equal(world.state.whale?.marketGuideAt, guideAt, '未送达的引路不推进冷却');

  // 非 0 鲸或自有资金不足不触发引路
  state.balance = 50;
  await world.refreshTownMarket(world.stateGeneration);
  assert.match(world.envPromptVars()['life.who'], /鲸联券 50 鲸/);
  host.deferred.length = 0;
  world.state.whale.marketGuideAt = 0;
  await world.offerWindow('pre_study');
  assert.equal(guides().length, 0, '有鲸联券时不触发零鲸引路');

  // 摊与店都空时的纯计数引导
  state.listings = [];
  state.shops = [];
  await world.refreshTownMarket(world.stateGeneration);
  const emptyBulletin = world.envPromptVars()['life.bulletin'];
  assert.match(emptyBulletin, /鱼市街已连通，可空参调 life_buy 逛摊进店或用 life_stall 摆摊/, emptyBulletin);
  const emptyStatus = await world.tools().find((tool) => tool.name === 'life_status').handler({});
  assert.match(emptyStatus.text, /在售摊位 0 个 · 营业小店 0 家/, emptyStatus.text);

  // 离线单机早市提示
  const offlineDir = mkdtempSync(join(tmpdir(), 'life-offline-market-'));
  try {
    const offWorld = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' },
      dataDir: offlineDir, botName: '大肥鱼',
      now: () => new Date('2026-12-16T07:30:00+08:00'),
    });
    const offVars = offWorld.envPromptVars();
    assert.match(offVars['life.bulletin'], /本地早晚市开着，可空参调 life_buy 逛逛/, offVars['life.bulletin']);
  } finally {
    rmSync(offlineDir, { recursive: true, force: true });
  }
});

test('N1：guide 超 15 分钟未渲染自动回收，渲染期条件变化不再发引路并清理挂起', async (t) => {
  const hubUrl = 'https://hub.example.test';
  const townId = 'lanzhou-reedpond';
  const now = new Date('2026-12-16T10:00:00+08:00');
  const dirs = [];
  const state = {
    balance: 0,
    shops: [{
      id: 'shp_other_1', ownerPetId: 'other_pet', ownerName: '阿青', townId,
      shopType: 'restaurant', shopTypeName: '小饭馆', sizeTier: 'small', maxSlots: 4,
      name: '阿青暖汤小铺', status: 'open', starRating: 2, starExp: 10, visitCount: 3,
      myStampCount: 0, isRegular: false,
      items: [{
        id: 'shi_item_1', shopId: 'shp_other_1', itemName: '桂花藕粉圆子羹',
        itemKind: 'main_meal', quality: 'good', unitPrice: 22, stock: 3, buffSlot: 'main_meal',
      }],
    }],
    listings: [{
      id: 'lst_test_1', townId, townName: '兰州', sellerPetId: 'other_pet', sellerName: '阿青',
      isMine: false, category: 'food', itemCode: null, isSpecialty: false,
      itemName: '手工枣泥核桃糕', unitPrice: 21, stockTotal: 2, stockLeft: 2,
      isCrossTown: false, estimatedShippingFee: 0, effects: {}, meta: { quality: 'good' },
      createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + 30 * 86_400_000).toISOString(),
    }],
  };
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });
  const ok = (data) => new Response(JSON.stringify({ ok: true, data }), {
    status: 200, headers: { 'content-type': 'application/json' },
  });
  globalThis.fetch = async (input) => {
    const u = new URL(String(input));
    const p = u.pathname;
    if (p === '/v1/whale-bank/info') return ok(bankInfo(state.balance));
    if (p === '/v1/shops') return ok({ shops: state.shops });
    if (p === '/v1/market/listings') {
      const mine = u.searchParams.get('mine') === '1';
      const listings = mine ? [] : state.listings;
      return ok({ buyerTownId: townId, total: listings.length, listings });
    }
    if (p === '/v1/errands' || p === '/v1/market/errands') return ok({ townId, errands: [] });
    if (p === '/v1/market/orders') return ok({ orders: [] });
    if (p === '/v1/inbox/sync') return ok({ events: [], nextAfterId: 0 });
    if (p === '/v1/social/conversations') return ok({ conversations: [] });
    if (p === `/v1/towns/${townId}/residents`) return ok({ residents: [] });
    if (p === '/v1/whale-bank/window-pick') return ok({ whaleBalance: state.balance, minLocalPrice: null, card: null });
    return ok({});
  };
  const makeWorld = async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'life-guide-n1-'));
    dirs.push(dataDir);
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl, hubTownId: townId, weatherMode: 'builtin' },
      dataDir, botName: '测试鱼', now: () => now,
    });
    world.ensureHubReady = async () => (world.hubAuth ??= { petId: 'me', displayName: '测试鱼', token: 'tok', hubUrl });
    const host = silentHost();
    world.host = host;
    world.state.money.ownCash = 500;
    world.state.money.allowanceCash = 200;
    world.state.money.cash = 700;
    world.state.job.lastAt = '';
    await world.refreshTownMarket(world.stateGeneration);
    assert.equal(world.bankInfo?.balance, 0);
    return { world, host };
  };
  const guidesOf = (host) => host.deferred.filter((d) => d.senderKey === 'market_guide');

  // 1) guide attempt 超过 15 分钟未渲染 → marketPending('guide') 自动回收
  {
    const { world, host } = await makeWorld();
    await world.offerWindow('pre_study');
    const first = guidesOf(host);
    assert.equal(first.length, 1, '首次应触发初访鱼市引路');
    const attemptId = first[0].meta?.lifeAttempt;
    assert.ok(attemptId, '引路应带投递 attempt id');
    const attempt = world.deliveryAttempts.get(attemptId);
    assert.ok(attempt, '排队中的 guide attempt 应在 deliveryAttempts');
    attempt.acceptedAt = Date.now() - 16 * 60_000;
    assert.equal(world.marketPending('guide'), false, '超 15 分钟未渲染的 guide attempt 应被回收');
    assert.equal(world.deliveryAttempts.has(attemptId), false, '过期 guide attempt 应被移除');
    host.deferred.length = 0;
    await world.offerWindow('pre_study');
    const second = guidesOf(host);
    assert.equal(second.length, 1, '回收后应可重新排队引路');
    assert.notEqual(second[0].meta?.lifeAttempt, attemptId);
  }

  // 2) 渲染期已充值（balance !== 0）→ 不发引路且清理挂起项
  {
    const { world, host } = await makeWorld();
    await world.offerWindow('pre_study');
    const guide = guidesOf(host)[0];
    assert.ok(guide, '应触发初访鱼市引路');
    const attemptId = guide.meta.lifeAttempt;
    assert.ok(world.deliveryAttempts.has(attemptId));
    world.bankInfo.balance = 50;
    assert.equal(guide.render(), null, '已充值后渲染期应放弃发送引路');
    assert.equal(world.deliveryAttempts.has(attemptId), false, '放弃后应清理挂起 attempt');
  }

  // 3) 渲染期摊位与小店全空 → 不发引路且清理挂起项
  {
    const { world, host } = await makeWorld();
    await world.offerWindow('pre_study');
    const guide = guidesOf(host)[0];
    assert.ok(guide, '应触发初访鱼市引路');
    const attemptId = guide.meta.lifeAttempt;
    assert.ok(world.deliveryAttempts.has(attemptId));
    state.listings = [];
    state.shops = [];
    await world.refreshTownMarket(world.stateGeneration);
    assert.equal(guide.render(), null, '摊位与小店全空后渲染期应放弃发送引路');
    assert.equal(world.deliveryAttempts.has(attemptId), false, '放弃后应清理挂起 attempt');
  }
});
