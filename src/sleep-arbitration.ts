/**
 * 单 37：桌宠睡眠三级只读仲裁（P1_travel > P2_home > P3_awake）。
 *
 * Life 侧在 `state.ts` 的 `advance()` 与 `world.ts` 的 `broadcastLife()` 中共用
 * 同一纯函数结果，并写入 `life-public.json` 的 `sleepSlice`；只读、无第 7 主导航、
 * 零遥控按钮。结构与 Journey 侧 `sleep-arbitration.ts` 契约一致（不跨仓 import）。
 */

export const TRAVEL_SLEEP_TTL_MS = 14 * 3_600_000;

export type SleepArbitrationLevel = 'P1_travel' | 'P2_home' | 'P3_awake';

export interface TravelSleepSlice {
  readonly active: boolean;
  /** 单 37 返修：与 Life 真实睡眠会话同一非空 ID；旧档 synthetic `ride:*`/`stay:*` 按迁移规则映射。 */
  readonly sleepSessionId: string;
  readonly sleepTag: string;
  readonly roomTypeId: string | null;
  readonly modeId?: string;
  /** 行程/车次标识单独保存，不再充当睡眠会话 ID。 */
  readonly legId?: string | null;
  readonly rideId?: string | null;
  readonly tripId?: string;
  readonly stayKey?: string;
  readonly startedAtMs: number;
  /** Life 已知的本次自然到点醒时刻（真实入睡起点的 planned wake）。 */
  readonly plannedWakeAtMs?: number | null;
  readonly expiresAtMs: number;
  readonly endedAtMs?: number | null;
  readonly endReason?: 'early_wake' | 'natural_wake' | 'expired' | 'home' | 'session_replaced' | null;
}

/** 与 Journey `ValidSleepSegment` 对齐的有效睡段（附带 durationMs/sessionId 等别名便于核验）。 */
export interface ValidSleepSegmentRecord {
  readonly sleepSessionId: string;
  readonly sessionId?: string;
  readonly startedAtMs: number;
  readonly endedAtMs: number;
  readonly durationMs: number;
  readonly roomTypeId: string | null;
  readonly sleepTag: string;
  readonly legId?: string | null;
  readonly wakeReason: 'natural_wake' | 'early_wake' | 'home' | 'expired';
  readonly naturalWake?: boolean;
}

/** 单 37 返修：持久化「同次有效睡段」（sessionId / 真实起止 / 时长 / 是否自然到点醒）。 */
export interface SleepSegmentRecord {
  readonly sessionId: string;
  readonly startedAtMs: number;
  readonly endedAtMs: number;
  readonly durationMs: number;
  readonly naturalWake: boolean;
  readonly endReason: 'enough' | 'short' | 'hungry' | 'early_wake';
  readonly roomTypeId?: string | null;
  readonly sleepTag?: string;
  readonly legId?: string | null;
  readonly p1TravelSleep?: boolean;
  readonly recoveryApplied?: boolean;
}

export interface SleepWakeSettlement {
  readonly p1Eligible: boolean;
  readonly sessionId: string | null;
  readonly startedAtMs: number | null;
  readonly endedAtMs: number | null;
  readonly expiresAtMs: number | null;
  readonly roomTypeId: string | null;
  readonly nightRecovery: SleepNightRecovery | null;
  readonly reason: string;
}

/** 四档房型睡眠系数（与 Journey `plan/lodging.ts` ROOM_TYPES 对齐）。 */
export interface RoomTypeSleepSpec {
  readonly id: string;
  readonly sleepTag: string;
  readonly cozyDelta: number;
  readonly fatigueExtraRelief: number;
  readonly inspirationKind: 'fellow_traveler' | 'food_photo' | null;
  readonly priceQuality: 'unverified';
}

export const LIFE_ROOM_TYPE_SLEEP_SPECS: Readonly<Record<string, RoomTypeSleepSpec>> = {
  hostel_bunk: {
    id: 'hostel_bunk',
    sleepTag: 'sleep_travel_hostel',
    cozyDelta: -3,
    fatigueExtraRelief: 0,
    inspirationKind: 'fellow_traveler',
    priceQuality: 'unverified',
  },
  budget_std: {
    id: 'budget_std',
    sleepTag: 'sleep_travel_std',
    cozyDelta: 0,
    fatigueExtraRelief: 0,
    inspirationKind: null,
    priceQuality: 'unverified',
  },
  comfort_king: {
    id: 'comfort_king',
    sleepTag: 'sleep_travel_comfort',
    cozyDelta: 4,
    fatigueExtraRelief: 0.15,
    inspirationKind: null,
    priceQuality: 'unverified',
  },
  scenic_suite: {
    id: 'scenic_suite',
    sleepTag: 'sleep_travel_suite',
    cozyDelta: 8,
    fatigueExtraRelief: 0.25,
    inspirationKind: 'food_photo',
    priceQuality: 'unverified',
  },
};

/** Life 侧卧室家具 nightDecayRelief 镜像表（与 home-decor 定义保持一致）。 */
export const HOME_BEDROOM_RELIEF_TABLE: Readonly<Record<string, number>> = {
  bd_bed_single: 0.05,
  bd_bed_whale: 0.12,
  bd_humidifier: 0.06,
  bd_ac_sleep: 0.15,
  bd_curtain_blackout: 0.04,
};

export const HOME_NIGHT_DECAY_RELIEF_CAP = 0.30;

/** 5 张床具 PNG 九层夹心的图层槽位预留（P2 居家才启用；不伪造 PNG 文件）。 */
export const BED_LAYER_SLOTS = [
  'bedLayer:single', 'bedLayer:whale', 'bedLayer:loft', 'bedLayer:tatami', 'bedLayer:camp',
] as const;

export interface SleepNightRecovery {
  readonly roomTypeId: string;
  readonly sleepTag: string;
  readonly fatigueExtraRelief: number;
  readonly cozyDelta: number;
  readonly inspirationKind: string | null;
  readonly priceQuality: 'unverified';
}

export interface LifeSleepStateLike {
  readonly asleepFrom?: string | null;
  readonly asleepUntil?: string | null;
  readonly sleepSessionId?: string | null;
  readonly earlyWakeSessionId?: string | null;
  readonly lastSleepWake?: { readonly sessionId?: string; readonly reason?: string } | null;
  readonly sleepSegments?: Readonly<Record<string, SleepSegmentRecord>> | null;
  readonly lastSleepSegment?: SleepSegmentRecord | null;
  readonly validSleepSegments?: readonly ValidSleepSegmentRecord[] | null;
  readonly homeDecor?: {
    readonly ownedIds?: readonly string[];
    readonly placed?: Readonly<Record<string, string>>;
  } | null;
  readonly homeNightDecayRelief?: number;
  readonly nightDecayRelief?: number;
  readonly atHome?: boolean;
}

export interface JourneySleepViewLike {
  readonly phase?: string;
  readonly travelSleepSlice?: TravelSleepSlice | null;
  readonly roomTypeId?: string | null;
  readonly appliedSleepSessionIds?: readonly string[];
}

export interface SleepArbitrationSlice {
  readonly level: SleepArbitrationLevel;
  readonly asleep: boolean;
  readonly sleepSessionId: string | null;
  readonly sleepTag: string | null;
  readonly roomTypeId: string | null;
  readonly startedAtMs: number | null;
  readonly expiresAtMs: number | null;
  readonly applyHomeBedBonus: boolean;
  readonly nightDecayRelief: number;
  readonly nightRecovery: SleepNightRecovery | null;
  readonly sleepLinkUnlocked: boolean;
  readonly bedLayerPngSlot: string | null;
  readonly recoveryAppliedKey: string | null;
  readonly shouldApplyRecovery: boolean;
  readonly reason: string;
}

export function lifeIsAsleep(state: LifeSleepStateLike | null | undefined, nowMs: number): boolean {
  if (!state) return false;
  const f = Date.parse(String(state.asleepFrom ?? ''));
  const u = Date.parse(String(state.asleepUntil ?? ''));
  return Number.isFinite(f) && Number.isFinite(u) && u > f && u > nowMs;
}

/**
 * 严格读取当前睡眠会话 ID：必须由 Life 显式写入且非空；空会话绝不命中 P1。
 */
export function resolveLifeSleepSessionId(state: LifeSleepStateLike | null | undefined): string | null {
  if (!state) return null;
  const raw = typeof state.sleepSessionId === 'string' ? state.sleepSessionId.trim() : '';
  return raw || null;
}

/**
 * 共同稳定迁移规则：旧档缺省睡眠会话 ID 时由真实入睡起点生成
 * `sleep:<Math.round(asleepFromMs)>`；只在 Life 读档 normalize 阶段写入，不用于空会话仲裁。
 */
export function migrateLifeSleepSessionId(state: LifeSleepStateLike | null | undefined): string | null {
  const raw = resolveLifeSleepSessionId(state);
  if (raw) return raw;
  const from = Date.parse(String(state?.asleepFrom ?? ''));
  return Number.isFinite(from) ? `sleep:${Math.round(from)}` : null;
}

const LEGACY_SYNTHETIC_SLEEP_SESSION_RE = /^(?:ride|stay):/;

function resolveSleepTiming(
  state: LifeSleepStateLike | null | undefined,
  slice: TravelSleepSlice | null,
  opts?: { segment?: SleepSegmentRecord },
): { sessionId: string; startedAtMs: number; expiresAtMs: number; legacySynthetic: boolean; rawSessionId: string } | null {
  if (!slice) return null;
  const rawSessionId = typeof slice.sleepSessionId === 'string' ? slice.sleepSessionId.trim() : '';
  if (!rawSessionId) return null;
  const stateSession = resolveLifeSleepSessionId(state);
  if (!stateSession) return null;
  const legacySynthetic = LEGACY_SYNTHETIC_SLEEP_SESSION_RE.test(rawSessionId);
  const realStartMs = opts?.segment
    ? opts.segment.startedAtMs
    : Date.parse(String(state?.asleepFrom ?? ''));
  if (legacySynthetic) {
    /* 旧档 synthetic 会话（ride: 或 stay: 前缀）仅在真实睡段与切片时间范围重叠时迁移到当前真实会话。 */
    const sliceStart = Number(slice.startedAtMs);
    const sliceExpires = Number.isFinite(Number(slice.expiresAtMs))
      ? Number(slice.expiresAtMs)
      : sliceStart + TRAVEL_SLEEP_TTL_MS;
    const overlap = Number.isFinite(realStartMs)
      && (!Number.isFinite(sliceStart) || sliceStart <= realStartMs + TRAVEL_SLEEP_TTL_MS)
      && (!Number.isFinite(sliceExpires) || sliceExpires >= realStartMs);
    if (!overlap) return null;
  } else if (rawSessionId !== stateSession) {
    return null;
  }
  const startedAtMs = Number.isFinite(realStartMs) ? realStartMs : Number(slice.startedAtMs);
  if (!Number.isFinite(startedAtMs)) return null;
  return {
    sessionId: stateSession,
    startedAtMs,
    expiresAtMs: startedAtMs + TRAVEL_SLEEP_TTL_MS,
    legacySynthetic,
    rawSessionId,
  };
}

/** 历史睡段醒来恢复结算（自然到点醒才生效；不延长实时 P1，不依赖实时 slice.active）。 */
export function resolveSleepWakeSettlement(
  state: LifeSleepStateLike | null | undefined,
  journeyView: JourneySleepViewLike | null | undefined,
  segment: SleepSegmentRecord | null | undefined,
): SleepWakeSettlement {
  const failWide = (reason: string): SleepWakeSettlement => ({
    p1Eligible: false,
    sessionId: segment?.sessionId ?? null,
    startedAtMs: segment?.startedAtMs ?? null,
    endedAtMs: segment?.endedAtMs ?? null,
    expiresAtMs: segment ? segment.startedAtMs + TRAVEL_SLEEP_TTL_MS : null,
    roomTypeId: null,
    nightRecovery: null,
    reason,
  });
  if (!segment) return failWide('无历史睡段记录');
  const sid = typeof segment.sessionId === 'string' ? segment.sessionId.trim() : '';
  if (!sid) return failWide('空睡眠会话不得命中 P1');
  if (!segment.naturalWake) return failWide('真早醒不按 P1 恢复结算');
  if (!Number.isFinite(segment.startedAtMs) || !Number.isFinite(segment.endedAtMs) || segment.endedAtMs < segment.startedAtMs) {
    return failWide('睡段起止时间非法');
  }
  if (state?.earlyWakeSessionId === sid) return failWide('早醒记录命中，不结算 P1 恢复');
  if (state?.lastSleepWake?.sessionId === sid
    && (state.lastSleepWake.reason === 'hungry' || state.lastSleepWake.reason === 'early_wake')) {
    return failWide('早醒结束记录命中，不结算 P1 恢复');
  }
  const stateSession = resolveLifeSleepSessionId(state);
  if (!stateSession || stateSession !== sid) return failWide('睡段与当前睡眠会话不一致或为空');
  const slice = journeyView?.travelSleepSlice ?? null;
  if (!slice) return failWide('缺少 travelSleepSlice');
  const timing = resolveSleepTiming(state, slice, { segment });
  if (!timing) return failWide('travelSleepSlice 会话与真实睡段不一致或为空');
  const phase = String(journeyView?.phase ?? 'home');
  if (phase === 'home') return failWide('已归家，不按旅行 P1 结算');
  const expiresAtMs = segment.startedAtMs + TRAVEL_SLEEP_TTL_MS;
  if (segment.endedAtMs > expiresAtMs) return failWide('睡段超过 14h 固定起点 TTL，不结算 P1 恢复');
  const roomTypeId = slice.roomTypeId ?? journeyView?.roomTypeId ?? segment.roomTypeId ?? null;
  return {
    p1Eligible: true,
    sessionId: sid,
    startedAtMs: segment.startedAtMs,
    endedAtMs: segment.endedAtMs,
    expiresAtMs,
    roomTypeId,
    nightRecovery: nightRecoveryForRoom(roomTypeId),
    reason: '自然到点醒：按历史有效 P1 睡段幂等结算恢复一次',
  };
}

export function computeHomeNightDecayRelief(state: LifeSleepStateLike | null | undefined): number {
  if (!state) return 0;
  const explicit = Number(state.homeNightDecayRelief ?? state.nightDecayRelief);
  if (Number.isFinite(explicit) && explicit > 0) {
    return Math.min(HOME_NIGHT_DECAY_RELIEF_CAP, Math.max(0, explicit));
  }
  const owned = new Set<string>([
    ...(Array.isArray(state.homeDecor?.ownedIds) ? state.homeDecor!.ownedIds! : []),
    ...Object.values(state.homeDecor?.placed ?? {}),
  ]);
  let sum = 0;
  for (const [id, relief] of Object.entries(HOME_BEDROOM_RELIEF_TABLE)) {
    if (owned.has(id)) sum += relief;
  }
  return Math.min(HOME_NIGHT_DECAY_RELIEF_CAP, Math.round(sum * 1000) / 1000);
}

export function nightRecoveryForRoom(roomTypeId: string | null | undefined): SleepNightRecovery | null {
  if (!roomTypeId) return null;
  const spec = LIFE_ROOM_TYPE_SLEEP_SPECS[roomTypeId];
  if (!spec) return null;
  return {
    roomTypeId: spec.id,
    sleepTag: spec.sleepTag,
    fatigueExtraRelief: spec.fatigueExtraRelief,
    cozyDelta: spec.cozyDelta,
    inspirationKind: spec.inspirationKind,
    priceQuality: 'unverified',
  };
}

/**
 * 三级只读仲裁。P1 四条件同时成立：同一次 sleepSessionId、Life 尚未早醒
 * （isAsleep 为真且未早醒结束）、非居家、`nowMs < expiresAtMs`（固定起点 14h TTL）。
 */
export function resolveSleepArbitrationSlice(
  state: LifeSleepStateLike | null | undefined,
  journeyView: JourneySleepViewLike | null | undefined,
  nowMs: number,
): SleepArbitrationSlice {
  const asleep = lifeIsAsleep(state, nowMs);
  const slice = journeyView?.travelSleepSlice ?? null;
  const phase = String(journeyView?.phase ?? 'home');
  const timing = resolveSleepTiming(state, slice);
  const stateSession = resolveLifeSleepSessionId(state);
  const effectiveSession = timing?.sessionId ?? null;
  const naturalEndMs = slice && slice.endReason === 'natural_wake' && Number.isFinite(Number(slice.endedAtMs))
    ? Number(slice.endedAtMs)
    : null;
  const hasNaturalHistory = Boolean(slice && naturalEndMs !== null && nowMs < naturalEndMs);
  const earlyWake = Boolean(
    effectiveSession
    && (state?.earlyWakeSessionId === effectiveSession
      || (state?.lastSleepWake?.sessionId === effectiveSession
        && state?.lastSleepWake?.reason !== 'enough'
        && slice?.endReason !== 'natural_wake')),
  );
  const sliceUsable = Boolean(
    slice
    && (slice.active || slice.endReason === 'natural_wake' || slice.endReason == null)
    && slice.endReason !== 'early_wake'
    && slice.endReason !== 'expired'
    && slice.endReason !== 'home'
    && slice.endReason !== 'session_replaced',
  );
  const validWindowEnd = timing ? Math.min(timing.expiresAtMs, naturalEndMs ?? Infinity) : -Infinity;
  const inWindow = Boolean(
    timing
    && nowMs >= timing.startedAtMs
    && nowMs < validWindowEnd,
  );
  const base = {
    asleep,
    sleepSessionId: effectiveSession ?? stateSession,
    sleepTag: slice?.sleepTag ?? null,
    roomTypeId: slice?.roomTypeId ?? null,
    startedAtMs: timing?.startedAtMs ?? null,
    expiresAtMs: timing?.expiresAtMs ?? null,
  };

  const p1 = Boolean(
    slice
    && sliceUsable
    && timing
    && timing.sessionId
    && !earlyWake
    && phase !== 'home'
    && inWindow
    && (asleep || hasNaturalHistory),
  );
  if (p1 && slice && timing) {
    const appliedIds = new Set(journeyView?.appliedSleepSessionIds ?? []);
    const recovery = nightRecoveryForRoom(slice.roomTypeId ?? journeyView?.roomTypeId);
    const shouldApply = !appliedIds.has(timing.sessionId);
    return {
      level: 'P1_travel',
      ...base,
      sleepSessionId: timing.sessionId,
      applyHomeBedBonus: false,
      nightDecayRelief: 0,
      nightRecovery: recovery,
      sleepLinkUnlocked: false,
      bedLayerPngSlot: null,
      recoveryAppliedKey: shouldApply ? timing.sessionId : null,
      shouldApplyRecovery: shouldApply,
      reason: hasNaturalHistory && !asleep
        ? '旅行睡眠 P1（自然到点醒历史有效睡段，醒点幂等结算恢复一次）'
        : '旅行睡眠 P1：同非空 sleepSessionId、未早醒、非居家、固定起点 14h 内',
    };
  }

  const atHome = phase === 'home' || state?.atHome === true;
  if (asleep && atHome) {
    const relief = computeHomeNightDecayRelief(state);
    const owned = state?.homeDecor?.ownedIds ?? [];
    const bedLayer = owned.includes('bd_bed_whale')
      ? BED_LAYER_SLOTS[1]!
      : (owned.includes('bd_bed_single') ? BED_LAYER_SLOTS[0]! : BED_LAYER_SLOTS[0]!);
    const fromMs = Date.parse(String(state?.asleepFrom ?? ''));
    const untilMs = Date.parse(String(state?.asleepUntil ?? ''));
    return {
      level: 'P2_home',
      ...base,
      sleepSessionId: state?.sleepSessionId || slice?.sleepSessionId || null,
      startedAtMs: Number.isFinite(fromMs) ? fromMs : base.startedAtMs,
      expiresAtMs: Number.isFinite(untilMs) ? untilMs : base.expiresAtMs,
      applyHomeBedBonus: true,
      nightDecayRelief: relief,
      nightRecovery: null,
      sleepLinkUnlocked: true,
      bedLayerPngSlot: bedLayer,
      recoveryAppliedKey: null,
      shouldApplyRecovery: false,
      reason: '居家睡眠 P2：沿用床具 nightDecayRelief 与 sleepLinkUnlocked',
    };
  }

  return {
    level: 'P3_awake',
    ...base,
    sleepSessionId: stateSession ?? timing?.sessionId ?? null,
    sleepTag: null,
    roomTypeId: null,
    applyHomeBedBonus: false,
    nightDecayRelief: 0,
    nightRecovery: null,
    sleepLinkUnlocked: false,
    bedLayerPngSlot: null,
    recoveryAppliedKey: null,
    shouldApplyRecovery: false,
    reason: earlyWake
      ? '早醒结束，立即降级 P3'
      : (slice && timing && nowMs >= timing.expiresAtMs
        ? '超过 14h 固定起点 TTL，降级 P3'
        : '清醒态 P3'),
  };
}
