/**
 * 膳食点数调和系统核心（单 23）。
 *
 * - 新吃正餐的唯一生效源是 LifeState.activeMealBuff；
 * - activeItemBuffs 里的 main_meal 仅作兼容只读投影（projectedFromActiveMeal: true），
 *   computeEffectivePassives() 严格跳过投影槽，杜绝双倍叠加；
 * - 老档旧 main_meal（无活跃 activeMealBuff 时）仍按旧逻辑自然到期。
 */

import type { OutputQualityId } from './town-life.ts';
import {
  MEAL_AFFINITY_MULTIPLIER,
  MEAL_DIM_CAPS,
  MEAL_DIMENSIONS,
  MEAL_DIM_LABEL,
  MEAL_FAMILY_TIER3_EFFECTS,
  MEAL_GLOBAL_CAPS,
  MEAL_TIER_LABEL,
  buildDefaultMealAllocation,
  emptyMealAllocation,
  getMealMatrixEntry,
  mealSlopeValue,
  normalizeMealQuality,
  normalizeMealTier,
  resolveMealPresetForRecipe,
  validateMealAllocation,
  type MealBuffDimension,
  type MealBuffPreset,
  type MealFlavorFamily,
  type MealPresetId,
  type MealQualityId,
  type MealTier,
} from './meal-buff-presets.ts';

export {
  MEAL_AFFINITY_MULTIPLIER,
  MEAL_DIM_CAPS,
  MEAL_DIMENSIONS,
  MEAL_DIM_LABEL,
  MEAL_FAMILY_TIER3_EFFECTS,
  MEAL_GLOBAL_CAPS,
  MEAL_SLOPE_TABLE,
  MEAL_TIER_LABEL,
  MEAL_TIER_QUALITY_MATRIX,
  MEAL_PRESETS,
  HOMESTYLE_RECIPE_OVERRIDES,
  buildDefaultMealAllocation,
  emptyMealAllocation,
  getMealMatrixEntry,
  getMealPreset,
  mealSlopeValue,
  mealTierFromRecipeTier,
  normalizeMealQuality,
  normalizeMealTier,
  resolveMealPresetForRecipe,
  validateMealAllocation,
} from './meal-buff-presets.ts';
export type {
  MealBuffDimension,
  MealBuffPreset,
  MealFlavorFamily,
  MealPresetId,
  MealQualityId,
  MealTier,
} from './meal-buff-presets.ts';

export interface ActiveMealBuff {
  mealInstanceId: string;
  recipeId: string;
  recipeName: string;
  tier: MealTier;
  quality: OutputQualityId;
  totalPoints: number;
  affinities: MealBuffDimension[];
  allocations: Record<MealBuffDimension, number>;
  startedAtMs: number;
  expiresAtMs: number;
  reallocUsedCount: 0 | 1;
  lastReallocAtMs?: number;
  flavorFamily?: MealFlavorFamily;
  /** 单 23：命中的菜系预设 ID（DLC 菜为 11 真实菜系之一；基础菜为 homestyle_local）。 */
  presetId?: MealPresetId;
  /** 单 23：DLC 真实菜系 ID（基础菜省略）。 */
  cuisineId?: MealPresetId;
}

const DIM_TO_MODIFIER: Record<MealBuffDimension, string> = {
  decay_resist: 'decayRelief',
  work_load: 'loadRelief',
  study_gain: 'knowledgeEfficiency',
  craft_quality: 'craftQualityBonus',
  mood_buffer: 'moodBuffer',
};

export const MEAL_MODIFIER_TO_DIM: Record<string, MealBuffDimension> = {
  decayRelief: 'decay_resist',
  loadRelief: 'work_load',
  knowledgeEfficiency: 'study_gain',
  craftQualityBonus: 'craft_quality',
  moodBuffer: 'mood_buffer',
};

function r6(v: number): number {
  return Math.round(v * 1_000_000) / 1_000_000;
}

/** 按配点、亲和与档位/风味族计算五维生效修饰表（亲和维度 ×1.20；3 档附风味族特效）。 */
export function computeMealBuffModifiers(
  allocations: Partial<Record<MealBuffDimension, number>> | null | undefined,
  affinities: readonly string[] | null | undefined,
  flavorFamily?: MealFlavorFamily | string | null,
  tier?: number | null,
): Record<string, number> {
  const mods: Record<string, number> = {};
  const affinitySet = new Set((Array.isArray(affinities) ? affinities : []).filter(
    (x): x is MealBuffDimension => (MEAL_DIMENSIONS as readonly string[]).includes(String(x)),
  ));
  for (const dim of MEAL_DIMENSIONS) {
    const rawPoints = Number(allocations?.[dim] ?? 0);
    const pts = Math.max(0, Math.min(MEAL_DIM_CAPS[dim], Number.isFinite(rawPoints) ? Math.floor(rawPoints) : 0));
    if (pts <= 0) continue;
    let val = mealSlopeValue(dim, pts);
    if (affinitySet.has(dim)) val *= MEAL_AFFINITY_MULTIPLIER;
    if (val > 0) mods[DIM_TO_MODIFIER[dim]] = r6(val);
  }
  if (Number(tier) === 3) {
    const fam = String(flavorFamily ?? '') as MealFlavorFamily;
    const extra = MEAL_FAMILY_TIER3_EFFECTS[fam];
    if (extra) {
      for (const [k, v] of Object.entries(extra)) {
        if (Number.isFinite(v) && v !== 0) mods[k] = r6(v);
      }
    }
  }
  return mods;
}

export function formatMealAllocationText(allocations: Partial<Record<MealBuffDimension, number>> | null | undefined): string {
  const parts = MEAL_DIMENSIONS
    .map((d) => ({ d, n: Math.max(0, Math.floor(Number(allocations?.[d] ?? 0) || 0)) }))
    .filter((x) => x.n > 0)
    .map((x) => `${MEAL_DIM_LABEL[x.d]}${x.n}`);
  return parts.length ? parts.join('、') : '未分配';
}

const MODIFIER_LABEL: Record<string, { label: string; sign: 1 | -1; flat?: boolean }> = {
  decayRelief: { label: '暖胃缓耗', sign: -1 },
  loadRelief: { label: '筋骨减负', sign: -1 },
  knowledgeEfficiency: { label: '神清勤学', sign: 1 },
  craftQualityBonus: { label: '巧手提质', sign: 1 },
  moodBuffer: { label: '舒心润绪', sign: 1 },
  sleepRegenBonus: { label: '夜间睡醒回精', sign: 1 },
  cozyHalfLifeBonus: { label: '惬意半衰期', sign: 1 },
  streakPhysicalRelief: { label: '体力连班负荷', sign: -1 },
  fatigueReliefBonus: { label: '疲劳舒缓', sign: 1 },
  hobbySparkBonus: { label: '爱好兴致火花', sign: 1 },
  focusTriggerBonus: { label: '专注触发', sign: 1 },
  autoGourmetNote: { label: '自动美食手记', sign: 1, flat: true },
};

export function formatMealModifierSummary(modifiers: Record<string, number>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(modifiers)) {
    if (!Number.isFinite(v) || v === 0) continue;
    const meta = MODIFIER_LABEL[k];
    if (!meta) { parts.push(`${k} ${v > 0 ? '+' : ''}${v}`); continue; }
    if (meta.flat) { parts.push(meta.label); continue; }
    const pct = Math.round(meta.sign * v * 1000) / 10;
    parts.push(`${meta.label} ${pct > 0 ? '+' : ''}${pct}%`);
  }
  return parts.join('、') || '无额外加成';
}

export interface ProjectedMainMealBuff {
  buffId: string;
  itemId: string;
  itemName: string;
  slot: 'main_meal';
  quality: OutputQualityId;
  appliedAtMs: number;
  expiresAtMs: number;
  modifiers: Record<string, number>;
  summary: string;
  projectedFromActiveMeal: true;
  mealInstanceId: string;
}

export function formatActiveMealBuffSummary(meal: ActiveMealBuff, modifiers?: Record<string, number>): string {
  const mods = modifiers ?? computeMealBuffModifiers(meal.allocations, meal.affinities, meal.flavorFamily, meal.tier);
  const preset = resolveMealPresetForRecipe({
    id: meal.recipeId,
    recipeId: meal.recipeId,
    name: meal.recipeName,
    cuisineId: meal.cuisineId ?? null,
    presetId: meal.presetId ?? null,
  });
  return `${meal.recipeName}（${preset.name}·${MEAL_TIER_LABEL[meal.tier]} ${meal.totalPoints}点）· 配点 ${formatMealAllocationText(meal.allocations)} · ${formatMealModifierSummary(mods)}`;
}

/** 构造只读投影兼容槽（必须标 projectedFromActiveMeal，计入 activeItemBuffs 供展示/旧测但不计数值）。 */
export function projectActiveMealBuff(meal: ActiveMealBuff): ProjectedMainMealBuff {
  const modifiers = computeMealBuffModifiers(meal.allocations, meal.affinities, meal.flavorFamily, meal.tier);
  return {
    buffId: `meal:${meal.recipeId}`,
    itemId: meal.recipeId,
    itemName: meal.recipeName,
    slot: 'main_meal',
    quality: meal.quality,
    appliedAtMs: meal.startedAtMs,
    expiresAtMs: meal.expiresAtMs,
    modifiers,
    summary: formatActiveMealBuffSummary(meal, modifiers),
    projectedFromActiveMeal: true,
    mealInstanceId: meal.mealInstanceId,
  };
}

export function formatMainMealBuffSummary(meal: ActiveMealBuff, modifiers?: Record<string, number>): string {
  const durationHours = Math.max(1, Math.round((meal.expiresAtMs - meal.startedAtMs) / 3_600_000));
  return `[主菜正餐 ${durationHours}h] ${formatActiveMealBuffSummary(meal, modifiers)}`;
}

export function createActiveMealBuff(opts: {
  profile?: Pick<ActiveMealBuff, 'affinities' | 'flavorFamily'>;
  recipeId: string;
  recipeName: string;
  tier: MealTier | 'simple' | 'chef' | 'feast';
  quality: OutputQualityId | string;
  cuisineId?: string | null;
  mealAllocation?: unknown;
  nowMs: number;
  mealInstanceId?: string;
}): {
  ok: boolean;
  reason?: string;
  activeMealBuff?: ActiveMealBuff;
  modifiers?: Record<string, number>;
  summary?: string;
  mainMealBuffSummary?: string;
} {
  const tier = normalizeMealTier(opts.tier);
  const quality = normalizeMealQuality(opts.quality) as OutputQualityId;
  const entry = getMealMatrixEntry(tier, quality as MealQualityId);
  const preset: MealBuffPreset = resolveMealPresetForRecipe({
    id: opts.recipeId,
    recipeId: opts.recipeId,
    name: opts.recipeName,
    tier: String(opts.tier),
    cuisineId: opts.cuisineId ?? undefined,
  });
  let allocations: Record<MealBuffDimension, number>;
  if (opts.mealAllocation !== undefined && opts.mealAllocation !== null) {
    const v = validateMealAllocation(opts.mealAllocation, entry.totalPoints);
    if (!v.ok) return { ok: false, reason: v.reason };
    allocations = v.allocations;
  } else {
    allocations = buildDefaultMealAllocation(entry.totalPoints, preset);
  }
  const affinities = [...new Set(opts.profile?.affinities ?? preset.affinities)] as MealBuffDimension[];
  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const meal: ActiveMealBuff = {
    mealInstanceId: opts.mealInstanceId || `meal-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    recipeId: String(opts.recipeId || ''),
    recipeName: String(opts.recipeName || opts.recipeId || '正餐'),
    tier,
    quality,
    totalPoints: entry.totalPoints,
    affinities: affinities.length ? affinities : [preset.affinities[0], preset.affinities[1]],
    allocations,
    startedAtMs: nowMs,
    expiresAtMs: nowMs + entry.durationHours * 3_600_000,
    reallocUsedCount: 0,
    flavorFamily: opts.profile?.flavorFamily ?? preset.flavorFamily,
    presetId: preset.id,
    ...(preset.id !== 'homestyle_local' ? { cuisineId: preset.id } : {}),
  };
  const modifiers = computeMealBuffModifiers(meal.allocations, meal.affinities, meal.flavorFamily, meal.tier);
  const summary = formatActiveMealBuffSummary(meal, modifiers);
  return {
    ok: true,
    activeMealBuff: meal,
    modifiers,
    summary,
    mainMealBuffSummary: formatMainMealBuffSummary(meal, modifiers),
  };
}

function validFlavorFamily(raw: unknown): MealFlavorFamily | undefined {
  return raw === 'nourishing_stew' || raw === 'wok_hearty' || raw === 'artisan_feast' ? raw : undefined;
}

function sanitizeAllocations(
  raw: unknown,
  totalPoints: number,
): Record<MealBuffDimension, number> {
  const alloc = emptyMealAllocation();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return alloc;
  const o = raw as Record<string, unknown>;
  for (const dim of MEAL_DIMENSIONS) {
    const n = Number(o[dim]);
    if (!Number.isFinite(n)) continue;
    alloc[dim] = Math.max(0, Math.min(MEAL_DIM_CAPS[dim], Math.floor(n)));
  }
  let sum = MEAL_DIMENSIONS.reduce((s, d) => s + alloc[d], 0);
  let excess = sum - totalPoints;
  if (excess > 0) {
    for (let i = MEAL_DIMENSIONS.length - 1; i >= 0 && excess > 0; i--) {
      const d = MEAL_DIMENSIONS[i]!;
      const cut = Math.min(alloc[d], excess);
      alloc[d] -= cut;
      excess -= cut;
    }
    sum = MEAL_DIMENSIONS.reduce((s, d) => s + alloc[d], 0);
  }
  return alloc;
}

/**
 * 存档容错归一化（幂等）：过期归 null；缺字段/NaN/越界按总点数与单维上限钳制；
 * 总和严格 <= totalPoints；老档缺失字段返回 null。
 */
export function normActiveMealBuff(raw: unknown, nowMs?: number): ActiveMealBuff | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const expiresRaw = Number(o.expiresAtMs);
  if (!Number.isFinite(expiresRaw)) return null;
  const expiresAtMs = expiresRaw;
  if (nowMs !== undefined && Number.isFinite(nowMs) && expiresAtMs <= nowMs) return null;
  const startedRaw = Number(o.startedAtMs);
  const startedAtMs = Number.isFinite(startedRaw) ? Math.min(startedRaw, expiresAtMs) : expiresAtMs;

  const tier = normalizeMealTier(o.tier);
  const quality = normalizeMealQuality(o.quality) as OutputQualityId;
  const matrixEntry = getMealMatrixEntry(tier, quality as MealQualityId);
  let totalPoints: number;
  const tpRaw = Number(o.totalPoints);
  if (Number.isFinite(tpRaw)) {
    totalPoints = Math.max(2, Math.min(15, Math.round(tpRaw)));
  } else {
    totalPoints = matrixEntry.totalPoints;
  }

  const recipeId = typeof o.recipeId === 'string' ? o.recipeId.trim() : '';
  const recipeNameRaw = typeof o.recipeName === 'string' ? o.recipeName.trim() : '';
  const recipeName = recipeNameRaw || recipeId || '正餐';

  const rawAff = Array.isArray(o.affinities) ? o.affinities : [];
  const rawCuisineId = typeof o.cuisineId === 'string' ? o.cuisineId.trim() : '';
  const rawPresetId = typeof o.presetId === 'string' ? o.presetId.trim() : '';
  const presetFallback = resolveMealPresetForRecipe({
    id: recipeId,
    recipeId,
    name: recipeName,
    tier: String(tier),
    cuisineId: rawCuisineId || undefined,
    presetId: rawPresetId || undefined,
  });
  const affinities: MealBuffDimension[] = [];
  for (const a of rawAff) {
    const s = String(a);
    if ((MEAL_DIMENSIONS as readonly string[]).includes(s) && !affinities.includes(s as MealBuffDimension)) {
      affinities.push(s as MealBuffDimension);
    }
    if (affinities.length >= 2) break;
  }
  if (!affinities.length) {
    affinities.push(...new Set(presetFallback.affinities));
  }
  if (!affinities.length) affinities.push('decay_resist');

  const allocations = sanitizeAllocations(o.allocations, totalPoints);
  const reallocRaw = Number(o.reallocUsedCount);
  const reallocUsedCount: 0 | 1 = Number.isFinite(reallocRaw) && reallocRaw >= 1 ? 1 : 0;
  const lastReallocRaw = Number(o.lastReallocAtMs);
  const lastReallocAtMs = Number.isFinite(lastReallocRaw) ? lastReallocRaw : undefined;
  const flavorFamily = validFlavorFamily(o.flavorFamily) ?? presetFallback.flavorFamily;
  const presetId = presetFallback.id;

  const mealIdRaw = typeof o.mealInstanceId === 'string' ? o.mealInstanceId.trim() : '';
  const mealInstanceId = mealIdRaw || `meal-${recipeId || 'unknown'}-${Math.floor(startedAtMs)}`;

  return {
    mealInstanceId,
    recipeId,
    recipeName,
    tier,
    quality,
    totalPoints,
    affinities,
    allocations,
    startedAtMs,
    expiresAtMs,
    reallocUsedCount,
    ...(lastReallocAtMs !== undefined ? { lastReallocAtMs } : {}),
    flavorFamily,
    presetId,
    ...(presetId !== 'homestyle_local' ? { cuisineId: presetId } : {}),
  };
}

/** 单餐重配（限 1 次、不续时：expiresAtMs / startedAtMs / mealInstanceId 均不变）。 */
export function reallocateActiveMealBuff(
  current: ActiveMealBuff,
  rawAllocations: unknown,
  nowMs: number,
): {
  ok: boolean;
  reason?: string;
  activeMealBuff?: ActiveMealBuff;
  modifiers?: Record<string, number>;
  summary?: string;
  mainMealBuffSummary?: string;
} {
  if (!current) return { ok: false, reason: '当前没有生效中的正餐' };
  if (current.reallocUsedCount >= 1) {
    return { ok: false, reason: '这顿正餐已经重配过 1 次了（每餐限 1 次，吃新餐后重置）' };
  }
  const v = validateMealAllocation(rawAllocations, current.totalPoints);
  if (!v.ok) return { ok: false, reason: `配点不合法：${v.reason}` };
  const next: ActiveMealBuff = {
    ...current,
    allocations: v.allocations,
    reallocUsedCount: 1,
    lastReallocAtMs: Number.isFinite(nowMs) ? nowMs : Date.now(),
  };
  const modifiers = computeMealBuffModifiers(next.allocations, next.affinities, next.flavorFamily, next.tier);
  return {
    ok: true,
    activeMealBuff: next,
    modifiers,
    summary: formatActiveMealBuffSummary(next, modifiers),
    mainMealBuffSummary: formatMainMealBuffSummary(next, modifiers),
  };
}

export interface MealPassiveFields {
  decayRelief?: number;
  loadRelief?: number;
  knowledgeEfficiency?: number;
  craftQualityBonus?: number;
  moodBuffer?: number;
}

const OVERFLOW_FIELDS: readonly { dim: MealBuffDimension; field: keyof MealPassiveFields; cap: number }[] = [
  { dim: 'decay_resist', field: 'decayRelief', cap: MEAL_GLOBAL_CAPS.decay_relief },
  { dim: 'work_load', field: 'loadRelief', cap: MEAL_GLOBAL_CAPS.load_relief },
  { dim: 'study_gain', field: 'knowledgeEfficiency', cap: MEAL_GLOBAL_CAPS.knowledge_efficiency },
  { dim: 'craft_quality', field: 'craftQualityBonus', cap: MEAL_GLOBAL_CAPS.craft_quality_bonus },
  { dim: 'mood_buffer', field: 'moodBuffer', cap: MEAL_GLOBAL_CAPS.mood_buffer },
];

/** 生成溢出提示：当餐五维加成合并其它来源后撞到全局硬封顶时说明哪一维被封顶。 */
export function buildMealOverflowNote(
  mealModifiers: Record<string, number> | null | undefined,
  effectiveWithMeal: MealPassiveFields | null | undefined,
  effectiveWithoutMeal: MealPassiveFields | null | undefined,
): string {
  if (!mealModifiers) return '';
  const notes: string[] = [];
  for (const { dim, field, cap } of OVERFLOW_FIELDS) {
    const raw = Number(mealModifiers[field] ?? 0);
    if (!(raw > 0)) continue;
    const other = Number(effectiveWithoutMeal?.[field] ?? 0);
    if (other + raw > cap + 1e-9) {
      const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;
      const label = MEAL_DIM_LABEL[dim];
      notes.push(`${label}(${dim}) 其它${pct(other)}+本餐${pct(raw)} 合并封顶${Math.round(cap * 100)}%，溢出部分不叠加`);
    }
  }
  return notes.length ? `溢出提示：${notes.join('；')}` : '';
}

/** 格式化合并后生效值（供 meal_allocate 返回）。 */
export function formatMealEffectivePassives(ep: MealPassiveFields | null | undefined): string {
  if (!ep) return '';
  const pct = (v: unknown) => `${Math.round((Number(v) || 0) * 1000) / 10}%`;
  return `合并生效：暖胃缓耗-${pct(ep.decayRelief)}/30% · 筋骨减负-${pct(ep.loadRelief)}/30% · 神清勤学+${pct(ep.knowledgeEfficiency)}/25% · 巧手提质+${pct(ep.craftQualityBonus)}/22% · 舒心润绪+${pct(ep.moodBuffer)}/30%`;
}
