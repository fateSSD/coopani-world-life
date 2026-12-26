/**
 * 单 23 验收测试：life 膳食点数调和系统（78 道菜）+ 摆摊批量上架轻量精力优化。
 * 覆盖 ML-01..ML-07 与批量上架精力分档（5/3/2/0）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  freshState, normalize, advance, applyCookRecipe, applyEatCookedDish, applyMainMealEffectOnEat,
  applyMealAllocate, calcBatchListingEnergy, computeEffectivePassives, applyActiveItemBuff,
  RECIPES, DLC_CUISINE_RECIPES, MAIN_MEAL_SLOT, MERGED_GLOBAL_CAPS,
  buildDefaultMealAllocation, createActiveMealBuff, normActiveMealBuff, projectActiveMealBuff,
  resolveMealPresetForRecipe, normalizeMealQuality, validateMealAllocation, getMealMatrixEntry,
  mealTierFromRecipeTier, computeMealBuffModifiers, MEAL_DIM_CAPS, MEAL_PRESETS, MEAL_TIER_QUALITY_MATRIX,
  applyShopVisitEffects, defaultDlcEstateState,
} from '../src/state.ts';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';

const NOW = new Date('2026-12-17T10:00:00+08:00');
const finishEat = (st, base = NOW, mins = 25) => {
  advance(st, new Date(base.getTime() + mins * 60_000));
  st.activity = null;
};
const silentHost = {
  log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
  pushEvent: async (e) => e,
  store: {},
  drainPendingEvents: async () => [],
};

async function bootWorld(now = NOW) {
  const dir = mkdtempSync(join(tmpdir(), 'life-meal-batch-'));
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, townUrl: '', weatherMode: 'builtin' },
    dataDir: dir,
    botName: '测试鱼',
    now: () => new Date(now),
  });
  await world.start(silentHost);
  const call = (name, args) => world.tools().find((t) => t.name === name).handler(args);
  return { world, dir, call, cleanup: async () => { await world.stop().catch(() => {}); rmSync(dir, { recursive: true, force: true }); } };
}

const MEAL_SNAPSHOT_KEYS = ['pantry', 'cookedDishes', 'activeMealBuff', 'activeItemBuffs', 'moodFacets'];
function snapMealState(s) {
  const o = {};
  for (const k of MEAL_SNAPSHOT_KEYS) o[k] = JSON.parse(JSON.stringify(s[k] ?? null));
  return o;
}

const yueFeast = DLC_CUISINE_RECIPES.find((r) => r.cuisineId === 'cantonese' && r.tier === 'feast');
const beefStew = RECIPES.find((r) => r.id === 'tomato_beef_stew');
assert.ok(yueFeast, 'DLC 粤菜宴客菜存在');
assert.ok(beefStew, '基础招牌菜西红柿炖牛腩存在');

test('ML-01 默认落位与全 78 菜覆盖：矩阵/预设/52 道正回精与 2 档精品自动填满 8 点', () => {
  const all = [...RECIPES, ...DLC_CUISINE_RECIPES];
  assert.equal(RECIPES.length, 45);
  assert.equal(DLC_CUISINE_RECIPES.length, 33);
  assert.equal(all.length, 78);
  const positiveEnergy = all.filter((r) => Number(r.energyGain) > 0);
  assert.equal(positiveEnergy.length, 52, '52 道正回精菜 energyGain 原字段逐一保留');
  assert.ok(RECIPES.every((r) => Object.prototype.hasOwnProperty.call(r, 'energyGain') ? r.energyGain !== 0 : true));

  // 档位 × 品质矩阵与别名
  assert.deepEqual(MEAL_TIER_QUALITY_MATRIX[1].common, { durationHours: 12, totalPoints: 2 });
  assert.deepEqual(MEAL_TIER_QUALITY_MATRIX[1].good, { durationHours: 12, totalPoints: 3 });
  assert.deepEqual(MEAL_TIER_QUALITY_MATRIX[1].fine, { durationHours: 12, totalPoints: 4 });
  assert.deepEqual(MEAL_TIER_QUALITY_MATRIX[1].exquisite, { durationHours: 12, totalPoints: 5 });
  assert.deepEqual(MEAL_TIER_QUALITY_MATRIX[2], {
    common: { durationHours: 24, totalPoints: 4 },
    good: { durationHours: 24, totalPoints: 6 },
    fine: { durationHours: 36, totalPoints: 8 },
    exquisite: { durationHours: 48, totalPoints: 10 },
  });
  assert.deepEqual(MEAL_TIER_QUALITY_MATRIX[3], {
    common: { durationHours: 48, totalPoints: 7 },
    good: { durationHours: 48, totalPoints: 9 },
    fine: { durationHours: 72, totalPoints: 12 },
    exquisite: { durationHours: 96, totalPoints: 15 },
  });
  assert.equal(normalizeMealQuality('normal'), 'common');
  assert.equal(normalizeMealQuality('masterwork'), 'exquisite');

  // 五维上限/斜率裸极值
  assert.deepEqual(MEAL_DIM_CAPS, { decay_resist: 8, work_load: 8, study_gain: 8, craft_quality: 8, mood_buffer: 6 });
  const maxAlloc = { decay_resist: 8, work_load: 8, study_gain: 8, craft_quality: 8, mood_buffer: 6 };
  const maxMods = computeMealBuffModifiers(maxAlloc, []);
  assert.ok(Math.abs(maxMods.decayRelief - 0.18) < 1e-9);
  assert.ok(Math.abs(maxMods.loadRelief - 0.18) < 1e-9);
  assert.ok(Math.abs(maxMods.knowledgeEfficiency - 0.165) < 1e-9);
  assert.ok(Math.abs(maxMods.craftQualityBonus - 0.14) < 1e-9);
  assert.ok(Math.abs(maxMods.moodBuffer - 0.21) < 1e-9);

  // 预设：真实 11 菜系 + homestyle_local，严禁示例/不存在菜系
  const presetKeys = Object.keys(MEAL_PRESETS);
  assert.equal(presetKeys.length, 12);
  const forbiddenExample = '_' + 'example';
  const forbiddenCuisine = 'anglo_' + 'amer' + 'ican';
  for (const k of presetKeys) {
    assert.equal(k.startsWith(forbiddenExample), false);
    assert.notEqual(k, forbiddenCuisine);
  }
  assert.deepEqual(Object.keys(MEAL_PRESETS).filter((k) => k !== 'homestyle_local').sort(), [
    'cantonese', 'french', 'fujian', 'huaiyang', 'hunan', 'italian', 'japanese', 'korean', 'shandong', 'sichuan', 'southeast_asian',
  ]);
  for (const k of ['nourishing_stew', 'wok_hearty', 'artisan_feast']) {
    assert.ok(presetKeys.some((pk) => MEAL_PRESETS[pk].flavorFamily === k));
  }
  // 三道基础家常菜覆写/默认
  const beefPreset = resolveMealPresetForRecipe(RECIPES.find((r) => r.id === 'lz_beef_noodle'));
  assert.deepEqual([...beefPreset.affinities], ['decay_resist', 'work_load']);
  assert.deepEqual([...beefPreset.ratios], [0.50, 0.50]);
  const custardPreset = resolveMealPresetForRecipe(RECIPES.find((r) => r.id === 'steamed_quail_custard'));
  assert.deepEqual([...custardPreset.affinities], ['mood_buffer', 'decay_resist']);
  assert.deepEqual([...custardPreset.ratios], [0.60, 0.40]);

  // 每道菜都能命中有效预设、默认配点总和 == 本档本品质总点且不越上限
  for (const r of all) {
    const p = resolveMealPresetForRecipe(r);
    assert.ok(p && p.id && p.flavorFamily && p.affinities.length === 2 && p.overflowOrder.length === 3, `菜 ${r.id} 命中预设`);
    const tier = mealTierFromRecipeTier(r.tier);
    for (const q of ['common', 'good', 'fine', 'exquisite']) {
      const entry = getMealMatrixEntry(tier, q);
      const alloc = buildDefaultMealAllocation(entry.totalPoints, p);
      const sum = Object.values(alloc).reduce((a, b) => a + b, 0);
      assert.equal(sum, entry.totalPoints, `${r.id}/${q} 默认配点填满 ${entry.totalPoints}`);
      for (const [d, n] of Object.entries(alloc)) {
        assert.ok(n >= 0 && n <= MEAL_DIM_CAPS[d], `${r.id}/${q} ${d} 不越上限`);
      }
    }
  }

  // 实际吃 2 档精品菜（8 点）不传配点自动填满 8 点（36h）
  const s = freshState(NOW);
  s.vitals.food = 50;
  s.cookedDishes = [{
    id: 'cd-fine', recipeId: 'tomato_beef_stew', name: '西红柿炖牛腩', tier: 'chef',
    quality: 'fine', qualityLabel: '精品', qty: 1, unitCost: 20, foodGain: 60, funGain: 15, cookedAt: NOW.toISOString(),
  }];
  const r = applyEatCookedDish(s, '西红柿炖牛腩', NOW);
  assert.equal(r.ok, true);
  finishEat(s);
  assert.ok(s.activeMealBuff);
  assert.equal(s.activeMealBuff.tier, 2);
  assert.equal(s.activeMealBuff.totalPoints, 8);
  assert.equal(Object.values(s.activeMealBuff.allocations).reduce((a, b) => a + b, 0), 8);
  assert.equal((s.activeMealBuff.expiresAtMs - s.activeMealBuff.startedAtMs) / 3_600_000, 36);
  assert.match(r.mainMealBuffSummary || '', /主菜正餐 36h/);
});

test('ML-07 粤菜 3 档臻品 15 点精确落位锚点', () => {
  const anchor = buildDefaultMealAllocation(15, MEAL_PRESETS.cantonese);
  assert.deepEqual(anchor, { decay_resist: 8, mood_buffer: 6, study_gain: 1, work_load: 0, craft_quality: 0 });

  const s = freshState(NOW);
  s.vitals.food = 50;
  s.cookedDishes = [{
    id: 'cd-yue', recipeId: yueFeast.id, name: yueFeast.name, tier: 'feast',
    quality: 'exquisite', qualityLabel: '臻品', qty: 1, unitCost: 30, foodGain: 60, funGain: 20, cookedAt: NOW.toISOString(),
  }];
  const r = applyEatCookedDish(s, yueFeast.name, NOW);
  assert.equal(r.ok, true);
  finishEat(s);
  assert.deepEqual(s.activeMealBuff.allocations, anchor);
  assert.equal(s.activeMealBuff.totalPoints, 15);
  assert.equal((s.activeMealBuff.expiresAtMs - s.activeMealBuff.startedAtMs) / 3_600_000, 96);
  assert.equal(s.activeMealBuff.flavorFamily, 'nourishing_stew');
  const mods = computeMealBuffModifiers(s.activeMealBuff.allocations, s.activeMealBuff.affinities, s.activeMealBuff.flavorFamily, 3);
  assert.ok(Math.abs(mods.decayRelief - 0.216) < 1e-9, '粤菜核亲 decay_resist 8点 = 18%×1.2');
  assert.ok(Math.abs(mods.moodBuffer - 0.252) < 1e-9, '粤菜亲 mood_buffer 6点 = 21%×1.2');
  assert.ok(Math.abs(mods.knowledgeEfficiency - 0.025) < 1e-9, '溢出 study_gain 1点非亲和 = 2.5%');
  assert.equal(mods.sleepRegenBonus, 0.10);
  assert.equal(mods.cozyHalfLifeBonus, 0.25);
  assert.match(r.mainMealBuffSummary || '', /96h/);
});

test('ML-02 非法配点零扣料：cook(eat)/eat_dish/meal_allocate 硬拒且原状态零变更', async () => {
  // 1) applyCookRecipe(mode=eat)：先确认同一 roll 下本餐总点 = 5
  const baseState = freshState(NOW);
  baseState.vitals.food = 50;
  baseState.vitals.energy = 80;
  baseState.skills.cooking = 100;
  baseState.pantry = [{ id: 'p-sweet', itemId: 'sweet_potato', kind: 'vegetable', name: '蜜薯红薯', qty: 3, freshVeg: true, origin: 'home-grown', unitCost: 3, acquiredAt: NOW.toISOString() }];
  const probe = JSON.parse(JSON.stringify(baseState));
  const okProbe = applyCookRecipe(probe, 'roast_sweet_potato', 'eat', NOW, { roll: 0.99 });
  assert.equal(okProbe.ok, true);
  advance(probe, new Date(NOW.getTime() + 31 * 60_000));
  probe.activity = null;
  assert.equal(probe.activeMealBuff.totalPoints, 5, '探针：本餐总点 5');

  const illegalCases = [
    { decay_resist: 4, work_load: 3 }, // 总点 7 > 5
    { mood_buffer: 7 },                // 超单维上限 6
    { decay_resist: 1.5 },             // 小数
    { decay_resist: -1 },              // 负数
  ];
  for (const alloc of illegalCases) {
    const s = JSON.parse(JSON.stringify(baseState));
    const before = snapMealState(s);
    const r = applyCookRecipe(s, 'roast_sweet_potato', 'eat', NOW, { roll: 0.99, mealAllocation: alloc });
    assert.equal(r.ok, false, `cook(eat) 应拒绝 ${JSON.stringify(alloc)}`);
    assert.match(r.reason || '', /配点不合法|配点|上限|超过/);
    assert.deepEqual(snapMealState(s), before, `cook(eat) 非法配点零扣料：${JSON.stringify(alloc)}`);
  }

  // 2) applyEatCookedDish：总点 5（1 档臻品）
  const eatState = freshState(NOW);
  eatState.vitals.food = 50;
  eatState.cookedDishes = [{
    id: 'cd-t1', recipeId: 'roast_sweet_potato', name: '炭烤红薯', tier: 'simple',
    quality: 'exquisite', qualityLabel: '臻品', qty: 2, unitCost: 3, foodGain: 38, funGain: 10, cookedAt: NOW.toISOString(),
  }];
  for (const alloc of illegalCases) {
    const s = JSON.parse(JSON.stringify(eatState));
    const before = snapMealState(s);
    const r = applyEatCookedDish(s, '炭烤红薯', NOW, { mealAllocation: alloc });
    assert.equal(r.ok, false, `eat_dish 应拒绝 ${JSON.stringify(alloc)}`);
    assert.match(r.reason || '', /配点不合法|配点|上限|超过/);
    assert.deepEqual(snapMealState(s), before, `eat_dish 非法配点零扣料：${JSON.stringify(alloc)}`);
  }

  // 3) 工具层 cook(mode=eat) 与 eat_dish 同样硬拒且零变更
  const { world, call, cleanup } = await bootWorld();
  try {
    world.state.vitals.energy = 80;
    world.state.vitals.food = 50;
    world.state.skills.cooking = 100;
    world.state.pantry = [{ id: 'p-tool', itemId: 'sweet_potato', kind: 'vegetable', name: '蜜薯红薯', qty: 3, freshVeg: true, origin: 'home-grown', unitCost: 3, acquiredAt: NOW.toISOString() }];
    const beforeCook = snapMealState(world.state);
    const energyBeforeCook = world.state.vitals.energy;
    const cookRes = await call('life_cook', { action: 'cook', recipe: 'roast_sweet_potato', mode: 'eat', mealAllocation: { decay_resist: 4, work_load: 3 } });
    assert.equal((cookRes.text || '').includes('起锅'), false);
    assert.match(cookRes.text || '', /配点不合法/);
    assert.deepEqual(snapMealState(world.state), beforeCook);
    assert.equal(world.state.vitals.energy, energyBeforeCook);

    world.state.cookedDishes = [{
      id: 'cd-tool', recipeId: 'roast_sweet_potato', name: '炭烤红薯', tier: 'simple',
      quality: 'exquisite', qualityLabel: '臻品', qty: 2, unitCost: 3, foodGain: 38, funGain: 10, cookedAt: NOW.toISOString(),
    }];
    const beforeEat = snapMealState(world.state);
    const eatRes = await call('life_cook', { action: 'eat_dish', dish: '炭烤红薯', mealAllocation: { mood_buffer: 7 } });
    assert.equal((eatRes.text || '').includes('热好端上桌'), false);
    assert.match(eatRes.text || '', /配点不合法/);
    assert.deepEqual(snapMealState(world.state), beforeEat);

    // 4) meal_allocate：先合法吃一顿 5 点餐，再验证非法重配零变更
    const sEat = await call('life_cook', { action: 'eat_dish', dish: '炭烤红薯' });
    assert.equal((sEat.text || '').includes('热好端上桌'), true);
    advance(world.state, new Date(NOW.getTime() + 25 * 60_000));
    world.state.activity = null;
    // 等吃完再重配（工具 0 精力、动作本身不检查忙闲）
    const beforeAlloc = snapMealState(world.state);
    const energyBeforeAlloc = world.state.vitals.energy;
    for (const alloc of illegalCases) {
      const r = await call('life_cook', { action: 'meal_allocate', allocations: alloc });
      assert.match(r.text || '', /不合法|配点|上限|超过/);
      assert.deepEqual(snapMealState(world.state), beforeAlloc, `meal_allocate 非法零变更：${JSON.stringify(alloc)}`);
      assert.equal(world.state.vitals.energy, energyBeforeAlloc, 'meal_allocate 非法不耗精力');
    }
    // 直连 applyMealAllocate 同样拒绝
    const directBefore = snapMealState(world.state);
    const directBad = applyMealAllocate(world.state, { decay_resist: 4, work_load: 3 }, NOW);
    assert.equal(directBad.ok, false);
    assert.deepEqual(snapMealState(world.state), directBefore);
  } finally {
    await cleanup();
  }
});

test('ML-03 亲和×1.20 + 全局硬封顶 + 防双叠 + mood_buffer 缓释', async () => {
  // 家具 work_load -18%（原木多层调料与干货架 3% + 静音大吸力集成灶具 15%）
  const decor = {
    ownedIds: ['kt_rack_spice', 'kt_range_hood_pro'],
    placed: { 'kitchen.furniture': 'kt_rack_spice', 'kitchen.appliance': 'kt_range_hood_pro' },
    honorCabinet: [],
    photoWallIds: [],
  };
  const baseEp = computeEffectivePassives(decor, [], NOW.getTime());
  assert.ok(Math.abs(baseEp.loadRelief - 0.18) < 1e-9);

  const s = freshState(NOW);
  s.vitals.food = 50;
  s.homeDecor = decor;
  s.cookedDishes = [{
    id: 'cd-cap', recipeId: 'tomato_beef_stew', name: '西红柿炖牛腩', tier: 'chef',
    quality: 'exquisite', qualityLabel: '臻品', qty: 1, unitCost: 20, foodGain: 60, funGain: 15, cookedAt: NOW.toISOString(),
  }];
  // 家常预设亲和含 work_load；10 点餐投 8 点 work_load（裸 18%×1.2 = 21.6%）
  const r = applyEatCookedDish(s, '西红柿炖牛腩', NOW, { mealAllocation: { work_load: 8 } });
  assert.equal(r.ok, true);
  finishEat(s);
  assert.ok(s.activeMealBuff.affinities.includes('work_load'));
  const mealMods = computeMealBuffModifiers(s.activeMealBuff.allocations, s.activeMealBuff.affinities, s.activeMealBuff.flavorFamily, s.activeMealBuff.tier);
  assert.ok(Math.abs(mealMods.loadRelief - 0.216) < 1e-9, '亲和 work_load 8 点裸值 -21.6%');
  assert.match(r.mealOverflowNote || '', /溢出|封顶/);

  const ep = computeEffectivePassives(s.homeDecor, s.activeItemBuffs, NOW.getTime(), undefined, { activeMealBuff: s.activeMealBuff });
  assert.equal(ep.loadRelief, MERGED_GLOBAL_CAPS.loadRelief);
  assert.equal(ep.loadRelief, 0.30);
  const epNoMeal = computeEffectivePassives(s.homeDecor, s.activeItemBuffs, NOW.getTime(), undefined, { activeMealBuff: null });
  assert.equal(epNoMeal.loadRelief, 0.18, '投影兼容槽绝不计数值');
  // rawItemLoadRelief 只计随身/餐本身并受全局上限钳制
  assert.ok(Math.abs(ep.rawItemLoadRelief - 0.216) < 1e-9);

  // 不靠封顶掩盖双叠：无家具时 21.6% 既不是 43.2% 也不是 30%
  const epPlain = computeEffectivePassives(undefined, s.activeItemBuffs, NOW.getTime(), undefined, { activeMealBuff: s.activeMealBuff });
  assert.ok(Math.abs(epPlain.decayRelief - 0) < 1e-9);
  const cState = freshState(NOW);
  cState.vitals.food = 50;
  cState.cookedDishes = [{
    id: 'cd-c', recipeId: yueFeast.id, name: yueFeast.name, tier: 'feast',
    quality: 'exquisite', qualityLabel: '臻品', qty: 1, unitCost: 30, foodGain: 68, funGain: 20, cookedAt: NOW.toISOString(),
  }];
  applyEatCookedDish(cState, yueFeast.name, NOW);
  finishEat(cState);
  assert.equal(cState.activeItemBuffs.some((b) => b.slot === MAIN_MEAL_SLOT && b.projectedFromActiveMeal === true), true);
  const epC = computeEffectivePassives(undefined, cState.activeItemBuffs, NOW.getTime(), undefined, { activeMealBuff: cState.activeMealBuff });
  assert.ok(Math.abs(epC.decayRelief - 0.216) < 1e-9, '投影槽不计，仅 activeMealBuff 计一次');
  // 再塞入老档 main_meal 旧条目也不叠
  const withLegacy = [
    ...cState.activeItemBuffs,
    { buffId: 'legacy', itemId: 'legacy', itemName: '旧正餐', slot: MAIN_MEAL_SLOT, quality: 'good', appliedAtMs: NOW.getTime(), expiresAtMs: NOW.getTime() + 48 * 3_600_000, modifiers: { decayRelief: 0.12 }, summary: '旧' },
  ];
  const epLegacyWithMeal = computeEffectivePassives(undefined, withLegacy, NOW.getTime(), undefined, { activeMealBuff: cState.activeMealBuff });
  assert.ok(Math.abs(epLegacyWithMeal.decayRelief - 0.216) < 1e-9, '已有 activeMealBuff 时旧 main_meal 槽也不计');
  const legacyOnly = withLegacy.filter((b) => !b.projectedFromActiveMeal);
  const epLegacyNoMeal = computeEffectivePassives(undefined, legacyOnly, NOW.getTime(), undefined, { activeMealBuff: null });
  assert.ok(Math.abs(epLegacyNoMeal.decayRelief - 0.12) < 1e-9, '无 activeMealBuff 时老档 main_meal 按旧逻辑生效');

  // mood_buffer：6 点亲和 25.2%，叠加后硬封顶 +30%；实际缓释 fatigue/gloom
  const ms = freshState(NOW);
  ms.vitals.food = 50;
  ms.cookedDishes = [{
    id: 'cd-m', recipeId: yueFeast.id, name: yueFeast.name, tier: 'feast',
    quality: 'exquisite', qualityLabel: '臻品', qty: 1, unitCost: 30, foodGain: 68, funGain: 20, cookedAt: NOW.toISOString(),
  }];
  applyEatCookedDish(ms, yueFeast.name, NOW, { mealAllocation: { mood_buffer: 6 } });
  finishEat(ms);
  const epMood = computeEffectivePassives(undefined, ms.activeItemBuffs, NOW.getTime(), undefined, { activeMealBuff: ms.activeMealBuff });
  assert.ok(Math.abs(epMood.moodBuffer - 0.252) < 1e-9);
  const buffsCapped = [
    ...ms.activeItemBuffs,
    { buffId: 'wb-mood-test', itemId: 'wb-mood-test', itemName: '测试香薰', slot: 'wear_carry', quality: 'fine', appliedAtMs: NOW.getTime(), expiresAtMs: NOW.getTime() + 48 * 3_600_000, modifiers: { moodBuffer: 0.10 }, summary: '测试' },
  ];
  const epMoodCap = computeEffectivePassives(undefined, buffsCapped, NOW.getTime(), undefined, { activeMealBuff: ms.activeMealBuff });
  assert.equal(epMoodCap.moodBuffer, 0.30, 'moodBuffer 全局硬封顶 +30%');
  assert.equal(MERGED_GLOBAL_CAPS.moodBuffer, 0.30);

  const baseMood = freshState(NOW);
  const withMealMood = freshState(NOW);
  baseMood.vitals = { food: 10, energy: 20, clean: 20, fun: 15, social: 15 };
  baseMood.moodFacets = { cozy: 50, focus: 50, pride: 45, fatigue: 30, gloom: 35 };
  withMealMood.vitals = { ...baseMood.vitals };
  withMealMood.moodFacets = { ...baseMood.moodFacets };
  withMealMood.activeMealBuff = ms.activeMealBuff;
  const t3h = new Date(NOW.getTime() + 3 * 3_600_000);
  advance(baseMood, t3h, { phase: 'home' });
  advance(withMealMood, t3h, { phase: 'home' });
  assert.ok(withMealMood.moodFacets.gloom < baseMood.moodFacets.gloom, 'mood_buffer 缓释 gloom 恶化');
  assert.ok(withMealMood.moodFacets.fatigue < baseMood.moodFacets.fatigue, 'mood_buffer 缓释 fatigue 恶化');

  // 工具 meal_allocate 返回合并后生效值与溢出提示
  const { world, call, cleanup } = await bootWorld();
  try {
    world.state.homeDecor = decor;
    world.state.vitals.food = 50;
    world.state.cookedDishes = [{
      id: 'cd-tool-cap', recipeId: 'tomato_beef_stew', name: '西红柿炖牛腩', tier: 'chef',
      quality: 'exquisite', qualityLabel: '臻品', qty: 1, unitCost: 20, foodGain: 60, funGain: 15, cookedAt: NOW.toISOString(),
    }];
    world.state.activity = null;
    applyEatCookedDish(world.state, '西红柿炖牛腩', NOW, { mealAllocation: { decay_resist: 2 } });
    finishEat(world.state);
    const res = await call('life_cook', { action: 'meal_allocate', allocations: { work_load: 8 } });
    assert.match(res.text || '', /已重配/);
    assert.match(res.text || '', /合并生效/);
    assert.match(res.text || '', /溢出提示.*work_load|溢出提示.*筋骨减负/);
  } finally {
    await cleanup();
  }
});

test('ML-04 单餐限重配 1 次且不续时，吃新餐重置', async () => {
  const { world, call, cleanup } = await bootWorld();
  try {
    world.state.vitals.food = 50;
    world.state.vitals.energy = 60;
    world.state.cookedDishes = [{
      id: 'cd-realloc', recipeId: yueFeast.id, name: yueFeast.name, tier: 'feast',
      quality: 'exquisite', qualityLabel: '臻品', qty: 2, unitCost: 30, foodGain: 68, funGain: 20, cookedAt: NOW.toISOString(),
    }];
    applyEatCookedDish(world.state, yueFeast.name, NOW);
    finishEat(world.state);
    const first = JSON.parse(JSON.stringify(world.state.activeMealBuff));
    assert.equal(first.reallocUsedCount, 0);
    assert.equal(first.totalPoints, 15);
    const projectedBefore = world.state.activeItemBuffs.find((b) => b.slot === MAIN_MEAL_SLOT);
    const energyBefore = world.state.vitals.energy;

    const newAlloc = { decay_resist: 4, study_gain: 4, craft_quality: 4, mood_buffer: 3 };
    const res1 = await call('life_cook', { action: 'meal_allocate', allocations: newAlloc });
    assert.match(res1.text || '', /已重配/);
    assert.match(res1.text || '', /不变/);
    const after1 = JSON.parse(JSON.stringify(world.state.activeMealBuff));
    assert.equal(after1.reallocUsedCount, 1);
    assert.deepEqual(after1.allocations, { decay_resist: 4, work_load: 0, study_gain: 4, craft_quality: 4, mood_buffer: 3 });
    assert.equal(after1.expiresAtMs, first.expiresAtMs, '重配不得顺延续时');
    assert.equal(after1.startedAtMs, first.startedAtMs);
    assert.equal(after1.mealInstanceId, first.mealInstanceId);
    assert.equal(world.state.vitals.energy, energyBefore, 'meal_allocate 0 精力');
    const projectedAfter = world.state.activeItemBuffs.find((b) => b.slot === MAIN_MEAL_SLOT);
    assert.equal(projectedAfter.expiresAtMs, projectedBefore.expiresAtMs, '兼容投影槽也不得续时');
    assert.equal(projectedAfter.projectedFromActiveMeal, true);

    const before2 = snapMealState(world.state);
    const res2 = await call('life_cook', { action: 'meal_allocate', allocations: { decay_resist: 1 } });
    assert.match(res2.text || '', /已经重配|限.*1 次/);
    assert.deepEqual(snapMealState(world.state), before2, '第 2 次重配被拒且零变更');
    assert.equal(world.state.vitals.energy, energyBefore, '被拒重配也不耗精力');

    // 吃新餐重置重配次数与时长
    const later = new Date(NOW.getTime() + 60_000);
    const s2 = JSON.parse(JSON.stringify(world.state));
    s2.activity = null;
    s2.vitals.food = 50;
    const eat2 = applyEatCookedDish(s2, yueFeast.name, later);
    assert.equal(eat2.ok, true);
    advance(s2, new Date(later.getTime() + 25 * 60_000));
    s2.activity = null;
    assert.notEqual(s2.activeMealBuff.mealInstanceId, first.mealInstanceId);
    assert.equal(s2.activeMealBuff.reallocUsedCount, 0);
    const re = applyMealAllocate(s2, { work_load: 5 }, new Date(later.getTime() + 20 * 60_000));
    assert.equal(re.ok, true);
    assert.equal(s2.activeMealBuff.reallocUsedCount, 1);
    assert.equal(s2.activeMealBuff.expiresAtMs, later.getTime() + 20 * 60_000 + 96 * 3_600_000, '重配后保持新餐原到期时刻');
  } finally {
    await cleanup();
  }
});

test('ML-05 旅途在途/重载随身生效不双叠、与 aroma_drink 共存、跨店/摊位默认配点', () => {
  const t0 = NOW;
  const s = freshState(t0);
  s.vitals.food = 60;
  s.cookedDishes = [{
    id: 'cd-travel', recipeId: yueFeast.id, name: yueFeast.name, tier: 'feast',
    quality: 'exquisite', qualityLabel: '臻品', qty: 1, unitCost: 30, foodGain: 68, funGain: 20, cookedAt: t0.toISOString(),
  }];
  applyEatCookedDish(s, yueFeast.name, t0);
  finishEat(s, t0);
  s.activity = null;
  const mealId = s.activeMealBuff.mealInstanceId;
  // 与工坊饮品 aroma_drink 共存
  const drink = applyActiveItemBuff(s.activeItemBuffs, {
    buffId: 'wb_fruit_vinegar', itemId: 'wb_fruit_vinegar', itemName: '杨梅紫葡萄手工果醋', slot: 'aroma_drink', stackKey: 'drink',
    quality: 'good', appliedAtMs: t0.getTime(), expiresAtMs: t0.getTime() + 24 * 3_600_000,
    modifiers: { decayRelief: 0.05 }, summary: '衰减 -5%',
  }, t0.getTime());
  s.activeItemBuffs = drink.nextBuffs;
  assert.equal(s.activeItemBuffs.some((b) => b.slot === 'aroma_drink'), true);
  assert.equal(s.activeItemBuffs.some((b) => b.slot === MAIN_MEAL_SLOT && b.projectedFromActiveMeal), true);

  // 3h 后切 traveling 并存盘重载（JSON + normalize）
  const t3h = new Date(t0.getTime() + 3 * 3_600_000);
  const reloaded = normalize(JSON.parse(JSON.stringify(s)), t3h);
  assert.equal(reloaded.activeMealBuff.mealInstanceId, mealId);
  assert.equal(reloaded.activeItemBuffs.filter((b) => b.slot === MAIN_MEAL_SLOT).length, 1);
  assert.equal(reloaded.activeItemBuffs.find((b) => b.slot === MAIN_MEAL_SLOT).projectedFromActiveMeal, true);

  // 在途（非居家）rawItem* 通道：衰减减免 = 餐 21.6% + 饮品 5% = 26.6%，且不双叠
  const epTravel = computeEffectivePassives(reloaded.homeDecor, reloaded.activeItemBuffs, t3h.getTime(), undefined, { atHome: false, activeMealBuff: reloaded.activeMealBuff });
  assert.ok(Math.abs(epTravel.rawItemDecayRelief - 0.266) < 1e-9, `在途 rawItemDecayRelief 应含餐与饮品：${epTravel.rawItemDecayRelief}`);
  assert.ok(epTravel.rawItemDecayRelief < 0.30, '未把投影槽重复叠加');
  assert.ok(Math.abs(epTravel.rawItemLoadRelief - 0.0) < 1e-9);
  assert.ok(Math.abs(epTravel.rawItemKnowledgeEfficiency - 0.025) < 1e-9);
  assert.ok(epTravel.rawItemCraftQualityBonus >= 0);

  // 实际 advance 在途衰减：有餐比无餐掉得更慢
  const withMeal = reloaded;
  const control = normalize(JSON.parse(JSON.stringify(reloaded)), t3h);
  control.activeMealBuff = null;
  control.activeItemBuffs = control.activeItemBuffs.filter((b) => !b.projectedFromActiveMeal);
  const t5h = new Date(t0.getTime() + 5 * 3_600_000);
  advance(withMeal, t5h, { phase: 'traveling' });
  advance(control, t5h, { phase: 'traveling' });
  assert.ok(withMeal.vitals.food > control.vitals.food, '在途 meal decay_resist 生效');
  assert.equal(withMeal.activeMealBuff.mealInstanceId, mealId, '在途不因 isStrictlyAtHome 清零');
  assert.equal(withMeal.activeItemBuffs.some((b) => b.slot === 'aroma_drink'), true);

  // 跨鱼小店吃正餐走默认配点
  const sShop = freshState(t0);
  const shopRes = applyShopVisitEffects(sShop, {
    shopId: 'shi_cui_1', shopName: '粤味轩', ownerName: '阿粤', itemName: yueFeast.name, itemKind: 'main_meal',
    quality: 'exquisite', qty: 1, totalWhale: 20, orderId: 'shpo_1', meta: { recipeId: yueFeast.id },
  }, t0);
  assert.ok(shopRes.cookedDishId, '小店正餐打包入成品菜格');
  assert.equal(sShop.activeMealBuff ?? null, null, '购买时未写正餐 Buff');
  const shopEat = applyEatCookedDish(sShop, '', t0, { exactDishId: shopRes.cookedDishId });
  assert.equal(shopEat.ok, true, shopEat.reason);
  assert.ok(shopEat.mainMealBuffSummary?.includes('96h'));
  finishEat(sShop, t0);
  assert.ok(sShop.activeMealBuff);
  assert.deepEqual(sShop.activeMealBuff.allocations, { decay_resist: 8, mood_buffer: 6, study_gain: 1, work_load: 0, craft_quality: 0 });
  assert.equal(sShop.activeItemBuffs.some((b) => b.slot === MAIN_MEAL_SLOT && b.projectedFromActiveMeal), true);

  // 摊位/共享入口吃正餐默认配点（同走 applyMainMealEffectOnEat）
  const sStall = freshState(t0);
  const stallRes = applyMainMealEffectOnEat(sStall, {
    recipeId: 'roast_sweet_potato', name: '炭烤红薯', tier: 'simple', quality: 'good', baseEnergyGain: 4,
  }, t0);
  assert.equal(stallRes.ok, true);
  assert.ok(sStall.activeMealBuff);
  assert.equal(sStall.activeMealBuff.totalPoints, 3);
  assert.equal(Object.values(sStall.activeMealBuff.allocations).reduce((a, b) => a + b, 0), 3);
  assert.equal((sStall.activeMealBuff.expiresAtMs - sStall.activeMealBuff.startedAtMs) / 3_600_000, 12);
});

test('ML-06 老档幂等归一化与旧 main_meal 过渡/自然到期', () => {
  // 缺失/空/过期
  assert.equal(normActiveMealBuff(undefined, NOW.getTime()), null);
  assert.equal(normActiveMealBuff(null, NOW.getTime()), null);
  assert.equal(normActiveMealBuff({}, NOW.getTime()), null);
  assert.equal(normActiveMealBuff({
    mealInstanceId: 'expired', recipeId: 'x', recipeName: 'X', tier: 1, quality: 'common', totalPoints: 3,
    affinities: ['decay_resist'], allocations: { decay_resist: 1 }, startedAtMs: NOW.getTime() - 10_000, expiresAtMs: NOW.getTime(),
  }, NOW.getTime()), null);
  // 老档无 activeMealBuff 字段
  const oldSave = freshState(NOW);
  delete oldSave.activeMealBuff;
  const normOld = normalize(JSON.parse(JSON.stringify(oldSave)), NOW);
  assert.ok(normOld.activeMealBuff === null || normOld.activeMealBuff === undefined);

  // 越界/NaN/负值/总和溢出/未知亲和 的归一化与幂等
  const dirtyRaw = {
    mealInstanceId: 'dirty-1',
    recipeId: 'lz_beef_noodle',
    recipeName: '一清二白牛肉面',
    tier: 2,
    quality: 'normal',
    totalPoints: 9,
    affinities: ['work_load', 'decay_resist', 'invalid', 'work_load'],
    allocations: { decay_resist: 99, work_load: NaN, study_gain: -5, craft_quality: 2.9, mood_buffer: 5, unknown: 3 },
    startedAtMs: NOW.getTime() - 3_600_000,
    expiresAtMs: NOW.getTime() + 12 * 3_600_000,
    reallocUsedCount: 9,
  };
  const n1 = normActiveMealBuff(dirtyRaw, NOW.getTime());
  const n2 = normActiveMealBuff(JSON.parse(JSON.stringify(n1)), NOW.getTime());
  assert.deepEqual(n2, n1, 'norm(norm(x)) deepEqual norm(x)');
  assert.equal(n1.quality, 'common');
  assert.deepEqual(n1.affinities, ['work_load', 'decay_resist']);
  assert.ok(n1.allocations.decay_resist <= MEAL_DIM_CAPS.decay_resist);
  assert.ok(n1.allocations.mood_buffer <= MEAL_DIM_CAPS.mood_buffer);
  assert.equal(n1.allocations.work_load, 0);
  assert.equal(n1.allocations.study_gain, 0);
  assert.equal(n1.allocations.craft_quality, 1, '总和超点后按固定维度顺序确定性削平');
  assert.ok(Object.values(n1.allocations).reduce((a, b) => a + b, 0) <= n1.totalPoints);
  assert.equal(n1.reallocUsedCount, 1);
  assert.equal(n1.tier, 2);

  // 多组幂等样本（含过期、总计超点、缺字段）
  const samples = [
    n1,
    { recipeId: 'steamed_quail_custard', tier: 3, quality: 'masterwork', totalPoints: 15, expiresAtMs: NOW.getTime() + 48 * 3_600_000, allocations: { decay_resist: 8, work_load: 8, study_gain: 8, craft_quality: 8, mood_buffer: 8 } },
    { totalPoints: NaN, expiresAtMs: NOW.getTime() + 1, allocations: { decay_resist: NaN } },
    { expiresAtMs: NOW.getTime() - 1 },
  ];
  for (const sample of samples) {
    const a = normActiveMealBuff(sample, NOW.getTime());
    const b = normActiveMealBuff(JSON.parse(JSON.stringify(a)), NOW.getTime());
    assert.deepEqual(b, a);
    if (a) assert.ok(Object.values(a.allocations).reduce((x, y) => x + y, 0) <= a.totalPoints);
  }

  // 老档旧 main_meal 自然到期；吃新餐时切换 activeMealBuff 不叠加
  const s = freshState(NOW);
  s.vitals.food = 50;
  s.activeItemBuffs = [{
    buffId: 'meal:old', itemId: 'old', itemName: '旧正餐', slot: MAIN_MEAL_SLOT, quality: 'good',
    appliedAtMs: NOW.getTime() - 3_600_000, expiresAtMs: NOW.getTime() + 3_600_000,
    modifiers: { decayRelief: 0.12 }, summary: '旧逻辑正餐',
  }];
  assert.equal(normalize(JSON.parse(JSON.stringify(s)), NOW).activeMealBuff === null || normalize(JSON.parse(JSON.stringify(s)), NOW).activeMealBuff === undefined, true);
  const epOld = computeEffectivePassives(undefined, s.activeItemBuffs, NOW.getTime());
  assert.ok(Math.abs(epOld.decayRelief - 0.12) < 1e-9, '无 activeMealBuff 时老档 main_meal 仍按旧逻辑生效');
  advance(s, new Date(NOW.getTime() + 2 * 3_600_000), { phase: 'home' });
  assert.equal(s.activeItemBuffs.some((b) => b.slot === MAIN_MEAL_SLOT), false, '老档 main_meal 自然到期');
  assert.ok(computeEffectivePassives(undefined, s.activeItemBuffs, NOW.getTime() + 2 * 3_600_000).decayRelief === 0);

  // 吃新餐：旧 main_meal 被覆盖移除，仅剩投影槽且不双叠
  const s2 = freshState(NOW);
  s2.vitals.food = 50;
  s2.cookedDishes = [{
    id: 'cd-new', recipeId: 'tomato_beef_stew', name: '西红柿炖牛腩', tier: 'chef',
    quality: 'exquisite', qualityLabel: '臻品', qty: 1, unitCost: 20, foodGain: 60, funGain: 15, cookedAt: NOW.toISOString(),
  }];
  s2.activeItemBuffs = [{
    buffId: 'meal:old2', itemId: 'old2', itemName: '旧正餐', slot: MAIN_MEAL_SLOT, quality: 'good',
    appliedAtMs: NOW.getTime() - 1_000, expiresAtMs: NOW.getTime() + 12 * 3_600_000,
    modifiers: { decayRelief: 0.12 }, summary: '旧逻辑正餐',
  }];
  applyEatCookedDish(s2, '西红柿炖牛腩', NOW);
  finishEat(s2);

  const mainEntries = s2.activeItemBuffs.filter((b) => b.slot === MAIN_MEAL_SLOT);
  assert.equal(mainEntries.length, 1, '旧 main_meal 被新餐覆盖移除');
  assert.equal(mainEntries[0].projectedFromActiveMeal, true);
  const epNew = computeEffectivePassives(undefined, s2.activeItemBuffs, NOW.getTime(), undefined, { activeMealBuff: s2.activeMealBuff });
  const mealMods = computeMealBuffModifiers(s2.activeMealBuff.allocations, s2.activeMealBuff.affinities, s2.activeMealBuff.flavorFamily, s2.activeMealBuff.tier);
  assert.ok(Math.abs(epNew.decayRelief - (mealMods.decayRelief ?? 0)) < 1e-9, '吃新餐后不叠加旧 main_meal');

  // 过期归 null 并清理投影槽
  const s3 = freshState(NOW);
  s3.vitals.food = 50;
  s3.cookedDishes = [{
    id: 'cd-exp', recipeId: 'roast_sweet_potato', name: '炭烤红薯', tier: 'simple',
    quality: 'common', qualityLabel: '普通', qty: 1, unitCost: 3, foodGain: 38, funGain: 10, cookedAt: NOW.toISOString(),
  }];
  applyEatCookedDish(s3, '炭烤红薯', NOW);
  finishEat(s3);
  advance(s3, new Date(NOW.getTime() + 13 * 3_600_000), { phase: 'home' });
  assert.equal(s3.activeMealBuff, null, '过期正餐归一化为 null');
  assert.equal(s3.activeItemBuffs.some((b) => b.slot === MAIN_MEAL_SLOT), false, '过期投影槽被清理');
});

test('摆摊批量上架轻量精力：calcBatchListingEnergy 分档 + 5/3/2/0 点端到端', async () => {
  assert.equal(calcBatchListingEnergy(0), 0);
  assert.equal(calcBatchListingEnergy(-3), 0);
  assert.equal(calcBatchListingEnergy(0.9), 0);
  assert.equal(calcBatchListingEnergy(1), 2);
  assert.equal(calcBatchListingEnergy(1.9), 2);
  assert.equal(calcBatchListingEnergy(2), 3);
  assert.equal(calcBatchListingEnergy(3), 4);
  assert.equal(calcBatchListingEnergy(4), 5);
  assert.equal(calcBatchListingEnergy(5), 5);
  assert.equal(calcBatchListingEnergy(99), 5);

  const { world, call, cleanup } = await bootWorld();
  try {
    const freshDishes = () => RECIPES.slice(0, 5).map((r, i) => ({
      id: `cd-batch-${i}`, recipeId: r.id, name: r.name, tier: r.tier, quality: 'good', qualityLabel: '良品',
      qty: 1, unitCost: 8, foodGain: r.foodGain, funGain: r.funGain, cookedAt: NOW.toISOString(),
    }));
    const resetWorld = () => {
      world.state.money.ownCash = 500;
      world.state.money.cash = 500;
      world.state.vitals.energy = 100;
      world.state.vitals.food = 80;
      world.state.cookedDishes = [];
      world.state.stallRecords = [];
      world.state.stallBuybackSettled = [];
      world.state.activity = null;
    };

    // 1) 仅传 items（无顶层 item）5 品全成功 → 扣 5 点
    resetWorld();
    const dishes5 = freshDishes();
    world.state.cookedDishes = structuredClone(dishes5);
    const items5 = dishes5.map((d) => ({ item: d.name, price: 20, stock: 1, category: 'food' }));
    const r5 = await call('life_stall', { items: items5 });
    assert.match(r5.text || '', /批量上架完成：5\/5/);
    assert.equal(world.state.vitals.energy, 95, '5 品成功实扣 5 点');
    assert.match(r5.text || '', /耗精力 5 点/);
    assert.equal(world.state.cookedDishes.length, 0, '批量管线实际走通单品上架并耗尽成品菜');

    // 2) 5 品仅 2 品成功 → 扣 3 点
    resetWorld();
    const dishes2 = freshDishes().slice(0, 2);
    world.state.cookedDishes = structuredClone(dishes2);
    const mixed = [
      { item: dishes2[0].name, price: 20, stock: 1, category: 'food' },
      { item: dishes2[1].name, price: 20, stock: 1, category: 'food' },
      { item: '失败商品甲', price: 0, stock: 1, category: 'food' },
      { item: '失败商品乙', price: 0, stock: 1, category: 'food' },
      { item: '失败商品丙', price: 1000, stock: 1, category: 'food' },
    ];
    const rMixed = await call('life_stall', { action: 'post', items: mixed });
    assert.match(rMixed.text || '', /2\/5/);
    assert.equal(world.state.vitals.energy, 97, '仅 2 品成功实扣 3 点');
    assert.match(rMixed.text || '', /去重品种 2 种.*耗精力 3 点/);

    // 3) 单品多份（1 品 ×10 份）→ 2 点（单品旧调用兼容 + 批量单元素一致）
    resetWorld();
    const dMulti = freshDishes()[0];
    const dishMulti = { ...dMulti, id: 'cd-multi', qty: 10 };
    world.state.cookedDishes = [structuredClone(dishMulti)];
    const rSingle = await call('life_stall', { action: 'post', item: dishMulti.name, price: 20, stock: 10, category: 'food' });
    assert.match(rSingle.text || '', /摊子|卖出/);
    assert.equal(world.state.vitals.energy, 98, '单品多份（1 品×10 份）只扣 2 点');

    resetWorld();
    world.state.cookedDishes = [structuredClone(dishMulti)];
    const rBatchOne = await call('life_stall', { items: [{ item: dishMulti.name, price: 20, stock: 10, category: 'food' }] });
    assert.match(rBatchOne.text || '', /1\/1/);
    assert.equal(world.state.vitals.energy, 98, '批量单项品种也按 2 点');

    // 4) 改价/下架/收款/管理 维持 0 点
    resetWorld();
    world.state.dlcEstate = undefined;
    const energyBefore0 = world.state.vitals.energy;
    await call('life_stall', { action: 'delist', stall_id: 'not-exists' });
    assert.equal(world.state.vitals.energy, energyBefore0, '下架 0 精力');
    await call('life_stall', { action: 'deals' });
    assert.equal(world.state.vitals.energy, energyBefore0, '收款回执 0 精力');
    await call('life_stall', { action: 'list' });
    assert.equal(world.state.vitals.energy, energyBefore0, '查摊 0 精力');
    await call('life_stall', { action: 'shop', shop: { op: 'mine' } });
    await call('life_stall', { action: 'shop', shop: { op: 'list' } });
    await call('life_stall', { action: 'shop', shop: { op: 'reprice', item_id: 'not-exists', unit_price: 25 } });
    assert.equal(world.state.vitals.energy, energyBefore0, '小店管理/改价 0 精力');
    // 全败扣 0 点
    const rFail = await call('life_stall', { items: [{ item: '失败商品丁', price: 0, stock: 1, category: 'food' }] });
    assert.match(rFail.text || '', /0\/1/);
    assert.equal(world.state.vitals.energy, energyBefore0, '全败扣 0 点');
  } finally {
    await cleanup();
  }
});

test('复验 R1 DLC 菜系摘要/投影/meal_allocate 显示真实菜系名（粤菜/川菜/法餐）', () => {
  const cases = [
    ['cantonese', '粤菜'],
    ['sichuan', '川菜'],
    ['french', '法餐'],
  ].map(([cuisineId, label]) => {
    const r = DLC_CUISINE_RECIPES.find((x) => x.cuisineId === cuisineId && x.tier === 'simple');
    assert.ok(r, `存在 ${cuisineId} 简单档 DLC 菜`);
    assert.equal(MEAL_PRESETS[cuisineId].name, label);
    return { r, cuisineId, label };
  });

  for (const { r, cuisineId, label } of cases) {
    // 1) applyEatCookedDish → mainMealBuffSummary + 投影槽 summary + meal_allocate 回执
    const s = freshState(NOW);
    s.vitals.food = 50;
    s.cookedDishes = [{
      id: `cd-r1-${r.id}`, recipeId: r.id, name: r.name, tier: r.tier,
      quality: 'exquisite', qualityLabel: '臻品', qty: 1, unitCost: 10,
      foodGain: r.foodGain, funGain: r.funGain, cookedAt: NOW.toISOString(),
    }];
    const eatRes = applyEatCookedDish(s, r.name, NOW);
    assert.equal(eatRes.ok, true, eatRes.reason);
    finishEat(s);
    assert.ok((eatRes.mainMealBuffSummary || '').includes(label), `eat_dish 摘要含「${label}」：${eatRes.mainMealBuffSummary}`);
    assert.equal((eatRes.mainMealBuffSummary || '').includes('家常风味'), false, '不再误显家常风味');
    const projEat = s.activeItemBuffs.find((b) => b.slot === MAIN_MEAL_SLOT);
    assert.ok(projEat && projEat.projectedFromActiveMeal);
    assert.ok((projEat.summary || '').includes(label), `eat_dish 投影 summary 含「${label}」：${projEat.summary}`);
    assert.equal(s.activeMealBuff.presetId, cuisineId, 'ActiveMealBuff 持久化 presetId');
    assert.equal(s.activeMealBuff.cuisineId, cuisineId, 'ActiveMealBuff 持久化 cuisineId');
    s.activity = null;
    const allocRes = applyMealAllocate(s, { decay_resist: 1 }, NOW);
    assert.equal(allocRes.ok, true, allocRes.reason);
    assert.ok((allocRes.mainMealBuffSummary || '').includes(label), `meal_allocate 回执含「${label}」：${allocRes.mainMealBuffSummary}`);

    // 2) applyCookRecipe(mode=eat) → 同样显示真实菜系
    const cs = freshState(NOW);
    cs.vitals.food = 50;
    cs.vitals.energy = 80;
    cs.money.cash = 100;
    cs.money.ownCash = 100;
    cs.skills.cooking = 100;
    cs.dlcEstate = defaultDlcEstateState(true);
    cs.pantry = r.ingredients.map((req, i) => ({
      id: `p-${r.id}-${i}`, itemId: req.anyOf[0], kind: 'ingredient', name: req.label,
      qty: req.qty, origin: 'home-grown', unitCost: 3, acquiredAt: NOW.toISOString(),
    }));
    const cookRes = applyCookRecipe(cs, r.id, 'eat', NOW, { customRecipes: DLC_CUISINE_RECIPES, roll: 0.99 });
    assert.equal(cookRes.ok, true, cookRes.reason);
    advance(cs, new Date(NOW.getTime() + 61 * 60_000));
    cs.activity = null;
    assert.ok((cookRes.mainMealBuffSummary || '').includes(label), `cook(eat) 摘要含「${label}」：${cookRes.mainMealBuffSummary}`);
    assert.equal((cookRes.mainMealBuffSummary || '').includes('家常风味'), false, 'cook(eat) 不再误显家常风味');
    const projCook = cs.activeItemBuffs.find((b) => b.slot === MAIN_MEAL_SLOT);
    assert.ok(projCook && projCook.projectedFromActiveMeal);
    assert.ok((projCook.summary || '').includes(label), `cook(eat) 投影 summary 含「${label}」：${projCook.summary}`);
    assert.equal(cs.activeMealBuff.presetId, cuisineId);
    assert.equal(cs.activeMealBuff.cuisineId, cuisineId);
  }
});

test('复验 R2 川菜 3 档缺 flavorFamily/affinities 归一化回真实菜系且幂等', () => {
  const chuanFeast = DLC_CUISINE_RECIPES.find((r) => r.cuisineId === 'sichuan' && r.tier === 'feast');
  assert.ok(chuanFeast, '川菜宴客菜存在');
  const nowMs = NOW.getTime();
  // 老档：缺 flavorFamily / affinities / presetId / cuisineId
  const raw = {
    mealInstanceId: 'legacy-chuan-3',
    recipeId: chuanFeast.id,
    recipeName: chuanFeast.name,
    tier: 3,
    quality: 'exquisite',
    totalPoints: 15,
    allocations: { work_load: 4, mood_buffer: 4 },
    startedAtMs: nowMs - 3_600_000,
    expiresAtMs: nowMs + 95 * 3_600_000,
  };
  const n1 = normActiveMealBuff(raw, nowMs);
  assert.ok(n1);
  assert.equal(n1.flavorFamily, 'wok_hearty');
  assert.deepEqual(n1.affinities, ['work_load', 'mood_buffer']);
  assert.equal(n1.presetId, 'sichuan');
  assert.equal(n1.cuisineId, 'sichuan');
  const n2 = normActiveMealBuff(JSON.parse(JSON.stringify(n1)), nowMs);
  assert.deepEqual(n2, n1, 'norm(norm(x)) deepEqual');

  // 3 档族特效取 wok_hearty（streakPhysicalRelief/fatigueReliefBonus），不是 nourishing_stew
  const mods = computeMealBuffModifiers(n1.allocations, n1.affinities, n1.flavorFamily, n1.tier);
  assert.equal(mods.streakPhysicalRelief, 0.05);
  assert.equal(mods.fatigueReliefBonus, 0.20);
  assert.equal(mods.sleepRegenBonus, undefined);
  assert.equal(mods.cozyHalfLifeBonus, undefined);

  // 全部 33 道 DLC 菜缺字段归一化均按真实菜系回退且幂等
  for (const r of DLC_CUISINE_RECIPES) {
    const n = normActiveMealBuff({
      recipeId: r.id, recipeName: r.name, tier: mealTierFromRecipeTier(r.tier),
      quality: 'exquisite', totalPoints: 5, expiresAtMs: nowMs + 3_600_000,
    }, nowMs);
    const p = MEAL_PRESETS[r.cuisineId];
    assert.equal(n.flavorFamily, p.flavorFamily, `${r.id} flavorFamily`);
    assert.deepEqual(n.affinities, [...p.affinities], `${r.id} affinities`);
    assert.equal(n.presetId, r.cuisineId, `${r.id} presetId`);
    assert.deepEqual(normActiveMealBuff(JSON.parse(JSON.stringify(n)), nowMs), n, `${r.id} 幂等`);
  }
});
