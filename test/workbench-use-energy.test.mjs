/**
 * 工坊 `mode="use"`（做完当场喝掉）也得回精（2026-12-11 Mr.Q 转来的反馈）。
 *
 * 原话：「工坊 mode="use" 不触发 energyBoost，回精静默失效」。
 *
 * ## 病根
 *
 * `energyBoost` 只在 `applyUseWorkOutput`（先入作品仓、再 `life_item_use`）里结算。
 * 而 `applyWorkbenchCraft` 的 `mode === 'use'` 绕过了整个取用分支 —— 回执把饱腹、
 * 心情、Buff、娱乐逐项播报，唯独精力没动。玩家没有对照组，只会以为「这杯本来就只回 Buff」。
 *
 * ## 这条测试守三件事
 *
 * 1. `mode="use"` 喝下去 → 精力 +15（未满时），回执里明写；
 * 2. 4 小时冷却内再喝 → 不加精力，但**回执要说清是冷却中**（不许静默）；
 * 3. 本班已经喝过一次 → 同样不加，并说明原因。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { freshState, advance } = await import('../src/state.ts');
const { applyWorkbenchCraft, applyDrinkEnergyBoost } = await import('../src/recipes.ts');

const T0 = new Date('2026-12-01T10:00:00+08:00');

/** 解锁「肉桂焙香燕麦暖拿铁」并按反馈里的现场把状态摆好（精力 34、持茶艺咖啡证）。 */
function ready(now = T0) {
  const s = freshState(now);
  s.vitals.energy = 34;
  s.job.certs = ['茶艺咖啡证'];
  s.skills.cooking = 20;
  s.pantry = [{
    id: 'p-milk', itemId: 'milk', name: '鲜牛奶', qty: 5,
    origin: 'market', unitCost: 6, acquiredAt: now.toISOString(),
  }];
  return s;
}

test('mode="use" 完工发放：精力 34 → 43，回执预览明写回精', () => {
  const s = ready();
  const r = applyWorkbenchCraft(s, 'wb_tea_spiced_oat_latte', 'use', T0);
  assert.equal(r.ok, true, `该能做完：${r.reason}`);
  assert.equal(Math.round(s.vitals.energy), 28, '开工只扣制作精力 6；回精延后到完工');
  assert.match(String(r.effectText ?? ''), /精力回精\+15/, `回执预览得播报：${r.effectText}`);
  assert.ok(!s.drinkEnergyLastAt, '完工前不盖回精冷却章');
  const untilIso = s.activity.until;
  advance(s, new Date(untilIso));
  assert.ok(Math.abs(s.vitals.energy - 41) <= 1, `34 − 6（制作）− 制作期自然衰减 + 15（回精）≈ 41，实际 ${s.vitals.energy}`);
  assert.equal(s.drinkEnergyLastAt, untilIso, '完工触发回精后盖章（存档侧可核）');
});

test('4h 冷却内再喝：不加精力，但必须说清是在冷却', () => {
  const s = ready();
  applyWorkbenchCraft(s, 'wb_tea_spiced_oat_latte', 'use', T0);
  advance(s, new Date(s.activity.until));
  const afterFirst = s.vitals.energy;
  assert.ok(Math.abs(afterFirst - 41) <= 1);

  s.pantry = [{
    id: 'p-milk2', itemId: 'milk', name: '鲜牛奶', qty: 5,
    origin: 'market', unitCost: 6, acquiredAt: T0.toISOString(),
  }];
  const t2 = new Date(T0.getTime() + 60 * 60_000);
  const r2 = applyWorkbenchCraft(s, 'wb_tea_spiced_oat_latte', 'use', t2);
  assert.equal(r2.ok, true, `该能再做一杯：${r2.reason}`);
  assert.match(String(r2.effectText ?? ''), /冷却/, `得说清在冷却：${r2.effectText}`);
  const untilIso = s.activity.until;
  advance(s, new Date(untilIso));
  assert.ok(s.vitals.energy <= afterFirst - 6, '冷却里不加那 15；只扣制作与自然衰减');
});

test('本班已经喝过一次：第二次只享心情与 Buff，并说明原因', () => {
  const now = T0;
  const s = ready(now);
  s.activity = { id: 'work', from: '餐厅', label: '跑堂', until: new Date(now.getTime() + 3 * 3_600_000).toISOString() };
  const r = applyDrinkEnergyBoost(s, { energyBoost: 15 }, now);
  assert.equal(r.gained, 15);
  const again = applyDrinkEnergyBoost(s, { energyBoost: 15 }, new Date(now.getTime() + 5 * 60_000));
  assert.equal(again.gained, 0);
  assert.match(again.note, /本班/, `该说清是本班已用：${again.note}`);
});
