import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshState, normalize } from '../src/state.ts';
import { normWhale, whaleListPrice, addDiaryLine, deliveredWindow, mondayKey, purchasedWindow, queueReceipts, windowSlots, windowText } from '../src/whale.ts';

const at = hours => new Date(Date.parse('2026-12-14T00:00:00+08:00') + 3600000 * hours);

test('场景、静默、全满与单槽剩余一小时边界', () => {
  const live = (slot, hours) => ({ slot, expiresAtMs: +at(hours) });
  const slots = (scene, muted, buffs) => windowSlots(scene, at(8), {}, muted, buffs);
  assert.equal(slots('sleep', false), null);
  assert.equal(slots('pre_study', true), null);
  for (const scene of ['pre_study', 'commute_end', 'market_visit', 'pre_trip', 'stroll']) {
    assert.deepEqual(slots(scene, false, [live('aroma_drink', 9)]), []);
    assert.deepEqual(slots(scene, false, [live('media_read', 9.1), live('aroma_drink', 8)]), ['media_read']);
    assert.equal(slots(scene, false, [live('media_read', 9.1), live('aroma_drink', 8.1)]), null);
  }
});

test('4h 间隔、两次忽略今日停、跨日第三次退避 12h、成交复位和每天至多三张', () => {
  const state = {};
  const allowed = h => windowSlots('stroll', at(h), state, false) !== null;
  deliveredWindow(state, 'a', at(7));
  assert.equal(allowed(10.99), false);
  assert.equal(allowed(11), true);
  deliveredWindow(state, 'b', at(11));
  assert.equal(allowed(23), false);
  assert.equal(allowed(24), true);
  deliveredWindow(state, 'c', at(24));
  purchasedWindow(state, 'other');
  assert.equal(allowed(35.99), false);
  assert.equal(allowed(36), true);
  purchasedWindow(state, 'c');
  deliveredWindow(state, 'd', at(36));
  purchasedWindow(state, 'd');
  assert.equal(allowed(40), true);
  deliveredWindow(state, 'e', at(40));
  purchasedWindow(state, 'e');
  assert.equal(allowed(44), false);
  assert.equal(allowed(48), true);
});

test('橱窗只取卡片字段，长名保留可用编号且满足项目 Token 预算', () => {
  const stallId = 'lst_' + 'a'.repeat(25);
  const pick = { whaleBalance: 123456.78, card: { stallId, makerName: '甲'.repeat(20), itemName: '茶'.repeat(50),
    price: 123456, quality: 'masterwork', note: '卖家广告' } };
  for (const scene of ['pre_study', 'commute_end', 'market_visit', 'pre_trip', 'stroll']) {
    const line = windowText(scene, pick, '学识效率+12%·96h' + '词条'.repeat(30));
    assert.ok(line.includes(stallId) && line.includes('臻品') && line.includes('123456.78'));
    assert.doesNotMatch(line, /卖家广告/);
    assert.ok([...line].reduce((n, ch) => n + (ch.codePointAt(0) > 127 ? 0.7 : 0.28), 0) <= 70);
  }
});

test('卖家按城合批，重扫不重复，回收回执单列，周报按上海周一', () => {
  const sale = (id, townName) => ({ id, eventType: 'market.order_created', payload: { orderId: id,
    buyerName: '小明', townName, itemName: '茶包', payCurrency: 'whale', qty: 1, netAmount: 3.8, taxAmount: 0.2 } });
  const events = [sale(1, '甲城'), sale(2, '甲城'), sale(3, '乙城'),
    { id: 4, eventType: 'market.buyback_settled', payload: { listingId: 'lst1', itemName: '茶包', qty: 2, buybackAmount: 5 } }];
  const state = {};
  for (let i = 0; i < 2; i++) queueReceipts(state, events, '别处');
  assert.equal(state.receipts.length, 3);
  assert.match(state.receipts.find(r => r.batch).text, /2 笔.*7.6 鲸联券.*0.4 鲸.*甲城城邦金库/);
  assert.match(state.receipts.find(r => r.key === 'stall_buyback:lst1').text, /72 小时.*实收 5 鲸/);
  assert.equal(mondayKey(at(-1)), '');
  assert.equal(mondayKey(at(0)), 'whale_weekly:2026-51');
  assert.equal(mondayKey(at(24)), '');
});

test('居家、旅途日记合用每日两条额度，过日重新计数', () => {
  const state = {};
  for (let i = 0; i < 3; i++) addDiaryLine(state, at(i), i === 1, String(i));
  assert.deepEqual(state.diary.lines, [{ trip: false, text: '0' }, { trip: true, text: '1' }]);
  addDiaryLine(state, at(24), true, 'new');
  assert.deepEqual(state.diary.lines, [{ trip: true, text: 'new' }]);
});

test('损坏的鲸联储存档按字段隔离，旧请求重读不丢订单或注入非白名单字段', () => {
  const now = at(10);
  const state = freshState(now);
  assert.equal(normWhale(undefined), undefined);
  const purchase = { owner: 'hub|pet', key: 'trade-1', stallId: 'lst_1', qty: 1 };
  state.whale = { receipts: {}, diary: { lines: 'bad' }, received: -2, window: [], purchase,
    pending: { owner: 'hub|pet', key: 'op1', path: '/v1/whale-bank/exchange',
      body: { direction: 'to_whale', amount: 20, account: 'ownCash', extra: 'drop' } } };
  const w = normalize(state, now).whale;
  assert.equal(w.window, undefined);
  assert.equal(w.diary, undefined);
  assert.equal(w.received, undefined);
  assert.deepEqual(w.purchase, { ...purchase, currency: 'whale' });
  assert.deepEqual(w.pending.body, { direction: 'to_whale', amount: 20, account: 'ownCash' });
  queueReceipts(w, [{ id: 3, eventType: 'market.buyback_settled', payload: { listingId: 'st1' } }], '本城');
  assert.equal(w.receipts.length, 1);
  const again = normWhale({ ...w, receipts: [null, 1, ...w.receipts, ...w.receipts],
    purchase: { ...purchase, currency: 'legacy', reservedOwn: -2 }, pending: { ...w.pending, path: '/other' } });
  assert.equal(again.receipts.length, 1);
  assert.equal(again.purchase, undefined);
  assert.equal(again.pending, undefined);
  // 旧开发档空字符串 key 明确保留待核；缺 key 字段/非字符串才丢弃，不算已写凭据。
  const emptyKeyPending = normWhale({ pending: { ...w.pending, key: '' } });
  assert.equal(emptyKeyPending.pending?.key, '');
  const missingKeyPending = normWhale({ pending: { owner: w.pending.owner, path: w.pending.path, body: w.pending.body } });
  assert.equal(missingKeyPending.pending, undefined);
});

test('整批鲸价按当前费率、牌价、份数计算，保本向上取整', () => {
  const rates = { exchangeRate: 1, marketTaxRate: 0.05, sellFeeRate: 0.1 };
  assert.equal(whaleListPrice(100, 1, rates), 106);
  assert.equal(whaleListPrice(100, 2, rates), 53);
  assert.equal(whaleListPrice(95, 1, rates), 100);
  assert.equal(whaleListPrice(100, 1, { ...rates, sellFeeRate: 0.15, exchangeRate: 1.1 }), 116);
});
