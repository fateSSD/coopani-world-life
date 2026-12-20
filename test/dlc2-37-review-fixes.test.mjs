import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import {
  StateStore, freshState, normalize, advance, applyAct, resolveSleepArbitrationSlice,
} from '../src/state.ts';
import { normalizeReturnBundles, ingestJourneyReturnBundles } from '../src/journey-unpack.ts';

function cleanupDir(dir) { rmSync(dir, { recursive: true, force: true }); }
function makeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
  };
}
async function startWorld(dir, now, patch = {}) {
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', ...patch },
    dataDir: dir, botName: '大肥鱼', now: () => now,
  });
  await world.start(makeHost());
  return world;
}
function writePending(dir, name, obj) {
  mkdirSync(join(dir, 'life-pending'), { recursive: true });
  writeFileSync(join(dir, 'life-pending', name), JSON.stringify(obj), 'utf8');
}
async function settle(world) {
  await world.tools().find((t) => t.name === 'life_status').handler({});
}
function readJson(file) { return JSON.parse(readFileSync(file, 'utf8')); }

test('R2 降房逐夜退款不重复累计：回执夜份额/账户/总分自洽，异常保留原票待核查', async () => {
  const now = new Date('2026-12-05T10:00:00+08:00');
  const dk = '2026-12-05', dk2 = '2026-12-06';
  const dir = mkdtempSync(join(tmpdir(), 'life-37-r2-'));
  try {
    const world = await startWorld(dir, now);
    world.state.money.ownCash = 49050;
    world.state.money.allowanceCash = 950;
    world.state.money.cash = 50000;
    world.store.save(world.state);

    // 原款 800（零花两晚各 400）
    writePending(dir, 'orig.json', {
      id: 'orig', kind: 'travel_basic', source: 'journey', amount: 800, scope: 'basic_living',
      stayKey: 'xining|stay', changeVersion: 0, nightDateKeys: [dk, dk2],
    });
    await settle(world);
    // 升房补差 400：零花余 150 + 自有 250（逐晚自有 125 / 零花 75）
    writePending(dir, 'surcharge.json', {
      id: 'surcharge', kind: 'travel_basic', source: 'journey', amount: 400, scope: 'basic_living',
      stayKey: 'xining|stay', changeVersion: 1, nightDateKeys: [dk, dk2],
    });
    await settle(world);
    const before = { own: world.state.money.ownCash, allow: world.state.money.allowanceCash };
    assert.equal(before.own, 48800);
    assert.equal(before.allow, 0);

    // 两晚 600 → 166：票面 nightDeltas 逐夜 -434（总计 868）
    const refundTicket = {
      id: 'ref-down', kind: 'travel_refund', source: 'journey', amount: 868,
      refundKey: 'xining|stay:2:refund', stayKey: 'xining|stay', changeVersion: 2,
      rollbackRoomTypeId: 'scenic_suite',
      nightDateKeys: [dk, dk2],
      nightDeltas: { [dk]: -434, [dk2]: -434 },
      paymentRefs: [
        { pendingId: 'orig', dateKey: dk },
        { pendingId: 'surcharge', dateKey: dk },
        { pendingId: 'orig', dateKey: dk2 },
        { pendingId: 'surcharge', dateKey: dk2 },
      ],
    };
    writePending(dir, 'ref-down.json', refundTicket);
    await settle(world);

    const receiptPath = join(dir, 'life-pending', 'receipts', 'ref-down.json');
    assert.equal(existsSync(receiptPath), true, '自洽回执应写出');
    const rc = readJson(receiptPath);
    assert.equal(rc.status, 'applied');
    assert.equal(rc.ownBack, 180.83);
    assert.equal(rc.allowBack, 687.17);
    assert.equal(rc.totalRefund, 868, '总分 = ownBack + allowBack = 票面 amount');
    assert.equal(Math.round((rc.ownBack + rc.allowBack) * 100), 86800);
    // 逐夜仅累计一次：每晚 434（不再是 800+/700+ 的翻倍错误）
    assert.equal(rc.nightShares[dk].totalRefunded, 434);
    assert.equal(rc.nightShares[dk2].totalRefunded, 434);
    const sumNightOwn = Object.values(rc.nightShares).reduce((a, s) => a + Math.round(s.ownRefunded * 100), 0);
    const sumNightAllow = Object.values(rc.nightShares).reduce((a, s) => a + Math.round(s.allowanceRefunded * 100), 0);
    assert.equal(sumNightOwn, 18083, '逐夜自有退款合计 = 回执/钱包 ownBack');
    assert.equal(sumNightAllow, 68717, '逐夜零花退款合计 = 回执/钱包 allowBack');
    assert.equal(sumNightOwn + sumNightAllow, 86800, '各夜之和 = 总分');
    assert.deepEqual(rc.nightShares[dk], { ownRefunded: 125, allowanceRefunded: 309, totalRefunded: 434 });
    assert.deepEqual(rc.nightShares[dk2], { ownRefunded: 55.83, allowanceRefunded: 378.17, totalRefunded: 434 });
    // 钱包只退一次且与回执一致
    assert.equal(world.state.money.ownCash, 48980.83);
    assert.equal(world.state.money.allowanceCash, 687.17);
    assert.equal(world.state.money.cash, 49668);
    assert.equal(world.state.pendingPayments.orig.allowanceRefunded, 687.17);
    assert.equal(world.state.pendingPayments.surcharge.ownRefunded, 180.83);
    const disk = readJson(join(dir, 'life-state.json'));
    assert.deepEqual(disk.pendingReceiptRecords['ref-down'].nightShares, rc.nightShares);
    assert.equal(disk.pendingReceiptRecords['ref-down'].totalRefund, 868);

    // 同 refundKey 重放新 ID：拒退且不改动钱包/夜份额
    writePending(dir, 'ref-down-2.json', { ...refundTicket, id: 'ref-down-2' });
    await settle(world);
    assert.equal(world.state.money.ownCash, 48980.83);
    assert.equal(world.state.money.allowanceCash, 687.17);
    const rc2 = readJson(join(dir, 'life-pending', 'receipts', 'ref-down-2.json'));
    assert.equal(rc2.status, 'rejected');
    assert.equal(rc2.reason, 'DUPLICATE_REFUND_KEY');
  } finally {
    cleanupDir(dir);
  }

  // 异常/不平/超限：不出票、不补扣、不应用，原票保留待核查；重试幂等不重复累计
  const dirBad = mkdtempSync(join(tmpdir(), 'life-37-r2-bad-'));
  try {
    const world = await startWorld(dirBad, now);
    world.state.money.ownCash = 1000;
    world.state.money.allowanceCash = 0;
    world.state.money.cash = 1000;
    world.store.save(world.state);
    writePending(dirBad, 'pay.json', {
      id: 'pay', kind: 'travel_basic', source: 'journey', amount: 800, scope: 'basic_living',
      stayKey: 's', changeVersion: 0, nightDateKeys: [dk, dk2],
    });
    await settle(world);
    // 钱包实际 own 1000→200? pay 800 basic_living uses own 800 (no allowance) -> own200
    assert.equal(world.state.money.ownCash, 200);
    const bad = {
      id: 'ref-bad-sum', kind: 'travel_refund', source: 'journey', amount: 700,
      refundKey: 'rk-bad', stayKey: 's', changeVersion: 1, nightDateKeys: [dk, dk2],
      nightDeltas: { [dk]: -300, [dk2]: -300 }, // 合计 600 ≠ 票面 700
      paymentRefs: [{ pendingId: 'pay', dateKey: dk }, { pendingId: 'pay', dateKey: dk2 }],
    };
    writePending(dirBad, 'ref-bad-sum.json', bad);
    await settle(world);
    assert.equal(world.state.money.ownCash, 200, '不平退款不得入账');
    assert.equal(world.state.money.allowanceCash, 0);
    assert.equal(existsSync(join(dirBad, 'life-pending', 'receipts', 'ref-bad-sum.json')), false, '异常不出回执');
    assert.equal(existsSync(join(dirBad, 'life-pending', 'failed', 'ref-bad-sum.json')), false, '异常不按拒票归档');
    assert.equal(existsSync(join(dirBad, 'life-pending', 'ref-bad-sum.json')), true, '原票保留待核查');
    assert.equal(readJson(join(dirBad, 'life-state.json')).pendingReceiptRecords['ref-bad-sum'], undefined);
    assert.equal(world.state.pendingPayments.pay.ownRefunded, 0);
    // 重试幂等：仍不入账、不累计
    await settle(world);
    assert.equal(world.state.money.ownCash, 200);
    assert.equal(world.state.pendingPayments.pay.ownRefunded, 0);
    assert.equal(existsSync(join(dirBad, 'life-pending', 'ref-bad-sum.json')), true);

    // 超逐夜限额：总额 600 未超总可退 800，但夜 1 目标 500 > 该夜限额 400 → 保留原票不出票
    writePending(dirBad, 'ref-over.json', {
      id: 'ref-over', kind: 'travel_refund', source: 'journey', amount: 600,
      refundKey: 'rk-over', stayKey: 's', changeVersion: 1, nightDateKeys: [dk, dk2],
      nightDeltas: { [dk]: -500, [dk2]: -100 },
      paymentRefs: [{ pendingId: 'pay', dateKey: dk }, { pendingId: 'pay', dateKey: dk2 }],
    });
    await settle(world);
    assert.equal(world.state.money.ownCash, 200);
    assert.equal(existsSync(join(dirBad, 'life-pending', 'receipts', 'ref-over.json')), false);
    assert.equal(existsSync(join(dirBad, 'life-pending', 'ref-over.json')), true);
  } finally {
    cleanupDir(dirBad);
  }
});

test('R7 归途/照片队列不截断且跨重启完整；整趟 ACK 覆盖全部条目前保留未 ACK 项', () => {
  const base = new Date('2026-12-05T10:00:00+08:00');
  const dir = mkdtempSync(join(tmpdir(), 'life-37-r7-'));
  try {
    const raw = Array.from({ length: 51 }, (_, i) => ({
      tripId: `T${i}`, returnAt: base.toISOString(), homeCityId: 'lanzhou',
      souvenirs: [], tasteNotes: [], specialtyPacks: [],
      photos: Array.from({ length: i === 0 ? 61 : 25 }, (__, k) => ({
        bundleItemId: `p${i}-${k}`, photoId: `p${i}-${k}`, caption: 'P', fileRef: `p${i}-${k}`,
      })),
    }));
    const bundles = normalizeReturnBundles(raw);
    assert.equal(bundles.length, 51, '51 趟不得截成 50');
    assert.equal(bundles[0].photos.length, 61, '61 张照片不得截成 60');

    const st = freshState(base);
    const ing = ingestJourneyReturnBundles(st, bundles, base.getTime());
    assert.equal(st.dlcCompanion.unpackQueue.length, 61 + 50 * 25, '全部 1311 条目完整保留');
    assert.equal(st.dlcCompanion.ackedReturnTripIds.length, 51);
    assert.equal(st.dlcCompanion.ackedReturnItemIds.length, 1311);
    assert.ok(ing.trips.every((t) => t.tripAcked === true));

    // 21 趟合计 561 项（61+20*25）在 500 旧上限之上：跨 StateStore 重启完整
    const bundles21 = raw.slice(0, 21);
    const st2 = freshState(base);
    const res2 = ingestJourneyReturnBundles(st2, bundles21, base.getTime());
    assert.equal(st2.dlcCompanion.unpackQueue.length, 561, '不得被 500 截断');
    assert.equal(res2.trips.every((t) => t.tripAcked), true);
    const store = new StateStore(dir);
    store.save(st2);
    const loaded = store.load(base).state;
    assert.equal(loaded.dlcCompanion.unpackQueue.length, 561, '重载后队列仍完整');
    assert.equal(loaded.dlcCompanion.unpackQueue[0].bundleItemId, 'p0-0');
    assert.equal(loaded.dlcCompanion.unpackQueue[560].bundleItemId, 'p20-24');
    assert.equal(loaded.dlcCompanion.ackedReturnItemIds.length, 561);
    assert.equal(loaded.dlcCompanion.ackedReturnTripIds.length, 21);

    // 重复消费同批仅幂等跳过，不重复入队/不丢条目
    const again = ingestJourneyReturnBundles(loaded, bundles21, base.getTime() + 1000);
    assert.equal(again.changed, false);
    assert.equal(loaded.dlcCompanion.unpackQueue.length, 561);
  } finally {
    cleanupDir(dir);
  }
});

test('R8 卧铺 P1 命中同一真实非空会话与真实起点；空会话绝不 P1；旧档稳定迁移', () => {
  const base = new Date('2026-12-05T10:00:00+08:00');
  const now = base.getTime();
  const st = freshState(base);
  st.asleepFrom = new Date(now - 3_600_000).toISOString();
  st.asleepUntil = new Date(now + 8 * 3_600_000).toISOString();
  st.sleepSessionId = 'sleep-xyz';
  const activeRide = {
    active: true, sleepSessionId: 'sleep-xyz', sleepTag: 'sleep_travel_sleeper_train',
    roomTypeId: null, modeId: 'train', legId: 'A', tripId: 'trip-x',
    startedAtMs: now - 3_600_000, expiresAtMs: now - 3_600_000 + 14 * 3_600_000,
    endedAtMs: null, endReason: null,
  };
  const arbRide = resolveSleepArbitrationSlice(st, { phase: 'traveling', travelSleepSlice: activeRide }, now);
  assert.equal(arbRide.level, 'P1_travel', '卧铺同趟同真实会话必须命中 P1');
  assert.equal(arbRide.sleepSessionId, 'sleep-xyz');
  assert.equal(arbRide.startedAtMs, now - 3_600_000, '起点为真实入睡起点');
  assert.equal(arbRide.roomTypeId, null);

  // 起点被旧逻辑提前一小时：仍以 Life 真实入睡起点为准，不提前/不滑动
  const earlyStartRide = { ...activeRide, startedAtMs: now - 7_200_000, expiresAtMs: now - 7_200_000 + 14 * 3_600_000 };
  const arbEarlyStart = resolveSleepArbitrationSlice(st, { phase: 'traveling', travelSleepSlice: earlyStartRide }, now);
  assert.equal(arbEarlyStart.level, 'P1_travel');
  assert.equal(arbEarlyStart.startedAtMs, now - 3_600_000);
  assert.equal(arbEarlyStart.expiresAtMs, now - 3_600_000 + 14 * 3_600_000);

  // 空 Life 会话绝不命中 P1（新会话或旧 synthetic 都不行）
  const emptyState = { ...st, sleepSessionId: '' };
  assert.equal(resolveSleepArbitrationSlice(emptyState, { phase: 'traveling', travelSleepSlice: activeRide }, now).level !== 'P1_travel', true);
  assert.equal(resolveSleepArbitrationSlice({ ...st, sleepSessionId: '' }, {
    phase: 'traveling',
    travelSleepSlice: { ...activeRide, sleepSessionId: 'ride:A', startedAtMs: now - 7_200_000 },
  }, now).level !== 'P1_travel', true);
  // 异会话不命中
  assert.equal(resolveSleepArbitrationSlice({ ...st, sleepSessionId: 'other' }, { phase: 'staying', travelSleepSlice: activeRide }, now).level !== 'P1_travel', true);

  // 旧档 synthetic ride:A 切片迁移到当前真实非空会话 + 真实起点
  const legacySlice = { ...activeRide, sleepSessionId: 'ride:A', startedAtMs: now - 7_200_000, expiresAtMs: now - 7_200_000 + 14 * 3_600_000 };
  const arbLegacy = resolveSleepArbitrationSlice(st, { phase: 'traveling', travelSleepSlice: legacySlice }, now);
  assert.equal(arbLegacy.level, 'P1_travel');
  assert.equal(arbLegacy.sleepSessionId, 'sleep-xyz');
  assert.equal(arbLegacy.startedAtMs, now - 3_600_000);

  // 旧 Life 存档缺 sleepSessionId：normalize 按共同稳定规则补 sleep:<asleepFromMs>
  const legacyState = normalize({
    vitals: freshState(base).vitals,
    asleepFrom: new Date(now - 3_600_000).toISOString(),
    asleepUntil: new Date(now + 8 * 3_600_000).toISOString(),
  }, base);
  assert.equal(legacyState.sleepSessionId, `sleep:${now - 3_600_000}`);
});

test('R9 自然到点醒两种调度顺序一致、有效睡段持久且恢复幂等；真早醒不结算', () => {
  const base = new Date('2026-12-05T22:00:00+08:00');
  const t0 = base.getTime();
  const sUntil = t0 + 8 * 3_600_000;
  const wakeAt = new Date(sUntil + 6 * 60_000); // 8.1h
  const mkState = () => {
    const st = freshState(base);
    st.asleepFrom = new Date(t0).toISOString();
    st.asleepUntil = new Date(sUntil).toISOString();
    st.sleepSessionId = 'S';
    st.moodFacets = { cozy: 55, focus: 55, pride: 50, fatigue: 80, gloom: 15 };
    return st;
  };
  const activeSlice = {
    active: true, sleepSessionId: 'S', sleepTag: 'sleep_travel_comfort', roomTypeId: 'comfort_king',
    startedAtMs: t0, expiresAtMs: t0 + 14 * 3_600_000, endedAtMs: null, endReason: null,
  };
  const nowAfterWakeSlice = {
    ...activeSlice, active: false, endedAtMs: wakeAt.getTime(), endReason: 'natural_wake',
  };

  // 顺序 A：Jet 先巡检把自然醒写为 natural_wake/inactive
  const stA = mkState();
  const rA = advance(stA, wakeAt, {
    phase: 'staying', strictHome: false, hotelTier: 'view',
    journeySleep: { phase: 'staying', travelSleepSlice: nowAfterWakeSlice, roomTypeId: 'comfort_king' },
    awayMs: 0,
  });
  assert.equal(rA.woke?.reason, 'enough');
  assert.deepEqual(stA.appliedSleepRecoverySessionIds, ['S'], '自然到点醒应结算恢复一次');
  assert.equal(stA.sleepRecoveryApplied?.fatigueExtraRelief, 0.15);
  assert.equal(stA.sleepRecoveryApplied?.cozyDelta, 4);
  assert.equal(stA.earlyWakeSessionId ?? null, null, '自然到点醒不得标早醒');
  assert.equal(stA.lastSleepWake?.reason, 'enough');
  assert.ok(stA.lastSleepSegment);
  assert.equal(stA.lastSleepSegment.naturalWake, true);
  assert.equal(stA.lastSleepSegment.endReason, 'enough');
  assert.equal(stA.lastSleepSegment.sessionId, 'S');
  assert.equal(stA.lastSleepSegment.startedAtMs, t0);
  assert.equal(stA.lastSleepSegment.endedAtMs, sUntil);
  assert.equal(stA.lastSleepSegment.durationMs, 8 * 3_600_000);
  assert.equal(stA.validSleepSegments.length, 1);
  assert.equal(stA.validSleepSegments[0].sleepSessionId, 'S');
  assert.equal(stA.validSleepSegments[0].wakeReason, 'natural_wake');
  assert.equal(stA.validSleepSegments[0].endedAtMs, sUntil);

  // 顺序 B：Life 先 advance（切片仍是 active），之后 Journey 才巡检
  const stB = mkState();
  const rB = advance(stB, wakeAt, {
    phase: 'staying', strictHome: false, hotelTier: 'view',
    journeySleep: { phase: 'staying', travelSleepSlice: activeSlice, roomTypeId: 'comfort_king' },
    awayMs: 0,
  });
  assert.equal(rB.woke?.reason, 'enough');
  assert.deepEqual(stB.appliedSleepRecoverySessionIds, ['S']);
  assert.deepEqual(stB.lastSleepSegment, stA.lastSleepSegment, 'J先/L先有效睡段一致');
  assert.deepEqual(stB.validSleepSegments, stA.validSleepSegments);
  assert.equal(stB.sleepRecoveryApplied?.fatigueExtraRelief, stA.sleepRecoveryApplied?.fatigueExtraRelief);
  assert.equal(stB.moodFacets.fatigue, stA.moodFacets.fatigue, '两种顺序恢复后疲劳一致');

  // 历史自然醒切片在醒点前仍可仲裁 P1，已应用会话不再 recovery；实时醒后不延长 P1
  const histState = { ...mkState(), asleepFrom: '', asleepUntil: '', lastSleepWake: { sessionId: 'S', reason: 'enough' } };
  const evalMs = sUntil - 1;
  const hist = resolveSleepArbitrationSlice(histState, { phase: 'staying', travelSleepSlice: nowAfterWakeSlice }, evalMs);
  assert.equal(hist.level, 'P1_travel');
  assert.equal(hist.shouldApplyRecovery, true);
  const histOnce = resolveSleepArbitrationSlice(histState, {
    phase: 'staying', travelSleepSlice: nowAfterWakeSlice, appliedSleepSessionIds: ['S'],
  }, evalMs);
  assert.equal(histOnce.level, 'P1_travel');
  assert.equal(histOnce.shouldApplyRecovery, false, '同 sleepSessionId 恢复仅一次');
  const live = resolveSleepArbitrationSlice(histState, { phase: 'staying', travelSleepSlice: nowAfterWakeSlice }, wakeAt.getTime() + 60_000);
  assert.notEqual(live.level, 'P1_travel', '实时醒后不得延长 P1');

  // 重复 advance / 跨重启不重复恢复
  const fatigueAfter = stA.moodFacets.fatigue;
  advance(stA, new Date(wakeAt.getTime() + 3_600_000), {
    phase: 'staying', strictHome: false, hotelTier: 'view',
    journeySleep: { phase: 'home', travelSleepSlice: null, roomTypeId: null }, awayMs: 0,
  });
  assert.ok(stA.moodFacets.fatigue >= fatigueAfter - 1e-6, '重复 advance 不再叠加额外恢复');
  assert.deepEqual(stA.appliedSleepRecoverySessionIds, ['S']);
  const dir = mkdtempSync(join(tmpdir(), 'life-37-r9-'));
  try {
    const store = new StateStore(dir);
    store.save(stA);
    const loaded = store.load(wakeAt).state;
    assert.deepEqual(loaded.appliedSleepRecoverySessionIds, ['S']);
    assert.ok(loaded.validSleepSegments.some((s) => s.sleepSessionId === 'S' && s.wakeReason === 'natural_wake'));
    advance(loaded, new Date(wakeAt.getTime() + 2 * 3_600_000), {
      phase: 'home', journeySleep: { phase: 'home', travelSleepSlice: null }, awayMs: 0,
    });
    assert.deepEqual(loaded.appliedSleepRecoverySessionIds, ['S'], '跨重启不重复恢复');
  } finally {
    cleanupDir(dir);
  }

  // 真早醒（手动提前 wake）：记录 early_wake 睡段，不结算 P1 恢复且立即释放
  const stEarly = mkState();
  stEarly.knowledgeSystem = freshState(base).knowledgeSystem;
  const earlyAt = new Date(t0 + 2 * 3_600_000);
  const wr = applyAct(stEarly, 'wake', earlyAt, {
    phase: 'staying', strictHome: false, hotelTier: 'view',
    travelSleepSlice: activeSlice, roomTypeId: 'comfort_king',
  });
  assert.equal(wr.ok, true);
  assert.equal(stEarly.earlyWakeSessionId, 'S');
  assert.equal(stEarly.lastSleepWake?.reason, 'early_wake');
  assert.equal((stEarly.appliedSleepRecoverySessionIds ?? []).includes('S'), false, '真早醒不结算 P1 恢复');
  const earlySeg = stEarly.validSleepSegments.find((s) => s.sleepSessionId === 'S');
  assert.ok(earlySeg);
  assert.equal(earlySeg.wakeReason, 'early_wake');
  assert.equal(earlySeg.naturalWake, false);
  assert.equal(earlySeg.durationMs, 2 * 3_600_000);
  assert.notEqual(resolveSleepArbitrationSlice(stEarly, {
    phase: 'staying', travelSleepSlice: { ...activeSlice, active: false, endReason: 'early_wake', endedAtMs: earlyAt.getTime() },
  }, earlyAt.getTime() + 1000).level, 'P1_travel');
});
