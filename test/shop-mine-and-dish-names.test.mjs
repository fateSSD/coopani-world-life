import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { DLC_CUISINE_RECIPES } from '../src/cuisines.ts';
import { RECIPES, findRecipe } from '../src/recipes.ts';
import { normCookedDishes } from '../src/farm.ts';
import { applyAct, freshState } from '../src/state.ts';

function mkDir(tag = 'life-shop-dish-') {
  return mkdtempSync(join(tmpdir(), tag));
}

function makeHost(pushed = []) {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => { pushed.push(e); return { cursor: pushed.length }; },
    store: {},
    drainPendingEvents: async () => [],
  };
}

async function startMockHub() {
  const calls = [];
  const state = { shops: [], mineShops: [] };
  const srv = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      const path = u.pathname;
      const method = req.method || 'GET';
      let body = {};
      try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
      calls.push({ method, path, query: u.search, body });
      const send = (status, payload, extra = {}) => {
        res.writeHead(status, { 'content-type': 'application/json', ...extra });
        res.end(JSON.stringify(payload));
      };
      const ok = (data) => send(200, { ok: true, data });

      if (path === '/v1/core/pets/register' && method === 'POST') {
        return ok({ petId: 'pet_self_01', displayName: body.displayName || '大肥鱼', legacyUid: body.legacyUid ?? null, token: 'tok_mock_self_01' });
      }
      if (path === '/v1/towns' && method === 'GET') {
        return ok({ towns: [{ id: 'lanzhou-reedpond', name: '兰州', notice: '', residentCount: 1, metaVersion: 1 }] });
      }
      const townMatch = path.match(/^\/v1\/towns\/([^/]+)$/);
      if (townMatch && method === 'GET') {
        return ok({
          id: decodeURIComponent(townMatch[1]), name: '兰州', originDesc: '', notice: '', rules: [],
          streets: [{ id: 'nanbinhe', name: '南滨河路', desc: '河边', mods: {} }],
          buffs: {}, shipping: { base_fee: 0, per_extra_qty: 0 }, metaVersion: 1, etag: '"t1"',
        });
      }
      if (/^\/v1\/towns\/[^/]+\/residents$/.test(path) && method === 'GET') return ok({ residents: [] });
      if (/^\/v1\/towns\/[^/]+\/join$/.test(path) && method === 'POST') {
        return ok({ townId: 'lanzhou-reedpond', townName: '兰州', street: 'nanbinhe', streetName: '南滨河路' });
      }
      if (path === '/v1/shops' && method === 'GET') {
        return ok({ shops: u.searchParams.get('mine') === '1' ? state.mineShops : state.shops });
      }
      if (path === '/v1/shops/gigs' && method === 'GET') return ok({ gigs: [] });
      const stMatch = path.match(/^\/v1\/shops\/([^/]+)\/status$/);
      if (stMatch && method === 'POST') {
        const id = decodeURIComponent(stMatch[1]);
        for (const arr of [state.shops, state.mineShops]) {
          for (const s of arr) if (s.id === id) s.status = body.status;
        }
        return ok({ id, status: body.status, starRating: 4 });
      }
      const itemMatch = path.match(/^\/v1\/shops\/([^/]+)\/items$/);
      if (itemMatch && method === 'POST') {
        const shopId = decodeURIComponent(itemMatch[1]);
        const item = {
          id: 'shi_new_1', shopId, itemName: body.itemName, itemKind: body.itemKind,
          quality: body.quality, unitPrice: body.unitPrice, stock: body.stock,
        };
        const shop = state.mineShops.find((s) => s.id === shopId);
        if (shop) shop.items.push(item);
        return ok({ item });
      }
      const patchMatch = path.match(/^\/v1\/shops\/([^/]+)\/items\/([^/]+)$/);
      if (patchMatch && method === 'PATCH') {
        return ok({ previousUnitPrice: 12, unitPrice: body.unitPrice, itemName: '鲜鸡蛋' });
      }
      if (path === '/v1/market/listings' && method === 'GET') return ok({ buyerTownId: 'lanzhou-reedpond', listings: [] });
      if (path === '/v1/market/orders' && method === 'GET') return ok({ orders: [] });
      if (path === '/v1/errands' && method === 'GET') return ok({ townId: 'lanzhou-reedpond', errands: [] });
      if (path === '/v1/core/catalog/snapshot' && method === 'GET') {
        return send(200, { ok: true, data: { version: 1, items: [], jobs: [] } }, { etag: '"c1"' });
      }
      if (path === '/v1/whale-bank/info' && method === 'GET') {
        return ok({
          balance: 0, deposits: [],
          barometer: { exchangeRate: 1, buyFeeRate: 0, sellFeeRate: 0.1, marketTaxRate: 0.05, depositRates: { d7: 0.015, d30: 0.06 }, yesterdayCount: 0, marketTemp: '冷清', cpiIndex: 100 },
        });
      }
      if (path === '/v1/inbox/sync') return ok({ events: [], nextAfterId: 0 });
      if (path === '/v1/social/conversations') return ok({ conversations: [] });
      return ok({});
    });
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address();
  return {
    url: `http://127.0.0.1:${addr.port}`,
    calls,
    state,
    close: () => new Promise((resolve) => srv.close(resolve)),
  };
}

function ownShop(overrides = {}) {
  return {
    id: 'shp_mine_1',
    ownerPetId: 'pet_self_01',
    ownerName: '大肥鱼',
    townId: 'lanzhou-reedpond',
    shopType: 'agro_shop',
    shopTypeName: '农牧小铺',
    sizeTier: 'small',
    maxSlots: 6,
    name: '小银鱼鲜蔬铺',
    status: 'open',
    starRating: 4,
    starExp: 80,
    visitCount: 3,
    myStampCount: 0,
    isRegular: false,
    items: [
      { id: 'shi_a', shopId: 'shp_mine_1', itemName: '鲜鸡蛋', itemKind: 'produce', quality: 'fine', unitPrice: 12, stock: 2 },
      { id: 'shi_zero', shopId: 'shp_mine_1', itemName: '脆甜黄瓜', itemKind: 'produce', quality: 'good', unitPrice: 8, stock: 0 },
    ],
    ...overrides,
  };
}

/* ----------------------------- 判据 1：小店 ----------------------------- */
test('判据1：mine/status/list/item/reprice/life_status 全链路', async () => {
  const dir = mkDir();
  const mock = await startMockHub();
  const now = new Date('2026-12-17T10:00:00+08:00');
  const pushes = [];
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: mock.url, hubTownId: 'lanzhou-reedpond', dlcEstateEnabled: true, weatherMode: 'builtin' },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => now,
  });
  try {
    await world.start(makeHost(pushes));
    const auth = await world.ensureHubReady(world.stateGeneration);
    assert.ok(auth, world.hubAuthError);
    const stall = world.tools().find((t) => t.name === 'life_stall');

    // 1) op="mine"：仅请求 /v1/shops?mine=1，含 stock=0 全量货品与归属校验
    mock.state.mineShops = [ownShop()];
    mock.state.shops = [];
    await world.settleBeforeTool(now);
    mock.calls.length = 0;
    const mineRes = await stall.handler({ action: 'shop', shop: { op: 'mine' } });
    assert.match(mineRes.text, /小银鱼鲜蔬铺/);
    assert.match(mineRes.text, /shop_id:shp_mine_1/);
    assert.match(mineRes.text, /status:open/);
    assert.match(mineRes.text, /townId:lanzhou-reedpond/);
    assert.match(mineRes.text, /货架 2\/6/);
    assert.match(mineRes.text, /鲜鸡蛋.*12鲸×2.*item_id:shi_a/);
    assert.match(mineRes.text, /脆甜黄瓜.*8鲸×0.*item_id:shi_zero/);
    const shopCalls = mock.calls.filter((c) => c.path.startsWith('/v1/shops') && c.query === '?mine=1');
    assert.deepEqual(shopCalls.map((c) => `${c.method} ${c.path}${c.query}`), ['GET /v1/shops?mine=1']);
    assert.equal(mock.calls.filter((c) => c.path.startsWith('/v1/shops') && c.query !== '?mine=1' && c.query !== '?mine=1&' && c.query !== '').length, 0, 'mine 不得拉全服店铺列表');
    assert.equal(mock.calls.filter((c) => c.method === 'PATCH' || (c.method === 'POST' && c.path.includes('/status'))).length, 0);
    assert.equal(world.myShopCache?.id, 'shp_mine_1');
    assert.equal(world.state.dlcEstate.shop.shopId, 'shp_mine_1');
    assert.equal(world.state.dlcEstate.shop.status, 'open');

    // 2) 异宠店不得误认自家店
    mock.state.mineShops = [ownShop({ id: 'shp_other', ownerPetId: 'pet_other', name: '别家鱼铺' })];
    const otherRes = await stall.handler({ action: 'shop', shop: { op: 'mine' } });
    assert.match(otherRes.text, /你还没有开鱼的小店/);
    mock.state.mineShops = [ownShop()];

    // 3) op="status" 不传 status：只读查自家店，0 次状态写请求
    await world.settleBeforeTool(now);
    mock.calls.length = 0;
    const statusRead = await stall.handler({ action: 'shop', shop: { op: 'status' } });
    assert.match(statusRead.text, /小银鱼鲜蔬铺/);
    assert.match(statusRead.text, /shop_id:shp_mine_1/);
    const statusReadCalls = mock.calls.filter((c) => c.path.startsWith('/v1/shops') && c.query === '?mine=1');
    assert.equal(statusReadCalls.length, 1);
    assert.equal(statusReadCalls[0].method, 'GET');
    assert.equal(statusReadCalls[0].query, '?mine=1');
    assert.equal(mock.calls.filter((c) => c.method === 'POST' || c.method === 'PATCH').length, 0);

    // 空串 status 也走只读
    mock.calls.length = 0;
    await stall.handler({ action: 'shop', shop: { op: 'status', status: '' } });
    assert.equal(mock.calls.filter((c) => c.method === 'POST' || c.method === 'PATCH').length, 0);

    // 非法状态：明确报错，不静默默认 open
    mock.calls.length = 0;
    const statusBad = await stall.handler({ action: 'shop', shop: { op: 'status', status: 'sleeping' } });
    assert.match(statusBad.text, /无效|仅支持/);
    assert.equal(mock.calls.filter((c) => c.method === 'POST' || c.method === 'PATCH').length, 0);

    // 显式 hibernating / open 才切换
    mock.calls.length = 0;
    const hib = await stall.handler({ action: 'shop', shop: { op: 'status', status: 'hibernating' } });
    assert.match(hib.text, /歇业/);
    const hibCalls = mock.calls.filter((c) => c.method === 'POST' && c.path.includes('/status'));
    assert.equal(hibCalls.length, 1);
    assert.deepEqual(hibCalls[0].body, { status: 'hibernating' });
    assert.equal(world.state.dlcEstate.shop.status, 'hibernating');
    assert.equal(mock.state.mineShops[0].status, 'hibernating');

    mock.calls.length = 0;
    const opn = await stall.handler({ action: 'shop', shop: { op: 'status', status: 'open' } });
    assert.match(opn.text, /营业/);
    const opnCalls = mock.calls.filter((c) => c.method === 'POST' && c.path.includes('/status'));
    assert.equal(opnCalls.length, 1);
    assert.deepEqual(opnCalls[0].body, { status: 'open' });
    assert.equal(world.state.dlcEstate.shop.status, 'open');
    assert.equal(mock.state.mineShops[0].status, 'open');

    // 4) op="list"：30 家店、同名他鱼、自家排第 20 且 hibernating → 第 1 条强制为【自家店铺】
    const sameNameOther = ownShop({ id: 'shp_same_other', ownerPetId: 'pet_other', ownerName: '别家鱼', name: '小银鱼鲜蔬铺' });
    const others = Array.from({ length: 29 }, (_, i) => ownShop({
      id: `shp_o_${i + 1}`, ownerPetId: `pet_o_${i + 1}`, ownerName: `街坊${i + 1}`,
      name: i === 5 ? '小银鱼鲜蔬铺' : `街坊小铺${i + 1}`,
      starRating: 5, items: [{ id: `shi_o_${i + 1}`, shopId: `shp_o_${i + 1}`, itemName: '手工挂件', itemKind: 'craft', quality: 'good', unitPrice: 20, stock: 1 }],
    }));
    const mineClosed = ownShop({ status: 'hibernating', id: 'shp_mine_20', townId: 'beijing', starRating: 1 });
    mock.state.mineShops = [mineClosed];
    mock.state.shops = [...others.slice(0, 19), mineClosed, ...others.slice(19)];
    assert.equal(mock.state.shops.length, 30);
    const listRes = await stall.handler({ action: 'shop', shop: { op: 'list' } });
    const listLines = listRes.text.split('\n');
    assert.ok(listLines[1].startsWith('【自家店铺】'), `第 1 条必须为自家店铺，实际：${listLines[1]}`);
    assert.match(listLines[1], /shop_id:shp_mine_20/);
    assert.match(listLines[1], /status:hibernating/);
    assert.match(listLines[1], /townId:beijing/);
    assert.match(listLines[1], /货架 2\/6/);
    assert.match(listLines[1], /小银鱼鲜蔬铺/);
    assert.equal(listLines.filter((l) => l.includes('【自家店铺】')).length, 1);
    const ownLineIdx = listLines.findIndex((l) => l.includes('shp_mine_20'));
    assert.equal(ownLineIdx, 1, '自家店只出现一次且在置顶行');
    // 同名他鱼店仍按原序展示且不标自家
    assert.equal(listLines.filter((l) => l.includes('「小银鱼鲜蔬铺」')).length, 2);
    assert.ok(listLines[2].includes('街坊1'));
    assert.ok(listLines.find((l) => l.includes('店主:街坊6'))?.includes('「小银鱼鲜蔬铺」'));
    // 全城无其他店时自家店也不丢
    mock.state.shops = [];
    const soloRes = await stall.handler({ action: 'shop', shop: { op: 'list' } });
    assert.match(soloRes.text, /【自家店铺】.*shop_id:shp_mine_20/);

    // 5) op="item" 仅传 name 成功上架
    mock.state.mineShops = [ownShop()];
    mock.state.shops = [ownShop()];
    await stall.handler({ action: 'shop', shop: { op: 'mine' } });
    world.state.pantry.push({
      id: 'p-egg-1', itemId: 'egg', kind: 'meat', name: '鲜鸡蛋', qty: 2,
      freshVeg: false, origin: 'home-grown', unitCost: 3, acquiredAt: now.toISOString(),
    });
    mock.calls.length = 0;
    const itemOnlyName = await stall.handler({ action: 'shop', shop: { op: 'item', name: '鲜鸡蛋', price: 12, stock: 2 } });
    assert.doesNotMatch(itemOnlyName.text, /请填写要上架到小店的商品名称/);
    assert.match(itemOnlyName.text, /鲜鸡蛋/);
    const posted = mock.calls.find((c) => c.method === 'POST' && /^\/v1\/shops\/shp_mine_1\/items$/.test(c.path));
    assert.ok(posted, `应上架到自家店，实际调用：${JSON.stringify(mock.calls.map((c) => `${c.method} ${c.path}`))}`);
    assert.equal(posted.body.itemName, '鲜鸡蛋');
    assert.equal(posted.body.unitPrice, 12);
    assert.equal(posted.body.stock, 2);

    // 6) op="reprice" 顶层 stall_id 不覆盖 shopId
    mock.calls.length = 0;
    const repriceRes = await stall.handler({
      action: 'shop', stall_id: 'shi_123',
      shop: { op: 'reprice', item_id: 'shi_123', unit_price: 18 },
    });
    assert.match(repriceRes.text, /已调价 12 鲸 → 18 鲸/);
    const patch = mock.calls.find((c) => c.method === 'PATCH');
    assert.ok(patch);
    assert.equal(patch.path, '/v1/shops/shp_mine_1/items/shi_123');
    assert.equal(mock.calls.filter((c) => c.path.includes('/shops/shi_123/')).length, 0);

    // 7) life_status 输出自家小店名、状态与在架件数
    mock.state.mineShops = [ownShop()];
    await stall.handler({ action: 'shop', shop: { op: 'mine' } });
    const statusTool = world.tools().find((t) => t.name === 'life_status');
    const statusOut = await statusTool.handler({});
    assert.match(statusOut.text, /自家小店：「小银鱼鲜蔬铺」（营业中，在架 2 品，shop_id:shp_mine_1；查货架调 life_stall action="shop" shop=\{op:"mine"\}）/);
  } finally {
    await world.stop().catch(() => {});
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

/* --------------------------- 判据 2：具体菜名 --------------------------- */
function namesOf(recipes) {
  return new Set(recipes.map((r) => r.name));
}
const ALL_DISH_NAMES = namesOf([...RECIPES, ...DLC_CUISINE_RECIPES]);

test('判据2：兰州 feast 自动落到具体菜名，全链路透出且无「热菜和米饭」', async () => {
  const dir = mkDir('life-dish-lz-');
  const pushed = [];
  let cur = new Date('2026-12-17T11:00:00+08:00');
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', speakOnDone: true },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => cur,
  });
  try {
    await world.start(makeHost(pushed));
    world.state.vitals.food = 40;
    world.state.money.cash = 500;
    world.state.money.ownCash = 500;
    world.state.money.allowanceCash = 100;
    const actTool = world.tools().find((t) => t.name === 'life_act');
    const start = await actTool.handler({ kind: 'feast' });
    const dish = world.state.activity.dish;
    assert.ok(dish, '应解析出具体菜名');
    assert.ok(['椒盐手抓羔羊肉', '一清二白牛肉面'].includes(dish), `兰州 feast 应为兰州菜谱，实际 ${dish}`);
    assert.match(start.text, new RegExp(`开始「吃顿好的」（${dish}）了`));
    assert.equal(start.text.includes('热菜和米饭'), false);
    assert.equal(world.state.activity.props, dish);

    // life-public.json 与 resolvePropsHint 透出真实菜名
    const pub = JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8'));
    assert.equal(pub.activity.props, dish);
    assert.ok(pub.activity.visualPrompt.includes(dish));
    assert.equal(JSON.stringify(pub).includes('热菜和米饭'), false);
    const propsHint = world.resolvePropsHint(cur, {});
    assert.equal(propsHint, dish);

    // 完工：记忆 + 推送都带菜名
    cur = new Date(cur.getTime() + 70 * 60_000);
    await world.tick();
    const mem = world.state.tellable.slice(-1)[0]?.text ?? '';
    assert.ok(mem.includes(dish), `完工记忆应含菜名：${mem}`);
    assert.ok(mem.includes('吃顿好的'), `完工记忆应含动作名：${mem}`);
    assert.equal(mem.includes('热菜和米饭'), false);
    const doneEv = pushed.find((e) => e.type === 'life.activity_done');
    assert.ok(doneEv, '应推送 life.activity_done');
    assert.ok(doneEv.text.includes(dish), `完工推送应含菜名：${doneEv.text}`);
    assert.equal(doneEv.text.includes('热菜和米饭'), false);
  } finally {
    await world.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据2：成都/杭州/东京/未映射小城 eat/feast 均落具体菜名，不落回泛称', async () => {
  const cases = [
    ['成都', ['sichuan']],
    ['杭州', ['huaiyang']],
    ['东京', ['japanese']],
    ['拉萨', null],
  ];
  for (const [city, cuisines] of cases) {
    const dir = mkDir('life-dish-city-');
    let cur = new Date('2026-12-17T12:00:00+08:00');
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', homeCity: city },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => cur,
    });
    try {
      await world.start(makeHost());
      const actTool = world.tools().find((t) => t.name === 'life_act');
      for (const kind of ['eat', 'feast']) {
        world.state.activity = null;
        world.state.vitals.food = 40;
        world.state.money.ownCash = 500;
        world.state.money.cash = 500;
        world.state.money.allowanceCash = 100;
        const res = await actTool.handler({ kind });
        const dish = world.state.activity?.dish;
        assert.ok(dish, `${city} ${kind} 应有具体菜名`);
        assert.notEqual(dish, '热菜和米饭');
        assert.notEqual(dish, '家常菜');
        assert.ok(ALL_DISH_NAMES.has(dish), `${city} ${kind} 菜名应来自菜谱：${dish}`);
        assert.ok(res.text.includes(dish), `${city} ${kind} 回执应含菜名`);
        if (cuisines) {
          const mappedNames = new Set(DLC_CUISINE_RECIPES.filter((r) => cuisines.includes(r.cuisineId)).map((r) => r.name));
          assert.ok(mappedNames.has(dish), `${city} ${kind} 应落到对应菜系菜谱，实际 ${dish}`);
        } else {
          const genericNames = new Set(RECIPES.filter((r) => !r.cityTag).map((r) => r.name));
          assert.ok(genericNames.has(dish), `未映射城 ${kind} 应落通用热菜池，实际 ${dish}`);
        }
      }
    } finally {
      await world.stop().catch(() => {});
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('判据2：显式 dish 全链路采用并读档不丢；autoFinishFull 记忆带具体菜名', async () => {
  const dir = mkDir('life-dish-explicit-');
  let cur = new Date('2026-12-17T13:00:00+08:00');
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', speakOnDone: true },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => cur,
  });
  try {
    await world.start(makeHost());
    world.state.vitals.food = 40;
    world.state.money.ownCash = 500;
    world.state.money.cash = 500;
    world.state.money.allowanceCash = 100;
    const actTool = world.tools().find((t) => t.name === 'life_act');
    const res = await actTool.handler({ kind: 'eat', dish: '番茄牛腩煲' });
    assert.match(res.text, /开始「吃一顿」（番茄牛腩煲）了/);
    assert.equal(world.state.activity.dish, '番茄牛腩煲');
    assert.equal(world.state.activity.props, '番茄牛腩煲');
    world.broadcastLife(cur);
    const pub = JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8'));
    assert.equal(pub.activity.props, '番茄牛腩煲');
    assert.ok(pub.activity.visualPrompt.includes('番茄牛腩煲'));
    assert.equal(world.resolvePropsHint(cur, {}), '番茄牛腩煲');
    try { world.store.save(world.state); } catch { /* ignore */ }

    // 读档不丢
    const reloaded = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => cur,
    });
    assert.equal(reloaded.state.activity?.dish, '番茄牛腩煲');
    assert.equal(reloaded.state.activity?.props, '番茄牛腩煲');

    // autoFinishFull：吃到饱提前收尾仍带具体菜名
    world.state.activity = null;
    world.state.vitals.food = 85;
    cur = new Date('2026-12-17T14:00:00+08:00');
    world.state.activity = null;
    const r2 = await actTool.handler({ kind: 'eat', dish: '番茄牛腩煲' });
    assert.match(r2.text, /番茄牛腩煲/);
    cur = new Date(cur.getTime() + 25 * 60_000);
    await world.tick();
    const autoMem = world.state.tellable.slice(-1)[0]?.text ?? '';
    assert.ok(autoMem.includes('番茄牛腩煲'), `提前吃饱记忆应带菜名：${autoMem}`);
    assert.match(autoMem, /吃得饱饱的|收尾/);
  } finally {
    await world.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据2：steamed_mandarin_fish 显示名更新、旧别名兼容、老档归一、moodText 无旧城名', () => {
  const recipe = RECIPES.find((r) => r.id === 'steamed_mandarin_fish');
  assert.ok(recipe);
  assert.equal(recipe.name, '清蒸鲜肥鳜鱼');
  assert.equal(recipe.moodText.includes('芦花塘'), false);
  assert.ok(recipe.moodText.includes('鳜鱼'));
  assert.ok(recipe.aliases.includes('清蒸芦花肥鳜鱼'), '旧名保留在 aliases 兼容');
  assert.equal(findRecipe('清蒸芦花肥鳜鱼')?.id, 'steamed_mandarin_fish');
  assert.equal(findRecipe('清蒸鲜肥鳜鱼')?.id, 'steamed_mandarin_fish');

  const oldDish = {
    id: 'cd-old', recipeId: 'steamed_mandarin_fish', name: '清蒸芦花肥鳜鱼', qty: 1,
    tier: 'feast', quality: 'fine', qualityLabel: '精品', unitCost: 30, foodGain: 68, funGain: 22,
    cookedAt: new Date('2026-12-01T10:00:00+08:00').toISOString(),
  };
  const normed = normCookedDishes([oldDish]);
  assert.equal(normed.length, 1);
  assert.equal(normed[0].name, '清蒸鲜肥鳜鱼');
});

test('判据2：resolveMealDish 纯函数与 normActivity 清洗/老档兼容', async () => {
  const { resolveMealDish } = await import('../src/state.ts');
  assert.equal(resolveMealDish('study', '兰州'), '书本与笔记本');
  assert.equal(resolveMealDish('no_such_act', '兰州'), undefined);
  assert.equal(resolveMealDish('feast', '兰州', '番茄牛腩煲'), '番茄牛腩煲');
  // 控制字符与换行被清洗、超长截断 24 字
  assert.equal(resolveMealDish('eat', '兰州', '  番茄\n牛腩\t煲\u0000  '), '番茄 牛腩 煲');
  const longDish = '一'.repeat(40);
  assert.equal(resolveMealDish('eat', '兰州', longDish).length, 24);
  // 空串过滤后自动选菜（落到具体菜名）
  const autoEat = resolveMealDish('eat', '兰州', '   ', () => 0);
  assert.ok(autoEat && ALL_DISH_NAMES.has(autoEat));
  assert.equal(resolveMealDish('eat', '兰州', '', () => 0), autoEat);
  // 老档不带 props/dish 时保持 undefined（不破坏 deepEqual）
  const st = freshState(new Date('2026-12-17T10:00:00+08:00'));
  st.vitals.food = 40;
  const r = applyAct(st, 'workout', new Date('2026-12-17T10:00:00+08:00'));
  assert.equal(r.ok, true);
  const saved = JSON.parse(JSON.stringify(st));
  const { normalize } = await import('../src/state.ts');
  const loaded = normalize(saved, new Date('2026-12-17T10:00:00+08:00'));
  assert.equal(loaded.activity?.props, undefined);
  assert.equal(loaded.activity?.dish, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(loaded.activity, 'props'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(loaded.activity, 'dish'), false);
  // 脏数据清洗限长 ≤40
  saved.activity.props = '  酸菜\t鱼\n火锅\u0000  ';
  saved.activity.dish = '好'.repeat(60);
  const loaded2 = normalize(saved, new Date('2026-12-17T10:00:00+08:00'));
  assert.equal(loaded2.activity?.props, '酸菜 鱼 火锅');
  assert.equal(loaded2.activity?.dish?.length, 40);
});
