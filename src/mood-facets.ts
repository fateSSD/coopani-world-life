/**
 * 五维心情分类细化（MoodFacets，v2.0）。
 *
 * - 保留总心情 mood (0-100) 兼容老面板；
 * - 下层拆分为 cozy（惬意）/ focus（专注）/ pride（成就感）/ fatigue（疲惫）/ gloom（郁闷）；
 * - focus >= 70 学识转化 +5%；fatigue >= 75 工作高品质 -8%；gloom >= 70 高难单意向降温。
 */

export interface MoodFacets {
  cozy: number;
  focus: number;
  pride: number;
  fatigue: number;
  gloom: number;
}

export function clampMoodVal(n: number): number {
  if (!Number.isFinite(n)) return 50;
  return Math.max(0, Math.min(100, Math.round(n * 10) / 10));
}

export function defaultMoodFacets(): MoodFacets {
  return { cozy: 55, focus: 55, pride: 50, fatigue: 20, gloom: 15 };
}

export function normMoodFacets(raw: unknown): MoodFacets {
  if (!raw || typeof raw !== 'object') return defaultMoodFacets();
  const o = raw as Partial<MoodFacets>;
  return {
    cozy: clampMoodVal(typeof o.cozy === 'number' ? o.cozy : 55),
    focus: clampMoodVal(typeof o.focus === 'number' ? o.focus : 55),
    pride: clampMoodVal(typeof o.pride === 'number' ? o.pride : 50),
    fatigue: clampMoodVal(typeof o.fatigue === 'number' ? o.fatigue : 20),
    gloom: clampMoodVal(typeof o.gloom === 'number' ? o.gloom : 15),
  };
}

export function computeTotalMood(
  facets: MoodFacets,
  opts?: { comfortTitleBonus?: number; cabinetBonus?: number },
): number {
  const titleBonus = Math.max(0, Math.min(3, Number(opts?.comfortTitleBonus) || 0));
  const cabBonus = Math.max(0, Math.min(5, Number(opts?.cabinetBonus) || 0));
  const baseline = 55 + titleBonus + cabBonus;
  const raw = baseline
    + 0.35 * (facets.cozy - 50)
    + 0.25 * (facets.focus - 50)
    + 0.25 * (facets.pride - 50)
    - 0.35 * Math.max(0, facets.fatigue - 40)
    - 0.40 * Math.max(0, facets.gloom - 40);
  return Math.max(0, Math.min(100, Math.round(raw)));
}

/**
 * 6 小时离线回归：
 *   - 正面三维每 6h 向基线（55）回落 2 点；
 *   - 负面两维居家安稳态每 6h 消退 3 点（在途或恶劣天气减半 1.5 点）。
 */
export function regressMoodFacets(
  facets: MoodFacets,
  hours: number,
  opts?: { inTrip?: boolean; badWeather?: boolean },
): MoodFacets {
  if (!(hours > 0)) return facets;
  const steps = hours / 6;
  const posDelta = 2 * steps;
  const negStep = (opts?.inTrip || opts?.badWeather) ? 1.5 : 3;
  const negDelta = negStep * steps;

  const moveToward = (cur: number, target: number, step: number) => {
    if (cur > target) return clampMoodVal(Math.max(target, cur - step));
    if (cur < target) return clampMoodVal(Math.min(target, cur + step));
    return clampMoodVal(cur);
  };

  return {
    cozy: moveToward(facets.cozy, 55, posDelta),
    focus: moveToward(facets.focus, 55, posDelta),
    pride: moveToward(facets.pride, 50, posDelta),
    fatigue: clampMoodVal(Math.max(10, facets.fatigue - negDelta)),
    gloom: clampMoodVal(Math.max(10, facets.gloom - negDelta)),
  };
}

export function applyMoodFacetDelta(
  facets: MoodFacets,
  delta: Partial<MoodFacets>,
): MoodFacets {
  return {
    cozy: clampMoodVal(facets.cozy + (delta.cozy ?? 0)),
    focus: clampMoodVal(facets.focus + (delta.focus ?? 0)),
    pride: clampMoodVal(facets.pride + (delta.pride ?? 0)),
    fatigue: clampMoodVal(facets.fatigue + (delta.fatigue ?? 0)),
    gloom: clampMoodVal(facets.gloom + (delta.gloom ?? 0)),
  };
}

export function applyTravelMoodDelta(
  facets: MoodFacets,
  event: 'long_transit' | 'arrive_spot' | 'delay_rebook',
  transitHours = 4,
): MoodFacets {
  if (event === 'long_transit' && transitHours >= 4) {
    const add = Math.min(12, Math.max(6, Math.round(transitHours * 1.5)));
    return applyMoodFacetDelta(facets, { fatigue: add });
  }
  if (event === 'arrive_spot') {
    return applyMoodFacetDelta(facets, { cozy: 4, pride: 3 });
  }
  if (event === 'delay_rebook') {
    return applyMoodFacetDelta(facets, { gloom: 4, fatigue: 3 });
  }
  return facets;
}

export function moodFacetModifiers(facets: MoodFacets): {
  knowledgeBonus: number;
  workHighQualityPenalty: number;
  highDifficultyDamped: boolean;
} {
  return {
    knowledgeBonus: facets.focus >= 70 ? 0.05 : 0,
    workHighQualityPenalty: facets.fatigue >= 75 ? -0.08 : 0,
    highDifficultyDamped: facets.gloom >= 70,
  };
}
