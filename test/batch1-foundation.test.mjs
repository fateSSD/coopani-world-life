import { test } from 'node:test';
import assert from 'node:assert/strict';

const {
  advance,
  applyAct,
  applyAfterglow,
  applyGift,
  applyWork,
  freshState,
  hibernateDlcEstate,
  isAfterglowActive,
  isDlcEstateFrozen,
  moodSummary,
  normalize,
  finishPendingMeal,
  resumeDlcEstate,
  syncDlcEstateToggle,
} = await import('../src/state.ts');
const {
  MAIN_MEAL_SLOT,
  MAX_ACTIVE_ITEM_BUFFS,
  MERGED_GLOBAL_CAPS,
  applyActiveItemBuff,
  buildMainMealBuffSpec,
  computeEffectivePassives,
} = await import('../src/item-effects.ts');
const {
  WORKBENCH_RECIPES,
  applyCookRecipe,
  applyDrinkEnergyBoost,
  applyEatCookedDish,
  buildCareerOverview,
} = await import('../src/recipes.ts');
const { windowSlots, windowText } = await import('../src/whale.ts');
const { buildUiSnapshotV2 } = await import('../src/ui-v2.ts');
const { HOME_DECOR_CATALOG } = await import('../src/home-decor.ts');

const L = (y, mo, d, h, mi = 0) => new Date(y, mo - 1, d, h, mi, 0, 0);

test('1. 内置 DLC 状态与 frozen_at 冬眠平移：停用 72h 后重开零补扣、锚点平移 +72h 且保留熟练度', () => {
  const t0 = L(2026, 12, 10, 10, 0);
  const s = freshState(t0);
  s.coreProficiency = { agriExp: 18.5, ranchExp: 12, agriHours: 9.5, ranchHours: 6 };

  // 初始化开启 DLC，挂上租约/雇员/健康免疫冷却/在职DLC职业/open 小店
  const initRes = syncDlcEstateToggle(s, true, t0);
  assert.equal(initRes.action, 'init');
  assert.equal(isDlcEstateFrozen(s), false);
  const billing0 = new Date(t0.getTime() + 15 * 86_400_000).toISOString();
  const pay0 = new Date(t0.getTime() + 15 * 86_400_000).toISOString();
  const cd0 = new Date(t0.getTime() + 7 * 86_400_000).toISOString();
  s.dlcEstate.farmLeases.push({
    id: 'lease-1', kind: 'farm', name: '城郊沃土菜地', billingMode: 'annual_monthly',
    startedAt: t0.toISOString(), nextBillingAt: billing0, depositPaid: 120, monthlyRent: 240, status: 'active',
  });
  s.dlcEstate.staffContracts.push({
    id: 'staff-1', role: 'ranch_helper', payPerHalfMonth: 180, startedAt: t0.toISOString(), nextPayAt: pay0, status: 'active',
  });
  s.dlcEstate.animalHealthCooldowns['pen-cow'] = cd0;
  s.dlcEstate.shop = { status: 'open', shopType: 'restaurant', name: '胖鱼小馆' };
  s.job.id = 'dlc_shopkeeper';
  s.job.what = '经营胖鱼小馆';
  s.job.daily = 320;

  // 关闭 DLC -> 冻结
  const tFreeze = L(2026, 12, 10, 12, 0);
  const cashBefore = s.money.cash;
  const hRes = syncDlcEstateToggle(s, false, tFreeze);
  assert.equal(hRes.action, 'hibernate');
  assert.equal(isDlcEstateFrozen(s), true);
  assert.equal(s.dlcEstate.frozenAt, tFreeze.toISOString());
  assert.equal(s.dlcEstate.farmLeases[0].status, 'hibernating');
  assert.equal(s.dlcEstate.staffContracts[0].status, 'hibernating');
  assert.equal(s.dlcEstate.shop.status, 'hibernating');
  assert.equal(s.job.id, '');
  assert.equal(s.coreProficiency.agriExp, 18.5);
  assert.equal(s.money.cash, cashBefore, '停用关闭不扣钱');

  // 停用 72h 后重新开启 -> 全部锚点严格平移 +72h
  const tResume = new Date(tFreeze.getTime() + 72 * 3_600_000);
  const rRes = syncDlcEstateToggle(s, true, tResume);
  assert.equal(rRes.action, 'resume');
  assert.equal(rRes.shiftedMs, 72 * 3_600_000);
  assert.equal(isDlcEstateFrozen(s), false);
  assert.equal(Date.parse(s.dlcEstate.farmLeases[0].nextBillingAt) - Date.parse(billing0), 72 * 3_600_000);
  assert.equal(Date.parse(s.dlcEstate.staffContracts[0].nextPayAt) - Date.parse(pay0), 72 * 3_600_000);
  assert.equal(Date.parse(s.dlcEstate.animalHealthCooldowns['pen-cow']) - Date.parse(cd0), 72 * 3_600_000);
  assert.equal(s.dlcEstate.farmLeases[0].status, 'active');
  assert.equal(s.dlcEstate.shop.status, 'open');
  assert.equal(s.job.id, 'dlc_shopkeeper');
  assert.equal(s.dlcEstate.totalFrozenMs, 72 * 3_600_000);

  // 老存档缺省 dlcEstate / coreProficiency 读入后保持兼容不崩溃
  const oldLoaded = normalize({ vitals: s.vitals, money: s.money, home: s.home, job: s.job }, tResume);
  assert.equal(oldLoaded.dlcEstate, undefined);
  assert.equal(syncDlcEstateToggle(oldLoaded, false, tResume).action, 'none');

  // 重复冬眠保持幂等
  hibernateDlcEstate(s, tResume);
  const secondHib = hibernateDlcEstate(s, new Date(tResume.getTime() + 3_600_000));
  assert.equal(secondHib.changed, false);
});

test('2. main_meal 独立第 5 正餐槽位：与 4 个工坊 Buff 共存不互相挤占，严格受 MERGED_GLOBAL_CAPS 钳制', () => {
  const t0 = L(2026, 12, 12, 12, 0);
  const nowMs = t0.getTime();
  let buffs = [];

  // 先装满 4 个工坊互斥槽（drink + media_read + wear_carry + care_agri）
  buffs = applyActiveItemBuff(buffs, {
    buffId: 'wb_fruit_coldbrew', itemId: 'd1', itemName: '冷萃果茶', slot: 'aroma_drink', stackKey: 'drink', quality: 'fine',
    appliedAtMs: nowMs, expiresAtMs: nowMs + 24 * 3_600_000, modifiers: { loadRelief: 0.198 }, summary: '负荷 -19.8%',
  }, nowMs).nextBuffs;
  buffs = applyActiveItemBuff(buffs, {
    buffId: 'wb_book', itemId: 'b1', itemName: '手作书签', slot: 'media_read', quality: 'exquisite',
    appliedAtMs: nowMs + 1000, expiresAtMs: nowMs + 48 * 3_600_000, modifiers: { knowledgeEfficiency: 0.21 }, summary: '学识 +21%',
  }, nowMs + 1000).nextBuffs;
  buffs = applyActiveItemBuff(buffs, {
    buffId: 'wb_fan', itemId: 'f1', itemName: '真丝团扇', slot: 'wear_carry', quality: 'good',
    appliedAtMs: nowMs + 1200, expiresAtMs: nowMs + 30 * 3_600_000, modifiers: { decayRelief: 0.12 }, summary: '衰减 -12%',
  }, nowMs + 1200).nextBuffs;
  buffs = applyActiveItemBuff(buffs, {
    buffId: 'wb_balm', itemId: 'c1', itemName: '护手润膏', slot: 'care_agri', quality: 'good',
    appliedAtMs: nowMs + 1400, expiresAtMs: nowMs + 30 * 3_600_000, modifiers: { craftQualityBonus: 0.05 }, summary: '品质 +5%',
  }, nowMs + 1400).nextBuffs;
  assert.equal(buffs.length, MAX_ACTIVE_ITEM_BUFFS);

  // 写入 3 档宴席 main_meal（滋补炖煮族 · 臻品 96h）：共 5 个生效，不挤掉工坊槽
  const feastSpec = buildMainMealBuffSpec({
    recipeId: 'steamed_mandarin_fish',
    name: '清蒸鲜肥鳜鱼',
    tier: 'feast',
    flavorFamily: 'nourishing_stew',
    quality: 'exquisite',
  });
  assert.equal(feastSpec.slot, MAIN_MEAL_SLOT);
  assert.equal(feastSpec.durationHours, 96);
  assert.equal(feastSpec.modifiers.sleepRegenBonus, 0.12);

  buffs = applyActiveItemBuff(buffs, {
    buffId: feastSpec.buffId, itemId: 'steamed_mandarin_fish', itemName: '清蒸鲜肥鳜鱼',
    slot: MAIN_MEAL_SLOT, quality: 'exquisite', appliedAtMs: nowMs + 2000,
    expiresAtMs: nowMs + 2000 + feastSpec.durationHours * 3_600_000,
    modifiers: feastSpec.modifiers, summary: feastSpec.summary,
  }, nowMs + 2000).nextBuffs;
  assert.equal(buffs.length, 5, '4 个工坊槽 + 1 个 main_meal 共 5 个独立槽位生效');
  assert.ok(buffs.some((b) => b.slot === 'aroma_drink'));
  assert.ok(buffs.some((b) => b.slot === 'media_read'));
  assert.ok(buffs.some((b) => b.slot === 'wear_carry'));
  assert.ok(buffs.some((b) => b.slot === 'care_agri'));
  assert.ok(buffs.some((b) => b.slot === 'main_meal'));

  // 再加入第 5 个不同互斥键工坊 Buff aroma -> 只淘汰最旧工坊槽（coldbrew/drink），不挤掉 main_meal
  const resAroma = applyActiveItemBuff(buffs, {
    buffId: 'wb_beeswax_candle', itemId: 'a1', itemName: '蜂蜡香薰蜡烛', slot: 'aroma_drink', stackKey: 'aroma', quality: 'good',
    appliedAtMs: nowMs + 3000, expiresAtMs: nowMs + 36 * 3_600_000, modifiers: { decayRelief: 0.06 }, summary: '衰减 -6%',
  }, nowMs + 3000);
  assert.equal(resAroma.replaced?.buffId, 'wb_fruit_coldbrew');
  assert.equal(resAroma.nextBuffs.length, 5);
  assert.ok(resAroma.nextBuffs.some((b) => b.slot === 'main_meal'));

  // 叠加满配家具（45 件极限值）后仍严卡 MERGED_GLOBAL_CAPS（30% / 30% / 25% / 22%）
  const fullDecor = {
    ownedIds: HOME_DECOR_CATALOG.map((x) => x.id),
    placed: {},
  };
  const ep = computeEffectivePassives(fullDecor, resAroma.nextBuffs, nowMs + 3000);
  assert.ok(ep.decayRelief <= MERGED_GLOBAL_CAPS.decayRelief);
  assert.ok(ep.loadRelief <= MERGED_GLOBAL_CAPS.loadRelief);
  assert.ok(ep.knowledgeEfficiency <= MERGED_GLOBAL_CAPS.knowledgeEfficiency);
  assert.ok(ep.craftQualityBonus <= MERGED_GLOBAL_CAPS.craftQualityBonus);
  assert.equal(ep.sleepRegenBonus, 0.12);

  // windowSlots 含 1 个 main_meal + 1 个工坊槽时仍可触发路过橱窗
  const slots = windowSlots('pre_study', new Date(nowMs + 3000), {}, false, [
    buffs[0],
    buffs.find((b) => b.slot === 'main_meal'),
  ]);
  assert.deepEqual(slots, ['aroma_drink']);

  // UI v2 顶栏支持透出全部 5 枚 Buff（4 工坊 + 1 正餐）
  const ui2 = buildUiSnapshotV2({
    dataDir: 'mock-data',
    townName: '芦花塘', streetName: '', homeTierLabel: '老小区', inTrip: false, journeyPhase: 'home',
    journeyCity: '', isSleeping: false, activeItemBuffs: resAroma.nextBuffs,
    effectivePassives: {
      decayRelief: ep.decayRelief, loadRelief: ep.loadRelief, knowledgeEfficiency: ep.knowledgeEfficiency,
      craftQualityBonus: ep.craftQualityBonus,
    },
    ownCash: 500, allowanceCash: 200, totalCash: 700,
    noticeBoard: [],
    homeDecor: fullDecor,
    now: t0,
  });
  assert.equal(ui2.header.activeBuffs?.length, 5);

  // 实际下厨/吃成品菜写入新膳食配点 activeMealBuff（1 档家常统一 12h，2..5 点）与只读兼容槽
  const sCook = freshState(t0);
  sCook.vitals.food = 50;
  sCook.pantry.push({ itemId: 'sweet_potato', kind: 'veg', name: '蜜薯红薯', qty: 2, unitCost: 3, addedAt: t0.toISOString() });
  const rHome = applyCookRecipe(sCook, '炭烤红薯', 'eat', t0);
  assert.equal(rHome.ok, true);
  assert.match(rHome.mainMealBuffSummary || '', /主菜正餐 12h/);
  finishPendingMeal(sCook, sCook.activity?.pendingMeal, t0);
  sCook.activity = null;
  const homeMealDur = (sCook.activeItemBuffs?.find((b) => b.slot === MAIN_MEAL_SLOT)?.expiresAtMs ?? 0) - t0.getTime();
  assert.equal(Math.round(homeMealDur / 3_600_000), 12, '1 档家常菜四品质统一 12h');
  assert.ok(sCook.activeMealBuff, '新吃正餐必须写入 activeMealBuff 唯一生效源');
  assert.equal(sCook.activeMealBuff.tier, 1);
  assert.ok(sCook.activeMealBuff.totalPoints >= 2 && sCook.activeMealBuff.totalPoints <= 5);
  assert.equal(sCook.activeItemBuffs?.find((b) => b.slot === MAIN_MEAL_SLOT)?.projectedFromActiveMeal, true);
});

test('3. §3.5 心情轻柔化 + 疗愈回弹 + afterglow(2-4h) + mood_heal 橱窗', () => {
  const t0 = L(2026, 12, 12, 15, 0);

  // 疲惫态零收入与零品质扣减；重体力活耗精 +15%；茶饮 & 热主菜享 1.4x 疗愈回弹
  const sTired = freshState(t0);
  sTired.vitals = { food: 60, energy: 70, clean: 80, fun: 70, social: 70 };
  sTired.moodFacets = { cozy: 55, focus: 55, pride: 50, fatigue: 72, gloom: 20 };
  const msTired = moodSummary(sTired, t0);
  assert.equal(msTired.profile, 'tired');
  assert.equal(msTired.workScoreDelta, 0);
  assert.equal(msTired.craftQualityBonus, 0);
  assert.equal(msTired.heavyWorkEnergyMult, 1.15);
  assert.equal(msTired.healingBounceMult, 1.4);

  // 重活耗精 +15% 实测：对比正常态与疲惫态同做搬砖零工 1 小时
  const sNorm = freshState(t0);
  sNorm.vitals = { food: 60, energy: 70, clean: 80, fun: 70, social: 70 };
  sNorm.moodFacets = { cozy: 55, focus: 55, pride: 50, fatigue: 15, gloom: 15 };
  applyWork(sNorm, '街边发传单', t0);
  applyWork(sTired, '街边发传单', t0);
  const t1h = new Date(t0.getTime() + 60 * 60_000);
  advance(sNorm, t1h);
  advance(sTired, t1h);
  assert.ok(sTired.vitals.energy < sNorm.vitals.energy, '疲惫做重活耗精应高于正常状态');

  // 茶饮应急回精在疲惫态触发 1.4x 回弹
  sTired.activity = null;
  sTired.vitals.energy = 30;
  sTired.moodFacets.fatigue = 72;
  const drinkRes = applyDrinkEnergyBoost(sTired, { energyBoost: 10 }, t1h);
  assert.equal(drinkRes.gained, 14);
  assert.match(drinkRes.note, /1\.4x/);

  // 低落态热主菜双倍安抚 + 礼物双倍安抚
  const sGloom = freshState(t0);
  sGloom.vitals.food = 50;
  sGloom.moodFacets = { cozy: 50, focus: 50, pride: 45, fatigue: 20, gloom: 68 };
  sGloom.cookedDishes = [{
    id: 'cd-stew', recipeId: 'tomato_beef_stew', name: '西红柿炖牛腩', tier: 'chef',
    quality: 'fine', qualityLabel: '精品', qty: 1, unitCost: 18, foodGain: 60, funGain: 16, energyGain: 5,
    cookedAt: t0.toISOString(),
  }];
  const eatRes = applyEatCookedDish(sGloom, '西红柿炖牛腩', t0);
  assert.equal(eatRes.ok, true);
  assert.match(eatRes.healingBounceNote || '', /双倍心情安抚/);
  finishPendingMeal(sGloom, sGloom.activity?.pendingMeal, t0);
  sGloom.activity = null;
  assert.ok(sGloom.moodFacets.gloom <= 58);

  sGloom.moodFacets.gloom = 65;
  applyGift(sGloom, '热红茶包', 'Mr.Q', new Date(t0.getTime() + 3600_000));
  assert.equal(sGloom.moodFacets.gloom, 53, '低落态收礼物应减 12 点郁闷');

  // afterglow 2-4h 钳制 + 睡眠回精 +15%
  const ag = applyAfterglow(sNorm, '爵士 Live House', 10, t0);
  assert.equal(ag.hours, 4, 'afterglow 最长钳制 4 小时');
  assert.equal(isAfterglowActive(sNorm, t0), true);
  const msAg = moodSummary(sNorm, t0);
  assert.equal(msAg.profile, 'afterglow');
  assert.equal(msAg.sleepRegenMult, 1.15);
  assert.equal(msAg.hobbySparkBonus, 0.2);

  // mood_heal 路过橱窗合法放行与文案短控制
  const slotsHeal = windowSlots('mood_heal', t0, {}, false, []);
  assert.deepEqual(slotsHeal, []);
  const txtHeal = windowText('mood_heal', {
    whaleBalance: 80,
    minLocalPrice: 12,
    card: {
      stallId: 'st-1', itemName: '桂花乌龙热茶', category: 'food',
      price: 16, stock: 2, quality: 'fine', portable: true, buffSlot: 'aroma_drink', makerName: '小金鱼',
    },
  }, '工作负荷-10%');
  assert.match(txtHeal, /疲惫时路过/);
});

test('4. 主菜 Buff 强于饮品 + 常态回复坏心情 + 宴席大餐/feast 驱散负面情绪 + 面板/总览显性展示', async () => {
  const { readFileSync } = await import('node:fs');
  const t0 = L(2026, 12, 13, 18, 30);

  // 1) 主菜 1/2/3 档数值均强于同品质饮品
  const drinkSpec = WORKBENCH_RECIPES.find((r) => r.id === 'wb_fruit_coldbrew')?.effect?.buff;
  assert.ok(drinkSpec);
  const homeSpec = buildMainMealBuffSpec({ recipeId: 'egg_tomato_soup', name: '番茄鸡蛋汤', tier: 'home', flavorFamily: 'nourishing_stew', quality: 'fine' });
  const chefSpec = buildMainMealBuffSpec({ recipeId: 'tomato_beef_stew', name: '西红柿炖牛腩', tier: 'chef', flavorFamily: 'nourishing_stew', quality: 'fine' });
  const feastSpec = buildMainMealBuffSpec({ recipeId: 'steamed_mandarin_fish', name: '清蒸鲜肥鳜鱼', tier: 'feast', flavorFamily: 'nourishing_stew', quality: 'fine' });
  assert.ok(homeSpec.durationHours < chefSpec.durationHours && chefSpec.durationHours < feastSpec.durationHours);
  assert.ok((homeSpec.modifiers.decayRelief ?? 0) > (drinkSpec.modifiers.decayRelief ?? 0));
  assert.ok((chefSpec.modifiers.decayRelief ?? 0) > (drinkSpec.modifiers.decayRelief ?? 0));
  assert.ok((chefSpec.modifiers.gloomResist ?? 0) >= 0.22);
  assert.ok((feastSpec.modifiers.gloomResist ?? 0) > 0.35);
  assert.equal(feastSpec.durationHours, 72);

  // 2) 非极端低落态（gloom = 35）下吃 3 档宴席大餐：常态减 10 郁闷、减 8 疲惫，并驱散 1 条负面情绪
  const sFeast = freshState(t0);
  sFeast.vitals.food = 40;
  sFeast.moodFacets = { cozy: 50, focus: 50, pride: 45, fatigue: 30, gloom: 35 };
  sFeast.moodlets = [
    { id: 'bad-1', source: 'instant', text: '凑合一口，心里有点不是滋味', kind: 'bad', expiresAt: new Date(t0.getTime() + 2 * 3_600_000).toISOString() },
    { id: 'bad-2', source: 'work', text: '赶工有点累', kind: 'bad', expiresAt: new Date(t0.getTime() + 2 * 3_600_000).toISOString() },
  ];
  sFeast.cookedDishes = [{
    id: 'cd-feast', recipeId: 'steamed_mandarin_fish', name: '清蒸鲜肥鳜鱼', tier: 'feast',
    quality: 'fine', qualityLabel: '精品', qty: 1, unitCost: 30, foodGain: 68, funGain: 22, energyGain: 6,
    cookedAt: t0.toISOString(),
  }];
  const eatFeast = applyEatCookedDish(sFeast, '清蒸鲜肥鳜鱼', t0);
  assert.equal(eatFeast.ok, true);
  assert.equal(eatFeast.clearedBadMood, '凑合一口，心里有点不是滋味');
  assert.match(eatFeast.moodHealNote || '', /大餐抚平坏心情.*驱散负面情绪/);
  finishPendingMeal(sFeast, sFeast.activity?.pendingMeal, t0);
  sFeast.activity = null;
  assert.equal(sFeast.moodFacets.gloom, 25);
  assert.equal(sFeast.moodFacets.fatigue, 22);
  assert.equal(sFeast.moodlets.length, 1, '应驱散 1 条负面情绪，保留另 1 条');

  // 3) life_act(kind="feast") 完成时同样降低郁闷并驱散 1 条负面情绪
  const sAct = freshState(t0);
  sAct.vitals.food = 40;
  sAct.money.cash = 200;
  sAct.money.allowanceCash = 200;
  sAct.moodFacets = { cozy: 50, focus: 50, pride: 50, fatigue: 28, gloom: 40 };
  sAct.moodlets = [
    { id: 'bad-act', source: 'instant', text: '刚才没吃好', kind: 'bad', expiresAt: new Date(t0.getTime() + 4 * 3_600_000).toISOString() },
  ];
  const actStart = applyAct(sAct, 'feast', t0);
  assert.equal(actStart.ok, true);
  advance(sAct, new Date(t0.getTime() + 65 * 60_000));
  assert.ok(sAct.moodFacets.gloom <= 32, `feast 结束应明显降低 gloom，实际 ${sAct.moodFacets.gloom}`);
  assert.equal(sAct.moodlets.some((m) => m.id === 'bad-act'), false, 'feast 结束应驱散一条未过期负面情绪');

  // 4) buildCareerOverview 菜谱摘要 + panel 源码显性标出独立主菜槽与大餐抚平坏心情
  const ov = buildCareerOverview(sFeast, t0);
  const feastRecipe = ov.recipes.find((r) => r.tier === 'feast');
  assert.ok(feastRecipe && feastRecipe.clearsBadMood && feastRecipe.mainMealSlot);
  assert.match(feastRecipe.effectSummary, /独立主菜槽/);
  assert.match(feastRecipe.effectSummary, /大餐抚平坏心情/);
  const panelSrc = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
  assert.match(panelSrc, /正餐 1\/1/);
  assert.match(panelSrc, /宴席硬菜/);
});
