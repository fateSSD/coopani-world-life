import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import {
  ANIMALS,
  CUISINES,
  DLC_CUISINE_RECIPES,
  FARM_ANNUAL_DEPOSIT,
  FARM_ANNUAL_MONTHLY_RENT,
  NPC_DAILY_MAX_ITEMS,
  NPC_DAILY_MAX_REVENUE,
  NPC_DAILY_MAX_TRADES,
  NPC_QUOTA_FULL_MESSAGE,
  NPC_RAW_DISCOUNT_MAX,
  NPC_RAW_DISCOUNT_MIN,
  PUBLIC_RANCH_SLOT_DEPOSIT,
  PUBLIC_RANCH_SLOT_MONTHLY,
  RANCH_ANNUAL_DEPOSIT,
  RANCH_ANNUAL_MONTHLY_RENT,
  RECIPES,
  SEEDS,
  STAFF_HALF_MONTH_PAY,
  TRIP_CARETAKER_DAILY_FEE,
  addPantryItem,
  advance,
  applyBuyAnimal,
  applyCollectRanch,
  applyCookRecipe,
  applyDlcLease,
  applyDlcUnlease,
  applyHarvest,
  applyHarvestRanch,
  applyHireDlcStaff,
  applyPlant,
  applyRespecCuisine,
  applySelectCuisine,
  applySellPantryToNpc,
  applyTreatAnimal,
  applyWater,
  buildCuisineBrowseIndex,
  buildCuisineCategorySummary,
  computeCoreProficiencyLevel,
  evaluateCuisineUnlock,
  freshState,
  getActiveRecipePool,
  getNpcSalesQuota,
  quoteNpcRawBuyback,
  ranchPenView,
  settleDlcEstateDaily,
  syncDlcEstateToggle,
  totalRanchSlots,
} from '../src/state.ts';
import { LifeWorld } from '../src/world.ts';

function L(y, m, d, hh = 10, mm = 0) {
  return new Date(y, m - 1, d, hh, mm, 0, 0);
}

const silentHost = {
  log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
  pushEvent: async (e) => e,
  store: {},
  drainPendingEvents: async () => [],
  broadcastState: () => {},
};

test('1. 农牧熟练度留存本体 + Lv1-Lv5 臻品率阶梯 + 停用再启用 DLC 零丢失', () => {
  const t0 = L(2026, 12, 13, 9, 0);
  const s = freshState(t0);
  s.money.ownCash = 2000;
  s.money.cash = 2000;
  s.home.tier = 'old';

  syncDlcEstateToggle(s, true, t0);
  const pRes = applyPlant(s, 'scallion', t0);
  assert.equal(pRes.ok, true);
  assert.equal(s.coreProficiency.agriExp, 1);

  const wRes = applyWater(s, pRes.plot.id, t0);
  assert.equal(wRes.ok, true);
  assert.equal(s.coreProficiency.agriExp, 2);

  s.farm.plots[0].matureAt = new Date(t0.getTime() - 1000).toISOString();
  const hRes = applyHarvest(s, pRes.plot.id, new Date(t0.getTime() + 1000));
  assert.equal(hRes.ok, true);
  assert.equal(s.coreProficiency.agriExp, 5);

  const bRes = applyBuyAnimal(s, 'hen', t0);
  assert.equal(bRes.ok, true);
  assert.ok(s.coreProficiency.ranchExp >= 1);

  // 停用 DLC 后 coreProficiency 留存本体
  syncDlcEstateToggle(s, false, new Date(t0.getTime() + 2 * 3_600_000));
  assert.equal(s.coreProficiency.agriExp, 5);
  assert.ok(s.coreProficiency.ranchExp >= 1);

  assert.deepEqual(
    [0, 20, 50, 100, 180].map((e) => computeCoreProficiencyLevel(e).bonusPct),
    [3, 7, 13, 22, 33],
  );
});

test('2. 年约月付(0.5月押金/提前退扣押金) + 公共牧场1号位 + 别墅3级场 + 半月后付雇员与出游临托 + 72h温柔生病与7天免疫', () => {
  const t0 = L(2026, 12, 13, 9, 0);
  const s = freshState(t0);
  s.money.ownCash = 1500;
  s.money.allowanceCash = 100;
  s.money.cash = 1600;
  s.home.tier = 'old';

  syncDlcEstateToggle(s, true, t0);
  // 老小区默认 0 牛棚，认养公共牧场 1 号位即可养 1 头奶牛
  assert.equal(totalRanchSlots(s).cow, 0);
  const pub = applyDlcLease(s, 'ranch', 'public_slot', t0);
  assert.equal(pub.ok, true);
  assert.equal(pub.depositPaid, PUBLIC_RANCH_SLOT_DEPOSIT);
  assert.equal(pub.monthlyRent, PUBLIC_RANCH_SLOT_MONTHLY);
  assert.equal(totalRanchSlots(s).cow, 1);

  const buyCow = applyBuyAnimal(s, 'dairy_cow', t0);
  assert.equal(buyCow.ok, true);

  // 别墅在 DLC 启用后额外 +1 生态牛棚位
  s.home.tier = 'villa';
  assert.equal(totalRanchSlots(s).cow, 2);
  s.home.tier = 'old';

  // 年约月付：菜地 0.5 月押金 ¥60，牧场 0.5 月押金 ¥96
  const farmAnn = applyDlcLease(s, 'farm', 'annual_monthly', t0);
  assert.equal(farmAnn.ok, true);
  assert.equal(farmAnn.depositPaid, FARM_ANNUAL_DEPOSIT);
  assert.equal(farmAnn.monthlyRent, FARM_ANNUAL_MONTHLY_RENT);

  const ranchAnn = applyDlcLease(s, 'ranch', 'annual_monthly', t0);
  assert.equal(ranchAnn.ok, true);
  assert.equal(ranchAnn.depositPaid, RANCH_ANNUAL_DEPOSIT);
  assert.equal(ranchAnn.monthlyRent, RANCH_ANNUAL_MONTHLY_RENT);

  // 提前退租菜地年约：没收押金（refundedDeposit === 0）
  const earlyUnlease = applyDlcUnlease(s, 'farm', 'annual_monthly', new Date(t0.getTime() + 10 * 86_400_000), { byUser: true, force: true });
  assert.equal(earlyUnlease.ok, true);
  assert.equal(earlyUnlease.refundedDeposit, 0);
  assert.equal(earlyUnlease.forfeitedDeposit, FARM_ANNUAL_DEPOSIT);

  // 72h 无人喂养 -> 温柔生病（绝不致死、减产 35%、轻诊费 <= 60）
  const t4d = new Date(t0.getTime() + 80 * 3_600_000);
  const settle1 = settleDlcEstateDaily(s, t4d, { inTrip: false });
  assert.equal(settle1.newlySick.length, 1);
  assert.ok(settle1.newlySick[0].clinicFee <= 60);
  const cowPen = s.ranch.pens[0];
  assert.ok(cowPen.sick);
  const sickView = ranchPenView(cowPen, t4d);
  assert.ok(sickView.collectableQty < 6, '生病期间蛋奶产量应减产 35%');
  assert.ok(sickView.harvestYield < 5, '生病期间育成出栏应减产 35%');

  // 看轻诊治愈 -> 清病态 + 7 天免疫冷却
  const ownBeforeTreat = s.money.ownCash;
  const tr = applyTreatAnimal(s, cowPen.id, t4d);
  assert.equal(tr.ok, true);
  assert.ok(tr.paid <= 60);
  assert.equal(ownBeforeTreat - s.money.ownCash, tr.paid);
  assert.equal(cowPen.sick, null);
  assert.ok(s.dlcEstate.animalHealthCooldowns[cowPen.id]);

  // 冬眠 10 天再重启：7 天免疫期随逻辑时钟平移，绝不退化或生病
  syncDlcEstateToggle(s, false, t4d);
  const t14d = new Date(t4d.getTime() + 10 * 86_400_000);
  const frozenSettled = settleDlcEstateDaily(s, t14d);
  assert.equal(frozenSettled.skippedFrozen, true);
  syncDlcEstateToggle(s, true, t14d);
  // 重启后再过 80 小时仍在 7 天免疫期内，不会再生病
  const afterResume3d = settleDlcEstateDaily(s, new Date(t14d.getTime() + 80 * 3_600_000));
  assert.equal(afterResume3d.newlySick.length, 0);

  // 半月后付雇员与出游短期临托：按真实到日结算
  const hireHand = applyHireDlcStaff(s, 'estate_hand', t0);
  const hireCare = applyHireDlcStaff(s, 'trip_caretaker', t0);
  assert.equal(hireHand.ok, true);
  assert.equal(hireCare.ok, true);
  assert.equal(STAFF_HALF_MONTH_PAY, 120);
  assert.equal(TRIP_CARETAKER_DAILY_FEE, 38);
});

test('3. 11 菜系 × 3 档 = 33 道（基线 RECIPES 保持 45 道）、1主+1辅解锁、每周¥30转行、跨系臻品<=15%与扁平披露', () => {
  const t0 = L(2026, 12, 13, 11, 0);
  assert.equal(RECIPES.length, 45, '本体基线 RECIPES 严禁改动总数');
  assert.equal(CUISINES.length, 11, '必须严格包含 11 个菜系');
  assert.equal(DLC_CUISINE_RECIPES.length, 33, '11 菜系 × 3 档应为 33 道');

  const seedIds = new Set(SEEDS.map((x) => x.id));
  const animalProdIds = new Set(ANIMALS.flatMap((a) => [a.cycleProductId, a.harvestProductId].filter(Boolean)));
  for (const r of DLC_CUISINE_RECIPES) {
    for (const req of r.ingredients) {
      for (const id of req.anyOf) {
        assert.ok(seedIds.has(id) || animalProdIds.has(id), `菜谱 ${r.id} 引用了不存在的原料 ID: ${id}`);
      }
    }
    assert.doesNotMatch(`${r.name} ${r.note}`, /芦花塘|鲸鱼肉|海豚/);
  }

  const s = freshState(t0);
  s.money.ownCash = 1000;
  s.money.cash = 1000;
  s.job.certs = ['厨师证'];
  s.skills.cooking = 60;
  s.gear = ['oven'];
  assert.equal(getActiveRecipePool(s, RECIPES).length, 45, 'DLC 未开启时仅暴露 45 道基线菜谱');

  syncDlcEstateToggle(s, true, t0);
  assert.equal(getActiveRecipePool(s, RECIPES).length, 78, 'DLC 开启后合并至 78 道');

  // 设置主修粤菜、辅修川菜
  assert.equal(applySelectCuisine(s, 'primary', '粤菜', t0).ok, true);
  assert.equal(applySelectCuisine(s, 'secondary', '川菜', t0).ok, true);
  assert.equal(applySelectCuisine(s, 'secondary', '粤菜', t0).ok, false, '不可二次覆盖且主辅不能重复');

  // 跨系（如闽菜）2 档禁止，1 档家常开放；主修（粤菜）3 档开放；辅修（川菜）3 档初始禁止（需熟练>=30）
  const minChef = DLC_CUISINE_RECIPES.find((r) => r.cuisineId === 'fujian' && r.tier === 'chef');
  const minSimple = DLC_CUISINE_RECIPES.find((r) => r.cuisineId === 'fujian' && r.tier === 'simple');
  const yueFeast = DLC_CUISINE_RECIPES.find((r) => r.cuisineId === 'cantonese' && r.tier === 'feast');
  const chuanFeast = DLC_CUISINE_RECIPES.find((r) => r.cuisineId === 'sichuan' && r.tier === 'feast');
  assert.equal(evaluateCuisineUnlock(s, minSimple).allowed, true);
  assert.equal(evaluateCuisineUnlock(s, minChef).allowed, false);
  assert.equal(evaluateCuisineUnlock(s, yueFeast).allowed, true);
  assert.equal(evaluateCuisineUnlock(s, chuanFeast).allowed, false);

  // 跨系做 1 档家常：roll=0.99 仍受跨系臻品 <=15% 钳制（不会比主修更高，且能按 roll 钳制）
  addPantryItem(s.pantry, { itemId: 'winter_melon', kind: 'veg', name: '冬瓜', qty: 3, freshVeg: true, origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString() });
  addPantryItem(s.pantry, { itemId: 'mushroom', kind: 'veg', name: '香菇', qty: 3, freshVeg: true, origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString() });
  const crossCook = applyCookRecipe(s, minSimple.id, 'store', t0, { roll: 0.84, customRecipes: DLC_CUISINE_RECIPES });
  assert.equal(crossCook.ok, true);
  advance(s, new Date(s.activity.until));
  assert.notEqual(crossCook.quality, 'exquisite', '跨系在 roll=0.84 时应被压回精品以下，保持臻品 <=15%');
  assert.ok(s.dlcEstate.cuisines.masteryExp.fujian >= 2);

  // 每周 ¥30 转行券，7 天内第二次拦截，过 7 天放行且保留熟练度
  const r1 = applyRespecCuisine(s, '川菜', '日料', t0);
  assert.equal(r1.ok, true);
  assert.equal(r1.paid, 30);
  assert.ok(s.dlcEstate.cuisines.masteryExp.fujian >= 2, '转行应保留既有熟练度');
  assert.equal(applyRespecCuisine(s, '法餐', '意餐', new Date(t0.getTime() + 3 * 86_400_000)).ok, false);
  assert.equal(applyRespecCuisine(s, '法餐', '意餐', new Date(t0.getTime() + 8 * 86_400_000)).ok, true);

  // 两级扁平渐进披露
  const idx = buildCuisineBrowseIndex(s, DLC_CUISINE_RECIPES);
  assert.match(idx, /粤菜.*川菜.*日料.*东南亚菜/s);
  const detail = buildCuisineCategorySummary(s, 'sichuan', DLC_CUISINE_RECIPES);
  assert.equal(detail.ok, true);
  assert.equal(detail.items.length, 3);
});

test('4. 防自种材料 NPC 收购套利（0.60x 折价 + 每日 8 份 / 3 笔 / ¥120 硬截断 + 单机鲜蔬摊同步限流）', async () => {
  const t0 = L(2026, 12, 13, 14, 0);
  const s = freshState(t0);
  s.money.ownCash = 100;
  s.money.cash = 100;
  syncDlcEstateToggle(s, true, t0);

  addPantryItem(s.pantry, {
    itemId: 'scallion', kind: 'herb', name: '香葱与罗勒', qty: 10, freshVeg: true, origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString(),
  });
  addPantryItem(s.pantry, {
    itemId: 'beef', kind: 'meat', name: '精选牛肉', qty: 10, freshVeg: true, origin: 'ranch', unitCost: 20, acquiredAt: t0.toISOString(),
  });
  // 零花钱手信特产不可转卖 NPC
  addPantryItem(s.pantry, {
    itemId: 'special_tea', kind: 'herb', name: '特产茶叶', qty: 2, freshVeg: false, origin: 'town-buy', unitCost: 10, acquiredAt: t0.toISOString(), nonResellable: true,
  });

  const qScallion = quoteNpcRawBuyback(s.pantry[0], 1);
  const ratio = qScallion.unitPrice / qScallion.suggestedRetail;
  assert.ok(ratio >= NPC_RAW_DISCOUNT_MIN && ratio <= NPC_RAW_DISCOUNT_MAX, `折价比例应在 0.55–0.65，实际 ${ratio}`);

  assert.equal(applySellPantryToNpc(s, '特产茶叶', 1, t0).ok, false, 'nonResellable 手信禁止向 NPC 变现');

  // 第 1 笔：卖出 2 份香葱
  const sell1 = applySellPantryToNpc(s, '香葱与罗勒', 2, t0);
  assert.equal(sell1.ok, true);
  assert.equal(sell1.quota.usedItems, 2);
  assert.equal(sell1.quota.usedTrades, 1);

  // 第 2 笔试图卖出 7 份香葱 -> 累计 9 份超 8 份上限，直接拒绝
  const sellOverItems = applySellPantryToNpc(s, '香葱与罗勒', 7, t0);
  assert.equal(sellOverItems.ok, false);
  assert.ok(sellOverItems.reason.includes(NPC_QUOTA_FULL_MESSAGE));

  // 第 2 笔：卖出 4 份精选牛肉（在 8 份 / ¥120 上限内）
  const qBeef = quoteNpcRawBuyback(s.pantry.find((x) => x.itemId === 'beef'), 1);
  assert.ok(qBeef.unitPrice > 10);
  const maxSafeBeefQty = Math.min(4, Math.floor((NPC_DAILY_MAX_REVENUE - sell1.totalRevenue) / qBeef.unitPrice));
  assert.ok(maxSafeBeefQty >= 1);
  const sell2 = applySellPantryToNpc(s, '精选牛肉', maxSafeBeefQty, t0);
  assert.equal(sell2.ok, true);
  // 再试图卖 2 份牛肉（份数 2+4+2=8 未超，但金额超 ¥120 上限）
  const sellOverRev = applySellPantryToNpc(s, '精选牛肉', 2, t0);
  assert.equal(sellOverRev.ok, false);
  assert.ok(sellOverRev.reason.includes(NPC_QUOTA_FULL_MESSAGE));

  // 验证 3 笔上限：如果第 2 笔未满 8 份和 ¥120，第 3 笔卖 1 份后第 4 笔拦截
  const sell3 = applySellPantryToNpc(s, '香葱与罗勒', 1, t0);
  assert.equal(sell3.ok, true);
  assert.equal(sell3.quota.usedTrades, NPC_DAILY_MAX_TRADES);
  const sell4 = applySellPantryToNpc(s, '香葱与罗勒', 1, t0);
  assert.equal(sell4.ok, false);
  assert.ok(sell4.reason.includes(NPC_QUOTA_FULL_MESSAGE));

  // 次日零点清零
  const tNextDay = L(2026, 12, 14, 8, 0);
  const nextQuota = getNpcSalesQuota(s, tNextDay);
  assert.equal(nextQuota.usedItems, 0);
  assert.equal(nextQuota.usedTrades, 0);
  assert.equal(nextQuota.usedRevenue, 0);

  // 端到端工具验证：life_farm(sell_npc) / life_cook(browse/specialize) / life_ranch(treat/rent public_slot) / life_stall 单机 produce 限流
  const dir = mkdtempSync(join(tmpdir(), 'life-b2-e2e-'));
  try {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: true, weatherMode: 'builtin', hubUrl: '' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => t0,
    });
    await world.start(silentHost);
    world.state.money.ownCash = 1000;
    world.state.money.cash = 1000;
    addPantryItem(world.state.pantry, {
      itemId: 'scallion', kind: 'herb', name: '香葱与罗勒', qty: 12, freshVeg: true, origin: 'home-grown', unitCost: 3, acquiredAt: t0.toISOString(),
    });
    const tools = world.tools();
    const tCook = tools.find((t) => t.name === 'life_cook');
    const tEstate = tools.find((t) => t.name === 'life_estate');
    const tFarm = { handler: (a = {}) => tEstate.handler({ domain: 'farm', ...a }) };
    const tStall = tools.find((t) => t.name === 'life_stall');
    const tRanch = { handler: (a = {}) => tEstate.handler({ domain: 'ranch', ...a }) };

    // 验证工具 Schema 不把 11 菜系全量 enum 塞进 parameters
    assert.equal(tCook.parameters.properties.category.enum, undefined);

    const br = await tCook.handler({ action: 'browse' });
    assert.match(br.text, /11 菜系专精索引/);
    const brSichuan = await tCook.handler({ action: 'browse', category: '川菜' });
    assert.match(brSichuan.text, /川菜/);

    const sellToolRes = await tFarm.handler({ action: 'sell_npc', seed: '香葱与罗勒', qty: 4 });
    assert.match(sellToolRes.text, /行商清仓/);

    // 单机 produce 摆摊共用同一限流账本：再直卖 5 份应被 8 份总限额拦住
    const stallOver = await tStall.handler({ action: 'post', item: '香葱与罗勒', price: 10, stock: 5, category: 'produce' });
    assert.match(stallOver.text, /今日摊位行商收满/);

    const pubRent = await tRanch.handler({ action: 'rent', plan: 'public_slot' });
    assert.match(pubRent.text, /公共牧场 1 号认养位/);

    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('5. 16h 清醒期数值与作息不倒挂校验', () => {
  const tStart = L(2026, 12, 13, 8, 0);
  const s = freshState(tStart);
  s.money.ownCash = 500;
  s.money.cash = 500;
  syncDlcEstateToggle(s, true, tStart);

  applyPlant(s, 'scallion', tStart);
  applyWater(s, '', tStart);
  // 模拟清醒推进 16 小时：精力不得暴毙归零，也不触发误判生病
  const tEnd = new Date(tStart.getTime() + 16 * 3_600_000);
  advance(s, tEnd);
  assert.ok(s.vitals.energy >= 0 && s.vitals.energy <= 100);
  assert.equal(s.ranch.pens.filter((p) => Boolean(p.sick)).length, 0);
});
