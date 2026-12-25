import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld, LIFE_DESCRIBE } from '../src/world.ts';
// 三期（career_phase3）默认关闭：既有 26 工具契约按关闭态比对
const DESCRIBE_TOOLS_DLC3_OFF = LIFE_DESCRIBE.tools.filter((t) => t.optionalDlc !== 'career_phase3');
import {
  freshState, advance, applyAct, resolveSleepArbitrationSlice, computeHomeNightDecayRelief,
  TRAVEL_SLEEP_TTL_MS,
} from '../src/state.ts';
import { ingestJourneyReturnBundles, normalizeReturnBundles, unpackJourneyItem } from '../src/journey-unpack.ts';

function estTokens(s) {
  let nonAscii = 0;
  let ascii = 0;
  for (const ch of s) {
    if (ch.codePointAt(0) > 0x7f) nonAscii++;
    else ascii++;
  }
  return Math.round(nonAscii * 0.7 + ascii * 0.28);
}

function cleanupDir(dir) {
  rmSync(dir, { recursive: true, force: true });
}

function makeHost(extra = {}) {
  const pushed = [];
  const deferred = [];
  return {
    pushed,
    deferred,
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e, opts) => {
      const env = { ...e, ...(opts ? { trigger: opts.trigger } : {}), cursor: pushed.length + 1 };
      pushed.push(env);
      return env;
    },
    pushDeferred: (spec, opts) => { deferred.push({ spec, opts }); },
    store: {},
    drainPendingEvents: async () => [],
    ...extra,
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

function readDiskState(dir) {
  return JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
}

function readReceipt(dir, id) {
  const p = join(dir, 'life-pending', 'receipts', `${id}.json`);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
}

async function settleViaStatus(world) {
  const tool = world.tools().find((t) => t.name === 'life_status');
  return tool.handler({});
}

async function settleQuiet(world) {
  try { await settleViaStatus(world); } catch (e) {
    if (!String(e?.message || '').includes('SIMULATED_CRASH_AFTER_SAVE')) throw e;
    return e;
  }
  return null;
}

test('判据1：终态回执同次存盘 + 断点补写 + 跨 120 条恢复 + 补偿重放幂等 + 重启持久', async () => {
  const now = new Date('2026-12-10T10:00:00+08:00');
  const loaderUrl = 'file:///E:/Coopanion/resources/app/node_modules/tsx/dist/loader.mjs';
  const crashScript = fileURLToPath(new URL('./fixtures/dlc2-37-crash.mjs', import.meta.url));
  const dirProc = mkdtempSync(join(tmpdir(), 'life-dlc2-37-crashproc-'));
  try {
    // 真实子进程崩溃：store.save() 成功写出 pendingReceiptRecords 后立刻 exit(1)，回执尚未写出
    const crashedProc = spawnSync(
      process.execPath,
      ['--import', loaderUrl, crashScript, dirProc, 'crash-proc-50'],
      { encoding: 'utf8' },
    );
    assert.equal(crashedProc.status, 1, `子进程应以 1 崩溃退出：${crashedProc.stderr}`);
    const procDisk = readDiskState(dirProc);
    assert.equal(procDisk.money.ownCash, 950, '子进程崩溃前只扣一次 50');
    assert.equal(procDisk.pendingReceiptRecords['crash-proc-50'].status, 'applied');
    assert.equal(procDisk.pendingReceiptRecords['crash-proc-50'].archived, false);
    assert.equal(procDisk.pendingReceiptRecords['crash-proc-50'].stayKey, 'stay-proc');
    assert.equal(readReceipt(dirProc, 'crash-proc-50'), null, '崩溃点回执尚未写出');
    assert.equal(existsSync(join(dirProc, 'life-pending', 'crash-proc-50.json')), true, '原票仍在 life-pending 待重扫');
    // 新进程重启 LifeWorld：只凭磁盘终态幂等补写回执再归档，绝不二次扣款
    const { world: wProc } = await startWorld(dirProc, now);
    await settleQuiet(wProc);
    const procRec = readReceipt(dirProc, 'crash-proc-50');
    assert.ok(procRec, '真实崩溃重启后补写 receipts/crash-proc-50.json 成功');
    assert.equal(procRec.status, 'applied');
    assert.equal(procRec.ownPaid, 50);
    assert.equal(procRec.nightShares['2026-12-06'].ownPaid, 25);
    assert.equal(procRec.nightShares['2026-12-07'].ownPaid, 25);
    assert.equal(readDiskState(dirProc).money.ownCash, 950, '真实崩溃重启恢复后不得二次扣款');
    assert.equal(existsSync(join(dirProc, 'life-pending', 'crash-proc-50.json')), false);
    assert.equal(existsSync(join(dirProc, 'life-pending', 'done', 'crash-proc-50.json')), true);
    await wProc.stop();
  } finally {
    cleanupDir(dirProc);
  }
  const dir = mkdtempSync(join(tmpdir(), 'life-dlc2-37-receipts-'));
  try {
    const { world } = await startWorld(dir, now);
    world.state.money.ownCash = 1000;
    world.state.money.allowanceCash = 0;
    world.state.money.cash = 1000;

    // 普通补款 50：store.save 成功后、receipts/crash-50.json 写出前模拟崩溃
    writePending(dir, 'crash-50.json', {
      id: 'crash-50', source: 'journey', kind: 'travel_basic', scope: 'own_only',
      amount: 50, note: '换房补差 50', stayKey: 'stay-1', changeVersion: 2,
      nightDateKeys: ['2026-12-06', '2026-12-07'],
    });
    globalThis.__lifeCrashAfterSavePendingId = 'crash-50';
    globalThis.__lifeCrashAfterSaveFired = false;
    await settleQuiet(world);
    assert.equal(globalThis.__lifeCrashAfterSaveFired, true, '必须在 store.save 成功后、回执写出前触发崩溃注入点');
    assert.equal(globalThis.__lifeCrashAfterSavePendingId, undefined);

    // 崩溃点：state 已保存（含 pendingReceiptRecords 终态），回执尚未写出，原票仍在根目录
    const crashed = readDiskState(dir);
    assert.equal(crashed.money.ownCash, 950, '崩溃前只扣一次 50');
    assert.equal(crashed.pendingReceiptRecords['crash-50'].status, 'applied');
    assert.equal(crashed.pendingReceiptRecords['crash-50'].archived, false);
    assert.equal(crashed.pendingReceiptRecords['crash-50'].stayKey, 'stay-1');
    assert.equal(crashed.pendingReceiptRecords['crash-50'].changeVersion, 2);
    assert.equal(readReceipt(dir, 'crash-50'), null, '崩溃点回执尚未写出');
    assert.equal(existsSync(join(dir, 'life-pending', 'crash-50.json')), true, '原票仍待重扫');

    // 把未归档原票暂存，模拟 Life 期间又处理 125 笔其他交易（超过 120 条裁切窗口）
    renameSync(join(dir, 'life-pending', 'crash-50.json'), join(dir, 'life-pending', 'crash-50.json.hold'));
    for (let i = 0; i < 125; i += 1) {
      writePending(dir, `other-${String(i).padStart(3, '0')}.json`, {
        id: `other-${i}`, source: 'journey', kind: 'travel_basic', scope: 'own_only',
        amount: 1, note: `其他-${i}`, stayKey: 'other-stay', changeVersion: 0,
        nightDateKeys: ['2026-12-01'], compKey: `other-comp-${i}`,
      });
    }
    await settleQuiet(world);
    const afterOthers = readDiskState(dir);
    assert.equal(afterOthers.spendApplied.length, 120, 'spendApplied 已按 120 裁切');
    assert.equal(afterOthers.spendApplied.includes('crash-50'), false, 'crash-50 已滚出 120 窗口');
    assert.ok(afterOthers.pendingReceiptRecords['crash-50'], '未归档终态不受 120 条裁切');
    assert.equal(afterOthers.pendingReceiptRecords['crash-50'].archived, false);
    assert.equal(afterOthers.money.ownCash, 950 - 125);
    assert.equal(readReceipt(dir, 'crash-50'), null);

    // 立即重启恢复：重扫原票，只凭 pendingReceiptRecords 幂等补写回执再归档，绝不重扣
    renameSync(join(dir, 'life-pending', 'crash-50.json.hold'), join(dir, 'life-pending', 'crash-50.json'));
    await world.stop();
    const { world: w2 } = await startWorld(dir, now);
    await settleQuiet(w2);
    const recoveredReceipt = readReceipt(dir, 'crash-50');
    assert.ok(recoveredReceipt, '重启后补写回执成功');
    assert.equal(recoveredReceipt.pendingId, 'crash-50');
    assert.equal(recoveredReceipt.status, 'applied');
    assert.equal(recoveredReceipt.ownPaid, 50);
    assert.equal(recoveredReceipt.allowancePaid, 0);
    assert.deepEqual(recoveredReceipt.nightDateKeys, ['2026-12-06', '2026-12-07']);
    assert.equal(recoveredReceipt.nightShares['2026-12-06'].ownPaid, 25);
    assert.equal(recoveredReceipt.nightShares['2026-12-07'].ownPaid, 25);
    assert.equal(existsSync(join(dir, 'life-pending', 'crash-50.json')), false, '回执成功后才归档原票');
    assert.equal(existsSync(join(dir, 'life-pending', 'done', 'crash-50.json')), true);
    const afterRecover = readDiskState(dir);
    assert.equal(afterRecover.money.ownCash, 950 - 125, '跨 120 条恢复后不得再扣一次');
    assert.equal(afterRecover.pendingReceiptRecords['crash-50'].archived, true);

    // 重投同票/同 id 再扫：终态回执幂等，绝不重扣
    writePending(dir, 'crash-50.json', {
      id: 'crash-50', source: 'journey', kind: 'travel_basic', scope: 'own_only',
      amount: 50, note: '换房补差 50（重投）', stayKey: 'stay-1', changeVersion: 2,
    });
    await settleQuiet(w2);
    assert.equal(readDiskState(dir).money.ownCash, 950 - 125);
    assert.equal(existsSync(join(dir, 'life-pending', 'crash-50.json')), false);

    // 补偿扣款 compKey 跨 >120 条后重放：仅扣 1 次
    await w2.stop();
    const dirComp = mkdtempSync(join(tmpdir(), 'life-dlc2-37-comp-'));
    try {
      const { world: wc } = await startWorld(dirComp, now);
      wc.state.money.ownCash = 1000;
      wc.state.money.allowanceCash = 0;
      wc.state.money.cash = 1000;
      writePending(dirComp, 'pay-orig.json', {
        id: 'pay-orig', source: 'journey', kind: 'travel_basic', scope: 'own_only',
        amount: 100, stayKey: 's-comp', changeVersion: 0,
        nightDateKeys: ['2026-12-01', '2026-12-02'],
      });
      await settleQuiet(wc);
      assert.equal(readDiskState(dirComp).money.ownCash, 900);
      const payRec = readReceipt(dirComp, 'pay-orig');
      assert.equal(payRec.nightShares['2026-12-01'].ownPaid, 50);
      assert.equal(payRec.nightShares['2026-12-02'].ownPaid, 50);

      // 退差 40（逐夜份额精确）
      writePending(dirComp, 'ref-ok.json', {
        id: 'ref-ok', source: 'journey', kind: 'travel_refund', amount: 40, refundKey: 'rk-37',
        stayKey: 's-comp', changeVersion: 1, nightDateKeys: ['2026-12-01'],
        paymentRefs: [{ pendingId: 'pay-orig', dateKey: '2026-12-01' }],
      });
      await settleQuiet(wc);
      assert.equal(readDiskState(dirComp).money.ownCash, 940);
      const refRec = readReceipt(dirComp, 'ref-ok');
      assert.equal(refRec.status, 'applied');
      assert.equal(refRec.ownBack, 40);
      assert.equal(refRec.nightShares['2026-12-01'].ownRefunded, 40);
      assert.ok(readDiskState(dirComp).processedRefundKeys.includes('rk-37'));

      // 补偿补扣 compKey 先扣 1 次
      writePending(dirComp, 'comp-a.json', {
        id: 'comp-a', source: 'journey', kind: 'travel_basic', scope: 'own_only',
        amount: 30, compKey: 'ck-37', stayKey: 's-comp', changeVersion: 2,
        nightDateKeys: ['2026-12-01'],
      });
      await settleQuiet(wc);
      assert.equal(readDiskState(dirComp).money.ownCash, 910);
      assert.equal(readReceipt(dirComp, 'comp-a').compKey, 'ck-37');
      assert.ok(readDiskState(dirComp).processedChargeKeys.includes('ck-37'));

      // 再穿插 125 笔其他票据，超过 120 裁切窗口
      for (let i = 0; i < 125; i += 1) {
        writePending(dirComp, `fill-${String(i).padStart(3, '0')}.json`, {
          id: `fill-${i}`, source: 'journey', kind: 'travel_basic', scope: 'own_only',
          amount: 1, compKey: `fill-ck-${i}`, stayKey: 'other', changeVersion: 0,
          nightDateKeys: ['2026-12-03'],
        });
      }
      await settleQuiet(wc);
      const filled = readDiskState(dirComp);
      assert.equal(filled.spendApplied.length, 120);
      assert.equal(filled.spendApplied.includes('comp-a'), false);
      assert.equal(filled.money.ownCash, 910 - 125);

      // 重放同 compKey 新票：拒绝且不重复扣
      writePending(dirComp, 'comp-dup.json', {
        id: 'comp-dup', source: 'journey', kind: 'travel_basic', scope: 'own_only',
        amount: 30, compKey: 'ck-37', stayKey: 's-comp', changeVersion: 2,
        nightDateKeys: ['2026-12-01'],
      });
      await settleQuiet(wc);
      assert.equal(readDiskState(dirComp).money.ownCash, 910 - 125, 'compKey 跨 120 条重放只扣一次');
      const compDupReceipt = readReceipt(dirComp, 'comp-dup');
      assert.equal(compDupReceipt.status, 'rejected');
      assert.equal(compDupReceipt.reason, 'DUPLICATE_CHARGE_KEY');
      assert.equal(JSON.parse(readFileSync(join(dirComp, 'life-pending', 'failed', 'comp-dup.json'), 'utf8')).failedReason, 'DUPLICATE_CHARGE_KEY');

      // 重放同 refundKey 新票：拒绝且不重复退
      writePending(dirComp, 'ref-dup.json', {
        id: 'ref-dup', source: 'journey', kind: 'travel_refund', amount: 10, refundKey: 'rk-37',
        stayKey: 's-comp', changeVersion: 2, nightDateKeys: ['2026-12-02'],
        paymentRefs: [{ pendingId: 'pay-orig', dateKey: '2026-12-02' }],
      });
      await settleQuiet(wc);
      assert.equal(readDiskState(dirComp).money.ownCash, 910 - 125, 'refundKey 跨 120 条重放只退一次');
      const refDupReceipt = readReceipt(dirComp, 'ref-dup');
      assert.equal(refDupReceipt.status, 'rejected');
      assert.equal(refDupReceipt.reason, 'DUPLICATE_REFUND_KEY');
      assert.equal(JSON.parse(readFileSync(join(dirComp, 'life-pending', 'failed', 'ref-dup.json'), 'utf8')).failedReason, 'DUPLICATE_REFUND_KEY');

      // 重启后持久判重键与回执台账均保留
      await wc.stop();
      const { world: wc2 } = await startWorld(dirComp, now);
      const reloaded = readDiskState(dirComp);
      assert.ok(reloaded.processedChargeKeys.includes('ck-37'));
      assert.ok(reloaded.processedRefundKeys.includes('rk-37'));
      assert.equal(reloaded.pendingReceiptRecords['comp-a'].archived, true);
      assert.equal(reloaded.pendingReceiptRecords['pay-orig'].archived, true);
      assert.equal(reloaded.pendingReceiptRecords['ref-dup'].status, 'rejected');
      // 重放已归档 compKey 仍零扣
      writePending(dirComp, 'comp-dup2.json', {
        id: 'comp-dup2', source: 'journey', kind: 'travel_basic', scope: 'own_only',
        amount: 30, compKey: 'ck-37', stayKey: 's-comp', changeVersion: 2,
      });
      await settleQuiet(wc2);
      assert.equal(readDiskState(dirComp).money.ownCash, 910 - 125);
      await wc2.stop();
    } finally {
      cleanupDir(dirComp);
    }
  } finally {
    delete globalThis.__lifeCrashAfterSavePendingId;
    delete globalThis.__lifeCrashAfterSaveFired;
    cleanupDir(dir);
  }
});

test('判据1b：rejected 终态回执与 failed 兼容双写（非法/拒退可重读、幂等不重复收退/归档）', async () => {
  const now = new Date('2026-12-11T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-dlc2-37-rejected-'));
  try {
    const { world } = await startWorld(dir, now);
    world.state.money.ownCash = 500;
    world.state.money.allowanceCash = 0;
    world.state.money.cash = 500;

    // 先做一笔真实原支付与一笔退差，制造持久 refundKey
    writePending(dir, 'pay-r.json', {
      id: 'pay-r', source: 'journey', kind: 'travel_basic', scope: 'own_only',
      amount: 100, stayKey: 'stay-r', changeVersion: 0,
      nightDateKeys: ['2026-12-01', '2026-12-02'],
    });
    await settleQuiet(world);
    writePending(dir, 'ref-r.json', {
      id: 'ref-r', source: 'journey', kind: 'travel_refund', amount: 20, refundKey: 'rk-dup',
      stayKey: 'stay-r', changeVersion: 1, nightDateKeys: ['2026-12-01'],
      paymentRefs: [{ pendingId: 'pay-r', dateKey: '2026-12-01', ownPaid: 50, allowancePaid: 0 }],
    });
    await settleQuiet(world);
    assert.equal(readDiskState(dir).money.ownCash, 420);

    // 1) 拒退：终态回执 + failed 兼容双写，字段齐全且资金不变
    const dupTicket = {
      id: 'ref-rej', source: 'journey', kind: 'travel_refund', amount: 10, refundKey: 'rk-dup',
      stayKey: 'stay-r', changeVersion: 2, nightDateKeys: ['2026-12-01'],
      rollbackRoomTypeId: 'comfort_king',
      paymentRefs: [{ pendingId: 'pay-r', dateKey: '2026-12-01', ownPaid: 50, allowancePaid: 0 }],
    };
    writePending(dir, 'ref-rej.json', dupTicket);
    await settleQuiet(world);
    assert.equal(readDiskState(dir).money.ownCash, 420, '双写不得重复收款/退款');
    const rejReceipt = readReceipt(dir, 'ref-rej');
    assert.equal(rejReceipt.status, 'rejected');
    assert.equal(rejReceipt.reason, 'DUPLICATE_REFUND_KEY');
    assert.equal(rejReceipt.refundKey, 'rk-dup');
    assert.equal(rejReceipt.stayKey, 'stay-r');
    assert.equal(rejReceipt.changeVersion, 2);
    assert.deepEqual(rejReceipt.nightDateKeys, ['2026-12-01']);
    assert.equal(rejReceipt.rollbackRoomTypeId, 'comfort_king');
    const rejFailed = JSON.parse(readFileSync(join(dir, 'life-pending', 'failed', 'ref-rej.json'), 'utf8'));
    assert.equal(rejFailed.failedReason, 'DUPLICATE_REFUND_KEY');
    assert.equal(rejFailed.refundKey, 'rk-dup');
    assert.equal(rejFailed.rollbackRoomTypeId, 'comfort_king');
    assert.equal(rejFailed.id, 'ref-rej');
    const rejState = readDiskState(dir);
    assert.equal(rejState.pendingReceiptRecords['ref-rej'].status, 'rejected');
    assert.equal(rejState.pendingReceiptRecords['ref-rej'].archived, true);
    assert.equal(existsSync(join(dir, 'life-pending', 'ref-rej.json')), false);
    assert.equal(existsSync(join(dir, 'life-pending', 'receipts', 'ref-rej.json')), true);

    // 重投同一拒票：不重算、不再写/改 failed 副本、不二次归档（原票移 done 一次），资金不变
    const failedSnapshot = readFileSync(join(dir, 'life-pending', 'failed', 'ref-rej.json'), 'utf8');
    const receiptSnapshot = readFileSync(join(dir, 'life-pending', 'receipts', 'ref-rej.json'), 'utf8');
    writePending(dir, 'ref-rej.json', dupTicket);
    await settleQuiet(world);
    assert.equal(readDiskState(dir).money.ownCash, 420);
    assert.equal(readFileSync(join(dir, 'life-pending', 'failed', 'ref-rej.json'), 'utf8'), failedSnapshot, 'failed 兼容副本幂等不改写');
    assert.equal(readFileSync(join(dir, 'life-pending', 'receipts', 'ref-rej.json'), 'utf8'), receiptSnapshot, '终态回执幂等可重读');
    assert.equal(existsSync(join(dir, 'life-pending', 'ref-rej.json')), false, '重投原票已归档');
    assert.equal(readDiskState(dir).pendingReceiptRecords['ref-rej'].status, 'rejected');
    await settleQuiet(world);
    assert.equal(readDiskState(dir).money.ownCash, 420);

    // 2) 非法票（坏 JSON）：rejected 终态回执 + failed 兼容字段同时成立，幂等重扫
    writeFileSync(join(dir, 'life-pending', 'bad-json.json'), 'not-a-valid-ticket{{{', 'utf8');
    await settleQuiet(world);
    assert.equal(readDiskState(dir).money.ownCash, 420);
    const badReceipt = readReceipt(dir, 'bad-json');
    assert.equal(badReceipt.status, 'rejected');
    assert.equal(badReceipt.reason, 'INVALID_PENDING_TICKET');
    assert.equal(badReceipt.pendingId, 'bad-json');
    const badFailed = JSON.parse(readFileSync(join(dir, 'life-pending', 'failed', 'bad-json.json'), 'utf8'));
    assert.equal(badFailed.failedReason, 'INVALID_PENDING_TICKET');
    assert.equal(badFailed.id, 'bad-json');
    assert.equal(readDiskState(dir).pendingReceiptRecords['bad-json'].status, 'rejected');
    assert.equal(readDiskState(dir).pendingReceiptRecords['bad-json'].archived, true);
    assert.equal(existsSync(join(dir, 'life-pending', 'bad-json.json')), false);
    const badFailedSnap = readFileSync(join(dir, 'life-pending', 'failed', 'bad-json.json'), 'utf8');
    writeFileSync(join(dir, 'life-pending', 'bad-json.json'), 'not-a-valid-ticket{{{', 'utf8');
    await settleQuiet(world);
    assert.equal(readDiskState(dir).money.ownCash, 420);
    assert.equal(readFileSync(join(dir, 'life-pending', 'failed', 'bad-json.json'), 'utf8'), badFailedSnap);
    assert.equal(existsSync(join(dir, 'life-pending', 'bad-json.json')), false);
    assert.equal(readDiskState(dir).pendingReceiptRecords['bad-json'].status, 'rejected');

    // 3) 拒退崩溃点（store.save 终态后、回执/failed 未写前中断）→ 重启补写双文件且资金不变
    writePending(dir, 'ref-crash.json', {
      id: 'ref-crash', source: 'journey', kind: 'travel_refund', amount: 10,
      refundKey: 'rk-crash', stayKey: 'stay-r', changeVersion: 3,
      rollbackRoomTypeId: 'scenic_suite',
      paymentRefs: [{ pendingId: 'ghost-pay', dateKey: '2026-12-01' }],
    });
    globalThis.__lifeCrashAfterSavePendingId = 'ref-crash';
    globalThis.__lifeCrashAfterSaveFired = false;
    await settleQuiet(world);
    assert.equal(globalThis.__lifeCrashAfterSaveFired, true);
    const crashDisk = readDiskState(dir);
    assert.equal(crashDisk.money.ownCash, 420);
    assert.equal(crashDisk.pendingReceiptRecords['ref-crash'].status, 'rejected');
    assert.equal(crashDisk.pendingReceiptRecords['ref-crash'].archived, false);
    assert.equal(crashDisk.pendingReceiptRecords['ref-crash'].reason, 'PENDING_PAYMENT_NOT_FOUND');
    assert.equal(readReceipt(dir, 'ref-crash'), null, '崩溃点回执未写');
    assert.equal(existsSync(join(dir, 'life-pending', 'failed', 'ref-crash.json')), false, '崩溃点 failed 未写');
    assert.equal(existsSync(join(dir, 'life-pending', 'ref-crash.json')), true, '原票保留可重扫');
    await world.stop();
    const { world: w2 } = await startWorld(dir, now);
    await settleQuiet(w2);
    assert.equal(readDiskState(dir).money.ownCash, 420);
    const rcReceipt = readReceipt(dir, 'ref-crash');
    assert.equal(rcReceipt.status, 'rejected');
    assert.equal(rcReceipt.reason, 'PENDING_PAYMENT_NOT_FOUND');
    assert.equal(rcReceipt.refundKey, 'rk-crash');
    assert.equal(rcReceipt.rollbackRoomTypeId, 'scenic_suite');
    const rcFailed = JSON.parse(readFileSync(join(dir, 'life-pending', 'failed', 'ref-crash.json'), 'utf8'));
    assert.equal(rcFailed.failedReason, 'PENDING_PAYMENT_NOT_FOUND');
    assert.equal(rcFailed.rollbackRoomTypeId, 'scenic_suite');
    assert.equal(rcFailed.id, 'ref-crash');
    assert.equal(existsSync(join(dir, 'life-pending', 'ref-crash.json')), false);
    assert.equal(readDiskState(dir).pendingReceiptRecords['ref-crash'].archived, true);
    // 再次重启重扫不重复写/收退
    const rcReceiptSnap = readFileSync(join(dir, 'life-pending', 'receipts', 'ref-crash.json'), 'utf8');
    const rcFailedSnap = readFileSync(join(dir, 'life-pending', 'failed', 'ref-crash.json'), 'utf8');
    await w2.stop();
    const { world: w3 } = await startWorld(dir, now);
    await settleQuiet(w3);
    assert.equal(readDiskState(dir).money.ownCash, 420);
    assert.equal(readFileSync(join(dir, 'life-pending', 'receipts', 'ref-crash.json'), 'utf8'), rcReceiptSnap);
    assert.equal(readFileSync(join(dir, 'life-pending', 'failed', 'ref-crash.json'), 'utf8'), rcFailedSnap);
    await w3.stop();
  } finally {
    delete globalThis.__lifeCrashAfterSavePendingId;
    delete globalThis.__lifeCrashAfterSaveFired;
    cleanupDir(dir);
  }
});

test('判据2：多趟归途不覆盖 + 实例/照片/目录去重 + 四线拆箱（满柜拒收保留可重试）', async () => {
  const now = new Date('2026-12-15T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-dlc2-37-unpack-'));
  try {
    const { world, host } = await startWorld(dir, now, { dlcCompanionEnabled: true });
    assert.equal(world.tools().some((t) => t.name === 'life_journey_unpack'), true, '开启二期应暴露 life_journey_unpack');
    // 旅途中已入包的纪念品实例 + 已存在的同 (tripId,catalogId) 特产
    world.state.specialties.push({
      id: 'inst-1', catalogId: 'cat-1', name: '兵马俑小陶俑', city: '西安',
      category: 'souvenir', charges: 1, nonResellable: true, tripId: 'trip-A',
    });
    world.state.specialties.push({
      id: 'inst-bag-2', catalogId: 'cat-bag-2', name: '桂花糕', city: '杭州',
      category: 'snack', charges: 2, tripId: 'trip-B',
    });

    const writeJourney = (bundles) => {
      writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
        schema: 1, phase: 'home', city: { id: 'lanzhou', name: '兰州' }, updatedAt: now.toISOString(),
        pendingReturnBundles: bundles,
      }), 'utf8');
    };
    writeJourney([
      {
        tripId: 'trip-A', returnAt: '2026-12-14T12:00:00.000Z', homeCityId: 'lanzhou',
        souvenirs: [
          { bundleItemId: 'A-souv-inst-1', instanceId: 'inst-1', catalogId: 'cat-1', name: '兵马俑小陶俑', city: '西安', nonResellable: true, tripId: 'trip-A' },
        ],
        photos: [
          { bundleItemId: 'A-photo-p1', photoId: 'p1', caption: '城墙上吹风', storyText: '傍晚的城墙很静（2026-12-14）', sceneTags: ['西安', '城墙'], fileRef: 'life:p1', dateKey: '2026-12-14' },
        ],
        tasteNotes: [
          { bundleItemId: 'A-note-1', city: '西安', dishName: '肉夹馍', noteText: '腊汁要热，饼要脆', cookingExpGain: 2, dateKey: '2026-12-14' },
        ],
        specialtyPacks: [
          { bundleItemId: 'A-pack-1', itemId: 'pack-1', catalogId: 'pack-cat-1', name: '临潼石榴', city: '西安', nonResellable: true, charges: 2 },
        ],
      },
      {
        tripId: 'trip-B', returnAt: '2026-12-15T09:00:00.000Z', homeCityId: 'lanzhou',
        souvenirs: [],
        photos: [
          { bundleItemId: 'B-photo-p1', photoId: 'p1', caption: '重复照片不得重复入列', storyText: '同图', sceneTags: ['重复'], fileRef: 'life:p1' },
          { bundleItemId: 'B-photo-p2', photoId: 'p2', caption: '西湖晨雾', storyText: '早上薄雾（2026-12-15）', sceneTags: ['杭州', '西湖'], fileRef: 'life:p2', dateKey: '2026-12-15' },
        ],
        tasteNotes: [],
        specialtyPacks: [
          { bundleItemId: 'B-pack-dup', itemId: 'inst-bag-2', catalogId: 'cat-bag-2', name: '桂花糕', city: '杭州', nonResellable: false, charges: 2 },
        ],
      },
    ]);

    await settleQuiet(world);
    const comp = world.state.dlcCompanion;
    const queue = comp.unpackQueue;
    assert.deepEqual(new Set(comp.ackedReturnTripIds), new Set(['trip-A', 'trip-B']), '两趟均写入 ACK');
    assert.equal(queue.some((q) => q.bundleItemId === 'A-souv-inst-1'), true);
    assert.equal(queue.some((q) => q.bundleItemId === 'A-photo-p1'), true);
    assert.equal(queue.some((q) => q.bundleItemId === 'A-note-1'), true);
    assert.equal(queue.some((q) => q.bundleItemId === 'A-pack-1'), true);
    assert.equal(queue.some((q) => q.bundleItemId === 'B-photo-p2'), true);
    assert.equal(queue.some((q) => q.bundleItemId === 'B-photo-p1'), false, '同 photoId 按实例去重');
    const dupPack = queue.find((q) => q.bundleItemId === 'B-pack-dup');
    assert.ok(dupPack, '已入包的特产包仍入队可确认拆箱');
    assert.equal(dupPack.alreadyOwned, true, '同 (tripId,catalogId) 标记已入包，绝不重复造第二份');
    assert.equal(world.state.specialties.filter((s) => s.id === 'inst-1').length, 1, '绝不重复造第二份纪念品');
    assert.equal(world.state.specialties.filter((s) => s.id === 'inst-bag-2').length, 1);
    assert.equal(queue.find((q) => q.bundleItemId === 'A-souv-inst-1').alreadyOwned, true);
    assert.ok(comp.ackedReturnItemIds.includes('A-souv-inst-1'));
    assert.ok(comp.ackedReturnItemIds.includes('A-photo-p1'));
    // 单写者 ACK 写入 life-public.json
    const pub = JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8'));
    assert.ok(pub.ackedReturnTripIds.includes('trip-A') && pub.ackedReturnTripIds.includes('trip-B'));
    assert.ok(pub.ackedReturnItemIds.includes('A-pack-1'));
    // 每趟 flush 推送，senderKey 精确定位
    const evA = host.pushed.find((e) => e.senderKey === 'journey-return:trip-A');
    const evB = host.pushed.find((e) => e.senderKey === 'journey-return:trip-B');
    assert.ok(evA && evA.trigger === 'flush', 'trip-A flush 通知');
    assert.ok(evB && evB.trigger === 'flush', 'trip-B flush 通知');

    // 重复消费同一 pendingReturnBundles 绝不重复入队；重启后持久不丢
    const queueCount = queue.length;
    await settleQuiet(world);
    assert.equal(world.state.dlcCompanion.unpackQueue.length, queueCount, '同已 ACK 趟次不得重复入队');
    await world.stop();
    const { world: w2 } = await startWorld(dir, now, { dlcCompanionEnabled: true });
    await settleQuiet(w2);
    assert.equal(w2.state.dlcCompanion.unpackQueue.length, queueCount, '重启后仍不入第二份');
    assert.ok(w2.state.dlcCompanion.unpackQueue.some((q) => q.bundleItemId === 'A-note-1'));

    const unpackTool = w2.tools().find((t) => t.name === 'life_journey_unpack');
    const inspect = await unpackTool.handler({ action: 'inspect' });
    assert.equal(inspect.ok, true);
    assert.match(inspect.text, /A-souv-inst-1/);
    assert.equal(inspect.queue.length, queueCount);

    // 满 6 格荣誉展柜：拒收并完整保留条目，腾位后可重试成功
    // 单 44：display_cabinet 强校验购柜（未购报 CABINET_NOT_OWNED 不吞队列），故此处补购柜夹具。
    w2.state.homeDecor.ownedIds.push('lr_cabinet_honor');
    w2.state.homeDecor.placed['living_room.furniture'] = 'lr_cabinet_honor';
    w2.state.homeDecor.honorCabinet = Array.from({ length: 6 }, (_, i) => ({
      id: `occ-${i}`, kind: 'trophy', title: `旧奖杯 ${i}`,
    }));
    const fullRes = await unpackTool.handler({ action: 'display_cabinet', bundleItemId: 'A-souv-inst-1' });
    assert.equal(fullRes.ok, false);
    assert.equal(fullRes.errorCode, 'CABINET_FULL');
    assert.match(fullRes.text, /已满|6\/6/);
    const still = w2.state.dlcCompanion.unpackQueue.find((q) => q.bundleItemId === 'A-souv-inst-1');
    assert.ok(still, '满柜失败后条目完整留在 unpackQueue');
    assert.equal(still.status, 'queued');
    assert.equal(w2.state.specialties.find((s) => s.id === 'inst-1').lockedInCabinet, undefined, '失败不得锁物');
    // 腾出一格空位后重试成功
    w2.state.homeDecor.honorCabinet.pop();
    const cabRes = await unpackTool.handler({ action: 'display_cabinet', bundleItemId: 'A-souv-inst-1' });
    assert.equal(cabRes.ok, true);
    assert.equal(cabRes.item.lockedInCabinet, true);
    assert.equal(cabRes.item.nonResellable, true);
    const locked = w2.state.specialties.find((s) => s.id === 'inst-1');
    assert.equal(locked.lockedInCabinet, true);
    assert.equal(locked.nonResellable, true);
    assert.equal(w2.state.homeDecor.honorCabinet.length, 6);
    assert.equal(w2.state.dlcCompanion.unpackQueue.some((q) => q.bundleItemId === 'A-souv-inst-1'), false);

    // pin_photo：绑定 photoId/文字摘要/场景标签，不造第二份照片像素
    const photosBefore = w2.photoBook.list().length;
    const pinRes = await unpackTool.handler({ action: 'pin_photo', bundleItemId: 'A-photo-p1' });
    assert.equal(pinRes.ok, true);
    assert.equal(pinRes.item.pinnedToWall, true);
    assert.equal(pinRes.item.photoId, 'p1');
    assert.equal(pinRes.item.caption, '城墙上吹风');
    assert.deepEqual(pinRes.item.sceneTags, ['西安', '城墙']);
    assert.ok(w2.state.homeDecor.photoWallIds.includes('p1'));
    assert.equal(w2.photoBook.list().length, photosBefore, '严禁重复造照片记录');
    const pinnedRec = w2.state.dlcCompanion.pinnedReturnPhotos.find((p) => p.photoId === 'p1');
    assert.match(pinnedRec.storyText, /城墙/);

    // archive_note：单次给 cooking 学识增益，按 bundleItemId 幂等
    const ksBefore = w2.state.knowledgeSystem.poolProgress;
    const knowledgeBefore = w2.state.knowledge;
    const noteRes = await unpackTool.handler({ action: 'archive_note', bundleItemId: 'A-note-1' });
    assert.equal(noteRes.ok, true);
    assert.ok(noteRes.gain > 0);
    assert.ok(w2.state.knowledgeSystem.poolProgress > ksBefore || w2.state.knowledgeSystem.unspentPoints > 0);
    assert.ok(w2.state.knowledge > knowledgeBefore);
    assert.ok(w2.state.knowledgeSystem.lastActiveAtMs.cooking > 0);
    assert.ok(w2.state.dlcCompanion.archivedTasteNotes.some((n) => n.bundleItemId === 'A-note-1' && n.gained > 0));
    // 手动制造重复条目，验证按 bundleItemId 幂等不加第二次
    const poolAfter = w2.state.knowledgeSystem.poolProgress;
    const knowAfter = w2.state.knowledge;
    w2.state.dlcCompanion.unpackQueue.push({
      bundleItemId: 'A-note-1', tripId: 'trip-A', kind: 'tasteNote', status: 'queued', queuedAtMs: now.getTime(),
      city: '西安', dishName: '肉夹馍', noteText: '重复', cookingExpGain: 2,
    });
    const noteAgain = await unpackTool.handler({ action: 'archive_note', bundleItemId: 'A-note-1' });
    assert.equal(noteAgain.ok, true);
    assert.equal(noteAgain.gain, 0, '同 bundleItemId 不重复给学识');
    assert.equal(w2.state.knowledgeSystem.poolProgress, poolAfter);
    assert.equal(w2.state.knowledge, knowAfter);

    // unpack_specialty：拆包入背包并保留 nonResellable，实例去重不重复加
    const bagBefore = w2.state.specialties.length;
    const packRes = await unpackTool.handler({ action: 'unpack_specialty', bundleItemId: 'A-pack-1' });
    assert.equal(packRes.ok, true);
    assert.equal(packRes.item.added, true);
    assert.equal(packRes.item.nonResellable, true);
    const packItem = w2.state.specialties.find((s) => s.id === 'pack-1');
    assert.ok(packItem);
    assert.equal(packItem.nonResellable, true);
    assert.equal(packItem.charges, 2);
    assert.equal(w2.state.specialties.length, bagBefore + 1);
    w2.state.dlcCompanion.unpackQueue.push({
      bundleItemId: 'A-pack-1', tripId: 'trip-A', kind: 'specialtyPack', status: 'queued', queuedAtMs: now.getTime(),
      itemId: 'pack-1', catalogId: 'pack-cat-1', name: '临潼石榴', city: '西安', nonResellable: true, charges: 2,
    });
    const packAgain = await unpackTool.handler({ action: 'unpack_specialty', bundleItemId: 'A-pack-1' });
    assert.equal(packAgain.ok, true);
    assert.equal(packAgain.item.added, false);
    assert.equal(w2.state.specialties.length, bagBefore + 1, '按实例去重不重复造第二份');
    assert.equal(w2.state.specialties.find((s) => s.id === 'pack-1').nonResellable, true);
    await w2.stop();

    // 关闭二期时隐藏 life_journey_unpack，核心 15/18/21 不退让
    const closed = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: false }, dataDir: dir, botName: '大肥鱼' });
    assert.equal(closed.tools().some((t) => t.name === 'life_journey_unpack'), false);
    assert.equal(closed.tools().length, 15);
    const closedAll = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: false, hubUrl: 'https://hub.example.test', allowModelManageMedia: true },
      dataDir: dir, botName: '大肥鱼',
    });
    assert.equal(closedAll.tools().length, 21);
    assert.equal(closedAll.tools().some((t) => t.name === 'life_journey_unpack'), false);
    const onAll = new LifeWorld({
      cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: true, hubUrl: 'https://hub.example.test', allowModelManageMedia: true },
      dataDir: dir, botName: '大肥鱼',
    });
    assert.equal(onAll.tools().length, 26);
    assert.equal(DESCRIBE_TOOLS_DLC3_OFF.length, 26);
    for (let i = 0; i < onAll.tools().length; i += 1) {
      const a = onAll.tools()[i];
      const b = DESCRIBE_TOOLS_DLC3_OFF[i];
      assert.equal(a.name, b.name);
      assert.equal(a.description, b.description);
      assert.deepEqual(a.parameters, b.parameters);
      assert.deepEqual(a.tags, b.tags);
      assert.equal(a.optionalDlc, b.optionalDlc);
    }
  } finally {
    cleanupDir(dir);
  }
});

test('判据2补充：normalizeReturnBundles/纯函数拆箱与清单校验（不依赖世界）', () => {
  const bundles = normalizeReturnBundles([
    { tripId: 't1', returnAt: 'x', homeCityId: 'lanzhou', photos: [{ bundleItemId: 'b1', photoId: 'p1', caption: 'c', sceneTags: ['a'] }] },
    { tripId: 't1', returnAt: 'y', homeCityId: 'lanzhou', photos: [{ bundleItemId: 'b2', photoId: 'p2' }] },
    { tripId: 't2', returnAt: 'z', homeCityId: 'lanzhou', souvenirs: [{ bundleItemId: 'b3', instanceId: 'i1', name: 'n', nonResellable: true }] },
  ]);
  assert.equal(bundles.length, 2, '同 tripId 去重保留');
  assert.equal(bundles[0].photos.length, 1);
  const st = freshState(new Date('2026-12-15T10:00:00+08:00'));
  st.dlcCompanion = {
    pets: { owned: [], boarding: null, pushLog: {} }, artifacts: [], styleProfile: null, hobbies: [], competitions: [],
    unpackQueue: [], creativeQuota: {}, ackedReturnTripIds: [], ackedReturnItemIds: [],
  };
  const r = ingestJourneyReturnBundles(st, bundles, Date.now());
  assert.equal(r.changed, true);
  assert.equal(st.dlcCompanion.unpackQueue.length, 2);
  const unknown = unpackJourneyItem(st, 'pin_photo', 'nope', Date.now());
  assert.equal(unknown.ok, false);
  assert.equal(unknown.errorCode, 'BUNDLE_ITEM_NOT_FOUND');
  const badKind = unpackJourneyItem(st, 'display_cabinet', 'b1', Date.now());
  assert.equal(badKind.ok, false);
  assert.equal(badKind.errorCode, 'WRONG_ITEM_KIND');
  const missingId = unpackJourneyItem(st, 'pin_photo', '', Date.now());
  assert.equal(missingId.errorCode, 'MISSING_BUNDLE_ITEM_ID');
  // 预算实测：二期 5 工具累计净荷 <= 4,600 chars / 1,550 tok
  const p2 = DESCRIBE_TOOLS_DLC3_OFF.filter((t) => t.optionalDlc === 'companion_phase2');
  assert.equal(p2.length, 5);
  const payload = JSON.stringify(p2.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));
  assert.ok(payload.length <= 4_600, `chars ${payload.length}`);
  assert.ok(estTokens(payload) <= 1_550, `tok ${estTokens(payload)}`);
});

test('判据3：睡眠三级只读仲裁 P1>P2>P3、P1 卧室加成归零、早醒释放、14h 固定起点 TTL、醒来幂等不叠加', async () => {
  const base = new Date('2026-12-15T22:00:00+08:00');
  const sFrom = base.getTime();
  const sUntil = sFrom + 8 * 3_600_000;
  const mkSleep = (over = {}) => {
    const st = freshState(base);
    st.asleepFrom = new Date(sFrom).toISOString();
    st.asleepUntil = new Date(sUntil).toISOString();
    st.sleepSessionId = 'sess-1';
    st.homeDecor = {
      ownedIds: ['bd_bed_whale', 'bd_ac_sleep', 'bd_humidifier', 'bd_curtain_blackout'],
      placed: { 'bedroom.furniture': 'bd_bed_whale', 'bedroom.appliance': 'bd_ac_sleep' },
      honorCabinet: [], photoWallIds: [],
    };
    return Object.assign(st, over);
  };
  const p1Slice = (roomTypeId = 'comfort_king') => ({
    active: true,
    sleepSessionId: 'sess-1',
    sleepTag: roomTypeId === 'scenic_suite' ? 'sleep_travel_suite' : 'sleep_travel_comfort',
    roomTypeId,
    startedAtMs: sFrom,
    expiresAtMs: sFrom + TRAVEL_SLEEP_TTL_MS,
    endedAtMs: null,
    endReason: null,
  });
  const staying = { phase: 'staying', travelSleepSlice: p1Slice(), roomTypeId: 'comfort_king' };

  // P1 生效：四条件满足
  const st1 = mkSleep();
  const arb1 = resolveSleepArbitrationSlice(st1, { phase: 'staying', travelSleepSlice: p1Slice(), roomTypeId: 'comfort_king' }, sFrom + 3_600_000);
  assert.equal(arb1.level, 'P1_travel');
  assert.equal(arb1.applyHomeBedBonus, false);
  assert.equal(arb1.nightDecayRelief, 0, 'P1 期间卧室床具 nightDecayRelief 严格归 0');
  assert.equal(arb1.sleepLinkUnlocked, false);
  assert.equal(arb1.nightRecovery.roomTypeId, 'comfort_king');
  assert.equal(arb1.nightRecovery.fatigueExtraRelief, 0.15);
  assert.equal(arb1.nightRecovery.cozyDelta, 4);
  assert.equal(arb1.shouldApplyRecovery, true);

  // P1 期间 advance 实际不享受卧室夜间减免（与无家具状态同结果），且 homeNightDecayRelief 为 0 不影响减伤
  const runSleepAdvance = (withDecor, p1On) => {
    const st = mkSleep();
    if (!withDecor) st.homeDecor = { ownedIds: [], placed: {}, honorCabinet: [], photoWallIds: [] };
    st.money.ownCash = 1000; st.money.allowanceCash = 500; st.money.cash = 1500;
    const now = new Date(sFrom + 2 * 3_600_000);
    const res = advance(st, now, {
      phase: 'staying',
      strictHome: true,
      hotelTier: 'view',
      journeySleep: {
        phase: 'staying',
        travelSleepSlice: p1On ? p1Slice('scenic_suite') : null,
        roomTypeId: p1On ? 'scenic_suite' : null,
      },
      awayMs: 0,
    });
    return { st, res };
  };
    const aP1Decor = runSleepAdvance(true, true);
    const aP1Plain = runSleepAdvance(false, true);
    assert.ok(Math.abs(aP1Decor.st.vitals.clean - aP1Plain.st.vitals.clean) < 1e-9, 'P1 下卧室家具夜间减伤必须归零');
  assert.ok(Math.abs(aP1Decor.st.vitals.fun - aP1Plain.st.vitals.fun) < 1e-9);
  const aNoP1Decor = runSleepAdvance(true, false);
  const aNoP1Plain = runSleepAdvance(false, false);
  assert.ok(aNoP1Decor.st.vitals.clean > aNoP1Plain.st.vitals.clean + 1e-6, '对照：非 P1 居家床具夜间减伤确实生效');

  // P2 居家：沿用床具 nightDecayRelief 与 sleepLinkUnlocked
  const stP2 = mkSleep();
  const arbP2 = resolveSleepArbitrationSlice(stP2, { phase: 'home', travelSleepSlice: null }, sFrom + 3_600_000);
  assert.equal(arbP2.level, 'P2_home');
  assert.equal(arbP2.applyHomeBedBonus, true);
  assert.equal(arbP2.sleepLinkUnlocked, true);
  assert.ok(arbP2.nightDecayRelief > 0);
  assert.equal(arbP2.nightDecayRelief, computeHomeNightDecayRelief(stP2));
  assert.ok(arbP2.bedLayerPngSlot && arbP2.bedLayerPngSlot.startsWith('bedLayer:'));

  // P3 清醒
  const stAwake = freshState(base);
  const arbP3 = resolveSleepArbitrationSlice(stAwake, { phase: 'home' }, base.getTime() + 1000);
  assert.equal(arbP3.level, 'P3_awake');
  assert.equal(arbP3.applyHomeBedBonus, false);
  assert.equal(arbP3.nightDecayRelief, 0);

  // 早醒立即释放 P1：主动 wake 后 P3
  const stWake = mkSleep();
  stWake.knowledgeSystem = freshState(base).knowledgeSystem;
  stWake.moodFacets = freshState(base).moodFacets;
  const wakeRes = applyAct(stWake, 'wake', new Date(sFrom + 2 * 3_600_000), {
    phase: 'staying',
    strictHome: false,
    hotelTier: 'view',
    travelSleepSlice: p1Slice('comfort_king'),
    roomTypeId: 'comfort_king',
  });
  assert.equal(wakeRes.ok, true);
  assert.equal(stWake.earlyWakeSessionId, 'sess-1');
  const arbAfterWake = resolveSleepArbitrationSlice(stWake, { phase: 'staying', travelSleepSlice: p1Slice(), roomTypeId: 'comfort_king' }, sFrom + 2 * 3_600_000 + 1000);
  assert.equal(arbAfterWake.level, 'P3_awake', '早醒后必须立即释放 P1');
  assert.match(arbAfterWake.reason, /早醒/);

  // 14h 固定起点 TTL：到期立即失效回落
  const sliceLong = p1Slice();
  const stTtl = mkSleep({
    asleepUntil: new Date(sFrom + TRAVEL_SLEEP_TTL_MS + 3_600_000).toISOString(),
  });
  const beforeTtl = resolveSleepArbitrationSlice(stTtl, { phase: 'staying', travelSleepSlice: sliceLong }, sliceLong.expiresAtMs - 1);
  assert.equal(beforeTtl.level, 'P1_travel');
  const atTtl = resolveSleepArbitrationSlice(stTtl, { phase: 'staying', travelSleepSlice: sliceLong }, sliceLong.expiresAtMs);
  assert.notEqual(atTtl.level, 'P1_travel', '超过 14h 固定起点 TTL 必须失效');
  assert.match(atTtl.reason, /14h|TTL/);

  // 醒来结算 nightRecovery 按 sleepSessionId 幂等 1 次：comfort_king 15% / scenic_suite 25% 不叠加
  const runWake = (roomTypeId, stateOver = {}) => {
    const st = mkSleep(stateOver);
    st.money.ownCash = 1000; st.money.allowanceCash = 500; st.money.cash = 1500;
    const wakeAt = new Date(sUntil + 60_000);
    const ext = {
      phase: 'staying', strictHome: false, hotelTier: 'view',
      journeySleep: { phase: 'staying', travelSleepSlice: p1Slice(roomTypeId), roomTypeId },
      awayMs: 0,
    };
    const r1 = advance(st, wakeAt, ext);
    assert.equal(r1.woke?.reason, 'enough');
    const snap1 = { fatigue: st.moodFacets.fatigue, cozy: st.moodFacets.cozy, applied: [...(st.appliedSleepRecoverySessionIds ?? [])], rec: st.sleepRecoveryApplied };
    // 再 advance 数小时（无睡眠）：绝不再次叠加加成
    advance(st, new Date(wakeAt.getTime() + 2 * 3_600_000), { ...ext, journeySleep: { phase: 'home', travelSleepSlice: null, roomTypeId: null } });
    return { st, snap1 };
  };
  const comfort = runWake('comfort_king');
  const budget = runWake('budget_std');
  assert.deepEqual(comfort.snap1.applied, ['sess-1'], '只按 sleepSessionId 生效一次');
  assert.equal(comfort.snap1.rec.fatigueExtraRelief, 0.15);
  assert.equal(comfort.snap1.rec.cozyDelta, 4);
  assert.ok(comfort.snap1.fatigue < budget.snap1.fatigue, '舒适大床应额外缓解疲劳');
  assert.deepEqual(comfort.st.appliedSleepRecoverySessionIds, ['sess-1'], '重复 advance 仍只记录一次生效');
  assert.equal(comfort.st.sleepRecoveryApplied.appliedAtMs, comfort.snap1.rec.appliedAtMs, '重复 advance 不重新结算夜宿恢复');
  assert.ok(comfort.st.moodFacets.fatigue > comfort.snap1.fatigue - 1e-6, '重复 advance 不叠床加成（疲劳只回归不额外再降）');
  assert.ok(comfort.st.moodFacets.cozy <= comfort.snap1.cozy + 10, '重复 advance 不再叠加 cozyDelta；只随时间自然回归');
  const scenic = runWake('scenic_suite');
  assert.equal(scenic.snap1.rec.fatigueExtraRelief, 0.25);
  assert.equal(scenic.snap1.rec.cozyDelta, 8);
  assert.ok(scenic.snap1.fatigue < comfort.snap1.fatigue, '景观房额外缓解高于舒适大床');
  assert.deepEqual(scenic.snap1.applied, ['sess-1']);

  // broadcastLife 单点写入 life-public.json sleepSlice
  const dir = mkdtempSync(join(tmpdir(), 'life-dlc2-37-sleep-'));
  try {
    const now = base;
    const { world } = await startWorld(dir, now, { dlcCompanionEnabled: true });
    world.state.asleepFrom = new Date(sFrom).toISOString();
    world.state.asleepUntil = new Date(sUntil).toISOString();
    world.state.sleepSessionId = 'sess-1';
    world.state.homeDecor = {
      ownedIds: ['bd_bed_whale'], placed: {}, honorCabinet: [], photoWallIds: [],
    };
    writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({
      schema: 1, phase: 'staying', hotelTier: 'view', lodgingRoomTypeId: 'comfort_king',
      travelSleepSlice: p1Slice('comfort_king'), updatedAt: now.toISOString(),
    }), 'utf8');
    world.journey = (await import('../src/bridge.ts')).readJourney(dir, now);
    world.broadcastLife(new Date(sFrom + 2 * 3_600_000));
    const pub = JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8'));
    assert.equal(pub.sleepSlice.level, 'P1_travel');
    assert.equal(pub.sleepSlice.applyHomeBedBonus, false);
    assert.equal(pub.sleepSlice.nightDecayRelief, 0);
    assert.equal(pub.phase, undefined, 'life-public 不新增第 7 主导航/遥控按钮字段');
    await world.stop();
  } finally {
    cleanupDir(dir);
  }
});
