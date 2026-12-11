/**
 * 动手就得花时间（2026-12-11 Mr.Q 报障）。
 *
 * 原话：「现在 life 里做饭吃花时间，但是做饭/做饮品/做东西都不花时间这不合理，
 * 麻烦你把这些时间全加上去并按照做的东西的价值来决定做这个东西具体花多少钱」。
 *
 * ## 改之前
 *
 * · 「做完就吃」那一支占 `recipe.minutes`（55 分钟那类），
 * · 「打包存着」、工坊的「做出来收进作品仓」、工坊的「做出来当场喝掉」——
 *   **三条路一秒都不占**，钱扣了料耗了成品当场到手，她一个下午能做八杯茶再照常去上工。
 *
 * ## 改之后
 *
 * 四条路都走 `beginCraftActivity()`：占住 `minutes`，期间 `isBusy` 生效。
 * 辅料钱按**成品估价 30%** 算（`craftMaterialCostOf`），旧配方里那个数当下限背着。
 *
 * 这条测试守四件事：工坊 store 占时间、工坊 use 占时间、做饭打包占时间、
 * 辅料钱按价值算（低价配料的老配方会涨，不会被压低）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { freshState } = await import('../src/state.ts');
const { applyWorkbenchCraft, applyCookRecipe, craftMaterialCostOf } = await import('../src/recipes.ts');

const T0 = new Date('2026-12-02T10:00:00+08:00');

function ready(now = T0) {
  const s = freshState(now);
  s.vitals.energy = 90;
  s.job.certs = ['茶艺咖啡证'];
  s.skills.cooking = 20;
  s.pantry = [
    { id: 'p-milk', itemId: 'milk', name: '鲜牛奶', qty: 9, origin: 'market', unitCost: 6, acquiredAt: now.toISOString() },
    { id: 'p-tomato', itemId: 'tomato', name: '沙瓤西红柿', qty: 9, origin: 'market', unitCost: 5, acquiredAt: now.toISOString() },
    { id: 'p-egg', itemId: 'egg', name: '鲜鸡蛋', qty: 9, origin: 'home-grown', unitCost: 3, acquiredAt: now.toISOString() },
  ];
  s.money.ownCash = 900;
  s.money.cash = 900;
  return s;
}

test('工坊做进作品仓：占满 minutes，且期间腾不出手', () => {
  const s = ready();
  const r = applyWorkbenchCraft(s, 'wb_tea_spiced_oat_latte', 'store', T0);
  assert.equal(r.ok, true, `该能做：${r.reason}`);
  assert.equal(r.minutes, 30, `该占 30 分钟（配方 minutes），实际 ${r.minutes}`);
  assert.ok(s.activity, '得留下一条活动，否则她下一分钟还能再开一锅');
  assert.equal(s.activity.minutes, 30);
  assert.match(s.activity.label, /肉桂焙香燕麦暖拿铁/);

  // 同一时段再做一杯 → 被 busy 拦下
  const again = applyWorkbenchCraft(s, 'wb_tea_spiced_oat_latte', 'store', T0);
  assert.equal(again.ok, false, '做东西的时候不该还能再做一件');
  assert.match(String(again.reason), /忙/, `该说清在忙：${again.reason}`);
});

test('工坊做完当场喝掉：一样要占时间', () => {
  const s = ready();
  const r = applyWorkbenchCraft(s, 'wb_tea_spiced_oat_latte', 'use', T0);
  assert.equal(r.ok, true, `该能做：${r.reason}`);
  assert.equal(r.minutes, 30);
  assert.ok(s.activity, '喝掉那一支原来一秒钟都不占 —— 这正是反馈里说的「做饮品不花时间」');
});

test('开会做饭打包存着：也占时间（原来只有「做了就吃」才占）', () => {
  const s = ready();
  const r = applyCookRecipe(s, '番茄鸡蛋汤', 'store', T0);
  assert.equal(r.ok, true, `该能做：${r.reason}`);
  assert.equal(r.minutes, 25, `配方写的是 25 分钟，实际 ${r.minutes}`);
  assert.ok(s.activity, '打包那一支原来一秒不占，囤菜格成了绕过时间的捷径');
  assert.match(s.activity.label, /番茄鸡蛋汤/);
});

test('辅料钱按成品估价算：低价配方往上补，不压低任何一项', () => {
  // 安神茶包：估价 34，原来只收 3 元辅料（9%）→ 现在 34×0.3 ≈ 10
  assert.equal(craftMaterialCostOf({ materialCost: 3, suggestedPrice: 34 }), 10);
  // 拿铁：估价 64，原来 16（25%）→ 19
  assert.equal(craftMaterialCostOf({ materialCost: 16, suggestedPrice: 64 }), 19);
  // 高价手工：估价 228，原来 64（28%）→ 68
  assert.equal(craftMaterialCostOf({ materialCost: 64, suggestedPrice: 228 }), 68);
  // 估价缺失（0）→ 退回原值，不瞎算
  assert.equal(craftMaterialCostOf({ materialCost: 7, suggestedPrice: 0 }), 7);
  // 原来就比 30% 贵的配方：按下限走，不会被压价
  assert.equal(craftMaterialCostOf({ materialCost: 99, suggestedPrice: 100 }), 99);

  const s = ready();
  const r = applyWorkbenchCraft(s, 'wb_tea_spiced_oat_latte', 'store', T0);
  assert.equal(r.paid, 19, `扣的得是按价值算出来的那笔，实际 ${r.paid}`);
});
