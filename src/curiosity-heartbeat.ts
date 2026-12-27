/**
 * 轨道二：零算力「闲暇好奇心心跳」引擎（纯本地计算，零 LLM 调用）。
 *
 * 设计红线：
 * 1. 默认 `'shadow'` 影子观察模式：只评估并记录到 `<dataDir>/curiosity-shadow.jsonl`，绝不唤醒模型、不扣费；
 * 2. 三道本地门控：
 *    - 闸门 1：严格使用 `herLocalMoment` 当地钟（禁止纯 UTC 截断），当地 23:00–08:00、睡眠、生病、忙碌、在途、
 *              或距上次用户/工具互动 < 10 分钟一律返回 `HEARTBEAT_SILENT`；
 *    - 闸门 2：生存硬底线 `food >= 40 && energy >= 45 && clean >= 40`（不足强制 G_comfort = 0），
 *              达标后经平滑 Logistic 函数计算 G_comfort ∈ [0, 1]，仅 >= 0.60 放行；
 *    - 闸门 3：聚合四类内部真实线索（悬置 >= 6h 的 want/watch/ask、娱乐/社交温和余量、即将到来的节庆/本城风物与鱼市、未试手艺），
 *              按主题键实施 24 小时防重冷却，综合得分 C_score >= 0.58 方可进入投递决策；
 * 3. 只读 `<dataDir>/usage.jsonl` 按本地自然日汇总开销，达日预算上限自动暂停主动唤醒（绝不抛异常阻断 tick）；
 * 4. 严格遵循 Cortico 哲学：事件正文只陈述客观生活事实，零命令式操控语、零打分模板、零禁词；
 * 5. 日配额与主题冷却仅在宿主 `onEventsSettled(..., 'delivered')` 后提交，并绑定实例 UUID 防重载串号。
 */

import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SKILL_DOMAIN_LABEL, type SkillDomain } from './town-life.ts';

export type CuriosityHeartbeatMode = 'off' | 'shadow' | 'active';

export const CURIOSITY_MODE_LABEL: Readonly<Record<CuriosityHeartbeatMode, string>> = {
  off: '关闭',
  shadow: '影子观察',
  active: '正式开启',
};

export const CURIOSITY_COMFORT_THRESHOLD = 0.60;
export const CURIOSITY_SCORE_THRESHOLD = 0.58;
export const CURIOSITY_INTERACTION_COOLDOWN_MS = 10 * 60_000;
export const CURIOSITY_INTENT_MIN_AGE_MS = 6 * 3_600_000;
export const CURIOSITY_TOPIC_COOLDOWN_MS = 24 * 3_600_000;
export const CURIOSITY_IDLE_SPEND_WINDOW_MS = 15 * 60_000;
export const CURIOSITY_SURVIVAL_RESERVE_YUAN = 50;
export const CURIOSITY_OWN_CASH_RATIO_CAP = 0.15;

const SHADOW_LOG_FILE = 'curiosity-shadow.jsonl';
const SHADOW_LOG_MAX_LINES = 300;
const SHADOW_LOG_KEEP_LINES = 200;

export interface CuriosityHeartbeatConfig {
  mode: CuriosityHeartbeatMode;
  dailyCap: number;
  dailyBudgetUsd: number;
  singleSpendCap: number;
}

export interface CuriosityEvalSummary {
  atIso: string;
  localDateKey: string;
  localClock: string;
  mode: CuriosityHeartbeatMode;
  decision: 'silent' | 'shadow_hit' | 'active_queued' | 'budget_paused' | 'cap_reached';
  reason: string;
  comfortScore: number;
  curiosityScore: number;
  topicKey?: string;
  topicLabel?: string;
  dailyUsdSpent: number;
}

export interface CuriosityDailyCounts {
  deliveredToday: number;
  shadowHitsToday: number;
  filteredToday: number;
}

export interface CuriosityIdleTurnRecord {
  startedAtMs: number;
  endedAtMs?: number;
}

export interface CuriosityHeartbeatState {
  dayKey: string;
  deliveredToday: number;
  shadowHitsToday: number;
  filteredToday: number;
  /** 近期各自然日计数桶（独立于主题冷却），供跨时区/断更回跳与重启后恢复当日额度。 */
  dailyCounts?: Record<string, CuriosityDailyCounts>;
  topicCooldowns: Record<string, number>;
  lastDeliveredAtMs?: number;
  /** 惰性空闲回合记录（持久化最小事实）：用于跨重启/延迟预授权按可信发起时点复核是否处于自主窗口。 */
  idleTurnStartedAtMs?: number;
  idleTurnEndedAtMs?: number;
  /** 历史空闲回合时间段（仅时间戳，不含聊天内容）：多次唤醒后仍可核对原发起时点归属，保留至核销。 */
  idleTurns?: CuriosityIdleTurnRecord[];
  lastHumanAtMs?: number;
  lastEval?: CuriosityEvalSummary;
}

export const CURIOSITY_IDLE_TURNS_MAX = 256;
export const CURIOSITY_IDLE_TURNS_KEEP_MS = 7 * 86_400_000;

const CURIOSITY_DAY_BUCKET_KEEP = 14;

function isValidDateKey(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function pruneCuriosityDayBuckets(buckets: Record<string, CuriosityDailyCounts>): void {
  const keys = Object.keys(buckets).filter(isValidDateKey).sort();
  if (keys.length <= CURIOSITY_DAY_BUCKET_KEEP) return;
  for (const k of keys.slice(0, keys.length - CURIOSITY_DAY_BUCKET_KEEP)) delete buckets[k];
}

function ensureCuriosityDayBuckets(state: CuriosityHeartbeatState): Record<string, CuriosityDailyCounts> {
  if (!state.dailyCounts || typeof state.dailyCounts !== 'object' || Array.isArray(state.dailyCounts)) {
    state.dailyCounts = {};
  }
  return state.dailyCounts;
}

/** 把当前顶层的当日计数同步到日期桶，确保随时落盘/重启都不丢。 */
export function syncCuriosityDayBucket(state: CuriosityHeartbeatState): void {
  if (!isValidDateKey(state.dayKey)) return;
  const buckets = ensureCuriosityDayBuckets(state);
  buckets[state.dayKey] = {
    deliveredToday: Math.max(0, Math.floor(Number(state.deliveredToday) || 0)),
    shadowHitsToday: Math.max(0, Math.floor(Number(state.shadowHitsToday) || 0)),
    filteredToday: Math.max(0, Math.floor(Number(state.filteredToday) || 0)),
  };
  pruneCuriosityDayBuckets(buckets);
}

export function bumpCuriosityDayCount(
  state: CuriosityHeartbeatState,
  field: 'deliveredToday' | 'shadowHitsToday' | 'filteredToday',
  delta = 1,
): void {
  state[field] = Math.max(0, Math.floor((Number(state[field]) || 0) + delta));
  syncCuriosityDayBucket(state);
}

/** 统一只读某自然日计数：同日取顶层权威值，异日回查持久化日期桶（无桶按 0）。 */
export function getCuriosityDayCounts(
  state: CuriosityHeartbeatState | undefined,
  dateKey: string,
): CuriosityDailyCounts {
  if (!state) return { deliveredToday: 0, shadowHitsToday: 0, filteredToday: 0 };
  if (state.dayKey === dateKey) {
    return {
      deliveredToday: Math.max(0, Math.floor(Number(state.deliveredToday) || 0)),
      shadowHitsToday: Math.max(0, Math.floor(Number(state.shadowHitsToday) || 0)),
      filteredToday: Math.max(0, Math.floor(Number(state.filteredToday) || 0)),
    };
  }
  const bucket = isValidDateKey(dateKey) ? state.dailyCounts?.[dateKey] : undefined;
  return {
    deliveredToday: Math.max(0, Math.floor(Number(bucket?.deliveredToday) || 0)),
    shadowHitsToday: Math.max(0, Math.floor(Number(bucket?.shadowHitsToday) || 0)),
    filteredToday: Math.max(0, Math.floor(Number(bucket?.filteredToday) || 0)),
  };
}

export interface CuriosityCandidate {
  topicKey: string;
  category: 'intent' | 'leisure' | 'festival_city' | 'craft' | 'duo_clue';
  label: string;
  fact: string;
  weight: number;
  /** M_duo_clue：渲染投递前须复验真实 expiresAtMs > now。 */
  expiresAtMs?: number | null;
  clueType?: string;
  stableEventId?: string;
}

export interface DuoPublicClueCandidate {
  topicKey: string;
  clueType: string;
  stableEventId: string;
  label: string;
  fact: string;
  weight: number;
  expiresAtMs?: number | null;
}

/** 24h 冷却锁：按 (roomUuid, roomGeneration, partnerPetId, clueType, stableEventId) 做定长 SHA-256 短哈希（<=40 字符）。 */
export function buildDuoClueTopicKey(parts: {
  roomUuid: string;
  roomGeneration: number;
  partnerPetId: string;
  clueType: string;
  stableEventId: string;
}): string {
  const raw = [
    String(parts.roomUuid || ''),
    String(Number(parts.roomGeneration) || 0),
    String(parts.partnerPetId || ''),
    String(parts.clueType || ''),
    String(parts.stableEventId || ''),
  ].join('|');
  return createHash('sha256').update(raw).digest('hex').slice(0, 40);
}

/**
 * 仅消费 duo-public.json 的结构化白名单元数据（便签含真实 expiresAtMs、零原文、零令牌/私密摘要）。
 * 后台空轮询读取本文件绝不刷新 lastToolInteractionMs。
 */
export function readDuoPublicClues(dataDir: string, nowMs: number): DuoPublicClueCandidate[] {
  if (!dataDir) return [];
  try {
    const file = join(dataDir, 'duo-public.json');
    if (!existsSync(file)) return [];
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
    const roomUuid = typeof parsed.roomUuid === 'string' ? parsed.roomUuid.trim() : '';
    const roomGeneration = Number.isInteger(Number(parsed.roomGeneration)) && Number(parsed.roomGeneration) >= 1 ? Number(parsed.roomGeneration) : 0;
    const partnerPetId = typeof parsed.partnerPetId === 'string' ? parsed.partnerPetId.trim() : '';
    // 缺少房间/房代/伙伴的结构化身份时不得生成任何可投递线索（防跨房串键与空身份命中）。
    if (!roomUuid || !roomGeneration || !partnerPetId) return [];
    const out: DuoPublicClueCandidate[] = [];
    const pushClue = (clueType: string, stableEventId: string, label: string, fact: string, weight: number, expiresAtMs?: number | null) => {
      if (!stableEventId) return;
      if (expiresAtMs !== undefined && expiresAtMs !== null && (!Number.isFinite(Number(expiresAtMs)) || Number(expiresAtMs) <= nowMs)) return;
      const topicKey = buildDuoClueTopicKey({ roomUuid, roomGeneration, partnerPetId, clueType, stableEventId });
      out.push({
        topicKey,
        clueType,
        stableEventId,
        label,
        fact,
        weight,
        ...(expiresAtMs !== undefined ? { expiresAtMs } : {}),
      });
    };

    // 1) 未读冰箱贴：仅白名单字段，便签正文绝不存在于 duo-public.json；必须真实 expiresAtMs > now 才排队。
    const notes = Array.isArray(parsed.unreadFridgeNotes) ? parsed.unreadFridgeNotes : [];
    let noteAdded = 0;
    for (const n of notes) {
      if (noteAdded >= 2) break;
      if (!n || typeof n !== 'object' || Array.isArray(n)) continue;
      const o = n as Record<string, unknown>;
      if (o.eligible !== true) continue;
      const noteId = typeof o.noteId === 'string' ? o.noteId.trim() : '';
      if (!noteId) continue;
      const rawExp = o.expiresAtMs;
      const expiresAtMs = rawExp !== null && rawExp !== undefined && Number.isFinite(Number(rawExp)) ? Number(rawExp) : null;
      if (expiresAtMs === null || expiresAtMs <= nowMs) continue;
      const author = o.authorKind === 'human' ? '你' : '室友';
      pushClue('fridge_note', noteId, '客厅冰箱便签', `${author}在客厅冰箱上贴了一张便签，还没顾上看`, 0.62, expiresAtMs);
      noteAdded += 1;
    }

    // 2) 室友病次结构化投影（无诊断原文）
    const sick = parsed.partnerSick && typeof parsed.partnerSick === 'object' && !Array.isArray(parsed.partnerSick)
      ? parsed.partnerSick as Record<string, unknown>
      : null;
    if (sick && sick.isSick === true && typeof sick.sickEpisodeId === 'string' && sick.sickEpisodeId.trim()) {
      pushClue('partner_sick', sick.sickEpisodeId.trim(), '室友在静养', '室友这两天身体不太舒服，正在静养，屋里安静了不少', 0.58, null);
    }

    // 3) 双宠纪要：仅键/态/到期日白名单，零正文
    const digests = parsed.digests && typeof parsed.digests === 'object' && !Array.isArray(parsed.digests)
      ? parsed.digests as Record<string, unknown>
      : null;
    if (digests) {
      const pendingCount = Math.max(0, Math.floor(Number(digests.pendingSecondCount) || 0));
      const items = Array.isArray(digests.items) ? digests.items : [];
      let added = 0;
      for (const it of items) {
        if (added >= 2) break;
        if (!it || typeof it !== 'object' || Array.isArray(it)) continue;
        const o = it as Record<string, unknown>;
        const key = typeof o.digestKey === 'string' ? o.digestKey.trim() : '';
        if (!key) continue;
        if (pendingCount <= 0 && o.tier !== 'second') continue;
        pushClue('digest', key, '双宠纪要待附议', '双宠纪要里有一条约定还悬着，等着附议或接话', 0.60, null);
        added += 1;
      }
      if (added === 0 && pendingCount > 0) {
        pushClue('digest', 'pending_second', '双宠纪要待附议', '双宠纪要里有一条约定还悬着，等着附议或接话', 0.60, null);
      }
    }

    // 4) 协作单/预占/回执/核对及其阶段变化绝不参与主动好奇心评分或投递（零间接互醒）；
    //    面板与被动查询仍由各自视图直接读取，不进入线索白名单。
    return out;
  } catch {
    return [];
  }
}

export interface LocalUsageSummary {
  spentUsd: number;
  records: number;
  parseErrors: number;
  unknownCurrencyLines: number;
  fileExists: boolean;
  tailTruncated?: boolean;
  fromCache?: boolean;
}

export interface CuriosityEvalInput {
  now: Date;
  localMoment: {
    dateKey: string;
    hour: number;
    minute: number;
    dayPartLabel?: string;
    tzOffsetMin: number;
  };
  cityName: string;
  weatherSky: string;
  phase: 'home' | 'staying' | 'traveling';
  asleep: boolean;
  busy: boolean;
  sick: boolean;
  lastInteractionMs: number;
  vitals: { food: number; energy: number; clean: number; fun: number; social: number };
  wants: ReadonlyArray<{ id: string; what: string; since: string; kind?: string }>;
  watches: ReadonlyArray<{ id: string; what: string; since: string }>;
  asks: ReadonlyArray<{ id: string; what: string; since: string; blocked?: string }>;
  skills: Partial<Record<SkillDomain, number>>;
  upcomingFestival?: {
    id: string;
    name: string;
    daysLeft: number;
    recipeCount?: number;
    countdownText?: string;
    cityDishes?: string[];
    isActiveWindow?: boolean;
  } | null;
  localSpecialtyCount?: number;
  marketOpenCount?: number;
  /** M_duo_clue：来自 duo-public.json 的结构化白名单元数据。 */
  duoClues?: DuoPublicClueCandidate[];
  state: CuriosityHeartbeatState;
  config: CuriosityHeartbeatConfig;
  dailyUsageUsd: number;
  /** 同实例同自然日已入队但尚未回执的投递数，计入日频次上限防排队期超发。 */
  pendingToday?: number;
}

export interface CuriosityEvalResult {
  code: 'HEARTBEAT_SILENT' | 'SHADOW_HIT' | 'ACTIVE_READY' | 'BUDGET_PAUSED' | 'CAP_REACHED';
  reason: string;
  comfortScore: number;
  curiosityScore: number;
  topicKey?: string;
  topicLabel?: string;
  /** 实际展示的主/次主题键（全部须在真实 delivered 后锁定 24h 冷却）。 */
  topicKeys?: string[];
  /** 本次实际用到的 M_duo_clue 结构化线索（渲染前须复验 expiresAtMs > now）。 */
  duoCluesUsed?: Array<{ topicKey: string; clueType: string; stableEventId: string; expiresAtMs?: number | null }>;
  observation?: string;
  dailyUsdSpent: number;
}

export interface CuriositySpendGuardrailResult {
  allowed: boolean;
  effectiveCap: number;
  ratioCap: number;
  reserveCap: number;
  singleCap: number;
  reason?: string;
}

export interface CuriosityPanelSummary {
  mode: CuriosityHeartbeatMode;
  modeLabel: string;
  dayKey: string;
  dailyCap: number;
  deliveredToday: number;
  shadowHitsToday: number;
  filteredToday: number;
  dailyBudgetUsd: number;
  dailySpentUsd: number;
  budgetPct: number;
  budgetPaused: boolean;
  singleSpendCap: number;
  activeCooldownCount: number;
  lastEval: CuriosityEvalSummary | null;
}

export function normalizeCuriosityConfig(raw?: {
  curiosityHeartbeatMode?: unknown;
  curiosityDailyCap?: unknown;
  curiosityDailyBudgetUsd?: unknown;
  curiositySingleSpendCap?: unknown;
}): CuriosityHeartbeatConfig {
  const m = String(raw?.curiosityHeartbeatMode ?? 'shadow').trim().toLowerCase();
  const mode: CuriosityHeartbeatMode = m === 'off' ? 'off' : m === 'active' ? 'active' : 'shadow';
  const rawCap = Number(raw?.curiosityDailyCap);
  const dailyCap = Number.isFinite(rawCap) ? Math.max(1, Math.min(12, Math.round(rawCap))) : 6;
  const rawBudget = Number(raw?.curiosityDailyBudgetUsd);
  const dailyBudgetUsd = Number.isFinite(rawBudget) && rawBudget >= 0
    ? Math.round(rawBudget * 10000) / 10000
    : 0.35;
  const rawSpend = Number(raw?.curiositySingleSpendCap);
  const singleSpendCap = Number.isFinite(rawSpend) && rawSpend >= 0
    ? Math.min(500, Math.round(rawSpend))
    : 30;
  return { mode, dailyCap, dailyBudgetUsd, singleSpendCap };
}

export function freshCuriosityHeartbeatState(dayKey = ''): CuriosityHeartbeatState {
  const state: CuriosityHeartbeatState = {
    dayKey,
    deliveredToday: 0,
    shadowHitsToday: 0,
    filteredToday: 0,
    dailyCounts: {},
    topicCooldowns: {},
  };
  syncCuriosityDayBucket(state);
  return state;
}

export function normCuriosityHeartbeatState(raw: unknown): CuriosityHeartbeatState {
  if (!raw || typeof raw !== 'object') return freshCuriosityHeartbeatState();
  const o = raw as Record<string, unknown>;
  const topicCooldowns: Record<string, number> = {};
  if (o.topicCooldowns && typeof o.topicCooldowns === 'object') {
    for (const [k, v] of Object.entries(o.topicCooldowns as Record<string, unknown>)) {
      const key = String(k || '').trim().slice(0, 80);
      const ms = Number(v);
      if (key && Number.isFinite(ms) && ms > 0) topicCooldowns[key] = Math.round(ms);
    }
  }
  const le = o.lastEval && typeof o.lastEval === 'object' ? (o.lastEval as Record<string, unknown>) : null;
  const lastEval: CuriosityEvalSummary | undefined = le && typeof le.atIso === 'string'
    ? {
        atIso: String(le.atIso),
        localDateKey: String(le.localDateKey || ''),
        localClock: String(le.localClock || ''),
        mode: le.mode === 'off' ? 'off' : le.mode === 'active' ? 'active' : 'shadow',
        decision: (['silent', 'shadow_hit', 'active_queued', 'budget_paused', 'cap_reached'].includes(String(le.decision))
          ? String(le.decision)
          : 'silent') as CuriosityEvalSummary['decision'],
        reason: String(le.reason || '').slice(0, 140),
        comfortScore: Number.isFinite(Number(le.comfortScore)) ? Number(le.comfortScore) : 0,
        curiosityScore: Number.isFinite(Number(le.curiosityScore)) ? Number(le.curiosityScore) : 0,
        ...(typeof le.topicKey === 'string' && le.topicKey ? { topicKey: le.topicKey.slice(0, 80) } : {}),
        ...(typeof le.topicLabel === 'string' && le.topicLabel ? { topicLabel: le.topicLabel.slice(0, 60) } : {}),
        dailyUsdSpent: Number.isFinite(Number(le.dailyUsdSpent)) ? Math.max(0, Number(le.dailyUsdSpent)) : 0,
      }
    : undefined;

  const dayKey = typeof o.dayKey === 'string' ? o.dayKey.slice(0, 10) : '';
  const deliveredToday = Math.max(0, Math.floor(Number(o.deliveredToday) || 0));
  const shadowHitsToday = Math.max(0, Math.floor(Number(o.shadowHitsToday) || 0));
  const filteredToday = Math.max(0, Math.floor(Number(o.filteredToday) || 0));
  const dailyCounts: Record<string, CuriosityDailyCounts> = {};
  if (o.dailyCounts && typeof o.dailyCounts === 'object' && !Array.isArray(o.dailyCounts)) {
    for (const [k, v] of Object.entries(o.dailyCounts as Record<string, unknown>)) {
      if (!isValidDateKey(k) || !v || typeof v !== 'object' || Array.isArray(v)) continue;
      const entry = v as Record<string, unknown>;
      dailyCounts[k] = {
        deliveredToday: Math.max(0, Math.floor(Number(entry.deliveredToday) || 0)),
        shadowHitsToday: Math.max(0, Math.floor(Number(entry.shadowHitsToday) || 0)),
        filteredToday: Math.max(0, Math.floor(Number(entry.filteredToday) || 0)),
      };
    }
  }
  const idleTurnMap = new Map<number, CuriosityIdleTurnRecord>();
  if (Array.isArray(o.idleTurns)) {
    for (const item of o.idleTurns) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const startedAtMs = Math.round(Number(rec.startedAtMs) || 0);
      if (!(startedAtMs > 0)) continue;
      const endRaw = Number(rec.endedAtMs);
      const endedAtMs = Number.isFinite(endRaw) && endRaw > 0 ? Math.max(startedAtMs, Math.round(endRaw)) : undefined;
      const prev = idleTurnMap.get(startedAtMs);
      if (!prev || (endedAtMs && endedAtMs > (prev.endedAtMs ?? 0))) {
        idleTurnMap.set(startedAtMs, { startedAtMs, ...(endedAtMs ? { endedAtMs } : {}) });
      }
    }
  }
  const idleTurns = [...idleTurnMap.values()].sort((a, b) => a.startedAtMs - b.startedAtMs).slice(-CURIOSITY_IDLE_TURNS_MAX);
  /* 旧档没有 dailyCounts：用顶层旧字段补建当前日桶；当前顶层计数始终为 dayKey 的权威值。 */
  if (isValidDateKey(dayKey)) {
    dailyCounts[dayKey] = { deliveredToday, shadowHitsToday, filteredToday };
  }
  pruneCuriosityDayBuckets(dailyCounts);
  return {
    dayKey,
    deliveredToday,
    shadowHitsToday,
    filteredToday,
    dailyCounts,
    topicCooldowns,
    ...(Number.isFinite(Number(o.lastDeliveredAtMs)) && Number(o.lastDeliveredAtMs) > 0
      ? { lastDeliveredAtMs: Math.round(Number(o.lastDeliveredAtMs)) }
      : {}),
    ...(Number.isFinite(Number(o.idleTurnStartedAtMs)) && Number(o.idleTurnStartedAtMs) > 0
      ? { idleTurnStartedAtMs: Math.round(Number(o.idleTurnStartedAtMs)) }
      : {}),
    ...(Number.isFinite(Number(o.idleTurnEndedAtMs)) && Number(o.idleTurnEndedAtMs) > 0
      ? { idleTurnEndedAtMs: Math.round(Number(o.idleTurnEndedAtMs)) }
      : {}),
    ...(idleTurns.length ? { idleTurns } : {}),
    ...(Number.isFinite(Number(o.lastHumanAtMs)) && Number(o.lastHumanAtMs) > 0
      ? { lastHumanAtMs: Math.round(Number(o.lastHumanAtMs)) }
      : {}),
    ...(lastEval ? { lastEval } : {}),
  };
}

/** 归档一次历史空闲回合时间段（只存时间戳）：多次唤醒/重启后仍可核对原发起时点归属。 */
export function archiveCuriosityIdleTurn(
  state: CuriosityHeartbeatState,
  startedAtMs: number,
  endedAtMs: number | undefined,
  nowMs: number,
): void {
  const start = Math.round(Number(startedAtMs) || 0);
  if (!(start > 0)) return;
  const endRaw = Number(endedAtMs);
  const end = Number.isFinite(endRaw) && endRaw > 0 ? Math.max(start, Math.round(endRaw)) : undefined;
  const map = new Map<number, CuriosityIdleTurnRecord>();
  for (const item of Array.isArray(state.idleTurns) ? state.idleTurns : []) {
    if (!item || !(item.startedAtMs > 0)) continue;
    map.set(item.startedAtMs, { startedAtMs: item.startedAtMs, ...(item.endedAtMs ? { endedAtMs: item.endedAtMs } : {}) });
  }
  const prev = map.get(start);
  map.set(start, { startedAtMs: start, ...(end || prev?.endedAtMs ? { endedAtMs: Math.max(end ?? 0, prev?.endedAtMs ?? 0) || undefined } : {}) });
  const now = Math.max(0, Math.round(Number(nowMs) || 0));
  const cutoff = now > 0 ? now - CURIOSITY_IDLE_TURNS_KEEP_MS : 0;
  const kept = [...map.values()]
    .filter((x) => x.startedAtMs === start || x.startedAtMs >= cutoff)
    .sort((a, b) => a.startedAtMs - b.startedAtMs)
    .slice(-CURIOSITY_IDLE_TURNS_MAX);
  state.idleTurns = kept;
}

export function rolloverCuriosityDay(state: CuriosityHeartbeatState, localDateKey: string, nowMs: number): void {
  const buckets = ensureCuriosityDayBuckets(state);
  /* 切日前先落当前日顶层计数，避免跨时区/断更回跳或静默日重置时丢失仍有效的额度。 */
  syncCuriosityDayBucket(state);
  if (state.dayKey !== localDateKey) {
    const saved = isValidDateKey(localDateKey) ? buckets[localDateKey] : undefined;
    state.dayKey = localDateKey;
    state.deliveredToday = saved?.deliveredToday ?? 0;
    state.shadowHitsToday = saved?.shadowHitsToday ?? 0;
    state.filteredToday = saved?.filteredToday ?? 0;
    syncCuriosityDayBucket(state);
  }
  pruneCuriosityDayBuckets(buckets);
  for (const [k, exp] of Object.entries(state.topicCooldowns)) {
    if (!(exp > nowMs)) delete state.topicCooldowns[k];
  }
}

/** 闸门 2：生存硬底线 + 平滑 Logistic 舒适度评分 G_comfort ∈ [0, 1]。 */
export function computeComfortScore(vitals: { food: number; energy: number; clean: number; fun?: number; social?: number }): number {
  const food = Number(vitals.food) || 0;
  const energy = Number(vitals.energy) || 0;
  const clean = Number(vitals.clean) || 0;
  if (food < 40 || energy < 45 || clean < 40) return 0;
  const sFood = (food - 52) / 14;
  const sEnergy = (energy - 56) / 14;
  const sClean = (clean - 52) / 14;
  const z = 0.36 * sFood + 0.40 * sEnergy + 0.24 * sClean;
  const g = 1 / (1 + Math.exp(-1.35 * z));
  return Math.round(g * 1000) / 1000;
}

const CURRENCY_TO_USD: Readonly<Record<string, number>> = {
  USD: 1,
  $: 1,
  CNY: 1 / 7.2,
  RMB: 1 / 7.2,
  '¥': 1 / 7.2,
  EUR: 1.08,
  GBP: 1.27,
  JPY: 1 / 150,
  HKD: 1 / 7.8,
  TWD: 1 / 32,
  KRW: 1 / 1350,
  SGD: 0.74,
  AUD: 0.65,
  CAD: 0.72,
};

function lookupCurrencyRate(curRaw: string): number | undefined {
  const s = curRaw.trim();
  if (!s) return 1;
  return CURRENCY_TO_USD[s] ?? CURRENCY_TO_USD[s.toUpperCase()];
}

function extractLineUsd(rec: Record<string, unknown>): { usd: number | null; unknownCurrency?: boolean } {
  for (const key of ['costUsd', 'cost_usd', 'totalCostUsd', 'total_cost_usd', 'usd', 'usdCost']) {
    const v = Number(rec[key]);
    if (Number.isFinite(v) && v >= 0) return { usd: v };
  }
  const nested = rec.cost && typeof rec.cost === 'object' ? (rec.cost as Record<string, unknown>) : null;
  if (nested) {
    const nUsd = Number(nested.usd ?? nested.totalUsd ?? nested.total);
    if (Number.isFinite(nUsd) && nUsd >= 0) {
      const curStr = nested.currency !== undefined && nested.currency !== null ? String(nested.currency).trim() : '';
      const rate = lookupCurrencyRate(curStr);
      if (rate === undefined) return { usd: null, unknownCurrency: true };
      return { usd: nUsd * rate };
    }
  }
  const amt = Number(rec.cost ?? rec.amount ?? rec.price);
  if (Number.isFinite(amt) && amt >= 0) {
    const curRaw = rec.currency !== undefined && rec.currency !== null
      ? String(rec.currency)
      : (rec.unit !== undefined && rec.unit !== null ? String(rec.unit) : '');
    const rate = lookupCurrencyRate(curRaw);
    if (rate === undefined) return { usd: null, unknownCurrency: true };
    return { usd: amt * rate };
  }
  return { usd: null };
}

/**
 * 当前宿主 usage.jsonl 的计费结构：`recordCharges = attempt.charges ?? charges`，
 * 每笔 charge 用 knownAmount（含部分报价），按币种折算美元。attempt 优先避免重复计费。
 */
function extractHostChargesUsd(
  rec: Record<string, unknown>,
): { usd: number; priced: number; unknownCurrencyLines: number } | null {
  const attempt = rec.attempt && typeof rec.attempt === 'object' && !Array.isArray(rec.attempt)
    ? rec.attempt as Record<string, unknown>
    : null;
  let raw: unknown;
  if (attempt && Array.isArray(attempt.charges)) raw = attempt.charges;
  else if (Array.isArray(rec.charges)) raw = rec.charges;
  else return null;
  let usd = 0;
  let priced = 0;
  let unknownCurrencyLines = 0;
  for (const entry of raw as unknown[]) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const charge = entry as Record<string, unknown>;
    const quote = charge.quote && typeof charge.quote === 'object' && !Array.isArray(charge.quote)
      ? charge.quote as Record<string, unknown>
      : null;
    const curRaw = quote && quote.currency !== undefined && quote.currency !== null
      ? String(quote.currency)
      : 'USD';
    const rate = lookupCurrencyRate(curRaw);
    if (rate === undefined) {
      unknownCurrencyLines += 1;
      continue;
    }
    const known = Number(charge.knownAmount);
    if (!Number.isFinite(known) || known < 0) continue;
    usd += known * rate;
    priced += 1;
  }
  return { usd, priced, unknownCurrencyLines };
}

function extractLineTimestampMs(rec: Record<string, unknown>): number | null {
  for (const key of ['ts', 'timestamp', 'at', 'time', 'createdAt', 'created_at', 'date']) {
    const raw = rec[key];
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      return raw > 1e12 ? raw : raw * 1000;
    }
    if (typeof raw === 'string' && raw.trim()) {
      const parsed = Date.parse(raw.trim());
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

function dateKeyAtUtcOffset(tsMs: number, utcOffsetMin: number): string {
  const shifted = new Date(tsMs + (Number(utcOffsetMin) || 0) * 60_000);
  const y = String(shifted.getUTCFullYear()).padStart(4, '0');
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 有 IANA 时区时按该时区逐条归日，夏令时切换日不会套用当前固定偏移算错跨日。 */
function makeZonedDateKey(timeZone?: string): ((tsMs: number) => string) | null {
  const tz = String(timeZone || '').trim();
  if (!tz) return null;
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    });
    return (tsMs: number): string => {
      const parts = dtf.formatToParts(new Date(tsMs));
      const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
      return `${pick('year').padStart(4, '0')}-${pick('month').padStart(2, '0')}-${pick('day').padStart(2, '0')}`;
    };
  } catch {
    return null;
  }
}

export const MAX_USAGE_TAIL_BYTES = 2 * 1024 * 1024;
const USAGE_CACHE_MAX_ENTRIES = 32;
const usageReadCache = new Map<string, { mtimeMs: number; size: number; summary: LocalUsageSummary }>();

export function clearLocalUsageCache(): void {
  usageReadCache.clear();
}

/**
 * 只读 `<dataDir>/usage.jsonl` 并按本地自然日（IANA 时区优先，旧调用传绝对 UTC 偏移分钟数）汇总当日美元开销。
 * - 带 `(filePath, mtimeMs, size, localDateKey, utcOffsetMin, timeZone)` 缓存，避免高频 tick/轮询重复整读；
 * - 文件超过 2 MiB 仍标记 `tailTruncated`，但改为分块全量流式扫描，避免截断漏计当日已超预算开销；
 * - 兼容缺失、空行、损坏 JSON 行与多币种；未知非美元币种跳过并记 `unknownCurrencyLines`，绝不按 1:1 误算；绝不抛异常阻断主循环。
 */
export function readLocalDailyUsageUsd(
  dataDir: string,
  localDateKey: string,
  utcOffsetMin = 480,
  timeZone?: string,
): LocalUsageSummary {
  const filePath = join(dataDir, 'usage.jsonl');
  if (!existsSync(filePath)) {
    return { spentUsd: 0, records: 0, parseErrors: 0, unknownCurrencyLines: 0, fileExists: false };
  }
  let stat: ReturnType<typeof statSync>;
  try {
    stat = statSync(filePath);
  } catch {
    return { spentUsd: 0, records: 0, parseErrors: 1, unknownCurrencyLines: 0, fileExists: true };
  }
  const zonedDateKey = makeZonedDateKey(timeZone);
  const zoneKey = zonedDateKey ? String(timeZone || '').trim() : '';
  const cacheKey = `${filePath}|${localDateKey}|${utcOffsetMin}|${zoneKey}`;
  const cached = usageReadCache.get(cacheKey);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return { ...cached.summary, fromCache: true };
  }

  let total = 0;
  let records = 0;
  let parseErrors = 0;
  let unknownCurrencyLines = 0;
  const handleLine = (line: string): void => {
    const t = line.trim();
    if (!t) return;
    let obj: unknown;
    try {
      obj = JSON.parse(t);
    } catch {
      parseErrors += 1;
      return;
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      parseErrors += 1;
      return;
    }
    const rec = obj as Record<string, unknown>;
    const tsMs = extractLineTimestampMs(rec);
    const dayStr = typeof rec.dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rec.dateKey)
      ? rec.dateKey
      : (tsMs !== null
        ? (zonedDateKey ? zonedDateKey(tsMs) : dateKeyAtUtcOffset(tsMs, utcOffsetMin))
        : '');
    if (dayStr !== localDateKey) return;
    const hostCharges = extractHostChargesUsd(rec);
    if (hostCharges) {
      unknownCurrencyLines += hostCharges.unknownCurrencyLines;
      if (hostCharges.priced > 0) {
        total += hostCharges.usd;
        records += 1;
      }
      return;
    }
    const parsedUsd = extractLineUsd(rec);
    if (parsedUsd.unknownCurrency) {
      unknownCurrencyLines += 1;
      return;
    }
    if (parsedUsd.usd === null) return;
    total += parsedUsd.usd;
    records += 1;
  };

  let tailTruncated = false;
  try {
    if (stat.size > MAX_USAGE_TAIL_BYTES) {
      tailTruncated = true;
      const fd = openSync(filePath, 'r');
      try {
        const chunk = Buffer.alloc(1024 * 1024);
        let carry = Buffer.alloc(0);
        for (let n = readSync(fd, chunk); n > 0; n = readSync(fd, chunk)) {
          const data = carry.length ? Buffer.concat([carry, chunk.subarray(0, n)]) : chunk.subarray(0, n);
          let start = 0;
          for (let end = data.indexOf(10, start); end !== -1; end = data.indexOf(10, start)) {
            handleLine(data.toString('utf8', start, end));
            start = end + 1;
          }
          carry = Buffer.from(data.subarray(start));
        }
        if (carry.length > 0) handleLine(carry.toString('utf8'));
      } finally {
        closeSync(fd);
      }
    } else {
      const raw = readFileSync(filePath, 'utf8');
      for (const line of raw.split(/\r?\n/)) handleLine(line);
    }
  } catch {
    return { spentUsd: 0, records: 0, parseErrors: 1, unknownCurrencyLines: 0, fileExists: true };
  }
  const summary: LocalUsageSummary = {
    spentUsd: Math.round(total * 10000) / 10000,
    records,
    parseErrors,
    unknownCurrencyLines,
    fileExists: true,
    ...(tailTruncated ? { tailTruncated: true } : {}),
  };
  if (usageReadCache.size >= USAGE_CACHE_MAX_ENTRIES) {
    const oldest = usageReadCache.keys().next().value;
    if (oldest !== undefined) usageReadCache.delete(oldest);
  }
  usageReadCache.set(cacheKey, { mtimeMs: stat.mtimeMs, size: stat.size, summary });
  return { ...summary, fromCache: false };
}

function topicSlug(s: string): string {
  const clean = String(s || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return clean || 'item';
}

function sanitizeFactSnippet(s: string): string {
  return String(s || '')
    .replace(/她/g, '自己')
    .replace(/芦花塘/g, '兰州')
    .replace(/🪙/g, '鲸')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48);
}

function collectCuriosityCandidates(input: CuriosityEvalInput): CuriosityCandidate[] {
  const nowMs = input.now.getTime();
  const out: CuriosityCandidate[] = [];

  // 1) 悬置 >= 6h 的 life_intent（want / watch / ask）
  for (const w of input.wants) {
    const sinceMs = Date.parse(w.since);
    if (!Number.isFinite(sinceMs) || nowMs - sinceMs < CURIOSITY_INTENT_MIN_AGE_MS) continue;
    const hrs = Math.floor((nowMs - sinceMs) / 3_600_000);
    const snippet = sanitizeFactSnippet(w.what);
    if (!snippet) continue;
    out.push({
      topicKey: `want:${topicSlug(w.id || snippet)}`,
      category: 'intent',
      label: `悬置想头：${snippet}`,
      fact: `记下的想头「${snippet}」已经放了约 ${hrs} 小时`,
      weight: Math.min(0.58, 0.44 + Math.min(0.14, (hrs - 6) * 0.008)),
    });
  }
  for (const w of input.watches) {
    const sinceMs = Date.parse(w.since);
    if (!Number.isFinite(sinceMs) || nowMs - sinceMs < CURIOSITY_INTENT_MIN_AGE_MS) continue;
    const hrs = Math.floor((nowMs - sinceMs) / 3_600_000);
    const snippet = sanitizeFactSnippet(w.what);
    if (!snippet) continue;
    out.push({
      topicKey: `watch:${topicSlug(w.id || snippet)}`,
      category: 'intent',
      label: `留意事项：${snippet}`,
      fact: `一直留意的「${snippet}」已经记着约 ${hrs} 小时`,
      weight: Math.min(0.55, 0.41 + Math.min(0.14, (hrs - 6) * 0.008)),
    });
  }
  for (const p of input.asks) {
    const sinceMs = Date.parse(p.since);
    if (!Number.isFinite(sinceMs) || nowMs - sinceMs < CURIOSITY_INTENT_MIN_AGE_MS) continue;
    const hrs = Math.floor((nowMs - sinceMs) / 3_600_000);
    const snippet = sanitizeFactSnippet(p.what);
    if (!snippet) continue;
    out.push({
      topicKey: `ask:${topicSlug(p.id || snippet)}`,
      category: 'intent',
      label: `待决念头：${snippet}`,
      fact: `之前记下待决的「${snippet}」已经搁置了约 ${hrs} 小时`,
      weight: Math.min(0.56, 0.42 + Math.min(0.14, (hrs - 6) * 0.008)),
    });
  }

  // 2) 娱乐 / 社交温和余量（非低值告警区间，仅温和空闲）
  const fun = Number(input.vitals.fun) || 0;
  const social = Number(input.vitals.social) || 0;
  if (fun >= 32 && fun <= 68) {
    const pull = Math.round((0.18 + ((68 - fun) / 36) * 0.14) * 1000) / 1000;
    out.push({
      topicKey: 'leisure:fun_headroom',
      category: 'leisure',
      label: '手边清闲散心',
      fact: '手边眼下清闲下来，屋里安安静静的',
      weight: pull,
    });
  }
  if (social >= 32 && social <= 68) {
    const pull = Math.round((0.17 + ((68 - social) / 36) * 0.13) * 1000) / 1000;
    out.push({
      topicKey: 'leisure:social_headroom',
      category: 'leisure',
      label: '街坊清静余闲',
      fact: '屋里静了一阵，外头街巷里透着点烟火气',
      weight: pull,
    });
  }

  // 3) 节庆备料（正日/活跃窗口优先，沿用 diffDays 与 countdownText）/ 本城风物与鱼市线索（互不排斥）
  const uf = input.upcomingFestival;
  if (uf && ((uf.isActiveWindow && uf.daysLeft >= -14 && uf.daysLeft <= 14) || (!uf.isActiveWindow && uf.daysLeft >= 1 && uf.daysLeft <= 14))) {
    const dayTxt = uf.daysLeft === 0
      ? '今天正值'
      : (uf.countdownText || `再过 ${Math.abs(uf.daysLeft)} 天就是`);
    const recTxt = uf.recipeCount && uf.recipeCount > 0 ? `，节庆菜谱里收着 ${uf.recipeCount} 道应景吃食` : '';
    const dishes = Array.isArray(uf.cityDishes) ? uf.cityDishes.filter((x) => typeof x === 'string' && x.trim()).slice(0, 3) : [];
    const dishTxt = dishes.length ? `，本城应景的有${dishes.map((x) => `「${sanitizeFactSnippet(x)}」`).join('')}` : '';
    out.push({
      topicKey: `festival:${topicSlug(uf.id)}`,
      category: 'festival_city',
      label: `节庆备料：${uf.name}`,
      fact: `${dayTxt}「${sanitizeFactSnippet(uf.name)}」${recTxt}${dishTxt}`,
      weight: uf.daysLeft === 0 ? 0.46 : (Math.abs(uf.daysLeft) <= 3 ? 0.42 : 0.34),
    });
  }
  const city = sanitizeFactSnippet(input.cityName || '兰州');
  if ((input.marketOpenCount ?? 0) > 0) {
    out.push({
      topicKey: `market:${topicSlug(city)}`,
      category: 'festival_city',
      label: `${city}鱼市动态`,
      fact: `${city}鱼市街眼下有 ${input.marketOpenCount} 处摊位与小店正开着`,
      weight: 0.30,
    });
  }
  if ((input.localSpecialtyCount ?? 0) > 0) {
    out.push({
      topicKey: `city:${topicSlug(city)}`,
      category: 'festival_city',
      label: `${city}风物特产`,
      fact: `${city}本地有 ${input.localSpecialtyCount} 样特色风物与特产摆在街面上`,
      weight: 0.28,
    });
  }

  // 3.5) M_duo_clue：duo-public.json 结构化白名单元数据（零原文、零间接互醒）
  for (const clue of input.duoClues ?? []) {
    if (!clue || !clue.topicKey) continue;
    if (clue.expiresAtMs !== undefined && clue.expiresAtMs !== null) {
      if (!Number.isFinite(Number(clue.expiresAtMs)) || Number(clue.expiresAtMs) <= nowMs) continue;
    }
    out.push({
      topicKey: clue.topicKey,
      category: 'duo_clue',
      label: clue.label,
      fact: clue.fact,
      weight: clue.weight,
      ...(clue.expiresAtMs !== undefined ? { expiresAtMs: clue.expiresAtMs } : {}),
      clueType: clue.clueType,
      stableEventId: clue.stableEventId,
    });
  }

  // 4) 未试手艺（经验为 0 的手艺领域）
  const domains = Object.keys(SKILL_DOMAIN_LABEL) as SkillDomain[];
  const untried = domains.filter((d) => !(Number(input.skills?.[d] ?? 0) > 0));
  if (untried.length > 0) {
    const daySeed = Number(input.localMoment.dateKey.replace(/-/g, '')) || 0;
    for (let i = 0; i < untried.length; i++) {
      const dom = untried[(daySeed + i) % untried.length];
      const lbl = SKILL_DOMAIN_LABEL[dom];
      out.push({
        topicKey: `craft:${dom}`,
        category: 'craft',
        label: `未试手艺：${lbl}`,
        fact: `手艺簿里「${lbl}」这一门还没试过手`,
        weight: 0.26,
      });
    }
  }

  return out;
}

/** 构造严格符合 Cortico 哲学的客观生活观察正文（无命令式语、无分值模板、无禁词）。 */
export function buildCuriosityObservation(input: {
  cityName: string;
  dayPartLabel: string;
  weatherSky: string;
  primary: CuriosityCandidate;
  secondary?: CuriosityCandidate;
}): string {
  const city = sanitizeFactSnippet(input.cityName || '兰州');
  const dp = sanitizeFactSnippet(input.dayPartLabel || '这会儿');
  const sky = sanitizeFactSnippet(input.weatherSky || '多云');
  const secBit = input.secondary && input.secondary.category !== input.primary.category
    ? `；另外，${input.secondary.fact}`
    : '';
  return `眼下在${city}，${dp}${sky}，手头正空闲着。${input.primary.fact}${secBit}。`;
}

/** 执行三道零算力本地门控 + 本地预算与配额评估。 */
export function evaluateCuriosityHeartbeat(input: CuriosityEvalInput): CuriosityEvalResult {
  const nowMs = input.now.getTime();
  const spentUsd = Math.max(0, Math.round((Number(input.dailyUsageUsd) || 0) * 10000) / 10000);

  if (input.config.mode === 'off') {
    return {
      code: 'HEARTBEAT_SILENT',
      reason: '闲暇好奇心心跳已关闭',
      comfortScore: 0,
      curiosityScore: 0,
      dailyUsdSpent: spentUsd,
    };
  }

  // 闸门 1：当地时区静默（23:00–08:00）与状态/活跃互动避让
  const hr = input.localMoment.hour;
  if (hr >= 23 || hr < 8) {
    return {
      code: 'HEARTBEAT_SILENT',
      reason: '当地夜间静默时段（23:00–08:00）',
      comfortScore: 0,
      curiosityScore: 0,
      dailyUsdSpent: spentUsd,
    };
  }
  if (input.asleep) {
    return { code: 'HEARTBEAT_SILENT', reason: '睡眠中静默避让', comfortScore: 0, curiosityScore: 0, dailyUsdSpent: spentUsd };
  }
  if (input.sick) {
    return { code: 'HEARTBEAT_SILENT', reason: '生病静养中优先恢复', comfortScore: 0, curiosityScore: 0, dailyUsdSpent: spentUsd };
  }
  if (input.busy) {
    return { code: 'HEARTBEAT_SILENT', reason: '正在忙碌中不打扰', comfortScore: 0, curiosityScore: 0, dailyUsdSpent: spentUsd };
  }
  if (input.phase === 'traveling') {
    return { code: 'HEARTBEAT_SILENT', reason: '在途赶路中静默避让', comfortScore: 0, curiosityScore: 0, dailyUsdSpent: spentUsd };
  }
  if (input.lastInteractionMs > 0 && nowMs - input.lastInteractionMs < CURIOSITY_INTERACTION_COOLDOWN_MS) {
    return { code: 'HEARTBEAT_SILENT', reason: '距上次互动不足 10 分钟', comfortScore: 0, curiosityScore: 0, dailyUsdSpent: spentUsd };
  }

  // 闸门 2：五维生存舒适度门控
  const comfortScore = computeComfortScore(input.vitals);
  if (comfortScore < CURIOSITY_COMFORT_THRESHOLD) {
    return {
      code: 'HEARTBEAT_SILENT',
      reason: comfortScore === 0 ? '基础生存状态未达硬底线，优先保障生存' : '当下状态舒适度不足，暂不打扰',
      comfortScore,
      curiosityScore: 0,
      dailyUsdSpent: spentUsd,
    };
  }

  // 闸门 3：好奇心拉力与 24 小时主题防重冷却
  const allCandidates = collectCuriosityCandidates(input);
  const available = allCandidates.filter((c) => {
    const exp = input.state.topicCooldowns[c.topicKey];
    return !(exp && exp > nowMs);
  });
  if (available.length === 0) {
    return {
      code: 'HEARTBEAT_SILENT',
      reason: allCandidates.length > 0 ? '候选主题均在 24 小时冷却期内' : '暂无悬置线索或闲暇由头',
      comfortScore,
      curiosityScore: 0,
      dailyUsdSpent: spentUsd,
    };
  }

  // 同类别只取最高权重的一条参与合成，避免同类重复叠分
  const bestByCat = new Map<CuriosityCandidate['category'], CuriosityCandidate>();
  for (const c of available) {
    const prev = bestByCat.get(c.category);
    if (!prev || c.weight > prev.weight) bestByCat.set(c.category, c);
  }
  const ranked = [...bestByCat.values()].sort((a, b) => b.weight - a.weight);
  const primary = ranked[0];
  const secondary = ranked[1];
  const rawScore = primary.weight
    + (secondary ? secondary.weight * 0.65 : 0)
    + (ranked[2] ? ranked[2].weight * 0.25 : 0);
  const curiosityScore = Math.min(1, Math.round(rawScore * 1000) / 1000);

  if (curiosityScore < CURIOSITY_SCORE_THRESHOLD) {
    return {
      code: 'HEARTBEAT_SILENT',
      reason: '当前好奇心线索拉力不足，保持安静',
      comfortScore,
      curiosityScore,
      topicKey: primary.topicKey,
      topicLabel: primary.label,
      dailyUsdSpent: spentUsd,
    };
  }

  // 日预算自限流检查
  if (input.config.dailyBudgetUsd > 0 && spentUsd >= input.config.dailyBudgetUsd) {
    return {
      code: 'BUDGET_PAUSED',
      reason: '当日模型开销已达预算上限，已自动暂停闲暇主动唤醒',
      comfortScore,
      curiosityScore,
      topicKey: primary.topicKey,
      topicLabel: primary.label,
      dailyUsdSpent: spentUsd,
    };
  }

  // 日频次上限检查（按已 delivered + 排队未回执计数，防排队期间替换主题重复入队）
  const deliveredToday = getCuriosityDayCounts(input.state, input.localMoment.dateKey).deliveredToday;
  const pendingToday = Math.max(0, Math.floor(Number(input.pendingToday) || 0));
  if (deliveredToday + pendingToday >= input.config.dailyCap) {
    return {
      code: 'CAP_REACHED',
      reason: pendingToday > 0
        ? `今日闲暇唤醒已达上限（${input.config.dailyCap} 次，含排队待回执 ${pendingToday} 次）`
        : `今日闲暇唤醒已达上限（${input.config.dailyCap} 次）`,
      comfortScore,
      curiosityScore,
      topicKey: primary.topicKey,
      topicLabel: primary.label,
      dailyUsdSpent: spentUsd,
    };
  }

  const observation = buildCuriosityObservation({
    cityName: input.cityName,
    dayPartLabel: input.localMoment.dayPartLabel || '这会儿',
    weatherSky: input.weatherSky,
    primary,
    secondary,
  });
  const displayedTopicKeys = [primary.topicKey, ...(secondary && secondary.category !== primary.category ? [secondary.topicKey] : [])];
  const duoCluesUsed = [primary, secondary]
    .filter((c) => c && c.category === 'duo_clue')
    .map((c) => ({
      topicKey: c.topicKey,
      clueType: c.clueType || '',
      stableEventId: c.stableEventId || '',
      ...(c.expiresAtMs !== undefined ? { expiresAtMs: c.expiresAtMs } : {}),
    }));

  if (input.config.mode === 'shadow') {
    return {
      code: 'SHADOW_HIT',
      reason: '影子观察命中（仅记录评估结果，不唤醒不扣款）',
      comfortScore,
      curiosityScore,
      topicKey: primary.topicKey,
      topicLabel: primary.label,
      topicKeys: displayedTopicKeys,
      ...(duoCluesUsed.length ? { duoCluesUsed } : {}),
      observation,
      dailyUsdSpent: spentUsd,
    };
  }

  return {
    code: 'ACTIVE_READY',
    reason: '三道门控与日预算均通过，准备轻柔投递',
    comfortScore,
    curiosityScore,
    topicKey: primary.topicKey,
    topicLabel: primary.label,
    topicKeys: displayedTopicKeys,
    ...(duoCluesUsed.length ? { duoCluesUsed } : {}),
    observation,
    dailyUsdSpent: spentUsd,
  };
}

/** 仅在 `onEventsSettled(..., 'delivered')` 时提交当日次数与 24 小时主题冷却。 */
export function commitCuriosityDelivered(
  state: CuriosityHeartbeatState,
  localDateKey: string,
  topicKey: string | readonly string[],
  nowMs: number,
): void {
  rolloverCuriosityDay(state, localDateKey, nowMs);
  bumpCuriosityDayCount(state, 'deliveredToday');
  const keys = Array.isArray(topicKey) ? topicKey : [topicKey];
  for (const k of keys) {
    if (typeof k === 'string' && k) state.topicCooldowns[k] = nowMs + CURIOSITY_TOPIC_COOLDOWN_MS;
  }
  state.lastDeliveredAtMs = nowMs;
}

/** 影子观察记录落盘（带行数滚动上限防无限增长，绝不抛异常阻断主循环）。 */
export function appendCuriosityShadowLog(
  dataDir: string,
  entry: {
    ts: string;
    localDateKey: string;
    localClock: string;
    comfortScore: number;
    curiosityScore: number;
    topicKey: string;
    topicLabel: string;
    decision: string;
    reason: string;
    estimatedDailyUsd: number;
    observation?: string;
  },
): boolean {
  try {
    mkdirSync(dataDir, { recursive: true });
    const filePath = join(dataDir, SHADOW_LOG_FILE);
    appendFileSync(filePath, `${JSON.stringify(entry)}\n`, 'utf8');
    const content = readFileSync(filePath, 'utf8');
    const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length > SHADOW_LOG_MAX_LINES) {
      const kept = lines.slice(-SHADOW_LOG_KEEP_LINES);
      writeFileSync(filePath, `${kept.join('\n')}\n`, 'utf8');
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 闲暇模式自主消费护栏：
 * 单次自主消费不得超过 `min(singleSpendCap, floor(ownCash * 15%), max(0, floor(ownCash - 50)))`，
 * 且仅核算自有资金，绝不触碰零花钱账户。
 */
export function evaluateCuriositySpendGuardrail(input: {
  ownCash: number;
  amount: number;
  singleSpendCap: number;
}): CuriositySpendGuardrailResult {
  const own = Math.max(0, Number(input.ownCash) || 0);
  const amt = Math.max(0, Number(input.amount) || 0);
  const singleCap = Math.max(0, Math.round(Number(input.singleSpendCap) || 0));
  const ratioCap = Math.floor(own * CURIOSITY_OWN_CASH_RATIO_CAP);
  const reserveCap = Math.max(0, Math.floor(own - CURIOSITY_SURVIVAL_RESERVE_YUAN));
  const effectiveCap = Math.min(singleCap, ratioCap, reserveCap);
  if (amt <= 0) {
    return { allowed: true, effectiveCap, ratioCap, reserveCap, singleCap };
  }
  if (amt > effectiveCap) {
    return {
      allowed: false,
      effectiveCap,
      ratioCap,
      reserveCap,
      singleCap,
      reason: `闲暇自主消费护栏拦截：本次支出 ¥${amt} 超过当前安全上限 ¥${effectiveCap}（受单次软上限 ¥${singleCap}、自有资金 15%（¥${ratioCap}）与保留 ¥${CURIOSITY_SURVIVAL_RESERVE_YUAN} 生存底线（可用 ¥${reserveCap}）联合约束，且不触碰零花钱）。`,
    };
  }
  return { allowed: true, effectiveCap, ratioCap, reserveCap, singleCap };
}

export function buildCuriosityPanelSummary(
  state: CuriosityHeartbeatState | undefined,
  cfg: CuriosityHeartbeatConfig,
  usage: LocalUsageSummary,
  localDateKey: string,
  nowMs: number,
): CuriosityPanelSummary {
  const st = state ?? freshCuriosityHeartbeatState(localDateKey);
  const dayCounts = getCuriosityDayCounts(st, localDateKey);
  const deliveredToday = dayCounts.deliveredToday;
  const shadowHitsToday = dayCounts.shadowHitsToday;
  const filteredToday = dayCounts.filteredToday;
  const spent = Math.max(0, Math.round((usage.spentUsd || 0) * 10000) / 10000);
  const budget = cfg.dailyBudgetUsd;
  const budgetPct = budget > 0 ? Math.min(100, Math.round((spent / budget) * 100)) : 0;
  const budgetPaused = budget > 0 && spent >= budget;
  const activeCooldownCount = Object.values(st.topicCooldowns ?? {}).filter((exp) => exp > nowMs).length;
  return {
    mode: cfg.mode,
    modeLabel: CURIOSITY_MODE_LABEL[cfg.mode],
    dayKey: localDateKey,
    dailyCap: cfg.dailyCap,
    deliveredToday,
    shadowHitsToday,
    filteredToday,
    dailyBudgetUsd: budget,
    dailySpentUsd: spent,
    budgetPct,
    budgetPaused,
    singleSpendCap: cfg.singleSpendCap,
    activeCooldownCount,
    lastEval: st.lastEval ?? null,
  };
}
