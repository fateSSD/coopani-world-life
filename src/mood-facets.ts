/**
 * 五维心情分类细化（MoodFacets，v2.0）。
 *
 * - 保留总心情 mood (0-100) 兼容老面板；
 * - 下层拆分为 cozy（惬意）/ focus（专注）/ pride（成就感）/ fatigue（疲惫）/ gloom（郁闷）；
 * - focus >= 70 学识转化 +5%；fatigue >= 75 工作高品质 -8%；gloom >= 70 高难单意向降温。
 */

import { computeHomePassiveBonuses } from './home-decor.ts';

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

/** 珍藏角/荣誉柜/舒适称号的基线加成统一入口（单 44：11 处原漏传调用点共用，离家传 atHome=false 归零）。 */
export function computeMoodBaselineOpts(
  state: { homeDecor?: Parameters<typeof computeHomePassiveBonuses>[0] },
  atHome = true,
): { comfortTitleBonus: number; cabinetBonus: number; neighborCollectionBonus: number } {
  const hb = computeHomePassiveBonuses(state.homeDecor, undefined, { atHome });
  return {
    comfortTitleBonus: hb.comfortTitleMoodBonus,
    cabinetBonus: hb.cabinetMoodBonus,
    neighborCollectionBonus: hb.neighborCollectionBonus,
  };
}

/** 珍藏角居家加成（0–5）：所有心情重算点共用，离家传 atHome=false 归零。 */
export function neighborCollectionBonusOf(
  state: { homeDecor?: Parameters<typeof computeHomePassiveBonuses>[0] },
  atHome = true,
): number {
  return computeMoodBaselineOpts(state, atHome).neighborCollectionBonus;
}

export function computeTotalMood(
  facets: MoodFacets,
  opts?: { comfortTitleBonus?: number; cabinetBonus?: number; neighborCollectionBonus?: number },
): number {
  const titleBonus = Math.max(0, Math.min(3, Number(opts?.comfortTitleBonus) || 0));
  const cabBonus = Math.max(0, Math.min(8, Number(opts?.cabinetBonus) || 0));
  const neighborBonus = Math.max(0, Math.min(5, Number(opts?.neighborCollectionBonus) || 0));
  const baseline = 55 + titleBonus + cabBonus + neighborBonus;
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

export interface MoodFacetModifierSet {
  knowledgeBonus: number;
  workHighQualityPenalty: number;
  highDifficultyDamped: boolean;
  heavyWorkEnergyMult: number;
  healingBounceMult: number;
  gloomSootheMult: number;
}

export function moodFacetModifiers(facets: MoodFacets): MoodFacetModifierSet {
  return {
    knowledgeBonus: facets.focus >= 70 ? 0.08 : 0,
    workHighQualityPenalty: 0,
    highDifficultyDamped: facets.gloom >= 70,
    heavyWorkEnergyMult: facets.fatigue >= 65 ? 1.15 : 1,
    healingBounceMult: facets.fatigue >= 65 ? 1.4 : 1,
    gloomSootheMult: facets.gloom >= 55 ? 2 : 1,
  };
}

export type MoodDominantKey =
  | 'afterglow'
  | 'tired'
  | 'gloom'
  | 'cozy'
  | 'pride'
  | 'focus'
  | 'bright'
  | 'low'
  | 'neutral';

export type MoodProfileId =
  | 'afterglow'
  | 'cozy'
  | 'focus'
  | 'pride'
  | 'bright'
  | 'pleasant'
  | 'tired'
  | 'gloom'
  | 'neutral';

export type MoodVitalKey = 'food' | 'energy' | 'clean' | 'fun' | 'social';

export interface ResolvedMoodProfile {
  polarity: 'good' | 'bad' | 'neutral';
  profile: MoodProfileId;
  decayMult: Partial<Record<MoodVitalKey, number>>;
  actGainMult: Partial<Record<MoodVitalKey, number>>;
  sleepRegenMult: number;
  studyMult: number;
  fitMult: number;
  certDelta: number;
  workScoreDelta: number;
  craftQualityBonus: number;
  heavyWorkEnergyMult?: number;
  healingBounceMult?: number;
  gloomSootheMult?: number;
  hobbySparkBonus?: number;
  midnightFlavorChance?: number;
  label: string;
  effectsText: string;
}

export function moodDominantLabel(
  facets: MoodFacets,
  totalMood?: number,
): { key: MoodDominantKey; label: string; tone: 'good' | 'info' | 'warn' | 'bad' | '' } {
  if (facets.fatigue >= 65) {
    return { key: 'tired', label: '有些疲惫', tone: facets.fatigue >= 80 ? 'bad' : 'warn' };
  }
  if (facets.gloom >= 55) {
    return { key: 'gloom', label: '有点低落', tone: 'bad' };
  }
  const posCandidates: { key: 'cozy' | 'pride' | 'focus'; val: number; label: string; tone: 'good' | 'info' }[] = [];
  if (facets.cozy >= 68 && facets.fatigue < 50 && facets.gloom < 45) {
    posCandidates.push({ key: 'cozy', val: facets.cozy, label: '惬意舒展', tone: 'good' });
  }
  if (facets.pride >= 68 && facets.gloom < 45) {
    posCandidates.push({ key: 'pride', val: facets.pride, label: '干劲满满', tone: 'good' });
  }
  if (facets.focus >= 68 && facets.fatigue < 55 && facets.gloom < 45) {
    posCandidates.push({ key: 'focus', val: facets.focus, label: '心静专注', tone: 'info' });
  }
  if (posCandidates.length > 0) {
    posCandidates.sort((a, b) => b.val - a.val);
    const best = posCandidates[0]!;
    return { key: best.key, label: best.label, tone: best.tone };
  }
  if (typeof totalMood === 'number' && totalMood >= 72) {
    return { key: 'bright', label: '心情明快', tone: 'good' };
  }
  if (typeof totalMood === 'number' && totalMood <= 40) {
    return { key: 'low', label: '提不起劲', tone: 'warn' };
  }
  return { key: 'neutral', label: '安稳平静', tone: '' };
}

/**
 * 统一解析当前生效心情档位与差异化机制加成（单源真值，供 state.ts / recipes.ts / 面板共用）。
 *
 * - 惬意舒展（cozy）：休养恢复型 —— 睡眠回精 +15%，精力/饱腹/清爽衰减 -10%，娱乐衰减 -20%，吃喝玩乐回复 +12%，读书 +5%，考证 +4%
 * - 心静专注（focus）：钻研手艺型 —— 读书/上课 +25%，考证 +12%，下厨/工坊高品 +10%，精力衰减 -12%，沉浸做事社交衰减 +8%
 * - 干劲满满（pride）：拼搏出彩型 —— 出工大幅易出彩，锻炼 +25%，下厨/工坊高品 +8%，考证 +8%，娱乐/社交衰减 -18%，饱腹消耗 +10%
 * - 心情明快（bright）：元气均衡型 —— 娱乐/社交衰减 -20%，娱乐/社交回复 +15%，睡眠回精 +5%，读书/锻炼 +15%，考证 +8%，工坊高品 +5%
 * - 心情不错（pleasant）：轻快顺心型（正面情绪胶囊多于负面，但五维尚均衡未达峰值）
 * - 有些疲惫（tired）/ 心情低落（gloom）：负面拖累分型
 */
export function resolveMoodProfile(
  facets: MoodFacets,
  totalMood: number | undefined,
  goodCount: number,
  badCount: number,
  opts?: { afterglowActive?: boolean },
): ResolvedMoodProfile {
  if (opts?.afterglowActive && facets.fatigue < 80) {
    return {
      polarity: 'good',
      profile: 'afterglow',
      decayMult: { fun: 0.9 },
      actGainMult: {},
      sleepRegenMult: 1.15,
      studyMult: 1,
      fitMult: 1,
      certDelta: 0,
      workScoreDelta: 0,
      craftQualityBonus: 0,
      heavyWorkEnergyMult: 1,
      healingBounceMult: 1,
      gloomSootheMult: facets.gloom >= 55 ? 2 : 1,
      hobbySparkBonus: 0.2,
      midnightFlavorChance: 0,
      label: '微醺余韵',
      effectsText: '夜间睡醒回精 +15% · 娱乐衰减 -10% · 爱好兴致火花 +20% · 零工作负累',
    };
  }

  const dom = moodDominantLabel(facets, totalMood);

  if (dom.key === 'tired') {
    return {
      polarity: 'bad',
      profile: 'tired',
      decayMult: { energy: 1.15 },
      actGainMult: {},
      sleepRegenMult: 1.1,
      studyMult: 1,
      fitMult: 1,
      certDelta: 0,
      workScoreDelta: 0,
      craftQualityBonus: 0,
      heavyWorkEnergyMult: 1.15,
      healingBounceMult: 1.4,
      gloomSootheMult: facets.gloom >= 55 ? 2 : 1,
      hobbySparkBonus: 0,
      midnightFlavorChance: 0,
      label: '有些疲惫',
      effectsText: '重体力耗精 +15% · 喝热饮/吃热餐疗愈回弹 ×1.4 · 夜间睡醒回精 +10%（零收入与品质惩罚）',
    };
  }

  if (dom.key === 'gloom' || (badCount > 0 && badCount >= goodCount)) {
    return {
      polarity: 'bad',
      profile: 'gloom',
      decayMult: {},
      actGainMult: {},
      sleepRegenMult: 1,
      studyMult: 1,
      fitMult: 1,
      certDelta: 0,
      workScoreDelta: 0,
      craftQualityBonus: 0,
      heavyWorkEnergyMult: facets.fatigue >= 65 ? 1.15 : 1,
      healingBounceMult: facets.fatigue >= 65 ? 1.4 : 1,
      gloomSootheMult: 2,
      hobbySparkBonus: 0,
      midnightFlavorChance: 0.25,
      label: dom.key === 'gloom' ? '有点低落' : '心情低落',
      effectsText: '吃热主菜/收礼物享双倍情绪安抚 · 有概率触发深夜限定创作风味（零收入与品质惩罚）',
    };
  }

  if (dom.key === 'cozy') {
    return {
      polarity: 'good',
      profile: 'cozy',
      decayMult: { food: 0.92, energy: 0.9, clean: 0.92, fun: 0.9 },
      actGainMult: { food: 1.08, fun: 1.08 },
      sleepRegenMult: 1.1,
      studyMult: 1.04,
      fitMult: 1.04,
      certDelta: 0.03,
      workScoreDelta: 0.04,
      craftQualityBonus: 0.02,
      heavyWorkEnergyMult: 1,
      healingBounceMult: 1,
      gloomSootheMult: 1,
      hobbySparkBonus: 0,
      midnightFlavorChance: 0,
      label: '惬意舒展',
      effectsText: '睡眠回精 +10% · 精力/娱乐衰减 -10% · 饱腹/清爽衰减 -8% · 吃喝玩乐 +8% · 读书 +4% · 考证 +3%',
    };
  }

  if (dom.key === 'focus') {
    return {
      polarity: 'good',
      profile: 'focus',
      decayMult: { energy: 0.92, social: 1.05 },
      actGainMult: {},
      sleepRegenMult: 1,
      studyMult: 1.1,
      fitMult: 1.03,
      certDelta: 0.08,
      workScoreDelta: 0.06,
      craftQualityBonus: 0.05,
      heavyWorkEnergyMult: 1,
      healingBounceMult: 1,
      gloomSootheMult: 1,
      hobbySparkBonus: 0,
      midnightFlavorChance: 0,
      label: '心静专注',
      effectsText: '读书/上课 +10% · 考证 +8% · 工坊高品 +5% · 精力衰减 -8% · 社交衰减 +5%',
    };
  }

  if (dom.key === 'pride') {
    return {
      polarity: 'good',
      profile: 'pride',
      decayMult: { fun: 0.9, social: 0.9, food: 1.05 },
      actGainMult: { social: 1.08 },
      sleepRegenMult: 1,
      studyMult: 1.06,
      fitMult: 1.1,
      certDelta: 0.05,
      workScoreDelta: 0.1,
      craftQualityBonus: 0.04,
      heavyWorkEnergyMult: 1,
      healingBounceMult: 1,
      gloomSootheMult: 1,
      hobbySparkBonus: 0.1,
      midnightFlavorChance: 0,
      label: '干劲满满',
      effectsText: '出工绩效 +10% · 锻炼 +10% · 爱好火花 +10% · 工坊高品 +4% · 考证 +5% · 娱乐/社交衰减 -10%',
    };
  }

  if (dom.key === 'bright') {
    return {
      polarity: 'good',
      profile: 'bright',
      decayMult: { fun: 0.92, social: 0.92 },
      actGainMult: { fun: 1.08, social: 1.08 },
      sleepRegenMult: 1.05,
      studyMult: 1.08,
      fitMult: 1.08,
      certDelta: 0.05,
      workScoreDelta: 0.07,
      craftQualityBonus: 0.03,
      heavyWorkEnergyMult: 1,
      healingBounceMult: 1,
      gloomSootheMult: 1,
      hobbySparkBonus: 0.1,
      midnightFlavorChance: 0,
      label: '心情明快',
      effectsText: '娱乐/社交衰减 -8% · 娱乐/社交 +8% · 读书/锻炼 +8% · 睡眠 +5% · 考证 +5% · 爱好火花 +10%',
    };
  }

  if (goodCount > badCount) {
    return {
      polarity: 'good',
      profile: 'pleasant',
      decayMult: { fun: 0.94, social: 0.94 },
      actGainMult: {},
      sleepRegenMult: 1,
      studyMult: 1.05,
      fitMult: 1.05,
      certDelta: 0.04,
      workScoreDelta: 0.05,
      craftQualityBonus: 0.02,
      heavyWorkEnergyMult: 1,
      healingBounceMult: 1,
      gloomSootheMult: 1,
      hobbySparkBonus: 0,
      midnightFlavorChance: 0,
      label: '心情不错',
      effectsText: '娱乐/社交衰减 -6% · 读书/锻炼 +5% · 考证 +4% · 下厨/工坊高品 +2%',
    };
  }

  if (dom.key === 'low') {
    return {
      polarity: 'bad',
      profile: 'gloom',
      decayMult: {},
      actGainMult: {},
      sleepRegenMult: 1,
      studyMult: 1,
      fitMult: 1,
      certDelta: 0,
      workScoreDelta: 0,
      craftQualityBonus: 0,
      heavyWorkEnergyMult: 1,
      healingBounceMult: 1,
      gloomSootheMult: 2,
      hobbySparkBonus: 0,
      midnightFlavorChance: 0.25,
      label: '提不起劲',
      effectsText: '吃热主菜/收礼物享双倍情绪安抚 · 零工作与学习惩罚',
    };
  }

  return {
    polarity: 'neutral',
    profile: 'neutral',
    decayMult: {},
    actGainMult: {},
    sleepRegenMult: 1,
    studyMult: 1,
    fitMult: 1,
    certDelta: 0,
    workScoreDelta: 0,
    craftQualityBonus: 0,
    heavyWorkEnergyMult: 1,
    healingBounceMult: 1,
    gloomSootheMult: 1,
    hobbySparkBonus: 0,
    midnightFlavorChance: 0,
    label: '平稳',
    effectsText: '',
  };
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
  hasSleepDeprived?: boolean;
  workedToday?: boolean;
  certsCount?: number;
  inTrip?: boolean;
  traveling?: boolean;
  softTransit?: boolean;
  sleepHours?: number;
  gloomResist?: number;
  /** 单 23：舒心润绪（缓释 fatigue / gloom 恶化，0–0.30）。 */
  moodBuffer?: number;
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
      - (ctx.hasSleepDeprived ? 14 : 0)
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
  const gloomResist = Math.max(0, Math.min(0.6, Number(ctx.gloomResist) || 0));
  const moodBuffer = Math.max(0, Math.min(0.30, Number(ctx.moodBuffer) || 0));
  const extraGloom =
    (food < 35 ? (35 - food) * 0.6 : 0)
    + (fun < 40 ? (40 - fun) * 0.55 : 0)
    + (social < 35 ? (35 - social) * 0.6 : 0)
    + (clean < 30 ? (30 - clean) * 0.45 : 0)
    + condN * 14
    + badM * 7;
  const gloomTarget = Math.max(
    8,
    Math.min(
      95,
      12
      + extraGloom * (1 - gloomResist) * (1 - moodBuffer)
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
    const rawFatigueTarget = Math.max(
      0,
      0
      + (energy < 70 ? (70 - energy) * 0.95 : 0)
      + (ctx.hasOverwork ? 22 : 0)
      + (ctx.hasSleepDeprived ? 14 : 0)
      + ((ctx.hasCold || ctx.hasInjury || ctx.hasHangover) ? 12 : 0)
      + (ctx.traveling ? (ctx.softTransit ? 4 : 10) : 0),
    );
    const awakeFatigueTarget = Math.max(
      10,
      Math.min(98, 14 + rawFatigueTarget * (1 - moodBuffer)),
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
  feast: { cozy: 7, gloom: -8, fatigue: -4 },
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
  workout: { pride: 5, focus: 3, gloom: -5, fatigue: 4 },
  swim: { pride: 5, cozy: 4, gloom: -5, fatigue: 4 },
  play: { cozy: 5, gloom: -6, focus: -2 },
  mall: { cozy: 5, gloom: -5, fatigue: 3 },
  chat: { cozy: 3, gloom: -4 },
  meet: { cozy: 6, gloom: -7, pride: 2 },
  visit_neighbor: { cozy: 4, gloom: -4 },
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
