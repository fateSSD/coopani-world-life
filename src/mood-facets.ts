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
  return Math.max(0, Math.min(100, Math.round(n * 10_000) / 10_000));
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

export function moodDominantLabel(
  facets: MoodFacets,
  totalMood?: number,
): { label: string; tone: 'good' | 'info' | 'warn' | 'bad' | '' } {
  if (facets.fatigue >= 65) {
    return { label: '有些疲惫', tone: facets.fatigue >= 80 ? 'bad' : 'warn' };
  }
  if (facets.gloom >= 55) {
    return { label: '有点低落', tone: 'bad' };
  }
  if (facets.cozy >= 68 && facets.fatigue < 50 && facets.gloom < 45) {
    return { label: '惬意舒展', tone: 'good' };
  }
  if (facets.pride >= 68 && facets.gloom < 45) {
    return { label: '干劲满满', tone: 'good' };
  }
  if (facets.focus >= 68 && facets.fatigue < 55) {
    return { label: '心静专注', tone: 'info' };
  }
  if (typeof totalMood === 'number' && totalMood >= 72) {
    return { label: '心情明快', tone: 'good' };
  }
  if (typeof totalMood === 'number' && totalMood <= 40) {
    return { label: '提不起劲', tone: 'warn' };
  }
  return { label: '安稳平静', tone: '' };
}

export interface BodyMoodDriftContext {
  vitals: { food: number; energy: number; clean: number; fun: number; social: number };
  homeTierBonus?: number;
  goodMoodlets?: number;
  badMoodlets?: number;
  conditionsCount?: number;
  hasOverwork?: boolean;
  hasCold?: boolean;
  hasHangover?: boolean;
  hasInjury?: boolean;
  workedToday?: boolean;
  certsCount?: number;
  inTrip?: boolean;
  traveling?: boolean;
  softTransit?: boolean;
  sleepHours?: number;
}

/**
 * 按实时身体五条、病痛与在途状态，以指数平滑推进五维心情，避免只做常数回归而全局卡死。
 */
export function driftMoodFacetsFromBody(
  facets: MoodFacets,
  hours: number,
  ctx: BodyMoodDriftContext,
): MoodFacets {
  if (!(hours > 0)) return facets;
  const alpha = 1 - Math.exp(-0.32 * hours);
  const moveExp = (cur: number, target: number, a: number) => clampMoodVal(cur + (target - cur) * a);

  const { food, energy, clean, fun, social } = ctx.vitals;
  const goodM = Math.min(3, Math.max(0, ctx.goodMoodlets ?? 0));
  const badM = Math.min(3, Math.max(0, ctx.badMoodlets ?? 0));
  const condN = Math.min(3, Math.max(0, ctx.conditionsCount ?? 0));

  const cozyTarget = Math.max(
    10,
    Math.min(
      95,
      55
      + (clean - 60) * 0.14
      + (food - 60) * 0.14
      + (fun - 60) * 0.16
      + (ctx.homeTierBonus ?? 0)
      + goodM * 4
      - badM * 4
      - condN * 8,
    ),
  );
  const focusTarget = Math.max(
    10,
    Math.min(
      95,
      55
      + (energy - 55) * 0.38
      - (ctx.hasHangover ? 18 : 0)
      - (ctx.hasOverwork ? 16 : 0)
      - (ctx.hasCold ? 10 : 0)
      - (food < 25 ? 10 : 0),
    ),
  );
  const prideTarget = Math.max(
    15,
    Math.min(
      95,
      50
      + (ctx.workedToday ? 5 : 0)
      + Math.min(10, (ctx.certsCount ?? 0) * 1.5)
      - (ctx.hasOverwork ? 6 : 0),
    ),
  );
  const gloomTarget = Math.max(
    8,
    Math.min(
      95,
      12
      + (food < 35 ? (35 - food) * 0.6 : 0)
      + (fun < 40 ? (40 - fun) * 0.55 : 0)
      + (social < 35 ? (35 - social) * 0.6 : 0)
      + (clean < 30 ? (30 - clean) * 0.45 : 0)
      + condN * 14
      + badM * 7
      - goodM * 4,
    ),
  );

  const sleepH = Math.max(0, Math.min(hours, ctx.sleepHours ?? 0));
  const awakeH = Math.max(0, hours - sleepH);
  let nextFatigue = facets.fatigue;
  if (sleepH > 0) {
    nextFatigue = moveExp(nextFatigue, 10, 1 - Math.exp(-0.45 * sleepH));
  }
  if (awakeH > 0) {
    const awakeFatigueTarget = Math.max(
      10,
      Math.min(
        98,
        14
        + (energy < 70 ? (70 - energy) * 0.95 : 0)
        + (ctx.hasOverwork ? 22 : 0)
        + ((ctx.hasCold || ctx.hasInjury || ctx.hasHangover) ? 12 : 0)
        + (ctx.traveling ? (ctx.softTransit ? 4 : 10) : 0),
      ),
    );
    nextFatigue = moveExp(nextFatigue, awakeFatigueTarget, 1 - Math.exp(-0.32 * awakeH));
  }

  return {
    cozy: moveExp(facets.cozy, cozyTarget, alpha),
    focus: moveExp(facets.focus, focusTarget, alpha),
    pride: moveExp(facets.pride, prideTarget, alpha),
    fatigue: nextFatigue,
    gloom: moveExp(facets.gloom, gloomTarget, alpha),
  };
}

const ACT_MOOD_FACET_MAP: Record<string, Partial<MoodFacets>> = {
  feast: { cozy: 7, gloom: -5 },
  cook: { cozy: 5, pride: 3, gloom: -4 },
  eat: { cozy: 2, gloom: -1 },
  instant: { cozy: -4, gloom: 5 },
  tea: { cozy: 6, focus: 3, gloom: -4 },
  coffee: { focus: 7, fatigue: -3 },
  drink: { cozy: 5, focus: -5, gloom: -3 },
  wash: { cozy: 6, fatigue: -3, gloom: -4 },
  nap: { fatigue: -10, focus: 4, cozy: 3 },
  rest: { fatigue: -4, focus: 2 },
  study: { focus: 6, pride: 3 },
  walk: { cozy: 4, gloom: -4, fatigue: 1 },
  run: { pride: 5, focus: 3, gloom: -5, fatigue: 4 },
  swim: { pride: 5, cozy: 4, gloom: -5, fatigue: 4 },
  play: { cozy: 5, gloom: -6, focus: -2 },
  mall: { cozy: 5, gloom: -5, fatigue: 3 },
  chat: { cozy: 3, gloom: -4 },
  meet: { cozy: 6, gloom: -7, pride: 2 },
  picnic: { cozy: 7, gloom: -6, pride: 2 },
  karaoke: { cozy: 5, gloom: -7, pride: 3 },
  live_show: { cozy: 6, gloom: -6, pride: 2 },
  craft_shop: { focus: 5, pride: 5, cozy: 2 },
  glamping: { cozy: 8, gloom: -7, pride: 2 },
  miniature: { focus: 7, pride: 5, cozy: 3 },
  see_doctor: { gloom: -6, fatigue: -5, cozy: 2 },
};

export function actMoodFacetDelta(actId: string): Partial<MoodFacets> {
  return ACT_MOOD_FACET_MAP[actId] ?? {};
}
