/**
 * 三期生活层纯函数域：
 *   1. 芦花塘公共时间轴与二十四节气物价（§4.19）
 *   2. 八大领域经验、培训课、设备与轻载具、五档完成度定价（§4.5 / §4.10 / §4.15）
 *   3. 日有所思的「梦境切片」与深夜静谧态（§3.2）
 */

import type {
  CityArchetype,
  ClimateBand,
  JourneyLocationReadonly,
  JourneyTransportMode,
  SeasonTag,
  WeatherCode,
} from './bridge.ts';
import { CITY_SPECIALTIES_EXTRA } from './town-specialties-extra.ts';
import {
  findJob, normalizeCityName,
  OWNED_ARTS_GEAR_BONUS_RATE, SHARED_STUDIO_GEAR_RENTAL, hasSharedStudioGear, sharedStudioRentalOf,
  type SharedStudioGearSpec,
} from './jobs.ts';
export {
  OWNED_ARTS_GEAR_BONUS_RATE, SHARED_STUDIO_GEAR_RENTAL, hasSharedStudioGear, sharedStudioRentalOf,
  type SharedStudioGearSpec,
};

export type SkillDomain =
  | 'cooking'
  | 'photo'
  | 'writing'
  | 'craft'
  | 'labor'
  | 'social'
  | 'admin'
  | 'driving'
  | 'arts';

export type JobDomain = SkillDomain;

export const SKILL_DOMAIN_LABEL: Record<SkillDomain, string> = {
  cooking: '烹饪',
  photo: '影像',
  writing: '文字',
  craft: '手作',
  labor: '体力',
  social: '交际',
  admin: '办事',
  driving: '驾驶',
  arts: '文化艺术',
};

export interface TrainCourse {
  id: string;
  domain: SkillDomain;
  name: string;
  price: number;
  energyCost: number;
  expGain: number;
  knowGain: number;
  note: string;
}

export const TRAIN_COURSES: readonly TrainCourse[] = [
  { id: 'course-cooking', domain: 'cooking', name: '家常菜与火候班', price: 120, energyCost: 15, expGain: 12, knowGain: 3, note: '学调火候与备料，做饭与厨艺活不容易糊锅' },
  { id: 'course-photo', domain: 'photo', name: '街拍构图与光影课', price: 180, energyCost: 15, expGain: 12, knowGain: 4, note: '少出废片，接拍照或修图单容易出好评' },
  { id: 'course-writing', domain: 'writing', name: '实用文案与编辑课', price: 140, energyCost: 15, expGain: 12, knowGain: 5, note: '改稿更稳，写字与办公文员单报酬更稳' },
  { id: 'course-craft', domain: 'craft', name: '居家修补与手工课', price: 100, energyCost: 15, expGain: 12, knowGain: 3, note: '做手工与保洁整理更麻利，不易伤手' },
  { id: 'course-labor', domain: 'labor', name: '省力搬运与护腰课', price: 80, energyCost: 12, expGain: 12, knowGain: 2, note: '干重活懂得发力借力，体力流得慢一点' },
  { id: 'course-social', domain: 'social', name: '待人接物与照料课', price: 150, energyCost: 15, expGain: 12, knowGain: 4, note: '照料老人、接待客户更顺手' },
  { id: 'course-admin', domain: 'admin', name: '办公表格与账务课', price: 200, energyCost: 15, expGain: 12, knowGain: 6, note: '表格记账更有条理，减免返工' },
  { id: 'course-driving', domain: 'driving', name: '安全路况与跑单课', price: 220, energyCost: 15, expGain: 12, knowGain: 4, note: '认路规划更快，跑单接驾不易超时差评' },
  { id: 'course-arts', domain: 'arts', name: '舞台表现与视觉创作课', price: 240, energyCost: 15, expGain: 12, knowGain: 5, note: '打磨舞台台风与画作构图，提升艺术接单品质' },
];

export interface EquipDef {
  id: string;
  name: string;
  kind: 'tool' | 'vehicle';
  price: number;
  note: string;
  /** 购置前必须持有的证书（如私家车需驾照）。 */
  cert?: string;
}

/** 仅四轮驾照驾驶岗吃私家车加成；货运机长与电动车配送一律不沾。 */
export const CAR_BOOST_JOB_IDS = new Set(['driver', 'designated_driver', 'charter_captain']);
/** 两档私家车按从低到高排列，换购只允许升级。 */
export const CAR_EQUIP_IDS = ['car_compact', 'car_sedan'] as const;

export const EQUIP_CATALOG: readonly EquipDef[] = [
  { id: 'oven', name: '家用小烤箱', kind: 'tool', price: 600, note: '能在家里烤点心、做烘焙手艺' },
  { id: 'sewing', name: '老式缝纫机', kind: 'tool', price: 500, note: '缝补改衣与布艺手作的工具' },
  { id: 'coffee_kit', name: '手冲咖啡套组', kind: 'tool', price: 450, note: '出门或在家萃一杯手冲咖啡与茶饮的便携套具' },
  { id: 'garden_kit', name: '园艺修枝工具箱', kind: 'tool', price: 360, note: '剪枝造型与养护苗木绿植的手工整套工具' },
  { id: 'camera', name: '二手胶片微单', kind: 'tool', price: 800, note: '接街拍、印明信片与活动跟拍' },
  { id: 'computer', name: '二手笔记本电脑', kind: 'tool', price: 3000, note: '线上修图、文案排版与远程做账' },
  { id: 'folding_bike', name: '折叠自行车', kind: 'vehicle', price: 400, note: '夜间跑代驾的随身代步车（需驾照）' },
  { id: 'ebike', name: '二手电动车', kind: 'vehicle', price: 2500, note: '跑平台送外卖或片区送快递的吃饭家伙' },
  { id: 'car_compact', name: '经济代步小车', kind: 'vehicle', price: 8800, cert: '驾照', note: '需驾照；开网约车/代驾/包车精力 -15%、单价 +10%（每 8 次保养 ¥65）' },
  { id: 'car_sedan', name: '舒适家用轿车', kind: 'vehicle', price: 18000, cert: '驾照', note: '需驾照；开网约车/代驾/包车精力 -25%、单价 +18%，换购自动按 15% 回收旧车（每 8 次保养 ¥90）' },
  // 文化艺术系 7 套专属装备
  { id: 'vocal_rig', name: '便携电容麦与声卡套装', kind: 'tool', price: 780, note: '录音棚录唱、线上弹唱与配音小样设备' },
  { id: 'piano_stage', name: '88 键重锤便携舞台电钢', kind: 'tool', price: 2200, note: '琴行伴奏、独奏与编曲排练设备' },
  { id: 'guitar_amp', name: '木电双用吉他与便携音箱', kind: 'tool', price: 1180, note: '弹唱编配与乐队排练录轨器材' },
  { id: 'percussion_strings', name: '箱鼓与小提琴合奏琴盒', kind: 'tool', price: 1350, note: '打击乐与弦乐室内演出的随身乐器套组' },
  { id: 'drawing_tablet', name: '压感数位屏与手绘板', kind: 'tool', price: 1280, note: '漫画分镜、商稿约稿与线稿上色利器' },
  { id: 'easel_oil', name: '实木画架与亚麻油画箱', kind: 'tool', price: 960, note: '外景写生与大尺幅布面油画创作器材' },
  { id: 'calligraphy_desk', name: '端砚宣纸水墨工笔案台', kind: 'tool', price: 860, note: '国画工笔、扇面题字与装裱创作台具' },
];

export function findCourse(q: string): TrainCourse | null {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return null;
  return TRAIN_COURSES.find((c) =>
    c.id === s
    || c.domain === s
    || SKILL_DOMAIN_LABEL[c.domain] === q.trim()
    || c.name.includes(q.trim()),
  ) ?? null;
}

export function findEquip(q: string): EquipDef | null {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return null;
  return EQUIP_CATALOG.find((e) => e.id === s || e.name.toLowerCase().includes(s)) ?? null;
}

export interface EquipMaintainRule {
  every: number;
  cost: number;
  label: string;
}

export const EQUIP_MAINTAIN: Record<string, EquipMaintainRule> = {
  garden_kit: { every: 8, cost: 22, label: '磨剪防锈油与园艺手套换新' },
  folding_bike: { every: 10, cost: 20, label: '链条上油与胎压刹车微调' },
  coffee_kit: { every: 8, cost: 28, label: '滤纸耗材与磨芯除垢清理' },
  sewing: { every: 10, cost: 25, label: '缝纫机上油、梭芯与换针' },
  oven: { every: 8, cost: 25, label: '烤盘垫纸与炉膛清垢校温' },
  camera: { every: 10, cost: 40, label: '传感器除尘与防潮保养耗材' },
  ebike: { every: 8, cost: 35, label: '补胎换刹片与充电耗损维护' },
  computer: { every: 12, cost: 30, label: '散热清灰与外设耗损维护' },
  vehicle_car: { every: 6, cost: 55, label: '洗车保养与机油里程分摊' },
  car_compact: { every: 8, cost: 65, label: '代步小车例行保养与机油胎压检修' },
  car_sedan: { every: 8, cost: 90, label: '家用轿车全面保养与制动油液检修' },
  // 文化艺术系 7 套装备阶梯保养
  vocal_rig: { every: 10, cost: 32, label: '防喷网换洗与电容麦防潮校准' },
  piano_stage: { every: 8, cost: 48, label: '琴键阻尼校准与延音踏板养护' },
  guitar_amp: { every: 8, cost: 36, label: '换弦品丝抛光与音箱电位器清灰' },
  percussion_strings: { every: 8, cost: 42, label: '鼓皮调音松香护理与弓毛保养' },
  drawing_tablet: { every: 10, cost: 34, label: '压感笔芯换新与色域校色维护' },
  easel_oil: { every: 6, cost: 44, label: '松节油洗笔润毛与画架紧固保养' },
  calligraphy_desk: { every: 8, cost: 30, label: '狼毫兼毫洗笔养护与宣纸防潮' },
};

export function equipMaintainName(key: string): string {
  if (key === 'vehicle_car') return '运营车辆';
  return EQUIP_CATALOG.find((e) => e.id === key)?.name ?? key;
}

export function jobMaintainKey(jobId: string, equip?: string, gear?: readonly string[]): string | null {
  if (CAR_BOOST_JOB_IDS.has(jobId) && gear) {
    // 持有私家车时按车计保养，未持车时完全走原来的运营车辆/折叠车口径。
    for (const id of [...CAR_EQUIP_IDS].reverse()) {
      if (gear.includes(id)) return id;
    }
  }
  if (jobId === 'driver' || jobId === 'charter_captain') return 'vehicle_car';
  if (equip && Object.prototype.hasOwnProperty.call(EQUIP_MAINTAIN, equip)) return equip;
  return null;
}

export type TownStallCategory = 'produce' | 'food' | 'craft' | 'writing' | 'photo' | 'music_media' | 'art_print';

export interface SpecialtyDef {
  id: string;
  city: string;
  category: 'pantry_dry' | 'tea_drink' | 'snack' | 'craft_mat' | 'souvenir';
  name: string;
  price: number;
  useMode: 'pantry' | 'drink' | 'snack' | 'snack_or_pantry' | 'collect_or_stall';
  pantryId?: string;
  pantryKind?: 'veg' | 'starch' | 'fruit' | 'herb' | 'craft_mat';
  foodGain?: number;
  funGain?: number;
  energyGain?: number;
  charges?: number;
  knowFirst?: number;
  stallCategory?: TownStallCategory;
  note: string;
  /** 单 31：北欧 10 城归途 returnBundleV22 伴手礼同步元数据（既有目录条目缺省不填）。 */
  sourceBundle?: 'returnBundleV22';
  cityId?: string;
  priceStatus?: 'unverified_exact';
  bundleCategory?: 'travel_souvenir_small' | 'travel_shopping';
  payRule?: 'allowance_first' | 'own_only';
  nonResellable?: boolean;
  nonResellableIfAllowanceUsed?: boolean;
}

export const CITY_SPECIALTIES: readonly SpecialtyDef[] = [
  { id: 'lz_lily_dry', city: '兰州', category: 'pantry_dry', name: '兰州真空甜百合干', price: 24, useMode: 'pantry', pantryId: 'lily_dry', pantryKind: 'veg', stallCategory: 'produce', note: '入炖汤甜品提鲜润口。' },
  { id: 'lz_pepper', city: '兰州', category: 'pantry_dry', name: '陇南大红袍花椒', price: 18, useMode: 'pantry', pantryId: 'spice_pack', pantryKind: 'herb', stallCategory: 'produce', note: '炖羊肉与牛肉面提味底料。' },
  { id: 'lz_sanpaotai', city: '兰州', category: 'tea_drink', name: '盖碗三泡台料包', price: 22, useMode: 'drink', funGain: 14, energyGain: 5, stallCategory: 'food', note: '枸杞红枣桂圆冰糖茶包，泡饮解乏。' },
  { id: 'lz_rose_jam', city: '兰州', category: 'snack', name: '苦水玫瑰花酱', price: 26, useMode: 'snack_or_pantry', pantryId: 'honey', pantryKind: 'herb', foodGain: 24, funGain: 14, stallCategory: 'food', note: '可直接抹面包吃，或当花蜜入烘焙。' },
  { id: 'lz_gourd_blank', city: '兰州', category: 'craft_mat', name: '素面小葫芦坯', price: 20, useMode: 'pantry', pantryId: 'lz_gourd_blank', pantryKind: 'craft_mat', stallCategory: 'craft', note: '进织造手作台加工为彩绘刻花小葫芦。' },
  { id: 'lz_bridge_mark', city: '兰州', category: 'souvenir', name: '黄河铁桥木刻书签', price: 16, useMode: 'collect_or_stall', knowFirst: 1, stallCategory: 'writing', note: '首次获得见识 +1，亦可摆摊转卖。' },

  { id: 'bj_chestnut', city: '北京', category: 'pantry_dry', name: '怀柔去壳熟板栗仁', price: 22, useMode: 'snack_or_pantry', pantryId: 'chestnut', pantryKind: 'starch', foodGain: 26, funGain: 10, stallCategory: 'food', note: '便携甜栗，亦可入炖菜。' },
  { id: 'bj_sweet_sauce', city: '北京', category: 'pantry_dry', name: '京式六味甜面酱', price: 16, useMode: 'pantry', pantryId: 'sweet_sauce', pantryKind: 'herb', stallCategory: 'food', note: '复刻炸酱面与烤鸭荷叶卷的增香酱料。' },
  { id: 'bj_jasmine_tea', city: '北京', category: 'tea_drink', name: '浓香茉莉花茶罐', price: 28, useMode: 'drink', funGain: 15, energyGain: 5, stallCategory: 'food', note: '京味花茶，泡饮舒心提神。' },
  { id: 'bj_pastry_box', city: '北京', category: 'snack', name: '京八件手工糕点盒', price: 34, useMode: 'snack', charges: 2, foodGain: 30, funGain: 14, stallCategory: 'food', note: '可分 2 次享用的旅途高情绪点心盒。' },
  { id: 'bj_tuer_blank', city: '北京', category: 'craft_mat', name: '素坯兔儿爷彩绘套', price: 26, useMode: 'pantry', pantryId: 'bj_tuer_blank', pantryKind: 'craft_mat', stallCategory: 'craft', note: '进织造手作台加工为手绘金线兔儿爷摆件。' },
  { id: 'bj_axis_cards', city: '北京', category: 'souvenir', name: '中轴线铜版明信片套', price: 20, useMode: 'collect_or_stall', knowFirst: 1, stallCategory: 'photo', note: '首次获得见识 +1，亦可挂影像摊转卖。' },

  { id: 'hz_pianerchuan', city: '杭州', category: 'snack', name: '片儿川', price: 14, useMode: 'snack', foodGain: 24, energyGain: 4, stallCategory: 'food', note: '雪菜、笋片和瘦肉片在汤里打了个滚，鲜得眉毛都要掉下来。' },
  { id: 'hz_dingshenggao', city: '杭州', category: 'snack', name: '定胜糕', price: 9, useMode: 'snack', foodGain: 10, funGain: 8, stallCategory: 'food', note: '粉红米糕裹着细豆沙，临考前吃一块讨个好彩头。' },
  { id: 'hz_oufen', city: '杭州', category: 'snack', name: '西湖藕粉', price: 12, useMode: 'snack', foodGain: 16, energyGain: 6, funGain: 2, stallCategory: 'food', note: '凉水调匀滚水冲开，小勺转上几圈，碗底透出一朵青花。' },
  { id: 'hz_longjing_brew', city: '杭州', category: 'tea_drink', name: '虎跑泉现泡龙井', price: 24, useMode: 'drink', energyGain: 14, funGain: 4, knowFirst: 1, stallCategory: 'food', note: '明前茶芽在虎跑泉热水里打旋沉底，午后第二泡正好入口。' },
  { id: 'hz_silk_umbrella', city: '杭州', category: 'souvenir', name: '西湖绸伞', price: 36, useMode: 'collect_or_stall', knowFirst: 2, stallCategory: 'craft', note: '细竹撑起一幅绸面山水，雨落在伞上给断桥添了几圈涟漪。' },

  { id: 'cd_dandan_noodle', city: '成都', category: 'snack', name: '红油担担面', price: 12, useMode: 'snack', foodGain: 24, funGain: 6, stallCategory: 'food', note: '肉臊脆香、红油麻辣鲜亮，拌开一碗趁热嗦完最解馋。' },
  { id: 'cd_zhong_dumpling', city: '成都', category: 'snack', name: '红油甜辣水饺', price: 14, useMode: 'snack', foodGain: 26, funGain: 6, stallCategory: 'food', note: '皮薄馅足的水饺裹上复制酱油和红油，微甜带辣越吃越上头。' },
  { id: 'cd_ice_jelly', city: '成都', category: 'snack', name: '手搓红糖冰粉', price: 9, useMode: 'snack', foodGain: 12, funGain: 10, stallCategory: 'food', note: '清凉滑嫩带细密气孔，浇上浓红糖、山楂碎和焙香花生碎。' },
  { id: 'cd_gaiwan_tea', city: '成都', category: 'tea_drink', name: '川西竹叶青茶罐', price: 24, useMode: 'drink', energyGain: 14, funGain: 6, knowFirst: 1, stallCategory: 'food', note: '高山扁平嫩芽冲入沸水后竖立沉浮，茶汤清亮回甘。' },
  { id: 'cd_bamboo_weave', city: '成都', category: 'souvenir', name: '崇州细竹编茶托', price: 34, useMode: 'collect_or_stall', knowFirst: 2, stallCategory: 'craft', note: '细如发丝的慈竹篾片密织而成，承托盖碗温润防烫。' },

  { id: 'gz_shrimp_dumpling', city: '广州', category: 'snack', name: '西关晶莹虾饺', price: 15, useMode: 'snack', foodGain: 24, funGain: 8, stallCategory: 'food', note: '半透明澄面皮捏出细密褶纹，一口咬开是鲜甜爽弹的整虾仁。' },
  { id: 'gz_double_skin_milk', city: '广州', category: 'snack', name: '顺德双皮奶', price: 11, useMode: 'snack', foodGain: 16, funGain: 9, stallCategory: 'food', note: '水牛奶凝出双层细滑奶皮，奶香醇厚，冷热皆宜。' },
  { id: 'gz_boat_congee', city: '广州', category: 'snack', name: '荔湾艇仔粥', price: 13, useMode: 'snack', foodGain: 26, energyGain: 4, stallCategory: 'food', note: '米花熬得绵滑滚烫，现冲鱼片、浮皮、油条碎和脆花生。' },
  { id: 'gz_fenghuang_tea', city: '广州', category: 'tea_drink', name: '岭南凤凰单丛茶', price: 26, useMode: 'drink', energyGain: 14, funGain: 6, knowFirst: 1, stallCategory: 'food', note: '条索紧结带天然山韵蜜兰香，沸水冲泡喉韵悠长。' },
  { id: 'gz_canton_enamel', city: '广州', category: 'souvenir', name: '广彩花鸟小茶杯', price: 38, useMode: 'collect_or_stall', knowFirst: 2, stallCategory: 'craft', note: '白瓷胎上手绘金彩折枝花鸟，绚丽华贵不失清雅。' },

  { id: 'town_osmanthus', city: '通用', category: 'tea_drink', name: '手筛干金桂花罐', price: 18, useMode: 'pantry', pantryId: 'chamomile', pantryKind: 'herb', stallCategory: 'produce', note: '居家常备桂花香料，可替代洋甘菊桂花入茶入点心。' },
  { id: 'town_bamboo_dry', city: '通用', category: 'pantry_dry', name: '水乡手晒春笋干', price: 20, useMode: 'pantry', pantryId: 'wild_rice_stem', pantryKind: 'veg', stallCategory: 'produce', note: '跨季替代脆茭白入锅，缓解反季缺料。' },
  ...CITY_SPECIALTIES_EXTRA,
];

export function findSpecialty(
  q: string,
  city?: string,
  extraSpecialties?: readonly SpecialtyDef[],
): SpecialtyDef | null {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return null;
  const merged = extraSpecialties?.length ? [...CITY_SPECIALTIES, ...extraSpecialties] : CITY_SPECIALTIES;
  const norm = city ? normalizeCityName(city) : '';
  const pool = norm
    ? merged.filter((x) => x.city === norm || x.city === '通用')
    : merged;
  return pool.find((x) => x.id.toLowerCase() === s || x.name.toLowerCase() === s || x.name.toLowerCase().includes(s))
    ?? merged.find((x) => x.id.toLowerCase() === s || x.name.toLowerCase() === s || x.name.toLowerCase().includes(s))
    ?? null;
}

export function specialtiesForCity(
  city: CitySceneContext = '兰州',
  opts?: CitySceneOptions,
  extraSpecialties?: readonly SpecialtyDef[],
): SpecialtyDef[] {
  const route = resolveCitySceneRoute(city, opts);
  if (route.tier === 1) return [];
  const merged = extraSpecialties?.length ? [...CITY_SPECIALTIES, ...extraSpecialties] : CITY_SPECIALTIES;
  if (route.tier === 2) {
    return merged.filter((x) => x.city === route.builtinCity || x.city === '通用');
  }
  const cityName = route.city ? normalizeCityName(route.city) : '';
  return merged.filter((x) => (cityName && x.city === cityName) || x.city === '通用');
}

/* ------------------------------------------------------------------ */
/* 五档完成度定价（§4.10）                                             */
/* ------------------------------------------------------------------ */

export type WorkGradeId = 'smash' | 'passable' | 'decent' | 'good' | 'brilliant';

export interface WorkGradeResult {
  grade: WorkGradeId;
  label: string;
  mult: number;
  text: string;
}

const GRADE_TABLE: Record<WorkGradeId, { label: string; mult: number }> = {
  smash: { label: '砸了', mult: 0.3 },
  passable: { label: '凑合', mult: 0.6 },
  decent: { label: '过得去', mult: 0.9 },
  good: { label: '不错', mult: 1.2 },
  brilliant: { label: '漂亮', mult: 1.6 },
};

/**
 * 依据领域经验、培训次数与当下身心状态算出这一班的五档完成度。
 * `roll` 仅用于确定性测试；线上由真实随机数抽样。
 */
export function rollWorkGrade(opts: {
  domainExp: number;
  trainedCount: number;
  energy: number;
  hasBadCond: boolean;
  hasHangover: boolean;
  hasBadMood: boolean;
  hasGoodMood: boolean;
  /** 若由 moodSummary 传入净分权重，优先以此为准，避免混合心情抵消。 */
  moodScoreDelta?: number;
  hasFreshVeg?: boolean;
  domain?: SkillDomain;
  jobName: string;
  roll?: number;
}): WorkGradeResult {
  const r = typeof opts.roll === 'number' && Number.isFinite(opts.roll) ? opts.roll : Math.random();
  let score = 0.5 + (Math.min(100, Math.max(0, opts.domainExp)) / 100) * 0.38;
  score += Math.min(3, opts.trainedCount) * 0.08;
  if (opts.energy < 25) score -= 0.25;
  if (opts.hasBadCond) score -= 0.16;
  if (opts.hasHangover) score -= 0.35;
  if (typeof opts.moodScoreDelta === 'number' && Number.isFinite(opts.moodScoreDelta)) {
    score += opts.moodScoreDelta;
  } else {
    if (opts.hasGoodMood && !opts.hasBadMood) score += 0.05;
  }
  if (opts.hasFreshVeg && opts.domain === 'cooking') score += 0.14;

  /* 从随机抖动与实力线叠加出五档（熟练+培训后几乎不再砸锅，新手有失手亏本风险）。 */
  const adj = score + (r - 0.5) * 0.65;
  let grade: WorkGradeId;
  if (adj < 0.32) grade = 'smash';
  else if (adj < 0.52) grade = 'passable';
  else if (adj < 0.78) grade = 'decent';
  else if (adj < 1.02) grade = 'good';
  else grade = 'brilliant';

  const row = GRADE_TABLE[grade];
  const textByGrade: Record<WorkGradeId, string> = {
    smash: `今天这趟「${opts.jobName}」出了岔子，返工了大半，只拿回很少一点钱`,
    passable: `今天这趟「${opts.jobName}」算勉强交了差，人家挑了几句毛病`,
    decent: `今天这趟「${opts.jobName}」顺顺当当地做完了，该拿多少拿多少`,
    good: `今天这趟「${opts.jobName}」干得不错，对方挺满意，多给了点赏钱`,
    brilliant: `今天这趟「${opts.jobName}」干得特别漂亮，人家夸完问下次还能不能再找你`,
  };
  return { grade, label: row.label, mult: row.mult, text: textByGrade[grade] };
}

/* ------------------------------------------------------------------ */
/* 二十四节气与兰州公共时间轴（§4.19）                                  */
/* ------------------------------------------------------------------ */

export interface SolarTermInfo {
  name: string;
  season: 'spring' | 'summer' | 'autumn' | 'winter';
  note: string;
}

const SOLAR_TERMS: readonly { mmdd: number; name: string; season: SolarTermInfo['season']; note: string }[] = [
  { mmdd: 105, name: '小寒', season: 'winter', note: '天冷风硬，屋里炖锅热汤最舒坦' },
  { mmdd: 120, name: '大寒', season: 'winter', note: '一年里最冷的几天，早市热豆浆摊前排着队' },
  { mmdd: 204, name: '立春', season: 'spring', note: '河冰微融，早市上开始冒出头茬春菜' },
  { mmdd: 219, name: '雨水', season: 'spring', note: '河风带着水汽，岸边柳条透了绿意' },
  { mmdd: 306, name: '惊蛰', season: 'spring', note: '春雷响过，菜摊上摆出嫩绿的香椿芽' },
  { mmdd: 321, name: '春分', season: 'spring', note: '昼夜平分，青团铺子门前飘着艾草香' },
  { mmdd: 405, name: '清明', season: 'spring', note: '雨丝细密，南滨河路早市卖着新采的春茶' },
  { mmdd: 420, name: '谷雨', season: 'spring', note: '春末雨足，嫩蚕豆和竹笋最鲜' },
  { mmdd: 506, name: '立夏', season: 'summer', note: '天渐暖和，张掖路支起酿皮和甜醅子小摊' },
  { mmdd: 521, name: '小满', season: 'summer', note: '河水渐丰，新摘的果子和蚕豆上了市' },
  { mmdd: 606, name: '芒种', season: 'summer', note: '梅子黄了，正适合熬一罐酸甜青梅酱' },
  { mmdd: 621, name: '夏至', season: 'summer', note: '白昼最长，傍晚河边乘凉的人到九点还不散' },
  { mmdd: 707, name: '小暑', season: 'summer', note: '热浪起来了，冰镇绿豆汤和甜醅子最抢手' },
  { mmdd: 723, name: '大暑', season: 'summer', note: '三伏盛夏，午后街上静悄悄的' },
  { mmdd: 808, name: '立秋', season: 'autumn', note: '早晚有了凉意，秋茄和新瓜果脆生生的' },
  { mmdd: 823, name: '处暑', season: 'autumn', note: '暑气渐收，傍晚云彩常染成橘子色' },
  { mmdd: 908, name: '白露', season: 'autumn', note: '清晨草尖挂着露水，早市板栗刚炒好' },
  { mmdd: 923, name: '秋分', season: 'autumn', note: '河岸柳色转黄，糖炒栗子和桂花也开了' },
  { mmdd: 1008, name: '寒露', season: 'autumn', note: '夜露渐重，糖炒栗子和热牛奶摆上摊头' },
  { mmdd: 1023, name: '霜降', season: 'autumn', note: '秋意深了，早晚添件薄外套正好' },
  { mmdd: 1107, name: '立冬', season: 'winter', note: '河风转凉，张掖路晚市熬上了萝卜羊汤' },
  { mmdd: 1122, name: '小雪', season: 'winter', note: '初冬微寒，烤红薯炉子在街角冒白烟' },
  { mmdd: 1207, name: '大雪', season: 'winter', note: '夜长昼短，早睡最养神' },
  { mmdd: 1222, name: '冬至', season: 'winter', note: '家家都在剁饺子馅，热气能暖透整条张掖路' },
];

export function solarTermOf(now: Date): SolarTermInfo {
  const mmdd = (now.getMonth() + 1) * 100 + now.getDate();
  let cur = SOLAR_TERMS[SOLAR_TERMS.length - 1];
  for (const t of SOLAR_TERMS) {
    if (mmdd >= t.mmdd) cur = t;
  }
  return { name: cur.name, season: cur.season, note: cur.note };
}

export interface StreetWindow {
  id: 'morning-market' | 'night-clearance' | 'weekend-flea' | 'in-transit' | 'city-scene';
  street: string;
  place: string;
  label: string;
  hint: string;
  discount: number;
  tier?: 1 | 2 | 3 | 4;
}

export type CitySceneContext =
  | string
  | JourneyLocationReadonly
  | {
    phase?: 'idle' | 'home' | 'staying' | 'traveling' | '';
    city?: string;
    cityName?: string;
    destinationCity?: string | null;
    transportMode?: JourneyTransportMode | null;
    cityArchetype?: CityArchetype;
    climateBand?: ClimateBand;
    seasonTag?: SeasonTag;
    weatherCode?: WeatherCode;
  };

export interface CitySceneOptions {
  legacyDefaultCity?: 'lanzhou';
}

export type CitySceneRoute =
  | { tier: 1; mode: JourneyTransportMode | 'default' }
  | { tier: 2; builtinCity: '兰州' | '北京' | '杭州' | '成都' | '广州' }
  | {
    tier: 3;
    city: string;
    archetype: CityArchetype;
    seasonTag?: SeasonTag;
    weatherCode?: WeatherCode;
    climateBand?: ClimateBand;
  }
  | { tier: 4; city: string };

export const TRAVELING_SCENES: Record<JourneyTransportMode | 'default', { place: string; label: string; hint: string }> = {
  hsr: {
    place: '高铁车厢窗边',
    label: '飞驰在途',
    hint: '站台灯牌和沿线田野一阵阵往后掠过去，车厢里广播报着下一站里程',
  },
  train: {
    place: '绿皮卧铺车厢',
    label: '铁道在途',
    hint: '铁轨接缝一节一节响，茶水房飘着热气，窗外路灯和远山慢慢换了颜色',
  },
  flight: {
    place: '候机厅与舷窗外',
    label: '云端航程',
    hint: '登机口屏幕一排排翻着航班时刻，云层上面天光干净得很',
  },
  bus: {
    place: '长途客运站台',
    label: '公路在途',
    hint: '行李放进车肚里，公路边行道树和加油站慢悠悠从车窗擦过去',
  },
  ship: {
    place: '客轮甲板栏杆旁',
    label: '水路航程',
    hint: '江面或海面晃着细碎波光，船笛响过之后风里全是潮湿水汽',
  },
  drive: {
    place: '公路休息区旁',
    label: '自驾在途',
    hint: '沿着国道服务区一路停停走走，导航屏幕上里程一公里一公里往下掉',
  },
  default: {
    place: '赶路途中',
    label: '旅途在途',
    hint: '正在往下一座城赶路，车窗外风景不停往后退，暂时还没落地安顿',
  },
};

export const ARCHETYPE_SCENES: Record<CityArchetype, {
  basePlace: string;
  baseHint: string;
  byWeather?: Partial<Record<WeatherCode, { place: string; hint: string }>>;
  bySeason?: Partial<Record<SeasonTag, { place: string; hint: string }>>;
}> = {
  coastal: {
    basePlace: '防波堤海滨步道',
    baseHint: '风里带点咸湿海腥味，渔船和礁石在近海轻轻晃',
    byWeather: {
      rain: { place: '避风港渔人石阶', hint: '海面飘着细雨，码头棚檐下摆着湿漉漉的渔网和竹筐' },
      wind: { place: '海滨栈道防风栏', hint: '海风把浪头卷成白沫，栈道边的海桐枝叶被吹得哗哗响' },
    },
    bySeason: {
      summer: { place: '滨海椰林长堤', hint: '阳光晒得堤岸石板发亮，远处海面蓝成一片' },
    },
  },
  watertown: {
    basePlace: '临河石桥老巷口',
    baseHint: '黑瓦白墙贴着河道排开，石阶边偶尔有乌篷船慢悠悠划过',
    byWeather: {
      rain: { place: '青石板巷口', hint: '细雨把青石板润得发亮，沿河茶铺刚揭开木门板透出茶香' },
      clear: { place: '河埠石阶旁', hint: '日头照在泛绿的河面上，廊棚底下挂着几盏素面灯笼' },
    },
  },
  historic: {
    basePlace: '古城墙根青砖路',
    baseHint: '城门洞底下风穿堂而过，老牌坊和旧砖墙边走着散步的街坊',
    byWeather: {
      rain: { place: '老城回廊檐下', hint: '雨水顺着灰瓦滴在石阶上，旧木门楣显得格外沉静' },
      snow: { place: '古城墙角银杏树下', hint: '薄雪落在黛瓦飞檐上，青砖巷道安静得能听见脚步声' },
    },
    bySeason: {
      autumn: { place: '旧城钟楼石街', hint: '秋风把院墙里的银杏叶吹落一地，老城檐角在秋阳里发暖' },
    },
  },
  mountain: {
    basePlace: '半山盘山石阶口',
    baseHint: '石梯顺着山势起起伏伏，转过弯就能看见层层叠叠的屋顶和林木',
    byWeather: {
      rain: { place: '山腰云雾凉亭', hint: '雾气顺着山坡漫上来，林子里湿漉漉地飘着松针味' },
      wind: { place: '山脊观景石台', hint: '山风从谷底吹上来，树梢和远处的山岚一起翻动' },
    },
  },
  plateau: {
    basePlace: '日光通透的石砌长街',
    baseHint: '海拔高处天蓝得发沉，阳光照在白墙和经幡上晒得人暖洋洋的',
    byWeather: {
      cold: { place: '向阳土墙石巷', hint: '高寒的风干冷透亮，背风墙根底下晒着太阳倒是暖和' },
      snow: { place: '远望雪线的碎石路边', hint: '远处山尖积着亮白的雪，空气清冽得吸一口直透胸口' },
    },
  },
  metropolis: {
    basePlace: '梧桐行道树十字路口',
    baseHint: '地铁口人来人往节奏飞快，玻璃幕墙和街头咖啡座挨在一条街上',
    byWeather: {
      rain: { place: '地下通道口便利店檐下', hint: '雨点砸在斑马线和水洼里，街灯和橱窗灯光亮成一片' },
    },
  },
  town: {
    basePlace: '小城河岸老集市口',
    baseHint: '街坊们提着菜篮子在路口寒暄，早点铺和杂货店挨得紧凑又自在',
    byWeather: {
      rain: { place: '小城骑楼走廊下', hint: '雨天街上步子慢下来，小铺门前挂着塑料雨帘透出暖黄灯光' },
    },
  },
};

export const GENERIC_CITY_SCENE = {
  morningPlace: '城中早市口',
  nightPlace: '城中晚市口',
  weekendPlace: '城中旧货集',
  defaultPlace: '城中街巷口',
  defaultHint: '街角菜摊和早点铺依次开张，行人各自按着钟点赶路或歇脚',
  dreamHomePlace: '沿着安静的街巷水边慢慢散步',
} as const;

export const CITY_STREET_WINDOWS = {
  兰州: {
    'morning-market': { street: '南滨河路', label: '晨集', hint: '鲜菜早点 8 折', discount: 0.8 },
    'night-clearance': { street: '张掖路', label: '尾货市', hint: '熟食点心半价', discount: 0.5 },
    'weekend-flea': { street: '雁滩路', label: '周末旧货集与夜唱', hint: '有旧货和小物件摆出来', discount: 1 },
  },
  北京: {
    'morning-market': { street: '鼓楼西大街', label: '胡同早市', hint: '鲜蔬早点 8 折', discount: 0.8 },
    'night-clearance': { street: '什刹海沿岸', label: '晚市尾货', hint: '熟食京味点心半价', discount: 0.5 },
    'weekend-flea': { street: '琉璃厂', label: '周末旧书文玩集', hint: '有旧连环画与书签摆出来', discount: 1 },
  },
  杭州: {
    'morning-market': { street: '河坊街', label: '早市', hint: '鲜蔬早点 8 折', discount: 0.8 },
    'night-clearance': { street: '河坊街', label: '晚市尾货', hint: '熟食点心半价', discount: 0.5 },
    'weekend-flea': { street: '河坊街', label: '周末手作集', hint: '有手作与茶器摆出来', discount: 1 },
  },
  成都: {
    'morning-market': { street: '玉林西路', label: '早市', hint: '鲜蔬豌豆尖与早点 8 折', discount: 0.8 },
    'night-clearance': { street: '春熙东大街', label: '夜市尾货', hint: '熟食串串与甜点半价', discount: 0.5 },
    'weekend-flea': { street: '人民公园片区', label: '周末坝坝茶集', hint: '旧书竹编与闲谈', discount: 1 },
  },
  广州: {
    'morning-market': { street: '永庆坊恩宁路', label: '西关早茶晨集', hint: '茶点鲜菜 8 折', discount: 0.8 },
    'night-clearance': { street: '北京路步行街', label: '晚市尾货', hint: '糖水熟食半价', discount: 0.5 },
    'weekend-flea': { street: '永庆坊恩宁路', label: '周末骑楼花市集', hint: '鲜花手作与岭南小物件', discount: 1 },
  },
} as const;

export const CITY_MARKET_SNACKS = {
  兰州: [
    { item: '冰镇灰豆子', price: 10, unit: '碗', foodGain: 32, funGain: 11 },
    { item: '燕麦甜醅子', price: 12, unit: '杯', foodGain: 26, funGain: 13 },
    { item: '牛奶鸡蛋醪糟', price: 15, unit: '碗', foodGain: 38, funGain: 16 },
    { item: '一清二白牛肉面', price: 16, unit: '碗', foodGain: 52, funGain: 14 },
  ],
  北京: [
    { item: '胡同瓷瓶老酸奶', price: 10, unit: '瓶', foodGain: 20, funGain: 10 },
    { item: '糖炒栗子与冰糖葫芦', price: 16, unit: '份', foodGain: 26, funGain: 16 },
    { item: '豌豆黄与驴打滚拼盘', price: 18, unit: '盒', foodGain: 32, funGain: 15 },
    { item: '老北京小碗干炸酱面', price: 22, unit: '碗', foodGain: 52, funGain: 15 },
    { item: '现烙门钉肉饼', price: 24, unit: '份', foodGain: 54, funGain: 14 },
  ],
  杭州: [
    { item: '片儿川', price: 14, unit: '碗', foodGain: 24, funGain: 6 },
    { item: '定胜糕', price: 9, unit: '块', foodGain: 10, funGain: 8 },
    { item: '西湖藕粉', price: 12, unit: '碗', foodGain: 16, funGain: 4 },
    { item: '虎跑泉现泡龙井', price: 24, unit: '杯', foodGain: 4, funGain: 10 },
  ],
  成都: [
    { item: '红油担担面', price: 12, unit: '碗', foodGain: 24, funGain: 6 },
    { item: '红油甜辣水饺', price: 14, unit: '碗', foodGain: 26, funGain: 6 },
    { item: '手搓红糖冰粉', price: 9, unit: '碗', foodGain: 12, funGain: 10 },
    { item: '钟鼓楼锅盔', price: 10, unit: '个', foodGain: 22, funGain: 6 },
  ],
  广州: [
    { item: '西关晶莹虾饺', price: 15, unit: '笼', foodGain: 24, funGain: 8 },
    { item: '顺德双皮奶', price: 11, unit: '碗', foodGain: 16, funGain: 9 },
    { item: '荔湾艇仔粥', price: 13, unit: '碗', foodGain: 26, funGain: 6 },
    { item: '布拉肠粉', price: 12, unit: '份', foodGain: 24, funGain: 6 },
  ],
} as const;

export function normBuiltinCityName(raw?: string): '兰州' | '北京' | '杭州' | '成都' | '广州' | '' {
  const s = String(raw ?? '').trim().replace(/[市省区县]$/, '');
  const low = s.toLowerCase();
  if (s === '兰州' || low === 'lanzhou') return '兰州';
  if (s === '北京' || low === 'beijing') return '北京';
  if (s === '杭州' || low === 'hangzhou') return '杭州';
  if (s === '成都' || low === 'chengdu') return '成都';
  if (s === '广州' || low === 'guangzhou') return '广州';
  return '';
}

export function resolveCitySceneRoute(
  cityOrCtx?: CitySceneContext,
  opts?: CitySceneOptions,
): CitySceneRoute {
  if (cityOrCtx && typeof cityOrCtx === 'object') {
    if (cityOrCtx.phase === 'traveling') {
      return { tier: 1, mode: cityOrCtx.transportMode ?? 'default' };
    }
    const rawCity = String(cityOrCtx.city ?? ('cityName' in cityOrCtx ? cityOrCtx.cityName : '') ?? '').trim();
    const builtin = normBuiltinCityName(rawCity);
    if (builtin) return { tier: 2, builtinCity: builtin };
    if (cityOrCtx.cityArchetype) {
      return {
        tier: 3,
        city: normalizeCityName(rawCity),
        archetype: cityOrCtx.cityArchetype,
        seasonTag: cityOrCtx.seasonTag,
        weatherCode: cityOrCtx.weatherCode,
        climateBand: cityOrCtx.climateBand,
      };
    }
    if (!rawCity && opts?.legacyDefaultCity === 'lanzhou') {
      return { tier: 2, builtinCity: '兰州' };
    }
    return { tier: 4, city: normalizeCityName(rawCity) };
  }

  const rawStr = typeof cityOrCtx === 'string' ? cityOrCtx.trim() : '';
  const builtin = normBuiltinCityName(rawStr);
  if (builtin) return { tier: 2, builtinCity: builtin };
  if (opts?.legacyDefaultCity === 'lanzhou') {
    return { tier: 2, builtinCity: '兰州' };
  }
  return { tier: 4, city: normalizeCityName(rawStr) };
}

function pickArchetypeScene(route: Extract<CitySceneRoute, { tier: 3 }>): { place: string; hint: string } {
  const tpl = ARCHETYPE_SCENES[route.archetype] ?? ARCHETYPE_SCENES.town;
  if (route.weatherCode && tpl.byWeather?.[route.weatherCode]) {
    return tpl.byWeather[route.weatherCode]!;
  }
  if (route.seasonTag && tpl.bySeason?.[route.seasonTag]) {
    return tpl.bySeason[route.seasonTag]!;
  }
  return { place: tpl.basePlace, hint: tpl.baseHint };
}

export function streetWindowOf(
  now: Date,
  cityOrCtx?: CitySceneContext,
  opts?: CitySceneOptions,
): StreetWindow | null {
  const route = resolveCitySceneRoute(cityOrCtx, opts);
  if (route.tier === 1) {
    const tr = TRAVELING_SCENES[route.mode] ?? TRAVELING_SCENES.default;
    return {
      id: 'in-transit',
      street: '在途',
      place: tr.place,
      label: tr.label,
      hint: tr.hint,
      discount: 1,
      tier: 1,
    };
  }

  const h = now.getHours() + now.getMinutes() / 60;
  const day = now.getDay();

  if (route.tier === 2) {
    const tbl = CITY_STREET_WINDOWS[route.builtinCity];
    if (h >= 6 && h < 9.5) {
      const row = tbl['morning-market'];
      return { id: 'morning-market', street: row.street, place: row.street, label: row.label, hint: row.hint, discount: row.discount, tier: 2 };
    }
    if (h >= 19.5 && h < 21.5) {
      const row = tbl['night-clearance'];
      return { id: 'night-clearance', street: row.street, place: row.street, label: row.label, hint: row.hint, discount: row.discount, tier: 2 };
    }
    if ((day === 0 || day === 6) && h >= 18 && h < 22) {
      const row = tbl['weekend-flea'];
      const month = now.getMonth() + 1;
      const label = route.builtinCity === '广州' && (month === 1 || month === 2) ? '迎春花市集' : row.label;
      return { id: 'weekend-flea', street: row.street, place: row.street, label, hint: row.hint, discount: row.discount, tier: 2 };
    }
    return null;
  }

  if (route.tier === 3) {
    const scene = pickArchetypeScene(route);
    if (h >= 6 && h < 9.5) {
      return { id: 'morning-market', street: scene.place, place: scene.place, label: '晨集', hint: `${scene.hint}（早市鲜菜 8 折）`, discount: 0.8, tier: 3 };
    }
    if (h >= 19.5 && h < 21.5) {
      return { id: 'night-clearance', street: scene.place, place: scene.place, label: '晚市尾货', hint: `${scene.hint}（熟食点心半价）`, discount: 0.5, tier: 3 };
    }
    if ((day === 0 || day === 6) && h >= 18 && h < 22) {
      return { id: 'weekend-flea', street: scene.place, place: scene.place, label: '周末旧货集', hint: scene.hint, discount: 1, tier: 3 };
    }
    return { id: 'city-scene', street: scene.place, place: scene.place, label: '城中漫步', hint: scene.hint, discount: 1, tier: 3 };
  }

  // Priority 4: GENERIC_CITY_SCENE (never falls back to Lanzhou unless legacyDefaultCity === 'lanzhou')
  if (h >= 6 && h < 9.5) {
    return { id: 'morning-market', street: GENERIC_CITY_SCENE.morningPlace, place: GENERIC_CITY_SCENE.morningPlace, label: '晨集', hint: '鲜菜早点 8 折', discount: 0.8, tier: 4 };
  }
  if (h >= 19.5 && h < 21.5) {
    return { id: 'night-clearance', street: GENERIC_CITY_SCENE.nightPlace, place: GENERIC_CITY_SCENE.nightPlace, label: '晚市尾货', hint: '熟食点心半价', discount: 0.5, tier: 4 };
  }
  if ((day === 0 || day === 6) && h >= 18 && h < 22) {
    return { id: 'weekend-flea', street: GENERIC_CITY_SCENE.weekendPlace, place: GENERIC_CITY_SCENE.weekendPlace, label: '周末旧货集', hint: '有旧货和小物件摆出来', discount: 1, tier: 4 };
  }
  return null;
}

export interface MarketItem {
  item: string;
  price: number;
  unit: string;
  tag?: string;
  foodGain?: number;
  funGain?: number;
  freshVeg?: boolean;
  discounted?: boolean;
  itemKind?: 'produce' | 'meal' | 'snack' | 'drink' | 'novelty';
}

function inferMarketItemKind(item: string, foodGain?: number, funGain?: number): NonNullable<MarketItem['itemKind']> {
  if (item === '青菜豆腐' || item === '番茄鸡蛋面料') return 'produce';
  if (/磁带|书签|连环画|盲盒/.test(item)) return 'novelty';
  if (/龙井|绿豆汤|灰豆|醪糟|酸奶|甜醅/.test(item)) return 'drink';
  if (/香椿青团|冰粉|定胜糕|冰糖葫芦|豆干|栗子|藕粉|双皮奶|驴打滚|豌豆黄/.test(item)) return 'snack';
  if (/片儿川|面|水饺|锅盔|虾饺|艇仔粥|肠粉|肉饼|小鱼干|红薯|糖藕/.test(item)) return 'meal';
  if ((foodGain ?? 0) <= 0 && (funGain ?? 0) > 0) return 'novelty';
  return 'snack';
}

/**
 * 确定性街市物价表（支持四级城景路由：在途禁用外食采买、内置双城保留全套风味、第三城与通用兜底绝不回落兰州）。
 */
export function marketCatalogOf(
  now: Date,
  localDate: string,
  cityOrCtx?: CitySceneContext,
  opts?: CitySceneOptions,
): MarketItem[] {
  const route = resolveCitySceneRoute(cityOrCtx, opts);
  if (route.tier === 1) {
    return [];
  }

  let h = 0;
  for (let i = 0; i < localDate.length; i++) h = (h * 33 + localDate.charCodeAt(i)) >>> 0;
  const delta = (offset: number) => ((h + offset) % 5) - 2;

  const term = solarTermOf(now);
  const win = streetWindowOf(now, cityOrCtx, opts);
  const vegDisc = win?.id === 'morning-market' ? win.discount : 1;
  const cookedDisc = win?.id === 'night-clearance' ? win.discount : 1;

  const seasonalBySeason: Record<SolarTermInfo['season'], { item: string; base: number; unit: string; food: number; fun: number }> = {
    spring: { item: '香椿青团', base: 10, unit: '盒', food: 26, fun: 10 },
    summer: { item: '冰镇绿豆汤', base: 8, unit: '碗', food: 22, fun: 12 },
    autumn: { item: '桂花糖藕配栗子', base: 12, unit: '份', food: 30, fun: 10 },
    winter: { item: '炭烤红薯', base: 9, unit: '个', food: 28, fun: 10 },
  };
  const sea = seasonalBySeason[term.season];
  const morningTag = win?.id === 'morning-market' ? `${win.label}8折` : '生鲜';
  const nightTag = win?.id === 'night-clearance' ? '尾货半价' : '熟食';

  const list: MarketItem[] = [
    {
      item: '青菜豆腐',
      price: Math.max(3, Math.round((7 + delta(1)) * vegDisc)),
      unit: '一份',
      tag: win?.id === 'morning-market' ? `${win.label}8折·带露水` : '生鲜',
      foodGain: 28,
      funGain: 6,
      freshVeg: win?.id === 'morning-market',
      discounted: win?.id === 'morning-market',
      itemKind: 'produce',
    },
    {
      item: '番茄鸡蛋面料',
      price: Math.max(4, Math.round((10 + delta(2)) * vegDisc)),
      unit: '一份',
      tag: morningTag,
      foodGain: 30,
      funGain: 6,
      freshVeg: win?.id === 'morning-market',
      discounted: win?.id === 'morning-market',
      itemKind: 'produce',
    },
    {
      item: '小鱼干配菜',
      price: Math.max(4, Math.round((12 + delta(3)) * cookedDisc)),
      unit: '一份',
      tag: nightTag,
      foodGain: 32,
      funGain: 8,
      discounted: win?.id === 'night-clearance',
      itemKind: 'meal',
    },
    {
      item: sea.item,
      price: Math.max(4, Math.round((sea.base + delta(4)) * (win?.id === 'night-clearance' ? 0.5 : 1))),
      unit: sea.unit,
      tag: `${term.name}时令${win?.id === 'night-clearance' ? '·尾货半价' : ''}`,
      foodGain: sea.food,
      funGain: sea.fun,
      discounted: win?.id === 'night-clearance',
      itemKind: inferMarketItemKind(sea.item, sea.food, sea.fun),
    },
  ];

  if (win?.id === 'night-clearance') {
    const nightTagByCity: Record<'兰州' | '北京' | '杭州' | '成都' | '广州', string> = {
      兰州: '张掖路尾货',
      北京: '什刹海尾货',
      杭州: '河坊街尾货',
      成都: '春熙东大街尾货',
      广州: '北京路尾货',
    };
    const clearanceTag = route.tier === 2 ? nightTagByCity[route.builtinCity] : '晚市尾货';
    list.push({
      item: '酱卤豆干拼盘',
      price: 6,
      unit: '半价袋',
      tag: clearanceTag,
      foodGain: 34,
      funGain: 10,
      discounted: true,
      itemKind: 'snack',
    });
  }
  if (win?.id === 'weekend-flea') {
    if (route.tier === 2 && route.builtinCity === '北京') {
      list.push(
        { item: '琉璃厂旧连环画', price: 14, unit: '本', tag: '周末旧书文玩集', foodGain: 0, funGain: 26, itemKind: 'novelty' },
        { item: '老胡同铜纹书签', price: 8, unit: '枚', tag: '周末集市', foodGain: 0, funGain: 20, itemKind: 'novelty' },
      );
    } else {
      list.push(
        { item: '旧磁带随身听小带', price: 14, unit: '盘', tag: '周末旧货集', foodGain: 0, funGain: 26, itemKind: 'novelty' },
        { item: '街口扭蛋机盲盒', price: 5, unit: '颗', tag: '周末集市', foodGain: 0, funGain: 20, itemKind: 'novelty' },
      );
    }
  }
  if (route.tier === 2 && cityOrCtx !== undefined) {
    const targetCity = route.builtinCity;
    for (const sk of CITY_MARKET_SNACKS[targetCity]) {
      list.push({
        item: sk.item,
        price: win?.id === 'night-clearance' ? Math.max(4, Math.round(sk.price * cookedDisc)) : sk.price,
        unit: sk.unit,
        tag: `${targetCity}风味${win?.id === 'night-clearance' ? '·半价' : ''}`,
        foodGain: sk.foodGain,
        funGain: sk.funGain,
        discounted: win?.id === 'night-clearance',
        itemKind: inferMarketItemKind(sk.item, sk.foodGain, sk.funGain),
      });
    }
  }
  return list;
}

/* ------------------------------------------------------------------ */
/* 睡眠梦境切片与深夜静谧态（§3.2）                                    */
/* ------------------------------------------------------------------ */

export function isLateNightQuiet(at: Date): boolean {
  const h = at.getHours();
  return h >= 0 && h < 4;
}

export function buildDreamSlice(opts: {
  wants: readonly string[];
  pledges: readonly string[];
  overdueCount: number;
  recentTexts: readonly string[];
  journeyCity?: string;
  city?: string;
  phase?: 'idle' | 'home' | 'staying' | 'traveling' | '';
  transportMode?: JourneyTransportMode | null;
  cityArchetype?: CityArchetype;
  seasonTag?: SeasonTag;
  weatherCode?: WeatherCode;
  legacyDefaultCity?: 'lanzhou';
  lowEnergy?: boolean;
  /** 单 22 复验返修 R2：回忆抽取权重加成（photo 旅行陈列角，严格居家生效）。 */
  memoryWeightBonus?: number;
  roll?: number;
}): string | null {
  const recallBonus = Math.max(0, Math.min(0.2, Number(opts.memoryWeightBonus) || 0));
  const chance = Math.min(0.95, (opts.overdueCount > 0 || opts.lowEnergy ? 0.45 : 0.25) + recallBonus);
  const r = typeof opts.roll === 'number' && Number.isFinite(opts.roll) ? opts.roll : Math.random();
  if (r >= chance) return null;

  const anchor = opts.pledges[0] || opts.wants[0] || opts.recentTexts[0] || '';
  const route = resolveCitySceneRoute(
    {
      phase: opts.phase,
      city: opts.city,
      transportMode: opts.transportMode,
      cityArchetype: opts.cityArchetype,
      seasonTag: opts.seasonTag,
      weatherCode: opts.weatherCode,
    },
    opts.legacyDefaultCity ? { legacyDefaultCity: opts.legacyDefaultCity } : undefined,
  );
  let homePlace: string;
  if (route.tier === 1) {
    const tr = TRAVELING_SCENES[route.mode] ?? TRAVELING_SCENES.default;
    homePlace = `待在${tr.place}听着一路风声`;
  } else if (route.tier === 2) {
    const dreamByCity: Record<'兰州' | '北京' | '杭州' | '成都' | '广州', string> = {
      兰州: '沿着滨河路走到铁桥边看黄河水光',
      北京: '沿着什刹海湖岸走过钟鼓楼下的老槐树',
      杭州: '沿着西湖岸边慢慢走过柳荫与断桥',
      成都: '沿着锦江绿道走到竹椅茶馆边晒太阳',
      广州: '沿着珠江岸边走过骑楼长廊与榕树荫',
    };
    homePlace = dreamByCity[route.builtinCity];
  } else if (route.tier === 3) {
    const scene = pickArchetypeScene(route);
    homePlace = `走过${scene.place}，${scene.hint}`;
  } else {
    homePlace = GENERIC_CITY_SCENE.dreamHomePlace;
  }
  const place = route.tier === 1
    ? homePlace
    : (opts.journeyCity ? `一路走到了${opts.journeyCity}` : homePlace);
  if (!anchor && !opts.journeyCity && route.tier !== 1) return null;

  if (opts.pledges[0]) {
    return `[梦] 昨晚做梦还在惦记「${opts.pledges[0]}」，梦里${place}，醒来天都亮了。`;
  }
  if (opts.wants[0]) {
    return `[梦] 昨晚梦见「${opts.wants[0]}」这事成了，还顺道${place}。`;
  }
  return `[梦] 昨晚乱七八糟梦到白天的事（${anchor.slice(0, 18)}），梦里${place}。`;
}

/** 根据城市收成加成计算实际产出份数（<1 按百分比向上增产，>=1 按整份加减，保底 1 份）。 */
export function applyYieldBonus(baseQty: number, bonus?: number): number {
  const base = Math.max(1, Math.round(Number(baseQty) || 1));
  if (typeof bonus !== 'number' || !Number.isFinite(bonus) || bonus === 0) return base;
  if (Math.abs(bonus) < 1) {
    if (bonus > 0) {
      return base + Math.max(1, Math.ceil(base * Math.min(3, bonus)));
    }
    return Math.max(1, Math.floor(base * (1 + Math.max(-0.8, bonus))));
  }
  return Math.max(1, base + Math.round(Math.max(-20, Math.min(20, bonus))));
}

/** 将城市心情加成（<1 按 *20 折算为点数，>=1 直接取整）规整为 [-15, 20] 区间内的整数。 */
export function normalizeMoodBonus(raw?: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw === 0) return 0;
  const val = Math.abs(raw) < 1
    ? (raw > 0 ? Math.max(1, Math.round(raw * 20)) : Math.min(-1, Math.round(raw * 20)))
    : Math.round(raw);
  return Math.max(-15, Math.min(20, val));
}

/* ------------------------------------------------------------------ */
/* 技能熟练度薪资加成 & 产出四档品质（普通 / 良品 / 精品 / 臻品）         */
/* ------------------------------------------------------------------ */

export type OutputQualityId = 'common' | 'good' | 'fine' | 'exquisite';

/** 沿用旧存档的 common / exquisite，也接受新版协议的 normal / masterwork。 */
export function marketQuality(raw: unknown): OutputQualityId {
  if (raw === 'normal' || raw === 'common') return 'common';
  if (raw === 'masterwork' || raw === 'exquisite') return 'exquisite';
  return raw === 'fine' ? 'fine' : 'good';
}

export function marketName(raw: unknown): string {
  return Array.from(String(raw ?? '').replace(/[^\p{L}\p{N}·_-]/gu, '')).slice(0, 12).join('') || '街坊';
}

export interface OutputQualityMeta {
  id: OutputQualityId;
  label: string;
  valueMult: number;
  badgeColor: 'muted' | 'green' | 'blue' | 'gold';
}

export const OUTPUT_QUALITY_ORDER: readonly OutputQualityId[] = ['common', 'good', 'fine', 'exquisite'];

export const OUTPUT_QUALITY_META: Record<OutputQualityId, OutputQualityMeta> = {
  common: { id: 'common', label: '普通', valueMult: 1.0, badgeColor: 'muted' },
  good: { id: 'good', label: '良品', valueMult: 1.2, badgeColor: 'green' },
  fine: { id: 'fine', label: '精品', valueMult: 1.45, badgeColor: 'blue' },
  exquisite: { id: 'exquisite', label: '臻品', valueMult: 1.8, badgeColor: 'gold' },
};

export interface WorkOutputItem {
  id: string;
  jobId: string;
  jobName: string;
  domain: SkillDomain;
  name: string;
  quality: OutputQualityId;
  qualityLabel: string;
  value: number;
  count: number;
  createdAt: string;
  lockedInCabinet?: boolean;
  nonResellable?: boolean;
  makerName?: string;
  orderId?: string;
  usedReceipt?: boolean;
  archived?: boolean;
  customRecipe?: boolean;
  shopDrinkSnapshot?: import('./fish-shop.ts').ShopRecipeSnapshot;
  consumeEffect?: {
    kind: 'drink' | 'snack';
    foodGain?: number;
    funGain?: number;
    energyBoost?: number;
    portable?: boolean;
    moodCozy?: number;
    moodFatigue?: number;
    moodGloom?: number;
  };
  source?: 'shop' | 'stall' | 'market' | 'craft';
  /** 单47：购买时固化的归属（url|petId），消费回执只认货品自身归属。 */
  owner?: string;
}

export function workOutputStackKey(w: Pick<WorkOutputItem,
  'jobId' | 'name' | 'quality' | 'nonResellable' | 'orderId' | 'makerName' | 'customRecipe' | 'shopDrinkSnapshot' | 'consumeEffect' | 'source' | 'archived' | 'owner'
>): string {
  const snap = w.shopDrinkSnapshot ? JSON.stringify(w.shopDrinkSnapshot) : '';
  const ce = w.consumeEffect ? JSON.stringify(w.consumeEffect) : '';
  return [
    w.jobId, w.name, w.quality,
    String(Boolean(w.nonResellable)),
    w.orderId ?? '', w.makerName ?? '',
    String(Boolean(w.customRecipe)), snap, ce,
    w.source ?? '', String(Boolean(w.archived)), w.owner ?? '',
  ].join('|');
}

export const JOB_OUTPUT_CATALOG: Record<string, { name: string; basePrice: number; stallCategory: TownStallCategory }> = {
  kitchen: { name: '切配风味备菜盒', basePrice: 28, stallCategory: 'food' },
  stall: { name: '早市现做点心', basePrice: 32, stallCategory: 'food' },
  cook: { name: '掌勺拿手热菜品鉴份', basePrice: 68, stallCategory: 'food' },
  bakery_assistant: { name: '现烤枣泥核桃酥礼盒', basePrice: 82, stallCategory: 'food' },
  street_photo: { name: '城市街景抓拍明信片', basePrice: 26, stallCategory: 'photo' },
  darkroom_print: { name: '手工银盐冲印相片组', basePrice: 54, stallCategory: 'photo' },
  arch_photo: { name: '古建风物画册样张', basePrice: 92, stallCategory: 'photo' },
  photo_column: { name: '城记纪实摄影专刊样片', basePrice: 145, stallCategory: 'photo' },
  renovation: { name: '木石精细修缮样件', basePrice: 44, stallCategory: 'craft' },
  electrician: { name: '家居电路改造验收件', basePrice: 72, stallCategory: 'craft' },
  linen_embroidery: { name: '手绣亚麻茶席垫', basePrice: 56, stallCategory: 'craft' },
  custom_tailor: { name: '手工改衣定制成衣件', basePrice: 95, stallCategory: 'craft' },
  menu_copy: { name: '手写体店铺菜单样张', basePrice: 24, stallCategory: 'writing' },
  local_notes: { name: '街巷风物随笔稿', basePrice: 50, stallCategory: 'writing' },
  magazine_feature: { name: '城市生活特约专栏稿', basePrice: 96, stallCategory: 'writing' },
  teacher: { name: '校本教案与练习册', basePrice: 84, stallCategory: 'writing' },
  delivery: { name: '同城顺路配送单', basePrice: 20, stallCategory: 'craft' },
  rider_delivery: { name: '准点跑单成绩单', basePrice: 36, stallCategory: 'craft' },
  courier_ebike: { name: '片区急件妥投记录', basePrice: 42, stallCategory: 'craft' },
  driver: { name: '全天安全接送台账', basePrice: 66, stallCategory: 'craft' },
  designated_driver: { name: '夜间平安代驾记录', basePrice: 62, stallCategory: 'craft' },
  charter_captain: { name: '城际定制路书手册', basePrice: 120, stallCategory: 'writing' },
  handbrew_barista: { name: '手冲风味单品特调', basePrice: 78, stallCategory: 'food' },
  pastry_chef: { name: '主厨私房酥点拼盘', basePrice: 118, stallCategory: 'food' },
  gift_wrapper: { name: '手扎四季鲜花礼束', basePrice: 28, stallCategory: 'craft' },
  garden_trimmer: { name: '盆景造型修剪成品', basePrice: 74, stallCategory: 'craft' },
  landscape_chief: { name: '庭院植物养护设计单', basePrice: 115, stallCategory: 'writing' },
  pottery_master: { name: '手工拉坯釉面茶盏', basePrice: 128, stallCategory: 'craft' },
  homestay_host: { name: '民宿暖心欢迎手卡', basePrice: 46, stallCategory: 'writing' },
  local_guide: { name: '老城风物深度讲义', basePrice: 82, stallCategory: 'writing' },
  aerial_landscape: { name: '山河航拍大片底片组', basePrice: 98, stallCategory: 'photo' },
  travel_editor: { name: '城际深度特稿样刊', basePrice: 125, stallCategory: 'writing' },
  archivist: { name: '分类典藏卷宗索引', basePrice: 68, stallCategory: 'writing' },
  greenhouse_helper: { name: '温室时令壮苗礼篮', basePrice: 48, stallCategory: 'produce' },
  rehab_therapist: { name: '居家理疗调理随访案', basePrice: 76, stallCategory: 'writing' },
  community_doctor: { name: '社区健康随访手册', basePrice: 110, stallCategory: 'writing' },
  orchard_picker: { name: '时令鲜果采摘篮', basePrice: 24, stallCategory: 'produce' },
  book_restorer: { name: '修旧如旧线装书样', basePrice: 52, stallCategory: 'writing' },
  apiary_helper: { name: '封盖巢蜜试吃罐', basePrice: 48, stallCategory: 'food' },
  tea_sommelier: { name: '节气拼配花果茶罐', basePrice: 84, stallCategory: 'food' },
  wool_artisan: { name: '手工纺线绒毛织片', basePrice: 86, stallCategory: 'craft' },
  agro_advisor: { name: '农牧生态轮作规划册', basePrice: 122, stallCategory: 'writing' },
  lz_teahouse_boy: { name: '黄河岸边盖碗茶单', basePrice: 22, stallCategory: 'writing' },
  lz_noodle_puller: { name: '手工拉面二细面坯盒', basePrice: 46, stallCategory: 'food' },
  lz_lily_sorter: { name: '精选特级鲜百合礼盒', basePrice: 48, stallCategory: 'produce' },
  lz_gourd_carver: { name: '针刻水墨花鸟小葫芦', basePrice: 90, stallCategory: 'craft' },
  lz_river_docent: { name: '黄河铁桥风物手绘讲稿', basePrice: 82, stallCategory: 'writing' },
  lz_noodle_master: { name: '秘制牛骨清汤辣子套组', basePrice: 126, stallCategory: 'food' },
  bj_alley_bookstore: { name: '旧书摊寻得毛边诗签', basePrice: 24, stallCategory: 'writing' },
  bj_pastry_packer: { name: '红绳纸包传统点心盒', basePrice: 25, stallCategory: 'food' },
  bj_hutong_walk: { name: '胡同门墩漫步手账页', basePrice: 50, stallCategory: 'writing' },
  bj_clay_artisan: { name: '手绘金线兔儿爷小像', basePrice: 56, stallCategory: 'craft' },
  bj_axis_photo: { name: '红墙银杏中轴线印样', basePrice: 94, stallCategory: 'photo' },
  bj_courtyard_docent: { name: '古建彩画与匾额札记', basePrice: 86, stallCategory: 'writing' },
  bj_book_conservator: { name: '宣纸托裱古籍修复样卷', basePrice: 134, stallCategory: 'writing' },
  light_plane_pilot: { name: '轻型机低空航拍志', basePrice: 112, stallCategory: 'photo' },
  sightseeing_pilot: { name: '云端观光航线纪念册', basePrice: 118, stallCategory: 'photo' },
  agri_crop_pilot: { name: '通航农林飞防测绘图', basePrice: 110, stallCategory: 'writing' },
  airline_pilot: { name: '民航万米云海摄影集', basePrice: 158, stallCategory: 'photo' },
  cargo_captain: { name: '跨洲货运航图纪念章', basePrice: 166, stallCategory: 'craft' },
  fighter_pilot: { name: '超音速飞行纪念徽章', basePrice: 188, stallCategory: 'craft' },
  hz_mocap_actor: { name: '动捕姿态校准记录卡', basePrice: 24, stallCategory: 'writing' },
  hz_crossborder_clerk: { name: '跨境选品热词手账页', basePrice: 24, stallCategory: 'writing' },
  hz_silk_umbrella: { name: '绸伞竹骨裱绘工坊样', basePrice: 56, stallCategory: 'craft' },
  hz_quadruped_tester: { name: '四足机器人外场路谱志', basePrice: 52, stallCategory: 'writing' },
  hz_autonomous_safety: { name: '无人配送车路测安全志', basePrice: 88, stallCategory: 'writing' },
  hz_crossborder_ops: { name: '海外选品运营复盘手册', basePrice: 90, stallCategory: 'writing' },
  hz_embodied_mech_master: { name: '具身关节精密装调纪念件', basePrice: 136, stallCategory: 'craft' },
  cd_teahouse_attendant: { name: '竹椅盖碗茶席记', basePrice: 22, stallCategory: 'writing' },
  cd_snack_prep: { name: '川味藤椒红油小罐', basePrice: 26, stallCategory: 'food' },
  cd_bamboo_apprentice: { name: '青篾细编迷你花插', basePrice: 54, stallCategory: 'craft' },
  cd_indie_sound_tech: { name: '小剧场民谣现场混音卡', basePrice: 56, stallCategory: 'music_media' },
  cd_panda_photo_guide: { name: '竹林慢生活银盐明信片组', basePrice: 92, stallCategory: 'photo' },
  cd_sichuan_chef: { name: '古法郫县风味秘制红油', basePrice: 90, stallCategory: 'food' },
  cd_game_art_director: { name: '巴蜀风物数字插画签名集', basePrice: 138, stallCategory: 'art_print' },
  gz_dimsum_runner: { name: '早茶一盅两件点心签', basePrice: 24, stallCategory: 'writing' },
  gz_flower_market_helper: { name: '岭南年桔与水仙扎束', basePrice: 24, stallCategory: 'craft' },
  gz_canton_porcelain: { name: '广彩折枝纹小瓷碟', basePrice: 56, stallCategory: 'craft' },
  gz_trade_merchandiser: { name: '外贸广货面料色卡册', basePrice: 54, stallCategory: 'writing' },
  gz_dimsum_master: { name: '手作虾饺皮与酥点品鉴盒', basePrice: 92, stallCategory: 'food' },
  gz_xiguan_docent: { name: '满洲窗与骑楼手绘导览志', basePrice: 88, stallCategory: 'writing' },
  gz_port_supply_lead: { name: '海上丝路商贸运筹图册', basePrice: 136, stallCategory: 'writing' },
};

/** 文化艺术系 2–4 档精良/传世产出 6 类文创（支持鱼市街摆摊或入荣誉展柜）。 */
export const ARTS_OUTPUT_TYPES: Record<string, { id: string; name: string; basePrice: number; stallCategory: TownStallCategory }> = {
  art_out_demo: { id: 'art_out_demo', name: '原创弹唱小样精选碟', basePrice: 108, stallCategory: 'music_media' },
  art_out_score: { id: 'art_out_score', name: '手写签名编曲总谱册', basePrice: 124, stallCategory: 'music_media' },
  art_out_comic: { id: 'art_out_comic', name: '原创短篇漫画同人本', basePrice: 112, stallCategory: 'art_print' },
  art_out_oil: { id: 'art_out_oil', name: '小幅框装布面油画', basePrice: 168, stallCategory: 'art_print' },
  art_out_fan: { id: 'art_out_fan', name: '工笔水墨手绘折扇', basePrice: 136, stallCategory: 'art_print' },
  art_out_print: { id: 'art_out_print', name: '限量签名艺术微喷版画', basePrice: 118, stallCategory: 'art_print' },
};

export interface JobOutputNameHit {
  jobId: string;
  jobName: string;
  domain: SkillDomain;
  name: string;
  stallCategory: TownStallCategory;
  basePrice: number;
}

/** 文化艺术 6 类产出名 → 代表职业 id（只用于解析效果归属，产出名本身在两条路径一致）。 */
const ARTS_OUTPUT_REP_JOB: Record<string, string> = {
  art_out_demo: 'arts_guitar_2',
  art_out_score: 'arts_piano_2',
  art_out_comic: 'arts_comic_2',
  art_out_oil: 'arts_oil_2',
  art_out_fan: 'arts_ink_2',
  art_out_print: 'arts_digital_2',
};

const JOB_OUTPUT_NAME_INDEX = new Map<string, JobOutputNameHit>();
for (const [jobId, o] of Object.entries(JOB_OUTPUT_CATALOG)) {
  const def = findJob(jobId);
  JOB_OUTPUT_NAME_INDEX.set(o.name.trim().toLowerCase(), {
    jobId,
    jobName: def?.name ?? jobId,
    domain: def?.domain ?? 'craft',
    name: o.name,
    stallCategory: o.stallCategory,
    basePrice: o.basePrice,
  });
}
for (const [key, o] of Object.entries(ARTS_OUTPUT_TYPES)) {
  const k = o.name.trim().toLowerCase();
  if (JOB_OUTPUT_NAME_INDEX.has(k)) continue;
  const repJobId = ARTS_OUTPUT_REP_JOB[key] ?? 'arts_guitar_2';
  const def = findJob(repJobId);
  JOB_OUTPUT_NAME_INDEX.set(k, {
    jobId: repJobId,
    jobName: '文化艺术创作',
    domain: def?.domain ?? 'arts',
    name: o.name,
    stallCategory: o.stallCategory,
    basePrice: o.basePrice,
  });
}

/** 按品名精确反查职业产出（JOB_OUTPUT_CATALOG + ARTS_OUTPUT_TYPES；两条目录内品名唯一且与工坊/菜谱无碰撞）。 */
export function findJobOutputByItemName(item: string): JobOutputNameHit | null {
  const k = String(item ?? '').trim().toLowerCase();
  return k ? (JOB_OUTPUT_NAME_INDEX.get(k) ?? null) : null;
}

export function jobOutputOf(jobId: string): { id?: string; name: string; basePrice: number; stallCategory?: TownStallCategory } | null {
  if (JOB_OUTPUT_CATALOG[jobId]) return JOB_OUTPUT_CATALOG[jobId];
  if (jobId.startsWith('arts_singer_') || jobId.startsWith('arts_guitar_')) return jobId.endsWith('_1') ? null : ARTS_OUTPUT_TYPES.art_out_demo;
  if (jobId.startsWith('arts_piano_') || jobId.startsWith('arts_percussion_')) return jobId.endsWith('_1') ? null : ARTS_OUTPUT_TYPES.art_out_score;
  if (jobId.startsWith('arts_comic_')) return jobId.endsWith('_1') ? null : ARTS_OUTPUT_TYPES.art_out_comic;
  if (jobId.startsWith('arts_oil_')) return jobId.endsWith('_1') ? null : ARTS_OUTPUT_TYPES.art_out_oil;
  if (jobId.startsWith('arts_ink_')) return jobId.endsWith('_1') ? null : ARTS_OUTPUT_TYPES.art_out_fan;
  if (jobId.startsWith('arts_digital_')) return jobId.endsWith('_1') ? null : ARTS_OUTPUT_TYPES.art_out_print;
  return null;
}

/** 熟练度对工钱与时薪的倍率：0 级 1.00x，50 级 1.25x，100 级 1.50x。 */
export function skillPayMultiplier(domainExp: number): number {
  const clamped = Math.min(100, Math.max(0, Number.isFinite(domainExp) ? domainExp : 0));
  return Math.round((1 + (clamped / 100) * 0.5) * 100) / 100;
}

/** 根据领域熟练度与培训/心情算四档品质出率（百分比之和严格为 100）。 */
export function qualityOdds(
  domainExp: number,
  opts: {
    trainedCount?: number;
    hasGoodMood?: boolean;
    hasBadMood?: boolean;
    moodPolarity?: 'good' | 'bad' | 'neutral';
    moodQualityDelta?: number;
    luckBonus?: number;
  } = {},
): Record<OutputQualityId, number> {
  const base = Math.min(100, Math.max(0, Number.isFinite(domainExp) ? domainExp : 0)) / 100;
  const trainBoost = Math.min(0.08, Math.max(0, Number(opts.trainedCount) || 0) * 0.02);
  const moodBoost = typeof opts.moodQualityDelta === 'number' && Number.isFinite(opts.moodQualityDelta)
    ? Math.max(-0.15, Math.min(0.2, opts.moodQualityDelta))
    : opts.moodPolarity
      ? (opts.moodPolarity === 'good' ? 0.05 : opts.moodPolarity === 'bad' ? -0.05 : 0)
      : ((opts.hasGoodMood ? 0.05 : 0) - (opts.hasBadMood ? 0.05 : 0));
  const townLuck = Number.isFinite(Number(opts.luckBonus))
    ? Math.max(-0.1, Math.min(0.35, Number(opts.luckBonus)))
    : 0;
  const e = Math.max(0, Math.min(1, base + trainBoost + moodBoost + townLuck));

  const exquisite = Math.round(1 + e * 24);
  const fine = Math.round(5 + e * 30);
  const good = Math.round(18 + e * 14 - Math.max(0, e - 0.6) * 10);
  const common = Math.max(4, 100 - exquisite - fine - good);
  const diff = 100 - (common + good + fine + exquisite);
  return {
    common: Math.max(1, common + diff),
    good,
    fine,
    exquisite,
  };
}

/** 抽取一件四档品质结果；roll 取 [0, 1)，越接近 1 越容易出高档品质。 */
export function rollWorkQuality(
  domainExp: number,
  opts: {
    trainedCount?: number;
    hasGoodMood?: boolean;
    hasBadMood?: boolean;
    moodPolarity?: 'good' | 'bad' | 'neutral';
    moodQualityDelta?: number;
    luckBonus?: number;
    roll?: number;
    forceCommon?: boolean;
  } = {},
): OutputQualityMeta {
  if (opts.forceCommon) return OUTPUT_QUALITY_META.common;
  const odds = qualityOdds(domainExp, opts);
  const r = typeof opts.roll === 'number' && Number.isFinite(opts.roll)
    ? Math.max(0, Math.min(0.999999, opts.roll))
    : Math.random();
  const pct = r * 100;
  if (pct < odds.common) return OUTPUT_QUALITY_META.common;
  if (pct < odds.common + odds.good) return OUTPUT_QUALITY_META.good;
  if (pct < odds.common + odds.good + odds.fine) return OUTPUT_QUALITY_META.fine;
  return OUTPUT_QUALITY_META.exquisite;
}
