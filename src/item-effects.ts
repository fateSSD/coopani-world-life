/**
 * 七座职业工坊 & 出工副产统一「五维心情 + 时效生活 Buff + 四选一」结算引擎。
 *
 * 硬约束：
 *   1. 四大 Buff 槽位（aroma_drink / wear_carry / media_read / care_agri），其中 aroma_drink 按 stackKey 细分为饮品(drink)/熏香(aroma)/点心(snack)/寝具(bedding)，同 stackKey 覆盖刷新不叠加，不同 stackKey 可共存；
 *   2. 全角色同时最多生效 4 个工坊制品临时 Buff（超出时淘汰最早生效的旧 Buff），main_meal 占独立第 5 槽位；
 *   3. 严禁无脑回精力，严禁生成每日打卡日程；
 *   4. 单次自用正面心情（cozy + focus + pride 正增量之和）<= +10；
 *   5. 与五房间家具共享全局合并上限：decayRelief <= 30%、loadRelief <= 30%、
 *      knowledgeEfficiency <= +25%、craftQualityBonus <= +22%。
 */

import { computeMealBuffModifiers, type ActiveMealBuff } from './meal-buff.ts';
import { computeHomePassiveBonuses, type ComputedHomePassives, type HomeDecorItemDef, type HomeDecorState } from './home-decor.ts';
import type { KnowledgeDomain } from './knowledge.ts';
import type { OutputQualityId, SkillDomain } from './town-life.ts';

export type ItemBuffSlot = 'aroma_drink' | 'wear_carry' | 'media_read' | 'care_agri' | 'main_meal';

export type ItemBuffStackKey = ItemBuffSlot | 'drink' | 'aroma' | 'snack' | 'bedding';

export const MAIN_MEAL_SLOT: ItemBuffSlot = 'main_meal';

export const ITEM_BUFF_SLOT_LABEL: Record<ItemBuffSlot, string> = {
  aroma_drink: '饮品熏香',
  wear_carry: '穿戴随身',
  media_read: '视听阅览',
  care_agri: '护具农牧',
  main_meal: '主菜正餐',
};

export const ITEM_BUFF_STACK_LABEL: Record<ItemBuffStackKey, string> = {
  ...ITEM_BUFF_SLOT_LABEL,
  drink: '茶饮',
  aroma: '熏香',
  snack: '点心干粮',
  bedding: '寝具',
};

export interface WorkbenchItemBuffSpec {
  buffId: string;
  slot: ItemBuffSlot;
  /** 互斥细分键（aroma_drink 按 drink/aroma/snack/bedding 区分，未填按 slot 或 buffId 推导）。 */
  stackKey?: ItemBuffStackKey;
  /** 基础持续小时（24 / 48 / 72），按真实时间离线推演。 */
  durationHours: number;
  summary: string;
  /** 数值修饰表（例如 decayRelief / loadRelief / knowledgeEfficiency / craftQualityBonus / gloomResist 等）。 */
  modifiers: Record<string, number>;
  /** 卖端快照已按品质折算过的最终 Buff：任何消费路径都不得再乘品质倍率。 */
  buffAlreadyQualityScaled?: boolean;
}

export interface WorkbenchItemEffect {
  /** 自用/赏玩时的瞬时五维心情变化（fatigue / gloom 负值为缓解；正面之和 <= +10）。 */
  moodDelta: Partial<Record<'cozy' | 'focus' | 'pride' | 'fatigue' | 'gloom', number>>;
  /** 可选：自用时给予的临时状态 Buff（纯消耗或仅农牧入库品可省略）。 */
  buff?: WorkbenchItemBuffSpec;
  /** 是否允许装入行囊在 journey 旅途中自用。 */
  portable: boolean;
  /** 精良 / 传世是否可放入客厅荣誉展示柜（lr_cabinet_honor）。 */
  displayableInCabinet: boolean;
  /** 仅点心/果干类可选附带轻度饱腹。 */
  foodGain?: number;
  /** 小吃/饮品自用附带娱乐（成品消费统一进 pendingConsume）。 */
  funGain?: number;
  /** 仅茶饮焙香台便携提神饮品可选附带限量回精（受每班/4h限1次硬锁约束）。 */
  energyBoost?: number;
  /** 负例优先分类：研发志/食谱志/配方手札/风味图谱/纪念礼盒等非食用纪念品。 */
  nonEdible?: boolean;
}

export interface ActiveItemBuff {
  buffId: string;
  itemId: string;
  itemName: string;
  slot: ItemBuffSlot;
  stackKey?: ItemBuffStackKey;
  quality: OutputQualityId;
  appliedAtMs: number;
  expiresAtMs: number;
  modifiers: Record<string, number>;
  summary: string;
  /** 单 23：由 activeMealBuff 投影的只读兼容主菜槽，computeEffectivePassives 严格跳过不计数值。 */
  projectedFromActiveMeal?: boolean;
  mealInstanceId?: string;
}

export const MAX_ACTIVE_ITEM_BUFFS = 4;

export const MERGED_GLOBAL_CAPS = {
  moodPositivePerUse: 10,
  decayRelief: 0.30,
  loadRelief: 0.30,
  knowledgeEfficiency: 0.25,
  craftQualityBonus: 0.22,
  moodBuffer: 0.30,
} as const;

const VALID_SLOTS = new Set<ItemBuffSlot>(['aroma_drink', 'wear_carry', 'media_read', 'care_agri', 'main_meal']);
const VALID_STACK_KEYS = new Set<ItemBuffStackKey>([
  'aroma_drink', 'wear_carry', 'media_read', 'care_agri', 'main_meal',
  'drink', 'aroma', 'snack', 'bedding',
]);

export function inferItemBuffStackKey(buffId: string, slot: ItemBuffSlot): ItemBuffStackKey {
  if (slot !== 'aroma_drink') return slot;
  const id = String(buffId || '').trim();
  if (!id) return 'aroma_drink';
  if (id === 'wb_beeswax_candle' || /candle|incense|aroma|熏香|蜡烛/i.test(id)) return 'aroma';
  if (id === 'wb_goose_pillow' || /pillow|bedding|sachet|抱枕|香囊/i.test(id)) return 'bedding';
  if (
    id === 'wb_tea_osmanthus_cookie_tin'
    || id === 'wb_cured_delicacy'
    || id === 'wb_agri_dried_fruit_jar'
    || /cookie|delicacy|dried_fruit|曲奇|果干|柿饼|鱼干/i.test(id)
  ) return 'snack';
  return 'drink';
}

export function resolveItemBuffStackKey(
  buff: Pick<ActiveItemBuff | WorkbenchItemBuffSpec, 'buffId' | 'slot' | 'stackKey'>,
): ItemBuffStackKey {
  if (buff.stackKey && VALID_STACK_KEYS.has(buff.stackKey)) return buff.stackKey;
  return inferItemBuffStackKey(buff.buffId, buff.slot);
}

export function itemBuffSlotDisplayLabel(
  buff: Pick<ActiveItemBuff | WorkbenchItemBuffSpec, 'buffId' | 'slot' | 'stackKey'>,
): string {
  const key = resolveItemBuffStackKey(buff);
  return ITEM_BUFF_STACK_LABEL[key] ?? ITEM_BUFF_SLOT_LABEL[buff.slot];
}

function capBuffPools(items: readonly ActiveItemBuff[]): ActiveItemBuff[] {
  const byKey = new Map<ItemBuffStackKey, ActiveItemBuff>();
  for (const b of items) {
    const key = resolveItemBuffStackKey(b);
    const prev = byKey.get(key);
    if (!prev || b.appliedAtMs >= prev.appliedAtMs) {
      byKey.set(key, b);
    }
  }
  const meal = byKey.get(MAIN_MEAL_SLOT);
  const workbench = [...byKey.values()]
    .filter((b) => b.slot !== MAIN_MEAL_SLOT && resolveItemBuffStackKey(b) !== MAIN_MEAL_SLOT)
    .sort((a, b) => a.appliedAtMs - b.appliedAtMs);
  const keptWb = workbench.length > MAX_ACTIVE_ITEM_BUFFS
    ? workbench.slice(workbench.length - MAX_ACTIVE_ITEM_BUFFS)
    : workbench;
  return (meal ? [...keptWb, meal] : keptWb).sort((a, b) => a.appliedAtMs - b.appliedAtMs);
}

/** 清理过期 Buff，并确保同 stackKey 不重复；工坊槽至多 4 条，main_meal 独立第 5 槽位不互相挤占。 */
export function pruneExpiredItemBuffs(buffs: readonly ActiveItemBuff[] | undefined, nowMs: number): ActiveItemBuff[] {
  if (!Array.isArray(buffs) || !buffs.length) return [];
  const alive = buffs.filter((b) => (
    b
    && typeof b === 'object'
    && VALID_SLOTS.has(b.slot)
    && Number.isFinite(b.expiresAtMs)
    && b.expiresAtMs > nowMs
  ));
  return capBuffPools(alive);
}

/** 存档容错归一化（老存档无此字段时平稳返回空数组，aroma_drink 旧条目按 buffId 幂等推导 stackKey）。 */
export function normActiveItemBuffs(raw: unknown, nowMs?: number): ActiveItemBuff[] {
  if (!Array.isArray(raw)) return [];
  const out: ActiveItemBuff[] = [];
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    const slot = VALID_SLOTS.has(o.slot as ItemBuffSlot) ? (o.slot as ItemBuffSlot) : null;
    const buffId = typeof o.buffId === 'string' ? o.buffId.trim() : '';
    const appliedAtMs = Number(o.appliedAtMs);
    const expiresAtMs = Number(o.expiresAtMs);
    if (!slot || !buffId || !Number.isFinite(appliedAtMs) || !Number.isFinite(expiresAtMs)) continue;
    if (nowMs !== undefined && expiresAtMs <= nowMs) continue;
    const stackKey = slot === MAIN_MEAL_SLOT
      ? MAIN_MEAL_SLOT
      : (VALID_STACK_KEYS.has(o.stackKey as ItemBuffStackKey) && o.stackKey !== MAIN_MEAL_SLOT)
        ? (o.stackKey as ItemBuffStackKey)
        : (slot === 'aroma_drink' ? inferItemBuffStackKey(buffId, slot) : undefined);
    const mods: Record<string, number> = {};
    if (o.modifiers && typeof o.modifiers === 'object') {
      for (const [k, v] of Object.entries(o.modifiers as Record<string, unknown>)) {
        const n = Number(v);
        if (Number.isFinite(n)) mods[k] = n;
      }
    }
    const qRaw = String(o.quality || 'common');
    const quality: OutputQualityId = qRaw === 'good' || qRaw === 'fine' || qRaw === 'exquisite' ? qRaw : 'common';
    out.push({
      buffId,
      itemId: typeof o.itemId === 'string' ? o.itemId : buffId,
      itemName: typeof o.itemName === 'string' ? o.itemName : buffId,
      slot,
      ...(stackKey ? { stackKey } : {}),
      quality,
      appliedAtMs,
      expiresAtMs,
      modifiers: mods,
      summary: typeof o.summary === 'string' ? o.summary : '',
      ...(o.projectedFromActiveMeal === true ? { projectedFromActiveMeal: true as const } : {}),
      ...(typeof o.mealInstanceId === 'string' && o.mealInstanceId.trim() ? { mealInstanceId: o.mealInstanceId.trim() } : {}),
    });
  }
  return nowMs !== undefined ? pruneExpiredItemBuffs(out, nowMs) : capBuffPools(out);
}

type BuffQuality = OutputQualityId | 'normal' | 'masterwork';
const durationRates = { common: 1, normal: 1, good: 1.25, fine: 1.5, exquisite: 2, masterwork: 2 };

export function resolveItemBuffDurationHours(baseHours: number, quality: BuffQuality): number {
  const b = Math.max(1, Number.isFinite(baseHours) ? baseHours : 24);
  return Math.round(b * (durationRates[quality] ?? 1));
}

const modifierLabels: Record<string, string> = {
  decayRelief: '基础衰减', nightDecayRelief: '夜间衰减', heatDecayRelief: '酷暑衰减',
  loadRelief: '整体负荷', knowledgeEfficiency: '学识效率', craftQualityBonus: '品质出率',
  gloomResist: '郁闷抗性', coldNegativeResist: '防寒抗性', competitionBonus: '比赛表现',
  inspirationBonus: '灵感', stallSpeedBonus: '摆摊速度', travelFatigueRelief: '旅途疲劳',
  streakFocusRelief: '专注负荷', streakWristRelief: '手腕负荷', streakSocialRelief: '社交负荷',
  streakPhysicalRelief: '体力负荷', graceBonusHours: '宽限', walkCozyBonus: '散步惬意',
  writingCozyBonus: '写作惬意', wakeCozyBonus: '醒来惬意', sleepRegenBonus: '夜间睡醒回精',
  hobbySparkBonus: '爱好兴致火花', know_cooking: '烹饪学识',
  know_agri: '农牧学识', know_art: '美术学识', know_music: '音乐学识', know_craft: '手作学识', know_general: '通识',
};

/** 从同一份配方计算预览和实际入槽值，已生效的存档不二次放大。 */
export function qualityBuff(spec: WorkbenchItemBuffSpec, quality: BuffQuality): WorkbenchItemBuffSpec {
  if (spec.buffAlreadyQualityScaled) return { ...spec };
  const factor = quality === 'fine' ? 1.1 : quality === 'exquisite' || quality === 'masterwork' ? 1.2 : 1;
  const modifiers: Record<string, number> = {};
  const parts: string[] = [];
  for (const [key, raw] of Object.entries(spec.modifiers)) {
    const cap = key === 'nightDecayRelief' ? MERGED_GLOBAL_CAPS.decayRelief
      : Object.hasOwn(MERGED_GLOBAL_CAPS, key) ? MERGED_GLOBAL_CAPS[key as keyof typeof MERGED_GLOBAL_CAPS] : Infinity;
    const value = Math.min(cap, Number((raw * factor).toFixed(6)));
    modifiers[key] = value;
    const flat = key.endsWith('CozyBonus') || key === 'graceBonusHours';
    const amount = Number(((key.endsWith('Relief') ? -1 : 1) * value * (flat ? 1 : 100)).toFixed(3));
    parts.push(`${modifierLabels[key] ?? key} ${amount > 0 ? '+' : ''}${amount}${flat ? (key === 'graceBonusHours' ? 'h' : '') : '%'}`);
  }
  return { ...spec, durationHours: resolveItemBuffDurationHours(spec.durationHours, quality),
    modifiers, summary: parts.join('，') || spec.summary };
}

export function previewEffect(effect: WorkbenchItemEffect, quality: OutputQualityId): WorkbenchItemEffect {
  return { ...effect, moodDelta: scaleItemMoodDelta(effect.moodDelta, quality),
    ...(effect.buff ? { buff: qualityBuff(effect.buff, quality) } : {}) };
}

/**
 * 结算四档品质对瞬时五维心情的加成，并强制钳制单次正面总和 <= +10：
 * - 普通/良品：1.0x 基础效果；
 * - 精良(fine)：主正面心情额外 +1；
 * - 传世(exquisite)：精良基础上额外 pride +2。
 */
export function scaleItemMoodDelta(
  delta: WorkbenchItemEffect['moodDelta'],
  quality: OutputQualityId,
  extraCozy = 0,
): { cozy?: number; focus?: number; pride?: number; fatigue?: number; gloom?: number } {
  let cozy = Math.max(0, Math.round(Number(delta.cozy) || 0)) + Math.max(0, Math.round(extraCozy));
  let focus = Math.max(0, Math.round(Number(delta.focus) || 0));
  let pride = Math.max(0, Math.round(Number(delta.pride) || 0));
  const fatigue = Math.min(0, Math.round(Number(delta.fatigue) || 0));
  const gloom = Math.min(0, Math.round(Number(delta.gloom) || 0));

  if (quality === 'fine' || quality === 'exquisite') {
    // 挑选原本数值最高的主正面维度 +1
    if (pride >= cozy && pride >= focus && pride > 0) pride += 1;
    else if (focus >= cozy && focus >= pride && focus > 0) focus += 1;
    else cozy += 1;
  }
  if (quality === 'exquisite') {
    pride += 2;
  }

  // 单次正面总增（cozy + focus + pride）严格 <= +10
  let totalPos = cozy + focus + pride;
  if (totalPos > MERGED_GLOBAL_CAPS.moodPositivePerUse) {
    let excess = totalPos - MERGED_GLOBAL_CAPS.moodPositivePerUse;
    // 优先从溢出项削减，确保总数严格落在 10 以内
    const decCozy = Math.min(cozy, Math.ceil(excess / 3));
    cozy -= decCozy;
    excess -= decCozy;
    if (excess > 0) {
      const decFocus = Math.min(focus, Math.ceil(excess / 2));
      focus -= decFocus;
      excess -= decFocus;
    }
    if (excess > 0) {
      const decPride = Math.min(pride, excess);
      pride -= decPride;
      excess -= decPride;
    }
    if (excess > 0) {
      const decCozy2 = Math.min(cozy, excess);
      cozy -= decCozy2;
      excess -= decCozy2;
    }
    totalPos = cozy + focus + pride;
    if (totalPos > MERGED_GLOBAL_CAPS.moodPositivePerUse) {
      focus = Math.max(0, focus - (totalPos - MERGED_GLOBAL_CAPS.moodPositivePerUse));
    }
  }

  return {
    ...(cozy > 0 ? { cozy } : {}),
    ...(focus > 0 ? { focus } : {}),
    ...(pride > 0 ? { pride } : {}),
    ...(fatigue < 0 ? { fatigue } : {}),
    ...(gloom < 0 ? { gloom } : {}),
  };
}

/** 写入一条临时制品 Buff：main_meal 占独立第 5 槽不挤占工坊槽；工坊 Buff 按 stackKey 互斥且最多保留 4 条。 */
export function applyActiveItemBuff(
  buffs: readonly ActiveItemBuff[] | undefined,
  next: ActiveItemBuff,
  nowMs: number,
): { nextBuffs: ActiveItemBuff[]; replaced?: ActiveItemBuff } {
  const alive = pruneExpiredItemBuffs(buffs, nowMs);
  if (next.slot === MAIN_MEAL_SLOT) {
    const oldMeal = alive.find((b) => b.slot === MAIN_MEAL_SLOT);
    const rest = alive.filter((b) => b.slot !== MAIN_MEAL_SLOT);
    const combined = [...rest, next].sort((a, b) => a.appliedAtMs - b.appliedAtMs);
    return { nextBuffs: combined, replaced: oldMeal };
  }
  const nextKey = resolveItemBuffStackKey(next);
  const normalizedNext: ActiveItemBuff = next.stackKey
    ? next
    : (next.slot === 'aroma_drink' && next.buffId ? { ...next, stackKey: nextKey } : next);
  const existingMeal = alive.find((b) => b.slot === MAIN_MEAL_SLOT);
  const wbAlive = alive.filter((b) => b.slot !== MAIN_MEAL_SLOT);
  const sameKey = wbAlive.find((b) => resolveItemBuffStackKey(b) === nextKey);
  const filteredWb = wbAlive.filter((b) => resolveItemBuffStackKey(b) !== nextKey);
  let replaced: ActiveItemBuff | undefined = sameKey;
  if (!sameKey && filteredWb.length >= MAX_ACTIVE_ITEM_BUFFS) {
    filteredWb.sort((a, b) => a.appliedAtMs - b.appliedAtMs);
    replaced = filteredWb.shift();
  }
  filteredWb.push(normalizedNext);
  const nextBuffs = (existingMeal ? [...filteredWb, existingMeal] : filteredWb)
    .sort((a, b) => a.appliedAtMs - b.appliedAtMs);
  return { nextBuffs, replaced };
}

export type MealFlavorFamily = 'nourishing_stew' | 'wok_hearty' | 'artisan_feast';

/**
 * 构建三档正餐主菜 Buff 规格（独立占位 `main_meal` 第 5 槽，与工坊饮品互补共存并受 MERGED_GLOBAL_CAPS 钳制）：
 * - 1 档家常 (`home`): 18h 基座（四品质 18/23/27/36h），双词条（decayRelief 12% + gloomResist 12%）；
 * - 2 档招牌 (`chef`): 36h 基座（四品质 36/45/54/72h），三词条复合（18% + 12% + 郁闷抗性 22%）；
 * - 3 档宴席 (`feast`): 48h 基座（四品质 48/60/72/96h），四词条复合（24% + 16% + 郁闷抗性 35% + 三大风味族特效）。
 */
export function buildMainMealBuffSpec(opts: {
  recipeId: string;
  name: string;
  tier: 'home' | 'chef' | 'feast';
  flavorFamily: MealFlavorFamily;
  quality: OutputQualityId;
}): WorkbenchItemBuffSpec {
  const { recipeId, tier, flavorFamily, quality } = opts;
  if (tier === 'home') {
    return qualityBuff({
      buffId: `meal:${recipeId}`,
      slot: MAIN_MEAL_SLOT,
      durationHours: 18,
      modifiers: { decayRelief: 0.12, gloomResist: 0.12 },
      summary: `${opts.name}（家常主菜）`,
    }, quality);
  }
  if (tier === 'chef') {
    const rawMods: Record<string, number> = flavorFamily === 'nourishing_stew'
      ? { decayRelief: 0.18, loadRelief: 0.12, gloomResist: 0.22 }
      : flavorFamily === 'wok_hearty'
        ? { loadRelief: 0.18, decayRelief: 0.12, gloomResist: 0.22 }
        : { knowledgeEfficiency: 0.16, craftQualityBonus: 0.12, gloomResist: 0.22 };
    return qualityBuff({
      buffId: `meal:${recipeId}`,
      slot: MAIN_MEAL_SLOT,
      durationHours: 36,
      modifiers: rawMods,
      summary: `${opts.name}（招牌主菜）`,
    }, quality);
  }
  const feastMods: Record<string, number> = flavorFamily === 'nourishing_stew'
    ? { decayRelief: 0.24, loadRelief: 0.16, gloomResist: 0.35, sleepRegenBonus: 0.10 }
    : flavorFamily === 'wok_hearty'
      ? { loadRelief: 0.24, decayRelief: 0.16, gloomResist: 0.35, streakPhysicalRelief: 0.12 }
      : { knowledgeEfficiency: 0.22, craftQualityBonus: 0.16, gloomResist: 0.35, hobbySparkBonus: 0.18, inspirationBonus: 0.12 };
  return qualityBuff({
    buffId: `meal:${recipeId}`,
    slot: MAIN_MEAL_SLOT,
    durationHours: 48,
    modifiers: feastMods,
    summary: `${opts.name}（宴席大菜）`,
  }, quality);
}

export interface ComputedEffectivePassives extends ComputedHomePassives {
  activeBuffs: ActiveItemBuff[];
  activeBuffCount: number;
  rawItemDecayRelief: number;
  rawItemNightDecayRelief: number;
  rawItemLoadRelief: number;
  rawItemKnowledgeEfficiency: number;
  rawItemCraftQualityBonus: number;
  domainKnowledgeBonus: Partial<Record<KnowledgeDomain, number>>;
  gloomResist: number;
  heatDecayRelief: number;
  coldNegativeResist: number;
  stallSpeedBonus: number;
  competitionBonus: number;
  inspirationBonus: number;
  graceBonusHours: number;
  travelFatigueRelief: number;
  streakLoadRelief: Partial<Record<'focus' | 'social' | 'physical' | 'wrist', number>>;
  writingCozyBonus: number;
  walkCozyBonus: number;
  wakeCozyBonus: number;
  sleepRegenBonus: number;
  hobbySparkBonus: number;
  /** 单 23：舒心润绪（缓释 fatigue / gloom，全局硬封顶 +30%）。 */
  moodBuffer: number;
  cozyHalfLifeBonus: number;
  fatigueReliefBonus: number;
  focusTriggerBonus: number;
  autoGourmetNote: boolean;
  freshDomainMarks: KnowledgeDomain[];
  caps: typeof MERGED_GLOBAL_CAPS;
}

/**
 * 合并计算「五房间家具加成 + 有效工坊制品 Buff」，并在 MERGED_GLOBAL_CAPS 处硬封顶：
 * - decayRelief / nightDecayRelief <= 0.30
 * - loadRelief <= 0.30
 * - knowledgeEfficiency <= 0.25
 * - craftQualityBonus <= 0.22
 */
export function computeEffectivePassives(
  decor: HomeDecorState | undefined,
  activeItemBuffs: readonly ActiveItemBuff[] | undefined,
  nowMs: number,
  extraHomeCatalog?: readonly HomeDecorItemDef[],
  opts?: { atHome?: boolean; activeMealBuff?: ActiveMealBuff | null },
): ComputedEffectivePassives {
  const base = computeHomePassiveBonuses(decor, extraHomeCatalog, opts);
  const buffs = pruneExpiredItemBuffs(activeItemBuffs, nowMs);
  const activeMeal = opts?.activeMealBuff
    && typeof opts.activeMealBuff === 'object'
    && Number.isFinite(Number(opts.activeMealBuff.expiresAtMs))
    && Number(opts.activeMealBuff.expiresAtMs) > nowMs
    ? opts.activeMealBuff
    : null;
  const mealMods = activeMeal
    ? computeMealBuffModifiers(activeMeal.allocations, activeMeal.affinities, activeMeal.flavorFamily, activeMeal.tier)
    : {};

  let itemDecay = 0;
  let itemNightDecay = 0;
  let itemLoad = 0;
  let itemKnow = 0;
  let itemQual = 0;
  let moodBuffer = 0;
  let gloomResist = 0;
  let heatDecayRelief = 0;
  let coldNegativeResist = 0;
  let stallSpeedBonus = 0;
  let competitionBonus = 0;
  let inspirationBonus = 0;
  let graceBonusHours = 0;
  let travelFatigueRelief = 0;
  let writingCozyBonus = 0;
  let walkCozyBonus = 0;
  let wakeCozyBonus = 0;
  let sleepRegenBonus = 0;
  let hobbySparkBonus = 0;
  let cozyHalfLifeBonus = 0;
  let fatigueReliefBonus = 0;
  let focusTriggerBonus = 0;
  let autoGourmetNote = false;
  const domainKnowledgeBonus: Partial<Record<KnowledgeDomain, number>> = {};
  const streakLoadRelief: Partial<Record<'focus' | 'social' | 'physical' | 'wrist', number>> = {};

  const applyModifierSet = (m: Record<string, unknown>) => {
    itemDecay += Number(m.decayRelief) || 0;
    itemNightDecay += Number(m.nightDecayRelief) || 0;
    itemLoad += Number(m.loadRelief) || 0;
    itemKnow += Number(m.knowledgeEfficiency) || 0;
    itemQual += Number(m.craftQualityBonus) || 0;
    moodBuffer += Number(m.moodBuffer) || 0;
    gloomResist = Math.max(gloomResist, Math.min(0.6, Number(m.gloomResist) || 0));
    heatDecayRelief += Number(m.heatDecayRelief) || 0;
    coldNegativeResist = Math.max(coldNegativeResist, Math.min(0.6, Number(m.coldNegativeResist) || 0));
    stallSpeedBonus += Number(m.stallSpeedBonus) || 0;
    competitionBonus += Number(m.competitionBonus) || 0;
    inspirationBonus += Number(m.inspirationBonus) || 0;
    graceBonusHours = Math.max(graceBonusHours, Math.round(Number(m.graceBonusHours) || 0));
    travelFatigueRelief = Math.max(travelFatigueRelief, Math.min(0.4, Number(m.travelFatigueRelief) || 0));
    writingCozyBonus += Number(m.writingCozyBonus) || 0;
    walkCozyBonus += Number(m.walkCozyBonus) || 0;
    wakeCozyBonus += Number(m.wakeCozyBonus) || 0;
    sleepRegenBonus += Number(m.sleepRegenBonus) || 0;
    hobbySparkBonus += Number(m.hobbySparkBonus) || 0;
    cozyHalfLifeBonus += Number(m.cozyHalfLifeBonus) || 0;
    fatigueReliefBonus += Number(m.fatigueReliefBonus) || 0;
    focusTriggerBonus += Number(m.focusTriggerBonus) || 0;
    if (Number(m.autoGourmetNote) > 0) autoGourmetNote = true;

    for (const dom of ['cooking', 'agri', 'craft', 'music', 'art', 'general'] as const) {
      const k = `know_${dom}`;
      if (Number(m[k]) > 0) {
        domainKnowledgeBonus[dom] = Math.min(0.25, (domainKnowledgeBonus[dom] ?? 0) + Number(m[k]));
      }
    }
    if (Number(m.streakFocusRelief) > 0) streakLoadRelief.focus = Math.min(0.25, (streakLoadRelief.focus ?? 0) + Number(m.streakFocusRelief));
    if (Number(m.streakSocialRelief) > 0) streakLoadRelief.social = Math.min(0.25, (streakLoadRelief.social ?? 0) + Number(m.streakSocialRelief));
    if (Number(m.streakPhysicalRelief) > 0) streakLoadRelief.physical = Math.min(0.25, (streakLoadRelief.physical ?? 0) + Number(m.streakPhysicalRelief));
    if (Number(m.streakWristRelief) > 0) streakLoadRelief.wrist = Math.min(0.25, (streakLoadRelief.wrist ?? 0) + Number(m.streakWristRelief));
  };

  for (const b of buffs) {
    // 单 23：投影槽仅作只读展示，绝不参与数值；已有 activeMealBuff 时旧 main_meal 槽也不再计入。
    if (b.projectedFromActiveMeal) continue;
    if (activeMeal && b.slot === MAIN_MEAL_SLOT) continue;
    applyModifierSet((b.modifiers || {}) as Record<string, unknown>);
  }
  if (activeMeal) applyModifierSet(mealMods as Record<string, unknown>);

  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  // 单 22：旅行陈列角 writing 被动同时略增创作灵感（与非居家时归零一致）。
  const displayInspire = base.travelDisplayWritingBonus ?? 0;
  const decayRelief = Math.min(MERGED_GLOBAL_CAPS.decayRelief, r3(base.decayRelief + itemDecay));
  const nightDecayRelief = Math.min(MERGED_GLOBAL_CAPS.decayRelief, r3(Math.max(base.nightDecayRelief, base.decayRelief) + itemDecay + itemNightDecay));
  const loadRelief = Math.min(MERGED_GLOBAL_CAPS.loadRelief, r3(base.loadRelief + itemLoad));
  const knowledgeEfficiency = Math.min(MERGED_GLOBAL_CAPS.knowledgeEfficiency, r3(base.knowledgeEfficiency + itemKnow));
  const craftQualityBonus = Math.min(MERGED_GLOBAL_CAPS.craftQualityBonus, r3(base.craftQualityBonus + itemQual));

  return {
    ...base,
    decayRelief,
    nightDecayRelief,
    loadRelief,
    knowledgeEfficiency,
    craftQualityBonus,
    activeBuffs: buffs,
    activeBuffCount: buffs.length,
    rawItemDecayRelief: r3(Math.min(MERGED_GLOBAL_CAPS.decayRelief, itemDecay)),
    rawItemNightDecayRelief: r3(itemNightDecay),
    rawItemLoadRelief: r3(Math.min(MERGED_GLOBAL_CAPS.loadRelief, itemLoad)),
    rawItemKnowledgeEfficiency: r3(Math.min(MERGED_GLOBAL_CAPS.knowledgeEfficiency, itemKnow)),
    rawItemCraftQualityBonus: r3(Math.min(MERGED_GLOBAL_CAPS.craftQualityBonus, itemQual)),
    moodBuffer: Math.min(MERGED_GLOBAL_CAPS.moodBuffer, r3(moodBuffer)),
    domainKnowledgeBonus,
    gloomResist: r3(gloomResist),
    heatDecayRelief: Math.min(0.25, r3(heatDecayRelief)),
    coldNegativeResist: r3(coldNegativeResist),
    stallSpeedBonus: Math.min(0.25, r3(stallSpeedBonus)),
    competitionBonus: Math.min(0.15, r3(competitionBonus)),
    inspirationBonus: Math.min(0.25, r3(inspirationBonus + displayInspire + (base.cabinetInspirationBonus ?? 0))),
    graceBonusHours: graceBonusHours + Math.round(Number(base.cabinetGraceBonusHours) || 0),
    travelFatigueRelief: r3(travelFatigueRelief),
    streakLoadRelief,
    writingCozyBonus,
    walkCozyBonus,
    wakeCozyBonus,
    sleepRegenBonus: Math.min(0.15, r3(sleepRegenBonus)),
    hobbySparkBonus: Math.min(0.25, r3(hobbySparkBonus)),
    cozyHalfLifeBonus: r3(cozyHalfLifeBonus),
    fatigueReliefBonus: r3(fatigueReliefBonus),
    focusTriggerBonus: r3(focusTriggerBonus),
    autoGourmetNote,
    freshDomainMarks: [],
    caps: MERGED_GLOBAL_CAPS,
  };
}

/** 格式化单件工坊效应摘要，供职业工坊面板与工具输出复用。 */
export function formatEffectSummary(eff: WorkbenchItemEffect): string {
  const moodParts: string[] = [];
  if (eff.moodDelta.cozy) moodParts.push(`惬意${eff.moodDelta.cozy > 0 ? `+${eff.moodDelta.cozy}` : eff.moodDelta.cozy}`);
  if (eff.moodDelta.focus) moodParts.push(`专注${eff.moodDelta.focus > 0 ? `+${eff.moodDelta.focus}` : eff.moodDelta.focus}`);
  if (eff.moodDelta.pride) moodParts.push(`自豪${eff.moodDelta.pride > 0 ? `+${eff.moodDelta.pride}` : eff.moodDelta.pride}`);
  if (eff.moodDelta.fatigue) moodParts.push(`疲惫${eff.moodDelta.fatigue}`);
  if (eff.moodDelta.gloom) moodParts.push(`郁闷${eff.moodDelta.gloom}`);
  const bits: string[] = [];
  if (moodParts.length) bits.push(moodParts.join(' '));
  if (eff.foodGain) bits.push(`饱腹+${eff.foodGain}`);
  if (eff.energyBoost && eff.energyBoost > 0) bits.push(`提神回精+${eff.energyBoost}(每班/4h限1次)`);
  if (eff.buff) bits.push(`[${itemBuffSlotDisplayLabel(eff.buff)} ${eff.buff.durationHours}h] ${eff.buff.summary}`);
  if (eff.portable) bits.push('旅途便携');
  if (eff.displayableInCabinet) bits.push('可入展柜');
  return bits.join(' · ') || '普通日用制品';
}

const TECH_MEMORIAL_LABOR_JOBS = new Set(['hz_mocap_actor', 'hz_quadruped_tester', 'landscape_chief', 'agro_advisor']);
const NON_EDIBLE_DISPLAY_OUTPUT_JOBS = new Set(['cd_teahouse_attendant', 'gz_dimsum_runner', 'gz_trade_merchandiser']);
const MEMORIAL_DRIVING_JOBS = new Set([
  'hz_autonomous_safety', 'charter_captain',
  'light_plane_pilot', 'sightseeing_pilot', 'agri_crop_pilot',
  'airline_pilot', 'cargo_captain', 'fighter_pilot',
]);

/**
 * 为商业/艺术职业精良/传世出工副产（JOB_OUTPUT_CATALOG / ARTS_OUTPUT_TYPES）
 * 统一映射 WorkbenchItemEffect，消除工坊制品与打工副产的制度割裂。
 */
export function resolveJobOutputEffect(
  jobId: string,
  domain: SkillDomain | string,
  name: string,
): WorkbenchItemEffect {
  // 文化艺术 6 类代表副产（arts_*）
  if (jobId.startsWith('arts_singer_') || jobId.startsWith('arts_guitar_')) {
    return {
      moodDelta: { cozy: 4, pride: 4 },
      buff: {
        buffId: `job_out:${jobId}`,
        slot: 'media_read',
        durationHours: 36,
        summary: '听一听录好的弹唱小样：music 学识 +6%，夜间衰减 -5%',
        modifiers: { know_music: 0.06, nightDecayRelief: 0.05 },
      },
      portable: true,
      displayableInCabinet: true,
    };
  }
  if (jobId.startsWith('arts_piano_') || jobId.startsWith('arts_percussion_')) {
    return {
      moodDelta: { focus: 5, pride: 4 },
      buff: {
        buffId: `job_out:${jobId}`,
        slot: 'media_read',
        durationHours: 48,
        summary: '重温排练编曲手稿：music 学识 +8%，艺术/手作优质率 +4%',
        modifiers: { know_music: 0.08, craftQualityBonus: 0.04 },
      },
      portable: false,
      displayableInCabinet: true,
    };
  }
  if (jobId.startsWith('arts_comic_') || jobId.startsWith('arts_digital_')) {
    return {
      moodDelta: { pride: 5, gloom: -4 },
      buff: {
        buffId: `job_out:${jobId}`,
        slot: 'media_read',
        durationHours: 48,
        summary: '翻看定稿画册与分镜：art 学识 +7%，创作灵感 +8%',
        modifiers: { know_art: 0.07, inspirationBonus: 0.08 },
      },
      portable: true,
      displayableInCabinet: true,
    };
  }
  if (jobId.startsWith('arts_oil_') || jobId.startsWith('arts_ink_')) {
    return {
      moodDelta: { focus: 4, pride: 5 },
      buff: {
        buffId: `job_out:${jobId}`,
        slot: 'wear_carry',
        durationHours: 48,
        summary: '细赏装裱成品画作：美术参赛印象分 +4%，基础衰减 -5%',
        modifiers: { competitionBonus: 0.04, decayRelief: 0.05 },
      },
      portable: false,
      displayableInCabinet: true,
    };
  }

  // 科技/研发/纪念向副产可入荣誉展柜（展柜另有精品/臻品品质门禁）；日常消耗品与跑单台账维持不可陈列
  const techLabor = TECH_MEMORIAL_LABOR_JOBS.has(jobId) || /校准|路谱|规划册|设计单|纪念/.test(name);
  const memorialDriving = MEMORIAL_DRIVING_JOBS.has(jobId) || /安全志|路书|航拍|测绘图|纪念|徽章/.test(name);
  const memorialCooking = !/汤|面|点心|酥|粥|饭|菜|肉|鱼|茶|果|特调|巢蜜|拼盘/.test(name)
    && /研发志|食谱志|配方手札|风味图谱|纪念礼盒/.test(name);

  // 其他商业工种按领域匹配差异化效果（排除名含茶/点心/面料但实为记录志/色卡册的副产）
  if (domain === 'cooking' || (!NON_EDIBLE_DISPLAY_OUTPUT_JOBS.has(jobId) && /茶|点心|酥|菜|面|蜜|果/.test(name))) {
    return {
      moodDelta: { cozy: 4, fatigue: -3 },
      buff: {
        buffId: `job_out:${jobId || domain}`,
        slot: 'aroma_drink',
        stackKey: 'drink',
        durationHours: 24,
        summary: '品尝顺手留下的风味试吃份：cooking 学识 +5%，居家与在途衰减 -5%',
        modifiers: { know_cooking: 0.05, decayRelief: 0.05 },
      },
      portable: true,
      // 鲜食试吃份不可入展柜；研发/纪念向食谱手札可陈列且不带试吃饱腹
      displayableInCabinet: memorialCooking,
      ...(memorialCooking ? { nonEdible: true } : { foodGain: 12 }),
    };
  }
  if (domain === 'photo') {
    return {
      moodDelta: { cozy: 4, pride: 3 },
      buff: {
        buffId: `job_out:${jobId || domain}`,
        slot: 'media_read',
        durationHours: 36,
        summary: '翻看样片与胶片底样：art/craft 灵感 +6%，奔波疲惫 -10%',
        modifiers: { inspirationBonus: 0.06, travelFatigueRelief: 0.10 },
      },
      portable: true,
      displayableInCabinet: true,
    };
  }
  if (domain === 'writing') {
    return {
      moodDelta: { focus: 4, pride: 3 },
      buff: {
        buffId: `job_out:${jobId || domain}`,
        slot: 'media_read',
        durationHours: 36,
        summary: '重读存底手记样刊：general 通识学识 +6%，书案记录惬意 +1',
        modifiers: { know_general: 0.06, writingCozyBonus: 1 },
      },
      portable: true,
      displayableInCabinet: true,
    };
  }
  if (domain === 'craft') {
    return {
      moodDelta: { pride: 4, cozy: 3 },
      buff: {
        buffId: `job_out:${jobId || domain}`,
        slot: 'wear_carry',
        durationHours: 36,
        summary: '佩戴或摆出精作样件：craft 学识 +6%，手作负荷 -6%',
        modifiers: { know_craft: 0.06, loadRelief: 0.06 },
      },
      portable: true,
      displayableInCabinet: true,
    };
  }
  if (domain === 'labor') {
    if (jobId === 'gz_flower_market_helper') {
      return {
        moodDelta: { cozy: 4, pride: 2 },
        buff: {
          buffId: `job_out:${jobId}`,
          slot: 'wear_carry',
          durationHours: 36,
          summary: '案头摆一束年桔水仙：craft 灵感 +5%，日常心情衰减 -4%',
          modifiers: { inspirationBonus: 0.05, decayRelief: 0.04 },
        },
        portable: true,
        displayableInCabinet: true,
      };
    }
    if (techLabor) {
      return {
        moodDelta: { focus: 4, pride: 3 },
        buff: {
          buffId: `job_out:${jobId || 'labor_tech'}`,
          slot: 'media_read',
          durationHours: 36,
          summary: '翻看实地研发与校准手记：通识学识 +6%，体力工作负荷 -6%',
          modifiers: { know_general: 0.06, loadRelief: 0.06 },
        },
        portable: true,
        displayableInCabinet: true,
      };
    }
    return {
      moodDelta: { cozy: 3, fatigue: -4 },
      buff: {
        buffId: `job_out:${jobId || domain}`,
        slot: 'care_agri',
        durationHours: 36,
        summary: '顺手整理的农牧实操笔记：agri 学识 +6%，体力工作负荷 -6%',
        modifiers: { know_agri: 0.06, loadRelief: 0.06 },
      },
      portable: false,
      displayableInCabinet: false,
    };
  }
  if (domain === 'driving') {
    return {
      moodDelta: { focus: 3, fatigue: -3 },
      buff: {
        buffId: `job_out:${jobId || domain}`,
        slot: 'wear_carry',
        durationHours: 24,
        summary: '翻看路况与行车手账：在途长途疲惫 -12%',
        modifiers: { travelFatigueRelief: 0.12 },
      },
      portable: true,
      displayableInCabinet: memorialDriving,
    };
  }

  return {
    moodDelta: { cozy: 3, pride: 2 },
    buff: {
      buffId: `job_out:${jobId || domain}`,
      slot: 'wear_carry',
      durationHours: 24,
      summary: '收存随行心得手札：通识与日常心情衰减 -5%',
      modifiers: { know_general: 0.04, decayRelief: 0.05 },
    },
    portable: true,
    displayableInCabinet: true,
  };
}
