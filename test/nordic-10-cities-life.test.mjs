import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { LIFE_DEFAULTS } from '../src/config.ts';
import { CITY_TAGS, CITY_TAGS_COUNT, cityTagOf } from '../src/city-tags.ts';
import { CITY_SPECIALTIES, findSpecialty } from '../src/town-life.ts';
import {
  NORDIC_CITY_SPECIALTIES, NORDIC_CITY_SPECIALTY_COUNT, NORDIC_CITY_SPECIALTY_CITIES,
} from '../src/city-specialties.ts';
import { applyBuySpecialty, collectedSouvenirCatalogIds, freshState } from '../src/state.ts';
import { SOUVENIR_SMALL_UNIT_CAP, SOUVENIR_TRIP_ALLOWANCE_CAP } from '../src/wallet.ts';
import { readJourney } from '../src/bridge.ts';
import { LifeWorld } from '../src/world.ts';

const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

/** 单 31 权威北欧 10 城表（坐标/时区以外的标签与 returnBundleV22 核心伴手礼，来自 10_journey.md）。 */
const EXPECTED_NORDIC = [
  {
    id: 'copenhagen', name: '哥本哈根', country: 'DK', coastal: true, historic: false,
    tags: ['童话运河', '骑行之都', '北欧设计', 'Hygge生活', '海港古城'],
    items: {
      cph_souv_nyhavn_magnet: 45, cph_souv_andersen_bookmark: 38, cph_shop_ceramic_mug: 198,
      cph_pack_licorice: 42, cph_pack_butter_cookies: 58, cph_shop_nordic_coffee: 135,
    },
  },
  {
    id: 'aarhus', name: '奥胡斯', country: 'DK', coastal: true, historic: false,
    tags: ['微笑之城', '彩虹全景美术馆', '拉丁区古巷', '海湾大学城'],
    items: {
      aar_souv_rainbow_magnet: 48, aar_shop_design_poster: 145,
      aar_pack_caramel: 45, aar_shop_ceramic_plate: 168,
    },
  },
  {
    id: 'stockholm', name: '斯德哥尔摩', country: 'SE', coastal: true, historic: false,
    tags: ['北方威尼斯', '十四座岛屿', 'Fika咖啡', '诺贝尔之城', '地下艺术地铁'],
    items: {
      sto_souv_dala_keychain: 55, sto_souv_oldtown_postcards: 35, sto_shop_dala_horse: 188,
      sto_pack_lingonberry: 48, sto_pack_cinnamon_spice: 36, sto_shop_royal_tea: 145,
    },
  },
  {
    id: 'gothenburg', name: '哥德堡', country: 'SE', coastal: true, historic: false,
    tags: ['西海岸海鲜', '蓝色复古电车', '哈加巨型肉桂卷', '群岛渡轮'],
    items: {
      got_souv_tram_magnet: 42, got_shop_rain_tote: 178,
      got_pack_sea_salt: 46, got_shop_coffee_tin: 138,
    },
  },
  {
    id: 'kiruna', name: '基律纳', country: 'SE', coastal: false, historic: false,
    tags: ['北极圈极光', '冰酒店发源地', '极地夜火车', '萨米文化'],
    items: {
      kir_souv_aurora_pin: 48, kir_shop_kuksa_cup: 240,
      kir_pack_cloudberry_jam: 58, kir_shop_reindeer_wool: 260,
    },
  },
  {
    id: 'oslo', name: '奥斯陆', country: 'NO', coastal: true, historic: false,
    tags: ['峡湾首都', '大理石歌剧院', '蒙克艺术', '峡湾漂浮桑拿', '维京极地史'],
    items: {
      osl_souv_viking_magnet: 48, osl_souv_munch_bookmark: 32, osl_shop_wool_mittens: 240,
      osl_pack_brunost: 55, osl_pack_sea_choc: 45, osl_shop_cheese_slicer: 118,
    },
  },
  {
    id: 'bergen', name: '卑尔根', country: 'NO', coastal: true, historic: false,
    tags: ['峡湾门户', '世界遗产木屋', '雨城烟雾', '高山缆车', '挪威鱼市'],
    items: {
      bgo_souv_bryggen_magnet: 48, bgo_shop_rain_poncho: 198,
      bgo_pack_fish_spice: 42, bgo_shop_wool_socks: 135,
    },
  },
  {
    id: 'tromso', name: '特罗姆瑟', country: 'NO', coastal: true, historic: false,
    tags: ['北极之门', '世界极光之都', '无铁路海岛城', '海达路德邮轮', '峡湾缆车'],
    items: {
      tos_souv_cathedral_magnet: 52, tos_shop_arctic_beanie: 210,
      tos_pack_berry_tea: 48, tos_shop_fish_oil: 165,
    },
  },
  {
    id: 'helsinki', name: '赫尔辛基', country: 'FI', coastal: true, historic: false,
    tags: ['波罗的海女儿', '设计之都', '滨海木屋桑拿', '岩石教堂', '姆明故乡'],
    items: {
      hel_souv_moomin_badge: 52, hel_souv_birch_coaster: 46, hel_shop_moomin_mug: 185,
      hel_pack_fazer_choc: 38, hel_pack_wild_blueberry: 58, hel_shop_berry_tea_box: 148,
    },
  },
  {
    id: 'rovaniemi', name: '罗瓦涅米', country: 'FI', coastal: false, historic: false,
    tags: ['圣诞老人故乡', '北极圈跨越线', '森林雪屋', '极地夜火车', '拉普兰秘境'],
    items: {
      rvn_souv_arctic_postcard: 35, rvn_souv_reindeer_magnet: 48, rvn_shop_lapland_mug: 195,
      rvn_pack_lingon_tea: 45, rvn_shop_cloudberry_gift: 158,
    },
  },
];

const EXPECTED_ITEMS = new Map();
for (const city of EXPECTED_NORDIC) {
  for (const [id, price] of Object.entries(city.items)) {
    EXPECTED_ITEMS.set(id, { cityId: city.id, city: city.name, price });
  }
}

function makeHost() {
  const pushed = [];
  const warnings = [];
  return {
    pushed,
    warnings,
    log: {
      trace() {}, debug() {}, info() {},
      warn: (...a) => warnings.push(a.join(' ')),
      error: (...a) => warnings.push(a.join(' ')),
    },
    pushEvent: async (e) => { pushed.push(e); return { cursor: pushed.length }; },
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
    broadcastState() {},
  };
}

function makePngWorld(dataDir, extraCfg = {}, nowRef = { t: new Date('2026-12-17T10:00:00+08:00') }) {
  const cfg = {
    ...LIFE_DEFAULTS(),
    enabled: true,
    weatherMode: 'builtin',
    imageEnabled: true,
    imageProtocol: 'openai',
    imagePreset: 'doubao',
    imageApi: 'https://api.example.test/v1',
    imageKey: 'sk-test',
    imageModel: 'test-model',
    imageUseRefs: true,
    ...extraCfg,
  };
  const world = new LifeWorld({ cfg, dataDir, botName: '测试鱼', now: () => nowRef.t });
  const host = makeHost();
  world.host = host;
  world.log = host.log;
  return { world, host, nowRef };
}

test('单 31 Life：city-tags 268 城、北欧 10 城标签/沿海/史实口径与 Journey 100% 对齐', async () => {
  assert.equal(CITY_TAGS_COUNT, 268);
  assert.equal(Object.keys(CITY_TAGS).length, 268);
  const allIds = Object.values(CITY_TAGS).map((x) => x.id);
  assert.equal(new Set(allIds).size, 268, '268 城 id 必须零重复');

  for (const city of EXPECTED_NORDIC) {
    const info = CITY_TAGS[city.name];
    assert.ok(info, `缺少北欧城市 ${city.name}`);
    assert.equal(info.id, city.id, `${city.name} id`);
    assert.equal(info.country, city.country, `${city.name} country`);
    assert.deepEqual(info.tags, city.tags, `${city.name} tags`);
    assert.equal(info.isCoastal, city.coastal, `${city.name} isCoastal`);
    assert.equal(info.isHistoric, city.historic, `${city.name} isHistoric`);
    assert.equal(info.isHistoric, city.tags.includes('古都') || city.tags.includes('古城'), `${city.name} 既有 isHistoric 标签口径`);
    assert.equal(cityTagOf(city.name)?.id, city.id);
  }
  // 沿海判定口径：8 座沿海为 true，kiruna/rovaniemi 内陆为 false
  assert.equal(cityTagOf('基律纳')?.isCoastal, false);
  assert.equal(cityTagOf('罗瓦涅米')?.isCoastal, false);
  for (const n of ['哥本哈根', '奥胡斯', '斯德哥尔摩', '哥德堡', '奥斯陆', '卑尔根', '特罗姆瑟', '赫尔辛基']) {
    assert.equal(cityTagOf(n)?.isCoastal, true, `${n} 应判沿海`);
  }

  // Journey 已落盘 268 城时，逐城双向对读（零缺失、零多余、零重复）
  const journeyRoot = process.env.JOURNEY_ROOT;
  const journeyCities = journeyRoot
    ? new URL('src/geo/cities.ts', pathToFileURL(journeyRoot.endsWith('/') || journeyRoot.endsWith('\\') ? journeyRoot : `${journeyRoot}/`))
    : new URL('../../../2026-10-31-11-15-27/coopani-world-journey/src/geo/cities.ts', import.meta.url);
  if (existsSync(journeyCities)) {
    const mod = await import(pathToFileURL(fileURLToPath(journeyCities)).href);
    assert.equal(mod.CITIES.length, 268);
    const journeyIds = new Set(mod.CITIES.map((c) => c.id));
    assert.equal(journeyIds.size, 268, 'Journey 268 城 id 无重复');
    const lifeIds = new Set(allIds);
    assert.equal(lifeIds.size, journeyIds.size, 'Life/Journey 城数一致');
    for (const c of mod.CITIES) {
      assert.ok(lifeIds.has(c.id), `Life city-tags 缺少 Journey 城 ${c.id}`);
      const info = CITY_TAGS[c.name];
      assert.ok(info, `city-tags 缺少 ${c.name}`);
      assert.equal(info.id, c.id, `${c.name} id`);
      assert.equal(info.country, c.country, `${c.name} country`);
      assert.deepEqual(info.tags, [...c.tags], `${c.name} tags`);
      assert.equal(info.isCoastal, Boolean(mod.terrainOf(c).sea), `${c.name} isCoastal 复用 terrainOf(c).sea`);
      assert.equal(info.isHistoric, c.tags.includes('古都') || c.tags.includes('古城'), `${c.name} isHistoric`);
    }
    for (const info of Object.values(CITY_TAGS)) {
      assert.ok(journeyIds.has(info.id), `Life city-tags 多出 Journey 不存在的城 ${info.id}`);
    }
    for (const city of EXPECTED_NORDIC) {
      const jc = mod.CITIES.find((c) => c.id === city.id);
      assert.ok(jc, `Journey 缺少北欧城 ${city.id}`);
      assert.equal(jc.name, city.name);
      assert.equal(jc.country, city.country);
      assert.equal(Boolean(mod.terrainOf(jc).sea), city.coastal);
    }
  }
});

test('单 31 Life：北欧 10 城 49 条 returnBundleV22 伴手礼唯一 ID、价格分档与三套赠礼模板全覆盖', () => {
  assert.equal(SOUVENIR_SMALL_UNIT_CAP, 80);
  assert.equal(SOUVENIR_TRIP_ALLOWANCE_CAP, 150);
  assert.equal(NORDIC_CITY_SPECIALTY_COUNT, 49);
  assert.equal(NORDIC_CITY_SPECIALTIES.length, 49);
  assert.equal(CITY_SPECIALTIES.length, 594);
  assert.equal(new Set(CITY_SPECIALTIES.map((s) => s.id)).size, 594, '全目录 594 条 id 全局唯一');
  assert.equal(new Set(CITY_SPECIALTIES.map((s) => s.name)).size, 594, '全目录 594 条名称全局唯一');

  // 10 城映射与标签表中文名一致
  assert.equal(NORDIC_CITY_SPECIALTY_CITIES.length, 10);
  for (const { cityId, city } of NORDIC_CITY_SPECIALTY_CITIES) {
    const expected = EXPECTED_NORDIC.find((x) => x.id === cityId);
    assert.ok(expected, `未知北欧城 ${cityId}`);
    assert.equal(city, expected.name);
    assert.equal(CITY_TAGS[city]?.id, cityId);
  }

  let smallCount = 0;
  let shoppingCount = 0;
  const templateCats = new Set();
  for (const sp of NORDIC_CITY_SPECIALTIES) {
    const exp = EXPECTED_ITEMS.get(sp.id);
    assert.ok(exp, `多出未在 10_journey.md 登记的北欧伴手礼 ${sp.id}`);
    assert.equal(sp.cityId, exp.cityId, `${sp.id} cityId`);
    assert.equal(sp.city, exp.city, `${sp.id} city`);
    assert.equal(sp.price, exp.price, `${sp.id} priceRef`);
    assert.equal(sp.sourceBundle, 'returnBundleV22', `${sp.id} sourceBundle`);
    assert.equal(sp.priceStatus, 'unverified_exact', `${sp.id} priceStatus`);
    assert.equal(sp.category, 'souvenir', `${sp.id} category`);
    assert.equal(sp.useMode, 'collect_or_stall', `${sp.id} useMode`);
    assert.equal(sp.knowFirst, 1, `${sp.id} knowFirst`);
    assert.ok(['craft', 'writing', 'photo'].includes(sp.stallCategory), `${sp.id} stallCategory 非法`);
    templateCats.add(sp.stallCategory);

    if (sp.price <= SOUVENIR_SMALL_UNIT_CAP) {
      smallCount += 1;
      assert.equal(sp.bundleCategory, 'travel_souvenir_small', `${sp.id} <=80 必须 travel_souvenir_small`);
      assert.equal(sp.payRule, 'allowance_first', `${sp.id} <=80 必须 allowance_first`);
      assert.equal(sp.nonResellableIfAllowanceUsed, true, `${sp.id} 动用零花必须不可转售`);
    } else {
      shoppingCount += 1;
      assert.equal(sp.bundleCategory, 'travel_shopping', `${sp.id} >80 必须 travel_shopping`);
      assert.equal(sp.payRule, 'own_only', `${sp.id} >80 必须 own_only`);
      assert.equal(sp.nonResellable, false, `${sp.id} >80 自有资金可转售`);
      assert.equal(sp.nonResellableIfAllowanceUsed, undefined, `${sp.id} >80 不走零花`);
    }
    // 已并入既有伴手礼目录，可按名/城检索到同一目录条目
    const found = findSpecialty(sp.id, sp.city);
    assert.ok(found && found.id === sp.id, `${sp.id} 未并入 CITY_SPECIALTIES`);
    assert.equal(CITY_SPECIALTIES.find((x) => x.id === sp.id)?.name, sp.name);
  }
  assert.equal(smallCount, 29, '<=80 元小额手信应 29 条');
  assert.equal(shoppingCount, 20, '>80 元 travel_shopping 应 20 条');
  assert.equal(EXPECTED_ITEMS.size, 49);
  for (const id of EXPECTED_ITEMS.keys()) {
    assert.ok(NORDIC_CITY_SPECIALTIES.some((x) => x.id === id), `缺少北欧伴手礼 ${id}`);
  }
  // 三套赠礼合照模板（craft / writing / photo）全覆盖
  assert.deepEqual([...templateCats].sort(), ['craft', 'photo', 'writing']);
  assert.ok(NORDIC_CITY_SPECIALTIES.some((x) => x.stallCategory === 'craft'));
  assert.ok(NORDIC_CITY_SPECIALTIES.some((x) => x.stallCategory === 'writing'));
  assert.ok(NORDIC_CITY_SPECIALTIES.some((x) => x.stallCategory === 'photo'));
  // 10 城每城至少 4 条核心伴手礼
  for (const city of EXPECTED_NORDIC) {
    const count = CITY_SPECIALTIES.filter((x) => x.sourceBundle === 'returnBundleV22' && x.city === city.name).length;
    assert.ok(count >= 4, `${city.name} 北欧伴手礼不足：${count}`);
    assert.equal(count, Object.keys(city.items).length, `${city.name} 条数应与 10_journey.md 一致`);
  }
});

test('单 31 Life：80/150 零花限额、>80 元 own_only 与 nonResellable 运行时实证', () => {
  const t0 = new Date('2026-12-18T10:00:00+08:00');
  const smallSp = NORDIC_CITY_SPECIALTIES.find((x) => x.id === 'cph_souv_nyhavn_magnet');
  assert.equal(smallSp.price, 45);
  assert.equal(smallSp.bundleCategory, 'travel_souvenir_small');

  const st = freshState(t0);
  st.home.monthly = 0;
  st.money.ownCash = 0;
  st.money.allowanceCash = 200;
  st.money.cash = 200;
  // 前三件 45×3=135 <=150，全部动用零花并强制 nonResellable: true
  for (let i = 0; i < 3; i++) {
    const r = applyBuySpecialty(st, smallSp.name, smallSp.city, t0, undefined, { inTrip: true, tripId: 'nordic-trip-small' });
    assert.equal(r.ok, true, r.reason);
    assert.equal(r.nonResellable, true, '动用零花的小额手信必须 nonResellable: true');
    assert.equal(r.account, 'allowance');
  }
  assert.equal(st.tripSouvenirAllowanceUsed['nordic-trip-small'], 135);
  assert.equal(st.money.allowanceCash, 65);
  assert.ok(st.specialties.every((x) => x.nonResellable === true));
  // 第 4 件 45 元：仅剩 15 元同趟零花额度且 ownCash=0 → 拒绝，额度不再增加
  const capped = applyBuySpecialty(st, smallSp.name, smallSp.city, t0, undefined, { inTrip: true, tripId: 'nordic-trip-small' });
  assert.equal(capped.ok, false, '同趟超过 150 元零花上限且无自有资金应拒绝');
  assert.equal(st.tripSouvenirAllowanceUsed['nordic-trip-small'], 135);
  assert.equal(st.money.allowanceCash, 65);
  assert.equal(st.money.ownCash, 0);

  // 同款自有资金（非旅途/自有账户）购入 nonResellable false，不混淆零花批次
  const stOwn = freshState(t0);
  stOwn.home.monthly = 0;
  stOwn.money.ownCash = 100;
  stOwn.money.allowanceCash = 50;
  stOwn.money.cash = 150;
  const ownBuy = applyBuySpecialty(stOwn, smallSp.name, smallSp.city, t0);
  assert.equal(ownBuy.ok, true, ownBuy.reason);
  assert.equal(ownBuy.nonResellable, false, 'non-trip own_only 购入可转售');
  assert.equal(stOwn.specialties[0].stallCategory, 'craft', '购入后保留目录 stallCategory 供赠礼合照模板使用');
  assert.ok(collectedSouvenirCatalogIds(stOwn).has(smallSp.id));

  const largeSp = NORDIC_CITY_SPECIALTIES.find((x) => x.id === 'cph_shop_ceramic_mug');
  assert.equal(largeSp.price, 198);
  assert.equal(largeSp.bundleCategory, 'travel_shopping');
  const stLarge = freshState(t0);
  stLarge.home.monthly = 0;
  stLarge.money.ownCash = 0;
  stLarge.money.allowanceCash = 1000;
  stLarge.money.cash = 1000;
  const denied = applyBuySpecialty(stLarge, largeSp.name, largeSp.city, t0, undefined, { inTrip: true, tripId: 'nordic-trip-large' });
  assert.equal(denied.ok, false, '>80 元 travel_shopping 不得动用零花');
  assert.equal(stLarge.money.allowanceCash, 1000, '零花不得被扣');
  assert.equal(stLarge.money.ownCash, 0);
  assert.equal(stLarge.tripSouvenirAllowanceUsed['nordic-trip-large'], undefined);

  stLarge.money.ownCash = 250;
  stLarge.money.cash = 1250;
  const paid = applyBuySpecialty(stLarge, largeSp.name, largeSp.city, t0, undefined, { inTrip: true, tripId: 'nordic-trip-large' });
  assert.equal(paid.ok, true, paid.reason);
  assert.equal(paid.paid, 198);
  assert.equal(paid.nonResellable, false, '>80 元仅扣自有资金，不标不可转售');
  assert.equal(stLarge.money.ownCash, 52);
  assert.equal(stLarge.money.allowanceCash, 1000, '零花分文未动');
  assert.equal(stLarge.tripSouvenirAllowanceUsed['nordic-trip-large'], undefined);
});

test('单 31 Life：北欧伴手礼三套赠礼合照模板（craft/writing/photo）真实生图提示词全覆盖', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'life-nordic-gift-'));
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; rmSync(dir, { recursive: true, force: true }); });
  const { world } = makePngWorld(dir);
  const now = new Date('2026-12-17T10:00:00+08:00');
  world.journey = readJourney(dir, now);

  const prompts = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body || '{}'));
    prompts.push(body.prompt || '');
    return new Response(JSON.stringify({ data: [{ b64_json: TINY_PNG_B64 }] }), {
      status: 200, headers: { 'content-type': 'application/json' },
    });
  };

  const cases = [
    { id: 'cph_souv_nyhavn_magnet', cat: 'craft', expect: 'cradling a small' },
    { id: 'cph_souv_andersen_bookmark', cat: 'writing', expect: 'holding a delicate' },
    { id: 'sto_souv_oldtown_postcards', cat: 'photo', expect: 'lightly pinching the clean outer corners' },
  ];
  for (const c of cases) {
    const sp = NORDIC_CITY_SPECIALTIES.find((x) => x.id === c.id);
    assert.ok(sp, `缺少北欧模板样例 ${c.id}`);
    assert.equal(sp.stallCategory, c.cat);
    const instanceId = `inst-nordic-${c.cat}`;
    world.state.specialties.push({
      id: instanceId, catalogId: sp.id, name: sp.name, city: sp.city,
      category: 'souvenir', charges: 1, stallCategory: sp.stallCategory,
    });
    const r = await world.takeSouvenirGiftPhoto(instanceId);
    assert.equal(r.ok, true, r.reason);
    const prompt = prompts[prompts.length - 1];
    assert.ok(prompt.includes(c.expect), `北欧 ${c.cat} 模板应命中：${prompt.slice(0, 220)}`);
    assert.ok(prompt.includes(sp.name), '模板含纪念品名');
    assert.ok(prompt.includes(`from ${sp.city}`), '模板含来源城');
    assert.match(prompt, / indoors at home/i);
    assert.equal(/鞋|shoe/i.test(prompt), false, '提示词零鞋履');
  }
  assert.equal(prompts.length, 3);
});
