import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  RECIPES,
  resolveRecipeInCatalog,
  formatAmbiguousRecipeReason,
  buildFullOfficialDishCatalog,
  findRecipe,
  findExactRecipe,
  applyCookRecipe,
  applyEatCookedDish,
  evaluateRecipe,
  planRecipeIngredientConsumption,
  freshState,
} from '../src/state.ts';
import { RECIPE_LEGACY_ALIASES } from '../src/recipes.ts';
import { DLC_CUISINE_RECIPES } from '../src/cuisines.ts';
import { FESTIVAL_RECIPES } from '../src/festival-recipes.ts';
import { SEEDS } from '../src/farm.ts';
import { ANIMALS } from '../src/ranch.ts';

const LOADER_URL = 'file:///E:/Coopanion/resources/app/node_modules/tsx/dist/loader.mjs';
const REPO_ROOT = new URL('..', import.meta.url);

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

function makePantry(ids) {
  return ids.map((itemId, i) => ({
    id: `p-${i}-${itemId}`,
    itemId,
    name: itemId,
    qty: 5,
    unitCost: 4,
    origin: 'farm',
    quality: 'common',
    qualityLabel: '普通',
  }));
}

function snapshotForZeroDiff(st) {
  return JSON.stringify({
    pantry: st.pantry,
    cash: st.money.cash,
    ownCash: st.money.ownCash,
    vitals: st.vitals,
    activity: st.activity ?? null,
    cookedDishes: st.cookedDishes ?? [],
    moodlets: st.moodlets ?? [],
    festivalState: st.festivalState ?? null,
  });
}

function makeSynthetic(name, overrides = {}) {
  return {
    id: overrides.id ?? `syn_${name}`,
    name,
    aliases: [],
    tier: 'simple',
    minutes: 20,
    fuelCost: 1,
    foodGain: 20,
    funGain: 5,
    suggestedPrice: 15,
    ingredients: [{ label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 }],
    moodText: '热腾腾端上桌',
    note: '测试菜谱',
    ...overrides,
  };
}

function makePersonal(idSuffix, name, overrides = {}) {
  const nsId = `mod:personal_notebook:${idSuffix}`;
  return makeSynthetic(name, { id: nsId, nsId, modId: 'personal_notebook', ...overrides });
}

test('① 5 层解析：显式 id（opts.recipeId / id: 前缀 / 精确查 r.id）优先，规范全名、旧名别名、唯一模糊、未命中', () => {
  const catalog = buildFullOfficialDishCatalog();
  assert.equal(catalog.length, 45 + 33 + 149);

  // 0a. 独立 opts.recipeId 最高优先级，即使 query 是别的菜名也按 id 命中
  const byOpt = resolveRecipeInCatalog('清蒸芦花肥鳜鱼', catalog, { recipeId: 'fest_laba_porridge' });
  assert.equal(byOpt.status, 'matched');
  assert.equal(byOpt.layer, 'explicit_id');
  assert.equal(byOpt.recipe.id, 'fest_laba_porridge');
  // opts.recipeId 不存在时直接 not_found，不降级去匹配 query
  const badOpt = resolveRecipeInCatalog('八宝暖心腊八粥', catalog, { recipeId: 'no_such_recipe_id' });
  assert.equal(badOpt.status, 'not_found');
  // opts.recipeId 也兼容 id: 前缀
  const optPref = resolveRecipeInCatalog('', catalog, { recipeId: 'id:fest_laba_porridge' });
  assert.equal(optPref.status, 'matched');
  assert.equal(optPref.recipe.id, 'fest_laba_porridge');

  // 0b. id:<exactId> 显式前缀；未命中不降级
  const idPref = resolveRecipeInCatalog('id:fest_laba_porridge', catalog);
  assert.equal(idPref.status, 'matched');
  assert.equal(idPref.layer, 'explicit_id');
  assert.equal(idPref.recipe.id, 'fest_laba_porridge');
  const badPrefix = resolveRecipeInCatalog('id:八宝暖心腊八粥', catalog);
  assert.equal(badPrefix.status, 'not_found');

  // 0c. 精确命中 r.id（含大小写）
  const idExact = resolveRecipeInCatalog('FEST_LABA_PORRIDGE', catalog);
  assert.equal(idExact.status, 'matched');
  assert.equal(idExact.layer, 'explicit_id');
  assert.equal(idExact.recipe.id, 'fest_laba_porridge');

  // 1. 规范全名（trim + 去空白 + 小写）
  const spaced = resolveRecipeInCatalog('  八宝暖心 \t 腊八粥  ', catalog);
  assert.equal(spaced.status, 'matched');
  assert.equal(spaced.layer, 'exact_name');
  assert.equal(spaced.recipe.id, 'fest_laba_porridge');
  const caseCatalog = [makeSynthetic('Test Soup')];
  const caseHit = resolveRecipeInCatalog('  TEST   soup ', caseCatalog);
  assert.equal(caseHit.status, 'matched');
  assert.equal(caseHit.layer, 'exact_name');

  // 2. 唯一精确旧名 / 精确别名
  const legacy = resolveRecipeInCatalog('清蒸芦花肥鳜鱼', catalog);
  assert.equal(legacy.status, 'matched');
  assert.equal(legacy.layer, 'exact_alias');
  assert.equal(legacy.recipe.id, RECIPE_LEGACY_ALIASES['清蒸芦花肥鳜鱼']);
  const alias = resolveRecipeInCatalog('腊八粥', catalog);
  assert.equal(alias.status, 'matched');
  assert.equal(alias.layer, 'exact_alias');
  assert.equal(alias.recipe.id, 'fest_laba_porridge');

  // 3. 唯一模糊包含 vs 多命中模糊 ambiguous
  const synA = makeSynthetic('独门香酥饼', { id: 'syn_a' });
  const synB = makeSynthetic('另一道清汤', { id: 'syn_b' });
  const fuzzy = resolveRecipeInCatalog('香酥', [synA, synB]);
  assert.equal(fuzzy.status, 'matched');
  assert.equal(fuzzy.layer, 'fuzzy');
  assert.equal(fuzzy.recipe.id, 'syn_a');
  const beef = makeSynthetic('红烧牛肉面', { id: 'beef_noodle' });
  const lamb = makeSynthetic('红烧羊肉面', { id: 'lamb_noodle' });
  const fuzzyAmb = resolveRecipeInCatalog('红烧', [beef, lamb]);
  assert.equal(fuzzyAmb.status, 'ambiguous');
  assert.equal(fuzzyAmb.layer, 'fuzzy');
  assert.equal(fuzzyAmb.candidates.length, 2);
  assert.deepEqual(new Set(fuzzyAmb.candidates.map((c) => c.id)), new Set(['beef_noodle', 'lamb_noodle']));

  // 4. 未命中
  assert.equal(resolveRecipeInCatalog('完全不存在的菜_XYZ', catalog).status, 'not_found');
  assert.equal(resolveRecipeInCatalog('   ', catalog).status, 'not_found');

  // findExactRecipe / findRecipe 兼容口径
  assert.equal(findExactRecipe('八宝暖心腊八粥', catalog)?.id, 'fest_laba_porridge');
  assert.equal(findExactRecipe('香酥', [synA, synB]), null);
  assert.equal(findRecipe('香酥', [synA, synB])?.id, 'syn_a');
  assert.equal(findRecipe('红烧', [beef, lamb]), null);
});

test('② 同名多 recipeId（官方节庆菜 + 个人自创菜）返回 ambiguous 列来源与精确 id，零扣料零扣钱零耗体力，id 重选必唯一命中', () => {
  const official = FESTIVAL_RECIPES.find((r) => r.name === '冬至赤豆甜粥');
  assert.ok(official);
  const personal = makePersonal('same_name_porridge', '冬至赤豆甜粥', { minutes: 7 });
  const catalog = buildFullOfficialDishCatalog([personal]);

  const amb = resolveRecipeInCatalog('冬至赤豆甜粥', catalog);
  assert.equal(amb.status, 'ambiguous');
  assert.equal(amb.layer, 'exact_name');
  assert.equal(amb.candidates.length, 2);
  const officialCand = amb.candidates.find((c) => c.id === official.id);
  const personalCand = amb.candidates.find((c) => c.id === personal.nsId);
  assert.ok(officialCand && personalCand);
  assert.match(officialCand.sourceLabel, /官方节庆菜/);
  assert.match(personalCand.sourceLabel, /个人笔记本/);
  const reason = formatAmbiguousRecipeReason(amb);
  assert.match(reason, /未扣料未扣钱未耗体力/);
  assert.ok(reason.includes(`id:${official.id}`) && reason.includes(`id:${personal.nsId}`));

  const now = new Date('2027-12-22T12:00:00+08:00');
  const st = freshState(now);
  st.money.cash = 500;
  st.money.ownCash = 500;
  st.vitals.energy = 80;
  st.pantry = makePantry([
    ...official.ingredients.map((i) => i.anyOf[0]),
    'scallion',
  ]);
  const before = snapshotForZeroDiff(st);
  const rejected = applyCookRecipe(st, '冬至赤豆甜粥', 'eat', now, { customRecipes: catalog, dateKey: '2027-12-22' });
  assert.equal(rejected.ok, false);
  assert.match(rejected.reason ?? '', /匹配到多道菜谱/);
  assert.match(rejected.reason ?? '', /未扣料未扣钱未耗体力/);
  assert.equal(snapshotForZeroDiff(st), before, 'ambiguous 拒绝后料/钱/体力/活动/成品格必须 0 变化');

  // 按候选 exact id 或独立 recipeId 重选必唯一命中，并贯穿制作（用被选中的 recipe 的 minutes）
  const pickPersonal = resolveRecipeInCatalog(`id:${personal.nsId}`, catalog);
  assert.equal(pickPersonal.status, 'matched');
  assert.equal(pickPersonal.recipe.id, personal.nsId);
  const pickOfficialByOpt = resolveRecipeInCatalog('', catalog, { recipeId: official.id });
  assert.equal(pickOfficialByOpt.status, 'matched');
  assert.equal(pickOfficialByOpt.recipe.id, official.id);

  const stPersonal = freshState(now);
  stPersonal.money.cash = 500;
  stPersonal.money.ownCash = 500;
  stPersonal.vitals.energy = 80;
  stPersonal.pantry = makePantry(['scallion']);
  const rPersonal = applyCookRecipe(stPersonal, `id:${personal.nsId}`, 'store', now, { customRecipes: catalog, dateKey: '2027-12-22' });
  assert.equal(rPersonal.ok, true, rPersonal.reason);
  assert.equal(rPersonal.recipe?.id, personal.nsId);
  assert.equal(rPersonal.minutes, 7, '执行必须采用解析一次后确定的个人菜谱 minutes');

  const stOfficial = freshState(now);
  stOfficial.money.cash = 500;
  stOfficial.money.ownCash = 500;
  stOfficial.vitals.energy = 80;
  stOfficial.pantry = makePantry(official.ingredients.map((i) => i.anyOf[0]));
  const rOfficial = applyCookRecipe(stOfficial, '随便任意菜名', 'store', now, {
    customRecipes: catalog,
    dateKey: '2027-12-22',
    recipeId: official.id,
  });
  assert.equal(rOfficial.ok, true, rOfficial.reason);
  assert.equal(rOfficial.recipe?.id, official.id);

  // 精确别名/模糊多命中同样零消耗
  const dupA = makePersonal('dup_a', '甲菜', { aliases: ['共享别名'] });
  const dupB = makePersonal('dup_b', '乙菜', { aliases: ['共享别名'] });
  const dupCat = buildFullOfficialDishCatalog([dupA, dupB]);
  const aliasAmb = resolveRecipeInCatalog('共享别名', dupCat);
  assert.equal(aliasAmb.status, 'ambiguous');
  assert.equal(aliasAmb.layer, 'exact_alias');
  const stAlias = freshState(now);
  stAlias.money.cash = 400;
  stAlias.money.ownCash = 400;
  stAlias.pantry = makePantry(['scallion']);
  const snapshotAlias = snapshotForZeroDiff(stAlias);
  const rAlias = applyCookRecipe(stAlias, '共享别名', 'eat', now, { customRecipes: dupCat });
  assert.equal(rAlias.ok, false);
  assert.match(rAlias.reason ?? '', /匹配到多道菜谱/);
  assert.equal(snapshotForZeroDiff(stAlias), snapshotAlias);
});

test('③ 显式 ID 优先：个人菜以另一配方 id/nsId 为菜名也不截胡、不制造假歧义（正反序均唯一命中）', () => {
  const official = FESTIVAL_RECIPES.find((r) => r.id === 'fest_laba_porridge');
  assert.ok(official);
  // 个人菜把菜名起成官方菜谱 id
  const evilName = makePersonal('evil_named_as_id', official.id, { ingredients: [{ label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 }] });
  for (const ordered of [[evilName, ...buildFullOfficialDishCatalog()], [...buildFullOfficialDishCatalog(), evilName]]) {
    const res = resolveRecipeInCatalog(official.id, ordered);
    assert.equal(res.status, 'matched');
    assert.equal(res.layer, 'explicit_id');
    assert.equal(res.recipe.id, official.id);
    const pref = resolveRecipeInCatalog(`id:${official.id}`, ordered);
    assert.equal(pref.status, 'matched');
    assert.equal(pref.recipe.id, official.id);
    // 个人菜仍可用自己的 nsId / 独立 recipeId 精确选中
    const pByOpt = resolveRecipeInCatalog('', ordered, { recipeId: evilName.nsId });
    assert.equal(pByOpt.status, 'matched');
    assert.equal(pByOpt.recipe.id, evilName.nsId);
    const pByPref = resolveRecipeInCatalog(`id:${evilName.nsId}`, ordered);
    assert.equal(pByPref.status, 'matched');
    assert.equal(pByPref.recipe.id, evilName.nsId);
  }

  // 个人菜 B 以个人菜 A 的 nsId 为菜名：查询该 nsId 命中 A（不被 B 的菜名截胡）
  const a = makePersonal('nsid_target_a', '桂花蜜糕');
  const b = makePersonal('named_as_a_nsid', a.nsId);
  for (const ordered of [[a, b], [b, a]]) {
    const res = resolveRecipeInCatalog(a.nsId, ordered);
    assert.equal(res.status, 'matched');
    assert.equal(res.layer, 'explicit_id');
    assert.equal(res.recipe.id, a.nsId);
    const bHit = resolveRecipeInCatalog('', ordered, { recipeId: b.nsId });
    assert.equal(bHit.status, 'matched');
    assert.equal(bHit.recipe.id, b.nsId);
  }
});

test('③b 格式明确的 mod: 命名空间配方 ID 未命中禁止模糊降级/别名误配（停用 dbcoff 包回归）', () => {
  const now = new Date('2027-07-11T12:00:00+08:00');
  // 个人笔记本 p1 含本地别名 p1；停用包 dbcoff:p1 不在目录中，传 mod:dbcoff:p1 绝不能因包含 p1 误做个人菜
  const personal = makePersonal('p1', '冬至赤豆甜粥', { aliases: ['p1'] });
  const catalog = buildFullOfficialDishCatalog([personal]);
  assert.equal(resolveRecipeInCatalog('p1', catalog).recipe?.id, personal.nsId, '本地别名 p1 仍应精确命中自身');
  for (const q of ['mod:dbcoff:p1', 'id:mod:dbcoff:p1']) {
    const res = resolveRecipeInCatalog(q, catalog);
    assert.equal(res.status, 'not_found', `${q} 必须拒绝，不得模糊降级命中个人菜`);
    const st = freshState(now);
    st.money.cash = 500;
    st.money.ownCash = 500;
    st.vitals.energy = 80;
    st.pantry = makePantry(['scallion']);
    const before = snapshotForZeroDiff(st);
    const r = applyCookRecipe(st, q, 'store', now, { customRecipes: catalog });
    assert.equal(r.ok, false, `${q} 制作必须拒绝`);
    assert.match(r.reason ?? '', /没找到叫/);
    assert.equal(snapshotForZeroDiff(st), before, `${q} 拒绝后葱/钱/体力/活动/成品格零变化`);
  }
  const own = resolveRecipeInCatalog(`id:${personal.nsId}`, catalog);
  assert.equal(own.status, 'matched');
  assert.equal(own.recipe.id, personal.nsId);
});

test('③c 多同名候选拒绝信息不截断：10 个同名候选全部列出精确 id（不遗漏工坊/个人）', () => {
  const official = FESTIVAL_RECIPES.find((r) => r.name === '冬至赤豆甜粥');
  assert.ok(official);
  const extras = [
    makePersonal('same10_self', '冬至赤豆甜粥'),
    ...Array.from({ length: 8 }, (_, i) => makePersonal(`same10_ws_${i}`, '冬至赤豆甜粥')),
  ];
  const catalog = buildFullOfficialDishCatalog(extras);
  const res = resolveRecipeInCatalog('冬至赤豆甜粥', catalog);
  assert.equal(res.status, 'ambiguous');
  assert.equal(res.candidates.length, 10);
  const reason = formatAmbiguousRecipeReason(res);
  assert.equal(reason.length > 0, true);
  for (const c of res.candidates) {
    assert.ok(reason.includes(`id:${c.id}`), `候选 ${c.id} 的精确 id 不得被截断`);
    assert.ok(reason.includes(c.sourceLabel));
  }
});

test('④ 旧 107 正名 + 270 唯一旧别名全量往返、4 正名 + 5 别名旧撞车修复、149 道新菜逐项往返、旧键零抢占', () => {
  const oldFest = FESTIVAL_RECIPES.filter((r) => OLD_29_IDS.includes(r.id));
  const oldAll = [...RECIPES, ...DLC_CUISINE_RECIPES, ...oldFest];
  assert.equal(oldAll.length, 107);
  const oldAliases = new Map();
  for (const r of oldAll) {
    for (const a of r.aliases ?? []) {
      assert.equal(oldAliases.has(a), false, `旧别名应唯一：${a}`);
      oldAliases.set(a, r.id);
    }
  }
  assert.equal(oldAliases.size, 270);

  const catalog = buildFullOfficialDishCatalog();
  for (const r of oldAll) {
    const res = resolveRecipeInCatalog(r.name, catalog);
    assert.equal(res.status, 'matched', `旧正名未能命中：${r.name}`);
    assert.equal(res.recipe.id, r.id, `旧正名命中错菜：${r.name} -> ${res.recipe.id}`);
  }
  for (const [alias, ownerId] of oldAliases) {
    const res = resolveRecipeInCatalog(alias, catalog);
    assert.equal(res.status, 'matched', `旧别名未能命中：${alias}`);
    assert.equal(res.recipe.id, ownerId, `旧别名命中错菜：${alias} -> ${res.recipe.id} (期望 ${ownerId})`);
  }

  // 旧单趟截胡的 4 正名 + 5 别名必须精确落到正确菜谱
  for (const [q, expectedId, expectedLayer] of [
    ['牛奶鸡蛋醪糟', 'lz_milk_egg_laozao', 'exact_name'],
    ['奶白嫩鲫鱼豆腐汤', 'crucian_tofu_soup', 'exact_name'],
    ['咸蛋黄流沙拌面', 'duck_egg_gold_noodle', 'exact_name'],
    ['法式丝绒南瓜浓汤', 'cui_fr_pumpkin_veloute', 'exact_name'],
    ['鲫鱼汤', 'crucian_tofu_soup', 'exact_alias'],
    ['嫩鲫鱼豆腐汤', 'crucian_tofu_soup', 'exact_alias'],
    ['蛋黄拌面', 'duck_egg_gold_noodle', 'exact_alias'],
    ['奶油南瓜浓汤', 'cui_fr_pumpkin_veloute', 'exact_alias'],
    ['法式香煎鸭胸', 'cui_fr_fig_duck', 'exact_alias'],
    ['清蒸芦花肥鳜鱼', 'steamed_mandarin_fish', 'exact_alias'],
  ]) {
    const res = resolveRecipeInCatalog(q, catalog);
    assert.equal(res.status, 'matched', `旧撞车查询未命中：${q}`);
    assert.equal(res.recipe.id, expectedId, `旧撞车查询命中错菜：${q} -> ${res.recipe.id}`);
    assert.equal(res.layer, expectedLayer, `${q} 层优先级不符`);
  }

  // 149 道节庆菜全部 id/正名/别名 + 大小写空白变体往返
  const normKey = (s) => String(s || '').trim().replace(/\s+/g, '').toLowerCase();
  const oldKeys = new Map();
  for (const r of oldAll) for (const k of [r.id, r.name, ...(r.aliases ?? [])]) oldKeys.set(normKey(k), r.id);
  for (const k of Object.keys(RECIPE_LEGACY_ALIASES)) oldKeys.set(normKey(k), 'legacy');
  for (const r of FESTIVAL_RECIPES) {
    for (const q of [r.id, r.id.toUpperCase(), `id:${r.id}`, r.name, ` ${r.name} `]) {
      const res = resolveRecipeInCatalog(q, catalog);
      assert.equal(res.status, 'matched', `节庆菜查询未命中：${q}`);
      assert.equal(res.recipe.id, r.id, `节庆菜查询命中错菜：${q} -> ${res.recipe.id}`);
    }
    for (const a of r.aliases ?? []) {
      const res = resolveRecipeInCatalog(a, catalog);
      assert.equal(res.status, 'matched', `节庆菜别名未命中：${r.id} / ${a}`);
      assert.equal(res.recipe.id, r.id, `节庆菜别名命中错菜：${a}`);
    }
  }
  const oldIdSet = new Set(OLD_29_IDS);
  for (const r of FESTIVAL_RECIPES.filter((x) => !oldIdSet.has(x.id))) {
    assert.equal(oldKeys.has(normKey(r.name)), false, `新菜名抢旧查询键：${r.name}`);
    for (const a of r.aliases ?? []) {
      assert.equal(oldKeys.has(normKey(a)), false, `新别名抢旧查询键：${r.id}/${a}`);
    }
  }
  // 全目录 name/alias 规范化后无重名
  const seen = new Map();
  for (const r of FESTIVAL_RECIPES) {
    for (const [kind, k] of [['name', r.name], ...(r.aliases ?? []).map((a) => ['alias', a])]) {
      const nk = normKey(k);
      assert.equal(seen.has(nk), false, `节庆菜规范名/别名重复：${kind} ${k} (${r.id} vs ${seen.get(nk)})`);
      seen.set(nk, `${r.id}:${kind}`);
    }
  }
});

test('⑤ 禁用 DLC 与节外窗口只限制作：拒绝零变更；成品菜（含新节庆菜与旧名鳜鱼）跨窗热吃照常', () => {
  const catalog = buildFullOfficialDishCatalog();
  const now = new Date('2027-06-01T12:00:00+08:00');

  // 禁用 DLC（freshState 无 dlcEstate）：菜系菜在评估/制作都被拒且零变更
  const dlcSimple = DLC_CUISINE_RECIPES.find((r) => r.tier === 'simple');
  assert.ok(dlcSimple);
  const stDlc = freshState(now);
  stDlc.money.cash = 500;
  stDlc.money.ownCash = 500;
  stDlc.vitals.energy = 80;
  stDlc.pantry = makePantry(['scallion', ...dlcSimple.ingredients.map((i) => i.anyOf[0])]);
  const evDlc = evaluateRecipe(stDlc, dlcSimple);
  assert.equal(evDlc.unlocked, false);
  assert.match(evDlc.lockReason, /一期庄园扩展/);
  const snapDlc = snapshotForZeroDiff(stDlc);
  const rDlc = applyCookRecipe(stDlc, dlcSimple.name, 'store', now, { customRecipes: catalog, dateKey: '2027-06-01' });
  assert.equal(rDlc.ok, false);
  assert.match(rDlc.reason ?? '', /一期庄园扩展/);
  assert.equal(snapshotForZeroDiff(stDlc), snapDlc);

  // 节外窗口制作拒绝：冬至菜在 6 月拒绝且零变更
  const winter = FESTIVAL_RECIPES.find((r) => r.name === '冬至赤豆甜粥');
  assert.ok(winter);
  const stOut = freshState(now);
  stOut.money.cash = 500;
  stOut.money.ownCash = 500;
  stOut.vitals.energy = 80;
  stOut.pantry = makePantry(winter.ingredients.map((i) => i.anyOf[0]));
  const evOut = evaluateRecipe(stOut, winter);
  assert.equal(evOut.unlocked, true);
  assert.equal(evOut.missingLabels.length, 0);
  const planOut = planRecipeIngredientConsumption(stOut.pantry, winter.ingredients);
  assert.equal(planOut.ok, true);
  const snapOut = snapshotForZeroDiff(stOut);
  const rOut = applyCookRecipe(stOut, winter.name, 'eat', now, { customRecipes: catalog, dateKey: '2027-06-01' });
  assert.equal(rOut.ok, false);
  assert.match(rOut.reason ?? '', /节庆限定菜，仅在 12-21～12-23 开放烹饪/);
  assert.equal(snapshotForZeroDiff(stOut), snapOut);

  // 成品热吃不受节外窗口影响：新节庆菜在非窗口期照样能热吃
  const stEat = freshState(now);
  stEat.vitals.food = 40;
  stEat.vitals.energy = 80;
  stEat.vitals.fun = 50;
  stEat.cookedDishes = [{
    id: 'dish-winter-1',
    recipeId: winter.id,
    name: winter.name,
    qty: 1,
    unitCost: 12,
    foodGain: 44,
    funGain: 14,
    tier: winter.tier,
    quality: 'common',
    qualityLabel: '普通',
    cookedAt: '2027-12-22T12:00:00.000Z',
  }];
  const rEat = applyEatCookedDish(stEat, winter.name, now, { dateKey: '2027-06-01' });
  assert.equal(rEat.ok, true, rEat.reason);
  assert.ok(String(rEat.dishName ?? '').includes(winter.name));

  // 旧名鳜鱼双向热吃：老档存旧名 / 新档存新名都能互查热吃
  const stLegacyName = freshState(now);
  stLegacyName.vitals.food = 40;
  stLegacyName.vitals.energy = 80;
  stLegacyName.cookedDishes = [{
    id: 'dish-fish-old',
    recipeId: 'steamed_mandarin_fish',
    name: '清蒸芦花肥鳜鱼',
    qty: 1,
    unitCost: 40,
    foodGain: 50,
    funGain: 15,
    tier: 'chef',
    quality: 'common',
    qualityLabel: '普通',
    cookedAt: '2027-01-01T12:00:00.000Z',
  }];
  const rLegacyEat = applyEatCookedDish(stLegacyName, '清蒸鲜肥鳜鱼', now, { dateKey: '2027-06-01' });
  assert.equal(rLegacyEat.ok, true, rLegacyEat.reason);

  const stNewName = freshState(now);
  stNewName.vitals.food = 40;
  stNewName.vitals.energy = 80;
  stNewName.cookedDishes = [{
    id: 'dish-fish-new',
    recipeId: 'steamed_mandarin_fish',
    name: '清蒸鲜肥鳜鱼',
    qty: 1,
    unitCost: 40,
    foodGain: 50,
    funGain: 15,
    tier: 'chef',
    quality: 'common',
    qualityLabel: '普通',
    cookedAt: '2027-01-01T12:00:00.000Z',
  }];
  const rNewEat = applyEatCookedDish(stNewName, '清蒸芦花肥鳜鱼', now, { dateKey: '2027-06-01' });
  assert.equal(rNewEat.ok, true, rNewEat.reason);
});

test('⑥ 双向模块加载顺序（recipes ↔ festival-recipes ↔ state）均无循环导入初始化问题', () => {
  const scripts = [
    "const r = await import('./src/recipes.ts'); const c = r.buildFullOfficialDishCatalog(); if (c.length !== 227) throw new Error('len '+c.length); if (r.resolveRecipeInCatalog('冬至赤豆甜粥', c).status !== 'matched') throw new Error('resolve'); console.log('OK_RECIPES_FIRST');",
    "const f = await import('./src/festival-recipes.ts'); const r = await import('./src/recipes.ts'); const c = r.buildFullOfficialDishCatalog(); if (f.FESTIVAL_RECIPES.length !== 149 || c.length !== 227) throw new Error('len'); if (r.resolveRecipeInCatalog('清蒸芦花肥鳜鱼', c).recipe?.id !== 'steamed_mandarin_fish') throw new Error('resolve'); console.log('OK_FESTIVAL_FIRST');",
    "const s = await import('./src/state.ts'); const c = s.buildFullOfficialDishCatalog(); if (c.length !== 227) throw new Error('len'); if (s.resolveRecipeInCatalog('八宝暖心腊八粥', c).status !== 'matched') throw new Error('resolve'); console.log('OK_STATE_FIRST');",
  ];
  for (const code of scripts) {
    const out = execFileSync(process.execPath, ['--import', LOADER_URL, '--input-type=module', '-e', code], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    assert.match(out, /^OK_/m);
  }
});
