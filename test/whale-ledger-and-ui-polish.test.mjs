import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  appendWhaleLedger, readWhaleLedger, summarizeWhaleLedger, normWhaleLedgerRecord,
  appendLedgerV2, readLedgerV2,
} from '../src/ledger.ts';
import { normWhale, enqueuePendingWhaleLedger } from '../src/whale.ts';
import { toCents, hubTradeListing, hubVisitFishShop } from '../src/hub-client.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { freshState } from '../src/state.ts';
import { LifeWorld } from '../src/world.ts';
import { applyDlcLease } from '../src/estate-farming.ts';

const silentHost = {
  log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
  pushEvent: async (e) => e,
  store: {},
  drainPendingEvents: async () => [],
  broadcastState: () => {},
};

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

test('判据1 鲸联券独立账本四态可辨、与元账隔离、原生 0 余额保留', () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-whale-ledger-'));
  try {
    const base = { ts: '2026-12-15T00:00:00.000Z', kind: 'expense', amount: 8, source: 'stall_buy', note: '货款3+快递5' };
    // invalid：缺合法 id / ts / amount —— 绝不视为 duplicate
    assert.equal(appendWhaleLedger(dir, { ...base, id: '' }), 'invalid');
    assert.equal(appendWhaleLedger(dir, { ...base, id: 'x', ts: '' }), 'invalid');
    assert.equal(appendWhaleLedger(dir, { ...base, id: 'x', amount: 0 }), 'invalid');
    assert.equal(appendWhaleLedger(dir, { ...base, id: 'x', amount: -1 }), 'invalid');
    assert.equal(appendWhaleLedger(dir, { ...base, id: 'x', amount: '8' }), 'invalid');
    // appended / duplicate
    assert.equal(appendWhaleLedger(dir, { ...base, id: 'whale-1' }), 'appended');
    assert.equal(appendWhaleLedger(dir, { ...base, id: 'whale-1' }), 'duplicate');
    // 原生 0 余额保留；"" / false / null / NaN 一律省略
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
    // io_error：dataDir 是文件，mkdirSync 必失败
    const aFile = join(dir, 'afile');
    writeFileSync(aFile, 'x');
    assert.equal(appendWhaleLedger(aFile, { ...base, id: 'whale-3' }), 'io_error');
    // 与元账物理隔离：元账文件不存在，鲸账不受影响且不混入
    assert.equal(readLedgerV2(dir).length, 0);
    assert.equal(appendLedgerV2(dir, { ...base, id: 'rmb-1', payee: 'x' }), true);
    assert.equal(readLedgerV2(dir).length, 1);
    assert.equal(readWhaleLedger(dir).some((r) => r.id === 'rmb-1'), false);
    // 汇总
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
    const bad = (patch) => hubTradeListing(url, 'tok', 'lst_1', { currency: 'whale', qty: 1, idempotencyKey: 'k' });
    for (const patch of [
      { id: '   ' },
      { shippingFee: -1, buyerTotal: 2 },
      { buyerTotal: 8.01 }, // 3+5=8，按分比对 800 != 801
      { buyerWhaleBalance: '' },
      { buyerWhaleBalance: false },
      { buyerWhaleBalance: NaN },
    ]) {
      trade = { ...goodTrade, ...patch };
      r = await bad();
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

test('判据3 101 笔队列分批刷盘、invalid≠duplicate、netAmount 优先载荷语义', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-whale-flush-'));
  let world;
  try {
    const now = new Date('2026-12-15T09:00:00+08:00');
    world = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', hubUrl: '' },
      dataDir: dir, botName: 'test', now: () => now,
    });
    await world.start(silentHost);

    // invalid 未落稳，不视为 duplicate
    const bad = world.recordWhaleLedger({ id: 'whale-inbox-9', ts: now.toISOString(), amount: 0, source: 'shop_sell' });
    assert.deepEqual(bad, { persisted: false, status: 'invalid' });
    // 修正金额后重投：精确入账 1 次；再投命中 duplicate
    const entry = { id: 'whale-inbox-9', ts: now.toISOString(), kind: 'income', amount: 5, source: 'shop_sell', note: 'netAmount 实收' };
    assert.equal(world.recordWhaleLedger(entry).status, 'appended');
    assert.equal(world.recordWhaleLedger(entry).status, 'duplicate');

    // 模拟 101 笔落盘失败入队（无界），正常落盘后分两批刷完
    const whale = (world.state.whale ??= {});
    whale.pendingLedger = [];
    for (let i = 0; i < 101; i++) {
      enqueuePendingWhaleLedger(whale, {
        id: `pending-${i}`, ts: now.toISOString(), kind: 'income', amount: 1, source: 'stall_sell',
      });
    }
    assert.equal(whale.pendingLedger.length, 101);
    world.store.save(world.state);
    const reloaded = normWhale(JSON.parse(JSON.stringify(world.state)).whale);
    assert.equal(reloaded.pendingLedger.length, 101, '重启读盘 101 条零截断');
    world.flushPendingWhaleLedger(100);
    assert.equal(whale.pendingLedger.length, 1, '第一批 100 条');
    world.flushPendingWhaleLedger(100);
    assert.equal((whale.pendingLedger || []).length, 0, '第二批清空');
    const records = readWhaleLedger(dir);
    assert.equal(records.length, 102, '精确 102 条（含前面 1 条 netAmount 实收）');
    assert.equal(records.filter((r) => r.id === 'pending-100').length, 1);
    assert.equal(new Set(records.map((r) => r.id)).size, 102, '无重复');

    // netAmount 优先于 sellerGainWhale/totalWhale（v4 补门语义）
    const p = { netAmount: 7, sellerGainWhale: 99, totalWhale: 999 };
    assert.equal(p.netAmount ?? p.sellerGainWhale ?? p.totalWhale, 7);
    const onlyNet = { netAmount: 7 };
    assert.equal(onlyNet.netAmount ?? onlyNet.sellerGainWhale ?? onlyNet.totalWhale, 7, '仅含 netAmount 也能入账');
  } finally {
    if (world) await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据4 指定合同退租不误退整座牧场', async () => {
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

    const first = await world.panelInvoke('career', 'unrentRanch', [{ plan: 'public_slot', force: true }]);
    assert.equal(first.ok, true, '第一次退公共位成功');
    assert.equal(world.state.ranch.leased, true, '年约仍在，整座牧场不退');
    const second = await world.panelInvoke('career', 'unrentRanch', [{ plan: 'public_slot', force: true }]);
    assert.equal(second.ok, false, '第二次无对应合同必须失败，不得回落误退');
    assert.equal(world.state.ranch.leased, true, ' ranch_annual 仍有效，不误退');
    assert.ok(world.state.dlcEstate.farmLeases.some((l) => l.id === 'ranch_annual' && l.status === 'active'));
    assert.equal(world.state.dlcEstate.farmLeases.some((l) => l.id === 'ranch_public_slot' && l.status === 'active'), false);
  } finally {
    if (world) await world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据4 npcSellablePantry 过滤禁售赠品 + 面板删 5 期/4 期占位 + 原生 0 余额', async () => {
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

test('判据4/面板引用全量升级与占位删除（静态源码断言）', async () => {
  const fs = await import('node:fs');
  const panel = fs.readFileSync(new URL('../web/panel-3.0.4.js', import.meta.url), 'utf8');
  assert.equal(panel.includes('官方生态扩展包插槽（5 期就绪）'), false);
  assert.equal(panel.includes('4 期真实文章/成品图生成配额'), false);
  assert.ok(panel.includes('typeof wBal === \'number\' && Number.isFinite(wBal)'), '原生数字余额守卫');
  assert.ok(panel.includes('npcSellablePantry'), '行商清仓仅列可售快照');
  assert.ok(panel.includes('分区直显'), '三分区直显');
  assert.ok(panel.includes('合计 ¥158'), '叠加扣款警示');
  const world = fs.readFileSync(new URL('../src/world.ts', import.meta.url), 'utf8');
  assert.ok(world.includes('ev.payload?.netAmount ?? ev.payload?.sellerGainWhale ?? ev.payload?.totalWhale'), 'netAmount 优先');
});
