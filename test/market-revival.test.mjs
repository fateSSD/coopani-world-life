/**
 * 鱼市盘活 · 9 项核心行为聚合回归（Item 137 + Item 136）。
 * 全部纯单仓可测；联机路径用打桩 fetch，零真实网络。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld, LIFE_DESCRIBE } from '../src/world.ts';
import { freshState, normalize, applyGift, applyAfterglow, snapshot } from '../src/state.ts';
import { freshHomeDecor, normHomeDecor, computeHomePassiveBonuses } from '../src/home-decor.ts';
import { computeTotalMood, defaultMoodFacets, neighborCollectionBonusOf } from '../src/mood-facets.ts';
import { whaleListPrice } from '../src/whale.ts';
import { hubRepriceListing } from '../src/hub-client.ts';
import { applyShopVisitEffects } from '../src/fish-shop.ts';
import { addWorkOutputEntry, applyUseWorkOutput, applyMainMealEffectOnEat } from '../src/recipes.ts';
import { adoptPet, feedPet, buyPetToy } from '../src/home-pets.ts';
import { receiveHubVisitGift } from '../src/hub-visits.ts';
import {
  weeklyVenueSchedule, formatWeeklyVenuePreview, completeHobbyShopVenueFromPurchase, submitHobbyCompetition,
  enterHobbyCompetition, compEntryScore, hobbyCompRewardCash, compCycleFor, COMP_ENTRY_FEE, ensureHobbyRecords,
  validateHobbyActArgs, HOBBY_ACT_TOOL_PARAMETERS, settleHobbyTaskOnComplete,
} from '../src/hobbies-comp.ts';

const NOW = new Date('2026-12-20T02:00:00Z');

function cash(s, n = 500) {
  s.money.ownCash = n;
  s.money.allowanceCash = n;
  s.money.cash = n * 2;
}

test('1.1 双周雅集：空气文本封顶65、街坊实物扣1份+15、bonus封顶15%、保本奖金不印钞', () => {
  // 空气文本 + 越界 bonus
  const s = freshState(NOW);
  cash(s);
  const cycle = compCycleFor(NOW.getTime());
  assert.equal(enterHobbyCompetition(s, { track: 'writing', nowMs: NOW.getTime(), townName: '本城' }).ok, true);
  const bad = submitHobbyCompetition(s, { track: 'writing', nowMs: NOW.getTime(), referenceItemId: 'no-such-good' });
  assert.equal(bad.errorCode, 'INVALID_REFERENCE_ITEM', '非街坊货/未命中不得静默降级');
  const air = submitHobbyCompetition(s, {
    track: 'writing', nowMs: NOW.getTime(), workSummary: '清晨河岸的胶片纪实。', competitionBonus: 0.5,
  });
  assert.equal(air.ok, true);
  const e = s.dlcCompanion.competitions.find((x) => x.cycleId === cycle.cycleId && x.track === 'writing');
  assert.equal(e.submitted, true, '已交稿');
  assert.equal(e.frozenCompBonus, 0.15, 'competitionBonus 钳制 0.15');
  assert.ok(e.frozenWorkQuality <= 65, '空气文本封顶 65');
  assert.ok(hobbyCompRewardCash(e) >= 15 && hobbyCompRewardCash(e) <= 36, '保本奖金 ¥15–36，不再印钞');
  assert.ok(compEntryScore(e) > compEntryScore({ ...e, frozenCompBonus: 0 }), 'bonus 抬高分');

  // 街坊实物：扣 1 份 +15 分，非街坊货 INVALD
  const s2 = freshState(NOW);
  cash(s2);
  s2.pantry = [{
    id: 'p1', itemId: 'fresh_fish', name: '鲜鱼', qty: 2, freshVeg: false, origin: 'market',
    unitCost: 10, fromSeller: '街坊鱼店', acquiredAt: NOW.toISOString(),
  }];
  assert.equal(enterHobbyCompetition(s2, { track: 'writing', nowMs: NOW.getTime(), townName: '本城' }).ok, true);
  const withRef = submitHobbyCompetition(s2, {
    track: 'writing', nowMs: NOW.getTime(), workSummary: '一'.repeat(200), referenceItemId: 'p1',
  });
  assert.equal(withRef.ok, true, withRef.text);
  assert.equal(s2.pantry[0].qty, 1, '当场扣 1 份实物');
  const e2 = s2.dlcCompanion.competitions.find((x) => x.track === 'writing');
  assert.equal(e2.referenceItemName, '鲜鱼');
  assert.ok(e2.frozenWorkQuality > 65, '实物佐证解除空气文本封顶并 +15');
  const again = submitHobbyCompetition(s2, { track: 'writing', nowMs: NOW.getTime(), referenceItemId: 'p1' });
  assert.equal(again.errorCode, 'ALREADY_SUBMITTED');
});

test('1.2 每周场次：单机逐字一致、Hub 真店槽位、消费打卡幂等', () => {
  const base = weeklyVenueSchedule('2026-W52', '本城');
  assert.deepEqual(weeklyVenueSchedule('2026-W52', '本城', []), base, '单机/无店输出逐字一致');
  const live = [{
    id: 'shop_1', ownerPetId: 'neighbor', ownerName: '鱼店老板', shopType: 'restaurant', name: '街坊餐馆',
    items: [{ id: 'it1', itemName: '招牌菜', itemKind: 'main_meal', unitPrice: 12, stock: 3 }],
  }];
  const withShop = weeklyVenueSchedule('2026-W52', '本城', live);
  const slot = withShop.slots.find((s) => s.shopId === 'shop_1');
  assert.ok(slot, '真鱼小店挂入槽位');
  assert.equal(slot.currency, 'whale');
  assert.equal(slot.ticketPrice, 12);
  assert.ok(withShop.slots.length >= 2 && withShop.slots.length <= 3);
  assert.ok(withShop.slots.some((s) => s.kind === 'outing') && withShop.slots.some((s) => s.kind === 'shop'));

  const s = freshState(NOW);
  ensureHobbyRecords(s);
  const r1 = completeHobbyShopVenueFromPurchase(s, {
    weekKey: '2026-W52', shopId: 'shop_1', shopName: '街坊餐馆', hobbyId: 'garden_cook', nowMs: NOW.getTime(),
  });
  assert.equal(r1.settled, true);
  const rec = s.dlcCompanion.hobbies.find((x) => x.hobbyId === 'garden_cook');
  assert.equal(rec.drops.length, 1);
  const r2 = completeHobbyShopVenueFromPurchase(s, {
    weekKey: '2026-W52', shopId: 'shop_1', shopName: '街坊餐馆', hobbyId: 'garden_cook', nowMs: NOW.getTime(),
  });
  assert.equal(r2.duplicate, true, '同周同店二次消费不重复刷票根');
  assert.equal(rec.drops.length, 1);
});

test('1.3a 街坊珍藏角：独立3格、精品+1/臻品+2并+2%恢复、封顶+5、离家归零、精品手作入角锁定', () => {
  assert.deepEqual(freshHomeDecor().neighborCollection, []);
  const decor = freshHomeDecor();
  decor.neighborCollection = [
    { id: 'a', kind: 'work_output', title: 'A' },
    { id: 'b', kind: 'work_output', title: 'B' },
    { id: 'c', kind: 'work_output', title: 'C' },
    { id: 'd', kind: 'work_output', title: 'D' },
  ];
  assert.equal(normHomeDecor(decor).neighborCollection.length, 3, '截断至 3 格');
  assert.equal(computeHomePassiveBonuses(decor, undefined, { atHome: true }).neighborCollectionBonus, 3);
  assert.equal(computeHomePassiveBonuses(decor, undefined, { atHome: false }).neighborCollectionBonus, 0, '离家归零');
  const mood0 = computeTotalMood(defaultMoodFacets());
  assert.equal(computeTotalMood(defaultMoodFacets(), { neighborCollectionBonus: 3 }) - mood0, 3, '独立加 3 不被荣誉柜封顶吞掉');

  /* 单 44：臻品 +2 并额外 +2% 居家心情恢复；3 格封顶 +5 基线 / +6% 恢复。 */
  const exq = freshHomeDecor();
  exq.neighborCollection = [
    { id: 'x', kind: 'work_output', title: '【臻品】街坊手作甲', quality: 'exquisite' },
    { id: 'y', kind: 'work_output', title: '【臻品】街坊手作乙', quality: 'exquisite' },
    { id: 'z', kind: 'work_output', title: '【精品】街坊手作丙', quality: 'fine' },
  ];
  const hbExq = computeHomePassiveBonuses(exq, undefined, { atHome: true });
  assert.equal(hbExq.neighborCollectionBonus, 5, '臻品 2+2+精品 1 = 5');
  assert.equal(hbExq.neighborMoodRecoveryBonus, 0.04, '两件臻品 +4% 恢复');
  assert.equal(hbExq.neighborCollectionBonus, 5, '与荣誉柜无关（未买未摆 lr_cabinet_honor）');

  const s = freshState(NOW);
  s.workOutputs = [addWorkOutputEntry([], {
    jobId: 'weave', jobName: '街坊织娘', domain: 'craft', name: '羊毛抱枕', quality: 'fine', qualityLabel: '精品',
    makerName: '街坊织娘', nonResellable: true, value: 20, createdAt: NOW.toISOString(),
  })];
  const r = applyUseWorkOutput(s, s.workOutputs[0].id, 'cabinet', NOW, {});
  assert.equal(r.ok, true, r.reason || r.effectText);
  assert.equal(s.homeDecor.neighborCollection.length, 1, '入珍藏角而非荣誉柜');
  assert.equal(s.homeDecor.honorCabinet.length, 0);
  assert.equal(s.workOutputs.find((w) => w.lockedInCabinet).nonResellable, true, '锁定不可转卖');
});

test('1.3b 养宠：优先街坊鲜货/手作（paid=0 亲密翻倍），无货回退自有资金', () => {
  const s = freshState(NOW);
  cash(s);
  const a = adoptPet(s, { breed: 'pet_orange_cat', name: '橘座' }, NOW);
  assert.equal(a.ok, true, a.reason);
  const pet = s.dlcCompanion.pets.owned[0];
  const beforeFeed = pet.intimacy;
  s.pantry = [{
    id: 'pf', itemId: 'fresh_fish', name: '鲜鱼', qty: 1, freshVeg: false, origin: 'market',
    unitCost: 10, fromSeller: '街坊鱼店', acquiredAt: NOW.toISOString(),
  }];
  const fed = feedPet(s, { petId: pet.id }, NOW);
  assert.equal(fed.paid, 0, '省下自有资金日粮');
  assert.equal(fed.consumedNeighborItem.name, '鲜鱼');
  assert.equal(pet.intimacy - beforeFeed, 6, '喂食亲密翻倍 +6');
  assert.equal(s.pantry.length, 0, '扣 1 份后归零过滤');

  // 街坊手作玩具：paid=0、亲密 +4
  s.workOutputs = [addWorkOutputEntry([], {
    jobId: 'weave', jobName: '街坊织娘', domain: 'craft', name: '羊毛抱枕', quality: 'good', qualityLabel: '良品',
    makerName: '街坊织娘', nonResellable: true, value: 20, createdAt: NOW.toISOString(),
  })];
  const beforeToy = pet.intimacy;
  const neighborToy = buyPetToy(s, { petId: pet.id, toy: 'toy_ball' }, NOW);
  assert.equal(neighborToy.paid, 0, '街坊手作省下自有资金玩具费');
  assert.equal(neighborToy.consumedNeighborItem.name, '羊毛抱枕');
  assert.equal(pet.intimacy - beforeToy, 4, '玩具亲密翻倍 +4');
  // 无街坊货回退原自有资金逻辑
  s.workOutputs = [];
  s.pantry = [];
  const cashBefore = s.money.ownCash;
  const toy = buyPetToy(s, { petId: pet.id, toy: 'toy_ball' }, NOW);
  assert.ok(toy.paid > 0, '无街坊手作时回退原逻辑');
  assert.ok(s.money.ownCash <= cashBefore);
});

test('2.1 摊位改价：reprice 进 schema、旧服裸404优雅降级、不自动重挂', async () => {
  const stall = LIFE_DESCRIBE.tools.find((t) => t.name === 'life_stall');
  assert.ok(stall.parameters.properties.action.enum.includes('reprice'));
  assert.equal(stall.parameters.properties.action.description, '操作类型');
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response('Not Found', { status: 404 });
    const r = await hubRepriceListing('https://hub.invalid', 'tok', 'st1', 20);
    assert.equal(r.unsupported, true, '裸 404 标为 unsupported');
    assert.match(r.reason, /暂不支持摊位在线改价/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('2.2 whaleListPrice 降溢价：sellFeeRate 不再转嫁买方', () => {
  const rates = { exchangeRate: 1, marketTaxRate: 0.05, sellFeeRate: 0.1 };
  assert.equal(whaleListPrice(100, 1, rates), 106);
  assert.equal(whaleListPrice(100, 2, rates), 53);
  assert.equal(whaleListPrice(95, 1, rates), 100);
  assert.equal(whaleListPrice(100, 1, { ...rates, sellFeeRate: 0.15, exchangeRate: 1.1 }), 116, '结汇费变动不影响挂价（只随牌价/市场税变）');
  assert.equal(whaleListPrice(100, 1, { ...rates, sellFeeRate: 0.15 }), 106, 'sellFeeRate 单独变动不抬价');
});

test('2.3 marketVitalHint：有鲸有本城真店时补精确 ID 线索', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'market-revival-hint-'));
  try {
    const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: 'https://hub.invalid' }, dataDir: dir, botName: '大肥鱼' });
    const pushed = [];
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => { pushed.push(e); return e; },
      store: {}, drainPendingEvents: async () => [],
    });
    world.hubAuth = { schema: 1, hubUrl: world.activeHubUrl(), petId: 'buyer', displayName: '大肥鱼',
      token: randomUUID(), updatedAt: NOW.toISOString() };
    world.marketCurrency = 'whale';
    world.bankInfo = { balance: 50, exchangeRate: 1, marketTaxRate: 0.05, sellFeeRate: 0.1 };
    world.townShopsCache = [{
      id: 'sh1', ownerPetId: 'neighbor', ownerName: '街坊', shopType: 'restaurant', name: '街坊餐馆',
      status: 'open', townId: world.targetHubTownId(), items: [
        { id: 'it1', itemName: '招牌菜', itemKind: 'main_meal', unitPrice: 12, stock: 3 },
      ],
    }];
    // 本用例仅测旧宿主 pushEvent 线索正文，省略 pushDeferred 以免误充现代宿主。
    world.host = { pushEvent: async (e) => { pushed.push(e); return e; } };
    world.state.vitals.food = 20;
    await world.reportCrossed(['food'], NOW);
    assert.ok(pushed.some((e) => e.text.includes('life_buy(source="shop", stall_id="it1")')), '带精确 stall_id 的可执行线索');
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('鲸余额只认绑定后的当前本人和总服，切回也不复用旧缓存', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'market-balance-owner-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: 'https://hub.invalid' },
    dataDir: dir, botName: '合成鱼', now: () => NOW });
  const auth = { schema: 1, hubUrl: world.activeHubUrl(), petId: 'buyer', displayName: '合成鱼',
    token: randomUUID(), updatedAt: NOW.toISOString() };
  const snapshot = { balance: 50, wagePetId: auth.petId, wageCents: 30000 };
  world.bankInfo = { balance: 50 };
  assert.equal(world.bankInfo, undefined, '未绑定时不能使用无主旧余额');
  world.hubAuth = auth;
  assert.equal(world.bankInfo, undefined, '登录不能认领无主余额');
  world.bankInfo = snapshot;
  assert.equal(world.bankInfo.balance, 50);
  world.hubAuth = { ...auth, petId: 'other', token: randomUUID() };
  assert.equal(world.bankInfo, undefined, '换人后不能沿用上一人的余额');
  world.bankInfo = snapshot;
  assert.equal(world.bankInfo, undefined, '前一人的迟到快照也不能写入');
  world.hubAuth = auth;
  assert.equal(world.bankInfo, undefined);
  world.bankInfo = snapshot;
  assert.equal(world.bankInfo.wageCents, 30000);
  world.hubAuth = { ...auth, hubUrl: 'https://other.invalid' };
  world.bankInfo = snapshot;
  assert.equal(world.bankInfo, undefined, '同编号异服也不得复用');
});

test('2.4 use_now schema + 小店 craft 返回 workOutputId', () => {
  const buy = LIFE_DESCRIBE.tools.find((t) => t.name === 'life_buy');
  assert.equal(buy.parameters.properties.use_now.description, '买后即自用');
  const s = freshState(NOW);
  const fx = applyShopVisitEffects(s, {
    shopId: 'sh1', shopName: '街坊手作', shopType: 'craft_studio', itemName: '羊毛抱枕', itemKind: 'craft',
    quality: 'fine', qty: 1, totalWhale: 10, makerName: '街坊织娘', orderId: 'shpo_1',
    stampCount: 1, isRegular: false, meta: {}, workbenchCatalog: [],
  }, NOW);
  assert.ok(fx.workOutputId, 'craft 入作品仓后回传 id 供当场自用');
});

test('Item 136 buyback_returned：自动退回实物、不写鲸账、重复事件幂等', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'market-revival-buyback-'));
  const origFetch = globalThis.fetch;
  try {
    const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: 'https://hub.invalid' }, dataDir: dir, botName: '大肥鱼' });
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => e, store: {}, drainPendingEvents: async () => [],
    });
    world.hubAuth = {
      schema: 1, hubUrl: 'https://hub.invalid', petId: 'pet_me', token: 'tok', displayName: '大肥鱼',
      updatedAt: NOW.toISOString(),
    };
    const rec = {
      id: 'st1', item: '鲜鱼', stock: 3, unitPrice: 10, payCurrency: 'whale', soldOffline: false,
      returnItems: [{ kind: 'pantry', name: '鲜鱼', qty: 3, itemId: 'fresh_fish', unitCost: 5, origin: 'market', acquiredAt: NOW.toISOString() }],
    };
    world.state.stallRecords = [rec];
    world.state.pantry = [];
    const events = [{ id: 1, eventType: 'market.buyback_returned', payload: { listingId: 'st1', qty: 2, itemName: '鲜鱼' }, createdAt: NOW.toISOString() }];
    globalThis.fetch = async (input) => {
      const url = String(input instanceof URL ? input : input?.url ?? input);
      const path = new URL(url).pathname;
      if (path.endsWith('/v1/inbox/sync')) return Response.json({ ok: true, data: { events, nextAfterId: 2 } });
      if (path.endsWith('/v1/inbox/ack')) return Response.json({ ok: true, data: { ackedCount: 1 } });
      if (path.includes('/v1/market/info')) return Response.json({ ok: true, data: { currency: 'whale', barometer: null } });
      return Response.json({ ok: true, data: {} });
    };
    await world.refreshTownMarket(world.stateGeneration);
    const pantry = world.state.pantry.find((p) => p.name === '鲜鱼');
    assert.ok(pantry && pantry.qty === 2, '只退回 min(stock,qty)=2 份');
    assert.equal(rec.stock, 0);
    assert.ok(rec.returnedAt, '写 returnedAt 防重复退');
    assert.equal(world.state.whale?.receipts?.length ?? 0, 0, '不写鲸账条目');

    // 同一事件重复到达：returnedAt 已写，不再退第二次
    await world.refreshTownMarket(world.stateGeneration);
    const pantryAgain = world.state.pantry.find((p) => p.name === '鲜鱼');
    assert.equal(pantryAgain?.qty, 2, '重复事件幂等，不重复退回');
    await world.stop();
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('预算红线：ENV_PROMPT 0 字节改动，四档工具预算与 1:1 描述同步', () => {
  const env = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8');
  assert.equal([...env.replace(/\r/g, '')].length, 3054);
  assert.equal(LIFE_DESCRIBE.tools.find((t) => t.name === 'life_buy').parameters.properties.action.description, '操作类型');
  assert.equal(LIFE_DESCRIBE.tools.find((t) => t.name === 'life_stall').parameters.properties.stall_id.description, 'ad_post/delist/reprice/shop 摊位或小店货品 id/名。');
  const comp = HOBBY_ACT_TOOL_PARAMETERS.oneOf.find((x) => x.properties?.action?.enum?.includes?.('comp_submit'));
  assert.ok(comp.properties.referenceItemId, 'comp_submit 带 referenceItemId');
  assert.equal(validateHobbyActArgs({ action: 'comp_submit', track: 'writing', referenceItemId: 'x' }).ok, true);
});

test('D2 单件耗尽：扣完立即移除，保存重载后不复活也不再可用', () => {
  const s = freshState(NOW);
  cash(s);
  s.pantry = [{
    id: 'p1', itemId: 'fresh_fish', name: '鲜鱼', qty: 1, freshVeg: false, origin: 'market',
    unitCost: 10, fromSeller: '街坊鱼店', acquiredAt: NOW.toISOString(),
  }];
  assert.equal(enterHobbyCompetition(s, { track: 'writing', nowMs: NOW.getTime(), townName: '本城' }).ok, true);
  const r = submitHobbyCompetition(s, {
    track: 'writing', nowMs: NOW.getTime(), workSummary: '短文', referenceItemId: 'p1',
  });
  assert.equal(r.ok, true);
  assert.equal(s.pantry.length, 0, '耗尽即移除，不留 0 件记录');
  const reloaded = normalize(s, NOW);
  assert.equal(reloaded.pantry.some((p) => p.id === 'p1'), false, '保存重载后不复活');
  const e = reloaded.dlcCompanion.competitions.find((x) => x.track === 'writing');
  assert.equal(e.frozenWorkQuality, 60, '45 基数 +15 实物分');
});

test('D3 空白编号拒收、精确 ID 优先于同名街坊货', () => {
  const s = freshState(NOW);
  cash(s);
  s.pantry = [{
    id: 'other-id', itemId: 'fresh_fish', name: '羊毛抱枕', qty: 1, freshVeg: false, origin: 'market',
    unitCost: 10, fromSeller: '街坊鱼店', acquiredAt: NOW.toISOString(),
  }];
  s.workOutputs = [addWorkOutputEntry([], {
    jobId: 'weave', jobName: '自产', domain: 'craft', name: '自产摆件', quality: 'fine', qualityLabel: '精品',
    value: 10, createdAt: NOW.toISOString(),
  })];
  s.workOutputs[0].id = '羊毛抱枕'; // 自产 ID 撞上另一街坊货名
  assert.equal(enterHobbyCompetition(s, { track: 'writing', nowMs: NOW.getTime(), townName: '本城' }).ok, true);
  const blank = submitHobbyCompetition(s, { track: 'writing', nowMs: NOW.getTime(), referenceItemId: '   ' });
  assert.equal(blank.errorCode, 'INVALID_REFERENCE_ITEM', '显式空白编号拒收');
  // 未提交，换一条干净赛道验证精确 ID 优先：此处 ID 命中自产（非街坊货）应拒收而非扣同名街坊货
  const s2 = freshState(NOW);
  cash(s2);
  s2.pantry = [{
    id: 'p-other', itemId: 'fresh_fish', name: '同名货', qty: 1, freshVeg: false, origin: 'market',
    unitCost: 10, fromSeller: '街坊鱼店', acquiredAt: NOW.toISOString(),
  }];
  assert.equal(enterHobbyCompetition(s2, { track: 'craft', nowMs: NOW.getTime(), townName: '本城' }).ok, true);
  const miss = submitHobbyCompetition(s2, { track: 'craft', nowMs: NOW.getTime(), referenceItemId: '同名货-ID不存在' });
  assert.equal(miss.errorCode, 'INVALID_REFERENCE_ITEM');
  assert.equal(s2.pantry[0].qty, 1, '未命中不扣货');
});

test('D4 多商品真店：预告最低价与购买 ID 一致', () => {
  const shop = {
    id: 'shp_multi', ownerPetId: 'neighbor', ownerName: '老板', shopType: 'restaurant', name: '街坊餐馆',
    items: [
      { id: 'expensive', itemName: '挂毯', itemKind: 'craft', unitPrice: 25, stock: 3 },
      { id: 'cheap', itemName: '杯垫', itemKind: 'craft', unitPrice: 5, stock: 3 },
    ],
  };
  const sched = weeklyVenueSchedule('2026-W52', '本城', [shop]);
  const slot = sched.slots.find((s) => s.shopId === 'shp_multi');
  assert.equal(slot.ticketPrice, 5);
  assert.equal(slot.shopItemId, 'cheap', '保存最低价商品 id');
  const preview = formatWeeklyVenuePreview(sched);
  assert.ok(preview.includes('stall_id="cheap"'), '预告引导用最低价商品 id');
});

test('D5 出门类真店按 outing +6 结算', () => {
  const s = freshState(NOW);
  ensureHobbyRecords(s);
  const r = completeHobbyShopVenueFromPurchase(s, {
    weekKey: 'w', shopId: 'shp', shopName: '手作坊', hobbyId: 'craft_diy', nowMs: NOW.getTime(), kind: 'outing',
  });
  assert.equal(r.gain, 6);
});

test('D8 面板挂价算式不含结汇费，与 whaleListPrice 一致', () => {
  const panel = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
  assert.ok(!panel.includes('(1 - quoteTax) * (1 - quoteFee)'), '面板分母不再乘结汇费');
  assert.ok(panel.includes('Math.ceil(value * quoteExchange / (1 - quoteTax) - 1e-9)'));
  const rates = { exchangeRate: 1, marketTaxRate: 0.05, sellFeeRate: 0.15 };
  assert.equal(whaleListPrice(100, 1, rates), 106, '结汇费 15% 时挂价仍为 106');
});

test('D10 改价：严格数值校验 + 精确名称优先', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'market-revival-reprice-'));
  try {
    const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true }, dataDir: dir, botName: '大肥鱼' });
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => e, store: {}, drainPendingEvents: async () => [],
    });
    world.state.consignmentStalls = [
      { id: 's1', itemName: '鲜鱼汤', unitPrice: 4, stock: 2, soldOffline: false, tier: 'organic' },
      { id: 's2', itemName: '鲜鱼', unitPrice: 4, stock: 2, soldOffline: false, tier: 'organic' },
    ];
    const tool = world.tools().find((t) => t.name === 'life_stall');
    for (const bad of [true, '50', [50], 0, 1000, 1.5]) {
      const r = await tool.handler({ action: 'reprice', item: '鲜鱼', price: bad });
      assert.match(r.text, /price/, `非法 price ${JSON.stringify(bad)} 必须拒绝`);
    }
    const r = await tool.handler({ action: 'reprice', item: '鲜鱼', price: 50 });
    assert.match(r.text, /id:s2/, '精确名称命中「鲜鱼」而非「鲜鱼汤」');
    assert.equal(world.state.consignmentStalls.find((s) => s.id === 's2').unitPrice, 50);
    assert.equal(world.state.consignmentStalls.find((s) => s.id === 's1').unitPrice, 4);
    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('D1 鲸摊 409 终态不盲退：只清展示缓存，等退回事件按权威 qty 结清', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'market-revival-409-'));
  const origFetch = globalThis.fetch;
  try {
    const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: 'https://hub.invalid' }, dataDir: dir, botName: '大肥鱼' });
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => e, store: {}, drainPendingEvents: async () => [],
    });
    world.hubAuth = {
      schema: 1, hubUrl: 'https://hub.invalid', petId: 'pet_me', token: 'tok', displayName: '大肥鱼',
      updatedAt: NOW.toISOString(),
    };
    const rec = {
      id: 'st409', item: '鲜鱼', stock: 5, unitPrice: 10, payCurrency: 'whale', soldOffline: false,
      returnItems: [{ kind: 'pantry', name: '鲜鱼', qty: 5, itemId: 'fresh_fish', unitCost: 5, origin: 'market', acquiredAt: NOW.toISOString() }],
    };
    world.state.stallRecords = [rec];
    world.state.pantry = [];
    world.myStallsCache = [{ id: 'st409', item: '鲜鱼', price: 10, stock: 5, sellerPetId: 'pet_me', isMine: true }];
    let inboxEvents = [];
    globalThis.fetch = async (input) => {
      const url = String(input instanceof URL ? input : input?.url ?? input);
      const path = new URL(url).pathname;
      if (path.startsWith('/v1/market/listings/') && path.endsWith('/st409')) {
        return Response.json({ ok: false, error: { code: 'LISTING_NOT_OPEN', message: 'ended' } }, { status: 409 });
      }
      if (path.endsWith('/v1/inbox/sync')) return Response.json({ ok: true, data: { events: inboxEvents, nextAfterId: 20 } });
      if (path.endsWith('/v1/inbox/ack')) return Response.json({ ok: true, data: { ackedCount: 1 } });
      if (path.includes('/v1/market/info')) return Response.json({ ok: true, data: { currency: 'whale', barometer: null } });
      return Response.json({ ok: true, data: {} });
    };
    const tool = world.tools().find((t) => t.name === 'life_stall');
    const r = await tool.handler({ action: 'delist', stall_id: 'st409' });
    assert.match(r.text, /待核对/, r.text);
    assert.equal(rec.stock, 5, '409 终态绝不按本地旧库存退 5 件');
    assert.equal(rec.returnedAt, undefined, '不写 returnedAt，保留待核对快照');
    assert.equal(world.state.pantry.length, 0, '未收到事件前不退回任何实物');

    // 权威退回事件只确认 2 份（另 3 份已售）
    inboxEvents = [{ id: 19, eventType: 'market.buyback_returned', payload: { listingId: 'st409', qty: 2, itemName: '鲜鱼' }, createdAt: NOW.toISOString() }];
    await world.refreshTownMarket(world.stateGeneration);
    const pantry = world.state.pantry.find((p) => p.name === '鲜鱼');
    assert.equal(pantry?.qty, 2, '只退事件给出的 2 份，净超退为 0');
    assert.equal(rec.stock, 0);
    assert.ok(rec.returnedAt);
    await world.stop();
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

/** 复验 R1：离家（旅居/在途/信箱同步）所有可达路径，街坊珍藏角心情严格为 0，不随落盘/面板泄漏 +3。 */
function awayStateWithCollection() {
  const s = freshState(NOW);
  s.homeDecor = normHomeDecor({
    ...freshHomeDecor(),
    neighborCollection: [
      { id: 'a', kind: 'work_output', title: 'A' },
      { id: 'b', kind: 'work_output', title: 'B' },
      { id: 'c', kind: 'work_output', title: 'C' },
    ],
  }, []);
  assert.equal(neighborCollectionBonusOf(s), 3, '夹具：居家时珍藏角为 +3');
  return s;
}
const moodWithoutCollection = (s) => computeTotalMood(s.moodFacets, {});

test('R1 离家不计街坊珍藏角：snapshot/收礼/串门礼/小店/正餐/打卡/活动结算全部归零', async () => {
  const s = awayStateWithCollection();
  // snapshot 仅在档案无缓存 mood 时现算（老档/重载态）。
  s.mood = undefined;
  assert.equal(snapshot(s, NOW, undefined, undefined, { strictHome: false }).mood, moodWithoutCollection(s), 'snapshot 离家不泄漏 +3');
  assert.equal(snapshot(s, NOW).mood, moodWithoutCollection(s) + 3, '居家 snapshot 仍计 +3');
  s.mood = computeTotalMood(s.moodFacets, {});

  const cases = {
    applyGift: () => { applyGift(s, '一束花', '他', NOW, false); },
    applyAfterglow: () => { applyAfterglow(s, '夜色', 3, NOW, false); },
    applyShopVisitEffects: () => {
      applyShopVisitEffects(s, {
        shopId: 'shp1', shopName: '街坊小酒馆', shopType: 'drink', itemName: '果酒', itemKind: 'drink',
        quality: 'common', qty: 1, totalWhale: 5, makerName: '老板', atHome: false,
      }, NOW);
    },
    applyMainMealEffectOnEat: () => {
      applyMainMealEffectOnEat(s, { recipeId: 'soup', name: '热汤', tier: 'chef', quality: 'common', baseEnergyGain: 10 }, NOW, false);
    },
    completeHobbyShopVenueFromPurchase: () => {
      completeHobbyShopVenueFromPurchase(s, {
        weekKey: '2026-W52', shopId: 'shp2', shopName: '手作坊', hobbyId: 'craft_diy', nowMs: NOW.getTime(), atHome: false,
      });
    },
    settleHobbyTaskOnComplete: () => {
      settleHobbyTaskOnComplete(s, { taskId: 'ht-away', hobbyId: 'garden_cook', action: 'outing', venueId: 'park' }, NOW.getTime(), false);
    },
  };
  for (const [name, run] of Object.entries(cases)) {
    const before = s.mood;
    run();
    assert.equal(s.mood, moodWithoutCollection(s), `${name} 离家不泄漏 +3（前值 ${before}）`);
  }

  const r = await receiveHubVisitGift(s, {
    visitId: 'v-away', gift: { name: '胡萝卜', qty: 1 }, visitorName: '街坊', source: 'inbox',
    http: {
      getVisit: async () => ({ ok: true, data: { found: true, claimed: false, status: 'committed' } }),
      claimVisit: async () => ({ ok: true, data: { claimed: true, alreadyClaimed: false } }),
    },
    save: () => true, now: NOW, atHome: false,
  });
  assert.equal(r.received, true, r.reason);
  assert.equal(s.mood, moodWithoutCollection(s), '在途收串门礼不泄漏 +3');

  // 对照：同一函数居家（默认）确实计 +3，证明上面归零并非夹具无效。
  const home = awayStateWithCollection();
  applyGift(home, '一束花', '他', NOW);
  assert.equal(home.mood, moodWithoutCollection(home) + 3);
});

test('R2 雅集实物：精确 ID 撞自产直接拒收不回退扣同名街坊货；工具入口空白编号拒收', () => {
  const s = freshState(NOW);
  cash(s);
  s.pantry = [{
    id: 'other-id', itemId: 'fresh_fish', name: '羊毛抱枕', qty: 1, freshVeg: false, origin: 'market',
    unitCost: 10, fromSeller: '街坊鱼店', acquiredAt: NOW.toISOString(),
  }];
  s.workOutputs = [addWorkOutputEntry([], {
    jobId: 'weave', jobName: '自产', domain: 'craft', name: '自产摆件', quality: 'fine', qualityLabel: '精品',
    value: 10, createdAt: NOW.toISOString(),
  })];
  s.workOutputs[0].id = '羊毛抱枕'; // 自产 ID 精确撞上另一件街坊货名
  assert.equal(enterHobbyCompetition(s, { track: 'writing', nowMs: NOW.getTime(), townName: '本城' }).ok, true);
  const r = submitHobbyCompetition(s, { track: 'writing', nowMs: NOW.getTime(), referenceItemId: '羊毛抱枕' });
  assert.equal(r.ok, false, '命中自产 ID 不得按名回退扣街坊货');
  assert.equal(r.errorCode, 'INVALID_REFERENCE_ITEM');
  assert.equal(s.pantry[0]?.qty, 1, '同名街坊货一件未扣');
  assert.equal(s.dlcCompanion.competitions.find((x) => x.track === 'writing').submitted, false, '交稿未提交');

  // 锁柜街坊手作同理：ID 命中但不可用，拒收且不回退。
  const s3 = freshState(NOW);
  cash(s3);
  s3.pantry = [{
    id: 'p-x', itemId: 'fresh_fish', name: '羊毛抱枕', qty: 1, freshVeg: false, origin: 'market',
    unitCost: 10, fromSeller: '街坊鱼店', acquiredAt: NOW.toISOString(),
  }];
  s3.workOutputs = [addWorkOutputEntry([], {
    jobId: 'weave', jobName: '街坊织娘', domain: 'craft', name: '羊毛抱枕', quality: 'fine', qualityLabel: '精品',
    makerName: '街坊织娘', value: 10, createdAt: NOW.toISOString(),
  })];
  s3.workOutputs[0].lockedInCabinet = true;
  const lockedId = s3.workOutputs[0].id;
  assert.equal(enterHobbyCompetition(s3, { track: 'writing', nowMs: NOW.getTime(), townName: '本城' }).ok, true);
  const r3 = submitHobbyCompetition(s3, { track: 'writing', nowMs: NOW.getTime(), referenceItemId: lockedId });
  assert.equal(r3.errorCode, 'INVALID_REFERENCE_ITEM');
  assert.equal(s3.pantry[0].qty, 1, '锁柜手作不可用，同名街坊货也不被误扣');

  // 工具入口：显式传入但 trim 后为空，必须拒收而非静默丢弃为 undefined。
  const blank = validateHobbyActArgs({ action: 'comp_submit', track: 'writing', referenceItemId: '   ' });
  assert.equal(blank.ok, false, '空白 referenceItemId 不得绕过');
  assert.equal(blank.errorCode, 'INVALID_REFERENCE_ITEM');
  const kept = validateHobbyActArgs({ action: 'comp_submit', track: 'writing', referenceItemId: ' p1 ' });
  assert.equal(kept.ok, true);
  assert.equal(kept.value.referenceItemId, 'p1', '正常编号 trim 后保留');
  const absent = validateHobbyActArgs({ action: 'comp_submit', track: 'writing' });
  assert.equal(absent.ok, true);
  assert.equal(absent.value.referenceItemId, undefined, '未传该字段仍走无实物交稿');
});

test('R3 损坏快照退回回执：差额 = 份数 - 实退，不与 unreturnable 双倍重计', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'market-revival-snapshot-diff-'));
  const origFetch = globalThis.fetch;
  try {
    const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: 'https://hub.invalid' }, dataDir: dir, botName: '大肥鱼' });
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => e, store: {}, drainPendingEvents: async () => [],
    });
    world.hubAuth = {
      schema: 1, hubUrl: 'https://hub.invalid', petId: 'pet_me', token: 'tok', displayName: '大肥鱼',
      updatedAt: NOW.toISOString(),
    };
    // 权威事件 5 份，本地快照只剩 2 份（损坏）。
    const rec = {
      id: 'stCorrupt', item: '鲜鱼', stock: 5, unitPrice: 10, payCurrency: 'whale', soldOffline: false,
      returnItems: [{ kind: 'pantry', name: '鲜鱼', qty: 2, itemId: 'fresh_fish', unitCost: 5, origin: 'market', acquiredAt: NOW.toISOString() }],
    };
    world.state.stallRecords = [rec];
    world.state.pantry = [];
    const inboxEvents = [{ id: 31, eventType: 'market.buyback_returned', payload: { listingId: 'stCorrupt', qty: 5, itemName: '鲜鱼' }, createdAt: NOW.toISOString() }];
    globalThis.fetch = async (input) => {
      const path = new URL(String(input instanceof URL ? input : input?.url ?? input)).pathname;
      if (path.endsWith('/v1/inbox/sync')) return Response.json({ ok: true, data: { events: inboxEvents, nextAfterId: 31 } });
      if (path.endsWith('/v1/inbox/ack')) return Response.json({ ok: true, data: { ackedCount: 1 } });
      if (path.includes('/v1/market/info')) return Response.json({ ok: true, data: { currency: 'whale', barometer: null } });
      return Response.json({ ok: true, data: {} });
    };
    await world.refreshTownMarket(world.stateGeneration);
    assert.equal(world.state.pantry.find((p) => p.name === '鲜鱼')?.qty, 2, '快照实退 2 份');
    const line = world.state.tellable.map((t) => t.text).find((t) => t.includes('stCorrupt'));
    assert.ok(line, '应写入退回回执');
    assert.match(line, /快照实退 2 份，差额 3 份待核对/, line);
    assert.doesNotMatch(line, /差额 6/, `差额双倍重计：${line}`);
    await world.stop();
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});
