import assert from 'node:assert/strict';
import { test } from 'node:test';
import { freshState, normalize, applyUseWorkOutput, advance, evaluateStallPlan } from '../src/state.ts';
import { qualityBuff, resolveItemBuffDurationHours } from '../src/item-effects.ts';
import { enrichWorkOutputForUi, addWorkOutputEntry, WORKBENCH_RECIPES } from '../src/recipes.ts';
import { marketQuality, OUTPUT_QUALITY_META } from '../src/town-life.ts';

test('四档时长、面板与实际入槽共用倍率，归档重读不重复放大', () => {
  const now = new Date();
  const wb = WORKBENCH_RECIPES.find(w => w.id === 'wb_tea_grand_tasting_box');
  for (const [key, hours, efficiency] of [['normal',24,0.10],['good',30,0.10],['fine',36,0.11],['masterwork',48,0.12]]) {
    const quality = marketQuality(key);
    assert.equal(resolveItemBuffDurationHours(24, key), hours);
    assert.equal(resolveItemBuffDurationHours(48, quality), hours * 2);
    const state = freshState(now);
    const item = addWorkOutputEntry(state.workOutputs, { jobId: wb.id, jobName: wb.stationLabel, domain: wb.domain,
      name: wb.name, quality, qualityLabel: OUTPUT_QUALITY_META[quality].label, value: 50, createdAt: now.toISOString() });
    const ui = enrichWorkOutputForUi(item);
    assert.equal(ui.buffDurationHours, hours * 2);
    assert.ok(ui.effectSummary.includes(`学识效率 +${efficiency * 100}%`));
    const used = applyUseWorkOutput(state, item.id, 'consume', now);
    assert.ok(used.effectText.includes(ui.buffSummary));
    assert.ok(state.activity && state.activity.id === 'snack_drink', '饮品消费应启动 5 分钟短读条');
    advance(state, new Date(state.activity.until));
    const [buff] = normalize(JSON.parse(JSON.stringify(state)), now).activeItemBuffs;
    assert.equal(buff.modifiers.knowledgeEfficiency, efficiency);
    assert.equal(buff.expiresAtMs - buff.appliedAtMs, hours * 2 * 3600000);
  }
  assert.equal(qualityBuff({ ...wb.effect.buff, modifiers: { craftQualityBonus: 0.21 } }, 'masterwork').modifiers.craftQualityBonus, 0.22);
});

test('相同作品不同来源隔离，重读后仍禁止转卖', () => {
  const now = new Date();
  const state = freshState(now);
  const wb = WORKBENCH_RECIPES[0];
  const base = { jobId: wb.id, jobName: wb.stationLabel, domain: wb.domain, name: wb.name,
    quality: 'exquisite', qualityLabel: '臻品', value: 40, createdAt: now.toISOString() };
  addWorkOutputEntry(state.workOutputs, base);
  const bound = addWorkOutputEntry(state.workOutputs, { ...base, makerName: '邻居', orderId: 'o1', nonResellable: true });
  const reloaded = normalize(JSON.parse(JSON.stringify(state)), now);
  assert.equal(reloaded.workOutputs.length, 2);
  assert.equal(reloaded.workOutputs[1].makerName, '邻居');
  assert.equal(evaluateStallPlan(reloaded, { item: wb.name, workOutputId: bound.id, price: 40, stock: 1 }).ok, false);
});
