/**
 * 二期大 DLC（伴居・寻味・本色）共享状态底座。
 *
 * 开关由配置 `dlcCompanionEnabled`（默认 false）控制；关闭时本结构只随存档保留，
 * 不触发任何日常扣费或事件推送。结构内字段为后续 37/38/39 单预留，当前单 36 先落地
 * 居家宠物与文本作品元数据。
 */

export interface BusyLease {
  id?: string;
  source?: string;
  reason?: string;
  startedAtMs?: number;
  untilMs?: number;
  [key: string]: unknown;
}

export interface PetBoardingState {
  active: boolean;
  tripKey: string;
  startedAtMs: number;
  chargedDays: number;
  lastSettledAtMs: number;
  mode: 'travel' | 'offline';
}

export interface PetRecord {
  id: string;
  breed: string;
  name: string;
  adoptedAtMs: number;
  intimacy: number;
  lastFedAtMs?: number;
  lastPetAtMs?: number;
  fedDays?: string[];
  toys: string[];
}

export interface DlcCompanionPetsState {
  owned: PetRecord[];
  boarding: PetBoardingState | null;
  pushLog?: Record<string, { day: string; count: number }>;
}

export interface CompanionArtifactRecord {
  id: string;
  title: string;
  dateKey: string;
  summary: string;
  updatedAtMs?: number;
}

export interface DlcCompanionState {
  pets: DlcCompanionPetsState;
  artifacts: CompanionArtifactRecord[];
  styleProfile?: Record<string, unknown> | null;
  hobbies?: unknown[];
  competitions?: unknown[];
  unpackQueue?: unknown[];
  creativeQuota?: Record<string, unknown>;
  ackedReturnTripIds: string[];
  ackedReturnItemIds: string[];
  /** 单 37：归途拆箱归档（按 bundleItemId 幂等）与挂墙照片绑定。 */
  archivedTasteNotes?: unknown[];
  pinnedReturnPhotos?: unknown[];
  unpackedHistory?: unknown[];
  [key: string]: unknown;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function cloneJsonish<T>(raw: T): T {
  if (raw === null || raw === undefined) return raw;
  try {
    return JSON.parse(JSON.stringify(raw)) as T;
  } catch {
    return raw;
  }
}

function normStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const x of raw) {
    if (typeof x !== 'string') continue;
    const s = x.trim();
    if (!s || out.includes(s)) continue;
    out.push(s);
  }
  return out;
}

export function defaultDlcCompanionPetsState(): DlcCompanionPetsState {
  return { owned: [], boarding: null, pushLog: {} };
}

export function defaultDlcCompanionState(): DlcCompanionState {
  return {
    pets: defaultDlcCompanionPetsState(),
    artifacts: [],
    styleProfile: null,
    hobbies: [],
    competitions: [],
    unpackQueue: [],
    creativeQuota: {},
    ackedReturnTripIds: [],
    ackedReturnItemIds: [],
    archivedTasteNotes: [],
    pinnedReturnPhotos: [],
    unpackedHistory: [],
  };
}

export function normBusyLease(raw: unknown): BusyLease | null {
  if (!isPlainObject(raw)) return null;
  return cloneJsonish(raw) as BusyLease;
}

function normPetRecord(raw: unknown): PetRecord | null {
  if (!isPlainObject(raw)) return null;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const breed = typeof raw.breed === 'string' ? raw.breed.trim() : '';
  if (!id || !breed) return null;
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 40) : '小宠';
  const adoptedAtMs = Number.isFinite(Number(raw.adoptedAtMs)) ? Math.max(0, Math.round(Number(raw.adoptedAtMs))) : 0;
  const intimacyRaw = Number(raw.intimacy);
  const intimacy = Number.isFinite(intimacyRaw) ? Math.max(0, Math.min(100, Math.round(intimacyRaw * 100) / 100)) : 10;
  const lastFedAtMs = Number.isFinite(Number(raw.lastFedAtMs)) ? Math.max(0, Math.round(Number(raw.lastFedAtMs))) : undefined;
  const lastPetAtMs = Number.isFinite(Number(raw.lastPetAtMs)) ? Math.max(0, Math.round(Number(raw.lastPetAtMs))) : undefined;
  return {
    id,
    breed,
    name,
    adoptedAtMs,
    intimacy,
    ...(lastFedAtMs !== undefined ? { lastFedAtMs } : {}),
    ...(lastPetAtMs !== undefined ? { lastPetAtMs } : {}),
    ...(Array.isArray(raw.fedDays) ? { fedDays: normStringArray(raw.fedDays).slice(-30) } : {}),
    toys: normStringArray(raw.toys),
  };
}

function normBoarding(raw: unknown): PetBoardingState | null {
  if (!isPlainObject(raw)) return null;
  const mode: PetBoardingState['mode'] = raw.mode === 'offline' ? 'offline' : 'travel';
  const tripKey = typeof raw.tripKey === 'string' ? raw.tripKey.trim().slice(0, 120) : '';
  const startedAtMs = Number(raw.startedAtMs);
  const lastSettledAtMs = Number(raw.lastSettledAtMs);
  if (!tripKey || !Number.isFinite(startedAtMs) || !Number.isFinite(lastSettledAtMs)) return null;
  const chargedRaw = Number(raw.chargedDays);
  const chargedDays = Number.isFinite(chargedRaw)
    ? Math.max(0, Math.min(7, Math.round(chargedRaw)))
    : 0;
  return {
    active: raw.active === true,
    tripKey,
    startedAtMs: Math.max(0, Math.round(startedAtMs)),
    chargedDays,
    lastSettledAtMs: Math.max(0, Math.round(lastSettledAtMs)),
    mode,
  };
}

function normPetsState(raw: unknown): DlcCompanionPetsState {
  if (Array.isArray(raw)) {
    // 兼容早期仅存数组的形态：保留宠物数组，托管位为空。
    const owned = raw.map(normPetRecord).filter((x): x is PetRecord => Boolean(x));
    return { owned, boarding: null, pushLog: {} };
  }
  if (!isPlainObject(raw)) return defaultDlcCompanionPetsState();
  const rawOwned = Array.isArray(raw.owned) ? raw.owned : Array.isArray(raw.list) ? raw.list : Array.isArray(raw.pets) ? raw.pets : [];
  const owned = rawOwned.map(normPetRecord).filter((x): x is PetRecord => Boolean(x));
  const rawPushLog = isPlainObject(raw.pushLog) ? raw.pushLog : {};
  const pushLog: Record<string, { day: string; count: number }> = {};
  for (const [k, v] of Object.entries(rawPushLog)) {
    if (!k || !isPlainObject(v)) continue;
    const day = typeof v.day === 'string' ? v.day : '';
    const count = Number(v.count);
    if (!day || !Number.isFinite(count) || count <= 0) continue;
    pushLog[k] = { day, count: Math.max(0, Math.round(count)) };
  }
  const extraPets = cloneJsonish(raw) as Record<string, unknown>;
  return {
    ...extraPets,
    owned: owned.slice(0, 2),
    boarding: normBoarding(raw.boarding),
    pushLog,
  };
}

function normArtifacts(raw: unknown): CompanionArtifactRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: CompanionArtifactRecord[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const outRec = {
      ...(cloneJsonish(item) as Record<string, unknown>),
      id,
      title: typeof item.title === 'string' ? item.title.trim().slice(0, 120) : id,
      dateKey: typeof item.dateKey === 'string' ? item.dateKey.trim().slice(0, 16) : '',
      summary: typeof item.summary === 'string' ? item.summary.trim().slice(0, 240) : '',
      ...(Number.isFinite(Number(item.updatedAtMs)) ? { updatedAtMs: Math.max(0, Math.round(Number(item.updatedAtMs))) } : {}),
    };
    out.push(outRec as unknown as CompanionArtifactRecord);
  }
  return out;
}

export function normDlcCompanionState(raw: unknown): DlcCompanionState {
  const base = defaultDlcCompanionState();
  if (!isPlainObject(raw)) return base;
  /* 冗余字段原样保留，避免后续单写入的状态被旧版本 normalize 抹掉。 */
  const extra = cloneJsonish(raw) as Record<string, unknown>;
  const preserve = (v: unknown, fallback: unknown): unknown => {
    if (v === undefined || v === null) return fallback;
    return cloneJsonish(v);
  };
  const out: DlcCompanionState = {
    ...extra,
    pets: normPetsState(raw.pets),
    artifacts: normArtifacts(raw.artifacts),
    styleProfile: isPlainObject(raw.styleProfile) || Array.isArray(raw.styleProfile)
      ? (cloneJsonish(raw.styleProfile) as Record<string, unknown>)
      : preserve(raw.styleProfile, null),
    hobbies: preserve(raw.hobbies, []) as unknown[],
    competitions: preserve(raw.competitions, []) as unknown[],
    unpackQueue: preserve(raw.unpackQueue, []) as unknown[],
    creativeQuota: isPlainObject(raw.creativeQuota) || Array.isArray(raw.creativeQuota)
      ? (cloneJsonish(raw.creativeQuota) as Record<string, unknown>)
      : preserve(raw.creativeQuota, {}),
    ackedReturnTripIds: normStringArray(raw.ackedReturnTripIds),
    ackedReturnItemIds: normStringArray(raw.ackedReturnItemIds),
    archivedTasteNotes: preserve(raw.archivedTasteNotes, []) as unknown[],
    pinnedReturnPhotos: preserve(raw.pinnedReturnPhotos, []) as unknown[],
    unpackedHistory: preserve(raw.unpackedHistory, []) as unknown[],
  };
  return out;
}
