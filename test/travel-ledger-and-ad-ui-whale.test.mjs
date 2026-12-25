/**
 * 单 29 Life 侧验收测试：
 * 1) 反馈 A：旅行账本筛选不再拿当前城市字段比对 e.tripId；默认全部旅行，仅本趟精确匹配 e.tripId；
 * 2) 问题 #7：三档招贴统一鲸联券（不扣 ownCash/不动 money.spent、写独立鲸账 street_ad_fee 并同步 whaleBalance；
 *    历史 pendingAdPosts.frozenOwnCash > 0 安全释放；单机离线拒投不混账）；
 * 3) 问题 #5：独立「📢 街口招贴广场」子页 + 此刻入口横幅（只读、5/6 主导航不变、零遥控按钮）+
 *    life_status / life_buy(stalls/shop/ad_board) 顶部置顶【📢 街口招贴】速览；
 * 4) Token 硬红线：零新增顶层工具、describe.json 与 world.tools() 对齐、toolsPayload 不超门限。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld, LIFE_DESCRIBE } from '../src/world.ts';
// 三期（career_phase3）默认关闭：既有 26 工具契约按关闭态比对
const DESCRIBE_TOOLS_DLC3_OFF = LIFE_DESCRIBE.tools.filter((t) => t.optionalDlc !== 'career_phase3');
import { LIFE_DEFAULTS } from '../src/config.ts';
import { writeHubAuthAtomic } from '../src/hub-client.ts';
import { appendLedgerV2, readWhaleLedger } from '../src/ledger.ts';
import { adCoveredCap, computeAdFee, computeChalkboardFee, computeHeadlineGlobalFee, computeHeadlineLocalFee } from '../src/street-ads.ts';

const T0 = Date.parse('2026-12-18T04:00:00Z'); // 上海 12:00 daytime

function ok(data, status = 200) {
  return Response.json({ ok: true, data }, { status });
}
function fail(status, code, message = code) {
  return Response.json({ ok: false, error: { code, message } }, { status });
}

function silenceLog() {
  const warns = [];
  const log = { trace() {}, debug() {}, info() {}, error() {}, warn(m) { warns.push(String(m)); } };
  return { log, warns };
}

function makeHub() {
  const hub = {
    url: 'https://ads-ui.hub.test.invalid',
    petId: 'pet_me',
    token: 'tok_life29',
    clockMs: T0,
    bankBalance: 1000,
    board: {
      capabilities: { streetAds: true, couponRedeem: true, adCurrency: 'whale' },
      townId: 'lanzhou-reedpond',
      serverTime: new Date(T0).toISOString(),
      ads: [],
      coupons: [],
    },
    listings: new Map(),
    shops: [],
    requests: new Map(),
    calls: [],
    campaignPosts: [],
    cancelCalls: [],
    tastes: [],
    claims: [],
    visits: [],
    postOverride: null,
    cancelOverride: null,
    boardOverride: null,
    tasteOverride: null,
    claimOverride: null,
  };
  const listingView = (l) => ({
    id: l.id,
    townId: l.townId ?? 'lanzhou-reedpond',
    townName: l.townName ?? '兰州·芦花塘',
    sellerPetId: l.sellerPetId ?? 'pet_me',
    sellerName: l.sellerName ?? '测试鱼',
    isMine: (l.sellerPetId ?? 'pet_me') === hub.petId,
    category: l.category ?? 'food',
    itemCode: l.itemCode ?? null,
    isSpecialty: false,
    itemName: l.itemName ?? '安神茶包',
    unitPrice: l.unitPrice ?? 18,
    stockTotal: l.stockTotal ?? l.stockLeft ?? 3,
    stockLeft: l.stockLeft ?? 3,
    isCrossTown: false,
    estimatedShippingFee: 0,
    effects: l.effects ?? {},
    meta: l.meta ?? { payCurrency: 'whale', quality: 'good' },
    createdAt: new Date(T0).toISOString(),
    expiresAt: l.expiresAt ?? new Date(T0 + 2 * 86_400_000).toISOString(),
  });
  hub.addListing = (l) => { hub.listings.set(l.id, l); return l; };
  hub.campaignResponse = (body, occupied = 0) => {
    const lst = hub.listings.get(body.targetId);
    const unit = lst?.unitPrice ?? 20;
    const stock = lst?.stockLeft ?? 5;
    const fee = computeAdFee(body.tier, unit * stock, occupied);
    hub.bankBalance = Math.max(0, hub.bankBalance - fee);
    const id = `ad_${hub.requests.size + 1}`;
    return {
      id, adId: id,
      townId: body.townId || 'lanzhou-reedpond',
      scope: body.tier,
      tier: body.tier,
      targetKind: body.targetKind,
      targetId: body.targetId,
      sellerPetId: hub.petId,
      sellerName: '测试鱼',
      itemTemplateId: 'tpl',
      itemName: lst?.itemName ?? '安神茶包',
      quality: 'good',
      qualityLabel: '良品',
      slogan: String(body.slogan ?? ''),
      sloganAttribution: '店主手写牌面',
      currency: 'whale',
      feePaid: fee,
      whaleBalance: hub.bankBalance,
      coveredStock: stock,
      coveredCap: adCoveredCap(stock),
      adCoveredSoldTotal: 0,
      initialListPrice: unit,
      refPrice: unit,
      currentUnitPrice: unit,
      currentStock: stock,
      markup: 0,
      markupPct: 0,
      sameTrackListings: 1,
      circuitBroken: false,
      remainingMs: 86_400_000,
      expiresAt: new Date(hub.clockMs + 86_400_000).toISOString(),
      createdAt: new Date(hub.clockMs).toISOString(),
      stats: {},
      status: 'active',
    };
  };
  const originalFetch = globalThis.fetch;
  hub.install = () => {
    globalThis.fetch = async (input, init = {}) => {
      const u = new URL(String(input));
      if (u.origin !== hub.url) throw new Error(`unexpected origin ${u.origin}`);
      const path = u.pathname;
      const method = String(init.method || 'GET').toUpperCase();
      const body = init.body ? JSON.parse(String(init.body)) : {};
      const headers = init.headers instanceof Headers ? init.headers : new Headers(init.headers || {});
      hub.calls.push({ method, path, body, key: headers.get('idempotency-key') || '' });
      if (path === '/v1/whale-bank/info' && method === 'GET') {
        return ok({
          balance: hub.bankBalance,
          todayBuyUsed: 0, todayBuyLimit: 86, todaySellUsed: 0, todaySellLimit: 120,
          deposits: [],
          barometer: {
            marketTaxRate: 0.05, exchangeRate: 1, buyFeeRate: 0, sellFeeRate: 0.12,
            depositRates: { d7: 0.015, d30: 0.06 }, cpiIndex: 100, yesterdayCount: 0, marketTemp: '平稳',
          },
        });
      }
      if (path === '/v1/ads/board' && method === 'GET') {
        if (hub.boardOverride) return hub.boardOverride();
        return ok(hub.board);
      }
      if (path === '/v1/ads/campaigns' && method === 'POST') {
        hub.campaignPosts.push(body);
        if (hub.postOverride) return hub.postOverride(body);
        const prev = hub.requests.get(body.clientRequestId);
        if (prev) {
          if (prev.status === 'committed') return ok(prev.ad, 200);
          return fail(409, 'REQUEST_CANCELLED', '该投广请求已终态取消');
        }
        const occupied = hub.board.ads.filter((a) => a.tier === body.tier && a.townId === (body.townId || 'lanzhou-reedpond')).length;
        const ad = hub.campaignResponse(body, occupied);
        hub.requests.set(body.clientRequestId, { status: 'committed', ad });
        hub.board.ads = [ad, ...hub.board.ads];
        return ok(ad, 201);
      }
      const cancelMatch = path.match(/^\/v1\/ads\/requests\/([^/]+)\/cancel$/);
      if (cancelMatch && method === 'POST') {
        const key = decodeURIComponent(cancelMatch[1]);
        hub.cancelCalls.push(key);
        if (hub.cancelOverride) return hub.cancelOverride(key);
        const prev = hub.requests.get(key);
        if (prev?.status === 'committed') return ok({ status: 'committed', ad: prev.ad, campaign: prev.ad });
        if (prev?.status === 'cancelled') return ok({ status: 'cancelled' });
        hub.requests.set(key, { status: 'cancelled' });
        return ok({ status: 'cancelled' });
      }
      if (path === '/v1/ads/taste' && method === 'POST') {
        hub.tastes.push(body);
        if (hub.tasteOverride) return hub.tasteOverride(body);
        return ok({
          id: 'tst_1', targetKind: body.targetKind, targetId: body.targetId, itemName: '安神茶包',
          quality: 'good', qualityLabel: '良品', satietyGain: 3, cozyGain: 1, energyDelta: 0,
          effects: { satiety: 3, cozy: 1, energy: 0 }, dayKey: '2026-12-18', dailyCount: 1, remainingDaily: 1,
          cooldownHours: 72, createdAt: new Date(hub.clockMs).toISOString(),
        }, 201);
      }
      if (path === '/v1/ads/coupons/claim' && method === 'POST') {
        hub.claims.push(body);
        if (hub.claimOverride) return hub.claimOverride(body);
        const cp = {
          id: 'cpn_shop_1', couponId: 'cpn_shop_1', townId: 'lanzhou-reedpond',
          targetKind: 'shop_item', stallOrShopId: 'shp_1', sourceAdId: body.fromAdId,
          discountRate: 0.1, maxEligibleMarkup: 0.2, dateKey: '2026-12-18',
          grantedAt: new Date(hub.clockMs).toISOString(), expiresAt: new Date(hub.clockMs + 2 * 3_600_000).toISOString(),
        };
        hub.board.coupons = [...hub.board.coupons, cp];
        return ok(cp, 201);
      }
      if (path === '/v1/market/listings' && method === 'GET') {
        const mineOnly = u.searchParams.get('mine') === '1';
        const all = [...hub.listings.values()].map(listingView);
        const rows = mineOnly ? all.filter((x) => x.isMine) : all;
        return ok({ buyerTownId: 'lanzhou-reedpond', total: rows.length, listings: rows });
      }
      if (path === '/v1/errands' && method === 'GET') return ok({ townId: 'lanzhou-reedpond', errands: [] });
      if (path === '/v1/shops/gigs' && method === 'GET') return ok({ gigs: [] });
      if (path === '/v1/shops' && method === 'GET') return ok({ shops: hub.shops });
      const visitMatch = path.match(/^\/v1\/shops\/([^/]+)\/visit$/);
      if (visitMatch && method === 'POST') {
        const shopId = decodeURIComponent(visitMatch[1]);
        hub.visits.push({ id: shopId, body, key: headers.get('idempotency-key') || '' });
        const shop = hub.shops.find((s) => s.id === shopId);
        const it = shop?.items.find((x) => x.id === body.itemId);
        const origUnit = it?.unitPrice ?? 22;
        const qty = Number(body.qty) || 1;
        const unit = body.couponId ? Math.max(1, Math.floor(origUnit * 0.9)) : origUnit;
        return ok({
          orderId: 'shpo_1', shopId, shopName: shop.name, shopType: shop.shopType ?? 'drink',
          shopTypeName: '饮品小铺', itemId: it.id, itemName: it.itemName, itemKind: 'drink',
          quality: 'good', qualityLabel: '良品', qty, unitPrice: unit, totalWhale: unit * qty,
          taxAmount: Math.round(unit * qty * 0.05), centralTax: 0, townTax: 0, sellerNetAmount: unit * qty,
          buyerWhaleBalance: 900, makerName: '测试鱼', nonResellable: true, stampCount: 1, isRegular: false, meta: {},
          ...(body.couponId ? { couponApplied: true, couponId: body.couponId, originalUnitPrice: origUnit, discountedUnit: unit } : {}),
        });
      }
      if (path === '/v1/inbox/sync' && method === 'GET') return ok({ events: [], nextAfterId: 0 });
      if (path === '/v1/inbox/ack' && method === 'POST') return ok({ ackedCount: 0 });
      if (path === '/v1/market/orders' && method === 'GET') return ok({ orders: [] });
      if (path === '/v1/market/orders/settle' && method === 'POST') return ok({ settledIds: [] });
      if (path === '/v1/social/conversations' && method === 'GET') return ok({ conversations: [] });
      if (path === '/v1/towns/lanzhou-reedpond/residents' && method === 'GET') return ok({ residents: [] });
      if (path === '/v1/towns/lanzhou-reedpond' && method === 'GET') {
        return ok({ id: 'lanzhou-reedpond', name: '兰州·芦花塘', streets: ['南滨河路'], buffs: {}, metaVersion: 2 });
      }
      if (path === '/v1/towns' && method === 'GET') return ok({ towns: [{ id: 'lanzhou-reedpond', name: '兰州·芦花塘' }] });
      if (path === '/v1/core/catalog/snapshot' && method === 'GET') return ok({ version: 1, items: [], jobs: [] });
      if (path === '/v1/social/visits/unclaimed' && method === 'GET') return fail(404, 'NOT_FOUND', 'not found');
      if (path === '/v1/whale-bank/buyback/settle' && method === 'POST') return ok({ settledCount: 0 });
      return fail(404, 'NOT_FOUND', `mock hub missing ${method} ${path}`);
    };
  };
  hub.uninstall = () => { globalThis.fetch = originalFetch; };
  hub.install();
  return hub;
}

function makeWorld(t, hub, opts = {}) {
  const dir = opts.dir ?? mkdtempSync(join(tmpdir(), 'life-ad-ui-'));
  const clock = { value: opts.nowMs ?? T0 };
  if (!opts.reuseAuth) {
    writeHubAuthAtomic(dir, {
      schema: 1, hubUrl: hub.url, petId: hub.petId, token: hub.token,
      displayName: '测试鱼', updatedAt: new Date(clock.value).toISOString(),
    });
  }
  if (opts.journey) writeFileSync(join(dir, 'journey-public.json'), JSON.stringify(opts.journey), 'utf8');
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: opts.offline ? '' : hub.url, hubTownId: 'lanzhou-reedpond' },
    dataDir: dir,
    botName: '测试鱼',
    now: () => new Date(clock.value),
  });
  const logger = silenceLog();
  const deferred = [];
  world.host = {
    log: logger.log,
    pushEvent: async (e) => e,
    pushDeferred: (spec, o) => { deferred.push({ spec, o }); },
    drainPendingEvents: async () => [],
  };
  world.log = logger.log;
  if (!opts.keepState) {
    world.state.vitals.energy = 80;
    Object.assign(world.state.money, { ownCash: 200, allowanceCash: 0, cash: 200, walletVersion: 2 });
  }
  const call = (name, args = {}) => world.tools().find((x) => x.name === name).handler(args);
  if (!opts.dir) t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  t.after(() => { try { hub.uninstall(); } catch { /* ignore */ } });
  return { world, dir, call, logger, deferred, clock, hub };
}

function makeDom() {
  class Node {
    constructor(tag = 'div') {
      this.tagName = String(tag).toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attrs = {};
      this.style = { cssText: '' };
      this.className = '';
      this.id = '';
      this.hidden = false;
      this.disabled = false;
      this.open = false;
      this.checked = false;
      this.value = '';
      this.type = '';
      this.title = '';
      this.src = '';
      this.alt = '';
      this._text = '';
      this.listeners = {};
      this.ownerDocument = null;
    }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    append(...nodes) {
      for (const n of nodes) {
        if (n === null || n === undefined) continue;
        if (typeof n === 'string' || typeof n === 'number') {
          const t = new Node('#text');
          t._text = String(n);
          this.children.push(t);
        } else {
          n.parentNode = this;
          this.children.push(n);
        }
      }
    }
    prepend(...nodes) {
      for (const n of [...nodes].reverse()) {
        if (!n) continue;
        if (typeof n === 'string' || typeof n === 'number') {
          const t = new Node('#text'); t._text = String(n);
          this.children.unshift(t);
        } else {
          n.parentNode = this;
          this.children.unshift(n);
        }
      }
    }
    addEventListener(ev, fn) { (this.listeners[ev] ??= []).push(fn); }
    click() { for (const fn of this.listeners.click || []) fn({ target: this }); }
    set innerHTML(v) { this.children = []; this._text = ''; if (v) this._text = String(v); }
    get innerHTML() { return this.textContent; }
    set textContent(v) { this.children = []; this._text = String(v ?? ''); }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  }
  const doc = {
    head: new Node('head'),
    body: new Node('body'),
    createElement(t) { const n = new Node(t); n.ownerDocument = doc; return n; },
    createTextNode(txt) { const n = new Node('#text'); n._text = String(txt ?? ''); return n; },
    getElementById(id) { return findOne(doc.head, (x) => x.id === id) || findOne(doc.body, (x) => x.id === id); },
    execCommand() { return true; },
  };
  doc.head.ownerDocument = doc;
  doc.body.ownerDocument = doc;
  return { doc };
}

function findOne(node, pred) {
  if (!node) return null;
  if (pred(node)) return node;
  for (const ch of node.children || []) {
    const hit = findOne(ch, pred);
    if (hit) return hit;
  }
  return null;
}

function findAll(node, pred, out = []) {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const ch of node.children || []) findAll(ch, pred, out);
  return out;
}

function travelJourney(phase, cityId, city, toName = '', tripId = '') {
  return {
    schema: 'coopani-journey-public/v1',
    phase,
    city: { id: cityId, name: city },
    leg: phase === 'traveling' ? { toName, modeId: 'train' } : undefined,
    home: { id: 'luhuatang', name: '芦花塘' },
    tripId,
    updatedAt: new Date(T0).toISOString(),
  };
}

test('反馈 A：旅行账本在途（xiaogan / tripId lanzhou+trip_001）与归途态均显示全部旅行流水；仅本趟只按 e.tripId === d.journey.tripId', async () => {
  const hub = makeHub();
  const dir = mkdtempSync(join(tmpdir(), 'life-travel-ledger-'));
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  try {
    writeHubAuthAtomic(dir, {
      schema: 1, hubUrl: hub.url, petId: hub.petId, token: hub.token,
      displayName: '测试鱼', updatedAt: new Date(T0).toISOString(),
    });
    writeFileSync(join(dir, 'journey-public.json'), JSON.stringify(travelJourney('traveling', 'xiaogan', '孝感', '兰州', 'trip_001')), 'utf8');
    const world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: '', hubTownId: 'lanzhou-reedpond' },
      dataDir: dir,
      botName: '测试鱼',
      now: () => new Date(T0),
    });
    const ts = new Date(T0).toISOString();
    appendLedgerV2(dir, {
      id: 'e-trip-lanzhou', ts, kind: 'expense', amount: 88, source: 'journey', payee: '铁路局',
      note: '兰州→孝感车票', account: 'allowance', ownDelta: 0, allowanceDelta: -88,
      tripId: 'lanzhou', category: 'travel_basic', purpose: 'travel_basic',
    });
    appendLedgerV2(dir, {
      id: 'e-trip-001-a', ts, kind: 'expense', amount: 12, source: 'life_buy', payee: '孝感米酒铺',
      note: '孝感米酒', account: 'own', ownDelta: -12, allowanceDelta: 0,
      tripId: 'trip_001', category: 'travel_souvenir', purpose: 'travel_souvenir',
    });
    appendLedgerV2(dir, {
      id: 'e-trip-001-b', ts, kind: 'expense', amount: 30, source: 'journey', payee: '孝感旅馆',
      note: '孝感旅馆住宿', account: 'own', ownDelta: -30, allowanceDelta: 0,
      tripId: 'trip_001', category: 'travel_basic', purpose: 'travel_basic',
    });
    appendLedgerV2(dir, {
      id: 'e-local-food', ts, kind: 'expense', amount: 15, source: 'life_act', payee: '菜市场',
      note: '在家买菜', account: 'own', ownDelta: -15, allowanceDelta: 0,
      category: 'food_drink', purpose: 'food_drink',
    });

    const { doc } = makeDom();
    globalThis.document = doc;
    globalThis.window = { document: doc };
    const panelMod = await import(`../web/panel-3.13.0.js?trav=${Date.now()}`);
    const panels = panelMod.default.panels;

    const snapTravel = await world.panelInvoke('growth', 'snapshot', []);
    assert.equal(snapTravel.journey.cityId, 'xiaogan');
    assert.equal(snapTravel.journey.tripId, 'trip_001', '面板快照必须带 d.journey.tripId');

    const rootTravel = doc.createElement('div');
    await panels.growth.mount({ root: rootTravel, language: 'zh', initialSubTab: 'ledger', invoke: async () => snapTravel, timeout: () => 0 });
    const tripBtn = () => findAll(rootTravel, (n) => n.tagName === 'BUTTON' && n.textContent === '旅行账本')[0];
    assert.ok(tripBtn());
    tripBtn().click();
    // 默认「全部旅行」：tripId 'lanzhou' 与 'trip_001' 都显示，不为 0 条；本地买菜不混入
    assert.match(rootTravel.textContent, /兰州→孝感车票/);
    assert.match(rootTravel.textContent, /孝感米酒/);
    assert.match(rootTravel.textContent, /孝感旅馆住宿/);
    assert.doesNotMatch(rootTravel.textContent, /在家买菜/);
    assert.match(rootTravel.textContent, /全部旅行/);
    assert.match(rootTravel.textContent, /仅本趟/);
    const allScopes = findAll(rootTravel, (n) => n.attrs?.['data-trip-scope']);
    assert.equal(allScopes.length, 2);
    assert.equal(allScopes.find((n) => n.attrs['data-trip-scope'] === 'all').attrs['data-on'], '1', '默认必须是全部旅行');

    // 切「仅本趟」：只按 e.tripId === d.journey.tripId ('trip_001') 精确匹配
    const curBtn = findAll(rootTravel, (n) => n.attrs?.['data-trip-scope'] === 'current')[0];
    assert.ok(curBtn);
    curBtn.click();
    assert.match(rootTravel.textContent, /孝感米酒/);
    assert.match(rootTravel.textContent, /孝感旅馆住宿/);
    assert.doesNotMatch(rootTravel.textContent, /兰州→孝感车票/, '仅本趟不得显示 tripId=lanzhou 的流水');
    // 切回全部旅行：恢复显示
    findAll(rootTravel, (n) => n.attrs?.['data-trip-scope'] === 'all')[0].click();
    assert.match(rootTravel.textContent, /兰州→孝感车票/);

    // 归途态（在途往兰州，当前城仍是 xiaogan）：默认仍显示全部旅行
    writeFileSync(join(dir, 'journey-public.json'), JSON.stringify(travelJourney('traveling', 'xiaogan', '孝感', '兰州', 'trip_001')), 'utf8');
    const rootBack = doc.createElement('div');
    const snapBack = await world.panelInvoke('growth', 'snapshot', []);
    await panels.growth.mount({ root: rootBack, language: 'zh', initialSubTab: 'ledger', invoke: async () => snapBack, timeout: () => 0 });
    findAll(rootBack, (n) => n.tagName === 'BUTTON' && n.textContent === '旅行账本')[0].click();
    assert.match(rootBack.textContent, /兰州→孝感车票/);
    assert.match(rootBack.textContent, /孝感米酒/);
    assert.doesNotMatch(rootBack.textContent, /在家买菜/);

    // 回家后（无 tripId，无本趟胶囊）：旅行账本仍展示全部旅行流水
    writeFileSync(join(dir, 'journey-public.json'), JSON.stringify(travelJourney('home', 'lanzhou', '兰州', '', '')), 'utf8');
    const rootHome = doc.createElement('div');
    const snapHome = await world.panelInvoke('growth', 'snapshot', []);
    assert.equal(snapHome.journey.tripId, '');
    await panels.growth.mount({ root: rootHome, language: 'zh', initialSubTab: 'ledger', invoke: async () => snapHome, timeout: () => 0 });
    findAll(rootHome, (n) => n.tagName === 'BUTTON' && n.textContent === '旅行账本')[0].click();
    assert.match(rootHome.textContent, /兰州→孝感车票/);
    assert.match(rootHome.textContent, /孝感米酒/);
    assert.equal(findAll(rootHome, (n) => n.attrs?.['data-trip-scope']).length, 0, '无明确 tripId 时不显示本趟胶囊');
    assert.ok(existsSync(join(dir, 'life-ledger.jsonl')));
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    hub.uninstall();
  }
});

test('问题 #7：三档统一鲸联券（联机不动 ownCash/money.spent、写 street_ad_fee 鲸账并同步 whaleBalance；离线拒绝付费投放）', async (t) => {
  const hub = makeHub();
  hub.addListing({ id: 'lst_a', itemName: '安神茶包', unitPrice: 10, stockLeft: 5, meta: { payCurrency: 'whale', quality: 'good' } });
  hub.addListing({ id: 'lst_b', itemName: '桂花糕', unitPrice: 10, stockLeft: 5, meta: { payCurrency: 'whale', quality: 'good' } });
  hub.addListing({ id: 'lst_c', itemName: '梅子酥', unitPrice: 10, stockLeft: 5, meta: { payCurrency: 'whale', quality: 'good' } });
  const dir = mkdtempSync(join(tmpdir(), 'life-allwhale-29-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  const w = makeWorld(t, hub, { dir });
  Object.assign(w.world.state.money, { ownCash: 77, cash: 77, allowanceCash: 0, walletVersion: 2, spent: 11 });
  w.world.bankInfo = { balance: 1000, deposits: [], barometer: {} };
  assert.equal(computeChalkboardFee(50), 5);
  assert.equal(computeChalkboardFee(1000), 18);
  assert.equal(computeHeadlineLocalFee(50, 0), 12);
  assert.equal(computeHeadlineLocalFee(50, 4), 23);
  assert.equal(computeHeadlineGlobalFee(50, 0), 16);

  const tiers = [
    ['chalkboard', 'lst_a', 5],
    ['headline_local', 'lst_b', 12],
    ['headline_global', 'lst_c', 16],
  ];
  let expectedBal = 1000;
  for (const [tier, id, fee] of tiers) {
    const before = readWhaleLedger(dir).length;
    const res = await w.call('life_stall', { action: 'ad_post', stall_id: id, tier, slogan: `${tier}鲸联券` });
    assert.match(res.text, /招贴挂上了/);
    assert.match(res.text, new RegExp(`实扣 ${fee} 鲸`));
    assert.doesNotMatch(res.text, /元/);
    expectedBal -= fee;
    assert.equal(w.world.state.money.ownCash, 77, `${tier} 不扣 ownCash`);
    assert.equal(w.world.state.money.spent, 11, `${tier} 不动 money.spent`);
    assert.equal(w.world.bankInfo.balance, expectedBal, `${tier} 同步 whaleBalance`);
    assert.equal((w.world.state.pendingAdPosts ?? []).length, 0);
    const entries = readWhaleLedger(dir);
    assert.equal(entries.length, before + 1);
    const e = entries.at(-1);
    assert.equal(e.source, 'street_ad_fee');
    assert.equal(e.kind, 'expense');
    assert.equal(e.amount, fee);
    assert.equal(e.tier, tier);
    assert.equal(e.balanceAfter, expectedBal);
  }

  // 单机离线：三档付费招贴明确拒绝，不混扣元账、不改寄售摊、不写鲸账
  const hubOff = makeHub();
  const wOff = makeWorld(t, hubOff, { offline: true });
  wOff.world.state.consignmentStalls = [{
    id: 'cst_1', adId: 'organic:cst_1', townId: 'lanzhou-reedpond', itemName: '蜜薯红薯', quality: 'good',
    category: 'food', unitPrice: 10, stock: 10, coveredStock: 10, refPrice: 10, tier: 'organic',
    createdAt: new Date(T0).toISOString(), expiresAt: new Date(T0 + 7 * 86_400_000).toISOString(),
    adCoveredSoldTotal: 0, lastTickAtMs: T0, listedAtMs: T0,
  }];
  for (const tier of ['chalkboard', 'headline_local', 'headline_global']) {
    const r = await wOff.call('life_stall', { action: 'ad_post', stall_id: 'cst_1', tier, slogan: '离线不投' });
    assert.match(r.text, /街口招贴付费投放统一使用鲸联券，请连接鲸联储 Hub 后投放/);
  }
  const noTarget = await wOff.call('life_stall', { action: 'ad_post', tier: 'chalkboard', slogan: '离线无目标' });
  assert.match(noTarget.text, /统一使用鲸联券，请连接鲸联储 Hub/);
  assert.equal(wOff.world.state.money.ownCash, 200);
  assert.equal(wOff.world.state.money.spent, 0);
  assert.equal(wOff.world.state.consignmentStalls[0].tier, 'organic');
  assert.equal(readWhaleLedger(wOff.dir).length, 0);
});

test('问题 #7 老档兼容：pendingAdPosts 残留 frozenOwnCash > 0 未结项安全释放/结清，绝不吞历史冻结元', async (t) => {
  const ts = new Date(T0).toISOString();
  const makeLegacyPending = (reqId, extra = {}) => ({
    hubUrl: extra.hubUrl, petId: 'pet_me', clientRequestId: reqId,
    targetKind: 'listing', targetId: 'lst_a', tier: extra.tier ?? 'chalkboard', slogan: '老档冻结',
    townId: 'lanzhou-reedpond', currency: extra.currency ?? 'ownCash', frozenOwnCash: extra.frozen ?? 9,
    createdAt: ts,
  });
  const legacyAd = (currency) => ({
    id: 'ad_legacy_1', adId: 'ad_legacy_1', townId: 'lanzhou-reedpond', scope: 'chalkboard', tier: 'chalkboard',
    targetKind: 'listing', targetId: 'lst_a', sellerPetId: 'pet_other', sellerName: '阿青',
    itemName: '安神茶包', quality: 'good', slogan: '老档冻结', sloganAttribution: '店主手写牌面',
    currency, feePaid: 9, coveredStock: 3, coveredCap: 5, adCoveredSoldTotal: 0,
    initialListPrice: 18, refPrice: 18, currentUnitPrice: 18, currentStock: 3, markup: 0, markupPct: 0,
    expiresAt: new Date(T0 + 86_400_000).toISOString(), createdAt: ts, status: 'active',
  });

  // 1) cancelled：退回历史冻结 ownCash，清 pending，不写元账/鲸账
  {
    const hub = makeHub();
    hub.addListing({ id: 'lst_a', itemName: '安神茶包', unitPrice: 18, stockLeft: 3 });
    const w = makeWorld(t, hub);
    Object.assign(w.world.state.money, { ownCash: 41, cash: 41, allowanceCash: 0, walletVersion: 2, spent: 0 });
    w.world.state.pendingAdPosts = [makeLegacyPending('legacy-cancel', { hubUrl: hub.url })];
    w.world.store.save(w.world.state);
    await w.world.refreshTownMarket(w.world.stateGeneration);
    assert.equal(w.world.state.pendingAdPosts.length, 0);
    assert.equal(w.world.state.money.ownCash, 50, 'cancelled 必须退回历史冻结 9 元');
    assert.equal(w.world.state.money.spent, 0);
    assert.equal(readWhaleLedger(w.dir).length, 0);
  }

  // 2) committed（旧元档）：冻结按实扣转正记入 money.spent，清 pending
  {
    const hub = makeHub();
    hub.addListing({ id: 'lst_a', itemName: '安神茶包', unitPrice: 18, stockLeft: 3 });
    const w = makeWorld(t, hub);
    Object.assign(w.world.state.money, { ownCash: 41, cash: 41, allowanceCash: 0, walletVersion: 2, spent: 0 });
    w.world.state.pendingAdPosts = [makeLegacyPending('legacy-commit-own', { hubUrl: hub.url })];
    hub.requests.set('legacy-commit-own', { status: 'committed', ad: legacyAd('ownCash') });
    w.world.store.save(w.world.state);
    await w.world.refreshTownMarket(w.world.stateGeneration);
    assert.equal(w.world.state.pendingAdPosts.length, 0);
    assert.equal(w.world.state.money.ownCash, 41, 'committed 历史冻结已结清不再退回');
    assert.equal(w.world.state.money.spent, 9, '历史冻结按实扣记入 money.spent');
    assert.equal(readWhaleLedger(w.dir).length, 0);
  }

  // 3) committed（服务端按新鲸档确认）：退回本地历史冻结 ownCash 并记独立鲸账，不吞不重扣
  {
    const hub = makeHub();
    hub.addListing({ id: 'lst_a', itemName: '安神茶包', unitPrice: 18, stockLeft: 3 });
    const dir = mkdtempSync(join(tmpdir(), 'life-legacy-whale-'));
    t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
    const w = makeWorld(t, hub, { dir });
    Object.assign(w.world.state.money, { ownCash: 45, cash: 45, allowanceCash: 0, walletVersion: 2, spent: 0 });
    w.world.bankInfo = { balance: 100, deposits: [], barometer: {} };
    w.world.state.pendingAdPosts = [makeLegacyPending('legacy-commit-whale', { hubUrl: hub.url, frozen: 5 })];
    const ad = legacyAd('whale');
    ad.whaleBalance = 94;
    hub.requests.set('legacy-commit-whale', { status: 'committed', ad });
    w.world.store.save(w.world.state);
    await w.world.refreshTownMarket(w.world.stateGeneration);
    assert.equal(w.world.state.pendingAdPosts.length, 0);
    assert.equal(w.world.state.money.ownCash, 50, '历史冻结 5 元必须退回 ownCash');
    assert.equal(w.world.state.money.spent, 0, '鲸档 committed 不得写元账');
    const wl = readWhaleLedger(dir);
    assert.equal(wl.length, 1);
    assert.equal(wl[0].source, 'street_ad_fee');
    assert.equal(wl[0].amount, 9);
    assert.equal(wl[0].balanceAfter, 94);
  }
});

test('问题 #5：独立「📢 街口招贴广场」子页 + 此刻入口横幅（只读零遥控、5/6 主导航不变）+ 面向鱼置顶【📢 街口招贴】', async (t) => {
  const hub = makeHub();
  hub.addListing({ id: 'lst_1', itemName: '孝感米酒', unitPrice: 18, stockLeft: 5, sellerPetId: 'pet_other', sellerName: '阿青' });
  hub.addListing({ id: 'lst_2', itemName: '桂花糕', unitPrice: 12, stockLeft: 4, sellerPetId: 'pet_other', sellerName: '小满' });
  hub.addListing({ id: 'lst_3', itemName: '兰州百合', unitPrice: 25, stockLeft: 2, sellerPetId: 'pet_third', sellerName: '远客' });
  hub.addListing({ id: 'lst_4', itemName: '第四张招贴', unitPrice: 9, stockLeft: 9, sellerPetId: 'pet_third', sellerName: '路人' });
  hub.shops = [{
    id: 'shp_1', name: '阿茶小店', status: 'open', ownerPetId: 'pet_other', shopType: 'drink', shopTypeName: '饮品小铺',
    items: [{ id: 'shi_1', itemName: '桂花茶', unitPrice: 22, stock: 3, quality: 'good', status: 'active', itemKind: 'drink' }],
  }];
  const future = new Date(T0 + 3 * 3_600_000).toISOString();
  const mkAd = (over) => ({
    id: over.id, adId: over.id, townId: over.townId || 'lanzhou-reedpond', scope: over.tier, tier: over.tier,
    targetKind: 'listing', targetId: over.targetId, sellerPetId: over.sellerPetId, sellerName: over.sellerName,
    itemName: over.itemName, quality: 'good', qualityLabel: '良品', slogan: over.slogan,
    sloganAttribution: '店主手写牌面', currency: 'whale', feePaid: 12, coveredStock: over.coveredStock ?? 5,
    coveredCap: adCoveredCap(over.coveredStock ?? 5), adCoveredSoldTotal: 0, initialListPrice: over.currentUnitPrice,
    refPrice: over.refPrice, currentUnitPrice: over.currentUnitPrice, currentStock: over.coveredStock ?? 5,
    markup: (over.currentUnitPrice - over.refPrice) / over.refPrice, markupPct: over.markupPct ?? 0,
    circuitBroken: false, remainingMs: 3 * 3_600_000, expiresAt: future, createdAt: new Date(T0).toISOString(),
    status: 'active',
  });
  hub.board.ads = [
    mkAd({ id: 'ad_board_1', tier: 'chalkboard', targetId: 'lst_1', sellerPetId: 'pet_me', sellerName: '测试鱼', itemName: '孝感米酒', slogan: '自家米酒酿好了', currentUnitPrice: 18, refPrice: 16, markupPct: 12.5 }),
    mkAd({ id: 'ad_local_1', tier: 'headline_local', targetId: 'lst_2', sellerPetId: 'pet_other', sellerName: '小满', itemName: '桂花糕', slogan: '桂花糕刚出笼', currentUnitPrice: 12, refPrice: 12, markupPct: 0 }),
    mkAd({ id: 'ad_global_1', tier: 'headline_global', townId: 'other-town', targetId: 'lst_3', sellerPetId: 'pet_third', sellerName: '远客', itemName: '兰州百合', slogan: '全服头牌百合甜', currentUnitPrice: 25, refPrice: 20, markupPct: 25 }),
    mkAd({ id: 'ad_extra_1', tier: 'chalkboard', targetId: 'lst_4', sellerPetId: 'pet_third', sellerName: '路人', itemName: '第四张招贴', slogan: '不该出现在速览里', currentUnitPrice: 9, refPrice: 9, markupPct: 0 }),
  ];
  const coupon = {
    id: 'cpn_shop_1', couponId: 'cpn_shop_1', townId: 'lanzhou-reedpond', targetKind: 'shop_item',
    stallOrShopId: 'shp_1', sourceAdId: 'ad_local_1', discountRate: 0.1, maxEligibleMarkup: 0.2,
    dateKey: '2026-12-18', grantedAt: new Date(T0).toISOString(), expiresAt: future,
  };
  hub.board.coupons = [coupon];

  const w = makeWorld(t, hub);
  // 拉看板并缓存（同时验证 ad_board 回执顶部置顶）
  const boardRes = await w.call('life_buy', { action: 'ad_board' });
  assert.ok(boardRes.text.startsWith('【📢 街口招贴】'), `ad_board 回执应顶部置顶速览：${boardRes.text.slice(0, 60)}`);
  assert.match(boardRes.text, /capabilities: streetAds=true couponRedeem=true/);
  // 试吃一次，验证面板今日试吃余次同步
  const tasteRes = await w.call('life_buy', { action: 'taste', stall_id: 'lst_1' });
  assert.match(tasteRes.text, /试吃/);
  assert.equal(w.world.state.adTasteLog.remaining, 1);

  // 面向鱼：life_status / life_buy(逛摊) / life_buy(shop 进店) 顶部置顶【📢 街口招贴】（最多 3 条，全服头牌 → 本城头牌 → 街口黑板）
  const expectTop = (text, label) => {
    assert.ok(text.startsWith('【📢 街口招贴】'), `${label} 应顶部置顶【📢 街口招贴】：${text.slice(0, 80)}`);
    const block = text.split('\n\n')[0];
    assert.match(block, /店主手写牌面/);
    assert.match(block, /全服头牌/);
    assert.match(block, /本城头牌/);
    assert.match(block, /街口黑板/);
    assert.match(block, /兰州百合 25鲸/);
    assert.match(block, /桂花糕 12鲸/);
    assert.match(block, /孝感米酒 18鲸/);
    assert.doesNotMatch(block, /不该出现在速览里/, '速览最多 3 条');
    assert.match(block, /可试吃、可领 9 折熟客条/, '非自家招贴应标明可试吃/领券');
    assert.match(block, /自家招贴不可自尝\/自领/, '自家招贴应标明不可自尝/自领');
    assert.match(block, /claim_coupon/);
    assert.match(block, /action:"ad_board"/);
    const idxGlobal = block.indexOf('全服头牌');
    const idxLocal = block.indexOf('本城头牌');
    const idxBoard = block.indexOf('街口黑板');
    assert.ok(idxGlobal >= 0 && idxGlobal < idxLocal && idxLocal < idxBoard, '速览优先级必须 全服头牌 → 本城头牌 → 街口黑板');
  };
  const statusRes = await w.call('life_status', {});
  expectTop(statusRes.text, 'life_status');
  const stallsRes = await w.call('life_buy', {});
  expectTop(stallsRes.text, 'life_buy(stalls)');
  const stallsActionRes = await w.call('life_buy', { action: 'stalls' });
  expectTop(stallsActionRes.text, 'life_buy(action=stalls)');
  const shopRes = await w.call('life_buy', { action: 'shop', source: 'shop', stall_id: 'shi_1', quantity: 1 });
  expectTop(shopRes.text, 'life_buy(shop)');
  assert.match(shopRes.text, /桂花茶/);

  // 无头 DOM 验收
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  try {
    const { doc } = makeDom();
    globalThis.document = doc;
    globalThis.window = { document: doc };
    const panelMod = await import(`../web/panel-3.13.0.js?ui29=${Date.now()}`);
    const panels = panelMod.default.panels;

    // 主导航保持不变（now/home/career/growth/mail/extensions 6 面板 + 5 旧别名）
    assert.deepEqual(w.world.webUi().panels.map((p) => p.id), ['now', 'home', 'career', 'growth', 'mail', 'extensions', 'schedule']);
    assert.ok(panels.wants && panels.relation && panels.market && panels.diary && panels.library);

    const snapNow = await w.world.panelInvoke('now', 'snapshot', []);
    assert.equal(snapNow.adBoard.ads.length, 4);
    assert.equal(snapNow.adBoard.couponCount, 1);
    assert.equal(snapNow.adBoard.tasteToday.remaining, 1);
    assert.equal(snapNow.adBoard.capabilities.adCurrency, 'whale');
    // 单 29 R1：真实宿主 WebUiPanelContext 只有 root/language/invoke/timeout 等，不提供 navigate/switchPanel 等跨面板 API。
    // 横幅不得依赖不存在的宿主导航：点击后在「此刻」页内就地展开只读街口招贴广场内容，再点收起。
    const nowRoot = doc.createElement('div');
    await panels.now.mount({ root: nowRoot, language: 'zh', invoke: async () => snapNow, timeout: () => 0 });
    assert.match(nowRoot.textContent, /📢 街口招贴/);
    assert.match(nowRoot.textContent, /全服头牌百合甜/);
    assert.match(nowRoot.textContent, /桂花糕刚出笼/);
    assert.match(nowRoot.textContent, /熟客条 1 张/);
    const bannerBtn = findOne(nowRoot, (n) => n.tagName === 'BUTTON' && n.attrs?.['data-ad-plaza-jump']);
    assert.ok(bannerBtn, '此刻首页应有街口招贴入口横幅');
    const inlinePlaza = findOne(nowRoot, (n) => n.attrs?.['data-ad-plaza-inline'] === '1');
    assert.ok(inlinePlaza, '此刻页应有内联展开的街口招贴广场只读容器');
    assert.equal(inlinePlaza.hidden, true, '未点击前内联广场默认收起');
    bannerBtn.click();
    assert.equal(inlinePlaza.hidden, false, '点击横幅应就地展开街口招贴广场，无需宿主导航 API');
    assert.equal(bannerBtn.attrs['aria-expanded'], 'true');
    for (const section of ['global', 'local', 'chalkboard', 'coupons', 'rules']) {
      const sec = findOne(inlinePlaza, (n) => n.attrs?.['data-ad-section'] === section);
      assert.ok(sec, `此刻内联广场缺少分区 ${section}`);
      assert.equal(findAll(sec, (n) => n.tagName === 'BUTTON').length, 0, `此刻内联分区 ${section} 不得有遥控按钮`);
    }
    assert.match(inlinePlaza.textContent, /全服头牌专区/);
    assert.match(inlinePlaza.textContent, /本城早晚市头牌专区/);
    assert.match(inlinePlaza.textContent, /街口黑板报专区/);
    assert.match(inlinePlaza.textContent, /店主手写牌面「全服头牌百合甜」/);
    assert.match(inlinePlaza.textContent, /我的熟客条与试吃余量卡/);
    assert.match(inlinePlaza.textContent, /今日试吃余次：1\/2 次/);
    assert.match(inlinePlaza.textContent, /可用 9 折熟客条：1 张/);
    assert.match(inlinePlaza.textContent, /适用小店 shp_1/);
    assert.match(inlinePlaza.textContent, /来源招贴：桂花糕「桂花糕刚出笼」/);
    assert.match(inlinePlaza.textContent, /广告位价目与规则卡/);
    assert.match(inlinePlaza.textContent, /实时席位余量 0\/2 席（当前在投 2 席）/);
    assert.match(inlinePlaza.textContent, /不提供任何替鱼投广/);
    bannerBtn.click();
    assert.equal(inlinePlaza.hidden, true, '再次点击横幅应收起页内广场');
    assert.equal(bannerBtn.attrs['aria-expanded'], 'false');
    bannerBtn.click();
    assert.equal(inlinePlaza.hidden, false, '第三次点击应稳定重新展开');
    assert.match(inlinePlaza.textContent, /全服头牌百合甜/);

    const snapCareer = await w.world.panelInvoke('career', 'snapshot', []);
    const careerRoot = doc.createElement('div');
    await panels.career.mount({ root: careerRoot, language: 'zh', initialSubTab: 'ad_plaza', invoke: async () => snapCareer, timeout: () => 0 });
    const adTab = findOne(careerRoot, (n) => n.attrs?.['data-sub-tab'] === 'ad_plaza');
    assert.ok(adTab, '生计页应有独立街口招贴广场子页胶囊');
    assert.match(adTab.textContent, /📢 街口招贴广场/);
    assert.equal(adTab.attrs['data-on'], '1');
    assert.equal(adTab.attrs['data-badge-count'], '5', '徽章计数 = 4 张招贴 + 1 张熟客条');
    for (const section of ['global', 'local', 'chalkboard', 'coupons', 'rules']) {
      const sec = findOne(careerRoot, (n) => n.attrs?.['data-ad-section'] === section);
      assert.ok(sec, `缺少分区 ${section}`);
      assert.equal(findAll(sec, (n) => n.tagName === 'BUTTON').length, 0, `分区 ${section} 内不得有遥控按钮`);
      if (section !== 'coupons' && section !== 'rules') assert.ok(sec.textContent.length > 10);
    }
    const globalSec = findOne(careerRoot, (n) => n.attrs?.['data-ad-section'] === 'global');
    assert.match(globalSec.textContent, /全服头牌专区/);
    assert.match(globalSec.textContent, /全服置顶/);
    assert.match(globalSec.textContent, /金色高亮/);
    assert.match(globalSec.textContent, /店主手写牌面「全服头牌百合甜」/);
    assert.match(globalSec.textContent, /现价 25鲸/);
    assert.match(globalSec.textContent, /参考价 20鲸/);
    assert.match(globalSec.textContent, /溢价 \+25%/);
    assert.match(globalSec.textContent, /剩余 3 小时/);
    assert.match(globalSec.textContent, /可到摊前试吃/);
    assert.match(globalSec.textContent, /9 折熟客条：可领/);
    const globalCard = findOne(globalSec, (n) => n.attrs?.['data-ad-card'] === '1');
    assert.ok(globalCard && globalCard.className.includes('gold'), '全服头牌卡片应有金色高亮类');
    const localSec = findOne(careerRoot, (n) => n.attrs?.['data-ad-section'] === 'local');
    assert.match(localSec.textContent, /本城早晚市头牌专区/);
    assert.match(localSec.textContent, /桂花糕刚出笼/);
    const boardSec = findOne(careerRoot, (n) => n.attrs?.['data-ad-section'] === 'chalkboard');
    assert.match(boardSec.textContent, /街口黑板报专区/);
    assert.match(boardSec.textContent, /自家米酒酿好了/);
    assert.match(boardSec.textContent, /自家招贴不可自尝/);
    const cpSec = findOne(careerRoot, (n) => n.attrs?.['data-ad-section'] === 'coupons');
    assert.match(cpSec.textContent, /我的熟客条与试吃余量卡/);
    assert.match(cpSec.textContent, /今日试吃余次：1\/2 次/);
    assert.match(cpSec.textContent, /可用 9 折熟客条：1 张/);
    assert.match(cpSec.textContent, /适用小店 shp_1/);
    assert.match(cpSec.textContent, /到期倒计时 3 小时/);
    assert.match(cpSec.textContent, /来源招贴：桂花糕「桂花糕刚出笼」/);
    const rulesSec = findOne(careerRoot, (n) => n.attrs?.['data-ad-section'] === 'rules');
    assert.match(rulesSec.textContent, /广告位价目与规则卡/);
    assert.match(rulesSec.textContent, /三档统一鲸联券/);
    assert.match(rulesSec.textContent, /街口黑板报（24h）：5–18 鲸/);
    assert.match(rulesSec.textContent, /本城早晚市头牌（6h）：12–48 鲸/);
    assert.match(rulesSec.textContent, /全服早晚市头牌（6h）：15–60 鲸/);
    assert.match(rulesSec.textContent, /实时席位余量 0\/2 席（当前在投 2 席）/);
    assert.match(rulesSec.textContent, /实时席位余量 4\/5 席（当前在投 1 席）/);
    assert.match(rulesSec.textContent, /实时席位余量 9\/10 席（当前在投 1 席）/);
    assert.match(rulesSec.textContent, /不扣自有资金/);
    assert.match(rulesSec.textContent, /不提供任何替鱼投广/);
    // 全页不得出现替鱼投广/试吃/领券按钮
    const forbiddenButtons = findAll(careerRoot, (n) => n.tagName === 'BUTTON'
      && /投放招贴|投招贴|去试吃|领熟客条|领取熟客条|一键领券/.test(n.textContent));
    assert.equal(forbiddenButtons.length, 0, '面板不得新增替鱼投广/试吃/领券遥控按钮');
    const panelSrc = readFileSync(new URL('../web/panel-3.13.0.js', import.meta.url), 'utf8');
    assert.equal(/cortico:navigate|navigateToAdPlaza|ctx\.navigate|switchPanel|navigateToPanel|openPanel/.test(panelSrc), false, '面板不得依赖宿主不存在的跨面板导航 API');
    assert.equal(/invoke\(['"](adPost|adTaste|adClaimCoupon|taste|claim_coupon)/.test(panelSrc), false);
    assert.equal(/action:\s*['"]ad_post['"]/.test(panelSrc), false);
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }

  // Token 硬红线：零新增顶层工具、describe.json 与 world.tools() 对齐、toolsPayload 不超既有门限
  const tools = w.world.tools();
  assert.equal(tools.length, 23);
  assert.equal(tools.some((x) => x.name === 'life_ad_board' || x.name === 'life_ad_post' || x.name === 'life_ad_plaza'), false);
  const worldAll = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, allowModelManageMedia: true, hubUrl: hub.url },
    dataDir: w.dir,
    botName: '测试鱼',
  });
  const allTools = worldAll.tools();
  assert.equal(allTools.length, 26);
  const allDescribeTools = DESCRIBE_TOOLS_DLC3_OFF;
  assert.equal(allDescribeTools.length, allTools.length);
  for (let i = 0; i < allTools.length; i++) {
    assert.equal(allDescribeTools[i].name, allTools[i].name);
    assert.equal(allDescribeTools[i].description, allTools[i].description);
    assert.deepEqual(allDescribeTools[i].parameters, allTools[i].parameters);
    assert.deepEqual(allDescribeTools[i].tags, [...allTools[i].tags]);
  }
  const payload = JSON.stringify(tools.map((x) => ({ name: x.name, description: x.description, parameters: x.parameters })));
  assert.ok(payload.length <= 20_000, `toolsPayload 字符数超标：${payload.length}`);
  const payloadAll = JSON.stringify(allTools.map((x) => ({ name: x.name, description: x.description, parameters: x.parameters })));
  assert.ok(payloadAll.length > 0);
  const envMd = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8');
  assert.ok(envMd.includes('街口招贴、试吃与熟客条只是店主手写牌面的吆喝，按需逛买参与，千万别为促销冲动消费。'));
  assert.doesNotMatch(envMd, /adId|couponId|ad_board|ad_post|life_buy\(action/);
});
