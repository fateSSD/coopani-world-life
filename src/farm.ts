/**
 * 菜园种菜、城郊租地、储物篮、成品菜格与五赛道摆摊真实成本引擎（2026-11-25）。
 *
 * 严格遵守「鱼不吃鱼」底线（植物部分）：全部种子、作物与植物食材仅限水乡浅滩藕菱菌菇及陆上果蔬粮豆，
 * 种子目录与作物名称不含鱼虾蟹贝海鲜。淡水食用鱼的养殖与烹饪统一在 ranch.ts / recipes.ts 处理。
 */

import { ARTS_OUTPUT_TYPES, CITY_SPECIALTIES, JOB_OUTPUT_CATALOG, OUTPUT_QUALITY_META, applyYieldBonus, type OutputQualityId } from './town-life.ts';
import { addKnowledgeProgress, refreshKnowledgeDomainActivity, type KnowledgeSystemState } from './knowledge.ts';
import { addCoreProficiency, computeCoreProficiencyLevel, type CoreProficiency } from './dlc-estate.ts';
import { debitWallet, reconcileExternalCashMutation, type MoneyState } from './wallet.ts';
import {
  getMealMatrixEntry,
  normalizeMealQuality,
  normalizeMealTier,
  validateMealAllocation,
  type MealBuffDimension,
} from './meal-buff-presets.ts';

function farmLocalDateKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export { farmLocalDateKey };

export const MAX_GROWTH_REDUCTION = 0.25;

export interface FertilizerDef {
  id: 'fert_compost' | 'fert_bone_mineral' | 'fert_bloom_premium';
  name: string;
  price: number;
  growReduction: number;
  extraYield: number;
  qualityBonus: number;
  note: string;
}

export const FERTILIZER_CATALOG: readonly FertilizerDef[] = [
  { id: 'fert_compost', name: '农家有机堆肥', price: 8, growReduction: 0.15, extraYield: 0, qualityBonus: 0, note: '生长耗时 -15%（受全局加速上限 -25% 封顶），也可工作台自制。' },
  { id: 'fert_bone_mineral', name: '草木灰复合肥', price: 16, growReduction: 0, extraYield: 1, qualityBonus: 0, note: '成熟收获主产物产量 +1 份。' },
  { id: 'fert_bloom_premium', name: '精制酵素营养液', price: 24, growReduction: 0.10, extraYield: 0, qualityBonus: 0.20, note: '生长耗时 -10% + 收获精选/高品概率 +20%。' },
];

export function findFertilizer(q: string): FertilizerDef | null {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return null;
  if (s === '芦塘有机堆肥' || s === '自制芦塘有机堆肥包' || s === '有机堆肥') {
    return FERTILIZER_CATALOG[0] ?? null;
  }
  return FERTILIZER_CATALOG.find((f) => f.id.toLowerCase() === s || f.name.toLowerCase() === s || f.name.toLowerCase().includes(s)) ?? null;
}

export type FarmHomeTier = 'urban-village' | 'old' | 'new' | 'villa';

export const HOME_FARM_SLOTS: Record<FarmHomeTier, number> = {
  'urban-village': 1,
  old: 2,
  new: 4,
  villa: 8,
};

export const LEASE_PLOT_COUNT = 4;
export const LEASE_SIGNUP_FEE = 100;
export const LEASE_MONTHLY_RENT = 150;

export type IngredientKind = 'veg' | 'starch' | 'fruit' | 'herb' | 'egg_dairy' | 'meat' | 'fish' | 'craft_mat';

export interface SeedDef {
  id: string;
  name: string;
  aliases: readonly string[];
  category: 'veg' | 'starch' | 'fruit' | 'herb';
  price: number;
  growHours: number;
  baseYield: number;
  solarTerms: readonly string[];
  needSpace?: boolean;
  dishHints: readonly string[];
  note: string;
}

export const SEEDS: readonly SeedDef[] = [
  {
    id: 'scallion',
    name: '香葱与罗勒',
    aliases: ['葱', '香葱', '小葱', '罗勒'],
    category: 'herb',
    price: 5,
    growHours: 96,
    baseYield: 2,
    solarTerms: ['立春', '雨水', '立夏', '小满'],
    dishHints: ['葱油拌面', '葱烧鲜物', '豆腐浓汤'],
    note: '好养活的香草调味菜，4 天熟，窗台小花盆也能种。',
  },
  {
    id: 'spinach',
    name: '鲜嫩菠菜',
    aliases: ['菠菜', '红根菠菜'],
    category: 'veg',
    price: 5,
    growHours: 96,
    baseYield: 3,
    solarTerms: ['惊蛰', '春分', '霜降', '立冬'],
    dishHints: ['蒜蓉清炒时蔬', '香菇青菜粥'],
    note: '4 天快熟叶菜，拌面清炒喝粥都能派上用场。',
  },
  {
    id: 'bokchoy',
    name: '鲜嫩小青菜',
    aliases: ['青菜', '小青菜', '小白菜', '油菜'],
    category: 'veg',
    price: 6,
    growHours: 120,
    baseYield: 3,
    solarTerms: ['惊蛰', '春分', '清明', '霜降', '立冬'],
    dishHints: ['蒜蓉清炒时蔬', '香菇青菜粥'],
    note: '5 天长成水灵青菜，下汤面炒菜最百搭。',
  },
  {
    id: 'cabbage',
    name: '黄心大白菜',
    aliases: ['白菜', '大白菜', '黄芽白'],
    category: 'veg',
    price: 6,
    growHours: 120,
    baseYield: 4,
    solarTerms: ['寒露', '霜降', '立冬', '小雪'],
    dishHints: ['蒜蓉清炒时蔬', '白菜豆腐暖锅'],
    note: '5 天包心，耐放产量稳，秋冬炖暖锅少不了。',
  },
  {
    id: 'radish',
    name: '水润白萝卜',
    aliases: ['萝卜', '白萝卜'],
    category: 'veg',
    price: 6,
    growHours: 120,
    baseYield: 4,
    solarTerms: ['霜降', '立冬', '小雪', '大雪'],
    dishHints: ['莲藕萝卜炖牛腩', '白菜暖锅'],
    note: '5 天出脆甜白萝卜，煲牛腩和暖锅汤头特别清润。',
  },
  {
    id: 'potato',
    name: '黄心土豆',
    aliases: ['土豆', '马铃薯', '洋芋'],
    category: 'starch',
    price: 7,
    growHours: 144,
    baseYield: 4,
    solarTerms: ['清明', '谷雨', '立秋', '白露'],
    dishHints: ['椒盐烤土豆', '番茄炖牛腩'],
    note: '6 天刨薯，直接烤着吃或切块炖牛腩都顶饱。',
  },
  {
    id: 'carrot',
    name: '甜脆胡萝卜',
    aliases: ['胡萝卜', '红萝卜'],
    category: 'veg',
    price: 7,
    growHours: 144,
    baseYield: 3,
    solarTerms: ['白露', '秋分', '寒露', '霜降'],
    dishHints: ['番茄炖牛腩'],
    note: '6 天拔萝卜，清甜耐存，炖菜提味提色。',
  },
  {
    id: 'sweet_potato',
    name: '蜜薯红薯',
    aliases: ['红薯', '蜜薯', '地瓜', '番薯'],
    category: 'starch',
    price: 8,
    growHours: 168,
    baseYield: 4,
    solarTerms: ['立秋', '处暑', '白露', '霜降'],
    dishHints: ['炭烤红薯'],
    note: '7 天起薯，烤红薯不挑厨艺自己就能烤着吃，本钱低产量稳。',
  },
  {
    id: 'soybean',
    name: '金粒黄豆',
    aliases: ['黄豆', '大豆', '毛豆', '豆腐'],
    category: 'starch',
    price: 8,
    growHours: 144,
    baseYield: 4,
    solarTerms: ['小满', '芒种', '立秋', '处暑'],
    dishHints: ['奶白豆腐鲜汤'],
    note: '6 天收豆，磨豆点豆腐最配清甜鲜汤。',
  },
  {
    id: 'eggplant',
    name: '紫皮长茄与辣椒',
    aliases: ['茄子', '长茄', '辣椒'],
    category: 'veg',
    price: 9,
    growHours: 144,
    baseYield: 3,
    solarTerms: ['小满', '夏至', '小暑', '大暑'],
    dishHints: ['酱烧茄子鸡丁'],
    note: '6 天结果，炭烤或配肉酱烧都很下饭。',
  },
  {
    id: 'winter_melon',
    name: '粉皮冬瓜',
    aliases: ['冬瓜'],
    category: 'veg',
    price: 9,
    growHours: 168,
    baseYield: 4,
    solarTerms: ['小暑', '大暑', '立秋', '处暑'],
    needSpace: true,
    dishHints: ['冬瓜菌菇老鸡汤'],
    note: '7 天长成大冬瓜，需至少 2 槽搭架空间，煲老鸡汤清甜解腻。',
  },
  {
    id: 'tomato',
    name: '沙瓤西红柿',
    aliases: ['番茄', '西红柿'],
    category: 'veg',
    price: 10,
    growHours: 144,
    baseYield: 3,
    solarTerms: ['谷雨', '立夏', '芒种', '夏至'],
    dishHints: ['番茄鸡蛋汤', '番茄炖牛腩'],
    note: '6 天熟透红亮，做家常汤或炖牛腩、挂市集摊上都抢手。',
  },
  {
    id: 'corn',
    name: '水果甜玉米',
    aliases: ['玉米', '甜玉米', '棒子'],
    category: 'starch',
    price: 10,
    growHours: 168,
    baseYield: 4,
    solarTerms: ['芒种', '夏至', '小暑', '大暑'],
    dishHints: ['蒸甜玉米南瓜', '奶香玉米浓汤'],
    note: '7 天掰玉米，蒸着当简餐或配鲜奶熬浓汤都很甜。',
  },
  {
    id: 'pumpkin',
    name: '板栗南瓜',
    aliases: ['南瓜', '小金瓜', '栗面南瓜'],
    category: 'starch',
    price: 11,
    growHours: 168,
    baseYield: 4,
    solarTerms: ['处暑', '白露', '秋分', '霜降'],
    dishHints: ['蒸甜玉米南瓜', '奶香玉米浓汤'],
    note: '7 天熟透，粉糯香甜，蒸食或配鲜奶打浓汤。',
  },
  {
    id: 'mushroom',
    name: '椴木鲜香菇',
    aliases: ['香菇', '菌菇', '蘑菇'],
    category: 'veg',
    price: 12,
    growHours: 144,
    baseYield: 3,
    solarTerms: ['白露', '秋分', '寒露', '小雪', '大雪'],
    dishHints: ['香菇青菜粥', '香菇滑鸡煲', '冬瓜菌菇鸡汤'],
    note: '6 天采摘肥厚香菇，熬粥炖鸡汤底味极鲜。',
  },
  {
    id: 'rice',
    name: '水乡稻谷',
    aliases: ['稻谷', '大米', '稻米', '米'],
    category: 'starch',
    price: 12,
    growHours: 192,
    baseYield: 5,
    solarTerms: ['谷雨', '立夏', '秋分', '寒露'],
    needSpace: true,
    dishHints: ['香菇青菜粥'],
    note: '8 天熟新米，需至少 2 槽浅水田，一次收 5 份。',
  },
  {
    id: 'lotus',
    name: '浅滩嫩莲藕',
    aliases: ['莲藕', '嫩藕', '藕'],
    category: 'veg',
    price: 14,
    growHours: 168,
    baseYield: 4,
    solarTerms: ['夏至', '大暑', '立秋', '处暑'],
    needSpace: true,
    dishHints: ['莲藕萝卜炖牛腩'],
    note: '水乡招牌浅滩作物，需至少 2 槽空间（老小区及以上或租地），7 天熟，一次收 4 份。',
  },
  {
    id: 'strawberry',
    name: '奶油草莓与青梅',
    aliases: ['草莓', '青梅'],
    category: 'fruit',
    price: 18,
    growHours: 216,
    baseYield: 4,
    solarTerms: ['立春', '雨水', '清明', '谷雨'],
    dishHints: ['奶油草莓蛋糕'],
    note: '9 天慢熟精品果品，直接挂鲜蔬摊或配鸡蛋鲜奶做蛋糕利润最高。',
  },
  {
    id: 'melon',
    name: '脆甜香瓜',
    aliases: ['香瓜', '甜瓜', '白兰瓜'],
    category: 'fruit',
    price: 11,
    growHours: 120,
    baseYield: 3,
    solarTerms: ['立夏', '小满', '芒种', '夏至'],
    dishHints: ['冰镇鲜切瓜果盘'],
    note: '5 天熟透清甜脆爽，切盘即食或挂鲜蔬摊都很受欢迎。',
  },
  {
    id: 'watermelon',
    name: '沙瓤大西瓜',
    aliases: ['西瓜', '沙瓤瓜'],
    category: 'fruit',
    price: 14,
    growHours: 168,
    baseYield: 4,
    needSpace: true,
    solarTerms: ['夏至', '小暑', '大暑', '立秋'],
    dishHints: ['冰镇鲜切瓜果盘'],
    note: '7 天抱大瓜，需至少 2 槽铺藤空间，夏日解暑主力。',
  },
  {
    id: 'peach',
    name: '粉嫩水蜜桃',
    aliases: ['水蜜桃', '桃子', '鲜桃'],
    category: 'fruit',
    price: 15,
    growHours: 168,
    baseYield: 4,
    solarTerms: ['芒种', '夏至', '小暑', '大暑'],
    dishHints: ['嫩煎蜜桃鸭胸肉', '蜜桃蓝莓冷萃果茶'],
    note: '7 天挂果，汁水丰盈，鲜吃、做果茶或煎鸭胸都很出彩。',
  },
  {
    id: 'loquat',
    name: '黄金枇杷',
    aliases: ['枇杷', '白沙枇杷'],
    category: 'fruit',
    price: 14,
    growHours: 168,
    baseYield: 4,
    solarTerms: ['谷雨', '立夏', '小满'],
    dishHints: ['枇杷金桔蜜渍冰酿', '枇杷金桔润喉膏'],
    note: '7 天采摘金黄枇杷，水乡初夏招牌果品，熬润喉膏最合适。',
  },
  {
    id: 'yangmei',
    name: '紫红杨梅',
    aliases: ['杨梅', '东魁杨梅'],
    category: 'fruit',
    price: 15,
    growHours: 168,
    baseYield: 4,
    solarTerms: ['芒种', '夏至', '小暑'],
    dishHints: ['杨梅紫葡萄手工果醋'],
    note: '7 天熟透酸甜生津，适合酿果醋和做夏日冰饮。',
  },
  {
    id: 'blueberry',
    name: '爆浆蓝莓',
    aliases: ['蓝莓', '鲜蓝莓'],
    category: 'fruit',
    price: 17,
    growHours: 192,
    baseYield: 4,
    solarTerms: ['立夏', '小满', '芒种', '夏至'],
    dishHints: ['蓝莓羊奶松饼', '蜜桃蓝莓冷萃果茶'],
    note: '8 天慢熟浆果，烘焙松饼与冷萃果茶的高颜值主角。',
  },
  {
    id: 'pear',
    name: '冰糖翠冠梨',
    aliases: ['梨', '雪梨', '翠冠梨'],
    category: 'fruit',
    price: 15,
    growHours: 168,
    baseYield: 4,
    needSpace: true,
    solarTerms: ['立秋', '处暑', '白露', '秋分'],
    dishHints: ['蜂蜜冰糖炖雪梨'],
    note: '7 天采梨，需至少 2 槽空间，秋燥时炖碗冰糖雪梨最舒坦。',
  },
  {
    id: 'fig',
    name: '蜜汁无花果',
    aliases: ['无花果', '鲜无花果'],
    category: 'fruit',
    price: 16,
    growHours: 192,
    baseYield: 4,
    solarTerms: ['立秋', '处暑', '白露', '秋分'],
    dishHints: ['无花果羊奶酪欧包'],
    note: '8 天软糯流蜜，配羊奶与冬小麦烤欧包风味独特。',
  },
  {
    id: 'grape',
    name: '巨峰紫葡萄',
    aliases: ['葡萄', '紫葡萄', '提子'],
    category: 'fruit',
    price: 18,
    growHours: 216,
    baseYield: 4,
    needSpace: true,
    solarTerms: ['处暑', '白露', '秋分', '寒露'],
    dishHints: ['杨梅紫葡萄手工果醋'],
    note: '9 天搭架熟透，需至少 2 槽空间，鲜卖酿醋利润都高。',
  },
  {
    id: 'kumquat',
    name: '蜜香小金桔',
    aliases: ['金桔', '小金桔', '脆皮桔'],
    category: 'fruit',
    price: 16,
    growHours: 192,
    baseYield: 5,
    solarTerms: ['立冬', '小雪', '大雪', '冬至'],
    dishHints: ['枇杷金桔蜜渍冰酿', '枇杷金桔润喉膏'],
    note: '8 天满枝金灿，一次收 5 份，熬膏调香泡茶都耐放。',
  },
  {
    id: 'persimmon',
    name: '红灯甜柿子',
    aliases: ['柿子', '甜柿', '脆柿'],
    category: 'fruit',
    price: 18,
    growHours: 216,
    baseYield: 4,
    needSpace: true,
    solarTerms: ['寒露', '霜降', '立冬', '小雪'],
    dishHints: ['霜降甜柿桂花千层酥', '慢晒甜柿饼'],
    note: '9 天霜降变红，需至少 2 槽空间，可烤酥点也可慢晒柿饼。',
  },
  {
    id: 'mint',
    name: '清凉薄荷',
    aliases: ['薄荷', '薄荷叶'],
    category: 'herb',
    price: 5,
    growHours: 96,
    baseYield: 3,
    solarTerms: ['清明', '谷雨', '立夏', '小暑'],
    dishHints: ['薄荷洋甘菊安神茶包', '枇杷金桔蜜渍冰酿'],
    note: '4 天快熟香草，窗台一槽就能长满，泡茶冷饮与蓝晒画都好用。',
  },
  {
    id: 'chamomile',
    name: '洋甘菊与桂花',
    aliases: ['洋甘菊', '桂花', '金桂'],
    category: 'herb',
    price: 10,
    growHours: 144,
    baseYield: 3,
    solarTerms: ['白露', '秋分', '寒露', '霜降'],
    dishHints: ['薄荷洋甘菊安神茶包', '霜降甜柿桂花千层酥'],
    note: '6 天采花晾香，泡安神茶、做蜂蜡香薰和桂花酥的核心香草。',
  },
  {
    id: 'wild_rice_stem',
    name: '水乡脆茭白',
    aliases: ['茭白', '水笋'],
    category: 'veg',
    price: 9,
    growHours: 144,
    baseYield: 3,
    needSpace: true,
    solarTerms: ['芒种', '夏至', '秋分', '寒露'],
    dishHints: ['浓油焖茭白五花', '蒜蓉清炒时蔬'],
    note: '6 天长出洁白脆嫩的浅滩茭白，需至少 2 槽水田空间。',
  },
  {
    id: 'water_caltrop',
    name: '塘边嫩菱角',
    aliases: ['菱角', '红菱'],
    category: 'starch',
    price: 10,
    growHours: 144,
    baseYield: 4,
    needSpace: true,
    solarTerms: ['处暑', '白露', '秋分', '寒露'],
    dishHints: ['盐水煮嫩菱角'],
    note: '6 天浅塘采菱，需至少 2 槽空间，盐水一煮就是水乡零嘴。',
  },
  {
    id: 'purple_yam',
    name: '紫心糯紫薯',
    aliases: ['紫薯', '紫心番薯'],
    category: 'starch',
    price: 9,
    growHours: 168,
    baseYield: 4,
    solarTerms: ['立秋', '处暑', '白露', '秋分'],
    dishHints: ['紫薯糯香杂粮粥'],
    note: '7 天起薯，粉糯微甜，煮粥或做甜点内馅都很顶饱。',
  },
  {
    id: 'wheat',
    name: '黄金冬小麦',
    aliases: ['小麦', '冬小麦', '面粉'],
    category: 'starch',
    price: 11,
    growHours: 192,
    baseYield: 5,
    needSpace: true,
    solarTerms: ['芒种', '夏至', '霜降', '立冬'],
    dishHints: ['咸蛋黄流沙拌面', '无花果羊奶酪欧包', '一清二白牛肉面'],
    note: '8 天熟麦收 5 份，需至少 2 槽空间，自制面食与烘焙的万能主粮。',
  },
];

export interface FarmPlot {
  id: string;
  seedId: string;
  name: string;
  plantedAt: string;
  matureAt: string;
  wateredAt: string;
  wateredDay: string;
  waterCount: number;
  baseYield: number;
  solarBonus: boolean;
  source: 'home' | 'leased';
  /** 本季已施用的专用肥料（每季限施 1 次）。 */
  fertilizer?: { id: string; appliedAtMs: number };
  /** 最近一次润泽/宽限锚点 ISO（播种、浇水、降雨、托管刷新）；缺省视为老档，首轮锚定给 48h 宽限。 */
  moistureAnchorAt?: string;
  /** 连续 48h 无水无雨且无托管时枯萎，只能清理不能浇水/施肥。 */
  withered?: boolean;
}

export interface FarmState {
  leased: boolean;
  leasedSince: string;
  leasedMonthly: number;
  plots: FarmPlot[];
}

export interface PantryItem {
  /** 旧存档宽松修复过的异常批次，不可当作无品质原料投进图纸。 */
  unverifiedBatch?: boolean;
  id: string;
  itemId?: string;
  kind?: IngredientKind;
  name: string;
  qty: number;
  freshVeg: boolean;
  origin: 'home-grown' | 'ranch' | 'town-buy' | 'market';
  unitCost: number;
  fromSeller?: string;
  acquiredAt: string;
  /** 动用零花钱小额手信额度购入的特产包严禁转卖。 */
  nonResellable?: boolean;
  /** 四档品质（老档条目无此字段；与显式 'common' 严格分堆）。 */
  quality?: OutputQualityId;
  qualityLabel?: string;
}

export type HarvestSource = 'farm' | 'ranch_collect' | 'ranch_harvest' | 'pond';
export type HarvestActor = 'pet' | 'user' | 'helper' | 'neighbor';

export interface RecentHarvestRecord {
  id: string;
  at: string;
  source: HarvestSource;
  plotLabel?: string;
  itemId: string;
  name: string;
  qty: number;
  quality: OutputQualityId;
  qualityLabel: string;
  actor: HarvestActor;
  actorName?: string;
}

export const RECENT_HARVESTS_CAP = 15;

const VALID_HARVEST_SOURCES = new Set<HarvestSource>(['farm', 'ranch_collect', 'ranch_harvest', 'pond']);
const VALID_HARVEST_ACTORS = new Set<HarvestActor>(['pet', 'user', 'helper', 'neighbor']);

export function pushRecentHarvest(
  state: { recentHarvests?: RecentHarvestRecord[] },
  rec: Omit<RecentHarvestRecord, 'id' | 'qualityLabel'> & { qualityLabel?: string },
): RecentHarvestRecord | null {
  const name = typeof rec.name === 'string' ? rec.name.trim() : '';
  const qtyNum = Number(rec.qty);
  const qty = Number.isFinite(qtyNum) ? Math.round(qtyNum) : 0;
  if (!name || qty <= 0) return null;
  const source: HarvestSource = VALID_HARVEST_SOURCES.has(rec.source) ? rec.source : 'farm';
  const actor: HarvestActor = VALID_HARVEST_ACTORS.has(rec.actor) ? rec.actor : 'pet';
  const quality: OutputQualityId = isOutputQualityId(rec.quality) ? rec.quality : 'common';
  const qualityLabel = OUTPUT_QUALITY_META[quality].label;
  const atMs = typeof rec.at === 'string' ? Date.parse(rec.at) : NaN;
  const at = Number.isFinite(atMs) ? new Date(atMs).toISOString() : new Date().toISOString();
  const rawPlot = typeof rec.plotLabel === 'string' ? rec.plotLabel.trim().slice(0, 40) : '';
  const plotLabel = rawPlot && rawPlot !== name ? rawPlot : undefined;
  const actorName = actor === 'neighbor' && typeof rec.actorName === 'string' && rec.actorName.trim()
    ? rec.actorName.trim().slice(0, 24)
    : undefined;
  const itemId = typeof rec.itemId === 'string' && rec.itemId.trim()
    ? rec.itemId.trim()
    : inferIngredientId(name).itemId;
  const entry: RecentHarvestRecord = {
    id: `hv-${Date.parse(at).toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    at,
    source,
    ...(plotLabel ? { plotLabel } : {}),
    itemId,
    name,
    qty,
    quality,
    qualityLabel,
    actor,
    ...(actorName ? { actorName } : {}),
  };
  const list = Array.isArray(state.recentHarvests) ? state.recentHarvests : (state.recentHarvests = []);
  list.push(entry);
  if (list.length > RECENT_HARVESTS_CAP) {
    state.recentHarvests = list.slice(-RECENT_HARVESTS_CAP);
  }
  return entry;
}

export function normRecentHarvests(raw: unknown): RecentHarvestRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: RecentHarvestRecord[] = [];
  for (const x of raw) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) continue;
    const o = x as Partial<RecentHarvestRecord>;
    const name = typeof o.name === 'string' ? o.name.trim() : '';
    const qtyNum = Number(o.qty);
    const qty = Number.isFinite(qtyNum) ? Math.round(qtyNum) : 0;
    const atMs = typeof o.at === 'string' ? Date.parse(o.at) : NaN;
    if (!name || qty <= 0 || !Number.isFinite(atMs)) continue;
    const source: HarvestSource = VALID_HARVEST_SOURCES.has(o.source as HarvestSource) ? (o.source as HarvestSource) : 'farm';
    const actor: HarvestActor = VALID_HARVEST_ACTORS.has(o.actor as HarvestActor) ? (o.actor as HarvestActor) : 'pet';
    const quality: OutputQualityId = isOutputQualityId(o.quality) ? o.quality : 'common';
    const qualityLabel = OUTPUT_QUALITY_META[quality].label;
    const rawPlot = typeof o.plotLabel === 'string' ? o.plotLabel.trim().slice(0, 40) : '';
    const plotLabel = rawPlot && rawPlot !== name ? rawPlot : undefined;
    const actorName = actor === 'neighbor' && typeof o.actorName === 'string' && o.actorName.trim()
      ? o.actorName.trim().slice(0, 24)
      : undefined;
    const id = typeof o.id === 'string' && o.id.trim() ? o.id.trim().slice(0, 64) : `hv-${out.length + 1}`;
    const itemId = typeof o.itemId === 'string' && o.itemId.trim() ? o.itemId.trim() : inferIngredientId(name).itemId;
    out.push({
      id,
      at: new Date(atMs).toISOString(),
      source,
      ...(plotLabel ? { plotLabel } : {}),
      itemId,
      name,
      qty,
      quality,
      qualityLabel,
      actor,
      ...(actorName ? { actorName } : {}),
    });
  }
  return out.length > RECENT_HARVESTS_CAP ? out.slice(-RECENT_HARVESTS_CAP) : out;
}

export function formatHarvestItemsWithQuality(
  items: ReadonlyArray<{ name: string; qty: number; quality?: OutputQualityId; qualityLabel?: string }>,
): string {
  const agg = new Map<string, { name: string; qLabel: string; qty: number }>();
  for (const it of items) {
    const qty = Math.max(0, Math.round(Number(it.qty) || 0));
    if (!it.name || qty <= 0) continue;
    const qLabel = (typeof it.qualityLabel === 'string' && it.qualityLabel.trim())
      ? it.qualityLabel.trim()
      : (isOutputQualityId(it.quality) ? OUTPUT_QUALITY_META[it.quality].label : '');
    const key = `${it.name}|${qLabel}`;
    const cur = agg.get(key);
    if (cur) cur.qty += qty;
    else agg.set(key, { name: it.name, qLabel, qty });
  }
  return [...agg.values()].map((x) => `${x.name}${x.qLabel ? `[${x.qLabel}]` : ''}×${x.qty}`).join('、');
}

export const OUTPUT_QUALITY_IDS: readonly OutputQualityId[] = ['common', 'good', 'fine', 'exquisite'];

export function isOutputQualityId(v: unknown): v is OutputQualityId {
  return v === 'common' || v === 'good' || v === 'fine' || v === 'exquisite';
}

export function qualityRank(q?: OutputQualityId | null): number {
  return q === 'exquisite' ? 3 : q === 'fine' ? 2 : q === 'good' ? 1 : 0;
}

/**
 * 统一农牧抽品纯函数：读取核心熟练度等级的高品基础概率（Lv.1–5 exquisiteRate 0.03..0.33），
 * 叠加肥料/特种精料 qualityBonus，单调不降且有上限；roll 可注入做确定性检验。
 */
export function rollProduceQuality(opts: {
  kind: 'agri' | 'ranch';
  profExp: number;
  qualityBonus?: number;
  roll?: number;
}): { quality: OutputQualityId; qualityLabel: string } {
  const kind = opts.kind === 'ranch' ? 'ranch' : 'agri';
  void kind;
  const profInfo = computeCoreProficiencyLevel(Number(opts.profExp) || 0);
  const base = Math.max(0, Math.min(0.35, Number(profInfo.exquisiteRate) || 0));
  const bonusRaw = Number(opts.qualityBonus);
  const bonus = Number.isFinite(bonusRaw) ? Math.max(0, Math.min(0.5, bonusRaw)) : 0;
  const pExq = Math.max(0.01, Math.min(0.80, 0.02 + base + bonus));
  const pFine = Math.max(0.01, Math.min(1 - pExq - 0.01, 0.16 + base * 0.5 + bonus * 0.5));
  const pGood = Math.max(0.01, Math.min(1 - pExq - pFine - 0.01, 0.26));
  const pCommon = Math.max(0, 1 - pExq - pFine - pGood);
  const r = typeof opts.roll === 'number' && Number.isFinite(opts.roll)
    ? Math.max(0, Math.min(0.999999, opts.roll))
    : Math.random();
  const pct = r * 100;
  let quality: OutputQualityId;
  if (pct < pCommon * 100) quality = 'common';
  else if (pct < (pCommon + pGood) * 100) quality = 'good';
  else if (pct < (pCommon + pGood + pFine) * 100) quality = 'fine';
  else quality = 'exquisite';
  return { quality, qualityLabel: OUTPUT_QUALITY_META[quality].label };
}

export interface CookedDishItem {
  blueprint?: import('./blueprints.ts').BlueprintSnapshot;
  id: string;
  recipeId: string;
  name: string;
  qty: number;
  unitCost: number;
  foodGain: number;
  funGain: number;
  energyGain?: number;
  cleanGain?: number;
  tier: 'simple' | 'chef' | 'feast';
  quality?: 'common' | 'good' | 'fine' | 'exquisite';
  qualityLabel?: string;
  cookedAt: string;
  nonResellable?: boolean;
  cuisineId?: 'cantonese' | 'fujian' | 'huaiyang' | 'sichuan' | 'hunan' | 'shandong' | 'korean' | 'japanese' | 'french' | 'italian' | 'southeast_asian';
  customRecipe?: boolean;
  mealAllocation?: Record<MealBuffDimension, number>;
  skipMealBuff?: boolean;
  fromShop?: string;
  makerName?: string;
  orderId?: string;
  source?: 'shop' | 'stall' | 'market' | 'cook';
  /** 单47：购买时固化的归属（url|petId），消费回执只认货品自身归属。 */
  owner?: string;
}

const COOKED_CUISINE_IDS = new Set<string>([
  'cantonese', 'fujian', 'huaiyang', 'sichuan', 'hunan', 'shandong',
  'korean', 'japanese', 'french', 'italian', 'southeast_asian',
]);

export type StallCategory = 'produce' | 'food' | 'craft' | 'writing' | 'photo' | 'music_media' | 'art_print';

export const STALL_CATEGORY_LABEL: Record<StallCategory, string> = {
  produce: '鲜蔬农产',
  food: '料理熟食',
  craft: '手作文创',
  writing: '写作出版',
  photo: '影像周边',
  music_media: '音像曲谱',
  art_print: '画作印品',
};

/**
 * 摆摊时这一份货是从哪儿取走的。
 *
 * 2026-12-11 Mr.Q：「下架商品得退回仓库，不能凭空消失」。
 * 原来 `markStallRecordDelisted()` 只把 `stock` 清零 —— 没卖出去的那几份，
 * 既不回储物篮、也不回成品格，凭空蒸发。要退回去，就得在摆摊那一刻记下
 * **从哪个池子、拿走了哪几样、几份**；下架时按「后拿走的先退」原样还回去。
 */
export interface StallReturnItem {
  kind: 'pantry' | 'cooked' | 'work' | 'spec';
  name: string;
  qty: number;
  /** pantry 用 */
  itemId?: string;
  origin?: PantryItem['origin'];
  unitCost?: number;
  freshVeg?: boolean;
  fromSeller?: string;
  nonResellable?: boolean;
  /** cooked 用 */
  recipeId?: string;
  foodGain?: number;
  funGain?: number;
  energyGain?: number;
  cleanGain?: number;
  tier?: CookedDishItem['tier'];
  quality?: CookedDishItem['quality'];
  qualityLabel?: string;
  cookedAt?: string;
  cuisineId?: CookedDishItem['cuisineId'];
  customRecipe?: boolean;
  mealAllocation?: CookedDishItem['mealAllocation'];
  skipMealBuff?: boolean;
  fromShop?: string;
  makerName?: string;
  orderId?: string;
  source?: CookedDishItem['source'];
  owner?: string;
  /** work（作品仓）用 */
  jobId?: string;
  jobName?: string;
  domain?: string;
  value?: number;
  /** spec（特产包）用 */
  specId?: string;
  /** 单 22：实例/批次键（与目录 ID 彻底分离）。 */
  instanceId?: string;
  catalogId?: string;
  tripId?: string;
  giftedPhotoId?: string;
  stallCategory?: 'craft' | 'writing' | 'photo';
  city?: string;
  category?: string;
}

export interface StallRecord {
  payCurrency?: 'whale';
  id: string;
  item: string;
  category: StallCategory;
  unitPrice: number;
  stock: number;
  unitCost: number;
  totalCost: number;
  /** 每份真实垫付的现金成本（元/份）；单机直卖与 72h 统购按「现金成本 + 20% 原净利润」结算。 */
  cashUnitCost?: number;
  /** 单机模式无联机总服时已按 20% 净利润直卖结清。 */
  soldOffline?: boolean;
  /** 单机模式下是否属于无库存现做/早市现批直卖（用于每日防刷限额）。 */
  freshMade?: boolean;
  /** 单机直卖成交份数（用于面板「最近成交回执」展示）。 */
  soldQty?: number;
  usedPantry: number;
  postedAt: string;
  expiresAt: string;
  /** 上架时间戳（毫秒）；老存档由 normStallRecords 兜底为 nowMs 防升级瞬间误清仓。 */
  listedAtMs?: number;
  /** 滞销自动收购小时数，默认 72。 */
  autoBuybackHours?: number;
  /** 动用过零花钱手信额度等禁止摆摊转卖的标记。 */
  nonResellable?: boolean;
  /**
   * 上架这批货的来源快照（下架时按它退货）。
   * 老存档没有这一格 —— 那批货没记过来源，下架只能如实说「这份没存货可退」。
   */
  returnItems?: StallReturnItem[];
  /** 已退货的时间戳；退过一次就不再退第二次。 */
  returnedAt?: string;
}

/**
 * 单机直卖 / 市场统一收购折算单价：
 * 「回本 + 20% 原净利润」（`cashUnitCost + round((unitPrice - cashUnitCost) * 0.2)`），至少保底 1 元；
 * 若原定价本身不高于现金成本（无正净利润），按原定价回收（不额外虚增也不倒扣）。
 */
export function calcProfit20SellUnitPrice(unitPrice: number, cashUnitCost: number): number {
  const p = Math.max(1, Math.round(Number(unitPrice) || 0));
  const c = Math.max(0, Number(cashUnitCost) || 0);
  if (p <= c) return p;
  return Math.max(1, Math.round(c + (p - c) * 0.2));
}

export interface StallRuleGuide {
  category: StallCategory;
  label: string;
  requirement: string;
  costFormula: string;
  energyNote: string;
  examples: string;
}

export const STALL_RULES_GUIDE: readonly StallRuleGuide[] = [
  {
    category: 'produce',
    label: '鲜蔬农产',
    requirement: '自家种植收成或养殖产出的肉蛋奶鱼入储物篮；未种养时 ≤20 元可按早市现批转卖（利润薄），>20 元或指定鲜蔬摊需自产农牧货',
    costFormula: '用自产蔬果肉蛋奶鱼仅扣 3 元/批打包保鲜费；现批进货另扣约定价 60%/份',
    energyNote: '扣 3–12 精力',
    examples: '香葱、蜜薯红薯、鲜鸡蛋、鲜牛奶、塘养鲜鱼',
  },
  {
    category: 'food',
    label: '料理熟食',
    requirement: '≤25 元家常小吃或使用已做好的「成品菜格」不限；>25 元现做需「厨师证 / 烹饪≥10 / 小烤箱 / 老小区及以上厨房」其一',
    costFormula: '先消耗成品菜格（整批仅 2 元打包保鲜费）；再耗储物篮原料（3 元/份油盐费）；无囤货早市现买原料（定价 38%/份，持厨师证 28%）',
    energyNote: '扣 4–18 精力',
    examples: '炭烤红薯、番茄鸡蛋汤、西红柿炖牛腩、鲜香菇滑鸡煲',
  },
  {
    category: 'writing',
    label: '写作出版',
    requirement: '≤25 元小书签/手抄单不限；>25 元需「见识≥15 / 文字≥10 / 二手笔记本电脑」其一',
    costFormula: '纸笔排版底费 8 元/批（有电脑降为 3 元，10 元以内小件 3 元）+ 印刷装帧费 25%–30%/份',
    energyNote: '耗心神：扣 6–22 精力',
    examples: '芦花塘随笔集、手绘攻略册、手写诗签本',
  },
  {
    category: 'craft',
    label: '手作文创',
    requirement: '≤25 元小物不限；>25 元需「手作≥5 / 老式缝纫机」其一',
    costFormula: '毛线/陶土/布料/包装耗材费按定价 38%/份（手作≥20 或有缝纫机降至 30%）',
    energyNote: '扣 5–20 精力',
    examples: '陶土小摆件、拼微缩书屋、刺绣茶垫',
  },
  {
    category: 'photo',
    label: '影像周边',
    requirement: '≤15 元小贴纸/照片卡不限；>15 元需「二手胶片微单 / 影像≥10」其一',
    costFormula: '冲扫底费 6 元/批（10 元以内 3 元）+ 相纸冲印费 30%/份',
    energyNote: '扣 4–16 精力',
    examples: '胶片明信片、旅途风光画册、拍立得照片',
  },
  {
    category: 'music_media',
    label: '音像曲谱',
    requirement: '≤25 元乐谱小样不限（或有作品仓成品）；>25 元现制需「艺术熟练度 ≥ 5 / 任一音乐装备」其一',
    costFormula: '优先消耗声乐录编台/出工作品仓成品（仅 2 元包装费）；无囤货按定价 32%/份耗材母带费',
    energyNote: '扣 5–18 精力',
    examples: '民谣小样磁带、独奏谱集、黑胶典藏唱片、原声套盒',
  },
  {
    category: 'art_print',
    label: '画作印品',
    requirement: '≤25 元手绘明信片贴纸不限（或有作品仓成品）；>25 元现制需「艺术熟练度 ≥ 5 / 任一美术装备」其一',
    costFormula: '优先消耗丹青画案/出工作品仓成品（仅 2 元装裱袋费）；无囤货按定价 32%/份画材微喷费',
    energyNote: '扣 5–18 精力',
    examples: '手绘明信片、真丝团扇、插画志、框装主题油画、设定画集',
  },
];

export interface FarmHostState {
  activity?: { pendingCraft?: { label: string; aliases?: string[] } } | null;
  home: { tier: FarmHomeTier };
  job: { certs: string[] };
  money: MoneyState;
  vitals: { energy: number };
  knowledge: number;
  knowledgeSystem?: KnowledgeSystemState;
  fitness: number;
  skills?: Record<string, number | undefined>;
  gear?: string[];
  freshVegUntil?: string;
  farm: FarmState;
  coreProficiency?: CoreProficiency;
  pantry: PantryItem[];
  recentHarvests?: RecentHarvestRecord[];
  cookedDishes?: CookedDishItem[];
  workOutputs?: { id: string; name: string; count: number; value: number; nonResellable?: boolean; lockedInCabinet?: boolean }[];
  specialties?: { id: string; name: string; city: string; category: string; charges: number; nonResellable?: boolean }[];
  tellable: { id: string; text: string; at: string; said: boolean }[];
  moodlets: { id: string; source: string; text: string; kind: 'good' | 'bad'; expiresAt: string }[];
  updatedAt: string;
}

export function freshFarm(): FarmState {
  return { leased: false, leasedSince: '', leasedMonthly: LEASE_MONTHLY_RENT, plots: [] };
}

export function inferIngredientId(name: string, explicitId?: string): { itemId: string; kind: IngredientKind; matched: boolean } {
  const s = String(explicitId || '').trim().toLowerCase();
  if (s) {
    const sd = SEEDS.find((x) => x.id === s);
    if (sd) return { itemId: sd.id, kind: sd.category, matched: true };
    if (s === 'egg' || s === 'milk' || s === 'quail_egg' || s === 'duck_egg' || s === 'pigeon_egg' || s === 'goose_egg' || s === 'goat_milk') {
      return { itemId: s, kind: 'egg_dairy', matched: true };
    }
    if (s === 'chicken_meat' || s === 'beef' || s === 'duck_meat' || s === 'pigeon_meat' || s === 'mutton' || s === 'pork') {
      return { itemId: s, kind: 'meat', matched: true };
    }
    if (s === 'fresh_fish' || s === 'crucian_fish' || s === 'river_shrimp' || s === 'black_carp' || s === 'mandarin_fish') {
      return { itemId: s, kind: 'fish', matched: true };
    }
    if (
      s === 'pearl' || s === 'goose_down' || s === 'rabbit_fur' || s === 'beeswax'
      || s === 'silk_cocoon' || s === 'wool' || s === 'lz_gourd_blank' || s === 'bj_tuer_blank'
      || s === 'organic_fertilizer' || s === 'fish_bait'
    ) {
      return { itemId: s, kind: 'craft_mat', matched: true };
    }
    if (s === 'honey' || s === 'spice_pack' || s === 'sweet_sauce') return { itemId: s, kind: 'herb', matched: true };
    if (s === 'lily_dry' || s === 'wild_rice_stem') return { itemId: s, kind: 'veg', matched: true };
    if (s === 'chestnut') return { itemId: s, kind: 'starch', matched: true };
  }
  const raw = String(name || '').trim();
  const low = raw.toLowerCase();
  if (low) {
    const exactId = SEEDS.find((sd) => sd.id.toLowerCase() === low);
    if (exactId) return { itemId: exactId.id, kind: exactId.category, matched: true };
    const exactName = SEEDS.find((sd) => sd.name.toLowerCase() === low);
    if (exactName) return { itemId: exactName.id, kind: exactName.category, matched: true };
    const exactAlias = SEEDS.find((sd) => sd.aliases.some((a) => a.toLowerCase() === low));
    if (exactAlias) return { itemId: exactAlias.id, kind: exactAlias.category, matched: true };

    let bestSeed: SeedDef | null = null;
    let bestLen = 0;
    for (const sd of SEEDS) {
      for (const term of [sd.name, ...sd.aliases]) {
        const tl = term.toLowerCase();
        if (tl && low.includes(tl) && tl.length > bestLen) {
          bestSeed = sd;
          bestLen = tl.length;
        }
      }
    }
    if (bestSeed) return { itemId: bestSeed.id, kind: bestSeed.category, matched: true };
  }
  if (/羊奶/.test(raw)) return { itemId: 'goat_milk', kind: 'egg_dairy', matched: true };
  if (/牛奶|鲜奶|奶/.test(raw)) return { itemId: 'milk', kind: 'egg_dairy', matched: true };
  if (/鹌鹑蛋/.test(raw)) return { itemId: 'quail_egg', kind: 'egg_dairy', matched: true };
  if (/鸭蛋/.test(raw)) return { itemId: 'duck_egg', kind: 'egg_dairy', matched: true };
  if (/鸽蛋/.test(raw)) return { itemId: 'pigeon_egg', kind: 'egg_dairy', matched: true };
  if (/鹅蛋/.test(raw)) return { itemId: 'goose_egg', kind: 'egg_dairy', matched: true };
  if (/鸡蛋|土鸡蛋|蛋/.test(raw)) return { itemId: 'egg', kind: 'egg_dairy', matched: true };
  if (/鸭胸|鸭肉|老鸭/.test(raw)) return { itemId: 'duck_meat', kind: 'meat', matched: true };
  if (/鸽肉|老鸽/.test(raw)) return { itemId: 'pigeon_meat', kind: 'meat', matched: true };
  if (/羊肉|羔羊/.test(raw)) return { itemId: 'mutton', kind: 'meat', matched: true };
  if (/五花|排骨|猪肉/.test(raw)) return { itemId: 'pork', kind: 'meat', matched: true };
  if (/牛肉|牛腩/.test(raw)) return { itemId: 'beef', kind: 'meat', matched: true };
  if (/鸡肉|土鸡|鸡腿|鸡|小禽肉/.test(raw)) return { itemId: 'chicken_meat', kind: 'meat', matched: true };
  if (/鲫鱼/.test(raw)) return { itemId: 'crucian_fish', kind: 'fish', matched: true };
  if (/青虾|河虾|鲜虾/.test(raw)) return { itemId: 'river_shrimp', kind: 'fish', matched: true };
  if (/青鱼/.test(raw)) return { itemId: 'black_carp', kind: 'fish', matched: true };
  if (/鳜鱼|桂鱼/.test(raw)) return { itemId: 'mandarin_fish', kind: 'fish', matched: true };
  if (/鲈鱼|草鱼|黄颡鱼|鲜鱼|鱼/.test(raw)) return { itemId: 'fresh_fish', kind: 'fish', matched: true };
  if (/珍珠|淡水珠/.test(raw)) return { itemId: 'pearl', kind: 'craft_mat', matched: true };
  if (/鹅绒|落羽绒/.test(raw)) return { itemId: 'goose_down', kind: 'craft_mat', matched: true };
  if (/兔绒/.test(raw)) return { itemId: 'rabbit_fur', kind: 'craft_mat', matched: true };
  if (/蜂蜡/.test(raw)) return { itemId: 'beeswax', kind: 'craft_mat', matched: true };
  if (/蚕茧/.test(raw)) return { itemId: 'silk_cocoon', kind: 'craft_mat', matched: true };
  if (/羊毛/.test(raw)) return { itemId: 'wool', kind: 'craft_mat', matched: true };
  if (/葫芦坯/.test(raw)) return { itemId: 'lz_gourd_blank', kind: 'craft_mat', matched: true };
  if (/兔儿爷.*套|素坯兔儿爷/.test(raw)) return { itemId: 'bj_tuer_blank', kind: 'craft_mat', matched: true };
  if (/花肥/.test(raw)) return { itemId: 'organic_fertilizer', kind: 'craft_mat', matched: true };
  if (/鱼饵/.test(raw)) return { itemId: 'fish_bait', kind: 'craft_mat', matched: true };
  if (/百花蜜|蜂蜜/.test(raw)) return { itemId: 'honey', kind: 'herb', matched: true };
  if (/花椒/.test(raw)) return { itemId: 'spice_pack', kind: 'herb', matched: true };
  if (/甜面酱/.test(raw)) return { itemId: 'sweet_sauce', kind: 'herb', matched: true };
  if (/百合干/.test(raw)) return { itemId: 'lily_dry', kind: 'veg', matched: true };
  if (/板栗/.test(raw)) return { itemId: 'chestnut', kind: 'starch', matched: true };
  if (/春笋/.test(raw)) return { itemId: 'wild_rice_stem', kind: 'veg', matched: true };
  return { itemId: 'bokchoy', kind: 'veg', matched: false };
}

/**
 * 仅当商品名明确指向某一种具体农牧单品时返回其 `itemId`；
 * 对泛称（如「时令鲜蔬」「农家菜篮子」）返回 `null`，避免把鸡蛋摊错扣成大白菜。
 */
export function inferSpecificIngredientId(name: string): string | null {
  const raw = String(name || '').trim();
  if (!raw) return null;
  const inferred = inferIngredientId(raw);
  if (inferred.matched) return inferred.itemId;
  if (/小油菜|油菜|青菜|上海青|bokchoy/i.test(raw)) return 'bokchoy';
  return null;
}

export function normFarm(raw: unknown): FarmState {
  const base = freshFarm();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const o = raw as Partial<FarmState>;
  const plots = Array.isArray(o.plots)
    ? o.plots
      .filter((p): p is FarmPlot => Boolean(p && typeof p === 'object' && typeof p.id === 'string' && typeof p.seedId === 'string'))
      .map((p) => {
        const fert = p.fertilizer && typeof p.fertilizer === 'object' && typeof p.fertilizer.id === 'string' && Number.isFinite(Number(p.fertilizer.appliedAtMs))
          ? { id: p.fertilizer.id, appliedAtMs: Number(p.fertilizer.appliedAtMs) }
          : undefined;
        return {
          id: p.id,
          seedId: p.seedId,
          name: String(p.name ?? p.seedId),
          plantedAt: typeof p.plantedAt === 'string' ? p.plantedAt : '',
          matureAt: typeof p.matureAt === 'string' ? p.matureAt : '',
          wateredAt: typeof p.wateredAt === 'string' ? p.wateredAt : '',
          wateredDay: typeof p.wateredDay === 'string' ? p.wateredDay : '',
          waterCount: Math.max(0, Math.round(Number(p.waterCount) || 0)),
          baseYield: Math.max(1, Math.round(Number(p.baseYield) || 2)),
          solarBonus: Boolean(p.solarBonus),
          source: p.source === 'leased' ? 'leased' : 'home',
          ...(fert ? { fertilizer: fert } : {}),
          ...(typeof p.moistureAnchorAt === 'string' && Number.isFinite(Date.parse(p.moistureAnchorAt)) ? { moistureAnchorAt: p.moistureAnchorAt } : {}),
          ...(p.withered === true ? { withered: true } : {}),
        };
      })
    : [];
  return {
    leased: Boolean(o.leased),
    leasedSince: typeof o.leasedSince === 'string' ? o.leasedSince : '',
    leasedMonthly: Number.isFinite(Number(o.leasedMonthly)) && Number(o.leasedMonthly) > 0
      ? Math.round(Number(o.leasedMonthly))
      : LEASE_MONTHLY_RENT,
    plots,
  };
}

export function normPantry(raw: unknown): PantryItem[] {
  if (!Array.isArray(raw)) return [];
  const validKinds = new Set<IngredientKind>(['veg', 'starch', 'fruit', 'herb', 'egg_dairy', 'meat', 'fish', 'craft_mat']);
  const out: PantryItem[] = [];
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Partial<PantryItem>;
    const name = String(o.name ?? '').trim();
    const qty = Math.max(0, Math.round(Number(o.qty) || 0));
    if (!name || qty <= 0) continue;
    const inferred = inferIngredientId(name, o.itemId);
    const kind = validKinds.has(o.kind as IngredientKind) ? (o.kind as IngredientKind) : inferred.kind;
    const origin: PantryItem['origin'] = (o.origin === 'home-grown' || o.origin === 'ranch' || o.origin === 'town-buy')
      ? o.origin
      : 'market';
    const qOk = isOutputQualityId(o.quality);
    const unverified = o.unverifiedBatch || !Number.isSafeInteger(o.qty) || (o.quality !== undefined && !qOk)
      || (o.kind !== undefined && o.kind !== kind) || (o.id !== undefined && (typeof o.id !== 'string' || !o.id.trim()));
    out.push({
      ...(unverified ? { unverifiedBatch: true } : {}),
      id: typeof o.id === 'string' && o.id ? o.id : `pan-${out.length + 1}`,
      itemId: typeof o.itemId === 'string' && o.itemId ? o.itemId : inferred.itemId,
      kind,
      name,
      qty,
      freshVeg: Boolean(o.freshVeg),
      origin,
      unitCost: Math.max(0, Math.round(Number(o.unitCost) || 0)),
      ...(typeof o.fromSeller === 'string' && o.fromSeller ? { fromSeller: o.fromSeller } : {}),
      acquiredAt: typeof o.acquiredAt === 'string' ? o.acquiredAt : '',
      ...(o.nonResellable ? { nonResellable: true } : {}),
      ...(qOk ? { quality: o.quality, qualityLabel: typeof o.qualityLabel === 'string' && o.qualityLabel ? o.qualityLabel : OUTPUT_QUALITY_META[o.quality].label } : {}),
    });
  }
  return out;
}

export function normCookedDishes(raw: unknown, restore?: typeof import('./blueprints.ts').restoreBlueprint): CookedDishItem[] {
  if (!Array.isArray(raw)) return [];
  const out: CookedDishItem[] = [];
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Partial<CookedDishItem>;
    const rawName = String(o.name ?? '').trim();
    const recipeId = String(o.recipeId ?? '').trim();
    const name = recipeId === 'steamed_mandarin_fish' && rawName === '清蒸芦花肥鳜鱼'
      ? '清蒸鲜肥鳜鱼'
      : rawName;
    const qty = Math.max(0, Math.round(Number(o.qty) || 0));
    if (!name || !recipeId || qty <= 0) continue;
    const tier: 'simple' | 'chef' | 'feast' = o.tier === 'feast' ? 'feast' : (o.tier === 'chef' ? 'chef' : 'simple');
    const quality = o.quality && ['common', 'good', 'fine', 'exquisite'].includes(o.quality) ? o.quality : undefined;
    const blueprint = restore?.(o.blueprint, quality, true);
    if ((o.blueprint || recipeId.startsWith('bp:')) && (!blueprint || !recipeId.startsWith('bp:') || o.qty !== 1 || blueprint.design.name !== name)) continue;
    const foodGain = typeof o.foodGain === 'number' && Number.isFinite(o.foodGain) && o.foodGain >= 0
      ? o.foodGain : 35;
    const funGain = typeof o.funGain === 'number' && Number.isFinite(o.funGain) && o.funGain >= 0
      ? o.funGain : 6;
    let mealAllocation: Record<MealBuffDimension, number> | undefined;
    if (o.mealAllocation && typeof o.mealAllocation === 'object' && !Array.isArray(o.mealAllocation)) {
      const totalPoints = getMealMatrixEntry(normalizeMealTier(tier), normalizeMealQuality(quality ?? 'common')).totalPoints;
      const v = validateMealAllocation(o.mealAllocation, totalPoints);
      if (v.ok) mealAllocation = v.allocations;
    }
    out.push({
      id: typeof o.id === 'string' && o.id ? o.id : `dish-${out.length + 1}`,
      recipeId,
      name,
      qty,
      unitCost: Math.max(0, Math.round(Number(o.unitCost) || 0)),
      foodGain,
      funGain,
      ...(typeof o.energyGain === 'number' && Number.isFinite(o.energyGain) && o.energyGain >= 0 ? { energyGain: o.energyGain } : {}),
      ...(typeof o.cleanGain === 'number' && Number.isFinite(o.cleanGain) && o.cleanGain >= 0 ? { cleanGain: o.cleanGain } : {}),
      tier,
      ...(quality ? { quality } : {}),
      ...(typeof o.qualityLabel === 'string' && o.qualityLabel ? { qualityLabel: o.qualityLabel } : {}),
      cookedAt: typeof o.cookedAt === 'string' ? o.cookedAt : '',
      ...(o.nonResellable === true ? { nonResellable: true } : {}),
      ...(typeof o.cuisineId === 'string' && COOKED_CUISINE_IDS.has(o.cuisineId) ? { cuisineId: o.cuisineId } : {}),
      ...(o.customRecipe === true ? { customRecipe: true } : {}),
      ...(mealAllocation ? { mealAllocation } : {}),
      ...(o.skipMealBuff === true ? { skipMealBuff: true } : {}),
      ...(typeof o.fromShop === 'string' && o.fromShop.trim() ? { fromShop: o.fromShop.trim().slice(0, 80) } : {}),
      ...(typeof o.makerName === 'string' && o.makerName.trim() ? { makerName: o.makerName.trim().slice(0, 40) } : {}),
      ...(typeof o.orderId === 'string' && o.orderId.trim() ? { orderId: o.orderId.trim().slice(0, 120) } : {}),
      ...(o.source === 'shop' || o.source === 'stall' || o.source === 'market' || o.source === 'cook' ? { source: o.source } : {}),
      ...(typeof o.owner === 'string' && o.owner ? { owner: o.owner.slice(0, 160) } : {}),
      ...(blueprint ? { blueprint, ...blueprint.meal!, nonResellable: true, customRecipe: true, energyGain: 0,
        mealAllocation: blueprint.design.allocations as Record<MealBuffDimension, number>, skipMealBuff: false } : {}),
    });
  }
  return out;
}

function cookedMealAllocationKey(a?: Record<MealBuffDimension, number>): string {
  if (!a) return '';
  return (['decay_resist', 'work_load', 'study_gain', 'craft_quality', 'mood_buffer'] as const)
    .map((k) => `${k}:${Math.round(Number(a[k]) || 0)}`).join(',');
}

export function cookedDishStackKey(d: Omit<CookedDishItem, 'id'>): string {
  const num = (v: unknown): string => String(typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
  return [
    d.recipeId,
    d.name,
    d.quality ?? 'common',
    d.tier,
    String(Boolean(d.nonResellable)),
    String(Boolean(d.customRecipe)),
    d.cuisineId ?? '',
    String(Boolean(d.skipMealBuff)),
    cookedMealAllocationKey(d.mealAllocation),
    d.fromShop ?? '',
    d.makerName ?? '',
    d.source ?? '',
    num(d.foodGain),
    num(d.funGain),
    num(d.energyGain),
    num(d.cleanGain),
    d.nonResellable && d.orderId ? d.orderId : '',
    !d.nonResellable ? String(Math.max(0, Math.round(d.unitCost))) : '',
    d.owner ?? '',
  ].join('|');
}

export function addCookedDishEntry(
  dishes: CookedDishItem[],
  item: Omit<CookedDishItem, 'id'> & { id?: string },
): CookedDishItem {
  const qty = Math.max(0, Math.round(item.qty));
  const itemQual = item.quality ?? 'common';
  const key = cookedDishStackKey(item);
  const hit = dishes.find((x) => cookedDishStackKey(x) === key && (x.quality ?? 'common') === itemQual);
  if (hit) {
    if (qty > 0) hit.qty += qty;
    hit.cookedAt = item.cookedAt;
    return hit;
  }
  const created: CookedDishItem = {
    id: `dish-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    ...item,
    qty: Math.max(1, qty),
  };
  dishes.push(created);
  return created;
}

export function addCookedDish(
  dishes: CookedDishItem[],
  item: Omit<CookedDishItem, 'id'>,
): CookedDishItem[] {
  if (!item.name.trim() || !item.recipeId.trim() || Math.max(0, Math.round(item.qty)) <= 0) return dishes;
  addCookedDishEntry(dishes, item);
  return dishes;
}

/**
 * 单 22：特产入袋——按五元组 (catalogId, nonResellable, tripId, giftedPhotoId, city) 严格分堆。
 * 绝不再按单一 catalogId 合堆，也绝不重造 id 覆盖原字段；旧存档缺 catalogId 时按 id/名回退解析。
 */
export function addSpecialtyItem<T extends {
  id?: string;
  unverifiedBatch?: boolean;
  lockedInCabinet?: boolean;
  catalogId?: string;
  name: string;
  city: string;
  category: string;
  charges: number;
  nonResellable?: boolean;
  tripId?: string;
  giftedPhotoId?: string;
  stallCategory?: 'craft' | 'writing' | 'photo';
}>(
  list: T[],
  item: Omit<T, 'id'> & { id?: string },
): T[] {
  const charges = Math.max(0, Math.round(Number(item.charges) || 0));
  if (!String(item.name ?? '').trim() || charges <= 0) return list;
  const idStr = typeof item.id === 'string' ? item.id.trim() : '';
  const resolvedCatalogId = String(item.catalogId ?? '').trim()
    || (CITY_SPECIALTIES.find((x) => x.id === idStr)?.id)
    || CITY_SPECIALTIES.find((x) => x.name === item.name && x.city === item.city)?.id
    || CITY_SPECIALTIES.find((x) => x.name === item.name)?.id
    || idStr
    || item.name;
  const normCatalog = (x: T): string => {
    const cid = typeof x.catalogId === 'string' ? x.catalogId.trim() : '';
    if (cid) return cid;
    const xid = typeof x.id === 'string' ? x.id.trim() : '';
    return CITY_SPECIALTIES.find((x2) => x2.id === xid)?.id
      || CITY_SPECIALTIES.find((x2) => x2.name === x.name && x2.city === x.city)?.id
      || CITY_SPECIALTIES.find((x2) => x2.name === x.name)?.id
      || xid
      || x.name;
  };
  const hit = list.find((x) =>
    !x.lockedInCabinet
    && !!x.unverifiedBatch === !!item.unverifiedBatch
    && normCatalog(x) === resolvedCatalogId
    && Boolean(x.nonResellable) === Boolean(item.nonResellable)
    && (x.tripId ?? '') === (item.tripId ?? '')
    && (x.giftedPhotoId ?? '') === (item.giftedPhotoId ?? '')
    && (x.city ?? '') === (item.city ?? ''));
  if (hit) {
    hit.charges += charges;
    return list;
  }
  /* 同 ID 已被占用（尤其锁柜实例）时强制另分配唯一 ID，严禁复用锁定实例 ID 形成同 ID 双行。 */
  let finalId = idStr || `spec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  while (list.some((x) => x.id === finalId)) finalId = `${finalId}-ret-${Math.random().toString(36).slice(2, 10)}`;
  list.push({
    ...item,
    id: finalId,
    catalogId: resolvedCatalogId,
    charges,
  } as T);
  return list;
}

export function cookedDishCount(dishes: readonly CookedDishItem[] | undefined): number {
  if (!Array.isArray(dishes)) return 0;
  let total = 0;
  for (const d of dishes) {
    if (d.qty > 0) total += d.qty;
  }
  return total;
}

function cookedDishStallScore(d: CookedDishItem, rawQ: string, q: string): number {
  if (!q) return 1;
  if (d.id === rawQ) return -1;
  const n = d.name.toLowerCase();
  const r = d.recipeId.toLowerCase();
  if (n === q || r === q) return 0;
  if (n.includes(q) || q.includes(n)) return 1;
  return 2;
}

export function consumeCookedDish(
  dishes: CookedDishItem[],
  qty: number,
  preferNameOrId?: string,
  opts: { resellableOnly?: boolean; strictMatch?: boolean } = {},
): { consumed: number; sources: string[]; totalUnitCost: number; items: StallReturnItem[] } {
  let need = Math.max(0, Math.round(qty));
  if (need <= 0 || !Array.isArray(dishes) || !dishes.length) {
    return { consumed: 0, sources: [], totalUnitCost: 0, items: [] };
  }
  const rawQ = String(preferNameOrId ?? '').trim();
  const q = rawQ.toLowerCase();
  const qualRank = (qual?: string) => (qual === 'exquisite' ? 3 : qual === 'fine' ? 2 : qual === 'good' ? 1 : 0);
  const score = (d: CookedDishItem) => cookedDishStallScore(d, rawQ, q);
  const candidates = dishes
    .filter((d) => d.qty > 0 && (!opts.resellableOnly || !d.nonResellable) && (!opts.strictMatch || !rawQ || score(d) < 2))
    .sort((a, b) => score(a) - score(b) || qualRank(b.quality) - qualRank(a.quality));

  let consumed = 0;
  let totalUnitCost = 0;
  const sources: string[] = [];
  const items: StallReturnItem[] = [];
  for (const d of candidates) {
    if (need <= 0) break;
    const take = Math.min(need, d.qty);
    d.qty -= take;
    need -= take;
    consumed += take;
    totalUnitCost += take * d.unitCost;
    items.push({
      kind: 'cooked',
      name: d.name,
      qty: take,
      recipeId: d.recipeId,
      unitCost: Math.max(0, Math.round(d.unitCost)),
      foodGain: d.foodGain,
      funGain: d.funGain,
      tier: d.tier,
      ...(typeof d.energyGain === 'number' ? { energyGain: d.energyGain } : {}),
      ...(typeof d.cleanGain === 'number' ? { cleanGain: d.cleanGain } : {}),
      ...(d.quality ? { quality: d.quality } : {}),
      ...(d.qualityLabel ? { qualityLabel: d.qualityLabel } : {}),
      ...(d.cookedAt ? { cookedAt: d.cookedAt } : {}),
      ...(d.cuisineId ? { cuisineId: d.cuisineId } : {}),
      ...(d.customRecipe ? { customRecipe: true } : {}),
      ...(d.mealAllocation ? { mealAllocation: d.mealAllocation } : {}),
      ...(d.skipMealBuff ? { skipMealBuff: true } : {}),
      ...(d.fromShop ? { fromShop: d.fromShop } : {}),
      ...(d.makerName ? { makerName: d.makerName } : {}),
      ...(d.orderId ? { orderId: d.orderId } : {}),
      ...(d.source ? { source: d.source } : {}),
      ...(d.owner ? { owner: d.owner } : {}),
      ...(d.nonResellable ? { nonResellable: true } : {}),
    });
    sources.push(`自制${d.qualityLabel ? `【${d.qualityLabel}】` : ''}「${d.name}」×${take}`);
  }
  for (let i = dishes.length - 1; i >= 0; i--) {
    if (dishes[i].qty <= 0) dishes.splice(i, 1);
  }
  return { consumed, sources, totalUnitCost, items };
}

export function normStallRecords(raw: unknown, nowMs = Date.now()): StallRecord[] {
  if (!Array.isArray(raw)) return [];
  const validCats = new Set<StallCategory>(['produce', 'food', 'craft', 'writing', 'photo', 'music_media', 'art_print']);
  const out: StallRecord[] = [];
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Partial<StallRecord>;
    if (typeof o.id !== 'string' || !o.id || typeof o.item !== 'string' || !o.item) continue;
    const cat = validCats.has(o.category as StallCategory) ? (o.category as StallCategory) : 'food';
    const listedAtMs = typeof o.listedAtMs === 'number' && Number.isFinite(o.listedAtMs) && o.listedAtMs > 0
      ? o.listedAtMs
      : nowMs;
    const autoBuybackHours = typeof o.autoBuybackHours === 'number' && Number.isFinite(o.autoBuybackHours) && o.autoBuybackHours > 0
      ? o.autoBuybackHours
      : 72;
    const cashUnitCost = typeof o.cashUnitCost === 'number' && Number.isFinite(o.cashUnitCost) && o.cashUnitCost >= 0
      ? Math.round(o.cashUnitCost * 100) / 100
      : undefined;
    out.push({
      id: o.id,
      item: o.item,
      category: cat,
      unitPrice: Math.max(1, Math.round(Number(o.unitPrice) || 1)),
      stock: Math.max(0, Math.round(Number(o.stock ?? 1))),
      unitCost: Math.max(0, Math.round(Number(o.unitCost) || 0)),
      totalCost: Math.max(0, Math.round(Number(o.totalCost) || 0)),
      ...(cashUnitCost !== undefined ? { cashUnitCost } : {}),
      ...(o.payCurrency === 'whale' ? { payCurrency: 'whale' as const } : {}),
      ...(o.soldOffline === true ? { soldOffline: true } : {}),
      ...(o.freshMade === true ? { freshMade: true } : {}),
      ...(typeof o.soldQty === 'number' && Number.isFinite(o.soldQty) && o.soldQty > 0 ? { soldQty: Math.round(o.soldQty) } : {}),
      usedPantry: Math.max(0, Math.round(Number(o.usedPantry) || 0)),
      postedAt: typeof o.postedAt === 'string' ? o.postedAt : '',
      expiresAt: typeof o.expiresAt === 'string' ? o.expiresAt : '',
      listedAtMs,
      autoBuybackHours,
      ...(o.nonResellable ? { nonResellable: true } : {}),
      ...(Array.isArray(o.returnItems) ? { returnItems: normStallReturnItems(o.returnItems) } : {}),
      ...(typeof o.returnedAt === 'string' && o.returnedAt ? { returnedAt: o.returnedAt } : {}),
    });
  }
  return out.slice(-60);
}

/** 逐项校验来源快照：坏项丢掉，不因为一行烂数据把整批退货记录作废。 */
export function normStallReturnItems(raw: unknown): StallReturnItem[] {
  if (!Array.isArray(raw)) return [];
  const kinds = new Set<StallReturnItem['kind']>(['pantry', 'cooked', 'work', 'spec']);
  const out: StallReturnItem[] = [];
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Partial<StallReturnItem>;
    if (!kinds.has(o.kind as StallReturnItem['kind'])) continue;
    if (typeof o.name !== 'string' || !o.name) continue;
    const qty = Math.round(Number(o.qty) || 0);
    if (qty <= 0) continue;
    out.push({
      kind: o.kind as StallReturnItem['kind'],
      name: o.name,
      qty,
      ...(typeof o.itemId === 'string' && o.itemId ? { itemId: o.itemId } : {}),
      ...(o.origin === 'home-grown' || o.origin === 'ranch' || o.origin === 'town-buy' || o.origin === 'market' ? { origin: o.origin } : {}),
      ...(Number.isFinite(Number(o.unitCost)) ? { unitCost: Math.max(0, Math.round(Number(o.unitCost))) } : {}),
      ...(o.freshVeg === true ? { freshVeg: true } : {}),
      ...(typeof o.fromSeller === 'string' && o.fromSeller ? { fromSeller: o.fromSeller } : {}),
      ...(o.nonResellable === true ? { nonResellable: true } : {}),
      ...(typeof o.recipeId === 'string' && o.recipeId ? { recipeId: o.recipeId } : {}),
      ...(Number.isFinite(Number(o.foodGain)) ? { foodGain: Math.max(0, Number(o.foodGain)) } : {}),
      ...(Number.isFinite(Number(o.funGain)) ? { funGain: Math.max(0, Number(o.funGain)) } : {}),
      ...(typeof o.energyGain === 'number' && Number.isFinite(o.energyGain) && o.energyGain >= 0 ? { energyGain: o.energyGain } : {}),
      ...(typeof o.cleanGain === 'number' && Number.isFinite(o.cleanGain) && o.cleanGain >= 0 ? { cleanGain: o.cleanGain } : {}),
      ...(o.tier === 'simple' || o.tier === 'chef' || o.tier === 'feast' ? { tier: o.tier } : {}),
      ...(o.quality === 'common' || o.quality === 'good' || o.quality === 'fine' || o.quality === 'exquisite' ? { quality: o.quality } : {}),
      ...(typeof o.qualityLabel === 'string' && o.qualityLabel ? { qualityLabel: o.qualityLabel } : {}),
      ...(typeof o.cookedAt === 'string' && o.cookedAt ? { cookedAt: o.cookedAt } : {}),
      ...(typeof o.cuisineId === 'string' && COOKED_CUISINE_IDS.has(o.cuisineId) ? { cuisineId: o.cuisineId as CookedDishItem['cuisineId'] } : {}),
      ...(o.customRecipe === true ? { customRecipe: true } : {}),
      ...(o.mealAllocation && typeof o.mealAllocation === 'object' && !Array.isArray(o.mealAllocation) ? { mealAllocation: o.mealAllocation } : {}),
      ...(o.skipMealBuff === true ? { skipMealBuff: true } : {}),
      ...(typeof o.fromShop === 'string' && o.fromShop ? { fromShop: o.fromShop } : {}),
      ...(typeof o.makerName === 'string' && o.makerName ? { makerName: o.makerName } : {}),
      ...(typeof o.orderId === 'string' && o.orderId ? { orderId: o.orderId } : {}),
      ...(o.source === 'shop' || o.source === 'stall' || o.source === 'market' || o.source === 'cook' ? { source: o.source } : {}),
      ...(typeof o.owner === 'string' && o.owner ? { owner: o.owner } : {}),
      ...(typeof o.jobId === 'string' && o.jobId ? { jobId: o.jobId } : {}),
      ...(typeof o.jobName === 'string' && o.jobName ? { jobName: o.jobName } : {}),
      ...(typeof o.domain === 'string' && o.domain ? { domain: o.domain } : {}),
      ...(Number.isFinite(Number(o.value)) ? { value: Math.max(0, Math.round(Number(o.value))) } : {}),
      ...(typeof o.specId === 'string' && o.specId ? { specId: o.specId } : {}),
      ...(typeof o.instanceId === 'string' && o.instanceId ? { instanceId: o.instanceId } : {}),
      ...(typeof o.catalogId === 'string' && o.catalogId ? { catalogId: o.catalogId } : {}),
      ...(typeof o.tripId === 'string' && o.tripId ? { tripId: o.tripId } : {}),
      ...(typeof o.giftedPhotoId === 'string' && o.giftedPhotoId ? { giftedPhotoId: o.giftedPhotoId } : {}),
      ...(o.stallCategory === 'craft' || o.stallCategory === 'writing' || o.stallCategory === 'photo' ? { stallCategory: o.stallCategory } : {}),
      ...(typeof o.city === 'string' && o.city ? { city: o.city } : {}),
      ...(typeof o.category === 'string' && o.category ? { category: o.category } : {}),
    });
  }
  return out;
}

export function normSettledDeals(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((x): x is string => typeof x === 'string' && x.length > 0).slice(-200);
}

/**
 * 已本地预留、但尚未确认 Hub 是否落单的挂摊请求（单 19）。
 *
 * 先落盘预留再发 POST：一旦首发超时/5xx/429/401 等结果不确定，库存与资金已经真实扣走，
 * 只认 Hub 终态 `POST /v1/market/listings/requests/:clientRequestId/cancel` 的回执才能转正或退货。
 */
export interface PendingStallPost {
  hubUrl: string;
  petId: string;
  clientRequestId: string;
  requestFingerprint: string;
  townId: string;
  currency: 'whale' | 'legacy';
  itemName: string;
  stock: number;
  unitPrice: number;
  reservedCash: number;
  /** 复用 StallReturnItem 完整保留单 21 的品质/批次（quality / qualityLabel）等信息。 */
  reservedPantry: StallReturnItem[];
  reservedCooked: StallReturnItem[];
  reservedWorkOutputs: StallReturnItem[];
  reservedSpecialties: StallReturnItem[];
  uncertain: boolean;
  createdAt: string;
  /** 转正/对账重建摊位台账与延后扣精力所需；不参与建单幂等指纹。 */
  category?: StallCategory;
  energyCost?: number;
  unitCost?: number;
  totalCost?: number;
  cashUnitCost?: number;
  freshMade?: boolean;
  postedAt?: string;
  /** 该摊位预扣/实付在日桶的冲正凭据键（明确拒单/撤回时原日冲正一次）。 */
  curiositySpendKey?: string;
}

export function normPendingStallPosts(raw: unknown): PendingStallPost[] {
  if (!Array.isArray(raw)) return [];
  const validCats = new Set<StallCategory>(['produce', 'food', 'craft', 'writing', 'photo', 'music_media', 'art_print']);
  const out: PendingStallPost[] = [];
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Partial<PendingStallPost>;
    const hubUrl = typeof o.hubUrl === 'string' ? o.hubUrl.trim() : '';
    const petId = typeof o.petId === 'string' ? o.petId.trim() : '';
    const clientRequestId = typeof o.clientRequestId === 'string' ? o.clientRequestId.trim() : '';
    const itemName = typeof o.itemName === 'string' ? o.itemName.trim() : '';
    if (!hubUrl || !petId || !clientRequestId || !itemName) continue;
    const stock = Math.max(1, Math.round(Number(o.stock) || 0));
    const unitPrice = Math.max(1, Math.round(Number(o.unitPrice) || 0));
    const currency: 'whale' | 'legacy' = o.currency === 'whale' ? 'whale' : 'legacy';
    const reservedCash = Math.max(0, Math.round((Number(o.reservedCash) || 0) * 100) / 100);
    const category = validCats.has(o.category as StallCategory) ? o.category as StallCategory : undefined;
    const createdAt = typeof o.createdAt === 'string' && o.createdAt ? o.createdAt : '';
    out.push({
      hubUrl,
      petId,
      clientRequestId,
      requestFingerprint: typeof o.requestFingerprint === 'string' ? o.requestFingerprint : '',
      townId: typeof o.townId === 'string' ? o.townId : '',
      currency,
      itemName,
      stock,
      unitPrice,
      reservedCash,
      reservedPantry: normStallReturnItems(o.reservedPantry),
      reservedCooked: normStallReturnItems(o.reservedCooked),
      reservedWorkOutputs: normStallReturnItems(o.reservedWorkOutputs),
      reservedSpecialties: normStallReturnItems(o.reservedSpecialties),
      uncertain: o.uncertain === true,
      createdAt,
      ...(category ? { category } : {}),
      ...(Number.isFinite(Number(o.energyCost)) ? { energyCost: Math.max(0, Math.round(Number(o.energyCost))) } : {}),
      ...(Number.isFinite(Number(o.unitCost)) ? { unitCost: Math.max(1, Math.round(Number(o.unitCost))) } : {}),
      ...(Number.isFinite(Number(o.totalCost)) ? { totalCost: Math.max(0, Math.round(Number(o.totalCost))) } : {}),
      ...(Number.isFinite(Number(o.cashUnitCost)) ? { cashUnitCost: Math.max(0, Math.round(Number(o.cashUnitCost) * 100) / 100) } : {}),
      ...(o.freshMade === true ? { freshMade: true } : {}),
      ...(typeof o.postedAt === 'string' && o.postedAt ? { postedAt: o.postedAt } : {}),
      ...(typeof o.curiositySpendKey === 'string' && o.curiositySpendKey ? { curiositySpendKey: o.curiositySpendKey.slice(0, 160) } : {}),
    });
  }
  return out;
}

export function homeFarmSlots(tier: FarmHomeTier): number {
  return HOME_FARM_SLOTS[tier] ?? 1;
}

export function totalFarmSlots(state: { home: { tier: FarmHomeTier }; farm: FarmState }): number {
  return homeFarmSlots(state.home.tier) + (state.farm.leased ? LEASE_PLOT_COUNT : 0);
}

export function findSeed(q: string): SeedDef | null {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return null;
  const exactId = SEEDS.find((item) => item.id.toLowerCase() === s);
  if (exactId) return exactId;
  const exactName = SEEDS.find((item) => item.name.toLowerCase() === s);
  if (exactName) return exactName;
  const exactAlias = SEEDS.find((item) => item.aliases.some((a) => a.toLowerCase() === s));
  if (exactAlias) return exactAlias;

  let best: SeedDef | null = null;
  let bestScore = 0;
  for (const item of SEEDS) {
    const nl = item.name.toLowerCase();
    if (nl.includes(s) && s.length > bestScore) {
      best = item;
      bestScore = s.length;
    }
    for (const a of item.aliases) {
      const al = a.toLowerCase();
      if (al && (s.includes(al) || al.includes(s))) {
        const len = Math.min(al.length, s.length);
        if (len > bestScore) {
          best = item;
          bestScore = len;
        }
      }
    }
  }
  return best;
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

export interface EstateRemaining {
  minutesLeft: number;
  hoursLeft: number;
  daysLeft: number;
  remainingText: string;
  remainingShort: string;
}

/** 未成熟剩余时间统一格式化：>0ms 绝不产出 0 天/0 小时/0 分钟。 */
export function formatEstateRemaining(remMs: number): EstateRemaining {
  if (!Number.isFinite(remMs) || remMs <= 0) {
    return { minutesLeft: 0, hoursLeft: 0, daysLeft: 0, remainingText: '', remainingShort: '' };
  }
  const minutesLeft = Math.max(1, Math.ceil(remMs / 60_000));
  const hoursLeft = Math.max(0.1, Math.ceil((remMs / 3_600_000) * 10) / 10);
  const daysLeft = Math.max(0.1, Math.ceil((remMs / 86_400_000) * 10) / 10);
  let remainingText: string;
  let remainingShort: string;
  if (remMs >= 86_400_000) {
    remainingText = `还差 ${daysLeft} 天`;
    remainingShort = `${daysLeft}天`;
  } else if (remMs >= 3_600_000) {
    const h = Math.floor(minutesLeft / 60);
    const m = minutesLeft % 60;
    remainingText = m === 0 ? `还差 ${h} 小时` : `还差 ${h} 小时 ${m} 分钟`;
    remainingShort = `${hoursLeft}小时`;
  } else if (remMs >= 60_000) {
    remainingText = `还差 ${minutesLeft} 分钟`;
    remainingShort = `${minutesLeft}分钟`;
  } else {
    remainingText = '马上就好（不到 1 分钟）';
    remainingShort = '<1分钟';
  }
  return { minutesLeft, hoursLeft, daysLeft, remainingText, remainingShort };
}

/** 未成熟进度百分比不得显示 100%。 */
export function formatEstateProgressPct(progress: number, ready: boolean): number {
  if (ready) return 100;
  const p = Number.isFinite(progress) ? progress : 0;
  return Math.min(99, Math.max(0, Math.floor(p * 100)));
}

export interface FarmPlotView extends FarmPlot {
  progress: number;
  progressPct: number;
  hoursLeft: number;
  daysLeft: number;
  remainingText: string;
  remainingShort: string;
  ready: boolean;
  wateredToday: boolean;
  expectedYield: number;
}

export function farmPlotView(plot: FarmPlot, now: Date): FarmPlotView {
  const startMs = Date.parse(plot.plantedAt);
  const endMs = Date.parse(plot.matureAt);
  const nowMs = now.getTime();
  const totalMs = Math.max(3_600_000, endMs - startMs);
  const elapsedMs = Math.max(0, nowMs - startMs);
  const progress = Math.max(0, Math.min(1, Number.isFinite(startMs) && Number.isFinite(endMs) ? elapsedMs / totalMs : 0));
  const remMs = Number.isFinite(endMs) ? Math.max(0, endMs - nowMs) : 0;
  // 枯苗既非熟菜也非待浇水作物，只等清理，绝不能进收割/提醒链路。
  const ready = !plot.withered && Number.isFinite(endMs) && nowMs >= endMs;
  const rem = formatEstateRemaining(remMs);
  const progressPct = formatEstateProgressPct(progress, ready);
  const today = fmtLocalDay(now);
  const wateredToday = plot.wateredDay === today;
  const fert = plot.fertilizer ? findFertilizer(plot.fertilizer.id) : null;
  const expectedYield = plot.withered ? 0 : plot.baseYield + (plot.waterCount >= 2 ? 1 : 0) + (plot.solarBonus ? 1 : 0) + (fert?.extraYield ?? 0);
  return {
    ...plot,
    progress,
    progressPct,
    hoursLeft: rem.hoursLeft,
    daysLeft: rem.daysLeft,
    remainingText: rem.remainingText,
    remainingShort: rem.remainingShort,
    ready,
    wateredToday,
    expectedYield,
  };
}

export function addPantryItem(
  pantry: PantryItem[],
  item: Omit<PantryItem, 'id'>,
): PantryItem[] {
  const qty = Math.max(0, Math.round(item.qty));
  if (!item.name.trim() || qty <= 0) return pantry;
  const inferred = inferIngredientId(item.name, item.itemId);
  const itemId = item.itemId || inferred.itemId;
  const kind = item.kind || inferred.kind;
  const unitCost = Math.max(0, Math.round(item.unitCost));
  const hit = pantry.find((x) =>
    !!x.unverifiedBatch === !!item.unverifiedBatch
    && (x.itemId || inferIngredientId(x.name).itemId) === itemId
    && x.name === item.name
    && x.origin === item.origin
    && (x.fromSeller || '') === (item.fromSeller || '')
    && Boolean(x.nonResellable) === Boolean(item.nonResellable)
    && Math.round(x.unitCost) === unitCost
    && (x.quality ?? '') === (item.quality ?? ''),
  );
  const validQuality = isOutputQualityId(item.quality) ? item.quality : undefined;
  const qualityLabelPatch = validQuality && !item.qualityLabel
    ? { qualityLabel: OUTPUT_QUALITY_META[validQuality].label }
    : {};
  if (hit) {
    hit.qty += qty;
    hit.itemId = itemId;
    hit.kind = kind;
    hit.acquiredAt = item.acquiredAt;
    if (validQuality && !hit.qualityLabel) hit.qualityLabel = item.qualityLabel || OUTPUT_QUALITY_META[validQuality].label;
    return pantry;
  }
  pantry.push({
    id: `pan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    ...item,
    ...qualityLabelPatch,
    itemId,
    kind,
    qty,
  });
  return pantry;
}

function isEdiblePantryItem(x: PantryItem): boolean {
  const k = x.kind ?? inferIngredientId(x.name, x.itemId).kind;
  return k !== 'craft_mat';
}

export function pantryCount(
  pantry: readonly PantryItem[],
  opts: { homeOnly?: boolean; edibleOnly?: boolean; resellableOnly?: boolean; ingredientIds?: readonly string[]; pantryIds?: readonly string[]; exactQuality?: string } = {},
): number {
  const idSet = opts.ingredientIds?.length ? new Set(opts.ingredientIds) : null;
  const pantryIdSet = opts.pantryIds?.length ? new Set(opts.pantryIds) : null;
  let total = 0;
  for (const x of pantry) {
    if (opts.homeOnly && x.origin !== 'home-grown' && x.origin !== 'ranch') continue;
    if (opts.edibleOnly && !isEdiblePantryItem(x)) continue;
    if (opts.resellableOnly && x.nonResellable) continue;
    if (opts.exactQuality !== undefined && (x.quality ?? '') !== opts.exactQuality) continue;
    if (pantryIdSet && !pantryIdSet.has(x.id)) continue;
    if (idSet && !idSet.has(x.itemId || inferIngredientId(x.name).itemId)) continue;
    if (x.qty > 0) total += x.qty;
  }
  return total;
}

export function pantryCountByIds(pantry: readonly PantryItem[], ingredientIds: readonly string[]): number {
  const idSet = new Set(ingredientIds);
  let total = 0;
  for (const x of pantry) {
    if (x.qty <= 0) continue;
    const id = x.itemId || inferIngredientId(x.name).itemId;
    if (idSet.has(id)) total += x.qty;
  }
  return total;
}

function selectPantryCandidates(
  pantry: readonly PantryItem[],
  opts: {
    homeOnly?: boolean;
    edibleOnly?: boolean;
    resellableOnly?: boolean;
    ingredientIds?: readonly string[];
    pantryIds?: readonly string[];
    preferIngredientIds?: readonly string[];
    exactQuality?: string;
  } = {},
): PantryItem[] {
  const strictSet = opts.ingredientIds?.length ? new Set(opts.ingredientIds) : null;
  const pantryIdSet = opts.pantryIds?.length ? new Set(opts.pantryIds) : null;
  const preferSet = opts.preferIngredientIds?.length ? new Set(opts.preferIngredientIds) : null;
  const rank = (o: PantryItem['origin']) => (o === 'home-grown' ? 0 : o === 'ranch' ? 1 : o === 'town-buy' ? 2 : 3);
  return pantry
    .filter((x) => x.qty > 0
      && (!opts.homeOnly || x.origin === 'home-grown' || x.origin === 'ranch')
      && (!opts.edibleOnly || isEdiblePantryItem(x))
      && (!opts.resellableOnly || !x.nonResellable)
      && (!pantryIdSet || pantryIdSet.has(x.id))
      && (opts.exactQuality === undefined || (x.quality ?? '') === opts.exactQuality)
      && (!strictSet || strictSet.has(x.itemId || inferIngredientId(x.name).itemId)))
    .sort((a, b) => {
      if (preferSet) {
        const aHit = preferSet.has(a.itemId || inferIngredientId(a.name).itemId) ? 0 : 1;
        const bHit = preferSet.has(b.itemId || inferIngredientId(b.name).itemId) ? 0 : 1;
        if (aHit !== bHit) return aHit - bHit;
      }
      return qualityRank(a.quality) - qualityRank(b.quality)
        || rank(a.origin) - rank(b.origin);
    });
}

export function peekPantryUnitCost(
  pantry: readonly PantryItem[],
  qty: number,
  opts: {
    homeOnly?: boolean;
    edibleOnly?: boolean;
    resellableOnly?: boolean;
    ingredientIds?: readonly string[];
    pantryIds?: readonly string[];
    preferIngredientIds?: readonly string[];
    exactQuality?: string;
  } = {},
): number {
  let need = Math.max(0, Math.round(qty));
  if (need <= 0) return 0;
  let totalUnitCost = 0;
  for (const item of selectPantryCandidates(pantry, opts)) {
    if (need <= 0) break;
    const take = Math.min(need, item.qty);
    need -= take;
    totalUnitCost += take * item.unitCost;
  }
  return totalUnitCost;
}

export function consumePantry(
  pantry: PantryItem[],
  qty: number,
  opts: {
    homeOnly?: boolean;
    edibleOnly?: boolean;
    resellableOnly?: boolean;
    ingredientIds?: readonly string[];
    pantryIds?: readonly string[];
    preferIngredientIds?: readonly string[];
    exactQuality?: string;
  } = {},
): { consumed: number; sources: string[]; totalUnitCost: number; items: StallReturnItem[] } {
  let need = Math.max(0, Math.round(qty));
  if (need <= 0) return { consumed: 0, sources: [], totalUnitCost: 0, items: [] };
  const candidates = selectPantryCandidates(pantry, opts);

  let consumed = 0;
  let totalUnitCost = 0;
  const sources: string[] = [];
  const items: StallReturnItem[] = [];
  for (const item of candidates) {
    if (need <= 0) break;
    const take = Math.min(need, item.qty);
    item.qty -= take;
    need -= take;
    consumed += take;
    totalUnitCost += take * item.unitCost;
    items.push({
      kind: 'pantry',
      name: item.name,
      qty: take,
      ...(item.itemId ? { itemId: item.itemId } : {}),
      origin: item.origin,
      unitCost: Math.max(0, Math.round(item.unitCost)),
      ...(item.freshVeg ? { freshVeg: true } : {}),
      ...(item.fromSeller ? { fromSeller: item.fromSeller } : {}),
      ...(item.nonResellable ? { nonResellable: true } : {}),
      ...(item.quality ? { quality: item.quality, qualityLabel: item.qualityLabel ?? OUTPUT_QUALITY_META[item.quality].label } : {}),
    });
    const fromLabel = item.origin === 'home-grown'
      ? `自种「${item.name}」×${take}`
      : item.origin === 'ranch'
        ? `自家牧场「${item.name}」×${take}`
        : item.origin === 'town-buy'
          ? `向${item.fromSeller || '街坊'}买的「${item.name}」×${take}`
          : `早市备的「${item.name}」×${take}`;
    sources.push(fromLabel);
  }
  for (let i = pantry.length - 1; i >= 0; i--) {
    if (pantry[i].qty <= 0) pantry.splice(i, 1);
  }
  return { consumed, sources, totalUnitCost, items };
}

export interface ConsumedPantryDetail {
  itemId: string;
  name: string;
  origin: PantryItem['origin'];
  quality?: OutputQualityId;
  qty: number;
}

export function consumePantryByIngredient(
  pantry: PantryItem[],
  ingredientIds: readonly string[],
  qty: number,
  refundItems?: PantryItem[],
): { consumed: number; sources: string[]; totalUnitCost: number; consumedDetails: ConsumedPantryDetail[] } {
  let need = Math.max(0, Math.round(qty));
  if (need <= 0) return { consumed: 0, sources: [], totalUnitCost: 0, consumedDetails: [] };
  const idSet = new Set(ingredientIds);
  const rank = (o: PantryItem['origin']) => (o === 'home-grown' ? 0 : o === 'ranch' ? 1 : o === 'town-buy' ? 2 : 3);
  const idxMap = new Map(pantry.map((p, i) => [p, i] as const));
  const candidates = pantry
    .filter((x) => x.qty > 0 && idSet.has(x.itemId || inferIngredientId(x.name).itemId))
    .sort((a, b) => qualityRank(a.quality) - qualityRank(b.quality)
      || rank(a.origin) - rank(b.origin)
      || (idxMap.get(a) ?? 0) - (idxMap.get(b) ?? 0));

  let consumed = 0;
  let totalUnitCost = 0;
  const sources: string[] = [];
  const consumedDetails: ConsumedPantryDetail[] = [];
  for (const item of candidates) {
    if (need <= 0) break;
    const take = Math.min(need, item.qty);
    refundItems?.push({ ...item, qty: take });
    item.qty -= take;
    need -= take;
    consumed += take;
    totalUnitCost += take * item.unitCost;
    sources.push(`${item.name}×${take}`);
    consumedDetails.push({
      itemId: item.itemId || inferIngredientId(item.name).itemId,
      name: item.name,
      origin: item.origin,
      ...(item.quality ? { quality: item.quality } : {}),
      qty: take,
    });
  }
  for (let i = pantry.length - 1; i >= 0; i--) {
    if (pantry[i].qty <= 0) pantry.splice(i, 1);
  }
  return { consumed, sources, totalUnitCost, consumedDetails };
}

/** 鱼市街单摊仅一种品质：返回可与当前过滤条件吻合、够数的单一品质桶；无则返回跨品质分摊提示。 */
export function findStallSingleQuality(
  pantry: readonly PantryItem[],
  qty: number,
  opts: {
    homeOnly?: boolean;
    edibleOnly?: boolean;
    resellableOnly?: boolean;
    ingredientIds?: readonly string[];
    pantryIds?: readonly string[];
    preferIngredientIds?: readonly string[];
  } = {},
): { ok: true; qualityKey: string } | { ok: false; reason: string; groups: Array<{ qualityKey: string; qty: number }> } {
  const need = Math.max(0, Math.round(qty));
  const candidates = selectPantryCandidates(pantry, opts);
  const groupMap = new Map<string, number>();
  for (const p of candidates) {
    const k = p.quality ?? '';
    groupMap.set(k, (groupMap.get(k) ?? 0) + p.qty);
  }
  const groups = Array.from(groupMap.entries()).map(([qualityKey, qty]) => ({ qualityKey, qty }));
  if (need <= 0) return { ok: true, qualityKey: groups[0]?.qualityKey ?? '' };
  // 取候选排序下先出现的、够数的单一品质桶（保持默认低品质优先顺序）
  for (const p of candidates) {
    const k = p.quality ?? '';
    if ((groupMap.get(k) ?? 0) >= need) return { ok: true, qualityKey: k };
  }
  // 旧批无品质（''）与显式 common 属于不同锁批，绝不合并成「普通×N」误导可一次上架数量。
  const labelOf = (qualityKey: string) => (qualityKey && (OUTPUT_QUALITY_META as Record<string, { label: string }>)[qualityKey]?.label) || '普通';
  const labelCounts = new Map<string, number>();
  for (const g of groups) {
    const base = labelOf(g.qualityKey);
    labelCounts.set(base, (labelCounts.get(base) ?? 0) + 1);
  }
  const splitText = groups.length
    ? groups.map((g) => {
        const base = labelOf(g.qualityKey);
        const lab = (labelCounts.get(base) ?? 0) > 1
          ? (g.qualityKey ? `${base}(显式)` : '普通(旧批无品质)')
          : base;
        return `${lab}×${g.qty}`;
      }).join('、')
    : '0';
  return {
    ok: false,
    reason: `存在不同品质批次，请按品质分摊上架（需 ${need} 份，单一品质可售余量：${splitText}，分属两批不可混挂）。`,
    groups,
  };
}

/* -------------------- 多选一配方原子选料 -------------------- */

export interface RecipeIngredientNeed {
  label?: string;
  anyOf: readonly string[];
  qty: number;
}

export interface PlannedConsumptionTake {
  pantryIndex: number;
  qty: number;
}

export interface PlannedConsumptionSlot {
  index: number;
  label: string;
  qty: number;
  anyOf: readonly string[];
  takes: PlannedConsumptionTake[];
}

export interface PlannedPantryConsumption {
  ok: true;
  slots: PlannedConsumptionSlot[];
}

export interface FailedPantryPlanCandidate {
  itemId: string;
  name: string;
  qty: number;
  quality?: OutputQualityId;
}

export interface FailedPantryPlan {
  ok: false;
  reason: string;
  candidates: FailedPantryPlanCandidate[];
}

export type PantryConsumptionPlan = PlannedPantryConsumption | FailedPantryPlan;

export type PantryQualityFilter = OutputQualityId | 'ungraded';

export interface PlannedDefaultPickItem {
  itemId: string;
  name: string;
  origin: PantryItem['origin'];
  quality?: OutputQualityId;
  qualityLabel: string;
  qty: number;
}

const FARM_EXTRA_INGREDIENT_NAMES: Readonly<Record<string, string>> = {
  egg: '鲜鸡蛋',
  milk: '鲜牛奶',
  quail_egg: '鹌鹑蛋',
  duck_egg: '鸭蛋',
  pigeon_egg: '鸽蛋',
  goose_egg: '鹅蛋',
  goat_milk: '鲜羊奶',
  chicken_meat: '土鸡肉',
  beef: '牛肉',
  duck_meat: '鸭肉',
  pigeon_meat: '鸽肉',
  mutton: '羊肉',
  pork: '猪肉',
  fresh_fish: '鲜鱼',
  crucian_fish: '嫩鲫鱼',
  river_shrimp: '鲜河虾',
  black_carp: '青鱼',
  mandarin_fish: '肥鳜鱼',
  pearl: '淡水珍珠',
  goose_down: '落羽鹅绒',
  rabbit_fur: '白兔绒',
  beeswax: '天然蜂蜡',
  silk_cocoon: '羽化空蚕茧',
  wool: '细羊毛',
  lz_gourd_blank: '葫芦坯',
  bj_tuer_blank: '素坯兔儿爷',
  organic_fertilizer: '有机花肥',
  fish_bait: '鱼饵',
  honey: '百花蜂蜜',
  spice_pack: '花椒料包',
  sweet_sauce: '京式甜面酱',
  lily_dry: '兰州甜百合干',
  wild_rice_stem: '春笋',
  chestnut: '怀柔板栗仁',
};

export function farmIngredientDisplayName(id: string): string {
  const raw = String(id || '').trim();
  const low = raw.toLowerCase();
  if (!low) return '';
  const seed = SEEDS.find((s) => s.id.toLowerCase() === low);
  if (seed) return seed.name;
  return FARM_EXTRA_INGREDIENT_NAMES[low] ?? raw;
}

const CHOICE_NEGATION_RE = /^(?:不要|不用|别用|不选|排除|去掉|除了|非|not\b|no\b|exclude\b|without\b|except\b)|(?:不要|不用|别用|不选|排除)/i;

export function validateRawIngredientChoices(
  raw: unknown,
): { ok: true; choices?: Record<string, string> } | { ok: false; reason: string } {
  if (raw === undefined) return { ok: true, choices: undefined };
  if (raw === null) {
    return { ok: false, reason: 'ingredientChoices 显式传了 null，已拒绝本次选料（零扣料）；不选料请直接省略该参数。' };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'ingredientChoices 必须是键值对对象（例如 {"主料": "spinach:good"}），已拒绝本次选料（零扣料）。' };
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length === 0) {
    return { ok: false, reason: 'ingredientChoices 不能是空对象，已拒绝本次选料（零扣料）；不选料请直接省略该参数。' };
  }
  const out: Record<string, string> = Object.create(null);
  for (const [k, v] of entries) {
    const key = String(k ?? '').trim();
    if (!key) {
      return { ok: false, reason: 'ingredientChoices 包含空白键名，已拒绝本次选料（零扣料）。' };
    }
    if (typeof v !== 'string' || !v.trim()) {
      return { ok: false, reason: `ingredientChoices 键「${key}」的值为空或非字符串，已拒绝本次选料（零扣料）。` };
    }
    const val = v.trim();
    if (CHOICE_NEGATION_RE.test(val)) {
      return { ok: false, reason: `ingredientChoices 键「${key}」的值「${val}」包含否定/排除写法，请直接指定要使用的原料名或 id（零扣料）。` };
    }
    if (Object.prototype.hasOwnProperty.call(out, key) && out[key] !== val) {
      return { ok: false, reason: `ingredientChoices 键「${key}」存在冲突取值，已拒绝本次选料（零扣料）。` };
    }
    out[key] = val;
  }
  return { ok: true, choices: out };
}

function parseQualityToken(tok: string): PantryQualityFilter | undefined {
  const t = String(tok ?? '').trim().toLowerCase();
  if (t === 'ungraded' || t === 'none' || t === '无级' || t === '老档') return 'ungraded';
  if (t === 'common' || t === 'normal' || t === '普通') return 'common';
  if (t === 'good' || t === '良品' || t === '良好') return 'good';
  if (t === 'fine' || t === '精品') return 'fine';
  if (t === 'exquisite' || t === 'masterwork' || t === '臻品') return 'exquisite';
  return undefined;
}

function formatQualityFilterLabel(q?: PantryQualityFilter): string {
  if (!q) return '';
  if (q === 'ungraded') return '无级';
  return OUTPUT_QUALITY_META[q].label;
}

function matchesQualityFilter(itemQuality: OutputQualityId | undefined, filter?: PantryQualityFilter): boolean {
  if (!filter) return true;
  if (filter === 'ungraded') return itemQuality === undefined;
  return itemQuality === filter;
}

function parseChoiceQuery(raw: string): { head: string; quality?: PantryQualityFilter; badSuffix?: string } {
  const s = String(raw ?? '').trim();
  const parts = s.split(/[:：]/);
  if (parts.length > 2) {
    return { head: s, badSuffix: parts.slice(2).join(':') };
  }
  if (parts.length === 2) {
    const head = parts[0]!.trim();
    const suffix = parts[1]!.trim();
    const q = parseQualityToken(suffix);
    if (!q) return { head: s, badSuffix: suffix || '空后缀' };
    return { head, quality: q };
  }
  return { head: s };
}

function resolveChoiceCandidate(head: string, anyOf: readonly string[]): string | undefined {
  // 只允许全值精确命中单个合法标的（id/中文名/别名），绝不做子串模糊匹配；后缀只允许一个合法品质词。
  const low = String(head ?? '').trim().toLowerCase();
  if (!low) return undefined;
  for (const id of anyOf) {
    const idLow = id.toLowerCase();
    if (idLow === low) return id;
    const seed = SEEDS.find((s) => s.id.toLowerCase() === idLow);
    if (seed && (seed.name.toLowerCase() === low || seed.aliases.some((a) => a.toLowerCase() === low))) return id;
    const extraName = FARM_EXTRA_INGREDIENT_NAMES[idLow];
    if (extraName && extraName.toLowerCase() === low) return id;
    const display = farmIngredientDisplayName(id).toLowerCase();
    if (display && display === low) return id;
  }
  return undefined;
}

interface MatchedSlotChoice {
  key: string;
  rawValue: string;
  candidateId?: string;
  quality?: PantryQualityFilter;
  badSuffix?: string;
  badCandidateHead?: string;
}

function resolveCandidateKeyExact(rawKey: string, anyOf: readonly string[]): string | undefined {
  const q = String(rawKey ?? '').trim().toLowerCase();
  if (!q) return undefined;
  for (const id of anyOf) {
    const low = id.toLowerCase();
    if (low === q) return id;
    const seed = SEEDS.find((s) => s.id.toLowerCase() === low);
    if (seed && (seed.name.toLowerCase() === q || seed.aliases.some((a) => a.toLowerCase() === q))) return id;
    const extra = FARM_EXTRA_INGREDIENT_NAMES[low];
    if (extra && extra.toLowerCase() === q) return id;
  }
  return undefined;
}

function collectSlotChoices(
  req: RecipeIngredientNeed,
  index: number,
  choices?: Record<string, string>,
): MatchedSlotChoice[] {
  if (!choices) return [];
  const labelKey = String(req.label ?? '').trim();
  const idxKey = String(index);
  const matched: MatchedSlotChoice[] = [];

  for (const [rawKey, rawVal] of Object.entries(choices)) {
    const key = String(rawKey).trim();
    const val = String(rawVal).trim();
    const isLabel = Boolean(labelKey && key === labelKey);
    const isIdx = key === idxKey;
    let keyCandidateId: string | undefined;
    if (!isLabel && !isIdx) {
      keyCandidateId = resolveCandidateKeyExact(key, req.anyOf);
      if (!keyCandidateId) continue;
    }

    const bareQ = parseQualityToken(val);
    if (bareQ) {
      const targetCand = keyCandidateId ?? (req.anyOf.length === 1 ? req.anyOf[0] : undefined);
      matched.push({ key, rawValue: val, ...(targetCand ? { candidateId: targetCand } : {}), quality: bareQ });
      continue;
    }

    const parsed = parseChoiceQuery(val);
    if (parsed.badSuffix !== undefined) {
      matched.push({ key, rawValue: val, badSuffix: parsed.badSuffix });
      continue;
    }

    const cand = resolveChoiceCandidate(parsed.head, req.anyOf);
    // 保留 { sweet_potato: 'spinach' } 兼容：当以候选 id/别名作键且值为另一个合法原料（不带品质后缀）时，单候选固定槽跳过，交给重叠多候选槽消费
    if (!isLabel && !isIdx && !parsed.quality && req.anyOf.length <= 1 && !cand && inferIngredientId(val).matched) {
      continue;
    }
    if (!cand) {
      matched.push({ key, rawValue: val, badCandidateHead: parsed.head });
      continue;
    }
    matched.push({ key, rawValue: val, candidateId: cand, ...(parsed.quality ? { quality: parsed.quality } : {}) });
  }
  return matched;
}

/**
 * 选料与配方槽位的纯校验（不读库存、不扣料）：原始类型/否定/冲突/未消费键/非法后缀/非法候选。
 * 供工具入口在护栏、预占与任何支出之前统一拒绝；与 planRecipeIngredientConsumption 同口径。
 */
export function validateIngredientChoicesForRecipe(
  ingredients: readonly RecipeIngredientNeed[],
  choices?: unknown,
): { ok: true; choices?: Record<string, string> } | { ok: false; reason: string } {
  const checked = validateRawIngredientChoices(choices);
  if (!checked.ok) return checked;
  const clean = checked.choices;
  if (!clean) return { ok: true, choices: undefined };
  const consumedKeys = new Set<string>();
  for (let index = 0; index < ingredients.length; index++) {
    const req = ingredients[index]!;
    const label = req.label ?? `槽位${index + 1}`;
    const matches = collectSlotChoices(req, index, clean);
    if (matches.length === 0) continue;
    for (const m of matches) {
      if (m.badSuffix !== undefined) {
        return { ok: false, reason: `槽位「${label}」指定的品质后缀「${m.badSuffix}」不在合法品质（普通/良品/精品/臻品/无级）内，已拒绝选料。` };
      }
      if (m.badCandidateHead !== undefined) {
        const allowedNames = req.anyOf.map((id) => farmIngredientDisplayName(id)).join('/');
        return { ok: false, reason: `槽位「${label}」指定的原料「${m.badCandidateHead}」不在可选范围内（需为：${allowedNames}）。已拒绝选料（零扣料）。` };
      }
    }
    let chosenCand: string | undefined;
    let chosenQuality: PantryQualityFilter | undefined;
    for (const m of matches) {
      if (m.candidateId) {
        if (chosenCand && chosenCand.toLowerCase() !== m.candidateId.toLowerCase()) {
          return { ok: false, reason: `槽位「${label}」收到冲突的选料指定（${matches.map((x) => `${x.key}=${x.rawValue}`).join(' vs ')}），已拒绝选料（零扣料）。` };
        }
        chosenCand = m.candidateId;
      }
      if (m.quality) {
        if (chosenQuality && chosenQuality !== m.quality) {
          return { ok: false, reason: `槽位「${label}」收到冲突的品质指定（${matches.map((x) => `${x.key}=${x.rawValue}`).join(' vs ')}），已拒绝选料（零扣料）。` };
        }
        chosenQuality = m.quality;
      }
      consumedKeys.add(m.key);
    }
  }
  const unconsumed = Object.keys(clean).filter((k) => !consumedKeys.has(k));
  if (unconsumed.length > 0) {
    return { ok: false, reason: `存在未匹配到任何配方槽位的选料键：${unconsumed.join('、')}，已拒绝选料（零扣料）。` };
  }
  return { ok: true, choices: clean };
}

export function planRecipeIngredientConsumption(
  pantry: readonly PantryItem[],
  ingredients: readonly RecipeIngredientNeed[],
  choices?: unknown,
): PantryConsumptionPlan {
  const checkedChoices = validateRawIngredientChoices(choices);
  if (!checkedChoices.ok) {
    return { ok: false, reason: checkedChoices.reason, candidates: [] };
  }
  const cleanChoices = checkedChoices.choices;
  const rem = pantry.map((p) => Math.max(0, Math.round(Number(p.qty) || 0)));
  const itemOf = (i: number) => pantry[i]!;
  const idOf = (p: PantryItem) => p.itemId || inferIngredientId(p.name).itemId;
  const originGroupOf = (o: PantryItem['origin']): 'home' | 'buy' => (o === 'home-grown' || o === 'ranch' ? 'home' : 'buy');
  const originGroupRank = (g: 'home' | 'buy') => (g === 'home' ? 0 : 1);
  const originRank = (o: PantryItem['origin']) => (o === 'home-grown' ? 0 : o === 'ranch' ? 1 : o === 'town-buy' ? 2 : 3);
  const batchQualityRank = (q?: OutputQualityId) => (
    q === undefined ? 0 : q === 'common' ? 1 : q === 'good' ? 2 : q === 'fine' ? 3 : 4
  );

  const collectRemainders = (ids: readonly string[], qFilter?: PantryQualityFilter): FailedPantryPlanCandidate[] => {
    const agg = new Map<string, FailedPantryPlanCandidate>();
    for (let i = 0; i < pantry.length; i++) {
      const p = itemOf(i);
      const id = idOf(p);
      if (!ids.some((x) => x.toLowerCase() === id.toLowerCase())) continue;
      if (!matchesQualityFilter(p.quality, qFilter)) continue;
      const k = `${id}|${p.quality ?? ''}`;
      const cur = agg.get(k);
      const avail = rem[i] ?? 0;
      if (cur) cur.qty += avail;
      else agg.set(k, { itemId: id, name: p.name, qty: avail, ...(p.quality ? { quality: p.quality } : {}) });
    }
    const out = Array.from(agg.values());
    for (const id of ids) {
      if (!out.some((x) => x.itemId.toLowerCase() === id.toLowerCase())) {
        out.push({ itemId: id, name: farmIngredientDisplayName(id), qty: 0 });
      }
    }
    return out;
  };
  const fmtRemain = (cs: FailedPantryPlanCandidate[]) =>
    cs.map((c) => `${c.name}${c.quality ? `[${OUTPUT_QUALITY_META[c.quality].label}]` : ''}×${c.qty}`).join('、');

  type SlotPlan = {
    index: number;
    label: string;
    qty: number;
    anyOf: readonly string[];
    fixed: boolean;
    candidateId?: string;
    quality?: PantryQualityFilter;
    takes?: PlannedConsumptionTake[];
  };
  const slots: SlotPlan[] = [];
  const consumedKeys = new Set<string>();
  for (let index = 0; index < ingredients.length; index++) {
    const req = ingredients[index]!;
    const label = req.label ?? `槽位${index + 1}`;
    const qty = Math.max(0, Math.round(Number(req.qty) || 0));
    const matches = collectSlotChoices(req, index, cleanChoices);
    if (matches.length > 0) {
      for (const m of matches) {
        if (m.badSuffix !== undefined) {
          const candidates = collectRemainders(req.anyOf);
          return {
            ok: false,
            reason: `槽位「${label}」指定的品质后缀「${m.badSuffix}」不在合法品质（普通/良品/精品/臻品/无级）内，已拒绝选料。各候选余量：${fmtRemain(candidates)}`,
            candidates,
          };
        }
        if (m.badCandidateHead !== undefined) {
          const candidates = collectRemainders(req.anyOf);
          const allowedNames = req.anyOf.map((id) => farmIngredientDisplayName(id)).join('/');
          return {
            ok: false,
            reason: `槽位「${label}」指定的原料「${m.badCandidateHead}」不在可选范围内（需为：${allowedNames}）。各候选余量：${fmtRemain(candidates)}`,
            candidates,
          };
        }
      }
      // 同一槽位若被多个键命中，必须指向一致的候选与品质，冲突一律零扣拒收
      let chosenCand: string | undefined;
      let chosenQuality: PantryQualityFilter | undefined;
      for (const m of matches) {
        if (m.candidateId) {
          if (chosenCand && chosenCand.toLowerCase() !== m.candidateId.toLowerCase()) {
            const candidates = collectRemainders(req.anyOf);
            return {
              ok: false,
              reason: `槽位「${label}」收到冲突的选料指定（${matches.map((x) => `${x.key}=${x.rawValue}`).join(' vs ')}），已拒绝选料（零扣料）。各候选余量：${fmtRemain(candidates)}`,
              candidates,
            };
          }
          chosenCand = m.candidateId;
        }
        if (m.quality) {
          if (chosenQuality && chosenQuality !== m.quality) {
            const candidates = collectRemainders(req.anyOf);
            return {
              ok: false,
              reason: `槽位「${label}」收到冲突的品质指定（${matches.map((x) => `${x.key}=${x.rawValue}`).join(' vs ')}），已拒绝选料（零扣料）。各候选余量：${fmtRemain(candidates)}`,
              candidates,
            };
          }
          chosenQuality = m.quality;
        }
        consumedKeys.add(m.key);
      }
      const fixedId = chosenCand ?? (req.anyOf.length === 1 ? req.anyOf[0] : undefined);
      slots.push({
        index,
        label,
        qty,
        anyOf: req.anyOf,
        fixed: Boolean(fixedId),
        ...(fixedId ? { candidateId: fixedId } : {}),
        ...(chosenQuality ? { quality: chosenQuality } : {}),
      });
    } else {
      const fixedId = req.anyOf.length === 1 ? req.anyOf[0] : undefined;
      slots.push({ index, label, qty, anyOf: req.anyOf, fixed: Boolean(fixedId), ...(fixedId ? { candidateId: fixedId } : {}) });
    }
  }

  if (cleanChoices) {
    const unconsumed = Object.keys(cleanChoices).filter((k) => !consumedKeys.has(k));
    if (unconsumed.length > 0) {
      return {
        ok: false,
        reason: `存在未匹配到任何配方槽位的选料键：${unconsumed.join('、')}，已拒绝选料（零扣料）。`,
        candidates: [],
      };
    }
  }

  const sameGroupBatchSort = (a: number, b: number) => {
    const pa = itemOf(a);
    const pb = itemOf(b);
    return batchQualityRank(pa.quality) - batchQualityRank(pb.quality)
      || originRank(pa.origin) - originRank(pb.origin)
      || String(pa.acquiredAt || '').localeCompare(String(pb.acquiredAt || ''))
      || String(pa.id || '').localeCompare(String(pb.id || ''))
      || a - b;
  };

  const refPriceForGroup = (itemId: string, batchIndices: readonly number[]): number => {
    let minUnit = Infinity;
    for (const idx of batchIndices) {
      const uc = Number(itemOf(idx).unitCost);
      if (Number.isFinite(uc) && uc > 0 && uc < minUnit) minUnit = uc;
    }
    if (Number.isFinite(minUnit)) return minUnit;
    const sd = SEEDS.find((s) => s.id.toLowerCase() === itemId.toLowerCase());
    if (sd && Number.isFinite(sd.price)) return sd.price;
    return Infinity;
  };

  const orderIndicesByOriginGroup = (slot: SlotPlan, rawIndices: readonly number[]): number[] => {
    type GroupEntry = {
      itemId: string;
      originGroup: 'home' | 'buy';
      remQty: number;
      refPrice: number;
      declIndex: number;
      indices: number[];
    };
    const groups = new Map<string, GroupEntry>();
    for (const idx of rawIndices) {
      const p = itemOf(idx);
      const id = idOf(p).toLowerCase();
      const og = originGroupOf(p.origin);
      const gk = `${id}|${og}`;
      let g = groups.get(gk);
      if (!g) {
        const declIndex = slot.anyOf.findIndex((x) => x.toLowerCase() === id);
        g = {
          itemId: id,
          originGroup: og,
          remQty: 0,
          refPrice: Infinity,
          declIndex: declIndex >= 0 ? declIndex : 999,
          indices: [],
        };
        groups.set(gk, g);
      }
      g.remQty += rem[idx] ?? 0;
      g.indices.push(idx);
    }
    const list = Array.from(groups.values());
    for (const g of list) {
      g.indices.sort(sameGroupBatchSort);
      g.refPrice = refPriceForGroup(g.itemId, g.indices);
    }
    list.sort((a, b) =>
      originGroupRank(a.originGroup) - originGroupRank(b.originGroup)
      || b.remQty - a.remQty
      || a.refPrice - b.refPrice
      || a.declIndex - b.declIndex
      || a.itemId.localeCompare(b.itemId));
    const ordered: number[] = [];
    for (const g of list) ordered.push(...g.indices);
    return ordered;
  };

  const assignFixed = (slot: SlotPlan): FailedPantryPlan | null => {
    const candId = slot.candidateId!;
    const rawIndices: number[] = [];
    for (let i = 0; i < pantry.length; i++) {
      const p = itemOf(i);
      if ((rem[i] ?? 0) <= 0) continue;
      if (idOf(p).toLowerCase() !== candId.toLowerCase()) continue;
      if (!matchesQualityFilter(p.quality, slot.quality)) continue;
      rawIndices.push(i);
    }
    const indices = orderIndicesByOriginGroup(slot, rawIndices);
    let need = slot.qty;
    const takes: PlannedConsumptionTake[] = [];
    for (const idx of indices) {
      if (need <= 0) break;
      const take = Math.min(need, rem[idx] ?? 0);
      if (take <= 0) continue;
      rem[idx] = (rem[idx] ?? 0) - take;
      need -= take;
      takes.push({ pantryIndex: idx, qty: take });
    }
    if (need > 0) {
      for (const t of takes) {
        rem[t.pantryIndex] = (rem[t.pantryIndex] ?? 0) + t.qty;
      }
      const candidates = collectRemainders(slot.anyOf, slot.quality);
      const chosen = slot.anyOf.find((id) => id.toLowerCase() === candId.toLowerCase()) ?? candId;
      const avail = candidates.filter((c) => c.itemId.toLowerCase() === chosen.toLowerCase()).reduce((s, c) => s + c.qty, 0);
      const explicitTag = slot.quality ? `【${formatQualityFilterLabel(slot.quality)}】` : '';
      return {
        ok: false,
        reason: `槽位「${slot.label}」指定原料「${farmIngredientDisplayName(chosen)}${explicitTag}」不足（需 ${slot.qty}，仅余 ${avail}；绝不混扣其他候选）。各候选余量：${fmtRemain(candidates)}`,
        candidates,
      };
    }
    slot.takes = takes;
    return null;
  };
  const fixedAll = slots
    .filter((slot) => slot.fixed)
    .map((slot, order) => ({ slot, order }))
    .sort((a, b) => a.order - b.order)
    .map((x) => x.slot);
  const fixedWithQ = fixedAll.filter((s) => Boolean(s.quality));
  const fixedNoQ = fixedAll.filter((s) => !s.quality);
  const flexWithQ = slots.filter((s) => !s.fixed && Boolean(s.quality));
  const flexNoQ = slots.filter((s) => !s.fixed && !s.quality);
  let failedFlex: { slot: SlotPlan; candidates: FailedPantryPlanCandidate[]; availMap: Array<{ itemId: string; qty: number }> } | undefined;

  const availFor = (slot: SlotPlan): number[] => {
    const out: number[] = [];
    for (let i = 0; i < pantry.length; i++) {
      const p = itemOf(i);
      if ((rem[i] ?? 0) <= 0) continue;
      if (!slot.anyOf.some((id) => id.toLowerCase() === idOf(p).toLowerCase())) continue;
      if (!matchesQualityFilter(p.quality, slot.quality)) continue;
      out.push(i);
    }
    return orderIndicesByOriginGroup(slot, out);
  };

  const solveFlexList = (flexible: SlotPlan[]): FailedPantryPlan | null => {
    if (!flexible.length) return null;
    failedFlex = undefined;
    const solveFlex = (fi: number): boolean => {
      if (fi >= flexible.length) return true;
      const slot = flexible[fi]!;
      const allowed = availFor(slot);
      const allowedBefore = allowed.map((idx) => ({ itemId: idOf(itemOf(idx)), qty: rem[idx] ?? 0 }));
      const chosen: PlannedConsumptionTake[] = [];
      const rec = (k: number, need: number): boolean => {
        if (need <= 0) {
          slot.takes = chosen.map((t) => ({ ...t }));
          if (solveFlex(fi + 1)) return true;
          slot.takes = undefined;
          return false;
        }
        if (k >= allowed.length) return false;
        const idx = allowed[k]!;
        const maxTake = Math.min(need, rem[idx] ?? 0);
        for (let take = maxTake; take >= 0; take--) {
          if (take > 0) {
            rem[idx] = (rem[idx] ?? 0) - take;
            chosen.push({ pantryIndex: idx, qty: take });
          }
          if (rec(k + 1, need - take)) return true;
          if (take > 0) {
            chosen.pop();
            rem[idx] = (rem[idx] ?? 0) + take;
          }
        }
        return false;
      };
      const ok = rec(0, slot.qty);
      if (!ok) {
        const candidates: FailedPantryPlanCandidate[] = slot.anyOf.map((id) => {
          const a = allowedBefore.filter((x) => x.itemId.toLowerCase() === id.toLowerCase());
          return { itemId: id, name: pantry.find((p) => idOf(p).toLowerCase() === id.toLowerCase())?.name ?? farmIngredientDisplayName(id), qty: a.reduce((s, x) => s + x.qty, 0) };
        });
        failedFlex = { slot, candidates, availMap: allowedBefore };
      }
      return ok;
    };
    if (solveFlex(0)) return null;
    const fail = failedFlex!;
    const qNote = fail.slot.quality ? `【${formatQualityFilterLabel(fail.slot.quality)}】` : '';
    return {
      ok: false,
      reason: `槽位「${fail.slot.label}」${qNote}原料不足或与其它槽位冲突（需 ${fail.slot.qty} 份，无法在不重复扣料下凑齐）。各候选余量：${fmtRemain(fail.candidates)}`,
      candidates: fail.candidates,
    };
  };

  const solveJointAll = (): boolean => {
    for (const s of slots) s.takes = undefined;
    for (let i = 0; i < pantry.length; i++) rem[i] = Math.max(0, Math.round(Number(pantry[i]?.qty) || 0));
    const slotOrder = [...slots].sort((a, b) => {
      const count = (s: SlotPlan) => {
        let n = 0;
        for (let i = 0; i < pantry.length; i++) {
          const p = itemOf(i);
          if ((rem[i] ?? 0) <= 0) continue;
          const id = idOf(p);
          const ids = s.candidateId ? [s.candidateId] : s.anyOf;
          if (!ids.some((x) => x.toLowerCase() === id.toLowerCase())) continue;
          if (!matchesQualityFilter(p.quality, s.quality)) continue;
          n += 1;
        }
        return n;
      };
      return count(a) - count(b) || a.index - b.index;
    });
    const assignSlot = (si: number): boolean => {
      if (si >= slotOrder.length) return true;
      const slot = slotOrder[si]!;
      const ids = slot.candidateId ? [slot.candidateId] : slot.anyOf;
      const rawIndices: number[] = [];
      for (let i = 0; i < pantry.length; i++) {
        const p = itemOf(i);
        if ((rem[i] ?? 0) <= 0) continue;
        if (!ids.some((x) => x.toLowerCase() === idOf(p).toLowerCase())) continue;
        if (!matchesQualityFilter(p.quality, slot.quality)) continue;
        rawIndices.push(i);
      }
      const indices = orderIndicesByOriginGroup(slot, rawIndices);
      const chosen: PlannedConsumptionTake[] = [];
      const rec = (k: number, need: number): boolean => {
        if (need <= 0) {
          slot.takes = chosen.map((t) => ({ ...t }));
          if (assignSlot(si + 1)) return true;
          slot.takes = undefined;
          return false;
        }
        if (k >= indices.length) return false;
        const idx = indices[k]!;
        const maxTake = Math.min(need, rem[idx] ?? 0);
        for (let take = maxTake; take >= 0; take -= 1) {
          if (take > 0) {
            rem[idx] = (rem[idx] ?? 0) - take;
            chosen.push({ pantryIndex: idx, qty: take });
          }
          if (rec(k + 1, need - take)) return true;
          if (take > 0) {
            chosen.pop();
            rem[idx] = (rem[idx] ?? 0) + take;
          }
        }
        return false;
      };
      return rec(0, slot.qty);
    };
    return assignSlot(0);
  };

  // 约束更紧优先：所有显式品质槽先分配（固定品质 → 灵活品质），再分配无品质固定槽与灵活槽。
  // 贪心顺序只决定默认偏好；任一环节失败时用整方联合回溯兜底，保证有解必成且不依赖槽位声明顺序。
  const greedyFail: FailedPantryPlan | null = (() => {
    for (const slot of fixedWithQ) {
      const fail = assignFixed(slot);
      if (fail) return fail;
    }
    {
      const fail = solveFlexList(flexWithQ);
      if (fail) return fail;
    }
    for (const slot of fixedNoQ) {
      const fail = assignFixed(slot);
      if (fail) return fail;
    }
    {
      const fail = solveFlexList(flexNoQ);
      if (fail) return fail;
    }
    return null;
  })();
  if (greedyFail && !solveJointAll()) return greedyFail;

  return {
    ok: true,
    slots: slots.map((s) => ({
      index: s.index,
      label: s.label,
      qty: s.qty,
      anyOf: s.anyOf,
      takes: s.takes ?? [],
    })),
  };
}

export function describePlannedSlotPick(
  pantry: readonly PantryItem[],
  takes: readonly PlannedConsumptionTake[],
): PlannedDefaultPickItem[] {
  const out: PlannedDefaultPickItem[] = [];
  for (const t of takes) {
    const p = pantry[t.pantryIndex];
    if (!p || t.qty <= 0) continue;
    out.push({
      itemId: p.itemId || inferIngredientId(p.name).itemId,
      name: p.name,
      origin: p.origin,
      ...(p.quality ? { quality: p.quality } : {}),
      qualityLabel: p.quality ? (p.qualityLabel ?? OUTPUT_QUALITY_META[p.quality].label) : '无级',
      qty: t.qty,
    });
  }
  return out;
}

export function applyPlannedPantryConsumption(
  pantry: PantryItem[],
  plan: PlannedPantryConsumption,
  refundItems?: PantryItem[],
): { consumed: number; sources: string[]; totalUnitCost: number; consumedDetails: ConsumedPantryDetail[] } {
  let consumed = 0;
  let totalUnitCost = 0;
  const sources: string[] = [];
  const consumedDetails: ConsumedPantryDetail[] = [];
  for (const slot of plan.slots) {
    for (const take of slot.takes) {
      const item = pantry[take.pantryIndex];
      if (!item || take.qty <= 0 || item.qty <= 0) continue;
      const actual = Math.min(take.qty, item.qty);
      if (actual <= 0) continue;
      item.qty -= actual;
      refundItems?.push({ ...item, qty: actual });
      consumed += actual;
      totalUnitCost += actual * item.unitCost;
      const qTag = item.quality ? `[${item.qualityLabel ?? OUTPUT_QUALITY_META[item.quality].label}]` : '';
      sources.push(`${item.name}${qTag}×${actual}`);
      consumedDetails.push({
        itemId: item.itemId || inferIngredientId(item.name).itemId,
        name: item.name,
        origin: item.origin,
        ...(item.quality ? { quality: item.quality } : {}),
        qty: actual,
      });
    }
  }
  for (let i = pantry.length - 1; i >= 0; i--) {
    if (pantry[i].qty <= 0) pantry.splice(i, 1);
  }
  return { consumed, sources, totalUnitCost, consumedDetails };
}

export function applyPlant(
  state: FarmHostState,
  seedQuery: string,
  now: Date,
  solarTermName = '',
  opts: { byUser?: boolean; growMult?: number } = {},
): { ok: boolean; reason?: string; plot?: FarmPlot; paid: number; cash: number } {
  const seed = findSeed(seedQuery);
  if (!seed) {
    const names = SEEDS.slice(0, 10).map((s) => `${s.name}(${s.price}元)`).join('、');
    return { ok: false, reason: `没认出「${seedQuery || '空白'}」是什么种子。现有 ${SEEDS.length} 种种子，例如：${names} 等。`, paid: 0, cash: state.money.cash };
  }
  const homeCap = homeFarmSlots(state.home.tier);
  const maxSlots = totalFarmSlots(state);
  if (seed.needSpace && maxSlots < 2) {
    return {
      ok: false,
      reason: `「${seed.name}」需要宽敞一点的水盆或连片菜地（至少 2 块家里土地）。城中村窗台只有 1 块地，搬到老小区及以上或租一块城郊菜地就能种。`,
      paid: 0,
      cash: state.money.cash,
    };
  }
  if (state.farm.plots.length >= maxSlots) {
    return {
      ok: false,
      reason: state.farm.leased
        ? `家里与租来的 ${maxSlots} 块土地都种满了，先收成成熟作物再撒种。`
        : `住处自带的 ${maxSlots} 块家里土地都种满了——搬到更高档住处，或花 ${LEASE_SIGNUP_FEE} 元（月租 ${LEASE_MONTHLY_RENT} 元）租一块 ${LEASE_PLOT_COUNT} 块地的城郊菜地吧。`,
      paid: 0,
      cash: state.money.cash,
    };
  }
  reconcileExternalCashMutation(state.money);
  if ((state.money.ownCash ?? state.money.cash) < seed.price) {
    return {
      ok: false,
      reason: `「${seed.name}」种子要 ${seed.price} 元（仅限自有资金），当前自有资金只有 ${Math.round(state.money.ownCash ?? state.money.cash)} 元。`,
      paid: 0,
      cash: state.money.cash,
    };
  }

  const homeUsed = state.farm.plots.filter((p) => p.source === 'home').length;
  const source: 'home' | 'leased' = homeUsed < homeCap ? 'home' : 'leased';
  const solarBonus = Boolean(solarTermName && seed.solarTerms.includes(solarTermName));
  const growMult = Number.isFinite(Number(opts.growMult)) && Number(opts.growMult) > 0
    ? Math.max(0.5, Math.min(2.5, Number(opts.growMult)))
    : 1;
  let effectiveHours = seed.growHours / growMult;
  let fertilized = false;
  if (pantryCountByIds(state.pantry, ['organic_fertilizer']) > 0) {
    const fertUsed = consumePantryByIngredient(state.pantry, ['organic_fertilizer'], 1);
    if (fertUsed.consumed > 0) {
      effectiveHours *= 0.85;
      fertilized = true;
    }
  }
  // 城邦 crop_grow_mult（如广州 1.15）与肥料加速合并受农田全局加速上限 -25% 硬封顶（耗时不低于基础 75%）
  effectiveHours = Math.max(seed.growHours * (1 - MAX_GROWTH_REDUCTION), effectiveHours);
  const plot: FarmPlot = {
    id: `plot-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    seedId: seed.id,
    name: seed.name,
    plantedAt: now.toISOString(),
    matureAt: new Date(now.getTime() + effectiveHours * 3_600_000).toISOString(),
    wateredAt: '',
    wateredDay: '',
    waterCount: 0,
    moistureAnchorAt: now.toISOString(),
    baseYield: seed.baseYield,
    solarBonus,
    source,
  };
  const deb = debitWallet(state, { amount: seed.price, scope: 'own_only' });
  if (!deb.ok) {
    return { ok: false, reason: `「${seed.name}」种子要 ${seed.price} 元，自有资金不足。`, paid: 0, cash: state.money.cash };
  }
  state.farm.plots.push(plot);
  if (!opts.byUser) {
    addCoreProficiency(state, 'agri', 1, 0.25);
    if (state.knowledgeSystem) refreshKnowledgeDomainActivity(state.knowledgeSystem, 'agri', now.getTime());
  }
  const days = Math.round(seed.growHours / 24);
  const who = opts.byUser ? '你在面板上帮我' : '';
  pushMemory(
    state,
    `${who}把「${seed.name}」种进${source === 'leased' ? '城郊菜地' : '家里土地'}（花 ${seed.price} 元，约 ${days} 天成熟${solarBonus ? '，正赶上应季好节气' : ''}${fertilized ? '，并施用有机花肥熟期缩短 15%' : ''}）。`,
    now,
  );
  state.updatedAt = now.toISOString();
  return { ok: true, plot, paid: seed.price, cash: state.money.cash, ...(fertilized ? { fertilized } : {}) };
}

/** 田地水分结算：老档首轮只锚定给 48h 宽限；降雨/托管视同浇灌；连续 48h 无水无雨则枯苗。 */
export function settleFarmMoisture(
  state: FarmHostState,
  now: Date,
  opts: { isRaining: boolean; protectedFromNeglect: boolean },
): { withered: string[]; watered: string[] } {
  const nowMs = now.getTime();
  const iso = now.toISOString();
  const today = fmtLocalDay(now);
  const withered: string[] = [];
  const watered: string[] = [];
  for (const plot of state.farm.plots) {
    if (Date.parse(plot.matureAt) <= nowMs || plot.withered) continue;
    // 老档首次锚定：本轮不判枯萎，给完整 48h 宽限。
    if (!plot.moistureAnchorAt) {
      plot.moistureAnchorAt = iso;
      continue;
    }
    if (opts.isRaining) {
      plot.wateredAt = iso;
      plot.moistureAnchorAt = iso;
      if (plot.wateredDay !== today) {
        plot.wateredDay = today;
        plot.waterCount += 1;
        watered.push(plot.name);
      }
      continue;
    }
    if (opts.protectedFromNeglect) {
      plot.moistureAnchorAt = iso;
      continue;
    }
    const lastMs = Math.max(
      Date.parse(plot.wateredAt) || 0,
      Date.parse(plot.moistureAnchorAt) || 0,
      Date.parse(plot.plantedAt) || 0,
    );
    if (Number.isFinite(lastMs) && nowMs - lastMs >= 48 * 3_600_000) {
      plot.withered = true;
      withered.push(plot.name);
    }
  }
  if (watered.length) pushMemory(state, `刚下过一阵小雨，菜地里的「${watered.join('、')}」自动润泽了一遍（不耗精力）。`, now);
  if (withered.length) pushMemory(state, `菜地里的「${withered.join('、')}」超过 48 小时没浇水也没下雨，枯萎了，得清理后重种。`, now);
  return { withered, watered };
}

export function applyWater(
  state: FarmHostState,
  plotId: string,
  now: Date,
  opts: { byUser?: boolean } = {},
): { ok: boolean; reason?: string; watered: number; fertilizedCount?: number; names?: string[]; remaining?: number; energy: number } {
  if (!state.farm.plots.length) {
    return { ok: false, reason: '地里还没有种东西呢，先选种子播下去吧。', watered: 0, energy: state.vitals.energy };
  }
  const today = fmtLocalDay(now);
  const pickOne = plotId ? state.farm.plots.find((p) => p.id === plotId) : null;
  if (plotId && !pickOne) {
    return { ok: false, reason: `没找到 id 为「${plotId}」的那块地。`, watered: 0, energy: state.vitals.energy };
  }
  const targets = pickOne
    ? [pickOne]
    : state.farm.plots.filter((p) => !p.withered && Date.parse(p.matureAt) > now.getTime() && p.wateredDay !== today);

  if (!targets.length) {
    const allReady = state.farm.plots.every((p) => Date.parse(p.matureAt) <= now.getTime());
    return {
      ok: false,
      reason: allReady ? '地里的菜都已经熟透了，不用再浇水，直接收成吧。' : '地里在长的菜今天都已经浇过水了，明天再来打理。',
      watered: 0,
      energy: state.vitals.energy,
    };
  }

  if (pickOne) {
    if (pickOne.withered) {
      return { ok: false, reason: `「${pickOne.name}」已经枯萎，浇水救不回来，请收割清理后重种。`, watered: 0, energy: state.vitals.energy };
    }
    if (Date.parse(pickOne.matureAt) <= now.getTime()) {
      return { ok: false, reason: `「${pickOne.name}」已经熟了，可以直接收割入储物篮。`, watered: 0, energy: state.vitals.energy };
    }
    if (pickOne.wateredDay === today) {
      return { ok: false, reason: `「${pickOne.name}」今天已经浇过水了，每天浇一次就够啦。`, watered: 0, energy: state.vitals.energy };
    }
  }

  const doneNames: string[] = [];
  let stopReason = '';
  let fertilizedCount = 0;
  const nowMs = now.getTime();
  for (const target of targets) {
    if (!opts.byUser && state.vitals.energy < 5) {
      stopReason = `精力只剩 ${Math.round(state.vitals.energy)} 点了，歇一歇再去提水浇菜吧。`;
      break;
    }
    if (!opts.byUser) state.vitals.energy = Math.max(0, state.vitals.energy - 3);
    target.waterCount += 1;
    target.wateredAt = now.toISOString();
    target.moistureAnchorAt = now.toISOString();
    target.wateredDay = today;
    const mMs = Date.parse(target.matureAt);
    if (Number.isFinite(mMs) && mMs > nowMs && pantryCountByIds(state.pantry, ['organic_fertilizer']) > 0) {
      const fUsed = consumePantryByIngredient(state.pantry, ['organic_fertilizer'], 1);
      if (fUsed.consumed > 0) {
        target.matureAt = new Date(nowMs + Math.max(60_000, Math.round((mMs - nowMs) * 0.85))).toISOString();
        fertilizedCount += 1;
      }
    }
    doneNames.push(target.name);
  }

  if (doneNames.length === 0) {
    return { ok: false, reason: stopReason || '精力不够去浇菜了。', watered: 0, energy: state.vitals.energy };
  }
  if (!opts.byUser) {
    addCoreProficiency(state, 'agri', doneNames.length, doneNames.length * 0.15);
    if (state.knowledgeSystem) refreshKnowledgeDomainActivity(state.knowledgeSystem, 'agri', nowMs);
  }

  const fertNote = fertilizedCount > 0 ? `，顺手给 ${fertilizedCount} 块地追施了有机花肥` : '';
  if (doneNames.length === 1) {
    const first = targets[0]!;
    pushMemory(state, `${opts.byUser ? '你顺手帮菜地里的' : '提水浇了'}「${first.name}」浇水（已照料 ${first.waterCount} 次${fertNote}）。`, now);
  } else {
    pushMemory(state, `${opts.byUser ? '你顺手帮菜地浇了' : '提水浇了'} ${doneNames.length} 块菜（${doneNames.join('、')}${fertNote}）。`, now);
  }
  state.updatedAt = now.toISOString();
  const remaining = targets.length - doneNames.length;
  return {
    ok: true,
    watered: doneNames.length,
    ...(fertilizedCount > 0 ? { fertilizedCount } : {}),
    names: doneNames,
    ...(remaining > 0 ? { remaining, reason: stopReason } : {}),
    energy: state.vitals.energy,
  };
}

export function applyHarvest(
  state: FarmHostState,
  plotId: string,
  now: Date,
  opts: { byUser?: boolean; yieldBonus?: number } = {},
): { ok: boolean; reason?: string; harvested: { name: string; qty: number; quality?: OutputQualityId; qualityLabel?: string }[]; totalQty: number } {
  if (!state.farm.plots.length) {
    return { ok: false, reason: '地里还空着，先播种再等成熟收成吧。', harvested: [], totalQty: 0 };
  }
  const target = plotId ? state.farm.plots.find((p) => p.id === plotId) : null;
  if (plotId && !target) {
    return { ok: false, reason: `没找到 id 为「${plotId}」的菜地。`, harvested: [], totalQty: 0 };
  }
  const candidates = target ? [target] : state.farm.plots.filter((p) => p.withered || Date.parse(p.matureAt) <= now.getTime());
  if (!candidates.length) {
    const earliest = state.farm.plots
      .map((p) => farmPlotView(p, now))
      .sort((a, b) => {
        const am = Date.parse(a.matureAt);
        const bm = Date.parse(b.matureAt);
        return (Number.isFinite(am) ? am : Infinity) - (Number.isFinite(bm) ? bm : Infinity);
      })[0];
    return {
      ok: false,
      reason: earliest
        ? `菜还没长成呢，最快的一批「${earliest.name}」${earliest.remainingText || '还需要一段时间'}。`
        : '还没有成熟作物。',
      harvested: [],
      totalQty: 0,
    };
  }
  if (target && !target.withered && Date.parse(target.matureAt) > now.getTime()) {
    const view = farmPlotView(target, now);
    return {
      ok: false,
      reason: `「${target.name}」${view.remainingText || '还需要一段时间'}，再等等。`,
      harvested: [],
      totalQty: 0,
    };
  }

  const harvested: { name: string; qty: number; quality?: OutputQualityId; qualityLabel?: string }[] = [];
  const cleared: string[] = [];
  let totalQty = 0;
  const harvestedIds = new Set<string>();
  for (const p of candidates) {
    if (p.withered) {
      harvested.push({ name: `已清理枯萎的「${p.name}」`, qty: 0 });
      cleared.push(p.name);
      harvestedIds.add(p.id);
      continue;
    }
    const view = farmPlotView(p, now);
    const qty = applyYieldBonus(view.expectedYield, opts.yieldBonus);
    const seed = findSeed(p.seedId);
    const unitCost = Math.max(1, Math.round((seed?.price ?? 8) / qty));
    const fert = p.fertilizer ? findFertilizer(p.fertilizer.id) : null;
    const rollQ = rollProduceQuality({
      kind: 'agri',
      profExp: Number(state.coreProficiency?.agriExp ?? 0),
      qualityBonus: fert?.qualityBonus ?? 0,
    });
    addPantryItem(state.pantry, {
      itemId: p.seedId,
      kind: seed?.category ?? 'veg',
      name: p.name,
      qty,
      freshVeg: true,
      origin: 'home-grown',
      unitCost,
      acquiredAt: now.toISOString(),
      quality: rollQ.quality,
      qualityLabel: rollQ.qualityLabel,
    });
    pushRecentHarvest(state, {
      at: now.toISOString(),
      source: 'farm',
      itemId: p.seedId,
      name: p.name,
      qty,
      quality: rollQ.quality,
      qualityLabel: rollQ.qualityLabel,
      actor: opts.byUser ? 'user' : 'pet',
    });
    harvested.push({ name: p.name, qty, quality: rollQ.quality, qualityLabel: rollQ.qualityLabel });
    totalQty += qty;
    harvestedIds.add(p.id);
  }
  state.farm.plots = state.farm.plots.filter((p) => !harvestedIds.has(p.id));
  const realCount = harvested.length - cleared.length;
  if (!opts.byUser && realCount > 0) {
    addCoreProficiency(state, 'agri', realCount * 3, realCount * 0.5);
    if (state.knowledgeSystem) addKnowledgeProgress(state.knowledgeSystem, 0.08, 'agri', now.getTime());
  }

  const sumStr = formatHarvestItemsWithQuality(harvested);
  if (realCount > 0) {
    const nextVegMs = now.getTime() + 24 * 3_600_000;
    const oldVegMs = state.freshVegUntil ? Date.parse(state.freshVegUntil) : 0;
    if (!Number.isFinite(oldVegMs) || nextVegMs > oldVegMs) {
      state.freshVegUntil = new Date(nextVegMs).toISOString();
    }
    if (!opts.byUser) state.fitness = Math.min(100, Math.max(5, (state.fitness ?? 25) + 0.3));
    state.moodlets = state.moodlets.filter((m) => m.source !== 'farm-harvest');
    state.moodlets.push({
      id: `m-fh-${now.getTime().toString(36)}`,
      source: 'farm-harvest',
      text: `收成了 ${sumStr}，看着满满一篮真踏实`,
      kind: 'good',
      expiresAt: new Date(now.getTime() + 5 * 3_600_000).toISOString(),
    });
  }
  if (cleared.length) {
    pushMemory(state, `已清理枯萎的「${cleared.join('、')}」，空出地块可重新播种。`, now);
  }
  if (realCount > 0) pushMemory(state, `${opts.byUser ? '你帮忙收成了' : '收成了亲手种的'} ${sumStr}，放进家里储物篮。`, now);
  state.updatedAt = now.toISOString();
  return { ok: true, harvested, totalQty };
}

export function applyFertilizePlot(
  state: FarmHostState,
  plotId: string,
  fertQuery: string,
  now: Date,
  opts: { byUser?: boolean } = {},
): { ok: boolean; reason?: string; plot?: FarmPlot; fert?: FertilizerDef; paid: number; usedPantry: boolean; cash: number } {
  const fert = findFertilizer(fertQuery || 'fert_compost');
  if (!fert) {
    const names = FERTILIZER_CATALOG.map((f) => `${f.name}(${f.id}, ${f.price}元)`).join('、');
    return { ok: false, reason: `没认出肥料「${fertQuery}」，可选：${names}。`, paid: 0, usedPantry: false, cash: state.money.cash };
  }
  const nowMs = now.getTime();
  const target = plotId
    ? state.farm.plots.find((p) => p.id === plotId)
    : state.farm.plots.find((p) => !p.withered && !p.fertilizer && Date.parse(p.matureAt) > nowMs);
  if (!target) {
    return {
      ok: false,
      reason: plotId ? `没找到 id 为「${plotId}」的菜地。` : '当前没有可施肥的在种未熟菜地（每季限施 1 次）。',
      paid: 0,
      usedPantry: false,
      cash: state.money.cash,
    };
  }
  if (target.withered) {
    return { ok: false, reason: `「${target.name}」已经枯萎，不能施肥，请收割清理后重种。`, paid: 0, usedPantry: false, cash: state.money.cash };
  }
  if (Date.parse(target.matureAt) <= nowMs) {
    return { ok: false, reason: `「${target.name}」已经成熟了，直接收成即可，不用再施肥。`, paid: 0, usedPantry: false, cash: state.money.cash };
  }
  if (target.fertilizer) {
    return { ok: false, reason: `「${target.name}」本季已经施过肥了，每季每块地限施 1 次。`, paid: 0, usedPantry: false, cash: state.money.cash };
  }

  reconcileExternalCashMutation(state.money);
  const hasStock = pantryCountByIds(state.pantry, [fert.id]) > 0;
  let paid = 0;
  let usedPantry = false;
  if (hasStock) {
    const used = consumePantryByIngredient(state.pantry, [fert.id], 1);
    usedPantry = used.consumed > 0;
  }
  if (!usedPantry) {
    const deb = debitWallet(state, { amount: fert.price, scope: 'own_only' });
    if (!deb.ok) {
      return {
        ok: false,
        reason: `购买「${fert.name}」需要 ${fert.price} 元自有资金，当前自有资金不足。`,
        paid: 0,
        usedPantry: false,
        cash: state.money.cash,
      };
    }
    paid = fert.price;
  }

  if (fert.growReduction > 0) {
    const plantedMs = Date.parse(target.plantedAt);
    const matureMs = Date.parse(target.matureAt);
    const seed = findSeed(target.seedId);
    const baseSpanMs = seed ? seed.growHours * 3_600_000 : Math.max(3_600_000, matureMs - plantedMs);
    const minAllowedMatureMs = (Number.isFinite(plantedMs) ? plantedMs : nowMs) + Math.round(baseSpanMs * (1 - MAX_GROWTH_REDUCTION));
    const remMs = Math.max(60_000, matureMs - nowMs);
    const nextMatureMs = Math.max(minAllowedMatureMs, nowMs + Math.round(remMs * (1 - fert.growReduction)));
    target.matureAt = new Date(nextMatureMs).toISOString();
  }
  target.fertilizer = { id: fert.id, appliedAtMs: nowMs };
  if (!opts.byUser) {
    addCoreProficiency(state, 'agri', 1.5, 0.2);
    if (state.knowledgeSystem) refreshKnowledgeDomainActivity(state.knowledgeSystem, 'agri', nowMs);
  }
  pushMemory(
    state,
    `${opts.byUser ? '你在面板上帮菜地里的' : '给菜地里的'}「${target.name}」施用了「${fert.name}」（${usedPantry ? '消耗库存' : `自有资金 ${paid} 元`}，${fert.note}）。`,
    now,
  );
  state.updatedAt = now.toISOString();
  return { ok: true, plot: target, fert, paid, usedPantry, cash: state.money.cash };
}

export function applyRentFarm(
  state: FarmHostState,
  now: Date,
  opts: { byUser?: boolean } = {},
): { ok: boolean; reason?: string; paid: number; cash: number } {
  if (state.farm.leased) {
    return { ok: false, reason: '你已经租着一块城郊菜地了（4 槽，月租 150 元）。', paid: 0, cash: state.money.cash };
  }
  reconcileExternalCashMutation(state.money);
  const deb = debitWallet(state, { amount: LEASE_SIGNUP_FEE, scope: 'own_only' });
  if (!deb.ok) {
    return {
      ok: false,
      reason: `签下城郊菜地需要先交 ${LEASE_SIGNUP_FEE} 元起租费（仅限自有资金，之后月租 ${LEASE_MONTHLY_RENT} 元），当前自有资金只有 ${Math.round(state.money.ownCash ?? state.money.cash)} 元。`,
      paid: 0,
      cash: state.money.cash,
    };
  }
  state.farm.leased = true;
  state.farm.leasedSince = now.toISOString();
  state.farm.leasedMonthly = LEASE_MONTHLY_RENT;
  (state as { farmRentLastDay?: string }).farmRentLastDay = farmLocalDateKey(now);
  pushMemory(state, `${opts.byUser ? '你在面板上签下了一块' : '签下了一块'}城郊菜地（多出 ${LEASE_PLOT_COUNT} 块可种土地，签约费 ${LEASE_SIGNUP_FEE} 元，月租 ${LEASE_MONTHLY_RENT} 元）。`, now);
  state.updatedAt = now.toISOString();
  return { ok: true, paid: LEASE_SIGNUP_FEE, cash: state.money.cash };
}

export function applyUnrentFarm(
  state: FarmHostState,
  force: boolean,
  now: Date,
  opts: { byUser?: boolean } = {},
): { ok: boolean; reason?: string } {
  if (!state.farm.leased) {
    return { ok: false, reason: '现在没有租着城郊菜地。' };
  }
  const leasedPlots = state.farm.plots.filter((p) => p.source === 'leased');
  if (leasedPlots.length > 0 && !(force && opts.byUser)) {
    const names = leasedPlots.map((p) => p.name).join('、');
    return {
      ok: false,
      reason: opts.byUser
        ? `城郊菜地里还有 ${names} 没收完，先收割，或再次点击「确认退租」放弃作物止损。`
        : `城郊菜地里还有 ${names} 没收完，必须先收割清空才能退租（若确实要放弃作物止损，请由用户在面板上二次确认退租）。`,
    };
  }
  state.farm.plots = state.farm.plots.filter((p) => p.source !== 'leased');
  state.farm.leased = false;
  state.farm.leasedSince = '';
  pushMemory(state, `${opts.byUser ? '你在面板上' : ''}退掉了城郊菜地的租约。`, now);
  state.updatedAt = now.toISOString();
  return { ok: true };
}

const RAW_PRODUCE_EXACT = new Set<string>([
  '鲜鸡蛋', '鸡蛋', '土鸡蛋', '蛋', '鹌鹑蛋', '青壳鸭蛋', '鸭蛋', '鲜鸽蛋', '鸽蛋', '大鹅蛋', '鹅蛋',
  '鲜牛奶', '牛奶', '鲜羊奶', '羊奶', '土鸡肉', '鸡肉', '精选牛肉', '牛肉', '冷鲜精选羊肉', '羊肉',
  '冷鲜五花排骨', '排骨', '五花肉', '冷鲜鸭胸肉', '鸭胸肉', '冷鲜小禽肉', '冷鲜老鸽食材',
  '塘养鲜鱼', '清江鲜鲈鱼', '鲜鲫鱼', '鲜青虾', '鲜黄颡鱼', '肥青鱼', '肥鳜鱼',
  '淡水小珍珠', '精品淡水珠', '细软兔绒', '精品兔绒', '软绵羊毛', '精品秋剪羊毛',
  '百花蜜', '蜂蜜', '天然蜂蜡', '蜂蜡', '羽化空蚕茧', '蓬松落羽绒',
  ...SEEDS.flatMap((s) => [s.name, ...s.aliases]),
]);

const STATIC_CANONICAL_STALL_CATEGORIES = new Map<string, StallCategory>();
for (const sp of CITY_SPECIALTIES) {
  if (sp.stallCategory) STATIC_CANONICAL_STALL_CATEGORIES.set(sp.name.trim().toLowerCase(), sp.stallCategory);
}
for (const jo of Object.values(JOB_OUTPUT_CATALOG)) {
  STATIC_CANONICAL_STALL_CATEGORIES.set(jo.name.trim().toLowerCase(), jo.stallCategory);
}
for (const ao of Object.values(ARTS_OUTPUT_TYPES)) {
  STATIC_CANONICAL_STALL_CATEGORIES.set(ao.name.trim().toLowerCase(), ao.stallCategory);
}

const REGISTERED_STALL_CATEGORY_CATALOG = new Map<string, StallCategory>();

/** 由菜谱/工坊模块在加载时注册规范品名与品类映射（保持 farm -> recipes 无循环依赖）。 */
export function registerStallCategoryCatalog(entries: Iterable<readonly [string, StallCategory]>): void {
  for (const [name, cat] of entries) {
    const raw = String(name || '').trim();
    const k = raw.toLowerCase();
    if (k && !RAW_PRODUCE_EXACT.has(raw)) REGISTERED_STALL_CATEGORY_CATALOG.set(k, cat);
  }
}

/** 查询精确命中的规范目录品类（原始农牧 > 注册菜谱/工坊 > 特产/职业产出）；未命中返回 null。 */
export function resolveCanonicalStallCategory(item: string): StallCategory | null {
  const s = String(item || '').trim();
  if (!s) return null;
  if (RAW_PRODUCE_EXACT.has(s)) return 'produce';
  const k = s.toLowerCase();
  const reg = REGISTERED_STALL_CATEGORY_CATALOG.get(k);
  if (reg) return reg;
  return STATIC_CANONICAL_STALL_CATEGORIES.get(k) ?? null;
}

const COOKED_OR_WORKBENCH_DISH_RE = /汤|煲|锅|炖|炒|拌|烤|煎|炸|焖|涮|蒸|煮|烧|卤|酱|粥|面|粉|饺|包|饼|糕|酥|曲奇|蛋挞|布丁|奶茶|拿铁|果醋|润喉膏|蜡烛|熏香|香薰|便当|饭|披萨|三明治|沙拉|手冲|冷萃|花茶|摆件|明信片|贴纸|书签|画册|影集|手账|胶片|拍立得|磁带|黑胶|唱片|羹|盅|渍|冰酿|豆浆|醪糟|灰豆子|千层酥|欧包|松饼|肉饼|瓜果盘|年鉴|素坯|葫芦坯|茶罐|试吃罐|拼盘|特调|讲稿|讲义|手册|样卷|样张|随访案|索引|菜单/;
const NON_FOOD_CRAFT_EXCLUDE_RE = /茶盏|茶杯|茶具|茶席|钱包|背包|帆布包|素坯|葫芦坯|精拌料|堆肥|饲料|菜单|茶单/;

/** 识别商品名是否属于农牧生鲜产物，避免未传 fresh_veg 时误落入 craft 手作文创。 */
export function isProduceItemName(item: string): boolean {
  const s = String(item || '').trim();
  if (!s) return false;
  if (RAW_PRODUCE_EXACT.has(s)) return true;
  const canonical = resolveCanonicalStallCategory(s);
  if (canonical) return canonical === 'produce';
  if (COOKED_OR_WORKBENCH_DISH_RE.test(s)) return false;
  if (/(?:鸡蛋|鸭蛋|鹅蛋|鸽蛋|鹌鹑蛋|牛奶|羊奶|土鸡肉|鲜鱼|鲈鱼|鲫鱼|青虾|黄颡鱼|青鱼|鳜鱼)$/.test(s)) {
    return true;
  }
  return SEEDS.some((sd) => s.includes(sd.name) || sd.aliases.some((al) => al.length >= 2 && s.includes(al)));
}

export function inferStallCategory(item: string, freshVeg: boolean, explicit?: unknown): StallCategory {
  const s = String(item || '').trim();
  const canonical = resolveCanonicalStallCategory(s);
  if (canonical) return canonical;

  const valid = new Set<StallCategory>(['produce', 'food', 'craft', 'writing', 'photo', 'music_media', 'art_print']);
  if (typeof explicit === 'string' && valid.has(explicit as StallCategory)) {
    const expCat = explicit as StallCategory;
    if (expCat === 'craft' && isProduceItemName(s)) return 'produce';
    return expCat;
  }
  if (freshVeg) return 'produce';
  if (/磁带|八音盒|谱集|弹唱|EP|母带|黑胶|唱片|原声|总谱|精选碟/.test(s)) return 'music_media';
  if (/贴纸|团扇|折扇|书签礼盒|漫画|插画志|水墨|横披|册页|油画|立轴|画集|手绘明信片|微喷版画/.test(s)) return 'art_print';
  if (/摄影|胶片|明信片|画册|照片|拍立得|风景照|银盐|冲印|航拍|底片|印样|蓝晒/.test(s)) return 'photo';
  if (/书|册|诗|随笔|攻略|故事|手抄|文集|杂志|小报|手账|日记本|散文|小说|书签|诗签|年鉴|讲义|讲稿|随访案|教案|卷宗|索引|札记|样卷|样张|规划册|设计单|欢迎手卡|茶单|书样/.test(s)) return 'writing';
  if (isProduceItemName(s)) return 'produce';
  if (!NON_FOOD_CRAFT_EXCLUDE_RE.test(s) && /面|饭|菜|糕|饼|汤|茶|酱|卤|粥|包|饺|点心|甜|薯|栗|糖|饮|便当|烤|锅|炒|拌|奶茶|咖啡|汁|馍|粉|酿|煮|炖|蒸|煎|炸|焖|涮|煲|羹|盅|渍|冰酿|蛋|奶|牛腩|牛肉|羊肉|五花|鸡肉|鸭胸|鲜鱼|鳜鱼|菱角|豆浆|醪糟|灰豆子|果醋|润喉膏|拿铁|曲奇|果干|千层酥|酥点|松饼|肉饼|瓜果盘|特调|巢蜜/.test(s)) {
    return 'food';
  }
  return 'craft';
}

/** 单 23：摆摊批量上架轻量精力——单品 2 点，按成功去重品种数 2/3/4/5 封顶；非法计数 0 点。 */
export function calcBatchListingEnergy(distinctItemCount: number): number {
  const n = Math.floor(Number(distinctItemCount) || 0);
  if (!(n > 0)) return 0;
  return Math.min(5, Math.max(2, 2 + Math.max(0, n - 1)));
}

export interface StallPlanResult {
  ok: boolean;
  reason?: string;
  category: StallCategory;
  freshVeg: boolean;
  explicitCategory: boolean;
  cashCost: number;
  cookedUsed: number;
  workOutputUsed: number;
  specialtyUsed: number;
  pantryUsed: number;
  pantryIngredientIds?: string[];
  pantryEdibleOnly?: boolean;
  pantrySources: string[];
  pantryUnitCostSum: number;
  energyCost: number;
  breakdown: string;
  breakEvenPrice: number;
}

function countMatchingFinishedGoods(
  state: FarmHostState,
  itemName: string,
  workOutputId?: string,
  specIds?: readonly string[],
): { workOutAvail: number; specAvail: number; blockedReason?: string } {
  const q = String(itemName || '').trim();
  const targetWoId = String(workOutputId || '').trim();
  if (!q) return { workOutAvail: 0, specAvail: 0 };
  const matchName = (name: string) => name === q || name.includes(q) || q.includes(name);
  let workOutAvail = 0;
  let lockedMatch = false;
  let nonResellMatch = false;
  let cookedSellableAvail = 0;
  for (const d of state.cookedDishes ?? []) {
    if (!(d.qty > 0) || !q) continue;
    if (!(d.name === q || d.name.includes(q) || q.includes(d.name))) continue;
    if (d.nonResellable) nonResellMatch = true;
    else cookedSellableAvail += d.qty;
  }
  for (const w of state.workOutputs ?? []) {
    if (targetWoId) {
      if (w.id !== targetWoId) continue;
      if ((w.count ?? 0) > 0) {
        if (w.lockedInCabinet) { lockedMatch = true; continue; }
        if (w.nonResellable) { nonResellMatch = true; continue; }
        workOutAvail += w.count;
      }
      continue;
    }
    if ((w.count ?? 0) > 0 && matchName(w.name)) {
      if (w.lockedInCabinet) { lockedMatch = true; continue; }
      if (w.nonResellable) { nonResellMatch = true; continue; }
      workOutAvail += w.count;
    }
  }
  let specAvail = 0;
  if (!targetWoId) {
    // 规范名改写后 sp.name 可能与规范名互不包含；锁定实例时按 ID 认库存，非卖品门禁照旧。
    const specHit = (sp: { id: string; name: string }) => specIds?.length ? specIds.includes(sp.id) : matchName(sp.name);
    for (const sp of state.specialties ?? []) {
      if ((sp.charges ?? 0) > 0 && specHit(sp)) {
        if (sp.lockedInCabinet) { lockedMatch = true; continue; }
        if (sp.nonResellable) { nonResellMatch = true; continue; }
        specAvail += sp.charges;
      }
    }
  }
  if (workOutAvail === 0 && specAvail === 0 && cookedSellableAvail === 0 && nonResellMatch) {
    return {
      workOutAvail: 0,
      specAvail: 0,
      blockedReason: `「${q}」已绑定为仅限自用，不可二次转卖。`,
    };
  }
  if (workOutAvail === 0 && specAvail === 0 && lockedMatch) {
    return {
      workOutAvail: 0,
      specAvail: 0,
      blockedReason: `「${q}」已陈列在客厅荣誉展示柜，请先从展柜取下后再考虑处置。`,
    };
  }
  return { workOutAvail, specAvail };
}

/** 旧库存仍可卖，但不能用「现做补数」提前卖掉手头这批。 */
export function pendingCraftRefusal(state: Pick<FarmHostState, 'activity'>, item: string): string | undefined {
  const pending = state.activity?.pendingCraft;
  const name = item.trim();
  if (pending && name && (name.includes(pending.label) || pending.label.includes(name) || pending.aliases?.includes(name))) {
    return `「${pending.label}」正在制作中，完工后入仓，做好前无法上架小店或摆摊。`;
  }
}

export function evaluateStallPlan(
  state: FarmHostState,
  opts: {
    item: string;
    price: number;
    stock: number;
    freshVeg: boolean;
    category?: unknown;
    usePantry?: boolean;
    workOutputId?: string;
    /** 仅允许实际库存中的指定储物篮批次（按实例 id 锁定，禁止跨批次/跨品种混扣）。 */
    pantryIds?: readonly string[];
    /** 规范名改写后按实例 id 锁定随身特产库存（避免别名特产被算作 0 库存）。 */
    specIds?: readonly string[];
    /** 'whale' 时全品类强制 100% 真实自有可售库存覆盖（禁早市现批/现做/无货现造）；legacy/单机保持原行为。 */
    payCurrency?: 'whale' | 'legacy';
    /** 批量上架单条预检跳过精力门槛（最终按实际成功去重品种数统一扣精力）。 */
    skipEnergyGate?: boolean;
  },
): StallPlanResult {
  const isWhaleStall = opts.payCurrency === 'whale';
  const validCats = new Set<StallCategory>(['produce', 'food', 'craft', 'writing', 'photo', 'music_media', 'art_print']);
  const explicitCategory = typeof opts.category === 'string' && validCats.has(opts.category as StallCategory);
  const category = inferStallCategory(opts.item, opts.freshVeg, opts.category);
  const freshVeg = opts.freshVeg || category === 'produce';
  const price = Math.max(1, Math.round(Number(opts.price) || 1));
  const stock = Math.max(1, Math.round(Number(opts.stock) || 1));
  const usePantry = opts.usePantry !== false;
  const gear = Array.isArray(state.gear) ? state.gear : [];
  const skills = state.skills ?? {};
  const certs = state.job?.certs ?? [];
  const homeTier = state.home?.tier ?? 'urban-village';

  const fail = (reason: string, energyCost = 0): StallPlanResult => ({
    ok: false,
    reason,
    category,
    freshVeg,
    explicitCategory,
    cashCost: 0,
    cookedUsed: 0,
    workOutputUsed: 0,
    specialtyUsed: 0,
    pantryUsed: 0,
    pantrySources: [],
    pantryUnitCostSum: 0,
    energyCost,
    breakdown: reason,
    breakEvenPrice: price,
  });

  let cashCost = 0;
  let cookedUsed = 0;
  let workOutputUsed = 0;
  let specialtyUsed = 0;
  let pantryUsed = 0;
  let pantryIngredientIds: string[] | undefined;
  let pantryEdibleOnly = true;
  let energyCost = 0;
  let breakdown = '';

  const targetWoId = String(opts.workOutputId || '').trim();
  const qItem = String(opts.item || '').trim();
  const qItemSpecificLow = category === 'produce' ? (inferSpecificIngredientId(qItem) ?? '').toLowerCase() : '';
  const panMatchesQItem = (pan: PantryItem): boolean => pan.name === qItem || pan.name.includes(qItem) || qItem.includes(pan.name)
    || (Boolean(qItemSpecificLow) && (pan.itemId || inferIngredientId(pan.name).itemId).toLowerCase() === qItemSpecificLow);
  const matchedNonResellPantry = !targetWoId && Boolean(qItem) && (state.pantry ?? []).some(
    (pan) => pan.qty > 0 && Boolean(pan.nonResellable) && panMatchesQItem(pan),
  );
  // use_pantry:false 只跳过储物篮原料，绝不跳过工坊作品仓/成品菜/随身特产这类真实成品库存。
  const invCounts = countMatchingFinishedGoods(state, opts.item, targetWoId, opts.specIds);
  if (invCounts.blockedReason) {
    return fail(invCounts.blockedReason, 0);
  }
  if (targetWoId && stock > invCounts.workOutAvail) {
    return fail(
      `你指定的那批成品眼下只剩 ${invCounts.workOutAvail} 份，卖 ${stock} 份超出该批次库存（不会越权扣走别的品质或现做补数）。`,
      0,
    );
  }
  const takeFinished = (needed: number): number => {
    if (needed <= 0) return 0;
    const takeW = Math.min(needed, invCounts.workOutAvail);
    const takeS = Math.min(needed - takeW, invCounts.specAvail);
    workOutputUsed += takeW;
    specialtyUsed += takeS;
    return takeW + takeS;
  };
  const invSegText = (): string[] => {
    const out: string[] = [];
    if (workOutputUsed > 0) out.push(`工坊作品仓成品 ${workOutputUsed} 份`);
    if (specialtyUsed > 0) out.push(`随身特产库存 ${specialtyUsed} 份`);
    return out;
  };

  if (category === 'produce') {
    energyCost = 2;
    const finishedUsed = takeFinished(stock);
    const rem = stock - finishedUsed;
    const specificId = inferSpecificIngredientId(opts.item);
    const specificInfo = specificId ? inferIngredientId(opts.item, specificId) : null;
    const isCraftMatProduce = Boolean(specificId && specificInfo?.kind === 'craft_mat');
    pantryEdibleOnly = !isCraftMatProduce;
    if (specificId) pantryIngredientIds = [specificId];
    const homeAvail = rem > 0 && usePantry
      ? pantryCount(state.pantry, {
          homeOnly: true,
          edibleOnly: pantryEdibleOnly,
          resellableOnly: true,
          ...(specificId ? { ingredientIds: [specificId] } : {}),
          ...(opts.pantryIds?.length ? { pantryIds: opts.pantryIds } : {}),
        })
      : 0;
    if (finishedUsed === 0 && homeAvail === 0 && matchedNonResellPantry) {
      return fail(`「${qItem}」已绑定为仅限自用，不可二次转卖。`, 0);
    }
    if (isWhaleStall && rem > 0 && homeAvail < rem) {
      return fail(
        `鲸联券摊位只收真实自有现货：自产${specificId ? `「${opts.item}」` : '农产'}储物篮可售只有 ${homeAvail} 份，摆 ${stock} 份还差 ${rem - homeAvail} 份，不能早市现批补货或拿别的存货顶数。先用 life_estate 收获/打理攒足现货或调低份数，再来挂鲸联券摊位吧。`,
        energyCost,
      );
    }
    const packFee = 3;
    if (rem === 0) {
      cashCost = 2;
      breakdown = `${invSegText().join(' + ')}（打包保鲜 2 元）`;
    } else if (homeAvail >= rem) {
      pantryUsed = rem;
      cashCost = packFee;
      const segs = [...invSegText(), `消耗自产${specificId ? `「${opts.item}」` : '农牧货'} ${rem} 份`, `打包保鲜费 ${packFee} 元`];
      breakdown = segs.join(' + ');
    } else if (explicitCategory || price > 20 || isCraftMatProduce) {
      return fail(
        isCraftMatProduce
          ? `自产原料「${opts.item}」储备不足（家里自产存货只有 ${homeAvail} 份，摆 ${stock} 份还差 ${rem - homeAvail} 份，该品类不支持早市现批补货，也不会拿其他存货顶数）。先用 life_estate 收成对应产出或调低份数再摆摊吧。`
          : specificId
            ? `自产鲜蔬储备不足（家里自产「${opts.item}」对应存货只有 ${homeAvail} 份，摆 ${stock} 份还差 ${rem - homeAvail} 份，不会拿其他蔬菜顶数）。先用 life_estate 收成对应货品或调低份数再摆摊吧。`
            : `自产鲜蔬储备不足（家里储物篮里自己种养的只有 ${homeAvail} 份，摆 ${stock} 份还差 ${rem - homeAvail} 份）。先用 life_estate 收成或从面板打理再摆摊吧。`,
        energyCost,
      );
    } else {
      const fromHome = homeAvail;
      const buyNeed = rem - fromHome;
      const wholesalePer = Math.max(2, Math.ceil(price * 0.6));
      pantryUsed = fromHome;
      cashCost = packFee + buyNeed * wholesalePer;
      breakdown = fromHome > 0 || finishedUsed > 0
        ? [...invSegText(), ...(fromHome > 0 ? [`自产${specificId ? `「${opts.item}」` : '农牧货'} ${fromHome} 份`] : []), `早市现批 ${buyNeed} 份(${buyNeed * wholesalePer}元)`, `打包 ${packFee} 元`].join(' + ')
        : `暂无自产${specificId ? `「${opts.item}」` : ''}囤货，按早市现批进货 ${buyNeed} 份(${buyNeed * wholesalePer}元) + 打包 ${packFee} 元（自己种养卖只用 3 元打包费）`;
    }
  } else if (category === 'food') {
    const specificFoodIng = inferSpecificIngredientId(opts.item);
    if (specificFoodIng) pantryIngredientIds = [specificFoodIng];
    energyCost = 2;
    const hasChef = certs.includes('厨师证');
    const cookExp = Number(skills.cooking ?? 0);
    const hasOven = gear.includes('oven');
    const hasKitchen = homeTier !== 'urban-village';
    const qDish = String(opts.item || '').trim();
    const qDishLow = qDish.toLowerCase();
    const matchedCooked = qDish
      ? (state.cookedDishes ?? [])
          .filter((d) => d.qty > 0 && !d.nonResellable && cookedDishStallScore(d, qDish, qDishLow) < 2)
          .sort((a, b) => cookedDishStallScore(a, qDish, qDishLow) - cookedDishStallScore(b, qDish, qDishLow)
            || qualityRank(b.quality) - qualityRank(a.quality))
      : [];
    const matchedCookedAvail = matchedCooked.reduce((sum, d) => sum + d.qty, 0);
    const matchedCookedUsed = Math.min(stock, matchedCookedAvail);
    if (matchedCookedUsed > 0) {
      const usedQty = new Map<string, number>();
      let needQ = matchedCookedUsed;
      for (const d of matchedCooked) {
        if (needQ <= 0) break;
        const take = Math.min(needQ, d.qty);
        if (take <= 0) continue;
        const key = d.quality ?? '';
        usedQty.set(key, (usedQty.get(key) ?? 0) + take);
        needQ -= take;
      }
      if (usedQty.size > 1) {
        const availByQ = new Map<string, number>();
        for (const d of matchedCooked) {
          const key = d.quality ?? '';
          availByQ.set(key, (availByQ.get(key) ?? 0) + d.qty);
        }
        const labelCount = new Map<string, number>();
        for (const key of availByQ.keys()) {
          const base = key ? OUTPUT_QUALITY_META[key as OutputQualityId].label : '普通';
          labelCount.set(base, (labelCount.get(base) ?? 0) + 1);
        }
        const parts = Array.from(availByQ.entries()).map(([key, qty]) => {
          const base = key ? OUTPUT_QUALITY_META[key as OutputQualityId].label : '普通';
          const lab = (labelCount.get(base) ?? 0) > 1 ? (key ? `${base}(显式)` : '普通(旧批无品质)') : base;
          return `${lab}×${qty}`;
        });
        return fail(`成品菜「${qDish}」存在不同品质批次，同一摊只能挂单一品质；请按品质分摊上架（需 ${matchedCookedUsed} 份，单一品质可售余量：${parts.join('、')}）。`, 0);
      }
    }
    const finishedUsed = takeFinished(stock - matchedCookedUsed);
    cookedUsed = matchedCookedUsed;
    const remNeed = stock - cookedUsed - finishedUsed;

    if (isWhaleStall && remNeed > 0) {
      return fail(
        `鲸联券摊位只收真实自有现货：成品菜「${opts.item}」只有 ${cookedUsed + finishedUsed} 份成品，摆 ${stock} 份还差 ${remNeed} 份，不能现做或早市买料补数。先下厨做好成品菜存入成品菜格，再来挂鲸联券摊位吧。`,
        energyCost,
      );
    }
    if (remNeed > 0 && price > 25 && !hasChef && cookExp < 10 && !hasOven && !hasKitchen) {
      return fail(
        `想现做 ${price} 元一盘的进阶/私房料理，需要先满足之一：考取「厨师证」、烹饪熟练度达到 10、添置「家用小烤箱」，或搬出城中村拥有独立厨房（若先把菜做进成品格则不限）。`,
        energyCost,
      );
    }
    const avail = remNeed > 0 && usePantry ? pantryCount(state.pantry, { edibleOnly: true, resellableOnly: true }) : 0;
    const matchedSellablePantry = matchedNonResellPantry
      ? (state.pantry ?? []).reduce(
          (sum, pan) => (pan.qty > 0 && !pan.nonResellable && panMatchesQItem(pan) ? sum + pan.qty : sum),
          0,
        )
      : 0;
    if (cookedUsed === 0 && finishedUsed === 0 && matchedSellablePantry === 0 && matchedNonResellPantry) {
      return fail(`「${qItem}」已绑定为仅限自用，不可二次转卖。`, 0);
    }
    const fromPantry = Math.min(remNeed, avail);
    const buyNeed = remNeed - fromPantry;
    const fuelPer = price <= 5 ? Math.min(3, Math.max(1, Math.ceil(price * 0.45))) : 3;
    const marketPer = price <= 5
      ? Math.max(1, Math.ceil(price * 0.45))
      : Math.max(2, Math.ceil(price * (hasChef ? 0.28 : 0.38)));
    pantryUsed = fromPantry;
    const cookedPackFee = (cookedUsed + finishedUsed) > 0 ? 2 : 0;
    cashCost = cookedPackFee + fromPantry * fuelPer + buyNeed * marketPer;
    const segs: string[] = [];
    if (cookedUsed > 0) segs.push(`用已做好的成品菜 ${cookedUsed} 份`);
    segs.push(...invSegText());
    if (cookedPackFee > 0) segs[segs.length - 1] += `(打包保鲜 ${cookedPackFee}元)`;
    if (fromPantry > 0) segs.push(`用储物篮鲜蔬 ${fromPantry} 份(油盐燃料 ${fromPantry * fuelPer}元)`);
    if (buyNeed > 0) segs.push(`早市现买原料 ${buyNeed} 份(${buyNeed * marketPer}元)`);
    breakdown = segs.join(' + ');
  } else if (category === 'writing') {
    energyCost = 2;
    const finishedUsed = takeFinished(stock);
    const rem = stock - finishedUsed;
    if (isWhaleStall && rem > 0) {
      return fail(
        `鲸联券摊位只收真实自有现货：写作成品「${opts.item}」现存 ${finishedUsed} 份，摆 ${stock} 份还差 ${rem} 份，不能无货现造或现印。先到工坊/工作台做好成品存入作品仓，再来挂鲸联券摊位吧。`,
        energyCost,
      );
    }
    const writeExp = Number(skills.writing ?? 0);
    const hasComputer = gear.includes('computer');
    if (rem > 0 && price > 25 && state.knowledge < 15 && writeExp < 10 && !hasComputer) {
      return fail(
        `定价超过 25 元的写作/出版物需要一定积累（见识达到 15、文字熟练度达到 10 或自备「二手笔记本电脑」任一即可）。`,
        energyCost,
      );
    }
    if (rem === 0) {
      cashCost = 2;
      breakdown = `${invSegText().join(' + ')}（装袋摆摊底费 2 元）`;
    } else {
      const invFee = finishedUsed > 0 ? 2 : 0;
      const paperBase = hasComputer ? 3 : (price <= 10 ? 3 : 8);
      const printPer = Math.max(1, price <= 5 ? Math.ceil(price * 0.4) : Math.ceil(price * (writeExp >= 25 ? 0.25 : 0.30)));
      cashCost = invFee + paperBase + rem * printPer;
      breakdown = [
        ...invSegText(),
        `纸笔排版底费 ${paperBase} 元${hasComputer ? '(电脑减免)' : ''} + 印刷装帧 ${rem}×${printPer}=${rem * printPer} 元`,
      ].join(' + ');
    }
  } else if (category === 'craft') {
    energyCost = 2;
    const finishedUsed = takeFinished(stock);
    const rem = stock - finishedUsed;
    if (isWhaleStall && rem > 0) {
      return fail(
        `鲸联券摊位只收真实自有现货：手作成品「${opts.item}」现存 ${finishedUsed} 份，摆 ${stock} 份还差 ${rem} 份，不能无货现造。先到工坊/工作台制作成品存入作品仓，再来挂鲸联券摊位吧。`,
        energyCost,
      );
    }
    const craftExp = Number(skills.craft ?? 0);
    const hasSewing = gear.includes('sewing');
    if (rem > 0 && price > 25 && craftExp < 5 && !hasSewing) {
      return fail(
        `定价超过 25 元的精致手作需要「手作熟练度 ≥ 5」或添置「老式缝纫机」（做两次微缩模型/手作小店体验或上一次手工课就能达到）。`,
        energyCost,
      );
    }
    if (rem === 0) {
      cashCost = 2;
      breakdown = `${invSegText().join(' + ')}（礼袋包装费 2 元）`;
    } else {
      const invFee = finishedUsed > 0 ? 2 : 0;
      const matPer = Math.max(1, Math.ceil(price * (craftExp >= 20 || hasSewing ? 0.30 : 0.38)));
      cashCost = invFee + rem * matPer;
      breakdown = [...invSegText(), `手作耗材 ${rem}×${matPer}=${rem * matPer} 元`].join(' + ');
    }
  } else if (category === 'music_media') {
    energyCost = 2;
    const finishedUsed = takeFinished(stock);
    const rem = stock - finishedUsed;
    if (isWhaleStall && rem > 0) {
      return fail(
        `鲸联券摊位只收真实自有现货：音像曲谱「${opts.item}」现存 ${finishedUsed} 份，摆 ${stock} 份还差 ${rem} 份，不能无货现造。先到工坊制作成品存入作品仓，再来挂鲸联券摊位吧。`,
        energyCost,
      );
    }
    const artsExp = Number(skills.arts ?? 0);
    const hasMusicGear = ['vocal_rig', 'piano_stage', 'guitar_amp', 'percussion_strings'].some((g) => gear.includes(g));
    if (rem > 0 && price > 25 && artsExp < 5 && !hasMusicGear) {
      return fail(
        `定价超过 25 元的音像曲谱现制需要「文化艺术熟练度 ≥ 5」或自备任一音乐装备（或在声乐录编台做好成品再摆摊）。`,
        energyCost,
      );
    }
    if (rem === 0) {
      cashCost = 2;
      breakdown = `${invSegText().join(' + ')}（音像封套包装费 2 元）`;
    } else {
      const invFee = finishedUsed > 0 ? 2 : 0;
      const matPer = Math.max(1, Math.ceil(price * (artsExp >= 20 || hasMusicGear ? 0.28 : 0.34)));
      cashCost = invFee + rem * matPer;
      breakdown = [...invSegText(), `母带压盘纸墨 ${rem}×${matPer}=${rem * matPer} 元`].join(' + ');
    }
  } else if (category === 'art_print') {
    energyCost = 2;
    const finishedUsed = takeFinished(stock);
    const rem = stock - finishedUsed;
    if (isWhaleStall && rem > 0) {
      return fail(
        `鲸联券摊位只收真实自有现货：画作印品「${opts.item}」现存 ${finishedUsed} 份，摆 ${stock} 份还差 ${rem} 份，不能无货现造。先到工坊制作成品存入作品仓，再来挂鲸联券摊位吧。`,
        energyCost,
      );
    }
    const artsExp = Number(skills.arts ?? 0);
    const hasArtGear = ['drawing_tablet', 'easel_oil', 'calligraphy_desk', 'computer'].some((g) => gear.includes(g));
    if (rem > 0 && price > 25 && artsExp < 5 && !hasArtGear) {
      return fail(
        `定价超过 25 元的画作印品现制需要「文化艺术熟练度 ≥ 5」或自备任一美术装备（或在丹青画案做好成品再摆摊）。`,
        energyCost,
      );
    }
    if (rem === 0) {
      cashCost = 2;
      breakdown = `${invSegText().join(' + ')}（装裱袋包装费 2 元）`;
    } else {
      const invFee = finishedUsed > 0 ? 2 : 0;
      const matPer = Math.max(1, Math.ceil(price * (artsExp >= 20 || hasArtGear ? 0.28 : 0.34)));
      cashCost = invFee + rem * matPer;
      breakdown = [...invSegText(), `纸墨装裱耗材 ${rem}×${matPer}=${rem * matPer} 元`].join(' + ');
    }
  } else {
    energyCost = 2;
    const finishedUsed = takeFinished(stock);
    const rem = stock - finishedUsed;
    if (isWhaleStall && rem > 0) {
      return fail(
        `鲸联券摊位只收真实自有现货：影像周边「${opts.item}」现存 ${finishedUsed} 份，摆 ${stock} 份还差 ${rem} 份，不能无货现造。先到工坊制作成品存入作品仓，再来挂鲸联券摊位吧。`,
        energyCost,
      );
    }
    const photoExp = Number(skills.photo ?? 0);
    const hasCam = gear.includes('camera');
    if (rem > 0 && price > 15 && !hasCam && photoExp < 10) {
      return fail(
        `定价超过 15 元的影像周边需要「二手胶片微单」或「影像熟练度 ≥ 10」。`,
        energyCost,
      );
    }
    if (rem === 0) {
      cashCost = 2;
      breakdown = `${invSegText().join(' + ')}（护套包装费 2 元）`;
    } else {
      const invFee = finishedUsed > 0 ? 2 : 0;
      const devBase = price <= 10 ? 3 : 6;
      const printPer = Math.max(1, price <= 5 ? Math.ceil(price * 0.4) : Math.ceil(price * 0.30));
      cashCost = invFee + devBase + rem * printPer;
      breakdown = [...invSegText(), `冲扫整理底费 ${devBase} 元 + 相纸印制 ${rem}×${printPer}=${rem * printPer} 元`].join(' + ');
    }
  }

  if (stock > cookedUsed + workOutputUsed + specialtyUsed) {
    const refusal = pendingCraftRefusal(state, opts.item);
    if (refusal) return fail(refusal);
  }
  reconcileExternalCashMutation(state.money);
  const availOwn = state.money.ownCash ?? state.money.cash;
  if (availOwn < cashCost) {
    return fail(
      `摆摊备货需要 ${cashCost} 元本钱（${breakdown}，仅限自有资金），当前自有资金只有 ${Math.round(availOwn)} 元，还差 ${cashCost - Math.round(availOwn)} 元。`,
      energyCost,
    );
  }
  if (!opts.skipEnergyGate && state.vitals.energy < energyCost + 5) {
    return fail(
      `备货和支摊大约要耗 ${energyCost} 点精力，现在精力只有 ${Math.round(state.vitals.energy)} 点，先歇一歇或睡一觉再出摊吧。`,
      energyCost,
    );
  }

  return {
    ok: true,
    category,
    freshVeg,
    explicitCategory,
    cashCost,
    cookedUsed,
    workOutputUsed,
    specialtyUsed,
    pantryUsed,
    ...(pantryIngredientIds ? { pantryIngredientIds } : {}),
    pantryEdibleOnly,
    pantrySources: [],
    pantryUnitCostSum: 0,
    energyCost,
    breakdown,
    breakEvenPrice: Math.max(1, Math.ceil(cashCost / stock)),
  };
}
