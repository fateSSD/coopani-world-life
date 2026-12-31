/**
 * 模拟鱼生 —— UI 重构强类型渐进式快照（UiSnapshotV2）与 4/5 期插件插槽契约。
 *
 * 严格约束：
 *   - 仅供给前端面板渲染（uiSnapshot），严禁拼入静态 ENV_PROMPT.md；
 *   - 所有 4/5 期可选字段未解锁或未开启时不填充或标注 unlocked=false，确保零空白占位；
 *   - 所有 modSlotCards 声明 readOnly: true + 结构化 blocks，不传递原始 HTML 或玩法控制动作。
 */

import { join } from 'node:path';
import {
  CABINET_CAPS,
  CABINET_TIER_LABEL,
  HOME_DECOR_CATALOG,
  HOME_ITEM_TIER_LABEL,
  HOME_ROOM_LABEL,
  HOME_SLOT_LABEL,
  cabinetSlotGain,
  qualityOfCabinetEntry,
  computeHomePassiveBonuses,
  type CabinetSlotGain,
  type HomeDecorItemDef,
  type HomeDecorState,
  type HomeRoomId,
  type HomeSlotId,
} from './home-decor.ts';
import { MAX_ACTIVE_ITEM_BUFFS, MERGED_GLOBAL_CAPS, type ActiveItemBuff } from './item-effects.ts';
import { normalizeCityName } from './jobs.ts';
import type { LifePhotoRecord } from './photo-book.ts';
import type { CabinetCandidate } from './state.ts';
import { modsRootDir } from './workshop.ts';

/** 单格收益的中文摘要（面板直接展示，零英文枚举）。 */
export function cabinetGainText(gain: CabinetSlotGain): string {
  const parts = [`心情基线 +${gain.mood}`];
  if (gain.craftQuality > 0) parts.push(`工坊高品率 +${Math.round(gain.craftQuality * 100)}%`);
  if (gain.graceHours > 0) parts.push(`学识防荒废宽限 +${gain.graceHours}h`);
  if (gain.moodRecovery > 0) parts.push(`居家心情恢复 +${Math.round(gain.moodRecovery * 100)}%`);
  if (gain.inspiration > 0) parts.push(`居家灵感 +${Math.round(gain.inspiration * 100)}%`);
  return parts.join(' · ');
}

export type UiTabId = 'now' | 'home' | 'career' | 'growth' | 'mail' | 'extensions';

export type UiModSlotPoint =
  | 'overview_widgets'
  | 'home_room_extra'
  | 'extensions_official'
  | 'ledger_asset_extra'
  | 'career_academy_extra';

export type UiSlotTone = 'default' | 'ok' | 'warn' | 'danger' | 'own' | 'allow';

export type UiSlotBlock =
  | { type: 'kv'; items: Array<{ label: string; value: string; tone?: UiSlotTone }> }
  | { type: 'progress'; label: string; current: number; max: number; hint?: string }
  | { type: 'live'; label: string; mode: 'exclusive' | 'duty-break'; kind: string; phase: string; from: string; until: string }
  | { type: 'sparkline'; label: string; points: number[]; deltaPct: number }
  | { type: 'note'; text: string; tone?: 'info' | 'warn' };

export interface UiCareerActivity {
  id: string;
  kind: 'dlc_career_school_exam' | 'dlc_career_class' | 'dlc_career_exam' | 'dlc_career_shift' | 'dlc_career_duty_break' | 'dlc_career_part_time';
  mode: 'exclusive' | 'duty-break';
  label: string;
  phase: string;
  from: string;
  until: string;
  startedAtMs: number;
  endsAtMs: number;
}

export interface UiSlotCardPayload {
  modId: string;
  slot: UiModSlotPoint;
  order: number;
  title: string;
  badgeText?: string;
  /** 严格只读标记：渲染器拒绝渲染任何未在白名单内的玩法执行按钮 */
  readOnly: true;
  blocks: UiSlotBlock[];
}

export interface UiHomeRoomSlotView {
  slot: HomeSlotId;
  slotLabel: string;
  itemId: string | null;
  itemName: string;
  tierLabel: string;
  comfort: number;
  effectText: string;
  /** 室友共享家具（只读展示；仅公共四区，严格排除卧室）。 */
  shared?: boolean;
  sharedItemId?: string;
  sharedItemName?: string;
  sharedComfort?: number;
  sharedEffectText?: string;
  sharedWinsComfort?: boolean;
  sharedWinsPassive?: boolean;
  /** 同槽与自有物件分别胜出的共享贡献（自有非空时仍可见）。 */
  sharedContributions?: Array<{ id: string; name: string; comfort: number; effectText: string; winsComfort: boolean; winsPassive: boolean }>;
}

export interface UiHomeRoomView {
  id: HomeRoomId;
  label: string;
  sleepLinkUnlocked: boolean;
  slots: UiHomeRoomSlotView[];
}

export interface UiSnapshotV2 {
  schemaVersion: 2;
  generatedAtMs: number;
  header: {
    locationLabel: string;
    currentPlaceLabel: string;
    homeTownLabel: string;
    inTrip: boolean;
    roomTypeLabel?: string;
    isSleeping: boolean;
    activeBuffs?: Array<{ buffId: string; label: string; slot: string; remainingHours: number; summary: string }>;
    ownCash: number;
    allowanceCash: number;
    totalCashMirror: number;
    whaleBalance?: number | null;
  };
  noticeBoard: Array<{ id: string; category: string; title: string; summary: string; createdAtMs: number; source?: 'mayor'; pinned?: boolean }>;
  rhythm?: { mode: 'off' | 'random_rhythm' | 'fixed_rhythm' | 'self_rhythm'; modeLabel: string; summaryText: string; readOnly: true };
  ledgerView?: unknown;
  courses?: unknown[];
  souvenirAllowance?: { used: number; limit: number; remaining: number };
  /** 单 43：今日日程速览（此刻页只读卡片）。 */
  scheduleToday?: {
    epoch?: string;
    publicSyncPending?: boolean;
    revision?: number;
    dateKey: string;
    weekdayLabel: string;
    overrideLabel: string | null;
    summary: string;
    items: Array<{ title: string; time?: string | null; status: 'done' | 'pending' | 'suspended'; label: string; suspendLabel: string | null }>;
    travelGateLabel: string | null;
  };
  workshopDir?: string;
  homeRooms?: {
    /** 当前生效值（离家时按严格居家规则归零；保留字段名兼容既有快照断言）。 */
    comfortScore: number;
    comfortTitle: string;
    /** 居家值（始终基于真实已摆放家具计算，离家时仍展示居家舒适度与称号）。 */
    homeEffectActive: boolean;
    homeComfortScore: number;
    homeComfortTitle: string;
    effectiveComfortScore: number;
    effectiveComfortTitle: string;
    /** 室友共享舒适度贡献（公共 12 槽逐槽取高，封顶 261，不削自家）。 */
    sharedComfortScore?: number;
    sharedComfortCap?: number;
    sharedPassiveItems?: Array<{ id: string; name: string }>;
    selfPassiveItems?: Array<{ id: string; name: string }>;
    sharedComfortItemIds?: string[];
    sleepLinkUnlocked: boolean;
    ownedIds: string[];
    ownedCount: number;
    legacyKitchenSlots: string[];
    mergedCaps: {
      decayRelief: { current: number; max: number; home: number };
      loadRelief: { current: number; max: number; home: number };
      knowledgeEfficiency: { current: number; max: number; home: number };
      craftQualityBonus: { current: number; max: number; home: number };
    };
    rooms: UiHomeRoomView[];
  };
  workbenchCatalog?: {
    total: number;
    stations: string[];
  };
  honorCabinet?: {
    owned: boolean;
    price: number;
    baselineBonus: number;
    baselineCap: number;
    setBonusReady: boolean;
    /** 单 44：套装真正生效（离家或未摆柜时为 false）。 */
    setBonusActive: boolean;
    setBonusMissing: string[];
    /** 单 44：当前是否可整理（离家禁用并提示「回家后再整理展柜」）。 */
    canOperate: boolean;
    awayHint: string;
    passiveSummary: { craftQuality: number; graceHours: number; moodRecovery: number; inspiration: number };
    slots: Array<{
      index: number;
      empty: boolean;
      id?: string;
      kind?: string;
      title?: string;
      note?: string;
      lockedInCabinet?: boolean;
      archived?: boolean;
      tier?: 1 | 2 | 3 | 4;
      tierLabel?: string;
      gainText?: string;
    }>;
    candidates: CabinetCandidate[];
  };
  /** 客厅街坊珍藏角：独立 3 格，与 6 格荣誉柜无关；离家由 homeRooms.homeEffectActive 标记。 */
  neighborCollection?: {
    baselineBonus: number;
    baselineCap: number;
    moodRecoveryBonus: number;
    canOperate: boolean;
    awayHint: string;
    slots: Array<{
      index: number;
      empty: boolean;
      id?: string;
      kind?: string;
      title?: string;
      note?: string;
      archived?: boolean;
      tierLabel?: string;
      gainText?: string;
    }>;
    candidates: CabinetCandidate[];
  };
  photoWall?: {
    owned: boolean;
    price: number;
    items: Array<{
      id: string;
      handle: string;
      title: string;
      caption: string;
      storyText: string;
      dateKey: string;
      city: string;
      previewUrl: string | null;
      hasImage?: boolean;
      source?: 'life' | 'workshop' | 'journey_return';
      sceneTags?: string[];
    }>;
  };
  artifactsGallery?: {
    articles: Array<{ id: string; title: string; dateKey: string; summary: string; body: string }>;
    photos: Array<LifePhotoRecord & { previewUrl: string | null; hasImage?: boolean }>;
  };
  hobbiesAndCompetition?: unknown;
  festivalBanner?: {
    id: string;
    name: string;
    phaseLabel: string;
    countdownText: string;
    stayUpGuardActive: boolean;
    stayUpRecoveryActive: boolean;
    fishSurplusText: string | null;
    featuredRecipes: Array<{ name: string; tierLabel: string; cityTag: string | null }>;
    readOnly: true;
  };
  festivalDishCount?: number;
  /** UI V2.2：非节庆窗口期展示的单行「下一站岁时」预告（静态表计算）。 */
  upcomingFestivals?: Array<{ id: string; name: string; dateKey: string; daysLeft: number; recipeCount?: number }>;
  partySummary?: unknown;
  modSlotCards?: UiSlotCardPayload[];
}

export interface BuildUiV2Input {
  /** 单 43：「此刻」页今日日程速览卡片（只读）。 */
  scheduleToday?: UiSnapshotV2['scheduleToday'];
  now: Date;
  dataDir: string;
  townName: string;
  streetName?: string;
  homeTierLabel: string;
  inTrip: boolean;
  journeyPhase: string;
  journeyPhaseResolved?: boolean;
  journeyCity: string;
  destinationCity?: string | null;
  roomTypeLabel?: string;
  isSleeping: boolean;
  activeItemBuffs: ActiveItemBuff[];
  effectivePassives: {
    decayRelief: number;
    loadRelief: number;
    knowledgeEfficiency: number;
    craftQualityBonus: number;
  };
  ownCash: number;
  allowanceCash: number;
  totalCash: number;
  whaleBalance?: number | null;
  souvenirRemaining?: number;
  noticeBoard: Array<{ id: string; category: string; title?: string; body?: string; source?: string; pinned?: boolean; message?: string; ts?: string; createdAtMs?: number }>;
  rhythm?: { mode: 'off' | 'random_rhythm' | 'fixed_rhythm' | 'self_rhythm'; modeLabel: string; summaryText: string };
  ledgerView?: unknown;
  courses?: unknown[];
  homeDecor?: HomeDecorState;
  homeDecorCatalog?: readonly HomeDecorItemDef[];
  /** 单 22：原始 phase 硬隔离——非严格居家时家具/荣誉柜/陈列角被动归零。 */
  strictHome?: boolean;
  workOutputs?: Array<{
    id: string;
    name: string;
    qualityLabel?: string;
    station?: string;
    lockedInCabinet?: boolean;
    makerName?: string;
  }>;
  /** 单 44：荣誉柜/珍藏角可入柜候选（由 state 侧按真实库存与互斥规则算出）。 */
  cabinetCandidates?: { honor: CabinetCandidate[]; neighbor: CabinetCandidate[] };
  photos?: Array<LifePhotoRecord & { previewUrl: string | null; hasImage?: boolean; source?: 'life' | 'workshop' }>;
  /** 归途拆箱挂墙的旅行照记录（dlcCompanion.pinnedReturnPhotos）。 */
  pinnedReturnPhotos?: unknown[];
  /** 单 36：{dataDir}/artifacts/ 文本作品列表（含正文，面板可直接阅读或按需 RPC 刷新）。 */
  articles?: Array<{ id: string; title: string; dateKey: string; summary: string; body: string }>;
  /** 单 39：二期爱好/每周场次/双周赛只读视图；未开二期 DLC 时保持 undefined（零占位）。 */
  hobbiesAndCompetition?: unknown;
  /** P1 岁末年味只读提示卡片；非节庆窗口期保持 undefined（零占位）。 */
  festivalBanner?: UiSnapshotV2['festivalBanner'];
  festivalDishCount?: number;
  /** UI V2.2：未来最近节庆预告列表。 */
  upcomingFestivals?: UiSnapshotV2['upcomingFestivals'];
  /** P3 邻里聚会只读摘要。 */
  partySummary?: unknown;
  modSlotCards?: UiSlotCardPayload[];
}

const ROOM_ORDER: HomeRoomId[] = ['living_room', 'kitchen', 'bathroom', 'bedroom', 'balcony'];
const SLOT_ORDER: HomeSlotId[] = ['furniture', 'appliance', 'decor'];

export function buildUiSnapshotV2(input: BuildUiV2Input): UiSnapshotV2 {
  const nowMs = input.now.getTime();
  const dest = input.destinationCity || input.journeyCity || '下一站';
  const sameHomeCity = !input.journeyPhaseResolved && input.journeyPhase === 'staying'
    && Boolean(input.journeyCity?.trim())
    && Boolean(input.townName?.trim())
    && normalizeCityName(input.journeyCity) === normalizeCityName(input.townName);
  const effPhase = sameHomeCity ? 'home' : input.journeyPhase;
  const locationLabel = effPhase === 'traveling'
    ? `🚄 前往${dest}途中`
    : effPhase === 'staying'
      ? `🧳 ${input.journeyCity || '外地'}`
      : `🏡 ${input.townName || '本城'} · ${input.homeTierLabel}`;
  const currentPlaceLabel = effPhase === 'traveling'
    ? `🚄 在途 · 前往${dest}`
    : effPhase === 'staying'
      ? `🧳 外地旅居 · ${input.journeyCity || '外地'}`
      : `📍 在主城居家${input.streetName ? ` · ${input.streetName}` : ''}`;
  const homeTownLabel = `🏡 主城：${input.townName || '本城'}${input.homeTierLabel ? `（${input.homeTierLabel}）` : ''}`;

  const activeBuffs = (input.activeItemBuffs || []).slice(0, MAX_ACTIVE_ITEM_BUFFS + 1).map((b) => ({
    buffId: b.buffId,
    label: b.itemName,
    slot: b.slot,
    remainingHours: Math.max(0.5, Math.round(((b.expiresAtMs - nowMs) / 3_600_000) * 10) / 10),
    summary: b.summary,
  }));

  const noticeBoard = (input.noticeBoard || [])
    .slice(0, 10)
    .map((n) => ({
      id: n.id,
      category: n.category || 'system',
      title: n.title || n.message || '',
      summary: n.body || n.message || n.title || '',
      ...(n.source === 'mayor' ? {source: 'mayor' as const, pinned: n.pinned === true} : {}),
      createdAtMs: n.createdAtMs ?? (n.ts ? Date.parse(n.ts) : nowMs),
    }));

  const decor = input.homeDecor;
  const catalog = input.homeDecorCatalog ?? HOME_DECOR_CATALOG;
  const byId = new Map(catalog.map((x) => [x.id, x]));
  // 居家值始终按真实摆放计算（仅用于展示与拥有态判定）；当前生效值仍严格按 strictHome 归零。
  const homePassives = computeHomePassiveBonuses(decor, input.homeDecorCatalog, { atHome: true });
  const homeEffectActive = input.strictHome !== false;
  const effectiveHomePassives = computeHomePassiveBonuses(decor, input.homeDecorCatalog, { atHome: homeEffectActive });
  const bedPlaced = decor?.placed?.['bedroom.furniture'];
  const sleepLinkUnlocked = bedPlaced === 'bd_bed_single' || bedPlaced === 'bd_bed_whale';

  const sharedPublicItems = (decor?.sharedPublicItemIds ?? [])
    .map((id) => byId.get(id))
    .filter((x): x is HomeDecorItemDef => Boolean(x && x.room !== 'bedroom'));
  const sharedBySlot = new Map<string, HomeDecorItemDef>();
  for (const it of sharedPublicItems) {
    const key = `${it.room}.${it.slot}`;
    const prev = sharedBySlot.get(key);
    if (!prev || it.comfort > prev.comfort) sharedBySlot.set(key, it);
  }
  const rooms: UiHomeRoomView[] = ROOM_ORDER.map((rid) => ({
    id: rid,
    label: HOME_ROOM_LABEL[rid],
    sleepLinkUnlocked: rid === 'bedroom' ? sleepLinkUnlocked : false,
    slots: SLOT_ORDER.map((sid) => {
      const itemId = decor?.placed?.[`${rid}.${sid}`] ?? null;
      const item = itemId ? byId.get(itemId) : undefined;
      const slotShared = rid !== 'bedroom' ? sharedBySlot.get(`${rid}.${sid}`) : undefined;
      const sharedItem = !item ? slotShared : undefined;
      const passiveWinIds = new Set<string>(homePassives.sharedPassiveItemIds ?? []);
      const contributions = rid === 'bedroom' ? [] : sharedPublicItems
        .filter((it) => it.room === rid && it.slot === sid)
        .map((it) => ({
          id: it.id,
          name: it.name,
          comfort: it.comfort,
          effectText: it.effectText,
          winsComfort: item ? it.comfort > item.comfort : true,
          winsPassive: passiveWinIds.has(it.id),
        }))
        .filter((c) => c.winsComfort || c.winsPassive);
      const primaryContrib = contributions.slice().sort((a, b) => Number(b.winsComfort) - Number(a.winsComfort) || b.comfort - a.comfort)[0];
      return {
        slot: sid,
        slotLabel: HOME_SLOT_LABEL[sid],
        itemId: item?.id ?? null,
        itemName: item?.name ?? (sharedItem ? sharedItem.name : '空槽位'),
        tierLabel: item ? HOME_ITEM_TIER_LABEL[item.tier] : '',
        comfort: item?.comfort ?? 0,
        effectText: item?.effectText ?? (sharedItem ? sharedItem.effectText : '尚未摆放家居（可由桌宠添置，也可在家具市场协助挑选）'),
        ...(sharedItem ? {
          shared: true,
          sharedItemId: sharedItem.id,
          sharedItemName: sharedItem.name,
          sharedComfort: sharedItem.comfort,
          sharedEffectText: sharedItem.effectText,
          sharedWinsComfort: true,
          sharedWinsPassive: passiveWinIds.has(sharedItem.id),
          sharedContributions: contributions,
        } : (item && contributions.length && primaryContrib ? {
          shared: true,
          sharedItemId: primaryContrib.id,
          sharedItemName: contributions.map((c) => c.name).join('、'),
          sharedComfort: contributions.reduce((s, c) => s + c.comfort, 0),
          sharedEffectText: contributions.map((c) => `${c.name}：${c.effectText}`).join('；'),
          sharedWinsComfort: contributions.some((c) => c.winsComfort),
          sharedWinsPassive: contributions.some((c) => c.winsPassive),
          sharedContributions: contributions,
        } : {})),
      };
    }),
  }));

  const ownedSet = new Set(decor?.ownedIds ?? []);
  // 必须「真实拥有且已摆放」展示柜才算启用：仅买放进仓库、或只塞了证书，都不能虚标 +1/+5。
  const cabinetOwned = ownedSet.has('lr_cabinet_honor') && decor?.placed?.['living_room.furniture'] === 'lr_cabinet_honor';
  const neighborRaw = decor?.neighborCollection ?? [];
  const neighborIds = new Set(neighborRaw.map((e) => e.sourceId ?? e.id));
  /* 单 44：老档 lockedInCabinet 补位必须排除街坊手作（makerName 或已在珍藏角），防串格显示。 */
  const lockedOutputs = (input.workOutputs || []).filter((w) => w.lockedInCabinet && !w.makerName?.trim() && !neighborIds.has(w.id));
  const cabinetRaw = decor?.honorCabinet ?? [];
  const cabinetSlots: NonNullable<UiSnapshotV2['honorCabinet']>['slots'] = [];
  const AWAY_HINT = '回家后再整理展柜';
  if (cabinetOwned) {
    for (let i = 0; i < 6; i += 1) {
      const entry = cabinetRaw[i];
      const work = !entry && lockedOutputs[i] ? lockedOutputs[i] : null;
      if (entry) {
        const gain = cabinetSlotGain(entry);
        cabinetSlots.push({
          index: i,
          empty: false,
          id: entry.id,
          kind: entry.kind,
          title: entry.title,
          note: entry.note,
          lockedInCabinet: true,
          ...(entry.archived ? { archived: true } : {}),
          tier: gain.tier,
          tierLabel: CABINET_TIER_LABEL[gain.tier],
          gainText: entry.archived ? '已停用风物包·不计加成' : cabinetGainText(gain),
        });
      } else if (work) {
        cabinetSlots.push({
          index: i,
          empty: false,
          id: work.id,
          kind: 'work_output',
          title: work.name,
          note: work.qualityLabel || '',
          lockedInCabinet: true,
          tier: 1,
          tierLabel: CABINET_TIER_LABEL[1],
          gainText: cabinetGainText(cabinetSlotGain({ id: work.id, kind: 'work_output', title: work.name })),
        });
      } else {
        cabinetSlots.push({ index: i, empty: true });
      }
    }
  }
  const neighborCollectionSlots: NonNullable<UiSnapshotV2['neighborCollection']>['slots'] = [];
  for (let i = 0; i < 3; i += 1) {
    const entry = neighborRaw[i];
    if (!entry) {
      neighborCollectionSlots.push({ index: i, empty: true });
      continue;
    }
    const exquisite = qualityOfCabinetEntry(entry) === 'exquisite';
    neighborCollectionSlots.push({
      index: i,
      empty: false,
      id: entry.id,
      kind: entry.kind,
      title: entry.title,
      note: entry.note,
      ...(entry.archived ? { archived: true } : {}),
      tierLabel: exquisite ? '臻品' : '精品',
      gainText: entry.archived ? '已停用风物包·不计加成' : (exquisite ? '心情基线 +2 · 居家心情恢复 +2%' : '心情基线 +1'),
    });
  }
  // 居家加成取真实摆放值（未摆为 0，绝不虚标）；离家期间仅展示，当前生效的合并值仍为 0。
  const baselineBonus = homePassives.cabinetMoodBonus;
  const kindsSet = new Set(cabinetRaw.slice(0, 6).filter((e) => !e.archived).map((e) => e.kind));
  const setBonusReady = homePassives.setBonusReady;
  const setBonusMissing = [
    ...(kindsSet.has('trophy') ? [] : ['雅集奖杯']),
    ...(kindsSet.has('work_output') ? [] : ['自制作品']),
    ...(kindsSet.has('souvenir') ? [] : ['旅途纪念品']),
  ];
  const candidates = input.cabinetCandidates ?? { honor: [], neighbor: [] };

  const rawWallIds = Array.isArray(input.homeDecor?.photoWallIds)
    ? input.homeDecor!.photoWallIds.filter((x): x is string => typeof x === 'string' && !!x.trim())
    : null;
  const photoByKey = new Map<string, LifePhotoRecord & { previewUrl: string | null; hasImage?: boolean; source?: 'life' | 'workshop' }>();
  for (const p of input.photos || []) {
    if (p.handle) photoByKey.set(p.handle, p);
    if (p.id) photoByKey.set(p.id, p);
  }
  const returnByKey = new Map<string, Record<string, unknown>>();
  for (const rawPin of input.pinnedReturnPhotos || []) {
    if (!rawPin || typeof rawPin !== 'object' || Array.isArray(rawPin)) continue;
    const rp = rawPin as Record<string, unknown>;
    const pid = typeof rp.photoId === 'string' ? rp.photoId.trim() : '';
    const bid = typeof rp.bundleItemId === 'string' ? rp.bundleItemId.trim() : '';
    if (pid) returnByKey.set(pid, rp);
    if (bid && !returnByKey.has(bid)) returnByKey.set(bid, rp);
  }
  const wallPhotos: NonNullable<UiSnapshotV2['photoWall']>['items'] = [];
  if (rawWallIds !== null) {
    const seen = new Set<string>();
    for (const wid of rawWallIds) {
      if (wallPhotos.length >= 6 || seen.has(wid)) continue;
      seen.add(wid);
      const lifeHit = photoByKey.get(wid) ?? (wid.startsWith('life:') ? photoByKey.get(wid.slice(5)) : undefined);
      if (lifeHit) {
        wallPhotos.push({
          id: lifeHit.id,
          handle: lifeHit.handle,
          title: lifeHit.title,
          caption: lifeHit.caption,
          storyText: lifeHit.storyText,
          dateKey: lifeHit.dateKey,
          city: lifeHit.city,
          previewUrl: lifeHit.previewUrl ?? null,
          ...(typeof lifeHit.hasImage === 'boolean' ? { hasImage: lifeHit.hasImage } : {}),
          source: lifeHit.source ?? (wid.startsWith('mod:') ? 'workshop' : 'life'),
        });
        continue;
      }
      const rp = returnByKey.get(wid);
      if (rp) {
        const tags = Array.isArray(rp.sceneTags)
          ? (rp.sceneTags as unknown[]).filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim())
          : [];
        const caption = typeof rp.caption === 'string' ? rp.caption.trim() : '';
        const storyText = typeof rp.storyText === 'string' ? rp.storyText.trim() : '';
        const city = (typeof rp.city === 'string' && rp.city.trim())
          ? rp.city.trim()
          : (typeof rp.cityId === 'string' ? rp.cityId.trim() : '');
        const pinnedAtMs = Number(rp.pinnedAtMs);
        const dateKey = (typeof rp.dateKey === 'string' && rp.dateKey.trim())
          ? rp.dateKey.trim()
          : (Number.isFinite(pinnedAtMs) && pinnedAtMs > 0 ? new Date(pinnedAtMs + 8 * 3_600_000).toISOString().slice(0, 10) : '');
        const pid = typeof rp.photoId === 'string' && rp.photoId.trim() ? rp.photoId.trim() : wid;
        wallPhotos.push({
          id: pid,
          handle: wid,
          title: caption || (tags.length ? tags.slice(0, 2).join('·') : '') || '归途留影',
          caption,
          storyText,
          dateKey,
          city,
          previewUrl: null,
          hasImage: false,
          source: 'journey_return',
          ...(tags.length ? { sceneTags: tags } : {}),
        });
        continue;
      }
      wallPhotos.push({
        id: wid,
        handle: wid,
        title: '归途留影',
        caption: '',
        storyText: '',
        dateKey: '',
        city: '',
        previewUrl: null,
        hasImage: false,
        source: 'journey_return',
      });
    }
  } else {
    for (const p of (input.photos || []).filter((x) => x.pinnedToWall).slice(0, 6)) {
      wallPhotos.push({
        id: p.id,
        handle: p.handle,
        title: p.title,
        caption: p.caption,
        storyText: p.storyText,
        dateKey: p.dateKey,
        city: p.city,
        previewUrl: p.previewUrl ?? null,
        ...(typeof p.hasImage === 'boolean' ? { hasImage: p.hasImage } : {}),
        source: p.source ?? 'life',
      });
    }
  }
  const wallOwned = ownedSet.has('lr_photo_wall') || wallPhotos.length > 0;

  const souvenirRem = Math.max(0, Math.round(input.souvenirRemaining ?? 150));

  return {
    schemaVersion: 2,
    generatedAtMs: nowMs,
    ...(input.scheduleToday ? { scheduleToday: input.scheduleToday } : {}),
    header: {
      locationLabel,
      currentPlaceLabel,
      homeTownLabel,
      inTrip: input.inTrip,
      ...(input.roomTypeLabel ? { roomTypeLabel: input.roomTypeLabel } : {}),
      isSleeping: input.isSleeping,
      activeBuffs,
      ownCash: input.ownCash,
      allowanceCash: input.allowanceCash,
      totalCashMirror: input.totalCash,
      ...(input.whaleBalance !== undefined ? { whaleBalance: input.whaleBalance } : {}),
    },
    noticeBoard,
    ...(input.rhythm ? { rhythm: { ...input.rhythm, readOnly: true as const } } : {}),
    ledgerView: input.ledgerView,
    courses: input.courses,
    souvenirAllowance: {
      used: Math.max(0, 150 - souvenirRem),
      limit: 150,
      remaining: souvenirRem,
    },
    workshopDir: modsRootDir(input.dataDir),
    homeRooms: {
      // 既有字段保持「当前生效值」语义（离家为 0，兼容既有快照断言）；居家值见 homeComfort*/effectiveComfort*。
      comfortScore: effectiveHomePassives.comfortScore,
      comfortTitle: effectiveHomePassives.comfortTitle || '朴素小家',
      homeEffectActive,
      homeComfortScore: homePassives.comfortScore,
      homeComfortTitle: homePassives.comfortTitle || '朴素小家',
      effectiveComfortScore: effectiveHomePassives.comfortScore,
      effectiveComfortTitle: effectiveHomePassives.comfortTitle || '朴素小家',
      sharedComfortScore: homePassives.sharedComfortScore,
      sharedComfortCap: homePassives.sharedComfortCap,
      sharedPassiveItems: homePassives.sharedPassiveItemIds
        .map((id) => byId.get(id))
        .filter((x): x is HomeDecorItemDef => Boolean(x))
        .map((x) => ({ id: x.id, name: x.name })),
      selfPassiveItems: homePassives.selfPassiveItemIds
        .map((id) => byId.get(id))
        .filter((x): x is HomeDecorItemDef => Boolean(x))
        .map((x) => ({ id: x.id, name: x.name })),
      sharedComfortItemIds: [...homePassives.sharedComfortItemIds],
      sleepLinkUnlocked,
      ownedIds: [...(decor?.ownedIds ?? [])],
      ownedCount: (decor?.ownedIds ?? []).length,
      legacyKitchenSlots: [...(decor?.legacyKitchenSlots ?? [])],
      mergedCaps: {
        decayRelief: { current: input.effectivePassives.decayRelief, max: MERGED_GLOBAL_CAPS.decayRelief, home: homePassives.decayRelief },
        loadRelief: { current: input.effectivePassives.loadRelief, max: MERGED_GLOBAL_CAPS.loadRelief, home: homePassives.loadRelief },
        knowledgeEfficiency: { current: input.effectivePassives.knowledgeEfficiency, max: MERGED_GLOBAL_CAPS.knowledgeEfficiency, home: homePassives.knowledgeEfficiency },
        craftQualityBonus: { current: input.effectivePassives.craftQualityBonus, max: MERGED_GLOBAL_CAPS.craftQualityBonus, home: homePassives.craftQualityBonus },
      },
      rooms,
    },
    workbenchCatalog: {
      total: 56,
      stations: ['tea', 'weave', 'photo', 'book', 'agro', 'music_studio', 'art_atelier'],
    },
    honorCabinet: {
      owned: cabinetOwned,
      price: 3200,
      baselineBonus,
      baselineCap: CABINET_CAPS.mood,
      setBonusReady,
      setBonusActive: effectiveHomePassives.setBonusActive,
      setBonusMissing,
      canOperate: homeEffectActive,
      awayHint: AWAY_HINT,
      passiveSummary: {
        craftQuality: homePassives.cabinetCraftQualityBonus,
        graceHours: homePassives.cabinetGraceBonusHours,
        moodRecovery: homePassives.cabinetMoodRecoveryBonus,
        inspiration: homePassives.cabinetInspirationBonus,
      },
      slots: cabinetSlots,
      candidates: candidates.honor,
    },
    neighborCollection: {
      baselineBonus: homePassives.neighborCollectionBonus,
      baselineCap: CABINET_CAPS.neighborMood,
      moodRecoveryBonus: homePassives.neighborMoodRecoveryBonus,
      canOperate: homeEffectActive,
      awayHint: AWAY_HINT,
      slots: neighborCollectionSlots,
      candidates: candidates.neighbor,
    },
    photoWall: {
      owned: wallOwned,
      price: 240,
      items: wallPhotos,
    },
    artifactsGallery: {
      articles: input.articles ?? [],
      photos: input.photos || [],
    },
    hobbiesAndCompetition: input.hobbiesAndCompetition,
    ...(input.festivalBanner ? { festivalBanner: input.festivalBanner } : {}),
    ...(input.festivalDishCount ? { festivalDishCount: input.festivalDishCount } : {}),
    ...(input.upcomingFestivals?.length ? { upcomingFestivals: input.upcomingFestivals } : {}),
    ...(input.partySummary ? { partySummary: input.partySummary } : {}),
    modSlotCards: input.modSlotCards ?? [],
  };
}
