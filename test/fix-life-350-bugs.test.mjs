/**
 * Life v3.5.0 三簇生产缺陷回归：
 *   Bug-4 摆摊真实扣货（use_pantry:false 不跳过成品 / 别名批次按 ID 直扣 / strictMatch 不错扣）
 *   Bug-5 清水育珠蚌满期不误推起塘提醒
 *   Bug-6 自然醒 piggyback 清醒覆盖 + life.state 醒点过期边界
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { LifeWorld } = await import('../src/world.ts');
const { LIFE_DEFAULTS } = await import('../src/config.ts');
const { freshState, normalize, snapshot, localDateKey, CITY_SPECIALTIES } = await import('../src/state.ts');
const { evaluateStallPlan, consumeCookedDish } = await import('../src/farm.ts');
const { WORKBENCH_RECIPES, addWorkOutputEntry } = await import('../src/recipes.ts');
const { writeHubAuthAtomic } = await import('../src/hub-client.ts');

const NOW = new Date('2026-12-20T10:00:00+08:00');
const HUB_URL = 'https://hub.350-bugs.test';

function makeHost(sink = {}) {
  const { sent = [], deferred = [] } = sink;
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => { sent.push(e); return e; },
    pushDeferred: (spec, opts) => { deferred.push({ spec, opts }); },
    store: {},
    drainPendingEvents: async () => [],
  };
}

async function bootWorld({ host, townUrl = '', now = NOW } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'life-350-bugs-'));
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: false, townUrl, weatherMode: 'builtin' },
    dataDir: dir,
    botName: '测试鱼',
    now: () => new Date(now),
  });
  await world.start(host ?? makeHost());
  const call = (name, args = {}) => world.tools().find((t) => t.name === name).handler(args);
  return {
    world, dir, call,
    cleanup: async () => { await world.stop().catch(() => {}); rmSync(dir, { recursive: true, force: true }); },
  };
}

function makeHub() {
  const hub = { posts: [], next: 0 };
  const originalFetch = globalThis.fetch;
  const ok = (data, status = 200) => Response.json({ ok: true, data }, { status });
  globalThis.fetch = async (input, init = {}) => {
    const u = new URL(String(input));
    const path = u.pathname;
    const method = String(init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(String(init.body)) : {};
    if (path === '/v1/whale-bank/info' && method === 'GET') {
      return ok({
        balance: 120, todayBuyUsed: 0, todayBuyLimit: 86, todaySellUsed: 0, todaySellLimit: 120, deposits: [],
        barometer: {
          exchangeRate: 1, buyFeeRate: 0, sellFeeRate: 0.12, marketTaxRate: 0.05,
          depositRates: { d7: 0.015, d30: 0.06 }, cpiIndex: 100, cpiDeltaPct: 0,
          marketTemp: '平稳', yesterdayGmv: 0, yesterdayCount: 0, weekCount: 0,
          circulatingSupply: 1000, centralTreasury: 10000, buybackRatePct: 60,
          updatedAt: NOW.toISOString(),
        },
      });
    }
    if (path === '/v1/market/listings' && method === 'POST') {
      hub.posts.push(body);
      return ok({
        id: `lst_350_${++hub.next}`, townId: body.townId, sellerPetId: 'pet_350', side: 'sell',
        category: body.category, itemCode: body.itemCode ?? null, itemName: body.itemName,
        unitPrice: body.unitPrice, stockTotal: body.stockTotal, stockLeft: body.stockTotal,
        status: 'open', expiresAt: new Date(NOW.getTime() + 72 * 3_600_000).toISOString(),
        createdAt: NOW.toISOString(), meta: body.meta ?? {},
      }, 201);
    }
    if (path === '/v1/market/listings' && method === 'GET') return ok({ buyerTownId: 'beijing', listings: [], total: 0 });
    if (path === '/v1/market/orders' && method === 'GET') return ok({ orders: [] });
    if (path === '/v1/market/errands' && method === 'GET') return ok({ townId: 'beijing', errands: [] });
    if (path === '/v1/inbox/sync' && method === 'GET') return ok({ events: [], nextAfterId: 0 });
    if (path === '/v1/inbox/ack' && method === 'POST') return ok({ ackedCount: 0 });
    if (path === '/v1/social/conversations' && method === 'GET') return ok({ conversations: [] });
    if (path === '/v1/towns/beijing/residents' && method === 'GET') return ok({ residents: [] });
    if (path === '/v1/towns/beijing' && method === 'GET') return ok({ id: 'beijing', name: '北京', notice: '', streets: ['前门'], buffs: {}, metaVersion: 1 });
    if (path === '/v1/towns' && method === 'GET') return ok({ towns: [{ id: 'beijing', name: '北京' }] });
    if (path === '/v1/core/catalog/snapshot' && method === 'GET') return ok({ version: 1, items: [], jobs: [] });
    if (path === '/v1/shops' && method === 'GET') return ok({ shops: [] });
    if (path === '/v1/whale-bank/buyback/settle' && method === 'POST') return ok({ settledCount: 0, totalPayoutWhale: 0, skippedTreasuryLow: 0, auditedCount: 0 });
    if (path === '/v1/core/pets/register' && method === 'POST') return ok({ petId: 'pet_350', token: 'tok_350', displayName: '测试鱼', legacyUid: null });
    return Response.json({ ok: false, error: { code: 'NOT_FOUND', message: 'NOT_FOUND' } }, { status: 404 });
  };
  return { hub, restore: () => { globalThis.fetch = originalFetch; } };
}

async function bootHubWorld(t) {
  const hubCtx = makeHub();
  const dir = mkdtempSync(join(tmpdir(), 'life-350-hub-'));
  writeHubAuthAtomic(dir, {
    schema: 1, hubUrl: HUB_URL, petId: 'pet_350', token: 'tok_350',
    displayName: '测试鱼', updatedAt: NOW.toISOString(),
  });
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', hubUrl: HUB_URL, hubTownId: 'beijing' },
    dataDir: dir, botName: '测试鱼', now: () => new Date(NOW),
  });
  world.host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    pushDeferred: () => {},
    store: {},
    drainPendingEvents: async () => [],
  };
  world.state.vitals.energy = 80;
  Object.assign(world.state.money, { ownCash: 500, allowanceCash: 0, cash: 500, walletVersion: 2 });
  const call = (name, args = {}) => world.tools().find((t) => t.name === name).handler(args);
  t.after(async () => {
    try { await world.stop(); } catch { /* ignore */ }
    hubCtx.restore();
    rmSync(dir, { recursive: true, force: true });
  });
  return { ...hubCtx, world, call };
}

function addCoaster(state, count = 3) {
  const wb = WORKBENCH_RECIPES.find((w) => w.name === '软羊毛针织杯垫');
  assert.ok(wb, 'fixture: 软羊毛针织杯垫工坊配方必须存在');
  const wo = addWorkOutputEntry(state.workOutputs, {
    jobId: wb.id, jobName: wb.stationLabel, domain: wb.domain, name: wb.name,
    quality: 'good', qualityLabel: '良品', value: 38, createdAt: NOW.toISOString(),
  });
  wo.count = count;
  return { wo, wb };
}

function addDish(state, name, recipeId, qty) {
  state.cookedDishes.push({
    id: `dish-${name}`, recipeId, name, qty, unitCost: 4,
    foodGain: 20, funGain: 2, tier: 'chef', quality: 'good', cookedAt: NOW.toISOString(),
  });
}

/* ------------------------------------------------------------------ */
/* Bug-4                                                               */
/* ------------------------------------------------------------------ */

test('Bug-4 A: use_pantry:false 只跳过储物篮原料，不跳过作品仓/成品菜/特产', () => {
  const s = freshState(NOW);
  const { wo } = addCoaster(s, 3);
  addDish(s, '西红柿炖牛腩', 'tomato_beef_stew', 3);
  s.specialties = [{ id: 'sp-1', name: '黄河铁桥木刻书签', catalogId: 'lz_bridge_mark', city: '兰州', category: 'souvenir', charges: 3 }];

  const craft = evaluateStallPlan(s, {
    item: '软羊毛针织杯垫', price: 30, stock: 2, freshVeg: false,
    category: 'craft', usePantry: false, payCurrency: 'legacy',
  });
  assert.equal(craft.ok, true, craft.reason);
  assert.equal(craft.workOutputUsed, 2, 'use_pantry:false 不得跳过作品仓成品');

  const food = evaluateStallPlan(s, {
    item: '西红柿炖牛腩', price: 30, stock: 2, freshVeg: false,
    category: 'food', usePantry: false, payCurrency: 'legacy',
  });
  assert.equal(food.ok, true, food.reason);
  assert.equal(food.cookedUsed, 2, 'use_pantry:false 不得跳过成品菜');

  const spec = evaluateStallPlan(s, {
    item: '黄河铁桥木刻书签', price: 30, stock: 2, freshVeg: false,
    category: 'craft', usePantry: false, payCurrency: 'legacy',
  });
  assert.equal(spec.ok, true, spec.reason);
  assert.equal(spec.specialtyUsed, 2, 'use_pantry:false 不得跳过随身特产');
  assert.ok(wo.count === 3);
});

test('Bug-4 B: consumeCookedDish strictMatch 目标菜消失后不错扣其他菜', () => {
  const mk = (id, name, recipeId, qty) => ({ id, name, recipeId, qty, unitCost: 4, foodGain: 20, funGain: 2, tier: 'chef', cookedAt: NOW.toISOString() });
  const strict = [mk('a', '西红柿炖牛腩', 'tomato_beef_stew', 2), mk('b', '清炒时蔬', 'stir_veg', 2)];
  const used = consumeCookedDish(strict, 2, '西红柿炖牛腩', { resellableOnly: true, strictMatch: true });
  assert.equal(used.consumed, 2);
  assert.equal(used.items[0].name, '西红柿炖牛腩');

  const missing = [mk('a', '西红柿炖牛腩', 'tomato_beef_stew', 2), mk('b', '清炒时蔬', 'stir_veg', 2)];
  const none = consumeCookedDish(missing, 1, '完全不存在的菜', { resellableOnly: true, strictMatch: true });
  assert.equal(none.consumed, 0, 'strictMatch 不得错扣无关菜品');

  const loose = [mk('a', '西红柿炖牛腩', 'tomato_beef_stew', 2), mk('b', '清炒时蔬', 'stir_veg', 2)];
  const looseUsed = consumeCookedDish(loose, 1, '完全不存在的菜', { resellableOnly: true });
  assert.equal(looseUsed.consumed, 1, '对照：非 strictMatch 仍按旧行为取候选');
});

test('Bug-4 C: 单机摆摊按 workOutputId 直扣别名批次（use_pantry:false 也实扣）', async (t) => {
  const ctx = await bootWorld();
  t.after(ctx.cleanup);
  const { wo } = addCoaster(ctx.world.state, 3);
  // 把库存实例改成与规范名互不包含的旧名/别名，旧逻辑的名称子串匹配会 0 扣货。
  wo.name = '杯垫旧批次';
  const res = await ctx.call('life_stall', {
    action: 'post', item: '软羊毛针织杯垫', price: 25, stock: 2,
    workOutputId: wo.id, use_pantry: false,
  });
  assert.equal(res.isError, undefined, `挂摊失败：${res.text}`);
  assert.match(res.text, /已把|挂出|集市/, res.text);
  assert.equal(ctx.world.state.workOutputs.find((x) => x.id === wo.id)?.count, 1, '别名批次必须按实例 ID 实扣 2 份');
});

test('Bug-4 D: 扣减助手实扣不足返回失败（调用方据此回滚，杜绝静默 0 扣）', async (t) => {
  const ctx = await bootWorld();
  t.after(ctx.cleanup);
  const { wo } = addCoaster(ctx.world.state, 1);
  const snap = {
    pantry: structuredClone(ctx.world.state.pantry),
    cookedDishes: structuredClone(ctx.world.state.cookedDishes ?? []),
    workOutputs: structuredClone(ctx.world.state.workOutputs ?? []),
    specialties: structuredClone(ctx.world.state.specialties ?? []),
    money: structuredClone(ctx.world.state.money),
    stallRecords: structuredClone(ctx.world.state.stallRecords),
    pendingStallPosts: structuredClone(ctx.world.state.pendingStallPosts ?? []),
  };
  const res = ctx.world.consumeStallReserve(
    { cookedUsed: 0, workOutputUsed: 2, specialtyUsed: 0, pantryUsed: 0, cashCost: 0, category: 'craft', pantryEdibleOnly: true },
    { item: '软羊毛针织杯垫', matchPrice: 25, workOutputId: wo.id, pantryOpts: () => ({}), workbenches: WORKBENCH_RECIPES },
  );
  assert.equal(res.ok, false, '计划 2 份但库存仅 1 份必须判失败');
  ctx.world.restoreStallReserveSnapshot(snap);
  assert.equal(ctx.world.state.workOutputs.find((x) => x.id === wo.id)?.count, 1, '回滚后库存原样保留');
});

test('Bug-4 E: Hub 鲸联券模式别名 workOutput 按 ID 实扣（含/不含 workOutputId）', async (t) => {
  for (const withId of [true, false]) {
    const { hub, world, call } = await bootHubWorld(t);
    const wb = WORKBENCH_RECIPES.find((w) => w.name === '软羊毛针织杯垫');
    const wo = addWorkOutputEntry(world.state.workOutputs, {
      jobId: wb.id, jobName: wb.stationLabel, domain: wb.domain, name: '杯垫旧批次',
      quality: 'exquisite', qualityLabel: '臻品', value: 38, createdAt: NOW.toISOString(),
    });
    wo.count = 3;
    const res = await call('life_stall', {
      action: 'post', item: '软羊毛针织杯垫', price: 25, stock: 2,
      ...(withId ? { workOutputId: wo.id } : {}),
    });
    assert.equal(res.isError, undefined, `Hub 别名批次挂摊失败：${res.text}`);
    assert.match(res.text, /摊子挂上鱼市街/, res.text);
    assert.equal(hub.posts.length, 1, '必须成功发起 1 条 Hub 挂单');
    assert.equal(world.state.workOutputs.find((x) => x.id === wo.id)?.count, 1, '别名/旧名批次必须按实例 ID 实扣 2 份');
  }
});

test('Bug-4 F: 单机别名特产按 specIds 实扣，不回退 freshMade', async (t) => {
  const ctx = await bootWorld();
  t.after(ctx.cleanup);
  const def = CITY_SPECIALTIES[0];
  ctx.world.state.specialties = [{
    id: 'sp-old-1', name: '历史旧称特产', catalogId: def.id,
    city: def.city, category: def.category, charges: 3,
  }];
  const res = await ctx.call('life_stall', {
    action: 'post', item: '历史旧称特产', price: 20, stock: 2, use_pantry: false,
  });
  assert.equal(res.isError, undefined, `单机特产挂摊失败：${res.text}`);
  assert.equal(ctx.world.state.specialties.find((x) => x.id === 'sp-old-1')?.charges, 1, '别名特产必须实扣 2 份次数');
  assert.notEqual(ctx.world.state.stallRecords.at(-1)?.freshMade, true, '不得静默回退现做');
});

test('Bug-4 G: Hub 别名特产按 specIds 实扣，不误判 0 库存', async (t) => {
  const { hub, world, call } = await bootHubWorld(t);
  const def = CITY_SPECIALTIES[0];
  world.state.specialties = [{
    id: 'sp-old-1', name: '历史旧称特产', catalogId: def.id,
    city: def.city, category: def.category, charges: 3,
  }];
  const res = await call('life_stall', { action: 'post', item: '历史旧称特产', price: 20, stock: 2 });
  assert.equal(res.isError, undefined, `Hub 特产挂摊失败：${res.text}`);
  assert.match(res.text, /摊子挂上鱼市街/, res.text);
  assert.equal(hub.posts.length, 1, '别名特产不得被误判 0 库存而拒单');
  assert.equal(world.state.specialties.find((x) => x.id === 'sp-old-1')?.charges, 1, '别名特产必须实扣 2 份次数');
});

/* ------------------------------------------------------------------ */
/* Bug-5                                                               */
/* ------------------------------------------------------------------ */

function addPen(world, { id, animalId, name, matureAt }) {
  world.state.ranch.pens.push({
    id, animalId, group: 'fish', name,
    startedAt: new Date(NOW.getTime() - 300 * 3_600_000).toISOString(),
    matureAt: matureAt.toISOString(),
    fedDay: localDateKey(NOW), fedCount: 0, sick: false,
  });
}

test('Bug-5 A: 仅满期育珠蚌不误推起塘提醒 / 汇总 / life.who / readyHarvestCount', async (t) => {
  const sink = { sent: [], deferred: [] };
  const ctx = await bootWorld({ host: makeHost(sink) });
  t.after(ctx.cleanup);
  ctx.world.state.vitals.energy = 80;
  addPen(ctx.world, { id: 'pen-mussel', animalId: 'pond_mussel', name: '清水育珠蚌', matureAt: new Date(NOW.getTime() - 10 * 3_600_000) });

  await ctx.world.checkHomeFarmReminders(new Date(NOW));
  assert.equal(sink.sent.filter((e) => e.type === 'life.farm' && /熟货待收|起塘/.test(e.text ?? '')).length, 0, '满期育珠蚌不得触发起塘提醒');
  assert.doesNotMatch(ctx.world.buildDayFarmSummary(new Date(NOW)), /熟货待收/);
  assert.doesNotMatch(ctx.world.envPromptVars()['life.who'], /可起塘出栏/);
  const s = snapshot(ctx.world.state, new Date(NOW), undefined, { phase: 'home', city: '兰州' }, { strictHome: true });
  assert.equal(s.ranch.readyHarvestCount, 0, '持续产副产的育珠蚌不计入可出栏数');
});

test('Bug-5 B: 满期育珠蚌 + 满期草鱼只提醒草鱼；收走草鱼后 harvest nag 释放', async (t) => {
  const sink = { sent: [], deferred: [] };
  const ctx = await bootWorld({ host: makeHost(sink) });
  t.after(ctx.cleanup);
  ctx.world.state.vitals.energy = 80;
  addPen(ctx.world, { id: 'pen-mussel', animalId: 'pond_mussel', name: '清水育珠蚌', matureAt: new Date(NOW.getTime() - 10 * 3_600_000) });
  addPen(ctx.world, { id: 'pen-carp', animalId: 'grass_carp', name: '塘养草鱼', matureAt: new Date(NOW.getTime() - 5 * 3_600_000) });

  await ctx.world.checkHomeFarmReminders(new Date(NOW));
  const farm = sink.sent.find((e) => e.type === 'life.farm' && /熟货待收/.test(e.text ?? ''));
  assert.ok(farm, '普通鱼成熟应推起塘提醒');
  assert.match(farm.text, /塘养草鱼/);
  assert.doesNotMatch(farm.text, /清水育珠蚌/, '提醒不得夹带育珠蚌');

  // 模拟已收走草鱼（移除该栏），育珠蚌仍在栏：nag 应被释放。
  ctx.world.state.nagged['farm:harvest'] = localDateKey(NOW);
  ctx.world.state.ranch.pens = ctx.world.state.ranch.pens.filter((p) => p.id !== 'pen-carp');
  ctx.world.syncFarmReminderNags(new Date(NOW));
  assert.equal(ctx.world.state.nagged['farm:harvest'], undefined, '无真实可起塘鱼塘时必须释放 farm:harvest 额度');
});

test('Bug-5 C: 育珠蚌满 48h 产珠仍正常计入 collectable 提醒', async (t) => {
  const s = freshState(NOW);
  s.ranch.pens.push({
    id: 'pen-mussel', animalId: 'pond_mussel', group: 'fish', name: '清水育珠蚌',
    startedAt: new Date(NOW.getTime() - 300 * 3_600_000).toISOString(),
    matureAt: new Date(NOW.getTime() + 10 * 3_600_000).toISOString(),
    lastCollectedAt: new Date(NOW.getTime() - 100 * 3_600_000).toISOString(),
    fedDay: localDateKey(NOW), fedCount: 0, sick: false,
  });
  const snap = snapshot(s, new Date(NOW), undefined, { phase: 'home', city: '兰州' }, { strictHome: true });
  assert.ok(snap.ranch.collectableCount >= 1, '持续产珠仍应计入可采收');
  assert.equal(snap.ranch.readyHarvestCount, 0, '但未成熟不得计入可出栏');
});

/* ------------------------------------------------------------------ */
/* Bug-6                                                               */
/* ------------------------------------------------------------------ */

test('Bug-6 A: 自然醒注册 piggyback life.handoff 清醒覆盖，不主动 flush/debounce', async (t) => {
  const sink = { sent: [], deferred: [] };
  const ctx = await bootWorld({ host: makeHost(sink) });
  t.after(ctx.cleanup);
  ctx.world.state.asleepFrom = '';
  ctx.world.state.asleepUntil = '';
  await ctx.world.settleAdvanceEffects({
    hours: 8, crossed: [], critical: [], bottomed: [], caught: [], recovered: [], woke: { reason: 'enough', hours: 8 }, completed: [],
  }, new Date(NOW));

  const wake = sink.deferred.find((d) => d.spec.senderKey === 'life:natural-wake');
  assert.ok(wake, '自然醒应注册 life:natural-wake 的 deferred 项');
  assert.equal(wake.spec.type, 'life.handoff');
  assert.deepEqual(wake.spec.tags, ['snapshot']);
  assert.equal(wake.opts.trigger, 'piggyback', '绝不主动唤醒模型（不 flush/debounce）');
  assert.equal(sink.sent.some((e) => e.type === 'life.handoff'), false, '不得回落 pushEvent');

  const out = wake.spec.render();
  assert.ok(out?.text, '清醒时应渲染覆盖文本');
  assert.doesNotMatch(out.text, /💤/, '清醒覆盖不得出现睡眠令牌形状');
  assert.match(out.text, /已自然睡醒/);

  // 再次入睡后 render 作废（不撒谎、零打扰）
  ctx.world.state.asleepFrom = new Date(NOW.getTime() - 60_000).toISOString();
  ctx.world.state.asleepUntil = new Date(NOW.getTime() + 3_600_000).toISOString();
  assert.equal(wake.spec.render(), null, '若下次对话前又睡下，覆盖自动作废');
});

test('Bug-6 B: 旧宿主（无两参 pushDeferred）自然醒不回落 pushEvent', async (t) => {
  const sent = [];
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => { sent.push(e); return e; },
    store: {}, drainPendingEvents: async () => [],
  };
  const ctx = await bootWorld({ host });
  t.after(ctx.cleanup);
  ctx.world.state.asleepFrom = '';
  ctx.world.state.asleepUntil = '';
  await ctx.world.settleAdvanceEffects({
    hours: 6, crossed: [], critical: [], bottomed: [], caught: [], recovered: [], woke: { reason: 'short', hours: 6 }, completed: [],
  }, new Date(NOW));
  assert.equal(sent.filter((e) => e.type === 'life.handoff').length, 0, '旧宿主不得报站刷屏');
});

test('Bug-6 D: 剩余参数宿主 (...args) 的 pushDeferred 不被 .length 误判为旧宿主', async (t) => {
  const deferred = [];
  const sent = [];
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => { sent.push(e); return e; },
    pushDeferred: (...args) => { deferred.push(args); },
    store: {},
    drainPendingEvents: async () => [],
  };
  const ctx = await bootWorld({ host });
  t.after(ctx.cleanup);
  assert.equal(host.pushDeferred.length, 0, 'fixture: 剩余参数函数 .length === 0');
  deferred.length = 0; // 清空 start() 投递的一次性上新备忘，仅测自然醒注册
  ctx.world.state.asleepFrom = '';
  ctx.world.state.asleepUntil = '';
  await ctx.world.settleAdvanceEffects({
    hours: 8, crossed: [], critical: [], bottomed: [], caught: [], recovered: [], woke: { reason: 'enough', hours: 8 }, completed: [],
  }, new Date(NOW));
  assert.equal(deferred.length, 1, '自然醒清醒覆盖必须注册到剩余参数宿主');
  const [spec, opts] = deferred[0];
  assert.equal(spec.senderKey, 'life:natural-wake');
  assert.equal(opts.trigger, 'piggyback');
  assert.equal(sent.length, 0, '不得回落 pushEvent 主动报站');
});

test('Bug-6 C: life.state 睡眠分支保留令牌并带醒点过期边界；ENV/describe 静态预算不变', async (t) => {
  const ctx = await bootWorld();
  t.after(ctx.cleanup);
  ctx.world.state.asleepFrom = new Date(NOW.getTime() - 60_000).toISOString();
  ctx.world.state.asleepUntil = new Date(NOW.getTime() + 3_600_000).toISOString();
  const text = ctx.world.envPromptVars()['life.state'];
  assert.match(text, /\[💤 睡眠中 · 约 \d{2}:\d{2} 醒\]/, 'phase2-systems 门禁依赖该令牌原样保留');
  assert.match(text, /未收到清醒状态更新时/);
  assert.match(text, /已过醒点或已醒则按清醒自然回话/);
  assert.match(text, /life_status/);

  const envMd = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8');
  assert.equal(envMd.replace(/\r/g, '').length, 3054, 'ENV_PROMPT.md 静态预算必须与 城镇版 LF 基线 3054 字符一致');
  const descRaw = readFileSync(new URL('../describe.json', import.meta.url), 'utf8');
  assert.equal(JSON.parse(descRaw).prompts[0].content.replace(/\r\n/g, '\n').trim(), envMd.replace(/\r\n/g, '\n').trim());
});

test('特产实例撞上异物目录时，单独持有、再开档均不代售或发出 Hub 挂单', async t => {
  const { hub, world, call } = await bootHubWorld(t);
  const post = item => call('life_stall', { action: 'post', item, price: 20, stock: 1, use_pantry: false });
  const marks = ['lz_bridge_mark', 'lanzhou_pottery_mark'].map(id => CITY_SPECIALTIES.find(d => d.id === id));
  for (const [a, b] of [marks, [...marks].reverse()]) {
    const other = { id: a.id, catalogId: b.id, name: b.name, category: b.category, city: b.city, charges: 1 };
    world.state.specialties = [other];
    const before = structuredClone(world.state.money);
    for (const reload of [false, true]) {
      if (reload) world.state = normalize(world.state, NOW);
      const held = structuredClone(world.state.specialties);
      const prior = hub.posts.length;
      assert.match((await post(a.id)).text, /未扣库存.*life_buy.*use_specialty/);
      assert.deepEqual(world.state.specialties, held);
      assert.deepEqual(world.state.money, before);
      assert.equal(hub.posts.length, prior);
    }
    const prior = hub.posts.length;
    await post(world.state.specialties[0].id);
    assert.equal(hub.posts.length, prior + 1);
    assert.equal(hub.posts.at(-1).itemName, b.name);
    assert.equal(world.state.specialties.length, 0);
  }
});

test('同轮按全名明确出售时只按实物目录计本钱，不按实例号查价', async t => {
  const ctx = await bootWorld();
  t.after(ctx.cleanup);
  for (const [price, paid] of [[20, 20], [30, 24]]) {
    ctx.world.state.specialties = [{ id: 'lz_bridge_mark', catalogId: 'lanzhou_pottery_mark', name: '马家窑彩陶纹书签', city: '兰州', category: 'souvenir', charges: 1 }];
    const before = ctx.world.state.money.ownCash;
    const res = await ctx.call('life_stall', { action: 'post', item: '马家窑彩陶纹书签', price, stock: 1, use_pantry: false });
    assert.match(res.text, /卖出.*马家窑彩陶纹书签.*库存本钱 20 元/);
    assert.ok(res.text.includes('自有资金入账 ' + paid + ' 元'));
    assert.equal(ctx.world.state.money.ownCash, before + paid - 2);
    assert.equal(ctx.world.state.specialties.length, 0);
  }
});
