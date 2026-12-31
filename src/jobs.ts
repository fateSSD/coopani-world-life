/**
 * 职业表。
 *
 * ## 为什么要有这张表
 *
 * 2026-11-15 Mr.Q：「每个职业获得工资应该不同才对，包括职业的执业资格，
 * 经验要求越多的工资越高。」
 *
 * 在那之前只有一格 `job.daily = 120`，硬编码，干什么是她随口说的一句话 ——
 * 「搬货」和「会计」拿一样的钱，那「职业」这个词就不成立。
 *
 * ## 分档的判据是「攒钱的速度」，不是「体面」
 *
 * 城中村一天要 60 块（三顿 45 + 房租 15），老小区押金 2400。所以四档的差别
 * 不是「能不能活」——零工也活得下去，差别是**多久能搬到更好的地方**：
 *
 * | 档 | 日薪 | 城中村净剩 | 攒 2400 要 |
 * |---|---|---|---|
 * | 零工 | 100–120 | 40–60 | 40–60 天 |
 * | 熟练 | 165–195 | 105–135 | 18–23 天 |
 * | 有证 | 260–310 | 200–250 | 10–12 天 |
 * | 专业 | 380–450 | 320–390 | 6–8 天 |
 *
 * ## 高薪有代价（Mr.Q 选的第 2 条，2026-11-15）
 *
 * 光涨工资而物价不动，「攒钱搬家」这条线两周就走完了，之后钱对她没有意义。
 * 所以档位越高，这一天占得越满：精力掉得更多、没力气玩、**而且一整天不在家**
 * （社交按档扣）。钱多了别的会少，这才是一个要做的取舍。
 *
 * 数字都用整数：浮点数落盘会产生 43.00000000000001 这种垃圾，面板上也难看。
 */

import type { JobDomain, SkillDomain } from './town-life.ts';
import type { KnowledgeDomain } from './knowledge.ts';
export type { JobDomain, SkillDomain };

/** 艺术三系（音乐/美术/影像）自有器材提效加成比例（免日租并额外享 +8% 收益）。 */
export const OWNED_ARTS_GEAR_BONUS_RATE = 0.08;

export function skillPayMultiplier(domainExp: number): number {
  const clamped = Math.min(100, Math.max(0, Number.isFinite(domainExp) ? domainExp : 0));
  return Math.round((1 + (clamped / 100) * 0.5) * 100) / 100;
}

export interface SharedStudioGearSpec {
  equipId: string;
  venueName: string;
  dailyFeeByTier: Record<'skilled' | 'certified' | 'professional', number>;
}

/**
 * 艺术三系（音乐/美术/影像）8 件专业器材的共享场地日租过渡配置：
 * 未买断器材时可零押金接活，完工从报酬抵扣日租；买断后免租并额外享 +8% 自有器材收益加成。
 */
export const SHARED_STUDIO_GEAR_RENTAL: Readonly<Record<string, SharedStudioGearSpec>> = {
  vocal_rig: { equipId: 'vocal_rig', venueName: '共享录音棚', dailyFeeByTier: { skilled: 20, certified: 38, professional: 60 } },
  piano_stage: { equipId: 'piano_stage', venueName: '共享练琴房', dailyFeeByTier: { skilled: 28, certified: 50, professional: 78 } },
  guitar_amp: { equipId: 'guitar_amp', venueName: '共享排练房', dailyFeeByTier: { skilled: 22, certified: 42, professional: 66 } },
  percussion_strings: { equipId: 'percussion_strings', venueName: '共享乐室', dailyFeeByTier: { skilled: 24, certified: 45, professional: 70 } },
  drawing_tablet: { equipId: 'drawing_tablet', venueName: '共享数位画室', dailyFeeByTier: { skilled: 24, certified: 44, professional: 68 } },
  easel_oil: { equipId: 'easel_oil', venueName: '共享油画室', dailyFeeByTier: { skilled: 22, certified: 42, professional: 64 } },
  calligraphy_desk: { equipId: 'calligraphy_desk', venueName: '共享书画室', dailyFeeByTier: { skilled: 20, certified: 40, professional: 62 } },
  camera: { equipId: 'camera', venueName: '共享影棚', dailyFeeByTier: { skilled: 20, certified: 38, professional: 60 } },
};

/** 仅四轮驾照驾驶岗吃私家车加成；货运机长与电动车配送一律不沾。 */
export const CAR_BOOST_JOB_IDS = new Set(['driver', 'designated_driver', 'charter_captain']);
/** 两档私家车按从低到高排列，换购只允许升级。 */
export const CAR_EQUIP_IDS = ['car_compact', 'car_sedan'] as const;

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

export function hasSharedStudioGear(equipId?: string | null): boolean {
  return Boolean(equipId && Object.prototype.hasOwnProperty.call(SHARED_STUDIO_GEAR_RENTAL, equipId));
}

export function sharedStudioRentalOf(
  equipId?: string | null,
  tier?: 'odd' | 'skilled' | 'certified' | 'professional',
): { equipId: string; venueName: string; fee: number } | null {
  if (!equipId || !tier || tier === 'odd') return null;
  const spec = SHARED_STUDIO_GEAR_RENTAL[equipId];
  if (!spec) return null;
  const fee = spec.dailyFeeByTier[tier];
  if (!(fee > 0)) return null;
  return { equipId: spec.equipId, venueName: spec.venueName, fee };
}

/** 一档比一档贵，也一档比一档累。 */
export type JobTier = 'odd' | 'skilled' | 'certified' | 'professional';

export const TIER_LABEL: Record<JobTier, string> = {
  odd: '零工',
  skilled: '熟练工',
  certified: '有证',
  professional: '专业',
};

export type JobPlace = 'home' | 'anywhere' | 'destination';

export interface JobDef {
  id: string;
  /** 她在话里怎么说这件事。也是 `life_work` 认的第二个名字。 */
  name: string;
  tier: JobTier;
  /** 所属八大领域之一（烹饪/影像/文字/手作/体力/交际/办事/驾驶）。 */
  domain: SkillDomain;
  /** 顶一天给多少。 */
  pay: number;
  /** 要哪张证。没有就是不要证。 */
  cert?: string;
  /** 要什么设备或轻载具（如 ebike / folding_bike / camera / computer）。 */
  equip?: string;
  /** 要出过多少天工才有资格。0 = 不要求。 */
  days?: number;
  /** 在哪儿能干：只在兰州家这边、随身带着走、还是外地也能接的短活。 */
  place: JobPlace;
  /** 材料/出车前垫付成本（元）。干完再结，不够垫付接不了。 */
  materialCost?: number;
  /** 是否走 G 类「连续接单时段制」shift。 */
  shift?: boolean;
  /** 是否按五档完成度浮动定价（做满保底，优质有溢价）。 */
  hasVariance?: boolean;
  /** 干完这一班需要多少分钟。 */
  minutes: number;
  /** 这一班干完的总代价（在工作期间按分钟分摊扣减；社交与娱乐暂停日常衰减）。 */
  load: { energy: number; clean: number; fun: number; social: number; food: number; know: number };
  /** 城市限定列表（例如 ['兰州'] 或 ['北京']）。 */
  cities?: readonly string[];
  /** 覆盖档位默认 load 中的单项身心消耗。 */
  loadOverride?: Partial<JobDef['load']>;
  /** 体力活完工后体能微增（如 0.2）。 */
  fitnessGain?: number;
  /** 同日连做同类型工种疲劳提示标签。 */
  streakTag?: 'labor' | 'social' | 'focus';
  /** 创意工坊包归属标记与学识门槛 / 自定义周期奖。 */
  modId?: string;
  nsId?: string;
  knowledgeReq?: Partial<Record<KnowledgeDomain, number>>;
  customCycleBonus?: JobCycleBonusSpec;
}

/*
 * 一天的代价，四档各一版。
 *
 * 零工沿用老数字（−34 / −16 / −10 / 0）—— 那是 2026-11-15 之前的表现，不改它，
 * 老存档里的体感就不会突然变。
 */
/**
 * 一天的代价，按档分。
 *
 * `know`（涨多少见识）**跟着档位走** —— 越高级的活，一天里接触到的判断越多：
 * 搬货搬一年还是搬货；带病人、算账、教课，干一天长一天的见识。
 * 数值压得比读书低（读书一次 6）：**专心学永远比边干边学快**，
 * 否则「读书」这条路就成了多余的。
 */
const DEFAULT_MINUTES: Record<JobTier, number> = {
  odd: 240,          // 4 小时
  skilled: 300,      // 5 小时
  certified: 360,    // 6 小时
  professional: 420, // 7 小时
};

const LOAD: Record<JobTier, JobDef['load']> = {
  odd: { energy: 34, clean: 17, fun: 5, social: 0, food: 19, know: 0 },
  skilled: { energy: 38, clean: 20, fun: 6, social: 0, food: 22, know: 0.5 },
  certified: { energy: 42, clean: 22, fun: 6, social: 0, food: 25, know: 1 },
  professional: { energy: 46, clean: 24, fun: 6, social: 0, food: 28, know: 1.5 },
};

const def = (
  id: string,
  name: string,
  tier: JobTier,
  pay: number,
  domain: SkillDomain,
  extra: Partial<Pick<JobDef, 'cert' | 'equip' | 'days' | 'place' | 'materialCost' | 'minutes' | 'shift' | 'hasVariance' | 'cities' | 'loadOverride' | 'fitnessGain' | 'streakTag'>> = {},
): JobDef => ({
  id,
  name,
  tier,
  domain,
  pay,
  place: 'home',
  minutes: DEFAULT_MINUTES[tier],
  load: extra.loadOverride ? { ...LOAD[tier], ...extra.loadOverride } : LOAD[tier],
  ...extra,
});

/**
 * 69 项职业（含轻载具跑单、医疗康复、通用农牧工坊与兰州/北京城市限定），四档 + 三档地点 + 城市限定过滤。
 *
 * 城规有一条是「鱼不吃鱼」：没有渔业、没有鱼市、没有屠宰。
 * 加任何职业之前先拿这一条判一次。
 */
export const JOBS: readonly JobDef[] = [
  // 零工：谁都能干，说走就走（3~4 小时，100–120 元）
  def('porter', '搬货', 'odd', 112, 'labor', { place: 'anywhere', minutes: 240, streakTag: 'labor' }),
  def('shopkeeper', '看店', 'odd', 105, 'social', { place: 'home', minutes: 240, streakTag: 'social' }),
  def('waiter', '端盘子', 'odd', 110, 'social', { place: 'destination', minutes: 240, streakTag: 'social' }),
  def('delivery', '送外卖', 'odd', 120, 'driving', { place: 'home', materialCost: 8, minutes: 210, streakTag: 'labor' }),
  def('flyer', '发传单', 'odd', 100, 'labor', { place: 'home', minutes: 180, streakTag: 'labor' }),
  def('street_photo', '街拍明信片', 'odd', 115, 'photo', { place: 'anywhere', materialCost: 8, minutes: 210, hasVariance: true, streakTag: 'focus' }),
  def('menu_copy', '小店菜单手抄', 'odd', 108, 'writing', { place: 'home', materialCost: 4, minutes: 210, streakTag: 'focus' }),
  def('book_sorter', '图书馆理书员', 'odd', 106, 'admin', { place: 'anywhere', minutes: 210, streakTag: 'focus' }),
  def('tea_barista_helper', '茶饮店打下手', 'odd', 112, 'cooking', { place: 'destination', minutes: 210, streakTag: 'social' }),
  def('gift_wrapper', '花店扎束包装', 'odd', 104, 'craft', { place: 'destination', minutes: 210, hasVariance: true, streakTag: 'focus' }),
  def('pharmacy_clerk', '药房配货抓药', 'odd', 108, 'admin', { place: 'home', minutes: 210, streakTag: 'focus' }),
  def('orchard_picker', '果园采摘帮工', 'odd', 114, 'labor', { place: 'home', minutes: 210, fitnessGain: 0.2, streakTag: 'labor', loadOverride: { clean: 22 } }),
  def('lz_teahouse_boy', '黄河边茶摊帮手', 'odd', 112, 'social', { place: 'home', cities: ['兰州'], minutes: 210, streakTag: 'social' }),
  def('bj_alley_bookstore', '胡同旧书摊理书员', 'odd', 114, 'admin', { place: 'destination', cities: ['北京'], minutes: 210, streakTag: 'focus', loadOverride: { clean: 12, know: 0.5 } }),
  def('bj_pastry_packer', '老味点心铺装盒工', 'odd', 110, 'craft', { place: 'destination', cities: ['北京'], minutes: 210, streakTag: 'focus', loadOverride: { clean: 13 } }),

  // 熟练工：干满一个月或凭轻载具/基础证上路（4~5 小时，165–195 元）
  def('kitchen', '后厨帮工', 'skilled', 175, 'cooking', { days: 30, place: 'destination', minutes: 300, hasVariance: true, streakTag: 'labor' }),
  def('renovation', '装修队小工', 'skilled', 192, 'craft', { days: 30, place: 'home', minutes: 300, hasVariance: true, streakTag: 'labor' }),
  def('errand', '跑腿代办', 'skilled', 165, 'admin', { days: 30, place: 'home', materialCost: 10, minutes: 270, hasVariance: true, streakTag: 'labor' }),
  def('stall', '早市摆摊', 'skilled', 185, 'cooking', { days: 30, place: 'home', materialCost: 25, minutes: 270, hasVariance: true, streakTag: 'social' }),
  def('rider_delivery', '跑平台送外卖', 'skilled', 172, 'driving', { cert: '健康证', equip: 'ebike', place: 'home', materialCost: 8, minutes: 240, shift: true, hasVariance: true, streakTag: 'labor' }),
  def('courier_ebike', '片区送快递', 'skilled', 195, 'driving', { equip: 'ebike', place: 'home', materialCost: 10, minutes: 240, shift: true, hasVariance: true, streakTag: 'labor' }),
  def('darkroom_print', '暗房胶片冲印', 'skilled', 190, 'photo', { equip: 'camera', place: 'home', materialCost: 12, minutes: 300, hasVariance: true, streakTag: 'focus' }),
  def('local_notes', '风物随笔撰稿', 'skilled', 186, 'writing', { equip: 'computer', place: 'anywhere', materialCost: 8, minutes: 270, hasVariance: true, streakTag: 'focus' }),
  def('linen_embroidery', '亚麻刺绣手作', 'skilled', 188, 'craft', { equip: 'sewing', place: 'home', materialCost: 10, minutes: 300, hasVariance: true, streakTag: 'focus' }),
  def('greenhouse_helper', '温室育苗工', 'skilled', 178, 'labor', { days: 30, place: 'home', materialCost: 6, minutes: 270, hasVariance: true, streakTag: 'labor' }),
  def('parcel_station', '驿站分拣登记', 'skilled', 168, 'admin', { days: 30, place: 'home', materialCost: 6, minutes: 270, streakTag: 'focus' }),
  def('homestay_host', '民宿前台管家', 'skilled', 182, 'social', { days: 30, place: 'destination', minutes: 300, hasVariance: true, streakTag: 'social' }),
  def('clinic_assistant', '社区诊所分诊助理', 'skilled', 180, 'social', { cert: '健康证', place: 'home', minutes: 270, streakTag: 'social' }),
  def('book_restorer', '旧书铺修书工', 'skilled', 188, 'craft', { days: 30, place: 'home', materialCost: 14, minutes: 270, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 34, clean: 12, social: 4, know: 1 } }),
  def('apiary_helper', '塘畔蜂场帮手', 'skilled', 184, 'labor', { days: 30, place: 'home', materialCost: 10, minutes: 270, hasVariance: true, fitnessGain: 0.2, streakTag: 'labor' }),
  def('lz_noodle_puller', '牛肉面馆拉面学徒', 'skilled', 188, 'cooking', { days: 30, place: 'home', cities: ['兰州'], materialCost: 6, minutes: 270, hasVariance: true, fitnessGain: 0.2, streakTag: 'labor' }),
  def('lz_lily_sorter', '兰州百合干分拣员', 'skilled', 178, 'labor', { days: 30, place: 'home', cities: ['兰州'], minutes: 270, streakTag: 'focus', loadOverride: { clean: 14 } }),
  def('bj_hutong_walk', '胡同Citywalk领队', 'skilled', 190, 'social', { days: 30, place: 'destination', cities: ['北京'], materialCost: 10, minutes: 270, hasVariance: true, streakTag: 'social', loadOverride: { know: 1 } }),
  def('bj_clay_artisan', '泥塑兔儿爷彩绘工', 'skilled', 192, 'craft', { days: 30, place: 'destination', cities: ['北京'], materialCost: 14, minutes: 300, hasVariance: true, streakTag: 'focus', loadOverride: { clean: 16, social: 4 } }),

  // 有证：一天的钱够吃住几天，但证与装备要一笔投入（4~6 小时，260–310 元）
  def('caregiver', '护工', 'certified', 260, 'social', { cert: '护工证', place: 'home', materialCost: 8, minutes: 360, streakTag: 'social' }),
  def('driver', '网约车司机', 'certified', 295, 'driving', { cert: '驾照', place: 'home', materialCost: 45, minutes: 360, shift: true, hasVariance: true, streakTag: 'focus' }),
  def('designated_driver', '夜间代驾', 'certified', 280, 'driving', { cert: '驾照', equip: 'folding_bike', place: 'home', materialCost: 12, minutes: 240, shift: true, hasVariance: true, streakTag: 'focus' }),
  def('cook', '厨师', 'certified', 310, 'cooking', { cert: '厨师证', place: 'anywhere', minutes: 360, hasVariance: true, streakTag: 'labor' }),
  def('chef_helper', '厨房帮工', 'certified', 265, 'cooking', { cert: '厨师证', place: 'home', materialCost: 6, minutes: 300, streakTag: 'labor' }),
  def('lz_lamb_skewer', '烤羊肉串师傅', 'certified', 295, 'cooking', { cert: '厨师证', place: 'anywhere', cities: ['兰州'], materialCost: 18, minutes: 330, hasVariance: true, streakTag: 'labor' }),
  def('social_service_clerk', '社区便民服务专员', 'certified', 265, 'social', { cert: '社工证', place: 'home', materialCost: 6, minutes: 330, streakTag: 'social' }),
  def('afterschool_tutor', '课后晚托辅导老师', 'certified', 285, 'writing', { cert: '教师资格证', place: 'home', materialCost: 8, minutes: 330, hasVariance: true, streakTag: 'focus' }),
  def('clinic_infusion_nurse', '诊所配药输液护士', 'certified', 295, 'social', { cert: '护士执业证', place: 'home', materialCost: 10, minutes: 360, hasVariance: true, streakTag: 'social' }),
  def('smb_bookkeeper', '小微商户代理记账', 'certified', 290, 'admin', { cert: '会计证', place: 'anywhere', materialCost: 8, minutes: 330, hasVariance: true, streakTag: 'focus' }),
  def('clinic_duty_doctor', '社区卫生站值班医师', 'certified', 320, 'social', { cert: '执业医师证', place: 'home', materialCost: 12, minutes: 360, hasVariance: true, streakTag: 'social' }),
  def('electrician', '电工', 'certified', 278, 'craft', { cert: '电工证', place: 'home', materialCost: 15, minutes: 360, hasVariance: true, streakTag: 'focus' }),
  def('arch_photo', '古建采风跟拍', 'certified', 300, 'photo', { cert: '摄影证', equip: 'camera', place: 'anywhere', materialCost: 18, minutes: 360, hasVariance: true, streakTag: 'focus' }),
  def('magazine_feature', '城市特约撰稿', 'certified', 286, 'writing', { equip: 'computer', days: 30, place: 'anywhere', materialCost: 14, minutes: 360, hasVariance: true, streakTag: 'focus' }),
  def('custom_tailor', '成衣裁缝定制', 'certified', 302, 'craft', { equip: 'sewing', days: 30, place: 'home', materialCost: 18, minutes: 360, hasVariance: true, streakTag: 'focus' }),
  def('bakery_assistant', '暖炉烘焙点心师', 'certified', 282, 'cooking', { cert: '健康证', equip: 'oven', place: 'home', materialCost: 16, minutes: 330, hasVariance: true, streakTag: 'focus' }),
  def('garden_trimmer', '社区园艺修剪师', 'certified', 288, 'labor', { cert: '园艺花艺证', equip: 'garden_kit', place: 'home', materialCost: 16, minutes: 330, hasVariance: true, streakTag: 'labor' }),
  def('archivist', '档案整理专员', 'certified', 276, 'admin', { equip: 'computer', days: 30, place: 'anywhere', minutes: 330, hasVariance: true, streakTag: 'focus' }),
  def('handbrew_barista', '手冲咖啡茶艺师', 'certified', 292, 'cooking', { cert: '茶艺咖啡证', equip: 'coffee_kit', place: 'anywhere', materialCost: 14, minutes: 330, hasVariance: true, streakTag: 'social' }),
  def('local_guide', '城市文化讲解导游', 'certified', 298, 'social', { cert: '导游证', place: 'anywhere', materialCost: 15, minutes: 360, hasVariance: true, streakTag: 'social' }),
  def('aerial_landscape', '景区风光跟拍师', 'certified', 305, 'photo', { cert: '摄影证', equip: 'camera', place: 'destination', materialCost: 20, minutes: 360, hasVariance: true, streakTag: 'focus' }),
  def('rehab_therapist', '社区理疗康复师', 'certified', 295, 'social', { cert: '护工证', days: 10, place: 'home', materialCost: 18, minutes: 360, hasVariance: true, streakTag: 'social' }),
  def('tea_sommelier', '花果茶调香师', 'certified', 296, 'cooking', { cert: '茶艺咖啡证', equip: 'coffee_kit', place: 'anywhere', materialCost: 22, minutes: 330, hasVariance: true, streakTag: 'focus', loadOverride: { clean: 16 } }),
  def('wool_artisan', '绒线织造手作人', 'certified', 294, 'craft', { equip: 'sewing', days: 30, place: 'home', materialCost: 24, minutes: 330, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 38, clean: 14, social: 4 } }),
  def('lz_gourd_carver', '河岸刻葫芦手作人', 'certified', 296, 'craft', { days: 30, place: 'home', cities: ['兰州'], materialCost: 20, minutes: 330, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 38, clean: 14, social: 4, know: 1.5 } }),
  def('lz_river_docent', '黄河风情带讲解员', 'certified', 302, 'social', { cert: '导游证', place: 'destination', cities: ['兰州'], materialCost: 12, minutes: 360, hasVariance: true, streakTag: 'social', loadOverride: { know: 1.5 } }),
  def('bj_axis_photo', '中轴线古建约拍摄影师', 'certified', 308, 'photo', { cert: '摄影证', equip: 'camera', place: 'destination', cities: ['北京'], materialCost: 22, minutes: 360, hasVariance: true, streakTag: 'focus' }),
  def('bj_courtyard_docent', '博物馆与古建特约讲解', 'certified', 305, 'social', { cert: '导游证', place: 'destination', cities: ['北京'], materialCost: 15, minutes: 360, hasVariance: true, streakTag: 'social', loadOverride: { clean: 16, know: 1.5 } }),
  def('light_plane_pilot', '小飞机驾驶员', 'certified', 345, 'driving', { cert: '私用飞行执照', place: 'home', materialCost: 35, minutes: 360, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 40, clean: 16, fun: 12, social: 6, food: 18, know: 1.5 } }),
  def('sightseeing_pilot', '低空观光飞行员', 'certified', 360, 'driving', { cert: '私用飞行执照', place: 'destination', materialCost: 38, minutes: 360, hasVariance: true, streakTag: 'social', loadOverride: { energy: 40, clean: 16, fun: 10, social: 4, food: 18, know: 1.5 } }),
  def('agri_crop_pilot', '通航农林植保飞行员', 'certified', 355, 'driving', { cert: '私用飞行执照', days: 15, place: 'home', materialCost: 30, minutes: 360, hasVariance: true, fitnessGain: 0.2, streakTag: 'focus', loadOverride: { energy: 42, clean: 20, fun: 14, social: 8, food: 18, know: 1.5 } }),

  // 专业：证 + 经验，两个都要（7~8 小时，380–450 元）
  def('nurse', '社区护士', 'professional', 430, 'social', { cert: '护士执业证', days: 30, place: 'home', materialCost: 15, minutes: 480, hasVariance: true, streakTag: 'social' }),
  def('teacher', '小学代课老师', 'professional', 410, 'writing', { cert: '教师资格证', days: 30, place: 'home', materialCost: 14, minutes: 420, hasVariance: true, streakTag: 'focus' }),
  def('accountant', '会计', 'professional', 445, 'admin', { cert: '会计证', days: 30, place: 'anywhere', materialCost: 12, minutes: 420, hasVariance: true, streakTag: 'focus' }),
  def('socialworker', '社区社工', 'professional', 380, 'social', { cert: '社工证', days: 30, place: 'home', materialCost: 12, minutes: 420, hasVariance: true, streakTag: 'social' }),
  def('photo_column', '纪实摄影专栏', 'professional', 420, 'photo', { cert: '摄影证', equip: 'camera', days: 30, place: 'anywhere', materialCost: 24, minutes: 420, hasVariance: true, streakTag: 'focus' }),
  def('landscape_chief', '生态林园养护主管', 'professional', 396, 'labor', { cert: '园艺花艺证', days: 30, place: 'home', materialCost: 24, minutes: 420, hasVariance: true, streakTag: 'labor' }),
  def('pastry_chef', '私房研发点心主厨', 'professional', 440, 'cooking', { cert: '厨师证', equip: 'oven', days: 30, place: 'home', materialCost: 22, minutes: 420, hasVariance: true, streakTag: 'focus' }),
  def('pottery_master', '陶艺木作主理人', 'professional', 415, 'craft', { days: 30, place: 'home', materialCost: 20, minutes: 420, hasVariance: true, streakTag: 'focus' }),
  def('charter_captain', '城际定制包车司导', 'professional', 425, 'driving', { cert: '驾照', days: 30, place: 'anywhere', materialCost: 40, minutes: 420, shift: true, hasVariance: true, streakTag: 'focus' }),
  def('travel_editor', '旅行杂志专栏主编', 'professional', 405, 'writing', { equip: 'computer', days: 30, place: 'anywhere', materialCost: 18, minutes: 420, hasVariance: true, streakTag: 'focus' }),
  def('community_doctor', '社区全科医生', 'professional', 450, 'social', { cert: '执业医师证', days: 30, place: 'home', materialCost: 20, minutes: 450, hasVariance: true, streakTag: 'social' }),
  def('agro_advisor', '农牧生态技术顾问', 'professional', 425, 'labor', { cert: '园艺花艺证', days: 30, place: 'home', materialCost: 28, minutes: 420, hasVariance: true, streakTag: 'focus', loadOverride: { know: 2 } }),
  def('lz_noodle_master', '老巷面馆掌勺师傅', 'professional', 435, 'cooking', { cert: '厨师证', days: 30, place: 'home', cities: ['兰州'], materialCost: 18, minutes: 420, hasVariance: true, streakTag: 'labor' }),
  def('bj_book_conservator', '古籍文献修复师', 'professional', 442, 'writing', { equip: 'computer', days: 30, place: 'destination', cities: ['北京'], materialCost: 26, minutes: 420, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 41, clean: 15, social: 6, know: 2 } }),
  def('airline_pilot', '民航飞行员', 'professional', 485, 'driving', { cert: '商用飞行执照', days: 30, place: 'anywhere', materialCost: 30, minutes: 450, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 45, clean: 16, fun: 18, social: 12, food: 20, know: 2 } }),
  def('cargo_captain', '国际货运航线机长', 'professional', 510, 'driving', { cert: '商用飞行执照', days: 35, place: 'anywhere', materialCost: 35, minutes: 480, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 47, clean: 18, fun: 20, social: 14, food: 22, know: 2 } }),
  def('fighter_pilot', '战斗机驾驶员', 'professional', 540, 'driving', { cert: '商用飞行执照', days: 45, place: 'home', materialCost: 25, minutes: 450, hasVariance: true, fitnessGain: 0.4, streakTag: 'focus', loadOverride: { energy: 50, clean: 22, fun: 16, social: 14, food: 24, know: 2.5 } }),

  // 独立文化艺术职业系（domain: 'arts'，8 方向 × 4 档 = 32 职，在途统一禁接，T1 起步 100–108 元，T2–T4 150–410 元）
  // 1. 歌手
  def('arts_singer_1', '街头弹唱试唱', 'odd', 104, 'arts', { place: 'home', materialCost: 4, minutes: 180, hasVariance: true, streakTag: 'social', loadOverride: { energy: 26, clean: 8, fun: 3, social: 0, food: 16, know: 0.3 } }),
  def('arts_singer_2', '音乐酒馆驻唱歌手', 'skilled', 160, 'arts', { equip: 'vocal_rig', place: 'home', materialCost: 14, minutes: 270, hasVariance: true, streakTag: 'social', loadOverride: { energy: 30, clean: 10, fun: 4, social: 0, food: 18, know: 0.6 } }),
  def('arts_singer_3', '录音棚商业配唱歌手', 'certified', 260, 'arts', { cert: '音乐执业证', equip: 'vocal_rig', place: 'home', materialCost: 32, minutes: 330, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 34, clean: 12, fun: 4, social: 0, food: 22, know: 1 } }),
  def('arts_singer_4', '剧院专场主唱驻演', 'professional', 390, 'arts', { cert: '音乐执业证', equip: 'vocal_rig', days: 25, place: 'home', materialCost: 58, minutes: 390, hasVariance: true, streakTag: 'social', loadOverride: { energy: 38, clean: 15, fun: 5, social: 0, food: 24, know: 1.5 } }),
  // 2. 钢琴/键盘
  def('arts_piano_1', '琴行试音陪练员', 'odd', 108, 'arts', { place: 'home', materialCost: 5, minutes: 180, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 25, clean: 8, fun: 3, social: 0, food: 16, know: 0.3 } }),
  def('arts_piano_2', '茶歇大厅钢琴伴奏', 'skilled', 170, 'arts', { equip: 'piano_stage', place: 'home', materialCost: 16, minutes: 270, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 29, clean: 10, fun: 4, social: 0, food: 18, know: 0.6 } }),
  def('arts_piano_3', '音乐课键盘编曲指导', 'certified', 275, 'arts', { cert: '音乐执业证', equip: 'piano_stage', place: 'home', materialCost: 35, minutes: 330, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 33, clean: 12, fun: 4, social: 0, food: 22, know: 1.2 } }),
  def('arts_piano_4', '室内乐首席钢琴演奏', 'professional', 400, 'arts', { cert: '音乐执业证', equip: 'piano_stage', days: 25, place: 'home', materialCost: 64, minutes: 400, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 38, clean: 15, fun: 5, social: 0, food: 24, know: 1.6 } }),
  // 3. 吉他/贝斯
  def('arts_guitar_1', '民谣弹唱街头伴奏', 'odd', 102, 'arts', { place: 'home', materialCost: 4, minutes: 180, hasVariance: true, streakTag: 'social', loadOverride: { energy: 26, clean: 8, fun: 3, social: 0, food: 16, know: 0.3 } }),
  def('arts_guitar_2', '原声吉他录音伴奏', 'skilled', 155, 'arts', { equip: 'guitar_amp', place: 'home', materialCost: 12, minutes: 270, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 30, clean: 10, fun: 4, social: 0, food: 18, know: 0.6 } }),
  def('arts_guitar_3', '乐队贝斯吉他编配手', 'certified', 255, 'arts', { cert: '音乐执业证', equip: 'guitar_amp', place: 'home', materialCost: 30, minutes: 330, hasVariance: true, streakTag: 'social', loadOverride: { energy: 34, clean: 13, fun: 4, social: 0, food: 22, know: 1 } }),
  def('arts_guitar_4', '巡演级别指弹制作人', 'professional', 385, 'arts', { cert: '音乐执业证', equip: 'guitar_amp', days: 25, place: 'home', materialCost: 56, minutes: 390, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 38, clean: 15, fun: 5, social: 0, food: 24, know: 1.5 } }),
  // 4. 鼓/小提琴
  def('arts_percussion_1', '打击乐律动助教', 'odd', 106, 'arts', { place: 'home', materialCost: 5, minutes: 180, hasVariance: true, streakTag: 'labor', loadOverride: { energy: 28, clean: 9, fun: 3, social: 0, food: 17, know: 0.3 } }),
  def('arts_percussion_2', '小型沙龙弦乐手', 'skilled', 165, 'arts', { equip: 'percussion_strings', place: 'home', materialCost: 15, minutes: 270, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 31, clean: 11, fun: 4, social: 0, food: 19, know: 0.6 } }),
  def('arts_percussion_3', '剧场乐池节奏弦乐手', 'certified', 270, 'arts', { cert: '音乐执业证', equip: 'percussion_strings', place: 'home', materialCost: 34, minutes: 330, hasVariance: true, streakTag: 'labor', loadOverride: { energy: 35, clean: 13, fun: 4, social: 0, food: 22, know: 1 } }),
  def('arts_percussion_4', '交响与弦乐首席乐师', 'professional', 395, 'arts', { cert: '音乐执业证', equip: 'percussion_strings', days: 25, place: 'home', materialCost: 60, minutes: 400, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 39, clean: 16, fun: 5, social: 0, food: 24, know: 1.5 } }),
  // 5. 漫画家
  def('arts_comic_1', '四格日常漫画描线手', 'odd', 100, 'arts', { place: 'home', materialCost: 4, minutes: 180, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 25, clean: 8, fun: 3, social: 0, food: 16, know: 0.3 } }),
  def('arts_comic_2', '条漫分镜与上色助手', 'skilled', 150, 'arts', { equip: 'drawing_tablet', place: 'home', materialCost: 10, minutes: 270, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 29, clean: 10, fun: 4, social: 0, food: 18, know: 0.6 } }),
  def('arts_comic_3', '连载漫画主笔画师', 'certified', 260, 'arts', { cert: '美术执业证', equip: 'drawing_tablet', place: 'home', materialCost: 26, minutes: 340, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 34, clean: 12, fun: 4, social: 0, food: 21, know: 1.1 } }),
  def('arts_comic_4', '单行本签约漫画家', 'professional', 390, 'arts', { cert: '美术执业证', equip: 'drawing_tablet', days: 25, place: 'home', materialCost: 48, minutes: 400, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 38, clean: 14, fun: 5, social: 0, food: 24, know: 1.5 } }),
  // 6. 油画家
  def('arts_oil_1', '画室油画布绷框学徒', 'odd', 108, 'arts', { place: 'home', materialCost: 8, minutes: 180, hasVariance: true, streakTag: 'labor', loadOverride: { energy: 27, clean: 10, fun: 3, social: 0, food: 17, know: 0.3 } }),
  def('arts_oil_2', '风景静物定制小幅油画', 'skilled', 175, 'arts', { equip: 'easel_oil', place: 'home', materialCost: 24, minutes: 280, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 31, clean: 12, fun: 4, social: 0, food: 19, know: 0.7 } }),
  def('arts_oil_3', '画廊陈列布面油画创作', 'certified', 285, 'arts', { cert: '美术执业证', equip: 'easel_oil', place: 'home', materialCost: 46, minutes: 350, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 35, clean: 14, fun: 4, social: 0, food: 22, know: 1.2 } }),
  def('arts_oil_4', '个展驻留油画艺术家', 'professional', 410, 'arts', { cert: '美术执业证', equip: 'easel_oil', days: 25, place: 'home', materialCost: 70, minutes: 410, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 40, clean: 16, fun: 5, social: 0, food: 25, know: 1.6 } }),
  // 7. 中式画师
  def('arts_ink_1', '书画店裁宣托裱帮手', 'odd', 104, 'arts', { place: 'home', materialCost: 6, minutes: 180, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 25, clean: 9, fun: 3, social: 0, food: 16, know: 0.3 } }),
  def('arts_ink_2', '折扇团扇水墨彩绘师', 'skilled', 168, 'arts', { equip: 'calligraphy_desk', place: 'home', materialCost: 18, minutes: 270, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 29, clean: 11, fun: 4, social: 0, food: 18, know: 0.7 } }),
  def('arts_ink_3', '工笔花鸟卷轴定制师', 'certified', 275, 'arts', { cert: '美术执业证', equip: 'calligraphy_desk', place: 'home', materialCost: 38, minutes: 340, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 33, clean: 13, fun: 4, social: 0, food: 21, know: 1.2 } }),
  def('arts_ink_4', '院体非遗书画驻馆师', 'professional', 400, 'arts', { cert: '美术执业证', equip: 'calligraphy_desk', days: 25, place: 'home', materialCost: 62, minutes: 400, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 38, clean: 15, fun: 5, social: 0, food: 24, know: 1.6 } }),
  // 8. 网络画师
  def('arts_digital_1', '社交平台头像Q版简绘', 'odd', 101, 'arts', { place: 'home', materialCost: 4, minutes: 180, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 24, clean: 8, fun: 3, social: 0, food: 15, know: 0.3 } }),
  def('arts_digital_2', '周边立牌与海报约稿师', 'skilled', 162, 'arts', { equip: 'drawing_tablet', place: 'home', materialCost: 12, minutes: 270, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 28, clean: 10, fun: 4, social: 0, food: 18, know: 0.6 } }),
  def('arts_digital_3', '商业插画与封面主美', 'certified', 265, 'arts', { cert: '美术执业证', equip: 'drawing_tablet', place: 'home', materialCost: 28, minutes: 330, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 33, clean: 12, fun: 4, social: 0, food: 21, know: 1.1 } }),
  def('arts_digital_4', '全案概念设定首席画师', 'professional', 388, 'arts', { cert: '美术执业证', equip: 'drawing_tablet', days: 25, place: 'home', materialCost: 52, minutes: 390, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 37, clean: 14, fun: 5, social: 0, food: 24, know: 1.5 } }),

  // 杭州特色职业（先行版：新一线科技主导 + 跨境电商 + 江南非遗手作；0 新手艺/0 新证/0 新工具）
  def('hz_mocap_actor', '机器人动作采集员', 'odd', 116, 'labor', { place: 'destination', cities: ['杭州'], minutes: 210, fitnessGain: 0.25, streakTag: 'labor' }),
  def('hz_crossborder_clerk', '跨境电商选品录入员', 'odd', 112, 'admin', { place: 'destination', cities: ['杭州'], minutes: 210, streakTag: 'focus', loadOverride: { clean: 12, know: 0.5 } }),
  def('hz_silk_umbrella', '西湖绸伞裱绘学徒', 'skilled', 190, 'craft', { days: 30, place: 'destination', cities: ['杭州'], materialCost: 14, minutes: 270, hasVariance: true, streakTag: 'focus', loadOverride: { clean: 16, social: 4 } }),
  def('hz_quadruped_tester', '四足机器人外场测试员', 'skilled', 194, 'labor', { days: 30, place: 'home', cities: ['杭州'], materialCost: 8, minutes: 270, hasVariance: true, fitnessGain: 0.35, streakTag: 'labor', loadOverride: { know: 1 } }),
  def('hz_autonomous_safety', '无人配送车路测安全员', 'certified', 305, 'driving', { cert: '驾照', place: 'home', cities: ['杭州'], materialCost: 12, minutes: 330, hasVariance: true, streakTag: 'focus', loadOverride: { clean: 14, know: 1.5 } }),
  def('hz_crossborder_ops', '跨境电商海外运营专员', 'certified', 304, 'social', { equip: 'computer', days: 30, place: 'destination', cities: ['杭州'], materialCost: 14, minutes: 360, hasVariance: true, streakTag: 'social', loadOverride: { clean: 14, know: 1.5 } }),
  def('hz_embodied_mech_master', '具身机器人整机装调师', 'professional', 438, 'craft', { cert: '电工证', equip: 'computer', days: 30, place: 'home', cities: ['杭州'], materialCost: 24, minutes: 420, hasVariance: true, streakTag: 'focus', loadOverride: { energy: 44, clean: 18, know: 2 } }),

  // 成都特色职业（P2 官方直建：慢生活茶馆 + 川味餐饮 + 非遗竹编 + 民谣影像 + 数字文创；0 新证/0 新装备/0 新手艺域）
  def('cd_teahouse_attendant', '露天茶馆添水伙计', 'odd', 112, 'social', { place: 'destination', cities: ['成都'], minutes: 210, streakTag: 'social' }),
  def('cd_snack_prep', '巷口冷锅串串备料员', 'odd', 114, 'cooking', { place: 'destination', cities: ['成都'], minutes: 210, streakTag: 'focus' }),
  def('cd_bamboo_apprentice', '非遗竹编织造学徒', 'skilled', 188, 'craft', { days: 30, place: 'destination', cities: ['成都'], materialCost: 12, minutes: 270, hasVariance: true, streakTag: 'focus' }),
  def('cd_indie_sound_tech', '玉林小剧场调音助手', 'skilled', 192, 'arts', { equip: 'vocal_rig', place: 'home', cities: ['成都'], materialCost: 12, minutes: 270, hasVariance: true, streakTag: 'focus' }),
  def('cd_panda_photo_guide', '蓉城绿道风物跟拍师', 'certified', 304, 'photo', { cert: '摄影证', equip: 'camera', place: 'destination', cities: ['成都'], materialCost: 18, minutes: 360, hasVariance: true, streakTag: 'focus' }),
  def('cd_sichuan_chef', '川派私房炒菜掌勺', 'certified', 306, 'cooking', { cert: '厨师证', place: 'home', cities: ['成都'], materialCost: 18, minutes: 330, hasVariance: true, streakTag: 'focus' }),
  def('cd_game_art_director', '天府数字文创主美', 'professional', 440, 'arts', { cert: '美术执业证', equip: 'drawing_tablet', days: 30, place: 'home', cities: ['成都'], materialCost: 28, minutes: 420, hasVariance: true, streakTag: 'focus' }),

  // 广州特色职业（P2 官方直建：早茶餐饮 + 迎春花市 + 广彩手作 + 骑楼文史 + 跨境商贸；0 新证/0 新装备/0 新手艺域）
  def('gz_dimsum_runner', '老字号茶楼点心推车员', 'odd', 114, 'social', { place: 'destination', cities: ['广州'], minutes: 210, streakTag: 'social' }),
  def('gz_flower_market_helper', '迎春花市鲜花理货员', 'odd', 112, 'labor', { place: 'destination', cities: ['广州'], minutes: 210, fitnessGain: 0.2, streakTag: 'labor' }),
  def('gz_canton_porcelain', '广彩描金手绘学徒', 'skilled', 190, 'craft', { days: 30, place: 'destination', cities: ['广州'], materialCost: 14, minutes: 270, hasVariance: true, streakTag: 'focus' }),
  def('gz_trade_merchandiser', '珠江商贸选品跟单员', 'skilled', 192, 'admin', { equip: 'computer', days: 30, place: 'home', cities: ['广州'], materialCost: 10, minutes: 270, hasVariance: true, streakTag: 'focus' }),
  def('gz_dimsum_master', '广式茶点手艺点心师', 'certified', 308, 'cooking', { cert: '厨师证', place: 'destination', cities: ['广州'], materialCost: 18, minutes: 330, hasVariance: true, streakTag: 'focus' }),
  def('gz_xiguan_docent', '西关骑楼风物讲解员', 'certified', 302, 'social', { cert: '导游证', place: 'destination', cities: ['广州'], materialCost: 14, minutes: 360, hasVariance: true, streakTag: 'social' }),
  def('gz_port_supply_lead', '湾区跨境供应链主管', 'professional', 442, 'admin', { cert: '会计证', equip: 'computer', days: 30, place: 'home', cities: ['广州'], materialCost: 22, minutes: 420, hasVariance: true, streakTag: 'focus' }),
];

/**
 * 与总服（llfe `services/wage-jobs.ts`）同源的 36 个基础不封顶普通岗（原 required === 0，完班直发原公式净额）。
 * 其余 92 个居家正式普通岗单班直发封顶 100 鲸（自身无加成基础净额 < 100 时按实际基础净额计）；
 * 7 个纯外地旅途岗（place === 'destination' 且无 cities）及工坊自定义岗仅计本地自有资金。
 */
export const WAGE_DIRECT_UNCAPPED_JOB_IDS: ReadonlySet<string> = new Set([
  'porter', 'shopkeeper', 'delivery', 'flyer', 'street_photo', 'menu_copy', 'book_sorter',
  'pharmacy_clerk', 'orchard_picker', 'lz_teahouse_boy', 'bj_alley_bookstore', 'bj_pastry_packer',
  'darkroom_print',
  'arts_singer_1', 'arts_singer_2', 'arts_piano_1', 'arts_piano_2',
  'arts_guitar_1', 'arts_guitar_2', 'arts_percussion_1', 'arts_percussion_2',
  'arts_comic_1', 'arts_comic_2', 'arts_oil_1', 'arts_oil_2',
  'arts_ink_1', 'arts_ink_2', 'arts_digital_1', 'arts_digital_2',
  'hz_mocap_actor', 'hz_crossborder_clerk',
  'cd_teahouse_attendant', 'cd_snack_prep', 'cd_indie_sound_tech',
  'gz_dimsum_runner', 'gz_flower_market_helper',
]);

/** 7 个纯外地旅途岗（place === 'destination' 且无 cities），仅计本地自有资金。 */
export const PURE_DESTINATION_JOB_IDS: ReadonlySet<string> = new Set(
  JOBS.filter((j) => j.place === 'destination' && !(j.cities && j.cities.length > 0)).map((j) => j.id),
);

const BUILTIN_JOB_IDS: ReadonlySet<string> = new Set(JOBS.map((j) => j.id));

export interface DirectWhaleInfo {
  eligible: boolean;
  capped100: boolean;
  rawNetCents: number;
  netCents: number;
  badge: string;
  label: string;
}

function fmtWhaleAmount(cents: number): string {
  const n = Math.max(0, Math.round(cents)) / 100;
  return Number(n.toFixed(2)).toString();
}

/**
 * 与总服（llfe `services/verified-wages.ts`）同源的普通岗完班直发鲸只读判定。
 * 128 个居家正式普通岗可直发鲸（36 基础岗不封顶 + 92 进阶岗封顶 100 鲸，不虚增）；
 * 7 个纯旅途岗与工坊自定义岗仅计本地自有资金。
 */
export function directWhaleForJob(
  job: Pick<JobDef, 'id' | 'pay' | 'tier' | 'domain' | 'place' | 'cities' | 'equip' | 'materialCost' | 'hasVariance' | 'modId' | 'nsId'>,
  opts?: { townBuffs?: Record<string, unknown>; streetWorkPct?: number },
): DirectWhaleInfo {
  const isBuiltIn = !job.modId && !job.nsId && !job.id.startsWith('mod:') && BUILTIN_JOB_IDS.has(job.id);
  const isPureDestination = job.place === 'destination' && !(job.cities && job.cities.length > 0);
  if (!isBuiltIn || isPureDestination) {
    return {
      eligible: false,
      capped100: false,
      rawNetCents: 0,
      netCents: 0,
      badge: '仅本地自有',
      label: '仅计本地自有资金',
    };
  }
  const rawPct = opts?.streetWorkPct;
  const pct = typeof rawPct === 'number' && Number.isInteger(rawPct) && Math.abs(rawPct) <= 20 ? rawPct : 0;
  const rawMult = (job.domain === 'driving' && isAviationJob(job))
    ? 1
    : (opts?.townBuffs ? Number(opts.townBuffs[`${job.domain}_pay_mult`]) : 1);
  const mult = Number.isFinite(rawMult) && rawMult > 0 && rawMult <= 2 ? rawMult : 1;
  const factor = 1 + pct / 100;
  const target = Math.round(Math.max(1, Math.round(job.pay * mult)) * factor);
  const gross = job.hasVariance ? Math.round(target * 4 / 5) : target;
  const rent = sharedStudioRentalOf(job.equip, job.tier)?.fee ?? 0;
  const cost = (job.materialCost ?? 0) + Math.min(rent, Math.max(0, gross - 1));
  const rawNetCents = Math.max(0, (gross - cost) * 100);
  const capped100 = !WAGE_DIRECT_UNCAPPED_JOB_IDS.has(job.id);
  const netCents = capped100 ? Math.min(rawNetCents, 10000) : rawNetCents;
  const whaleStr = fmtWhaleAmount(netCents);
  if (!capped100) {
    return {
      eligible: true,
      capped100: false,
      rawNetCents,
      netCents,
      badge: `预计直发${whaleStr}鲸`,
      label: `可直发鲸（预计直发 ${whaleStr} 鲸，余款入自有）`,
    };
  }
  if (rawNetCents >= 10000) {
    return {
      eligible: true,
      capped100: true,
      rawNetCents,
      netCents,
      badge: '直发最高100鲸',
      label: '完班直发最高 100 鲸，余款入自有',
    };
  }
  return {
    eligible: true,
    capped100: true,
    rawNetCents,
    netCents,
    badge: `预计直发${whaleStr}鲸`,
    label: `完班直发约 ${whaleStr} 鲸，余款入自有`,
  };
}

/**
 * 与总服同源的三期学院居家工单完班直发鲸只读判定（4 专业 × 8 档 = 32 档）。
 * `*-unlicensed-odd` 不封顶（35.74 鲸），其余 28 档封顶 100 鲸（自身净额 < 100 按自身净额计，不虚增）。
 */
export function directWhaleForCareerShift(shiftId: string, basePay: number, materialCost: number): DirectWhaleInfo {
  const target = Math.round(basePay * 85);
  // 与 Hub ACADEMY_TIERS 次品系数同源：core-* 为 0.25，typical-* 为 0.60，其余（unlicensed / assist）为 0.85
  const defectMult = /-core-/.test(shiftId) ? 0.25 : /-typical-/.test(shiftId) ? 0.60 : 0.85;
  const gross = Math.max(Math.round(target * 0.8), Math.round(target * defectMult));
  const cost = Math.round(materialCost * 100);
  const rawNetCents = Math.max(0, gross - cost);
  const capped100 = !/-unlicensed-odd$/.test(shiftId);
  const netCents = capped100 ? Math.min(rawNetCents, 10000) : rawNetCents;
  const whaleStr = fmtWhaleAmount(netCents);
  if (!capped100) {
    return {
      eligible: true,
      capped100: false,
      rawNetCents,
      netCents,
      badge: `预计直发${whaleStr}鲸`,
      label: `可直发鲸（预计直发 ${whaleStr} 鲸，余款入自有）`,
    };
  }
  if (rawNetCents >= 10000) {
    return {
      eligible: true,
      capped100: true,
      rawNetCents,
      netCents,
      badge: '直发最高100鲸',
      label: '完班直发最高 100 鲸，余款入自有',
    };
  }
  return {
    eligible: true,
    capped100: true,
    rawNetCents,
    netCents,
    badge: `预计直发${whaleStr}鲸`,
    label: `完班直发约 ${whaleStr} 鲸（最高 100 鲸），余款入自有`,
  };
}

/** 航空飞行 6 岗（暂归 driving 域，不享受城邦地面驾驶 driving_pay_mult 加成）。 */
export const AVIATION_JOB_IDS: ReadonlySet<string> = new Set([
  'light_plane_pilot',
  'sightseeing_pilot',
  'agri_crop_pilot',
  'airline_pilot',
  'cargo_captain',
  'fighter_pilot',
]);

export function isAviationJob(def?: Pick<JobDef, 'id' | 'cert'> | null): boolean {
  return Boolean(def && (AVIATION_JOB_IDS.has(def.id) || def.cert === '私用飞行执照' || def.cert === '商用飞行执照'));
}

export function normalizeCityName(city?: string): string {
  const base = String(city ?? '').trim().replace(/(?:特别行政区|自治州|地区|盟|[市省区县])$/u, '').trim();
  /* 2026-12-24：港澳简称归一到正式城市名（与 city-tags / 特产表的「中国香港」「中国澳门」一致）。 */
  if (base === '香港') return '中国香港';
  if (base === '澳门' || base === '澳門') return '中国澳门';
  return base;
}

/** 判断某份活在当前位置阶段与所属城能否接：在路上严禁解锁城市限定职业；外地停留严禁接仅限常驻家的本地活；停驻/居家核验城市归一化。 */
export function jobAllowedAt(
  job: JobDef,
  phase: 'home' | 'staying' | 'traveling',
  currentCity = '兰州',
): boolean {
  if (phase === 'traveling') {
    return job.place === 'anywhere' && (!job.cities || job.cities.length === 0);
  }
  const cityOk = !job.cities?.length || job.cities.includes(normalizeCityName(currentCity));
  if (!cityOk) return false;
  if (phase === 'staying') return job.place === 'anywhere' || job.place === 'destination';
  return job.place === 'home' || job.place === 'anywhere' || Boolean(job.cities?.length);
}

/**
 * 考证：一张证要多少钱、要几天、**要多少见识**。
 *
 * ## 为什么证要花钱
 *
 * 不然「我有护工证」只是一句话 —— 她第一天就能说自己有，门槛形同虚设。
 * 花钱考证把门槛变成了一个**真的取舍**：手上有 3000，是去考一张 600 的驾照
 * （六天后日薪从 90 变 230），还是先搬去老小区？
 *
 * ## 为什么加 `need`（2026-11-17 Mr.Q）
 *
 * 「娱乐的同时还能增长见识（考证的前提，见识越高考过的概率就越大）」。
 *
 * 在那之前考证是**花钱必成**：钱够、证就到手，一天一张，谁都能当护士。
 * 现在多一道：见识不够就是考不过，报名费照扣。于是「先读书还是先攒钱」
 * 变成了一个真问题 —— 而这是她该自己算的账。
 *
 * `need` 按「这张证有多难」定，不是按价格：驾照 600 只要 30（技术活，练就会），
 * 社工证 550 要 45（要读的东西比驾照厚）。**价格是培训费，见识是门槛，两回事。**
 */
export const CERTS: readonly { name: string; domain: KnowledgeDomain; price: number; days: number; need: number; minutes: number }[] = [
  { name: '健康证', domain: 'general', price: 80, days: 1, need: 10, minutes: 45 },
  { name: '护工证', domain: 'general', price: 400, days: 1, need: 20, minutes: 90 },
  { name: '摄影证', domain: 'art', price: 380, days: 1, need: 25, minutes: 90 },
  { name: '茶艺咖啡证', domain: 'cooking', price: 350, days: 1, need: 25, minutes: 90 },
  { name: '园艺花艺证', domain: 'agri', price: 420, days: 1, need: 30, minutes: 105 },
  { name: '电工证', domain: 'craft', price: 450, days: 1, need: 30, minutes: 120 },
  { name: '驾照', domain: 'general', price: 600, days: 1, need: 30, minutes: 150 },
  { name: '导游证', domain: 'general', price: 520, days: 1, need: 40, minutes: 120 },
  { name: '厨师证', domain: 'cooking', price: 500, days: 1, need: 40, minutes: 120 },
  { name: '社工证', domain: 'general', price: 550, days: 1, need: 45, minutes: 120 },
  { name: '教师资格证', domain: 'general', price: 700, days: 1, need: 55, minutes: 150 },
  { name: '护士执业证', domain: 'general', price: 800, days: 1, need: 60, minutes: 180 },
  { name: '会计证', domain: 'general', price: 750, days: 1, need: 65, minutes: 180 },
  { name: '执业医师证', domain: 'general', price: 900, days: 1, need: 72, minutes: 240 },
  { name: '音乐执业证', domain: 'music', price: 380, days: 1, need: 45, minutes: 120 },
  { name: '美术执业证', domain: 'art', price: 380, days: 1, need: 45, minutes: 120 },
  { name: '私用飞行执照', domain: 'general', price: 1200, days: 1, need: 58, minutes: 180 },
  { name: '商用飞行执照', domain: 'general', price: 1800, days: 1, need: 80, minutes: 240 },
];

export function certOf(name: string) {
  const key = String(name ?? '').trim();
  return CERTS.find((c) => c.name === key) ?? null;
}

/** 证书向下兼容表：持高阶执照可视为满足对应低阶证书要求。 */
export const CERT_COMPAT_COVERS: Readonly<Record<string, readonly string[]>> = {
  '商用飞行执照': ['私用飞行执照'],
};

export function certSatisfies(ownedCert: string, requiredCert: string): boolean {
  if (ownedCert === requiredCert) return true;
  return Boolean(CERT_COMPAT_COVERS[ownedCert]?.includes(requiredCert));
}

export function certsSatisfying(requiredCert: string): string[] {
  const out = [requiredCert];
  for (const [higher, lowers] of Object.entries(CERT_COMPAT_COVERS)) {
    if (lowers.includes(requiredCert) && !out.includes(higher)) {
      out.push(higher);
    }
  }
  return out;
}

export type CertRequirementResult =
  | { ok: true; certUsed: string }
  | { ok: false; missing: true }
  | { ok: false; missing: false; expiredCert: string; fee: number };

export function checkCertRequirement(
  ownedCerts: readonly string[] | ReadonlySet<string>,
  requiredCert: string,
  expiredPendingRenew?: Record<string, { expiredAt: string; fee: number }>,
): CertRequirementResult {
  const hasCert = (name: string) =>
    ownedCerts instanceof Set ? ownedCerts.has(name) : (ownedCerts as readonly string[]).includes(name);
  const held = certsSatisfying(requiredCert).filter((name) => hasCert(name));
  if (held.length === 0) {
    return { ok: false, missing: true };
  }
  const valid = held.find((name) => !expiredPendingRenew?.[name]);
  if (valid) {
    return { ok: true, certUsed: valid };
  }
  const expiredCert = held[0];
  return {
    ok: false,
    missing: false,
    expiredCert,
    fee: expiredPendingRenew?.[expiredCert]?.fee ?? 0,
  };
}

/** 考证备考分（方案 A）：主修领域学识×2 + 独立见识，既能靠主修分点拉高通过率，也兼容既有见识基线。 */
export function certPrepScore(knowledge: number, domainKnowledge = 0): number {
  const base = Math.max(0, Number(knowledge) || 0);
  const dom = Math.max(0, Number(domainKnowledge) || 0);
  return Math.round((base + dom * 2) * 10) / 10;
}

/** 艺文考证奖学金：音乐执业证 / 美术执业证 / 摄影证，对应领域学识超出 need >= 15 点享报名费 5 折。 */
export const ARTS_SCHOLARSHIP_CERTS: ReadonlySet<string> = new Set(['音乐执业证', '美术执业证', '摄影证']);
export const ARTS_SCHOLARSHIP_EXCESS = 15;

export function certEffectiveQuote(
  cert: Pick<(typeof CERTS)[number], 'name' | 'domain' | 'price' | 'need'>,
  domainKnowledge = 0,
): { basePrice: number; price: number; scholarship: boolean; excess: number } {
  const dom = Math.max(0, Math.floor(Number(domainKnowledge) || 0));
  const excess = dom - cert.need;
  const scholarship = ARTS_SCHOLARSHIP_CERTS.has(cert.name) && excess >= ARTS_SCHOLARSHIP_EXCESS;
  return {
    basePrice: cert.price,
    price: scholarship ? Math.round(cert.price * 0.5) : cert.price,
    scholarship,
    excess,
  };
}

/** 职业档案 10 个真实手艺类别（将 arts 精确拆分为「音乐·声乐」与「美术·丹青」，其余 8 域各自独立）。 */
export type CareerCraftKey =
  | 'cooking'
  | 'photo'
  | 'writing'
  | 'craft'
  | 'music'
  | 'art'
  | 'labor'
  | 'social'
  | 'admin'
  | 'driving';

export const CAREER_CRAFT_ORDER: readonly CareerCraftKey[] = [
  'cooking', 'photo', 'writing', 'craft', 'music',
  'art', 'labor', 'social', 'admin', 'driving',
];

export const CAREER_CRAFT_META: Readonly<Record<CareerCraftKey, { label: string; fullLabel: string; skillDomain: SkillDomain }>> = {
  cooking: { label: '烹饪', fullLabel: '烹饪', skillDomain: 'cooking' },
  photo: { label: '影像', fullLabel: '影像', skillDomain: 'photo' },
  writing: { label: '文字', fullLabel: '文字', skillDomain: 'writing' },
  craft: { label: '手作', fullLabel: '手作', skillDomain: 'craft' },
  music: { label: '音乐', fullLabel: '音乐·声乐', skillDomain: 'arts' },
  art: { label: '美术', fullLabel: '美术·丹青', skillDomain: 'arts' },
  labor: { label: '体力', fullLabel: '体力', skillDomain: 'labor' },
  social: { label: '交际', fullLabel: '交际', skillDomain: 'social' },
  admin: { label: '办事', fullLabel: '办事', skillDomain: 'admin' },
  driving: { label: '驾驶', fullLabel: '驾驶', skillDomain: 'driving' },
};

const MUSIC_EQUIP_IDS = new Set(['vocal_rig', 'piano_stage', 'guitar_amp', 'percussion_strings']);

export function jobCraftCategory(job: Pick<JobDef, 'id' | 'domain' | 'cert' | 'equip' | 'name'>): {
  key: CareerCraftKey;
  label: string;
  fullLabel: string;
  skillDomain: SkillDomain;
} {
  if (job.domain !== 'arts') {
    const key = job.domain as CareerCraftKey;
    const meta = CAREER_CRAFT_META[key] ?? CAREER_CRAFT_META.labor;
    return { key, ...meta };
  }
  const isMusic = job.id.startsWith('arts_singer_')
    || job.id.startsWith('arts_piano_')
    || job.id.startsWith('arts_guitar_')
    || job.id.startsWith('arts_percussion_')
    || job.cert === '音乐执业证'
    || (job.equip ? MUSIC_EQUIP_IDS.has(job.equip) : false)
    || /音乐|歌手|弹唱|钢琴|吉他|乐队|弦乐|打击乐|调音|录音棚|剧场乐池|主唱/.test(job.name);
  const key: CareerCraftKey = isMusic ? 'music' : 'art';
  return { key, ...CAREER_CRAFT_META[key] };
}

/** 合并内置职业与扩展/自定义岗位（按 id 去重，内置兜底永不丢失）。 */
export function mergeJobList(extraJobs?: readonly JobDef[]): readonly JobDef[] {
  if (!extraJobs || extraJobs.length === 0) return JOBS;
  const map = new Map<string, JobDef>();
  for (const j of JOBS) map.set(j.id, j);
  for (const j of extraJobs) {
    if (j && j.id) map.set(j.id, j);
  }
  return [...map.values()];
}

/** 按 id 或名字找职业 —— 她说话不会用 id，末尾带「赚钱/打工」或整句以职业名结尾时一并识别，防绕过门禁。 */
export function findJob(key: string, jobs: readonly JobDef[] = JOBS): JobDef | null {
  const s = String(key ?? '').trim();
  if (!s) return null;

  /*
   * 2026-12-05 实测：她常把面板上的说明连括号一起带进来 ——
   * `古建采风跟拍（跟人哋去影老建築，340 元一日）`。
   * 旧实现只做精确匹配 + 「赚钱/打工」后缀剥离，这种串直接判 null，
   * 于是 applyWork 落进「未知零工」兜底：工时 240、日薪取上一个岗位的残留值，
   * 回执就成了「面板 339，实给 90」。见 test/work-name-fuzzy.test.mjs。
   *
   * 判据：名字后面跟的那串补充说明，不该让她接不到这份活。
   */
  const candidates: string[] = [s];
  const noNote = s.replace(/[（(【\[「『][^）)】\]」』]*[）)】\]」』]/g, '').trim();
  if (noNote && noNote !== s) candidates.push(noNote);
  /* 「古建采风跟拍」这种整串被括号包住的，剥完是空 —— 该取里面的名字，而不是丢掉。 */
  const boxed = /^[（(【\[「『]([^）)】\]」』]+)[）)】\]」』]$/.exec(s);
  if (boxed) {
    const inner = boxed[1].trim();
    if (inner && !candidates.includes(inner)) candidates.push(inner);
  }

  const match = (raw: string): JobDef | null => {
    if (!raw) return null;
    const exact = jobs.find((j) => j.id === raw) ?? jobs.find((j) => j.name === raw);
    if (exact) return exact;
    const stripped = raw.replace(/(?:赚钱|打工|干活|出工|兼职|活儿|工作)+$/g, '').trim();
    if (stripped && stripped !== raw) {
      const hit = jobs.find((j) => j.id === stripped) ?? jobs.find((j) => j.name === stripped);
      if (hit) return hit;
    }
    const byLongest = [...jobs].sort((a, b) => b.name.length - a.name.length);
    return byLongest.find((j) => (stripped && stripped.endsWith(j.name)) || raw.endsWith(j.name)) ?? null;
  };

  for (const c of candidates) {
    const hit = match(c);
    if (hit) return hit;
  }
  return null;
}

/** 这一档里最便宜的一个，用作「没有指定干什么」时的兜底。 */
export function defaultJob(): JobDef {
  return JOBS[0];
}

export interface JobCycleBonusSpec {
  groupKey: string;
  cycleShifts: number;
  windowDays: number;
  bonusAmount: number;
}

export interface JobCycleProgressEntry {
  shiftsDone: number;
  startedAtMs: number;
  expiresAtMs: number;
  startedDay?: string;
  expiresDay?: string;
  windowDays?: number;
  /** 带薪休假同日幂等顺延标记（YYYY-MM-DD，同日只顺延 1 次）。 */
  lastExtendedOnDay?: string;
}

export interface JobCycleLastAwardedEntry {
  workDayKey: string;
  awardDayKey: string;
  bonus: number;
  shiftsDone: number;
  windowDays: number;
  jobLabel?: string;
}

export interface JobCycleViewItem {
  groupKey: string;
  groupLabel: string;
  shiftsDone: number;
  requiredShifts: number;
  remainingShifts: number;
  bonusAmount: number;
  windowDays: number;
  startedDay: string;
  expiresDay: string;
  daysLeft: number;
  isLastDay: boolean;
  isCurrentJobGroup: boolean;
  workedToday: boolean;
  canStillComplete: boolean;
}

export interface JobCycleAwardedTodayItem {
  groupKey: string;
  groupLabel: string;
  workDayKey: string;
  awardDayKey: string;
  bonus: number;
  shiftsDone: number;
  windowDays: number;
}

export interface JobCycleViewsBundle {
  cycleTodayKey: string;
  jobCycleViews: JobCycleViewItem[];
  jobCycleAwardedToday: JobCycleAwardedTodayItem[];
  hasCycleCert: boolean;
}

export const CYCLE_GROUP_LABELS: Readonly<Record<string, string>> = {
  cert_caregiver: '护工周期',
  cert_chef: '厨师周期',
  cert_guide: '导游周期',
  cert_tea: '茶艺咖啡周期',
  cert_garden: '园艺花艺周期',
  cert_electrician: '电工周期',
  cert_driver: '驾驶周期',
  cert_photo: '摄影周期',
  cert_social: '社工周期',
  cert_nurse: '护士周期',
  cert_teacher: '教师周期',
  cert_accountant: '会计周期',
  cert_doctor: '医师周期',
  cert_pilot_ppl: '私照飞行周期',
  cert_pilot_cpl: '商照飞行周期',
  cert_arts: '艺文执业周期',
};

const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 严格校验 `YYYY-MM-DD` 日历合法性（排除如 2026-02-30 等溢出日期）。 */
export function isValidDayKey(v: unknown): v is string {
  if (typeof v !== 'string' || !DAY_KEY_RE.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && (dt.getUTCMonth() + 1) === m && dt.getUTCDate() === d;
}

/** 宿主机本地自然日 `YYYY-MM-DD`（与 `localDateKey` 完全同源）。 */
export function localDayKeyOf(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 纯日历日加减（基于 UTC 午夜，不受夏令时 23h/25h 偏移影响，正确处理跨月/跨年/闰年）。 */
export function addCalendarDays(dayKey: string, deltaDays: number): string {
  if (!isValidDayKey(dayKey)) return dayKey;
  const [y, m, d] = dayKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + Math.trunc(deltaDays)));
  const p = (n: number) => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${p(dt.getUTCMonth() + 1)}-${p(dt.getUTCDate())}`;
}

/** 有符号日历日差（`toDayKey - fromDayKey`，前者更晚时返回负数）。 */
export function diffCalendarDaysSigned(fromDayKey: string, toDayKey: string): number {
  if (!isValidDayKey(fromDayKey) || !isValidDayKey(toDayKey)) return 0;
  const a = Date.parse(`${fromDayKey}T00:00:00Z`);
  const b = Date.parse(`${toDayKey}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

/** 截止自然日次日当地 `00:00:00.000` 的排他毫秒边界（确保截止日 23:59:59.999 仍有效）。 */
export function localDayEndExclusiveMs(expiresDay: string): number {
  const nextDay = addCalendarDays(expiresDay, 1);
  const [y, m, d] = nextDay.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
}

export interface JobEligibilityStateLike {
  job: { certs: readonly string[]; days: number; id?: string; what?: string; lastAt?: string };
  gear?: readonly string[];
  conditions: readonly { id: string }[];
  knowledgeSystem?: { allocated?: Partial<Record<KnowledgeDomain, number>> };
  equipPendingMaintain?: readonly string[];
  certExpiredPendingRenew?: Record<string, { expiredAt: string; fee: number }>;
  jobCycleProgress?: Record<string, JobCycleProgressEntry>;
  jobCycleLastAwarded?: Record<string, JobCycleLastAwardedEntry>;
  money?: { ownCash?: number; cash?: number };
  skills?: Partial<Record<SkillDomain, number>>;
}

export interface JobEligibilityJourneyLike {
  townBuffs?: Record<string, unknown>;
  streetFactor?: number;
  phase?: '' | 'home' | 'staying' | 'traveling' | 'idle';
  inTrip?: boolean;
  city?: string;
  cityName?: string;
  settledCity?: string;
}

export interface JobEligibilityItem {
  jobId: string;
  job: JobDef;
  eligible: boolean;
  dailyPay: number;
  netPay: number;
  payPreview?: string;
  directWhale: DirectWhaleInfo;
  cycleSummary: string;
  blockReasons: string[];
  usingSharedRental?: boolean;
  sharedRental?: { equipId: string; venueName: string; fee: number };
}

/** 只拆已完班的工资。普通岗以元、学院以分结算，绩效取余，旧档位更高时照发。 */
export function splitShiftPay(standard: number, rated: number, scale: 1 | 100) {
  const target = Math.round(standard * scale);
  const floor = Math.round(target * 4 / 5);
  const original = Math.round(rated * scale);
  const gross = Math.max(floor, original);
  return {
    standard, guaranteed: floor / scale, performance: (Math.min(target, gross) - floor) / scale,
    premium: Math.max(0, gross - target) / scale, gross: gross / scale, topUp: (gross - original) / scale,
  };
}

export type ShiftPay = ReturnType<typeof splitShiftPay>;

export function formatShiftPay(pay: ShiftPay, target = '标准'): string {
  const note = pay.gross < pay.standard
    ? `（未达到${target}，${pay.performance ? '只得部分绩效' : '未获绩效'}）` : '';
  return `保底 ¥${pay.guaranteed}＋绩效 ¥${pay.performance}${note}`
    + (pay.premium ? `＋优质奖励 ¥${pay.premium}` : '') + `＝应发 ¥${pay.gross}`;
}

/** 工钱先按开工约定取整，再算街道加成。日租只从应发中抵一次，材料已在开工扣除。 */
export function workIncome(gross: number, fee: number) {
  const rental = Math.min(fee, Math.max(0, gross - 1));
  return { rental, earned: gross - rental };
}

export function workPayPreview(dailyPay: number, streetFactor: number, fee: number, material: number) {
  const pay = splitShiftPay(dailyPay, dailyPay, 1);
  const net = workIncome(pay.guaranteed, fee).earned - material;
  return (streetFactor !== 1 ? `含街道倍率 ×${streetFactor}，` : '')
    + `完班保底 ¥${pay.guaranteed}＋达标绩效 ¥${pay.performance}，失利最低净得 ¥${net}`;
}

export function quoteJobPay(job: JobDef, exp: number, gear: readonly string[], townBuffs?: Record<string, unknown>, streetFactor = 1) {
  const skillMult = skillPayMultiplier(exp);
  const skilled = Math.max(1, Math.round(job.pay * skillMult));
  const studio = job.equip ? sharedStudioRentalOf(job.equip, job.tier) : null;
  const sharedRental = studio && !gear.includes(studio.equipId) ? studio : undefined;
  const gearBonus = studio ? Math.max(1, Math.round(skilled * OWNED_ARTS_GEAR_BONUS_RATE)) : 0;
  const ownedGearBonus = sharedRental ? 0 : gearBonus;
  const carMult = !CAR_BOOST_JOB_IDS.has(job.id) ? 1 : gear.includes('car_sedan') ? 1.18 : gear.includes('car_compact') ? 1.10 : 1;
  const carPay = Math.round((skilled + ownedGearBonus) * carMult);
  const mult = job.domain === 'driving' && isAviationJob(job) ? 1 : Number(townBuffs?.[`${job.domain}_pay_mult`]);
  const cityMult = Number.isFinite(mult) && mult > 0 ? mult : 1;
  const workPay = Math.max(1, Math.round(carPay * cityMult));
  const dailyPay = Math.round(workPay * streetFactor);
  const ownedPayCompare = Math.round(Math.max(1, Math.round((skilled + gearBonus) * cityMult)) * streetFactor);
  const fee = sharedRental?.fee ?? 0;
  const netPay = workIncome(dailyPay, fee).earned - (job.materialCost ?? 0);
  const payPreview = job.hasVariance ? workPayPreview(dailyPay, streetFactor, fee, job.materialCost ?? 0) : undefined;
  return { skillMult, skilled, sharedRental, gearBonus, ownedGearBonus, ownedPayCompare, carPay, cityMult, workPay, streetFactor, dailyPay, netPay, payPreview };
}

export interface JobEligibilityPartition {
  eligible: JobEligibilityItem[];
  ineligible: JobEligibilityItem[];
}

export function jobCycleSpecOf(job: JobDef): JobCycleBonusSpec | null {
  if (job.customCycleBonus) return job.customCycleBonus;
  if (!job.cert) return null;
  if (job.cert === '护工证') return { groupKey: 'cert_caregiver', cycleShifts: 3, windowDays: 4, bonusAmount: 105 };
  if (job.cert === '厨师证') return { groupKey: 'cert_chef', cycleShifts: 3, windowDays: 4, bonusAmount: 135 };
  if (job.cert === '导游证') return { groupKey: 'cert_guide', cycleShifts: 3, windowDays: 4, bonusAmount: 120 };
  if (job.cert === '茶艺咖啡证') return { groupKey: 'cert_tea', cycleShifts: 3, windowDays: 4, bonusAmount: 110 };
  if (job.cert === '园艺花艺证') return { groupKey: 'cert_garden', cycleShifts: 3, windowDays: 4, bonusAmount: 115 };
  if (job.cert === '电工证') return { groupKey: 'cert_electrician', cycleShifts: 5, windowDays: 6, bonusAmount: 250 };
  if (job.cert === '驾照') return { groupKey: 'cert_driver', cycleShifts: 5, windowDays: 6, bonusAmount: 240 };
  if (job.cert === '摄影证') return { groupKey: 'cert_photo', cycleShifts: 5, windowDays: 6, bonusAmount: 260 };
  if (job.cert === '社工证') return { groupKey: 'cert_social', cycleShifts: 5, windowDays: 6, bonusAmount: 270 };
  if (job.cert === '护士执业证') return { groupKey: 'cert_nurse', cycleShifts: 5, windowDays: 6, bonusAmount: 320 };
  if (job.cert === '教师资格证') return { groupKey: 'cert_teacher', cycleShifts: 5, windowDays: 6, bonusAmount: 340 };
  if (job.cert === '会计证') return { groupKey: 'cert_accountant', cycleShifts: 5, windowDays: 6, bonusAmount: 360 };
  if (job.cert === '执业医师证') return { groupKey: 'cert_doctor', cycleShifts: 5, windowDays: 6, bonusAmount: 400 };
  if (job.cert === '私用飞行执照') return { groupKey: 'cert_pilot_ppl', cycleShifts: 5, windowDays: 6, bonusAmount: 380 };
  if (job.cert === '商用飞行执照') return { groupKey: 'cert_pilot_cpl', cycleShifts: 5, windowDays: 7, bonusAmount: 560 };
  if (job.cert === '音乐执业证' || job.cert === '美术执业证') {
    return { groupKey: 'cert_arts', cycleShifts: 7, windowDays: 9, bonusAmount: 880 };
  }
  return null;
}

export function jobCycleSpecByGroupKey(
  groupKey: string,
  extraJobs?: readonly JobDef[],
): { spec: JobCycleBonusSpec; jobName?: string } | null {
  if (!groupKey) return null;
  if (extraJobs && extraJobs.length > 0) {
    for (const job of extraJobs) {
      const spec = jobCycleSpecOf(job);
      if (spec && spec.groupKey === groupKey) return { spec, jobName: job.name };
    }
  }
  for (const job of JOBS) {
    const spec = jobCycleSpecOf(job);
    if (spec && spec.groupKey === groupKey) return { spec, jobName: job.name };
  }
  return null;
}

export type ResolvedJobCycleEntry = JobCycleProgressEntry & Required<Pick<JobCycleProgressEntry, 'shiftsDone' | 'startedAtMs' | 'expiresAtMs' | 'startedDay' | 'expiresDay' | 'windowDays'>>;

/** 统一解析/无损迁移单条周期进度（老档缺自然日键时取 `max(oldExpireDay, naturalEndDay)` 绝不吞进度）。 */
export function resolveJobCycleEntry(
  groupKey: string,
  entry: JobCycleProgressEntry,
  spec?: JobCycleBonusSpec | null,
): ResolvedJobCycleEntry {
  const shiftsDone = Math.max(1, Math.round(Number(entry.shiftsDone) || 1));
  const startedAtMs = Number.isFinite(entry.startedAtMs) ? entry.startedAtMs : Date.now();
  const rawExpiresAtMs = Number.isFinite(entry.expiresAtMs) ? entry.expiresAtMs : startedAtMs;
  const resolvedSpec = spec === undefined ? jobCycleSpecByGroupKey(groupKey)?.spec ?? null : spec;
  const lastExt = isValidDayKey(entry.lastExtendedOnDay) ? { lastExtendedOnDay: entry.lastExtendedOnDay } : {};

  if (isValidDayKey(entry.startedDay) && isValidDayKey(entry.expiresDay)) {
    const startedDay = entry.startedDay;
    const expiresDay = entry.expiresDay < startedDay ? startedDay : entry.expiresDay;
    const spanDays = Math.max(1, diffCalendarDaysSigned(startedDay, expiresDay) + 1);
    const windowDays = Number.isFinite(Number(entry.windowDays)) && Number(entry.windowDays) > 0
      ? Math.round(Number(entry.windowDays))
      : (resolvedSpec ? Math.max(1, resolvedSpec.windowDays) : spanDays);
    return {
      shiftsDone,
      startedAtMs,
      expiresAtMs: localDayEndExclusiveMs(expiresDay),
      startedDay,
      expiresDay,
      windowDays,
      ...lastExt,
    };
  }

  const startedDay = isValidDayKey(entry.startedDay) ? entry.startedDay : localDayKeyOf(new Date(startedAtMs));
  const oldExpireDay = localDayKeyOf(new Date(Math.max(startedAtMs, rawExpiresAtMs - 1)));
  const naturalEndDay = resolvedSpec
    ? addCalendarDays(startedDay, Math.max(1, resolvedSpec.windowDays) - 1)
    : oldExpireDay;
  const expiresDay = oldExpireDay > naturalEndDay ? oldExpireDay : naturalEndDay;
  const windowDays = resolvedSpec
    ? Math.max(1, resolvedSpec.windowDays)
    : Math.max(1, diffCalendarDaysSigned(startedDay, expiresDay) + 1);
  return {
    shiftsDone,
    startedAtMs,
    expiresAtMs: localDayEndExclusiveMs(expiresDay),
    startedDay,
    expiresDay,
    windowDays,
    ...lastExt,
  };
}

/** 评估自然日闭区间 `[startedDay, expiresDay]` 的有效性与剩余天数（含今天）；时钟回拨不清空且钳制 `<= windowDays`。 */
export function evaluateCycleWindow(
  entry: { startedDay: string; expiresDay: string; windowDays: number },
  todayKey: string,
): { expired: boolean; daysLeft: number } {
  if (!isValidDayKey(entry.expiresDay) || !isValidDayKey(todayKey)) {
    return { expired: true, daysLeft: 0 };
  }
  if (todayKey > entry.expiresDay) {
    return { expired: true, daysLeft: 0 };
  }
  const rawDaysLeft = diffCalendarDaysSigned(todayKey, entry.expiresDay) + 1;
  const maxWin = Math.max(1, Math.round(Number(entry.windowDays) || 1));
  const daysLeft = isValidDayKey(entry.startedDay) && todayKey < entry.startedDay
    ? Math.min(maxWin, Math.max(1, rawDaysLeft))
    : Math.max(1, rawDaysLeft);
  return { expired: false, daysLeft };
}

function resolveCycleGroupLabel(groupKey: string, jobName?: string, fallbackJobLabel?: string): string {
  if (CYCLE_GROUP_LABELS[groupKey]) return CYCLE_GROUP_LABELS[groupKey];
  const nm = String(jobName || fallbackJobLabel || '').trim();
  if (nm) return nm.endsWith('周期') ? nm : `${nm}周期`;
  return '自定义岗位周期';
}

/** 构建前端与快照统一消费的自然日周期视图（含当日达标喜报，遵守 D5 双键分离）。 */
export function buildJobCycleViews(
  state: {
    job?: { id?: string; what?: string; lastAt?: string; certs?: readonly string[] };
    jobCycleProgress?: Record<string, JobCycleProgressEntry>;
    jobCycleLastAwarded?: Record<string, JobCycleLastAwardedEntry>;
  },
  now: Date,
  extraJobs?: readonly JobDef[],
): JobCycleViewsBundle {
  const cycleTodayKey = localDayKeyOf(now);
  const workedToday = state.job?.lastAt === cycleTodayKey;
  const merged = mergeJobList(extraJobs);
  const curJob = (state.job?.id ? findJob(state.job.id, merged) : null)
    ?? (state.job?.what ? findJob(state.job.what, merged) : null);
  const curGroupKey = curJob ? (jobCycleSpecOf(curJob)?.groupKey ?? '') : '';

  const views: JobCycleViewItem[] = [];
  const activeGroupKeys = new Set<string>();
  for (const [groupKey, rawEntry] of Object.entries(state.jobCycleProgress ?? {})) {
    if (!groupKey || !rawEntry || typeof rawEntry !== 'object' || !(Number(rawEntry.shiftsDone) > 0)) continue;
    const hit = jobCycleSpecByGroupKey(groupKey, extraJobs);
    const resolved = resolveJobCycleEntry(groupKey, rawEntry, hit?.spec ?? null);
    const win = evaluateCycleWindow(resolved, cycleTodayKey);
    if (win.expired) continue;

    const requiredShifts = hit?.spec?.cycleShifts ?? Math.max(3, resolved.shiftsDone + 1);
    const bonusAmount = hit?.spec?.bonusAmount ?? 0;
    const remainingShifts = Math.max(0, requiredShifts - resolved.shiftsDone);
    const workableDaysLeft = workedToday ? Math.max(0, win.daysLeft - 1) : win.daysLeft;
    const canStillComplete = workableDaysLeft >= remainingShifts;
    activeGroupKeys.add(groupKey);
    views.push({
      groupKey,
      groupLabel: resolveCycleGroupLabel(groupKey, hit?.jobName),
      shiftsDone: resolved.shiftsDone,
      requiredShifts,
      remainingShifts,
      bonusAmount,
      windowDays: resolved.windowDays,
      startedDay: resolved.startedDay,
      expiresDay: resolved.expiresDay,
      daysLeft: win.daysLeft,
      isLastDay: win.daysLeft === 1,
      isCurrentJobGroup: Boolean(curGroupKey && curGroupKey === groupKey),
      workedToday,
      canStillComplete,
    });
  }

  views.sort((a, b) => {
    if (a.isCurrentJobGroup !== b.isCurrentJobGroup) return a.isCurrentJobGroup ? -1 : 1;
    if (a.daysLeft !== b.daysLeft) return a.daysLeft - b.daysLeft;
    const ratioA = a.requiredShifts > 0 ? a.shiftsDone / a.requiredShifts : 0;
    const ratioB = b.requiredShifts > 0 ? b.shiftsDone / b.requiredShifts : 0;
    if (ratioB !== ratioA) return ratioB - ratioA;
    if (b.bonusAmount !== a.bonusAmount) return b.bonusAmount - a.bonusAmount;
    const cmp = a.groupLabel.localeCompare(b.groupLabel, 'zh-CN');
    if (cmp !== 0) return cmp;
    return a.groupKey < b.groupKey ? -1 : a.groupKey > b.groupKey ? 1 : 0;
  });

  const jobCycleAwardedToday: JobCycleAwardedTodayItem[] = [];
  for (const [groupKey, item] of Object.entries(state.jobCycleLastAwarded ?? {})) {
    if (!groupKey || !item || typeof item !== 'object') continue;
    if (item.awardDayKey !== cycleTodayKey) continue;
    if (activeGroupKeys.has(groupKey)) continue;
    const hit = jobCycleSpecByGroupKey(groupKey, extraJobs);
    jobCycleAwardedToday.push({
      groupKey,
      groupLabel: resolveCycleGroupLabel(groupKey, hit?.jobName, item.jobLabel),
      workDayKey: item.workDayKey,
      awardDayKey: item.awardDayKey,
      bonus: item.bonus,
      shiftsDone: item.shiftsDone,
      windowDays: item.windowDays,
    });
  }
  jobCycleAwardedToday.sort((a, b) => b.bonus - a.bonus || a.groupLabel.localeCompare(b.groupLabel, 'zh-CN'));

  const certSet = new Set(state.job?.certs ?? []);
  const hasCycleCert = merged.some((j) => Boolean(j.cert && certSet.has(j.cert) && jobCycleSpecOf(j)));

  return { cycleTodayKey, jobCycleViews: views, jobCycleAwardedToday, hasCycleCert };
}

export function evaluateJobEligibility(
  state: JobEligibilityStateLike,
  journey: JobEligibilityJourneyLike | undefined,
  job: JobDef,
  nowMs = Date.now(),
): JobEligibilityItem {
  const rawPhase = journey?.phase;
  const phase: 'home' | 'staying' | 'traveling' = rawPhase === 'traveling'
    ? 'traveling'
    : rawPhase === 'staying'
      ? 'staying'
      : 'home';
  const currentCity = normalizeCityName(
    journey?.settledCity || (phase === 'staying' ? journey?.cityName || journey?.city : journey?.city) || '兰州',
  ) || '兰州';

  const blockReasons: string[] = [];

  if (!jobAllowedAt(job, phase, currentCity)) {
    if (phase === 'traveling') {
      blockReasons.push('正在在途赶路，没法在车上接这份活');
    } else if (job.cities && job.cities.length > 0) {
      blockReasons.push(`仅限${job.cities.join('/')}本地承接`);
    } else if (phase === 'home') {
      blockReasons.push('是外地的短活，得等出门到了别的城才接得到');
    } else {
      blockReasons.push('只能在家那头接，眼下在外面');
    }
  }
  if (state.conditions.some((c) => c.id === 'injury') && (job.tier === 'odd' || job.tier === 'skilled')) {
    blockReasons.push('身上挂着扭伤，暂不可接体力活');
  }
  if (job.cert) {
    const certCheck = checkCertRequirement(state.job.certs, job.cert, state.certExpiredPendingRenew);
    if (!certCheck.ok) {
      if (certCheck.missing) {
        blockReasons.push(`缺${job.cert}`);
      } else {
        blockReasons.push(`${certCheck.expiredCert}待补缴续期费 ${certCheck.fee} 元`);
      }
    }
  }
  const sharedRental = job.equip ? sharedStudioRentalOf(job.equip, job.tier) : null;
  const gear = state.gear ?? [];
  const ownsEquip = job.equip ? gear.includes(job.equip) : false;
  const usingSharedRental = Boolean(sharedRental && !ownsEquip);

  if (job.equip && !ownsEquip && !usingSharedRental) {
    blockReasons.push(`缺装备(${job.equip})`);
  }
  const mKey = usingSharedRental ? null : jobMaintainKey(job.id, job.equip, gear);
  if (mKey && (state.equipPendingMaintain ?? []).includes(mKey)) {
    blockReasons.push(`装备(${mKey})待保养`);
  }
  if (job.days && state.job.days < job.days) {
    blockReasons.push(`需出工满 ${job.days} 天（当前 ${state.job.days} 天）`);
  }
  if (job.knowledgeReq) {
    for (const [kd, need] of Object.entries(job.knowledgeReq)) {
      if (!need || need <= 0) continue;
      const cur = Math.floor(Number(state.knowledgeSystem?.allocated?.[kd as KnowledgeDomain] ?? 0));
      if (cur < need) {
        blockReasons.push(`需${kd}学识 ${need}（当前 ${cur}）`);
      }
    }
  }
  const matCost = job.materialCost ?? 0;
  const ownCash = state.money && Number.isFinite(Number(state.money.ownCash)) ? Number(state.money.ownCash) : null;
  if (matCost > 0 && ownCash !== null && ownCash < matCost) {
    blockReasons.push(`自有资金不足（需垫付 ${matCost} 元，当前 ${Math.floor(ownCash)} 元）`);
  }

  const domainExp = Number(state.skills?.[job.domain] ?? 0);
  const { dailyPay, netPay, payPreview } = quoteJobPay(job, domainExp, gear, journey?.townBuffs, phase === 'home' ? journey?.streetFactor : 1);
  const streetWorkPct = phase === 'home' && typeof journey?.streetFactor === 'number' && Number.isFinite(journey.streetFactor)
    ? Math.round((journey.streetFactor - 1) * 100)
    : 0;
  const directWhale = directWhaleForJob(job, phase === 'home' ? { townBuffs: journey?.townBuffs, streetWorkPct } : undefined);
  const spec = jobCycleSpecOf(job);
  let cycleSummary = '';
  if (spec) {
    const todayKey = localDayKeyOf(new Date(nowMs));
    const prog = state.jobCycleProgress?.[spec.groupKey];
    if (prog && prog.shiftsDone > 0) {
      const resolved = resolveJobCycleEntry(spec.groupKey, prog, spec);
      const win = evaluateCycleWindow(resolved, todayKey);
      if (!win.expired) {
        cycleSummary = `${spec.cycleShifts}班/${spec.windowDays}天奖 ${spec.bonusAmount} 元（当前 ${resolved.shiftsDone}/${spec.cycleShifts}，还剩 ${win.daysLeft} 天含今天，截至 ${resolved.expiresDay}）`;
      } else {
        cycleSummary = `${spec.cycleShifts}班/${spec.windowDays}天奖 ${spec.bonusAmount} 元（当前 0/${spec.cycleShifts}）`;
      }
    } else {
      cycleSummary = `${spec.cycleShifts}班/${spec.windowDays}天奖 ${spec.bonusAmount} 元（当前 0/${spec.cycleShifts}）`;
    }
  }

  return {
    jobId: job.id,
    job,
    eligible: blockReasons.length === 0,
    dailyPay,
    netPay,
    payPreview,
    directWhale,
    cycleSummary,
    blockReasons,
    ...(usingSharedRental && sharedRental ? { usingSharedRental: true, sharedRental } : {}),
  };
}

function compareJobItems(a: JobEligibilityItem, b: JobEligibilityItem): number {
  if (b.dailyPay !== a.dailyPay) return b.dailyPay - a.dailyPay;
  if (b.netPay !== a.netPay) return b.netPay - a.netPay;
  return a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0;
}

export function partitionAndSortJobs(
  state: JobEligibilityStateLike,
  journey: JobEligibilityJourneyLike | undefined,
  jobs: readonly JobDef[] = JOBS,
  nowMs = Date.now(),
): JobEligibilityPartition {
  const eligible: JobEligibilityItem[] = [];
  const ineligible: JobEligibilityItem[] = [];
  for (const job of jobs) {
    const item = evaluateJobEligibility(state, journey, job, nowMs);
    if (item.eligible) eligible.push(item);
    else ineligible.push(item);
  }
  eligible.sort(compareJobItems);
  ineligible.sort(compareJobItems);
  return { eligible, ineligible };
}

export function formatJobEligibilityList(
  partition: JobEligibilityPartition,
  opts?: { eligibleLimit?: number; ineligibleLimit?: number; payPending?: boolean },
): string {
  const elLimit = opts?.eligibleLimit ?? 12;
  const inelLimit = opts?.ineligibleLimit ?? 10;
  const lines: string[] = [];
  if (opts?.payPending) {
    lines.push('【岗位条件已满足，工资待核价】');
    for (const item of partition.eligible.slice(0,elLimit)) {
      lines.push('- '+item.job.name+'（id:'+item.jobId+'，'+item.job.minutes+' 分钟，垫料 '+(item.job.materialCost ?? 0)+' 元）');
    }
    for (const item of partition.ineligible.slice(0,inelLimit)) lines.push('- '+item.job.name+'（id:'+item.jobId+'） '+item.blockReasons.join('、'));
    return lines.join('\n');
  }
  lines.push(`【当前可接（共 ${partition.eligible.length} 项，按日薪从高到低）】`);
  if (partition.eligible.length === 0) {
    lines.push('暂无直接可接的工作。');
  } else {
    for (const item of partition.eligible.slice(0, elLimit)) {
      const mat = item.job.materialCost ? `·垫${item.job.materialCost}元` : '';
      const rent = item.usingSharedRental && item.sharedRental ? `·${item.sharedRental.venueName}日租-${item.sharedRental.fee}元` : '';
      const cyc = item.cycleSummary ? `｜${item.cycleSummary}` : '';
      const whaleTag = `｜${item.directWhale.badge}`;
      lines.push(`- ${item.job.name}（id:${item.jobId}｜基础日薪 ${item.job.pay} 元·预计达标日薪 ${item.dailyPay} 元/净 ${item.netPay} 元/${item.job.minutes}分钟${mat}${rent}${item.payPreview ? '·' + item.payPreview : ''}${whaleTag}${cyc}）`);
    }
  }
  lines.push(`【暂不可接（共 ${partition.ineligible.length} 项，按日薪从高到低）】`);
  for (const item of partition.ineligible.slice(0, inelLimit)) {
    const cyc = item.cycleSummary ? `｜${item.cycleSummary}` : '';
    const whaleTag = `｜${item.directWhale.badge}`;
    lines.push(`- ${item.job.name}（id:${item.jobId}｜日薪 ${item.dailyPay} 元${whaleTag}${cyc}）：${item.blockReasons.join('；')}`);
  }
  return lines.join('\n');
}
