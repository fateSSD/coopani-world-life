/**
 * Hub 同城串门双边送达一致性内核（单 6 / v5）。
 *
 * 三条铁律：
 *  1. 不确定订单（超时/断网/5xx/限流/401/重试/重启）唯一退款凭证是服务端在同一把
 *     FOR UPDATE 行锁下持久化的 cancelled 墓碑；任何业务拒绝、普通 404、限流都不得直接退款。
 *  2. 先原子落盘（收礼 + 去重 + 提醒）再 ack/claim；保存失败必须把库存、五维、心情、
 *     去重标记与提醒全部回滚到变更前快照，绝不留脏标记给第二通道误确认。
 *  3. pendingClaim 永不按数量淘汰；超 200 条被淘汰的旧信箱事件必须先查服务端真实领取状态。
 *
 * 本模块只操作 LifeState 切片与注入的 HTTP / save 回调，便于独立测试。
 */
import { randomUUID } from 'node:crypto';
import { addPantryItem, addCookedDish, addSpecialtyItem, isOutputQualityId } from './farm.js';
import { OUTPUT_QUALITY_META, type OutputQualityId } from './town-life.js';
import { computeMoodBaselineOpts, applyMoodFacetDelta, computeTotalMood, defaultMoodFacets } from './mood-facets.js';
import {
  remember,
  type HubVisitGiftReservation,
  type LifeState,
  type PendingHubVisit,
} from './state.js';

export interface HubVisitGift {
  name: string;
  qty: number;
  kind?: string;
  /** 实际预留批次的精确品质；老无品质批次省略。 */
  quality?: OutputQualityId;
  qualityLabel?: string;
}

export interface HubUnclaimedVisit {
  visitId: string;
  visitorPetId: string;
  visitorStreet?: string;
  hostStreet?: string;
  townId?: string;
  note?: string;
  gift: HubVisitGift | null;
  createdAt?: string;
}

export interface HubHttpResult<T = any> {
  ok: boolean;
  status: number;
  errorCode?: string;
  errorMessage?: string;
  data?: T;
}

export interface HubVisitCommitData {
  status: string;
  visitId: string;
  replayed?: boolean;
  hostPetId?: string | null;
  townId?: string;
  hostStreet?: string;
}

export interface HubVisitCancelData {
  status: 'committed' | 'cancelled';
  visitId?: string;
}

export interface HubVisitHttp {
  postVisit(payload: {
    clientVisitId: string;
    targetPetId: string;
    townId: string;
    visitorStreet?: string;
    note?: string;
    gift?: HubVisitGift | null;
  }): Promise<HubHttpResult<HubVisitCommitData>>;
  cancelVisit(clientVisitId: string): Promise<HubHttpResult<HubVisitCancelData>>;
  getVisit(visitId: string): Promise<HubHttpResult<{
    found: boolean;
    status: string | null;
    claimed: boolean;
    claimedAt: string | null;
  }>>;
  claimVisit(visitId: string): Promise<HubHttpResult<{ claimed: boolean; alreadyClaimed: boolean }>>;
  listUnclaimed(): Promise<HubHttpResult<{ visits: HubUnclaimedVisit[] }>>;
}

/** 变更前后需原子回滚的状态切片。 */
interface VisitSnapshot {
  pantry: LifeState['pantry'];
  cookedDishes: LifeState['cookedDishes'];
  specialties: NonNullable<LifeState['specialties']>;
  vitals: LifeState['vitals'];
  moodFacets: NonNullable<LifeState['moodFacets']>;
  mood: LifeState['mood'];
  moodlets: LifeState['moodlets'];
  pendingHubVisits: PendingHubVisit[];
  hubVisitsPendingClaim: string[];
  hubVisitsClaimedIds: string[];
  visitLog: NonNullable<LifeState['visitLog']>;
}

export function snapshotVisitState(state: LifeState): VisitSnapshot {
  return structuredClone({
    pantry: state.pantry,
    cookedDishes: state.cookedDishes,
    specialties: state.specialties ?? [],
    vitals: state.vitals,
    moodFacets: state.moodFacets ?? defaultMoodFacets(),
    mood: state.mood,
    moodlets: state.moodlets ?? [],
    pendingHubVisits: state.pendingHubVisits ?? [],
    hubVisitsPendingClaim: state.hubVisitsPendingClaim ?? [],
    hubVisitsClaimedIds: state.hubVisitsClaimedIds ?? [],
    visitLog: state.visitLog ?? { date: '', count: 0, lastAt: '' },
  });
}

export function restoreVisitState(state: LifeState, snap: VisitSnapshot): void {
  const copy = structuredClone(snap);
  state.pantry = copy.pantry;
  state.cookedDishes = copy.cookedDishes;
  state.specialties = copy.specialties;
  state.vitals = copy.vitals;
  state.moodFacets = copy.moodFacets;
  state.mood = copy.mood;
  state.moodlets = copy.moodlets;
  state.pendingHubVisits = copy.pendingHubVisits;
  state.hubVisitsPendingClaim = copy.hubVisitsPendingClaim;
  state.hubVisitsClaimedIds = copy.hubVisitsClaimedIds;
  state.visitLog = copy.visitLog;
}

function localDayKey(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function appendClaimed(state: LifeState, visitId: string): void {
  state.hubVisitsClaimedIds ??= [];
  if (state.hubVisitsClaimedIds.includes(visitId)) return;
  state.hubVisitsClaimedIds.push(visitId);
  // 本地快查缓存滚动保留 200 条；pendingClaim 永不截断。
  if (state.hubVisitsClaimedIds.length > 200) {
    state.hubVisitsClaimedIds.splice(0, state.hubVisitsClaimedIds.length - 200);
  }
}

function findEntry(state: LifeState, clientVisitId: string): PendingHubVisit | undefined {
  return (state.pendingHubVisits ?? []).find((v) => v.clientVisitId === clientVisitId);
}

function removeEntry(state: LifeState, clientVisitId: string): void {
  state.pendingHubVisits = (state.pendingHubVisits ?? []).filter((v) => v.clientVisitId !== clientVisitId);
}

function bumpVisitLog(state: LifeState, now: Date): void {
  const day = localDayKey(now);
  const prev = state.visitLog?.date === day ? state.visitLog : { date: '', count: 0, lastAt: '' };
  state.visitLog = { date: day, count: prev.count + 1, lastAt: now.toISOString() };
}

// ============================================================================
// 发起方：库存预留 / 幂等 Outbox / cancel 确权退款
// ============================================================================

/**
 * 按名字从 pantry / cookedDishes / specialties 预留伴手礼。
 * 两遍扫描：先规划后扣减，库存不足时零扣减；已绑定（nonResellable）的赠品禁止二次转赠。
 */
export function reserveVisitGift(state: LifeState, gift: HubVisitGift | null | undefined): HubVisitGiftReservation {
  const name = String(gift?.name ?? '').trim();
  const qty = Math.max(0, Math.round(Number(gift?.qty) || 0));
  if (!name || qty <= 0) return { taken: [], giftQty: 0 };

  const kind = String(gift?.kind ?? '').trim();
  const order: Array<'pantry' | 'cooked' | 'specialty'> = kind === 'cooked'
    ? ['cooked', 'pantry', 'specialty']
    : kind === 'specialty'
      ? ['specialty', 'pantry', 'cooked']
      : ['pantry', 'cooked', 'specialty'];

  const plan: Array<{ source: 'pantry' | 'cooked' | 'specialty'; index: number; qty: number }> = [];
  let left = qty;
  for (const source of order) {
    if (left <= 0) break;
    if (source === 'pantry') {
      for (let i = 0; i < (state.pantry ?? []).length && left > 0; i += 1) {
        const it = state.pantry[i];
        if (it.name !== name || it.qty <= 0 || it.nonResellable) continue;
        const take = Math.min(it.qty, left);
        plan.push({ source, index: i, qty: take });
        left -= take;
      }
    } else if (source === 'cooked') {
      for (let i = 0; i < (state.cookedDishes ?? []).length && left > 0; i += 1) {
        const it = state.cookedDishes[i];
        if (it.name !== name || it.qty <= 0 || it.nonResellable) continue;
        const take = Math.min(it.qty, left);
        plan.push({ source, index: i, qty: take });
        left -= take;
      }
    } else {
      for (let i = 0; i < (state.specialties ?? []).length && left > 0; i += 1) {
        const it = (state.specialties ?? [])[i];
        if (it.name !== name || it.charges <= 0 || it.nonResellable || it.lockedInCabinet) continue;
        const take = Math.min(it.charges, left);
        plan.push({ source, index: i, qty: take });
        left -= take;
      }
    }
  }
  if (left > 0) {
    return { taken: [], giftQty: qty }; // 标记请求数量，taken 为空即表示预留失败
  }
  const pile = (source: 'pantry' | 'cooked' | 'specialty') =>
    source === 'pantry' ? state.pantry : source === 'cooked' ? (state.cookedDishes ?? []) : (state.specialties ?? []);
  const taken = plan.map((p) => ({
    source: p.source,
    index: p.index,
    qty: p.qty,
    item: structuredClone(pile(p.source)[p.index]),
  }));
  for (const p of plan) {
    const item = pile(p.source)[p.index] as { qty?: number; charges?: number };
    if (p.source === 'specialty') item.charges = (item.charges ?? 0) - p.qty;
    else item.qty = (item.qty ?? 0) - p.qty;
  }
  return { taken, giftQty: qty };
}

export function reservationSucceeded(res: HubVisitGiftReservation): boolean {
  return res.giftQty === 0 || res.taken.length > 0;
}

/** 退款：严格按来源堆归还，保留原 nonResellable 标记，绝不合并污染同名可售堆。 */
export function refundVisitGift(state: LifeState, reserved: HubVisitGiftReservation | undefined, now: Date): void {
  if (!reserved) return;
  for (const t of reserved.taken) {
    const item = t.item as any;
    const nonResellable = item.nonResellable === true;
    if (t.source === 'pantry') {
      addPantryItem(state.pantry, {
        name: item.name,
        qty: t.qty,
        itemId: item.itemId,
        kind: item.kind,
        freshVeg: item.freshVeg,
        origin: item.origin,
        unitCost: item.unitCost,
        fromSeller: item.fromSeller,
        acquiredAt: now.toISOString(),
        ...(nonResellable ? { nonResellable: true } : {}),
        ...(isOutputQualityId(item.quality) ? { quality: item.quality, qualityLabel: item.qualityLabel ?? OUTPUT_QUALITY_META[item.quality].label } : {}),
      });
    } else if (t.source === 'cooked') {
      state.cookedDishes = addCookedDish(state.cookedDishes ?? [], {
        recipeId: item.recipeId,
        name: item.name,
        qty: t.qty,
        unitCost: item.unitCost,
        foodGain: item.foodGain,
        funGain: item.funGain,
        tier: item.tier,
        ...(item.quality ? { quality: item.quality } : {}),
        ...(item.qualityLabel ? { qualityLabel: item.qualityLabel } : {}),
        cookedAt: item.cookedAt,
        ...(nonResellable ? { nonResellable: true } : {}),
      });
    } else {
      state.specialties = addSpecialtyItem(state.specialties ?? [], {
        ...(typeof item.id === 'string' && item.id ? { id: item.id } : {}),
        ...(typeof item.catalogId === 'string' && item.catalogId ? { catalogId: item.catalogId } : {}),
        name: item.name,
        city: item.city,
        category: item.category,
        charges: t.qty,
        ...(nonResellable ? { nonResellable: true } : {}),
        ...(typeof item.tripId === 'string' && item.tripId ? { tripId: item.tripId } : {}),
        ...(typeof item.giftedPhotoId === 'string' && item.giftedPhotoId ? { giftedPhotoId: item.giftedPhotoId } : {}),
        ...(item.stallCategory === 'craft' || item.stallCategory === 'writing' || item.stallCategory === 'photo' ? { stallCategory: item.stallCategory } : {}),
      } as any);
    }
  }
}

export interface PrepareVisitResult {
  ok: boolean;
  clientVisitId?: string;
  reason?: string;
}

/** 发送前：预留库存 + 持久化 Outbox；保存失败立即回滚内存，绝不发 HTTP。 */
export function prepareHubVisit(
  state: LifeState,
  params: {
    clientVisitId?: string;
    targetPetId: string;
    targetName?: string;
    townId: string;
    visitorStreet?: string;
    note?: string;
    gift?: HubVisitGift | null;
  },
  save: () => boolean,
  now: Date,
): PrepareVisitResult {
  const clientVisitId = params.clientVisitId || `vis-${randomUUID()}`;
  if ((state.pendingHubVisits ?? []).some((v) => v.clientVisitId === clientVisitId)) {
    return { ok: false, reason: '同一幂等键的串门已在待确认队列' };
  }
  const snap = snapshotVisitState(state);
  const reserved = reserveVisitGift(state, params.gift);
  if (!reservationSucceeded(reserved)) {
    restoreVisitState(state, snap);
    return { ok: false, reason: '伴手礼库存不足，未扣礼' };
  }
  // 把实际预留的那一堆回写进 gift.kind/quality，收礼方才能落回同类库存与原品质。
  const reservedKind = reserved.taken.find((t) => t.source !== 'pantry')?.source ?? 'pantry';
  const reservedQuality = reserved.taken
    .map((t) => (t.item as { quality?: unknown }).quality)
    .find((q): q is OutputQualityId => isOutputQualityId(q));
  const gift = params.gift
    ? {
        ...params.gift,
        kind: params.gift.kind || reservedKind,
        ...(reservedQuality
          ? { quality: reservedQuality, qualityLabel: OUTPUT_QUALITY_META[reservedQuality].label }
          : {}),
      }
    : null;
  state.pendingHubVisits ??= [];
  state.pendingHubVisits.push({
    clientVisitId,
    targetPetId: params.targetPetId,
    ...(params.targetName ? { targetName: params.targetName } : {}),
    townId: params.townId,
    visitorStreet: params.visitorStreet ?? '',
    note: params.note ?? '',
    gift,
    uncertain: false,
    attempts: 0,
    createdAt: now.toISOString(),
    reserved,
  });
  if (!save()) {
    restoreVisitState(state, snap);
    return { ok: false, reason: '本地落盘失败，已回滚库存预留与 Outbox' };
  }
  return { ok: true, clientVisitId };
}

/** 本地活动未能启动（如入睡/生病）时撤销预留，绝不扣礼。 */
export function abortHubVisit(
  state: LifeState,
  clientVisitId: string,
  save: () => boolean,
  now: Date,
): void {
  const entry = findEntry(state, clientVisitId);
  if (!entry) return;
  const snap = snapshotVisitState(state);
  refundVisitGift(state, entry.reserved, now);
  removeEntry(state, clientVisitId);
  if (!save()) restoreVisitState(state, snap);
}

/** 发生超时/断网/5xx/限流/401：永久标记为不确定，保留预留与 Outbox。 */
export function markHubVisitUncertain(
  state: LifeState,
  clientVisitId: string,
  save: () => boolean,
  now: Date,
): void {
  const entry = findEntry(state, clientVisitId);
  if (!entry) return;
  // 不确定标志本身不可因保存失败而丢失：丢失会导致下一次误走直接退款分支。
  entry.uncertain = true;
  entry.hadTimeout = true;
  entry.lastAttemptAt = now.toISOString();
  save();
}

export type VisitSettleKind = 'committed' | 'cancelled' | 'uncertain' | 'pending' | 'rejected';

export interface VisitSettleResult {
  kind: VisitSettleKind;
  reason?: string;
  visitId?: string;
  replayed?: boolean;
}

function finalizeCommitted(
  state: LifeState,
  entry: PendingHubVisit,
  visitId: string,
  save: () => boolean,
  now: Date,
  recordLocalVisit: boolean,
): VisitSettleResult {
  if (!findEntry(state, entry.clientVisitId)) return { kind: 'committed', visitId };
  const snap = snapshotVisitState(state);
  removeEntry(state, entry.clientVisitId);
  // 世界侧在发起串门时已由 applyVisitNeighbor 记过本地串门；此处默认不重复计数。
  if (recordLocalVisit) bumpVisitLog(state, now);
  if (!save()) {
    // 服务端已提交，绝不退款；重新挂一个 committedVisitId 条目等待本地收口。
    restoreVisitState(state, snap);
    state.pendingHubVisits ??= [];
    state.pendingHubVisits.push({ ...entry, committedVisitId: visitId, uncertain: true });
    save();
    return { kind: 'committed', visitId, reason: '本地落盘失败，待收口' };
  }
  return { kind: 'committed', visitId };
}

function finalizeCancelled(
  state: LifeState,
  entry: PendingHubVisit,
  save: () => boolean,
  now: Date,
): VisitSettleResult {
  if (!findEntry(state, entry.clientVisitId)) return { kind: 'cancelled' };
  const snap = snapshotVisitState(state);
  refundVisitGift(state, entry.reserved, now);
  removeEntry(state, entry.clientVisitId);
  if (!save()) {
    // 保存失败：内存全量回滚，绝不留下"已退款"的脏状态。
    restoreVisitState(state, snap);
    return { kind: 'pending', reason: '退款落盘失败，保留预留待重试' };
  }
  return { kind: 'cancelled' };
}

/** 向服务端 cancel 接口确权；只有 cancelled 终态可退款。 */
async function confirmByCancel(
  state: LifeState,
  entry: PendingHubVisit,
  http: HubVisitHttp,
  save: () => boolean,
  now: Date,
  recordLocalVisit: boolean,
): Promise<VisitSettleResult> {
  let res: HubHttpResult<HubVisitCancelData>;
  try {
    res = await http.cancelVisit(entry.clientVisitId);
  } catch {
    markHubVisitUncertain(state, entry.clientVisitId, save, now);
    return { kind: 'uncertain', reason: 'cancel 网络失败，保留预留' };
  }
  if (res.ok && res.status >= 200 && res.status < 300 && res.data?.status === 'committed') {
    return finalizeCommitted(state, entry, res.data.visitId ?? entry.clientVisitId, save, now, recordLocalVisit);
  }
  if (res.ok && res.status >= 200 && res.status < 300 && res.data?.status === 'cancelled') {
    return finalizeCancelled(state, entry, save, now);
  }
  // cancel 本身遇超时/限流/5xx/404：绝不提前退款，等待下次补试。
  markHubVisitUncertain(state, entry.clientVisitId, save, now);
  return { kind: 'uncertain', reason: 'cancel 未返回终态，保留预留等待补试' };
}

const BUSINESS_REJECT_CODES = new Set([
  'CANNOT_VISIT_SELF',
  'TARGET_NOT_FOUND',
  'NOT_SAME_TOWN',
  'VISIT_DAILY_LIMIT',
  'VISIT_BLOCKED',
]);

function isUncertainResult(res: HubHttpResult): boolean {
  if (!res || !res.status) return true;
  if (res.status >= 200 && res.status < 300) return true;
  if (res.status >= 500 || res.status === 408 || res.status === 401) return true;
  if (res.errorCode === 'RATE_LIMITED') return true;
  return false;
}

export interface SendVisitOptions {
  http: HubVisitHttp;
  save: () => boolean;
  now: Date;
  /** 首次同步尝试且从未超时/未知态。测试可强制指定以模拟重启后的确定性。 */
  forceUncertain?: boolean;
  /** 世界侧已在发起时记过本地串门时设为 false，避免重复计数。 */
  recordLocalVisit?: boolean;
}

/** 用同一 clientVisitId 重试一次提交，并按严格分流收口。 */
export async function sendHubVisitOnce(
  state: LifeState,
  clientVisitId: string,
  opts: SendVisitOptions,
): Promise<VisitSettleResult> {
  const entry = findEntry(state, clientVisitId);
  if (!entry) return { kind: 'rejected', reason: 'Outbox 条目不存在' };
  const { http, save, now, recordLocalVisit = true } = opts;

  // 服务端已确认提交，仅本地收口。
  if (entry.committedVisitId) {
    return finalizeCommitted(state, entry, entry.committedVisitId, save, now, recordLocalVisit);
  }

  const wasUncertain = entry.uncertain || opts.forceUncertain === true;
  const firstSync = entry.attempts === 0 && !wasUncertain && !entry.hadTimeout;
  entry.attempts += 1;
  entry.lastAttemptAt = now.toISOString();

  let res: HubHttpResult<HubVisitCommitData>;
  try {
    res = await http.postVisit({
      clientVisitId: entry.clientVisitId,
      targetPetId: entry.targetPetId ?? '',
      townId: entry.townId,
      visitorStreet: entry.visitorStreet,
      note: entry.note,
      gift: entry.gift ?? null,
    });
  } catch {
    markHubVisitUncertain(state, clientVisitId, save, now);
    return { kind: 'uncertain', reason: '网络异常/超时' };
  }

  // 200/201 且明确 committed：确认已送达。
  if (res.ok && res.status >= 200 && res.status < 300 && res.data?.status === 'committed') {
    const settled = finalizeCommitted(state, entry, res.data.visitId, save, now, recordLocalVisit);
    return { ...settled, replayed: res.data?.replayed };
  }

  // 撞见锁内 cancelled 墓碑：这是另一条安全终态，允许退款。
  if (res.status === 409 && res.errorCode === 'VISIT_CANCELLED') {
    return finalizeCancelled(state, entry, save, now);
  }

  // 瞬态失败（5xx / 429 RATE_LIMITED / 401 / 超时）无论此前是否不确定，都只保持待重试。
  // 绝不能因为订单已不确定就把一次普通限流误判为终态，进而 cancel 掉正常订单。
  if (isUncertainResult(res)) {
    markHubVisitUncertain(state, clientVisitId, save, now);
    return { kind: 'uncertain', reason: '提交超时/5xx/限流/401，保持预留等待重试' };
  }
  // 只有明确业务拒绝（或放弃 TTL）才走 cancel 锁内立碑确权。
  if (wasUncertain) {
    return confirmByCancel(state, entry, http, save, now, recordLocalVisit);
  }

  // 首次同步、明确业务拒绝：仍优先 cancel 立碑确权再退。
  if (firstSync && res.errorCode && BUSINESS_REJECT_CODES.has(res.errorCode)) {
    return confirmByCancel(state, entry, http, save, now, recordLocalVisit);
  }

  // 首次同步、旧服压根没部署该路由的非业务 404：从未超时，可优雅退还预留。
  if (firstSync && res.status === 404 && !res.errorCode) {
    return finalizeCancelled(state, entry, save, now);
  }

  // 其余未知失败：保守标记不确定，绝不退款。
  markHubVisitUncertain(state, clientVisitId, save, now);
  return { kind: 'uncertain', reason: '未识别的拒绝，保守保留预留' };
}

function retryDue(entry: PendingHubVisit, now: Date): boolean {
  if (entry.committedVisitId) return true;
  if (!entry.lastAttemptAt) return true;
  const elapsed = now.getTime() - Date.parse(entry.lastAttemptAt);
  const backoffMs = Math.min(60_000, 2_000 * (2 ** Math.min(6, Math.max(0, entry.attempts - 1))));
  return Number.isFinite(elapsed) && elapsed >= backoffMs;
}

export interface DriveOutboxOptions extends SendVisitOptions {
  isDirty?: () => boolean;
  maxPerTick?: number;
  now: Date;
}

/** 断网重启后由 tick / 同步周期驱动；脏内存时全通道停摆，绝不误确认。 */
export async function driveHubVisitOutbox(
  state: LifeState,
  opts: DriveOutboxOptions,
): Promise<VisitSettleResult[]> {
  const results: VisitSettleResult[] = [];
  if (opts.isDirty?.()) return results;
  const pending = [...(state.pendingHubVisits ?? [])];
  let handled = 0;
  for (const entry of pending) {
    if (handled >= (opts.maxPerTick ?? 5)) break;
    if (!findEntry(state, entry.clientVisitId)) continue;
    if (!retryDue(entry, opts.now)) continue;
    handled += 1;
    const result = await sendHubVisitOnce(state, entry.clientVisitId, opts);
    results.push(result);
    if (opts.isDirty?.()) break;
  }
  return results;
}

// ============================================================================
// 被访方：无界 pendingClaim + 超 200 查态 + 保存失败原子回滚
// ============================================================================

export interface ReceiveGiftOptions {
  visitId: string;
  gift: HubVisitGift | null;
  visitorName?: string;
  source: 'inbox' | 'unclaimed';
  http: HubVisitHttp;
  save: () => boolean;
  isDirty?: () => boolean;
  now: Date;
  onReminder?: (text: string) => void;
  /** 严格居家才计街坊珍藏角心情；旅居/在途收礼为 false。 */
  atHome?: boolean;
}

export interface ReceiveGiftResult {
  visitId: string;
  received: boolean;
  ack: boolean;
  reason?: string;
}

/**
 * 收礼唯一入口：先去重（含超 200 服务端查态），再原子落盘，最后才 claim/ack。
 * 保存失败一律全量回滚内存且 ack=false，第二通道可安全重投。
 */
export async function receiveHubVisitGift(
  state: LifeState,
  opts: ReceiveGiftOptions,
): Promise<ReceiveGiftResult> {
  const { visitId, source, http, save, now } = opts;
  const pending = state.hubVisitsPendingClaim ?? (state.hubVisitsPendingClaim = []);
  const claimed = state.hubVisitsClaimedIds ?? (state.hubVisitsClaimedIds = []);

  // 1. 已在 pendingClaim：绝不重复发礼；无脏标记时补 claim 并收口。
  if (pending.includes(visitId)) {
    if (opts.isDirty?.()) return { visitId, received: false, ack: false, reason: '本地脏标记未清，禁止 claim' };
    const ok = await tryClaimAndPromote(state, visitId, http, save, now);
    return { visitId, received: false, ack: ok, reason: ok ? undefined : 'claim 尚未成功' };
  }

  // 2. 已在 claimedIds：绝不重复发礼，仅 ack。
  if (claimed.includes(visitId)) {
    return { visitId, received: false, ack: true };
  }

  // 3. 两者都未命中且来自 inbox：先查服务端真实状态，防超 200 淘汰后旧事件重放。
  if (source === 'inbox') {
    let check: HubHttpResult<{ found: boolean; status: string | null; claimed: boolean }>;
    try {
      check = await http.getVisit(visitId);
    } catch {
      return { visitId, received: false, ack: false, reason: '查态失败，保留事件等待重投' };
    }
    // 查态失败（非抛错的 5xx/429/401/超时）必须立即停止，绝不能穿透到下面重复发礼。
    if (!check.ok || !check.data) {
      return { visitId, received: false, ack: false, reason: '查态失败，保留事件等待重投' };
    }
    if (!check.data.found || check.data.claimed || check.data.status !== 'committed') {
      appendClaimed(state, visitId);
      save();
      return { visitId, received: false, ack: true, reason: '服务端已领取或已取消，禁止二次发礼' };
    }
  }

  // 4. 执行收礼：快照 -> 写入 -> 落盘；失败全量回滚，不 claim、不 ack。
  const snap = snapshotVisitState(state);
  const giftName = String(opts.gift?.name ?? '').trim();
  const giftQty = Math.max(0, Math.round(Number(opts.gift?.qty) || 0));
  const giftKind = String(opts.gift?.kind ?? '').trim();
  const rawGiftQ = (opts.gift as { quality?: unknown } | null | undefined)?.quality;
  const giftQuality = isOutputQualityId(rawGiftQ) ? rawGiftQ : undefined;
  if (giftName && giftQty > 0) {
    if (giftKind === 'cooked') {
      state.cookedDishes = addCookedDish(state.cookedDishes ?? [], {
        recipeId: `gift-${visitId}`,
        name: giftName,
        qty: giftQty,
        unitCost: 0,
        foodGain: 35,
        funGain: 6,
        tier: 'simple',
        ...(giftQuality ? { quality: giftQuality, qualityLabel: OUTPUT_QUALITY_META[giftQuality].label } : {}),
        cookedAt: now.toISOString(),
        nonResellable: true,
      });
    } else if (giftKind === 'specialty') {
      state.specialties = addSpecialtyItem(state.specialties ?? [], {
        name: giftName,
        city: '同城',
        category: 'souvenir',
        charges: giftQty,
        nonResellable: true,
      } as any);
    } else {
      state.pantry = addPantryItem(state.pantry, {
        name: giftName,
        qty: giftQty,
        freshVeg: false,
        origin: 'town-buy',
        unitCost: 0,
        fromSeller: opts.visitorName || '同城街坊',
        acquiredAt: now.toISOString(),
        nonResellable: true,
        ...(giftQuality ? { quality: giftQuality, qualityLabel: OUTPUT_QUALITY_META[giftQuality].label } : {}),
      });
    }
  }
  // 被访方收益：策划单 §2.4 社交 +10 / 娱乐 +6。
  state.vitals.social = Math.max(0, Math.min(100, state.vitals.social + 10));
  state.vitals.fun = Math.max(0, Math.min(100, state.vitals.fun + 6));
  state.moodFacets = applyMoodFacetDelta(state.moodFacets ?? defaultMoodFacets(), {
    cozy: 3,
    gloom: -2,
  });
  state.mood = computeTotalMood(state.moodFacets, computeMoodBaselineOpts(state, opts.atHome !== false));
  if (giftName) {
    remember(state, `收到一位同城街坊串门带来的伴手礼×${giftQty}，已单独收好（不可转卖）。`, now);
  }
  if (!pending.includes(visitId)) pending.push(visitId);

  if (!save()) {
    restoreVisitState(state, snap);
    return { visitId, received: false, ack: false, reason: '落盘失败，已回滚库存/五维/去重/提醒' };
  }
  if (opts.onReminder) {
    const cleanText = (v: unknown): string => String(v ?? '')
      .replace(/\r\n?/g, ' ')
      .replace(/[\x00-\x1f\x7f]/g, '')
      .replace(/<<</g, '＜＜＜')
      .replace(/>>>/g, '＞＞＞')
      .trim()
      .slice(0, 60);
    const safeVisitor = cleanText(opts.visitorName) || '同城街坊';
    const safeGift = cleanText(giftName);
    opts.onReminder(`${safeVisitor}来串门了${safeGift ? `，留下${safeGift}×${giftQty}` : ''}。`);
  }

  // 5. 落盘成功后才 claim；claim 成功把 pendingClaim 移入 claimedIds 并落盘。
  const claimedOk = await tryClaimAndPromote(state, visitId, http, save, now);
  return { visitId, received: true, ack: true, reason: claimedOk ? undefined : '礼物已落盘，claim 待重试' };
}

async function tryClaimAndPromote(
  state: LifeState,
  visitId: string,
  http: HubVisitHttp,
  save: () => boolean,
  now: Date,
): Promise<boolean> {
  let res: HubHttpResult<{ claimed: boolean; alreadyClaimed: boolean }>;
  try {
    res = await http.claimVisit(visitId);
  } catch {
    return false;
  }
  if (!res.ok || !res.data?.claimed) return false;
  const pending = state.hubVisitsPendingClaim ?? (state.hubVisitsPendingClaim = []);
  if (!pending.includes(visitId)) return true;
  const snap = snapshotVisitState(state);
  state.hubVisitsPendingClaim = pending.filter((id) => id !== visitId);
  appendClaimed(state, visitId);
  if (!save()) {
    restoreVisitState(state, snap);
    return false;
  }
  return true;
}

/** 离线补领入口：对每条 unclaimed 走同样的去重 + 原子落盘 + claim。 */
export async function syncUnclaimedHubVisits(
  state: LifeState,
  http: HubVisitHttp,
  save: () => boolean,
  now: Date,
  onReminder?: (text: string) => void,
  isDirty?: () => boolean,
  /** 明确无路由 404（旧服未部署串门接口）时回调，便于客户端停掉后续探测。 */
  onUnsupported?: () => void,
  atHome?: boolean,
): Promise<ReceiveGiftResult[]> {
  if (isDirty?.()) return [];
  let res: HubHttpResult<{ visits: HubUnclaimedVisit[] }>;
  try {
    res = await http.listUnclaimed();
  } catch {
    return [];
  }
  if (!res.ok || !res.data) {
    if (res.status === 404 || res.errorCode === 'NOT_FOUND') onUnsupported?.();
    return [];
  }
  const out: ReceiveGiftResult[] = [];
  for (const v of res.data?.visits ?? []) {
    if (isDirty?.()) break;
    out.push(await receiveHubVisitGift(state, {
      visitId: v.visitId,
      gift: v.gift ?? null,
      visitorName: v.visitorPetId,
      source: 'unclaimed',
      http,
      save,
      now,
      onReminder,
      isDirty,
      atHome,
    }));
  }
  return out;
}
