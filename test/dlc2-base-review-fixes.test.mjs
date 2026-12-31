import test from 'node:test';
import assert from 'node:assert/strict';
import fs, {
  existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import { readJourney } from '../src/bridge.ts';
import { applySpend } from '../src/state.ts';
import { appendLedgerV2Strict, readLedgerV2 } from '../src/ledger.ts';
import { planBoundRefund } from '../src/wallet.ts';
import { writeArtifact, readArtifact, listArtifacts } from '../src/artifacts.ts';

function cleanupDir(dir) {
  rmSync(dir, { recursive: true, force: true });
}

function makeHost() {
  const pushed = [];
  const deferred = [];
  return {
    pushed,
    deferred,
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => {
      const env = { ...e, cursor: pushed.length + 1 };
      pushed.push(env);
      return env;
    },
    pushDeferred: (spec, opts) => { deferred.push({ spec, opts }); },
    store: {},
    drainPendingEvents: async () => [],
  };
}

async function startWorld(dir, now, cfgPatch = {}, host = makeHost()) {
  const getNow = typeof now === 'function' ? now : () => now;
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', ...cfgPatch },
    dataDir: dir,
    botName: '大肥鱼',
    now: getNow,
  });
  await world.start(host);
  return { world, host };
}

function writePending(dir, name, obj) {
  const pendDir = join(dir, 'life-pending');
  mkdirSync(pendDir, { recursive: true });
  writeFileSync(join(pendDir, name), JSON.stringify(obj), 'utf8');
}

function writeSpend(dir, name, obj) {
  const spendDir = join(dir, 'life-spend');
  mkdirSync(spendDir, { recursive: true });
  writeFileSync(join(spendDir, name), JSON.stringify(obj), 'utf8');
}

function readDiskState(dir) {
  return JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
}

function pendingFile(dir, sub, name) {
  const fp = join(dir, 'life-pending', sub, name);
  return existsSync(fp) ? JSON.parse(readFileSync(fp, 'utf8')) : null;
}

async function settle(world) {
  await world.tools().find((t) => t.name === 'life_status').handler({});
}

test('返修①：父支付共享剩余上限（无夜表禁 dateKey 扩容；旧 life-spend 退款同步夜份额）', async () => {
  const now = new Date('2026-12-10T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-fix1a-'));
  try {
    const { world } = await startWorld(dir, now);
    world.state.money.ownCash = 20;
    world.state.money.allowanceCash = 20;
    world.state.money.cash = 40;
    writePending(dir, 'pay-p.json', {
      id: 'pay-p', source: 'journey', kind: 'travel_basic', scope: 'basic_living', amount: 40,
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 0);
    assert.equal(world.state.money.allowanceCash, 0);
    assert.equal(world.state.pendingPayments['pay-p'].nightShares, undefined);

    // 同一父无夜表，用两个 dateKey 拆成两条引用也不能扩容
    writePending(dir, 'ref-p-over.json', {
      id: 'ref-p-over', source: 'journey', kind: 'travel_refund', amount: 41,
      paymentRefs: [
        { pendingId: 'pay-p', dateKey: '2026-12-01' },
        { pendingId: 'pay-p', dateKey: '2026-12-02' },
      ],
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 0, 'must reject over shared parent balance');
    assert.equal(world.state.money.allowanceCash, 0);
    assert.equal(world.state.pendingPayments['pay-p'].totalRefunded, 0);
    assert.equal((world.state.processedRefundKeys ?? []).length, 0);
    assert.equal(existsSync(join(dir, 'life-pending', 'done', 'ref-p-over.json')), false);
    assert.ok(pendingFile(dir, 'failed', 'ref-p-over.json'));
    assert.equal(existsSync(join(dir, 'life-pending', 'ref-p-over.json')), false);

    // 单条带 dateKey 但无夜表也必须拒绝
    writePending(dir, 'ref-p-one.json', {
      id: 'ref-p-one', source: 'journey', kind: 'travel_refund', amount: 1,
      paymentRefs: [{ pendingId: 'pay-p', dateKey: '2026-12-01' }],
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 0);
    assert.equal(world.state.money.allowanceCash, 0);
    assert.ok(pendingFile(dir, 'failed', 'ref-p-one.json'));
    await world.stop();
  } finally {
    cleanupDir(dir);
  }

  // Repro B：旧 life-spend 退款 160 后必须同步两夜份额，重启后同父/两夜剩余只剩 40，41 必拒
  const dir2 = mkdtempSync(join(tmpdir(), 'life-fix1b-'));
  try {
    const { world } = await startWorld(dir2, now);
    world.state.money.ownCash = 400;
    world.state.money.allowanceCash = 0;
    world.state.money.cash = 400;
    writePending(dir2, 'pay-n.json', {
      id: 'pay-n', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 200,
      nightDateKeys: ['2026-12-01', '2026-12-02'],
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 200);
    const rec = world.state.pendingPayments['pay-n'];
    assert.equal(rec.nightShares['2026-12-01'].ownPaid, 100);
    assert.equal(rec.nightShares['2026-12-02'].ownPaid, 100);

    writeSpend(dir2, 'r1.json', { id: 'r1', kind: 'refund', ref: 'pay-n', amount: 160, note: '旧入口退款' });
    await settle(world);
    assert.equal(world.state.money.ownCash, 360);
    assert.equal(world.state.pendingPayments['pay-n'].ownRefunded, 160);
    assert.equal(world.state.pendingPayments['pay-n'].nightShares['2026-12-01'].ownRefunded, 100);
    assert.equal(world.state.pendingPayments['pay-n'].nightShares['2026-12-02'].ownRefunded, 60);
    unlinkSync(join(dir2, 'life-spend', 'r1.json'));
    await world.stop();

    const w2 = await startWorld(dir2, now);
    assert.equal(w2.world.state.pendingPayments['pay-n'].ownRefunded, 160);
    writePending(dir2, 'ref-after.json', {
      id: 'ref-after', source: 'journey', kind: 'travel_refund', amount: 41,
      paymentRefs: [
        { pendingId: 'pay-n', dateKey: '2026-12-01' },
        { pendingId: 'pay-n', dateKey: '2026-12-02' },
      ],
    });
    await settle(w2.world);
    assert.equal(w2.world.state.money.ownCash, 360, 'total refunded must not exceed 200');
    assert.equal(w2.world.state.pendingPayments['pay-n'].totalRefunded, 160);
    assert.ok(pendingFile(dir2, 'failed', 'ref-after.json'));

    // 引用两夜退剩余合法 40 应成功（第一夜已退尽则跳过，只用第二夜剩余 40）
    writePending(dir2, 'ref-after-ok.json', {
      id: 'ref-after-ok', source: 'journey', kind: 'travel_refund', amount: 40,
      paymentRefs: [
        { pendingId: 'pay-n', dateKey: '2026-12-01' },
        { pendingId: 'pay-n', dateKey: '2026-12-02' },
      ],
    });
    await settle(w2.world);
    assert.equal(w2.world.state.money.ownCash, 400);
    assert.equal(w2.world.state.pendingPayments['pay-n'].totalRefunded, 200);
    assert.equal(w2.world.state.pendingPayments['pay-n'].nightShares['2026-12-02'].ownRefunded, 100);
    await w2.world.stop();
  } finally {
    cleanupDir(dir2);
  }
});

test('返修②：paymentRefs 非法/空条目整票拒绝、双 ID 冲突、完整键精确匹配不截断', async () => {
  const now = new Date('2026-12-10T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-fix2-'));
  try {
    const { world } = await startWorld(dir, now);
    world.state.money.ownCash = 1000;
    world.state.money.allowanceCash = 0;
    world.state.money.cash = 1000;
    writePending(dir, 'pay-s.json', {
      id: 'pay-s', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 10,
    });
    await settle(world);
    world.state.money.ownCash = 1000;
    world.state.money.cash = 1000;
    writePending(dir, 'pay-other.json', {
      id: 'pay-other', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 10,
    });
    await settle(world);
    assert.ok(world.state.pendingPayments['pay-s']);
    assert.ok(world.state.pendingPayments['pay-other']);
    const ownBefore = world.state.money.ownCash;

    // [null, {id:n}] 不得静默过滤 null 后放行
    writePending(dir, 'ref-null.json', {
      id: 'ref-null', source: 'journey', kind: 'travel_refund', amount: 1,
      paymentRefs: [null, { id: 'pay-s' }],
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, ownBefore);
    assert.equal(pendingFile(dir, 'failed', 'ref-null.json')?.failedReason, 'INVALID_PAYMENT_REF');
    assert.equal(world.state.pendingPayments['pay-s'].ownRefunded, 0);

    // pendingId 与 id 指向不同支付：整票拒绝
    writePending(dir, 'ref-dual.json', {
      id: 'ref-dual', source: 'journey', kind: 'travel_refund', amount: 1,
      paymentRefs: [{ pendingId: 'pay-s', id: 'pay-other' }],
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, ownBefore);
    assert.equal(pendingFile(dir, 'failed', 'ref-dual.json')?.failedReason, 'PAYMENT_REF_ID_CONFLICT');
    assert.equal(world.state.pendingPayments['pay-s'].ownRefunded, 0);
    assert.equal(world.state.pendingPayments['pay-other'].ownRefunded, 0);

    // 空对象条目也整票拒绝
    writePending(dir, 'ref-empty.json', {
      id: 'ref-empty', source: 'journey', kind: 'travel_refund', amount: 1,
      paymentRefs: [{}, { pendingId: 'pay-s' }],
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, ownBefore);
    assert.ok(pendingFile(dir, 'failed', 'ref-empty.json'));

    // 80 个 A 的本地 ID 不得被 81 个 A（或前缀）截断命中
    const id80 = 'A'.repeat(80);
    const id81 = `${id80}x`;
    world.state.money.ownCash = 1000;
    world.state.money.cash = 1000;
    writePending(dir, 'pay-long80.json', {
      id: id80, source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 10,
    });
    await settle(world);
    assert.ok(world.state.pendingPayments[id80], 'full 80-char ID stored');
    const ownAfterLong = world.state.money.ownCash;
    writePending(dir, 'ref-long81.json', {
      id: 'ref-long81', source: 'journey', kind: 'travel_refund', amount: 1,
      paymentRefs: [{ pendingId: id81 }],
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, ownAfterLong, '81-char unknown must not hit 80-char key');
    assert.equal(world.state.pendingPayments[id80].ownRefunded, 0);
    assert.equal(pendingFile(dir, 'failed', 'ref-long81.json')?.failedReason, 'PENDING_PAYMENT_NOT_FOUND');
    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('返修③：旧 life-spend 退款判重走持久 processedRefundKeys（跨 120 裁切/重启/新旧同键）', async () => {
  const now = new Date('2026-12-10T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-fix3-'));
  try {
    const { world, host } = await startWorld(dir, now);
    world.state.money.ownCash = 500;
    world.state.money.allowanceCash = 0;
    world.state.money.cash = 500;
    writePending(dir, 'pay-k.json', {
      id: 'pay-k', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 200,
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 300);

    writeSpend(dir, 'old-ref.json', { id: 'old-ref', kind: 'refund', ref: 'pay-k', amount: 50, note: '旧票退50' });
    await settle(world);
    assert.equal(world.state.money.ownCash, 350);
    assert.equal(world.state.pendingPayments['pay-k'].ownRefunded, 50);
    assert.ok((world.state.processedRefundKeys ?? []).includes('old-ref'));
    const ledgerBefore = readLedgerV2(dir, 500);
    assert.equal(ledgerBefore.filter((r) => r.id === 'spend-refund-old-ref').length, 1);
    unlinkSync(join(dir, 'life-spend', 'old-ref.json'));

    // 追加 125 笔支付，让 spendApplied 120 条裁切把 old-ref 挤出去
    world.state.money.ownCash = 10_000;
    world.state.money.cash = 10_000;
    for (let i = 0; i < 125; i += 1) {
      applySpend(world.state, [{ id: `sp-fill-${i}`, amount: 1, note: 'fill' }], now);
    }
    assert.equal(world.state.spendApplied.includes('old-ref'), false);
    assert.ok((world.state.processedRefundKeys ?? []).includes('old-ref'));
    await world.stop();

    const w2 = await startWorld(dir, now, {}, host);
    assert.equal(w2.world.state.spendApplied.includes('old-ref'), false);
    assert.ok((w2.world.state.processedRefundKeys ?? []).includes('old-ref'));
    const ownBeforeReplay = w2.world.state.money.ownCash;
    writeSpend(dir, 'old-ref.json', { id: 'old-ref', kind: 'refund', ref: 'pay-k', amount: 50, note: '旧票退50' });
    await settle(w2.world);
    assert.equal(w2.world.state.money.ownCash, ownBeforeReplay, 'replayed old ticket must not refund again');
    assert.equal(w2.world.state.pendingPayments['pay-k'].ownRefunded, 50);
    const ledgerAfterReplay = readLedgerV2(dir, 500);
    assert.equal(ledgerAfterReplay.filter((r) => r.id === 'spend-refund-old-ref').length, 1, 'ledger must not gain row');
    const settledFile = join(dir, 'life-spend-settled.json');
    if (existsSync(settledFile)) {
      const settledRaw = JSON.parse(readFileSync(settledFile, 'utf8'));
      const row = (settledRaw.settled || []).find((x) => x.id === 'old-ref');
      assert.ok(row && row.status === 'rejected', 'replayed old ticket should be rejected');
    }
    unlinkSync(join(dir, 'life-spend', 'old-ref.json'));

    // 旧票与新票业务键相同（新退款 refundKey = 旧票 id）也必须判重
    writePending(dir, 'ref-samekey.json', {
      id: 'ref-samekey', source: 'journey', kind: 'travel_refund', amount: 1, refundKey: 'old-ref',
      paymentRefs: [{ pendingId: 'pay-k' }],
    });
    await settle(w2.world);
    assert.equal(w2.world.state.money.ownCash, ownBeforeReplay);
    assert.equal(w2.world.state.pendingPayments['pay-k'].ownRefunded, 50);
    assert.equal(pendingFile(dir, 'failed', 'ref-samekey.json')?.failedReason, 'DUPLICATE_REFUND_KEY');
    await w2.world.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('返修④：账本写入严格区分幂等匹配/真失败，全部票据分支先 save 成功再归档', async () => {
  const now = new Date('2026-12-10T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-fix4-'));
  try {
    const { world } = await startWorld(dir, now);
    world.state.money.ownCash = 100;
    world.state.money.allowanceCash = 0;
    world.state.money.cash = 100;
    writePending(dir, 'pay-l.json', {
      id: 'pay-l', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 20,
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 80);

    // A) life-ledger.jsonl 路径改成同名目录模拟不可写：退款必须回滚且原票保留（不归档 done/failed）
    const ledgerPath = join(dir, 'life-ledger.jsonl');
    const ledgerBak = join(dir, 'life-ledger.jsonl.bak');
    renameSync(ledgerPath, ledgerBak);
    mkdirSync(ledgerPath);
    writePending(dir, 'ref-l.json', {
      id: 'ref-l', source: 'journey', kind: 'travel_refund', amount: 5,
      paymentRefs: [{ pendingId: 'pay-l' }],
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 80, 'ledger failure must rollback wallet');
    assert.equal(world.state.pendingPayments['pay-l'].ownRefunded, 0);
    assert.equal((world.state.processedRefundKeys ?? []).includes('ref-l'), false);
    assert.equal(existsSync(join(dir, 'life-pending', 'ref-l.json')), true, 'original ticket must remain');
    assert.equal(existsSync(join(dir, 'life-pending', 'done', 'ref-l.json')), false);
    assert.equal(existsSync(join(dir, 'life-pending', 'failed', 'ref-l.json')), false);

    // 恢复账本路径后重放：精确落账 1 次且只追加 1 行
    rmdirSync(ledgerPath);
    renameSync(ledgerBak, ledgerPath);
    await settle(world);
    assert.equal(world.state.money.ownCash, 85);
    assert.equal(world.state.pendingPayments['pay-l'].ownRefunded, 5);
    assert.equal(existsSync(join(dir, 'life-pending', 'done', 'ref-l.json')), true, 'replayed ticket archived done');
    const rows = readLedgerV2(dir, 500);
    assert.equal(rows.filter((r) => r.id === 'pending-refund-ref-l').length, 1);
    await settle(world);
    assert.equal(world.state.money.ownCash, 85);
    assert.equal(readLedgerV2(dir, 500).filter((r) => r.id === 'pending-refund-ref-l').length, 1);

    // 账本幂等匹配与冲突区分
    const entry = {
      id: 'idem-check-1', ts: now.toISOString(), kind: 'expense', amount: 5,
      source: 'test', payee: 't', note: 'n', account: 'own', ownDelta: -5, allowanceDelta: 0,
      category: 'other', purpose: 'other',
    };
    const first = appendLedgerV2Strict(dir, entry);
    assert.equal(first.ok, true);
    assert.equal(first.written, true);
    const second = appendLedgerV2Strict(dir, entry);
    assert.equal(second.ok, true);
    assert.equal(second.idempotent, true);
    const conflict = appendLedgerV2Strict(dir, { ...entry, amount: 6, ownDelta: -6 });
    assert.equal(conflict.ok, false);
    assert.equal(conflict.errorCode, 'LEDGER_ID_CONFLICT');
    const badLedgerDir = join(dir, 'bad-ledger-case');
    mkdirSync(badLedgerDir, { recursive: true });
    mkdirSync(join(badLedgerDir, 'life-ledger.jsonl'));
    const notFile = appendLedgerV2Strict(badLedgerDir, entry);
    assert.equal(notFile.ok, false);
    assert.equal(notFile.errorCode, 'LEDGER_PATH_NOT_FILE');
    await world.stop();
  } finally {
    cleanupDir(dir);
  }

  // B) save 持续抛错：拒绝/失败分支也必须保留原票、回滚内存；恢复后归档正确结果
  const dir2 = mkdtempSync(join(tmpdir(), 'life-fix4b-'));
  try {
    const { world } = await startWorld(dir2, now);
    world.state.money.ownCash = 100;
    world.state.money.allowanceCash = 0;
    world.state.money.cash = 100;
    writePending(dir2, 'ref-missing.json', {
      id: 'ref-missing', source: 'journey', kind: 'travel_refund', amount: 5,
    });
    const realSave = world.store.save.bind(world.store);
    let fail = true;
    world.store.save = (st) => {
      if (fail) throw new Error('persistent disk offline');
      return realSave(st);
    };
    await settle(world);
    assert.equal(world.state.money.ownCash, 100);
    assert.equal(existsSync(join(dir2, 'life-pending', 'ref-missing.json')), true, 'save failure must keep failed ticket');
    assert.equal(existsSync(join(dir2, 'life-pending', 'failed', 'ref-missing.json')), false);
    assert.equal((world.state.pendingNotices ?? []).some((n) => n.id === 'spend-fail-ref-missing'), false, 'notice rolled back with state');

    fail = false;
    world.store.save = realSave;
    await settle(world);
    assert.equal(world.state.money.ownCash, 100);
    assert.equal(pendingFile(dir2, 'failed', 'ref-missing.json')?.failedReason, 'MISSING_REF_PAYMENT');
    assert.equal(existsSync(join(dir2, 'life-pending', 'ref-missing.json')), false);

    // 余额不足扣款失败分支同样先 save 再归档
    writePending(dir2, 'charge-poor.json', {
      id: 'charge-poor', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 999,
    });
    const realSave2 = world.store.save.bind(world.store);
    world.store.save = () => { throw new Error('persistent disk offline'); };
    await settle(world);
    assert.equal(existsSync(join(dir2, 'life-pending', 'charge-poor.json')), true);
    assert.equal(existsSync(join(dir2, 'life-pending', 'failed', 'charge-poor.json')), false);
    world.store.save = realSave2;
    await settle(world);
    assert.equal(pendingFile(dir2, 'failed', 'charge-poor.json')?.failedReason, 'INSUFFICIENT_OWN_CASH');
    await world.stop();
  } finally {
    cleanupDir(dir2);
  }
});

test('返修⑤：journey 读坏保守维持托管不结算不放行，恢复同趟不归零，累计封顶 7 天', async () => {
  let now = new Date('2026-12-01T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-fix5-'));
  const journey = (phase, updatedAt, tripId = 'T-corrupt') => JSON.stringify({
    schema: 1, phase, tripId, city: { id: 'lz', name: '兰州' }, updatedAt,
  });
  const prep = (world) => {
    world.state.updatedAt = now.toISOString();
    world.pendingAwayMs = 0;
  };
  try {
    // 确认读取状态区分 missing / corrupt / ok
    assert.equal(readJourney(dir, now).readState, 'missing');
    writeFileSync(join(dir, 'journey-public.json'), '{', 'utf8');
    assert.equal(readJourney(dir, now).readState, 'corrupt');
    unlinkSync(join(dir, 'journey-public.json'));

    const w1 = await startWorld(dir, () => now, { dlcCompanionEnabled: true });
    w1.world.state.money.ownCash = 1000;
    w1.world.state.money.allowanceCash = 500;
    w1.world.state.money.cash = 1500;
    await w1.world.tools().find((t) => t.name === 'life_pet_manage').handler({ action: 'adopt', breed: 'orange_cat', name: '小橘' });
    assert.equal(w1.world.state.money.ownCash, 820);
    writeFileSync(join(dir, 'journey-public.json'), journey('traveling', now.toISOString()), 'utf8');
    await w1.world.panelInvoke('now', 'snapshot', []);
    assert.equal(w1.world.state.dlcCompanion.pets.boarding.active, true);
    assert.equal(w1.world.state.dlcCompanion.pets.boarding.chargedDays, 0);
    await w1.world.stop();

    // D3 重启：扣 3 天=30，余额 790
    now = new Date('2026-12-04T10:00:00+08:00');
    const w2 = await startWorld(dir, () => now, { dlcCompanionEnabled: true });
    prep(w2.world);
    writeFileSync(join(dir, 'journey-public.json'), journey('traveling', now.toISOString()), 'utf8');
    await w2.world.panelInvoke('now', 'snapshot', []);
    assert.equal(w2.world.state.dlcCompanion.pets.boarding.chargedDays, 3);
    assert.equal(w2.world.state.money.ownCash, 790);
    await w2.world.stop();

    // D6 重启 + 坏 JSON：不结算、不结束、不归零，仍硬拦全部互动
    now = new Date('2026-12-07T10:00:00+08:00');
    const w3 = await startWorld(dir, () => now, { dlcCompanionEnabled: true });
    prep(w3.world);
    writeFileSync(join(dir, 'journey-public.json'), '{', 'utf8');
    assert.equal(readJourney(dir, now).readState, 'corrupt');
    await w3.world.panelInvoke('now', 'snapshot', []);
    let b = w3.world.state.dlcCompanion.pets.boarding;
    assert.equal(b.active, true, 'corrupt journey must keep boarding active');
    assert.equal(b.tripKey, 'T-corrupt');
    assert.equal(b.chargedDays, 3, 'corrupt journey must not settle or reset');
    assert.equal(w3.world.state.money.ownCash, 790, 'no settlement during corrupt read');
    const petTool = w3.world.tools().find((t) => t.name === 'life_pet_manage');
    for (const [act, extra] of [['adopt', { breed: 'pet_budgie', name: '坏期不许领' }], ['feed', { petId: 'pet_1' }], ['pet', { petId: 'pet_1' }], ['buy_toy', { petId: 'pet_1', toy: 'toy_ball' }]]) {
      const r = await petTool.handler({ action: act, ...extra });
      assert.notEqual(/领养了|添了日粮|摸了摸|买了/.test(r.text), true, `${act} must be blocked during corrupt journey`);
    }
    assert.equal(w3.world.state.money.ownCash, 790);
    assert.equal(w3.world.state.dlcCompanion.pets.owned.length, 1);
    const st = await petTool.handler({ action: 'status' });
    assert.match(st.text, /小橘/);
    await w3.world.stop();

    // D7 恢复同趟 T：不归零，chargedDays 续记并封顶 7；余额 750
    now = new Date('2026-12-08T10:00:00+08:00');
    const w4 = await startWorld(dir, () => now, { dlcCompanionEnabled: true });
    prep(w4.world);
    writeFileSync(join(dir, 'journey-public.json'), journey('traveling', now.toISOString()), 'utf8');
    await w4.world.panelInvoke('now', 'snapshot', []);
    b = w4.world.state.dlcCompanion.pets.boarding;
    assert.equal(b.active, true);
    assert.equal(b.tripKey, 'T-corrupt');
    assert.equal(b.chargedDays, 7, 'same trip cumulative capped at 7');
    assert.equal(w4.world.state.money.ownCash, 750);
    await w4.world.stop();

    // D15 归家：结束托管，不再多扣，总扣 70
    now = new Date('2026-12-16T10:00:00+08:00');
    const w5 = await startWorld(dir, () => now, { dlcCompanionEnabled: true });
    prep(w5.world);
    writeFileSync(join(dir, 'journey-public.json'), journey('home', now.toISOString()), 'utf8');
    await w5.world.panelInvoke('now', 'snapshot', []);
    b = w5.world.state.dlcCompanion.pets.boarding;
    assert.equal(b.active, false);
    assert.equal(b.chargedDays, 7);
    assert.equal(w5.world.state.money.ownCash, 750, 'total pet boarding deduction capped at 70');
    assert.equal(w5.world.state.money.allowanceCash, 500);
    await w5.world.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('返修⑥：artifacts 拒绝 junction/符号链接重解析点越界，正常读写不受影响', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'life-fix6-'));
  const dataDir = join(root, 'data');
  const extRoot = join(root, 'external');
  const linkDir = join(dataDir, 'life-artifacts');
  try {
    mkdirSync(dataDir, { recursive: true });
    assert.equal(writeArtifact(extRoot, {
      id: 'legal', title: '外部作品', dateKey: '2026-12-10', summary: 'junction 外', body: '外部正文',
    }).ok, true);
    const extArtifacts = join(extRoot, 'life-artifacts');
    try {
      symlinkSync(extArtifacts, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
    } catch (e) {
      t.skip(`无法创建目录链接（环境限制）：${e?.code || e?.message}`);
      return;
    }
    const rd = readArtifact(dataDir, 'legal');
    assert.equal(rd.ok, false);
    assert.equal(rd.errorCode, 'ARTIFACT_UNSAFE_PATH');
    const ls = listArtifacts(dataDir);
    assert.equal(ls.ok, false);
    assert.equal(ls.errorCode, 'ARTIFACT_UNSAFE_PATH');
    const wr = writeArtifact(dataDir, { id: 'evil', title: 'x', body: 'bad' });
    assert.equal(wr.ok, false);
    assert.equal(wr.errorCode, 'ARTIFACT_UNSAFE_PATH');
    assert.equal(existsSync(join(extArtifacts, 'evil.md')), false, 'must not write outside');

    // 面板快照遇到不可信目录也不阻塞：articles 为空
    const { world } = await startWorld(dataDir, new Date('2026-12-10T10:00:00+08:00'));
    const snap = await world.panelInvoke('growth', 'snapshot', []);
    assert.deepEqual(snap.uiV2.artifactsGallery.articles, []);
    assert.equal(readArtifact(dataDir, 'legal').ok, false);
    await world.stop();

    // 移除 junction 后恢复正常读写
    unlinkSync(linkDir);
    assert.equal(writeArtifact(dataDir, { id: 'normal', title: '正常作品', body: '正常正文' }).ok, true);
    const ok = readArtifact(dataDir, 'normal');
    assert.equal(ok.ok, true);
    assert.match(ok.article.body, /正常正文/);
    assert.equal(listArtifacts(dataDir).articles.length, 1);

    // 条目本身为 junction 也拒绝（link.md -> 外部目录）
    const entryLink = join(dataDir, 'life-artifacts', 'link.md');
    symlinkSync(extRoot, entryLink, process.platform === 'win32' ? 'junction' : 'dir');
    const rdLink = readArtifact(dataDir, 'link');
    assert.equal(rdLink.ok, false);
    assert.equal(rdLink.errorCode, 'ARTIFACT_UNSAFE_PATH');
    const lsLink = listArtifacts(dataDir);
    assert.equal(lsLink.ok, true);
    assert.equal(lsLink.errors.some((x) => x.id === 'link' && x.errorCode === 'ARTIFACT_UNSAFE_PATH'), true);
    unlinkSync(entryLink);
  } finally {
    cleanupDir(root);
  }
});

test('澄清：过时 Refunded=0 快照冲突口径 + 二期 5 条动态硬约束开/关态注入', async () => {
  const now = new Date('2026-12-10T10:00:00+08:00');

  // A) 只带原付旧值（省略 Refunded 字段）：80 + 重启 + 80 + 重启 + 41(拒)
  const dirA = mkdtempSync(join(tmpdir(), 'life-clar-snap-'));
  try {
    const w1 = await startWorld(dirA, now);
    w1.world.state.money.ownCash = 100;
    w1.world.state.money.allowanceCash = 100;
    w1.world.state.money.cash = 200;
    writePending(dirA, 'pay-snap.json', {
      id: 'pay-snap', source: 'journey', kind: 'travel_basic', scope: 'basic_living', amount: 200,
    });
    await settle(w1.world);
    assert.equal(w1.world.state.money.ownCash, 0);
    assert.equal(w1.world.state.money.allowanceCash, 0);
    const payRec = w1.world.state.pendingPayments['pay-snap'];
    assert.equal(payRec.ownPaid, 100);
    assert.equal(payRec.allowancePaid, 100);

    writePending(dirA, 'ref-1.json', {
      id: 'ref-1', source: 'journey', kind: 'travel_refund', amount: 80,
      paymentRefs: [{ pendingId: 'pay-snap', ownPaid: 100, allowancePaid: 100 }],
    });
    await settle(w1.world);
    assert.equal(w1.world.state.money.ownCash, 40);
    assert.equal(w1.world.state.money.allowanceCash, 40);
    assert.equal(w1.world.state.pendingPayments['pay-snap'].ownRefunded, 40);
    assert.equal(w1.world.state.pendingPayments['pay-snap'].allowanceRefunded, 40);
    await w1.world.stop();

    const w2 = await startWorld(dirA, now);
    writePending(dirA, 'ref-2.json', {
      id: 'ref-2', source: 'journey', kind: 'travel_refund', amount: 80,
      paymentRefs: [{ pendingId: 'pay-snap', ownPaid: 100, allowancePaid: 100 }],
    });
    await settle(w2.world);
    assert.equal(w2.world.state.money.ownCash, 80);
    assert.equal(w2.world.state.money.allowanceCash, 80);
    assert.equal(w2.world.state.pendingPayments['pay-snap'].totalRefunded, 160);
    await w2.world.stop();

    const w3 = await startWorld(dirA, now);
    writePending(dirA, 'ref-3.json', {
      id: 'ref-3', source: 'journey', kind: 'travel_refund', amount: 41,
      paymentRefs: [{ pendingId: 'pay-snap', ownPaid: 100, allowancePaid: 100 }],
    });
    await settle(w3.world);
    assert.equal(w3.world.state.money.ownCash, 80, 'third 41 over remaining 40 must be rejected');
    assert.equal(w3.world.state.money.allowanceCash, 80);
    assert.equal(pendingFile(dirA, 'failed', 'ref-3.json')?.failedReason, 'REFUND_EXCEEDS_AVAILABLE');
    await w3.world.stop();
  } finally {
    cleanupDir(dirA);
  }

  // B) 显式携带过时 Refunded=0：第一笔成功，第二笔即 PAYMENT_REF_CONFLICT（不静默忽略）
  const dirB = mkdtempSync(join(tmpdir(), 'life-clar-stale-'));
  try {
    const { world } = await startWorld(dirB, now);
    world.state.money.ownCash = 100;
    world.state.money.allowanceCash = 100;
    world.state.money.cash = 200;
    writePending(dirB, 'pay-stale.json', {
      id: 'pay-stale', source: 'journey', kind: 'travel_basic', scope: 'basic_living', amount: 200,
    });
    await settle(world);
    writePending(dirB, 'ref-stale-1.json', {
      id: 'ref-stale-1', source: 'journey', kind: 'travel_refund', amount: 80,
      paymentRefs: [{ pendingId: 'pay-stale', ownPaid: 100, allowancePaid: 100, ownRefunded: 0, allowanceRefunded: 0 }],
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 40);
    assert.equal(world.state.money.allowanceCash, 40);
    writePending(dirB, 'ref-stale-2.json', {
      id: 'ref-stale-2', source: 'journey', kind: 'travel_refund', amount: 80,
      paymentRefs: [{ pendingId: 'pay-stale', ownPaid: 100, allowancePaid: 100, ownRefunded: 0, allowanceRefunded: 0 }],
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 40, 'stale Refunded=0 snapshot must conflict');
    assert.equal(world.state.money.allowanceCash, 40);
    assert.equal(world.state.pendingPayments['pay-stale'].totalRefunded, 80);
    assert.equal(pendingFile(dirB, 'failed', 'ref-stale-2.json')?.failedReason, 'PAYMENT_REF_CONFLICT');
    await world.stop();
  } finally {
    cleanupDir(dirB);
  }

  // C) 二期 5 条硬约束：关闭态零变化/静态 ENV_PROMPT 不动；开启态 envPromptVars + pushDeferred 注入 5 条
  const dirC = mkdtempSync(join(tmpdir(), 'life-clar-rules-'));
  try {
    const off = await startWorld(dirC, now, { dlcCompanionEnabled: false });
    const varsOff = off.world.envPromptVars();
    assert.equal(Object.prototype.hasOwnProperty.call(varsOff, 'life.companionRules'), false, '关闭态不得新增动态变量');
    assert.equal(off.host.deferred.some((d) => d.spec?.type === 'life.companion_rules'), false, '关闭态不推送二期硬约束');
    await off.world.stop();

    const on = await startWorld(dirC, now, { dlcCompanionEnabled: true });
    const varsOn = on.world.envPromptVars();
    assert.equal(typeof varsOn['life.companionRules'], 'string');
    const lines = varsOn['life.companionRules'].split('\n').filter(Boolean);
    assert.equal(lines.length, 5, '开启态必须注入 5 条硬约束');
    lines.forEach((ln, idx) => assert.ok(ln.startsWith(`${idx + 1}. `), `hard rule #${idx + 1} numbering`));
    const addedKeys = Object.keys(varsOn).filter((k) => !(k in varsOff));
    assert.deepEqual(addedKeys, ['life.companionRules'], '关闭态零变化，开启只新增动态硬约束变量');
    assert.match(varsOn['life.companionRules'], /ownCash/);
    assert.match(varsOn['life.companionRules'], /7 天/);
    assert.match(varsOn['life.companionRules'], /6 项/);
    const ruleDeferred = on.host.deferred.find((d) => d.spec?.type === 'life.companion_rules');
    assert.ok(ruleDeferred, '开启态应通过 pushDeferred 注入动态硬约束');
    assert.equal(ruleDeferred.spec.senderKey, 'life:companion_rules:2026-12-10', '冷开 senderKey 日期须用注入逻辑日期');
    const rendered = ruleDeferred.spec.render().text;
    assert.equal(rendered.split('\n').filter((l) => /^\d\. /.test(l)).length, 5);

    // 热关：已排队的 spec.render() 必须失效返回空，不再排在关闭态注入；再热开时旧项仍失效、新事件正常
    const ruleCountBeforeClose = on.host.deferred.filter((d) => d.spec?.type === 'life.companion_rules').length;
    const closeRes = await on.world.panelInvoke('extensions', 'toggleDlcCompanion', [{ enabled: false }]);
    assert.equal(closeRes.ok, true);
    assert.equal(on.world.cfg.dlcCompanionEnabled, false);
    assert.equal(Object.prototype.hasOwnProperty.call(on.world.envPromptVars(), 'life.companionRules'), false);
    assert.equal(ruleDeferred.spec.render(), null, '热关后旧排队项迟到 render 不得返回规则');
    assert.equal(on.host.deferred.filter((d) => d.spec?.type === 'life.companion_rules').length, ruleCountBeforeClose, '关闭不得追加规则事件');

    const reopenRes = await on.world.panelInvoke('extensions', 'toggleDlcCompanion', [{ enabled: true }]);
    assert.equal(reopenRes.ok, true);
    const ruleEvents = on.host.deferred.filter((d) => d.spec?.type === 'life.companion_rules');
    assert.equal(ruleEvents.length, ruleCountBeforeClose + 1, '再热开应追加一条新规则事件');
    const freshSpec = ruleEvents[ruleEvents.length - 1].spec;
    assert.equal(freshSpec.senderKey, 'life:companion_rules:2026-12-10', '热开 senderKey 日期须与冷开同用注入逻辑日期');
    assert.equal(ruleDeferred.spec.render(), null, '旧代次排队项热开后仍应失效');
    const freshRender = freshSpec.render();
    assert.ok(freshRender && typeof freshRender.text === 'string');
    assert.equal(freshRender.text.split('\n').filter((l) => /^\d\. /.test(l)).length, 5);
    assert.equal(typeof on.world.envPromptVars()['life.companionRules'], 'string');

    const envMd = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8');
    assert.equal(envMd.includes('life.companionRules'), false, '静态 ENV_PROMPT.md 不得写入动态二期变量');
    assert.equal(envMd.includes('二期大 DLC 硬约束'), false, '静态 ENV_PROMPT.md 不得撑爆二期硬约束');
    await on.world.stop();
  } finally {
    cleanupDir(dirC);
  }
});

test('复验r1④P0：账本读取异常先中止不改不删旧账，释放后逐字节保留并精确重放单行；无旧账可初始化', async () => {
  const now = new Date('2026-12-10T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-r1-ledger-read-'));
  try {
    const { world } = await startWorld(dir, now);
    world.state.money.ownCash = 500;
    world.state.money.allowanceCash = 0;
    world.state.money.cash = 500;
    writePending(dir, 'pay-r.json', {
      id: 'pay-r', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 200,
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 300);
    const ledgerPath = join(dir, 'life-ledger.jsonl');
    const oldBytes = readFileSync(ledgerPath);
    const oldRows = readLedgerV2(dir, 100);
    assert.ok(oldRows.length >= 1);
    const bak = join(dir, 'life-ledger.jsonl.bak');
    renameSync(ledgerPath, bak);
    mkdirSync(ledgerPath); // 同名目录使账本读取失败（等价不可读）

    writePending(dir, 'ref-r.json', {
      id: 'ref-r', source: 'journey', kind: 'travel_refund', amount: 5,
      paymentRefs: [{ pendingId: 'pay-r' }],
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 300, '账本读取失败必须中止且零钱包变更');
    assert.equal(world.state.pendingPayments['pay-r'].ownRefunded, 0);
    assert.equal((world.state.processedRefundKeys ?? []).includes('ref-r'), false);
    assert.equal(existsSync(join(dir, 'life-pending', 'ref-r.json')), true, '原票必须保留');
    assert.equal(existsSync(join(dir, 'life-pending', 'done', 'ref-r.json')), false);
    assert.equal(existsSync(join(dir, 'life-pending', 'failed', 'ref-r.json')), false);
    assert.equal(existsSync(ledgerPath), true, '读取失败时不得删除/清空原账本路径');
    assert.ok(readFileSync(bak).equals(oldBytes), '原旧账备份逐字节不变');

    rmdirSync(ledgerPath);
    renameSync(bak, ledgerPath);
    await settle(world);
    assert.equal(world.state.money.ownCash, 305);
    assert.equal(world.state.pendingPayments['pay-r'].ownRefunded, 5);
    assert.equal(existsSync(join(dir, 'life-pending', 'done', 'ref-r.json')), true);
    const newBytes = readFileSync(ledgerPath);
    assert.ok(newBytes.length > oldBytes.length);
    assert.ok(newBytes.subarray(0, oldBytes.length).equals(oldBytes), '旧账前缀逐字节保留');
    const rowsAfter = readLedgerV2(dir, 100);
    assert.equal(rowsAfter.length, oldRows.length + 1);
    assert.equal(rowsAfter.filter((r) => r.id === 'pending-refund-ref-r').length, 1);
    await world.stop();
  } finally {
    cleanupDir(dir);
  }

  // 无旧账文件时正常初始化
  const dirFresh = mkdtempSync(join(tmpdir(), 'life-r1-ledger-init-'));
  try {
    const { world } = await startWorld(dirFresh, now);
    world.state.money.ownCash = 100;
    world.state.money.allowanceCash = 0;
    world.state.money.cash = 100;
    writePending(dirFresh, 'pay-init.json', {
      id: 'pay-init', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 10,
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 90);
    assert.equal(existsSync(join(dirFresh, 'life-ledger.jsonl')), true);
    assert.equal(readLedgerV2(dirFresh, 10).length, 1);
    await world.stop();
  } finally {
    cleanupDir(dirFresh);
  }
});

test('复验r1④：JSONL末行无换行补分隔符 5→6 可读；旧 life-spend 账本失败/保存失败回滚保票可重放', async () => {
  const now = new Date('2026-12-10T10:00:00+08:00');
  const entry = (id, amount) => ({
    id, ts: now.toISOString(), kind: 'expense', amount,
    source: 'test', payee: 't', note: 'n', account: 'own', ownDelta: -amount, allowanceDelta: 0,
    category: 'other', purpose: 'other',
  });
  // A) 直接账本：5 条合法行去掉末尾换行，再追加第 6 条仍逐行可解析
  const ledgerDir = mkdtempSync(join(tmpdir(), 'life-r1-nl-'));
  try {
    for (let i = 1; i <= 5; i += 1) {
      assert.equal(appendLedgerV2Strict(ledgerDir, entry(`nl-${i}`, i)).ok, true);
    }
    const ledgerFile = join(ledgerDir, 'life-ledger.jsonl');
    const raw5 = readFileSync(ledgerFile, 'utf8');
    assert.equal(raw5.endsWith('\n'), true);
    writeFileSync(ledgerFile, raw5.replace(/\n$/, ''), 'utf8');
    assert.equal(readLedgerV2(ledgerDir, 20).length, 5);
    const sixth = appendLedgerV2Strict(ledgerDir, entry('nl-6', 6));
    assert.equal(sixth.ok, true);
    assert.equal(sixth.written, true);
    const raw6 = readFileSync(ledgerFile, 'utf8');
    assert.equal(raw6.endsWith('\n'), true);
    const lines = raw6.split('\n').filter(Boolean);
    assert.equal(lines.length, 6);
    for (const line of lines) assert.doesNotThrow(() => JSON.parse(line));
    assert.equal(readLedgerV2(ledgerDir, 20).length, 6);
  } finally {
    cleanupDir(ledgerDir);
  }

  // B) world 新入口退款也能在无尾换行旧账后正确追加并重启可读
  const dirNl = mkdtempSync(join(tmpdir(), 'life-r1-world-nl-'));
  try {
    const { world } = await startWorld(dirNl, now);
    world.state.money.ownCash = 500;
    world.state.money.allowanceCash = 0;
    world.state.money.cash = 500;
    writePending(dirNl, 'pay-nl.json', {
      id: 'pay-nl', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 20,
    });
    await settle(world);
    const ledgerPath = join(dirNl, 'life-ledger.jsonl');
    const raw1 = readFileSync(ledgerPath, 'utf8');
    writeFileSync(ledgerPath, raw1.replace(/\n$/, ''), 'utf8');
    writePending(dirNl, 'ref-nl.json', {
      id: 'ref-nl', source: 'journey', kind: 'travel_refund', amount: 2,
      paymentRefs: [{ pendingId: 'pay-nl' }],
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 482);
    assert.equal(readLedgerV2(dirNl, 20).length, 2);
    await world.stop();
    const wReload = await startWorld(dirNl, now);
    assert.equal(readLedgerV2(dirNl, 20).length, 2);
    await wReload.world.stop();
  } finally {
    cleanupDir(dirNl);
  }

  // C) 旧 life-spend 账本路径为目录：中止不入账、不写回执、保票；恢复后精确重放账本单行
  const dirLeg = mkdtempSync(join(tmpdir(), 'life-r1-legacy-dir-'));
  try {
    const { world } = await startWorld(dirLeg, now);
    world.state.money.ownCash = 500;
    world.state.money.allowanceCash = 0;
    world.state.money.cash = 500;
    writePending(dirLeg, 'pay-k3.json', {
      id: 'pay-k3', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 200,
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 300);
    const ledgerPath = join(dirLeg, 'life-ledger.jsonl');
    const bak = join(dirLeg, 'life-ledger.jsonl.bak');
    const oldBytes = readFileSync(ledgerPath);
    renameSync(ledgerPath, bak);
    mkdirSync(ledgerPath);
    writeSpend(dirLeg, 'old-k.json', { id: 'old-k', kind: 'refund', ref: 'pay-k3', amount: 50, note: '旧入口退50' });
    await settle(world);
    assert.equal(world.state.money.ownCash, 300, '旧入口账本失败不得入账');
    assert.equal(world.state.pendingPayments['pay-k3'].ownRefunded, 0);
    assert.equal(existsSync(join(dirLeg, 'life-spend', 'old-k.json')), true, '旧票必须保留');
    const settledPath = join(dirLeg, 'life-spend-settled.json');
    if (existsSync(settledPath)) {
      const settled = JSON.parse(readFileSync(settledPath, 'utf8')).settled || [];
      assert.equal(settled.some((x) => x.id === 'old-k' && x.status === 'applied'), false, '失败不得写旧回执');
    }
    assert.equal(existsSync(ledgerPath), true, '不得删除旧账路径');

    rmdirSync(ledgerPath);
    renameSync(bak, ledgerPath);
    await settle(world);
    assert.equal(world.state.money.ownCash, 350);
    assert.equal(world.state.pendingPayments['pay-k3'].ownRefunded, 50);
    const newBytes = readFileSync(ledgerPath);
    assert.ok(newBytes.subarray(0, oldBytes.length).equals(oldBytes), '旧账逐字节保留');
    assert.equal(readLedgerV2(dirLeg, 100).filter((r) => r.id === 'spend-refund-old-k').length, 1);
    const settledAfter = JSON.parse(readFileSync(settledPath, 'utf8')).settled || [];
    assert.ok(settledAfter.some((x) => x.id === 'old-k' && x.status === 'applied'), '保存成功后写回执');
    await settle(world);
    assert.equal(world.state.money.ownCash, 350);
    assert.equal(readLedgerV2(dirLeg, 100).filter((r) => r.id === 'spend-refund-old-k').length, 1);
    await world.stop();
  } finally {
    cleanupDir(dirLeg);
  }

  // D) 旧 life-spend store.save 持续失败：回滚钱包/账本、不写终态回执、保票可重放
  const dirSave = mkdtempSync(join(tmpdir(), 'life-r1-legacy-save-'));
  try {
    const { world } = await startWorld(dirSave, now);
    world.state.money.ownCash = 500;
    world.state.money.allowanceCash = 0;
    world.state.money.cash = 500;
    writePending(dirSave, 'pay-k4.json', {
      id: 'pay-k4', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 200,
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 300);
    writeSpend(dirSave, 'old-k4.json', { id: 'old-k4', kind: 'refund', ref: 'pay-k4', amount: 50, note: '旧入口退50' });
    const realSave = world.store.save.bind(world.store);
    world.store.save = () => { throw new Error('persistent disk offline'); };
    await settle(world);
    assert.equal(world.state.money.ownCash, 300, 'save失败必须回滚旧入口钱包');
    assert.equal(world.state.pendingPayments['pay-k4'].ownRefunded, 0);
    assert.equal(readLedgerV2(dirSave, 100).some((r) => r.id === 'spend-refund-old-k4'), false);
    assert.equal(existsSync(join(dirSave, 'life-spend', 'old-k4.json')), true, '旧票保留');
    const settledPath2 = join(dirSave, 'life-spend-settled.json');
    if (existsSync(settledPath2)) {
      const settled = JSON.parse(readFileSync(settledPath2, 'utf8')).settled || [];
      assert.equal(settled.some((x) => x.id === 'old-k4' && x.status === 'applied'), false);
    }

    world.store.save = realSave;
    await settle(world);
    assert.equal(world.state.money.ownCash, 350);
    assert.equal(world.state.pendingPayments['pay-k4'].ownRefunded, 50);
    assert.equal(readLedgerV2(dirSave, 100).filter((r) => r.id === 'spend-refund-old-k4').length, 1);
    assert.ok((JSON.parse(readFileSync(settledPath2, 'utf8')).settled || []).some((x) => x.id === 'old-k4' && x.status === 'applied'));
    await world.stop();
  } finally {
    cleanupDir(dirSave);
  }
});

test('复验r1②：refPendingId 显式非法类型/纯空白/空串/null 整票拒退，省略契约仍通过', async () => {
  const now = new Date('2026-12-10T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-r1-refpid-'));
  try {
    const { world } = await startWorld(dir, now);
    world.state.money.ownCash = 500;
    world.state.money.allowanceCash = 0;
    world.state.money.cash = 500;
    writePending(dir, 'pay-p.json', {
      id: 'pay-p', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 10,
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 490);
    const cases = [
      ['ref-num', { refPendingId: 123 }],
      ['ref-space', { refPendingId: '   ' }],
      ['ref-obj', { refPendingId: { bad: true } }],
      ['ref-null', { refPendingId: null }],
      ['ref-empty', { refPendingId: '' }],
    ];
    for (const [id, extra] of cases) {
      writePending(dir, `${id}.json`, {
        id, source: 'journey', kind: 'travel_refund', amount: 1,
        paymentRefs: [{ pendingId: 'pay-p' }],
        ...extra,
      });
      await settle(world);
      assert.equal(world.state.money.ownCash, 490, `${id} must not refund`);
      assert.equal(world.state.money.allowanceCash, 0);
      assert.equal(world.state.pendingPayments['pay-p'].ownRefunded, 0);
      assert.equal(pendingFile(dir, 'failed', `${id}.json`)?.failedReason, 'INVALID_PAYMENT_REF', `${id} failure reason`);
    }

    // 合法省略 refPendingId（或显式 undefined）仍通过
    writePending(dir, 'ref-valid.json', {
      id: 'ref-valid', source: 'journey', kind: 'travel_refund', amount: 1,
      paymentRefs: [{ pendingId: 'pay-p' }],
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 491);
    assert.equal(world.state.pendingPayments['pay-p'].ownRefunded, 1);
    assert.equal(existsSync(join(dir, 'life-pending', 'done', 'ref-valid.json')), true);

    // 直接调用 wallet 同样拒绝数字/空白/null refPendingId
    const pendingPayments = world.state.pendingPayments;
    for (const bad of [123, '   ', null, '']) {
      const r = planBoundRefund({
        paymentRefs: [{ pendingId: 'pay-p' }],
        refPendingId: bad,
        pendingPayments,
        refundAmount: 1,
      });
      assert.equal(r.ok, false, `direct wallet refPendingId=${String(bad)}`);
      assert.equal(r.errorCode, 'INVALID_PAYMENT_REF');
    }
    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});

test('复验s1①：双故障（save EISDIR）新旧入口安全回滚，释放后推进60s/120s重放均只一笔退款', async () => {
  // A) 新 life-pending 入口
  let now = new Date('2026-12-01T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-s1-pending-'));
  try {
    const { world } = await startWorld(dir, () => now);
    world.state.money.ownCash = 500;
    world.state.money.allowanceCash = 0;
    world.state.money.cash = 500;
    writePending(dir, 'pay.json', {
      id: 'pay', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 200,
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 300);
    const ledgerPath = join(dir, 'life-ledger.jsonl');
    const oldBytes = readFileSync(ledgerPath);
    const oldRows = readLedgerV2(dir, 100);
    const stateTmpDir = join(dir, 'life-state.json.tmp');
    mkdirSync(stateTmpDir);

    writePending(dir, 'lock.json', {
      id: 'lock', source: 'journey', kind: 'travel_refund', amount: 5,
      paymentRefs: [{ pendingId: 'pay' }],
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 300);
    assert.equal(world.state.pendingPayments['pay'].ownRefunded, 0);
    assert.equal((world.state.processedRefundKeys ?? []).includes('lock'), false);
    assert.equal(existsSync(join(dir, 'life-pending', 'lock.json')), true);
    assert.equal(existsSync(join(dir, 'life-pending', 'done', 'lock.json')), false);
    assert.equal(existsSync(join(dir, 'life-pending', 'failed', 'lock.json')), false);
    assert.ok(readFileSync(ledgerPath).equals(oldBytes), 'save throw must safely restore original ledger');
    assert.equal(readLedgerV2(dir, 100).length, oldRows.length);

    rmdirSync(stateTmpDir);
    now = new Date(now.getTime() + 60_000);
    await settle(world);
    assert.equal(world.state.money.ownCash, 305);
    assert.equal(world.state.pendingPayments['pay'].ownRefunded, 5);
    assert.equal(existsSync(join(dir, 'life-pending', 'done', 'lock.json')), true);
    const afterBytes = readFileSync(ledgerPath);
    assert.ok(afterBytes.subarray(0, oldBytes.length).equals(oldBytes));
    assert.equal(readLedgerV2(dir, 100).length, oldRows.length + 1);
    assert.equal(readLedgerV2(dir, 100).filter((r) => r.id === 'pending-refund-lock').length, 1);
    await world.stop();

    // 重启并推进 +120s 再重放同票：无新行、无再退
    now = new Date(now.getTime() + 60_000);
    writePending(dir, 'lock.json', {
      id: 'lock', source: 'journey', kind: 'travel_refund', amount: 5,
      paymentRefs: [{ pendingId: 'pay' }],
    });
    const w2 = await startWorld(dir, () => now);
    await settle(w2.world);
    assert.equal(w2.world.state.money.ownCash, 305);
    assert.equal(w2.world.state.pendingPayments['pay'].ownRefunded, 5);
    assert.ok(readFileSync(ledgerPath).equals(afterBytes), 'second replay must not change ledger bytes');
    assert.equal(readLedgerV2(dir, 100).filter((r) => r.id === 'pending-refund-lock').length, 1);
    await w2.world.stop();
  } finally {
    cleanupDir(dir);
  }

  // B) 旧 life-spend 入口
  now = new Date('2026-12-01T10:00:00+08:00');
  const dir2 = mkdtempSync(join(tmpdir(), 'life-s1-legacy-'));
  try {
    const { world } = await startWorld(dir2, () => now);
    world.state.money.ownCash = 500;
    world.state.money.allowanceCash = 0;
    world.state.money.cash = 500;
    writePending(dir2, 'pay.json', {
      id: 'pay', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 200,
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 300);
    const ledgerPath = join(dir2, 'life-ledger.jsonl');
    const oldBytes = readFileSync(ledgerPath);
    const oldRows = readLedgerV2(dir2, 100);
    const stateTmpDir = join(dir2, 'life-state.json.tmp');
    mkdirSync(stateTmpDir);
    writeSpend(dir2, 'oldlock.json', { id: 'oldlock', kind: 'refund', ref: 'pay', amount: 5, note: '旧退5' });
    await settle(world);
    assert.equal(world.state.money.ownCash, 300);
    assert.equal(world.state.pendingPayments['pay'].ownRefunded, 0);
    assert.equal(existsSync(join(dir2, 'life-spend', 'oldlock.json')), true);
    assert.ok(readFileSync(ledgerPath).equals(oldBytes), 'legacy save throw must restore original ledger');
    const settledPath = join(dir2, 'life-spend-settled.json');
    if (existsSync(settledPath)) {
      const settled = JSON.parse(readFileSync(settledPath, 'utf8')).settled || [];
      assert.equal(settled.some((x) => x.id === 'oldlock' && x.status === 'applied'), false);
    }

    rmdirSync(stateTmpDir);
    now = new Date(now.getTime() + 60_000);
    await settle(world);
    assert.equal(world.state.money.ownCash, 305);
    assert.equal(world.state.pendingPayments['pay'].ownRefunded, 5);
    const afterBytes = readFileSync(ledgerPath);
    assert.ok(afterBytes.subarray(0, oldBytes.length).equals(oldBytes));
    assert.equal(readLedgerV2(dir2, 100).length, oldRows.length + 1);
    assert.equal(readLedgerV2(dir2, 100).filter((r) => r.id === 'spend-refund-oldlock').length, 1);
    assert.ok((JSON.parse(readFileSync(settledPath, 'utf8')).settled || []).some((x) => x.id === 'oldlock' && x.status === 'applied'));
    await world.stop();

    // 重启并推进 +120s 再结算（旧票仍在目录模拟对端未删）：无第二行
    now = new Date(now.getTime() + 60_000);
    const w2 = await startWorld(dir2, () => now);
    await settle(w2.world);
    assert.equal(w2.world.state.money.ownCash, 305);
    assert.equal(w2.world.state.pendingPayments['pay'].ownRefunded, 5);
    assert.ok(readFileSync(ledgerPath).equals(afterBytes), 'second legacy replay must not change ledger bytes');
    assert.equal(readLedgerV2(dir2, 100).filter((r) => r.id === 'spend-refund-oldlock').length, 1);
    await w2.world.stop();
  } finally {
    cleanupDir(dir2);
  }
});

test('复验s1②：残留同幂等键按语义（仅忽略ts）补齐不再追加；同键异额/异内容仍拒', async () => {
  const t0 = new Date('2026-12-01T10:00:00+08:00');
  const t60 = new Date(t0.getTime() + 60_000);
  const t120 = new Date(t0.getTime() + 120_000);

  // A) 直接账本：同 id 忽略 ts 语义相同幂等；异额/异 kind/异 note 冲突
  const ledgerDir = mkdtempSync(join(tmpdir(), 'life-s1-idem-'));
  try {
    const base = {
      id: 'base-1', ts: t0.toISOString(), kind: 'expense', amount: 1,
      source: 'test', payee: 't', note: 'base', account: 'own', ownDelta: -1, allowanceDelta: 0,
      category: 'other', purpose: 'other',
    };
    assert.equal(appendLedgerV2Strict(ledgerDir, base).ok, true);
    const resEntry = {
      id: 'res-1', ts: t0.toISOString(), kind: 'income', amount: 5,
      source: 'journey_refund', payee: '行程退差价', note: '退5', account: 'own',
      ownDelta: 5, allowanceDelta: 0, category: 'travel_basic', purpose: 'travel_refund',
    };
    const first = appendLedgerV2Strict(ledgerDir, resEntry);
    assert.equal(first.ok, true);
    assert.equal(first.written, true);
    assert.equal(typeof first.appended, 'string');
    const ledgerFile = join(ledgerDir, 'life-ledger.jsonl');
    const bytesAfterFirst = readFileSync(ledgerFile);
    const replay = appendLedgerV2Strict(ledgerDir, { ...resEntry, ts: t60.toISOString() });
    assert.equal(replay.ok, true);
    assert.equal(replay.written, false);
    assert.equal(replay.idempotent, true);
    assert.ok(readFileSync(ledgerFile).equals(bytesAfterFirst), 'semantic idempotent must not append');

    const badAmount = appendLedgerV2Strict(ledgerDir, { ...resEntry, ts: t120.toISOString(), amount: 6, ownDelta: 6 });
    assert.equal(badAmount.ok, false);
    assert.equal(badAmount.errorCode, 'LEDGER_ID_CONFLICT');
    const badKind = appendLedgerV2Strict(ledgerDir, { ...resEntry, ts: t120.toISOString(), kind: 'expense', ownDelta: -5 });
    assert.equal(badKind.ok, false);
    assert.equal(badKind.errorCode, 'LEDGER_ID_CONFLICT');
    const badNote = appendLedgerV2Strict(ledgerDir, { ...resEntry, ts: t120.toISOString(), note: '改写备注' });
    assert.equal(badNote.ok, false);
    assert.equal(badNote.errorCode, 'LEDGER_ID_CONFLICT');
    assert.ok(readFileSync(ledgerFile).equals(bytesAfterFirst), 'conflicts must not append');
    assert.equal(readLedgerV2(ledgerDir, 20).length, 2);
  } finally {
    cleanupDir(ledgerDir);
  }

  // B) 模拟 pending 回滚失败残留一行：重启后重放只补齐状态、不追加第二行
  const dirP = mkdtempSync(join(tmpdir(), 'life-s1-res-p-'));
  try {
    const w0 = await startWorld(dirP, t0);
    w0.world.state.money.ownCash = 500;
    w0.world.state.money.allowanceCash = 0;
    w0.world.state.money.cash = 500;
    writePending(dirP, 'pay.json', {
      id: 'pay', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 200,
    });
    await settle(w0.world);
    assert.equal(w0.world.state.money.ownCash, 300);
    await w0.world.stop();
    const residual = appendLedgerV2Strict(dirP, {
      id: 'pending-refund-lock', ts: t0.toISOString(), kind: 'income', amount: 5,
      source: 'journey', payee: '旅途退费', note: '行程退费原路退回', account: 'own',
      ownDelta: 5, allowanceDelta: 0, pendingId: 'lock', category: 'travel_basic', purpose: 'travel_refund',
    });
    assert.equal(residual.ok, true);
    assert.equal(residual.written, true);
    const ledgerPath = join(dirP, 'life-ledger.jsonl');
    const bytesWithResidual = readFileSync(ledgerPath);
    assert.equal(readLedgerV2(dirP, 100).length, 2);
    writePending(dirP, 'lock.json', {
      id: 'lock', source: 'journey', kind: 'travel_refund', amount: 5,
      paymentRefs: [{ pendingId: 'pay' }],
    });
    const w1 = await startWorld(dirP, t60);
    await settle(w1.world);
    assert.equal(w1.world.state.money.ownCash, 305, 'replay completes wallet despite residual ledger');
    assert.equal(w1.world.state.pendingPayments['pay'].ownRefunded, 5);
    assert.equal(existsSync(join(dirP, 'life-pending', 'done', 'lock.json')), true);
    assert.ok(readFileSync(ledgerPath).equals(bytesWithResidual), 'no second refund row on residual replay');
    assert.equal(readLedgerV2(dirP, 100).length, 2);
    await w1.world.stop();

    // +120s 再重放同票仍不增行
    writePending(dirP, 'lock.json', {
      id: 'lock', source: 'journey', kind: 'travel_refund', amount: 5,
      paymentRefs: [{ pendingId: 'pay' }],
    });
    const w2 = await startWorld(dirP, t120);
    await settle(w2.world);
    assert.equal(w2.world.state.money.ownCash, 305);
    assert.ok(readFileSync(ledgerPath).equals(bytesWithResidual));
    assert.equal(readLedgerV2(dirP, 100).length, 2);
    await w2.world.stop();
  } finally {
    cleanupDir(dirP);
  }

  // C) 模拟旧 life-spend 回滚失败残留一行：重放语义幂等补齐且不追加
  const dirL = mkdtempSync(join(tmpdir(), 'life-s1-res-l-'));
  try {
    const w0 = await startWorld(dirL, t0);
    w0.world.state.money.ownCash = 500;
    w0.world.state.money.allowanceCash = 0;
    w0.world.state.money.cash = 500;
    writePending(dirL, 'pay.json', {
      id: 'pay', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 200,
    });
    await settle(w0.world);
    await w0.world.stop();
    const residual = appendLedgerV2Strict(dirL, {
      id: 'spend-refund-oldlock', ts: t0.toISOString(), kind: 'income', amount: 5,
      source: 'journey_refund', payee: '行程退差价', note: '旧退5', account: 'own',
      ownDelta: 5, allowanceDelta: 0, ownAfter: 305, allowanceAfter: 0,
      category: 'travel_basic', purpose: 'travel_refund',
    });
    assert.equal(residual.ok, true);
    assert.equal(residual.written, true);
    const ledgerPath = join(dirL, 'life-ledger.jsonl');
    const bytesWithResidual = readFileSync(ledgerPath);
    writeSpend(dirL, 'oldlock.json', { id: 'oldlock', kind: 'refund', ref: 'pay', amount: 5, note: '旧退5' });
    const w1 = await startWorld(dirL, t60);
    await settle(w1.world);
    assert.equal(w1.world.state.money.ownCash, 305);
    assert.equal(w1.world.state.pendingPayments['pay'].ownRefunded, 5);
    assert.ok(readFileSync(ledgerPath).equals(bytesWithResidual), 'legacy residual replay must not append second row');
    assert.equal(readLedgerV2(dirL, 100).length, 2);
    assert.ok((JSON.parse(readFileSync(join(dirL, 'life-spend-settled.json'), 'utf8')).settled || []).some((x) => x.id === 'oldlock' && x.status === 'applied'));
    await w1.world.stop();

    // 旧票仍在目录，+120s 重启再结算不变
    const w2 = await startWorld(dirL, t120);
    await settle(w2.world);
    assert.equal(w2.world.state.money.ownCash, 305);
    assert.ok(readFileSync(ledgerPath).equals(bytesWithResidual));
    assert.equal(readLedgerV2(dirL, 100).length, 2);
    await w2.world.stop();
  } finally {
    cleanupDir(dirL);
  }
});

test('复验加固v1①：原地恢复仅截断到旧长度、不写回旧字节；ftruncate 失败保留原前缀与票并重放幂等（新旧入口）', async () => {
  const t0 = new Date('2026-12-01T10:00:00+08:00');
  const origTrunc = fs.ftruncateSync;
  const origWrite = fs.writeSync;
  const runCase = async (kind, injectTruncFail) => {
    const dir = mkdtempSync(join(tmpdir(), `life-hard-${kind}-${injectTruncFail ? 'fail' : 'ok'}-`));
    const warnings = [];
    const host = makeHost();
    host.log = {
      ...host.log,
      warn: (...a) => warnings.push(a.join(' ')),
      error: (...a) => warnings.push(a.join(' ')),
    };
    let now = new Date(t0.getTime());
    const { world } = await startWorld(dir, () => now, {}, host);
    try {
      world.state.money.ownCash = 500;
      world.state.money.allowanceCash = 0;
      world.state.money.cash = 500;
      writePending(dir, 'pay.json', {
        id: 'pay', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 200,
      });
      await settle(world);
      assert.equal(world.state.money.ownCash, 300);
      const ledgerPath = join(dir, 'life-ledger.jsonl');
      const oldBytes = readFileSync(ledgerPath);
      const oldRows = readLedgerV2(dir, 100);
      const tmpDir = join(dir, 'life-state.json.tmp');
      mkdirSync(tmpDir);
      if (kind === 'pending') {
        writePending(dir, 'lock.json', {
          id: 'lock', source: 'journey', kind: 'travel_refund', amount: 5,
          paymentRefs: [{ pendingId: 'pay' }],
        });
      } else {
        writeSpend(dir, 'oldlock.json', { id: 'oldlock', kind: 'refund', ref: 'pay', amount: 5, note: '旧退5' });
      }
      const refundRowId = kind === 'pending' ? 'pending-refund-lock' : 'spend-refund-oldlock';
      const truncLens = [];
      const writeCalls = [];
      let failLeft = injectTruncFail ? 1 : 0;
      fs.ftruncateSync = (fd, len) => {
        truncLens.push(Number(len));
        if (failLeft > 0) {
          failLeft -= 1;
          throw Object.assign(new Error('injected ftruncate EIO'), { code: 'EIO' });
        }
        return origTrunc(fd, len);
      };
      fs.writeSync = (...args) => {
        writeCalls.push(args);
        return origWrite(...args);
      };
      syncBuiltinESMExports();
      try {
        await settle(world);
      } finally {
        fs.ftruncateSync = origTrunc;
        fs.writeSync = origWrite;
        syncBuiltinESMExports();
      }
      assert.ok(truncLens.length >= 1, `${kind}/${injectTruncFail}: 必须走到原地截断路径`);
      assert.ok(truncLens.every((n) => n > 0), `${kind}: 绝不能以 0 作为截断长度，实际 ${JSON.stringify(truncLens)}`);
      assert.ok(truncLens.includes(oldBytes.length), `${kind}: 截断长度必须等于 oldBytes.length=${oldBytes.length}，实际 ${JSON.stringify(truncLens)}`);
      assert.equal(writeCalls.length, 0, `${kind}: 不得再调用 writeSync 写回旧字节`);
      // 两种结果共同点：钱包回滚、票未归档
      assert.equal(world.state.money.ownCash, 300);
      assert.equal(world.state.pendingPayments['pay'].ownRefunded, 0);
      assert.equal((world.state.processedRefundKeys ?? []).includes(kind === 'pending' ? 'lock' : 'oldlock'), false);
      if (kind === 'pending') {
        assert.equal(existsSync(join(dir, 'life-pending', 'lock.json')), true, '原票保留');
        assert.equal(existsSync(join(dir, 'life-pending', 'done', 'lock.json')), false);
        assert.equal(existsSync(join(dir, 'life-pending', 'failed', 'lock.json')), false);
      } else {
        assert.equal(existsSync(join(dir, 'life-spend', 'oldlock.json')), true, '旧原票保留');
      }
      const bytesAfterFail = readFileSync(ledgerPath);
      if (!injectTruncFail) {
        assert.ok(bytesAfterFail.equals(oldBytes), '原地恢复成功必须逐字节回到旧前缀');
        assert.ok(warnings.some((w) => w.includes('已安全回滚')), `恢复成功日志须诚实：${warnings.join(' | ')}`);
      } else {
        assert.ok(bytesAfterFail.length > oldBytes.length && bytesAfterFail.length > 0, '截断失败后账本绝不能为 0，原前缀+本次追加完整保留');
        assert.ok(bytesAfterFail.subarray(0, oldBytes.length).equals(oldBytes), '旧前缀必须逐字节完整保留');
        const rows = readLedgerV2(dir, 100);
        assert.equal(rows.length, oldRows.length + 1, '残留恰好一行本次追加');
        assert.equal(rows.filter((r) => r.id === refundRowId).length, 1);
        assert.ok(warnings.some((w) => w.includes('residual=true') && w.includes('原票保留')), `residual 日志须诚实说明原票保留：${warnings.join(' | ')}`);
        assert.equal(warnings.some((w) => w.includes('已安全回滚')), false, 'residual 时不得声称安全回滚');
      }
      // 解除 save 故障后 +60s 重放：恰好补 1 次，旧前缀不变，仅一笔退款
      rmdirSync(tmpDir);
      now = new Date(now.getTime() + 60_000);
      await settle(world);
      assert.equal(world.state.money.ownCash, 305, '+60s 重放恰好退款 1 次');
      assert.equal(world.state.pendingPayments['pay'].ownRefunded, 5);
      if (kind === 'pending') {
        assert.equal(existsSync(join(dir, 'life-pending', 'done', 'lock.json')), true);
      } else {
        const settledLegacy = JSON.parse(readFileSync(join(dir, 'life-spend-settled.json'), 'utf8')).settled || [];
        assert.ok(settledLegacy.some((x) => x.id === 'oldlock' && x.status === 'applied'));
      }
      const bytesAfterReplay = readFileSync(ledgerPath);
      assert.ok(bytesAfterReplay.subarray(0, oldBytes.length).equals(oldBytes), '+60s 重放后旧前缀逐字节不变');
      assert.equal(readLedgerV2(dir, 100).length, oldRows.length + 1, '账本仅多一笔退款记录');
      assert.equal(readLedgerV2(dir, 100).filter((r) => r.id === refundRowId).length, 1);
      await world.stop();

      // +120s 重启并重放同票：不重复退款、不新增退款行、旧前缀不变
      now = new Date(now.getTime() + 60_000);
      if (kind === 'pending') {
        writePending(dir, 'lock.json', {
          id: 'lock', source: 'journey', kind: 'travel_refund', amount: 5,
          paymentRefs: [{ pendingId: 'pay' }],
        });
      } else {
        writeSpend(dir, 'oldlock.json', { id: 'oldlock', kind: 'refund', ref: 'pay', amount: 5, note: '旧退5' });
      }
      const { world: w2 } = await startWorld(dir, () => now, {}, makeHost());
      await settle(w2);
      assert.equal(w2.state.money.ownCash, 305, '+120s 重放不得重复退款');
      assert.ok(readFileSync(ledgerPath).equals(bytesAfterReplay), '+120s 重放账本逐字节不变');
      assert.equal(readLedgerV2(dir, 100).length, oldRows.length + 1);
      assert.equal(readLedgerV2(dir, 100).filter((r) => r.id === refundRowId).length, 1);
      await w2.stop();
    } finally {
      cleanupDir(dir);
    }
  };
  try {
    await runCase('pending', false);
    await runCase('pending', true);
    await runCase('legacy', false);
    await runCase('legacy', true);
  } finally {
    fs.ftruncateSync = origTrunc;
    fs.writeSync = origWrite;
    syncBuiltinESMExports();
  }
});

test('复验加固v1②：残留后同键换 paymentRefs p→q 冲突回滚不记到 q；原分配重放幂等单行', async () => {
  const t0 = new Date('2026-12-01T10:00:00+08:00');
  const origTrunc = fs.ftruncateSync;
  const origWrite = fs.writeSync;
  const dir = mkdtempSync(join(tmpdir(), 'life-hard-bind-'));
  const dirLedger = mkdtempSync(join(tmpdir(), 'life-hard-bind-ledger-'));
  try {
    const warnings = [];
    const host = makeHost();
    host.log = {
      ...host.log,
      warn: (...a) => warnings.push(a.join(' ')),
      error: (...a) => warnings.push(a.join(' ')),
    };
    let now = new Date(t0.getTime());
    const { world } = await startWorld(dir, () => now, {}, host);
    world.state.money.ownCash = 1000;
    world.state.money.allowanceCash = 0;
    world.state.money.cash = 1000;
    writePending(dir, 'payp.json', { id: 'payp', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 200 });
    await settle(world);
    writePending(dir, 'payq.json', { id: 'payq', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 200 });
    await settle(world);
    assert.equal(world.state.money.ownCash, 600);
    const ledgerPath = join(dir, 'life-ledger.jsonl');
    const oldBytes = readFileSync(ledgerPath);
    const tmpDir = join(dir, 'life-state.json.tmp');
    mkdirSync(tmpDir);
    writePending(dir, 'lock.json', {
      id: 'lock', source: 'journey', kind: 'travel_refund', amount: 5,
      paymentRefs: [{ pendingId: 'payp' }],
    });
    // 注入 ftruncate 失败一次：残留已绑定 p 分账的 pending-refund-lock 行，原票保留
    let failLeft = 1;
    fs.ftruncateSync = (fd, len) => {
      if (failLeft > 0) {
        failLeft -= 1;
        throw Object.assign(new Error('injected ftruncate EIO'), { code: 'EIO' });
      }
      return origTrunc(fd, len);
    };
    fs.writeSync = origWrite;
    syncBuiltinESMExports();
    try {
      await settle(world);
    } finally {
      fs.ftruncateSync = origTrunc;
      syncBuiltinESMExports();
    }
    rmdirSync(tmpDir);
    assert.equal(world.state.money.ownCash, 600);
    const residualRow = readLedgerV2(dir, 100).find((r) => r.id === 'pending-refund-lock');
    assert.ok(residualRow, '残留退款行应存在');
    assert.equal(typeof residualRow.refundBinding, 'string');
    assert.ok(residualRow.refundBinding.length > 0, '新退款账本行必须写入确定性 refundBinding');
    const bytesResidual = readFileSync(ledgerPath);
    assert.ok(bytesResidual.length > oldBytes.length);
    assert.equal(readLedgerV2(dir, 100).filter((r) => r.id === 'pending-refund-lock').length, 1);

    // 同键换 paymentRefs p→q：binding 不同 → LEDGER_ID_CONFLICT，整票回滚
    writePending(dir, 'lock.json', {
      id: 'lock', source: 'journey', kind: 'travel_refund', amount: 5,
      paymentRefs: [{ pendingId: 'payq' }],
    });
    const warnMark = warnings.length;
    await settle(world);
    assert.equal(world.state.money.ownCash, 600, '换 q 后不得把已退记到 q');
    assert.equal(world.state.pendingPayments['payp'].ownRefunded, 0);
    assert.equal(world.state.pendingPayments['payq'].ownRefunded, 0);
    assert.equal(world.state.spendApplied.includes('lock'), false);
    assert.equal((world.state.processedRefundKeys ?? []).includes('lock'), false);
    assert.equal(existsSync(join(dir, 'life-pending', 'lock.json')), true, '冲突后票保留可恢复');
    assert.equal(existsSync(join(dir, 'life-pending', 'done', 'lock.json')), false);
    assert.equal(existsSync(join(dir, 'life-pending', 'failed', 'lock.json')), false);
    assert.ok(readFileSync(ledgerPath).equals(bytesResidual), '冲突不得改写账本或追加第二行');
    assert.equal(readLedgerV2(dir, 100).filter((r) => r.id === 'pending-refund-lock').length, 1);
    assert.ok(warnings.slice(warnMark).some((w) => w.includes('LEDGER_ID_CONFLICT')), `应明确记录 LEDGER_ID_CONFLICT：${warnings.slice(warnMark).join(' | ')}`);

    // 还原原分配 p：重放成功并复用残留单行（仅 1 笔退款）
    writePending(dir, 'lock.json', {
      id: 'lock', source: 'journey', kind: 'travel_refund', amount: 5,
      paymentRefs: [{ pendingId: 'payp' }],
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 605);
    assert.equal(world.state.pendingPayments['payp'].ownRefunded, 5);
    assert.equal(world.state.pendingPayments['payq'].ownRefunded, 0);
    assert.equal(existsSync(join(dir, 'life-pending', 'done', 'lock.json')), true);
    assert.ok(readFileSync(ledgerPath).equals(bytesResidual), '原分配重放幂等单行，残留行直接复用');
    assert.equal(readLedgerV2(dir, 100).filter((r) => r.id === 'pending-refund-lock').length, 1);
    await world.stop();

    // +120s 重启重放同票：不新增第二行退款、不再扣
    now = new Date(now.getTime() + 120_000);
    writePending(dir, 'lock.json', {
      id: 'lock', source: 'journey', kind: 'travel_refund', amount: 5,
      paymentRefs: [{ pendingId: 'payp' }],
    });
    const { world: w2 } = await startWorld(dir, () => now, {}, makeHost());
    await settle(w2);
    assert.equal(w2.state.money.ownCash, 605);
    assert.ok(readFileSync(ledgerPath).equals(bytesResidual));
    assert.equal(readLedgerV2(dir, 100).filter((r) => r.id === 'pending-refund-lock').length, 1);
    await w2.stop();

    // 账本语义直接验证：同 id 不同 refundBinding 冲突；同 binding 仅换 ts 幂等
    const baseRow = {
      id: 'rb-direct-1', ts: t0.toISOString(), kind: 'income', amount: 5,
      source: 'journey', payee: '旅途退费', note: 'n', account: 'own', ownDelta: 5, allowanceDelta: 0,
      category: 'travel_basic', purpose: 'travel_refund', refundBinding: 'rb1:aaa',
    };
    const first = appendLedgerV2Strict(dirLedger, baseRow);
    assert.equal(first.ok, true);
    assert.equal(first.written, true);
    const conflict = appendLedgerV2Strict(dirLedger, {
      ...baseRow, refundBinding: 'rb1:bbb', ts: new Date(t0.getTime() + 60_000).toISOString(),
    });
    assert.equal(conflict.ok, false);
    assert.equal(conflict.errorCode, 'LEDGER_ID_CONFLICT');
    const idem = appendLedgerV2Strict(dirLedger, {
      ...baseRow, ts: new Date(t0.getTime() + 120_000).toISOString(),
    });
    assert.equal(idem.ok, true);
    assert.equal(idem.written, false);
    assert.equal(idem.idempotent, true);
  } finally {
    fs.ftruncateSync = origTrunc;
    fs.writeSync = origWrite;
    syncBuiltinESMExports();
    cleanupDir(dir);
    cleanupDir(dirLedger);
  }
});

test('复验加固v1③（P0）：同批首票 save 失败回滚后，后票终态写入当下 state；崩溃/跨 130 笔后仍补回执解锁且单次扣费', async () => {
  const t0 = new Date('2026-12-01T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-hard-batch-'));
  const dirOrd = mkdtempSync(join(tmpdir(), 'life-hard-batch-ord-'));
  try {
    // A) 主场景：同批 a(1 元) 首票 store.save 单次失败 + b(50 元普通票) 保存后回执写出前崩溃
    let now = new Date(t0.getTime());
    const warnings = [];
    const host = makeHost();
    host.log = {
      ...host.log,
      warn: (...a) => warnings.push(a.join(' ')),
      error: (...a) => warnings.push(a.join(' ')),
    };
    const { world } = await startWorld(dir, () => now, {}, host);
    world.state.money.ownCash = 1000;
    world.state.money.allowanceCash = 0;
    world.state.money.cash = 1000;
    writePending(dir, 'a.json', {
      id: 'a', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 1, note: '首票1元',
    });
    writePending(dir, 'b.json', {
      id: 'b', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 50,
      note: '换房补差 50', stayKey: 'stay-b', changeVersion: 2, nightDateKeys: ['2026-12-06', '2026-12-07'],
    });
    const realSave = world.store.save.bind(world.store);
    let failedFirst = false;
    world.store.save = (s) => {
      if (!failedFirst && s.pendingReceiptRecords && s.pendingReceiptRecords.a) {
        failedFirst = true;
        throw new Error('fail first save');
      }
      return realSave(s);
    };
    globalThis.__lifeCrashAfterSavePendingId = 'b';
    globalThis.__lifeCrashAfterSaveFired = false;
    try {
      await settle(world);
      assert.equal(globalThis.__lifeCrashAfterSaveFired, true, '后票保存后、回执写出前必须触发崩溃注入点');
    } finally {
      world.store.save = realSave;
      delete globalThis.__lifeCrashAfterSavePendingId;
      delete globalThis.__lifeCrashAfterSaveFired;
    }
    const ledgerPath = join(dir, 'life-ledger.jsonl');
    const diskCrash = JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
    assert.equal(diskCrash.money.ownCash, 950, '崩点仅后票 50 扣款成功（首票已回滚）');
    assert.equal(diskCrash.money.cash, 950);
    assert.ok(diskCrash.pendingReceiptRecords && diskCrash.pendingReceiptRecords.b, '后票终态必须写入当下 state 并落盘');
    assert.equal(diskCrash.pendingReceiptRecords.b.status, 'applied');
    assert.equal(diskCrash.pendingReceiptRecords.b.archived, false);
    assert.equal(diskCrash.pendingReceiptRecords.b.stayKey, 'stay-b');
    assert.equal(diskCrash.pendingReceiptRecords.b.changeVersion, 2);
    assert.equal(diskCrash.pendingReceiptRecords.b.ownPaid, 50);
    assert.equal(diskCrash.pendingReceiptRecords.a, undefined, '首票 save 失败已回滚，不得写入终态');
    assert.equal(diskCrash.spendApplied.includes('b'), true);
    assert.equal(diskCrash.spendApplied.includes('a'), false);
    assert.equal(pendingFile(dir, 'receipts', 'b.json'), null, '崩点回执文件尚未写出');
    assert.equal(pendingFile(dir, 'receipts', 'a.json'), null);
    assert.equal(existsSync(join(dir, 'life-pending', 'a.json')), true);
    assert.equal(existsSync(join(dir, 'life-pending', 'b.json')), true);
    const crashRows = readLedgerV2(dir, 100);
    assert.equal(crashRows.filter((r) => r.id === 'pending-out-b').length, 1);
    assert.equal(crashRows.filter((r) => r.id === 'pending-out-a').length, 0, '首票回滚必须撤销账本行');
    await world.stop();

    // 暂移后票，重启清理首票并穿插 130 笔其它票（跨 120 裁切窗口）
    renameSync(join(dir, 'life-pending', 'b.json'), join(dir, 'life-pending', 'b.json.hold'));
    const { world: w1 } = await startWorld(dir, () => now, {}, makeHost());
    for (let i = 0; i < 130; i += 1) {
      writePending(dir, `fill-${String(i).padStart(3, '0')}.json`, {
        id: `fill-${i}`, source: 'journey', kind: 'travel_basic', scope: 'own_only',
        amount: 1, note: `其它票-${i}`,
      });
    }
    await settle(w1);
    assert.equal(w1.state.money.ownCash, 819, '首票 1 + 130 笔 1 元正常结算');
    assert.equal(existsSync(join(dir, 'life-pending', 'b.json')), false);
    assert.ok(readDiskState(dir).pendingReceiptRecords.b, '跨 130 笔后未归档终态仍保留');
    await w1.stop();

    // 还回后票并重启重扫两次：补写回执、归档 done、只扣一次、不新增第二行
    renameSync(join(dir, 'life-pending', 'b.json.hold'), join(dir, 'life-pending', 'b.json'));
    now = new Date(now.getTime() + 120_000);
    const { world: w2 } = await startWorld(dir, () => now, {}, makeHost());
    await settle(w2);
    await settle(w2);
    assert.equal(w2.state.money.ownCash, 819, '后票重扫绝不得二次扣款（总计 1000-50-1-130）');
    const receiptB = pendingFile(dir, 'receipts', 'b.json');
    assert.ok(receiptB, '后票终态回执必须成功补写');
    assert.equal(receiptB.status, 'applied');
    assert.equal(receiptB.ownPaid, 50);
    assert.equal(receiptB.stayKey, 'stay-b');
    assert.equal(receiptB.changeVersion, 2);
    assert.equal(existsSync(join(dir, 'life-pending', 'b.json')), false);
    assert.equal(existsSync(join(dir, 'life-pending', 'done', 'b.json')), true, '后票归档 done');
    assert.equal(existsSync(join(dir, 'life-pending', 'done', 'a.json')), true, '首票也已归档 done');
    const receiptsA = pendingFile(dir, 'receipts', 'a.json');
    assert.ok(receiptsA && receiptsA.status === 'applied');
    const diskFinal = readDiskState(dir);
    assert.equal(diskFinal.pendingReceiptRecords.b.archived, true);
    assert.equal(diskFinal.pendingReceiptRecords.a.archived, true);
    const finalRows = readLedgerV2(dir, 1000);
    assert.equal(finalRows.filter((r) => r.id === 'pending-out-b').length, 1, '后票账本只能 1 行');
    assert.equal(finalRows.filter((r) => r.id === 'pending-out-a').length, 1);
    assert.equal(finalRows.filter((r) => r.id === 'pending-out-fill-0').length, 1);
    await w2.stop();

    // 退款重放不新增第二行、不重复退
    now = new Date(now.getTime() + 60_000);
    writePending(dir, 'ref-b.json', {
      id: 'ref-b', source: 'journey', kind: 'travel_refund', amount: 10,
      paymentRefs: [{ pendingId: 'b' }], note: '退差价 10',
    });
    const { world: w3 } = await startWorld(dir, () => now, {}, makeHost());
    await settle(w3);
    assert.equal(w3.state.money.ownCash, 829);
    const refundRows1 = readLedgerV2(dir, 1000).filter((r) => r.id === 'pending-refund-ref-b');
    assert.equal(refundRows1.length, 1);
    const bytesAfterRefund = readFileSync(ledgerPath);
    await settle(w3);
    assert.equal(w3.state.money.ownCash, 829);
    assert.ok(readFileSync(ledgerPath).equals(bytesAfterRefund), '退款重放不得新增第二行');
    await w3.stop();
    now = new Date(now.getTime() + 60_000);
    writePending(dir, 'ref-b.json', {
      id: 'ref-b', source: 'journey', kind: 'travel_refund', amount: 10,
      paymentRefs: [{ pendingId: 'b' }], note: '退差价 10',
    });
    const { world: w4 } = await startWorld(dir, () => now, {}, makeHost());
    await settle(w4);
    assert.equal(w4.state.money.ownCash, 829, '+120s 重放退款不得重复退');
    assert.ok(readFileSync(ledgerPath).equals(bytesAfterRefund));
    assert.equal(readLedgerV2(dir, 1000).filter((r) => r.id === 'pending-refund-ref-b').length, 1);
    await w4.stop();

    // B) 普通 50 票同批首票单次失败对照：两票都须正确结算并写入当下终态表
    now = new Date(t0.getTime());
    const { world: wOrd } = await startWorld(dirOrd, () => now, {}, makeHost());
    wOrd.state.money.ownCash = 1000;
    wOrd.state.money.allowanceCash = 0;
    wOrd.state.money.cash = 1000;
    writePending(dirOrd, 'a.json', {
      id: 'a', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 1, note: '首票1元',
    });
    writePending(dirOrd, 'b.json', {
      id: 'b', source: 'journey', kind: 'travel_basic', scope: 'own_only', amount: 50, note: '普通50票',
    });
    const realSaveOrd = wOrd.store.save.bind(wOrd.store);
    let failedOrdOnce = false;
    wOrd.store.save = (s) => {
      if (!failedOrdOnce && s.pendingReceiptRecords && s.pendingReceiptRecords.a) {
        failedOrdOnce = true;
        throw new Error('fail first save');
      }
      return realSaveOrd(s);
    };
    await settle(wOrd);
    wOrd.store.save = realSaveOrd;
    assert.equal(wOrd.state.money.ownCash, 950, '普通 50 票正常保存并扣款 1 次');
    assert.equal(pendingFile(dirOrd, 'receipts', 'b.json')?.status, 'applied');
    assert.equal(existsSync(join(dirOrd, 'life-pending', 'done', 'b.json')), true);
    const diskOrd = readDiskState(dirOrd);
    assert.ok(diskOrd.pendingReceiptRecords.b, '后票终态必须归属当下 state，不能写进脱离旧缓存');
    assert.equal(diskOrd.pendingReceiptRecords.b.archived, true);
    assert.equal(diskOrd.spendApplied.includes('a'), false, '首票失败已回滚');
    await settle(wOrd);
    assert.equal(wOrd.state.money.ownCash, 949, '重扫补齐首票 1 元，不再重扣 50');
    assert.equal(pendingFile(dirOrd, 'receipts', 'a.json')?.status, 'applied');
    assert.equal(existsSync(join(dirOrd, 'life-pending', 'done', 'a.json')), true);
    const ordRows = readLedgerV2(dirOrd, 100);
    assert.equal(ordRows.filter((r) => r.id === 'pending-out-b').length, 1);
    assert.equal(ordRows.filter((r) => r.id === 'pending-out-a').length, 1);
    await wOrd.stop();
  } finally {
    delete globalThis.__lifeCrashAfterSavePendingId;
    delete globalThis.__lifeCrashAfterSaveFired;
    cleanupDir(dir);
    cleanupDir(dirOrd);
  }
});
