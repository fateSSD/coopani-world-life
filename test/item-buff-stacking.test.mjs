import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { advance, freshState, normalize } from '../src/state.ts';
import {
  MAX_ACTIVE_ITEM_BUFFS,
  MAIN_MEAL_SLOT,
  MERGED_GLOBAL_CAPS,
  applyActiveItemBuff,
  computeEffectivePassives,
  normActiveItemBuffs,
} from '../src/item-effects.ts';
import { applyUseWorkOutput } from '../src/recipes.ts';
import { buildUiSnapshotV2 } from '../src/ui-v2.ts';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';

test('1-5. 异类共存、同款刷新、同类不同款互斥、第 5 条上限淘汰与全局封顶', () => {
  const t0 = new Date('2026-12-13T10:00:00+08:00');
  const s = freshState(t0);
  s.workOutputs.push(
    { id: 'w-candle', jobId: 'wb_beeswax_candle', jobName: '茶饮焙香台', domain: 'cooking', name: '苦水玫瑰蜂蜡香薰蜡烛', quality: 'common', qualityLabel: '普通', value: 56, count: 2, createdAt: t0.toISOString() },
    { id: 'w-vinegar', jobId: 'wb_fruit_vinegar', jobName: '茶饮焙香台', domain: 'cooking', name: '杨梅紫葡萄手工果醋', quality: 'common', qualityLabel: '普通', value: 54, count: 3, createdAt: t0.toISOString() },
    { id: 'w-tea', jobId: 'wb_calm_tea', jobName: '茶饮焙香台', domain: 'cooking', name: '薄荷洋甘菊安神茶包', quality: 'common', qualityLabel: '普通', value: 34, count: 1, createdAt: t0.toISOString() },
    { id: 'w-cold', jobId: 'wb_fruit_coldbrew', jobName: '茶饮焙香台', domain: 'cooking', name: '蜜桃蓝莓冷萃果茶', quality: 'common', qualityLabel: '普通', value: 38, count: 1, createdAt: t0.toISOString() },
    { id: 'w-cookie', jobId: 'wb_tea_osmanthus_cookie_tin', jobName: '茶饮焙香台', domain: 'cooking', name: '炭焙桂花黄油曲奇铁盒', quality: 'common', qualityLabel: '普通', value: 108, count: 1, createdAt: t0.toISOString() },
    { id: 'w-pillow', jobId: 'wb_goose_pillow', jobName: '织造手作台', domain: 'craft', name: '鹅绒绵软小抱枕', quality: 'common', qualityLabel: '普通', value: 72, count: 1, createdAt: t0.toISOString() },
  );

  // 1) 异类共存：蜡烛(aroma) 即时 + 果醋/曲奇走短读条完工发 Buff + 抱枕(bedding) 即时
  const completeDrink = (at) => {
    assert.ok(s.activity && s.activity.id === 'snack_drink', '饮品/零食应启动短读条');
    const end = new Date(s.activity.until);
    advance(s, end);
    return end;
  };
  const t1 = new Date(t0.getTime() + 1_000);
  const r1 = applyUseWorkOutput(s, 'w-candle', 'consume', t0);
  assert.equal(r1.ok, true);
  assert.doesNotMatch(r1.effectText, /已替换/);

  const r2 = applyUseWorkOutput(s, 'w-vinegar', 'consume', t1);
  assert.equal(r2.ok, true);
  const end2 = completeDrink(t1);
  assert.doesNotMatch(r2.effectText, /已替换/, '果醋(drink)不得顶掉蜡烛(aroma)；完工才发 Buff');

  const t2 = new Date(end2.getTime() + 1_000);
  const r3 = applyUseWorkOutput(s, 'w-cookie', 'consume', t2);
  assert.equal(r3.ok, true);
  const end3 = completeDrink(t2);
  assert.doesNotMatch(r3.effectText, /已替换/, '曲奇(snack)不得顶掉蜡烛/果醋');

  const t3 = new Date(end3.getTime() + 1_000);
  const r4 = applyUseWorkOutput(s, 'w-pillow', 'consume', t3);
  assert.equal(r4.ok, true);
  assert.doesNotMatch(r4.effectText, /已替换/, '抱枕(bedding)不得顶掉上述三条');

  assert.equal(s.activeItemBuffs.length, MAX_ACTIVE_ITEM_BUFFS);
  assert.deepEqual(
    s.activeItemBuffs.map((b) => b.buffId),
    ['wb_beeswax_candle', 'wb_fruit_vinegar', 'wb_tea_osmanthus_cookie_tin', 'wb_goose_pillow'],
  );

  // 2) 同款刷新：再用一次果醋 -> 仍为 4 条，果醋时长刷新且数值不翻倍
  s.vitals.food = 20;
  const vinegarBefore = s.activeItemBuffs.find((b) => b.buffId === 'wb_fruit_vinegar');
  const t4 = new Date(t3.getTime() + 3_600_000);
  const rDup = applyUseWorkOutput(s, 'w-vinegar', 'consume', t4);
  assert.equal(rDup.ok, true);
  const end4 = completeDrink(t4);
  assert.equal(s.activeItemBuffs.length, 4);
  const vinegarAfter = s.activeItemBuffs.find((b) => b.buffId === 'wb_fruit_vinegar');
  assert.ok(vinegarAfter.expiresAtMs > vinegarBefore.expiresAtMs);
  assert.equal(vinegarAfter.modifiers.decayRelief, vinegarBefore.modifiers.decayRelief);

  // 3) 同类不同款互斥：冷萃果茶(drink) 完工后替换 杨梅果醋(drink)，其余三类不受影响
  const t5 = new Date(end4.getTime() + 3_600_000);
  const rSameKind = applyUseWorkOutput(s, 'w-cold', 'consume', t5);
  assert.equal(rSameKind.ok, true);
  const end5 = completeDrink(t5);
  assert.equal(s.activeItemBuffs.some((b) => b.buffId === 'wb_fruit_vinegar'), false);
  assert.equal(s.activeItemBuffs.some((b) => b.buffId === 'wb_beeswax_candle'), true);

  // 5) 合并封顶：4 条衰减制品叠加后 decayRelief 不超过 0.30
  const passives = computeEffectivePassives(undefined, s.activeItemBuffs, end5.getTime());
  assert.ok(passives.decayRelief <= MERGED_GLOBAL_CAPS.decayRelief);
  assert.ok(passives.nightDecayRelief <= MERGED_GLOBAL_CAPS.decayRelief);

  // 4) 上限淘汰：加入 main_meal 后共 5 条，再加第 5 个不同 stackKey 工坊 Buff (wear_carry) 淘汰最早工坊 Buff (w-candle)，保留 main_meal
  const mealRes = applyActiveItemBuff(s.activeItemBuffs, {
    buffId: 'meal:hotpot', itemId: 'hotpot', itemName: '暖锅', slot: MAIN_MEAL_SLOT, quality: 'fine',
    appliedAtMs: end5.getTime() + 500, expiresAtMs: end5.getTime() + 48 * 3_600_000, modifiers: { decayRelief: 0.2 }, summary: '暖胃',
  }, end5.getTime() + 500);
  assert.equal(mealRes.nextBuffs.length, 5);

  const fifthRes = applyActiveItemBuff(mealRes.nextBuffs, {
    buffId: 'wb_silk_fan', itemId: 'wb_silk_fan', itemName: '团扇', slot: 'wear_carry', quality: 'good',
    appliedAtMs: end5.getTime() + 1000, expiresAtMs: end5.getTime() + 36 * 3_600_000, modifiers: { loadRelief: 0.08 }, summary: '负荷 -8%',
  }, end5.getTime() + 1000);
  assert.equal(fifthRes.replaced?.buffId, 'wb_beeswax_candle');
  assert.equal(fifthRes.nextBuffs.length, 5);
  assert.ok(fifthRes.nextBuffs.some((b) => b.slot === MAIN_MEAL_SLOT));
});

test('6-7. 老存档兼容与幂等迁移：无 stackKey 的同 slot:aroma_drink 条目双留且时间戳不漂移', () => {
  const t0 = new Date('2026-12-13T10:00:00+08:00');
  const nowMs = t0.getTime();
  const legacyRaw = [
    {
      buffId: 'wb_beeswax_candle',
      itemId: 'wb_beeswax_candle',
      itemName: '苦水玫瑰蜂蜡香薰蜡烛',
      slot: 'aroma_drink',
      quality: 'good',
      appliedAtMs: nowMs - 1_000_000,
      expiresAtMs: nowMs + 30 * 3_600_000,
      modifiers: { decayRelief: 0.06 },
      summary: '居家自然衰减 -6%',
    },
    {
      buffId: 'wb_fruit_vinegar',
      itemId: 'wb_fruit_vinegar',
      itemName: '杨梅紫葡萄手工果醋',
      slot: 'aroma_drink',
      quality: 'good',
      appliedAtMs: nowMs - 500_000,
      expiresAtMs: nowMs + 20 * 3_600_000,
      modifiers: { decayRelief: 0.05 },
      summary: '日常基础衰减 -5%',
    },
  ];

  const norm1 = normActiveItemBuffs(legacyRaw, nowMs);
  assert.equal(norm1.length, 2, '旧档两条不同子类 aroma_drink 均应保留');
  assert.equal(norm1[0].stackKey, 'aroma');
  assert.equal(norm1[1].stackKey, 'drink');
  assert.equal(norm1[0].appliedAtMs, legacyRaw[0].appliedAtMs);
  assert.equal(norm1[0].expiresAtMs, legacyRaw[0].expiresAtMs);

  const s = freshState(t0);
  s.activeItemBuffs = JSON.parse(JSON.stringify(legacyRaw));
  const pass1 = normalize(JSON.parse(JSON.stringify(s)), t0);
  const pass2 = normalize(JSON.parse(JSON.stringify(pass1)), t0);
  assert.equal(pass2.activeItemBuffs?.length, 2);
  assert.deepEqual(
    pass2.activeItemBuffs.map((b) => ({ buffId: b.buffId, stackKey: b.stackKey, appliedAtMs: b.appliedAtMs, expiresAtMs: b.expiresAtMs })),
    pass1.activeItemBuffs.map((b) => ({ buffId: b.buffId, stackKey: b.stackKey, appliedAtMs: b.appliedAtMs, expiresAtMs: b.expiresAtMs })),
  );
});

test('8. UI v2 与 life_item_use(mode="list") 完整展示 4 工坊 + 1 正餐共 5 条且不截断', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-buff-ui5-'));
  const t0 = new Date('2026-12-13T10:00:00+08:00');
  const nowMs = t0.getTime();
  try {
    const buffs = [
      { buffId: 'wb_beeswax_candle', itemId: 'wb_beeswax_candle', itemName: '苦水玫瑰蜂蜡香薰蜡烛', slot: 'aroma_drink', stackKey: 'aroma', quality: 'good', appliedAtMs: nowMs + 1, expiresAtMs: nowMs + 36 * 3_600_000, modifiers: { decayRelief: 0.06 }, summary: '衰减 -6%' },
      { buffId: 'wb_fruit_vinegar', itemId: 'wb_fruit_vinegar', itemName: '杨梅紫葡萄手工果醋', slot: 'aroma_drink', stackKey: 'drink', quality: 'good', appliedAtMs: nowMs + 2, expiresAtMs: nowMs + 24 * 3_600_000, modifiers: { decayRelief: 0.05 }, summary: '衰减 -5%' },
      { buffId: 'wb_tea_osmanthus_cookie_tin', itemId: 'wb_tea_osmanthus_cookie_tin', itemName: '炭焙桂花黄油曲奇铁盒', slot: 'aroma_drink', stackKey: 'snack', quality: 'good', appliedAtMs: nowMs + 3, expiresAtMs: nowMs + 48 * 3_600_000, modifiers: { decayRelief: 0.08 }, summary: '衰减 -8%' },
      { buffId: 'wb_goose_pillow', itemId: 'wb_goose_pillow', itemName: '鹅绒绵软小抱枕', slot: 'aroma_drink', stackKey: 'bedding', quality: 'good', appliedAtMs: nowMs + 4, expiresAtMs: nowMs + 48 * 3_600_000, modifiers: { nightDecayRelief: 0.08 }, summary: '夜减 -8%' },
      { buffId: 'meal:stew', itemId: 'stew', itemName: '清蒸肥鳜鱼', slot: MAIN_MEAL_SLOT, quality: 'fine', appliedAtMs: nowMs + 5, expiresAtMs: nowMs + 72 * 3_600_000, modifiers: { decayRelief: 0.15 }, summary: '主菜 -15%' },
    ];

    const ui2 = buildUiSnapshotV2({
      dataDir: dir,
      townName: '兰州',
      streetName: '',
      homeTierLabel: '老小区',
      inTrip: false,
      journeyPhase: 'home',
      journeyCity: '',
      isSleeping: false,
      activeItemBuffs: buffs,
      effectivePassives: { decayRelief: 0.30, loadRelief: 0, knowledgeEfficiency: 0, craftQualityBonus: 0 },
      ownCash: 500,
      allowanceCash: 100,
      totalCash: 600,
      noticeBoard: [],
      homeDecor: { ownedIds: [], placed: {}, honorCabinet: [], photoWallIds: [] },
      now: t0,
    });
    assert.equal(ui2.header.activeBuffs?.length, 5, 'UI v2 header.activeBuffs 不得截断 5 条 Buff');

    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, townUrl: '', weatherMode: 'builtin' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => t0,
    });
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => ({ ...e, blobs: [] }),
      store: {},
      drainPendingEvents: async () => [],
    });
    world.state.activeItemBuffs = buffs;

    const itemTool = world.tools().find((t) => t.name === 'life_item_use');
    const listRes = await itemTool.handler({ mode: 'list' });
    assert.match(listRes.text, /生效中工坊 Buff（4\/4 · 主菜正餐 1\/1）/);
    assert.match(listRes.text, /\[熏香\] 苦水玫瑰蜂蜡香薰蜡烛/);
    assert.match(listRes.text, /\[茶饮\] 杨梅紫葡萄手工果醋/);
    assert.match(listRes.text, /\[点心干粮\] 炭焙桂花黄油曲奇铁盒/);
    assert.match(listRes.text, /\[寝具\] 鹅绒绵软小抱枕/);
    assert.match(listRes.text, /\[主菜正餐\] 清蒸肥鳜鱼/);

    await world.stop?.();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
