import test from 'node:test';
import assert from 'node:assert/strict';
import {
  freshState,
  advance,
  applyBuySpecialty,
  evaluateRecipe,
  planRecipeIngredientConsumption,
  applyCookRecipe,
  isDlcEstateFrozen,
} from '../src/state.ts';
import { applyPlant, applyHarvest, applyWater, SEEDS, totalFarmSlots } from '../src/farm.ts';
import { ANIMALS } from '../src/ranch.ts';
import { CITY_SPECIALTIES } from '../src/town-life.ts';
import { FESTIVAL_RECIPES, FESTIVAL_RECIPES as FEST_CATALOG } from '../src/festival-recipes.ts';
import { FESTIVALS, FESTIVAL_DATES } from '../src/festivals.ts';
import { RECIPES } from '../src/recipes.ts';
import { DLC_CUISINE_RECIPES } from '../src/cuisines.ts';

const OLD_29_IDS = [
  'fest_laba_porridge', 'fest_spring_pancake', 'fest_fortune_dumplings', 'fest_whole_fish_surplus',
  'fest_golden_niangao', 'fest_eight_treasure_rice', 'fest_braised_pork_hocks', 'fest_seven_veg_soup',
  'fest_osmanthus_tangyuan', 'fest_lz_zaorou_platter', 'fest_bj_mustard_cabbage_pot', 'fest_hz_winter_bamboo_duck',
  'fest_cd_cured_pork_pot', 'fest_gz_poon_choi', 'fest_epiphany_king_cake', 'fest_valentine_berry_mousse',
  'fest_qingming_qingtuan', 'fest_easter_hot_cross_bun', 'fest_dragon_boat_zongzi', 'fest_gz_dragon_boat_rice',
  'fest_qixi_qiaoguo', 'fest_mid_autumn_mooncake', 'fest_chongyang_cake', 'fest_halloween_barmbrack',
  'fest_thanksgiving_roast_poultry', 'fest_winter_solstice_mutton_soup', 'fest_christmas_mulled_wine_cake',
  'fest_nye_toshikoshi_soba', 'fest_nye_twelve_grapes',
];

// 可食养殖产出严格按 cycleProductKind / harvestProductKind 推导（19 项；排除珍珠/羽绒/兔绒/蜂蜡/蚕茧/羊毛 6 项 craft_mat）
const EDIBLE_ANIMAL_IDS = new Set(
  ANIMALS.flatMap((a) => [
    [a.cycleProductId, a.cycleProductKind],
    [a.harvestProductId, a.harvestProductKind],
  ])
    .filter(([id, kind]) => Boolean(id) && kind !== 'craft_mat')
    .map(([id]) => id),
);
const ALL_ANIMAL_PRODUCT_IDS = new Set(
  ANIMALS.flatMap((a) => [a.cycleProductId, a.harvestProductId]).filter(Boolean),
);
const CRAFT_MAT_ANIMAL_IDS = [...ALL_ANIMAL_PRODUCT_IDS].filter((id) => !EDIBLE_ANIMAL_IDS.has(id)).sort();

// 新档（关庄园 / 无牧场 / 无证无学识无装备 / 城中村只有 1 块自留地）单地可种或兰州/通用特产铺实际可买单的原料
const SINGLE_PLOT_SEED_IDS = new Set(SEEDS.filter((s) => !s.needSpace).map((s) => s.id));
const BUYABLE_PANTRY = new Map();
for (const sp of CITY_SPECIALTIES) {
  if (!sp.pantryId || (sp.useMode !== 'pantry' && sp.useMode !== 'snack_or_pantry')) continue;
  if (sp.city !== '兰州' && sp.city !== '通用') continue;
  if (sp.pantryId === 'lz_gourd_blank' || sp.pantryId === 'bj_tuer_blank') continue;
  if (!BUYABLE_PANTRY.has(sp.pantryId)) BUYABLE_PANTRY.set(sp.pantryId, sp);
}

const DAY_MS = 86_400_000;

function pickObtainable(ing) {
  return ing.anyOf.find((id) => BUYABLE_PANTRY.has(id))
    ?? ing.anyOf.find((id) => SINGLE_PLOT_SEED_IDS.has(id))
    ?? null;
}

function assertNewGamePath(st) {
  assert.equal(isDlcEstateFrozen(st), true, '新档必须关闭庄园扩展');
  assert.equal(totalFarmSlots(st), 1, '城中村自带单块土地');
  assert.equal(st.farm.leased, false);
  assert.equal(st.ranch.leased, false);
  assert.equal(st.ranch.pens.length, 0, '无牧场');
  assert.equal((st.gear?.length ?? 0) + (st.job.certs?.length ?? 0), 0, '无证无装备');
  assert.equal(Object.values(st.knowledgeSystem.allocated).reduce((a, b) => a + b, 0), 0, '无已分配学识');
  assert.ok(!st.activity && !st.asleepUntil, '应处于空闲清醒可行动状态');
}

function runNewGameDish(recipe, dateKey) {
  const picks = recipe.ingredients.map((ing) => {
    const pick = pickObtainable(ing);
    assert.ok(pick, `${recipe.name} 存在新档不可得原料槽：${ing.label} (${ing.anyOf.join('/')})`);
    return pick;
  });
  const seedsToPlant = picks.filter((id) => !BUYABLE_PANTRY.has(id));
  const purchases = picks.filter((id) => BUYABLE_PANTRY.has(id));
  const growDays = seedsToPlant.reduce((acc, id) => acc + (SEEDS.find((s) => s.id === id).growHours / 24), 0);
  const target = new Date(`${dateKey}T12:00:00+08:00`);
  let now = new Date(target.getTime() - growDays * DAY_MS);
  const st = freshState(now);
  assertNewGamePath(st);
  assert.equal(st.pantry.length, 0, '新档初始储物篮为空');
  const startCash = st.money.cash;
  const startOwn = st.money.ownCash;

  for (const id of purchases) {
    const sp = BUYABLE_PANTRY.get(id);
    const buy = applyBuySpecialty(st, sp.name, '兰州', now);
    assert.ok(buy.ok, `新档购买 ${sp.name} 失败：${buy.reason ?? ''}`);
    assert.ok(st.pantry.some((p) => p.itemId === id && p.qty > 0));
  }

  let waterCount = 0;
  for (const id of seedsToPlant) {
    const plant = applyPlant(st, id, now, '', { byUser: true });
    assert.ok(plant.ok, `新档单地播种 ${id} 失败：${plant.reason ?? ''}`);
    assert.equal(st.farm.plots.length, 1, '城中村只有 1 块自留地');
    assert.equal(plant.plot.source, 'home');
    const endMs = Date.parse(plant.plot.matureAt);
    while (now.getTime() < endMs) {
      const watered = applyWater(st, plant.plot.id, now, { byUser: true });
      assert.ok(watered.ok, `每日浇水失败（${id}）：${watered.reason ?? ''}`);
      waterCount += 1;
      now = new Date(now.getTime() + DAY_MS);
      advance(st, now, { currentCity: '兰州', weatherSky: '晴' });
    }
    assertNewGamePath(st);
    const harvest = applyHarvest(st, plant.plot.id, now, { byUser: true });
    assert.ok(harvest.ok && harvest.totalQty >= 1, `新档收割 ${id} 失败：${harvest.reason ?? ''}`);
    assert.ok(st.pantry.some((p) => p.itemId === id && p.qty >= 1));
    assert.equal(st.farm.plots.length, 0);
  }
  assert.equal(now.getTime(), target.getTime(), `${recipe.name} 单地轮种与正日对齐`);
  assertNewGamePath(st);
  assert.ok(waterCount >= 1, '必须真实经历每日浇水流程');
  assert.ok(startOwn >= st.money.ownCash, '只消耗自有资金');

  const ev = evaluateRecipe(st, recipe);
  assert.equal(ev.unlocked, true, `${recipe.name} 新档应免证解锁：${ev.lockReason}`);
  assert.equal(ev.missingLabels.length, 0, `${recipe.name} 备料后仍缺料：${ev.missingLabels.join('、')}`);
  const plan = planRecipeIngredientConsumption(st.pantry, recipe.ingredients);
  assert.ok(plan.ok, `${recipe.name} 整方计划失败：${plan.reason ?? ''}`);

  const cashBefore = st.money.cash;
  const res = applyCookRecipe(st, recipe.name, 'store', now, {
    customRecipes: FESTIVAL_RECIPES,
    dateKey,
    roll: 0.25,
  });
  assert.ok(res.ok, `${dateKey} ${recipe.name} 制作失败：${res.reason ?? ''}`);
  assert.equal(res.recipe?.id, recipe.id);
  assert.equal(st.money.cash, cashBefore - recipe.fuelCost);
  assert.equal(st.activity.pendingCraft.cookedDish.recipeId, recipe.id);
  advance(st, new Date(Date.parse(st.activity.until) + 2_000), { currentCity: '兰州', weatherSky: '晴' });
  const cooked = st.cookedDishes.find((d) => d.recipeId === recipe.id && d.name === recipe.name);
  assert.ok(cooked && cooked.qty === 2, `${recipe.name} 完工后应入成品菜格 2 份`);
  return { waterCount, growDays, spent: startCash - st.money.cash };
}

test('23 节庆全量覆盖：可食原料 19 项严格推导 + 每节 ≥7 道 + 每节 ≥2 道新档单地/可买 simple 菜真实每日浇水端到端跑通 + 冬至/元宵逐名 8 道', () => {
  assert.equal(FESTIVALS.length, 23);
  assert.equal(FESTIVAL_RECIPES.length, 149);
  const allIds = new Set(FESTIVAL_RECIPES.map((r) => r.id));
  assert.equal(allIds.size, 149);
  for (const oldId of OLD_29_IDS) assert.ok(allIds.has(oldId), `旧 29 道缺失：${oldId}`);

  // 可食养殖产出 19 项，排除 6 项 craft_mat
  assert.equal(EDIBLE_ANIMAL_IDS.size, 19, `可食养殖产出应为 19 项，实际 ${EDIBLE_ANIMAL_IDS.size}`);
  assert.deepEqual(CRAFT_MAT_ANIMAL_IDS, ['beeswax', 'goose_down', 'pearl', 'rabbit_fur', 'silk_cocoon', 'wool'].sort());
  for (const id of CRAFT_MAT_ANIMAL_IDS) assert.equal(EDIBLE_ANIMAL_IDS.has(id), false);

  const edible = new Set([
    ...SEEDS.map((s) => s.id),
    ...EDIBLE_ANIMAL_IDS,
    'chestnut', 'lily_dry', 'sweet_sauce', 'spice_pack',
  ]);
  const usedIngredientIds = new Set();
  for (const r of FESTIVAL_RECIPES) {
    for (const ing of r.ingredients) {
      for (const id of ing.anyOf) {
        usedIngredientIds.add(id);
        assert.notEqual(id, 'lz_gourd_blank');
        assert.notEqual(id, 'bj_tuer_blank');
        for (const craftId of CRAFT_MAT_ANIMAL_IDS) assert.notEqual(id, craftId, `严禁 craft_mat 入菜：${craftId}`);
        assert.ok(edible.has(id), `${r.id} 使用非可食/不存在原料：${id}`);
      }
    }
    if (r.tier === 'simple') {
      assert.equal(r.needEquip, undefined, `simple 菜不应要求装备：${r.id}`);
      assert.equal(r.knowledgeReq, undefined, `simple 菜不应要求学识：${r.id}`);
    }
  }
  assert.equal(usedIngredientIds.size, 52, `候选实际使用 52 种原料，实际 ${usedIngredientIds.size}`);
  assert.ok([...usedIngredientIds].every((id) => edible.has(id)));

  // 冬至/元宵逐名硬断言
  assert.deepEqual(
    FESTIVAL_RECIPES.filter((r) => r.festivalIds?.includes('winter_solstice')).map((r) => r.name),
    ['冬至当归萝卜暖羊汤', '冬至三鲜白菜猪肉饺', '冬至羊肉胡萝卜暖饺', '冬至红糖酒酿糯米圆', '冬至板栗香菇糯米饭', '冬至白菜豆腐羊肉暖锅', '冬至赤豆甜粥', '冬至姜枣桂花暖饮'],
  );
  assert.deepEqual(
    FESTIVAL_RECIPES.filter((r) => r.festivalIds?.includes('lantern')).map((r) => r.name),
    ['桂花酒酿黑芝麻汤圆', '滚雪球五仁甜元宵', '红糖豆沙软糯元宵', '江南鲜肉汤圆', '金酥脆皮炸元宵', '金桔桂花酒酿小圆子', '花灯鸡丝彩蔬什锦羹', '元宵蜜枣八宝甜汤'],
  );

  const riceTest = applyPlant(freshState(new Date('2027-01-02T12:00:00+08:00')), 'rice', new Date('2027-01-02T12:00:00+08:00'));
  assert.equal(riceTest.ok, false, '新档城中村单地不能种 rice');

  const summary = [];
  let totalRuns = 0;
  let totalWater = 0;
  for (const f of FESTIVALS) {
    const dishes = FESTIVAL_RECIPES.filter((r) => r.festivalIds?.includes(f.id));
    assert.ok(dishes.length >= 7, `${f.id} 节庆菜不足 7 道：${dishes.length}`);
    const simple = dishes.filter((r) => r.tier === 'simple');
    const reachable = simple.filter((r) => r.ingredients.every((ing) => pickObtainable(ing)));
    assert.ok(reachable.length >= 2, `${f.id} 新档可达 simple 菜不足 2 道：${reachable.map((r) => r.name).join('、')}`);
    for (const year of [2027, 2028, 2029]) {
      const dateKey = FESTIVAL_DATES[f.id]?.[year];
      assert.ok(dateKey, `${f.id} 缺少 ${year} 历法日期`);
      for (const r of [...reachable].sort((a, b) => (a.id < b.id ? -1 : 1))) {
        const rs = runNewGameDish(r, dateKey);
        totalRuns += 1;
        totalWater += rs.waterCount;
      }
    }
    summary.push({ festival: f.id, total: dishes.length, simple: simple.length, reachable: reachable.length });
  }
  assert.equal(summary.length, 23);
  assert.ok(summary.every((x) => x.reachable >= 2));
  assert.equal(totalRuns, 195, '2027-2029 三年全部可达 simple 菜组合应 195 次全通过');
  assert.ok(totalWater >= 1000, `应真实经历每日浇水流程，累计 ${totalWater} 次`);
});

test('新档可达 simple 菜统计与旧 29 道保留汇总（可回归快照）', () => {
  const oldSet = new Set(OLD_29_IDS);
  const oldPreserved = FESTIVAL_RECIPES.filter((r) => oldSet.has(r.id));
  assert.equal(oldPreserved.length, 29);
  const newDishes = FESTIVAL_RECIPES.filter((r) => !oldSet.has(r.id));
  assert.equal(newDishes.length, 120);
  const reachableSimple = FESTIVAL_RECIPES.filter((r) => r.tier === 'simple' && r.ingredients.every((ing) => pickObtainable(ing)));
  assert.equal(reachableSimple.length, 63, `独立新档可达 simple 菜应为 63 道，实际 ${reachableSimple.length}`);
  const existing = [...RECIPES, ...DLC_CUISINE_RECIPES];
  assert.ok(existing.every((r) => !oldSet.has(r.id)));
  assert.equal(FEST_CATALOG.length, 149);
});
