/**
 * 12 道岁末年菜（已对 RECIPES 45 + DLC_CUISINE_RECIPES 33 共 78 道系统菜查重，0 冲突）、
 * 守岁福气水饺硬币/糖心彩蛋与年年有余整鱼两段留余机制。
 * 全部复用现存 35 种子 / 20 养殖 / 通用料包 ID，新增种子 = 0、新增养殖 = 0。
 */

import type { RecipeDef } from './recipes.ts';
import { resolveActiveFestivals } from './festivals.ts';

export const DUMPLING_RECIPE_ID = 'fest_fortune_dumplings';
export const WHOLE_FISH_RECIPE_ID = 'fest_whole_fish_surplus';
export const FISH_SURPLUS_TTL_MS = 36 * 3_600_000;
export const FISH_SURPLUS_DISH_NAME = '年年有余红烧整鱼（留余半尾）';

export const FESTIVAL_RECIPES: readonly RecipeDef[] = [
  {
    id: 'fest_laba_porridge',
    name: '八宝暖心腊八粥',
    aliases: ['腊八粥', '八宝腊八粥'],
    tier: 'simple',
    festivalIds: ['laba'],
    minutes: 35,
    fuelCost: 2,
    foodGain: 44,
    funGain: 14,
    energyGain: 4,
    suggestedPrice: 22,
    ingredients: [
      { label: '稻谷/大米', anyOf: ['rice'], qty: 1 },
      { label: '黄豆', anyOf: ['soybean'], qty: 1 },
      { label: '红薯/紫薯/板栗', anyOf: ['sweet_potato', 'purple_yam', 'chestnut'], qty: 1 },
    ],
    moodText: '捧着热腾腾的八宝暖心腊八粥，手脚一下就暖起来了',
    note: '腊八限定简食，无需厨师证，慢火熬出浓稠暖香。',
  },
  {
    id: 'fest_spring_pancake',
    name: '咬春薄饼卷时蔬',
    aliases: ['咬春春饼', '立春春饼', '春饼卷菜'],
    tier: 'simple',
    festivalIds: ['lichun'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 13,
    suggestedPrice: 20,
    ingredients: [
      { label: '冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '萝卜/胡萝卜/菠菜', anyOf: ['radish', 'carrot', 'spinach'], qty: 1 },
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 1 },
    ],
    moodText: '咬下一口脆生生的立春薄饼卷时蔬，满嘴都是清鲜春意',
    note: '立春限定简食，无需厨师证，卷着蛋丝与时蔬正应景。',
  },
  {
    id: 'fest_fortune_dumplings',
    name: '守岁福气水饺',
    aliases: ['福气水饺', '守岁水饺', '硬币饺子', '年饺子'],
    tier: 'chef',
    festivalIds: ['xiaonian_north', 'xiaonian_south', 'chuxi', 'spring_festival', 'powu'],
    minutes: 50,
    fuelCost: 3,
    foodGain: 58,
    funGain: 18,
    energyGain: 4,
    suggestedPrice: 44,
    ingredients: [
      { label: '冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '猪肉/牛肉/羊肉/河虾', anyOf: ['pork', 'beef', 'mutton', 'river_shrimp'], qty: 1 },
      { label: '大白菜/香葱', anyOf: ['cabbage', 'scallion'], qty: 1 },
    ],
    moodText: '热气腾腾的一盘守岁福气水饺端上桌，年味一下满屋子都是',
    note: '岁末限定水饺，吃的时候有机会咬到福气硬币（仅纪念不折现）或桂花红糖心彩蛋。',
  },
  {
    id: 'fest_whole_fish_surplus',
    name: '年年有余红烧整鱼',
    aliases: ['红烧整鱼', '年年有余整鱼', '留余整鱼', '除夕红烧鱼'],
    tier: 'feast',
    festivalIds: ['chuxi', 'spring_festival'],
    minutes: 75,
    fuelCost: 5,
    foodGain: 68,
    funGain: 24,
    energyGain: 6,
    suggestedPrice: 74,
    ingredients: [
      { label: '肥鳜鱼/青鱼/塘养鲜鱼', anyOf: ['mandarin_fish', 'black_carp', 'fresh_fish'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
      { label: '黄豆/白萝卜', anyOf: ['soybean', 'radish'], qty: 1 },
    ],
    moodText: '酱香浓亮的红烧整鱼上了年桌，留半尾到明天就是年年有余',
    note: '除夕/春节限定宴席硬菜，当天食用后会留半尾在砂锅里，次日可免耗材热吃。',
  },
  {
    id: 'fest_golden_niangao',
    name: '桂花红糖煎年糕',
    aliases: ['煎年糕', '红糖年糕', '桂花年糕'],
    tier: 'simple',
    festivalIds: ['xiaonian_north', 'xiaonian_south', 'chuxi', 'spring_festival'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 15,
    suggestedPrice: 22,
    ingredients: [
      { label: '稻谷/大米', anyOf: ['rice'], qty: 1 },
      { label: '土蜂蜜/洋甘菊', anyOf: ['honey', 'chamomile'], qty: 1 },
    ],
    moodText: '外脆里糯的煎年糕挂满暖甜糖汁，讨个年年高升的好口彩',
    note: '岁末限定简食，无需厨师证，甜糯暖胃。',
  },
  {
    id: 'fest_eight_treasure_rice',
    name: '团圆八宝甜饭',
    aliases: ['八宝饭', '八宝甜饭', '团圆八宝饭'],
    tier: 'chef',
    festivalIds: ['chuxi', 'spring_festival'],
    minutes: 50,
    fuelCost: 3,
    foodGain: 54,
    funGain: 19,
    suggestedPrice: 42,
    ingredients: [
      { label: '稻谷/大米', anyOf: ['rice'], qty: 1 },
      { label: '土蜂蜜', anyOf: ['honey'], qty: 1 },
      { label: '柿子/无花果/板栗/红薯', anyOf: ['persimmon', 'fig', 'chestnut', 'sweet_potato'], qty: 1 },
    ],
    moodText: '扣盘出笼的八宝甜饭晶亮香糯，团圆桌上最受欢迎的压轴甜口',
    note: '除夕/春节限定招牌甜饭，蒸透拌蜜满屋甜香。',
  },
  {
    id: 'fest_braised_pork_hocks',
    name: '红焖团圆肘子锅',
    aliases: ['红焖肘子', '团圆肘子锅', '年节焖肘子'],
    tier: 'feast',
    festivalIds: ['chuxi', 'spring_festival'],
    minutes: 85,
    fuelCost: 5,
    foodGain: 74,
    funGain: 26,
    energyGain: 5,
    suggestedPrice: 76,
    ingredients: [
      { label: '黑猪猪肉', anyOf: ['pork'], qty: 2 },
      { label: '香菇/莲藕', anyOf: ['mushroom', 'lotus'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '红亮软糯的团圆肘子锅冒着热气，过年就得吃得扎实热闹',
    note: '除夕/春节限定宴席硬菜，大锅慢焖饱腹极高。',
  },
  {
    id: 'fest_seven_veg_soup',
    name: '人日七宝清润羹',
    aliases: ['七宝羹', '人日羹', '七宝清润汤'],
    tier: 'simple',
    festivalIds: ['renri'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 38,
    funGain: 12,
    cleanGain: 4,
    suggestedPrice: 20,
    ingredients: [
      { label: '青菜/菠菜', anyOf: ['bokchoy', 'spinach'], qty: 1 },
      { label: '大白菜/白萝卜', anyOf: ['cabbage', 'radish'], qty: 1 },
      { label: '香菇/胡萝卜', anyOf: ['mushroom', 'carrot'], qty: 1 },
    ],
    moodText: '一碗清亮翠绿的七宝羹喝下去，整个人都清爽轻盈了不少',
    note: '人日限定简食，无需厨师证，解腻又润身。',
  },
  {
    id: 'fest_osmanthus_tangyuan',
    name: '桂花酒酿黑芝麻汤圆',
    aliases: ['酒酿汤圆', '桂花汤圆', '黑芝麻汤圆', '元宵汤圆'],
    tier: 'simple',
    festivalIds: ['lantern'],
    minutes: 25,
    fuelCost: 2,
    foodGain: 42,
    funGain: 17,
    suggestedPrice: 24,
    ingredients: [
      { label: '稻谷/大米', anyOf: ['rice'], qty: 1 },
      { label: '洋甘菊/土蜂蜜', anyOf: ['chamomile', 'honey'], qty: 1 },
      { label: '黄豆', anyOf: ['soybean'], qty: 1 },
    ],
    moodText: '软糯汤圆浮在桂花甜香里，元宵夜吃上一碗暖到心窝',
    note: '元宵限定简食，无需厨师证，甜香圆满。',
  },
  {
    id: 'fest_lz_zaorou_platter',
    name: '金城糟肉夹馍年盘',
    aliases: ['糟肉夹馍', '金城糟肉年盘'],
    tier: 'chef',
    festivalIds: ['xiaonian_north', 'chuxi', 'spring_festival'],
    cityTag: '兰州',
    minutes: 55,
    fuelCost: 3,
    foodGain: 60,
    funGain: 18,
    suggestedPrice: 46,
    ingredients: [
      { label: '黑猪猪肉', anyOf: ['pork'], qty: 1 },
      { label: '冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '花椒料包/香葱', anyOf: ['spice_pack', 'scallion'], qty: 1 },
    ],
    moodText: '糟香浓郁的五花肉夹进热馍里，地道金城年味一下就出来了',
    note: '兰州特色岁末年菜，肥而不腻、配馍极香。',
  },
  {
    id: 'fest_bj_mustard_cabbage_pot',
    name: '京味芥末墩配酱肘拼盘',
    aliases: ['芥末墩拼盘', '京味芥末墩', '酱肘拼盘'],
    tier: 'chef',
    festivalIds: ['xiaonian_north', 'chuxi', 'spring_festival'],
    cityTag: '北京',
    minutes: 50,
    fuelCost: 3,
    foodGain: 58,
    funGain: 18,
    suggestedPrice: 46,
    ingredients: [
      { label: '大白菜', anyOf: ['cabbage'], qty: 1 },
      { label: '黑猪猪肉', anyOf: ['pork'], qty: 1 },
      { label: '甜面酱/香葱', anyOf: ['sweet_sauce', 'scallion'], qty: 1 },
    ],
    moodText: '脆爽微冲的芥末墩搭上酱香肘片，地道老北京年席味儿',
    note: '北京特色岁末年菜，酸甜脆爽配浓香酱肉。',
  },
  {
    id: 'fest_hz_winter_bamboo_duck',
    name: '杭帮冬笋酱鸭暖煲',
    aliases: ['冬笋酱鸭煲', '杭帮酱鸭暖煲'],
    tier: 'feast',
    festivalIds: ['xiaonian_south', 'chuxi', 'spring_festival'],
    cityTag: '杭州',
    minutes: 75,
    fuelCost: 4,
    foodGain: 68,
    funGain: 24,
    energyGain: 5,
    suggestedPrice: 72,
    ingredients: [
      { label: '冷鲜鸭肉', anyOf: ['duck_meat'], qty: 1 },
      { label: '茭白/香菇', anyOf: ['wild_rice_stem', 'mushroom'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '琥珀色酱鸭在砂锅里和鲜嫩菌笋慢炖，满屋都是江南年香',
    note: '杭州特色岁末年菜，温润咸鲜最宜冬夜围炉。',
  },
];

const FESTIVAL_RECIPE_ID_SET = new Set(FESTIVAL_RECIPES.map((r) => r.id));

export function isFestivalRecipeId(id: string): boolean {
  return FESTIVAL_RECIPE_ID_SET.has(String(id || '').trim());
}

/** 按给定本地日期返回当前窗口期内激活的岁末年菜。 */
export function getActiveFestivalRecipes(
  dateKey: string,
  opts: { maxPhase?: 'p1' | 'p3' } = {},
): RecipeDef[] {
  const hits = resolveActiveFestivals(dateKey, opts);
  if (!hits.length) return [];
  const activeIds = new Set<string>(hits.map((h) => h.def.id));
  return FESTIVAL_RECIPES.filter((r) => (r.festivalIds ?? []).some((fid) => activeIds.has(fid)));
}

export interface DumplingFortuneResult {
  kind: 'coin' | 'sweet' | 'plain';
  moodlet: { source: string; text: string; kind: 'good'; hours: number } | null;
  facetDelta: { pride?: number; cozy?: number } | null;
  extraFun: number;
  note: string;
}

/**
 * 守岁福气水饺彩蛋掷骰（仅在真正食用 mode='eat' / eat_dish 时调用）：
 * - r < 0.18：福气硬币（绝不发钱，只加 moodlet + 情绪）
 * - 0.18 <= r < 0.40：桂花红糖心
 * - r >= 0.40：普通福饺
 */
export function rollDumplingFortune(rnd: () => number = Math.random): DumplingFortuneResult {
  const raw = Number(rnd());
  const r = Number.isFinite(raw) ? Math.max(0, Math.min(0.999999, raw)) : 0.5;
  if (r < 0.18) {
    return {
      kind: 'coin',
      moodlet: {
        source: 'fest_lucky_coin',
        text: '咬到了饺子里的福气硬币，新年手气准旺',
        kind: 'good',
        hours: 24,
      },
      facetDelta: { pride: 4, cozy: 3 },
      extraFun: 0,
      note: '咬到一枚洗净的福气硬币，新年手气准旺！（纪念彩头，不折现）',
    };
  }
  if (r < 0.40) {
    return {
      kind: 'sweet',
      moodlet: {
        source: 'fest_sweet_dumpling',
        text: '咬到了桂花红糖心的甜饺子，甜到心里去了',
        kind: 'good',
        hours: 12,
      },
      facetDelta: { cozy: 5 },
      extraFun: 6,
      note: '咬到一颗桂花红糖心甜饺子，满口暖甜喜庆！',
    };
  }
  return {
    kind: 'plain',
    moodlet: null,
    facetDelta: null,
    extraFun: 0,
    note: '',
  };
}

/** 除夕或春节窗口内，食用年年有余红烧整鱼可写入第一段留余。 */
export function isFishSurplusEligibleDate(dateKey: string): boolean {
  return resolveActiveFestivals(dateKey).some(
    (h) => h.def.id === 'chuxi' || h.def.id === 'spring_festival',
  );
}

/** 查询词是否指向砂锅留余整鱼二段。 */
export function matchesFishSurplusQuery(query: string): boolean {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return false;
  return q.includes('留余')
    || q.includes('半尾')
    || q.includes('年年有余红烧整鱼')
    || q.includes('整鱼')
    || q === WHOLE_FISH_RECIPE_ID;
}
