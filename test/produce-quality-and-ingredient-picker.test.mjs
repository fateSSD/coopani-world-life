import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import {
  ANIMALS, DLC_CUISINE_RECIPES, FEED_CATALOG, WORKBENCH_RECIPES,
  addPantryItem, normRanch, freshState, normalize, defaultCoreProficiency,
  applyPlant, applyFertilizePlot, applyHarvest, applyBuyAnimal, applySpecialFeedPen,
  applyCollectRanch, applyHarvestRanch, applyCookRecipe, applyWorkbenchCraft,
  calcIngredientQualityBonus, rollProduceQuality, planRecipeIngredientConsumption,
  applyPlannedPantryConsumption, findStallSingleQuality, qualityRank,
  applyAct, delistStallRecord, syncDlcEstateToggle, runFarmHelperCatchup, applySellPantryToNpc,
} from '../src/state.ts';
import { addCookedDish, normPantry } from '../src/farm.ts';
import { marketQuality } from '../src/town-life.ts';
import {
  prepareHubVisit, refundVisitGift, receiveHubVisitGift,
} from '../src/hub-visits.ts';
import { LifeWorld } from '../src/world.ts';

const t0 = new Date('2026-12-17T10:00:00+08:00');
const atMin = (m) => new Date(t0.getTime() + m * 60_000);
const atHour = (h) => new Date(t0.getTime() + h * 3_600_000);
const QLABEL = { common: '普通', good: '良品', fine: '精品', exquisite: '臻品' };

function withRandom(v, fn) {
  const real = Math.random;
  Math.random = () => v;
  try { return fn(); } finally { Math.random = real; }
}

function addPantry(pantry, opts) {
  return addPantryItem(pantry, {
    freshVeg: true, origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString(), ...opts,
  });
}

function makeCookState() {
  const s = freshState(t0);
  s.money.ownCash = s.money.cash = 1000;
  s.vitals.energy = 100;
  s.skills = { ...(s.skills ?? {}), cooking: 60, labor: 60 };
  return s;
}

test('老档无品质与显式 common 严禁合堆，normPantry 不对老条目硬塞 quality', () => {
  const pantry = [];
  addPantryItem(pantry, {
    itemId: 'milk', kind: 'egg_dairy', name: '鲜牛奶', qty: 2, freshVeg: true,
    origin: 'ranch', unitCost: 4, acquiredAt: t0.toISOString(),
  });
  addPantryItem(pantry, {
    itemId: 'milk', kind: 'egg_dairy', name: '鲜牛奶', qty: 2, freshVeg: true,
    origin: 'ranch', unitCost: 4, acquiredAt: t0.toISOString(),
    quality: 'common', qualityLabel: '普通',
  });
  assert.equal(pantry.length, 2, '老档 undefined 与显式 common 必须是 2 条独立批次');
  const oldBatch = pantry.find((p) => p.quality === undefined);
  const commonBatch = pantry.find((p) => p.quality === 'common');
  assert.equal(oldBatch?.qty, 2);
  assert.equal(commonBatch?.qty, 2);
  assert.equal(commonBatch?.qualityLabel, '普通');

  addPantryItem(pantry, {
    itemId: 'milk', kind: 'egg_dairy', name: '鲜牛奶', qty: 1, freshVeg: true,
    origin: 'ranch', unitCost: 4, acquiredAt: t0.toISOString(),
    quality: 'common', qualityLabel: '普通',
  });
  assert.equal(pantry.length, 2, '同品质 common 才可合堆');
  assert.equal(pantry.find((p) => p.quality === 'common')?.qty, 3);

  const normed = normPantry(JSON.parse(JSON.stringify(pantry)));
  const normedOld = normed.find((p) => p.qty === 2);
  const normedCommon = normed.find((p) => p.quality === 'common');
  assert.ok(normedOld, '老档条目读档后仍在');
  assert.equal('quality' in normedOld, false, '老档读档严禁补写 quality');
  assert.equal('qualityLabel' in normedOld, false, '老档读档严禁补写 qualityLabel');
  assert.equal(normedCommon?.quality, 'common');
  assert.equal(normedCommon?.qualityLabel, '普通');
  assert.equal(normed.length, 2, '读档后仍分 2 堆');
});

test('抽品纯函数：肥料 qualityBonus 同 roll 对照单调更优，产出必写显式品质与标签', () => {
  assert.equal(qualityRank('common'), 0);
  assert.equal(qualityRank(undefined), 0);
  assert.equal(qualityRank('exquisite'), 3);
  const rolls = [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95];
  let strictlyBetter = 0;
  for (const roll of rolls) {
    const base = rollProduceQuality({ kind: 'agri', profExp: 20, qualityBonus: 0, roll });
    const fed = rollProduceQuality({ kind: 'agri', profExp: 20, qualityBonus: 0.20, roll });
    assert.ok(qualityRank(fed.quality) >= qualityRank(base.quality), `roll=${roll} 肥料不应降低品质`);
    if (qualityRank(fed.quality) > qualityRank(base.quality)) strictlyBetter += 1;
    assert.ok(['common', 'good', 'fine', 'exquisite'].includes(fed.quality));
    assert.equal(fed.qualityLabel, QLABEL[fed.quality]);
    assert.equal(base.qualityLabel, QLABEL[base.quality]);
  }
  assert.ok(strictlyBetter > 0, '同 roll 下 qualityBonus 必须至少有一档更优');
  const lv1 = rollProduceQuality({ kind: 'ranch', profExp: 0, roll: 0.5 });
  const lv5 = rollProduceQuality({ kind: 'ranch', profExp: 200, roll: 0.5 });
  assert.ok(qualityRank(lv5.quality) >= qualityRank(lv1.quality), '高 coreProficiency 单调不降');
  assert.equal(qualityRank(undefined), 0);
});

test('农田施肥收获接入抽品与 qualityBonus，面板代劳照常抽品零成长', () => {
  const s = freshState(t0);
  s.money.ownCash = s.money.cash = 500;
  s.home.tier = 'new';
  s.coreProficiency = { agriExp: 20, ranchExp: 0, agriHours: 0, ranchHours: 0 };
  s.pantry = [];
  addPantry(s.pantry, { itemId: 'fert_bloom_premium', kind: 'craft_mat', name: '精制酵素营养液', qty: 1, freshVeg: false, unitCost: 24 });
  assert.ok(applyPlant(s, 'sweet_potato', t0, '', { byUser: true }).ok);
  const plot = s.farm.plots[0];
  const fert = applyFertilizePlot(s, plot.id, 'fert_bloom_premium', t0, { byUser: true });
  assert.ok(fert.ok, fert.reason);
  assert.equal(plot.fertilizer?.id, 'fert_bloom_premium');
  plot.matureAt = new Date(t0.getTime() - 1000).toISOString();
  const expBefore = structuredClone(s.coreProficiency);
  withRandom(0.6, () => {
    const h = applyHarvest(s, plot.id, t0, { byUser: true });
    assert.ok(h.ok, h.reason);
  });
  assert.deepEqual(s.coreProficiency, expBefore, '面板代劳收获严格零成长');
  const item = s.pantry.find((p) => p.itemId === 'sweet_potato');
  assert.ok(item, '收获入篮');
  assert.ok(['common', 'good', 'fine', 'exquisite'].includes(item.quality), '收获必写显式 quality');
  assert.equal(item.qualityLabel, QLABEL[item.quality]);
});

function makeRanchState() {
  const s = freshState(t0);
  s.money.ownCash = s.money.cash = 2000;
  s.vitals.energy = 100;
  s.home.tier = 'new';
  s.coreProficiency = { agriExp: 0, ranchExp: 20, agriHours: 0, ranchHours: 0 };
  s.pantry = [];
  s.ranch.pens = [];
  s.farmHelper = {
    ...s.farmHelper,
    mode: 'full',
    dailyWage: 20,
    hiredAt: t0.toISOString(),
    lastRunDay: '',
    lastSummary: '',
    preferNeighbor: false,
    pendingErrand: null,
    errandStallIds: [],
  };
  return s;
}

test('牧场精料旧栏恢复、48h 周期副产与满龄出栏峰值、换栏清零与帮手零熟练度', () => {
  // 1) 旧栏迁移：feed=feed_herbal_care 已过 48h 且无 fedQualityBonus -> normRanch 恢复 0.20
  const legacyRaw = {
    leased: false, leasedSince: '', leasedMonthly: 240,
    pens: [{
      id: 'pen-old', animalId: 'hen', name: '散养土鸡', group: 'chicken',
      startedAt: t0.toISOString(), matureAt: atHour(120).toISOString(),
      lastCollectedAt: t0.toISOString(), fedAt: t0.toISOString(), fedDay: '', feedCount: 1,
      feed: { id: 'feed_herbal_care', appliedAtMs: t0.getTime(), expiresAtMs: atHour(48).getTime() },
      source: 'home',
    }],
  };
  const restored = normRanch(legacyRaw);
  assert.equal(restored.pens[0].fedQualityBonus, 0.20, '旧栏精料自动恢复峰值');
  const zeroFeedRaw = structuredClone(legacyRaw);
  zeroFeedRaw.pens[0].feed.id = 'feed_grain_mix';
  assert.equal(normRanch(zeroFeedRaw).pens[0].fedQualityBonus, undefined, 'qualityBonus=0 的饲料不恢复');

  // 2) 投喂精料更新峰值；周期副产只在 48h 内享受，过期回落 0
  const sIn = makeRanchState();
  const buyIn = applyBuyAnimal(sIn, 'hen', t0, { byUser: true });
  assert.ok(buyIn.ok, buyIn.reason);
  const penIn = buyIn.pen;
  const feedIn = applySpecialFeedPen(sIn, penIn.id, 'feed_herbal_care', t0, { byUser: true });
  assert.ok(feedIn.ok, feedIn.reason);
  assert.equal(penIn.fedQualityBonus, 0.20, '喂精料更新 fedQualityBonus');
  penIn.lastCollectedAt = t0.toISOString();
  withRandom(0.5, () => applyCollectRanch(sIn, penIn.id, atHour(24)));
  const eggIn = sIn.pantry.find((p) => p.itemId === 'egg');
  assert.equal(eggIn?.quality, 'fine', '48h 内周期副产享受 +0.20 -> fine');

  const sExp = makeRanchState();
  const buyExp = applyBuyAnimal(sExp, 'hen', t0, { byUser: true });
  assert.ok(buyExp.ok);
  const penExp = buyExp.pen;
  assert.ok(applySpecialFeedPen(sExp, penExp.id, 'feed_herbal_care', t0, { byUser: true }).ok);
  penExp.lastCollectedAt = t0.toISOString();
  withRandom(0.5, () => applyCollectRanch(sExp, penExp.id, atHour(50)));
  const eggExp = sExp.pantry.find((p) => p.itemId === 'egg');
  assert.equal(eggExp?.quality, 'good', '周期副产过期回落 0 -> good');

  // 3) 满龄出栏享受整周期峰值（feed 已过期但 fedQualityBonus 仍在）
  const sHar = makeRanchState();
  const buyHar = applyBuyAnimal(sHar, 'hen', t0, { byUser: true });
  const penHar = buyHar.pen;
  assert.ok(applySpecialFeedPen(sHar, penHar.id, 'feed_herbal_care', t0, { byUser: true }).ok);
  penHar.matureAt = atHour(40).toISOString();
  withRandom(0.5, () => applyHarvestRanch(sHar, penHar.id, atHour(50)));
  const meat = sHar.pantry.find((p) => p.itemId === 'chicken_meat');
  assert.equal(meat?.quality, 'fine', '满龄出栏取峰值 +0.20 -> fine');
  assert.equal(sHar.ranch.pens.some((p) => p.id === penHar.id), false, '满龄出栏移除栏位');
  const newPen = applyBuyAnimal(sHar, 'hen', atHour(51), { byUser: true });
  assert.ok(newPen.ok);
  assert.equal(newPen.pen.fedQualityBonus, undefined, '新建栏位清零无残留 fedQualityBonus');

  // 4) 帮手全托起塘享受峰值，且帮手零熟练度增长
  const sHelp = makeRanchState();
  const buyFish = applyBuyAnimal(sHelp, 'grass_carp', t0, { byUser: true });
  assert.ok(buyFish.ok, buyFish.reason);
  const fishPen = buyFish.pen;
  fishPen.matureAt = atHour(90).toISOString();
  fishPen.fedQualityBonus = 0.20;
  sHelp.farmHelper.lastRunDay = '';
  const profBefore = structuredClone(sHelp.coreProficiency);
  withRandom(0.5, () => runFarmHelperCatchup(sHelp, atHour(100)));
  assert.deepEqual(sHelp.coreProficiency, profBefore, '帮手全托不得增加熟练度');
  const fish = sHelp.pantry.find((p) => p.itemId === 'fresh_fish');
  assert.equal(fish?.quality, 'fine', '帮手全托起塘享受峰值 +0.20');
  assert.equal(sHelp.ranch.pens.some((p) => p.id === fishPen.id), false);
  const newFishPen = applyBuyAnimal(sHelp, 'grass_carp', atHour(101), { byUser: true });
  assert.ok(newFishPen.ok);
  assert.equal(newFishPen.pen.fedQualityBonus, undefined, '换栏新建鱼塘清零');
});

test('加工品质继承：undefined/common 0、good/fine/exquisite 加权与 +0.12 上限；烹饪/工坊概率提升；跨菜系 15% 封顶', () => {
  assert.equal(calcIngredientQualityBonus([]), 0);
  assert.equal(calcIngredientQualityBonus([{ itemId: 'a', name: 'A', origin: 'home-grown', qty: 3 }]), 0);
  assert.equal(calcIngredientQualityBonus([{ itemId: 'a', name: 'A', origin: 'home-grown', quality: 'common', qty: 3 }]), 0);
  assert.equal(calcIngredientQualityBonus([{ itemId: 'a', name: 'A', origin: 'home-grown', quality: 'good', qty: 1 }]), 0.03);
  assert.equal(calcIngredientQualityBonus([{ itemId: 'a', name: 'A', origin: 'home-grown', quality: 'fine', qty: 2 }]), 0.07);
  assert.equal(calcIngredientQualityBonus([{ itemId: 'a', name: 'A', origin: 'home-grown', quality: 'exquisite', qty: 4 }]), 0.12);
  assert.equal(calcIngredientQualityBonus([
    { itemId: 'a', name: 'A', origin: 'home-grown', quality: 'exquisite', qty: 1 },
    { itemId: 'b', name: 'B', origin: 'ranch', qty: 1 },
  ]), 0.06, '按实耗份数加权');

  const runCook = (quality) => {
    const s = makeCookState();
    addPantry(s.pantry, {
      itemId: 'sweet_potato', kind: 'starch', name: '蜜薯红薯', qty: 1, freshVeg: true,
      origin: 'home-grown', unitCost: 3,
      ...(quality ? { quality, qualityLabel: QLABEL[quality] } : {}),
    });
    const r = applyCookRecipe(s, 'roast_sweet_potato', 'store', t0, { roll: 0.30 });
    assert.ok(r.ok, r.reason);
    return r.quality;
  };
  assert.equal(runCook(undefined), 'common', 'undefined 原料 +0，chance 与旧版一致');
  assert.equal(runCook('common'), 'common', 'common 原料 +0');
  assert.equal(runCook('exquisite'), 'good', '臻品原料 +0.12 提升烹饪高品概率');

  const runWb = (quality) => {
    const s = makeCookState();
    addPantry(s.pantry, {
      itemId: 'soybean', kind: 'starch', name: '金粒黄豆', qty: 1, freshVeg: true,
      origin: 'home-grown', unitCost: 3,
      ...(quality ? { quality, qualityLabel: QLABEL[quality] } : {}),
    });
    const r = applyWorkbenchCraft(s, 'wb_organic_fertilizer', 'store', t0, { roll: 0.30 });
    assert.ok(r.ok, r.reason);
    return s.activity?.pendingCraft?.workOutput?.quality;
  };
  assert.equal(runWb('common'), 'common', 'common 原料工坊 +0');
  assert.equal(runWb('exquisite'), 'good', '臻品原料提升工坊概率');

  // 跨菜系 cap：臻品原料也不得突破跨系 15% 封顶
  const sCross = makeCookState();
  sCross.job.certs = ['厨师证'];
  sCross.skills.cooking = 60;
  syncDlcEstateToggle(sCross, true, t0);
  const minSimple = DLC_CUISINE_RECIPES.find((r) => r.cuisineId === 'fujian' && r.tier === 'simple');
  assert.ok(minSimple);
  for (const req of minSimple.ingredients) {
    addPantry(sCross.pantry, {
      itemId: req.anyOf[0], kind: 'veg', name: req.label, qty: 2, freshVeg: true,
      origin: 'home-grown', unitCost: 3, quality: 'exquisite', qualityLabel: '臻品',
    });
  }
  const cross = applyCookRecipe(sCross, minSimple.id, 'store', t0, {
    roll: 0.84, customRecipes: DLC_CUISINE_RECIPES,
  });
  assert.ok(cross.ok, cross.reason);
  assert.notEqual(cross.quality, 'exquisite', '跨菜系在 roll=0.84 时仍受臻品 <=15% 钳制');
});

test('多选一原子选料：重叠双槽可行解、失败零扣料、单槽严格不混扣', () => {
  // ① 纯规划：槽1 可选 [A,B] + 槽2 固定 [A]，库存 A=1、B=1 -> 槽1 分 B、槽2 分 A
  const pantry = [];
  addPantry(pantry, { itemId: 'sweet_potato', kind: 'starch', name: '蜜薯红薯', qty: 1, freshVeg: true, origin: 'home-grown', unitCost: 3 });
  addPantry(pantry, { itemId: 'spinach', kind: 'veg', name: '鲜嫩菠菜', qty: 1, freshVeg: true, origin: 'home-grown', unitCost: 3 });
  const ingredients = [
    { label: '槽1', anyOf: ['sweet_potato', 'spinach'], qty: 1 },
    { label: '槽2', anyOf: ['sweet_potato'], qty: 1 },
  ];
  const plan = planRecipeIngredientConsumption(pantry, ingredients);
  assert.equal(plan.ok, true, '重叠双槽应找到可行解');
  const slot1Ids = plan.ok ? plan.slots[0].takes.map((t) => pantry[t.pantryIndex].itemId) : [];
  const slot2Ids = plan.ok ? plan.slots[1].takes.map((t) => pantry[t.pantryIndex].itemId) : [];
  assert.deepEqual(slot1Ids, ['spinach'], '槽1 应分到菠菜');
  assert.deepEqual(slot2Ids, ['sweet_potato'], '槽2 应分到红薯');
  const applied = applyPlannedPantryConsumption(pantry, plan);
  assert.equal(applied.consumed, 2);

  // 端到端成菜
  const makeOverlapRecipe = () => ({
    id: 'test_overlap_dish', name: '重叠试做汤', aliases: ['重叠汤'], tier: 'simple',
    minutes: 5, fuelCost: 1, foodGain: 20, funGain: 5, suggestedPrice: 12,
    ingredients: [
      { label: '槽1', anyOf: ['sweet_potato', 'spinach'], qty: 1 },
      { label: '槽2', anyOf: ['sweet_potato'], qty: 1 },
    ],
    moodText: '测试', note: '测试',
  });
  const rcp = makeOverlapRecipe();
  const sOk = makeCookState();
  addPantry(sOk.pantry, { itemId: 'sweet_potato', kind: 'starch', name: '蜜薯红薯', qty: 1, freshVeg: true, origin: 'home-grown', unitCost: 3 });
  addPantry(sOk.pantry, { itemId: 'spinach', kind: 'veg', name: '鲜嫩菠菜', qty: 1, freshVeg: true, origin: 'home-grown', unitCost: 3 });
  const okRes = applyCookRecipe(sOk, '重叠汤', 'store', t0, { customRecipes: [rcp], roll: 0.5 });
  assert.ok(okRes.ok, okRes.reason);
  assert.equal(sOk.pantry.length, 0, '两个槽位恰好用尽 A 与 B');

  // ② 显式指定槽1 用 A 致槽2 固定 A 不足 -> 整体拒做、零扣料、pantry 与调用前一致
  const sBad = makeCookState();
  addPantry(sBad.pantry, { itemId: 'sweet_potato', kind: 'starch', name: '蜜薯红薯', qty: 1, freshVeg: true, origin: 'home-grown', unitCost: 3 });
  addPantry(sBad.pantry, { itemId: 'spinach', kind: 'veg', name: '鲜嫩菠菜', qty: 1, freshVeg: true, origin: 'home-grown', unitCost: 3 });
  const beforeBad = structuredClone(sBad.pantry);
  const badChoice = applyCookRecipe(sBad, '重叠汤', 'store', t0, {
    customRecipes: [rcp], ingredientChoices: { 槽1: 'sweet_potato' }, roll: 0.5,
  });
  assert.equal(badChoice.ok, false, '槽1 显式占 A 后槽2 固定 A 不足应整单拒绝');
  assert.deepEqual(sBad.pantry, beforeBad, '失败时整单零扣料');
  assert.equal(sBad.activity, null, '失败不占用活动');

  // 双槽总需 A=2 仅余 1 时也整体报错零扣料
  const sBad2 = makeCookState();
  addPantry(sBad2.pantry, { itemId: 'sweet_potato', kind: 'starch', name: '蜜薯红薯', qty: 1, freshVeg: true, origin: 'home-grown', unitCost: 3 });
  const beforeBad2 = structuredClone(sBad2.pantry);
  const bad2 = applyCookRecipe(sBad2, '重叠汤', 'store', t0, { customRecipes: [rcp], roll: 0.5 });
  assert.equal(bad2.ok, false);
  assert.deepEqual(sBad2.pantry, beforeBad2);
  assert.ok(bad2.reason && bad2.reason.includes('槽'), `失败原因需列明槽位与候选余量：${bad2.reason}`);

  // ③ 单槽 qty:2 指定某候选但仅余 1（另一候选有 5）-> 拒做零扣料不混扣
  const singleRecipe = {
    id: 'test_single_strict', name: '单选试做菜', aliases: ['单选菜'], tier: 'simple',
    minutes: 5, fuelCost: 1, foodGain: 20, funGain: 5, suggestedPrice: 12,
    ingredients: [{ label: '主料', anyOf: ['sweet_potato', 'spinach'], qty: 2 }],
    moodText: '测试', note: '测试',
  };
  const sSingle = makeCookState();
  addPantry(sSingle.pantry, { itemId: 'sweet_potato', kind: 'starch', name: '蜜薯红薯', qty: 1, freshVeg: true, origin: 'home-grown', unitCost: 3 });
  addPantry(sSingle.pantry, { itemId: 'spinach', kind: 'veg', name: '鲜嫩菠菜', qty: 5, freshVeg: true, origin: 'home-grown', unitCost: 3 });
  const beforeSingle = structuredClone(sSingle.pantry);
  const singleBad = applyCookRecipe(sSingle, '单选菜', 'store', t0, {
    customRecipes: [singleRecipe], ingredientChoices: { 主料: 'sweet_potato' }, roll: 0.5,
  });
  assert.equal(singleBad.ok, false, '指定原料余量不足必须拒绝');
  assert.match(singleBad.reason, /不足|余/, '需列明各候选余量');
  assert.match(singleBad.reason, /5/, '应列明另一候选的余量');
  assert.deepEqual(sSingle.pantry, beforeSingle, '绝不静默混扣其他候选，整单零扣料');
  assert.equal(sSingle.activity, null);

  // 显式指定支持 中文名:品质 / itemId:品质
  const sChoice = makeCookState();
  addPantry(sChoice.pantry, { itemId: 'sweet_potato', kind: 'starch', name: '蜜薯红薯', qty: 2, freshVeg: true, origin: 'home-grown', unitCost: 3, quality: 'common', qualityLabel: '普通' });
  addPantry(sChoice.pantry, { itemId: 'sweet_potato', kind: 'starch', name: '蜜薯红薯', qty: 1, freshVeg: true, origin: 'ranch', unitCost: 4, quality: 'good', qualityLabel: '良品' });
  const qPlan = planRecipeIngredientConsumption(sChoice.pantry, [{ label: '薯', anyOf: ['sweet_potato'], qty: 1 }], { 薯: '蜜薯红薯:良品' });
  assert.equal(qPlan.ok, true);
  assert.equal(sChoice.pantry[qPlan.slots[0].takes[0].pantryIndex].quality, 'good');

  // ④ mode:'store' 显式选料 5 分钟内撤回精准退原来源原品质批次
  const storeRecipe = {
    id: 'test_store_choice', name: '显式选料打包菜', aliases: ['选料打包'], tier: 'simple',
    minutes: 10, fuelCost: 1, foodGain: 20, funGain: 5, suggestedPrice: 12,
    ingredients: [{ label: '主料', anyOf: ['sweet_potato', 'spinach'], qty: 1 }],
    moodText: '测试', note: '测试',
  };
  const sStore = makeCookState();
  addPantry(sStore.pantry, { itemId: 'sweet_potato', kind: 'starch', name: '蜜薯红薯', qty: 2, freshVeg: true, origin: 'home-grown', unitCost: 3 });
  addPantry(sStore.pantry, { itemId: 'spinach', kind: 'veg', name: '鲜嫩菠菜', qty: 2, freshVeg: true, origin: 'ranch', unitCost: 5, quality: 'good', qualityLabel: '良品' });
  const beforeStore = structuredClone(sStore.pantry);
  const started = applyCookRecipe(sStore, '选料打包', 'store', t0, {
    customRecipes: [storeRecipe], ingredientChoices: { 主料: '鲜嫩菠菜:良品' }, roll: 0.5,
  });
  assert.ok(started.ok, started.reason);
  assert.equal(sStore.pantry.find((p) => p.itemId === 'spinach')?.qty, 1, '显式只扣指定品质批次');
  assert.equal(sStore.pantry.find((p) => p.itemId === 'sweet_potato')?.qty, 2, '未指定候选不动');
  const cancelled = applyAct(sStore, 'cancel', atMin(2));
  assert.ok(cancelled.ok, cancelled.reason);
  assert.deepEqual(sStore.pantry, beforeStore, '5 分钟内撤回精准退回原来源与原品质批次');
  assert.equal(sStore.cookedDishes?.length ?? 0, 0, '撤回无产出');
});

test('鱼市街单摊混品拒绝提示按品质分摊；下架退货按原批次保真（显式 common 与老档 undefined 隔离）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-quality-stall-'));
  try {
    const w = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', hubUrl: '', townUrl: '' },
      dataDir: dir, botName: '小鱼', now: () => t0,
    });
    const s = w.state;
    s.money.ownCash = s.money.cash = 500;
    s.vitals.energy = 100;
    s.home.tier = 'new';
    s.pantry = [];
    addPantry(s.pantry, { itemId: 'scallion', kind: 'herb', name: '香葱与罗勒', qty: 1, freshVeg: true, origin: 'home-grown', unitCost: 3, quality: 'common', qualityLabel: '普通' });
    addPantry(s.pantry, { itemId: 'scallion', kind: 'herb', name: '香葱与罗勒', qty: 1, freshVeg: true, origin: 'home-grown', unitCost: 3, quality: 'good', qualityLabel: '良品' });
    const before = structuredClone(s.pantry);
    const res = await w.tools().find((x) => x.name === 'life_stall').handler({
      action: 'post', item: '香葱与罗勒', price: 10, stock: 2, category: 'produce', use_pantry: true,
    });
    assert.match(res.text, /存在不同品质批次，请按品质分摊上架/);
    assert.deepEqual(s.pantry, before, '单摊混品拒绝后零扣料');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // 纯函数 findStallSingleQuality
  const mixed = [];
  addPantry(mixed, { itemId: 'scallion', kind: 'herb', name: '香葱与罗勒', qty: 1, freshVeg: true, origin: 'home-grown', unitCost: 3, quality: 'common', qualityLabel: '普通' });
  addPantry(mixed, { itemId: 'scallion', kind: 'herb', name: '香葱与罗勒', qty: 1, freshVeg: true, origin: 'home-grown', unitCost: 3 });
  assert.equal(findStallSingleQuality(mixed, 2, { homeOnly: true, edibleOnly: true, resellableOnly: true }).ok, false);
  assert.equal(findStallSingleQuality(mixed, 1, { homeOnly: true, edibleOnly: true, resellableOnly: true }).ok, true);

  // 下架退货按原品质还原：显式 common 还 common，老档 undefined 还 undefined
  for (const quality of ['common', undefined]) {
    const s = freshState(t0);
    s.pantry = [];
    addCookedDish(s.cookedDishes ?? (s.cookedDishes = []), {
      recipeId: 'r1', name: '炭烤红薯', qty: 3, unitCost: 5, foodGain: 38, funGain: 10, tier: 'simple',
      quality: 'good', qualityLabel: '良品', cookedAt: t0.toISOString(),
    });
    const ret = {
      kind: 'pantry', name: '香葱与罗勒', qty: 4, itemId: 'scallion', origin: 'home-grown',
      unitCost: 3, freshVeg: true,
      ...(quality ? { quality, qualityLabel: QLABEL[quality] } : {}),
    };
    s.stallRecords = [{
      id: 'st-q', item: '香葱与罗勒', category: 'produce', unitPrice: 10, stock: 2, unitCost: 3, totalCost: 6,
      usedPantry: 4, postedAt: t0.toISOString(), expiresAt: atHour(24).toISOString(),
      returnItems: [ret], listedAtMs: t0.getTime(), autoBuybackHours: 72,
    }];
    const r = delistStallRecord(s, 'st-q', atMin(5));
    assert.equal(r.ok, true);
    assert.equal(r.returned, 2);
    const restored = s.pantry.find((p) => p.name === '香葱与罗勒');
    assert.ok(restored);
    assert.equal(restored.qty, 2);
    if (quality) {
      assert.equal(restored.quality, 'common');
      assert.equal(restored.qualityLabel, '普通');
    } else {
      assert.equal('quality' in restored, false, '老档 undefined 退货不得补写成 common');
      assert.equal('qualityLabel' in restored, false);
    }
  }
});

test('串门赠礼预留/取消退回/收礼按实际预留批次保留精确 quality', async () => {
  const s = freshState(t0);
  s.pantry = [];
  addPantry(s.pantry, { itemId: 'osmanthus_cake', kind: 'starch', name: '桂花糕', qty: 2, freshVeg: false, origin: 'home-grown', unitCost: 0, quality: 'fine', qualityLabel: '精品' });
  // 预留 -> 取消退回
  const prepared = prepareHubVisit(s, {
    clientVisitId: 'vis-q-1', targetPetId: 'pet_n', townId: 'beijing',
    gift: { name: '桂花糕', qty: 1 },
  }, () => true, t0);
  assert.ok(prepared.ok, prepared.reason);
  assert.equal(s.pendingHubVisits[0].gift?.quality, 'fine', '预留写回 gift.quality');
  assert.equal(s.pantry.find((p) => p.name === '桂花糕')?.qty, 1);
  refundVisitGift(s, s.pendingHubVisits[0].reserved, t0);
  const back = s.pantry.find((p) => p.name === '桂花糕');
  assert.equal(back?.qty, 2, '取消退回原堆');
  assert.equal(back?.quality, 'fine', '取消退回保留原品质');
  assert.equal(back?.qualityLabel, '精品');

  // 老档 undefined 预留/退回不补写 common
  const sOld = freshState(t0);
  sOld.pantry = [];
  addPantry(sOld.pantry, { itemId: 'osmanthus_cake', kind: 'starch', name: '桂花糕', qty: 1, freshVeg: false, origin: 'home-grown', unitCost: 0 });
  const resOld = prepareHubVisit(sOld, {
    clientVisitId: 'vis-q-old', targetPetId: 'pet_n', townId: 'beijing', gift: { name: '桂花糕', qty: 1 },
  }, () => true, t0);
  assert.ok(resOld.ok);
  assert.equal('quality' in (sOld.pendingHubVisits[0].gift ?? {}), false);
  refundVisitGift(sOld, sOld.pendingHubVisits[0].reserved, t0);
  assert.equal('quality' in sOld.pantry[0], false);

  // 收礼保留 quality
  const recv = freshState(t0);
  recv.pantry = [];
  const hub = {
    async getVisit() { return { ok: true, status: 200, data: { found: true, status: 'committed', claimed: false, claimedAt: null } }; },
    async claimVisit() { return { ok: true, status: 200, data: { claimed: true, alreadyClaimed: false } }; },
  };
  const rr = await receiveHubVisitGift(recv, {
    visitId: 'vis-q-recv', gift: { name: '桂花糕', qty: 1, kind: 'pantry', quality: 'fine' },
    visitorName: '街坊小鱼', source: 'unclaimed', http: hub, save: () => true, now: t0,
  });
  assert.equal(rr.received, true);
  const got = recv.pantry.find((p) => p.name === '桂花糕');
  assert.equal(got?.quality, 'fine');
  assert.equal(got?.qualityLabel, '精品');
  assert.equal(got?.nonResellable, true);
});

test('小店品质双记录 E2E：显式 common 锁等级、老档兼容、双向锁批拒绝、失败回滚与重载下架原批次还原', { skip: !process.env.HUB_ROOT }, async (t) => {
  const load = (p) => import(pathToFileURL(join(process.env.HUB_ROOT, p)));
  const { createApp } = await load('dist/app.js');
  const { loadConfig } = await load('dist/config.js');
  const { runSeed } = await load('dist/db/seed.js');
  const { runMigrations } = await load('dist/db/migrate.js');
  const { createPglitePool } = await load('tests/helpers/pglite-pool.ts');

  const pool = createPglitePool();
  const dir = mkdtempSync(join(tmpdir(), 'life-quality-shop-e2e-'));
  const originalFetch = globalThis.fetch;
  const hubUrl = 'https://hub.invalid';
  const now = new Date('2026-12-17T09:00:00Z');
  let failNextUpsert = false;

  t.after(async () => {
    globalThis.fetch = originalFetch;
    await pool.close();
    rmSync(dir, { recursive: true, force: true });
  });

  await runMigrations(pool);
  await runSeed(pool);
  const { app } = createApp({ pool, config: loadConfig({ enableRateLimit: false }) });
  globalThis.fetch = async (input, init) => {
    const u = String(input);
    if (failNextUpsert && init?.method === 'POST' && u.endsWith('/items')) {
      failNextUpsert = false;
      return new Response(JSON.stringify({ ok: false, error: 'SIMULATED_UPSERT_REJECT' }), {
        status: 400, headers: { 'Content-Type': 'application/json' },
      });
    }
    return app.request(u, init);
  };

  const makeFish = async (name, reuseAuth = false) => {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl, hubTownId: 'beijing', dlcEstateEnabled: true },
      botName: name, dataDir: join(dir, name), now: () => new Date(now),
    });
    const auth = await world.ensureHubReady(world.stateGeneration);
    assert.ok(auth, world.hubAuthError);
    if (!reuseAuth) {
      const joinRes = await app.request(`${hubUrl}/v1/towns/beijing/join`, {
        method: 'POST', headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ street: 'qianmen' }),
      });
      assert.equal(joinRes.ok, true);
    }
    world.host = { pushEvent: async (e, opts) => ({ ...e, ...opts }), pushDeferred: () => {} };
    world.state.money.ownCash = world.state.money.cash = 3000;
    world.state.vitals.energy = 100;
    const call = (toolName, args = {}) => world.tools().find((x) => x.name === toolName).handler(args);
    return { world, auth, call };
  };

  const owner = await makeFish('店主鱼');
  const openRes = await owner.call('life_stall', {
    action: 'shop', shop: { op: 'open', name: '品质测试小店', shop_type: 'agro_shop', size_tier: 'medium' },
  });
  assert.match(openRes.text, /已开门营业/);
  const shopId = owner.world.state.dlcEstate.shop.shopId;
  assert.ok(shopId);

  const listShopItems = async (ctx = owner) => {
    const pl = await ctx.world.panelInvoke('career', 'listShops');
    assert.equal(pl.ok, true, pl.reason || 'listShops 失败');
    const items = pl.myShop?.items ?? [];
    assert.ok(Array.isArray(items));
    return items;
  };

  // 1) 显式 common 上架：传 quality:'fine' 也不得抬级（展示与 meta 都锁 common）
  addPantryItem(owner.world.state.pantry, {
    itemId: 'scallion', kind: 'herb', name: '香葱与罗勒', qty: 2, freshVeg: true,
    origin: 'home-grown', unitCost: 3, acquiredAt: now.toISOString(), quality: 'common', qualityLabel: '普通',
  });
  const upExplicit = await owner.call('life_stall', {
    action: 'shop', item: '香葱与罗勒', price: 8, stock: 2,
    shop: { op: 'item', item_kind: 'produce', quality: 'fine' },
  });
  assert.match(upExplicit.text, /香葱与罗勒/);
  const items1 = await listShopItems();
  const explicitItem = items1.find((it) => it.itemName === '香葱与罗勒');
  assert.ok(explicitItem, `列表应有香葱：${JSON.stringify(items1)}`);
  assert.equal(marketQuality(explicitItem.quality), 'common', '显式 common 不可借 params.quality=fine 抬级');
  assert.equal(explicitItem.meta?.sourceQuality, 'common', 'itemMeta 存 sourceQuality=common');
  assert.equal(explicitItem.meta?.quality, 'common', 'itemMeta 存展示 quality=common');

  // 2) 老档无品质鲜产仍兼容旧上架，展示可沿用 capQualityByTier
  addPantryItem(owner.world.state.pantry, {
    itemId: 'tomato', kind: 'veg', name: '沙瓤西红柿', qty: 2, freshVeg: true,
    origin: 'home-grown', unitCost: 4, acquiredAt: now.toISOString(),
  });
  const upLegacy = await owner.call('life_stall', {
    action: 'shop', item: '沙瓤西红柿', price: 8, stock: 2,
    shop: { op: 'item', item_kind: 'produce', quality: 'fine' },
  });
  assert.match(upLegacy.text, /沙瓤西红柿/);
  const items2 = await listShopItems();
  const legacyItem = items2.find((it) => it.itemName === '沙瓤西红柿');
  assert.ok(legacyItem);
  assert.equal(legacyItem.meta?.sourceQuality, '', '老档无品质 sourceQuality 记空串');

  // 3) 补货严格锁定 sourceQuality（旧货位缺 sourceQuality 按 ''）：双向补货均拒
  addPantryItem(owner.world.state.pantry, {
    itemId: 'scallion', kind: 'herb', name: '香葱与罗勒', qty: 2, freshVeg: true,
    origin: 'home-grown', unitCost: 3, acquiredAt: now.toISOString(),
  });
  const before3a = structuredClone(owner.world.state.pantry);
  const restockCommonWithOld = await owner.call('life_stall', {
    action: 'shop', item: '香葱与罗勒', price: 8, stock: 3,
    shop: { op: 'item', item_kind: 'produce', quality: explicitItem.quality, item_id: explicitItem.id },
  });
  assert.ok(!/摆进/.test(restockCommonWithOld.text), `显式 common 货位不应接受老无品质补货：${restockCommonWithOld.text}`);
  assert.deepEqual(owner.world.state.pantry, before3a, '拒绝补货零扣料');

  addPantryItem(owner.world.state.pantry, {
    itemId: 'tomato', kind: 'veg', name: '沙瓤西红柿', qty: 2, freshVeg: true,
    origin: 'home-grown', unitCost: 4, acquiredAt: now.toISOString(), quality: 'common', qualityLabel: '普通',
  });
  const before3b = structuredClone(owner.world.state.pantry);
  const restockOldWithCommon = await owner.call('life_stall', {
    action: 'shop', item: '沙瓤西红柿', price: 8, stock: 3,
    shop: { op: 'item', item_kind: 'produce', quality: legacyItem.quality, item_id: legacyItem.id },
  });
  assert.ok(!/摆进/.test(restockOldWithCommon.text), `老档货位不应接受显式 common 补货：${restockOldWithCommon.text}`);
  assert.deepEqual(owner.world.state.pantry, before3b, '拒绝补货零扣料');

  // 4) 上传失败回滚精确还原原批次（显式 common 还 common；老档还 undefined）
  addPantryItem(owner.world.state.pantry, {
    itemId: 'spinach', kind: 'veg', name: '鲜嫩菠菜', qty: 2, freshVeg: true,
    origin: 'home-grown', unitCost: 3, acquiredAt: now.toISOString(), quality: 'common', qualityLabel: '普通',
  });
  const beforeRbCommon = structuredClone(owner.world.state.pantry);
  failNextUpsert = true;
  const failCommon = await owner.call('life_stall', {
    action: 'shop', item: '鲜嫩菠菜', price: 8, stock: 2,
    shop: { op: 'item', item_kind: 'produce', quality: 'fine' },
  });
  assert.ok(!/摆进/.test(failCommon.text));
  const rbSpinach = owner.world.state.pantry.find((p) => p.itemId === 'spinach');
  assert.equal(rbSpinach?.qty, 2, '失败回滚归还份数');
  assert.equal(rbSpinach?.quality, 'common', '失败回滚保留显式 common');
  assert.equal(rbSpinach?.qualityLabel, '普通');
  const stripIds = (arr) => arr.map(({ id: _id, ...rest }) => rest);
  assert.deepEqual(stripIds(owner.world.state.pantry), stripIds(beforeRbCommon), '失败回滚精确还原（除新生成批次 id 外全字段一致）');

  addPantryItem(owner.world.state.pantry, {
    itemId: 'cabbage', kind: 'veg', name: '黄心大白菜', qty: 2, freshVeg: true,
    origin: 'home-grown', unitCost: 4, acquiredAt: now.toISOString(),
  });
  const beforeRbOld = structuredClone(owner.world.state.pantry);
  failNextUpsert = true;
  const failOld = await owner.call('life_stall', {
    action: 'shop', item: '黄心大白菜', price: 8, stock: 2,
    shop: { op: 'item', item_kind: 'produce', quality: 'fine' },
  });
  assert.ok(!/摆进/.test(failOld.text));
  const rbCabbage = owner.world.state.pantry.find((p) => p.itemId === 'cabbage');
  assert.equal(rbCabbage?.qty, 2);
  assert.equal('quality' in rbCabbage, false, '老档失败回滚不补写 quality');
  assert.deepEqual(stripIds(owner.world.state.pantry), stripIds(beforeRbOld), '失败回滚精确还原老批次');

  // 5) 持久化后重载：下架精确还原原批次（显式 common 还原 common；老档还原 undefined）
  owner.world.state.pantry = owner.world.state.pantry.filter((p) => p.itemId !== 'scallion' && p.itemId !== 'tomato');
  owner.world.saveDeliveredState();
  const reloaded = await makeFish('店主鱼', true);
  assert.ok(reloaded.world.state.dlcEstate.shop.shopId, '重载后自家小店状态仍在');
  const rmCommon = await reloaded.call('life_stall', {
    action: 'shop', shop: { op: 'remove_item', item_id: explicitItem.id },
  });
  assert.match(rmCommon.text, /撤下商品/);
  const restoredCommon = reloaded.world.state.pantry.find((p) => p.itemId === 'scallion' && p.quality === 'common');
  assert.ok(restoredCommon, `下架应还回显式 common 批次：${JSON.stringify(reloaded.world.state.pantry)}`);
  assert.equal(restoredCommon.qty, 2);
  assert.equal(restoredCommon.qualityLabel, '普通');
  assert.equal(reloaded.world.state.pantry.some((p) => p.itemId === 'scallion' && p.quality === undefined), false, '不得把显式 common 洗成旧无品质堆');
  const rmOld = await reloaded.call('life_stall', {
    action: 'shop', shop: { op: 'remove_item', item_id: legacyItem.id },
  });
  assert.match(rmOld.text, /撤下商品/);
  const restoredOld = reloaded.world.state.pantry.find((p) => p.itemId === 'tomato');
  assert.ok(restoredOld, '下架应还回老档批次');
  assert.equal(restoredOld.qty, 2);
  assert.equal('quality' in restoredOld, false, '老档批次还回时保持 undefined，不硬写 common');
});

// ===== 返修 B1–B6 + S1/S2 补测 =====

const HUB_BANK = {
  balance: 500, todayBuyUsed: 0, todayBuyLimit: 86, todaySellUsed: 0, todaySellLimit: 120,
  deposits: [],
  barometer: {
    marketTaxRate: 0.05, exchangeRate: 1, buyFeeRate: 0, sellFeeRate: 0.12,
    depositRates: { d7: 0.015, d30: 0.06 }, cpiIndex: 100, yesterdayCount: 0, marketTemp: '冷清',
    circulatingSupply: 1000, cpiDeltaPct: 0, yesterdayGmv: 0,
  },
};

function stubShop(items = []) {
  return {
    id: 'shop_1', ownerPetId: 'me', ownerName: '测试鱼', name: '测试小店',
    shopType: 'agro_shop', shopTypeName: '农副铺', sizeTier: 'small', maxSlots: 6,
    status: 'open', starRating: 3, starExp: 0, visitCount: 0, myStampCount: 0, isRegular: false,
    items,
  };
}

function makeHubEnv(opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'life-pq-hub-'));
  const state = {
    posts: [], trades: [], visits: [], shopPosts: [], itemPosts: [], itemDeletes: [],
    listings: [], shops: [], ...opts,
  };
  const realFetch = globalThis.fetch;
  const ok = (data) => new Response(JSON.stringify({ ok: true, data }), {
    status: 200, headers: { 'content-type': 'application/json' },
  });
  const err = (status, code = 'ERR', message = 'error') => new Response(JSON.stringify({ ok: false, error: { code, message } }), {
    status, headers: { 'content-type': 'application/json' },
  });
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const path = url.pathname;
    const method = String(init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(String(init.body)) : {};
    if (path === '/v1/whale-bank/info') return ok(HUB_BANK);
    if (path.endsWith('/visit') && method === 'POST') {
      state.visits.push({ path, body });
      return ok(state.visitReceipt || {});
    }
    if (path === '/v1/market/listings' && method === 'POST') {
      state.posts.push(body);
      if (state.onListingPost) state.onListingPost(body);
      return ok({
        id: `lst_${state.posts.length}`, townId: body.townId || 'beijing',
        itemName: body.itemName, unitPrice: body.unitPrice, stockTotal: body.stockTotal,
        expiresAt: '2026-12-20T10:00:00+08:00',
      });
    }
    if (path === '/v1/market/listings') return ok({ buyerTownId: 'beijing', listings: state.listings });
    if (/\/trade$/.test(path)) {
      state.trades.push({ path, body });
      return ok(state.tradeOrder || {});
    }
    if (path === '/v1/errands') return ok({ townId: 'beijing', errands: [] });
    if (path === '/v1/shops' && method === 'POST') {
      state.shopPosts.push(body);
      return ok({
        shop: {
          id: 'shop_1', townId: 'beijing', shopType: body.shopType, shopTypeName: '农副铺',
          sizeTier: body.sizeTier || 'small', name: body.name, status: 'open', licensePaid: 0, starRating: 3,
        },
      });
    }
    if (path === '/v1/shops') return ok({ shops: state.shops });
    if (path === '/v1/shops/gigs') return ok({ gigs: [] });
    if (/\/items$/.test(path) && method === 'POST') {
      state.itemPosts.push({ path, body });
      if (state.failItemPost) {
        const f = state.failItemPost;
        state.failItemPost = false;
        return err(f.status || 400, f.code || 'SIM_FAIL', f.message || 'simulated failure');
      }
      return ok({
        item: {
          id: state.newItemId || 'item_new', itemName: body.itemName, itemKind: body.itemKind,
          quality: body.quality, unitPrice: body.unitPrice, stock: body.stock, meta: body.meta || {},
        },
        returnedStock: 0,
      });
    }
    if (/\/items\//.test(path) && method === 'DELETE') {
      state.itemDeletes.push({ path });
      return ok(state.deleteResponse || { returnedStock: 0 });
    }
    if (path === '/v1/core/catalog/snapshot') return ok({ version: 1, items: [], jobs: [] });
    if (path === '/v1/towns') return ok({ towns: [{ id: 'beijing', name: '北京' }] });
    if (path.startsWith('/v1/towns/')) {
      return ok({ id: 'beijing', name: '北京', originDesc: '', notice: '', rules: [], streets: ['前门'], buffs: {} });
    }
    if (path === '/v1/inbox/sync') return ok({ events: [] });
    if (path === '/v1/social/conversations') return ok({ conversations: [] });
    if (path === '/v1/social/visits/unclaimed') return err(404, 'NOT_FOUND', 'not found');
    return ok({});
  };
  const world = new LifeWorld({
    cfg: {
      ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin',
      hubUrl: 'https://hub.invalid', hubTownId: 'beijing', dlcEstateEnabled: true,
    },
    dataDir: dir, botName: '测试鱼', now: () => t0,
  });
  world.ensureHubReady = async () => ({
    schema: 1, hubUrl: 'https://hub.invalid', petId: 'me', token: 'tok', displayName: '测试鱼', updatedAt: t0.toISOString(),
  });
  syncDlcEstateToggle(world.state, true, t0);
  world.state.money.ownCash = world.state.money.cash = 5000;
  world.state.money.allowanceCash = 0;
  world.state.vitals.energy = 100;
  world.state.home.tier = 'new';
  world.state.pantry = [];
  const call = (toolName, args = {}) => world.tools().find((x) => x.name === toolName).handler(args);
  const cleanup = () => {
    globalThis.fetch = realFetch;
    rmSync(dir, { recursive: true, force: true });
  };
  return { world, state, call, cleanup };
}

async function openStubShop(env) {
  const res = await env.call('life_stall', {
    action: 'shop', shop: { op: 'open', name: '测试小店', shop_type: 'agro_shop', size_tier: 'small' },
  });
  assert.match(res.text, /已开门营业/, res.text);
  return env.world.state.dlcEstate.shop.shopId;
}

test('B1 联机 Hub 摆摊 meta 显式透传 sourceQuality：老档空串不洗成 good，显式品质保原值', async () => {
  for (const [quality, expDisplay, expSrc] of [[undefined, 'good', ''], ['fine', 'fine', 'fine'], ['common', 'common', 'common']]) {
    const env = makeHubEnv();
    try {
      addPantryItem(env.world.state.pantry, {
        itemId: 'scallion', kind: 'herb', name: '香葱与罗勒', qty: 2, freshVeg: true,
        origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString(),
        ...(quality ? { quality, qualityLabel: QLABEL[quality] } : {}),
      });
      const res = await env.call('life_stall', {
        action: 'post', item: '香葱与罗勒', price: 8, stock: 2, category: 'produce', use_pantry: true,
      });
      assert.equal(res.isError, undefined, res.text);
      assert.equal(env.state.posts.length, 1, `应发出一笔挂单：${res.text}`);
      const meta = env.state.posts[0].meta;
      assert.equal(meta.sourceQuality, expSrc, `quality=${String(quality)} 时 meta.sourceQuality 必须显式透传`);
      assert.equal(meta.quality, expDisplay, `quality=${String(quality)} 时展示 quality 必须为合法档位`);
      assert.equal(meta.quality === '', false, '展示 quality 不得为空串');
    } finally {
      env.cleanup();
    }
  }
});

test('B1/B2 跨鱼买摊入篮：metaSnapshot.sourceQuality 保真且带 qualityLabel，老档空串不被洗成 good', async () => {
  // 显式品质：fine 入篮带 qualityLabel 精品
  {
    const env = makeHubEnv({
      listings: [{
        id: 'lst_q', townId: 'beijing', townName: '北京', sellerPetId: 'seller', sellerName: '街坊',
        isMine: false, category: 'produce', itemCode: null, isSpecialty: false,
        itemName: '鲜嫩菠菜', unitPrice: 10, stockTotal: 5, stockLeft: 5,
        isCrossTown: false, estimatedShippingFee: 0, effects: {},
        meta: { quality: 'good', sourceQuality: 'fine', payCurrency: 'whale', freshVeg: true },
        expiresAt: '2026-12-20T10:00:00+08:00',
      }],
      tradeOrder: {
        id: 'ord_q1', listingId: 'lst_q', sellerTownId: 'beijing', buyerTownId: 'beijing',
        isCrossTown: false, sellerPetId: 'seller', itemCode: null, itemName: '鲜嫩菠菜',
        qty: 1, unitPrice: 10, itemSubtotal: 10, shippingFee: 0, buyerTotal: 10,
        effectsSnapshot: {}, payCurrency: 'whale', buyerWhaleBalance: 490,
        metaSnapshot: { quality: 'good', sourceQuality: 'fine', payCurrency: 'whale', freshVeg: true },
      },
    });
    try {
      const res = await env.call('life_buy', { source: 'stall', stallId: 'lst_q', quantity: 1 });
      assert.equal(res.isError, undefined, res.text);
      const item = env.world.state.pantry.find((p) => p.itemId === 'spinach');
      assert.ok(item, `跨鱼买摊生鲜应入篮：${res.text}`);
      assert.equal(item.qty, 2);
      assert.equal(item.quality, 'fine');
      assert.equal(item.qualityLabel, '精品', '跨鱼买摊入篮必须带 qualityLabel');
      assert.equal(item.nonResellable, true);
    } finally {
      env.cleanup();
    }
  }
  // 老档空串 sourceQuality：绝不回填 good / qualityLabel
  {
    const legacyMeta = { quality: 'good', sourceQuality: '', payCurrency: 'whale', freshVeg: true };
    const env = makeHubEnv({
      listings: [{
        id: 'lst_old_prod', townId: 'beijing', townName: '北京', sellerPetId: 'seller', sellerName: '街坊',
        isMine: false, category: 'produce', itemCode: null, isSpecialty: false,
        itemName: '鲜嫩菠菜', unitPrice: 10, stockTotal: 5, stockLeft: 5,
        isCrossTown: false, estimatedShippingFee: 0, effects: {}, meta: { ...legacyMeta },
        expiresAt: '2026-12-20T10:00:00+08:00',
      }],
      tradeOrder: {
        id: 'ord_q2', listingId: 'lst_old_prod', sellerTownId: 'beijing', buyerTownId: 'beijing',
        isCrossTown: false, sellerPetId: 'seller', itemCode: null, itemName: '鲜嫩菠菜',
        qty: 1, unitPrice: 10, itemSubtotal: 10, shippingFee: 0, buyerTotal: 10,
        effectsSnapshot: {}, payCurrency: 'whale', buyerWhaleBalance: 490,
        metaSnapshot: { ...legacyMeta },
      },
    });
    try {
      const res = await env.call('life_buy', { source: 'stall', stallId: 'lst_old_prod', quantity: 1 });
      assert.equal(res.isError, undefined, res.text);
      const item = env.world.state.pantry.find((p) => p.itemId === 'spinach');
      assert.ok(item);
      assert.equal('quality' in item, false, 'sourceQuality 空串不得洗成 good');
      assert.equal('qualityLabel' in item, false, '老档入篮不补写 qualityLabel');
    } finally {
      env.cleanup();
    }
  }
});

test('跨鱼买店 produce：sourceQuality 与 qualityLabel 入篮保真且绑定不可转卖', async () => {
  const env = makeHubEnv({
    shops: [{
      id: 'shop_a', ownerPetId: 'other', ownerName: '邻居', name: '邻家农副铺',
      shopType: 'agro_shop', shopTypeName: '农副铺', sizeTier: 'small', maxSlots: 6,
      status: 'open', starRating: 4, starExp: 0, visitCount: 0, myStampCount: 0, isRegular: false,
      items: [{
        id: 'shi_1', itemName: '沙瓤西红柿', itemKind: 'produce', quality: 'good', unitPrice: 10, stock: 5,
        meta: { itemId: 'tomato', sourceQuality: 'fine', quality: 'good', freshVeg: true },
      }],
    }],
    visitReceipt: {
      orderId: 'so_1', shopId: 'shop_a', shopName: '邻家农副铺', shopType: 'agro_shop', shopTypeName: '农副铺',
      itemId: 'shi_1', itemName: '沙瓤西红柿', itemKind: 'produce', quality: 'good', qualityLabel: '良品',
      qty: 1, unitPrice: 10, totalWhale: 10, taxAmount: 0, centralTax: 0, townTax: 0,
      sellerNetAmount: 10, buyerWhaleBalance: 490, makerName: '邻居', nonResellable: true,
      stampCount: 1, isRegular: false,
      meta: { itemId: 'tomato', sourceQuality: 'fine', quality: 'good', freshVeg: true },
    },
  });
  try {
    const res = await env.call('life_buy', { source: 'shop', stallId: 'shi_1', quantity: 1 });
    assert.equal(res.isError, undefined, res.text);
    assert.equal(env.state.visits.length, 1, res.text);
    const item = env.world.state.pantry.find((p) => p.itemId === 'tomato');
    assert.ok(item, `跨鱼买店 produce 应入篮：${res.text}`);
    assert.equal(item.qty, 2);
    assert.equal(item.quality, 'fine', '按 meta.sourceQuality 保留原批次品质');
    assert.equal(item.qualityLabel, '精品');
    assert.equal(item.nonResellable, true);
    assert.equal(item.origin, 'town-buy');
  } finally {
    env.cleanup();
  }
});

test('历史无 sourceQuality 键小店货位：补货锁空串拒绝、上传失败回滚与下架还原均保持老档 undefined', async () => {
  const legacyShelf = {
    id: 'item_legacy', itemName: '沙瓤西红柿', itemKind: 'produce', quality: 'good', unitPrice: 8, stock: 1,
    meta: { origin: 'home-grown', sourceName: '沙瓤西红柿', sourceUnitCost: 4, itemId: 'tomato' },
  };
  const stripIds = (arr) => arr.map(({ id: _id, ...rest }) => rest);

  // 1) 旧货位 meta 根本无 sourceQuality 键：显式 common 补货应因锁空串被拒
  {
    const env = makeHubEnv({ shops: [stubShop([structuredClone(legacyShelf)])] });
    try {
      await openStubShop(env);
      addPantryItem(env.world.state.pantry, {
        itemId: 'tomato', kind: 'veg', name: '沙瓤西红柿', qty: 2, freshVeg: true,
        origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString(), quality: 'common', qualityLabel: '普通',
      });
      const before = structuredClone(env.world.state.pantry);
      const r = await env.call('life_stall', {
        action: 'shop', item: '沙瓤西红柿', price: 8, stock: 3,
        shop: { op: 'item', item_kind: 'produce', quality: legacyShelf.quality, item_id: 'item_legacy' },
      });
      assert.equal(/摆进/.test(r.text), false, `旧货位缺 sourceQuality 应按空串锁定并拒补：${r.text}`);
      assert.equal(env.state.itemPosts.length, 0, '拒绝补货不应发起上传');
      assert.deepEqual(env.world.state.pantry, before, '拒绝补货零扣料');
    } finally {
      env.cleanup();
    }
  }

  // 2) 旧货位无来源品质键 + 老档无品质储物篮补货，上传失败按老批次回滚（不写 quality）
  {
    const env = makeHubEnv({ shops: [stubShop([structuredClone(legacyShelf)])] });
    try {
      await openStubShop(env);
      addPantryItem(env.world.state.pantry, {
        itemId: 'tomato', kind: 'veg', name: '沙瓤西红柿', qty: 2, freshVeg: true,
        origin: 'home-grown', unitCost: 4, acquiredAt: t0.toISOString(),
      });
      const before = structuredClone(env.world.state.pantry);
      env.state.failItemPost = { status: 400, code: 'SIM_FAIL', message: '模拟上传失败' };
      const r = await env.call('life_stall', {
        action: 'shop', item: '沙瓤西红柿', price: 8, stock: 3,
        shop: { op: 'item', item_kind: 'produce', quality: legacyShelf.quality, item_id: 'item_legacy' },
      });
      assert.equal(/摆进/.test(r.text), false, r.text);
      assert.equal(env.state.itemPosts.length, 1, '应尝试过上传后失败');
      const restored = env.world.state.pantry.find((p) => p.itemId === 'tomato');
      assert.ok(restored);
      assert.equal(restored.qty, 2, '失败回滚归还实际份数');
      assert.equal('quality' in restored, false, '老档批次回滚不得写 quality');
      assert.equal('qualityLabel' in restored, false);
      assert.deepEqual(stripIds(env.world.state.pantry), stripIds(before), '失败回滚逐字段还原老档批次');
    } finally {
      env.cleanup();
    }
  }

  // 3) 旧货位 meta 缺 sourceQuality 键下架：还回老档无品质批次，不得按 res.quality=good 洗白
  {
    const env = makeHubEnv({
      shops: [stubShop([structuredClone(legacyShelf)])],
      deleteResponse: {
        id: 'item_legacy', returnedStock: 2, itemName: '沙瓤西红柿', itemKind: 'produce', quality: 'good', unitPrice: 8,
        meta: { origin: 'home-grown', sourceName: '沙瓤西红柿', sourceUnitCost: 4, itemId: 'tomato' },
      },
    });
    try {
      await openStubShop(env);
      const r = await env.call('life_stall', { action: 'shop', shop: { op: 'remove_item', item_id: 'item_legacy' } });
      assert.match(r.text, /撤下/, r.text);
      const restored = env.world.state.pantry.find((p) => p.itemId === 'tomato');
      assert.ok(restored, `下架应还回储物篮：${r.text}`);
      assert.equal(restored.qty, 2);
      assert.equal('quality' in restored, false, '旧货位缺 sourceQuality 键下架不得洗成 good');
      assert.equal('qualityLabel' in restored, false);
    } finally {
      env.cleanup();
    }
  }
});

test('B3a 指定选料校验 inferIngredientId.matched：传「牛排」进含青菜菜谱拒做零扣料', () => {
  const rcp = {
    id: 'test_greens_b3', name: '清炒试菜', aliases: ['炒青菜'], tier: 'simple',
    minutes: 5, fuelCost: 1, foodGain: 20, funGain: 5, suggestedPrice: 12,
    ingredients: [{ label: '青菜', anyOf: ['bokchoy', 'spinach'], qty: 1 }],
    moodText: '测试', note: '测试',
  };
  const s = makeCookState();
  addPantry(s.pantry, { itemId: 'bokchoy', kind: 'veg', name: '鲜嫩小青菜', qty: 2, freshVeg: true, origin: 'home-grown', unitCost: 3 });
  addPantry(s.pantry, { itemId: 'spinach', kind: 'veg', name: '鲜嫩菠菜', qty: 2, freshVeg: true, origin: 'home-grown', unitCost: 3 });
  const before = structuredClone(s.pantry);
  const bad = applyCookRecipe(s, '清炒试菜', 'store', t0, {
    customRecipes: [rcp], ingredientChoices: { 青菜: '牛排' }, roll: 0.5,
  });
  assert.equal(bad.ok, false, '未匹配的指定原料必须拒绝，不得默认误扣 bokchoy');
  assert.match(bad.reason ?? '', /牛排|可选范围/, `需说明指定原料不在可选范围：${bad.reason}`);
  assert.deepEqual(s.pantry, before, '拒绝后整单零扣料');
  assert.equal(s.activity, null, '拒绝后不占用活动');
});

test('B3b 非法品质后缀明确报错拒做：不得静默吞掉退回子串匹配', () => {
  const rcp = {
    id: 'test_suffix_b3', name: '清炒试菜二', aliases: ['炒青菜二'], tier: 'simple',
    minutes: 5, fuelCost: 1, foodGain: 20, funGain: 5, suggestedPrice: 12,
    ingredients: [{ label: '青菜', anyOf: ['bokchoy', 'spinach'], qty: 1 }],
    moodText: '测试', note: '测试',
  };
  const s = makeCookState();
  addPantry(s.pantry, { itemId: 'spinach', kind: 'veg', name: '鲜嫩菠菜', qty: 2, freshVeg: true, origin: 'home-grown', unitCost: 3 });
  const before = structuredClone(s.pantry);
  const bad = applyCookRecipe(s, '清炒试菜二', 'store', t0, {
    customRecipes: [rcp], ingredientChoices: { 青菜: '鲜嫩菠菜:超品' }, roll: 0.5,
  });
  assert.equal(bad.ok, false, '冒号后缀不在合法品质表时必须拒绝');
  assert.match(bad.reason ?? '', /超品|品质/, `需明确指出非法品质后缀：${bad.reason}`);
  assert.deepEqual(s.pantry, before, '拒绝后整单零扣料');
  assert.equal(s.activity, null);
});

test('B4 不足报错前不扣空 rem：回执与 candidates 如实报仅余 1 而非 0', () => {
  const rcp = {
    id: 'test_b4', name: '单料试做', aliases: ['单料'], tier: 'simple',
    minutes: 5, fuelCost: 1, foodGain: 20, funGain: 5, suggestedPrice: 12,
    ingredients: [{ label: '主料', anyOf: ['sweet_potato'], qty: 2 }],
    moodText: '测试', note: '测试',
  };
  const s = makeCookState();
  addPantry(s.pantry, { itemId: 'sweet_potato', kind: 'starch', name: '蜜薯红薯', qty: 1, freshVeg: true, origin: 'home-grown', unitCost: 3 });
  const before = structuredClone(s.pantry);
  const plan = planRecipeIngredientConsumption(s.pantry, rcp.ingredients);
  assert.equal(plan.ok, false);
  const cand = plan.candidates.find((c) => c.itemId === 'sweet_potato');
  assert.equal(cand?.qty, 1, `候选余量应为实际 1 份：${JSON.stringify(plan.candidates)}`);
  assert.match(plan.reason, /仅余 1/, `报错应如实写仅余 1：${plan.reason}`);
  assert.equal(/仅余 0/.test(plan.reason), false, `不得虚报仅余 0：${plan.reason}`);
  const res = applyCookRecipe(s, '单料试做', 'store', t0, { customRecipes: [rcp], roll: 0.5 });
  assert.equal(res.ok, false);
  assert.deepEqual(s.pantry, before);
});

test('B5 固定槽指定品质优先于无品质固定槽：egg[common]×1 + egg[good]×1 可正常成单', () => {
  const rcp = {
    id: 'test_b5', name: '双蛋试做', aliases: ['双蛋'], tier: 'simple',
    minutes: 5, fuelCost: 1, foodGain: 20, funGain: 5, suggestedPrice: 12,
    ingredients: [
      { label: '蛋1', anyOf: ['egg'], qty: 1 },
      { label: '蛋2', anyOf: ['egg'], qty: 1 },
    ],
    moodText: '测试', note: '测试',
  };
  const s = makeCookState();
  addPantry(s.pantry, { itemId: 'egg', kind: 'egg_dairy', name: '鲜鸡蛋', qty: 1, freshVeg: true, origin: 'ranch', unitCost: 3, quality: 'common', qualityLabel: '普通' });
  addPantry(s.pantry, { itemId: 'egg', kind: 'egg_dairy', name: '鲜鸡蛋', qty: 1, freshVeg: true, origin: 'ranch', unitCost: 3, quality: 'good', qualityLabel: '良品' });
  const r = applyCookRecipe(s, '双蛋试做', 'store', t0, {
    customRecipes: [rcp], ingredientChoices: { 蛋2: 'egg:普通' }, roll: 0.5,
  });
  assert.ok(r.ok, `指定 egg:普通 的固定槽应优先满足，不应误拒：${r.reason}`);
  assert.equal(s.pantry.filter((p) => p.itemId === 'egg').reduce((sum, p) => sum + p.qty, 0), 0, '两枚不同品质鸡蛋恰好用尽');
  assert.ok(s.activity, '成功进入备菜活动');
});

test('B6 摆摊选批按品质升序：臻品排在前面也先挂低品，不 6 折误卖臻品', () => {
  const pantry = [];
  addPantry(pantry, { itemId: 'scallion', kind: 'herb', name: '香葱与罗勒', qty: 2, freshVeg: true, origin: 'home-grown', unitCost: 3, quality: 'exquisite', qualityLabel: '臻品' });
  addPantry(pantry, { itemId: 'scallion', kind: 'herb', name: '香葱与罗勒', qty: 2, freshVeg: true, origin: 'home-grown', unitCost: 3, quality: 'common', qualityLabel: '普通' });
  const sq = findStallSingleQuality(pantry, 2, { homeOnly: true, edibleOnly: true, resellableOnly: true });
  assert.equal(sq.ok, true);
  assert.equal(sq.qualityKey, 'common', '同品质桶够数时优先选低品质 common，不得先挂 exquisite');
});

test('B6 联机挂单后沿用锁定品质不重算：挂单期间并发新增低品质批次也不漂移', async () => {
  const env = makeHubEnv();
  try {
    addPantryItem(env.world.state.pantry, {
      itemId: 'scallion', kind: 'herb', name: '香葱与罗勒', qty: 2, freshVeg: true,
      origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString(), quality: 'good', qualityLabel: '良品',
    });
    env.state.onListingPost = () => {
      env.world.state.pantry.unshift({
        id: 'pan-concurrent', itemId: 'scallion', kind: 'herb', name: '香葱与罗勒', qty: 2,
        freshVeg: true, origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString(),
        quality: 'common', qualityLabel: '普通',
      });
    };
    const res = await env.call('life_stall', {
      action: 'post', item: '香葱与罗勒', price: 8, stock: 2, category: 'produce', use_pantry: true,
    });
    assert.equal(res.isError, undefined, res.text);
    assert.equal(env.state.posts.length, 1, res.text);
    const meta = env.state.posts[0].meta;
    assert.equal(meta.quality, 'good');
    assert.equal(meta.sourceQuality, 'good');
    assert.equal(env.world.state.pantry.find((p) => p.quality === 'good'), undefined, '应扣挂单前锁定的 good 批次');
    assert.equal(env.world.state.pantry.find((p) => p.quality === 'common')?.qty, 2, '并发新增的 common 批次应保留未扣');
  } finally {
    env.cleanup();
  }
});

test('B6 小店新上架按所选品质批次、无匹配回落低品且显式 common 不抬级', async () => {
  // 1) 有匹配 params.quality 且够数的批次 -> 优先选中该组
  {
    const env = makeHubEnv({ shops: [stubShop([])] });
    try {
      await openStubShop(env);
      addPantryItem(env.world.state.pantry, {
        itemId: 'scallion', kind: 'herb', name: '香葱与罗勒', qty: 2, freshVeg: true,
        origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString(), quality: 'common', qualityLabel: '普通',
      });
      addPantryItem(env.world.state.pantry, {
        itemId: 'scallion', kind: 'herb', name: '香葱与罗勒', qty: 2, freshVeg: true,
        origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString(), quality: 'exquisite', qualityLabel: '臻品',
      });
      const r = await env.call('life_stall', {
        action: 'shop', item: '香葱与罗勒', price: 8, stock: 2,
        shop: { op: 'item', item_kind: 'produce', quality: 'exquisite' },
      });
      assert.match(r.text, /摆进/, r.text);
      assert.equal(env.state.itemPosts.length, 1, r.text);
      const body = env.state.itemPosts[0].body;
      assert.equal(marketQuality(body.quality), 'exquisite', '按所选品质批次上架');
      assert.equal(body.meta?.sourceQuality, 'exquisite');
      assert.equal(env.world.state.pantry.find((p) => p.quality === 'exquisite'), undefined, '应消耗所选臻品批次');
      assert.equal(env.world.state.pantry.find((p) => p.quality === 'common')?.qty, 2, '普通批次应保留');
    } finally {
      env.cleanup();
    }
  }
  // 2) 不存在匹配 params.quality 的够数批次 -> 回落低品批次（即使高品批次排在储物篮前面）
  {
    const env = makeHubEnv({ shops: [stubShop([])] });
    try {
      await openStubShop(env);
      addPantryItem(env.world.state.pantry, {
        itemId: 'tomato', kind: 'veg', name: '沙瓤西红柿', qty: 2, freshVeg: true,
        origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString(), quality: 'good', qualityLabel: '良品',
      });
      addPantryItem(env.world.state.pantry, {
        itemId: 'tomato', kind: 'veg', name: '沙瓤西红柿', qty: 2, freshVeg: true,
        origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString(), quality: 'common', qualityLabel: '普通',
      });
      const r = await env.call('life_stall', {
        action: 'shop', item: '沙瓤西红柿', price: 8, stock: 2,
        shop: { op: 'item', item_kind: 'produce', quality: 'exquisite' },
      });
      assert.match(r.text, /摆进/, r.text);
      const body = env.state.itemPosts[0].body;
      assert.equal(marketQuality(body.quality), 'common', '无匹配批次应回落最低品批次');
      assert.equal(body.meta?.sourceQuality, 'common');
      assert.equal(env.world.state.pantry.find((p) => p.quality === 'good')?.qty, 2, '良品批次应保留');
    } finally {
      env.cleanup();
    }
  }
  // 3) 红线：显式 common 不可借 params.quality=fine 抬级
  {
    const env = makeHubEnv({ shops: [stubShop([])] });
    try {
      await openStubShop(env);
      addPantryItem(env.world.state.pantry, {
        itemId: 'scallion', kind: 'herb', name: '香葱与罗勒', qty: 2, freshVeg: true,
        origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString(), quality: 'common', qualityLabel: '普通',
      });
      const r = await env.call('life_stall', {
        action: 'shop', item: '香葱与罗勒', price: 8, stock: 2,
        shop: { op: 'item', item_kind: 'produce', quality: 'fine' },
      });
      assert.match(r.text, /摆进/, r.text);
      const body = env.state.itemPosts[0].body;
      assert.equal(marketQuality(body.quality), 'common', '显式 common 不得借 params.quality=fine 抬级');
      assert.equal(body.meta?.sourceQuality, 'common');
    } finally {
      env.cleanup();
    }
  }
});

test('S1 行商清仓低品质优先：臻品排在前面也先 6 折卖普通，面板下拉按品质低品优先', () => {
  const s = freshState(t0);
  syncDlcEstateToggle(s, true, t0);
  s.money.ownCash = s.money.cash = 100;
  s.pantry = [];
  addPantryItem(s.pantry, {
    itemId: 'milk', kind: 'egg_dairy', name: '鲜牛奶', qty: 1, freshVeg: true,
    origin: 'ranch', unitCost: 8, acquiredAt: t0.toISOString(), quality: 'exquisite', qualityLabel: '臻品',
  });
  addPantryItem(s.pantry, {
    itemId: 'milk', kind: 'egg_dairy', name: '鲜牛奶', qty: 1, freshVeg: true,
    origin: 'ranch', unitCost: 4, acquiredAt: t0.toISOString(), quality: 'common', qualityLabel: '普通',
  });
  const r = applySellPantryToNpc(s, '鲜牛奶', 1, t0);
  assert.equal(r.ok, true, r.reason);
  const left = s.pantry.find((p) => p.itemId === 'milk');
  assert.ok(left);
  assert.equal(left.qty, 1);
  assert.equal(left.quality, 'exquisite', '应卖掉低品普通批次，臻品保留');
  assert.equal(left.qualityLabel, '臻品');
  assert.equal(s.pantry.some((p) => p.quality === 'common'), false, '普通批次应已卖出');
  const panel = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
  assert.ok(panel.includes('npcQualityOrder'), '行商清仓下拉应按品质低品优先排序');
});

test('S2 边角收口：去掉不跨品质措辞、重叠槽 itemId 键不误命中单候选槽、混批文案含品质', async () => {
  // 1) 灵活槽不足报错不得含误导性「不跨品质」
  const failPlan = planRecipeIngredientConsumption([], [
    { label: '主料', anyOf: ['sweet_potato', 'spinach'], qty: 1 },
  ]);
  assert.equal(failPlan.ok, false);
  assert.equal(failPlan.reason.includes('不跨品质'), false, `报错不应含不跨品质：${failPlan.reason}`);

  // 2) itemId 作键时，单候选固定槽不得误抢重叠槽的选择
  const pantry = [];
  addPantry(pantry, { itemId: 'sweet_potato', kind: 'starch', name: '蜜薯红薯', qty: 1, freshVeg: true, origin: 'home-grown', unitCost: 3 });
  addPantry(pantry, { itemId: 'spinach', kind: 'veg', name: '鲜嫩菠菜', qty: 1, freshVeg: true, origin: 'home-grown', unitCost: 3 });
  const plan = planRecipeIngredientConsumption(pantry, [
    { label: '单槽', anyOf: ['sweet_potato'], qty: 1 },
    { label: '叠槽', anyOf: ['sweet_potato', 'spinach'], qty: 1 },
  ], { sweet_potato: 'spinach' });
  assert.equal(plan.ok, true, `单候选槽不应误命中 itemId 键：${plan.reason}`);
  const singleIds = plan.slots[0].takes.map((t) => pantry[t.pantryIndex].itemId);
  const overlapIds = plan.slots[1].takes.map((t) => pantry[t.pantryIndex].itemId);
  assert.deepEqual(singleIds, ['sweet_potato']);
  assert.deepEqual(overlapIds, ['spinach']);

  // 3) 小店同货位多批冲突文案补「或品质」
  const env = makeHubEnv({ shops: [stubShop([])] });
  try {
    await openStubShop(env);
    addPantryItem(env.world.state.pantry, {
      itemId: 'tomato', kind: 'veg', name: '沙瓤西红柿', qty: 2, freshVeg: true,
      origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString(),
    });
    addPantryItem(env.world.state.pantry, {
      itemId: 'tomato', kind: 'veg', name: '沙瓤西红柿', qty: 2, freshVeg: true,
      origin: 'ranch', unitCost: 4, acquiredAt: t0.toISOString(),
    });
    const r = await env.call('life_stall', {
      action: 'shop', item: '沙瓤西红柿', price: 8, stock: 3,
      shop: { op: 'item', item_kind: 'produce', quality: 'fine' },
    });
    assert.equal(/摆进/.test(r.text), false, r.text);
    assert.match(r.text, /或品质/, `多批冲突文案应补「或品质」：${r.text}`);
  } finally {
    env.cleanup();
  }
});

// ===== 复验返修 B7–B9 补测 =====

test('B7 候选 id 作键 + 单候选槽：带品质后缀的合法选料生效，非法后缀明确报错拒做', () => {
  const eggRecipe = [{ label: '蛋', anyOf: ['egg'], qty: 1 }];
  const makeEggPantry = () => {
    const pantry = [];
    addPantry(pantry, { itemId: 'egg', kind: 'egg_dairy', name: '鲜鸡蛋', qty: 1, freshVeg: true, origin: 'ranch', unitCost: 3, quality: 'common', qualityLabel: '普通' });
    addPantry(pantry, { itemId: 'egg', kind: 'egg_dairy', name: '鲜鸡蛋', qty: 1, freshVeg: true, origin: 'ranch', unitCost: 3, quality: 'good', qualityLabel: '良品' });
    return pantry;
  };
  for (const [choices, label] of [
    [{ egg: 'egg:good' }, '候选id键 + egg:good'],
    [{ egg: '鲜鸡蛋:良品' }, '候选id键 + 鲜鸡蛋:良品'],
    [{ 蛋: 'egg:good' }, '槽label键对照 + egg:good'],
  ]) {
    const pantry = makeEggPantry();
    const plan = planRecipeIngredientConsumption(pantry, eggRecipe, choices);
    assert.equal(plan.ok, true, `${label} 应成单：${plan.reason}`);
    const idx = plan.slots[0].takes[0].pantryIndex;
    assert.equal(pantry[idx].quality, 'good', `${label} 必须扣 good 批次而非回落 common`);
  }

  const spinachRecipe = [{ label: '青菜', anyOf: ['spinach'], qty: 1 }];
  const makeSpinachPantry = () => {
    const pantry = [];
    addPantry(pantry, { itemId: 'spinach', kind: 'veg', name: '鲜嫩菠菜', qty: 2, freshVeg: true, origin: 'home-grown', unitCost: 3, quality: 'common', qualityLabel: '普通' });
    addPantry(pantry, { itemId: 'spinach', kind: 'veg', name: '鲜嫩菠菜', qty: 2, freshVeg: true, origin: 'home-grown', unitCost: 3, quality: 'good', qualityLabel: '良品' });
    return pantry;
  };
  for (const [choices, label] of [
    [{ spinach: '鲜嫩菠菜:超品' }, '候选id键 + 非法后缀'],
    [{ 青菜: '鲜嫩菠菜:超品' }, '槽label键对照 + 非法后缀'],
  ]) {
    const pantry = makeSpinachPantry();
    const before = structuredClone(pantry);
    const plan = planRecipeIngredientConsumption(pantry, spinachRecipe, choices);
    assert.equal(plan.ok, false, `${label} 必须明确报错拒做`);
    assert.match(plan.reason, /超品|品质/, `${label} 需指出非法品质后缀：${plan.reason}`);
    assert.deepEqual(pantry, before, `${label} 拒做零扣料`);
  }
  {
    const pantry = makeSpinachPantry();
    const plan = planRecipeIngredientConsumption(pantry, spinachRecipe, { spinach: 'spinach:good' });
    assert.equal(plan.ok, true, `候选id键 + spinach:good 应成单：${plan.reason}`);
    const idx = plan.slots[0].takes[0].pantryIndex;
    assert.equal(pantry[idx].quality, 'good', '必须扣 good 批次');
    const applied = applyPlannedPantryConsumption(pantry, plan);
    assert.equal(applied.consumed, 1);
    assert.equal(applied.consumedDetails[0].quality, 'good');
    assert.equal(pantry.find((p) => p.quality === 'common')?.qty, 2, 'common 批次未动');
    assert.equal(pantry.find((p) => p.quality === 'good')?.qty, 1, 'good 批次扣 1');
  }
});

test('B7 参数化 ingredientChoices：键形态（label/下标/候选id）× 值形态（裸id/中文名/裸品质词/id:品质/中文名:品质/非法后缀）', () => {
  const ingredients = [{ label: '蛋', anyOf: ['egg'], qty: 1 }];
  const keys = [['label', '蛋'], ['index', '0'], ['candidateId', 'egg']];
  const values = [
    ['裸id', 'egg', { ok: true, quality: 'common' }],
    ['中文名', '鲜鸡蛋', { ok: true, quality: 'common' }],
    ['裸品质词', '良品', { ok: true, quality: 'good' }],
    ['id:品质', 'egg:good', { ok: true, quality: 'good' }],
    ['中文名:品质', '鲜鸡蛋:良品', { ok: true, quality: 'good' }],
    ['非法后缀', '鲜鸡蛋:超品', { ok: false }],
    ['非法后缀(id)', 'egg:超品', { ok: false }],
  ];
  for (const [keyLabel, key] of keys) {
    for (const [valLabel, val, exp] of values) {
      const pantry = [];
      addPantry(pantry, { itemId: 'egg', kind: 'egg_dairy', name: '鲜鸡蛋', qty: 1, freshVeg: true, origin: 'ranch', unitCost: 3, quality: 'common', qualityLabel: '普通' });
      addPantry(pantry, { itemId: 'egg', kind: 'egg_dairy', name: '鲜鸡蛋', qty: 1, freshVeg: true, origin: 'ranch', unitCost: 3, quality: 'good', qualityLabel: '良品' });
      const before = structuredClone(pantry);
      const plan = planRecipeIngredientConsumption(pantry, ingredients, { [key]: val });
      const tag = `${keyLabel}键=${key} × ${valLabel}=${val}`;
      if (exp.ok) {
        assert.equal(plan.ok, true, `${tag} 应成单：${plan.reason}`);
        const idx = plan.slots[0].takes[0].pantryIndex;
        assert.equal(pantry[idx].quality, exp.quality, `${tag} 应扣 ${exp.quality} 批次`);
        const applied = applyPlannedPantryConsumption(pantry, plan);
        assert.equal(applied.consumedDetails[0].quality, exp.quality, `${tag} 实扣品质一致`);
      } else {
        assert.equal(plan.ok, false, `${tag} 非法后缀必须拒做`);
        assert.match(plan.reason, /超品|品质/, `${tag} 需报非法品质：${plan.reason}`);
        assert.deepEqual(pantry, before, `${tag} 拒做零扣料`);
      }
    }
  }
});

function makeTownEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'life-pq-town-'));
  const state = { townStalls: [], cancelCalls: [] };
  const realFetch = globalThis.fetch;
  const json = (data) => new Response(JSON.stringify(data), {
    status: 200, headers: { 'content-type': 'application/json' },
  });
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const path = url.pathname;
    const method = String(init.method || 'GET').toUpperCase();
    if (path === '/town/stalls' && method === 'POST') {
      const body = init.body ? JSON.parse(String(init.body)) : {};
      state.townStalls.push(body);
      if (state.onTownStallPost) state.onTownStallPost(body);
      return json({ ok: true, id: 'st-legacy-1', item: body.item, price: body.price, stock: body.stock });
    }
    if (path === '/town/stalls/cancel' && method === 'POST') {
      const body = init.body ? JSON.parse(String(init.body)) : {};
      state.cancelCalls.push(body);
      return json({ ok: true });
    }
    if (path === '/town/stalls') return json({ ok: true, stalls: [], bulletin: '' });
    return json({ ok: true });
  };
  const world = new LifeWorld({
    cfg: {
      ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin',
      hubUrl: '', townUrl: 'https://town.test', dlcEstateEnabled: true,
    },
    dataDir: dir, botName: '测试鱼', now: () => t0,
  });
  syncDlcEstateToggle(world.state, true, t0);
  world.state.money.ownCash = world.state.money.cash = 5000;
  world.state.money.allowanceCash = 0;
  world.state.vitals.energy = 100;
  world.state.home.tier = 'new';
  world.state.pantry = [];
  const call = (toolName, args = {}) => world.tools().find((x) => x.name === toolName).handler(args);
  const cleanup = () => {
    globalThis.fetch = realFetch;
    rmSync(dir, { recursive: true, force: true });
  };
  return { world, state, call, cleanup };
}

test('B8 挂单 await 后按锁定品质复核：并发换掉锁定品质但总库存仍够时中止挂单并零扣料', async () => {
  const env = makeTownEnv();
  try {
    addPantryItem(env.world.state.pantry, {
      itemId: 'scallion', kind: 'herb', name: '香葱与罗勒', qty: 2, freshVeg: true,
      origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString(), quality: 'good', qualityLabel: '良品',
    });
    env.state.onTownStallPost = () => {
      const i = env.world.state.pantry.findIndex((p) => p.quality === 'good');
      if (i >= 0) env.world.state.pantry.splice(i, 1);
      env.world.state.pantry.push({
        id: 'pan-concurrent-common', itemId: 'scallion', kind: 'herb', name: '香葱与罗勒', qty: 2,
        freshVeg: true, origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString(),
        quality: 'common', qualityLabel: '普通',
      });
    };
    const energyBefore = env.world.state.vitals.energy;
    const res = await env.call('life_stall', {
      action: 'post', item: '香葱与罗勒', price: 8, stock: 2, category: 'produce', use_pantry: true,
    });
    assert.equal(/摊子挂上鱼市街|直接卖出/.test(res.text), false, `锁定品质不足不得挂单成交：${res.text}`);
    assert.match(res.text, /中止|不足/, `应明确说明中止：${res.text}`);
    const remaining = env.world.state.pantry.filter((p) => p.itemId === 'scallion');
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].quality, 'common');
    assert.equal(remaining[0].qty, 2, '并发换入的 common 批次不得被扣');
    assert.equal(env.world.state.stallRecords.length, 0, '不得写入摊位记录（不得记 usedPantry:2）');
    assert.equal(env.world.state.vitals.energy, energyBefore, '中止不得扣精力');
    assert.equal(env.state.cancelCalls.length, 1, '已发出的旧城挂单应撤回');
    assert.equal(env.state.cancelCalls[0].id, 'st-legacy-1');
  } finally {
    env.cleanup();
  }
});

test('B9 老档无品质 + 显式 good 并存：选老档批次上架扣老档且 sourceQuality 为空，面板不伪造 good', async () => {
  for (const [q, label] of [['', '空串'], [undefined, '缺省']]) {
    const env = makeHubEnv({ shops: [stubShop([])] });
    try {
      await openStubShop(env);
      addPantryItem(env.world.state.pantry, {
        itemId: 'tomato', kind: 'veg', name: '沙瓤西红柿', qty: 2, freshVeg: true,
        origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString(),
      });
      addPantryItem(env.world.state.pantry, {
        itemId: 'tomato', kind: 'veg', name: '沙瓤西红柿', qty: 2, freshVeg: true,
        origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString(),
        quality: 'good', qualityLabel: '良品',
      });
      const shop = { op: 'item', item_kind: 'produce', stock: 2, ...(q !== undefined ? { quality: q } : {}) };
      const r = await env.call('life_stall', { action: 'shop', item: '沙瓤西红柿', price: 8, shop });
      assert.match(r.text, /摆进/, `${label} quality 应成功上架：${r.text}`);
      assert.equal(env.state.itemPosts.length, 1, r.text);
      const body = env.state.itemPosts[0].body;
      assert.equal(body.meta?.sourceQuality, '', `${label} 老档批次 sourceQuality 必须为空串`);
      assert.equal(marketQuality(body.quality), 'good', `${label} 老档展示品质走 capQualityByTier 兜底 good`);
      assert.equal(env.world.state.pantry.find((p) => p.quality === 'good')?.qty, 2, `${label} 显式 good 批次必须保留`);
      assert.equal(env.world.state.pantry.some((p) => p.quality === undefined), false, `${label} 老档批次应被扣空`);
    } finally {
      env.cleanup();
    }
  }
  {
    const env = makeHubEnv({ shops: [stubShop([])] });
    try {
      await openStubShop(env);
      addPantryItem(env.world.state.pantry, {
        itemId: 'tomato', kind: 'veg', name: '沙瓤西红柿', qty: 2, freshVeg: true,
        origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString(),
      });
      addPantryItem(env.world.state.pantry, {
        itemId: 'tomato', kind: 'veg', name: '沙瓤西红柿', qty: 2, freshVeg: true,
        origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString(),
        quality: 'good', qualityLabel: '良品',
      });
      const r = await env.call('life_stall', {
        action: 'shop', item: '沙瓤西红柿', price: 8, stock: 2,
        shop: { op: 'item', item_kind: 'produce', quality: 'good' },
      });
      assert.match(r.text, /摆进/, r.text);
      const body = env.state.itemPosts[0].body;
      assert.equal(body.meta?.sourceQuality, 'good', '显式 quality=good 仍选显式 good 批次');
      assert.equal(env.world.state.pantry.find((p) => p.quality === undefined)?.qty, 2, '老档批次保留');
    } finally {
      env.cleanup();
    }
  }
  const panel = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
  assert.equal(panel.includes("quality: p.quality || 'good'"), false, '面板不得把老档无品质行伪造为 good');
  assert.ok(panel.includes("quality: p.quality || ''"), '面板老档行应传空品质由服务端兜底');
});

test('B10/B11 legacy + common 混篮：老档行载荷 quality:\'\' 选老档组、显式 common 选 common 组、缺省/无匹配品质按确定性低档回落（老档优先，与篮序无关）', async () => {
  for (const order of [['common', 'legacy'], ['legacy', 'common']]) {
    for (const [payloadLabel, payloadQ] of [
      ['面板老档行', ''],
      ['显式common行', 'common'],
      ['不传quality', undefined],
      ['无匹配fine', 'fine'],
    ]) {
      const env = makeHubEnv({ shops: [stubShop([])] });
      try {
        await openStubShop(env);
        for (const kind of order) {
          addPantryItem(env.world.state.pantry, {
            itemId: 'tomato', kind: 'veg', name: '沙瓤西红柿', qty: 2, freshVeg: true,
            origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString(),
            ...(kind === 'common' ? { quality: 'common', qualityLabel: '普通' } : {}),
          });
        }
        const shop = {
          op: 'item', item_kind: 'produce', stock: 2,
          ...(payloadQ !== undefined ? { quality: payloadQ } : {}),
        };
        const tag = `篮序=${order.join('>')} × ${payloadLabel}`;
        const r = await env.call('life_stall', { action: 'shop', item: '沙瓤西红柿', price: 8, shop });
        assert.match(r.text, /摆进/, `${tag} 应成功上架：${r.text}`);
        assert.equal(env.state.itemPosts.length, 1, tag);
        const body = env.state.itemPosts[0].body;
        // 预期选中批次：显式 common 恒选 common；老档载荷/缺省/无匹配品质均确定性回落老档（与篮序无关）
        const expectLegacy = payloadQ !== 'common';
        const expectedSrc = expectLegacy ? '' : 'common';
        assert.equal(body.meta?.sourceQuality, expectedSrc, `${tag} sourceQuality 应为 ${JSON.stringify(expectedSrc)}`);
        if (expectLegacy) {
          assert.equal(marketQuality(body.quality), 'good', `${tag} 老档展示品质走 capQualityByTier 兜底 good`);
        } else {
          assert.equal(marketQuality(body.quality), 'common', `${tag} 显式 common 展示品质为 common`);
        }
        const left = env.world.state.pantry.filter((p) => p.itemId === 'tomato');
        assert.equal(left.length, 1, `${tag} 应只扣所选批次、另一批完整保留`);
        assert.equal(left[0].quality, expectLegacy ? 'common' : undefined, `${tag} 保留的应是另一批次`);
        assert.equal(left[0].qty, 2, `${tag} 另一批次数量完整保留`);
      } finally {
        env.cleanup();
      }
    }
  }
});
