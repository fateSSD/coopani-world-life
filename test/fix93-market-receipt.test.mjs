/**
 * 单 93 ⑤ Life 侧回执：托底结算写清来源/数量/基价/档率/实付；
 * 广告 NPC 鲸单成交与普通成交、旧柜/单机直卖口径区分。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queueReceipts } from '../src/whale.ts';

test('⑤ 托底结算回执讲清来源/数量/基价/档率/实付（整单舍分）', () => {
  const state = { received: 0, receipts: [] };
  queueReceipts(state, [{
    id: 1, sourceExt: 'life', eventType: 'market.buyback_settled', refId: 'lst_93', createdAt: '',
    expiresAt: '', payload: {
      listingId: 'lst_93', itemName: '软羊毛针织杯垫', qty: 2, quality: 'fine',
      baseUnitPrice: 38, guideSource: 'v2_official_locked',
      rateBps: 6000, buybackRatePct: 60, buybackAmount: 45.6, payoutCents: 4560,
      treasuryBelowAlert: false, treasuryAlertCents: 50000,
    },
  }], '北京');
  assert.equal(state.receipts.length, 1);
  const txt = state.receipts[0].text;
  assert.match(txt, /挂满 72 小时/);
  assert.match(txt, /来源：指导价\/锁定基价 38 鲸 × 2 份 × 结算档率 60%（6000 bps）/);
  assert.match(txt, /国库不低于警戒线按常档/);
  assert.match(txt, /实收 45\.6 鲸联券/);

  // 低档 40% 也如实写明
  const lowState = { received: 0, receipts: [] };
  queueReceipts(lowState, [{
    id: 2, sourceExt: 'life', eventType: 'market.buyback_settled', refId: 'lst_94', createdAt: '',
    expiresAt: '', payload: {
      listingId: 'lst_94', itemName: '软绵羊毛', qty: 2, baseUnitPrice: 9,
      rateBps: 4000, buybackRatePct: 40, buybackAmount: 7.2, treasuryBelowAlert: true,
    },
  }], '北京');
  assert.match(lowState.receipts[0].text, /指导价\/锁定基价 9 鲸 × 2 份 × 结算档率 40%（4000 bps）/);
  assert.match(lowState.receipts[0].text, /国库低于警戒线按低档/);
  assert.match(lowState.receipts[0].text, /实收 7\.2 鲸联券/);
});

test('⑤ 广告 NPC 鲸单成交与普通摊单/小店/离线直卖口径区分（回执文案与税项）', () => {
  const state = { received: 0, receipts: [] };
  queueReceipts(state, [
    {
      id: 10, sourceExt: 'life', eventType: 'market.order_created', refId: 'ord_adnpc', createdAt: '', expiresAt: '',
      payload: {
        orderId: 'adnpc_ad1_2026-12-19T04', listingId: 'lst_93', buyerName: '路过街坊',
        itemName: '软羊毛针织杯垫', qty: 1, netAmount: 13.5, payCurrency: 'whale',
        quality: 'good', adId: 'ad1', adNpc: true, taxAmount: 0,
      },
    },
    {
      id: 11, sourceExt: 'life', eventType: 'market.order_created', refId: 'ord_normal', createdAt: '', expiresAt: '',
      payload: {
        orderId: 'ord_normal', listingId: 'lst_93', buyerName: '小鱼', townName: '北京',
        itemName: '软羊毛针织杯垫', qty: 1, netAmount: 19.95, payCurrency: 'whale',
        quality: 'good', taxRateBps: 500, taxAmount: 1.05, centralTax: 0.63, townTax: 0.42,
      },
    },
  ], '北京');
  assert.equal(state.receipts.length, 2);
  const adReceipt = state.receipts.find((r) => r.key.startsWith('stall_sold_adnpc:'));
  assert.ok(adReceipt, '广告 NPC 鲸单单独回执，不混进普通成交合批');
  assert.match(adReceipt.text, /^\[街口招贴\]/);
  assert.match(adReceipt.text, /不计交易税/);
  assert.match(adReceipt.text, /实收 13\.5 鲸联券/);
  const normalReceipt = state.receipts.find((r) => r.key.startsWith('stall_sold:'));
  assert.ok(normalReceipt);
  assert.match(normalReceipt.text, /鱼市街成交/);
  assert.match(normalReceipt.text, /扣 5% 交易税 1\.05 鲸/);
  assert.equal(state.receipts.some((r) => r.key.includes('offline')), false, '离线单机直卖不经 Hub 收件箱鲸账回执');

  // ③ 非默认 333bps：回执不得再硬编码写 5%，而是按事件精确税率写 3.33%
  const taxState = { received: 0, receipts: [] };
  queueReceipts(taxState, [{
    id: 12, sourceExt: 'life', eventType: 'market.order_created', refId: 'ord_tax333', createdAt: '', expiresAt: '',
    payload: {
      orderId: 'ord_tax333', listingId: 'lst_93', buyerName: '小鱼', townName: '北京',
      itemName: '软羊毛针织杯垫', qty: 1, netAmount: 96.67, payCurrency: 'whale',
      quality: 'good', taxRateBps: 333, taxAmount: 3.33, centralTax: 2, townTax: 1.33,
    },
  }], '北京');
  assert.match(taxState.receipts[0].text, /已扣 3\.33% 交易税 3\.33 鲸/);
  assert.doesNotMatch(taxState.receipts[0].text, /5%/);

  // 旧事件缺 taxRateBps：只写交易税金额，不编造 5%
  const oldState = { received: 0, receipts: [] };
  queueReceipts(oldState, [{
    id: 13, sourceExt: 'life', eventType: 'market.order_created', refId: 'ord_old', createdAt: '', expiresAt: '',
    payload: {
      orderId: 'ord_old', listingId: 'lst_93', buyerName: '小鱼', townName: '北京',
      itemName: '软羊毛针织杯垫', qty: 1, netAmount: 95, payCurrency: 'whale',
      quality: 'good', taxAmount: 5, centralTax: 3, townTax: 2,
    },
  }], '北京');
  assert.match(oldState.receipts[0].text, /交易税 5 鲸/);
  assert.doesNotMatch(oldState.receipts[0].text, /5%/);
});
