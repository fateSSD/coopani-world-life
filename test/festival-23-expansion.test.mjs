import test from 'node:test';
import assert from 'node:assert/strict';
import {
  freshState,
  advance,
  applyBuySpecialty,
  evaluateRecipe,
  planRecipeIngredientConsumption,
  applyCookRecipe,
} from '../src/state.ts';
import { applyPlant, applyHarvest, SEEDS } from '../src/farm.ts';
import { ANIMALS } from '../src/ranch.ts';
import { CITY_SPECIALTIES } from '../src/town-life.ts';
import { FESTIVAL_RECIPES, FESTIVAL_RECIPES as FEST_CATALOG } from '../src/festival-recipes.ts';
import { FESTIVALS, FESTIVAL_DATES, resolveActiveFestivals } from '../src/festivals.ts';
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

// 新档（关庄园 / 无牧场 / 无证无学识无装备 / 城中村只有 1 块自留地）单地可种或兰州/通用特产铺实际可买单的原料
const SINGLE_PLOT_SEED_IDS = new Set(SEEDS.filter((s) => !s.needSpace).map((s) => s.id));
const BUYABLE_PANTRY = new Map();
for (const sp of CITY_SPECIALTIES) {
  if (!sp.pantryId || (sp.useMode !== 'pantry' && sp.useMode !== 'snack_or_pantry')) continue;
  if (sp.city !== '兰州' && sp.city !== '通用') continue;
  if (sp.pantryId === 'lz_gourd_blank' || sp.pantryId === 'bj_tuer_blank') continue;
  if (!BUYABLE_PANTRY.has(sp.pantryId)) BUYABLE_PANTRY.set(sp.pantryId, sp);
}
const OBTAINABLE_IDS = new Set([...SINGLE_PLOT_SEED_IDS, ...BUYABLE_PANTRY.keys()]);

function resetHealthy(st) {
  st.activity = null;
  st.asleepFrom = '';
  st.asleepUntil = '';
  st.conditions = [];
  st.moodlets = [];
  st.vitals = { food: 80, energy: 80, clean: 80, fun: 75, social: 75 };
}

function pickObtainable(ing) {
  return ing.anyOf.find((id) => SINGLE_PLOT_SEED_IDS.has(id) || BUYABLE_PANTRY.has(id)) ?? null;
}

function runNewGameDish(recipe, dateKey) {
  const festivalNow = new Date(`${dateKey}T12:00:00+08:00`);
  const startNow = new Date(festivalNow.getTime() - 45 * 86_400_000);
  const st = freshState(startNow);
  assert.equal(st.job.certs.length, 0, '新档无证');
  assert.equal(st.gear?.length ?? 0, 0, '新档无装备');
  assert.equal(st.farm.plots.length, 0);
  let t = startNow;

  const picks = recipe.ingredients.map((ing) => {
    const pick = pickObtainable(ing);
    assert.ok(pick, `${recipe.name} 存在新档不可得原料槽：${ing.label} (${ing.anyOf.join('/')})`);
    return { ing, pick };
  });

  // 实际买入篮：兰州/通用特产铺购买
  for (const { pick } of picks) {
    if (!BUYABLE_PANTRY.has(pick)) continue;
    resetHealthy(st);
    const sp = BUYABLE_PANTRY.get(pick);
    const buy = applyBuySpecialty(st, sp.name, '兰州', t);
    assert.equal(buy.ok, true, `新档购买 ${sp.name} 失败：${buy.reason ?? ''}`);
  }
  // 实际单地种植：播种 → 等待成熟 → 收割（同一块地顺序轮作）
  for (const { pick } of picks) {
    if (!SINGLE_PLOT_SEED_IDS.has(pick)) continue;
    resetHealthy(st);
    const plant = applyPlant(st, pick, t);
    assert.equal(plant.ok, true, `新档单地播种 ${pick} 失败：${plant.reason ?? ''}`);
    assert.equal(st.farm.plots.length, 1, '城中村单块自留地');
    const plot = st.farm.plots[0];
    t = new Date(Date.parse(plot.matureAt) + 5 * 60_000);
    advance(st, t);
    resetHealthy(st);
    const harvest = applyHarvest(st, plot.id, t);
    assert.equal(harvest.ok, true, `新档收割 ${pick} 失败：${harvest.reason ?? ''}`);
    assert.ok(harvest.totalQty >= 1);
    assert.equal(st.farm.plots.length, 0);
  }
  assert.ok(t.getTime() <= festivalNow.getTime(), `${recipe.name} 备料耗时超过 45 天前置窗口`);
  if (t.getTime() < festivalNow.getTime()) {
    resetHealthy(st);
    t = festivalNow;
    advance(st, t);
  }
  resetHealthy(st);

  assert.ok(resolveActiveFestivals(dateKey).some((h) => h.def.id === recipe.festivalIds[0] || recipe.festivalIds.includes(h.def.id)),
    `${dateKey} 应处于 ${recipe.festivalIds.join('/')} 窗口`);

  const ev = evaluateRecipe(st, recipe);
  assert.equal(ev.unlocked, true, `${recipe.name} 新档应免证解锁：${ev.lockReason}`);
  assert.equal(ev.missingLabels.length, 0, `${recipe.name} 备料后仍缺料：${ev.missingLabels.join('、')}`);
  const plan = planRecipeIngredientConsumption(st.pantry, recipe.ingredients);
  assert.equal(plan.ok, true, `${recipe.name} 整方计划失败：${plan.reason ?? ''}`);

  const cashBefore = st.money.cash;
  const res = applyCookRecipe(st, recipe.name, 'store', t, {
    customRecipes: FESTIVAL_RECIPES,
    dateKey,
    roll: 0.5,
  });
  assert.equal(res.ok, true, `${dateKey} ${recipe.name} 制作失败：${res.reason ?? ''}`);
  assert.equal(res.recipe?.id, recipe.id);
  assert.equal(st.money.cash, cashBefore - recipe.fuelCost);
  assert.ok(st.activity && Number.isFinite(Date.parse(st.activity.until)), '应进入制作读条');
  advance(st, new Date(Date.parse(st.activity.until) + 2 * 60_000));
  const cooked = st.cookedDishes.find((d) => d.recipeId === recipe.id && d.name === recipe.name);
  assert.ok(cooked && cooked.qty >= 1, `${recipe.name} 完工后未入成品菜格`);
  return cooked;
}

test('23 节庆全量覆盖：每节 ≥7 道、每节 ≥2 道新档单地/可买 simple 菜真实备料端到端跑通、冬至/元宵逐名 8 道', () => {
  assert.equal(FESTIVALS.length, 23);
  assert.equal(FESTIVAL_RECIPES.length, 149);
  const allIds = new Set(FESTIVAL_RECIPES.map((r) => r.id));
  assert.equal(allIds.size, 149);
  for (const oldId of OLD_29_IDS) assert.ok(allIds.has(oldId), `旧 29 道缺失：${oldId}`);

  // 严格可食原料白名单（35 种子 + 19 养殖可食产出 + 4 干货/调料；严禁 craft_mat）
  const edible = new Set([
    ...SEEDS.map((s) => s.id),
    ...ANIMALS.flatMap((a) => [a.cycleProductId, a.harvestProductId].filter(Boolean)),
    'chestnut', 'lily_dry', 'sweet_sauce', 'spice_pack',
  ]);
  for (const r of FESTIVAL_RECIPES) {
    for (const ing of r.ingredients) {
      for (const id of ing.anyOf) {
        assert.notEqual(id, 'lz_gourd_blank');
        assert.notEqual(id, 'bj_tuer_blank');
        assert.ok(edible.has(id), `${r.id} 使用非可食/不存在原料：${id}`);
      }
    }
    if (r.tier === 'simple') {
      assert.equal(r.needEquip, undefined, `simple 菜不应要求装备：${r.id}`);
      assert.equal(r.knowledgeReq, undefined, `simple 菜不应要求学识：${r.id}`);
    }
  }

  // 冬至/元宵逐名硬断言
  assert.deepEqual(
    FESTIVAL_RECIPES.filter((r) => r.festivalIds?.includes('winter_solstice')).map((r) => r.name),
    ['冬至当归萝卜暖羊汤', '冬至三鲜白菜猪肉饺', '冬至羊肉胡萝卜暖饺', '冬至红糖酒酿糯米圆', '冬至板栗香菇糯米饭', '冬至白菜豆腐羊肉暖锅', '冬至赤豆甜粥', '冬至姜枣桂花暖饮'],
  );
  assert.deepEqual(
    FESTIVAL_RECIPES.filter((r) => r.festivalIds?.includes('lantern')).map((r) => r.name),
    ['桂花酒酿黑芝麻汤圆', '滚雪球五仁甜元宵', '红糖豆沙软糯元宵', '江南鲜肉汤圆', '金酥脆皮炸元宵', '金桔桂花酒酿小圆子', '花灯鸡丝彩蔬什锦羹', '元宵蜜枣八宝甜汤'],
  );

  const summary = [];
  for (const f of FESTIVALS) {
    const dateKey = FESTIVAL_DATES[f.id]?.[2027];
    assert.ok(dateKey, `${f.id} 缺少 2027 历法日期`);
    const dishes = FESTIVAL_RECIPES.filter((r) => r.festivalIds?.includes(f.id));
    assert.ok(dishes.length >= 7, `${f.id} 节庆菜不足 7 道：${dishes.length}`);
    const simple = dishes.filter((r) => r.tier === 'simple');
    const reachable = simple.filter((r) => r.ingredients.every((ing) => pickObtainable(ing)));
    assert.ok(reachable.length >= 2, `${f.id} 新档可达 simple 菜不足 2 道：${reachable.map((r) => r.name).join('、')}`);
    // 每节至少 2 道实际端到端跑通（按 id 确定性取前 2 道）
    const picked = [...reachable].sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, 2);
    for (const r of picked) runNewGameDish(r, dateKey);
    summary.push({ festival: f.id, total: dishes.length, simple: simple.length, reachable: reachable.length, e2e: picked.map((r) => r.name) });
  }
  assert.equal(summary.length, 23);
  assert.ok(summary.every((x) => x.reachable >= 2 && x.e2e.length === 2));
});

test('新档可达 simple 菜统计与旧 29 道保留汇总（可回归快照）', () => {
  const oldSet = new Set(OLD_29_IDS);
  const oldPreserved = FESTIVAL_RECIPES.filter((r) => oldSet.has(r.id));
  assert.equal(oldPreserved.length, 29);
  const newDishes = FESTIVAL_RECIPES.filter((r) => !oldSet.has(r.id));
  assert.equal(newDishes.length, 120);
  const reachableSimple = FESTIVAL_RECIPES.filter((r) => r.tier === 'simple' && r.ingredients.every((ing) => pickObtainable(ing)));
  assert.ok(reachableSimple.length >= 46, `新档可达 simple 菜应覆盖 23 节 * 2，实际 ${reachableSimple.length}`);
  // 旧 29 道与新 120 道互不替代，且旧菜谱 ID/正名均已保留在官方全量目录解析中
  const existing = [...RECIPES, ...DLC_CUISINE_RECIPES];
  assert.ok(existing.every((r) => !oldSet.has(r.id)));
  assert.equal(FEST_CATALOG.length, 149);
});
