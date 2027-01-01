/**
 * 日程与规划（单 43）：纯函数，不碰文件、不碰宿主。
 *
 * 三条铁律：
 * 1. 完工归日一律 `dateKeyForInstantInZone(completedAt, 当时所在时区)`——不走 `herLocalMoment`
 *    （新鲜时忽略传入时刻、断更时丢时区）。时区只在完全没有已知值时才退回机器本地钟。
 * 2. 完工台账 `completedActivities` 只在真正成功结算时由调用方写入，按 `eventKey` 去重，
 *    绝不读开工字段（`job.lastAt` / `lastCourseAttendDate`）。
 * 3. 日历只读聚合，不双写；拿不到可证日期的一律 `null`，不拼假日期。
 */
import type { LifeState } from './state.ts';
import { normalizeCityName } from './jobs.ts';

export const SCHEDULE_MAX_ROUTINES = 30;
export const SCHEDULE_MAX_EVENTS = 120;
export const SCHEDULE_KEEP_DAYS = 14;
export const SCHEDULE_MAX_REMINDED = 200;

export type CompletedCategory = 'work' | 'study' | 'estate' | 'hobby' | 'wash' | 'rest';

export interface CompletedActivity {
  day: string;
  category: CompletedCategory;
  eventKey: string;
  completedAtMs: number;
}

export interface ScheduleRoutine {
  /** 旧模板没有来源，不能据此推断为双方约定。 */
  createdBy?: 'user' | 'pet';
  source?: ScheduleSource;
  id: string;
  title: string;
  category: CompletedCategory | 'custom';
  /** morning / afternoon / evening / any —— 面板上只出中文。 */
  slot: 'morning' | 'afternoon' | 'evening' | 'any';
  /** 0=周日 … 6=周六（当地星期）。 */
  weekdays: number[];
  enabled: boolean;
  autoSuspendWhenAwayOrSick: boolean;
  remindTime?: string;
  note?: string;
}

export type ScheduleSource = 'agreement' | 'self';
export type ScheduleEventKind = 'travel' | 'goal' | 'task' | 'day_override';
export type ScheduleOverrideMode = 'travel' | 'rest';

export interface ScheduleEvent {
  id: string;
  dateKey: string;
  kind: ScheduleEventKind;
  title: string;
  cityName?: string;
  overrideMode?: ScheduleOverrideMode;
  remindTime?: string;
  note?: string;
  doneAtMs?: number | null;
  postponedFromDateKey?: string | null;
  createdBy: 'user' | 'pet';
  source?: ScheduleSource;
}

export interface ScheduleState {
  routines: ScheduleRoutine[];
  events: ScheduleEvent[];
  /** 自有资金出游门槛（元，0=不限制）。只有用户经面板能改，鱼无权改。 */
  minOwnCashForTravel: number;
  /** 自定义类日常的人工打勾：dateKey → routineId。 */
  dailyChecks: Record<string, string[]>;
  /** 幂等提醒键。近 200 条之外保留仍有效的单次项和近期周模板记录，兼容越额旧档。 */
  remindedKeys: string[];
  /** 最近一次做过睡前复盘的当地日。 */
  reviewedDay?: string | null;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const CATEGORIES: CompletedCategory[] = ['work', 'study', 'estate', 'hobby', 'wash', 'rest'];
const SLOTS = ['morning', 'afternoon', 'evening', 'any'] as const;
const KINDS: ScheduleEventKind[] = ['travel', 'goal', 'task', 'day_override'];

export const SLOT_LABEL: Record<ScheduleRoutine['slot'], string> = { morning: '早上', afternoon: '下午', evening: '晚上', any: '随时' };
export const CATEGORY_LABEL: Record<CompletedCategory | 'custom', string> = {
  work: '打工', study: '学习', estate: '庄园照料', hobby: '爱好', wash: '洗漱', rest: '休息', custom: '自定义',
};
export const EVENT_KIND_LABEL: Record<ScheduleEventKind, string> = {
  travel: '出游', goal: '目标', task: '待办', day_override: '单日安排',
};
export const WEEKDAY_LABEL = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/* ------------------------------------------------------------------ */
/* 时区与归日                                                          */
/* ------------------------------------------------------------------ */

const zoneFormatters = new Map<string, Intl.DateTimeFormat>();

function machineDay(instant: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${instant.getFullYear()}-${p(instant.getMonth() + 1)}-${p(instant.getDate())}`;
}

function calendarFormatter(tz: string): Intl.DateTimeFormat | undefined {
  let fmt = zoneFormatters.get(tz);
  if (!fmt) {
    try {
      fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    } catch {
      return undefined;
    }
    zoneFormatters.set(tz, fmt);
  }
  return fmt;
}

/**
 * 把给定瞬时精确换算到给定时区的 `YYYY-MM-DD`。没有有效时区（或时区名非法）才退回机器本地钟。
 */
export function dateKeyForInstantInZone(instant: Date, timezone?: string | null): string {
  const tz = typeof timezone === 'string' ? timezone.trim() : '';
  if (!tz) return machineDay(instant);
  const ms = instant.getTime();
  if (!Number.isFinite(ms)) return machineDay(instant);
  const fmt = calendarFormatter(tz);
  if (!fmt) return machineDay(instant);
  const parts = fmt.formatToParts(instant);
  const get = (t: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function zonedParts(instant: Date, timezone?: string | null): { dateKey: string; weekday: number; hhmm: string } {
  const tz = typeof timezone === 'string' ? timezone.trim() : '';
  if (!tz) {
    return { dateKey: machineDay(instant), weekday: instant.getDay(), hhmm: `${String(instant.getHours()).padStart(2, '0')}:${String(instant.getMinutes()).padStart(2, '0')}` };
  }
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' })
      .formatToParts(instant);
    const get = (t: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === t)?.value ?? '';
    const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
    return { dateKey: `${get('year')}-${get('month')}-${get('day')}`, weekday: wd < 0 ? 0 : wd, hhmm: `${get('hour')}:${get('minute')}` };
  } catch {
    return zonedParts(instant, null);
  }
}

/** 当时所在时区：新鲜快照的目的地时区 > 最近已知 > 居家；都没有才让 `dateKeyForInstantInZone` 退回机器钟。 */
export function resolveZone(
  state: Pick<LifeState, 'lastKnownTimezone' | 'homeTimezone'>,
  journey?: { clockStale?: boolean | null; cityTz?: string | null } | null,
): string | undefined {
  if (journey && !journey.clockStale && typeof journey.cityTz === 'string' && journey.cityTz.trim()) return journey.cityTz;
  return state.lastKnownTimezone?.trim() || state.homeTimezone?.trim() || undefined;
}

export function shiftDateKey(dateKey: string, days: number): string {
  const d = new Date(`${dateKey}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 真实日历校验：拒绝 2027-02-29 这类会被 Date.parse 滚到下月的假日期。 */
export const isDateKey = (v: unknown): v is string => {
  if (typeof v !== 'string' || !DAY_RE.test(v)) return false;
  const y = Number(v.slice(0, 4));
  const m = Number(v.slice(5, 7));
  const d = Number(v.slice(8, 10));
  if (m < 1 || m > 12 || d < 1) return false;
  const dt = new Date(0);
  dt.setUTCHours(0, 0, 0, 0);
  dt.setUTCFullYear(y, m - 1, d);
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};
const isTime = (v: unknown): v is string => typeof v === 'string' && TIME_RE.test(v) && Number(v.slice(0, 2)) < 24 && Number(v.slice(3)) < 60;
const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

export function fitsUserText(text: string, max: number): boolean {
  return text.length <= max && !/[\p{Cs}\uFFFD]|\u200D$/u.test(text);
}

function clip(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  const text = v.replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  if (graphemes) return text.slice(0, graphemes.segment(text).containing(max)!.index);
  // shortcut: 缺少 Segmenter 时按码点保留常用组合，复杂字素需完整 ICU。
  let result = '', cluster = '';
  for (const point of text) {
    if (cluster && !cluster.endsWith('\u200D') && !/[\p{M}\p{Emoji_Modifier}\u200D]/u.test(point)) {
      result += cluster;
      cluster = '';
    }
    cluster += point;
    if (result.length + cluster.length > max) break;
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* 完工台账                                                            */
/* ------------------------------------------------------------------ */

export function normalizeCompletedActivities(raw: unknown, nowMs: number): CompletedActivity[] {
  if (!Array.isArray(raw)) return [];
  const floor = nowMs - SCHEDULE_KEEP_DAYS * 86_400_000;
  const out: CompletedActivity[] = [];
  const seen = new Set<string>();
  for (const v of raw) {
    if (!v || typeof v !== 'object') continue;
    const o = v as Record<string, unknown>;
    const completedAtMs = Number(o.completedAtMs);
    const category = o.category as CompletedCategory;
    const eventKey = clip(o.eventKey, 160);
    if (!CATEGORIES.includes(category) || !eventKey || !isDateKey(o.day) || !Number.isFinite(completedAtMs)) continue;
    if (completedAtMs < floor || seen.has(eventKey)) continue;
    seen.add(eventKey);
    out.push({ day: o.day!, category, eventKey, completedAtMs: Math.round(completedAtMs) });
  }
  return out;
}

/** 仅由真正成功结算的调用点调用；同一 `eventKey` 只记一次。 */
export function recordCompletedActivity(
  state: LifeState,
  category: CompletedCategory,
  key: string,
  completedAt: Date,
  timezone?: string | null,
): CompletedActivity | null {
  const completedAtMs = completedAt.getTime();
  const day = dateKeyForInstantInZone(completedAt, timezone);
  const eventKey = `${category}:${key}:${day}`;
  state.completedActivities = normalizeCompletedActivities(state.completedActivities, completedAtMs);
  if (state.completedActivities.some((c) => c.eventKey === eventKey)) return null;
  const rec = { day, category, eventKey, completedAtMs };
  state.completedActivities.push(rec);
  return rec;
}

/** 「现在手上这项活动」开工时所在的时区（每个推进周期补盖一次章，读档也在）。 */
export function stampActivityZone(state: LifeState, journey?: { clockStale?: boolean | null; cityTz?: string | null } | null): void {
  const act = state.activity as { timezone?: string | null } | null | undefined;
  if (act && !act.timezone) {
    const zone = resolveZone(state, journey);
    if (zone) act.timezone = zone;
  }
}

/* ------------------------------------------------------------------ */
/* 日程状态                                                            */
/* ------------------------------------------------------------------ */

export function emptySchedule(): ScheduleState {
  return { routines: [], events: [], minOwnCashForTravel: 0, dailyChecks: {}, remindedKeys: [], reviewedDay: null };
}

export function normalizeSchedule(raw: unknown): ScheduleState {
  const s = emptySchedule();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return s;
  const o = raw as Record<string, unknown>;
  if (Array.isArray(o.routines)) {
    for (const v of o.routines) {
      // 与单日安排一样，容量只限制新增，已有的有效模板必须能在面板逐条管理。
      if (!v || typeof v !== 'object') continue;
      const r = v as Record<string, unknown>;
      const title = clip(r.title, 40);
      const id = clip(r.id, 64);
      const weekdays = Array.isArray(r.weekdays) ? [...new Set(r.weekdays.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort() : [];
      if (!ID_RE.test(id) || !title || !weekdays.length) continue;
      if (!CATEGORIES.includes(r.category as CompletedCategory) && r.category !== 'custom') continue;
      s.routines.push({
        ...(r.createdBy === 'pet' || r.createdBy === 'user' ? { createdBy: r.createdBy } : {}),
        ...(r.source === 'agreement' || r.source === 'self' ? { source: r.source } : {}),
        id, title, category: r.category as ScheduleRoutine['category'],
        slot: (SLOTS as readonly string[]).includes(r.slot as string) ? r.slot as ScheduleRoutine['slot'] : 'any',
        weekdays, enabled: r.enabled !== false,
        autoSuspendWhenAwayOrSick: r.autoSuspendWhenAwayOrSick !== false,
        ...(isTime(r.remindTime) ? { remindTime: r.remindTime } : {}),
        ...(clip(r.note, 120) ? { note: clip(r.note, 120) } : {}),
      });
    }
  }
  if (Array.isArray(o.events)) {
    const out: ScheduleEvent[] = [];
    for (const v of o.events) {
      if (!v || typeof v !== 'object') continue;
      const e = v as Record<string, unknown>;
      const id = clip(e.id, 64);
      const title = clip(e.title, 40);
      if (!ID_RE.test(id) || !title || !isDateKey(e.dateKey) || !KINDS.includes(e.kind as ScheduleEventKind)) continue;
      const done = typeof e.doneAtMs === 'number' && Number.isFinite(e.doneAtMs);
      const doneAtMs = done ? Math.round(e.doneAtMs as number) : null;
      const item: ScheduleEvent = {
        id, dateKey: e.dateKey, kind: e.kind as ScheduleEventKind, title,
        ...(clip(e.cityName, 40) ? { cityName: clip(e.cityName, 40) } : {}),
        ...(e.overrideMode === 'travel' || e.overrideMode === 'rest' ? { overrideMode: e.overrideMode } : {}),
        ...(isTime(e.remindTime) ? { remindTime: e.remindTime } : {}),
        ...(clip(e.note, 200) ? { note: clip(e.note, 200) } : {}),
        doneAtMs,
        ...(isDateKey(e.postponedFromDateKey) ? { postponedFromDateKey: e.postponedFromDateKey } : {}),
        ...(e.source === 'agreement' || e.source === 'self' ? { source: e.source } : {}),
        createdBy: e.createdBy === 'pet' ? 'pet' : 'user',
      };
      out.push(item);
    }
    // 旧版单日覆盖曾允许突破上限。只在新增时限额，不能在读档时按插入顺序挤掉未办事项。
    s.events = out;
  }
  const min = Number(o.minOwnCashForTravel);
  s.minOwnCashForTravel = Number.isFinite(min) && min > 0 ? Math.round(min * 100) / 100 : 0;
  if (o.dailyChecks && typeof o.dailyChecks === 'object' && !Array.isArray(o.dailyChecks)) {
    const custom = new Set(s.routines.filter((r) => r.category === 'custom').map((r) => r.id));
    for (const [k, list] of Object.entries(o.dailyChecks as Record<string, unknown>)) {
      if (!isDateKey(k) || !Array.isArray(list)) continue;
      const ids = [...new Set(list.map((x) => clip(x, 64)).filter((x) => custom.has(x)))];
      if (ids.length) s.dailyChecks[k] = ids;
    }
  }
  if (Array.isArray(o.remindedKeys)) {
    s.remindedKeys = [...new Set(o.remindedKeys.map((x) => clip(x, 160)).filter(Boolean))];
    trimReminderKeys(s);
  }
  if (isDateKey(o.reviewedDay)) s.reviewedDay = o.reviewedDay;
  return s;
}

/** 读档早于 Journey 刷新。仅清理在本机和上次所在地都已过期的已结事件。 */
export function normalizeScheduleFor(raw: unknown, now: Date, timezone?: string | null): ScheduleState {
  const s = normalizeSchedule(raw);
  const local = machineDay(now);
  const last = dateKeyForInstantInZone(now, timezone);
  const today = local < last ? local : last;
  s.events = s.events.filter((e) => e.doneAtMs === null || e.dateKey >= today);
  return s;
}

/* ------------------------------------------------------------------ */
/* 护栏与当日视图                                                      */
/* ------------------------------------------------------------------ */

export interface SuspensionInput {
  sick: boolean;
  /** 熬夜虚弱 / 精力见底。 */
  tired: boolean;
  away: boolean;
}

const HIGH_COST: (CompletedCategory | 'custom')[] = ['work', 'study', 'estate', 'hobby', 'custom'];

export interface RoutineView {
  id: string;
  title: string;
  categoryLabel: string;
  sourceLabel: string;
  slotLabel: string;
  weekdays: number[];
  remindTime: string | null;
  note: string | null;
  status: 'done' | 'pending' | 'suspended';
  /** 暂挂时给用户看的中文原因；否则 null。 */
  suspendLabel: string | null;
}

export interface ScheduleEventView extends ScheduleEvent {
  kindLabel: string;
  done: boolean;
}

export interface DayOverrideView {
  mode: ScheduleOverrideMode;
  label: string;
}

export const OVERRIDE_LABEL: Record<ScheduleOverrideMode, string> = { travel: '出游日', rest: '彻底躺平日' };

/**
 * 单项是否被自动暂挂及原因。只做判定不落盘——康复/归家自然恢复。
 */
export function routineSuspension(
  routine: ScheduleRoutine,
  dayOverride: ScheduleOverrideMode | null,
  guard: SuspensionInput,
): string | null {
  if (dayOverride === 'rest' && routine.category !== 'rest' && routine.category !== 'wash') return '今天彻底躺平，已暂挂';
  if (dayOverride === 'travel' && routine.autoSuspendWhenAwayOrSick && routine.category !== 'rest' && routine.category !== 'wash') return '今天出游，已暂挂';
  if (!routine.autoSuspendWhenAwayOrSick) return null;
  const heavy = HIGH_COST.includes(routine.category) || routine.slot !== 'any';
  if (guard.sick && heavy) return '生病中，先养好再照常';
  if (guard.tired && heavy) return '熬夜后虚弱，先补觉';
  if (guard.away && routine.category !== 'rest' && routine.category !== 'wash') return '人在旅途，居家日常先暂挂';
  return null;
}

function routineDone(state: LifeState, routine: ScheduleRoutine, today: string): boolean {
  if (routine.category === 'custom') return (state.schedule?.dailyChecks?.[today] ?? []).includes(routine.id);
  return (state.completedActivities ?? []).some((c) => c.day === today && c.category === routine.category);
}

export interface ScheduleDay {
  dateKey: string;
  weekday: number;
  hhmm: string;
  override: DayOverrideView | null;
  routines: RoutineView[];
  events: ScheduleEventView[];
}

/** 日程判定所需的巡游视图子集（结构兼容 JourneyView）。 */
export interface ScheduleJourney {
  installed?: boolean;
  phase?: '' | 'home' | 'staying' | 'traveling';
  cityName?: string;
  /** traveling 时的目的地（journey `leg.toName`）。 */
  toName?: string;
  destinationCity?: string | null;
  clockStale?: boolean | null;
  cityTz?: string | null;
}

/** 当日出游事件是否与她的巡游状态对上：在途看目的地，停留看当前停留城。 */
export function isTravelEventMatched(
  event: Pick<ScheduleEvent, 'kind' | 'cityName'>,
  journey?: ScheduleJourney | null,
): boolean {
  if (event.kind !== 'travel' || !journey || journey.installed === false || journey.clockStale) return false;
  const phase = journey.phase;
  if (phase !== 'traveling' && phase !== 'staying') return false;
  const target = (event.cityName ?? '').trim();
  /* 策划口径：若填了 cityName 则严格比对；未填的可选出游在新鲜在途/停留一律视为匹配。 */
  if (!target) return true;
  const current = phase === 'traveling'
    ? ((journey.toName ?? '').trim() || (journey.destinationCity ?? '').trim())
    : (journey.cityName ?? '').trim();
  if (!current) return false;
  const a = normalizeCityName(target);
  return Boolean(a) && a === normalizeCityName(current);
}

/** 未来安排跟随 ENV 的当地钟。历史完工仍由 resolveZone 和开工时的时区归日。 */
export function planningZone(state: LifeState, journey?: ScheduleJourney | null): string | undefined {
  if (journey?.installed === false || journey?.clockStale) return undefined;
  const zone = journey?.installed ? journey.cityTz?.trim() : resolveZone(state, journey);
  return zone && calendarFormatter(zone) ? zone : undefined;
}

export function compareScheduled(a: ScheduleEvent, b: ScheduleEvent): number {
  return a.dateKey.localeCompare(b.dateKey) || (a.remindTime || '24:00').localeCompare(b.remindTime || '24:00')
    || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
}

export function scheduleSource(item: { source?: ScheduleSource; createdBy?: string }): string {
  if (item.source === 'agreement') return '用户约定';
  if (item.source === 'self') return '桌宠自订';
  return item.createdBy === 'pet' ? '桌宠记录' : item.createdBy === 'user' ? '用户添加' : '原有安排';
}

export function scheduleDay(state: LifeState, now: Date, journey: ScheduleJourney | null | undefined, guard: SuspensionInput): ScheduleDay {
  const parts = zonedParts(now, planningZone(state, journey));
  const sched = state.schedule ?? emptySchedule();
  const ov = sched.events.find((e) => e.kind === 'day_override' && e.dateKey === parts.dateKey && e.overrideMode);
  const override = ov?.overrideMode ? { mode: ov.overrideMode, label: OVERRIDE_LABEL[ov.overrideMode] } : null;
  return {
    dateKey: parts.dateKey,
    weekday: parts.weekday,
    hhmm: parts.hhmm,
    override,
    routines: sched.routines
      .filter((r) => r.enabled && r.weekdays.includes(parts.weekday))
      .map((r) => {
        const suspendLabel = routineSuspension(r, override?.mode ?? null, guard);
        return {
          id: r.id, title: r.title, sourceLabel: scheduleSource(r), categoryLabel: CATEGORY_LABEL[r.category], slotLabel: SLOT_LABEL[r.slot],
          weekdays: [...r.weekdays], remindTime: r.remindTime ?? null, note: r.note ?? null,
          status: suspendLabel ? 'suspended' : routineDone(state, r, parts.dateKey) ? 'done' : 'pending',
          suspendLabel,
        };
      }),
    events: sched.events
      .filter((e) => e.kind !== 'day_override' && e.dateKey === parts.dateKey)
      .sort(compareScheduled)
      .map((e) => ({ ...e, kindLabel: EVENT_KIND_LABEL[e.kind], done: e.doneAtMs != null || isTravelEventMatched(e, journey) })),
  };
}

/* ------------------------------------------------------------------ */
/* 提醒 / 晨间摘要 / 睡前复盘                                          */
/* ------------------------------------------------------------------ */

// 旧档可能有超过 200 条同时到期。只截尾会每分钟丢掉下一条待去重的键。
function trimReminderKeys(s: ScheduleState): void {
  if (s.remindedKeys.length <= SCHEDULE_MAX_REMINDED) return;
  const live = new Set(s.events.map((e) => `e:${e.id}:${e.dateKey}`));
  const routines = new Set(s.routines.map((r) => r.id));
  const recent = new Map<string, number>();
  for (let i = s.remindedKeys.length - 1; i >= 0; --i) {
    const key = s.remindedKeys[i]!;
    const match = /^(morning|r:([A-Za-z0-9_-]+)):\d{4}-\d{2}-\d{2}$/.exec(key);
    if (!match || (match[2] && !routines.has(match[2]))) continue;
    const count = recent.get(match[1]!) ?? 0;
    if (count < 2) {
      live.add(key);
      recent.set(match[1]!, count + 1);
    }
  }
  // 活跃记录不占普通历史的名额，否则大批到期可能挤掉先到的纪念日预告。
  let excess = s.remindedKeys.filter((key) => !live.has(key)).length - SCHEDULE_MAX_REMINDED;
  if (excess > 0) s.remindedKeys = s.remindedKeys.filter((key) => live.has(key) || excess-- <= 0);
}

/** 队列只保留键与计划时刻。待投递时重算候选，按当天仍有效的键取最新内容。 */
export interface ScheduleReminder {
  key: string;
  time: string;
  text: string;
}

export function scheduleReminderItems(state: LifeState, day: ScheduleDay, journey?: ScheduleJourney | null): ScheduleReminder[] {
  const out: ScheduleReminder[] = [];
  for (const r of day.routines) {
    if (!r.remindTime || r.status !== 'pending' || day.hhmm < r.remindTime) continue;
    const isCustom = state.schedule?.routines.find((x) => x.id === r.id)?.category === 'custom';
    out.push({
      key: `r:${r.id}:${day.dateKey}`, time: r.remindTime,
      text: isCustom
        ? `【日程提醒 ${r.remindTime}】「${r.title}」（${r.sourceLabel}·自定义日常，编号 ${r.id}）。自行安排，做完可用 life_intent(topic="schedule", action="done", id="${r.id}") 勾掉。`
        : `【日程提醒 ${r.remindTime}】「${r.title}」（${r.categoryLabel}）。按状态安排，做完自动打勾。`,
    });
  }
  for (const e of day.events) {
    if (!e.remindTime || e.done || isTravelEventMatched(e, journey) || day.hhmm < e.remindTime) continue;
    out.push({
      key: `e:${e.id}:${day.dateKey}`, time: e.remindTime,
      text: `【日程提醒 ${e.remindTime}】「${e.title}」（${scheduleSource(e)}·${e.kindLabel}，编号 ${e.id}）。自行决定，办完或顺延用 life_intent(topic="schedule", action="done" 或 "postpone", id="${e.id}")。`,
    });
  }
  return out;
}

/** 静音搭载可能只有一轮。先选出放得下的正文，再记对应的键，溢出项仍可在后续消息中提醒。 */
export function consumeScheduleReminders(state: LifeState, items: ScheduleReminder[], maxLines = Infinity): string[] {
  const sched = state.schedule!;
  const sent = new Set(sched.remindedKeys);
  const pending = items.filter(({ key }) => {
    if (sent.has(key)) return false;
    sent.add(key);
    return true;
  });
  const visible = pending.length > maxLines ? pending.slice(0, maxLines - 1) : pending;
  for (const { key } of visible) sched.remindedKeys.push(key);
  if (visible.length) trimReminderKeys(sched);
  const lines = visible.map(({ text }) => text);
  if (visible.length < pending.length) {
    lines.push(`另有 ${pending.length - visible.length} 项提示，按需用 life_intent(topic=schedule,action=list) 核对。`);
  }
  return lines;
}

export function dueScheduleReminders(state: LifeState, day: ScheduleDay, journey?: ScheduleJourney | null): string[] {
  return consumeScheduleReminders(state, scheduleReminderItems(state, day, journey));
}

export function scheduleMorningSummary(day: ScheduleDay): string {
  const open = day.routines.filter((r) => r.status !== 'done');
  const done = day.routines.filter((r) => r.status === 'done').length;
  const parts: string[] = [];
  if (day.override) parts.push(`今天是${day.override.label}`);
  if (done) parts.push(`日常已完成 ${done} 项`);
  const events = day.events.filter((e) => !e.done).map((e) =>
    `${scheduleSource(e)}·${e.kindLabel}「${e.title}」${e.cityName ? '去' + e.cityName : ''}${e.remindTime ? ' ' + e.remindTime : ''}`);
  const routines = open.map((r) => r.status === 'suspended' ? `${r.title}（${r.suspendLabel}）`
    : `${r.sourceLabel}「${r.title}」${r.remindTime ? ' ' + r.remindTime : ''}`);
  parts.push(...events.slice(0, 2), ...routines.slice(0, 2), ...events.slice(2), ...routines.slice(2));
  return parts.length ? `今日日程：${brief(parts, 6)}` : '今日日程：没有安排，轻松过一天。';
}

/** 当天再醒不重发。已到点的条目只在提醒正文中列出，避免和摘要重复。 */
export function morningOnce(state: LifeState, day: ScheduleDay): string {
  const key = 'morning:' + day.dateKey;
  if (day.hhmm >= '21:00' || state.schedule!.remindedKeys.includes(key)) return '';
  state.schedule!.remindedKeys.push(key);
  trimReminderKeys(state.schedule!);
  const separate = (kind: string, id: string, time?: string | null) =>
    state.schedule!.remindedKeys.includes(`${kind}:${id}:${day.dateKey}`) || (time && time <= day.hhmm);
  const routines = day.routines.filter((r) => !separate('r', r.id, r.status === 'pending' ? r.remindTime : null));
  const events = day.events.filter((e) => !separate('e', e.id, e.done ? null : e.remindTime));
  // 与 scheduleMorningSummary 一致：完成的周项仍有计数，完成的单次不生成正文。
  const hasDetail = day.override || routines.length > 0 || events.some((e) => !e.done);
  let summary: string;
  if (hasDetail || (!day.events.length && !day.routines.length)) {
    summary = scheduleMorningSummary({ ...day, routines, events });
  } else if (day.events.every((e) => e.done) && day.routines.every((r) => r.status === 'done')) {
    summary = '今日日程：所有安排都已完成。';
  } else {
    summary = '今日日程：到点事项单独提醒。';
  }
  return summary + scheduleFocus(state, day, false);
}

/** 睡前复盘：未完成项零惩罚，只汇报；返回待顺延的日常 id。 */
export function scheduleReview(day: ScheduleDay, awake: boolean, journey?: ScheduleJourney | null): { due: boolean; pending: string[]; lines: string[] } {
  if (!awake || day.hhmm < '21:00') return { due: false, pending: [], lines: [] };
  const open = day.routines.filter((r) => r.status === 'pending').map((r) => r.title);
  const ev = day.events.filter((e) => !e.done && !isTravelEventMatched(e, journey)).map((e) => e.title);
  return {
    due: true,
    pending: [...open, ...ev],
    lines: [
      open.length || ev.length
        ? `今天的复盘：${brief([...new Set([...ev, ...open])], 5)}没做完。没有惩罚，按状态决定是否顺延。`
        : '今天的复盘：安排都完成了（或已合理暂挂），今天过得不错，早点休息～',
    ],
  };
}

function preview(text: string, max: number): string {
  return clip(text.replace(/[\p{Cs}\uFFFD]+|\u200D$/gu, '〔文字损坏〕'), max);
}

function brief(items: string[], max: number): string {
  return items.slice(0, max).map((item) => preview(item, 56)).join('；') + (items.length > max ? `等${items.length}项` : '');
}

/** 只搭载在现有决策/复盘上。各留一个位置给当前、临近和逾期，长清单由 list 查询。 */
export function scheduleFocus(state: LifeState, day: ScheduleDay, includeToday = true): string {
  const near = shiftDateKey(day.dateKey, 2);
  const open = (state.schedule?.events ?? []).filter((e) => e.kind !== 'day_override' && e.doneAtMs == null && e.dateKey <= near).sort(compareScheduled);
  const today = day.events.filter((e) => !e.done);
  const future = open.find((e) => e.dateKey > day.dateKey);
  const overdue = open.filter((e) => e.dateKey < day.dateKey).at(-1);
  const parts: string[] = [];
  const add = (date: string, title: string, source: string, time?: string | null) => {
    parts.push(`${date}${time ? ' ' + time : ''}·${source}「${preview(title, 18)}」`);
  };
  if (includeToday) {
    const next = today.find((e) => e.remindTime && e.remindTime >= day.hhmm) ?? today[0];
    const routine = day.routines.find((r) => r.status === 'pending');
    if (next) add('今天', next.title, scheduleSource(next), next.remindTime);
    if (routine) add('今天', routine.title, routine.sourceLabel, routine.remindTime);
  }
  if (future) add(future.dateKey, future.title, scheduleSource(future), future.remindTime);
  else {
    // 预览下一次轮到的周模板。届时仍按出游、体力和单日覆盖判断是否暂挂。
    const nextDay = (day.weekday + 1) % 7;
    const template = state.schedule?.routines.find((r) => r.enabled && r.weekdays.includes(nextDay) && !r.weekdays.includes(day.weekday));
    if (template) add('明日周模板', template.title, scheduleSource(template), template.remindTime);
  }
  if (overdue) add('未完' + overdue.dateKey, overdue.title, scheduleSource(overdue), overdue.remindTime);
  return parts.length ? ` 日程参考（自主安排）${[...new Set(parts)].join('；')}。` : '';
}

/** 一键顺延：当日未完成的事件挪到次日并记 `postponedFromDateKey`；日常按周模板自然轮到下周，不双写。 */
export function postponeDayEvents(state: LifeState, day: ScheduleDay): number {
  let moved = 0;
  const tomorrow = shiftDateKey(day.dateKey, 1);
  const effectiveDone = new Set(day.events.filter((e) => e.done).map((e) => e.id));
  for (const e of state.schedule!.events) {
    if (e.kind === 'day_override' || e.dateKey !== day.dateKey || e.doneAtMs != null || effectiveDone.has(e.id)) continue;
    e.postponedFromDateKey = day.dateKey;
    e.dateKey = tomorrow;
    moved += 1;
  }
  state.schedule!.reviewedDay = day.dateKey;
  return moved;
}

/* ------------------------------------------------------------------ */
/* 攒钱预测 / 重要日期                                                 */
/* ------------------------------------------------------------------ */

export interface SavingsForecast {
  dailyNet: number | null;
  days: number | null;
  dateKey: string | null;
  reachable: boolean;
}

/** 严按 (ownIncome - ownExpense)/7 算纯自有日均净赚；<= 0 或无流水一律 null，零 NaN / Infinity。 */
export function savingsForecast(
  ledger: { ownIncome?: number; ownExpense?: number } | null | undefined,
  ownCash: number,
  target: number,
  today: string,
): SavingsForecast {
  const income = Number(ledger?.ownIncome);
  const expense = Number(ledger?.ownExpense);
  if (!Number.isFinite(income) || !Number.isFinite(expense)) return { dailyNet: null, days: null, dateKey: null, reachable: false };
  const dailyNet = (income - expense) / 7;
  const gap = target - ownCash;
  if (!(dailyNet > 0) || !(gap > 0) || !Number.isFinite(dailyNet)) return { dailyNet: dailyNet > 0 ? Math.round(dailyNet * 100) / 100 : null, days: null, dateKey: null, reachable: false };
  const days = Math.ceil(gap / dailyNet);
  return {
    dailyNet: Math.round(dailyNet * 100) / 100,
    days,
    dateKey: days <= 180 ? shiftDateKey(today, days) : null,
    reachable: days <= 180,
  };
}

export interface ImportantDate {
  dateKey: string;
  title: string;
  kind: 'lease' | 'comp' | 'pledge';
}

export interface PledgeSummaryInput {
  inviteId: string;
  cityId: string;
  cityName: string;
  targetDateKey: string | null;
  days: number;
  withPets: string[];
}

/** 三类系统日期只读聚合：庄园租约到期/扣费日、双周雅集截稿与揭晓日、有可证日期的同行约定。 */
export function importantDates(
  state: LifeState,
  pledge: PledgeSummaryInput | null,
  comp: { revealAtMs: number },
  timezone?: string | null,
): ImportantDate[] {
  const out: ImportantDate[] = [];
  for (const lease of state.dlcEstate?.farmLeases ?? []) {
    if (lease.status !== 'active') continue;
    const name = lease.name || (lease.kind === 'ranch' ? '牧场' : lease.kind === 'shop' ? '小店' : '菜地');
    if (lease.expiresAt && Number.isFinite(Date.parse(lease.expiresAt))) {
      out.push({ dateKey: dateKeyForInstantInZone(new Date(lease.expiresAt), timezone), title: `${name}租约到期`, kind: 'lease' });
    }
    if (lease.nextBillingAt && Number.isFinite(Date.parse(lease.nextBillingAt))) {
      out.push({ dateKey: dateKeyForInstantInZone(new Date(lease.nextBillingAt), timezone), title: `${name}租约扣费`, kind: 'lease' });
    }
  }
  out.push({ dateKey: dateKeyForInstantInZone(new Date(comp.revealAtMs), timezone), title: '双周雅集截稿', kind: 'comp' });
  out.push({ dateKey: dateKeyForInstantInZone(new Date(comp.revealAtMs), timezone), title: '双周雅集揭晓', kind: 'comp' });
  if (pledge && isDateKey(pledge.targetDateKey)) {
    out.push({ dateKey: pledge.targetDateKey, title: `与${pledge.withPets.join('、') || '同伴'}同行去${pledge.cityName}`, kind: 'pledge' });
  }
  return out;
}

/** 重要日期提前 1 天提醒（幂等）；`targetDateKey === null` 的同行约定不提醒也不标格。 */
export function importantReminderItems(today: string, dates: ImportantDate[]): ScheduleReminder[] {
  const tomorrow = shiftDateKey(today, 1);
  return dates.filter((d) => d.dateKey === tomorrow).map((d) => ({
    key: `d:${d.kind}:${d.title}:${d.dateKey}`, time: '',
    text: `明天是「${d.title}」的日子，记得提前准备一下。`,
  }));
}

export function dueImportantDateReminders(state: LifeState, today: string, dates: ImportantDate[]): string[] {
  return consumeScheduleReminders(state, importantReminderItems(today, dates));
}

/* ------------------------------------------------------------------ */
/* life_intent 编辑语法                                                */
/* ------------------------------------------------------------------ */

export type ScheduleIntentInput = Record<string, unknown>;

export interface ScheduleIntentResult {
  ok: boolean;
  text: string;
  readOnly?: boolean;
}

const DAY_MONTH_RE = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?$/;

/** `YYYY-MM-DD` 或 `YYYY-MM-DD HH:mm` → { dateKey, remindTime? }；非法返回 null。 */
export function parseWhen(raw: unknown): { dateKey: string; remindTime?: string } | null {
  if (typeof raw !== 'string') return null;
  const m = DAY_MONTH_RE.exec(raw.trim());
  if (!m) return null;
  const dateKey = `${m[1]}-${m[2]}-${m[3]}`;
  if (!isDateKey(dateKey)) return null;
  if (m[4] === undefined) return { dateKey };
  const remindTime = `${m[4]}:${m[5]}`;
  if (!isTime(remindTime)) return null;
  return { dateKey, remindTime };
}

function newId(prefix: string, existing: Set<string>): string {
  for (let n = 0; n < 50; n += 1) {
    const id = `${prefix}${Math.random().toString(36).slice(2, 10)}`;
    if (!existing.has(id)) return id;
  }
  return `${prefix}${Date.now().toString(36)}`;
}

export function routineConflict(sched: ScheduleState, title: string, weekdays: number[], exceptId?: string): ScheduleRoutine | undefined {
  return sched.routines.find((r) => r.id !== exceptId && r.title === title && r.weekdays.some((n) => weekdays.includes(n)));
}

export function eventStamp(e: Pick<ScheduleEvent, 'dateKey' | 'remindTime' | 'id'>): string {
  return `${e.dateKey} ${e.remindTime ?? '未定时'}（编号 ${e.id}）`;
}

function routineStamp(r: ScheduleRoutine): string {
  return `${r.weekdays.map((n) => WEEKDAY_LABEL[n]).join('、')} ${r.remindTime ?? SLOT_LABEL[r.slot]}（编号 ${r.id}）`;
}

export function eventConflict(sched: ScheduleState, title: string, dateKey: string, exceptId?: string): string {
  const prev = sched.events.find((e) => e.id !== exceptId && e.kind !== 'day_override' && e.title === title && e.dateKey === dateKey);
  return prev ? `当天已有同名安排 ${eventStamp(prev)}，未重复写入。` : '';
}

export const FULL_CALENDAR = `日程已满（含单日覆盖共 ${SCHEDULE_MAX_EVENTS} 条），请先在日历清理旧项。`;
/** 保留正常组合字符、表情和连接符，但不能把纯空白、控制符或零宽字符当成标题。 */
export function validScheduleTitle(title: string): boolean {
  return fitsUserText(title, 40) && /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{C}\p{M}\u2800]/u.test(title);
}

/** 异常旧档中编号碰撞时，不能把第一条当成用户指的那条。 */
export function ambiguousScheduleId(sched: ScheduleState, id: string): boolean {
  return sched.events.filter((e) => e.kind !== 'day_override' && e.id === id).length
    + sched.routines.filter((r) => r.id === id).length > 1;
}

const WRITE_HELP = '单次用 action=add_event，传 what 和当地 when=YYYY-MM-DD[ HH:mm]。每周用 action=add_routine，when 如 1,3 19:00（周日为 0）。';

/** 只改日程。宿主确认保存成功后才能交付成功回执。 */
export function applyScheduleIntent(
  state: LifeState,
  args: ScheduleIntentInput,
  now: Date,
  ctx: { zone: string | undefined; clock?: Date; away: boolean; sick: boolean; tired: boolean; journey?: ScheduleJourney | null },
): ScheduleIntentResult {
  const sched = state.schedule ?? (state.schedule = emptySchedule());
  const fail = (text: string): ScheduleIntentResult => ({ ok: false, text: `日程未受理。${text}` });
  if (args.minOwnCashForTravel !== undefined || args.travelGate !== undefined || args.minOwnCash !== undefined) {
    return fail('出游资金门槛只有用户能在面板里改。');
  }
  // 兼容旧版 drop:true + id；混有新增字段时只给写法，绝不误删。
  const legacyDrop = args.action === undefined && args.drop === true && Object.keys(args).every((k) => ['topic', 'drop', 'id'].includes(k));
  const action = legacyDrop ? 'drop' : args.action ?? 'list';
  if (typeof args.id === 'string' && ambiguousScheduleId(sched, args.id)) {
    return fail('旧档中有多条日程共用这个编号，无法唯一定位，请按日期核对。');
  }
  const findEvent = (id: unknown) => sched.events.find((e) => e.kind !== 'day_override' && e.id === id);
  const query = (text: string): ScheduleIntentResult => ({ ok: true, readOnly: true, text: `仅查询，未新增。${text}` });
  switch (action) {
    case 'list': {
      if (Object.keys(args).some((key) => !['topic', 'action', 'when', 'id'].includes(key))
        || (args.action == null && args.when !== undefined)) return query(WRITE_HELP);
      const day = scheduleDay(state, ctx.clock ?? now, ctx.journey, ctx);
      const clock = `当地 ${day.dateKey} ${day.hhmm}（${ctx.zone || '本机时区'}）`;
      const eventLine = (e: ScheduleEvent) => {
        const done = e.doneAtMs != null || (e.dateKey === day.dateKey && isTravelEventMatched(e, ctx.journey));
        return `${eventStamp(e)} ${e.title}·${scheduleSource(e)}${done ? '·已完成' : ''}`;
      };
      const routineLine = (r: ScheduleRoutine, key: string) => {
        const current = key === day.dateKey ? day.routines.find((x) => x.id === r.id) : undefined;
        const override = sched.events.find((e) => e.dateKey === key && e.kind === 'day_override');
        const suspended = current ? current.status === 'suspended'
          : routineSuspension(r, override?.overrideMode ?? null, { sick: false, tired: false, away: false }) !== null;
        const status = !r.enabled ? '已停用' : !r.weekdays.includes(new Date(key + 'T00:00:00Z').getUTCDay()) ? '未安排'
          : suspended ? '已暂挂' : routineDone(state, r, key) ? '已完成' : key < day.dateKey ? '无完成记录' : '待完成';
        return `${r.title} ${routineStamp(r)}·${scheduleSource(r)}·${key} ${status}`;
      };
      if (args.id !== undefined) {
        if (typeof args.id !== 'string' || !args.id || args.when !== undefined) return fail('请按编号 id 或日期 when 单独查询。');
        const ev = findEvent(args.id);
        const r = sched.routines.find((x) => x.id === args.id);
        return query(`${clock}。${ev ? eventLine(ev) : r ? routineLine(r, day.dateKey) : '找不到这条日程。'}`);
      }
      if (args.when !== undefined) {
        const key = parseWhen(args.when)?.dateKey;
        if (!key) return fail('查询日期请用当地 YYYY-MM-DD。');
        const wd = new Date(`${key}T00:00:00Z`).getUTCDay();
        const rows = sched.events.filter((e) => e.dateKey === key).sort(compareScheduled).map(eventLine);
        const weekly = sched.routines.filter((r) => r.weekdays.includes(wd)).map((r) => routineLine(r, key));
        return query(`${clock}。${key}：${rows.join('；') || '无单日安排'}${weekly.length ? '\n周模板（实际按当日状态暂挂）：' + weekly.join('；') : ''}`);
      }
      const week = scheduleWeek(state, day.dateKey, ctx.journey);
      const todayCustomIds = day.routines
        .filter((r) => r.status === 'pending' && sched.routines.some((x) => x.id === r.id && x.category === 'custom'))
        .map((r) => `${r.title}（自定义日常，编号 ${r.id}）`).join('；');
      const templates = sched.routines.filter((r) => r.createdBy === 'pet' && !day.routines.some((x) => x.id === r.id));
      return query([
        clock, scheduleMorningSummary(day), `今天至未来 7 天未完：${week.slice(0, 16).join('；') || '暂无安排'}${week.length > 16 ? '（仅列前16项）' : ''}`,
        todayCustomIds && `今日可勾自定义日常：${todayCustomIds}`,
        templates.length ? `其他自定义周模板：${brief(templates.map((r) => routineLine(r, day.dateKey)), 6)}` : '',
        '其他日期或编号用 action=list 加 when=YYYY-MM-DD 或 id。',
        `当前自有资金出游门槛：${sched.minOwnCashForTravel > 0 ? `${sched.minOwnCashForTravel} 元` : '不限制'}。`,
      ].filter(Boolean).join('\n'));
    }
    case 'add_routine':
    case 'add_event': {
      if (Object.keys(args).some((k) => !['topic', 'action', 'what', 'when', 'source', 'note'].includes(k))) {
        return fail('仅可新增待办或每周自定义日常，不能覆盖已有安排、设置单日覆盖或修改自动打勾规则。' + WRITE_HELP);
      }
      const what = typeof args.what === 'string' ? args.what.replace(/\s+/g, ' ').trim() : '';
      if (!validScheduleTitle(what)) return fail('事项 what 需要 1–40 字的可见内容。' + WRITE_HELP);
      if (args.note !== undefined && typeof args.note !== 'string') return fail('备注需要是文字。');
      const source = args.source;
      if (source !== undefined && source !== 'agreement' && source !== 'self') return fail('用户约定用 agreement，自订安排用 self。');
      const origin = source === 'agreement' || source === 'self' ? { source: source as ScheduleSource } : {};
      const maxNote = action === 'add_routine' ? 120 : 200;
      const note = typeof args.note === 'string' ? args.note.trim() : '';
      if (!fitsUserText(note, maxNote)) return fail(`备注需要完整文字，最多 ${maxNote} 个 UTF-16 码元。`);
      const ids = new Set([...sched.events, ...sched.routines].map((x) => x.id));
      if (action === 'add_routine') {
        const m = typeof args.when === 'string' && /^([0-6](?:,[0-6]){0,6})(?: (\d{2}:\d{2}))?$/.exec(args.when.trim());
        if (!m || (m[2] && !isTime(m[2]))) return fail('每周请给星期数字 0–6（0 周日），英文逗号分隔，可加当地时间，如 1,3,5 19:00。');
        const weekdays = m[1]!.split(',').map(Number).sort();
        if (new Set(weekdays).size !== weekdays.length) return fail('同一星期几只填一次。');
        const prev = routineConflict(sched, what, weekdays);
        if (prev) return fail(`已有同名且星期重叠的周模板 ${routineStamp(prev)}，请在面板核对。`);
        if (sched.routines.length >= SCHEDULE_MAX_ROUTINES) return fail(`周模板已满（含停用共 ${SCHEDULE_MAX_ROUTINES} 条），请先清理。`);
        const time = m[2];
        const r: ScheduleRoutine = {
          id: newId('r', ids), title: what, category: 'custom', weekdays, enabled: true,
          slot: !time ? 'any' : time < '12:00' ? 'morning' : time < '18:00' ? 'afternoon' : 'evening',
          autoSuspendWhenAwayOrSick: true, createdBy: 'pet', ...origin,
          ...(time ? { remindTime: time } : {}), ...(note ? { note } : {}),
        };
        sched.routines.push(r);
        return { ok: true, text: `已写入 Life 日程与规划·每周常态模板。${routineStamp(r)} ${r.title}·${scheduleSource(r)}。` };
      }
      const when = parseWhen(args.when);
      if (!when) return fail('日期 when 请用当地 YYYY-MM-DD 或 YYYY-MM-DD HH:mm。');
      const conflict = eventConflict(sched, what, when.dateKey);
      if (conflict) return fail(conflict);
      if (sched.events.length >= SCHEDULE_MAX_EVENTS) return fail(FULL_CALENDAR);
      const item: ScheduleEvent = {
        id: newId('e', ids), ...when, kind: 'task', title: what, ...(note ? { note } : {}),
        doneAtMs: null, createdBy: 'pet', ...origin,
      };
      sched.events.push(item);
      return { ok: true, text: `已写入 Life 日程与规划·待办。${eventStamp(item)} ${what}·${scheduleSource(item)}。` };
    }
    case 'postpone': {
      const cur = findEvent(args.id);
      if (!cur) return fail(args.id === undefined ? '顺延需要这条日程的编号。' : '找不到这条日程。');
      let dateKey: string;
      if (args.when === undefined || args.when === null || args.when === '') {
        dateKey = shiftDateKey(cur.dateKey, 1);
      } else {
        const when = parseWhen(args.when);
        if (!when || when.remindTime) return fail('顺延的日期需要是 YYYY-MM-DD。');
        dateKey = when.dateKey;
      }
      if (!isDateKey(dateKey)) return fail('顺延日期超出有效范围。');
      const conflict = eventConflict(sched, cur.title, dateKey, cur.id);
      if (conflict) return fail(conflict);
      cur.postponedFromDateKey = cur.dateKey;
      cur.dateKey = dateKey;
      cur.doneAtMs = null;
      return { ok: true, text: `已顺延到 ${eventStamp(cur)} ${cur.title}。` };
    }
    case 'done': {
      const cur = findEvent(args.id);
      if (cur) {
        if (cur.doneAtMs != null) return fail('这条日程已经完成了。');
        cur.doneAtMs = now.getTime();
        return { ok: true, text: `已标完成。${eventStamp(cur)} ${cur.title}。` };
      }
      if (args.id === undefined) return fail('标完成需要这条日程的编号。');
      const r = typeof args.id === 'string' ? sched.routines.find((x) => x.id === args.id) : undefined;
      if (!r) return fail('找不到这条日程。');
      if (r.category !== 'custom') {
        return fail(`「${r.title}」属于${CATEGORY_LABEL[r.category]}日常，得真正做完对应的事才会自动打勾，不能手动标完成。`);
      }
      const day = scheduleDay(state, ctx.clock ?? now, ctx.journey, ctx);
      const todayRoutine = day.routines.find((x) => x.id === r.id);
      if (!todayRoutine) return fail(`「${r.title}」今天没有排班，不用勾选。`);
      if (todayRoutine.status === 'done') return fail('这条日常今天已经勾过了。');
      if (todayRoutine.status === 'suspended') {
        return fail(`「${r.title}」今天已暂挂（${todayRoutine.suspendLabel}），不用硬完成。`);
      }
      const checks = sched.dailyChecks[day.dateKey] ?? (sched.dailyChecks[day.dateKey] = []);
      if (!checks.includes(r.id)) checks.push(r.id);
      return { ok: true, text: `已勾选 ${day.dateKey} ${routineStamp(r)} ${r.title}。` };
    }
    case 'drop': {
      const cur = findEvent(args.id);
      if (!cur) return fail(args.id === undefined ? '删除需要这条日程的编号。' : '找不到这条日程。');
      sched.events = sched.events.filter((e) => e !== cur);
      return { ok: true, text: `已删除 ${eventStamp(cur)} ${cur.title}。` };
    }
    default:
      return fail('可用 list / add_event / add_routine / postpone / done / drop。' + WRITE_HELP);
  }
}

function scheduleWeek(state: LifeState, today: string, journey?: ScheduleJourney | null): string[] {
  const sched = state.schedule ?? emptySchedule();
  const last = shiftDateKey(today, 7);
  /* 出游匹配只认当天（与面板日历同口径）：今天在途/停留不替未来几天的出游日程销账。 */
  return sched.events
    .filter((e) => e.kind !== 'day_override' && e.dateKey >= today && e.dateKey <= last && e.doneAtMs == null && !(e.dateKey === today && isTravelEventMatched(e, journey)))
    .sort(compareScheduled)
    .map((e) => `${eventStamp(e)} ${e.title}·${scheduleSource(e)}`);
}
