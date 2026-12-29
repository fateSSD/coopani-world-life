/**
 * 五分区家园（「你与她的家」）45 件家具 / 家电 / 装饰系统（v2.1 · 3.1 节）。
 *
 * 硬规则：
 *   - 5 房间（living_room / kitchen / bathroom / bedroom / balcony）× 3 槽（furniture / appliance / decor）× 3 档；
 *   - 全入门 5,660 元 / 全进阶 16,530 元 / 全典藏 41,380 元；
 *   - 全数只扣 ownCash，绝不扣 allowanceCash；
 *   - 老存档 oven / coffee_kit 自动免费迁入厨房兼容记录；
 *   - 已购入 homeDecor.ownedIds 仓库，自由切换不销毁旧件、不开放二手倒卖，仅当前摆放（placed）生效；
 *   - 绝不直接无脑回精力，四大全局硬上限：基础/夜间衰减减免 <=25%、身心负荷减免 <=25%、学识效率 <=+20%、制作高品率 <=+18%。
 */

/* eslint-disable import/no-cycle -- 分档纯函数只在调用时读静态目录；recipes 侧仅函数内引用本模块常量，模块顶层零调用。 */
import { COURSE_CATALOG } from './knowledge.ts';
import { ARTS_OUTPUT_TYPES, CITY_SPECIALTIES, JOB_OUTPUT_CATALOG } from './town-life.ts';
import { WORKBENCH_RECIPES } from './recipes.ts';

export type HomeRoomId = 'living_room' | 'kitchen' | 'bathroom' | 'bedroom' | 'balcony';
export type HomeSlotId = 'furniture' | 'appliance' | 'decor';
export type HomeItemTier = 'starter' | 'advanced' | 'collector';

export const HOME_ROOM_LABEL: Record<HomeRoomId, string> = {
  living_room: '客厅',
  kitchen: '厨房',
  bathroom: '盥洗间',
  bedroom: '卧室',
  balcony: '阳台',
};

export const HOME_SLOT_LABEL: Record<HomeSlotId, string> = {
  furniture: '家具',
  appliance: '家电',
  decor: '装饰',
};

export const HOME_ITEM_TIER_LABEL: Record<HomeItemTier, string> = {
  starter: '入门',
  advanced: '进阶',
  collector: '典藏',
};

export interface HomeItemBonuses {
  /** 基础/夜间衰减减免（0-0.25 累计，全局封顶 0.25）。 */
  decayRelief?: number;
  /** 夜间/睡眠衰减减免（归入总衰减减免封顶 0.25）。 */
  nightDecayRelief?: number;
  /** 身心负荷减免（累计封顶 0.25）。 */
  loadRelief?: number;
  /** 学识效率加成（累计封顶 +0.20）。 */
  knowledgeEfficiency?: number;
  /** 制作/烹饪/手艺高品质出率加成（累计封顶 +0.18）。 */
  craftQualityBonus?: number;
  /** 居家心情恢复加速（仅用于心情恢复速率）。 */
  moodRecoveryBonus?: number;
  /** 自炊/餐食饱腹转化加成。 */
  foodEfficiencyBonus?: number;
  /** 烹饪耗时减免。 */
  cookTimeRelief?: number;
  /** 摆摊售价加成（feast/复刻菜）。 */
  feastPriceBonus?: number;
  /** 生鲜保鲜延长时间倍率。 */
  pantryFreshnessBonus?: number;
  /** 荣誉展柜陈列位。 */
  honorSlots?: number;
  /** 照片墙挂位。 */
  photoWallSlots?: number;
  /** 阳台盆栽位。 */
  balconyPlantSlots?: number;
  /** 宠物位增量（五期预留）。 */
  petSlots?: number;
}

export interface HomeDecorItemDef {
  id: string;
  room: HomeRoomId;
  slot: HomeSlotId;
  name: string;
  tier: HomeItemTier;
  price: number;
  comfort: number;
  effectText: string;
  bonuses: HomeItemBonuses;
}

export const HOME_DECOR_CATALOG: readonly HomeDecorItemDef[] = [
  // 客厅 living_room
  { id: 'lr_sofa_fabric', room: 'living_room', slot: 'furniture', name: '芦花棉麻双人沙发', tier: 'starter', price: 580, comfort: 8, effectText: '居家闲暇心情自然衰减 -5%', bonuses: { decayRelief: 0.05 } },
  { id: 'lr_bookshelf_oak', room: 'living_room', slot: 'furniture', name: '橡木落地书架', tier: 'advanced', price: 1480, comfort: 15, effectText: '阅读与自主学习学识效率 +8%', bonuses: { knowledgeEfficiency: 0.08 } },
  { id: 'lr_cabinet_honor', room: 'living_room', slot: 'furniture', name: '榉木玻璃荣誉展示柜', tier: 'collector', price: 3200, comfort: 25, effectText: '解锁 6 格荣誉陈列位；每格日常心情基线 +1（封顶 +5）', bonuses: { honorSlots: 6 } },
  { id: 'lr_lamp_floor', room: 'living_room', slot: 'appliance', name: '暖光落地阅读灯', tier: 'starter', price: 320, comfort: 5, effectText: '夜间阅读或书案手作负荷 -5%', bonuses: { loadRelief: 0.05 } },
  { id: 'lr_speaker_vinyl', room: 'living_room', slot: 'appliance', name: '复古黑胶蓝牙音响', tier: 'advanced', price: 1680, comfort: 16, effectText: '居家休息或音乐练习「惬意/专注」增量 +12%', bonuses: { moodRecoveryBonus: 0.12 } },
  { id: 'lr_ac_living', room: 'living_room', slot: 'appliance', name: '一级静音变频立式空调', tier: 'collector', price: 3800, comfort: 28, effectText: '酷暑/严寒天气全屋基础衰减额外 -12%', bonuses: { decayRelief: 0.12 } },
  { id: 'lr_photo_wall', room: 'living_room', slot: 'decor', name: '芦花塘软木照片墙', tier: 'starter', price: 240, comfort: 6, effectText: '挂载工坊与真实照片块（上限 6 张），每日首看 cozy +2', bonuses: { photoWallSlots: 6 } },
  { id: 'lr_rug_woven', room: 'living_room', slot: 'decor', name: '手工芦苇编织地毯', tier: 'advanced', price: 760, comfort: 10, effectText: '客厅居家休闲心情恢复速率 +6%', bonuses: { moodRecoveryBonus: 0.06 } },
  { id: 'lr_easel_display', room: 'living_room', slot: 'decor', name: '实木画架与琴谱陈列架', tier: 'collector', price: 2200, comfort: 20, effectText: '文化艺术职业与爱好练习学识转化率 +10%', bonuses: { knowledgeEfficiency: 0.10 } },

  // 厨房 kitchen
  { id: 'kt_rack_spice', room: 'kitchen', slot: 'furniture', name: '原木多层调料与干货架', tier: 'starter', price: 280, comfort: 5, effectText: 'simple 菜肴辅料消耗 -5%', bonuses: { loadRelief: 0.03 } },
  { id: 'kt_island_prep', room: 'kitchen', slot: 'furniture', name: '岩板中岛备餐台', tier: 'advanced', price: 1350, comfort: 14, effectText: '烹饪烘焙耗时 -10%，chef 高品质出率 +8%', bonuses: { cookTimeRelief: 0.10, craftQualityBonus: 0.08 } },
  { id: 'kt_cupboard_walnut', room: 'kitchen', slot: 'furniture', name: '黑胡桃餐边碗柜', tier: 'collector', price: 2900, comfort: 22, effectText: 'feast 与城市复刻菜摆摊售价 +8%', bonuses: { feastPriceBonus: 0.08 } },
  { id: 'kt_rice_cooker', room: 'kitchen', slot: 'appliance', name: '智能微压电饭煲', tier: 'starter', price: 420, comfort: 6, effectText: '自炊用餐饱腹转化效率 +8%', bonuses: { foodEfficiencyBonus: 0.08 } },
  { id: 'kt_fridge_double', room: 'kitchen', slot: 'appliance', name: '双门风冷保鲜冰箱', tier: 'advanced', price: 1880, comfort: 18, effectText: 'pantry 生鲜食材保鲜时长 +50%', bonuses: { pantryFreshnessBonus: 0.50 } },
  { id: 'kt_range_hood_pro', room: 'kitchen', slot: 'appliance', name: '静音大吸力集成灶具', tier: 'collector', price: 3600, comfort: 26, effectText: '烹饪烘焙负荷 -15%，全档高品质出率 +10%', bonuses: { loadRelief: 0.15, craftQualityBonus: 0.10 } },
  { id: 'kt_herbs_window', room: 'kitchen', slot: 'decor', name: '窗台香草盆栽组', tier: 'starter', price: 180, comfort: 4, effectText: '食用自炊家常菜额外 cozy +2', bonuses: { moodRecoveryBonus: 0.02 } },
  { id: 'kt_ceramic_set', room: 'kitchen', slot: 'decor', name: '手绘青花瓷餐具组', tier: 'advanced', price: 880, comfort: 12, effectText: '在家用餐心情总增益 +10%', bonuses: { moodRecoveryBonus: 0.10 } },
  { id: 'kt_copper_pans', room: 'kitchen', slot: 'decor', name: '墙挂红铜锅具组', tier: 'collector', price: 1950, comfort: 18, effectText: '厨艺类比赛基础印象分 +6%', bonuses: { craftQualityBonus: 0.04 } },

  // 盥洗间 bathroom
  { id: 'bt_vanity_wood', room: 'bathroom', slot: 'furniture', name: '防潮实木洗漱镜柜', tier: 'starter', price: 460, comfort: 6, effectText: '晨间洗漱后 focus +3', bonuses: { knowledgeEfficiency: 0.02 } },
  { id: 'bt_hamper_rattan', room: 'bathroom', slot: 'furniture', name: '藤编脏衣篮与胡桃毛巾架', tier: 'advanced', price: 680, comfort: 9, effectText: '日常清洁整洁度自然衰减 -8%', bonuses: { decayRelief: 0.08 } },
  { id: 'bt_tub_ceramic', room: 'bathroom', slot: 'furniture', name: '恒温深泡陶瓷浴缸', tier: 'collector', price: 3400, comfort: 26, effectText: '睡前泡澡额外消解当日工作负荷 -20%', bonuses: { loadRelief: 0.20 } },
  { id: 'bt_heater_instant', room: 'bathroom', slot: 'appliance', name: '恒温燃气热水器', tier: 'starter', price: 650, comfort: 8, effectText: '洗浴心情恢复 +10%，冬季寒冷负面触发 -50%', bonuses: { moodRecoveryBonus: 0.10 } },
  { id: 'bt_washer_drum', room: 'bathroom', slot: 'appliance', name: '静音洗烘一体滚筒机', tier: 'advanced', price: 2100, comfort: 18, effectText: '职业装/演出服打理耗时 -15%，洁净心情 +5%', bonuses: { loadRelief: 0.06 } },
  { id: 'bt_towel_warmer', room: 'bathroom', slot: 'appliance', name: '智能电热毛巾架与新风除湿', tier: 'collector', price: 2600, comfort: 20, effectText: '梅雨/阴雨天气 gloom 触发率 -25%', bonuses: { decayRelief: 0.06 } },
  { id: 'bt_diffuser_reed', room: 'bathroom', slot: 'decor', name: '芦花清露无火香薰', tier: 'starter', price: 220, comfort: 5, effectText: '洗漱后 fatigue -3', bonuses: { loadRelief: 0.02 } },
  { id: 'bt_mat_diatom', room: 'bathroom', slot: 'decor', name: '硅藻泥吸水防滑地垫', tier: 'advanced', price: 380, comfort: 7, effectText: '洗浴后清洁度维持时长 +10%', bonuses: { decayRelief: 0.04 } },
  { id: 'bt_mirror_led', room: 'bathroom', slot: 'decor', name: '环形柔光化妆镜', tier: 'collector', price: 1280, comfort: 14, effectText: '舞台演出/接稿/参赛 pride +8% 及参赛微调分', bonuses: { craftQualityBonus: 0.05 } },

  // 卧室 bedroom
  { id: 'bd_bed_single', room: 'bedroom', slot: 'furniture', name: '原木单人床与棉被套组', tier: 'starter', price: 680, comfort: 10, effectText: '夜间基础消耗 -5%；解锁桌宠基础「上床睡觉」图层', bonuses: { nightDecayRelief: 0.05 } },
  { id: 'bd_wardrobe_sliding', room: 'bedroom', slot: 'furniture', name: '推拉门大衣柜与穿衣镜', tier: 'advanced', price: 1580, comfort: 15, effectText: '收纳服饰，日常心情自然衰减 -5%', bonuses: { decayRelief: 0.05 } },
  { id: 'bd_bed_whale', room: 'bedroom', slot: 'furniture', name: '芦花塘定制鲸鱼抱枕双人床', tier: 'collector', price: 4500, comfort: 32, effectText: '夜间基础消耗 -12%，醒来 cozy +5；解锁桌宠鲸鱼床图层', bonuses: { nightDecayRelief: 0.12 } },
  { id: 'bd_lamp_night', room: 'bedroom', slot: 'appliance', name: '鲸鱼造型柔光床头夜灯', tier: 'starter', price: 260, comfort: 5, effectText: '晚归入睡次日残余 fatigue -6%；开启桌宠暖光叠加', bonuses: { loadRelief: 0.06 } },
  { id: 'bd_humidifier', room: 'bedroom', slot: 'appliance', name: '静音超声波加湿器', tier: 'advanced', price: 820, comfort: 11, effectText: '干燥季睡眠舒适度 +10%，夜间异常衰减 -6%', bonuses: { nightDecayRelief: 0.06 } },
  { id: 'bd_ac_sleep', room: 'bedroom', slot: 'appliance', name: '睡眠温控静音壁挂空调', tier: 'collector', price: 3200, comfort: 24, effectText: '睡眠期间全属性基础衰减 -15%，醒来情绪稳定 +10%', bonuses: { nightDecayRelief: 0.15 } },
  { id: 'bd_curtain_blackout', room: 'bedroom', slot: 'decor', name: '亚麻全遮光隔音窗帘', tier: 'starter', price: 360, comfort: 7, effectText: '完整睡眠达标率 +10%；开启桌宠暗角滤镜', bonuses: { nightDecayRelief: 0.04 } },
  { id: 'bd_plush_trio', room: 'bedroom', slot: 'decor', name: '芦花塘水鸟与鲸鱼毛绒摆件', tier: 'advanced', price: 520, comfort: 9, effectText: '睡前心情 +2；五期居家宠物同睡亲密度 +5%', bonuses: { moodRecoveryBonus: 0.04 } },
  { id: 'bd_dreamcatcher', room: 'bedroom', slot: 'decor', name: '手工贝壳风铃与星空挂毯', tier: 'collector', price: 1450, comfort: 16, effectText: '环游归来首夜心情恢复翻倍，创作灵感触发 +8%', bonuses: { knowledgeEfficiency: 0.06 } },

  // 阳台 balcony
  { id: 'bl_rack_plants', room: 'balcony', slot: 'furniture', name: '阶梯防腐木花架', tier: 'starter', price: 340, comfort: 6, effectText: '2 个阳台盆栽位，居家心情自然恢复 +4%', bonuses: { balconyPlantSlots: 2, moodRecoveryBonus: 0.04 } },
  { id: 'bl_chair_rattan', room: 'balcony', slot: 'furniture', name: '藤编摇椅与小圆茶几', tier: 'advanced', price: 1180, comfort: 14, effectText: '阳台小憩 cozy 恢复速率 +15%', bonuses: { moodRecoveryBonus: 0.15 } },
  { id: 'bl_corner_pet', room: 'balcony', slot: 'furniture', name: '阳光木屋休闲角', tier: 'collector', price: 2800, comfort: 24, effectText: '居家心情衰减 -10%；五期解锁第 2 宠物位且互动 +15%', bonuses: { decayRelief: 0.10, petSlots: 1 } },
  { id: 'bl_dryer_auto', room: 'balcony', slot: 'appliance', name: '遥控升降自动晾衣架', tier: 'starter', price: 480, comfort: 7, effectText: '日常家务杂事耗时 -8%', bonuses: { loadRelief: 0.08 } },
  { id: 'bl_water_sprayer', room: 'balcony', slot: 'appliance', name: '定时微雾自动浇花器', tier: 'advanced', price: 790, comfort: 10, effectText: '阳台盆栽离线/在途自动保活，绿植加成常驻生效', bonuses: { balconyPlantSlots: 1 } },
  { id: 'bl_tea_bar', room: 'balcony', slot: 'appliance', name: '户外迷你煮茶吧台', tier: 'collector', price: 2100, comfort: 18, effectText: '冲泡地方茶饮（含旅途带回茶包）情绪与专注增益 +15%', bonuses: { moodRecoveryBonus: 0.15, knowledgeEfficiency: 0.04 } },
  { id: 'bl_windchime', room: 'balcony', slot: 'decor', name: '铸铁芦花风铃', tier: 'starter', price: 190, comfort: 4, effectText: '微风居家自动触发 cozy +2', bonuses: { moodRecoveryBonus: 0.02 } },
  { id: 'bl_lights_string', room: 'balcony', slot: 'decor', name: '暖黄防水星星灯串', tier: 'advanced', price: 450, comfort: 8, effectText: '傍晚与夜间阳台休息心情额外 +3', bonuses: { moodRecoveryBonus: 0.05 } },
  { id: 'bl_telescope', room: 'balcony', slot: 'decor', name: '黄铜观星观鸟单筒望远镜', tier: 'collector', price: 2400, comfort: 20, effectText: '闲暇观星/观鸟有概率得见识 +1（每 72h 上限 1 次）', bonuses: { knowledgeEfficiency: 0.05 } },
];

export const HOME_GLOBAL_CAPS = {
  decayRelief: 0.25,
  loadRelief: 0.25,
  knowledgeEfficiency: 0.20,
  craftQualityBonus: 0.18,
  moodRecoveryBonus: 0.45,
  foodEfficiencyBonus: 0.30,
  cookTimeRelief: 0.35,
  feastPriceBonus: 0.25,
  pantryFreshnessBonus: 1.0,
} as const;

const CABINET_KINDS = ['trophy', 'work_output', 'certificate', 'souvenir', 'artifact'] as const;
const CABINET_CRAFT_TIERS = ['entry', 'specialist', 'master'] as const;

/** 显式 8 项大师工坊配方白名单（严禁按「unlockAny 任一分支含 cert」判大师，否则会误升 4 件可选证书解锁品）。 */
export const MASTER_CABINET_RECIPE_IDS: ReadonlySet<string> = new Set([
  'wb_tea_grand_tasting_box',
  'wb_weave_reed_tapestry',
  'wb_photo_city_photobook',
  'wb_desk_gilded_anthology',
  'wb_music_city_symphony',
  'wb_music_theater_ost',
  'wb_art_gallery_canvas',
  'wb_art_concept_artbook',
]);

export type WorkCraftTier = 'entry' | 'specialist' | 'master';

/**
 * 工坊/出工成品的工艺分档（纯函数）。
 * master：仅显式白名单 8 项，或风物包自定义配方 suggestedPrice >= 180；
 * specialist：非大师工坊 suggestedPrice >= 80，或 JOB_OUTPUT_CATALOG / ARTS_OUTPUT_TYPES 的 basePrice >= 140；
 * entry：其余（含 4 件可选证书解锁低档可摆品）。
 */
export function resolveWorkCraftTier(
  wo: { jobId?: string; recipeId?: string; name?: string; suggestedPrice?: number },
  customRecipes?: readonly { id: string; suggestedPrice: number }[],
): WorkCraftTier {
  const jobId = String(wo.jobId ?? '');
  if (jobId.startsWith('bp:') || jobId.startsWith('wo-bp:')) return 'entry';
  if (MASTER_CABINET_RECIPE_IDS.has(jobId)) return 'master';
  const custom = customRecipes?.find((r) => r.id === jobId || (wo.recipeId ? r.id === wo.recipeId : false));
  if (custom) return custom.suggestedPrice >= 180 ? 'master' : custom.suggestedPrice >= 80 ? 'specialist' : 'entry';
  if (typeof wo.suggestedPrice === 'number') {
    return wo.suggestedPrice >= 180 ? 'master' : wo.suggestedPrice >= 80 ? 'specialist' : 'entry';
  }
  const wb = WORKBENCH_RECIPES.find((r) => r.id === jobId) ?? WORKBENCH_RECIPES.find((r) => r.name === wo.name);
  if (wb) return MASTER_CABINET_RECIPE_IDS.has(wb.id) ? 'master' : wb.suggestedPrice >= 80 ? 'specialist' : 'entry';
  const name = String(wo.name ?? '');
  const jobPrice = JOB_OUTPUT_CATALOG[jobId]?.basePrice;
  if (typeof jobPrice === 'number') return jobPrice >= 140 ? 'specialist' : 'entry';
  const byName = Object.values(JOB_OUTPUT_CATALOG).find((o) => o.name === name)
    ?? Object.values(ARTS_OUTPUT_TYPES).find((o) => o.name === name);
  return byName && byName.basePrice >= 140 ? 'specialist' : 'entry';
}

/** 证书格可核验的课程 ID（`cert-<courseId>-<base36Ms>` 或 `<课程名>结业证书`）；无法核验返回 null，绝不补证。 */
export function courseIdOfCertificate(idOrTitle: unknown, title?: unknown): string | null {
  const id = String(idOrTitle ?? '').trim();
  if (id.startsWith('cert-')) {
    const rest = id.slice('cert-'.length);
    const hit = COURSE_CATALOG.find((c) => new RegExp(`^${c.id}-[0-9a-z]+$`).test(rest));
    if (hit) return hit.id;
  }
  const t = String(title ?? '').trim();
  const byTitle = COURSE_CATALOG.find((c) => `${c.name}结业证书` === t);
  return byTitle ? byTitle.id : null;
}

/** 自制图纸也禁转卖。只有带本地制作记录且没有街坊来源的作品才例外。 */
export function isNeighborWork(wo: { makerName?: string; orderId?: string; nonResellable?: boolean;
  jobId?: string; source?: string; blueprint?: unknown } | null | undefined): boolean {
  if (!wo) return false;
  const local = wo.blueprint && wo.source === 'craft' && wo.jobId?.startsWith('bp:');
  return Boolean(wo.makerName?.trim() || wo.orderId?.trim() || !local && wo.nonResellable === true);
}

/** 街坊珍藏角单格收益预览（精品 +1；臻品 +2 基线 + 居家心情恢复 +2%），绝不套用荣誉柜四档。 */
export function neighborSlotGain(entry: HonorCabinetEntry): CabinetSlotGain {
  if (qualityOfCabinetEntry(entry) === 'exquisite') {
    return { tier: 3, mood: 2, craftQuality: 0, graceHours: 0, moodRecovery: 0.02, inspiration: 0 };
  }
  return { tier: 2, mood: 1, craftQuality: 0, graceHours: 0, moodRecovery: 0, inspiration: 0 };
}

export function qualityOfCabinetEntry(entry: Pick<HonorCabinetEntry, 'title' | 'quality'>): 'fine' | 'exquisite' | undefined {
  if (entry.quality === 'fine' || entry.quality === 'exquisite') return entry.quality;
  if (/^【[^】]*臻品[^】]*】/.test(entry.title ?? '')) return 'exquisite';
  if (/^【[^】]*精品[^】]*】/.test(entry.title ?? '')) return 'fine';
  return undefined;
}

export interface CabinetEntryMeta {
  tier: 1 | 2 | 3 | 4;
  quality?: 'fine' | 'exquisite';
  craftTier?: WorkCraftTier;
  courseTier?: 'basic' | 'advanced';
  awardGrade?: 'bronze' | 'silver' | 'gold';
  awardScore?: number;
  refPrice?: number;
}

export const CABINET_TIER_LABEL: Record<1 | 2 | 3 | 4, string> = {
  1: '一档·纪念入门',
  2: '二档·进阶精品',
  3: '三档·臻品金奖',
  4: '四档·大师臻品',
};

/** 展品格的分档（纯函数：仅凭 entry 字段、标题前缀与静态目录推导，不依赖 state）。 */
export function resolveCabinetEntryMeta(entry: HonorCabinetEntry): CabinetEntryMeta {
  const quality = qualityOfCabinetEntry(entry);
  if (entry.kind === 'certificate') {
    const courseId = courseIdOfCertificate(entry.sourceId ?? entry.id, entry.title);
    const courseTier = entry.courseTier === 'basic' || entry.courseTier === 'advanced'
      ? entry.courseTier
      : (COURSE_CATALOG.find((c) => c.id === courseId)?.tier ?? 'basic');
    return { tier: courseTier === 'advanced' ? 2 : 1, courseTier };
  }
  if (entry.kind === 'trophy') {
    const awardScore = Number.isFinite(Number(entry.awardScore)) ? Number(entry.awardScore) : undefined;
    const awardGrade = entry.awardGrade === 'bronze' || entry.awardGrade === 'silver' || entry.awardGrade === 'gold'
      ? entry.awardGrade
      : (awardScore === undefined ? 'bronze' : awardScore >= 80 ? 'gold' : awardScore >= 65 ? 'silver' : 'bronze');
    const tier = (awardScore !== undefined ? awardScore : (awardGrade === 'gold' ? 80 : 0)) >= 80 ? 3 : 2;
    return { tier, awardGrade, ...(awardScore !== undefined ? { awardScore } : {}) };
  }
  if (entry.kind === 'souvenir') {
    const def = CITY_SPECIALTIES.find((c) => c.id === (entry.catalogId ?? entry.sourceId ?? entry.id));
    const refPrice = Number.isFinite(Number(entry.refPrice)) ? Number(entry.refPrice) : (def?.price ?? 0);
    return { tier: refPrice > 80 ? 2 : 1, refPrice };
  }
  if (entry.kind === 'work_output') {
    const craftTier = entry.craftTier && (CABINET_CRAFT_TIERS as readonly string[]).includes(entry.craftTier)
      ? entry.craftTier
      : resolveWorkCraftTier({ jobId: entry.sourceId ?? entry.id, name: entry.title.replace(/^【[^】]*】/, '') });
    const tier = craftTier === 'master' && quality === 'exquisite' ? 4
      : (quality === 'exquisite' || (craftTier === 'master' && quality === 'fine')) ? 3
        : quality === 'fine' ? 2 : 1;
    return { tier, quality, craftTier };
  }
  return { tier: 1 };
}

export interface CabinetSlotGain {
  tier: 1 | 2 | 3 | 4;
  mood: number;
  craftQuality: number;
  graceHours: number;
  moodRecovery: number;
  inspiration: number;
}

/** 单格精确收益（心情基线 + 专属居家被动；caps 在 computeHomePassiveBonuses 内统一封顶）。 */
export function cabinetSlotGain(entry: HonorCabinetEntry): CabinetSlotGain {
  const meta = resolveCabinetEntryMeta(entry);
  const r = (v: number) => Math.round(v * 1000) / 1000;
  if (meta.tier === 4) return { tier: 4, mood: 3, craftQuality: 0.03, graceHours: 24, moodRecovery: 0, inspiration: 0 };
  if (meta.tier === 3) {
    return entry.kind === 'trophy'
      ? { tier: 3, mood: 2, craftQuality: 0, graceHours: 0, moodRecovery: 0.03, inspiration: 0.03 }
      : { tier: 3, mood: 2, craftQuality: 0.02, graceHours: 12, moodRecovery: 0, inspiration: 0 };
  }
  if (meta.tier === 2) {
    if (entry.kind === 'trophy') {
      return { tier: 2, mood: 1, craftQuality: 0, graceHours: 0, moodRecovery: meta.awardGrade === 'silver' ? 0.01 : 0, inspiration: 0 };
    }
    return { tier: 2, mood: 1, craftQuality: entry.kind === 'work_output' ? 0.01 : 0, graceHours: 0, moodRecovery: 0, inspiration: 0 };
  }
  return { tier: 1, mood: r(1), craftQuality: 0, graceHours: 0, moodRecovery: 0, inspiration: 0 };
}

/** 荣誉柜/珍藏角各类子上限（单 44）。 */
export const CABINET_CAPS = {
  mood: 8,
  entryTierMood: 2,
  craftQuality: 0.08,
  graceHours: 48,
  moodRecovery: 0.08,
  inspiration: 0.08,
  neighborMood: 5,
  neighborMoodRecovery: 0.06,
  setMood: 1,
  setMoodRecovery: 0.04,
  setInspiration: 0.04,
} as const;

function normCabinetEntry(x: unknown): HonorCabinetEntry | null {
  if (!x || typeof x !== 'object') return null;
  const e = x as Record<string, unknown>;
  if (typeof e.id !== 'string' || typeof e.title !== 'string') return null;
  const kind = (CABINET_KINDS as readonly string[]).includes(String(e.kind)) ? e.kind as HonorCabinetEntry['kind'] : 'artifact';
  const out: HonorCabinetEntry = { id: e.id, kind, title: e.title };
  if (typeof e.note === 'string') out.note = e.note;
  if (typeof e.archived === 'boolean') out.archived = e.archived;
  if (typeof e.sourceId === 'string') out.sourceId = e.sourceId;
  if (e.quality === 'fine' || e.quality === 'exquisite') out.quality = e.quality;
  if ((CABINET_CRAFT_TIERS as readonly string[]).includes(String(e.craftTier))) out.craftTier = e.craftTier as WorkCraftTier;
  if (e.courseTier === 'basic' || e.courseTier === 'advanced') out.courseTier = e.courseTier;
  if (e.awardGrade === 'bronze' || e.awardGrade === 'silver' || e.awardGrade === 'gold') out.awardGrade = e.awardGrade;
  if (Number.isFinite(Number(e.awardScore))) out.awardScore = Number(e.awardScore);
  if (typeof e.awardTrack === 'string') out.awardTrack = e.awardTrack;
  if (typeof e.catalogId === 'string') out.catalogId = e.catalogId;
  if (Number.isFinite(Number(e.refPrice))) out.refPrice = Number(e.refPrice);
  if (e.nonResellable === true) out.nonResellable = true;
  if (typeof e.makerName === 'string') out.makerName = e.makerName;
  if (Number.isFinite(Number(e.placedAtMs))) out.placedAtMs = Number(e.placedAtMs);
  return out;
}

export interface HonorCabinetEntry {
  id: string;
  kind: 'trophy' | 'work_output' | 'certificate' | 'souvenir' | 'artifact';
  title: string;
  note?: string;
  archived?: boolean;
  /** 底层实例 ID（作品仓/背包/雅集结算键）；无底层实体时仅作展位记录。 */
  sourceId?: string;
  quality?: 'fine' | 'exquisite';
  craftTier?: WorkCraftTier;
  courseTier?: 'basic' | 'advanced';
  awardGrade?: 'bronze' | 'silver' | 'gold';
  awardScore?: number;
  awardTrack?: string;
  catalogId?: string;
  refPrice?: number;
  nonResellable?: boolean;
  makerName?: string;
  placedAtMs?: number;
}

/** 单 22：居家「旅行陈列角」的一件纪念品（按实例批次原样保存，陈列中锁定不可挂摊）。 */
export interface TravelDisplayEntry {
  instanceId: string;
  catalogId: string;
  name: string;
  city: string;
  category: string;
  charges: number;
  nonResellable?: boolean;
  tripId?: string;
  giftedPhotoId?: string;
  stallCategory?: 'craft' | 'writing' | 'photo';
}

export interface HomeDecorState {
  ownedIds: string[];
  placed: Partial<Record<`${HomeRoomId}.${HomeSlotId}`, string>>;
  honorCabinet: HonorCabinetEntry[];
  /** 客厅「街坊珍藏角」：与 6 格荣誉柜分开的独立 3 格，仅收街坊购入的精品/臻品手作。 */
  neighborCollection?: HonorCabinetEntry[];
  photoWallIds: string[];
  /** 单 22：旅行陈列角（基础 3 槽，满 5/15 件不同纪念品各解锁 1 槽至多 5 槽）；仅 souvenir 可上架。 */
  travelDisplaySlots?: TravelDisplayEntry[];
  legacyKitchenSlots?: string[];
  archivedOwnedMeta?: Record<string, { name: string; room: HomeRoomId; slot: HomeSlotId; modId: string }>;
  /** 合租公共四区搭子家具 id（运行时由 LifeWorld.syncSharedLease 同步；仅参与被动数值加成槽位取优，不含 bedroom，不抬高舒适称号或结构槽位）。 */
  sharedPublicItemIds?: string[];
}

export const NEIGHBOR_COLLECTION_MAX_SLOTS = 3;
export const TRAVEL_DISPLAY_BASE_SLOTS = 3;
export const TRAVEL_DISPLAY_MAX_SLOTS = 5;

/** 按已收集不同纪念品 catalogId 数量计算旅行陈列角槽位数（3 / 4 / 5）。 */
export function travelDisplaySlotsFor(collectedCount: number): number {
  const n = Math.max(0, Math.round(Number(collectedCount) || 0));
  if (n >= 15) return 5;
  if (n >= 5) return 4;
  return TRAVEL_DISPLAY_BASE_SLOTS;
}

/** 陈列角三类主题的居家被动（同类最多叠 2 件，超出不叠加）。 */
export const TRAVEL_DISPLAY_PASSIVE_CAPS = {
  craftCozy: 0.10,
  writingKnowInspire: 0.10,
  photoMoodRecovery: 0.08,
} as const;

export function freshHomeDecor(): HomeDecorState {
  return {
    ownedIds: [],
    placed: {},
    honorCabinet: [],
    neighborCollection: [],
    photoWallIds: [],
    travelDisplaySlots: [],
    legacyKitchenSlots: [],
    archivedOwnedMeta: {},
  };
}

export function normHomeDecor(
  raw: unknown,
  legacyGear: readonly string[] = [],
  extraCatalog?: readonly HomeDecorItemDef[],
): HomeDecorState {
  const coreIds = new Set(HOME_DECOR_CATALOG.map((x) => x.id));
  const extraIds = new Set((extraCatalog ?? []).map((x) => x.id));
  const activeIds = new Set<string>([...coreIds, ...extraIds]);
  const o = (raw && typeof raw === 'object') ? (raw as Partial<HomeDecorState>) : {};
  const ownedIds = Array.isArray(o.ownedIds)
    ? [...new Set(o.ownedIds.filter((id): id is string => (
        typeof id === 'string' && (activeIds.has(id) || id.startsWith('mod:'))
      )))]
    : [];
  const ownedSet = new Set(ownedIds);
  const placed: Partial<Record<`${HomeRoomId}.${HomeSlotId}`, string>> = {};
  if (o.placed && typeof o.placed === 'object') {
    for (const [k, v] of Object.entries(o.placed)) {
      if (typeof v !== 'string' || !ownedSet.has(v)) continue;
      // 传入 extraCatalog 时，仅保留当前仍活跃（核心或已启用工坊包）的摆放，已停用/删除风物包家具自动空出槽位但保留仓库所有权
      const isActive = extraCatalog !== undefined ? activeIds.has(v) : (activeIds.has(v) || v.startsWith('mod:'));
      if (isActive) {
        placed[k as `${HomeRoomId}.${HomeSlotId}`] = v;
      }
    }
  }
  const archivedOwnedMeta: Record<string, { name: string; room: HomeRoomId; slot: HomeSlotId; modId: string }> = {};
  if (o.archivedOwnedMeta && typeof o.archivedOwnedMeta === 'object' && !Array.isArray(o.archivedOwnedMeta)) {
    for (const [id, meta] of Object.entries(o.archivedOwnedMeta)) {
      if (!ownedSet.has(id) || !meta || typeof meta !== 'object') continue;
      const m = meta as Record<string, unknown>;
      if (typeof m.name === 'string' && typeof m.room === 'string' && typeof m.slot === 'string') {
        archivedOwnedMeta[id] = {
          name: m.name,
          room: (m.room in HOME_ROOM_LABEL ? m.room : 'living_room') as HomeRoomId,
          slot: (m.slot in HOME_SLOT_LABEL ? m.slot : 'decor') as HomeSlotId,
          modId: typeof m.modId === 'string' ? m.modId : '',
        };
      }
    }
  }
  for (const extra of extraCatalog ?? []) {
    if (ownedSet.has(extra.id)) {
      const mId = (extra as { modId?: string }).modId || extra.id.split(':')[1] || '';
      archivedOwnedMeta[extra.id] = { name: extra.name, room: extra.room, slot: extra.slot, modId: mId };
    }
  }
  const legacyKitchenSlots = new Set<string>(
    Array.isArray(o.legacyKitchenSlots) ? o.legacyKitchenSlots.filter((x): x is string => typeof x === 'string') : [],
  );
  // 老存档 oven / coffee_kit 自动免费入驻厨房兼容槽位
  if (legacyGear.includes('oven')) legacyKitchenSlots.add('oven');
  if (legacyGear.includes('coffee_kit')) legacyKitchenSlots.add('coffee_kit');

  const honorCabinet = Array.isArray(o.honorCabinet)
    ? o.honorCabinet.map(normCabinetEntry).filter((x): x is HonorCabinetEntry => Boolean(x)).slice(0, 6)
    : [];
  const rawNeighborCollection = (o as { neighborCollection?: unknown }).neighborCollection;
  const neighborCollection = Array.isArray(rawNeighborCollection)
    ? rawNeighborCollection
        .map(normCabinetEntry)
        .filter((x): x is HonorCabinetEntry => Boolean(x))
        .slice(0, NEIGHBOR_COLLECTION_MAX_SLOTS)
    : [];
  const photoWallIds = Array.isArray(o.photoWallIds)
    ? o.photoWallIds.filter((x): x is string => typeof x === 'string').slice(0, 6)
    : [];
  const travelDisplaySlots = normTravelDisplaySlots((o as { travelDisplaySlots?: unknown }).travelDisplaySlots);

  return {
    ownedIds,
    placed,
    honorCabinet,
    neighborCollection,
    photoWallIds,
    travelDisplaySlots,
    legacyKitchenSlots: [...legacyKitchenSlots],
    archivedOwnedMeta,
    ...((Array.isArray(o.sharedPublicItemIds) && o.sharedPublicItemIds.length)
      ? { sharedPublicItemIds: [...new Set(o.sharedPublicItemIds.filter((x): x is string => typeof x === 'string' && Boolean(x.trim())).map((x) => x.trim().slice(0, 120)))].slice(0, 20) }
      : {}),
  };
}

/** 单 22：旅行陈列角归一化（幂等；脏数据打错误日志并降级空数组/丢弃坏条目）。 */
export function normTravelDisplaySlots(raw: unknown): TravelDisplayEntry[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    try { console.error('模拟鱼生：homeDecor.travelDisplaySlots 数据损坏（非数组），已降级为空数组。'); } catch { /* ignore */ }
    return [];
  }
  const out: TravelDisplayEntry[] = [];
  const seenInstance = new Set<string>();
  const seenCatalog = new Set<string>();
  for (const x of raw) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) {
      try { console.error('模拟鱼生：homeDecor.travelDisplaySlots 含非法条目，已丢弃。'); } catch { /* ignore */ }
      continue;
    }
    const e = x as Partial<TravelDisplayEntry>;
    const instanceId = typeof e.instanceId === 'string' ? e.instanceId.trim() : '';
    const catalogId = typeof e.catalogId === 'string' ? e.catalogId.trim() : '';
    const name = typeof e.name === 'string' ? e.name.trim() : '';
    const city = typeof e.city === 'string' ? e.city.trim() : '';
    const charges = Math.max(0, Math.round(Number(e.charges) || 0));
    /* 单 44：雅集奖杯（hobby-comp:* / hc-*）一律隔离，绝不进旅行陈列角。 */
    if (/^(hc-|hobby-comp)/.test(instanceId) || /^(hc-|hobby-comp)/.test(catalogId) || /^(hc-|hobby-comp)/.test(String(e.tripId ?? ''))) continue;
    if (!instanceId || !catalogId || !name || charges <= 0) {
      try { console.error('模拟鱼生：homeDecor.travelDisplaySlots 条目缺关键字段，已丢弃。'); } catch { /* ignore */ }
      continue;
    }
    if (seenInstance.has(instanceId) || seenCatalog.has(catalogId)) continue;
    seenInstance.add(instanceId);
    seenCatalog.add(catalogId);
    const sc = e.stallCategory === 'craft' || e.stallCategory === 'writing' || e.stallCategory === 'photo'
      ? e.stallCategory
      : undefined;
    out.push({
      instanceId,
      catalogId,
      name,
      city: city || '兰州',
      category: typeof e.category === 'string' && e.category ? e.category : 'souvenir',
      charges,
      ...(e.nonResellable === true ? { nonResellable: true } : {}),
      ...(typeof e.tripId === 'string' && e.tripId ? { tripId: e.tripId } : {}),
      ...(typeof e.giftedPhotoId === 'string' && e.giftedPhotoId ? { giftedPhotoId: e.giftedPhotoId } : {}),
      ...(sc ? { stallCategory: sc } : {}),
    });
    if (out.length >= TRAVEL_DISPLAY_MAX_SLOTS) break;
  }
  return out;
}

export function findHomeDecorItem(
  query: string,
  extraCatalog?: readonly HomeDecorItemDef[],
): HomeDecorItemDef | null {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return null;
  const merged = extraCatalog?.length ? [...HOME_DECOR_CATALOG, ...extraCatalog] : HOME_DECOR_CATALOG;
  return merged.find((x) => x.id.toLowerCase() === q || x.name.toLowerCase() === q)
    ?? merged.find((x) => x.name.toLowerCase().includes(q))
    ?? null;
}

export interface ComputedHomePassives {
  comfortScore: number;
  comfortTitle: '温馨小窝' | '雅致居所' | '芦花塘梦想之家' | '';
  comfortTitleMoodBonus: number;
  cabinetMoodBonus: number;
  /** 客厅街坊珍藏角：居家 0–5，离家归零；与荣誉柜 bonus 分开计算。 */
  neighborCollectionBonus: number;
  /** 单 44：荣誉柜与珍藏角的专属居家被动（已按 CABINET_CAPS 封顶并并入下方总项）。 */
  cabinetCraftQualityBonus: number;
  cabinetGraceBonusHours: number;
  cabinetMoodRecoveryBonus: number;
  cabinetInspirationBonus: number;
  neighborMoodRecoveryBonus: number;
  setBonusReady: boolean;
  setBonusActive: boolean;
  decayRelief: number;
  nightDecayRelief: number;
  loadRelief: number;
  knowledgeEfficiency: number;
  craftQualityBonus: number;
  moodRecoveryBonus: number;
  foodEfficiencyBonus: number;
  cookTimeRelief: number;
  feastPriceBonus: number;
  pantryFreshnessBonus: number;
  honorSlotsUnlocked: number;
  photoWallSlotsUnlocked: number;
  petSlotsBonus: number;
  /** 单 22：旅行陈列角三类居家被动（仅严格居家生效）。 */
  travelDisplayCraftBonus: number;
  travelDisplayWritingBonus: number;
  travelDisplayPhotoBonus: number;
  travelDisplayMemoryBonus: number;
  travelDisplayCraftCount: number;
  travelDisplayWritingCount: number;
  travelDisplayPhotoCount: number;
  /** 室友共享舒适度贡献（公共 12 槽逐槽取高、平手自有，封顶 261；不削减自家摆放）。 */
  sharedComfortScore: number;
  /** 室友共享舒适度内置上限（261）。 */
  sharedComfortCap: number;
  /** 舒适度轨实际取用的室友共享家具 id 列表。 */
  sharedComfortItemIds: string[];
  /** 软被动轨实际取用的室友共享家具 id 列表。 */
  sharedPassiveItemIds: string[];
  /** 软被动轨实际取用的自家家具 id 列表。 */
  selfPassiveItemIds: string[];
  placedItems: HomeDecorItemDef[];
}

export const SHARED_COMFORT_CAP = 261;
const PUBLIC_SHARE_ROOMS = new Set<HomeRoomId>(['living_room', 'kitchen', 'bathroom', 'balcony']);

/** 是否真的拥有（或已摆放）荣誉展示柜 —— 拥有态只看存档，不受 `atHome` / 旅居归零影响。 */
export function hasOwnedHonorCabinet(decor: HomeDecorState | undefined | null): boolean {
  if (!decor) return false;
  return Boolean(decor.ownedIds?.includes('lr_cabinet_honor')
    || Object.values(decor.placed ?? {}).includes('lr_cabinet_honor'));
}

export function computeHomePassiveBonuses(
  decor: HomeDecorState | undefined,
  extraCatalog?: readonly HomeDecorItemDef[],
  opts?: { atHome?: boolean },
): ComputedHomePassives {
  const atHome = opts?.atHome !== false;
  const safe = atHome ? (decor ?? freshHomeDecor()) : freshHomeDecor();
  const merged = extraCatalog?.length ? [...HOME_DECOR_CATALOG, ...extraCatalog] : HOME_DECOR_CATALOG;
  const byId = new Map(merged.map((x) => [x.id, x]));
  const placedItems: HomeDecorItemDef[] = [];
  for (const id of Object.values(safe.placed)) {
    if (id && byId.has(id)) placedItems.push(byId.get(id)!);
  }

  let decayRelief = 0;
  let nightDecayRelief = 0;
  let loadRelief = 0;
  let knowledgeEfficiency = 0;
  let craftQualityBonus = 0;
  let moodRecoveryBonus = 0;
  let foodEfficiencyBonus = 0;
  let cookTimeRelief = 0;
  let feastPriceBonus = 0;
  let pantryFreshnessBonus = 0;
  let honorSlotsUnlocked = 0;
  let photoWallSlotsUnlocked = 0;
  let petSlotsBonus = 0;

  // 公共四区（客厅/厨房/盥洗间/阳台，严格排除卧室）室友共享快照：仅接受目录内物品。
  const sharedItems: HomeDecorItemDef[] = [];
  if (atHome && Array.isArray(safe.sharedPublicItemIds) && safe.sharedPublicItemIds.length) {
    const seenShared = new Set<string>();
    for (const rawId of safe.sharedPublicItemIds) {
      if (!rawId || typeof rawId !== 'string' || seenShared.has(rawId) || !byId.has(rawId)) continue;
      const cand = byId.get(rawId)!;
      if (!PUBLIC_SHARE_ROOMS.has(cand.room)) continue;
      seenShared.add(rawId);
      sharedItems.push(cand);
    }
  }

  // 轨 1（舒适度）：逐公共槽位取高（平手自有），室友共享贡献封顶 261，绝不削减自家摆放任何舒适度，卧室仅计自家。
  const ownComfortBySlot = new Map<string, HomeDecorItemDef>();
  let ownComfortScore = 0;
  for (const item of placedItems) {
    ownComfortScore += item.comfort;
    const key = item.room + '.' + item.slot;
    if (!ownComfortBySlot.has(key)) ownComfortBySlot.set(key, item);
    const b = item.bonuses;
    honorSlotsUnlocked = Math.max(honorSlotsUnlocked, b.honorSlots ?? 0);
    photoWallSlotsUnlocked = Math.max(photoWallSlotsUnlocked, b.photoWallSlots ?? 0);
    petSlotsBonus += b.petSlots ?? 0;
  }
  const bestSharedComfortBySlot = new Map<string, HomeDecorItemDef>();
  for (const it of sharedItems) {
    const key = it.room + '.' + it.slot;
    const prev = bestSharedComfortBySlot.get(key);
    if (!prev || it.comfort > prev.comfort) bestSharedComfortBySlot.set(key, it);
  }
  let rawSharedComfortDelta = 0;
  const sharedComfortItemIds: string[] = [];
  for (const [key, sharedIt] of bestSharedComfortBySlot) {
    const ownIt = ownComfortBySlot.get(key);
    if (ownIt && ownIt.comfort >= sharedIt.comfort) continue; // 平手/自有更高：保自家
    rawSharedComfortDelta += sharedIt.comfort - (ownIt?.comfort ?? 0);
    if (!sharedComfortItemIds.includes(sharedIt.id)) sharedComfortItemIds.push(sharedIt.id);
  }
  const sharedComfortScore = Math.min(SHARED_COMFORT_CAP, Math.max(0, rawSharedComfortDelta));
  const comfortScore = ownComfortScore + sharedComfortScore;

  // 轨 2（软被动）：10 项软数值按每槽 passiveScore 总分独立选一件（平手自有），结构槽/套装仍仅认自家。
  const passiveScore = (it: HomeDecorItemDef): number => {
    const b = it.bonuses;
    return (b.decayRelief ?? 0) + (b.nightDecayRelief ?? 0) + (b.loadRelief ?? 0) + (b.knowledgeEfficiency ?? 0)
      + (b.craftQualityBonus ?? 0) + (b.moodRecoveryBonus ?? 0) + (b.foodEfficiencyBonus ?? 0) + (b.cookTimeRelief ?? 0)
      + (b.feastPriceBonus ?? 0) + (b.pantryFreshnessBonus ?? 0);
  };
  const bestPassiveBySlot = new Map<string, { item: HomeDecorItemDef; shared: boolean }>();
  for (const it of placedItems) {
    const key = it.room + '.' + it.slot;
    if (!bestPassiveBySlot.has(key)) bestPassiveBySlot.set(key, { item: it, shared: false });
  }
  for (const it of sharedItems) {
    const key = it.room + '.' + it.slot;
    const cur = bestPassiveBySlot.get(key);
    if (!cur || passiveScore(it) > passiveScore(cur.item)) {
      bestPassiveBySlot.set(key, { item: it, shared: true });
    }
  }
  const passiveItems: HomeDecorItemDef[] = [];
  const sharedPassiveItemIds: string[] = [];
  const selfPassiveItemIds: string[] = [];
  for (const entry of bestPassiveBySlot.values()) {
    passiveItems.push(entry.item);
    if (entry.shared) {
      if (!sharedPassiveItemIds.includes(entry.item.id)) sharedPassiveItemIds.push(entry.item.id);
    } else if (!selfPassiveItemIds.includes(entry.item.id)) {
      selfPassiveItemIds.push(entry.item.id);
    }
  }

  for (const item of passiveItems) {
    const b = item.bonuses;
    decayRelief += b.decayRelief ?? 0;
    nightDecayRelief += b.nightDecayRelief ?? 0;
    loadRelief += b.loadRelief ?? 0;
    knowledgeEfficiency += b.knowledgeEfficiency ?? 0;
    craftQualityBonus += b.craftQualityBonus ?? 0;
    moodRecoveryBonus += b.moodRecoveryBonus ?? 0;
    foodEfficiencyBonus += b.foodEfficiencyBonus ?? 0;
    cookTimeRelief += b.cookTimeRelief ?? 0;
    feastPriceBonus += b.feastPriceBonus ?? 0;
    pantryFreshnessBonus += b.pantryFreshnessBonus ?? 0;
  }

  // 单 22：旅行陈列角三类居家被动（仅严格居家生效；同类最多 2 件，封顶 +10% / +10% / +8%）。
  let craftN = 0;
  let writingN = 0;
  let photoN = 0;
  if (atHome) {
    for (const e of safe.travelDisplaySlots ?? []) {
      if (e.category !== 'souvenir') continue;
      if (e.stallCategory === 'craft') craftN += 1;
      else if (e.stallCategory === 'writing') writingN += 1;
      else if (e.stallCategory === 'photo') photoN += 1;
    }
  }
  const travelDisplayCraftCount = Math.min(2, craftN);
  const travelDisplayWritingCount = Math.min(2, writingN);
  const travelDisplayPhotoCount = Math.min(2, photoN);
  const travelDisplayCraftBonus = Math.min(TRAVEL_DISPLAY_PASSIVE_CAPS.craftCozy, Math.round(travelDisplayCraftCount * 0.05 * 1000) / 1000);
  const travelDisplayWritingBonus = Math.min(TRAVEL_DISPLAY_PASSIVE_CAPS.writingKnowInspire, Math.round(travelDisplayWritingCount * 0.05 * 1000) / 1000);
  const travelDisplayPhotoBonus = Math.min(TRAVEL_DISPLAY_PASSIVE_CAPS.photoMoodRecovery, Math.round(travelDisplayPhotoCount * 0.04 * 1000) / 1000);
  const travelDisplayMemoryBonus = Math.round(travelDisplayPhotoCount * 0.05 * 1000) / 1000;
  const displayMoodRecovery = Math.round((travelDisplayCraftBonus + travelDisplayPhotoBonus) * 1000) / 1000;
  const displayKnowInspire = travelDisplayWritingBonus;

  // 全局硬上限截断（红线 7 & 3.1 节）
  decayRelief = Math.min(HOME_GLOBAL_CAPS.decayRelief, Math.round(decayRelief * 1000) / 1000);
  nightDecayRelief = Math.min(HOME_GLOBAL_CAPS.decayRelief, Math.round((decayRelief + nightDecayRelief) * 1000) / 1000);
  loadRelief = Math.min(HOME_GLOBAL_CAPS.loadRelief, Math.round(loadRelief * 1000) / 1000);
  knowledgeEfficiency = Math.min(HOME_GLOBAL_CAPS.knowledgeEfficiency, Math.round((knowledgeEfficiency + displayKnowInspire) * 1000) / 1000);
  craftQualityBonus = Math.min(HOME_GLOBAL_CAPS.craftQualityBonus, Math.round(craftQualityBonus * 1000) / 1000);

  let comfortTitle: ComputedHomePassives['comfortTitle'] = '';
  let comfortTitleMoodBonus = 0;
  if (comfortScore >= 320) {
    comfortTitle = '芦花塘梦想之家';
    comfortTitleMoodBonus = 3;
  } else if (comfortScore >= 180) {
    comfortTitle = '雅致居所';
    comfortTitleMoodBonus = 2;
  } else if (comfortScore >= 80) {
    comfortTitle = '温馨小窝';
    comfortTitleMoodBonus = 1;
  }

  /*
   * 单 44：荣誉柜 4 档分层（6 格全有效）与「满柜烟火与远方」套装；停用风物包（archived）严格不计。
   * 荣誉柜要求 honorSlotsUnlocked > 0；街坊珍藏角完全独立，只需 atHome !== false。
   */
  let entryTierMood = 0;
  let higherTierMood = 0;
  let cabCraft = 0;
  let cabGrace = 0;
  let cabRecovery = 0;
  let cabInspiration = 0;
  if (honorSlotsUnlocked > 0) {
    for (const e of safe.honorCabinet.slice(0, 6)) {
      if (e.archived) continue;
      const g = cabinetSlotGain(e);
      if (g.tier === 1) entryTierMood += g.mood; else higherTierMood += g.mood;
      cabCraft += g.craftQuality;
      cabGrace += g.graceHours;
      cabRecovery += g.moodRecovery;
      cabInspiration += g.inspiration;
    }
  }
  /* 套装「齐备」只看荣誉柜内三类实体是否齐全（离家/未摆也保留 ready），「生效」才要求居家且已摆柜。 */
  const honorSetKinds = (decor?.honorCabinet ?? []).slice(0, 6).filter((e) => !e.archived);
  const setBonusReady = honorSetKinds.some((e) => e.kind === 'trophy')
    && honorSetKinds.some((e) => e.kind === 'work_output')
    && honorSetKinds.some((e) => e.kind === 'souvenir');
  const setBonusActive = setBonusReady && atHome && honorSlotsUnlocked > 0;
  const cabinetMoodBonus = honorSlotsUnlocked > 0
    ? Math.min(CABINET_CAPS.mood, Math.min(CABINET_CAPS.entryTierMood, entryTierMood) + higherTierMood
      + (setBonusActive ? CABINET_CAPS.setMood : 0))
    : 0;
  const cabinetCraftQualityBonus = Math.min(CABINET_CAPS.craftQuality, Math.round(cabCraft * 1000) / 1000);
  const cabinetGraceBonusHours = Math.min(CABINET_CAPS.graceHours, cabGrace);
  const cabinetMoodRecoveryBonus = Math.min(CABINET_CAPS.moodRecovery, Math.round((cabRecovery
    + (setBonusActive ? CABINET_CAPS.setMoodRecovery : 0)) * 1000) / 1000);
  const cabinetInspirationBonus = Math.min(CABINET_CAPS.inspiration, Math.round((cabInspiration
    + (setBonusActive ? CABINET_CAPS.setInspiration : 0)) * 1000) / 1000);

  let neighborMood = 0;
  let neighborRecovery = 0;
  if (atHome) {
    for (const e of (safe.neighborCollection ?? []).slice(0, NEIGHBOR_COLLECTION_MAX_SLOTS)) {
      if (e.archived) continue;
      if (qualityOfCabinetEntry(e) === 'exquisite') {
        neighborMood += 2;
        neighborRecovery += 0.02;
      } else {
        neighborMood += 1;
      }
    }
  }
  const neighborCollectionBonus = Math.min(CABINET_CAPS.neighborMood, neighborMood);
  const neighborMoodRecoveryBonus = Math.min(CABINET_CAPS.neighborMoodRecovery, Math.round(neighborRecovery * 1000) / 1000);
  craftQualityBonus = Math.min(HOME_GLOBAL_CAPS.craftQualityBonus, Math.round((craftQualityBonus + cabinetCraftQualityBonus) * 1000) / 1000);

  return {
    comfortScore,
    comfortTitle,
    comfortTitleMoodBonus,
    cabinetMoodBonus,
    neighborCollectionBonus,
    cabinetCraftQualityBonus,
    cabinetGraceBonusHours,
    cabinetMoodRecoveryBonus,
    cabinetInspirationBonus,
    neighborMoodRecoveryBonus,
    setBonusReady,
    setBonusActive,
    decayRelief,
    nightDecayRelief,
    loadRelief,
    knowledgeEfficiency,
    craftQualityBonus,
    moodRecoveryBonus: Math.min(HOME_GLOBAL_CAPS.moodRecoveryBonus, Math.round((moodRecoveryBonus + displayMoodRecovery + cabinetMoodRecoveryBonus + neighborMoodRecoveryBonus) * 1000) / 1000),
    foodEfficiencyBonus: Math.min(HOME_GLOBAL_CAPS.foodEfficiencyBonus, Math.round(foodEfficiencyBonus * 1000) / 1000),
    cookTimeRelief: Math.min(HOME_GLOBAL_CAPS.cookTimeRelief, Math.round(cookTimeRelief * 1000) / 1000),
    feastPriceBonus: Math.min(HOME_GLOBAL_CAPS.feastPriceBonus, Math.round(feastPriceBonus * 1000) / 1000),
    pantryFreshnessBonus: Math.min(HOME_GLOBAL_CAPS.pantryFreshnessBonus, Math.round(pantryFreshnessBonus * 1000) / 1000),
    honorSlotsUnlocked,
    photoWallSlotsUnlocked,
    petSlotsBonus,
    travelDisplayCraftBonus,
    travelDisplayWritingBonus,
    travelDisplayPhotoBonus,
    travelDisplayMemoryBonus,
    travelDisplayCraftCount,
    travelDisplayWritingCount,
    travelDisplayPhotoCount,
    sharedComfortScore,
    sharedComfortCap: SHARED_COMFORT_CAP,
    sharedComfortItemIds,
    sharedPassiveItemIds,
    selfPassiveItemIds,
    placedItems,
  };
}

export function placeHomeItem(
  decor: HomeDecorState,
  itemId: string,
  extraCatalog?: readonly HomeDecorItemDef[],
): { ok: boolean; reason?: string; item?: HomeDecorItemDef } {
  const item = findHomeDecorItem(itemId, extraCatalog);
  if (!item) return { ok: false, reason: `未找到家居物品「${itemId}」。` };
  if (!decor.ownedIds.includes(item.id)) {
    return { ok: false, reason: `仓库里还没有「${item.name}」，需要先用自有资金置办。` };
  }
  const slotKey: `${HomeRoomId}.${HomeSlotId}` = `${item.room}.${item.slot}`;
  decor.placed[slotKey] = item.id;
  return { ok: true, item };
}
