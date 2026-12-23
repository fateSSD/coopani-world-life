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
}

export interface ScheduleState {
  routines: ScheduleRoutine[];
  events: ScheduleEvent[];
  /** 自有资金出游门槛（元，0=不限制）。只有用户经面板能改，鱼无权改。 */
  minOwnCashForTravel: number;
  /** 自定义类日常的人工打勾：dateKey → routineId。 */
  dailyChecks: Record<string, string[]>;
  /** 已提醒过的键（近 200 条），幂等防重。 */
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

/**
 * 把给定瞬时精确换算到给定时区的 `YYYY-MM-DD`。没有有效时区（或时区名非法）才退回机器本地钟。
 */
export function dateKeyForInstantInZone(instant: Date, timezone?: string | null): string {
  const tz = typeof timezone === 'string' ? timezone.trim() : '';
  if (!tz) return machineDay(instant);
  const ms = instant.getTime();
  if (!Number.isFinite(ms)) return machineDay(instant);
  let fmt = zoneFormatters.get(tz);
  if (!fmt) {
    try {
      fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    } catch {
      return machineDay(instant);
    }
    zoneFormatters.set(tz, fmt);
  }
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
const clip = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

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
      if (s.routines.length >= SCHEDULE_MAX_ROUTINES) break;
      if (!v || typeof v !== 'object') continue;
      const r = v as Record<string, unknown>;
      const title = clip(r.title, 40);
      const id = clip(r.id, 64);
      const weekdays = Array.isArray(r.weekdays) ? [...new Set(r.weekdays.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort() : [];
      if (!ID_RE.test(id) || !title || !weekdays.length) continue;
      if (!CATEGORIES.includes(r.category as CompletedCategory) && r.category !== 'custom') continue;
      s.routines.push({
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
        createdBy: e.createdBy === 'pet' ? 'pet' : 'user',
      };
      out.push(item);
    }
    s.events = out.slice(-SCHEDULE_MAX_EVENTS);
  }
  const min = Number(o.minOwnCashForTravel);
  s.minOwnCashForTravel = Number.isFinite(min) && min > 0 ? Math.round(min * 100) / 100 : 0;
  if (o.dailyChecks && typeof o.dailyChecks === 'object' && !Array.isArray(o.dailyChecks)) {
    for (const [k, list] of Object.entries(o.dailyChecks as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))) {
      if (!isDateKey(k) || !Array.isArray(list)) continue;
      s.dailyChecks[k] = [...new Set(list.map((x) => clip(x, 64)).filter((x) => ID_RE.test(x)))].slice(0, 60);
    }
  }
  if (Array.isArray(o.remindedKeys)) s.remindedKeys = [...new Set(o.remindedKeys.map((x) => clip(x, 160)).filter(Boolean))].slice(-SCHEDULE_MAX_REMINDED);
  if (isDateKey(o.reviewedDay)) s.reviewedDay = o.reviewedDay;
  return s;
}

/** normalize 用的整入口：过期已结事件按「今天」裁，其余照校验。 */
export function normalizeScheduleFor(raw: unknown, now: Date, timezone?: string | null): ScheduleState {
  const s = normalizeSchedule(raw);
  const today = dateKeyForInstantInZone(now, timezone);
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

export function scheduleDay(state: LifeState, now: Date, journey: ScheduleJourney | null | undefined, guard: SuspensionInput): ScheduleDay {
  const zone = resolveZone(state, journey);
  const parts = zonedParts(now, zone);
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
          id: r.id, title: r.title, categoryLabel: CATEGORY_LABEL[r.category], slotLabel: SLOT_LABEL[r.slot],
          weekdays: [...r.weekdays], remindTime: r.remindTime ?? null, note: r.note ?? null,
          status: suspendLabel ? 'suspended' : routineDone(state, r, parts.dateKey) ? 'done' : 'pending',
          suspendLabel,
        };
      }),
    events: sched.events
      .filter((e) => e.kind !== 'day_override' && e.dateKey === parts.dateKey)
      .map((e) => ({ ...e, kindLabel: EVENT_KIND_LABEL[e.kind], done: e.doneAtMs != null || isTravelEventMatched(e, journey) })),
  };
}

/* ------------------------------------------------------------------ */
/* 提醒 / 晨间摘要 / 睡前复盘                                          */
/* ------------------------------------------------------------------ */

function remember(state: LifeState, key: string): boolean {
  const sched = state.schedule!;
  if (sched.remindedKeys.includes(key)) return false;
  sched.remindedKeys.push(key);
  sched.remindedKeys = sched.remindedKeys.slice(-SCHEDULE_MAX_REMINDED);
  return true;
}

/**
 * 到点提醒：带 `remindTime` 且未完成/未暂挂的项推一句。返回要推的句子；已提醒过的不再返回。
 */
export function dueScheduleReminders(state: LifeState, day: ScheduleDay, journey?: ScheduleJourney | null): string[] {
  const out: string[] = [];
  for (const r of day.routines) {
    if (!r.remindTime || r.status !== 'pending' || day.hhmm < r.remindTime) continue;
    if (remember(state, `r:${r.id}:${day.dateKey}`)) {
      const isCustom = state.schedule?.routines.find((x) => x.id === r.id)?.category === 'custom';
      if (isCustom) {
        out.push(`【日程提醒 ${r.remindTime}】到点啦：「${r.title}」（${r.slotLabel !== '随时' ? `${r.slotLabel}·` : ''}自定义日常，编号 ${r.id}）。这是为你设好的到点提醒，现在方便的话就先回应或动手安排（要写今天具体安排可用 life_intent(topic="schedule", action="add_event")，做完可用 action="done"、id="${r.id}" 勾掉；说话时不要念工具名和编号）。`);
      } else {
        out.push(`【日程提醒 ${r.remindTime}】到点啦：「${r.title}」（${r.categoryLabel}${r.slotLabel !== '随时' ? `·${r.slotLabel}` : ''}）。这是为你设好的到点提醒，现在方便的话可以去办或跟对方提一声（做完后会自动打勾，未完成也没有惩罚）。`);
      }
    }
  }
  for (const e of day.events) {
    if (!e.remindTime || e.done || isTravelEventMatched(e, journey) || day.hhmm < e.remindTime) continue;
    if (remember(state, `e:${e.id}:${day.dateKey}`)) {
      out.push(`【日程提醒 ${e.remindTime}】到点啦：「${e.title}」（${e.kindLabel}，编号 ${e.id}）。这是设好的到点日程提醒，现在方便的话可以按安排去做或跟对方提一声（办完可用 life_intent(topic="schedule", action="done", id="${e.id}") 标完成，来不及也能用 action="postpone" 顺延；说话时不要念工具名和编号）。`);
    }
  }
  return out;
}

export function scheduleMorningSummary(day: ScheduleDay): string {
  const open = day.routines.filter((r) => r.status !== 'done');
  const done = day.routines.filter((r) => r.status === 'done').length;
  const parts: string[] = [];
  if (day.override) parts.push(`今天是${day.override.label}`);
  if (done) parts.push(`日常已完成 ${done} 项`);
  for (const r of open) parts.push(r.status === 'suspended' ? `${r.title}（${r.suspendLabel}）` : `${r.title}${r.remindTime ? ` ${r.remindTime}` : ''}`);
  for (const e of day.events.filter((x) => !x.done)) parts.push(`${e.kindLabel}：${e.title}${e.cityName ? `·去${e.cityName}` : ''}${e.remindTime ? ` ${e.remindTime}` : ''}`);
  return parts.length ? `今日日程：${parts.join('；')}` : '今日日程：没有排安排，轻松过一天。';
}

/** 睡前复盘：未完成项零惩罚，只汇报；返回待顺延的日常 id。 */
export function scheduleReview(day: ScheduleDay, awake: boolean, journey?: ScheduleJourney | null): { due: boolean; pending: string[]; lines: string[] } {
  if (!awake || day.hhmm < '21:00') return { due: false, pending: [], lines: [] };
  const open = day.routines.filter((r) => r.status === 'pending').map((r) => r.title);
  const ev = day.events.filter((e) => !e.done && !isTravelEventMatched(e, journey)).map((e) => e.title);
  return {
    due: true,
    pending: [...open, ...ev].map((t) => t),
    lines: [
      open.length || ev.length
        ? `今天的复盘：${[...open, ...ev].join('、')}没做完——没关系，不扣任何东西，好好睡一觉，要不要顺延到明天？`
        : '今天的复盘：安排都完成了（或已合理暂挂），今天过得不错，早点休息～',
    ],
  };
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
export function dueImportantDateReminders(state: LifeState, today: string, dates: ImportantDate[]): string[] {
  const out: string[] = [];
  const tomorrow = shiftDateKey(today, 1);
  for (const d of dates) {
    if (d.dateKey !== tomorrow) continue;
    if (remember(state, `d:${d.kind}:${d.title}:${d.dateKey}`)) out.push(`明天是「${d.title}」的日子，记得提前准备一下。`);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* life_intent 编辑语法                                                */
/* ------------------------------------------------------------------ */

export type ScheduleIntentInput = Record<string, unknown>;

export interface ScheduleIntentResult {
  ok: boolean;
  text: string;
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

/** `life_intent({ topic: 'schedule' })`：5 个动作，严格校验，缺必填/非法类型一律拒单零写入。 */
export function applyScheduleIntent(
  state: LifeState,
  args: ScheduleIntentInput,
  now: Date,
  ctx: { zone: string | undefined; away: boolean; sick: boolean; tired: boolean; journey?: ScheduleJourney | null },
): ScheduleIntentResult {
  const sched = state.schedule ?? (state.schedule = emptySchedule());
  const fail = (text: string): ScheduleIntentResult => ({ ok: false, text });
  if (args.minOwnCashForTravel !== undefined || args.travelGate !== undefined || args.minOwnCash !== undefined) {
    return fail('出游资金门槛只有主人能在面板里改，这条我不能替你改。');
  }
  const action = args.action === undefined && args.drop === true ? 'drop' : String(args.action ?? 'list');
  const findEvent = (id: unknown): ScheduleEvent | undefined => typeof id === 'string' ? sched.events.find((e) => e.kind !== 'day_override' && e.id === id) : undefined;
  const list = (): ScheduleIntentResult => {
    const journey = ctx.journey ?? null;
    const day = scheduleDay(state, now, journey, ctx);
    const week = scheduleWeek(state, now, ctx.zone, journey);
    const todayIds = day.events.filter((e) => !e.done).map((e) => `${e.title}（编号 ${e.id}）`).join('；');
    const todayCustomIds = day.routines
      .filter((r) => r.status === 'pending' && sched.routines.some((x) => x.id === r.id && x.category === 'custom'))
      .map((r) => `${r.title}（自定义日常，编号 ${r.id}）`)
      .join('；');
    return {
      ok: true,
      text: `${scheduleMorningSummary(day)}\n未来 7 天：${week.join('；') || '暂无安排'}${todayIds ? `\n今日日程编号：${todayIds}` : ''}${todayCustomIds ? `\n今日可勾自定义日常：${todayCustomIds}` : ''}`,
    };
  };
  switch (action) {
    case 'list': {
      // 只读摘要含当前门槛
      const txt = list().text + `\n当前自有资金出游门槛：${sched.minOwnCashForTravel > 0 ? `${sched.minOwnCashForTravel} 元` : '不限制'}。`;
      return { ok: true, text: txt };
    }
    case 'add_event': {
      const what = typeof args.what === 'string' ? args.what.replace(/\s+/g, ' ').trim() : '';
      const when = parseWhen(args.when);
      if (!what || what.length > 40) return fail('新增日程需要「事项」（40 字以内）与合法的「日期」（YYYY-MM-DD 或 YYYY-MM-DD HH:mm）。');
      if (!when) return fail('新增日程需要合法的日期：YYYY-MM-DD 或 YYYY-MM-DD HH:mm。');
      if (args.note !== undefined && typeof args.note !== 'string') return fail('备注需要是文字。');
      if (sched.events.length >= SCHEDULE_MAX_EVENTS) return fail('日程已经排满了（上限 120 条）。');
      if (sched.events.some((e) => e.kind !== 'day_override' && e.dateKey === when.dateKey && e.title === what)) return fail('这一天已经有同名安排了。');
      const id = newId('e', new Set(sched.events.map((e) => e.id)));
      sched.events.push({
        id, dateKey: when.dateKey, kind: 'task', title: what,
        ...(when.remindTime ? { remindTime: when.remindTime } : {}),
        ...(typeof args.note === 'string' && args.note.trim() ? { note: args.note.trim().slice(0, 200) } : {}),
        doneAtMs: null, createdBy: 'pet',
      });
      return { ok: true, text: `记下了：${when.dateKey}${when.remindTime ? ` ${when.remindTime}` : ''} ${what}（编号 ${id}）。` };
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
      cur.postponedFromDateKey = cur.dateKey;
      cur.dateKey = dateKey;
      cur.doneAtMs = null;
      return { ok: true, text: `好的，把「${cur.title}」顺延到 ${dateKey}。` };
    }
    case 'done': {
      const cur = findEvent(args.id);
      if (cur) {
        if (cur.doneAtMs != null) return fail('这条日程已经完成了。');
        cur.doneAtMs = now.getTime();
        return { ok: true, text: `「${cur.title}」完成啦。` };
      }
      if (args.id === undefined) return fail('标完成需要这条日程的编号。');
      const r = typeof args.id === 'string' ? sched.routines.find((x) => x.id === args.id) : undefined;
      if (!r) return fail('找不到这条日程。');
      if (r.category !== 'custom') {
        return fail(`「${r.title}」属于${CATEGORY_LABEL[r.category]}日常，得真正做完对应的事才会自动打勾，不能手动标完成。`);
      }
      const day = scheduleDay(state, now, ctx.journey ?? null, ctx);
      const todayRoutine = day.routines.find((x) => x.id === r.id);
      if (!todayRoutine) return fail(`「${r.title}」今天没有排班，不用勾选。`);
      if (todayRoutine.status === 'done') return fail('这条日常今天已经勾过了。');
      if (todayRoutine.status === 'suspended') {
        return fail(`「${r.title}」今天已暂挂（${todayRoutine.suspendLabel}），不用硬完成。`);
      }
      const checks = sched.dailyChecks[day.dateKey] ?? (sched.dailyChecks[day.dateKey] = []);
      if (!checks.includes(r.id)) checks.push(r.id);
      return { ok: true, text: `「${r.title}」已勾上完成啦。` };
    }
    case 'drop': {
      const cur = findEvent(args.id);
      if (!cur) return fail(args.id === undefined ? '删除需要这条日程的编号。' : '找不到这条日程。');
      sched.events = sched.events.filter((e) => e !== cur);
      return { ok: true, text: `已删除「${cur.title}」。` };
    }
    default:
      return fail(`不认识的日程动作：${action}。可用：list / add_event / postpone / done / drop。`);
  }
}

function scheduleWeek(state: LifeState, now: Date, zone: string | undefined, journey?: ScheduleJourney | null): string[] {
  const sched = state.schedule ?? emptySchedule();
  const today = dateKeyForInstantInZone(now, zone);
  const last = shiftDateKey(today, 7);
  /* 出游匹配只认当天（与面板日历同口径）：今天在途/停留不替未来几天的出游日程销账。 */
  return sched.events
    .filter((e) => e.kind !== 'day_override' && e.dateKey >= today && e.dateKey <= last && e.doneAtMs == null && !(e.dateKey === today && isTravelEventMatched(e, journey)))
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
    .map((e) => `${e.dateKey}${e.remindTime ? ` ${e.remindTime}` : ''} ${e.title}（编号 ${e.id}）`);
}
