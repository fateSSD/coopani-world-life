/**
 * 六大学识点数制（自由分配 + 在途缓释）与「报班学习」系统（v2.0）。
 *
 * 严格遵循零日程表原则：
 *   - 灵活次卡课时包，有效期内自由安排，无固定钟点打卡或旷课扣分惩罚；
 *   - 学费必须且只能扣除 ownCash（purpose: 'course_tuition'）；
 *   - 同一时间最多在读 2 个班，每日最多上 1 课时；
 *   - general / art / music 理论班支持在途线上听课；cooking / agri / craft 实操班在途自动顺延有效期不作废。
 */

export type KnowledgeDomain = 'cooking' | 'agri' | 'craft' | 'music' | 'art' | 'general';

export const KNOWLEDGE_DOMAINS: readonly KnowledgeDomain[] = [
  'cooking', 'agri', 'craft', 'music', 'art', 'general',
];

export const KNOWLEDGE_DOMAIN_LABEL: Record<KnowledgeDomain, string> = {
  cooking: '厨艺',
  agri: '农牧',
  craft: '手作',
  music: '音乐',
  art: '艺术',
  general: '通识',
};

export type CourseTier = 'basic' | 'advanced';

export interface CourseDef {
  id: string;
  domain: KnowledgeDomain;
  tier: CourseTier;
  name: string;
  tuition: number;
  sessions: number;
  validDays: number;
  minDomainKnowledge: number;
  progressPerSession: number;
  completionBonusProgress: number;
  affinityPerSession: number;
  focusPerSession: number;
  onlineAllowedInTrip: boolean;
}

export const COURSE_CATALOG: readonly CourseDef[] = [
  { id: 'course_cooking_basic', domain: 'cooking', tier: 'basic', name: '城里烟火厨艺基础班', tuition: 130, sessions: 3, validDays: 21, minDomainKnowledge: 0, progressPerSession: 1.25, completionBonusProgress: 0.5, affinityPerSession: 4, focusPerSession: 0, onlineAllowedInTrip: false },
  { id: 'course_cooking_adv', domain: 'cooking', tier: 'advanced', name: '名厨风味进阶研修班', tuition: 320, sessions: 5, validDays: 30, minDomainKnowledge: 20, progressPerSession: 1.6, completionBonusProgress: 0.5, affinityPerSession: 5, focusPerSession: 4, onlineAllowedInTrip: false },

  { id: 'course_agri_basic', domain: 'agri', tier: 'basic', name: '田园农牧照料基础班', tuition: 120, sessions: 3, validDays: 21, minDomainKnowledge: 0, progressPerSession: 1.25, completionBonusProgress: 0.5, affinityPerSession: 4, focusPerSession: 0, onlineAllowedInTrip: false },
  { id: 'course_agri_adv', domain: 'agri', tier: 'advanced', name: '生态农艺进阶研修班', tuition: 290, sessions: 5, validDays: 30, minDomainKnowledge: 20, progressPerSession: 1.6, completionBonusProgress: 0.5, affinityPerSession: 5, focusPerSession: 4, onlineAllowedInTrip: false },

  { id: 'course_craft_basic', domain: 'craft', tier: 'basic', name: '织造木艺手作基础班', tuition: 140, sessions: 3, validDays: 21, minDomainKnowledge: 0, progressPerSession: 1.25, completionBonusProgress: 0.5, affinityPerSession: 4, focusPerSession: 0, onlineAllowedInTrip: false },
  { id: 'course_craft_adv', domain: 'craft', tier: 'advanced', name: '器物匠作进阶研修班', tuition: 340, sessions: 5, validDays: 30, minDomainKnowledge: 20, progressPerSession: 1.6, completionBonusProgress: 0.5, affinityPerSession: 5, focusPerSession: 4, onlineAllowedInTrip: false },

  { id: 'course_music_basic', domain: 'music', tier: 'basic', name: '声乐乐理入门基础班', tuition: 145, sessions: 3, validDays: 21, minDomainKnowledge: 0, progressPerSession: 1.25, completionBonusProgress: 0.5, affinityPerSession: 4, focusPerSession: 0, onlineAllowedInTrip: true },
  { id: 'course_music_adv', domain: 'music', tier: 'advanced', name: '编曲舞台大师研修班', tuition: 350, sessions: 5, validDays: 30, minDomainKnowledge: 20, progressPerSession: 1.6, completionBonusProgress: 0.5, affinityPerSession: 5, focusPerSession: 4, onlineAllowedInTrip: true },

  { id: 'course_art_basic', domain: 'art', tier: 'basic', name: '素描水彩写生基础班', tuition: 150, sessions: 3, validDays: 21, minDomainKnowledge: 0, progressPerSession: 1.25, completionBonusProgress: 0.5, affinityPerSession: 4, focusPerSession: 0, onlineAllowedInTrip: true },
  { id: 'course_art_adv', domain: 'art', tier: 'advanced', name: '视觉构图大师研修班', tuition: 360, sessions: 5, validDays: 30, minDomainKnowledge: 20, progressPerSession: 1.6, completionBonusProgress: 0.5, affinityPerSession: 5, focusPerSession: 4, onlineAllowedInTrip: true },

  { id: 'course_general_basic', domain: 'general', tier: 'basic', name: '博物人文通识基础班', tuition: 125, sessions: 3, validDays: 21, minDomainKnowledge: 0, progressPerSession: 1.25, completionBonusProgress: 0.5, affinityPerSession: 4, focusPerSession: 0, onlineAllowedInTrip: true },
  { id: 'course_general_adv', domain: 'general', tier: 'advanced', name: '典籍研读大师研修班', tuition: 280, sessions: 5, validDays: 30, minDomainKnowledge: 20, progressPerSession: 1.6, completionBonusProgress: 0.5, affinityPerSession: 5, focusPerSession: 4, onlineAllowedInTrip: true },
];

export interface EnrolledCourse {
  courseId: string;
  domain: KnowledgeDomain;
  tier: CourseTier;
  name: string;
  sessionsTotal: number;
  sessionsLeft: number;
  enrolledAtMs: number;
  expiresAtMs: number;
}

export interface KnowledgeSystemState {
  version: number;
  allocated: Record<KnowledgeDomain, number>;
  unspentPoints: number;
  poolProgress: number;
  insight: number;
  lastActiveAtMs: Record<KnowledgeDomain, number>;
  lastDecayAtMs?: Partial<Record<KnowledgeDomain, number>>;
  activeCourses: EnrolledCourse[];
  completedCourses: { courseId: string; name: string; domain: KnowledgeDomain; tier: CourseTier; completedAtMs: number; certificateNote?: string }[];
  lastCourseAttendDate?: string;
  inspirationNotes: string[];
  decayWarnedDomains?: Partial<Record<KnowledgeDomain, string>>;
}

export function findCourseDef(domain: KnowledgeDomain, tier: CourseTier): CourseDef | null {
  return COURSE_CATALOG.find((c) => c.domain === domain && c.tier === tier) ?? null;
}

export function normKnowledgeSystem(
  raw: unknown,
  legacyKnowledge = 0,
  legacySkills: Record<string, number> | undefined = undefined,
  nowMs = Date.now(),
): KnowledgeSystemState {
  const o = (raw && typeof raw === 'object') ? (raw as Partial<KnowledgeSystemState>) : null;
  if (o && o.version === 2 && o.allocated) {
    const allocated = {} as Record<KnowledgeDomain, number>;
    const lastActiveAtMs = {} as Record<KnowledgeDomain, number>;
    const lastDecayAtMs: Partial<Record<KnowledgeDomain, number>> = {};
    for (const d of KNOWLEDGE_DOMAINS) {
      allocated[d] = Math.max(0, Math.min(100, Math.round(Number(o.allocated[d]) || 0)));
      const t = Number(o.lastActiveAtMs?.[d]);
      lastActiveAtMs[d] = Number.isFinite(t) && t > 0 ? t : nowMs;
      const td = Number(o.lastDecayAtMs?.[d]);
      if (Number.isFinite(td) && td > 0) lastDecayAtMs[d] = td;
    }
    return {
      version: 2,
      allocated,
      unspentPoints: Math.max(0, Math.round(Number(o.unspentPoints) || 0)),
      poolProgress: Math.max(0, Math.round((Number(o.poolProgress) || 0) * 1000) / 1000),
      insight: Math.max(0, Math.round(Number(o.insight) || 0)),
      lastActiveAtMs,
      ...(Object.keys(lastDecayAtMs).length > 0 ? { lastDecayAtMs } : {}),
      activeCourses: Array.isArray(o.activeCourses) ? o.activeCourses.slice(0, 4) : [],
      completedCourses: Array.isArray(o.completedCourses) ? o.completedCourses.slice(-30) : [],
      ...(typeof o.lastCourseAttendDate === 'string' ? { lastCourseAttendDate: o.lastCourseAttendDate } : {}),
      inspirationNotes: Array.isArray(o.inspirationNotes) ? o.inspirationNotes.slice(-30) : [],
      decayWarnedDomains: o.decayWarnedDomains ?? {},
    };
  }

  // 老存档幂等迁移：旧分项熟练度 1:1 入 allocated（上限 100），旧总学识 70% 向上取整入 unspentPoints、30% 入 general
  const oldKnow = Math.max(0, Math.round(Number(legacyKnowledge) || 0));
  const sk = legacySkills ?? {};
  const allocated: Record<KnowledgeDomain, number> = {
    cooking: Math.min(100, Math.max(0, Math.round(Number(sk.cooking) || 0))),
    agri: 0,
    craft: Math.min(100, Math.max(0, Math.round(Number(sk.craft) || 0))),
    music: 0,
    art: Math.min(100, Math.max(0, Math.round(Number(sk.photo) || 0))),
    general: Math.min(100, Math.floor(oldKnow * 0.3) + Math.round(Number(sk.writing) || 0)),
  };
  const unspentPoints = Math.ceil(oldKnow * 0.7);
  const lastActiveAtMs: Record<KnowledgeDomain, number> = {
    cooking: nowMs,
    agri: nowMs,
    craft: nowMs,
    music: nowMs,
    art: nowMs,
    general: nowMs,
  };
  return {
    version: 2,
    allocated,
    unspentPoints,
    poolProgress: 0,
    insight: 0,
    lastActiveAtMs,
    activeCourses: [],
    completedCourses: [],
    inspirationNotes: [],
    decayWarnedDomains: {},
  };
}

/**
 * 累加学识进度（家居效率增益严格封顶 +20%），每满 1.00 进位 1 点 unspentPoints。
 */
export function addKnowledgeProgress(
  ks: KnowledgeSystemState,
  baseProgress: number,
  domain: KnowledgeDomain,
  nowMs: number,
  opts?: { homeEfficiencyBonus?: number; focusBonus?: number },
): { pointsGained: number; effectiveProgress: number } {
  const homeMult = 1 + Math.max(0, Math.min(0.20, Number(opts?.homeEfficiencyBonus) || 0));
  const focusMult = 1 + Math.max(0, Math.min(0.05, Number(opts?.focusBonus) || 0));
  const eff = Math.round(Math.max(0, baseProgress) * homeMult * focusMult * 1000) / 1000;
  ks.poolProgress = Math.round((ks.poolProgress + eff) * 1000) / 1000;
  let pointsGained = 0;
  while (ks.poolProgress + 1e-9 >= 1.0) {
    ks.poolProgress = Math.max(0, Math.round((ks.poolProgress - 1.0) * 1000) / 1000);
    ks.unspentPoints += 1;
    pointsGained += 1;
  }
  ks.lastActiveAtMs[domain] = nowMs;
  if (ks.decayWarnedDomains) delete ks.decayWarnedDomains[domain];
  if (ks.lastDecayAtMs) delete ks.lastDecayAtMs[domain];
  return { pointsGained, effectiveProgress: eff };
}

/**
 * 自由分配 unspentPoints 至指定学识领域，分配后永久锁定不可洗点。
 */
export function allocateKnowledgePoints(
  ks: KnowledgeSystemState,
  domain: KnowledgeDomain,
  points: number,
): { ok: boolean; reason?: string; allocatedNow: number; unspentLeft: number } {
  const pts = Math.round(points);
  if (!(pts > 0) || !KNOWLEDGE_DOMAINS.includes(domain)) {
    return { ok: false, reason: '分配点数或学识领域无效。', allocatedNow: ks.allocated[domain] ?? 0, unspentLeft: ks.unspentPoints };
  }
  if (ks.unspentPoints < pts) {
    return { ok: false, reason: `未分配学识点数只有 ${ks.unspentPoints} 点，不够分 ${pts} 点。`, allocatedNow: ks.allocated[domain], unspentLeft: ks.unspentPoints };
  }
  const room = 100 - ks.allocated[domain];
  if (room <= 0) {
    return { ok: false, reason: `${KNOWLEDGE_DOMAIN_LABEL[domain]}学识已满 100 点，选别的领域分吧。`, allocatedNow: 100, unspentLeft: ks.unspentPoints };
  }
  const actual = Math.min(pts, room);
  ks.allocated[domain] += actual;
  ks.unspentPoints -= actual;
  return { ok: true, allocatedNow: ks.allocated[domain], unspentLeft: ks.unspentPoints };
}

/**
 * 学识衰减与在途缓释：
 *   - 居家：60h 预警，72h 宽限，之后每 48h 扣 1 点，单次离线封顶扣 8 点；
 *   - 在途（inTrip === true）：非实操领域放宽至 96h 扣 1 点，单次离线封顶扣 4 点。
 */
export function decayKnowledge(
  ks: KnowledgeSystemState,
  nowMs: number,
  inTrip: boolean,
  graceBonusHours = 0,
): { warnings: KnowledgeDomain[]; decayed: Partial<Record<KnowledgeDomain, number>> } {
  const warnings: KnowledgeDomain[] = [];
  const decayed: Partial<Record<KnowledgeDomain, number>> = {};
  const graceHours = 72 + Math.max(0, Math.round(Number(graceBonusHours) || 0));
  const warnHours = Math.max(48, graceHours - 12);
  const graceMs = graceHours * 3_600_000;

  for (const domain of KNOWLEDGE_DOMAINS) {
    const val = ks.allocated[domain];
    if (val <= 0) continue;
    const lastMs = ks.lastActiveAtMs[domain] ?? nowMs;
    const elapsedHours = Math.max(0, (nowMs - lastMs) / 3_600_000);
    if (elapsedHours >= warnHours && elapsedHours < graceHours && !ks.decayWarnedDomains?.[domain]) {
      ks.decayWarnedDomains = { ...(ks.decayWarnedDomains ?? {}), [domain]: new Date(nowMs).toISOString() };
      warnings.push(domain);
    }
    if (elapsedHours >= graceHours) {
      const stepHours = inTrip ? 96 : 48;
      const stepMs = stepHours * 3_600_000;
      const cap = inTrip ? 4 : 8;
      const graceEndMs = lastMs + graceMs;
      const prevDecayMs = Number(ks.lastDecayAtMs?.[domain]);
      let stepsDue = 0;
      let nextDecayMs = graceEndMs;
      if (Number.isFinite(prevDecayMs) && prevDecayMs >= lastMs) {
        stepsDue = Math.floor((nowMs - prevDecayMs) / stepMs);
        nextDecayMs = prevDecayMs + stepsDue * stepMs;
      } else {
        stepsDue = Math.floor((nowMs - graceEndMs) / stepMs) + 1;
        nextDecayMs = graceEndMs + (stepsDue - 1) * stepMs;
      }
      const actualLoss = Math.min(val, cap, Math.max(0, stepsDue));
      if (actualLoss > 0) {
        ks.allocated[domain] -= actualLoss;
        decayed[domain] = actualLoss;
        ks.lastDecayAtMs = { ...(ks.lastDecayAtMs ?? {}), [domain]: nextDecayMs };
      }
    }
  }
  return { warnings, decayed };
}

export function refreshKnowledgeDomainActivity(ks: KnowledgeSystemState, domain: KnowledgeDomain, nowMs: number): void {
  ks.lastActiveAtMs[domain] = nowMs;
  if (ks.decayWarnedDomains) delete ks.decayWarnedDomains[domain];
  if (ks.lastDecayAtMs) delete ks.lastDecayAtMs[domain];
}

export function knowledgeDomainForJob(jobId: string, skillDomain: string, cert?: string): KnowledgeDomain {
  if (skillDomain === 'cooking') return 'cooking';
  if (skillDomain === 'craft') return 'craft';
  if (skillDomain === 'photo') return 'art';
  if (skillDomain === 'arts') {
    if (cert === '音乐执业证' || /^arts_(singer|piano|guitar|percussion)_/.test(jobId)) {
      return 'music';
    }
    return 'art';
  }
  if (skillDomain === 'labor') {
    return cert === '园艺花艺证' || /greenhouse|apiary|farm|ranch|orchard|garden|fish|pond|agro|landscape/i.test(jobId) ? 'agri' : 'general';
  }
  return 'general';
}

export function knowledgeDomainForWorkbench(station: string, skillDomain: string): KnowledgeDomain {
  if (station === 'tea') return 'cooking';
  if (station === 'weave') return 'craft';
  if (station === 'photo' || station === 'art_atelier') return 'art';
  if (station === 'agro') return 'agri';
  if (station === 'music_studio') return 'music';
  if (station === 'book') return 'general';
  return knowledgeDomainForJob('', skillDomain);
}

export function knowledgeDomainForAct(actId: string): KnowledgeDomain | null {
  if (actId === 'cook') return 'cooking';
  if (actId === 'craft_shop' || actId === 'miniature') return 'craft';
  if (actId === 'paint' || actId === 'museum') return 'art';
  if (actId === 'live_show' || actId === 'karaoke') return 'music';
  if (actId === 'study') return 'general';
  return null;
}

/**
 * 在途期间对未结课的实操班（cooking / agri / craft）自动顺延有效期。
 */
export function extendPracticalCoursesOnTrip(ks: KnowledgeSystemState, deltaMs: number): void {
  if (!(deltaMs > 0)) return;
  for (const c of ks.activeCourses) {
    if (c.domain === 'cooking' || c.domain === 'agri' || c.domain === 'craft') {
      c.expiresAtMs += deltaMs;
    }
  }
}

export function pruneExpiredCourses(ks: KnowledgeSystemState, nowMs: number): EnrolledCourse[] {
  const expired: EnrolledCourse[] = [];
  ks.activeCourses = ks.activeCourses.filter((c) => {
    if (nowMs > c.expiresAtMs) {
      expired.push(c);
      return false;
    }
    return true;
  });
  return expired;
}

export function canEnrollCourse(
  ks: KnowledgeSystemState,
  course: CourseDef,
  ownCash: number,
  nowMs: number,
): { ok: boolean; reason?: string } {
  pruneExpiredCourses(ks, nowMs);
  if (ks.activeCourses.length >= 2) {
    return { ok: false, reason: '同一时间最多同时在读 2 个班，先把手头的课上完再报新班。' };
  }
  if (ks.activeCourses.some((c) => c.courseId === course.id)) {
    return { ok: false, reason: `你已经报过「${course.name}」且还在有效期内，直接去上课就行。` };
  }
  if (course.minDomainKnowledge > 0 && ks.allocated[course.domain] < course.minDomainKnowledge) {
    return {
      ok: false,
      reason: `「${course.name}」要求${KNOWLEDGE_DOMAIN_LABEL[course.domain]}学识达到 ${course.minDomainKnowledge}（当前 ${ks.allocated[course.domain]}）。`,
    };
  }
  if (ownCash < course.tuition) {
    return {
      ok: false,
      reason: `「${course.name}」学费 ${course.tuition} 元（仅限自有资金 ownCash），当前自有资金只有 ${Math.round(ownCash)} 元。`,
    };
  }
  return { ok: true };
}
