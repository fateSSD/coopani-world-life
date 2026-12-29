/**
 * 三期职业拓展 DLC · 独立专业学校状态机（阶段 1）。
 *
 * 纯业务模块：不碰 IO，所有扣费只走 ownCash，全部状态写入由 world.ts 用 runStateMutation 包串行事务；
 * 失败一律在写入前返回，零变更。课程与考试期间登记顶层 busyLease(mode: 'exclusive')。
 */
import {
  CAREER_MAJOR_SPECS, CAREER_SCHOOL_TIER_SPECS, CAREER_SUPPLIES, careerCourseName,
  type CareerMajorSpec, type CareerSchoolTierSpec, type CareerSupplySpec,
} from './dlc-career-data.ts';
import {
  CAREER_SCHOOL_TIERS, careerDayKey, ensureDlcCareerState,
  type CareerActiveClass, type CareerActiveSchoolExam, type CareerSchoolEnrollment,
  type CareerSchoolTier, type DlcCareerState,
} from './dlc-career-types.ts';
import { applyControlledCareerGrowth, busyRefusal, isBusy, type LifeState, type SkillDomain } from './state.ts';
import { debitWallet } from './wallet.ts';

const MAX_ENROLLMENTS = 2;
const DAILY_LESSONS = 2;
const DAILY_SELF_STUDY_PER_BOOK = 2;
/** 第 1 节理论 1.2x，第 2 节实操 0.8x */
const LESSON_MULT: Record<1 | 2, number> = { 1: 1.2, 2: 0.8 };
/** 教材在理论课的加成；器具在实操课的满配加成（仅持基础器具上专业/研修课按 0.5 半配，理论仍 +1.5）。 */
const BOOK_CLASS_BONUS = { theory: 2.5, skill: 2, insight: 1 };
const KIT_CLASS_BONUS = { theory: 1.5, skill: 2 };
const PLACEMENT_EXAM = { minutes: 20, energy: 3 };
const GRAD_EXAM = { minutes: 30, energy: 5 };
const SELF_STUDY = { energy: 4, fun: 2, moodHours: 3 };

const DAY_MS = 24 * 3_600_000;
const round1 = (n: number): number => Math.round(n * 10) / 10;
const clamp100 = (n: number): number => Math.max(0, Math.min(100, n));

export interface CareerActionResult {
  ok: boolean;
  reason?: string;
  text?: string;
  /** 报名 / 购置成功时的实付金额与名称（world.ts 据此记 own 账本） */
  paid?: number;
  name?: string;
  until?: string;
  [key: string]: unknown;
}

interface SchoolOptions {
  rnd?: () => number;
  atHome?: boolean;
  /** 指定专业 / 阶梯：上课、毕业考按此精确选课（同时在读 2 门时用） */
  major?: string;
  tier?: CareerSchoolTier;
}

/* ------------------------------------------------------------------ */
/* 基础读取                                                            */
/* ------------------------------------------------------------------ */

function majorSpec(major: string): CareerMajorSpec | undefined {
  return CAREER_MAJOR_SPECS.find((m) => m.id === major && m.enabledInPhase !== 'reserved');
}

function tierSpec(tier: string): CareerSchoolTierSpec | undefined {
  return CAREER_SCHOOL_TIER_SPECS.find((t) => t.tier === tier);
}

function majorSkill(state: LifeState, spec: CareerMajorSpec): number {
  return state.dlcCareer?.extraSkills?.[spec.skillKey] ?? state.skills?.[spec.skillKey as SkillDomain] ?? 0;
}

/** 本专业理论 = 学识域点数（knowledgeSystem.allocated[domain]）。 */
function majorTheory(state: LifeState, spec: CareerMajorSpec): number {
  return state.knowledgeSystem?.allocated?.[spec.knowledgeDomain] ?? 0;
}

function courseTitle(major: string, tier: CareerSchoolTier): string {
  return careerCourseName(majorSpec(major)?.label ?? major, tier);
}

function liveEnrollments(c: DlcCareerState | undefined, nowMs: number): CareerSchoolEnrollment[] {
  return (c?.school.enrollments ?? []).filter((e) => e.expiresAtMs > nowMs);
}

/**
 * 选课：传入 major / tier 时精确匹配，对不上返回 null；都不传时自动排课——
 * 优先上课时少的那门，再按到期先后，确定性。
 */
function pickEnrollment(
  c: DlcCareerState, nowMs: number, opts: SchoolOptions, canTake: (e: CareerSchoolEnrollment) => boolean,
): CareerSchoolEnrollment | null | undefined {
  const live = liveEnrollments(c, nowMs);
  if (opts.major || opts.tier) {
    return live.find((e) => e.major === (opts.major || e.major) && e.tier === (opts.tier || e.tier) && canTake(e)) ?? null;
  }
  return live.filter(canTake)
    .sort((a, b) => a.lessonsDone - b.lessonsDone || a.expiresAtMs - b.expiresAtMs || a.enrollmentId.localeCompare(b.enrollmentId))[0];
}

/** 学校阶段 1 自己登记的两类忙占租约；阶段 2 的排班 / 执照考试租约不归这里释放。 */
const SCHOOL_LEASE_KINDS: ReadonlySet<string> = new Set(['dlc_career_class', 'dlc_career_school_exam']);

function startLease(state: LifeState, kind: string, label: string, nowMs: number, endsAtMs: number): void {
  state.busyLease = {
    leaseId: `dlc-career-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    kind,
    mode: 'exclusive',
    until: new Date(endsAtMs).toISOString(),
    label,
    startedAt: new Date(nowMs).toISOString(),
  };
}

function releaseLease(state: LifeState): void {
  if (state.busyLease && SCHOOL_LEASE_KINDS.has(String(state.busyLease.kind))) state.busyLease = null;
}

/** 课程或考试进行中（到点结算后仍未结束）时所有学校写动作一律拒绝，防止重开后租约丢失时重复进入。 */
function schoolInProgress(c: DlcCareerState | undefined): string | null {
  return c?.school.activeClass || c?.school.activeSchoolExam ? '课程或考试还没结束，等下课、出成绩后再来。' : null;
}

/** 通过率：clamp(round(40 + 30·min(1, 熟练/目标) + 30·min(1, 见识/目标)) - penalty, 35, 95)。 */
function passChance(skill: number, insight: number, skillTarget: number, insightTarget: number, penalty = 0): number {
  const base = 40 + 30 * Math.min(1, skill / Math.max(1, skillTarget)) + 30 * Math.min(1, insight / Math.max(1, insightTarget));
  return Math.max(35, Math.min(95, Math.round(base) - penalty));
}

function prevTierOf(tier: CareerSchoolTier): CareerSchoolTier | null {
  const i = CAREER_SCHOOL_TIERS.indexOf(tier);
  return i > 0 ? CAREER_SCHOOL_TIERS[i - 1] : null;
}

/* ------------------------------------------------------------------ */
/* 时间推进结算                                                        */
/* ------------------------------------------------------------------ */

/**
 * 到点自动结算：下课写入课时、考试出成绩，并释放 busyLease。返回需要播报的中文文本。
 * 停表期间（pausedAtMs 非空）计时冻结，不结算。
 */
export function settleDlcCareerSchoolAt(state: LifeState, now: Date, rnd: () => number = Math.random): string[] {
  const c = state.dlcCareer;
  if (!c || c.pausedAtMs !== null) return [];
  const nowMs = now.getTime();
  const out: string[] = [];
  c.school.enrollments = c.school.enrollments.filter((e) => e.expiresAtMs > nowMs || e.enrollmentId === c.school.activeClass?.enrollmentId);

  const cls = c.school.activeClass;
  if (cls && cls.endsAtMs <= nowMs) {
    const spec = majorSpec(cls.major);
    const tier = tierSpec(cls.tier);
    if (spec && tier) {
      const curSkill = majorSkill(state, spec);
      const curTheory = majorTheory(state, spec);
      let rawSkill = tier.skillGain * LESSON_MULT[cls.lessonIndex];
      let rawTheory = tier.theoryGain * LESSON_MULT[cls.lessonIndex];
      let rawInsight = tier.insightGain * LESSON_MULT[cls.lessonIndex];
      if (cls.lessonIndex === 1) {
        const book = c.school.ownedSupplies.includes(`book-${cls.major}-adv`)
          || (tier.tier === 'basic' || tier.tier === 'hobby') && c.school.ownedSupplies.includes(`book-${cls.major}-base`);
        if (book) { rawTheory += BOOK_CLASS_BONUS.theory; rawSkill += BOOK_CLASS_BONUS.skill; rawInsight += BOOK_CLASS_BONUS.insight; }
      } else {
        const kitFull = c.school.ownedSupplies.includes(`kit-${cls.major}-adv`)
          || (tier.tier === 'basic' || tier.tier === 'hobby') && c.school.ownedSupplies.includes(`kit-${cls.major}-base`);
        const kitHalf = !kitFull && c.school.ownedSupplies.includes(`kit-${cls.major}-base`);
        if (kitFull || kitHalf) { rawTheory += KIT_CLASS_BONUS.theory; rawSkill += KIT_CLASS_BONUS.skill * (kitFull ? 1 : 0.5); }
      }
      const skillGain = Math.min(rawSkill, Math.max(0, tier.skillCap - curSkill));
      const overflowTheory = round1(Math.max(0, rawSkill - skillGain) * 0.45);
      let theoryGain = Math.min(round1(rawTheory + overflowTheory), Math.max(0, tier.theoryCap - curTheory));
      if (theoryGain < 1 && curTheory < 100) theoryGain = 1;
      const insightGain = round1(Math.min(rawInsight, Math.max(0, tier.insightCap - state.knowledge)));
      applyControlledCareerGrowth(state, `dlc-career:lesson:${cls.enrollmentId}:${cls.lessonIndex}`, {
        skillDomain: spec.skillKey as SkillDomain,
        skillDelta: round1(skillGain),
        knowledgeDomain: spec.knowledgeDomain,
        knowledgeDelta: theoryGain,
        generalKnowledgeDelta: insightGain,
      }, nowMs);
      const enrolled = c.school.enrollments.find((e) => e.enrollmentId === cls.enrollmentId);
      if (enrolled) enrolled.lessonsDone = Math.max(enrolled.lessonsDone, cls.lessonIndex);
      const done = enrolled?.lessonsDone ?? cls.lessonIndex;
      out.push(`「${courseTitle(cls.major, cls.tier)}」第 ${cls.lessonIndex} 节${cls.lessonIndex === 1 ? '理论课' : '实操课'}下课了：熟练 +${round1(skillGain)}、理论 +${theoryGain}、见识 +${insightGain}。`
        + (done >= 2 ? '两节课都修满了，可以参加毕业考。' : '还剩 1 节课。'));
    }
    c.school.activeClass = null;
    releaseLease(state);
  }

  const exam = c.school.activeSchoolExam;
  if (exam && exam.endsAtMs <= nowMs) {
    const spec = majorSpec(exam.major);
    const passed = rnd() * 100 < exam.passChance;
    if (exam.kind === 'placement') {
      if (passed) {
        const list = c.school.placementPassed?.[exam.major] ?? [];
        if (!list.includes(exam.tier)) c.school.placementPassed = { ...(c.school.placementPassed ?? {}), [exam.major]: [...list, exam.tier] };
      }
      out.push(passed
        ? `「${spec?.label ?? exam.major}${tierSpec(exam.tier)?.label ?? ''}」插班考试通过了，现在可以直接报名这一级。`
        : `「${spec?.label ?? exam.major}${tierSpec(exam.tier)?.label ?? ''}」插班考试没过，练一练再来考。`);
    } else {
      const tier = tierSpec(exam.tier);
      if (passed && spec && tier) {
        const list = c.school.diplomas[exam.major] ?? [];
        if (!list.includes(exam.tier)) c.school.diplomas[exam.major] = [...list, exam.tier];
        c.school.enrollments = c.school.enrollments.filter((e) => e.enrollmentId !== exam.enrollmentId);
        applyControlledCareerGrowth(state, `dlc-career:grad:${exam.enrollmentId ?? exam.startedAtMs}`, {
          knowledgeDomain: spec.knowledgeDomain,
          knowledgeDelta: tier.gradTheoryBonus,
        }, nowMs);
        out.push(`「${courseTitle(exam.major, exam.tier)}」毕业考通过了，拿到毕业证，理论 +${tier.gradTheoryBonus}。`);
      } else {
        out.push(`「${courseTitle(exam.major, exam.tier)}」毕业考没过，已修的 2 节课保留着，可以再考一次。`);
      }
    }
    c.school.activeSchoolExam = null;
    releaseLease(state);
  }

  if (!c.school.activeClass && !c.school.activeSchoolExam) releaseLease(state);
  return out;
}

/* ------------------------------------------------------------------ */
/* 动作                                                                */
/* ------------------------------------------------------------------ */

function busyReason(state: LifeState, now: Date, what: string): string | null {
  return isBusy(state, now) ? busyRefusal(state, now, what) : null;
}

/** 购教材 / 器具：一次性永久持有，只扣自有资金。 */
export function buyCareerSupply(state: LifeState, itemId: string, now: Date): CareerActionResult {
  const item: CareerSupplySpec | undefined = CAREER_SUPPLIES.find((s) => s.id === itemId);
  if (!item) return { ok: false, reason: '不认识这件教材或器具。' };
  if (state.dlcCareer?.school.ownedSupplies.includes(item.id)) return { ok: false, reason: `「${item.name}」已经买过了。` };
  const debit = debitWallet(state, { amount: item.price, scope: 'own_only' });
  if (!debit.ok) return { ok: false, reason: `自有资金不够买「${item.name}」（¥${item.price}），学费和教材器具只能用自有资金。` };
  ensureDlcCareerState(state, now.getTime()).school.ownedSupplies.push(item.id);
  return { ok: true, text: `买下了${item.name}（¥${item.price}），${item.desc}。`, paid: item.price, name: item.name };
}

/** 报名：启蒙级无需前置；其余需下一阶毕业证或插班考通过；最多同时在读 2 门。 */
export function enrollCareerSchool(state: LifeState, major: string, tier: CareerSchoolTier, now: Date): CareerActionResult {
  const spec = majorSpec(major);
  const t = tierSpec(tier);
  if (!spec || !t) return { ok: false, reason: '专业或课程阶梯不合法。' };
  const nowMs = now.getTime();
  const c = state.dlcCareer;
  const live = liveEnrollments(c, nowMs);
  if (live.length >= MAX_ENROLLMENTS) return { ok: false, reason: '同时在读的课程最多 2 门，先修完一门再报名。' };
  if (live.some((e) => e.major === major && e.tier === tier)) return { ok: false, reason: '这门课已经在读了。' };
  if (c?.school.diplomas[major]?.includes(tier)) return { ok: false, reason: `「${courseTitle(major, tier)}」的毕业证已经拿到了。` };
  const prev = prevTierOf(tier);
  const viaPlacement = prev !== null && !c?.school.diplomas[major]?.includes(prev);
  if (prev && viaPlacement && !c?.school.placementPassed?.[major]?.includes(tier)) {
    return { ok: false, reason: `报名「${courseTitle(major, tier)}」需要先拿到${tierSpec(prev)?.label ?? ''}毕业证，或者先通过插班考。` };
  }
  const debit = debitWallet(state, { amount: t.tuition, scope: 'own_only' });
  if (!debit.ok) return { ok: false, reason: `自有资金不够交「${courseTitle(major, tier)}」的学费（¥${t.tuition}），学费只能用自有资金。` };
  const created = ensureDlcCareerState(state, nowMs);
  // 已过期的学籍不再占「同时在读 2 门」的名额（仍在上课的那门保留给到点结算）
  created.school.enrollments = created.school.enrollments.filter((e) => e.expiresAtMs > nowMs || e.enrollmentId === created.school.activeClass?.enrollmentId);
  created.school.enrollments.push({
    enrollmentId: `dlc-career-enroll-${nowMs.toString(36)}-${major}-${tier}`,
    major,
    tier,
    lessonsDone: 0,
    enrolledAtMs: nowMs,
    expiresAtMs: nowMs + t.validDays * DAY_MS,
    viaPlacement,
  });
  return { ok: true, text: `报名了「${courseTitle(major, tier)}」，学费 ¥${t.tuition}，${t.validDays} 天内修完 2 节课再考毕业考。`, paid: t.tuition, name: courseTitle(major, tier) };
}

/** 上课：每门课 2 节（先理论后实操），每天最多 2 节。 */
export function attendCareerClass(state: LifeState, now: Date, opts: SchoolOptions = {}): CareerActionResult {
  const nowMs = now.getTime();
  settleDlcCareerSchoolAt(state, now, opts.rnd);
  const inProgress = schoolInProgress(state.dlcCareer);
  if (inProgress) return { ok: false, reason: inProgress };
  const c = state.dlcCareer;
  const target = c ? pickEnrollment(c, nowMs, opts, (e) => e.lessonsDone < 2) : undefined;
  if (!c || !target) {
    return { ok: false, reason: target === null ? '没有指定的在读课程，或这门课的 2 节已修满。' : liveEnrollments(c, nowMs).length ? '在读课程的 2 节课都修满了，可以去参加毕业考。' : '现在没有在读的课程，先用 enroll 报名。' };
  }
  const busy = busyReason(state, now, '去上课');
  if (busy) return { ok: false, reason: busy };
  const t = tierSpec(target.tier)!;
  const lessonIndex: 1 | 2 = target.lessonsDone >= 1 ? 2 : 1;
  const today = careerDayKey(nowMs);
  if (c.school.lessonsAttendedToday.dateKey === today && c.school.lessonsAttendedToday.count >= DAILY_LESSONS) {
    return { ok: false, reason: '今天已经上过 2 节课了，明天再来。' };
  }
  if (state.vitals.energy < t.energyCost) return { ok: false, reason: `精力不够上这节课（需要 ${t.energyCost}），先歇一歇。` };
  state.vitals.energy = clamp100(state.vitals.energy - t.energyCost);
  c.school.lessonsAttendedToday = c.school.lessonsAttendedToday.dateKey === today
    ? { dateKey: today, count: c.school.lessonsAttendedToday.count + 1 }
    : { dateKey: today, count: 1 };
  const endsAtMs = nowMs + t.minutes * 60_000;
  c.school.activeClass = { enrollmentId: target.enrollmentId, major: target.major, tier: target.tier, lessonIndex, startedAtMs: nowMs, endsAtMs, startedDay: today };
  startLease(state, 'dlc_career_class', `${courseTitle(target.major, target.tier)}第 ${lessonIndex} 节`, nowMs, endsAtMs);
  return { ok: true, text: `去上「${courseTitle(target.major, target.tier)}」第 ${lessonIndex} 节${lessonIndex === 1 ? '理论课' : '实操课'}了，约 ${t.minutes} 分钟后下课。`, until: new Date(endsAtMs).toISOString() };
}

/** 插班考：高熟手免前置直通，通过率在常规基础上 -5%（仍钳制 35%–95%）。 */
export function startCareerPlacementExam(state: LifeState, major: string, tier: CareerSchoolTier, now: Date, opts: SchoolOptions = {}): CareerActionResult {
  const spec = majorSpec(major);
  const t = tierSpec(tier);
  if (!spec || !t || t.tier === 'basic') return { ok: false, reason: '启蒙级不需要插班考，直接报名即可。' };
  const nowMs = now.getTime();
  settleDlcCareerSchoolAt(state, now, opts.rnd);
  const busy = busyReason(state, now, '参加插班考');
  if (busy) return { ok: false, reason: busy };
  const inProgress = schoolInProgress(state.dlcCareer);
  if (inProgress) return { ok: false, reason: inProgress };
  const school = state.dlcCareer?.school;
  if (school?.placementPassed?.[major]?.includes(tier)) return { ok: false, reason: '这一级的插班考已经通过了，直接报名即可。' };
  if (school?.diplomas[major]?.includes(tier)) return { ok: false, reason: `「${courseTitle(major, tier)}」的毕业证已经拿到了，不用再考插班考。` };
  if (liveEnrollments(state.dlcCareer, nowMs).some((e) => e.major === major && e.tier === tier)) return { ok: false, reason: `「${courseTitle(major, tier)}」已经在读了，直接上课就行。` };
  const prevTier = prevTierOf(tier);
  if (prevTier && school?.diplomas[major]?.includes(prevTier)) return { ok: false, reason: `已经拿到${tierSpec(prevTier)?.label ?? ''}毕业证，可以直接报名，不用考插班考。` };
  const skill = majorSkill(state, spec);
  const theory = majorTheory(state, spec);
  // 报名线（免前置插线）：熟练 ≥ placementSkill 或理论 ≥ round(placementSkill × 0.6)
  if (skill < t.placementSkill && theory < Math.round(t.placementSkill * 0.6)) {
    return { ok: false, reason: `插班考要求${spec.label}熟练 ≥${t.placementSkill}，或理论 ≥${Math.round(t.placementSkill * 0.6)}，现在还不够。` };
  }
  if (state.vitals.energy < PLACEMENT_EXAM.energy) return { ok: false, reason: `精力不够参加插班考（需要 ${PLACEMENT_EXAM.energy}）。` };
  state.vitals.energy = clamp100(state.vitals.energy - PLACEMENT_EXAM.energy);
  const endsAtMs = nowMs + PLACEMENT_EXAM.minutes * 60_000;
  const c = ensureDlcCareerState(state, nowMs);
  c.school.activeSchoolExam = {
    kind: 'placement', major, tier, startedAtMs: nowMs, endsAtMs, startedDay: careerDayKey(nowMs),
    // 通过率以本级入门门槛 [enterSkill, enterInsight] 为分母目标
    passChance: passChance(skill, state.knowledge, t.enterSkill, t.enterInsight, 5),
  };
  startLease(state, 'dlc_career_school_exam', `${spec.label}${t.label}插班考`, nowMs, endsAtMs);
  return { ok: true, text: `开始参加「${spec.label}${t.label}」插班考，约 ${PLACEMENT_EXAM.minutes} 分钟后出成绩。`, until: new Date(endsAtMs).toISOString() };
}

/** 毕业考：修满 2 节课后免费参加；不通过保留 2 节课可再考。 */
export function startCareerGradExam(state: LifeState, now: Date, opts: SchoolOptions = {}): CareerActionResult {
  const nowMs = now.getTime();
  settleDlcCareerSchoolAt(state, now, opts.rnd);
  const inProgress = schoolInProgress(state.dlcCareer);
  if (inProgress) return { ok: false, reason: inProgress };
  const c = state.dlcCareer;
  const target = c ? pickEnrollment(c, nowMs, opts, (e) => e.lessonsDone >= 2) : undefined;
  if (!c || !target) {
    return { ok: false, reason: target === null ? '指定的在读课程还没修满 2 节课，先去上课。' : '还没有修满 2 节课的在读课程，先去上课。' };
  }
  const busy = busyReason(state, now, '参加毕业考');
  if (busy) return { ok: false, reason: busy };
  if (state.vitals.energy < GRAD_EXAM.energy) return { ok: false, reason: `精力不够参加毕业考（需要 ${GRAD_EXAM.energy}）。` };
  const spec = majorSpec(target.major)!;
  const t = tierSpec(target.tier)!;
  state.vitals.energy = clamp100(state.vitals.energy - GRAD_EXAM.energy);
  const endsAtMs = nowMs + GRAD_EXAM.minutes * 60_000;
  c.school.activeSchoolExam = {
    kind: 'graduation', major: target.major, tier: target.tier, enrollmentId: target.enrollmentId,
    startedAtMs: nowMs, endsAtMs, startedDay: careerDayKey(nowMs),
    passChance: passChance(majorSkill(state, spec), state.knowledge, t.gradSkill, t.gradInsight),
  };
  startLease(state, 'dlc_career_school_exam', `${courseTitle(target.major, target.tier)}毕业考`, nowMs, endsAtMs);
  return { ok: true, text: `开始参加「${courseTitle(target.major, target.tier)}」毕业考，约 ${GRAD_EXAM.minutes} 分钟后出成绩。`, until: new Date(endsAtMs).toISOString() };
}

/** 在家自习：每本书每天 2 次，耗精 4、娱乐 +2、好心情 3 小时；理论按教材 / 器具规则稳定增长。 */
export function studyCareerBookAtHome(state: LifeState, bookId: string, now: Date, opts: SchoolOptions = {}): CareerActionResult {
  const nowMs = now.getTime();
  settleDlcCareerSchoolAt(state, now, opts.rnd);
  const busy = busyReason(state, now, '在家自习');
  if (busy) return { ok: false, reason: busy };
  const inProgress = schoolInProgress(state.dlcCareer);
  if (inProgress) return { ok: false, reason: inProgress };
  const c = state.dlcCareer;
  if (!c || !c.school.ownedSupplies.includes(bookId)) return { ok: false, reason: '手里没有这本教材，先用 buy_supply 买下。' };
  const book = CAREER_SUPPLIES.find((s) => s.id === bookId && s.kind === 'book');
  const spec = book && majorSpec(book.major);
  if (!book || !spec) return { ok: false, reason: '这本教材对应的教材信息有误。' };
  if (opts.atHome === false) return { ok: false, reason: '自习要在家进行，回到常驻家再说。' };
  const today = careerDayKey(nowMs);
  const counts = c.school.selfStudyToday.dateKey === today ? c.school.selfStudyToday.counts : {};
  const used = counts[bookId] ?? 0;
  if (used >= DAILY_SELF_STUDY_PER_BOOK) return { ok: false, reason: `《${book.name.replace(/^《|》$/g, '')}》今天已经读过 2 遍了。` };
  if (state.vitals.energy < SELF_STUDY.energy) return { ok: false, reason: `精力不够自习（需要 ${SELF_STUDY.energy}），先歇一歇。` };
  const skill = majorSkill(state, spec);
  // 进阶器具向下兼容：读基础教材时同样算配齐器具
  const hasKit = c.school.ownedSupplies.includes(`kit-${book.major}-${book.level}`)
    || (book.level === 'base' && c.school.ownedSupplies.includes(`kit-${book.major}-adv`));
  let theory = book.level === 'adv' ? 1.5 : (skill < 15 ? 1.5 : 1.2);
  let skillGain = 0;
  if (hasKit) {
    theory = book.level === 'adv' ? 2.0 : 1.6;
    // 只有「基础教材 + 器具」长熟练，且最多把熟练补到 15；进阶教材 / 器具只涨理论
    if (book.level === 'base' && skill < 15) skillGain = round1(Math.min(2.0, 15 - skill));
  }
  state.vitals.energy = clamp100(state.vitals.energy - SELF_STUDY.energy);
  state.vitals.fun = clamp100(state.vitals.fun + SELF_STUDY.fun);
  c.school.selfStudyToday = { dateKey: today, counts: { ...counts, [bookId]: used + 1 } };
  state.moodlets = [...state.moodlets, {
    id: `m-career-study-${bookId}-${today}-${used + 1}`,
    source: 'career_study',
    text: '翻了一会儿教材，学进去了，心里踏实',
    kind: 'good',
    expiresAt: new Date(nowMs + SELF_STUDY.moodHours * 3_600_000).toISOString(),
  }];
  // 回执按「书 + 日 + 当日第几次」唯一：同一毫秒连读两次也不会被幂等去重吞掉第二次成长
  applyControlledCareerGrowth(state, `dlc-career:study:${bookId}:${today}:${used + 1}`, {
    skillDomain: spec.skillKey as SkillDomain,
    skillDelta: skillGain,
    knowledgeDomain: spec.knowledgeDomain,
    knowledgeDelta: theory,
  }, nowMs);
  return { ok: true, text: `在家读了${book.name}：理论 +${round1(theory)}${skillGain ? `、熟练 +${skillGain}` : ''}，娱乐 +${SELF_STUDY.fun}。今天这本书还能读 ${DAILY_SELF_STUDY_PER_BOOK - used - 1} 次。` };
}

/* ------------------------------------------------------------------ */
/* 查课目录                                                            */
/* ------------------------------------------------------------------ */

export interface CareerCatalog {
  text: string;
  recommendedActions: string[];
}

/** 查课目录 + TS 预计算 1–2 条纯中文建议（只读，不创建状态）。 */
export function buildCareerCatalog(state: LifeState, now: Date): CareerCatalog {
  const nowMs = now.getTime();
  const c = state.dlcCareer;
  const school = c?.school;
  const lines: string[] = [`【三期专业学校】自有资金 ¥${Math.round(state.money.ownCash ?? 0)} · 精力 ${Math.round(state.vitals.energy)} · 今日已上课 ${school?.lessonsAttendedToday.dateKey === careerDayKey(nowMs) ? school.lessonsAttendedToday.count : 0}/${DAILY_LESSONS} 节`];
  const tips: string[] = [];
  if (school?.activeSchoolExam) tips.push(`正在参加${school.activeSchoolExam.kind === 'placement' ? '插班考' : '毕业考'}，等成绩出来再安排下一步。`);
  if (school?.activeClass) tips.push(`正在上「${courseTitle(school.activeClass.major, school.activeClass.tier)}」第 ${school.activeClass.lessonIndex} 节，下课后可以接着自习或休息。`);
  const owned = school?.ownedSupplies ?? [];
  for (const spec of CAREER_MAJOR_SPECS) {
    const skill = majorSkill(state, spec);
    lines.push(`■ ${spec.label} major=${spec.id}：熟练 ${Math.round(skill * 10) / 10} · 理论 ${Math.round(majorTheory(state, spec) * 10) / 10} · 见识 ${Math.round(state.knowledge * 10) / 10}`);
    for (const t of CAREER_SCHOOL_TIER_SPECS) {
      const enrolled = c && liveEnrollments(c, nowMs).find((e) => e.major === spec.id && e.tier === t.tier);
      const diploma = school?.diplomas[spec.id]?.includes(t.tier);
      const passed = school?.placementPassed?.[spec.id]?.includes(t.tier);
      let status: string;
      if (diploma) status = '已毕业';
      else if (enrolled) {
        status = `在读（第 ${enrolled.lessonsDone}/2 节）· 剩 ${Math.max(1, Math.ceil((enrolled.expiresAtMs - nowMs) / DAY_MS))} 天`;
        if (enrolled.lessonsDone >= 2) {
          if (state.vitals.energy >= GRAD_EXAM.energy) tips.push(`「${courseTitle(spec.id, t.tier)}」两节课修满了，可以去参加毕业考（免费，${GRAD_EXAM.minutes} 分钟）。`);
        } else if (c && (c.school.lessonsAttendedToday.dateKey !== careerDayKey(nowMs) || c.school.lessonsAttendedToday.count < DAILY_LESSONS) && state.vitals.energy >= t.energyCost) {
          tips.push(`今天还能去上「${courseTitle(spec.id, t.tier)}」第 ${enrolled.lessonsDone + 1} 节课（${t.minutes} 分钟，耗精 ${t.energyCost}）。`);
        }
      } else if (passed) status = '插班考已通过，可直接报名';
      else if (t.tier === 'basic') {
        status = `可报名（¥${t.tuition}）`;
        if (liveEnrollments(c, nowMs).length < MAX_ENROLLMENTS && (state.money.ownCash ?? 0) >= t.tuition) tips.push(`自有资金够报名「${courseTitle(spec.id, t.tier)}」（¥${t.tuition}）。`);
      } else {
        status = `¥${t.tuition} · 需${tierSpec(prevTierOf(t.tier) as CareerSchoolTier)?.label ?? ''}毕业证，或插班考（熟练 ≥${t.placementSkill} / 理论 ≥${Math.round(t.placementSkill * 0.6)}）`;
      }
      lines.push(`  tier=${t.tier} ${t.label} ${courseTitle(spec.id, t.tier)}：${status}`);
    }
  }
  lines.push('教材器具（buy_supply 传 itemId，已购教材可用 self_study）：' + CAREER_SUPPLIES.map(s => `${s.name}(${s.id} · ${owned.includes(s.id) ? '已购' : '¥' + s.price})`).join('、'));
  lines.push(owned.length
    ? `已购教材器具：${CAREER_SUPPLIES.filter((s) => owned.includes(s.id)).map((s) => s.name).join('、')}`
    : '还没买教材器具：买了教材上理论课、在家自习收获更大，买了器具上实操课收获更大。');
  const todayCounts = school?.selfStudyToday.dateKey === careerDayKey(nowMs) ? school.selfStudyToday.counts : {};
  const freeBook = CAREER_SUPPLIES.find((s) => owned.includes(s.id) && s.kind === 'book' && (todayCounts[s.id] ?? 0) < DAILY_SELF_STUDY_PER_BOOK);
  if (freeBook && state.vitals.energy >= SELF_STUDY.energy) tips.push(`在家可以翻${freeBook.name}自习（今日这本书还能读 ${DAILY_SELF_STUDY_PER_BOOK - (todayCounts[freeBook.id] ?? 0)} 次，耗精 ${SELF_STUDY.energy}）。`);
  if (tips.length < 2 && state.vitals.energy < GRAD_EXAM.energy) tips.push('精力不足，先吃点东西或歇一歇再学习。');
  if (tips.length < 2 && (state.money.ownCash ?? 0) < CAREER_SCHOOL_TIER_SPECS[0].tuition) tips.push('自有资金不够交学费，先去挣钱攒一攒。');
  if (tips.length < 2) tips.push('眼下一时没有合适的学习安排，可以去挣钱或歇一歇。');
  return { text: lines.join('\n'), recommendedActions: tips.slice(0, 2) };
}
