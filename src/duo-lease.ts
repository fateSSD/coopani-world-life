/**
 * coopani-world-life 双宠合租（Shared Lease）消费模块（Phase 2A · 按总规格书 §3.3 契约实现）
 *
 * 架构与资金安全边界：
 * 1. 同实例文件契约（dataDir 同时被本实例的 duo 与 life 使用）：
 *    - `dataDir/duo-shared-lease.json`：duo 主控是唯一写者（原子 tmp+rename 写入），life 只读；
 *    - `dataDir/duo-shared-lease-receipts.json`：life 是唯一写者（原子 tmp+rename 写入），duo 只读。
 * 2. 跨实例同步由 duo 本机 Hub（SQLite 单写者 + HTTP/SSE）负责：双方各自的 duo 在 tick 时把最新租约票据
 *    投递到本实例 dataDir，并把本实例 life 写的回执上报给 Hub。life 绝不读写对方实例目录或对方 life-state.json。
 * 3. 严格 ownCash 隔离：押金、垫付（advance_pay）、还钱（repay_out）只能扣 `ownCash`（debitWallet own_only），
 *    退回押金 / 收到垫付 / 收回欠款一律入 `ownCash`（creditWallet 'own'），绝不扣 allowanceCash。
 * 4. 事务性发件箱（Transactional Outbox）幂等：
 *    - 先改内存 state 并把「已执行 ID（appliedIds）+ 待发送回执」通过 `persistState` 原子落盘到 life-state.json，
 *      然后再写回执文件供 duo 读取；
 *    - 崩溃恢复后，即使票据里还有同一条 pendingTransfer，也因 `appliedIds` 已持久化而绝不二次扣款，只会补发回执；
 *    - 失败指令同样记入 `appliedIds` 并回写 `ok:false` 回执，避免余额不足时每轮反复重试。
 * 5. 24h 鲜度锁与防未来时间戳：nowMs - updatedAtMs > 24h（或票据时间戳超前 nowMs 1 小时以上）视为 stale，
 *    自动按独居全额房租扣租、停止共享对方家具；仅 `status === 'ACTIVE'` 且本机已完成押金锁时才生效分摊。
 * 6. 公共四区家具共享：四区物品 id 传给 `computeHomePassiveBonuses` 做同槽位取优合并并受 `HOME_GLOBAL_CAPS`
 *    单人硬上限封顶；`bedroom` 在任何环节都被严格过滤；加成只按权威目录查算，绝不信任外部数值字段。
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const SHARED_LEASE_TICKET_FILE = 'duo-shared-lease.json';
export const SHARED_LEASE_RECEIPTS_FILE = 'duo-shared-lease-receipts.json';

export const SHARED_LEASE_FRESHNESS_MS = 24 * 3_600_000;
export const SHARED_LEASE_FUTURE_SKEW_MS = 60 * 60_000; // 1h 容差，兼容跨扩展时钟微差与本地生活时钟注入
export const SHARED_LEASE_RATIO_MIN = 0.3;
export const SHARED_LEASE_RATIO_MAX = 0.7;
export const SHARED_LEASE_MAX_OPEN_DEBT_CENTS = 60_000; // ¥600 累计未还上限
export const SHARED_LEASE_MIN_LENDER_OWN_CASH = 80; // 垫付方扣后 ownCash 底钱 ≥ ¥80
export const SHARED_LEASE_ADVANCE_DAYS_CAP = 7; // 单笔垫付 ≤ 7 天半额房租

export const SHARED_PUBLIC_ROOMS = ['living_room', 'kitchen', 'bathroom', 'balcony'] as const;
export type SharedPublicRoom = (typeof SHARED_PUBLIC_ROOMS)[number];
export type SharedHomeTier = 'urban-village' | 'old' | 'new' | 'villa';

export interface SharedDecorProjection {
  id: string;
  room: SharedPublicRoom;
  slot?: string;
  name?: string;
  ownerPetId?: string;
}

/** v2.4 原子公共装饰快照：items 与采样时间、来源档代、租约与共享开关同体传递。 */
export interface PartnerPublicDecorSnapshot {
  items: SharedDecorProjection[];
  decorSampledAtMs: number;
  sourceSaveId: string;
  sourceSaveGen: number;
  leaseId: string;
  sharingEnabled: boolean;
}

export interface LeasePendingTransfer {
  transferId: string;
  kind: 'advance_pay' | 'advance_in' | 'repay_out' | 'repay_in' | 'deposit_refund';
  amountCents: number;
  peerPetId: string;
  peerName: string;
  leaseId: string;
  createdAtMs: number;
  purpose?: string;
}

export interface ActiveLeaseTicketView {
  leaseId: string;
  status: 'LOCKING' | 'ACTIVE' | 'DISSOLVED' | 'FAILED_ROLLBACK';
  townId?: string;
  townName: string;
  street: string;
  homeTier: SharedHomeTier;
  rentMult: number;
  fullMonthly: number;
  mySplitRatio: number;
  myDailyRent: number;
  myDepositRequired: number;
  allowRentAdvance: boolean;
  effectiveAtMs: number;
  lockDeadlineMs?: number;
  dissolvedAtMs?: number;
  dissolveReason?: string;
}

export interface DuoSharedLeaseTicket {
  schemaVersion: 1;
  updatedAtMs: number;
  selfPetId: string;
  partnerPetId: string;
  partnerName: string;
  activeLease: ActiveLeaseTicketView | null;
  partnerPublicDecor?: SharedDecorProjection[];
  /** v2.4 原子公共装饰快照（含原始采样时间戳、来源档代、租约与共享开关）。 */
  partnerPublicDecorSnapshot?: PartnerPublicDecorSnapshot;
  pendingTransfers?: LeasePendingTransfer[];
}

export interface LeaseLockReceipt {
  kind: 'lock_commit' | 'lock_failed' | 'dissolve_ack';
  leaseId: string;
  opId: string;
  amountCents: number;
  reason?: string;
  atMs: number;
}

export interface LeaseTransferReceipt {
  transferId: string;
  kind: string;
  leaseId: string;
  ok: boolean;
  amountCents: number;
  reason?: string;
  atMs: number;
}

export interface LeaseShortfallRequest {
  requestId: string;
  leaseId: string;
  dateKey: string;
  petId?: string;
  shortfallCents: number;
  atMs: number;
}

export interface DuoSharedLeaseReceiptFile {
  schemaVersion: 1;
  petId: string;
  updatedAtMs: number;
  heartbeatAtMs: number;
  leaseReceipts: LeaseLockReceipt[];
  transferReceipts: LeaseTransferReceipt[];
  rentShortfallRequests: LeaseShortfallRequest[];
  publicDecor: SharedDecorProjection[];
  /** 与 life-public 同组原子采样快照（同一份 items + 时间 + 来源档 + 租约 + 开关）。 */
  partnerPublicDecorSnapshot?: PartnerPublicDecorSnapshot;
}

/** life state 上持久化的合租状态（含幂等去重表与本地事务性发件箱）。 */
export interface SharedLeaseState {
  leaseId: string;
  /** 仅从本租约的 Duo 票据记录，旧档缺失时不拿 Life 联机身份代填。 */
  selfPetId?: string;
  status: string;
  active: boolean;
  stale: boolean;
  partnerId: string;
  partnerName: string;
  splitRatio: number;
  myMonthlyShare: number;
  myDailyRent: number;
  fullMonthly: number;
  homeTier: string;
  townName: string;
  allowRentAdvance: boolean;
  updatedAtMs: number;
  appliedIds: string[];
  leaseReceipts: LeaseLockReceipt[];
  transferReceipts: LeaseTransferReceipt[];
  rentShortfallRequests: LeaseShortfallRequest[];
  lastReceiptWriteMs: number;
}

export function clampLeaseRatio(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0.5;
  return Math.max(SHARED_LEASE_RATIO_MIN, Math.min(SHARED_LEASE_RATIO_MAX, Math.round(n * 1000) / 1000));
}

export function calcSplitRentParts(fullMonthly: number, mySplitRatio: number): { monthlyShare: number; dailyRent: number } {
  const total = Math.max(0, Math.round(Number(fullMonthly) || 0));
  const ratio = clampLeaseRatio(mySplitRatio);
  return {
    monthlyShare: Math.round(total * ratio * 100) / 100,
    dailyRent: Math.max(1, Math.round((total / 30) * ratio * 100) / 100),
  };
}

/** 7 天半额房租对应的单笔垫付上限（分）：dailyRent(元) * 7 * 0.5 * 100。 */
export function calcAdvanceSingleCapCents(myDailyRentYuan: number): number {
  return Math.max(100, Math.round(Number(myDailyRentYuan || 0) * 7 * 0.5 * 100));
}

export function sanitizePublicDecorList(raw: unknown, ownerPetId?: string): SharedDecorProjection[] {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set<string>(SHARED_PUBLIC_ROOMS);
  const out: SharedDecorProjection[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const room = String(o.room ?? '').trim();
    if (!allowed.has(room)) continue; // bedroom / 非法房间一律剔除
    const id = String(o.id ?? '').trim();
    if (!id || id.length > 120) continue;
    const slot = typeof o.slot === 'string' && o.slot.trim() ? o.slot.trim().slice(0, 24) : undefined;
    const key = `${room}.${slot || ''}:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id,
      room: room as SharedPublicRoom,
      ...(slot ? { slot } : {}),
      ...(typeof o.name === 'string' && o.name.trim() ? { name: o.name.trim().slice(0, 60) } : {}),
      ...(ownerPetId ? { ownerPetId } : (typeof o.ownerPetId === 'string' && o.ownerPetId ? { ownerPetId: o.ownerPetId } : {})),
    });
    if (out.length >= 15) break;
  }
  return out;
}

export function sanitizePendingTransfers(raw: unknown): LeasePendingTransfer[] {
  if (!Array.isArray(raw)) return [];
  const kinds = new Set(['advance_pay', 'advance_in', 'repay_out', 'repay_in', 'deposit_refund']);
  const out: LeasePendingTransfer[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const transferId = String(o.transferId ?? '').trim();
    const kind = String(o.kind ?? '').trim();
    const leaseId = String(o.leaseId ?? '').trim();
    const amountCents = Math.round(Number(o.amountCents));
    if (!transferId || transferId.length > 120 || !kinds.has(kind) || !leaseId) continue;
    if (!Number.isFinite(amountCents) || amountCents <= 0 || amountCents > 10_000_000) continue;
    out.push({
      transferId,
      kind: kind as LeasePendingTransfer['kind'],
      amountCents,
      peerPetId: String(o.peerPetId ?? '').slice(0, 80),
      peerName: String(o.peerName ?? '').slice(0, 40),
      leaseId,
      createdAtMs: Number.isFinite(Number(o.createdAtMs)) ? Number(o.createdAtMs) : 0,
      ...(typeof o.purpose === 'string' && o.purpose ? { purpose: o.purpose.slice(0, 40) } : {}),
    });
    if (out.length >= 20) break;
  }
  return out;
}

export function normalizeTicket(raw: unknown): DuoSharedLeaseTicket | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const updatedAtMs = Number(o.updatedAtMs);
  if (!Number.isFinite(updatedAtMs) || updatedAtMs <= 0) return null;
  if (o.schemaVersion !== undefined && o.schemaVersion !== 1) return null;
  const selfPetId = typeof o.selfPetId === 'string' ? o.selfPetId.trim() : '';
  const partnerPetId = typeof o.partnerPetId === 'string' ? o.partnerPetId.trim() : '';
  if (!selfPetId || !partnerPetId || selfPetId === partnerPetId) return null;

  let activeLease: ActiveLeaseTicketView | null = null;
  if (o.activeLease && typeof o.activeLease === 'object') {
    const a = o.activeLease as Record<string, unknown>;
    const st = String(a.status ?? '').trim();
    const leaseId = String(a.leaseId ?? '').trim();
    if (leaseId && ['LOCKING', 'ACTIVE', 'DISSOLVED', 'FAILED_ROLLBACK'].includes(st)) {
      const homeTierRaw = String(a.homeTier ?? 'old');
      const homeTier = (['urban-village', 'old', 'new', 'villa'].includes(homeTierRaw) ? homeTierRaw : 'old') as SharedHomeTier;
      const fullMonthly = Math.max(0, Math.round(Number(a.fullMonthly) || 0));
      const mySplitRatio = clampLeaseRatio(a.mySplitRatio);
      const parts = calcSplitRentParts(fullMonthly, mySplitRatio);
      activeLease = {
        leaseId,
        status: st as ActiveLeaseTicketView['status'],
        ...(typeof a.townId === 'string' && a.townId ? { townId: a.townId } : {}),
        townName: String(a.townName ?? '').trim(),
        street: String(a.street ?? '').trim(),
        homeTier,
        rentMult: Number.isFinite(Number(a.rentMult)) && Number(a.rentMult) > 0 ? Number(a.rentMult) : 1,
        fullMonthly,
        mySplitRatio,
        myDailyRent: parts.dailyRent,
        myDepositRequired: Math.max(0, Math.round(Number(a.myDepositRequired) || 0)),
        allowRentAdvance: a.allowRentAdvance !== false,
        effectiveAtMs: Number.isFinite(Number(a.effectiveAtMs)) ? Number(a.effectiveAtMs) : 0,
        ...(Number.isFinite(Number(a.lockDeadlineMs)) ? { lockDeadlineMs: Number(a.lockDeadlineMs) } : {}),
        ...(Number.isFinite(Number(a.dissolvedAtMs)) ? { dissolvedAtMs: Number(a.dissolvedAtMs) } : {}),
        ...(typeof a.dissolveReason === 'string' ? { dissolveReason: a.dissolveReason.slice(0, 120) } : {}),
      };
    }
  }

  let partnerPublicDecorSnapshot: PartnerPublicDecorSnapshot | undefined;
  if (o.partnerPublicDecorSnapshot && typeof o.partnerPublicDecorSnapshot === 'object' && !Array.isArray(o.partnerPublicDecorSnapshot)) {
    const snapRaw = o.partnerPublicDecorSnapshot as Record<string, unknown>;
    const rawSampled = Number(snapRaw.decorSampledAtMs);
    partnerPublicDecorSnapshot = {
      items: sanitizePublicDecorList(snapRaw.items),
      decorSampledAtMs: Number.isFinite(rawSampled) ? rawSampled : NaN,
      sourceSaveId: String(snapRaw.sourceSaveId ?? '').trim().slice(0, 128),
      sourceSaveGen: Number.isInteger(Number(snapRaw.sourceSaveGen)) ? Number(snapRaw.sourceSaveGen) : 0,
      leaseId: String(snapRaw.leaseId ?? '').trim().slice(0, 80),
      sharingEnabled: snapRaw.sharingEnabled === true,
    };
  }
  return {
    schemaVersion: 1,
    updatedAtMs,
    selfPetId,
    partnerPetId,
    partnerName: String(o.partnerName ?? '').trim() || '合租搭子',
    activeLease,
    partnerPublicDecor: sanitizePublicDecorList(o.partnerPublicDecor),
    ...(partnerPublicDecorSnapshot ? { partnerPublicDecorSnapshot } : {}),
    // Duo 可随新租约补发本人旧押金。垫付/还款只在原租约的两人之间执行。
    pendingTransfers: sanitizePendingTransfers(o.pendingTransfers).filter((t) =>
      t.kind === 'deposit_refund' || (t.leaseId === activeLease?.leaseId && t.peerPetId === partnerPetId)),
  };
}

export function readDuoSharedLeaseTicket(
  dataDir: string, prior?: SharedLeaseState | null, nowMs = Date.now(),
): DuoSharedLeaseTicket | null {
  if (!dataDir) return null;
  try {
    const file = join(dataDir, SHARED_LEASE_TICKET_FILE);
    if (!existsSync(file)) return null;
    const ticket = normalizeTicket(JSON.parse(readFileSync(file, 'utf8')));
    if (!ticket) return null;
    if (prior?.leaseId && ticket.activeLease?.leaseId === prior.leaseId
        && ((prior.selfPetId && prior.selfPetId !== ticket.selfPetId)
          || (prior.partnerId && prior.partnerId !== ticket.partnerPetId))) return null;
    // 首张锁押票尚无本地租约可比。只用本机 Duo 公开的本人 ID 排除误投，
    // 不按动态 partnerPetId、昵称或 Life 联机 ID 认人。旧版未发公开快照时沿用原票。
    const publicFile = join(dataDir, 'duo-public.json');
    if (existsSync(publicFile)) {
      const pub = JSON.parse(readFileSync(publicFile, 'utf8'));
      if (pub?.protocolVersion === 2 && pub.schemaVersion === 1 && pub.mode === 'local'
          && isTicketFresh(pub, nowMs) && typeof pub.selfPetId === 'string'
          && pub.selfPetId.trim() && pub.selfPetId.trim() !== ticket.selfPetId) return null;
    }
    return ticket;
  } catch {
    return null;
  }
}

export function isTicketFresh(ticket: Pick<DuoSharedLeaseTicket, 'updatedAtMs'>, nowMs: number): boolean {
  if (!Number.isFinite(ticket.updatedAtMs) || ticket.updatedAtMs <= 0) return false;
  return nowMs - ticket.updatedAtMs <= SHARED_LEASE_FRESHNESS_MS && ticket.updatedAtMs - nowMs <= SHARED_LEASE_FUTURE_SKEW_MS;
}

export const SHARED_DECOR_MAX_AGE_MS = 24 * 3_600_000;

/**
 * 严格校验 v2.4 原子公共装饰快照：
 * - 拒绝任何缺失、非法、未来（> now，0 秒宽限）或超过 24h 的 decorSampledAtMs 样本；
 * - 关共享/租约不匹配/旧 Duo 缺快照时返回空 items（租约保持有效但停共享加成）。
 */
export function validatePartnerPublicDecorSnapshot(
  raw: PartnerPublicDecorSnapshot | undefined | null,
  opts: { nowMs: number; leaseId?: string },
): { valid: boolean; items: SharedDecorProjection[]; reason?: string } {
  if (!raw || typeof raw !== 'object') return { valid: false, items: [], reason: 'missing_snapshot' };
  if (raw.sharingEnabled !== true) return { valid: false, items: [], reason: 'sharing_disabled' };
  const sampled = Number(raw.decorSampledAtMs);
  if (!Number.isFinite(sampled) || sampled <= 0) return { valid: false, items: [], reason: 'missing_sampled_at' };
  if (sampled > opts.nowMs) return { valid: false, items: [], reason: 'future_sample_rejected' };
  if (opts.nowMs - sampled > SHARED_DECOR_MAX_AGE_MS) return { valid: false, items: [], reason: 'sample_expired' };
  const snapLease = String(raw.leaseId ?? '').trim();
  const curLease = String(opts.leaseId ?? '').trim();
  if (!snapLease || !curLease || snapLease !== curLease) {
    return { valid: false, items: [], reason: 'lease_mismatch' };
  }
  if (!String(raw.sourceSaveId ?? '').trim() || !Number.isInteger(Number(raw.sourceSaveGen)) || Number(raw.sourceSaveGen) < 1) {
    return { valid: false, items: [], reason: 'missing_identity' };
  }
  return { valid: true, items: sanitizePublicDecorList(raw.items) };
}

function cleanStringArr(raw: unknown, max: number): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((x): x is string => typeof x === 'string' && x.length > 0).map((x) => x.slice(0, 160)))].slice(-max);
}

export function emptySharedLeaseState(): SharedLeaseState {
  return {
    leaseId: '',
    status: 'NONE',
    active: false,
    stale: true,
    partnerId: '',
    partnerName: '',
    splitRatio: 0.5,
    myMonthlyShare: 0,
    myDailyRent: 0,
    fullMonthly: 0,
    homeTier: '',
    townName: '',
    allowRentAdvance: true,
    updatedAtMs: 0,
    appliedIds: [],
    leaseReceipts: [],
    transferReceipts: [],
    rentShortfallRequests: [],
    lastReceiptWriteMs: 0,
  };
}

export function normSharedLeaseState(raw: unknown): SharedLeaseState | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const leaseReceipts = Array.isArray(o.leaseReceipts)
    ? o.leaseReceipts.filter((r): r is LeaseLockReceipt => Boolean(r && typeof r === 'object' && typeof (r as LeaseLockReceipt).opId === 'string')).slice(-120)
    : [];
  const transferReceipts = Array.isArray(o.transferReceipts)
    ? o.transferReceipts.filter((r): r is LeaseTransferReceipt => Boolean(r && typeof r === 'object' && typeof (r as LeaseTransferReceipt).transferId === 'string')).slice(-240)
    : [];
  const rentShortfallRequests = Array.isArray(o.rentShortfallRequests)
    ? o.rentShortfallRequests.filter((r): r is LeaseShortfallRequest => Boolean(r && typeof r === 'object' && typeof (r as LeaseShortfallRequest).requestId === 'string')).slice(-60)
    : [];
  return {
    leaseId: String(o.leaseId ?? '').slice(0, 80),
    status: String(o.status ?? 'NONE').slice(0, 32),
    active: o.active === true,
    stale: o.stale !== false,
    ...(typeof o.selfPetId === 'string' && o.selfPetId ? { selfPetId: o.selfPetId } : {}),
    partnerId: typeof o.partnerId === 'string' ? o.partnerId.slice(0, 80) : '',
    partnerName: String(o.partnerName ?? '').slice(0, 40),
    splitRatio: clampLeaseRatio(o.splitRatio),
    myMonthlyShare: Math.max(0, Math.round(Number(o.myMonthlyShare) || 0)),
    myDailyRent: Math.max(0, Number(o.myDailyRent) || 0),
    fullMonthly: Math.max(0, Math.round(Number(o.fullMonthly) || 0)),
    homeTier: String(o.homeTier ?? '').slice(0, 32),
    townName: String(o.townName ?? '').slice(0, 40),
    allowRentAdvance: o.allowRentAdvance !== false,
    updatedAtMs: Number.isFinite(Number(o.updatedAtMs)) ? Number(o.updatedAtMs) : 0,
    appliedIds: cleanStringArr(o.appliedIds, 400),
    leaseReceipts,
    transferReceipts,
    rentShortfallRequests,
    lastReceiptWriteMs: Number.isFinite(Number(o.lastReceiptWriteMs)) ? Number(o.lastReceiptWriteMs) : 0,
  };
}

export function pushAppliedId(ids: string[], id: string): void {
  if (!id || ids.includes(id)) return;
  ids.push(id);
  if (ids.length > 400) ids.splice(0, ids.length - 400);
}

export function pushCapped<T>(list: T[], item: T, cap: number): void {
  list.push(item);
  if (list.length > cap) list.splice(0, list.length - cap);
}

/**
 * 原子写出本机回执文件（life 为唯一写者，tmp + rename）。
 * 调用前必须先 `persistState(state)` 落盘 life 状态，确保发件箱已持久化。
 */
export function writeDuoSharedLeaseReceipts(
  dataDir: string,
  myPetId: string,
  state: SharedLeaseState,
  publicDecor: SharedDecorProjection[],
  nowMs: number,
  decorSnapshot?: PartnerPublicDecorSnapshot,
): void {
  const file = join(dataDir, SHARED_LEASE_RECEIPTS_FILE);
  const tmp = `${file}.tmp-${process.pid}-${nowMs.toString(36)}`;
  const payload: DuoSharedLeaseReceiptFile = {
    schemaVersion: 1,
    petId: myPetId,
    updatedAtMs: nowMs,
    heartbeatAtMs: nowMs,
    leaseReceipts: state.leaseReceipts.slice(-120),
    transferReceipts: state.transferReceipts.slice(-240),
    rentShortfallRequests: state.rentShortfallRequests.slice(-60),
    publicDecor: sanitizePublicDecorList(publicDecor),
    ...(decorSnapshot ? { partnerPublicDecorSnapshot: decorSnapshot } : {}),
  };
  writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
  renameSync(tmp, file);
}
