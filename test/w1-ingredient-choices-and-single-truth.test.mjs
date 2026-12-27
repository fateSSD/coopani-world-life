import test from 'node:test';
import assert from 'node:assert/strict';
import { freshState } from '../src/state.ts';
import {
  evaluateRecipe, evaluateWorkbenchRecipe, applyCookRecipe, applyWorkbenchCraft,
} from '../src/recipes.ts';
import {
  validateRawIngredientChoices, planRecipeIngredientConsumption, describePlannedSlotPick,
} from '../src/farm.ts';

const NOW = new Date('2026-12-27T12:00:00+08:00');
const mkState = () => freshState(NOW);
const pantry = (itemId, qty, extra = {}) => ({
  id: `p-${itemId}-${Math.random().toString(36).slice(2, 7)}`,
  itemId, name: extra.name ?? itemId, qty, kind: 'veg', freshVeg: true,
  origin: 'home-grown', unitCost: 3, acquiredAt: '2026-12-27T01:00:00Z', ...extra,
});

test('需求2：原始选料对象先验——否定词/空值/冲突/未消费键/非对象一律零耗拒收', () => {
  const bads = [
    ['数组', ['spinach']],
    ['字符串', 'spinach'],
    ['空值', { 主料: '' }],
    ['非字符串', { 主料: 123 }],
    ['否定中文', { 主料: '不要菠菜' }],
    ['否定英文', { 主料: 'not spinach' }],
    ['排除词', { 主料: '排除萝卜' }],
  ];
  for (const [label, raw] of bads) {
    const v = validateRawIngredientChoices(raw);
    assert.equal(v.ok, false, `${label} 必须拒收`);
  }
  const whitespaceConflict = validateRawIngredientChoices({ ' 主料 ': 'spinach', 主料: 'radish' });
  assert.equal(whitespaceConflict.ok, false, '去空白后冲突键必须拒收');
  const pantryItems = [pantry('spinach', 2)];
  const recipe = [{ label: '主料', anyOf: ['spinach', 'radish'], qty: 1 }];
  for (const [label, raw] of bads) {
    const plan = planRecipeIngredientConsumption(pantryItems, recipe, raw);
    assert.equal(plan.ok, false, `${label} 整方计划必须零扣拒收`);
  }
  const unconsumed = planRecipeIngredientConsumption(pantryItems, recipe, { 主料: 'spinach', 不存在: 'radish' });
  assert.equal(unconsumed.ok, false, '未消费键必须拒收');
  assert.match(unconsumed.reason, /未匹配|未消费/);
  // 兼容：{ sweet_potato: 'spinach' } 仍只由叠槽消费，单槽跳过
  const sp = [pantry('sweet_potato', 1), pantry('spinach', 1)];
  const okPlan = planRecipeIngredientConsumption(sp, [
    { label: '单槽', anyOf: ['sweet_potato'], qty: 1 },
    { label: '叠槽', anyOf: ['sweet_potato', 'spinach'], qty: 1 },
  ], { sweet_potato: 'spinach' });
  assert.equal(okPlan.ok, true, okPlan.reason);
  assert.equal(okPlan.slots[0].takes[0].pantryIndex, 0);
  assert.equal(okPlan.slots[1].takes[0].pantryIndex, 1);
});

test('需求2：(itemId, originGroup) 分组聚合排序 + 无级/普通精确区分', () => {
  // 臻品自产蚕茧×5 vs 无级外购素坯×1：自产 home 组优先，绝不默认烧外购素坯
  const p1 = [
    pantry('silk_cocoon', 5, { origin: 'ranch', quality: 'exquisite', qualityLabel: '臻品', name: '羽化空蚕茧' }),
    pantry('bj_tuer_blank', 1, { origin: 'town-buy', name: '素坯兔儿爷' }),
  ];
  const plan1 = planRecipeIngredientConsumption(p1, [
    { label: '蚕茧或素坯', anyOf: ['silk_cocoon', 'lz_gourd_blank', 'bj_tuer_blank'], qty: 1 },
  ]);
  assert.equal(plan1.ok, true, plan1.reason);
  assert.equal(p1[plan1.slots[0].takes[0].pantryIndex].itemId, 'silk_cocoon', '应优先取自产组');
  assert.equal(describePlannedSlotPick(p1, plan1.slots[0].takes)[0].qualityLabel, '臻品');

  // 同 itemId 跨来源分组：home 余量 1、buy 余量 10；同 home 组内羊毛余量 2 > 蚕茧 1 → 取羊毛不烧外购蚕茧
  const p2 = [
    pantry('silk_cocoon', 1, { origin: 'ranch', quality: 'exquisite', name: '羽化空蚕茧' }),
    pantry('silk_cocoon', 10, { origin: 'town-buy', quality: 'common', qualityLabel: '普通', name: '羽化空蚕茧' }),
    pantry('wool', 2, { origin: 'ranch', name: '细羊毛' }),
  ];
  const plan2 = planRecipeIngredientConsumption(p2, [
    { label: '纤维', anyOf: ['silk_cocoon', 'wool'], qty: 1 },
  ]);
  assert.equal(plan2.ok, true, plan2.reason);
  assert.equal(p2[plan2.slots[0].takes[0].pantryIndex].itemId, 'wool', '同来源组内余量降序避免借自产优先烧外购');

  // 显式无级 vs 显式普通精确匹配
  const p3 = [
    pantry('egg', 1, { origin: 'ranch', name: '鲜鸡蛋' }),
    pantry('egg', 1, { origin: 'ranch', quality: 'common', qualityLabel: '普通', name: '鲜鸡蛋' }),
  ];
  const ungraded = planRecipeIngredientConsumption(p3, [{ label: '蛋', anyOf: ['egg'], qty: 1 }], { 蛋: '无级' });
  assert.equal(ungraded.ok, true, ungraded.reason);
  assert.equal(p3[ungraded.slots[0].takes[0].pantryIndex].quality, undefined);
  const common = planRecipeIngredientConsumption(p3, [{ label: '蛋', anyOf: ['egg'], qty: 1 }], { 蛋: '普通' });
  assert.equal(common.ok, true, common.reason);
  assert.equal(p3[common.slots[0].takes[0].pantryIndex].quality, 'common');
});

test('需求2：整方计划单一真值——canCook/canCraft/defaultPick/实际扣料一致，失败零扣', () => {
  const recipe = {
    id: 'test_overlap_truth', name: '整方单一真值试菜', aliases: [], tier: 'simple',
    minutes: 5, fuelCost: 1, foodGain: 10, funGain: 2, suggestedPrice: 10,
    ingredients: [
      { label: '固定菠菜', anyOf: ['spinach'], qty: 1 },
      { label: '灵活菜', anyOf: ['spinach', 'radish'], qty: 1 },
    ],
    moodText: '', note: '',
  };
  const sBad = mkState();
  sBad.pantry = [pantry('spinach', 1, { name: '鲜嫩菠菜' })];
  const evBad = evaluateRecipe(sBad, recipe);
  assert.equal(evBad.canCook, false, '1 份菠菜不可能同时满足固定菠菜与灵活菠菜/萝卜槽');
  assert.ok(evBad.missingLabels.length > 0);
  const before = structuredClone(sBad.pantry);
  const resBad = applyCookRecipe(sBad, '整方单一真值试菜', 'store', NOW, { customRecipes: [recipe], roll: 0.5 });
  assert.equal(resBad.ok, false, 'apply 必须与 evaluate 同步拒绝');
  assert.deepEqual(sBad.pantry, before, '拒绝时零扣料');

  const sOk = mkState();
  sOk.pantry = [pantry('spinach', 1, { name: '鲜嫩菠菜' }), pantry('radish', 1, { name: '水润白萝卜' })];
  const evOk = evaluateRecipe(sOk, recipe);
  assert.equal(evOk.canCook, true, evOk.missingLabels.join(';'));
  const defaultPicks = evOk.ingredients.flatMap((i) => i.defaultPick ?? []);
  const pickSig = defaultPicks.map((p) => `${p.itemId}x${p.qty}`).sort();
  const resOk = applyCookRecipe(sOk, '整方单一真值试菜', 'store', NOW, { customRecipes: [recipe], roll: 0.5 });
  assert.equal(resOk.ok, true, resOk.reason);
  assert.ok(sOk.pantry.every((p) => p.qty === 0), '实际扣料应耗尽两份菜');
  assert.equal(resOk.usedSources.length >= 2, true, `usedSources 应回显实际扣料：${resOk.usedSources}`);
  // 候选分品质库存：候选内分别带 qualityStocks，普通与无级标签分离
  const mixedState = mkState();
  mixedState.pantry = [
    pantry('spinach', 2, { name: '鲜嫩菠菜' }),
    pantry('spinach', 1, { name: '鲜嫩菠菜', quality: 'common', qualityLabel: '普通' }),
  ];
  const evMixed = evaluateRecipe(mixedState, recipe);
  const cand = evMixed.ingredients[0].candidateStocks;
  assert.ok(Array.isArray(cand[0].qualityStocks), '候选人需带分品质库存');
  const labels = cand[0].qualityStocks.map((x) => x.qualityLabel);
  assert.ok(labels.includes('无级') && labels.includes('普通'), `无级与普通必须分列：${labels}`);
  // 选料指定影响 evaluate 单一真值
  const evChoice = evaluateRecipe(sOk, recipe, { ingredientChoices: { 灵活菜: 'spinach' } });
  assert.equal(evChoice.canCook, false, '灵活槽指定菠菜与固定槽争用时 canCook 必须同步 false');
  // 工坊 canCraft 同样共用整方计划
  const wb = {
    id: 'wb_test_truth', station: 'tea', stationLabel: '测试台', domain: 'craft', name: '测试工坊',
    aliases: [], unlockAny: [], materialCost: 5, minutes: 10, energyCost: 2, suggestedPrice: 20,
    ingredients: [
      { label: '固定蚕茧', anyOf: ['silk_cocoon'], qty: 1 },
      { label: '灵活纤维', anyOf: ['silk_cocoon', 'wool'], qty: 1 },
    ],
    note: '',
  };
  const ws = mkState();
  ws.pantry = [pantry('silk_cocoon', 1, { name: '羽化空蚕茧' })];
  const wev = evaluateWorkbenchRecipe(ws, wb);
  assert.equal(wev.canCraft, false, '工坊整方计划不足时 canCraft 必须 false');
  const wres = applyWorkbenchCraft(ws, '测试工坊', 'store', NOW, { customWorkbench: [wb], roll: 0.5 });
  assert.equal(wres.ok, false);
  assert.equal(ws.pantry[0].qty, 1, '工坊拒绝零扣料');
});
