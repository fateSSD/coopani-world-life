/**
 * 单 41 Life 侧返修回归：持久 pendingPayments 长期判重、旧票兼容恢复原分账、冲突/渠道不明暂停核账。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { freshState, normalize, applySpend, classifyDurablePendingPayment } from '../src/state.ts';

const T = new Date('2026-12-21T10:00:00+08:00');
const quietLog = { trace() {}, debug() {}, info() {}, warn() {}, error() {} };
function makeHost() {
  return {
    lit: true,
    log: quietLog,
    pushEvent: async (e) => e,
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
  };
}
function makeWorld(dir, now = T) {
  return new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', hubUrl: '' },
    dataDir: dir, botName: '大肥鱼', now: () => now,
  });
}
const writeJson = (file, obj) => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, JSON.stringify(obj), 'utf8'); };

test('41L① 旧通道双票被 205 笔挤出 120/200 窗口后，新通道重投同 ID 不重扣、不覆盖原分账，退款按原份额全退', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-41-flow-'));
  const w = makeWorld(dir);
  try {
    await w.start(makeHost());
    Object.assign(w.state.money, { ownCash: 9950, allowanceCash: 300, cash: 10250 });
    w.store.save(w.state);
    const settle = async () => await w.tools().find((t) => t.name === 'life_status').handler({});
    const spendDir = join(dir, 'life-spend');
    mkdirSync(spendDir, { recursive: true });
    for (const [id, amount, note] of [['lp-tr-buy-mx-xian', 397, '路费'], ['lp-tr-car-mx-xian', 600, '租车']]) {
      writeJson(join(spendDir, `${id}.json`), { id, at: T.toISOString(), amount, note });
    }
    await settle();
    assert.equal(w.state.money.cash, 9253);
    const origBuy = { ...w.state.pendingPayments['lp-tr-buy-mx-xian'] };
    const origCar = { ...w.state.pendingPayments['lp-tr-car-mx-xian'] };
    assert.deepEqual([origBuy.ownPaid, origBuy.allowancePaid], [97, 300]);
    assert.deepEqual([origCar.ownPaid, origCar.allowancePaid], [600, 0]);

    for (let i = 0; i < 205; i += 1) {
      writeJson(join(spendDir, `sp-fill-${i}.json`), { id: `sp-fill-${i}`, at: T.toISOString(), amount: 1, note: 'a' });
    }
    for (let i = 0; i < 4; i += 1) await settle();
    assert.equal(w.state.money.cash, 9048);
    assert.equal(w.state.spendApplied.includes('lp-tr-buy-mx-xian'), false, '原 ID 已滚出 120 条窗口');
    assert.equal(Object.keys(w.state.pendingPayments).length, 207);
    assert.equal(readFileSync(join(dir, 'life-spend-settled.json'), 'utf8').includes('lp-tr-buy-mx-xian'), false, '原 ID 已滚出 200 条简表');

    const pendDir = join(dir, 'life-pending');
    mkdirSync(pendDir, { recursive: true });
    for (const [id, amount, note] of [['lp-tr-buy-mx-xian', 397, '路费'], ['lp-tr-car-mx-xian', 600, '租车']]) {
      writeJson(join(pendDir, `${id}.json`), { id, at: T.toISOString(), source: 'journey', kind: 'travel_basic', amount, note });
    }
    await settle();
    assert.equal(w.state.money.cash, 9048, '补票按持久 pendingPayments 判重，不重复扣款');
    assert.deepEqual([w.state.money.ownCash, w.state.money.allowanceCash], [9048, 0]);
    for (const [id, orig] of [['lp-tr-buy-mx-xian', origBuy], ['lp-tr-car-mx-xian', origCar]]) {
      const rec = JSON.parse(readFileSync(join(pendDir, 'receipts', `${id}.json`), 'utf8'));
      assert.equal(rec.status, 'applied');
      assert.equal(rec.ownPaid, orig.ownPaid, `${id} 回执恢复原自有份额`);
      assert.equal(rec.allowancePaid, orig.allowancePaid, `${id} 回执恢复原零花份额`);
      const pp = w.state.pendingPayments[id];
      assert.equal(pp.ownPaid, orig.ownPaid, `${id} 原份额不被覆盖`);
      assert.equal(pp.allowancePaid, orig.allowancePaid);
      assert.equal(pp.source, 'legacy_spend');
      assert.equal(existsSync(join(pendDir, 'done', `${id}.json`)), true, '原票归档 done');
    }
    // 退款按原分账份额退
    for (const [id, refPendingId, amount] of [['lp-tr-refund-mx-xian', 'lp-tr-buy-mx-xian', 397], ['lp-tr-car-refund-mx-xian', 'lp-tr-car-mx-xian', 600]]) {
      writeJson(join(pendDir, `${id}.json`), {
        id, at: T.toISOString(), source: 'journey', kind: 'travel_refund', amount, note: '退票', refundKey: `rk-${id}`, refPendingId,
      });
    }
    await settle();
    assert.deepEqual([w.state.money.cash, w.state.money.ownCash, w.state.money.allowanceCash], [10045, 9745, 300]);
    const rBuy = JSON.parse(readFileSync(join(pendDir, 'receipts', 'lp-tr-refund-mx-xian.json'), 'utf8'));
    assert.deepEqual([rBuy.status, rBuy.ownBack, rBuy.allowBack], ['applied', 97, 300]);
    const rCar = JSON.parse(readFileSync(join(pendDir, 'receipts', 'lp-tr-car-refund-mx-xian.json'), 'utf8'));
    assert.deepEqual([rCar.status, rCar.ownBack, rCar.allowBack], ['applied', 600, 0]);
  } finally {
    await w.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('41L② 金额冲突或来源渠道不明：暂停入账、保留原票、不改分账不写回执', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-41-conflict-'));
  const w = makeWorld(dir);
  try {
    await w.start(makeHost());
    Object.assign(w.state.money, { ownCash: 1000, allowanceCash: 0, cash: 1000 });
    w.state.pendingPayments = {
      'lp-tr-buy-c1': { id: 'lp-tr-buy-c1', kind: 'spend', scope: 'basic_living', ownPaid: 97, allowancePaid: 300, ownRefunded: 0, allowanceRefunded: 0, totalRefunded: 0, refundKeys: [] },
      'lp-tr-buy-c2': { id: 'lp-tr-buy-c2', kind: 'mystery', scope: 'basic_living', ownPaid: 100, allowancePaid: 0, ownRefunded: 0, allowanceRefunded: 0, totalRefunded: 0, refundKeys: [] },
    };
    w.store.save(w.state);
    const pendDir = join(dir, 'life-pending');
    mkdirSync(pendDir, { recursive: true });
    writeJson(join(pendDir, 'lp-tr-buy-c1.json'), { id: 'lp-tr-buy-c1', at: T.toISOString(), source: 'journey', kind: 'travel_basic', amount: 398, note: '金额不符' });
    writeJson(join(pendDir, 'lp-tr-buy-c2.json'), { id: 'lp-tr-buy-c2', at: T.toISOString(), source: 'journey', kind: 'travel_basic', amount: 100, note: '渠道不明' });
    await w.tools().find((t) => t.name === 'life_status').handler({});
    assert.equal(w.state.money.cash, 1000, '冲突/渠道不明一律不得扣款');
    assert.equal(w.state.pendingPayments['lp-tr-buy-c1'].ownPaid, 97);
    assert.equal(w.state.pendingPayments['lp-tr-buy-c1'].allowancePaid, 300);
    assert.equal(w.state.pendingPayments['lp-tr-buy-c2'].ownPaid, 100);
    assert.equal(existsSync(join(pendDir, 'lp-tr-buy-c1.json')), true, '原票保留待核账');
    assert.equal(existsSync(join(pendDir, 'lp-tr-buy-c2.json')), true, '原票保留待核账');
    assert.equal(existsSync(join(pendDir, 'receipts', 'lp-tr-buy-c1.json')), false);
    assert.equal(existsSync(join(pendDir, 'receipts', 'lp-tr-buy-c2.json')), false);
  } finally {
    await w.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('41L③ 旧 life-spend 通道在 120 条裁切后重放同 ID 也按持久台账判重不重扣', () => {
  const s = freshState(T);
  Object.assign(s.money, { ownCash: 1000, allowanceCash: 0, cash: 1000 });
  const first = applySpend(s, [{ id: 'lp-tr-buy-legacy', amount: 397, note: '路费' }], T);
  assert.equal(first.settled[0].status, 'applied');
  assert.deepEqual([s.money.cash, s.pendingPayments['lp-tr-buy-legacy'].ownPaid], [603, 397]);
  for (let i = 0; i < 130; i += 1) {
    applySpend(s, [{ id: `legacy-fill-${i}`, amount: 1, note: 'fill' }], T);
  }
  assert.equal(s.spendApplied.includes('lp-tr-buy-legacy'), false, '已滚出 120 条判重窗口');
  s.money.ownCash = 1000;
  s.money.cash = 1000;
  const replay = applySpend(s, [{ id: 'lp-tr-buy-legacy', amount: 397, note: '路费' }], T);
  assert.equal(replay.settled[0].status, 'applied');
  assert.equal(s.money.cash, 1000, '持久台账命中时不得重复扣款');
  assert.equal(s.pendingPayments['lp-tr-buy-legacy'].ownPaid, 397, '原分账份额不被覆盖');
});

test('41L④ 旧通道全退后裁切：持久已退终态保留，迟到 life-pending/life-spend 同号重投均不重扣', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-41-terminal-prune-'));
  const w = makeWorld(dir);
  const buyId = 'lp-tr-buy-old-term';
  const carId = 'lp-tr-car-old-term';
  try {
    await w.start(makeHost());
    Object.assign(w.state.money, { ownCash: 9950, allowanceCash: 300, cash: 10250 });
    w.store.save(w.state);
    const settle = async () => await w.tools().find((t) => t.name === 'life_status').handler({});
    const spendDir = join(dir, 'life-spend');
    mkdirSync(spendDir, { recursive: true });
    for (const [id, amount, note] of [[buyId, 397, '路费'], [carId, 600, '租车']]) {
      writeJson(join(spendDir, `${id}.json`), { id, at: T.toISOString(), amount, note });
    }
    await settle();
    assert.equal(w.state.money.cash, 9253);
    // 模拟旧版 Life 写出的无 source 旧档：kind=spend 且缺 source 仍应合法兼容
    delete w.state.pendingPayments[buyId].source;
    delete w.state.pendingPayments[carId].source;
    w.store.save(w.state);

    const pendDir = join(dir, 'life-pending');
    mkdirSync(pendDir, { recursive: true });
    for (const [id, ref, amount] of [['lp-tr-refund-old-term', buyId, 397], ['lp-tr-car-refund-old-term', carId, 600]]) {
      writeJson(join(pendDir, `${id}.json`), {
        id, at: T.toISOString(), source: 'journey', kind: 'travel_refund', amount, note: '退票', refundKey: `rk-${id}`, refPendingId: ref,
      });
    }
    await settle();
    assert.deepEqual([w.state.money.cash, w.state.money.ownCash, w.state.money.allowanceCash], [10250, 9950, 300], '全退恢复原分账');
    for (const [id, amount] of [[buyId, 397], [carId, 600]]) {
      const term = w.state.pendingPaymentTerminals?.[id];
      assert.ok(term, `${id} 全退必须落持久终态`);
      assert.equal(term.status, 'refunded');
      assert.equal(term.kind, 'spend', '终态保留原 kind');
      assert.equal(term.source, undefined, '终态保留原 source 缺失');
      assert.equal(term.amount, amount);
      assert.equal(term.ownPaid + term.allowancePaid, amount);
      assert.equal(term.ownRefunded, term.ownPaid);
      assert.equal(term.allowanceRefunded, term.allowancePaid);
    }

    // 205 笔旧通道 1 元支付挤出 120 条活跃台账，并触发裁切删除已全退旧记录
    for (let i = 0; i < 205; i += 1) {
      writeJson(join(spendDir, `sp-term-fill-${i}.json`), { id: `sp-term-fill-${i}`, at: T.toISOString(), amount: 1, note: 'a' });
    }
    for (let i = 0; i < 4; i += 1) await settle();
    assert.equal(w.state.money.cash, 10045);
    assert.equal(w.state.pendingPayments[buyId], undefined, '已全退旧记录被裁切');
    assert.equal(w.state.pendingPayments[carId], undefined);
    const persisted = JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
    assert.equal(persisted.pendingPaymentTerminals?.[buyId]?.status, 'refunded', '终态落盘且不被 120 条裁切');
    assert.equal(persisted.pendingPaymentTerminals?.[buyId]?.ownPaid, 97);
    assert.equal(persisted.pendingPaymentTerminals?.[carId]?.allowanceRefunded, 0);

    // 迟到 life-pending 同号原票重投：按终态收口，不重扣、不重建活跃台账
    writeJson(join(pendDir, `${buyId}.json`), { id: buyId, at: T.toISOString(), source: 'journey', kind: 'travel_basic', amount: 397, note: '迟到补票' });
    writeJson(join(pendDir, `${carId}.json`), { id: carId, at: T.toISOString(), source: 'journey', kind: 'travel_basic', amount: 600, note: '迟到补票' });
    await settle();
    assert.equal(w.state.money.cash, 10045, '已退终态不得被迟到同号票重扣');
    assert.equal(w.state.pendingPayments[buyId], undefined, '不得重建已裁切的活跃支付记录');
    assert.equal(w.state.pendingPaymentTerminals?.[buyId]?.status, 'refunded');
    assert.equal(existsSync(join(pendDir, 'receipts', `${buyId}.json`)), true);
    assert.equal(JSON.parse(readFileSync(join(pendDir, 'receipts', `${buyId}.json`), 'utf8')).status, 'applied');

    // 迟到旧 life-spend 同号重投同样不重扣
    writeJson(join(spendDir, `${buyId}.json`), { id: buyId, at: T.toISOString(), amount: 397, note: '迟到旧票' });
    await settle();
    assert.equal(w.state.money.cash, 10045, '旧通道迟到重投也不得重扣');
  } finally {
    await w.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('41L⑤ normalize 不把缺失 kind 补成 travel_basic；合法旧 kind 缺 source 继续兼容', () => {
  const s = freshState(T);
  s.pendingPayments = {
    'old-missing': { id: 'old-missing', scope: 'basic_living', ownPaid: 97, allowancePaid: 300 },
    'old-kind': { id: 'old-kind', kind: 'spend', scope: 'basic_living', ownPaid: 97, allowancePaid: 300 },
    'new-kind': { id: 'new-kind', kind: 'travel_basic', scope: 'basic_living', ownPaid: 97, allowancePaid: 300 },
  };
  const norm = normalize(s, T);
  assert.equal(norm.pendingPayments['old-missing'].kind, '', '缺失 kind 必须保留缺失供校验暂停');
  assert.equal(classifyDurablePendingPayment(norm.pendingPayments['old-missing'], {
    amount: 397, kind: 'travel_basic', source: 'journey', channel: 'life-pending', expectedId: 'old-missing',
  }).status, 'unknown');
  assert.equal(classifyDurablePendingPayment(norm.pendingPayments['old-kind'], {
    amount: 397, source: 'journey', channel: 'life-pending', expectedId: 'old-kind',
  }).status, 'match', '合法旧 kind=spend 缺 source 兼容');
  assert.equal(classifyDurablePendingPayment(norm.pendingPayments['new-kind'], {
    amount: 397, source: 'journey', channel: 'life-pending', expectedId: 'new-kind',
  }).status, 'match', '合法旧 kind=travel_basic 缺 source 兼容');
  assert.equal(classifyDurablePendingPayment(norm.pendingPayments['new-kind'], {
    amount: 397, source: 'mystery', channel: 'life-pending', expectedId: 'new-kind',
  }).status, 'unknown', '显式未知 source 必须拦');
  assert.equal(classifyDurablePendingPayment(norm.pendingPayments['new-kind'], {
    amount: 397, kind: 'travel_basic', source: 'journey', channel: 'life-pending', expectedId: 'another',
  }).status, 'conflict', '内层 ID 不一致必须拦');
});

test('41L⑥ 三类档×两通道×冲突矩阵：错额/未知来源/内层ID不同/双缺均暂停，余额分账原票与终态不变', async () => {
  const buyId = 'lp-tr-buy-matrix';
  const bases = ['legacy', 'released', 'fresh'];
  const channels = ['life-spend', 'life-pending'];
  const variants = ['match', 'amount', 'source', 'id', 'missing'];
  for (const base of bases) {
    for (const channel of channels) {
      for (const variant of variants) {
        const dir = mkdtempSync(join(tmpdir(), `life-41-mx-${base}-${channel}-${variant}-`));
        let w = null;
        try {
          const s = freshState(T);
          Object.assign(s.money, { ownCash: 700, allowanceCash: 300, cash: 1000 });
          const record = {
            id: buyId,
            kind: base === 'legacy' ? 'spend' : 'travel_basic',
            scope: 'basic_living',
            ...(base === 'fresh' ? { source: 'journey' } : {}),
            ownPaid: 97,
            allowancePaid: 300,
            ownRefunded: 0,
            allowanceRefunded: 0,
            totalRefunded: 0,
            refundKeys: [],
          };
          if (variant === 'source') record.source = 'mystery';
          if (variant === 'id') record.id = 'another';
          if (variant === 'missing') { delete record.kind; delete record.source; }
          s.pendingPayments = { [buyId]: record };
          if (base !== 'legacy') {
            s.pendingReceiptRecords = {
              [buyId]: {
                pendingId: buyId,
                kind: 'travel_basic',
                ...(base === 'fresh' ? { source: 'journey' } : {}),
                amount: 397,
                status: 'applied',
                ownPaid: 97,
                allowancePaid: 300,
                settledAtMs: T.getTime(),
                archived: true,
              },
            };
          }
          writeJson(join(dir, 'life-state.json'), s);
          w = makeWorld(dir);
          await w.start(makeHost());
          const carryExpected = (s.money.cash);
          const ticketDir = join(dir, channel);
          mkdirSync(ticketDir, { recursive: true });
          const amount = variant === 'amount' ? 398 : 397;
          writeJson(join(ticketDir, `${buyId}.json`), channel === 'life-spend'
            ? { id: buyId, at: T.toISOString(), amount, note: '路费' }
            : { id: buyId, at: T.toISOString(), amount, note: '路费', source: 'journey', kind: 'travel_basic' });
          if (channel === 'life-pending') {
            // 移开可能已输出的回执，保留 pendingReceiptRecords 持久终态（矩阵场景）
            const old = join(dir, 'life-pending', 'receipts', `${buyId}.json`);
            if (existsSync(old)) rmSync(old, { force: true });
          }
          await w.tools().find((t) => t.name === 'life_status').handler({});
          assert.equal(w.state.money.cash, carryExpected, `${base}/${channel}/${variant} 余额不得变化`);
          assert.deepEqual([w.state.money.ownCash, w.state.money.allowanceCash], [700, 300], `${base}/${channel}/${variant} 分账不得变化`);
          if (base !== 'legacy') {
            const term = w.state.pendingReceiptRecords?.[buyId];
            assert.equal(term?.status, 'applied', `${base}/${channel}/${variant} 原终态不得被复写`);
            assert.equal(term?.ownPaid, 97);
            assert.equal(term?.allowancePaid, 300);
          }
          const rec = w.state.pendingPayments?.[buyId];
          if (variant === 'match') {
            assert.ok(rec, `${base}/${channel}/match 原票保留`);
            assert.equal(rec.ownPaid, 97);
            assert.equal(rec.allowancePaid, 300);
            if (channel === 'life-pending') {
              const receiptPath = join(dir, 'life-pending', 'receipts', `${buyId}.json`);
              assert.equal(existsSync(receiptPath), true, `${base}/life-pending/match 正常幂等回执`);
              assert.equal(JSON.parse(readFileSync(receiptPath, 'utf8')).status, 'applied');
            }
          } else {
            if (channel === 'life-pending') {
              assert.equal(existsSync(join(dir, 'life-pending', `${buyId}.json`)), true, `${base}/${channel}/${variant} 原票保留待核账`);
              assert.equal(existsSync(join(dir, 'life-pending', 'receipts', `${buyId}.json`)), false, `${base}/${channel}/${variant} 不写成功回执`);
            }
            if (rec) {
              assert.equal(rec.ownPaid, 97);
              assert.equal(rec.allowancePaid, 300);
              assert.equal(Number(rec.ownRefunded) || 0, 0);
            }
          }
        } finally {
          await w?.stop?.();
          rmSync(dir, { recursive: true, force: true });
        }
      }
    }
  }
});

test('41L⑦ 退款路径共用来源校验：未知来源/双缺原支付的退款暂停不退款不改终态', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-41-refund-badsrc-'));
  const w = makeWorld(dir);
  const buyId = 'lp-tr-buy-refund-bad';
  try {
    await w.start(makeHost());
    Object.assign(w.state.money, { ownCash: 700, allowanceCash: 300, cash: 1000 });
    w.state.pendingPayments = {
      [buyId]: {
        id: buyId, kind: 'spend', scope: 'basic_living', source: 'mystery',
        ownPaid: 97, allowancePaid: 300, ownRefunded: 0, allowanceRefunded: 0, totalRefunded: 0, refundKeys: [],
      },
    };
    w.store.save(w.state);
    const pendDir = join(dir, 'life-pending');
    mkdirSync(pendDir, { recursive: true });
    writeJson(join(pendDir, 'lp-tr-refund-bad.json'), {
      id: 'lp-tr-refund-bad', at: T.toISOString(), source: 'journey', kind: 'travel_refund', amount: 397,
      note: '退票', refundKey: 'rk-bad', refPendingId: buyId,
    });
    await w.tools().find((t) => t.name === 'life_status').handler({});
    assert.equal(w.state.money.cash, 1000, '未知来源原支付不得退款');
    assert.equal(w.state.pendingPayments[buyId].ownRefunded, 0);
    assert.equal(w.state.pendingPayments[buyId].allowanceRefunded, 0);
    assert.equal(existsSync(join(pendDir, 'receipts', 'lp-tr-refund-bad.json')), false);
    assert.equal(existsSync(join(pendDir, 'lp-tr-refund-bad.json')), true, '退款原票保留待核账');
  } finally {
    await w.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});
