import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { applyUseWorkOutput, advance } from '../src/state.ts';

const NOW = new Date('2026-12-24T14:00:00+08:00');
const HUB_URL = 'https://hub.crossbuy.test';

function jsonRes(data, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, data }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function bankInfoStub(balance = 500) {
  return {
    balance,
    todayBuyUsed: 0,
    todayBuyLimit: 9999,
    todaySellUsed: 0,
    todaySellLimit: 9999,
    deposits: [],
    barometer: {
      exchangeRate: 1, buyFeeRate: 0.05, sellFeeRate: 0.1, marketTaxRate: 0.05,
      depositRates: { d7: 0.01, d30: 0.02 }, cpiIndex: 100, updatedAt: NOW.toISOString(),
    },
  };
}

function buildFixtures() {
  const gojiSnap = {
    customRecipe: true,
    recipeNsId: 'nb_lz_goji',
    recipeSnapshot: {
      schemaVersion: 1,
      kind: 'drink',
      name: '黑枸杞蜂蜜茶',
      effectSummary: '兰州定制黑枸杞：清甜回甘',
      customRecipe: true,
      buff: {
        buffId: 'buff_lz_custom_goji', slot: 'aroma_drink', durationHours: 8,
        summary: '黑枸杞清甜：夜间衰减-7%', modifiers: { nightDecayRelief: 0.07 },
      },
    },
  };
  const shops = [
    {
      id: 'shp_bj_1', ownerPetId: 'pet_bj_a', ownerName: '京甲', townId: 'beijing', townName: '北京',
      name: '北海茶舍', shopType: 'drink_shop', shopTypeName: '茶饮铺', sizeTier: 'small', status: 'open', starRating: 4, maxSlots: 6,
      items: [
        { id: 'shi_bj_goji', shopId: 'shp_bj_1', itemName: '黑枸杞蜂蜜茶', itemKind: 'drink', quality: 'good', unitPrice: 22, stock: 5, meta: {} },
        { id: 'shi_bj_unique', shopId: 'shp_bj_1', itemName: '京味茉莉飘雪', itemKind: 'drink', quality: 'good', unitPrice: 25, stock: 5, meta: {} },
        { id: 'shi_sold_out', shopId: 'shp_bj_1', itemName: '已沽清桂花酿', itemKind: 'drink', quality: 'good', unitPrice: 30, stock: 0, meta: {} },
      ],
    },
    {
      id: 'shp_lz_1', ownerPetId: 'pet_lz_a', ownerName: '兰乙', townId: 'lanzhou-reedpond', townName: '兰州',
      name: '黄河茶舍', shopType: 'drink_shop', shopTypeName: '茶饮铺', sizeTier: 'small', status: 'open', starRating: 4, maxSlots: 6,
      items: [
        { id: 'shi_lz_goji', shopId: 'shp_lz_1', itemName: '黑枸杞蜂蜜茶', itemKind: 'drink', quality: 'good', unitPrice: 18, stock: 5, meta: gojiSnap },
        { id: 'shi_lz_snow', shopId: 'shp_lz_1', itemName: '雪梨陈皮热茶', itemKind: 'drink', quality: 'good', unitPrice: 16, stock: 5, meta: {} },
      ],
    },
    {
      id: 'shp_bj_2', ownerPetId: 'pet_bj_b', ownerName: '京丙', townId: 'beijing', townName: '北京',
      name: '北海茶舍', shopType: 'drink_shop', shopTypeName: '茶饮铺', sizeTier: 'small', status: 'open', starRating: 3.5, maxSlots: 6,
      items: [
        { id: 'shi_bj2_cake', shopId: 'shp_bj_2', itemName: '桂花糕礼盒', itemKind: 'drink', quality: 'good', unitPrice: 20, stock: 3, meta: {} },
      ],
    },
  ];
  return { shops, gojiSnap };
}

function setupBuyWorld(t, tmp, stateRef) {
  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
    rmSync(tmp, { recursive: true, force: true });
  });

  globalThis.fetch = async (input, init = {}) => {
    const u = new URL(String(input));
    const method = String(init.method || 'GET').toUpperCase();
    if (u.pathname === '/v1/whale-bank/info') return jsonRes(bankInfoStub(500));
    if (u.pathname === '/v1/shops' && method === 'GET') {
      if (u.searchParams.get('mine') === '1') return jsonRes({ shops: [], total: 0 });
      const scope = u.searchParams.get('scope');
      const tid = u.searchParams.get('townId');
      const list = scope === 'town' && tid ? stateRef.shops.filter((s) => s.townId === tid) : stateRef.shops;
      return jsonRes({
        shops: list, total: list.length, scope: scope || 'town',
        towns: [
          { townId: 'beijing', townName: '北京', count: 2 },
          { townId: 'lanzhou-reedpond', townName: '兰州', count: 1 },
        ],
      });
    }
    if (u.pathname === '/v1/shops/gigs') return jsonRes({ gigs: [] });
    const m = /^\/v1\/shops\/([^/]+)\/visit$/.exec(u.pathname);
    if (m && method === 'POST') {
      const shopId = decodeURIComponent(m[1]);
      const body = JSON.parse(String(init.body || '{}'));
      stateRef.visits.push({ shopId, body });
      const shop = stateRef.shops.find((s) => s.id === shopId);
      const item = shop.items.find((it) => it.id === body.itemId);
      const totalWhale = item.unitPrice * body.qty;
      stateRef.balance -= totalWhale;
      return jsonRes({
        orderId: `ord_${stateRef.visits.length}`,
        shopId,
        shopName: shop.name,
        shopType: shop.shopType,
        shopTypeName: shop.shopTypeName,
        itemId: item.id,
        itemName: item.itemName,
        itemKind: item.itemKind,
        quality: 'good',
        qty: body.qty,
        totalWhale,
        unitPrice: item.unitPrice,
        originalUnitPrice: item.unitPrice,
        discountedUnit: item.unitPrice,
        buyerWhaleBalance: stateRef.balance,
        makerName: shop.ownerName,
        stampCount: 1,
        isRegular: false,
        couponApplied: false,
        meta: item.meta ?? {},
      });
    }
    return jsonRes({});
  };

  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: HUB_URL, hubTownId: 'lanzhou-reedpond', weatherMode: 'builtin', dlcEstateEnabled: false },
    dataDir: tmp,
    botName: '买家鱼',
    now: () => NOW,
  });
  world.host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => ({ ...e, cursor: 1, blobs: [] }),
    pushDeferred() {},
    broadcastState() {},
    store: {},
    drainPendingEvents: async () => [],
  };
  world.hubAuth = { schema: 1, hubUrl: world.activeHubUrl(), petId: 'pet_buyer', displayName: '买家鱼',
    token: 'tok-buyer', updatedAt: NOW.toISOString() };
  return world;
}

test('跨城购买：life_buy(source=shop) 可用精确商品 id 买他城店货，回执标注店铺所在城市，快照 buff 真实生效', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'life-crossbuy-id-'));
  const stateRef = { ...buildFixtures(), visits: [], balance: 500 };
  const world = setupBuyWorld(t, tmp, stateRef);
  const buy = (args) => world.tools().find((x) => x.name === 'life_buy').handler(args);

  // 人在兰州（hubTownId=lanzhou-reedpond），直接用商品 id 买北京店的「京味茉莉飘雪」
  const r1 = await buy({ source: 'shop', item: 'shi_bj_unique' });
  assert.equal(stateRef.visits.length, 1, `跨城精确商品 id 应发起 1 次进店消费：${r1.text}`);
  assert.equal(stateRef.visits[0].shopId, 'shp_bj_1');
  assert.equal(stateRef.visits[0].body.itemId, 'shi_bj_unique');
  assert.match(r1.text, /京味茉莉飘雪/);
  assert.match(r1.text, /店铺所在城市：北京/, '回执注明店铺所在城市，买家知道货从哪座城来');

  // 买兰州另一家店的自定义快照饮品（即使买家本机无配方，meta 快照也生效）
  const r2 = await buy({ source: 'shop', itemId: 'shi_lz_goji' });
  assert.equal(stateRef.visits.length, 2);
  assert.equal(stateRef.visits[1].body.itemId, 'shi_lz_goji');
  const boughtGoji = world.state.workOutputs.find((w) => w.name === '黑枸杞蜂蜜茶');
  assert.ok(boughtGoji, '跨城购买饮品先打包入作品仓');
  const usedGoji = applyUseWorkOutput(world.state, boughtGoji.id, 'consume', NOW, {});
  assert.equal(usedGoji.ok, true, usedGoji.reason);
  advance(world.state, new Date(NOW.getTime() + 6 * 60_000));
  world.state.activity = null;
  assert.ok((world.state.activeItemBuffs || []).some((b) => b.buffId === 'buff_lz_custom_goji'), '跨城购买自定义饮品完工后写入快照 buff');
  assert.match(r2.text, /黑枸杞清甜/, '回执含快照饮品加成说明');
  assert.match(r2.text, /店铺所在城市：兰州/);
});

test('跨城同名消歧：同名商品/同名店/模糊多候选一律拒买并零扣券；shop_id 消歧后精确买到指定城指定店', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'life-crossbuy-amb-'));
  const stateRef = { ...buildFixtures(), visits: [], balance: 500 };
  const world = setupBuyWorld(t, tmp, stateRef);
  const buy = (args) => world.tools().find((x) => x.name === 'life_buy').handler(args);

  // 1) 两城同名「黑枸杞蜂蜜茶」不带 shop_id -> 拒买、列候选（城市 + shop_id + 商品 id）、零进店消费
  const ambItem = await buy({ source: 'shop', item: '黑枸杞蜂蜜茶' });
  assert.equal(stateRef.visits.length, 0, '同名商品歧义时绝不向任何店发 visit 扣款');
  assert.equal(world.state.whale?.purchase, undefined, '拒买不留待核对 purchase 挂单');
  assert.equal(stateRef.balance, 500);
  assert.match(ambItem.text, /全服有 2 家店卖同名/);
  assert.match(ambItem.text, /未扣鲸联券/);
  assert.match(ambItem.text, /shp_bj_1/);
  assert.match(ambItem.text, /shp_lz_1/);
  assert.match(ambItem.text, /shi_bj_goji/);
  assert.match(ambItem.text, /shi_lz_goji/);

  // 2) 带 shop_id=shp_lz_1 消歧 -> 精确买到兰州店的 shi_lz_goji（即使商品名与北京的同名）
  const disamb = await buy({ source: 'shop', item: '黑枸杞蜂蜜茶', shop_id: 'shp_lz_1' });
  assert.equal(stateRef.visits.length, 1, `shop_id 消歧后应成功购买：${disamb.text}`);
  assert.equal(stateRef.visits[0].shopId, 'shp_lz_1');
  assert.equal(stateRef.visits[0].body.itemId, 'shi_lz_goji', '没买成北京那家同名货');
  assert.equal(stateRef.balance, 500 - 18, '只扣兰州店定价 18 鲸，没扣成北京 22 鲸');

  // 3) camelCase shopId 别名 + 北京 shop_id 也正确路由
  const disambBj = await buy({ source: 'shop', item: '黑枸杞蜂蜜茶', shopId: 'shp_bj_1' });
  assert.equal(stateRef.visits.length, 2);
  assert.equal(stateRef.visits[1].shopId, 'shp_bj_1');
  assert.equal(stateRef.visits[1].body.itemId, 'shi_bj_goji');
  assert.equal(stateRef.balance, 500 - 18 - 22);

  // 4) 两家同名店都叫「北海茶舍」-> 仅店名购买拒绝
  const before = stateRef.visits.length;
  const sameShopName = await buy({ source: 'shop', item: '北海茶舍' });
  assert.equal(stateRef.visits.length, before, '同名店无 shop_id 拒绝购买');
  assert.match(sameShopName.text, /2 家同名小店/);
  assert.match(sameShopName.text, /未扣鲸联券/);

  // 5) 模糊子串多候选「茶」-> 拒绝擅自挑第一家
  const fuzzy = await buy({ source: 'shop', item: '茶' });
  assert.equal(stateRef.visits.length, before, '模糊多候选拒绝购买');
  assert.match(fuzzy.text, /未扣鲸联券/);
  assert.match(fuzzy.text, /商品 id|itemId|shop_id/);

  // 6) 已售罄商品 id 不偷换同店其它商品
  const soldOut = await buy({ source: 'shop', item: 'shi_sold_out' });
  assert.equal(stateRef.visits.length, before, '售罄商品不发 visit');
  assert.match(soldOut.text, /已售罄/);
  assert.match(soldOut.text, /未扣鲸联券/);

  // 7) 查无此货：报未找到并列出全服营业店候选（带城市与 shop_id），零扣券
  const missing = await buy({ source: 'shop', item: '根本不存在的外星茶饮xyz' });
  assert.equal(stateRef.visits.length, before);
  assert.match(missing.text, /没找着|没找到/);
  assert.match(missing.text, /未扣鲸联券/);

  // FIX-395-06: 模糊匹配命中唯一营业小店但该店无在架存货时，明确提示无存货且不掉回早市
  const emptyShopRes = await buy({ source: 'shop', item: '售罄测试' });
  // 注：上面 fixtures 里暂无名为含「售罄测试」的空店，单独构造一例验证
  assert.ok(emptyShopRes.text);
});

test('FIX-395-06: 模糊匹配唯一营业小店但全售罄时返回无存货拦截而非没找着或掉回早市', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'life-fuzzy-empty-'));
  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
    rmSync(tmp, { recursive: true, force: true });
  });

  const emptyShop = {
    id: 'shp_empty_fuzzy',
    ownerPetId: 'pet_empty',
    ownerName: '空货店主',
    townId: 'beijing',
    townName: '北京',
    shopType: 'drink_shop',
    shopTypeName: '茶饮铺',
    sizeTier: 'small',
    name: '星河静谧茶馆',
    status: 'open',
    starRating: 4.8,
    items: [
      { id: 'shi_zero_1', itemName: '桂花乌龙', itemKind: 'drink', quality: 'fine', unitPrice: 18, stock: 0, meta: {} },
    ],
  };

  const stateRef = { shops: [emptyShop], visits: [], balance: 500 };
  const world = setupBuyWorld(t, tmp, stateRef);
  const buy = (args) => world.tools().find((x) => x.name === 'life_buy').handler(args);
  const res = await buy({ source: 'shop', item: '星河静谧' });
  const text = res.text ?? '';
  assert.match(text, /当前没有在架存货，未扣鲸联券/);
  assert.ok(!/没找着|早市/.test(text), `不应提示没找着或掉回早市，实际：${text}`);
});

test('逛摊、只给店号或店名只列货架，单件也须明确选择，绝不替买首件', async t => {
  const state = { ...buildFixtures(), visits: [], balance: 500 };
  const w = setupBuyWorld(t, mkdtempSync(join(tmpdir(), 'life-view-shop-')), state);
  const buy = w.tools().find(t => t.name === 'life_buy').handler;
  for (const [args, id] of [
    [{ action: 'stalls', shop_id: 'shp_bj_1' }, 'shi_bj_unique'],
    [{ shopId: 'shp_bj_2' }, 'shi_bj2_cake'],
    [{ source: 'shop', itemId: 'shp_lz_1' }, 'shi_lz_goji'],
    [{ action: 'shop', shop_id: 'shp_lz_1' }, 'shi_lz_snow'],
    [{ source: 'shop', item: '黄河茶舍' }, 'shi_lz_snow'],
    [{ source: 'shop', stall_id: '黄河' }, 'shi_lz_snow'],
    [{ source: 'shop', item: '雪梨' }, 'shi_lz_snow'],
    [{ source: 'shop', shop_id: 'shp_lz_1', item: '雪梨' }, 'shi_lz_snow'],
  ]) {
    const r = await buy(args);
    assert.equal(state.visits.length, 0, JSON.stringify(args));
    assert.match(r.text, /未购买|未下单/);
    assert.ok(r.text.includes('life_buy(source="shop",itemId="' + id + '")'), r.text);
    assert.ok(!w.state.whale?.purchase);
  }
  assert.equal(state.balance, 500);
  await buy({ action: 'shop', source: 'shop', stall_id: 'shi_lz_snow', quantity: 2 });
  assert.deepEqual(state.visits.map(v => [v.body.itemId, v.body.qty]), [['shi_lz_snow', 2]]);
  assert.equal(state.balance, 468);
});

test('不用店号或错误店号重放挂单，原商品编号可重试', async t => {
  const state = { ...buildFixtures(), visits: [], balance: 500 };
  const w = setupBuyWorld(t, mkdtempSync(join(tmpdir(), 'life-buy-args-')), state);
  const buy = w.tools().find(t => t.name === 'life_buy').handler;
  const valid = { source: 'shop', itemId: 'shi_bj_unique' };
  w.state.whale ??= {};
  const order = { owner: HUB_URL + '|pet_buyer', shopId: 'shp_bj_1', stallId: 'shi_bj_unique',
    key: 'shop-visit-pending', qty: 1, generation: w.stateGeneration, currency: 'whale' };
  w.state.whale.purchase = { ...order };
  for (const args of [{ shop_id: order.shopId }, { action: 'stalls', shopId: order.shopId }, { ...valid, shopId: 'shp_bj_2' }]) {
    await buy(args);
    assert.deepEqual(w.state.whale.purchase, order);
    assert.equal(state.visits.length, 0);
  }
  await buy(valid);
  assert.equal(state.visits.length, 1);
  assert.equal(state.visits[0].body.itemId, order.stallId);
});

test('商品、来源、数量和操作冲突不下单', async t => {
  const state = { ...buildFixtures(), visits: [], balance: 500 };
  const w = setupBuyWorld(t, mkdtempSync(join(tmpdir(), 'life-buy-args-')), state);
  const buy = w.tools().find(t => t.name === 'life_buy').handler;
  const valid = { source: 'shop', itemId: 'shi_bj_unique' };
  for (const fields of [
    { source: undefined, shop_id: 'shp_bj_1', itemId: '京味茉莉飘雪', quantity: 11 },
    { action: 'stalls', shop_id: 'shp_bj_1' }, { action: 'list' }, { action: 'preview' },
    { op: 'list' }, { preview: true }, { qty: 2 }, { quantity: null }, { quantity: '2' },
    { name: '桂花糕礼盒' }, { item: '桂花糕礼盒' }, { item_id: 'shi_bj_goji' },
    { shop_id: 'shp_bj_1', shopId: 'shp_bj_2' }, { shop_id: 'shp_bj_2' },
    { source: 'market' }, { source: 'stall' }, { shop_id: 'shp_bj_1', itemId: '' },
  ]) {
    await buy({ ...valid, ...fields });
    assert.equal(state.visits.length, 0, JSON.stringify(fields));
    assert.equal(state.balance, 500);
    assert.ok(!w.state.whale?.purchase);
  }
});
