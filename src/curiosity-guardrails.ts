/**
 * 闲暇自主消费统一护栏（v2.4）：单次 min(cfg, 30) + 自有资金 15% + 保留 50 元 + 日限 60 元，
 * 14 天日桶（整数分）+ 独立未结预占表 curiositySpendReservations；审计日志 128 KiB × 3 代轮转。
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const CURIOSITY_HARD_SINGLE_CAP_YUAN = 30;
export const CURIOSITY_DEFAULT_DAILY_SPEND_CAP_YUAN = 60;
export const CURIOSITY_SPEND_BUCKET_KEEP_DAYS = 14;
export const CURIOSITY_SURVIVAL_RESERVE_YUAN = 50;
export const CURIOSITY_OWN_CASH_RATIO_CAP = 0.15;
export const GUARDRAIL_AUDIT_FILE = 'life-guardrail-audit.jsonl';
const LEGACY_GUARDRAIL_AUDIT_FILE = 'guardrail-audit.jsonl';
export const GUARDRAIL_AUDIT_MAX_BYTES = 128 * 1024;
export const GUARDRAIL_AUDIT_GENERATIONS = 3;
export const GUARDRAIL_AUDIT_MAX_ENTRY_BYTES = 1024;

export interface CuriositySpendReservation {
  reservationId: string;
  dateKey: string;
  amountCents: number;
  remainingCents: number;
  consumedCents: number;
  status: 'active' | 'settled' | 'released';
  ownOnly: true;
  createdAtMs: number;
  updatedAtMs: number;
  scope?: string;
  opId?: string;
  /** 托管/预扣已在钱包实扣（如远端摊位预扣）：日限仍占在途，但计算 15%/50 底线时不再二次扣除。 */
  walletDebited?: boolean;
  /** walletDebited=true 时仍留在钱包、尚未实扣的部分（如委托预占含未扣饲料）：余额可用额计算时计入，避免漏占 50 底线。 */
  walletPendingCents?: number;
}

/** 单笔已提交支出的原日/金额凭据：失败退款只按本单实际入桶金额原桶冲正一次。 */
export interface CuriositySpendOpRecord {
  dateKey: string;
  cents: number;
  atMs: number;
  reversed?: boolean;
  /** 已实际履约/扣款消耗的金额（整数分）：解约只释放未消费部分，已消费不退。 */
  consumedCents?: number;
}

export interface CuriositySpendStateSlice {
  curiositySpendBuckets?: Record<string, number>;
  curiositySpendReservations?: CuriositySpendReservation[];
  curiositySpendOps?: Record<string, CuriositySpendOpRecord>;
  curiosityGuardrailAuditError?: boolean;
}

export interface CuriositySpendGateInput {
  state: CuriositySpendStateSlice;
  ownCash: number;
  amountYuan?: number;
  amountCents?: number;
  dateKey: string;
  singleSpendCap: number;
  dailySpendCap?: number;
}

export interface CuriositySpendGateResult {
  allowed: boolean;
  effectiveCapCents: number;
  singleCapCents: number;
  ratioCapCents: number;
  reserveCapCents: number;
  dailyCapCents: number;
  dailySpentCents: number;
  dailyReservedCents: number;
  dailyRemainingCents: number;
  reason?: string;
}

function validDateKey(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

export function normalizeCuriositySpendState(state: CuriositySpendStateSlice): void {
  if (!state.curiositySpendBuckets || typeof state.curiositySpendBuckets !== 'object' || Array.isArray(state.curiositySpendBuckets)) {
    state.curiositySpendBuckets = {};
  }
  const cleanBuckets: Record<string, number> = {};
  for (const [k, v] of Object.entries(state.curiositySpendBuckets)) {
    if (!validDateKey(k)) continue;
    const n = Math.max(0, Math.round(Number(v) || 0));
    if (n > 0) cleanBuckets[k] = n;
  }
  state.curiositySpendBuckets = cleanBuckets;
  if (!Array.isArray(state.curiositySpendReservations)) state.curiositySpendReservations = [];
  state.curiositySpendReservations = state.curiositySpendReservations.filter((r): r is CuriositySpendReservation => (
    Boolean(r && typeof r === 'object' && typeof r.reservationId === 'string' && validDateKey(r.dateKey))
  )).map((r) => {
    const amountCents = Math.max(0, Math.round(Number(r.amountCents) || 0));
    const consumedCents = Math.min(amountCents, Math.max(0, Math.round(Number(r.consumedCents) || 0)));
    const remainingCents = Math.max(0, Math.round(Number(r.remainingCents ?? (amountCents - consumedCents)) || 0));
    const status = r.status === 'settled' || r.status === 'released' ? r.status : 'active';
    const pendingWallet = status === 'active' && r.walletDebited === true
      ? Math.min(remainingCents, Math.max(0, Math.round(Number(r.walletPendingCents) || 0)))
      : 0;
    return {
      reservationId: r.reservationId.slice(0, 120),
      dateKey: r.dateKey,
      amountCents,
      remainingCents,
      consumedCents,
      status,
      ownOnly: true,
      createdAtMs: Number(r.createdAtMs) || 0,
      updatedAtMs: Number(r.updatedAtMs) || 0,
      ...(typeof r.scope === 'string' ? { scope: r.scope.slice(0, 64) } : {}),
      ...(typeof r.opId === 'string' ? { opId: r.opId.slice(0, 120) } : {}),
      ...(r.walletDebited === true ? { walletDebited: true } : {}),
      ...(pendingWallet > 0 ? { walletPendingCents: pendingWallet } : {}),
    };
  });
  const rawOps = state.curiositySpendOps;
  const cleanOps: Record<string, CuriositySpendOpRecord> = {};
  if (rawOps && typeof rawOps === 'object' && !Array.isArray(rawOps)) {
    for (const [k, v] of Object.entries(rawOps)) {
      if (!k || k.length > 160 || !v || typeof v !== 'object') continue;
      const o = v as Partial<CuriositySpendOpRecord>;
      if (!validDateKey(o.dateKey)) continue;
      const cents = Math.max(0, Math.round(Number(o.cents) || 0));
      if (cents <= 0) continue;
      const atMs = Number.isFinite(Number(o.atMs)) ? Math.max(0, Math.round(Number(o.atMs))) : 0;
      const consumedRaw = Math.max(0, Math.round(Number(o.consumedCents) || 0));
      const consumedCents = Math.min(cents, consumedRaw);
      cleanOps[k] = {
        dateKey: o.dateKey, cents, atMs,
        ...(o.reversed === true ? { reversed: true } : {}),
        ...(consumedCents > 0 ? { consumedCents } : {}),
      };
    }
  }
  state.curiositySpendOps = cleanOps;
}

/** 只淘汰 14 天滚动日桶；独立未结预占表 curiositySpendReservations 绝不随日桶淘汰。 */
export function pruneCuriositySpendBuckets(state: CuriositySpendStateSlice, todayDateKey?: string): void {
  normalizeCuriositySpendState(state);
  const buckets = state.curiositySpendBuckets!;
  const keys = Object.keys(buckets).sort();
  const cutoffDay = todayDateKey && validDateKey(todayDateKey) ? todayDateKey : keys[keys.length - 1];
  if (!cutoffDay) return;
  const parsed = cutoffDay.split('-').map(Number);
  const cutoffMs = Date.UTC(parsed[0], parsed[1] - 1, parsed[2]) - (CURIOSITY_SPEND_BUCKET_KEEP_DAYS - 1) * 86_400_000;
  for (const k of keys) {
    const p = k.split('-').map(Number);
    const t = Date.UTC(p[0], p[1] - 1, p[2]);
    if (t < cutoffMs) delete buckets[k];
  }
}

export function curiosityDailySpentCents(state: CuriositySpendStateSlice, dateKey: string): number {
  normalizeCuriositySpendState(state);
  return Math.max(0, Math.round(Number(state.curiositySpendBuckets?.[dateKey] ?? 0) || 0));
}

export function curiosityDailyReservedCents(state: CuriositySpendStateSlice, dateKey: string): number {
  normalizeCuriositySpendState(state);
  let sum = 0;
  for (const r of state.curiositySpendReservations ?? []) {
    if (r.status === 'active' && r.dateKey === dateKey) sum += Math.max(0, r.remainingCents);
  }
  return sum;
}

/** 仍由钱包持有、尚未实扣的活跃预占（如分时活动/预授权），计算 15%/50 底线时要从可用自有资金里扣掉。 */
export function curiosityWalletReservedCents(state: CuriositySpendStateSlice): number {
  normalizeCuriositySpendState(state);
  let sum = 0;
  for (const r of state.curiositySpendReservations ?? []) {
    if (r.status !== 'active') continue;
    if (r.walletDebited !== true) {
      sum += Math.max(0, r.remainingCents);
    } else {
      // 已实扣部分不再重复扣钱包；仅尚未实扣的余额部分继续占用可用自有资金。
      const pending = typeof r.walletPendingCents === 'number'
        ? Math.max(0, Math.round(r.walletPendingCents))
        : 0;
      sum += Math.min(Math.max(0, r.remainingCents), pending);
    }
  }
  return sum;
}

/** 四闸校验：min(cfg,30) 单次 + 15% + 留 50 元 + 日限（默认 60 元，尊重用户更严设置）；金额一律整数分。 */
export function checkCuriositySpendGate(input: CuriositySpendGateInput): CuriositySpendGateResult {
  normalizeCuriositySpendState(input.state);
  const own = Math.max(0, Number(input.ownCash) || 0);
  const walletReserved = curiosityWalletReservedCents(input.state) / 100;
  const availableOwn = Math.max(0, own - walletReserved);
  const configuredSingle = Number.isFinite(Number(input.singleSpendCap))
    ? Math.max(0, Math.floor(Number(input.singleSpendCap)))
    : CURIOSITY_HARD_SINGLE_CAP_YUAN;
  const singleCapYuan = Math.min(configuredSingle, CURIOSITY_HARD_SINGLE_CAP_YUAN);
  const ratioCapYuan = Math.floor(availableOwn * CURIOSITY_OWN_CASH_RATIO_CAP);
  const reserveCapYuan = Math.max(0, Math.floor(availableOwn - CURIOSITY_SURVIVAL_RESERVE_YUAN));
  const effectiveCapYuan = Math.max(0, Math.min(singleCapYuan, ratioCapYuan, reserveCapYuan));
  const singleCapCents = singleCapYuan * 100;
  const ratioCapCents = ratioCapYuan * 100;
  const reserveCapCents = reserveCapYuan * 100;
  const effectiveCapCents = effectiveCapYuan * 100;
  const configuredDaily = input.dailySpendCap !== undefined && Number.isFinite(Number(input.dailySpendCap))
    ? Math.floor(Number(input.dailySpendCap))
    : CURIOSITY_DEFAULT_DAILY_SPEND_CAP_YUAN;
  const dailyCapCents = Math.max(0, Math.min(configuredDaily, CURIOSITY_DEFAULT_DAILY_SPEND_CAP_YUAN)) * 100;
  const dailySpentCents = Math.max(0, Math.round(Number(input.state.curiositySpendBuckets?.[input.dateKey] ?? 0) || 0));
  const dailyReservedCents = curiosityDailyReservedCents(input.state, input.dateKey);
  const dailyRemainingCents = Math.max(0, dailyCapCents - dailySpentCents - dailyReservedCents);
  const amountCents = input.amountCents !== undefined
    ? Math.max(0, Math.round(Number(input.amountCents) || 0))
    : Math.max(0, Math.round((Number(input.amountYuan) || 0) * 100));

  const base = {
    effectiveCapCents,
    singleCapCents,
    ratioCapCents,
    reserveCapCents,
    dailyCapCents,
    dailySpentCents,
    dailyReservedCents,
    dailyRemainingCents,
  };
  if (amountCents <= 0) return { ...base, allowed: true };
  if (amountCents > effectiveCapCents) {
    return {
      ...base,
      allowed: false,
      reason: `闲暇自主消费护栏拦截：本次支出 ¥${(amountCents / 100).toFixed(2)} 超过当前单次安全上限 ¥${(effectiveCapCents / 100).toFixed(2)}（单次 ¥${singleCapYuan}、自有资金 15% ¥${ratioCapYuan}、保留 ¥${CURIOSITY_SURVIVAL_RESERVE_YUAN} 生存底线可用 ¥${reserveCapYuan} 联合约束，且不触碰零花钱）。`,
    };
  }
  if (amountCents > dailyRemainingCents) {
    return {
      ...base,
      allowed: false,
      reason: `闲暇自主消费护栏拦截：本次支出 ¥${(amountCents / 100).toFixed(2)} 超过今日闲暇日限剩余额度 ¥${(dailyRemainingCents / 100).toFixed(2)}（日限 ¥${dailyCapCents / 100}，今日已花 ¥${(dailySpentCents / 100).toFixed(2)}、已预占 ¥${(dailyReservedCents / 100).toFixed(2)}）。`,
    };
  }
  return { ...base, allowed: true };
}

/** 登记某笔已入桶支出的可冲正凭据（幂等：同 key 只记一次，首次金额/原日为准）。 */
export function recordCuriositySpendOp(
  state: CuriositySpendStateSlice,
  opKey: string | undefined,
  dateKey: string,
  cents: number,
  atMs: number,
): void {
  if (!opKey || !validDateKey(dateKey)) return;
  normalizeCuriositySpendState(state);
  const key = String(opKey).slice(0, 160);
  const amount = Math.max(0, Math.round(Number(cents) || 0));
  if (!key || amount <= 0) return;
  if (state.curiositySpendOps![key]) return;
  state.curiositySpendOps![key] = { dateKey, cents: amount, atMs: Math.max(0, Math.round(Number(atMs) || 0)) };
}

/** 失败退款/取消返钱：按本单原日实际入桶金额原桶冲正一次（幂等，不冲突无关消费）。 */
export function refundCuriositySpendOp(
  state: CuriositySpendStateSlice,
  opKey: string | undefined,
): number {
  if (!opKey) return 0;
  normalizeCuriositySpendState(state);
  const key = String(opKey).slice(0, 160);
  const rec = state.curiositySpendOps![key];
  if (!rec || rec.reversed) return 0;
  rec.reversed = true;
  refundCuriositySpendCents(state, rec.dateKey, rec.cents);
  return rec.cents;
}

/** 标记原凭据中已实际履约/扣款的金额（整数分，封顶原金额）；未消费余额仍可在解约时释放。 */
export function consumeCuriositySpendOp(
  state: CuriositySpendStateSlice,
  opKey: string | undefined,
  cents: number,
): number {
  if (!opKey) return 0;
  normalizeCuriositySpendState(state);
  const key = String(opKey).slice(0, 160);
  const rec = state.curiositySpendOps![key];
  if (!rec || rec.reversed) return 0;
  const add = Math.max(0, Math.round(Number(cents) || 0));
  if (add <= 0) return 0;
  const prev = Math.max(0, Math.min(rec.cents, Math.round(Number(rec.consumedCents) || 0)));
  const next = Math.min(rec.cents, prev + add);
  rec.consumedCents = next;
  return next - prev;
}

/**
 * 未使用即解约：按原合同的原日凭据只释放未消费部分一次（原桶冲正、无现金退款、不误冲其他消费）。
 * 已实际消耗部分不退；释放后标记 reversed，后续重复解约/退款均不再变动日桶。
 */
export function releaseUnusedCuriositySpendOp(
  state: CuriositySpendStateSlice,
  opKey: string | undefined,
): number {
  if (!opKey) return 0;
  normalizeCuriositySpendState(state);
  const key = String(opKey).slice(0, 160);
  const rec = state.curiositySpendOps![key];
  if (!rec || rec.reversed) return 0;
  const consumed = Math.max(0, Math.min(rec.cents, Math.round(Number(rec.consumedCents) || 0)));
  const unused = Math.max(0, rec.cents - consumed);
  rec.reversed = true;
  if (unused > 0) refundCuriositySpendCents(state, rec.dateKey, unused);
  return unused;
}

export function recordCuriositySpendCents(
  state: CuriositySpendStateSlice,
  dateKey: string,
  cents: number,
  todayDateKey?: string,
): void {
  normalizeCuriositySpendState(state);
  if (!validDateKey(dateKey)) return;
  const add = Math.max(0, Math.round(Number(cents) || 0));
  if (add > 0) state.curiositySpendBuckets![dateKey] = Math.max(0, Math.round(Number(state.curiositySpendBuckets![dateKey] ?? 0) || 0)) + add;
  pruneCuriositySpendBuckets(state, todayDateKey ?? dateKey);
}

/** 跨日退款原桶冲正：只冲减原消费日桶，绝不记到退款当天。 */
export function refundCuriositySpendCents(
  state: CuriositySpendStateSlice,
  originDateKey: string,
  cents: number,
): void {
  normalizeCuriositySpendState(state);
  if (!validDateKey(originDateKey)) return;
  const sub = Math.max(0, Math.round(Number(cents) || 0));
  if (sub <= 0) return;
  const cur = Math.max(0, Math.round(Number(state.curiositySpendBuckets![originDateKey] ?? 0) || 0));
  const next = Math.max(0, cur - sub);
  if (next > 0) state.curiositySpendBuckets![originDateKey] = next;
  else delete state.curiositySpendBuckets![originDateKey];
}

export function reserveCuriositySpend(
  state: CuriositySpendStateSlice,
  input: {
    reservationId?: string;
    dateKey: string;
    amountCents: number;
    nowMs: number;
    scope?: string;
    opId?: string;
    walletDebited?: boolean;
    walletPendingCents?: number;
  },
): CuriositySpendReservation {
  normalizeCuriositySpendState(state);
  const existing = input.reservationId
    ? state.curiositySpendReservations!.find((r) => r.reservationId === input.reservationId)
    : undefined;
  if (existing) return existing;
  const amountCents = Math.max(0, Math.round(Number(input.amountCents) || 0));
  const pendingWallet = input.walletDebited === true
    ? Math.min(amountCents, Math.max(0, Math.round(Number(input.walletPendingCents) || 0)))
    : 0;
  const id = input.reservationId || `curres_${Math.floor(input.nowMs).toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const rec: CuriositySpendReservation = {
    reservationId: id,
    dateKey: input.dateKey,
    amountCents,
    remainingCents: amountCents,
    consumedCents: 0,
    status: 'active',
    ownOnly: true,
    createdAtMs: input.nowMs,
    updatedAtMs: input.nowMs,
    ...(input.scope ? { scope: input.scope.slice(0, 64) } : {}),
    ...(input.opId ? { opId: input.opId.slice(0, 120) } : {}),
    ...(input.walletDebited === true ? { walletDebited: true } : {}),
    ...(pendingWallet > 0 ? { walletPendingCents: pendingWallet } : {}),
  };
  state.curiositySpendReservations!.push(rec);
  return rec;
}

export function findCuriosityReservation(
  state: CuriositySpendStateSlice,
  reservationId: string | undefined,
): CuriositySpendReservation | undefined {
  if (!reservationId) return undefined;
  normalizeCuriositySpendState(state);
  return state.curiositySpendReservations!.find((r) => r.reservationId === reservationId);
}

function syncReservationStatus(r: CuriositySpendReservation): void {
  if (r.remainingCents <= 0) {
    r.remainingCents = 0;
    r.status = 'settled';
  }
}

/** 分时/延迟扣款：消耗预占并把已扣金额计入原消费日桶（先扣后记，余量仍占额度）。 */
export function consumeCuriosityReservationCents(
  state: CuriositySpendStateSlice,
  reservationId: string | undefined,
  cents: number,
  nowMs: number,
): number {
  const r = findCuriosityReservation(state, reservationId);
  if (!r || r.status !== 'active') return 0;
  const want = Math.max(0, Math.round(Number(cents) || 0));
  const take = Math.min(want, r.remainingCents);
  if (take <= 0) return 0;
  if (typeof r.walletPendingCents === 'number') {
    // 先核销已实扣部分，剩余未实扣部分（walletPendingCents）最后核销。
    const pendingBefore = Math.min(r.remainingCents, Math.max(0, Math.round(r.walletPendingCents)));
    const nonPendingRemaining = Math.max(0, r.remainingCents - pendingBefore);
    const fromPending = Math.max(0, Math.min(take - Math.min(take, nonPendingRemaining), pendingBefore));
    const nextPending = Math.max(0, pendingBefore - fromPending);
    if (nextPending > 0) r.walletPendingCents = nextPending; else delete r.walletPendingCents;
  }
  r.remainingCents -= take;
  r.consumedCents += take;
  r.updatedAtMs = nowMs;
  syncReservationStatus(r);
  recordCuriositySpendCents(state, r.dateKey, take, r.dateKey);
  return take;
}

/**
 * 释放预占余量：默认只退未消费余量（中断仅退余量；已扣部分不退），
 * 若显式 refundConsumed=true 则连已扣部分也按原消费日桶冲正（原桶跨日退款）。
 */
export function releaseCuriosityReservation(
  state: CuriositySpendStateSlice,
  reservationId: string | undefined,
  nowMs: number,
  opts?: { refundConsumed?: boolean },
): CuriositySpendReservation | undefined {
  normalizeCuriositySpendState(state);
  if (!reservationId) return undefined;
  const idx = state.curiositySpendReservations!.findIndex((x) => x.reservationId === reservationId);
  if (idx < 0) return undefined;
  const r = state.curiositySpendReservations![idx]!;
  if (r.status === 'active') {
    r.remainingCents = 0;
    delete r.walletPendingCents;
    r.status = 'released';
    r.updatedAtMs = nowMs;
  }
  if (opts?.refundConsumed && r.consumedCents > 0) {
    const cents = r.consumedCents;
    const dateKey = r.dateKey;
    // 先清零并写回预占对象，再冲正日桶（refund 内部会 normalize 重建数组）；重复调用幂等不二次退款。
    r.consumedCents = 0;
    r.remainingCents = 0;
    r.status = 'released';
    r.updatedAtMs = nowMs;
    refundCuriositySpendCents(state, dateKey, cents);
  }
  return state.curiositySpendReservations!.find((x) => x.reservationId === reservationId) ?? r;
}

function sanitizeAuditValue(v: unknown): unknown {
  if (v === null || v === undefined) return undefined;
  if (typeof v === 'string') {
    return v
      .replace(/(token|secret|password|passwd|authorization|bearer|api[_-]?key)\s*[:=]\s*[^\s,;]+/gi, '$1:<已脱敏>')
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer <已脱敏>')
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .slice(0, 300);
  }
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (Array.isArray(v)) return v.slice(0, 10).map(sanitizeAuditValue);
  if (typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>).slice(0, 30)) {
      if (/(token|secret|password|passwd|authorization|bearer|api[_-]?key)/i.test(k)) continue;
      const sv = sanitizeAuditValue(val);
      if (sv !== undefined) out[k.slice(0, 40)] = sv;
    }
    return out;
  }
  return undefined;
}

/** 单条 <= 1 KiB 脱敏审计行；返回是否写入成功（失败必须可见，绝不靠日志补账）。 */
export function appendGuardrailAudit(dataDir: string, entry: Record<string, unknown>): {
  ok: boolean;
  error?: string;
  file?: string;
  migrationPending?: boolean;
  migrationWarning?: string;
} {
  if (!dataDir) return { ok: false, error: 'dataDir 为空，审计日志写入失败。' };
  try {
    mkdirSync(dataDir, { recursive: true });
    const clean = sanitizeAuditValue({ ts: new Date().toISOString(), ...entry }) as Record<string, unknown>;
    let line = `${JSON.stringify(clean)}\n`;
    let buf = Buffer.from(line, 'utf8');
    if (buf.length > GUARDRAIL_AUDIT_MAX_ENTRY_BYTES) {
      while (buf.length > GUARDRAIL_AUDIT_MAX_ENTRY_BYTES - 16 && clean.reason) {
        clean.reason = String(clean.reason).slice(0, Math.max(0, String(clean.reason).length - 32));
        line = `${JSON.stringify(clean)}\n`;
        buf = Buffer.from(line, 'utf8');
      }
      if (buf.length > GUARDRAIL_AUDIT_MAX_ENTRY_BYTES) {
        line = `${JSON.stringify({ ts: clean.ts, kind: clean.kind ?? 'guardrail', truncated: true })}\n`;
        buf = Buffer.from(line, 'utf8');
      }
    }
    const base = join(dataDir, GUARDRAIL_AUDIT_FILE);
    const legacyBase = join(dataDir, LEGACY_GUARDRAIL_AUDIT_FILE);
    // 按代独立检查迁移（主文件、.1、.2 各自补迁，不被新主文件已存在阻断）
    const pendingGens: string[] = [];
    for (const suffix of ['', '.1', '.2']) {
      const targetGen = `${base}${suffix}`;
      const legacyGen = `${legacyBase}${suffix}`;
      if (!existsSync(targetGen) && existsSync(legacyGen)) {
        try {
          renameSync(legacyGen, targetGen);
        } catch {
          if (!existsSync(targetGen) && existsSync(legacyGen)) {
            pendingGens.push(`${LEGACY_GUARDRAIL_AUDIT_FILE}${suffix}`);
          }
        }
      }
    }
    if (!existsSync(base) && existsSync(legacyBase)) {
      return {
        ok: false,
        migrationPending: true,
        error: `旧消费审计日志 ${LEGACY_GUARDRAIL_AUDIT_FILE} 暂被占用或只读，尚未完成向 ${GUARDRAIL_AUDIT_FILE} 迁移，已保留旧文件等待下次重试。`,
      };
    }
    let size = 0;
    try {
      if (existsSync(base)) size = statSync(base).size;
    } catch { size = 0; }
    if (size > 0 && size + buf.length > GUARDRAIL_AUDIT_MAX_BYTES) {
      // 128 KiB × 3 代轮转：base -> .1 -> .2，最旧一代丢弃；任一步失败必须显式报错，绝不继续把 base 写超限。
      const gen1 = `${base}.1`;
      const gen2 = `${base}.2`;
      try {
        if (existsSync(gen2)) rmSync(gen2, { force: true });
        if (existsSync(gen1)) renameSync(gen1, gen2);
        renameSync(base, gen1);
      } catch (rotErr) {
        return { ok: false, error: `审计日志轮转失败：${rotErr instanceof Error ? rotErr.message : String(rotErr)}` };
      }
    }
    appendFileSync(base, buf);
    return {
      ok: true,
      file: base,
      ...(pendingGens.length ? {
        migrationPending: true,
        migrationWarning: `部分旧审计轮转日志暂未能迁入（${pendingGens.join('、')}），下次可写时将自动补迁。`,
      } : {}),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
