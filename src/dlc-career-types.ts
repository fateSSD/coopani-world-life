/**
 * 三期职业拓展 DLC（职业学院）共享类型与归一化底座。
 *
 * 开关由配置 `dlcCareerAcademyEnabled`（默认 false）控制；关闭态存档不写入本结构
 * （首次动作时由 `ensureDlcCareerState` 懒创建），老档缺省保持 undefined。
 * 本文件仅依赖静态数据表取课程名，被 `state.ts` / `dlc-career-data.ts`（仅类型）/ `dlc-career-school.ts` 共用。
 */
import type { KnowledgeDomain } from './knowledge.ts';
import type { BusyLease } from './dlc-companion.ts';
import type { ShiftPay } from './jobs.ts';
import { CAREER_MAJOR_LABEL, CAREER_MAJOR_SPECS, CAREER_SCHOOL_TIER_SPECS, careerCourseName } from './dlc-career-data.ts';

export type CareerSchoolTier = 'basic' | 'hobby' | 'professional' | 'research';
export type CareerCertLevel = 'junior' | 'mid' | 'senior';
export type CareerCertStatus = 'formal' | 'grace' | 'unlicensed';
export type CareerShiftTier = 'unlicensed_odd' | 'unlicensed_skilled' | 'assist' | 'typical' | 'core';
export type CareerShiftMode = 'normal' | 'duty' | 'intense';
export type CareerQualityGrade = 'defect' | 'qualified' | 'good' | 'fine' | 'masterpiece';
export type CareerToolGroup = 'efficiency' | 'quality_ctrl';
export type CareerToolAxis = 'time' | 'effort' | 'quality' | 'stability';
export type CareerToolTier = 't1' | 't2';
export type CareerIdentity = 'unlicensed' | 'intern' | 'skilled' | 'expert';

export const CAREER_SCHOOL_TIERS: readonly CareerSchoolTier[] = ['basic', 'hobby', 'professional', 'research'];

export interface CareerSchoolEnrollment {
  enrollmentId: string;
  major: string;
  tier: CareerSchoolTier;
  track?: 'music' | 'art';
  lessonsDone: number;               // 0..2（第 1 节理论，第 2 节实操）
  enrolledAtMs: number;
  expiresAtMs: number;               // 启蒙/业余 21d，专业/研修 30d
  viaPlacement: boolean;             // 是否高熟手免前置插班
}

export interface CareerActiveClass {
  enrollmentId: string;
  major: string;
  tier: CareerSchoolTier;
  lessonIndex: 1 | 2;                // 1=理论，2=实操
  startedAtMs: number;
  endsAtMs: number;
  startedDay: string;                // YYYY-MM-DD，跨午夜归属开工日
}

export interface CareerActiveSchoolExam {
  kind: 'placement' | 'graduation';
  major: string;
  tier: CareerSchoolTier;
  enrollmentId?: string;
  startedAtMs: number;
  endsAtMs: number;
  startedDay: string;
  passChance: number;                // 35..95，开考即锁定
}

export interface CareerSchoolState {
  enrollments: CareerSchoolEnrollment[];          // 上限 2 门同时在读
  diplomas: Partial<Record<string, CareerSchoolTier[]>>; // 每专业已获毕业证阶梯列表（去重保序）
  /** 插班考通过记录：该阶梯免前置报名（与付费报名解耦） */
  placementPassed?: Partial<Record<string, CareerSchoolTier[]>>;
  ownedSupplies: string[];                        // 已购 book-* / kit-* id（去重）
  selfStudyToday: {
    dateKey: string;
    counts: Record<string, number>;               // bookId -> 今日已读次数（上限 2）
  };
  lessonsAttendedToday: {
    dateKey: string;
    count: number;                                // 每日最多 2 节
  };
  activeClass: CareerActiveClass | null;
  activeSchoolExam: CareerActiveSchoolExam | null;
}

/** 严格 3 态执业资格记录（formal / grace / unlicensed） */
export interface CareerCertRecord {
  status: CareerCertStatus;
  level: CareerCertLevel | null;                  // unlicensed 时为 null
  obtainedAtMs: number;
  expiresAtMs: number;                            // formal: 初/中 30d, 高 45d; grace: 7d; unlicensed: 0
  retakesLeft: number;                            // 仅 grace 态为 0..2
  warnedForExpiryMs?: number;                     // 到期前 3 天防重提醒戳
}

export interface CareerActiveExam {
  examId: string;
  major: string;
  level: CareerCertLevel;
  examKind: 'initial' | 'renew' | 'retake';
  startedAtMs: number;
  endsAtMs: number;
  startedDay: string;                             // 跨午夜严格归属开考本地日
  passChance: number;                             // 35..96，开考锁定
  paidFee: number;
  usedLegacyDiscount: boolean;
}

export interface CareerActiveShift {
  shiftInstanceId: string;
  major: string;
  shiftId: string;
  tier: CareerShiftTier;
  mode: CareerShiftMode;
  phase: 'working' | 'duty_break' | 'overtime';
  startedAtMs: number;
  baseEndsAtMs: number;                           // 基础班完工时间
  dutyBreakEndsAtMs?: number;                     // 值守工间 120m 截止
  overtimeStartedAtMs?: number;
  overtimeEndsAtMs?: number;
  overtimeMinutesPlanned?: number;                // 60..120
  startedDay: string;                             // 跨午夜严格归属开工本地日
  lockedCertLevel: CareerCertLevel | null;
  lockedCertStatus: CareerCertStatus;
  lockedIdentity: CareerIdentity;
  viaExperienceAlt: boolean;                      // 是否走工龄替代通道（不发中/高级津贴与周期奖）
  equippedToolIds: string[];                     // 开班锁定工具快照
  materialPaid: number;                           // 已垫资 ownCash（<30m 取消全退）
  effectiveMinutes: number;                       // 工具修正后基础工时
  effectiveEnergyCost: number;                    // 开工实扣，不含自然衰减
  effectiveFatigueGain: number;                   // 工具修正后疲劳增量
  townPayMultSnapshot: number;                    // 开班锁定城邦倍率
  /** 开班前的本体 job.lastAt；不满 30 分钟取消时据此还原当日出工名额 */
  prevLastAt?: string;
  /** 开班时的本专业疲劳（折薪与次品率按开工时锁定） */
  startFatigue?: number;
  /** 旧单没有锁价，沿用调整前底薪，不追补熟练工资。 */
  lockedBasePay?: number;
  startSkill?: number;
  startDiploma?: number;
  overtimeStartFatigue?: number;
}

export interface CareerToolsState {
  starterDiscountUsed?: boolean;                  // 首件基础工具优惠，跨专业共用
  bridgeOwned: boolean;                           // 便携工具桥接架（¥380 一次性跨专业通用）
  ownedIds: string[];                             // 已购 tool-* id 列表（去重，升 t2 保留 t1）
  equippedByMajor: Partial<Record<string, string[]>>; // 每专业当前装备（无桥接 <=1，有桥接 <=2 且效率/品控各最多 1）
}

export interface CareerLeaveState {
  monthKey: string;                               // YYYY-MM
  usedTotal: number;                              // 全专业自然月累计已休（硬顶 5）
  usedByMajor: Partial<Record<string, number>>;   // 跨专业冻结配额与已用记录
  leaveDays: string[];                            // 已休日期 YYYY-MM-DD（保留最近 40 天，用于当日与兼职/正式班互斥）
  activeMajorKey?: string;                        // 当前归属专业
}

export interface CareerPartTimeState {
  dateKey: string;
  completedIds: string[];                         // 当日已完成兼职 offerId
  activeOffer: {
    offerId: string;
    name: string;
    major: string | null;
    pay: number;
    minutes: number;
    energyCost: number;
    fatigueGain: number;
    startedAtMs: number;
    endsAtMs: number;
    startedDay: string;
  } | null;
}

export interface CareerShiftHistoryItem {
  id: string;
  dateKey: string;
  major: string;
  shiftId: string;
  shiftName: string;
  mode: CareerShiftMode;
  endMode: 'finish' | 'cancel';
  grade: CareerQualityGrade | null;
  /** 仅新结清的完整基础班有此拆分，历史工资单和早退不重算。 */
  wage?: ShiftPay;
  basePay: number;
  skillBonus?: number;
  extraBonus: number;                              // 城邦+毕业证折半封顶池增量
  allowance: number;
  overtimePay: number;
  cycleBonus: number;
  materialCost: number;
  netPay: number;
  settledAtMs: number;
}

export interface DlcCareerState {
  version: 1;
  /** 关闭 DLC3 开关时记录停机时刻；重开时所有学籍/证书 expiresAtMs 整体顺延 nowMs - pausedAtMs */
  pausedAtMs: number | null;
  school: CareerSchoolState;
  /** 三账工龄：general 读/写本体 state.job.days；此处记录分专业与兼职独立账本 */
  domainWorkdays: Partial<Record<string, number>>;
  partTimeWorkdays: number;
  /** 每专业当月正式班完工数（按 YYYY-MM 切月清空） */
  monthlyFormalShifts: {
    monthKey: string;
    byMajor: Partial<Record<string, number>>;
  };
  certs: Partial<Record<string, CareerCertRecord>>;
  fatigue: {
    byMajor: Partial<Record<string, number>>;     // 0..100
    lastDecayDay: string;                         // YYYY-MM-DD（最多补扣 7 天 × 15）
  };
  cycleCountByMajor: Partial<Record<string, number>>; // 0..4，满 5 班发周期奖并归零
  activeExam: CareerActiveExam | null;
  activeShift: CareerActiveShift | null;
  tools: CareerToolsState;
  leave: CareerLeaveState;
  partTime: CareerPartTimeState;
  /** 受控成长写回本体幂等单据队列（上限 200 条 FIFO） */
  appliedGrowthIds: string[];
  /** 阶段 2：考场考位「已用」记录（`${major}-${level}` -> 开考本地日；跨午夜归属开考日，不占次日考位） */
  examDayUsed?: Record<string, string>;
  /** 阶段 2：已用掉旧证半价优待的专业（每专业仅首次初级考试触发 1 次） */
  legacyJuniorDiscountMajors?: string[];
  /** 预留第十专业 coding 等未入本体 SkillDomain 的熟练度（0..100） */
  extraSkills?: Partial<Record<string, number>>;
  history: CareerShiftHistoryItem[];              // 保留最近 30 条供面板只读展示
}

/** 三期占用的忙占租约 kind 前缀（关闭开关时据此安全释放，杜绝永久卡忙）。 */
export const CAREER_LEASE_KIND_PREFIX = 'dlc_career_';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 本地自然日 YYYY-MM-DD（与本体 localDateKey 同口径）。 */
export function careerDayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function freshDlcCareerState(nowMs: number): DlcCareerState {
  return {
    version: 1,
    pausedAtMs: null,
    school: {
      enrollments: [],
      diplomas: {},
      ownedSupplies: [],
      selfStudyToday: { dateKey: '', counts: {} },
      lessonsAttendedToday: { dateKey: '', count: 0 },
      activeClass: null,
      activeSchoolExam: null,
    },
    domainWorkdays: {},
    partTimeWorkdays: 0,
    monthlyFormalShifts: { monthKey: '', byMajor: {} },
    certs: {},
    fatigue: { byMajor: {}, lastDecayDay: careerDayKey(nowMs) },
    cycleCountByMajor: {},
    activeExam: null,
    activeShift: null,
    tools: { bridgeOwned: false, ownedIds: [], equippedByMajor: {} },
    leave: { monthKey: '', usedTotal: 0, usedByMajor: {}, leaveDays: [] },
    partTime: { dateKey: '', completedIds: [], activeOffer: null },
    appliedGrowthIds: [],
    history: [],
  };
}

/** 懒创建：仅在开关开启且确实要写入时调用，关闭态老档保持 undefined。 */
export function ensureDlcCareerState<T extends { dlcCareer?: DlcCareerState }>(state: T, nowMs: number): DlcCareerState {
  return (state.dlcCareer ??= normDlcCareerState(undefined, nowMs) ?? freshDlcCareerState(nowMs));
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function num(v: unknown, fallback: number, min: number, max: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function int(v: unknown, fallback: number, min: number, max: number): number {
  return Math.round(num(v, fallback, min, max));
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function strArr(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const x of raw) {
    if (typeof x !== 'string') continue;
    const s = x.trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

function numMap(raw: unknown, min: number, max: number, asInt = false, digits = 2): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isPlainObject(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (!k || !Number.isFinite(Number(v))) continue;
    const n = Math.min(max, Math.max(min, Number(v)));
    out[k] = asInt ? Math.round(n) : Math.round(n * 10 ** digits) / 10 ** digits;
  }
  return out;
}

function tierOf(v: unknown): CareerSchoolTier | null {
  return CAREER_SCHOOL_TIERS.includes(v as CareerSchoolTier) ? (v as CareerSchoolTier) : null;
}

function normEnrollment(raw: unknown): CareerSchoolEnrollment | null {
  if (!isPlainObject(raw)) return null;
  const tier = tierOf(raw.tier);
  const enrollmentId = typeof raw.enrollmentId === 'string' ? raw.enrollmentId.trim() : '';
  const major = typeof raw.major === 'string' ? raw.major.trim() : '';
  const enrolledAtMs = Number(raw.enrolledAtMs);
  const expiresAtMs = Number(raw.expiresAtMs);
  if (!tier || !enrollmentId || !major || !Number.isFinite(enrolledAtMs) || !Number.isFinite(expiresAtMs)) return null;
  const track = raw.track === 'music' || raw.track === 'art' ? raw.track : undefined;
  return {
    enrollmentId,
    major,
    tier,
    ...(track ? { track } : {}),
    lessonsDone: int(raw.lessonsDone, 0, 0, 2),
    enrolledAtMs: Math.max(0, Math.round(enrolledAtMs)),
    expiresAtMs: Math.max(0, Math.round(expiresAtMs)),
    viaPlacement: raw.viaPlacement === true,
  };
}

/** 最多保留 2 门；未过期的在读学籍优先保留，过期学籍只在不挤占在读名额时才留着（到点结算 / 顺延用）。 */
function normEnrollments(raw: unknown, nowMs: number): CareerSchoolEnrollment[] {
  const all = (Array.isArray(raw) ? raw : []).map(normEnrollment).filter((x): x is CareerSchoolEnrollment => Boolean(x));
  return [...all.filter((e) => e.expiresAtMs <= nowMs), ...all.filter((e) => e.expiresAtMs > nowMs)].slice(-2);
}

function normDiplomaTiers(raw: unknown): Partial<Record<string, CareerSchoolTier[]>> {
  const out: Partial<Record<string, CareerSchoolTier[]>> = {};
  if (!isPlainObject(raw)) return out;
  for (const [major, list] of Object.entries(raw)) {
    if (!major || !Array.isArray(list)) continue;
    const tiers = list.map(tierOf).filter((t): t is CareerSchoolTier => Boolean(t));
    const dedup = [...new Set(tiers)].sort((a, b) => CAREER_SCHOOL_TIERS.indexOf(a) - CAREER_SCHOOL_TIERS.indexOf(b));
    if (dedup.length) out[major] = dedup;
  }
  return out;
}

function normActiveClass(raw: unknown): CareerActiveClass | null {
  if (!isPlainObject(raw)) return null;
  const tier = tierOf(raw.tier);
  const startedAtMs = Number(raw.startedAtMs);
  const endsAtMs = Number(raw.endsAtMs);
  if (!tier || typeof raw.enrollmentId !== 'string' || typeof raw.major !== 'string'
    || !Number.isFinite(startedAtMs) || !Number.isFinite(endsAtMs)) return null;
  return {
    enrollmentId: raw.enrollmentId,
    major: raw.major,
    tier,
    lessonIndex: raw.lessonIndex === 2 ? 2 : 1,
    startedAtMs,
    endsAtMs,
    startedDay: typeof raw.startedDay === 'string' ? raw.startedDay.slice(0, 10) : careerDayKey(startedAtMs),
  };
}

function normActiveSchoolExam(raw: unknown): CareerActiveSchoolExam | null {
  if (!isPlainObject(raw)) return null;
  const tier = tierOf(raw.tier);
  const startedAtMs = Number(raw.startedAtMs);
  const endsAtMs = Number(raw.endsAtMs);
  if (!tier || raw.kind !== 'placement' && raw.kind !== 'graduation' || typeof raw.major !== 'string'
    || !Number.isFinite(startedAtMs) || !Number.isFinite(endsAtMs)) return null;
  return {
    kind: raw.kind,
    major: raw.major,
    tier,
    ...(typeof raw.enrollmentId === 'string' && raw.enrollmentId ? { enrollmentId: raw.enrollmentId } : {}),
    startedAtMs,
    endsAtMs,
    startedDay: typeof raw.startedDay === 'string' ? raw.startedDay.slice(0, 10) : careerDayKey(startedAtMs),
    passChance: num(raw.passChance, 35, 35, 95),
  };
}

function normCerts(raw: unknown): Partial<Record<string, CareerCertRecord>> {
  const out: Partial<Record<string, CareerCertRecord>> = {};
  if (!isPlainObject(raw)) return out;
  for (const [major, v] of Object.entries(raw)) {
    if (!major || !isPlainObject(v)) continue;
    const status: CareerCertStatus = v.status === 'formal' || v.status === 'grace' ? v.status : 'unlicensed';
    const level: CareerCertLevel | null = status === 'unlicensed' || !(v.level === 'junior' || v.level === 'mid' || v.level === 'senior')
      ? null
      : v.level;
    const obtainedAtMs = Number(v.obtainedAtMs);
    const expiresAtMs = Number(v.expiresAtMs);
    out[major] = {
      status,
      level,
      obtainedAtMs: Number.isFinite(obtainedAtMs) ? Math.max(0, Math.round(obtainedAtMs)) : 0,
      expiresAtMs: status === 'unlicensed' ? 0 : Number.isFinite(expiresAtMs) ? Math.max(0, Math.round(expiresAtMs)) : 0,
      retakesLeft: int(v.retakesLeft, 0, 0, 2),
      ...(Number.isFinite(Number(v.warnedForExpiryMs)) ? { warnedForExpiryMs: Math.max(0, Math.round(Number(v.warnedForExpiryMs))) } : {}),
    };
  }
  return out;
}

function normTools(raw: unknown): CareerToolsState {
  const out: CareerToolsState = { bridgeOwned: false, ownedIds: [], equippedByMajor: {} };
  if (!isPlainObject(raw)) return out;
  out.bridgeOwned = raw.bridgeOwned === true;
  out.ownedIds = strArr(raw.ownedIds);
  // 已购专业工具的旧档不补发；卸下、清空持有列表也不返还资格。
  if (raw.starterDiscountUsed === true || out.ownedIds.length) out.starterDiscountUsed = true;
  const equipped = isPlainObject(raw.equippedByMajor) ? raw.equippedByMajor : {};
  for (const [major, list] of Object.entries(equipped)) {
    let ids = strArr(list).filter((id) => out.ownedIds.includes(id));
    if (!out.bridgeOwned) ids = ids.slice(0, 1);
    else {
      // 有桥接架：效率组（省时/省力）与品控组（质量/稳定）各最多 1 件
      const groupOf = (id: string): string => (/-(time|effort)-t\d$/.test(id) ? 'eff' : 'qc');
      ids = ids.filter((id, i) => !ids.slice(0, i).some((x) => groupOf(x) === groupOf(id)));
    }
    if (ids.length) out.equippedByMajor[major] = ids;
  }
  return out;
}

/**
 * 归一化 + 异常值钳制。老档缺省（undefined / null / 非纯对象）返回 undefined —— 关闭态零污染存档。
 */
export function normDlcCareerState(raw: unknown, nowMs: number): DlcCareerState | undefined {
  if (!isPlainObject(raw)) return undefined;
  const base = freshDlcCareerState(nowMs);
  const schoolRaw = isPlainObject(raw.school) ? raw.school : {};
  const fatigueRaw = isPlainObject(raw.fatigue) ? raw.fatigue : {};
  const monthlyRaw = isPlainObject(raw.monthlyFormalShifts) ? raw.monthlyFormalShifts : {};
  const leaveRaw = isPlainObject(raw.leave) ? raw.leave : {};
  const ptRaw = isPlainObject(raw.partTime) ? raw.partTime : {};
  const selfStudy = isPlainObject(schoolRaw.selfStudyToday) ? schoolRaw.selfStudyToday : {};
  const lessons = isPlainObject(schoolRaw.lessonsAttendedToday) ? schoolRaw.lessonsAttendedToday : {};
  const pausedRaw = Number(raw.pausedAtMs);
  return {
    version: 1,
    pausedAtMs: raw.pausedAtMs === null || raw.pausedAtMs === undefined || !Number.isFinite(pausedRaw) ? null : Math.max(0, Math.round(pausedRaw)),
    school: {
      enrollments: normEnrollments(schoolRaw.enrollments, nowMs),
      diplomas: normDiplomaTiers(schoolRaw.diplomas),
      ...(isPlainObject(schoolRaw.placementPassed) && Object.keys(schoolRaw.placementPassed).length
        ? { placementPassed: normDiplomaTiers(schoolRaw.placementPassed) } : {}),
      ownedSupplies: strArr(schoolRaw.ownedSupplies),
      selfStudyToday: {
        dateKey: typeof selfStudy.dateKey === 'string' ? selfStudy.dateKey.slice(0, 10) : '',
        counts: numMap(selfStudy.counts, 0, 2, true),
      },
      lessonsAttendedToday: {
        dateKey: typeof lessons.dateKey === 'string' ? lessons.dateKey.slice(0, 10) : '',
        count: int(lessons.count, 0, 0, 2),
      },
      activeClass: normActiveClass(schoolRaw.activeClass),
      activeSchoolExam: normActiveSchoolExam(schoolRaw.activeSchoolExam),
    },
    domainWorkdays: numMap(raw.domainWorkdays, 0, 1e9, false, 2),
    partTimeWorkdays: round2(num(raw.partTimeWorkdays, 0, 0, 1e9)),
    history: (Array.isArray(raw.history) ? raw.history : []).filter(isPlainObject).slice(-30) as unknown as CareerShiftHistoryItem[],
    certs: normCerts(raw.certs),
    fatigue: {
      byMajor: numMap(fatigueRaw.byMajor, 0, 100, false, 2),
      lastDecayDay: typeof fatigueRaw.lastDecayDay === 'string' ? fatigueRaw.lastDecayDay.slice(0, 10) : base.fatigue.lastDecayDay,
    },
    cycleCountByMajor: numMap(raw.cycleCountByMajor, 0, 4, true),
    activeExam: isPlainObject(raw.activeExam) ? raw.activeExam as unknown as CareerActiveExam : null,
    activeShift: isPlainObject(raw.activeShift) ? raw.activeShift as unknown as CareerActiveShift : null,
    tools: normTools(raw.tools),
    leave: {
      monthKey: typeof leaveRaw.monthKey === 'string' ? leaveRaw.monthKey.slice(0, 7) : '',
      usedTotal: int(leaveRaw.usedTotal, 0, 0, 5),
      usedByMajor: numMap(leaveRaw.usedByMajor, 0, 5, true),
      leaveDays: strArr(leaveRaw.leaveDays).slice(-40),
      ...(typeof leaveRaw.activeMajorKey === 'string' && leaveRaw.activeMajorKey ? { activeMajorKey: leaveRaw.activeMajorKey } : {}),
    },
    partTime: {
      dateKey: typeof ptRaw.dateKey === 'string' ? ptRaw.dateKey.slice(0, 10) : '',
      completedIds: strArr(ptRaw.completedIds),
      activeOffer: isPlainObject(ptRaw.activeOffer) ? ptRaw.activeOffer as CareerPartTimeState['activeOffer'] : null,
    },
    appliedGrowthIds: strArr(raw.appliedGrowthIds).slice(-200),
    ...(isPlainObject(raw.examDayUsed) ? { examDayUsed: Object.fromEntries(Object.entries(raw.examDayUsed).filter(([, d]) => typeof d === 'string')) as Record<string, string> } : {}),
    ...(Array.isArray(raw.legacyJuniorDiscountMajors) ? { legacyJuniorDiscountMajors: strArr(raw.legacyJuniorDiscountMajors) } : {}),
    monthlyFormalShifts: {
      monthKey: typeof monthlyRaw.monthKey === 'string' ? monthlyRaw.monthKey.slice(0, 7) : '',
      byMajor: numMap(monthlyRaw.byMajor, 0, 1e9),
    },
    ...(isPlainObject(raw.extraSkills) && Object.keys(raw.extraSkills).length ? { extraSkills: numMap(raw.extraSkills, 0, 100, false, 2) } : {}),
  };
}

/**
 * 关停保档：开关 true→false 时记录停机时刻；在读课程/考试仅冻结计时，重开按停机时长顺延。
 * 防卡死：关停时只释放三期自己登记的忙占租约（dlc_career_ 前缀）；别的模块（如二期爱好外出）的租约不动。
 */
export function pauseDlcCareerTimers(state: { busyLease?: BusyLease | null; dlcCareer?: DlcCareerState }, nowMs: number): boolean {
  const c = state.dlcCareer;
  if (!c || c.pausedAtMs !== null) return false;
  c.pausedAtMs = nowMs;
  const lease = state.busyLease;
  if (lease && String(lease.kind).startsWith(CAREER_LEASE_KIND_PREFIX)) state.busyLease = null;
  return true;
}

/**
 * 重开顺延：学籍、证书与进行中课程/考试的到期时刻整体 += 停机时长，并重置疲劳衰减日，避免重开瞬间误扣离线天数。
 * 关停时被释放的课程 / 学校考试租约，若顺延后仍未结束且当前没有别的租约，则补回，保证重开后继续独占。
 */
export function resumeDlcCareerTimers(state: { busyLease?: BusyLease | null; dlcCareer?: DlcCareerState }, nowMs: number): boolean {
  const c = state.dlcCareer;
  if (!c || c.pausedAtMs === null) return false;
  const delta = Math.max(0, nowMs - c.pausedAtMs);
  c.pausedAtMs = null;
  if (delta > 0) {
    for (const e of c.school.enrollments) e.expiresAtMs += delta;
    for (const e of Object.values(c.certs)) {
      if (!e || e.status === 'unlicensed') continue;
      e.expiresAtMs += delta;
      // 到期提醒的已提醒时刻随停表一起顺延，重开不会立刻重复提醒
      if (e.warnedForExpiryMs !== undefined) e.warnedForExpiryMs += delta;
    }
    if (c.school.activeClass) {
      c.school.activeClass.endsAtMs += delta;
      c.school.activeClass.startedAtMs += delta;
    }
    if (c.school.activeSchoolExam) {
      c.school.activeSchoolExam.endsAtMs += delta;
      c.school.activeSchoolExam.startedAtMs += delta;
    }
    // 阶段 2：进行中的执照考试 / 正式班 / 兼职同样停表顺延（起始时刻一并顺延，早退进度按真实工作时长算）
    if (c.activeExam) {
      c.activeExam.endsAtMs += delta;
      c.activeExam.startedAtMs += delta;
    }
    const shift = c.activeShift;
    if (shift) {
      shift.startedAtMs += delta;
      shift.baseEndsAtMs += delta;
      if (shift.dutyBreakEndsAtMs !== undefined) shift.dutyBreakEndsAtMs += delta;
      if (shift.overtimeStartedAtMs !== undefined) shift.overtimeStartedAtMs += delta;
      if (shift.overtimeEndsAtMs !== undefined) shift.overtimeEndsAtMs += delta;
    }
    if (c.partTime.activeOffer) {
      c.partTime.activeOffer.endsAtMs += delta;
      c.partTime.activeOffer.startedAtMs += delta;
    }
  }
  c.fatigue.lastDecayDay = careerDayKey(nowMs);
  const cls = c.school.activeClass;
  const exam = c.school.activeSchoolExam;
  const live = cls && cls.endsAtMs > nowMs ? cls : null;
  const liveExam = !live && exam && exam.endsAtMs > nowMs ? exam : null;
  const shift = c.activeShift && (c.activeShift.phase === 'overtime' ? c.activeShift.overtimeEndsAtMs : c.activeShift.phase === 'duty_break' ? c.activeShift.dutyBreakEndsAtMs : c.activeShift.baseEndsAtMs)! > nowMs ? c.activeShift : null;
  const careerExam = !live && !liveExam && c.activeExam && c.activeExam.endsAtMs > nowMs ? c.activeExam : null;
  const offer = !live && !liveExam && !shift && !careerExam && c.partTime.activeOffer && c.partTime.activeOffer.endsAtMs > nowMs ? c.partTime.activeOffer : null;
  if ((live || liveExam || shift || careerExam || offer) && !state.busyLease) {
    if (shift) {
      // 阶段 2 正式班：按当班阶段恢复 独占 / 值守工间 / 续班 租约
      const inBreak = shift.phase === 'duty_break';
      const isOvertime = shift.phase === 'overtime';
      const major = CAREER_MAJOR_LABEL[shift.major as keyof typeof CAREER_MAJOR_LABEL] ?? shift.major;
      const shiftTplName = CAREER_MAJOR_SPECS.find((s) => s.id === shift.major)?.shifts.find((t) => t.id === shift.shiftId)?.name;
      const startMs = isOvertime
        ? (shift.overtimeStartedAtMs ?? shift.baseEndsAtMs)
        : inBreak ? shift.baseEndsAtMs : shift.startedAtMs;
      const endMs = (isOvertime ? shift.overtimeEndsAtMs : inBreak ? shift.dutyBreakEndsAtMs : shift.baseEndsAtMs) ?? shift.baseEndsAtMs;
      const label = isOvertime
        ? `${major}值守续班`
        : inBreak
          ? `${major}值守工间休整`
          : shiftTplName ? `${major}·${shiftTplName}` : `${major}当班`;
      state.busyLease = {
        leaseId: `dlc-career-resume-${nowMs.toString(36)}`,
        kind: inBreak ? 'dlc_career_duty_break' : 'dlc_career_shift',
        mode: inBreak ? 'duty-break' : 'exclusive',
        until: new Date(endMs).toISOString(),
        label,
        startedAt: new Date(startMs).toISOString(),
      };
    } else if (careerExam || offer) {
      const p = careerExam ?? offer!;
      const examLabel = careerExam
        ? (() => {
            const major = CAREER_MAJOR_LABEL[careerExam.major as keyof typeof CAREER_MAJOR_LABEL] ?? careerExam.major;
            const lvMap: Record<CareerCertLevel, string> = { junior: '初级', mid: '中级', senior: '高级' };
            const kindMap: Record<CareerActiveExam['examKind'], string> = { initial: '首考', renew: '复核', retake: '补考' };
            return `${major}${lvMap[careerExam.level] ?? ''}执业资格${kindMap[careerExam.examKind] ?? '考试'}`;
          })()
        : offer!.name;
      state.busyLease = {
        leaseId: `dlc-career-resume-${nowMs.toString(36)}`,
        kind: careerExam ? 'dlc_career_exam' : 'dlc_career_part_time',
        mode: 'exclusive',
        until: new Date(p.endsAtMs).toISOString(),
        label: examLabel,
        startedAt: new Date(p.startedAtMs).toISOString(),
      };
    } else {
      const pending = live ?? liveExam!;
      const major = CAREER_MAJOR_LABEL[pending.major as keyof typeof CAREER_MAJOR_LABEL] ?? pending.major;
      const course = careerCourseName(major, pending.tier);
      const tierLabel = CAREER_SCHOOL_TIER_SPECS.find((t) => t.tier === pending.tier)?.label ?? '';
      state.busyLease = {
        leaseId: `dlc-career-resume-${nowMs.toString(36)}`,
        kind: live ? 'dlc_career_class' : 'dlc_career_school_exam',
        mode: 'exclusive',
        until: new Date(pending.endsAtMs).toISOString(),
        label: live ? `${course}第 ${live.lessonIndex} 节` : (liveExam!.kind === 'placement' ? `${major}${tierLabel}插班考` : `${course}毕业考`),
        startedAt: new Date(pending.startedAtMs).toISOString(),
      };
    }
  }
  return true;
}
