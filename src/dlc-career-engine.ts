/**
 * 三期职业拓展 DLC · 执业状态机（阶段 2）。
 *
 * 纯业务模块：不碰 IO。考费 / 工具 / 材料垫资只扣 ownCash，发薪 / 休整工资入 ownCash。
 * 成长写回全部走 applyControlledCareerGrowth（回执幂等）；到点结算由 world.ts 在时间推进与工具前调用。
 * 薪资绝不叠乘 skillPayMultiplier：城邦加成折半 + 毕业证加成是加法池，封顶 +12%，只作用于基本班底薪。
 */
import { createHash } from 'node:crypto';
import {
  CAREER_LAUNCH_MAJORS, CAREER_LEGACY_JUNIOR_DISCOUNT, CAREER_MAJOR_LABEL, CAREER_MAJOR_SPECS,
  CAREER_PART_TIME_TEMPLATES, CAREER_SCHOOL_TIER_SPECS, CAREER_TOOL_BRIDGE, CAREER_TOOLS,
  type CareerMajorSpec, type CareerPartTimeTemplate, type CareerShiftTemplate, type CareerToolSpec,
} from './dlc-career-data.ts';
import {
  CAREER_SCHOOL_TIERS, careerDayKey, ensureDlcCareerState,
  type CareerActiveExam, type CareerActiveShift, type CareerCertLevel, type CareerCertRecord, type CareerCertStatus,
  type CareerIdentity, type CareerQualityGrade, type CareerShiftHistoryItem, type DlcCareerState,
} from './dlc-career-types.ts';
import type { CareerActionResult } from './dlc-career-school.ts';
import {
  CRITICAL, LOW, PAID_LEAVE_MONTHLY_LIMIT, applyControlledCareerGrowth, applyPaidLeave, busyRefusal, careerWorkDecay,
  computeEffectivePassives, getPaidLeaveBaselineStatus, getPaidLeaveMonthStats, isBusy, isPaidLeaveDay, isWeekendDayKey,
  payrollReviewText, recordCompletedWorkBaseline,
  type AdvanceExt, type LifeState, type PaidLeaveAcademyAdapter, type PaidLeaveResult, type PaidLeaveView, type SkillDomain,
} from './state.ts';
import { creditWallet, debitWallet } from './wallet.ts';
import { directWhaleForCareerShift, formatShiftPay, splitShiftPay, type DirectWhaleInfo } from './jobs.ts';
import { dateKeyForInstantInZone } from './schedule.ts';

const MIN_MS = 60_000;
const HOUR_MS = 60 * MIN_MS;
const DAY_MS = 24 * HOUR_MS;

/** 三级执业资格考试：首考 / 复核 / 宽限期补考考费（自有资金）、有效期、时长与耗精。 */
export const CAREER_EXAM_SPECS = {
  junior: { fee: 300, reviewFee: 30, makeupFee: 300, validDays: 30, minutes: 30, energy: 6 },
  mid: { fee: 500, reviewFee: 50, makeupFee: 350, validDays: 30, minutes: 45, energy: 9 },
  senior: { fee: 800, reviewFee: 80, makeupFee: 500, validDays: 45, minutes: 60, energy: 12 },
} as const;

const LEVELS: readonly CareerCertLevel[] = ['junior', 'mid', 'senior'];
const LEVEL_LABEL: Record<CareerCertLevel, string> = { junior: '初级', mid: '中级', senior: '高级' };
const STATUS_LABEL: Record<CareerCertStatus, string> = { formal: '正式有效', grace: '宽限期', unlicensed: '暂未持证' };
const IDENTITY_OF: Record<CareerCertLevel, CareerIdentity> = { junior: 'intern', mid: 'skilled', senior: 'expert' };

const GRACE_DAYS = 7;
const GRACE_RETAKES = 2;
/** 到期前 7 天进入复核窗口；到期前 3 天发 1 次防重提醒。 */
const REVIEW_WINDOW_DAYS = 7;
const EXPIRY_WARN_DAYS = 3;
/** 三日确定性考场：本地自然日全天可考，每日最多 10 类。 */
const EXAM_BOARD_DAYS = 3;
const EXAM_BOARD_PER_DAY = 10;
/** 通过率分母目标（熟练 / 理论）。 */
const EXAM_TARGET: Record<CareerCertLevel, { skill: number; theory: number }> = {
  junior: { skill: 25, theory: 10 }, mid: { skill: 45, theory: 25 }, senior: { skill: 65, theory: 40 },
};

/** 值守续班：60–120 分钟，每小时耗精 12、疲劳 +5，1.25 倍基础时薪且不超过底薪 30%。 */
const OVERTIME = { min: 60, max: 120, energyPerHour: 12, fatiguePerHour: 5, rate: 1.25, cap: 0.3 };
/** 值守班基础班完工后的非阻塞工间休整时长。 */
const DUTY_BREAK_MS = 120 * MIN_MS;
/** 早退：不满 30 分钟全额退垫资并释放当日名额；满 30 分钟按进度六折结算。 */
const CANCEL_FREE_MS = 30 * MIN_MS;
const CANCEL_PRORATE = 0.6;

const DAILY_FATIGUE_DECAY = 15;
const MAX_FATIGUE_DECAY_DAYS = 7;

const CYCLE_LEN = 5;
/** 满 5 班周期奖（单班次品不扣减；工龄替代道不发）。 */
const CYCLE_BONUS: Record<string, number> = { unlicensed_odd: 80, unlicensed_skilled: 80, assist: 120, typical: 150, core: 200 };

const BASE_DEFECT = 0.065;
const INTENSE_DEFECT = 0.015;
/** 非次品四档：合格 / 良品 / 精品 / 臻品。 */
const GRADES: readonly CareerQualityGrade[] = ['qualified', 'good', 'fine', 'masterpiece'];
const GRADE_LABEL: Record<CareerQualityGrade, string> = { defect: '次品', qualified: '合格', good: '良品', fine: '精品', masterpiece: '臻品' };
/** 档位组：无证两档 / 协助 / 典型 / 核心，品质倍率、完工津贴与条件权重都按组取表。 */
type TierGroup = 'unlicensed' | 'assist' | 'typical' | 'core';
const TIER_GROUP: Record<string, TierGroup> = {
  unlicensed_odd: 'unlicensed', unlicensed_skilled: 'unlicensed', assist: 'assist', typical: 'typical', core: 'core',
};
/** 非次品四档的条件权重 [合格, 良品, 精品, 臻品]，按工单档位取表。 */
const TIER_GRADE_WEIGHTS: Record<string, readonly number[]> = {
  unlicensed_odd: [0.55, 0.30, 0.12, 0.03], unlicensed_skilled: [0.25, 0.40, 0.25, 0.10], assist: [0.25, 0.40, 0.25, 0.10],
  typical: [0.10, 0.35, 0.35, 0.20], core: [0.10, 0.35, 0.35, 0.20],
};
/** 品质倍率 [次品, 合格, 良品, 精品, 臻品]，只作用于基本班底薪。 */
const TIER_QUALITY_MULT: Record<TierGroup, readonly number[]> = {
  unlicensed: [0.85, 1.00, 1.10, 1.20, 1.30], assist: [0.85, 1.00, 1.12, 1.22, 1.35],
  typical: [0.60, 0.90, 1.00, 1.15, 1.30], core: [0.25, 0.75, 1.00, 1.12, 1.25],
};
/** 完工津贴基准（按档位）及其品质系数 [次品, 合格, 良品, 精品, 臻品]。 */
const TIER_ALLOWANCE_BASE: Record<TierGroup, number> = { unlicensed: 0, assist: 18, typical: 35, core: 60 };
const TIER_ALLOWANCE_MULT: Record<TierGroup, readonly number[]> = {
  unlicensed: [0, 0, 1.0, 1.15, 1.25], assist: [0.5, 1.0, 1.0, 1.15, 1.25],
  typical: [0, 0.9, 1.0, 1.15, 1.25], core: [0, 0.5, 1.0, 1.15, 1.25],
};

const LEAVE = { pay: 200, fatigue: 25, energy: 20, moodHours: 6, minHeldDays: 7, minDomainDays: 5 };
/** 资质点达到 5 / 3 / 2 时，每月可带薪休整 5 / 3 / 2 天（全专业自然月硬顶 5 天）。 */
const LEAVE_TIERS: readonly (readonly [number, number])[] = [[5, 5], [3, 3], [2, 2]];
const PART_TIME_DAILY = 2;
const PART_TIME_DAILY_AFTER_SHIFT = 1;

/** 阶段 2 自己登记的 4 类忙占租约；学校租约（dlc_career_class / dlc_career_school_exam）不归这里释放。 */
export const CAREER_ENGINE_LEASE_KINDS: ReadonlySet<string> = new Set([
  'dlc_career_shift', 'dlc_career_duty_break', 'dlc_career_exam', 'dlc_career_part_time',
]);

export interface CareerOptions {
  /** 仅看板的新工单使用，不改动已锁班次、续班及兼职。 */
  payPending?: string;
  /** 确定性测试用随机源；缺省 Math.random。 */
  rng?: () => number;
  /** 本城薪酬加成表（world.ts 传 currentTownBuffs()）；缺省无城邦加成。 */
  townPayMults?: Record<string, number>;
  /** 与 advance 一致的地点、街道、城邦和家具。 */
  ext?: AdvanceExt;
  /** 宠物所在城市当地自然日（YYYY-MM-DD，由 world.ts 按 herLocalMoment 传入，避免跨时区时钟撕裂）。 */
  dayKey?: string;
  /** 当前所在阶段（home / staying / traveling），用于统一生病与请假语义。 */
  phase?: 'home' | 'staying' | 'traveling';
}

function resolveCareerDayKey(nowMs: number, opts?: { dayKey?: string }, state?: LifeState): string {
  if (opts?.dayKey && /^\d{4}-\d{2}-\d{2}$/.test(opts.dayKey)) return opts.dayKey;
  const tz = state?.lastKnownTimezone?.trim() || state?.homeTimezone?.trim() || '';
  if (tz) return dateKeyForInstantInZone(new Date(nowMs), tz);
  return careerDayKey(nowMs);
}

/** 需要落 v2 账本的流水（world.ts 在事务成功后追加）。 */
export interface CareerLedger {
  kind: 'income' | 'expense';
  amount: number;
  payee: string;
  note: string;
  purpose: string;
}

export interface CareerNote {
  text: string;
  trigger: 'flush' | 'debounce';
  ledger?: CareerLedger;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;
const round2 = (n: number): number => Math.round(n * 100) / 100;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const clamp100 = (n: number): number => clamp(n, 0, 100);
const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');
const fail = (reason: string): CareerActionResult => ({ ok: false, reason });

/* ------------------------------------------------------------------ */
/* 基础读取                                                            */
/* ------------------------------------------------------------------ */

function majorSpec(major: string): CareerMajorSpec | undefined {
  return CAREER_MAJOR_SPECS.find((m) => m.id === major && m.enabledInPhase !== 'reserved');
}

function majorLabel(major: string): string {
  return CAREER_MAJOR_LABEL[major as keyof typeof CAREER_MAJOR_LABEL] ?? major;
}

function shiftTemplate(major: string, shiftId: string): CareerShiftTemplate | undefined {
  return majorSpec(major)?.shifts.find((s) => s.id === shiftId);
}

function toolOf(id: string): CareerToolSpec | undefined {
  return CAREER_TOOLS.find((t) => t.id === id);
}

function majorSkill(state: LifeState, spec: CareerMajorSpec): number {
  return state.dlcCareer?.extraSkills?.[spec.skillKey] ?? state.skills?.[spec.skillKey as SkillDomain] ?? 0;
}

function majorTheory(state: LifeState, spec: CareerMajorSpec): number {
  return state.knowledgeSystem?.allocated?.[spec.knowledgeDomain] ?? 0;
}

function domainDays(c: DlcCareerState, major: string): number {
  return c.domainWorkdays[major] ?? 0;
}

function fatigueOf(c: DlcCareerState, major: string, today?: string): number {
  const last = c.fatigue.lastDecayDay;
  const days = today && last && today > last ? dayDiff(last, today) : 0;
  const decay = Math.min(days || 0, MAX_FATIGUE_DECAY_DAYS) * DAILY_FATIGUE_DECAY;
  return clamp100((c.fatigue.byMajor[major] ?? 0) - decay);
}

/** 同专业已获毕业证里的最高一阶在课表中的下标（毕业证加成取最高）；没有毕业证返回 -1。 */
function bestDiploma(c: DlcCareerState, major: string): number {
  let best = -1;
  for (const t of c.school.diplomas[major] ?? []) best = Math.max(best, CAREER_SCHOOL_TIERS.indexOf(t));
  return best;
}

/** 资格的实际执业档位：正式 = 本级；宽限期 = 低一档；无证 / 初级宽限 = 无。 */
function effectiveLevel(cert: CareerCertRecord | undefined): CareerCertLevel | null {
  if (!cert || cert.status === 'unlicensed' || !cert.level) return null;
  const i = LEVELS.indexOf(cert.level);
  return cert.status === 'grace' && i === 0 ? null : LEVELS[Math.max(0, cert.status === 'grace' ? i - 1 : i)];
}

function setLease(state: LifeState, kind: string, mode: 'exclusive' | 'duty-break', label: string, nowMs: number, untilMs: number): void {
  state.busyLease = {
    leaseId: `dlc-career-${nowMs.toString(36)}-${kind}`,
    kind,
    mode,
    until: new Date(untilMs).toISOString(),
    label,
    startedAt: new Date(nowMs).toISOString(),
  };
}

/** 只释放阶段 2 自己的 4 类租约；学校课程 / 考试租约原样保留。 */
function releaseLease(state: LifeState): void {
  if (state.busyLease && CAREER_ENGINE_LEASE_KINDS.has(String(state.busyLease.kind))) state.busyLease = null;
}

function careerBusyReason(state: LifeState, now: Date, what: string): string | null {
  if (isBusy(state, now)) return busyRefusal(state, now, what);
  const c = state.dlcCareer;
  return c && (c.activeShift || c.activeExam || c.partTime.activeOffer) ? '手头还有三期的事没结束，等它收尾后再安排。' : null;
}

/** 动作前到点结算产生的播报并入回执、账本并入结果，保证事务回滚时两者一致。 */
function withNotes(notes: CareerNote[], res: CareerActionResult): CareerActionResult {
  if (notes.length === 0) return res;
  const ledgers = notes.flatMap((n) => (n.ledger ? [n.ledger] : []));
  return {
    ...res,
    ...(ledgers.length ? { ledger: [...ledgers, ...(Array.isArray(res.ledger) ? res.ledger : [])] } : {}),
    text: [...notes.map((n) => n.text), res.text ?? res.reason ?? ''].join('\n'),
  };
}

function addDays(dayKey: string, n: number): string {
  const [y, m, d] = dayKey.split('-').map(Number);
  const t = new Date(y, m - 1, d + n);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

function dayDiff(fromKey: string, toKey: string): number {
  const ms = (k: string): number => {
    const [y, m, d] = k.split('-').map(Number);
    return new Date(y, m - 1, d).getTime();
  };
  return Math.round((ms(toKey) - ms(fromKey)) / DAY_MS);
}

/* ------------------------------------------------------------------ */
/* 确定性排表：三日考场 / 每日兼职                                      */
/* ------------------------------------------------------------------ */

const EXAM_TAGS: readonly string[] = CAREER_LAUNCH_MAJORS.flatMap((m) => LEVELS.map((l) => `${m}-${l}`));
const BOARD_DAY_NAMES = ['今天', '明天', '后天'] as const;

/**
 * 三日考场排表：每一天只由自己的 dateKey 决定（滚动到次日不会改写今天已经公示的日子）。
 * 每日先按 sha256("${dateKey}|${tag}") 升序取前 10 类，再用末 4 席做按日轮转的保底：
 * 第 d 天保底「专业 d%4」的高级 + 初/中级，以及「专业 (d+1)%4」的高级 + 初/中级（初/中级按日交替）。
 * 任取连续 3 天，4 个首发专业都至少各有 1 个初中级位与 1 个高级位。
 */
export function careerExamBoard(today: string): string[][] {
  const dayIndex = (day: string): number => {
    const [y, m, d] = day.split('-').map(Number);
    return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
  };
  const byHash = (a: { tag: string; h: string }, b: { tag: string; h: string }): number =>
    a.h < b.h ? -1 : a.h > b.h ? 1 : a.tag < b.tag ? -1 : 1;
  return Array.from({ length: EXAM_BOARD_DAYS }, (_, i) => {
    const day = addDays(today, i);
    const d = dayIndex(day);
    const seats = EXAM_TAGS.map((tag) => ({ tag, h: sha256(`${day}|${tag}`) })).sort(byHash).slice(0, EXAM_BOARD_PER_DAY).map((x) => x.tag);
    const lower: CareerCertLevel = d % 2 === 0 ? 'junior' : 'mid';
    const guaranteed = [CAREER_LAUNCH_MAJORS[d % 4], CAREER_LAUNCH_MAJORS[(d + 1) % 4]].flatMap((m) => [`${m}-senior`, `${m}-${lower}`]);
    let next = seats.length - 1;
    for (const tag of guaranteed) {
      if (seats.includes(tag)) continue;
      while (next >= 0 && guaranteed.includes(seats[next])) next -= 1;
      seats[next--] = tag;
    }
    return seats;
  });
}

/** 每日兼职板：专业兼职按 sha256("${dateKey}|partTime|${id}") 取前 3（保底覆盖 ≥2 个专业）+ 通用 1 项。 */
export function careerPartTimeBoard(today: string): CareerPartTimeTemplate[] {
  const byHash = (a: CareerPartTimeTemplate, b: CareerPartTimeTemplate): number => {
    const ha = sha256(`${today}|partTime|${a.id}`);
    const hb = sha256(`${today}|partTime|${b.id}`);
    return ha < hb ? -1 : ha > hb ? 1 : a.id < b.id ? -1 : 1;
  };
  const majorOffers = CAREER_PART_TIME_TEMPLATES.filter((t) => t.major).sort(byHash);
  const picked = majorOffers.slice(0, 3);
  const covered = new Set(picked.map((t) => t.major));
  if (covered.size < 2) {
    const swap = majorOffers.find((t) => !covered.has(t.major));
    if (swap) picked[picked.length - 1] = swap;
  }
  return [...picked, ...CAREER_PART_TIME_TEMPLATES.filter((t) => !t.major).sort(byHash).slice(0, 1)];
}

/* ------------------------------------------------------------------ */
/* 资格：通过率 / 旧证优待 / 报考                                       */
/* ------------------------------------------------------------------ */

function passChanceOf(state: LifeState, c: DlcCareerState, spec: CareerMajorSpec, level: CareerCertLevel, legacyBonus: boolean): number {
  const target = EXAM_TARGET[level];
  const raw = 45 + 25 * Math.min(1, majorSkill(state, spec) / target.skill) + 20 * Math.min(1, majorTheory(state, spec) / target.theory);
  const diploma = bestDiploma(c, spec.id);
  return clamp(Math.round(raw) + (diploma >= 0 ? Math.round(CAREER_SCHOOL_TIER_SPECS[diploma].diploma.examBonus * 100) : 0) + (legacyBonus ? 10 : 0), 35, 96);
}

/** 老档持有对应有效旧证（不在待续期名单）时，该专业首次初级考试享半价 + 通过率 +10%；同专业多证不叠加。 */
function legacyDiscount(state: LifeState, major: string): boolean {
  if (state.dlcCareer?.legacyJuniorDiscountMajors?.includes(major)) return false;
  return CAREER_LEGACY_JUNIOR_DISCOUNT[major as keyof typeof CAREER_LEGACY_JUNIOR_DISCOUNT]
    ?.some((name) => state.job.certs.includes(name) && !state.certExpiredPendingRenew?.[name]) ?? false;
}

/** 首考（逐级报考）的拦截原因；复核与补考走绿色通道不经过这里。 */
function initialExamBlock(state: LifeState, c: DlcCareerState, spec: CareerMajorSpec, level: CareerCertLevel, today: string, nowMs: number): string | null {
  const held = c.certs[spec.id]?.status === 'unlicensed' ? undefined : c.certs[spec.id];
  const prev: CareerCertLevel | null = LEVELS[LEVELS.indexOf(level) - 1] ?? null;
  if (effectiveLevel(held) !== prev) {
    return prev
      ? `报考${LEVEL_LABEL[level]}执业资格需要先拿到有效的${LEVEL_LABEL[prev]}执业资格。`
      : '已经持有这个专业的执业资格，不能重复报考初级。';
  }
  const domain = domainDays(c, spec.id);
  const skill = majorSkill(state, spec);
  const theory = majorTheory(state, spec);
  if (level === 'mid' && !(domain >= 20 && (theory >= 10 || skill >= 35))) {
    return `报考中级执业资格需要本专业工龄 ≥20 天（现 ${round1(domain)}），且理论 ≥10（现 ${round1(theory)}）或熟练 ≥35（现 ${round1(skill)}）。`;
  }
  if (level === 'senior') {
    const need = Math.max(15, 30 - Math.floor(Math.max(0, skill - 70) / 2));
    if (!(domain >= 45 && theory >= need)) {
      return `报考高级执业资格需要本专业工龄 ≥45 天（现 ${round1(domain)}），且理论 ≥${need}（现 ${round1(theory)}）。`;
    }
  }
  // 考位按开考日归属：跨午夜到次日的考试不占次日考位
  const tag = `${spec.id}-${level}`;
  if (!careerExamBoard(today)[0].includes(tag) || c.examDayUsed?.[tag] === today) {
    return `今天的考场没有${spec.label}${LEVEL_LABEL[level]}考位（或今天已经用过），零点会翻新三日排表。`;
  }
  return null;
}

/** 报考 / 复核 / 宽限期补考。本地自然日全天可考（零钟点锁）；复核与补考免排表。 */
export function startCareerExam(state: LifeState, major: string, level: CareerCertLevel, now: Date, opts: CareerOptions = {}): CareerActionResult {
  const nowMs = now.getTime();
  const notes = settleDlcCareerAt(state, now, opts);
  const spec = majorSpec(major);
  const examSpec = CAREER_EXAM_SPECS[level];
  if (!spec || !examSpec) return withNotes(notes, fail('专业或证书等级不合法。'));
  const busy = careerBusyReason(state, now, '参加执业资格考试');
  if (busy) return withNotes(notes, fail(busy));
  const c = ensureDlcCareerState(state, nowMs);
  const cert = c.certs[major];
  const today = resolveCareerDayKey(nowMs, opts, state);
  // 自动判定考试类型：宽限期 → 补考；正式且进入 7 天复核窗口 → 复核；其余 → 首考。
  let kind: CareerActiveExam['examKind'];
  let fee: number;
  if (cert?.status === 'grace' && cert.level) {
    if (cert.level !== level) return withNotes(notes, fail(`${spec.label}资格正在宽限期内，只能参加${LEVEL_LABEL[cert.level]}补考。`));
    kind = 'retake';
    fee = examSpec.makeupFee;
  } else if (cert?.status === 'formal' && cert.level === level && cert.expiresAtMs - nowMs <= REVIEW_WINDOW_DAYS * DAY_MS) {
    kind = 'renew';
    fee = examSpec.reviewFee;
  } else {
    const blocked = initialExamBlock(state, c, spec, level, today, nowMs);
    if (blocked) return withNotes(notes, fail(blocked));
    kind = 'initial';
    fee = examSpec.fee;
  }
  const legacy = kind === 'initial' && level === 'junior' && legacyDiscount(state, major);
  if (legacy) fee = fee / 2;
  if (state.vitals.energy < examSpec.energy) return withNotes(notes, fail(`精力不够参加考试（需要 ${examSpec.energy}），先歇一歇。`));
  if (!debitWallet(state, { amount: fee, scope: 'own_only' }).ok) {
    return withNotes(notes, fail(`自有资金不够交考费（¥${fee}），考费只能用自有资金。`));
  }
  state.vitals.energy = clamp100(state.vitals.energy - examSpec.energy);
  const endsAtMs = nowMs + examSpec.minutes * MIN_MS;
  if (kind === 'initial') c.examDayUsed = { ...(c.examDayUsed ?? {}), [`${major}-${level}`]: today };
  if (legacy) c.legacyJuniorDiscountMajors = [...(c.legacyJuniorDiscountMajors ?? []), major];
  c.activeExam = {
    examId: `dlc-career-exam-${nowMs.toString(36)}-${major}-${level}`,
    major, level, examKind: kind, startedAtMs: nowMs, endsAtMs, startedDay: today,
    passChance: passChanceOf(state, c, spec, level, legacy), paidFee: fee, usedLegacyDiscount: legacy,
  };
  setLease(state, 'dlc_career_exam', 'exclusive', `${spec.label}${LEVEL_LABEL[level]}执业资格考试`, nowMs, endsAtMs);
  const kindText = kind === 'initial' ? '执业资格考试' : kind === 'renew' ? '资格复核' : '宽限期补考';
  const title = `${spec.label}${LEVEL_LABEL[level]}${kindText}`;
  return withNotes(notes, {
    ok: true, paid: fee, name: title,
    text: `开始参加${title}，考费 ¥${fee}${legacy ? '（老证优待半价）' : ''}，约 ${examSpec.minutes} 分钟后出成绩。`,
    until: new Date(endsAtMs).toISOString(),
    ledger: [{ kind: 'expense', amount: fee, payee: '执业考场', note: `考费：${title}`, purpose: 'career_exam' }],
  });
}

/* ------------------------------------------------------------------ */
/* 时间推进结算                                                        */
/* ------------------------------------------------------------------ */

function toGrace(cert: CareerCertRecord, nowMs: number): void {
  cert.status = 'grace';
  cert.expiresAtMs = nowMs + GRACE_DAYS * DAY_MS;
  cert.retakesLeft = GRACE_RETAKES;
  delete cert.warnedForExpiryMs;
}

/** 宽限期用尽或补考机会用完：降一级正式资格（初级 → 无证）。三账工龄 / 理论 / 熟练度从不触碰。 */
function downgrade(c: DlcCareerState, major: string, cert: CareerCertRecord, nowMs: number): string {
  const from = LEVEL_LABEL[cert.level as CareerCertLevel];
  const i = LEVELS.indexOf(cert.level as CareerCertLevel);
  const kept = '工龄、理论和熟练度都还在。';
  if (i <= 0) {
    Object.assign(cert, { status: 'unlicensed', level: null, expiresAtMs: 0, retakesLeft: 0 });
    delete cert.warnedForExpiryMs;
    return `${majorLabel(major)}${from}执业资格没能保住，现在是暂未持证；${kept}`;
  }
  const to = LEVELS[i - 1];
  Object.assign(cert, { level: to, status: 'formal', expiresAtMs: nowMs + CAREER_EXAM_SPECS[to].validDays * DAY_MS, retakesLeft: 0 });
  delete cert.warnedForExpiryMs;
  return `${majorLabel(major)}${from}执业资格降为正式有效的${LEVEL_LABEL[to]}资格（${CAREER_EXAM_SPECS[to].validDays} 天）；${kept}`;
}

function settleExam(state: LifeState, c: DlcCareerState, nowMs: number, rng: () => number, notes: CareerNote[]): void {
  const exam = c.activeExam;
  if (!exam || exam.endsAtMs > nowMs) return;
  const spec = CAREER_EXAM_SPECS[exam.level];
  const name = `${majorLabel(exam.major)}${LEVEL_LABEL[exam.level]}执业资格`;
  const passed = rng() * 100 < exam.passChance;
  const cert = c.certs[exam.major];
  const say = (text: string): void => { notes.push({ text, trigger: 'flush' }); };
  if (exam.examKind === 'initial') {
    if (passed) {
      c.certs[exam.major] = { status: 'formal', level: exam.level, obtainedAtMs: nowMs, expiresAtMs: nowMs + spec.validDays * DAY_MS, retakesLeft: 0 };
      say(`${name}考试通过了，拿到正式资格，${spec.validDays} 天内有效。`);
    } else say(`${name}考试没过，考费不退；零点考场排表翻新后可以再考。`);
  } else if (exam.examKind === 'renew') {
    if (passed && cert) {
      // 复核通过：在原到期时刻上顺延一个有效期（原到期已过则从出成绩时刻起算），首次取得时间不变
      Object.assign(cert, { status: 'formal', expiresAtMs: Math.max(cert.expiresAtMs, nowMs) + spec.validDays * DAY_MS, retakesLeft: 0 });
      delete cert.warnedForExpiryMs;
      say(`${name}复核通过，有效期顺延 ${spec.validDays} 天。`);
    } else if (cert) {
      toGrace(cert, nowMs);
      say(`${name}复核没过，进入 ${GRACE_DAYS} 天宽限期（有 ${GRACE_RETAKES} 次补考机会，期间按低一档资格接活）。`);
    }
  } else if (cert) {
    if (passed) {
      // 补考通过：恢复正式有效；首次取得时间不变
      Object.assign(cert, { status: 'formal', expiresAtMs: nowMs + spec.validDays * DAY_MS, retakesLeft: 0 });
      delete cert.warnedForExpiryMs;
      say(`${name}补考通过，恢复正式有效，${spec.validDays} 天内有效。`);
    } else {
      cert.retakesLeft = Math.max(0, cert.retakesLeft - 1);
      say(cert.retakesLeft > 0
        ? `${name}补考没过，还剩 ${cert.retakesLeft} 次补考机会，宽限期结束前都可以再考。`
        : `${name}的补考机会用完了。${downgrade(c, exam.major, cert, nowMs)}`);
    }
  }
  c.activeExam = null;
  releaseLease(state);
}

function settleCerts(c: DlcCareerState, nowMs: number, notes: CareerNote[]): void {
  for (const [major, cert] of Object.entries(c.certs)) {
    if (!cert || cert.status === 'unlicensed' || !cert.level) continue;
    // 正在参加该专业复核的正式资格保持原状，等出成绩再决定顺延还是转宽限
    if (cert.status === 'formal' && c.activeExam?.examKind === 'renew' && c.activeExam.major === major) continue;
    const name = `${majorLabel(major)}${LEVEL_LABEL[cert.level]}执业资格`;
    if (cert.expiresAtMs <= nowMs) {
      if (cert.status === 'formal') {
        toGrace(cert, nowMs);
        notes.push({ text: `${name}到期了，进入 ${GRACE_DAYS} 天宽限期：有 ${GRACE_RETAKES} 次补考机会，期间只能按低一档资格接活。`, trigger: 'flush' });
      } else notes.push({ text: `${name}的宽限期结束了。${downgrade(c, major, cert, nowMs)}`, trigger: 'flush' });
      continue;
    }
    // 到期前 3 天提醒 1 次：以本次有效期的提醒窗口起点去重
    const warnFrom = cert.expiresAtMs - EXPIRY_WARN_DAYS * DAY_MS;
    if (cert.status === 'formal' && nowMs >= warnFrom && !((cert.warnedForExpiryMs ?? -1) >= warnFrom)) {
      cert.warnedForExpiryMs = nowMs;
      notes.push({
        text: `${name}还有 ${Math.ceil((cert.expiresAtMs - nowMs) / DAY_MS)} 天到期，记得参加复核（¥${CAREER_EXAM_SPECS[cert.level].reviewFee}），通过后有效期顺延。`,
        trigger: 'debounce',
      });
    }
  }
}

/** 疲劳按本地自然日衰减，每日 15，最多补扣 7 天。 */
function settleFatigue(c: DlcCareerState, today: string): void {
  if (today <= c.fatigue.lastDecayDay) return;
  for (const major of Object.keys(c.fatigue.byMajor)) c.fatigue.byMajor[major] = fatigueOf(c, major, today);
  c.fatigue.lastDecayDay = today;
}

/** 疲劳折薪：开工疲劳 ≥60 按 0.90，≥80 按 0.85。 */
function fatiguePayMult(fatigue: number): number {
  return fatigue >= 80 ? 0.85 : fatigue >= 60 ? 0.9 : 1;
}

/** 旧版明确支持未锁底薪和熟练度的整套工单，不能把丢失的倍率、垫资或工具当成零。 */
export function careerQuoteIssue(shift: CareerActiveShift): string | undefined {
  const tpl = shiftTemplate(shift.major, shift.shiftId);
  const pending = (why: string) => '学院「' + (tpl?.name ?? shift.shiftId) + '」工单待核对：' + why + '。已保留原单，本段未确认工资。';
  if (!tpl || !shift.shiftInstanceId || shift.tier !== tpl.tier || shift.mode !== tpl.mode) return pending('缺少有效工单或班次规格');
  if (!Number.isFinite(shift.baseEndsAtMs) || !Number.isFinite(shift.startedAtMs)) return pending('缺少有效开工或收工时间');
  // 三键自同一版一起写入。只有整组不存在才是旧式，毕业证 -1 和熟练 0 也都是已锁定值。
  const locked = Object.hasOwn(shift, 'lockedBasePay') || Object.hasOwn(shift, 'startSkill') || Object.hasOwn(shift, 'startDiploma');
  if (locked) {
    if (shift.lockedBasePay == null) return pending('开工底薪快照不完整');
    if (!Number.isFinite(shift.lockedBasePay) || shift.lockedBasePay <= 0 || shift.lockedBasePay > tpl.basePay) return pending('底薪快照无效');
    const { startSkill, startDiploma } = shift;
    if (startSkill == null || !Number.isFinite(startSkill) || startSkill < 0 || startSkill > 100
      || startDiploma == null || !Number.isInteger(startDiploma) || startDiploma < -1 || startDiploma >= CAREER_SCHOOL_TIER_SPECS.length) {
      return pending('开工锁薪快照不完整或无效');
    }
  }
  if (shift.phase === 'duty_break') return;
  if (shift.phase === 'overtime') {
    if (locked && !Number.isFinite(shift.overtimeStartFatigue)) return pending('缺少续班起始疲劳记录');
    if (!Number.isFinite(shift.overtimeEndsAtMs) || !Number.isFinite(shift.overtimeStartedAtMs)
      || !(Number(shift.overtimeMinutesPlanned) > 0)) return pending('缺少有效续班时段');
    return;
  }
  if (shift.phase !== 'working') return pending('无法确认工单阶段');
  if (!Number.isFinite(shift.townPayMultSnapshot) || shift.townPayMultSnapshot <= 0) return pending('缺少开工城邦倍率');
  if (!Number.isFinite(shift.materialPaid) || shift.materialPaid < 0) return pending('缺少材料垫资记录');
  if (!Array.isArray(shift.equippedToolIds) || shift.equippedToolIds.some(id => !toolOf(id))) return pending('缺少有效开工工具清单');
  if (typeof shift.viaExperienceAlt !== 'boolean') return pending('无法确认工龄替代资格');
  if (locked && !Number.isFinite(shift.startFatigue)) return pending('开工锁薪快照不完整');
}

/** 3.15.x 的进行中工单没有底薪快照。含工间休整、续班和早退，一律按旧价。 */
function lockedBase(shift: CareerActiveShift) {
  const legacy = shift.mode === 'intense' ? 650 : { unlicensed_odd: 55, unlicensed_skilled: 105, assist: 245, typical: 330, core: 455 }[shift.tier];
  const pay = shift.lockedBasePay;
  return pay != null && pay > 0 && pay <= (shiftTemplate(shift.major, shift.shiftId)?.basePay ?? legacy) ? pay : legacy;
}

function cycleAward(c: DlcCareerState | undefined, shift: CareerActiveShift) {
  return !shift.viaExperienceAlt && (c?.cycleCountByMajor[shift.major] ?? 0) + 1 >= CYCLE_LEN ? CYCLE_BONUS[shift.tier] : 0;
}

/** 期望与实发共用同一张五档工资表。预估不抽签、不推进工龄和周期。 */
function shiftPayTable(c: DlcCareerState | undefined, shift: CareerActiveShift, prorate = 1) {
  const tools = shift.equippedToolIds.map(toolOf).filter((t): t is CareerToolSpec => Boolean(t));
  const fatigue = shift.startFatigue ?? (c ? fatigueOf(c, shift.major) : 0);
  const level = shift.startDiploma;
  const diploma = level != null && Number.isInteger(level) && level >= -1 && level < CAREER_SCHOOL_TIER_SPECS.length
    ? level : (c ? bestDiploma(c, shift.major) : -1);
  const diplomaDefect = diploma >= 0 ? -CAREER_SCHOOL_TIER_SPECS[diploma].diploma.defectDelta : 0;
  const diplomaPay = diploma >= 0 ? CAREER_SCHOOL_TIER_SPECS[diploma].diploma.basePayBonus : 0;
  const defectRate = clamp(
    BASE_DEFECT + Math.max(0, fatigue - 35) * 0.0022 + (shift.mode === 'intense' ? INTENSE_DEFECT : 0)
      + tools.reduce((n, t) => n + t.defectRateDelta, 0) - diplomaDefect,
    0.05, 0.35,
  );
  // 质量工具把权重从合格 / 良品挪给精品 / 臻品
  const add = tools.reduce((n, t) => n + t.fineWeightAdd, 0);
  const base = TIER_GRADE_WEIGHTS[shift.tier] ?? TIER_GRADE_WEIGHTS.core;
  const w = add > 0 ? [base[0] * (1 - add), base[1] * (1 - add), base[2] * (1 + add), base[3] * (1 + add)] : [...base];
  const total = w[0] + w[1] + w[2] + w[3];
  const group = TIER_GROUP[shift.tier] ?? 'core';
  const extraMult = 1 + Math.min(0.12, Math.max(0, (shift.townPayMultSnapshot - 1) * 0.5) + diplomaPay);
  const skillCap = group === 'unlicensed' ? 0 : shift.mode === 'intense' ? 0.06 : 0.18;
  const skillRate = skillCap * (Number.isFinite(shift.startSkill) ? clamp100(shift.startSkill!) : 0) / 100;
  const nominal = lockedBase(shift) * fatiguePayMult(fatigue);
  const rated = [defectRate, ...w.map(weight => (1 - defectRate) * weight / total)].map((probability, gi) => {
    const grade: CareerQualityGrade = gi === 0 ? 'defect' : GRADES[gi - 1];
    const premiumMult = gi >= 3 ? tools.reduce((n, t) => n * t.premiumMult, 1) : 1;
    const quality = 1 + (TIER_QUALITY_MULT[group][gi] - 1) * premiumMult;
    const basePay = round2(nominal * quality * prorate);
    // 熟练工资只认开工熟练度，低品质随之减发，不放大品质溢价、城邦毕业证、津贴或周期奖。
    const skillBonus = round2(nominal * Math.min(1, quality) * skillRate * prorate);
    const allowance = shift.viaExperienceAlt ? 0 : round2(TIER_ALLOWANCE_BASE[group] * TIER_ALLOWANCE_MULT[group][gi] * prorate);
    const extraBonus = round2(basePay * (extraMult - 1));
    return { probability, grade, basePay, skillBonus, extraBonus, allowance, gross: round2(basePay + skillBonus + extraBonus + allowance) };
  });
  // 达标档包含本班的熟练工资、加成和津贴。整班比较一次，周期奖、垫料和续班不参与拆分。
  const target = shiftTemplate(shift.major, shift.shiftId)!.qualityTarget;
  const standard = rated[target === '合格' ? 1 : 2].gross;
  const rows = rated.map(row => {
    const wage = prorate === 1 ? splitShiftPay(standard, row.gross, 100) : undefined;
    return { ...row, wage, gross: wage?.gross ?? row.gross };
  });
  return { rows, defectRate, w, total, target };
}

function settleShiftPay(c: DlcCareerState, shift: CareerActiveShift, roll: number, prorate = 1) {
  // 保留旧单随机数边界：先排除次品，再在未经归一的四档权重上查找。
  const { rows, defectRate, w, total } = shiftPayTable(c, shift, prorate);
  if (roll < defectRate) return rows[0];
  const u = ((roll - defectRate) / (1 - defectRate)) * total;
  let upper = 0;
  for (let i = 0; i < w.length; i++) {
    upper += w[i];
    if (u < upper) return rows[i + 1];
  }
  return rows[rows.length - 1];
}

function shiftPayPreview(c: DlcCareerState | undefined, shift: CareerActiveShift) {
  const { rows, target } = shiftPayTable(c, shift);
  const mean = rows.reduce((sum, row) => sum + row.probability * row.gross, 0);
  const bonus = cycleAward(c, shift);
  const net = round2(mean + bonus - shift.materialPaid);
  const { guaranteed, standard, gross } = rows[0].wage!;
  const text = `完班保底 ¥${guaranteed}＋${target}达标绩效 ¥${round2(standard - guaranteed)}，次品应发 ¥${gross}`;
  return { net, bonus, text };
}

function incomeNote(text: string, amount: number, payee: string, note: string, purpose: string): CareerNote {
  return { text, trigger: 'flush', ...(amount > 0 ? { ledger: { kind: 'income' as const, amount, payee, note, purpose } } : {}) };
}

function shiftTitle(shift: CareerActiveShift): string {
  return `${majorLabel(shift.major)}·${shiftTemplate(shift.major, shift.shiftId)!.name}`;
}

/** 只读已记账的数，不按今天的单价重算，也不把补足额重复计入实发。 */
export function careerWageText(h: CareerShiftHistoryItem): string {
  if (!h.wage || !h.grade) return '';
  const target = shiftTemplate(h.major, h.shiftId)?.qualityTarget ?? '标准';
  return `${GRADE_LABEL[h.grade]}，${formatShiftPay(h.wage, target)}`
    + `，周期奖 ¥${h.cycleBonus}，续班 ¥${h.overtimePay}，已垫材料 ¥${h.materialCost}，净得 ¥${h.netPay}。`;
}

/** 计算职业学院正式班的标准达标净日薪（不含周期奖、随机品质波动与续班；core-intense 折算同专业 core-normal）。 */
export function careerStandardNetPay(c: DlcCareerState | undefined, shift: CareerActiveShift): number {
  let targetShift = shift;
  let matCost = shift.materialPaid;
  if (shift.tier === 'core' && shift.mode === 'intense') {
    const normalTpl = shiftTemplate(shift.major, `${shift.major}-core-normal`);
    if (normalTpl) {
      targetShift = {
        ...shift,
        shiftId: normalTpl.id,
        mode: 'normal',
        lockedBasePay: normalTpl.basePay,
        materialPaid: normalTpl.materialCost,
      };
      matCost = normalTpl.materialCost;
    }
  }
  const { rows, target } = shiftPayTable(c, targetShift, 1);
  const targetRow = rows[target === '合格' ? 1 : 2];
  const standardGross = targetRow?.wage?.standard ?? targetRow?.gross ?? 0;
  return Math.max(0, Math.round(standardGross - matCost));
}

/** 基础班完工：结算工钱、幂等写回成长、计周期奖与当月正式班数、加疲劳。 */
function completeShiftBase(state: LifeState, c: DlcCareerState, shift: CareerActiveShift, nowMs: number, rng: () => number, notes: CareerNote[]): void {
  const tpl = shiftTemplate(shift.major, shift.shiftId)!;
  const spec = majorSpec(shift.major)!;
  const pay = settleShiftPay(c, shift, rng(), 1);
  const major = shift.major;
  recordCompletedWorkBaseline(state, {
    dayKey: shift.startedDay,
    source: 'career',
    jobId: shift.shiftId,
    jobName: tpl.name,
    standardNetPay: careerStandardNetPay(c, shift),
    place: 'home',
  });
  applyControlledCareerGrowth(state, `dlc-career:shift:${shift.shiftInstanceId}`, {
    skillDomain: spec.skillKey as SkillDomain,
    skillDelta: round1(0.6 * tpl.domainWorkdays),
    knowledgeDomain: spec.knowledgeDomain,
    knowledgeDelta: round1(0.3 * tpl.domainWorkdays),
    jobDaysDelta: tpl.generalWorkdays,
  }, nowMs);
  c.domainWorkdays[major] = round2(domainDays(c, major) + tpl.domainWorkdays);
  c.fatigue.byMajor[major] = clamp100(fatigueOf(c, major) + Math.max(0, shift.effectiveFatigueGain));
  const cycleBonus = cycleAward(c, shift);
  if (!shift.viaExperienceAlt) c.cycleCountByMajor[major] = cycleBonus ? 0 : (c.cycleCountByMajor[major] ?? 0) + 1;
  // 当月正式班按开工日归属：跨月午夜收工的班记在开工那个月
  const monthKey = shift.startedDay.slice(0, 7);
  if (c.monthlyFormalShifts.monthKey !== monthKey) c.monthlyFormalShifts = { monthKey, byMajor: {} };
  c.monthlyFormalShifts.byMajor[major] = (c.monthlyFormalShifts.byMajor[major] ?? 0) + 1;
  const credit = round2(pay.gross + cycleBonus);
  if (credit > 0) creditWallet(state, credit, 'own', { countAsEarned: true });
  c.history = [...c.history, {
    id: shift.shiftInstanceId, dateKey: shift.startedDay, major, shiftId: shift.shiftId, shiftName: tpl.name, mode: shift.mode,
    endMode: 'finish' as const, grade: pay.grade, wage: pay.wage, basePay: pay.basePay, skillBonus: pay.skillBonus, extraBonus: pay.extraBonus, allowance: pay.allowance,
    overtimePay: 0, cycleBonus, materialCost: shift.materialPaid, netPay: round2(credit - shift.materialPaid), settledAtMs: nowMs,
  }].slice(-30);
  const wage = pay.wage!;
  const receipt = `「${shiftTitle(shift)}」完工：${GRADE_LABEL[pay.grade]}，${formatShiftPay(wage, tpl.qualityTarget)}`
    + `${cycleBonus ? `＋满 ${CYCLE_LEN} 班周期奖 ¥${cycleBonus}` : ''}，入账 ¥${credit}，已垫材料 ¥${shift.materialPaid}，净入 ¥${round2(credit - shift.materialPaid)}。`;
  const detail = `应发构成：计件 ¥${pay.basePay}＋熟练工资 ¥${pay.skillBonus}＋城邦毕业证加成 ¥${pay.extraBonus}＋完工津贴 ¥${pay.allowance}`
    + (wage.topUp ? `＋保底补足 ¥${wage.topUp}` : '') + '。';
  notes.push(incomeNote(receipt + detail, credit, '雇主', receipt + detail, 'career_shift'));
}

function overtimePay(shift: CareerActiveShift, minutes: number, fatigue: number) {
  const base = lockedBase(shift);
  const hourly = base / (shiftTemplate(shift.major, shift.shiftId)!.minutes / 60);
  return round2(Math.min(base * OVERTIME.cap, hourly * (minutes / 60) * fatiguePayMult(fatigue) * OVERTIME.rate));
}

/** 续班完工：1.25 倍基础时薪、不超过底薪 30%；工龄按续班时长占基础班名义时长的比例追加。 */
function completeOvertime(state: LifeState, c: DlcCareerState, shift: CareerActiveShift, nowMs: number, minutes: number, notes: CareerNote[]): void {
  const tpl = shiftTemplate(shift.major, shift.shiftId)!;
  const major = shift.major;
  const pay = overtimePay(shift, minutes, shift.overtimeStartFatigue ?? fatigueOf(c, major));
  if (minutes > 0) {
    // 缩时工具不加倍续班工龄：分母用名义基础工时
    const ratio = minutes / tpl.minutes;
    applyControlledCareerGrowth(state, `dlc-career:overtime:${shift.shiftInstanceId}`, { jobDaysDelta: ratio }, nowMs);
    c.domainWorkdays[major] = round2(domainDays(c, major) + ratio);
    c.fatigue.byMajor[major] = clamp100(fatigueOf(c, major) + OVERTIME.fatiguePerHour * (minutes / 60));
  }
  if (pay > 0) creditWallet(state, pay, 'own', { countAsEarned: true });
  const item = c.history.find((h) => h.id === shift.shiftInstanceId && h.endMode === 'finish');
  if (item) {
    item.overtimePay = pay;
    item.netPay = round2(item.netPay + pay);
  }
  notes.push(incomeNote(`续班 ${minutes} 分钟结束，续班工钱 ¥${pay}（不超过底薪的 30%），本次值守班收工。`, pay, '雇主', `续班工钱：${shiftTitle(shift)}`, 'career_overtime'));
}

function settleShift(state: LifeState, c: DlcCareerState, nowMs: number, rng: () => number, notes: CareerNote[]): void {
  const shift = c.activeShift;
  if (!shift) return;
  const reason = careerQuoteIssue(shift);
  if (reason) {
    const end = shift.phase === 'overtime' ? shift.overtimeEndsAtMs : shift.baseEndsAtMs;
    if (Number.isFinite(end) && Number(end) > nowMs) return;
    (state.payrollReview ??= []).push({ kind: 'career', reason, order: shift });
    c.activeShift = null;
    if (state.busyLease?.kind === 'dlc_career_shift' || state.busyLease?.kind === 'dlc_career_duty_break') releaseLease(state);
    return;
  }
  if (shift.phase === 'working' && shift.baseEndsAtMs <= nowMs) {
    completeShiftBase(state, c, shift, nowMs, rng, notes);
    if (shift.mode === 'duty') {
      shift.phase = 'duty_break';
      shift.dutyBreakEndsAtMs = shift.baseEndsAtMs + DUTY_BREAK_MS;
      setLease(state, 'dlc_career_duty_break', 'duty-break', `${majorLabel(shift.major)}值守工间休整`, shift.baseEndsAtMs, shift.dutyBreakEndsAtMs);
      notes.push({ text: `进入 ${DUTY_BREAK_MS / MIN_MS} 分钟工间休整：可以吃饭、歇息，也可以续班 ${OVERTIME.min}–${OVERTIME.max} 分钟。`, trigger: 'flush' });
    } else {
      c.activeShift = null;
      releaseLease(state);
    }
  }
  const cur = c.activeShift;
  if (!cur) return;
  if (cur.phase === 'duty_break' && (cur.dutyBreakEndsAtMs ?? 0) <= nowMs) {
    c.activeShift = null;
    releaseLease(state);
    notes.push({ text: '工间休整结束，本次值守班收工。', trigger: 'flush' });
  } else if (cur.phase === 'overtime' && (cur.overtimeEndsAtMs ?? 0) <= nowMs) {
    completeOvertime(state, c, cur, nowMs, cur.overtimeMinutesPlanned ?? 0, notes);
    c.activeShift = null;
    releaseLease(state);
  }
}

function settlePartTime(state: LifeState, c: DlcCareerState, nowMs: number, notes: CareerNote[]): void {
  const offer = c.partTime.activeOffer;
  if (!offer || offer.endsAtMs > nowMs) return;
  const spec = offer.major ? majorSpec(offer.major) : undefined;
  creditWallet(state, offer.pay, 'own', { countAsEarned: true });
  applyControlledCareerGrowth(state, `dlc-career:part:${offer.offerId}:${offer.startedAtMs}`, {
    jobDaysDelta: 0.5,
    ...(spec ? { skillDomain: spec.skillKey as SkillDomain, skillDelta: 0.35, knowledgeDomain: spec.knowledgeDomain, knowledgeDelta: 0.1 } : {}),
  }, nowMs);
  c.partTimeWorkdays = round2(c.partTimeWorkdays + 1);
  if (spec) {
    c.domainWorkdays[spec.id] = round2(domainDays(c, spec.id) + 0.35);
    c.fatigue.byMajor[spec.id] = clamp100(fatigueOf(c, spec.id) + offer.fatigueGain);
  }
  if (c.partTime.dateKey === offer.startedDay) c.partTime.completedIds = [...c.partTime.completedIds, offer.offerId];
  c.partTime.activeOffer = null;
  releaseLease(state);
  notes.push(incomeNote(`兼职「${offer.name}」做完了，收入 ¥${offer.pay}。`, offer.pay, '兼职雇主', `兼职：${offer.name}`, 'career_part_time'));
}

/**
 * 到点自动结算：疲劳按日衰减 → 考试出成绩 → 证书到期转宽限 / 降级 / 到期提醒
 * → 正式班完工（值守班转工间休整、续班完工）→ 兼职完工。停表期间（pausedAtMs 非空）不结算。
 */
export function settleDlcCareerAt(state: LifeState, now: Date, opts: CareerOptions = {}): CareerNote[] {
  const c = state.dlcCareer;
  if (!c || c.pausedAtMs !== null) return [];
  const nowMs = now.getTime();
  const rng = opts.rng ?? Math.random;
  const notes: CareerNote[] = [];
  // 离线补结先在实际收工日增加疲劳，再扣后续自然日，避免晚登录少恢复。
  const due = c.activeShift?.phase === 'working' ? c.activeShift.baseEndsAtMs
    : c.activeShift?.phase === 'overtime' ? c.activeShift.overtimeEndsAtMs : c.partTime.activeOffer?.endsAtMs;
  const nowDayKey = resolveCareerDayKey(nowMs, opts, state);
  const dueDayKey = due && due < nowMs
    ? resolveCareerDayKey(due, undefined, state)
    : nowDayKey;
  settleFatigue(c, dueDayKey);
  settleExam(state, c, nowMs, rng, notes);
  settleCerts(c, nowMs, notes);
  settleShift(state, c, nowMs, rng, notes);
  settlePartTime(state, c, nowMs, notes);
  if (due && due < nowMs) settleFatigue(c, nowDayKey);
  if (!c.activeShift && !c.activeExam && !c.partTime.activeOffer) releaseLease(state);
  return notes;
}

/* ------------------------------------------------------------------ */
/* 正式班：准入 / 开班 / 续班 / 结清                                    */
/* ------------------------------------------------------------------ */

export interface CareerShiftAccess {
  ok: boolean;
  reason?: string;
  /** 是否走工龄替代通道（不发完工津贴与周期奖；值守典型 / 高强度不可用） */
  viaAlt: boolean;
  level: CareerCertLevel | null;
  status: CareerCertStatus;
  identity: CareerIdentity;
}

/** 双通道准入：资格通道按实际执业档位；工龄替代通道开放给典型普通、核心普通和核心值守。 */
export function careerShiftAccess(state: LifeState, major: string, tpl: CareerShiftTemplate): CareerShiftAccess {
  const c = state.dlcCareer;
  const cert = c?.certs[major];
  const eff = effectiveLevel(cert);
  const rank = eff ? LEVELS.indexOf(eff) + 1 : 0;
  const general = state.job.days;
  const domain = c ? domainDays(c, major) : 0;
  const base = { level: cert?.level ?? null, status: (cert?.status ?? 'unlicensed') as CareerCertStatus, identity: eff ? IDENTITY_OF[eff] : 'unlicensed' };
  const deny = (reason: string): CareerShiftAccess => ({ ...base, ok: false, reason, viaAlt: false });
  const ok = (viaAlt = false): CareerShiftAccess => ({ ...base, ok: true, viaAlt });
  if (tpl.tier === 'unlicensed_odd') return ok();
  if (tpl.tier === 'unlicensed_skilled') return general >= 5 || domain >= 3 ? ok() : deny('需要通用工龄 ≥5 天，或本专业工龄 ≥3 天');
  if (tpl.tier === 'assist') return rank >= 1 && general >= 15 ? ok() : deny('需要有效初级资格，且通用工龄 ≥15 天');
  if (tpl.tier === 'typical') {
    if (rank >= 2) return ok();
    if (tpl.mode === 'normal' && rank >= 1 && domain >= 30) return ok(true);
    return deny(tpl.mode === 'duty' ? '需要有效中级及以上资格（工龄替代通道不能接值守班）' : '需要有效中级资格，或有效初级资格 + 本专业工龄 ≥30 天');
  }
  if (tpl.mode === 'intense') return cert?.status === 'formal' && cert.level === 'senior' ? ok() : deny('仅限正式有效的高级资格（宽限期与工龄替代通道都不能接）');
  if (rank >= 3) return ok();
  // 核心一般 / 核心值守可走工龄替代通道（有效中级 + 本专业工龄 ≥60 天）；核心高强度只认正式高级
  if (rank >= 2 && domain >= 60) return ok(true);
  return deny('需要有效高级资格，或有效中级资格 + 本专业工龄 ≥60 天（工龄替代通道）');
}

/** 开工直耗也可能跨过本体提醒线。沿用原队列及其恢复、去重和投递判据。 */
function debitOpeningEnergy(state: LifeState, cost: number) {
  const before = state.vitals.energy;
  const after = clamp100(before - cost);
  state.vitals.energy = after;
  const enqueue = (keys: LifeState['deferred']) => { if (!keys.includes('energy')) keys.push('energy'); };
  if (before >= LOW && after < LOW) enqueue(state.deferred);
  if (before >= CRITICAL && after < CRITICAL) enqueue(state.deferredCritical ??= []);
  if (before > 0 && after === 0) enqueue(state.deferredBottomed ??= []);
}

function burden(state: LifeState, now: Date, minutes: number, direct: number, ext?: AdvanceExt) {
  const from = now.getTime();
  const natural = careerWorkDecay(state, from, from + minutes * MIN_MS, ext).energy;
  const total = direct + natural;
  const remaining = clamp100(state.vitals.energy - total);
  const risk = remaining < 20;
  // 19.99 不能显示成 20，阈值判断使用未舍入余量。
  const left = risk ? Math.min(19.9, round1(remaining)) : round1(remaining);
  const text = `${minutes} 分钟 · 开工耗精 ${round2(direct)}＋自然衰减约 ${round1(natural)}＝总耗约 ${round1(total)} · 下班约余 ${left}${risk ? '（低于 20，建议先休息或换短班）' : ''}`;
  return { direct, minutes, natural, total, remaining, left, risk, text };
}

/** 工单报价只读；正式接单直接采用同一份工时、直耗与锁薪参数。 */
export function quoteCareerShift(state: LifeState, spec: CareerMajorSpec, tpl: CareerShiftTemplate, now: Date, opts: CareerOptions = {}) {
  const c = state.dlcCareer;
  const major = spec.id;
  const shiftId = tpl.id;
  const nowMs = now.getTime();
  const today = resolveCareerDayKey(nowMs, opts, state);
  const access = careerShiftAccess(state, major, tpl);
  const tools = (c?.tools.equippedByMajor[major] ?? []).map(toolOf).filter((t): t is CareerToolSpec => t?.major === major && !!c?.tools.ownedIds.includes(t.id));
  const effectiveMinutes = Math.round(tpl.minutes * tools.reduce((n, t) => n * t.minutesMult, 1));
  const atHome = opts.ext?.strictHome ?? (opts.ext?.phase !== 'staying' && opts.ext?.phase !== 'traveling');
  const passives = computeEffectivePassives(state.homeDecor, state.activeItemBuffs, nowMs, opts.ext?.extraFurniture, { atHome, activeMealBuff: state.activeMealBuff });
  const loadRelief = atHome ? passives.loadRelief : passives.rawItemLoadRelief;
  const effectiveEnergyCost = Math.round(tpl.energyCost * tools.reduce((n, t) => n * t.energyMult, 1) * (1 - loadRelief));
  const effectiveFatigueGain = tpl.fatigueGain + tools.reduce((n, t) => n + t.fatigueDelta, 0);
  const baseEndsAtMs = nowMs + effectiveMinutes * MIN_MS;
  const shift: CareerActiveShift = {
    shiftInstanceId: `dlc-career-shift-${nowMs.toString(36)}-${shiftId}`,
    major, shiftId, tier: tpl.tier, mode: tpl.mode, phase: 'working',
    startedAtMs: nowMs, baseEndsAtMs, startedDay: today,
    lockedCertLevel: access.level, lockedCertStatus: access.status, lockedIdentity: access.identity,
    viaExperienceAlt: access.viaAlt, equippedToolIds: tools.map((t) => t.id), materialPaid: tpl.materialCost,
    effectiveMinutes, effectiveEnergyCost, effectiveFatigueGain,
    townPayMultSnapshot: (opts.townPayMults ?? opts.ext?.townBuffs)?.[spec.townPayBuffKey ?? ''] ?? 1,
    prevLastAt: state.job.lastAt,
    startFatigue: c ? fatigueOf(c, major, today) : 0,
    lockedBasePay: tpl.basePay, startSkill: clamp100(majorSkill(state, spec)), startDiploma: c ? bestDiploma(c, major) : -1,
  };
  const work = burden(state, now, effectiveMinutes, effectiveEnergyCost, opts.ext);
  const { net, bonus, text: preview } = shiftPayPreview(c, shift);
  const blocked = (c?.pausedAtMs != null ? '职业学院已暂停。' : careerBusyReason(state, now, '开工') ? '手头还有事，等结束后再看。' : '')
    || (isPaidLeaveDay(state, today) ? '今天是带薪休假日，正式班明天再开。'
      : state.job.lastAt === today ? '今天已经出过工了，正式班每天只能开一次，明天再来。'
      : !access.ok ? `「${tpl.name}」还接不了：${access.reason}。`
      : state.vitals.energy < effectiveEnergyCost ? `精力不够开这个班（需要 ${effectiveEnergyCost}），先歇一歇。`
      : (state.money.ownCash ?? 0) < tpl.materialCost ? `自有资金不够垫付材料费（¥${tpl.materialCost}），材料垫资只能用自有资金。` : '');
  const text = `${work.text} · 疲劳＋${effectiveFatigueGain} · 名义班薪 ¥${tpl.basePay} · ${preview} · 垫料 ¥${tpl.materialCost} · 预计净得 ¥${net}${bonus ? `（含本班周期奖 ¥${bonus}）` : ''}${access.viaAlt ? '（工龄替代，无津贴与周期奖）' : ''}${tpl.dutyBreakMinutes ? ' · 另有 120 分钟休整，续班另算' : ''}`;
  return { work, shift, net, bonus, blocked, text };
}

export function startCareerShift(state: LifeState, major: string, shiftId: string, now: Date, opts: CareerOptions = {}): CareerActionResult {
  const nowMs = now.getTime();
  const notes = settleDlcCareerAt(state, now, opts);
  const spec = majorSpec(major);
  const tpl = shiftTemplate(major, shiftId);
  if (!spec || !tpl) return withNotes(notes, fail('专业或工单不合法。'));
  const quote = quoteCareerShift(state, spec, tpl, now, opts);
  if (quote.blocked) return withNotes(notes, fail(quote.blocked));
  if (!debitWallet(state, { amount: tpl.materialCost, scope: 'own_only' }).ok) return withNotes(notes, fail('自有资金不足，请补足材料费再试。'));
  debitOpeningEnergy(state, quote.work.direct);
  const c = ensureDlcCareerState(state, nowMs);
  c.activeShift = quote.shift;
  const { startedDay, baseEndsAtMs } = quote.shift;
  state.job.lastAt = startedDay;
  setLease(state, 'dlc_career_shift', 'exclusive', `${spec.label}·${tpl.name}`, nowMs, baseEndsAtMs);
  return withNotes(notes, {
    ok: true, paid: tpl.materialCost, name: `${tpl.name}材料垫资`, until: new Date(baseEndsAtMs).toISOString(),
    text: `接下了「${tpl.name}」，已垫付材料费。${quote.text}。`,
    ledger: [{ kind: 'expense', amount: tpl.materialCost, payee: '材料铺', note: `材料垫资：${tpl.name}`, purpose: 'career_material' }],
  });
}

function quoteOvertime(state: LifeState, shift: CareerActiveShift, minutes: number, now: Date, ext?: AdvanceExt, dayKey?: string) {
  const fatigue = fatigueOf(state.dlcCareer!, shift.major, resolveCareerDayKey(now.getTime(), { dayKey }, state));
  const work = burden(state, now, minutes, round2(OVERTIME.energyPerHour * minutes / 60), ext);
  const pay = overtimePay(shift, minutes, fatigue);
  const blocked = isBusy(state, now, { allowDutyBreak: true }) ? '正在休息或做别的事，结束后若仍在工间休整可再试。'
    : state.vitals.energy < work.direct ? `精力不够续班（需要 ${work.direct}），先吃点东西。` : '';
  const text = `续班 ${work.text} · 疲劳＋${round2(OVERTIME.fatiguePerHour * minutes / 60)} · 预计另得 ¥${pay}`;
  return { work, fatigue, blocked, text };
}

/** 值守工间休整期间续班 60–120 分钟：转为独占忙碌，每小时耗精 12。 */
export function startCareerOvertime(state: LifeState, minutes: number, now: Date, opts: CareerOptions = {}): CareerActionResult {
  const nowMs = now.getTime();
  const notes = settleDlcCareerAt(state, now, opts);
  const today = resolveCareerDayKey(nowMs, opts, state);
  if (isPaidLeaveDay(state, today)) return withNotes(notes, fail('今天是带薪休假日，不能续班。'));
  const shift = state.dlcCareer?.activeShift;
  if (!shift || shift.phase !== 'duty_break') return withNotes(notes, fail('现在不在值守班的工间休整里，不能续班。'));
  const issue = careerQuoteIssue(shift);
  if (issue) return withNotes(notes, fail(issue));
  if (!Number.isInteger(minutes) || minutes < OVERTIME.min || minutes > OVERTIME.max) {
    return withNotes(notes, fail(`续班时长要在 ${OVERTIME.min}–${OVERTIME.max} 分钟之间。`));
  }
  const quote = quoteOvertime(state, shift, minutes, now, opts.ext, today);
  if (quote.blocked) return withNotes(notes, fail(quote.blocked));
  debitOpeningEnergy(state, quote.work.direct);
  shift.overtimeStartFatigue = quote.fatigue;
  const endsAtMs = nowMs + minutes * MIN_MS;
  shift.phase = 'overtime';
  shift.overtimeStartedAtMs = nowMs;
  shift.overtimeEndsAtMs = endsAtMs;
  shift.overtimeMinutesPlanned = minutes;
  setLease(state, 'dlc_career_shift', 'exclusive', `${majorLabel(shift.major)}值守续班`, nowMs, endsAtMs);
  return withNotes(notes, { ok: true, text: `开始${quote.text}，结束后结清。`, until: new Date(endsAtMs).toISOString() });
}

/**
 * 结清 / 早退：基础班完工后（工间休整或续班中）finish 无惩罚结清；
 * 基础班进行中 cancel：不满 30 分钟全额退垫资并释放当日出工名额，满 30 分钟按进度六折结算且名额保留。
 */
export function endCareerShift(state: LifeState, mode: 'finish' | 'cancel', now: Date, opts: CareerOptions = {}): CareerActionResult {
  const nowMs = now.getTime();
  const notes = settleDlcCareerAt(state, now, opts);
  const c = state.dlcCareer;
  const shift = c?.activeShift;
  const issue = shift ? careerQuoteIssue(shift) : payrollReviewText(state, 'career');
  if (issue && (shift || !notes.some(n => n.ledger))) return withNotes(notes, fail(issue));
  if (!c || !shift) {
    // 结算时这一班刚好到点自动结清：直接把结清播报当回执
    if (notes.length) return { ok: true, text: notes.map((n) => n.text).join('\n'), ledger: notes.flatMap((n) => (n.ledger ? [n.ledger] : [])) };
    return withNotes(notes, fail('现在没有进行中的正式班。'));
  }
  if (shift.phase === 'overtime') {
    // 续班中提前结束：按实际续班时长结清
    const otNotes: CareerNote[] = [];
    completeOvertime(state, c, shift, nowMs, clamp(Math.floor(Math.max(0, nowMs - (shift.overtimeStartedAtMs ?? nowMs)) / MIN_MS), 0, shift.overtimeMinutesPlanned ?? 0), otNotes);
    c.activeShift = null;
    releaseLease(state);
    return withNotes(notes, {
      ok: true,
      text: [...otNotes.map((n) => n.text), '续班提前结束，本次值守班收工。'].join('\n'),
      ledger: otNotes.flatMap((n) => (n.ledger ? [n.ledger] : [])),
    });
  }
  if (shift.phase === 'duty_break') {
    c.activeShift = null;
    releaseLease(state);
    return withNotes(notes, { ok: true, text: '工间休整提前结束，本次值守班收工。' });
  }
  if (mode !== 'cancel') return withNotes(notes, fail('基础班还没做完；要提前离开请用 cancel。'));
  // 真实工作时长：时钟回拨 / 停表顺延后不为负，进度比例严格落在 [0, 1]
  const elapsed = Math.max(0, nowMs - shift.startedAtMs);
  const tpl = shiftTemplate(shift.major, shift.shiftId)!;
  const done = (grade: CareerQualityGrade | null, pay: { basePay: number; skillBonus: number; extraBonus: number; allowance: number }, materialCost: number, ledger: CareerLedger[], text: string): CareerActionResult => {
    c.history = [...c.history, {
      id: shift.shiftInstanceId, dateKey: shift.startedDay, major: shift.major, shiftId: shift.shiftId, shiftName: tpl.name, mode: shift.mode,
      endMode: 'cancel' as const, grade, basePay: pay.basePay, skillBonus: pay.skillBonus, extraBonus: pay.extraBonus, allowance: pay.allowance, overtimePay: 0, cycleBonus: 0,
      materialCost, netPay: round2(pay.basePay + pay.skillBonus + pay.extraBonus + pay.allowance - materialCost), settledAtMs: nowMs,
    }].slice(-30);
    c.activeShift = null;
    releaseLease(state);
    return { ok: true, text, ledger };
  };
  if (elapsed < CANCEL_FREE_MS) {
    creditWallet(state, shift.materialPaid, 'own');
    state.job.lastAt = shift.prevLastAt ?? '';
    // 不满 30 分钟取消不算一次出工：不记次品，也不记垫资成本
    return withNotes(notes, done(null, { basePay: 0, skillBonus: 0, extraBonus: 0, allowance: 0 }, 0,
      [{ kind: 'income', amount: shift.materialPaid, payee: '材料铺', note: `取消开班退回材料垫资：${tpl.name}`, purpose: 'career_material_refund' }],
      `开工不满 30 分钟，取消了「${tpl.name}」这一班：材料垫资 ¥${shift.materialPaid} 全额退回，今天的出工名额也还回来。`));
  }
  const pay = settleShiftPay(c, shift, opts.rng?.() ?? Math.random(), clamp(elapsed / MIN_MS / Math.max(1, shift.effectiveMinutes), 0, 1) * CANCEL_PRORATE);
  const credit = pay.gross;
  if (credit > 0) creditWallet(state, credit, 'own', { countAsEarned: true });
  return withNotes(notes, done(pay.grade, pay, shift.materialPaid,
    credit > 0 ? [{ kind: 'income', amount: credit, payee: '雇主', note: `早退六折结算：${tpl.name}`, purpose: 'career_shift' }] : [],
    `开工满 30 分钟后提前离开，「${tpl.name}」这一班按进度六折结算：${GRADE_LABEL[pay.grade]}，到手 ¥${credit}（含熟练工资 ¥${pay.skillBonus}，材料垫资 ¥${shift.materialPaid} 不退），今天的出工名额不退还。`));
}

/* ------------------------------------------------------------------ */
/* 正交专业工具                                                        */
/* ------------------------------------------------------------------ */

/** 首件按专业工具算，桥接架不占资格。跨专业共用一次，工龄替代道也计入。 */
function starterOffer(c?: DlcCareerState) {
  const used = !!(c?.tools.starterDiscountUsed || c?.tools.ownedIds.length);
  const days = round2(Object.values(c?.domainWorkdays ?? {}).reduce<number>((sum, n) => sum + (n ?? 0), 0));
  const eligible = !used && days < 20;
  const price = CAREER_TOOLS.find(t => t.tier === 't1')!.price;
  const discount = eligible ? price / 2 : 0;
  const status = used ? '已有购置记录，优惠已结束' : days >= 20 ? '已满 20 天，优惠已结束' : '可享首件半价';
  const text = `入行支持 · ${status}。专业工龄合计 ${days} 天，未满 20 天且从未购专业工具时，首购一件基础工具半价（原价 ¥${price}，当前实付 ¥${price - discount}）。仅用自有资金，四专业共一次，先买进阶工具即失去资格。桥接架另计。`;
  return { text, discount };
}

/**
 * 购装工具：传入的 id 若未持有先买入（自有资金），再把该专业启用列表整体替换为这组 id；
 * 传入 `tool-bridge` 买下便携工具桥接架，解锁全专业「1 效率 + 1 品控」双槽；升进阶档保留基础档可随时切回。
 */
export function equipCareerTools(state: LifeState, major: string, toolIds: string[], now: Date): CareerActionResult {
  const c = ensureDlcCareerState(state, now.getTime());
  const wantsBridge = toolIds.includes(CAREER_TOOL_BRIDGE.id);
  const ids = [...new Set(toolIds)].filter((id) => id !== CAREER_TOOL_BRIDGE.id);
  const specs = ids.map((id) => toolOf(id));
  if (ids.length && !majorSpec(major)) return fail('装备专业工具需要指定专业。');
  if (specs.some((t) => !t || t.major !== major)) return fail('有不认识的工具，或工具不属于这个专业。');
  const bridge = c.tools.bridgeOwned || wantsBridge;
  const eff = specs.filter((t) => t!.group === 'efficiency').length;
  if (ids.length > 2) return fail('每个专业最多同时启用 2 件工具。');
  if (!bridge && ids.length > 1) return fail('没有便携工具桥接架时，每个专业只能启用 1 件工具。');
  if (eff > 1 || ids.length - eff > 1) return fail('效率组（省时 / 省力）与品控组（质量 / 稳定）各自只能启用 1 件。');
  const toBuy = specs.filter((t) => !c.tools.ownedIds.includes(t!.id)) as CareerToolSpec[];
  const bridgeCost = wantsBridge && !c.tools.bridgeOwned ? CAREER_TOOL_BRIDGE.price : 0;
  const starter = toBuy.find(t => t.tier === 't1');
  const discount = starter ? starterOffer(c).discount : 0;
  const detail = discount ? `（${starter!.name}首件半价，减 ¥${discount}）` : '';
  const total = toBuy.reduce((n, t) => n + t.price, 0) + bridgeCost - discount;
  if (total > 0 && !debitWallet(state, { amount: total, scope: 'own_only' }).ok) {
    return fail(`自有资金不够（需要 ¥${total}）${detail}，工具只能用自有资金购买。攒够后可重试。`);
  }
  if (toBuy.length) c.tools.starterDiscountUsed = true;
  c.tools.ownedIds = [...c.tools.ownedIds, ...toBuy.map((t) => t.id)];
  c.tools.bridgeOwned = bridge;
  // 只传桥接架时仅购买，不改动该专业已启用的工具；传空列表才是卸下
  if (ids.length) c.tools.equippedByMajor[major] = ids;
  else if (!wantsBridge && majorSpec(major)) delete c.tools.equippedByMajor[major];
  const bought = [...toBuy.map((t) => t.name), ...(bridgeCost ? [CAREER_TOOL_BRIDGE.name] : [])];
  const equippedNames = ids.length || !wantsBridge ? `「${majorLabel(major)}」现在启用：${specs.map((t) => t!.name).join('、') || '无'}。` : '';
  return {
    ok: true, paid: total, name: bought.join('、'),
    text: `${bought.length ? `买下了${bought.join('、')}${detail}，自有资金实付 ¥${total}。` : ''}${equippedNames}`,
    ledger: total > 0 ? [{ kind: 'expense', amount: total, payee: '工具铺', note: `购置：${bought.join('、')}${detail}`, purpose: 'career_tool' }] : [],
  };
}

/* ------------------------------------------------------------------ */
/* 资质点与带薪休整                                                    */
/* ------------------------------------------------------------------ */

/** 资质点：正式高级 2 分；正式初 / 中级与中 / 高级宽限期 1 分；初级宽限与无证 0 分。 */
export function careerLeaveQuota(state: LifeState): { points: number; days: number } {
  let points = 0;
  for (const cert of Object.values(state.dlcCareer?.certs ?? {})) {
    if (!cert?.level || cert.status === 'unlicensed') continue;
    points += cert.status === 'formal' ? (cert.level === 'senior' ? 2 : 1) : cert.level === 'junior' ? 0 : 1;
  }
  return { points, days: LEAVE_TIERS.find(([need]) => points >= need)?.[1] ?? 0 };
}

/** 某专业此刻能否请带薪休整（防白嫖）：持有正式资格，且「当月已完成 ≥1 个该专业正式班」或「资格已持有 ≥7 天且本专业工龄 ≥5 天」。 */
function leaveEligible(c: DlcCareerState, major: string, monthKey: string, nowMs: number): boolean {
  const cert = c.certs[major];
  if (!cert?.level || cert.status !== 'formal') return false;
  const workedThisMonth = c.monthlyFormalShifts.monthKey === monthKey ? c.monthlyFormalShifts.byMajor[major] ?? 0 : 0;
  return workedThisMonth >= 1
    || (nowMs - cert.obtainedAtMs >= LEAVE.minHeldDays * DAY_MS && domainDays(c, major) >= LEAVE.minDomainDays);
}

/** 构建只读带薪休假视图（供面板与提示层共用，严格不懒创建 dlcCareer）。 */
export function buildPaidLeaveView(
  state: LifeState,
  todayKey: string,
  opts?: { dlcCareerAcademyEnabled?: boolean; nowMs?: number },
): PaidLeaveView {
  const stats = getPaidLeaveMonthStats(state, todayKey);
  const baseStatus = getPaidLeaveBaselineStatus(state, todayKey);
  const dlcAcademyEnabled = Boolean(opts?.dlcCareerAcademyEnabled);
  const c = dlcAcademyEnabled ? state.dlcCareer : undefined;
  const quota = dlcAcademyEnabled ? careerLeaveQuota(state) : { points: 0, days: 0 };
  const academyBoostCap = Math.min(quota.days, 5);
  const plBoost = state.job?.paidLeave?.monthKey === stats.monthKey ? state.job.paidLeave.academyBoostUsed : 0;
  const dlcBoost = c?.leave?.monthKey === stats.monthKey ? Math.max(0, Math.round(Number(c.leave.usedTotal) || 0)) : 0;
  const academyBoostUsed = dlcAcademyEnabled ? Math.min(academyBoostCap || 5, Math.max(plBoost, dlcBoost)) : 0;
  const nowMs = opts?.nowMs ?? Date.now();
  const academyEligible = Boolean(
    dlcAcademyEnabled
    && c
    && academyBoostCap > 0
    && CAREER_LAUNCH_MAJORS.some((m) => leaveEligible(c, m, stats.monthKey, nowMs)),
  );
  const academyBoostHasSlot = academyEligible && academyBoostUsed < academyBoostCap;
  const referencePay = baseStatus.valid
    ? (academyBoostHasSlot ? Math.max(baseStatus.baseline!.standardNetPay, LEAVE.pay) : baseStatus.baseline!.standardNetPay)
    : (academyBoostHasSlot ? LEAVE.pay : null);
  return {
    monthKey: stats.monthKey,
    todayKey,
    limit: PAID_LEAVE_MONTHLY_LIMIT,
    used: stats.used,
    remaining: stats.remaining,
    daysThisMonth: stats.daysThisMonth,
    isLeaveToday: isPaidLeaveDay(state, todayKey),
    isWeekend: isWeekendDayKey(todayKey),
    referencePay,
    baselineValid: baseStatus.valid,
    baselineExpired: baseStatus.expired,
    baselineJobName: baseStatus.baseline?.jobName ?? '',
    baselineDayKey: baseStatus.baseline?.dayKey ?? '',
    dlcAcademyEnabled,
    academyBoostCap,
    academyBoostUsed,
    academyEligible,
  };
}

/** 统一月度 8 天带薪休假执行器：融合三期职业学院前 2/3/5 次休整增益，共享同一 8 天硬顶与当日互斥锁。 */
export function applyUnifiedPaidLeave(
  state: LifeState,
  now: Date,
  opts: {
    dayKey?: string;
    phase?: 'home' | 'staying' | 'traveling';
    wakeHm?: string;
    dlcCareerAcademyEnabled?: boolean;
    preferredMajor?: string;
    fromCareerTool?: boolean;
    careerOpts?: CareerOptions;
  } = {},
): PaidLeaveResult & { notes?: CareerNote[]; ledger?: CareerActionResult['ledger'] } {
  const nowMs = now.getTime();
  const dlcEnabled = Boolean(opts.dlcCareerAcademyEnabled);
  const today = opts.dayKey && /^\d{4}-\d{2}-\d{2}$/.test(opts.dayKey)
    ? opts.dayKey
    : resolveCareerDayKey(nowMs, opts.careerOpts, state);
  const effectiveCareerOpts: CareerOptions = { ...(opts.careerOpts ?? {}), dayKey: today };
  const notes = dlcEnabled && state.dlcCareer ? settleDlcCareerAt(state, now, effectiveCareerOpts) : [];
  const monthKey = today.slice(0, 7);

  let academy: PaidLeaveAcademyAdapter | undefined;
  if (dlcEnabled && state.dlcCareer) {
    const c = state.dlcCareer;
    const quota = careerLeaveQuota(state);
    const tierCap = Math.min(quota.days, 5);
    const plBoost = state.job?.paidLeave?.monthKey === monthKey ? state.job.paidLeave.academyBoostUsed : 0;
    const dlcBoost = c.leave.monthKey === monthKey ? Math.max(0, Math.round(Number(c.leave.usedTotal) || 0)) : 0;
    const boostUsed = Math.max(plBoost, dlcBoost);
    const pref = String(opts.preferredMajor ?? '').trim();
    const eligibleMajor = pref
      ? (leaveEligible(c, pref, monthKey, nowMs) ? pref : null)
      : (CAREER_LAUNCH_MAJORS.find((m) => leaveEligible(c, m, monthKey, nowMs)) ?? null);
    let rejectReason = '';
    let downgradeNote = '';
    if (tierCap === 0 || boostUsed >= tierCap || boostUsed >= 5) {
      rejectReason = `本月的带薪休整额度不够了（资质点 ${quota.points}，每月 ${quota.days} 天，已休 ${boostUsed} 天）。`;
      if (opts.fromCareerTool || pref) {
        downgradeNote = `本月学院休整增益次数已满（资质点 ${quota.points}，每月 ${quota.days} 次，已用 ${boostUsed} 次）`;
      }
    } else if (!eligibleMajor) {
      rejectReason = '请带薪休整需要对应专业的正式资格，并且本月已完成至少 1 个该专业正式班，或资格已持有 ≥7 天且本专业工龄 ≥5 天。';
      if (pref) {
        const prefLabel = majorLabel(pref);
        downgradeNote = `所选专业「${prefLabel}」暂未满足学院休整条件：须持该专业正式资格，且本月已完成至少 1 个正式班或资格已持有 ≥7 天且本专业工龄 ≥5 天`;
      } else if (opts.fromCareerTool) {
        downgradeNote = '暂无满足学院休整条件的专业（须持正式资格且本月已完成至少 1 个正式班，或资格已持有 ≥7 天且本专业工龄 ≥5 天）';
      }
    }
    academy = {
      enabled: true,
      tierCap,
      boostUsed,
      eligibleMajor,
      eligibleMajorLabel: eligibleMajor ? majorLabel(eligibleMajor) : undefined,
      fallbackPay: LEAVE.pay,
      rejectReason,
      ...(downgradeNote ? { downgradeNote } : {}),
      applyBoost: (day: string, mKey: string, ms: number) => {
        if (!eligibleMajor) return;
        const prevUsedByMajor = c.leave.monthKey === mKey ? c.leave.usedByMajor : {};
        c.leave = {
          monthKey: mKey,
          usedTotal: boostUsed + 1,
          usedByMajor: { ...prevUsedByMajor, [eligibleMajor]: (prevUsedByMajor[eligibleMajor] ?? 0) + 1 },
          leaveDays: Array.from(new Set([...c.leave.leaveDays, day])).sort().slice(-40),
          activeMajorKey: eligibleMajor,
        };
        c.fatigue.byMajor[eligibleMajor] = clamp100(fatigueOf(c, eligibleMajor, day) - LEAVE.fatigue);
        state.vitals.energy = clamp100(state.vitals.energy + LEAVE.energy);
        state.moodlets = state.moodlets.filter((m) => m.id !== `m-career-leave-${day}`);
        state.moodlets.push({
          id: `m-career-leave-${day}`,
          source: 'career_leave',
          text: '带薪休整了一天，松快多了',
          kind: 'good',
          expiresAt: new Date(ms + LEAVE.moodHours * HOUR_MS).toISOString(),
        });
      },
    };
  } else if (dlcEnabled && opts.fromCareerTool) {
    const quota = careerLeaveQuota(state);
    academy = {
      enabled: true,
      tierCap: 0,
      boostUsed: 0,
      eligibleMajor: null,
      fallbackPay: LEAVE.pay,
      rejectReason: `本月的带薪休整额度不够了（资质点 ${quota.points}，每月 ${quota.days} 天，已休 0 天）。`,
      downgradeNote: `当前资质点 ${quota.points}，尚未解锁学院休整增益`,
      applyBoost: () => {},
    };
  }

  const res = applyPaidLeave(state, now, {
    dayKey: today,
    phase: opts.phase,
    wakeHm: opts.wakeHm,
    academy,
    fromCareerTool: opts.fromCareerTool,
  });

  if (!res.ok) {
    return { ...res, notes };
  }
  const ledger: CareerActionResult['ledger'] = [{
    kind: 'income',
    amount: res.pay,
    payee: '雇主',
    note: res.note,
    purpose: res.purpose,
  }];
  return { ...res, notes, ledger };
}

/** 带薪休整（统一走 8 天带薪休假核心逻辑，优先将传入专业作为学院休整增益归属）。 */
export function takeCareerLeave(state: LifeState, major: string, now: Date, opts: CareerOptions = {}): CareerActionResult {
  const res = applyUnifiedPaidLeave(state, now, {
    dayKey: opts.dayKey,
    phase: opts.phase,
    dlcCareerAcademyEnabled: true,
    preferredMajor: major,
    fromCareerTool: true,
    careerOpts: opts,
  });
  const notes = res.notes ?? [];
  if (!res.ok) return withNotes(notes, fail(res.reason ?? '暂时不能请带薪休整。'));
  return withNotes(notes, {
    ok: true,
    text: res.text,
    ledger: res.ledger,
  });
}

/* ------------------------------------------------------------------ */
/* 每日兼职                                                            */
/* ------------------------------------------------------------------ */

/** 今日还能接几单兼职：带薪休假日 0；已出正式班 1；普通日 2。 */
function partTimeLeft(state: LifeState, c: DlcCareerState | undefined, today: string): number {
  if (isPaidLeaveDay(state, today)) return 0;
  const done = c && c.partTime.dateKey === today ? c.partTime.completedIds.length : 0;
  return Math.max(0, (state.job.lastAt === today ? PART_TIME_DAILY_AFTER_SHIFT : PART_TIME_DAILY) - done);
}

/** 接兼职：定额直给薪资（无任何倍率），进行期间独占忙碌；跨午夜归属 startedDay。 */
export function startCareerPartTime(state: LifeState, offerId: string, now: Date, opts: CareerOptions = {}): CareerActionResult {
  const nowMs = now.getTime();
  const notes = settleDlcCareerAt(state, now, opts);
  const busy = careerBusyReason(state, now, '做兼职');
  if (busy) return withNotes(notes, fail(busy));
  const today = resolveCareerDayKey(nowMs, opts, state);
  if (isPaidLeaveDay(state, today)) return withNotes(notes, fail('今天是带薪休假日，不能接兼职。'));
  const offer = careerPartTimeBoard(today).find((t) => t.id === offerId);
  if (!offer) return withNotes(notes, fail('今天的兼职板没有这一单，零点会翻新。'));
  // 同一单兼职当天只能做一次
  if (state.dlcCareer?.partTime.dateKey === today && state.dlcCareer.partTime.completedIds.includes(offerId)) return withNotes(notes, fail('这一单兼职今天已经做过了，换一单吧。'));
  if (partTimeLeft(state, state.dlcCareer, today) <= 0) {
    return withNotes(notes, fail(state.job.lastAt === today ? '今天已经出过正式班，最多再接 1 单兼职。' : '今天的 2 单兼职都做完了，明天再来。'));
  }
  if (state.vitals.energy < offer.energyCost) return withNotes(notes, fail(`精力不够做这单兼职（需要 ${offer.energyCost}）。`));
  const work = burden(state, now, offer.minutes, offer.energyCost, opts.ext);
  debitOpeningEnergy(state, work.direct);
  const c = ensureDlcCareerState(state, nowMs);
  if (c.partTime.dateKey !== today) c.partTime = { dateKey: today, completedIds: [], activeOffer: null };
  const endsAtMs = nowMs + offer.minutes * MIN_MS;
  c.partTime.activeOffer = {
    offerId: offer.id, name: offer.name, major: offer.major, pay: offer.pay, minutes: offer.minutes,
    energyCost: offer.energyCost, fatigueGain: offer.fatigueGain, startedAtMs: nowMs, endsAtMs, startedDay: today,
  };
  setLease(state, 'dlc_career_part_time', 'exclusive', offer.name, nowMs, endsAtMs);
  return withNotes(notes, { ok: true, text: `接下了兼职「${offer.name}」，${work.text}，收入 ¥${offer.pay}。`, until: new Date(endsAtMs).toISOString() });
}

/* ------------------------------------------------------------------ */
/* 预计算看板与动态摘要（纯中文）                                       */
/* ------------------------------------------------------------------ */

interface BoardRow { payKey?:string; expectedNet?:number; name: string; text: string; risk: boolean; blocked: string; directWhale?: DirectWhaleInfo }

export interface CareerBoard {
  text: string;
  recommendedActions: string[];
  groups: { title: string; jobs: BoardRow[]; tools: string[] }[];
  current: string[];
  starter: string;
  partTime: BoardRow[];
}

/** 执业看板：资格 / 工单准入 / 三日考场 / 复核补考通道 / 今日兼职 / 休整额度 / 工具，附 1–2 条纯中文建议。 */
export function buildCareerBoard(state: LifeState, now: Date, opts: CareerOptions = {}): CareerBoard {
  const nowMs = now.getTime();
  const c = state.dlcCareer;
  const today = resolveCareerDayKey(nowMs, opts, state);
  const tips: string[] = [];
  const lines = [`【三期执业体系】自有资金 ¥${round2(state.money.ownCash ?? 0)} · 精力 ${Math.round(state.vitals.energy)} · 今日出工名额 ${state.job.lastAt === today ? '已用' : '可用'}`];
  const current: string[] = [];
  const last = c?.history.at(-1);
  if (last?.wage && last.grade) {
    lines.push(`最近工资单：${last.dateKey} ${last.shiftName} · ${careerWageText(last)}`);
  }
  const shift = c?.activeShift;
  // 被动面板读取不推进世界，未到下一跳的清醒工作仍需计算，不能把开工直耗再扣一次。
  const remainingWork = (start: number, end: number) => {
    const from = Math.min(nowMs, Math.max(start, Date.parse(state.updatedAt)));
    return burden(state, new Date(from), Math.max(0, (end - from) / MIN_MS), 0, opts.ext);
  };
  const review = payrollReviewText(state, 'career');
  if (review) lines.push(review);
  const issue = shift && careerQuoteIssue(shift);
  if (issue) {
    current.push(issue);
    lines.push(issue);
  } else if (shift) {
    if (shift.phase === 'duty_break') {
      current.push(`「${shiftTitle(shift)}」基础班已结薪，休整还剩 ${Math.max(0, Math.ceil(((shift.dutyBreakEndsAtMs ?? nowMs) - nowMs) / MIN_MS))} 分钟。可收工或自主休息，续班按此刻状态另算。`);
      const quotes = [OVERTIME.min, OVERTIME.max].map(m => quoteOvertime(state, shift, m, now, opts.ext));
      for (const q of quotes) current.push(q.text + (q.blocked ? ` · ${q.blocked}` : ''));
      tips.push(quotes[0].blocked || (quotes[0].work.risk ? '续班预计余量低于 20，可以直接收工或先歇歇。' : '正在工间休整，可收工或根据精力决定是否续班。'));
    } else {
      const overtime = shift.phase === 'overtime';
      const end = overtime ? shift.overtimeEndsAtMs! : shift.baseEndsAtMs;
      const rest = remainingWork(overtime ? shift.overtimeStartedAtMs! : shift.startedAtMs, end);
      const preview = overtime ? null : shiftPayPreview(c, shift);
      const income = preview?.net ?? overtimePay(shift, shift.overtimeMinutesPlanned ?? 0, shift.overtimeStartFatigue ?? fatigueOf(c!, shift.major));
      current.push(`「${shiftTitle(shift)}」${overtime ? '续班中' : '进行中'}，剩 ${Math.max(0, Math.ceil((end - nowMs) / MIN_MS))} 分钟，开工已扣精力。还会自然衰减约 ${round1(rest.natural)}，下班约余 ${rest.left}${rest.risk ? '（低于 20）' : ''}，锁定班薪 ¥${lockedBase(shift)}，预计${overtime ? '另得' : '净得'} ¥${income}。`);
      if (preview) current.push(`${preview.text}，已垫材料 ¥${shift.materialPaid}，周期奖 ¥${preview.bonus}。`);
      tips.push(rest.risk ? '这段工作结束预计精力低于 20，收工后留意恢复。' : '有一班正式工还没收尾，先等它结束。');
    }
    lines.push(...current);
  }
  const exam = c?.activeExam;
  if (exam) {
    lines.push(`进行中：${majorLabel(exam.major)}${LEVEL_LABEL[exam.level]}资格考试，约 ${Math.max(1, Math.ceil((exam.endsAtMs - nowMs) / MIN_MS))} 分钟后出成绩。`);
    if (tips.length === 0) tips.push(`正在考试，等成绩出来再安排下一步。`);
  }
  const offer = c?.partTime.activeOffer;
  if (offer) {
    const rest = remainingWork(offer.startedAtMs, offer.endsAtMs);
    const text = `兼职「${offer.name}」进行中，剩 ${Math.max(0, Math.ceil((offer.endsAtMs - nowMs) / MIN_MS))} 分钟，开工已扣精力。还会自然衰减约 ${round1(rest.natural)}，下班约余 ${rest.left}${rest.risk ? '（低于 20）' : ''}，净得 ¥${offer.pay}。`;
    current.push(text);
    lines.push(text);
    if (tips.length === 0) tips.push(rest.risk ? '兼职结束预计精力低于 20，收工后留意恢复。' : '正在做兼职，做完再看别的安排。');
  }

  const board = careerExamBoard(today);
  const groups: CareerBoard['groups'] = [];
  const starter = starterOffer(c);
  const axes = { time: '省时', effort: '省力', quality: '质量', stability: '稳定' };
  const tiers = { unlicensed_odd: '无证零活', unlicensed_skilled: '无证熟练', assist: '协助', typical: '典型', core: '核心' };
  const modes = { normal: '普通', duty: '值守', intense: '高强度' };
  let openShift: string | undefined;
  let bestHourly = 0;
  let risky = false;
  if (opts.payPending) lines.push(opts.payPending);
  else lines.push('按此刻开工估算，减负只减正式班直耗，减耗按时段计入自然衰减；未计休整恢复。预计净得按品质加权，减去垫料，只计本班应发的周期奖。');
  for (const spec of CAREER_MAJOR_SPECS) {
    const cert = c?.certs[spec.id];
    const certText = cert?.level && cert.status !== 'unlicensed'
      ? `${LEVEL_LABEL[cert.level]}${STATUS_LABEL[cert.status]}（剩 ${Math.max(0, Math.ceil((cert.expiresAtMs - nowMs) / DAY_MS))} 天）`
      : STATUS_LABEL.unlicensed;
    const fatigue = c ? fatigueOf(c, spec.id, today) : 0;
    const title = `${spec.label} · ${certText} · 熟练 ${round1(majorSkill(state, spec))} · 疲劳 ${round1(fatigue)}${fatigue >= 60 ? `（折薪至 ${fatiguePayMult(fatigue) * 100}%）` : ''}`;
    lines.push(`■ ${spec.id} ${title} · ${spec.certLineName} · 本专业工龄 ${round1(c ? domainDays(c, spec.id) : 0)} · 理论 ${round1(majorTheory(state, spec))}`);
    const jobs = spec.shifts.map(tpl => {
      const quote = quoteCareerShift(state, spec, tpl, now, opts);
      const { work, net } = quote;
      const blocked = quote.blocked || (opts.payPending ? '工资待核价' : '');
      const text = opts.payPending ? work.text+' · 垫料 ¥'+tpl.materialCost : quote.text;
      const name = `${tiers[tpl.tier]}${tpl.tier === 'typical' || tpl.tier === 'core' ? modes[tpl.mode] : ''} · ${tpl.name}`;
      const directWhale = directWhaleForCareerShift(tpl.id, tpl.basePay, tpl.materialCost);
      lines.push(`  ${tpl.id} ${name}：${text} · ${directWhale.badge} · ${blocked || '可接'}`);
      if (!blocked && work.risk) risky = true;
      if (!blocked && !work.risk && net / work.minutes > bestHourly) {
        bestHourly = net / work.minutes;
        openShift = `「${tpl.name}」（${work.minutes} 分钟，下班约余 ${round1(work.remaining)}，预计净得 ¥${net}）`;
      }
      return { name, text, blocked, risk: work.risk, directWhale,
        ...(!blocked ? {payKey:'shift:'+spec.id+':'+tpl.id, expectedNet:net} : {}) };
    });
    const tools = CAREER_TOOLS.filter(t => t.major === spec.id).map(t => {
      const price = t.price - (t.tier === 't1' ? starter.discount : 0);
      const status = c?.tools.equippedByMajor[spec.id]?.includes(t.id) ? '已启用' : c?.tools.ownedIds.includes(t.id) ? '已购' : `¥${price}`;
      const text = `${axes[t.axis]}·${t.tier === 't1' ? '基础' : '进阶'} ${t.name} ${status}`;
      lines.push(`  ${t.id} ${text}`);
      return text;
    });
    groups.push({ title, jobs, tools });
  }
  if (risky && tips.length === 0) tips.push(openShift ? `有些班下班精力会低于 20，可考虑${openShift}。` : '可开的正式班下班精力都低于 20，建议先休息再看。');

  lines.push('■ 三日考场（全天可考，零点翻新）：');
  board.forEach((tags, i) => lines.push(`  ${BOARD_DAY_NAMES[i]}：${tags.join('、')}`));
  const green: string[] = [];
  let examTip: string | null = null;
  for (const spec of CAREER_MAJOR_SPECS) {
    const cert = c?.certs[spec.id];
    if (!c || !cert?.level) continue;
    if (cert.status === 'grace') {
      green.push(`${spec.label}${LEVEL_LABEL[cert.level]}补考 ¥${CAREER_EXAM_SPECS[cert.level].makeupFee}（剩 ${cert.retakesLeft} 次机会，${Math.max(0, Math.ceil((cert.expiresAtMs - nowMs) / DAY_MS))} 天内）`);
      examTip ??= `${spec.label}${LEVEL_LABEL[cert.level]}资格在宽限期，可以花 ¥${CAREER_EXAM_SPECS[cert.level].makeupFee} 参加补考。`;
    } else if (cert.expiresAtMs - nowMs <= REVIEW_WINDOW_DAYS * DAY_MS) {
      green.push(`${spec.label}${LEVEL_LABEL[cert.level]}复核 ¥${CAREER_EXAM_SPECS[cert.level].reviewFee}`);
      examTip ??= `${spec.label}${LEVEL_LABEL[cert.level]}资格快到期了，可以花 ¥${CAREER_EXAM_SPECS[cert.level].reviewFee} 参加复核。`;
    }
  }
  if (green.length) lines.push(`  绿色通道（免排表）：${green.join('；')}`);
  if (tips.length === 0 && examTip) tips.push(examTip);
  if (tips.length < 2 && !exam && c) {
    for (const spec of CAREER_MAJOR_SPECS) {
      // 下一级：无有效资格 → 初级；否则在实际执业档位之上一级
      const held = effectiveLevel(c.certs[spec.id]);
      const lvl = held ? LEVELS[LEVELS.indexOf(held) + 1] : 'junior';
      if (lvl && !initialExamBlock(state, c, spec, lvl, today, nowMs)) {
        tips.push(`今天考场有${spec.label}${LEVEL_LABEL[lvl]}考位，考费 ¥${CAREER_EXAM_SPECS[lvl].fee}，可以去考。`);
        break;
      }
    }
  }

  const offers = careerPartTimeBoard(today);
  const left = partTimeLeft(state, c, today);
  lines.push(`■ 今日兼职（仅计本地自有资金；${isPaidLeaveDay(state, today) ? '带薪休假日不能接' : `今天还能接 ${left} 单`}）：`);
  const partTime = offers.map(t => {
    const work = burden(state, now, t.minutes, t.energyCost, opts.ext);
    const blocked = careerBusyReason(state, now, '做兼职') ? '忙碌中' : (left <= 0 ? '今日无名额'
      : c?.partTime.dateKey === today && c.partTime.completedIds.includes(t.id) ? '今日已完成'
      : state.vitals.energy < t.energyCost ? '开工精力不足' : '');
    const text = `${work.text} · 疲劳＋${t.fatigueGain} · 净得 ¥${t.pay}`;
    lines.push(`  ${t.id} ${t.name}：${text} · 仅本地自有 · ${blocked || '可接'}`);
    return { name: t.name, text, blocked, risk: work.risk,
      directWhale: { eligible: false, capped100: false, rawNetCents: 0, netCents: 0, badge: '仅本地自有', label: '仅计本地自有资金' } };
  });
  if (tips.length < 2 && !risky && openShift) tips.push(`今天还没出工，可以考虑${openShift}。`);
  const light = partTime.find(t => !t.blocked && !t.risk);
  if (tips.length < 2 && light) tips.push(`今天还能接 ${left} 单兼职，比如「${light.name}」。`);
  else if (tips.length < 2 && partTime.some(t => !t.blocked && t.risk)) tips.push('兼职预计精力低于 20，先歇一歇。');

  const quota = careerLeaveQuota(state);
  const used = c && c.leave.monthKey === today.slice(0, 7) ? c.leave.usedTotal : 0;
  lines.push(`■ 带薪休整：资质点 ${quota.points}，本月可用 ${quota.days} 天（已休 ${used} 天，全月硬顶 5 天）`);
  const owned = c?.tools.ownedIds ?? [];
  lines.push(`■ 专业工具：${c?.tools.bridgeOwned ? '已有便携工具桥接架（全专业双槽）' : '未购桥接架（每专业 1 槽）'}${owned.length ? `；已购 ${owned.length} 件` : ''}`);
  for (const spec of CAREER_MAJOR_SPECS) {
    const equipped = c?.tools.equippedByMajor[spec.id] ?? [];
    if (equipped.length) lines.push(`  ${spec.label}启用：${equipped.map((id) => toolOf(id)?.name ?? id).join('、')}`);
  }
  lines.push(starter.text, `${CAREER_TOOL_BRIDGE.id} 便携工具桥接架 ¥${CAREER_TOOL_BRIDGE.price}，购装时传所选专业与工具编号。`);
  if (tips.length === 0 && c && CAREER_LAUNCH_MAJORS.some(major => fatigueOf(c, major, today) >= 60)) tips.push('有专业的疲劳已经偏高，接活会按九折或八五折折薪，先歇一歇或做点兼职。');
  if (tips.length < 2 && !shift && !exam && !offer && !isPaidLeaveDay(state, today) && quota.days > used && state.job.lastAt !== today) {
    if (CAREER_LAUNCH_MAJORS.some((m) => c && leaveEligible(c, m, today.slice(0, 7), nowMs))) tips.push(`本月还能带薪休整 ${Math.min(quota.days, 5) - used} 天，休整日有 ¥${LEAVE.pay} 工资并大幅降疲劳。`);
  }
  if (tips.length < 2 && state.vitals.energy < 12) tips.push('精力偏低，先吃点东西或歇一歇。');
  if (tips.length === 0) tips.push('眼下一时没有合适的执业安排，可以去挣钱、上学或歇一歇。');
  return { text: lines.join('\n'), recommendedActions: tips.slice(0, 2), groups, current, starter: starter.text, partTime };
}

/** 动态摘要（≤180 字）：纯中文状态概括 + 1 条预计算建议。 */
export function buildCareerAcademySummary(state: LifeState, now: Date, opts: CareerOptions = {}): string {
  const board = buildCareerBoard(state, now, opts);
  const c = state.dlcCareer;
  const today = resolveCareerDayKey(now.getTime(), opts, state);
  const certs = CAREER_MAJOR_SPECS.map((spec) => {
    const cert = c?.certs[spec.id];
    return cert?.level && cert.status !== 'unlicensed' ? `${spec.label}${LEVEL_LABEL[cert.level]}${STATUS_LABEL[cert.status]}` : null;
  }).filter((x): x is string => Boolean(x));
  const parts = [
    certs.length ? certs.join('；') : '四大专业都还没有执业资格',
    state.job.lastAt === today ? '今日已出工' : '今日未出工',
    `考场今日 ${careerExamBoard(today)[0].length} 类考位`,
    `兼职还能接 ${partTimeLeft(state, c, today)} 单`,
  ];
  const quota = careerLeaveQuota(state);
  parts.push(`本月休整可用 ${quota.days} 天`);
  return `【三期职业】${parts.join('，')}。建议：${board.recommendedActions[0]}`.slice(0, 180);
}
