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

export const KNOWLEDGE_DOMAIN_CHOICES_TEXT =
  'cooking(厨艺)、agri(农牧)、craft(手作)、music(音乐)、art(艺术)、general(通识)';

const KNOWLEDGE_DOMAIN_ALIASES: Record<string, KnowledgeDomain> = {
  cooking: 'cooking',
  cook: 'cooking',
  厨艺: 'cooking',
  烹饪: 'cooking',
  料理: 'cooking',
  做饭: 'cooking',
  下厨: 'cooking',
  agri: 'agri',
  agriculture: 'agri',
  farming: 'agri',
  ranch: 'agri',
  农牧: 'agri',
  农业: 'agri',
  畜牧: 'agri',
  种植: 'agri',
  养殖: 'agri',
  农植: 'agri',
  庄园: 'agri',
  craft: 'craft',
  手作: 'craft',
  手工: 'craft',
  工艺: 'craft',
  木艺: 'craft',
  织造: 'craft',
  工坊: 'craft',
  music: 'music',
  音乐: 'music',
  声乐: 'music',
  乐理: 'music',
  唱歌: 'music',
  演奏: 'music',
  器乐: 'music',
  art: 'art',
  arts: 'art',
  艺术: 'art',
  美术: 'art',
  绘画: 'art',
  摄影: 'art',
  影像: 'art',
  舞台: 'art',
  文化艺术: 'art',
  general: 'general',
  通识: 'general',
  综合: 'general',
  通用: 'general',
  博物: 'general',
  人文: 'general',
};

/** 将中英文或常见别名解析为规范六大学识领域；未知领域返回 null（绝不静默归入 general）。 */
export function resolveKnowledgeDomain(raw: unknown): KnowledgeDomain | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const low = s.toLowerCase();
  if (low in KNOWLEDGE_DOMAIN_ALIASES) return KNOWLEDGE_DOMAIN_ALIASES[low]!;
  if (s in KNOWLEDGE_DOMAIN_ALIASES) return KNOWLEDGE_DOMAIN_ALIASES[s]!;
  return null;
}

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
  /** 只记录确实清退的到期课号，续报后移除。 */
  expiredCourseIds?: string[];
  completedCourses: { courseId: string; name: string; domain: KnowledgeDomain; tier: CourseTier; completedAtMs: number; certificateNote?: string }[];
  /** 单 44：永久结业课程索引（最多 12 门；绝不受 completedCourses.slice(-30) 截断影响，撤下证书后仍可重摆）。 */
  completedCourseArchive?: Record<string, CompletedCourseArchiveEntry>;
  lastCourseAttendDate?: string;
  inspirationNotes: string[];
  decayWarnedDomains?: Partial<Record<KnowledgeDomain, string>>;
}

export interface CompletedCourseArchiveEntry {
  courseId: string;
  name: string;
  domain: KnowledgeDomain;
  tier: CourseTier;
  firstCompletedAtMs: number;
  latestCompletedAtMs: number;
}

/** 课程 ID 是否真实存在于 COURSE_CATALOG（无法核验的野串绝不补证）。 */
export function isKnownCourseId(courseId: unknown): courseId is string {
  return typeof courseId === 'string' && COURSE_CATALOG.some((c) => c.id === courseId);
}

/** 写入/更新永久结业索引（按 courseId 归并；课程信息一律以 COURSE_CATALOG 为准）。 */
export function recordCompletedCourseArchive(
  ks: KnowledgeSystemState,
  courseId: string,
  completedAtMs: number,
): void {
  const def = COURSE_CATALOG.find((c) => c.id === courseId);
  if (!def) return;
  const at = Number.isFinite(completedAtMs) && completedAtMs > 0 ? Math.round(completedAtMs) : Date.now();
  const archive = (ks.completedCourseArchive ??= {});
  const prev = archive[courseId];
  archive[courseId] = {
    courseId,
    name: def.name,
    domain: def.domain,
    tier: def.tier,
    firstCompletedAtMs: prev ? Math.min(prev.firstCompletedAtMs, at) : at,
    latestCompletedAtMs: prev ? Math.max(prev.latestCompletedAtMs, at) : at,
  };
}

/**
 * 三源合并迁移（必须先于任何清理、截断或撤换执行）：
 * ① 已有 completedCourseArchive、② 原始未截断 completedCourses、③ 老档 honorCabinet 中可核验的旧证书格。
 */
export function mergeCompletedCourseArchive(
  ks: KnowledgeSystemState,
  rawCompletedCourses: unknown,
  certificateEntries: readonly { id?: unknown; sourceId?: unknown; title?: unknown; kind?: unknown }[],
  courseIdOf: (id: unknown, title: unknown) => string | null,
): void {
  if (Array.isArray(rawCompletedCourses)) {
    for (const x of rawCompletedCourses) {
      if (!x || typeof x !== 'object') continue;
      const o = x as { courseId?: unknown; completedAtMs?: unknown };
      if (isKnownCourseId(o.courseId)) recordCompletedCourseArchive(ks, o.courseId, Number(o.completedAtMs));
    }
  }
  for (const e of certificateEntries) {
    if (!e || e.kind !== 'certificate') continue;
    const courseId = courseIdOf(e.sourceId ?? e.id, e.title);
    if (!courseId) continue;
    const m = new RegExp(`^cert-${courseId}-([0-9a-z]+)$`).exec(String(e.id ?? ''));
    const parsed = m ? parseInt(m[1]!, 36) : 0;
    recordCompletedCourseArchive(ks, courseId, Number.isFinite(parsed) ? parsed : 0);
  }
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
      // 保留 1 位小数：三期课程 / 自习按 0.1 精度发放理论点数，取整会把小数增量当场抹掉
      allocated[d] = Math.max(0, Math.min(100, Math.round((Number(o.allocated[d]) || 0) * 10) / 10));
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
      ...(Array.isArray(o.expiredCourseIds) ? { expiredCourseIds: [...new Set(o.expiredCourseIds.filter(isKnownCourseId))] } : {}),
      completedCourses: Array.isArray(o.completedCourses) ? o.completedCourses.slice(-30) : [],
      ...(() => {
        const raw = (o as { completedCourseArchive?: unknown }).completedCourseArchive;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
        const archive: Record<string, CompletedCourseArchiveEntry> = {};
        for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
          const o2 = v as Partial<CompletedCourseArchiveEntry> | null;
          const id = isKnownCourseId(o2?.courseId) ? o2!.courseId : (isKnownCourseId(key) ? key : null);
          const def = id ? COURSE_CATALOG.find((c) => c.id === id) : null;
          if (!def) continue;
          const first = Number(o2?.firstCompletedAtMs);
          const latest = Number(o2?.latestCompletedAtMs);
          archive[id!] = {
            courseId: id!,
            name: def.name,
            domain: def.domain,
            tier: def.tier,
            firstCompletedAtMs: Number.isFinite(first) && first > 0 ? first : nowMs,
            latestCompletedAtMs: Number.isFinite(latest) && latest > 0 ? latest : nowMs,
          };
        }
        return Object.keys(archive).length ? { completedCourseArchive: archive } : {};
      })(),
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
  domain: KnowledgeDomain | string,
  points: number,
): { ok: boolean; reason?: string; allocatedNow: number; unspentLeft: number; actualAllocated: number; resolvedDomain?: KnowledgeDomain } {
  const resolved = resolveKnowledgeDomain(domain);
  if (!resolved) {
    return {
      ok: false,
      reason: `学识领域「${String(domain ?? '').trim() || '空'}」无效。合法的六大学识领域为：${KNOWLEDGE_DOMAIN_CHOICES_TEXT}。`,
      allocatedNow: 0,
      unspentLeft: ks.unspentPoints,
      actualAllocated: 0,
    };
  }
  const pts = Number(points);
  if (!Number.isFinite(pts) || !Number.isInteger(pts) || pts <= 0) {
    return {
      ok: false,
      reason: '分配点数须为大于 0 的正整数。',
      allocatedNow: ks.allocated[resolved] ?? 0,
      unspentLeft: ks.unspentPoints,
      actualAllocated: 0,
      resolvedDomain: resolved,
    };
  }
  if (ks.unspentPoints < pts) {
    return {
      ok: false,
      reason: `未分配学识点数只有 ${ks.unspentPoints} 点，不够分 ${pts} 点（目标：${KNOWLEDGE_DOMAIN_LABEL[resolved]}）。`,
      allocatedNow: ks.allocated[resolved],
      unspentLeft: ks.unspentPoints,
      actualAllocated: 0,
      resolvedDomain: resolved,
    };
  }
  const room = 100 - ks.allocated[resolved];
  if (room <= 0) {
    return {
      ok: false,
      reason: `${KNOWLEDGE_DOMAIN_LABEL[resolved]}学识已满 100 点，选别的领域分吧（${KNOWLEDGE_DOMAIN_CHOICES_TEXT}）。`,
      allocatedNow: 100,
      unspentLeft: ks.unspentPoints,
      actualAllocated: 0,
      resolvedDomain: resolved,
    };
  }
  const actual = Math.min(pts, room);
  ks.allocated[resolved] += actual;
  ks.unspentPoints -= actual;
  return {
    ok: true,
    allocatedNow: ks.allocated[resolved],
    unspentLeft: ks.unspentPoints,
    actualAllocated: actual,
    resolvedDomain: resolved,
  };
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
      if (Number.isFinite(c.expiresAtMs) && isKnownCourseId(c.courseId) && !ks.expiredCourseIds?.includes(c.courseId)) {
        (ks.expiredCourseIds ??= []).push(c.courseId);
      }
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
      reason: `「${course.name}」学费 ${course.tuition} 元（仅限自有资金 ownCash），当前自有资金只有 ${ownCash.toFixed(2)} 元，还差 ${(course.tuition - ownCash).toFixed(2)} 元。`,
    };
  }
  return { ok: true };
}
