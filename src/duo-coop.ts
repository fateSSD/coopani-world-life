/**
 * Duo ↔ Life v2.4 单写者文件桥（Life 侧完整实现）。
 *
 * 红线：
 * - 仅 Life 写 life-state.json / life-public.json / duo-coop-receipts.json / duo-coop-guard.json；
 * - 建单前各角色按 preauthKey 唯一预占，释放先到持久化 released_sealed 永久墓碑；
 * - 4 态永久决策（none/committed/rejected/cancelled_sealed）+ 单票草稿隔离；
 * - 原生数量字段拆 1（qty/count/charges），归零删除；全属性克隆托管；保真入库；
 * - 现金入账/退款一律 creditWallet(state, yuan, 'own', ...)；补助零花钱绝不入账/扣款；
 * - 主档 / guard / receipts / hubSeenMaxSeq 水位核对失败只报 reconcile_hold，绝不封票/退款/发奖。
 */

import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { LifeState } from './state.ts';
import { isAsleep, isBusy, localDateKey, SICK_REST_IDS } from './state.ts';
import { creditWallet, debitWallet } from './wallet.ts';
import { RECIPES, applyEatCookedDish } from './recipes.ts';
import { DLC_CUISINE_RECIPES } from './cuisines.ts';
import { FESTIVAL_RECIPES } from './festival-recipes.ts';
import type { CookedDishItem, PantryItem } from './farm.ts';
import { petSitterTakeover } from './home-pets.ts';
import {
  releaseCuriosityReservation,
  refundCuriositySpendCents,
  consumeCuriosityReservationCents,
  findCuriosityReservation,
} from './curiosity-guardrails.ts';

export const COOP_PROTOCOL_VERSION = 2 as const;
export const COOP_SCHEMA_VERSION = 1 as const;
export const COOP_ACTIONS_FILE = 'duo-coop-actions.json';
export const COOP_RECEIPTS_FILE = 'duo-coop-receipts.json';
export const COOP_GUARD_FILE = 'duo-coop-guard.json';
export const COOP_MEDICINE_PRICE_CENTS = 2800;
export const COOP_MAX_ORPHAN_COOP_ACTS = 20;

export const COOP_TRANSFER_ACTIONS = ['share_meal', 'care_sick', 'gift_roommate'] as const;
export const COOP_HELP_ACTIONS = ['help_farm', 'help_pet'] as const;
export const COOP_ALL_ACTIONS = [...COOP_TRANSFER_ACTIONS, ...COOP_HELP_ACTIONS] as const;
export type CoopActionType = (typeof COOP_ALL_ACTIONS)[number];
export type CoopExecutorRole = 'initiator' | 'target';

const WARM_SOUP_CANDIDATES = [
  ...RECIPES,
  ...DLC_CUISINE_RECIPES,
  ...FESTIVAL_RECIPES,
].filter((r) => /汤|羹|盅|煲/.test(r.name) && !/汤圆|面|粉|饭/.test(r.name));
/** 唯一热汤白名单（照料的 soup 只能使用这些配方成品菜）。 */
export const COOP_WARM_SOUP_RECIPE_IDS: ReadonlySet<string> = new Set(WARM_SOUP_CANDIDATES.map((r) => r.id));

export type CoopPreauthRecord = {
  preauthId: string;
  preauthKey: string;
  role: CoopExecutorRole;
  envelope: CoopPreauthEnvelope;
  status: 'ACTIVE' | 'RELEASED';
  createdAtMs: number;
  updatedAtMs: number;
  opId?: string;
  params?: Record<string, unknown>;
  reservationId?: string;
  charged?: boolean;
  refunded?: boolean;
  releasedAtMs?: number;
  dailyRef?: { bucket: string; dateKey: string } | null;
};

export interface CoopPreauthEnvelope {
  preauthKey: string;
  role: CoopExecutorRole;
  originHubUuid: string;
  roomUuid: string;
  roomGeneration: number;
  leaseId: string;
  initiatorDuoId: string;
  initiatorSaveId: string;
  initiatorSaveGen: number;
  targetDuoId: string;
  targetSaveId: string;
  targetSaveGen: number;
  actionType: CoopActionType;
  paramsHash: string;
  trustedAmountCents: number;
  originDateKey: string;
}

export interface CoopStageTicket {
  protocolVersion?: number;
  schemaVersion?: number;
  ticketId: string;
  stage: string;
  opId?: string;
  originHubUuid?: string;
  roomUuid?: string;
  roomGeneration?: number;
  leaseId?: string;
  actionType?: CoopActionType;
  params?: Record<string, unknown>;
  paramsHash?: string;
  serviceDate?: string;
  helperRewardDate?: string;
  trustedAmountCents?: number;
  executor?: {
    executorRole?: CoopExecutorRole;
    executorDuoId?: string;
    executorSaveId?: string;
    executorSaveGen?: number;
  };
  preauthKey?: string;
  preauthId?: string;
  preauthEnvelope?: CoopPreauthEnvelope;
  sealProof?: Record<string, unknown>;
  noRefundAssets?: boolean;
  escrowPayload?: Record<string, unknown> | null;
  escrowDigest?: string | null;
  workDoneCount?: number;
  deadlineMs?: number | null;
  createdAtMs?: number;
}

export interface CoopReceiptRecord {
  receiptSeq: number;
  ticketId: string;
  stage: string;
  opId?: string;
  originHubUuid?: string;
  roomUuid?: string;
  roomGeneration?: number;
  leaseId?: string;
  preauthKey?: string;
  preauthId?: string;
  executorRole: CoopExecutorRole;
  executorDuoId: string;
  executorSaveId: string;
  executorSaveGen: number;
  status: string;
  escrowPayload?: Record<string, unknown> | null;
  escrowDigest?: string | null;
  targetProof?: Record<string, unknown> | null;
  workDoneCount?: number;
  reason?: string;
  serviceDate?: string;
  committedAtMs?: number;
  acked?: boolean;
  createdAtMs?: number;
}

export interface LifeCoopContext {
  now: Date;
  dateKey?: string;
  saveInstanceId?: string;
  saveGeneration?: number;
  trustedSource?: boolean;
  atHome?: boolean;
  cityName?: string;
  strictHome?: boolean;
  journey?: unknown;
  companionEnabled?: boolean;
  idleWindow?: boolean;
  /** 延迟/即时预授权护栏调用（world 注入；pure 测试可不传）。 */
  reserveSpend?: (amountYuan: number, scope: string, opId: string) => { ok: true; idle?: boolean; reservationId?: string } | { ok: false; reason: string };
  guardSpend?: (amountYuan: number, scope: string) => { ok: true; idle?: boolean; commit?: (state: LifeState) => void } | { ok: false; reason: string };
  releaseSpend?: (reservationId: string) => void;
}

export function sha256Hex(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

export function stableCoopJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => stableCoopJson(v)).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableCoopJson(obj[k])}`).join(',')}}`;
}

export function coopEscrowDigest(payload: unknown): string {
  return sha256Hex(stableCoopJson(payload));
}

export function coopSaveIdentity(state: LifeState, dataDir?: string): { saveInstanceId: string; saveGeneration: number } {
  const s = state as any;
  let id = typeof s.duoCoopSaveInstanceId === 'string' && s.duoCoopSaveInstanceId.trim() ? s.duoCoopSaveInstanceId.trim() : '';
  if (!id) {
    const src = dataDir ? resolve(dataDir) : 'life-local';
    id = `life_${sha256Hex(src).slice(0, 16)}`;
    s.duoCoopSaveInstanceId = id;
  }
  const gen = Number.isFinite(Number(s.duoCoopSaveGeneration)) && Number(s.duoCoopSaveGeneration) >= 1
    ? Math.floor(Number(s.duoCoopSaveGeneration))
    : 1;
  if (s.duoCoopSaveGeneration !== gen) s.duoCoopSaveGeneration = gen;
  return { saveInstanceId: id, saveGeneration: gen };
}

function ensureCoopCollections(state: LifeState): any {
  const s = state as any;
  s.duoCoopPreauths ??= {};
  s.duoCoopReleasedSealed ??= {};
  s.duoCoopEscrow ??= {};
  s.duoCoopDecisions ??= {};
  s.duoCoopOutbox ??= [];
  s.duoCoopDailyReservations ??= [];
  s.duoCoopHelperRewards ??= {};
  s.duoCoopRefundedOps ??= {};
  s.duoCoopGiftFlavors ??= {};
  s.duoCoopPetCare ??= {};
  s.duoCoopSocialMeals ??= [];
  if (!Number.isFinite(Number(s.duoCoopStateSeq))) s.duoCoopStateSeq = 0;
  if (!Number.isFinite(Number(s.duoCoopHubSeenMaxSeq))) s.duoCoopHubSeenMaxSeq = 0;
  return s;
}

function restoreStateInPlace(target: LifeState, backup: LifeState): void {
  const t = target as any;
  for (const k of Object.keys(t)) {
    if (!(k in (backup as any))) delete t[k];
  }
  Object.assign(t, structuredClone(backup));
}

function todayOf(ctx: LifeCoopContext): string {
  return ctx.dateKey && /^\d{4}-\d{2}-\d{2}$/.test(ctx.dateKey) ? ctx.dateKey : localDateKey(ctx.now);
}

export function sickEpisodeIdOf(state: LifeState, now: Date): string {
  const nowMs = now.getTime();
  const c = (state.conditions ?? []).find((x) => SICK_REST_IDS.has(x.id) && Date.parse(x.until) > nowMs);
  return c ? `${c.id}@${c.since}` : '';
}

export function coopLocalDateOfMs(ms: number): string {
  return localDateKey(new Date(ms));
}

/** 24 小时日额预占表（按稳定档代 + 服务日 + 桶；预占/释放/重复校验）。 */
function dailyReserve(
  state: LifeState,
  ctx: LifeCoopContext,
  role: CoopExecutorRole,
  actionType: CoopActionType,
  dateKey: string,
  preauthKey: string,
  bucket: string,
  limit: number,
): { ok: true } | { ok: false; reason: string } {
  const s = ensureCoopCollections(state);
  const id = coopSaveIdentity(state);
  const same = s.duoCoopDailyReservations.filter((x: any) => (
    x.saveInstanceId === id.saveInstanceId
    && x.saveGeneration === id.saveGeneration
    && x.dateKey === dateKey
    && x.bucket === bucket
    && x.ref !== preauthKey
  ));
  if (same.length >= limit) {
    return { ok: false, reason: `今日「${bucket}」额度已满（${same.length}/${limit}），按稳定档代与服务日 ${dateKey} 认定。` };
  }
  if (!s.duoCoopDailyReservations.some((x: any) => x.ref === preauthKey && x.bucket === bucket)) {
    s.duoCoopDailyReservations.push({
      ref: preauthKey, role, actionType, bucket, dateKey,
      saveInstanceId: id.saveInstanceId, saveGeneration: id.saveGeneration,
      atMs: ctx.now.getTime(),
    });
  }
  return { ok: true };
}

function releaseDailyByRef(state: LifeState, ref: string): void {
  const s = state as any;
  if (!Array.isArray(s.duoCoopDailyReservations)) return;
  s.duoCoopDailyReservations = s.duoCoopDailyReservations.filter((x: any) => x.ref !== ref && x.opId !== ref);
}

function trustRejection(raw: any): string | null {
  if (!raw || typeof raw !== 'object') return '预授权请求格式无效。';
  const bad = raw.actor === 'model' || raw.actor === 'llm' || raw.origin === 'model' || raw.origin === 'llm'
    || raw.source === 'model' || raw.source === 'llm' || raw.caller === 'model'
    || raw.byHuman === true || raw.humanPresent === true || raw.selfReportedHuman === true
    || raw.modelSelfReported === true || raw.claimedHuman === true;
  if (bad) return '无法证明可信来源（模型不得自报真人），拒绝自主付费预授权。';
  return null;
}

function normalizePreauthInput(raw: any, ctx: LifeCoopContext): { ok: true; input: any } | { ok: false; reason: string; code?: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, reason: '预授权信封缺失或格式无效。', code: 'COOP_INVALID_PREAUTH' };
  const env = raw.envelope && typeof raw.envelope === 'object'
    ? raw.envelope
    : raw.preauthEnvelope && typeof raw.preauthEnvelope === 'object'
      ? raw.preauthEnvelope
      : raw;
  const role = String(raw.role ?? env.role ?? raw.executorRole ?? '');
  if (role !== 'initiator' && role !== 'target') return { ok: false, reason: '预授权角色必须为 initiator 或 target。', code: 'COOP_INVALID_ROLE' };
  const actionType = String(env.actionType ?? raw.actionType ?? '');
  if (!(COOP_ALL_ACTIONS as readonly string[]).includes(actionType)) {
    return { ok: false, reason: `不支持的协作动作：${actionType || '空'}`, code: 'COOP_INVALID_ACTION' };
  }
  const preauthKey = String(raw.preauthKey ?? env.preauthKey ?? '').trim();
  if (!preauthKey) return { ok: false, reason: '缺少 preauthKey。', code: 'COOP_MISSING_PREAUTH_KEY' };
  const originHubUuid = String(env.originHubUuid ?? '').trim();
  const roomUuid = String(env.roomUuid ?? '').trim();
  const roomGeneration = Math.floor(Number(env.roomGeneration) || 0);
  const leaseId = String(env.leaseId ?? '').trim();
  const initiatorDuoId = String(env.initiatorDuoId ?? '').trim();
  const initiatorSaveId = String(env.initiatorSaveId ?? '').trim();
  const initiatorSaveGen = Math.floor(Number(env.initiatorSaveGen) || 0);
  const targetDuoId = String(env.targetDuoId ?? '').trim();
  const targetSaveId = String(env.targetSaveId ?? '').trim();
  const targetSaveGen = Math.floor(Number(env.targetSaveGen) || 0);
  const paramsHash = String(env.paramsHash ?? '').trim();
  const originDateKey = String(env.originDateKey ?? '').trim();
  if (!originHubUuid || !roomUuid || !leaseId || !initiatorDuoId || !targetDuoId || !paramsHash
    || !initiatorSaveId || !targetSaveId || !/^\d{4}-\d{2}-\d{2}$/.test(originDateKey)) {
    return { ok: false, reason: '预授权信封缺少必填绑定字段。', code: 'COOP_INVALID_ENVELOPE' };
  }
  const params = raw.params && typeof raw.params === 'object' ? raw.params as Record<string, unknown> : {};
  let trustedAmountCents = Math.max(0, Math.round(Number(raw.trustedAmountCents ?? env.trustedAmountCents ?? 0) || 0));
  if (actionType === 'care_sick') {
    const kind = String(params.careKind ?? '').trim();
    if (kind === 'medicine' || trustedAmountCents > 0) trustedAmountCents = COOP_MEDICINE_PRICE_CENTS;
    else trustedAmountCents = 0;
  } else if (actionType === 'gift_roommate') {
    const kind = String(params.giftKind ?? '').trim();
    if (kind === 'cash' || trustedAmountCents > 0) {
      if (!Number.isInteger(trustedAmountCents) || trustedAmountCents < 100 || trustedAmountCents > 10000 || trustedAmountCents % 100 !== 0) {
        return { ok: false, reason: '同居礼金必须为正整数 1..100 元。', code: 'COOP_INVALID_GIFT_AMOUNT' };
      }
    } else trustedAmountCents = 0;
  } else {
    trustedAmountCents = 0;
  }
  const envelope: CoopPreauthEnvelope = {
    preauthKey, role, originHubUuid, roomUuid, roomGeneration, leaseId,
    initiatorDuoId, initiatorSaveId, initiatorSaveGen,
    targetDuoId, targetSaveId, targetSaveGen,
    actionType: actionType as CoopActionType, paramsHash, trustedAmountCents, originDateKey,
  };
  return {
    ok: true,
    input: {
      preauthKey,
      role,
      envelope,
      params,
      trustedAmountCents,
      ...(typeof raw.preauthId === 'string' && raw.preauthId ? { preauthId: raw.preauthId } : {}),
      ...(raw.trustedSource === true ? { trustedSource: true } : {}),
    },
  };
}

/**
 * 建单前预占（幂等按 preauthKey，强绑定全量信封）：
 * - 仅可信来源放行；模型自报真人/无来源证明一律拒；
 * - 同键同信封回放原 preauthId；同键异任何字段硬拒 PREAUTH_CONFLICT；
 * - 释放先到墓碑 released_sealed 命中则拒收，绝不再挂预占。
 */
export function requestCoopPreauth(
  state: LifeState,
  raw: any,
  ctx: LifeCoopContext,
): { ok: boolean; preauthId?: string; preauthKey?: string; reused?: boolean; reason?: string; code?: string } {
  const s = ensureCoopCollections(state);
  const badTrust = trustRejection(raw);
  if (badTrust) return { ok: false, reason: badTrust, code: 'COOP_UNTRUSTED_SOURCE' };
  if (raw?.trustedSource === false) {
    return { ok: false, reason: '无法证明可信来源，拒绝自主付费预授权。', code: 'COOP_UNTRUSTED_SOURCE' };
  }
  const trusted = ctx.trustedSource === true || raw?.trustedSource === true || raw?.source === 'duo_bridge' || raw?.source === 'duo-bridge' || raw?.via === 'duo';
  if (!trusted) return { ok: false, reason: '无法证明可信来源，拒绝自主付费预授权。', code: 'COOP_UNTRUSTED_SOURCE' };
  const norm = normalizePreauthInput(raw, ctx);
  if (!norm.ok) return { ok: false, reason: norm.reason, code: norm.code };
  const inp = norm.input;
  const pk = inp.preauthKey;
  if (s.duoCoopReleasedSealed[pk]) {
    return { ok: false, reason: '该 preauthKey 已被永久释放封存（released_sealed），不可再预占。', code: 'COOP_PREAUTH_RELEASED_SEALED' };
  }
  const today = todayOf(ctx);
  if (inp.envelope.originDateKey !== today) {
    return { ok: false, reason: `预授权服务日 ${inp.envelope.originDateKey} 已跨日（当前 ${today}），拒绝初次占用。`, code: 'COOP_SERVICE_DATE_EXPIRED' };
  }
  if (state.sharedLease && state.sharedLease.status !== 'ACTIVE') {
    return { ok: false, reason: `当前合租租约状态为 ${state.sharedLease.status}（有效态必须为大写 ACTIVE），拒绝预占。`, code: 'COOP_NO_ACTIVE_LEASE' };
  }
  const envStr = stableCoopJson(inp.envelope);
  const existing = s.duoCoopPreauths[pk] as CoopPreauthRecord | undefined;
  if (existing) {
    const oldStr = stableCoopJson(existing.envelope);
    if (oldStr === envStr && existing.role === inp.role) {
      return { ok: true, preauthId: existing.preauthId, preauthKey: pk, reused: true };
    }
    return { ok: false, reason: '同一 preauthKey 的预占信封字段不一致，硬拒绝 PREAUTH_CONFLICT。', code: 'COOP_PREAUTH_CONFLICT' };
  }
  const actionType = inp.envelope.actionType;
  const role = inp.role as CoopExecutorRole;
  const params = inp.params || {};
  // 业务角色守卫（预占阶段只做不变量/额度/余额，不实际扣资产）
  if (actionType === 'care_sick') {
    const kind = String(params.careKind ?? '').trim();
    if (inp.trustedAmountCents === COOP_MEDICINE_PRICE_CENTS && kind === 'soup') {
      return { ok: false, reason: '买药与热汤严格互斥。', code: 'COOP_CONFLICT_PARAMS' };
    }
    if (role === 'target') {
      const sc = state.sickCare;
      const localToday = localDateKey(ctx.now);
      if (sc?.dayKey === localToday && sc.count >= 1) {
        return { ok: false, reason: '今日照料次数已用尽（含真人照料）。', code: 'COOP_DAILY_LIMIT' };
      }
    }
  }
  if (actionType === 'gift_roommate') {
    const amountCents = inp.trustedAmountCents;
    const kind = String(params.giftKind ?? '').trim();
    if (kind === 'cash' && amountCents <= 0) return { ok: false, reason: '现金同居礼金额无效。', code: 'COOP_INVALID_GIFT_AMOUNT' };
    if (kind === 'item' && amountCents > 0) return { ok: false, reason: '现金与实物赠礼严格互斥。', code: 'COOP_CONFLICT_PARAMS' };
  }
  if (role === 'initiator' && inp.trustedAmountCents > 0) {
    const needYuan = inp.trustedAmountCents / 100;
    const ownCash = Math.max(0, Number(state.money.ownCash ?? 0));
    if (ownCash + 1e-9 < needYuan) {
      return { ok: false, reason: `自有资金不足 ${needYuan} 元（严禁动用零花钱），无法预占。`, code: 'COOP_INSUFFICIENT_OWN_CASH' };
    }
  }
  // 日额预占（与 Hub 权威同口径；不因帮手奖满 3/日拦截合法实工）
  let bucket = '';
  let limit = 0;
  if (role === 'initiator') {
    if (actionType === 'care_sick') { bucket = 'care_sick_out'; limit = 2; }
    else if (actionType === 'help_farm') { bucket = 'help_farm_out'; limit = 2; }
    else if (actionType === 'help_pet') { bucket = 'help_pet_out'; limit = 2; }
  } else {
    if (actionType === 'care_sick') { bucket = 'care_sick_in'; limit = 1; }
    else if (actionType === 'gift_roommate') { bucket = 'gift_roommate_in'; limit = 1; }
    else if (actionType === 'help_farm') { bucket = 'help_farm_in'; limit = 2; }
    else if (actionType === 'help_pet') { bucket = 'help_pet_in'; limit = 2; }
  }
  if (bucket && limit > 0) {
    const dr = dailyReserve(state, ctx, role, actionType, inp.envelope.originDateKey, pk, bucket, limit);
    if (!dr.ok) return { ok: false, reason: dr.reason, code: 'COOP_DAILY_LIMIT' };
  }
  // 发起方付费动作在闲暇窗口内受统一消费护栏约束（预占额度，不重复扣）
  let reservationId: string | undefined;
  if (role === 'initiator' && inp.trustedAmountCents > 0 && ctx.idleWindow) {
    if (!ctx.reserveSpend) {
      return { ok: false, reason: '无法证明可信来源，拒绝自主付费预授权。', code: 'COOP_UNTRUSTED_SOURCE' };
    }
    const g = ctx.reserveSpend(inp.trustedAmountCents / 100, `coop_preauth:${actionType}`, pk);
    if (!g.ok) {
      releaseDailyByRef(state, pk);
      return { ok: false, reason: g.reason, code: 'CURIOSITY_GUARD_BLOCKED' };
    }
    if (g.idle && g.reservationId) reservationId = g.reservationId;
  }
  const preauthId = typeof inp.preauthId === 'string' && inp.preauthId ? inp.preauthId : `coprea_${randomUUID().slice(0, 12)}`;
  const rec: CoopPreauthRecord = {
    preauthId,
    preauthKey: pk,
    role,
    envelope: inp.envelope,
    status: 'ACTIVE',
    createdAtMs: ctx.now.getTime(),
    updatedAtMs: ctx.now.getTime(),
    ...(params && Object.keys(params).length ? { params: structuredClone(params) } : {}),
    ...(reservationId ? { reservationId } : {}),
    ...(bucket ? { dailyRef: { bucket, dateKey: inp.envelope.originDateKey } } : {}),
  };
  s.duoCoopPreauths[pk] = rec;
  return { ok: true, preauthId, preauthKey: pk, reused: false };
}

/**
 * 预占释放（含释放先到墓碑）：
 * - 即使未见预占也必须先持久化 released_sealed，再返回成功 ACK；
 * - 只结清未消费预占与名额，绝不二次退钱物。
 */
export function releaseCoopPreauth(
  state: LifeState,
  raw: any,
  ctx: LifeCoopContext,
): { ok: boolean; reason?: string; code?: string; preauthId?: string; releasedSealed?: boolean } {
  const s = ensureCoopCollections(state);
  const envRaw = raw?.preauthEnvelope && typeof raw.preauthEnvelope === 'object' ? raw.preauthEnvelope : raw?.envelope && typeof raw.envelope === 'object' ? raw.envelope : raw;
  const preauthKey = String(raw?.preauthKey ?? envRaw?.preauthKey ?? '').trim();
  if (!preauthKey) return { ok: false, reason: 'preauth_release 缺少 preauthKey。', code: 'COOP_MISSING_PREAUTH_KEY' };
  const role = String(raw?.role ?? raw?.executorRole ?? envRaw?.role ?? '').trim();
  const opId = typeof raw?.opId === 'string' && raw.opId ? raw.opId : undefined;
  // 铁律：先落永久墓碑，后 ACK。
  if (!s.duoCoopReleasedSealed[preauthKey]) {
    s.duoCoopReleasedSealed[preauthKey] = {
      preauthKey,
      ...(role === 'initiator' || role === 'target' ? { role } : {}),
      releasedAtMs: ctx.now.getTime(),
      ...(opId ? { opId } : {}),
    };
  }
  const rec = s.duoCoopPreauths[preauthKey] as CoopPreauthRecord | undefined;
  if (rec) {
    if (rec.status !== 'RELEASED') {
      rec.status = 'RELEASED';
      rec.releasedAtMs = ctx.now.getTime();
      rec.updatedAtMs = ctx.now.getTime();
    }
    // 仅解未消费预占/名额，绝不二次退钱物（已扣款由 refund 幂等冲正一次）。
    if (rec.reservationId && !rec.charged) {
      releaseCuriosityReservation(state as any, rec.reservationId, ctx.now.getTime());
      if (ctx.releaseSpend) ctx.releaseSpend(rec.reservationId);
      rec.reservationId = undefined;
    }
  }
  releaseDailyByRef(state, preauthKey);
  if (opId) releaseDailyByRef(state, opId);
  return { ok: true, preauthId: rec?.preauthId, releasedSealed: true };
}

export function recordCoopGiftFlavor(
  state: LifeState,
  opId: string,
  info: { fromName?: string; kind?: 'cash' | 'item'; amountYuan?: number; itemName?: string; at?: Date },
): boolean {
  try {
    const s = ensureCoopCollections(state);
    if (!opId || s.duoCoopGiftFlavors[opId]) return true;
    const at = info.at ?? new Date();
    const desc = info.kind === 'cash'
      ? `室友送来 ${info.amountYuan ?? 0} 元同居礼金`
      : `室友送来「${info.itemName ?? '一份礼物'}」`;
    s.duoCoopGiftFlavors[opId] = {
      opId,
      fromName: String(info.fromName ?? '室友').slice(0, 40),
      kind: info.kind ?? 'item',
      ...(info.amountYuan !== undefined ? { amountYuan: info.amountYuan } : {}),
      ...(info.itemName ? { itemName: info.itemName.slice(0, 80) } : {}),
      atMs: at.getTime(),
    };
    state.moodlets = state.moodlets ?? [];
    if (!state.moodlets.some((m) => m.id === `coop-gift-${opId}`)) {
      state.moodlets.push({
        id: `coop-gift-${opId}`,
        source: 'coop_gift',
        text: desc,
        kind: 'good',
        expiresAt: new Date(at.getTime() + 6 * 3_600_000).toISOString(),
      });
    }
    return true;
  } catch {
    return true; // 永不失败
  }
}

function itemNativeFieldOf(category: string): 'qty' | 'count' | 'charges' {
  if (category === 'work_output') return 'count';
  if (category === 'specialty') return 'charges';
  return 'qty';
}

function cloneAndSplitOne<T extends Record<string, any>>(list: T[], idx: number, field: 'qty' | 'count' | 'charges'): T | null {
  const item = list[idx] as Record<string, any> | undefined;
  if (!item) return null;
  const qty = Math.max(0, Math.round(Number(item[field]) || 0));
  if (qty <= 0) return null;
  const clone = structuredClone(item) as Record<string, any>;
  clone[field] = 1;
  if (qty - 1 <= 0) list.splice(idx, 1);
  else item[field] = qty - 1;
  return clone as T;
}

function findOwnedItemSlot(state: LifeState, params: Record<string, unknown>): {
  category: 'cooked_dish' | 'pantry' | 'specialty' | 'work_output';
  list: any[];
  idx: number;
  item: any;
  field: 'qty' | 'count' | 'charges';
} | null {
  const q = String(params.itemId ?? params.dishName ?? params.item ?? '').trim().toLowerCase();
  if (!q) return null;
  const dishes = state.cookedDishes ?? [];
  for (let i = 0; i < dishes.length; i += 1) {
    const d = dishes[i]!;
    if (d.qty <= 0 || /^coop_dish_/.test(d.id)) continue;
    if (d.id.toLowerCase() === q || d.recipeId.toLowerCase() === q || d.name.toLowerCase() === q || d.name.toLowerCase().includes(q) || d.recipeId.toLowerCase().includes(q)) {
      return { category: 'cooked_dish', list: dishes, idx: i, item: d, field: 'qty' };
    }
  }
  const pantry = state.pantry ?? [];
  const infos = ['specialty', 'work_output'] as const;
  for (const [cat, list] of [['specialty', state.specialties ?? []], ['work_output', state.workOutputs ?? []]] as const) {
    const field = cat === 'specialty' ? 'charges' : 'count';
    for (let i = 0; i < list.length; i += 1) {
      const it: any = list[i]!;
      const qty = Math.max(0, Math.round(Number(it[field]) || 0));
      if (qty <= 0) continue;
      if (it.id && String(it.id).toLowerCase() === q) return { category: cat, list: list as any[], idx: i, item: it, field };
      if (it.name && String(it.name).toLowerCase() === q) return { category: cat, list: list as any[], idx: i, item: it, field };
      if (it.catalogId && String(it.catalogId).toLowerCase() === q) return { category: cat, list: list as any[], idx: i, item: it, field };
    }
  }
  for (let i = 0; i < pantry.length; i += 1) {
    const p = pantry[i]!;
    if (p.qty <= 0) continue;
    const id = (p.itemId ?? '').toLowerCase();
    if (p.id.toLowerCase() === q || id === q || p.name.toLowerCase() === q || p.name.toLowerCase().includes(q)) {
      return { category: 'pantry', list: pantry, idx: i, item: p, field: 'qty' };
    }
  }
  void infos;
  return null;
}

function isGiftableOwnedItem(state: LifeState, item: any, category: string): string | null {
  if (!item) return '找不到可赠送的物品。';
  if (item.nonResellable || item.lockedInCabinet || item.archived) return '该物品已绑定/锁定/归档，不可赠送。';
  if (category === 'cooked_dish') {
    const rid = String(item.recipeId ?? '');
    if (rid === 'fest_whole_fish_surplus' || item.id === 'fest_whole_fish_surplus') return '年年有余整鱼留余不可拆份赠送。';
    if (/^coop_dish_/.test(String(item.id ?? ''))) return '拼桌共享菜不可二次转赠。';
  }
  if (category === 'pantry' && item.lockedInCabinet) return '该物品已锁定。';
  if (category === 'specialty' && item.lockedInCabinet) return '该特产已锁定。';
  if ((state.stallRecords ?? []).some((r: any) => r && Number(r.stock) > 0 && (
    r.item === item.name
    || (Array.isArray(r.returnItems) && r.returnItems.some((ri: any) => ri && (ri.id === item.id || ri.name === item.name)))
  ))) return '该物品正挂在鱼市街摊位上，先下架再赠送。';
  return null;
}

function restoreEscrowAsset(state: LifeState, payload: any, opId: string): { ok: boolean; reason?: string; itemName?: string } {
  if (!payload || typeof payload !== 'object') return { ok: false, reason: '托管资产缺失' };
  const kind = String(payload.kind ?? payload.category ?? '');
  if (kind === 'money') {
    const cents = Math.max(0, Math.round(Number(payload.amountCents) || 0));
    const yuan = cents / 100;
    if (yuan > 0) creditWallet(state, yuan, 'own', { countAsEarned: false });
    return { ok: true, itemName: `现金 ¥${yuan}` };
  }
  const item = payload.item ?? payload.payload?.item;
  if (!item || typeof item !== 'object') return { ok: false, reason: '托管物品缺失' };
  const clone = structuredClone(item);
  if (kind === 'cooked_dish') {
    clone.qty = 1;
    state.cookedDishes ??= [];
    const sameQuality = (clone.quality ?? 'common') === 'common' ? clone.quality === undefined || clone.quality === 'common' : true;
    const hit = !clone.nonResellable && !/^coop_dish_/.test(String(clone.id ?? ''))
      ? state.cookedDishes.find((d) => (
          d.recipeId === clone.recipeId && d.name === clone.name
          && (d.quality ?? 'common') === (clone.quality ?? 'common')
          && (d.quality !== undefined) === (clone.quality !== undefined)
          && d.unitCost === clone.unitCost && !d.nonResellable && !/^coop_dish_/.test(d.id)
        ))
      : undefined;
    if (hit && sameQuality) hit.qty = Math.max(0, Math.round(Number(hit.qty) || 0)) + 1;
    else {
      if (state.cookedDishes.some((d) => d.id === clone.id)) clone.id = `refund_${opId}_${clone.id}`.slice(0, 80);
      state.cookedDishes.push(clone as CookedDishItem);
    }
    return { ok: true, itemName: String(clone.name ?? '成品菜') };
  }
  if (kind === 'pantry') {
    clone.qty = 1;
    state.pantry ??= [];
    // 保真合堆：无级与显式普通严格不混，同品质/来源/单价才合堆，绝不覆盖 acquiredAt。
    const hit = state.pantry.find((p) => (
      (p.itemId || p.name) === (clone.itemId || clone.name)
      && p.name === clone.name
      && (p.quality ?? undefined) === (clone.quality ?? undefined)
      && (p.quality === undefined) === (clone.quality === undefined)
      && p.origin === clone.origin
      && Math.round(Number(p.unitCost) || 0) === Math.round(Number(clone.unitCost) || 0)
      && Boolean(p.nonResellable) === Boolean(clone.nonResellable)
      && !p.fromSeller && !clone.fromSeller
    ));
    if (hit) hit.qty = Math.max(0, Math.round(Number(hit.qty) || 0)) + 1;
    else state.pantry.push(clone as PantryItem);
    return { ok: true, itemName: String(clone.name ?? '食材') };
  }
  if (kind === 'specialty') {
    clone.charges = 1;
    state.specialties ??= [];
    const hit = state.specialties.find((s: any) => (
      (s.catalogId ?? s.id) === (clone.catalogId ?? clone.id)
      && s.name === clone.name && s.city === clone.city
      && Boolean(s.nonResellable) === Boolean(clone.nonResellable)
      && (s.tripId ?? '') === (clone.tripId ?? '')
      && (s.giftedPhotoId ?? '') === (clone.giftedPhotoId ?? '')
    ));
    if (hit) hit.charges = Math.max(0, Math.round(Number(hit.charges) || 0)) + 1;
    else {
      if (state.specialties.some((s) => s.id === clone.id)) clone.id = `refund_${opId}_${clone.id}`.slice(0, 80);
      state.specialties.push(clone);
    }
    return { ok: true, itemName: String(clone.name ?? '特产') };
  }
  if (kind === 'work_output') {
    clone.count = 1;
    state.workOutputs ??= [];
    const hit = !clone.lockedInCabinet && !clone.archived
      ? state.workOutputs.find((w) => (
          w.jobId === clone.jobId && w.name === clone.name
          && (w.quality ?? 'common') === (clone.quality ?? 'common')
          && (w.qualityLabel ?? '') === (clone.qualityLabel ?? '')
          && Math.round(Number(w.value) || 0) === Math.round(Number(clone.value) || 0)
          && !w.lockedInCabinet && !w.archived
        ))
      : undefined;
    if (hit) hit.count = Math.max(0, Math.round(Number(hit.count) || 0)) + 1;
    else {
      if (state.workOutputs.some((w) => w.id === clone.id)) clone.id = `refund_${opId}_${clone.id}`.slice(0, 80);
      state.workOutputs.push(clone);
    }
    return { ok: true, itemName: String(clone.name ?? '作品') };
  }
  return { ok: false, reason: '未知托管资产类别' };
}

function decisionKey(ticket: CoopStageTicket, saveId: string, saveGen: number, phase: string): string {
  return [
    String(ticket.roomUuid ?? ''), String(Number(ticket.roomGeneration) || 0),
    String(ticket.opId ?? ''), saveId, String(saveGen), phase,
  ].join('|');
}

function decisionPhaseOf(stage: string): string {
  if (stage === 'out' || stage === 'cancel_out') return 'out';
  if (stage === 'in' || stage === 'cancel_in') return 'in';
  if (stage === 'refund') return 'refund';
  if (stage === 'reward') return 'reward';
  if (stage === 'escrow_release') return 'escrow_release';
  return stage;
}

function buildPreauthForSpendTicket(ticket: CoopStageTicket): any {
  const env = ticket.preauthEnvelope ?? {} as any;
  return {
    preauthKey: ticket.preauthKey ?? env.preauthKey,
    role: ticket.executor?.executorRole ?? env.role,
    preauthEnvelope: {
      preauthKey: ticket.preauthKey ?? env.preauthKey,
      role: ticket.executor?.executorRole ?? env.role,
      originHubUuid: env.originHubUuid ?? ticket.originHubUuid,
      roomUuid: env.roomUuid ?? ticket.roomUuid,
      roomGeneration: env.roomGeneration ?? ticket.roomGeneration,
      leaseId: env.leaseId ?? ticket.leaseId,
      initiatorDuoId: env.initiatorDuoId,
      initiatorSaveId: env.initiatorSaveId,
      initiatorSaveGen: env.initiatorSaveGen,
      targetDuoId: env.targetDuoId,
      targetSaveId: env.targetSaveId,
      targetSaveGen: env.targetSaveGen,
      actionType: env.actionType ?? ticket.actionType,
      paramsHash: env.paramsHash ?? ticket.paramsHash,
      trustedAmountCents: env.trustedAmountCents ?? ticket.trustedAmountCents ?? 0,
      originDateKey: env.originDateKey ?? ticket.serviceDate,
    },
    params: ticket.params ?? {},
    trustedSource: true,
  };
}

function findMatchingPreauth(state: LifeState, ticket: CoopStageTicket, role: CoopExecutorRole, saveId: string, saveGen: number): any | null {
  const s = ensureCoopCollections(state);
  const all = Object.values(s.duoCoopPreauths) as any[];
  const matches = all.filter((p) => {
    if (p.role !== role) return false;
    if (p.charged || p.status !== 'ACTIVE') return false;
    if (ticket.opId && p.opId && p.opId !== ticket.opId) return false;
    if (ticket.preauthKey && p.preauthKey !== ticket.preauthKey) return false;
    if (ticket.actionType && p.envelope?.actionType !== ticket.actionType) return false;
    if (ticket.paramsHash && p.envelope?.paramsHash !== ticket.paramsHash) return false;
    if (ticket.roomUuid && p.envelope?.roomUuid && p.envelope.roomUuid !== ticket.roomUuid) return false;
    if (ticket.leaseId && p.envelope?.leaseId && p.envelope.leaseId !== ticket.leaseId) return false;
    if (role === 'initiator' && p.envelope?.initiatorSaveId && p.envelope.initiatorSaveId !== saveId) return false;
    if (role === 'target' && p.envelope?.targetSaveId && p.envelope.targetSaveId !== saveId) return false;
    if (Number.isFinite(Number(p.envelope?.initiatorSaveGen)) && role === 'initiator' && Number(p.envelope.initiatorSaveGen) !== saveGen) return false;
    if (Number.isFinite(Number(p.envelope?.targetSaveGen)) && role === 'target' && Number(p.envelope.targetSaveGen) !== saveGen) return false;
    return true;
  });
  matches.sort((a, b) => Number(b.createdAtMs) - Number(a.createdAtMs));
  return matches[0] ?? null;
}

function ticketBaseReceipt(ticket: CoopStageTicket, ctx: LifeCoopContext, status: string, extra?: Record<string, unknown>): CoopReceiptRecord {
  const s = stateRef!;
  const seq = Math.max(0, Math.floor(Number(s.duoCoopStateSeq) || 0)) + 1;
  s.duoCoopStateSeq = seq;
  const ex = ticket.executor ?? {};
  return {
    receiptSeq: seq,
    ticketId: String(ticket.ticketId ?? ''),
    stage: String(ticket.stage ?? ''),
    ...(ticket.opId ? { opId: String(ticket.opId) } : {}),
    ...(ticket.originHubUuid ? { originHubUuid: String(ticket.originHubUuid) } : {}),
    ...(ticket.roomUuid ? { roomUuid: String(ticket.roomUuid) } : {}),
    ...(ticket.roomGeneration !== undefined ? { roomGeneration: Number(ticket.roomGeneration) } : {}),
    ...(ticket.leaseId ? { leaseId: String(ticket.leaseId) } : {}),
    ...(ticket.preauthKey ? { preauthKey: String(ticket.preauthKey) } : {}),
    ...(ticket.preauthId ? { preauthId: String(ticket.preauthId) } : {}),
    executorRole: (ex.executorRole === 'initiator' || ex.executorRole === 'target' ? ex.executorRole : (ticket.executor?.executorRole ?? 'initiator')) as CoopExecutorRole,
    executorDuoId: String(ex.executorDuoId ?? ''),
    executorSaveId: String(ex.executorSaveId ?? ctx.saveInstanceId ?? ''),
    executorSaveGen: Number.isFinite(Number(ex.executorSaveGen)) ? Number(ex.executorSaveGen) : Number(ctx.saveGeneration || 0),
    status,
    ...(ticket.serviceDate ? { serviceDate: String(ticket.serviceDate) } : {}),
    committedAtMs: ctx.now.getTime(),
    createdAtMs: ctx.now.getTime(),
    ...(extra ?? {}),
  };
}

let stateRef: LifeState | null = null;

function pushReceipt(state: LifeState, receipt: CoopReceiptRecord): CoopReceiptRecord {
  const s = ensureCoopCollections(state);
  receipt.acked = false;
  s.duoCoopOutbox.push(receipt);
  return receipt;
}

function makeRejectReceipt(state: LifeState, ticket: CoopStageTicket, ctx: LifeCoopContext, reason: string, extra?: Record<string, unknown>): CoopReceiptRecord {
  stateRef = state;
  const rec = ticketBaseReceipt(ticket, ctx, 'rejected', { reason, ...(extra ?? {}) });
  return rec;
}

/**
 * 处理单张执行/核对票（含单票草稿隔离：业务拒收丢弃副作用，仅提交永久 rejected 决策与回执）。
 * 调用方负责把 state 持久化/写 guard/写 receipts；本函数自身对 state 做就地变更。
 */
export function applyCoopTicket(
  state: LifeState,
  ticket: CoopStageTicket,
  ctx: LifeCoopContext,
): {
  ok: boolean;
  receipt: CoopReceiptRecord;
  outcome: 'committed' | 'rejected' | 'already' | 'cancelled_sealed' | 'reconcile_hold';
  businessRejected: boolean;
  reason?: string;
  code?: string;
} {
  const s = ensureCoopCollections(state);
  stateRef = state;
  const stage = String(ticket?.stage ?? '');
  const now = ctx.now;
  const nowMs = now.getTime();
  const id = coopSaveIdentity(state);
  const saveId = ctx.saveInstanceId ?? id.saveInstanceId;
  const saveGen = ctx.saveGeneration ?? id.saveGeneration;
  const ex = ticket.executor ?? {};
  const role = (ex.executorRole === 'target' ? 'target' : 'initiator') as CoopExecutorRole;
  const today = todayOf(ctx);

  // 保存点：单票草稿隔离
  const backup = stage !== 'preauth_spend' && stage !== 'preauth_release' && stage !== 'escrow_release'
    ? structuredClone(state)
    : null;

  // 1) preauth_spend / preauth_release 无 opId
  if (stage === 'preauth_spend') {
    if (ex.executorSaveGen !== undefined && Number(ex.executorSaveGen) !== Number(saveGen)) {
      const rec = makeRejectReceipt(state, ticket, ctx, '同 ID 异代禁止占用/回执（executorSaveGen 不匹配）。', { code: 'COOP_SAVE_GEN_MISMATCH' });
      return { ok: false, receipt: rec, outcome: 'rejected', businessRejected: true, reason: '同 ID 异代禁止占用/回执。', code: 'COOP_SAVE_GEN_MISMATCH' };
    }
    if (ex.executorSaveId !== undefined && String(ex.executorSaveId) !== String(saveId)) {
      const rec = makeRejectReceipt(state, ticket, ctx, '执行者存档实例与本地档不符。', { code: 'COOP_SAVE_GEN_MISMATCH' });
      return { ok: false, receipt: rec, outcome: 'rejected', businessRejected: true, reason: '执行者存档实例与本地档不符。', code: 'COOP_SAVE_GEN_MISMATCH' };
    }
    const preauthRaw = buildPreauthForSpendTicket(ticket);
    // 同票重投幂等：若已在 outbox 中存在同 ticketId+stage 回执，直接回放
    const prior = s.duoCoopOutbox.find((r: any) => r.ticketId === ticket.ticketId && r.stage === stage && r.acked !== true);
    if (prior) return { ok: true, receipt: prior, outcome: 'already', businessRejected: false };
    const res = requestCoopPreauth(state, preauthRaw, { ...ctx, trustedSource: true, saveInstanceId: saveId, saveGeneration: saveGen, dateKey: today });
    stateRef = state;
    const exSaveId = role === 'initiator' ? (ticket.preauthEnvelope?.initiatorSaveId ?? ex.executorSaveId ?? saveId) : (ticket.preauthEnvelope?.targetSaveId ?? ex.executorSaveId ?? saveId);
    const exSaveGen = role === 'initiator' ? (ticket.preauthEnvelope?.initiatorSaveGen ?? ex.executorSaveGen ?? saveGen) : (ticket.preauthEnvelope?.targetSaveGen ?? ex.executorSaveGen ?? saveGen);
    const receipt = ticketBaseReceipt({
      ...ticket,
      executor: { executorRole: role, executorDuoId: String(ex.executorDuoId ?? ''), executorSaveId: String(exSaveId), executorSaveGen: Number(exSaveGen) },
    }, ctx, res.ok ? 'committed' : 'rejected', {
      ...(res.ok ? { preauthId: res.preauthId, preauthKey: res.preauthKey } : { reason: res.reason, code: res.code }),
    });
    pushReceipt(state, receipt);
    return { ok: res.ok, receipt, outcome: res.ok ? 'committed' : 'rejected', businessRejected: !res.ok, reason: res.reason, code: res.code };
  }
  if (stage === 'preauth_release') {
    if (ex.executorSaveGen !== undefined && Number(ex.executorSaveGen) !== Number(saveGen)) {
      const rec = makeRejectReceipt(state, ticket, ctx, '同 ID 异代禁止释放/回执（executorSaveGen 不匹配）。', { code: 'COOP_SAVE_GEN_MISMATCH' });
      return { ok: false, receipt: rec, outcome: 'rejected', businessRejected: true, reason: '同 ID 异代禁止释放/回执。', code: 'COOP_SAVE_GEN_MISMATCH' };
    }
    if (ex.executorSaveId !== undefined && String(ex.executorSaveId) !== String(saveId)) {
      const rec = makeRejectReceipt(state, ticket, ctx, '执行者存档实例与本地档不符。', { code: 'COOP_SAVE_GEN_MISMATCH' });
      return { ok: false, receipt: rec, outcome: 'rejected', businessRejected: true, reason: '执行者存档实例与本地档不符。', code: 'COOP_SAVE_GEN_MISMATCH' };
    }
    const prior = s.duoCoopOutbox.find((r: any) => r.ticketId === ticket.ticketId && r.stage === stage && r.acked !== true);
    // 释放先到必须先落墓碑，即使已有回执也要确保墓碑存在。
    const res = releaseCoopPreauth(state, {
      preauthKey: ticket.preauthKey ?? ticket.preauthEnvelope?.preauthKey,
      role: ticket.executor?.executorRole ?? ticket.preauthEnvelope?.role,
      opId: ticket.opId,
      preauthEnvelope: ticket.preauthEnvelope,
      noRefundAssets: ticket.noRefundAssets === true,
    }, { ...ctx, saveInstanceId: saveId, saveGeneration: saveGen, dateKey: today });
    if (prior && res.ok) return { ok: true, receipt: prior, outcome: 'already', businessRejected: false };
    stateRef = state;
    const rec = ticketBaseReceipt(ticket, ctx, res.ok ? 'committed' : 'rejected', res.ok
      ? { ...(res.preauthId ? { preauthId: res.preauthId } : {}), noRefundAssets: true }
      : { reason: res.reason, code: res.code });
    pushReceipt(state, rec);
    return { ok: res.ok, receipt: rec, outcome: res.ok ? 'committed' : 'rejected', businessRejected: !res.ok, reason: res.reason, code: res.code };
  }

  // 2) 其余阶段必须带 opId
  const opId = String(ticket.opId ?? '').trim();
  if (!opId) {
    const rec = makeRejectReceipt(state, ticket, ctx, '缺少 opId。', { code: 'COOP_MISSING_OP_ID' });
    pushReceipt(state, rec);
    return { ok: false, receipt: rec, outcome: 'rejected', businessRejected: true, reason: '缺少 opId。', code: 'COOP_MISSING_OP_ID' };
  }
  // 同 ID 异代硬拒（先校验执行者档代）
  if (ex.executorSaveGen !== undefined && Number(ex.executorSaveGen) !== Number(saveGen)) {
    const rec = makeRejectReceipt(state, ticket, ctx, '同 ID 异代禁止代封/领款/回执（executorSaveGen 不匹配）。', { code: 'COOP_SAVE_GEN_MISMATCH' });
    // 不登记永久决策，避免污染原单
    return { ok: false, receipt: rec, outcome: 'rejected', businessRejected: true, reason: '同 ID 异代禁止代封/领款/回执。', code: 'COOP_SAVE_GEN_MISMATCH' };
  }
  if (ex.executorSaveId !== undefined && String(ex.executorSaveId) !== String(saveId)) {
    const rec = makeRejectReceipt(state, ticket, ctx, '执行者存档实例与本地档不符。', { code: 'COOP_SAVE_GEN_MISMATCH' });
    return { ok: false, receipt: rec, outcome: 'rejected', businessRejected: true, reason: '执行者存档实例与本地档不符。', code: 'COOP_SAVE_GEN_MISMATCH' };
  }

  // 3) 阶段与角色硬校验
  const expectedRole: CoopExecutorRole = (stage === 'in' || stage === 'cancel_in' || stage === 'escrow_release' ? 'target' : 'initiator');
  const roleActually = stage === 'escrow_release' ? 'initiator' : expectedRole;
  if (ex.executorRole && ex.executorRole !== roleActually) {
    const rec = makeRejectReceipt(state, ticket, ctx, `票阶段 ${stage} 执行角色应为 ${roleActually}，实际 ${ex.executorRole}。`, { code: 'COOP_ROLE_MISMATCH' });
    pushReceipt(state, rec);
    return { ok: false, receipt: rec, outcome: 'rejected', businessRejected: true, reason: '角色不匹配', code: 'COOP_ROLE_MISMATCH' };
  }

  // 4) 既有回执/决策回放（先于跨日拒绝，既有结果优先回放）
  const phase = decisionPhaseOf(stage);
  const dkey = decisionKey(ticket, saveId, saveGen, phase);
  const decision = s.duoCoopDecisions[dkey];
  const priorReceipt = s.duoCoopOutbox.find((r: any) => (
    r.ticketId === ticket.ticketId
    && r.stage === stage
    && r.opId === opId
    && r.executorSaveId === String(ex.executorSaveId ?? saveId)
    && r.executorSaveGen === Number(ex.executorSaveGen ?? saveGen)
    && r.acked !== true
  ));
  // 终态重放/同票重投
  if (priorReceipt && (stage === 'cancel_out' || stage === 'cancel_in' || stage === 'refund' || stage === 'reward' || stage === 'out' || stage === 'in' || stage === 'escrow_release')) {
    // 如果同一阶段之前已产出回执，回放（不再次执行业务）
    return { ok: true, receipt: priorReceipt, outcome: 'already', businessRejected: false };
  }
  if (stage === 'escrow_release') {
    if (ticket.actionType && (COOP_HELP_ACTIONS as readonly string[]).includes(String(ticket.actionType))) {
      const rec = makeRejectReceipt(state, ticket, ctx, '互助类协作单绝不发 escrow_release。', { code: 'COOP_ESCROW_RELEASE_INVALID' });
      pushReceipt(state, rec);
      return { ok: false, receipt: rec, outcome: 'rejected', businessRejected: true, reason: '互助类协作单绝不发 escrow_release。', code: 'COOP_ESCROW_RELEASE_INVALID' };
    }
    delete s.duoCoopEscrow[opId];
    const rec = ticketBaseReceipt(ticket, ctx, 'committed', { escrowDigest: ticket.escrowDigest ?? null });
    s.duoCoopDecisions[dkey] = { status: 'committed', atMs: nowMs, opId, meta: {} };
    pushReceipt(state, rec);
    return { ok: true, receipt: rec, outcome: 'committed', businessRejected: false };
  }
  if (decision) {
    if ((stage === 'cancel_out' || stage === 'cancel_in') && decision.status === 'committed') {
      stateRef = state;
      const st = stage === 'cancel_out' ? 'already_committed' : 'already_applied';
      const rec = ticketBaseReceipt(ticket, ctx, st, {
        ...(decision.meta?.escrowPayload !== undefined ? { escrowPayload: decision.meta.escrowPayload } : {}),
        ...(decision.meta?.escrowDigest !== undefined ? { escrowDigest: decision.meta.escrowDigest } : {}),
        ...(decision.meta?.targetProof !== undefined ? { targetProof: decision.meta.targetProof } : {}),
        ...(decision.meta?.workDoneCount !== undefined ? { workDoneCount: decision.meta.workDoneCount } : {}),
      });
      pushReceipt(state, rec);
      return { ok: true, receipt: rec, outcome: 'already', businessRejected: false };
    }
    if (stage === 'out' || stage === 'in') {
      stateRef = state;
      if (decision.status === 'committed') {
        const st = stage === 'in' ? 'already_applied' : 'already_committed';
        const rec = ticketBaseReceipt(ticket, ctx, st, {
          ...(decision.meta?.escrowPayload !== undefined ? { escrowPayload: decision.meta.escrowPayload } : {}),
          ...(decision.meta?.escrowDigest !== undefined ? { escrowDigest: decision.meta.escrowDigest } : {}),
          ...(decision.meta?.targetProof !== undefined ? { targetProof: decision.meta.targetProof } : {}),
          ...(decision.meta?.workDoneCount !== undefined ? { workDoneCount: decision.meta.workDoneCount } : {}),
        });
        pushReceipt(state, rec);
        return { ok: true, receipt: rec, outcome: 'already', businessRejected: false };
      }
      if (decision.status === 'rejected') {
        const rec = ticketBaseReceipt(ticket, ctx, 'rejected', { reason: decision.reason ?? '此前已业务拒收（永久）', code: decision.code });
        pushReceipt(state, rec);
        return { ok: false, receipt: rec, outcome: 'rejected', businessRejected: false, reason: decision.reason };
      }
      if (decision.status === 'cancelled_sealed') {
        const rec = ticketBaseReceipt(ticket, ctx, 'rejected', { reason: '此前已持久封票 cancelled_sealed', code: 'COOP_CANCELLED_SEALED' });
        pushReceipt(state, rec);
        return { ok: false, receipt: rec, outcome: 'cancelled_sealed', businessRejected: false, reason: '此前已持久封票 cancelled_sealed' };
      }
    }
    if (stage === 'refund' && decision.status === 'committed') {
      stateRef = state;
      const rec = ticketBaseReceipt(ticket, ctx, 'already_applied', {});
      pushReceipt(state, rec);
      return { ok: true, receipt: rec, outcome: 'already', businessRejected: false };
    }
    if (stage === 'reward' && decision.status === 'committed') {
      stateRef = state;
      const rec = ticketBaseReceipt(ticket, ctx, decision.meta?.rewardCapped ? 'already_capped' : 'already_applied', {});
      pushReceipt(state, rec);
      return { ok: true, receipt: rec, outcome: 'already', businessRejected: false };
    }
  }

  // 5) cancel_out / cancel_in：竞争同一逻辑决策格
  if (stage === 'cancel_out' || stage === 'cancel_in') {
    const cur = s.duoCoopDecisions[dkey];
    if (cur && cur.status === 'committed') {
      stateRef = state;
      const st = stage === 'cancel_out' ? 'already_committed' : 'already_applied';
      const rec = ticketBaseReceipt(ticket, ctx, st, {
        ...(cur.meta?.escrowPayload !== undefined ? { escrowPayload: cur.meta.escrowPayload } : {}),
        ...(cur.meta?.escrowDigest !== undefined ? { escrowDigest: cur.meta.escrowDigest } : {}),
        ...(cur.meta?.targetProof !== undefined ? { targetProof: cur.meta.targetProof } : {}),
        ...(cur.meta?.workDoneCount !== undefined ? { workDoneCount: cur.meta.workDoneCount } : {}),
      });
      pushReceipt(state, rec);
      return { ok: true, receipt: rec, outcome: 'already', businessRejected: false };
    }
    if (!cur) {
      s.duoCoopDecisions[dkey] = {
        status: 'cancelled_sealed',
        atMs: nowMs,
        opId,
        reason: `${stage}_sealed`,
        meta: {},
      };
    }
    stateRef = state;
    const sealed = s.duoCoopDecisions[dkey];
    const st = sealed.status === 'rejected' ? 'rejected' : 'cancelled_sealed';
    const rec = ticketBaseReceipt(ticket, ctx, st, { reason: sealed.reason ?? `${stage}_sealed` });
    pushReceipt(state, rec);
    return { ok: st !== 'rejected', receipt: rec, outcome: 'cancelled_sealed', businessRejected: false, reason: sealed.reason };
  }

  // 6) 跨日首次执行拒绝（已执行结果优先回放已在上面处理）
  if ((stage === 'out' || stage === 'in') && ticket.serviceDate && ticket.serviceDate !== today) {
    const reason = `服务日 ${ticket.serviceDate} 与当前日 ${today} 不一致，拒绝跨日首次执行（SERVICE_DATE_EXPIRED）。`;
    s.duoCoopDecisions[dkey] = { status: 'rejected', atMs: nowMs, opId, reason, code: 'SERVICE_DATE_EXPIRED', meta: {} };
    stateRef = state;
    const rec = ticketBaseReceipt(ticket, ctx, 'rejected', { reason, code: 'SERVICE_DATE_EXPIRED' });
    pushReceipt(state, rec);
    return { ok: false, receipt: rec, outcome: 'rejected', businessRejected: true, reason, code: 'SERVICE_DATE_EXPIRED' };
  }

  // 7) 执行具体阶段
  if ((stage === 'out' || stage === 'in') && state.sharedLease) {
    if (state.sharedLease.status !== 'ACTIVE') {
      const reason = `当前合租租约状态为 ${state.sharedLease.status}（有效态必须为大写 ACTIVE），拒绝首次执行。`;
      if (backup) restoreStateInPlace(state, backup);
      stateRef = state;
      const ss = ensureCoopCollections(state);
      ss.duoCoopDecisions[dkey] = { status: 'rejected', atMs: nowMs, opId, reason, code: 'COOP_NO_ACTIVE_LEASE', meta: {} };
      const rec = ticketBaseReceipt(ticket, ctx, 'rejected', { reason, code: 'COOP_NO_ACTIVE_LEASE' });
      pushReceipt(state, rec);
      return { ok: false, receipt: rec, outcome: 'rejected', businessRejected: true, reason, code: 'COOP_NO_ACTIVE_LEASE' };
    }
    if (state.sharedLease.leaseId && ticket.leaseId && state.sharedLease.leaseId !== ticket.leaseId) {
      const reason = `票租约 ${ticket.leaseId} 与当前 ACTIVE 租约 ${state.sharedLease.leaseId} 不一致，拒绝执行。`;
      if (backup) restoreStateInPlace(state, backup);
      stateRef = state;
      const ss = ensureCoopCollections(state);
      ss.duoCoopDecisions[dkey] = { status: 'rejected', atMs: nowMs, opId, reason, code: 'COOP_LEASE_MISMATCH', meta: {} };
      const rec = ticketBaseReceipt(ticket, ctx, 'rejected', { reason, code: 'COOP_LEASE_MISMATCH' });
      pushReceipt(state, rec);
      return { ok: false, receipt: rec, outcome: 'rejected', businessRejected: true, reason, code: 'COOP_LEASE_MISMATCH' };
    }
  }
  let businessResult: { ok: boolean; reason?: string; code?: string; meta?: Record<string, unknown>; workDoneCount?: number; status?: string; rollback?: boolean } = { ok: true };
  const params = (ticket.params ?? {}) as Record<string, any>;
  try {
    if (stage === 'out') {
      const actionType = String(ticket.actionType ?? '') as CoopActionType;
      const matchedPreauth = findMatchingPreauth(state, ticket, 'initiator', saveId, saveGen);
      if (false) {
        // 旧内联租约校验已由上方统一守卫替代
      } else if (actionType === 'share_meal') {
        const dishName = String(params.dishName ?? '').trim().toLowerCase();
        const itemId = String(params.itemId ?? '').trim().toLowerCase();
        if (!dishName && !itemId) {
          businessResult = { ok: false, reason: '拼桌缺少成品菜名。', code: 'COOP_INVALID_PARAMS', rollback: true };
        } else {
          const dishes = state.cookedDishes ?? [];
          let idx = -1;
          for (let i = 0; i < dishes.length; i += 1) {
            const d = dishes[i]!;
            if (d.qty <= 0) continue;
            if (d.id.toLowerCase() === itemId || d.recipeId.toLowerCase() === itemId || d.recipeId.toLowerCase() === dishName
              || d.name.toLowerCase() === dishName || d.name.toLowerCase() === itemId
              || (dishName && d.name.toLowerCase().includes(dishName)) || (itemId && d.name.toLowerCase().includes(itemId))) {
              idx = i; break;
            }
          }
          const picked = idx >= 0 ? dishes[idx]! : null;
          if (!picked) businessResult = { ok: false, reason: '成品菜格里找不到要分享的这道菜。', code: 'COOP_DISH_NOT_FOUND', rollback: true };
          else if (picked.recipeId === 'fest_whole_fish_surplus' || /^coop_dish_/.test(picked.id)) {
            businessResult = { ok: false, reason: '整鱼留余/拼桌菜不可拆份分享。', code: 'COOP_DISH_NOT_SHAREABLE', rollback: true };
          } else {
            const clone = cloneAndSplitOne(dishes as any[], idx, 'qty');
            if (!clone || /coop_dish_/.test(String(clone.recipeId))) {
              businessResult = { ok: false, reason: '成品菜拆份失败。', code: 'COOP_DISH_SPLIT_FAILED', rollback: true };
            } else {
              const escrowPayload = { kind: 'cooked_dish', item: clone };
              const digest = coopEscrowDigest(escrowPayload);
              s.duoCoopEscrow[opId] = {
                opId, category: 'cooked_dish', nativeField: 'qty', id: String(clone.id ?? ''),
                item: structuredClone(clone), escrowPayload, escrowDigest: digest,
                reservedAtMs: nowMs, sourceSaveId: saveId, sourceSaveGen: saveGen,
              };
              if (matchedPreauth) { matchedPreauth.opId = opId; matchedPreauth.charged = true; matchedPreauth.updatedAtMs = nowMs; }
              businessResult = { ok: true, meta: { escrowPayload, escrowDigest: digest } };
            }
          }
        }
      } else if (actionType === 'care_sick') {
        const careKind = String(params.careKind ?? '').trim();
        if (careKind === 'medicine') {
          const amountYuan = COOP_MEDICINE_PRICE_CENTS / 100; // 强制固定 28 元，绝不信自报金额
          let guardCommit: ((st: LifeState) => void) | undefined;
          if (matchedPreauth?.reservationId) {
            const consumed = consumeCuriosityReservationCents(state as any, matchedPreauth.reservationId, COOP_MEDICINE_PRICE_CENTS, nowMs);
            if (consumed <= 0 && ctx.idleWindow) {
              // 预占可能已释放/已消费，按当前护栏再核一次
              if (ctx.guardSpend) {
                const g = ctx.guardSpend(amountYuan, 'care_sick_out');
                if (!g.ok) businessResult = { ok: false, reason: g.reason, code: 'CURIOSITY_GUARD_BLOCKED', rollback: true };
                else guardCommit = g.idle ? g.commit : undefined;
              }
            }
          } else if (ctx.idleWindow) {
            if (!ctx.guardSpend) businessResult = { ok: false, reason: '无法证明可信来源，拒绝自主付费。', code: 'COOP_UNTRUSTED_SOURCE', rollback: true };
            else {
              const g = ctx.guardSpend(amountYuan, 'care_sick_out');
              if (!g.ok) businessResult = { ok: false, reason: g.reason, code: 'CURIOSITY_GUARD_BLOCKED', rollback: true };
              else guardCommit = g.idle ? g.commit : undefined;
            }
          }
          if (businessResult.ok) {
            if (Math.max(0, Number(state.money.ownCash ?? 0)) + 1e-9 < amountYuan) {
              businessResult = { ok: false, reason: '自有资金不足 28 元药费（严禁动用零花钱）。', code: 'COOP_INSUFFICIENT_OWN_CASH', rollback: true };
            } else {
              const deb = debitWallet(state, { amount: amountYuan, scope: 'own_only', countAsSpent: true });
              if (!deb.ok) businessResult = { ok: false, reason: '自有资金不足 28 元药费。', code: 'COOP_INSUFFICIENT_OWN_CASH', rollback: true };
              else {
                if (guardCommit) guardCommit(state);
                const escrowPayload = { kind: 'money', amountCents: COOP_MEDICINE_PRICE_CENTS, purpose: 'medicine' };
                const digest = coopEscrowDigest(escrowPayload);
                s.duoCoopEscrow[opId] = {
                  opId, category: 'money', nativeField: 'amountCents', amountCents: COOP_MEDICINE_PRICE_CENTS,
                  escrowPayload, escrowDigest: digest, reservedAtMs: nowMs, sourceSaveId: saveId, sourceSaveGen: saveGen,
                  preauthKey: matchedPreauth?.preauthKey,
                };
                if (matchedPreauth) { matchedPreauth.opId = opId; matchedPreauth.charged = true; matchedPreauth.updatedAtMs = nowMs; }
                businessResult = { ok: true, meta: { escrowPayload, escrowDigest: digest } };
              }
            }
          }
        } else if (careKind === 'soup') {
          const dishName = String(params.dishName ?? '').trim().toLowerCase();
          const itemId = String(params.itemId ?? '').trim().toLowerCase();
          if (!dishName && !itemId) businessResult = { ok: false, reason: '端热汤需要指定成品菜。', code: 'COOP_INVALID_PARAMS', rollback: true };
          else {
            const dishes = state.cookedDishes ?? [];
            let idx = -1;
            for (let i = 0; i < dishes.length; i += 1) {
              const d = dishes[i]!;
              if (d.qty <= 0 || !COOP_WARM_SOUP_RECIPE_IDS.has(d.recipeId)) continue;
              if (d.id.toLowerCase() === itemId || d.recipeId.toLowerCase() === itemId || d.recipeId.toLowerCase() === dishName
                || d.name.toLowerCase() === dishName || d.name.toLowerCase() === itemId || (dishName && d.name.toLowerCase().includes(dishName))) {
                idx = i; break;
              }
            }
            if (idx < 0) businessResult = { ok: false, reason: '没有符合热汤白名单的成品菜可端去照料。', code: 'COOP_SOUP_NOT_FOUND', rollback: true };
            else {
              const clone = cloneAndSplitOne(dishes as any[], idx, 'qty');
              if (!clone) businessResult = { ok: false, reason: '热汤拆份失败。', code: 'COOP_DISH_SPLIT_FAILED', rollback: true };
              else {
                const escrowPayload = { kind: 'cooked_dish', purpose: 'warm_soup', item: clone };
                const digest = coopEscrowDigest(escrowPayload);
                s.duoCoopEscrow[opId] = {
                  opId, category: 'cooked_dish', nativeField: 'qty', id: String(clone.id ?? ''),
                  item: structuredClone(clone), escrowPayload, escrowDigest: digest,
                  reservedAtMs: nowMs, sourceSaveId: saveId, sourceSaveGen: saveGen,
                };
                if (matchedPreauth) { matchedPreauth.opId = opId; matchedPreauth.charged = true; matchedPreauth.updatedAtMs = nowMs; }
                businessResult = { ok: true, meta: { escrowPayload, escrowDigest: digest } };
              }
            }
          }
        } else {
          businessResult = { ok: false, reason: 'careKind 必须为 medicine 或 soup。', code: 'COOP_INVALID_PARAMS', rollback: true };
        }
      } else if (actionType === 'gift_roommate') {
        const giftKind = String(params.giftKind ?? '').trim();
        if (giftKind === 'cash') {
          const rawAmt = Number(params.amount);
          if (!Number.isInteger(rawAmt) || rawAmt < 1 || rawAmt > 100) {
            businessResult = { ok: false, reason: '礼金必须为正整数 1..100 元。', code: 'COOP_INVALID_GIFT_AMOUNT', rollback: true };
          } else {
            let guardCommit: ((st: LifeState) => void) | undefined;
            if (matchedPreauth?.reservationId) {
              const consumed = consumeCuriosityReservationCents(state as any, matchedPreauth.reservationId, rawAmt * 100, nowMs);
              if (consumed <= 0 && ctx.idleWindow && ctx.guardSpend) {
                const g = ctx.guardSpend(rawAmt, 'gift_roommate_out');
                if (!g.ok) businessResult = { ok: false, reason: g.reason, code: 'CURIOSITY_GUARD_BLOCKED', rollback: true };
                else guardCommit = g.idle ? g.commit : undefined;
              }
            } else if (ctx.idleWindow) {
              if (!ctx.guardSpend) businessResult = { ok: false, reason: '无法证明可信来源，拒绝自主付费。', code: 'COOP_UNTRUSTED_SOURCE', rollback: true };
              else {
                const g = ctx.guardSpend(rawAmt, 'gift_roommate_out');
                if (!g.ok) businessResult = { ok: false, reason: g.reason, code: 'CURIOSITY_GUARD_BLOCKED', rollback: true };
                else guardCommit = g.idle ? g.commit : undefined;
              }
            }
            if (businessResult.ok) {
              const deb = debitWallet(state, { amount: rawAmt, scope: 'own_only', countAsSpent: true });
              if (!deb.ok) businessResult = { ok: false, reason: '自有资金不足，赠礼未扣款。', code: 'COOP_INSUFFICIENT_OWN_CASH', rollback: true };
              else {
                if (guardCommit) guardCommit(state);
                const escrowPayload = { kind: 'money', amountCents: rawAmt * 100, purpose: 'gift_cash' };
                const digest = coopEscrowDigest(escrowPayload);
                s.duoCoopEscrow[opId] = {
                  opId, category: 'money', nativeField: 'amountCents', amountCents: rawAmt * 100,
                  escrowPayload, escrowDigest: digest, reservedAtMs: nowMs, sourceSaveId: saveId, sourceSaveGen: saveGen,
                  preauthKey: matchedPreauth?.preauthKey,
                };
                if (matchedPreauth) { matchedPreauth.opId = opId; matchedPreauth.charged = true; matchedPreauth.updatedAtMs = nowMs; }
                businessResult = { ok: true, meta: { escrowPayload, escrowDigest: digest } };
              }
            }
          }
        } else if (giftKind === 'item') {
          const slot = findOwnedItemSlot(state, params);
          const block = slot ? isGiftableOwnedItem(state, slot.item, slot.category) : '找不到可赠送的物品。';
          if (!slot || block) businessResult = { ok: false, reason: block || '找不到可赠送的物品。', code: 'COOP_GIFT_ITEM_INVALID', rollback: true };
          else {
            const clone = cloneAndSplitOne(slot.list, slot.idx, slot.field);
            if (!clone) businessResult = { ok: false, reason: '物品拆份失败。', code: 'COOP_GIFT_SPLIT_FAILED', rollback: true };
            else {
              const escrowPayload: Record<string, unknown> = { kind: slot.category, item: clone };
              const digest = coopEscrowDigest(escrowPayload);
              s.duoCoopEscrow[opId] = {
                opId, category: slot.category, nativeField: slot.field, id: String(clone.id ?? ''),
                item: structuredClone(clone), escrowPayload, escrowDigest: digest,
                reservedAtMs: nowMs, sourceSaveId: saveId, sourceSaveGen: saveGen,
                preauthKey: matchedPreauth?.preauthKey,
              };
              if (matchedPreauth) { matchedPreauth.opId = opId; matchedPreauth.charged = true; matchedPreauth.updatedAtMs = nowMs; }
              businessResult = { ok: true, meta: { escrowPayload, escrowDigest: digest } };
            }
          }
        } else {
          businessResult = { ok: false, reason: 'giftKind 必须为 cash 或 item。', code: 'COOP_INVALID_PARAMS', rollback: true };
        }
      } else {
        businessResult = { ok: false, reason: `out 不支持动作 ${actionType}。`, code: 'COOP_UNSUPPORTED_ACTION', rollback: true };
      }
    } else if (stage === 'in') {
      const actionType = String(ticket.actionType ?? '') as CoopActionType;
      if (actionType === 'share_meal') {
        const srcPayload = ticket.escrowPayload && typeof ticket.escrowPayload === 'object'
          ? (ticket.escrowPayload as any)
          : null;
        const dishItem = srcPayload?.item ?? srcPayload?.payload?.item ?? null;
        if (srcPayload && srcPayload.kind && srcPayload.kind !== 'cooked_dish') {
          businessResult = { ok: false, reason: '拼桌入账托管类型不是成品菜。', code: 'COOP_ESCROW_KIND_MISMATCH', rollback: true };
        } else if (ctx.atHome !== true) {
          businessResult = { ok: false, reason: '目标当前不在严格居家（atHome !== true），拒绝拼桌进食。', code: 'COOP_NOT_AT_HOME', rollback: true };
        } else if (isAsleep(state, now) || isBusy(state, now)) {
          businessResult = { ok: false, reason: '目标正在忙碌或睡眠中，暂不能拼桌。', code: 'COOP_TARGET_BUSY', rollback: true };
        } else if (Math.max(0, Number(state.vitals.food) || 0) >= 98) {
          businessResult = { ok: false, reason: '目标饱腹已满，吃不下拼桌菜。', code: 'COOP_TARGET_FULL', rollback: true };
        } else if (params.city && ctx.cityName && String(params.city).replace(/市$/, '') !== String(ctx.cityName).replace(/市$/, '')) {
          businessResult = { ok: false, reason: '拼桌双方不在同一城市。', code: 'COOP_CITY_MISMATCH', rollback: true };
        } else if (!params.city && state.sharedLease?.townName && ctx.cityName
          && String(state.sharedLease.townName).replace(/市$/, '') !== String(ctx.cityName).replace(/市$/, '')) {
          businessResult = { ok: false, reason: '拼桌双方不在同一城市。', code: 'COOP_CITY_MISMATCH', rollback: true };
        } else if (!dishItem || typeof dishItem !== 'object') {
          businessResult = { ok: false, reason: '拼桌托管成品菜缺失。', code: 'COOP_ESCROW_MISSING', rollback: true };
        } else {
          const coopDishId = `coop_dish_${opId}`;
          const dish: any = structuredClone(dishItem);
          dish.id = coopDishId;
          dish.qty = 1;
          dish.owner = dish.owner ?? undefined;
          state.cookedDishes = state.cookedDishes ?? [];
          state.cookedDishes = state.cookedDishes.filter((d) => d.id !== coopDishId);
          state.cookedDishes.push(dish as CookedDishItem);
          const ate = applyEatCookedDish(state, String(dish.name ?? ''), now, {
            exactDishId: coopDishId,
            atHome: true,
            noAutoFinish: true,
            dateKey: today,
          });
          if (!ate.ok) {
            businessResult = { ok: false, reason: ate.reason ?? '拼桌进食失败。', code: 'COOP_MEAL_FAILED', rollback: true };
          } else {
            // 每日拼桌社交上限 2 次（第 3 餐照常吃但不加社交）
            const todaySocial = (s.duoCoopSocialMeals ?? []).filter((x: any) => x.dateKey === today);
            let socialAdded = 0;
            if (todaySocial.length < 2) {
              state.vitals.social = Math.min(100, Math.max(0, Number(state.vitals.social) || 0) + 4);
              socialAdded = 4;
              s.duoCoopSocialMeals.push({ dateKey: today, opId, atMs: nowMs });
            }
            const matchedTarget = findMatchingPreauth(state, ticket, 'target', saveId, saveGen);
            if (matchedTarget) { matchedTarget.opId = opId; matchedTarget.charged = true; matchedTarget.updatedAtMs = nowMs; }
            businessResult = {
              ok: true,
              meta: {
                escrowDigest: ticket.escrowDigest ?? null,
                escrowPayload: ticket.escrowPayload ?? null,
                targetProof: { kind: 'coop_meal_started', dishId: coopDishId, dishName: dish.name, minutes: ate.minutes ?? 20, socialAdded },
              },
            };
          }
        }
      } else if (actionType === 'care_sick') {
        const expectedEpisode = String(params.expectedSickEpisodeId ?? params.sickEpisodeId ?? '').trim();
        const curEpisode = sickEpisodeIdOf(state, now);
        if (!curEpisode) {
          businessResult = { ok: false, reason: '目标当前没有活跃的生病病次，照料失效拒收。', code: 'COOP_NOT_SICK', rollback: true };
        } else if (expectedEpisode && expectedEpisode !== curEpisode) {
          businessResult = { ok: false, reason: `病次不匹配（期望 ${expectedEpisode}，当前 ${curEpisode}），换病/痊愈后拒收。`, code: 'COOP_SICK_EPISODE_MISMATCH', rollback: true };
        } else {
          const localToday = localDateKey(now);
          const sc = state.sickCare;
          if (sc?.dayKey === localToday && sc.count >= 1) {
            businessResult = { ok: false, reason: '今日照料次数已用尽（含与真人共用的每日 1 次上限）。', code: 'COOP_DAILY_LIMIT', rollback: true };
          } else {
            const isMedicine = srcPayloadIsMedicine(ticket);
            const cutHours = isMedicine ? 18 : 12;
            const cutMs = cutHours * 3_600_000;
            const remaining: any[] = [];
            for (const c of state.conditions ?? []) {
              if (!SICK_REST_IDS.has(c.id)) { remaining.push(c); continue; }
              const nextUntil = Date.parse(c.until) - cutMs;
              if (nextUntil > nowMs) remaining.push({ ...c, until: new Date(nextUntil).toISOString() });
            }
            state.conditions = remaining;
            const still = remaining.filter((c: any) => SICK_REST_IDS.has(c.id) && Date.parse(c.until) > nowMs);
            const recoveredNow = still.length === 0;
            const historyItem = {
              id: `coop-care-${opId}`,
              at: now.toISOString(),
              kind: (isMedicine ? 'medicine' : 'soup') as 'medicine' | 'soup',
              label: isMedicine ? '室友买药照料' : '室友端来热汤',
              hoursCut: cutHours,
              recovered: recoveredNow,
            };
            state.sickCare = {
              dayKey: localToday,
              count: (state.sickCare?.dayKey === localToday ? state.sickCare.count : 0) + 1,
              history: [...(state.sickCare?.history ?? []), historyItem].slice(-20),
            };
            const matchedTarget = findMatchingPreauth(state, ticket, 'target', saveId, saveGen);
            if (matchedTarget) { matchedTarget.opId = opId; matchedTarget.charged = true; matchedTarget.updatedAtMs = nowMs; }
            businessResult = {
              ok: true,
              meta: {
                escrowDigest: ticket.escrowDigest ?? null,
                targetProof: { kind: isMedicine ? 'medicine' : 'soup', episodeId: curEpisode, hoursCut: cutHours, recoveredNow },
              },
            };
          }
        }
      } else if (actionType === 'gift_roommate') {
        const srcPayload = ticket.escrowPayload && typeof ticket.escrowPayload === 'object' ? ticket.escrowPayload as any : null;
        const kind = String(srcPayload?.kind ?? params.giftKind ?? '');
        if (!srcPayload) {
          businessResult = { ok: false, reason: '同居互赠托管资产缺失。', code: 'COOP_ESCROW_MISSING', rollback: true };
        } else if (kind === 'money') {
          const cents = Math.max(0, Math.round(Number(srcPayload.amountCents) || 0));
          if (cents <= 0 || cents > 10000 || cents % 100 !== 0) {
            businessResult = { ok: false, reason: '同居礼金金额不合法。', code: 'COOP_INVALID_GIFT_AMOUNT', rollback: true };
          } else {
            // 铁律：creditWallet(state, yuan, 'own', ...)，同步 state.money 与 ownCash，绝不碰 allowance
            creditWallet(state, cents / 100, 'own', { countAsEarned: false });
            recordCoopGiftFlavor(state, opId, { kind: 'cash', amountYuan: cents / 100, at: now });
            const matchedTarget = findMatchingPreauth(state, ticket, 'target', saveId, saveGen);
            if (matchedTarget) { matchedTarget.opId = opId; matchedTarget.charged = true; matchedTarget.updatedAtMs = nowMs; }
            businessResult = { ok: true, meta: { escrowDigest: ticket.escrowDigest ?? null, targetProof: { kind: 'gift_cash', amountCents: cents } } };
          }
        } else {
          const restored = restoreEscrowAsset(state, srcPayload, opId);
          if (!restored.ok) businessResult = { ok: false, reason: restored.reason ?? '实物入库失败。', code: 'COOP_GIFT_RESTORE_FAILED', rollback: true };
          else {
            recordCoopGiftFlavor(state, opId, { kind: 'item', itemName: restored.itemName, at: now });
            const matchedTarget = findMatchingPreauth(state, ticket, 'target', saveId, saveGen);
            if (matchedTarget) { matchedTarget.opId = opId; matchedTarget.charged = true; matchedTarget.updatedAtMs = nowMs; }
            businessResult = { ok: true, meta: { escrowDigest: ticket.escrowDigest ?? null, targetProof: { kind: 'gift_item', itemName: restored.itemName } } };
          }
        }
      } else if (actionType === 'help_farm') {
        if (isAsleep(state, now) || isBusy(state, now)) {
          businessResult = { ok: false, reason: '目标正在忙/睡眠，无法代浇菜地。', code: 'COOP_TARGET_BUSY', rollback: true };
        } else if (ctx.atHome === false) {
          businessResult = { ok: false, reason: '目标不在家，拒绝代浇菜地。', code: 'COOP_NOT_AT_HOME', rollback: true };
        } else {
          const plots = state.farm?.plots ?? [];
          const wateredIds: string[] = [];
          for (const p of plots) {
            if (!p.seedId || p.withered) continue;
            const matureMs = Date.parse(p.matureAt);
            if (!Number.isFinite(matureMs) || matureMs <= nowMs) continue;
            if (p.wateredDay === today) continue;
            // 仅直接改浇水字段，彻底绕开 applyWater/自动施肥（不消耗有机花肥）
            p.wateredAt = now.toISOString();
            p.wateredDay = today;
            p.waterCount = Math.max(0, Math.round(Number(p.waterCount) || 0)) + 1;
            p.moistureAnchorAt = now.toISOString();
            wateredIds.push(p.id);
          }
          const matchedTarget = findMatchingPreauth(state, ticket, 'target', saveId, saveGen);
          if (matchedTarget) { matchedTarget.opId = opId; matchedTarget.charged = true; matchedTarget.updatedAtMs = nowMs; }
          if (wateredIds.length === 0) {
            businessResult = { ok: false, reason: '没有缺水未熟未枯的菜地可浇（零实工）。', code: 'COOP_ZERO_WORK', workDoneCount: 0, rollback: true };
          } else {
            businessResult = {
              ok: true, workDoneCount: wateredIds.length,
              meta: { workDoneCount: wateredIds.length, targetProof: { kind: 'farm_water', wateredPlotIds: wateredIds, wateredCount: wateredIds.length } },
            };
          }
        }
      } else if (actionType === 'help_pet') {
        const petsState = state.dlcCompanion?.pets;
        const owned = petsState?.owned ?? [];
        const strictHome = ctx.strictHome !== false && ctx.atHome !== false;
        if (!owned.length) {
          businessResult = { ok: false, reason: '目标没有居家宠物可代照。', code: 'COOP_NO_PETS', rollback: true };
        } else if (petsState?.boarding?.active || !strictHome || petSitterTakeover(state, ctx.journey as any, nowMs)) {
          businessResult = { ok: false, reason: '外出托管/非居家/已接管状态，拒绝代照宠。', code: 'COOP_PET_TAKEOVER', rollback: true };
        } else {
          const day = today;
          const cared: Array<{ id: string; name: string; fed: boolean; played: boolean; downgraded?: boolean }> = [];
          for (const pet of owned) {
            const fedToday = (pet.fedDays ?? []).includes(day);
            const playedToday = pet.lastPetAtMs !== undefined && coopLocalDateOfMs(pet.lastPetAtMs) === day;
            if (fedToday && playedToday) continue;
            let fed = false;
            let downgraded = false;
            if (!fedToday) {
              // 基础日粮按 pet.dailyFood 扣屋主 own_only，缺粮降级仅陪玩
              const food = petDailyFoodOf(pet);
              if (food <= 0) { fed = true; }
              else {
                const deb = debitWallet(state, { amount: food, scope: 'own_only' });
                if (deb.ok) fed = true;
                else downgraded = true;
              }
            }
            let played = false;
            if (!playedToday || downgraded) {
              pet.lastPetAtMs = nowMs;
              played = true;
            }
            if (fed) {
              pet.fedDays = [...new Set([...(pet.fedDays ?? []), day])].slice(-30);
              pet.lastFedAtMs = nowMs;
            }
            if (fed || played) {
              pet.intimacy = Math.min(100, Math.round((pet.intimacy + (fed ? 3 : 0) + (played ? 6 : 0)) * 100) / 100);
              state.duoCoopPetCare![`${opId}:${pet.id}:${day}`] = { opId, petId: pet.id, day, fed, played, downgraded, atMs: nowMs };
              cared.push({ id: pet.id, name: pet.name, fed, played, ...(downgraded ? { downgraded: true } : {}) });
            }
          }
          const matchedTarget = findMatchingPreauth(state, ticket, 'target', saveId, saveGen);
          if (matchedTarget) { matchedTarget.opId = opId; matchedTarget.charged = true; matchedTarget.updatedAtMs = nowMs; }
          if (cared.length === 0) {
            businessResult = { ok: false, reason: '今日宠物都已被照顾，零实工。', code: 'COOP_ZERO_WORK', workDoneCount: 0, rollback: true };
          } else {
            businessResult = {
              ok: true, workDoneCount: cared.length,
              meta: { workDoneCount: cared.length, targetProof: { kind: 'pet_care', day, caredPets: cared, caredCount: cared.length } },
            };
          }
        }
      } else {
        businessResult = { ok: false, reason: `in 不支持动作 ${actionType}。`, code: 'COOP_UNSUPPORTED_ACTION', rollback: true };
      }
    } else if (stage === 'refund') {
      if (s.duoCoopRefundedOps[opId]) {
        stateRef = state;
        const rec = ticketBaseReceipt(ticket, ctx, 'already_applied', { escrowDigest: ticket.escrowDigest ?? null });
        pushReceipt(state, rec);
        return { ok: true, receipt: rec, outcome: 'already', businessRejected: false };
      }
      const escrow = s.duoCoopEscrow[opId];
      const expectedDigest = ticket.escrowDigest ?? escrow?.escrowDigest ?? null;
      if (!escrow && !ticket.escrowPayload) {
        businessResult = { ok: false, reason: '找不到原托管记录，拒绝无凭据退款。', code: 'COOP_ESCROW_MISSING', rollback: true };
      } else if (escrow && expectedDigest && escrow.escrowDigest && expectedDigest !== escrow.escrowDigest) {
        businessResult = { ok: false, reason: '退款摘要与托管摘要不一致，拒绝退款。', code: 'COOP_ESCROW_DIGEST_MISMATCH', rollback: true };
      } else {
        const payload = escrow?.escrowPayload ?? ticket.escrowPayload;
        const restored = restoreEscrowAsset(state, payload, opId);
        if (!restored.ok) businessResult = { ok: false, reason: restored.reason ?? '退款资产还原失败。', code: 'COOP_REFUND_RESTORE_FAILED', rollback: true };
        else {
          // 原桶跨日冲正：若该单曾消耗闲暇预占，按原消费日桶退回一次
          const pre = Object.values(s.duoCoopPreauths).find((p: any) => p.opId === opId && p.charged) as any;
          if (pre && !pre.refunded && payload?.kind === 'money') {
            const cents = Math.max(0, Math.round(Number(payload.amountCents) || 0));
            if (cents > 0) refundCuriositySpendCents(state as any, String(pre.envelope?.originDateKey ?? today), cents);
            pre.refunded = true;
            if (pre.reservationId) {
              const rsv = findCuriosityReservation(state as any, pre.reservationId);
              if (rsv) { rsv.remainingCents = 0; rsv.status = 'released'; }
            }
          }
          delete s.duoCoopEscrow[opId];
          s.duoCoopRefundedOps[opId] = {
            opId, refundedAtMs: nowMs, escrowDigest: expectedDigest, itemName: restored.itemName,
            ...(payload?.kind ? { kind: payload.kind } : {}),
          };
          // REFUNDED：同步清掉双方该单绑定的日额预占，保证当日目标方可再次受赠/接受照料（后续 preauth_release 幂等）。
          for (const p of Object.values(s.duoCoopPreauths) as any[]) {
            if (p && p.opId === opId) {
              releaseDailyByRef(state, p.preauthKey);
              if (p.status !== 'RELEASED') { p.status = 'RELEASED'; p.updatedAtMs = nowMs; }
            }
          }
          businessResult = { ok: true, meta: { targetProof: { kind: 'refund', itemName: restored.itemName }, escrowDigest: expectedDigest } };
        }
      }
    } else if (stage === 'reward') {
      const rewardDate = String(ticket.helperRewardDate ?? ticket.serviceDate ?? today);
      const key = `${saveId}:${saveGen}:${rewardDate}`;
      const used = Math.max(0, Math.floor(Number(s.duoCoopHelperRewards[key]) || 0));
      if (used >= 3) {
        stateRef = state;
        // 帮手奖满 3/日：第 4 次合法实工仍照常完成，仅免发第 4 奖
        s.duoCoopDecisions[dkey] = { status: 'committed', atMs: nowMs, opId, meta: { rewardCapped: true }, reason: 'reward_capped' };
        const rec = ticketBaseReceipt(ticket, ctx, 'already_capped', { reason: 'helpers_reward_daily_cap_3', targetProof: { kind: 'reward', capped: true, rewardDate } });
        pushReceipt(state, rec);
        return { ok: true, receipt: rec, outcome: 'committed', businessRejected: false };
      }
      s.duoCoopHelperRewards[key] = used + 1;
      state.vitals.social = Math.min(100, Math.max(0, Number(state.vitals.social) || 0) + 6);
      state.vitals.fun = Math.min(100, Math.max(0, Number(state.vitals.fun) || 0) + 3);
      businessResult = { ok: true, meta: { targetProof: { kind: 'helper_reward', rewardDate, rewardOrdinal: used + 1 } } };
    } else {
      businessResult = { ok: false, reason: `不支持的票据阶段 ${stage}。`, code: 'COOP_UNSUPPORTED_STAGE', rollback: true };
    }
  } catch (e) {
    businessResult = { ok: false, reason: e instanceof Error ? e.message : String(e), code: 'COOP_EXCEPTION', rollback: true };
  }

  if (!businessResult.ok) {
    // 单票草稿隔离：丢弃本票全部资产/活动/流水副作用，保留永久 rejected 决策与回执
    if (backup && businessResult.rollback !== false) restoreStateInPlace(state, backup);
    stateRef = state;
    const ss = ensureCoopCollections(state);
    if (stage === 'out' || stage === 'in') {
      ss.duoCoopDecisions[dkey] = {
        status: 'rejected', atMs: nowMs, opId,
        reason: businessResult.reason ?? '业务拒收', code: businessResult.code, meta: {},
      };
      // 释放匹配预占的未消费额度/名额；不退回任何已扣钱物（本票已回滚无扣）
      const pre = findMatchingPreauth(state, ticket, role, saveId, saveGen);
      if (pre) {
        pre.opId = opId;
        if (pre.reservationId && !pre.charged) {
          releaseCuriosityReservation(state as any, pre.reservationId, nowMs);
          if (ctx.releaseSpend) ctx.releaseSpend(pre.reservationId);
          pre.reservationId = undefined;
        }
        pre.status = 'RELEASED';
        pre.updatedAtMs = nowMs;
        releaseDailyByRef(state, pre.preauthKey);
      }
    }
    const rec = ticketBaseReceipt(ticket, ctx, 'rejected', {
      reason: businessResult.reason, code: businessResult.code,
      ...(businessResult.workDoneCount !== undefined ? { workDoneCount: businessResult.workDoneCount } : {}),
      ...(businessResult.meta?.targetProof ? { targetProof: businessResult.meta.targetProof } : {}),
    });
    pushReceipt(state, rec);
    return { ok: false, receipt: rec, outcome: 'rejected', businessRejected: true, reason: businessResult.reason, code: businessResult.code };
  }

  // 成功：落永久 committed 决策 + 可重投回执
  if (stage !== 'refund' && stage !== 'reward') {
    s.duoCoopDecisions[dkey] = {
      status: 'committed', atMs: nowMs, opId,
      meta: {
        ...(businessResult.meta ?? {}),
        ...(businessResult.workDoneCount !== undefined ? { workDoneCount: businessResult.workDoneCount } : {}),
      },
    };
  } else {
    s.duoCoopDecisions[dkey] = { status: 'committed', atMs: nowMs, opId, meta: businessResult.meta ?? {} };
  }
  stateRef = state;
  const status = businessResult.status ?? 'committed';
  const rec = ticketBaseReceipt(ticket, ctx, status, {
    ...(businessResult.meta?.escrowPayload !== undefined ? { escrowPayload: businessResult.meta.escrowPayload as any } : {}),
    ...(businessResult.meta?.escrowDigest !== undefined ? { escrowDigest: businessResult.meta.escrowDigest as any } : {}),
    ...(businessResult.meta?.targetProof !== undefined ? { targetProof: businessResult.meta.targetProof as any } : {}),
    ...(businessResult.workDoneCount !== undefined ? { workDoneCount: businessResult.workDoneCount } : {}),
  });
  pushReceipt(state, rec);
  return { ok: true, receipt: rec, outcome: 'committed', businessRejected: false };
}

function srcPayloadIsMedicine(ticket: CoopStageTicket): boolean {
  // 由 out 票的 escrowPayload 用途或参数判断；care_sick 药物治疗
  const p = ticket.params ?? {};
  if (String(p.careKind ?? '').trim() === 'medicine') return true;
  const src = ticket.escrowPayload as any;
  if (src && src.purpose === 'warm_soup') return false;
  if (src && src.item && COOP_WARM_SOUP_RECIPE_IDS.has(String(src.item.recipeId ?? ''))) return false;
  // 药费固定 2800 分
  return Number(ticket.trustedAmountCents || 0) === COOP_MEDICINE_PRICE_CENTS || true;
}

function petDailyFoodOf(pet: any): number {
  // 避免循环依赖，按品种表读取日粮；缺省 0
  const map: Record<string, number> = { pet_orange_cat: 8, pet_local_dog: 10, pet_hamster: 3, pet_budgie: 4 };
  return map[String(pet?.breed ?? '')] ?? 0;
}

export function readCoopActionsFile(dataDir: string): {
  hubMeta?: Record<string, unknown>;
  tickets: CoopStageTicket[];
  ackedTicketIds: string[];
  ackedSeqs: number[];
  reconcileHold: boolean;
  reconcileHoldReason?: string;
  effectiveFloor?: number;
} | null {
  if (!dataDir) return null;
  try {
    const fp = join(dataDir, COOP_ACTIONS_FILE);
    if (!existsSync(fp)) return null;
    const raw = JSON.parse(readFileSync(fp, 'utf8')) as Record<string, any>;
    if (!raw || typeof raw !== 'object') return null;
    const tickets = Array.isArray(raw.tickets) ? raw.tickets as CoopStageTicket[] : [];
    const ackedTicketIds = Array.isArray(raw.ackedTicketIds) ? raw.ackedTicketIds.map(String) : [];
    const ackedSeqs = Array.isArray(raw.ackedSeqs) ? raw.ackedSeqs.map(Number).filter((n: number) => Number.isFinite(n)) : [];
    return {
      ...(raw.hubMeta && typeof raw.hubMeta === 'object' ? { hubMeta: raw.hubMeta } : {}),
      tickets,
      ackedTicketIds,
      ackedSeqs,
      reconcileHold: raw.reconcileHold === true,
      ...(typeof raw.reconcileHoldReason === 'string' ? { reconcileHoldReason: raw.reconcileHoldReason } : {}),
      ...(Number.isFinite(Number(raw.effectiveFloor)) ? { effectiveFloor: Number(raw.effectiveFloor) } : {}),
    };
  } catch {
    return null;
  }
}

export interface LifeCoopGuardView {
  saveInstanceId: string;
  saveGeneration: number;
  stateSeq: number;
}

export function readDuoCoopGuardFile(dataDir: string): LifeCoopGuardView | null {
  if (!dataDir) return null;
  try {
    const fp = join(dataDir, COOP_GUARD_FILE);
    if (!existsSync(fp)) return null;
    const raw = JSON.parse(readFileSync(fp, 'utf8')) as Record<string, any>;
    if (!raw || typeof raw !== 'object') return null;
    const saveInstanceId = typeof raw.saveInstanceId === 'string' ? raw.saveInstanceId.trim() : '';
    if (!saveInstanceId) return null;
    return {
      saveInstanceId,
      saveGeneration: Number.isFinite(Number(raw.saveGeneration)) ? Math.max(1, Math.floor(Number(raw.saveGeneration))) : 1,
      stateSeq: Number.isFinite(Number(raw.stateSeq)) ? Math.max(0, Math.floor(Number(raw.stateSeq))) : 0,
    };
  } catch {
    return null;
  }
}

export function writeDuoCoopGuardFile(dataDir: string, state: LifeState, nowMs = Date.now()): string | null {
  if (!dataDir) return null;
  try {
    const id = coopSaveIdentity(state, dataDir);
    const payload = {
      protocolVersion: COOP_PROTOCOL_VERSION,
      schemaVersion: COOP_SCHEMA_VERSION,
      saveInstanceId: id.saveInstanceId,
      saveGeneration: id.saveGeneration,
      stateSeq: Math.max(0, Math.floor(Number((state as any).duoCoopStateSeq) || 0)),
      updatedAtMs: nowMs,
    };
    const prev = readDuoCoopGuardFile(dataDir);
    if (prev && prev.saveInstanceId === payload.saveInstanceId && prev.saveGeneration === payload.saveGeneration) {
      payload.stateSeq = Math.max(payload.stateSeq, prev.stateSeq);
    }
    mkdirSync(dataDir, { recursive: true });
    const fp = join(dataDir, COOP_GUARD_FILE);
    const tmp = `${fp}.tmp-${process.pid}-${nowMs.toString(36)}`;
    writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
    try { rmSync(fp, { force: true }); } catch { /* ignore */ }
    renameSync(tmp, fp);
    return fp;
  } catch {
    return null;
  }
}

export function writeDuoCoopReceiptsFile(
  dataDir: string,
  state: LifeState,
  nowMs = Date.now(),
  extraReceipts: CoopReceiptRecord[] = [],
): string | null {
  if (!dataDir) return null;
  try {
    const id = coopSaveIdentity(state, dataDir);
    const s = ensureCoopCollections(state);
    const unacked = s.duoCoopOutbox.filter((r: any) => r && r.acked !== true);
    const bySeq = new Map<string, CoopReceiptRecord>();
    const keyOf = (r: CoopReceiptRecord) => (Number(r.receiptSeq) > 0
      ? `seq:${Number(r.receiptSeq)}`
      : `hold:${String(r.ticketId)}:${String(r.stage)}:${String(r.status)}`);
    for (const r of unacked) bySeq.set(keyOf(r), r);
    for (const r of extraReceipts) {
      bySeq.set(keyOf(r), r);
    }
    const receipts = [...bySeq.values()].sort((a, b) => Number(a.receiptSeq) - Number(b.receiptSeq) || String(a.ticketId).localeCompare(String(b.ticketId)));
    const payload = {
      protocolVersion: COOP_PROTOCOL_VERSION,
      schemaVersion: COOP_SCHEMA_VERSION,
      updatedAtMs: nowMs,
      saveInstanceId: id.saveInstanceId,
      saveGeneration: id.saveGeneration,
      stateSeq: Math.max(0, Math.floor(Number(s.duoCoopStateSeq) || 0)),
      receipts,
    };
    try {
      const prev = JSON.parse(readFileSync(join(dataDir, COOP_RECEIPTS_FILE), 'utf8')) as Record<string, any>;
      if (prev && String(prev.saveInstanceId ?? '') === id.saveInstanceId && Number(prev.saveGeneration) === id.saveGeneration) {
        payload.stateSeq = Math.max(payload.stateSeq, Math.max(0, Math.floor(Number(prev.stateSeq) || 0)));
      }
    } catch { /* ignore */ }
    mkdirSync(dataDir, { recursive: true });
    const fp = join(dataDir, COOP_RECEIPTS_FILE);
    const tmp = `${fp}.tmp-${process.pid}-${nowMs.toString(36)}`;
    writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
    try { rmSync(fp, { force: true }); } catch { /* ignore */ }
    renameSync(tmp, fp);
    return fp;
  } catch {
    return null;
  }
}

/**
 * 三方水位核对：stateSeq vs guard 文件 vs receipts 文件 vs hubSeenMaxSeq。
 * 任何回退/错代/缺口都进入持久隔离，只报 reconcile_hold，严禁业务执行/封票/退款/发奖。
 */
export function evaluateLifeCoopGuard(
  state: LifeState,
  dataDir: string,
  opts?: { actionsFile?: ReturnType<typeof readCoopActionsFile> | null; actionsReconcileHold?: boolean },
): { hold: boolean; reason?: string; code?: string; quarantined?: boolean } {
  const s = ensureCoopCollections(state);
  const id = coopSaveIdentity(state, dataDir);
  const localSeq = Math.max(0, Math.floor(Number(s.duoCoopStateSeq) || 0));
  if (s.duoCoopQuarantine && typeof s.duoCoopQuarantine === 'object') {
    return { hold: true, reason: String(s.duoCoopQuarantine.reason || '已处于持久隔离待核对状态'), code: 'COOP_QUARANTINE', quarantined: true };
  }
  const guard = readDuoCoopGuardFile(dataDir);
  if (guard) {
    if (guard.saveInstanceId !== id.saveInstanceId || guard.saveGeneration !== id.saveGeneration) {
      s.duoCoopQuarantine = {
        reason: `guard 存档代次不匹配（本地 ${id.saveInstanceId}:${id.saveGeneration}，guard ${guard.saveInstanceId}:${guard.saveGeneration}）`,
        atMs: Date.now(),
        detail: 'BACKUP_ROLLBACK_QUARANTINE',
      };
      return { hold: true, reason: String(s.duoCoopQuarantine.reason), code: 'BACKUP_ROLLBACK_QUARANTINE', quarantined: true };
    }
    if (guard.stateSeq > localSeq) {
      s.duoCoopQuarantine = {
        reason: `主档序号回退（stateSeq=${localSeq} < guard=${guard.stateSeq}）`,
        atMs: Date.now(),
        detail: 'BACKUP_ROLLBACK_QUARANTINE',
      };
      return { hold: true, reason: String(s.duoCoopQuarantine.reason), code: 'BACKUP_ROLLBACK_QUARANTINE', quarantined: true };
    }
  }
  // receipts 文件水位（同档代）同样不得高于主档
  try {
    const rfp = join(dataDir, COOP_RECEIPTS_FILE);
    if (existsSync(rfp)) {
      const raw = JSON.parse(readFileSync(rfp, 'utf8')) as Record<string, any>;
      if (String(raw.saveInstanceId ?? '') === id.saveInstanceId
        && Number(raw.saveGeneration) === id.saveGeneration
        && Number(raw.stateSeq) > localSeq) {
        s.duoCoopQuarantine = {
          reason: `主档序号回退（stateSeq=${localSeq} < receipts=${Number(raw.stateSeq)}）`,
          atMs: Date.now(),
          detail: 'BACKUP_ROLLBACK_QUARANTINE',
        };
        return { hold: true, reason: String(s.duoCoopQuarantine.reason), code: 'BACKUP_ROLLBACK_QUARANTINE', quarantined: true };
      }
    }
  } catch { /* ignore */ }
  const hubSeen = Math.max(0, Math.floor(Number(s.duoCoopHubSeenMaxSeq) || 0));
  if (hubSeen > localSeq) {
    s.duoCoopQuarantine = {
      reason: `主档序号低于 Hub 已见高水位（stateSeq=${localSeq} < hubSeenMaxSeq=${hubSeen}）`,
      atMs: Date.now(),
      detail: 'BACKUP_ROLLBACK_QUARANTINE',
    };
    return { hold: true, reason: String(s.duoCoopQuarantine.reason), code: 'BACKUP_ROLLBACK_QUARANTINE', quarantined: true };
  }
  if (opts?.actionsFile?.reconcileHold || opts?.actionsReconcileHold) {
    return { hold: true, reason: opts.actionsFile?.reconcileHoldReason || 'Duo/Hub 报 reconcile_hold，保持对账隔离。', code: 'COOP_RECONCILE_HOLD' };
  }
  return { hold: false };
}

export function buildReconcileHoldReceipts(state: LifeState, tickets: readonly CoopStageTicket[], ctx: LifeCoopContext): CoopReceiptRecord[] {
  const id = coopSaveIdentity(state);
  return tickets.slice(0, COOP_MAX_ORPHAN_COOP_ACTS).map((t, i) => ({
    receiptSeq: 0,
    ticketId: String(t.ticketId ?? `hold_${i}`),
    stage: String(t.stage ?? ''),
    ...(t.opId ? { opId: String(t.opId) } : {}),
    ...(t.preauthKey ? { preauthKey: String(t.preauthKey) } : {}),
    executorRole: (t.executor?.executorRole === 'target' ? 'target' : 'initiator') as CoopExecutorRole,
    executorDuoId: String(t.executor?.executorDuoId ?? ''),
    executorSaveId: String(t.executor?.executorSaveId ?? id.saveInstanceId),
    executorSaveGen: Number(t.executor?.executorSaveGen ?? id.saveGeneration),
    status: 'reconcile_hold',
    reason: 'reconcile_hold',
    createdAtMs: ctx.now.getTime(),
    committedAtMs: ctx.now.getTime(),
  }));
}

/**
 * 处理 dataDir/duo-coop-actions.json 全部票据（供 world 在 runStateWrite/runStateMutation 中调用）。
 * - 先核对三方水位与 actions.reconcileHold；隔离时零执行、零 ACK，仅返回 reconcile_hold 回执供写出。
 * - 每票单票草稿隔离（由 applyCoopTicket 内部完成）；失败不阻止其余票。
 * - 未 ACK 发件箱零裁剪；稀疏 ACK 仅标记 acked。
 */
export function processCoopActionsFile(
  state: LifeState,
  dataDir: string,
  ctx: LifeCoopContext,
): {
  changed: boolean;
  processed: number;
  hold: boolean;
  reason?: string;
  receipts: CoopReceiptRecord[];
  actionsFound: boolean;
} {
  const s = ensureCoopCollections(state);
  const id = coopSaveIdentity(state, dataDir);
  const actions = readCoopActionsFile(dataDir);
  if (!actions) return { changed: false, processed: 0, hold: false, receipts: [], actionsFound: false };
  // 稀疏 ACK：只标记明确确认的 ticketId/seq；未确认的（含空洞）绝不裁剪。
  if (actions.ackedTicketIds.length || actions.ackedSeqs.length) {
    const idSet = new Set(actions.ackedTicketIds);
    const seqSet = new Set(actions.ackedSeqs);
    for (const r of s.duoCoopOutbox) {
      if (!r || r.acked === true) continue;
      if (idSet.has(String(r.ticketId)) || seqSet.has(Number(r.receiptSeq))) r.acked = true;
    }
  }
  const guardEval = evaluateLifeCoopGuard(state, dataDir, { actionsFile: actions });
  if (guardEval.hold) {
    const holdReceipts = buildReconcileHoldReceipts(state, actions.tickets, { ...ctx, saveInstanceId: id.saveInstanceId, saveGeneration: id.saveGeneration });
    return {
      changed: Boolean(guardEval.quarantined),
      processed: 0,
      hold: true,
      reason: guardEval.reason,
      receipts: holdReceipts,
      actionsFound: true,
    };
  }
  if (actions.effectiveFloor !== undefined && actions.effectiveFloor > 0) {
    s.duoCoopHubSeenMaxSeq = Math.max(Number(s.duoCoopHubSeenMaxSeq) || 0, Math.floor(actions.effectiveFloor));
    if (s.duoCoopHubSeenMaxSeq > (Number(s.duoCoopStateSeq) || 0)) {
      // 立即二次核对：高水位高于主档则隔离，不执行任何票
      s.duoCoopQuarantine = {
        reason: `主档序号低于 Hub 已见高水位（stateSeq=${Number(s.duoCoopStateSeq) || 0} < effectiveFloor=${s.duoCoopHubSeenMaxSeq}）`,
        atMs: ctx.now.getTime(),
        detail: 'BACKUP_ROLLBACK_QUARANTINE',
      };
      const holdReceipts = buildReconcileHoldReceipts(state, actions.tickets, { ...ctx, saveInstanceId: id.saveInstanceId, saveGeneration: id.saveGeneration });
      return { changed: true, processed: 0, hold: true, reason: String(s.duoCoopQuarantine.reason), receipts: holdReceipts, actionsFound: true };
    }
  }
  let processed = 0;
  const receipts: CoopReceiptRecord[] = [];
  for (const t of actions.tickets) {
    if (!t || typeof t !== 'object' || !t.ticketId) continue;
    // 已 ACK 的同票不再重复执行
    const ackedAlready = s.duoCoopOutbox.some((r: any) => r && r.acked === true && r.ticketId === t.ticketId && r.stage === t.stage);
    if (ackedAlready) continue;
    const res = applyCoopTicket(state, t, { ...ctx, saveInstanceId: id.saveInstanceId, saveGeneration: id.saveGeneration });
    processed += 1;
    receipts.push(res.receipt);
  }
  return { changed: processed > 0, processed, hold: false, receipts, actionsFound: true };
}

export const COOP_ACTION_FILE = COOP_ACTIONS_FILE;
export const COOP_GUARD_FILE_NAME = COOP_GUARD_FILE;
export const COOP_RECEIPTS_FILE_NAME = COOP_RECEIPTS_FILE;
