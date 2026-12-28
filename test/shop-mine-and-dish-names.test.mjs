import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { DLC_CUISINE_RECIPES } from '../src/cuisines.ts';
import { RECIPES, applyEatCookedDish, findExactRecipe, findRecipe } from '../src/recipes.ts';
import { normCookedDishes } from '../src/farm.ts';
import { defaultDlcEstateState, normDlcEstateState } from '../src/dlc-estate.ts';
import { StateStore, applyAct, freshState } from '../src/state.ts';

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
  const state = { shops: [], mineShops: [], failMine: false, failShops: false };
  const srv = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', async () => {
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
        if (state.failShops) {
          return send(500, { ok: false, error: { code: 'E_MOCK_FAIL', message: 'mock shops failure' } });
        }
        if (u.searchParams.get('mine') === '1' && state.failMine) {
          return send(500, { ok: false, error: { code: 'E_MOCK_FAIL', message: 'mock shop mine failure' } });
        }
        return ok({ shops: u.searchParams.get('mine') === '1' ? state.mineShops : state.shops });
      }
      if (path === '/v1/shops/gigs' && method === 'GET') return ok({ gigs: [] });
      const stMatch = path.match(/^\/v1\/shops\/([^/]+)\/status$/);
      if (stMatch && method === 'POST') {
        const id = decodeURIComponent(stMatch[1]);
        if (state.beforeStatus) await state.beforeStatus(body);
        const own = state.mineShops.find(s => s.id === id);
        if (own?.statusRevision !== undefined) {
          if ('expectedStatusRevision' in body && body.expectedStatusRevision !== own.statusRevision) {
            return send(409, { ok: false, error: { code: 'SHOP_STATUS_CHANGED', message: '版本冲突' } });
          }
          own.statusRevision = (BigInt('0x' + own.statusRevision) + 1n).toString(16).padStart(64, '0');
        }
        if (body.status === 'hibernating') state.couponExpired = true;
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
        const shopId = decodeURIComponent(patchMatch[1]);
        const itemId = decodeURIComponent(patchMatch[2]);
        const shop = state.mineShops.find((s) => s.id === shopId);
        const item = shop?.items?.find((it) => it.id === itemId);
        const previousUnitPrice = item?.unitPrice ?? 12;
        if (item) item.unitPrice = body.unitPrice;
        return ok({ previousUnitPrice, unitPrice: body.unitPrice, itemName: item?.itemName ?? '鲜鸡蛋' });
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

/* --------------------------- 返修 ①-④ --------------------------- */
test('返修①：shop 读路径先校验参数且不在读路径同步 DLC 状态', async () => {
  const dir = mkDir('life-shop-repair-validate-');
  const mock = await startMockHub();
  const now = new Date('2026-12-17T10:00:00+08:00');
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: '', hubTownId: 'lanzhou-reedpond', dlcEstateEnabled: true, weatherMode: 'builtin' },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => now,
  });
  try {
    await world.start(makeHost());
    // 启动时保持离线避免后台城邦报到/资料同步混入请求断言，再接入 mock Hub
    world.cfg.hubUrl = mock.url;
    const auth = await world.ensureHubReady(world.stateGeneration);
    assert.ok(auth, world.hubAuthError);
    const stall = world.tools().find((t) => t.name === 'life_stall');
    assert.ok(stall);
    mock.state.mineShops = [ownShop({ status: 'hibernating' })];
    mock.state.shops = [];

    const armPending = () => {
      const dlc = world.state.dlcEstate;
      assert.ok(dlc);
      // cfg 仍为 true 而状态 enabled=false → 下一次 settle 的 syncDlcEstateToggle 会 resume（DLC 切换 changed）
      dlc.enabled = false;
      dlc.frozenAt = null;
      dlc.shop = {
        status: 'hibernating', shopId: 'shp_mine_1', shopType: 'agro_shop', sizeTier: 'small',
        name: '小银鱼鲜蔬铺', starRating: 4, hubUrl: mock.url, ownerPetId: auth.petId,
        itemCount: 2, pendingSyncStatus: 'open',
      };
      mock.calls.length = 0;
    };

    for (const shop of [{ op: 'mine' }, { op: 'status' }, { op: 'status', status: '' }]) {
      armPending();
      const res = await stall.handler({ action: 'shop', shop });
      assert.match(res.text, /小银鱼鲜蔬铺/, `读路径应返回自家店：${JSON.stringify(shop)}`);
      assert.deepEqual(
        mock.calls.map((c) => `${c.method} ${c.path}${c.query}`),
        ['GET /v1/shops?mine=1'],
        `读路径不得先 POST 状态或触发其它请求：${JSON.stringify(shop)} → ${JSON.stringify(mock.calls.map((c) => `${c.method} ${c.path}${c.query}`))}`,
      );
      assert.equal(mock.calls.filter((c) => c.method === 'POST' || c.method === 'PATCH').length, 0);
      assert.equal(world.state.dlcEstate.shop.pendingSyncStatus, 'open', '待同步应留给 tick，不在读路径消费');
    }

    const badStatuses = [1, false, null, 42, { toString: null }, [], 'sleeping', '   '];
    for (const status of badStatuses) {
      armPending();
      const res = await stall.handler({ action: 'shop', shop: { op: 'status', status } });
      assert.match(res.text, /无效|仅支持/, `非法 status ${JSON.stringify(status)} 应明确报错：${res.text}`);
      assert.equal(mock.calls.length, 0, `非法 status ${JSON.stringify(status)} 不得发起任何请求：${JSON.stringify(mock.calls)}`);
    }
    for (const shopArgs of [{ op: 'not_an_op' }, { op: 'status', status: 'sleeping' }]) {
      armPending();
      const res = await stall.handler({ action: 'shop', shop: shopArgs });
      assert.match(res.text, /无效|仅支持/);
      assert.equal(mock.calls.length, 0, `非法 op/status 不得发起任何请求：${JSON.stringify(shopArgs)}`);
    }
  } finally {
    await world.stop().catch(() => {});
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('返修②：缓存身份校验、权威空清缓存持久化、失败保留同身份缓存、写操作同步状态与在架数', async () => {
  const dir = mkDir('life-shop-repair-cache-');
  const mock = await startMockHub();
  const now = new Date('2026-12-17T10:00:00+08:00');
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: mock.url, hubTownId: 'lanzhou-reedpond', dlcEstateEnabled: true, weatherMode: 'builtin' },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => now,
  });
  try {
    await world.start(makeHost());
    const auth = await world.ensureHubReady(world.stateGeneration);
    assert.ok(auth, world.hubAuthError);
    const stall = world.tools().find((t) => t.name === 'life_stall');
    const statusTool = world.tools().find((t) => t.name === 'life_status');
    assert.ok(stall && statusTool);
    mock.state.mineShops = [ownShop()];
    mock.state.shops = [ownShop()];

    // 1) 正常 mine 建立带身份缓存与 2 品在架数
    const mine1 = await stall.handler({ action: 'shop', shop: { op: 'mine' } });
    assert.match(mine1.text, /小银鱼鲜蔬铺/);
    assert.equal(world.myShopCache?.id, 'shp_mine_1');
    assert.equal(world.state.dlcEstate.shop.shopId, 'shp_mine_1');
    assert.equal(world.state.dlcEstate.shop.hubUrl, mock.url);
    assert.equal(world.state.dlcEstate.shop.ownerPetId, auth.petId);
    assert.equal(world.state.dlcEstate.shop.itemCount, 2);
    const status1 = await statusTool.handler({});
    assert.match(status1.text, /自家小店：「小银鱼鲜蔬铺」（营业中，在架 2 品/);

    // 2) 换宠/换服：身份不符视为无缓存，不报旧店不向旧店写
    world.hubAuth = { ...auth, petId: 'pet_other_02', token: 'tok_mock_other' };
    const statusOther = await statusTool.handler({});
    assert.equal(statusOther.text.includes('小银鱼鲜蔬铺'), false, `换宠后不得报旧店：${statusOther.text}`);
    mock.calls.length = 0;
    const repriceOld = await stall.handler({ action: 'shop', shop: { op: 'reprice', item_id: 'shi_a', unit_price: 18 } });
    assert.equal(mock.calls.filter((c) => c.method === 'PATCH').length, 0, '换宠后不得向旧店 PATCH');
    assert.match(repriceOld.text, /还没有|请先执行 open/);
    world.hubAuth = { ...auth };
    world.cfg.hubUrl = 'http://127.0.0.1:9/other-hub';
    const statusWrongHub = await statusTool.handler({});
    assert.equal(statusWrongHub.text.includes('小银鱼鲜蔬铺'), false, '换服后不得报旧店');
    world.cfg.hubUrl = mock.url;

    // 3) 权威 mine 成功但无自家店：清空两处缓存并持久化
    mock.state.mineShops = [];
    const mineEmpty = await stall.handler({ action: 'shop', shop: { op: 'mine' } });
    assert.match(mineEmpty.text, /你还没有开鱼的小店/);
    assert.equal(world.myShopCache, null);
    assert.equal(world.state.dlcEstate.shop.status, 'none');
    assert.equal(world.state.dlcEstate.shop.shopId, undefined);
    const persistedEmpty = JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
    assert.equal(persistedEmpty.dlcEstate.shop.status, 'none');
    assert.equal(persistedEmpty.dlcEstate.shop.shopId, undefined);

    // 4) 请求失败保留同身份旧缓存
    mock.state.mineShops = [ownShop({ status: 'hibernating' })];
    mock.state.shops = [ownShop({ status: 'hibernating' })];
    const mine2 = await stall.handler({ action: 'shop', shop: { op: 'mine' } });
    assert.match(mine2.text, /小银鱼鲜蔬铺/);
    mock.state.failMine = true;
    const failRes = await stall.handler({ action: 'shop', shop: { op: 'mine' } });
    assert.ok(failRes.text.length > 0);
    assert.equal(world.myShopCache?.id, 'shp_mine_1');
    assert.equal(world.state.dlcEstate.shop.shopId, 'shp_mine_1');
    assert.equal(world.state.dlcEstate.shop.itemCount, 2);
    mock.state.failMine = false;

    // 5) 写操作成功后同步 dlcEstate.shop 与 myShopCache 的状态与在架数
    mock.state.mineShops = [ownShop({ status: 'hibernating' })];
    mock.state.shops = [ownShop({ status: 'hibernating' })];
    await stall.handler({ action: 'shop', shop: { op: 'mine' } });
    const toOpen = await stall.handler({ action: 'shop', shop: { op: 'status', status: 'open' } });
    assert.match(toOpen.text, /正常营业/);
    assert.equal(world.state.dlcEstate.shop.status, 'open');
    assert.equal(world.myShopCache?.status, 'open');
    assert.equal(world.state.dlcEstate.shop.itemCount, 2);
    const toHib = await stall.handler({ action: 'shop', shop: { op: 'status', status: 'hibernating' } });
    assert.match(toHib.text, /歇业/);
    assert.equal(world.state.dlcEstate.shop.status, 'hibernating');
    assert.equal(world.myShopCache?.status, 'hibernating');
    const statusHib = await statusTool.handler({});
    assert.match(statusHib.text, /自家小店：「小银鱼鲜蔬铺」（歇业中，在架 2 品/);

    // 6) 重载后仍报在架 2 品（itemCount 持久化 + 身份校验）
    const world2 = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: mock.url, hubTownId: 'lanzhou-reedpond', dlcEstateEnabled: true, weatherMode: 'builtin' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => now,
    });
    try {
      await world2.start(makeHost());
      await world2.ensureHubReady(world2.stateGeneration);
      const status2 = await world2.tools().find((t) => t.name === 'life_status').handler({});
      assert.match(status2.text, /自家小店：「小银鱼鲜蔬铺」（歇业中，在架 2 品/);
    } finally {
      await world2.stop().catch(() => {});
    }
    await new Promise((resolve) => setTimeout(resolve, 20));

    // 7) 上架/改价成功后缓存件数与单价同步
    world.state.pantry.push({
      id: 'p-egg-repair', itemId: 'egg', kind: 'egg_dairy', name: '鲜鸡蛋', qty: 2,
      freshVeg: false, origin: 'home-grown', unitCost: 3, acquiredAt: now.toISOString(),
    });
    mock.state.mineShops = [ownShop()];
    mock.state.shops = [ownShop()];
    await stall.handler({ action: 'shop', shop: { op: 'mine' } });
    mock.calls.length = 0;
    const addRes = await stall.handler({ action: 'shop', shop: { op: 'item', name: '鲜鸡蛋', price: 12, stock: 2 } });
    assert.match(addRes.text, /鲜鸡蛋/);
    assert.equal(world.state.dlcEstate.shop.itemCount, 3);
    assert.equal(world.myShopCache?.items?.length, 3);
    const upRes = await stall.handler({ action: 'shop', shop: { op: 'reprice', item_id: 'shi_a', unit_price: 18 } });
    assert.match(upRes.text, /已调价 12 鲸 → 18 鲸/);
    assert.equal(world.myShopCache?.items?.find((it) => it.id === 'shi_a')?.unitPrice, 18);
    assert.equal(world.state.dlcEstate.shop.itemCount, 3);
    const status3 = await statusTool.handler({});
    assert.match(status3.text, /自家小店：「小银鱼鲜蔬铺」（营业中，在架 3 品/);
  } finally {
    await world.stop().catch(() => {});
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('返修③：props/dish 非字符串脏字段局部丢弃，不触发整档回退，资金与目标原样保留', () => {
  const dir = mkDir('life-state-dirty-');
  const now = new Date('2026-12-17T10:00:00+08:00');
  const s = freshState(now);
  s.vitals = { food: 80, energy: 80, clean: 80, fun: 75, social: 75 };
  s.money = { ...s.money, cash: 12345, ownCash: 12345, allowanceCash: 0, walletVersion: 2 };
  s.goals = [{ id: 'g-repair', what: '攒够 3000 元', need: 3000, since: now.toISOString() }];
  s.activity = {
    kind: 'act',
    id: 'eat',
    label: '吃一顿',
    from: new Date(now.getTime() - 10 * 60_000).toISOString(),
    until: new Date(now.getTime() + 30 * 60_000).toISOString(),
    minutes: 40,
    perMin: {},
    knowPerMin: 0,
    fitPerMin: 0,
    costPerMin: 0,
    costAcc: 0,
    costPaid: 0,
    workPay: 0,
    props: { toString: null },
    dish: { toString: null },
  };
  writeFileSync(join(dir, 'life-state.json'), JSON.stringify(s));
  const loaded = new StateStore(dir).load(now);
  assert.equal(loaded.recovered, 'ok', '脏 props/dish 不得触发整档回退到备份/新档');
  assert.equal(loaded.state.money.cash, 12345);
  assert.equal(loaded.state.money.ownCash, 12345);
  assert.equal(loaded.state.goals.find((g) => g.id === 'g-repair')?.need, 3000);
  assert.equal(loaded.state.activity?.props, undefined);
  assert.equal(loaded.state.activity?.dish, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(loaded.state.activity, 'props'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(loaded.state.activity, 'dish'), false);
});

test('返修④：recipes 旧名映射可查回菜谱，老档 eat_dish 仍能查到对应菜谱', () => {
  assert.equal(findRecipe('清蒸芦花肥鳜鱼')?.id, 'steamed_mandarin_fish');
  assert.equal(findExactRecipe('清蒸芦花肥鳜鱼')?.id, 'steamed_mandarin_fish');
  const now = new Date('2026-12-17T18:00:00+08:00');
  const oldCookedAt = new Date(now.getTime() - 60 * 60_000).toISOString();

  // 新名成菜 + 旧名查询（eat_dish 以旧名点菜）→ 仍能通过旧名映射命中对应菜谱
  const s = freshState(now);
  s.vitals.food = 40;
  s.cookedDishes = [{
    id: 'cd-legacy-query', recipeId: 'steamed_mandarin_fish', name: '清蒸鲜肥鳜鱼', qty: 1,
    unitCost: 30, foodGain: 68, funGain: 22, energyGain: 6, tier: 'feast',
    quality: 'fine', qualityLabel: '精品', cookedAt: oldCookedAt,
  }];
  const eatOldQuery = applyEatCookedDish(s, '清蒸芦花肥鳜鱼', now);
  assert.equal(eatOldQuery.ok, true, `旧名查询应命中对应菜谱：${eatOldQuery.reason ?? ''}`);
  assert.ok(s.activity?.label?.includes('清蒸鲜肥鳜鱼'));

  // 老档成菜以旧名作为 recipeId/name，以新名点菜也命中对应菜谱
  const s2 = freshState(now);
  s2.vitals.food = 40;
  s2.cookedDishes = [{
    id: 'cd-legacy-id', recipeId: '清蒸芦花肥鳜鱼', name: '清蒸芦花肥鳜鱼', qty: 1,
    unitCost: 30, foodGain: 68, funGain: 22, energyGain: 6, tier: 'feast',
    quality: 'fine', qualityLabel: '精品', cookedAt: oldCookedAt,
  }];
  const eatNewQuery = applyEatCookedDish(s2, '清蒸鲜肥鳜鱼', now);
  assert.equal(eatNewQuery.ok, true, `老档旧名成品菜应能被新名查询命中：${eatNewQuery.reason ?? ''}`);

  // 旧动作名 eat_dish 作为老档查询别名仍可查到成品菜
  const s3 = freshState(now);
  s3.vitals.food = 40;
  s3.cookedDishes = [{
    id: 'cd-legacy-action', recipeId: '清蒸芦花肥鳜鱼', name: '清蒸芦花肥鳜鱼', qty: 1,
    unitCost: 30, foodGain: 68, funGain: 22, energyGain: 6, tier: 'feast',
    quality: 'fine', qualityLabel: '精品', cookedAt: oldCookedAt,
  }];
  const eatActionAlias = applyEatCookedDish(s3, 'eat_dish', now);
  assert.equal(eatActionAlias.ok, true, `旧动作名 eat_dish 仍应查到对应菜谱：${eatActionAlias.reason ?? ''}`);
});

/* ------------------------ 二轮返修 C1-C4 + S1/S2 ------------------------ */
test('二轮C1：op=list 在权威 mine 空时清空两处缓存并落盘', async () => {
  const dir = mkDir('life-shop-round2-c1-');
  const mock = await startMockHub();
  const now = new Date('2026-12-17T10:00:00+08:00');
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: mock.url, hubTownId: 'lanzhou-reedpond', dlcEstateEnabled: true, weatherMode: 'builtin' },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => now,
  });
  try {
    await world.start(makeHost());
    const auth = await world.ensureHubReady(world.stateGeneration);
    assert.ok(auth, world.hubAuthError);
    const stall = world.tools().find((t) => t.name === 'life_stall');
    const statusTool = world.tools().find((t) => t.name === 'life_status');
    mock.state.mineShops = [ownShop()];
    mock.state.shops = [ownShop()];
    const mine1 = await stall.handler({ action: 'shop', shop: { op: 'mine' } });
    assert.match(mine1.text, /小银鱼鲜蔬铺/);
    assert.equal(world.myShopCache?.id, 'shp_mine_1');
    assert.equal(world.state.dlcEstate.shop.shopId, 'shp_mine_1');

    // 远端店铺已删除：list 的 ?mine=1 权威返回空数组
    mock.state.mineShops = [];
    mock.state.shops = [ownShop({ id: 'shp_other', ownerPetId: 'pet_other', ownerName: '街坊甲', name: '街坊小铺' })];
    mock.calls.length = 0;
    const listRes = await stall.handler({ action: 'shop', shop: { op: 'list' } });
    assert.match(listRes.text, /街坊小铺/);
    const mineCall = mock.calls.find((c) => c.path === '/v1/shops' && c.query === '?mine=1');
    assert.ok(mineCall, 'list 应并发请求 ?mine=1');
    assert.equal(world.myShopCache, null, '权威空应清空内存缓存');
    assert.equal(world.state.dlcEstate.shop.status, 'none');
    assert.equal(world.state.dlcEstate.shop.shopId, undefined);
    assert.equal(world.state.dlcEstate.shop.name, undefined);
    const persisted = JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
    assert.equal(persisted.dlcEstate.shop.status, 'none');
    assert.equal(persisted.dlcEstate.shop.shopId, undefined);
    assert.equal(persisted.dlcEstate.shop.name, undefined);
    const statusAfter = await statusTool.handler({});
    assert.equal(statusAfter.text.includes('小银鱼鲜蔬铺'), false);
  } finally {
    await world.stop().catch(() => {});
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('二轮C2：op=status 跨宠/换店写路径不串 items 数且按当前 shopId 重置重建缓存', async () => {
  const dir = mkDir('life-shop-round2-c2-');
  const mock = await startMockHub();
  const now = new Date('2026-12-17T10:00:00+08:00');
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: mock.url, hubTownId: 'lanzhou-reedpond', dlcEstateEnabled: true, weatherMode: 'builtin' },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => now,
  });
  try {
    await world.start(makeHost());
    const auth = await world.ensureHubReady(world.stateGeneration);
    assert.ok(auth, world.hubAuthError);
    const stall = world.tools().find((t) => t.name === 'life_stall');
    const statusTool = world.tools().find((t) => t.name === 'life_status');
    mock.state.mineShops = [ownShop()];
    mock.state.shops = [ownShop()];
    await stall.handler({ action: 'shop', shop: { op: 'mine' } });
    assert.equal(world.myShopCache?.items?.length, 2);
    assert.equal(world.state.dlcEstate.shop.shopId, 'shp_mine_1');
    assert.equal(world.state.dlcEstate.shop.ownerPetId, auth.petId);

    // 跨宠显式不同 shop_id：旧宠的 shopId/name/itemCount 不得被盖章成新宠合法缓存
    world.hubAuth = { ...auth, petId: 'pet_other_02', token: 'tok_mock_other' };
    mock.state.mineShops = [ownShop({ id: 'shp_b_explicit', ownerPetId: 'pet_other_02' })];
    mock.calls.length = 0;
    const crossOther = await stall.handler({
      action: 'shop', shop: { op: 'status', status: 'open', shop_id: 'shp_b_explicit' },
    });
    assert.match(crossOther.text, /shp_b_explicit/);
    assert.equal(world.state.dlcEstate.shop.shopId, 'shp_b_explicit');
    assert.equal(world.state.dlcEstate.shop.ownerPetId, 'pet_other_02');
    assert.equal(world.state.dlcEstate.shop.hubUrl, mock.url);
    assert.equal(world.state.dlcEstate.shop.name, undefined, '不得保留旧宠店名');
    assert.equal(world.state.dlcEstate.shop.itemCount, undefined, '不得沿用旧宠在架数');
    assert.equal(world.myShopCache?.id, 'shp_mine_1', '旧宠内存缓存不被串改');
    assert.equal(world.myShopCache?.items?.length, 2);
    const statusB = await statusTool.handler({});
    assert.equal(statusB.text.includes('小银鱼鲜蔬铺'), false);
    assert.equal(statusB.text.includes('在架 2 品'), false);

    // 跨宠显式相同 shop_id：旧宠记录不得被盖章为宠 B，2 品不得串给宠 B
    world.hubAuth = { ...auth };
    mock.state.mineShops = [ownShop()];
    await stall.handler({ action: 'shop', shop: { op: 'mine' } });
    assert.equal(world.state.dlcEstate.shop.name, '小银鱼鲜蔬铺');
    world.hubAuth = { ...auth, petId: 'pet_other_02', token: 'tok_mock_other' };
    mock.state.mineShops = [ownShop({ ownerPetId: 'pet_other_02' })];
    mock.calls.length = 0;
    const crossSame = await stall.handler({
      action: 'shop', shop: { op: 'status', status: 'open', shop_id: 'shp_mine_1' },
    });
    assert.match(crossSame.text, /shp_mine_1/);
    assert.equal(world.state.dlcEstate.shop.shopId, 'shp_mine_1');
    assert.equal(world.state.dlcEstate.shop.ownerPetId, 'pet_other_02');
    assert.equal(world.state.dlcEstate.shop.name, undefined, '不得保留旧宠店名');
    assert.equal(world.state.dlcEstate.shop.itemCount, undefined, '不得把旧宠 2 品串给新宠');
    assert.equal(world.myShopCache?.id, 'shp_mine_1');
    assert.equal(world.myShopCache?.items?.length, 2);

    // 同宠显式不同 shop_id：按当前 shopId 重置重建，不保留旧店名与旧在架数
    world.hubAuth = { ...auth };
    mock.state.mineShops = [ownShop()];
    await stall.handler({ action: 'shop', shop: { op: 'mine' } });
    assert.equal(world.state.dlcEstate.shop.shopId, 'shp_mine_1');
    assert.equal(world.state.dlcEstate.shop.name, '小银鱼鲜蔬铺');
    mock.calls.length = 0;
    mock.state.mineShops = [ownShop({ id: 'shp_second' })];
    const mismatch = await stall.handler({
      action: 'shop', shop: { op: 'status', status: 'hibernating', shop_id: 'shp_second' },
    });
    assert.match(mismatch.text, /shp_second/);
    assert.equal(world.state.dlcEstate.shop.shopId, 'shp_second');
    assert.equal(world.state.dlcEstate.shop.ownerPetId, auth.petId);
    assert.equal(world.state.dlcEstate.shop.status, 'hibernating');
    assert.equal(world.state.dlcEstate.shop.name, undefined, 'shopId 不一致不得保留旧店名');
    assert.equal(world.state.dlcEstate.shop.itemCount, undefined, 'shopId 不一致不得残留旧店在架数');
    assert.equal(world.myShopCache?.id, 'shp_mine_1', '旧店内存缓存保持原店');
    assert.equal(world.myShopCache?.items?.length, 2);
  } finally {
    await world.stop().catch(() => {});
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('二轮C3：syncShopStatusToHub 成功后同步营业态缓存，life_status 报新态', async () => {
  const dir = mkDir('life-shop-round2-c3-');
  const mock = await startMockHub();
  const now = new Date('2026-12-17T10:00:00+08:00');
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: mock.url, hubTownId: 'lanzhou-reedpond', dlcEstateEnabled: true, weatherMode: 'builtin' },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => now,
  });
  try {
    await world.start(makeHost());
    const auth = await world.ensureHubReady(world.stateGeneration);
    assert.ok(auth, world.hubAuthError);
    const stall = world.tools().find((t) => t.name === 'life_stall');
    const statusTool = world.tools().find((t) => t.name === 'life_status');
    mock.state.mineShops = [ownShop()];
    mock.state.shops = [ownShop()];
    await stall.handler({ action: 'shop', shop: { op: 'mine' } });
    assert.equal(world.myShopCache?.status, 'open');
    assert.match((await statusTool.handler({})).text, /自家小店：「小银鱼鲜蔬铺」（营业中，在架 2 品/);

    // 关闭 DLC → settle 触发 hibernateDlcEstate + syncShopStatusToHub 切歇业
    world.cfg.dlcEstateEnabled = false;
    mock.calls.length = 0;
    await world.settleBeforeTool(now);
    const hibPosts = mock.calls.filter((c) => c.method === 'POST' && c.path === '/v1/shops/shp_mine_1/status');
    assert.equal(hibPosts.length, 1);
    assert.deepEqual(hibPosts[0].body, { status: 'hibernating' });
    assert.equal(world.state.dlcEstate.shop.status, 'hibernating');
    assert.equal(world.myShopCache?.status, 'hibernating', '同步成功后 myShopCache.status 应更新');
    assert.match((await statusTool.handler({})).text, /自家小店：「小银鱼鲜蔬铺」（歇业中，在架 2 品/);

    // 重新开启 DLC → resume 触发 syncShopStatusToHub 恢复营业
    world.cfg.dlcEstateEnabled = true;
    mock.calls.length = 0;
    await world.settleBeforeTool(now);
    const openPosts = mock.calls.filter((c) => c.method === 'POST' && c.path === '/v1/shops/shp_mine_1/status');
    assert.equal(openPosts.length, 1);
    assert.deepEqual(openPosts[0].body, { status: 'open' });
    assert.equal(world.state.dlcEstate.shop.status, 'open');
    assert.equal(world.myShopCache?.status, 'open', '恢复营业后 myShopCache.status 应更新');
    assert.match((await statusTool.handler({})).text, /自家小店：「小银鱼鲜蔬铺」（营业中，在架 2 品/);
  } finally {
    await world.stop().catch(() => {});
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('二轮C4：非对象 shop / 纯空白 op / 带空白 status 在 settle 前报错且 0 HTTP', async () => {
  const dir = mkDir('life-shop-round2-c4-');
  const mock = await startMockHub();
  const now = new Date('2026-12-17T10:00:00+08:00');
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: '', hubTownId: 'lanzhou-reedpond', dlcEstateEnabled: true, weatherMode: 'builtin' },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => now,
  });
  try {
    await world.start(makeHost());
    world.cfg.hubUrl = mock.url;
    const auth = await world.ensureHubReady(world.stateGeneration);
    assert.ok(auth, world.hubAuthError);
    const stall = world.tools().find((t) => t.name === 'life_stall');
    mock.state.mineShops = [ownShop({ status: 'hibernating' })];
    mock.state.shops = [];
    const armPending = () => {
      const dlc = world.state.dlcEstate;
      dlc.enabled = false;
      dlc.frozenAt = null;
      dlc.shop = {
        status: 'hibernating', shopId: 'shp_mine_1', shopType: 'agro_shop', sizeTier: 'small',
        name: '小银鱼鲜蔬铺', starRating: 4, hubUrl: mock.url, ownerPetId: auth.petId,
        itemCount: 2, pendingSyncStatus: 'open',
      };
      mock.calls.length = 0;
    };

    const nonObjectShops = [null, 1, [], 'mine', true];
    for (const shop of nonObjectShops) {
      armPending();
      const res = await stall.handler({ action: 'shop', shop, item: '鲜鸡蛋', price: 12, stock: 2 });
      assert.match(res.text, /对象|无效|仅支持/, `非对象 shop ${JSON.stringify(shop)} 应明确报错：${res.text}`);
      assert.equal(mock.calls.length, 0, `非对象 shop ${JSON.stringify(shop)} 不得发起任何请求：${JSON.stringify(mock.calls)}`);
      assert.equal(world.state.dlcEstate.shop.pendingSyncStatus, 'open', '非法输入不得触发 settle 同步');
    }
    for (const op of ['   ', '\t\n ', '　']) {
      armPending();
      const res = await stall.handler({ action: 'shop', shop: { op } });
      assert.match(res.text, /无效|仅支持/, `纯空白 op ${JSON.stringify(op)} 应明确报错：${res.text}`);
      assert.equal(mock.calls.length, 0, `纯空白 op ${JSON.stringify(op)} 不得发起任何请求：${JSON.stringify(mock.calls)}`);
    }
    for (const status of ['open ', ' open', 'hibernating ', '\topen', 'OPEN', 'HIBERNATING', 'Open', 'hibernating\n']) {
      armPending();
      const res = await stall.handler({ action: 'shop', shop: { op: 'status', status } });
      assert.match(res.text, /无效|仅支持/, `带空白/非精确 status ${JSON.stringify(status)} 应明确报错：${res.text}`);
      assert.equal(mock.calls.length, 0, `带空白/非精确 status ${JSON.stringify(status)} 不得发起任何请求：${JSON.stringify(mock.calls)}`);
    }
  } finally {
    await world.stop().catch(() => {});
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('二轮S1：itemCount 非数字脏值局部丢弃不崩且不触发整档回退', () => {
  for (const bad of [{ toString: null }, null, '', false, [], NaN, -1, Infinity, '3']) {
    const normed = normDlcEstateState({ enabled: true, shop: { status: 'open', shopId: 'shp_keep', itemCount: bad } });
    assert.ok(normed, `itemCount ${JSON.stringify(bad)} 不应导致整档归一失败`);
    assert.equal(normed.shop.status, 'open');
    assert.equal(normed.shop.shopId, 'shp_keep');
    assert.equal(
      Object.prototype.hasOwnProperty.call(normed.shop, 'itemCount'),
      false,
      `非数字 itemCount ${JSON.stringify(bad)} 不应写入 0 或残留`,
    );
  }
  const good = normDlcEstateState({ enabled: true, shop: { status: 'open', itemCount: 0 } });
  assert.equal(good.shop.itemCount, 0);
  const good2 = normDlcEstateState({ enabled: true, shop: { status: 'open', itemCount: 3.4 } });
  assert.equal(good2.shop.itemCount, 3);

  // 通过 StateStore 读档：脏 itemCount 不得抛错回退到备份/新档
  const dir = mkDir('life-shop-round2-s1-');
  const now = new Date('2026-12-17T10:00:00+08:00');
  try {
    const s = freshState(now);
    s.money = { ...s.money, cash: 12345, ownCash: 12345, allowanceCash: 0, walletVersion: 2 };
    s.dlcEstate = defaultDlcEstateState(true);
    s.dlcEstate.shop = { status: 'open', shopId: 'shp_dirty', hubUrl: 'http://127.0.0.1:1', ownerPetId: 'pet_x', itemCount: { toString: null } };
    writeFileSync(join(dir, 'life-state.json'), JSON.stringify(s));
    const loaded = new StateStore(dir).load(now);
    assert.equal(loaded.recovered, 'ok', '脏 shop.itemCount 不得触发整档回退');
    assert.equal(loaded.state.money.cash, 12345);
    assert.equal(loaded.state.dlcEstate?.shop.status, 'open');
    assert.equal(loaded.state.dlcEstate?.shop.shopId, 'shp_dirty');
    assert.equal(loaded.state.dlcEstate?.shop.itemCount, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('二轮S2：dishMatchesQuery 不同菜谱不跨菜误吃（葱油拌面不吃咸蛋黄流沙拌面）', () => {
  const now = new Date('2026-12-17T18:00:00+08:00');
  const scallion = RECIPES.find((r) => r.name === '葱油拌面');
  const duck = RECIPES.find((r) => r.name === '咸蛋黄流沙拌面');
  assert.ok(scallion && duck);
  const makeDish = (r, id) => ({
    id, recipeId: r.id, name: r.name, qty: 1, unitCost: 10, foodGain: 30, funGain: 10,
    tier: 'simple', quality: 'common', qualityLabel: '普通', cookedAt: new Date(now.getTime() - 60_000).toISOString(),
  });
  const cnt = (state, id) => state.cookedDishes?.find((d) => d.id === id)?.qty ?? 0;

  // 只点葱油拌面：不得误吃咸蛋黄流沙拌面（旧实现经别名「拌面」双向 includes 误吃）
  const s1 = freshState(now);
  s1.vitals.food = 40;
  s1.cookedDishes = [makeDish(duck, 'cd-duck')];
  const miss = applyEatCookedDish(s1, '葱油拌面', now);
  assert.equal(miss.ok, false, '只有咸蛋黄流沙拌面时点葱油拌面应报没找到');
  assert.match(miss.reason ?? '', /没找到「葱油拌面」/);
  assert.equal(cnt(s1, 'cd-duck'), 1, '咸蛋黄流沙拌面不得被误吃');

  // 只有葱油拌面：点咸蛋黄流沙拌面也不得反向误吃
  const s2 = freshState(now);
  s2.vitals.food = 40;
  s2.cookedDishes = [makeDish(scallion, 'cd-scallion')];
  const missBack = applyEatCookedDish(s2, '咸蛋黄流沙拌面', now);
  assert.equal(missBack.ok, false, '只有葱油拌面时点咸蛋黄流沙拌面应报没找到');
  assert.equal(cnt(s2, 'cd-scallion'), 1, '葱油拌面不得被反向误吃');

  // 两盘都在：点葱油拌面只消耗葱油拌面，咸蛋黄流沙拌面原样保留
  const s3 = freshState(now);
  s3.vitals.food = 40;
  s3.cookedDishes = [makeDish(duck, 'cd-duck'), makeDish(scallion, 'cd-scallion')];
  const hit = applyEatCookedDish(s3, '葱油拌面', now);
  assert.equal(hit.ok, true, `两盘都在时应命中葱油拌面：${hit.reason ?? ''}`);
  assert.equal(cnt(s3, 'cd-scallion'), 0);
  assert.equal(cnt(s3, 'cd-duck'), 1, '咸蛋黄流沙拌面不得被误吃');
});

test('二轮顺手：切换 Hub 服清空 townShopsCache 与 lastShopsFetchMs', async () => {
  const dir = mkDir('life-shop-round2-hubswitch-');
  const mock1 = await startMockHub();
  const mock2 = await startMockHub();
  mock2.state.failShops = true;
  const now = new Date('2026-12-17T10:00:00+08:00');
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: mock1.url, hubTownId: 'lanzhou-reedpond', dlcEstateEnabled: true, weatherMode: 'builtin' },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => now,
  });
  try {
    await world.start(makeHost());
    await world.ensureHubReady(world.stateGeneration);
    world.townShopsCache = [ownShop()];
    world.lastShopsFetchMs = Date.now();
    world.cfg.hubUrl = mock2.url;
    await world.tick();
    assert.deepEqual(world.townShopsCache, [], '切换 Hub 服后旧城小店缓存应清空');
    assert.equal(world.lastShopsFetchMs, 0, '切换 Hub 服后小店拉取时间戳应清零');
  } finally {
    await world.stop().catch(() => {});
    await mock1.close();
    await mock2.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// 单 233：只拦下一次指定的请求或回包。真实 HTTP 仍走上面的回环 Hub，超时只用于防止用例挂死。
async function statusFixture(t, initial = 'open') {
  const dir = mkDir('life-shop-status-');
  const now = new Date('2026-12-17T10:00:00+08:00');
  const hub = await startMockHub();
  hub.state.mineShops = [ownShop({ status: initial })];
  hub.state.shops = [ownShop({ status: initial })];
  const path = '/v1/shops/shp_mine_1/status';
  const fetch = globalThis.fetch;
  let intercept, world;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (!String(url).startsWith(hub.url + '/')) throw Error('仅允许回环 Hub');
    if (intercept && url === hub.url + intercept.path) {
      const { handle } = intercept;
      intercept = null;
      return handle(() => fetch(url, init));
    }
    return fetch(url, init);
  });
  t.after(async () => {
    await world?.stop();
    await hub.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const f = {
    hub, now,
    get world() { return world; },
    async start(enabled = true) {
      world = new LifeWorld({
        cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: hub.url, hubTownId: 'lanzhou-reedpond', dlcEstateEnabled: enabled, weatherMode: 'builtin' },
        dataDir: dir, botName: '大肥鱼', now: () => now,
      });
      t.mock.method(world, 'syncShopStatusToHub');
      await world.start(makeHost());
      assert.equal((await world.ensureHubReady(world.stateGeneration))?.petId, 'pet_self_01');
      return world;
    },
    async stop() { await world.stop(); world = null; },
    async drain() { await Promise.all(world.syncShopStatusToHub.mock.calls.map(c => c.result)); },
    posts: () => hub.calls.filter(c => c.method === 'POST' && c.path.endsWith('/status')).map(c => [c.path, c.body.status]),
    disk: () => JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8')).dlcEstate.shop,
    tool: shop => world.tools().find(x => x.name === 'life_stall').handler({ action: 'shop', shop }),
    panel: (method, args) => world.panelInvoke('career', method, [args]),
    toggle: enabled => world.panelInvoke('extensions', 'toggleDlcEstate', [{ enabled }]),
    hold(mode, route = path) {
      const reached = Promise.withResolvers(), release = Promise.withResolvers();
      let expired = false;
      const timer = setTimeout(() => { expired = true; reached.reject(Error('未见目标请求')); release.resolve(); }, 5000);
      t.after(() => { clearTimeout(timer); release.resolve(); assert.equal(expired, false, '请求等待超时'); });
      intercept = { path: route, handle: async send => {
        const response = mode === 'arrival' ? null : await send();
        reached.resolve();
        await release.promise;
        if (mode === 'lost') throw Error('回包丢失');
        return response ?? send();
      } };
      return { reached: reached.promise, release() { clearTimeout(timer); release.resolve(); } };
    },
    once(handle, route = path) { intercept = { path: route, handle }; },
    check(status, ...sent) {
      assert.deepEqual(f.posts(), sent.map(s => [path, s]));
      assert.equal(hub.state.mineShops[0].status, status);
      assert.equal(hub.state.shops[0].status, status);
      if (world.myShopCache) assert.equal(world.myShopCache.status, status);
      const listed = world.townShopsCache.find(s => s.id === 'shp_mine_1');
      if (listed) assert.equal(listed.status, status);
      for (const shop of [world.state.dlcEstate.shop, f.disk()]) {
        assert.equal(shop.status, status);
        assert.equal(shop.pendingSyncStatus ?? null, null);
      }
    },
    async verifyRestart(status, ...sent) {
      const label = status === 'open' ? /自家小店：.*营业中/ : /自家小店：.*歇业中/;
      for (const restart of [false, true]) {
        if (restart) { await f.stop(); await f.start(); await f.drain(); }
        f.check(status, ...sent);
        assert.equal((await f.panel('snapshot', { passive: true })).myShop.status, status);
        assert.match((await world.tools().find(x => x.name === 'life_status').handler({})).text, label);
        f.check(status, ...sent);
      }
    },
  };
  await f.start();
  await f.tool({ op: 'mine' });
  return f;
}

for (const [old, next] of [['open', 'hibernating'], ['hibernating', 'open']]) {
  const message = next === 'open' ? /已切换为正常营业/ : /已切换为歇业/;
  test(`单233 营业态：已确认 ${old} 冷启不写旧快照，工具改为 ${next} 后再次冷启`, async t => {
    const f = await statusFixture(t, old);
    await f.stop();
    await f.start();
    await f.drain();
    f.check(old);
    assert.match((await f.tool({ op: 'status', status: next })).text, message);
    await f.verifyRestart(next, next);
  });

  for (const mode of ['arrival', 'reply', 'lost']) {
    test(`单233 营业态：开机待同步 ${old} 的 ${mode} 与手动 ${next} 串行，旧失败不复活`, async t => {
      const f = await statusFixture(t, old);
      f.world.state.dlcEstate.shop.pendingSyncStatus = old;
      await f.stop();
      const gate = f.hold(mode);
      await f.start();
      await gate.reached;
      // 读回同店快照会替换 shop 对象，回执必须检查并更新当前对象。
      await f.tool({ op: 'list' });
      assert.equal(f.world.myShopCache?.status, old);
      const panel = mode === 'reply' || (mode === 'lost' && old === 'open');
      const write = panel ? f.panel('setShopStatus', { status: next }) : f.tool({ op: 'status', status: next });
      try {
        await f.world.refreshShopsCatalog();
      } finally {
        gate.release();
      }
      const result = await write;
      if (panel) { assert.equal(result.ok, true); assert.equal(result.myShop.status, next); }
      assert.match(panel ? result.message : result.text, message);
      await f.drain();
      await f.verifyRestart(next, old, next);
    });
  }
}

test('单233 营业态：冻结断线保留待办，冷启补发，启用只恢复 DLC 关停的店', async t => {
  const f = await statusFixture(t);
  f.once(async () => { throw Error('断线'); });
  await f.toggle(false);
  assert.equal(f.disk().pendingSyncStatus, 'hibernating');
  assert.equal(f.hub.state.mineShops[0].status, 'open');
  assert.deepEqual(f.posts(), []);
  await f.stop();
  await f.start(false);
  await f.drain();
  f.check('hibernating', 'hibernating');
  // 冻结档的歇业是强制规则。即使没有待办，服务端又开放时仍须在冷启纠正。
  await f.stop();
  f.hub.state.mineShops[0].status = f.hub.state.shops[0].status = 'open';
  await f.start(false);
  await f.drain();
  f.check('hibernating', 'hibernating', 'hibernating');
  await f.toggle(true);
  f.check('open', 'hibernating', 'hibernating', 'open');
  await f.tool({ op: 'status', status: 'hibernating' });
  await f.toggle(false);
  await f.toggle(true);
  assert.equal(f.hub.state.mineShops[0].status, 'hibernating');
  assert.equal(f.disk().status, 'hibernating');
  assert.equal(f.disk().hibernatedByDlc, false);
});

test('单233 营业态：同店手动写入在先，旧待办在队中失效，不在结算时抢发', async t => {
  const f = await statusFixture(t);
  const w = f.world;
  w.state.dlcEstate.shop.pendingSyncStatus = 'open';
  const gate = f.hold('reply');
  const write = f.tool({ op: 'status', status: 'hibernating' });
  await gate.reached;
  // 模拟同档事务回滚到副本，原有店主与店号不变。
  w.state = structuredClone(w.state);
  const old = w.syncShopStatusToHub(f.now);
  gate.release();
  assert.match((await write).text, /已切换为歇业/);
  await old;
  await f.verifyRestart('hibernating', 'hibernating');
});

test('单233 营业态：停机时旧同步尚未送达，同档重启补发成功后拒绝旧写', async t => {
  const f = await statusFixture(t);
  const old = f.world;
  old.state.dlcEstate.shop.pendingSyncStatus = 'open';
  const gate = f.hold('arrival');
  const pending = old.syncShopStatusToHub(f.now);
  await gate.reached;
  await f.stop();
  await f.start();
  await f.drain();
  assert.equal((await f.panel('setShopStatus', { status: 'hibernating' })).ok, true);
  gate.release();
  await pending;
  await f.verifyRestart('hibernating', 'open', 'hibernating');
});

test('单233 营业态：旧同步等认证时换店，不向新旧店发单', { timeout: 5000 }, async t => {
  const f = await statusFixture(t);
  const w = f.world;
  w.state.dlcEstate.shop.pendingSyncStatus = 'hibernating';
  const reached = Promise.withResolvers(), release = Promise.withResolvers();
  const ensure = w.ensureHubReady.bind(w);
  t.mock.method(w, 'ensureHubReady', async generation => {
    reached.resolve();
    await release.promise;
    return ensure(generation);
  });
  const pending = w.syncShopStatusToHub(f.now);
  await reached.promise;
  w.state.dlcEstate.shop = { ...w.state.dlcEstate.shop, shopId: 'new' };
  release.resolve();
  await pending;
  assert.deepEqual(f.posts(), []);
  assert.equal(w.state.dlcEstate.shop.pendingSyncStatus, 'hibernating');
});

test('单233 营业态：同步旧回包不清除新目标，断线保留待办，只读及离线不抢发', async t => {
  const f = await statusFixture(t);
  const w = f.world;
  w.state.dlcEstate.shop.pendingSyncStatus = 'open';
  const gate = f.hold('reply');
  const pending = w.syncShopStatusToHub(f.now);
  await gate.reached;
  w.cfg.dlcEstateEnabled = false;
  await f.tool({ op: 'list' });
  gate.release();
  await pending;
  assert.equal(f.disk().pendingSyncStatus, 'hibernating');
  w.cfg.hubUrl = '';
  assert.match((await f.tool({ op: 'status', status: 'open' })).text, /需连接/);
  assert.equal((await f.panel('setShopStatus', { status: 'open' })).ok, false);
  w.cfg.hubUrl = f.hub.url;
  await f.panel('snapshot', { passive: true });
  await f.tool({ op: 'status' });
  assert.equal(f.posts().length, 1);
  await w.tools().find(x => x.name === 'life_status').handler({});
  f.check('hibernating', 'open', 'hibernating');
});

test('单233 营业态：旧目录与 mine 回包不能覆盖新回执', async t => {
  const f = await statusFixture(t);
  const gate = f.hold('reply', '/v1/shops?mine=1');
  const list = f.tool({ op: 'list' });
  await gate.reached;
  try {
    assert.equal((await f.panel('setShopStatus', { status: 'hibernating' })).ok, true);
  } finally {
    gate.release();
  }
  await list;
  assert.equal(f.world.myShopCache?.status, 'hibernating');
  await f.verifyRestart('hibernating', 'hibernating');
});

test('单233 营业态：手动回执店号或目标不符，不报成功也不写入', async t => {
  const f = await statusFixture(t);
  for (const data of [{ id: 'other', status: 'hibernating' }, { id: 'shp_mine_1', status: 'open' }, {}]) {
    f.once(async () => Response.json({ ok: true, data }));
    const reply = await f.panel('setShopStatus', { status: 'hibernating' });
    assert.equal(reply.ok, false);
    f.check('open');
  }
});

for (const change of ['generation', 'hub', 'pet', 'shop', 'stop']) {
  test(`单233 营业态：${change} 后不接收旧回执，不落旧档`, async t => {
    const f = await statusFixture(t);
    const w = f.world;
    const gate = f.hold('reply');
    const write = f.panel('setShopStatus', { status: 'hibernating' });
    await gate.reached;
    if (change === 'generation') ++w.stateGeneration;
    if (change === 'hub') w.cfg.hubUrl = '';
    if (change === 'pet') w.hubAuth = { ...w.hubAuth, petId: 'other' };
    if (change === 'shop') w.state.dlcEstate.shop = { ...w.state.dlcEstate.shop, shopId: 'other' };
    if (change === 'stop') await f.stop();
    const saved = f.disk();
    gate.release();
    assert.equal((await write).ok, false);
    assert.equal(w.myShopCache.status, 'open');
    assert.equal(w.state.dlcEstate.shop.status, 'open');
    assert.deepEqual(f.disk(), saved);
  });
}

const revisionA = 'a'.repeat(64), revisionB = 'b'.repeat(64);
const mineRoute = '/v1/shops?mine=1';
const statusBodies = f => f.hub.calls.filter(c => c.path.endsWith('/status')).map(c => c.body);

test('单233 条件写：生计面板只读目录与驻唱不消费未决店态', async t => {
  const f = await statusFixture(t);
  f.hub.state.mineShops[0].statusRevision = revisionA;
  f.world.state.dlcEstate.shop.pendingSyncStatus = 'hibernating';
  await f.panel('listShops', {});
  await f.panel('listShopGigs', {});
  assert.deepEqual(f.posts(), []);
  assert.equal(f.world.state.dlcEstate.shop.pendingSyncStatus, 'hibernating');
});

test('单233 条件写：停机打断等待同步的工具前结算，旧档不再补写', async t => {
  const f = await statusFixture(t);
  const w = f.world;
  w.state.dlcEstate.shop.pendingSyncStatus = 'hibernating';
  const gate = f.hold('reply', mineRoute);
  const settling = w.settleBeforeTool(new Date(f.now.getTime() + 3600000)).catch(() => {});
  await gate.reached;
  await f.stop();
  const persist = t.mock.method(w, 'persistState');
  gate.release();
  await settling;
  assert.deepEqual(f.posts(), []);
  assert.equal(persist.mock.callCount(), 0);
});

test('单233 条件写：自动歇业还在读版本时手动确认营业，不误关熟客条', async t => {
  const f = await statusFixture(t);
  f.hub.state.mineShops[0].statusRevision = revisionA;
  f.world.state.dlcEstate.shop.pendingSyncStatus = 'hibernating';
  const gate = f.hold('reply', mineRoute);
  const pending = f.world.syncShopStatusToHub(f.now);
  await gate.reached;
  const write = f.panel('setShopStatus', { status: 'open' });
  await f.world.refreshShopsCatalog();
  gate.release();
  await pending;
  assert.equal((await write).ok, true);
  assert.ok(!f.hub.state.couponExpired);
  await f.verifyRestart('open', 'open');
});

test('单233 条件写：读版本期间换人不发单，停机取消未发送的旧请求', async t => {
  const f = await statusFixture(t);
  f.hub.state.mineShops[0].statusRevision = revisionA;
  const auth = f.world.hubAuth;
  for (const change of ['pet', 'stop']) {
    const gate = f.hold('reply', mineRoute);
    const write = f.tool({ op: 'status', status: 'hibernating' });
    await gate.reached;
    if (change === 'pet') f.world.hubAuth = { ...auth, petId: 'other' };
    else await f.stop();
    gate.release();
    assert.doesNotMatch((await write).text, /已切换/);
    assert.deepEqual(f.posts(), []);
    assert.equal(f.disk().status, 'open');
    if (change === 'pet') f.world.hubAuth = auth;
  }
});

test('单233 条件写：工具、面板、DLC 只在写前逐次取本人版本，同值仍发单', async t => {
  const f = await statusFixture(t);
  const own = f.hub.state.mineShops[0];
  own.statusRevision = revisionA;
  f.hub.calls.length = 0;
  await f.panel('snapshot', { passive: true });
  assert.equal(f.hub.calls.filter(c => c.path === '/v1/shops').length, 0);
  const expected = [];
  for (const [status, act] of [
    ['open', () => f.tool({ op: 'status', status: 'open' })],
    ['hibernating', () => f.panel('setShopStatus', { status: 'hibernating' })],
    ['open', () => f.panel('setShopStatus', { status: 'open' })],
    ['hibernating', () => f.toggle(false)],
    ['open', () => f.toggle(true)],
  ]) {
    const expectedStatusRevision = own.statusRevision;
    expected.push({ status, expectedStatusRevision });
    await act();
    assert.notEqual(own.statusRevision, expectedStatusRevision);
    assert.deepEqual(statusBodies(f), expected);
    assert.equal(own.status, status);
    assert.equal(f.disk().status, status);
    assert.equal(f.hub.calls.filter(c => c.path + c.query === mineRoute).length, expected.length);
  }
});

test('单233 条件写：读失败、残缺、非本人、换店、坏版本都不发，老服明确无字段才发', async t => {
  const f = await statusFixture(t);
  const invalid = [null, 4, [], {}, '', ' ', 'A'.repeat(64), 'a'.repeat(63), 'b'.repeat(65), revisionA + '\n'];
  for (const shops of [[], [ownShop(), ownShop()], [ownShop({ id: 'other' })], [ownShop({ ownerPetId: 'other' })],
    [ownShop({ status: 'closed' })], [ownShop({ items: null })], ...invalid.map(statusRevision => [ownShop({ statusRevision })])]) {
    f.hub.state.mineShops = shops;
    assert.equal((await f.panel('setShopStatus', { status: 'hibernating' })).ok, false);
    assert.deepEqual(f.posts(), []);
  }
  f.hub.state.mineShops = [ownShop()];
  for (const handle of [async () => { throw Error('掉线'); }, async () => Response.json({ data: { shops: [ownShop()] } }),
    async () => Response.json({ ok: true, data: { scope: 'town', shops: [ownShop()] } })]) {
    f.once(handle, mineRoute);
    assert.doesNotMatch((await f.tool({ op: 'status', status: 'hibernating' })).text, /已切换/);
    f.check('open');
  }
  assert.equal((await f.panel('setShopStatus', { status: 'hibernating' })).ok, true);
  assert.deepEqual(statusBodies(f), [{ status: 'hibernating' }]);
});

test('单233 条件写：手动版本冲突只回读一次，不去条件重发；核实的是新店况', async t => {
  const f = await statusFixture(t);
  const own = f.hub.state.mineShops[0];
  own.statusRevision = revisionA;
  f.hub.calls.length = 0;
  f.hub.state.beforeStatus = () => {
    own.statusRevision = revisionB;
    own.status = f.hub.state.shops[0].status = 'hibernating';
  };
  const result = await f.panel('setShopStatus', { status: 'open' });
  assert.equal(result.ok, false);
  assert.match(result.reason, /刷新.*重试/);
  assert.equal(result.myShop.status, 'hibernating');
  assert.equal(f.hub.calls.filter(c => c.path + c.query === mineRoute).length, 2);
  assert.deepEqual(statusBodies(f), [{ status: 'open', expectedStatusRevision: revisionA }]);
  await f.verifyRestart('hibernating', 'open');
});

test('单233 条件写：冲突后回读断线，工具提示重试，旧自动单不能复活', async t => {
  const f = await statusFixture(t);
  const own = f.hub.state.mineShops[0];
  own.statusRevision = revisionA;
  f.world.state.dlcEstate.shop.pendingSyncStatus = 'hibernating';
  f.hub.calls.length = 0;
  f.hub.state.beforeStatus = () => {
    own.statusRevision = revisionB;
    f.hub.state.failMine = true;
  };
  const result = await f.tool({ op: 'status', status: 'open' });
  assert.match(result.text, /刷新.*重试/);
  assert.equal(f.hub.calls.filter(c => c.path + c.query === mineRoute).length, 2);
  f.hub.state.failMine = false;
  await f.verifyRestart('open', 'open');
  assert.deepEqual(statusBodies(f), [{ status: 'open', expectedStatusRevision: revisionA }]);
});

test('单233 条件写：有版本的待办断线后同档重启，不能降级裸写，原版本仍可补发', async t => {
  const f = await statusFixture(t);
  const own = f.hub.state.mineShops[0];
  own.statusRevision = revisionA;
  f.world.state.dlcEstate.shop.pendingSyncStatus = 'hibernating';
  f.once(async () => { throw Error('未抵达'); });
  await f.world.syncShopStatusToHub(f.now);
  assert.equal(f.disk().pendingSyncRevision, revisionA);
  await f.stop();
  delete own.statusRevision;
  await f.start();
  await f.drain();
  assert.deepEqual(f.posts(), []);
  assert.equal(f.disk().pendingSyncRevision, revisionA);
  own.statusRevision = revisionA;
  await f.world.syncShopStatusToHub(f.now);
  await f.verifyRestart('hibernating', 'hibernating');
  assert.deepEqual(statusBodies(f), [{ status: 'hibernating', expectedStatusRevision: revisionA }]);
  assert.equal(f.disk().pendingSyncRevision, undefined);
});

test('单233 条件写：关 DLC 时断线未送达，重新启用不先补发旧歇业令熟客条过期', async t => {
  const f = await statusFixture(t);
  f.hub.state.mineShops[0].statusRevision = revisionA;
  f.once(async () => { throw Error('未抵达'); });
  await f.toggle(false);
  assert.equal(f.disk().pendingSyncStatus, 'hibernating');
  await f.toggle(true);
  assert.deepEqual(statusBodies(f), [{ status: 'open', expectedStatusRevision: revisionA }]);
  assert.ok(!f.hub.state.couponExpired);
  await f.verifyRestart('open', 'open');
});

for (const conflict of ['409', 'lost']) {
  test(`单233 条件写：旧自动单 ${conflict} 后不借新版本再次歇业，保留熟客条`, async t => {
    const f = await statusFixture(t);
    const own = f.hub.state.mineShops[0];
    own.statusRevision = revisionA;
    f.world.state.dlcEstate.shop.pendingSyncStatus = 'hibernating';
    f.hub.state.beforeStatus = () => { own.statusRevision = revisionB; };
    if (conflict === 'lost') f.once(async send => { await send(); throw Error('丢失冲突回包'); });
    await f.world.syncShopStatusToHub(f.now);
    assert.equal(f.disk().pendingSyncStatus ?? null, conflict === 'lost' ? 'hibernating' : null);
    await f.stop();
    await f.start();
    await f.drain();
    await f.verifyRestart('open', 'hibernating');
    assert.deepEqual(statusBodies(f), [{ status: 'hibernating', expectedStatusRevision: revisionA }]);
    assert.ok(!f.hub.state.couponExpired);
  });
}

for (const [current, old] of [['open', 'hibernating'], ['hibernating', 'open']]) {
  test(`单233 条件写：断线旧单延迟入事务，同值确认 ${current} 使旧 ${old} 失效`, async t => {
    const f = await statusFixture(t, current);
    const own = f.hub.state.mineShops[0];
    own.statusRevision = revisionA;
    const entered = Promise.withResolvers(), release = Promise.withResolvers();
    let detached;
    f.hub.state.beforeStatus = async body => {
      if (body.status === old) { entered.resolve(); await release.promise; }
    };
    f.once(async send => { detached = send(); await entered.promise; throw Error('服务端已受理，此时断线'); });
    f.world.state.dlcEstate.shop.pendingSyncStatus = old;
    try {
      await f.world.syncShopStatusToHub(f.now);
      assert.equal((await f.panel('setShopStatus', { status: current })).ok, true);
    } finally {
      release.resolve();
    }
    assert.equal((await detached).status, 409);
    await f.verifyRestart(current, old, current);
    if (current === 'open') assert.ok(!f.hub.state.couponExpired);
  });
}
