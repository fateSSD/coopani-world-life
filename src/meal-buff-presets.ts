/**
 * 膳食点数调和系统 · 定稿数值表与菜系预设（单 23）。
 *
 * - 五维边际递减斜率 + 单维上限 + 全局合并硬封顶；
 * - 档位（家常 simple / 招牌 chef / 宴客 feast）× 品质（common/good/fine/exquisite）点数与时长矩阵；
 * - 真实 11 菜系 + homestyle_local 基础菜默认预设（覆盖 45 基础 + 33 DLC = 78 道菜）。
 */

export type MealBuffDimension =
  | 'decay_resist'
  | 'work_load'
  | 'study_gain'
  | 'craft_quality'
  | 'mood_buffer';

export type MealFlavorFamily = 'nourishing_stew' | 'wok_hearty' | 'artisan_feast';

export type MealPresetId =
  | 'homestyle_local'
  | 'cantonese'
  | 'fujian'
  | 'huaiyang'
  | 'sichuan'
  | 'hunan'
  | 'shandong'
  | 'korean'
  | 'french'
  | 'italian'
  | 'japanese'
  | 'southeast_asian';

export type MealTier = 1 | 2 | 3;
export type MealQualityId = 'common' | 'good' | 'fine' | 'exquisite';

export interface MealBuffPreset {
  id: MealPresetId;
  name: string;
  flavorFamily: MealFlavorFamily;
  affinities: readonly [MealBuffDimension, MealBuffDimension];
  ratios: readonly [number, number];
  overflowOrder: readonly [MealBuffDimension, MealBuffDimension, MealBuffDimension];
  /** 3 档（宴客）风味族特效。 */
  tier3Effects: Readonly<Record<string, number>>;
}

export const MEAL_DIMENSIONS: readonly MealBuffDimension[] = [
  'decay_resist', 'work_load', 'study_gain', 'craft_quality', 'mood_buffer',
];

export const MEAL_DIM_LABEL: Record<MealBuffDimension, string> = {
  decay_resist: '暖胃缓耗',
  work_load: '筋骨减负',
  study_gain: '神清勤学',
  craft_quality: '巧手提质',
  mood_buffer: '舒心润绪',
};

/** 单维点数上限（也是裸极值对应点数）。 */
export const MEAL_DIM_CAPS: Record<MealBuffDimension, number> = {
  decay_resist: 8,
  work_load: 8,
  study_gain: 8,
  craft_quality: 8,
  mood_buffer: 6,
};

/** 全局合并硬封顶（与家具/工坊制品合并后生效）。 */
export const MEAL_GLOBAL_CAPS = {
  decay_relief: 0.30,
  load_relief: 0.30,
  knowledge_efficiency: 0.25,
  craft_quality_bonus: 0.22,
  mood_buffer: 0.30,
} as const;

/** 每点斜率分段：1–3 点 / 4–6 点 / 7–8 点。 */
export const MEAL_SLOPE_TABLE: Record<MealBuffDimension, readonly [number, number, number]> = {
  decay_resist: [0.030, 0.020, 0.015],
  work_load: [0.030, 0.020, 0.015],
  study_gain: [0.025, 0.020, 0.015],
  craft_quality: [0.025, 0.015, 0.010],
  mood_buffer: [0.040, 0.030, 0],
};

export const MEAL_AFFINITY_MULTIPLIER = 1.20;

/** 计算指定维度投入 points 点的裸加成比例（未乘亲和，未受全局封顶）。 */
export function mealSlopeValue(dim: MealBuffDimension, points: number): number {
  const n = Math.max(0, Math.min(MEAL_DIM_CAPS[dim], Math.floor(Number(points) || 0)));
  const [a, b, c] = MEAL_SLOPE_TABLE[dim];
  const p1 = Math.min(n, 3);
  const p2 = Math.min(Math.max(n - 3, 0), 3);
  const p3 = Math.min(Math.max(n - 6, 0), 2);
  return Number((p1 * a + p2 * b + p3 * c).toFixed(6));
}

/** 档位 × 品质点数与时长矩阵。 */
export const MEAL_TIER_QUALITY_MATRIX: Record<MealTier, Record<MealQualityId, { durationHours: number; totalPoints: number }>> = {
  1: {
    common: { durationHours: 12, totalPoints: 2 },
    good: { durationHours: 12, totalPoints: 3 },
    fine: { durationHours: 12, totalPoints: 4 },
    exquisite: { durationHours: 12, totalPoints: 5 },
  },
  2: {
    common: { durationHours: 24, totalPoints: 4 },
    good: { durationHours: 24, totalPoints: 6 },
    fine: { durationHours: 36, totalPoints: 8 },
    exquisite: { durationHours: 48, totalPoints: 10 },
  },
  3: {
    common: { durationHours: 48, totalPoints: 7 },
    good: { durationHours: 48, totalPoints: 9 },
    fine: { durationHours: 72, totalPoints: 12 },
    exquisite: { durationHours: 96, totalPoints: 15 },
  },
};

export const MEAL_TIER_LABEL: Record<MealTier, string> = {
  1: '家常',
  2: '招牌',
  3: '宴客',
};

/** 兼容 normal / masterwork 别名。 */
export function normalizeMealQuality(raw: unknown): MealQualityId {
  const q = String(raw ?? '').trim().toLowerCase();
  if (q === 'good') return 'good';
  if (q === 'fine') return 'fine';
  if (q === 'exquisite' || q === 'masterwork') return 'exquisite';
  return 'common';
}

export function mealTierFromRecipeTier(tier: unknown): MealTier {
  const s = String(tier ?? '').trim().toLowerCase();
  if (s === 'chef' || s === '2') return 2;
  if (s === 'feast' || s === '3') return 3;
  return 1;
}

export function normalizeMealTier(raw: unknown): MealTier {
  const n = Number(raw);
  if (n === 2) return 2;
  if (n === 3) return 3;
  if (n === 1) return 1;
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'chef' || s === '2') return 2;
  if (s === 'feast' || s === '3') return 3;
  return 1;
}

export function getMealMatrixEntry(tier: MealTier, quality: MealQualityId): { durationHours: number; totalPoints: number } {
  return MEAL_TIER_QUALITY_MATRIX[tier][quality];
}

const WELLNESS_T3 = { sleepRegenBonus: 0.10, cozyHalfLifeBonus: 0.25 } as const;
const WOK_T3 = { streakPhysicalRelief: 0.05, fatigueReliefBonus: 0.20 } as const;
const ARTISAN_T3 = { hobbySparkBonus: 0.15, focusTriggerBonus: 0.08, autoGourmetNote: 1 } as const;

export const MEAL_FAMILY_TIER3_EFFECTS: Record<MealFlavorFamily, Readonly<Record<string, number>>> = {
  nourishing_stew: WELLNESS_T3,
  wok_hearty: WOK_T3,
  artisan_feast: ARTISAN_T3,
};

export const MEAL_PRESETS: Record<MealPresetId, MealBuffPreset> = {
  homestyle_local: {
    id: 'homestyle_local',
    name: '家常风味',
    flavorFamily: 'nourishing_stew',
    affinities: ['decay_resist', 'work_load'],
    ratios: [0.55, 0.45],
    overflowOrder: ['mood_buffer', 'craft_quality', 'study_gain'],
    tier3Effects: WELLNESS_T3,
  },
  cantonese: {
    id: 'cantonese',
    name: '粤菜',
    flavorFamily: 'nourishing_stew',
    affinities: ['decay_resist', 'mood_buffer'],
    ratios: [0.55, 0.45],
    overflowOrder: ['study_gain', 'craft_quality', 'work_load'],
    tier3Effects: WELLNESS_T3,
  },
  fujian: {
    id: 'fujian',
    name: '闽菜',
    flavorFamily: 'nourishing_stew',
    affinities: ['decay_resist', 'craft_quality'],
    ratios: [0.50, 0.50],
    overflowOrder: ['mood_buffer', 'study_gain', 'work_load'],
    tier3Effects: WELLNESS_T3,
  },
  huaiyang: {
    id: 'huaiyang',
    name: '淮扬菜',
    flavorFamily: 'nourishing_stew',
    affinities: ['craft_quality', 'study_gain'],
    ratios: [0.55, 0.45],
    overflowOrder: ['mood_buffer', 'decay_resist', 'work_load'],
    tier3Effects: WELLNESS_T3,
  },
  sichuan: {
    id: 'sichuan',
    name: '川菜',
    flavorFamily: 'wok_hearty',
    affinities: ['work_load', 'mood_buffer'],
    ratios: [0.55, 0.45],
    overflowOrder: ['decay_resist', 'craft_quality', 'study_gain'],
    tier3Effects: WOK_T3,
  },
  hunan: {
    id: 'hunan',
    name: '湘菜',
    flavorFamily: 'wok_hearty',
    affinities: ['work_load', 'mood_buffer'],
    ratios: [0.55, 0.45],
    overflowOrder: ['decay_resist', 'craft_quality', 'study_gain'],
    tier3Effects: WOK_T3,
  },
  shandong: {
    id: 'shandong',
    name: '鲁菜',
    flavorFamily: 'wok_hearty',
    affinities: ['work_load', 'decay_resist'],
    ratios: [0.60, 0.40],
    overflowOrder: ['craft_quality', 'mood_buffer', 'study_gain'],
    tier3Effects: WOK_T3,
  },
  korean: {
    id: 'korean',
    name: '韩餐',
    flavorFamily: 'wok_hearty',
    affinities: ['work_load', 'mood_buffer'],
    ratios: [0.50, 0.50],
    overflowOrder: ['decay_resist', 'study_gain', 'craft_quality'],
    tier3Effects: WOK_T3,
  },
  french: {
    id: 'french',
    name: '法餐',
    flavorFamily: 'artisan_feast',
    affinities: ['craft_quality', 'mood_buffer'],
    ratios: [0.55, 0.45],
    overflowOrder: ['study_gain', 'decay_resist', 'work_load'],
    tier3Effects: ARTISAN_T3,
  },
  italian: {
    id: 'italian',
    name: '意餐',
    flavorFamily: 'artisan_feast',
    affinities: ['decay_resist', 'mood_buffer'],
    ratios: [0.50, 0.50],
    overflowOrder: ['craft_quality', 'study_gain', 'work_load'],
    tier3Effects: ARTISAN_T3,
  },
  japanese: {
    id: 'japanese',
    name: '日料',
    flavorFamily: 'artisan_feast',
    affinities: ['study_gain', 'craft_quality'],
    ratios: [0.55, 0.45],
    overflowOrder: ['mood_buffer', 'decay_resist', 'work_load'],
    tier3Effects: ARTISAN_T3,
  },
  southeast_asian: {
    id: 'southeast_asian',
    name: '东南亚菜',
    flavorFamily: 'artisan_feast',
    affinities: ['study_gain', 'work_load'],
    ratios: [0.50, 0.50],
    overflowOrder: ['mood_buffer', 'decay_resist', 'craft_quality'],
    tier3Effects: ARTISAN_T3,
  },
};

export function getMealPreset(id: string): MealBuffPreset | null {
  const k = String(id ?? '').trim();
  return Object.hasOwn(MEAL_PRESETS, k) ? MEAL_PRESETS[k as MealPresetId] : null;
}

/** 基础菜默认预设的两道覆写菜谱（只改亲和比例/亲和维度）。 */
export const HOMESTYLE_RECIPE_OVERRIDES: Readonly<Record<string, {
  affinities?: readonly [MealBuffDimension, MealBuffDimension];
  ratios?: readonly [number, number];
}>> = {
  lz_beef_noodle: {
    affinities: ['decay_resist', 'work_load'],
    ratios: [0.50, 0.50],
  },
  steamed_quail_custard: {
    affinities: ['mood_buffer', 'decay_resist'],
    ratios: [0.60, 0.40],
  },
};

/**
 * 33 道 DLC 菜谱 ID → 真实菜系（纯静态查表）。
 * 供 meal-buff 侧在仅持有 recipeId（老档/摘要/归一化回退）时恢复真实菜系，
 * 避免运行时反向导入 cuisines.ts / recipes.ts 形成循环依赖。
 */
export const DLC_RECIPE_CUISINE_BY_ID: Readonly<Record<string, MealPresetId>> = {
  cui_yue_greens: 'cantonese',
  cui_yue_chicken: 'cantonese',
  cui_yue_steamed_fish: 'cantonese',
  cui_min_soup: 'fujian',
  cui_min_duck: 'fujian',
  cui_min_pigeon: 'fujian',
  cui_hy_lotus: 'huaiyang',
  cui_hy_shrimp: 'huaiyang',
  cui_hy_lionhead: 'huaiyang',
  cui_chuan_potato: 'sichuan',
  cui_chuan_pork: 'sichuan',
  cui_chuan_boiled_fish: 'sichuan',
  cui_xiang_eggplant: 'hunan',
  cui_xiang_stir_beef: 'hunan',
  cui_xiang_fish_pot: 'hunan',
  cui_lu_scallion_egg: 'shandong',
  cui_lu_braised_pork: 'shandong',
  cui_lu_sweet_carp: 'shandong',
  cui_kr_bibimbap: 'korean',
  cui_kr_radish_beef: 'korean',
  cui_kr_bbq_feast: 'korean',
  cui_jp_tamago: 'japanese',
  cui_jp_teriyaki_chicken: 'japanese',
  cui_jp_sukiyaki: 'japanese',
  cui_fr_pumpkin_veloute: 'french',
  cui_fr_fig_duck: 'french',
  cui_fr_beef_bourguignon: 'french',
  cui_it_tomato_pasta: 'italian',
  cui_it_cheese_bake: 'italian',
  cui_it_fig_tart: 'italian',
  cui_sea_mint_noodle: 'southeast_asian',
  cui_sea_shrimp_soup: 'southeast_asian',
  cui_sea_lamb_curry: 'southeast_asian',
};

/**
 * 解析某道菜命中的有效预设：
 * - DLC 菜按真实 cuisineId（或持久化 presetId、或 recipeId 纯查表）命中 11 个菜系之一；
 * - 45 道基础菜默认走 homestyle_local，其中牛肉面与鹌鹑蛋羹走覆写。
 */
export function resolveMealPresetForRecipe(
  recipe: { id?: string; recipeId?: string; name?: string; tier?: string; cuisineId?: string | null; presetId?: string | null },
): MealBuffPreset {
  const rid = String(recipe.id ?? recipe.recipeId ?? '').trim();
  const cuisineRaw = String(recipe.cuisineId ?? '').trim();
  const presetRaw = String(recipe.presetId ?? '').trim();
  const lookupKey = rid && Object.hasOwn(DLC_RECIPE_CUISINE_BY_ID, rid) ? DLC_RECIPE_CUISINE_BY_ID[rid]! : '';
  const cuisineKey = [cuisineRaw, presetRaw, lookupKey].find(
    (k) => k && k !== 'homestyle_local' && Object.hasOwn(MEAL_PRESETS, k),
  );
  if (cuisineKey) return MEAL_PRESETS[cuisineKey as MealPresetId];
  const base = MEAL_PRESETS.homestyle_local;
  const ridLower = rid.toLowerCase();
  const overrideKey = Object.keys(HOMESTYLE_RECIPE_OVERRIDES).find(
    (k) => k.toLowerCase() === ridLower || k.toLowerCase() === String(recipe.recipeId ?? '').trim().toLowerCase(),
  );
  if (!overrideKey) return base;
  const ov = HOMESTYLE_RECIPE_OVERRIDES[overrideKey]!;
  return {
    ...base,
    ...(ov.affinities ? { affinities: ov.affinities } : {}),
    ...(ov.ratios ? { ratios: ov.ratios } : {}),
  };
}

export function emptyMealAllocation(): Record<MealBuffDimension, number> {
  return { decay_resist: 0, work_load: 0, study_gain: 0, craft_quality: 0, mood_buffer: 0 };
}

/**
 * 最大余数自动落位：按亲和比例分配点数；单维封顶后按 [...affinities, ...overflowOrder] 承接溢出。
 * 保证返回总和恰好等于 totalPoints（受各维上限约束）。
 */
export function buildDefaultMealAllocation(
  totalPoints: number,
  preset: Pick<MealBuffPreset, 'affinities' | 'ratios' | 'overflowOrder'> | MealPresetId | string,
): Record<MealBuffDimension, number> {
  const p: Pick<MealBuffPreset, 'affinities' | 'ratios' | 'overflowOrder'> = typeof preset === 'string'
    ? (getMealPreset(preset) ?? MEAL_PRESETS.homestyle_local)
    : preset;
  const total = Math.max(0, Math.min(
    Object.values(MEAL_DIM_CAPS).reduce((s, n) => s + n, 0),
    Math.floor(Number(totalPoints) || 0),
  ));
  const alloc = emptyMealAllocation();
  const aff = p.affinities;
  const ratios = p.ratios;
  const ideals: { dim: MealBuffDimension; ideal: number; frac: number }[] = [];
  for (let i = 0; i < aff.length; i++) {
    const dim = aff[i]!;
    const ideal = total * (Number(ratios[i]) || 0);
    ideals.push({ dim, ideal, frac: ideal - Math.floor(ideal) });
    alloc[dim] = Math.min(MEAL_DIM_CAPS[dim], Math.floor(ideal));
  }
  let assigned = MEAL_DIMENSIONS.reduce((s, d) => s + alloc[d], 0);
  let remaining = total - assigned;
  // 1) 最大余数：优先补给仍有余量的亲和维度（余数大者先得）。
  const byFrac = [...ideals].sort((a, b) => b.frac - a.frac || aff.indexOf(a.dim) - aff.indexOf(b.dim));
  for (const it of byFrac) {
    if (remaining <= 0) break;
    if (it.frac <= 0) continue;
    if (alloc[it.dim] >= MEAL_DIM_CAPS[it.dim]) continue;
    alloc[it.dim] += 1;
    remaining -= 1;
  }
  // 2) 溢出承接：按 [...affinities, ...overflowOrder] 顺序循环落位。
  const overflowSeq: MealBuffDimension[] = [...aff, ...p.overflowOrder];
  let guard = 0;
  while (remaining > 0 && overflowSeq.length > 0 && guard < 200) {
    guard += 1;
    let progressed = false;
    for (const dim of overflowSeq) {
      if (remaining <= 0) break;
      if (alloc[dim] >= MEAL_DIM_CAPS[dim]) continue;
      alloc[dim] += 1;
      remaining -= 1;
      progressed = true;
    }
    if (!progressed) break;
  }
  return alloc;
}

/** 校验自定义配点：整数、非负、不越单维上限、总和不超过 totalPoints。 */
export function validateMealAllocation(
  raw: unknown,
  totalPoints: number,
): { ok: true; allocations: Record<MealBuffDimension, number> } | { ok: false; reason: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: '配点必须是对象（如 {decay_resist:4,mood_buffer:4}）' };
  }
  const total = Math.max(0, Math.floor(Number(totalPoints) || 0));
  const alloc = emptyMealAllocation();
  let sum = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!MEAL_DIMENSIONS.includes(k as MealBuffDimension)) {
      return { ok: false, reason: `未知维度「${k}」` };
    }
    const dim = k as MealBuffDimension;
    if (typeof v !== 'number' || !Number.isFinite(v) || !Number.isInteger(v)) {
      return { ok: false, reason: `「${k}」点数必须是非负整数` };
    }
    if (v < 0) return { ok: false, reason: `「${k}」点数不能为负数` };
    if (v > MEAL_DIM_CAPS[dim]) {
      return { ok: false, reason: `「${k}」超过单维上限 ${MEAL_DIM_CAPS[dim]} 点` };
    }
    alloc[dim] = v;
    sum += v;
  }
  if (sum > total) {
    return { ok: false, reason: `总配点 ${sum} 超过本餐可用点数 ${total}` };
  }
  return { ok: true, allocations: alloc };
}
