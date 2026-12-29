import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { advance, freshState } from '../src/state.ts';
import {
  applyCoopTicket, requestCoopPreauth, releaseCoopPreauth, coopSaveIdentity,
  sickEpisodeIdOf, COOP_MEDICINE_PRICE_CENTS,
  processCoopActionsFile, writeDuoCoopGuardFile, writeDuoCoopReceiptsFile,
  evaluateLifeCoopGuard, readDuoCoopGuardFile, readCoopActionsFile,
} from '../src/duo-coop.ts';
import { createSafeSpendAuthorizer } from './_coop-test-helpers.mjs';

const NOW = new Date('2026-12-27T12:00:00+08:00');
const DATE = '2026-12-27';

function setActiveLease(st, partnerId = 'duoB', leaseId = 'L1', nowMs = NOW.getTime()) {
  st.sharedLease = {
    leaseId, status: 'ACTIVE', active: true, stale: false,
    partnerId, partnerName: partnerId === 'duoB' ? '小南' : '小北',
    splitRatio: 0.5, myMonthlyShare: 0, myDailyRent: 0, fullMonthly: 0,
    homeTier: 'old', townName: '兰州', allowRentAdvance: false, updatedAtMs: nowMs,
    appliedIds: [`lock:${leaseId}`], leaseReceipts: [], transferReceipts: [],
    rentShortfallRequests: [], lastReceiptWriteMs: 0,
  };
}

function mkState(tag, { own = 400, allowance = 500, lease = true, partner = 'duoB' } = {}) {
  const st = freshState(NOW);
  st.money.ownCash = own;
  st.money.allowanceCash = allowance;
  st.money.cash = own + allowance;
  const id = coopSaveIdentity(st, tag);
  if (lease) setActiveLease(st, partner);
  return { st, id };
}

function envOf(id, { reqId, role, actionType, paramsHash, amountCents = 0, leaseId = 'L1', targetSaveId = 'saveB', initiatorSaveId = 'saveA', roomGeneration = 1 }) {
  const isInit = role === 'initiator';
  const srcSaveId = isInit ? id.saveInstanceId : initiatorSaveId;
  const srcSaveGen = isInit ? id.saveGeneration : 1;
  const pk = `hub1:${srcSaveId}:${srcSaveGen}:${reqId}:${role}`;
  return {
    preauthKey: pk, role, originHubUuid: 'hub1', roomUuid: 'room1', roomGeneration, leaseId,
    initiatorDuoId: 'duoA', initiatorSaveId: isInit ? id.saveInstanceId : initiatorSaveId,
    initiatorSaveGen: isInit ? id.saveGeneration : 1,
    targetDuoId: 'duoB', targetSaveId: isInit ? targetSaveId : id.saveInstanceId,
    targetSaveGen: isInit ? 1 : id.saveGeneration,
    actionType, paramsHash: paramsHash ?? `ph-${actionType}-${reqId}`,
    trustedAmountCents: amountCents, originDateKey: DATE,
  };
}

function ctxOf(id, extra = {}) {
  return {
    now: NOW, dateKey: DATE,
    saveInstanceId: id.saveInstanceId, saveGeneration: id.saveGeneration,
    trustedSource: true, atHome: true, cityName: '兰州', strictHome: true, companionEnabled: true,
    ...extra,
  };
}

function ticketFrom(id, stage, opId, env, preauth, params = {}, extra = {}) {
  const role = stage === 'in' || stage === 'cancel_in' ? 'target' : 'initiator';
  const executorSaveId = role === 'target' ? env.targetSaveId : env.initiatorSaveId;
  const executorSaveGen = role === 'target' ? env.targetSaveGen : env.initiatorSaveGen;
  return {
    protocolVersion: 2, schemaVersion: 1,
    ticketId: extra.ticketId ?? `${stage}_${opId}`,
    stage, opId,
    originHubUuid: env.originHubUuid, roomUuid: env.roomUuid, roomGeneration: env.roomGeneration,
    leaseId: env.leaseId, actionType: env.actionType,
    params, paramsHash: env.paramsHash,
    serviceDate: extra.serviceDate ?? DATE, helperRewardDate: DATE,
    trustedAmountCents: env.trustedAmountCents,
    executor: {
      executorRole: role,
      executorDuoId: role === 'initiator' ? env.initiatorDuoId : env.targetDuoId,
      executorSaveId, executorSaveGen,
    },
    preauthKey: env.preauthKey,
    ...(extra.omitPreauthId ? {} : { preauthId: extra.preauthId ?? preauth?.preauthId }),
    preauthEnvelope: env,
    escrowPayload: extra.escrowPayload,
    escrowDigest: extra.escrowDigest,
    ...(extra.ticket ?? {}),
  };
}

function spendOut(st, id, env, opId, params, extra = {}) {
  return ticketFrom(id, 'out', opId, env, extra.preauth, params, extra);
}

test('P0-4 预授权：肯定性来源 + 有效新鲜租约 + 授权时点四闸冻结（30+30 后拒 1；同键幂等/冲突）', () => {
  const { st, id } = mkState('pre-gate');
  const env = envOf(id, { reqId: 'r1', role: 'initiator', actionType: 'gift_roommate', amountCents: 3000 });
  const raw = { preauthKey: env.preauthKey, role: 'initiator', preauthEnvelope: env, params: { giftKind: 'cash', amount: 30 } };
  // 无肯定性来源 / 无租约 / 失效租约全部拒绝
  assert.equal(requestCoopPreauth(st, raw, ctxOf(id, { trustedSource: false, authorizeSpend: createSafeSpendAuthorizer(st) })).code, 'COOP_UNTRUSTED_SOURCE');
  const noLease = mkState('pre-nolease', { lease: false });
  assert.equal(requestCoopPreauth(noLease.st, raw, ctxOf(noLease.id, { authorizeSpend: createSafeSpendAuthorizer(noLease.st) })).ok, false);
  const env2 = envOf(id, { reqId: 'r2', role: 'initiator', actionType: 'gift_roommate', amountCents: 3000 });
  const ctx = ctxOf(id, { authorizeSpend: createSafeSpendAuthorizer(st) });
  const r1 = requestCoopPreauth(st, raw, ctx);
  assert.equal(r1.ok, true, r1.reason);
  assert.ok(st.duoCoopPreauths[env.preauthKey]?.frozen?.idle, '授权时点应冻结 idle/原日/入桶信息');
  assert.equal(st.duoCoopPreauths[env.preauthKey].frozen.authorizedAmountCents, 3000);
  assert.equal(st.duoCoopPreauths[env.preauthKey].frozen.originDateKey, DATE);
  const r2raw = { preauthKey: env2.preauthKey, role: 'initiator', preauthEnvelope: env2, params: { giftKind: 'cash', amount: 30 } };
  const r2 = requestCoopPreauth(st, r2raw, ctx);
  assert.equal(r2.ok, true, r2.reason);
  const env3 = envOf(id, { reqId: 'r3', role: 'initiator', actionType: 'gift_roommate', amountCents: 100 });
  const r3 = requestCoopPreauth(st, { preauthKey: env3.preauthKey, role: 'initiator', preauthEnvelope: env3, params: { giftKind: 'cash', amount: 1 } }, ctx);
  assert.equal(r3.ok, false);
  assert.equal(r3.code, 'CURIOSITY_GUARD_BLOCKED');
  // 同键幂等 / 改金额冲突
  const r1b = requestCoopPreauth(st, raw, ctx);
  assert.equal(r1b.ok, true);
  assert.equal(r1b.reused, true);
  assert.equal(r1b.preauthId, r1.preauthId);
  const conflictEnv = { ...env, paramsHash: 'ph-other' };
  assert.equal(requestCoopPreauth(st, { preauthKey: env.preauthKey, role: 'initiator', preauthEnvelope: conflictEnv, params: { giftKind: 'cash', amount: 30 } }, ctx).code, 'COOP_PREAUTH_CONFLICT');
  // 有效租约过期/跨档/非 ACTIVE 都会被拒（新键）
  const env4 = envOf(id, { reqId: 'r4', role: 'initiator', actionType: 'gift_roommate', amountCents: 100 });
  const expiredSt = st;
  setActiveLease(expiredSt, 'duoB', 'L1', NOW.getTime() - 25 * 3_600_000);
  assert.equal(requestCoopPreauth(expiredSt, { preauthKey: env4.preauthKey, role: 'initiator', preauthEnvelope: env4, params: { giftKind: 'cash', amount: 1 } }, ctxOf(id, { authorizeSpend: createSafeSpendAuthorizer(expiredSt) })).ok, false);
});

test('P0-1/P0-4 释放凭据：缺信封/缺封键证明拒绝且不落墓碑；合法封键释放先到先墓碑；错角色/错档代拒绝', () => {
  const { st, id } = mkState('rel');
  const env = envOf(id, { reqId: 'x', role: 'initiator', actionType: 'gift_roommate', amountCents: 1000 });
  const ctx = ctxOf(id, { authorizeSpend: createSafeSpendAuthorizer(st) });
  assert.equal(requestCoopPreauth(st, { preauthKey: env.preauthKey, role: 'initiator', preauthEnvelope: env, params: { giftKind: 'cash', amount: 10 } }, ctx).ok, true);
  // 旧格式裸键释放 / 缺 envelope：必须拒绝且不落墓碑
  const bare = releaseCoopPreauth(st, { preauthKey: env.preauthKey, role: 'initiator' }, ctx);
  assert.equal(bare.ok, false);
  assert.equal(bare.code, 'COOP_RELEASE_PROOF_MISSING');
  assert.equal(st.duoCoopReleasedSealed[env.preauthKey], undefined);
  assert.equal(st.duoCoopPreauths[env.preauthKey].status, 'ACTIVE');
  // 错角色释放（role=target 但信封/键为 initiator）：拒绝
  const wrongRole = releaseCoopPreauth(st, { preauthKey: env.preauthKey, role: 'target', preauthEnvelope: { ...env, role: 'target' } }, ctx);
  assert.equal(wrongRole.ok, false);
  assert.equal(st.duoCoopReleasedSealed[env.preauthKey], undefined);
  // 合法成单释放（带原信封 + opId 映射）→ 先墓碑，释放未消费预占
  const rel = releaseCoopPreauth(st, { preauthKey: env.preauthKey, role: 'initiator', opId: 'opR', preauthEnvelope: env }, ctx);
  assert.equal(rel.ok, true, rel.reason);
  assert.ok(st.duoCoopReleasedSealed[env.preauthKey]);
  assert.equal(st.duoCoopPreauths[env.preauthKey].status, 'RELEASED');
  assert.equal(st.curiositySpendReservations.find((r) => r.reservationId === st.duoCoopPreauths[env.preauthKey].frozen.reservationId)?.status, 'released');
  // 释放后同键不可再预占
  const late = requestCoopPreauth(st, { preauthKey: env.preauthKey, role: 'initiator', preauthEnvelope: env, params: { giftKind: 'cash', amount: 10 } }, ctx);
  assert.equal(late.code, 'COOP_PREAUTH_RELEASED_SEALED');

  // 未建单封键释放（无 opId）：缺 sealProof 拒绝；合法 create_rejected_sealed 证明先到先墓碑
  const { st: st2, id: id2 } = mkState('rel2');
  const env2 = envOf(id2, { reqId: 'seal', role: 'initiator', actionType: 'gift_roommate', amountCents: 1000 });
  const ctx2 = ctxOf(id2, { authorizeSpend: createSafeSpendAuthorizer(st2) });
  assert.equal(releaseCoopPreauth(st2, { preauthKey: env2.preauthKey, role: 'initiator', preauthEnvelope: env2 }, ctx2).code, 'COOP_RELEASE_PROOF_MISSING');
  const sealProof = {
    sealed: true, sealType: 'create_rejected_sealed', originHubUuid: env2.originHubUuid,
    roomUuid: env2.roomUuid, roomGeneration: env2.roomGeneration,
    sourceSaveInstanceId: env2.initiatorSaveId, sourceSaveGeneration: env2.initiatorSaveGen,
    clientRequestId: 'seal', paramsHash: env2.paramsHash, sealedAtMs: NOW.getTime(),
  };
  const relSeal = releaseCoopPreauth(st2, { preauthKey: env2.preauthKey, role: 'initiator', preauthEnvelope: env2, sealProof }, ctx2);
  assert.equal(relSeal.ok, true, relSeal.reason);
  assert.ok(st2.duoCoopReleasedSealed[env2.preauthKey]);
  assert.equal(requestCoopPreauth(st2, { preauthKey: env2.preauthKey, role: 'initiator', preauthEnvelope: env2, params: { giftKind: 'cash', amount: 10 } }, ctx2).code, 'COOP_PREAUTH_RELEASED_SEALED');
  // 成单释放先到（尚无本地预占记录）：凭完整原信封也先落墓碑
  const { st: st3, id: id3 } = mkState('rel3', { partner: 'duoA' });
  const env3 = envOf(id3, { reqId: 'early', role: 'target', actionType: 'gift_roommate', amountCents: 0 });
  const relEarly = releaseCoopPreauth(st3, { preauthKey: env3.preauthKey, role: 'target', opId: 'opNeverSeen', preauthEnvelope: env3 }, ctxOf(id3));
  assert.equal(relEarly.ok, true, relEarly.reason);
  assert.ok(st3.duoCoopReleasedSealed[env3.preauthKey]);
  // 错档代（信封执行者 saveGen 非本地）拒绝且不落墓碑
  const { st: st4, id: id4 } = mkState('rel4');
  const env4 = envOf(id4, { reqId: 'badgen', role: 'initiator', actionType: 'gift_roommate', amountCents: 0 });
  env4.initiatorSaveGen = 99;
  assert.equal(releaseCoopPreauth(st4, { preauthKey: env4.preauthKey, role: 'initiator', preauthEnvelope: env4 }, ctxOf(id4)).ok, false);
  assert.equal(Object.keys(st4.duoCoopReleasedSealed).length, 0);
});

test('P0-1 首次执行强校验：缺失/错配/释放/未到预占与失效租约不落资产；opId 重放已有决定', () => {
  const { st, id } = mkState('exec');
  const env = envOf(id, { reqId: 'med', role: 'initiator', actionType: 'care_sick', amountCents: 2800 });
  const raw = { preauthKey: env.preauthKey, role: 'initiator', preauthEnvelope: env, params: { careKind: 'medicine' }, createdAtMs: NOW.getTime() };
  const ctx = ctxOf(id, { authorizeSpend: createSafeSpendAuthorizer(st) });
  const pa = requestCoopPreauth(st, raw, ctx);
  assert.equal(pa.ok, true, pa.reason);
  const params = { careKind: 'medicine' };
  // 缺 preauthId（旧 Duo 提前发执行票）：拒绝且零扣款、不写永久决策
  const noId = applyCoopTicket(st, ticketFrom(id, 'out', 'opM', env, { preauthId: pa.preauthId }, params, { omitPreauthId: true, ticketId: 'out_opM_noid' }), ctx);
  assert.equal(noId.ok, false);
  assert.equal(noId.code, 'COOP_PREAUTH_REQUIRED');
  assert.equal(st.money.ownCash, 400);
  assert.equal(Object.keys(st.duoCoopDecisions).length, 0);
  // 错误 preauthId / 错 pub paramsHash / 错 opId 绑定：均拒且不永久污染
  const wrongId = applyCoopTicket(st, ticketFrom(id, 'out', 'opM', env, { preauthId: 'coprea_fake' }, params, { ticketId: 'out_opM_wrongid' }), ctx);
  assert.equal(wrongId.ok, false);
  assert.equal(wrongId.code, 'COOP_PREAUTH_MISMATCH');
  assert.equal(st.money.ownCash, 400);
  const wrongBind = applyCoopTicket(st, ticketFrom(id, 'out', 'opM', env, pa, params, { ticketId: 'out_opM_wrongbind', ticket: { paramsHash: 'ph-other' } }), ctx);
  assert.equal(wrongBind.ok, false);
  assert.equal(st.money.ownCash, 400);
  // 租约失效（stale / 错约号）：拒绝
  const staleSnap = structuredClone(st);
  st.sharedLease.stale = true; st.sharedLease.active = false;
  const staleRes = applyCoopTicket(st, ticketFrom(id, 'out', 'opM', env, pa, params, { ticketId: 'out_opM_stale' }), ctx);
  assert.equal(staleRes.ok, false);
  assert.equal(st.money.ownCash, 400);
  Object.assign(st, staleSnap);
  setActiveLease(st, 'duoB', 'L2');
  const leaseBad = applyCoopTicket(st, ticketFrom(id, 'out', 'opM', env, pa, params, { ticketId: 'out_opM_l2' }), ctx);
  assert.equal(leaseBad.ok, false);
  assert.equal(st.money.ownCash, 400);
  setActiveLease(st, 'duoB', 'L1');
  // 合法首次执行：扣 28 元、托管 2800 分；opId 重放不重复扣款
  const okOut = applyCoopTicket(st, ticketFrom(id, 'out', 'opM', env, pa, params), ctx);
  assert.equal(okOut.outcome, 'committed', okOut.reason ?? okOut.code ?? '');
  assert.equal(st.money.ownCash, 372);
  assert.equal(st.duoCoopEscrow.opM?.amountCents, 2800);
  assert.equal(st.duoCoopPreauths[env.preauthKey].charged, true);
  const replay = applyCoopTicket(st, ticketFrom(id, 'out', 'opM', env, pa, params, { ticketId: 'out_again' }), ctx);
  assert.equal(replay.outcome, 'already');
  assert.equal(replay.receipt.status, 'already_committed');
  assert.equal(st.money.ownCash, 372);
  // 退款：只要求本机真实托管（伪造票面载荷不造资产），退回一次
  const forgedRefund = ticketFrom(id, 'refund', 'otherOp', env, pa, params, { ticketId: 'refund_other', escrowPayload: { kind: 'money', amountCents: 2800 }, escrowDigest: 'x' });
  assert.equal(applyCoopTicket(st, forgedRefund, ctx).code, 'COOP_ESCROW_MISSING');
  const refund = ticketFrom(id, 'refund', 'opM', env, pa, params, { ticketId: 'refund_opM', escrowPayload: okOut.receipt.escrowPayload, escrowDigest: okOut.receipt.escrowDigest });
  const rf1 = applyCoopTicket(st, refund, ctx);
  assert.equal(rf1.outcome, 'committed', rf1.reason ?? rf1.code ?? '');
  assert.equal(st.money.ownCash, 400);
  assert.equal(st.duoCoopEscrow.opM, undefined);
  const rf2 = applyCoopTicket(st, { ...refund, ticketId: 'refund_again' }, ctx);
  assert.equal(rf2.outcome, 'already');
  assert.equal(st.money.ownCash, 400);
});

test('P0-1 病次与服务日：care_sick 缺期望病次拒绝、换病拒绝、跨服务日仍按 herLocalMoment.dateKey', () => {
  const { st, id } = mkState('sickT', { partner: 'duoA', own: 300, allowance: 0 });
  const since = new Date(NOW.getTime() - 3_600_000).toISOString();
  const until = new Date(NOW.getTime() + 40 * 3_600_000).toISOString();
  st.conditions = [{ id: 'cold', since, until, text: '感冒' }];
  const episode = sickEpisodeIdOf(st, NOW);
  const env = envOf(id, { reqId: 'care1', role: 'target', actionType: 'care_sick', amountCents: 2800 });
  const ctx = ctxOf(id, { authorizeSpend: createSafeSpendAuthorizer(st) });
  const pa = requestCoopPreauth(st, { preauthKey: env.preauthKey, role: 'target', preauthEnvelope: env, params: { careKind: 'medicine', expectedSickEpisodeId: episode } }, ctx);
  assert.equal(pa.ok, true, pa.reason);
  // 缺 expectedSickEpisodeId：拒绝且不减病程
  const missing = applyCoopTicket(st, ticketFrom(id, 'in', 'opS1', env, pa, { careKind: 'medicine' }), ctx);
  assert.equal(missing.code, 'COOP_SICK_EPISODE_MISSING');
  assert.equal(st.conditions.length, 1);
  // 换病（期望 cold 但当前 exhausted）：预占阶段也拒绝 mismatch
  const env2 = envOf(id, { reqId: 'care2', role: 'target', actionType: 'care_sick', amountCents: 2800 });
  st.conditions = [{ id: 'exhausted', since, until: new Date(NOW.getTime() + 48 * 3_600_000).toISOString(), text: '劳累过度' }];
  const badEpi = requestCoopPreauth(st, { preauthKey: env2.preauthKey, role: 'target', preauthEnvelope: env2, params: { careKind: 'medicine', expectedSickEpisodeId: episode } }, ctx);
  assert.equal(badEpi.code, 'COOP_SICK_EPISODE_MISMATCH');
  // 恢复正常 cold，in 用服务日（ctx.dateKey=27，机器 now 已是 28 日 00:30）写 sickCare.dayKey
  st.conditions = [{ id: 'cold', since, until, text: '感冒' }];
  const epNow = sickEpisodeIdOf(st, NOW);
  const lateNow = new Date('2026-12-28T00:30:00+08:00');
  const ctxLate = ctxOf(id, { now: lateNow, dateKey: '2026-12-27', authorizeSpend: createSafeSpendAuthorizer(st) });
  const pa2 = requestCoopPreauth(st, { preauthKey: env2.preauthKey, role: 'target', preauthEnvelope: env2, params: { careKind: 'medicine', expectedSickEpisodeId: epNow }, createdAtMs: NOW.getTime() }, ctxLate);
  assert.equal(pa2.ok, true, pa2.reason);
  const inOk = applyCoopTicket(st, ticketFrom(id, 'in', 'opS2', env2, pa2, { careKind: 'medicine', expectedSickEpisodeId: epNow }, { serviceDate: '2026-12-27' }), ctxLate);
  assert.equal(inOk.outcome, 'committed', inOk.reason);
  assert.equal(st.sickCare.dayKey, '2026-12-27', '服务日必须取 herLocalMoment.dateKey，不得退回机器本地日');
  // 同一服务日再造一张目标预占必须日限拒绝
  const env3 = envOf(id, { reqId: 'care3', role: 'target', actionType: 'care_sick', amountCents: 2800 });
  const third = requestCoopPreauth(st, { preauthKey: env3.preauthKey, role: 'target', preauthEnvelope: env3, params: { careKind: 'medicine', expectedSickEpisodeId: epNow } }, ctxLate);
  assert.equal(third.code, 'COOP_DAILY_LIMIT');
});

test('P0-4 延迟处理仍固化授权时点：窗口内授权→延迟 16 分仍受限且入原桶；窗口外退款绝不动原日桶', () => {
  // 1) 授权时不在闲暇窗（frozen idle=false）：桶已有 4000 分；买药退款只退钱包不改日桶
  {
    const { st, id } = mkState('noidle');
    st.curiositySpendBuckets = { [DATE]: 4000 };
    const env = envOf(id, { reqId: 'med-noidle', role: 'initiator', actionType: 'care_sick', amountCents: 2800 });
    const ctx = ctxOf(id, { authorizeSpend: createSafeSpendAuthorizer(st, { idle: false }) });
    const pa = requestCoopPreauth(st, { preauthKey: env.preauthKey, role: 'initiator', preauthEnvelope: env, params: { careKind: 'medicine' } }, ctx);
    assert.equal(pa.ok, true, pa.reason);
    assert.equal(st.duoCoopPreauths[env.preauthKey].frozen.idle, false);
    const out = applyCoopTicket(st, ticketFrom(id, 'out', 'opNI', env, pa, { careKind: 'medicine' }), ctx);
    assert.equal(out.outcome, 'committed', out.reason);
    assert.equal(st.money.ownCash, 372);
    assert.equal(st.curiositySpendBuckets[DATE], 4000);
    const refund = ticketFrom(id, 'refund', 'opNI', env, pa, { careKind: 'medicine' }, { escrowPayload: out.receipt.escrowPayload, escrowDigest: out.receipt.escrowDigest });
    assert.equal(applyCoopTicket(st, refund, ctx).outcome, 'committed');
    assert.equal(st.money.ownCash, 400);
    assert.equal(st.curiositySpendBuckets[DATE], 4000, '未计入该单的 2800 分绝不能被冲减');
  }
  // 2) 窗口内授权但文件 16 分钟后才消费：按授权时点冻结预约，仍按原桶入账/退款一次
  {
    for (const initialBucket of [0, 4000]) {
      const { st, id } = mkState(`delayed-${initialBucket}`);
      st.curiositySpendBuckets = { [DATE]: initialBucket };
      const env = envOf(id, { reqId: 'med-delay', role: 'initiator', actionType: 'care_sick', amountCents: 2800 });
      const authCtx = ctxOf(id, { now: new Date(NOW.getTime() + 16 * 60_000), authorizeSpend: createSafeSpendAuthorizer(st, { idle: true }) });
      const pa = requestCoopPreauth(st, { preauthKey: env.preauthKey, role: 'initiator', preauthEnvelope: env, params: { careKind: 'medicine' }, createdAtMs: NOW.getTime() }, authCtx);
      if (initialBucket === 4000) {
        assert.equal(pa.ok, false, '授权时点已超日限必须扣款前拦截');
        assert.equal(pa.code, 'CURIOSITY_GUARD_BLOCKED');
        assert.equal(st.money.ownCash, 400);
        assert.equal(st.curiositySpendReservations?.length ?? 0, 0);
        continue;
      }
      assert.equal(pa.ok, true, pa.reason);
      assert.equal(st.duoCoopPreauths[env.preauthKey].frozen.idle, true);
      const out = applyCoopTicket(st, ticketFrom(id, 'out', 'opD', env, pa, { careKind: 'medicine' }), authCtx);
      assert.equal(out.outcome, 'committed', out.reason);
      assert.equal(st.money.ownCash, 372);
      assert.equal(st.curiositySpendBuckets[DATE], 2800);
      const refund = ticketFrom(id, 'refund', 'opD', env, pa, { careKind: 'medicine' }, { escrowPayload: out.receipt.escrowPayload, escrowDigest: out.receipt.escrowDigest });
      assert.equal(applyCoopTicket(st, refund, authCtx).outcome, 'committed');
      assert.equal(st.money.ownCash, 400);
      assert.equal(st.curiositySpendBuckets[DATE], undefined);
      assert.equal(applyCoopTicket(st, { ...refund, ticketId: 'refund_dup' }, authCtx).outcome, 'already');
      assert.equal(st.curiositySpendBuckets[DATE], undefined);
    }
  }
});

test('P0-2/P1 水位与持久化：guard/receipts 不保留旧高值；先隔离后 ACK；写失败保留旧文件进入待修复态', () => {
  const dir = mkdtempSync(join(tmpdir(), 'coop-guard-'));
  try {
    const { st, id } = mkState('persist');
    st.duoCoopStateSeq = 2;
    st.duoCoopOutbox = [
      { receiptSeq: 1, ticketId: 't1', stage: 'preauth_spend', status: 'committed', acked: false, executorSaveId: id.saveInstanceId, executorSaveGen: id.saveGeneration },
      { receiptSeq: 2, ticketId: 't2', stage: 'preauth_spend', status: 'committed', acked: false, executorSaveId: id.saveInstanceId, executorSaveGen: id.saveGeneration },
    ];
    // guard 写失败：保留上一份完整文件，不删旧文件，返回 null 并置待修复
    const g1 = writeDuoCoopGuardFile(dir, st, NOW.getTime());
    assert.ok(g1);
    const before = readFileSync(g1, 'utf8');
    const origRename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (String(to).endsWith('duo-coop-guard.json')) throw Object.assign(new Error('EIO'), { code: 'EIO' });
      return origRename(from, to);
    };
    syncBuiltinESMExports();
    st.duoCoopStateSeq = 3;
    let g2;
    try { g2 = writeDuoCoopGuardFile(dir, st, NOW.getTime()); } finally { fs.renameSync = origRename; syncBuiltinESMExports(); }
    assert.equal(g2, null);
    assert.equal(readFileSync(g1, 'utf8'), before, '写入失败必须保留上一份完整 guard 文件');
    assert.equal(st.duoCoopGuardRepairPending, true);
    // 重建成功后清除待修复态
    const g3 = writeDuoCoopGuardFile(dir, st, NOW.getTime());
    assert.ok(g3);
    assert.equal((st).duoCoopGuardRepairPending, false);
    assert.equal(readDuoCoopGuardFile(dir)?.stateSeq, 3);
    // receipts 不保留历史高水位：先造 9 分文件，再以主档 seq=2 写出，只能写 2
    st.duoCoopStateSeq = 9;
    assert.ok(writeDuoCoopReceiptsFile(dir, st, NOW.getTime()));
    st.duoCoopStateSeq = 2;
    assert.ok(writeDuoCoopReceiptsFile(dir, st, NOW.getTime()));
    const rcRaw = JSON.parse(readFileSync(join(dir, 'duo-coop-receipts.json'), 'utf8'));
    assert.equal(rcRaw.stateSeq, 2);

    // 稀疏 ACK：仅匹配 ticketId+receiptSeq 才标记；仅 ACK 的一轮 changed=true
    st.duoCoopOutbox[0].acked = false;
    st.duoCoopOutbox[1].acked = false;
    writeFileSync(join(dir, 'duo-coop-actions.json'), JSON.stringify({
      protocolVersion: 2, schemaVersion: 1, hubMeta: {}, tickets: [], ackedReceiptIds: [],
      ackedReceipts: [{ ticketId: 't1', receiptSeq: 1 }], ackedTicketIds: ['t1'], ackedSeqs: [1],
      reconcileHold: false, effectiveFloor: 2,
    }));
    // 直接重置为与当前主档一致的 guard（避免上一段 seq=3 的 guard 触发回退隔离）
    writeFileSync(join(dir, 'duo-coop-guard.json'), JSON.stringify({
      protocolVersion: 2, schemaVersion: 1, saveInstanceId: id.saveInstanceId, saveGeneration: id.saveGeneration,
      stateSeq: 2, updatedAtMs: NOW.getTime(),
    }));
    writeDuoCoopReceiptsFile(dir, st, NOW.getTime());
    const rAck = processCoopActionsFile(st, dir, ctxOf(id));
    assert.equal(rAck.hold, false);
    assert.equal(rAck.changed, true, '仅 ACK 的一轮也要 changed=true 以便重启前落盘');
    assert.equal(st.duoCoopOutbox[0].acked, true);
    assert.equal(st.duoCoopOutbox[1].acked, false, '未确认的稀疏空洞绝不裁剪/误标');

    // 回退隔离：主档 seq=1，但 receipts 文件留 9（或 guard 留 3）→ 先隔离再看 ACK，绝不标 ACK、不执行票
    const stBack = structuredClone(st);
    stBack.duoCoopStateSeq = 1;
    stBack.duoCoopOutbox[1].acked = false;
    stBack.duoCoopQuarantine = null;
    writeFixtures(dir, { stateSeq: 1, rcSeq: 9 });
    writeFileSync(join(dir, 'duo-coop-actions.json'), JSON.stringify({
      protocolVersion: 2, schemaVersion: 1, hubMeta: {}, tickets: [
        ticketFrom(id, 'preauth_spend', undefined, envOf(id, { reqId: 'q', role: 'initiator', actionType: 'gift_roommate', amountCents: 100 }), null, { giftKind: 'cash', amount: 1 }),
      ],
      ackedReceipts: [{ ticketId: 't2', receiptSeq: 2 }], ackedTicketIds: [], ackedSeqs: [],
      reconcileHold: false, effectiveFloor: 1,
    }));
    const holdRes = processCoopActionsFile(stBack, dir, ctxOf(id, { authorizeSpend: createSafeSpendAuthorizer(stBack) }));
    assert.equal(holdRes.hold, true);
    assert.equal(holdRes.processed, 0);
    assert.equal(holdRes.changed, true);
    assert.ok(stBack.duoCoopQuarantine);
    assert.equal(stBack.duoCoopOutbox[1].acked, false, '隔离时不得先应用 ACK');
    assert.equal(Object.keys(stBack.duoCoopPreauths).length, 0, '隔离时不得执行任何票据');
    // guard 忽然低于主档不会把落盘水位降低；guard 高于主档则隔离
    const stUp = structuredClone(st);
    stUp.duoCoopStateSeq = 8;
    writeFixtures(dir, { stateSeq: 9, rcSeq: 8 });
    assert.equal(evaluateLifeCoopGuard(stUp, dir).hold, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  function writeFixtures(dirPath, { stateSeq, rcSeq }) {
    writeFileSync(join(dirPath, 'duo-coop-guard.json'), JSON.stringify({
      protocolVersion: 2, schemaVersion: 1, saveInstanceId: idOfDir(dirPath), saveGeneration: 1, stateSeq, updatedAtMs: NOW.getTime(),
    }));
    writeFileSync(join(dirPath, 'duo-coop-receipts.json'), JSON.stringify({
      protocolVersion: 2, schemaVersion: 1, saveInstanceId: idOfDir(dirPath), saveGeneration: 1, stateSeq: rcSeq, receipts: [],
    }));
  }
  function idOfDir() {
    // 上面同 dir 内 saveId 固定由 mkState 派生；从首次 guard 文件读取
    try { return JSON.parse(readFileSync(join(dir, 'duo-coop-guard.json'), 'utf8')).saveInstanceId; } catch { return ''; }
  }
});

test('首次执行前读取 Hub 权威租约：shared_leases 非 ACTIVE 时冻结 out/in 不落资产，恢复 ACTIVE 后同票执行一次', () => {
  const dir = mkdtempSync(join(tmpdir(), 'coop-lease-authority-'));
  const hubDir = mkdtempSync(join(tmpdir(), 'coop-lease-hub-'));
  let st;
  let id;
  let ticket;
  let ctx;
  try {
    ({ st, id } = mkState('leaseAuthority', { own: 300 }));
    st.duoCoopStateSeq = 0;
    st.cookedDishes = [{
      id: 'chosen', recipeId: 'tomato_egg_soup', name: '番茄鸡蛋汤', qty: 1, unitCost: 7,
      foodGain: 30, funGain: 8, tier: 'chef', quality: 'good', qualityLabel: '良品', cookedAt: NOW.toISOString(),
    }];
    writeFileSync(join(dir, 'duo-coop-save-floors.json'), JSON.stringify({
      protocolVersion: 2, schemaVersion: 1,
      saves: {
        [`${id.saveInstanceId}:${id.saveGeneration}`]: {
          saveInstanceId: id.saveInstanceId, saveGeneration: id.saveGeneration,
          hubs: { hub1: { hubUuid: 'hub1', hubDir } },
        },
      },
    }));
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    const db = new DatabaseSync(join(hubDir, 'duo-hub.sqlite'));
    db.exec('CREATE TABLE shared_leases (lease_id TEXT PRIMARY KEY, status TEXT NOT NULL)');
    db.prepare('INSERT INTO shared_leases (lease_id, status) VALUES (?, ?)').run('L1', 'DISSOLVED');
    db.close();
    ctx = ctxOf(id, { authorizeSpend: createSafeSpendAuthorizer(st) });
    const env = envOf(id, { reqId: 'la1', role: 'initiator', actionType: 'share_meal', amountCents: 0, leaseId: 'L1' });
    const pa = requestCoopPreauth(st, { preauthKey: env.preauthKey, role: 'initiator', preauthEnvelope: env, params: { dishName: '番茄鸡蛋汤', itemId: 'chosen' } }, ctx);
    assert.equal(pa.ok, true, pa.reason);
    ticket = ticketFrom(id, 'out', 'opLeaseAuthority', env, pa, { dishName: '番茄鸡蛋汤', itemId: 'chosen' });
    writeFileSync(join(dir, 'duo-coop-actions.json'), JSON.stringify({
      protocolVersion: 2, schemaVersion: 1, updatedAtMs: NOW.getTime(), hubUuid: 'hub1', roomUuid: 'room1', roomGeneration: 1,
      effectiveFloor: 0, reconcileHold: false, serviceDate: DATE, tickets: [ticket],
      ackedTicketIds: [], ackedSeqs: [], ackedReceiptIds: [], ackedReceipts: [],
    }));
    assert.ok(writeDuoCoopGuardFile(dir, st, NOW.getTime()));
    assert.ok(writeDuoCoopReceiptsFile(dir, st, NOW.getTime()));

    const held = processCoopActionsFile(st, dir, ctx);
    assert.equal(held.hold, true, 'Hub 权威租约 DISSOLVED：首次执行应冻结');
    assert.equal(held.processed, 0);
    assert.equal(held.receipts.length, 0, '冻结时不得写拒绝回执/推进 ACK');
    assert.equal(st.cookedDishes.find((d) => d.id === 'chosen')?.qty, 1, '不得先转托管扣菜');
    assert.equal(Object.keys(st.duoCoopEscrow ?? {}).length, 0);
    assert.equal(st.money.ownCash, 300);
    assert.equal(st.duoCoopOutbox.filter((r) => r.ticketId === ticket.ticketId).length, 0);

    // 租约恢复 ACTIVE（同票仍待执行）：恢复后首次执行一次，不多扣
    const db2 = new DatabaseSync(join(hubDir, 'duo-hub.sqlite'));
    db2.prepare('UPDATE shared_leases SET status = ? WHERE lease_id = ?').run('ACTIVE', 'L1');
    db2.close();
    const resumed = processCoopActionsFile(st, dir, ctx);
    assert.equal(resumed.hold, false, resumed.reason);
    assert.equal(resumed.processed, 1, resumed.reason);
    assert.equal(st.cookedDishes.find((d) => d.id === 'chosen')?.qty ?? 0, 0, '原菜已转托管/扣除');
    assert.equal(Object.keys(st.duoCoopEscrow ?? {}).length, 1);
    const again = processCoopActionsFile(st, dir, ctx);
    assert.equal(again.hold, false, again.reason);
    assert.equal(Object.keys(st.duoCoopEscrow ?? {}).length, 1, '同票重放只回放既有回执，不得二次扣菜或覆盖托管');
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(hubDir, { recursive: true, force: true });
  }
});

test('首次执行前 Hub 权威库暂时不可读：未决首执暂停重试不改账不进 ACK，可读后按 ACTIVE/DISSOLVED 恢复，已决重放仍回原票', () => {
  const dir = mkdtempSync(join(tmpdir(), 'coop-lease-cantopen-'));
  const hubDir = mkdtempSync(join(tmpdir(), 'coop-lease-cantopen-hub-'));
  const dbPath = join(hubDir, 'duo-hub.sqlite');
  try {
    const { st, id } = mkState('leaseCantOpen', { own: 300 });
    st.duoCoopStateSeq = 0;
    st.cookedDishes = [{
      id: 'chosen', recipeId: 'tomato_egg_soup', name: '番茄鸡蛋汤', qty: 1, unitCost: 7,
      foodGain: 30, funGain: 8, tier: 'chef', quality: 'good', qualityLabel: '良品', cookedAt: NOW.toISOString(),
    }];
    writeFileSync(join(dir, 'duo-coop-save-floors.json'), JSON.stringify({
      protocolVersion: 2, schemaVersion: 1,
      saves: {
        [`${id.saveInstanceId}:${id.saveGeneration}`]: {
          saveInstanceId: id.saveInstanceId, saveGeneration: id.saveGeneration,
          hubs: { hub1: { hubUuid: 'hub1', hubDir } },
        },
      },
    }));
    const makeDb = (status) => {
      try { fs.unlinkSync(dbPath); } catch { /* ignore */ }
      const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
      const db = new DatabaseSync(dbPath);
      db.exec('CREATE TABLE shared_leases (lease_id TEXT PRIMARY KEY, status TEXT NOT NULL)');
      db.prepare('INSERT INTO shared_leases (lease_id, status) VALUES (?, ?)').run('L1', status);
      db.close();
    };
    // 模拟本地权威 SQLite 暂时不可读（无法取得有效租约证据）
    writeFileSync(dbPath, Buffer.from('not a readable sqlite database'));
    const ctx = ctxOf(id, { authorizeSpend: createSafeSpendAuthorizer(st) });
    const env = envOf(id, { reqId: 'lc1', role: 'initiator', actionType: 'share_meal', amountCents: 0, leaseId: 'L1' });
    const pa = requestCoopPreauth(st, { preauthKey: env.preauthKey, role: 'initiator', preauthEnvelope: env, params: { dishName: '番茄鸡蛋汤', itemId: 'chosen' } }, ctx);
    assert.equal(pa.ok, true, pa.reason);
    const ticket = ticketFrom(id, 'out', 'opLeaseCantOpen', env, pa, { dishName: '番茄鸡蛋汤', itemId: 'chosen' });
    writeFileSync(join(dir, 'duo-coop-actions.json'), JSON.stringify({
      protocolVersion: 2, schemaVersion: 1, updatedAtMs: NOW.getTime(), hubUuid: 'hub1', roomUuid: 'room1', roomGeneration: 1,
      effectiveFloor: 0, reconcileHold: false, serviceDate: DATE, tickets: [ticket],
      ackedTicketIds: [], ackedSeqs: [], ackedReceiptIds: [], ackedReceipts: [],
    }));
    assert.ok(writeDuoCoopGuardFile(dir, st, NOW.getTime()));
    assert.ok(writeDuoCoopReceiptsFile(dir, st, NOW.getTime()));

    const unreadable = processCoopActionsFile(st, dir, ctx);
    assert.equal(unreadable.hold, true, '权威库不可读且未决首执无法确认租约 ACTIVE 时暂停重试');
    assert.equal(unreadable.processed, 0);
    assert.equal(unreadable.receipts.length, 0, '不可读不伪造拒绝回执/不推进 ACK');
    assert.equal(st.cookedDishes.find((d) => d.id === 'chosen')?.qty, 1);
    assert.equal(Object.keys(st.duoCoopEscrow ?? {}).length, 0);
    assert.equal(st.money.ownCash, 300);
    assert.equal(st.duoCoopOutbox.filter((r) => r.ticketId === ticket.ticketId).length, 0);

    // 可读后 DISSOLVED：仍未 ACTIVE，继续暂停
    makeDb('DISSOLVED');
    const stillDissolved = processCoopActionsFile(st, dir, ctx);
    assert.equal(stillDissolved.hold, true);
    assert.equal(stillDissolved.processed, 0);
    assert.equal(Object.keys(st.duoCoopEscrow ?? {}).length, 0);

    // 可读且 ACTIVE，但 actions 的可选租约投影显示 DISSOLVED（归属同票同 Hub）：仅文件桥也能先冻结首执
    makeDb('ACTIVE');
    const actionsPath = join(dir, 'duo-coop-actions.json');
    const actionsWithLease = JSON.parse(readFileSync(actionsPath, 'utf8'));
    Object.assign(actionsWithLease, { leaseStatus: 'DISSOLVED', leaseId: 'L1', leaseHubUuid: 'hub1' });
    writeFileSync(actionsPath, JSON.stringify(actionsWithLease));
    const projectionHold = processCoopActionsFile(st, dir, ctx);
    assert.equal(projectionHold.hold, true, 'actions 租约投影非 ACTIVE 且归属匹配时应冻结首次 out/in');
    assert.equal(projectionHold.processed, 0);
    assert.equal(Object.keys(st.duoCoopEscrow ?? {}).length, 0);
    // 投影恢复 ACTIVE（或字段缺省）且权威库可读 ACTIVE：同票恢复首执一次
    actionsWithLease.leaseStatus = 'ACTIVE';
    writeFileSync(actionsPath, JSON.stringify(actionsWithLease));
    const resumed = processCoopActionsFile(st, dir, ctx);
    assert.equal(resumed.hold, false, resumed.reason);
    assert.equal(resumed.processed, 1, resumed.reason);
    assert.equal(Object.keys(st.duoCoopEscrow ?? {}).length, 1);
    const escrowAfter = structuredClone(st.duoCoopEscrow);

    // 已决重放：即使权威库再次不可读也按既有决定/回执回放，不重复扣菜或覆盖托管
    writeFileSync(dbPath, Buffer.from('cannot open again'));
    const replay = processCoopActionsFile(st, dir, ctx);
    assert.equal(replay.hold, false, replay.reason);
    assert.deepEqual(st.duoCoopEscrow, escrowAfter, '已决重放不得二次扣菜或修改托管');
    assert.equal(st.cookedDishes.find((d) => d.id === 'chosen')?.qty ?? 0, 0, '已决重放不得再扣菜');
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(hubDir, { recursive: true, force: true });
  }
});

test('P1 业务硬核验：拼桌社交完食才加且第三餐不再加、城市不符拒；礼赠同 ID 食材不碰撞；互助宠/菜地缺省安全拒绝', () => {
  // 拼桌：目标方在兰州；社交 +4 在完食时结算
  const { st, id } = mkState('mealT', { partner: 'duoA', own: 300, allowance: 0 });
  st.vitals.food = 30;
  const envM = envOf(id, { reqId: 'meal1', role: 'target', actionType: 'share_meal', amountCents: 0 });
  const ctxT = ctxOf(id, { authorizeSpend: createSafeSpendAuthorizer(st) });
  const paM = requestCoopPreauth(st, { preauthKey: envM.preauthKey, role: 'target', preauthEnvelope: envM, params: { dishName: '番茄鸡蛋汤' } }, ctxT);
  assert.equal(paM.ok, true, paM.reason);
  const dish = { id: 'd1', recipeId: 'tomato_egg_soup', name: '番茄鸡蛋汤', qty: 1, unitCost: 7, foodGain: 30, funGain: 8, tier: 'chef', quality: 'good', qualityLabel: '良品', cookedAt: NOW.toISOString() };
  const inM = ticketFrom(id, 'in', 'opMeal1', envM, paM, { dishName: '番茄鸡蛋汤' }, { escrowPayload: { kind: 'cooked_dish', item: dish }, escrowDigest: 'd' });
  const socialStart = st.vitals.social;
  const resM = applyCoopTicket(st, inM, ctxT);
  assert.equal(resM.outcome, 'committed', resM.reason);
  assert.equal(st.vitals.social, socialStart, '开吃时不得先加社交');
  const socialBefore = st.vitals.social;
  advance(st, new Date(NOW.getTime() + 21 * 60_000));
  assert.ok(st.vitals.social > socialBefore + 2 && st.vitals.social <= Math.min(100, socialBefore + 4), '完食才加 4 社交（期间有自然衰减）');
  assert.equal(st.duoCoopSocialMeals?.length, 1);
  // 第三餐（预置当天已 2 次）不再加社交但照常吃
  st.vitals.food = 30;
  st.duoCoopSocialMeals = [
    { dateKey: DATE, opId: 'old1', atMs: NOW.getTime() },
    { dateKey: DATE, opId: 'old2', atMs: NOW.getTime() },
  ];
  const envM3 = envOf(id, { reqId: 'meal3', role: 'target', actionType: 'share_meal', amountCents: 0 });
  const paM3 = requestCoopPreauth(st, { preauthKey: envM3.preauthKey, role: 'target', preauthEnvelope: envM3, params: { dishName: '番茄鸡蛋汤' } }, ctxT);
  assert.equal(paM3.ok, true, paM3.reason);
  const inM3 = ticketFrom(id, 'in', 'opMeal3', envM3, paM3, { dishName: '番茄鸡蛋汤' }, { escrowPayload: { kind: 'cooked_dish', item: dish }, escrowDigest: 'd' });
  const resM3 = applyCoopTicket(st, inM3, ctxT);
  assert.equal(resM3.outcome, 'committed', resM3.reason);
  const social3 = st.vitals.social;
  assert.equal(st.activity?.coopMealSocial, undefined, '第 3 餐不再挂社交奖励');
  advance(st, new Date(new Date(st.activity.until).getTime() + 60_000));
  assert.equal(st.duoCoopSocialMeals?.length, 2, '当天第 3 餐不得再加计社交');
  assert.ok(st.vitals.social <= social3);
  // 城市不符：教学过程拒绝
  const { st: stC, id: idC } = mkState('mealCity', { partner: 'duoA', own: 300, allowance: 0 });
  stC.vitals.food = 30;
  const envC = envOf(idC, { reqId: 'mealC', role: 'target', actionType: 'share_meal', amountCents: 0 });
  const paC = requestCoopPreauth(stC, { preauthKey: envC.preauthKey, role: 'target', preauthEnvelope: envC, params: { dishName: '番茄鸡蛋汤' } }, ctxOf(idC));
  assert.equal(paC.ok, true, paC.reason);
  const badCity = applyCoopTicket(stC, ticketFrom(idC, 'in', 'opMealC', envC, paC, { dishName: '番茄鸡蛋汤', city: '成都' }, { escrowPayload: { kind: 'cooked_dish', item: dish }, escrowDigest: 'd' }), ctxOf(idC));
  assert.equal(badCity.code, 'COOP_CITY_MISMATCH');
  assert.equal(stC.cookedDishes?.length ?? 0, 0);

  // 礼赠食材实例 ID 碰撞：目标原有 one（苹果 2 元），收到 also id one 的鸡蛋 5 元 → 必须改 ID，不能两条同 ID
  const { st: stG, id: idG } = mkState('giftId', { partner: 'duoA' });
  stG.pantry = [{ id: 'one', itemId: 'apple', name: '苹果', qty: 1, kind: 'fruit', freshVeg: true, origin: 'town-buy', unitCost: 2, acquiredAt: NOW.toISOString() }];
  const envG = envOf(idG, { reqId: 'g1', role: 'target', actionType: 'gift_roommate', amountCents: 0 });
  const ctxG = ctxOf(idG);
  const paG = requestCoopPreauth(stG, { preauthKey: envG.preauthKey, role: 'target', preauthEnvelope: envG, params: { giftKind: 'item', itemId: 'one' } }, ctxG);
  assert.equal(paG.ok, true, paG.reason);
  const inG = ticketFrom(idG, 'in', 'opG1', envG, paG, { giftKind: 'item', itemId: 'one' }, {
    escrowPayload: { kind: 'pantry', item: { id: 'one', itemId: 'egg', name: '鸡蛋', qty: 1, kind: 'egg_dairy', freshVeg: false, origin: 'ranch', unitCost: 5, acquiredAt: NOW.toISOString() } },
    escrowDigest: 'dg',
  });
  const resG = applyCoopTicket(stG, inG, ctxG);
  assert.equal(resG.outcome, 'committed', resG.reason);
  const ids = stG.pantry.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length, '入库后不得出现重复实例 ID');
  assert.equal(stG.pantry.filter((p) => p.itemId === 'egg').length, 1);

  // 宠托：伴宠关闭 / 目标睡眠 / 重复同宠只算一次实工
  const { st: stP, id: idP } = mkState('petT', { partner: 'duoA' });
  stP.dlcCompanion = {
    enabled: true,
    pets: {
      owned: [{ id: 'pet1', breed: 'pet_orange_cat', name: '小橘', adoptedAtMs: NOW.getTime() - 86_400_000, intimacy: 20, toys: [], fedDays: [] }],
      boarding: null, pushLog: {}, sitter: { mode: 'off' }, ackedReturnItemIds: [],
    },
  };
  const envP = envOf(idP, { reqId: 'pet1', role: 'target', actionType: 'help_pet', amountCents: 0 });
  const paP = requestCoopPreauth(stP, { preauthKey: envP.preauthKey, role: 'target', preauthEnvelope: envP, params: {} }, ctxOf(idP));
  assert.equal(paP.ok, true, paP.reason);
  // 关闭伴宠 DLC：即使仍有旧宠也拒绝（预占阶段先拒）
  const envP0 = envOf(idP, { reqId: 'pet0', role: 'target', actionType: 'help_pet', amountCents: 0 });
  assert.equal(requestCoopPreauth(stP, { preauthKey: envP0.preauthKey, role: 'target', preauthEnvelope: envP0, params: {} }, ctxOf(idP, { companionEnabled: false })).code, 'COOP_COMPANION_DISABLED');
  // 目标睡眠：拒绝
  const sleepUntil = new Date(NOW.getTime() + 3_600_000).toISOString();
  const stSleep = structuredClone(stP); stSleep.asleepUntil = sleepUntil; stSleep.asleepFrom = NOW.toISOString();
  assert.equal(applyCoopTicket(stSleep, ticketFrom(idP, 'in', 'opP0', envP, paP, {}), ctxOf(idP)).code, 'COOP_TARGET_BUSY');
  assert.equal(stSleep.money.ownCash, 400);
  // 正常：扣 8 元，亲密 +9；同一宠物同一天第二单不能再次计工/扣钱
  const petIn = ticketFrom(idP, 'in', 'opP1', envP, paP, {});
  const petRes = applyCoopTicket(stP, petIn, ctxOf(idP));
  assert.equal(petRes.outcome, 'committed', petRes.reason);
  assert.equal(stP.money.ownCash, 392);
  assert.equal(stP.dlcCompanion.pets.owned[0].intimacy, 29);
  const envP2 = envOf(idP, { reqId: 'pet2', role: 'target', actionType: 'help_pet', amountCents: 0 });
  const paP2 = requestCoopPreauth(stP, { preauthKey: envP2.preauthKey, role: 'target', preauthEnvelope: envP2, params: {} }, ctxOf(idP));
  assert.equal(paP2.ok, true, paP2.reason);
  const petRes2 = applyCoopTicket(stP, ticketFrom(idP, 'in', 'opP2', envP2, paP2, {}), ctxOf(idP));
  assert.equal(petRes2.ok, false);
  assert.equal(petRes2.code, 'COOP_ZERO_WORK');
  assert.equal(stP.money.ownCash, 392);
  assert.equal(stP.dlcCompanion.pets.owned[0].intimacy, 29);

  // 旧服整批退货：显式 ID 只精确命中，旧 ID 不得误扣同名新实例；纯名称多异质实例要求重选
  const { st: stL, id: idL } = mkState('legacy');
  stL.cookedDishes = [
    { ...dish, id: 'dish-new', name: '番茄鸡蛋汤', qty: 2, quality: 'exquisite', unitCost: 60 },
    { ...dish, id: 'dish-new2', name: '番茄鸡蛋汤', qty: 1, quality: 'good', unitCost: 7 },
  ];
  const envL = envOf(idL, { reqId: 'legacy1', role: 'initiator', actionType: 'share_meal', amountCents: 0 });
  const ctxL = ctxOf(idL, { authorizeSpend: createSafeSpendAuthorizer(stL) });
  const paL = requestCoopPreauth(stL, { preauthKey: envL.preauthKey, role: 'initiator', preauthEnvelope: envL, params: { dishName: '番茄鸡蛋汤', itemId: 'orig-dish' } }, ctxL);
  assert.equal(paL.ok, true, paL.reason);
  const oldIdTicket = ticketFrom(idL, 'out', 'opL1', envL, paL, { dishName: '番茄鸡蛋汤', itemId: 'orig-dish' });
  const oldIdRes = applyCoopTicket(stL, oldIdTicket, ctxL);
  assert.equal(oldIdRes.code, 'COOP_DISH_NOT_FOUND');
  assert.equal(stL.cookedDishes.reduce((s, d) => s + d.qty, 0), 3, '旧 ID 落空不得扣任何同名新实例');
  // 纯名称多异质 → 要求显式 itemId
  const envL2 = envOf(idL, { reqId: 'legacy2', role: 'initiator', actionType: 'gift_roommate', amountCents: 0 });
  const paL2 = requestCoopPreauth(stL, { preauthKey: envL2.preauthKey, role: 'initiator', preauthEnvelope: envL2, params: { giftKind: 'item', item: '番茄鸡蛋汤' } }, ctxL);
  assert.equal(paL2.ok, true, paL2.reason);
  const ambig = applyCoopTicket(stL, ticketFrom(idL, 'out', 'opL2', envL2, paL2, { giftKind: 'item', item: '番茄鸡蛋汤' }), ctxL);
  assert.equal(ambig.ok, false);
  assert.equal(ambig.code, 'COOP_GIFT_ITEM_AMBIGUOUS');
  assert.equal(stL.cookedDishes.reduce((s, d) => s + d.qty, 0), 3);
});

test('首次执行前缺当前库登记/缺 shared_leases 表：不能由旧 ACTIVE 文件推断，保留原票；恢复同库 ACTIVE 后只执行一次，已决重放不受影响', () => {
  const dir = mkdtempSync(join(tmpdir(), 'coop-lease-unconfirmed-'));
  const hubDir = mkdtempSync(join(tmpdir(), 'coop-lease-unconfirmed-hub-'));
  const dbPath = join(hubDir, 'duo-hub.sqlite');
  try {
    const { st, id } = mkState('leaseUnconfirmed', { own: 300 });
    st.duoCoopStateSeq = 0;
    st.cookedDishes = [{
      id: 'chosen', recipeId: 'tomato_egg_soup', name: '番茄鸡蛋汤', qty: 1, unitCost: 7,
      foodGain: 30, funGain: 8, tier: 'chef', quality: 'good', qualityLabel: '良品', cookedAt: NOW.toISOString(),
    }];
    const ctx = ctxOf(id, { authorizeSpend: createSafeSpendAuthorizer(st) });
    const env = envOf(id, { reqId: 'lu1', role: 'initiator', actionType: 'share_meal', amountCents: 0, leaseId: 'L1' });
    const pa = requestCoopPreauth(st, { preauthKey: env.preauthKey, role: 'initiator', preauthEnvelope: env, params: { dishName: '番茄鸡蛋汤', itemId: 'chosen' } }, ctx);
    assert.equal(pa.ok, true, pa.reason);
    const ticket = ticketFrom(id, 'out', 'opLeaseUnconfirmed', env, pa, { dishName: '番茄鸡蛋汤', itemId: 'chosen' });
    const actionsPath = join(dir, 'duo-coop-actions.json');
    writeFileSync(actionsPath, JSON.stringify({
      protocolVersion: 2, schemaVersion: 1, updatedAtMs: NOW.getTime(), hubUuid: 'hub1', roomUuid: 'room1', roomGeneration: 1,
      effectiveFloor: 0, reconcileHold: false, serviceDate: DATE, tickets: [ticket],
      ackedTicketIds: [], ackedSeqs: [], ackedReceiptIds: [], ackedReceipts: [],
    }));
    assert.ok(writeDuoCoopGuardFile(dir, st, NOW.getTime()));
    assert.ok(writeDuoCoopReceiptsFile(dir, st, NOW.getTime()));
    const assertHeld = (label) => {
      const res = processCoopActionsFile(st, dir, ctx);
      assert.equal(res.hold, true, label + ' 应保守等待');
      assert.equal(res.processed, 0, label);
      assert.equal(res.receipts.length, 0, label + ' 不写拒绝回执/不推进 ACK');
      assert.match(String(res.reason), /当前同库租约状态未能确认|缺当前库登记/, label + ' 明确提示更新/恢复同库：' + res.reason);
      assert.equal(st.cookedDishes.find((d) => d.id === 'chosen')?.qty, 1, label + ' 不落资产');
      assert.equal(Object.keys(st.duoCoopEscrow ?? {}).length, 0, label);
      assert.equal(st.money.ownCash, 300, label + ' 不扣款');
      assert.equal(st.duoCoopOutbox.filter((r) => r.ticketId === ticket.ticketId).length, 0, label + ' 不 ACK/不产生回执');
    };
    // 1) 连当前库登记（floors）都没有：旧 actions/lease 文件仍 ACTIVE 也不得推断放行
    assertHeld('缺当前库登记');
    assert.equal(existsSync(join(dir, 'duo-coop-save-floors.json')), false);
    // 2) 库已登记但空库缺 shared_leases 表：同样不能按旧兼容放行
    writeFileSync(join(dir, 'duo-coop-save-floors.json'), JSON.stringify({
      protocolVersion: 2, schemaVersion: 1,
      saves: {
        [`${id.saveInstanceId}:${id.saveGeneration}`]: {
          saveInstanceId: id.saveInstanceId, saveGeneration: id.saveGeneration,
          hubs: { hub1: { hubUuid: 'hub1', hubDir } },
        },
      },
    }));
    {
      const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
      const emptyDb = new DatabaseSync(dbPath);
      emptyDb.exec('CREATE TABLE unrelated (id TEXT)');
      emptyDb.close();
    }
    assertHeld('缺 shared_leases 表');
    // 3) 同库恢复 ACTIVE：原票首次执行一次，不重复
    {
      try { fs.unlinkSync(dbPath); } catch { /* ignore */ }
      const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
      const db = new DatabaseSync(dbPath);
      db.exec('CREATE TABLE shared_leases (lease_id TEXT PRIMARY KEY, status TEXT NOT NULL)');
      db.prepare('INSERT INTO shared_leases (lease_id, status) VALUES (?, ?)').run('L1', 'ACTIVE');
      db.close();
    }
    const resumed = processCoopActionsFile(st, dir, ctx);
    assert.equal(resumed.hold, false, resumed.reason);
    assert.equal(resumed.processed, 1, resumed.reason);
    assert.equal(st.cookedDishes.find((d) => d.id === 'chosen')?.qty ?? 0, 0);
    assert.equal(Object.keys(st.duoCoopEscrow ?? {}).length, 1);
    const escrowAfter = structuredClone(st.duoCoopEscrow);
    // 4) 已决重放：即便同库登记再次缺失也按既有决定回放，不再扣菜/覆盖托管
    fs.unlinkSync(join(dir, 'duo-coop-save-floors.json'));
    const replay = processCoopActionsFile(st, dir, ctx);
    assert.equal(replay.hold, false, replay.reason);
    assert.deepEqual(st.duoCoopEscrow, escrowAfter);
    assert.equal(st.cookedDishes.find((d) => d.id === 'chosen')?.qty ?? 0, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(hubDir, { recursive: true, force: true });
  }
});

test('首次执行前缺当前库登记但本地已确切收到退租：保留正常拒绝 COOP_NO_ACTIVE_LEASE，不误判为待恢复', () => {
  const dir = mkdtempSync(join(tmpdir(), 'coop-lease-local-dissolved-'));
  try {
    const { st, id } = mkState('leaseLocalDissolved', { own: 300 });
    st.duoCoopStateSeq = 0;
    st.cookedDishes = [{
      id: 'chosen', recipeId: 'tomato_egg_soup', name: '番茄鸡蛋汤', qty: 1, unitCost: 7,
      foodGain: 30, funGain: 8, tier: 'chef', quality: 'good', qualityLabel: '良品', cookedAt: NOW.toISOString(),
    }];
    const ctx = ctxOf(id, { authorizeSpend: createSafeSpendAuthorizer(st) });
    const env = envOf(id, { reqId: 'ld1', role: 'initiator', actionType: 'share_meal', amountCents: 0, leaseId: 'L1' });
    const pa = requestCoopPreauth(st, { preauthKey: env.preauthKey, role: 'initiator', preauthEnvelope: env, params: { dishName: '番茄鸡蛋汤', itemId: 'chosen' } }, ctx);
    assert.equal(pa.ok, true, pa.reason);
    const ticket = ticketFrom(id, 'out', 'opLeaseLocalDissolved', env, pa, { dishName: '番茄鸡蛋汤', itemId: 'chosen' });
    st.sharedLease = { ...st.sharedLease, status: 'DISSOLVED', active: false };
    writeFileSync(join(dir, 'duo-coop-actions.json'), JSON.stringify({
      protocolVersion: 2, schemaVersion: 1, updatedAtMs: NOW.getTime(), hubUuid: 'hub1', roomUuid: 'room1', roomGeneration: 1,
      effectiveFloor: 0, reconcileHold: false, serviceDate: DATE, tickets: [ticket],
      ackedTicketIds: [], ackedSeqs: [], ackedReceiptIds: [], ackedReceipts: [],
    }));
    assert.ok(writeDuoCoopGuardFile(dir, st, NOW.getTime()));
    assert.ok(writeDuoCoopReceiptsFile(dir, st, NOW.getTime()));
    const res = processCoopActionsFile(st, dir, ctx);
    assert.equal(res.hold, false, res.reason);
    assert.equal(res.processed, 1, res.reason);
    assert.equal(res.receipts[0]?.status, 'rejected');
    assert.equal(res.receipts[0]?.code, 'COOP_NO_ACTIVE_LEASE');
    assert.equal(st.cookedDishes.find((d) => d.id === 'chosen')?.qty, 1);
    assert.equal(Object.keys(st.duoCoopEscrow ?? {}).length, 0);
    assert.equal(st.money.ownCash, 300);
    assert.equal(st.duoCoopDecisions[`room1|1|opLeaseLocalDissolved|${id.saveInstanceId}|${id.saveGeneration}|out`], undefined, '未证实拒收不得写永久业务决定');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('旧版无 leaseId 票据不因新租约未知门禁扩大拦截；空目录/无协作文件保持无副作用', () => {
  const dir = mkdtempSync(join(tmpdir(), 'coop-lease-legacy-'));
  try {
    const { st, id } = mkState('leaseLegacy', { own: 300 });
    const ctx = ctxOf(id, { authorizeSpend: createSafeSpendAuthorizer(st) });
    const empty = processCoopActionsFile(st, dir, ctx);
    assert.equal(empty.hold, false);
    assert.equal(empty.actionsFound, false);
    const env = envOf(id, { reqId: 'old1', role: 'initiator', actionType: 'gift_roommate', amountCents: 0, leaseId: 'L1' });
    const pa = requestCoopPreauth(st, { preauthKey: env.preauthKey, role: 'initiator', preauthEnvelope: env, params: { giftKind: 'item', item: '番茄鸡蛋汤' } }, ctx);
    assert.equal(pa.ok, true, pa.reason);
    const legacyTicket = ticketFrom(id, 'out', 'opLegacyNoLease', env, pa, { giftKind: 'item', item: '番茄鸡蛋汤' });
    legacyTicket.leaseId = '';
    legacyTicket.preauthEnvelope = { ...legacyTicket.preauthEnvelope, leaseId: '' };
    writeFileSync(join(dir, 'duo-coop-actions.json'), JSON.stringify({
      protocolVersion: 2, schemaVersion: 1, updatedAtMs: NOW.getTime(), hubUuid: 'hub1', roomUuid: 'room1', roomGeneration: 1,
      effectiveFloor: 0, reconcileHold: false, serviceDate: DATE, tickets: [legacyTicket],
      ackedTicketIds: [], ackedSeqs: [], ackedReceiptIds: [], ackedReceipts: [],
    }));
    assert.ok(writeDuoCoopGuardFile(dir, st, NOW.getTime()));
    assert.ok(writeDuoCoopReceiptsFile(dir, st, NOW.getTime()));
    const res = processCoopActionsFile(st, dir, ctx);
    assert.equal(res.hold, false, res.reason);
    assert.equal(st.money.ownCash, 300);
    assert.equal(Object.keys(st.duoCoopEscrow ?? {}).length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('首次执行前缺当前库登记同样暂停目标方 in 票：不写回执/不落资产/不推进 ACK', () => {
  const dir = mkdtempSync(join(tmpdir(), 'coop-lease-in-unconfirmed-'));
  try {
    const { st, id } = mkState('leaseInUnconfirmed', { partner: 'duoA', own: 300, allowance: 0 });
    st.duoCoopStateSeq = 0;
    st.vitals.food = 30;
    const dish = { id: 'd1', recipeId: 'tomato_egg_soup', name: '番茄鸡蛋汤', qty: 1, unitCost: 7, foodGain: 30, funGain: 8, tier: 'chef', quality: 'good', qualityLabel: '良品', cookedAt: NOW.toISOString() };
    const env = envOf(id, { reqId: 'in-le1', role: 'target', actionType: 'share_meal', amountCents: 0, leaseId: 'L1' });
    const ctx = ctxOf(id, { authorizeSpend: createSafeSpendAuthorizer(st) });
    const pa = requestCoopPreauth(st, { preauthKey: env.preauthKey, role: 'target', preauthEnvelope: env, params: { dishName: '番茄鸡蛋汤' } }, ctx);
    assert.equal(pa.ok, true, pa.reason);
    const ticket = ticketFrom(id, 'in', 'opInLeaseUnconfirmed', env, pa, { dishName: '番茄鸡蛋汤' },
      { escrowPayload: { kind: 'cooked_dish', item: dish }, escrowDigest: 'd' });
    writeFileSync(join(dir, 'duo-coop-actions.json'), JSON.stringify({
      protocolVersion: 2, schemaVersion: 1, updatedAtMs: NOW.getTime(), hubUuid: 'hub1', roomUuid: 'room1', roomGeneration: 1,
      effectiveFloor: 0, reconcileHold: false, serviceDate: DATE, tickets: [ticket],
      ackedTicketIds: [], ackedSeqs: [], ackedReceiptIds: [], ackedReceipts: [],
    }));
    assert.ok(writeDuoCoopGuardFile(dir, st, NOW.getTime()));
    assert.ok(writeDuoCoopReceiptsFile(dir, st, NOW.getTime()));
    const before = structuredClone({
      money: st.money, pantry: st.pantry, food: st.vitals.food, escrow: st.duoCoopEscrow, outbox: st.duoCoopOutbox,
    });
    const res = processCoopActionsFile(st, dir, ctx);
    assert.equal(res.hold, true, res.reason);
    assert.equal(res.processed, 0);
    assert.equal(res.receipts.length, 0);
    assert.match(String(res.reason), /当前同库租约状态未能确认|缺当前库登记/);
    assert.deepEqual({
      money: st.money, pantry: st.pantry, food: st.vitals.food,
      escrow: Object.keys(st.duoCoopEscrow ?? {}).length, outbox: st.duoCoopOutbox,
    }, {
      money: before.money, pantry: before.pantry, food: before.food,
      escrow: Object.keys(before.escrow ?? {}).length, outbox: before.outbox,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const souvenirParams = { giftKind: 'item', itemId: 'gift-a' };
function souvenirGift(role = 'initiator', changes = {}) {
  const { st, id } = mkState('pair-' + role, { partner: role === 'initiator' ? 'duoB' : 'duoA' });
  const env = { ...envOf(id, { reqId: 'gift', actionType: 'gift_roommate', role }), ...changes };
  const ctx = ctxOf(id);
  if (role === 'initiator') st.specialties = [{
    id: 'gift-a', catalogId: 'gift', name: '车站纪念卡', city: '兰州', category: 'souvenir',
    charges: 2, tripId: 'trip-test', giftedPhotoId: 'local-only-photo',
  }];
  const reserve = () => requestCoopPreauth(st, {
    preauthKey: env.preauthKey, role, preauthEnvelope: env, params: souvenirParams,
  }, ctx);
  return { st, id, env, ctx, reserve };
}

test('双人合租协作只认原伙伴，第三位请求、无伙伴旧档和执行前换人都不扣货', () => {
  for (const [role, partner, changes] of [
    ['initiator', 'duoB', { targetDuoId: 'duoC' }],
    ['target', 'duoA', { initiatorDuoId: 'duoC' }],
    ['initiator', '', { targetDuoId: 'duoC' }],
    ['initiator', 'duoB', { initiatorDuoId: 'duoB' }],
  ]) {
    const { st, reserve } = souvenirGift(role, changes);
    st.sharedLease.partnerId = partner;
    assert.equal(reserve().ok, false, JSON.stringify(changes));
    assert.equal(Object.keys(st.duoCoopPreauths ?? {}).length, 0);
    assert.equal(st.specialties?.[0]?.charges ?? 0, role === 'initiator' ? 2 : 0);
  }
  for (const withEnvelope of [true, false]) {
    const { st, id, env, ctx, reserve } = souvenirGift();
    const pa = reserve();
    assert.equal(pa.ok, true, pa.reason);
    const ticket = ticketFrom(id, 'out', 'changed', env, pa, souvenirParams);
    if (!withEnvelope) delete ticket.preauthEnvelope;
    st.sharedLease.partnerId = 'duoC';
    const out = applyCoopTicket(st, ticket, ctx);
    assert.equal(out.ok, false);
    assert.equal(st.specialties[0].charges, 2);
    assert.equal(out.receipt.escrowPayload, undefined);
  }
});

test('双人礼物执行者与原授权身份冲突时不扣货、不回放物品', () => {
  const { st, id, env, ctx, reserve } = souvenirGift();
  const pa = reserve();
  const ticket = ticketFrom(id, 'out', 'bind', env, pa, souvenirParams);
  const stray = { ...ticket, executor: { ...ticket.executor, executorDuoId: 'duoC' } };
  assert.equal(applyCoopTicket(st, stray, ctx).ok, false);
  assert.equal(st.specialties[0].charges, 2);
  assert.equal(applyCoopTicket(st, ticket, ctx).ok, true);
  assert.equal(applyCoopTicket(st, stray, ctx).receipt.escrowPayload, undefined);
  assert.equal(st.specialties[0].charges, 1);
});

test('实物托管只交割一份，源相册标识不出档；重启后退款原样回到原堆', async () => {
  const { coopEscrowDigest } = await import('../src/duo-coop.ts');
  const { normalize } = await import('../src/state.ts');
  const { st, id, env, ctx, reserve } = souvenirGift();
  const pa = reserve();
  const ticket = ticketFrom(id, 'out', 'gift', env, pa, souvenirParams);
  const out = applyCoopTicket(st, ticket, ctx);
  assert.equal(out.ok, true, out.reason);
  assert.equal(st.specialties[0].charges, 1);
  assert.equal(st.specialties[0].giftedPhotoId, 'local-only-photo');
  const { escrowPayload, escrowDigest } = out.receipt;
  assert.equal(escrowDigest, coopEscrowDigest(escrowPayload));
  assert.equal(escrowPayload.item.charges, 1);
  assert.doesNotMatch(JSON.stringify([out.receipt, st.duoCoopOutbox, applyCoopTicket(st, ticket, ctx).receipt]), /local-only-photo/);
  const restarted = normalize(JSON.parse(JSON.stringify(st)), NOW);
  const refund = ticketFrom(id, 'refund', 'gift', env, pa, souvenirParams, { escrowPayload, escrowDigest });
  const ret = applyCoopTicket(restarted, refund, ctx);
  assert.equal(ret.ok, true, ret.reason);
  applyCoopTicket(restarted, refund, ctx);
  assert.equal(restarted.specialties.length, 1);
  assert.equal(restarted.specialties[0].charges, 2);
  assert.equal(restarted.specialties[0].giftedPhotoId, 'local-only-photo');
});

test('接收旧版实物只入物品，不挂别档的赠礼照，也不改来票和原摘要', () => {
  const { st, id, env, ctx, reserve } = souvenirGift('target');
  const pa = reserve();
  const source = souvenirGift().st.specialties[0];
  const escrowPayload = { kind: 'specialty', item: { ...source, charges: 1 } };
  const ticket = ticketFrom(id, 'in', 'old-gift', env, pa, souvenirParams, { escrowPayload, escrowDigest: 'legacy' });
  const incoming = applyCoopTicket(st, ticket, ctx);
  assert.equal(incoming.ok, true, incoming.reason);
  assert.equal(st.specialties[0].charges, 1);
  assert.equal(st.specialties[0].giftedPhotoId, undefined);
  assert.equal(ticket.escrowPayload.item.giftedPhotoId, 'local-only-photo');
  assert.equal(incoming.receipt.escrowDigest, 'legacy');
});
