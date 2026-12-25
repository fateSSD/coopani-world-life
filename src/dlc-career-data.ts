/**
 * 三期职业拓展 DLC 首发静态数据（纯中文、确定性）。阶段 1（专业学校）与阶段 2（执业体系）共用。
 * 经济口径：学费 / 考费 / 教材器具 / 工具全部只扣自有资金（ownCash）。
 */
import type { KnowledgeDomain } from './knowledge.ts';
import type {
  CareerSchoolTier, CareerShiftMode, CareerShiftTier, CareerToolAxis, CareerToolGroup, CareerToolTier,
} from './dlc-career-types.ts';

export type LaunchCareerMajorId = 'craft' | 'cooking' | 'writing' | 'photo';
export type ReservedCareerMajorId = 'arts' | 'social' | 'admin' | 'labor' | 'driving' | 'coding';
export type CareerMajorId = LaunchCareerMajorId | ReservedCareerMajorId;

export const CAREER_LAUNCH_MAJORS: readonly LaunchCareerMajorId[] = ['craft', 'cooking', 'writing', 'photo'];

export interface CareerShiftTemplate {
  tier: CareerShiftTier;
  mode: CareerShiftMode;
  id: string;
  name: string;
  basePay: number;
  materialCost: number;
  minutes: number;
  energyCost: number;
  fatigueGain: number;
  dutyBreakMinutes: number;
  maxOvertimeMinutes: number;
  /** 本专业工龄 / 通用工龄（每完成 1 班） */
  domainWorkdays: number;
  generalWorkdays: number;
  qualityTarget: '合格' | '良品';
  accessNote: string;
}

/**
 * 声明式专业扩展契约：二批 5 专业（arts 音乐/美术分轨、social、admin、labor、driving）
 * 与第十专业 coding（编程开发，熟练度落 dlcCareer.extraSkills）直接填表即可扩容，零改状态机与工具数。
 */
export interface CareerMajorSpec {
  id: CareerMajorId;
  label: string;
  enabledInPhase: 1 | 2 | 'reserved';
  /** 与本体 state.skills 同构；coding 未入本体 SkillDomain 前落 dlcCareer.extraSkills.coding */
  skillKey: string;
  knowledgeDomain: KnowledgeDomain;
  requiredBaseEquip?: string;
  townPayBuffKey?: string;
  certLineName: string;
  legacyJuniorDiscountCerts: readonly string[];
  tracks?: readonly ('music' | 'art')[];
  shifts: readonly CareerShiftTemplate[];
}

/* ---------------- 2.2 八档共享数值骨架（4 专业同档，杜绝跨专业套利） ---------------- */

interface ShiftSkeletonRow {
  tier: CareerShiftTier;
  mode: CareerShiftMode;
  /** 工单 id 后缀：无证两档为 `unlicensed-odd` / `unlicensed-skilled`，其余为 `${tier}-${mode}`（规格 §2.2） */
  idSuffix: string;
  basePay: number;
  materialCost: number;
  minutes: number;
  energyCost: number;
  fatigueGain: number;
  dutyBreakMinutes: number;
  maxOvertimeMinutes: number;
  domainWorkdays: number;
  generalWorkdays: number;
  qualityTarget: '合格' | '良品';
  accessNote: string;
}

const ALT_MID = '有效高级，或有效中级 + 本专业工龄 ≥60 天（替代道无高级津贴/周期奖）';

const SHIFT_SKELETON: readonly ShiftSkeletonRow[] = [
  { tier: 'unlicensed_odd', mode: 'normal', idSuffix: 'unlicensed-odd', basePay: 55, materialCost: 4, minutes: 90, energyCost: 12, fatigueGain: 8, dutyBreakMinutes: 0, maxOvertimeMinutes: 0, domainWorkdays: 0.5, generalWorkdays: 1, qualityTarget: '合格', accessNote: '无证可接' },
  { tier: 'unlicensed_skilled', mode: 'normal', idSuffix: 'unlicensed-skilled', basePay: 105, materialCost: 8, minutes: 150, energyCost: 20, fatigueGain: 8, dutyBreakMinutes: 0, maxOvertimeMinutes: 0, domainWorkdays: 0.75, generalWorkdays: 1, qualityTarget: '合格', accessNote: '通用工龄 ≥5 天，或本专业工龄 ≥3 天' },
  { tier: 'assist', mode: 'normal', idSuffix: 'assist-normal', basePay: 245, materialCost: 12, minutes: 360, energyCost: 40, fatigueGain: 10, dutyBreakMinutes: 0, maxOvertimeMinutes: 0, domainWorkdays: 1, generalWorkdays: 1, qualityTarget: '合格', accessNote: '有效初级资格（或中级宽限期按初级）且通用工龄 ≥15 天' },
  { tier: 'typical', mode: 'normal', idSuffix: 'typical-normal', basePay: 330, materialCost: 16, minutes: 420, energyCost: 48, fatigueGain: 13, dutyBreakMinutes: 0, maxOvertimeMinutes: 0, domainWorkdays: 1, generalWorkdays: 1, qualityTarget: '良品', accessNote: '有效中级（含高级宽限期），或有效初级 + 本专业工龄 ≥30 天（替代道无中级津贴/周期奖）' },
  { tier: 'typical', mode: 'duty', idSuffix: 'typical-duty', basePay: 330, materialCost: 16, minutes: 420, energyCost: 48, fatigueGain: 13, dutyBreakMinutes: 120, maxOvertimeMinutes: 120, domainWorkdays: 1, generalWorkdays: 1, qualityTarget: '良品', accessNote: '有效中级及以上（含高级宽限期；工龄替代通道不可接）' },
  { tier: 'core', mode: 'normal', idSuffix: 'core-normal', basePay: 455, materialCost: 24, minutes: 480, energyCost: 56, fatigueGain: 16, dutyBreakMinutes: 0, maxOvertimeMinutes: 0, domainWorkdays: 1, generalWorkdays: 1, qualityTarget: '良品', accessNote: ALT_MID },
  { tier: 'core', mode: 'duty', idSuffix: 'core-duty', basePay: 455, materialCost: 24, minutes: 480, energyCost: 56, fatigueGain: 16, dutyBreakMinutes: 120, maxOvertimeMinutes: 120, domainWorkdays: 1, generalWorkdays: 1, qualityTarget: '良品', accessNote: ALT_MID },
  { tier: 'core', mode: 'intense', idSuffix: 'core-intense', basePay: 650, materialCost: 34, minutes: 510, energyCost: 68, fatigueGain: 28, dutyBreakMinutes: 0, maxOvertimeMinutes: 0, domainWorkdays: 1.35, generalWorkdays: 1.35, qualityTarget: '良品', accessNote: '仅有效正式高级资格（宽限期与工龄替代道均不可接）' },
];

/** 4 专业 × 8 档纯中文工单名，顺序与八档骨架一致。 */
const SHIFT_NAMES: Record<LaunchCareerMajorId, readonly string[]> = {
  craft: ['手工备料与零活缝缀', '日常锁边与布艺修整', '简单修补与备料协助', '独立改衣与日常定制修补', '街坊缝补服务点值守', '复杂版型与成套缝纫定制', '定制工坊交付驻点值守', '限时高强度成衣赶工单'],
  cooking: ['择菜备料与基础切配', '灶台打荷与配菜出餐', '副厨热菜帮厨与备餐', '独立掌勺家常风味配餐', '社区明档档口值守掌灶', '宴席主菜研发与主厨出品', '节庆宴会后厨总控值守', '满席高峰双档连轴硬仗宴'],
  writing: ['纸质文稿录入与校字', '活动纪要整理与排版', '栏目初稿撰拟与核校', '专题软文与品牌稿独立撰稿', '融媒编辑部晚班值守审稿', '深度特稿策划与终审定稿', '大型发布全媒体文字统筹值守', '紧急专题通稿极限赶稿单'],
  photo: ['器材整理与灯光架设', '商品白底图基础修片', '活动现场副机位跟拍', '人像与探店外景独立约拍', '影楼门店接待与驻场值守', '商业画册视觉掌镜与成片精修', '品牌发布会主机位全程值守', '商业大片限时连拍赶工交付'],
};

function buildShifts(major: LaunchCareerMajorId): CareerShiftTemplate[] {
  return SHIFT_SKELETON.map(({ idSuffix, ...row }, i) => ({
    ...row,
    id: `${major}-${idSuffix}`,
    name: SHIFT_NAMES[major][i],
  }));
}

const MAJOR_BASE: Record<LaunchCareerMajorId, Pick<CareerMajorSpec, 'label' | 'skillKey' | 'knowledgeDomain' | 'requiredBaseEquip' | 'townPayBuffKey' | 'certLineName' | 'legacyJuniorDiscountCerts'>> = {
  craft: { label: '手作', skillKey: 'craft', knowledgeDomain: 'craft', requiredBaseEquip: 'sewing', townPayBuffKey: 'craft_pay_mult', certLineName: '生活缝纫执业资格', legacyJuniorDiscountCerts: ['电工证'] },
  cooking: { label: '烹饪', skillKey: 'cooking', knowledgeDomain: 'cooking', requiredBaseEquip: 'oven', townPayBuffKey: 'cooking_pay_mult', certLineName: '风味烹饪执业资格', legacyJuniorDiscountCerts: ['茶艺咖啡证', '厨师证'] },
  writing: { label: '文字', skillKey: 'writing', knowledgeDomain: 'general', requiredBaseEquip: 'computer', townPayBuffKey: 'writing_pay_mult', certLineName: '文案编校执业资格', legacyJuniorDiscountCerts: ['教师资格证'] },
  photo: { label: '影像', skillKey: 'photo', knowledgeDomain: 'art', requiredBaseEquip: 'camera', townPayBuffKey: 'photo_pay_mult', certLineName: '商业影像执业资格', legacyJuniorDiscountCerts: ['摄影证'] },
};

/** 首发已上线 4 专业；二批与 coding 仅保留类型契约（enabledInPhase: 'reserved'）。 */
export const CAREER_MAJOR_SPECS: readonly CareerMajorSpec[] = CAREER_LAUNCH_MAJORS.map((id) => ({
  id,
  enabledInPhase: 1,
  ...MAJOR_BASE[id],
  shifts: buildShifts(id),
}));

export const CAREER_MAJOR_LABEL: Record<LaunchCareerMajorId, string> = {
  craft: '手作', cooking: '烹饪', writing: '文字', photo: '影像',
};

/* ---------------- 2.1 学校四阶统一课程表（每阶 2 课时：第 1 节理论 1.2x + 第 2 节实操 0.8x） ---------------- */

export interface CareerSchoolTierSpec {
  tier: CareerSchoolTier;
  label: string;
  validDays: number;
  tuition: number;
  minutes: number;
  energyCost: number;
  skillGain: number;
  skillCap: number;
  theoryGain: number;
  theoryCap: number;
  insightGain: number;
  insightCap: number;
  gradTheoryBonus: number;
  enterSkill: number;
  enterInsight: number;
  gradSkill: number;
  gradInsight: number;
  /** 免前置插线：熟练 ≥ placementSkill 或理论 ≥ round(placementSkill × 0.6)；0 表示无需前置 */
  placementSkill: number;
  /** 毕业证永久加成（同专业取最高）：考场通过率 / 独立次品率 / 底薪 */
  diploma: { examBonus: number; defectDelta: number; basePayBonus: number };
}

export const CAREER_SCHOOL_TIER_SPECS: readonly CareerSchoolTierSpec[] = [
  { tier: 'basic', label: '启蒙级', validDays: 21, tuition: 35, minutes: 45, energyCost: 6, skillGain: 6, skillCap: 15, theoryGain: 4, theoryCap: 15, insightGain: 2, insightCap: 25, gradTheoryBonus: 2, enterSkill: 3, enterInsight: 6, gradSkill: 10, gradInsight: 10, placementSkill: 0, diploma: { examBonus: 0.02, defectDelta: 0, basePayBonus: 0 } },
  { tier: 'hobby', label: '业余级', validDays: 21, tuition: 90, minutes: 90, energyCost: 12, skillGain: 11, skillCap: 42, theoryGain: 6, theoryCap: 35, insightGain: 3, insightCap: 45, gradTheoryBonus: 2, enterSkill: 12, enterInsight: 14, gradSkill: 34, gradInsight: 22, placementSkill: 10, diploma: { examBonus: 0.05, defectDelta: -0.005, basePayBonus: 0 } },
  { tier: 'professional', label: '专业级', validDays: 30, tuition: 175, minutes: 150, energyCost: 18, skillGain: 15, skillCap: 72, theoryGain: 9, theoryCap: 65, insightGain: 4, insightCap: 70, gradTheoryBonus: 3, enterSkill: 30, enterInsight: 28, gradSkill: 62, gradInsight: 42, placementSkill: 28, diploma: { examBonus: 0.10, defectDelta: -0.012, basePayBonus: 0.02 } },
  { tier: 'research', label: '研修级', validDays: 30, tuition: 260, minutes: 180, energyCost: 24, skillGain: 18, skillCap: 95, theoryGain: 12, theoryCap: 90, insightGain: 5, insightCap: 90, gradTheoryBonus: 3, enterSkill: 60, enterInsight: 48, gradSkill: 86, gradInsight: 58, placementSkill: 58, diploma: { examBonus: 0.15, defectDelta: -0.02, basePayBonus: 0.04 } },
];

/** 学校课程名：启蒙级「{专业}启蒙班」/ 业余级「生活{专业}班」/ 专业级「专业{专业}学校」/ 研修级「{专业}高级研修院」。 */
export function careerCourseName(majorLabel: string, tier: CareerSchoolTier): string {
  switch (tier) {
    case 'basic': return `${majorLabel}启蒙班`;
    case 'hobby': return `生活${majorLabel}班`;
    case 'professional': return `专业${majorLabel}学校`;
    default: return `${majorLabel}高级研修院`;
  }
}

/* ---------------- 2.3 教材 8 册 + 实操器具 8 套 ---------------- */

export interface CareerSupplySpec {
  id: string;
  kind: 'book' | 'kit';
  major: LaunchCareerMajorId;
  level: 'base' | 'adv';
  name: string;
  price: number;
  desc: string;
}

const SUPPLY_NAMES: Record<LaunchCareerMajorId, readonly [string, string, string, string]> = {
  craft: ['《日常布艺与基础针法图解》', '《立体剪裁与高级版型工学》', '手缝针线与软尺剪裁包', '专业打版人台与锁边工具盒'],
  cooking: ['《家常刀工与火候调味入门》', '《风味化学与宴席配菜精要》', '家常菜刀与控温量勺组', '探针温度计与多口调味练习箱'],
  writing: ['《实用叙事与标点编校手册》', '《专题策划与深度采编实务》', '活页取材本与校对色笔套', '便携录音笔与双栏审校夹'],
  photo: ['《曝光构图与自然光影指南》', '《商业布光与色彩管理实录》', '折叠反光板与灰卡基础袋', '便携测光表与色卡校色套盒'],
};

const SUPPLY_DESC: Record<'book-base' | 'book-adv' | 'kit-base' | 'kit-adv', string> = {
  'book-base': '理论课理论 +2.5、熟练 +2、见识 +1；在家自习理论 +1.2（熟练不足 15 时 +1.5）',
  'book-adv': '全阶理论课加成；在家自习理论 +1.5（配进阶器具 +2.0）',
  'kit-base': '启蒙/业余实操课满配；配基础教材自习理论 +1.6、熟练 +2.0',
  'kit-adv': '全阶实操课满配；配进阶教材自习理论 +2.0',
};

export const CAREER_SUPPLIES: readonly CareerSupplySpec[] = CAREER_LAUNCH_MAJORS.flatMap((major): CareerSupplySpec[] => {
  const [bookBase, bookAdv, kitBase, kitAdv] = SUPPLY_NAMES[major];
  return [
    { id: `book-${major}-base`, kind: 'book', major, level: 'base', name: bookBase, price: 45, desc: SUPPLY_DESC['book-base'] },
    { id: `book-${major}-adv`, kind: 'book', major, level: 'adv', name: bookAdv, price: 115, desc: SUPPLY_DESC['book-adv'] },
    { id: `kit-${major}-base`, kind: 'kit', major, level: 'base', name: kitBase, price: 65, desc: SUPPLY_DESC['kit-base'] },
    { id: `kit-${major}-adv`, kind: 'kit', major, level: 'adv', name: kitAdv, price: 160, desc: SUPPLY_DESC['kit-adv'] },
  ];
});

/* ---------------- 2.4 正交专业工具 32 件 + 桥接架 ---------------- */

export interface CareerToolSpec {
  id: string;
  major: LaunchCareerMajorId;
  group: CareerToolGroup;
  axis: CareerToolAxis;
  tier: CareerToolTier;
  name: string;
  price: number;
  /** 工时倍率 / 耗精倍率 / 疲劳增量 / 精品臻品条件权重加成 / 独立次品率增量 / 精品臻品溢价倍率 */
  minutesMult: number;
  energyMult: number;
  fatigueDelta: number;
  fineWeightAdd: number;
  defectRateDelta: number;
  premiumMult: number;
}

const TOOL_AXIS_EFFECTS: Record<CareerToolAxis, Record<CareerToolTier, Omit<CareerToolSpec, 'id' | 'major' | 'group' | 'axis' | 'tier' | 'name'>>> = {
  time: {
    t1: { price: 180, minutesMult: 0.88, energyMult: 1, fatigueDelta: 2, fineWeightAdd: 0, defectRateDelta: 0, premiumMult: 1 },
    t2: { price: 420, minutesMult: 0.78, energyMult: 1, fatigueDelta: 4, fineWeightAdd: 0, defectRateDelta: 0, premiumMult: 1 },
  },
  effort: {
    t1: { price: 180, minutesMult: 1.10, energyMult: 0.85, fatigueDelta: -3, fineWeightAdd: 0, defectRateDelta: 0, premiumMult: 1 },
    t2: { price: 420, minutesMult: 1.16, energyMult: 0.75, fatigueDelta: -5, fineWeightAdd: 0, defectRateDelta: 0, premiumMult: 1 },
  },
  quality: {
    t1: { price: 180, minutesMult: 1, energyMult: 1, fatigueDelta: 0, fineWeightAdd: 0.14, defectRateDelta: 0.008, premiumMult: 1 },
    t2: { price: 420, minutesMult: 1, energyMult: 1, fatigueDelta: 0, fineWeightAdd: 0.24, defectRateDelta: 0.015, premiumMult: 1 },
  },
  stability: {
    t1: { price: 180, minutesMult: 1, energyMult: 1, fatigueDelta: 0, fineWeightAdd: 0, defectRateDelta: -0.02, premiumMult: 0.94 },
    t2: { price: 420, minutesMult: 1, energyMult: 1, fatigueDelta: 0, fineWeightAdd: 0, defectRateDelta: -0.035, premiumMult: 0.90 },
  },
};

const TOOL_AXIS_GROUP: Record<CareerToolAxis, CareerToolGroup> = { time: 'efficiency', effort: 'efficiency', quality: 'quality_ctrl', stability: 'quality_ctrl' };

/** [专业][省时t1, 省时t2, 省力t1, 省力t2, 质量t1, 质量t2, 稳定t1, 稳定t2] */
const TOOL_NAMES: Record<LaunchCareerMajorId, readonly string[]> = {
  craft: ['快捷电动剪布剪', '高速双线锁边机头', '护腕防滑顶针垫', '电动助力压脚踏板', '精钢微齿花边剪', '高定精纺暗缝压脚组', '激光辅助走线定位尺', '恒张力防断线导向器'],
  cooking: ['多槽快切备料器', '商用猛火双头预热架', '轻量化防烫颠锅柄', '智能恒温自动翻炒臂', '手工铸铁收汁小锅', '分子低温慢煮恒温棒', '电子定时防糊报警器', '红外油温与火候稳控仪'],
  writing: ['速记快捷键宏垫', '离线语音速录转录器', '静音低阻人体工学键托', '护眼墨水屏长文副屏', '分类典故与辞章检索卡', '深度田野资料离线词库', '离线错敏字逐句核检器', '事实引用与口径双校仪'],
  photo: ['快装滑轨云台板', '双卡高速联机导入盒', '减压宽肩相机背带', '轻型碳纤独脚承重架', '便携柔光定焦滤镜组', '大光圈电影感定焦镜片', '便携水平防抖三脚架', '三轴稳像防抖云台手柄'],
};

const TOOL_ORDER: readonly (readonly [CareerToolAxis, CareerToolTier])[] = [
  ['time', 't1'], ['time', 't2'], ['effort', 't1'], ['effort', 't2'], ['quality', 't1'], ['quality', 't2'], ['stability', 't1'], ['stability', 't2'],
];

export const CAREER_TOOLS: readonly CareerToolSpec[] = CAREER_LAUNCH_MAJORS.flatMap((major) => TOOL_ORDER.map(([axis, tier], i): CareerToolSpec => ({
  id: `tool-${major}-${axis}-${tier}`,
  major,
  group: TOOL_AXIS_GROUP[axis],
  axis,
  tier,
  name: TOOL_NAMES[major][i],
  ...TOOL_AXIS_EFFECTS[axis][tier],
})));

/** 通用跨专业桥接架：全专业共享解锁「1 效率 + 1 品控」双正交槽位。 */
export const CAREER_TOOL_BRIDGE = {
  id: 'tool-bridge',
  name: '便携工具桥接架',
  price: 380,
} as const;

/* ---------------- 2.5 现网 18 张旧证 → 首发专业初级半价优待映射 ---------------- */

/** 同专业持多张映射旧证只触发 1 次、不叠加；健康证（¥80）等其余 13 张绝不映射（防 ¥80 抵 ¥150 的套利）。 */
export const CAREER_LEGACY_JUNIOR_DISCOUNT: Readonly<Record<LaunchCareerMajorId, readonly string[]>> = {
  craft: ['电工证'],
  cooking: ['茶艺咖啡证', '厨师证'],
  writing: ['教师资格证'],
  photo: ['摄影证'],
};

export const CAREER_LEGACY_UNMAPPED_CERTS: readonly string[] = [
  '健康证', '护工证', '园艺花艺证', '驾照', '导游证', '社工证', '护士执业证', '会计证', '执业医师证', '音乐执业证', '美术执业证', '私用飞行执照', '商用飞行执照',
];

/* ---------------- 2.6 每日兼职板 16 项模板池 ---------------- */

export interface CareerPartTimeTemplate {
  id: string;
  name: string;
  major: LaunchCareerMajorId | null;
  pay: number;
  minutes: number;
  energyCost: number;
  fatigueGain: number;
}

export const CAREER_PART_TIME_TEMPLATES: readonly CareerPartTimeTemplate[] = [
  { id: 'pt-craft-hem', name: '裁缝铺急改裤脚', major: 'craft', pay: 68, minutes: 75, energyCost: 12, fatigueGain: 5 },
  { id: 'pt-craft-button', name: '干洗店钉扣换拉链', major: 'craft', pay: 62, minutes: 60, energyCost: 10, fatigueGain: 5 },
  { id: 'pt-craft-pack', name: '市集手作礼盒打结', major: 'craft', pay: 82, minutes: 95, energyCost: 15, fatigueGain: 6 },
  { id: 'pt-cooking-prep', name: '早餐铺熬粥拌小菜', major: 'cooking', pay: 66, minutes: 70, energyCost: 12, fatigueGain: 5 },
  { id: 'pt-cooking-box', name: '盒饭店午市分装打包', major: 'cooking', pay: 78, minutes: 90, energyCost: 15, fatigueGain: 6 },
  { id: 'pt-cooking-tea', name: '茶水间试饮调茶帮手', major: 'cooking', pay: 88, minutes: 105, energyCost: 16, fatigueGain: 7 },
  { id: 'pt-writing-proof', name: '社区小报错字二校', major: 'writing', pay: 64, minutes: 65, energyCost: 11, fatigueGain: 5 },
  { id: 'pt-writing-card', name: '展馆展签文案润色', major: 'writing', pay: 80, minutes: 90, energyCost: 14, fatigueGain: 6 },
  { id: 'pt-writing-minutes', name: '街区议事录音整理', major: 'writing', pay: 92, minutes: 115, energyCost: 17, fatigueGain: 8 },
  { id: 'pt-photo-id', name: '照相馆证件照精修', major: 'photo', pay: 70, minutes: 75, energyCost: 12, fatigueGain: 5 },
  { id: 'pt-photo-menu', name: '小馆新菜菜单拍图', major: 'photo', pay: 85, minutes: 100, energyCost: 16, fatigueGain: 7 },
  { id: 'pt-photo-sort', name: '婚礼底片初筛归档', major: 'photo', pay: 95, minutes: 120, energyCost: 18, fatigueGain: 8 },
  { id: 'pt-general-shelf', name: '便利店夜架理货盘点', major: null, pay: 58, minutes: 60, energyCost: 10, fatigueGain: 0 },
  { id: 'pt-general-ticket', name: '展演入口检票引座', major: null, pay: 72, minutes: 85, energyCost: 13, fatigueGain: 0 },
  { id: 'pt-general-parcel', name: '社区代收点高峰递件', major: null, pay: 76, minutes: 90, energyCost: 14, fatigueGain: 0 },
  { id: 'pt-general-survey', name: '商圈客流问卷走访', major: null, pay: 86, minutes: 110, energyCost: 16, fatigueGain: 0 },
];
