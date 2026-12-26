/**
 * 二期大 DLC 单 39：6 大爱好防肝护栏、每日创作配额、城镇每周确定性场次与 14 天四赛道双周雅集。
 *
 * 本模块是「爱好 / 场次 / 双周赛」的唯一业务数据源：
 * - 规律一（6 大爱好）：`reading_journal / photography / craft_diy / music_art / garden_cook / collect_boardgame`，
 *   0–100；按 7 天周序号持久化 `lastDecayWeekKey`，仅连续 >= 14 天无活动时每跨一个未结周 -2，
 *   保底 20（从未超过 20 不降），同周重复 advance 幂等不连扣；
 * - 规律二（每日创作配额）：`dlcCompanion.creativeQuota` 按本地日期独立记 { dateKey, articlesReserved,
 *   articlesUsed, imagesReserved, imagesUsed }，先预占（同步落盘）→ 成功 commit / 失败 finally release；
 *   跨零点回调按原 dateKey 核对，绝不误减新日计数或出现负数（绝不复用 world.ts 的局部冷却）；
 * - 规律三（每周场次表）：`sha256(weekKey | townName)` 生成 2–3 条确定场次，公告预告与
 *   `life_hobby_act(outing|shop)` 校验/扣费共用同一张表；
 * - 规律四（双周雅集）：四赛道 cooking/craft/photo/writing，报名费 ¥30 own_only；
 *   entrantId = authPetId || dlcCompanion.localEntrantId（离线持久 UUID，绑定 Hub 后迁移不丢单/不重复）；
 *   交稿当场冻结成绩，到期按 (entrantId, cycleId, track) 幂等原子结算并合并每周期 1 条 flush 通知；
 *   奖杯/徽章以 kind:'souvenir' 写入单 37 `dlcCompanion.unpackQueue`，与 `life_journey_unpack` 完全兼容。
 */
import { createHash, randomUUID } from 'node:crypto';
import { defaultDlcCompanionState, type BusyLease } from './dlc-companion.ts';
import { creditWallet, debitWallet, round2 } from './wallet.ts';
import { recordStyleBehavior, styleEventIdOfHobby } from './style-profile.ts';
import { stampActivityZone } from './schedule.ts';
import { computeMoodBaselineOpts, applyMoodFacetDelta, computeTotalMood } from './mood-facets.ts';
import { listArtifacts, readArtifact, type ArtifactArticle } from './artifacts.ts';
import type { LifeState, ActiveTask, HobbyTask } from './state.ts';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

function localDateKeyOf(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function utcDayOrdinalOfLocalDate(ms: number): number {
  const d = new Date(ms);
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
}

function localMidnightMsFromOrdinal(ord: number): number {
  const dt = new Date(ord * DAY_MS);
  return new Date(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()).getTime();
}

function plain(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function str(v: unknown, max = 240): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function finiteNum(v: unknown): number | undefined {
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function clamp(n: number, lo: number, hi: number): number {
  if (!Number.isFinite(n)) return lo;
  return Math.max(lo, Math.min(hi, n));
}

function ensureCompanion(state: LifeState): NonNullable<LifeState['dlcCompanion']> {
  if (!state.dlcCompanion || typeof state.dlcCompanion !== 'object') {
    state.dlcCompanion = defaultDlcCompanionState();
  }
  if (!Array.isArray(state.dlcCompanion.hobbies)) state.dlcCompanion.hobbies = [];
  if (!Array.isArray(state.dlcCompanion.competitions)) state.dlcCompanion.competitions = [];
  if (!Array.isArray(state.dlcCompanion.unpackQueue)) state.dlcCompanion.unpackQueue = [];
  if (!plain(state.dlcCompanion.creativeQuota)) state.dlcCompanion.creativeQuota = {};
  if (!plain(state.dlcCompanion.hobbySettlements)) state.dlcCompanion.hobbySettlements = {};
  return state.dlcCompanion;
}

/* ================================================================== */
/* 一、6 大爱好与已结周幂等衰减                                         */
/* ================================================================== */

export const HOBBY_IDS = [
  'reading_journal',
  'photography',
  'craft_diy',
  'music_art',
  'garden_cook',
  'collect_boardgame',
] as const;
export type HobbyId = (typeof HOBBY_IDS)[number];

export const HOBBY_LABEL: Readonly<Record<HobbyId, string>> = Object.freeze({
  reading_journal: '阅读手记',
  photography: '摄影',
  craft_diy: '手作 DIY',
  music_art: '音乐美术',
  garden_cook: '园艺烹饪',
  collect_boardgame: '桌游收藏',
});

export const HOBBY_FLOOR = 20;
export const HOBBY_INITIAL_VALUE = 20;
export const HOBBY_DECAY_PER_WEEK = 2;
export const HOBBY_DECAY_GRACE_MS = 14 * DAY_MS;
export const HOBBY_PRACTICE_GAIN = 4;
export const HOBBY_OUTING_GAIN = 6;
export const HOBBY_SHOP_GAIN = 3;
export const HOBBY_ARTIFACT_GAIN = 3;

export function isHobbyId(raw: unknown): raw is HobbyId {
  return typeof raw === 'string' && (HOBBY_IDS as readonly string[]).includes(raw);
}

export interface HobbyDrop {
  id: string;
  kind: 'ticket_stub' | 'ornament';
  name: string;
  venueId?: string;
  hobbyId: HobbyId;
  acquiredAtMs: number;
  taskId?: string;
}

export interface HobbyRecord {
  hobbyId: HobbyId;
  value: number;
  lastActiveAtMs: number;
  lastDecayWeekKey?: string;
  drops: HobbyDrop[];
}

/** 7 天周序号（按本地日历日序号地板除 7，持久化字符串）。 */
export function hobbyWeekKey(nowMs: number): string {
  return String(Math.floor(utcDayOrdinalOfLocalDate(nowMs) / 7));
}

const HOBBY_STYLE: Readonly<Record<HobbyId, { axis: 'outfit' | 'living' | 'taste' | 'travel'; tag: string }>> = Object.freeze({
  reading_journal: { axis: 'travel', tag: 'slow_chill' },
  photography: { axis: 'travel', tag: 'nature' },
  craft_diy: { axis: 'living', tag: 'warm_wood' },
  music_art: { axis: 'living', tag: 'retro_cozy' },
  garden_cook: { axis: 'taste', tag: 'fresh_light' },
  collect_boardgame: { axis: 'living', tag: 'retro_cozy' },
});

function normDrop(raw: unknown, hobbyId: HobbyId): HobbyDrop | null {
  if (!plain(raw)) return null;
  const id = str(raw.id, 160);
  if (!id) return null;
  const acquiredAtMs = finiteNum(raw.acquiredAtMs);
  const kind = raw.kind === 'ornament' ? 'ornament' : raw.kind === 'ticket_stub' ? 'ticket_stub' : null;
  if (!kind) return null;
  return {
    id,
    kind,
    name: str(raw.name, 80) || '小纪念',
    ...(str(raw.venueId, 80) ? { venueId: str(raw.venueId, 80) } : {}),
    hobbyId,
    acquiredAtMs: acquiredAtMs !== undefined ? Math.max(0, Math.round(acquiredAtMs)) : 0,
    ...(str(raw.taskId, 160) ? { taskId: str(raw.taskId, 160) } : {}),
  };
}

function normHobbyRecord(raw: unknown, fallbackId: HobbyId): HobbyRecord | null {
  if (!plain(raw)) return null;
  const hobbyId = isHobbyId(raw.hobbyId) ? raw.hobbyId : fallbackId;
  const valRaw = finiteNum(raw.value);
  const lastActiveRaw = finiteNum(raw.lastActiveAtMs);
  const dropsRaw = Array.isArray(raw.drops) ? raw.drops : [];
  const seen = new Set<string>();
  const drops: HobbyDrop[] = [];
  for (const d of dropsRaw) {
    const nd = normDrop(d, hobbyId);
    if (!nd || seen.has(nd.id)) continue;
    seen.add(nd.id);
    drops.push(nd);
  }
  const weekRaw = typeof raw.lastDecayWeekKey === 'string' ? raw.lastDecayWeekKey.trim() : '';
  return {
    hobbyId,
    value: valRaw !== undefined ? round2(clamp(valRaw, 0, 100)) : HOBBY_INITIAL_VALUE,
    lastActiveAtMs: lastActiveRaw !== undefined ? Math.max(0, Math.round(lastActiveRaw)) : 0,
    ...(weekRaw ? { lastDecayWeekKey: weekRaw } : {}),
    drops,
  };
}

/** 取/补齐 6 大爱好记录（写回 state.dlcCompanion.hobbies，保持固定 6 类与 0–100 钳制；已有记录原地复用保持引用稳定）。 */
export function ensureHobbyRecords(state: LifeState): HobbyRecord[] {
  const comp = ensureCompanion(state);
  const rawList = Array.isArray(comp.hobbies) ? comp.hobbies : [];
  const byId = new Map<HobbyId, HobbyRecord>();
  for (const raw of rawList) {
    if (!plain(raw) || !isHobbyId(raw.hobbyId) || byId.has(raw.hobbyId)) continue;
    const valRaw = finiteNum(raw.value);
    const lastActiveRaw = finiteNum(raw.lastActiveAtMs);
    const dropsRaw = Array.isArray(raw.drops) ? raw.drops : [];
    const seen = new Set<string>();
    const drops: HobbyDrop[] = [];
    for (const d of dropsRaw) {
      const nd = normDrop(d, raw.hobbyId);
      if (!nd || seen.has(nd.id)) continue;
      seen.add(nd.id);
      drops.push(nd);
    }
    const weekRaw = typeof raw.lastDecayWeekKey === 'string' ? raw.lastDecayWeekKey.trim() : '';
    const rec = raw as unknown as HobbyRecord;
    rec.hobbyId = raw.hobbyId;
    rec.value = valRaw !== undefined ? round2(clamp(valRaw, 0, 100)) : HOBBY_INITIAL_VALUE;
    rec.lastActiveAtMs = lastActiveRaw !== undefined ? Math.max(0, Math.round(lastActiveRaw)) : 0;
    if (weekRaw) rec.lastDecayWeekKey = weekRaw;
    else delete rec.lastDecayWeekKey;
    rec.drops = drops;
    byId.set(rec.hobbyId, rec);
  }
  const out: HobbyRecord[] = [];
  for (const id of HOBBY_IDS) {
    const rec = byId.get(id) ?? {
      hobbyId: id,
      value: HOBBY_INITIAL_VALUE,
      lastActiveAtMs: 0,
      drops: [],
    };
    out.push(rec);
  }
  comp.hobbies = out as unknown[];
  return out;
}

/** 只读视图用：不改写 state，缺省爱好按初始值补齐。 */
export function peekHobbyRecords(state: LifeState): HobbyRecord[] {
  const rawList = Array.isArray(state.dlcCompanion?.hobbies) ? state.dlcCompanion!.hobbies! : [];
  const byId = new Map<HobbyId, HobbyRecord>();
  for (const raw of rawList) {
    if (!plain(raw) || !isHobbyId(raw.hobbyId) || byId.has(raw.hobbyId)) continue;
    const rec = normHobbyRecord(raw, raw.hobbyId);
    if (rec) byId.set(rec.hobbyId, rec);
  }
  return HOBBY_IDS.map((id) => byId.get(id) ?? ({
    hobbyId: id,
    value: HOBBY_INITIAL_VALUE,
    lastActiveAtMs: 0,
    drops: [],
  }));
}

/**
 * 推进时结算已结周衰减：
 * - 仅当 `now - lastActiveAt >= 14 天` 且当前值 > 20 时触发（从未超过 20 不降）；
 * - 首次衰减按「宽限期所在周 ~ 当前周」每个新跨越未结周 -2，并写 `lastDecayWeekKey`；
 * - 之后每个新跨越周 -2；同一周（含重复 advance）绝不重复扣；
 * - 每次扣减保底 20，永不归零。
 */
export function decayHobbiesOnAdvance(
  state: LifeState,
  nowMs: number,
): { changed: boolean; decayed: Array<{ hobbyId: HobbyId; from: number; to: number; weeks: number }> } {
  if (!Number.isFinite(nowMs)) return { changed: false, decayed: [] };
  const records = ensureHobbyRecords(state);
  const curWeek = Number(hobbyWeekKey(nowMs));
  const decayed: Array<{ hobbyId: HobbyId; from: number; to: number; weeks: number }> = [];
  let changed = false;
  for (const rec of records) {
    const lastActive = Number.isFinite(rec.lastActiveAtMs) ? rec.lastActiveAtMs : 0;
    if (!(rec.value > HOBBY_FLOOR) || lastActive <= 0) continue;
    const elapsed = nowMs - lastActive;
    if (elapsed < HOBBY_DECAY_GRACE_MS) continue;
    const lastKeyRaw = rec.lastDecayWeekKey;
    let lastKey: number | null = null;
    if (typeof lastKeyRaw === 'string' && lastKeyRaw.trim() !== '') {
      const parsed = Number(lastKeyRaw);
      if (Number.isFinite(parsed)) lastKey = parsed;
    }
    if (lastKey !== null) {
      if (!(curWeek > lastKey)) continue;
    }
    let weeks: number;
    if (lastKey !== null) {
      weeks = curWeek - lastKey;
    } else {
      const graceWeek = Number(hobbyWeekKey(lastActive + HOBBY_DECAY_GRACE_MS));
      weeks = Math.max(1, curWeek - graceWeek + 1);
    }
    if (!(weeks > 0)) continue;
    const before = rec.value;
    let next = before;
    for (let i = 0; i < weeks; i += 1) {
      if (next > HOBBY_FLOOR) next = Math.max(HOBBY_FLOOR, next - HOBBY_DECAY_PER_WEEK);
    }
    rec.lastDecayWeekKey = String(curWeek);
    changed = true;
    if (next !== before) {
      rec.value = round2(next);
      decayed.push({ hobbyId: rec.hobbyId, from: before, to: rec.value, weeks });
    }
  }
  return { changed, decayed };
}

/** 记录一次爱好活动：刷新 lastActiveAtMs、清除旧衰减周、可选加值（0–100 钳制）。 */
export function touchHobbyActivity(
  state: LifeState,
  hobbyId: HobbyId,
  nowMs: number,
  gain = 0,
): HobbyRecord {
  const records = ensureHobbyRecords(state);
  const rec = records.find((r) => r.hobbyId === hobbyId) ?? records[0]!;
  const ms = Number.isFinite(nowMs) ? Math.max(0, Math.round(nowMs)) : 0;
  rec.lastActiveAtMs = Math.max(rec.lastActiveAtMs || 0, ms);
  delete rec.lastDecayWeekKey;
  if (gain) rec.value = round2(clamp(rec.value + gain, 0, 100));
  return rec;
}

export function recordHobbyStyleBehavior(state: LifeState, eventId: string, hobbyId: HobbyId): void {
  const mapping = HOBBY_STYLE[hobbyId];
  if (!mapping) return;
  recordStyleBehavior(state, {
    eventId: styleEventIdOfHobby(eventId),
    axis: mapping.axis,
    tag: mapping.tag,
  });
}

export interface HobbyPracticeResult {
  ok: boolean;
  hobbyId: HobbyId;
  gain: number;
  value: number;
  record: HobbyRecord;
  text: string;
}

/** `life_hobby_act(practice)` 纯状态操作。 */
export function practiceHobby(state: LifeState, hobbyId: HobbyId, nowMs: number): HobbyPracticeResult {
  const rec = touchHobbyActivity(state, hobbyId, nowMs, HOBBY_PRACTICE_GAIN);
  recordHobbyStyleBehavior(state, `practice:${hobbyId}:${nowMs}:${randomUUID().slice(0, 8)}`, hobbyId);
  const text = `练习了一会儿${HOBBY_LABEL[hobbyId]}，爱好值 ${rec.value}/100（保底 ${HOBBY_FLOOR}）。`;
  return { ok: true, hobbyId, gain: HOBBY_PRACTICE_GAIN, value: rec.value, record: rec, text };
}

export interface HobbyCompletionResult {
  settled: boolean;
  duplicate?: boolean;
  taskId: string;
  hobbyId?: HobbyId;
  gain?: number;
  value?: number;
  drop?: HobbyDrop;
  text: string;
}

/**
 * 活动到期完工结算（按 taskId 幂等）：加爱好值、加情绪、掉票根/摆件、调单 38 recordStyleBehavior。
 * 同一次完工重复调用 / 重载后重放绝不重复发奖或加分。
 */
export function settleHobbyTaskOnComplete(
  state: LifeState,
  task: HobbyTask,
  endMs: number,
  atHome = true,
): HobbyCompletionResult {
  const taskId = str(task?.taskId, 160);
  if (!taskId) return { settled: false, taskId: '', text: '缺少活动结算编号，未结算。' };
  const comp = ensureCompanion(state);
  const ledger = comp.hobbySettlements as Record<string, unknown>;
  if (ledger[taskId] || (finiteNum(task.settledAtMs) ?? 0) > 0) {
    return { settled: false, duplicate: true, taskId, text: '该爱好活动已结算过。' };
  }
  if (!isHobbyId(task.hobbyId) || (task.action !== 'outing' && task.action !== 'shop')) {
    return { settled: false, taskId, text: '爱好活动信息不完整，未结算。' };
  }
  const hobbyId = task.hobbyId;
  const action = task.action;
  const gain = action === 'outing' ? HOBBY_OUTING_GAIN : HOBBY_SHOP_GAIN;
  const rec = touchHobbyActivity(state, hobbyId, endMs, gain);
  const venueDef = VENUE_DEFS.find((v) => v.venueId === task.venueId);
  const lootList = venueDef?.loot ?? ['活动票根'];
  const lootHash = createHash('sha256').update(`${taskId}|${task.venueId}`).digest();
  const declaredLoot = str(task.lootItem, 80);
  const lootName = declaredLoot || lootList[lootHash[0] % lootList.length] || lootList[0]!;
  const drop: HobbyDrop = {
    id: taskId,
    kind: action === 'outing' ? 'ticket_stub' : 'ornament',
    name: lootName,
    venueId: task.venueId,
    hobbyId,
    acquiredAtMs: Math.max(0, Math.round(endMs)),
    taskId,
  };
  if (!rec.drops) rec.drops = [];
  if (!rec.drops.some((d) => d.id === drop.id)) rec.drops.push(drop);
  // 情绪：胶囊 + 五维心情（温和提升，不直接恢复精力）
  const moodText = action === 'outing'
    ? `刚去${venueDef?.venueName ?? '城里'}转了一圈，整个人松快不少`
    : `在${venueDef?.venueName ?? '小店'}淘到称心的东西，心里美滋滋的`;
  state.moodlets = (state.moodlets ?? []).filter((m) => m.id !== `hobby-${taskId}`);
  state.moodlets.push({
    id: `hobby-${taskId}`,
    source: `hobby:${hobbyId}`,
    text: moodText,
    kind: 'good',
    expiresAt: new Date(Math.max(0, endMs) + 4 * HOUR_MS).toISOString(),
  });
  if (state.moodFacets) {
    state.moodFacets = applyMoodFacetDelta(state.moodFacets, { cozy: 2, pride: 2, gloom: -1 });
    state.mood = computeTotalMood(state.moodFacets, computeMoodBaselineOpts(state, atHome));
  }
  recordHobbyStyleBehavior(state, `act:${taskId}`, hobbyId);
  ledger[taskId] = {
    taskId,
    hobbyId,
    action,
    venueId: task.venueId,
    settledAtMs: Math.max(0, Math.round(endMs)),
    gain,
    drop: lootName,
  };
  if (task.settledAtMs === undefined) task.settledAtMs = Math.max(0, Math.round(endMs));
  return {
    settled: true,
    taskId,
    hobbyId,
    gain,
    value: rec.value,
    drop,
    text: `${action === 'outing' ? '出门归来' : '逛店回来'}，${HOBBY_LABEL[hobbyId]} +${gain}（${rec.value}/100），收获「${lootName}」。`,
  };
}

/** 真实进店消费后的本周打卡（幂等键 week-shop:<weekKey>:<shopId>），与活动完工同口径结算。 */
export function completeHobbyShopVenueFromPurchase(
  state: LifeState,
  input: { weekKey: string; shopId: string; shopName: string; hobbyId: HobbyId; nowMs: number; loot?: string; kind?: VenueKind; atHome?: boolean },
): HobbyCompletionResult {
  const taskId = `week-shop:${str(input.weekKey, 60)}:${str(input.shopId, 120)}`;
  const comp = ensureCompanion(state);
  const ledger = comp.hobbySettlements as Record<string, unknown>;
  if (ledger[taskId]) {
    return { settled: false, duplicate: true, taskId, text: '本周该街坊真店已打卡，票根不重复发放。' };
  }
  const hobbyId = isHobbyId(input.hobbyId) ? input.hobbyId : 'garden_cook';
  // 与活动完工同口径：outing +6 / shop +3，不再把出门类真店写死 +3。
  const gain = input.kind === 'outing' ? HOBBY_OUTING_GAIN : HOBBY_SHOP_GAIN;
  const shopName = str(input.shopName, 60) || '街坊';
  const rec = touchHobbyActivity(state, hobbyId, input.nowMs, gain);
  const loot = str(input.loot, 80) || '鱼小店消费票根';
  const drop: HobbyDrop = {
    id: taskId,
    kind: 'ticket_stub',
    name: loot,
    venueId: `shop:${str(input.shopId, 120)}`,
    hobbyId,
    acquiredAtMs: Math.max(0, Math.round(input.nowMs)),
    taskId,
  };
  if (!rec.drops) rec.drops = [];
  if (!rec.drops.some((d) => d.id === drop.id)) rec.drops.push(drop);
  recordHobbyStyleBehavior(state, `shop-purchase:${taskId}`, hobbyId);
  state.moodlets = (state.moodlets ?? []).filter((m) => m.id !== `hobby-${taskId}`);
  state.moodlets.push({
    id: `hobby-${taskId}`,
    source: `hobby:${hobbyId}`,
    text: `在街坊「${shopName}」消费打卡，心里挺踏实`,
    kind: 'good',
    expiresAt: new Date(Math.max(0, Math.round(input.nowMs)) + 4 * HOUR_MS).toISOString(),
  });
  if (state.moodFacets) {
    state.moodFacets = applyMoodFacetDelta(state.moodFacets, { cozy: 2, pride: 2, gloom: -1 });
    state.mood = computeTotalMood(state.moodFacets, computeMoodBaselineOpts(state, input.atHome !== false));
  }
  ledger[taskId] = true;
  return {
    settled: true,
    taskId,
    hobbyId,
    gain,
    value: rec.value,
    drop,
    text: `本周在街坊「${shopName}」消费打卡，${HOBBY_LABEL[hobbyId]} +${gain}（${rec.value}/100），得「${loot}」票根。`,
  };
}

/** 作品落盘成功后的爱好侧记账（加值、刷新活跃、风格行为）。 */
export function completeHobbyArtifact(
  state: LifeState,
  hobbyId: HobbyId,
  artifactId: string,
  nowMs: number,
): HobbyRecord {
  const rec = touchHobbyActivity(state, hobbyId, nowMs, HOBBY_ARTIFACT_GAIN);
  recordHobbyStyleBehavior(state, `artifact:${artifactId}`, hobbyId);
  return rec;
}

/* ================================================================== */
/* 二、真实每日创作配额（独立于 world.ts 局部冷却）                      */
/* ================================================================== */

export interface CreativeQuotaState {
  dateKey: string;
  articlesReserved: number;
  articlesUsed: number;
  imagesReserved: number;
  imagesUsed: number;
}

export interface CreativeQuotaView {
  enabled?: boolean;
  dateKey: string;
  articles: { limit: number; used: number; reserved: number };
  images: { limit: number; used: number; reserved: number };
}

export type CreativeKind = 'article' | 'image';

export interface CreativeReservation {
  kind: CreativeKind;
  dateKey: string;
}

export interface CreativeLimits {
  dailyArticleQuota: number;
  dailyImageQuota: number;
}

export const DEFAULT_ARTICLE_QUOTA = 2;
export const DEFAULT_IMAGE_QUOTA = 3;

function normCount(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}

function quotaFromRaw(raw: unknown, dateKey: string): CreativeQuotaState {
  if (plain(raw) && raw.dateKey === dateKey) {
    return {
      dateKey,
      articlesReserved: normCount(raw.articlesReserved),
      articlesUsed: normCount(raw.articlesUsed),
      imagesReserved: normCount(raw.imagesReserved),
      imagesUsed: normCount(raw.imagesUsed),
    };
  }
  return {
    dateKey,
    articlesReserved: 0,
    articlesUsed: 0,
    imagesReserved: 0,
    imagesUsed: 0,
  };
}

/** 跨本地零点（dateKey 变更）自动清零；返回当前有效配额对象（写回 dlcCompanion.creativeQuota）。 */
export function ensureCreativeQuota(state: LifeState, nowMs: number): CreativeQuotaState {
  const comp = ensureCompanion(state);
  const dateKey = localDateKeyOf(nowMs);
  const next = quotaFromRaw(comp.creativeQuota, dateKey);
  comp.creativeQuota = next as unknown as Record<string, unknown>;
  return next;
}

/** 只读查看当日配额（不改写 state）。 */
export function peekCreativeQuota(state: LifeState, nowMs: number): CreativeQuotaState {
  const raw = state.dlcCompanion?.creativeQuota;
  return quotaFromRaw(raw, localDateKeyOf(nowMs));
}

export function creativeQuotaView(state: LifeState, nowMs: number, limitsInput?: Partial<CreativeLimits>): CreativeQuotaView {
  const q = peekCreativeQuota(state, nowMs);
  const rawA = Number(limitsInput?.dailyArticleQuota);
  const rawI = Number(limitsInput?.dailyImageQuota);
  const articleLimit = Number.isFinite(rawA) ? Math.max(0, Math.floor(rawA)) : DEFAULT_ARTICLE_QUOTA;
  const imageLimit = Number.isFinite(rawI) ? Math.max(0, Math.floor(rawI)) : DEFAULT_IMAGE_QUOTA;
  return {
    dateKey: q.dateKey,
    articles: { limit: articleLimit, used: q.articlesUsed, reserved: q.articlesReserved },
    images: { limit: imageLimit, used: q.imagesUsed, reserved: q.imagesReserved },
  };
}

export type CreativeReserveResult =
  | { ok: true; reservation: CreativeReservation; quota: CreativeQuotaState; remaining: number }
  | { ok: false; errorCode: 'QUOTA_DISABLED' | 'QUOTA_EXCEEDED' | 'INVALID_LIMIT'; reason: string; quota: CreativeQuotaState };

/**
 * 同步预占：检查 used + reserved < limit 后 reserved += 1（调用方须立即落盘）。
 * limit <= 0 视为关闭；不等同于任何全局冷却。
 */
export function reserveCreativeQuota(
  state: LifeState,
  kind: CreativeKind,
  nowMs: number,
  limitInput: number,
): CreativeReserveResult {
  const limit = Number(limitInput);
  if (!Number.isFinite(limit) || limit < 0) {
    return {
      ok: false,
      errorCode: 'INVALID_LIMIT',
      reason: '每日创作配额上限不合法。',
      quota: peekCreativeQuota(state, nowMs),
    };
  }
  const lim = Math.floor(limit);
  const q = ensureCreativeQuota(state, nowMs);
  if (lim <= 0) {
    return {
      ok: false,
      errorCode: 'QUOTA_DISABLED',
      reason: kind === 'article' ? '每日文章创作配额已关闭（上限为 0）。' : '每日爱好生图配额已关闭（上限为 0）。',
      quota: { ...q },
    };
  }
  const reservedKey = kind === 'article' ? 'articlesReserved' : 'imagesReserved';
  const usedKey = kind === 'article' ? 'articlesUsed' : 'imagesUsed';
  if (q[usedKey] + q[reservedKey] >= lim) {
    return {
      ok: false,
      errorCode: 'QUOTA_EXCEEDED',
      reason: kind === 'article'
        ? `今日文章创作配额已用完（已用 ${q[usedKey]} + 预占 ${q[reservedKey]} / 上限 ${lim}）。`
        : `今日爱好生图配额已用完（已用 ${q[usedKey]} + 预占 ${q[reservedKey]} / 上限 ${lim}）。`,
      quota: { ...q },
    };
  }
  q[reservedKey] += 1;
  return {
    ok: true,
    reservation: { kind, dateKey: q.dateKey },
    quota: { ...q },
    remaining: Math.max(0, lim - q[usedKey] - q[reservedKey]),
  };
}

/**
 * 成功提交：按回调携带的原 dateKey 核对；跨零点后的旧日回调直接跳过，
 * 绝不误减新日预占/误加新日已用或造成负数。
 */
export function commitCreativeQuota(
  state: LifeState,
  reservation: CreativeReservation,
  nowMs: number,
): { applied: boolean; skippedByDateRollover: boolean; quota: CreativeQuotaState } {
  const q = ensureCreativeQuota(state, nowMs);
  if (!reservation || q.dateKey !== reservation.dateKey) {
    return { applied: false, skippedByDateRollover: true, quota: { ...q } };
  }
  const reservedKey = reservation.kind === 'image' ? 'imagesReserved' : 'articlesReserved';
  const usedKey = reservation.kind === 'image' ? 'imagesUsed' : 'articlesUsed';
  q[reservedKey] = Math.max(0, q[reservedKey] - 1);
  q[usedKey] = Math.max(0, q[usedKey]) + 1;
  return { applied: true, skippedByDateRollover: false, quota: { ...q } };
}

/** 失败/异常释放：按原 dateKey 核对，只减 reserved 且绝不为负；跨零点不碰新日计数。 */
export function releaseCreativeQuota(
  state: LifeState,
  reservation: CreativeReservation,
  nowMs: number,
): { applied: boolean; skippedByDateRollover: boolean; quota: CreativeQuotaState } {
  const q = ensureCreativeQuota(state, nowMs);
  if (!reservation || q.dateKey !== reservation.dateKey) {
    return { applied: false, skippedByDateRollover: true, quota: { ...q } };
  }
  const reservedKey = reservation.kind === 'image' ? 'imagesReserved' : 'articlesReserved';
  q[reservedKey] = Math.max(0, q[reservedKey] - 1);
  return { applied: true, skippedByDateRollover: false, quota: { ...q } };
}

/* ================================================================== */
/* 三、城镇每周确定性场次表（公告与执行单一数据源）                      */
/* ================================================================== */

export type VenueKind = 'outing' | 'shop';

interface VenueDef {
  venueId: string;
  venueName: string;
  hobbyId: HobbyId;
  kind: VenueKind;
  priceMin: number;
  priceMax: number;
  durMin: number;
  durMax: number;
  loot: string[];
  title: (townName: string) => string;
}

const VENUE_DEFS: readonly VenueDef[] = Object.freeze([
  {
    venueId: 'venue_livehouse',
    venueName: '声浪 Livehouse',
    hobbyId: 'music_art',
    kind: 'outing',
    priceMin: 80,
    priceMax: 140,
    durMin: 90,
    durMax: 120,
    loot: ['演出票根', '吉他拨片', '金属徽章'],
    title: (t) => `${t} · 声浪 Livehouse 现场`,
  },
  {
    venueId: 'venue_textile_market',
    venueName: '织物杂货市集',
    hobbyId: 'craft_diy',
    kind: 'outing',
    priceMin: 30,
    priceMax: 70,
    durMin: 90,
    durMax: 110,
    loot: ['碎布香囊', '手织杯垫', '木扣小包'],
    title: (t) => `${t} · 织物杂货市集`,
  },
  {
    venueId: 'venue_boardgame_bar',
    venueName: '地下桌游吧',
    hobbyId: 'collect_boardgame',
    kind: 'outing',
    priceMin: 40,
    priceMax: 80,
    durMin: 90,
    durMax: 120,
    loot: ['桌游票根', '木制骰子', '纪念筹码'],
    title: (t) => `${t} · 地下桌游吧开局`,
  },
  {
    venueId: 'venue_bookstore',
    venueName: '巷口独立书店',
    hobbyId: 'reading_journal',
    kind: 'shop',
    priceMin: 25,
    priceMax: 55,
    durMin: 30,
    durMax: 50,
    loot: ['手写书签', '旧书扉页卡', '阅读小册'],
    title: (t) => `${t} · 巷口独立书店淘书`,
  },
  {
    venueId: 'venue_darkroom',
    venueName: '暗房器材店',
    hobbyId: 'photography',
    kind: 'shop',
    priceMin: 35,
    priceMax: 80,
    durMin: 30,
    durMax: 60,
    loot: ['胶卷暗盒', '相纸样张', '镜头布'],
    title: (t) => `${t} · 暗房器材店补货`,
  },
  {
    venueId: 'venue_flower_market',
    venueName: '花鸟早市',
    hobbyId: 'garden_cook',
    kind: 'shop',
    priceMin: 20,
    priceMax: 45,
    durMin: 30,
    durMax: 60,
    loot: ['干花束', '香草盆栽', '花种纸包'],
    title: (t) => `${t} · 花鸟早市`,
  },
]);

/** 本城营业中的街坊真鱼小店（Hub 缓存子集；单机/离线不传，输出与原版逐字一致）。 */
export interface LiveVenueShop {
  id: string;
  ownerPetId?: string;
  ownerName?: string;
  shopType: string;
  name: string;
  items: readonly { id: string; itemName: string; itemKind: string; unitPrice: number; stock: number }[];
}

/** 六种小店业态 → 爱好静态映射（真实消费打卡时沿用同一映射）。 */
export const SHOP_TYPE_TO_HOBBY: Readonly<Record<string, { hobbyId: HobbyId; kind: VenueKind; loot: string }>> = Object.freeze({
  jazz_livehouse: { hobbyId: 'music_art', kind: 'outing', loot: '现场演出票根' },
  cozy_bar: { hobbyId: 'collect_boardgame', kind: 'outing', loot: '小酒馆纪念杯垫' },
  craft_studio: { hobbyId: 'craft_diy', kind: 'outing', loot: '工坊手作小标' },
  restaurant: { hobbyId: 'garden_cook', kind: 'shop', loot: '主厨手写菜单卡' },
  agro_shop: { hobbyId: 'garden_cook', kind: 'shop', loot: '农副铺鲜货小票' },
  drink_shop: { hobbyId: 'reading_journal', kind: 'shop', loot: '茶饮书签卡' },
});

export interface WeeklyVenueSlot {
  venueId: string;
  venueName: string;
  hobbyId: HobbyId;
  hobbyLabel: string;
  kind: VenueKind;
  title: string;
  ticketPrice: number;
  durationMin: number;
  lootItem: string;
  shopId?: string;
  /** 预告报价对应的最低价商品 id：引导购买必须用它，不能只传店 id 让实际买贵的。 */
  shopItemId?: string;
  shopOwnerName?: string;
  currency?: 'own' | 'whale';
}

export interface WeeklyVenueSchedule {
  weekKey: string;
  townName: string;
  seed: string;
  slots: WeeklyVenueSlot[];
}

/** 纯函数：按 sha256(weekKey | townName) 生成每周 2–3 条确定场次（至少含 1 条 outing 与 1 条 shop）。 */
export function weeklyVenueSchedule(weekKey: string, townNameRaw: string, liveShops?: readonly LiveVenueShop[]): WeeklyVenueSchedule {
  const townName = str(townNameRaw, 60) || '本城';
  const seed = `${weekKey}|${townName}`;
  const digest = createHash('sha256').update(seed).digest();
  const outingDefs = VENUE_DEFS.filter((v) => v.kind === 'outing');
  const shopDefs = VENUE_DEFS.filter((v) => v.kind === 'shop');
  const chosen: VenueDef[] = [];
  chosen.push(outingDefs[digest[0]! % outingDefs.length]!);
  chosen.push(shopDefs[digest[1]! % shopDefs.length]!);
  if (digest[2]! % 2 === 0) {
    const remaining = VENUE_DEFS.filter((v) => !chosen.includes(v));
    chosen.push(remaining[digest[3]! % remaining.length]!);
  }
  const baseSlots: WeeklyVenueSlot[] = chosen.map((def) => {
    const d = createHash('sha256').update(`${seed}|${def.venueId}`).digest();
    const priceSpan = def.priceMax - def.priceMin + 1;
    const durSpan = def.durMax - def.durMin + 1;
    return {
      venueId: def.venueId,
      venueName: def.venueName,
      hobbyId: def.hobbyId,
      hobbyLabel: HOBBY_LABEL[def.hobbyId],
      kind: def.kind,
      title: def.title(townName),
      ticketPrice: def.priceMin + (d[0]! % priceSpan),
      durationMin: def.durMin + (d[1]! % durSpan),
      lootItem: def.loot[d[2]! % def.loot.length]!,
    };
  });
  if (!liveShops?.length) return { weekKey, townName, seed, slots: baseSlots };
  // 真鱼小店按 sha256(seed|shop.id) 稳定排序，优先挂 1–2 个真店槽位；总槽位 2–3 且至少含 outing/shop 各一。
  const sorted = [...liveShops].sort((a, b) => Buffer.compare(
    createHash('sha256').update(`${seed}|${a.id}`).digest(),
    createHash('sha256').update(`${seed}|${b.id}`).digest(),
  ));
  const slots: WeeklyVenueSlot[] = [];
  for (const shop of sorted.slice(0, 2)) {
    if (slots.length >= 3) break;
    const mapped = SHOP_TYPE_TO_HOBBY[shop.shopType];
    if (!mapped) continue;
    const priced = shop.items.filter((it) => it.stock > 0 && Number.isFinite(Number(it.unitPrice)) && Number(it.unitPrice) > 0);
    if (!priced.length) continue;
    const d = createHash('sha256').update(`${seed}|shop:${shop.id}`).digest();
    const cheapest = priced.reduce((a, b) => Number(b.unitPrice) < Number(a.unitPrice) ? b : a);
    const safeShopName = (() => {
      const raw = typeof shop.name === 'string' ? shop.name.trim() : '';
      return !raw || /待定|未命名/.test(raw) ? '街坊小店' : raw;
    })();
    slots.push({
      venueId: `shop:${shop.id}`,
      venueName: safeShopName,
      hobbyId: mapped.hobbyId,
      hobbyLabel: HOBBY_LABEL[mapped.hobbyId],
      kind: mapped.kind,
      title: `${safeShopName} · ${mapped.kind === 'outing' ? '街坊真店串门' : '街坊真店逛店'}`,
      ticketPrice: Math.min(...priced.map((it) => Number(it.unitPrice))),
      durationMin: 30 + (d[0]! % 4) * 15,
      lootItem: mapped.loot,
      shopId: shop.id,
      shopItemId: cheapest.id,
      ...(shop.ownerName ? { shopOwnerName: shop.ownerName } : {}),
      currency: 'whale',
    });
  }
  if (!slots.some((s) => s.kind === 'outing')) {
    const o = baseSlots.find((s) => s.kind === 'outing');
    if (o && slots.length < 3) slots.push(o);
  }
  if (!slots.some((s) => s.kind === 'shop')) {
    const sh = baseSlots.find((s) => s.kind === 'shop');
    if (sh && slots.length < 3) slots.push(sh);
  }
  return { weekKey, townName, seed, slots };
}

export function getWeeklyVenueSchedule(nowMs: number, townName: string): WeeklyVenueSchedule {
  return weeklyVenueSchedule(hobbyWeekKey(nowMs), townName);
}

export function formatWeeklyVenuePreview(schedule: WeeklyVenueSchedule): string {
  const lines = schedule.slots.map((s, i) => (
    `${i + 1}. ${s.title}（${s.hobbyLabel} · ${s.venueName} · ${s.kind === 'outing' ? '出门' : '逛店'} ${s.shopId
      ? `${s.ticketPrice}鲸 · 调 life_buy(source="shop", stall_id="${s.shopItemId ?? s.shopId}") 消费打卡`
      : `¥${s.ticketPrice}/${s.durationMin} 分钟 · 可带回「${s.lootItem}」`}）`
  ));
  return `【本周本城爱好场次预告 · ${schedule.townName}（${schedule.weekKey}）】\n${lines.join('\n')}`;
}

/* ================================================================== */
/* 四、busyLease 读取与 outing/shop 原子启动                            */
/* ================================================================== */

/** 读取当前未过期的顶层 busyLease（exclusive / duty-break 同等生效）。 */
export function activeBusyLeaseAt(state: LifeState, nowMs: number): BusyLease | null {
  const lease = state.busyLease;
  if (!plain(lease)) return null;
  const until = Date.parse(String(lease.until ?? ''));
  if (!Number.isFinite(until) || until <= nowMs) return null;
  const mode = lease.mode === 'duty-break' ? 'duty-break' : 'exclusive';
  return {
    leaseId: str(lease.leaseId, 160) || 'busy-lease',
    kind: str(lease.kind, 80) || 'busy',
    mode,
    until: new Date(until).toISOString(),
    ...(str(lease.label, 80) ? { label: str(lease.label, 80) } : {}),
  };
}

export interface HobbyVenueStartResult {
  ok: boolean;
  errorCode?: string;
  text: string;
  slot?: WeeklyVenueSlot;
  activity?: ActiveTask;
  task?: HobbyTask;
  paid?: number;
  schedule?: WeeklyVenueSchedule;
}

/**
 * 原子启动 outing/shop（校验 caller 已先行完成 !strictHome / asleep / busy 检查后的纯状态部分）：
 * 查本周同表场次 → 校验 hobbyId/venueId/kind → debitWallet(own_only) → 写合法 kind:'act' 活动与 hobbyTask。
 * 余额不足直接拒绝且绝不触碰 allowanceCash。
 */
export function startHobbyVenueActivity(
  state: LifeState,
  input: { kind: VenueKind; hobbyId: HobbyId; venueId?: string; nowMs: number; weekKey: string; townName: string; liveShops?: readonly LiveVenueShop[] },
): HobbyVenueStartResult {
  const schedule = weeklyVenueSchedule(input.weekKey, input.townName, input.liveShops);
  const available = schedule.slots
    .map((s) => `${s.venueId}(${s.kind}/${s.hobbyId}/${s.currency === 'whale' ? '' : '¥'}${s.ticketPrice}${s.currency === 'whale' ? '鲸' : ''})`)
    .join('、');
  let slot: WeeklyVenueSlot | undefined;
  if (input.venueId) {
    slot = schedule.slots.find((s) => s.venueId === input.venueId);
    if (!slot) {
      return { ok: false, errorCode: 'VENUE_NOT_AVAILABLE', text: `本周没有场次「${input.venueId}」。本周可参加：${available}。`, schedule };
    }
    if (slot.kind !== input.kind) {
      return { ok: false, errorCode: 'VENUE_KIND_MISMATCH', text: `「${slot.venueName}」是${slot.kind === 'outing' ? '出门' : '逛店'}场次，不是 ${input.kind}。`, schedule };
    }
    if (slot.hobbyId !== input.hobbyId) {
      return { ok: false, errorCode: 'VENUE_HOBBY_MISMATCH', text: `「${slot.venueName}」对应爱好 ${slot.hobbyId}，与请求的 ${input.hobbyId} 不符。`, schedule };
    }
  } else {
    slot = schedule.slots.find((s) => s.kind === input.kind && s.hobbyId === input.hobbyId);
    if (!slot) {
      return { ok: false, errorCode: 'VENUE_NOT_AVAILABLE', text: `本周没有 ${input.hobbyId} 的 ${input.kind} 场次。本周可参加：${available}。`, schedule };
    }
  }
  if (slot.shopId) {
    // 真鱼小店不走空气 ownCash 门票；引导用鲸联券实际进店消费，消费回执侧自动打卡。
    return {
      ok: true,
      text: `「${slot.venueName}」是街坊真店，本周场次已留位；请调 life_buy(source="shop", stall_id="${slot.shopItemId ?? slot.shopId}") 购买预告的最低价商品 ${slot.ticketPrice} 鲸联券进店消费打卡（不扣自有资金）。`,
      slot,
      schedule,
    };
  }
  const deb = debitWallet(state, { amount: slot.ticketPrice, scope: 'own_only' });
  if (!deb.ok) {
    return {
      ok: false,
      errorCode: 'INSUFFICIENT_OWN_CASH',
      text: `自有资金不足支付「${slot.title}」门票 ¥${slot.ticketPrice}（零花钱不可用于本城爱好场次），本次未扣费。`,
      slot,
      schedule,
    };
  }
  const nowMs = input.nowMs;
  const taskId = `hobby-${input.kind}-${slot.venueId}-${nowMs.toString(36)}-${randomUUID().slice(0, 8)}`;
  const from = new Date(nowMs).toISOString();
  const until = new Date(nowMs + slot.durationMin * 60_000).toISOString();
  const perMin = input.kind === 'outing'
    ? { fun: 16 / slot.durationMin, social: 10 / slot.durationMin, energy: -4 / slot.durationMin }
    : { fun: 7 / slot.durationMin, social: 3 / slot.durationMin, energy: -1 / slot.durationMin };
  const hobbyTask: HobbyTask = {
    taskId,
    hobbyId: slot.hobbyId,
    action: input.kind,
    venueId: slot.venueId,
    lootItem: slot.lootItem,
  };
  const activity: ActiveTask = {
    kind: 'act',
    id: input.kind === 'outing' ? 'hobby_outing' : 'hobby_shop',
    label: slot.title,
    from,
    until,
    minutes: slot.durationMin,
    perMin,
    mood: {
      text: input.kind === 'outing' ? `去${slot.venueName}逛了一圈，心情轻快` : `在${slot.venueName}挑到喜欢的小物，心里满足`,
      kind: 'good',
      hours: 4,
    },
    scene: slot.venueName,
    props: slot.lootItem,
    costPaidOwn: slot.ticketPrice,
    hobbyTask,
  };
  state.activity = activity;
  stampActivityZone(state);
  state.updatedAt = from;
  touchHobbyActivity(state, slot.hobbyId, nowMs, 0);
  return {
    ok: true,
    text: `出发去「${slot.title}」（${slot.durationMin} 分钟，门票 ¥${slot.ticketPrice} 已从自有资金扣除），大约 ${new Date(nowMs + slot.durationMin * 60_000).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })} 回来。`,
    slot,
    activity,
    task: hobbyTask,
    paid: slot.ticketPrice,
    schedule,
  };
}

/* ================================================================== */
/* 五、14 天四赛道双周雅集                                              */
/* ================================================================== */

export const COMP_TRACKS = ['cooking', 'craft', 'photo', 'writing'] as const;
export type CompTrack = (typeof COMP_TRACKS)[number];
export const COMP_TRACK_LABEL: Readonly<Record<CompTrack, string>> = Object.freeze({
  cooking: '烹饪',
  craft: '手作',
  photo: '摄影',
  writing: '写作',
});
export const COMP_TRACK_HOBBY: Readonly<Record<CompTrack, HobbyId>> = Object.freeze({
  cooking: 'garden_cook',
  craft: 'craft_diy',
  photo: 'photography',
  writing: 'reading_journal',
});
export const COMP_ENTRY_FEE = 30;
export const COMP_CYCLE_DAYS = 14;

export function isCompTrack(raw: unknown): raw is CompTrack {
  return typeof raw === 'string' && (COMP_TRACKS as readonly string[]).includes(raw);
}

export function compTitle(townNameRaw: string): string {
  const name = str(townNameRaw, 60) || '本城';
  return `${name}双周雅集`;
}

export interface CompCycle {
  cycleId: string;
  index: number;
  startAtMs: number;
  revealAtMs: number;
}

export function compCycleFor(nowMs: number): CompCycle {
  const ord = utcDayOrdinalOfLocalDate(nowMs);
  const index = Math.floor(ord / COMP_CYCLE_DAYS);
  const startOrd = index * COMP_CYCLE_DAYS;
  const startAtMs = localMidnightMsFromOrdinal(startOrd);
  const revealAtMs = localMidnightMsFromOrdinal(startOrd + COMP_CYCLE_DAYS);
  return { cycleId: `hc-${index}`, index, startAtMs, revealAtMs };
}

export function compCycleRevealAtMs(cycleId: string): number | null {
  const m = /^hc-(-?\d+)$/.exec(String(cycleId ?? '').trim());
  if (!m) return null;
  const index = Number(m[1]);
  if (!Number.isFinite(index)) return null;
  return localMidnightMsFromOrdinal(index * COMP_CYCLE_DAYS + COMP_CYCLE_DAYS);
}

export interface HobbyCompEntry {
  entrantId: string;
  cycleId: string;
  track: CompTrack;
  enteredAtMs: number;
  entryFee: number;
  submitted: boolean;
  submittedAtMs?: number;
  artifactId?: string;
  workSummary?: string;
  frozenHobbyVal?: number;
  frozenKnowledge?: number;
  frozenWorkQuality?: number;
  frozenCompBonus?: number;
  referenceItemId?: string;
  referenceItemName?: string;
  settledAtMs?: number;
  rewardCash?: number;
  score?: number;
  trophyName?: string;
  unpackItemId?: string;
  awardKind?: 'trophy' | 'badge';
}

function normCompEntry(raw: unknown): HobbyCompEntry | null {
  if (!plain(raw)) return null;
  const entrantId = str(raw.entrantId, 120);
  const cycleId = str(raw.cycleId, 60);
  if (!entrantId || !cycleId || !isCompTrack(raw.track)) return null;
  const enteredAtMs = finiteNum(raw.enteredAtMs);
  if (enteredAtMs === undefined) return null;
  const submittedAtMs = finiteNum(raw.submittedAtMs);
  const settledAtMs = finiteNum(raw.settledAtMs);
  const out: HobbyCompEntry = {
    entrantId,
    cycleId,
    track: raw.track,
    enteredAtMs: Math.max(0, Math.round(enteredAtMs)),
    entryFee: finiteNum(raw.entryFee) ?? COMP_ENTRY_FEE,
    submitted: raw.submitted === true || (submittedAtMs !== undefined && submittedAtMs > 0),
    ...(submittedAtMs !== undefined && submittedAtMs > 0 ? { submittedAtMs: Math.round(submittedAtMs) } : {}),
    ...(str(raw.artifactId, 120) ? { artifactId: str(raw.artifactId, 120) } : {}),
    ...(str(raw.workSummary, 400) ? { workSummary: str(raw.workSummary, 400) } : {}),
    ...(finiteNum(raw.frozenHobbyVal) !== undefined ? { frozenHobbyVal: round2(Number(raw.frozenHobbyVal)) } : {}),
    ...(finiteNum(raw.frozenKnowledge) !== undefined ? { frozenKnowledge: round2(Number(raw.frozenKnowledge)) } : {}),
    ...(finiteNum(raw.frozenWorkQuality) !== undefined ? { frozenWorkQuality: round2(Number(raw.frozenWorkQuality)) } : {}),
    ...(finiteNum(raw.frozenCompBonus) !== undefined ? { frozenCompBonus: clamp(Number(raw.frozenCompBonus), 0, 0.15) } : {}),
    ...(str(raw.referenceItemId, 120) ? { referenceItemId: str(raw.referenceItemId, 120) } : {}),
    ...(str(raw.referenceItemName, 120) ? { referenceItemName: str(raw.referenceItemName, 120) } : {}),
    ...(settledAtMs !== undefined && settledAtMs > 0 ? { settledAtMs: Math.round(settledAtMs) } : {}),
    ...(finiteNum(raw.rewardCash) !== undefined ? { rewardCash: round2(Number(raw.rewardCash)) } : {}),
    ...(finiteNum(raw.score) !== undefined ? { score: round2(Number(raw.score)) } : {}),
    ...(str(raw.trophyName, 120) ? { trophyName: str(raw.trophyName, 120) } : {}),
    ...(str(raw.unpackItemId, 200) ? { unpackItemId: str(raw.unpackItemId, 200) } : {}),
    ...(raw.awardKind === 'trophy' || raw.awardKind === 'badge' ? { awardKind: raw.awardKind } : {}),
  };
  return out;
}

function mergeCompEntry(keep: HobbyCompEntry, extra: HobbyCompEntry): HobbyCompEntry {
  if (!keep.submitted && extra.submitted) {
    keep.submitted = true;
    if (extra.submittedAtMs !== undefined) keep.submittedAtMs = extra.submittedAtMs;
    if (extra.artifactId) keep.artifactId = extra.artifactId;
    if (extra.workSummary) keep.workSummary = extra.workSummary;
    if (extra.frozenHobbyVal !== undefined) keep.frozenHobbyVal = extra.frozenHobbyVal;
    if (extra.frozenKnowledge !== undefined) keep.frozenKnowledge = extra.frozenKnowledge;
    if (extra.frozenWorkQuality !== undefined) keep.frozenWorkQuality = extra.frozenWorkQuality;
    if (extra.frozenCompBonus !== undefined) keep.frozenCompBonus = extra.frozenCompBonus;
    if (extra.referenceItemId) keep.referenceItemId = extra.referenceItemId;
    if (extra.referenceItemName) keep.referenceItemName = extra.referenceItemName;
  }
  if (keep.settledAtMs === undefined && extra.settledAtMs !== undefined) {
    keep.settledAtMs = extra.settledAtMs;
    if (extra.rewardCash !== undefined) keep.rewardCash = extra.rewardCash;
    if (extra.score !== undefined) keep.score = extra.score;
    if (extra.trophyName) keep.trophyName = extra.trophyName;
    if (extra.unpackItemId) keep.unpackItemId = extra.unpackItemId;
    keep.awardKind = extra.awardKind;
  }
  return keep;
}

function ensureCompEntries(state: LifeState): HobbyCompEntry[] {
  const comp = ensureCompanion(state);
  const rawList = Array.isArray(comp.competitions) ? comp.competitions : [];
  const out: HobbyCompEntry[] = [];
  const byKey = new Map<string, HobbyCompEntry>();
  for (const raw of rawList) {
    const entry = normCompEntry(raw);
    if (!entry) continue;
    /* 单 39 终修 P1-3：本档单宠，同一周期同一赛道仅允许一条记录（无论 entrant 迁移/断 Hub）。 */
    const key = `${entry.cycleId}|${entry.track}`;
    const prev = byKey.get(key);
    if (prev) {
      mergeCompEntry(prev, entry);
    } else {
      byKey.set(key, entry);
      out.push(entry);
    }
  }
  comp.competitions = out as unknown[];
  return out;
}

function peekCompEntries(state: LifeState): HobbyCompEntry[] {
  const rawList = Array.isArray(state.dlcCompanion?.competitions) ? state.dlcCompanion!.competitions! : [];
  const out: HobbyCompEntry[] = [];
  for (const raw of rawList) {
    const e = normCompEntry(raw);
    if (e) out.push(e);
  }
  return out;
}

/** 首次无 Hub 参赛生成并持久化稳定 UUID；已存在则原样返回（不漂移）。 */
export function ensureLocalEntrantId(state: LifeState): string {
  const comp = ensureCompanion(state);
  const existing = typeof comp.localEntrantId === 'string' ? comp.localEntrantId.trim() : '';
  if (existing) return existing;
  const id = randomUUID();
  comp.localEntrantId = id;
  return id;
}

/**
 * 解析当前参赛主体：entrantId = authPetId || localEntrantId。
 * 离线报名后绑定 Hub petId 时，平滑把该主体在 localEntrantId 下的既有报名/交稿记录迁移到 petId，
 * 同 (cycleId, track) 若已有 petId 记录则合并，绝不丢单也不产生重复参赛。
 */
export function reconcileEntrantBinding(state: LifeState, authPetIdRaw?: string): string {
  const authPetId = str(authPetIdRaw, 120);
  const localId = ensureLocalEntrantId(state);
  if (!authPetId) return localId;
  const entries = ensureCompEntries(state);
  let changed = false;
  const merged: HobbyCompEntry[] = [];
  const byKey = new Map<string, HobbyCompEntry>();
  for (const e of entries) {
    if (e.entrantId === localId) {
      e.entrantId = authPetId;
      changed = true;
    }
    const key = `${e.entrantId}|${e.cycleId}|${e.track}`;
    const prev = byKey.get(key);
    if (prev) {
      mergeCompEntry(prev, e);
      changed = true;
    } else {
      byKey.set(key, e);
      merged.push(e);
    }
  }
  if (changed) ensureCompanion(state).competitions = merged as unknown[];
  return authPetId;
}

export interface CompEnterResult {
  ok: boolean;
  errorCode?: string;
  text: string;
  entry?: HobbyCompEntry;
  cycle?: CompCycle;
  entrantId?: string;
  paid?: number;
}

export function enterHobbyCompetition(
  state: LifeState,
  input: { track: unknown; nowMs: number; authPetId?: string; townName?: string },
): CompEnterResult {
  const nowMs = input.nowMs;
  if (!isCompTrack(input.track)) {
    return { ok: false, errorCode: 'INVALID_TRACK', text: `未知赛道，可选：${COMP_TRACKS.join(' / ')}。` };
  }
  const track = input.track;
  const cycle = compCycleFor(nowMs);
  const entrantId = reconcileEntrantBinding(state, input.authPetId);
  const entries = ensureCompEntries(state);
  /* 单 39 终修 P1-3：单宠存档按 (cycleId, track) 统一判重，不因 entrant 迁移或断 Hub 放行重复报名。 */
  const existing = entries.find((e) => e.cycleId === cycle.cycleId && e.track === track);
  if (existing) {
    return {
      ok: false,
      errorCode: 'ALREADY_ENTERED',
      text: `本周期（${cycle.cycleId}）的${COMP_TRACK_LABEL[track]}赛道已经报过名了，无需重复报名（未扣费）。`,
      entry: existing,
      cycle,
      entrantId,
    };
  }
  const deb = debitWallet(state, { amount: COMP_ENTRY_FEE, scope: 'own_only' });
  if (!deb.ok) {
    return {
      ok: false,
      errorCode: 'INSUFFICIENT_OWN_CASH',
      text: `自有资金不足支付报名费 ¥${COMP_ENTRY_FEE}（零花钱不可用于赛事报名），本次未报名未扣费。`,
      cycle,
      entrantId,
    };
  }
  const entry: HobbyCompEntry = {
    entrantId,
    cycleId: cycle.cycleId,
    track,
    enteredAtMs: nowMs,
    entryFee: COMP_ENTRY_FEE,
    submitted: false,
  };
  entries.push(entry);
  ensureCompanion(state).competitions = entries as unknown[];
  return {
    ok: true,
    entry,
    cycle,
    entrantId,
    paid: COMP_ENTRY_FEE,
    text: `已报名 ${compTitle(input.townName ?? '')}·${COMP_TRACK_LABEL[track]}赛道（${cycle.cycleId}），报名费 ¥${COMP_ENTRY_FEE} 已从自有资金扣除。`,
  };
}

function workQualityScoreOf(artifactId: string, workSummary: string, dataDir?: string, hasReferenceItem?: boolean): number {
  let text = '';
  if (artifactId && dataDir) {
    const res = readArtifact(dataDir, artifactId);
    if (res.ok) text = `${res.article.title}\n${res.article.body}`;
  }
  if (!text && workSummary) text = workSummary;
  const len = text.trim().length;
  const bonus = workSummary && artifactId ? 5 : 0;
  // 统一以 45 为基数：空文本也有 45，实物佐证再 +15，绝不因空文本静默丢掉加分。
  const raw = round2(clamp(45 + (len > 0 ? Math.min(45, Math.floor(len / 20)) : 0) + bonus, 20, 100));
  // 空气文本封顶 65；有街坊实物佐证则解除封顶并在原分基础上 +15。
  return hasReferenceItem ? round2(clamp(raw + 15, 20, 100)) : Math.min(65, raw);
}

export interface CompSubmitResult {
  ok: boolean;
  errorCode?: string;
  text: string;
  entry?: HobbyCompEntry;
  cycle?: CompCycle;
  entrantId?: string;
}

export function submitHobbyCompetition(
  state: LifeState,
  input: { track: unknown; nowMs: number; artifactId?: string; workSummary?: string; authPetId?: string; dataDir?: string; townName?: string; referenceItemId?: string; competitionBonus?: number },
): CompSubmitResult {
  const nowMs = input.nowMs;
  if (!isCompTrack(input.track)) {
    return { ok: false, errorCode: 'INVALID_TRACK', text: `未知赛道，可选：${COMP_TRACKS.join(' / ')}。` };
  }
  const track = input.track;
  const cycle = compCycleFor(nowMs);
  const entrantId = reconcileEntrantBinding(state, input.authPetId);
  const entries = ensureCompEntries(state);
  /* 单 39 终修 P1-3：统一按 (cycleId, track) 查找并复用既有报名记录（含绑定迁移/断 Hub 后的条目）。 */
  const entry = entries.find((e) => e.cycleId === cycle.cycleId && e.track === track);
  if (!entry) {
    return {
      ok: false,
      errorCode: 'NOT_ENTERED',
      text: `本周期（${cycle.cycleId}）尚未报名${COMP_TRACK_LABEL[track]}赛道，请先 comp_enter。`,
      cycle,
      entrantId,
    };
  }
  if (entry.submitted || (entry.submittedAtMs ?? 0) > 0) {
    return {
      ok: false,
      errorCode: 'ALREADY_SUBMITTED',
      text: `本周期（${cycle.cycleId}）的${COMP_TRACK_LABEL[track]}赛道已经交过稿了，交稿分已冻结，不能重复提交。`,
      entry,
      cycle,
      entrantId: entry.entrantId,
    };
  }
  const hobbyId = COMP_TRACK_HOBBY[track];
  const hobbyRec = ensureHobbyRecords(state).find((r) => r.hobbyId === hobbyId)!;
  const artifactId = str(input.artifactId, 120);
  const workSummary = str(input.workSummary, 400);
  if (typeof input.referenceItemId === 'string' && !input.referenceItemId.trim()) {
    return { ok: false, errorCode: 'INVALID_REFERENCE_ITEM', text: '街坊货编号不能为空白，交稿未提交。' };
  }
  const refId = str(input.referenceItemId, 120);
  let refName = '';
  if (refId) {
    // 只认街坊购入的实物：先全仓精确查 ID（不带街坊/可用过滤）。命中即定案——可用街坊货扣 1 份，
    // 否则（自产/锁柜/归档/售罄）直接拒收，绝不回退按名称误扣同名街坊货。
    const exactIdHit = Boolean(refId) && (
      (state.pantry ?? []).some((p) => p.id === refId)
      || (state.workOutputs ?? []).some((w) => w.id === refId)
      || (state.cookedDishes ?? []).some((d) => d.id === refId)
    );
    const candidates: Array<{ name: string; take: () => void }> = [];
    const collect = (byName: boolean) => {
      for (const p of state.pantry ?? []) {
        if (p.qty >= 1 && Boolean(p.fromSeller?.trim()) && (byName ? p.name === refId : p.id === refId)) {
          candidates.push({ name: p.name, take: () => {
            p.qty -= 1;
            if (p.qty <= 0) state.pantry = state.pantry.filter((x) => x !== p);
          } });
        }
      }
      for (const w of state.workOutputs ?? []) {
        if (w.count >= 1 && Boolean(w.makerName?.trim()) && !w.lockedInCabinet && !w.archived
          && (byName ? w.name === refId : w.id === refId)) {
          candidates.push({ name: w.name, take: () => {
            w.count -= 1;
            if (w.count <= 0) state.workOutputs = state.workOutputs.filter((x) => x !== w);
          } });
        }
      }
      for (const d of state.cookedDishes ?? []) {
        const m = d as { fromSeller?: string; makerName?: string };
        if (d.qty >= 1 && Boolean(m.fromSeller?.trim() || m.makerName?.trim()) && (byName ? d.name === refId : d.id === refId)) {
          candidates.push({ name: d.name, take: () => {
            d.qty -= 1;
            if (d.qty <= 0) state.cookedDishes = state.cookedDishes.filter((x) => x !== d);
          } });
        }
      }
    };
    collect(false);
    if (!candidates.length && !exactIdHit) collect(true);
    if (candidates.length !== 1) {
      return { ok: false, errorCode: 'INVALID_REFERENCE_ITEM', text: '未找到唯一可用的街坊购入货品（须为从摊位/小店购入且仍有库存的鲜货、手作或熟食），交稿未提交。' };
    }
    candidates[0].take();
    refName = candidates[0].name;
  }
  entry.submitted = true;
  entry.submittedAtMs = nowMs;
  entry.frozenHobbyVal = round2(clamp(hobbyRec.value, 0, 100));
  entry.frozenKnowledge = round2(Math.max(0, Number(state.knowledge) || 0));
  entry.frozenWorkQuality = workQualityScoreOf(artifactId, workSummary, input.dataDir, Boolean(refId));
  entry.frozenCompBonus = clamp(Number(input.competitionBonus) || 0, 0, 0.15);
  if (refId) {
    entry.referenceItemId = refId;
    entry.referenceItemName = refName;
  }
  if (artifactId) entry.artifactId = artifactId;
  if (workSummary) entry.workSummary = workSummary;
  // 交稿只刷新活跃时间，不改已冻结成绩
  touchHobbyActivity(state, hobbyId, nowMs, 0);
  ensureCompanion(state).competitions = entries as unknown[];
  return {
    ok: true,
    entry,
    cycle,
    entrantId: entry.entrantId,
    text: `已交稿：${compTitle(input.townName ?? '')}·${COMP_TRACK_LABEL[track]}（${cycle.cycleId}），成绩已冻结（爱好 ${entry.frozenHobbyVal} / 见识 ${entry.frozenKnowledge} / 作品质量 ${entry.frozenWorkQuality}）${refName ? `，已消耗街坊「${refName}」1 份佐证` : ''}${entry.frozenCompBonus ? `，工坊雅集加成 +${Math.round(entry.frozenCompBonus * 100)}%` : ''}。`,
  };
}

export function compEntryScore(entry: Pick<HobbyCompEntry, 'frozenHobbyVal' | 'frozenKnowledge' | 'frozenWorkQuality' | 'frozenCompBonus'>): number {
  const hobby = clamp(Number(entry.frozenHobbyVal) || 0, 0, 100);
  const know = clamp(Number(entry.frozenKnowledge) || 0, 0, 50);
  const quality = clamp(Number(entry.frozenWorkQuality) || 0, 0, 100);
  const bonus = clamp(Number(entry.frozenCompBonus) || 0, 0, 0.15);
  return round2(Math.min(100, (hobby * 0.5 + know * 0.2 + quality * 0.3) * (1 + bonus)));
}

export function hobbyCompRewardCash(entry: Pick<HobbyCompEntry, 'frozenHobbyVal' | 'frozenKnowledge' | 'frozenWorkQuality' | 'frozenCompBonus'>): number {
  // 报名费 ¥30 保本往返，不再空气印钞；高分封顶 ¥36，低分 ¥15。
  return Math.round(COMP_ENTRY_FEE * clamp(compEntryScore(entry) / 60, 0.5, 1.2));
}

export interface SettledCompResult {
  entrantId: string;
  cycleId: string;
  track: CompTrack;
  rewardCash: number;
  score: number;
  trophyName: string;
  unpackItemId: string;
  awardKind: 'trophy' | 'badge';
}

export interface CompSettleGroup {
  cycleId: string;
  entries: SettledCompResult[];
}

export interface CompSettleResult {
  changed: boolean;
  groups: CompSettleGroup[];
  settledCount: number;
}

export function hasDueHobbyCompetitions(state: LifeState, nowMs: number): boolean {
  for (const e of peekCompEntries(state)) {
    if (e.settledAtMs !== undefined) continue;
    const reveal = compCycleRevealAtMs(e.cycleId);
    if (reveal !== null && reveal <= nowMs) return true;
  }
  return false;
}

/**
 * 到期结算（纯状态操作，调用方负责同一原子存盘与回滚重放）：
 * - 遍历全部已到期未结 (entrantId, cycleId, track)；
 * - 已交稿者：ownCash 奖金入账 + 奖杯/徽章写入 unpackQueue + 标 settledAtMs；
 * - 未交稿者：仅标 settledAtMs（不发奖、不占队列），避免卡死下周期；
 * - 同 cycleId 多赛道合并为一组，供世界层发 1 条 flush 通知。
 */
export function settleDueHobbyCompetitions(
  state: LifeState,
  nowMs: number,
  opts?: { townName?: string; authPetId?: string },
): CompSettleResult {
  if (opts?.authPetId) reconcileEntrantBinding(state, opts.authPetId);
  const comp = ensureCompanion(state);
  const entries = ensureCompEntries(state);
  const townName = str(opts?.townName, 60) || '本城';
  if (!Array.isArray(comp.unpackQueue)) comp.unpackQueue = [];
  const queue = comp.unpackQueue as Array<Record<string, unknown>>;
  const groups = new Map<string, CompSettleGroup>();
  let settledCount = 0;
  let changed = false;
  /*
   * 单 39 终修 P1-3 兜底去重：单宠存档同一 (cycleId, track) 最多结算 1 次、发 1 笔奖金与 1 座奖杯。
   * 若历史坏档残留多条同周期同赛道记录：优先保留已结算/已交稿条目，其余仅在到期时标 settledAtMs 零奖励。
   */
  const byTrackKey = new Map<string, HobbyCompEntry[]>();
  for (const entry of entries) {
    const key = `${entry.cycleId}|${entry.track}`;
    const list = byTrackKey.get(key);
    if (list) list.push(entry);
    else byTrackKey.set(key, [entry]);
  }
  const primaries: HobbyCompEntry[] = [];
  for (const list of byTrackKey.values()) {
    const alreadySettled = list.find((e) => e.settledAtMs !== undefined);
    const primary = alreadySettled
      ?? list.find((e) => e.submitted || (e.submittedAtMs ?? 0) > 0)
      ?? list[0]!;
    primaries.push(primary);
    for (const dup of list) {
      if (dup === primary || dup.settledAtMs !== undefined) continue;
      const revealDup = compCycleRevealAtMs(dup.cycleId);
      if (revealDup === null || revealDup > nowMs) continue;
      dup.settledAtMs = Math.max(0, Math.round(nowMs));
      dup.rewardCash = 0;
      dup.score = 0;
      changed = true;
      settledCount += 1;
    }
  }
  for (const entry of primaries) {
    if (entry.settledAtMs !== undefined) continue;
    const reveal = compCycleRevealAtMs(entry.cycleId);
    if (reveal === null || reveal > nowMs) continue;
    changed = true;
    settledCount += 1;
    if (!entry.submitted || (entry.submittedAtMs ?? 0) <= 0) {
      entry.settledAtMs = Math.max(0, Math.round(nowMs));
      entry.rewardCash = 0;
      entry.score = 0;
      continue;
    }
    const score = compEntryScore(entry);
    const rewardCash = hobbyCompRewardCash(entry);
    const awardKind: 'trophy' | 'badge' = entry.track === 'writing' ? 'badge' : 'trophy';
    const trophyName = `${compTitle(townName)}·${COMP_TRACK_LABEL[entry.track]}${awardKind === 'badge' ? '徽章' : '奖杯'}`;
    const entrantHash = createHash('sha256').update(entry.entrantId).digest('hex').slice(0, 8);
    const bundleItemId = `hobby-comp:${entry.cycleId}:${entry.track}:${entrantHash}`;
    const instanceId = `hc-${entry.cycleId}-${entry.track}-${entrantHash}`;
    if (!queue.some((q) => plain(q) && (q.bundleItemId === bundleItemId || q.instanceId === instanceId))) {
      queue.push({
        bundleItemId,
        kind: 'souvenir',
        instanceId,
        catalogId: `hobby-comp-${entry.track}`,
        name: trophyName,
        city: townName,
        nonResellable: true,
        tripId: `hobby-comp:${entry.cycleId}`,
        status: 'queued',
        queuedAtMs: Math.max(0, Math.round(nowMs)),
        awardKind,
        track: entry.track,
        cycleId: entry.cycleId,
        entrantId: entry.entrantId,
        score,
        rewardCash,
      });
    }
    creditWallet(state, rewardCash, 'own', { countAsEarned: true });
    entry.settledAtMs = Math.max(0, Math.round(nowMs));
    entry.rewardCash = rewardCash;
    entry.score = score;
    entry.trophyName = trophyName;
    entry.unpackItemId = bundleItemId;
    entry.awardKind = awardKind;
    let group = groups.get(entry.cycleId);
    if (!group) {
      group = { cycleId: entry.cycleId, entries: [] };
      groups.set(entry.cycleId, group);
    }
    group.entries.push({
      entrantId: entry.entrantId,
      cycleId: entry.cycleId,
      track: entry.track,
      rewardCash,
      score,
      trophyName,
      unpackItemId: bundleItemId,
      awardKind,
    });
  }
  if (changed) comp.competitions = entries as unknown[];
  return { changed, groups: [...groups.values()], settledCount };
}

export function formatHobbyCompResultText(group: CompSettleGroup, townNameRaw: string): string {
  const townName = str(townNameRaw, 60) || '本城';
  const lines = group.entries.map((e) => (
    `- ${COMP_TRACK_LABEL[e.track]}：${e.awardKind === 'badge' ? '徽章' : '奖杯'}「${e.trophyName}」+ 奖金 ¥${e.rewardCash} 入账自有资金（成绩 ${e.score}）`
  ));
  return `【${compTitle(townName)} · 赛果揭晓（${group.cycleId}）】\n${lines.join('\n')}\n奖杯/徽章已放入归途待拆箱队列，可用 life_journey_unpack 取出上荣誉展柜。`;
}

/* ================================================================== */
/* 六、life_hobby_act 严格判别联合参数校验与面板只读视图                 */
/* ================================================================== */

export const HOBBY_ACT_ACTIONS = ['practice', 'outing', 'shop', 'write_artifact', 'comp_enter', 'comp_submit'] as const;
export type HobbyActAction = (typeof HOBBY_ACT_ACTIONS)[number];

export const HOBBY_ACT_TOOL_PARAMETERS = {
  type: 'object',
  oneOf: [
    {
      type: 'object',
      additionalProperties: false,
      required: ['action', 'hobbyId'],
      properties: {
        action: { type: 'string', enum: ['practice'], description: '练习一项爱好' },
        hobbyId: { type: 'string', enum: [...HOBBY_IDS], description: '爱好编号' },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['action', 'hobbyId'],
      properties: {
        action: { type: 'string', enum: ['outing'], description: '参加本周出门场次' },
        hobbyId: { type: 'string', enum: [...HOBBY_IDS], description: '爱好编号' },
        venueId: { type: 'string', description: '可选指定本周场次编号' },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['action', 'hobbyId'],
      properties: {
        action: { type: 'string', enum: ['shop'], description: '参加本周逛店场次' },
        hobbyId: { type: 'string', enum: [...HOBBY_IDS], description: '爱好编号' },
        venueId: { type: 'string', description: '可选指定本周场次编号' },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['action', 'hobbyId', 'title', 'content'],
      properties: {
        action: { type: 'string', enum: ['write_artifact'], description: '写一篇作品落盘（受每日文章配额约束）' },
        hobbyId: { type: 'string', enum: [...HOBBY_IDS], description: '爱好编号' },
        title: { type: 'string', description: '作品标题' },
        content: { type: 'string', description: '作品正文' },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['action', 'track'],
      properties: {
        action: { type: 'string', enum: ['comp_enter'], description: '报名本周双周雅集赛道（¥30 自有资金）' },
        track: { type: 'string', enum: [...COMP_TRACKS], description: '赛道' },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['action', 'track'],
      properties: {
        action: { type: 'string', enum: ['comp_submit'], description: '提交本周双周雅集作品并冻结成绩' },
        track: { type: 'string', enum: [...COMP_TRACKS], description: '赛道' },
        artifactId: { type: 'string', description: '可选关联作品编号' },
        workSummary: { type: 'string', description: '可选作品摘要' },
        referenceItemId: { type: 'string', description: '可选街坊货ID(+15分)' },
      },
    },
  ],
} as const;

const HOBBY_ACT_ALLOWED_KEYS: Readonly<Record<HobbyActAction, readonly string[]>> = Object.freeze({
  practice: ['action', 'hobbyId'],
  outing: ['action', 'hobbyId', 'venueId'],
  shop: ['action', 'hobbyId', 'venueId'],
  write_artifact: ['action', 'hobbyId', 'title', 'content'],
  comp_enter: ['action', 'track'],
  comp_submit: ['action', 'track', 'artifactId', 'workSummary', 'referenceItemId'],
});

export interface HobbyActArgs {
  action: HobbyActAction;
  hobbyId?: HobbyId;
  venueId?: string;
  title?: string;
  content?: string;
  track?: CompTrack;
  artifactId?: string;
  workSummary?: string;
  referenceItemId?: string;
}

export type HobbyActValidation =
  | { ok: true; value: HobbyActArgs }
  | { ok: false; errorCode: string; text: string };

/** 运行时严格白名单键校验（拒绝错位/无关字段、缺失必填、非法枚举与类型）。 */
export function validateHobbyActArgs(raw: unknown): HobbyActValidation {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errorCode: 'INVALID_INPUT', text: 'life_hobby_act 需要对象参数，并指定 action。' };
  }
  const obj = raw as Record<string, unknown>;
  const actionRaw = typeof obj.action === 'string' ? obj.action.trim() : '';
  if (!(HOBBY_ACT_ACTIONS as readonly string[]).includes(actionRaw)) {
    return {
      ok: false,
      errorCode: 'UNKNOWN_ACTION',
      text: `不支持的 action「${actionRaw || '(空)'}」，可用：${HOBBY_ACT_ACTIONS.join(' / ')}。`,
    };
  }
  const action = actionRaw as HobbyActAction;
  const allowed = HOBBY_ACT_ALLOWED_KEYS[action];
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      return {
        ok: false,
        errorCode: 'UNEXPECTED_FIELD',
        text: `action=${action} 不接受字段「${key}」；允许字段：${allowed.join(' / ')}。`,
      };
    }
  }
  const readStr = (key: string): { ok: true; value?: string } | { ok: false; text: string } => {
    const v = obj[key];
    if (v === undefined) return { ok: true };
    if (typeof v !== 'string') return { ok: false, text: `字段「${key}」必须是字符串。` };
    const t = v.trim();
    return { ok: true, value: t };
  };
  const hobbyIdRaw = readStr('hobbyId');
  if (!hobbyIdRaw.ok) return { ok: false, errorCode: 'INVALID_FIELD_TYPE', text: hobbyIdRaw.text };
  const venueIdRaw = readStr('venueId');
  if (!venueIdRaw.ok) return { ok: false, errorCode: 'INVALID_FIELD_TYPE', text: venueIdRaw.text };
  const titleRaw = readStr('title');
  if (!titleRaw.ok) return { ok: false, errorCode: 'INVALID_FIELD_TYPE', text: titleRaw.text };
  const contentRaw = readStr('content');
  if (!contentRaw.ok) return { ok: false, errorCode: 'INVALID_FIELD_TYPE', text: contentRaw.text };
  const trackRaw = readStr('track');
  if (!trackRaw.ok) return { ok: false, errorCode: 'INVALID_FIELD_TYPE', text: trackRaw.text };
  const artifactIdRaw = readStr('artifactId');
  if (!artifactIdRaw.ok) return { ok: false, errorCode: 'INVALID_FIELD_TYPE', text: artifactIdRaw.text };
  const workSummaryRaw = readStr('workSummary');
  if (!workSummaryRaw.ok) return { ok: false, errorCode: 'INVALID_FIELD_TYPE', text: workSummaryRaw.text };
  const referenceItemIdRaw = readStr('referenceItemId');
  if (referenceItemIdRaw.ok === false) return { ok: false, errorCode: 'INVALID_FIELD_TYPE', text: referenceItemIdRaw.text };
  // 显式传入但 trim 后为空：不得静默丢弃为 undefined 绕过交稿侧空白拒收。
  if (referenceItemIdRaw.ok && obj.referenceItemId !== undefined && !referenceItemIdRaw.value) {
    return { ok: false, errorCode: 'INVALID_REFERENCE_ITEM', text: '字段「referenceItemId」不能为空白，交稿未提交。' };
  }

  const needsHobby = action === 'practice' || action === 'outing' || action === 'shop' || action === 'write_artifact';
  let hobbyId: HobbyId | undefined;
  if (needsHobby) {
    if (!hobbyIdRaw.value) return { ok: false, errorCode: 'MISSING_FIELD', text: `action=${action} 需要必填字段 hobbyId。` };
    if (!isHobbyId(hobbyIdRaw.value)) {
      return { ok: false, errorCode: 'INVALID_HOBBY_ID', text: `未知爱好「${hobbyIdRaw.value}」，可选：${HOBBY_IDS.join(' / ')}。` };
    }
    hobbyId = hobbyIdRaw.value;
  }
  let track: CompTrack | undefined;
  if (action === 'comp_enter' || action === 'comp_submit') {
    if (!trackRaw.value) return { ok: false, errorCode: 'MISSING_FIELD', text: `action=${action} 需要必填字段 track。` };
    if (!isCompTrack(trackRaw.value)) {
      return { ok: false, errorCode: 'INVALID_TRACK', text: `未知赛道「${trackRaw.value}」，可选：${COMP_TRACKS.join(' / ')}。` };
    }
    track = trackRaw.value;
  }
  if (action === 'write_artifact') {
    if (!titleRaw.value) return { ok: false, errorCode: 'MISSING_FIELD', text: 'action=write_artifact 需要必填字段 title。' };
    if (!contentRaw.value || typeof obj.content !== 'string') {
      return { ok: false, errorCode: 'MISSING_FIELD', text: 'action=write_artifact 需要必填字段 content。' };
    }
  }
  const value: HobbyActArgs = { action };
  if (hobbyId) value.hobbyId = hobbyId;
  if (venueIdRaw.value) value.venueId = venueIdRaw.value;
  if (action === 'write_artifact') {
    value.title = titleRaw.value!;
    value.content = String(obj.content);
  }
  if (track) value.track = track;
  if (artifactIdRaw.value) value.artifactId = artifactIdRaw.value;
  if (workSummaryRaw.value) value.workSummary = workSummaryRaw.value;
  if (referenceItemIdRaw.value) value.referenceItemId = referenceItemIdRaw.value;
  return { ok: true, value };
}

export interface HobbiesCompetitionView {
  schema: 1;
  enabled: true;
  readOnly: true;
  townName: string;
  weekKey: string;
  generatedAtMs: number;
  hobbies: Array<{
    hobbyId: HobbyId;
    label: string;
    value: number;
    floor: number;
    lastActiveAtMs: number;
    dropCount: number;
    drops: HobbyDrop[];
  }>;
  weeklyVenueSchedule: WeeklyVenueSchedule;
  weeklyVenues: WeeklyVenueSlot[];
  competition: {
    title: string;
    cycleId: string;
    cycleIndex: number;
    cycleStartAtMs: number;
    revealAtMs: number;
    revealAt: string;
    daysLeft: number;
    entryFee: number;
    tracks: Array<{
      track: CompTrack;
      label: string;
      entered: boolean;
      submitted: boolean;
      settled: boolean;
      entry?: HobbyCompEntry;
      result?: {
        rewardCash: number;
        score: number;
        trophyName: string;
        unpackItemId: string;
        awardKind: 'trophy' | 'badge';
        settledAtMs: number;
      } | null;
    }>;
  };
  quota: CreativeQuotaView;
  works: Array<{ id: string; title: string; dateKey: string; summary: string; body: string }>;
}

/** 只读视图（供 UiSnapshotV2.hobbiesAndCompetition 与面板正式卡片使用；零副作用）。 */
export function buildHobbiesCompetitionView(
  state: LifeState,
  opts: {
    nowMs: number;
    townName: string;
    dataDir?: string;
    authPetId?: string;
    articles?: Array<{ id: string; title: string; dateKey: string; summary: string; body: string }>;
    limits?: Partial<CreativeLimits>;
    liveShops?: readonly LiveVenueShop[];
  },
): HobbiesCompetitionView {
  const nowMs = opts.nowMs;
  const townName = str(opts.townName, 60) || '本城';
  const weekKey = hobbyWeekKey(nowMs);
  const schedule = weeklyVenueSchedule(weekKey, townName, opts.liveShops);
  const cycle = compCycleFor(nowMs);
  const authPetId = str(opts.authPetId, 120);
  const localId = typeof state.dlcCompanion?.localEntrantId === 'string' ? state.dlcCompanion.localEntrantId.trim() : '';
  const effective = authPetId || localId;
  const entries = peekCompEntries(state).filter((e) => e.cycleId === cycle.cycleId);
  const pickEntry = (track: CompTrack): HobbyCompEntry | undefined => {
    const matches = entries.filter((e) => e.track === track);
    if (!matches.length) return undefined;
    if (effective) {
      const direct = matches.find((e) => e.entrantId === effective);
      if (direct) return direct;
    }
    if (authPetId && localId) {
      const alias = matches.find((e) => e.entrantId === localId);
      if (alias) return alias;
    }
    return matches[0];
  };
  const tracks = COMP_TRACKS.map((track) => {
    const entry = pickEntry(track);
    const submitted = Boolean(entry?.submitted || (entry?.submittedAtMs ?? 0) > 0);
    const settled = Boolean(entry && entry.settledAtMs !== undefined);
    return {
      track,
      label: COMP_TRACK_LABEL[track],
      entered: Boolean(entry),
      submitted,
      settled,
      ...(entry ? { entry } : {}),
      ...(settled && entry
        ? {
            result: {
              rewardCash: entry.rewardCash ?? 0,
              score: entry.score ?? 0,
              trophyName: entry.trophyName ?? '',
              unpackItemId: entry.unpackItemId ?? '',
              awardKind: entry.awardKind ?? (track === 'writing' ? 'badge' : 'trophy'),
              settledAtMs: entry.settledAtMs ?? 0,
            },
          }
        : { result: null }),
    };
  });
  let works = Array.isArray(opts.articles) ? opts.articles.slice(0, 40) : null;
  if (!works && opts.dataDir) {
    const listed = listArtifacts(opts.dataDir);
    works = listed.ok
      ? listed.articles.slice(0, 40).map((a: ArtifactArticle) => ({
          id: a.id, title: a.title, dateKey: a.dateKey, summary: a.summary, body: a.body,
        }))
      : [];
  }
  const hobbyRecords = peekHobbyRecords(state);
  return {
    schema: 1,
    enabled: true,
    readOnly: true,
    townName,
    weekKey,
    generatedAtMs: nowMs,
    hobbies: hobbyRecords.map((h) => ({
      hobbyId: h.hobbyId,
      label: HOBBY_LABEL[h.hobbyId],
      value: h.value,
      floor: HOBBY_FLOOR,
      lastActiveAtMs: h.lastActiveAtMs,
      dropCount: h.drops?.length ?? 0,
      drops: [...(h.drops ?? [])],
    })),
    weeklyVenueSchedule: schedule,
    weeklyVenues: schedule.slots,
    competition: {
      title: compTitle(townName),
      cycleId: cycle.cycleId,
      cycleIndex: cycle.index,
      cycleStartAtMs: cycle.startAtMs,
      revealAtMs: cycle.revealAtMs,
      revealAt: new Date(cycle.revealAtMs).toISOString(),
      daysLeft: Math.max(0, Math.ceil((cycle.revealAtMs - nowMs) / DAY_MS)),
      entryFee: COMP_ENTRY_FEE,
      tracks,
    },
    quota: {
      ...creativeQuotaView(state, nowMs, opts.limits ?? {}),
    },
    works: works ?? [],
  };
}
