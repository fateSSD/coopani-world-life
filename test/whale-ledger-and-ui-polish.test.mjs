import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  appendWhaleLedger, readWhaleLedger, summarizeWhaleLedger, normWhaleLedgerRecord,
  appendLedgerV2, readLedgerV2,
} from '../src/ledger.ts';
import { normWhale, enqueuePendingWhaleLedger } from '../src/whale.ts';
import { toCents, hubTradeListing, hubVisitFishShop, writeHubAuthAtomic } from '../src/hub-client.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { applyDlcLease } from '../src/estate-farming.ts';
import { applyBuyAnimal } from '../src/ranch.ts';

function makeHost() {
  const pushed = [];
  return {
    pushed,
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => { pushed.push(e); return e; },
    store: {},
    drainPendingEvents: async () => [],
    broadcastState: () => {},
  };
}

const silentHost = makeHost();

async function withMockHub(fn, handler) {
  const server = createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  try { await fn(url); } finally { await new Promise((r) => server.close(r)); }
}

function jsonReply(res, body) {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ ok: true, data: body }));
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
    removeAttribute(k) { delete this.attrs[k]; }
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
          const t = new Node('#text');
          t._text = String(n);
          this.children.unshift(t);
        } else {
          n.parentNode = this;
          this.children.unshift(n);
        }
      }
    }
    addEventListener(ev, fn) { (this.listeners[ev] ??= []).push(fn); }
    click() {
      if (this.disabled) return;
      for (const fn of this.listeners.click || []) fn({ target: this, currentTarget: this });
    }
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
  return { doc, Node };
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

function isVisible(node) {
  let cur = node;
  while (cur) {
    if (cur.hidden) return false;
    cur = cur.parentNode;
  }
  return true;
}

function writeTestHubAuth(dir, now, hubUrl = 'https://hub.example.test') {
  writeHubAuthAtomic(dir, {
    schema: 1,
    hubUrl,
    petId: 'pet_me',
    token: 'tok_me',
    legacyUid: null,
    displayName: '克罗艾',
    updatedAt: now.toISOString(),
  });
}

function jsonResp(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function baseBankInfo(balance = 200) {
  return {
    balance,
    todayBuyUsed: 0,
    todayBuyLimit: 100,
    todaySellUsed: 0,
    todaySellLimit: 100,
    deposits: [],
    barometer: {
      exchangeRate: 1,
      buyFeeRate: 0,
      marketTaxRate: 0.05,
      sellFeeRate: 0.02,
      depositRates: { d7: 0.01, d30: 0.03 },
      cpiIndex: 100,
      cpiDeltaPct: 0,
      marketTemp: '平稳',
      yesterdayGmv: 100,
      yesterdayCount: 5,
      circulatingSupply: 1000,
      centralTreasury: 500,
      buybackRatePct: 60,
      townTreasury: 200,
      townName: '兰州芦花塘',
    },
  };
}

test('判据1 鲸联券独立账本四态可辨、与元账隔离、原生 0 余额保留', () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-whale-ledger-'));
  try {
    const base = { ts: '2026-12-15T00:00:00.000Z', kind: 'expense', amount: 8, source: 'stall_buy', note: '货款3+快递5' };
    assert.equal(appendWhaleLedger(dir, { ...base, id: '' }), 'invalid');
    assert.equal(appendWhaleLedger(dir, { ...base, id: 'x', ts: '' }), 'invalid');
    assert.equal(appendWhaleLedger(dir, { ...base, id: 'x', amount: 0 }), 'invalid');
    assert.equal(appendWhaleLedger(dir, { ...base, id: 'x', amount: -1 }), 'invalid');
    assert.equal(appendWhaleLedger(dir, { ...base, id: 'x', amount: '8' }), 'invalid');
    assert.equal(appendWhaleLedger(dir, { ...base, id: 'whale-1' }), 'appended');
    assert.equal(appendWhaleLedger(dir, { ...base, id: 'whale-1' }), 'duplicate');
    assert.equal(appendWhaleLedger(dir, {
      ...base, id: 'whale-2', balanceAfter: 0, itemSubtotal: 3, shippingFee: 5,
    }), 'appended');
    const rec = readWhaleLedger(dir).find((r) => r.id === 'whale-2');
    assert.ok(rec);
    assert.equal(rec.balanceAfter, 0, '真数字 0 必须保留');
    assert.equal(Object.prototype.hasOwnProperty.call(rec, 'shippingFee'), true);
    assert.equal(normWhaleLedgerRecord({ ...base, id: 'z', balanceAfter: '' }).balanceAfter, undefined);
    assert.equal(normWhaleLedgerRecord({ ...base, id: 'z', balanceAfter: false }).balanceAfter, undefined);
    assert.equal(normWhaleLedgerRecord({ ...base, id: 'z', balanceAfter: NaN }).balanceAfter, undefined);
    const aFile = join(dir, 'afile');
    writeFileSync(aFile, 'x');
    assert.equal(appendWhaleLedger(aFile, { ...base, id: 'whale-3' }), 'io_error');
    assert.equal(readLedgerV2(dir).length, 0);
    assert.equal(appendLedgerV2(dir, { ...base, id: 'rmb-1', payee: 'x' }), true);
    assert.equal(readLedgerV2(dir).length, 1);
    assert.equal(readWhaleLedger(dir).some((r) => r.id === 'rmb-1'), false);
    const sum = summarizeWhaleLedger(readWhaleLedger(dir), { range: 'all', nowMs: Date.now() });
    assert.equal(sum.count, 2);
    assert.equal(sum.totalExpense, 16);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据3 normWhale 无界恢复 101 条 pendingLedger（零截断、按 id 去重保序）', () => {
  const entries = Array.from({ length: 101 }, (_, i) => ({
    id: `w-${i}`, ts: '2026-12-15T00:00:00.000Z', kind: 'income', amount: 1, source: 'stall_sell',
  }));
  const raw = { pendingLedger: [...entries, { ...entries[0] }, { id: 'bad', amount: 0 }, null] };
  const w = normWhale(raw);
  assert.equal(w.pendingLedger.length, 101, '101 条必须完整保留，禁止 slice(-100)');
  assert.equal(w.pendingLedger[0].id, 'w-0');
  assert.equal(w.pendingLedger[100].id, 'w-100');
  assert.equal(new Set(w.pendingLedger.map((r) => r.id)).size, 101);
});

test('判据2 前置最小单位校验 toCents 拒绝亚分层与非原生数字', () => {
  assert.equal(toCents(3), 300);
  assert.equal(toCents(8.01), 801);
  assert.equal(toCents(0), 0);
  assert.equal(toCents(''), null);
  assert.equal(toCents(false), null);
  assert.equal(toCents(null), null);
  assert.equal(toCents(undefined), null);
  assert.equal(toCents(NaN), null);
  assert.equal(toCents(3.001), null);
});

test('判据2 hubTradeListing / hubVisitFishShop 异常回执一律 ORDER_MISMATCH + uncertain', async () => {
  let trade = null;
  let visit = null;
  await withMockHub(async (url) => {
    const goodTrade = {
      id: 'ord_1', listingId: 'lst_1', qty: 1, payCurrency: 'whale',
      itemSubtotal: 3, shippingFee: 5, buyerTotal: 8, buyerWhaleBalance: 279.2,
      effectsSnapshot: {},
    };
    trade = goodTrade;
    let r = await hubTradeListing(url, 'tok', 'lst_1', { currency: 'whale', qty: 1, idempotencyKey: 'k' });
    assert.equal(r.ok, true);
    for (const patch of [
      { id: '   ' },
      { shippingFee: -1, buyerTotal: 2 },
      { buyerTotal: 8.01 },
      { buyerWhaleBalance: '' },
      { buyerWhaleBalance: false },
      { buyerWhaleBalance: NaN },
    ]) {
      trade = { ...goodTrade, ...patch };
      r = await hubTradeListing(url, 'tok', 'lst_1', { currency: 'whale', qty: 1, idempotencyKey: 'k' });
      assert.equal(r.ok, false);
      assert.equal(r.uncertain, true);
      assert.equal(r.errorCode, 'ORDER_MISMATCH');
    }

    const goodVisit = {
      shopId: 'shp_1', itemId: 'it_1', qty: 1, orderId: 'ord_2', totalWhale: 8, buyerWhaleBalance: 271.2,
    };
    visit = goodVisit;
    r = await hubVisitFishShop(url, 'tok', 'shp_1', { itemId: 'it_1', qty: 1, idempotencyKey: 'k' });
    assert.equal(r.ok, true);
    for (const patch of [
      { orderId: ' ' },
      { totalWhale: 0 },
      { buyerWhaleBalance: '' },
      { buyerWhaleBalance: NaN },
    ]) {
      visit = { ...goodVisit, ...patch };
      r = await hubVisitFishShop(url, 'tok', 'shp_1', { itemId: 'it_1', qty: 1, idempotencyKey: 'k' });
      assert.equal(r.ok, false);
      assert.equal(r.errorCode, 'ORDER_MISMATCH');
      assert.equal(r.uncertain, true);
    }
  }, (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname.endsWith('/trade')) return jsonReply(res, trade);
    if (u.pathname.endsWith('/visit')) return jsonReply(res, visit);
    res.writeHead(404); res.end('{}');
  });
});

test('R1 回归 flushPendingWhaleLedger 中途 io_error 保留当前及后续全部未刷条目（5 条第 2 条失败→保留 4 条）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-whale-r1-'));
  let world;
  try {
    const now = new Date('2026-12-15T09:00:00+08:00');
    world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', hubUrl: '' },
      dataDir: dir, botName: 'test', now: () => now,
    });
    await world.start(makeHost());

    const whale = (world.state.whale ??= {});
    whale.pendingLedger = [];
    for (let i = 0; i < 5; i++) {
      enqueuePendingWhaleLedger(whale, {
        id: `mid-io-${i}`, ts: now.toISOString(), kind: 'income', amount: i + 1, source: 'stall_sell',
      });
    }
    assert.equal(whale.pendingLedger.length, 5);

    // 第 1 条正常写通，第 2 条命中不可写路径触发 io_error。
    const badPath = join(dir, 'blocker-file');
    writeFileSync(badPath, 'block');
    let reads = 0;
    Object.defineProperty(world.opts, 'dataDir', {
      configurable: true,
      get() {
        reads += 1;
        return reads === 1 ? dir : badPath;
      },
    });
    try {
      world.flushPendingWhaleLedger(100);
    } finally {
      Object.defineProperty(world.opts, 'dataDir', {
        configurable: true, writable: true, enumerable: true, value: dir,
      });
    }

    assert.equal(readWhaleLedger(dir).length, 1, '第 1 条已落盘');
    assert.equal(whale.pendingLedger.length, 4, '第 2-5 条必须全部保留，严禁静默蒸发同批后续条目');
    assert.deepEqual(whale.pendingLedger.map((r) => r.id), ['mid-io-1', 'mid-io-2', 'mid-io-3', 'mid-io-4']);

    // 故障恢复后再次刷盘：剩余 4 条全量落盘，队列归零且无重复。
    world.flushPendingWhaleLedger(100);
    assert.equal((whale.pendingLedger || []).length, 0, '恢复后队列应归零');
    const all = readWhaleLedger(dir);
    assert.equal(all.length, 5, '最终精确落盘 5 条');
    assert.deepEqual(all.map((r) => r.id), ['mid-io-0', 'mid-io-1', 'mid-io-2', 'mid-io-3', 'mid-io-4']);
  } finally {
    if (world) await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据3 101 笔队列无界保存与分批刷盘（100 + 1）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-whale-101-'));
  let world;
  try {
    const now = new Date('2026-12-15T09:00:00+08:00');
    world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', hubUrl: '' },
      dataDir: dir, botName: 'test', now: () => now,
    });
    await world.start(makeHost());

    const whale = (world.state.whale ??= {});
    whale.pendingLedger = [];
    for (let i = 0; i < 101; i++) {
      enqueuePendingWhaleLedger(whale, {
        id: `pending-${i}`, ts: now.toISOString(), kind: 'income', amount: 1, source: 'stall_sell',
      });
    }
    world.store.save(world.state);
    const reloaded = normWhale(JSON.parse(JSON.stringify(world.state)).whale);
    assert.equal(reloaded.pendingLedger.length, 101, '重启读盘 101 条零截断');
    world.flushPendingWhaleLedger(100);
    assert.equal(whale.pendingLedger.length, 1, '第一批 100 条');
    world.flushPendingWhaleLedger(100);
    assert.equal((whale.pendingLedger || []).length, 0, '第二批清空');
    const records = readWhaleLedger(dir);
    assert.equal(records.length, 101);
    assert.equal(new Set(records.map((r) => r.id)).size, 101);
  } finally {
    if (world) await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R2 收件箱 E2E：shop.order_created 仅 netAmount 生效、invalid 不 ACK/不越游标/不推重复通知、gig_royalty 受阻不重推', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-inbox-shop-'));
  const now = new Date('2026-12-15T11:00:00+08:00');
  const origFetch = globalThis.fetch;
  let inboxEvents = [];
  let inboxNextAfterId = 0;
  const acked = [];
  let world;

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/v1/core/pets/me')) return jsonResp({ petId: 'pet_me', displayName: '克罗艾', townId: 'lanzhou-reedpond' });
    if (u.includes('/v1/towns/')) return jsonResp({ id: 'lanzhou-reedpond', name: '兰州芦花塘', streets: [], buffs: {}, metaVersion: 1 });
    if (u.includes('/v1/whale-bank/info')) return jsonResp(baseBankInfo(200));
    if (u.includes('/v1/market/listings')) return jsonResp({ listings: [] });
    if (u.includes('/v1/market/errands')) return jsonResp({ errands: [] });
    if (u.includes('/v1/market/orders')) return jsonResp({ orders: [] });
    if (u.includes('/v1/social/conversations')) return jsonResp({ conversations: [] });
    if (u.includes('/v1/inbox/sync')) return jsonResp({ events: inboxEvents, nextAfterId: inboxNextAfterId });
    if (u.includes('/v1/inbox/ack')) {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (Array.isArray(body.eventIds)) acked.push(...body.eventIds);
      return jsonResp({ ok: true });
    }
    return jsonResp({ ok: true });
  };

  try {
    writeTestHubAuth(dir, now);
    const host = makeHost();
    world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: 'https://hub.example.test', weatherMode: 'builtin' },
      dataDir: dir, botName: 'Chloe', now: () => now,
    });
    await world.start(host);
    await new Promise((r) => setTimeout(r, 20));
    acked.length = 0;

    // 1. shop.order_created 仅含 netAmount（不含 totalWhale / sellerGainWhale）
    inboxEvents = [{
      id: 10, eventType: 'shop.order_created', refId: 'shpo_10', createdAt: now.toISOString(),
      payload: { buyerName: '青鱼客', itemName: '手工茶饼', qty: 1, netAmount: 13.5, shopName: '青鱼茶坊', orderId: 'ord_net_10' },
    }];
    inboxNextAfterId = 10;
    await world.refreshTownMarket(world.stateGeneration);
    assert.deepEqual(acked, [10]);
    assert.equal(world.hubInboxCursor, 10);
    let recs = readWhaleLedger(dir);
    assert.equal(recs.length, 1);
    assert.equal(recs[0].id, 'whale-inbox-10');
    assert.equal(recs[0].amount, 13.5);
    assert.equal(recs[0].source, 'shop_sell');
    assert.equal(host.pushed.filter((p) => p.type === 'life.market').length, 1);

    // 2. shop.order_created 缺有效金额（invalid）：不 ACK、不越游标、不推送重复通知
    acked.length = 0;
    inboxEvents = [{
      id: 11, eventType: 'shop.order_created', refId: 'shpo_11', createdAt: now.toISOString(),
      payload: { buyerName: '小橘鱼', itemName: '桂花糕', qty: 1, shopName: '青鱼茶坊', orderId: 'ord_bad_11' },
    }];
    inboxNextAfterId = 11;
    await world.refreshTownMarket(world.stateGeneration);
    assert.deepEqual(acked, [], 'invalid 事件绝不可 ACK');
    assert.equal(world.hubInboxCursor, 10, 'invalid 事件绝不可推进游标');
    assert.equal(host.pushed.filter((p) => p.type === 'life.market').length, 1, '受阻的 shop.order_created 不应推送通知');
    assert.equal(readWhaleLedger(dir).length, 1);

    // 3. 修正金额后重投：精确入账 1 次、ACK、推通知 1 次；再重投不重记
    inboxEvents = [{
      id: 11, eventType: 'shop.order_created', refId: 'shpo_11', createdAt: now.toISOString(),
      payload: { buyerName: '小橘鱼', itemName: '桂花糕', qty: 1, netAmount: 9, shopName: '青鱼茶坊', orderId: 'ord_bad_11' },
    }];
    await world.refreshTownMarket(world.stateGeneration);
    assert.deepEqual(acked, [11]);
    assert.equal(world.hubInboxCursor, 11);
    recs = readWhaleLedger(dir);
    assert.equal(recs.length, 2);
    assert.equal(recs.find((r) => r.id === 'whale-inbox-11')?.amount, 9);
    assert.equal(host.pushed.filter((p) => p.type === 'life.market').length, 2);

    // 再投一次同一事件：账本依然精确 1 条（duplicate）
    await world.refreshTownMarket(world.stateGeneration);
    assert.equal(readWhaleLedger(dir).filter((r) => r.id === 'whale-inbox-11').length, 1);

    // 4. shop.gig_royalty 受阻时不推通知、不 ACK、不越游标；修正后入账并推 1 次
    acked.length = 0;
    const pushedBeforeRoyalty = host.pushed.filter((p) => p.type === 'life.market').length;
    inboxEvents = [{
      id: 12, eventType: 'shop.gig_royalty', refId: 'gig_r_12', createdAt: now.toISOString(),
      payload: { shopName: '河岸 Live House', buyerName: '乐迷鱼', itemName: '爵士夜票', royaltyWhale: 0 },
    }];
    inboxNextAfterId = 12;
    await world.refreshTownMarket(world.stateGeneration);
    assert.deepEqual(acked, []);
    assert.equal(world.hubInboxCursor, 11);
    assert.equal(host.pushed.filter((p) => p.type === 'life.market').length, pushedBeforeRoyalty, '受阻的 shop.gig_royalty 不应推通知');

    inboxEvents = [{
      id: 12, eventType: 'shop.gig_royalty', refId: 'gig_r_12', createdAt: now.toISOString(),
      payload: { shopName: '河岸 Live House', buyerName: '乐迷鱼', itemName: '爵士夜票', royaltyWhale: 4.5 },
    }];
    await world.refreshTownMarket(world.stateGeneration);
    assert.deepEqual(acked, [12]);
    assert.equal(world.hubInboxCursor, 12);
    assert.equal(readWhaleLedger(dir).find((r) => r.id === 'whale-inbox-12')?.amount, 4.5);
    assert.equal(host.pushed.filter((p) => p.type === 'life.market').length, pushedBeforeRoyalty + 1);
  } finally {
    globalThis.fetch = origFetch;
    if (world) await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R2 收件箱 E2E：market 双故障（两笔同时受阻）不推 received/不扣库存/不 ACK，恢复后精确重投 1 次；前缀截断验证', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-inbox-mkt-'));
  const now = new Date('2026-12-15T11:30:00+08:00');
  const origFetch = globalThis.fetch;
  let inboxEvents = [];
  let inboxNextAfterId = 0;
  const acked = [];
  let world;

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/v1/core/pets/me')) return jsonResp({ petId: 'pet_me', displayName: '克罗艾', townId: 'lanzhou-reedpond' });
    if (u.includes('/v1/towns/')) return jsonResp({ id: 'lanzhou-reedpond', name: '兰州芦花塘', streets: [], buffs: {}, metaVersion: 1 });
    if (u.includes('/v1/whale-bank/info')) return jsonResp(baseBankInfo(200));
    if (u.includes('/v1/market/listings')) return jsonResp({ listings: [] });
    if (u.includes('/v1/market/errands')) return jsonResp({ errands: [] });
    if (u.includes('/v1/market/orders')) return jsonResp({ orders: [] });
    if (u.includes('/v1/social/conversations')) return jsonResp({ conversations: [] });
    if (u.includes('/v1/inbox/sync')) return jsonResp({ events: inboxEvents, nextAfterId: inboxNextAfterId });
    if (u.includes('/v1/inbox/ack')) {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (Array.isArray(body.eventIds)) acked.push(...body.eventIds);
      return jsonResp({ ok: true });
    }
    return jsonResp({ ok: true });
  };

  try {
    writeTestHubAuth(dir, now);
    const host = makeHost();
    world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: 'https://hub.example.test', weatherMode: 'builtin' },
      dataDir: dir, botName: 'Chloe', now: () => now,
    });
    await world.start(host);
    await new Promise((r) => setTimeout(r, 20));
    acked.length = 0;
    host.pushed.length = 0;
    world.state.stallRecords.push({
      id: 'lst_m1', item: '芦花蜜柚茶', price: 7, stock: 5, payCurrency: 'whale',
      category: 'drink', createdAt: now.toISOString(),
    });

    // 场景 A：两笔 market.order_created 同时遭遇 io_error + store.save 失败双故障
    inboxEvents = [
      {
        id: 21, eventType: 'market.order_created', refId: 'ord_m21', createdAt: now.toISOString(),
        payload: { listingId: 'lst_m1', orderId: 'ord_m21', itemName: '芦花蜜柚茶', buyerName: '甲鱼', qty: 1, payCurrency: 'whale', netAmount: 6.65, taxAmount: 0.35, centralTax: 0.21, townTax: 0.14 },
      },
      {
        id: 22, eventType: 'market.order_created', refId: 'ord_m22', createdAt: now.toISOString(),
        payload: { listingId: 'lst_m1', orderId: 'ord_m22', itemName: '芦花蜜柚茶', buyerName: '乙鱼', qty: 1, payCurrency: 'whale', netAmount: 6.65, taxAmount: 0.35, centralTax: 0.21, townTax: 0.14 },
      },
    ];
    inboxNextAfterId = 22;

    const badPath = join(dir, 'block-mkt');
    writeFileSync(badPath, 'block');
    const origSave = world.store.save.bind(world.store);
    world.opts.dataDir = badPath;
    world.store.save = () => { throw new Error('ENOSPC'); };
    try {
      await world.refreshTownMarket(world.stateGeneration);
    } finally {
      world.opts.dataDir = dir;
      world.store.save = origSave;
    }

    assert.deepEqual(acked, [], '双故障下严禁 ACK');
    assert.equal(world.hubInboxCursor, 0, '双故障下严禁推进 hubInboxCursor');
    assert.equal(world.state.whale?.received ?? 0, 0, '双故障下严禁推进 ledger.received');
    assert.equal(world.state.stallRecords[0].stock, 5, '双故障下严禁提前扣减库存');
    assert.equal((world.state.whale?.receipts ?? []).length, 0, '双故障下严禁推进回执队列');
    assert.equal(host.pushed.filter((p) => String(p.text || '').includes('鱼市街成交')).length, 0, '双故障下不推送成交回执');

    // 恢复磁盘后重投：精确各入账 1 次、扣库存 2 份、推进 received=22、ACK 两笔
    await world.refreshTownMarket(world.stateGeneration);
    assert.deepEqual(acked, [21, 22]);
    assert.equal(world.hubInboxCursor, 22);
    assert.equal(world.state.whale.received, 22);
    assert.equal(world.state.stallRecords[0].stock, 3);
    let recs = readWhaleLedger(dir);
    assert.equal(recs.filter((r) => r.id === 'whale-inbox-21').length, 1);
    assert.equal(recs.filter((r) => r.id === 'whale-inbox-22').length, 1);
    const receiptPushes = host.pushed.filter((p) => String(p.text || '').includes('鱼市街成交')).length;
    assert.equal(receiptPushes + (world.state.whale.receipts?.length ?? 0), 1, '两笔同城合并为 1 条批量回执');

    // 故障恢复后再重投同一批：绝不重复入账、绝不重复扣库存、绝不重复回执
    await world.refreshTownMarket(world.stateGeneration);
    assert.equal(world.state.stallRecords[0].stock, 3);
    assert.equal(readWhaleLedger(dir).length, 2);
    assert.equal(
      host.pushed.filter((p) => String(p.text || '').includes('鱼市街成交')).length + (world.state.whale.receipts?.length ?? 0),
      1,
      '重投后绝不产生重复回执',
    );

    // 场景 B：严格连续前缀截断 [30(valid), 31(invalid buyback), 32(valid)]
    acked.length = 0;
    inboxEvents = [
      {
        id: 30, eventType: 'market.order_created', refId: 'ord_m30', createdAt: now.toISOString(),
        payload: { listingId: 'lst_m1', orderId: 'ord_m30', itemName: '芦花蜜柚茶', buyerName: '丙鱼', qty: 1, payCurrency: 'whale', netAmount: 6.65, taxAmount: 0.35, centralTax: 0.21, townTax: 0.14 },
      },
      {
        id: 31, eventType: 'market.buyback_settled', refId: 'bb_31', createdAt: now.toISOString(),
        payload: { listingId: 'lst_m1', itemName: '芦花蜜柚茶', qty: 1, buybackAmount: 0 },
      },
      {
        id: 32, eventType: 'market.order_created', refId: 'ord_m32', createdAt: now.toISOString(),
        payload: { listingId: 'lst_m1', orderId: 'ord_m32', itemName: '芦花蜜柚茶', buyerName: '丁鱼', qty: 1, payCurrency: 'whale', netAmount: 6.65, taxAmount: 0.35, centralTax: 0.21, townTax: 0.14 },
      },
    ];
    inboxNextAfterId = 32;
    await world.refreshTownMarket(world.stateGeneration);
    assert.deepEqual(acked, [30], '仅严格早于最小受阻 market 事件的前缀 30 可 ACK');
    assert.equal(world.state.whale.received, 30, 'received 仅推进到 30，不越过受阻的 31');
    assert.ok(world.hubInboxCursor <= 30, 'hubInboxCursor 不越过 30');
    assert.equal(world.state.stallRecords[0].stock, 2, '只扣了 30 的 1 份，31/32 未提前扣');

    // 修正 31 后重投 [31, 32]：两者都落账并推进 received=32
    acked.length = 0;
    inboxEvents = [
      {
        id: 31, eventType: 'market.buyback_settled', refId: 'bb_31', createdAt: now.toISOString(),
        payload: { listingId: 'lst_m1', itemName: '芦花蜜柚茶', qty: 1, buybackAmount: 5.5 },
      },
      {
        id: 32, eventType: 'market.order_created', refId: 'ord_m32', createdAt: now.toISOString(),
        payload: { listingId: 'lst_m1', orderId: 'ord_m32', itemName: '芦花蜜柚茶', buyerName: '丁鱼', qty: 1, payCurrency: 'whale', netAmount: 6.65, taxAmount: 0.35, centralTax: 0.21, townTax: 0.14 },
      },
    ];
    await world.refreshTownMarket(world.stateGeneration);
    assert.deepEqual(acked, [31, 32]);
    assert.equal(world.state.whale.received, 32);
    assert.equal(world.hubInboxCursor, 32);
    recs = readWhaleLedger(dir);
    assert.equal(recs.find((r) => r.id === 'whale-inbox-30')?.amount, 6.65);
    assert.equal(recs.find((r) => r.id === 'whale-inbox-31')?.amount, 5.5);
    assert.equal(recs.find((r) => r.id === 'whale-inbox-32')?.amount, 6.65);
  } finally {
    globalThis.fetch = origFetch;
    if (world) await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R4 + 判据1 工具 E2E：四类鲸账入口、枚举统一、shop_license、存单重复支取去重、life_finance(whale)、life_whale_bank_info', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-whale-r4-'));
  const now = new Date('2026-12-15T12:00:00+08:00');
  const origFetch = globalThis.fetch;
  let world;

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    const method = init?.method || 'GET';
    if (u.includes('/v1/core/pets/me')) return jsonResp({ petId: 'pet_me', displayName: '克罗艾', townId: 'lanzhou-reedpond' });
    if (u.includes('/v1/towns/')) return jsonResp({ id: 'lanzhou-reedpond', name: '兰州芦花塘', streets: [], buffs: {}, metaVersion: 1 });
    if (u.includes('/v1/whale-bank/info')) return jsonResp(baseBankInfo(260));
    if (u.includes('/v1/whale-bank/deposits') && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (body.action === 'open') {
        return jsonResp({
          deposit: { id: 'dep_001', principal: body.amount, maturesAt: '2026-12-22T12:00:00+08:00', expectedInterest: 3, status: 'active' },
          balance: 160,
        });
      }
      return jsonResp({ totalReturned: 103, early: false, balance: 263 });
    }
    if (u.endsWith('/v1/shops') && method === 'POST') {
      return jsonResp({
        id: 'shp_live_1', name: '芦花爵士屋', shopType: 'live_house', shopTypeName: 'Live House',
        sizeTier: 'small', status: 'open', starRating: 1, licensePaid: 30,
      });
    }
    if (u.includes('/v1/shops/shp_live_1/gigs') && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}'));
      return jsonResp({
        id: 'gig_101', shopId: 'shp_live_1', shopName: '芦花爵士屋', shopType: 'live_house', shopTypeName: 'Live House',
        ownerPetId: 'pet_me', ownerName: '克罗艾', townId: 'lanzhou-reedpond',
        mode: body.mode, genre: body.genre || 'jazz', theme: body.theme,
        minMusicLevel: body.minMusicLevel || 1, feeWhale: body.feeWhale || 0,
        revShareBps: body.revShareBps || 1500, ticketPrice: body.ticketPrice || 12,
        seatCount: body.seatCount || 10, remainingSeats: 10, status: 'recruiting',
      });
    }
    if (u.includes('/v1/shops/gigs/gig_101/cancel') && method === 'POST') {
      return jsonResp({ id: 'gig_101', status: 'cancelled', refundedWhale: 25 });
    }
    if (u.includes('/v1/shops/gigs/gig_202/accept') && method === 'POST') {
      return jsonResp({
        id: 'gig_202', shopId: 'shp_other', shopName: '东岸音乐屋', shopType: 'live_house', shopTypeName: 'Live House',
        ownerPetId: 'pet_other', ownerName: '街坊鱼', townId: 'lanzhou-reedpond',
        mode: 'recruit', genre: 'folk', theme: '冬夜民谣', minMusicLevel: 0,
        feeWhale: 18, feeReceivedWhale: 18, performerWhaleBalance: 278,
        revShareBps: 1000, ticketPrice: 10, seatCount: 8, remainingSeats: 8,
        ticketName: '冬夜民谣门票', quality: 'good', status: 'scheduled',
      });
    }
    if (u.includes('/v1/shops/shp_live_1/npc-settle') && method === 'POST') {
      return jsonResp({
        shopId: 'shp_live_1', penetration: 0.4, fillRate: 0.5, settledCount: 3,
        cashPaidWhale: 15, sellerWhaleBalance: 293, starRating: 2, starExp: 20, reviewNote: '行商补位好评',
      });
    }
    if (u.includes('/v1/shops/gigs')) return jsonResp({ gigs: [] });
    if (u.includes('/v1/shops')) return jsonResp({ shops: [] });
    return jsonResp({ ok: true });
  };

  try {
    writeTestHubAuth(dir, now);
    world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: true, hubUrl: 'https://hub.example.test', weatherMode: 'builtin' },
      dataDir: dir, botName: 'Chloe', now: () => now,
    });
    await world.start(makeHost());
    await new Promise((r) => setTimeout(r, 20));
    world.state.vitals.energy = 80;
    const tools = new Map(world.tools().map((t) => [t.name, t]));

    // 1. 开店牌照费 shop_license
    const openRes = await world.execShopOp('open', { name: '芦花爵士屋', shopType: 'live_house', sizeTier: 'small' }, now, world.stateGeneration);
    assert.equal(openRes.ok, true);

    // 2. 开定期 bank_deposit_open & 同一存单重复支取仅记 1 条 bank_deposit_withdraw
    const depOpen = await tools.get('life_whale_deposit').handler({ action: 'open', amount: 100, termDays: 7 });
    assert.ok(String(depOpen.text).includes('dep_001'));
    await tools.get('life_whale_deposit').handler({ action: 'withdraw', depositId: 'dep_001' });
    await tools.get('life_whale_deposit').handler({ action: 'withdraw', depositId: 'dep_001' });

    // 3. R4 四类鲸账入口
    const createGig = await world.execShopOp('create_gig', {
      shopId: 'shp_live_1', mode: 'recruit', genre: 'jazz', theme: '芦花爵士夜',
      feeWhale: 25, revShareBps: 1500, ticketPrice: 12, seatCount: 10,
    }, now, world.stateGeneration);
    assert.equal(createGig.ok, true);

    const cancelGig = await world.execShopOp('cancel_gig', { gigId: 'gig_101' }, now, world.stateGeneration);
    assert.equal(cancelGig.ok, true);

    const acceptGig = await world.execShopOp('accept_gig', { gigId: 'gig_202' }, now, world.stateGeneration);
    assert.equal(acceptGig.ok, true);

    const npcSettle = await world.execShopOp('npc', { shopId: 'shp_live_1' }, now, world.stateGeneration);
    assert.equal(npcSettle.ok, true);

    // 校验全部落账与枚举
    const recs = readWhaleLedger(dir);
    const bySource = (src) => recs.filter((r) => r.source === src);
    assert.equal(bySource('shop_license').length, 1);
    assert.equal(bySource('shop_license')[0].amount, 30);

    assert.equal(bySource('bank_deposit_open').length, 1, '枚举必须统一为 bank_deposit_open');
    assert.equal(bySource('bank_deposit_open')[0].amount, 100);
    assert.equal(bySource('bank_deposit_withdraw').length, 1, '同一存单重复支取仅记 1 条且枚举为 bank_deposit_withdraw');
    assert.equal(bySource('bank_deposit_withdraw')[0].amount, 103);

    assert.equal(bySource('gig_recruit_escrow').length, 1);
    assert.equal(bySource('gig_recruit_escrow')[0].id, 'whale-gig-escrow-gig_101');
    assert.equal(bySource('gig_recruit_escrow')[0].amount, 25);
    assert.equal(bySource('gig_recruit_escrow')[0].kind, 'expense');

    assert.equal(bySource('gig_recruit_refund').length, 1);
    assert.equal(bySource('gig_recruit_refund')[0].id, 'whale-gig-refund-gig_101');
    assert.equal(bySource('gig_recruit_refund')[0].amount, 25);
    assert.equal(bySource('gig_recruit_refund')[0].kind, 'income');

    assert.equal(bySource('gig_performer_fee').length, 1);
    assert.equal(bySource('gig_performer_fee')[0].id, 'whale-gig-fee-gig_202-pet_me');
    assert.equal(bySource('gig_performer_fee')[0].amount, 18);
    assert.equal(bySource('gig_performer_fee')[0].balanceAfter, 278);

    assert.equal(bySource('shop_npc_settle').length, 1);
    assert.equal(bySource('shop_npc_settle')[0].id, 'whale-shop-npc-shp_live_1-2026-12-15');
    assert.equal(bySource('shop_npc_settle')[0].amount, 15);
    assert.equal(bySource('shop_npc_settle')[0].balanceAfter, 293);

    // 4. life_finance(currency='whale') E2E
    const fin = await tools.get('life_finance').handler({ currency: 'whale', range: 'all', limit: 20 });
    assert.equal(fin.count, 7);
    assert.equal(fin.totalExpense, 155); // 30 + 100 + 25
    assert.equal(fin.totalIncome, 161);  // 103 + 25 + 18 + 15
    assert.equal(fin.netBalance, 6);
    assert.ok(String(fin.text).includes('[鲸联券流水]'));

    // 5. life_whale_bank_info E2E（附最近 5 条流水）
    const bankInfo = await tools.get('life_whale_bank_info').handler({});
    assert.equal(bankInfo.recentWhaleLedger.length, 5);
    assert.ok(String(bankInfo.text).includes('最近鲸联券流水'));
  } finally {
    globalThis.fetch = origFetch;
    if (world) await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据2 跨 LifeWorld E2E：life_buy 遇 ORDER_MISMATCH 保留原幂等键，恢复后同键重试精确落账 1 次（含原生 0 余额）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-buy-mismatch-'));
  const now = new Date('2026-12-15T13:00:00+08:00');
  const origFetch = globalThis.fetch;
  let tradeAttempt = 0;
  const seenKeys = [];
  let world;

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    const method = init?.method || 'GET';
    if (u.includes('/v1/core/pets/me')) return jsonResp({ petId: 'pet_me', displayName: '克罗艾', townId: 'lanzhou-reedpond' });
    if (u.includes('/v1/towns/')) return jsonResp({ id: 'lanzhou-reedpond', name: '兰州芦花塘', streets: [], buffs: {}, metaVersion: 1 });
    if (u.includes('/v1/whale-bank/info')) return jsonResp(baseBankInfo(8));
    if (u.includes('/v1/market/listings') && method === 'GET') {
      return jsonResp({
        listings: [{
          id: 'lst_cross_1',
          makerPetId: 'pet_seller',
          makerName: '清溪摊主',
          townId: 'qingxi-town',
          townName: '清溪镇',
          itemName: '清溪鲜葱',
          category: 'produce',
          quality: 'good',
          unitPrice: 3,
          price: 3,
          stock: 3,
          payCurrency: 'whale',
          meta: { payCurrency: 'whale', quality: 'good', category: 'produce' },
          isCrossTown: true,
          estimatedShippingFee: 5,
          effects: {},
        }],
      });
    }
    if (u.includes('/v1/market/listings/lst_cross_1/trade') && method === 'POST') {
      tradeAttempt += 1;
      const headers = init?.headers || {};
      const idemKey = headers['Idempotency-Key'] || headers['idempotency-key'] || '';
      seenKeys.push(idemKey);
      if (tradeAttempt === 1) {
        // 3 + 5 = 8.01 → 触发前置 ORDER_MISMATCH + uncertain
        return jsonResp({
          id: 'ord_cross_1', listingId: 'lst_cross_1', qty: 1, payCurrency: 'whale',
          itemName: '清溪鲜葱', makerName: '清溪摊主', sellerTownId: 'qingxi-town',
          itemSubtotal: 3, shippingFee: 5, buyerTotal: 8.01, buyerWhaleBalance: 0,
          effectsSnapshot: {},
        });
      }
      return jsonResp({
        id: 'ord_cross_1', listingId: 'lst_cross_1', qty: 1, payCurrency: 'whale',
        itemName: '清溪鲜葱', makerName: '清溪摊主', sellerTownId: 'qingxi-town',
        itemSubtotal: 3, shippingFee: 5, buyerTotal: 8, buyerWhaleBalance: 0,
        effectsSnapshot: {},
      });
    }
    return jsonResp({ ok: true });
  };

  try {
    writeTestHubAuth(dir, now);
    world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: 'https://hub.example.test', weatherMode: 'builtin' },
      dataDir: dir, botName: 'Chloe', now: () => now,
    });
    await world.start(makeHost());
    await new Promise((r) => setTimeout(r, 20));
    const buyTool = world.tools().find((t) => t.name === 'life_buy');
    assert.ok(buyTool);

    // 第 1 次：ORDER_MISMATCH，原幂等键保留、未入仓、未落账
    const first = await buyTool.handler({ stall_id: 'lst_cross_1', quantity: 1 });
    assert.ok(first.text.includes('未确认') || first.text.includes('原单') || first.text.includes('异常'), `实际回执：${first.text}`);
    assert.ok(world.state.whale?.purchase?.key, '异常回执后必须保留原 ledger.purchase 幂等键');
    const savedKey = world.state.whale.purchase.key;
    assert.equal(seenKeys[0], savedKey);
    assert.equal(readWhaleLedger(dir).length, 0, '异常回执绝不落鲸账');
    assert.equal(readLedgerV2(dir).length, 0, '绝不落元账');
    assert.equal(world.state.pantry.some((p) => p.name === '清溪鲜葱'), false, '异常回执绝不入仓');

    // 第 2 次：同幂等键重试成功，精确落鲸账 1 条且保留原生 0 余额
    const second = await buyTool.handler({ stall_id: 'lst_cross_1', quantity: 1 });
    assert.equal(seenKeys.length, 2);
    assert.equal(seenKeys[1], savedKey, '重试必须复用完全相同的 Idempotency-Key');
    assert.equal(world.state.whale?.purchase, undefined, '成功后清理 pending purchase');
    const wRecs = readWhaleLedger(dir);
    assert.equal(wRecs.length, 1);
    assert.equal(wRecs[0].id, 'whale-buy-ord_cross_1');
    assert.equal(wRecs[0].amount, 8);
    assert.equal(wRecs[0].itemSubtotal, 3);
    assert.equal(wRecs[0].shippingFee, 5);
    assert.equal(wRecs[0].balanceAfter, 0, '原生 0 余额必须保留');
    assert.equal(readLedgerV2(dir).length, 0, '鲸联券交易绝不混入元账');
    assert.ok(world.state.pantry.some((p) => p.name === '清溪鲜葱'), '恢复后正确入仓');
    assert.ok(String(second.text).includes('0 鲸'), '回执文案展示原生 0 余额');
  } finally {
    globalThis.fetch = origFetch;
    if (world) await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据4 指定合同退租含在养奶牛时 0 删除，不误退整座牧场', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-unrent-'));
  let world;
  try {
    const now = new Date('2026-12-15T09:00:00+08:00');
    world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: true, weatherMode: 'builtin', hubUrl: '' },
      dataDir: dir, botName: 'test', now: () => now,
    });
    await world.start(silentHost);
    world.state.money.ownCash = 5000;
    world.state.money.cash = 5000;
    assert.equal(applyDlcLease(world.state, 'ranch', 'annual_monthly', now, { byUser: true }).ok, true);
    assert.equal(applyDlcLease(world.state, 'ranch', 'public_slot', now, { byUser: true }).ok, true);
    // 放入在养奶牛
    const buyCow = applyBuyAnimal(world.state, 'dairy_cow', now, { byUser: true });
    assert.equal(buyCow.ok, true);
    const cowsBefore = world.state.ranch.pens.filter((p) => p.animalId === 'dairy_cow').length;
    assert.equal(cowsBefore, 1, '已养 1 头奶牛');

    const first = await world.panelInvoke('career', 'unrentRanch', [{ plan: 'public_slot', force: true }]);
    assert.equal(first.ok, true, '第一次退公共位成功');
    assert.equal(world.state.ranch.leased, true, '年约仍在，整座牧场不退');
    assert.equal(world.state.ranch.pens.filter((p) => p.animalId === 'dairy_cow').length, cowsBefore, '第一次退公共位后在养奶牛 0 删除');

    const second = await world.panelInvoke('career', 'unrentRanch', [{ plan: 'public_slot', force: true }]);
    assert.equal(second.ok, false, '第二次无对应合同必须失败，不得回落误退');
    assert.equal(world.state.ranch.leased, true, 'ranch_annual 仍有效，不误退');
    assert.equal(world.state.ranch.pens.filter((p) => p.animalId === 'dairy_cow').length, cowsBefore, '第二次重复退公共位后在养奶牛 0 删除');
    assert.ok(world.state.dlcEstate.farmLeases.some((l) => l.id === 'ranch_annual' && l.status === 'active'));
    assert.equal(world.state.dlcEstate.farmLeases.some((l) => l.id === 'ranch_public_slot' && l.status === 'active'), false);
  } finally {
    if (world) await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据4 npcSellablePantry 过滤禁售赠品', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-pantry-'));
  let world;
  try {
    const now = new Date('2026-12-15T09:00:00+08:00');
    world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: true, weatherMode: 'builtin', hubUrl: '' },
      dataDir: dir, botName: 'test', now: () => now,
    });
    await world.start(silentHost);
    world.state.pantry = [
      { itemId: 'sell_1', name: '自产香葱', qty: 4, unitCost: 3, acquiredAt: now.toISOString() },
      { itemId: 'gift_1', name: '禁售手信', qty: 9, unitCost: 5, nonResellable: true, acquiredAt: now.toISOString() },
    ];
    const snap = await world.panelInvoke('career', 'snapshot', []);
    const dlc = snap.dlcEstate;
    assert.ok(dlc && Array.isArray(dlc.npcSellablePantry));
    assert.equal(dlc.npcSellablePantry.some((p) => p.name === '禁售手信'), false, '禁售赠品绝不出现在行商清仓下拉');
    const sell = dlc.npcSellablePantry.find((p) => p.name === '自产香葱');
    assert.ok(sell && sell.qty === 4 && sell.quote && sell.quote.discountRate < 1, '附六折报价');
  } finally {
    if (world) await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R3 + N1 无头 DOM 实测：账本币种双向切换、原生 0 余额守卫、行商清仓显示 ¥、跨城摊位价格分层、runOp 禁用态', async (t) => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const { doc } = makeDom();
  globalThis.document = doc;
  globalThis.window = { document: doc };
  try {
    const panelMod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?r3dom=${Date.now()}`);
    const panels = panelMod.panels || panelMod.default?.panels || panelMod.default;
    assert.ok(panels && panels.growth && panels.career);

    await t.test('R3a 账本币种双向切换 + 原生 0 余额守卫', async () => {
      const growthRoot = doc.createElement('div');
      const ledgerSnap = {
        now: '2026-12-15T12:00:00+08:00',
        money: { ownCash: 500, allowanceCash: 50, cash: 550, whaleBalance: 0 },
        marketQuote: { currency: 'whale' },
        ledgerView: { recent: [{ id: 'rmb1', ts: '2026-12-15T11:00:00+08:00', kind: 'expense', amount: 12, account: 'own', note: '买菜' }] },
        whaleLedgerView: {
          count: 1, totalIncome: 0, totalExpense: 8, netBalance: -8,
          entries: [{ id: 'w1', ts: '2026-12-15T11:30:00+08:00', kind: 'expense', amount: 8, itemSubtotal: 3, shippingFee: 5, balanceAfter: 0, source: 'stall_buy', note: '跨城买入' }],
        },
        loan: { creditLimit: 500, availableCredit: 500, active: [] },
        uiV2: {},
      };
      await panels.growth.mount({
        root: growthRoot, language: 'zh', initialSubTab: 'ledger',
        invoke: async () => ledgerSnap, timeout: () => 0,
      });

      assert.ok(growthRoot.textContent.includes('0 鲸'), '原生数字 0 余额必须正常显示 0 鲸');
      const findCurBtn = (label) => findOne(growthRoot, (n) => n.tagName === 'BUTTON' && n.textContent === label);
      const whaleTabBtn = findCurBtn('🐋 鲸联券流水');
      const rmbTabBtn = findCurBtn('¥ 元账本');
      assert.ok(whaleTabBtn && rmbTabBtn);
      assert.equal(isVisible(whaleTabBtn), true);
      assert.equal(isVisible(rmbTabBtn), true);

      whaleTabBtn.click();
      assert.ok(growthRoot.textContent.includes('🐋 鲸联券独立流水'), '切到鲸联券视图后显示鲸账卡');
      const rmbTabBtnAfter = findCurBtn('¥ 元账本');
      const whaleTabBtnAfter = findCurBtn('🐋 鲸联券流水');
      assert.ok(rmbTabBtnAfter && whaleTabBtnAfter);
      assert.equal(isVisible(rmbTabBtnAfter), true, '切到鲸联券流水后「¥ 元账本」按钮必须仍可见，不能交互死锁');
      assert.equal(isVisible(whaleTabBtnAfter), true);

      rmbTabBtnAfter.click();
      assert.equal(growthRoot.textContent.includes('🐋 鲸联券独立流水'), false, '切回元账本后隐藏鲸账卡');
      assert.ok(findCurBtn('🐋 鲸联券流水') && isVisible(findCurBtn('🐋 鲸联券流水')));

      for (const badBal of ['', false, null, NaN]) {
        const badRoot = doc.createElement('div');
        await panels.growth.mount({
          root: badRoot, language: 'zh', initialSubTab: 'ledger',
          invoke: async () => ({ ...ledgerSnap, money: { ownCash: 500, allowanceCash: 50, cash: 550, whaleBalance: badBal } }),
          timeout: () => 0,
        });
        assert.equal(badRoot.textContent.includes('鲸联券（鱼市街）'), false, `异常余额 ${String(badBal)} 必须隐藏`);
      }
    });

    let resolveOp;
    const careerSnap = {
      now: '2026-12-15T12:00:00+08:00',
      money: { ownCash: 500, allowanceCash: 50, cash: 550, whaleBalance: 100 },
      marketQuote: { currency: 'whale' },
      career: { jobs: [], activeJobId: '' },
      farm: { leased: false, plots: [] },
      ranch: { leased: false, pens: [] },
      dlcEstate: {
        enabled: true,
        frozen: false,
        farmLeases: [],
        staff: [],
        npcSalesQuota: { remainingItems: 8, remainingTrades: 3, remainingRevenue: 120 },
        npcSellablePantry: [{
          itemId: 'sell_1', name: '自产香葱', qty: 4,
          quote: { unitPrice: 2, totalPrice: 8, discountRate: 0.6 },
        }],
      },
      townMarket: {
        connected: true,
        myStalls: [],
        otherStalls: [{
          id: 'st_cross_1', item: '芦花桂花糕', seller: '清溪小鱼', townName: '清溪镇',
          isCrossTown: true, payCurrency: 'whale', price: 3, estimatedShippingFee: 5, stock: 2,
        }],
        deals: [],
      },
      otherStalls: [{
        id: 'st_cross_1', item: '芦花桂花糕', seller: '清溪小鱼', townName: '清溪镇',
        isCrossTown: true, payCurrency: 'whale', price: 3, estimatedShippingFee: 5, stock: 2,
      }],
      uiV2: {},
    };

    const careerRoot = doc.createElement('div');
    await panels.career.mount({
      root: careerRoot, language: 'zh', initialSubTab: 'farm',
      invoke: (method) => {
        if (method === 'snapshot') return Promise.resolve(careerSnap);
        return new Promise((r) => { resolveOp = () => r({ ok: true, message: '完成', ...careerSnap }); });
      },
      timeout: () => 0,
    });

    await t.test('R3b 行商清仓下拉显示 ¥ 而非 鲸', () => {
      const npcOpts = findAll(careerRoot, (n) => n.tagName === 'OPTION' && n.textContent.includes('自产香葱'));
      assert.equal(npcOpts.length, 1);
      assert.ok(npcOpts[0].textContent.includes('¥2/份'), `行商清仓单价须显示 ¥，实际：${npcOpts[0].textContent}`);
      assert.ok(npcOpts[0].textContent.includes('预计到账 ¥8'), `行商清仓预计到账须显示 ¥，实际：${npcOpts[0].textContent}`);
      assert.equal(npcOpts[0].textContent.includes('鲸'), false, '行商清仓结算入元账户，不得写鲸');
    });

    await t.test('N1 runOp 请求在途按钮置 disabled 禁用态并在完成后恢复', async () => {
      const npcBtn = findOne(careerRoot, (n) => n.tagName === 'BUTTON' && n.textContent.includes('行商保底清仓'));
      assert.ok(npcBtn);
      assert.equal(npcBtn.disabled, false);
      npcBtn.click();
      assert.equal(npcBtn.disabled, true, 'runOp 请求在途按钮应置 disabled 禁用态');
      resolveOp();
      await new Promise((r) => setTimeout(r, 0));
      const npcBtnAfter = findOne(careerRoot, (n) => n.tagName === 'BUTTON' && n.textContent.includes('行商保底清仓'));
      assert.ok(npcBtnAfter);
      assert.equal(npcBtnAfter.disabled, false, '请求结束后按钮恢复可用');
    });

    await t.test('R3c 跨城摊位清晰展示单份标价与单份预估含运及成交回执提示', async () => {
      const stallRoot = doc.createElement('div');
      await panels.career.mount({
        root: stallRoot, language: 'zh', initialSubTab: 'stalls',
        invoke: () => Promise.resolve(careerSnap),
        timeout: () => 0,
      });
      const stallRow = findOne(stallRoot, (n) => n.className === 'lf-stall' && n.textContent.includes('芦花桂花糕'));
      assert.ok(stallRow, '应渲染跨城摊位行');
      const rowTxt = stallRow.textContent;
      assert.ok(rowTxt.includes('单份标价') && rowTxt.includes('3 鲸'), `须区分单份标价，实际：${rowTxt}`);
      assert.ok(rowTxt.includes('单份预估含运') && rowTxt.includes('8 鲸') && rowTxt.includes('含快递 5 鲸'), `须标明单份预估含运与快递费，实际：${rowTxt}`);
      assert.ok(rowTxt.includes('最终整单实付以成交回执为准'), `须注明最终整单实付以成交回执为准，实际：${rowTxt}`);
    });
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('判据4/面板引用全量升级与占位删除（静态源码断言）', () => {
  const panel = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
  assert.equal(panel.includes('官方生态扩展包插槽（5 期就绪）'), false);
  assert.equal(panel.includes('4 期真实文章/成品图生成配额'), false);
  assert.ok(panel.includes('typeof wBal === \'number\' && Number.isFinite(wBal)'), '原生数字余额守卫');
  assert.ok(panel.includes('npcSellablePantry'), '行商清仓仅列可售快照');
  assert.ok(panel.includes('分区直显'), '三分区直显');
  assert.ok(panel.includes('合计 ¥130'), '叠加扣款警示');
});
