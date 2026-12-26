import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { LIFE_DEFAULTS } = await import('../src/config.ts');
const {
  advance,
  applyAct,
  applyBuyAnimal,
  applyCookRecipe,
  applyEatCookedDish,
  applyDlcLease,
  applyHireDlcStaff,
  buildCareerOverview,
  freshState,
  hibernateDlcEstate,
  resumeDlcEstate,
  applyShopVisitEffects,
} = await import('../src/state.ts');
const { readLedgerV2 } = await import('../src/ledger.ts');
const { writeHubAuthAtomic } = await import('../src/hub-client.ts');
const { DLC_CUISINE_RECIPES, findCuisine } = await import('../src/cuisines.ts');
const { LifeWorld } = await import('../src/world.ts');

function makeHost() {
  const pushed = [];
  return {
    pushed,
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => {
      pushed.push(e);
      return { delivered: true };
    },
    store: {},
    drainPendingEvents: async () => [],
  };
}

test('1. buildCareerOverview：56 件工坊手作 effectSummary 不得被主菜预览覆写', () => {
  const s = freshState(new Date('2026-12-13T10:00:00+08:00'));
  const ov = buildCareerOverview(s);
  assert.equal(ov.workbench.length, 56);
  for (const wb of ov.workbench) {
    assert.equal(wb.effectSummary.includes('独立主菜槽'), false, `工坊 ${wb.id} 不应出现独立主菜槽文案`);
    assert.equal('clearsBadMood' in wb, false);
    assert.equal('mainMealSlot' in wb, false);
  }
});

test('2. 主菜三档真实生效：gloomResist、旅途 30% 衰减上限（夜间叠加主菜）、feast 不提前收尾', () => {
  const t0 = new Date('2026-12-13T10:00:00+08:00');
  const sCap30 = freshState(t0);
  const sCap50 = freshState(t0);
  const sBase = freshState(t0);
  const mealOf = (relief) => ({
    buffId: 'meal-test',
    itemId: 'test',
    itemName: '测试宴席',
    slot: 'main_meal',
    quality: 'exquisite',
    appliedAtMs: t0.getTime(),
    expiresAtMs: t0.getTime() + 48 * 3_600_000,
    modifiers: { decayRelief: relief, gloomResist: 0.4, hobbySparkBonus: 0.25, inspirationBonus: 0.25 },
    summary: 'test',
  });
  sCap30.activeItemBuffs = [mealOf(0.30)];
  sCap50.activeItemBuffs = [mealOf(0.50)];

  // A) 旅途白天衰减下限严格封顶在 0.70（30% 上限），0.50 不得比 0.30 减免更多
  advance(sCap30, new Date(t0.getTime() + 2 * 3_600_000), { phase: 'staying', hotelTier: 'comfort' });
  advance(sCap50, new Date(t0.getTime() + 2 * 3_600_000), { phase: 'staying', hotelTier: 'comfort' });
  assert.ok(Math.abs(sCap50.vitals.food - sCap30.vitals.food) < 1e-6, `旅途减免应封顶 0.30 (${sCap50.vitals.food} vs ${sCap30.vitals.food})`);

  // B) gloomResist 真实压低饿肚造成的 gloom 上升
  const sGloomBase = freshState(t0);
  const sGloomBuff = freshState(t0);
  sGloomBase.vitals.food = 10;
  sGloomBuff.vitals.food = 10;
  sGloomBuff.activeItemBuffs = [mealOf(0.25)];
  advance(sGloomBase, new Date(t0.getTime() + 2 * 3_600_000), { phase: 'staying', hotelTier: 'comfort' });
  advance(sGloomBuff, new Date(t0.getTime() + 2 * 3_600_000), { phase: 'staying', hotelTier: 'comfort' });
  assert.ok(sGloomBuff.moodFacets.gloom < sGloomBase.moodFacets.gloom, `gloomResist 应减缓郁闷恶化 (${sGloomBuff.moodFacets.gloom} vs ${sGloomBase.moodFacets.gloom})`);

  // C) feast 不可在 6 分钟满饱时自动完结
  const sFeast = freshState(t0);
  sFeast.vitals.food = 92;
  applyAct(sFeast, 'feast', t0);
  advance(sFeast, new Date(t0.getTime() + 10 * 60_000));
  assert.equal(sFeast.activity?.id, 'feast', 'feast 为大餐席面，不应像快餐那样提前收尾');

  // D) 旅途跨夜主菜 decayRelief 也应作用于夜间衰减
  const tNight = new Date('2026-12-13T23:00:00+08:00');
  const sNightPlain = freshState(tNight);
  const sNightMeal = freshState(tNight);
  sNightMeal.activeItemBuffs = [{
    buffId: 'meal-night', itemId: 'n', itemName: '汤', slot: 'main_meal', quality: 'exquisite',
    appliedAtMs: tNight.getTime(), expiresAtMs: tNight.getTime() + 48 * 3_600_000,
    modifiers: { decayRelief: 0.25 }, summary: 't',
  }];
  advance(sNightPlain, new Date(tNight.getTime() + 8 * 3_600_000), { phase: 'staying', hotelTier: 'comfort' });
  advance(sNightMeal, new Date(tNight.getTime() + 8 * 3_600_000), { phase: 'staying', hotelTier: 'comfort' });
  assert.ok(sNightMeal.vitals.food > sNightPlain.vitals.food + 0.5, '旅途跨夜应叠加主菜 decayRelief');
  void sBase;
});

test('3. DLC 冬眠零日租、72h 重开平移动物/地块时间、别墅/公共/租约 source 隔离与面板解约', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'life-v301-dlc-'));
  let now = new Date('2026-12-13T10:00:00+08:00');
  try {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: true, weatherMode: 'builtin' },
      dataDir: tmp,
      botName: 'Chloe',
      now: () => now,
    });
    await world.start(makeHost());
    world.state.home.tier = 'villa';
    world.state.home.monthly = 0;
    world.state.money.ownCash = 3000;
    world.state.money.cash = 3000;

    // 签下农牧年约、公共认养位与雇员；在别墅额外牛棚养第 1 头牛（应标 source: 'home'）
    assert.equal(applyDlcLease(world.state, 'farm', 'annual_monthly', now).ok, true);
    assert.equal(applyDlcLease(world.state, 'ranch', 'annual_monthly', now).ok, true);
    assert.equal(applyDlcLease(world.state, 'ranch', 'public_slot', now).ok, true);
    assert.equal(applyHireDlcStaff(world.state, 'estate_hand', now).ok, true);
    const homeCow = applyBuyAnimal(world.state, '高产荷斯坦奶牛', now);
    assert.equal(homeCow.ok, true);
    assert.equal(homeCow.pen?.source, 'home', '别墅自带牛棚位应标为 home 而非 leased');
    const pubCow = applyBuyAnimal(world.state, '高产荷斯坦奶牛', now);
    assert.equal(pubCow.ok, true);
    assert.equal(pubCow.pen?.source, 'public_slot', '公共牧场位应标为 public_slot');

    // 冬眠 5 天（120 小时 > 72h），期间推进不应该每天回退扣基础日租
    hibernateDlcEstate(world.state, now);
    const cashAtFreeze = world.state.money.ownCash;
    now = new Date(now.getTime() + 5 * 24 * 3_600_000);
    advance(world.state, now);
    assert.equal(world.state.money.ownCash, cashAtFreeze, 'DLC 冬眠期间年约地租不得回退成基础日租扣款');

    // 恢复 DLC：应顺延牧场 fedAt/startedAt 等时间戳，不导致重开瞬间集体生病
    resumeDlcEstate(world.state, now);
    advance(world.state, new Date(now.getTime() + 60_000));
    assert.equal(world.state.ranch.pens[0]?.sick ?? null, null, '冬眠 120h 重开不得立即触发 72h 饥饿生病');

    // 面板调用 dismissDlcStaff 与 unrentFarm 退年约
    const panelStaff = await world.webUi().invoke('market', 'dismissDlcStaff', { role: 'estate_hand' });
    assert.equal(panelStaff.ok, true);
    const panelUnrent = await world.webUi().invoke('market', 'unrentFarm', { plan: 'annual_monthly' });
    assert.equal(panelUnrent.ok, true);
    assert.equal(world.state.dlcEstate.farmLeases.some((l) => l.id === 'farm_annual' && l.status === 'active'), false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('4. 33 道 DLC 菜系菜进食与小店消费命中真实 cuisineId，cook(store) 钱不够不扣食材', () => {
  const t0 = new Date('2026-12-13T12:00:00+08:00');
  const yueFeast = DLC_CUISINE_RECIPES.find((r) => r.cuisineId === 'cantonese' && r.tier === 'feast');
  assert.ok(yueFeast);
  const yueCui = findCuisine('cantonese');
  assert.ok(yueCui);

  const sShop = freshState(t0);
  const resShop = applyShopVisitEffects(sShop, {
    shopId: 'shi_cui_1',
    shopName: '粤味轩',
    ownerName: '阿粤',
    itemName: yueFeast.name,
    itemKind: 'main_meal',
    quality: 'masterwork',
    qty: 1,
    totalWhale: 20,
    orderId: 'shpo_cui_1',
    meta: { recipeId: yueFeast.id },
  }, t0);
  // 单 47：小店正餐先打包入成品菜格（绑定自用），不再当场发 Buff；即用/热吃后完工才生效
  assert.ok(resShop.cookedDishId, '小店正餐应打包返回 cookedDishId');
  assert.equal(sShop.activeMealBuff ?? null, null, '购买时未写正餐 Buff');
  const packed = sShop.cookedDishes.find((d) => d.id === resShop.cookedDishId);
  assert.ok(packed);
  assert.equal(packed.nonResellable, true);
  assert.equal(packed.cuisineId, 'cantonese');
  assert.equal(packed.orderId, 'shpo_cui_1');
  const eatRes = applyEatCookedDish(sShop, '', t0, { exactDishId: resShop.cookedDishId });
  assert.equal(eatRes.ok, true, eatRes.reason);
  assert.match(String(eatRes.mainMealBuffSummary), /96h/, `热吃 DLC 宴席应命中真实 feast 96h 档位: ${eatRes.mainMealBuffSummary}`);
  advance(sShop, new Date(t0.getTime() + 21 * 60_000));
  const activeMeal = sShop.activeItemBuffs?.find((b) => b.slot === 'main_meal');
  assert.ok(activeMeal);
  assert.equal(sShop.activeMealBuff?.flavorFamily, yueCui.flavorFamily);
  if (yueCui.flavorFamily === 'nourishing_stew') {
    assert.ok((activeMeal.modifiers.sleepRegenBonus ?? 0) > 0);
  }

  // applyCookRecipe(mode='store') 自有资金不足时不扣储物篮
  const sPoor = freshState(t0);
  sPoor.money.ownCash = 0;
  sPoor.money.allowanceCash = 100;
  sPoor.money.cash = 100;
  sPoor.pantry = [{ id: 'p1', itemId: 'sweet_potato', kind: 'crop', name: '蜜薯红薯', qty: 2, freshVeg: true, origin: 'home-grown', unitCost: 2, acquiredAt: t0.toISOString() }];
  const resCook = applyCookRecipe(sPoor, '炭烤红薯', 'store', t0);
  assert.equal(resCook.ok, false);
  assert.equal(sPoor.pantry[0]?.qty, 2, 'ownCash 不足失败时严禁提前扣除食材');
});

test('5. 5 组收口工具参数对齐、sell_npc 先检不吞货、与 broadcastLife 穿搭时间戳稳定', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'life-v301-tools-'));
  let now = new Date('2026-12-13T14:00:00+08:00');
  try {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: true, weatherMode: 'builtin' },
      dataDir: tmp,
      botName: 'Chloe',
      now: () => now,
    });
    await world.start(makeHost());
    const byName = new Map(world.tools().map((t) => [t.name, t.handler]));

    // A) life_growth(enroll, action="list") 只列目录不扣钱
    const cashBefore = world.state.money.ownCash;
    const enrollList = await byName.get('life_growth')({ kind: 'enroll', action: 'list', domain: 'cooking' });
    assert.match(enrollList.text, /灵活次卡班目录/);
    assert.equal(world.state.money.ownCash, cashBefore);

    // B) life_intent(kind="go") -> place, life_intent(blocked="info") -> doubt
    const wantGo = await byName.get('life_intent')({ topic: 'want', what: '大理洱海', kind: 'go' });
    assert.match(wantGo.text, /想去大理洱海/);
    const askInfo = await byName.get('life_intent')({ topic: 'ask', what: '问天气', blocked: 'info' });
    assert.match(askInfo.text, /卡在/);

    // C) life_finance(range="month") 正常查询 30d
    const finMonth = await byName.get('life_finance')({ action: 'summary', range: 'month' });
    assert.match(finMonth.text, /\[30d\//);

    // D) sell_npc 离线行商在现金不足时不得扣光作品仓
    world.state.money.ownCash = 0;
    world.state.money.cash = 0;
    world.state.workOutputs = [{
      id: 'wo-1', jobId: 'tea', jobName: '茶饮台', domain: 'cooking',
      name: '茉莉冷泡茶', quality: 'good', qualityLabel: '良品',
      count: 2, value: 12, createdAt: now.toISOString(),
    }];
    const sellFail = await byName.get('life_stall')({ action: 'sell_npc', item: '茉莉冷泡茶', stock: 1 });
    assert.equal(world.state.workOutputs[0]?.count, 2, '行商清仓失败不得扣货');
    assert.match(sellFail.text, /打包|自有|不够|余额/);

    // E) broadcastLife 空转不刷新 manual updatedAt
    world.state.currentOutfit = {
      hint: '米白针织衫',
      text: '米白针织衫',
      dateKey: '2026-12-13',
      updatedAt: '2026-12-13T03:00:00.000Z',
    };
    now = new Date('2026-12-13T15:30:00+08:00');
    world.broadcastLife(now);
    const pub = JSON.parse(readFileSync(join(tmp, 'life-public.json'), 'utf8'));
    assert.equal(pub.outfit?.updatedAt, '2026-12-13T03:00:00.000Z', '空闲广播不得伪造当前时间覆盖显式穿搭时间戳');

    // F) DLC 菜系 respec 流水合法类别
    world.state.dlcEstate.cuisines = { primary: 'cantonese', secondary: 'sichuan', unlockedIds: [], masteryExp: {} };
    world.state.money.ownCash = 500;
    world.state.money.cash = 500;
    const respecRes = await byName.get('life_cook')({ action: 'specialize', mode: 'respec', category: 'hunan', recipe: 'huaiyang' });
    assert.match(respecRes.text, /重定了菜系专精/);
    const led = readLedgerV2(tmp, 10);
    const respecRow = led.find((e) => e.purpose === 'cuisine_respec');
    assert.equal(respecRow?.category, 'gear_cert_course');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('6. shop.order_created 收件箱同步 ACK 并推动成交播报', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'life-v301-inbox-'));
  const now = new Date('2026-12-13T16:00:00+08:00');
  const origFetch = globalThis.fetch;
  const acked = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/v1/core/pets/register')) {
      return new Response(JSON.stringify({ petId: 'pet_me', token: 'tok_me', displayName: '克罗艾', legacyUid: null }), { status: 200 });
    }
    if (u.includes('/v1/core/pets/me')) {
      return new Response(JSON.stringify({ petId: 'pet_me', displayName: '克罗艾', townId: 'lanzhou-reedpond' }), { status: 200 });
    }
    if (u.includes('/v1/towns/')) {
      return new Response(JSON.stringify({ id: 'lanzhou-reedpond', name: '兰州芦花塘', streets: [], buffs: {}, metaVersion: 1 }), { status: 200 });
    }
    if (u.includes('/v1/whale-bank/info')) {
      return new Response(JSON.stringify({ balance: 100, todayBuyUsed: 0, todayBuyLimit: 100, todaySellUsed: 0, todaySellLimit: 100, deposits: [] }), { status: 200 });
    }
    if (u.includes('/v1/market/listings')) {
      return new Response(JSON.stringify({ listings: [] }), { status: 200 });
    }
    if (u.includes('/v1/market/errands')) {
      return new Response(JSON.stringify({ errands: [] }), { status: 200 });
    }
    if (u.includes('/v1/market/orders')) {
      return new Response(JSON.stringify({ orders: [] }), { status: 200 });
    }
    if (u.includes('/v1/social/conversations')) {
      return new Response(JSON.stringify({ conversations: [] }), { status: 200 });
    }
    if (u.includes('/v1/inbox/sync')) {
      return new Response(JSON.stringify({
        events: [
          {
            id: 77,
            eventType: 'shop.order_created',
            refId: 'shpo_test_77',
            payload: { buyerName: '小橘鱼', itemName: '清蒸芦花肥鳜鱼', qty: 1, totalWhale: 25, shopName: '鱼的食铺' },
            createdAt: now.toISOString(),
          },
        ],
        nextAfterId: 77,
      }), { status: 200 });
    }
    if (u.includes('/v1/inbox/ack')) {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (Array.isArray(body.eventIds)) acked.push(...body.eventIds);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  try {
    writeHubAuthAtomic(tmp, {
      schema: 1,
      hubUrl: 'https://hub.example.test',
      petId: 'pet_me',
      token: 'tok_me',
      legacyUid: null,
      displayName: '克罗艾',
      updatedAt: now.toISOString(),
    });
    const host = makeHost();
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: 'https://hub.example.test', weatherMode: 'builtin' },
      dataDir: tmp,
      botName: 'Chloe',
      now: () => now,
    });
    await world.start(host);
    await world.refreshTownMarket(world.stateGeneration);
    assert.ok(acked.includes(77), `shop.order_created 必须加入 ackIds 避免 30 天内反复拉取 (acked=${JSON.stringify(acked)})`);
    assert.ok(host.pushed.some((p) => p.type === 'life.market' && String(p.text).includes('小橘鱼')), '唤醒时应推送小店成交播报');
  } finally {
    globalThis.fetch = origFetch;
    rmSync(tmp, { recursive: true, force: true });
  }
});
