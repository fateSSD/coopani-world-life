/**
 * 动物养殖引擎（鸡舍 / 牛棚 / 鱼塘，2026-11-25）。
 *
 * 设定演进：大肥鱼本体是鲸鱼（哺乳动物），不属鱼类，因此放开淡水食用鱼塘养殖
 * （塘养草鱼、清江鲈鱼）并保持田园温馨画风，不写血腥屠宰描写。
 */

import {
  addPantryItem, consumePantryByIngredient, farmLocalDateKey, farmPlotView, findFertilizer, findSeed, pantryCountByIds,
  formatEstateRemaining, formatEstateProgressPct,
  rollProduceQuality, pushRecentHarvest, formatHarvestItemsWithQuality,
  type FarmHomeTier, type FarmState, type IngredientKind, type PantryItem, type RecentHarvestRecord,
} from './farm.ts';
import { applyYieldBonus, type OutputQualityId } from './town-life.ts';
import { addKnowledgeProgress, refreshKnowledgeDomainActivity, type KnowledgeSystemState } from './knowledge.ts';
import { addCoreProficiency, isDlcEstateFrozen, type CoreProficiency, type DlcEstateState } from './dlc-estate.ts';
import { creditWallet, debitWallet, reconcileExternalCashMutation, syncCashMirror, type MoneyState } from './wallet.ts';
import {
  consumeCuriosityReservationCents, recordCuriositySpendOp, releaseCuriosityReservation,
  type CuriositySpendStateSlice,
} from './curiosity-guardrails.ts';

export interface SpecialFeedDef {
  id: 'feed_grain_mix' | 'feed_herbal_care' | 'feed_pond_pellet';
  name: string;
  price: number;
  groups: readonly AnimalGroup[];
  durationHours: number;
  speedBoost: number;
  extraByproduct: number;
  qualityBonus: number;
  note: string;
}

export const FEED_CATALOG: readonly SpecialFeedDef[] = [
  { id: 'feed_grain_mix', name: '五谷精拌料', price: 10, groups: ['chicken', 'cow'], durationHours: 48, speedBoost: 0.15, extraByproduct: 0, qualityBonus: 0, note: '禽舍/畜棚持续 48h，产蛋奶周期或育肥成长速度提升 15%，也可工作台自制。' },
  { id: 'feed_herbal_care', name: '生态草本营养料', price: 18, groups: ['chicken', 'cow'], durationHours: 48, speedBoost: 0, extraByproduct: 1, qualityBonus: 0.20, note: '禽舍/畜棚持续 48h，产出副产 +1 份或高品质出率 +20%。' },
  { id: 'feed_pond_pellet', name: '淡水生态沉性饵料', price: 12, groups: ['fish'], durationHours: 48, speedBoost: 0.15, extraByproduct: 0, qualityBonus: 0.20, note: '鱼塘持续 48h，育肥提速 15%；育珠蚌产珠精良率 +20%。' },
];

export function findSpecialFeed(q: string): SpecialFeedDef | null {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return null;
  return FEED_CATALOG.find((f) => f.id.toLowerCase() === s || f.name.toLowerCase() === s || f.name.toLowerCase().includes(s)) ?? null;
}

export type AnimalGroup = 'chicken' | 'cow' | 'fish';

export const ANIMAL_GROUP_LABEL: Record<AnimalGroup, string> = {
  chicken: '禽舍',
  cow: '畜棚',
  fish: '鱼塘',
};

export const HOME_RANCH_SLOTS: Record<FarmHomeTier, Record<AnimalGroup, number>> = {
  'urban-village': { chicken: 0, cow: 0, fish: 0 },
  old: { chicken: 1, cow: 0, fish: 0 },
  new: { chicken: 1, cow: 0, fish: 1 },
  villa: { chicken: 2, cow: 0, fish: 2 },
};

export const RANCH_LEASE_SLOTS: Record<AnimalGroup, number> = {
  chicken: 3,
  cow: 3,
  fish: 3,
};

export const RANCH_SIGNUP_FEE = 180;
export const RANCH_MONTHLY_RENT = 240;

export interface AnimalDef {
  id: string;
  name: string;
  aliases: readonly string[];
  group: AnimalGroup;
  price: number;
  feedCost: number;
  /** 周期副产间隔（小时），例如产蛋/产奶每 24h。0 = 无周期副产。 */
  cycleHours: number;
  cycleProductId?: string;
  cycleProductName?: string;
  cycleProductKind?: IngredientKind;
  cycleYield: number;
  /** 育成周期（小时），满期后可起塘（鱼）或出栏（鸡/牛）。 */
  matureHours: number;
  harvestProductId: string;
  harvestProductName: string;
  harvestProductKind: IngredientKind;
  harvestYield: number;
  harvestStyle?: 'coop_exchange' | 'pond_net' | 'eco_collect';
  note: string;
}

export const ANIMALS: readonly AnimalDef[] = [
  {
    id: 'hen',
    name: '散养土鸡',
    aliases: ['鸡', '土鸡', '母鸡', '蛋鸡', '小鸡'],
    group: 'chicken',
    price: 25,
    feedCost: 2,
    cycleHours: 24,
    cycleProductId: 'egg',
    cycleProductName: '鲜鸡蛋',
    cycleProductKind: 'egg_dairy',
    cycleYield: 2,
    matureHours: 120,
    harvestProductId: 'chicken_meat',
    harvestProductName: '土鸡肉',
    harvestProductKind: 'meat',
    harvestYield: 3,
    harvestStyle: 'coop_exchange',
    note: '每天产 2 枚鲜鸡蛋（本周期喂过食多收 1 枚，最多攒 3 天量）；养满 5 天后可出栏收 3 份土鸡肉（累计喂满 2 次再 +1 份）。',
  },
  {
    id: 'dairy_cow',
    name: '农庄奶牛',
    aliases: ['牛', '奶牛', '小牛', '黄牛'],
    group: 'cow',
    price: 120,
    feedCost: 5,
    cycleHours: 24,
    cycleProductId: 'milk',
    cycleProductName: '鲜牛奶',
    cycleProductKind: 'egg_dairy',
    cycleYield: 2,
    matureHours: 168,
    harvestProductId: 'beef',
    harvestProductName: '精选牛肉',
    harvestProductKind: 'meat',
    harvestYield: 5,
    harvestStyle: 'coop_exchange',
    note: '每天产 2 瓶鲜牛奶（本周期喂过食多收 1 瓶，需签约城郊农牧场）；养满 7 天后可出栏收 5 份精选牛肉（累计喂满 2 次再 +1 份）。',
  },
  {
    id: 'grass_carp',
    name: '塘养草鱼',
    aliases: ['草鱼', '鱼苗', '淡水鱼'],
    group: 'fish',
    price: 18,
    feedCost: 2,
    cycleHours: 0,
    cycleYield: 0,
    matureHours: 96,
    harvestProductId: 'fresh_fish',
    harvestProductName: '塘养鲜鱼',
    harvestProductKind: 'fish',
    harvestYield: 3,
    harvestStyle: 'pond_net',
    note: '4 天育成起塘收 3 份塘养鲜鱼（累计喂满 2 次再 +1 份），炖豆腐汤或葱烧都很鲜甜。',
  },
  {
    id: 'perch',
    name: '清江鲈鱼',
    aliases: ['鲈鱼', '清江鲈鱼'],
    group: 'fish',
    price: 28,
    feedCost: 3,
    cycleHours: 0,
    cycleYield: 0,
    matureHours: 144,
    harvestProductId: 'fresh_fish',
    harvestProductName: '清江鲜鲈鱼',
    harvestProductKind: 'fish',
    harvestYield: 4,
    harvestStyle: 'pond_net',
    note: '6 天育成起塘收 4 份清江鲜鲈鱼（累计喂满 2 次再 +1 份），肉质细嫩。',
  },
  {
    id: 'crucian',
    name: '塘养嫩鲫鱼',
    aliases: ['鲫鱼', '嫩鲫鱼'],
    group: 'fish',
    price: 16,
    feedCost: 2,
    cycleHours: 0,
    cycleYield: 0,
    matureHours: 96,
    harvestProductId: 'crucian_fish',
    harvestProductName: '鲜鲫鱼',
    harvestProductKind: 'fish',
    harvestYield: 3,
    harvestStyle: 'pond_net',
    note: '4 天快熟起塘收 3 份鲜鲫鱼，熬奶白豆腐汤最鲜。',
  },
  {
    id: 'river_shrimp',
    name: '浅塘青虾',
    aliases: ['青虾', '河虾', '虾苗'],
    group: 'fish',
    price: 20,
    feedCost: 2,
    cycleHours: 0,
    cycleYield: 0,
    matureHours: 96,
    harvestProductId: 'river_shrimp',
    harvestProductName: '鲜青虾',
    harvestProductKind: 'fish',
    harvestYield: 4,
    harvestStyle: 'pond_net',
    note: '4 天浅塘拉网收 4 份鲜青虾，清炒虾仁嫩弹鲜甜。',
  },
  {
    id: 'yellow_catfish',
    name: '塘养黄颡鱼',
    aliases: ['黄颡鱼', '昂刺鱼', '黄辣丁'],
    group: 'fish',
    price: 24,
    feedCost: 3,
    cycleHours: 0,
    cycleYield: 0,
    matureHours: 120,
    harvestProductId: 'fresh_fish',
    harvestProductName: '鲜黄颡鱼',
    harvestProductKind: 'fish',
    harvestYield: 3,
    harvestStyle: 'pond_net',
    note: '5 天育成起塘，肉嫩刺少，直接兼容各类鲜鱼炖汤菜谱。',
  },
  {
    id: 'black_carp',
    name: '肥水大青鱼',
    aliases: ['青鱼', '大青鱼'],
    group: 'fish',
    price: 32,
    feedCost: 3,
    cycleHours: 0,
    cycleYield: 0,
    matureHours: 168,
    harvestProductId: 'black_carp',
    harvestProductName: '肥青鱼',
    harvestProductKind: 'fish',
    harvestYield: 4,
    harvestStyle: 'pond_net',
    note: '7 天育成起塘收 4 份肥青鱼，可在农牧自制台晒成高价风干青鱼干。',
  },
  {
    id: 'mandarin_fish',
    name: '芦花肥鳜鱼',
    aliases: ['鳜鱼', '桂鱼', '肥鳜鱼'],
    group: 'fish',
    price: 48,
    feedCost: 4,
    cycleHours: 0,
    cycleYield: 0,
    matureHours: 192,
    harvestProductId: 'mandarin_fish',
    harvestProductName: '肥鳜鱼',
    harvestProductKind: 'fish',
    harvestYield: 3,
    harvestStyle: 'pond_net',
    note: '8 天慢养的高阶水乡名鱼，清蒸肥鳜鱼的核心招牌料。',
  },
  {
    id: 'pond_mussel',
    name: '清水育珠蚌',
    aliases: ['河蚌', '育珠蚌', '珍珠蚌'],
    group: 'fish',
    price: 45,
    feedCost: 2,
    cycleHours: 48,
    cycleProductId: 'pearl',
    cycleProductName: '淡水小珍珠',
    cycleProductKind: 'craft_mat',
    cycleYield: 1,
    matureHours: 240,
    harvestProductId: 'pearl',
    harvestProductName: '精品淡水珠',
    harvestProductKind: 'craft_mat',
    harvestYield: 3,
    harvestStyle: 'eco_collect',
    note: '每 2 天温和采收 1 颗淡水小珍珠，10 天满期采收成品珠后放归清塘。',
  },
  {
    id: 'quail',
    name: '乖巧小鹌鹑',
    aliases: ['鹌鹑', '小鹌鹑'],
    group: 'chicken',
    price: 18,
    feedCost: 1,
    cycleHours: 24,
    cycleProductId: 'quail_egg',
    cycleProductName: '鹌鹑蛋',
    cycleProductKind: 'egg_dairy',
    cycleYield: 3,
    matureHours: 96,
    harvestProductId: 'chicken_meat',
    harvestProductName: '冷鲜小禽肉',
    harvestProductKind: 'meat',
    harvestYield: 2,
    harvestStyle: 'coop_exchange',
    note: '门槛最低、饲料只要 1 元，每天拾 3 份鹌鹑蛋；满 4 天可交合作社换冷鲜禽肉。',
  },
  {
    id: 'reed_duck',
    name: '芦花水鸭',
    aliases: ['鸭子', '水鸭', '芦花鸭'],
    group: 'chicken',
    price: 34,
    feedCost: 3,
    cycleHours: 24,
    cycleProductId: 'duck_egg',
    cycleProductName: '青壳鸭蛋',
    cycleProductKind: 'egg_dairy',
    cycleYield: 2,
    matureHours: 144,
    harvestProductId: 'duck_meat',
    harvestProductName: '冷鲜鸭胸肉',
    harvestProductKind: 'meat',
    harvestYield: 3,
    harvestStyle: 'coop_exchange',
    note: '每天拾 2 枚青壳鸭蛋；满 6 天由城里合作社冷链车接走，结算回冷鲜鸭胸肉。',
  },
  {
    id: 'pigeon',
    name: '塘畔白鸽',
    aliases: ['鸽子', '白鸽'],
    group: 'chicken',
    price: 38,
    feedCost: 3,
    cycleHours: 24,
    cycleProductId: 'pigeon_egg',
    cycleProductName: '鲜鸽蛋',
    cycleProductKind: 'egg_dairy',
    cycleYield: 2,
    matureHours: 144,
    harvestProductId: 'pigeon_meat',
    harvestProductName: '冷鲜老鸽食材',
    harvestProductKind: 'meat',
    harvestYield: 2,
    harvestStyle: 'coop_exchange',
    note: '每天拾 2 枚鲜鸽蛋；满 6 天可由合作社换回滋补炖盅冷鲜食材。',
  },
  {
    id: 'white_goose',
    name: '肥白大鹅',
    aliases: ['大鹅', '白鹅', '鹅'],
    group: 'chicken',
    price: 50,
    feedCost: 4,
    cycleHours: 24,
    cycleProductId: 'goose_egg',
    cycleProductName: '大鹅蛋',
    cycleProductKind: 'egg_dairy',
    cycleYield: 1,
    matureHours: 168,
    harvestProductId: 'goose_down',
    harvestProductName: '蓬松落羽绒',
    harvestProductKind: 'craft_mat',
    harvestYield: 4,
    harvestStyle: 'eco_collect',
    note: '每天拾 1 枚大鹅蛋，满 7 天收集换季掉落绒羽后送往合作社生态水塘。',
  },
  {
    id: 'angora_rabbit',
    name: '长毛安哥拉兔',
    aliases: ['兔子', '长毛兔', '安哥拉兔'],
    group: 'chicken',
    price: 55,
    feedCost: 3,
    cycleHours: 24,
    cycleProductId: 'rabbit_fur',
    cycleProductName: '细软兔绒',
    cycleProductKind: 'craft_mat',
    cycleYield: 2,
    matureHours: 168,
    harvestProductId: 'rabbit_fur',
    harvestProductName: '精品兔绒',
    harvestProductKind: 'craft_mat',
    harvestYield: 4,
    harvestStyle: 'eco_collect',
    note: '纯治愈梳毛副产，零肉食压力，兔绒专供织造手作台编软围巾。',
  },
  {
    id: 'reed_beehive',
    name: '杉木蜂箱',
    aliases: ['蜂箱', '蜜蜂', '蜂蜜', '芦花木蜂箱'],
    group: 'chicken',
    price: 42,
    feedCost: 1,
    cycleHours: 24,
    cycleProductId: 'honey',
    cycleProductName: '百花蜜',
    cycleProductKind: 'herb',
    cycleYield: 2,
    matureHours: 192,
    harvestProductId: 'beeswax',
    harvestProductName: '天然蜂蜡',
    harvestProductKind: 'craft_mat',
    harvestYield: 4,
    harvestStyle: 'eco_collect',
    note: '每天摇取 2 罐百花蜜，满 8 天换框采收天然蜂蜡，供香薰与修书护封。',
  },
  {
    id: 'silkworm_frame',
    name: '桑蚕竹匾',
    aliases: ['桑蚕', '蚕宝宝', '蚕茧'],
    group: 'chicken',
    price: 30,
    feedCost: 2,
    cycleHours: 0,
    cycleYield: 0,
    matureHours: 120,
    harvestProductId: 'silk_cocoon',
    harvestProductName: '羽化空蚕茧',
    harvestProductKind: 'craft_mat',
    harvestYield: 4,
    harvestStyle: 'eco_collect',
    note: '5 天采收羽化后的洁白空茧丝绵，零伤害，供织造书签与线装手账。',
  },
  {
    id: 'dairy_goat',
    name: '温顺奶山羊',
    aliases: ['山羊', '奶山羊', '羊'],
    group: 'cow',
    price: 90,
    feedCost: 4,
    cycleHours: 24,
    cycleProductId: 'goat_milk',
    cycleProductName: '鲜羊奶',
    cycleProductKind: 'egg_dairy',
    cycleYield: 2,
    matureHours: 168,
    harvestProductId: 'mutton',
    harvestProductName: '冷鲜精选羊肉',
    harvestProductKind: 'meat',
    harvestYield: 4,
    harvestStyle: 'coop_exchange',
    note: '需签约城郊农牧场；每天挤 2 瓶鲜羊奶，满 7 天可交合作社换冷鲜羊肉。',
  },
  {
    id: 'wool_sheep',
    name: '软毛绵羊',
    aliases: ['绵羊', '小绵羊', '羊毛'],
    group: 'cow',
    price: 95,
    feedCost: 4,
    cycleHours: 24,
    cycleProductId: 'wool',
    cycleProductName: '软绵羊毛',
    cycleProductKind: 'craft_mat',
    cycleYield: 2,
    matureHours: 192,
    harvestProductId: 'wool',
    harvestProductName: '精品秋剪羊毛',
    harvestProductKind: 'craft_mat',
    harvestYield: 5,
    harvestStyle: 'eco_collect',
    note: '纯剪毛治愈畜棚，定期剃毛换清爽，羊毛专供织造手作台。',
  },
  {
    id: 'black_pig',
    name: '芦花小黑猪',
    aliases: ['黑猪', '小黑猪', '猪'],
    group: 'cow',
    price: 85,
    feedCost: 5,
    cycleHours: 0,
    cycleYield: 0,
    matureHours: 168,
    harvestProductId: 'pork',
    harvestProductName: '冷鲜五花排骨',
    harvestProductKind: 'meat',
    harvestYield: 5,
    harvestStyle: 'coop_exchange',
    note: '无需每天收副产的省心畜棚；满 7 天由城里合作社车队接走，换回冷鲜五花排骨。',
  },
];

export interface RanchPen {
  id: string;
  animalId: string;
  name: string;
  group: AnimalGroup;
  startedAt: string;
  matureAt: string;
  lastCollectedAt: string;
  fedAt: string;
  fedDay: string;
  feedCount: number;
  /** 本产蛋/奶周期内是否已喂过（收完蛋奶后归 false，防一次喂食永久白嫖）。 */
  fedCycleBonus?: boolean;
  /** 特种饲料生效记录（48h 有效期）。 */
  feed?: { id: string; appliedAtMs: number; expiresAtMs: number };
  /** 本育成期曾喂过含 qualityBonus 精料的峰值加成（换栏/新建栏清零）。 */
  fedQualityBonus?: number;
  /** 疏于照料引发的温柔生病（绝不致死，仅减产 35%，诊治费用 ≤ ¥60）。 */
  sick?: { kind: 'droopy' | 'mild_cold'; label: string; sinceAt: string; clinicFee: number } | null;
  /** 治愈后的 7 天生病免疫冷却截止时刻。 */
  immuneUntil?: string;
  /** 标记保留防出栏/起塘（照常喂食、产蛋奶）；缺省 false。 */
  keep?: boolean;
  source: 'home' | 'public_slot' | 'leased';
}

export interface RanchState {
  leased: boolean;
  leasedSince: string;
  leasedMonthly: number;
  pens: RanchPen[];
}

export interface RanchPenView extends RanchPen {
  progress: number;
  progressPct: number;
  hoursLeft: number;
  daysLeft: number;
  remainingText: string;
  remainingShort: string;
  mature: boolean;
  fedToday: boolean;
  collectableCycles: number;
  collectableQty: number;
  nextCycleHours: number;
  nextCycleRemainingText: string;
  nextCycleRemainingShort: string;
  nextCycleAt: string;
  collectProductName: string;
  harvestYield: number;
  harvestProductName: string;
  feedCost: number;
}

export interface RanchHostState {
  home: { tier: FarmHomeTier };
  money: MoneyState;
  vitals: { energy: number };
  fitness: number;
  knowledgeSystem?: KnowledgeSystemState;
  ranch: RanchState;
  dlcEstate?: DlcEstateState;
  coreProficiency?: CoreProficiency;
  pantry: PantryItem[];
  recentHarvests?: RecentHarvestRecord[];
  tellable: { id: string; text: string; at: string; said: boolean }[];
  moodlets: { id: string; source: string; text: string; kind: 'good' | 'bad'; expiresAt: string }[];
  updatedAt: string;
}

export function freshRanch(): RanchState {
  return { leased: false, leasedSince: '', leasedMonthly: RANCH_MONTHLY_RENT, pens: [] };
}

export function findAnimal(q: string): AnimalDef | null {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return null;
  const exact = ANIMALS.find((a) =>
    a.id.toLowerCase() === s
    || a.name.toLowerCase() === s
    || a.aliases.some((al) => al.toLowerCase() === s),
  );
  if (exact) return exact;
  return ANIMALS.find((a) =>
    a.name.toLowerCase().includes(s)
    || a.aliases.some((al) => s.includes(al.toLowerCase())),
  ) ?? null;
}

export function homeRanchSlots(tier: FarmHomeTier): Record<AnimalGroup, number> {
  const base = HOME_RANCH_SLOTS[tier] ?? HOME_RANCH_SLOTS['urban-village'];
  return { ...base };
}

export function totalRanchSlots(state: { home: { tier: FarmHomeTier }; ranch: RanchState; dlcEstate?: DlcEstateState }): Record<AnimalGroup, number> {
  const base = homeRanchSlots(state.home.tier);
  const slots: Record<AnimalGroup, number> = state.ranch.leased
    ? {
        chicken: base.chicken + RANCH_LEASE_SLOTS.chicken,
        cow: base.cow + RANCH_LEASE_SLOTS.cow,
        fish: base.fish + RANCH_LEASE_SLOTS.fish,
      }
    : { ...base };
  if (!isDlcEstateFrozen(state)) {
    if (state.dlcEstate?.farmLeases.some((l) => l.id === 'ranch_public_slot' && l.status === 'active')) {
      slots.cow += 1;
    }
    if (state.home.tier === 'villa') {
      slots.cow += 1;
    }
  }
  return slots;
}

export function normRanch(raw: unknown): RanchState {
  const base = freshRanch();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const o = raw as Partial<RanchState>;
  const validGroups = new Set<AnimalGroup>(['chicken', 'cow', 'fish']);
  const pens = Array.isArray(o.pens)
    ? o.pens
      .filter((p): p is RanchPen => Boolean(p && typeof p === 'object' && typeof p.id === 'string' && typeof p.animalId === 'string'))
      .map((p) => {
        const def = findAnimal(p.animalId);
        const grp = validGroups.has(p.group) ? p.group : (def?.group ?? 'chicken');
        const rawFeedId = p.feed && typeof p.feed === 'object' && typeof p.feed.id === 'string' ? p.feed.id : '';
        const rawFeedDef = rawFeedId ? findSpecialFeed(rawFeedId) : null;
        const hasExplicitBonus = typeof p.fedQualityBonus === 'number' && Number.isFinite(p.fedQualityBonus);
        // 旧档迁移：曾喂过含 qualityBonus 的精料（即使已过 48h、旧档无 fedQualityBonus）自动恢复该栏峰值。
        const restoredBonus = hasExplicitBonus
          ? Math.max(0, p.fedQualityBonus as number)
          : (rawFeedDef && rawFeedDef.qualityBonus > 0 ? rawFeedDef.qualityBonus : undefined);
        return {
          id: p.id,
          animalId: p.animalId,
          name: String(p.name ?? def?.name ?? p.animalId),
          group: grp,
          startedAt: typeof p.startedAt === 'string' ? p.startedAt : '',
          matureAt: typeof p.matureAt === 'string' ? p.matureAt : '',
          lastCollectedAt: typeof p.lastCollectedAt === 'string' ? p.lastCollectedAt : (typeof p.startedAt === 'string' ? p.startedAt : ''),
          fedAt: typeof p.fedAt === 'string' ? p.fedAt : '',
          fedDay: typeof p.fedDay === 'string' ? p.fedDay : '',
          feedCount: Math.max(0, Math.round(Number(p.feedCount) || 0)),
          ...(typeof p.fedCycleBonus === 'boolean' ? { fedCycleBonus: p.fedCycleBonus } : {}),
          ...(p.feed && typeof p.feed === 'object' && typeof p.feed.id === 'string' && Number.isFinite(Number(p.feed.expiresAtMs))
            ? { feed: { id: p.feed.id, appliedAtMs: Number(p.feed.appliedAtMs) || 0, expiresAtMs: Number(p.feed.expiresAtMs) } }
            : {}),
          ...(restoredBonus !== undefined ? { fedQualityBonus: restoredBonus } : {}),
          ...(p.sick && typeof p.sick === 'object' && typeof p.sick.label === 'string'
            ? {
                sick: {
                  kind: p.sick.kind === 'mild_cold' ? 'mild_cold' : 'droopy',
                  label: p.sick.label,
                  sinceAt: typeof p.sick.sinceAt === 'string' ? p.sick.sinceAt : '',
                  clinicFee: Math.min(60, Math.max(10, Math.round(Number(p.sick.clinicFee) || 35))),
                },
              }
            : {}),
          ...(typeof p.immuneUntil === 'string' && Number.isFinite(Date.parse(p.immuneUntil)) ? { immuneUntil: p.immuneUntil } : {}),
          ...(p.keep === true ? { keep: true } : {}),
          source: p.source === 'leased' ? 'leased' : p.source === 'public_slot' ? 'public_slot' : 'home',
        };
      })
    : [];
  return {
    leased: Boolean(o.leased),
    leasedSince: typeof o.leasedSince === 'string' ? o.leasedSince : '',
    leasedMonthly: Number.isFinite(Number(o.leasedMonthly)) && Number(o.leasedMonthly) > 0
      ? Math.round(Number(o.leasedMonthly))
      : RANCH_MONTHLY_RENT,
    pens,
  };
}

function fmtLocalDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function pushMemory(state: { tellable: { id: string; text: string; at: string; said: boolean }[] }, text: string, now: Date): void {
  const t = text.trim();
  if (!t) return;
  state.tellable.push({
    id: `t-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    text: t,
    at: now.toISOString(),
    said: false,
  });
  if (state.tellable.length > 20) state.tellable = state.tellable.slice(-20);
}

/** 周期蛋奶单份成本（摊入本周期饲料费与幼苗日折旧）。 */
export function calcCycleProductUnitCost(def: AnimalDef, pen: RanchPen, qty: number): number {
  const matureDays = Math.max(1, Math.round(def.matureHours / 24));
  const depPerDay = def.price / matureDays;
  const feedPart = isPenFedThisCycle(pen) ? def.feedCost : 0;
  return Math.max(1, Math.round((feedPart + depPerDay) / Math.max(1, qty)));
}

/** 育成出栏/起塘肉鱼单份成本（幼苗本金 + 累计实喂饲料全额摊入）。 */
export function calcHarvestProductUnitCost(def: AnimalDef, pen: RanchPen, qty: number): number {
  const totalFeedCost = Math.max(0, pen.feedCount) * def.feedCost;
  return Math.max(2, Math.round((def.price + totalFeedCost) / Math.max(1, qty)));
}

function isPenFedThisCycle(pen: RanchPen): boolean {
  if (typeof pen.fedCycleBonus === 'boolean') return pen.fedCycleBonus;
  const lastMs = Date.parse(pen.lastCollectedAt || pen.startedAt);
  const fedMs = pen.fedAt ? Date.parse(pen.fedAt) : NaN;
  return Number.isFinite(fedMs) && Number.isFinite(lastMs) && fedMs > lastMs;
}

export function ranchPenView(pen: RanchPen, now: Date): RanchPenView {
  const def = findAnimal(pen.animalId) ?? ANIMALS[0];
  const startMs = Date.parse(pen.startedAt);
  const endMs = Date.parse(pen.matureAt);
  const nowMs = now.getTime();
  const totalMs = Math.max(3_600_000, endMs - startMs);
  const elapsedMs = Math.max(0, nowMs - startMs);
  const progress = Math.max(0, Math.min(1, Number.isFinite(startMs) && Number.isFinite(endMs) ? elapsedMs / totalMs : 0));
  const remMs = Number.isFinite(endMs) ? Math.max(0, endMs - nowMs) : 0;
  const mature = Number.isFinite(endMs) && nowMs >= endMs;
  const rem = formatEstateRemaining(remMs);
  const progressPct = formatEstateProgressPct(progress, mature);
  const today = fmtLocalDay(now);
  const fedToday = pen.fedDay === today;

  let collectableCycles = 0;
  let collectableQty = 0;
  let nextCycleHours = 0;
  let nextCycleRemainingText = '';
  let nextCycleRemainingShort = '';
  let nextCycleAt = '';
  if (def.cycleHours > 0) {
    const lastMs = Date.parse(pen.lastCollectedAt || pen.startedAt);
    if (Number.isFinite(lastMs)) {
      const activeFeed = pen.feed && pen.feed.expiresAtMs > nowMs ? findSpecialFeed(pen.feed.id) : null;
      const speedFactor = activeFeed?.speedBoost ? (1 + activeFeed.speedBoost) : 1;
      const cycleMs = Math.round((def.cycleHours * 3_600_000) / speedFactor);
      collectableCycles = Math.min(3, Math.max(0, Math.floor((nowMs - lastMs) / cycleMs)));
      if (collectableCycles > 0) {
        const bonus = (isPenFedThisCycle(pen) ? 1 : 0) + (activeFeed?.extraByproduct ?? 0);
        const rawCollect = collectableCycles * def.cycleYield + bonus;
        collectableQty = pen.sick ? Math.max(1, Math.round(rawCollect * 0.65)) : rawCollect;
      } else {
        const remCycleMs = Math.max(0, (lastMs + cycleMs) - nowMs);
        nextCycleHours = Math.max(0.1, Math.round((remCycleMs / 3_600_000) * 10) / 10);
        const cycleRem = formatEstateRemaining(remCycleMs);
        nextCycleRemainingText = cycleRem.remainingText;
        nextCycleRemainingShort = cycleRem.remainingShort;
        nextCycleAt = new Date(lastMs + cycleMs).toISOString();
      }
    }
  }

  const rawHarvest = def.harvestYield + (pen.feedCount >= 2 ? 1 : 0);
  const harvestYield = pen.sick ? Math.max(1, Math.round(rawHarvest * 0.65)) : rawHarvest;
  return {
    ...pen,
    progress,
    progressPct,
    hoursLeft: rem.hoursLeft,
    daysLeft: rem.daysLeft,
    remainingText: rem.remainingText,
    remainingShort: rem.remainingShort,
    mature,
    fedToday,
    collectableCycles,
    collectableQty,
    nextCycleHours,
    nextCycleRemainingText,
    nextCycleRemainingShort,
    nextCycleAt,
    collectProductName: def.cycleProductName ?? '',
    harvestYield,
    harvestProductName: def.harvestProductName,
    feedCost: def.feedCost,
  };
}

/** 已满期、且无周期副产（育珠蚌/蛋鸡/奶牛等）的鱼塘才可自动起塘；持续产副产者满期后仍属「续产中」。 */
export function isAutoHarvestFishPen(pen: RanchPen, now: Date): boolean {
  return !pen.keep
    && pen.group === 'fish'
    && (findAnimal(pen.animalId)?.cycleHours ?? 0) === 0
    && Date.parse(pen.matureAt) <= now.getTime();
}

/** 标记/取消保留：零耗能、零耗时、零扣费，仅翻转 pen.keep 并写一条轻记忆。 */
export function applyToggleKeepPen(
  state: RanchHostState,
  penId: string,
  keep: boolean | undefined,
  now: Date,
): { ok: boolean; reason?: string; keep: boolean; text: string } {
  const pen = state.ranch.pens.find((p) => p.id === penId);
  if (!pen) return { ok: false, keep: false, reason: `没找到 id 为「${penId}」的栏位。`, text: '' };
  const next = typeof keep === 'boolean' ? keep : !pen.keep;
  if (next) pen.keep = true;
  else delete pen.keep;
  state.updatedAt = now.toISOString();
  pushMemory(state, `${next ? '标记保留' : '取消保留'}了「${pen.name}」：${next ? '不会被出栏/起塘，照常喂食与收蛋奶' : '恢复出栏/起塘'}。`, now);
  return { ok: true, keep: next, text: `「${pen.name}」已${next ? '标记保留（防出栏/起塘，照常喂食与产蛋奶）' : '取消保留（恢复出栏/起塘）'}。` };
}

export function applyRentRanch(
  state: RanchHostState,
  now: Date,
  opts: { byUser?: boolean } = {},
): { ok: boolean; reason?: string; paid: number; cash: number } {
  if (state.ranch.leased) {
    return { ok: false, reason: '已经签约了城郊农牧场（+3禽/+3畜/+3鱼，月租 240 元）。', paid: 0, cash: state.money.cash };
  }
  reconcileExternalCashMutation(state.money);
  const deb = debitWallet(state, { amount: RANCH_SIGNUP_FEE, scope: 'own_only' });
  if (!deb.ok) {
    return {
      ok: false,
      reason: `签约城郊农牧场需要 ${RANCH_SIGNUP_FEE} 元起租费（仅限自有资金，之后月租 ${RANCH_MONTHLY_RENT} 元），当前自有资金只有 ${Math.round(state.money.ownCash ?? state.money.cash)} 元。`,
      paid: 0,
      cash: state.money.cash,
    };
  }
  state.ranch.leased = true;
  state.ranch.leasedSince = now.toISOString();
  state.ranch.leasedMonthly = RANCH_MONTHLY_RENT;
  (state as { ranchRentLastDay?: string }).ranchRentLastDay = farmLocalDateKey(now);
  pushMemory(
    state,
    `${opts.byUser ? '你在面板上签下了' : '签下了'}城郊农牧场（鸡舍+2、牛棚+2、鱼塘+2，签约费 ${RANCH_SIGNUP_FEE} 元，月租 ${RANCH_MONTHLY_RENT} 元）。`,
    now,
  );
  state.updatedAt = now.toISOString();
  return { ok: true, paid: RANCH_SIGNUP_FEE, cash: state.money.cash };
}

export function applyUnrentRanch(
  state: RanchHostState,
  force: boolean,
  now: Date,
  opts: { byUser?: boolean } = {},
): { ok: boolean; reason?: string } {
  if (!state.ranch.leased) {
    return { ok: false, reason: '现在没有租着城郊农牧场。' };
  }
  const leasedPens = state.ranch.pens.filter((p) => p.source === 'leased');
  if (leasedPens.length > 0 && !(force && opts.byUser)) {
    const names = leasedPens.map((p) => p.name).join('、');
    return {
      ok: false,
      reason: opts.byUser
        ? `城郊农牧场里还有 ${names} 在养着，先收获出栏，或再次点击「确认退租」放弃场内在养止损。`
        : `城郊农牧场里还有 ${names} 在养着，必须先收获或出栏清空才能退租（若确实要放弃在养动物止损，请由用户在面板上二次确认退租）。`,
    };
  }
  state.ranch.pens = state.ranch.pens.filter((p) => p.source !== 'leased');
  state.ranch.leased = false;
  state.ranch.leasedSince = '';
  pushMemory(state, `${opts.byUser ? '你在面板上' : ''}退掉了城郊农牧场租约。`, now);
  state.updatedAt = now.toISOString();
  return { ok: true };
}

export function applyBuyAnimal(
  state: RanchHostState,
  animalQuery: string,
  now: Date,
  opts: { byUser?: boolean } = {},
): { ok: boolean; reason?: string; pen?: RanchPen; paid: number; cash: number } {
  const def = findAnimal(animalQuery);
  if (!def) {
    const names = ANIMALS.map((a) => `${a.name}(${a.price}元)`).join('、');
    return { ok: false, reason: `没认出「${animalQuery || '空白'}」，可养：${names}。`, paid: 0, cash: state.money.cash };
  }
  const homeCap = homeRanchSlots(state.home.tier)[def.group];
  const maxCap = totalRanchSlots(state)[def.group];
  const usedInGroup = state.ranch.pens.filter((p) => p.group === def.group);
  if (maxCap <= 0) {
    const hint = def.group === 'cow'
      ? `养奶牛需要签约城郊农牧场（签约费 ${RANCH_SIGNUP_FEE} 元 + 月租 ${RANCH_MONTHLY_RENT} 元，自带 2 个牛棚）。`
      : `当前住处没有${ANIMAL_GROUP_LABEL[def.group]}位（老小区起有鸡舍，新小区起有鱼池），可以先搬家或花 ${RANCH_SIGNUP_FEE} 元签约城郊农牧场。`;
    return { ok: false, reason: hint, paid: 0, cash: state.money.cash };
  }
  if (usedInGroup.length >= maxCap) {
    return {
      ok: false,
      reason: state.ranch.leased
        ? `${ANIMAL_GROUP_LABEL[def.group]}的 ${maxCap} 个栏位都已经满了，等育成收获后再放养新的。`
        : `住处自带的 ${maxCap} 个${ANIMAL_GROUP_LABEL[def.group]}栏位已满——搬到更高档住处或签约城郊农牧场可扩展更多栏位。`,
      paid: 0,
      cash: state.money.cash,
    };
  }
  reconcileExternalCashMutation(state.money);
  const deb = debitWallet(state, { amount: def.price, scope: 'own_only' });
  if (!deb.ok) {
    return {
      ok: false,
      reason: `放养「${def.name}」要 ${def.price} 元（仅限自有资金），当前自有资金只有 ${Math.round(state.money.ownCash ?? state.money.cash)} 元。`,
      paid: 0,
      cash: state.money.cash,
    };
  }

  const homeUsed = usedInGroup.filter((p) => p.source === 'home').length;
  const publicUsed = usedInGroup.filter((p) => p.source === 'public_slot').length;
  const villaCowBonus = (!isDlcEstateFrozen(state) && state.home.tier === 'villa' && def.group === 'cow') ? 1 : 0;
  const effectiveHomeCap = homeCap + villaCowBonus;
  const hasPublicSlot = !isDlcEstateFrozen(state)
    && def.group === 'cow'
    && Boolean(state.dlcEstate?.farmLeases.some((l) => l.id === 'ranch_public_slot' && l.status === 'active'));
  const source: 'home' | 'public_slot' | 'leased' = homeUsed < effectiveHomeCap
    ? 'home'
    : (hasPublicSlot && publicUsed < 1 ? 'public_slot' : 'leased');
  const pen: RanchPen = {
    id: `pen-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    animalId: def.id,
    name: def.name,
    group: def.group,
    startedAt: now.toISOString(),
    matureAt: new Date(now.getTime() + def.matureHours * 3_600_000).toISOString(),
    lastCollectedAt: now.toISOString(),
    fedAt: '',
    fedDay: '',
    feedCount: 0,
    source,
  };
  state.ranch.pens.push(pen);
  if (!opts.byUser) {
    addCoreProficiency(state, 'ranch', 1, 0.25);
    if (state.knowledgeSystem) refreshKnowledgeDomainActivity(state.knowledgeSystem, 'agri', now.getTime());
  }
  const days = Math.round(def.matureHours / 24);
  const placeTxt = source === 'public_slot' ? '公共牧场1号位' : source === 'leased' ? '城郊农牧场' : `家里${ANIMAL_GROUP_LABEL[def.group]}`;
  pushMemory(
    state,
    `${opts.byUser ? '你在面板上帮我' : ''}在${placeTxt}放养了「${def.name}」（花 ${def.price} 元${def.cycleProductName ? `，每天可收${def.cycleProductName}` : ''}，约 ${days} 天育成）。`,
    now,
  );
  state.updatedAt = now.toISOString();
  return { ok: true, pen, paid: def.price, cash: state.money.cash };
}

export function applyFeedAnimal(
  state: RanchHostState,
  penId: string,
  now: Date,
  opts: { byUser?: boolean } = {},
): { ok: boolean; reason?: string; fed: number; names?: string[]; remaining?: number; paid: number; cash: number; energy: number } {
  if (!state.ranch.pens.length) {
    return { ok: false, reason: '牧场和鱼塘里还空着，先添几只小鸡、奶牛或鱼苗吧。', fed: 0, paid: 0, cash: state.money.cash, energy: state.vitals.energy };
  }
  const today = fmtLocalDay(now);
  const pickOne = penId ? state.ranch.pens.find((p) => p.id === penId) : null;
  if (penId && !pickOne) {
    return { ok: false, reason: `没找到 id 为「${penId}」的栏位。`, fed: 0, paid: 0, cash: state.money.cash, energy: state.vitals.energy };
  }
  const targets = pickOne ? [pickOne] : state.ranch.pens.filter((p) => p.fedDay !== today);
  if (!targets.length) {
    return { ok: false, reason: '在养的鸡牛鱼今天都已经喂过饲料啦，明天再来照料。', fed: 0, paid: 0, cash: state.money.cash, energy: state.vitals.energy };
  }
  if (pickOne && pickOne.fedDay === today) {
    return { ok: false, reason: `「${pickOne.name}」今天已经喂过食了，每天一次就够。`, fed: 0, paid: 0, cash: state.money.cash, energy: state.vitals.energy };
  }

  reconcileExternalCashMutation(state.money);
  const doneNames: string[] = [];
  let totalPaid = 0;
  let stopReason = '';
  for (const target of targets) {
    const def = findAnimal(target.animalId) ?? ANIMALS[0];
    const baitIdx = (def.group === 'fish' || def.group === 'chicken')
      ? state.pantry.findIndex((p) => p.itemId === 'fish_bait' && p.qty >= 1)
      : -1;
    const useBait = baitIdx >= 0;
    if (!useBait && (state.money.ownCash ?? state.money.cash) < def.feedCost) {
      stopReason = `给「${target.name}」买饲料要 ${def.feedCost} 元（仅限自有资金），当前自有资金不够了。`;
      break;
    }
    if (!opts.byUser && state.vitals.energy < 5) {
      stopReason = `精力只剩 ${Math.round(state.vitals.energy)} 点了，歇一歇再去喂食吧。`;
      break;
    }
    if (useBait) {
      const bait = state.pantry[baitIdx]!;
      bait.qty -= 1;
      if (bait.qty <= 0) state.pantry.splice(baitIdx, 1);
    } else {
      debitWallet(state, { amount: def.feedCost, scope: 'own_only' });
      totalPaid += def.feedCost;
    }
    if (!opts.byUser) state.vitals.energy = Math.max(0, state.vitals.energy - 3);
    target.feedCount += 1;
    target.fedAt = now.toISOString();
    target.fedDay = today;
    target.fedCycleBonus = true;
    doneNames.push(target.name);
  }

  if (doneNames.length === 0) {
    return { ok: false, reason: stopReason || '没喂上饲料。', fed: 0, paid: 0, cash: state.money.cash, energy: state.vitals.energy };
  }
  if (!opts.byUser) {
    addCoreProficiency(state, 'ranch', doneNames.length, doneNames.length * 0.15);
    if (state.knowledgeSystem) refreshKnowledgeDomainActivity(state.knowledgeSystem, 'agri', now.getTime());
  }

  if (doneNames.length === 1) {
    const first = targets[0]!;
    pushMemory(state, `${opts.byUser ? '你在面板上顺手帮我喂了' : '提着饲料喂了'}「${first.name}」（饲料 ${totalPaid} 元，已照料 ${first.feedCount} 次）。`, now);
  } else {
    pushMemory(state, `${opts.byUser ? '你在面板上顺手帮我喂了' : '提着饲料喂了'} ${doneNames.length} 栏（${doneNames.join('、')}，共花饲料 ${totalPaid} 元）。`, now);
  }
  state.updatedAt = now.toISOString();
  const remaining = targets.length - doneNames.length;
  return {
    ok: true,
    fed: doneNames.length,
    names: doneNames,
    ...(remaining > 0 ? { remaining, reason: stopReason } : {}),
    paid: totalPaid,
    cash: state.money.cash,
    energy: state.vitals.energy,
  };
}

export function applySpecialFeedPen(
  state: RanchHostState,
  penId: string,
  feedQuery: string,
  now: Date,
  opts: { byUser?: boolean } = {},
): { ok: boolean; reason?: string; pen?: RanchPen; feed?: SpecialFeedDef; paid: number; usedPantry: boolean; cash: number } {
  const feed = findSpecialFeed(feedQuery);
  if (!feed) {
    const names = FEED_CATALOG.map((f) => `${f.name}(${f.id}, ${f.price}元)`).join('、');
    return { ok: false, reason: `没认出特种饲料「${feedQuery}」，可选：${names}。`, paid: 0, usedPantry: false, cash: state.money.cash };
  }
  const nowMs = now.getTime();
  const target = penId
    ? state.ranch.pens.find((p) => p.id === penId)
    : state.ranch.pens.find((p) => feed.groups.includes(p.group) && (!p.feed || p.feed.expiresAtMs <= nowMs));
  if (!target) {
    return {
      ok: false,
      reason: penId ? `没找到 id 为「${penId}」的养殖栏位。` : `没有适合投喂「${feed.name}」的栏位（适用：${feed.groups.map((g) => ANIMAL_GROUP_LABEL[g]).join('/')}）。`,
      paid: 0,
      usedPantry: false,
      cash: state.money.cash,
    };
  }
  if (!feed.groups.includes(target.group)) {
    return {
      ok: false,
      reason: `「${feed.name}」只适用于${feed.groups.map((g) => ANIMAL_GROUP_LABEL[g]).join('/')}，不能喂给${ANIMAL_GROUP_LABEL[target.group]}「${target.name}」。`,
      paid: 0,
      usedPantry: false,
      cash: state.money.cash,
    };
  }

  reconcileExternalCashMutation(state.money);
  const hasStock = pantryCountByIds(state.pantry, [feed.id]) > 0;
  let paid = 0;
  let usedPantry = false;
  if (hasStock) {
    const used = consumePantryByIngredient(state.pantry, [feed.id], 1);
    usedPantry = used.consumed > 0;
  }
  if (!usedPantry) {
    const deb = debitWallet(state, { amount: feed.price, scope: 'own_only' });
    if (!deb.ok) {
      return {
        ok: false,
        reason: `购买「${feed.name}」需要 ${feed.price} 元自有资金，当前自有资金不足。`,
        paid: 0,
        usedPantry: false,
        cash: state.money.cash,
      };
    }
    paid = feed.price;
  }

  const matureMs = Date.parse(target.matureAt);
  if (feed.speedBoost > 0 && Number.isFinite(matureMs) && matureMs > nowMs) {
    const remMs = Math.max(60_000, matureMs - nowMs);
    target.matureAt = new Date(nowMs + Math.round(remMs * (1 - feed.speedBoost))).toISOString();
  }
  target.feed = {
    id: feed.id,
    appliedAtMs: nowMs,
    expiresAtMs: nowMs + feed.durationHours * 3_600_000,
  };
  target.fedCycleBonus = true;
  if (feed.qualityBonus > 0) {
    target.fedQualityBonus = Math.max(target.fedQualityBonus ?? 0, feed.qualityBonus);
  }
  if (!opts.byUser) {
    addCoreProficiency(state, 'ranch', 1.5, 0.2);
    if (state.knowledgeSystem) refreshKnowledgeDomainActivity(state.knowledgeSystem, 'agri', nowMs);
  }
  pushMemory(
    state,
    `${opts.byUser ? '你在面板上给' : '给'}「${target.name}」投喂了「${feed.name}」（${usedPantry ? '消耗库存' : `自有资金 ${paid} 元`}，${feed.note}）。`,
    now,
  );
  state.updatedAt = now.toISOString();
  return { ok: true, pen: target, feed, paid, usedPantry, cash: state.money.cash };
}

export function applyCollectRanch(
  state: RanchHostState,
  penId: string,
  now: Date,
  opts: { byUser?: boolean; yieldBonus?: number } = {},
): { ok: boolean; reason?: string; collected: { name: string; qty: number; quality: OutputQualityId; qualityLabel: string }[]; totalQty: number } {
  if (!state.ranch.pens.length) {
    return { ok: false, reason: '还没有在养的动物，先去放养土鸡或奶牛吧。', collected: [], totalQty: 0 };
  }
  const pickOne = penId ? state.ranch.pens.find((p) => p.id === penId) : null;
  if (penId && !pickOne) {
    return { ok: false, reason: `没找到 id 为「${penId}」的栏位。`, collected: [], totalQty: 0 };
  }
  const candidates = (pickOne ? [pickOne] : state.ranch.pens)
    .map((p) => ({ pen: p, view: ranchPenView(p, now) }))
    .filter(({ view }) => view.collectableQty > 0);

  if (!candidates.length) {
    if (pickOne) {
      const def = findAnimal(pickOne.animalId);
      if (!def?.cycleHours) {
        return { ok: false, reason: `「${pickOne.name}」是育成后整批起塘的，不产日常蛋奶。`, collected: [], totalQty: 0 };
      }
      const view = ranchPenView(pickOne, now);
      if (!view.mature) {
        return {
          ok: false,
          reason: `「${pickOne.name}」还在育成期，${view.remainingText || '还需要一段时间'}，育成后才有${def.cycleProductName}。`,
          collected: [],
          totalQty: 0,
        };
      }
      return {
        ok: false,
        reason: `「${pickOne.name}」这批${def.cycleProductName}还没到采收时间，${view.nextCycleRemainingText || '还要再等等'}。`,
        collected: [],
        totalQty: 0,
      };
    }
    const cycleViews = state.ranch.pens
      .map((p) => ({ pen: p, view: ranchPenView(p, now), def: findAnimal(p.animalId) }))
      .filter(({ def }) => (def?.cycleHours ?? 0) > 0);
    const due = cycleViews
      .filter(({ view }) => view.mature && view.nextCycleRemainingText)
      .sort((a, b) => Date.parse(a.view.nextCycleAt) - Date.parse(b.view.nextCycleAt))[0];
    if (due) {
      return {
        ok: false,
        reason: `眼下还没有积攒出可收的蛋奶：「${due.pen.name}」这批${due.def?.cycleProductName ?? '产出'}${due.view.nextCycleRemainingText}。`,
        collected: [],
        totalQty: 0,
      };
    }
    const growing = cycleViews
      .filter(({ view }) => !view.mature)
      .sort((a, b) => {
        const am = Date.parse(a.pen.matureAt);
        const bm = Date.parse(b.pen.matureAt);
        return (Number.isFinite(am) ? am : Infinity) - (Number.isFinite(bm) ? bm : Infinity);
      })[0];
    if (growing) {
      return {
        ok: false,
        reason: `眼下还没有可收的蛋奶：「${growing.pen.name}」还在育成期，${growing.view.remainingText || '还需要一段时间'}。`,
        collected: [],
        totalQty: 0,
      };
    }
    return { ok: false, reason: '眼下还没有积攒出可收的鲜鸡蛋或鲜牛奶，过一天再来看看。', collected: [], totalQty: 0 };
  }

  const collected: { name: string; qty: number; quality: OutputQualityId; qualityLabel: string }[] = [];
  let totalQty = 0;
  for (const { pen, view } of candidates) {
    const def = findAnimal(pen.animalId);
    if (!def || !def.cycleProductId || !def.cycleProductName) continue;
    const qty = applyYieldBonus(view.collectableQty, opts.yieldBonus);
    const unitCost = calcCycleProductUnitCost(def, pen, qty);
    const activeFeed = pen.feed && pen.feed.expiresAtMs > now.getTime() ? findSpecialFeed(pen.feed.id) : null;
    const rollQ = rollProduceQuality({
      kind: 'ranch',
      profExp: Number(state.coreProficiency?.ranchExp ?? 0),
      qualityBonus: activeFeed?.qualityBonus ?? 0,
    });
    addPantryItem(state.pantry, {
      itemId: def.cycleProductId,
      kind: def.cycleProductKind ?? 'egg_dairy',
      name: def.cycleProductName,
      qty,
      freshVeg: true,
      origin: 'ranch',
      unitCost,
      acquiredAt: now.toISOString(),
      quality: rollQ.quality,
      qualityLabel: rollQ.qualityLabel,
    });
    pushRecentHarvest(state, {
      at: now.toISOString(),
      source: 'ranch_collect',
      plotLabel: pen.name,
      itemId: def.cycleProductId,
      name: def.cycleProductName,
      qty,
      quality: rollQ.quality,
      qualityLabel: rollQ.qualityLabel,
      actor: opts.byUser ? 'user' : 'pet',
    });
    pen.lastCollectedAt = now.toISOString();
    pen.fedCycleBonus = false;
    collected.push({ name: def.cycleProductName, qty, quality: rollQ.quality, qualityLabel: rollQ.qualityLabel });
    totalQty += qty;
  }

  const sumStr = formatHarvestItemsWithQuality(collected);
  if (!opts.byUser) {
    addCoreProficiency(state, 'ranch', collected.length * 1.5, collected.length * 0.2);
    if (state.knowledgeSystem) addKnowledgeProgress(state.knowledgeSystem, 0.08, 'agri', now.getTime());
  }
  state.moodlets = state.moodlets.filter((m) => m.source !== 'ranch-collect');
  state.moodlets.push({
    id: `m-rc-${now.getTime().toString(36)}`,
    source: 'ranch-collect',
    text: `收了新鲜的 ${sumStr}，篮子里沉甸甸的`,
    kind: 'good',
    expiresAt: new Date(now.getTime() + 4 * 3_600_000).toISOString(),
  });
  pushMemory(state, `${opts.byUser ? '你在面板上收好了' : '在农牧场收了'} ${sumStr}，存进储物篮。`, now);
  state.updatedAt = now.toISOString();
  return { ok: true, collected, totalQty };
}

export function applyHarvestRanch(
  state: RanchHostState,
  penId: string,
  now: Date,
  opts: { byUser?: boolean; ranchYieldBonus?: number; fishYieldBonus?: number } = {},
): { ok: boolean; reason?: string; harvested: { name: string; qty: number; quality: OutputQualityId; qualityLabel: string }[]; totalQty: number; messages?: string[]; coldChain?: boolean } {
  if (!state.ranch.pens.length) {
    return { ok: false, reason: '养殖栏位眼下都空着呢。', harvested: [], totalQty: 0 };
  }
  const target = penId ? state.ranch.pens.find((p) => p.id === penId) : null;
  if (penId && !target) {
    return { ok: false, reason: `没找到 id 为「${penId}」的栏位。`, harvested: [], totalQty: 0 };
  }
  if (target?.keep) {
    return { ok: false, reason: `「${target.name}」已标记保留防出栏，请先取消保留再出栏/起塘。`, harvested: [], totalQty: 0 };
  }

  // 不传 penId 时，仅自动起塘已成熟且无周期采收的鱼塘（排除持续产珠的 pond_mussel 与禽舍/畜棚）
  const candidates = target ? [target] : state.ranch.pens.filter((p) => isAutoHarvestFishPen(p, now));

  if (!candidates.length) {
    const earliest = state.ranch.pens
      .map((p) => ranchPenView(p, now))
      .filter((v) => !v.mature)
      .sort((a, b) => {
        const am = Date.parse(a.matureAt);
        const bm = Date.parse(b.matureAt);
        return (Number.isFinite(am) ? am : Infinity) - (Number.isFinite(bm) ? bm : Infinity);
      })[0];
    return {
      ok: false,
      reason: earliest
        ? `暂时没有可直接自动起塘的鱼塘（禽舍、畜棚及育珠池需指定栏位操作）。最近一期「${earliest.name}」${earliest.remainingText || '还需要一段时间'}。`
        : '暂时没有可直接自动起塘的鱼塘（禽舍、畜棚及育珠池需指定栏位操作）。',
      harvested: [],
      totalQty: 0,
    };
  }

  if (target && Date.parse(target.matureAt) > now.getTime()) {
    const view = ranchPenView(target, now);
    return {
      ok: false,
      reason: `「${target.name}」还在生长中，${view.remainingText || '还需要一段时间'}。`,
      harvested: [],
      totalQty: 0,
    };
  }

  const harvested: { name: string; qty: number; quality: OutputQualityId; qualityLabel: string }[] = [];
  let coldChain = false;
  const messages: string[] = [];
  let totalQty = 0;
  const harvestedIds = new Set<string>();
  for (const pen of candidates) {
    const def = findAnimal(pen.animalId) ?? ANIMALS[0];
    const view = ranchPenView(pen, now);
    const yieldBonus = pen.group === 'fish' ? opts.fishYieldBonus : opts.ranchYieldBonus;
    const qty = applyYieldBonus(view.harvestYield, yieldBonus);
    const unitCost = calcHarvestProductUnitCost(def, pen, qty);
    const activeFeed = pen.feed && pen.feed.expiresAtMs > now.getTime() ? findSpecialFeed(pen.feed.id) : null;
    const peakBonus = Math.max(activeFeed?.qualityBonus ?? 0, pen.fedQualityBonus ?? 0);
    const rollQ = rollProduceQuality({
      kind: 'ranch',
      profExp: Number(state.coreProficiency?.ranchExp ?? 0),
      qualityBonus: peakBonus,
    });
    addPantryItem(state.pantry, {
      itemId: def.harvestProductId,
      kind: def.harvestProductKind,
      name: def.harvestProductName,
      qty,
      freshVeg: true,
      origin: 'ranch',
      unitCost,
      acquiredAt: now.toISOString(),
      quality: rollQ.quality,
      qualityLabel: rollQ.qualityLabel,
    });
    pushRecentHarvest(state, {
      at: now.toISOString(),
      source: pen.group === 'fish' ? 'pond' : 'ranch_harvest',
      plotLabel: def.name,
      itemId: def.harvestProductId,
      name: def.harvestProductName,
      qty,
      quality: rollQ.quality,
      qualityLabel: rollQ.qualityLabel,
      actor: opts.byUser ? 'user' : 'pet',
    });
    const style = def.harvestStyle ?? (pen.group === 'fish' ? 'pond_net' : 'coop_exchange');
    const itemDesc = `${def.harvestProductName}[${rollQ.qualityLabel}]×${qty}`;
    if (style === 'coop_exchange') coldChain = true;
    const styleMsg = style === 'coop_exchange'
      ? `满龄的「${def.name}」已由城里合作社的冷链车队稳妥接走，按约定结算回 ${itemDesc}，冷鲜食材已直接入储物篮。`
      : style === 'pond_net'
        ? `在鱼塘收网起塘，收获了新鲜的 ${itemDesc}，放进了储物篮。`
        : `完成本轮温和采收，收好了 ${itemDesc} 放进储物篮，小家伙也妥善安置好了。`;
    messages.push(styleMsg);
    harvested.push({ name: def.harvestProductName, qty, quality: rollQ.quality, qualityLabel: rollQ.qualityLabel });
    totalQty += qty;
    harvestedIds.add(pen.id);
  }
  state.ranch.pens = state.ranch.pens.filter((p) => !harvestedIds.has(p.id));
  if (!opts.byUser) {
    addCoreProficiency(state, 'ranch', harvested.length * 3, harvested.length * 0.5);
    if (state.knowledgeSystem) addKnowledgeProgress(state.knowledgeSystem, 0.08, 'agri', now.getTime());
  }
  if (!opts.byUser) state.fitness = Math.min(100, Math.max(5, (state.fitness ?? 25) + 0.3));

  const sumStr = formatHarvestItemsWithQuality(harvested);
  state.moodlets = state.moodlets.filter((m) => m.source !== 'ranch-harvest');
  state.moodlets.push({
    id: `m-rh-${now.getTime().toString(36)}`,
    source: 'ranch-harvest',
    text: `农牧场收获了 ${sumStr}，厨房备料顿时充裕起来`,
    kind: 'good',
    expiresAt: new Date(now.getTime() + 5 * 3_600_000).toISOString(),
  });
  pushMemory(state, messages.length === 1 ? messages[0]! : `${opts.byUser ? '你在面板上帮忙起塘/收获了' : '从农牧场收获了'} ${sumStr}，放进了储物篮。`, now);
  state.updatedAt = now.toISOString();
  return { ok: true, harvested, totalQty, messages, ...(coldChain ? {coldChain} : {}) };
}

/* ------------------------------------------------------------------ */
/* 农牧帮手（离线 / 旅行自动浇水、喂食、收蛋奶与全托管）                */
/* ------------------------------------------------------------------ */

export type HelperMode = 'off' | 'care' | 'full';

export const NEIGHBOR_ERRAND_TTL_HOURS = 6;

/** 旧 Hub 无键委托原号可信形态：仅用于保留原号待原服终态，不作为付款授信或自动猜账依据。 */
export function isLegacyHubErrandId(id: unknown): boolean {
  return /^err_[0-9a-z]{9}[0-9a-f]{16}$/.test(String(id ?? '').trim());
}

export const HELPER_PLANS: Record<Exclude<HelperMode, 'off'>, {
  mode: Exclude<HelperMode, 'off'>;
  label: string;
  dailyWage: number;
  note: string;
}> = {
  care: {
    mode: 'care',
    label: '日常照料工',
    dailyWage: 12,
    note: '每日自动给菜地浇水、给鸡牛鱼喂食（实扣饲料费），并把满 24h 的鲜鸡蛋和鲜牛奶收进储物篮（当日活已干完或空场不扣工钱）。',
  },
  full: {
    mode: 'full',
    label: '农牧全托管',
    dailyWage: 20,
    note: '含日常照料全部内容，外加自动收割成熟蔬菜与起塘成熟鱼塘入储物篮（绝不擅自出栏产蛋产奶的鸡牛；当日活已干完或空场不扣工钱）。',
  },
};

export interface PendingFarmErrand {
  stallId: string;
  day: string;
  mode: Exclude<HelperMode, 'off'>;
  wage: number;
  minutes: number;
  postedAt: string;
  expiresAt: string;
  /** keyed 委托原请求幂等键：撤单/到期核对原单时复用。 */
  requestKey?: string;
  /** 仅本地 Town/无 keyed 旧临时委托允许本地到期退预扣；Hub keyed 委托必须等服务器终态/原子取消。 */
  localAutoExpire?: boolean;
  /** 预扣/发单时冻结的原服与原发单人；换服/换人后保留原单待原身份核对。 */
  originHubUrl?: string;
  originPetId?: string;
  /** 原预占凭据：工钱与可预见饲料等总承诺在发单时原日预占，未消费部分在完成/取消时释放。 */
  reservationId?: string;
  originDateKey?: string;
  /** 发单时按原工作范围/栏位可预见并冻结的饲料上限（分）：跨日完成也不得超过它去喂新一天未约任务。 */
  feedReserveCents?: number;
}

/** 发单前可预见饲料总承诺（未喂栏位按今日饲料费计），用于签单日预占与 50 底线核算。 */
export function estimateNeighborErrandFeedCents(state: Pick<HelperHostState, 'ranch'>, now: Date): number {
  const dayKey = fmtLocalDay(now);
  let cents = 0;
  for (const pen of state.ranch.pens) {
    if (pen.fedDay === dayKey) continue;
    const def = findAnimal(pen.animalId) ?? ANIMALS[0];
    cents += Math.max(0, Math.round(Number(def.feedCost) || 0) * 100);
  }
  return cents;
}

/** 发单前持久化的原意图与预扣凭据：跨重启/丢回包保持同一 Idempotency-Key 与原始业务字段。 */
export interface PendingErrandRequest {
  key: string;
  day: string;
  mode: Exclude<HelperMode, 'off'>;
  townId: string;
  errandKind: string;
  title: string;
  rewardPrice: number;
  estMinutes: number;
  payload: Record<string, unknown>;
  createdAt: string;
  /** 已降级到旧发单路由（未确认回执，保留预扣不重复建单）。 */
  route?: 'legacy';
  reservationId?: string;
  originDateKey?: string;
  /** 预扣时冻结的原服与原发单人：换身份/换服后不得在新身份下重发，保留原键待原身份核对。 */
  originHubUrl?: string;
  originPetId?: string;
  /** 发单时冻结的可预见饲料总承诺（分），完成时按原范围/上限核销。 */
  feedReserveCents?: number;
}

export interface NeighborErrandQuote {
  mode: Exclude<HelperMode, 'off'>;
  plots: number;
  pens: number;
  wage: number;
  minutes: number;
  itemLabel: string;
}

export interface PendingFarmWork {
  unwateredPlots: number;
  unfedPens: number;
  collectablePens: number;
  readyPlots: number;
  readyFishPens: number;
  workPlots: number;
  workPens: number;
  total: number;
}

export interface FarmHelperState {
  mode: HelperMode;
  dailyWage: number;
  hiredAt: string;
  lastRunDay: string;
  lastSummary: string;
  /** 是否优先发鱼市街邻里真鱼代管委托（找不到再退预扣并回落自动照料）。 */
  preferNeighbor: boolean;
  /** 当前挂在鱼市街等待街坊接单的农牧代管委托。 */
  pendingErrand: PendingFarmErrand | null;
  /** 发单前已持久化的原意图/预扣请求（未拿到确定回执前保留，互斥复用同键）。 */
  pendingErrandRequest?: PendingErrandRequest | null;
  /** 本机发过的农牧委托摊位 ID 历史（防超时后成交回执重复给雇主进账）。 */
  errandStallIds: string[];
}

export interface HelperRunSummary {
  days: number;
  wagePaid: number;
  feedPaid: number;
  watered: number;
  fed: number;
  collectedQty: number;
  harvestedQty: number;
  pausedByLowCash: boolean;
  errandRefunded?: number;
  errandRefundedId?: string;
  summary: string;
}

export interface HelperHostState extends RanchHostState {
  farm: FarmState;
  freshVegUntil?: string;
  farmHelper: FarmHelperState;
}

export function freshFarmHelper(): FarmHelperState {
  return {
    mode: 'off',
    dailyWage: 0,
    hiredAt: '',
    lastRunDay: '',
    lastSummary: '',
    preferNeighbor: true,
    pendingErrand: null,
    pendingErrandRequest: null,
    errandStallIds: [],
  };
}

function normPendingErrand(raw: unknown): PendingFarmErrand | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Partial<PendingFarmErrand>;
  const stallId = typeof o.stallId === 'string' ? o.stallId.trim() : '';
  const day = typeof o.day === 'string' ? o.day.trim() : '';
  const postedAt = typeof o.postedAt === 'string' ? o.postedAt : '';
  const expiresAt = typeof o.expiresAt === 'string' ? o.expiresAt : '';
  const wage = Math.round(Number(o.wage));
  const minutes = Math.round(Number(o.minutes));
  const mode: Exclude<HelperMode, 'off'> = o.mode === 'full' ? 'full' : 'care';
  if (!stallId || !day || !postedAt || !expiresAt || !Number.isFinite(wage) || wage <= 0) return null;
  return {
    stallId,
    day,
    mode,
    wage,
    minutes: Number.isFinite(minutes) && minutes > 0 ? minutes : 25,
    postedAt,
    expiresAt,
    ...(typeof o.requestKey === 'string' && o.requestKey.trim() ? { requestKey: o.requestKey.trim().slice(0, 120) } : {}),
    ...(o.localAutoExpire === true ? { localAutoExpire: true } : {}),
    ...(typeof o.originHubUrl === 'string' && o.originHubUrl.trim() ? { originHubUrl: o.originHubUrl.trim().slice(0, 300) } : {}),
    ...(typeof o.originPetId === 'string' && o.originPetId.trim() ? { originPetId: o.originPetId.trim().slice(0, 120) } : {}),
    ...(typeof o.reservationId === 'string' && o.reservationId.trim() ? { reservationId: o.reservationId.trim().slice(0, 160) } : {}),
    ...(typeof o.originDateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.originDateKey) ? { originDateKey: o.originDateKey } : {}),
    ...(Number.isFinite(Number(o.feedReserveCents)) && Number(o.feedReserveCents) >= 0 ? { feedReserveCents: Math.round(Number(o.feedReserveCents)) } : {}),
  };
}

function normPendingErrandRequest(raw: unknown): PendingErrandRequest | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Partial<PendingErrandRequest>;
  const key = typeof o.key === 'string' ? o.key.trim().slice(0, 120) : '';
  const day = typeof o.day === 'string' ? o.day.trim() : '';
  const townId = typeof o.townId === 'string' ? o.townId.trim().slice(0, 80) : '';
  const errandKind = typeof o.errandKind === 'string' ? o.errandKind.trim().slice(0, 40) : '';
  const title = typeof o.title === 'string' ? o.title.trim().slice(0, 120) : '';
  const rewardPrice = Math.round(Number(o.rewardPrice));
  const estMinutes = Math.round(Number(o.estMinutes));
  const createdAt = typeof o.createdAt === 'string' && Number.isFinite(Date.parse(o.createdAt)) ? o.createdAt : '';
  if (!key || !day || !townId || !errandKind || !title || !Number.isFinite(rewardPrice) || rewardPrice <= 0
    || !Number.isFinite(estMinutes) || estMinutes <= 0 || !createdAt) return null;
  const payload = o.payload && typeof o.payload === 'object' && !Array.isArray(o.payload)
    ? { ...(o.payload as Record<string, unknown>) } : {};
  const mode: Exclude<HelperMode, 'off'> = o.mode === 'full' ? 'full' : 'care';
  return {
    key,
    day,
    mode,
    townId,
    errandKind,
    title,
    rewardPrice,
    estMinutes,
    payload,
    createdAt,
    ...(o.route === 'legacy' ? { route: 'legacy' as const } : {}),
    ...(typeof o.reservationId === 'string' && o.reservationId.trim() ? { reservationId: o.reservationId.trim().slice(0, 160) } : {}),
    ...(typeof o.originDateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.originDateKey) ? { originDateKey: o.originDateKey } : {}),
    ...(typeof o.originHubUrl === 'string' && o.originHubUrl.trim() ? { originHubUrl: o.originHubUrl.trim().slice(0, 300) } : {}),
    ...(typeof o.originPetId === 'string' && o.originPetId.trim() ? { originPetId: o.originPetId.trim().slice(0, 120) } : {}),
    ...(Number.isFinite(Number(o.feedReserveCents)) && Number(o.feedReserveCents) >= 0 ? { feedReserveCents: Math.round(Number(o.feedReserveCents)) } : {}),
  };
}

export function normFarmHelper(raw: unknown): FarmHelperState {
  const base = freshFarmHelper();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const o = raw as Partial<FarmHelperState>;
  const mode: HelperMode = o.mode === 'care' || o.mode === 'full' ? o.mode : 'off';
  const dailyWage = mode === 'off'
    ? 0
    : (Number.isFinite(Number(o.dailyWage)) && Number(o.dailyWage) > 0
      ? Math.round(Number(o.dailyWage))
      : HELPER_PLANS[mode].dailyWage);
  const errandStallIds = Array.isArray(o.errandStallIds)
    ? o.errandStallIds.filter((x): x is string => typeof x === 'string' && x.length > 0).slice(-100)
    : [];
  return {
    mode,
    dailyWage,
    hiredAt: typeof o.hiredAt === 'string' ? o.hiredAt : '',
    lastRunDay: typeof o.lastRunDay === 'string' ? o.lastRunDay : '',
    lastSummary: typeof o.lastSummary === 'string' ? o.lastSummary : '',
    preferNeighbor: typeof o.preferNeighbor === 'boolean' ? o.preferNeighbor : true,
    pendingErrand: normPendingErrand(o.pendingErrand),
    pendingErrandRequest: normPendingErrandRequest(o.pendingErrandRequest),
    errandStallIds,
  };
}

/** 精确统计指定日期（now）农牧场实际尚未完成的待干活数量；全部干完时 total = 0。 */
export function countPendingFarmWork(
  state: Pick<HelperHostState, 'farm' | 'ranch'>,
  mode: Exclude<HelperMode, 'off'>,
  now: Date,
): PendingFarmWork {
  const dayKey = fmtLocalDay(now);
  const nowMs = now.getTime();

  let unwateredPlots = 0;
  let readyPlots = 0;
  for (const plot of state.farm.plots) {
    if (plot.withered) continue;
    if (Date.parse(plot.matureAt) <= nowMs) {
      if (mode === 'full') readyPlots += 1;
    } else if (plot.wateredDay !== dayKey) {
      unwateredPlots += 1;
    }
  }

  let unfedPens = 0;
  let collectablePens = 0;
  let readyFishPens = 0;
  const workPenIds = new Set<string>();
  for (const pen of state.ranch.pens) {
    let penNeedsWork = false;
    if (pen.fedDay !== dayKey) {
      unfedPens += 1;
      penNeedsWork = true;
    }
    const def = findAnimal(pen.animalId);
    if (def && def.cycleHours > 0 && ranchPenView(pen, now).collectableQty > 0) {
      collectablePens += 1;
      penNeedsWork = true;
    }
    if (mode === 'full' && isAutoHarvestFishPen(pen, now)) {
      readyFishPens += 1;
      penNeedsWork = true;
    }
    if (penNeedsWork) workPenIds.add(pen.id);
  }

  const workPlots = unwateredPlots + readyPlots;
  const workPens = workPenIds.size;
  const total = unwateredPlots + unfedPens + collectablePens + readyPlots + readyFishPens;
  return {
    unwateredPlots,
    unfedPens,
    collectablePens,
    readyPlots,
    readyFishPens,
    workPlots,
    workPens,
    total,
  };
}

/** 计算邻里真鱼代管报价与动态耗时：比系统自动照料便宜，耗时按动植物数量增减。 */
export function calcNeighborErrandQuote(
  plotsCount: number,
  pensCount: number,
  mode: Exclude<HelperMode, 'off'>,
): NeighborErrandQuote {
  const plots = Math.max(0, Math.round(Number(plotsCount) || 0));
  const pens = Math.max(0, Math.round(Number(pensCount) || 0));
  const units = plots + pens;
  const wage = mode === 'full'
    ? Math.min(15, 10 + Math.floor(units / 2))
    : Math.min(9, 6 + Math.floor(units / 2));
  const minutes = mode === 'full'
    ? Math.max(20, Math.min(90, 16 + plots * 6 + pens * 10))
    : Math.max(15, Math.min(90, 12 + plots * 5 + pens * 8));
  const modeTag = mode === 'full' ? '全托' : '照料';
  const itemLabel = `农牧代管·${modeTag}(${plots}菜${pens}牧/${minutes}分)`;
  return { mode, plots, pens, wage, minutes, itemLabel };
}

/** 从邻里代管委托名称中解析预估干活时长（分钟）。 */
export function parseErrandMinutes(item: string): number {
  const m = /(\d+)\s*分/.exec(String(item || ''));
  if (!m) return 25;
  const n = Math.round(Number(m[1]));
  if (!Number.isFinite(n)) return 25;
  return Math.max(15, Math.min(90, n));
}

function parseLocalDay(dayKey: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dayKey || '').trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
  return Number.isFinite(d.getTime()) ? d : null;
}

function addLocalDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12, 0, 0, 0);
}

interface HelperDayStep {
  wagePaid: number;
  feedPaid: number;
  watered: number;
  fed: number;
  collectedItems: Map<string, number>;
  harvestedItems: Map<string, number>;
  idleDay: boolean;
  idleReason?: 'empty' | 'done';
  pausedByLowCash: boolean;
}

/** 城邦收成加成：帮手代收与手动收成同享（缺省/0 时原样返回基础份数）。 */
export interface HelperYieldBonuses {
  cropYieldBonus?: number;
  ranchYieldBonus?: number;
  fishYieldBonus?: number;
}

function runHelperTasksForDate(
  state: HelperHostState,
  mode: Exclude<HelperMode, 'off'>,
  dayDate: Date,
  opts: { skipWage: boolean; yieldBonuses?: HelperYieldBonuses; feedBudgetCents?: number; actor?: 'helper' | 'neighbor'; actorName?: string },
): HelperDayStep {
  const dayKey = fmtLocalDay(dayDate);
  const nowMs = dayDate.getTime();
  const actor: 'helper' | 'neighbor' = opts.actor === 'neighbor' ? 'neighbor' : 'helper';
  const actorName = actor === 'neighbor' && typeof opts.actorName === 'string' && opts.actorName.trim()
    ? opts.actorName.trim().slice(0, 24)
    : undefined;
  const collectedItems = new Map<string, number>();
  const harvestedItems = new Map<string, number>();

  const pending = countPendingFarmWork(state, mode, dayDate);
  if (pending.total === 0) {
    state.farmHelper.lastRunDay = dayKey;
    const isEmpty = state.farm.plots.length === 0 && state.ranch.pens.length === 0;
    return {
      wagePaid: 0,
      feedPaid: 0,
      watered: 0,
      fed: 0,
      collectedItems,
      harvestedItems,
      idleDay: true,
      idleReason: isEmpty ? 'empty' : 'done',
      pausedByLowCash: false,
    };
  }

  let wagePaid = 0;
  const wageNeed = HELPER_PLANS[mode].dailyWage;
  if (!opts.skipWage) {
    reconcileExternalCashMutation(state.money);
    const debWage = debitWallet(state, { amount: wageNeed, scope: 'own_only' });
    if (!debWage.ok) {
      state.farmHelper.mode = 'off';
      state.farmHelper.dailyWage = 0;
      state.farmHelper.lastRunDay = dayKey;
      return {
        wagePaid: 0,
        feedPaid: 0,
        watered: 0,
        fed: 0,
        collectedItems,
        harvestedItems,
        idleDay: false,
        pausedByLowCash: true,
      };
    }
    wagePaid = wageNeed;
  }

  // 1) 给当天未浇水且未成熟的菜地浇水（帮手代劳不扣她精力）
  let watered = 0;
  for (const plot of state.farm.plots) {
    if (plot.withered || Date.parse(plot.matureAt) <= nowMs) continue;
    if (plot.wateredDay === dayKey) continue;
    plot.waterCount += 1;
    plot.wateredAt = dayDate.toISOString();
    plot.wateredDay = dayKey;
    watered += 1;
  }

  // 2) 给当天未喂食的鸡/牛/鱼喂食（实扣对应饲料费，钱不够时跳过喂食）
  let fed = 0;
  let feedPaid = 0;
  let feedSpentCents = 0;
  const feedBudgetCents = typeof opts.feedBudgetCents === 'number' && Number.isFinite(opts.feedBudgetCents)
    ? Math.max(0, Math.round(opts.feedBudgetCents)) : undefined;
  reconcileExternalCashMutation(state.money);
  for (const pen of state.ranch.pens) {
    if (pen.fedDay === dayKey) continue;
    const def = findAnimal(pen.animalId) ?? ANIMALS[0];
    const costCents = Math.max(0, Math.round((Number(def.feedCost) || 0) * 100));
    // 邻里委托跨日完成：只在发单时冻结的原工作范围/饲料授权上限内喂食，不扩大到新一天未约任务。
    if (feedBudgetCents !== undefined && feedSpentCents + costCents > feedBudgetCents) continue;
    const debFeed = debitWallet(state, { amount: def.feedCost, scope: 'own_only' });
    if (!debFeed.ok) continue;
    feedPaid += def.feedCost;
    feedSpentCents += costCents;
    pen.feedCount += 1;
    pen.fedAt = dayDate.toISOString();
    pen.fedDay = dayKey;
    pen.fedCycleBonus = true;
    fed += 1;
  }

  // 3) 收取满 24h 的鲜鸡蛋 / 鲜牛奶，防止离线多日溢出 3 周期上限
  for (const pen of state.ranch.pens) {
    const def = findAnimal(pen.animalId);
    if (!def || !def.cycleHours || !def.cycleProductId || !def.cycleProductName) continue;
    const view = ranchPenView(pen, dayDate);
    if (view.collectableQty <= 0) continue;
    const qty = applyYieldBonus(view.collectableQty, opts.yieldBonuses?.ranchYieldBonus);
    const unitCost = calcCycleProductUnitCost(def, pen, qty);
    const activeFeed = pen.feed && pen.feed.expiresAtMs > nowMs ? findSpecialFeed(pen.feed.id) : null;
    const rollQ = rollProduceQuality({
      kind: 'ranch',
      profExp: Number(state.coreProficiency?.ranchExp ?? 0),
      qualityBonus: activeFeed?.qualityBonus ?? 0,
    });
    addPantryItem(state.pantry, {
      itemId: def.cycleProductId,
      kind: def.cycleProductKind ?? 'egg_dairy',
      name: def.cycleProductName,
      qty,
      freshVeg: true,
      origin: 'ranch',
      unitCost,
      acquiredAt: dayDate.toISOString(),
      quality: rollQ.quality,
      qualityLabel: rollQ.qualityLabel,
    });
    pushRecentHarvest(state, {
      at: dayDate.toISOString(),
      source: 'ranch_collect',
      plotLabel: pen.name,
      itemId: def.cycleProductId,
      name: def.cycleProductName,
      qty,
      quality: rollQ.quality,
      qualityLabel: rollQ.qualityLabel,
      actor,
      ...(actorName ? { actorName } : {}),
    });
    pen.lastCollectedAt = dayDate.toISOString();
    pen.fedCycleBonus = false;
    const colKey = `${def.cycleProductName}[${rollQ.qualityLabel}]`;
    collectedItems.set(colKey, (collectedItems.get(colKey) ?? 0) + qty);
  }

  // 4) 全托管模式：收割成熟蔬菜与起塘成熟鱼塘（绝不擅自出栏产蛋产奶的鸡牛）
  if (mode === 'full') {
    const keepPlots: FarmState['plots'] = [];
    let vegHarvested = false;
    for (const plot of state.farm.plots) {
      if (plot.withered || Date.parse(plot.matureAt) > nowMs) {
        keepPlots.push(plot);
        continue;
      }
      const view = farmPlotView(plot, dayDate);
      const qty = applyYieldBonus(view.expectedYield, opts.yieldBonuses?.cropYieldBonus);
      const sd = findSeed(plot.seedId);
      const unitCost = Math.max(1, Math.round((sd?.price ?? 8) / Math.max(1, qty)));
      const plotFert = plot.fertilizer ? findFertilizer(plot.fertilizer.id)?.qualityBonus ?? 0 : 0;
      const rollQ = rollProduceQuality({
        kind: 'agri',
        profExp: Number(state.coreProficiency?.agriExp ?? 0),
        qualityBonus: plotFert,
      });
      addPantryItem(state.pantry, {
        itemId: plot.seedId,
        kind: sd?.category ?? 'veg',
        name: plot.name,
        qty,
        freshVeg: true,
        origin: 'home-grown',
        unitCost,
        acquiredAt: dayDate.toISOString(),
        quality: rollQ.quality,
        qualityLabel: rollQ.qualityLabel,
      });
      pushRecentHarvest(state, {
        at: dayDate.toISOString(),
        source: 'farm',
        itemId: plot.seedId,
        name: plot.name,
        qty,
        quality: rollQ.quality,
        qualityLabel: rollQ.qualityLabel,
        actor,
        ...(actorName ? { actorName } : {}),
      });
      const harVegKey = `${plot.name}[${rollQ.qualityLabel}]`;
      harvestedItems.set(harVegKey, (harvestedItems.get(harVegKey) ?? 0) + qty);
      vegHarvested = true;
    }
    state.farm.plots = keepPlots;
    if (vegHarvested) {
      const nextVegMs = dayDate.getTime() + 24 * 3_600_000;
      const oldVegMs = state.freshVegUntil ? Date.parse(state.freshVegUntil) : 0;
      if (!Number.isFinite(oldVegMs) || nextVegMs > oldVegMs) {
        state.freshVegUntil = new Date(nextVegMs).toISOString();
      }
    }

    const keepPens: RanchPen[] = [];
    for (const pen of state.ranch.pens) {
      const def = findAnimal(pen.animalId);
      if (!isAutoHarvestFishPen(pen, dayDate)) {
        keepPens.push(pen);
        continue;
      }
      const defUse = def ?? ANIMALS[0];
      const view = ranchPenView(pen, dayDate);
      const qty = applyYieldBonus(view.harvestYield, opts.yieldBonuses?.fishYieldBonus);
      const unitCost = calcHarvestProductUnitCost(defUse, pen, qty);
      const activeFeed = pen.feed && pen.feed.expiresAtMs > nowMs ? findSpecialFeed(pen.feed.id) : null;
      const peakBonus = Math.max(activeFeed?.qualityBonus ?? 0, pen.fedQualityBonus ?? 0);
      const rollQ = rollProduceQuality({
        kind: 'ranch',
        profExp: Number(state.coreProficiency?.ranchExp ?? 0),
        qualityBonus: peakBonus,
      });
      addPantryItem(state.pantry, {
        itemId: defUse.harvestProductId,
        kind: defUse.harvestProductKind,
        name: defUse.harvestProductName,
        qty,
        freshVeg: true,
        origin: 'ranch',
        unitCost,
        acquiredAt: dayDate.toISOString(),
        quality: rollQ.quality,
        qualityLabel: rollQ.qualityLabel,
      });
      pushRecentHarvest(state, {
        at: dayDate.toISOString(),
        source: 'pond',
        plotLabel: defUse.name,
        itemId: defUse.harvestProductId,
        name: defUse.harvestProductName,
        qty,
        quality: rollQ.quality,
        qualityLabel: rollQ.qualityLabel,
        actor,
        ...(actorName ? { actorName } : {}),
      });
      const harFishKey = `${defUse.harvestProductName}[${rollQ.qualityLabel}]`;
      harvestedItems.set(harFishKey, (harvestedItems.get(harFishKey) ?? 0) + qty);
    }
    state.ranch.pens = keepPens;
  }

  state.farmHelper.lastRunDay = dayKey;
  return {
    wagePaid,
    feedPaid,
    watered,
    fed,
    collectedItems,
    harvestedItems,
    idleDay: false,
    pausedByLowCash: false,
  };
}

function mergeCountMap(dst: Map<string, number>, src: Map<string, number>): void {
  for (const [k, v] of src) dst.set(k, (dst.get(k) ?? 0) + v);
}

function sumMap(m: Map<string, number>): number {
  let s = 0;
  for (const v of m.values()) s += v;
  return s;
}

function fmtCountMap(m: Map<string, number>): string {
  return [...m.entries()].map(([k, v]) => `${k}×${v}`).join('、');
}

function buildHelperReport(
  days: number,
  wagePaid: number,
  feedPaid: number,
  watered: number,
  fed: number,
  collected: Map<string, number>,
  harvested: Map<string, number>,
  idleDays: number,
  pausedByLowCash: boolean,
  allEmpty = true,
): string {
  const segs: string[] = [];
  if (watered > 0) segs.push(`浇菜 ${watered} 次`);
  if (fed > 0) segs.push(`喂食 ${fed} 次`);
  const colStr = fmtCountMap(collected);
  if (colStr) segs.push(`收了 ${colStr}`);
  const harStr = fmtCountMap(harvested);
  if (harStr) segs.push(`收获 ${harStr}`);
  const costParts: string[] = [];
  if (wagePaid > 0) costParts.push(`工钱 ¥${wagePaid}`);
  if (feedPaid > 0) costParts.push(`饲料 ¥${feedPaid}`);

  if (pausedByLowCash) {
    const donePart = segs.length ? `此前已完成 ${segs.join('、')}（${costParts.join(' + ')}），但` : '';
    return `${donePart}手上现金不够发帮手工钱了，帮手已自动暂停（可在面板或对话里重新雇用）。`;
  }
  if (!segs.length && idleDays > 0 && wagePaid === 0) {
    return allEmpty
      ? '农牧场这几天都空着，帮手没出工不收费。'
      : '今日农牧活都已照料完毕，自动帮手没出工不扣费。';
  }
  const dayTag = days > 1 ? `近 ${days} 天` : '今日';
  const body = segs.length ? segs.join('、') : '巡看照料一圈';
  const costTag = costParts.length ? `（${costParts.join('、')}）` : '';
  return `${dayTag}帮手代管：${body}${costTag}。`;
}

/** 旧版缺 feedReserveCents 的已落盘委托：只能按原预占中超出原工钱的余量付饲料，无凭据按 0。 */
function resolveNeighborErrandFeedBudgetCents(state: HelperHostState, pe: PendingFarmErrand | null | undefined, title?: string): number {
  // 原单标题携带工作范围：0 牧明确不含喂食，原预占有余量也不得跨日扩喂。
  if (typeof title === 'string' && title.trim()) {
    const m = /\((\d+)\s*菜\s*(\d+)\s*牧/.exec(title);
    if (m && Number(m[2]) === 0) return 0;
  }
  if (pe && typeof pe.feedReserveCents === 'number' && Number.isFinite(pe.feedReserveCents)) {
    return Math.max(0, Math.round(pe.feedReserveCents));
  }
  const reservationId = typeof pe?.reservationId === 'string' ? pe.reservationId.trim() : '';
  if (!reservationId) return 0;
  const reservations = (state as unknown as { curiositySpendReservations?: Array<any> }).curiositySpendReservations;
  const rec = Array.isArray(reservations) ? reservations.find((x) => x && x.reservationId === reservationId) : null;
  if (!rec || (rec.status && rec.status !== 'active')) return 0;
  const amount = Math.max(0, Math.round(Number(rec.amountCents) || 0));
  const consumed = Math.max(0, Math.round(Number(rec.consumedCents) || 0));
  const remaining = Number.isFinite(Number(rec.remainingCents))
    ? Math.max(0, Math.round(Number(rec.remainingCents)))
    : Math.max(0, amount - consumed);
  const wageCents = Math.max(0, Math.round((Number(pe?.wage) || 0) * 100));
  return Math.min(remaining, Math.max(0, amount - wageCents));
}

/** 登记已发到鱼市街的农牧邻里代管委托并托管预扣工钱。 */
export function recordPostedNeighborErrand(
  state: HelperHostState,
  opts: {
    stallId: string;
    mode: Exclude<HelperMode, 'off'>;
    wage: number;
    minutes: number;
    now: Date;
    touchUpdatedAt?: boolean;
    /** 发单前已由持久预扣事务从钱包扣除工钱：成功登记时不再二次扣款。 */
    walletAlreadyDebited?: boolean;
    postedAt?: string;
    expiresAt?: string;
    requestKey?: string;
    localAutoExpire?: boolean;
    originHubUrl?: string;
    originPetId?: string;
    reservationId?: string;
    originDateKey?: string;
    feedReserveCents?: number;
  },
): { ok: boolean; reason?: string; errand?: PendingFarmErrand } {
  const wage = Math.round(Number(opts.wage));
  const minutes = Math.round(Number(opts.minutes));
  const stallId = String(opts.stallId || '').trim();
  if (!stallId || !(wage > 0)) {
    return { ok: false, reason: '委托编号或工钱无效。' };
  }
  reconcileExternalCashMutation(state.money);
  if (!opts.walletAlreadyDebited) {
    const deb = debitWallet(state, { amount: wage, scope: 'own_only' });
    if (!deb.ok) {
      return { ok: false, reason: `发邻里代管委托需先托管预扣 ¥${wage} 工钱（仅限自有资金），当前自有资金只有 ${Math.round(state.money.ownCash ?? state.money.cash)} 元。` };
    }
  }
  const expiresAtMs = opts.expiresAt ? Date.parse(opts.expiresAt) : NaN;
  const postedAtMs = opts.postedAt ? Date.parse(opts.postedAt) : NaN;
  const errand: PendingFarmErrand = {
    stallId,
    day: fmtLocalDay(opts.now),
    mode: opts.mode,
    wage,
    minutes: Math.max(15, Math.min(90, minutes || 25)),
    postedAt: Number.isFinite(postedAtMs) ? new Date(postedAtMs).toISOString() : opts.now.toISOString(),
    expiresAt: Number.isFinite(expiresAtMs)
      ? new Date(expiresAtMs).toISOString()
      : new Date(opts.now.getTime() + NEIGHBOR_ERRAND_TTL_HOURS * 3_600_000).toISOString(),
    ...(typeof opts.requestKey === 'string' && opts.requestKey.trim() ? { requestKey: opts.requestKey.trim().slice(0, 120) } : {}),
    ...(opts.localAutoExpire === true ? { localAutoExpire: true } : {}),
    ...(typeof opts.originHubUrl === 'string' && opts.originHubUrl.trim() ? { originHubUrl: opts.originHubUrl.trim().slice(0, 300) } : {}),
    ...(typeof opts.originPetId === 'string' && opts.originPetId.trim() ? { originPetId: opts.originPetId.trim().slice(0, 120) } : {}),
    ...(typeof opts.reservationId === 'string' && opts.reservationId.trim() ? { reservationId: opts.reservationId.trim().slice(0, 160) } : {}),
    ...(typeof opts.originDateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(opts.originDateKey) ? { originDateKey: opts.originDateKey } : {}),
    ...(Number.isFinite(Number(opts.feedReserveCents)) && Number(opts.feedReserveCents) >= 0 ? { feedReserveCents: Math.round(Number(opts.feedReserveCents)) } : {}),
  };
  state.farmHelper.pendingErrand = errand;
  const ids = state.farmHelper.errandStallIds ?? (state.farmHelper.errandStallIds = []);
  if (!ids.includes(stallId)) ids.push(stallId);
  if (ids.length > 100) state.farmHelper.errandStallIds = ids.slice(-100);
  state.farmHelper.lastSummary = `已发鱼市街邻里代管委托（预扣 ¥${wage} · 约 ${errand.minutes} 分钟），等待街坊接单；${NEIGHBOR_ERRAND_TTL_HOURS} 小时无人接自动退回。`;
  pushMemory(state, state.farmHelper.lastSummary, opts.now);
  if (opts.touchUpdatedAt !== false) state.updatedAt = opts.now.toISOString();
  return { ok: true, errand };
}

/** 街坊真鱼接单后，免费为雇主执行当日农牧照料（不扣自动照料工钱，只实扣饲料费）。 */
export function applyNeighborErrandCompleted(
  state: HelperHostState,
  buyerPet: string,
  now: Date,
  opts: { stallId?: string; mode?: Exclude<HelperMode, 'off'>; yieldBonuses?: HelperYieldBonuses; title?: string } = {},
): { ok: boolean; feedPaid: number; summary: string } {
  const pe = state.farmHelper.pendingErrand;
  const mode: Exclude<HelperMode, 'off'> = opts.mode ?? pe?.mode ?? (state.farmHelper.mode === 'full' ? 'full' : 'care');
  const wage = pe?.wage ?? 0;
  const errandReservationId = pe?.reservationId;
  const errandOriginDateKey = pe?.originDateKey;
  const errandStallId = pe?.stallId ?? opts.stallId ?? '';
  const feedBudgetCents = resolveNeighborErrandFeedBudgetCents(state, pe, opts.title);
  const step = runHelperTasksForDate(state, mode, now, {
    skipWage: true,
    yieldBonuses: opts.yieldBonuses,
    feedBudgetCents,
    actor: 'neighbor',
    actorName: buyerPet || '街坊',
  });
  state.farmHelper.pendingErrand = null;
  // 完成结算：实际发生的饲料费从原日总承诺预占里核销并记入原日桶，其余未消费部分释放（自喂/无需喂食时不扣）。
  if (errandReservationId) {
    const slice = state as unknown as CuriositySpendStateSlice;
    const feedCents = Math.max(0, Math.round(Number(step.feedPaid) || 0) * 100);
    let consumed = 0;
    if (feedCents > 0) consumed = consumeCuriosityReservationCents(slice, errandReservationId, feedCents, now.getTime());
    if (consumed > 0 && errandOriginDateKey && errandStallId) {
      recordCuriositySpendOp(slice, `errand-feed:${errandStallId}`, errandOriginDateKey, consumed, now.getTime());
    }
    releaseCuriosityReservation(slice, errandReservationId, now.getTime());
  }

  const segs: string[] = [];
  if (step.watered > 0) segs.push(`浇菜 ${step.watered} 次`);
  if (step.fed > 0) segs.push(`喂食 ${step.fed} 次`);
  const colStr = fmtCountMap(step.collectedItems);
  if (colStr) segs.push(`收了 ${colStr}`);
  const harStr = fmtCountMap(step.harvestedItems);
  if (harStr) segs.push(`收获 ${harStr}`);
  const workTxt = segs.length ? segs.join('、') : '顺手照看一圈';
  const feeTxt = [
    wage > 0 ? `邻里工钱 ¥${wage}` : '',
    step.feedPaid > 0 ? `饲料 ¥${step.feedPaid}` : '',
  ].filter(Boolean).join(' + ');
  const summary = `街坊${buyerPet || '邻居'}帮忙照料了农牧场：${workTxt}${feeTxt ? `（${feeTxt}）` : ''}，今日不再扣自动照料费。`;
  state.farmHelper.lastSummary = summary;
  state.moodlets = state.moodlets.filter((m) => m.source !== 'neighbor-errand');
  state.moodlets.push({
    id: `m-ne-${now.getTime().toString(36)}`,
    source: 'neighbor-errand',
    text: `街坊${buyerPet || '邻居'}帮忙照看好了家里农牧场，省钱又暖心`,
    kind: 'good',
    expiresAt: new Date(now.getTime() + 4 * 3_600_000).toISOString(),
  });
  pushMemory(state, summary, now);
  state.updatedAt = now.toISOString();
  return { ok: true, feedPaid: step.feedPaid, summary };
}

/** 若鱼市街挂着的邻里代管单已超 6h 无人接、已跨日或已显式撤回，原路退还预扣工钱到雇主钱包。 */
export function refundExpiredErrand(
  state: HelperHostState,
  now: Date,
  opts: { force?: boolean; reason?: string; touchUpdatedAt?: boolean } = {},
): { refunded: number; day: string; mode: Exclude<HelperMode, 'off'>; stallId: string } | null {
  const pe = state.farmHelper.pendingErrand;
  if (!pe) return null;
  const todayKey = fmtLocalDay(now);
  const expMs = Date.parse(pe.expiresAt);
  // 带原键的 Hub 委托必须等服务器终态或原子取消成功（force）；不得仅凭本地跨日/计时退占或另发新单。
  // Hub 下旧版已落盘的有号无键单同样待同号完成/过期通知或主动撤回，不在推进时先退已完成工钱；
  // 可信旧 Hub 原号形态独立于当前 hubUrl/townUrl 是否被清空，清服/切旧路/跨日均不得本地误退，显式本地到期除外。
  const legacyRemotePending = pe.localAutoExpire !== true && !pe.requestKey && isLegacyHubErrandId(pe.stallId);
  const strictServerTerminal = (Boolean(pe.requestKey) || legacyRemotePending) && pe.localAutoExpire !== true;
  const expired = !strictServerTerminal && (
    (Number.isFinite(expMs) && now.getTime() >= expMs) || pe.day !== todayKey
  );
  if (!opts.force && !expired) return null;

  creditWallet(state, pe.wage, 'own', { countAsEarned: false });
  state.money.spent = Math.max(0, state.money.spent - pe.wage);
  // 取消/过期/原子撤回：只释放原日总承诺预占里未消费的余量（已入桶的工钱由世界层按原单凭据冲正一次）。
  if (pe.reservationId) {
    releaseCuriosityReservation(state as unknown as CuriositySpendStateSlice, pe.reservationId, now.getTime());
  }
  state.farmHelper.pendingErrand = null;
  state.farmHelper.lastSummary = opts.reason
    || `鱼市街农牧代管委托无人接单已到期，预扣 ¥${pe.wage} 原路退回${state.farmHelper.mode !== 'off' ? '，已转系统自动照料兜底' : ''}。`;
  pushMemory(state, state.farmHelper.lastSummary, now);
  if (opts.touchUpdatedAt !== false) state.updatedAt = now.toISOString();
  return { refunded: pe.wage, day: pe.day, mode: pe.mode, stallId: pe.stallId };
}

export function runFarmHelperCatchup(
  state: HelperHostState,
  now: Date,
  opts?: { yieldBonuses?: HelperYieldBonuses },
): HelperRunSummary | null {
  const expired = refundExpiredErrand(state, now);
  const refundedAmt = expired?.refunded ?? 0;

  if (state.farmHelper.mode === 'off') {
    if (refundedAmt > 0) {
      return {
        days: 0,
        wagePaid: 0,
        feedPaid: 0,
        watered: 0,
        fed: 0,
        collectedQty: 0,
        harvestedQty: 0,
        pausedByLowCash: false,
        errandRefunded: refundedAmt,
        errandRefundedId: expired?.stallId,
        summary: state.farmHelper.lastSummary,
      };
    }
    return null;
  }

  const mode = state.farmHelper.mode;
  const todayKey = fmtLocalDay(now);
  // 任何未终结的委托（含跨日 open/claimed/待核）或未完成的原意图请求都占用今日代管承诺，不能再叠扣本地帮手工资或干两次活。
  const hasActiveErrandToday = Boolean(state.farmHelper.pendingErrand || state.farmHelper.pendingErrandRequest);
  // 逐服务日排除已由邻里委托/待核请求覆盖的日期（含跨日仍待核的昨日委托），其他日期正常履约。
  const coveredByErrand = new Set<string>();
  if (state.farmHelper.pendingErrand?.day) coveredByErrand.add(state.farmHelper.pendingErrand.day);
  if (state.farmHelper.pendingErrandRequest?.day) coveredByErrand.add(state.farmHelper.pendingErrandRequest.day);

  if (state.farmHelper.lastRunDay === todayKey) {
    if (refundedAmt > 0) {
      return {
        days: 0,
        wagePaid: 0,
        feedPaid: 0,
        watered: 0,
        fed: 0,
        collectedQty: 0,
        harvestedQty: 0,
        pausedByLowCash: false,
        errandRefunded: refundedAmt,
        errandRefundedId: expired?.stallId,
        summary: state.farmHelper.lastSummary,
      };
    }
    return null;
  }

  const todayNoon = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0);
  const lastDay = parseLocalDay(state.farmHelper.lastRunDay);
  const dates: Date[] = [];

  if (!lastDay) {
    if (!hasActiveErrandToday) dates.push(now);
  } else {
    const diffDays = Math.round((todayNoon.getTime() - lastDay.getTime()) / 86_400_000);
    if (diffDays <= 0) {
      if (refundedAmt > 0) {
        return {
          days: 0,
          wagePaid: 0,
          feedPaid: 0,
          watered: 0,
          fed: 0,
          collectedQty: 0,
          harvestedQty: 0,
          pausedByLowCash: false,
          errandRefunded: refundedAmt,
        errandRefundedId: expired?.stallId,
          summary: state.farmHelper.lastSummary,
        };
      }
      return null;
    }
    const span = Math.min(7, diffDays);
    const startOffset = diffDays - span + 1;
    for (let i = startOffset; i <= diffDays; i++) {
      if (i === diffDays && hasActiveErrandToday) continue;
      const dayDate = i === diffDays ? now : addLocalDays(lastDay, i);
      if (coveredByErrand.has(fmtLocalDay(dayDate))) continue;
      dates.push(dayDate);
    }
  }

  if (!dates.length) {
    if (refundedAmt > 0) {
      return {
        days: 0,
        wagePaid: 0,
        feedPaid: 0,
        watered: 0,
        fed: 0,
        collectedQty: 0,
        harvestedQty: 0,
        pausedByLowCash: false,
        errandRefunded: refundedAmt,
        errandRefundedId: expired?.stallId,
        summary: state.farmHelper.lastSummary,
      };
    }
    return null;
  }

  let wagePaid = 0;
  let feedPaid = 0;
  let watered = 0;
  let fed = 0;
  let idleDays = 0;
  let pausedByLowCash = false;
  const collected = new Map<string, number>();
  const harvested = new Map<string, number>();

  for (const d of dates) {
    const step = runHelperTasksForDate(state, mode, d, { skipWage: false, yieldBonuses: opts?.yieldBonuses });
    wagePaid += step.wagePaid;
    feedPaid += step.feedPaid;
    watered += step.watered;
    fed += step.fed;
    if (step.idleDay) idleDays += 1;
    mergeCountMap(collected, step.collectedItems);
    mergeCountMap(harvested, step.harvestedItems);
    if (step.pausedByLowCash) {
      pausedByLowCash = true;
      break;
    }
  }

  const collectedQty = sumMap(collected);
  const harvestedQty = sumMap(harvested);
  const allEmpty = state.farm.plots.length === 0 && state.ranch.pens.length === 0;
  const summary = buildHelperReport(
    dates.length,
    wagePaid,
    feedPaid,
    watered,
    fed,
    collected,
    harvested,
    idleDays,
    pausedByLowCash,
    allEmpty,
  );
  state.farmHelper.lastSummary = summary;

  if (wagePaid > 0 || feedPaid > 0 || watered > 0 || fed > 0 || collectedQty > 0 || harvestedQty > 0 || pausedByLowCash) {
    pushMemory(state, summary, now);
  }

  return {
    days: dates.length,
    wagePaid,
    feedPaid,
    watered,
    fed,
    collectedQty,
    harvestedQty,
    pausedByLowCash,
    ...(refundedAmt > 0 ? { errandRefunded: refundedAmt, ...(expired?.stallId ? { errandRefundedId: expired.stallId } : {}) } : {}),
    summary,
  };
}

export function applyHireHelper(
  state: HelperHostState,
  modeQuery: string,
  now: Date,
  opts: { byUser?: boolean; preferNeighbor?: boolean; deferTodayForNeighbor?: boolean; yieldBonuses?: HelperYieldBonuses } = {},
): {
  ok: boolean;
  reason?: string;
  mode: HelperMode;
  paid: number;
  feedPaid: number;
  cash: number;
  summary: string;
} {
  const raw = String(modeQuery || 'care').trim().toLowerCase();
  const mode: Exclude<HelperMode, 'off'> = (raw === 'full' || /全|托管|收/.test(raw)) ? 'full' : 'care';
  const plan = HELPER_PLANS[mode];
  const todayKey = fmtLocalDay(now);
  const prevMode = state.farmHelper.mode;
  const prevHiredAt = state.farmHelper.hiredAt;
  const prevDailyWage = state.farmHelper.dailyWage;
  const prevWagePaidToday = state.farmHelper.lastRunDay === todayKey ? state.farmHelper.dailyWage : 0;

  if (typeof opts.preferNeighbor === 'boolean') {
    state.farmHelper.preferNeighbor = opts.preferNeighbor;
  }

  const pending = countPendingFarmWork(state, mode, now);
  const isEmpty = state.farm.plots.length === 0 && state.ranch.pens.length === 0;

  if (prevMode === mode && state.farmHelper.lastRunDay === todayKey && pending.total === 0) {
    return {
      ok: true,
      mode,
      paid: 0,
      feedPaid: 0,
      cash: state.money.cash,
      summary: `已经雇着「${plan.label}」（¥${plan.dailyWage}/天）啦，今日农牧活已经照料完毕。`,
    };
  }

  if (opts.deferTodayForNeighbor) {
    state.farmHelper.mode = mode;
    state.farmHelper.dailyWage = plan.dailyWage;
    if (!state.farmHelper.hiredAt || prevMode === 'off') {
      state.farmHelper.hiredAt = now.toISOString();
    }
    state.updatedAt = now.toISOString();
    return {
      ok: true,
      mode,
      paid: 0,
      feedPaid: 0,
      cash: state.money.cash,
      summary: state.farmHelper.lastSummary || `已启用「${plan.label}」，优先等待街坊真鱼接单，无人接再自动兜底。`,
    };
  }

  /* 雇农牧帮手只走自有资金：零花不够也不能白嫖（单 17 / 项 2）。 */
  reconcileExternalCashMutation(state.money);
  const ownCash = state.money.ownCash ?? state.money.cash;
  let needToday = 0;
  if (pending.total > 0) {
    needToday = prevWagePaidToday > 0 ? Math.max(0, plan.dailyWage - prevWagePaidToday) : plan.dailyWage;
  } else if (prevWagePaidToday === 0 && ownCash < plan.dailyWage) {
    return {
      ok: false,
      reason: `请「${plan.label}」日薪 ${plan.dailyWage} 元（有未完成的活才扣钱），自有资金至少得备够第一天工钱。`,
      mode: prevMode,
      paid: 0,
      feedPaid: 0,
      cash: state.money.cash,
      summary: '',
    };
  }

  if (needToday > 0 && ownCash < needToday) {
    return {
      ok: false,
      reason: `请「${plan.label}」今日需工钱 ${needToday} 元，自有资金只有 ${Math.round(ownCash)} 元。`,
      mode: prevMode,
      paid: 0,
      feedPaid: 0,
      cash: state.money.cash,
      summary: '',
    };
  }

  state.farmHelper.mode = mode;
  state.farmHelper.dailyWage = plan.dailyWage;
  if (!state.farmHelper.hiredAt || prevMode === 'off') {
    state.farmHelper.hiredAt = now.toISOString();
  }

  let paid = 0;
  let feedPaid = 0;
  let summary = '';

  if (pending.total > 0) {
    reconcileExternalCashMutation(state.money);
    if (prevWagePaidToday > 0 && needToday > 0) {
      const deb = debitWallet(state, { amount: needToday, scope: 'own_only' });
      if (!deb.ok) {
        /* 支付失败必须把刚挂上的雇佣状态原路退回，绝不允许白嫖帮手（单 17）。 */
        state.farmHelper.mode = prevMode;
        state.farmHelper.hiredAt = prevHiredAt;
        state.farmHelper.dailyWage = prevDailyWage;
        return {
          ok: false,
          reason: `请「${plan.label}」今日需自有资金 ${needToday} 元，扣款失败（缺 ${deb.shortfall} 元），未雇佣。`,
          mode: prevMode,
          paid: 0,
          feedPaid: 0,
          cash: state.money.cash,
          summary: '',
        };
      }
      paid += needToday;
    }
    const step = runHelperTasksForDate(state, mode, now, { skipWage: prevWagePaidToday > 0, yieldBonuses: opts.yieldBonuses });
    paid += step.wagePaid;
    feedPaid += step.feedPaid;
    summary = buildHelperReport(
      1,
      paid,
      feedPaid,
      step.watered,
      step.fed,
      step.collectedItems,
      step.harvestedItems,
      0,
      step.pausedByLowCash,
      isEmpty,
    );
  } else {
    state.farmHelper.lastRunDay = todayKey;
    summary = isEmpty
      ? `已聘请「${plan.label}」（¥${plan.dailyWage}/天，眼下农牧场空着不收费，放养或种下后自动开始照料）。`
      : `已聘请「${plan.label}」（¥${plan.dailyWage}/天，今日农牧活已经全部照料完，今天 0 元免扣，明天有活按天结算）。`;
  }

  state.farmHelper.lastSummary = summary;
  const who = opts.byUser ? '你在面板上' : '';
  pushMemory(state, `${who}雇了「${plan.label}」（¥${plan.dailyWage}/天，不在家也能照看菜地与牧场）。`, now);
  state.updatedAt = now.toISOString();
  return { ok: true, mode, paid, feedPaid, cash: state.money.cash, summary };
}

export function applyUnhireHelper(
  state: HelperHostState,
  now: Date,
  opts: { byUser?: boolean } = {},
): { ok: boolean; reason?: string } {
  if (state.farmHelper.mode === 'off') {
    return { ok: false, reason: '眼下没有雇着农牧帮手。' };
  }
  const prevLabel = HELPER_PLANS[state.farmHelper.mode].label;
  state.farmHelper.mode = 'off';
  state.farmHelper.dailyWage = 0;
  const pe = state.farmHelper.pendingErrand;
  state.farmHelper.lastSummary = pe
    ? `已停雇${prevLabel}（今日鱼市街挂着的邻里单 ¥${pe.wage} 到期无人接会自动退回）。`
    : `已停雇${prevLabel}。`;
  pushMemory(state, `${opts.byUser ? '你在面板上' : ''}辞退了${prevLabel}。`, now);
  state.updatedAt = now.toISOString();
  return { ok: true };
}
