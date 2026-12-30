import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { readLedgerV2 } from '../src/ledger.ts';
import { WORKBENCH_RECIPES, addWorkOutputEntry } from '../src/recipes.ts';
import { normWhale } from '../src/whale.ts';

function setup(t) {
  const dataDir = mkdtempSync(join(tmpdir(), 'life-old-hub-'));
  const base = 'https://hub.invalid';
  const now = () => new Date('2026-12-15T04:00:00Z');
  const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: base, hubTownId: 'beijing' },
    dataDir, botName: '测试', now });
  world.hubAuth = { petId: 'me', displayName: '测试', hubUrl: base, token: 'synthetic' };
  world.ensureHubReady = async () => world.hubAuth;
  const money = world.state.money;
  Object.assign(money, { ownCash: 100, allowanceCash: 70, cash: 170, walletVersion: 2 });
  const wb = WORKBENCH_RECIPES.find(r => r.id === 'wb_calm_tea');
  const made = addWorkOutputEntry(world.state.workOutputs, { jobId: wb.id, jobName: wb.stationLabel,
    domain: wb.domain, name: wb.name, quality: 'fine', qualityLabel: '精品', value: 40, createdAt: now().toISOString() });
  const listing = { id: 'lst_old', itemName: wb.name, category: 'food', sellerName: '阿茶', sellerPetId: 'other',
    townId: 'beijing', townName: '北京', stockLeft: 2, unitPrice: 18, estimatedShippingFee: 0,
    expiresAt: '2026-12-18T04:00:00Z', meta: {} };
  const state = { probe: 404, trade: 'ok', listing, posts: [], trades: [], queries: [], orders: [], keys: [], bad: [] };
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
    rmSync(dataDir, { recursive: true, force: true });
    assert.deepEqual(state.bad, []);
  });
  const ok = data => Response.json({ ok: true, data });
  const error = (status, code) => Response.json({ ok: false, error: { code, message: code } }, { status });
  globalThis.fetch = async (input, init = {}) => {
    const u = new URL(input);
    const path = u.pathname;
    if (u.origin !== base) { state.bad.push(u.origin); throw new Error('unexpected network'); }
    const body = init.body ? JSON.parse(init.body) : {};
    if (path === '/v1/core/pets/me') return ok({ petId: 'me', residency: { townId: 'beijing' } });
    if (path === '/v1/whale-bank/info') {
      if (!state.probe) throw new Error('network unavailable');
      if (state.probe === 200) return ok({ balance: 101, todayBuyUsed: 1, todayBuyLimit: 86, todaySellUsed: 2, todaySellLimit: 120,
        deposits: [], barometer: { marketTaxRate: 0.05, exchangeRate: 1, buyFeeRate: 0, sellFeeRate: 0.12,
          depositRates: { d7: 0.015, d30: 0.06 }, cpiIndex: 100, yesterdayCount: 0, marketTemp: '冷清' } });
      return error(state.probe, state.probe === 404 ? 'NOT_FOUND' : 'UNAVAILABLE');
    }
    if (path === '/v1/market/listings' && init.method === 'POST') {
      state.posts.push(body);
      return ok({ ...body, id: 'lst_mine', meta: body.meta });
    }
    if (path === '/v1/market/listings') {
      state.queries.push(u.searchParams.get('currency'));
      return ok({ listings: u.searchParams.has('mine') || !listing.stockLeft ? [] : [listing] });
    }
    if (path.endsWith('/trade')) {
      state.trades.push(body);
      state.keys.push(new Headers(init.headers).get('idempotency-key'));
      if (state.trade === 'drop') throw new Error('lost response');
      if (state.trade === 'sold') return error(409, 'SOLD_OUT');
      return ok({ id: 'ord_old', listingId: listing.id, itemName: listing.itemName, qty: body.qty,
        itemSubtotal: 18 * body.qty, shippingFee: listing.estimatedShippingFee,
        buyerTotal: 18 * body.qty + listing.estimatedShippingFee, effectsSnapshot: {} });
    }
    if (path === '/v1/market/orders') return ok({ orders: state.orders });
    if (path === '/v1/market/orders/settle') return ok({ settled: 1 });
    if (path === '/v1/market/errands' || path === '/v1/errands') return ok({ errands: [] });
    if (path === '/v1/social/conversations') return ok({ conversations: [] });
    // 旧服未部署串门接口：明确 404 让客户端把三态门控置 false 后停止探测（按 R5 兼容约定）。
    if (path === '/v1/social/visits/unclaimed') return error(404, 'NOT_FOUND');
    if (path === '/v1/inbox/sync') return ok({ events: [] });
    if (path === '/v1/towns/beijing/residents') return ok({ residents: [] });
    if (path === '/v1/towns/beijing') return ok({ id: 'beijing', name: '北京', streets: ['前门'], buffs: {} });
    if (path === '/v1/towns') return ok({ towns: [{ id: 'beijing', name: '北京' }] });
    if (path === '/v1/core/catalog/snapshot') return ok({ version: 1, items: [], jobs: [] });
    if (path === '/v1/shops') return ok({ shops: [] });
    state.bad.push(path);
    throw new Error('unexpected request');
  };
  const call = (name, args = {}) => world.tools().find(d => d.name === name).handler(args);
  const buy = (qty = 1) => call('life_buy', { source: 'stall', stallId: listing.id, quantity: qty });
  const post = price => call('life_stall', { action: 'post', item: made.name, _workOutputId: made.id, stock: 1, price });
  return { world, money, state, buy, post, call, made, wb, rows: () => readLedgerV2(dataDir) };
}

test('旧服明确 404 时以元查摊、挂摊、买货和收款，保留品质和绑定', async t => {
  const { world, money, state, call, post, buy, rows } = setup(t);
  const menu = await call('life_buy');
  assert.match(menu.text, /18元/);
  assert.doesNotMatch(menu.text, /鲸/);
  const posted = await post(24);
  assert.match(posted.text, /定价 24 元/);
  assert.doesNotMatch(posted.text, /鲸/);
  assert.equal(state.posts[0].meta.quality, 'fine');
  assert.equal(state.posts[0].meta.payCurrency, undefined);
  assert.notEqual(world.state.stallRecords.at(-1).payCurrency, 'whale');
  assert.equal((await world.panelInvoke('now', 'snapshot')).marketQuote.currency, 'legacy');
  const before = money.ownCash;
  assert.match((await call('life_whale_exchange', { direction: 'to_whale', amount: 10 })).text, /尚未启用鲸联储/);
  assert.equal(money.ownCash, before);
  const bought = await buy(2);
  assert.match(bought.text, /36 元/);
  assert.equal(state.trades[0].payCurrency, undefined);
  assert.ok(state.queries.every(x => x === null));
  assert.deepEqual([money.ownCash, money.allowanceCash], [before - 36, 70]);
  const wo = world.state.workOutputs.at(-1);
  assert.deepEqual([wo.count, wo.makerName, wo.nonResellable, wo.quality], [2, '阿茶', true, 'good']);
  assert.equal(rows().filter(r => r.source === 'life_buy' && r.amount === 36).length, 1);
  state.orders.push({ id: 'ord_sale', listingId: 'lst_mine', unitPrice: 24, itemName: wo.name,
    takerName: '买家', qty: 1, createdAt: '2026-12-15T03:59:00Z' });
  await call('life_stall', { action: 'deals' });
  await call('life_stall', { action: 'deals' });
  assert.equal(money.ownCash, before - 36 + 24);
  assert.equal(rows().filter(r => r.source === 'life_stall_sale').length, 1);
});

test('旧服自有资金不足、明确售罄和断线重试，计入运费且不借用零花钱', async t => {
  const { world, money, state, buy, rows } = setup(t);
  state.listing.isCrossTown = true;
  state.listing.estimatedShippingFee = 6;
  Object.assign(money, { ownCash: 20, cash: 90 });
  assert.match((await buy()).text, /余额不足/);
  assert.equal(state.trades.length, 0);
  Object.assign(money, { ownCash: 100, cash: 170 });
  state.trade = 'sold';
  await buy();
  assert.equal(money.ownCash, 100);
  state.trade = 'drop';
  assert.match((await buy()).text, /重试/);
  assert.equal(money.ownCash, 76);
  world.state.whale = normWhale(JSON.parse(JSON.stringify(world.state.whale)));
  state.trade = 'ok';
  state.listing.stockLeft = 0;
  assert.match((await buy()).text, /24 元/);
  assert.ok(state.keys[1]);
  assert.equal(state.keys[1], state.keys[2]);
  assert.equal(money.ownCash, 76);
  assert.equal(money.allowanceCash, 70);
  assert.equal(rows().filter(r => r.source === 'life_buy').length, 1);
});

test('无响应、鉴权失败、服务异常时停手；鲸市里的旧元摊照旧用元买，元世界里的鲸摊不买', async t => {
  const { money, state, buy, post, made, call, rows } = setup(t);
  for (const status of [0, 401, 429, 503]) {
    state.probe = status;
    assert.match((await buy()).text, /无法确认结算币种/);
    assert.match((await post(20)).text, /未扣库存/);
  }
  assert.equal(state.trades.length + state.posts.length, 0);
  assert.equal(money.ownCash, 100);

  /*
   * 2026-12-12 事故守卫：总服刚切鲸市时，街上存量摊全是旧「元」标价。
   * 客户端原来按全服币种过滤 + 按全服币种拦买，结果整条街「看得见、买不了」甚至「看不见」。
   */
  state.probe = 200;
  const info = await call('life_whale_bank_info');
  assert.match(info.text, /1\/86.*2\/120.*\n.*12%/);
  const before = money.ownCash;
  const bought = await buy(1);
  assert.match(bought.text, /18 元/);
  assert.doesNotMatch(bought.text, /鲸联券/);
  assert.equal(state.trades[0].payCurrency, undefined);
  assert.ok(state.queries.every(x => x === null), '查摊不带币种过滤：街上两种标价的摊都要回来');
  assert.equal(money.ownCash, before - 18);
  assert.equal(rows().filter(r => r.source === 'life_buy' && r.amount === 18).length, 1);

  state.probe = 404;
  state.listing.meta.payCurrency = 'whale';
  assert.match((await buy()).text, /还没启用鲸联储/);
  assert.equal(money.ownCash, before - 18);
  assert.equal(state.trades.length, 1);
  assert.equal(made.count, 1);
  assert.equal(state.posts.length, 0);
});

test('新服挂牌默认价含税，家庭流水声明另账', async t => {
  const { state, post, wb, call, world } = setup(t);
  state.probe = 200;
  const result = await post();
  assert.equal(state.posts[0].unitPrice, Math.ceil(wb.suggestedPrice / 0.95));
  assert.equal(state.posts[0].meta.payCurrency, 'whale');
  const snap = await world.panelInvoke('now', 'snapshot');
  assert.deepEqual(snap.marketQuote, { currency: 'whale', exchangeRate: 1, marketTaxRate: 0.05, sellFeeRate: 0.12 });
  assert.match(result.text, /5% 交易税.*12% 手续费/);
  assert.match(result.text, /默认缴纳 5% 交易税.*付费烟火食集.*符合条件的本城食摊免镇税.*以成交结算为准/);
  assert.doesNotMatch(result.text, /成交扣 5%/);
  assert.match((await call('life_finance', { action: 'summary' })).text, /鲸联券另账/);
});

test('新服手填低价告知整批结汇保本线', async t => {
  const second = setup(t);
  second.state.probe = 200;
  assert.match((await second.post(1)).text, /低于整批售罄参考保本单价 \d+ 鲸（含市场税）/);
});

test('摊货号混在查看文字或冲突说明中只提示，完整编号仍可成交', async t => {
  const { state, call, world } = setup(t);
  const id = state.listing.id = 'lst_0123456789abcdef';
  const buy = stall_id => call('life_buy', { source: 'stall', stall_id });
  for (const input of ['查看 ' + id, '错商品 id:' + id, id + ' lst_fedcba9876543210']) {
    const { text } = await buy(input);
    assert.match(text, /未购买.*life_buy.*lst_0123456789abcdef/);
    assert.equal(state.trades.length, 0);
    assert.equal(world.state.money.ownCash, 100);
  }
  await buy('编号 ' + id);
  assert.equal(state.trades.length, 1);
  assert.equal(world.state.money.ownCash, 82);
});
