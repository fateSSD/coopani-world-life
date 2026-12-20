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
  readonly sleepSessionId: string;
  readonly sleepTag: string;
  readonly roomTypeId: string | null;
  readonly modeId?: string;
  readonly startedAtMs: number;
  readonly expiresAtMs: number;
  readonly endedAtMs?: number | null;
  readonly endReason?: 'early_wake' | 'expired' | 'home' | 'session_replaced' | null;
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
  const stateSession = state?.sleepSessionId ? String(state.sleepSessionId) : null;
  const sameSession = Boolean(
    slice
    && slice.sleepSessionId
    && (!stateSession || stateSession === slice.sleepSessionId),
  );
  const earlyWake = Boolean(
    slice
    && (state?.earlyWakeSessionId === slice.sleepSessionId
      || (state?.lastSleepWake?.sessionId === slice.sleepSessionId && state?.lastSleepWake?.reason !== 'enough')),
  );
  const base = {
    asleep,
    sleepSessionId: slice?.sleepSessionId ?? null,
    sleepTag: slice?.sleepTag ?? null,
    roomTypeId: slice?.roomTypeId ?? null,
    startedAtMs: slice?.startedAtMs ?? null,
    expiresAtMs: slice?.expiresAtMs ?? null,
  };

  const p1 = Boolean(
    slice
    && slice.active
    && sameSession
    && asleep
    && !earlyWake
    && phase !== 'home'
    && Number.isFinite(slice.expiresAtMs)
    && nowMs >= slice.startedAtMs
    && nowMs < slice.expiresAtMs,
  );
  if (p1 && slice) {
    const appliedIds = new Set(journeyView?.appliedSleepSessionIds ?? []);
    const recovery = nightRecoveryForRoom(slice.roomTypeId ?? journeyView?.roomTypeId);
    const shouldApply = !appliedIds.has(slice.sleepSessionId);
    return {
      level: 'P1_travel',
      ...base,
      applyHomeBedBonus: false,
      nightDecayRelief: 0,
      nightRecovery: recovery,
      sleepLinkUnlocked: false,
      bedLayerPngSlot: null,
      recoveryAppliedKey: shouldApply ? slice.sleepSessionId : null,
      shouldApplyRecovery: shouldApply,
      reason: '旅行睡眠 P1：同 sleepSessionId、未早醒、非居家、固定起点 14h 内',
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
    sleepSessionId: state?.sleepSessionId || null,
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
      : (slice && Number.isFinite(slice.expiresAtMs) && nowMs >= slice.expiresAtMs
        ? '超过 14h 固定起点 TTL，降级 P3'
        : '清醒态 P3'),
  };
}
