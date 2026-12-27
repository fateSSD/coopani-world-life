import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { advance, RECIPES } from '../src/state.ts';
import { FESTIVAL_RECIPES } from '../src/festival-recipes.ts';
import { DLC_CUISINE_RECIPES } from '../src/cuisines.ts';
import { getMergedRecipes, toggleWorkshopPack } from '../src/workshop.ts';
import { resolveRecipeInCatalog } from '../src/recipes.ts';

const HOST = {
  log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
  pushEvent: async (e) => e,
  pushDeferred() {},
  store: {},
  drainPendingEvents: async () => [],
};

async function openExistingWorld(dataDir, nowRef, rnd = () => 0.1) {
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: false, townUrl: '', hubUrl: '', weatherMode: 'builtin' },
    dataDir,
    botName: '验收',
    now: () => new Date(nowRef.value),
    rnd,
  });
  await world.start(HOST);
  const call = async (args) => (await world.tools().find((t) => t.name === 'life_cook').handler(args)).text;
  return { world, call, stop: async () => { await world.stop().catch(() => {}); } };
}

async function bootWorld({ nowIso, dataDir, rnd = () => 0.1 }) {
  const nowRef = { value: new Date(nowIso) };
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: false, townUrl: '', hubUrl: '', weatherMode: 'builtin' },
    dataDir,
    botName: '验收',
    now: () => new Date(nowRef.value),
    rnd,
  });
  await world.start(HOST);
  const tool = () => world.tools().find((t) => t.name === 'life_cook');
  const call = async (args) => (await tool().handler(args)).text;
  return {
    world,
    nowRef,
    call,
    cleanup: async () => {
      await world.stop().catch(() => {});
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

function makePantry(items) {
  return items.map(([itemId, name, qty], i) => ({
    id: `p-${i}`,
    itemId,
    name,
    qty,
    unitCost: 2,
    origin: 'home-grown',
    quality: 'common',
    qualityLabel: '普通',
    acquiredAt: '2027-07-11T00:00:00.000Z',
  }));
}

test('真实存储跨 ID 热吃：个人笔记本成品只认自身 mod ID，官方 ID/同名绝不误扣且完餐身份归个人', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'life-personal-heat-'));
  const ctx = await bootWorld({ nowIso: '2027-07-11T12:00:00+08:00', dataDir });
  try {
    const { world, nowRef, call } = ctx;
    const pid = 'mod:personal_notebook:p1';
    const save = await call({
      action: 'save_custom',
      custom: { id: 'p1', name: '冬至赤豆甜粥', ingredients: [{ id: 'scallion', qty: 1 }], material_cost: 3, sell_price: 12, hunger: 22 },
    });
    assert.match(save, /mod:personal_notebook:p1/);
    world.state.pantry = makePantry([['scallion', '香葱与罗勒', 1]]);
    const made = await call({ action: 'cook', recipe: pid, mode: 'store' });
    assert.match(made, /正在制作中/);
    assert.equal(world.state.activity.pendingCraft.cookedDish.recipeId, pid);
    nowRef.value = new Date(Date.parse(world.state.activity.until) + 1000);
    advance(world.state, nowRef.value);
    assert.equal(world.state.cookedDishes[0].recipeId, pid);
    assert.equal(world.state.cookedDishes[0].qty, 2);
    assert.equal(world.state.cookedDishes[0].customRecipe, true, '命名空间成品应持久标记 customRecipe');
    const baseState = structuredClone(world.state);
    const eatAt = new Date(nowRef.value);

    const runEat = async (dish) => {
      world.state = structuredClone(baseState);
      nowRef.value = eatAt;
      const reply = await call({ action: 'eat_dish', dish });
      return { reply, state: world.state };
    };

    // 用官方 ID / 官方显式 ID 查询：不得扣个人菜，不得归官方身份
    for (const dish of ['fest_ws_redbean_sweet_porridge', 'id:fest_ws_redbean_sweet_porridge']) {
      const { reply, state } = await runEat(dish);
      assert.match(reply, /没找到/, `${dish} 不应命中个人 mod 库存：${reply}`);
      assert.equal(state.cookedDishes[0].qty, 2, `${dish} 拒绝后不得消耗个人成品`);
      assert.equal(state.activity ?? null, null, `${dish} 拒绝后不得开启进食活动`);
      assert.equal(state.activeMealBuff ?? null, null, `${dish} 拒绝后不得改写正餐身份`);
    }

    // 用自身完整 mod ID（裸 ID / 显式 id: 前缀）或库存内唯一完整成品全名查询：只命中个人菜，完餐身份与正餐 buff 仍归个人 ID
    for (const dish of [pid, `id:${pid}`, '冬至赤豆甜粥']) {
      const { reply, state } = await runEat(dish);
      assert.doesNotMatch(reply, /没找到/, `${dish} 应命中个人成品：${reply}`);
      assert.equal(state.cookedDishes[0].qty, 1, `${dish} 应只扣 1 份个人菜`);
      assert.equal(state.activity.pendingMeal.mealBuff.recipeId, pid, `${dish} 待完餐身份应为个人 mod ID`);
      assert.equal(state.activity.pendingMeal.festivalEgg, undefined);
      nowRef.value = new Date(Date.parse(state.activity.until) + 1000);
      advance(state, nowRef.value);
      assert.equal(state.activity ?? null, null);
      assert.equal(state.activeMealBuff.recipeId, pid, `${dish} 完餐后正餐身份必须保持个人 mod ID`);
      assert.equal(state.festivalState ?? null, null);
    }
  } finally {
    await ctx.cleanup();
  }
});

test('同名主显节彩蛋菜：官方 ID 热吃不误扣个人菜/不产 king_figurine；个人 ID 热吃不冒领官方彩蛋；官方成品仍正常触发', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'life-personal-egg-'));
  const ctx = await bootWorld({ nowIso: '2027-01-06T12:00:00+08:00', dataDir, rnd: () => 0.1 });
  try {
    const { world, nowRef, call } = ctx;
    const official = FESTIVAL_RECIPES.find((r) => r.id === 'fest_epiphany_king_cake');
    assert.ok(official);
    const pid = 'mod:personal_notebook:p2';
    const save = await call({
      action: 'save_custom',
      custom: { id: 'p2', name: official.name, ingredients: [{ id: 'scallion', qty: 1 }], material_cost: 3, sell_price: 12, hunger: 22 },
    });
    assert.match(save, /mod:personal_notebook:p2/);
    world.state.pantry = makePantry([['scallion', '香葱与罗勒', 1]]);
    const made = await call({ action: 'cook', recipe: pid, mode: 'store' });
    assert.match(made, /正在制作中/);
    nowRef.value = new Date(Date.parse(world.state.activity.until) + 1000);
    advance(world.state, nowRef.value);
    assert.equal(world.state.cookedDishes[0].recipeId, pid);
    assert.equal(world.state.cookedDishes[0].qty, 2);
    const baseState = structuredClone(world.state);
    const eatAt = new Date(nowRef.value);

    for (const dish of ['id:fest_epiphany_king_cake', 'fest_epiphany_king_cake']) {
      world.state = structuredClone(baseState);
      nowRef.value = eatAt;
      const reply = await call({ action: 'eat_dish', dish });
      assert.match(reply, /没找到/, `${dish} 不得误扣同名个人菜：${reply}`);
      assert.equal(world.state.cookedDishes[0].qty, 2);
      assert.equal(world.state.activity ?? null, null);
      assert.equal(world.state.moodlets.some((m) => m.source === 'fest_epiphany_egg'), false);
    }

    world.state = structuredClone(baseState);
    nowRef.value = eatAt;
    const personalReply = await call({ action: 'eat_dish', dish: pid });
    assert.doesNotMatch(personalReply, /没找到/);
    assert.equal(world.state.cookedDishes[0].qty, 1);
    assert.equal(world.state.activity.pendingMeal.mealBuff.recipeId, pid);
    assert.equal(world.state.activity.pendingMeal.festivalEgg, undefined, '个人 ID 绝不应触发官方节庆彩蛋');
    nowRef.value = new Date(Date.parse(world.state.activity.until) + 1000);
    advance(world.state, nowRef.value);
    assert.equal(world.state.activeMealBuff.recipeId, pid);
    assert.equal(world.state.moodlets.some((m) => m.source === 'fest_epiphany_egg'), false);

    // 正例：官方配方真实成品按显式 ID 热吃仍触发官方彩蛋并归官方身份
    const officialState = structuredClone(baseState);
    officialState.cookedDishes = [{
      id: 'official-egg-dish',
      recipeId: official.id,
      name: official.name,
      qty: 1,
      unitCost: 20,
      foodGain: 40,
      funGain: 12,
      tier: official.tier,
      quality: 'common',
      qualityLabel: '普通',
      cookedAt: eatAt.toISOString(),
    }];
    officialState.activity = undefined;
    officialState.activeMealBuff = undefined;
    officialState.moodlets = [];
    officialState.vitals = { food: 40, energy: 80, clean: 70, fun: 50, social: 70 };
    world.state = officialState;
    nowRef.value = eatAt;
    const officialReply = await call({ action: 'eat_dish', dish: `id:${official.id}` });
    assert.doesNotMatch(officialReply, /没找到/);
    assert.equal(world.state.activity.pendingMeal.mealBuff.recipeId, official.id);
    assert.ok(world.state.activity.pendingMeal.festivalEgg, '官方彩蛋菜热吃应触发节庆彩蛋');
    nowRef.value = new Date(Date.parse(world.state.activity.until) + 1000);
    advance(world.state, nowRef.value);
    assert.equal(world.state.activeMealBuff.recipeId, official.id);
    assert.equal(world.state.moodlets.some((m) => m.source === 'fest_epiphany_egg'), true);
  } finally {
    await ctx.cleanup();
  }
});

test('10 个同名候选（官方 1 + 个人 1 + 工坊 8）：工具拒绝列出全部精确 id，公开 id: 前缀可逐一重选且不丢项', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'life-ten-names-'));
  const modDir = join(dataDir, 'mods', 'myfoods');
  mkdirSync(modDir, { recursive: true });
  writeFileSync(join(modDir, 'manifest.json'), JSON.stringify({
    schemaVersion: 2,
    modId: 'myfoods',
    name: '食谱测试',
    version: '1.0.0',
    author: 'test',
    minCoreVersion: '2.1.13',
    tags: ['recipe'],
    tokenImpact: 0,
  }));
  const sharedName = '冬至赤豆甜粥';
  writeFileSync(join(modDir, 'recipes.json'), JSON.stringify({
    recipes: Array.from({ length: 8 }, (_, i) => ({
      id: `test${i}`,
      name: sharedName,
      kind: 'dish',
      tier: 'simple',
      ingredients: [{ id: 'scallion', qty: 1 }],
      materialCostOwnCash: 2,
      baseSellPrice: 15,
      effects: { hunger: 20, cozy: 3 },
    })),
  }));
  const ctx = await bootWorld({ nowIso: '2027-12-22T12:00:00+08:00', dataDir });
  try {
    const { world, call } = ctx;
    const official = FESTIVAL_RECIPES.find((r) => r.name === sharedName);
    assert.ok(official);
    const pid = 'mod:personal_notebook:p1';
    const saved = await call({
      action: 'save_custom',
      custom: { id: 'p1', name: sharedName, ingredients: [{ id: 'scallion', qty: 1 }], material_cost: 3, sell_price: 12, hunger: 22 },
    });
    assert.match(saved, /mod:personal_notebook:p1/);

    const catalog = getMergedRecipes(
      [...RECIPES, ...DLC_CUISINE_RECIPES, ...FESTIVAL_RECIPES],
      [],
      world.getWorkshopCatalog(),
    ).dishes;
    const hits = resolveRecipeInCatalog(sharedName, catalog);
    assert.equal(hits.status, 'ambiguous');
    assert.equal(hits.candidates.length, 10);
    const ids = hits.candidates.map((c) => c.id);
    assert.ok(ids.includes(official.id));
    assert.ok(ids.includes(pid));
    for (let i = 0; i < 8; i += 1) assert.ok(ids.includes(`mod:myfoods:test${i}`), `缺少工坊候选 test${i}`);

    const pantrySpecs = [['scallion', '香葱与罗勒', 30]];
    for (const ing of official.ingredients) pantrySpecs.push([ing.anyOf[0], ing.label, 5]);
    world.state.pantry = makePantry(pantrySpecs);
    world.state.money.cash = 2000;
    world.state.money.ownCash = 2000;
    world.state.vitals.energy = 90;
    const baseState = structuredClone(world.state);

    const ambiguousReply = await call({ action: 'cook', recipe: sharedName, mode: 'store' });
    assert.match(ambiguousReply, /匹配到多道菜谱/);
    for (const id of ids) {
      assert.ok(ambiguousReply.includes(`id:${id}`), `拒绝信息遗漏精确 id：${id}`);
    }
    assert.equal(world.state.activity ?? null, null);
    assert.deepEqual(world.state.pantry.map((p) => p.qty), baseState.pantry.map((p) => p.qty), '同名拒绝零扣料');

    for (const id of ids) {
      world.state = structuredClone(baseState);
      const reply = await call({ action: 'cook', recipe: `id:${id}`, mode: 'store' });
      assert.match(reply, /正在制作中/, `显式重选 ${id} 应成功：${reply}`);
      assert.equal(world.state.activity.pendingCraft.cookedDish.recipeId, id);
    }
  } finally {
    await ctx.cleanup();
  }
});
