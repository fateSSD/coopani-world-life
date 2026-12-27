/**
 * 一期演进 · 11 菜系体系（「1 主修 + 1 辅修」双轨专精、33 道分级菜谱与两级扁平渐进披露）。
 *
 * 设计约束：
 *   - 严格对应三大风味族（滋补炖煮族 / 烟火热炒族 / 精致风情族），共 11 个菜系 × 3 档 = 33 道；
 *   - 与本体既有 `RECIPES`（45 道）严格隔离，仅在 DLC 启用且非冻结态时动态并入可用菜谱池；
 *   - 全部 `ingredients.anyOf` 仅引用 `src/farm.ts` 与 `src/ranch.ts` 真实存在的原料 ID；
 *   - 严禁写入「芦花塘」等历史旧地名，严守不吃鲸鱼/珍稀水产底线（仅使用常规淡水鱼与禽畜果蔬）。
 */

import {
  defaultDlcEstateState,
  isDlcEstateFrozen,
  type DlcEstateState,
} from './dlc-estate.ts';
import type { MealFlavorFamily } from './item-effects.ts';

const FLAVOR_FAMILY_LABEL: Record<MealFlavorFamily, string> = {
  nourishing_stew: '滋补炖煮族',
  wok_hearty: '烟火热炒族',
  artisan_feast: '精致风情族',
};
import {
  evaluateRecipe,
  formatMainMealPreview,
  type RecipeDef,
  type RecipeEvalResult,
  type RecipeHostState,
} from './recipes.ts';
import { debitWallet, reconcileExternalCashMutation } from './wallet.ts';

export type CuisineId =
  | 'cantonese'
  | 'fujian'
  | 'huaiyang'
  | 'sichuan'
  | 'hunan'
  | 'shandong'
  | 'korean'
  | 'japanese'
  | 'french'
  | 'italian'
  | 'southeast_asian';

export interface CuisineDef {
  id: CuisineId;
  name: string;
  aliases: readonly string[];
  flavorFamily: MealFlavorFamily;
  specialtyNote: string;
}

export const CUISINES: readonly CuisineDef[] = [
  // 滋补炖煮族（3 系）
  {
    id: 'cantonese',
    name: '粤菜',
    aliases: ['广东菜', '广府菜', '粤式', 'cantonese'],
    flavorFamily: 'nourishing_stew',
    specialtyNote: '讲究本味鲜甜与老火靓汤，擅长清蒸河鲜与滋补慢炖。',
  },
  {
    id: 'fujian',
    name: '闽菜',
    aliases: ['福建菜', '闽南菜', '闽式', 'fujian'],
    flavorFamily: 'nourishing_stew',
    specialtyNote: '清鲜醇厚、重高汤煨炖，擅用菌菇、鲜禽与温润瓜果入汤。',
  },
  {
    id: 'huaiyang',
    name: '淮扬菜',
    aliases: ['江浙菜', '扬州菜', '淮扬', 'huaiyang'],
    flavorFamily: 'nourishing_stew',
    specialtyNote: '刀工细腻、汤清味浓，擅长水乡莲藕、河虾与文火细炖。',
  },
  // 烟火热炒族（4 系）
  {
    id: 'sichuan',
    name: '川菜',
    aliases: ['四川菜', '川味', '川式', 'sichuan'],
    flavorFamily: 'wok_hearty',
    specialtyNote: '麻辣鲜香、烟火十足，极适合旺火快炒与热辣锅菜。',
  },
  {
    id: 'hunan',
    name: '湘菜',
    aliases: ['湖南菜', '湘味', '湘式', 'hunan'],
    flavorFamily: 'wok_hearty',
    specialtyNote: '香辣浓烈、下饭劲足，擅长小炒肉菜与酸辣醒神鲜鱼。',
  },
  {
    id: 'shandong',
    name: '鲁菜',
    aliases: ['山东菜', '齐鲁菜', '鲁味', 'shandong'],
    flavorFamily: 'wok_hearty',
    specialtyNote: '爆炒酱烧功底扎实，重葱油焦香与大气待客硬菜。',
  },
  {
    id: 'korean',
    name: '韩料',
    aliases: ['韩国菜', '韩式料理', '韩式烤肉', 'korean'],
    flavorFamily: 'wok_hearty',
    specialtyNote: '酱香甜辣兼备，擅长热石锅拌饭、牛骨浓汤与炙烤肥牛。',
  },
  // 精致风情族（4 系）
  {
    id: 'japanese',
    name: '日料',
    aliases: ['日本料理', '和食', '日式', 'japanese'],
    flavorFamily: 'artisan_feast',
    specialtyNote: '顺应四时风物，讲究出汁温润、细腻蒸蛋与照烧匠心。',
  },
  {
    id: 'french',
    name: '法餐',
    aliases: ['法式料理', '法国菜', '法式', 'french'],
    flavorFamily: 'artisan_feast',
    specialtyNote: '奶油香草慢煮与果味烘烤见长，兼顾仪式感与精细火候。',
  },
  {
    id: 'italian',
    name: '意餐',
    aliases: ['意大利菜', '意式料理', '意式', 'italian'],
    flavorFamily: 'artisan_feast',
    specialtyNote: '橄榄清香、番茄罗勒与手工面点牧场乳酪相映成趣。',
  },
  {
    id: 'southeast_asian',
    name: '东南亚菜',
    aliases: ['南洋菜', '泰式', '越式', '东南亚', 'southeast_asian'],
    flavorFamily: 'artisan_feast',
    specialtyNote: '薄荷酸甜与辛香撞出清爽层次，擅长果香慢炖与米面轻食。',
  },
];

export const RESPEC_CUISINE_COST = 30;
export const RESPEC_COOLDOWN_DAYS = 7;
export const SECONDARY_FEAST_MASTERY_REQ = 30;
export const CROSS_CUISINE_EXQUISITE_CAP = 0.15;

export const DLC_CUISINE_RECIPES: readonly RecipeDef[] = [
  // ---- 1. 粤菜（cantonese）----
  {
    id: 'cui_yue_greens',
    cuisineId: 'cantonese',
    name: '白灼脆心菜薹',
    aliases: ['白灼青菜', '广式灼时蔬'],
    tier: 'simple',
    minutes: 18,
    fuelCost: 2,
    foodGain: 34,
    funGain: 9,
    suggestedPrice: 16,
    ingredients: [
      { label: '绿叶时蔬', anyOf: ['bokchoy', 'spinach', 'cabbage'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '淋上豉油热葱油的翠绿菜心脆甜清口',
    note: '粤菜家常简食，清鲜解腻。',
  },
  {
    id: 'cui_yue_chicken',
    cuisineId: 'cantonese',
    name: '广式沙姜焖嫩鸡',
    aliases: ['广式焖鸡', '沙姜鸡煲'],
    tier: 'chef',
    minutes: 50,
    fuelCost: 4,
    foodGain: 58,
    funGain: 16,
    energyGain: 4,
    suggestedPrice: 42,
    ingredients: [
      { label: '土鸡肉', anyOf: ['chicken_meat'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
    ],
    moodText: '砂锅揭盖那一刻，鸡皮弹润肉汁饱满，满屋生津',
    note: '粤菜招牌，主辅修粤菜即可解锁。',
  },
  {
    id: 'cui_yue_steamed_fish',
    cuisineId: 'cantonese',
    name: '豉油葱丝蒸肥鳜',
    aliases: ['粤式清蒸鱼', '广式蒸鳜鱼'],
    tier: 'feast',
    minutes: 58,
    fuelCost: 5,
    foodGain: 70,
    funGain: 23,
    energyGain: 7,
    suggestedPrice: 72,
    ingredients: [
      { label: '肥鳜鱼或塘养鲜鱼', anyOf: ['mandarin_fish', 'fresh_fish'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
    ],
    moodText: '鱼肉雪白如蒜瓣，一点甜鲜豉油衬出极致河鲜',
    note: '粤菜宴席压轴硬菜，滋补安眠长效主菜。',
  },

  // ---- 2. 闽菜（fujian）----
  {
    id: 'cui_min_soup',
    cuisineId: 'fujian',
    name: '闽南双冬菌菇清汤',
    aliases: ['双冬菌汤', '闽南冬瓜汤'],
    tier: 'simple',
    minutes: 25,
    fuelCost: 2,
    foodGain: 36,
    funGain: 10,
    suggestedPrice: 18,
    ingredients: [
      { label: '粉皮冬瓜', anyOf: ['winter_melon'], qty: 1 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
    ],
    moodText: '清澈甘润的冬瓜香菇热汤，喝完胃里十分舒展',
    note: '闽菜家常汤膳，平价润燥。',
  },
  {
    id: 'cui_min_duck',
    cuisineId: 'fujian',
    name: '四物慢煨老鸭盅',
    aliases: ['闽式老鸭汤', '慢煨鸭盅'],
    tier: 'chef',
    minutes: 55,
    fuelCost: 4,
    foodGain: 56,
    funGain: 16,
    energyGain: 5,
    suggestedPrice: 44,
    ingredients: [
      { label: '冷鲜鸭胸肉', anyOf: ['duck_meat'], qty: 1 },
      { label: '浅滩嫩莲藕', anyOf: ['lotus'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '汤头清亮回甘，鸭肉煨得一抿脱骨',
    note: '闽菜招牌炖汤，兼顾回精力。',
  },
  {
    id: 'cui_min_pigeon',
    cuisineId: 'fujian',
    name: '山珍白鸽文火佛跳坛',
    aliases: ['山珍炖鸽', '闽式煨汤坛'],
    tier: 'feast',
    minutes: 68,
    fuelCost: 5,
    foodGain: 68,
    funGain: 22,
    energyGain: 9,
    suggestedPrice: 78,
    ingredients: [
      { label: '冷鲜老鸽食材', anyOf: ['pigeon_meat'], qty: 1 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
      { label: '竹笋茭白或嫩莲藕', anyOf: ['wild_rice_stem', 'lotus'], qty: 1 },
    ],
    moodText: '开坛瞬间的复合山珍鲜香，把一整周的辛劳都化开了',
    note: '闽菜顶级宴席汤坛，滋味绵厚。',
  },

  // ---- 3. 淮扬菜（huaiyang）----
  {
    id: 'cui_hy_lotus',
    cuisineId: 'huaiyang',
    name: '桂花糯米甜藕片',
    aliases: ['桂花糯米藕', '淮扬甜藕'],
    tier: 'simple',
    minutes: 30,
    fuelCost: 2,
    foodGain: 38,
    funGain: 12,
    suggestedPrice: 22,
    ingredients: [
      { label: '浅滩嫩莲藕', anyOf: ['lotus'], qty: 1 },
      { label: '水乡稻谷', anyOf: ['rice'], qty: 1 },
      { label: '洋甘菊与桂花', anyOf: ['chamomile'], qty: 1 },
    ],
    moodText: '红亮拉丝的桂花蜜汁淋在糯米藕上，甜而不腻',
    note: '淮扬水乡冷热皆宜的入门甜菜。',
  },
  {
    id: 'cui_hy_shrimp',
    cuisineId: 'huaiyang',
    name: '清炖嫩豆腐烩河虾',
    aliases: ['烩青虾豆腐', '淮扬虾仁豆腐'],
    tier: 'chef',
    minutes: 45,
    fuelCost: 3,
    foodGain: 54,
    funGain: 17,
    energyGain: 4,
    suggestedPrice: 44,
    ingredients: [
      { label: '鲜青虾', anyOf: ['river_shrimp'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '白玉般的豆腐托着红亮弹牙河虾，勺勺清鲜',
    note: '淮扬菜招牌鲜烩菜。',
  },
  {
    id: 'cui_hy_lionhead',
    cuisineId: 'huaiyang',
    name: '清汤蟹粉意狮子头',
    aliases: ['清炖狮子头', '淮扬狮子头'],
    tier: 'feast',
    minutes: 65,
    fuelCost: 5,
    foodGain: 72,
    funGain: 23,
    energyGain: 7,
    suggestedPrice: 74,
    ingredients: [
      { label: '冷鲜五花排骨', anyOf: ['pork'], qty: 1 },
      { label: '青壳鸭蛋', anyOf: ['duck_egg'], qty: 1 },
      { label: '黄心大白菜', anyOf: ['cabbage'], qty: 1 },
    ],
    moodText: '细切粗斩的大肉丸松软流鲜，青菜汤底澄澈如水',
    note: '淮扬菜宴席代表大菜，入口即化。',
  },

  // ---- 4. 川菜（sichuan）----
  {
    id: 'cui_chuan_potato',
    cuisineId: 'sichuan',
    name: '川香干煸土豆丝',
    aliases: ['川香土豆', '炝炒土豆丝'],
    tier: 'simple',
    minutes: 20,
    fuelCost: 2,
    foodGain: 36,
    funGain: 10,
    suggestedPrice: 16,
    ingredients: [
      { label: '黄心土豆', anyOf: ['potato'], qty: 1 },
      { label: '紫皮长茄与辣椒', anyOf: ['eggplant'], qty: 1 },
    ],
    moodText: '锅气噼啪作响，香脆焦边的土豆格外开胃',
    note: '川菜家常菜，零门槛旺火快炒。',
  },
  {
    id: 'cui_chuan_pork',
    cuisineId: 'sichuan',
    name: '蒜苗回锅五花肉',
    aliases: ['回锅肉', '川味回锅肉'],
    tier: 'chef',
    minutes: 45,
    fuelCost: 3,
    foodGain: 60,
    funGain: 18,
    energyGain: 3,
    suggestedPrice: 42,
    ingredients: [
      { label: '冷鲜五花排骨', anyOf: ['pork'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
    ],
    moodText: '五花卷出漂亮的灯盏窝，蒜香酱香直往米饭里钻',
    note: '川菜招牌下饭王，烟火气拉满。',
  },
  {
    id: 'cui_chuan_boiled_fish',
    cuisineId: 'sichuan',
    name: '沸腾红油水煮嫩鲜鱼',
    aliases: ['水煮鱼', '川味水煮鲜鱼'],
    tier: 'feast',
    minutes: 58,
    fuelCost: 5,
    foodGain: 70,
    funGain: 24,
    energyGain: 6,
    suggestedPrice: 68,
    ingredients: [
      { label: '肥青鱼或塘养鲜鱼', anyOf: ['black_carp', 'fresh_fish'], qty: 1 },
      { label: '黄心大白菜', anyOf: ['cabbage'], qty: 1 },
      { label: '金粒黄豆', anyOf: ['soybean'], qty: 1 },
    ],
    moodText: '热油泼出滚烫椒香，滑嫩鱼片烫得全身冒细汗超解压',
    note: '川菜宴席大菜，热辣耐扛加成突出。',
  },

  // ---- 5. 湘菜（hunan）----
  {
    id: 'cui_xiang_eggplant',
    cuisineId: 'hunan',
    name: '青椒擂碎烧长茄',
    aliases: ['擂椒茄子', '湘味烧茄子'],
    tier: 'simple',
    minutes: 22,
    fuelCost: 2,
    foodGain: 37,
    funGain: 11,
    suggestedPrice: 17,
    ingredients: [
      { label: '紫皮长茄与辣椒', anyOf: ['eggplant'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '炭香虎皮青椒配软糯长茄一拌，不知不觉多添一碗饭',
    note: '湘菜家常下饭小菜。',
  },
  {
    id: 'cui_xiang_stir_beef',
    cuisineId: 'hunan',
    name: '旺火香辣小炒黄牛肉',
    aliases: ['小炒黄牛肉', '湘味小炒牛肉'],
    tier: 'chef',
    minutes: 40,
    fuelCost: 3,
    foodGain: 58,
    funGain: 17,
    energyGain: 4,
    suggestedPrice: 46,
    ingredients: [
      { label: '精选牛肉', anyOf: ['beef'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
      { label: '水润白萝卜', anyOf: ['radish'], qty: 1 },
    ],
    moodText: '30 秒断生的嫩牛肉裹满辣香肉汁，吃得通体痛快',
    note: '湘菜馆头牌招牌小炒。',
  },
  {
    id: 'cui_xiang_fish_pot',
    cuisineId: 'hunan',
    name: '剁椒紫苏焖大鱼锅',
    aliases: ['剁椒鱼锅', '紫苏焖鲜鱼'],
    tier: 'feast',
    minutes: 60,
    fuelCost: 5,
    foodGain: 70,
    funGain: 23,
    energyGain: 6,
    suggestedPrice: 66,
    ingredients: [
      { label: '肥青鱼或塘养鲜鱼', anyOf: ['black_carp', 'fresh_fish'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
      { label: '水乡稻谷', anyOf: ['rice'], qty: 1 },
    ],
    moodText: '红亮剁椒与罗勒香气融进鱼汤，拌饭能连吃两大碗',
    note: '湘菜宴席大锅硬菜。',
  },

  // ---- 6. 鲁菜（shandong）----
  {
    id: 'cui_lu_scallion_egg',
    cuisineId: 'shandong',
    name: '大葱爆炒黄金蛋',
    aliases: ['大葱炒蛋', '鲁味葱爆蛋'],
    tier: 'simple',
    minutes: 18,
    fuelCost: 2,
    foodGain: 35,
    funGain: 9,
    suggestedPrice: 15,
    ingredients: [
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 2 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '蓬松金黄的葱爆鸡蛋端上桌，朴实浓香',
    note: '鲁菜家常快手小炒。',
  },
  {
    id: 'cui_lu_braised_pork',
    cuisineId: 'shandong',
    name: '浓酱把子五花排骨锅',
    aliases: ['把子肉排骨', '鲁式酱排骨'],
    tier: 'chef',
    minutes: 55,
    fuelCost: 4,
    foodGain: 62,
    funGain: 16,
    energyGain: 4,
    suggestedPrice: 44,
    ingredients: [
      { label: '冷鲜五花排骨', anyOf: ['pork'], qty: 1 },
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 1 },
      { label: '水润白萝卜', anyOf: ['radish'], qty: 1 },
    ],
    moodText: '枣红浓汁咕嘟炖透，连吸满汤汁的虎皮蛋都香透了',
    note: '鲁菜招牌酱烧硬菜。',
  },
  {
    id: 'cui_lu_sweet_carp',
    cuisineId: 'shandong',
    name: '糖醋琥珀松鼠鲜鲤',
    aliases: ['糖醋鲜鱼', '琥珀鱼'],
    tier: 'feast',
    minutes: 62,
    fuelCost: 5,
    foodGain: 68,
    funGain: 24,
    energyGain: 5,
    suggestedPrice: 68,
    ingredients: [
      { label: '鲜鲫鱼或塘养鲜鱼', anyOf: ['crucian_fish', 'fresh_fish'], qty: 1 },
      { label: '沙瓤西红柿', anyOf: ['tomato'], qty: 1 },
      { label: '百花蜜', anyOf: ['honey'], qty: 1 },
    ],
    moodText: '外酥里嫩裹满琥珀酸甜汁，喜庆得像逢年过节',
    note: '鲁菜宴席传统大菜。',
  },

  // ---- 7. 韩料（korean）----
  {
    id: 'cui_kr_bibimbap',
    cuisineId: 'korean',
    name: '热石锅时蔬拌饭',
    aliases: ['石锅拌饭', '韩式拌饭'],
    tier: 'simple',
    minutes: 25,
    fuelCost: 2,
    foodGain: 40,
    funGain: 12,
    suggestedPrice: 22,
    ingredients: [
      { label: '水乡稻谷', anyOf: ['rice'], qty: 1 },
      { label: '脆甜菠菜', anyOf: ['spinach'], qty: 1 },
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 1 },
    ],
    moodText: '锅底焦香酥脆的锅巴拌开溏心蛋，热腾腾超满足',
    note: '韩料家常人气主食，一碗顶半天。',
  },
  {
    id: 'cui_kr_radish_beef',
    cuisineId: 'korean',
    name: '安东酱烧萝卜牛腩锅',
    aliases: ['韩式炖牛腩', '甜辣牛肉锅'],
    tier: 'chef',
    minutes: 50,
    fuelCost: 4,
    foodGain: 60,
    funGain: 17,
    energyGain: 4,
    suggestedPrice: 46,
    ingredients: [
      { label: '精选牛肉', anyOf: ['beef'], qty: 1 },
      { label: '水润白萝卜', anyOf: ['radish'], qty: 1 },
      { label: '冰糖翠冠梨', anyOf: ['pear'], qty: 1 },
    ],
    moodText: '鲜梨磨汁腌出的牛肉软嫩微甜，热汤配白饭一绝',
    note: '韩料招牌肉锅，用梨汁提嫩。',
  },
  {
    id: 'cui_kr_bbq_feast',
    cuisineId: 'korean',
    name: '炭烤雪花牛排配蜂蜜梨糕',
    aliases: ['韩式烤牛排', '炭火烤肉宴'],
    tier: 'feast',
    minutes: 60,
    fuelCost: 5,
    foodGain: 72,
    funGain: 25,
    energyGain: 7,
    suggestedPrice: 76,
    ingredients: [
      { label: '精选牛肉', anyOf: ['beef'], qty: 1 },
      { label: '冰糖翠冠梨', anyOf: ['pear'], qty: 1 },
      { label: '百花蜜', anyOf: ['honey'], qty: 1 },
    ],
    moodText: '滋滋冒油的炭烤牛排卷生菜，一口下去烟火欢聚感拉满',
    note: '韩料宴席炙烤硬菜。',
  },

  // ---- 8. 日料（japanese）----
  {
    id: 'cui_jp_tamago',
    cuisineId: 'japanese',
    name: '高汤溏心厚蛋烧',
    aliases: ['厚蛋烧', '玉子烧'],
    tier: 'simple',
    minutes: 20,
    fuelCost: 2,
    foodGain: 33,
    funGain: 12,
    suggestedPrice: 18,
    ingredients: [
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 2 },
      { label: '百花蜜', anyOf: ['honey'], qty: 1 },
    ],
    moodText: '层层卷起绵软湿润的厚蛋烧，咬下去带着暖意',
    note: '日料入门温润小食。',
  },
  {
    id: 'cui_jp_teriyaki_chicken',
    cuisineId: 'japanese',
    name: '照烧蜜汁嫩鸡定食',
    aliases: ['照烧鸡排饭', '日式照烧鸡'],
    tier: 'chef',
    minutes: 45,
    fuelCost: 3,
    foodGain: 56,
    funGain: 18,
    energyGain: 3,
    suggestedPrice: 44,
    ingredients: [
      { label: '土鸡肉', anyOf: ['chicken_meat'], qty: 1 },
      { label: '水乡稻谷', anyOf: ['rice'], qty: 1 },
      { label: '百花蜜', anyOf: ['honey'], qty: 1 },
    ],
    moodText: '琥珀照烧酱亮晶晶裹着脆皮鸡排，配热白饭超安稳',
    note: '日料招牌定食。',
  },
  {
    id: 'cui_jp_sukiyaki',
    cuisineId: 'japanese',
    name: '和牛风物寿喜烧雅锅',
    aliases: ['寿喜烧', '日式牛肉火锅'],
    tier: 'feast',
    minutes: 60,
    fuelCost: 5,
    foodGain: 68,
    funGain: 26,
    energyGain: 7,
    suggestedPrice: 82,
    ingredients: [
      { label: '精选牛肉', anyOf: ['beef'], qty: 1 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
      { label: '鲜鸡蛋', anyOf: ['egg'], qty: 1 },
    ],
    moodText: '甜咸酱汁里咕嘟冒泡的牛肉香菇，沾蛋液入口太治愈了',
    note: '日料精致雅宴，激发生活爱好兴致火花。',
  },

  // ---- 9. 法餐（french）----
  {
    id: 'cui_fr_pumpkin_veloute',
    cuisineId: 'french',
    name: '法式丝绒南瓜浓汤',
    aliases: ['法式南瓜汤', '奶油南瓜浓汤'],
    tier: 'simple',
    minutes: 25,
    fuelCost: 2,
    foodGain: 35,
    funGain: 13,
    suggestedPrice: 22,
    ingredients: [
      { label: '板栗南瓜', anyOf: ['pumpkin'], qty: 1 },
      { label: '鲜牛奶', anyOf: ['milk'], qty: 1 },
    ],
    moodText: '像金色丝绒般绵密的浓汤，暖香柔滑',
    note: '法餐家常轻食汤品。',
  },
  {
    id: 'cui_fr_fig_duck',
    cuisineId: 'french',
    name: '红果无花果油封鸭胸',
    aliases: ['法式香煎鸭胸', '无花果鸭胸'],
    tier: 'chef',
    minutes: 50,
    fuelCost: 4,
    foodGain: 56,
    funGain: 20,
    energyGain: 4,
    suggestedPrice: 50,
    ingredients: [
      { label: '冷鲜鸭胸肉', anyOf: ['duck_meat'], qty: 1 },
      { label: '蜜汁无花果', anyOf: ['fig'], qty: 1 },
      { label: '葡萄或百花蜜', anyOf: ['grape', 'honey'], qty: 1 },
    ],
    moodText: '微焦鸭皮遇上无花果果泥，酸甜与脂香平衡得恰如其分',
    note: '法餐招牌主菜。',
  },
  {
    id: 'cui_fr_beef_bourguignon',
    cuisineId: 'french',
    name: '法式迷迭香慢炖牛腩盅',
    aliases: ['法式红酒炖牛腩', '慢炖牛肉盅'],
    tier: 'feast',
    minutes: 68,
    fuelCost: 5,
    foodGain: 68,
    funGain: 27,
    energyGain: 7,
    needEquip: 'oven',
    suggestedPrice: 86,
    ingredients: [
      { label: '精选牛肉', anyOf: ['beef'], qty: 1 },
      { label: '脆甜胡萝卜', anyOf: ['carrot'], qty: 1 },
      { label: '葡萄与菌菇', anyOf: ['grape', 'mushroom'], qty: 1 },
    ],
    moodText: '经过窑炉慢火收汁的牛肉闪着琥珀光，像坐在小酒馆窗边',
    note: '法餐宴席大菜（需烤箱），自带灵感雅宴特效。',
  },

  // ---- 10. 意餐（italian）----
  {
    id: 'cui_it_tomato_pasta',
    cuisineId: 'italian',
    name: '罗勒沙瓤番茄意面',
    aliases: ['番茄意面', '罗勒番茄面'],
    tier: 'simple',
    minutes: 25,
    fuelCost: 2,
    foodGain: 38,
    funGain: 12,
    suggestedPrice: 20,
    ingredients: [
      { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '沙瓤西红柿', anyOf: ['tomato'], qty: 1 },
      { label: '香葱与罗勒', anyOf: ['scallion'], qty: 1 },
    ],
    moodText: '酸甜鲜亮的番茄糊挂满弹韧意面，罗勒叶一拌清新迷人',
    note: '意餐家常入门主食。',
  },
  {
    id: 'cui_it_cheese_bake',
    cuisineId: 'italian',
    name: '意式茄汁羊奶酪焗丸',
    aliases: ['茄汁焗牛肉丸', '羊奶酪意面'],
    tier: 'chef',
    minutes: 50,
    fuelCost: 4,
    foodGain: 58,
    funGain: 19,
    energyGain: 4,
    suggestedPrice: 48,
    ingredients: [
      { label: '精选牛肉', anyOf: ['beef'], qty: 1 },
      { label: '鲜羊奶', anyOf: ['goat_milk'], qty: 1 },
      { label: '沙瓤西红柿', anyOf: ['tomato'], qty: 1 },
    ],
    moodText: '拉丝乳酪下藏着弹润多汁牛肉丸，满嘴奶香番茄甜',
    note: '意餐招牌焗烤硬菜。',
  },
  {
    id: 'cui_it_fig_tart',
    cuisineId: 'italian',
    name: '窑烤草莓无花果羊酪披萨',
    aliases: ['水果乳酪披萨', '意式窑烤披萨'],
    tier: 'feast',
    minutes: 58,
    fuelCost: 5,
    foodGain: 62,
    funGain: 28,
    energyGain: 5,
    needEquip: 'oven',
    suggestedPrice: 74,
    ingredients: [
      { label: '黄金冬小麦', anyOf: ['wheat'], qty: 1 },
      { label: '鲜羊奶', anyOf: ['goat_milk'], qty: 1 },
      { label: '蜜汁无花果或草莓', anyOf: ['fig', 'strawberry'], qty: 1 },
    ],
    moodText: '窑炉烘出豹纹饼边，羊酪微咸撞上甜蜜果香绝极了',
    note: '意餐宴席窑烤招牌（需烤箱）。',
  },

  // ---- 11. 东南亚菜（southeast_asian）----
  {
    id: 'cui_sea_mint_noodle',
    cuisineId: 'southeast_asian',
    name: '南洋青柠薄荷捞拌粉',
    aliases: ['南洋捞粉', '青柠薄荷粉'],
    tier: 'simple',
    minutes: 20,
    fuelCost: 2,
    foodGain: 36,
    funGain: 13,
    energyGain: 2,
    suggestedPrice: 19,
    ingredients: [
      { label: '水乡稻谷', anyOf: ['rice'], qty: 1 },
      { label: '清凉薄荷', anyOf: ['mint'], qty: 1 },
      { label: '蜜香小金桔', anyOf: ['kumquat'], qty: 1 },
    ],
    moodText: '清凉薄荷与酸甜金桔汁拌开米粉，闷热烦躁瞬间清空',
    note: '东南亚菜系清凉解暑主食。',
  },
  {
    id: 'cui_sea_shrimp_soup',
    cuisineId: 'southeast_asian',
    name: '南洋金桔香茅青虾汤',
    aliases: ['冬阴青虾汤', '南洋酸辣虾汤'],
    tier: 'chef',
    minutes: 45,
    fuelCost: 4,
    foodGain: 54,
    funGain: 19,
    energyGain: 5,
    suggestedPrice: 46,
    ingredients: [
      { label: '鲜青虾', anyOf: ['river_shrimp'], qty: 1 },
      { label: '蜜香小金桔', anyOf: ['kumquat'], qty: 1 },
      { label: '椴木鲜香菇', anyOf: ['mushroom'], qty: 1 },
    ],
    moodText: '鲜酸辛香的汤头叫醒味蕾，弹牙大青虾一勺一个',
    note: '东南亚菜招牌热汤。',
  },
  {
    id: 'cui_sea_lamb_curry',
    cuisineId: 'southeast_asian',
    name: '南洋奶香慢煨羊腩煲',
    aliases: ['南洋咖喱羊', '奶香羊腩煲'],
    tier: 'feast',
    minutes: 65,
    fuelCost: 5,
    foodGain: 70,
    funGain: 25,
    energyGain: 7,
    suggestedPrice: 78,
    ingredients: [
      { label: '冷鲜精选羊肉', anyOf: ['mutton'], qty: 1 },
      { label: '黄心土豆', anyOf: ['potato'], qty: 1 },
      { label: '鲜牛奶或鲜羊奶', anyOf: ['milk', 'goat_milk'], qty: 1 },
    ],
    moodText: '浓滑奶香裹着土豆吸饱羊肉汤，拌一盘白米饭香到发亮',
    note: '东南亚宴席浓香硬菜。',
  },
];

const RECIPE_CUISINE_BY_ID = new Map<string, CuisineId>(
  DLC_CUISINE_RECIPES.map((r) => [r.id, r.cuisineId as CuisineId]),
);

export function findCuisine(query: string): CuisineDef | null {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return null;
  return CUISINES.find((c) =>
    c.id.toLowerCase() === q
    || c.name.toLowerCase() === q
    || c.aliases.some((a) => a.toLowerCase() === q),
  ) ?? CUISINES.find((c) =>
    c.name.toLowerCase().includes(q)
    || c.aliases.some((a) => a.toLowerCase().includes(q)),
  ) ?? null;
}

export function getRecipeCuisineId(recipe: Pick<RecipeDef, 'id' | 'cuisineId'>): CuisineId | null {
  if (recipe.cuisineId) return recipe.cuisineId;
  return RECIPE_CUISINE_BY_ID.get(recipe.id) ?? null;
}

export function getActiveRecipePool(
  state: { dlcEstate?: DlcEstateState },
  baseRecipes: readonly RecipeDef[],
): readonly RecipeDef[] {
  if (isDlcEstateFrozen(state)) return baseRecipes;
  const existingIds = new Set(baseRecipes.map((r) => r.id));
  const extra = DLC_CUISINE_RECIPES.filter((r) => !existingIds.has(r.id));
  return extra.length ? [...baseRecipes, ...extra] : baseRecipes;
}

export interface CuisineUnlockEval {
  allowed: boolean;
  reason: string;
  isDlcCuisine: boolean;
  isPrimary: boolean;
  isSecondary: boolean;
  isCrossDiscipline: boolean;
  maxExquisiteChance: number;
  qualityBonus: number;
}

export function evaluateCuisineUnlock(
  state: { dlcEstate?: DlcEstateState },
  recipe: Pick<RecipeDef, 'id' | 'name' | 'tier' | 'cuisineId'>,
): CuisineUnlockEval {
  const cId = getRecipeCuisineId(recipe);
  if (!cId) {
    return {
      allowed: true,
      reason: '',
      isDlcCuisine: false,
      isPrimary: false,
      isSecondary: false,
      isCrossDiscipline: false,
      maxExquisiteChance: 1,
      qualityBonus: 0,
    };
  }
  if (isDlcEstateFrozen(state)) {
    return {
      allowed: false,
      reason: '需要启用一期庄园扩展才能烹饪 11 菜系专属菜谱',
      isDlcCuisine: true,
      isPrimary: false,
      isSecondary: false,
      isCrossDiscipline: true,
      maxExquisiteChance: CROSS_CUISINE_EXQUISITE_CAP,
      qualityBonus: 0,
    };
  }
  const cuiState = state.dlcEstate!.cuisines;
  const isPrimary = cuiState.primary === cId;
  const isSecondary = cuiState.secondary === cId;
  const isCrossDiscipline = !isPrimary && !isSecondary;
  const cName = findCuisine(cId)?.name ?? cId;

  if (recipe.tier === 'simple') {
    return {
      allowed: true,
      reason: '',
      isDlcCuisine: true,
      isPrimary,
      isSecondary,
      isCrossDiscipline,
      maxExquisiteChance: isCrossDiscipline ? CROSS_CUISINE_EXQUISITE_CAP : 1,
      qualityBonus: isPrimary ? 0.05 : 0,
    };
  }

  if (recipe.tier === 'chef') {
    if (!isPrimary && !isSecondary) {
      return {
        allowed: false,
        reason: `「${cName}」二档招牌菜需将该系设为「主修」或「辅修」菜系（调 life_cook action="specialize" 选择）`,
        isDlcCuisine: true,
        isPrimary,
        isSecondary,
        isCrossDiscipline: true,
        maxExquisiteChance: CROSS_CUISINE_EXQUISITE_CAP,
        qualityBonus: 0,
      };
    }
    return {
      allowed: true,
      reason: '',
      isDlcCuisine: true,
      isPrimary,
      isSecondary,
      isCrossDiscipline: false,
      maxExquisiteChance: 1,
      qualityBonus: isPrimary ? 0.05 : 0,
    };
  }

  // feast 3 档宴席
  const secMastery = Math.floor(Number(cuiState.masteryExp?.[cId] ?? 0));
  if (isPrimary || (isSecondary && secMastery >= SECONDARY_FEAST_MASTERY_REQ)) {
    return {
      allowed: true,
      reason: '',
      isDlcCuisine: true,
      isPrimary,
      isSecondary,
      isCrossDiscipline: false,
      maxExquisiteChance: 1,
      qualityBonus: isPrimary ? 0.05 : 0,
    };
  }
  if (isSecondary) {
    return {
      allowed: false,
      reason: `辅修菜系「${cName}」解锁三档宴席大菜需该系熟练度 ≥ ${SECONDARY_FEAST_MASTERY_REQ}（当前 ${secMastery}），或将其设为主修`,
      isDlcCuisine: true,
      isPrimary: false,
      isSecondary: true,
      isCrossDiscipline: false,
      maxExquisiteChance: 1,
      qualityBonus: 0,
    };
  }
  return {
    allowed: false,
    reason: `「${cName}」三档宴席大菜仅对主修菜系（或熟练度 ≥ ${SECONDARY_FEAST_MASTERY_REQ} 的辅修菜系）开放`,
    isDlcCuisine: true,
    isPrimary: false,
    isSecondary: false,
    isCrossDiscipline: true,
    maxExquisiteChance: CROSS_CUISINE_EXQUISITE_CAP,
    qualityBonus: 0,
  };
}

export function applySelectCuisine(
  state: RecipeHostState & { dlcEstate?: DlcEstateState },
  slot: 'primary' | 'secondary',
  cuisineQuery: string,
  now: Date,
): { ok: boolean; reason?: string; cuisine?: CuisineDef } {
  if (isDlcEstateFrozen(state)) {
    return { ok: false, reason: '一期庄园扩展未启用，暂无法设置 11 菜系专精。' };
  }
  const c = findCuisine(cuisineQuery);
  if (!c) {
    const names = CUISINES.map((x) => `${x.name}(${x.id})`).join('、');
    return { ok: false, reason: `没认出菜系「${cuisineQuery || '空白'}」。可选 11 菜系：${names}。` };
  }
  const est = state.dlcEstate ?? defaultDlcEstateState(true);
  state.dlcEstate = est;
  const cui = est.cuisines;
  if (slot === 'primary') {
    if (cui.primary && cui.primary !== c.id) {
      return { ok: false, reason: `已主修「${findCuisine(cui.primary)?.name ?? cui.primary}」，如需变更主修请用每周转行券（mode="respec"）。` };
    }
    if (cui.secondary === c.id) {
      return { ok: false, reason: `「${c.name}」已是辅修菜系，主修与辅修不能选同一个菜系。` };
    }
    cui.primary = c.id;
  } else {
    if (cui.secondary && cui.secondary !== c.id) {
      return { ok: false, reason: `已辅修「${findCuisine(cui.secondary)?.name ?? cui.secondary}」，如需更换请用每周转行券（mode="respec"）。` };
    }
    if (cui.primary === c.id) {
      return { ok: false, reason: `「${c.name}」已是主修菜系，主修与辅修不能重复。` };
    }
    cui.secondary = c.id;
  }
  if (!cui.unlockedIds.includes(c.id)) cui.unlockedIds.push(c.id);
  state.updatedAt = now.toISOString();
  return { ok: true, cuisine: c };
}

export function applyRespecCuisine(
  state: RecipeHostState & { dlcEstate?: DlcEstateState },
  primaryQuery: string,
  secondaryQuery: string,
  now: Date,
): { ok: boolean; reason?: string; paid: number; primary?: CuisineDef; secondary?: CuisineDef } {
  if (isDlcEstateFrozen(state)) {
    return { ok: false, reason: '一期庄园扩展未启用，暂无法使用菜系转行券。', paid: 0 };
  }
  const p = findCuisine(primaryQuery);
  const s = findCuisine(secondaryQuery);
  if (!p) {
    return { ok: false, reason: `未识别新主修菜系「${primaryQuery || '空白'}」。`, paid: 0 };
  }
  if (!s) {
    return { ok: false, reason: `未识别新辅修菜系「${secondaryQuery || '空白'}」。`, paid: 0 };
  }
  if (p.id === s.id) {
    return { ok: false, reason: '主修菜系与辅修菜系不能选同一个。', paid: 0 };
  }
  const est = state.dlcEstate ?? defaultDlcEstateState(true);
  state.dlcEstate = est;
  const cui = est.cuisines;
  if (cui.lastRespecAt) {
    const lastMs = Date.parse(cui.lastRespecAt);
    const cdMs = RESPEC_COOLDOWN_DAYS * 86_400_000;
    if (Number.isFinite(lastMs) && now.getTime() - lastMs < cdMs) {
      const remDays = Math.max(1, Math.ceil((cdMs - (now.getTime() - lastMs)) / 86_400_000));
      return { ok: false, reason: `进修转行券每周限用 1 次，还需等待约 ${remDays} 天冷却。`, paid: 0 };
    }
  }
  reconcileExternalCashMutation(state.money);
  const deb = debitWallet(state, { amount: RESPEC_CUISINE_COST, scope: 'own_only' });
  if (!deb.ok) {
    return {
      ok: false,
      reason: `菜系进修转行券需要 ${RESPEC_CUISINE_COST} 元自有资金，当前自有资金不足。`,
      paid: 0,
    };
  }
  cui.primary = p.id;
  cui.secondary = s.id;
  if (!cui.unlockedIds.includes(p.id)) cui.unlockedIds.push(p.id);
  if (!cui.unlockedIds.includes(s.id)) cui.unlockedIds.push(s.id);
  cui.lastRespecAt = now.toISOString();
  state.updatedAt = now.toISOString();
  return { ok: true, paid: RESPEC_CUISINE_COST, primary: p, secondary: s };
}

export function recordCuisineCookMastery(
  state: { dlcEstate?: DlcEstateState },
  recipe: Pick<RecipeDef, 'id' | 'tier' | 'cuisineId'>,
): number {
  const cId = getRecipeCuisineId(recipe);
  if (!cId || isDlcEstateFrozen(state)) return 0;
  const est = state.dlcEstate!;
  const gain = recipe.tier === 'feast' ? 8 : recipe.tier === 'chef' ? 5 : 2;
  const next = (est.cuisines.masteryExp[cId] ?? 0) + gain;
  est.cuisines.masteryExp[cId] = next;
  return next;
}

export function buildCuisineBrowseIndex(
  state: RecipeHostState & { dlcEstate?: DlcEstateState },
  recipes: readonly RecipeDef[] = DLC_CUISINE_RECIPES,
): string {
  const cui = state.dlcEstate?.cuisines;
  const priName = cui?.primary ? (findCuisine(cui.primary)?.name ?? cui.primary) : '未选';
  const secName = cui?.secondary ? (findCuisine(cui.secondary)?.name ?? cui.secondary) : '未选';
  const lines = CUISINES.map((c) => {
    const sub = recipes.filter((r) => getRecipeCuisineId(r) === c.id);
    const evals = sub.map((r) => evaluateRecipe(state, r));
    const readyCount = evals.filter((e) => e.canCook).length;
    const unlockedCount = evals.filter((e) => e.unlocked).length;
    const tag = cui?.primary === c.id ? '[主修]' : cui?.secondary === c.id ? '[辅修]' : '';
    const exp = Math.floor(Number(cui?.masteryExp?.[c.id] ?? 0));
    const fam = FLAVOR_FAMILY_LABEL[c.flavorFamily];
    return `- ${c.name}(id:${c.id})${tag} · ${fam} · 已解锁 ${unlockedCount}/${sub.length} · 可立即下厨 ${readyCount} 道 · 熟练 ${exp}`;
  });
  const dlcHint = isDlcEstateFrozen(state)
    ? '（当前「一期庄园扩展」未开启或处于冬眠，专精菜系暂未开放解锁；请在「扩展 → 官方生态包」开启后再设主/辅修菜系）\n'
    : '';
  return `${dlcHint}11 菜系专精索引（当前主修：${priName} ｜ 辅修：${secName}；传 category="<菜系名或id>" 查看该系菜谱清单，传 category="festivals" 可查全年 29 道节庆限定菜与备料缺口）：\n${lines.join('\n')}`;
}

export function buildCuisineCategorySummary(
  state: RecipeHostState & { dlcEstate?: DlcEstateState },
  cuisineQuery: string,
  recipes: readonly RecipeDef[] = DLC_CUISINE_RECIPES,
): { ok: boolean; text: string; cuisine?: CuisineDef; items: RecipeEvalResult[] } {
  const c = findCuisine(cuisineQuery);
  if (!c) {
    return {
      ok: false,
      text: `没找到菜系「${cuisineQuery}」。先调 life_cook(action="browse") 看 11 菜系总索引吧。`,
      items: [],
    };
  }
  const sub = recipes.filter((r) => getRecipeCuisineId(r) === c.id);
  const items = sub.map((r) => evaluateRecipe(state, r));
  const tierTxt = (t: string) => (t === 'feast' ? '3档宴席' : t === 'chef' ? '2档招牌' : '1档家常');
  const rows = items.map((ev) => {
    const r = ev.recipe;
    const stat = !ev.unlocked
      ? `未解锁(${ev.lockReason})`
      : ev.missingLabels.length === 0
        ? '材料齐·可直接 cook'
        : `缺${ev.missingLabels.join('、')}`;
    return `- ${r.name}(id:${r.id}) [${tierTxt(r.tier)}] · 饱腹+${r.foodGain}/油盐¥${r.fuelCost}/摊价${r.suggestedPrice}鲸 · ${formatMainMealPreview(r)} · ${stat}`;
  });
  const fam = FLAVOR_FAMILY_LABEL[c.flavorFamily];
  return {
    ok: true,
    cuisine: c,
    items,
    text: `【${c.name} · ${fam}】（${c.specialtyNote}；正餐主菜占独立槽可与饮品叠加，宴席大餐可大幅回复坏心情并驱散负面情绪）：\n${rows.join('\n')}\n（用 life_cook(action="cook", recipe="<菜谱id>") 即可开火下厨。）`,
  };
}
