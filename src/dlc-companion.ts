/**
 * 二期大 DLC（伴居・寻味・本色）共享状态底座。
 *
 * 开关由配置 `dlcCompanionEnabled`（默认 true）控制；关闭时本结构只随存档保留，
 * 不触发任何日常扣费或事件推送。结构内字段为后续 37/38/39 单预留，当前单 36 先落地
 * 居家宠物与文本作品元数据。
 */

export interface BusyLease {
  leaseId: string;
  kind: string;
  mode: 'exclusive' | 'duty-break';
  /** ISO 时刻；到期后自动失效（normalize 时按 now 丢弃）。 */
  until: string;
  label?: string;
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

/** 居家宠物照看帮手（按只按天计费，只扣自有资金；mode=off 表示已停雇）。 */
export interface PetSitterState {
  mode: 'off' | 'feed' | 'full';
  hiredAtMs: number;
  /** 结算锚点（本地日）；停免/关闭开关时推进，重开不追扣。 */
  lastRunDay: string;
  lastSummary: string;
}

export interface DlcCompanionPetsState {
  owned: PetRecord[];
  boarding: PetBoardingState | null;
  pushLog?: Record<string, { day: string; count: number }>;
  sitter?: PetSitterState | null;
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
  /** 单 39：离线/无 Hub petId 时的稳定参赛主体 UUID（首次参赛生成）。 */
  localEntrantId?: string;
  /** 单 39：爱好活动完工幂等台账（taskId -> 结算记录）。 */
  hobbySettlements?: Record<string, unknown>;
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

/**
 * 归一化顶层 busyLease（单 36 预留 / 单 39 使用）。
 * - 过期（until <= now）自动失效并返回 null；
 * - 未过期跨重启保留；兼容旧形态 id/source/untilMs 字段并统一到 canonical 形状。
 */
export function normBusyLease(raw: unknown, nowMs?: number): BusyLease | null {
  if (!isPlainObject(raw)) return null;
  const pickStr = (v: unknown, max = 160): string =>
    `${typeof v === 'string' ? v : (typeof v === 'number' && Number.isFinite(v) ? String(v) : '')}`.trim().slice(0, max);
  const leaseId = pickStr(raw.leaseId) || pickStr(raw.id) || pickStr(raw.source);
  const kind = pickStr(raw.kind) || pickStr(raw.source) || 'busy';
  if (!leaseId || !kind) return null;
  const modeRaw = raw.mode;
  const mode: BusyLease['mode'] | null = modeRaw === 'duty-break'
    ? 'duty-break'
    : modeRaw === 'exclusive'
      ? 'exclusive'
      : modeRaw === undefined
        ? 'exclusive'
        : null;
  if (!mode) return null;
  let untilMs = NaN;
  if (typeof raw.until === 'string') untilMs = Date.parse(raw.until);
  else if (typeof raw.until === 'number') untilMs = raw.until;
  if (!Number.isFinite(untilMs) && Number.isFinite(Number(raw.untilMs))) untilMs = Number(raw.untilMs);
  if (!Number.isFinite(untilMs)) return null;
  if (nowMs !== undefined && Number.isFinite(nowMs) && untilMs <= nowMs) return null;
  const label = pickStr(raw.label, 80);
  return {
    ...(cloneJsonish(raw) as Record<string, unknown>),
    leaseId,
    kind,
    mode,
    until: new Date(untilMs).toISOString(),
    ...(label ? { label } : {}),
  } as BusyLease;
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

function normSitter(raw: unknown): PetSitterState | null {
  if (!isPlainObject(raw) || (raw.mode !== 'off' && raw.mode !== 'feed' && raw.mode !== 'full')) return null;
  return {
    mode: raw.mode,
    hiredAtMs: Number.isFinite(Number(raw.hiredAtMs)) ? Math.max(0, Math.round(Number(raw.hiredAtMs))) : 0,
    lastRunDay: typeof raw.lastRunDay === 'string' ? raw.lastRunDay.trim().slice(0, 10) : '',
    lastSummary: typeof raw.lastSummary === 'string' ? raw.lastSummary.trim().slice(0, 240) : '',
  };
}

function normPetsState(raw: unknown): DlcCompanionPetsState {
  if (Array.isArray(raw)) {
    // 兼容早期仅存数组的形态：保留宠物数组，托管位为空。
    const owned = raw.map(normPetRecord).filter((x): x is PetRecord => Boolean(x));
    return { owned, boarding: null, pushLog: {}, sitter: null };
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
    sitter: normSitter(raw.sitter),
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
