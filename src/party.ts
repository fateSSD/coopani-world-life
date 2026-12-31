/**
 * 本体异步接龙式联机/单机聚会引擎（life_social kind="party"）。
 *
 * 严格遵循 SPEC-P3-CORE-PARTY-AND-FESTIVALS.md §3 与 llfe @ 3fe4cc3:src/routes/party.ts：
 * - 主办费（常规 ¥30 / 节庆 ¥50）仅扣 ownCash（own_only）销毁；仅无宾客取消凭终态墓碑原路退回 ownCash（幂等防双退）；
 * - 伴手礼估值 >= ¥15 且 nonResellable !== true（封死零花手信洗白），消耗后绝不进入主办可转卖库存；
 * - 新手豁免：state.job.days < 7 && ownCash < 100；
 * - 72h 边际递减：100% -> 60% -> 30%；
 * - 7 类单次原子民俗彩蛋（0-LLM、零印钱、零可转卖实物，moodFacets 正面增量受封顶保护）；
 * - 离线单机或 npcFallback: true 自动补 2 位本地熟脸 NPC 并落盘 history（上限 20，按 partyId 去重）。
 */

import { createHash } from 'node:crypto';
import type { LifeState } from './state.ts';
import { addSpecialtyItem, cookedDishStackKey, normCookedDishes } from './farm.ts';
import { creditWallet, type MoneyState } from './wallet.ts';
import { applyMoodFacetDelta, computeMoodBaselineOpts, computeTotalMood, defaultMoodFacets, type MoodFacets } from './mood-facets.ts';
import type { UiSlotCardPayload } from './ui-v2.ts';

const PARTY_MAX_GUESTS = 8;
export const PARTY_REGULAR_FEE = 30;
export const PARTY_FESTIVAL_FEE = 50;
export const PARTY_MIN_GIFT_VALUE = 15;
export const PARTY_NEWBIE_MAX_DAYS = 7;
export const PARTY_NEWBIE_MAX_OWN_CASH = 100;
export const PARTY_DECAY_WINDOW_MS = 72 * 3_600_000;
export const PARTY_HISTORY_LIMIT = 20;
export const PARTY_TTL_MS = 24 * 3_600_000;
export const PARTY_MAX_POS_FACET_SUM = 10;

export const LOCAL_PARTY_NPCS: readonly string[] = [
  '街口茶铺阿婆',
  '对门爱种菜的街坊',
  '社区书屋邻居',
];

export type PartyScope = 'same_town' | 'global';

export type PartyEggType =
  | 'coin_dumpling'
  | 'lantern_riddle'
  | 'mooncake_dice'
  | 'barmbrack'
  | 'wishbone'
  | 'gift_swap'
  | 'tea_toast';

export interface PartyEggResult {
  outcome: string;
  label: string;
  text: string;
  effects?: { cozy?: number; pride?: number; know?: number };
}

export interface PartyGuestRecord {
  guestPetId: string;
  displayName: string;
  townId?: string;
  giftName: string;
  giftValue: number;
  giftKind?: string;
  newbieExempt?: boolean;
  note?: string;
  eggType: PartyEggType;
  eggResult: PartyEggResult;
  joinedAt: string;
  isNpc?: boolean;
}

export interface PartyActiveHosted {
  partyId: string;
  scope: PartyScope;
  theme: string;
  festivalId: string;
  note: string;
  maxGuests: number;
  guestCount: number;
  hostFeeOwn: number;
  status: 'open' | 'settled' | 'cancelled';
  expiresAt: string;
  createdAt: string;
  mode: 'hub' | 'offline';
  hostPetId?: string;
  hubUrl?: string;
  partyPhotoId?: string;
  canCancel?: boolean;
  /** 本次聚会主办费在日桶的冲正凭据键（取消退款时按原日冲正一次）。 */
  curiositySpendKey?: string;
}

export interface PartySummaryRecord {
  partyId: string;
  hostPetId: string;
  hostName: string;
  townId: string;
  scope: PartyScope;
  theme: string;
  festivalId: string;
  note: string;
  maxGuests: number;
  guestCount: number;
  hostFeeOwn: number;
  npcFallback: boolean;
  settleReason: 'full' | 'expired' | 'offline' | 'early';
  createdAt?: string;
  settledAt: string;
  guests: PartyGuestRecord[];
  eggHighlights: Array<{ guestPetId: string; displayName: string; eggType: string; label: string }>;
  summaryText: string;
  rewardMult?: number;
  rewardDelta?: { social?: number; fun?: number; mood?: number };
  partyPhotoId?: string;
}

export interface PartyPendingHost {
  petId?: string;
  hubUrl?: string;
  note?: string;
  idemKey: string;
  fee: number;
  theme: string;
  festivalId: string;
  scope: PartyScope;
  maxGuests: number;
  ts: number;
  curiositySpendKey?: string;
}

type Dish = LifeState['cookedDishes'][number];
type Specialty = NonNullable<LifeState['specialties']>[number];
type PartyGiftHold = { kind: 'dish'; item: Dish } | { kind: 'specialty'; item: Specialty };
export interface PartyPendingJoin {
  idemKey: string;
  petId: string;
  hubUrl: string;
  intent: {
    partyId: string; giftName: string; giftValue: number; giftKind: 'dish' | 'specialty' | '';
    newbieExempt: boolean; note: string;
  };
  hold?: PartyGiftHold;
  /** 收到明确业务拒绝，但原物尚未安全放回。 */
  refused?: boolean;
}

/** 暂存的一份已离开可用库存。只归还原实例，撞号或改批次绝不按同名归还。 */
export function releasePartyGift(state: LifeState, pending: PartyPendingJoin): boolean {
  const { hold, intent } = pending;
  if (!hold) return intent.newbieExempt && !intent.giftKind;
  if (!hold.item?.id || hold.item.nonResellable || hold.kind !== intent.giftKind || hold.item.name !== intent.giftName) return false;
  if (hold.kind === 'dish' && hold.item.qty === 1) {
    const found = state.cookedDishes.filter(d => d.id === hold.item.id);
    const row = found[0];
    if (found.length > 1) return false;
    if (row) {
      const [current, original] = normCookedDishes([row, hold.item]);
      if (!current || !original || current.cookedAt !== original.cookedAt || current.orderId !== original.orderId
        || cookedDishStackKey(current) !== cookedDishStackKey(original)) return false;
    }
    if (row) row.qty += 1;
    else state.cookedDishes.push(hold.item);
    return true;
  }
  if (hold.kind !== 'specialty' || hold.item.charges !== 1 || hold.item.lockedInCabinet) return false;
  const item = hold.item;
  const bag = state.specialties ??= [];
  const found = bag.filter(s => s.id === item.id);
  const row = found[0];
  const display = state.homeDecor?.travelDisplaySlots ?? [];
  if (display.some(s => s.instanceId === item.id || (item.giftedPhotoId && s.giftedPhotoId === item.giftedPhotoId))
    || (item.giftedPhotoId && bag.some(s => s !== row && s.giftedPhotoId === item.giftedPhotoId))) return false;
  if (found.length > 1 || (row && (row.catalogId !== item.catalogId || row.name !== item.name
    || row.category !== item.category || row.tripId !== item.tripId || row.city !== item.city
    || !!row.unverifiedBatch !== !!item.unverifiedBatch || !!row.inferredCatalog !== !!item.inferredCatalog
    || row.lockedInCabinet || row.nonResellable))) return false;
  // 只向原实例退还。余件补拍后，沿用入袋规则分配独立实例，不能把新合照带给暂存件。
  const count = found.length;
  addSpecialtyItem(found, item);
  if (found.length > count) {
    const restored = found[count]!;
    if (bag.some(s => s.id === restored.id) || display.some(s => s.instanceId === restored.id)) return false;
    bag.push(restored);
  } else if (!row) return false;
  return true;
}

export interface PartyRuntimeState {
  pendingJoin?: PartyPendingJoin;
  activeHosted?: PartyActiveHosted | null;
  pendingHost?: PartyPendingHost | null;
  /** 回切旧端可能又预扣一笔。按原键保留所有未决单，不受纪要数量限制。 */
  otherHosts?: PartyPendingHost[];
  /** 本地原支付身份：仅同 partyId 可恢复该场聚会的日额冲正凭据，不关联其他聚会/真人交易。 */
  partySpendKeys?: Record<string, string>;
  rewardTimestamps: number[];
  history: PartySummaryRecord[];
  pendingCancelIds: string[];
  refundedPartyIds: string[];
}

export function pendingPartyHosts(ps: PartyRuntimeState): PartyPendingHost[] {
  return ps.pendingHost ? [ps.pendingHost, ...(ps.otherHosts ?? [])] : [];
}

export function freshPartyState(): PartyRuntimeState {
  return {
    activeHosted: null,
    pendingHost: null,
    rewardTimestamps: [],
    history: [],
    pendingCancelIds: [],
    refundedPartyIds: [],
  };
}

export function ensurePartyState(state: { partyState?: PartyRuntimeState }): PartyRuntimeState {
  if (!state.partyState || typeof state.partyState !== 'object') {
    state.partyState = freshPartyState();
  }
  return state.partyState;
}

function normStr(v: unknown, maxLen: number): string {
  return typeof v === 'string' ? v.trim().slice(0, maxLen) : '';
}

function normInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

/** 来宾席位不含主办。未指定时沿用旧场次及 Hub 的默认值。 */
export function normPartySeats(value: unknown): number {
  return normInt(value, 2, PARTY_MAX_GUESTS, 3);
}

function normGuestRecord(raw: unknown): PartyGuestRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const guestPetId = normStr(o.guestPetId, 80);
  const displayName = normStr(o.displayName, 60) || guestPetId;
  if (!guestPetId && !displayName) return null;
  const eggRaw = (o.eggResult && typeof o.eggResult === 'object') ? o.eggResult as Record<string, unknown> : {};
  const eggType = normEggType(o.eggType);
  return {
    guestPetId: guestPetId || `npc:${displayName}`,
    displayName,
    ...(o.townId ? { townId: normStr(o.townId, 40) } : {}),
    giftName: normStr(o.giftName, 60),
    giftValue: normInt(o.giftValue, 0, 9999, 0),
    ...(o.giftKind ? { giftKind: normStr(o.giftKind, 24) } : {}),
    ...(o.newbieExempt ? { newbieExempt: true } : {}),
    ...(o.note ? { note: normStr(o.note, 160) } : {}),
    eggType,
    eggResult: {
      outcome: normStr(eggRaw.outcome, 32) || 'toast',
      label: normStr(eggRaw.label, 40) || '茶签雅句',
      text: normStr(eggRaw.text, 160),
      ...(eggRaw.effects && typeof eggRaw.effects === 'object' ? { effects: eggRaw.effects as PartyEggResult['effects'] } : {}),
    },
    joinedAt: typeof o.joinedAt === 'string' && Number.isFinite(Date.parse(o.joinedAt)) ? o.joinedAt : new Date(0).toISOString(),
    ...(o.isNpc ? { isNpc: true } : {}),
  };
}

function normEggType(raw: unknown): PartyEggType {
  const s = String(raw ?? '').trim();
  if (
    s === 'coin_dumpling'
    || s === 'lantern_riddle'
    || s === 'mooncake_dice'
    || s === 'barmbrack'
    || s === 'wishbone'
    || s === 'gift_swap'
    || s === 'tea_toast'
  ) {
    return s;
  }
  return 'tea_toast';
}

function normSummaryRecord(raw: unknown): PartySummaryRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const partyId = normStr(o.partyId, 80);
  const theme = normStr(o.theme, 40);
  if (!partyId || !theme) return null;
  const guests = Array.isArray(o.guests)
    ? o.guests.map(normGuestRecord).filter((x): x is PartyGuestRecord => x !== null).slice(0, PARTY_MAX_GUESTS)
    : [];
  const highlights = Array.isArray(o.eggHighlights)
    ? o.eggHighlights
      .map((h) => {
        if (!h || typeof h !== 'object') return null;
        const ho = h as Record<string, unknown>;
        return {
          guestPetId: normStr(ho.guestPetId, 80),
          displayName: normStr(ho.displayName, 60),
          eggType: normStr(ho.eggType, 32),
          label: normStr(ho.label, 40),
        };
      })
      .filter((x): x is { guestPetId: string; displayName: string; eggType: string; label: string } => Boolean(x && x.label))
      .slice(0, PARTY_MAX_GUESTS)
    : [];
  const scope: PartyScope = o.scope === 'global' ? 'global' : 'same_town';
  const settleReason = o.settleReason === 'full' || o.settleReason === 'offline' || o.settleReason === 'early'
    ? o.settleReason
    : 'expired';
  const rewardMult = typeof o.rewardMult === 'number' && Number.isFinite(o.rewardMult)
    ? Math.max(0, Math.min(1, o.rewardMult))
    : undefined;
  const createdAt = typeof o.createdAt === 'string' && Number.isFinite(Date.parse(o.createdAt))
    ? o.createdAt
    : undefined;
  let rewardDelta: { social?: number; fun?: number; mood?: number } | undefined;
  if (o.rewardDelta && typeof o.rewardDelta === 'object' && !Array.isArray(o.rewardDelta)) {
    const rd = o.rewardDelta as Record<string, unknown>;
    const parsed: { social?: number; fun?: number; mood?: number } = {};
    if (typeof rd.social === 'number' && Number.isFinite(rd.social)) parsed.social = Math.max(0, Math.min(100, Math.round(rd.social)));
    if (typeof rd.fun === 'number' && Number.isFinite(rd.fun)) parsed.fun = Math.max(0, Math.min(100, Math.round(rd.fun)));
    if (typeof rd.mood === 'number' && Number.isFinite(rd.mood)) parsed.mood = Math.max(0, Math.min(100, Math.round(rd.mood)));
    if (Object.keys(parsed).length > 0) rewardDelta = parsed;
  }
  return {
    partyId,
    hostPetId: normStr(o.hostPetId, 80),
    hostName: normStr(o.hostName, 60),
    townId: normStr(o.townId, 40),
    scope,
    theme,
    festivalId: normStr(o.festivalId, 40),
    note: normStr(o.note, 160),
    maxGuests: normPartySeats(o.maxGuests),
    guestCount: normInt(o.guestCount, 0, PARTY_MAX_GUESTS, guests.length),
    hostFeeOwn: normInt(o.hostFeeOwn, 0, 500, PARTY_REGULAR_FEE),
    npcFallback: Boolean(o.npcFallback),
    settleReason,
    ...(createdAt ? { createdAt } : {}),
    settledAt: typeof o.settledAt === 'string' && Number.isFinite(Date.parse(o.settledAt)) ? o.settledAt : new Date(0).toISOString(),
    guests,
    eggHighlights: highlights,
    summaryText: normStr(o.summaryText, 240),
    ...(rewardMult !== undefined ? { rewardMult } : {}),
    ...(rewardDelta ? { rewardDelta } : {}),
    ...(typeof o.partyPhotoId === 'string' && o.partyPhotoId.trim() ? { partyPhotoId: normStr(o.partyPhotoId, 80) } : {}),
  };
}

export function normPartyState(raw: unknown): PartyRuntimeState | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  let activeHosted: PartyActiveHosted | null = null;
  if (o.activeHosted && typeof o.activeHosted === 'object') {
    const a = o.activeHosted as Record<string, unknown>;
    const partyId = normStr(a.partyId, 80);
    const theme = normStr(a.theme, 40);
    if (partyId && theme) {
      const status = a.status === 'settled' || a.status === 'cancelled' ? a.status : 'open';
      const maxGuests = normPartySeats(a.maxGuests);
      activeHosted = {
        partyId,
        scope: a.scope === 'global' ? 'global' : 'same_town',
        theme,
        festivalId: normStr(a.festivalId, 40),
        note: normStr(a.note, 160),
        maxGuests,
        guestCount: normInt(a.guestCount, 0, maxGuests, 0),
        hostFeeOwn: normInt(a.hostFeeOwn, 0, 500, PARTY_REGULAR_FEE),
        status,
        expiresAt: typeof a.expiresAt === 'string' && Number.isFinite(Date.parse(a.expiresAt)) ? a.expiresAt : new Date(0).toISOString(),
        createdAt: typeof a.createdAt === 'string' && Number.isFinite(Date.parse(a.createdAt)) ? a.createdAt : new Date(0).toISOString(),
        mode: a.mode === 'hub' ? 'hub' : 'offline',
        ...(typeof a.hostPetId === 'string' && a.hostPetId.trim() ? { hostPetId: normStr(a.hostPetId, 80) } : {}),
        ...(typeof a.hubUrl === 'string' && a.hubUrl.trim() ? { hubUrl: normStr(a.hubUrl, 240) } : {}),
        ...(typeof a.partyPhotoId === 'string' && a.partyPhotoId.trim() ? { partyPhotoId: normStr(a.partyPhotoId, 80) } : {}),
        ...(typeof a.canCancel === 'boolean' ? { canCancel: a.canCancel } : {}),
        ...(typeof a.curiositySpendKey === 'string' && a.curiositySpendKey ? { curiositySpendKey: a.curiositySpendKey.slice(0, 160) } : {}),
      };
    }
  }
  const hosts = new Map<string, PartyPendingHost>();
  for (const value of [o.pendingHost, ...(Array.isArray(o.otherHosts) ? o.otherHosts : [])]) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const p = value as Record<string, unknown>;
    const idemKey = normStr(p.idemKey, 100);
    const theme = normStr(p.theme, 40);
    const ts = Number(p.ts);
    if (idemKey && theme && Number.isFinite(ts) && ts > 0) {
      if (hosts.has(idemKey)) continue;
      hosts.set(idemKey, {
        idemKey,
        ...(typeof p.petId === 'string' ? { petId: p.petId, hubUrl: String(p.hubUrl ?? ''), note: normStr(p.note, 160) } : {}),
        fee: normInt(p.fee, 0, 500, PARTY_REGULAR_FEE),
        theme,
        festivalId: normStr(p.festivalId, 40),
        scope: p.scope === 'global' ? 'global' : 'same_town',
        maxGuests: normPartySeats(p.maxGuests),
        ts: Math.round(ts),
        ...(typeof p.curiositySpendKey === 'string' && p.curiositySpendKey ? { curiositySpendKey: p.curiositySpendKey.slice(0, 160) } : {}),
      });
    }
  }
  const [pendingHost = null, ...otherHosts] = hosts.values();
  const rewardTimestamps = Array.isArray(o.rewardTimestamps)
    ? o.rewardTimestamps.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0).slice(-32)
    : [];
  const seen = new Set<string>();
  const history: PartySummaryRecord[] = [];
  if (Array.isArray(o.history)) {
    for (const item of o.history) {
      const rec = normSummaryRecord(item);
      if (!rec || seen.has(rec.partyId)) continue;
      seen.add(rec.partyId);
      history.push(rec);
      if (history.length >= PARTY_HISTORY_LIMIT) break;
    }
  }
  const normIdArr = (v: unknown) => (
    Array.isArray(v)
      ? Array.from(new Set(v.map((x) => normStr(x, 80)).filter(Boolean))).slice(-60)
      : []
  );
  const partySpendKeys: Record<string, string> = {};
  if (o.partySpendKeys && typeof o.partySpendKeys === 'object' && !Array.isArray(o.partySpendKeys)) {
    for (const [partyId, key] of Object.entries(o.partySpendKeys as Record<string, unknown>)) {
      const pid = normStr(partyId, 80);
      const k = normStr(key, 160);
      if (pid && k) partySpendKeys[pid] = k;
    }
  }
  const spendEntries = Object.entries(partySpendKeys).slice(-60);
  return {
    activeHosted,
    pendingHost,
    ...(otherHosts.length ? { otherHosts } : {}),
    ...(o.pendingJoin && typeof o.pendingJoin === 'object' && (o.pendingJoin as PartyPendingJoin).intent?.partyId
      ? { pendingJoin: o.pendingJoin as PartyPendingJoin } : {}),
    ...(spendEntries.length ? { partySpendKeys: Object.fromEntries(spendEntries) } : {}),
    rewardTimestamps,
    history,
    pendingCancelIds: normIdArr(o.pendingCancelIds),
    refundedPartyIds: normIdArr(o.refundedPartyIds),
  };
}

export function partyFeeFor(festivalId: string): number {
  return String(festivalId || '').trim() ? PARTY_FESTIVAL_FEE : PARTY_REGULAR_FEE;
}

export function isPartyNewbieExempt(state: {
  job: { days: number };
  money: { ownCash?: number; cash: number };
}): boolean {
  const own = state.money.ownCash ?? state.money.cash;
  return state.job.days < PARTY_NEWBIE_MAX_DAYS && own < PARTY_NEWBIE_MAX_OWN_CASH;
}

export function partyDecayMultiplier(
  partyState: Pick<PartyRuntimeState, 'rewardTimestamps'> | undefined,
  nowMs: number,
): { count72h: number; mult: number } {
  const cutoff = nowMs - PARTY_DECAY_WINDOW_MS;
  const recent = (partyState?.rewardTimestamps ?? []).filter((ts) => Number.isFinite(ts) && ts >= cutoff && ts <= nowMs + 60_000);
  const count72h = recent.length;
  if (count72h <= 0) return { count72h: 0, mult: 1 };
  if (count72h === 1) return { count72h: 1, mult: 0.6 };
  return { count72h, mult: 0.3 };
}

export function partyRewardDelta(mult: number): {
  social: number;
  fun: number;
  cozy: number;
  pride: number;
} {
  const m = Math.max(0, Math.min(1, Number(mult) || 0));
  return {
    social: Math.round(24 * m),
    fun: Math.round(18 * m),
    cozy: Math.round(6 * m),
    pride: Math.round(3 * m),
  };
}

function deterministicRoll(seed: string, modulo: number): number {
  const hex = createHash('sha256').update(seed).digest('hex').slice(0, 8);
  return parseInt(hex, 16) % Math.max(1, modulo);
}

/** 与 llfe @ 3fe4cc3:src/routes/party.ts 100% 同步的 7 类彩蛋路由。 */
export function pickPartyEggType(festivalId: string, theme: string): PartyEggType {
  const fest = String(festivalId || '').trim().toLowerCase();
  const th = String(theme || '');
  if (['chuxi', 'spring_festival', 'xiaonian_north', 'xiaonian_south'].includes(fest) || /除夕|春节|守岁|饺子|小年/.test(th)) {
    return 'coin_dumpling';
  }
  if (fest === 'lantern' || fest === 'yuanxiao' || /元宵|花灯|汤圆/.test(th)) {
    return 'lantern_riddle';
  }
  if (fest === 'mid_autumn' || /中秋|博饼|月饼/.test(th)) {
    return 'mooncake_dice';
  }
  if (fest === 'halloween' || /万圣|占卜/.test(th)) {
    return 'barmbrack';
  }
  if (fest === 'thanksgiving' || /感恩|许愿骨/.test(th)) {
    return 'wishbone';
  }
  if (fest === 'christmas' || /圣诞|互换/.test(th)) {
    return 'gift_swap';
  }
  return 'tea_toast';
}

/** 离线单机 / NPC 补位使用的 7 类单次原子民俗彩蛋（零印钱、零可转卖实物）。 */
export function generateLocalFolkEgg(
  seed: string,
  festivalId: string,
  theme: string,
): { eggType: PartyEggType; eggResult: PartyEggResult } {
  const eggType = pickPartyEggType(festivalId, theme);
  const roll = deterministicRoll(`${seed}:${festivalId}:${eggType}`, 100);
  switch (eggType) {
    case 'coin_dumpling': {
      if (roll < 18) {
        return { eggType, eggResult: { outcome: 'coin', label: '福气硬币饺', text: '咬到了包着福气硬币的守岁饺，好彩头满格。（纪念彩头，不折现）', effects: { cozy: 6, pride: 3 } } };
      }
      if (roll < 40) {
        return { eggType, eggResult: { outcome: 'sweet', label: '糖心甜饺', text: '咬到一只暖融融的糖心饺，来年日子甜透了。', effects: { cozy: 5 } } };
      }
      return { eggType, eggResult: { outcome: 'savory', label: '鲜肉饺', text: '咬到一只汁水饱满的鲜肉饺，团圆滋味最踏实。', effects: { cozy: 3 } } };
    }
    case 'lantern_riddle': {
      const riddles = [
        '花灯谜底「团圆」，一猜即中。',
        '花灯谜底「暖风」，全场鼓掌喝彩。',
        '花灯谜底「归途」，笑声满院子。',
      ];
      return {
        eggType,
        eggResult: { outcome: 'solved', label: '猜中花灯字谜', text: riddles[roll % riddles.length]!, effects: { know: 1, pride: 3 } },
      };
    }
    case 'mooncake_dice': {
      const tiers = [
        { min: 0, outcome: 'zhuangyuan', label: '博饼状元', text: '六颗骰子一掷响亮，摘得今晚状元头彩。', cozy: 6 },
        { min: 10, outcome: 'bangyan', label: '博饼榜眼', text: '清脆一响拿下榜眼签，中秋月色正好。', cozy: 5 },
        { min: 25, outcome: 'jinshi', label: '博饼进士', text: '稳稳掷出进士好彩，满席道喜。', cozy: 4 },
        { min: 50, outcome: 'juren', label: '博饼举人', text: '掷出举人签，茶杯举起讨个吉兆。', cozy: 4 },
        { min: 75, outcome: 'xiucai', label: '博饼秀才', text: '秀才报喜，捧着月饼笑成一团。', cozy: 3 },
      ];
      const tier = [...tiers].reverse().find((t) => roll >= t.min) ?? tiers[4]!;
      return {
        eggType,
        eggResult: { outcome: tier.outcome, label: tier.label, text: tier.text, effects: { cozy: tier.cozy } },
      };
    }
    case 'barmbrack': {
      const signs = [
        { outcome: 'ring', label: '占卜金环签', text: '切到金环签，预示近期好事成双、缘分渐近。' },
        { outcome: 'token', label: '占卜福签', text: '切到福气签，寓意手头宽裕、诸事顺遂。（纪念彩头，不折现）' },
        { outcome: 'pea', label: '占卜豆子签', text: '切到小豆子签，提醒放慢脚步先攒好精力。' },
        { outcome: 'rag', label: '占卜布条签', text: '切到布条签，记着把好东西留到最值当的一刻。' },
      ];
      const sign = signs[roll % signs.length]!;
      return { eggType, eggResult: { ...sign, effects: { cozy: 3 } } };
    }
    case 'wishbone': {
      if (roll % 2 === 0) {
        return { eggType, eggResult: { outcome: 'big', label: '许愿骨大头', text: '掰到大头许愿骨，心愿稳稳写进备忘录。', effects: { pride: 4 } } };
      }
      return { eggType, eggResult: { outcome: 'small', label: '许愿骨暖心签', text: '掰到小头也收获满桌祝福，心底暖乎乎的。', effects: { cozy: 4 } } };
    }
    case 'gift_swap': {
      const cards = [
        { outcome: 'scarf', label: '纪念卡·格纹小围巾', text: '抽到一张「格纹小围巾」纪念文字卡，冬季添一份心意。' },
        { outcome: 'pine', label: '纪念卡·松果香薰', text: '抽到一张「松果香薰」纪念文字卡，留着清冽松木香。' },
        { outcome: 'coaster', label: '纪念卡·热红果杯垫', text: '抽到一张「热红果杯垫」纪念文字卡，满桌都是冬日暖意。' },
        { outcome: 'bell', label: '纪念卡·叮当小铃', text: '抽到一张「叮当小铃」纪念文字卡，轻轻一晃都是笑声。' },
      ];
      const card = cards[roll % cards.length]!;
      return { eggType, eggResult: { ...card, effects: { cozy: 3 } } };
    }
    case 'tea_toast':
    default: {
      const toasts = [
        '茶签云：风轻茶暖，老友常聚。',
        '茶签云：慢煮一壶好时光，万事不催。',
        '茶签云：灯下有茶，门外有风，眼前有邻。',
      ];
      return { eggType: 'tea_toast', eggResult: { outcome: 'toast', label: '茶签雅句', text: toasts[roll % toasts.length]!, effects: { cozy: 3 } } };
    }
  }
}

/** 补 2 位本地熟脸 NPC 街坊（单机发起或联机 npcFallback: true 时使用）。 */
export function pickLocalNpcGuests(
  partyId: string,
  festivalId: string,
  theme: string,
  townId: string,
  nowIso: string,
  count = 2,
): PartyGuestRecord[] {
  const pool = [...LOCAL_PARTY_NPCS];
  const start = deterministicRoll(`npc:${partyId}`, pool.length);
  const picked: string[] = [];
  for (let i = 0; i < Math.min(count, pool.length); i += 1) {
    picked.push(pool[(start + i) % pool.length]!);
  }
  const gifts = ['自泡茉莉清茶', '一碟盐水煮花生', '几块家常桂花糕'];
  return picked.map((name, idx) => {
    const { eggType, eggResult } = generateLocalFolkEgg(`${partyId}:npc:${idx}:${name}`, festivalId, theme);
    return {
      guestPetId: `npc:${idx}:${name}`,
      displayName: name,
      townId,
      giftName: gifts[(start + idx) % gifts.length]!,
      giftValue: 18,
      giftKind: 'npc',
      newbieExempt: false,
      note: '听说开茶会，顺路带点小茶点来凑热闹。',
      eggType,
      eggResult,
      joinedAt: nowIso,
      isNpc: true,
    };
  });
}

export interface PartyGiftCheckResult {
  hold?: PartyGiftHold;
  ok: boolean;
  reason?: string;
  giftName?: string;
  giftValue?: number;
  giftKind?: 'dish' | 'specialty';
  consume?: () => boolean;
}

/**
 * 校验并准备聚会伴手礼（优先 cookedDishes，其次 specialties）。
 * 严禁使用 nonResellable === true 的零花手信；估值必须 >= ¥15。
 * 消耗仅减少本人数量/次数，绝不流入主办可转卖库存。
 */
export function checkPartyGift(
  state: { cookedDishes?: Array<Dish & { suggestedPrice?: number }>; specialties?: Specialty[] },
  giftQuery: string,
  lookupDishPrice: (name: string, recipeId?: string) => number,
  lookupSpecialtyPrice: (name: string, catalogId?: string) => number,
): PartyGiftCheckResult {
  const q = String(giftQuery || '').trim();
  if (!q) {
    return { ok: false, reason: `非新手赴约须携带估值 >= ¥${PARTY_MIN_GIFT_VALUE} 且非零花购买的成品菜或城市特产作伴手礼。` };
  }
  const qLow = q.toLowerCase();

  const dishes = (state.cookedDishes ?? []).filter((d) => d.qty > 0 && (d.name === q || d.id === q || d.name.toLowerCase().includes(qLow)));
  if (dishes.length > 0) {
    const sellable = dishes.filter((d) => d.nonResellable !== true);
    if (sellable.length === 0) {
      return { ok: false, reason: `「${dishes[0]!.name}」属于零花/不可转卖物品，不能用作聚会伴手礼，请换一份自有成品菜或特产。` };
    }
    const target = sellable[0]!;
    const val = Math.round(Number(target.suggestedPrice) || lookupDishPrice(target.name, target.recipeId) || 0);
    if (val < PARTY_MIN_GIFT_VALUE) {
      return { ok: false, reason: `「${target.name}」估值 ¥${val}，低于聚会伴手礼门槛 ¥${PARTY_MIN_GIFT_VALUE}，请换一份更有分量的菜肴或特产。` };
    }
    return {
      ok: true,
      giftName: target.name,
      giftValue: val,
      giftKind: 'dish',
      hold: { kind: 'dish', item: { ...target, qty: 1 } },
      consume: () => {
        if (!target.id || !state.cookedDishes || state.cookedDishes.filter(row => row.id === target.id).length !== 1) return false;
        const idx = state.cookedDishes.findIndex((d) => d === target && d.qty > 0);
        if (idx < 0) return false;
        state.cookedDishes[idx]!.qty -= 1;
        if (state.cookedDishes[idx]!.qty <= 0) state.cookedDishes.splice(idx, 1);
        return true;
      },
    };
  }

  const specs = (state.specialties ?? []).filter((s) => s.charges > 0 && !s.lockedInCabinet && (s.name === q || s.id === q || s.name.toLowerCase().includes(qLow)));
  if (specs.length > 0) {
    const sellable = specs.filter((s) => s.nonResellable !== true);
    if (sellable.length === 0) {
      return { ok: false, reason: `「${specs[0]!.name}」属于零花购买的不可转卖手信，不能用作聚会伴手礼。` };
    }
    const target = sellable[0]!;
    const val = Math.round(lookupSpecialtyPrice(target.name, target.catalogId ?? target.id) || 0);
    if (val < PARTY_MIN_GIFT_VALUE) {
      return { ok: false, reason: `「${target.name}」估值 ¥${val}，低于聚会伴手礼门槛 ¥${PARTY_MIN_GIFT_VALUE}，请换一份特产或成品菜。` };
    }
    return {
      ok: true,
      giftName: target.name,
      giftValue: val,
      giftKind: 'specialty',
      hold: { kind: 'specialty', item: { ...target, charges: 1 } },
      consume: () => {
        if (!target.id || !state.specialties || state.specialties.filter(row => row.id === target.id).length !== 1) return false;
        const idx = state.specialties.findIndex((s) => s === target && s.charges > 0);
        if (idx < 0) return false;
        state.specialties[idx]!.charges -= 1;
        if (state.specialties[idx]!.charges <= 0) state.specialties.splice(idx, 1);
        return true;
      },
    };
  }

  return { ok: false, reason: `手头没有找到可作伴手礼的「${q}」（仅支持成品菜格或未锁展柜的城市特产，且估值 >= ¥${PARTY_MIN_GIFT_VALUE}）。` };
}

/** 原子记录聚会纪要（按 partyId 去重、上限 20 条）并结算 72h 边际递减收益。 */
export function recordPartyHistory(
  state: {
    partyState?: PartyRuntimeState;
    vitals: { social: number; fun: number };
    knowledge?: number;
    moodFacets?: MoodFacets;
    mood?: number;
    homeDecor?: Parameters<typeof computeMoodBaselineOpts>[0]['homeDecor'];
  },
  summary: PartySummaryRecord,
  nowMs: number,
  opts: { strictHome?: boolean; applyReward?: boolean; selfPetId?: string } = {},
): {
  added: boolean;
  appliedReward: boolean;
  rewardMult: number;
  delta: { social: number; fun: number; cozy: number; pride: number; know?: number } | null;
} {
  const ps = ensurePartyState(state);
  if (ps.history.some((h) => h.partyId === summary.partyId)) {
    return { added: false, appliedReward: false, rewardMult: 0, delta: null };
  }

  let rewardMult = 0;
  let delta: { social: number; fun: number; cozy: number; pride: number; know?: number } | null = null;
  let appliedReward = false;
  if (opts.applyReward !== false) {
    const decay = partyDecayMultiplier(ps, nowMs);
    rewardMult = decay.mult;
    const base = partyRewardDelta(rewardMult);
    // P2-2：应用单次原子民俗彩蛋效果（严禁印钱；正面 moodFacets 与基础奖励合并封顶 <= 10）
    const selfId = String(opts.selfPetId || '').trim();
    const matchedGuests = selfId
      ? summary.guests.filter((g) => g.guestPetId === selfId)
      : summary.guests;
    const eggPool = matchedGuests.length > 0 ? matchedGuests : summary.guests;
    let eggCozy = 0;
    let eggPride = 0;
    let eggKnow = 0;
    for (const g of eggPool) {
      const eff = g.eggResult?.effects;
      if (!eff || typeof eff !== 'object') continue;
      const ec = Number(eff.cozy);
      const ep = Number(eff.pride);
      const ek = Number(eff.know);
      if (Number.isFinite(ec) && ec > eggCozy) eggCozy = Math.min(6, Math.round(ec));
      if (Number.isFinite(ep) && ep > eggPride) eggPride = Math.min(6, Math.round(ep));
      if (Number.isFinite(ek) && ek > eggKnow) eggKnow = Math.min(2, Math.round(ek));
    }
    const rawCozy = Math.max(0, base.cozy + eggCozy);
    const rawPride = Math.max(0, base.pride + eggPride);
    const capCozy = Math.min(rawCozy, PARTY_MAX_POS_FACET_SUM);
    const capPride = Math.min(rawPride, Math.max(0, PARTY_MAX_POS_FACET_SUM - capCozy));
    if (eggKnow > 0 && typeof state.knowledge === 'number' && Number.isFinite(state.knowledge)) {
      state.knowledge = Math.round(Math.min(100, state.knowledge + eggKnow) * 100) / 100;
    }
    delta = {
      social: base.social,
      fun: base.fun,
      cozy: capCozy,
      pride: capPride,
      ...(eggKnow > 0 ? { know: eggKnow } : {}),
    };
    state.vitals.social = Math.max(0, Math.min(100, state.vitals.social + delta.social));
    state.vitals.fun = Math.max(0, Math.min(100, state.vitals.fun + delta.fun));
    state.moodFacets = applyMoodFacetDelta(state.moodFacets ?? defaultMoodFacets(), { cozy: capCozy, pride: capPride });
    state.mood = computeTotalMood(state.moodFacets, computeMoodBaselineOpts(state, opts.strictHome !== false));
    const cutoff = nowMs - PARTY_DECAY_WINDOW_MS;
    ps.rewardTimestamps = [...ps.rewardTimestamps.filter((ts) => ts >= cutoff), nowMs].slice(-32);
    appliedReward = true;
  }

  const inheritedCreatedAt =
    (typeof summary.createdAt === 'string' && Number.isFinite(Date.parse(summary.createdAt)))
      ? summary.createdAt
      : (ps.activeHosted && ps.activeHosted.partyId === summary.partyId && typeof ps.activeHosted.createdAt === 'string' && Number.isFinite(Date.parse(ps.activeHosted.createdAt)))
        ? ps.activeHosted.createdAt
        : undefined;
  const inheritedPhotoId =
    (typeof summary.partyPhotoId === 'string' && summary.partyPhotoId.trim())
      ? summary.partyPhotoId.trim()
      : (ps.activeHosted && ps.activeHosted.partyId === summary.partyId && typeof ps.activeHosted.partyPhotoId === 'string' && ps.activeHosted.partyPhotoId.trim())
        ? ps.activeHosted.partyPhotoId.trim()
        : undefined;
  const computedRewardDelta = appliedReward && delta
    ? {
      social: delta.social,
      fun: delta.fun,
      ...(delta.cozy + delta.pride > 0 ? { mood: delta.cozy + delta.pride } : {}),
    }
    : summary.rewardDelta;
  const stored: PartySummaryRecord = {
    ...summary,
    ...(inheritedCreatedAt ? { createdAt: inheritedCreatedAt } : {}),
    ...(inheritedPhotoId ? { partyPhotoId: inheritedPhotoId } : {}),
    ...(appliedReward ? { rewardMult } : {}),
    ...(computedRewardDelta ? { rewardDelta: computedRewardDelta } : {}),
  };
  ps.history = [stored, ...ps.history].slice(0, PARTY_HISTORY_LIMIT);
  if (ps.activeHosted && ps.activeHosted.partyId === summary.partyId) {
    ps.activeHosted = null;
  }
  return { added: true, appliedReward, rewardMult, delta };
}

/** 仅在无宾客取消且服务端/本地确认 cancelled 墓碑时原路退回 ownCash（幂等防重放双退）。 */
export function refundCancelledParty(
  state: { money: MoneyState; partyState?: PartyRuntimeState },
  partyId: string,
  feeAmount: number,
): { refunded: number; alreadyRefunded: boolean } {
  const ps = ensurePartyState(state);
  if (ps.refundedPartyIds.includes(partyId)) {
    return { refunded: 0, alreadyRefunded: true };
  }
  const amt = Math.max(0, Math.round(Number(feeAmount) || 0));
  if (amt > 0) {
    creditWallet(state, amt, 'own', { countAsEarned: false });
  }
  ps.refundedPartyIds = [...ps.refundedPartyIds, partyId].slice(-60);
  ps.pendingCancelIds = ps.pendingCancelIds.filter((id) => id !== partyId);
  if (ps.activeHosted && ps.activeHosted.partyId === partyId) {
    ps.activeHosted = null;
  }
  return { refunded: amt, alreadyRefunded: false };
}

export function partyAvailability(active: PartyActiveHosted, nowMs: number) {
  const expired = Date.parse(active.expiresAt) <= nowMs;
  return { expired, canCancel: !expired && active.guestCount === 0 && active.canCancel !== false };
}

export interface PartyPanelView {
  activeHosted: (PartyActiveHosted & { scopeLabel: string; remainingMinutes: number; expired: boolean; canCancel: boolean }) | null;
  history: Array<PartySummaryRecord & { scopeLabel: string; reasonLabel: string }>;
  recent72hCount: number;
  nextRewardPct: number;
  readOnly: true;
}

export function buildPartyPanelView(
  partyState: PartyRuntimeState | undefined,
  nowMs: number,
): PartyPanelView {
  const active = partyState?.activeHosted && partyState.activeHosted.status === 'open'
    ? {
      ...partyState.activeHosted,
      ...partyAvailability(partyState.activeHosted, nowMs),
      scopeLabel: partyState.activeHosted.scope === 'global' ? '全服' : '同城',
      remainingMinutes: Math.max(0, Math.round((Date.parse(partyState.activeHosted.expiresAt) - nowMs) / 60_000)),
    }
    : null;
  const history = (partyState?.history ?? []).slice(0, PARTY_HISTORY_LIMIT).map((h) => ({
    ...h,
    scopeLabel: h.scope === 'global' ? '全服' : '同城',
    reasonLabel: h.npcFallback
      ? '熟脸街坊补位'
      : h.settleReason === 'full'
        ? '满员收席'
        : h.settleReason === 'early'
          ? '提前开席'
          : h.settleReason === 'offline'
            ? '本地成席'
            : '到期收束',
  }));
  const decay = partyDecayMultiplier(partyState, nowMs);
  return {
    activeHosted: active,
    history,
    recent72hCount: decay.count72h,
    nextRewardPct: Math.round(decay.mult * 100),
    readOnly: true,
  };
}

export function partySettleReasonLabel(h: Pick<PartySummaryRecord, 'npcFallback' | 'settleReason'>): string {
  if (h.npcFallback) return '熟脸街坊补位';
  if (h.settleReason === 'full') return '满员收席';
  if (h.settleReason === 'early') return '提前开席';
  if (h.settleReason === 'offline') return '本地成席';
  return '到期收席';
}

export function formatPartyDuration(createdAt?: string, settledAt?: string): string {
  if (!createdAt || !settledAt) return '';
  const startMs = Date.parse(createdAt);
  const endMs = Date.parse(settledAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return '';
  const totalSec = Math.max(1, Math.round((endMs - startMs) / 1000));
  if (totalSec < 60) return `${totalSec} 秒`;
  const totalMin = Math.floor(totalSec / 60);
  const remSec = totalSec % 60;
  if (totalMin < 60) return remSec > 0 ? `${totalMin} 分 ${remSec} 秒` : `${totalMin} 分钟`;
  const hours = Math.floor(totalMin / 60);
  const remMin = totalMin % 60;
  return remMin > 0 ? `${hours} 小时 ${remMin} 分` : `${hours} 小时`;
}

const PARTY_RECENT_OVERVIEW_WINDOW_MS = 30 * 60_000;

/**
 * 进行中聚会返回 `party_active_overview`；
 * 无进行中聚会但最近 1 场在 30 分钟内刚收席时，返回 1 张只读过渡回执卡 `party_recent_settled_overview`；
 * 超过 30 分钟或无历史记录时严格返回 null（零永久空占位）。
 */
export function buildPartyOverviewSlotCard(
  partyState: PartyRuntimeState | undefined,
  nowMs: number,
): UiSlotCardPayload | null {
  const active = partyState?.activeHosted;
  if (!active || active.status !== 'open') {
    const latest = partyState?.history?.[0];
    if (!latest || !latest.settledAt) return null;
    const settledMs = Date.parse(latest.settledAt);
    const ageMs = nowMs - settledMs;
    if (!Number.isFinite(settledMs) || ageMs < 0 || ageMs > PARTY_RECENT_OVERVIEW_WINDOW_MS) return null;
    const reasonLabel = partySettleReasonLabel(latest);
    const guests = Array.isArray(latest.guests) ? latest.guests : [];
    const guestBrief = guests.slice(0, 4).map((g) => (
      g.newbieExempt
        ? `${g.displayName}（免礼）`
        : g.giftName
          ? `${g.displayName}（${g.giftName}）`
          : g.displayName
    )).join('、');
    const guestMore = guests.length > 4 ? `等 ${guests.length} 位` : '';
    const durTxt = formatPartyDuration(latest.createdAt, latest.settledAt);
    const rd = latest.rewardDelta;
    const rewardParts: string[] = [];
    if (rd && typeof rd.social === 'number' && rd.social > 0) rewardParts.push(`社交 +${rd.social}`);
    if (rd && typeof rd.fun === 'number' && rd.fun > 0) rewardParts.push(`娱乐 +${rd.fun}`);
    if (rd && typeof rd.mood === 'number' && rd.mood > 0) rewardParts.push(`心情 +${rd.mood}`);
    return {
      modId: 'party_recent_settled_overview',
      slot: 'overview_widgets',
      order: 4,
      title: '🏮 刚刚收席的邻里聚会',
      badgeText: reasonLabel,
      readOnly: true,
      blocks: [
        {
          type: 'kv',
          items: [
            { label: '主题', value: latest.theme, tone: 'ok' },
            { label: '宾客', value: guestBrief ? `${latest.guestCount} 位（${guestBrief}${guestMore ? ` ${guestMore}` : ''}）` : `${latest.guestCount} 位街坊`, tone: 'default' },
            ...(durTxt ? [{ label: '历时', value: durTxt, tone: 'default' as const }] : []),
            ...(rewardParts.length ? [{ label: '收益', value: rewardParts.join(' · '), tone: 'ok' as const }] : []),
          ],
        },
        {
          type: 'note',
          text: '收益已入账，完整纪要见成长 → 社交与旅行。',
        },
      ],
    };
  }
  const { expired, canCancel } = partyAvailability(active, nowMs);
  const remMin = Math.max(0, Math.round((Date.parse(active.expiresAt) - nowMs) / 60_000));
  const remHours = Math.floor(remMin / 60);
  const remMins = remMin % 60;
  const countdown = remHours > 0 ? `${remHours} 小时 ${remMins} 分` : `${remMins} 分钟`;
  const scopeLabel = active.scope === 'global' ? '全服' : '同城';
  return {
    modId: 'party_active_overview',
    slot: 'overview_widgets',
    order: 4,
    title: expired ? '待收束的邻里聚会' : '进行中的邻里聚会',
    badgeText: scopeLabel,
    readOnly: true,
    blocks: [
      {
        type: 'progress',
        label: active.theme,
        current: active.guestCount,
        max: active.maxGuests,
        hint: `席位 ${active.guestCount}/${active.maxGuests} · 剩余 ${countdown}`,
      },
      {
        type: 'kv',
        items: [
          { label: '范围', value: scopeLabel, tone: 'ok' },
          { label: '开销', value: `自有 ¥${active.hostFeeOwn}`, tone: 'own' },
          ...(active.note ? [{ label: '祝词', value: active.note, tone: 'default' as const }] : []),
        ],
      },
      {
        type: 'note',
        text: expired
          ? '聚会已到期，不能取消退费。可请桌宠按到期结果收席，也可等待自动收束。'
          : active.guestCount >= 1
          ? `异步挂起不占时间，等待期间可照常打工/出门/吃饭/串门；已有 ${active.guestCount} 位街坊入席，可随时对桌宠说「现在提前开席」，满员或 24h 到期也会自动收束。`
          : canCancel
            ? '异步挂起不占时间，等待期间可照常打工/出门/吃饭/串门。未到期空桌可取消退费，费用仅退原支付档。'
            : '当前不能取消退费，请先核对聚会状态。',
      },
    ],
  };
}
