import { COURSE_CATALOG, KNOWLEDGE_DOMAIN_LABEL, resolveKnowledgeDomain, type CourseDef, type EnrolledCourse } from './knowledge.ts';

const selectors = ['course_id', 'what', 'course_name', 'courseId', 'courseName', 'name', 'course', 'id'];
const fields = new Set(['kind', 'action', 'domain', 'tier', ...selectors]);
const clean = (s: string) => s.trim().replace(/^(?:「([^」]+)」|《([^》]+)》|“([^”]+)”)$/, '$1$2$3').trim();
const matches = (c: CourseDef, value: string) => c.id === clean(value) || c.name === clean(value);

export const courseListCall = 'life_growth(kind="enroll",action="list")';
export const enrollCall = (c: CourseDef) => `life_growth(kind="enroll",action="enroll",course_id="${c.id}")`;
export const attendCall = (id: string) => `life_growth(kind="attend",course_id="${id}")`;

export function isCourseRequest(args: Record<string, unknown>, kind: string, action: string): boolean {
  return ['enroll', 'attend'].includes(kind) || ['enroll', 'attend'].includes(action)
    || selectors.some(k => k !== 'what' && Object.hasOwn(args, k))
    || Object.hasOwn(args, 'tier')
    || [args.domain, args.what].some(v => typeof v === 'string'
      && (COURSE_CATALOG.some(c => matches(c, v)) || /^course_|次卡|研修班|基础班/.test(v)));
}

export function currentCourses(active: EnrolledCourse[]): string {
  return active.length
    ? '在读：' + active.map(c => `「${c.name}」余 ${c.sessionsLeft}/${c.sessionsTotal} 节，${attendCall(c.courseId)}`).join('；') + '。'
    : '当前没有在读的次卡班。';
}

function option(c: CourseDef): string {
  return `「${c.name}」${c.domain}/${c.tier} · ¥${c.tuition} · ${c.sessions}节/${c.validDays}天 · ${c.onlineAllowedInTrip ? '在途可线上' : '实操'}`
    + (c.minDomainKnowledge ? ` · 需${KNOWLEDGE_DOMAIN_LABEL[c.domain]}学识≥${c.minDomainKnowledge}` : '')
    + `\n  ${enrollCall(c)}`;
}

/** 先逐字段核对，同一请求里的坏编号不能被正确名称或旧领域参数覆盖。 */
export function selectCourse(args: Record<string, unknown>, kind: string, action: string, active: EnrolledCourse[], expiredIds: readonly string[] = []):
  { op: 'enroll' | 'attend'; course: CourseDef } | { text: string } {
  let candidates = [...COURSE_CATALOG];
  const hint = (why: string, options = candidates) => ({
    text: `本次没有报名或上课，未扣费。${why}${currentCourses(active)}\n查全表用 ${courseListCall}。可用课号与报名示例：\n`
      + (options.length ? options : COURSE_CATALOG).slice(0, 2).map(option).join('\n'),
  });
  if (Object.keys(args).some(k => !fields.has(k) || typeof args[k] !== 'string' || !args[k].trim())) {
    return hint('请去掉无关或空字段，用 course_id 填编号或中文全名。');
  }
  const attending = kind === 'attend' || action === 'attend';
  const domain = String(args.domain ?? '').trim();
  const tier = String(args.tier ?? '').trim().toLowerCase();
  const names = selectors.filter(k => Object.hasOwn(args, k)).map(k => String(args[k]));
  const domainKey = resolveKnowledgeDomain(domain);
  if (domain && !domainKey) names.push(domain);
  for (const name of names) {
    const exact = COURSE_CATALOG.filter(c => matches(c, name));
    // 旧上课接口允许 course_id 填领域，必须仅命中一门在读课程。
    const legacy = attending && name === args.course_id && resolveKnowledgeDomain(name);
    if (!exact.length && !legacy) {
      return hint('找不到这个编号或完整班名，不能用简称选课。', COURSE_CATALOG.filter(c => c.name.includes(clean(name))));
    }
    const next = candidates.filter(c => exact.includes(c) || c.domain === legacy);
    if (!next.length) return hint('课程编号和名称冲突，请只保留同一门课。', [...candidates, ...exact]);
    candidates = next;
  }
  if (domainKey) {
    const next = candidates.filter(c => c.domain === domainKey);
    if (!next.length) return hint('领域与课程冲突。');
    candidates = next;
  }
  if (tier) {
    const level = ['basic', 'audit', '基础', '基础班'].includes(tier) ? 'basic'
      : ['advanced', 'lab', '进阶', '进阶班'].includes(tier) ? 'advanced' : null;
    if (!level) return hint('档位无效，请用 basic 或 advanced。');
    const next = candidates.filter(c => c.tier === level);
    if (!next.length) return hint('档位与课程冲突。');
    candidates = next;
  }
  if (kind && !['enroll', 'attend'].includes(kind)) return hint('灵活次卡班用 kind="enroll" 报名、kind="attend" 上课。');
  if (action === 'list' || (!action && kind === 'enroll' && !domain && !tier && !names.length)) {
    return { text: `灵活次卡班目录（仅查询，本次没有报名或上课，未扣费）。${currentCourses(active)}\n`
      + '同时最多在读 2 班，每日共上 1 节。学费仅用自有资金。course_id 也可填中文全名，报名成功后用 kind="attend" 和同一课号上课。\n'
      + candidates.map(option).join('\n') };
  }
  if (action && (!['enroll', 'attend'].includes(action) || (kind && kind !== action))) {
    return hint('动作无效或与 kind 冲突。报名用 action="enroll"，上课用 kind="attend"。');
  }
  if (attending) {
    const enrolled = candidates.filter(c => active.some(a => a.courseId === c.id));
    if (!enrolled.length) {
      const expired = candidates.filter(c => expiredIds.includes(c.id));
      if (expired.length) return hint('当前没有在读的对应课程。' + expired.map(c => '「' + c.name + '」已过期。').join(''), expired);
      return hint('当前没有在读的对应课程。');
    }
    if (enrolled.length > 1) return hint('匹配多门在读课程，请用准确课号。');
    return { op: 'attend', course: enrolled[0] };
  }
  // 兼容旧工具的明确三元组。仅填名称、课号或档位不构成支付授权。
  if (!action && !(kind === 'enroll' && domainKey && tier && !names.length && !Object.hasOwn(args, 'action'))) {
    return hint('未指定报名动作 action="enroll"。');
  }
  if (candidates.length !== 1) return hint('未指定唯一课程，请传 course_id 或同时填写 domain 和 tier。');
  return { op: 'enroll', course: candidates[0] };
}
