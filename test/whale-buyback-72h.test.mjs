/**
 * 单 19 v4 · Life 侧鲸联券摊位 72h 未结算 P0 修复回归：
 * 1) 全品类鲸联券实库存准入（produce/food/writing/craft/photo/music_media/art_print）拦回 0 POST；
 * 2) 先落盘预留后发 POST、落盘失败原样回滚 0 POST、精力仅确认后实扣；
 * 3) 超时/401/403/429/售罄 mine=1 为空均绝不误退，仅终态 cancel committed/cancelled 转正或退货；
 * 4) 旧服 404 不盲重发不盲退；only 当前 hubUrl+petId 严格匹配对账；
 * 5) 到期鲸单在 refreshTownMarket 自动触发 buyback/settle + 收事件入独立鲸账、本地 stock 归零、不动 ownCash。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { writeHubAuthAtomic } from '../src/hub-client.ts';
import { freshState, settleStallAutoBuybacks } from '../src/state.ts';
import { evaluateStallPlan, addPantryItem } from '../src/farm.ts';
import { RECIPES, WORKBENCH_RECIPES, addWorkOutputEntry } from '../src/recipes.ts';
import { readWhaleLedger } from '../src/ledger.ts';

const T0 = Date.parse('2026-12-15T04:00:00Z');

function silentLogger() {
  const warns = [];
  const logs = [];
  const push = (level) => (msg) => { logs.push({ level, msg }); if (level === 'warn') warns.push(String(msg)); };
  return { log: { trace() {}, debug() {}, info: push('info'), warn: push('warn'), error: push('error') }, warns, logs };
}

function ok(data, status = 200) {
  return Response.json({ ok: true, data }, { status });
}
function fail(status, code, message = code) {
  return Response.json({ ok: false, error: { code, message } }, { status });
}

function makeHub() {
  const hub = {
    url: 'https://hub.test.invalid',
    petId: 'pet_me',
    token: 'tok_life',
    clockMs: T0,
    listings: new Map(),
    requests: new Map(),
    events: [],
    nextListing: 0,
    nextEvent: 0,
    calls: [],
    cancelCalls: [],
    settleCalls: 0,
    postOverride: null,
    cancelOverride: null,
    settleOverride: null,
    infoOverride: null,
    onPost: null,
    onCancel: null,
  };
  const listingResponse = (lst) => ({
    id: lst.id,
    meta: lst.meta,
    townId: lst.townId,
    sellerPetId: hub.petId,
    side: 'sell',
    category: lst.category,
    itemCode: lst.itemCode ?? null,
    itemName: lst.itemName,
    unitPrice: lst.unitPrice,
    stockTotal: lst.stockTotal,
    stockLeft: lst.stockLeft,
    status: 'open',
    expiresAt: lst.expiresAt,
    createdAt: lst.createdAt,
  });
  hub.createListing = (body) => {
    const id = `lst_${++hub.nextListing}`;
    const lst = {
      id,
      townId: body.townId,
      category: body.category,
      itemCode: body.itemCode ?? null,
      itemName: body.itemName,
      unitPrice: body.unitPrice,
      stockTotal: body.stockTotal,
      stockLeft: body.stockTotal,
      meta: body.meta ?? {},
      payCurrency: body.meta?.payCurrency === 'whale' ? 'whale' : 'legacy',
      expiresAt: new Date(hub.clockMs + 72 * 3_600_000).toISOString(),
      createdAt: new Date(hub.clockMs).toISOString(),
      buybackSettled: false,
    };
    hub.listings.set(id, lst);
    if (body.clientRequestId) {
      hub.requests.set(body.clientRequestId, {
        status: 'committed',
        fingerprint: JSON.stringify([body.townId, body.category, body.itemCode ?? '', body.itemName, body.unitPrice, body.stockTotal, body.meta?.payCurrency === 'whale' ? 'whale' : 'legacy']),
        listing: listingResponse(lst),
      });
    }
    return lst;
  };
  const originalFetch = globalThis.fetch;
  hub.install = () => {
    globalThis.fetch = async (input, init = {}) => {
      const u = new URL(String(input));
      if (u.origin !== hub.url) throw new Error(`unexpected fetch ${u.href}`);
      const path = u.pathname;
      const method = String(init.method || 'GET').toUpperCase();
      const body = init.body ? JSON.parse(String(init.body)) : {};
      const headers = init.headers instanceof Headers ? init.headers : new Headers(init.headers || {});
      hub.calls.push({ method, path, body, auth: headers.get('authorization') || '' });
      hub.onCancel = hub.onCancel;

      if (path === '/v1/whale-bank/info' && method === 'GET') {
        if (hub.infoOverride) return hub.infoOverride();
        return ok({
          balance: 120, todayBuyUsed: 0, todayBuyLimit: 86, todaySellUsed: 0, todaySellLimit: 120,
          deposits: [],
          barometer: {
            marketTaxRate: 0.05, exchangeRate: 1, buyFeeRate: 0, sellFeeRate: 0.12,
            depositRates: { d7: 0.015, d30: 0.06 }, cpiIndex: 100, yesterdayCount: 0, marketTemp: '冷清',
          },
        });
      }
      if (path === '/v1/market/listings' && method === 'POST') {
        hub.onPost?.(body);
        if (hub.postOverride) return hub.postOverride(body);
        const key = body.clientRequestId;
        if (key && hub.requests.has(key)) {
          const prev = hub.requests.get(key);
          if (prev.status === 'committed') return ok(prev.listing, 200);
          return fail(409, 'REQUEST_CANCELLED', '该建单请求已终态取消，不能再次提交');
        }
        if (body.meta?.payCurrency === 'whale' && ['made_on_spot', 'wholesale'].includes(body.meta?.sourceKind)) {
          return fail(400, 'WHALE_REQUIRES_REAL_INVENTORY', '鲸联券摊位仅接受真实自有库存');
        }
        const lst = hub.createListing(body);
        return ok(listingResponse(lst), 201);
      }
      const cancelMatch = path.match(/^\/v1\/market\/listings\/requests\/([^/]+)\/cancel$/);
      if (cancelMatch && method === 'POST') {
        const key = decodeURIComponent(cancelMatch[1]);
        hub.cancelCalls.push(key);
        hub.onCancel?.(key);
        if (hub.cancelOverride) return hub.cancelOverride(key);
        const prev = hub.requests.get(key);
        if (prev) {
          if (prev.status === 'committed') return ok({ status: 'committed', listing: prev.listing });
          return ok({ status: 'cancelled' });
        }
        hub.requests.set(key, { status: 'cancelled', fingerprint: 'cancelled' });
        return ok({ status: 'cancelled' });
      }
      if (path === '/v1/market/listings' && method === 'GET') {
        return ok({ buyerTownId: 'beijing', listings: [], total: 0 });
      }
      if (path === '/v1/whale-bank/buyback/settle' && method === 'POST') {
        hub.settleCalls += 1;
        if (hub.settleOverride) return hub.settleOverride();
        let settledCount = 0;
        let totalPayoutWhale = 0;
        for (const lst of hub.listings.values()) {
          if (lst.payCurrency !== 'whale' || lst.stockLeft <= 0 || lst.buybackSettled) continue;
          if (Date.parse(lst.expiresAt) > hub.clockMs) continue;
          lst.buybackSettled = true;
          const qty = lst.stockLeft;
          const amount = Math.round(qty * lst.unitPrice * 0.6 * 100) / 100;
          totalPayoutWhale = Math.round((totalPayoutWhale + amount) * 100) / 100;
          settledCount += 1;
          hub.events.push({
            id: ++hub.nextEvent,
            sourceExt: 'life',
            eventType: 'market.buyback_settled',
            refId: lst.id,
            payload: {
              listingId: lst.id, itemName: lst.itemName, qty,
              buybackAmount: amount, buybackRatePct: 60, townId: 'beijing', townName: '北京',
            },
            expiresAt: new Date(hub.clockMs + 30 * 86_400_000).toISOString(),
            createdAt: new Date(hub.clockMs).toISOString(),
          });
        }
        return ok({ settledCount, totalPayoutWhale, skippedTreasuryLow: 0, auditedCount: 0 });
      }
      if (path === '/v1/inbox/sync' && method === 'GET') {
        const after = Number(u.searchParams.get('after_id') || 0);
        const events = hub.events.filter((e) => e.id > after);
        return ok({ events, nextAfterId: events.length ? Math.max(...events.map((e) => e.id)) : after });
      }
      if (path === '/v1/inbox/ack' && method === 'POST') {
        return ok({ ackedCount: Array.isArray(body.eventIds) ? body.eventIds.length : 0 });
      }
      if (path === '/v1/market/orders' && method === 'GET') return ok({ orders: [] });
      if (path === '/v1/market/orders/settle' && method === 'POST') return ok({ settledIds: [] });
      if (path === '/v1/errands' && method === 'GET') return ok({ townId: 'beijing', errands: [] });
      if (path === '/v1/social/conversations' && method === 'GET') return ok({ conversations: [] });
      if (path === '/v1/towns/beijing/residents' && method === 'GET') return ok({ residents: [] });
      if (path === '/v1/towns/beijing' && method === 'GET') {
        return ok({ id: 'beijing', name: '北京', notice: '', streets: ['前门'], buffs: {}, metaVersion: 1 });
      }
      if (path === '/v1/towns' && method === 'GET') return ok({ towns: [{ id: 'beijing', name: '北京' }] });
      if (path === '/v1/core/catalog/snapshot' && method === 'GET') return ok({ version: 1, items: [], jobs: [] });
      if (path === '/v1/shops' && method === 'GET') return ok({ shops: [] });
      if (path === '/v1/social/visits/unclaimed' && method === 'GET') return fail(404, 'NOT_FOUND', 'not found');
      return fail(404, 'NOT_FOUND', `mock hub missing ${method} ${path}`);
    };
  };
  hub.uninstall = () => { globalThis.fetch = originalFetch; };
  hub.postCount = () => hub.calls.filter((c) => c.method === 'POST' && c.path === '/v1/market/listings').length;
  hub.resetCalls = () => {
    hub.calls = [];
    hub.cancelCalls = [];
    hub.settleCalls = 0;
  };
  hub.listingFor = (id) => hub.listings.get(id);
  hub.markExpired = (id) => {
    const lst = hub.listings.get(id);
    lst.expiresAt = new Date(hub.clockMs - 60_000).toISOString();
    return lst.expiresAt;
  };
  hub.install();
  return hub;
}

function makeWorld(t, hub, opts = {}) {
  const dir = opts.dir ?? mkdtempSync(join(tmpdir(), 'life-w72-'));
  const nowMs = opts.nowMs ?? T0;
  if (!opts.reuseAuth) {
    writeHubAuthAtomic(dir, {
      schema: 1, hubUrl: hub.url, petId: hub.petId, token: hub.token,
      displayName: '测试鱼', updatedAt: new Date(nowMs).toISOString(),
    });
  }
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: hub.url, hubTownId: 'beijing' },
    dataDir: dir,
    botName: '测试鱼',
    now: () => new Date(nowMs),
  });
  const logger = silentLogger();
  world.host = {
    log: logger.log,
    pushEvent: async (e) => e,
    pushDeferred() {},
    drainPendingEvents: async () => [],
  };
  world.log = logger.log;
  if (!opts.keepState) {
    world.state.vitals.energy = 80;
    Object.assign(world.state.money, { ownCash: 200, allowanceCash: 0, cash: 200, walletVersion: 2 });
  }
  const call = (name, args = {}) => world.tools().find((x) => x.name === name).handler(args);
  const cleanupDir = opts.dir ? null : dir;
  t.after(async () => {
    try { await world.stop(); } catch { /* ignore */ }
    if (cleanupDir) rmSync(cleanupDir, { recursive: true, force: true });
  });
  return { world, dir, call, logger };
}

function addTeaStock(world, count = 3) {
  const wb = WORKBENCH_RECIPES.find((w) => w.id === 'wb_calm_tea');
  assert.ok(wb, 'fixture: wb_calm_tea 应存在');
  const wo = addWorkOutputEntry(world.state.workOutputs, {
    jobId: wb.id, jobName: wb.stationLabel, domain: wb.domain, name: wb.name,
    quality: 'good', qualityLabel: '良品', value: 30, createdAt: new Date(T0).toISOString(),
  });
  wo.count = count;
  return wo;
}

function addScallionPantry(world, qty = 3, quality = 'fine', qualityLabel = '精品') {
  addPantryItem(world.state.pantry, {
    itemId: 'scallion', kind: 'herb', name: '香葱与罗勒', qty,
    freshVeg: true, origin: 'home-grown', unitCost: 3,
    acquiredAt: new Date(T0).toISOString(),
    quality, qualityLabel,
  });
}

function readSavedState(dir) {
  return JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
}

test('判据2① 全品类鲸联券实库存准入：无真实自有现货一律拦回且 0 POST；legacy/单机行为不变', async (t) => {
  const s = freshState(new Date(T0));
  // produce：无自产储物篮（原本可早市现批）
  const prodWhale = evaluateStallPlan(s, { item: '香葱与罗勒', price: 8, stock: 2, freshVeg: true, payCurrency: 'whale' });
  assert.equal(prodWhale.ok, false, 'produce 无货现批必须被鲸联券准入拦回');
  assert.match(prodWhale.reason, /鲸联券.*(收获|现货|库存)/);
  const prodLegacy = evaluateStallPlan(s, { item: '香葱与罗勒', price: 8, stock: 2, freshVeg: true, payCurrency: 'legacy' });
  assert.equal(prodLegacy.ok, true, 'legacy 元摊仍允许早市现批补数');

  // food：无成品菜/作品仓成品（原本可现做）
  const dish = RECIPES[0];
  const foodWhale = evaluateStallPlan(s, { item: dish.name, price: 10, stock: 1, freshVeg: false, category: 'food', payCurrency: 'whale' });
  assert.equal(foodWhale.ok, false, 'food 无成品现做必须被鲸联券准入拦回');
  assert.match(foodWhale.reason, /鲸联券.*成品/);
  const foodLegacy = evaluateStallPlan(s, { item: dish.name, price: 10, stock: 1, freshVeg: false, category: 'food', payCurrency: 'legacy' });
  assert.equal(foodLegacy.ok, true, 'legacy 元摊仍允许现做');

  for (const [category, item] of [
    ['writing', '测试鲸摊手札'],
    ['craft', '测试鲸摊手作'],
    ['photo', '测试鲸摊影像周边'],
    ['music_media', '测试鲸摊音像谱'],
    ['art_print', '测试鲸摊画作印品'],
  ]) {
    const whalePlan = evaluateStallPlan(s, { item, price: 10, stock: 1, freshVeg: false, category, payCurrency: 'whale' });
    assert.equal(whalePlan.ok, false, `${category} 无货现造必须被鲸联券准入拦回`);
    assert.match(whalePlan.reason, /鲸联券.*(成品|现货|库存)/);
    const legacyPlan = evaluateStallPlan(s, { item, price: 10, stock: 1, freshVeg: false, category, payCurrency: 'legacy' });
    assert.equal(legacyPlan.ok, true, `${category} legacy 元摊现造行为应保持`);
  }

  // 端到端：world 鲸市下所有品类无货挂摊均在 evaluateStallPlan 拦回，不发 POST、不动库存/资金/精力
  const hub = makeHub();
  const { world, call } = makeWorld(t, hub);
  const beforeMoney = world.state.money.ownCash;
  const beforeEnergy = world.state.vitals.energy;
  for (const [category, item, extra] of [
    ['produce', '香葱与罗勒', { freshVeg: true, stock: 2 }],
    ['food', dish.name, { stock: 1 }],
    ['writing', '测试鲸摊手札', { stock: 1 }],
    ['craft', '测试鲸摊手作', { stock: 1 }],
    ['photo', '测试鲸摊影像周边', { stock: 1 }],
    ['music_media', '测试鲸摊音像谱', { stock: 1 }],
    ['art_print', '测试鲸摊画作印品', { stock: 1 }],
  ]) {
    const res = await call('life_stall', {
      action: 'post', item, price: 10, category, ...extra,
    });
    assert.match(res.text, /鲸联券.*(现货|成品|库存)/, `${category}: ${res.text}`);
  }
  assert.equal(hub.postCount(), 0, '所有无货品类都应被本地准入拦回，0 次 POST');
  assert.equal(world.state.pendingStallPosts.length, 0);
  assert.equal(world.state.money.ownCash, beforeMoney);
  assert.equal(world.state.vitals.energy, beforeEnergy);
});

test('判据2② 先落盘预留后发 POST：发 POST 前内存/磁盘已预扣且精力未扣；落盘失败原样回滚 0 POST', async (t) => {
  // 落盘失败回滚
  {
    const hub = makeHub();
    const { world, dir, call } = makeWorld(t, hub);
    addScallionPantry(world, 2, 'fine', '精品');
    const beforeMoney = world.state.money.ownCash;
    const beforeEnergy = world.state.vitals.energy;
    const beforePantry = JSON.stringify(world.state.pantry);
    const origSave = world.store.save.bind(world.store);
    let failSave = true;
    world.store.save = (st) => {
      if (failSave) throw new Error('disk full');
      return origSave(st);
    };
    const res = await call('life_stall', {
      action: 'post', item: '香葱与罗勒', price: 8, stock: 2, category: 'produce', use_pantry: true,
    });
    assert.match(res.text, /落盘失败|未发出/);
    assert.equal(hub.postCount(), 0, 'store.save 抛错后必须 0 次 HTTP POST');
    assert.equal(world.state.pendingStallPosts.length, 0);
    assert.equal(JSON.stringify(world.state.pantry), beforePantry, '落盘失败应原样还原储物篮批次（含品质）');
    assert.equal(world.state.money.ownCash, beforeMoney, '落盘失败应原样退回 ownCash');
    assert.equal(world.state.vitals.energy, beforeEnergy, '落盘失败不得扣精力');
    assert.equal(existsSync(join(dir, 'life-state.json')), false);
    failSave = false;
  }

  // 成功路径：POST 在途时 already reserved on disk, energy / craft skill not yet deducted
  {
    const hub = makeHub();
    const { world, dir, call } = makeWorld(t, hub);
    const wo = addTeaStock(world, 3);
    const baseEnergy = world.state.vitals.energy;
    const baseMoney = world.state.money.ownCash;
    const baseSkill = world.state.skills.craft ?? 0;
    let during = null;
    hub.onPost = (body) => {
      const disk = readSavedState(dir);
      during = {
        body,
        pendingMem: world.state.pendingStallPosts.length,
        pendingDisk: Array.isArray(disk.pendingStallPosts) ? disk.pendingStallPosts.length : 0,
        diskPendingId: disk.pendingStallPosts?.[0]?.clientRequestId,
        diskPendingJob: disk.pendingStallPosts?.[0]?.itemName,
        energy: world.state.vitals.energy,
        woCount: world.state.workOutputs.find((x) => x.id === wo.id)?.count,
        ownCash: world.state.money.ownCash,
        stallRecords: world.state.stallRecords.length,
      };
    };
    const res = await call('life_stall', {
      action: 'post', item: wo.name, _workOutputId: wo.id, stock: 2, price: 20,
    });
    assert.match(res.text, /摊子挂上/, res.text);
    assert.ok(during, 'POST 应被 mock hub 收到');
    assert.equal(during.pendingMem, 1, 'POST 发出前 pendingStallPosts 应已在内存');
    assert.equal(during.pendingDisk, 1, 'POST 发出前 pendingStallPosts 应已落盘');
    assert.ok(during.diskPendingId, '落盘记录应带 clientRequestId');
    assert.equal(during.diskPendingJob, wo.name);
    assert.equal(during.woCount, 1, 'POST 发出前库存已原子预扣（3→1）');
    assert.ok(during.ownCash < baseMoney, 'POST 发出前 ownCash 已预扣打包本钱');
    assert.equal(during.energy, baseEnergy, '精力必须延后到确认 2xx 才实扣（POST 在途时仍是原值）');
    assert.equal(during.stallRecords, 0, '2xx 前不得写 stallRecords');
    assert.equal(during.body.clientRequestId, during.diskPendingId, 'POST 应携带落盘的 clientRequestId');
    assert.equal(during.body.meta.sourceKind, 'work_output', 'hubCreateListing 应传准确 sourceKind');
    assert.equal(during.body.meta.payCurrency, 'whale');
    assert.equal(hub.requests.get(during.body.clientRequestId)?.status, 'committed');

    // 2xx 后转正：入 stallRecords、清 pending、扣精力
    assert.equal(world.state.pendingStallPosts.length, 0);
    assert.equal(world.state.stallRecords.length, 1);
    const rec = world.state.stallRecords[0];
    assert.equal(rec.payCurrency, 'whale');
    assert.equal(rec.stock, 2);
    assert.ok(world.state.vitals.energy < baseEnergy, '确认 2xx 后才实扣精力');
    assert.equal(world.state.workOutputs.find((x) => x.id === wo.id)?.count, 1);
    assert.equal(world.state.skills.craft ?? 0, baseSkill, '非 craft 品类不涨手作熟练度');

    // 持久化后能重载（pending 已清）
    const diskAfter = readSavedState(dir);
    assert.equal(diskAfter.pendingStallPosts.length, 0);
    assert.equal(diskAfter.stallRecords.at(-1).id, rec.id);
  }

  // 首发明确业务拒单：原子退回预留并清 pending，不扣精力
  for (const [status, code] of [
    [400, 'WHALE_REQUIRES_REAL_INVENTORY'],
    [409, 'STALL_LIMIT_REACHED'],
    [409, 'REQUEST_CANCELLED'],
    [403, 'LISTING_TOWN_MISMATCH'],
  ]) {
    const hub = makeHub();
    const { world, call } = makeWorld(t, hub);
    const wo = addTeaStock(world, 2);
    const baseEnergy = world.state.vitals.energy;
    const baseMoney = world.state.money.ownCash;
    hub.postOverride = () => fail(status, code, '明确业务拒单');
    const res = await call('life_stall', {
      action: 'post', item: wo.name, _workOutputId: wo.id, stock: 2, price: 20,
    });
    assert.match(res.text, /明确业务拒单/, `${code}: ${res.text}`);
    assert.match(res.text, /退回|未落单/);
    assert.equal(hub.postCount(), 1);
    assert.equal(world.state.pendingStallPosts.length, 0);
    const restoredQty = world.state.workOutputs.filter((x) => x.name === wo.name).reduce((sum, x) => sum + (x.count ?? 0), 0);
    assert.equal(restoredQty, 2, `${code}: 预留库存应原子退回`);
    assert.equal(world.state.money.ownCash, baseMoney, `${code}: 预留 ownCash 应退回`);
    assert.equal(world.state.vitals.energy, baseEnergy, `${code}: 未落单不扣精力`);
    assert.equal(world.state.stallRecords.length, 0);
  }
});

test('判据2③ 超时重启安全：401/403/429 与售罄 mine=1 为空绝不误退；终态 committed 才转正', async (t) => {
  const hub = makeHub();
  const dir = mkdtempSync(join(tmpdir(), 'life-w72-timeout-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // 首发：服务端已提交但客户端超时断线
  const w1 = makeWorld(t, hub, { dir });
  const wo = addTeaStock(w1.world, 3);
  const baseEnergy = w1.world.state.vitals.energy;
  const baseMoney = w1.world.state.money.ownCash;
  hub.postOverride = (body) => {
    const lst = hub.createListing(body);
    void lst;
    throw new Error('客户端等待回执超时');
  };
  const first = await w1.call('life_stall', {
    action: 'post', item: wo.name, _workOutputId: wo.id, stock: 2, price: 20,
  });
  assert.match(first.text, /未确认|待核对/);
  assert.equal(hub.postCount(), 1);
  assert.equal(w1.world.state.pendingStallPosts.length, 1);
  assert.equal(w1.world.state.pendingStallPosts[0].uncertain, true);
  const reqId = w1.world.state.pendingStallPosts[0].clientRequestId;
  const committed = hub.requests.get(reqId);
  assert.equal(committed?.status, 'committed');
  const listingId = committed.listing.id;
  assert.equal(w1.world.state.workOutputs.find((x) => x.id === wo.id)?.count, 1, '预留已扣');
  assert.ok(w1.world.state.money.ownCash < baseMoney, '预留 ownCash 已扣');
  assert.equal(w1.world.state.vitals.energy, baseEnergy, '不确定时精力未扣');
  assert.equal(w1.world.state.stallRecords.length, 0);
  // 落盘 uncertain=true
  const saved1 = readSavedState(dir);
  assert.equal(saved1.pendingStallPosts.length, 1);
  assert.equal(saved1.pendingStallPosts[0].uncertain, true);
  await w1.world.stop();
  hub.postOverride = null;

  // 模拟挂单已在 Hub 售罄：mine=1 返回空（客户端绝不能据为空推断未建单）
  hub.listingFor(listingId).stockLeft = 0;
  // mine=1 列表在 mock 中恒为空，已覆盖「mine=1 为空」场景

  // 重启：对账遇 401 / 403(auth) / 429 / 断网 一律保持挂起，不退货、不重发 POST
  const w2 = makeWorld(t, hub, { dir, reuseAuth: true, keepState: true });
  assert.equal(w2.world.state.pendingStallPosts.length, 1, '重启后应从磁盘恢复 pendingStallPosts');
  assert.equal(w2.world.state.pendingStallPosts[0].clientRequestId, reqId);
  const beforeEnergy2 = w2.world.state.vitals.energy;
  for (const failFactory of [
    () => fail(401, 'UNAUTHORIZED', 'unauthorized'),
    () => fail(403, 'ACCOUNT_BANNED', 'banned'),
    () => fail(429, 'RATE_LIMITED', 'rate limited'),
    () => { throw new Error('network down'); },
  ]) {
    hub.cancelOverride = failFactory;
    hub.resetCalls();
    await w2.world.refreshTownMarket(w2.world.stateGeneration);
    assert.equal(hub.postCount(), 0, '对账阶段绝不重发 POST /v1/market/listings');
    assert.equal(w2.world.state.pendingStallPosts.length, 1, '未决对账必须保持挂起');
    assert.equal(w2.world.state.workOutputs.find((x) => x.id === wo.id)?.count, 1, '未决对账绝不误退库存');
    assert.equal(w2.world.state.money.ownCash, w1.world.state.money.ownCash, '未决对账绝不误退资金');
    assert.equal(w2.world.state.vitals.energy, beforeEnergy2, '未决对账不得扣精力');
    assert.equal(w2.world.state.stallRecords.length, 0, '未决对账不得写摊位');
  }

  // 终态 cancel 命中 committed：按回执转正、清 pending、绝不退货
  hub.cancelOverride = null;
  hub.resetCalls();
  await w2.world.refreshTownMarket(w2.world.stateGeneration);
  assert.equal(hub.postCount(), 0, '终态对账走了 cancel，不再重发 POST');
  assert.deepEqual(hub.cancelCalls, [reqId]);
  assert.equal(w2.world.state.pendingStallPosts.length, 0);
  assert.equal(w2.world.state.stallRecords.length, 1);
  const rec = w2.world.state.stallRecords[0];
  assert.equal(rec.id, listingId);
  assert.equal(rec.payCurrency, 'whale');
  assert.equal(rec.stock, 2);
  assert.equal(w2.world.state.workOutputs.find((x) => x.id === wo.id)?.count, 1, '转正绝不退货');
  assert.equal(w2.world.state.money.ownCash, w1.world.state.money.ownCash, '转正绝不退款');
  assert.ok(w2.world.state.vitals.energy < beforeEnergy2, '终态 committed 转正时才实扣精力');
});

test('判据2③ 终态 cancelled 才安全退货：reservedPantry 保留 quality/qualityLabel 精准退回；旧服 404 不盲退不盲重发', async (t) => {
  // cancelled 退货（含 quality/qualityLabel 保真）
  {
    const hub = makeHub();
    const dir = mkdtempSync(join(tmpdir(), 'life-w72-cancel-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const w1 = makeWorld(t, hub, { dir });
    addScallionPantry(w1.world, 3, 'fine', '精品');
    const baseMoney = w1.world.state.money.ownCash;
    const baseEnergy = w1.world.state.vitals.energy;
    hub.postOverride = () => { throw new Error('断线，服务端未收到'); };
    const res = await w1.call('life_stall', {
      action: 'post', item: '香葱与罗勒', price: 8, stock: 2, category: 'produce', use_pantry: true,
    });
    assert.match(res.text, /未确认|待核对/);
    assert.equal(hub.postCount(), 1);
    assert.equal(w1.world.state.pendingStallPosts.length, 1);
    assert.equal(w1.world.state.pendingStallPosts[0].uncertain, true);
    const reqId = w1.world.state.pendingStallPosts[0].clientRequestId;
    assert.equal(w1.world.state.pantry.find((p) => p.name === '香葱与罗勒')?.qty, 1, '预留已扣 2 份');
    assert.ok(w1.world.state.money.ownCash < baseMoney, '预留打包费已扣');
    assert.equal(w1.world.state.vitals.energy, baseEnergy);
    // 落盘 reservedPantry 保留单 21 批次品质
    const saved = readSavedState(dir);
    const savedPending = saved.pendingStallPosts[0];
    assert.equal(savedPending.reservedPantry.length, 1);
    assert.equal(savedPending.reservedPantry[0].quality, 'fine');
    assert.equal(savedPending.reservedPantry[0].qualityLabel, '精品');
    assert.equal(savedPending.reservedCash, baseMoney - w1.world.state.money.ownCash);
    await w1.world.stop();
    hub.postOverride = null;

    // 重启后对账：Hub 无记录 → 原子立碑 cancelled → 安全退货
    const w2 = makeWorld(t, hub, { dir, reuseAuth: true, keepState: true });
    hub.resetCalls();
    await w2.world.refreshTownMarket(w2.world.stateGeneration);
    assert.equal(hub.postCount(), 0);
    assert.deepEqual(hub.cancelCalls, [reqId]);
    assert.equal(hub.requests.get(reqId)?.status, 'cancelled');
    assert.equal(w2.world.state.pendingStallPosts.length, 0);
    assert.equal(w2.world.state.stallRecords.length, 0);
    const pan = w2.world.state.pantry.find((p) => p.name === '香葱与罗勒');
    assert.equal(pan?.qty, 3, 'cancelled 后预留库存应原数退回');
    assert.equal(pan?.quality, 'fine', 'reservedPantry 退回必须保留 quality');
    assert.equal(pan?.qualityLabel, '精品', 'reservedPantry 退回必须保留 qualityLabel');
    assert.equal(w2.world.state.money.ownCash, baseMoney, 'cancelled 后预留 ownCash 应退回');
    assert.equal(w2.world.state.vitals.energy, baseEnergy, 'cancelled 未落单绝不扣精力');
    // 再次同步幂等：pending 已清，不重复退货/取消
    hub.resetCalls();
    await w2.world.refreshTownMarket(w2.world.stateGeneration);
    assert.equal(hub.cancelCalls.length, 0);
    assert.equal(w2.world.state.pantry.find((p) => p.name === '香葱与罗勒')?.qty, 3);
  }

  // 旧服 404：保持挂起，不盲重发、不盲退
  {
    const hub = makeHub();
    const dir = mkdtempSync(join(tmpdir(), 'life-w72-oldsrv-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const w1 = makeWorld(t, hub, { dir });
    const wo = addTeaStock(w1.world, 3);
    const baseMoney = w1.world.state.money.ownCash;
    hub.postOverride = () => { throw new Error('timeout before commit'); };
    const res = await w1.call('life_stall', {
      action: 'post', item: wo.name, _workOutputId: wo.id, stock: 2, price: 20,
    });
    assert.match(res.text, /未确认|待核对/);
    const reqId = w1.world.state.pendingStallPosts[0].clientRequestId;
    const spentCash = w1.world.state.money.ownCash;
    assert.ok(spentCash < baseMoney);
    await w1.world.stop();
    hub.postOverride = null;

    const w2 = makeWorld(t, hub, { dir, reuseAuth: true, keepState: true });
    hub.cancelOverride = () => fail(404, 'NOT_FOUND', 'not found');
    hub.resetCalls();
    await w2.world.refreshTownMarket(w2.world.stateGeneration);
    assert.equal(hub.postCount(), 0, '旧服 404 不得盲重发 POST');
    assert.equal(hub.cancelCalls.length, 1);
    assert.equal(w2.world.state.pendingStallPosts.length, 1, '旧服 404 必须保持挂起');
    assert.equal(w2.world.state.workOutputs.find((x) => x.id === wo.id)?.count, 1, '旧服 404 绝不盲退库存');
    assert.equal(w2.world.state.money.ownCash, spentCash, '旧服 404 绝不盲退资金');
    assert.equal(w2.world.state.stallRecords.length, 0);
    assert.ok(w2.logger.warns.some((m) => m.includes('旧服 404')), '旧服 404 应打清晰告警');
    // 再同步依旧不盲退/不盲重发
    hub.resetCalls();
    await w2.world.refreshTownMarket(w2.world.stateGeneration);
    assert.equal(hub.postCount(), 0);
    assert.equal(w2.world.state.pendingStallPosts.length, 1);
    assert.equal(w2.world.state.workOutputs.find((x) => x.id === wo.id)?.count, 1);
  }

  // 严格匹配：仅当前 hubUrl + petId 的预留单参与对账
  {
    const hub = makeHub();
    const { world, call } = makeWorld(t, hub);
    const wo = addTeaStock(world, 3);
    hub.postOverride = () => { throw new Error('timeout'); };
    await call('life_stall', { action: 'post', item: wo.name, _workOutputId: wo.id, stock: 1, price: 20 });
    hub.postOverride = null;
    assert.equal(world.state.pendingStallPosts.length, 1);
    const pending = world.state.pendingStallPosts[0];
    hub.resetCalls();
    world.state.pendingStallPosts.push({
      ...pending,
      clientRequestId: 'other-pet-pending',
      petId: 'pet_other',
    });
    await world.refreshTownMarket(world.stateGeneration);
    assert.deepEqual(hub.cancelCalls, [pending.clientRequestId], '只应对当前 hubUrl+petId 严格匹配的单对账');
    assert.equal(world.state.pendingStallPosts.length, 1);
    assert.equal(world.state.pendingStallPosts[0].clientRequestId, 'other-pet-pending');
  }
});

test('判据2④ 到期鲸单在 refreshTownMarket 自动触发 buyback/settle + 收事件入独立鲸账、stock 归零、不动 ownCash', async (t) => {
  const hub = makeHub();
  const { world, dir, call } = makeWorld(t, hub);
  const wo = addTeaStock(world, 3);
  const res = await call('life_stall', { action: 'post', item: wo.name, _workOutputId: wo.id, stock: 2, price: 20 });
  assert.match(res.text, /摊子挂上/, res.text);
  const rec = world.state.stallRecords.at(-1);
  assert.equal(rec.payCurrency, 'whale');
  assert.equal(rec.stock, 2);
  const ownCashAfterPost = world.state.money.ownCash;
  const listing = hub.listingFor(rec.id);
  assert.ok(listing, '挂单应落到 Hub');

  // 未到期前不触发结算
  hub.resetCalls();
  await world.refreshTownMarket(world.stateGeneration);
  assert.equal(hub.settleCalls, 0, '未到期鲸单不应触发 buyback/settle');
  assert.equal(hub.postCount(), 0);

  // 到期：本地 expiresAt 与 Hub listing 均过期
  const expiresAt = hub.markExpired(rec.id);
  rec.expiresAt = expiresAt;
  hub.resetCalls();
  await world.refreshTownMarket(world.stateGeneration);

  assert.equal(hub.settleCalls, 1, 'refreshTownMarket 应在 hubSyncInbox 前兜底触发 buyback/settle');
  const settleCall = hub.calls.find((c) => c.path === '/v1/whale-bank/buyback/settle');
  assert.equal(settleCall?.method, 'POST');
  assert.equal(settleCall?.auth, `Bearer ${hub.token}`);
  assert.ok(hub.calls.findIndex((c) => c.path === '/v1/whale-bank/buyback/settle')
    < hub.calls.findIndex((c) => c.path === '/v1/inbox/sync'), 'buyback/settle 必须发生在同轮 inbox/sync 之前');

  // 同轮 inbox 拉回 market.buyback_settled：入独立鲸账、本地 stock 归零、ownCash 不变
  assert.equal(rec.stock, 0, '收到 market.buyback_settled 后本地摊位 stock 应归零');
  assert.equal(world.state.money.ownCash, ownCashAfterPost, '到期回购事件入鲸账，不应改动 ownCash');
  const whaleRows = readWhaleLedger(dir);
  assert.equal(whaleRows.length, 1, '应入独立鲸账 1 条');
  assert.equal(whaleRows[0].id, 'whale-inbox-1');
  assert.equal(whaleRows[0].kind, 'income');
  assert.equal(whaleRows[0].source, 'stall_buyback');
  assert.equal(whaleRows[0].amount, 24, '2 份 × 20 鲸 × 60% = 24 鲸');
  assert.equal(whaleRows[0].itemName, wo.name);

  // settleStallAutoBuybacks 维持跳过鲸单不变
  const future = T0 + 73 * 3_600_000;
  rec.stock = 2;
  assert.deepEqual(settleStallAutoBuybacks(world.state, future), [], 'settleStallAutoBuybacks 必须继续跳过鲸联券挂单');
  assert.equal(rec.stock, 2);
  assert.equal(world.state.money.ownCash, ownCashAfterPost);
});

test('判据2④ 旧服 404 / 断网时到期鲸单兜底安全降级不阻塞主同步', async (t) => {
  const hub = makeHub();
  const { world, call } = makeWorld(t, hub);
  const wo = addTeaStock(world, 2);
  await call('life_stall', { action: 'post', item: wo.name, _workOutputId: wo.id, stock: 2, price: 20 });
  const rec = world.state.stallRecords.at(-1);
  rec.expiresAt = hub.markExpired(rec.id);
  const beforeCash = world.state.money.ownCash;

  hub.settleOverride = () => fail(404, 'NOT_FOUND', 'not found');
  hub.resetCalls();
  await world.refreshTownMarket(world.stateGeneration);
  assert.equal(hub.settleCalls, 1);
  assert.ok(hub.calls.some((c) => c.path === '/v1/inbox/sync'), '即使旧服 404 也应继续同轮 inbox sync');
  assert.equal(rec.stock, 2, '旧服无法结算时不误清本地 stock');
  assert.equal(world.state.money.ownCash, beforeCash);

  hub.settleOverride = () => { throw new Error('network down'); };
  // 冷却期内不重复调用 settle；改冷却外验证断网安全降级仍不抛错
  world.lastWhaleBuybackSettleMs = T0 - 10 * 60_000;
  await world.refreshTownMarket(world.stateGeneration);
  assert.equal(hub.settleCalls, 2);
  assert.equal(rec.stock, 2);
  assert.equal(world.state.money.ownCash, beforeCash);
});

test('真 Hub 联调：鲸单超时重启→终态 cancel 命中 committed 转正；到期后兜底 settle 入鲸账并清 stock', { skip: !process.env.HUB_ROOT }, async (t) => {
  const load = (p) => import(pathToFileURL(join(process.env.HUB_ROOT, p)).href);
  const { createApp } = await load('dist/app.js');
  const { loadConfig } = await load('dist/config.js');
  const { runSeed } = await load('dist/db/seed.js');
  const { runMigrations } = await load('dist/db/migrate.js');
  const { createPglitePool } = await load('tests/helpers/pglite-pool.ts');

  const pool = createPglitePool();
  const dir = mkdtempSync(join(tmpdir(), 'life-w72-real-'));
  const origFetch = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = origFetch;
    try { await pool.close(); } catch { /* ignore */ }
    rmSync(dir, { recursive: true, force: true });
  });
  await runMigrations(pool);
  await runSeed(pool);
  const { app } = createApp({ pool, config: loadConfig({ enableRateLimit: false }) });
  const url = 'https://hub.real.invalid';
  let dropAfterCommit = false;
  const seen = { settleCalls: 0, cancelCalls: 0 };
  globalThis.fetch = async (input, init = {}) => {
    assert.ok(String(input).startsWith(url + '/v1/'));
    const method = String(init.method || 'GET').toUpperCase();
    const response = app.request(input, init);
    if (String(input).endsWith('/v1/whale-bank/buyback/settle') && method === 'POST') seen.settleCalls += 1;
    if (String(input).includes('/cancel') && method === 'POST') seen.cancelCalls += 1;
    if (dropAfterCommit && method === 'POST' && String(input).endsWith('/v1/market/listings')) {
      dropAfterCommit = false;
      const committed = await response;
      assert.equal(committed.status, 201, '真实 Hub 应已提交建单');
      throw new Error('模拟客户端在提交后丢失回执');
    }
    return response;
  };
  let clockMs = Date.now();
  const makeRealWorld = (keepState = false) => {
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: url, hubTownId: 'beijing' },
      dataDir: dir, botName: '实接鱼', now: () => new Date(clockMs),
    });
    const logger = silentLogger();
    world.host = { log: logger.log, pushEvent: async (e) => e, pushDeferred() {}, drainPendingEvents: async () => [] };
    world.log = logger.log;
    if (!keepState) {
      world.state.vitals.energy = 90;
      Object.assign(world.state.money, { ownCash: 300, allowanceCash: 0, cash: 300, walletVersion: 2 });
    }
    return { world, logger, call: (n, a = {}) => world.tools().find((x) => x.name === n).handler(a) };
  };
  // 首次注册与入城
  let w1 = makeRealWorld();
  const auth = await w1.world.ensureHubReady(w1.world.stateGeneration);
  assert.ok(auth, w1.world.hubAuthError);
  const joinRes = await app.request(url + '/v1/towns/beijing/join', {
    method: 'POST',
    headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ street: 'qianmen' }),
  });
  assert.ok(joinRes.ok, '入城应成功');
  const wb = WORKBENCH_RECIPES.find((w) => w.id === 'wb_calm_tea');
  const wo = addWorkOutputEntry(w1.world.state.workOutputs, {
    jobId: wb.id, jobName: wb.stationLabel, domain: wb.domain, name: wb.name,
    quality: 'good', qualityLabel: '良品', value: 30, createdAt: new Date(clockMs).toISOString(),
  });
  wo.count = 3;
  const baseEnergy = w1.world.state.vitals.energy;
  dropAfterCommit = true;
  const first = await w1.call('life_stall', { action: 'post', item: wo.name, _workOutputId: wo.id, stock: 2, price: 20 });
  assert.match(first.text, /未确认|待核对/, first.text);
  assert.equal(w1.world.state.pendingStallPosts.length, 1);
  assert.equal(w1.world.state.pendingStallPosts[0].uncertain, true);
  const reqId = w1.world.state.pendingStallPosts[0].clientRequestId;
  const spentCash = w1.world.state.money.ownCash;
  assert.ok(spentCash < 300);
  assert.equal(w1.world.state.vitals.energy, baseEnergy);
  await w1.world.stop();

  // 重启：真实 Hub 终态 cancel 命中已提交请求 → 转正，绝不退货
  const w2 = makeRealWorld(true);
  assert.equal(w2.world.state.pendingStallPosts[0]?.clientRequestId, reqId);
  await w2.world.refreshTownMarket(w2.world.stateGeneration);
  assert.equal(seen.cancelCalls, 1);
  assert.equal(w2.world.state.pendingStallPosts.length, 0);
  assert.equal(w2.world.state.stallRecords.length, 1);
  const rec = w2.world.state.stallRecords.at(-1);
  assert.equal(rec.payCurrency, 'whale');
  assert.equal(rec.stock, 2);
  assert.equal(w2.world.state.workOutputs.reduce((s, x) => s + (x.count ?? 0), 0), 1, '转正后余 1 份，不退货');
  assert.equal(w2.world.state.money.ownCash, spentCash, '转正不退款');
  assert.ok(w2.world.state.vitals.energy < baseEnergy, '终态转正后实扣精力');

  // 真实 Hub 到期回购：改库过期并由 refreshTownMarket 兜底 settle，同轮 inbox 回事件入鲸账
  await pool.query(`UPDATE market_listings SET expires_at = now() - interval '1 minute' WHERE id = $1`, [rec.id]);
  clockMs = Date.now() + 80 * 3_600_000;
  const beforeCash2 = w2.world.state.money.ownCash;
  await w2.world.refreshTownMarket(w2.world.stateGeneration);
  assert.ok(seen.settleCalls >= 1, 'refreshTownMarket 应调用 /v1/whale-bank/buyback/settle');
  assert.equal(w2.world.state.stallRecords.find((r) => r.id === rec.id)?.stock, 0, '收到真实 market.buyback_settled 后领导 stock 归零');
  assert.equal(w2.world.state.money.ownCash, beforeCash2, '回购入鲸账不动 ownCash');
  const rows = readWhaleLedger(dir);
  assert.equal(rows.filter((r) => r.source === 'stall_buyback').length, 1, '真实 Hub 事件应入独立鲸账 1 条');
  assert.equal(rows.find((r) => r.source === 'stall_buyback')?.id.startsWith('whale-inbox-'), true);
  await w2.world.stop();
});
