/**
 * P2 官方直建成都 & 广州双城邦客户端闭环测试：
 * - 成都/广州 10 件首发特产与 14 项岗位副产与 llfe @ 4a54e4a 逐字对齐（JOBS=135, CITY_SPECIALTIES=592）
 * - 荣誉展柜准入与鲜食/调味拒绝
 * - 三处防通胀封顶（energy_decay_mult、stall_price_mult、crop_grow_mult）
 * - 轻量城市体感天气（成都晴天、广州回南天、广州龙舟水）与同日去重
 * - journey-public.json 归途回城互认彩蛋与一次性去重
 * - normBuiltinCityName / CITY_STREET_WINDOWS（含 1–2 月迎春花市集）/ CITY_MARKET_SNACKS
 * - 面板中文 Buff 标签覆盖与成都/广州徽章识别
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { JOBS } from '../src/jobs.ts';
import {
  CITY_MARKET_SNACKS,
  CITY_SPECIALTIES,
  CITY_STREET_WINDOWS,
  JOB_OUTPUT_CATALOG,
  marketCatalogOf,
  normBuiltinCityName,
  specialtiesForCity,
  streetWindowOf,
} from '../src/town-life.ts';
import { advance, applyBuySpecialty, applyCabinetPlace, freshState } from '../src/state.ts';
import { applyPlant, inferStallCategory } from '../src/farm.ts';
import { resolveJobOutputEffect } from '../src/item-effects.ts';
import { freshHomeDecor } from '../src/home-decor.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';

const T0 = new Date('2026-12-26T10:00:00+08:00');

// 与 llfe @ 4a54e4a sql/024_chengdu_guangzhou.sql & src/services/item-guides.ts 逐字对齐
const EXPECTED_SPECIALTIES = [
  ['cd_dandan_noodle', '成都', '红油担担面', 12, 'food', 'snack'],
  ['cd_zhong_dumpling', '成都', '红油甜辣水饺', 14, 'food', 'snack'],
  ['cd_ice_jelly', '成都', '手搓红糖冰粉', 9, 'food', 'snack'],
  ['cd_gaiwan_tea', '成都', '川西竹叶青茶罐', 24, 'food', 'tea_drink'],
  ['cd_bamboo_weave', '成都', '崇州细竹编茶托', 34, 'craft', 'souvenir'],
  ['gz_shrimp_dumpling', '广州', '西关晶莹虾饺', 15, 'food', 'snack'],
  ['gz_double_skin_milk', '广州', '顺德双皮奶', 11, 'food', 'snack'],
  ['gz_boat_congee', '广州', '荔湾艇仔粥', 13, 'food', 'snack'],
  ['gz_fenghuang_tea', '广州', '岭南凤凰单丛茶', 26, 'food', 'tea_drink'],
  ['gz_canton_enamel', '广州', '广彩花鸟小茶杯', 38, 'craft', 'souvenir'],
];

// 与 llfe @ 4a54e4a src/services/item-guides-extra.ts 逐字对齐
const EXPECTED_JOBS = [
  ['cd_teahouse_attendant', '成都', '露天茶馆添水伙计', 'odd', 112, 'social', '竹椅盖碗茶席记', 22, 'writing', true],
  ['cd_snack_prep', '成都', '巷口冷锅串串备料员', 'odd', 114, 'cooking', '川味藤椒红油小罐', 26, 'food', false],
  ['cd_bamboo_apprentice', '成都', '非遗竹编织造学徒', 'skilled', 188, 'craft', '青篾细编迷你花插', 54, 'craft', true],
  ['cd_indie_sound_tech', '成都', '玉林小剧场调音助手', 'skilled', 192, 'arts', '小剧场民谣现场混音卡', 56, 'music_media', true],
  ['cd_panda_photo_guide', '成都', '蓉城绿道风物跟拍师', 'certified', 304, 'photo', '竹林慢生活银盐明信片组', 92, 'photo', true],
  ['cd_sichuan_chef', '成都', '川派私房炒菜掌勺', 'certified', 306, 'cooking', '古法郫县风味秘制红油', 90, 'food', false],
  ['cd_game_art_director', '成都', '天府数字文创主美', 'professional', 440, 'arts', '巴蜀风物数字插画签名集', 138, 'art_print', true],
  ['gz_dimsum_runner', '广州', '老字号茶楼点心推车员', 'odd', 114, 'social', '早茶一盅两件点心签', 24, 'writing', true],
  ['gz_flower_market_helper', '广州', '迎春花市鲜花理货员', 'odd', 112, 'labor', '岭南年桔与水仙扎束', 24, 'craft', true],
  ['gz_canton_porcelain', '广州', '广彩描金手绘学徒', 'skilled', 190, 'craft', '广彩折枝纹小瓷碟', 56, 'craft', true],
  ['gz_trade_merchandiser', '广州', '珠江商贸选品跟单员', 'skilled', 192, 'admin', '外贸广货面料色卡册', 54, 'writing', true],
  ['gz_dimsum_master', '广州', '广式茶点手艺点心师', 'certified', 308, 'cooking', '手作虾饺皮与酥点品鉴盒', 92, 'food', false],
  ['gz_xiguan_docent', '广州', '西关骑楼风物讲解员', 'certified', 302, 'social', '满洲窗与骑楼手绘导览志', 88, 'writing', true],
  ['gz_port_supply_lead', '广州', '湾区跨境供应链主管', 'professional', 442, 'admin', '海上丝路商贸运筹图册', 136, 'writing', true],
];

function makeHost(deferredLog = []) {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    pushDeferred: (payload, opts) => {
      const rendered = typeof payload.render === 'function' ? payload.render() : null;
      deferredLog.push({ type: payload.type, senderKey: payload.senderKey, text: rendered?.text ?? '', opts });
    },
    store: {},
    drainPendingEvents: async () => [],
  };
}

test('成都与广州 10 件首发特产、14 岗与副产逐字对齐 llfe @ 4a54e4a（JOBS=135, SPECIALTIES=592）', () => {
  assert.equal(JOBS.length, 135);
  assert.equal(CITY_SPECIALTIES.length, 592);
  assert.equal(new Set(CITY_SPECIALTIES.map((s) => s.id)).size, 592);
  assert.equal(new Set(CITY_SPECIALTIES.map((s) => s.name)).size, 592);

  for (const [id, city, name, price, stallCat, category] of EXPECTED_SPECIALTIES) {
    const sp = CITY_SPECIALTIES.find((x) => x.id === id);
    assert.ok(sp, `缺少特产 ${id}`);
    assert.deepEqual([sp.city, sp.name, sp.price, sp.stallCategory, sp.category], [city, name, price, stallCat, category], id);
    assert.equal(inferStallCategory(name, false), stallCat, `特产摊位品类错位：${name}`);
  }

  assert.equal(specialtiesForCity('成都').filter((s) => s.city === '成都').length, 7, '成都 5 首发 + 2 旅行手信');
  assert.equal(specialtiesForCity('广州').filter((s) => s.city === '广州').length, 7, '广州 5 首发 + 2 旅行手信');

  const s = freshState(T0);
  s.money = { ...s.money, ownCash: 500, allowanceCash: 0, cash: 500 };
  assert.equal(applyBuySpecialty(s, '红油担担面', '广州', T0).ok, false, '成都特产广州买不到');
  assert.equal(applyBuySpecialty(s, '西关晶莹虾饺', '成都', T0).ok, false, '广州特产成都买不到');
  assert.equal(applyBuySpecialty(s, '红油担担面', '成都', T0).ok, true);
  assert.equal(applyBuySpecialty(s, '西关晶莹虾饺', '广州', T0).ok, true);

  for (const [jobId, city, jobName, tier, pay, domain, outName, outPrice, outCat] of EXPECTED_JOBS) {
    const def = JOBS.find((j) => j.id === jobId);
    assert.ok(def, `缺少岗位 ${jobId}`);
    assert.deepEqual([def.name, def.tier, def.pay, def.domain, def.cities], [jobName, tier, pay, domain, [city]], jobId);
    const out = JOB_OUTPUT_CATALOG[jobId];
    assert.ok(out, `缺少副产目录 ${jobId}`);
    assert.deepEqual([out.name, out.basePrice, out.stallCategory], [outName, outPrice, outCat], `${jobId} 副产错位`);
    assert.equal(CITY_SPECIALTIES.some((sp) => sp.name === outName), false, `副产与特产重名：${outName}`);
  }
});

test('14 项副产荣誉展柜准入：3 项鲜食/调味保留饱腹不可入柜，其余 11 项精品可入柜', () => {
  const makeCabinetState = (jobId, domain, name, quality = 'fine') => {
    const s = freshState(T0);
    s.homeDecor = freshHomeDecor();
    s.homeDecor.ownedIds.push('lr_cabinet_honor');
    s.homeDecor.placed['living_room.furniture'] = 'lr_cabinet_honor';
    s.workOutputs = [{
      id: `wo-${jobId}`, jobId, jobName: jobId, domain, name,
      quality, qualityLabel: quality, value: 100, count: 1, createdAt: T0.toISOString(),
    }];
    return s;
  };

  for (const [jobId, , , , , domain, outName, , , displayable] of EXPECTED_JOBS) {
    const eff = resolveJobOutputEffect(jobId, domain, outName);
    assert.equal(eff.displayableInCabinet, displayable, `${jobId} (${outName}) displayableInCabinet`);
    const s = makeCabinetState(jobId, domain, outName, 'fine');
    const res = applyCabinetPlace(s, 'honor', `wo-${jobId}`, T0);
    if (displayable) {
      assert.equal(res.ok, true, `${outName} 应可入荣誉展柜：${res.reason}`);
      assert.ok(!('foodGain' in eff), `${outName} 不应带 foodGain`);
    } else {
      assert.equal(res.errorCode, 'NOT_DISPLAYABLE', `${outName} 不得入荣誉展柜`);
      assert.equal(eff.foodGain, 12, `${outName} 应保留饱腹`);
    }
  }
});

test('三处防通胀封顶：energy_decay_mult、stall_price_mult、crop_grow_mult', async (t) => {
  // 1) 成都 energy_decay_mult: 0.9 与高 decayRelief 合并总减耗硬封顶 <= 30%
  const start = new Date('2026-12-26T10:00:00+08:00');
  const end = new Date('2026-12-26T12:00:00+08:00');
  const makeDecayState = () => {
    const s = freshState(start);
    s.home.monthly = 0;
    s.vitals = { food: 95, energy: 95, clean: 95, fun: 95, social: 95 };
    s.mood = 60;
    s.moodFacets = { cozy: 60, focus: 60, pride: 60, fatigue: 10, gloom: 10 };
    return s;
  };
  const sBase = makeDecayState();
  advance(sBase, end, { townBuffs: {} });
  const baseDrop = 95 - sBase.vitals.energy;

  const sCdOnly = makeDecayState();
  advance(sCdOnly, end, { townBuffs: { energy_decay_mult: 0.9 } });
  const cdOnlyDrop = 95 - sCdOnly.vitals.energy;
  assert.ok(Math.abs(cdOnlyDrop / baseDrop - 0.9) < 0.01, `仅成都减耗应约为 0.9x，实际 ${(cdOnlyDrop / baseDrop).toFixed(4)}`);

  const sStacked = makeDecayState();
  sStacked.activeMealBuff = {
    dishId: 'test_buff',
    dishName: '测试滋补汤',
    quality: 'exquisite',
    expiresAtMs: end.getTime() + 3_600_000,
    modifiers: { decayRelief: 0.28 },
  };
  advance(sStacked, end, { townBuffs: { energy_decay_mult: 0.9 } });
  const stackedDrop = 95 - sStacked.vitals.energy;
  assert.ok(
    stackedDrop / baseDrop >= 0.695,
    `成都 0.9 与膳食减耗合并后耗能倍率不得低于 0.70（总减耗 <= 30%），实际 ${(stackedDrop / baseDrop).toFixed(4)}`,
  );

  // 2) 广州 stall_price_mult 封顶 [0.8, 1.2]，且跳过 Hub 鲸联券成交
  const dir = mkdtempSync(join(tmpdir(), 'life-p2-stall-'));
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, homeCity: '广州', weatherMode: 'builtin' },
    dataDir: dir, botName: '大肥鱼', now: () => T0,
  });
  t.after(async () => { await world.stop(); rmSync(dir, { recursive: true, force: true }); });
  await world.start(makeHost());
  world.town = { ...world.town, name: '广州', buffs: { stall_price_mult: 1.8 } };
  world.state.stallRecords = [
    { id: 'st-leg', item: '西关晶莹虾饺', unitPrice: 100, stock: 5, category: 'food', createdAt: T0.toISOString(), status: 'open' },
    { id: 'st-whale', item: '西关晶莹虾饺', unitPrice: 100, stock: 5, category: 'food', createdAt: T0.toISOString(), status: 'open', payCurrency: 'whale' },
  ];
  const rHigh = world.settleTownDeals([
    { id: 'dl-1', stallId: 'st-leg', item: '西关晶莹虾饺', qty: 1, unitPrice: 100, buyerPet: '街坊甲', at: T0.toISOString() },
    { id: 'dl-w', stallId: 'st-whale', item: '西关晶莹虾饺', qty: 1, unitPrice: 100, buyerPet: '街坊乙', payCurrency: 'whale', at: T0.toISOString() },
  ], T0);
  assert.equal(rHigh.newCount, 1, '鲸联券成交不应走旧币 stall_price_mult');
  assert.equal(rHigh.newIncome, 120, 'stall_price_mult=1.8 应硬封顶 1.2');

  world.town = { ...world.town, buffs: { stall_price_mult: 0.4 } };
  const rLow = world.settleTownDeals([
    { id: 'dl-2', stallId: 'st-leg', item: '西关晶莹虾饺', qty: 1, unitPrice: 100, buyerPet: '街坊丙', at: T0.toISOString() },
  ], T0);
  assert.equal(rLow.newIncome, 80, 'stall_price_mult=0.4 应硬封底 0.8');

  // 3) 广州 crop_grow_mult: 1.15 与有机花肥合并受全局加速上限 -25% 硬封顶（耗时 >= 75%）
  const sBasePlant = freshState(T0);
  sBasePlant.money = { ...sBasePlant.money, ownCash: 500, cash: 500 };
  const basePlant = applyPlant(sBasePlant, '小青菜', T0, '', { growMult: 1 });
  assert.equal(basePlant.ok, true);
  const baseHours = (Date.parse(basePlant.plot.matureAt) - T0.getTime()) / 3_600_000;

  const sGzFert = freshState(T0);
  sGzFert.money = { ...sGzFert.money, ownCash: 500, cash: 500 };
  sGzFert.pantry.push({ id: 'p-fert', itemId: 'organic_fertilizer', name: '有机花肥', kind: 'herb', qty: 1, unitCost: 8, acquiredAt: T0.toISOString() });
  const gzPlant = applyPlant(sGzFert, '小青菜', T0, '', { growMult: 1.15 });
  assert.equal(gzPlant.ok, true);
  assert.equal(gzPlant.fertilized, true);
  const gzHours = (Date.parse(gzPlant.plot.matureAt) - T0.getTime()) / 3_600_000;
  assert.ok(Math.abs(gzHours / baseHours - 0.75) < 0.001, `合并加速耗时应封顶 0.75x，实际 ${(gzHours / baseHours).toFixed(4)}`);
});

test('normBuiltinCityName、CITY_STREET_WINDOWS（广州 1–2 月迎春花市集）与 CITY_MARKET_SNACKS', () => {
  assert.equal(normBuiltinCityName('成都市'), '成都');
  assert.equal(normBuiltinCityName('chengdu'), '成都');
  assert.equal(normBuiltinCityName('广州市'), '广州');
  assert.equal(normBuiltinCityName('guangzhou'), '广州');
  assert.equal(normBuiltinCityName('杭州市'), '杭州');
  assert.equal(normBuiltinCityName('上海市'), '');

  const morning = new Date('2026-12-26T07:30:00+08:00');
  const night = new Date('2026-12-26T20:00:00+08:00');
  const weekendDec = new Date('2026-12-26T18:30:00+08:00'); // 周六 12 月
  const weekendJan = new Date('2027-01-23T18:30:00+08:00'); // 周六 1 月
  const weekendFeb = new Date('2027-02-06T18:30:00+08:00'); // 周六 2 月

  assert.equal(streetWindowOf(morning, '成都')?.place, '玉林西路');
  assert.equal(streetWindowOf(night, '成都')?.place, '春熙东大街');
  assert.equal(streetWindowOf(weekendDec, '成都')?.label, '周末坝坝茶集');

  assert.equal(streetWindowOf(morning, '广州')?.place, '永庆坊恩宁路');
  assert.equal(streetWindowOf(morning, '广州')?.label, '西关早茶晨集');
  assert.equal(streetWindowOf(night, '广州')?.place, '北京路步行街');
  assert.equal(streetWindowOf(weekendDec, '广州')?.label, '周末骑楼花市集');
  assert.equal(streetWindowOf(weekendJan, '广州')?.label, '迎春花市集');
  assert.equal(streetWindowOf(weekendFeb, '广州')?.label, '迎春花市集');

  assert.equal(CITY_STREET_WINDOWS.成都['morning-market'].discount, 0.8);
  assert.equal(CITY_MARKET_SNACKS.成都.length, 4);
  assert.equal(CITY_MARKET_SNACKS.广州.length, 4);
  assert.ok(marketCatalogOf(morning, '2026-12-26', '成都').some((x) => x.item === '钟鼓楼锅盔'));
  assert.ok(marketCatalogOf(morning, '2026-12-26', '广州').some((x) => x.item === '布拉肠粉'));
});

test('轻量城市体感天气事件（同日去重）与 journey-public.json 归途互认彩蛋', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'life-p2-wx-echo-'));
  const deferred = [];
  const host = makeHost(deferred);
  const cdWorld = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, homeCity: '成都', weatherMode: 'builtin' },
    dataDir: dir, botName: '大肥鱼', now: () => new Date('2026-04-10T10:00:00+08:00'),
  });
  t.after(async () => { await cdWorld.stop(); rmSync(dir, { recursive: true, force: true }); });
  await cdWorld.start(host);

  const cdDate = new Date('2026-04-10T10:00:00+08:00');
  cdWorld.cfg.weatherMode = 'auto';
  cdWorld.externalWeather = {
    city: '成都', sky: '晴', note: '大太阳', icon: '☀', fetchedAt: Date.now(), source: 'Open-Meteo', rawWeather: '晴',
  };
  const beforeCozy = cdWorld.state.moodFacets.cozy;
  const beforeFun = cdWorld.state.vitals.fun;
  const fakeHome = { installed: true, clockStale: false, phase: 'home', cityName: '成都', lastTripCities: [{ name: '广州市' }] };

  cdWorld.maybePushCityWeatherHint(cdDate, fakeHome);
  cdWorld.maybePushCityWeatherHint(cdDate, fakeHome);
  const cdWx = deferred.filter((x) => x.type === 'life.city_weather');
  assert.equal(cdWx.length, 1, '成都晴天同日仅推 1 次');
  assert.match(cdWx[0].text, /人民公园晒太阳喝盖碗茶/);
  assert.ok(cdWorld.state.moodFacets.cozy >= beforeCozy + 3);
  assert.ok(cdWorld.state.vitals.fun >= Math.min(100, beforeFun + 4));

  const cozyBeforeEcho = cdWorld.state.moodFacets.cozy;
  cdWorld.maybeRecordCityEcho(cdDate, fakeHome);
  cdWorld.maybeRecordCityEcho(cdDate, fakeHome);
  assert.equal(cdWorld.state.tellable.filter((m) => /广州回到成都/.test(m.text)).length, 1, '双城互认仅记 1 次');
  assert.ok(cdWorld.state.moodFacets.cozy >= cozyBeforeEcho + 3);
  assert.ok(cdWorld.state.festivalState.notifiedKeys.includes('city_echo:成都:广州'));

  // 广州回南天 + 龙舟水
  const gzDir = mkdtempSync(join(tmpdir(), 'life-p2-gz-wx-'));
  const gzDeferred = [];
  const gzWorld = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, homeCity: '广州', weatherMode: 'builtin' },
    dataDir: gzDir, botName: '大肥鱼', now: () => new Date('2026-03-18T10:00:00+08:00'),
  });
  t.after(async () => { await gzWorld.stop(); rmSync(gzDir, { recursive: true, force: true }); });
  await gzWorld.start(makeHost(gzDeferred));

  const huiDate = new Date('2026-03-18T10:00:00+08:00');
  gzWorld.cfg.weatherMode = 'auto';
  gzWorld.externalWeather = {
    city: '广州', sky: '多云', note: '潮湿', icon: '☁', fetchedAt: Date.now(), source: 'Open-Meteo', rawWeather: '阴',
  };
  gzWorld.maybePushCityWeatherHint(huiDate, { installed: false, phase: 'home' });
  gzWorld.maybePushCityWeatherHint(huiDate, { installed: false, phase: 'home' });
  const gzWx1 = gzDeferred.filter((x) => x.type === 'life.city_weather');
  assert.equal(gzWx1.length, 1);
  assert.match(gzWx1[0].text, /回南天/);

  const dragonDate = new Date('2026-05-25T10:00:00+08:00');
  gzWorld.externalWeather = {
    city: '广州', sky: '小雨', note: '阵雨', icon: '🌧', fetchedAt: Date.now(), source: 'Open-Meteo', rawWeather: '大雨',
  };
  gzWorld.maybePushCityWeatherHint(dragonDate, { installed: false, phase: 'home' });
  gzWorld.maybePushCityWeatherHint(dragonDate, { installed: false, phase: 'home' });
  const gzWx2 = gzDeferred.filter((x) => x.type === 'life.city_weather');
  assert.equal(gzWx2.length, 2);
  assert.match(gzWx2[1].text, /龙舟水/);

  // 真实 journey-public.json 文件读取链路验证（零改协议）
  const gzEchoDir = mkdtempSync(join(tmpdir(), 'life-p2-gz-echo-'));
  writeFileSync(join(gzEchoDir, 'journey-public.json'), JSON.stringify({
    phase: 'home',
    updatedAt: dragonDate.toISOString(),
    city: { id: 'guangzhou', name: '广州' },
    lastTripId: 'trip_cd_1',
    lastTripCities: [{ name: '成都市' }],
  }));
  const gzEchoWorld = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, homeCity: '广州', weatherMode: 'builtin' },
    dataDir: gzEchoDir, botName: '大肥鱼', now: () => dragonDate,
  });
  t.after(async () => { await gzEchoWorld.stop(); rmSync(gzEchoDir, { recursive: true, force: true }); });
  await gzEchoWorld.start(makeHost());
  gzEchoWorld.maybeRecordCityEcho(dragonDate, gzEchoWorld.journey);
  assert.ok(gzEchoWorld.state.festivalState.notifiedKeys.includes('city_echo:广州:成都'));

  // P1-1 负向门控：installed 且处于 traveling / staying 空城名 / clockStale 时不得误推老家天气也不得加 cozy/fun
  const gateDir = mkdtempSync(join(tmpdir(), 'life-p2-wx-gates-'));
  const gateDeferred = [];
  const gateWorld = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, homeCity: '成都', weatherMode: 'auto' },
    dataDir: gateDir, botName: '大肥鱼', now: () => cdDate,
  });
  t.after(async () => { await gateWorld.stop(); rmSync(gateDir, { recursive: true, force: true }); });
  await gateWorld.start(makeHost(gateDeferred));
  gateWorld.externalWeather = {
    city: '成都', sky: '晴', note: '大太阳', icon: '☀', fetchedAt: Date.now(), source: 'Open-Meteo', rawWeather: '晴',
  };
  const gateCozy0 = gateWorld.state.moodFacets.cozy;
  const gateFun0 = gateWorld.state.vitals.fun;
  for (const badJ of [
    { installed: true, clockStale: false, phase: 'traveling', cityName: '重庆' },
    { installed: true, clockStale: false, phase: 'staying', cityName: '   ' },
    { installed: true, clockStale: true, phase: 'home', cityName: '成都' },
  ]) {
    gateWorld.maybePushCityWeatherHint(cdDate, badJ);
  }
  assert.equal(gateDeferred.filter((x) => x.type === 'life.city_weather').length, 0, '异常/在途旅居态不得误推老家天气');
  assert.equal(gateWorld.state.moodFacets.cozy, gateCozy0, '异常/在途旅居态不得误加 cozy');
  assert.equal(gateWorld.state.vitals.fun, gateFun0, '异常/在途旅居态不得误加 fun');

  // P1-2 双向冲突：cfg.homeCity 与 Hub town.name 冲突时，server town.name 严格优先
  const hubDirA = mkdtempSync(join(tmpdir(), 'life-p2-echo-hub-a-'));
  const hubWorldA = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, homeCity: '成都', weatherMode: 'builtin' },
    dataDir: hubDirA, botName: '大肥鱼', now: () => dragonDate,
  });
  t.after(async () => { await hubWorldA.stop(); rmSync(hubDirA, { recursive: true, force: true }); });
  await hubWorldA.start(makeHost());
  hubWorldA.town = { ...hubWorldA.town, id: 'guangzhou', name: '广州', source: 'server' };
  hubWorldA.maybeRecordCityEcho(dragonDate, { installed: true, clockStale: false, phase: 'home', cityName: '广州', lastTripCities: [{ name: '成都市' }] });
  assert.ok(hubWorldA.state.festivalState.notifiedKeys.includes('city_echo:广州:成都'), 'cfg=成都、Hub=广州 时应按广州记双城互认');
  assert.equal(hubWorldA.state.festivalState.notifiedKeys.includes('city_echo:成都:广州'), false);

  const hubDirB = mkdtempSync(join(tmpdir(), 'life-p2-echo-hub-b-'));
  const hubWorldB = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, homeCity: '广州', weatherMode: 'builtin' },
    dataDir: hubDirB, botName: '大肥鱼', now: () => cdDate,
  });
  t.after(async () => { await hubWorldB.stop(); rmSync(hubDirB, { recursive: true, force: true }); });
  await hubWorldB.start(makeHost());
  hubWorldB.town = { ...hubWorldB.town, id: 'chengdu', name: '成都', source: 'server' };
  hubWorldB.maybeRecordCityEcho(cdDate, { installed: true, clockStale: false, phase: 'home', cityName: '成都', lastTripCities: [{ name: '广州市' }] });
  assert.ok(hubWorldB.state.festivalState.notifiedKeys.includes('city_echo:成都:广州'), 'cfg=广州、Hub=成都 时应按成都记双城互认');
  assert.equal(hubWorldB.state.festivalState.notifiedKeys.includes('city_echo:广州:成都'), false);
});

test('panel-3.17.1-cdcaefce3fb7.js 中文 Buff 标签全覆盖且 detectCityFeature 识别成都与广州', () => {
  const src = readFileSync('web/panel-3.17.1-cdcaefce3fb7.js', 'utf8');
  const startLabel = src.indexOf('const TOWN_BUFF_LABEL = {');
  const endLabel = src.indexOf('};', startLabel) + 2;
  const startDetect = src.indexOf('function detectCityFeature(');
  const endDetect = src.indexOf('\n}', startDetect) + 2;
  assert.ok(startLabel >= 0 && endLabel > startLabel);
  assert.ok(startDetect >= 0 && endDetect > startDetect);

  const box = {};
  vm.runInNewContext(`${src.slice(startLabel, endLabel)}\n${src.slice(startDetect, endDetect)}\nthis.TOWN_BUFF_LABEL = TOWN_BUFF_LABEL; this.detectCityFeature = detectCityFeature;`, box);
  for (const key of [
    'cooking_pay_mult', 'arts_pay_mult', 'photo_pay_mult', 'social_pay_mult',
    'food_mood_bonus', 'energy_decay_mult', 'stall_price_mult', 'crop_grow_mult',
  ]) {
    assert.ok(typeof box.TOWN_BUFF_LABEL[key] === 'string' && box.TOWN_BUFF_LABEL[key].trim().length > 0, `缺少中文 Buff 标签：${key}`);
  }
  assert.equal(box.detectCityFeature('红油担担面', null, ''), '成都');
  assert.equal(box.detectCityFeature('巴蜀风物数字插画签名集', null, ''), '成都');
  assert.equal(box.detectCityFeature('西关晶莹虾饺', null, ''), '广州');
  assert.equal(box.detectCityFeature('广彩花鸟小茶杯', null, ''), '广州');
  assert.equal(box.detectCityFeature('迎春花市鲜花理货员', null, ''), '广州');
  // P2-1 补齐词条与 itemId 兜底识别
  assert.equal(box.detectCityFeature('川西竹叶青茶罐', null, ''), '成都');
  assert.equal(box.detectCityFeature('崇州细竹编茶托', null, ''), '成都');
  assert.equal(box.detectCityFeature('红油甜辣水饺', null, ''), '成都');
  assert.equal(box.detectCityFeature('钟鼓楼锅盔', null, ''), '成都');
  assert.equal(box.detectCityFeature('青篾细编迷你花插', null, ''), '成都');
  assert.equal(box.detectCityFeature('小剧场民谣现场混音卡', null, ''), '成都');
  assert.equal(box.detectCityFeature('竹林慢生活银盐明信片组', null, ''), '成都');
  assert.equal(box.detectCityFeature('川派私房炒菜掌勺', null, ''), '成都');
  assert.equal(box.detectCityFeature('巷口冷锅串串备料员', null, ''), '成都');
  assert.equal(box.detectCityFeature('露天茶馆添水伙计', null, ''), '成都');
  assert.equal(box.detectCityFeature('盖碗茉莉飘雪茶包', null, ''), '成都');
  assert.equal(box.detectCityFeature('无名小物', null, 'chengdu_panda_mark'), '成都');
  assert.equal(box.detectCityFeature('顺德双皮奶', null, ''), '广州');
  assert.equal(box.detectCityFeature('荔湾艇仔粥', null, ''), '广州');
  assert.equal(box.detectCityFeature('布拉肠粉', null, ''), '广州');
  assert.equal(box.detectCityFeature('广式茶点手艺点心师', null, ''), '广州');
  assert.equal(box.detectCityFeature('湾区跨境供应链主管', null, ''), '广州');
  assert.equal(box.detectCityFeature('海上丝路商贸运筹图册', null, ''), '广州');
  assert.equal(box.detectCityFeature('外贸广货面料色卡册', null, ''), '广州');
  assert.equal(box.detectCityFeature('老字号茶楼点心推车员', null, ''), '广州');
  assert.equal(box.detectCityFeature('无名小物', null, 'gz_boat_congee'), '广州');
  assert.match(src, /detectCityFeature\(st\.item \|\| st\.title \|\| '', st\.category, `\$\{st\.note \|\| ''\} \$\{st\.itemId \|\| ''\}`\)/, '鱼市街筛选应传 st.itemId 兜底');
});
