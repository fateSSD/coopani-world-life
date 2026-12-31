/**
 * 烹饪菜谱、成品菜格双向联动与职业/工坊能力聚合（2026-11-25）。
 *
 * - 「家常简食（simple）」零门槛免厨师证，如炭烤红薯、椒盐烤土豆、葱油拌面、番茄鸡蛋汤等；
 * - 「厨师招牌菜（chef）」需持「厨师证」或烹饪熟练度 ≥ 20（烘焙需小烤箱或厨师证），
 *   结合储物篮里的菜园作物与鸡/牛/鱼养殖产出，回复更高且能存进成品菜格直接上鱼市街摆料理摊。
 */

import { randomUUID } from 'node:crypto';
import {
  SEEDS,
  addCookedDish,
  addPantryItem,
  applyPlannedPantryConsumption,
  consumeCookedDish,
  consumePantryByIngredient,
  describePlannedSlotPick,
  inferIngredientId,
  pantryCountByIds,
  planRecipeIngredientConsumption,
  validateIngredientChoicesForRecipe,
  validateRawIngredientChoices,
  registerStallCategoryCatalog,
  type ConsumedPantryDetail,
  type CookedDishItem,
  type FarmHomeTier,
  type FarmPlot,
  type PantryItem,
  type StallCategory,
} from './farm.ts';

import { stampActivityZone } from './schedule.ts';
import type { LifeState, FestivalRuntimeState } from './state.ts';
import {
  DUMPLING_RECIPE_ID,
  FESTIVAL_RECIPES,
  FISH_SURPLUS_DISH_NAME,
  FISH_SURPLUS_TTL_MS,
  WHOLE_FISH_RECIPE_ID,
  capPositiveFacetDelta,
  clampCombinedPositiveFacets,
  isFishSurplusEligibleDate,
  matchesFishSurplusQuery,
  rollDumplingFortune,
  rollFestivalDishEgg,
  type FestivalAtlasSummary,
  type FestivalRecipeGroup,
  type FestivalRecipePreviewItem,
} from './festival-recipes.ts';
import { describeFestivalWindowForIds, localMomentFromMs, resolveActiveFestivals } from './festivals.ts';
export const INGREDIENT_QUALITY_BONUS: Record<OutputQualityId, number> = {
  common: 0,
  good: 0.03,
  fine: 0.07,
  exquisite: 0.12,
};

/** 按实耗份数加权计算原料品质对成品高品概率的加成，单次上限 +0.12；undefined/common 严格 +0。 */
export function calcIngredientQualityBonus(details: readonly ConsumedPantryDetail[] | undefined): number {
  if (!details || !details.length) return 0;
  let totalQty = 0;
  let weighted = 0;
  for (const d of details) {
    const qty = Math.max(0, Number(d.qty) || 0);
    if (qty <= 0) continue;
    totalQty += qty;
    weighted += qty * (INGREDIENT_QUALITY_BONUS[d.quality ?? 'common'] ?? 0);
  }
  if (totalQty <= 0) return 0;
  return Math.round(Math.min(0.12, weighted / totalQty) * 10000) / 10000;
}

export { planRecipeIngredientConsumption, applyPlannedPantryConsumption };
export type { ConsumedPantryDetail };
import { ANIMALS } from './ranch.ts';
import { debitWallet, reconcileExternalCashMutation, type MoneyState } from './wallet.ts';
import {
  CAREER_CRAFT_META, CAREER_CRAFT_ORDER, CERTS, JOBS, TIER_LABEL,
  certEffectiveQuote, certOf, certPrepScore, certSatisfies, checkCertRequirement,
  directWhaleForJob, jobAllowedAt, jobCraftCategory, jobCycleSpecOf, normalizeCityName, quoteJobPay,
  type CareerCraftKey, type DirectWhaleInfo, type JobDef, type JobTier,
} from './jobs.ts';
import {
  applyYieldBonus, EQUIP_CATALOG, EQUIP_MAINTAIN, normalizeMoodBonus,
  SKILL_DOMAIN_LABEL, findEquip, jobMaintainKey, equipMaintainName, sharedStudioRentalOf,
  jobOutputOf, OUTPUT_QUALITY_META, qualityOdds, rollWorkQuality, skillPayMultiplier, workOutputStackKey,
  type OutputQualityId, type SkillDomain, type WorkOutputItem,
} from './town-life.ts';
import {
  addKnowledgeProgress,
  KNOWLEDGE_DOMAIN_LABEL,
  knowledgeDomainForWorkbench,
  refreshKnowledgeDomainActivity,
  type KnowledgeDomain,
  type KnowledgeSystemState,
} from './knowledge.ts';
import { NEIGHBOR_COLLECTION_MAX_SLOTS, isNeighborWork, resolveWorkCraftTier } from './home-decor.ts';
import type { HomeDecorItemDef, HomeDecorState } from './home-decor.ts';
import {
  ITEM_BUFF_SLOT_LABEL,
  applyActiveItemBuff,
  MAIN_MEAL_SLOT,
  computeEffectivePassives,
  formatEffectSummary,
  itemBuffSlotDisplayLabel,
  normActiveItemBuffs,
  pruneExpiredItemBuffs,
  qualityBuff, previewEffect,
  resolveJobOutputEffect,
  scaleItemMoodDelta,
  type ActiveItemBuff,
  type ItemBuffSlot,
  type MealFlavorFamily,
  type WorkbenchItemEffect,
} from './item-effects.ts';
import { computeMoodBaselineOpts, applyMoodFacetDelta, computeTotalMood, defaultMoodFacets, resolveMoodProfile, type MoodFacets } from './mood-facets.ts';
import {
  buildMealOverflowNote,
  computeMealBuffModifiers,
  createActiveMealBuff,
  formatMainMealBuffSummary,
  formatMealEffectivePassives,
  getMealMatrixEntry,
  mealTierFromRecipeTier,
  MEAL_DIM_LABEL,
  normActiveMealBuff,
  normalizeMealQuality,
  projectActiveMealBuff,
  reallocateActiveMealBuff,
  resolveMealPresetForRecipe,
  validateMealAllocation,
  type ActiveMealBuff,
  type MealBuffDimension,
} from './meal-buff.ts';
import type { DlcEstateState } from './dlc-estate.ts';
import {
  DLC_CUISINE_RECIPES,
  evaluateCuisineUnlock,
  findCuisine,
  getRecipeCuisineId,
  recordCuisineCookMastery,
  type CuisineId,
} from './cuisines.ts';

export interface RecipeIngredientReq {
  label: string;
  anyOf: readonly string[];
  qty: number;
}

export interface RecipeDef {
  id: string;
  name: string;
  aliases: readonly string[];
  tier: 'simple' | 'chef' | 'feast';
  cuisineId?: CuisineId;
  festivalIds?: readonly string[];
  cityTag?: '兰州' | '北京' | '杭州' | '成都' | '广州';
  minutes: number;
  fuelCost: number;
  foodGain: number;
  funGain: number;
  energyGain?: number;
  cleanGain?: number;
  fitnessGain?: number;
  needEquip?: string;
  knowledgeReq?: Partial<Record<KnowledgeDomain, number>>;
  suggestedPrice: number;
  ingredients: readonly RecipeIngredientReq[];
  moodText: string;
  note: string;
}

export const RECIPES: readonly RecipeDef[] = [
  // -------- 家常简食（零门槛，无需厨师证） --------
  {
    id: 'roast_sweet_potato',
    name: '炭烤红薯',
    aliases: ['烤红薯', '烤蜜薯', '烤地瓜', '炭烤红薯'],
    tier: 'simple',
    minutes: 30,
    fuelCost: 1,
    foodGain: 38,
    funGain: 10,
    suggestedPrice: 12,
    ingredients: [{ label: '蜜薯红薯', anyOf: ['sweet_potato'], qty: 1 }],
    moodText: '捧着烫手焦香的烤红薯，整个人都暖融融的',
    note: '无需厨师证，一块蜜薯直接上炉烤出蜜糖香。',
  },
  {
    id: 'roast_potato',
    name: '椒盐烤土豆',
    aliases: ['烤土豆', '烤洋芋', '椒盐土豆'],
    tier: 'simple',
    minutes: 25,
    fuelCost: 1,
    foodGain: 36,
    funGain: 8,
    suggestedPrice: 11,
    ingredients: [{ label: '黄心土豆', anyOf: ['potato'], qty: 1 }],
    moodText: '外皮微焦内里绵软的烤土豆，撒点椒盐格外管饱',
    note: '无需厨师证，土豆烤得起沙就能开吃。',
  },
  {
    id: 'scallion_noodles',
    name: '葱油拌面',
    aliases: ['葱油面', '拌面', '香葱拌面'],
    tier: 'simple',
    minutes: 20,
    fuelCost: 2,
    foodGain: 35,
    funGain: 7,
    suggestedPrice: 14,
    ingredients: [{ label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 }],
    moodText: '滚油泼出葱香味儿，三两口嗦完一碗拌面太满足了',
    note: '无需厨师证，一把自家香葱配点常备挂面就能出锅。',
  },
  {
    id: 'stir_greens',
    name: '蒜蓉清炒时蔬',
    aliases: ['清炒青菜', '炒青菜', '炒菠菜', '清炒白菜', '炒时蔬'],
    tier: 'simple',
    minutes: 20,
    fuelCost: 2,
    foodGain: 34,
    funGain: 6,
    suggestedPrice: 15,
    ingredients: [{ label: '绿叶时蔬（青菜/菠菜/白菜）', anyOf: ['bokchoy', 'spinach', 'cabbage'], qty: 1 }],
    moodText: '翠绿爽脆的家常青菜下了肚，胃里清爽舒服',
    note: '无需厨师证，刚摘下的绿叶菜旺火快炒就鲜。',
  },
  {
    id: 'tomato_egg_soup',
    name: '番茄鸡蛋汤',
    aliases: ['番茄蛋汤', '西红柿鸡蛋汤', '西红柿蛋花汤'],
    tier: 'simple',
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 9,
    suggestedPrice: 18,
    ingredients: [
      { label: '沙瓤西红柿', anyOf: ['tomato'], qty: 1 },
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 1 },
    ],
    moodText: '酸甜鲜亮的番茄蛋花汤喝下去，浑身暖洋洋的',
    note: '无需厨师证，菜园西红柿配鸡舍鲜鸡蛋的国民搭配。',
  },
  {
    id: 'milk_egg_breakfast',
    name: '热牛奶配水煮蛋',
    aliases: ['牛奶鸡蛋', '水煮蛋', '热牛奶', '早点拼盘'],
    tier: 'simple',
    minutes: 15,
    fuelCost: 1,
    foodGain: 34,
    funGain: 7,
    energyGain: 4,
    suggestedPrice: 16,
    ingredients: [
      { label: '鲜牛奶', anyOf: ['milk'], qty: 1 },
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 1 },
    ],
    moodText: '热乎乎的鲜牛奶配溏心水煮蛋，一天都跟着有精神',
    note: '无需厨师证，温好鲜奶煮颗蛋，连精力也顺带提一点。',
  },
  {
    id: 'mushroom_porridge',
    name: '香菇青菜粥',
    aliases: ['香菇粥', '青菜粥', '菌菇青菜粥'],
    tier: 'simple',
    minutes: 35,
    fuelCost: 2,
    foodGain: 42,
    funGain: 8,
    suggestedPrice: 18,
    ingredients: [
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
      { label: '稻谷/绿叶菜', anyOf: ['rice', 'bokchoy', 'spinach'], qty: 1 },
    ],
    moodText: '小火咕嘟出来的香菇青菜粥，绵滑鲜香最养胃',
    note: '无需厨师证，一锅热粥暖心又养胃。',
  },
  {
    id: 'steamed_corn_pumpkin',
    name: '蒸甜玉米南瓜',
    aliases: ['蒸玉米', '蒸南瓜', '杂粮双蒸'],
    tier: 'simple',
    minutes: 25,
    fuelCost: 1,
    foodGain: 36,
    funGain: 7,
    suggestedPrice: 14,
    ingredients: [{ label: '甜玉米或板栗南瓜', anyOf: ['corn', 'pumpkin'], qty: 1 }],
    moodText: '金灿灿的蒸玉米和板栗南瓜，不加糖也甜滋滋的',
    note: '无需厨师证，上锅蒸熟即食。',
  },

  // -------- 厨师招牌菜（需「厨师证」或烹饪熟练度 ≥ 20） --------
  {
    id: 'tomato_beef_stew',
    name: '西红柿炖牛腩',
    aliases: ['番茄牛腩', '番茄炖牛腩', '西红柿牛肉'],
    tier: 'chef',
    minutes: 60,
    fuelCost: 4,
    foodGain: 62,
    funGain: 16,
    energyGain: 5,
    fitnessGain: 0.2,
    suggestedPrice: 46,
    ingredients: [
      { label: '沙瓤西红柿', anyOf: ['tomato'], qty: 1 },
      { label: '精选牛肉', anyOf: ['beef'], qty: 1 },
      { label: '土豆或胡萝卜', anyOf: ['potato', 'carrot'], qty: 1 },
    ],
    moodText: '浓稠酸甜的番茄牛腩炖得酥烂，光闻汤汁就幸福感爆棚',
    note: '厨师硬菜，高饱腹还补精力，在鱼市街极其抢手。',
  },
  {
    id: 'mushroom_chicken_pot',
    name: '鲜香菇滑鸡煲',
    aliases: ['香菇滑鸡', '滑鸡煲', '香菇炖鸡'],
    tier: 'chef',
    minutes: 55,
    fuelCost: 3,
    foodGain: 56,
    funGain: 14,
    energyGain: 3,
    suggestedPrice: 38,
    ingredients: [
      { label: '椴木鲜香菇或怀柔板栗仁', anyOf: ['mushroom', 'chestnut'], qty: 1 },
      { label: '土鸡肉', anyOf: ['chicken_meat'], qty: 1 },
    ],
    moodText: '砂锅掀盖那一刻，菌菇和土鸡肉的醇香扑满整间屋子',
    note: '厨师招牌砂锅菜，肉嫩汤浓。',
  },
  {
    id: 'fish_tofu_soup',
    name: '奶白鲜鱼豆腐汤',
    aliases: ['鱼汤', '鲜鱼豆腐汤', '奶白鱼汤', '鲫鱼豆腐汤'],
    tier: 'chef',
    minutes: 50,
    fuelCost: 3,
    foodGain: 54,
    funGain: 14,
    energyGain: 4,
    suggestedPrice: 36,
    ingredients: [
      { label: '塘养鲜鱼/鲈鱼', anyOf: ['fresh_fish'], qty: 1 },
      { label: '金粒黄豆（点豆腐）', anyOf: ['soybean'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '熬成奶白色的鲜鱼豆腐汤鲜掉眉毛，喝完浑身舒坦',
    note: '大肥鱼（鲸鱼）吃塘鱼天经地义！配自家黄豆磨的嫩豆腐一绝。',
  },
  {
    id: 'scallion_braised_fish',
    name: '葱烧嫩鲜鱼',
    aliases: ['葱烧鱼', '红烧鲜鱼', '红烧草鱼', '清蒸鲈鱼'],
    tier: 'chef',
    minutes: 50,
    fuelCost: 3,
    foodGain: 55,
    funGain: 15,
    suggestedPrice: 40,
    ingredients: [
      { label: '塘养鲜鱼/鲈鱼', anyOf: ['fresh_fish'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '鱼肉蒜瓣似的嫩滑入味，葱香浓郁得停不下筷子',
    note: '考验火候的厨师拿手菜，成菜油润鲜亮。',
  },
  {
    id: 'lotus_radish_beef',
    name: '莲藕萝卜炖牛腩',
    aliases: ['莲藕牛腩', '萝卜炖牛肉', '莲藕萝卜汤'],
    tier: 'chef',
    minutes: 60,
    fuelCost: 4,
    foodGain: 60,
    funGain: 15,
    energyGain: 4,
    suggestedPrice: 44,
    ingredients: [
      { label: '浅滩嫩莲藕', anyOf: ['lotus'], qty: 1 },
      { label: '水润白萝卜', anyOf: ['radish'], qty: 1 },
      { label: '精选牛肉', anyOf: ['beef'], qty: 1 },
    ],
    moodText: '粉糯拉丝的嫩藕和清甜萝卜吸饱牛腩肉汁，冬日一绝',
    note: '水乡莲藕与牧场牛肉的顶级炖菜。',
  },
  {
    id: 'braised_eggplant_chicken',
    name: '酱烧茄子鸡丁',
    aliases: ['茄子鸡丁', '鱼香茄子鸡', '酱烧茄子'],
    tier: 'chef',
    minutes: 45,
    fuelCost: 3,
    foodGain: 52,
    funGain: 13,
    suggestedPrice: 34,
    ingredients: [
      { label: '紫皮长茄与辣椒', anyOf: ['eggplant'], qty: 1 },
      { label: '土鸡肉', anyOf: ['chicken_meat'], qty: 1 },
    ],
    moodText: '紫皮长茄烧得软糯入味，裹着嫩滑鸡丁拌两碗饭都不够',
    note: '色香味俱全的厨师下饭菜。',
  },
  {
    id: 'creamy_corn_pumpkin_soup',
    name: '奶香玉米南瓜浓汤',
    aliases: ['奶油浓汤', '南瓜浓汤', '玉米浓汤'],
    tier: 'chef',
    minutes: 40,
    fuelCost: 3,
    foodGain: 48,
    funGain: 15,
    suggestedPrice: 32,
    ingredients: [
      { label: '水果甜玉米', anyOf: ['corn'], qty: 1 },
      { label: '板栗南瓜', anyOf: ['pumpkin'], qty: 1 },
      { label: '鲜牛奶', anyOf: ['milk'], qty: 1 },
    ],
    moodText: '丝滑金黄的奶油南瓜玉米浓汤，像把秋天的阳光端上桌',
    note: '牧场鲜奶与甜玉米南瓜熬制的高颜值西式浓汤。',
  },
  {
    id: 'strawberry_cream_cake',
    name: '奶油草莓小蛋糕',
    aliases: ['草莓蛋糕', '奶油蛋糕', '草莓点心'],
    tier: 'chef',
    minutes: 55,
    fuelCost: 4,
    foodGain: 44,
    funGain: 22,
    needEquip: 'oven',
    suggestedPrice: 42,
    ingredients: [
      { label: '奶油草莓与青梅', anyOf: ['strawberry'], qty: 1 },
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 1 },
      { label: '鲜牛奶', anyOf: ['milk'], qty: 1 },
    ],
    moodText: '刚出炉的松软戚风抹上鲜奶霜，点缀红宝石似的草莓太治愈了',
    note: '需厨师证（或烹饪≥20）与家用小烤箱，娱乐加成极高。',
  },
  {
    id: 'winter_melon_chicken_soup',
    name: '冬瓜菌菇老鸡汤',
    aliases: ['冬瓜鸡汤', '菌菇鸡汤', '老鸡汤'],
    tier: 'chef',
    minutes: 55,
    fuelCost: 3,
    foodGain: 55,
    funGain: 14,
    energyGain: 4,
    suggestedPrice: 36,
    ingredients: [
      { label: '粉皮冬瓜', anyOf: ['winter_melon'], qty: 1 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
      { label: '土鸡肉', anyOf: ['chicken_meat'], qty: 1 },
    ],
    moodText: '清澈甘甜的冬瓜菌菇鸡汤一口润进心里，夏秋最舒坦',
    note: '解暑养神的厨师功夫汤。',
  },
  {
    id: 'cabbage_fish_hotpot',
    name: '白菜鲜鱼暖锅',
    aliases: ['鲜鱼暖锅', '白菜鱼锅', '暖锅'],
    tier: 'chef',
    minutes: 55,
    fuelCost: 4,
    foodGain: 58,
    funGain: 16,
    suggestedPrice: 42,
    ingredients: [
      { label: '黄心大白菜', anyOf: ['cabbage'], qty: 1 },
      { label: '水润白萝卜', anyOf: ['radish'], qty: 1 },
      { label: '塘养鲜鱼/鲈鱼', anyOf: ['fresh_fish'], qty: 1 },
    ],
    moodText: '咕嘟冒泡的白菜萝卜鲜鱼暖锅，热气蒸腾得屋里都亮堂了',
    note: '适合多人共享和摆摊的冬日招牌大菜。',
  },
  // -------- 新增 27 道三档菜谱（农牧 18 + 兰州 5 + 北京 4） --------
  { id: 'chilled_melon_plate', name: '冰镇鲜切瓜果盘', aliases: ['瓜果盘', '冰镇西瓜', '切香瓜'], tier: 'simple', minutes: 15, fuelCost: 1, foodGain: 28, funGain: 11, energyGain: 2, suggestedPrice: 15, ingredients: [{ label: '脆甜香瓜或大西瓜', anyOf: ['melon', 'watermelon'], qty: 1 }], moodText: '冰爽清甜的鲜切瓜果下肚，燥意瞬间散了一半', note: '零门槛快手鲜果拼盘。' },
  { id: 'steamed_quail_custard', name: '嫩滑鹌鹑蛋羹', aliases: ['鹌鹑蛋羹', '蒸蛋羹'], tier: 'simple', minutes: 20, fuelCost: 1, foodGain: 34, funGain: 9, suggestedPrice: 15, ingredients: [{ label: '鹌鹑蛋', anyOf: ['quail_egg'], qty: 2 }, { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 }], moodText: '颤巍巍像布丁似的鹌鹑蛋羹，滴两滴香油格外鲜滑', note: '零门槛快手蒸菜。' },
  { id: 'boiled_water_caltrop', name: '盐水煮嫩菱角', aliases: ['煮菱角', '盐水菱角'], tier: 'simple', minutes: 20, fuelCost: 1, foodGain: 32, funGain: 8, suggestedPrice: 14, ingredients: [{ label: '塘边嫩菱角', anyOf: ['water_caltrop'], qty: 1 }], moodText: '一边剥菱角一边听风，粉甜脆嫩带着浅塘清气', note: '零门槛水乡小食。' },
  { id: 'fresh_soy_milk', name: '现磨香浓热豆浆', aliases: ['热豆浆', '现磨豆浆'], tier: 'simple', minutes: 20, fuelCost: 1, foodGain: 26, funGain: 8, energyGain: 4, suggestedPrice: 13, ingredients: [{ label: '金粒黄豆', anyOf: ['soybean'], qty: 1 }], moodText: '刚滤好的热豆浆醇香顺滑，捧在手里暖和极了', note: '零门槛早点，兼顾微补精力。' },
  { id: 'honey_stewed_pear', name: '蜂蜜冰糖炖雪梨', aliases: ['冰糖炖梨', '炖雪梨'], tier: 'simple', minutes: 30, fuelCost: 2, foodGain: 30, funGain: 12, energyGain: 3, suggestedPrice: 20, ingredients: [{ label: '冰糖翠冠梨或兰州甜百合干', anyOf: ['pear', 'lily_dry'], qty: 1 }, { label: '百花蜜', anyOf: ['honey'], qty: 1 }], moodText: '清甜润喉的炖雪梨带着淡淡花蜜香，喝完嗓子舒服多了', note: '零门槛清润甜汤。' },
  { id: 'purple_yam_porridge', name: '紫薯糯香杂粮粥', aliases: ['紫薯粥', '杂粮粥'], tier: 'simple', minutes: 30, fuelCost: 2, foodGain: 40, funGain: 9, suggestedPrice: 18, ingredients: [{ label: '紫心糯紫薯或怀柔板栗仁', anyOf: ['purple_yam', 'chestnut'], qty: 1 }, { label: '稻谷或冬小麦', anyOf: ['rice', 'wheat'], qty: 1 }], moodText: '熬出淡淡紫色的热粥软糯清甜，喝一碗格外踏实', note: '零门槛高饱腹主食粥。' },
  { id: 'lz_huizhou_bean', name: '冰镇灰豆子', aliases: ['灰豆子', '兰州灰豆子'], tier: 'simple', cityTag: '兰州', minutes: 30, fuelCost: 1, foodGain: 32, funGain: 11, energyGain: 2, suggestedPrice: 14, ingredients: [{ label: '金粒黄豆', anyOf: ['soybean'], qty: 1 }, { label: '百花蜜或红枣糖', anyOf: ['honey', 'rice'], qty: 1 }], moodText: '绵沙清甜的一碗灰豆子，冬暖夏凉最解馋', note: '兰州经典平价甜粥。' },
  { id: 'lz_milk_egg_laozao', name: '牛奶鸡蛋醪糟', aliases: ['鸡蛋醪糟', '牛奶醪糟'], tier: 'simple', cityTag: '兰州', minutes: 20, fuelCost: 2, foodGain: 38, funGain: 16, energyGain: 4, suggestedPrice: 19, ingredients: [{ label: '鲜牛奶', anyOf: ['milk'], qty: 1 }, { label: '鲜鸡蛋', anyOf: ['egg'], qty: 1 }, { label: '水乡稻谷', anyOf: ['rice'], qty: 1 }], moodText: '奶香裹着微甜酒酿和细嫩蛋花，夜里喝一碗满心治愈', note: '兰州夜市人气暖饮，情绪回馈极佳。' },
  { id: 'lz_jiangshui_noodle', name: '爽口浆水面', aliases: ['浆水面', '酸菜浆水面'], tier: 'simple', cityTag: '兰州', minutes: 25, fuelCost: 2, foodGain: 40, funGain: 12, suggestedPrice: 16, ingredients: [{ label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 }, { label: '绿叶时蔬', anyOf: ['bokchoy', 'spinach', 'cabbage'], qty: 1 }, { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 }], moodText: '微酸清爽的浆水汤头一泼，连汤带面嗦得干干净净', note: '兰州夏日解腻主力，自动触发面食加成。' },

  { id: 'crucian_tofu_soup', name: '奶白嫩鲫鱼豆腐汤', aliases: ['鲫鱼汤', '嫩鲫鱼豆腐汤'], tier: 'chef', minutes: 50, fuelCost: 3, foodGain: 56, funGain: 15, energyGain: 4, suggestedPrice: 38, ingredients: [{ label: '鲜鲫鱼', anyOf: ['crucian_fish'], qty: 1 }, { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 }, { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 }], moodText: '小火滚出雪白浓汤，鲜鲫鱼配嫩豆腐一口入魂', note: '厨师招牌塘鲜汤品。' },
  { id: 'stir_river_shrimp', name: '碧绿清炒青虾仁', aliases: ['清炒虾仁', '炒青虾'], tier: 'chef', minutes: 40, fuelCost: 3, foodGain: 50, funGain: 16, energyGain: 3, suggestedPrice: 40, ingredients: [{ label: '鲜青虾', anyOf: ['river_shrimp'], qty: 1 }, { label: '脆茭白或香葱', anyOf: ['wild_rice_stem', 'scallion'], qty: 1 }], moodText: '晶莹弹牙的青虾仁点缀脆嫩茭白，清鲜得恰到好处', note: '水乡快火小炒硬菜。' },
  { id: 'braised_bamboo_pork', name: '浓油焖茭白五花', aliases: ['油焖茭白', '茭白炒肉'], tier: 'chef', minutes: 50, fuelCost: 3, foodGain: 58, funGain: 15, energyGain: 3, suggestedPrice: 42, ingredients: [{ label: '水乡脆茭白', anyOf: ['wild_rice_stem'], qty: 1 }, { label: '冷鲜五花排骨', anyOf: ['pork'], qty: 1 }], moodText: '吸饱红烧肉汁的脆茭白油亮咸甜，配米饭香极了', note: '消化黑猪冷鲜肉与浅滩茭白的下饭王。' },
  { id: 'peach_seared_duck', name: '嫩煎蜜桃鸭胸肉', aliases: ['香煎鸭胸', '蜜桃鸭胸'], tier: 'chef', minutes: 45, fuelCost: 4, foodGain: 54, funGain: 17, energyGain: 4, suggestedPrice: 44, ingredients: [{ label: '冷鲜鸭胸肉', anyOf: ['duck_meat'], qty: 1 }, { label: '粉嫩水蜜桃', anyOf: ['peach'], qty: 1 }], moodText: '鸭皮煎得酥香不腻，配焦糖微烤的水蜜桃果香四溢', note: '果肉搭配的精致厨师料理。' },
  { id: 'duck_egg_gold_noodle', name: '咸蛋黄流沙拌面', aliases: ['蛋黄拌面', '流沙面'], tier: 'chef', minutes: 40, fuelCost: 3, foodGain: 54, funGain: 16, energyGain: 2, suggestedPrice: 36, ingredients: [{ label: '青壳鸭蛋', anyOf: ['duck_egg'], qty: 1 }, { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 }, { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 }], moodText: '起沙流油的鸭蛋黄裹满筋道面条，香气直往鼻子里钻', note: '自动触发面食加成。' },
  { id: 'blueberry_goat_pancake', name: '蓝莓羊奶松饼', aliases: ['蓝莓松饼', '羊奶松饼'], tier: 'chef', minutes: 45, fuelCost: 3, foodGain: 46, funGain: 19, energyGain: 3, suggestedPrice: 40, ingredients: [{ label: '爆浆蓝莓', anyOf: ['blueberry'], qty: 1 }, { label: '鲜羊奶', anyOf: ['goat_milk'], qty: 1 }, { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 }], moodText: '蓬松温热的羊奶松饼盖满爆浆蓝莓，像把下午茶搬回家', note: '自动触发面饼加成，高娱乐甜品餐。' },
  { id: 'lz_beef_noodle', name: '一清二白牛肉面', aliases: ['兰州牛肉面', '牛肉面', '拉面'], tier: 'chef', cityTag: '兰州', minutes: 45, fuelCost: 3, foodGain: 58, funGain: 15, energyGain: 4, suggestedPrice: 36, ingredients: [{ label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 }, { label: '精选牛肉', anyOf: ['beef'], qty: 1 }, { label: '水润白萝卜', anyOf: ['radish'], qty: 1 }, { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 }], moodText: '汤清萝卜白、辣油红亮面筋道，一碗下肚满身热气', note: '兰州头牌面食，自动触发面食加成。' },
  { id: 'bj_zhajiang_noodle', name: '老北京小碗干炸酱面', aliases: ['炸酱面', '老北京炸酱面'], tier: 'chef', cityTag: '北京', minutes: 45, fuelCost: 3, foodGain: 56, funGain: 16, energyGain: 3, suggestedPrice: 38, ingredients: [{ label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 }, { label: '冷鲜五花排骨', anyOf: ['pork'], qty: 1 }, { label: '黄豆或京式甜面酱', anyOf: ['soybean', 'sweet_sauce'], qty: 1 }], moodText: '浓香小碗干炸酱拌上脆爽菜码，越嚼越有老胡同味儿', note: '北京特色家常面，自动触发面食加成。' },
  { id: 'bj_mending_pie', name: '现烙门钉肉饼', aliases: ['门钉肉饼', '牛肉馅饼'], tier: 'chef', cityTag: '北京', minutes: 40, fuelCost: 3, foodGain: 58, funGain: 15, energyGain: 4, suggestedPrice: 36, ingredients: [{ label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 }, { label: '精选牛肉', anyOf: ['beef'], qty: 1 }, { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 }], moodText: '焦脆薄皮里兜着鲜烫葱香牛肉汤汁，咬一口格外解馋', note: '北京经典面饼，自动触发面食加成。' },

  { id: 'steamed_mandarin_fish', name: '清蒸鲜肥鳜鱼', aliases: ['清蒸鳜鱼', '肥鳜鱼', '清蒸芦花肥鳜鱼'], tier: 'feast', minutes: 60, fuelCost: 5, foodGain: 68, funGain: 22, energyGain: 6, suggestedPrice: 68, ingredients: [{ label: '肥鳜鱼', anyOf: ['mandarin_fish'], qty: 1 }, { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 }, { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 }], moodText: '蒜瓣似的鳜鱼肉鲜嫩清甜，满屋都是宴客鲜香', note: '三档私房主厨顶配水产硬菜。' },
  { id: 'lotus_pork_rib_soup', name: '荷香莲藕排骨老火汤', aliases: ['莲藕排骨汤', '藕汤'], tier: 'feast', minutes: 65, fuelCost: 5, foodGain: 70, funGain: 20, energyGain: 8, suggestedPrice: 62, ingredients: [{ label: '浅滩嫩莲藕', anyOf: ['lotus'], qty: 1 }, { label: '冷鲜五花排骨', anyOf: ['pork'], qty: 1 }, { label: '水润白萝卜或怀柔板栗仁', anyOf: ['radish', 'chestnut'], qty: 1 }], moodText: '粉藕拉丝、排骨酥软，浓醇热汤把一整天的疲惫都抚平了', note: '三档私房主厨顶饱回精力大汤。' },
  { id: 'pigeon_lotus_tonic', name: '慢炖老鸽莲藕滋补盅', aliases: ['老鸽汤', '老鸽炖盅'], tier: 'feast', minutes: 70, fuelCost: 5, foodGain: 66, funGain: 20, energyGain: 9, fitnessGain: 0.3, suggestedPrice: 66, ingredients: [{ label: '冷鲜老鸽食材', anyOf: ['pigeon_meat'], qty: 1 }, { label: '浅滩嫩莲藕或兰州甜百合干', anyOf: ['lotus', 'lily_dry'], qty: 1 }, { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 }], moodText: '清澈金黄的慢炖滋补汤，喝完手脚温热元气满满', note: '三档主厨滋补炖盅，兼顾补体能。' },
  { id: 'fig_goat_cheese_bread', name: '无花果羊奶酪欧包', aliases: ['无花果欧包', '奶酪欧包'], tier: 'feast', needEquip: 'oven', minutes: 60, fuelCost: 5, foodGain: 56, funGain: 26, energyGain: 5, suggestedPrice: 58, ingredients: [{ label: '蜜汁无花果', anyOf: ['fig'], qty: 1 }, { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 }, { label: '鲜羊奶', anyOf: ['goat_milk'], qty: 1 }], moodText: '刚出窑炉的麦香欧包切开满是无花果与奶酪香，幸福感溢出来', note: '需厨师证、烹饪≥40 与家用小烤箱。' },
  { id: 'loquat_kumquat_brew', name: '枇杷金桔蜜渍冰酿', aliases: ['枇杷冰酿', '金桔冰饮'], tier: 'feast', minutes: 45, fuelCost: 4, foodGain: 36, funGain: 28, energyGain: 6, suggestedPrice: 54, ingredients: [{ label: '黄金枇杷', anyOf: ['loquat'], qty: 1 }, { label: '蜜香小金桔', anyOf: ['kumquat'], qty: 1 }, { label: '百花蜜', anyOf: ['honey'], qty: 1 }, { label: '清凉薄荷', anyOf: ['mint'], qty: 1 }], moodText: '琥珀色果酿冰凉清润，花蜜与柑橘香气在舌尖久久不散', note: '三档私房主厨超高情绪特饮。' },
  { id: 'persimmon_osmanthus_tart', name: '霜降甜柿桂花千层酥', aliases: ['甜柿千层酥', '桂花甜柿塔'], tier: 'feast', needEquip: 'oven', minutes: 60, fuelCost: 5, foodGain: 48, funGain: 30, energyGain: 4, suggestedPrice: 64, ingredients: [{ label: '红灯甜柿子', anyOf: ['persimmon'], qty: 1 }, { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 }, { label: '鲜鸡蛋或青壳鸭蛋', anyOf: ['egg', 'duck_egg'], qty: 1 }, { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 }], moodText: '层层掉渣的金黄酥皮托着蜜甜柿肉与桂花香，堪称私房绝作', note: '需厨师证、烹饪≥40 与家用小烤箱，娱乐拉满。' },
  { id: 'lz_hand_mutton', name: '椒盐手抓羔羊肉', aliases: ['手抓羊肉', '兰州手抓'], tier: 'feast', cityTag: '兰州', minutes: 65, fuelCost: 5, foodGain: 68, funGain: 22, energyGain: 6, suggestedPrice: 66, ingredients: [{ label: '冷鲜精选羊肉', anyOf: ['mutton'], qty: 1 }, { label: '香葱与罗勒或花椒', anyOf: ['scallion', 'spice_pack'], qty: 1 }], moodText: '鲜嫩不膻的羔羊肉蘸一点椒盐，大口吃肉满身暖洋洋', note: '兰州待客硬菜，消化奶山羊冷鲜羊肉。' },
  { id: 'bj_roast_duck_wrap', name: '焦脆烤鸭荷叶卷', aliases: ['烤鸭卷饼', '烤鸭荷叶卷'], tier: 'feast', cityTag: '北京', needEquip: 'oven', minutes: 60, fuelCost: 5, foodGain: 64, funGain: 24, energyGain: 5, suggestedPrice: 64, ingredients: [{ label: '冷鲜鸭胸肉', anyOf: ['duck_meat'], qty: 1 }, { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 }, { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 }], moodText: '薄韧春饼卷上酥脆鸭片与葱丝甜酱，满口京味满足感', note: '北京招牌私房菜，自动触发面饼加成。' },
  { id: 'bj_copper_hotpot', name: '炭火铜锅涮鲜羊肉', aliases: ['铜锅涮肉', '老北京涮羊肉'], tier: 'feast', cityTag: '北京', minutes: 65, fuelCost: 5, foodGain: 72, funGain: 26, energyGain: 7, suggestedPrice: 68, ingredients: [{ label: '冷鲜精选羊肉', anyOf: ['mutton'], qty: 1 }, { label: '黄心大白菜', anyOf: ['cabbage'], qty: 1 }, { label: '水润白萝卜', anyOf: ['radish'], qty: 1 }], moodText: '清水滚锅涮出鲜嫩羊肉配热气腾腾的大白菜，冬日顶配享受', note: '北京冬日招牌大餐。' },
];

/** 存的是开工时的配方、品相与实耗，读档或中途更换工坊包都无需重新抽取。 */
export type PendingCraft = {
  label: string;
  aliases?: string[];
  refundCash?: number;
  refundItems?: PantryItem[];
} & (
  | { kind: 'work_output'; workOutput: WorkOutputItem; knowledgeDomain: KnowledgeDomain; efficiency: number }
  | { kind: 'cooked_dish'; cookedDish: Omit<CookedDishItem, 'id'>; cuisineId?: CuisineId; fitnessGain: number; knowledgeGain: number; funBonus: number }
);

export interface PendingMealReward {
  mealBuff?: {
    profile?: Pick<ActiveMealBuff, 'affinities' | 'flavorFamily'>;
    recipeId: string;
    name: string;
    tier: 'simple' | 'chef' | 'feast';
    quality: OutputQualityId;
    cuisineId?: CuisineId;
    mealAllocation?: Record<MealBuffDimension, number>;
  };
  moodFacetsDelta?: Partial<Record<'cozy' | 'focus' | 'pride' | 'fatigue' | 'gloom', number>>;
  moodletSpecs?: Array<{ source: string; text: string; kind: 'good' | 'bad'; hours: number }>;
  clearBadMood?: boolean;
  extraEnergyGain?: number;
  extraFun?: number;
  festivalNote?: string;
  dumplingFortune?: 'coin' | 'sweet' | 'plain';
  festivalEgg?: string;
  fishSurplus?: { dateKey: string; dishName: string; quality: OutputQualityId };
  clearFishSurplus?: boolean;
  atHome?: boolean;
  dumplingApplied?: boolean;
  memoryTexts?: string[];
}

export interface PendingConsumeReward {
  foodGain?: number;
  funGain?: number;
  energyGain?: number;
  energyBoost?: number;
  skipEnergyBoost?: boolean;
  moodFacetsDelta?: Partial<MoodFacets>;
  buff?: WorkbenchItemEffect['buff'];
  buffQuality?: OutputQualityId;
  buffSourceItemId?: string;
  buffItemName?: string;
  knowGain?: number;
  knowledgeProgress?: { amount: number; domain: KnowledgeDomain; efficiency: number };
  skillExp?: { domain: SkillDomain; amount: number };
  moodlet?: { source: string; text: string; hours: number };
  farmBoost?: 'fertilizer' | 'fish_bait' | 'fert_compost' | 'feed_grain_mix';
  farmBoostItemName?: string;
  farmBoostMaterialCost?: number;
  atHome?: boolean;
  memoryTexts?: string[];
}

export interface PendingUsageReceipt {
  owner: string;
  source: 'shop' | 'stall';
  orderId: string;
  itemName: string;
  makerName?: string;
  itemId?: string;
}

export interface PendingUsageReport extends PendingUsageReceipt {
  dedupKey: string;
}

export interface RecipeHostState {
  home: { tier: FarmHomeTier };
  job: { what: string; id: string; daily: number; certs: string[]; lastAt: string; days: number };
  money: MoneyState;
  vitals: { food: number; energy: number; clean: number; fun: number; social: number };
  knowledge: number;
  knowledgeSystem?: KnowledgeSystemState;
  fitness: number;
  skills?: Partial<Record<SkillDomain, number>>;
  trained?: Partial<Record<SkillDomain, number>>;
  gear?: string[];
  homeDecor?: HomeDecorState;
  pantry: PantryItem[];
  cookedDishes?: CookedDishItem[];
  activeItemBuffs?: ActiveItemBuff[];
  /** 单 23：当前生效中的膳食点数调和 Buff（新正餐唯一生效源）。 */
  activeMealBuff?: ActiveMealBuff | null;
  asleepFrom: string;
  asleepUntil: string;
  busyLease?: { mode?: string; until?: string } | null;
  activity?: {
    kind: 'act' | 'work';
    id: string;
    label: string;
    from: string;
    until: string;
    minutes: number;
    perMin: Partial<Record<'food' | 'energy' | 'clean' | 'fun' | 'social', number>>;
    knowPerMin?: number;
    costPerMin?: number;
    costAcc?: number;
    costPaid?: number;
    mood?: { text: string; kind: 'good' | 'bad'; hours: number };
    scene?: string;
    startedFull?: boolean;
    skipActMoodFacetDelta?: boolean;
    pendingCraft?: PendingCraft;
    pendingMeal?: PendingMealReward;
    pendingConsume?: PendingConsumeReward;
    pendingUsageReceipt?: PendingUsageReceipt;
  } | null;
  tellable: { id: string; text: string; at: string; said: boolean }[];
  moodlets: { id: string; source: string; text: string; kind: 'good' | 'bad'; expiresAt: string }[];
  mood?: number;
  moodFacets?: MoodFacets;
  dlcEstate?: DlcEstateState;
  festivalState?: FestivalRuntimeState;
  farm?: { plots: FarmPlot[] };
  workOutputs?: WorkOutputItem[];
  drinkEnergyLastAt?: string | null;
  drinkEnergyActivityKey?: string | null;
  nagged?: Record<string, string>;
  usageReceiptRecordedKeys?: string[];
  pendingUsageReports?: PendingUsageReport[];
  updatedAt: string;
}

export function checkDrinkEnergyCooldown(
  state: { activity?: { id: string; from: string; until?: string } | null; drinkEnergyLastAt?: string | null; drinkEnergyActivityKey?: string | null },
  now: Date,
): { ok: boolean; usedThisShift: boolean; cooldownLeftMs: number; actKey: string } {
  const nowMs = now.getTime();
  const act = state.activity;
  const actActive = Boolean(act && (act.until === undefined || Date.parse(act.until) > nowMs));
  const actKey = actActive && act ? `${act.id}:${act.from}` : '';
  const usedThisShift = Boolean(actKey && state.drinkEnergyActivityKey === actKey);
  const lastMs = state.drinkEnergyLastAt ? Date.parse(state.drinkEnergyLastAt) : NaN;
  const cooldownLeftMs = Number.isFinite(lastMs) ? Math.max(0, lastMs + DRINK_ENERGY_COOLDOWN_MS - nowMs) : 0;
  return { ok: !usedThisShift && cooldownLeftMs <= 0, usedThisShift, cooldownLeftMs, actKey };
}

export interface ConsumeGuardResult {
  ok: boolean;
  reason?: string;
  emergencyWorkSip?: boolean;
  skipEnergyBoost?: boolean;
}

export function checkConsumeGuards(
  state: RecipeHostState,
  opts: {
    now: Date;
    foodGain: number;
    energyBoost: number;
    hasOtherEffects: boolean;
    minutes: number;
    isUseNow?: boolean;
    portableEnergyWork?: boolean;
    /** 仅值班休息窗短吃特产（use_specialty）显式放行；其它入口不得占用值班休息窗。 */
    allowDutyBreak?: boolean;
  },
): ConsumeGuardResult {
  const nowMs = opts.now.getTime();
  const asleepUntil = state.asleepUntil ? Date.parse(state.asleepUntil) : NaN;
  if (Number.isFinite(asleepUntil) && asleepUntil > nowMs) {
    return { ok: false, reason: '你这会儿正睡着，起来之后再吃喝吧。' };
  }
  const lease = state.busyLease && state.busyLease.until && Date.parse(state.busyLease.until) > nowMs
    ? state.busyLease : null;
  if (lease && lease.mode !== 'duty-break') {
    return { ok: false, reason: '你当前被独占占用，忙完这一阵再吃喝吧。' };
  }
  if (lease?.mode === 'duty-break') {
    if (opts.allowDutyBreak !== true) {
      return { ok: false, reason: '你正在值班休息占用中，这会儿不能享用这类吃喝，等休息窗结束再说。' };
    }
    const leftMs = Date.parse(lease.until!) - nowMs;
    if (leftMs < Math.max(1, opts.minutes) * 60_000) {
      return { ok: false, reason: `工间休息只剩 ${Math.max(1, Math.ceil(leftMs / 60_000))} 分钟，不够 ${opts.minutes} 分钟吃喝，等手上这班结束再说。` };
    }
  }
  const act = state.activity && Date.parse(state.activity.until) > nowMs ? state.activity : null;
  let emergencyWorkSip = false;
  if (act) {
    const realWork = act.kind === 'work' && !lease;
    if (opts.portableEnergyWork && realWork && opts.energyBoost > 0 && act.id !== 'sleep') {
      emergencyWorkSip = true;
    } else {
      return { ok: false, reason: `你正在「${act.label}」，这会儿腾不出手来吃喝，等这段结束再享用。` };
    }
  }
  if (opts.foodGain > 0 && state.vitals.food >= 98) {
    return { ok: false, reason: '你已经吃得很饱了（饱腹已满），这会儿实在吃不下了，先收着下顿再吃吧。' };
  }
  let skipEnergyBoost = false;
  if (opts.energyBoost > 0) {
    const cd = checkDrinkEnergyCooldown(state, opts.now);
    if (!cd.ok) {
      if (opts.isUseNow || emergencyWorkSip) {
        const why = cd.usedThisShift ? '本班已经喝过 1 次提神饮品' : `回精冷却还剩约 ${Math.max(1, Math.ceil(cd.cooldownLeftMs / 60_000))} 分钟`;
        return { ok: false, reason: `茶饮提神${why}，这杯先留着晚点再喝。` };
      }
      if (opts.hasOtherEffects) {
        skipEnergyBoost = true;
      } else {
        const why = cd.usedThisShift ? '本班已经喝过 1 次提神饮品' : `回精冷却还剩约 ${Math.max(1, Math.ceil(cd.cooldownLeftMs / 60_000))} 分钟`;
        return { ok: false, reason: `茶饮提神${why}，这杯纯回精饮品先留着晚点再喝。` };
      }
    }
  }
  return { ok: true, ...(emergencyWorkSip ? { emergencyWorkSip: true } : {}), ...(skipEnergyBoost ? { skipEnergyBoost: true } : {}) };
}

export function startSnackDrinkActivity(
  state: RecipeHostState,
  opts: {
    name: string;
    minutes: number;
    now: Date;
    pendingConsume: PendingConsumeReward;
    pendingUsageReceipt?: PendingUsageReceipt;
    label?: string;
    scene?: string;
  },
): number {
  const m = Math.max(1, Math.round(opts.minutes || 3));
  state.asleepFrom = '';
  state.asleepUntil = '';
  state.activity = {
    kind: 'act',
    id: 'snack_drink',
    label: opts.label ?? `享用「${opts.name}」`,
    from: opts.now.toISOString(),
    until: new Date(opts.now.getTime() + m * 60_000).toISOString(),
    minutes: m,
    perMin: { food: 0, fun: 0, energy: 0, clean: 0, social: 0 },
    scene: opts.scene ?? '家里餐桌前',
    skipActMoodFacetDelta: true,
    pendingConsume: opts.pendingConsume,
    ...(opts.pendingUsageReceipt ? { pendingUsageReceipt: opts.pendingUsageReceipt } : {}),
  };
  stampActivityZone(state as unknown as LifeState);
  state.updatedAt = opts.now.toISOString();
  return m;
}

export function recordUsageReceiptOnComplete(
  state: { usageReceiptRecordedKeys?: string[]; pendingUsageReports?: PendingUsageReport[]; tellable?: Array<{ id: string; text: string; at: string; said: boolean }> },
  receipt: PendingUsageReceipt | undefined,
  now: Date,
): { recorded: boolean; dedupKey?: string } {
  if (!receipt || !receipt.orderId) return { recorded: false };
  const owner = String(receipt.owner ?? '');
  const source = receipt.source === 'stall' ? 'stall' : 'shop';
  const orderId = String(receipt.orderId).trim();
  if (!orderId) return { recorded: false };
  const dedupKey = `${owner}|${source}|${orderId}`;
  const keys = state.usageReceiptRecordedKeys ?? (state.usageReceiptRecordedKeys = []);
  if (keys.includes(dedupKey)) return { recorded: false, dedupKey };
  keys.push(dedupKey);
  if (keys.length > 500) state.usageReceiptRecordedKeys = keys.slice(-500);
  if (Array.isArray(state.tellable)) {
    const maker = receipt.makerName || (source === 'shop' ? '街坊小店' : '街坊摊位');
    pushMemory(state as { tellable: Array<{ id: string; text: string; at: string; said: boolean }> }, `享用了从「${maker}」买来的「${receipt.itemName || '熟食'}」（${source === 'shop' ? '小店' : '摊位'}订单 ${orderId}）。`, now);
  }
  if (source === 'stall') {
    const queue = state.pendingUsageReports ?? (state.pendingUsageReports = []);
    if (!queue.some((r) => r.dedupKey === dedupKey)) {
      queue.push({ dedupKey, ...receipt, owner, source, orderId });
      if (queue.length > 200) state.pendingUsageReports = queue.slice(-200);
    }
  }
  return { recorded: true, dedupKey };
}

function scaleMoodFacetDeltaForPending(delta: WorkbenchItemEffect['moodDelta'] | undefined, quality: OutputQualityId): Partial<MoodFacets> {
  if (!delta) return {};
  const scaled = scaleItemMoodDelta(delta, quality);
  const out: Partial<MoodFacets> = {};
  for (const k of ['cozy', 'focus', 'pride', 'fatigue', 'gloom'] as const) {
    const v = Number(scaled[k] ?? 0);
    if (Number.isFinite(v) && v !== 0) out[k] = v;
  }
  return out;
}

export function finishPendingMeal(state: RecipeHostState, pending: PendingMealReward | undefined, end: Date): void {
  if (!pending) return;
  const endMs = end.getTime();
  const atHome = pending.atHome !== false;
  if (pending.clearFishSurplus && state.festivalState?.fishSurplus) {
    state.festivalState.fishSurplus = null;
  }
  if (pending.mealBuff) {
    const mb = pending.mealBuff;
    const preserve = shouldPreserveExistingMealBuff(
      state.activeMealBuff ?? null,
      mb.tier,
      endMs,
      !mb.profile && mb.mealAllocation !== undefined,
    );
    if (!preserve) {
      const created = createActiveMealBuff({
        recipeId: mb.recipeId,
        recipeName: mb.name,
        profile: mb.profile,
        tier: mb.tier,
        quality: mb.quality,
        ...(mb.cuisineId ? { cuisineId: mb.cuisineId } : {}),
        ...(mb.mealAllocation ? { mealAllocation: mb.mealAllocation } : {}),
        nowMs: endMs,
      });
      if (created.ok && created.activeMealBuff) {
        state.activeMealBuff = created.activeMealBuff;
        const projected = projectActiveMealBuff(created.activeMealBuff);
        state.activeItemBuffs = state.activeItemBuffs ?? [];
        const buffRes = applyActiveItemBuff(state.activeItemBuffs, projected, endMs);
        state.activeItemBuffs = buffRes.nextBuffs;
      }
    }
  }
  if (pending.clearBadMood && Array.isArray(state.moodlets)) {
    const idx = state.moodlets.findIndex((m) => m && m.kind === 'bad' && Date.parse(m.expiresAt) > endMs);
    if (idx >= 0) state.moodlets.splice(idx, 1);
  }
  if (pending.moodFacetsDelta && Object.keys(pending.moodFacetsDelta).length > 0) {
    state.moodFacets = applyMoodFacetDelta(state.moodFacets ?? defaultMoodFacets(), pending.moodFacetsDelta);
    state.mood = computeTotalMood(state.moodFacets, computeMoodBaselineOpts(state, atHome));
  }
  if (pending.moodletSpecs?.length) {
    for (const m of pending.moodletSpecs) {
      state.moodlets.push({
        id: `m-${m.source}-${endMs.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        source: m.source,
        text: m.text,
        kind: m.kind,
        expiresAt: new Date(endMs + Math.max(0, m.hours) * 3_600_000).toISOString(),
      });
    }
  }
  if (pending.extraEnergyGain && pending.extraEnergyGain > 0) {
    state.vitals.energy = Math.min(100, Math.round((state.vitals.energy + pending.extraEnergyGain) * 100) / 100);
  }
  if (pending.extraFun && pending.extraFun > 0) {
    state.vitals.fun = Math.min(100, state.vitals.fun + pending.extraFun);
  }
  if (pending.fishSurplus) {
    const prev = state.festivalState?.fishSurplus;
    const hasActive = Boolean(prev && Number.isFinite(prev.expiresAtMs) && endMs < (prev.expiresAtMs as number));
    if (!hasActive) {
      state.festivalState = {
        ...(state.festivalState ?? {}),
        fishSurplus: {
          dateKey: pending.fishSurplus.dateKey,
          dishName: pending.fishSurplus.dishName,
          quality: pending.fishSurplus.quality,
          expiresAtMs: endMs + FISH_SURPLUS_TTL_MS,
        },
      };
    }
  }
  if (pending.festivalNote) pushMemory(state, pending.festivalNote, end);
  if (pending.memoryTexts?.length) {
    for (const t of pending.memoryTexts) pushMemory(state, t, end);
  }
  state.updatedAt = end.toISOString();
}

export function finishPendingConsume(
  state: RecipeHostState,
  pending: PendingConsumeReward | undefined,
  end: Date,
  actKey: string,
): void {
  if (!pending) return;
  const endMs = end.getTime();
  const atHome = pending.atHome !== false;
  if (pending.foodGain && pending.foodGain > 0) {
    state.vitals.food = Math.min(100, state.vitals.food + pending.foodGain);
  }
  if (pending.funGain && pending.funGain > 0) {
    state.vitals.fun = Math.min(100, state.vitals.fun + pending.funGain);
  }
  if (pending.energyGain && pending.energyGain > 0) {
    state.vitals.energy = Math.min(100, Math.round((state.vitals.energy + pending.energyGain) * 100) / 100);
  }
  if (!pending.skipEnergyBoost && pending.energyBoost && pending.energyBoost > 0) {
    const tired = Boolean(state.moodFacets && state.moodFacets.fatigue >= 65);
    const amt = tired ? Math.round(pending.energyBoost * 1.4) : pending.energyBoost;
    state.vitals.energy = Math.min(100, Math.round((state.vitals.energy + amt) * 100) / 100);
    state.drinkEnergyLastAt = end.toISOString();
    if (actKey) state.drinkEnergyActivityKey = actKey;
  }
  if (pending.moodFacetsDelta && Object.keys(pending.moodFacetsDelta).length > 0) {
    state.moodFacets = applyMoodFacetDelta(state.moodFacets ?? defaultMoodFacets(), pending.moodFacetsDelta);
    state.mood = computeTotalMood(state.moodFacets, computeMoodBaselineOpts(state, atHome));
  }
  if (pending.buff) {
    const spec = pending.buff.buffAlreadyQualityScaled
      ? { ...pending.buff }
      : qualityBuff(pending.buff, pending.buffQuality ?? 'common');
    const nextBuff: ActiveItemBuff = {
      buffId: spec.buffId,
      itemId: pending.buffSourceItemId ?? spec.buffId,
      itemName: pending.buffItemName ?? spec.summary,
      slot: spec.slot,
      ...(spec.stackKey ? { stackKey: spec.stackKey } : {}),
      quality: pending.buffQuality ?? 'common',
      appliedAtMs: endMs,
      expiresAtMs: endMs + spec.durationHours * 3_600_000,
      modifiers: { ...spec.modifiers },
      summary: spec.summary,
    };
    state.activeItemBuffs = state.activeItemBuffs ?? [];
    const res = applyActiveItemBuff(state.activeItemBuffs, nextBuff, endMs);
    state.activeItemBuffs = res.nextBuffs;
    if (state.knowledgeSystem) {
      for (const dom of ['cooking', 'agri', 'craft', 'music', 'art', 'general'] as const) {
        if ((spec.modifiers[`know_${dom}`] ?? 0) > 0) {
          refreshKnowledgeDomainActivity(state.knowledgeSystem, dom, endMs);
        }
      }
    }
  }
  if (pending.knowGain && pending.knowGain > 0) {
    state.knowledge = Math.min(100, state.knowledge + pending.knowGain);
  }
  if (pending.knowledgeProgress && state.knowledgeSystem) {
    addKnowledgeProgress(state.knowledgeSystem, pending.knowledgeProgress.amount, pending.knowledgeProgress.domain, endMs, {
      homeEfficiencyBonus: pending.knowledgeProgress.efficiency,
    });
  }
  if (pending.skillExp) {
    state.skills ??= {};
    state.skills[pending.skillExp.domain] = Math.min(100, (state.skills[pending.skillExp.domain] ?? 0) + pending.skillExp.amount);
  }
  if (pending.moodlet) {
    state.moodlets = state.moodlets.filter((m) => m.source !== pending.moodlet!.source);
    state.moodlets.push({
      id: `m-${pending.moodlet.source}-${endMs.toString(36)}`,
      source: pending.moodlet.source,
      text: pending.moodlet.text,
      kind: 'good',
      expiresAt: new Date(endMs + pending.moodlet.hours * 3_600_000).toISOString(),
    });
  }
  if (pending.farmBoost) {
    const itemName = pending.farmBoostItemName ?? '自制农资';
    const matCost = Math.max(1, Math.round(Number(pending.farmBoostMaterialCost) || 1));
    if (pending.farmBoost === 'fertilizer') {
      const plots = state.farm?.plots ?? [];
      let boosted = 0;
      for (const p of plots) {
        const mMs = Date.parse(p.matureAt);
        if (Number.isFinite(mMs) && mMs > endMs) {
          p.matureAt = new Date(endMs + Math.round((mMs - endMs) * 0.85)).toISOString();
          boosted += 1;
        }
      }
      if (boosted === 0) {
        addPantryItem(state.pantry, {
          itemId: 'organic_fertilizer',
          kind: 'craft_mat',
          name: itemName,
          qty: 1,
          freshVeg: false,
          origin: 'home-grown',
          unitCost: matCost,
          acquiredAt: end.toISOString(),
        });
      }
    } else if (pending.farmBoost === 'fish_bait') {
      addPantryItem(state.pantry, {
        itemId: 'fish_bait', kind: 'craft_mat', name: itemName, qty: 2, freshVeg: false,
        origin: 'home-grown', unitCost: Math.max(1, Math.round(matCost / 2)), acquiredAt: end.toISOString(),
      });
    } else if (pending.farmBoost === 'fert_compost') {
      addPantryItem(state.pantry, {
        itemId: 'fert_compost', kind: 'craft_mat', name: '农家有机堆肥', qty: 1, freshVeg: false,
        origin: 'home-grown', unitCost: matCost, acquiredAt: end.toISOString(),
      });
    } else if (pending.farmBoost === 'feed_grain_mix') {
      addPantryItem(state.pantry, {
        itemId: 'feed_grain_mix', kind: 'craft_mat', name: '五谷精拌料', qty: 1, freshVeg: false,
        origin: 'home-grown', unitCost: matCost, acquiredAt: end.toISOString(),
      });
    }
  }
  if (pending.memoryTexts?.length) {
    for (const t of pending.memoryTexts) pushMemory(state, t, end);
  }
  state.updatedAt = end.toISOString();
}

function applyMealBuffPreview(
  state: RecipeHostState,
  opts: NonNullable<PendingMealReward['mealBuff']>,
  nowMs: number,
): { ok: boolean; reason?: string; summary: string; preserved: boolean; preservedName?: string; activeMealBuff?: ActiveMealBuff } {
  const preserve = shouldPreserveExistingMealBuff(state.activeMealBuff ?? null, opts.tier, nowMs, !opts.profile && opts.mealAllocation !== undefined);
  if (preserve && state.activeMealBuff) {
    const remHours = Math.max(1, Math.round(((state.activeMealBuff.expiresAtMs - nowMs) / 3_600_000) * 10) / 10);
    return {
      ok: true,
      summary: `保留原高档正餐余韵「${state.activeMealBuff.recipeName}」（剩余约 ${remHours}h，未被本次清淡简餐顶掉）`,
      preserved: true,
      preservedName: state.activeMealBuff.recipeName,
      activeMealBuff: state.activeMealBuff,
    };
  }
  const created = createActiveMealBuff({
    recipeId: opts.recipeId,
    recipeName: opts.name,
    profile: opts.profile,
    tier: opts.tier,
    quality: opts.quality,
    ...(opts.cuisineId ? { cuisineId: opts.cuisineId } : {}),
    ...(opts.mealAllocation ? { mealAllocation: opts.mealAllocation } : {}),
    nowMs,
  });
  if (!created.ok || !created.activeMealBuff) {
    return { ok: false, reason: created.reason ?? '配点不合法', summary: '', preserved: false };
  }
  return {
    ok: true,
    summary: created.mainMealBuffSummary ?? formatMainMealBuffSummary(created.activeMealBuff),
    preserved: false,
    activeMealBuff: created.activeMealBuff,
  };
}

function buildMealPendingReward(
  state: RecipeHostState,
  opts: {
    profile?: Pick<ActiveMealBuff, 'affinities' | 'flavorFamily'>;
    cleanGain?: number;
    recipeKey: string;
    name: string;
    tier: 'simple' | 'chef' | 'feast';
    quality: OutputQualityId;
    cuisineId?: CuisineId;
    baseEnergyGain: number;
    mealAllocation?: Record<MealBuffDimension, number>;
    skipMealBuff?: boolean;
    atHome: boolean;
    rnd?: () => number;
    dateKey: string;
    nowMs: number;
    /** 现吃成品菜（eat）也允许触发节庆蛋/饺子/整鱼；全同口径 */
  },
): {
  ok: boolean;
  reason?: string;
  pending: PendingMealReward;
  mainMealBuffSummary: string;
  foodMoodHealNote?: string;
  healingBounceNote?: string;
  clearedBadMood?: string;
  festivalNote?: string;
  dumplingFortune?: 'coin' | 'sweet' | 'plain';
  festivalEgg?: string;
  bouncedEnergyGain: number;
  mealBuffPreserved?: boolean;
  preservedMealName?: string;
  mealOverflowNote?: string;
} {
  const before = { ...(state.moodFacets ?? defaultMoodFacets()) };
  const pending: PendingMealReward = { atHome: opts.atHome, moodletSpecs: [] };
  let summary = '';
  let mealBuffPreserved: boolean | undefined;
  let preservedMealName: string | undefined;
  let mealOverflowNote: string | undefined;
  if (!opts.skipMealBuff) {
    const preview = applyMealBuffPreview(state, {
      profile: opts.profile,
      recipeId: opts.recipeKey,
      name: opts.name,
      tier: opts.tier,
      quality: opts.quality,
      ...(opts.cuisineId ? { cuisineId: opts.cuisineId } : {}),
      ...(opts.mealAllocation ? { mealAllocation: opts.mealAllocation } : {}),
    }, opts.nowMs);
    if (!preview.ok) return { ok: false, reason: `配点不合法：${preview.reason ?? '参数错误'}`, pending, mainMealBuffSummary: '', bouncedEnergyGain: opts.baseEnergyGain };
    summary = preview.summary;
    if (preview.preserved) {
      mealBuffPreserved = true;
      preservedMealName = preview.preservedName;
    } else {
      pending.mealBuff = {
        ...(opts.profile ? { profile: opts.profile } : {}),
        recipeId: opts.recipeKey,
        name: opts.name,
        tier: opts.tier,
        quality: opts.quality,
        ...(opts.cuisineId ? { cuisineId: opts.cuisineId } : {}),
        ...(opts.mealAllocation ? { mealAllocation: opts.mealAllocation } : {}),
      };
      if (preview.activeMealBuff) {
        const amb = preview.activeMealBuff;
        const mealMods = computeMealBuffModifiers(amb.allocations, amb.affinities, amb.flavorFamily, amb.tier);
        const mergedPass = computeEffectivePassives(state.homeDecor, state.activeItemBuffs, opts.nowMs, undefined, { atHome: opts.atHome, activeMealBuff: amb });
        const basePass = computeEffectivePassives(state.homeDecor, state.activeItemBuffs, opts.nowMs, undefined, { atHome: opts.atHome, activeMealBuff: null });
        mealOverflowNote = buildMealOverflowNote(mealMods, mergedPass, basePass) || undefined;
      }
    }
  }
  const tier = opts.tier;
  const baseDelta: Partial<MoodFacets> = tier === 'feast'
    ? { cozy: 5, pride: 3, gloom: -10, fatigue: -8 }
    : tier === 'chef'
      ? { cozy: 4, gloom: -6, fatigue: -5 }
      : { cozy: 2, gloom: -3, fatigue: -2 };
  if (opts.profile) baseDelta.cozy! += Math.sign((opts.cleanGain ?? 2) - 2);
  const tired = before.fatigue >= 65;
  const gloomy = before.gloom >= 55;
  let bouncedEnergyGain = opts.baseEnergyGain;
  let healingBounceNote: string | undefined;
  if ((tier === 'chef' || tier === 'feast') && (tired || gloomy)) {
    const notes: string[] = [];
    const delta: Partial<MoodFacets> = {};
    if (tired) {
      delta.fatigue = -8;
      if (!opts.profile) {
        const baseE = Math.max(4, Number(opts.baseEnergyGain) || 0);
        bouncedEnergyGain = Math.round(baseE * 1.4);
        notes.push('疲惫吃热主菜触发疗愈回弹（精力与状态恢复 ×1.4）');
      }
    }
    if (gloomy) {
      delta.gloom = -8;
      delta.cozy = 3;
      notes.push('情绪低落吃热主菜享双倍心情安抚');
    }
    for (const [k, v] of Object.entries(delta) as Array<[keyof MoodFacets, number]>) {
      if (v) (baseDelta as Record<string, number>)[k] = (Number((baseDelta as Record<string, number>)[k] ?? 0) + v);
    }
    healingBounceNote = notes.join('；');
  }
  let clearedBadMood: string | undefined;
  if (tier === 'feast' && Array.isArray(state.moodlets)) {
    const bad = state.moodlets.find((m) => m && m.kind === 'bad' && Date.parse(m.expiresAt) > opts.nowMs);
    if (bad) {
      clearedBadMood = bad.text;
      pending.clearBadMood = true;
    }
  }
  if (opts.skipMealBuff) {
    // 未命中菜谱的绑定熟食：不挂正餐 Buff/疗愈，仅以基础营养在 perMin 消耗。
  }
  const afterHeal = applyMoodFacetDelta(before, baseDelta);
  let afterFestival = afterHeal;
  const usedPos = Math.max(0, afterHeal.cozy - before.cozy)
    + Math.max(0, afterHeal.focus - before.focus)
    + Math.max(0, afterHeal.pride - before.pride);
  if (!opts.skipMealBuff) {
    let festivalFacet: { pride?: number; cozy?: number; focus?: number } | null = null;
    let rnd = opts.rnd;
    const recipeKey = opts.recipeKey;
    if (recipeKey === DUMPLING_RECIPE_ID) {
      const f = rollDumplingFortune(rnd);
      pending.dumplingFortune = f.kind;
      if (f.moodlet) pending.moodletSpecs!.push({ ...f.moodlet });
      if (f.extraFun > 0) pending.extraFun = f.extraFun;
      if (f.facetDelta) festivalFacet = f.facetDelta;
      if (f.note) {
        pending.festivalNote = f.note;
        pending.memoryTexts = [...(pending.memoryTexts ?? []), f.note];
      }
    } else if (recipeKey === WHOLE_FISH_RECIPE_ID && isFishSurplusEligibleDate(opts.dateKey)) {
      const prevFs = state.festivalState?.fishSurplus;
      const hasActiveFs = Boolean(prevFs && Number.isFinite(prevFs.expiresAtMs) && opts.nowMs < (prevFs.expiresAtMs as number));
      if (!hasActiveFs) {
        pending.fishSurplus = { dateKey: opts.dateKey, dishName: FISH_SURPLUS_DISH_NAME, quality: opts.quality };
        pending.festivalNote = '特意留了半尾在砂锅里，明天热一热就是年年有余。';
        pending.memoryTexts = [...(pending.memoryTexts ?? []), pending.festivalNote];
      }
    } else {
      const egg = rollFestivalDishEgg(recipeKey, rnd);
      if (egg) {
        pending.festivalEgg = egg.eggId;
        pending.festivalNote = egg.note;
        pending.moodletSpecs!.push({ ...egg.moodlet });
        if (egg.facetDelta) festivalFacet = egg.facetDelta;
        pending.memoryTexts = [...(pending.memoryTexts ?? []), egg.note];
      }
    }
    if (festivalFacet) {
      const capped = capPositiveFacetDelta(festivalFacet, Math.max(0, 10 - usedPos));
      if (capped) afterFestival = applyMoodFacetDelta(afterHeal, capped);
    }
    const clamped = clampCombinedPositiveFacets(before, afterFestival, 10);
    const delta: Partial<Record<'cozy' | 'focus' | 'pride' | 'fatigue' | 'gloom', number>> = {};
    for (const k of ['cozy', 'focus', 'pride', 'fatigue', 'gloom'] as const) {
      const diff = Math.round((clamped[k] - before[k]) * 10000) / 10000;
      if (diff !== 0) delta[k] = diff;
    }
    if (Object.keys(delta).length > 0) pending.moodFacetsDelta = delta;
  }
  if (bouncedEnergyGain > opts.baseEnergyGain) {
    pending.extraEnergyGain = bouncedEnergyGain - opts.baseEnergyGain;
  }
  const foodMoodHealNote = opts.skipMealBuff ? undefined
    : opts.profile ? `私房热菜舒缓心情，惬意 +${pending.moodFacetsDelta?.cozy ?? 0}，不直接恢复精力`
    : tier === 'feast' ? `大餐抚平坏心情（郁闷-10、疲惫-8、惬意+5、自豪+3${clearedBadMood ? `，并驱散负面情绪「${clearedBadMood}」` : ''}）`
      : tier === 'chef' ? '热菜安抚坏心情（郁闷-6、疲惫-5、惬意+4）'
        : '暖胃舒心（郁闷-3、疲惫-2、惬意+2）';
  return {
    ok: true,
    pending,
    mainMealBuffSummary: summary,
    ...(foodMoodHealNote ? { foodMoodHealNote } : {}),
    ...(healingBounceNote ? { healingBounceNote } : {}),
    ...(clearedBadMood ? { clearedBadMood } : {}),
    ...(pending.festivalNote ? { festivalNote: pending.festivalNote } : {}),
    ...(pending.dumplingFortune ? { dumplingFortune: pending.dumplingFortune } : {}),
    ...(pending.festivalEgg ? { festivalEgg: pending.festivalEgg } : {}),
    bouncedEnergyGain,
    ...(mealBuffPreserved ? { mealBuffPreserved, preservedMealName } : {}),
    ...(mealOverflowNote ? { mealOverflowNote } : {}),
  };
}

export function inferRecipeFlavorFamily(recipe: Pick<RecipeDef, 'id' | 'name' | 'tier' | 'cuisineId'>): MealFlavorFamily {
  const cId = getRecipeCuisineId(recipe);
  if (cId) {
    const cui = findCuisine(cId);
    if (cui) return cui.flavorFamily;
  }
  const s = `${recipe.id} ${recipe.name}`;
  if (/汤|炖|煲|粥|羹|煮|盅|涮|鸡汤|牛腩|老鸭|鱼汤|燕窝|银耳/.test(s)) {
    return 'nourishing_stew';
  }
  if (/派|塔|酥|饼|甜|卷|烤|焗|芝士|松饼|欧包|酿|奶|果|蜜|桂花/.test(s)) {
    return 'artisan_feast';
  }
  return 'wok_hearty';
}

export function formatMainMealPreview(recipe: Pick<RecipeDef, 'id' | 'name' | 'tier' | 'cuisineId'>): string {
  const tier = mealTierFromRecipeTier(recipe.tier);
  const preset = resolveMealPresetForRecipe(recipe);
  const common = getMealMatrixEntry(tier, 'common');
  const exquisite = getMealMatrixEntry(tier, 'exquisite');
  const durTxt = common.durationHours === exquisite.durationHours
    ? `${common.durationHours}h`
    : `${common.durationHours}–${exquisite.durationHours}h`;
  const ptsTxt = common.totalPoints === exquisite.totalPoints
    ? `${common.totalPoints}`
    : `${common.totalPoints}–${exquisite.totalPoints}`;
  const affTxt = preset.affinities.map((d) => MEAL_DIM_LABEL[d]).join('/');
  const tier3Txt = tier === 3 ? ' + 3档族特效' : '';
  const moodTxt = recipe.tier === 'feast'
    ? '大餐抚平坏心情（郁闷-10、疲惫-8、惬意+5、自豪+3，驱散1条负面情绪；疲惫/低落触发加倍疗愈）'
    : recipe.tier === 'chef'
      ? '热菜安抚坏心情（郁闷-6、疲惫-5、惬意+4；疲惫/低落触发加倍疗愈）'
      : '暖胃舒心（郁闷-3、疲惫-2、惬意+2）';
  return `独立主菜槽(可叠饮品) · ${durTxt} · ${ptsTxt}点五维调和(${preset.name}·亲和 ${affTxt}${tier3Txt}) · ${moodTxt}`;
}

const MEAL_TIER_RANK: Record<'simple' | 'chef' | 'feast', number> = {
  simple: 1,
  chef: 2,
  feast: 3,
};
const PRESERVE_HIGHER_MEAL_MIN_REMAINING_MS = 4 * 3_600_000;

export function shouldPreserveExistingMealBuff(
  existing: ActiveMealBuff | null | undefined,
  incomingTier: 'simple' | 'chef' | 'feast',
  nowMs: number,
  explicitAllocation: boolean,
): boolean {
  if (!existing) return false;
  if (explicitAllocation) return false;
  const remainingMs = existing.expiresAtMs - nowMs;
  if (remainingMs <= PRESERVE_HIGHER_MEAL_MIN_REMAINING_MS) return false;
  const existingRank = Number(existing.tier) || 1;
  const incomingRank = MEAL_TIER_RANK[incomingTier] ?? 1;
  return existingRank > incomingRank;
}

export function applyMainMealEffectOnEat(
  state: RecipeHostState,
  opts: {
    id?: string;
    recipeId: string;
    name: string;
    cuisineId?: CuisineId;
    tier: 'simple' | 'chef' | 'feast';
    quality: OutputQualityId;
    baseEnergyGain?: number;
    mealAllocation?: unknown;
  },
  now: Date,
  atHome = true,
): {
  ok?: boolean;
  reason?: string;
  mainMealBuffSummary: string;
  moodHealNote?: string;
  clearedBadMood?: string;
  healingBounceNote?: string;
  bouncedEnergyGain?: number;
  activeMealBuff?: ActiveMealBuff;
  mealBuffPreserved?: boolean;
  preservedMealName?: string;
} {
  const nowMs = now.getTime();
  const recipeKey = opts.id ?? opts.recipeId;
  const preserveHigher = shouldPreserveExistingMealBuff(
    state.activeMealBuff,
    opts.tier,
    nowMs,
    opts.mealAllocation !== undefined,
  );

  let activeMeal: ActiveMealBuff;
  let mainMealBuffSummary: string;
  let mealBuffPreserved: boolean | undefined;
  let preservedMealName: string | undefined;

  if (preserveHigher && state.activeMealBuff) {
    activeMeal = state.activeMealBuff;
    const remHours = Math.max(1, Math.round(((activeMeal.expiresAtMs - nowMs) / 3_600_000) * 10) / 10);
    mainMealBuffSummary = `保留原高档正餐余韵「${activeMeal.recipeName}」（剩余约 ${remHours}h，未被本次清淡简餐顶掉）`;
    mealBuffPreserved = true;
    preservedMealName = activeMeal.recipeName;
  } else {
    const created = createActiveMealBuff({
      recipeId: recipeKey,
      recipeName: opts.name,
      tier: opts.tier,
      quality: opts.quality,
      cuisineId: opts.cuisineId,
      mealAllocation: opts.mealAllocation,
      nowMs,
    });
    if (!created.ok || !created.activeMealBuff) {
      return {
        ok: false,
        reason: `配点不合法：${created.reason ?? '参数错误'}`,
        mainMealBuffSummary: '',
      };
    }
    activeMeal = created.activeMealBuff;
    state.activeMealBuff = activeMeal;
    // 兼容只读投影槽：覆盖移除旧 main_meal（含老档旧条目），computeEffectivePassives 严格跳过投影不计数值。
    const projected = projectActiveMealBuff(activeMeal);
    state.activeItemBuffs = state.activeItemBuffs ?? [];
    const { nextBuffs } = applyActiveItemBuff(state.activeItemBuffs, projected, nowMs);
    state.activeItemBuffs = nextBuffs;
    mainMealBuffSummary = created.mainMealBuffSummary ?? formatMainMealBuffSummary(activeMeal);
  }

  // 在常态扣减前先采样极端疲惫/低落阈值，避免先拉低 gloom 漏掉加倍疗愈回弹
  const tired = Boolean(state.moodFacets && state.moodFacets.fatigue >= 65);
  const gloomy = Boolean(state.moodFacets && state.moodFacets.gloom >= 55);

  let clearedBadMood: string | undefined;
  if (opts.tier === 'feast' && Array.isArray(state.moodlets)) {
    const idx = state.moodlets.findIndex((m) => m && m.kind === 'bad' && Date.parse(m.expiresAt) > nowMs);
    if (idx >= 0) {
      clearedBadMood = state.moodlets[idx].text;
      state.moodlets.splice(idx, 1);
    }
  }

  let moodHealNote: string | undefined;
  if (state.moodFacets) {
    const baseDelta: Partial<MoodFacets> = opts.tier === 'feast'
      ? { cozy: 5, pride: 3, gloom: -10, fatigue: -8 }
      : opts.tier === 'chef'
        ? { cozy: 4, gloom: -6, fatigue: -5 }
        : { cozy: 2, gloom: -3, fatigue: -2 };
    state.moodFacets = applyMoodFacetDelta(state.moodFacets, baseDelta);
    state.mood = computeTotalMood(state.moodFacets, computeMoodBaselineOpts(state, atHome));
    moodHealNote = opts.tier === 'feast'
      ? `大餐抚平坏心情（郁闷-10、疲惫-8、惬意+5、自豪+3${clearedBadMood ? `，并驱散负面情绪「${clearedBadMood}」` : ''}）`
      : opts.tier === 'chef'
        ? '热菜安抚坏心情（郁闷-6、疲惫-5、惬意+4）'
        : '暖胃舒心（郁闷-3、疲惫-2、惬意+2）';
  } else if (clearedBadMood) {
    moodHealNote = `大餐驱散了负面情绪「${clearedBadMood}」`;
  }

  let healingBounceNote: string | undefined;
  let bouncedEnergyGain = opts.baseEnergyGain;
  if ((opts.tier === 'chef' || opts.tier === 'feast') && state.moodFacets && (tired || gloomy)) {
    const notes: string[] = [];
    const delta: Partial<MoodFacets> = {};
    if (tired) {
      delta.fatigue = -8;
      const baseE = Math.max(4, Number(opts.baseEnergyGain) || 0);
      bouncedEnergyGain = Math.round(baseE * 1.4);
      notes.push('疲惫吃热主菜触发疗愈回弹（精力与状态恢复 ×1.4）');
    }
    if (gloomy) {
      delta.gloom = -8;
      delta.cozy = 3;
      notes.push('情绪低落吃热主菜享双倍心情安抚');
    }
    state.moodFacets = applyMoodFacetDelta(state.moodFacets, delta);
    state.mood = computeTotalMood(state.moodFacets, computeMoodBaselineOpts(state, atHome));
    healingBounceNote = notes.join('；');
  }
  return {
    ok: true,
    mainMealBuffSummary,
    activeMealBuff: activeMeal,
    ...(mealBuffPreserved ? { mealBuffPreserved, preservedMealName } : {}),
    ...(moodHealNote ? { moodHealNote } : {}),
    ...(clearedBadMood ? { clearedBadMood } : {}),
    ...(healingBounceNote ? { healingBounceNote } : {}),
    bouncedEnergyGain,
  };
}

export interface RecipeEvalResult {
  recipe: RecipeDef;
  unlocked: boolean;
  lockReason: string;
  canCook: boolean;
  ingredients: {
    label: string;
    anyOf: readonly string[];
    need: number;
    have: number;
    ok: boolean;
    /** 缺的时候去哪弄；不缺、或查不到来源时为空串。 */
    hint: string;
    /** 多选一：各候选 itemId 的当前库存（只读展示，含分品质库存）。 */
    candidateStocks?: { itemId: string; name: string; qty: number; qualityStocks?: { quality?: OutputQualityId; qualityLabel: string; qty: number }[] }[];
    /** 候选原料的分品质余量（只读展示：undefined=无级 与 common=普通 分列）。 */
    qualityStocks?: { quality?: OutputQualityId; qualityLabel: string; qty: number }[];
    /** 整方最终扣料计划在本槽默认将取用的批次（与实扣单一真值）。 */
    defaultPick?: import('./farm.ts').PlannedDefaultPickItem[];
  }[];
  missingLabels: string[];
}

export type CatalogRecipeDef = RecipeDef & { modId?: string; nsId?: string };

export type RecipeResolutionLayer = 'explicit_id' | 'exact_name' | 'exact_alias' | 'fuzzy';

export interface RecipeCatalogCandidate {
  id: string;
  name: string;
  sourceLabel: string;
  recipe: CatalogRecipeDef;
}

export type ResolveRecipeResult =
  | { status: 'matched'; recipe: CatalogRecipeDef; recipeId: string; layer: RecipeResolutionLayer }
  | { status: 'ambiguous'; query: string; layer: RecipeResolutionLayer; candidates: RecipeCatalogCandidate[] }
  | { status: 'not_found'; query: string };

export interface ResolveRecipeOptions {
  recipeId?: string;
}

/** 延迟汇总官方全量菜谱目录（基础 + 11 菜系 + 全年节庆），严禁在模块顶层展开循环导入常量。 */
export function buildFullOfficialDishCatalog(extra: readonly CatalogRecipeDef[] = []): CatalogRecipeDef[] {
  const seen = new Set<string>();
  const out: CatalogRecipeDef[] = [];
  for (const r of [...RECIPES, ...DLC_CUISINE_RECIPES, ...FESTIVAL_RECIPES, ...extra] as CatalogRecipeDef[]) {
    const key = normRecipeIdKey(canonicalRecipeIdOf(r));
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

/**
 * 老档/旧调用遗留的菜名或菜谱 id 映射（旧名已改，旧名继续可查到对应菜谱）。
 * 新菜谱改名时同步在这里补一行，applyEatCookedDish 与 findRecipe/findExactRecipe 均会查询。
 */
export const RECIPE_LEGACY_ALIASES: Readonly<Record<string, string>> = {
  '清蒸芦花肥鳜鱼': 'steamed_mandarin_fish',
};

function normRecipeIdKey(s: string): string {
  return String(s || '').trim().toLowerCase();
}

function normRecipeNameKey(s: string): string {
  return String(s || '').trim().replace(/\s+/g, '').toLowerCase();
}

function canonicalRecipeIdOf(r: CatalogRecipeDef): string {
  return String(r.nsId || r.id || '').trim();
}

function recipeSourceLabel(r: CatalogRecipeDef): string {
  const id = canonicalRecipeIdOf(r);
  if (r.modId === 'personal_notebook' || id.startsWith('mod:personal_notebook:')) return '个人笔记本自创菜';
  if (r.modId || id.startsWith('mod:')) {
    const modTag = r.modId || id.split(':')[1] || 'mod';
    return `工坊扩展(${modTag})`;
  }
  if (r.festivalIds?.length) return '官方节庆菜';
  if (r.cuisineId) return '官方菜系菜';
  return '官方基础菜';
}

function toCandidate(r: CatalogRecipeDef): RecipeCatalogCandidate {
  return {
    id: canonicalRecipeIdOf(r),
    name: r.name,
    sourceLabel: recipeSourceLabel(r),
    recipe: r,
  };
}

function legacyRecipeIdOf(q: string): string {
  const raw = String(q || '').trim();
  if (!raw) return '';
  const compact = raw.replace(/\s+/g, '');
  return RECIPE_LEGACY_ALIASES[raw]
    ?? RECIPE_LEGACY_ALIASES[raw.toLowerCase()]
    ?? RECIPE_LEGACY_ALIASES[compact]
    ?? RECIPE_LEGACY_ALIASES[compact.toLowerCase()]
    ?? '';
}

function dedupeCatalogById(list: readonly CatalogRecipeDef[]): CatalogRecipeDef[] {
  const seen = new Set<string>();
  const out: CatalogRecipeDef[] = [];
  for (const r of list) {
    const key = normRecipeIdKey(canonicalRecipeIdOf(r));
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

function matchByExactId(idQuery: string, list: readonly CatalogRecipeDef[]): CatalogRecipeDef[] {
  const target = normRecipeIdKey(idQuery);
  if (!target) return [];
  return list.filter((r) =>
    normRecipeIdKey(r.id) === target
    || (r.nsId ? normRecipeIdKey(r.nsId) === target : false),
  );
}

/**
 * 全目录 + 运行时工坊/个人配方统一 5 层菜名解析器：
 * 0. 显式 ID 优先（opts.recipeId / `id:<exactId>` 前缀 / 精确命中唯一 r.id 或 r.nsId），防个人菜以他方 nsId 为菜名制造假歧义；
 * 1. 规范全名（trim + 去空白 + 小写）；多 ID 同名返回 ambiguous（零消耗）；
 * 2. 唯一精确旧名（RECIPE_LEGACY_ALIASES）或精确别名（aliases）；多 ID 返回 ambiguous；
 * 3. 唯一模糊包含；多 ID 返回 ambiguous；
 * 4. 未命中返回 not_found。
 */
export function resolveRecipeInCatalog(
  query: string,
  fullMergedCatalog: readonly CatalogRecipeDef[],
  opts: ResolveRecipeOptions = {},
): ResolveRecipeResult {
  const catalog = dedupeCatalogById(fullMergedCatalog);
  const rawQuery = String(query || '').trim();

  // 第 0a 层：调用方传入独立 opts.recipeId（最高优先级，未命中不降级）
  const rawOptId = typeof opts.recipeId === 'string' ? opts.recipeId.trim() : '';
  if (rawOptId) {
    const stripped = rawOptId.replace(/^id:/i, '').trim();
    const hits = matchByExactId(stripped, catalog);
    if (hits.length === 1) {
      return { status: 'matched', recipe: hits[0]!, recipeId: canonicalRecipeIdOf(hits[0]!), layer: 'explicit_id' };
    }
    if (hits.length > 1) {
      return { status: 'ambiguous', query: rawOptId, layer: 'explicit_id', candidates: hits.map(toCandidate) };
    }
    return { status: 'not_found', query: rawOptId };
  }

  if (!rawQuery) return { status: 'not_found', query: '' };

  // 第 0b 层：显式 `id:<exactId>` 前缀（未命中不降级）
  if (/^id:/i.test(rawQuery)) {
    const stripped = rawQuery.slice(3).trim();
    const hits = matchByExactId(stripped, catalog);
    if (hits.length === 1) {
      return { status: 'matched', recipe: hits[0]!, recipeId: canonicalRecipeIdOf(hits[0]!), layer: 'explicit_id' };
    }
    if (hits.length > 1) {
      return { status: 'ambiguous', query: rawQuery, layer: 'explicit_id', candidates: hits.map(toCandidate) };
    }
    return { status: 'not_found', query: rawQuery };
  }

  // 第 0c 层：查询词精确命中唯一 r.id / r.nsId（优先于 r.name，避免他菜把菜名起成该 nsId 制造截胡/假歧义）
  const idHits = matchByExactId(rawQuery, catalog);
  if (idHits.length === 1) {
    return { status: 'matched', recipe: idHits[0]!, recipeId: canonicalRecipeIdOf(idHits[0]!), layer: 'explicit_id' };
  }
  if (idHits.length > 1) {
    return { status: 'ambiguous', query: rawQuery, layer: 'explicit_id', candidates: idHits.map(toCandidate) };
  }
  // 格式明确的命名空间配方 ID（mod:<modId>:<localId>）只允许按完整 ID 命中，未命中直接拒绝，绝不降级做别名/模糊包含匹配。
  if (/^mod:[^:\s]+:\S+$/i.test(rawQuery)) {
    return { status: 'not_found', query: rawQuery };
  }

  const qNorm = normRecipeNameKey(rawQuery);
  if (!qNorm) return { status: 'not_found', query: rawQuery };

  // 第 1 层：规范全名（r.name）
  const exactNameHits = catalog.filter((r) => normRecipeNameKey(r.name) === qNorm);
  if (exactNameHits.length === 1) {
    return { status: 'matched', recipe: exactNameHits[0]!, recipeId: canonicalRecipeIdOf(exactNameHits[0]!), layer: 'exact_name' };
  }
  if (exactNameHits.length > 1) {
    return { status: 'ambiguous', query: rawQuery, layer: 'exact_name', candidates: exactNameHits.map(toCandidate) };
  }

  // 第 2 层：唯一精确旧名（RECIPE_LEGACY_ALIASES）或精确别名（aliases），按规范化 recipeId 去重
  const legacyTarget = normRecipeIdKey(legacyRecipeIdOf(rawQuery));
  const exactAliasMap = new Map<string, CatalogRecipeDef>();
  for (const r of catalog) {
    const cid = normRecipeIdKey(canonicalRecipeIdOf(r));
    const hitLegacy = Boolean(legacyTarget && (normRecipeIdKey(r.id) === legacyTarget || (r.nsId ? normRecipeIdKey(r.nsId) === legacyTarget : false)));
    const hitAlias = (r.aliases ?? []).some((a) => normRecipeNameKey(a) === qNorm);
    if (hitLegacy || hitAlias) exactAliasMap.set(cid, r);
  }
  const exactAliasHits = Array.from(exactAliasMap.values());
  if (exactAliasHits.length === 1) {
    return { status: 'matched', recipe: exactAliasHits[0]!, recipeId: canonicalRecipeIdOf(exactAliasHits[0]!), layer: 'exact_alias' };
  }
  if (exactAliasHits.length > 1) {
    return { status: 'ambiguous', query: rawQuery, layer: 'exact_alias', candidates: exactAliasHits.map(toCandidate) };
  }

  // 第 3 层：唯一模糊包含（按规范化 recipeId 去重）
  const fuzzyMap = new Map<string, CatalogRecipeDef>();
  for (const r of catalog) {
    const cid = normRecipeIdKey(canonicalRecipeIdOf(r));
    const nameHit = normRecipeNameKey(r.name).includes(qNorm);
    const aliasHit = (r.aliases ?? []).some((a) => {
      const na = normRecipeNameKey(a);
      return na.length > 0 && (na.includes(qNorm) || qNorm.includes(na));
    });
    if (nameHit || aliasHit) fuzzyMap.set(cid, r);
  }
  const fuzzyHits = Array.from(fuzzyMap.values());
  if (fuzzyHits.length === 1) {
    return { status: 'matched', recipe: fuzzyHits[0]!, recipeId: canonicalRecipeIdOf(fuzzyHits[0]!), layer: 'fuzzy' };
  }
  if (fuzzyHits.length > 1) {
    return { status: 'ambiguous', query: rawQuery, layer: 'fuzzy', candidates: fuzzyHits.map(toCandidate) };
  }

  // 第 4 层：未命中
  return { status: 'not_found', query: rawQuery };
}

export function formatAmbiguousRecipeReason(
  res: Extract<ResolveRecipeResult, { status: 'ambiguous' }>,
): string {
  const listTxt = res.candidates
    .map((c) => `「${c.name}」[${c.sourceLabel} · id:${c.id}]`)
    .join('；');
  return `菜名「${res.query}」匹配到多道菜谱，本次未扣料未扣钱未耗体力：${listTxt}。请改用精确 id:<菜谱id> 重新点选。`;
}

export function findExactRecipe(q: string, list: readonly CatalogRecipeDef[] = RECIPES): RecipeDef | null {
  const res = resolveRecipeInCatalog(q, list);
  if (res.status === 'matched' && res.layer !== 'fuzzy') return res.recipe;
  return null;
}

export function findRecipe(q: string, list: readonly CatalogRecipeDef[] = RECIPES): RecipeDef | null {
  const res = resolveRecipeInCatalog(q, list);
  return res.status === 'matched' ? res.recipe : null;
}

/**
 * 原料 ID 的中文展示名：优先种子/养殖产出真名，其次固定通用料名；查不到时才退回原 ID。
 * 用于空仓候选库存等提示，绝不把 bokchoy/mint 之类内部 ID 直接裸露给玩家。
 */
const EXTRA_INGREDIENT_NAMES: Readonly<Record<string, string>> = {
  chestnut: '怀柔板栗仁',
  lily_dry: '兰州甜百合干',
  sweet_sauce: '京式甜面酱',
  spice_pack: '花椒料包',
  lz_gourd_blank: '葫芦坯',
  bj_tuer_blank: '素坯兔儿爷',
};
export function ingredientDisplayName(id: string): string {
  const raw = String(id || '').trim();
  const low = raw.toLowerCase();
  if (!low) return '';
  const seed = SEEDS.find((s) => s.id.toLowerCase() === low);
  if (seed) return seed.name;
  for (const a of ANIMALS) {
    if (a.cycleProductId?.toLowerCase() === low && a.cycleProductName) return a.cycleProductName;
    if (a.harvestProductId?.toLowerCase() === low && a.harvestProductName) return a.harvestProductName;
  }
  return EXTRA_INGREDIENT_NAMES[low] ?? raw;
}

/**
 * 缺这一样，从哪儿弄。（2026-12-05，Mr.Q：「加上吧」）
 *
 * 起因：菜谱卡片只写「鲜羊奶 0/1」，不说这奶哪来 —— 他看见篮里有「鲜牛奶」，
 * 就以为判定错了来报 bug。**状态在、但她看不见**，这个项目最常犯的一类缺陷。
 *
 * 判据：只写**真拿得到**的那条路 —— 动物副产按周期与产量说，作物按种子价与成熟时间说。
 * 两边都查不到就返回空串（加工品、成品菜不硬编来源），宁可不说，不许编。
 */
export function materialHint(anyOf: readonly string[]): string {
  const ids = anyOf.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
  if (!ids.length) return '';
  for (const a of ANIMALS) {
    if (!a.cycleProductId || !ids.includes(a.cycleProductId.toLowerCase())) continue;
    const every = a.cycleHours > 0 ? `每 ${a.cycleHours} 小时` : '按周期';
    return `${a.name} ¥${a.price} · ${every}产${a.cycleProductName ?? ''} ×${a.cycleYield}`;
  }
  for (const s of SEEDS) {
    if (!ids.includes(s.id.toLowerCase())) continue;
    return `种「${s.name}」· 种子 ¥${s.price} · 约 ${s.growHours} 小时成熟`;
  }
  return '';
}

/** 节庆备料提示：将 ≥24 小时的生长周期折算为「需种 N 天」，便于提前规划。 */
export function prepIngredientHint(anyOf: readonly string[]): string {
  const ids = anyOf.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
  if (!ids.length) return '';
  for (const a of ANIMALS) {
    if (!a.cycleProductId || !ids.includes(a.cycleProductId.toLowerCase())) continue;
    const every = a.cycleHours > 0
      ? (a.cycleHours >= 24 ? `每 ${Math.ceil(a.cycleHours / 24)} 天` : `每 ${a.cycleHours} 小时`)
      : '按周期';
    return `${a.name} ¥${a.price} · ${every}产${a.cycleProductName ?? ''} ×${a.cycleYield}`;
  }
  for (const s of SEEDS) {
    if (!ids.includes(s.id.toLowerCase())) continue;
    const cycle = s.growHours >= 24 ? `需种 ${Math.ceil(s.growHours / 24)} 天` : `约 ${s.growHours} 小时成熟`;
    return `种「${s.name}」· ${cycle}（¥${s.price}）`;
  }
  return '';
}

function summarizeIngredientStocks(pantry: readonly PantryItem[] | undefined, anyOf: readonly string[]) {
  const list = Array.isArray(pantry) ? pantry : [];
  const lowSet = new Set(anyOf.map((id) => String(id || '').toLowerCase()));
  const batchQualityStocks = (batches: readonly PantryItem[]) => {
    const qMap = new Map<string, { quality?: OutputQualityId; qualityLabel: string; qty: number }>();
    for (const p of batches) {
      if (p.qty <= 0) continue;
      const key = p.quality ?? '';
      const cur = qMap.get(key);
      if (cur) cur.qty += p.qty;
      else qMap.set(key, {
        ...(p.quality ? { quality: p.quality } : {}),
        qualityLabel: p.quality ? OUTPUT_QUALITY_META[p.quality].label : '无级',
        qty: p.qty,
      });
    }
    return Array.from(qMap.values());
  };
  const candidateStocks = anyOf.map((id) => {
    const batches = list.filter((p) => p.qty > 0 && (p.itemId || inferIngredientId(p.name).itemId).toLowerCase() === id.toLowerCase());
    return {
      itemId: id,
      name: batches[0]?.name ?? ingredientDisplayName(id),
      qty: batches.reduce((s, p) => s + p.qty, 0),
      qualityStocks: batchQualityStocks(batches),
    };
  });
  const qMap = new Map<string, { quality?: OutputQualityId; qualityLabel: string; qty: number }>();
  for (const p of list) {
    if (p.qty <= 0) continue;
    const id = (p.itemId || inferIngredientId(p.name).itemId).toLowerCase();
    if (!lowSet.has(id)) continue;
    const key = p.quality ?? '';
    const cur = qMap.get(key);
    if (cur) cur.qty += p.qty;
    else qMap.set(key, {
      ...(p.quality ? { quality: p.quality } : {}),
      qualityLabel: p.quality ? OUTPUT_QUALITY_META[p.quality].label : '无级',
      qty: p.qty,
    });
  }
  return { candidateStocks, qualityStocks: Array.from(qMap.values()) };
}

/** 整方最终扣料计划驱动的原料评估行（单一真值：canCook/canCraft、ok、defaultPick 共用）。 */
function buildIngredientEvalRows(
  pantry: readonly PantryItem[] | undefined,
  ingredients: readonly { label?: string; anyOf: readonly string[]; qty: number }[],
  choices?: unknown,
): { rows: RecipeEvalResult['ingredients']; planOk: boolean; planReason?: string } {
  const safePantry = Array.isArray(pantry) ? pantry : [];
  const plan = planRecipeIngredientConsumption(safePantry, ingredients, choices);
  const failedLabels = new Set<string>();
  if (!plan.ok) {
    for (const m of String(plan.reason ?? '').matchAll(/槽位「([^」]+)」/g)) failedLabels.add(m[1]!);
  }
  const rows: RecipeEvalResult['ingredients'] = ingredients.map((req, idx) => {
    const slot = plan.ok ? plan.slots[idx] : undefined;
    const have = pantryCountByIds(safePantry, req.anyOf);
    const defaultPick = slot ? describePlannedSlotPick(safePantry, slot.takes) : [];
    const slotConsumed = slot ? slot.takes.reduce((sum, t) => sum + t.qty, 0) : 0;
    const ok = plan.ok
      ? slotConsumed >= req.qty
      : (have >= req.qty && failedLabels.size > 0 && !failedLabels.has(String(req.label ?? '')));
    const stockDetail = summarizeIngredientStocks(safePantry, req.anyOf);
    /* 只有缺的时候才去算来源 —— 不缺就不必查表，也不给面板塞无用字段。 */
    return {
      label: String(req.label ?? ''),
      anyOf: req.anyOf,
      need: req.qty,
      have,
      ok,
      hint: ok ? '' : materialHint(req.anyOf),
      candidateStocks: stockDetail.candidateStocks,
      qualityStocks: stockDetail.qualityStocks,
      ...(defaultPick.length ? { defaultPick } : {}),
    };
  });
  return { rows, planOk: plan.ok, planReason: plan.ok ? undefined : plan.reason };
}

export function evaluateRecipe(
  state: {
    job: { certs: string[] };
    skills?: Partial<Record<SkillDomain, number>>;
    gear?: string[];
    pantry: PantryItem[];
    knowledgeSystem?: Pick<KnowledgeSystemState, 'allocated'>;
    dlcEstate?: DlcEstateState;
  },
  recipe: RecipeDef,
  opts?: { ingredientChoices?: unknown } | unknown,
): RecipeEvalResult {
  const rawChoices = opts && typeof opts === 'object' && !Array.isArray(opts) && 'ingredientChoices' in (opts as Record<string, unknown>)
    ? (opts as { ingredientChoices?: unknown }).ingredientChoices
    : opts;
  const certs = state.job?.certs ?? [];
  const cookExp = Number(state.skills?.cooking ?? 0);
  const gear = Array.isArray(state.gear) ? state.gear : [];

  let unlocked = true;
  let lockReason = '';
  const cuiEval = evaluateCuisineUnlock(state, recipe);
  if (!cuiEval.allowed) {
    unlocked = false;
    lockReason = cuiEval.reason;
  }
  const hasChefCert = certs.includes('厨师证');
  if (unlocked && recipe.tier === 'feast') {
    if (!hasChefCert || cookExp < 40) {
      unlocked = false;
      lockReason = '私房主厨宴需持「厨师证」且烹饪熟练度 ≥ 40';
    } else if (recipe.needEquip && !gear.includes(recipe.needEquip)) {
      const eq = findEquip(recipe.needEquip);
      unlocked = false;
      lockReason = `需要添置「${eq ? eq.name : recipe.needEquip}」`;
    }
  } else if (unlocked && recipe.tier === 'chef') {
    if (!hasChefCert && cookExp < 20) {
      unlocked = false;
      lockReason = '需要「厨师证」或烹饪熟练度 ≥ 20';
    } else if (recipe.needEquip && !gear.includes(recipe.needEquip) && !hasChefCert) {
      const eq = findEquip(recipe.needEquip);
      unlocked = false;
      lockReason = `需要添置「${eq ? eq.name : recipe.needEquip}」或持「厨师证」`;
    }
  }
  if (unlocked && recipe.knowledgeReq) {
    for (const [kd, need] of Object.entries(recipe.knowledgeReq)) {
      if (!need || need <= 0) continue;
      const dom = kd as KnowledgeDomain;
      const cur = Math.floor(Number(state.knowledgeSystem?.allocated?.[dom] ?? 0));
      if (cur < need) {
        unlocked = false;
        lockReason = `需${KNOWLEDGE_DOMAIN_LABEL[dom] ?? dom}学识 ≥ ${need}（当前 ${cur}）`;
        break;
      }
    }
  }

  const { rows: ingredients, planOk, planReason } = buildIngredientEvalRows(state.pantry, recipe.ingredients, rawChoices);
  const missingLabels = planOk ? [] : ingredients.filter((i) => !i.ok).map((i) => (
    i.have < i.need ? `${i.label}（差 ${i.need - i.have}）` : `${i.label}（整方计划冲突：${planReason ?? '不可用'}）`
  ));
  if (!planOk && missingLabels.length === 0) missingLabels.push(planReason ?? '整方扣料计划不可用');
  const canCook = unlocked && planOk && ingredients.every((i) => i.ok);

  return { recipe, unlocked, lockReason, canCook, ingredients, missingLabels };
}

export function evaluateAllRecipes(
  state: {
    job: { certs: string[] };
    skills?: Partial<Record<SkillDomain, number>>;
    gear?: string[];
    pantry: PantryItem[];
    knowledgeSystem?: Pick<KnowledgeSystemState, 'allocated'>;
  },
  list: readonly RecipeDef[] = RECIPES,
): RecipeEvalResult[] {
  return list.map((r) => evaluateRecipe(state, r));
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

export function isNoodleRecipe(recipe: RecipeDef): boolean {
  return /noodle|面|粉|饺|饼|包|馒头/i.test(`${recipe.id} ${recipe.name}`);
}

function gainCookingExperience(state: RecipeHostState, recipe: Pick<RecipeDef, 'id' | 'tier' | 'cuisineId' | 'fitnessGain'>): void {
  recordCuisineCookMastery(state, recipe);
  state.skills ??= {};
  state.skills.cooking = Math.min(100, (state.skills.cooking ?? 0) + 1.5);
  if (recipe.fitnessGain && recipe.fitnessGain > 0) {
    state.fitness = Math.min(100, Math.max(5, (state.fitness ?? 25) + recipe.fitnessGain));
  }
}

function gainWorkbenchExperience(state: RecipeHostState, domain: SkillDomain, kd: KnowledgeDomain, efficiency: number, now: Date): void {
  state.skills ??= {};
  state.skills[domain] = Math.min(100, (state.skills[domain] ?? 0) + 1.2);
  if (state.knowledgeSystem) {
    addKnowledgeProgress(state.knowledgeSystem, 0.12, kd, now.getTime(), { homeEfficiencyBonus: efficiency });
  }
}

/** 只由 advance 在到达活动终点时调用。取消时整批丢弃，不发放经验或成品。 */
export function finishPendingCraft(state: RecipeHostState, pending: PendingCraft, end: Date): string {
  if (pending.kind === 'work_output') {
    const item = pending.workOutput;
    addWorkOutputEntry(state.workOutputs ??= [], { ...item, createdAt: end.toISOString() });
    gainWorkbenchExperience(state, item.domain, pending.knowledgeDomain, pending.efficiency, end);
    return `在${item.jobName}做出了【${item.qualityLabel}】「${item.name}」，已收进作品仓（估值 ¥${item.value}）。`;
  }
  const dish = pending.cookedDish;
  addCookedDish(state.cookedDishes ??= [], { ...dish, cookedAt: end.toISOString() });
  gainCookingExperience(state, { id: dish.recipeId, tier: dish.tier, cuisineId: pending.cuisineId, fitnessGain: pending.fitnessGain });
  if (state.knowledgeSystem) addKnowledgeProgress(state.knowledgeSystem, pending.knowledgeGain, 'cooking', end.getTime());
  state.vitals.fun = Math.max(0, Math.min(100, state.vitals.fun + pending.funBonus));
  return `做好了 ${dish.qty} 份「${dish.name}」存进成品菜格（品相【${dish.qualityLabel}】）。`;
}

type CookOptions = {
  noodleBonus?: number; foodMoodBonus?: number; craftMoodBonus?: number; luckBonus?: number;
  roll?: number; rnd?: () => number; dateKey?: string; extraFurniture?: readonly HomeDecorItemDef[];
  ingredientChoices?: unknown; strictHome?: boolean; mealAllocation?: unknown;
  walletScope?: 'own_only'; curiosityReservationId?: string; curiosityOriginDateKey?: string;
};

/** 先唯一选定配方，供费用预检和制作共同使用。歧义或显式 ID 未命中时不得预占。 */
export function resolveCookRequest(recipeQuery: string, pool: readonly CatalogRecipeDef[], recipeId?: string) {
  const resolved = resolveRecipeInCatalog(recipeQuery, pool, { recipeId });
  if (resolved.status === 'ambiguous') {
    return { ok: false as const, reason: formatAmbiguousRecipeReason(resolved) };
  }
  if (resolved.status !== 'matched') {
    const sample = pool.slice(0, 6).map((r) => r.name).join('、');
    return { ok: false as const, reason: `没找到叫「${recipeId || recipeQuery || '空白'}」的菜谱。可以试试：${sample} 等（调 action=menu 看全部 ${pool.length} 道菜谱）。` };
  }
  return { ok: true as const, recipe: resolved.recipe };
}

export function applyCookRecipe(
  state: RecipeHostState,
  recipeQuery: string,
  mode: 'eat' | 'store',
  now: Date,
  opts: CookOptions & { recipeId?: string; customRecipes?: readonly CatalogRecipeDef[] } = {},
): ReturnType<typeof applyResolvedCookRecipe> {
  const checked = validateRawIngredientChoices(opts.ingredientChoices);
  if (!checked.ok) return { ok: false, reason: checked.reason, paid: 0, cash: state.money.cash, usedSources: [] };
  const request = resolveCookRequest(recipeQuery, opts.customRecipes ?? RECIPES, opts.recipeId);
  if (!request.ok) return { ...request, paid: 0, cash: state.money.cash, usedSources: [] };
  return applyResolvedCookRecipe(state, request.recipe, mode, now, { ...opts, ingredientChoices: checked.choices });
}

/** 窗口、资格、整方扣料和入库在同一路径执行，不再以名字重新选择。 */
export function applyResolvedCookRecipe(
  state: RecipeHostState,
  recipe: CatalogRecipeDef,
  mode: 'eat' | 'store',
  now: Date,
  opts: CookOptions,
): {
  ok: boolean;
  reason?: string;
  recipe?: RecipeDef;
  mode?: 'eat' | 'store';
  paid: number;
  cash: number;
  usedSources: string[];
  dishQty?: number;
  foodGain?: number;
  funGain?: number;
  quality?: OutputQualityId;
  qualityLabel?: string;
  /** 这一锅实际占掉的时间（分钟）。 */
  minutes?: number;
  mainMealBuffSummary?: string;
  moodHealNote?: string;
  clearedBadMood?: string;
  healingBounceNote?: string;
  mealOverflowNote?: string;
  festivalNote?: string;
  dumplingFortune?: 'coin' | 'sweet' | 'plain';
} {
  // 两个下厨入口最终都在此按同一配方校验原始类型和槽位，先于任何消耗或活动。
  const checkedCookChoices = validateIngredientChoicesForRecipe(recipe.ingredients, opts.ingredientChoices);
  if (!checkedCookChoices.ok) {
    return { ok: false, reason: checkedCookChoices.reason, paid: 0, cash: state.money.cash, usedSources: [] };
  }

  const busyUntil = Math.max(
    state.asleepUntil ? Date.parse(state.asleepUntil) : 0,
    state.activity ? Date.parse(state.activity.until) : 0,
  );
  if (Number.isFinite(busyUntil) && busyUntil > now.getTime()) {
    return { ok: false, reason: `你这会儿正忙着「${state.activity?.label ?? '休息'}」，腾出手再下厨。`, paid: 0, cash: state.money.cash, usedSources: [] };
  }

  // 节庆限定菜门禁：任何情况下在非节庆窗口一律拒绝下厨（保持「过节才能做」铁律）
  if (recipe.festivalIds?.length) {
    const cookDay = opts.dateKey
      ?? `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const activeFestIds = new Set<string>(resolveActiveFestivals(cookDay).map((h) => h.def.id));
    if (!recipe.festivalIds.some((fid) => activeFestIds.has(fid))) {
      const winText = describeFestivalWindowForIds(recipe.festivalIds, cookDay) || '对应节庆期间';
      return {
        ok: false,
        reason: `「${recipe.name}」是节庆限定菜，仅在 ${winText} 开放烹饪，现在可以先提前备齐材料。`,
        paid: 0,
        cash: state.money.cash,
        usedSources: [],
      };
    }
  }

  const cookChoices = checkedCookChoices.choices;
  const ev = evaluateRecipe(state, recipe, { ingredientChoices: cookChoices });
  if (!ev.unlocked) {
    return { ok: false, reason: `「${recipe.name}」是进阶菜谱，${ev.lockReason}。（像炭烤红薯、番茄鸡蛋汤、葱油拌面等家常简食无需厨师证就能做！）`, paid: 0, cash: state.money.cash, usedSources: [] };
  }
  if (ev.missingLabels.length > 0) {
    return { ok: false, reason: `做「${recipe.name}」还缺原料：${ev.missingLabels.join('、')}。先种菜或去养殖场收货吧。`, paid: 0, cash: state.money.cash, usedSources: [] };
  }
  if (state.money.cash < recipe.fuelCost) {
    return { ok: false, reason: `开火油盐炭火费需要 ${recipe.fuelCost} 元，手上现金不够了。`, paid: 0, cash: state.money.cash, usedSources: [] };
  }
  if (mode === 'store' && state.vitals.energy < 10) {
    return { ok: false, reason: `精力只剩 ${Math.round(state.vitals.energy)} 点了，歇一歇再起灶备菜吧。`, paid: 0, cash: state.money.cash, usedSources: [] };
  }
  if (mode === 'store' && recipe.fuelCost > 0) {
    reconcileExternalCashMutation(state.money);
    if ((state.money.ownCash ?? state.money.cash) < recipe.fuelCost) {
      return { ok: false, reason: `打包存储「${recipe.name}」需 ${recipe.fuelCost} 元自有资金炭火打包费，自有资金不足。`, paid: 0, cash: state.money.cash, usedSources: [] };
    }
  }

  const cookPlan = planRecipeIngredientConsumption(state.pantry, recipe.ingredients, cookChoices);
  if (!cookPlan.ok) {
    return { ok: false, reason: cookPlan.reason, paid: 0, cash: state.money.cash, usedSources: [] };
  }
  // 单 23：先只读预算原料品质加成，待掷品质与配点/燃料全部校验通过后才真正扣料（ML-02 零扣料）。
  const plannedDetails: ConsumedPantryDetail[] = [];
  for (const slot of cookPlan.slots) {
    for (const take of slot.takes) {
      const p = state.pantry[take.pantryIndex];
      if (!p || take.qty <= 0) continue;
      plannedDetails.push({
        itemId: p.itemId || inferIngredientId(p.name).itemId,
        name: p.name,
        origin: p.origin,
        ...(p.quality ? { quality: p.quality } : {}),
        qty: take.qty,
      });
    }
  }
  const ingQualityBonus = calcIngredientQualityBonus(plannedDetails);

  const cookExp = state.skills?.cooking ?? 0;
  const cookTrained = state.trained?.cooking ?? 0;
  const nowMs = now.getTime();
  const activeMoods = state.moodlets.filter((m) => Date.parse(m.expiresAt) > nowMs);
  const goodCnt = activeMoods.filter((m) => m.kind === 'good').length;
  const badCnt = activeMoods.filter((m) => m.kind === 'bad').length;
  const mp = resolveMoodProfile(state.moodFacets ?? defaultMoodFacets(), state.mood, goodCnt, badCnt);
  const effPassives = computeEffectivePassives(state.homeDecor, state.activeItemBuffs, nowMs, opts.extraFurniture, { atHome: opts.strictHome !== false, activeMealBuff: state.activeMealBuff });
  const cuiEval = evaluateCuisineUnlock(state, recipe);
  const effLuck = (opts.luckBonus ?? 0) + cuiEval.qualityBonus;
  const combinedQualDelta = mp.craftQualityBonus + (effPassives.craftQualityBonus ?? 0);
  const cookQual = (() => {
    if (cuiEval.maxExquisiteChance < 1) {
      const odds = qualityOdds(cookExp, {
        trainedCount: cookTrained,
        moodPolarity: mp.polarity,
        moodQualityDelta: combinedQualDelta,
        luckBonus: effLuck + ingQualityBonus,
      });
      const maxExq = Math.max(0, Math.round(cuiEval.maxExquisiteChance * 100));
      if (odds.exquisite > maxExq) {
        odds.fine += odds.exquisite - maxExq;
        odds.exquisite = maxExq;
      }
      const r = typeof opts.roll === 'number' && Number.isFinite(opts.roll)
        ? Math.max(0, Math.min(0.999999, opts.roll))
        : Math.random();
      const pct = r * 100;
      if (pct < odds.common) return OUTPUT_QUALITY_META.common;
      if (pct < odds.common + odds.good) return OUTPUT_QUALITY_META.good;
      if (pct < odds.common + odds.good + odds.fine) return OUTPUT_QUALITY_META.fine;
      return OUTPUT_QUALITY_META.exquisite;
    }
    return rollWorkQuality(cookExp, {
      trainedCount: cookTrained,
      moodPolarity: mp.polarity,
      moodQualityDelta: combinedQualDelta,
      luckBonus: effLuck + ingQualityBonus,
      roll: opts.roll,
    });
  })();
  const qualFoodFunFactor = 1 + (cookQual.valueMult - 1) * 0.45;

  const noodleRaw = Number(opts.noodleBonus) || 0;
  const noodleActive = noodleRaw !== 0 && isNoodleRecipe(recipe);
  const noodlePct = noodleActive
    ? (Math.abs(noodleRaw) < 1 ? Math.max(-0.5, Math.min(2, noodleRaw)) : Math.max(-0.5, Math.min(2, noodleRaw / 100)))
    : 0;
  const effFoodGain = Math.max(1, Math.round(recipe.foodGain * (1 + noodlePct) * qualFoodFunFactor));
  const effBaseFunGain = Math.max(1, Math.round(recipe.funGain * (1 + noodlePct) * qualFoodFunFactor));
  const foodMoodDelta = normalizeMoodBonus(opts.foodMoodBonus);
  const craftMoodDelta = normalizeMoodBonus(opts.craftMoodBonus);

  // 单 23：吃正餐先校验配点（合法性 + 单维上限 + 总点 ≤ 本餐总点数），非法硬拒且零变更。
  let validatedMealAllocation: Record<MealBuffDimension, number> | undefined;
  if (mode === 'eat') {
    const tier = mealTierFromRecipeTier(recipe.tier);
    const totalPoints = getMealMatrixEntry(tier, normalizeMealQuality(cookQual.id)).totalPoints;
    if (opts.mealAllocation !== undefined && opts.mealAllocation !== null) {
      const v = validateMealAllocation(opts.mealAllocation, totalPoints);
      if (!v.ok) {
        return {
          ok: false,
          reason: `配点不合法：${v.reason}（本餐共 ${totalPoints} 点，未扣原料、未改变正餐状态）`,
          paid: 0,
          cash: state.money.cash,
          usedSources: [],
        };
      }
      validatedMealAllocation = v.allocations;
    }
  }

  const usedSources: string[] = [];
  const refundItems: PantryItem[] = [];
  let unitCostSum = 0;
  const absorbPlannedPantry = (): void => {
    const applied = applyPlannedPantryConsumption(state.pantry, cookPlan, mode === 'store' ? refundItems : undefined);
    usedSources.push(...applied.sources);
    unitCostSum += applied.totalUnitCost;
  };

  if (mode === 'store') {
    // 单 23：先验燃料/扣费通过后才扣料；燃料失败时 pantry/cookedDishes 零变更。
    reconcileExternalCashMutation(state.money);
    const debFuel = debitWallet(state, { amount: recipe.fuelCost, scope: 'own_only' });
    if (!debFuel.ok) {
      return { ok: false, reason: `打包存储「${recipe.name}」需 ${recipe.fuelCost} 元自有资金炭火打包费，自有资金不足。`, paid: 0, cash: state.money.cash, usedSources: [] };
    }
    absorbPlannedPantry();
    const knowMult = 1 + (effPassives.knowledgeEfficiency ?? 0) + (effPassives.domainKnowledgeBonus?.cooking ?? 0);
    const yieldQty = noodleActive ? applyYieldBonus(2, noodleRaw) : 2;
    const storeEnergyCost = Math.max(1, Math.round(6 * Math.max(0.5, 1 - (effPassives.loadRelief ?? 0))));
    state.vitals.energy = Math.max(0, state.vitals.energy - storeEnergyCost);
    const customStoredRecipe = Boolean(
      (recipe as CatalogRecipeDef).modId
      || (recipe as CatalogRecipeDef).nsId
      || /^mod:/i.test(String(recipe.id || '')),
    );
    const cookedDish: Omit<CookedDishItem, 'id'> = {
      recipeId: recipe.id,
      name: recipe.name,
      qty: yieldQty,
      unitCost: Math.max(1, Math.round((unitCostSum + recipe.fuelCost) / yieldQty)),
      foodGain: effFoodGain,
      funGain: effBaseFunGain,
      ...(recipe.energyGain ? { energyGain: recipe.energyGain } : {}),
      ...(recipe.cleanGain ? { cleanGain: recipe.cleanGain } : {}),
      tier: recipe.tier,
      quality: cookQual.id,
      qualityLabel: cookQual.label,
      cookedAt: now.toISOString(),
      ...(customStoredRecipe ? { customRecipe: true } : {}),
    };
    const storeMins = beginCraftActivity(state, {
      pendingCraft: {
        kind: 'cooked_dish', label: recipe.name, aliases: [recipe.id, ...(recipe.aliases ?? [])],
        cookedDish, refundCash: recipe.fuelCost, refundItems,
        cuisineId: recipe.cuisineId, fitnessGain: recipe.fitnessGain ?? 0,
        knowledgeGain: 0.08 * knowMult, funBonus: craftMoodDelta,
      },
      mood: { text: recipe.moodText, kind: 'good', hours: 4 },
      id: 'cook',
      label: `开火做「${recipe.name}」（${cookQual.label}，打包存着）`,
      minutes: recipe.minutes,
      now,
      scene: `家里灶台前（用${usedSources.join('、')}做${recipe.name}）`,
    });
    state.updatedAt = now.toISOString();
    return { ok: true, recipe, mode: 'store', paid: recipe.fuelCost, cash: state.money.cash, usedSources, dishQty: yieldQty, foodGain: effFoodGain, funGain: effBaseFunGain, quality: cookQual.id, qualityLabel: cookQual.label, minutes: storeMins };
  }

  // mode === 'eat'：进入耗时烹饪活动；正餐 Buff/疗愈/节庆彩头/回弹精力差额全部延后至完工一次发放。
  const curDateKey = opts.dateKey || localMomentFromMs(nowMs).dateKey;
  const mealPlan = buildMealPendingReward(state, {
    recipeKey: recipe.id,
    name: recipe.name,
    tier: recipe.tier,
    quality: cookQual.id,
    ...(recipe.cuisineId ? { cuisineId: recipe.cuisineId } : {}),
    baseEnergyGain: recipe.energyGain ?? -2,
    ...(validatedMealAllocation ? { mealAllocation: validatedMealAllocation } : {}),
    atHome: opts.strictHome !== false,
    rnd: opts.rnd,
    dateKey: curDateKey,
    nowMs,
  });
  if (!mealPlan.ok) {
    return { ok: false, reason: mealPlan.reason ?? '配点不合法（未扣原料）', paid: 0, cash: state.money.cash, usedSources: [] };
  }
  absorbPlannedPantry();
  gainCookingExperience(state, recipe);
  const effFunGain = Math.max(1, effBaseFunGain + foodMoodDelta + craftMoodDelta);
  const m = Math.max(10, recipe.minutes);
  const untilIso = new Date(now.getTime() + m * 60_000).toISOString();
  state.asleepFrom = '';
  state.asleepUntil = '';
  state.activity = {
    kind: 'act',
    id: 'cook',
    label: `制作并享用「${recipe.name}」（${cookQual.label}）`,
    from: now.toISOString(),
    until: untilIso,
    minutes: m,
    perMin: {
      food: effFoodGain / m,
      fun: effFunGain / m,
      energy: ((recipe.energyGain ?? -2) / m),
      clean: ((recipe.cleanGain ?? -1) / m),
    },
    costPerMin: recipe.fuelCost > 0 ? recipe.fuelCost / m : 0,
    costAcc: 0,
    costPaid: 0,
    ...(opts.walletScope === 'own_only' ? { walletScope: 'own_only' as const } : {}),
    ...(opts.curiosityReservationId ? { curiosityReservationId: opts.curiosityReservationId } : {}),
    ...(opts.curiosityOriginDateKey ? { curiosityOriginDateKey: opts.curiosityOriginDateKey } : {}),
    mood: { text: recipe.moodText, kind: 'good', hours: 4 },
    scene: `家里灶台前（用${usedSources.join('、')}做${recipe.name}）`,
    skipActMoodFacetDelta: true,
    pendingMeal: mealPlan.pending,
  };
  stampActivityZone(state as unknown as LifeState);
  pushMemory(state, `用${usedSources.join('、')}开火做了【${cookQual.label}】「${recipe.name}」。`, now);
  if (state.knowledgeSystem) {
    refreshKnowledgeDomainActivity(state.knowledgeSystem, 'cooking', nowMs);
  }
  state.updatedAt = now.toISOString();
  return {
    ok: true,
    recipe,
    mode: 'eat',
    paid: 0,
    cash: state.money.cash,
    usedSources,
    foodGain: effFoodGain,
    funGain: effFunGain,
    quality: cookQual.id,
    qualityLabel: cookQual.label,
    ...(mealPlan.mainMealBuffSummary ? { mainMealBuffSummary: mealPlan.mainMealBuffSummary } : {}),
    ...(mealPlan.mealOverflowNote ? { mealOverflowNote: mealPlan.mealOverflowNote } : {}),
    ...(mealPlan.foodMoodHealNote ? { moodHealNote: mealPlan.foodMoodHealNote } : {}),
    ...(mealPlan.healingBounceNote ? { healingBounceNote: mealPlan.healingBounceNote } : {}),
    ...(mealPlan.clearedBadMood ? { clearedBadMood: mealPlan.clearedBadMood } : {}),
    ...(mealPlan.festivalNote ? { festivalNote: mealPlan.festivalNote } : {}),
    ...(mealPlan.dumplingFortune ? { dumplingFortune: mealPlan.dumplingFortune } : {}),
    ...(mealPlan.festivalEgg ? { festivalEgg: mealPlan.festivalEgg } : {}),
  };
}

export function applyEatCookedDish(
  state: RecipeHostState,
  dishQuery: string,
  now: Date,
  opts: { foodMoodBonus?: number; mealAllocation?: unknown; atHome?: boolean; rnd?: () => number; dateKey?: string; exactDishId?: string; usageOwner?: string; noAutoFinish?: boolean; coopMealSocial?: { opId: string; dateKey: string } } = {},
): { ok: boolean; reason?: string; dishName?: string; minutes?: number; mainMealBuffSummary?: string; moodHealNote?: string; clearedBadMood?: string; healingBounceNote?: string; mealOverflowNote?: string; isFishSurplus?: boolean; festivalNote?: string; dumplingFortune?: 'coin' | 'sweet' | 'plain'; festivalEgg?: string; pending?: boolean } {
  const nowMs = now.getTime();
  const curDateKey = opts.dateKey || localMomentFromMs(nowMs).dateKey;
  const rawFs = state.festivalState?.fishSurplus;
  const validFs = rawFs && Number.isFinite(rawFs.expiresAtMs) && nowMs < rawFs.expiresAtMs ? rawFs : null;
  if (rawFs && !validFs && state.festivalState) {
    state.festivalState.fishSurplus = null;
  }
  const dishes = state.cookedDishes ?? [];
  const rawDishQuery = String(dishQuery ?? '').trim();
  // 二段留余只作明确指代，且决策排在库存真实 ID、规范全名与歧义之后；id: 与裸命名空间 ID 查询不触发留余。
  const surplusEligible = !opts.exactDishId
    && !/^id:/i.test(rawDishQuery)
    && !/^mod:[^:\s]+:\S+$/i.test(rawDishQuery)
    && Boolean(validFs && curDateKey > validFs.dateKey && matchesFishSurplusQuery(rawDishQuery));
  if (!surplusEligible && !dishes.length) {
    return { ok: false, reason: '成品菜格里眼下空着呢，先用储物篮原料做一道菜存着吧。' };
  }
  const busyUntil = Math.max(
    state.asleepUntil ? Date.parse(state.asleepUntil) : 0,
    state.activity ? Date.parse(state.activity.until) : 0,
  );
  if (Number.isFinite(busyUntil) && busyUntil > nowMs) {
    return { ok: false, reason: `这会儿正忙着「${state.activity?.label ?? '休息'}」，腾出手再热饭吃。` };
  }
  if (state.vitals.food >= 98) {
    return { ok: false, reason: '你已经吃得很饱了（饱腹已满），这会儿实在吃不下了，先把菜收在格子里留着下顿吧。' };
  }
  const startFishSurplusMeal = (fs: NonNullable<typeof rawFs>) => {
    const m = 15;
    state.asleepFrom = '';
    state.asleepUntil = '';
    const note = '把除夕留下的半尾红烧鱼热透吃了，讨个年年有余的好彩头。';
    state.activity = {
      kind: 'act',
      id: 'eat',
      label: `热吃「${fs.dishName}」`,
      from: now.toISOString(),
      until: new Date(nowMs + m * 60_000).toISOString(),
      minutes: m,
      perMin: { food: 34 / m, fun: 14 / m },
      mood: { text: '把砂锅里留的半尾红烧鱼热透吃了，讨个年年有余的好彩头', kind: 'good', hours: 4 },
      scene: '家里餐桌前（热吃留余整鱼）',
      skipActMoodFacetDelta: true,
      pendingMeal: {
        clearFishSurplus: true,
        moodFacetsDelta: { cozy: 4, pride: 3 },
        atHome: opts.atHome !== false,
        festivalNote: note,
        memoryTexts: [note],
      },
    };
    stampActivityZone(state as unknown as LifeState);
    state.updatedAt = now.toISOString();
    return {
      ok: true,
      dishName: fs.dishName,
      minutes: m,
      isFishSurplus: true,
      festivalNote: note,
      pending: true,
    };
  };
  const qRank = (qual?: string) => (qual === 'exquisite' ? 3 : qual === 'fine' ? 2 : qual === 'good' ? 1 : 0);
  const allDishRecipes = buildFullOfficialDishCatalog();
  const isModNamespaceStored = (d: CookedDishItem): boolean => /^mod:/i.test(String(d.recipeId || '').trim());
  const isProtectedStoredDish = (d: CookedDishItem): boolean => d.customRecipe === true || isModNamespaceStored(d);
  // 旧名映射仅用于身份可确定的官方成品菜：命名空间 mod: / 自创标记库存绝不按名称反查官方菜谱。
  const resolveOfficialStoredRecipe = (d: CookedDishItem): RecipeDef | null => {
    if (isProtectedStoredDish(d)) return null;
    const byId = resolveRecipeInCatalog(String(d.recipeId || ''), allDishRecipes);
    if (byId.status === 'matched' && byId.layer !== 'fuzzy') return byId.recipe;
    const byName = resolveRecipeInCatalog(String(d.name || ''), allDishRecipes);
    if (byName.status === 'matched' && byName.layer !== 'fuzzy') return byName.recipe;
    return null;
  };
  const rawTrimmed = rawDishQuery;
  const lowerRaw = rawTrimmed.toLowerCase();
  // 旧动作名 eat_dish 作为老档查询别名：等价于老版不传菜名（从成品菜格里选一份热吃）
  const q = lowerRaw === 'eat_dish' ? '' : lowerRaw;
  const explicitIdMatch = /^id:\s*(.+)$/i.exec(rawTrimmed);
  const explicitDishId = explicitIdMatch ? explicitIdMatch[1].trim() : '';
  const explicitDishIdLower = explicitDishId.toLowerCase();
  const explicitOfficialTarget = explicitDishId
    ? (() => {
        const res = resolveRecipeInCatalog(`id:${explicitDishId}`, allDishRecipes);
        return res.status === 'matched' ? res.recipe : null;
      })()
    : null;
  const namespaceQuery = !explicitDishId && /^mod:[^:\s]+:\S+$/i.test(rawTrimmed);
  const catalogIdQuery = !explicitDishId && q
    ? (namespaceQuery || allDishRecipes.some((r) => r.id.toLowerCase() === lowerRaw))
    : false;
  const byQualityDesc = (a: CookedDishItem, b: CookedDishItem): number => qRank(b.quality) - qRank(a.quality);
  const dishIdLower = (d: CookedDishItem): string => String(d.recipeId || '').trim().toLowerCase();
  // 与制作解析共用规范键：去除内部空白（含全角空格）并小写；热吃全名匹配与制作保持同一口径。
  const qNameKey = normRecipeNameKey(rawTrimmed);
  const dishNameKey = (d: CookedDishItem): string => normRecipeNameKey(d.name);
  const ambiguousDishReason = (ids: readonly string[], queryText: string): string =>
    `成品菜格里有 ${ids.length} 个匹配「${queryText}」的成品，本次未消耗任何库存；请改用 id:<菜谱id> 精确指定：${ids.join('、')}。`;
  const distinctRecipeIds = (list: readonly CookedDishItem[]): string[] =>
    [...new Set(list.map((d) => String(d.recipeId || '').trim()))].sort();
  const officialTargetForIdQuery = (() => {
    if (!catalogIdQuery || !q) return null;
    const res = resolveRecipeInCatalog(rawTrimmed, allDishRecipes);
    return res.status === 'matched' && res.layer !== 'fuzzy' ? res.recipe : null;
  })();

  let matching: CookedDishItem[] = [];
  let ambiguousReason = '';
  if (opts.exactDishId) {
    matching = dishes.filter((d) => d.id === opts.exactDishId && d.qty > 0);
  } else if (explicitDishId) {
    // 显式 ID 只按目标 ID（及非保护官方旧名历史身份）命中；绝不退回同名匹配。
    const direct = dishes.filter((d) => d.qty > 0 && dishIdLower(d) === explicitDishIdLower);
    if (direct.length) {
      matching = direct.sort(byQualityDesc);
    } else {
      const viaLegacy = dishes.filter((d) => {
        if (d.qty <= 0 || isProtectedStoredDish(d) || !explicitOfficialTarget) return false;
        const stored = resolveOfficialStoredRecipe(d);
        return Boolean(stored && stored.id === explicitOfficialTarget.id);
      });
      matching = viaLegacy.sort(byQualityDesc);
    }
  } else if (!q) {
    matching = dishes.filter((d) => d.qty > 0).sort(byQualityDesc);
  } else if (namespaceQuery) {
    // 裸命名空间 ID 只认库存中完整 ID；不得被另一道菜品名截获，也不降级做别名/模糊匹配。
    matching = dishes.filter((d) => d.qty > 0 && dishIdLower(d) === lowerRaw).sort(byQualityDesc);
  } else {
    // 1) 库存内完整 recipeId 精确匹配最高优先（命中唯一 ID 即锁定，不被同名他菜或品质排序截获）
    const idMatches = dishes.filter((d) => d.qty > 0 && dishIdLower(d) === lowerRaw);
    const idSet = new Set(idMatches.map(dishIdLower));
    if (idSet.size === 1) {
      matching = idMatches.sort(byQualityDesc);
    } else if (idSet.size > 1) {
      ambiguousReason = ambiguousDishReason(distinctRecipeIds(idMatches), rawTrimmed);
    } else if (catalogIdQuery) {
      // 官方 ID 裸查询：库存无相同原始 ID 时，允许非保护官方成品按已知旧名历史身份映射到现代官方 ID；mod/自创保护与纯他菜名不降级。
      if (officialTargetForIdQuery) {
        matching = dishes.filter((d) => {
          if (d.qty <= 0 || isProtectedStoredDish(d)) return false;
          const stored = resolveOfficialStoredRecipe(d);
          return Boolean(stored && stored.id === officialTargetForIdQuery.id);
        }).sort(byQualityDesc);
      } else {
        matching = [];
      }
    } else {
      // 2) 库存内完整成品全名精确匹配次之（与制作共用去内部空白规范键，先于官方别名/模糊解析；同名多 ID 必须带 id: 重选）
      const nameMatches = dishes.filter((d) => d.qty > 0 && dishNameKey(d) === qNameKey);
      const nameIdSet = new Set(nameMatches.map(dishIdLower));
      if (nameIdSet.size === 1) {
        matching = nameMatches.sort(byQualityDesc);
      } else if (nameIdSet.size > 1) {
        ambiguousReason = ambiguousDishReason(distinctRecipeIds(nameMatches), rawTrimmed);
      } else if (surplusEligible && validFs) {
        // 库存既无完整 ID 也无规范全名命中时，明确留余指代才落到砂锅半尾（先于官方别名/模糊包含）。
        return startFishSurplusMeal(validFs);
      } else {
        // 3) 官方目录全名/旧名/别名/模糊匹配（只作用域非 mod/非自创保护库存）
        const officialRes = resolveRecipeInCatalog(rawTrimmed, allDishRecipes);
        const qRecipeHit = officialRes.status === 'matched' ? officialRes.recipe : null;
        if (qRecipeHit) {
          matching = dishes.filter((d) => {
            if (d.qty <= 0 || isProtectedStoredDish(d)) return false;
            const stored = resolveOfficialStoredRecipe(d);
            return Boolean(stored && stored.id === qRecipeHit.id);
          }).sort(byQualityDesc);
        } else {
          const fuzzy = dishes.filter((d) => {
            if (d.qty <= 0 || isModNamespaceStored(d)) return false;
            return dishNameKey(d).includes(qNameKey);
          });
          const fuzzyIds = new Set(fuzzy.map(dishIdLower));
          if (fuzzyIds.size === 1) matching = fuzzy.sort(byQualityDesc);
          else if (fuzzyIds.size > 1) ambiguousReason = ambiguousDishReason(distinctRecipeIds(fuzzy), rawTrimmed);
        }
      }
    }
  }
  if (!matching.length && ambiguousReason) return { ok: false, reason: ambiguousReason };
  const target = matching[0];
  if (!target) {
    if (surplusEligible && validFs) return startFishSurplusMeal(validFs);
    if (opts.exactDishId) {
      return { ok: false, reason: `成品菜格里没找到本次买入的精确批次 ${opts.exactDishId}（可能已吃完或已被挪动）。` };
    }
    return { ok: false, reason: `成品菜格里没找到「${dishQuery}」，现有：${dishes.map((d) => `${d.qualityLabel ? `【${d.qualityLabel}】` : ''}${d.name}×${d.qty}`).join('、')}。` };
  }

  // 单 23：热吃成品菜先校验配点合法性（总点/单维上限/整数非负），通过后才扣成品菜与写入正餐状态。
  if (target.blueprint && opts.atHome === false) return { ok: false, reason: '私房正餐只能在家热吃。' };
  if (target.blueprint && opts.mealAllocation != null) return { ok: false, reason: '私房正餐按出炉配点热吃，餐后仍可重配一次。' };
  const dishTier: 'simple' | 'chef' | 'feast' = (target.tier === 'feast' || target.tier === 'chef') ? target.tier : 'simple';
  const dishQuality = normalizeMealQuality(target.quality ?? 'common') as OutputQualityId;
  const skipMealBuff = target.skipMealBuff === true;
  let validatedMealAllocation: Record<MealBuffDimension, number> | undefined;
  if (opts.mealAllocation !== undefined && opts.mealAllocation !== null) {
    const totalPoints = getMealMatrixEntry(mealTierFromRecipeTier(dishTier), normalizeMealQuality(dishQuality)).totalPoints;
    const v = validateMealAllocation(opts.mealAllocation, totalPoints);
    if (!v.ok) {
      return { ok: false, reason: `配点不合法：${v.reason}（本餐共 ${totalPoints} 点，成品菜未动、正餐状态未变）` };
    }
    validatedMealAllocation = v.allocations;
  }
  const effectiveAllocation = validatedMealAllocation ?? (skipMealBuff ? undefined : target.mealAllocation);

  const protectedTarget = isProtectedStoredDish(target);
  const matchedDishRecipe = protectedTarget ? null : resolveOfficialStoredRecipe(target);
  const effectRecipeId = protectedTarget ? target.recipeId : (matchedDishRecipe?.id ?? target.recipeId);
  const mealPlan = skipMealBuff
    ? null
    : buildMealPendingReward(state, {
      recipeKey: effectRecipeId,
      profile: target.blueprint?.profile,
      cleanGain: target.cleanGain,
      name: protectedTarget ? target.name : (matchedDishRecipe?.name ?? target.name),
      tier: dishTier,
      quality: dishQuality,
      ...(protectedTarget
        ? (target.cuisineId ? { cuisineId: target.cuisineId } : {})
        : ((matchedDishRecipe?.cuisineId ?? target.cuisineId) ? { cuisineId: (matchedDishRecipe?.cuisineId ?? target.cuisineId) } : {})),
      baseEnergyGain: target.energyGain ?? 0,
      ...(effectiveAllocation ? { mealAllocation: effectiveAllocation } : {}),
      atHome: opts.atHome !== false,
      rnd: opts.rnd,
      dateKey: curDateKey,
      nowMs,
    });
  if (mealPlan && !mealPlan.ok) {
    return { ok: false, reason: mealPlan.reason ?? '配点不合法（成品菜未动）' };
  }

  consumeCookedDish(dishes, 1, target.id);
  const qualTag = target.qualityLabel ? `【${target.qualityLabel}】` : '';
  const displayName = `${qualTag}${target.name}`;
  const foodMoodDelta = normalizeMoodBonus(opts.foodMoodBonus);
  const effFunGain = Math.max(0, target.funGain + foodMoodDelta);
  const m = 20;
  state.asleepFrom = '';
  state.asleepUntil = '';
  const pendingUsageReceipt: PendingUsageReceipt | undefined = target.orderId && (target.source === 'shop' || target.source === 'stall')
    ? {
        owner: String(target.owner ?? opts.usageOwner ?? ''),
        source: target.source,
        orderId: target.orderId,
        itemName: target.name,
        ...(target.makerName ? { makerName: target.makerName } : {}),
        itemId: target.recipeId,
      }
    : undefined;
  state.activity = {
    kind: 'act',
    id: 'eat',
    label: `加热吃「${displayName}」`,
    from: now.toISOString(),
    until: new Date(now.getTime() + m * 60_000).toISOString(),
    minutes: m,
    perMin: {
      food: target.foodGain / m,
      fun: effFunGain / m,
      energy: (target.energyGain ?? 0) / m,
      clean: (target.cleanGain ?? 0) / m,
    },
    mood: { text: `热了一碗之前做的「${displayName}」，省事又合胃口`, kind: 'good', hours: 3 },
    scene: `家里餐桌前（热吃自制${displayName}）`,
    skipActMoodFacetDelta: true,
    ...(opts.noAutoFinish ? { noAutoFinish: true } : {}),
    ...(opts.coopMealSocial ? { coopMealSocial: opts.coopMealSocial } : {}),
    ...(mealPlan ? { pendingMeal: mealPlan.pending } : {}),
    ...(pendingUsageReceipt ? { pendingUsageReceipt } : {}),
  };
  stampActivityZone(state as unknown as LifeState);
  pushMemory(state, `热了成品菜格里的「${displayName}」当一顿正餐。`, now);
  state.updatedAt = now.toISOString();
  return {
    ok: true,
    dishName: displayName,
    minutes: m,
    pending: true,
    ...(mealPlan?.mainMealBuffSummary ? { mainMealBuffSummary: mealPlan.mainMealBuffSummary } : {}),
    ...(mealPlan?.mealOverflowNote ? { mealOverflowNote: mealPlan.mealOverflowNote } : {}),
    ...(mealPlan?.foodMoodHealNote ? { moodHealNote: mealPlan.foodMoodHealNote } : {}),
    ...(mealPlan?.clearedBadMood ? { clearedBadMood: mealPlan.clearedBadMood } : {}),
    ...(mealPlan?.healingBounceNote ? { healingBounceNote: mealPlan.healingBounceNote } : {}),
    ...(mealPlan?.festivalNote ? { festivalNote: mealPlan.festivalNote } : {}),
    ...(mealPlan?.dumplingFortune ? { dumplingFortune: mealPlan.dumplingFortune } : {}),
    ...(mealPlan?.festivalEgg ? { festivalEgg: mealPlan.festivalEgg } : {}),
  };
}

export function applyMealAllocate(
  state: RecipeHostState & { homeDecor?: HomeDecorState },
  rawAllocations: unknown,
  now: Date,
): {
  ok: boolean;
  reason?: string;
  activeMealBuff?: ActiveMealBuff;
  mainMealBuffSummary?: string;
  modifiers?: Record<string, number>;
  overflowNote?: string;
  effectiveText?: string;
} {
  const nowMs = now.getTime();
  const current = normActiveMealBuff(state.activeMealBuff, nowMs);
  if (!current) return { ok: false, reason: '当前没有生效中的正餐，先吃一顿正餐再调和配点吧。' };
  const realloc = reallocateActiveMealBuff(current, rawAllocations, nowMs);
  if (!realloc.ok || !realloc.activeMealBuff) return { ok: false, reason: realloc.reason ?? '配点不合法' };
  const next = realloc.activeMealBuff;
  const projected = projectActiveMealBuff(next);
  const buffRes = applyActiveItemBuff(state.activeItemBuffs, projected, nowMs);
  state.activeItemBuffs = buffRes.nextBuffs;
  state.activeMealBuff = next;
  state.updatedAt = now.toISOString();
  const mealMods = realloc.modifiers ?? computeMealBuffModifiers(next.allocations, next.affinities, next.flavorFamily, next.tier);
  const merged = computeEffectivePassives(state.homeDecor, state.activeItemBuffs, nowMs, undefined, { activeMealBuff: next });
  const baseOnly = computeEffectivePassives(state.homeDecor, state.activeItemBuffs, nowMs, undefined, { activeMealBuff: null });
  const overflowNote = buildMealOverflowNote(mealMods, merged, baseOnly) || undefined;
  return {
    ok: true,
    activeMealBuff: next,
    mainMealBuffSummary: realloc.mainMealBuffSummary,
    modifiers: mealMods,
    ...(overflowNote ? { overflowNote } : {}),
    effectiveText: formatMealEffectivePassives(merged),
  };
}

function makeWorkOutput(item: Omit<WorkOutputItem, 'id' | 'count'>): WorkOutputItem {
  // 既有库存批次可能自带 id 和数量，默认值只用于新作品。
  return {
    id: `wo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    count: 1,
    ...item,
  };
}

export function addWorkOutputEntry(
  outputs: WorkOutputItem[],
  item: Omit<WorkOutputItem, 'id' | 'count'> & { count?: number },
): WorkOutputItem {
  const qty = Math.max(1, Math.round(Number(item.count) || 1));
  const key = workOutputStackKey({ ...item, archived: false });
  const hit = outputs.find((x) => !x.archived && !x.lockedInCabinet && workOutputStackKey(x) === key);
  if (hit) {
    hit.count += qty;
    hit.value = Math.max(hit.value, item.value);
    hit.createdAt = item.createdAt;
    return hit;
  }
  const row = makeWorkOutput({ ...item, count: qty });
  row.count = qty;
  outputs.push(row);
  return row;
}

export type WorkbenchStation = 'tea' | 'weave' | 'photo' | 'book' | 'agro' | 'music_studio' | 'art_atelier';

export const WORKBENCH_STATION_LABEL: Record<WorkbenchStation, string> = {
  tea: '茶饮焙香台',
  weave: '织造手作台',
  photo: '暗房影像台',
  book: '书案装帧台',
  agro: '农牧自制台',
  music_studio: '声乐录编台',
  art_atelier: '丹青画案',
};

export interface WorkbenchUnlockCond {
  cert?: string;
  equip?: string;
  equipAll?: readonly string[];
  minExp?: number;
  knowledgeDomain?: KnowledgeDomain;
  minKnowledge?: number;
}

export interface WorkbenchRecipeDef {
  id: string;
  station: WorkbenchStation;
  stationLabel: string;
  domain: SkillDomain;
  name: string;
  aliases: readonly string[];
  unlockAny: readonly WorkbenchUnlockCond[];
  knowledgeReq?: Partial<Record<KnowledgeDomain, number>>;
  ingredients: readonly RecipeIngredientReq[];
  materialCost: number;
  minutes: number;
  energyCost: number;
  suggestedPrice: number;
  stallCategory: 'produce' | 'food' | 'craft' | 'writing' | 'photo' | 'music_media' | 'art_print';
  effect?: WorkbenchItemEffect;
  selfUse?: {
    foodGain?: number;
    funGain?: number;
    energyGain?: number;
    knowGain?: number;
    moodText?: string;
    moodHours?: number;
    farmBoost?: 'fertilizer' | 'fish_bait' | 'fert_compost' | 'feed_grain_mix';
  };
  note: string;
}

export const WORKBENCH_RECIPES: readonly WorkbenchRecipeDef[] = [
  /* ============ 工坊一：茶饮焙香台 tea (8 项) ============ */
  {
    id: 'wb_calm_tea', station: 'tea', stationLabel: '茶饮焙香台', domain: 'cooking',
    name: '薄荷洋甘菊安神茶包', aliases: ['安神茶包', '洋甘菊茶'],
    unlockAny: [{ cert: '茶艺咖啡证' }, { equip: 'coffee_kit' }, { minExp: 15 }],
    ingredients: [{ label: '清凉薄荷', anyOf: ['mint'], qty: 1 }, { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 }],
    materialCost: 3, minutes: 30, energyCost: 5, suggestedPrice: 34, stallCategory: 'food',
    effect: {
      moodDelta: { cozy: 4, fatigue: -3 },
      buff: { buffId: 'wb_calm_tea', slot: 'aroma_drink', stackKey: 'drink', durationHours: 24, summary: '夜间入睡基础消耗 -5%，居家衰减 -4%', modifiers: { nightDecayRelief: 0.05, decayRelief: 0.04 } },
      portable: true, displayableInCabinet: false,
    },
    selfUse: { funGain: 10, moodText: '冲一杯清雅安神花茶，紧绷的神经松快了不少', moodHours: 4 },
    note: '自饮缓疲劳或摆摊。',
  },
  {
    id: 'wb_fruit_coldbrew', station: 'tea', stationLabel: '茶饮焙香台', domain: 'cooking',
    name: '蜜桃蓝莓冷萃果茶', aliases: ['冷萃果茶', '蜜桃果茶', 'wb_tea_reed_mist_coldbrew', '芦花冷萃青柑冰茶'],
    unlockAny: [{ cert: '茶艺咖啡证' }, { equip: 'coffee_kit' }, { minExp: 15 }],
    ingredients: [{ label: '粉嫩水蜜桃', anyOf: ['peach'], qty: 1 }, { label: '爆浆蓝莓', anyOf: ['blueberry'], qty: 1 }],
    materialCost: 4, minutes: 25, energyCost: 4, suggestedPrice: 38, stallCategory: 'food',
    effect: {
      moodDelta: { cozy: 3, fatigue: -4 },
      buff: { buffId: 'wb_fruit_coldbrew', slot: 'aroma_drink', stackKey: 'drink', durationHours: 24, summary: '白昼外出/酷暑基础衰减 -10%', modifiers: { heatDecayRelief: 0.10, decayRelief: 0.04 } },
      portable: true, displayableInCabinet: false, foodGain: 16, energyBoost: 15,
    },
    selfUse: { foodGain: 16, funGain: 10, moodText: '冰沁冷萃果茶清爽解暑，满口果香', moodHours: 4 },
    note: '便携冷饮，夏日解暑。',
  },
  {
    id: 'wb_loquat_paste', station: 'tea', stationLabel: '茶饮焙香台', domain: 'cooking',
    name: '枇杷金桔润喉膏', aliases: ['枇杷膏', '润喉膏'],
    unlockAny: [{ cert: '茶艺咖啡证' }, { equip: 'coffee_kit' }, { minExp: 15 }],
    ingredients: [{ label: '黄金枇杷或兰州甜百合干', anyOf: ['loquat', 'lily_dry'], qty: 1 }, { label: '蜜香小金桔', anyOf: ['kumquat'], qty: 1 }, { label: '百花蜜', anyOf: ['honey'], qty: 1 }],
    materialCost: 6, minutes: 50, energyCost: 7, suggestedPrice: 62, stallCategory: 'food',
    effect: {
      moodDelta: { cozy: 4, focus: 3, fatigue: -3 },
      buff: { buffId: 'wb_loquat_paste', slot: 'aroma_drink', stackKey: 'drink', durationHours: 24, summary: '演出/说话类负荷 -8%，整体负荷 -4%', modifiers: { streakSocialRelief: 0.08, loadRelief: 0.04 } },
      portable: true, displayableInCabinet: false, energyBoost: 15,
    },
    selfUse: { funGain: 10, moodText: '温水化开一勺自熬枇杷金桔膏，喉咙温润舒服', moodHours: 5 },
    note: '高毛利润喉养生手作。',
  },
  {
    id: 'wb_fruit_vinegar', station: 'tea', stationLabel: '茶饮焙香台', domain: 'cooking',
    name: '杨梅紫葡萄手工果醋', aliases: ['手工果醋', '杨梅果醋'],
    unlockAny: [{ cert: '茶艺咖啡证' }, { equip: 'coffee_kit' }, { minExp: 15 }],
    ingredients: [{ label: '紫红杨梅或巨峰葡萄', anyOf: ['yangmei', 'grape'], qty: 2 }],
    materialCost: 5, minutes: 40, energyCost: 6, suggestedPrice: 54, stallCategory: 'food',
    effect: {
      moodDelta: { cozy: 3, focus: 2 },
      buff: { buffId: 'wb_fruit_vinegar', slot: 'aroma_drink', stackKey: 'drink', durationHours: 24, summary: '日常基础衰减 -5%', modifiers: { decayRelief: 0.05 } },
      portable: true, displayableInCabinet: false, foodGain: 14, energyBoost: 15,
    },
    selfUse: { foodGain: 14, funGain: 8, moodText: '酸甜柔和的手工果醋格外开胃', moodHours: 4 },
    note: '消化高产水果。',
  },
  {
    id: 'wb_beeswax_candle', station: 'tea', stationLabel: '茶饮焙香台', domain: 'cooking',
    name: '苦水玫瑰蜂蜡香薰蜡烛', aliases: ['香薰蜡烛', '蜂蜡蜡烛', '芦花蜂蜡香薰蜡烛'],
    unlockAny: [{ cert: '茶艺咖啡证' }, { equip: 'coffee_kit' }, { minExp: 15 }],
    ingredients: [{ label: '天然蜂蜡', anyOf: ['beeswax'], qty: 1 }, { label: '洋甘菊桂花或金桔', anyOf: ['chamomile', 'kumquat'], qty: 1 }],
    materialCost: 6, minutes: 40, energyCost: 6, suggestedPrice: 56, stallCategory: 'craft',
    effect: {
      moodDelta: { cozy: 5, gloom: -4 },
      buff: { buffId: 'wb_beeswax_candle', slot: 'aroma_drink', stackKey: 'aroma', durationHours: 36, summary: '居家自然衰减 -6%，心情恢复加速', modifiers: { decayRelief: 0.06 } },
      portable: false, displayableInCabinet: true,
    },
    selfUse: { funGain: 12, moodText: '点亮手作蜂蜡蜡烛，暖黄烛光里浮着淡淡花果甜香', moodHours: 6 },
    note: '自用舒心熏香或挂手作摊。',
  },
  {
    id: 'wb_tea_spiced_oat_latte', station: 'tea', stationLabel: '茶饮焙香台', domain: 'cooking',
    name: '肉桂焙香燕麦暖拿铁', aliases: ['燕麦暖拿铁', '肉桂拿铁'],
    unlockAny: [{ equip: 'coffee_kit', knowledgeDomain: 'cooking', minKnowledge: 15 }, { cert: '茶艺咖啡证' }, { equip: 'coffee_kit', minExp: 15 }],
    ingredients: [{ label: '鲜牛奶或金粒黄豆', anyOf: ['milk', 'soybean'], qty: 1 }],
    materialCost: 16, minutes: 30, energyCost: 6, suggestedPrice: 64, stallCategory: 'food',
    effect: {
      moodDelta: { gloom: -5, cozy: 4 },
      buff: { buffId: 'wb_tea_spiced_oat_latte', slot: 'aroma_drink', stackKey: 'drink', durationHours: 24, summary: '雨雪/寒天 gloom 抗性 +30%，防寒减耗', modifiers: { gloomResist: 0.30, coldNegativeResist: 0.25 } },
      portable: true, displayableInCabinet: false, energyBoost: 15,
    },
    selfUse: { funGain: 10, moodText: '捧着热腾腾的肉桂焙香暖拿铁，阴冷寒意一扫而空', moodHours: 5 },
    note: '便携雨冬暖饮。',
  },
  {
    id: 'wb_tea_osmanthus_cookie_tin', station: 'tea', stationLabel: '茶饮焙香台', domain: 'cooking',
    name: '炭焙桂花黄油曲奇铁盒', aliases: ['桂花曲奇', '曲奇铁盒'],
    unlockAny: [{ equip: 'oven', knowledgeDomain: 'cooking', minKnowledge: 30 }, { equip: 'oven', minExp: 30 }, { cert: '厨师证', equip: 'oven' }],
    ingredients: [{ label: '洋甘菊与桂花或百花蜜', anyOf: ['chamomile', 'honey'], qty: 1 }, { label: '冬麦或甜玉米', anyOf: ['wheat', 'corn'], qty: 1 }],
    materialCost: 28, minutes: 50, energyCost: 8, suggestedPrice: 108, stallCategory: 'food',
    effect: {
      moodDelta: { cozy: 5, pride: 3 },
      buff: { buffId: 'wb_tea_osmanthus_cookie_tin', slot: 'aroma_drink', stackKey: 'snack', durationHours: 48, summary: '附带饱腹+15；居家与在途心情衰减 -8%', modifiers: { decayRelief: 0.08 } },
      portable: true, displayableInCabinet: false, foodGain: 15,
    },
    selfUse: { foodGain: 15, funGain: 10, moodText: '打开铁盒咬一口酥松的桂花黄油曲奇，满屋甜香', moodHours: 6 },
    note: '便携干粮伴侣，兼顾饱腹与舒心。',
  },
  {
    id: 'wb_tea_grand_tasting_box', station: 'tea', stationLabel: '茶饮焙香台', domain: 'cooking',
    name: '节气手冲单品拼配礼盒', aliases: ['节气手冲礼盒', '单品拼配礼盒'],
    unlockAny: [{ cert: '厨师证', equip: 'coffee_kit', knowledgeDomain: 'cooking', minKnowledge: 50 }, { cert: '厨师证', equip: 'coffee_kit', minExp: 50 }, { cert: '茶艺咖啡证', minExp: 50 }],
    ingredients: [],
    materialCost: 56, minutes: 65, energyCost: 10, suggestedPrice: 205, stallCategory: 'food',
    effect: {
      moodDelta: { focus: 6, pride: 4 },
      buff: { buffId: 'wb_tea_grand_tasting_box', slot: 'aroma_drink', stackKey: 'drink', durationHours: 48, summary: '全领域学识进度 +10%，品质出率 +3%', modifiers: { knowledgeEfficiency: 0.10, craftQualityBonus: 0.03 } },
      portable: false, displayableInCabinet: true,
    },
    selfUse: { funGain: 12, moodText: '按节气细品手冲拼配茶咖，思路清明透亮', moodHours: 6 },
    note: '大师级茶饮礼盒，精良/传世可入客厅荣誉展示柜。',
  },

  /* ============ 工坊二：织造手作台 weave (8 项) ============ */
  {
    id: 'wb_wool_coaster', station: 'weave', stationLabel: '织造手作台', domain: 'craft',
    name: '软羊毛针织杯垫', aliases: ['羊毛杯垫', '针织杯垫'],
    unlockAny: [{ equip: 'sewing' }, { minExp: 10 }],
    ingredients: [{ label: '软绵羊毛', anyOf: ['wool'], qty: 1 }],
    materialCost: 3, minutes: 35, energyCost: 6, suggestedPrice: 38, stallCategory: 'craft',
    effect: {
      moodDelta: { cozy: 3, pride: 2 },
      buff: { buffId: 'wb_wool_coaster', slot: 'wear_carry', durationHours: 24, summary: '日常居家基础衰减 -4%', modifiers: { decayRelief: 0.04 } },
      portable: true, displayableInCabinet: false,
    },
    note: '轻门槛稳定羊毛手作。',
  },
  {
    id: 'wb_rabbit_scarf', station: 'weave', stationLabel: '织造手作台', domain: 'craft',
    name: '安哥拉兔绒软围巾', aliases: ['兔绒围巾', '软围巾', 'wb_weave_wool_shawl', '手织燕麦色羊绒披肩'],
    unlockAny: [{ equip: 'sewing' }, { minExp: 10 }],
    ingredients: [{ label: '细软兔绒或软绵羊毛', anyOf: ['rabbit_fur', 'wool'], qty: 2 }],
    materialCost: 6, minutes: 55, energyCost: 9, suggestedPrice: 76, stallCategory: 'craft',
    effect: {
      moodDelta: { cozy: 5, gloom: -4 },
      buff: { buffId: 'wb_rabbit_scarf', slot: 'wear_carry', durationHours: 72, summary: '寒冬/夜班车厢负面触发率 -35%，衰减 -5%', modifiers: { coldNegativeResist: 0.35, gloomResist: 0.25, decayRelief: 0.05 } },
      portable: true, displayableInCabinet: false,
    },
    note: '高毛利暖冬织造爆品，便携防寒。',
  },
  {
    id: 'wb_goose_pillow', station: 'weave', stationLabel: '织造手作台', domain: 'craft',
    name: '鹅绒绵软小抱枕', aliases: ['鹅绒抱枕', '小抱枕', 'wb_weave_herbal_sachet', '艾草芦花安神香囊'],
    unlockAny: [{ equip: 'sewing' }, { minExp: 10 }],
    ingredients: [{ label: '蓬松落羽绒或薄荷草本', anyOf: ['goose_down', 'mint', 'chamomile'], qty: 2 }],
    materialCost: 8, minutes: 50, energyCost: 8, suggestedPrice: 72, stallCategory: 'craft',
    effect: {
      moodDelta: { cozy: 4, fatigue: -4 },
      buff: { buffId: 'wb_goose_pillow', slot: 'aroma_drink', stackKey: 'bedding', durationHours: 48, summary: '夜间睡眠消耗 -8%，醒来惬意+2', modifiers: { nightDecayRelief: 0.08, wakeCozyBonus: 2 } },
      portable: true, displayableInCabinet: false,
    },
    selfUse: { funGain: 10, moodText: '抱着亲手缝的蓬松鹅绒抱枕歇了会儿，格外解乏', moodHours: 5 },
    note: '消化落羽绒，可旅途客栈床头自用或摆摊。',
  },
  {
    id: 'wb_pearl_bookmark', station: 'weave', stationLabel: '织造手作台', domain: 'craft',
    name: '蚕丝淡珠手工书签', aliases: ['珍珠书签', '蚕丝书签'],
    unlockAny: [{ equip: 'sewing' }, { minExp: 10 }],
    ingredients: [{ label: '淡水小珍珠', anyOf: ['pearl'], qty: 1 }, { label: '羽化空蚕茧', anyOf: ['silk_cocoon'], qty: 1 }],
    materialCost: 5, minutes: 35, energyCost: 6, suggestedPrice: 68, stallCategory: 'craft',
    effect: {
      moodDelta: { focus: 4, pride: 3 },
      buff: { buffId: 'wb_pearl_bookmark', slot: 'media_read', durationHours: 48, summary: '阅读与手作学识进度 +6%', modifiers: { knowledgeEfficiency: 0.06 } },
      portable: true, displayableInCabinet: true,
    },
    note: '珍珠与蚕茧的核心高溢价消化口。',
  },
  {
    id: 'wb_lz_painted_gourd', station: 'weave', stationLabel: '织造手作台', domain: 'craft',
    name: '彩绘刻花小葫芦', aliases: ['刻葫芦', '彩绘葫芦'],
    unlockAny: [{ equip: 'sewing' }, { minExp: 10 }],
    ingredients: [{ label: '素面小葫芦坯', anyOf: ['lz_gourd_blank'], qty: 1 }],
    materialCost: 6, minutes: 45, energyCost: 7, suggestedPrice: 64, stallCategory: 'craft',
    effect: {
      moodDelta: { pride: 4, cozy: 3 },
      buff: { buffId: 'wb_lz_painted_gourd', slot: 'wear_carry', durationHours: 36, summary: '非遗创作专注 +6%，品质出率 +4%', modifiers: { know_craft: 0.06, craftQualityBonus: 0.04 } },
      portable: false, displayableInCabinet: true,
    },
    selfUse: { knowGain: 1, funGain: 10 },
    note: '兰州非遗特产深加工摆件。',
  },
  {
    id: 'wb_bj_painted_tuer', station: 'weave', stationLabel: '织造手作台', domain: 'craft',
    name: '手绘金线兔儿爷摆件', aliases: ['彩绘兔儿爷', '兔儿爷摆件'],
    unlockAny: [{ equip: 'sewing' }, { minExp: 10 }],
    ingredients: [{ label: '素坯兔儿爷彩绘套', anyOf: ['bj_tuer_blank'], qty: 1 }],
    materialCost: 6, minutes: 50, energyCost: 8, suggestedPrice: 74, stallCategory: 'craft',
    effect: {
      moodDelta: { pride: 5, cozy: 3 },
      buff: { buffId: 'wb_bj_painted_tuer', slot: 'wear_carry', durationHours: 36, summary: '手作学识进度 +6%，手艺优质率 +4%', modifiers: { know_craft: 0.06, craftQualityBonus: 0.04 } },
      portable: false, displayableInCabinet: true,
    },
    selfUse: { knowGain: 1, funGain: 12 },
    note: '北京非遗特产深加工摆件。',
  },
  {
    id: 'wb_weave_linen_apron', station: 'weave', stationLabel: '织造手作台', domain: 'craft',
    name: '多口袋粗布手艺围裙', aliases: ['粗布围裙', '手艺围裙'],
    unlockAny: [{ equip: 'sewing', minExp: 18 }, { equip: 'sewing', knowledgeDomain: 'craft', minKnowledge: 18 }],
    ingredients: [{ label: '软绵羊毛或羽化空蚕茧', anyOf: ['wool', 'silk_cocoon'], qty: 1 }],
    materialCost: 22, minutes: 55, energyCost: 8, suggestedPrice: 84, stallCategory: 'craft',
    effect: {
      moodDelta: { focus: 4, pride: 3 },
      buff: { buffId: 'wb_weave_linen_apron', slot: 'wear_carry', durationHours: 48, summary: '下厨与七大工作台制作负荷 -10%', modifiers: { loadRelief: 0.10 } },
      portable: false, displayableInCabinet: false,
    },
    note: '居家干活减负主力穿戴。',
  },
  {
    id: 'wb_weave_reed_tapestry', station: 'weave', stationLabel: '织造手作台', domain: 'craft',
    name: '非遗草木染黄河纹挂毯', aliases: ['草木染挂毯', '芦花挂毯', '非遗草木染芦花挂毯'],
    unlockAny: [{ equip: 'sewing', minExp: 55 }, { equip: 'sewing', knowledgeDomain: 'craft', minKnowledge: 55 }],
    ingredients: [{ label: '素坯非遗料或羊毛兔绒', anyOf: ['lz_gourd_blank', 'bj_tuer_blank', 'wool', 'rabbit_fur'], qty: 1 }],
    materialCost: 64, minutes: 80, energyCost: 12, suggestedPrice: 228, stallCategory: 'craft',
    effect: {
      moodDelta: { pride: 7, cozy: 3 },
      buff: { buffId: 'wb_weave_reed_tapestry', slot: 'wear_carry', durationHours: 72, summary: '手作/工艺赛基础印象分 +5%，品质出率 +5%', modifiers: { competitionBonus: 0.05, craftQualityBonus: 0.05 } },
      portable: false, displayableInCabinet: true,
    },
    note: '大师级织造挂毯，可入客厅荣誉展示柜。',
  },

  /* ============ 工坊三：暗房影像台 photo (8 项) ============ */
  {
    id: 'wb_cyanotype_art', station: 'photo', stationLabel: '暗房影像台', domain: 'photo',
    name: '水乡植物手工蓝晒画', aliases: ['蓝晒画', '植物蓝晒', 'wb_photo_cyanotype_card', '日光蓝晒植物标本明信片'],
    unlockAny: [{ equip: 'camera' }, { cert: '摄影证' }, { minExp: 5 }],
    ingredients: [{ label: '薄荷、桂花或菱角', anyOf: ['mint', 'chamomile', 'water_caltrop'], qty: 1 }],
    materialCost: 10, minutes: 45, energyCost: 7, suggestedPrice: 58, stallCategory: 'photo',
    effect: {
      moodDelta: { cozy: 4, gloom: -4 },
      buff: { buffId: 'wb_cyanotype_art', slot: 'media_read', durationHours: 24, summary: '刷新 craft 与 art 学识活跃计时，创作灵感 +5%', modifiers: { know_craft: 0.04, know_art: 0.04, inspirationBonus: 0.05 } },
      portable: true, displayableInCabinet: true,
    },
    note: '农植与影像跨界的高颜值作品，兼具双领域保鲜。',
  },
  {
    id: 'wb_film_postcards', station: 'photo', stationLabel: '暗房影像台', domain: 'photo',
    name: '黄河四季胶片明信片套', aliases: ['胶片明信片', '四季明信片', '芦花四季胶片明信片套'],
    unlockAny: [{ equip: 'camera' }, { cert: '摄影证' }, { minExp: 10 }],
    ingredients: [],
    materialCost: 12, minutes: 40, energyCost: 7, suggestedPrice: 48, stallCategory: 'photo',
    effect: {
      moodDelta: { cozy: 3, focus: 3 },
      buff: { buffId: 'wb_film_postcards', slot: 'media_read', durationHours: 24, summary: '外出散步/旅途打卡 cozy 增量 +2', modifiers: { walkCozyBonus: 2 } },
      portable: true, displayableInCabinet: false,
    },
    note: '无需农产，纯相纸冲扫手作。',
  },
  {
    id: 'wb_polaroid_frame', station: 'photo', stationLabel: '暗房影像台', domain: 'photo',
    name: '拍立得木框风光摆件', aliases: ['木框摆件', '风光相框'],
    unlockAny: [{ equip: 'camera' }, { cert: '摄影证' }, { minExp: 10 }],
    ingredients: [],
    materialCost: 16, minutes: 50, energyCost: 8, suggestedPrice: 66, stallCategory: 'photo',
    effect: {
      moodDelta: { pride: 4, cozy: 3 },
      buff: { buffId: 'wb_polaroid_frame', slot: 'media_read', durationHours: 36, summary: '学识效率 +5%，日常衰减 -4%', modifiers: { knowledgeEfficiency: 0.05, decayRelief: 0.04 } },
      portable: false, displayableInCabinet: true,
    },
    selfUse: { knowGain: 1 },
    note: '高品质摆摊溢价高，制作顺带涨见识。',
  },
  {
    id: 'wb_photo_polaroid_journal', station: 'photo', stationLabel: '暗房影像台', domain: 'photo',
    name: '拍立得四季折页影集', aliases: ['四季折页影集', '拍立得影集'],
    unlockAny: [{ equip: 'camera', minExp: 18 }, { cert: '摄影证' }],
    ingredients: [],
    materialCost: 24, minutes: 50, energyCost: 7, suggestedPrice: 88, stallCategory: 'photo',
    effect: {
      moodDelta: { cozy: 5, fatigue: -3 },
      buff: { buffId: 'wb_photo_polaroid_journal', slot: 'media_read', durationHours: 48, summary: '旅途长途奔波(>=4h)疲劳触发 -20%', modifiers: { travelFatigueRelief: 0.20, decayRelief: 0.04 } },
      portable: true, displayableInCabinet: false,
    },
    note: '便携旅途翻阅解乏影集。',
  },
  {
    id: 'wb_photo_silver_gelatin', station: 'photo', stationLabel: '暗房影像台', domain: 'photo',
    name: '手工银盐黑白街景印相', aliases: ['银盐印相', '黑白街景'],
    unlockAny: [{ equip: 'camera', minExp: 35 }, { equip: 'camera', knowledgeDomain: 'craft', minKnowledge: 35 }],
    ingredients: [],
    materialCost: 40, minutes: 65, energyCost: 9, suggestedPrice: 146, stallCategory: 'photo',
    effect: {
      moodDelta: { focus: 5, pride: 5 },
      buff: { buffId: 'wb_photo_silver_gelatin', slot: 'media_read', durationHours: 48, summary: '暗房与艺术创作高品质出率 +8%', modifiers: { craftQualityBonus: 0.08 } },
      portable: false, displayableInCabinet: true,
    },
    note: '专精暗房手作印相，可入荣誉展示柜。',
  },
  {
    id: 'wb_photo_city_photobook', station: 'photo', stationLabel: '暗房影像台', domain: 'photo',
    name: '精装双城风物摄影画册', aliases: ['双城摄影画册', '风物摄影集'],
    unlockAny: [{ equip: 'camera', minExp: 55 }, { equip: 'camera', knowledgeDomain: 'art', minKnowledge: 55 }],
    ingredients: [],
    materialCost: 62, minutes: 80, energyCost: 11, suggestedPrice: 224, stallCategory: 'photo',
    effect: {
      moodDelta: { pride: 6, focus: 4 },
      buff: { buffId: 'wb_photo_city_photobook', slot: 'media_read', durationHours: 72, summary: '日常郁闷恢复加速 +20%，通识学识 +8%', modifiers: { gloomResist: 0.20, know_general: 0.08 } },
      portable: false, displayableInCabinet: true,
    },
    selfUse: { knowGain: 1 },
    note: '大师级双城画册，可入荣誉展示柜。',
  },
  {
    id: 'wb_photo_contact_sheet', station: 'photo', stationLabel: '暗房影像台', domain: 'photo',
    name: '暗房底片小样索引夹', aliases: ['底片索引夹', '暗房小样'],
    unlockAny: [{ equip: 'camera' }, { minExp: 12 }],
    ingredients: [],
    materialCost: 14, minutes: 35, energyCost: 6, suggestedPrice: 54, stallCategory: 'photo',
    effect: {
      moodDelta: { focus: 4, cozy: 2 },
      buff: { buffId: 'wb_photo_contact_sheet', slot: 'media_read', durationHours: 36, summary: '伏案整理与选片负荷 -8%', modifiers: { loadRelief: 0.08, streakFocusRelief: 0.08 } },
      portable: true, displayableInCabinet: false,
    },
    note: '便携选片底样夹，适合写图文随笔前理思路。',
  },
  {
    id: 'wb_photo_lantern_slide', station: 'photo', stationLabel: '暗房影像台', domain: 'photo',
    name: '手作河畔窗景幻灯片盒', aliases: ['幻灯片盒', '窗景幻灯', '手作芦花窗景幻灯片盒'],
    unlockAny: [{ equip: 'camera', minExp: 25 }, { cert: '摄影证' }],
    ingredients: [{ label: '天然蜂蜡或莲藕花材', anyOf: ['beeswax', 'chamomile', 'lotus'], qty: 1 }],
    materialCost: 26, minutes: 55, energyCost: 8, suggestedPrice: 96, stallCategory: 'photo',
    effect: {
      moodDelta: { cozy: 5, pride: 3 },
      buff: { buffId: 'wb_photo_lantern_slide', slot: 'media_read', durationHours: 48, summary: '夜间休闲衰减 -7%，激发创作灵感 +8%', modifiers: { nightDecayRelief: 0.07, inspirationBonus: 0.08 } },
      portable: false, displayableInCabinet: true,
    },
    note: '暖光灯下可欣赏的胶片正片盒。',
  },

  /* ============ 工坊四：书案装帧台 book (8 项) ============ */
  {
    id: 'wb_silk_journal', station: 'book', stationLabel: '书案装帧台', domain: 'writing',
    name: '蚕丝线装精裱手账本', aliases: ['线装手账', '蚕丝手账本'],
    unlockAny: [{ equip: 'computer' }, { minExp: 10 }],
    ingredients: [{ label: '羽化空蚕茧', anyOf: ['silk_cocoon'], qty: 1 }],
    materialCost: 10, minutes: 45, energyCost: 7, suggestedPrice: 58, stallCategory: 'writing',
    effect: {
      moodDelta: { focus: 4, pride: 3 },
      buff: { buffId: 'wb_silk_journal', slot: 'media_read', durationHours: 36, summary: '写字与阅读通识学识 +6%', modifiers: { know_general: 0.06 } },
      portable: true, displayableInCabinet: true,
    },
    note: '消化空蚕茧的常青文创。',
  },
  {
    id: 'wb_wax_book_sample', station: 'book', stationLabel: '书案装帧台', domain: 'writing',
    name: '蜂蜡护封旧书修补样册', aliases: ['旧书样册', '蜂蜡护封册'],
    unlockAny: [{ equip: 'computer' }, { minExp: 10 }],
    ingredients: [{ label: '天然蜂蜡', anyOf: ['beeswax'], qty: 1 }],
    materialCost: 8, minutes: 45, energyCost: 7, suggestedPrice: 54, stallCategory: 'writing',
    effect: {
      moodDelta: { focus: 5, cozy: 3 },
      buff: { buffId: 'wb_wax_book_sample', slot: 'media_read', durationHours: 36, summary: '阅读学识进度 +6%，伏案负荷 -6%', modifiers: { knowledgeEfficiency: 0.06, loadRelief: 0.06 } },
      portable: false, displayableInCabinet: true,
    },
    selfUse: { knowGain: 1.5 },
    note: '修书静心活，顺带涨见识。',
  },
  {
    id: 'wb_solar_zine', station: 'book', stationLabel: '书案装帧台', domain: 'writing',
    name: '金城节气风物手抄小志', aliases: ['手抄小志', '节气小志', '芦花节气风物手抄小志'],
    unlockAny: [{ equip: 'computer' }, { minExp: 10 }],
    ingredients: [],
    materialCost: 10, minutes: 50, energyCost: 8, suggestedPrice: 52, stallCategory: 'writing',
    effect: {
      moodDelta: { cozy: 4, pride: 3 },
      buff: { buffId: 'wb_solar_zine', slot: 'media_read', durationHours: 24, summary: '记手账/写日记 cozy +1，灵感触发 +6%', modifiers: { writingCozyBonus: 1, inspirationBonus: 0.06 } },
      portable: true, displayableInCabinet: false,
    },
    note: '随时随地可做，适合旅途前后整理随笔。',
  },
  {
    id: 'wb_desk_wax_seal_letter', station: 'book', stationLabel: '书案装帧台', domain: 'writing',
    name: '火漆印风物书签与信笺组', aliases: ['火漆信笺', '风物信笺组'],
    unlockAny: [{ knowledgeDomain: 'general', minKnowledge: 5 }, { minExp: 5 }, { equip: 'computer' }],
    ingredients: [],
    materialCost: 8, minutes: 25, energyCost: 5, suggestedPrice: 38, stallCategory: 'writing',
    effect: {
      moodDelta: { cozy: 4, gloom: -3 },
      buff: { buffId: 'wb_desk_wax_seal_letter', slot: 'wear_carry', durationHours: 24, summary: '书案/写日记触发 cozy 额外 +2', modifiers: { writingCozyBonus: 2 } },
      portable: true, displayableInCabinet: false,
    },
    note: '零装备轻手作，便携好用。',
  },
  {
    id: 'wb_desk_travel_notebook', station: 'book', stationLabel: '书案装帧台', domain: 'writing',
    name: '线装牛皮纸巡游手账本', aliases: ['巡游手账本', '牛皮手账本'],
    unlockAny: [{ knowledgeDomain: 'general', minKnowledge: 18 }, { minExp: 18 }],
    ingredients: [],
    materialCost: 20, minutes: 45, energyCost: 7, suggestedPrice: 78, stallCategory: 'writing',
    effect: {
      moodDelta: { focus: 4, cozy: 3 },
      buff: { buffId: 'wb_desk_travel_notebook', slot: 'wear_carry', durationHours: 72, summary: '旅途灵感触发 +12%，刷新通识活跃计时', modifiers: { inspirationBonus: 0.12, know_general: 0.05 } },
      portable: true, displayableInCabinet: false,
    },
    note: '巡游出行便携标配手账。',
  },
  {
    id: 'wb_desk_essay_chapbook', station: 'book', stationLabel: '书案装帧台', domain: 'writing',
    name: '手工锁线河岸散文小志', aliases: ['芦花散文小志', '锁线小志', '手工锁线芦花散文小志'],
    unlockAny: [{ equip: 'computer', minExp: 35 }, { equip: 'computer', knowledgeDomain: 'general', minKnowledge: 35 }],
    ingredients: [],
    materialCost: 34, minutes: 60, energyCost: 9, suggestedPrice: 128, stallCategory: 'writing',
    effect: {
      moodDelta: { focus: 6, pride: 4 },
      buff: { buffId: 'wb_desk_essay_chapbook', slot: 'media_read', durationHours: 48, summary: '报班与自学全领域学识进度 +8%', modifiers: { knowledgeEfficiency: 0.08 } },
      portable: false, displayableInCabinet: true,
    },
    note: '专精纸质出版物，精良/传世可入荣誉展示柜。',
  },
  {
    id: 'wb_desk_gilded_anthology', station: 'book', stationLabel: '书案装帧台', domain: 'writing',
    name: '烫金布面精装金城年鉴', aliases: ['芦花塘年鉴', '精装年鉴', '烫金布面精装芦花塘年鉴'],
    unlockAny: [{ equip: 'computer', minExp: 55 }, { equip: 'computer', knowledgeDomain: 'general', minKnowledge: 55 }],
    ingredients: [{ label: '羽化空蚕茧或非遗素坯', anyOf: ['silk_cocoon', 'lz_gourd_blank', 'bj_tuer_blank'], qty: 1 }],
    materialCost: 58, minutes: 80, energyCost: 11, suggestedPrice: 215, stallCategory: 'writing',
    effect: {
      moodDelta: { pride: 7, focus: 3 },
      buff: { buffId: 'wb_desk_gilded_anthology', slot: 'media_read', durationHours: 72, summary: '六大学识荒废宽限期延长 +24h，学识 +5%', modifiers: { graceBonusHours: 24, knowledgeEfficiency: 0.05 } },
      portable: false, displayableInCabinet: true,
    },
    note: '大师级典藏年鉴，可入荣誉展示柜延缓生疏。',
  },
  {
    id: 'wb_desk_herbarium_folio', station: 'book', stationLabel: '书案装帧台', domain: 'writing',
    name: '干花腊叶压花图谱册', aliases: ['压花图谱', '干花图谱册'],
    unlockAny: [{ knowledgeDomain: 'general', minKnowledge: 12 }, { minExp: 12 }],
    ingredients: [{ label: '薄荷或洋甘菊桂花', anyOf: ['mint', 'chamomile', 'lotus'], qty: 1 }],
    materialCost: 12, minutes: 40, energyCost: 6, suggestedPrice: 48, stallCategory: 'writing',
    effect: {
      moodDelta: { cozy: 4, focus: 2 },
      buff: { buffId: 'wb_desk_herbarium_folio', slot: 'media_read', durationHours: 36, summary: '农艺与通识学识进度 +6%', modifiers: { know_agri: 0.06, know_general: 0.04 } },
      portable: true, displayableInCabinet: false,
    },
    note: '把阳台园艺叶片做成标本小书。',
  },

  /* ============ 工坊五：农牧自制台 agro (8 项，严守零水产植物字面红线) ============ */
  {
    id: 'wb_organic_fertilizer', station: 'agro', stationLabel: '农牧自制台', domain: 'labor',
    name: '豆渣果皮有机花肥', aliases: ['有机花肥', '自制花肥'],
    unlockAny: [],
    ingredients: [{ label: '黄豆或任意瓜果', anyOf: ['soybean', 'melon', 'watermelon', 'pear', 'peach', 'persimmon'], qty: 1 }],
    materialCost: 2, minutes: 25, energyCost: 5, suggestedPrice: 22, stallCategory: 'produce',
    effect: {
      moodDelta: { pride: 2, cozy: 2 },
      buff: { buffId: 'wb_organic_fertilizer', slot: 'care_agri', durationHours: 24, summary: '田园照料手感顺畅，农牧负荷 -6%', modifiers: { loadRelief: 0.06 } },
      portable: false, displayableInCabinet: false,
    },
    selfUse: { farmBoost: 'fertilizer' },
    note: '零门槛自制，给菜地施用缩短 15% 熟期或外售。',
  },
  {
    id: 'wb_fish_bait', station: 'agro', stationLabel: '农牧自制台', domain: 'labor',
    name: '玉米豆香复合鱼饵', aliases: ['复合鱼饵', '自制鱼饵'],
    unlockAny: [],
    ingredients: [{ label: '水果甜玉米', anyOf: ['corn'], qty: 1 }, { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 }],
    materialCost: 1, minutes: 25, energyCost: 5, suggestedPrice: 24, stallCategory: 'produce',
    effect: {
      moodDelta: { cozy: 2, pride: 2 },
      buff: { buffId: 'wb_fish_bait', slot: 'care_agri', durationHours: 24, summary: '农牧喂食省料趁手，农牧学识 +5%', modifiers: { know_agri: 0.05 } },
      portable: false, displayableInCabinet: false,
    },
    selfUse: { farmBoost: 'fish_bait' },
    note: '零门槛自制，可抵扣养殖喂食现金支出。',
  },
  {
    id: 'wb_cured_delicacy', station: 'agro', stationLabel: '农牧自制台', domain: 'labor',
    name: '风干青鱼干与慢晒柿饼', aliases: ['青鱼干', '甜柿饼', '慢晒柿饼'],
    unlockAny: [],
    ingredients: [{ label: '肥青鱼或红灯甜柿子', anyOf: ['black_carp', 'persimmon'], qty: 1 }],
    materialCost: 4, minutes: 40, energyCost: 6, suggestedPrice: 60, stallCategory: 'food',
    effect: {
      moodDelta: { cozy: 4, pride: 3 },
      buff: { buffId: 'wb_cured_delicacy', slot: 'aroma_drink', stackKey: 'snack', durationHours: 36, summary: '日常消耗减缓 -5%，附带饱腹+12', modifiers: { decayRelief: 0.05 } },
      portable: true, displayableInCabinet: false, foodGain: 12,
    },
    selfUse: { foodGain: 12, moodText: '嚼着慢晒甜糯柿饼与风干鱼干，烟火气十足', moodHours: 4 },
    note: '零门槛深加工，把长周期产物转为高溢价干货。',
  },
  {
    id: 'wb_fert_compost', station: 'agro', stationLabel: '农牧自制台', domain: 'labor',
    name: '农家有机堆肥', aliases: ['堆肥', '有机堆肥', '芦塘有机堆肥', 'wb_agri_home_compost', '自制芦塘有机堆肥包'],
    unlockAny: [{ equip: 'garden_kit' }, { minExp: 0 }],
    ingredients: [{ label: '黄豆或青菜/红薯', anyOf: ['soybean', 'bokchoy', 'sweet_potato', 'cabbage'], qty: 1 }],
    materialCost: 2, minutes: 20, energyCost: 4, suggestedPrice: 12, stallCategory: 'produce',
    effect: {
      moodDelta: { pride: 2, cozy: 2 },
      buff: { buffId: 'wb_fert_compost', slot: 'care_agri', durationHours: 24, summary: '产出 fert_compost 堆肥包：农田单季熟期 -15%', modifiers: { know_agri: 0.04 } },
      portable: false, displayableInCabinet: false,
    },
    selfUse: { farmBoost: 'fert_compost' },
    note: '农牧工作台低成本自制基础堆肥（入库 fert_compost，单季缩短生长耗时 15%）。',
  },
  {
    id: 'wb_feed_grain_mix', station: 'agro', stationLabel: '农牧自制台', domain: 'labor',
    name: '五谷精拌料', aliases: ['五谷拌料', '精拌料', 'wb_agri_grain_feed', '自制五谷精拌饲料包'],
    unlockAny: [{ equip: 'garden_kit' }, { minExp: 0 }],
    ingredients: [{ label: '水果甜玉米或黄豆', anyOf: ['corn', 'soybean', 'rice'], qty: 1 }],
    materialCost: 3, minutes: 20, energyCost: 4, suggestedPrice: 15, stallCategory: 'produce',
    effect: {
      moodDelta: { cozy: 3, pride: 2 },
      buff: { buffId: 'wb_feed_grain_mix', slot: 'care_agri', durationHours: 24, summary: '产出 feed_grain_mix：禽舍/畜棚 48h 提速 +15%', modifiers: { know_agri: 0.05 } },
      portable: false, displayableInCabinet: false,
    },
    selfUse: { farmBoost: 'feed_grain_mix' },
    note: '农牧工作台低成本自制五谷精拌料（入库 feed_grain_mix，禽舍/畜棚 48h 提速 15%）。',
  },
  {
    id: 'wb_agri_dried_fruit_jar', station: 'agro', stationLabel: '农牧自制台', domain: 'labor',
    name: '阳光慢烘果干蜜饯罐', aliases: ['果干蜜饯罐', '慢烘果干'],
    unlockAny: [{ equip: 'oven', knowledgeDomain: 'agri', minKnowledge: 20 }, { equip: 'oven', minExp: 20 }, { equip: 'garden_kit', minExp: 20 }],
    ingredients: [{ label: '桃李瓜果任选', anyOf: ['peach', 'pear', 'strawberry', 'blueberry', 'melon', 'watermelon', 'fig', 'grape', 'loquat', 'yangmei', 'kumquat', 'persimmon'], qty: 2 }],
    materialCost: 16, minutes: 55, energyCost: 7, suggestedPrice: 68, stallCategory: 'food',
    effect: {
      moodDelta: { fatigue: -5, cozy: 4 },
      buff: { buffId: 'wb_agri_dried_fruit_jar', slot: 'aroma_drink', stackKey: 'snack', durationHours: 48, summary: '附带饱腹+12；农牧与体力类负荷 -10%', modifiers: { loadRelief: 0.10, streakPhysicalRelief: 0.10 } },
      portable: true, displayableInCabinet: false, foodGain: 12,
    },
    selfUse: { foodGain: 12, funGain: 10, moodText: '吃几片阳光慢烘的无添加甜果干，劳作疲惫舒缓不少', moodHours: 5 },
    note: '消化果园丰产，便携抗疲劳干果罐。',
  },
  {
    id: 'wb_agri_pearl_herb_balm', station: 'agro', stationLabel: '农牧自制台', domain: 'labor',
    name: '淡水珍珠草本护手润膏', aliases: ['珍珠护手膏', '草本润膏'],
    unlockAny: [{ equip: 'garden_kit', knowledgeDomain: 'agri', minKnowledge: 35 }, { equip: 'garden_kit', minExp: 35 }],
    ingredients: [{ label: '淡水小珍珠', anyOf: ['pearl'], qty: 1 }, { label: '清凉薄荷或洋甘菊', anyOf: ['mint', 'chamomile'], qty: 1 }],
    materialCost: 32, minutes: 55, energyCost: 8, suggestedPrice: 124, stallCategory: 'craft',
    effect: {
      moodDelta: { fatigue: -6, cozy: 4 },
      buff: { buffId: 'wb_agri_pearl_herb_balm', slot: 'care_agri', durationHours: 48, summary: '手腕/指尖/伏案类连班负荷 -12%', modifiers: { loadRelief: 0.08, streakWristRelief: 0.12 } },
      portable: true, displayableInCabinet: false,
    },
    selfUse: { funGain: 10, moodText: '抹一点珍珠草本护手润膏，练琴作画后酸胀的手腕放松了许多', moodHours: 6 },
    note: '打通池塘产珠副产与艺术/手作护手跨界闭环。',
  },
  {
    id: 'wb_agri_seed_satchel', station: 'agro', stationLabel: '农牧自制台', domain: 'labor',
    name: '精筛防潮田园种籽收纳盒', aliases: ['种籽收纳盒', '精筛籽盒'],
    unlockAny: [{ equip: 'garden_kit' }, { minExp: 10 }],
    ingredients: [{ label: '稻谷穗或冬麦', anyOf: ['rice', 'wheat', 'soybean'], qty: 1 }],
    materialCost: 8, minutes: 30, energyCost: 5, suggestedPrice: 36, stallCategory: 'produce',
    effect: {
      moodDelta: { focus: 3, pride: 3 },
      buff: { buffId: 'wb_agri_seed_satchel', slot: 'care_agri', durationHours: 48, summary: '农牧学识效率 +8%，打理农牧减耗 -5%', modifiers: { know_agri: 0.08, loadRelief: 0.05 } },
      portable: false, displayableInCabinet: false,
    },
    note: '分格晾晒种籽的工具收纳盒。',
  },

  /* ============ 工坊六：声乐录编台 music_studio (8 项) ============ */
  {
    id: 'wb_music_lullaby_tape', station: 'music_studio', stationLabel: '声乐录编台', domain: 'arts',
    name: '黄河晚风民谣小样磁带', aliases: ['晚风民谣磁带', '民谣小样磁带', '芦花晚风民谣小样磁带'],
    unlockAny: [{ equip: 'vocal_rig' }, { equip: 'piano_stage' }, { equip: 'guitar_amp' }, { equip: 'percussion_strings' }],
    ingredients: [],
    materialCost: 12, minutes: 35, energyCost: 6, suggestedPrice: 58, stallCategory: 'music_media',
    effect: {
      moodDelta: { cozy: 4, fatigue: -3 },
      buff: { buffId: 'wb_music_lullaby_tape', slot: 'media_read', durationHours: 24, summary: '夜间入睡基础消耗 -6%', modifiers: { nightDecayRelief: 0.06 } },
      portable: true, displayableInCabinet: false,
    },
    note: '便携小样磁带，睡前听一会安神降夜耗。',
  },
  {
    id: 'wb_music_rain_piano_box', station: 'music_studio', stationLabel: '声乐录编台', domain: 'arts',
    name: '听雨轻钢琴八音盒小样', aliases: ['听雨八音盒', '轻钢琴小样'],
    unlockAny: [{ equip: 'piano_stage', minExp: 5 }, { equip: 'vocal_rig', minExp: 5 }, { equip: 'piano_stage', knowledgeDomain: 'music', minKnowledge: 5 }, { equip: 'vocal_rig', knowledgeDomain: 'music', minKnowledge: 5 }],
    ingredients: [],
    materialCost: 14, minutes: 40, energyCost: 6, suggestedPrice: 62, stallCategory: 'music_media',
    effect: {
      moodDelta: { gloom: -5, cozy: 3 },
      buff: { buffId: 'wb_music_rain_piano_box', slot: 'media_read', durationHours: 24, summary: '阴雨/梅雨天 gloom 触发率 -25%', modifiers: { gloomResist: 0.25 } },
      portable: true, displayableInCabinet: false,
    },
    note: '便携雨天安抚神器。',
  },
  {
    id: 'wb_music_score_booklet', station: 'music_studio', stationLabel: '声乐录编台', domain: 'arts',
    name: '手抄装帧器乐独奏谱集', aliases: ['器乐独奏谱集', '手抄独奏谱'],
    unlockAny: [{ equip: 'piano_stage', minExp: 15 }, { equip: 'guitar_amp', minExp: 15 }, { equip: 'percussion_strings', minExp: 15 }, { equip: 'piano_stage', knowledgeDomain: 'music', minKnowledge: 15 }, { equip: 'guitar_amp', knowledgeDomain: 'music', minKnowledge: 15 }, { equip: 'percussion_strings', knowledgeDomain: 'music', minKnowledge: 15 }],
    ingredients: [],
    materialCost: 22, minutes: 50, energyCost: 8, suggestedPrice: 82, stallCategory: 'music_media',
    effect: {
      moodDelta: { focus: 5, pride: 2 },
      buff: { buffId: 'wb_music_score_booklet', slot: 'media_read', durationHours: 48, summary: 'music 领域学识进度 +8%', modifiers: { know_music: 0.08 } },
      portable: false, displayableInCabinet: true,
    },
    note: '装帧工整的器乐独奏谱集，可入荣誉展示柜。',
  },
  {
    id: 'wb_music_folk_chord_book', station: 'music_studio', stationLabel: '声乐录编台', domain: 'arts',
    name: '河岸民谣弹唱手账谱', aliases: ['民谣弹唱谱', '芦塘弹唱手账', '芦塘民谣弹唱手账谱'],
    unlockAny: [{ equip: 'guitar_amp', minExp: 15 }, { equip: 'vocal_rig', minExp: 15 }, { equip: 'guitar_amp', knowledgeDomain: 'music', minKnowledge: 15 }, { equip: 'vocal_rig', knowledgeDomain: 'music', minKnowledge: 15 }],
    ingredients: [],
    materialCost: 20, minutes: 45, energyCost: 7, suggestedPrice: 78, stallCategory: 'music_media',
    effect: {
      moodDelta: { cozy: 4, pride: 3 },
      buff: { buffId: 'wb_music_folk_chord_book', slot: 'wear_carry', durationHours: 48, summary: '鱼市街摆摊成交速率小幅上浮 +8%', modifiers: { stallSpeedBonus: 0.08 } },
      portable: true, displayableInCabinet: false,
    },
    note: '便携弹唱和弦谱，摆摊或旅途青旅弹唱都合用。',
  },
  {
    id: 'wb_music_acoustic_ep', station: 'music_studio', stationLabel: '声乐录编台', domain: 'arts',
    name: '独立原创木吉他/钢琴概念 EP 碟', aliases: ['原创概念EP', '木吉他钢琴EP'],
    unlockAny: [{ equip: 'vocal_rig', equipAll: ['vocal_rig', 'piano_stage'], minExp: 35 }, { equip: 'vocal_rig', equipAll: ['vocal_rig', 'guitar_amp'], minExp: 35 }, { equip: 'vocal_rig', equipAll: ['vocal_rig', 'percussion_strings'], minExp: 35 }, { equipAll: ['vocal_rig', 'piano_stage'], knowledgeDomain: 'music', minKnowledge: 35 }, { equipAll: ['vocal_rig', 'guitar_amp'], knowledgeDomain: 'music', minKnowledge: 35 }],
    ingredients: [],
    materialCost: 38, minutes: 65, energyCost: 10, suggestedPrice: 135, stallCategory: 'music_media',
    effect: {
      moodDelta: { pride: 6, focus: 4 },
      buff: { buffId: 'wb_music_acoustic_ep', slot: 'media_read', durationHours: 48, summary: '全艺术/手作工作台品质出率 +6%', modifiers: { craftQualityBonus: 0.06 } },
      portable: false, displayableInCabinet: true,
    },
    note: '专精原创 EP 实体碟，精良/传世可入荣誉展示柜。',
  },
  {
    id: 'wb_music_percussion_live', station: 'music_studio', stationLabel: '声乐录编台', domain: 'arts',
    name: '江岸打击乐与弦乐室内现场母带', aliases: ['室内现场母带', '打击弦乐母带'],
    unlockAny: [{ equip: 'percussion_strings', minExp: 35 }, { equip: 'percussion_strings', knowledgeDomain: 'music', minKnowledge: 35 }],
    ingredients: [],
    materialCost: 40, minutes: 70, energyCost: 10, suggestedPrice: 142, stallCategory: 'music_media',
    effect: {
      moodDelta: { fatigue: -5, pride: 5 },
      buff: { buffId: 'wb_music_percussion_live', slot: 'media_read', durationHours: 48, summary: '体力/演出类连班负荷 -10%', modifiers: { streakPhysicalRelief: 0.10, streakSocialRelief: 0.10, loadRelief: 0.05 } },
      portable: false, displayableInCabinet: true,
    },
    note: '专精室内现场合奏母带，可入荣誉展示柜。',
  },
  {
    id: 'wb_music_city_symphony', station: 'music_studio', stationLabel: '声乐录编台', domain: 'arts',
    name: '风物采风跨界黑胶典藏唱片', aliases: ['跨界黑胶唱片', '黑胶典藏唱片'],
    unlockAny: [{ cert: '音乐执业证', equipAll: ['vocal_rig', 'piano_stage'], minExp: 60 }, { cert: '音乐执业证', equipAll: ['vocal_rig', 'guitar_amp'], minExp: 60 }, { cert: '音乐执业证', equipAll: ['vocal_rig', 'percussion_strings'], minExp: 60 }, { cert: '音乐执业证', equipAll: ['vocal_rig', 'piano_stage'], knowledgeDomain: 'music', minKnowledge: 60 }],
    ingredients: [],
    materialCost: 65, minutes: 90, energyCost: 13, suggestedPrice: 228, stallCategory: 'music_media',
    effect: {
      moodDelta: { cozy: 5, pride: 5 },
      buff: { buffId: 'wb_music_city_symphony', slot: 'media_read', durationHours: 72, summary: '居家休闲衰减 -12%（配客厅黑胶音响 cozy 额外 +2）', modifiers: { decayRelief: 0.12 } },
      portable: false, displayableInCabinet: true,
    },
    note: '大师级黑胶唱片，配合客厅复古黑胶音响赏玩更惬意。',
  },
  {
    id: 'wb_music_theater_ost', station: 'music_studio', stationLabel: '声乐录编台', domain: 'arts',
    name: '金城四季剧场原声精选套盒', aliases: ['四季剧场原声盒', '剧场原声套盒', '芦花塘四季剧场原声精选套盒'],
    unlockAny: [{ cert: '音乐执业证', equipAll: ['vocal_rig', 'piano_stage'], minExp: 60 }, { cert: '音乐执业证', equipAll: ['piano_stage', 'guitar_amp'], minExp: 60 }, { cert: '音乐执业证', equipAll: ['guitar_amp', 'percussion_strings'], minExp: 60 }, { cert: '音乐执业证', equipAll: ['vocal_rig', 'percussion_strings'], minExp: 60 }, { cert: '音乐执业证', equipAll: ['vocal_rig', 'piano_stage'], knowledgeDomain: 'music', minKnowledge: 60 }],
    ingredients: [],
    materialCost: 70, minutes: 95, energyCost: 14, suggestedPrice: 245, stallCategory: 'music_media',
    effect: {
      moodDelta: { focus: 5, pride: 5 },
      buff: { buffId: 'wb_music_theater_ost', slot: 'media_read', durationHours: 72, summary: '参加音乐/文化类比赛印象分 +5%，专注聚焦', modifiers: { competitionBonus: 0.05, know_music: 0.06 } },
      portable: false, displayableInCabinet: true,
    },
    note: '大师级剧场原声套盒，可入荣誉展示柜或摆高价摊。',
  },

  /* ============ 工坊七：丹青画案 art_atelier (8 项) ============ */
  {
    id: 'wb_art_postcard_set', station: 'art_atelier', stationLabel: '丹青画案', domain: 'arts',
    name: '黄河风情手绘明信片套组', aliases: ['手绘明信片套组', '手绘明信片', '芦花塘手绘明信片套组'],
    unlockAny: [{ equip: 'drawing_tablet' }, { equip: 'easel_oil' }, { equip: 'calligraphy_desk' }, { equip: 'computer' }],
    ingredients: [],
    materialCost: 10, minutes: 35, energyCost: 6, suggestedPrice: 52, stallCategory: 'art_print',
    effect: {
      moodDelta: { cozy: 4, gloom: -3 },
      buff: { buffId: 'wb_art_postcard_set', slot: 'wear_carry', durationHours: 24, summary: '外出散步/旅途打卡 cozy 增量 +2', modifiers: { walkCozyBonus: 2 } },
      portable: true, displayableInCabinet: false,
    },
    note: '轻门槛手绘明信片，便携旅途可用。',
  },
  {
    id: 'wb_art_emote_sticker', station: 'art_atelier', stationLabel: '丹青画案', domain: 'arts',
    name: '胖鲸鱼日常 Q 版手绘贴纸包', aliases: ['胖鲸鱼贴纸包', '手绘贴纸包'],
    unlockAny: [{ equip: 'computer', minExp: 5 }, { equip: 'drawing_tablet', minExp: 5 }, { equip: 'computer', knowledgeDomain: 'art', minKnowledge: 5 }, { equip: 'drawing_tablet', knowledgeDomain: 'art', minKnowledge: 5 }],
    ingredients: [],
    materialCost: 12, minutes: 40, energyCost: 6, suggestedPrice: 56, stallCategory: 'art_print',
    effect: {
      moodDelta: { gloom: -5, cozy: 3 },
      buff: { buffId: 'wb_art_emote_sticker', slot: 'wear_carry', durationHours: 24, summary: '日常轻度挫败(如滞销) gloom 减半抗性 +50%', modifiers: { gloomResist: 0.50 } },
      portable: true, displayableInCabinet: false,
    },
    note: '便携萌系减压贴纸。',
  },
  {
    id: 'wb_art_silk_fan', station: 'art_atelier', stationLabel: '丹青画案', domain: 'arts',
    name: '手绘真丝团扇 / 折扇', aliases: ['真丝团扇', '手绘折扇', '手绘真丝团扇'],
    unlockAny: [{ equip: 'calligraphy_desk', minExp: 15 }, { equip: 'easel_oil', minExp: 15 }, { equip: 'calligraphy_desk', knowledgeDomain: 'art', minKnowledge: 15 }, { equip: 'easel_oil', knowledgeDomain: 'art', minKnowledge: 15 }],
    ingredients: [{ label: '羽化空蚕茧', anyOf: ['silk_cocoon'], qty: 1 }],
    materialCost: 24, minutes: 55, energyCost: 8, suggestedPrice: 92, stallCategory: 'art_print',
    effect: {
      moodDelta: { cozy: 4, focus: 3 },
      buff: { buffId: 'wb_art_silk_fan', slot: 'wear_carry', durationHours: 48, summary: '酷暑/闷热基础衰减 -12%，非遗雅致增效', modifiers: { heatDecayRelief: 0.12, decayRelief: 0.08 } },
      portable: false, displayableInCabinet: true,
    },
    note: '进阶真丝绘扇，精良/传世可入荣誉展示柜。',
  },
  {
    id: 'wb_art_oil_bookmark', station: 'art_atelier', stationLabel: '丹青画案', domain: 'arts',
    name: '亚麻油画风四季书签礼盒', aliases: ['油画四季书签', '亚麻油画书签'],
    unlockAny: [{ equip: 'easel_oil', minExp: 15 }, { equip: 'easel_oil', knowledgeDomain: 'art', minKnowledge: 15 }],
    ingredients: [],
    materialCost: 22, minutes: 50, energyCost: 7, suggestedPrice: 84, stallCategory: 'art_print',
    effect: {
      moodDelta: { focus: 6, cozy: 2 },
      buff: { buffId: 'wb_art_oil_bookmark', slot: 'media_read', durationHours: 48, summary: '阅读与全领域自学进度 +8%', modifiers: { knowledgeEfficiency: 0.08 } },
      portable: true, displayableInCabinet: false,
    },
    note: '便携四季小幅手绘油画书签。',
  },
  {
    id: 'wb_art_doujin_zine', station: 'art_atelier', stationLabel: '丹青画案', domain: 'arts',
    name: '限量签绘短篇漫画 / 插画志', aliases: ['限量插画志', '签绘短篇漫画'],
    unlockAny: [{ equip: 'drawing_tablet', minExp: 35 }, { equip: 'computer', minExp: 40 }, { equip: 'drawing_tablet', knowledgeDomain: 'art', minKnowledge: 35 }, { equip: 'computer', knowledgeDomain: 'art', minKnowledge: 40 }],
    ingredients: [],
    materialCost: 40, minutes: 65, energyCost: 10, suggestedPrice: 142, stallCategory: 'art_print',
    effect: {
      moodDelta: { pride: 5, gloom: -5 },
      buff: { buffId: 'wb_art_doujin_zine', slot: 'media_read', durationHours: 48, summary: '创作灵感触发率 +10%（利于研创定制配方）', modifiers: { inspirationBonus: 0.10 } },
      portable: false, displayableInCabinet: true,
    },
    note: '专精条漫与插画同人志，可入荣誉展示柜。',
  },
  {
    id: 'wb_art_ink_scroll_mini', station: 'art_atelier', stationLabel: '丹青画案', domain: 'arts',
    name: '水墨河山小品横披 / 宣纸册页', aliases: ['水墨小品横披', '宣纸册页', '水墨芦花小品横披 / 宣纸册页'],
    unlockAny: [{ equip: 'calligraphy_desk', minExp: 35 }, { equip: 'calligraphy_desk', knowledgeDomain: 'art', minKnowledge: 35 }],
    ingredients: [],
    materialCost: 38, minutes: 65, energyCost: 9, suggestedPrice: 138, stallCategory: 'art_print',
    effect: {
      moodDelta: { focus: 6, fatigue: -4 },
      buff: { buffId: 'wb_art_ink_scroll_mini', slot: 'media_read', durationHours: 48, summary: '伏案/绘画颈肩腕类连班负荷 -10%', modifiers: { streakWristRelief: 0.10, streakFocusRelief: 0.10, loadRelief: 0.05 } },
      portable: false, displayableInCabinet: true,
    },
    note: '专精水墨册页与横披，可入荣誉展示柜。',
  },
  {
    id: 'wb_art_gallery_canvas', station: 'art_atelier', stationLabel: '丹青画案', domain: 'arts',
    name: '装框主题油画 / 绫锦水墨立轴', aliases: ['装框主题油画', '绫锦水墨立轴'],
    unlockAny: [{ cert: '美术执业证', equip: 'easel_oil', minExp: 60 }, { cert: '美术执业证', equip: 'calligraphy_desk', minExp: 60 }, { cert: '美术执业证', equip: 'drawing_tablet', minExp: 60 }, { cert: '美术执业证', equip: 'easel_oil', knowledgeDomain: 'art', minKnowledge: 60 }],
    ingredients: [],
    materialCost: 68, minutes: 90, energyCost: 13, suggestedPrice: 238, stallCategory: 'art_print',
    effect: {
      moodDelta: { pride: 7, cozy: 3 },
      buff: { buffId: 'wb_art_gallery_canvas', slot: 'media_read', durationHours: 72, summary: '美术展赛基础印象分 +5%，全品出率 +4%', modifiers: { competitionBonus: 0.05, craftQualityBonus: 0.04 } },
      portable: false, displayableInCabinet: true,
    },
    note: '大师级画廊馆藏级作品，可入荣誉展示柜。',
  },
  {
    id: 'wb_art_concept_artbook', station: 'art_atelier', stationLabel: '丹青画案', domain: 'arts',
    name: '精装个人世界观概念设定画集', aliases: ['世界观设定画集', '概念设定画集'],
    unlockAny: [{ cert: '美术执业证', equip: 'drawing_tablet', minExp: 60 }, { cert: '美术执业证', equip: 'drawing_tablet', knowledgeDomain: 'art', minKnowledge: 60 }],
    ingredients: [],
    materialCost: 66, minutes: 90, energyCost: 13, suggestedPrice: 232, stallCategory: 'art_print',
    effect: {
      moodDelta: { focus: 5, pride: 5 },
      buff: { buffId: 'wb_art_concept_artbook', slot: 'media_read', durationHours: 72, summary: 'art 与 craft 领域学识进度 +10%', modifiers: { know_art: 0.10, know_craft: 0.10 } },
      portable: false, displayableInCabinet: true,
    },
    note: '大师级精装画集，精良/传世可入荣誉展示柜。',
  },
];

export interface WorkbenchEvalResult {
  recipe: WorkbenchRecipeDef;
  unlocked: boolean;
  lockReason: string;
  canCraft: boolean;
  ingredients: RecipeEvalResult['ingredients'];
  missingLabels: string[];
}

export function findExactWorkbenchRecipe(q: string, list: readonly WorkbenchRecipeDef[] = WORKBENCH_RECIPES): WorkbenchRecipeDef | null {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return null;
  return list.find((r) =>
    r.id.toLowerCase() === s
    || r.name.toLowerCase() === s
    || r.aliases.some((a) => a.toLowerCase() === s),
  ) ?? null;
}

export function findWorkbenchRecipe(q: string, list: readonly WorkbenchRecipeDef[] = WORKBENCH_RECIPES): WorkbenchRecipeDef | null {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return null;
  return list.find((r) =>
    r.id.toLowerCase() === s
    || r.name.toLowerCase() === s
    || r.name.toLowerCase().includes(s)
    || r.aliases.some((a) => a.toLowerCase() === s || s.includes(a.toLowerCase())),
  ) ?? null;
}

registerStallCategoryCatalog([
  ...RECIPES.flatMap((r) => [[r.name, 'food'] as const, ...r.aliases.map((a) => [a, 'food'] as const)]),
  ...DLC_CUISINE_RECIPES.flatMap((r) => [[r.name, 'food'] as const, ...r.aliases.map((a) => [a, 'food'] as const)]),
  ...WORKBENCH_RECIPES.flatMap((wb) => [[wb.name, wb.stallCategory] as const, ...wb.aliases.map((a) => [a, wb.stallCategory] as const)]),
]);

export function evaluateWorkbenchRecipe(
  state: {
    job: { certs: string[] };
    skills?: Partial<Record<SkillDomain, number>>;
    gear?: string[];
    pantry: PantryItem[];
    knowledgeSystem?: Pick<KnowledgeSystemState, 'allocated'>;
  },
  wb: WorkbenchRecipeDef,
  opts?: { ingredientChoices?: unknown } | unknown,
): WorkbenchEvalResult {
  const rawChoices = opts && typeof opts === 'object' && !Array.isArray(opts) && 'ingredientChoices' in (opts as Record<string, unknown>)
    ? (opts as { ingredientChoices?: unknown }).ingredientChoices
    : opts;
  const certs = state.job?.certs ?? [];
  const gear = Array.isArray(state.gear) ? state.gear : [];
  const exp = Number(state.skills?.[wb.domain] ?? 0);
  const knowLevelOf = (kd: KnowledgeDomain): number => {
    const alloc = Number(state.knowledgeSystem?.allocated?.[kd] ?? 0);
    const domainCompat = (kd === 'music' || kd === 'art') ? Number(state.skills?.arts ?? 0) : 0;
    return Math.max(alloc, domainCompat);
  };

  let unlocked = wb.unlockAny.length === 0;
  if (!unlocked) {
    unlocked = wb.unlockAny.some((cond) => {
      if (cond.cert && !certs.includes(cond.cert)) return false;
      if (cond.equip && !gear.includes(cond.equip)) return false;
      if (cond.equipAll?.length && !cond.equipAll.every((e) => gear.includes(e))) return false;
      if (cond.minExp !== undefined && exp < cond.minExp) return false;
      if (cond.knowledgeDomain && cond.minKnowledge !== undefined) {
        if (knowLevelOf(cond.knowledgeDomain) < cond.minKnowledge) return false;
      }
      return true;
    });
  }
  let missingKnowReason = '';
  if (wb.knowledgeReq) {
    for (const [kd, need] of Object.entries(wb.knowledgeReq)) {
      if (!need || need <= 0) continue;
      const dom = kd as KnowledgeDomain;
      const cur = knowLevelOf(dom);
      if (cur < need) {
        unlocked = false;
        missingKnowReason = `${KNOWLEDGE_DOMAIN_LABEL[dom] ?? dom}学识 ≥ ${need}（当前 ${cur}）`;
        break;
      }
    }
  }
  const lockReason = unlocked
    ? ''
    : (missingKnowReason || `满足任一即可：${wb.unlockAny.slice(0, 3).map((cond) => {
      const bits: string[] = [];
      if (cond.cert) bits.push(`持「${cond.cert}」`);
      if (cond.equip) bits.push(`有「${findEquip(cond.equip)?.name ?? cond.equip}」`);
      if (cond.equipAll?.length) bits.push(`配齐「${cond.equipAll.map((e) => findEquip(e)?.name ?? e).join(' + ')}」`);
      if (cond.minExp !== undefined) bits.push(`${SKILL_DOMAIN_LABEL[wb.domain]}熟练度 ≥ ${cond.minExp}`);
      if (cond.knowledgeDomain && cond.minKnowledge !== undefined) bits.push(`${KNOWLEDGE_DOMAIN_LABEL[cond.knowledgeDomain] ?? cond.knowledgeDomain}学识 ≥ ${cond.minKnowledge}`);
      return bits.join(' + ');
    }).join(' / ')}`);

  const { rows: ingredients, planOk, planReason } = buildIngredientEvalRows(state.pantry, wb.ingredients, rawChoices);
  const missingLabels = planOk ? [] : ingredients.filter((i) => !i.ok).map((i) => (
    i.have < i.need ? `${i.label}（差 ${i.need - i.have}）` : `${i.label}（整方计划冲突：${planReason ?? '不可用'}）`
  ));
  if (!planOk && missingLabels.length === 0) missingLabels.push(planReason ?? '整方扣料计划不可用');
  const canCraft = unlocked && planOk && ingredients.every((i) => i.ok);
  return { recipe: wb, unlocked, lockReason, canCraft, ingredients, missingLabels };
}

export function evaluateAllWorkbenchRecipes(
  state: {
    job: { certs: string[] };
    skills?: Partial<Record<SkillDomain, number>>;
    gear?: string[];
    pantry: PantryItem[];
    knowledgeSystem?: Pick<KnowledgeSystemState, 'allocated'>;
  },
  list: readonly WorkbenchRecipeDef[] = WORKBENCH_RECIPES,
): WorkbenchEvalResult[] {
  return list.map((wb) => evaluateWorkbenchRecipe(state, wb));
}

export function isTeaDrinkWorkbenchRecipe(wb: Pick<WorkbenchRecipeDef, 'id' | 'station'>): boolean {
  return wb.station === 'tea' && wb.id !== 'wb_beeswax_candle' && wb.id !== 'wb_tea_osmanthus_cookie_tin';
}

export function classifyWorkOutputConsume(
  wo: Pick<WorkOutputItem, 'jobId' | 'name' | 'source'> & Partial<WorkOutputItem>,
  eff: WorkbenchItemEffect,
): 'non_edible' | 'drink' | 'snack' {
  // 负例优先：纪念品/蜡烛/抱枕/穿戴/媒体/照护/非食品先判非食用，0 分钟即时。
  if (eff.nonEdible === true) return 'non_edible';
  if (wo.jobId === 'wb_beeswax_candle' || wo.jobId === 'wb_goose_pillow') return 'non_edible';
  if (wo.jobId.startsWith('shop-souvenir-') || wo.jobId.startsWith('shop-craft-')) return 'non_edible';
  if (eff.buff?.stackKey === 'aroma' || eff.buff?.stackKey === 'bedding') return 'non_edible';
  const slot = eff.buff?.slot;
  if (slot === 'wear_carry' || slot === 'media_read' || slot === 'care_agri') return 'non_edible';
  const ce = wo.consumeEffect;
  if (ce?.kind === 'drink') return 'drink';
  if (ce?.kind === 'snack') return 'snack';
  if (wo.jobId.startsWith('market-drink-') || wo.jobId.startsWith('shop-drink-')) return 'drink';
  if (wo.jobId.startsWith('market-snack-')) return 'snack';
  const wb = WORKBENCH_RECIPES.find((r) => r.id === wo.jobId);
  if (wb && isTeaDrinkWorkbenchRecipe(wb)) return 'drink';
  if (wb && (wb.id === 'wb_tea_osmanthus_cookie_tin' || wb.id === 'wb_cured_delicacy' || wb.id === 'wb_agri_dried_fruit_jar')) return 'snack';
  // 非纪念品普通厨艺试吃（带 foodGain 的职业副产）
  if (eff.foodGain && eff.foodGain > 0) return 'snack';
  if (eff.energyBoost && eff.energyBoost > 0) return 'drink';
  return 'non_edible';
}

export function resolveWorkOutputEffect(
  item: Pick<WorkOutputItem, 'jobId' | 'domain' | 'name'> & Partial<WorkOutputItem>,
  customWorkbenches: readonly WorkbenchRecipeDef[] = WORKBENCH_RECIPES,
): WorkbenchItemEffect {
  if (item.blueprint?.effect) return item.blueprint.effect;
  if (item.consumeEffect) {
    const ce = item.consumeEffect;
    const snapBuff = item.shopDrinkSnapshot?.buff;
    return {
      moodDelta: {
        ...(ce.moodCozy ? { cozy: ce.moodCozy } : {}),
        ...(ce.moodFatigue ? { fatigue: ce.moodFatigue } : {}),
        ...(ce.moodGloom ? { gloom: ce.moodGloom } : {}),
      },
      ...(snapBuff ? {
        buff: {
          buffId: snapBuff.buffId,
          slot: snapBuff.slot,
          ...(snapBuff.stackKey ? { stackKey: snapBuff.stackKey } : {}),
          durationHours: snapBuff.durationHours,
          summary: snapBuff.summary,
          modifiers: { ...snapBuff.modifiers },
          buffAlreadyQualityScaled: true,
        },
      } : {}),
      portable: ce.portable !== false,
      displayableInCabinet: false,
      ...(ce.foodGain !== undefined ? { foodGain: ce.foodGain } : {}),
      ...(ce.funGain !== undefined ? { funGain: ce.funGain } : {}),
      ...(ce.energyBoost !== undefined ? { energyBoost: ce.energyBoost } : {}),
    };
  }
  if (item.shopDrinkSnapshot?.buff) {
    const b = item.shopDrinkSnapshot.buff;
    return {
      moodDelta: {},
      buff: {
        buffId: b.buffId,
        slot: b.slot,
        ...(b.stackKey ? { stackKey: b.stackKey } : {}),
        durationHours: b.durationHours,
        summary: b.summary,
        modifiers: { ...b.modifiers },
        buffAlreadyQualityScaled: true,
      },
      portable: true,
      displayableInCabinet: false,
    };
  }
  if (item.jobId.startsWith('shop-souvenir-') || item.jobId.startsWith('shop-craft-')) {
    return { moodDelta: { cozy: 2 }, portable: true };
  }
  const wb = customWorkbenches.find((r) => r.id === item.jobId)
    ?? WORKBENCH_RECIPES.find((r) => r.id === item.jobId)
    ?? (item.customRecipe ? undefined : WORKBENCH_RECIPES.find((r) => r.name === item.name));
  if (wb?.effect) return wb.effect;
  if (item.customRecipe) {
    return { moodDelta: {}, portable: true, displayableInCabinet: false };
  }
  return resolveJobOutputEffect(item.jobId, item.domain, item.name);
}

/** 物品本身的陈列门槛。来源决定进哪一柜，居家与空位只影响此刻能否安放。 */
export function workOutputCabinetError(quality: OutputQualityId, displayable: boolean | undefined) {
  if (!displayable) return 'NOT_DISPLAYABLE';
  if (quality !== 'fine' && quality !== 'exquisite') return 'QUALITY_TOO_LOW';
  return undefined;
}

function applyWorkbenchItemEffectToState(
  state: RecipeHostState & {
    moodFacets?: MoodFacets;
    activeItemBuffs?: ActiveItemBuff[];
    homeDecor?: HomeDecorState;
    knowledgeSystem?: KnowledgeSystemState;
  },
  itemId: string,
  itemName: string,
  effect: WorkbenchItemEffect,
  quality: OutputQualityId,
  now: Date,
): { moodNotes: string[]; buffNote: string; foodGain: number } {
  const nowMs = now.getTime();
  const placedIds = Object.values(state.homeDecor?.placed ?? {});
  const extraCozy = itemId === 'wb_music_city_symphony' && placedIds.includes('lr_speaker_vinyl') ? 2 : 0;
  const scaledDelta = scaleItemMoodDelta(effect.moodDelta, quality, extraCozy);

  state.moodFacets = applyMoodFacetDelta(state.moodFacets ?? defaultMoodFacets(), scaledDelta);
  const moodNotes: string[] = [];
  if (scaledDelta.cozy) moodNotes.push(`惬意+${scaledDelta.cozy}`);
  if (scaledDelta.focus) moodNotes.push(`专注+${scaledDelta.focus}`);
  if (scaledDelta.pride) moodNotes.push(`自豪+${scaledDelta.pride}`);
  if (scaledDelta.fatigue) moodNotes.push(`疲惫${scaledDelta.fatigue}`);
  if (scaledDelta.gloom) moodNotes.push(`郁闷${scaledDelta.gloom}`);
  if (extraCozy > 0) moodNotes.push('黑胶音响共鸣');

  const foodGain = effect.foodGain ? Math.max(0, Math.round(effect.foodGain)) : 0;
  if (foodGain > 0) {
    state.vitals.food = Math.min(100, state.vitals.food + foodGain);
  }

  let buffNote = '';
  if (effect.buff) {
    const buff = qualityBuff(effect.buff, quality);
    const durH = buff.durationHours;
    const nextBuff: ActiveItemBuff = {
      buffId: effect.buff.buffId,
      itemId,
      itemName,
      slot: effect.buff.slot,
      ...(effect.buff.stackKey ? { stackKey: effect.buff.stackKey } : {}),
      quality,
      appliedAtMs: nowMs,
      expiresAtMs: nowMs + durH * 3_600_000,
      modifiers: buff.modifiers,
      summary: buff.summary,
    };
    const res = applyActiveItemBuff(state.activeItemBuffs, nextBuff, nowMs);
    state.activeItemBuffs = res.nextBuffs;
    buffNote = `[${durH}h 生效] ${buff.summary}${res.replaced ? `（已替换旧状态「${res.replaced.itemName}」）` : ''}`;

    if (state.knowledgeSystem) {
      for (const dom of ['cooking', 'agri', 'craft', 'music', 'art', 'general'] as const) {
        if ((effect.buff.modifiers[`know_${dom}`] ?? 0) > 0) {
          refreshKnowledgeDomainActivity(state.knowledgeSystem, dom, nowMs);
        }
      }
    }
  }
  return { moodNotes, buffNote, foodGain };
}

/**
 * 动手就得占时间（2026-12-11 Mr.Q：「做饭/做饮品/做东西都不花时间这不合理，
 * 麻烦你把这些时间全加上去」）。
 *
 * 工坊制作和「打包存储」原来都是**瞬时**的：钱扣了、料耗了、成品到手，世界时间一点没动 ——
 * 她可以一个下午做八杯茶、四件手工，然后照常去上工。`minutes` 那个字段写了很久，
 * 只在「做完就吃 / 做完就喝」那一支里被读过。
 *
 * 现在接上：动手就占住 `minutes`，期间 `isBusy` 生效（不能同时上工、出门、再开一锅）。
 * 五维**不按分钟追加** —— 精力在开做那一刻已经扣过了，这里再按分钟扣等于罚两遍。
 */
/**
 * 活动期间的自然衰减（每分钟）。
 *
 * **必须与 `state.ts` 的 `DECAY_PER_HOUR` 对齐**（同一组数字 ÷ 60）：
 * 那边 3.6 / 4.6 / 2.6 / 2.8 / 1.8（每小时）→ 这里 0.06 / 0.0767 / 0.0433 / 0.0467 / 0.03。
 * `recipes.ts` 不能反向 import `state.ts`（那边第 125 行已经 import 这里），只能抄一份；
 * 改一处要改两处，`test/craft-time.test.mjs` 会盯住这个比值。
 */
const CRAFT_DECAY_PER_MIN = {
  food: -0.06,
  energy: -0.0767,
  clean: -0.0433,
  fun: -0.0467,
  social: -0.03,
} as const;

export function beginCraftActivity(
  state: RecipeHostState,
  opts: {
    id: string; label: string; minutes: number; now: Date; scene?: string;
    pendingCraft?: PendingCraft;
    pendingConsume?: PendingConsumeReward;
    mood?: NonNullable<RecipeHostState['activity']>['mood'];
  },
): number {
  const m = Math.max(5, Math.round(Number(opts.minutes) || 0));
  state.asleepFrom = '';
  state.asleepUntil = '';
  state.activity = {
    kind: 'act',
    id: opts.id,
    label: opts.label,
    from: opts.now.toISOString(),
    until: new Date(opts.now.getTime() + m * 60_000).toISOString(),
    minutes: m,
    /* 空表 = 五维冻结（`advance` 里是 `perMin[key] ?? 0`）。做东西时人还是要饿要累的，所以显式给自然衰减。 */
    perMin: { ...CRAFT_DECAY_PER_MIN },
    costPerMin: 0,
    costAcc: 0,
    costPaid: 0,
    ...(opts.scene ? { scene: opts.scene } : {}),
    ...(opts.pendingCraft ? { pendingCraft: opts.pendingCraft } : {}),
    ...(opts.pendingConsume ? { pendingConsume: opts.pendingConsume } : {}),
    ...(opts.mood ? { mood: opts.mood } : {}),
  };
  stampActivityZone(state as unknown as LifeState);
  return m;
}

/** 辅料钱按成品估价走，占总价的比例。24 个旧配方里这个比值从 9% 到 28% 不等，没有统一口径。 */
export const CRAFT_MATERIAL_RATE = 0.3;

/**
 * 做一样东西要花多少辅料钱：**按成品估价算**，不再让每个配方各写一个拍脑袋的数。
 *
 * 2026-12-11 Mr.Q：「按照做的东西的价值来决定做这个东西具体花多少钱」。
 * 原来同样卖 60 上下的东西，有的只花 3 块辅料、有的花 16 —— 差价纯粹来自当初写配方时的手感。
 * 现在统一按估价 30% 取，并把配方里原来那个 `materialCost` 当**下限**背着：
 * 只往上补，不会让任何一项变得比现在更便宜。认不出的（估价 0）退回原值。
 */
export function craftMaterialCostOf(def: { materialCost: number; suggestedPrice: number }): number {
  const base = Math.max(0, Math.round(Number(def.materialCost) || 0));
  const price = Math.max(0, Number(def.suggestedPrice) || 0);
  if (price <= 0) return base;
  return Math.max(1, Math.max(base, Math.round(price * CRAFT_MATERIAL_RATE)));
}

export function applyWorkbenchCraft(
  state: RecipeHostState & {
    farm?: { plots: FarmPlot[] };
    knowledge: number;
    knowledgeSystem?: KnowledgeSystemState;
    moodFacets?: MoodFacets;
    activeItemBuffs?: ActiveItemBuff[];
    homeDecor?: HomeDecorState;
  },
  query: string,
  mode: 'store' | 'use',
  now: Date,
  opts: {
    luckBonus?: number;
    craftMoodBonus?: number;
    roll?: number;
    customWorkbench?: readonly WorkbenchRecipeDef[];
    extraFurniture?: readonly HomeDecorItemDef[];
    ingredientChoices?: unknown;
    strictHome?: boolean;
  } = {},
): {
  ok: boolean;
  reason?: string;
  recipe?: WorkbenchRecipeDef;
  mode?: 'store' | 'use';
  paid: number;
  cash: number;
  usedSources: string[];
  qualityLabel?: string;
  outputItem?: WorkOutputItem;
  effectText?: string;
  /** 这一次实际占掉的时间（分钟）。2026-12-11 起工坊也要花时间了。 */
  minutes?: number;
} {
  // 与下厨同口径：选料校验前置到任何扣料/扣钱/活动/日额之前，省略自动、显式非法一律零耗拒收。
  const checkedWbChoices = validateRawIngredientChoices(opts.ingredientChoices);
  if (!checkedWbChoices.ok) {
    return { ok: false, reason: checkedWbChoices.reason, paid: 0, cash: state.money.cash, usedSources: [] };
  }
  const pool = opts.customWorkbench ?? WORKBENCH_RECIPES;
  const wb = findWorkbenchRecipe(query, pool);
  /* 辅料钱按成品估价算（见 `craftMaterialCostOf`），后面一律用它，别再读 `wb.materialCost`。 */
  const matCost = wb ? craftMaterialCostOf(wb) : 0;
  if (!wb) {
    const sample = pool.slice(0, 6).map((x) => x.name).join('、');
    return { ok: false, reason: `没找到工作台配方「${query || '空白'}」。可以试试：${sample} 等（共 ${pool.length} 项）。`, paid: 0, cash: state.money.cash, usedSources: [] };
  }
  const slotChoicesCheck = validateIngredientChoicesForRecipe(wb.ingredients, checkedWbChoices.choices);
  if (!slotChoicesCheck.ok) {
    return { ok: false, reason: slotChoicesCheck.reason, paid: 0, cash: state.money.cash, usedSources: [] };
  }
  const nowMs = now.getTime();
  const busyUntil = Math.max(
    state.asleepUntil ? Date.parse(state.asleepUntil) : 0,
    state.activity ? Date.parse(state.activity.until) : 0,
  );
  if (Number.isFinite(busyUntil) && busyUntil > nowMs) {
    return { ok: false, reason: `你这会儿正忙着「${state.activity?.label ?? '休息'}」，腾出手再在工作台动手。`, paid: 0, cash: state.money.cash, usedSources: [] };
  }
  const wbChoices = checkedWbChoices.choices;
  const ev = evaluateWorkbenchRecipe(state, wb, { ingredientChoices: wbChoices });
  if (!ev.unlocked) {
    return { ok: false, reason: `「${wb.name}」（${wb.stationLabel}）还没解锁：${ev.lockReason}。`, paid: 0, cash: state.money.cash, usedSources: [] };
  }
  if (ev.missingLabels.length > 0) {
    return { ok: false, reason: `在${wb.stationLabel}做「${wb.name}」还缺材料：${ev.missingLabels.join('、')}。`, paid: 0, cash: state.money.cash, usedSources: [] };
  }
  const passives = computeEffectivePassives(state.homeDecor, state.activeItemBuffs, nowMs, opts.extraFurniture, { atHome: opts.strictHome !== false, activeMealBuff: (state as { activeMealBuff?: ActiveMealBuff | null }).activeMealBuff });
  const effEnergyCost = Math.max(1, Math.round(wb.energyCost * (1 - passives.loadRelief)));
  reconcileExternalCashMutation(state.money);
  if ((state.money.ownCash ?? state.money.cash) < matCost) {
    return { ok: false, reason: `制作「${wb.name}」需要 ${matCost} 元自有资金辅料费，当前自有资金不够。`, paid: 0, cash: state.money.cash, usedSources: [] };
  }
  if (state.vitals.energy < effEnergyCost) {
    return { ok: false, reason: `精力只剩 ${Math.round(state.vitals.energy)} 点，做「${wb.name}」要 ${effEnergyCost} 点精力，先歇会儿。`, paid: 0, cash: state.money.cash, usedSources: [] };
  }

  const usedSources: string[] = [];
  const refundItems: PantryItem[] = [];
  let useSkipEnergyBoost = false;
  if (mode === 'use' && (wb.selfUse || wb.effect)) {
    const effGuard = wb.effect;
    const foodGuard = effGuard?.foodGain ?? wb.selfUse?.foodGain ?? 0;
    const energyGuard = effGuard?.energyBoost ?? 0;
    const hasOtherGuard = Boolean(
      (Number(foodGuard) || 0) > 0
      || (wb.selfUse?.funGain ?? 0) > 0
      || wb.selfUse?.farmBoost
      || wb.selfUse?.knowGain
      || wb.selfUse?.moodText
      || effGuard?.buff
      || Object.values(effGuard?.moodDelta ?? {}).some((v) => Number(v) !== 0),
    );
    const guardRes = checkConsumeGuards(state, {
      now,
      foodGain: Number(foodGuard) || 0,
      energyBoost: Number(energyGuard) || 0,
      hasOtherEffects: hasOtherGuard,
      minutes: wb.minutes,
      isUseNow: false,
      portableEnergyWork: false,
    });
    if (!guardRes.ok) {
      return { ok: false, reason: guardRes.reason ?? '这会儿不方便享用。', paid: 0, cash: state.money.cash, usedSources: [] };
    }
    useSkipEnergyBoost = Boolean(guardRes.skipEnergyBoost);
  }
  const wbPlan = planRecipeIngredientConsumption(state.pantry, wb.ingredients, wbChoices);
  if (!wbPlan.ok) {
    return { ok: false, reason: wbPlan.reason, paid: 0, cash: state.money.cash, usedSources: [] };
  }
  const wbApplied = applyPlannedPantryConsumption(state.pantry, wbPlan, refundItems);
  usedSources.push(...wbApplied.sources);
  const wbIngQualityBonus = calcIngredientQualityBonus(wbApplied.consumedDetails);
  debitWallet(state, { amount: matCost, scope: 'own_only' });
  state.vitals.energy = Math.max(0, state.vitals.energy - effEnergyCost);

  const activeMoods = state.moodlets.filter((m) => Date.parse(m.expiresAt) > nowMs);
  const goodCnt = activeMoods.filter((m) => m.kind === 'good').length;
  const badCnt = activeMoods.filter((m) => m.kind === 'bad').length;
  const mp = resolveMoodProfile(state.moodFacets ?? defaultMoodFacets(), state.mood, goodCnt, badCnt);

  const curExp = Number(state.skills?.[wb.domain] ?? 0);
  const q = rollWorkQuality(curExp, {
    trainedCount: Number(state.trained?.[wb.domain] ?? 0),
    moodPolarity: mp.polarity,
    moodQualityDelta: mp.craftQualityBonus,
    luckBonus: (opts.luckBonus ?? 0) + passives.craftQualityBonus + wbIngQualityBonus,
    roll: opts.roll,
  });
  const kd = knowledgeDomainForWorkbench(wb.station, wb.domain);
  const craftMoodDelta = wb.domain === 'craft' ? normalizeMoodBonus(opts.craftMoodBonus) : 0;
  if (mode === 'use' && (wb.selfUse || wb.effect)) {
    const su = wb.selfUse ?? {};
    const pending: PendingConsumeReward = { atHome: opts.strictHome !== false };
    const notes: string[] = [];
    const effectFoodGain = Math.max(0, Math.round(Number(wb.effect?.foodGain ?? 0) || 0));
    const suFoodGain = Math.max(0, Math.round(Number(su.foodGain ?? 0) || 0));
    if (wb.effect) {
      const scaledMood = scaleMoodFacetDeltaForPending(wb.effect.moodDelta, q.id);
      if (Object.keys(scaledMood).length) pending.moodFacetsDelta = scaledMood;
      if (scaledMood) {
        const parts: string[] = [];
        if (scaledMood.cozy) parts.push(`惬意+${scaledMood.cozy}`);
        if (scaledMood.focus) parts.push(`专注+${scaledMood.focus}`);
        if (scaledMood.pride) parts.push(`自豪+${scaledMood.pride}`);
        if (scaledMood.fatigue) parts.push(`疲惫${scaledMood.fatigue}`);
        if (scaledMood.gloom) parts.push(`郁闷${scaledMood.gloom}`);
        if (parts.length) notes.push(parts.join(' '));
      }
      if (effectFoodGain > 0) {
        pending.foodGain = effectFoodGain;
        notes.push(`饱腹+${effectFoodGain}`);
      }
      if ((wb.effect.funGain ?? 0) > 0) {
        pending.funGain = Math.round(wb.effect.funGain!);
      }
      if (wb.effect.buff) {
        const scaledBuff = qualityBuff(wb.effect.buff, q.id);
        pending.buff = { ...scaledBuff, buffAlreadyQualityScaled: true };
        pending.buffQuality = q.id;
        pending.buffSourceItemId = wb.id;
        pending.buffItemName = wb.name;
        notes.push(`[${scaledBuff.durationHours}h 生效] ${scaledBuff.summary}`);
      }
      if ((wb.effect.energyBoost ?? 0) > 0) {
        pending.energyBoost = wb.effect.energyBoost;
        if (useSkipEnergyBoost) {
          pending.skipEnergyBoost = true;
          notes.push('茶饮提神回精冷却中，本次仅享心情与 Buff（不刷新冷却）');
        } else notes.push(`精力回精+${wb.effect.energyBoost}`);
      }
    } else if (suFoodGain > 0) {
      pending.foodGain = suFoodGain;
      notes.push(`饱腹+${suFoodGain}`);
    }
    const df = Math.max(0, (su.funGain ?? 0) + craftMoodDelta);
    if (df > 0) {
      pending.funGain = Math.max(0, Math.round(pending.funGain ?? 0)) + df;
      notes.push(`娱乐+${df}`);
    }
    if (su.knowGain) {
      pending.knowGain = su.knowGain;
      notes.push(`见识+${su.knowGain}`);
    }
    if (su.moodText && su.moodHours) {
      pending.moodlet = { source: wb.id, text: su.moodText, hours: su.moodHours };
    }
    if (su.farmBoost) {
      pending.farmBoost = su.farmBoost;
      pending.farmBoostItemName = wb.name;
      pending.farmBoostMaterialCost = Math.max(1, Math.round(Number(wb.materialCost) || 1));
      if (su.farmBoost === 'fertilizer') notes.push('菜地施用后熟期缩短 15%');
      else if (su.farmBoost === 'fish_bait') notes.push('制出 2 份复合鱼饵入储物篮，喂养鱼塘或禽舍可免现金饲料费');
      else if (su.farmBoost === 'fert_compost') notes.push('制出 1 袋农家有机堆肥（fert_compost）存入储物篮，可直接用于菜地施肥');
      else if (su.farmBoost === 'feed_grain_mix') notes.push('制出 1 袋五谷精拌料（feed_grain_mix）存入储物篮，可直接投喂禽舍/畜棚');
    }
    pending.knowledgeProgress = { amount: 0.12, domain: kd, efficiency: passives.knowledgeEfficiency };
    pending.skillExp = { domain: wb.domain, amount: 1.2 };
    const effectText = notes.join('，') || '自用完成';
    pending.memoryTexts = [`在${wb.stationLabel}亲手做了【${q.label}】「${wb.name}」（${effectText}）。`];
    /* 做出来再喝掉/用掉，也要占满 minutes，全部效果延后至完工一次发放。 */
    const useMins = beginCraftActivity(state, {
      id: 'workbench',
      label: `在「${wb.stationLabel}」做「${wb.name}」并自用`,
      minutes: wb.minutes,
      now,
      scene: wb.stationLabel,
      pendingConsume: pending,
    });
    state.updatedAt = now.toISOString();
    return { ok: true, recipe: wb, mode: 'use', paid: matCost, cash: state.money.cash, usedSources, qualityLabel: q.label, effectText, minutes: useMins };
  }

  const val = Math.max(1, Math.round(wb.suggestedPrice * q.valueMult));
  const outItem = makeWorkOutput({
    jobId: wb.id,
    jobName: wb.stationLabel,
    domain: wb.domain,
    name: wb.name,
    quality: q.id,
    qualityLabel: q.label,
    value: val,
    createdAt: now.toISOString(),
  });
  const storeMins = beginCraftActivity(state, {
    pendingCraft: {
      kind: 'work_output', label: wb.name, aliases: [wb.id, ...(wb.aliases ?? [])],
      workOutput: outItem, refundCash: matCost, refundItems,
      knowledgeDomain: kd, efficiency: passives.knowledgeEfficiency,
    },
    id: 'workbench',
    label: `在「${wb.stationLabel}」做「${wb.name}」`,
    minutes: wb.minutes,
    now,
    scene: wb.stationLabel,
  });
  state.updatedAt = now.toISOString();
  return { ok: true, recipe: wb, mode: 'store', paid: matCost, cash: state.money.cash, usedSources, qualityLabel: q.label, outputItem: outItem, minutes: storeMins };
}

export type ItemUseMode = 'consume' | 'enjoy' | 'equip_buff' | 'cabinet';

export const DRINK_ENERGY_COOLDOWN_MS = 4 * 3_600_000;

/**
 * 茶饮应急回精的**唯一结算口**（每班 1 次 + 4 小时冷却）。
 *
 * 2026-12-11 由一封反馈拆出来（Mr.Q 转来：「工坊 mode=use 不触发 energyBoost，回精静默失效」）：
 * 原来这段只写在 `applyUseWorkOutput` 里 —— 那是「先入作品仓、再 `life_item_use`」的路。
 * 而 `applyWorkbenchCraft` 的 `mode === 'use'`（做完当场喝掉）**绕过了整个取用结算**，
 * 于是回执把饱腹、心情、Buff、娱乐逐项播报，唯独精力没涨。玩家没有对照组，看不出来。
 *
 * 两条路现在共用这一处，判据（本班一次、4 小时冷却）只写一遍。
 */
export function applyDrinkEnergyBoost(
  state: {
    vitals: { energy: number };
    activity?: { id: string; from: string; until: string } | null;
    drinkEnergyLastAt?: string;
    drinkEnergyActivityKey?: string;
    nagged?: Record<string, unknown>;
    moodFacets?: MoodFacets;
  },
  effect: { energyBoost?: number } | null | undefined,
  now: Date,
): { gained: number; note: string } {
  const amt = Math.max(0, Math.round(Number(effect?.energyBoost) || 0));
  if (amt <= 0) return { gained: 0, note: '' };
  const tiredBounce = Boolean(state.moodFacets && state.moodFacets.fatigue >= 65);
  const effectiveAmt = tiredBounce ? Math.round(amt * 1.4) : amt;

  const cd = checkDrinkEnergyCooldown(state, now);
  if (cd.ok) {
    const beforeE = state.vitals.energy;
    state.vitals.energy = Math.min(100, Math.round((beforeE + effectiveAmt) * 100) / 100);
    const gained = Math.max(0, Math.round((state.vitals.energy - beforeE) * 10) / 10);
    state.drinkEnergyLastAt = now.toISOString();
    if (cd.actKey) state.drinkEnergyActivityKey = cd.actKey;
    if (state.vitals.energy >= 45 && state.nagged) {
      delete state.nagged.energy;
      delete state.nagged['crit:energy'];
      delete state.nagged['zero:energy'];
    }
    return {
      gained,
      note: gained > 0
        ? `精力+${gained}（${tiredBounce ? '茶饮应急回精 · 疲惫疗愈回弹 1.4x' : '茶饮应急回精'}）`
        : '精力已满（本次记入 4h 回精冷却）',
    };
  }
  if (cd.usedThisShift) {
    return { gained: 0, note: '本班任务已喝过 1 次提神饮品回精，本次仅享心情与 Buff' };
  }
  const remMins = Math.max(1, Math.ceil(cd.cooldownLeftMs / 60_000));
  const remTxt = remMins >= 60
    ? `${Math.floor(remMins / 60)}小时${remMins % 60 ? `${remMins % 60}分钟` : ''}`
    : `${remMins}分钟`;
  return { gained: 0, note: `茶饮提神回精冷却中（还差 ${remTxt}），本次仅享心情与 Buff` };
}

export function applyUseWorkOutput(
  state: RecipeHostState & {
    moodFacets?: MoodFacets;
    activeItemBuffs?: ActiveItemBuff[];
    homeDecor?: HomeDecorState;
    knowledgeSystem?: KnowledgeSystemState;
  },
  query: string,
  mode: ItemUseMode,
  now: Date,
  opts: { inTrip?: boolean; strictHome?: boolean; customWorkbench?: readonly WorkbenchRecipeDef[]; owner?: string; isUseNow?: boolean } = {},
): {
  ok: boolean;
  reason?: string;
  item?: WorkOutputItem;
  mode: ItemUseMode;
  effectText?: string;
  energyGained?: number;
  started?: boolean;
  pending?: boolean;
} {
  const q = String(query || '').trim().toLowerCase();
  const list = state.workOutputs ?? [];
  const match = (w: WorkOutputItem) => (
    w.count > 0
    && !w.archived
    && !w.lockedInCabinet
    && (!q || w.id.toLowerCase() === q || w.jobId.toLowerCase() === q || w.name.toLowerCase().includes(q))
  );
  const hits = list.filter(match);
  const exact = hits.find(w => w.id.toLowerCase() === q || w.jobId.toLowerCase() === q);
  if (!exact && hits.length > 1 && hits.some(w => w.blueprint)) {
    return { ok: false, mode, reason: '有多件匹配的自创作品，请用完整成品编号。' };
  }
  const wo = exact ?? hits[0];
  if (!wo) {
    return {
      ok: false,
      mode,
      reason: q
        ? `作品仓里没找到可动用的「${query}」（请确认未被锁入展示柜且余量 > 0）。`
        : '作品仓眼下空着，先做点工坊成品或打一份精作工再来自用/入柜吧。',
    };
  }

  const eff = resolveWorkOutputEffect(wo, opts.customWorkbench);
  if (wo.blueprint?.design.subCategory === 'display_piece' && mode !== 'cabinet') {
    return { ok: false, mode, reason: '陈列摆件只供收藏，精品或臻品可入荣誉展示柜。' };
  }

  if (mode === 'cabinet') {
    if (opts.inTrip) {
      return { ok: false, mode, reason: '人在旅途中没法往家里客厅荣誉展示柜放摆件，回家后再安放。' };
    }
    const blocked = workOutputCabinetError(wo.quality, eff.displayableInCabinet);
    if (blocked === 'NOT_DISPLAYABLE') {
      return { ok: false, mode, reason: `「${wo.name}」属于消耗/日常随身品，不适合放入客厅荣誉展示柜。` };
    }
    if (blocked === 'QUALITY_TOO_LOW') {
      return { ok: false, mode, reason: `只有【精品】或【臻品】品质才能摆进客厅荣誉展示柜（当前为【${wo.qualityLabel}】）。` };
    }
    const decor = (state.homeDecor = state.homeDecor ?? { ownedIds: [], placed: {}, honorCabinet: [], photoWallIds: [] });
    const makerName = wo.makerName?.trim();
    if (isNeighborWork(wo)) {
      // 街坊购入的精品/臻品进独立「街坊珍藏角」3 格，无需先买荣誉柜；入角即锁定不可转卖。
      const collection = (decor.neighborCollection ??= []);
      if (collection.length >= NEIGHBOR_COLLECTION_MAX_SLOTS) {
        return { ok: false, mode, reason: `客厅街坊珍藏角已放满 ${NEIGHBOR_COLLECTION_MAX_SLOTS}/${NEIGHBOR_COLLECTION_MAX_SLOTS} 格，无法继续新增。` };
      }
      let kept: WorkOutputItem;
      if (wo.count > 1) {
        wo.count -= 1;
        kept = { ...wo, id: `${wo.id}-nc-${randomUUID().slice(0, 8)}`, count: 1, lockedInCabinet: true, nonResellable: true };
        state.workOutputs!.push(kept);
      } else {
        wo.lockedInCabinet = true;
        wo.nonResellable = true;
        kept = wo;
      }
      collection.push({
        id: kept.id,
        kind: 'work_output',
        title: `【${wo.qualityLabel}】${wo.name}`,
        note: `购自「${makerName || '街坊'}」珍藏`,
        quality: wo.quality === 'exquisite' ? 'exquisite' : 'fine',
        craftTier: resolveWorkCraftTier({ jobId: wo.jobId, name: wo.name }, opts.customWorkbench),
        nonResellable: true,
        ...(makerName ? { makerName } : {}),
      });
      pushMemory(state, `把购自「${makerName || '街坊'}」的【${wo.qualityLabel}】「${wo.name}」放进客厅街坊珍藏角。`, now);
      state.updatedAt = now.toISOString();
      return {
        ok: true,
        mode,
        item: wo,
        effectText: `已将购自「${makerName || '街坊'}」的【${wo.qualityLabel}】「${wo.name}」纳入客厅街坊珍藏角（当前 ${collection.length}/${NEIGHBOR_COLLECTION_MAX_SLOTS} 格，居家陈列时生效，禁止摆摊转卖）。`,
      };
    }
    const hasCabinet = Object.values(decor.placed ?? {}).includes('lr_cabinet_honor') || (decor.ownedIds ?? []).includes('lr_cabinet_honor');
    if (!hasCabinet) {
      return { ok: false, mode, reason: '家里客厅还没添置「榉木玻璃荣誉展示柜」（lr_cabinet_honor），先置办后再来陈列。' };
    }
    const cap = 6;
    if ((decor.honorCabinet?.length ?? 0) >= cap) {
      return { ok: false, mode, reason: `客厅荣誉展示柜已放满 ${cap}/${cap} 格，无法继续新增。` };
    }

    if (wo.count > 1) {
      wo.count -= 1;
      const cabEntry: WorkOutputItem = {
        ...wo,
        id: `${wo.id}-cab-${randomUUID().slice(0, 8)}`,
        count: 1,
        lockedInCabinet: true,
      };
      state.workOutputs!.push(cabEntry);
      decor.honorCabinet.push({
        id: cabEntry.id,
        kind: 'work_output',
        title: `【${wo.qualityLabel}】${wo.name}`,
        note: wo.blueprint?.design.note || `${wo.jobName}入柜典藏（基线+1）`,
      });
    } else {
      wo.lockedInCabinet = true;
      decor.honorCabinet.push({
        id: wo.id,
        kind: 'work_output',
        title: `【${wo.qualityLabel}】${wo.name}`,
        note: wo.blueprint?.design.note || `${wo.jobName}入柜典藏（基线+1）`,
      });
    }
    pushMemory(state, `把【${wo.qualityLabel}】「${wo.name}」放进客厅荣誉展示柜，日常心情基线又稳了一格。`, now);
    state.updatedAt = now.toISOString();
    return {
      ok: true,
      mode,
      item: wo,
      effectText: `已将【${wo.qualityLabel}】「${wo.name}」纳入客厅荣誉展示柜（当前 ${decor.honorCabinet.length}/6 格，禁止摆摊转卖）。`,
    };
  }

  if ((opts.inTrip || wo.blueprint && opts.strictHome === false) && !eff.portable) {
    return {
      ok: false,
      mode,
      reason: wo.blueprint ? `「${wo.name}」仅限回家后使用。`
        : `「${wo.name}」未带便携标记（portable: false），旅途在途仅能享用自带的便携成品。`,
    };
  }

  const cls = classifyWorkOutputConsume(wo, eff);
  if (cls === 'non_edible') {
    const fx = applyWorkbenchItemEffectToState(state, wo.jobId, wo.name, eff, wo.quality, now);
    const drink = applyDrinkEnergyBoost(state, eff, now);
    const energyGained = drink.gained;
    const energyNote = drink.note;
    wo.count -= 1;
    state.workOutputs = state.workOutputs!.filter((w) => w.count > 0 || w.lockedInCabinet);
    const notes: string[] = [];
    if (energyNote) notes.push(energyNote);
    if (fx.foodGain > 0) notes.push(`饱腹+${fx.foodGain}`);
    if (fx.moodNotes.length) notes.push(fx.moodNotes.join(' '));
    if (fx.buffNote) notes.push(fx.buffNote);
    const effectText = notes.join('，') || '已完成自用赏玩';
    pushMemory(state, `取用作品仓里的【${wo.qualityLabel}】「${wo.name}」（${effectText}）。`, now);
    state.updatedAt = now.toISOString();
    return { ok: true, mode, item: wo, effectText, ...(energyGained > 0 ? { energyGained } : {}) };
  }

  // 可吃喝（饮品 5 分钟 / 零食 3 分钟）：扣货前统一守卫（忙占/打工便携应急/饱腹/冷却前置）。
  const wbDef = (opts.customWorkbench ?? WORKBENCH_RECIPES).find((r) => r.id === wo.jobId)
    ?? WORKBENCH_RECIPES.find((r) => r.id === wo.jobId);
  const directFood = Math.max(0, Number(eff.foodGain ?? 0) || 0);
  const directFun = Math.max(0, Number(eff.funGain ?? 0) || 0);
  const baseFoodGain = wo.consumeEffect ? directFood : Math.max(directFood, Math.max(0, Number(wbDef?.selfUse?.foodGain ?? 0) || 0));
  const baseFunGain = directFun + (wo.consumeEffect ? 0 : Math.max(0, Number(wbDef?.selfUse?.funGain ?? 0) || 0));
  const energyBoost = Math.max(0, Number(eff.energyBoost ?? 0) || 0);
  const moodDelta = eff.moodDelta ?? {};
  const hasOtherEffects = Boolean(
    baseFoodGain > 0 || baseFunGain > 0 || eff.buff
    || Object.values(moodDelta).some((v) => Number(v) !== 0),
  );
  const minutes = cls === 'drink' ? 5 : 3;
  const guard = checkConsumeGuards(state, {
    now,
    foodGain: baseFoodGain,
    energyBoost,
    hasOtherEffects,
    minutes,
    isUseNow: opts.isUseNow === true,
    portableEnergyWork: eff.portable === true && energyBoost > 0,
  });
  if (!guard.ok) {
    return { ok: false, mode, item: wo, reason: guard.reason ?? '这会儿不方便享用。' };
  }

  const pending: PendingConsumeReward = { atHome: opts.inTrip ? false : true };
  if (baseFoodGain > 0) pending.foodGain = Math.round(baseFoodGain);
  if (baseFunGain > 0) pending.funGain = Math.round(baseFunGain);
  if (energyBoost > 0) {
    pending.energyBoost = energyBoost;
    if (guard.skipEnergyBoost) pending.skipEnergyBoost = true;
  }
  let moodDeltaPending: Partial<MoodFacets> = {};
  if (wo.consumeEffect) {
    const ce = wo.consumeEffect;
    if (ce.moodCozy) moodDeltaPending.cozy = ce.moodCozy;
    if (ce.moodFatigue) moodDeltaPending.fatigue = ce.moodFatigue;
    if (ce.moodGloom) moodDeltaPending.gloom = ce.moodGloom;
  } else {
    moodDeltaPending = scaleMoodFacetDeltaForPending(eff.moodDelta, wo.quality);
  }
  if (Object.keys(moodDeltaPending).length) pending.moodFacetsDelta = moodDeltaPending;
  if (eff.buff) {
    const finalBuff = eff.buff.buffAlreadyQualityScaled
      ? { ...eff.buff, buffAlreadyQualityScaled: true }
      : { ...qualityBuff(eff.buff, wo.quality), buffAlreadyQualityScaled: true };
    pending.buff = finalBuff;
    pending.buffQuality = wo.quality;
    pending.buffSourceItemId = wo.jobId;
    pending.buffItemName = wo.name;
  }
  const receipt: PendingUsageReceipt | undefined = wo.orderId && (wo.source === 'shop' || wo.source === 'stall' || wo.orderId.startsWith('shpo_'))
    ? {
        owner: String(wo.owner ?? ''),
        source: wo.source === 'shop' || wo.orderId.startsWith('shpo_') ? 'shop' : 'stall',
        orderId: wo.orderId,
        itemName: wo.name,
        ...(wo.makerName ? { makerName: wo.makerName } : {}),
        itemId: wo.jobId,
      }
    : undefined;

  if (guard.emergencyWorkSip && state.activity) {
    // 打工中便携提神茶饮应急啜饮：绝不替换当前 activity，本班 1 次 + 4h 冷却。
    const actKey = `${state.activity.id}:${state.activity.from}`;
    const beforeEnergy = state.vitals.energy;
    finishPendingConsume(state, pending, now, actKey);
    wo.count -= 1;
    state.workOutputs = state.workOutputs!.filter((w) => w.count > 0 || w.lockedInCabinet);
    recordUsageReceiptOnComplete(state, receipt, now);
    const gain = Math.max(0, Math.round((state.vitals.energy - beforeEnergy) * 10) / 10);
    const bits: string[] = [];
    if (gain > 0) bits.push(`精力+${gain}`);
    if (pending.foodGain) bits.push(`饱腹+${pending.foodGain}`);
    if (pending.funGain) bits.push(`娱乐+${pending.funGain}`);
    if (pending.buff) bits.push(`Buff「${pending.buff.summary}」`);
    const effectText = `${bits.length ? bits.join('、') : '精力已满'}（打工应急啜饮，不打断工作）`;
    pushMemory(state, `一边忙手头的事一边啜了口【${wo.qualityLabel}】「${wo.name}」，${effectText}。`, now);
    return { ok: true, mode, item: wo, effectText, ...(gain > 0 ? { energyGained: gain } : {}) };
  }

  // 空闲（或合法工间窗内）：扣 1 份并启动 3/5 分钟轻量短读条，全部效果入 pendingConsume 完工发放。
  wo.count -= 1;
  state.workOutputs = state.workOutputs!.filter((w) => w.count > 0 || w.lockedInCabinet);
  startSnackDrinkActivity(state, {
    name: wo.name,
    minutes,
    now,
    pendingConsume: pending,
    ...(receipt ? { pendingUsageReceipt: receipt } : {}),
    label: `享用「${wo.name}」`,
    scene: cls === 'drink' ? '家里餐桌前（慢慢喝一杯）' : '家里餐桌前（吃点小食）',
  });
  const previewBits: string[] = [];
  if (pending.foodGain) previewBits.push(`饱腹+${pending.foodGain}`);
  if (pending.funGain) previewBits.push(`娱乐+${pending.funGain}`);
  if (pending.energyBoost && !pending.skipEnergyBoost) previewBits.push(`回精+${pending.energyBoost}`);
  if (pending.buff) previewBits.push(`Buff「${pending.buff.summary}」`);
  const effectText = `开始享用【${wo.qualityLabel}】「${wo.name}」，约 ${minutes} 分钟完成${previewBits.length ? `（完工后：${previewBits.join('、')}）` : ''}。`;
  return { ok: true, mode, item: wo, effectText, started: true, pending: true };
}

function calcCertChance(knowledge: number, need: number, moodDelta = 0): number {
  const base = !(need > 0) ? 0.9 : Math.max(0.15, Math.min(0.9, 0.15 + 0.75 * (knowledge / need)));
  if (!moodDelta) return base;
  return Math.max(0.1, Math.min(0.95, base + moodDelta));
}

export type UiWorkOutputItem = WorkOutputItem & {
  effectSummary?: string;
  portable?: boolean;
  displayableInCabinet?: boolean;
  /** 仅用于区分锁定位置，不赋予陈列资格。 */
  lockedArea?: 'neighbor' | 'honor';
  buffSlot?: ItemBuffSlot | '';
  buffSlotLabel?: string;
  buffDurationHours?: number;
  buffSummary?: string;
  moodDelta?: WorkbenchItemEffect['moodDelta'];
  foodGain?: number;
  energyBoost?: number;
};

/** 补全作品仓单件成品的品质标签与自用 Buff / 心情加成明细，供面板悬停卡片与工具复核共用。 */
export function enrichWorkOutputForUi(
  wo: WorkOutputItem,
  customWorkbench?: readonly WorkbenchRecipeDef[],
): UiWorkOutputItem {
  const eff = previewEffect(resolveWorkOutputEffect(wo, customWorkbench), wo.quality);
  const eligible = wo.count > 0 && !wo.archived && !wo.lockedInCabinet && !workOutputCabinetError(wo.quality, eff.displayableInCabinet);
  const neighbor = isNeighborWork(wo);
  // 悬浮卡把此字段译为「可入荣誉展柜」，有 Buff 时优先显示 buffSummary。
  eff.displayableInCabinet = eligible && !neighbor;
  const neighborTag = eligible && neighbor ? ' · 可入街坊珍藏角' : '';
  const qualityMeta = OUTPUT_QUALITY_META[wo.quality] ?? OUTPUT_QUALITY_META.common;
  const buffSlot = eff.buff?.slot ?? '';
  const buffHours = eff.buff
    ? eff.buff.durationHours
    : 0;
  return {
    ...wo,
    qualityLabel: wo.qualityLabel || qualityMeta.label,
    effectSummary: formatEffectSummary(eff) + neighborTag,
    portable: eff.portable,
    displayableInCabinet: eff.displayableInCabinet,
    lockedArea: wo.lockedInCabinet ? (neighbor ? 'neighbor' : 'honor') : undefined,
    buffSlot,
    buffSlotLabel: eff.buff ? itemBuffSlotDisplayLabel(eff.buff) : '',
    buffDurationHours: buffHours,
    buffSummary: eff.buff ? eff.buff.summary + neighborTag : '',
    moodDelta: eff.moodDelta,
    foodGain: eff.foodGain ?? 0,
    energyBoost: eff.energyBoost ?? 0,
  };
}

export interface CareerOverview {
  currentJob: {
    id: string;
    what: string;
    daily: number;
    days: number;
    certs: string[];
  };
  knowledge: number;
  certs: {
    name: string;
    domain: KnowledgeDomain;
    domainLabel: string;
    domainKnowledge: number;
    prepScore: number;
    owned: boolean;
    price: number;
    basePrice?: number;
    scholarship?: boolean;
    need: number;
    minutes: number;
    chancePct: number;
    unlockJobs: string[];
    verifiedAt?: string;
    daysLeft?: number;
    warnNeedKnow?: boolean;
  }[];
  skills: {
    domain: SkillDomain;
    label: string;
    exp: number;
    trained: number;
    payMult: number;
    payBonusPct: number;
    odds: Record<OutputQualityId, number>;
  }[];
  /** 10 个真实手艺类别矩阵（arts 精确拆分为音乐·声乐与美术·丹青，其余 8 域各自独立）。 */
  craftMatrix?: {
    key: CareerCraftKey;
    label: string;
    fullLabel: string;
    skillDomain: SkillDomain;
    exp: number;
    trained: number;
    payMult: number;
    payBonusPct: number;
    jobCount: number;
    qualifiedCount: number;
    odds: Record<OutputQualityId, number>;
  }[];
  gear: {
    id: string;
    name: string;
    kind: 'tool' | 'vehicle';
    price: number;
    owned: boolean;
    note: string;
    used?: number;
    maintainEvery?: number;
    maintainCost?: number;
    maintainLabel?: string;
    pendingMaintain?: boolean;
  }[];
  jobs: {
    id: string;
    name: string;
    tier: JobTier;
    tierLabel: string;
    domain: SkillDomain;
    domainLabel: string;
    craftKey?: CareerCraftKey;
    craftLabel?: string;
    basePay: number;
    pay: number;
    payPreview?: string;
    directWhale?: DirectWhaleInfo;
    hourlyPay: number;
    minutes: number;
    energyCost?: number;
    payPerEnergy?: number;
    place: string;
    cities?: readonly string[];
    isLocalCityJob?: boolean;
    cityBoostPct?: number;
    cycleBonus?: { shifts: number; bonus: number; windowDays: number; groupKey: string };
    sharedRental?: {
      equipId: string;
      equipName: string;
      equipPrice: number;
      venueName: string;
      fee: number;
      netPay: number;
      ownedPayCompare: number;
      ownedGearBonusAmount: number;
    };
    usingSharedRental?: boolean;
    hasOwnedGearBonus?: boolean;
    ownedGearBonus?: number;
    materialCost: number;
    outputName: string;
    qualified: boolean;
    nearUnlock?: boolean;
    statusBucket?: 'qualified' | 'near' | 'goal';
    unlockDistance?: number;
    requirements?: {
      kind: 'place' | 'cert' | 'equip' | 'maintain' | 'days' | 'knowledge' | 'injury' | 'funds';
      label: string;
      current: string;
      required: string;
      met: boolean;
      gap: number;
      near: boolean;
    }[];
    missing: string[];
  }[];
  recipes: {
    id: string;
    name: string;
    tier: 'simple' | 'chef' | 'feast';
    festivalIds?: readonly string[];
    cityTag?: '兰州' | '北京' | '杭州' | '成都' | '广州';
    unlocked: boolean;
    lockReason: string;
    canCook: boolean;
    foodGain: number;
    funGain: number;
    energyGain: number;
    fuelCost: number;
    minutes: number;
    suggestedPrice: number;
    ingredients: RecipeEvalResult['ingredients'];
    missingLabels: string[];
    note: string;
    source?: string;
  }[];
  /** 未来 14 天将开放、但当前窗口未激活的节庆限定菜（只读备料预告，不混入 recipes 可做数）。 */
  upcomingFestivalRecipes?: FestivalRecipePreviewItem[];
  upcomingFestivalRecipeCount?: number;
  /** 按所有节日归属排列；跨节菜在每个适用节日出现一次。 */
  festivalAtlas?: FestivalAtlasSummary;
  /** 保留旧版按主节庆分组的只读快照。 */
  allFestivalRecipes?: FestivalRecipeGroup[];
  workbench: {
    id: string;
    station: WorkbenchStation;
    stationLabel: string;
    domain: SkillDomain;
    name: string;
    unlocked: boolean;
    lockReason: string;
    canCraft: boolean;
    materialCost: number;
    energyCost: number;
    minutes: number;
    suggestedPrice: number;
    stallCategory: string;
    hasSelfUse: boolean;
    portable: boolean;
    displayableInCabinet: boolean;
    effectSummary: string;
    moodDelta?: Partial<Record<'cozy' | 'focus' | 'pride' | 'fatigue' | 'gloom', number>>;
    buff?: { slot: ItemBuffSlot; durationHours: number; summary: string };
    ingredients: RecipeEvalResult['ingredients'];
    missingLabels: string[];
    note: string;
    source?: string;
  }[];
  pantrySummary: { itemId: string; name: string; qty: number; kind: string; quality?: OutputQualityId; qualityLabel?: string }[];
  cookedDishes: CookedDishItem[];
  workOutputs: UiWorkOutputItem[];
  activeItemBuffs: Array<ActiveItemBuff & { remainingHours: number }>;
  effectivePassives: {
    decayRelief: number;
    loadRelief: number;
    knowledgeEfficiency: number;
    craftQualityBonus: number;
    caps: { decayRelief: number; loadRelief: number; knowledgeEfficiency: number; craftQualityBonus: number };
  };
  specialties: { id: string; name: string; city: string; category: string; charges: number }[];
  hasLicense: boolean;
}

export function buildCareerOverview(
  state: {
    job: { what: string; id: string; daily: number; certs: string[]; days: number };
    knowledge: number;
    knowledgeSystem?: Pick<KnowledgeSystemState, 'allocated'>;
    homeDecor?: HomeDecorState;
    activeItemBuffs?: ActiveItemBuff[];
    certVerifiedAt?: Record<string, string>;
    certExpiredPendingRenew?: Record<string, { expiredAt: string; fee: number }>;
    skills?: Partial<Record<SkillDomain, number>>;
    trained?: Partial<Record<SkillDomain, number>>;
    gear?: string[];
    equipUsage?: Record<string, number>;
    equipPendingMaintain?: string[];
    conditions?: readonly { id: string }[];
    money?: { ownCash?: number; cash?: number };
    specialties?: { id: string; name: string; city: string; category: string; charges: number }[];
    moodlets?: { kind: 'good' | 'bad'; expiresAt: string }[];
    pantry: PantryItem[];
    cookedDishes?: CookedDishItem[];
    workOutputs?: WorkOutputItem[];
  },
  now: Date = new Date(),
  buffs: {
    certPassBonus?: number;
    qualityLuckBonus?: number;
    equipPriceMult?: number;
    currentCity?: string;
    phase?: 'home' | 'staying' | 'traveling';
    recipes?: readonly (RecipeDef & { modId?: string; nsId?: string })[];
    workbench?: readonly (WorkbenchRecipeDef & { modId?: string; nsId?: string })[];
    jobs?: readonly JobDef[];
    streetFactor?: number;
    extraFurniture?: readonly HomeDecorItemDef[];
    strictHome?: boolean;
    townBuffs?: Record<string, unknown>;
  } = {},
): CareerOverview {
  const ownedCerts = new Set(state.job?.certs ?? []);
  const ownedGear = new Set(state.gear ?? []);
  const know = Math.round((state.knowledge ?? 0) * 10) / 10;
  const nowMs = now.getTime();
  const activeMoods = (state.moodlets ?? []).filter((m) => Date.parse(m.expiresAt) > nowMs);
  const goodMoodCnt = activeMoods.filter((m) => m.kind === 'good').length;
  const badMoodCnt = activeMoods.filter((m) => m.kind === 'bad').length;
  const moodPolarity: 'good' | 'bad' | 'neutral' = goodMoodCnt > badMoodCnt ? 'good' : (badMoodCnt > 0 ? 'bad' : 'neutral');
  const rawPassBonus = Number(buffs.certPassBonus) || 0;
  const clampedPassBonus = Math.max(-0.3, Math.min(0.3, Number.isFinite(rawPassBonus) ? rawPassBonus : 0));
  const certMoodDelta = (moodPolarity === 'good' ? 0.08 : (moodPolarity === 'bad' ? -0.08 : 0)) + clampedPassBonus;

  const activeJobs = buffs.jobs ?? JOBS;
  const certs = CERTS.map((c) => {
    const owned = ownedCerts.has(c.name);
    const verifiedIso = owned ? (state.certVerifiedAt?.[c.name] || '') : '';
    const vMs = verifiedIso ? Date.parse(verifiedIso) : NaN;
    const daysLeft = owned && Number.isFinite(vMs)
      ? Math.max(0, Math.ceil((vMs + 30 * 86_400_000 - nowMs) / 86_400_000))
      : (owned ? 30 : undefined);
    const rawDomKnow = Math.max(0, Number(state.knowledgeSystem?.allocated?.[c.domain] ?? 0));
    const domKnow = Math.floor(rawDomKnow);
    const prepScore = certPrepScore(know, rawDomKnow);
    const quote = certEffectiveQuote(c, rawDomKnow);
    return {
      name: c.name,
      domain: c.domain,
      domainLabel: KNOWLEDGE_DOMAIN_LABEL[c.domain],
      domainKnowledge: domKnow,
      prepScore,
      owned,
      price: quote.price,
      basePrice: quote.basePrice,
      ...(quote.scholarship ? { scholarship: true } : {}),
      need: c.need,
      minutes: c.minutes,
      chancePct: Math.round(calcCertChance(prepScore, c.need, certMoodDelta) * 100),
      unlockJobs: [
        ...activeJobs.filter((j) => j.cert === c.name),
        ...activeJobs.filter((j) => j.cert && j.cert !== c.name && certSatisfies(c.name, j.cert)),
      ].map((j) => j.name),
      ...(owned && verifiedIso ? { verifiedAt: verifiedIso } : {}),
      ...(owned && daysLeft !== undefined ? { daysLeft, warnNeedKnow: prepScore < c.need } : {}),
    };
  });

  const skills = (Object.keys(SKILL_DOMAIN_LABEL) as SkillDomain[]).map((domain) => {
    const exp = Math.round(Number(state.skills?.[domain] ?? 0) * 10) / 10;
    const trained = Math.round(Number(state.trained?.[domain] ?? 0));
    const payMult = skillPayMultiplier(exp);
    return {
      domain,
      label: SKILL_DOMAIN_LABEL[domain],
      exp,
      trained,
      payMult,
      payBonusPct: Math.round((payMult - 1) * 100),
      odds: qualityOdds(exp, { trainedCount: trained, moodPolarity, luckBonus: buffs.qualityLuckBonus }),
    };
  });

  const rawEqMult = Number(buffs.equipPriceMult);
  const eqMult = Number.isFinite(rawEqMult) && rawEqMult > 0 ? Math.max(0.5, Math.min(2.0, rawEqMult)) : 1;
  const equipUsage = state.equipUsage ?? {};
  const pendingMaintainSet = new Set(state.equipPendingMaintain ?? []);
  const gear = EQUIP_CATALOG.map((e) => {
    const mRule = EQUIP_MAINTAIN[e.id];
    return {
      id: e.id,
      name: e.name,
      kind: e.kind,
      price: Math.max(1, Math.round(e.price * eqMult)),
      owned: ownedGear.has(e.id),
      note: e.note,
      ...(mRule ? {
        used: Number(equipUsage[e.id] ?? 0),
        maintainEvery: mRule.every,
        maintainCost: mRule.cost,
        maintainLabel: mRule.label,
        pendingMaintain: pendingMaintainSet.has(e.id),
      } : {}),
    };
  });

  const phaseNow: 'home' | 'staying' | 'traveling' = buffs.phase === 'traveling'
    ? 'traveling'
    : buffs.phase === 'staying'
      ? 'staying'
      : 'home';
  const curCityNow = buffs.currentCity || '兰州';
  const normCurCity = normalizeCityName(curCityNow);
  const townBuffs = buffs.townBuffs ?? {};
  const jobs = activeJobs.map((j) => {
    const missing: string[] = [];
    const requirements: NonNullable<CareerOverview['jobs'][number]['requirements']> = [];
    const sharedRentalSpec = j.equip ? sharedStudioRentalOf(j.equip, j.tier) : null;
    const ownsEquip = j.equip ? ownedGear.has(j.equip) : false;
    const usingSharedRental = Boolean(sharedRentalSpec && !ownsEquip);
    const hasOwnedGearBonus = Boolean(sharedRentalSpec && ownsEquip);
    const placeOk = jobAllowedAt(j, phaseNow, curCityNow);
    const isLocalCityJob = Boolean(j.cities?.length && j.cities.some((ct) => normalizeCityName(ct) === normCurCity));

    if (!placeOk) {
      if (phaseNow === 'traveling') {
        missing.push('在途暂不可接');
        requirements.push({ kind: 'place', label: '接活地点', current: '在途赶路', required: '停驻或居家', met: false, gap: 50, near: false });
      } else if (j.cities?.length && !j.cities.includes(normCurCity)) {
        const reqTxt = `限${j.cities.join('/')}本地`;
        missing.push(reqTxt);
        requirements.push({ kind: 'place', label: '城市限定', current: normCurCity || '当前城市', required: reqTxt, met: false, gap: 50, near: false });
      } else if (phaseNow === 'home') {
        missing.push('外地短活(出门可接)');
        requirements.push({ kind: 'place', label: '接活地点', current: '常驻家', required: '外地停驻', met: false, gap: 40, near: false });
      } else {
        missing.push('仅限常驻家本地');
        requirements.push({ kind: 'place', label: '接活地点', current: '外地旅居', required: '常驻家本地', met: false, gap: 40, near: false });
      }
    }
    if ((j.tier === 'odd' || j.tier === 'skilled') && (state.conditions ?? []).some((c) => c.id === 'injury')) {
      missing.push('身上挂着扭伤，暂不可接体力活');
      requirements.push({ kind: 'injury', label: '身体状况', current: '扭伤中', required: '无扭伤', met: false, gap: 30, near: false });
    }
    const matCost = j.materialCost ?? 0;
    const ownCash = state.money && Number.isFinite(Number(state.money.ownCash)) ? Number(state.money.ownCash) : null;
    if (matCost > 0 && ownCash !== null && ownCash < matCost) {
      missing.push(`自有资金不足（需垫付 ¥${matCost}）`);
      requirements.push({
        kind: 'funds', label: '垫付成本', current: `${Math.floor(ownCash)} 元`,
        required: `¥${matCost}`, met: false, gap: 10, near: false,
      });
    }
    if (j.cert) {
      const certCheck = checkCertRequirement(ownedCerts, j.cert, state.certExpiredPendingRenew);
      const c = certOf(j.cert);
      const rawCDomKnow = c ? Math.max(0, Number(state.knowledgeSystem?.allocated?.[c.domain] ?? 0)) : 0;
      const cPrep = certPrepScore(know, rawCDomKnow);
      const cQuote = c ? certEffectiveQuote(c, rawCDomKnow) : null;
      if (!certCheck.ok) {
        if (certCheck.missing) {
          const prepGap = c ? Math.max(0, Math.ceil(c.need - cPrep)) : 20;
          missing.push(`缺${j.cert}${cQuote ? `(¥${cQuote.price})` : ''}`);
          requirements.push({
            kind: 'cert',
            label: j.cert,
            current: `备考分 ${cPrep}`,
            required: c ? `持证（达标线 ${c.need}，报名 ¥${cQuote?.price ?? c.price}）` : `持有${j.cert}`,
            met: false,
            gap: prepGap,
            near: Boolean(c && prepGap <= 10),
          });
        } else {
          missing.push(`${certCheck.expiredCert}待续期(¥${certCheck.fee})`);
          requirements.push({
            kind: 'cert',
            label: certCheck.expiredCert,
            current: '待续期',
            required: `线上续期 ¥${certCheck.fee}`,
            met: false,
            gap: 2,
            near: true,
          });
        }
      } else {
        requirements.push({ kind: 'cert', label: j.cert, current: '已持有', required: '需持证', met: true, gap: 0, near: false });
      }
    }
    if (j.equip) {
      const eq = findEquip(j.equip);
      const eqName = eq ? eq.name : j.equip;
      if (!ownsEquip && !usingSharedRental) {
        missing.push(`缺${eqName}`);
        requirements.push({
          kind: 'equip',
          label: eqName,
          current: '未购置',
          required: eq ? `自备（¥${Math.max(1, Math.round(eq.price * eqMult))}）` : '自备装备',
          met: false,
          gap: 35,
          near: false,
        });
      } else if (usingSharedRental && sharedRentalSpec) {
        requirements.push({
          kind: 'equip',
          label: eqName,
          current: `共享日租（${sharedRentalSpec.venueName} -¥${sharedRentalSpec.fee}）`,
          required: `买断免租并享 +8%（¥${eq ? Math.max(1, Math.round(eq.price * eqMult)) : 0}）`,
          met: true,
          gap: 3,
          near: true,
        });
      } else {
        requirements.push({
          kind: 'equip',
          label: eqName,
          current: hasOwnedGearBonus ? '已自有（享 +8% 提效）' : '已购置',
          required: '需该器材',
          met: true,
          gap: 0,
          near: false,
        });
      }
    }
    const mKey = jobMaintainKey(j.id, j.equip, state.gear);
    if (!usingSharedRental && mKey && pendingMaintainSet.has(mKey)) {
      const mCost = EQUIP_MAINTAIN[mKey]?.cost ?? 0;
      missing.push(`${equipMaintainName(mKey)}待保养(¥${mCost})`);
      requirements.push({
        kind: 'maintain',
        label: `${equipMaintainName(mKey)}保养`,
        current: '待检修',
        required: `保养费 ¥${mCost}`,
        met: false,
        gap: 2,
        near: true,
      });
    }
    if (j.days) {
      const daysGap = Math.max(0, j.days - state.job.days);
      if (daysGap > 0) {
        missing.push(`需出工满 ${j.days} 天(差 ${daysGap} 天)`);
        requirements.push({
          kind: 'days',
          label: '累计工龄',
          current: `${state.job.days} 天`,
          required: `满 ${j.days} 天`,
          met: false,
          gap: daysGap,
          near: daysGap <= 5,
        });
      } else {
        requirements.push({
          kind: 'days',
          label: '累计工龄',
          current: `${state.job.days} 天`,
          required: `满 ${j.days} 天`,
          met: true,
          gap: 0,
          near: false,
        });
      }
    }
    if (j.knowledgeReq) {
      for (const [kd, need] of Object.entries(j.knowledgeReq)) {
        if (!need || need <= 0) continue;
        const dom = kd as KnowledgeDomain;
        const cur = Math.floor(Number(state.knowledgeSystem?.allocated?.[dom] ?? 0));
        const kGap = Math.max(0, need - cur);
        if (kGap > 0) {
          missing.push(`需${KNOWLEDGE_DOMAIN_LABEL[dom] ?? dom}学识 ${need}(当前 ${cur})`);
          requirements.push({
            kind: 'knowledge',
            label: `${KNOWLEDGE_DOMAIN_LABEL[dom] ?? dom}学识`,
            current: `${cur}`,
            required: `${need}`,
            met: false,
            gap: kGap,
            near: kGap <= 10,
          });
        } else {
          requirements.push({
            kind: 'knowledge',
            label: `${KNOWLEDGE_DOMAIN_LABEL[dom] ?? dom}学识`,
            current: `${cur}`,
            required: `${need}`,
            met: true,
            gap: 0,
            near: false,
          });
        }
      }
    }
    const domainExp = Number(state.skills?.[j.domain] ?? 0);
    const { dailyPay: effPay, gearBonus: ownedGearBonusAmount, ownedGearBonus, netPay, payPreview, cityMult, ownedPayCompare } =
      quoteJobPay(j, domainExp, state.gear ?? [], townBuffs, phaseNow === 'home' ? buffs.streetFactor : 1);
    const streetWorkPct = phaseNow === 'home' && typeof buffs.streetFactor === 'number' && Number.isFinite(buffs.streetFactor)
      ? Math.round((buffs.streetFactor - 1) * 100)
      : 0;
    const directWhale = directWhaleForJob(j, phaseNow === 'home' ? { townBuffs, streetWorkPct } : undefined);
    const hourlyPay = Math.max(1, Math.round(effPay / Math.max(0.5, j.minutes / 60)));
    const energyCost = Math.max(1, Math.round(Number(j.load?.energy) || 1));
    const payPerEnergy = Math.round((effPay / energyCost) * 10) / 10;
    const outSpec = jobOutputOf(j.id);
    const cSpec = jobCycleSpecOf(j);
    const craft = jobCraftCategory(j);
    const cityBoostPct = cityMult > 1 ? Math.round((cityMult - 1) * 100) : 0;
    const placeLabel = j.cities?.length
      ? `${j.cities.join('/')}限定`
      : (j.place === 'anywhere' ? '随地可接' : j.place === 'destination' ? '外地短活' : '本地');

    const qualified = missing.length === 0;
    const unmetReqs = requirements.filter((rq) => !rq.met);
    const nearByGap = !qualified && unmetReqs.length > 0 && unmetReqs.every((rq) => rq.near);
    const nearUnlock = nearByGap || (qualified && usingSharedRental);
    const statusBucket: 'qualified' | 'near' | 'goal' = qualified ? 'qualified' : (nearByGap ? 'near' : 'goal');
    const unlockDistance = qualified
      ? (usingSharedRental ? 1 : 0)
      : unmetReqs.reduce((acc, rq) => acc + rq.gap, 0) + unmetReqs.length * 5;
    const eqInfo = j.equip ? findEquip(j.equip) : null;

    return {
      id: j.id,
      name: j.name,
      tier: j.tier,
      tierLabel: TIER_LABEL[j.tier],
      domain: j.domain,
      domainLabel: SKILL_DOMAIN_LABEL[j.domain] ?? j.domain,
      craftKey: craft.key,
      craftLabel: craft.fullLabel,
      basePay: j.pay,
      pay: effPay,
      payPreview,
      directWhale,
      hourlyPay,
      minutes: j.minutes,
      energyCost,
      payPerEnergy,
      place: placeLabel,
      ...(j.cities?.length ? { cities: j.cities } : {}),
      isLocalCityJob,
      cityBoostPct,
      ...(cSpec ? { cycleBonus: { shifts: cSpec.cycleShifts, bonus: cSpec.bonusAmount, windowDays: cSpec.windowDays, groupKey: cSpec.groupKey } } : {}),
      ...(sharedRentalSpec ? {
        sharedRental: {
          equipId: sharedRentalSpec.equipId,
          equipName: eqInfo?.name ?? sharedRentalSpec.equipId,
          equipPrice: eqInfo ? Math.max(1, Math.round(eqInfo.price * eqMult)) : 0,
          venueName: sharedRentalSpec.venueName,
          fee: sharedRentalSpec.fee,
          netPay,
          ownedPayCompare,
          ownedGearBonusAmount,
        },
      } : {}),
      ...(usingSharedRental ? { usingSharedRental: true } : {}),
      ...(hasOwnedGearBonus ? { hasOwnedGearBonus: true, ownedGearBonus } : {}),
      materialCost: j.materialCost ?? 0,
      outputName: outSpec?.name ?? '',
      qualified,
      nearUnlock,
      statusBucket,
      unlockDistance,
      requirements,
      missing,
    };
  });

  const skillByDomain = new Map(skills.map((sk) => [sk.domain, sk]));
  const craftMatrix = CAREER_CRAFT_ORDER.map((key) => {
    const meta = CAREER_CRAFT_META[key];
    const sk = skillByDomain.get(meta.skillDomain);
    const matching = jobs.filter((jb) => jb.craftKey === key);
    return {
      key,
      label: meta.label,
      fullLabel: meta.fullLabel,
      skillDomain: meta.skillDomain,
      exp: sk?.exp ?? 0,
      trained: sk?.trained ?? 0,
      payMult: sk?.payMult ?? 1,
      payBonusPct: sk?.payBonusPct ?? 0,
      jobCount: matching.length,
      qualifiedCount: matching.filter((jb) => jb.qualified).length,
      odds: sk?.odds ?? qualityOdds(0, { trainedCount: 0, moodPolarity, luckBonus: buffs.qualityLuckBonus }),
    };
  });

  const recipes = evaluateAllRecipes(state, buffs.recipes ?? RECIPES).map((ev) => {
    const modId = (ev.recipe as { modId?: string }).modId;
    return {
      id: ev.recipe.id,
      name: ev.recipe.name,
      tier: ev.recipe.tier,
      ...(ev.recipe.cuisineId ? { cuisineId: ev.recipe.cuisineId } : {}),
      ...(ev.recipe.festivalIds?.length ? { festivalIds: ev.recipe.festivalIds } : {}),
      ...(ev.recipe.cityTag ? { cityTag: ev.recipe.cityTag } : {}),
      unlocked: ev.unlocked,
      lockReason: ev.lockReason,
      canCook: ev.canCook,
      foodGain: ev.recipe.foodGain,
      funGain: ev.recipe.funGain,
      energyGain: ev.recipe.energyGain ?? 0,
      fuelCost: ev.recipe.fuelCost,
      minutes: ev.recipe.minutes,
      suggestedPrice: ev.recipe.suggestedPrice,
      ingredients: ev.ingredients,
      missingLabels: ev.missingLabels,
      note: ev.recipe.note,
      effectSummary: formatMainMealPreview(ev.recipe),
      clearsBadMood: ev.recipe.tier === 'feast',
      mainMealSlot: true,
      ...(modId ? { source: `mod:${modId}` } : {}),
    };
  });

  const workbench = evaluateAllWorkbenchRecipes(state, buffs.workbench ?? WORKBENCH_RECIPES).map((ev) => {
    const eff = ev.recipe.effect;
    const modId = (ev.recipe as { modId?: string }).modId;
    return {
      id: ev.recipe.id,
      station: ev.recipe.station,
      stationLabel: ev.recipe.stationLabel,
      domain: ev.recipe.domain,
      name: ev.recipe.name,
      unlocked: ev.unlocked,
      lockReason: ev.lockReason,
      canCraft: ev.canCraft,
      materialCost: ev.recipe.materialCost,
      energyCost: ev.recipe.energyCost,
      minutes: ev.recipe.minutes,
      suggestedPrice: ev.recipe.suggestedPrice,
      stallCategory: ev.recipe.stallCategory,
      hasSelfUse: Boolean(ev.recipe.selfUse || eff),
      portable: Boolean(eff?.portable),
      displayableInCabinet: Boolean(eff?.displayableInCabinet),
      effectSummary: eff ? formatEffectSummary(eff) : '',
      ...(eff ? { moodDelta: eff.moodDelta } : {}),
      ...(eff?.buff ? { buff: { slot: eff.buff.slot, durationHours: eff.buff.durationHours, summary: eff.buff.summary } } : {}),
      ingredients: ev.ingredients,
      missingLabels: ev.missingLabels,
      note: ev.recipe.note,
      ...(modId ? { source: `mod:${modId}` } : {}),
    };
  });

  const effectiveAtHome = buffs.strictHome ?? (buffs.phase !== 'staying' && buffs.phase !== 'traveling');
  const effPassives = computeEffectivePassives(
    state.homeDecor,
    state.activeItemBuffs,
    nowMs,
    buffs.extraFurniture,
    { atHome: effectiveAtHome, activeMealBuff: (state as { activeMealBuff?: ActiveMealBuff | null }).activeMealBuff },
  );
  const activeItemBuffs = effPassives.activeBuffs.map((b) => ({
    ...b,
    remainingHours: Math.max(0.1, Math.round(((b.expiresAtMs - nowMs) / 3_600_000) * 10) / 10),
  }));

  const pantryMap = new Map<string, { itemId: string; name: string; qty: number; kind: string; quality?: OutputQualityId; qualityLabel?: string }>();
  for (const p of state.pantry) {
    if (p.qty <= 0) continue;
    const inf = inferIngredientId(p.name, p.itemId);
    const id = p.itemId || inf.itemId;
    // 老档无品质与显式 common 严格分列，不做合并洗档。
    const key = `${id}|${p.quality ?? ''}`;
    const cur = pantryMap.get(key);
    if (cur) cur.qty += p.qty;
    else pantryMap.set(key, {
      itemId: id,
      name: p.name,
      qty: p.qty,
      kind: p.kind || inf.kind,
      ...(p.quality ? { quality: p.quality, qualityLabel: p.qualityLabel ?? OUTPUT_QUALITY_META[p.quality].label } : {}),
    });
  }

  return {
    currentJob: {
      id: state.job.id,
      what: state.job.what,
      daily: state.job.daily,
      days: state.job.days,
      certs: [...state.job.certs],
    },
    knowledge: know,
    certs,
    skills,
    craftMatrix,
    gear,
    jobs,
    recipes,
    pantrySummary: [...pantryMap.values()],
    cookedDishes: [...(state.cookedDishes ?? [])],
    workOutputs: [...(state.workOutputs ?? [])].reverse().map((wo) => enrichWorkOutputForUi(wo, buffs.workbench ?? WORKBENCH_RECIPES)),
    activeItemBuffs,
    effectivePassives: {
      decayRelief: effPassives.decayRelief,
      loadRelief: effPassives.loadRelief,
      knowledgeEfficiency: effPassives.knowledgeEfficiency,
      craftQualityBonus: effPassives.craftQualityBonus,
      caps: {
        decayRelief: effPassives.caps.decayRelief,
        loadRelief: effPassives.caps.loadRelief,
        knowledgeEfficiency: effPassives.caps.knowledgeEfficiency,
        craftQualityBonus: effPassives.caps.craftQualityBonus,
      },
    },
    hasLicense: ownedCerts.has('驾照'),
    workbench,
    specialties: [...(state.specialties ?? [])].map((x) => ({
      id: x.id,
      name: x.name,
      city: x.city,
      category: x.category,
      charges: x.charges,
    })),
  };
}
