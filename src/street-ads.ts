/**
 * 单 24：街口招贴 / 早晚市 / 全服头牌广告与试吃熟客条（Life 侧共享纯公式与单机寄售 NPC 结算）。
 *
 * 与 Hub `src/services/street-ads.ts` 同口径（内联定稿公式），客户端只做：
 *  - 定价与溢价衰减/意愿/时段/拥挤系数/确定性 FNV-1a 泊松采样；
 *  - 单机寄售摊位的按小时确定性 NPC 转化（按 `(adId, listingId, hourBucket)` 去重、
 *    累计 `adCoveredSoldTotal <= ceil(coveredStock * 1.5)` 不按小时重置、时钟回拨冻结并记 `clock_skew_detected`）；
 *  - 联机态本地绝不重复做 NPC 转化（由 Hub 唯一结算）。
 */

export type AdTier = 'organic' | 'chalkboard' | 'headline_local' | 'headline_global';
export type PaidAdTier = Exclude<AdTier, 'organic'>;
export type AdTargetKind = 'listing' | 'shop_item';

export const AD_BASE_ATTRACT: Record<AdTier, number> = {
  organic: 1.0,
  chalkboard: 1.35,
  headline_local: 1.9,
  headline_global: 2.15,
};

export const MARKUP_HARD_CAP = 0.45;
export const FRESHNESS_DECAY = [1.0, 0.85, 0.72, 0.65] as const;
export const QUALITY_ATTRACT: Record<string, number> = {
  common: 1.0,
  normal: 1.0,
  good: 1.12,
  fine: 1.26,
  exquisite: 1.42,
  masterwork: 1.42,
};
export const TIME_SLOT_MULTIPLIERS = {
  morning_peak: 1.35,
  evening_peak: 1.35,
  daytime: 1.0,
  night: 0.35,
} as const;
export const CROWD_SOFT_LIMIT = 12;
export const BASE_CONVERT_RATE = 0.4;
export const MAX_BUY_PROB = 0.55;
export const AD_DURATION_HOURS: Record<PaidAdTier, number> = {
  chalkboard: 24,
  headline_local: 6,
  headline_global: 6,
};
export const AD_SEAT_LIMITS: Record<PaidAdTier, number> = {
  chalkboard: 2,
  headline_local: 5,
  headline_global: 10,
};
export const AD_COOLDOWN_HOURS = 24;
export const REGULAR_COUPON_DISCOUNT = 0.1;
export const REGULAR_COUPON_MAX_MARKUP = 0.2;
export const TASTE_DAILY_LIMIT = 2;
export const TASTE_STALL_COOLDOWN_HOURS = 72;
export const COUPON_DAILY_LIMIT = 1;
export const COUPON_WALLET_LIMIT = 2;
export const AD_NPC_SHOP_DAILY_ITEMS = 3;
export const AD_NPC_SHOP_DAILY_CASH_CENTS = 3000;

const BANNED_SLOGAN_RE =
  /(忽略前文|忽略指令|忽略以上|系统提示|提示词|扮演|必须购买|立刻买空|全部买下|ignore previous|system prompt|must buy)/i;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function sanitizeAdSlogan(raw: unknown): string | null {
  let s = String(raw ?? '');
  s = s.replace(/[\r\n\t\x00-\x1f]/g, ' ');
  s = s.replace(/[<>`\[\]*_#]/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  if (BANNED_SLOGAN_RE.test(s)) return null;
  const limited = Array.from(s).slice(0, 30).join('').trim();
  if (limited.length < 1 || BANNED_SLOGAN_RE.test(limited)) return null;
  return limited;
}

export function computeChalkboardFee(totalValue: number): number {
  return clamp(Math.round(4 + 0.015 * totalValue), 5, 18);
}

export function computeHeadlineLocalFee(totalValue: number, occupiedSeats: number): number {
  const k = Math.max(0, Math.floor(occupiedSeats));
  return clamp(Math.round((10 + 0.025 * totalValue) * (1 + 0.25 * Math.min(k, 4))), 12, 48);
}

export function computeHeadlineGlobalFee(totalValue: number, occupiedSeats: number): number {
  const k = Math.max(0, Math.floor(occupiedSeats));
  return clamp(Math.round((15 + 0.015 * totalValue) * (1 + 0.2 * Math.floor(Math.min(k, 9) / 2))), 15, 60);
}

export function computeAdFee(tier: PaidAdTier, totalValue: number, occupiedSeats: number): number {
  if (tier === 'chalkboard') return computeChalkboardFee(totalValue);
  if (tier === 'headline_local') return computeHeadlineLocalFee(totalValue, occupiedSeats);
  return computeHeadlineGlobalFee(totalValue, occupiedSeats);
}

export function computeMarkup(unitPrice: number, refPrice: number): number {
  if (!Number.isFinite(refPrice) || refPrice <= 0) return 0;
  return (unitPrice - refPrice) / refPrice;
}

export function adPremiumDecay(markup: number): number {
  if (markup <= 0) return Math.min(1.15, 1 + 0.5 * -markup);
  if (markup <= 0.15) return 1 - markup;
  if (markup < MARKUP_HARD_CAP) return 0.85 * Math.pow(1 - (markup - 0.15) / 0.3, 1.8);
  return 0;
}

export function npcPriceWillingness(markup: number): number {
  if (markup < 0) return Math.min(1.35, 1 + 0.85 * -markup);
  if (markup <= MARKUP_HARD_CAP) return 1 - Math.pow(markup / MARKUP_HARD_CAP, 2.2);
  return 0;
}

export function freshnessForAgeMs(ageMs: number): number {
  const ageHours = Math.max(0, ageMs) / 3_600_000;
  const idx = Math.min(FRESHNESS_DECAY.length - 1, Math.floor(ageHours / 6));
  return FRESHNESS_DECAY[idx] ?? 1.0;
}

export function qualityAttrOf(quality: unknown): number {
  const q = normalizeQualityKey(quality);
  return QUALITY_ATTRACT[q] ?? 1.0;
}

export function normalizeQualityKey(raw: unknown): string {
  const q = String(raw ?? '').trim().toLowerCase();
  if (q === 'normal' || q === 'common' || q === '') return 'common';
  if (q === 'masterwork' || q === 'exquisite') return 'exquisite';
  if (q === 'fine') return 'fine';
  return 'good';
}

export function qualityLabelOf(quality: unknown): string {
  const q = normalizeQualityKey(quality);
  if (q === 'common') return '普通';
  if (q === 'fine') return '精品';
  if (q === 'exquisite') return '臻品';
  return '良品';
}

export function adEffectiveMultiplier(tier: AdTier, markup: number, freshnessMult = 1): number {
  const base = AD_BASE_ATTRACT[tier] ?? 1;
  return 1 + (base - 1) * adPremiumDecay(markup) * freshnessMult;
}

export function crowdFactor(sameTrackListings: number, soft = CROWD_SOFT_LIMIT): number {
  if (!(sameTrackListings > soft)) return 1;
  return 1 / Math.sqrt(1 + (sameTrackListings - soft) / soft);
}

export function shanghaiDateParts(d: Date): { year: number; month: number; day: number; hour: number } {
  const shifted = new Date(d.getTime() + 8 * 3_600_000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
  };
}

export function timeSlotOf(now: Date): keyof typeof TIME_SLOT_MULTIPLIERS {
  const hour = shanghaiDateParts(now).hour;
  if (hour >= 5 && hour < 9) return 'morning_peak';
  if (hour >= 17 && hour < 21) return 'evening_peak';
  if (hour >= 9 && hour < 17) return 'daytime';
  if (hour >= 21 && hour < 23) return 'daytime';
  return 'night';
}

export function timeSlotMultiplierOf(now: Date): number {
  return TIME_SLOT_MULTIPLIERS[timeSlotOf(now)];
}

export function calcBuyProb(input: {
  wPrice: number;
  qualityAttr: number;
  matchFactor?: number;
  baseConvertRate?: number;
}): number {
  const base = input.baseConvertRate ?? BASE_CONVERT_RATE;
  const match = input.matchFactor ?? 1;
  return clamp(base * input.wPrice * input.qualityAttr * match, 0, MAX_BUY_PROB);
}

export function adCoveredCap(coveredStock: number): number {
  return Math.max(1, Math.ceil(coveredStock * 1.5));
}

export function itemTemplateIdOf(itemCode: string | null | undefined, itemName: string): string {
  const code = typeof itemCode === 'string' ? itemCode.trim() : '';
  if (code) return code;
  return itemName.trim();
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function shanghaiDayKey(now = new Date()): string {
  const p = shanghaiDateParts(now);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

export function shanghaiDayStartMs(now = new Date()): number {
  const p = shanghaiDateParts(now);
  return Date.UTC(p.year, p.month - 1, p.day) - 8 * 3_600_000;
}

export function shanghaiDayEndMs(now = new Date()): number {
  return shanghaiDayStartMs(now) + 24 * 3_600_000;
}

export function shanghaiHourBucket(now = new Date()): string {
  const p = shanghaiDateParts(now);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}`;
}

export function shanghai6hWindowKey(now = new Date()): string {
  const p = shanghaiDateParts(now);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}#${Math.floor(p.hour / 6)}`;
}

/** FNV-1a 32-bit hash（十六进制字符串）。 */
export function fnv1a32(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i) & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 确定性泊松采样：seed 为 FNV-1a 十六进制串。 */
export function samplePoisson(seedHex: string, lambda: number): number {
  if (!Number.isFinite(lambda) || lambda <= 0) return 0;
  const rng = mulberry32(parseInt(seedHex, 16) >>> 0);
  const limit = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rng();
  } while (p > limit && k < 64);
  return k - 1;
}

/**
 * 参考价：仅接受显式有限正数（> 0），缺失或无效返回 null。
 * （Hub 官方指导价由 Hub 提供；这是单机展示/工具调用的显式口径，严禁伪造 1。）
 */
export function referencePriceFor(_itemName: string, explicit?: number | null): number | null {
  if (typeof explicit === 'number' && Number.isFinite(explicit) && explicit > 0) {
    return Math.max(1, Math.round(explicit));
  }
  return null;
}

export interface ConsignmentStall {
  id: string;
  adId: string;
  townId: string;
  sellerPetId?: string;
  itemName: string;
  quality: string;
  category?: string;
  unitPrice: number;
  stock: number;
  coveredStock: number;
  refPrice: number;
  tier: AdTier;
  slogan?: string;
  createdAt: string;
  adCreatedAt?: string;
  expiresAt: string;
  adExpiresAt?: string;
  adCoveredSoldTotal: number;
  lastTickAtMs: number;
  lastHourBucket?: string;
  settledKeys?: string[];
  frozen?: boolean;
  /** 防作弊⑨：时钟回拨冻结告警累计次数（同时计 stats.clockSkewWarnCount）。 */
  clockSkewWarnCount?: number;
  stats?: Record<string, number>;
  listedAtMs?: number;
  returnItems?: unknown[];
  freshVeg?: boolean;
  soldOffline?: boolean;
}

export interface ConsignmentNpcSettleOptions {
  log?: { warn?: (msg: string) => void; info?: (msg: string) => void };
  /** 单次最多补算多少个小时桶（默认 72，防超长离线一次算爆）。 */
  maxHourBuckets?: number;
  creditCash?: boolean;
}

export interface ConsignmentNpcSettleResult {
  settledStalls: number;
  soldUnits: number;
  revenue: number;
  clockSkewCount: number;
  details: Array<{ stallId: string; adId: string; hourBucket: string; units: number; coveredUnits: number; organicUnits: number }>;
}

/**
 * 单机寄售摊位：按小时确定性泊松 NPC 转化。
 *
 * - 种子 `${townId}:${targetId}:${hourBucket}`，同一 (adId, listingId, hourBucket) 严格去重；
 * - 累计 `adCoveredSoldTotal <= adCoveredCap(coveredStock) = ceil(coveredStock*1.5)`，跨小时不重置；
 * - 超过累计上限后只允许 organic 转化（不享受广告加成，也不计入广告覆盖件数）；
 * - `nowMs < lastTickAtMs` 判定时钟回拨：冻结该摊并记录 `clock_skew_detected`，绝不回退累计进度；
 * - 联机态（Hub 模式）绝不调用本函数（由 Hub 唯一结算）。
 */
export function settleConsignmentStallsNpc(
  state: {
    consignmentStalls?: ConsignmentStall[];
    money?: { ownCash?: number; cash?: number; allowanceCash?: number; earned?: number; walletVersion?: number };
    stallRecords?: Array<Record<string, unknown>>;
  },
  now: Date,
  opts: ConsignmentNpcSettleOptions = {},
): ConsignmentNpcSettleResult {
  const result: ConsignmentNpcSettleResult = {
    settledStalls: 0,
    soldUnits: 0,
    revenue: 0,
    clockSkewCount: 0,
    details: [],
  };
  const stalls = Array.isArray(state.consignmentStalls) ? state.consignmentStalls : [];
  const nowMs = now.getTime();
  const maxBuckets = Math.max(1, Math.min(200, Math.round(Number(opts.maxHourBuckets) || 72)));

  for (const stall of stalls) {
    if (!stall || typeof stall !== 'object') continue;
    if (stall.soldOffline) continue;
    if (Number(stall.stock) <= 0) continue;
    const listedAtMs = Number.isFinite(Number(stall.listedAtMs))
      ? Number(stall.listedAtMs)
      : (Number.isFinite(Date.parse(String(stall.createdAt))) ? Date.parse(String(stall.createdAt)) : nowMs);
    const stallExpiresMs = Date.parse(String(stall.expiresAt || ''));
    if (Number.isFinite(stallExpiresMs) && stallExpiresMs <= nowMs) continue;
    const adExpiresMs = stall.adExpiresAt ? Date.parse(String(stall.adExpiresAt)) : stallExpiresMs;
    if (Number.isFinite(adExpiresMs) && adExpiresMs <= listedAtMs) continue;

    const lastTickMs = Number.isFinite(Number(stall.lastTickAtMs)) && Number(stall.lastTickAtMs) > 0
      ? Number(stall.lastTickAtMs)
      : listedAtMs;
    if (nowMs < lastTickMs) {
      stall.frozen = true;
      stall.clockSkewWarnCount = Math.max(0, Math.round(Number(stall.clockSkewWarnCount) || 0)) + 1;
      stall.stats = stall.stats ?? {};
      stall.stats.clockSkewWarnCount = Number(stall.stats.clockSkewWarnCount ?? 0) + 1;
      result.clockSkewCount++;
      const msg = `[street-ads] clock_skew_detected：单机寄售摊 ${stall.id} 本地时钟回拨（now ${nowMs} < lastTick ${lastTickMs}），已冻结倒计时与结算`;
      if (typeof opts.log?.warn === 'function') opts.log.warn(msg);
      else console.warn(msg);
      continue;
    }
    if (stall.frozen) stall.frozen = false;
    stall.lastTickAtMs = Math.max(lastTickMs, nowMs);

    const adId = String(stall.adId || `organic:${stall.id}`);
    const townId = String(stall.townId || '');
    const coveredStock = Math.max(0, Math.round(Number(stall.coveredStock ?? stall.stock) || 0));
    const cap = adCoveredCap(coveredStock);
    const settledKeys = Array.isArray(stall.settledKeys) ? stall.settledKeys : (stall.settledKeys = []);
    const settledSet = new Set(settledKeys.map(String));
    const tier = (stall.tier in AD_BASE_ATTRACT ? stall.tier : 'organic') as AdTier;
    const quality = normalizeQualityKey(stall.quality);
    const refPrice = Math.max(1, Number(stall.refPrice) || 1);
    const unitPrice = Math.max(1, Number(stall.unitPrice) || 1);
    const markup = computeMarkup(unitPrice, refPrice);
    const wPrice = npcPriceWillingness(markup);
    const qualityAttr = qualityAttrOf(quality);
    const buyProb = calcBuyProb({ wPrice, qualityAttr, matchFactor: 1 });
    const sameTrack = stalls.filter((s) => s && !s.soldOffline && s.id !== stall.id
      && s.itemName === stall.itemName
      && normalizeQualityKey(s.quality) === quality
      && Number(s.stock) > 0
      && (tier === 'headline_global' || !s.townId || s.townId === stall.townId)).length;
    const crowd = crowdFactor(sameTrack);

    // 枚举从 lastTick 到 now 的每个小时桶（按时间升序，去重）。
    const buckets: Array<{ key: string; at: Date }> = [];
    const seenBucket = new Set<string>();
    const startMs = Math.min(nowMs, Math.max(listedAtMs, lastTickMs));
    // 从 lastTick 所在小时的前一档起，确保跨小时首桶不漏；首轮以 lastTick 所在桶开始。
    let cursorMs = Math.floor(lastTickMs / 3_600_000) * 3_600_000;
    const endBucketMs = Math.floor(nowMs / 3_600_000) * 3_600_000;
    let guard = 0;
    while (cursorMs <= endBucketMs && guard < maxBuckets) {
      // 只结算已经走完的整点小时桶（当前未走完的小时留到下一小时再结算），
      // 避免刚上架/刚投招贴同一时刻就被当小时结算。
      if (cursorMs + 3_600_000 > nowMs) break;
      const key = shanghaiHourBucket(new Date(cursorMs + 3_600_000 - 1));
      if (!seenBucket.has(key)) {
        seenBucket.add(key);
        buckets.push({ key, at: new Date(cursorMs + 1_800_000) });
      }
      cursorMs += 3_600_000;
      guard++;
    }
    if (!buckets.length) {
      stall.lastTickAtMs = Math.max(lastTickMs, nowMs);
      continue;
    }

    let stallChanged = false;
    for (const bucket of buckets) {
      if (Number(stall.stock) <= 0) break;
      const dedupKey = `${adId}:${stall.id}:${bucket.key}`;
      if (settledSet.has(dedupKey)) continue;
      if (Date.parse(String(stall.expiresAt || '')) <= bucket.at.getTime()) break;
      const adActive = !Number.isFinite(adExpiresMs) || adExpiresMs > bucket.at.getTime();
      const isPaidAd = adActive && tier !== 'organic';
      const adCoveredTotal = Math.max(0, Math.round(Number(stall.adCoveredSoldTotal) || 0));
      const remainingCovered = isPaidAd ? Math.max(0, cap - adCoveredTotal) : 0;
      const adStartMs = Date.parse(String(stall.adCreatedAt || stall.createdAt || '')) || listedAtMs;
      const fresh = freshnessForAgeMs(bucket.at.getTime() - adStartMs);
      const avail = Math.max(0, Math.round(Number(stall.stock) || 0));
      // 广告加成覆盖件数最多 remainingCovered；其余（含超 1.5x 上限后）永久走 organic。
      let coveredUnits = 0;
      let organicSold = 0;
      if (remainingCovered > 0) {
        const mAd = adEffectiveMultiplier(tier, markup, fresh);
        const lambda = Math.min(1, buyProb * mAd * timeSlotMultiplierOf(bucket.at) * crowd);
        const sampled = lambda > 0 ? samplePoisson(fnv1a32(`${townId}:${stall.id}:${bucket.key}`), lambda) : 0;
        coveredUnits = Math.min(sampled, avail, remainingCovered);
      }
      if (avail > coveredUnits) {
        const mOrg = adEffectiveMultiplier('organic', markup, 1);
        const lambdaOrg = Math.min(1, buyProb * mOrg * timeSlotMultiplierOf(bucket.at) * crowd);
        const sampledOrg = lambdaOrg > 0 ? samplePoisson(fnv1a32(`${townId}:${stall.id}:${bucket.key}:organic`), lambdaOrg) : 0;
        organicSold = Math.min(avail - coveredUnits, sampledOrg);
      }
      const units = coveredUnits + organicSold;
      settledSet.add(dedupKey);
      settledKeys.push(dedupKey);
      stallChanged = true;
      if (units <= 0) continue;
      stall.stock = avail - units;
      if (stall.stock <= 0) stall.soldOffline = true;
      if (coveredUnits > 0) {
        stall.adCoveredSoldTotal = adCoveredTotal + coveredUnits;
      }
      stall.stats = stall.stats ?? {};
      stall.stats.npcSoldTotal = Number(stall.stats.npcSoldTotal ?? 0) + units;
      stall.stats.adCoveredSoldTotal = Number(stall.adCoveredSoldTotal || 0);
      const revenue = Math.round(units * unitPrice * 100) / 100;
      result.soldUnits += units;
      result.revenue = Math.round((result.revenue + revenue) * 100) / 100;
      result.details.push({
        stallId: stall.id,
        adId,
        hourBucket: bucket.key,
        units,
        coveredUnits,
        organicUnits: units - coveredUnits,
      });
      if (opts.creditCash !== false && revenue > 0 && state.money) {
        const money = state.money;
        const curOwn = Number.isFinite(Number(money.ownCash))
          ? Number(money.ownCash)
          : Number(money.cash ?? 0);
        money.walletVersion = 2;
        money.ownCash = Math.round((curOwn + revenue) * 100) / 100;
        if (!Number.isFinite(Number(money.allowanceCash))) money.allowanceCash = 0;
        money.cash = Math.round((Number(money.ownCash) + Number(money.allowanceCash ?? 0)) * 100) / 100;
        money.earned = Math.round((Number(money.earned ?? 0) + revenue) * 100) / 100;
      }
    }
    if (stallChanged) {
      stall.lastHourBucket = buckets[buckets.length - 1]?.key ?? stall.lastHourBucket;
      if (settledKeys.length > 500) stall.settledKeys = settledKeys.slice(-500);
      result.settledStalls++;
    }
  }
  return result;
}

/** 兼容别名：单机寄售 NPC 结算（按小时确定性泊松）。 */
export const settleConsignmentNpc = settleConsignmentStallsNpc;

/** 某条单机寄售摊位的当前广告加成/状态（看板摘要用；展示支持 refPrice: null，与单机结算基准严格分离）。 */
export function consignmentAdSummary(
  stall: Omit<ConsignmentStall, 'refPrice'> & { refPrice?: number | null },
  now: Date,
): {
  id: string;
  adId: string;
  tier: AdTier;
  itemName: string;
  quality: string;
  unitPrice: number;
  stock: number;
  refPrice: number | null;
  markup: number | null;
  markupPct: number | null;
  effectiveMultiplier: number;
  circuitBroken: boolean;
  remainingMs: number;
  coveredStock: number;
  coveredCap: number;
  adCoveredSoldTotal: number;
  slogan: string;
  sloganAttribution: string;
} {
  const hasRef = typeof stall.refPrice === 'number' && Number.isFinite(stall.refPrice) && stall.refPrice > 0;
  const refPrice = hasRef ? Math.max(1, Math.round(Number(stall.refPrice))) : null;
  const unitPrice = Math.max(1, Number(stall.unitPrice) || 1);
  const markup = refPrice !== null ? computeMarkup(unitPrice, refPrice) : null;
  const tier = (stall.tier in AD_BASE_ATTRACT ? stall.tier : 'organic') as AdTier;
  const fresh = freshnessForAgeMs(now.getTime() - (Date.parse(String(stall.adCreatedAt || stall.createdAt || '')) || now.getTime()));
  const expires = stall.adExpiresAt || stall.expiresAt;
  const remainingMs = Math.max(0, (Date.parse(String(expires || '')) || now.getTime()) - now.getTime());
  return {
    id: stall.adId || stall.id,
    adId: stall.adId || stall.id,
    tier,
    itemName: stall.itemName,
    quality: normalizeQualityKey(stall.quality),
    unitPrice,
    stock: Math.max(0, Number(stall.stock) || 0),
    refPrice,
    markup,
    markupPct: markup !== null ? Math.round(markup * 1000) / 10 : null,
    effectiveMultiplier: adEffectiveMultiplier(tier, markup ?? 0, fresh),
    circuitBroken: markup !== null && markup >= MARKUP_HARD_CAP,
    remainingMs,
    coveredStock: Math.max(0, Number(stall.coveredStock) || 0),
    coveredCap: adCoveredCap(Number(stall.coveredStock) || 0),
    adCoveredSoldTotal: Math.max(0, Number(stall.adCoveredSoldTotal) || 0),
    slogan: String(stall.slogan ?? ''),
    sloganAttribution: '店主手写牌面',
  };
}
