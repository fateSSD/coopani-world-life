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

export type CoopFrozenAuthorization = {
  /** 可信来源标识（仅 Duo 文件桥票据可写入；面板直调不得伪造） */
  source: string;
  /** 授权时点（票据 createdMs 或处理时），用于固化原日与闲暇窗口 */
  authAtMs: number;
  /** 原服务日（用券/记账归属日） */
  originDateKey: string;
  /** 授权金额（分） */
  authorizedAmountCents: number;
  /** 授权时是否处于闲暇自主窗口 */
  idle: boolean;
  /** 实际入桶日期（idle=true 时） */
  bucketDateKey?: string;
  /** 预占 id（idle=true 时） */
  reservationId?: string;
  /** 本单实际写入日桶的金额（仅 idle=true 且 out 成功后） */
  bucketedCents?: number;
  /** 本单原桶实际消费是否已冲正（幂等） */
  bucketRefunded?: boolean;
};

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
  /** 可信授权时固化的来源/原日/金额/入桶金额；缺失则付费执行必须拒绝。 */
  frozen?: CoopFrozenAuthorization;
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
  /** 当前权威 Hub SQLite 显示该票租约已非 ACTIVE 或暂时不可读时的只读快照（首次执行前冻结/暂停，不推进 ACK）。 */
  authoritativeHubLease?: { leaseId: string; status: string } | null;
  /** 可信授权时冻结来源/原日/授权金额/入桶金额；在 authMs 时点按真实闲暇窗与四闸裁决并预占。 */
  authorizeSpend?: (input: {
    amountYuan: number;
    authMs: number;
    scope: string;
    opId: string;
    /** 票据是否携带可信原始发起时点；缺可靠首发时点时 Life 不得默认按真人放行。 */
    authTimeExplicit?: boolean;
  }) => { ok: true; idle: false } | { ok: true; idle: true; dateKey: string; amountCents: number; reservationId: string } | { ok: false; reason: string; code?: string };
  /** 延迟/即时预授权护栏调用（旧接口保留，仅兼容旧调用方；新付费预占走 authorizeSpend）。 */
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

function readIdentityFile(file: string): { saveInstanceId: string; saveGeneration: number; stateSeq: number } | null {
  try {
    if (!existsSync(file)) return null;
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, any>;
    const id = typeof raw.saveInstanceId === 'string' ? raw.saveInstanceId.trim() : '';
    const gen = Number(raw.saveGeneration);
    if (!id || !Number.isFinite(gen) || gen < 1) return null;
    return {
      saveInstanceId: id,
      saveGeneration: Math.floor(gen),
      stateSeq: Number.isFinite(Number(raw.stateSeq)) ? Math.max(0, Math.floor(Number(raw.stateSeq))) : 0,
    };
  } catch {
    return null;
  }
}

export function coopSaveIdentity(state: LifeState, dataDir?: string): { saveInstanceId: string; saveGeneration: number } {
  const s = state as any;
  const storedId = typeof s.duoCoopSaveInstanceId === 'string' && s.duoCoopSaveInstanceId.trim() ? s.duoCoopSaveInstanceId.trim() : '';
  const storedGenRaw = Number(s.duoCoopSaveGeneration);
  const hasStoredGen = Number.isFinite(storedGenRaw) && storedGenRaw >= 1;
  if (!storedId || !hasStoredGen) {
    const src = dataDir ? resolve(dataDir) : 'life-local';
    const derivedId = `life_${sha256Hex(src).slice(0, 16)}`;
    let id = storedId || derivedId;
    let gen = hasStoredGen ? Math.floor(storedGenRaw) : 0;
    if (dataDir) {
      const guard = readIdentityFile(join(dataDir, COOP_GUARD_FILE));
      const receipts = readIdentityFile(join(dataDir, COOP_RECEIPTS_FILE));
      if (!storedId && !hasStoredGen && guard && receipts
        && guard.saveInstanceId === receipts.saveInstanceId && guard.saveGeneration === receipts.saveGeneration) {
        // 曾持久化过的新档代（如 UI 清档后尚未写回主档即重启）：沿用同一新档身份，旧代票已因代次不符被隔离。
        id = guard.saveInstanceId;
        gen = guard.saveGeneration;
      } else {
        const prevGens = [guard, receipts]
          .filter((x): x is NonNullable<typeof x> => Boolean(x && x.saveInstanceId === id))
          .map((x) => x.saveGeneration);
        const prevMax = prevGens.length ? Math.max(...prevGens) : 0;
        gen = Math.max(gen || 1, prevMax + 1);
        if (!hasStoredGen && prevMax === 0 && !storedId) gen = 1;
      }
    } else if (!hasStoredGen) {
      gen = 1;
    }
    s.duoCoopSaveInstanceId = id;
    s.duoCoopSaveGeneration = gen;
    return { saveInstanceId: id, saveGeneration: gen };
  }
  return { saveInstanceId: storedId, saveGeneration: Math.floor(storedGenRaw) };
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

const COOP_LEASE_FRESH_MS = 24 * 3_600_000;
const COOP_LEASE_FUTURE_SKEW_MS = 3_600_000;

function normCityName(raw: unknown): string {
  return String(raw ?? '').trim().replace(/市$/, '').toLowerCase();
}

/** 有效合租租约：必须 active=true、status=ACTIVE、非 stale、租约未过期未超前、租约号非空且双方匹配。 */
function coopLeaseValidity(
  state: LifeState,
  input: { leaseId?: string; selfDuoId?: string; peerDuoId?: string; nowMs: number; requireCity?: string },
): { ok: true } | { ok: false; reason: string; code: string } {
  const sl = (state as any).sharedLease;
  if (!sl || typeof sl !== 'object') {
    return { ok: false, reason: '当前没有生效中的合租租约（需 active/ACTIVE 真实租约）。', code: 'COOP_NO_ACTIVE_LEASE' };
  }
  const leaseId = String(sl.leaseId ?? '').trim();
  const updatedAt = Number(sl.updatedAtMs || 0);
  if (sl.active !== true || sl.status !== 'ACTIVE' || sl.stale === true) {
    return { ok: false, reason: `当前合租租约不可用（active=${Boolean(sl.active)}, status=${String(sl.status ?? '')}, stale=${Boolean(sl.stale)}），拒绝。`, code: 'COOP_NO_ACTIVE_LEASE' };
  }
  if (!leaseId) return { ok: false, reason: '合租租约缺少 leaseId，拒绝。', code: 'COOP_NO_ACTIVE_LEASE' };
  if (!Number.isFinite(updatedAt) || updatedAt <= 0
    || input.nowMs - updatedAt > COOP_LEASE_FRESH_MS
    || updatedAt - input.nowMs > COOP_LEASE_FUTURE_SKEW_MS) {
    return { ok: false, reason: '合租租约票据已过期或时间戳非法（stale），拒绝。', code: 'COOP_LEASE_STALE' };
  }
  if (input.leaseId && String(input.leaseId).trim() && input.leaseId !== leaseId) {
    return { ok: false, reason: `票租约 ${input.leaseId} 与当前有效租约 ${leaseId} 不一致，拒绝。`, code: 'COOP_LEASE_MISMATCH' };
  }
  if (!sl.partnerId || sl.partnerId !== input.peerDuoId || input.selfDuoId === input.peerDuoId
      || (sl.selfPetId && sl.selfPetId !== input.selfDuoId)) {
    return { ok: false, reason: '无法确认是当前合租的两位室友，已暂停协作。', code: 'COOP_LEASE_MISMATCH' };
  }
  if (input.requireCity) {
    const leaseTown = normCityName(sl.townName);
    const actualCity = normCityName(input.requireCity);
    if (leaseTown && actualCity && leaseTown !== actualCity) {
      return { ok: false, reason: `当前所在地「${input.requireCity}」与合租租约城市「${String(sl.townName ?? '')}」不一致，拒绝。`, code: 'COOP_CITY_MISMATCH' };
    }
  }
  return { ok: true };
}

function paidAmountFor(actionType: CoopActionType, params: Record<string, unknown>): number {
  if (actionType === 'care_sick') return String(params.careKind ?? '').trim() === 'medicine' ? COOP_MEDICINE_PRICE_CENTS : 0;
  if (actionType === 'gift_roommate' && String(params.giftKind ?? '').trim() === 'cash') {
    const amt = Number(params.amount);
    return Number.isInteger(amt) && amt > 0 && amt <= 100 ? amt * 100 : 0;
  }
  return 0;
}

function authTimeOf(raw: any, nowMs: number): { ms: number; explicit: boolean } {
  const t = Number(raw?.createdAtMs);
  if (Number.isFinite(t) && t > 0 && t <= nowMs + 3_600_000 && nowMs - t <= 86_400_000) {
    return { ms: Math.min(t, nowMs), explicit: true };
  }
  return { ms: nowMs, explicit: false };
}

function sameEnvelope(a: any, b: any): boolean {
  if (!a || !b) return false;
  return stableCoopJson(a) === stableCoopJson(b);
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
  let params = raw.params && typeof raw.params === 'object' ? { ...(raw.params as Record<string, unknown>) } : {};
  let trustedAmountCents = Math.max(0, Math.round(Number(raw.trustedAmountCents ?? env.trustedAmountCents ?? 0) || 0));
  if (actionType === 'care_sick') {
    let kind = String(params.careKind ?? '').trim();
    if (!kind && trustedAmountCents === COOP_MEDICINE_PRICE_CENTS) {
      // 兼容旧 Duo 预占票 params 为空但信封权威金额=2800 分为买药：据此固化 careKind。
      kind = 'medicine';
      params.careKind = 'medicine';
    }
    if (kind === 'medicine') trustedAmountCents = COOP_MEDICINE_PRICE_CENTS;
    else trustedAmountCents = 0;
  } else if (actionType === 'gift_roommate') {
    let kind = String(params.giftKind ?? '').trim();
    if (!kind && trustedAmountCents >= 100 && trustedAmountCents <= 10000 && trustedAmountCents % 100 === 0) {
      // 兼容旧 Duo 预占票 params 为空但信封金额为正整数元礼金。
      kind = 'cash';
      params.giftKind = 'cash';
      if (params.amount === undefined) params.amount = trustedAmountCents / 100;
    }
    if (kind === 'cash') {
      const expected = Math.round(Number(params.amount) * 100);
      if (!Number.isInteger(Number(params.amount)) || expected < 100 || expected > 10000 || expected % 100 !== 0) {
        return { ok: false, reason: '同居礼金必须为正整数 1..100 元。', code: 'COOP_INVALID_GIFT_AMOUNT' };
      }
      if (trustedAmountCents > 0 && trustedAmountCents !== expected) {
        return { ok: false, reason: '同居礼金预占金额必须等于实额（元×100 分）。', code: 'COOP_AMOUNT_MISMATCH' };
      }
      trustedAmountCents = expected;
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
  // 肯定性来源：只接受显式可信通道（Duo 文件桥泵在核验票据后注入），绝不从缺少模型标志/当前有真人/无人推导授权。
  if (ctx.trustedSource !== true || raw?.trustedSource === false) {
    return { ok: false, reason: '无法证明可信来源，拒绝自主付费预授权。', code: 'COOP_UNTRUSTED_SOURCE' };
  }
  const norm = normalizePreauthInput(raw, ctx);
  if (!norm.ok) return { ok: false, reason: norm.reason, code: norm.code };
  const inp = norm.input;
  const pk = inp.preauthKey;
  const env = inp.envelope as CoopPreauthEnvelope;
  if (s.duoCoopReleasedSealed[pk]) {
    return { ok: false, reason: '该 preauthKey 已被永久释放封存（released_sealed），不可再预占。', code: 'COOP_PREAUTH_RELEASED_SEALED' };
  }
  if (!pk.startsWith(`${env.originHubUuid}:${env.initiatorSaveId}:${env.initiatorSaveGen}:`) || !pk.endsWith(`:${env.role}`)) {
    return { ok: false, reason: 'preauthKey 与信封（来源库/发起档代/角色）不一致。', code: 'COOP_INVALID_ENVELOPE' };
  }
  const id = coopSaveIdentity(state);
  const localSaveId = String(ctx.saveInstanceId ?? id.saveInstanceId);
  const localSaveGen = Number(ctx.saveGeneration ?? id.saveGeneration);
  const envLocalId = env.role === 'initiator' ? env.initiatorSaveId : env.targetSaveId;
  const envLocalGen = env.role === 'initiator' ? env.initiatorSaveGen : env.targetSaveGen;
  if (envLocalId !== localSaveId || envLocalGen !== localSaveGen) {
    return { ok: false, reason: '预占信封执行者档代与本地档不符，拒绝同 ID 异代占用。', code: 'COOP_SAVE_GEN_MISMATCH' };
  }
  const today = todayOf(ctx);
  if (env.originDateKey !== today) {
    return { ok: false, reason: `预授权服务日 ${env.originDateKey} 已跨日（当前 ${today}），拒绝初次占用。`, code: 'COOP_SERVICE_DATE_EXPIRED' };
  }
  const actionType = env.actionType;
  const role = inp.role as CoopExecutorRole;
  const params = inp.params || {};
  {
    const peer = role === 'initiator' ? env.targetDuoId : env.initiatorDuoId;
    const requiresSameCity = actionType === 'share_meal' || actionType === 'help_farm' || actionType === 'help_pet';
    const lv = coopLeaseValidity(state, {
      leaseId: env.leaseId,
      selfDuoId: role === 'initiator' ? env.initiatorDuoId : env.targetDuoId,
      peerDuoId: peer,
      nowMs: ctx.now.getTime(),
      ...(requiresSameCity && ctx.cityName ? { requireCity: ctx.cityName } : {}),
    });
    if (!lv.ok) return { ok: false, reason: lv.reason, code: lv.code };
  }
  const existing = s.duoCoopPreauths[pk] as CoopPreauthRecord | undefined;
  if (existing) {
    if (existing.status !== 'ACTIVE' || existing.releasedAtMs) {
      return { ok: false, reason: '该 preauthKey 已进入释放态（released），禁止重新占用。', code: 'COOP_PREAUTH_RELEASED_SEALED' };
    }
    const oldStr = stableCoopJson(existing.envelope);
    if (oldStr === stableCoopJson(env) && existing.role === role) {
      return { ok: true, preauthId: existing.preauthId, preauthKey: pk, reused: true };
    }
    return { ok: false, reason: '同一 preauthKey 的预占信封字段不一致，硬拒绝 PREAUTH_CONFLICT。', code: 'COOP_PREAUTH_CONFLICT' };
  }
  // 业务角色守卫（预占阶段只做不变量/额度/余额，不实际扣资产）
  if (actionType === 'care_sick') {
    const kind = String(params.careKind ?? '').trim();
    // 兼容旧 Duo 预占票 params={}：缺少参数时预占只冻结来源/金额，业务参数由执行票再按原信封 paramsHash 校验。
    if (kind && kind !== 'medicine' && kind !== 'soup') {
      return { ok: false, reason: 'care_sick 的 careKind 必须为 medicine 或 soup。', code: 'COOP_CONFLICT_PARAMS' };
    }
    if (inp.trustedAmountCents === COOP_MEDICINE_PRICE_CENTS && kind === 'soup') {
      return { ok: false, reason: '买药与热汤严格互斥。', code: 'COOP_CONFLICT_PARAMS' };
    }
    if (role === 'target') {
      const curEpisode = sickEpisodeIdOf(state, ctx.now);
      const expectedEpisode = String(params.expectedSickEpisodeId ?? params.sickEpisodeId ?? '').trim();
      if (expectedEpisode && curEpisode && expectedEpisode !== curEpisode) {
        return { ok: false, reason: `病次不匹配（期望 ${expectedEpisode}，当前 ${curEpisode}），换病/痊愈后拒收。`, code: 'COOP_SICK_EPISODE_MISMATCH' };
      }
      if (kind === 'soup' || kind === 'medicine') {
        const sc = state.sickCare;
        if (sc?.dayKey === today && sc.count >= 1) {
          return { ok: false, reason: '今日照料次数已用尽（含真人照料）。', code: 'COOP_DAILY_LIMIT' };
        }
      }
    }
  }
  if (actionType === 'gift_roommate') {
    const amountCents = inp.trustedAmountCents;
    const kind = String(params.giftKind ?? '').trim();
    if (kind && kind !== 'cash' && kind !== 'item') {
      return { ok: false, reason: 'giftKind 必须为 cash 或 item。', code: 'COOP_CONFLICT_PARAMS' };
    }
    if (kind === 'cash' && amountCents <= 0) return { ok: false, reason: '现金同居礼金额无效。', code: 'COOP_INVALID_GIFT_AMOUNT' };
    if (kind === 'item' && amountCents > 0) return { ok: false, reason: '现金与实物赠礼严格互斥。', code: 'COOP_CONFLICT_PARAMS' };
  }
  if (actionType === 'help_farm' || actionType === 'help_pet') {
    if (ctx.atHome === false) {
      return { ok: false, reason: '互助预占要求当前严格居家（atHome=true）。', code: role === 'initiator' ? 'COOP_INITIATOR_NOT_AT_HOME' : 'COOP_TARGET_NOT_AT_HOME' };
    }
    if (isAsleep(state, ctx.now) || isBusy(state, ctx.now)) {
      return { ok: false, reason: '互助预占要求当前清醒且空闲。', code: 'COOP_TARGET_BUSY' };
    }
  }
  if (actionType === 'help_pet' && ctx.companionEnabled === false) {
    return { ok: false, reason: '伴宠模块已关闭，拒绝代照宠物预占。', code: 'COOP_COMPANION_DISABLED' };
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
  // 可信授权时固化：来源、原日、授权金额、实际入桶金额；付费发起方在授权时点按真实闲暇窗裁决并预占。
  const authTime = authTimeOf(raw, ctx.now.getTime());
  const authMs = authTime.ms;
  const frozen: CoopFrozenAuthorization = {
    source: 'duo_bridge',
    authAtMs: authMs,
    originDateKey: env.originDateKey,
    authorizedAmountCents: role === 'initiator' ? inp.trustedAmountCents : 0,
    idle: false,
    bucketedCents: 0,
  };
  let reservationId: string | undefined;
  if (role === 'initiator' && inp.trustedAmountCents > 0) {
    if (typeof ctx.authorizeSpend !== 'function') {
      releaseDailyByRef(state, pk);
      return { ok: false, reason: '无法证明可信来源或缺少授权时点护栏冻结，拒绝自主付费预授权。', code: 'COOP_UNTRUSTED_SOURCE' };
    }
    const g = ctx.authorizeSpend({
      amountYuan: inp.trustedAmountCents / 100,
      authMs,
      scope: `coop_preauth:${actionType}`,
      opId: pk,
      authTimeExplicit: authTime.explicit,
    });
    if (!g.ok) {
      releaseDailyByRef(state, pk);
      return { ok: false, reason: g.reason || '闲暇自主消费护栏拦截本次预授权。', code: g.code || 'CURIOSITY_GUARD_BLOCKED' };
    }
    if (g.idle && g.reservationId) {
      reservationId = g.reservationId;
      frozen.idle = true;
      frozen.bucketDateKey = g.dateKey;
      frozen.reservationId = g.reservationId;
      frozen.bucketedCents = 0;
      frozen.bucketRefunded = false;
    }
  }
  const preauthId = typeof inp.preauthId === 'string' && inp.preauthId ? inp.preauthId : `coprea_${randomUUID().slice(0, 12)}`;
  const rec: CoopPreauthRecord = {
    preauthId,
    preauthKey: pk,
    role,
    envelope: env,
    status: 'ACTIVE',
    createdAtMs: ctx.now.getTime(),
    updatedAtMs: ctx.now.getTime(),
    ...(params && Object.keys(params).length ? { params: structuredClone(params) } : {}),
    ...(reservationId ? { reservationId } : {}),
    ...(bucket ? { dailyRef: { bucket, dateKey: env.originDateKey } } : {}),
    frozen,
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
  const envRaw = raw?.preauthEnvelope && typeof raw.preauthEnvelope === 'object'
    ? raw.preauthEnvelope
    : raw?.envelope && typeof raw.envelope === 'object' ? raw.envelope : null;
  const preauthKey = String(raw?.preauthKey ?? envRaw?.preauthKey ?? '').trim();
  if (!preauthKey) return { ok: false, reason: 'preauth_release 缺少 preauthKey。', code: 'COOP_MISSING_PREAUTH_KEY' };
  if (!envRaw) {
    return { ok: false, reason: '释放票缺少原始预占信封证明（preauthEnvelope），拒绝落不可重占墓碑。', code: 'COOP_RELEASE_PROOF_MISSING' };
  }
  const role = String(raw?.role ?? raw?.executorRole ?? envRaw?.role ?? '').trim();
  if (role !== 'initiator' && role !== 'target') {
    return { ok: false, reason: '释放票角色必须为 initiator 或 target。', code: 'COOP_INVALID_ROLE' };
  }
  const opId = typeof raw?.opId === 'string' && raw.opId ? raw.opId : undefined;
  // 重建成规范信封并核验原始绑定（不信任 raw 拼装字段）
  const norm = normalizePreauthInput({ envelope: { ...envRaw, role, preauthKey }, role, params: {} }, ctx);
  if (!norm.ok) return { ok: false, reason: norm.reason || '释放票信封字段不完整。', code: 'COOP_RELEASE_PROOF_INVALID' };
  const env = norm.input.envelope as CoopPreauthEnvelope;
  if (env.preauthKey !== preauthKey) {
    return { ok: false, reason: '释放票 preauthKey 与原始信封不一致。', code: 'COOP_RELEASE_PROOF_INVALID' };
  }
  if (env.role !== role) {
    return { ok: false, reason: `释放票角色 ${role} 与原始信封角色 ${env.role} 不一致。`, code: 'COOP_RELEASE_PROOF_INVALID' };
  }
  if (!preauthKey.startsWith(`${env.originHubUuid}:${env.initiatorSaveId}:${env.initiatorSaveGen}:`) || !preauthKey.endsWith(`:${env.role}`)) {
    return { ok: false, reason: '释放票 preauthKey 与原始信封来源/档代/角色不匹配。', code: 'COOP_RELEASE_PROOF_INVALID' };
  }
  const id = coopSaveIdentity(state);
  const localSaveId = String(ctx.saveInstanceId ?? id.saveInstanceId);
  const localSaveGen = Number(ctx.saveGeneration ?? id.saveGeneration);
  const envLocalId = role === 'initiator' ? env.initiatorSaveId : env.targetSaveId;
  const envLocalGen = role === 'initiator' ? env.initiatorSaveGen : env.targetSaveGen;
  if (envLocalId !== localSaveId || envLocalGen !== localSaveGen) {
    return { ok: false, reason: '释放票执行者原档代与本地档不一致，拒绝跨代释放。', code: 'COOP_SAVE_GEN_MISMATCH' };
  }
  const rec = s.duoCoopPreauths[preauthKey] as CoopPreauthRecord | undefined;
  const proof = raw?.sealProof && typeof raw.sealProof === 'object' ? raw.sealProof as Record<string, any> : null;
  if (opId) {
    // 成单释放：有本地预占则核原信封/角色/opId 映射；预占票尚未到达（释放先到）时仍凭完整原信封落永久墓碑。
    if (rec) {
      if (!sameEnvelope(rec.envelope, env) || rec.role !== role) {
        return { ok: false, reason: '释放票信封/角色与本地原预占记录不一致，拒绝释放。', code: 'COOP_RELEASE_PROOF_INVALID' };
      }
      if (rec.opId && rec.opId !== opId) {
        return { ok: false, reason: `释放票 opId ${opId} 与原预占绑定 ${rec.opId} 不一致。`, code: 'COOP_RELEASE_OP_MISMATCH' };
      }
      if (raw?.preauthId && rec.preauthId && String(raw.preauthId) !== rec.preauthId) {
        return { ok: false, reason: '释放票 preauthId 与原预占记录不一致。', code: 'COOP_RELEASE_PROOF_INVALID' };
      }
    }
  } else {
    // 未建单封键释放：必须带合法 create_rejected_sealed 证明（封键证明绑定原请求键/信封）。
    if (!proof || proof.sealed !== true || proof.sealType !== 'create_rejected_sealed') {
      return { ok: false, reason: '未建单释放缺少 sealProof（create_rejected_sealed），拒绝释放。', code: 'COOP_RELEASE_PROOF_MISSING' };
    }
    const clientRequestId = String(proof.clientRequestId ?? '').trim();
    if (!clientRequestId
      || preauthKey !== `${env.originHubUuid}:${env.initiatorSaveId}:${env.initiatorSaveGen}:${clientRequestId}:${role}`) {
      return { ok: false, reason: 'sealProof.clientRequestId 与 preauthKey 不匹配。', code: 'COOP_RELEASE_PROOF_INVALID' };
    }
    if (String(proof.originHubUuid ?? '') !== env.originHubUuid
      || String(proof.roomUuid ?? '') !== env.roomUuid
      || Math.floor(Number(proof.roomGeneration) || 0) !== env.roomGeneration
      || String(proof.sourceSaveInstanceId ?? '') !== env.initiatorSaveId
      || Math.floor(Number(proof.sourceSaveGeneration) || 0) !== env.initiatorSaveGen
      || String(proof.paramsHash ?? '') !== env.paramsHash
      || !Number.isFinite(Number(proof.sealedAtMs))) {
      return { ok: false, reason: 'sealProof 与原始信封绑定字段不一致。', code: 'COOP_RELEASE_PROOF_INVALID' };
    }
    if (rec) {
      if (!sameEnvelope(rec.envelope, env) || rec.role !== role || rec.opId || rec.charged) {
        return { ok: false, reason: '封键释放与本地预占记录冲突（已建单/已扣/信封不同），拒绝释放。', code: 'COOP_RELEASE_PROOF_INVALID' };
      }
    }
  }
  // 铁律：核验全部通过后先落永久墓碑，再 ACK。
  if (!s.duoCoopReleasedSealed[preauthKey]) {
    s.duoCoopReleasedSealed[preauthKey] = {
      preauthKey,
      role,
      releasedAtMs: ctx.now.getTime(),
      ...(opId ? { opId } : {}),
      ...(proof ? { sealType: String(proof.sealType ?? '') } : {}),
    };
  }
  if (rec) {
    if (!rec.opId && opId) rec.opId = opId;
    if (rec.status !== 'RELEASED') {
      rec.status = 'RELEASED';
      rec.releasedAtMs = ctx.now.getTime();
      rec.updatedAtMs = ctx.now.getTime();
    }
    // 仅解未消费预占/名额，绝不二次退钱物（已扣款由 refund 幂等按原桶实际消费冲正一次）。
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

type OwnedItemSlot = {
  category: 'cooked_dish' | 'pantry' | 'specialty' | 'work_output';
  list: any[];
  idx: number;
  item: any;
  field: 'qty' | 'count' | 'charges';
  ambiguous?: string;
};

function itemSignature(category: string, it: any): string {
  const field = itemNativeFieldOf(category);
  return stableCoopJson({
    category,
    id: category === 'cooked_dish' || category === 'specialty' || category === 'work_output' ? undefined : it.id,
    recipeId: it.recipeId,
    name: it.name,
    catalogId: it.catalogId,
    city: it.city,
    quality: it.quality,
    unitCost: it.unitCost,
    origin: it.origin,
    value: it.value,
    jobId: it.jobId,
    field,
  });
}

function findOwnedItemSlot(state: LifeState, params: Record<string, unknown>): OwnedItemSlot | null {
  const explicitId = String(params.itemId ?? '').trim();
  const explicitLow = explicitId.toLowerCase();
  const nameQ = String(params.dishName ?? params.item ?? '').trim().toLowerCase();
  if (!explicitId && !nameQ) return null;
  const lists: Array<{ category: 'cooked_dish' | 'pantry' | 'specialty' | 'work_output'; list: any[]; field: 'qty' | 'count' | 'charges' }> = [
    { category: 'cooked_dish', list: state.cookedDishes ?? [], field: 'qty' },
    { category: 'specialty', list: state.specialties ?? [], field: 'charges' },
    { category: 'work_output', list: state.workOutputs ?? [], field: 'count' },
    { category: 'pantry', list: state.pantry ?? [], field: 'qty' },
  ];
  if (explicitId) {
    // 显式 ID 只允许实例 ID 精确命中（同 ID 可复用如 spec-gift）；实例被整批退货刷新后等价于找不到，绝不回退按名字扣同名新品。
    for (const { category, list, field } of lists) {
      for (let i = 0; i < list.length; i += 1) {
        const it: any = list[i]!;
        const qty = Math.max(0, Math.round(Number(it[field]) || 0));
        if (qty <= 0) continue;
        if (category === 'cooked_dish' && /^coop_dish_/.test(String(it.id ?? ''))) continue;
        if (String(it.id ?? '').toLowerCase() === explicitLow) {
          return { category, list, idx: i, item: it, field };
        }
      }
    }
    return null;
  }
  // 纯名称：收集全部候选，多个异质实例则要求先选定唯一实例（不偷选排在前面的同名品）。
  const candidates: Array<OwnedItemSlot & { sig: string }> = [];
  for (const { category, list, field } of lists) {
    for (let i = 0; i < list.length; i += 1) {
      const it: any = list[i]!;
      const qty = Math.max(0, Math.round(Number(it[field]) || 0));
      if (qty <= 0) continue;
      if (category === 'cooked_dish' && /^coop_dish_/.test(String(it.id ?? ''))) continue;
      let hit = false;
      if (category === 'cooked_dish') {
        const n = String(it.name ?? '').toLowerCase();
        const r = String(it.recipeId ?? '').toLowerCase();
        hit = n === nameQ || r === nameQ || n.includes(nameQ);
      } else if (category === 'specialty' || category === 'work_output') {
        hit = String(it.name ?? '').toLowerCase() === nameQ
          || String(it.catalogId ?? '').toLowerCase() === nameQ
          || String(it.id ?? '').toLowerCase() === nameQ;
      } else {
        const id = String(it.itemId ?? '').toLowerCase();
        hit = String(it.name ?? '').toLowerCase() === nameQ || id === nameQ || String(it.name ?? '').toLowerCase().includes(nameQ);
      }
      if (hit) candidates.push({ category, list, idx: i, item: it, field, sig: itemSignature(category, it) });
    }
  }
  if (!candidates.length) return null;
  const exact = candidates.filter((c) => (c.category === 'cooked_dish'
    ? (String(c.item.name ?? '').toLowerCase() === nameQ || String(c.item.recipeId ?? '').toLowerCase() === nameQ)
    : String(c.item.name ?? '').toLowerCase() === nameQ));
  const pool = exact.length ? exact : candidates;
  const sigs = new Set(pool.map((c) => c.sig));
  if (sigs.size > 1) {
    return { ...pool[0]!, ambiguous: `同名候选有 ${pool.length} 个不同实例（品质/单价/来源不同），请指定具体 itemId 重新选择。` };
  }
  const first = pool[0]!;
  return { category: first.category, list: first.list, idx: first.idx, item: first.item, field: first.field };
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

function restoreEscrowAsset(state: LifeState, payload: any, opId: string, incomingGift = false): { ok: boolean; reason?: string; itemName?: string } {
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
    else {
      // 防实例 ID 碰撞：两端可能各有同 ID 不同单价的食材，入库不得保留两条同 ID 记录。
      if (state.pantry.some((p) => p.id === clone.id)) {
        const base = `refund_${opId}_${clone.id}`.slice(0, 72);
        let nid = base;
        let seq = 1;
        while (state.pantry.some((p) => p.id === nid)) nid = `${base}_${seq++}`.slice(0, 80);
        clone.id = nid;
      }
      state.pantry.push(clone as PantryItem);
    }
    return { ok: true, itemName: String(clone.name ?? '食材') };
  }
  if (kind === 'specialty') {
    if (incomingGift) delete clone.giftedPhotoId; // 旧票可含源档的相册键，不能在本档按同名键找图。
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
    ...(Number.isFinite(Number(ticket.createdAtMs)) ? { createdAtMs: Number(ticket.createdAtMs) } : {}),
  };
}

/** 首次执行前校验该角色有效预占与完整不可变绑定；返回记录对象。 */
function validateExecutionPreauth(
  state: LifeState,
  ticket: CoopStageTicket,
  role: CoopExecutorRole,
  saveId: string,
  saveGen: number,
  today: string,
): { ok: true; rec: CoopPreauthRecord } | { ok: false; reason: string; code: string } {
  const s = ensureCoopCollections(state);
  const pk = String(ticket.preauthKey ?? ticket.preauthEnvelope?.preauthKey ?? '').trim();
  if (!pk) return { ok: false, reason: '首次执行缺少 preauthKey 绑定。', code: 'COOP_PREAUTH_REQUIRED' };
  if (s.duoCoopReleasedSealed[pk]) {
    return { ok: false, reason: '同键预占已永久释放封存（released_sealed），不可落资产或实工。', code: 'COOP_PREAUTH_RELEASED_SEALED' };
  }
  const preauthId = String(ticket.preauthId ?? '').trim();
  if (!preauthId) {
    return { ok: false, reason: '首次执行未携带已获肯定的 preauthId，禁止提前执行。', code: 'COOP_PREAUTH_REQUIRED' };
  }
  const rec = s.duoCoopPreauths[pk] as CoopPreauthRecord | undefined;
  if (!rec) {
    return { ok: false, reason: '未找到对应预占记录（预占未到或已失败），禁止首次执行。', code: 'COOP_PREAUTH_REQUIRED' };
  }
  if (rec.status !== 'ACTIVE') {
    return { ok: false, reason: '对应预占已释放/非 ACTIVE，禁止首次执行。', code: 'COOP_PREAUTH_RELEASED_SEALED' };
  }
  if (rec.charged) {
    return { ok: false, reason: '对应预占已被消费（重复执行），禁止再次落资产/实工。', code: 'COOP_PREAUTH_ALREADY_CHARGED' };
  }
  if (rec.role !== role) {
    return { ok: false, reason: `预占角色 ${rec.role} 与执行角色 ${role} 不一致。`, code: 'COOP_ROLE_MISMATCH' };
  }
  if (rec.preauthId !== preauthId) {
    return { ok: false, reason: '执行票 preauthId 与预占记录不一致。', code: 'COOP_PREAUTH_MISMATCH' };
  }
  const env = rec.envelope;
  if (ticket.preauthEnvelope && !sameEnvelope(env, ticket.preauthEnvelope)) {
    return { ok: false, reason: '执行票原始信封与预占记录不一致。', code: 'COOP_PREAUTH_MISMATCH' };
  }
  const actionType = String(ticket.actionType ?? '');
  if (actionType !== env.actionType
    || (ticket.paramsHash && ticket.paramsHash !== env.paramsHash)
    || (ticket.originHubUuid && ticket.originHubUuid !== env.originHubUuid)
    || (ticket.roomUuid && ticket.roomUuid !== env.roomUuid)
    || (ticket.roomGeneration !== undefined && Number(ticket.roomGeneration) !== env.roomGeneration)
    || (ticket.leaseId && ticket.leaseId !== env.leaseId)
    || (role === 'initiator' && (env.initiatorSaveId !== saveId || env.initiatorSaveGen !== saveGen))
    || (role === 'target' && (env.targetSaveId !== saveId || env.targetSaveGen !== saveGen))
  ) {
    return { ok: false, reason: '执行票与预占不可变绑定（动作/参数摘要/房间/租约/档代）不一致。', code: 'COOP_PREAUTH_MISMATCH' };
  }
  if (ticket.serviceDate && ticket.serviceDate !== env.originDateKey) {
    return { ok: false, reason: '执行票服务日与原预占授权日不一致。', code: 'COOP_PREAUTH_MISMATCH' };
  }
  if (env.originDateKey !== today) {
    return { ok: false, reason: `预占原日 ${env.originDateKey} 与当前服务日 ${today} 不一致，拒绝跨日首次执行。`, code: 'SERVICE_DATE_EXPIRED' };
  }
  if (rec.opId && rec.opId !== String(ticket.opId ?? '')) {
    return { ok: false, reason: `预占已绑定其它 opId（${rec.opId}），拒绝跨单复用。`, code: 'COOP_PREAUTH_MISMATCH' };
  }
  return { ok: true, rec };
}

function findPreauthByOpId(state: LifeState, opId: string): CoopPreauthRecord | null {
  const s = state as any;
  const list = Object.values(s.duoCoopPreauths ?? {}) as CoopPreauthRecord[];
  return list.find((p) => p && p.opId === opId) ?? null;
}

/** 第一次付费执行：严格按授权时冻结的金额/日桶消费预占；不再以处理时窗口作判断。 */
function consumeFrozenCoopAuthorization(
  state: LifeState,
  preauth: CoopPreauthRecord | null | undefined,
  expectedCents: number,
  nowMs: number,
): { ok: true } | { ok: false; reason: string; code: string } {
  const fr = preauth?.frozen;
  if (!preauth || !fr || typeof fr !== 'object') {
    return { ok: false, reason: '付费执行缺少授权时冻结的来源/金额/日桶记录，拒绝自主付费。', code: 'COOP_PREAUTH_UNPROVEN' };
  }
  if (fr.authorizedAmountCents !== expectedCents) {
    return { ok: false, reason: `授权冻结金额 ${fr.authorizedAmountCents} 分与实际应付 ${expectedCents} 分不一致。`, code: 'COOP_AMOUNT_MISMATCH' };
  }
  if (fr.idle) {
    const reservationId = fr.reservationId || preauth.reservationId;
    if (!reservationId || !fr.bucketDateKey) {
      return { ok: false, reason: '授权时处于闲暇窗口但缺少冻结预占/原日，拒绝扣款。', code: 'COOP_PREAUTH_UNPROVEN' };
    }
    const consumed = consumeCuriosityReservationCents(state as any, reservationId, expectedCents, nowMs);
    if (consumed !== expectedCents) {
      return { ok: false, reason: '授权冻结的闲暇预占已失效或不足，拒绝扣款。', code: 'CURIOSITY_GUARD_BLOCKED' };
    }
    fr.bucketedCents = consumed;
    fr.bucketDateKey = fr.bucketDateKey || undefined;
    fr.bucketRefunded = false;
  } else {
    fr.bucketedCents = 0;
  }
  return { ok: true };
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

  // 旧票可能不重发信封，仍按原预占的双人身份核验，避免同票号串领已决回执。
  const pk = String(ticket.preauthKey ?? ticket.preauthEnvelope?.preauthKey ?? '').trim();
  const bound = s.duoCoopPreauths[pk]?.envelope ?? ticket.preauthEnvelope;
  if (bound && (stage === 'preauth_spend' || stage === 'out' || stage === 'in')) {
    const executorId = role === 'initiator' ? bound.initiatorDuoId : bound.targetDuoId;
    const env = ticket.preauthEnvelope;
    if ((ex.executorDuoId && ex.executorDuoId !== executorId)
        || (env && (env.initiatorDuoId !== bound.initiatorDuoId || env.targetDuoId !== bound.targetDuoId))) {
      const reason = '执行者或协作对象与原授权身份不符。';
      const code = 'COOP_PREAUTH_MISMATCH';
      return { ok: false, receipt: makeRejectReceipt(state, ticket, ctx, reason, { code }), outcome: 'rejected', businessRejected: true, reason, code };
    }
  }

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
      sealProof: ticket.sealProof,
      preauthId: ticket.preauthId,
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

  // 7) 首次执行前：有效活跃租约 + 该角色有效预占与完整不可变绑定（退租后 refund/reward/cancel 等合法清算仍可用）
  let execPreauth: CoopPreauthRecord | null = null;
  if (stage === 'out' || stage === 'in') {
    const execRole: CoopExecutorRole = stage === 'out' ? 'initiator' : 'target';
    const leaseId = String(ticket.leaseId ?? bound?.leaseId ?? '').trim();
    const lv = coopLeaseValidity(state, {
      leaseId,
      selfDuoId: execRole === 'initiator' ? bound?.initiatorDuoId : bound?.targetDuoId,
      peerDuoId: execRole === 'initiator' ? bound?.targetDuoId : bound?.initiatorDuoId,
      nowMs,
    });
    if (!lv.ok) {
      // 失效/过期/不匹配租约属于未证实状态，不发车也不写永久业务拒收决定（合法租约恢复后可重投）。
      // 本地已确切收到退租/失效证据时保留正常拒绝路径，不被权威库未知态误判成待恢复。
      if (backup) restoreStateInPlace(state, backup);
      stateRef = state;
      const rec = ticketBaseReceipt(ticket, ctx, 'rejected', { reason: lv.reason, code: lv.code });
      pushReceipt(state, rec);
      return { ok: false, receipt: rec, outcome: 'rejected', businessRejected: false, reason: lv.reason, code: lv.code };
    }
    const authLease = ctx.authoritativeHubLease;
    if (authLease && authLease.leaseId === leaseId && authLease.status !== 'ACTIVE') {
      if (backup) restoreStateInPlace(state, backup);
      stateRef = state;
      const unreadable = authLease.status === 'UNREADABLE';
      throw new CoopAuthoritativeLeaseHold(unreadable
        ? '当前同库租约状态未能确认（缺当前库登记/缺 shared_leases 表/库不可读），无法确认共享租约 ' + leaseId + ' 为 ACTIVE，暂停首次执行、不落资产/不实扣、不推进 ACK；请更新或恢复当前同库后重试，原票保留。'
        : 'Hub 权威租约 ' + leaseId + ' 状态为 ' + authLease.status + '（非 ACTIVE），暂停首次执行，不落资产/不实扣、不推进 ACK。');
    }
    const pv = validateExecutionPreauth(state, ticket, execRole, saveId, saveGen, today);
    if (!pv.ok) {
      // 未证实/未到/已释放/角色不符：不落资产或实工，也不写永久业务拒收决定（避免污染后续合法重投）
      stateRef = state;
      const rec = ticketBaseReceipt(ticket, ctx, 'rejected', { reason: pv.reason, code: pv.code });
      pushReceipt(state, rec);
      return { ok: false, receipt: rec, outcome: 'rejected', businessRejected: false, reason: pv.reason, code: pv.code };
    }
    execPreauth = pv.rec;
  }
  let businessResult: { ok: boolean; reason?: string; code?: string; meta?: Record<string, unknown>; workDoneCount?: number; status?: string; rollback?: boolean } = { ok: true };
  const params = (ticket.params ?? {}) as Record<string, any>;
  try {
    if (stage === 'out') {
      const actionType = String(ticket.actionType ?? '') as CoopActionType;
      const matchedPreauth = execPreauth;
      if (false) {
        // 旧内联租约校验已由上方统一守卫替代
      } else if (actionType === 'share_meal') {
        const dishName = String(params.dishName ?? '').trim().toLowerCase();
        const itemId = String(params.itemId ?? '').trim().toLowerCase();
        if (!dishName && !itemId) {
          businessResult = { ok: false, reason: '拼桌缺少成品菜名。', code: 'COOP_INVALID_PARAMS', rollback: true };
        } else if (ctx.cityName && state.sharedLease?.townName && normCityName(ctx.cityName) !== normCityName(state.sharedLease.townName)) {
          businessResult = { ok: false, reason: '拼桌发起方当前所在地与合租城市不一致，拒绝。', code: 'COOP_CITY_MISMATCH', rollback: true };
        } else {
          const dishes = state.cookedDishes ?? [];
          let idx = -1;
          if (itemId) {
            // 显式 itemId 只允许实例 ID 精确命中，绝不回退按菜名扣同名新品。
            idx = dishes.findIndex((d) => d.qty > 0 && !/^coop_dish_/.test(d.id) && d.id.toLowerCase() === itemId);
          } else {
            const hits: number[] = [];
            for (let i = 0; i < dishes.length; i += 1) {
              const d = dishes[i]!;
              if (d.qty <= 0 || /^coop_dish_/.test(d.id)) continue;
              if (d.name.toLowerCase() === dishName || d.recipeId.toLowerCase() === dishName) hits.push(i);
            }
            let pool = hits;
            if (!pool.length) {
              for (let i = 0; i < dishes.length; i += 1) {
                const d = dishes[i]!;
                if (d.qty <= 0 || /^coop_dish_/.test(d.id)) continue;
                if (d.name.toLowerCase().includes(dishName)) pool.push(i);
              }
            }
            if (pool.length === 1) idx = pool[0]!;
            else if (pool.length > 1) {
              const sigs = new Set(pool.map((i) => itemSignature('cooked_dish', dishes[i]!)));
              if (sigs.size > 1) {
                businessResult = { ok: false, reason: '同名成品菜有多个不同实例（品质/单价/菜谱不同），请指定 itemId 重新选择。', code: 'COOP_DISH_AMBIGUOUS', rollback: true };
              } else idx = pool[0]!;
            }
          }
          const picked = idx >= 0 ? dishes[idx]! : null;
          if (businessResult.ok === false) {
            // already decided ambiguous
          } else if (!picked) businessResult = { ok: false, reason: '成品菜格里找不到要分享的这道菜。', code: 'COOP_DISH_NOT_FOUND', rollback: true };
          else if (picked.blueprint) {
            businessResult = { ok: false, reason: '自创图纸成品仅供本地自用，不能拼桌。', code: 'COOP_DISH_NOT_SHAREABLE', rollback: true };
          } else if (picked.recipeId === 'fest_whole_fish_surplus' || /^coop_dish_/.test(picked.id)) {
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
          const fr = consumeFrozenCoopAuthorization(state, matchedPreauth, COOP_MEDICINE_PRICE_CENTS, nowMs);
          if (!fr.ok) businessResult = { ok: false, reason: fr.reason, code: fr.code, rollback: true };
          if (businessResult.ok) {
            if (Math.max(0, Number(state.money.ownCash ?? 0)) + 1e-9 < amountYuan) {
              businessResult = { ok: false, reason: '自有资金不足 28 元药费（严禁动用零花钱）。', code: 'COOP_INSUFFICIENT_OWN_CASH', rollback: true };
            } else {
              const deb = debitWallet(state, { amount: amountYuan, scope: 'own_only', countAsSpent: true });
              if (!deb.ok) businessResult = { ok: false, reason: '自有资金不足 28 元药费。', code: 'COOP_INSUFFICIENT_OWN_CASH', rollback: true };
              else {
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
            if (itemId) {
              idx = dishes.findIndex((d) => d.qty > 0 && COOP_WARM_SOUP_RECIPE_IDS.has(d.recipeId) && !/^coop_dish_/.test(d.id) && d.id.toLowerCase() === itemId);
            } else {
              const hits: number[] = [];
              for (let i = 0; i < dishes.length; i += 1) {
                const d = dishes[i]!;
                if (d.qty <= 0 || !COOP_WARM_SOUP_RECIPE_IDS.has(d.recipeId) || /^coop_dish_/.test(d.id)) continue;
                if (d.name.toLowerCase() === dishName || d.recipeId.toLowerCase() === dishName) hits.push(i);
              }
              let pool = hits;
              if (!pool.length) {
                for (let i = 0; i < dishes.length; i += 1) {
                  const d = dishes[i]!;
                  if (d.qty <= 0 || !COOP_WARM_SOUP_RECIPE_IDS.has(d.recipeId) || /^coop_dish_/.test(d.id)) continue;
                  if (d.name.toLowerCase().includes(dishName)) pool.push(i);
                }
              }
              if (pool.length === 1) idx = pool[0]!;
              else if (pool.length > 1) {
                const sigs = new Set(pool.map((i) => itemSignature('cooked_dish', dishes[i]!)));
                if (sigs.size > 1) businessResult = { ok: false, reason: '同名热汤有多个不同实例，请指定 itemId 重新选择。', code: 'COOP_DISH_AMBIGUOUS', rollback: true };
                else idx = pool[0]!;
              }
            }
            if (!businessResult.ok) {
              // ambiguous already set
            } else if (idx < 0) businessResult = { ok: false, reason: '没有符合热汤白名单的成品菜可端去照料。', code: 'COOP_SOUP_NOT_FOUND', rollback: true };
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
            const fr = consumeFrozenCoopAuthorization(state, matchedPreauth, rawAmt * 100, nowMs);
            if (!fr.ok) businessResult = { ok: false, reason: fr.reason, code: fr.code, rollback: true };
            if (businessResult.ok) {
              const deb = debitWallet(state, { amount: rawAmt, scope: 'own_only', countAsSpent: true });
              if (!deb.ok) businessResult = { ok: false, reason: '自有资金不足，赠礼未扣款。', code: 'COOP_INSUFFICIENT_OWN_CASH', rollback: true };
              else {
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
          const block = slot ? (slot.ambiguous || isGiftableOwnedItem(state, slot.item, slot.category)) : '找不到可赠送的物品。';
          if (!slot || block) {
            businessResult = {
              ok: false,
              reason: block || '找不到可赠送的物品。',
              code: slot?.ambiguous ? 'COOP_GIFT_ITEM_AMBIGUOUS' : 'COOP_GIFT_ITEM_INVALID',
              rollback: true,
            };
          } else {
            const clone = cloneAndSplitOne(slot.list, slot.idx, slot.field);
            if (!clone) businessResult = { ok: false, reason: '物品拆份失败。', code: 'COOP_GIFT_SPLIT_FAILED', rollback: true };
            else {
              // 原件留在本档供退款；跨档交割与摘要只使用去掉本地照片引用的副本。
              const item = { ...clone };
              if (slot.category === 'specialty') delete item.giftedPhotoId;
              const escrowPayload: Record<string, unknown> = { kind: slot.category, item };
              const digest = coopEscrowDigest(escrowPayload);
              s.duoCoopEscrow[opId] = {
                opId, category: slot.category, nativeField: slot.field, id: String(clone.id ?? ''),
                item: clone, escrowPayload, escrowDigest: digest,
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
        } else if ((() => {
          const srcCity = String(params.city ?? params.sourceCity ?? params.senderCity ?? params.originCity ?? '').trim();
          if (srcCity) return Boolean(ctx.cityName && normCityName(srcCity) !== normCityName(ctx.cityName));
          return Boolean(state.sharedLease?.townName && ctx.cityName && normCityName(state.sharedLease.townName) !== normCityName(ctx.cityName));
        })()) {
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
          const socialEligible = (s.duoCoopSocialMeals ?? []).filter((x: any) => x.dateKey === today).length < 2;
          const ate = applyEatCookedDish(state, String(dish.name ?? ''), now, {
            exactDishId: coopDishId,
            atHome: true,
            noAutoFinish: true,
            dateKey: today,
            ...(socialEligible ? { coopMealSocial: { opId, dateKey: today } } : {}),
          });
          if (!ate.ok) {
            businessResult = { ok: false, reason: ate.reason ?? '拼桌进食失败。', code: 'COOP_MEAL_FAILED', rollback: true };
          } else {
            // 每日拼桌社交上限 2 次：社交奖励在完食时由 state.advance 结算（第 3 餐照常吃但不加社交）。
            businessResult = {
              ok: true,
              meta: {
                escrowDigest: ticket.escrowDigest ?? null,
                escrowPayload: ticket.escrowPayload ?? null,
                targetProof: {
                  kind: 'coop_meal_started', dishId: coopDishId, dishName: dish.name,
                  minutes: ate.minutes ?? 20, socialAdded: socialEligible ? 4 : 0, socialDeferred: socialEligible,
                },
              },
            };
          }
        }
      } else if (actionType === 'care_sick') {
        const expectedEpisode = String(params.expectedSickEpisodeId ?? params.sickEpisodeId ?? '').trim();
        const curEpisode = sickEpisodeIdOf(state, now);
        if (!curEpisode) {
          businessResult = { ok: false, reason: '目标当前没有活跃的生病病次，照料失效拒收。', code: 'COOP_NOT_SICK', rollback: true };
        } else if (!expectedEpisode) {
          businessResult = { ok: false, reason: '照料执行缺少期望病次 expectedSickEpisodeId，拒绝新执行。', code: 'COOP_SICK_EPISODE_MISSING', rollback: true };
        } else if (expectedEpisode !== curEpisode) {
          businessResult = { ok: false, reason: `病次不匹配（期望 ${expectedEpisode}，当前 ${curEpisode}），换病/痊愈后拒收。`, code: 'COOP_SICK_EPISODE_MISMATCH', rollback: true };
        } else {
          const serviceToday = today;
          const sc = state.sickCare;
          if (sc?.dayKey === serviceToday && sc.count >= 1) {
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
              dayKey: serviceToday,
              count: (state.sickCare?.dayKey === serviceToday ? state.sickCare.count : 0) + 1,
              history: [...(state.sickCare?.history ?? []), historyItem].slice(-20),
            };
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
          const restored = restoreEscrowAsset(state, srcPayload, opId, true);
          if (!restored.ok) businessResult = { ok: false, reason: restored.reason ?? '实物入库失败。', code: 'COOP_GIFT_RESTORE_FAILED', rollback: true };
          else {
            recordCoopGiftFlavor(state, opId, { kind: 'item', itemName: restored.itemName, at: now });
            const matchedTarget = findMatchingPreauth(state, ticket, 'target', saveId, saveGen);
            if (matchedTarget) { matchedTarget.opId = opId; matchedTarget.charged = true; matchedTarget.updatedAtMs = nowMs; }
            businessResult = { ok: true, meta: { escrowDigest: ticket.escrowDigest ?? null, targetProof: { kind: 'gift_item', itemName: restored.itemName } } };
          }
        }
      } else if (actionType === 'help_farm') {
        const srcCity = String(params.city ?? params.sourceCity ?? params.senderCity ?? params.originCity ?? '').trim();
        const srcUnavailable = params.sourceAtHome === false || params.sourceAwake === false || params.initiatorSleeping === true || params.initiatorAtHome === false;
        if (isAsleep(state, now) || isBusy(state, now)) {
          businessResult = { ok: false, reason: '目标正在忙/睡眠，无法代浇菜地。', code: 'COOP_TARGET_BUSY', rollback: true };
        } else if (ctx.atHome !== true) {
          businessResult = { ok: false, reason: '目标不在家，拒绝代浇菜地。', code: 'COOP_NOT_AT_HOME', rollback: true };
        } else if (srcUnavailable) {
          businessResult = { ok: false, reason: '发起方当前不满足清醒居家，拒绝代浇菜地。', code: 'COOP_SOURCE_UNAVAILABLE', rollback: true };
        } else if ((srcCity && ctx.cityName && normCityName(srcCity) !== normCityName(ctx.cityName))
          || (state.sharedLease?.townName && ctx.cityName && normCityName(state.sharedLease.townName) !== normCityName(ctx.cityName))) {
          businessResult = { ok: false, reason: '互助双方不在同一城市，拒绝代浇菜地。', code: 'COOP_CITY_MISMATCH', rollback: true };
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
        const strictHome = ctx.strictHome !== false && ctx.atHome === true;
        const srcCity = String(params.city ?? params.sourceCity ?? params.senderCity ?? params.originCity ?? '').trim();
        if (ctx.companionEnabled === false) {
          businessResult = { ok: false, reason: '伴宠模块已关闭，拒绝代照宠物。', code: 'COOP_COMPANION_DISABLED', rollback: true };
        } else if (isAsleep(state, now) || isBusy(state, now)) {
          businessResult = { ok: false, reason: '目标正在忙/睡眠，无法代照宠物。', code: 'COOP_TARGET_BUSY', rollback: true };
        } else if (ctx.atHome !== true) {
          businessResult = { ok: false, reason: '目标不在家，拒绝代照宠物。', code: 'COOP_NOT_AT_HOME', rollback: true };
        } else if ((srcCity && ctx.cityName && normCityName(srcCity) !== normCityName(ctx.cityName))
          || (state.sharedLease?.townName && ctx.cityName && normCityName(state.sharedLease.townName) !== normCityName(ctx.cityName))) {
          businessResult = { ok: false, reason: '互助双方不在同一城市，拒绝代照宠物。', code: 'COOP_CITY_MISMATCH', rollback: true };
        } else if (!owned.length) {
          businessResult = { ok: false, reason: '目标没有居家宠物可代照。', code: 'COOP_NO_PETS', rollback: true };
        } else if (petsState?.boarding?.active || !strictHome || petSitterTakeover(state, ctx.journey as any, nowMs)) {
          businessResult = { ok: false, reason: '外出托管/非居家/已接管状态，拒绝代照宠。', code: 'COOP_PET_TAKEOVER', rollback: true };
        } else {
          const day = today;
          const cared: Array<{ id: string; name: string; fed: boolean; played: boolean; downgraded?: boolean }> = [];
          for (const pet of owned) {
            const careKey = `${pet.id}:${day}`;
            // 同一只宠物同一服务日只允许一次代照实工（缺粮降级陪玩后再次下工不重复计工/发奖）。
            if (state.duoCoopPetCare?.[careKey]) continue;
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
              state.duoCoopPetCare![careKey] = { opId, petId: pet.id, day, fed, played, downgraded, atMs: nowMs };
              cared.push({ id: pet.id, name: pet.name, fed, played, ...(downgraded ? { downgraded: true } : {}) });
            }
          }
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
      if (!escrow) {
        businessResult = { ok: false, reason: '找不到本机原托管记录，拒绝无凭据退款（票面载荷不能凭空造资产）。', code: 'COOP_ESCROW_MISSING', rollback: true };
      } else if (expectedDigest && escrow.escrowDigest && expectedDigest !== escrow.escrowDigest) {
        businessResult = { ok: false, reason: '退款摘要与托管摘要不一致，拒绝退款。', code: 'COOP_ESCROW_DIGEST_MISMATCH', rollback: true };
      } else {
        const payload = escrow.escrowPayload ?? ticket.escrowPayload;
        const original = escrow.category === 'specialty' && escrow.item ? { ...payload, item: escrow.item } : payload;
        const restored = restoreEscrowAsset(state, original, opId);
        if (!restored.ok) businessResult = { ok: false, reason: restored.reason ?? '退款资产还原失败。', code: 'COOP_REFUND_RESTORE_FAILED', rollback: true };
        else {
          // 仅对本单原桶实际消费金额幂等冲正；未入桶（非闲暇窗/无该单实际消费）绝不减原日桶。
          const pre = findPreauthByOpId(state, opId);
          if (pre && payload?.kind === 'money' && !pre.frozen?.bucketRefunded) {
            const f = pre.frozen;
            const cents = Math.max(0, Math.round(Number(f?.bucketedCents) || 0));
            if (f && f.idle && cents > 0) {
              const bucketDate = f.bucketDateKey || pre.envelope.originDateKey;
              refundCuriositySpendCents(state as any, bucketDate, cents);
            }
            if (f) { f.bucketRefunded = true; f.bucketedCents = 0; }
            pre.refunded = true;
            if (pre.reservationId) {
              releaseCuriosityReservation(state as any, pre.reservationId, nowMs);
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

  // 首次 out/in 成功才把预占记为已消费并绑定 opId（失败回滚路径已恢复原预占）。
  if ((stage === 'out' || stage === 'in') && execPreauth) {
    if (!execPreauth.opId || execPreauth.opId === opId) {
      execPreauth.opId = opId;
      execPreauth.charged = true;
      execPreauth.updatedAtMs = nowMs;
    }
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
  hubUuid?: string;
  hubMeta?: Record<string, unknown>;
  tickets: CoopStageTicket[];
  ackedTicketIds: string[];
  ackedSeqs: number[];
  ackedReceipts: Array<{ ticketId: string; receiptSeq?: number | null }>;
  reconcileHold: boolean;
  reconcileHoldReason?: string;
  effectiveFloor?: number;
  /** 可选：执行端 Duo 已同步的权威共享租约投影（仅文件桥首执行复核，缺省兼容旧档）。 */
  leaseStatus?: string;
  leaseId?: string;
  leaseUpdatedAtMs?: number;
  leaseHubUuid?: string;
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
    const ackedReceipts = Array.isArray(raw.ackedReceipts)
      ? raw.ackedReceipts.filter((x: any) => x && typeof x === 'object' && typeof x.ticketId === 'string').map((x: any) => ({
          ticketId: String(x.ticketId),
          ...(Number.isFinite(Number(x.receiptSeq)) && Number(x.receiptSeq) > 0 ? { receiptSeq: Number(x.receiptSeq) } : { receiptSeq: null }),
        }))
      : [];
    return {
      ...(typeof raw.hubUuid === 'string' && raw.hubUuid.trim() ? { hubUuid: raw.hubUuid.trim() } : {}),
      ...(raw.hubMeta && typeof raw.hubMeta === 'object' ? { hubMeta: raw.hubMeta } : {}),
      tickets,
      ackedTicketIds,
      ackedSeqs,
      ackedReceipts,
      reconcileHold: raw.reconcileHold === true,
      ...(typeof raw.reconcileHoldReason === 'string' ? { reconcileHoldReason: raw.reconcileHoldReason } : {}),
      ...(Number.isFinite(Number(raw.effectiveFloor)) ? { effectiveFloor: Number(raw.effectiveFloor) } : {}),
      ...(typeof raw.leaseStatus === 'string' ? { leaseStatus: raw.leaseStatus.trim().slice(0, 40) } : {}),
      ...(typeof raw.leaseId === 'string' ? { leaseId: raw.leaseId.trim().slice(0, 160) } : {}),
      ...(Number.isFinite(Number(raw.leaseUpdatedAtMs)) && Number(raw.leaseUpdatedAtMs) > 0 ? { leaseUpdatedAtMs: Number(raw.leaseUpdatedAtMs) } : {}),
      ...(typeof raw.leaseHubUuid === 'string' ? { leaseHubUuid: raw.leaseHubUuid.trim().slice(0, 160) } : {}),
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

function atomicWriteReplace(file: string, content: string): boolean {
  const tmp = `${file}.tmp-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    writeFileSync(tmp, content, 'utf8');
    // 直接 rename 覆盖：失败时旧文件保持完整（绝不先删旧文件再改名）。
    renameSync(tmp, file);
    return true;
  } catch {
    try { if (existsSync(tmp)) rmSync(tmp, { force: true }); } catch { /* ignore */ }
    return false;
  }
}

/** 当前主档权威序号与隔离状态（供对外发布，绝不以 outbox 历史最大值代替）。 */
export function coopMainSaveView(state: LifeState, dataDir?: string): {
  saveInstanceId: string;
  saveGeneration: number;
  stateSeq: number;
  quarantined: boolean;
  quarantineReason?: string;
  repairPending: boolean;
} {
  const id = coopSaveIdentity(state, dataDir);
  const s = state as any;
  const q = s.duoCoopQuarantine;
  return {
    saveInstanceId: id.saveInstanceId,
    saveGeneration: id.saveGeneration,
    stateSeq: Math.max(0, Math.floor(Number(s.duoCoopStateSeq) || 0)),
    quarantined: Boolean(q && typeof q === 'object'),
    ...(q && typeof q === 'object' && q.reason ? { quarantineReason: String(q.reason) } : {}),
    repairPending: s.duoCoopGuardRepairPending === true,
  };
}

export function writeDuoCoopGuardFile(dataDir: string, state: LifeState, nowMs = Date.now()): string | null {
  if (!dataDir) return null;
  try {
    const id = coopSaveIdentity(state, dataDir);
    const s = state as any;
    const actualSeq = Math.max(0, Math.floor(Number(s.duoCoopStateSeq) || 0));
    const prev = readDuoCoopGuardFile(dataDir);
    if (prev && prev.saveInstanceId === id.saveInstanceId && prev.saveGeneration === id.saveGeneration && prev.stateSeq > actualSeq) {
      s.duoCoopQuarantine = {
        reason: `写 guard 前发现主档序号低于既有 guard（stateSeq=${actualSeq} < guard=${prev.stateSeq}）`,
        atMs: nowMs,
        detail: 'BACKUP_ROLLBACK_QUARANTINE',
      };
    }
    const q = s.duoCoopQuarantine;
    const payload = {
      protocolVersion: COOP_PROTOCOL_VERSION,
      schemaVersion: COOP_SCHEMA_VERSION,
      saveInstanceId: id.saveInstanceId,
      saveGeneration: id.saveGeneration,
      stateSeq: actualSeq,
      ...(prev && prev.saveInstanceId === id.saveInstanceId && prev.saveGeneration === id.saveGeneration && prev.stateSeq > actualSeq
        ? { observedHigherGuardSeq: prev.stateSeq }
        : {}),
      ...(q && typeof q === 'object' ? { quarantined: true, quarantineReason: String((q as any).reason ?? '') } : {}),
      updatedAtMs: nowMs,
    };
    mkdirSync(dataDir, { recursive: true });
    const fp = join(dataDir, COOP_GUARD_FILE);
    if (!atomicWriteReplace(fp, JSON.stringify(payload, null, 2))) {
      s.duoCoopGuardRepairPending = true;
      return null;
    }
    if (s.duoCoopGuardRepairPending === true) s.duoCoopGuardRepairPending = false;
    return fp;
  } catch {
    try { (state as any).duoCoopGuardRepairPending = true; } catch { /* ignore */ }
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
    const actualSeq = Math.max(0, Math.floor(Number(s.duoCoopStateSeq) || 0));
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
    // 绝不保留历史 receipts 文件里的旧高水位：只写当前主档权威序号。
    const payload = {
      protocolVersion: COOP_PROTOCOL_VERSION,
      schemaVersion: COOP_SCHEMA_VERSION,
      updatedAtMs: nowMs,
      saveInstanceId: id.saveInstanceId,
      saveGeneration: id.saveGeneration,
      stateSeq: actualSeq,
      ...(s.duoCoopQuarantine && typeof s.duoCoopQuarantine === 'object' ? { quarantined: true, quarantineReason: String((s.duoCoopQuarantine as any).reason ?? '') } : {}),
      receipts,
    };
    mkdirSync(dataDir, { recursive: true });
    const fp = join(dataDir, COOP_RECEIPTS_FILE);
    if (!atomicWriteReplace(fp, JSON.stringify(payload, null, 2))) return null;
    return fp;
  } catch {
    return null;
  }
}

/**
 * 三方水位核对：stateSeq vs guard 文件 vs receipts 文件 vs hubSeenMaxSeq / actions 下界。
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
  const floor = Number(opts?.actionsFile?.effectiveFloor);
  if (Number.isFinite(floor) && floor > localSeq) {
    s.duoCoopQuarantine = {
      reason: `主档序号低于 Hub actions 下界（stateSeq=${localSeq} < effectiveFloor=${floor}）`,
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

/** 从最新权威 actions/hold 中收集相关存档键：本档 + 各执行票的来源/目标/执行者档代。 */
function collectCoopActionSaveKeys(
  id: { saveInstanceId: string; saveGeneration: number },
  tickets: readonly any[],
): Set<string> {
  const keys = new Set<string>();
  const add = (sid: unknown, gen: unknown) => {
    const s = typeof sid === 'string' ? sid.trim() : '';
    const g = Number(gen);
    if (s && Number.isFinite(g) && g >= 1) keys.add(`${s}:${Math.floor(g)}`);
  };
  add(id.saveInstanceId, id.saveGeneration);
  for (const t of tickets) {
    if (!t || typeof t !== 'object') continue;
    const ex = t.executor && typeof t.executor === 'object' ? t.executor : {};
    add(ex.executorSaveId, ex.executorSaveGen);
    const env = t.preauthEnvelope && typeof t.preauthEnvelope === 'object' ? t.preauthEnvelope : {};
    add(env.initiatorSaveId, env.initiatorSaveGen);
    add(env.targetSaveId, env.targetSaveGen);
    add(t.initiatorSaveId, t.initiatorSaveGen);
    add(t.targetSaveId, t.targetSaveGen);
  }
  return keys;
}

/** 从 duo-coop-save-floors.json 解析当前权威 Hub 的本地只读 SQLite 目录（按 hubUuid 限定当前 Hub）。 */
function authorityHubDirsFromFloors(dataDir: string, currentHubUuid?: string): string[] {
  try {
    const floorsPath = join(dataDir, 'duo-coop-save-floors.json');
    if (!existsSync(floorsPath)) return [];
    const raw = JSON.parse(readFileSync(floorsPath, 'utf8')) as any;
    const hubEntries: Array<{ dir: string; uuid: string }> = [];
    let hasUuid = false;
    const saves = raw?.saves && typeof raw.saves === 'object' && !Array.isArray(raw.saves) ? raw.saves : null;
    if (!saves) return [];
    for (const rec of Object.values(saves)) {
      const hubs = rec && typeof rec === 'object' && (rec as any).hubs && typeof (rec as any).hubs === 'object' ? (rec as any).hubs : null;
      if (!hubs) continue;
      for (const [mapUuid, h] of Object.entries(hubs)) {
        if (!h || typeof h !== 'object') continue;
        const dir = typeof (h as any).hubDir === 'string' ? String((h as any).hubDir).trim() : '';
        const uuid = typeof (h as any).hubUuid === 'string' && (h as any).hubUuid.trim()
          ? String((h as any).hubUuid).trim()
          : String(mapUuid || '').trim();
        if (!uuid) continue;
        if (!hubEntries.some((x) => x.uuid === uuid)) {
          hasUuid = true;
          hubEntries.push({ dir, uuid });
        }
      }
    }
    const wantedUuid = String(currentHubUuid || '').trim();
    // 只核当前连接/权威 actions 所属 Hub：换库残留的旧库隔离不得阻塞已返回的原库；
    // 当前 Hub 的真实隔离仍严格阻断，绝不清空或忽略。
    return (wantedUuid && hasUuid
      ? hubEntries.filter((x) => x.uuid === wantedUuid).map((x) => x.dir)
      : hubEntries.map((x) => x.dir)
    ).filter((dir, i, arr) => dir && arr.indexOf(dir) === i);
  } catch {
    return [];
  }
}

/** 首次执行前读取当前权威 Hub 的 shared_leases：票租约已不在 ACTIVE 时冻结 out/in，不落资产/不实扣。 */
function evaluateFreshHubLeaseInactive(
  dataDir: string,
  ticket: any,
  currentHubUuid?: string,
): { leaseId: string; status: string } | null {
  const stage = String(ticket?.stage ?? '');
  if (stage !== 'out' && stage !== 'in') return null;
  const leaseId = String(ticket?.leaseId ?? ticket?.preauthEnvelope?.leaseId ?? '').trim();
  // 旧版无协作/无租约票据不扩拦；v2.4 租约票首次收付必须能从当前同库确认 ACTIVE。
  if (!leaseId) return null;
  const unconfirmed = (): { leaseId: string; status: string } => ({ leaseId, status: 'UNREADABLE' });
  try {
    const hubDirs = authorityHubDirsFromFloors(dataDir, currentHubUuid);
    // 缺当前库登记/当前 Hub 目录：不能由旧 actions/lease 文件推断仍 ACTIVE。
    if (!hubDirs.length) return unconfirmed();
    const sqliteMod = (process as unknown as { getBuiltinModule?: (n: string) => any }).getBuiltinModule?.('node:sqlite');
    const DatabaseSync = sqliteMod?.DatabaseSync;
    if (typeof DatabaseSync !== 'function') return unconfirmed();
    let unreadable = false;
    for (const hubDir of hubDirs) {
      const dbPath = join(hubDir, 'duo-hub.sqlite');
      // 已登记当前权威库路径暂失（目录改名/未挂载等）：无法确认租约 ACTIVE，保留原票暂停重试。
      if (!existsSync(dbPath)) { unreadable = true; continue; }
      let db: any = null;
      try {
        db = new DatabaseSync(dbPath, { readOnly: true });
        let status = '';
        try {
          const row = db.prepare('SELECT status FROM shared_leases WHERE lease_id = ?').get(leaseId) as any;
          status = row && typeof row.status === 'string' ? row.status : '';
        } catch {
          // 空库缺 shared_leases 表等同样属于无法确认当前同库 ACTIVE，不再按旧兼容放行。
          unreadable = true;
          continue;
        }
        if (status && status !== 'ACTIVE') return { leaseId, status };
        if (!status) unreadable = true;
      } catch { /* 暂时不可读（SQLITE_CANTOPEN/BUSY 等）：原票保留暂停重试 */ unreadable = true; }
      finally {
        try { db?.close?.(); } catch { /* ignore */ }
      }
    }
    return unreadable ? unconfirmed() : null;
  } catch {
    return unconfirmed();
  }
}

class CoopAuthoritativeLeaseHold extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'CoopAuthoritativeLeaseHold';
  }
}

/**
 * 执行前新鲜隔离核验：Duo 的本地 actions 文件可能尚未在下一次同步写回 hold，
 * Life 从 duo-coop-save-floors.json 的 hubDir 只读打开本地 Hub SQLite，核对相关存档是否存在
 * duo_coop_save_holds（隔离）或 Hub 水位下界领先，读到即冻结不执行、不推进 ACK。
 * 读不到/旧环境无该文件时不做额外阻断（由 actions/guard 既有核对负责）。
 */
function evaluateFreshHubCoopHold(
  dataDir: string,
  id: { saveInstanceId: string; saveGeneration: number },
  tickets: readonly any[],
  localSeq: number,
  currentHubUuid?: string,
): { hold: boolean; reason?: string } {
  try {
    const hubDirs = authorityHubDirsFromFloors(dataDir, currentHubUuid);
    if (!hubDirs.length) return { hold: false };
    const keys = collectCoopActionSaveKeys(id, tickets);
    const ownKey = `${id.saveInstanceId}:${id.saveGeneration}`;
    const sqliteMod = (process as unknown as { getBuiltinModule?: (n: string) => any }).getBuiltinModule?.('node:sqlite');
    const DatabaseSync = sqliteMod?.DatabaseSync;
    if (typeof DatabaseSync !== 'function') return { hold: false };
    for (const hubDir of hubDirs) {
      const dbPath = join(hubDir, 'duo-hub.sqlite');
      if (!existsSync(dbPath)) continue;
      let db: any = null;
      try {
        db = new DatabaseSync(dbPath, { readOnly: true });
        try {
          const rows = db.prepare('SELECT save_instance_id, save_generation, kind, reason FROM duo_coop_save_holds').all() as any[];
          for (const row of rows) {
            const key = `${String(row?.save_instance_id ?? '')}:${Number(row?.save_generation) || 0}`;
            if (!keys.has(key)) continue;
            const kind = String(row?.kind ?? 'hold');
            const why = typeof row?.reason === 'string' && row.reason ? `：${row.reason}` : '';
            return { hold: true, reason: `Hub 对相关存档 ${key} 处于对账隔离（${kind}${why}），暂停首次执行与确认。` };
          }
        } catch { /* 旧库无 holds 表：忽略 */ }
        try {
          const floorRows = db.prepare(
            'SELECT save_instance_id, save_generation, MAX(MAX(min_receipt_seq, pending_floor_seq)) AS m FROM duo_coop_save_floors GROUP BY save_instance_id, save_generation',
          ).all() as any[];
          for (const row of floorRows) {
            const key = `${String(row?.save_instance_id ?? '')}:${Number(row?.save_generation) || 0}`;
            const floor = Number(row?.m) || 0;
            if (key === ownKey && floor > localSeq) {
              return { hold: true, reason: `Hub 权威水位下界（${floor}）高于本档序号（${localSeq}），暂停首次执行与确认。` };
            }
          }
        } catch { /* 旧库无 floors 表：忽略 */ }
      } catch { /* 读不到/被锁：由既有守卫兜底 */ }
      finally {
        try { db?.close?.(); } catch { /* ignore */ }
      }
    }
    return { hold: false };
  } catch {
    return { hold: false };
  }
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
  if (!actions) {
    // 即使没有 actions 文件，只要本机 guard/receipts/水位出现回退/错代，也必须隔离并停止发布。
    const ge = evaluateLifeCoopGuard(state, dataDir, { actionsFile: null });
    if (ge.hold) {
      return {
        changed: Boolean(ge.quarantined), processed: 0, hold: true,
        reason: ge.reason, receipts: [], actionsFound: false,
      };
    }
    return { changed: false, processed: 0, hold: false, receipts: [], actionsFound: false };
  }
  // 水位/隔离核对先于一切 ACK：隔离或 hold 时零 ACK、零执行。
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
  // 执行/确认前核验比本地 actions 文件更新鲜的 Hub 隔离状态：只核当前权威 Hub，命中即零 ACK、零首次执行，保留原票待恢复。
  const freshHubHold = evaluateFreshHubCoopHold(
    dataDir, id, actions.tickets, Math.max(0, Math.floor(Number(s.duoCoopStateSeq) || 0)),
    typeof (actions as any).hubUuid === 'string' ? (actions as any).hubUuid : undefined,
  );
  if (freshHubHold.hold) {
    return {
      changed: false,
      processed: 0,
      hold: true,
      reason: freshHubHold.reason,
      receipts: [],
      actionsFound: true,
    };
  }
  let changed = false;
  // 稀疏 ACK：先核库/档代/票号/序号，全部匹配才标记；只 ACK 明确确认的条目，未确认（含空洞）绝不裁剪。
  const ackPairs: Array<{ ticketId: string; seq?: number }> = [];
  if (actions.ackedReceipts.length) {
    for (const p of actions.ackedReceipts) {
      ackPairs.push({ ticketId: p.ticketId, ...(p.receiptSeq ? { seq: Number(p.receiptSeq) } : {}) });
    }
  } else if (actions.ackedTicketIds.length || actions.ackedSeqs.length) {
    for (const tid of actions.ackedTicketIds) ackPairs.push({ ticketId: tid });
    for (const seq of actions.ackedSeqs) ackPairs.push({ ticketId: '', seq: Number(seq) });
  }
  if (ackPairs.length) {
    for (const r of s.duoCoopOutbox) {
      if (!r || r.acked === true) continue;
      if (r.executorSaveId && r.executorSaveId !== id.saveInstanceId) continue;
      if (Number(r.executorSaveGen) > 0 && Number(r.executorSaveGen) !== id.saveGeneration) continue;
      const hit = ackPairs.some((p) => {
        if (p.seq !== undefined && Number(r.receiptSeq) !== p.seq) return false;
        if (p.ticketId && String(r.ticketId) !== p.ticketId) return false;
        return Boolean(p.ticketId) || p.seq !== undefined;
      });
      if (hit) {
        r.acked = true;
        changed = true;
      }
    }
  }
  if (actions.effectiveFloor !== undefined && actions.effectiveFloor > 0) {
    const nextSeen = Math.max(Number(s.duoCoopHubSeenMaxSeq) || 0, Math.floor(actions.effectiveFloor));
    if (nextSeen !== Number(s.duoCoopHubSeenMaxSeq || 0)) {
      s.duoCoopHubSeenMaxSeq = nextSeen;
      changed = true;
    }
  }
  let processed = 0;
  const receipts: CoopReceiptRecord[] = [];
  for (const t of actions.tickets) {
    if (!t || typeof t !== 'object' || !t.ticketId) continue;
    // 旧档代/旧清档发件箱隔离：明确指向其它 saveId/Generation 的票直接跳过，不落资产不写回执。
    const ex = t.executor ?? {};
    const exId = String(ex.executorSaveId ?? t.preauthEnvelope?.initiatorSaveId ?? '').trim();
    const exGen = Number(ex.executorSaveGen ?? t.preauthEnvelope?.initiatorSaveGen ?? 0);
    if ((exId && exId !== id.saveInstanceId) || (Number.isFinite(exGen) && exGen > 0 && exGen !== id.saveGeneration)) {
      continue;
    }
    // 已 ACK 的同票不再重复执行
    const ackedAlready = s.duoCoopOutbox.some((r: any) => r && r.acked === true && r.ticketId === t.ticketId && r.stage === t.stage);
    if (ackedAlready) continue;
    // 首次执行前重读最新权威 actions/hold：若文件已换/出现隔离/相关存档在 Hub 被 hold，则保留冻结不执行。
    let ticketToApply: any = t;
    let latestHubUuid: string | undefined;
    let leaseProjection: { status: string; leaseId: string; hubUuid: string } | null = null;
    {
      const latestActions = readCoopActionsFile(dataDir);
      if (!latestActions) {
        return {
          changed, processed, hold: true, receipts, actionsFound: true,
          reason: '执行前重读最新 duo-coop-actions.json 失败（文件缺失），保留冻结不执行。',
        };
      }
      latestHubUuid = typeof (latestActions as any).hubUuid === 'string' ? (latestActions as any).hubUuid : undefined;
      {
        const pStatus = typeof (latestActions as any).leaseStatus === 'string' ? String((latestActions as any).leaseStatus).trim() : '';
        if (pStatus) {
          leaseProjection = {
            status: pStatus,
            leaseId: typeof (latestActions as any).leaseId === 'string' ? String((latestActions as any).leaseId).trim() : '',
            hubUuid: typeof (latestActions as any).leaseHubUuid === 'string' ? String((latestActions as any).leaseHubUuid).trim() : '',
          };
        }
      }
      const latestGuard = evaluateLifeCoopGuard(state, dataDir, { actionsFile: latestActions });
      if (latestGuard.hold) {
        return {
          changed: changed || Boolean(latestGuard.quarantined), processed, hold: true, receipts, actionsFound: true,
          reason: latestGuard.reason,
        };
      }
      const latestHubHold = evaluateFreshHubCoopHold(
        dataDir, id, latestActions.tickets, Math.max(0, Math.floor(Number(s.duoCoopStateSeq) || 0)),
        typeof (latestActions as any).hubUuid === 'string' ? (latestActions as any).hubUuid : undefined,
      );
      if (latestHubHold.hold) {
        return {
          changed, processed, hold: true, receipts, actionsFound: true,
          reason: latestHubHold.reason,
        };
      }
      const latestTicket = latestActions.tickets.find((x: any) => x && x.ticketId === t.ticketId && x.stage === t.stage);
      if (!latestTicket) {
        return {
          changed, processed, hold: true, receipts, actionsFound: true,
          reason: '缓存票据已不在最新权威 actions 中，保留冻结不执行。',
        };
      }
      ticketToApply = latestTicket;
    }
    let dbLease: { leaseId: string; status: string } | null = null;
    try { dbLease = evaluateFreshHubLeaseInactive(dataDir, ticketToApply, latestHubUuid); }
    catch { dbLease = null; }
    let authoritativeHubLease = dbLease;
    // actions 的可选租约投影（执行端 Duo 已同步时存在）：非 ACTIVE 且归属匹配当前票/当前 Hub 时也冻结首次 out/in；
    // 字段缺失/归属不明不据此放宽，仍由本地租约校验 + 当前权威库只读核验兜底。
    const projStatus = leaseProjection?.status ?? '';
    const projLeaseId = leaseProjection?.leaseId ?? '';
    const projHubUuid = leaseProjection?.hubUuid ?? '';
    const ticketLeaseId = String(ticketToApply?.leaseId ?? ticketToApply?.preauthEnvelope?.leaseId ?? '').trim();
    const ticketHubUuid = String(latestHubUuid ?? ticketToApply?.originHubUuid ?? '').trim();
    if (projStatus && projStatus !== 'ACTIVE' && ticketLeaseId
      && (!projLeaseId || projLeaseId === ticketLeaseId)
      && (!projHubUuid || !ticketHubUuid || projHubUuid === ticketHubUuid)) {
      if (!authoritativeHubLease || authoritativeHubLease.status === 'ACTIVE' || authoritativeHubLease.status === 'UNREADABLE') {
        authoritativeHubLease = { leaseId: ticketLeaseId, status: projStatus };
      }
    }
    try {
      const res = applyCoopTicket(state, ticketToApply, {
        ...ctx, saveInstanceId: id.saveInstanceId, saveGeneration: id.saveGeneration,
        ...(authoritativeHubLease ? { authoritativeHubLease } : {}),
      });
      processed += 1;
      receipts.push(res.receipt);
    } catch (e) {
      if (e instanceof CoopAuthoritativeLeaseHold) {
        return { changed, processed, hold: true, receipts, actionsFound: true, reason: e.message };
      }
      stateRef = state;
      const rec = ticketBaseReceipt(ticketToApply, { ...ctx, saveInstanceId: id.saveInstanceId, saveGeneration: id.saveGeneration }, 'rejected', {
        reason: `票据处理异常：${e instanceof Error ? e.message : String(e)}`,
        code: 'COOP_TICKET_EXCEPTION',
      });
      pushReceipt(state, rec);
      receipts.push(rec);
      processed += 1;
    }
  }
  return { changed: changed || processed > 0, processed, hold: false, receipts, actionsFound: true };
}

export const COOP_ACTION_FILE = COOP_ACTIONS_FILE;
export const COOP_GUARD_FILE_NAME = COOP_GUARD_FILE;
export const COOP_RECEIPTS_FILE_NAME = COOP_RECEIPTS_FILE;
