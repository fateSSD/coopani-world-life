import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { fullMarketPrices } from '../src/state.ts';

const BASE_NOW = new Date('2026-12-28T12:30:29+08:00');
const TIMEOUT_MS = 3000;

function withTimeout(promise, label, ms = TIMEOUT_MS) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`操作超时（>${ms}ms），疑似死锁：${label}`)), ms);
    }),
  ]);
}

function mkHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    store: {},
    drainPendingEvents: async () => [],
    pushEvent: async (e) => e,
    pushDeferred: () => {},
  };
}

async function mkWorld(dir = mkdtempSync(join(tmpdir(), 'life-rw-deadlock-'))) {
  const clockRef = { now: new Date(BASE_NOW.getTime()) };
  const world = new LifeWorld({
    cfg: {
      ...LIFE_DEFAULTS(),
      enabled: true,
      hubUrl: '',
      townUrl: '',
      tickMs: 3_600_000,
      weatherMode: 'builtin',
      dlcEstateEnabled: true,
      dlcCompanionEnabled: true,
      dlcCareerAcademyEnabled: true,
    },
    dataDir: dir,
    botName: '汐汐',
    now: () => clockRef.now,
  });
  await world.start(mkHost());
  Object.assign(world.state.money, { ownCash: 5000, allowanceCash: 500, cash: 5500 });
  world.state.vitals = { food: 40, energy: 90, clean: 85, fun: 60, social: 60 };
  const tool = (name, args = {}) => {
    const def = world.tools().find((t) => t.name === name);
    assert.ok(def, `未找到工具 ${name}`);
    return def.handler(args);
  };
  return { world, dir, clockRef, tool };
}

function setActiveSharedLease(world, dir, nowMs) {
  world.state.sharedLease = {
    leaseId: 'L-deadlock-1',
    status: 'ACTIVE',
    active: true,
    stale: false,
    partnerId: 'duoB',
    partnerName: '芙洛洛',
    splitRatio: 0.5,
    myMonthlyShare: 400,
    myDailyRent: 13.33,
    fullMonthly: 800,
    homeTier: 'old',
    townName: '兰州',
    allowRentAdvance: false,
    updatedAtMs: nowMs,
    appliedIds: ['lock:L-deadlock-1'],
    leaseReceipts: [],
    transferReceipts: [],
    rentShortfallRequests: [],
    lastReceiptWriteMs: 0,
  };
  writeFileSync(
    join(dir, 'duo-shared-lease.json'),
    JSON.stringify({
      schemaVersion: 1,
      updatedAtMs: nowMs,
      selfPetId: 'duoA',
      partnerPetId: 'duoB',
      partnerName: '芙洛洛',
      activeLease: {
        leaseId: 'L-deadlock-1',
        status: 'ACTIVE',
        townName: '兰州',
        street: '张掖路',
        homeTier: 'old',
        rentMult: 1,
        fullMonthly: 800,
        mySplitRatio: 0.5,
        myDailyRent: 13.33,
        myDepositRequired: 0,
        allowRentAdvance: false,
        effectiveAtMs: nowMs - 3_600_000,
      },
      pendingTransfers: [],
    }),
  );
}

function pickUseNowMarketItem(now) {
  const list = fullMarketPrices(now, { phase: 'home', city: '兰州' });
  const hit = list.find((p) => p.itemKind === 'snack' || p.itemKind === 'drink' || p.itemKind === 'meal');
  assert.ok(hit, '本地早晚市应存在可触发 applyBuyAndUseNow 的小吃/饮品/熟食');
  return hit.item;
}

function assertLocksClear(world, label) {
  assert.equal(world.coopPumping, false, `${label} 后 coopPumping 必须归零`);
  assert.equal(world.settleFlight, null, `${label} 后 settleFlight 必须归零`);
}

async function exerciseAllEightEntryPoints(env, tag) {
  const { world, tool, clockRef } = env;
  const buyItem = pickUseNowMarketItem(clockRef.now);
  const cases = [
    ['life_item_use(list)', () => tool('life_item_use', { mode: 'list' })],
    ['life_item_use(cabinet)', () => tool('life_item_use', { mode: 'cabinet', item_id: 'missing_item' })],
    ['life_item_use(consume)', () => tool('life_item_use', { mode: 'consume', item_id: 'missing_item' })],
    ['life_journey_unpack(inspect)', () => tool('life_journey_unpack', { action: 'inspect' })],
    ['life_journey_unpack(display_cabinet)', () => tool('life_journey_unpack', { action: 'display_cabinet', bundleItemId: 'missing_bundle' })],
    ['life_buy(use_now=true)', async () => {
      const cashBefore = world.state.money.cash;
      const r = await tool('life_buy', { source: 'market', itemId: buyItem, use_now: true });
      assert.ok(world.state.money.cash < cashBefore, `${tag}:life_buy(use_now=true) 应真正成交并进入 applyBuyAndUseNow，实际返回：${JSON.stringify(r)}`);
      clockRef.now = new Date(clockRef.now.getTime() + 30 * 60_000);
      return r;
    }],
    ['life_school(enroll)', () => tool('life_school', { action: 'enroll', major: 'craft', tier: 'basic' })],
    ['life_career(exam)', () => tool('life_career', { action: 'exam', major: 'craft', level: 'junior' })],
  ];
  for (const [label, run] of cases) {
    const res = await withTimeout(run(), `${tag}:${label}`);
    assert.ok(res && typeof res === 'object', `${tag}:${label} 应返回对象结果`);
    assertLocksClear(world, `${tag}:${label}`);
  }
}

test('8 处入口回归：空 duo-coop-actions.json 存在时不自锁且锁状态归零', async () => {
  const env = await mkWorld();
  try {
    setActiveSharedLease(env.world, env.dir, env.clockRef.now.getTime());
    writeFileSync(
      join(env.dir, 'duo-coop-actions.json'),
      JSON.stringify({
        protocolVersion: 2,
        schemaVersion: 1,
        hubMeta: {},
        tickets: [],
        ackedTicketIds: [],
        ackedSeqs: [],
        reconcileHold: false,
        effectiveFloor: 0,
      }),
    );
    await exerciseAllEightEntryPoints(env, 'empty-actions-file');
  } finally {
    env.world.stop();
    rmSync(env.dir, { recursive: true, force: true });
  }
});

test('8 处入口回归：有效 duo-coop-actions.json 票据经 life_item_use(list) 正常消费不静默跳过', async () => {
  const env = await mkWorld();
  try {
    const { world, dir, clockRef, tool } = env;
    const nowMs = clockRef.now.getTime();
    setActiveSharedLease(world, dir, nowMs);
    const id = await world.panelInvoke('now', 'coop_identity');
    const pk = `hub1:${id.saveInstanceId}:${id.saveGeneration}:fix-deadlock:initiator`;
    const ticketId = 'psp_fix_deadlock_1';
    const preauthEnvelope = {
      preauthKey: pk,
      role: 'initiator',
      originHubUuid: 'hub1',
      roomUuid: 'room1',
      roomGeneration: 1,
      leaseId: 'L-deadlock-1',
      initiatorDuoId: 'duoA',
      initiatorSaveId: id.saveInstanceId,
      initiatorSaveGen: id.saveGeneration,
      targetDuoId: 'duoB',
      targetSaveId: 'saveB',
      targetSaveGen: 1,
      actionType: 'gift_roommate',
      paramsHash: 'ph-fix-deadlock',
      trustedAmountCents: 100,
      originDateKey: id.dateKey,
    };
    const ticket = {
      protocolVersion: 2,
      schemaVersion: 1,
      ticketId,
      stage: 'preauth_spend',
      originHubUuid: 'hub1',
      roomUuid: 'room1',
      roomGeneration: 1,
      leaseId: 'L-deadlock-1',
      actionType: 'gift_roommate',
      params: { giftKind: 'cash', amount: 1 },
      paramsHash: 'ph-fix-deadlock',
      serviceDate: id.dateKey,
      trustedAmountCents: 100,
      executor: {
        executorRole: 'initiator',
        executorDuoId: 'duoA',
        executorSaveId: id.saveInstanceId,
        executorSaveGen: id.saveGeneration,
      },
      preauthKey: pk,
      preauthEnvelope,
      createdAtMs: nowMs,
    };
    writeFileSync(
      join(dir, 'duo-coop-actions.json'),
      JSON.stringify({
        protocolVersion: 2,
        schemaVersion: 1,
        hubMeta: {},
        tickets: [ticket],
        ackedTicketIds: [],
        ackedSeqs: [],
        reconcileHold: false,
        effectiveFloor: 0,
      }),
    );

    const res = await withTimeout(tool('life_item_use', { mode: 'list' }), 'valid-ticket:life_item_use(list)');
    assert.match(String(res?.text ?? ''), /生效中工坊 Buff/, 'life_item_use(list) 应正常返回列表文本');
    assertLocksClear(world, 'valid-ticket:life_item_use(list)');

    assert.ok(Number(world.state.duoCoopStateSeq) >= 1, '有效票据必须已被 pumpDuoCoop 消费并推进 duoCoopStateSeq');
    assert.equal(world.state.duoCoopPreauths?.[pk]?.status, 'ACTIVE', '有效 preauth_spend 票据应真实写入 ACTIVE 预授权记录');
    assert.ok(existsSync(join(dir, 'duo-coop-guard.json')), '应落盘 duo-coop-guard.json');
    assert.ok(existsSync(join(dir, 'duo-coop-receipts.json')), '应落盘 duo-coop-receipts.json');
    const receiptsFile = JSON.parse(readFileSync(join(dir, 'duo-coop-receipts.json'), 'utf8'));
    const rec = Array.isArray(receiptsFile.receipts) ? receiptsFile.receipts.find((r) => r.ticketId === ticketId) : null;
    assert.ok(rec && rec.status === 'committed', `duo-coop-receipts.json 应包含 committed 回执，实际：${JSON.stringify(rec)}`);

    // 票据消费后继续覆盖全部 8 处入口均不自锁
    await exerciseAllEightEntryPoints(env, 'after-valid-ticket');
  } finally {
    env.world.stop();
    rmSync(env.dir, { recursive: true, force: true });
  }
});

test('8 处入口回归：仅 state.duoCoopStateSeq = 1 或 state.duoCoopQuarantine 为真时均不自锁', async () => {
  const envSeq = await mkWorld();
  try {
    envSeq.world.state.duoCoopStateSeq = 1;
    await exerciseAllEightEntryPoints(envSeq, 'state-seq-only');
  } finally {
    envSeq.world.stop();
    rmSync(envSeq.dir, { recursive: true, force: true });
  }

  const envQuarantine = await mkWorld();
  try {
    envQuarantine.world.state.duoCoopQuarantine = {
      reason: 'TEST_QUARANTINE',
      atMs: envQuarantine.clockRef.now.getTime(),
    };
    await exerciseAllEightEntryPoints(envQuarantine, 'state-quarantine-only');
  } finally {
    envQuarantine.world.stop();
    rmSync(envQuarantine.dir, { recursive: true, force: true });
  }
});

test('并发防 AB-BA 互锁回归：life_status 与多个写/读工具在协作桥激活下并发零互锁', async () => {
  const env = await mkWorld();
  try {
    const { world, dir, clockRef, tool } = env;
    const nowMs = clockRef.now.getTime();
    setActiveSharedLease(world, dir, nowMs);
    world.state.duoCoopStateSeq = 1;
    const id = await world.panelInvoke('now', 'coop_identity');
    const pk = `hub1:${id.saveInstanceId}:${id.saveGeneration}:ab-ba:initiator`;
    const ticketId = 'psp_abba_1';
    const preauthEnvelope = {
      preauthKey: pk,
      role: 'initiator',
      originHubUuid: 'hub1',
      roomUuid: 'room1',
      roomGeneration: 1,
      leaseId: 'L-deadlock-1',
      initiatorDuoId: 'duoA',
      initiatorSaveId: id.saveInstanceId,
      initiatorSaveGen: id.saveGeneration,
      targetDuoId: 'duoB',
      targetSaveId: 'saveB',
      targetSaveGen: 1,
      actionType: 'gift_roommate',
      paramsHash: 'ph-abba',
      trustedAmountCents: 200,
      originDateKey: id.dateKey,
    };
    writeFileSync(
      join(dir, 'duo-coop-actions.json'),
      JSON.stringify({
        protocolVersion: 2,
        schemaVersion: 1,
        hubMeta: {},
        tickets: [{
          protocolVersion: 2,
          schemaVersion: 1,
          ticketId,
          stage: 'preauth_spend',
          originHubUuid: 'hub1',
          roomUuid: 'room1',
          roomGeneration: 1,
          leaseId: 'L-deadlock-1',
          actionType: 'gift_roommate',
          params: { giftKind: 'cash', amount: 2 },
          paramsHash: 'ph-abba',
          serviceDate: id.dateKey,
          trustedAmountCents: 200,
          executor: {
            executorRole: 'initiator',
            executorDuoId: 'duoA',
            executorSaveId: id.saveInstanceId,
            executorSaveGen: id.saveGeneration,
          },
          preauthKey: pk,
          preauthEnvelope,
          createdAtMs: nowMs,
        }],
        ackedTicketIds: [],
        ackedSeqs: [],
        reconcileHold: false,
        effectiveFloor: 0,
      }),
    );
    writeFileSync(
      join(dir, 'duo-coop-guard.json'),
      JSON.stringify({
        protocolVersion: 2,
        schemaVersion: 1,
        saveInstanceId: id.saveInstanceId,
        saveGeneration: id.saveGeneration,
        stateSeq: 1,
        updatedAtMs: nowMs,
      }),
    );

    // 放大 AB-BA 交错窗口：让 pumpSharedLease 额外让出一个事件循环周期，确保并发方同时竞争 settleFlight 与 stateWriteChain
    const origPumpLease = world.pumpSharedLease.bind(world);
    world.pumpSharedLease = async (now) => {
      await new Promise((r) => setTimeout(r, 20));
      return origPumpLease(now);
    };

    const buyItem = pickUseNowMarketItem(clockRef.now);
    const results = await withTimeout(
      Promise.all([
        tool('life_status', {}),
        tool('life_item_use', { mode: 'list' }),
        tool('life_item_use', { mode: 'consume', item_id: 'missing_item' }),
        tool('life_journey_unpack', { action: 'inspect' }),
        tool('life_buy', { source: 'market', itemId: buyItem, use_now: true }),
      ]),
      'concurrent-ab-ba',
    );

    assert.equal(results.length, 5);
    assert.match(String(results[1]?.text ?? ''), /生效中工坊 Buff/);
    assertLocksClear(world, 'concurrent-ab-ba');
    // 票据只应消费一次，且状态与并发买小吃写入保持一致（无双处理、无回滚丢状态）
    const rc = JSON.parse(readFileSync(join(dir, 'duo-coop-receipts.json'), 'utf8'));
    const matching = (rc.receipts ?? []).filter((r) => r.ticketId === ticketId);
    assert.equal(matching.length, 1, '并发下同一协作票据应严格消费一次');
    assert.equal(matching[0]?.status, 'committed', `并发消费的协作票据应为 committed，实际：${JSON.stringify(matching[0])}`);
    assert.equal(world.state.duoCoopPreauths?.[pk]?.status, 'ACTIVE', '并发写入后协作预授权记录不应被覆盖丢失');
    assert.ok(world.state.money.cash < 5500, '并发 life_buy 扣款落盘应与协作消费同时保留');
  } finally {
    env.world.stop();
    rmSync(env.dir, { recursive: true, force: true });
  }
});

test('竞态过期守卫回归：settleBeforeTool 或排队期间 stateGeneration 换代后安全中止不污染新状态', async () => {
  const env = await mkWorld();
  try {
    const { world, clockRef } = env;

    // 场景 A：settleBeforeTool 执行期间发生 stateGeneration 换代（例如外部切档/重置），runStateMutation 必须返回 STATE_CLEARED 且不执行 mutator
    const origSettle = world.settleBeforeTool.bind(world);
    let mutatorCalledA = false;
    const genA = world.stateGeneration;
    world.settleBeforeTool = async () => {
      await Promise.resolve();
      world.stateGeneration += 1;
    };
    const resA = await withTimeout(
      world.runStateMutation(clockRef.now, { settle: true, expectedGeneration: genA }, (draft) => {
        mutatorCalledA = true;
        draft.money.ownCash = 123456;
        return { ok: true };
      }),
      'stale-during-settle',
    );
    world.settleBeforeTool = origSettle;
    assert.equal(resA.ok, false);
    assert.equal(resA.errorCode, 'STATE_CLEARED');
    assert.equal(mutatorCalledA, false, '结算期换代后不得执行 mutator');
    assert.notEqual(world.state.money.ownCash, 123456, '结算期换代后不得污染新状态');

    // 场景 B：进入 runStateWrite 排队等待前序写事务期间 stateGeneration 换代，队内 isStale() 仍拦截并不执行 mutator
    let releaseBlocker;
    const blockerEntered = new Promise((resolve) => {
      void world.runStateWrite(async () => {
        resolve();
        await new Promise((r) => { releaseBlocker = r; });
      });
    });
    await blockerEntered;

    let mutatorCalledB = false;
    const genB = world.stateGeneration;
    const pendingB = world.runStateMutation(clockRef.now, { settle: false, expectedGeneration: genB }, (draft) => {
      mutatorCalledB = true;
      draft.money.ownCash = 654321;
      return { ok: true };
    });
    // 排队期间模拟 clear() 换代
    world.stateGeneration += 1;
    releaseBlocker();

    const resB = await withTimeout(pendingB, 'stale-while-queued-in-runStateWrite');
    assert.equal(resB.ok, false);
    assert.equal(resB.errorCode, 'STATE_CLEARED');
    assert.equal(mutatorCalledB, false, '入队等待期间换代后不得执行 mutator');
    assert.notEqual(world.state.money.ownCash, 654321, '入队等待期间换代后不得污染新状态');

    // 场景 C：真实 clear() 发生在 settleBeforeTool 异步让出期间，不留死锁且后续新代次请求恢复正常
    let releasePump;
    const origPumpLease = world.pumpSharedLease.bind(world);
    const pumpStarted = new Promise((resolve) => {
      world.pumpSharedLease = async () => {
        resolve();
        await new Promise((r) => { releasePump = r; });
      };
    });
    setActiveSharedLease(world, env.dir, clockRef.now.getTime());
    let mutatorCalledC = false;
    const genC = world.stateGeneration;
    const pendingC = world.runStateMutation(clockRef.now, { settle: true, expectedGeneration: genC }, (draft) => {
      mutatorCalledC = true;
      draft.money.ownCash = 999999;
      return { ok: true };
    });
    await pumpStarted;
    const clearStorage = world.webUi().storage.find((s) => s.key === 'life.state');
    assert.ok(clearStorage, '应能获取真实 life.state 清档入口');
    clearStorage.clear();
    releasePump();
    const resC = await withTimeout(pendingC, 'real-clear-during-settle');
    world.pumpSharedLease = origPumpLease;
    assert.equal(resC.ok, false);
    assert.equal(resC.errorCode, 'STATE_CLEARED');
    assert.equal(mutatorCalledC, false, '真实 clear() 后旧请求 mutator 不得执行');
    assert.notEqual(world.state.money.ownCash, 999999, '真实 clear() 后旧请求不得污染新档');
    assertLocksClear(world, 'real-clear-during-settle');

    // 后续新代次调用仍可正常通过
    const afterRes = await withTimeout(env.tool('life_item_use', { mode: 'list' }), 'post-clear-recovery');
    assert.match(String(afterRes?.text ?? ''), /生效中工坊 Buff/);
  } finally {
    env.world.stop();
    rmSync(env.dir, { recursive: true, force: true });
  }
});
