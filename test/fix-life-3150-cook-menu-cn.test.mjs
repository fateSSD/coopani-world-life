import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { freshState, evaluateRecipe } from '../src/state.ts';
import {
  RECIPES, WORKBENCH_RECIPES, ingredientDisplayName,
} from '../src/recipes.ts';
import { FESTIVAL_RECIPES } from '../src/festival-recipes.ts';

const NOW = new Date('2026-12-27T12:00:00+08:00');

test('原料 ID 全量中文展示名，候选库存不再裸露 bokchoy/mint 等内部 ID', () => {
  assert.equal(ingredientDisplayName('bokchoy'), '鲜嫩小青菜');
  assert.equal(ingredientDisplayName('mint'), '清凉薄荷');
  assert.equal(ingredientDisplayName('chestnut'), '怀柔板栗仁');
  assert.equal(ingredientDisplayName('lily_dry'), '兰州甜百合干');
  assert.equal(ingredientDisplayName('sweet_sauce'), '京式甜面酱');
  assert.equal(ingredientDisplayName('spice_pack'), '花椒料包');
  for (const r of [...RECIPES, ...WORKBENCH_RECIPES, ...FESTIVAL_RECIPES]) {
    for (const ing of r.ingredients || []) {
      for (const id of ing.anyOf) {
        const name = ingredientDisplayName(id);
        assert.ok(name && name !== id, `${r.name} 原料 ${id} 缺中文展示名`);
        assert.doesNotMatch(name, /^[a-z0-9_]+$/i, `原料 ${id} 不得裸英文：${name}`);
      }
    }
  }
  const s = freshState(NOW);
  const dish = RECIPES.find((r) => r.name === '蒜蓉清炒时蔬');
  const ev = evaluateRecipe(s, dish);
  const cands = ev.ingredients[0].candidateStocks;
  assert.ok(cands.length >= 2);
  assert.ok(cands.every((c) => !/^[a-z0-9_]+$/i.test(c.name)), `候选展示不得裸露 ID：${JSON.stringify(cands)}`);
});

test('空仓与有料时 life_cook menu 同时标注总菜谱数与可做数，并与面板一致', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-315-menu-'));
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, townUrl: '', weatherMode: 'builtin' },
    dataDir: dir, botName: '测试鱼', now: () => NOW,
  });
  await world.start({
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e, pushDeferred() {}, store: {}, drainPendingEvents: async () => [],
  });
  try {
    Object.assign(world.state.money, { cash: 500, ownCash: 500, allowanceCash: 0 });
    world.state.vitals.energy = 90;
    world.state.pantry = [];
    const call = (name, args = {}) => world.tools().find((t) => t.name === name).handler(args);
    const snap = async () => (await world.panelInvoke('career', 'snapshot')).career;

    let c = await snap();
    let menu = (await call('life_cook', { action: 'menu' })).text;
    assert.ok(c.recipes.length > 0);
    assert.equal(c.recipes.filter((r) => r.canCook).length, 0);
    assert.match(menu, new RegExp(`菜谱共 ${c.recipes.length} 道，材料齐备可做 0 道：眼下没有材料齐整的菜`));
    assert.doesNotMatch(menu, /现在能开火做/);
    assert.doesNotMatch(menu, /(?:bokchoy|spinach|cabbage|mint|honey|chestnut|sweet_sauce|spice_pack|lily_dry)\s*×/);
    assert.match(menu, /鲜嫩小青菜×0/);
    assert.match(menu, /鲜鸡蛋或青壳鸭蛋\(鲜鸡蛋×0、青壳鸭蛋×0\)/);

    world.state.pantry = [{
      id: 'p1', itemId: 'sweet_potato', name: '蜜薯红薯', qty: 1, kind: 'starch',
      origin: 'home-grown', unitCost: 3, acquiredAt: NOW.toISOString(),
    }];
    c = await snap();
    menu = (await call('life_cook', { action: 'menu' })).text;
    const readyCount = c.recipes.filter((r) => r.canCook).length;
    assert.ok(readyCount >= 1, '放入蜜薯红薯后应至少有 1 道可做');
    assert.match(menu, new RegExp(`菜谱共 ${c.recipes.length} 道，材料齐备可做 ${readyCount} 道：`));
    assert.match(menu, /炭烤红薯/);
    assert.doesNotMatch(menu, /(?:bokchoy|spinach|cabbage|mint|honey|chestnut|sweet_sauce|spice_pack|lily_dry)\s*×/);
  } finally {
    await world.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
});
