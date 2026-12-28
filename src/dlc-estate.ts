/**
 * 一期庄园扩展（农牧/厨艺/鱼的小店）内置可开关状态与 `frozen_at` 逻辑时钟冬眠引擎。
 *
 * 设计约束：
 *   - 抽象熟练度 `coreProficiency` 留存本体，停用扩展后保留；
 *   - 关闭扩展时冻结全部租赁/雇员/健康冷却/小店状态（写入 `frozenAt`），绝不产生离线追扣；
 *   - 重新开启时按 `resumed_at - frozen_at` 整体平移全部定时锚点，实现零惩罚无损续玩。
 */

export interface CoreProficiency {
  agriExp: number;
  ranchExp: number;
  agriHours: number;
  ranchHours: number;
}

export interface DlcLeaseAnchor {
  id: string;
  kind: 'farm' | 'ranch' | 'shop';
  name: string;
  billingMode: 'daily' | 'monthly' | 'annual_monthly';
  startedAt: string;
  nextBillingAt: string;
  expiresAt?: string;
  depositPaid: number;
  monthlyRent: number;
  status: 'active' | 'hibernating' | 'ended';
}

export interface DlcStaffContract {
  id: string;
  role: string;
  payPerHalfMonth: number;
  startedAt: string;
  nextPayAt: string;
  status: 'active' | 'hibernating';
  /** 签约时占用闲暇原日额度的凭据键：未消费即解约时按原合同只释放未消费部分一次。 */
  curiositySpendKey?: string;
}

export interface DlcCuisineProgress {
  primary: string | null;
  secondary: string | null;
  unlockedIds: string[];
  masteryExp: Record<string, number>;
  lastRespecAt?: string | null;
}

export interface DlcNpcSalesLedger {
  dateKey: string;
  count: number;
  revenue: number;
  trades?: number;
}

export interface DlcShopState {
  status: 'none' | 'open' | 'hibernating';
  shopId?: string;
  /** 小店当前挂在 Hub 的哪个城邦 townId（迁居同步与错位自愈核对用）。 */
  townId?: string;
  shopType?: string;
  sizeTier?: 'small' | 'medium' | 'large';
  name?: string;
  starRating?: number;
  /** 缓存归属的 Hub 服地址与当前宠 petId：换服/换宠后旧缓存一律视为无缓存。 */
  hubUrl?: string;
  ownerPetId?: string;
  /** 上次同步时的在架货品数量（重载后无内存缓存时仍能准确报在架数）。 */
  itemCount?: number;
  frozenListingIds?: string[];
  lastSyncedAt?: string;
  hibernatedByDlc?: boolean;
  pendingSyncStatus?: 'open' | 'hibernating' | null;
  /** 本次自动同步已尝试写入的店况版本。断线重试不能拿新版覆盖他处更新。 */
  pendingSyncRevision?: string;
  /** 最近一次换业态时间戳（ms），用于 7 天冷却校验。 */
  lastTypeChangedAtMs?: number;
}

export interface DlcEstateState {
  schemaVersion: 1;
  enabled: boolean;
  frozenAt: string | null;
  lastResumedAt: string | null;
  totalFrozenMs: number;
  farmLeases: DlcLeaseAnchor[];
  staffContracts: DlcStaffContract[];
  animalHealthCooldowns: Record<string, string>;
  cuisines: DlcCuisineProgress;
  npcSalesLedger: DlcNpcSalesLedger;
  shop: DlcShopState;
  hibernatedJobBackup?: { id: string; what: string; daily: number } | null;
}

export interface DlcEstateHostState {
  dlcEstate?: DlcEstateState;
  coreProficiency?: CoreProficiency;
  farm?: {
    plots?: {
      plantedAt?: string;
      matureAt?: string;
      wateredAt?: string;
      wateredDay?: string;
      fertilizer?: { id: string; appliedAtMs: number };
    }[];
  };
  ranch?: {
    pens?: {
      startedAt?: string;
      matureAt?: string;
      lastCollectedAt?: string;
      fedAt?: string;
      fedDay?: string;
      immuneUntil?: string;
      feed?: { id: string; appliedAtMs: number; expiresAtMs: number };
      sick?: { kind: 'droopy' | 'mild_cold'; label: string; sinceAt: string; clinicFee: number } | null;
    }[];
  };
  job: {
    id?: string;
    what: string;
    daily: number;
    days: number;
    certs: string[];
    lastAt: string;
  };
}

export function defaultCoreProficiency(): CoreProficiency {
  return { agriExp: 0, ranchExp: 0, agriHours: 0, ranchHours: 0 };
}

export function normCoreProficiency(raw: unknown): CoreProficiency {
  if (!raw || typeof raw !== 'object') return defaultCoreProficiency();
  const o = raw as Partial<CoreProficiency>;
  const safePos = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v) * 100) / 100 : 0);
  return {
    agriExp: safePos(o.agriExp),
    ranchExp: safePos(o.ranchExp),
    agriHours: safePos(o.agriHours),
    ranchHours: safePos(o.ranchHours),
  };
}

export function defaultDlcEstateState(enabled = false): DlcEstateState {
  return {
    schemaVersion: 1,
    enabled,
    frozenAt: null,
    lastResumedAt: null,
    totalFrozenMs: 0,
    farmLeases: [],
    staffContracts: [],
    animalHealthCooldowns: {},
    cuisines: {
      primary: null,
      secondary: null,
      unlockedIds: [],
      masteryExp: {},
      lastRespecAt: null,
    },
    npcSalesLedger: { dateKey: '', count: 0, revenue: 0, trades: 0 },
    shop: { status: 'none' },
    hibernatedJobBackup: null,
  };
}

function normIso(v: unknown, fallback = ''): string {
  return typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : fallback;
}

function safeNonNeg(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function normDlcEstateState(raw: unknown): DlcEstateState | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Partial<DlcEstateState>;
  const enabled = Boolean(o.enabled);
  const rawFrozenAt = typeof o.frozenAt === 'string' && Number.isFinite(Date.parse(o.frozenAt)) ? o.frozenAt : null;
  const leases: DlcLeaseAnchor[] = Array.isArray(o.farmLeases)
    ? o.farmLeases
        .filter((x): x is DlcLeaseAnchor => Boolean(x && typeof x === 'object' && !Array.isArray(x) && typeof x.id === 'string'))
        .map((x) => ({
          id: x.id,
          kind: x.kind === 'ranch' || x.kind === 'shop' ? x.kind : 'farm',
          name: typeof x.name === 'string' ? x.name : x.id,
          billingMode: x.billingMode === 'daily' || x.billingMode === 'annual_monthly' ? x.billingMode : 'monthly',
          startedAt: normIso(x.startedAt, ''),
          nextBillingAt: normIso(x.nextBillingAt, ''),
          ...(typeof x.expiresAt === 'string' && Number.isFinite(Date.parse(x.expiresAt)) ? { expiresAt: x.expiresAt } : {}),
          depositPaid: safeNonNeg(x.depositPaid, 0),
          monthlyRent: safeNonNeg(x.monthlyRent, 0),
          status: x.status === 'hibernating' || x.status === 'ended' ? x.status : 'active',
        }))
    : [];
  const staff: DlcStaffContract[] = Array.isArray(o.staffContracts)
    ? o.staffContracts
        .filter((x): x is DlcStaffContract => Boolean(x && typeof x === 'object' && !Array.isArray(x) && typeof x.id === 'string'))
        .map((x) => ({
          id: x.id,
          role: typeof x.role === 'string' ? x.role : 'helper',
          payPerHalfMonth: safeNonNeg(x.payPerHalfMonth, 0),
          startedAt: normIso(x.startedAt, ''),
          nextPayAt: normIso(x.nextPayAt, ''),
          status: x.status === 'hibernating' ? 'hibernating' : 'active',
          ...(typeof x.curiositySpendKey === 'string' && x.curiositySpendKey.trim()
            ? { curiositySpendKey: x.curiositySpendKey.trim().slice(0, 160) } : {}),
        }))
    : [];
  const cooldowns: Record<string, string> = {};
  if (o.animalHealthCooldowns && typeof o.animalHealthCooldowns === 'object' && !Array.isArray(o.animalHealthCooldowns)) {
    for (const [k, v] of Object.entries(o.animalHealthCooldowns)) {
      if (k && typeof v === 'string' && Number.isFinite(Date.parse(v))) cooldowns[k] = v;
    }
  }
  const rawCui = (o.cuisines && typeof o.cuisines === 'object' && !Array.isArray(o.cuisines) ? o.cuisines : {}) as Partial<DlcCuisineProgress>;
  const mastery: Record<string, number> = {};
  if (rawCui.masteryExp && typeof rawCui.masteryExp === 'object' && !Array.isArray(rawCui.masteryExp)) {
    for (const [k, v] of Object.entries(rawCui.masteryExp)) {
      const n = Number(v);
      if (k && Number.isFinite(n) && n >= 0) mastery[k] = n;
    }
  }
  const rawSales = (o.npcSalesLedger && typeof o.npcSalesLedger === 'object' && !Array.isArray(o.npcSalesLedger) ? o.npcSalesLedger : {}) as Partial<DlcNpcSalesLedger>;
  const rawShop = (o.shop && typeof o.shop === 'object' && !Array.isArray(o.shop) ? o.shop : {}) as Partial<DlcShopState>;
  const jobBak = o.hibernatedJobBackup && typeof o.hibernatedJobBackup === 'object' && !Array.isArray(o.hibernatedJobBackup) && typeof o.hibernatedJobBackup.id === 'string'
    ? {
        id: o.hibernatedJobBackup.id,
        what: typeof o.hibernatedJobBackup.what === 'string' ? o.hibernatedJobBackup.what : '',
        daily: safeNonNeg(o.hibernatedJobBackup.daily, 0),
      }
    : null;
  const rawStar = (rawShop as { starRating?: unknown }).starRating;
  const starNum = rawStar !== null && rawStar !== '' && rawStar !== undefined
    ? Number(rawStar)
    : NaN;

  return {
    schemaVersion: 1,
    enabled,
    frozenAt: enabled ? null : rawFrozenAt,
    lastResumedAt: typeof o.lastResumedAt === 'string' && Number.isFinite(Date.parse(o.lastResumedAt)) ? o.lastResumedAt : null,
    totalFrozenMs: Math.round(safeNonNeg(o.totalFrozenMs, 0)),
    farmLeases: leases,
    staffContracts: staff,
    animalHealthCooldowns: cooldowns,
    cuisines: {
      primary: typeof rawCui.primary === 'string' ? rawCui.primary : null,
      secondary: typeof rawCui.secondary === 'string' ? rawCui.secondary : null,
      unlockedIds: Array.isArray(rawCui.unlockedIds) ? rawCui.unlockedIds.filter((x): x is string => typeof x === 'string') : [],
      masteryExp: mastery,
      lastRespecAt: typeof rawCui.lastRespecAt === 'string' && Number.isFinite(Date.parse(rawCui.lastRespecAt)) ? rawCui.lastRespecAt : null,
    },
    npcSalesLedger: {
      dateKey: typeof rawSales.dateKey === 'string' ? rawSales.dateKey : '',
      count: Math.floor(safeNonNeg(rawSales.count, 0)),
      revenue: safeNonNeg(rawSales.revenue, 0),
      trades: Math.floor(safeNonNeg(rawSales.trades, 0)),
    },
    shop: {
      status: rawShop.status === 'open' || rawShop.status === 'hibernating' ? rawShop.status : 'none',
      ...(typeof rawShop.shopId === 'string' ? { shopId: rawShop.shopId } : {}),
      ...(typeof rawShop.shopType === 'string' ? { shopType: rawShop.shopType } : {}),
      ...(rawShop.sizeTier === 'small' || rawShop.sizeTier === 'medium' || rawShop.sizeTier === 'large'
        ? { sizeTier: rawShop.sizeTier }
        : {}),
      ...(typeof rawShop.name === 'string' ? { name: rawShop.name } : {}),
      ...(Number.isFinite(starNum) ? { starRating: starNum } : {}),
      ...(typeof rawShop.hubUrl === 'string' && rawShop.hubUrl ? { hubUrl: rawShop.hubUrl } : {}),
      ...(typeof rawShop.ownerPetId === 'string' && rawShop.ownerPetId ? { ownerPetId: rawShop.ownerPetId } : {}),
      ...(typeof rawShop.itemCount === 'number' && Number.isFinite(rawShop.itemCount) && rawShop.itemCount >= 0
        ? { itemCount: Math.round(rawShop.itemCount) }
        : {}),
      ...(Array.isArray(rawShop.frozenListingIds) ? { frozenListingIds: rawShop.frozenListingIds.filter((x): x is string => typeof x === 'string') } : {}),
      ...(typeof rawShop.lastSyncedAt === 'string' ? { lastSyncedAt: rawShop.lastSyncedAt } : {}),
      ...(typeof rawShop.lastTypeChangedAtMs === 'number' && Number.isFinite(rawShop.lastTypeChangedAtMs)
        ? { lastTypeChangedAtMs: rawShop.lastTypeChangedAtMs } : {}),
      ...(typeof rawShop.hibernatedByDlc === 'boolean' ? { hibernatedByDlc: rawShop.hibernatedByDlc } : {}),
      ...(rawShop.pendingSyncStatus === 'open' || rawShop.pendingSyncStatus === 'hibernating'
        ? {
            pendingSyncStatus: rawShop.pendingSyncStatus,
            ...(typeof rawShop.pendingSyncRevision === 'string' && /^[a-f0-9]{64}$/.test(rawShop.pendingSyncRevision)
              ? { pendingSyncRevision: rawShop.pendingSyncRevision } : {}),
          }
        : {}),
    },
    hibernatedJobBackup: jobBak,
  };
}

export function isDlcEstateFrozen(state: Pick<DlcEstateHostState, 'dlcEstate'>): boolean {
  return Boolean(!state.dlcEstate?.enabled || state.dlcEstate?.frozenAt);
}

function shiftIsoByMs(iso: string | null | undefined, deltaMs: number): string | null | undefined {
  if (!iso) return iso;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms + deltaMs).toISOString();
}

export function hibernateDlcEstate(
  state: DlcEstateHostState,
  now: Date,
): { changed: boolean; frozenAt: string } {
  const est = state.dlcEstate ?? defaultDlcEstateState(false);
  state.dlcEstate = est;
  if (est.frozenAt) {
    est.enabled = false;
    return { changed: false, frozenAt: est.frozenAt };
  }
  const iso = now.toISOString();
  est.enabled = false;
  est.frozenAt = iso;
  for (const lease of est.farmLeases) {
    if (lease.status === 'active') lease.status = 'hibernating';
  }
  for (const staff of est.staffContracts) {
    if (staff.status === 'active') staff.status = 'hibernating';
  }
  if (est.shop.status === 'open') {
    est.shop.status = 'hibernating';
    est.shop.hibernatedByDlc = true;
    est.shop.pendingSyncStatus = 'hibernating';
    delete est.shop.pendingSyncRevision;
    est.shop.lastSyncedAt = iso;
  }
  if (typeof state.job?.id === 'string' && state.job.id.startsWith('dlc_')) {
    est.hibernatedJobBackup = { id: state.job.id, what: state.job.what, daily: state.job.daily };
    state.job.id = '';
    state.job.what = '自由接单';
    state.job.daily = 0;
  }
  return { changed: true, frozenAt: iso };
}

export function resumeDlcEstate(
  state: DlcEstateHostState,
  now: Date,
): { changed: boolean; shiftedMs: number } {
  if (!state.dlcEstate) {
    state.dlcEstate = defaultDlcEstateState(true);
    return { changed: true, shiftedMs: 0 };
  }
  const est = state.dlcEstate;
  const frozenMs = est.frozenAt ? Date.parse(est.frozenAt) : NaN;
  const deltaMs = Number.isFinite(frozenMs) ? Math.max(0, now.getTime() - frozenMs) : 0;

  const nowMs = now.getTime();
  const shiftBeforeFreeze = (iso: string | undefined): string | undefined => {
    if (!iso || !Number.isFinite(frozenMs)) return undefined;
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms) || ms > frozenMs) return undefined;
    return new Date(Math.min(nowMs, ms + deltaMs)).toISOString();
  };
  const shiftBeforeFreezeFutureOk = (iso: string | undefined): string | undefined => {
    if (!iso || !Number.isFinite(frozenMs)) return undefined;
    return shiftIsoByMs(iso, deltaMs);
  };
  const localDayOf = (iso: string): string => {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return '';
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  if (deltaMs > 0) {
    for (const lease of est.farmLeases) {
      lease.nextBillingAt = shiftIsoByMs(lease.nextBillingAt, deltaMs) || lease.nextBillingAt;
      if (lease.expiresAt) {
        lease.expiresAt = shiftIsoByMs(lease.expiresAt, deltaMs) || lease.expiresAt;
      }
    }
    for (const staff of est.staffContracts) {
      staff.nextPayAt = shiftIsoByMs(staff.nextPayAt, deltaMs) || staff.nextPayAt;
    }
    for (const [k, v] of Object.entries(est.animalHealthCooldowns)) {
      const shifted = shiftIsoByMs(v, deltaMs);
      if (shifted) est.animalHealthCooldowns[k] = shifted;
    }
    if (est.cuisines.lastRespecAt) {
      est.cuisines.lastRespecAt = shiftIsoByMs(est.cuisines.lastRespecAt, deltaMs) ?? est.cuisines.lastRespecAt;
    }
    if (Array.isArray(state.farm?.plots)) {
      for (const plot of state.farm.plots) {
        const plantMs = plot.plantedAt ? Date.parse(plot.plantedAt) : NaN;
        if (Number.isFinite(plantMs) && Number.isFinite(frozenMs) && plantMs > frozenMs) {
          continue;
        }
        plot.plantedAt = shiftBeforeFreeze(plot.plantedAt) ?? plot.plantedAt;
        plot.matureAt = shiftBeforeFreezeFutureOk(plot.matureAt) ?? plot.matureAt;
        const shiftedWater = shiftBeforeFreeze(plot.wateredAt);
        if (shiftedWater) {
          plot.wateredAt = shiftedWater;
          const day = localDayOf(shiftedWater);
          if (day) plot.wateredDay = day;
        }
        if (plot.fertilizer && Number.isFinite(plot.fertilizer.appliedAtMs) && Number.isFinite(frozenMs) && plot.fertilizer.appliedAtMs <= frozenMs) {
          plot.fertilizer.appliedAtMs = Math.min(nowMs, plot.fertilizer.appliedAtMs + deltaMs);
        }
      }
    }
    if (Array.isArray(state.ranch?.pens)) {
      for (const pen of state.ranch.pens) {
        const startMs = pen.startedAt ? Date.parse(pen.startedAt) : NaN;
        if (Number.isFinite(startMs) && Number.isFinite(frozenMs) && startMs > frozenMs) {
          continue;
        }
        pen.startedAt = shiftBeforeFreeze(pen.startedAt) ?? pen.startedAt;
        pen.matureAt = shiftBeforeFreezeFutureOk(pen.matureAt) ?? pen.matureAt;
        pen.lastCollectedAt = shiftBeforeFreeze(pen.lastCollectedAt) ?? pen.lastCollectedAt;
        const shiftedFed = shiftBeforeFreeze(pen.fedAt);
        if (shiftedFed) {
          pen.fedAt = shiftedFed;
          const fedDay = localDayOf(shiftedFed);
          if (fedDay) pen.fedDay = fedDay;
        }
        pen.immuneUntil = shiftBeforeFreezeFutureOk(pen.immuneUntil) ?? pen.immuneUntil;
        if (pen.sick?.sinceAt) {
          pen.sick.sinceAt = shiftBeforeFreeze(pen.sick.sinceAt) ?? pen.sick.sinceAt;
        }
        if (pen.feed && Number.isFinite(frozenMs)) {
          if (Number.isFinite(pen.feed.appliedAtMs) && pen.feed.appliedAtMs <= frozenMs) {
            pen.feed.appliedAtMs = Math.min(nowMs, pen.feed.appliedAtMs + deltaMs);
            if (Number.isFinite(pen.feed.expiresAtMs)) {
              pen.feed.expiresAtMs += deltaMs;
            }
          }
        }
      }
    }
    est.totalFrozenMs += deltaMs;
  }

  for (const lease of est.farmLeases) {
    if (lease.status === 'hibernating') lease.status = 'active';
  }
  for (const staff of est.staffContracts) {
    if (staff.status === 'hibernating') staff.status = 'active';
  }
  if (est.shop.status === 'hibernating' && est.shop.hibernatedByDlc === true) {
    est.shop.status = 'open';
    est.shop.hibernatedByDlc = false;
    est.shop.pendingSyncStatus = 'open';
    delete est.shop.pendingSyncRevision;
    est.shop.lastSyncedAt = now.toISOString();
  }
  if (est.hibernatedJobBackup && (!state.job?.id || state.job.id === '')) {
    state.job.id = est.hibernatedJobBackup.id;
    state.job.what = est.hibernatedJobBackup.what;
    state.job.daily = est.hibernatedJobBackup.daily;
  }
  est.hibernatedJobBackup = null;

  const wasFrozen = Boolean(est.frozenAt || !est.enabled);
  est.frozenAt = null;
  est.enabled = true;
  est.lastResumedAt = now.toISOString();
  return { changed: wasFrozen, shiftedMs: deltaMs };
}

export function syncDlcEstateToggle(
  state: DlcEstateHostState,
  desiredEnabled: boolean,
  now: Date,
): { changed: boolean; action: 'none' | 'init' | 'hibernate' | 'resume'; shiftedMs?: number } {
  if (desiredEnabled) {
    if (!state.dlcEstate) {
      state.dlcEstate = defaultDlcEstateState(true);
      return { changed: true, action: 'init' };
    }
    if (state.dlcEstate.frozenAt || !state.dlcEstate.enabled) {
      const r = resumeDlcEstate(state, now);
      return { changed: r.changed, action: 'resume', shiftedMs: r.shiftedMs };
    }
    return { changed: false, action: 'none' };
  }
  if (!state.dlcEstate) {
    return { changed: false, action: 'none' };
  }
  if (state.dlcEstate.enabled || !state.dlcEstate.frozenAt) {
    const h = hibernateDlcEstate(state, now);
    return { changed: h.changed, action: 'hibernate' };
  }
  return { changed: false, action: 'none' };
}

export interface CoreProficiencyLevelInfo {
  level: 1 | 2 | 3 | 4 | 5;
  exquisiteRate: number;
  bonusPct: number;
  nextExp: number | null;
}

const CORE_PROFICIENCY_TIERS: readonly { level: 1 | 2 | 3 | 4 | 5; minExp: number; exquisiteRate: number }[] = [
  { level: 1, minExp: 0, exquisiteRate: 0.03 },
  { level: 2, minExp: 20, exquisiteRate: 0.07 },
  { level: 3, minExp: 50, exquisiteRate: 0.13 },
  { level: 4, minExp: 100, exquisiteRate: 0.22 },
  { level: 5, minExp: 180, exquisiteRate: 0.33 },
];

export function computeCoreProficiencyLevel(exp: number): CoreProficiencyLevelInfo {
  const safe = Number.isFinite(exp) && exp > 0 ? exp : 0;
  let cur = CORE_PROFICIENCY_TIERS[0]!;
  let nextExp: number | null = CORE_PROFICIENCY_TIERS[1]!.minExp;
  for (let i = 0; i < CORE_PROFICIENCY_TIERS.length; i++) {
    const t = CORE_PROFICIENCY_TIERS[i]!;
    if (safe >= t.minExp) {
      cur = t;
      nextExp = CORE_PROFICIENCY_TIERS[i + 1]?.minExp ?? null;
    }
  }
  return {
    level: cur.level,
    exquisiteRate: cur.exquisiteRate,
    bonusPct: Math.round(cur.exquisiteRate * 100),
    nextExp,
  };
}

export function addCoreProficiency(
  state: Pick<DlcEstateHostState, 'coreProficiency'>,
  domain: 'agri' | 'ranch',
  expDelta: number,
  hoursDelta = 0,
): CoreProficiency {
  const cur = normCoreProficiency(state.coreProficiency);
  const eDelta = Number.isFinite(expDelta) && expDelta > 0 ? expDelta : 0;
  const hDelta = Number.isFinite(hoursDelta) && hoursDelta > 0 ? hoursDelta : 0;
  if (domain === 'agri') {
    cur.agriExp = Math.round((cur.agriExp + eDelta) * 100) / 100;
    cur.agriHours = Math.round((cur.agriHours + hDelta) * 100) / 100;
  } else {
    cur.ranchExp = Math.round((cur.ranchExp + eDelta) * 100) / 100;
    cur.ranchHours = Math.round((cur.ranchHours + hDelta) * 100) / 100;
  }
  state.coreProficiency = cur;
  return cur;
}
