/**
 * 自主时段节律倾向与轻度随机日常波动（v2.0 · 2.7 节定稿，零外部依赖）。
 *
 * 四条硬护栏：
 *   1. random_rhythm 倍率严格钳制在 [0.85, 1.15]，self_rhythm 严格钳制在 [0.85, 1.20]，永不为 0、零删除候选；
 *   2. 睡眠中、旅途或存在紧迫生存需求时 bypassSoftRhythm 为 true，退避返回全 1.0 且省略 pushDeferred 行；
 *   3. preferredBedHour 支持跨午夜环形邻近判定（前后 1 小时）；
 *   4. 静态 ENV_PROMPT.md 严禁拼入 dailySeedTag 或具体时段偏好。
 */

export type RhythmMode = 'off' | 'random_rhythm' | 'fixed_rhythm' | 'self_rhythm';
export type TimeBlock = 'morning' | 'afternoon' | 'evening' | 'night';
export type DailyArchetype = 'early_bird' | 'lazy_morning' | 'afternoon_focus' | 'night_creator';
export type ActivityBiasTag =
  | 'farm_ranch'
  | 'study_learn'
  | 'work'
  | 'craft_create'
  | 'stroll_stall'
  | 'social_out'
  | 'leisure_rest';

export const ACTIVITY_BIAS_TAGS: readonly ActivityBiasTag[] = [
  'farm_ranch',
  'study_learn',
  'work',
  'craft_create',
  'stroll_stall',
  'social_out',
  'leisure_rest',
];

export const DAILY_ARCHETYPES: readonly DailyArchetype[] = [
  'early_bird',
  'lazy_morning',
  'afternoon_focus',
  'night_creator',
];

export const ARCHETYPE_LABEL: Record<DailyArchetype, string> = {
  early_bird: '早起清爽型',
  lazy_morning: '慵懒上午型',
  afternoon_focus: '午后专注型',
  night_creator: '夜猫创作型',
};

export const BIAS_TAG_LABEL: Record<ActivityBiasTag, string> = {
  farm_ranch: '农牧照料',
  study_learn: '看书进修',
  work: '出工挣钱',
  craft_create: '手作创作',
  stroll_stall: '出门摆摊',
  social_out: '社交逛街',
  leisure_rest: '歇脚放空',
};

export interface RhythmPrefs {
  mode: RhythmMode;
  /** 固定日型：mode==='fixed_rhythm' 时严格按所选日型输出早/午/晚/夜软权重。 */
  fixedArchetype?: DailyArchetype;
  morningBias?: ActivityBiasTag;
  afternoonBias?: ActivityBiasTag;
  eveningBias?: ActivityBiasTag;
  preferredBedHour?: number;
  dailySeedTag?: string;
}

export interface RhythmContext {
  localHour: number;
  dateKey: string;
  saveSalt?: string;
  bypassSoftRhythm?: boolean;
}

export interface WeightedCandidate<T = unknown> {
  id: string;
  tag: ActivityBiasTag;
  baseWeight?: number;
  multiplier: number;
  finalWeight: number;
  payload?: T;
}

const VALID_MODES = new Set<RhythmMode>(['off', 'random_rhythm', 'fixed_rhythm', 'self_rhythm']);
const VALID_TAGS = new Set<ActivityBiasTag>(ACTIVITY_BIAS_TAGS);

export function normRhythmPrefs(raw: unknown): RhythmPrefs {
  if (!raw || typeof raw !== 'object') return { mode: 'off' };
  const o = raw as Record<string, unknown>;
  const mode: RhythmMode = VALID_MODES.has(o.mode as RhythmMode) ? (o.mode as RhythmMode) : 'off';
  if (mode === 'off') return { mode: 'off' };
  const out: RhythmPrefs = { mode };
  // 老档只写了 fixedArchetype 而没更新 mode 时仍按固定日型生效；
  // mode==='fixed_rhythm' 但缺日型时兜底 early_bird，保证权重始终可算。
  const rawArchetype = DAILY_ARCHETYPES.includes(o.fixedArchetype as DailyArchetype)
    ? o.fixedArchetype as DailyArchetype
    : undefined;
  if (rawArchetype) {
    out.fixedArchetype = rawArchetype;
    out.mode = 'fixed_rhythm';
  }
  if (out.mode === 'fixed_rhythm' && !out.fixedArchetype) out.fixedArchetype = 'early_bird';
  if (VALID_TAGS.has(o.morningBias as ActivityBiasTag)) out.morningBias = o.morningBias as ActivityBiasTag;
  if (VALID_TAGS.has(o.afternoonBias as ActivityBiasTag)) out.afternoonBias = o.afternoonBias as ActivityBiasTag;
  if (VALID_TAGS.has(o.eveningBias as ActivityBiasTag)) out.eveningBias = o.eveningBias as ActivityBiasTag;
  if (typeof o.preferredBedHour === 'number' && Number.isInteger(o.preferredBedHour) && o.preferredBedHour >= 0 && o.preferredBedHour <= 23) {
    out.preferredBedHour = o.preferredBedHour;
  }
  if (typeof o.dailySeedTag === 'string' && o.dailySeedTag.trim()) {
    out.dailySeedTag = o.dailySeedTag.trim();
  }
  return out;
}

export function resolveTimeBlock(localHour: number): TimeBlock {
  const h = ((Math.floor(localHour) % 24) + 24) % 24;
  if (h >= 6 && h < 12) return 'morning';
  if (h >= 12 && h < 18) return 'afternoon';
  if (h >= 18 && h < 22) return 'evening';
  return 'night';
}

function fnv1a32(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function resolveDailyArchetype(
  dateKey: string,
  saveSalt = 'default',
): { archetype: DailyArchetype; seedTag: string } {
  const hash = fnv1a32(`${dateKey}|${saveSalt}`);
  const archetype = DAILY_ARCHETYPES[hash % DAILY_ARCHETYPES.length];
  return {
    archetype,
    seedTag: `${dateKey}:${archetype}:${hash.toString(16)}`,
  };
}

export function isNearBedHour(localHour: number, preferredBedHour?: number): boolean {
  if (typeof preferredBedHour !== 'number' || !Number.isInteger(preferredBedHour)) return false;
  const h = ((Math.floor(localHour) % 24) + 24) % 24;
  const bed = ((preferredBedHour % 24) + 24) % 24;
  const diff = Math.abs(h - bed);
  const circular = Math.min(diff, 24 - diff);
  return circular <= 1;
}

const ARCHETYPE_BIAS: Record<DailyArchetype, Record<TimeBlock, Partial<Record<ActivityBiasTag, number>>>> = {
  early_bird: {
    morning: { farm_ranch: 1.15, work: 1.12, study_learn: 1.08, leisure_rest: 0.9 },
    afternoon: { work: 1.08, craft_create: 1.06 },
    evening: { stroll_stall: 1.08, leisure_rest: 1.12 },
    night: { leisure_rest: 1.15, work: 0.85 },
  },
  lazy_morning: {
    morning: { leisure_rest: 1.15, stroll_stall: 1.06, work: 0.88 },
    afternoon: { farm_ranch: 1.10, social_out: 1.10, work: 1.05 },
    evening: { stroll_stall: 1.12, craft_create: 1.08 },
    night: { leisure_rest: 1.10, study_learn: 1.05 },
  },
  afternoon_focus: {
    morning: { farm_ranch: 1.06, stroll_stall: 1.05 },
    afternoon: { study_learn: 1.15, work: 1.12, craft_create: 1.12 },
    evening: { social_out: 1.10, leisure_rest: 1.06 },
    night: { leisure_rest: 1.12, work: 0.88 },
  },
  night_creator: {
    morning: { leisure_rest: 1.12, work: 0.88 },
    afternoon: { stroll_stall: 1.06, social_out: 1.08 },
    evening: { craft_create: 1.15, study_learn: 1.12 },
    night: { craft_create: 1.15, study_learn: 1.12, leisure_rest: 1.05 },
  },
};

export function getTagSoftMultiplier(
  prefs: RhythmPrefs,
  tag: ActivityBiasTag,
  ctx: RhythmContext,
): number {
  const norm = normRhythmPrefs(prefs);
  if (norm.mode === 'off' || ctx.bypassSoftRhythm) return 1.0;

  const block = resolveTimeBlock(ctx.localHour);
  if (norm.mode === 'random_rhythm') {
    const { archetype } = resolveDailyArchetype(ctx.dateKey, ctx.saveSalt);
    const raw = ARCHETYPE_BIAS[archetype]?.[block]?.[tag] ?? 1.0;
    return Math.max(0.85, Math.min(1.15, Math.round(raw * 1000) / 1000));
  }
  if (norm.mode === 'fixed_rhythm') {
    const archetype = norm.fixedArchetype ?? 'early_bird';
    const raw = ARCHETYPE_BIAS[archetype]?.[block]?.[tag] ?? 1.0;
    return Math.max(0.85, Math.min(1.15, Math.round(raw * 1000) / 1000));
  }

  // self_rhythm
  let mult = 1.0;
  const blockPref = block === 'morning'
    ? norm.morningBias
    : block === 'afternoon'
      ? norm.afternoonBias
      : block === 'evening'
        ? norm.eveningBias
        : undefined;
  if (blockPref) {
    mult = blockPref === tag ? 1.15 : 0.92;
  }
  if (isNearBedHour(ctx.localHour, norm.preferredBedHour)) {
    if (tag === 'leisure_rest') mult += 0.10;
    else if (tag === 'work') mult -= 0.12;
  }
  return Math.max(0.85, Math.min(1.20, Math.round(mult * 1000) / 1000));
}

export function computeRhythmSoftWeights<T>(
  candidates: readonly { id: string; tag: ActivityBiasTag; baseWeight?: number; payload?: T }[],
  prefs: RhythmPrefs,
  ctx: RhythmContext,
): WeightedCandidate<T>[] {
  return candidates.map((c) => {
    const base = typeof c.baseWeight === 'number' && Number.isFinite(c.baseWeight) && c.baseWeight > 0
      ? c.baseWeight
      : 1;
    const multiplier = getTagSoftMultiplier(prefs, c.tag, ctx);
    return {
      id: c.id,
      tag: c.tag,
      baseWeight: base,
      multiplier,
      finalWeight: Math.round(base * multiplier * 1000) / 1000,
      ...(c.payload !== undefined ? { payload: c.payload } : {}),
    };
  });
}

export function applyRhythmPreferenceUpdate(
  current: RhythmPrefs | undefined,
  patch: {
    mode?: RhythmMode;
    archetype?: DailyArchetype | null;
    fixedArchetype?: DailyArchetype | null;
    morningBias?: ActivityBiasTag | null;
    afternoonBias?: ActivityBiasTag | null;
    eveningBias?: ActivityBiasTag | null;
    preferredBedHour?: number | null;
  },
  dateKey?: string,
  saveSalt?: string,
): { ok: boolean; reason?: string; next: RhythmPrefs } {
  const prev = normRhythmPrefs(current);
  const next: RhythmPrefs = { ...prev };

  if (patch.mode !== undefined) {
    if (!VALID_MODES.has(patch.mode)) {
      return { ok: false, reason: `不支持的节律模式「${String(patch.mode)}」，仅支持 off / random_rhythm / fixed_rhythm / self_rhythm。`, next: prev };
    }
    next.mode = patch.mode;
  }

  // 固定日型：传 archetype（面板 RPC 用这个字段名）或 fixedArchetype；传 null 则退回自主时段偏好。
  const archetypePatch = patch.archetype !== undefined ? patch.archetype : patch.fixedArchetype;
  if (archetypePatch !== undefined) {
    if (archetypePatch === null) {
      delete next.fixedArchetype;
      if (next.mode === 'fixed_rhythm') next.mode = 'self_rhythm';
    } else if (!DAILY_ARCHETYPES.includes(archetypePatch)) {
      return { ok: false, reason: `不支持的固定日型「${String(archetypePatch)}」。`, next: prev };
    } else {
      next.fixedArchetype = archetypePatch;
      next.mode = 'fixed_rhythm';
    }
  }
  if (next.mode === 'fixed_rhythm' && !next.fixedArchetype) {
    next.fixedArchetype = prev.fixedArchetype ?? 'early_bird';
  }

  const checkBias = (val: ActivityBiasTag | null | undefined, label: string): { ok: boolean; err?: string; value?: ActivityBiasTag | undefined; touched: boolean } => {
    if (val === undefined) return { ok: true, touched: false };
    if (val === null) return { ok: true, value: undefined, touched: true };
    if (!VALID_TAGS.has(val)) {
      return { ok: false, err: `${label}「${String(val)}」不在有效倾向标签中。`, touched: true };
    }
    return { ok: true, value: val, touched: true };
  };

  const m = checkBias(patch.morningBias, '上午偏好');
  if (!m.ok) return { ok: false, reason: m.err, next: prev };
  if (m.touched) {
    if (m.value) next.morningBias = m.value;
    else delete next.morningBias;
  }

  const a = checkBias(patch.afternoonBias, '下午偏好');
  if (!a.ok) return { ok: false, reason: a.err, next: prev };
  if (a.touched) {
    if (a.value) next.afternoonBias = a.value;
    else delete next.afternoonBias;
  }

  const e = checkBias(patch.eveningBias, '傍晚偏好');
  if (!e.ok) return { ok: false, reason: e.err, next: prev };
  if (e.touched) {
    if (e.value) next.eveningBias = e.value;
    else delete next.eveningBias;
  }

  if (patch.preferredBedHour !== undefined) {
    if (patch.preferredBedHour === null) {
      delete next.preferredBedHour;
    } else if (typeof patch.preferredBedHour !== 'number' || !Number.isInteger(patch.preferredBedHour) || patch.preferredBedHour < 0 || patch.preferredBedHour > 23) {
      return { ok: false, reason: 'preferredBedHour 必须是 0–23 之间的整数小时（或传 null 清空）。', next: prev };
    } else {
      next.preferredBedHour = patch.preferredBedHour;
    }
  }

  if (next.mode === 'off') {
    return { ok: true, next: { mode: 'off' } };
  }
  if (next.mode === 'random_rhythm' && dateKey) {
    next.dailySeedTag = resolveDailyArchetype(dateKey, saveSalt).seedTag;
  }
  return { ok: true, next };
}

export function formatRhythmDeferredSnapshot(
  prefs: RhythmPrefs | undefined,
  ctx: RhythmContext,
): string | null {
  const norm = normRhythmPrefs(prefs);
  if (norm.mode === 'off' || ctx.bypassSoftRhythm) return null;

  const block = resolveTimeBlock(ctx.localHour);
  if (norm.mode === 'random_rhythm') {
    const { archetype } = resolveDailyArchetype(ctx.dateKey, ctx.saveSalt);
    return `今日自然节律倾向为「${ARCHETYPE_LABEL[archetype]}」，仅作轻度参考，眼下想做什么全凭自己心意。`;
  }
  if (norm.mode === 'fixed_rhythm') {
    const archetype = norm.fixedArchetype ?? 'early_bird';
    return `已固定为「${ARCHETYPE_LABEL[archetype]}」节律，早/午/晚/夜按该日型轻度倾向，仅作参考，不排班。`;
  }

  const parts: string[] = [];
  const blockPref = block === 'morning'
    ? norm.morningBias
    : block === 'afternoon'
      ? norm.afternoonBias
      : block === 'evening'
        ? norm.eveningBias
        : undefined;
  if (blockPref) parts.push(`这会儿大致偏好「${BIAS_TAG_LABEL[blockPref]}」`);
  if (isNearBedHour(ctx.localHour, norm.preferredBedHour)) {
    parts.push('快到平日偏好的歇息钟点了');
  }
  if (!parts.length) return '已开启自主时段倾向（未锁定具体时段，随心意安排即可）。';
  return `${parts.join('，')}，都是轻参考，有别的事随时改主意。`;
}

export function buildRhythmUiSnapshot(
  prefs: RhythmPrefs | undefined,
  ctx: RhythmContext,
): {
  readOnly: true;
  mode: RhythmMode;
  modeLabel: string;
  timeBlock: TimeBlock;
  archetypeLabel?: string;
  morningBias?: string;
  afternoonBias?: string;
  eveningBias?: string;
  preferredBedHour?: number;
  summary: string;
  summaryText: string;
} {
  const norm = normRhythmPrefs(prefs);
  const timeBlock = resolveTimeBlock(ctx.localHour);
  if (norm.mode === 'off') {
    const summary = '未开启时段节律倾向';
    return { readOnly: true, mode: 'off', modeLabel: '自然随缘', timeBlock, summary, summaryText: summary };
  }
  if (norm.mode === 'random_rhythm') {
    const { archetype } = resolveDailyArchetype(ctx.dateKey, ctx.saveSalt);
    const summary = `自然节律 · ${ARCHETYPE_LABEL[archetype]}（软参考，非日程表）`;
    return {
      readOnly: true,
      mode: 'random_rhythm',
      modeLabel: '自然随机节律',
      timeBlock,
      archetypeLabel: ARCHETYPE_LABEL[archetype],
      summary,
      summaryText: summary,
    };
  }
  if (norm.mode === 'fixed_rhythm') {
    const archetype = norm.fixedArchetype ?? 'early_bird';
    const summary = `固定节律 · ${ARCHETYPE_LABEL[archetype]}（早/午/晚/夜轻度倾向，软参考非日程表）`;
    return {
      readOnly: true,
      mode: 'fixed_rhythm',
      modeLabel: `${ARCHETYPE_LABEL[archetype]}（固定）`,
      timeBlock,
      archetypeLabel: ARCHETYPE_LABEL[archetype],
      summary,
      summaryText: summary,
    };
  }
  const summary = formatRhythmDeferredSnapshot(norm, { ...ctx, bypassSoftRhythm: false }) || '自主时段偏好';
  return {
    readOnly: true,
    mode: 'self_rhythm',
    modeLabel: '自主时段偏好',
    timeBlock,
    ...(norm.morningBias ? { morningBias: BIAS_TAG_LABEL[norm.morningBias] } : {}),
    ...(norm.afternoonBias ? { afternoonBias: BIAS_TAG_LABEL[norm.afternoonBias] } : {}),
    ...(norm.eveningBias ? { eveningBias: BIAS_TAG_LABEL[norm.eveningBias] } : {}),
    ...(norm.preferredBedHour !== undefined ? { preferredBedHour: norm.preferredBedHour } : {}),
    summary,
    summaryText: summary,
  };
}
