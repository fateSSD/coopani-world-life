/**
 * 单 37：多趟离线归途带回队列（Life 侧单写者消费与 `life_journey_unpack` 拆箱）。
 *
 * - Journey 只写 `journey-public.json` 的 `pendingReturnBundles`；
 * - Life 只写 `life-state.json` 的 `dlcCompanion.unpackQueue` / `ackedReturnTripIds` /
 *   `ackedReturnItemIds`，并经 `broadcastLife()` 单点合并写入 `life-public.json` 的 ACK 字段；
 * - 实物按 `instanceId` / `photoId` / `(tripId, catalogId)` 严格去重，绝不重复造第二份纪念品或照片。
 */
import { addKnowledgeProgress } from './knowledge.ts';
import { CITY_SPECIALTIES } from './town-life.ts';
import { applyCabinetPlace, uniqueSpecialtyId } from './state.ts';
import type { LifeState, SpecialtyBagItem } from './state.ts';

export type JourneyReturnKind = 'souvenir' | 'photo' | 'tasteNote' | 'specialtyPack';

export interface JourneyReturnItem {
  bundleItemId: string;
  kind: JourneyReturnKind;
  instanceId?: string;
  catalogId?: string;
  name?: string;
  city?: string;
  nonResellable?: boolean;
  tripId?: string;
  photoId?: string;
  caption?: string;
  storyText?: string;
  sceneTags?: string[];
  fileRef?: string;
  cityId?: string;
  dateKey?: string;
  dishName?: string;
  noteText?: string;
  cookingExpGain?: number;
  like?: boolean;
  tasteKind?: string;
  itemId?: string;
  charges?: number;
}

export interface JourneyReturnBundle {
  tripId: string;
  returnAt: string;
  homeCityId: string;
  souvenirs: JourneyReturnItem[];
  photos: JourneyReturnItem[];
  tasteNotes: JourneyReturnItem[];
  specialtyPacks: JourneyReturnItem[];
}

export interface UnpackQueueItem extends JourneyReturnItem {
  tripId: string;
  status: 'queued' | 'unpacked';
  queuedAtMs: number;
  alreadyOwned?: boolean;
  alreadyStoredInAlbum?: boolean;
  returnAt?: string;
}

export type JourneyUnpackAction = 'inspect' | 'display_cabinet' | 'pin_photo' | 'archive_note' | 'unpack_specialty';

export interface JourneyUnpackResult {
  ok: boolean;
  errorCode?: string;
  text: string;
  action?: JourneyUnpackAction;
  item?: Record<string, unknown>;
  queue?: UnpackQueueItem[];
  gain?: number;
  added?: boolean;
}

function plain(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function str(v: unknown, max = 300): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;
}

function num(v: unknown): number | undefined {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : undefined;
}

function normalizeItem(raw: unknown, kind: JourneyReturnKind, tripId: string, idx: number): JourneyReturnItem | null {
  if (!plain(raw)) return null;
  const bundleItemId = str(raw.bundleItemId, 160) || `${tripId}:${kind}:${idx}`;
  const base = { bundleItemId, kind };
  const tags = Array.isArray(raw.sceneTags)
    ? (raw.sceneTags as unknown[]).filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim().slice(0, 40))
    : undefined;
  if (kind === 'souvenir') {
    const instanceId = str(raw.instanceId, 120);
    const catalogId = str(raw.catalogId, 120) ?? instanceId;
    const name = str(raw.name, 120);
    return {
      ...base,
      ...(instanceId ? { instanceId } : {}),
      ...(catalogId ? { catalogId } : {}),
      ...(name ? { name } : {}),
      ...(str(raw.city, 60) ? { city: str(raw.city, 60) } : {}),
      nonResellable: raw.nonResellable === true,
      ...(str(raw.tripId, 80) ? { tripId: str(raw.tripId, 80) } : { tripId }),
    };
  }
  if (kind === 'photo') {
    const photoId = str(raw.photoId, 120) ?? str(raw.fileRef, 160) ?? bundleItemId;
    return {
      ...base,
      photoId,
      ...(str(raw.caption, 160) ? { caption: str(raw.caption, 160) } : {}),
      ...(str(raw.storyText, 400) ? { storyText: str(raw.storyText, 400) } : {}),
      ...(tags && tags.length ? { sceneTags: tags } : {}),
      ...(str(raw.fileRef, 160) ? { fileRef: str(raw.fileRef, 160) } : {}),
      ...(str(raw.cityId, 60) ? { cityId: str(raw.cityId, 60) } : {}),
      ...(str(raw.city, 60) ? { city: str(raw.city, 60) } : {}),
      ...(str(raw.dateKey, 16) ? { dateKey: str(raw.dateKey, 16) } : {}),
    };
  }
  if (kind === 'tasteNote') {
    const dishName = str(raw.dishName, 120);
    const noteText = str(raw.noteText, 400);
    return {
      ...base,
      ...(dishName ? { dishName } : {}),
      ...(noteText ? { noteText } : {}),
      ...(str(raw.city, 60) ? { city: str(raw.city, 60) } : {}),
      ...(num(raw.cookingExpGain) !== undefined ? { cookingExpGain: num(raw.cookingExpGain) } : {}),
      ...(raw.like === true || raw.like === false ? { like: raw.like } : {}),
      ...(str(raw.dateKey, 16) ? { dateKey: str(raw.dateKey, 16) } : {}),
      ...(str(raw.tasteKind, 24) ? { tasteKind: str(raw.tasteKind, 24) } : {}),
    };
  }
  const itemId = str(raw.itemId, 120) ?? str(raw.instanceId, 120) ?? bundleItemId;
  const name = str(raw.name, 120);
  return {
    ...base,
    ...(itemId ? { itemId } : {}),
    ...(str(raw.instanceId, 120) ? { instanceId: str(raw.instanceId, 120) } : {}),
    ...(str(raw.catalogId, 120) ? { catalogId: str(raw.catalogId, 120) } : {}),
    ...(name ? { name } : {}),
    ...(str(raw.city, 60) ? { city: str(raw.city, 60) } : {}),
    nonResellable: raw.nonResellable === true,
    ...(num(raw.charges) !== undefined ? { charges: Math.max(1, Math.round(num(raw.charges)!)) } : {}),
    ...(str(raw.tripId, 80) ? { tripId: str(raw.tripId, 80) } : { tripId }),
  };
}

/** 归一化 Journey 的 `pendingReturnBundles`（多趟按 tripId 保留，绝不互相覆盖）。 */
export function normalizeReturnBundles(raw: unknown): JourneyReturnBundle[] {
  if (!Array.isArray(raw)) return [];
  const out: JourneyReturnBundle[] = [];
  const seenTrips = new Set<string>();
  for (const entry of raw) {
    if (!plain(entry)) continue;
    const tripId = str(entry.tripId, 80);
    if (!tripId || seenTrips.has(tripId)) continue;
    seenTrips.add(tripId);
    const list = (key: string, kind: JourneyReturnKind): JourneyReturnItem[] => {
      const arr = Array.isArray(entry[key]) ? (entry[key] as unknown[]) : [];
      /* 单 37 返修：保留全部未处理条目（不按 60/50/500 截断），分页仅可影响展示层。 */
      return arr.map((x, i) => normalizeItem(x, kind, tripId, i)).filter((x): x is JourneyReturnItem => Boolean(x));
    };
    out.push({
      tripId,
      returnAt: str(entry.returnAt, 40) ?? new Date(0).toISOString(),
      homeCityId: str(entry.homeCityId, 80) ?? '',
      souvenirs: list('souvenirs', 'souvenir'),
      photos: list('photos', 'photo'),
      tasteNotes: list('tasteNotes', 'tasteNote'),
      specialtyPacks: list('specialtyPacks', 'specialtyPack'),
    });
  }
  return out;
}

function getCompanion(state: LifeState): NonNullable<LifeState['dlcCompanion']> {
  if (!state.dlcCompanion) {
    state.dlcCompanion = {
      pets: { owned: [], boarding: null, pushLog: {} },
      artifacts: [],
      styleProfile: null,
      hobbies: [],
      competitions: [],
      unpackQueue: [],
      creativeQuota: {},
      ackedReturnTripIds: [],
      ackedReturnItemIds: [],
    };
  }
  if (!Array.isArray(state.dlcCompanion.unpackQueue)) state.dlcCompanion.unpackQueue = [];
  if (!Array.isArray(state.dlcCompanion.ackedReturnTripIds)) state.dlcCompanion.ackedReturnTripIds = [];
  if (!Array.isArray(state.dlcCompanion.ackedReturnItemIds)) state.dlcCompanion.ackedReturnItemIds = [];
  return state.dlcCompanion;
}

function queueOf(state: LifeState): UnpackQueueItem[] {
  const comp = getCompanion(state);
  return (comp.unpackQueue as unknown[]).filter(plain) as unknown as UnpackQueueItem[];
}

function setQueue(state: LifeState, list: UnpackQueueItem[]): void {
  const comp = getCompanion(state);
  /* 单 37 返修：未 ACK/未拆箱条目绝不截断；持久化完整队列。 */
  comp.unpackQueue = list;
}

function extraList(state: LifeState, key: string): Record<string, unknown>[] {
  const comp = getCompanion(state) as unknown as Record<string, unknown>;
  if (!Array.isArray(comp[key])) comp[key] = [];
  return comp[key] as Record<string, unknown>[];
}

function physicalKey(item: JourneyReturnItem): string {
  if (item.kind === 'souvenir') return `souvenir:${item.instanceId ?? item.catalogId ?? item.bundleItemId}`;
  if (item.kind === 'photo') return `photo:${item.photoId ?? item.bundleItemId}`;
  if (item.kind === 'tasteNote') return `note:${item.bundleItemId}`;
  return `specialty:${item.itemId ?? item.instanceId ?? item.bundleItemId}`;
}

/** 归途实物精确匹配：指定实例键时只认同一实例；仅无实例键的旧条目按五元组 (catalogId, nonResellable, tripId, giftedPhotoId, city) 全等回退。 */
function exactSpecialtyMatch(sp: SpecialtyBagItem, item: JourneyReturnItem): boolean {
  const iid = item.instanceId ?? item.itemId;
  if (iid) return sp.id === iid;
  if (item.kind === 'souvenir' && sp.category !== 'souvenir') return false;
  const cat = String(item.catalogId ?? item.itemId ?? item.instanceId ?? '').trim();
  if (!cat) return false;
  const spCat = String(sp.catalogId ?? '').trim() || sp.id;
  if (spCat !== cat) return false;
  if (Boolean(sp.nonResellable) !== Boolean(item.nonResellable)) return false;
  if ((sp.tripId ?? '') !== (item.tripId ?? '')) return false;
  if ((sp.giftedPhotoId ?? '') !== ((item as { giftedPhotoId?: string }).giftedPhotoId ?? '')) return false;
  return (sp.city ?? '') === (item.city ?? '');
}

function hasSpecialty(state: LifeState, item: JourneyReturnItem): boolean {
  return (state.specialties ?? []).some((sp) => exactSpecialtyMatch(sp, item));
}

export interface IngestReturnResult {
  changed: boolean;
  trips: { tripId: string; enqueued: number; skipped: number; itemIds: string[]; tripAcked?: boolean }[];
}

/**
 * 消费 `pendingReturnBundles`：按 tripId 一次性入队并写 ACK。
 * 对已入包/已存相册/已归档的实物做物理去重，绝不重复造第二份纪念品或照片。
 */
export function ingestJourneyReturnBundles(
  state: LifeState,
  bundles: readonly JourneyReturnBundle[],
  nowMs: number,
  opts?: { existingPhotoIds?: ReadonlySet<string> },
): IngestReturnResult {
  const comp = getCompanion(state);
  const ackedTrips = new Set(comp.ackedReturnTripIds);
  const ackedItems = new Set(comp.ackedReturnItemIds);
  const queue = queueOf(state);
  const queueKeys = new Set<string>();
  for (const q of queue) {
    queueKeys.add(String(q.bundleItemId ?? ''));
    const phys = physicalKey(q);
    if (phys) queueKeys.add(phys);
  }
  const history = extraList(state, 'unpackedHistory');
  for (const h of history) {
    const bid = str(h.bundleItemId, 160);
    if (bid) queueKeys.add(`unpacked:${bid}`);
    const p = plain(h) ? h : null;
    if (p) {
      const pk = str(p.physicalKey, 200);
      if (pk) queueKeys.add(pk);
    }
  }
  const pinnedPhotos = extraList(state, 'pinnedReturnPhotos');
  const archivedNotes = extraList(state, 'archivedTasteNotes');
  const trips: IngestReturnResult['trips'] = [];
  let changed = false;

  for (const bundle of bundles) {
    if (!bundle?.tripId || ackedTrips.has(bundle.tripId)) continue;
    const all = [
      ...bundle.souvenirs,
      ...bundle.photos,
      ...bundle.tasteNotes,
      ...bundle.specialtyPacks,
    ];
    if (!all.length) {
      comp.ackedReturnTripIds.push(bundle.tripId);
      ackedTrips.add(bundle.tripId);
      changed = true;
      trips.push({ tripId: bundle.tripId, enqueued: 0, skipped: 0, itemIds: [], tripAcked: true });
      continue;
    }
    let enqueued = 0;
    let skipped = 0;
    const itemIds: string[] = [];
    for (const item of all) {
      const bid = item.bundleItemId;
      if (!bid) continue;
      const pk = physicalKey(item);
      itemIds.push(bid);
      if (ackedItems.has(bid) || queueKeys.has(bid) || queueKeys.has(pk)) {
        skipped += 1;
        if (!ackedItems.has(bid)) {
          comp.ackedReturnItemIds.push(bid);
          ackedItems.add(bid);
          changed = true;
        }
        continue;
      }
      let alreadyOwned = false;
      let alreadyStoredInAlbum = false;
      if (item.kind === 'souvenir' || item.kind === 'specialtyPack') {
        alreadyOwned = hasSpecialty(state, item);
      } else if (item.kind === 'photo') {
        const pid = item.photoId ?? '';
        alreadyStoredInAlbum = Boolean(
          (pid && (
            (opts?.existingPhotoIds && (opts.existingPhotoIds.has(pid) || (item.fileRef ? opts.existingPhotoIds.has(item.fileRef) : false)))
            || pinnedPhotos.some((p) => p.photoId === pid)
          )),
        );
      } else if (item.kind === 'tasteNote') {
        if (archivedNotes.some((n) => n.bundleItemId === bid)) {
          skipped += 1;
          comp.ackedReturnItemIds.push(bid);
          ackedItems.add(bid);
          changed = true;
          continue;
        }
      }
      const entry: UnpackQueueItem = {
        ...item,
        tripId: item.tripId ?? bundle.tripId,
        kind: item.kind,
        status: 'queued',
        queuedAtMs: nowMs,
        ...(alreadyOwned ? { alreadyOwned: true } : {}),
        ...(alreadyStoredInAlbum ? { alreadyStoredInAlbum: true } : {}),
        ...(bundle.returnAt ? { returnAt: bundle.returnAt } : {}),
      };
      queue.push(entry);
      queueKeys.add(bid);
      queueKeys.add(pk);
      comp.ackedReturnItemIds.push(bid);
      ackedItems.add(bid);
      enqueued += 1;
      changed = true;
    }
    /*
     * 整趟 ACK 仅在「该趟全部条目」都已逐项确认（入队或已 ACK/去重确认）后才写；
     * 任一条目未确认则保留该趟在 Journey pendingReturnBundles（仅裁剪已确认条目）。
     */
    const allItemsConfirmed = itemIds.length > 0 && itemIds.every((id) => ackedItems.has(id));
    if (allItemsConfirmed) {
      comp.ackedReturnTripIds.push(bundle.tripId);
      ackedTrips.add(bundle.tripId);
    }
    setQueue(state, queue);
    changed = true;
    trips.push({ tripId: bundle.tripId, enqueued, skipped, itemIds, tripAcked: allItemsConfirmed });
  }
  setQueue(state, queue);
  return { changed, trips };
}

function ensureHomeDecor(state: LifeState): NonNullable<LifeState['homeDecor']> {
  if (!state.homeDecor) {
    state.homeDecor = { ownedIds: [], placed: {}, honorCabinet: [], photoWallIds: [] };
  }
  if (!Array.isArray(state.homeDecor.honorCabinet)) state.homeDecor.honorCabinet = [];
  if (!Array.isArray(state.homeDecor.photoWallIds)) state.homeDecor.photoWallIds = [];
  return state.homeDecor;
}

function finishItem(state: LifeState, item: UnpackQueueItem, patch: Record<string, unknown>, physicalKeyValue: string, nowMs: number): void {
  const queue = queueOf(state).filter((q) => q.bundleItemId !== item.bundleItemId);
  setQueue(state, queue);
  extraList(state, 'unpackedHistory').push({
    ...patch,
    bundleItemId: item.bundleItemId,
    tripId: item.tripId,
    kind: item.kind,
    physicalKey: physicalKeyValue,
    unpackedAtMs: patch.unpackedAtMs ?? nowMs,
  });
}

/**
 * 单 44：归途纪念品上柜（按独立实例处理：已有同名未锁库存时只锁对应实例/拆出 1 件，
 * 绝不按同名或 catalogId 错锁已有未锁库存；失败时零锁物、队列完整保留）。
 */
function placeQueueSouvenir(state: LifeState, item: UnpackQueueItem, nowMs: number): { ok: boolean; errorCode?: string; reason?: string; slotId?: string } {
  const bag = state.specialties ?? [];
  const slotOf = (id: string): string | undefined => (state.homeDecor?.honorCabinet ?? [])
    .find((e) => e.kind === 'souvenir' && (e.sourceId ?? e.id) === id)?.id;
  let sp: SpecialtyBagItem | undefined;
  const exactId = item.instanceId ?? item.itemId;
  if (exactId) {
    const exact = bag.find((x) => x.id === exactId);
    if (exact) {
      if (exact.lockedInCabinet) {
        const existingSlot = slotOf(exact.id);
        if (existingSlot) return { ok: true, slotId: existingSlot };
        exact.lockedInCabinet = false;
      }
      sp = exact;
    }
  } else {
    sp = bag.find((x) => !x.lockedInCabinet && exactSpecialtyMatch(x, item));
    if (!sp) {
      const lockedMatches = bag.filter((x) => x.lockedInCabinet && exactSpecialtyMatch(x, item));
      for (const cand of lockedMatches) {
        const existingSlot = slotOf(cand.id);
        if (existingSlot) return { ok: true, slotId: existingSlot };
      }
      if (lockedMatches.length > 0) {
        sp = lockedMatches[0]!;
        sp.lockedInCabinet = false;
      }
    }
  }
  let created = false;
  if (!sp) {
    if (item.alreadyOwned) {
      /* 入队时已持有、如今实物已消耗/售出：绝不凭空造第二件。 */
      return { ok: false, errorCode: 'ALREADY_OWNED_MISSING', reason: '这件归途纪念品入队时已确认在背包里，但对应实物已不在（可能已使用或售出），不能凭空再造一件。' };
    }
    const cabId = item.instanceId ?? item.catalogId ?? item.bundleItemId;
    const catDef = item.catalogId ? CITY_SPECIALTIES.find((x) => x.id === item.catalogId) : undefined;
    sp = {
      id: uniqueSpecialtyId(bag, cabId),
      catalogId: item.catalogId ?? catDef?.id ?? cabId,
      name: item.name ?? catDef?.name ?? '旅途纪念品',
      city: item.city ?? '旅途',
      category: 'souvenir',
      charges: 1,
      ...(item.nonResellable ? { nonResellable: true } : {}),
      ...(item.tripId ? { tripId: item.tripId } : {}),
      ...(catDef?.stallCategory ? { stallCategory: catDef.stallCategory } : {}),
    };
    state.specialties = [...bag, sp];
    created = true;
  }
  const res = applyCabinetPlace(state, 'honor', `souvenir:${sp.id}`, new Date(nowMs));
  if (res.ok) return res;
  if (created) state.specialties = (state.specialties ?? []).filter((x) => x.id !== sp!.id);
  /* 同一实例已在柜里：视为已陈列成功（只结清队列，不重复占格）。 */
  if (res.errorCode === 'ALREADY_PLACED') {
    const existing = slotOf(sp.id);
    if (existing) return { ok: true, slotId: existing };
  }
  return res;
}

/**
 * 单 44：雅集奖杯上柜一律写 kind:'trophy' + sourceId=unpackItemId（绝不进 state.specialties）；
 * 奖杯当时仍在 unpackQueue 时由 applyCabinetPlace 同步结清队列并记入 unpackedHistory。
 */
function placeQueueTrophy(state: LifeState, bundleItemId: string, nowMs: number): { ok: boolean; errorCode?: string; reason?: string; slotId?: string } {
  const res = applyCabinetPlace(state, 'honor', `trophy:${bundleItemId}`, new Date(nowMs));
  if (res.ok) return res;
  if (res.errorCode === 'ALREADY_PLACED') {
    const existing = (state.homeDecor?.honorCabinet ?? []).find((e) => e.kind === 'trophy' && (e.sourceId ?? e.id) === bundleItemId);
    if (existing) {
      /* 已锁在柜里：幂等结清仍滞留在队列里的同一条目，不重复占格。 */
      const comp = state.dlcCompanion as unknown as Record<string, unknown> | undefined;
      if (comp && Array.isArray(comp.unpackQueue)) {
        const queue = comp.unpackQueue as Record<string, unknown>[];
        const idx = queue.findIndex((q) => q && q.bundleItemId === bundleItemId
          && (q.kind === 'souvenir' || q.kind === 'trophy'));
        if (idx >= 0) {
          const [queued] = queue.splice(idx, 1);
          if (!Array.isArray(comp.unpackedHistory)) comp.unpackedHistory = [];
          const hist = comp.unpackedHistory as Record<string, unknown>[];
          if (!hist.some((h) => h && h.bundleItemId === bundleItemId)) {
            const qScore = Number(queued.score);
            hist.push({
              bundleItemId,
              tripId: queued.tripId,
              kind: 'trophy',
              sourceId: bundleItemId,
              physicalKey: `trophy:${bundleItemId}`,
              unpackAction: 'display_cabinet',
              unpackedAtMs: nowMs,
              instanceId: queued.instanceId,
              name: queued.name,
              ...(Number.isFinite(qScore) ? { score: qScore } : {}),
              track: typeof queued.track === 'string' ? queued.track : '',
            });
          }
        }
      }
      return { ok: true, slotId: existing.id };
    }
  }
  return res;
}

/** `life_journey_unpack` 核心动作（纯状态操作，调用方负责落盘与广播）。 */
export function unpackJourneyItem(
  state: LifeState,
  action: JourneyUnpackAction,
  bundleItemId: string,
  nowMs: number,
): JourneyUnpackResult {
  const queue = queueOf(state);
  if (action === 'inspect') {
    return {
      ok: true,
      action,
      text: queue.length
        ? `归途待拆箱 ${queue.length} 件：${queue.map((q) => `${q.bundleItemId}（${q.kind}${q.name ? `·${q.name}` : q.dishName ? `·${q.dishName}` : q.photoId ? `·${q.photoId}` : ''}）`).join('；')}`
        : '归途待拆箱队列是空的。',
      queue,
    };
  }
  if (!bundleItemId) {
    return { ok: false, errorCode: 'MISSING_BUNDLE_ITEM_ID', text: '请用 bundleItemId 指定要拆箱的归途条目（可先用 inspect 查看队列）。', action };
  }
  const idx = queue.findIndex((q) => q.bundleItemId === bundleItemId);
  if (idx < 0) {
    return { ok: false, errorCode: 'BUNDLE_ITEM_NOT_FOUND', text: `待拆箱队列里没有条目「${bundleItemId}」。`, action };
  }
  const item = queue[idx]!;
  const pk = physicalKey(item);
  if ((item.kind === 'souvenir' || item.kind === 'specialtyPack')
    && [item.instanceId, item.itemId].some(id => typeof id === 'string' && state.retiredSpecialtyIds?.includes(id.trim().toLowerCase()))) {
    return { ok: false, errorCode: 'AMBIGUOUS_ITEM', text: '旧特产实例号重复，未拆箱或入柜，原条目仍在队列。请核对背包和来源。', action };
  }

  if (action === 'display_cabinet') {
    if (item.kind !== 'souvenir') {
      return { ok: false, errorCode: 'WRONG_ITEM_KIND', text: `「${bundleItemId}」不是纪念品，不能锁进荣誉展柜。`, action };
    }
    const isTrophy = /^(hc-|hobby-comp)/.test(String(item.tripId ?? ''))
      || /^(hc-|hobby-comp)/.test(String(item.instanceId ?? item.catalogId ?? ''));
    const res = isTrophy
      ? placeQueueTrophy(state, bundleItemId, nowMs)
      : placeQueueSouvenir(state, item, nowMs);
    if (!res.ok) {
      return { ok: false, errorCode: res.errorCode ?? 'CABINET_ERROR', text: res.reason ?? '这次没能放进荣誉展柜，条目完整保留在待拆箱队列里。', action, item: { ...item }, queue };
    }
    if (!isTrophy) finishItem(state, item, { unpackAction: 'display_cabinet', lockedInCabinet: true }, pk, nowMs);
    const placed = (state.homeDecor?.honorCabinet ?? []).find((e) => e.id === res.slotId);
    return {
      ok: true,
      action,
      text: `已把「${placed?.title ?? item.name ?? bundleItemId}」锁进荣誉展柜（${state.homeDecor?.honorCabinet.length ?? 0}/6 格${item.nonResellable ? '，保留不可转卖' : ''}）。`,
      item: {
        bundleItemId: item.bundleItemId,
        instanceId: res.slotId,
        lockedInCabinet: true,
        nonResellable: Boolean(placed?.nonResellable ?? item.nonResellable),
        honorCabinetCount: state.homeDecor?.honorCabinet.length ?? 0,
      },
      queue: queueOf(state),
    };
  }

  if (action === 'pin_photo') {
    if (item.kind !== 'photo') {
      return { ok: false, errorCode: 'WRONG_ITEM_KIND', text: `「${bundleItemId}」不是归途照片，无法挂照片墙。`, action };
    }
    const photoId = item.photoId ?? bundleItemId;
    const decor = ensureHomeDecor(state);
    const pins = extraList(state, 'pinnedReturnPhotos');
    const existingPin = pins.find((p) => p.photoId === photoId);
    if (!existingPin) {
      pins.push({
        bundleItemId: item.bundleItemId,
        tripId: item.tripId,
        photoId,
        ...(item.fileRef ? { fileRef: item.fileRef } : {}),
        ...(item.cityId ? { cityId: item.cityId } : {}),
        ...(item.city ? { city: item.city } : {}),
        ...(item.dateKey ? { dateKey: item.dateKey } : {}),
        caption: item.caption ?? '',
        storyText: item.storyText ?? '',
        sceneTags: Array.isArray(item.sceneTags) ? [...item.sceneTags] : [],
        pinnedAtMs: nowMs,
      });
    } else {
      if (!existingPin.cityId && item.cityId) existingPin.cityId = item.cityId;
      if (!existingPin.city && item.city) existingPin.city = item.city;
      if (!existingPin.dateKey && item.dateKey) existingPin.dateKey = item.dateKey;
    }
    const evictedIds: string[] = [];
    if (!decor.photoWallIds.includes(photoId)) {
      decor.photoWallIds.push(photoId);
    }
    if (decor.photoWallIds.length > 6) {
      const dropCount = decor.photoWallIds.length - 6;
      evictedIds.push(...decor.photoWallIds.slice(0, dropCount));
      decor.photoWallIds = decor.photoWallIds.slice(-6);
    }
    const evicted = evictedIds.map((eid) => {
      const found = pins.find((p) => p.photoId === eid || p.bundleItemId === eid);
      const tags = Array.isArray(found?.sceneTags) ? (found.sceneTags as string[]).filter(Boolean) : [];
      const title = String(found?.caption || (tags.length ? tags.slice(0, 2).join('·') : '') || eid);
      return { id: eid, title };
    });
    const evictedNote = evicted.length
      ? `墙面已满（${decor.photoWallIds.length}/6），已自动撤下最早挂上的${evicted.map((e) => `「${e.title}」`).join('、')}为新照腾位。`
      : '';
    finishItem(state, item, { unpackAction: 'pin_photo', pinnedPhotoId: photoId, pinnedCaption: item.caption ?? '', pinnedSceneTags: item.sceneTags ?? [], pinnedAtMs: existingPin?.pinnedAtMs ?? nowMs }, pk, nowMs);
    return {
      ok: true,
      action,
      text: `已把「${item.caption || photoId}」挂上软木照片墙（墙面当前 ${decor.photoWallIds.length}/6 张；仅文字摘要与场景标签，不杜撰像素）。${evictedNote}`,
      item: {
        bundleItemId: item.bundleItemId,
        photoId,
        caption: item.caption ?? '',
        storyText: item.storyText ?? '',
        sceneTags: item.sceneTags ?? [],
        pinnedToWall: decor.photoWallIds.includes(photoId),
        wallCount: decor.photoWallIds.length,
        wallCap: 6,
        ...(evictedIds.length ? { evictedIds, evicted } : {}),
      },
      queue: queueOf(state),
    };
  }

  if (action === 'archive_note') {
    if (item.kind !== 'tasteNote') {
      return { ok: false, errorCode: 'WRONG_ITEM_KIND', text: `「${bundleItemId}」不是寻味灵感笔记。`, action };
    }
    const notes = extraList(state, 'archivedTasteNotes');
    const existing = notes.find((n) => n.bundleItemId === item.bundleItemId);
    let gain = 0;
    if (!existing) {
      const base = Math.max(0.25, Math.min(2, (Number(item.cookingExpGain) || 1) / 4));
      if (state.knowledgeSystem) {
        addKnowledgeProgress(state.knowledgeSystem, base, 'cooking', nowMs);
      }
      state.knowledge = Math.max(0, Math.round(((Number(state.knowledge) || 0) + base) * 1000) / 1000);
      gain = base;
      notes.push({
        bundleItemId: item.bundleItemId,
        tripId: item.tripId,
        dishName: item.dishName ?? '',
        city: item.city ?? '',
        noteText: item.noteText ?? '',
        cookingExpGain: item.cookingExpGain ?? 1,
        gained: gain,
        archivedAtMs: nowMs,
      });
    }
    finishItem(state, item, { unpackAction: 'archive_note', archivedNote: true, cookingExpGained: gain }, pk, nowMs);
    return {
      ok: true,
      action,
      gain,
      text: existing
        ? `寻味笔记「${item.dishName || bundleItemId}」已归档过，本次不重复加厨艺学识。`
        : `已归档寻味笔记「${item.dishName || bundleItemId}」，厨艺学识 +${gain}。`,
      item: { bundleItemId: item.bundleItemId, dishName: item.dishName ?? '', noteText: item.noteText ?? '', city: item.city ?? '', cookingExpGain: gain },
      queue: queueOf(state),
    };
  }

  if (action === 'unpack_specialty') {
    if (item.kind !== 'specialtyPack') {
      return { ok: false, errorCode: 'WRONG_ITEM_KIND', text: `「${bundleItemId}」不是便携特产包。`, action };
    }
    const iid = item.itemId ?? item.instanceId ?? bundleItemId;
    const existing = (state.specialties ?? []).find((x) => x.id === iid)
      ?? (state.specialties ?? []).find((x) => exactSpecialtyMatch(x, item));
    let added = false;
    let target: SpecialtyBagItem;
    if (existing) {
      if (item.nonResellable) existing.nonResellable = true;
      target = existing;
    } else {
      const catalogId = item.catalogId ?? item.itemId ?? iid;
      const catDef = CITY_SPECIALTIES.find((x) => x.id === catalogId)
        ?? CITY_SPECIALTIES.find((x) => x.name === item.name && (!item.city || x.city === item.city));
      target = {
        id: iid,
        catalogId: catDef?.id ?? catalogId,
        name: item.name ?? catDef?.name ?? '便携特产',
        city: item.city ?? catDef?.city ?? '旅途',
        category: (catDef?.category as SpecialtyBagItem['category']) ?? 'snack',
        charges: Math.max(1, Math.round(Number(item.charges) || 1)),
        ...(item.nonResellable ? { nonResellable: true } : {}),
        ...(item.tripId ? { tripId: item.tripId } : {}),
        ...(catDef?.stallCategory ? { stallCategory: catDef.stallCategory } : {}),
      };
      state.specialties = state.specialties ?? [];
      state.specialties.push(target);
      added = true;
    }
    finishItem(state, item, { unpackAction: 'unpack_specialty', added, nonResellable: Boolean(target.nonResellable) }, pk, nowMs);
    return {
      ok: true,
      action,
      added,
      text: added
        ? `拆开便携特产包，「${target.name}」已放进背包${target.nonResellable ? '（不可转卖）' : ''}。`
        : `「${target.name}」已在背包里（按实例去重），未重复添加。`,
      item: { bundleItemId: item.bundleItemId, itemId: target.id, name: target.name, city: target.city, charges: target.charges, nonResellable: Boolean(target.nonResellable), added },
      queue: queueOf(state),
    };
  }

  return { ok: false, errorCode: 'UNKNOWN_ACTION', text: `不支持的拆箱动作「${String(action)}」。`, action };
}
