/**
 * 二期大 DLC 单 38：动态风格画像（Style Profile）。
 *
 * - 四维精确标签枚举（outfit / living / taste / travel）彼此独立更新，互不串扰；
 * - 行为更新采用低幅度 EMA（alpha = 0.08），权重严格钳制在 [0.75, 1.35]，永不为 0；
 * - 全源幂等事件 ID 持久化在 `styleProfile.processedEventIds`（有界保序去重）；
 * - 冷启动严格无标签：`sampleCount === 0` 且无有效种子时 `deriveStyleTags` 返回 `[]`；
 * - 初始种子 `seeds` 与 `seedAppliedVersion` 仅带来声明式软偏置（+0.08），重载绝不叠加，
 *   清除种子立即撤销偏置；仅当某维存在真实行为或有效种子且领先权重 >= 1.06 时，每维最多输出 1 个标签；
 * - 预留单 39 稳定入参口 `recordStyleBehavior(state, { eventId, axis, tag, strength? })`。
 */
import { createHash } from 'node:crypto';
import { defaultDlcCompanionState } from './dlc-companion.ts';

export const STYLE_AXES = ['outfit', 'living', 'taste', 'travel'] as const;
export type StyleAxis = (typeof STYLE_AXES)[number];

export const STYLE_AXIS_TAGS: Readonly<Record<StyleAxis, readonly string[]>> = Object.freeze({
  outfit: Object.freeze(['moto_sleek', 'wa_relaxed', 'forest_casual', 'campus_neat'] as const),
  living: Object.freeze(['reed_calm', 'warm_wood', 'retro_cozy'] as const),
  taste: Object.freeze(['spicy_savory', 'light_sweet', 'noodle_carb', 'fresh_light'] as const),
  travel: Object.freeze(['heritage', 'nature', 'street_food', 'slow_chill'] as const),
});

export const STYLE_AXIS_LABEL: Readonly<Record<StyleAxis, string>> = Object.freeze({
  outfit: '穿搭',
  living: '居家',
  taste: '口味',
  travel: '旅行',
});

export const STYLE_TAG_LABEL: Readonly<Record<string, string>> = Object.freeze({
  moto_sleek: '利落机车',
  wa_relaxed: '和风松弛',
  forest_casual: '森系随性',
  campus_neat: '学院整洁',
  reed_calm: '芦苇清静',
  warm_wood: '暖木温润',
  retro_cozy: '复古怀旧',
  spicy_savory: '香辣咸鲜',
  light_sweet: '清甜轻甜',
  noodle_carb: '面食碳水',
  fresh_light: '清爽鲜活',
  heritage: '人文古迹',
  nature: '自然山水',
  street_food: '街头烟火',
  slow_chill: '慢享闲适',
});

export const STYLE_EMA_ALPHA = 0.08;
export const STYLE_WEIGHT_MIN = 0.75;
export const STYLE_WEIGHT_MAX = 1.35;
export const STYLE_WEIGHT_BASE = 1.0;
export const STYLE_SEED_BIAS = 0.08;
export const STYLE_LEAD_MIN_WEIGHT = 1.06;
export const STYLE_PROCESSED_LIMIT = 500;
/** journey-spot 独立幂等集合上限（防 500 条跨轴事件 FIFO 挤出后再重放）。 */
export const STYLE_JOURNEY_PROCESSED_LIMIT = 500;
export const STYLE_NOTE_MAX_LEN = 200;

export type StyleWeights = Record<StyleAxis, Record<string, number>>;

export interface StyleProfileState {
  version: 1;
  weights: StyleWeights;
  sampleCount: number;
  axisSampleCount: Record<StyleAxis, number>;
  seeds: Partial<Record<StyleAxis, string>>;
  seedAppliedVersion: number;
  processedEventIds: string[];
  /** journey-spot 事件独立有界幂等集合（不随跨轴高频事件被挤出）。 */
  journeySpotEventIds: string[];
  note: string;
  updatedAtMs: number;
}

export interface StyleBehaviorInput {
  eventId: string;
  axis: StyleAxis | string;
  tag: string;
  /** 默认 +1（正向软强化）；负值可下调，仍受 [0.75, 1.35] 双向钳制。 */
  strength?: number;
}

export interface StyleBehaviorResult {
  ok: boolean;
  applied: boolean;
  duplicate?: boolean;
  reason?: string;
  eventId?: string;
  axis?: StyleAxis;
  tag?: string;
  weight?: number;
  sampleCount?: number;
  axisSampleCount?: Record<StyleAxis, number>;
  previousLeading?: string | null;
  leading?: string | null;
  leadingChanged?: boolean;
}

export interface StyleSeedResult {
  ok: boolean;
  changed: boolean;
  reason?: string;
  errorCode?: string;
  axis?: StyleAxis;
  seed?: string | null;
  seedAppliedVersion?: number;
  previousLeading?: string | null;
  leading?: string | null;
  leadingChanged?: boolean;
  tags?: string[];
}

export interface StyleNoteResult {
  ok: boolean;
  changed: boolean;
  reason?: string;
  errorCode?: string;
  note?: string;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function round4(v: number): number {
  return Math.round(v * 10_000) / 10_000;
}

function clampWeight(v: number): number {
  if (!Number.isFinite(v)) return STYLE_WEIGHT_BASE;
  return round4(Math.max(STYLE_WEIGHT_MIN, Math.min(STYLE_WEIGHT_MAX, v)));
}

export function isStyleAxis(raw: unknown): raw is StyleAxis {
  return typeof raw === 'string' && (STYLE_AXES as readonly string[]).includes(raw);
}

export function isValidStyleTag(axis: unknown, tag: unknown): boolean {
  if (!isStyleAxis(axis)) return false;
  return typeof tag === 'string' && STYLE_AXIS_TAGS[axis].includes(tag);
}

function freshWeights(): StyleWeights {
  const out = {} as StyleWeights;
  for (const axis of STYLE_AXES) {
    const map: Record<string, number> = {};
    for (const tag of STYLE_AXIS_TAGS[axis]) map[tag] = STYLE_WEIGHT_BASE;
    out[axis] = map;
  }
  return out;
}

export function freshStyleProfile(): StyleProfileState {
  return {
    version: 1,
    weights: freshWeights(),
    sampleCount: 0,
    axisSampleCount: { outfit: 0, living: 0, taste: 0, travel: 0 },
    seeds: {},
    seedAppliedVersion: 0,
    processedEventIds: [],
    journeySpotEventIds: [],
    note: '',
    updatedAtMs: 0,
  };
}

/** 归一化持久化画像：坏字段回退中性，权重仍严格钳制 [0.75, 1.35]。 */
export function normalizeStyleProfile(raw: unknown): StyleProfileState {
  const base = freshStyleProfile();
  if (!isPlainObject(raw)) return base;
  const rawWeights = isPlainObject(raw.weights) ? raw.weights : {};
  for (const axis of STYLE_AXES) {
    const rawAxis = isPlainObject(rawWeights[axis]) ? (rawWeights[axis] as Record<string, unknown>) : {};
    for (const tag of STYLE_AXIS_TAGS[axis]) {
      const n = Number(rawAxis[tag]);
      base.weights[axis][tag] = Number.isFinite(n) ? clampWeight(n) : STYLE_WEIGHT_BASE;
    }
  }
  const rawSample = Number(raw.sampleCount);
  base.sampleCount = Number.isFinite(rawSample) ? Math.max(0, Math.floor(rawSample)) : 0;
  const rawAxisSamples = isPlainObject(raw.axisSampleCount) ? raw.axisSampleCount : null;
  for (const axis of STYLE_AXES) {
    if (rawAxisSamples) {
      const n = Number(rawAxisSamples[axis]);
      base.axisSampleCount[axis] = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
    } else if (base.sampleCount > 0) {
      const seeded = Boolean(isPlainObject(raw.seeds) && isValidStyleTag(axis, (raw.seeds as Record<string, unknown>)[axis]));
      const moved = STYLE_AXIS_TAGS[axis].some((tag) => Math.abs(base.weights[axis][tag] - STYLE_WEIGHT_BASE) > 1e-6);
      base.axisSampleCount[axis] = seeded || moved ? Math.max(1, base.sampleCount) : 0;
    }
  }
  const rawSeeds = isPlainObject(raw.seeds) ? raw.seeds : {};
  for (const axis of STYLE_AXES) {
    const tag = rawSeeds[axis];
    if (isValidStyleTag(axis, tag)) base.seeds[axis] = String(tag);
  }
  const rawVersion = Number(raw.seedAppliedVersion);
  base.seedAppliedVersion = Number.isFinite(rawVersion) ? Math.max(0, Math.floor(rawVersion)) : 0;
  const rawIds = Array.isArray(raw.processedEventIds) ? raw.processedEventIds : [];
  const seen = new Set<string>();
  for (const item of rawIds) {
    if (typeof item !== 'string') continue;
    const id = item.trim().slice(0, 200);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    base.processedEventIds.push(id);
  }
  if (base.processedEventIds.length > STYLE_PROCESSED_LIMIT) {
    base.processedEventIds.splice(0, base.processedEventIds.length - STYLE_PROCESSED_LIMIT);
  }
  const rawJourneyIds = Array.isArray(raw.journeySpotEventIds) ? raw.journeySpotEventIds : [];
  const journeySeen = new Set<string>();
  for (const item of [...rawJourneyIds, ...base.processedEventIds.filter((id) => id.startsWith('journey-spot:'))]) {
    if (typeof item !== 'string') continue;
    const id = item.trim().slice(0, 200);
    if (!id.startsWith('journey-spot:') || journeySeen.has(id)) continue;
    journeySeen.add(id);
    base.journeySpotEventIds.push(id);
  }
  if (base.journeySpotEventIds.length > STYLE_JOURNEY_PROCESSED_LIMIT) {
    base.journeySpotEventIds.splice(0, base.journeySpotEventIds.length - STYLE_JOURNEY_PROCESSED_LIMIT);
  }
  base.note = typeof raw.note === 'string' ? raw.note.trim().slice(0, STYLE_NOTE_MAX_LEN) : '';
  const rawUpdated = Number(raw.updatedAtMs);
  base.updatedAtMs = Number.isFinite(rawUpdated) && rawUpdated > 0 ? Math.round(rawUpdated) : 0;
  return base;
}

/**
 * 取/建 state.dlcCompanion.styleProfile 并归一化写回。传入的必须是 LifeState 形态对象
 * （含/可补 dlcCompanion）；不合法返回 null。
 */
export function ensureStyleProfile(state: unknown): StyleProfileState | null {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return null;
  const host = state as Record<string, any>;
  if (!host.dlcCompanion || typeof host.dlcCompanion !== 'object') {
    host.dlcCompanion = defaultDlcCompanionState();
  }
  const profile = normalizeStyleProfile(host.dlcCompanion.styleProfile);
  host.dlcCompanion.styleProfile = profile;
  return profile;
}

function unwrapProfile(input: unknown): StyleProfileState {
  if (isPlainObject(input) && 'dlcCompanion' in input) {
    const comp = (input as Record<string, unknown>).dlcCompanion;
    const raw = isPlainObject(comp) ? (comp as Record<string, unknown>).styleProfile : null;
    return normalizeStyleProfile(raw);
  }
  return normalizeStyleProfile(input);
}

/** 某维有效权重 = 基础 EMA 权重 + 有效种子一次性软偏置（+0.08），并钳制在 [0.75, 1.35]。 */
export function effectiveStyleWeights(profileInput: unknown, axis: StyleAxis): Record<string, number> {
  const profile = isPlainObject(profileInput) && 'weights' in (profileInput as Record<string, unknown>) && 'version' in (profileInput as Record<string, unknown>)
    ? normalizeStyleProfile(profileInput)
    : unwrapProfile(profileInput);
  const out: Record<string, number> = {};
  const seed = profile.seeds[axis];
  for (const tag of STYLE_AXIS_TAGS[axis]) {
    const bias = seed === tag ? STYLE_SEED_BIAS : 0;
    out[tag] = clampWeight((profile.weights[axis][tag] ?? STYLE_WEIGHT_BASE) + bias);
  }
  return out;
}

function axisLeadingOf(profile: StyleProfileState, axis: StyleAxis): { tag: string | null; weight: number } {
  const hasSeed = Boolean(profile.seeds[axis]);
  const hasSamples = (profile.axisSampleCount[axis] ?? 0) > 0;
  if (!hasSeed && !hasSamples) return { tag: null, weight: 0 };
  const eff = effectiveStyleWeights(profile, axis);
  let bestTag: string | null = null;
  let bestWeight = -Infinity;
  for (const tag of STYLE_AXIS_TAGS[axis]) {
    const w = eff[tag] ?? STYLE_WEIGHT_BASE;
    if (w > bestWeight + 1e-9) {
      bestWeight = w;
      bestTag = tag;
    }
  }
  if (!bestTag || bestWeight < STYLE_LEAD_MIN_WEIGHT - 1e-9) return { tag: null, weight: bestWeight };
  return { tag: bestTag, weight: bestWeight };
}

/** 某维当前领先标签（含种子偏置；无行为无种子或无标签过阈值时为 null）。 */
export function deriveStyleAxisLeading(profileInput: unknown, axis: StyleAxis): string | null {
  const profile = unwrapProfile(profileInput);
  return axisLeadingOf(profile, axis).tag;
}

/**
 * 输出 Life 公开快照的 `styleTags`（四维各最多 1 个，总计 <= 4）：
 * - 冷启动严格：sampleCount === 0 且无有效种子 → `[]`；
 * - 某维仅当存在真实行为或有效种子且领先有效权重 >= 1.06 时输出 1 个短标签。
 */
export function deriveStyleTags(profileInput: unknown): string[] {
  const profile = unwrapProfile(profileInput);
  const hasAnySeed = STYLE_AXES.some((axis) => Boolean(profile.seeds[axis]));
  if (profile.sampleCount <= 0 && !hasAnySeed) return [];
  const out: string[] = [];
  for (const axis of STYLE_AXES) {
    const lead = axisLeadingOf(profile, axis);
    if (lead.tag) out.push(lead.tag);
  }
  return out.slice(0, STYLE_AXES.length);
}

/**
 * 单 39 预留稳定入参口：记录一次风格行为（全源幂等由 eventId 保证）。
 * 重复 eventId 不累加、不增样本；返回本次权重与领先变化以供世界层推 piggyback。
 */
export function recordStyleBehavior(state: unknown, input: StyleBehaviorInput): StyleBehaviorResult {
  const eventId = typeof input?.eventId === 'string' ? input.eventId.trim().slice(0, 200) : '';
  if (!eventId) return { ok: false, applied: false, reason: 'INVALID_EVENT_ID' };
  const axisRaw = typeof input?.axis === 'string' ? input.axis.trim() : '';
  if (!isStyleAxis(axisRaw)) return { ok: false, applied: false, reason: 'INVALID_AXIS' };
  const axis = axisRaw;
  const tag = typeof input?.tag === 'string' ? input.tag.trim() : '';
  if (!isValidStyleTag(axis, tag)) return { ok: false, applied: false, reason: 'INVALID_TAG' };
  const profile = ensureStyleProfile(state);
  if (!profile) return { ok: false, applied: false, reason: 'INVALID_STATE' };
  const isJourneySpot = eventId.startsWith('journey-spot:');
  const isDuplicate = isJourneySpot
    ? (profile.journeySpotEventIds.includes(eventId) || profile.processedEventIds.includes(eventId))
    : profile.processedEventIds.includes(eventId);
  if (isDuplicate) {
    const lead = axisLeadingOf(profile, axis);
    return {
      ok: true,
      applied: false,
      duplicate: true,
      eventId,
      axis,
      tag,
      weight: profile.weights[axis][tag],
      sampleCount: profile.sampleCount,
      axisSampleCount: { ...profile.axisSampleCount },
      previousLeading: lead.tag,
      leading: lead.tag,
      leadingChanged: false,
    };
  }
  const rawStrength = Number(input?.strength);
  const strength = Number.isFinite(rawStrength) ? Math.max(-4, Math.min(4, rawStrength)) : 1;
  const beforeLeading = axisLeadingOf(profile, axis).tag;
  const old = profile.weights[axis][tag] ?? STYLE_WEIGHT_BASE;
  const target = STYLE_WEIGHT_BASE + strength;
  const next = clampWeight(old * (1 - STYLE_EMA_ALPHA) + target * STYLE_EMA_ALPHA);
  profile.weights[axis][tag] = next;
  profile.sampleCount += 1;
  profile.axisSampleCount[axis] = (profile.axisSampleCount[axis] ?? 0) + 1;
  profile.processedEventIds.push(eventId);
  if (profile.processedEventIds.length > STYLE_PROCESSED_LIMIT) {
    profile.processedEventIds.splice(0, profile.processedEventIds.length - STYLE_PROCESSED_LIMIT);
  }
  if (isJourneySpot) {
    profile.journeySpotEventIds.push(eventId);
    if (profile.journeySpotEventIds.length > STYLE_JOURNEY_PROCESSED_LIMIT) {
      profile.journeySpotEventIds.splice(0, profile.journeySpotEventIds.length - STYLE_JOURNEY_PROCESSED_LIMIT);
    }
  }
  profile.updatedAtMs = Date.now();
  const afterLeading = axisLeadingOf(profile, axis).tag;
  return {
    ok: true,
    applied: true,
    eventId,
    axis,
    tag,
    weight: next,
    sampleCount: profile.sampleCount,
    axisSampleCount: { ...profile.axisSampleCount },
    previousLeading: beforeLeading,
    leading: afterLeading,
    leadingChanged: beforeLeading !== afterLeading,
  };
}

/**
 * 设置/修改/清除某维初始种子：
 * - 修改会递增 `seedAppliedVersion`；种子偏置按声明式生效一次，重载不叠加；
 * - 传空串/null 清除该维种子，撤销偏置（无真实样本时立即回到中性且不再导出标签）。
 */
export function setStyleSeed(state: unknown, axisRaw: unknown, seedRaw: unknown, nowMs?: number): StyleSeedResult {
  const axisStr = typeof axisRaw === 'string' ? axisRaw.trim() : '';
  if (!isStyleAxis(axisStr)) {
    return { ok: false, changed: false, errorCode: 'INVALID_AXIS', reason: `未知风格维度「${String(axisRaw ?? '')}」，可选：${STYLE_AXES.join(' / ')}。` };
  }
  const axis = axisStr;
  let seed = '';
  if (seedRaw !== null && seedRaw !== undefined) {
    if (typeof seedRaw !== 'string') {
      return {
        ok: false,
        changed: false,
        errorCode: 'INVALID_SEED_TAG',
        reason: '初始种子 seed 必须是字符串标签（空串清除），不支持数组/对象等类型。',
      };
    }
    seed = seedRaw.trim();
  }
  if (seed && !isValidStyleTag(axis, seed)) {
    return {
      ok: false,
      changed: false,
      errorCode: 'INVALID_SEED_TAG',
      reason: `种子标签「${seed}」不属于 ${axis} 维度，可选：${STYLE_AXIS_TAGS[axis].join(' / ')}。`,
    };
  }
  const profile = ensureStyleProfile(state);
  if (!profile) return { ok: false, changed: false, errorCode: 'INVALID_STATE', reason: '生活状态无效，无法设置种子。' };
  const nextSeed = seed || null;
  const prevSeed = profile.seeds[axis] ?? null;
  if (prevSeed === nextSeed) {
    const lead = axisLeadingOf(profile, axis);
    return {
      ok: true,
      changed: false,
      axis,
      seed: nextSeed,
      seedAppliedVersion: profile.seedAppliedVersion,
      previousLeading: lead.tag,
      leading: lead.tag,
      leadingChanged: false,
      tags: deriveStyleTags(profile),
    };
  }
  const beforeLeading = axisLeadingOf(profile, axis).tag;
  if (nextSeed) profile.seeds[axis] = nextSeed;
  else delete profile.seeds[axis];
  profile.seedAppliedVersion = Math.max(0, Math.floor(Number(profile.seedAppliedVersion) || 0)) + 1;
  profile.updatedAtMs = Number.isFinite(Number(nowMs)) ? Math.max(0, Math.round(Number(nowMs))) : Date.now();
  const afterLeading = axisLeadingOf(profile, axis).tag;
  return {
    ok: true,
    changed: true,
    axis,
    seed: nextSeed,
    seedAppliedVersion: profile.seedAppliedVersion,
    previousLeading: beforeLeading,
    leading: afterLeading,
    leadingChanged: beforeLeading !== afterLeading,
    tags: deriveStyleTags(profile),
  };
}

export function setStyleNote(state: unknown, noteRaw: unknown, nowMs?: number): StyleNoteResult {
  if (noteRaw !== null && noteRaw !== undefined && typeof noteRaw !== 'string') {
    return { ok: false, changed: false, errorCode: 'INVALID_NOTE', reason: '偏好手记必须是文本。' };
  }
  const profile = ensureStyleProfile(state);
  if (!profile) return { ok: false, changed: false, errorCode: 'INVALID_STATE', reason: '生活状态无效，无法更新手记。' };
  const next = typeof noteRaw === 'string' ? noteRaw.trim() : '';
  if (next.length > STYLE_NOTE_MAX_LEN) {
    return { ok: false, changed: false, errorCode: 'NOTE_TOO_LONG', reason: `偏好手记最多 ${STYLE_NOTE_MAX_LEN} 字，未保存。` };
  }
  if (next === profile.note) return { ok: true, changed: false, note: profile.note };
  profile.note = next;
  profile.updatedAtMs = Number.isFinite(Number(nowMs)) ? Math.max(0, Math.round(Number(nowMs))) : Date.now();
  return { ok: true, changed: true, note: next };
}

/** 供工具 inspect / 面板只读展示的结构化画像视图。 */
export function styleProfileView(profileInput: unknown): {
  tags: string[];
  sampleCount: number;
  axisSampleCount: Record<StyleAxis, number>;
  seeds: Partial<Record<StyleAxis, string>>;
  seedAppliedVersion: number;
  note: string;
  weights: StyleWeights;
  effectiveWeights: Record<StyleAxis, Record<string, number>>;
  leading: Record<StyleAxis, string | null>;
  processedEventCount: number;
  processedJourneySpotCount: number;
} {
  const profile = unwrapProfile(profileInput);
  const effectiveWeights = {} as Record<StyleAxis, Record<string, number>>;
  const leading = {} as Record<StyleAxis, string | null>;
  for (const axis of STYLE_AXES) {
    effectiveWeights[axis] = effectiveStyleWeights(profile, axis);
    leading[axis] = axisLeadingOf(profile, axis).tag;
  }
  return {
    tags: deriveStyleTags(profile),
    sampleCount: profile.sampleCount,
    axisSampleCount: { ...profile.axisSampleCount },
    seeds: { ...profile.seeds },
    seedAppliedVersion: profile.seedAppliedVersion,
    note: profile.note,
    weights: profile.weights,
    effectiveWeights,
    leading,
    processedEventCount: profile.processedEventIds.length,
    processedJourneySpotCount: profile.journeySpotEventIds.length,
  };
}

/* ---------------- 标准全源幂等事件 ID ---------------- */

export function styleHashText(text: string): string {
  return createHash('sha256').update(String(text ?? '').trim()).digest('hex').slice(0, 12);
}

export function styleEventIdOfOutfit(dateKey: string, outfitHint: string): string {
  return `outfit:${String(dateKey ?? '').trim()}:${styleHashText(outfitHint)}`;
}

export function styleEventIdOfDecor(slotKey: string, itemId: string, placedAtMs: number): string {
  const ms = Number.isFinite(Number(placedAtMs)) ? Math.max(0, Math.round(Number(placedAtMs))) : 0;
  return `decor:${String(slotKey ?? '').trim()}:${String(itemId ?? '').trim()}:${ms}`;
}

export function styleEventIdOfMeal(mealInstanceId: string): string {
  return `meal:${String(mealInstanceId ?? '').trim()}`;
}

export function styleEventIdOfJourneySpot(tripId: string, spotKey: string): string {
  return `journey-spot:${String(tripId ?? '').trim()}:${String(spotKey ?? '').trim()}`;
}

export function styleEventIdOfHobby(hobbyEventId: string): string {
  return `hobby:${String(hobbyEventId ?? '').trim()}`;
}

/* ---------------- 文本 → 精确标签软推断（只作软参考，不捏造） ---------------- */

const OUTFIT_PATTERNS: Record<string, RegExp> = {
  moto_sleek: /机车|皮衣|皮夹克|夹克|摩托|骑行|铆钉|金属拉链|黑皮|酷飒|酷感|帅气|赛博|机能|皮装/,
  wa_relaxed: /和风|日系|和服|浴衣|宽松|亚麻|棉麻|针织开衫|垂坠|素雅|浅色|松弛|舒展|茶服|汉服|水墨/,
  forest_casual: /森林|森系|户外|工装|冲锋|露营|卡其|大地色|田野|山系|徒步|渔夫|草木/,
  campus_neat: /学院|校服|制服|百褶裙|衬衫|领结|领带|针织背心|学生|书卷|格纹|整洁/,
};

const TASTE_PATTERNS: Record<string, RegExp> = {
  spicy_savory: /辣|麻|椒|红油|火锅|烧烤|烤肉|串|卤|腌|腊|熏|重口|酸辣|香辣|麻辣|椒盐|孜然|咖喱|泡椒|剁椒|水煮|干锅|香锅|香辣|沙爹|叻沙|冬阴功|泡菜|部队锅|干煸|回锅肉|宫保|酸菜/,
  light_sweet: /甜|糖|蜜|奶|蛋糕|糕|饼|曲奇|饼干|巧克力|果酱|蜂蜜|焦糖|奶油|布丁|冰淇淋|雪糕|汤圆|豆花|奶茶|酒酿|蛋挞|提拉米苏|双皮奶|桃|莓|芒果|椰|桂花|酥/,
  noodle_carb: /面|粉|米线|米粉|河粉|粉丝|饺|馄饨|抄手|云吞|包|馒头|馍|饭|粥|薯|土豆|年糕|糍粑|烧饼|锅盔|披萨|意面|吐司|面包|汉堡|三明治|糯米|油条|肠粉|凉皮/,
  fresh_light: /清炒|清蒸|白灼|凉拌|沙拉|时蔬|青菜|蔬菜|豆腐|豆花|汤|炖|蒸|海鲜|鱼|虾|蟹|贝|水果|鲜|笋|菌|菇|藕|黄瓜|番茄|萝卜|木耳|海带|豆芽|茶/,
};

const TRAVEL_PATTERNS: Record<string, RegExp> = {
  heritage: /故宫|博物院|博物馆|古城墙|古城|古都|古迹|古建|遗址|石窟|寺庙|寺院|教堂|城堡|城墙|宫殿|园林|长城|兵马俑|历史|文化遗产|老街|古街|古镇|塔|祠|庙|陵|宫/,
  nature: /山|湖|海|江|河|森林|公园|湿地|草原|峡谷|瀑布|沙滩|岛|峡湾|自然|泉|溪|谷|峰|林|花海|田园|风景/,
  street_food: /小吃|夜市|美食|市场|早市|街边|烧烤|火锅|大排档|面馆|餐馆|摊|食街|美食街|菜市场/,
  slow_chill: /咖啡|茶|书店|书屋|温泉|度假|慢|闲|散步|泛舟|画廊|影院|剧场|浴场|露营|野餐|湖边|海边|静|惬意/,
};

const LIVING_PATTERNS: Record<string, RegExp> = {
  reed_calm: /芦苇|编织|藤|竹|草编|风铃|香薰|绿植|盆栽|窗台|蒲|素雅|留白|清爽|亚麻|纯棉|浅色|透气/,
  warm_wood: /原木|实木|胡桃|橡木|榉木|木|暖|灯|棉|针织|毛绒|床|沙发|被|陶|瓷|杯|柜|桌|椅|茶|毯/,
  retro_cozy: /复古|怀旧|黄铜|铁皮|黑胶|唱片|留声机|胶片|明信片|邮票|磁贴|冰箱贴|徽章|邮戳|古董|民国|蒸汽|霓虹|海报|展柜|书架|旧/,
};

const OUTFIT_SOFT_HINTS: Readonly<Record<string, string>> = Object.freeze({
  moto_sleek: '利落的机车短夹克与修身骑行风线条，冷色金属拉链配饰，干练酷感',
  wa_relaxed: '宽和清雅的宽松层叠和风，柔软垂坠的天然面料，松弛舒展',
  forest_casual: '森系自然的棉麻针织与工装层次，草木大地色，轻便随性',
  campus_neat: '学院风的干净衬衫与百褶裙针织背心，整洁书卷气',
});

const LIVING_SOFT_HINTS: Readonly<Record<string, string>> = Object.freeze({
  reed_calm: '芦苇白与浅木的清爽留白，藤编与绿植点缀，安静松弛',
  warm_wood: '暖木色与柔和灯光包裹的温润木作质感，棉麻织物，踏实温暖',
  retro_cozy: '复古黄铜与旧物陈设的怀旧角落，唱片胶片暖调，慵懒惬意',
});

function bestPatternTag(textRaw: unknown, patterns: Readonly<Record<string, RegExp>>, order: readonly string[]): string | null {
  const text = String(textRaw ?? '').trim();
  if (!text) return null;
  let bestTag: string | null = null;
  let bestHits = 0;
  for (const tag of order) {
    const re = patterns[tag];
    if (!re) continue;
    const hits = text.match(new RegExp(re.source, 'gu'))?.length ?? 0;
    if (hits > bestHits) {
      bestHits = hits;
      bestTag = tag;
    }
  }
  return bestTag;
}

export function inferOutfitStyleTag(text: unknown): string | null {
  return bestPatternTag(text, OUTFIT_PATTERNS, STYLE_AXIS_TAGS.outfit);
}

export function inferTasteStyleTag(text: unknown): string | null {
  return bestPatternTag(text, TASTE_PATTERNS, STYLE_AXIS_TAGS.taste);
}

export function inferTravelStyleTag(text: unknown): string | null {
  return bestPatternTag(text, TRAVEL_PATTERNS, STYLE_AXIS_TAGS.travel);
}

export function inferLivingStyleTag(text: unknown): string | null {
  return bestPatternTag(text, LIVING_PATTERNS, STYLE_AXIS_TAGS.living);
}

/** 软参考短语：仅在无显式穿搭/方向时注入最终生图提示词；无合法标签返回空串。 */
export function styleSoftOutfitHint(styleTags: unknown): string {
  if (!Array.isArray(styleTags)) return '';
  const tag = styleTags.find((t) => typeof t === 'string' && (STYLE_AXIS_TAGS.outfit as readonly string[]).includes(t));
  return tag ? (OUTFIT_SOFT_HINTS[tag] ?? '') : '';
}

export function styleSoftLivingHint(styleTags: unknown): string {
  if (!Array.isArray(styleTags)) return '';
  const tag = styleTags.find((t) => typeof t === 'string' && (STYLE_AXIS_TAGS.living as readonly string[]).includes(t));
  return tag ? (LIVING_SOFT_HINTS[tag] ?? '') : '';
}
