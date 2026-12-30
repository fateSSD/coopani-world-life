import { pruneExpiredItemBuffs, type ActiveItemBuff } from './item-effects.ts';
import { marketName, marketQuality, OUTPUT_QUALITY_META, type OutputQualityId } from './town-life.ts';
import type { UiSlotCardPayload } from './ui-v2.ts';
import type { HubInboxEvent } from './hub-client.ts';
import type { MayorQuote } from './mayor.ts';
import { wageProofs, type WageProof } from './wage.ts';
import { normWhaleLedgerRecord, type WhaleLedgerRecord } from './ledger.ts';

export interface Barometer {
  exchangeRate: number;
  exchangeRateBps?: number;
  buyFeeRate: number;
  buyFeeBps?: number;
  sellFeeRate: number;
  sellFeeBps?: number;
  marketTaxRate: number;
  marketTaxBps?: number;
  depositRates: { d7: number; d30: number };
  cpiIndex: number;
  cpiDeltaPct: number;
  marketTemp: string;
  yesterdayGmv: number;
  yesterdayCount: number;
  weekCount: number;
  circulatingSupply: number;
  centralTreasury: number;
  buybackRatePct: number;
  buybackRateBps?: number;
  buybackLowRateBps?: number;
  treasuryAlertCents?: number;
  treasuryAlertWhale?: number;
  treasuryBelowAlert?: boolean;
  /** 动态晴雨表计算时刻（ISO）。旧总服缺省时不显示。 */
  updatedAt?: string;
  /** 鲸联储配置行最近更新时间（ISO），对应配置牌价/费率来源。 */
  configUpdatedAt?: string | null;
  townName: string | null;
  townTreasury: number;
  townWeekTax: number;
}

/** Life 侧记的牌价刷新/缓存状态（旧总服缺字段时全部可缺省）。 */
export interface BankStatus {
  fetchedAt?: string;
  lastAttemptAt?: string;
  updatedAt?: string;
  cached?: boolean;
  error?: string;
}

export interface BankInfo {
  wageSlot?: { petId: string; day: string; status: string; key?: string; jobId?: string; townId?: string; street?: string };
  wagePetId?: string;
  wageCents?: number;
  buyEnabled?: boolean;
  minExchange?: number;
  balance: number;
  todayBuyUsed: number;
  todayBuyLimit: number;
  todaySellUsed: number;
  todaySellLimit: number;
  deposits: { id: string; principal: number; maturesAt: string; status: string; expectedInterest: number }[];
  barometer: Barometer;
}

export interface ShopRestockRollbackWorkOutput {
  id?: string;
  jobId: string;
  jobName: string;
  domain: string;
  name: string;
  quality: string;
  qualityLabel: string;
  makerName?: string;
  count: number;
  value: number;
  createdAt: string;
}

export interface ShopRestockRollbackPantry {
  id?: string;
  qualityLabel?: string;
  itemId?: string;
  kind?: string;
  name: string;
  qty: number;
  origin: 'home-grown' | 'ranch';
  freshVeg: boolean;
  unitCost: number;
  acquiredAt: string;
  /** 实际消耗批次的原始品质；老无品质批次省略（不写 common）。 */
  quality?: OutputQualityId;
}

export interface ShopRestockRollbackDish {
  id?: string;
  recipeId: string;
  name: string;
  qty: number;
  unitCost: number;
  foodGain: number;
  funGain: number;
  energyGain?: number;
  cleanGain?: number;
  tier: 'simple' | 'chef' | 'feast';
  quality?: 'common' | 'good' | 'fine' | 'exquisite';
  qualityLabel?: string;
  cookedAt: string;
  nonResellable?: boolean;
  customRecipe?: boolean;
  cuisineId?: string;
  mealAllocation?: Record<string, number>;
  skipMealBuff?: boolean;
  fromShop?: string;
  makerName?: string;
  orderId?: string;
  source?: 'shop' | 'stall' | 'market' | 'cook';
  owner?: string;
}

export interface PendingShopRestock {
  owner: string;
  key: string;
  shopId: string;
  itemId?: string;
  itemName: string;
  itemKind: string;
  stock: number;
  unitPrice: number;
  payload: {
    itemId?: string;
    itemName: string;
    itemKind: string;
    quality: string;
    unitPrice: number;
    stock: number;
    stockDelta?: number;
    portable?: boolean;
    buffSlot?: string;
    meta?: Record<string, unknown>;
  };
  prepCost?: number;
  /** 只用于核销现备成本，重启后仍按原单时间和原店名补账。 */
  prepAt?: string;
  prepPayee?: string;
  energyCost?: number;
  rollback?: {
    workOutputs?: ShopRestockRollbackWorkOutput[];
    pantry?: ShopRestockRollbackPantry[];
    cookedDishes?: ShopRestockRollbackDish[];
    prepCost?: number;
    energyCost?: number;
    /** 小店现备按原请求号/原日/分数持久预占的凭据（拒绝释放、未知保留、成功仅结算一次）。 */
    curiosityReservationId?: string;
    curiosityOriginDateKey?: string;
    /** 3e 开发快照旧待单的已入桶凭据：仅无新预占时按原单匹配冲回一次（旧单身份恢复）。 */
    curiositySpendKey?: string;
  };
}

export interface PendingShopRemove {
  owner: string;
  key: string;
  shopId: string;
  itemId: string;
}

export interface PendingShopGigCreate {
  owner: string;
  key: string;
  shopId: string;
  mode: 'self' | 'recruit';
  genre: string;
  theme: string;
  minMusicLevel: number;
  feeWhale: number;
  revShareBps: number;
  ticketPrice: number;
  seatCount: number;
  performerSkill: number;
}

export interface WhaleState {
  wages?: WageProof[];
  changedQuotes?: { owner: string; amount: number }[];
  wageNotice?: { owner: string; text: string; localId?: string };
  window?: { day: string; count: number; last: number; misses: number; ignoredToday: number; stallId: string };
  diary?: { day: string; lines: { trip: boolean; text: string }[] };
  weekly?: string;
  receipts?: { key: string; text: string; batch: boolean }[];
  received?: number;
  // 本地只保留需要重放的请求，任何余额与定存信息均以 Hub 为准。
  pending?: { owner: string; key: string; path: string; body: Record<string, unknown> };
  otherPending?: NonNullable<WhaleState['pending']>[];
  purchase?: { owner: string; key: string; stallId: string; qty: number; currency?: MarketCurrency;
    shopId?: string; reservedOwn?: number; makerName?: string; quality?: string; mayorQuote?: MayorQuote;
    /** 首次执行前持久绑定的授权事实（来源/原日/在途/可授权上限），跨重启与跨日重试按原凭证交付。 */
    tradeAuth?: { idle: boolean; dateKey: string; authAtMs: number; authorizedMaxCents: number; reservedCents: number };
    /** 该笔预扣/实付在日桶的冲正凭据键。 */
    spendKey?: string;
    /** 单 47：请求前挂单所属进程清理代次，进程重启后重试须重新捕获。 */
    generation?: number;
    /** 单 24：带券购买挂起单持久化券号与来源招贴，重试复用同券同单。 */
    couponId?: string; fromAdId?: string };
  shopRestock?: PendingShopRestock;
  shopRemove?: PendingShopRemove;
  shopRemodel?: { owner: string; key: string; shopId: string; target: string; startedAtMs: number };
  shopGigCreate?: PendingShopGigCreate;
  acceptedShopGigs?: string[];
  /** 落盘失败但业务有效的鲸联券流水，等待分批刷盘；无数量上限。 */
  pendingLedger?: WhaleLedgerRecord[];
  /** 0 鲸「初访鱼市引路」上次送达时刻（ms），独立 72h 冷却。 */
  marketGuideAt?: number;
}

export type MarketCurrency = 'whale' | 'legacy';

function record(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}
const str = (x: unknown): x is string => typeof x === 'string' && x.length > 0;
const nat = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;
const dayKey = (x: unknown): x is string => str(x) && /^\d{4}-\d{2}-\d{2}$/.test(x);

/** 按字段恢复，损坏的回执或旧版橱窗不能影响钱包和待核对的交易。 */
export function normWhale(raw: unknown): WhaleState | undefined {
  if (!record(raw)) return undefined;
  const out: WhaleState = {};
  if (Array.isArray(raw.changedQuotes)) for (const q of raw.changedQuotes) {
    if (record(q) && str(q.owner) && typeof q.amount === 'number' && Number.isFinite(q.amount) && q.amount >= 10) {
      (out.changedQuotes ??= []).push({ owner: q.owner, amount: q.amount });
    }
  }
  const wages = wageProofs(raw.wages);
  if (wages.length) out.wages = wages;
  const notice = raw.wageNotice;
  if (record(notice) && str(notice.owner) && str(notice.text)) out.wageNotice = { owner: notice.owner, text: notice.text, localId: str(notice.localId) ? notice.localId : undefined };
  if (nat(raw.received)) out.received = raw.received;
  if (nat(raw.marketGuideAt) && raw.marketGuideAt > 0) out.marketGuideAt = raw.marketGuideAt;
  if (str(raw.weekly) && /^whale_weekly:\d{4}-\d{2}$/.test(raw.weekly)) out.weekly = raw.weekly;
  const w = raw.window;
  if (record(w) && dayKey(w.day) && nat(w.last) && nat(w.count) && typeof w.stallId === 'string') {
    out.window = { day: w.day, last: w.last, count: Math.min(w.count, 3), stallId: w.stallId,
      misses: nat(w.misses) ? w.misses : 0, ignoredToday: nat(w.ignoredToday) ? w.ignoredToday : 0 };
  }
  const d = raw.diary;
  if (record(d) && dayKey(d.day) && Array.isArray(d.lines)) {
    out.diary = { day: d.day, lines: d.lines.flatMap((l: unknown) =>
      record(l) && str(l.text) && typeof l.trip === 'boolean' ? [{ text: l.text, trip: l.trip }] : []).slice(0, 2) };
  }
  if (Array.isArray(raw.receipts)) {
    const seen = new Set<string>();
    out.receipts = raw.receipts.flatMap((r: unknown) => {
      if (!record(r) || !str(r.key) || !str(r.text) || seen.has(r.key)) return [];
      seen.add(r.key);
      return [{ key: r.key, text: r.text, batch: r.batch === true }];
    });
  }
  const p = raw.pending;
  // 旧开发档可能已写出空字符串 key 的待核请求：显式保留（key:''）供世界层暂停待核；
  // key 字段缺失/非字符串才视为无效记录，不把缺字段误当已写凭据。
  if (record(p) && str(p.owner) && typeof p.key === 'string' && record(p.body)) {
    const b = p.body;
    const amount = typeof b.amount === 'number' && Number.isFinite(b.amount) ? b.amount : 0;
    const cents = Math.round(amount * 100) / 100 === amount;
    if (p.path === '/v1/whale-bank/exchange' && (b.direction === 'to_whale' || b.direction === 'to_own')
      && (b.account === 'ownCash' || b.account === undefined) && cents && amount >= 10) {
      out.pending = { owner: p.owner, key: p.key, path: p.path, body: { direction: b.direction, amount, account: 'ownCash' } };
    } else if (p.path === '/v1/whale-bank/deposits') {
      const body = b.action === 'withdraw' && str(b.depositId) ? { action: b.action, depositId: b.depositId }
        : b.action === 'open' && cents && amount >= 50 && (b.termDays === 7 || b.termDays === 30)
          ? { action: b.action, amount, termDays: b.termDays } : undefined;
      if (body) out.pending = { owner: p.owner, key: p.key, path: p.path, body };
    }
  }
  const t = raw.purchase;
  if (record(t) && str(t.owner) && str(t.key) && str(t.stallId) && nat(t.qty) && t.qty >= 1 && t.qty <= 99) {
    const common = { owner: t.owner, key: t.key, stallId: t.stallId, qty: t.qty,
      ...(nat(t.generation) ? { generation: t.generation } : {}),
      ...(typeof t.couponId === 'string' && t.couponId.trim() ? { couponId: t.couponId.trim() } : {}),
      ...(typeof t.fromAdId === 'string' && t.fromAdId.trim() ? { fromAdId: t.fromAdId.trim() } : {}) };
    if (t.currency === 'legacy' && nat(t.reservedOwn) && t.reservedOwn > 0) {
      const ta = record(t.tradeAuth) ? t.tradeAuth : null;
      const tradeAuth = ta && typeof ta.idle === 'boolean' && dayKey(ta.dateKey)
        && Number.isFinite(Number(ta.authAtMs)) && Number.isFinite(Number(ta.authorizedMaxCents)) && Number.isFinite(Number(ta.reservedCents))
        ? { idle: ta.idle, dateKey: ta.dateKey, authAtMs: Math.max(0, Math.round(Number(ta.authAtMs))),
            authorizedMaxCents: Math.max(0, Math.round(Number(ta.authorizedMaxCents))),
            reservedCents: Math.max(0, Math.round(Number(ta.reservedCents))) }
        : undefined;
      out.purchase = { ...common, currency: 'legacy', reservedOwn: t.reservedOwn,
        makerName: marketName(t.makerName), quality: marketQuality(t.quality),
        ...(tradeAuth ? { tradeAuth } : {}),
        ...(str(t.spendKey) ? { spendKey: t.spendKey.slice(0, 160) } : {}) };
    } else if (t.currency === 'whale' || t.currency === undefined) {
      out.purchase = { ...common, currency: 'whale', ...(str(t.shopId) ? { shopId: t.shopId } : {}),
        ...(t.mayorQuote !== undefined || t.key.startsWith('mayor-') ? {mayorQuote:(t.mayorQuote || {}) as MayorQuote} : {}) };
    }
  }
  const sr = raw.shopRestock;
  if (
    record(sr)
    && str(sr.owner)
    && str(sr.key)
    && str(sr.shopId)
    && str(sr.itemName)
    && str(sr.itemKind)
    && nat(sr.stock)
    && nat(sr.unitPrice)
    && record(sr.payload)
    && str(sr.payload.itemName)
    && str(sr.payload.itemKind)
    && str(sr.payload.quality)
    && nat(sr.payload.unitPrice)
    && nat(sr.payload.stock)
  ) {
    const payload: PendingShopRestock['payload'] = {
      ...(str(sr.payload.itemId) ? { itemId: sr.payload.itemId } : {}),
      itemName: sr.payload.itemName,
      itemKind: sr.payload.itemKind,
      quality: sr.payload.quality,
      unitPrice: sr.payload.unitPrice,
      stock: sr.payload.stock,
      ...(typeof sr.payload.stockDelta === 'number' && Number.isInteger(sr.payload.stockDelta) ? { stockDelta: sr.payload.stockDelta } : {}),
      ...(typeof sr.payload.portable === 'boolean' ? { portable: sr.payload.portable } : {}),
      ...(str(sr.payload.buffSlot) ? { buffSlot: sr.payload.buffSlot } : {}),
      ...(record(sr.payload.meta) ? { meta: { ...sr.payload.meta } } : {}),
    };
    const nextSr: PendingShopRestock = {
      owner: sr.owner,
      key: sr.key,
      shopId: sr.shopId,
      ...(str(sr.itemId) ? { itemId: sr.itemId } : {}),
      itemName: sr.itemName,
      itemKind: sr.itemKind,
      stock: sr.stock,
      unitPrice: sr.unitPrice,
      payload,
      ...(nat(sr.prepCost) && sr.prepCost > 0 ? { prepCost: sr.prepCost } : {}),
      ...(str(sr.prepAt) && Number.isFinite(Date.parse(sr.prepAt)) ? { prepAt: sr.prepAt } : {}),
      ...(str(sr.prepPayee) ? { prepPayee: sr.prepPayee } : {}),
      ...(nat(sr.energyCost) && sr.energyCost > 0 ? { energyCost: sr.energyCost } : {}),
    };
    if (record(sr.rollback)) {
      const rb: NonNullable<PendingShopRestock['rollback']> = {};
      if (Array.isArray(sr.rollback.workOutputs)) {
        rb.workOutputs = sr.rollback.workOutputs.filter((x): x is ShopRestockRollbackWorkOutput =>
          record(x) && str(x.jobId) && str(x.jobName) && str(x.domain) && str(x.name)
          && str(x.quality) && str(x.qualityLabel) && nat(x.count) && x.count > 0 && typeof x.value === 'number' && str(x.createdAt));
      }
      if (Array.isArray(sr.rollback.pantry)) {
        rb.pantry = sr.rollback.pantry.flatMap((x): ShopRestockRollbackPantry[] => {
          if (
            !record(x) || !str(x.name) || !nat(x.qty) || x.qty <= 0
            || (x.origin !== 'home-grown' && x.origin !== 'ranch')
            || typeof x.freshVeg !== 'boolean' || typeof x.unitCost !== 'number' || !str(x.acquiredAt)
          ) return [];
          return [{
            ...(str(x.id) ? { id: x.id } : {}),
            ...(str(x.qualityLabel) ? { qualityLabel: x.qualityLabel } : {}),
            ...(str(x.itemId) ? { itemId: x.itemId } : {}),
            ...(str(x.kind) ? { kind: x.kind } : {}),
            name: x.name,
            qty: x.qty,
            origin: x.origin,
            freshVeg: x.freshVeg,
            unitCost: x.unitCost,
            acquiredAt: x.acquiredAt,
            ...(x.quality === 'common' || x.quality === 'good' || x.quality === 'fine' || x.quality === 'exquisite'
              ? { quality: x.quality } : {}),
          }];
        });
      }
      if (Array.isArray(sr.rollback.cookedDishes)) {
        rb.cookedDishes = sr.rollback.cookedDishes.filter((x): x is ShopRestockRollbackDish =>
          record(x) && str(x.recipeId) && str(x.name) && nat(x.qty) && x.qty > 0
          && typeof x.unitCost === 'number' && typeof x.foodGain === 'number' && typeof x.funGain === 'number'
          && (x.tier === 'simple' || x.tier === 'chef' || x.tier === 'feast') && str(x.cookedAt));
      }
      if (nat(sr.rollback.prepCost) && sr.rollback.prepCost > 0) rb.prepCost = sr.rollback.prepCost;
      if (nat(sr.rollback.energyCost) && sr.rollback.energyCost > 0) rb.energyCost = sr.rollback.energyCost;
      if (str(sr.rollback.curiosityReservationId)) rb.curiosityReservationId = sr.rollback.curiosityReservationId.slice(0, 160);
      if (dayKey(sr.rollback.curiosityOriginDateKey)) rb.curiosityOriginDateKey = sr.rollback.curiosityOriginDateKey;
      if (str(sr.rollback.curiositySpendKey)) rb.curiositySpendKey = sr.rollback.curiositySpendKey.slice(0, 160);
      nextSr.rollback = rb;
    }
    out.shopRestock = nextSr;
  }
  const remodel = raw.shopRemodel;
  if (record(remodel) && str(remodel.owner) && str(remodel.key) && str(remodel.shopId) && str(remodel.target) && nat(remodel.startedAtMs)) {
    out.shopRemodel = {
      owner: remodel.owner, key: remodel.key, shopId: remodel.shopId,
      target: remodel.target, startedAtMs: remodel.startedAtMs,
    };
  }
  const srm = raw.shopRemove;
  if (record(srm) && str(srm.owner) && str(srm.key) && str(srm.shopId) && str(srm.itemId)) {
    out.shopRemove = { owner: srm.owner, key: srm.key, shopId: srm.shopId, itemId: srm.itemId };
  }
  const sgc = raw.shopGigCreate;
  if (
    record(sgc)
    && str(sgc.owner)
    && str(sgc.key)
    && str(sgc.shopId)
    && (sgc.mode === 'self' || sgc.mode === 'recruit')
    && str(sgc.genre)
    && str(sgc.theme)
    && nat(sgc.minMusicLevel)
    && nat(sgc.feeWhale)
    && nat(sgc.revShareBps)
    && nat(sgc.ticketPrice)
    && nat(sgc.seatCount)
    && nat(sgc.performerSkill)
  ) {
    out.shopGigCreate = {
      owner: sgc.owner,
      key: sgc.key,
      shopId: sgc.shopId,
      mode: sgc.mode,
      genre: sgc.genre,
      theme: sgc.theme,
      minMusicLevel: sgc.minMusicLevel,
      feeWhale: sgc.feeWhale,
      revShareBps: sgc.revShareBps,
      ticketPrice: sgc.ticketPrice,
      seatCount: sgc.seatCount,
      performerSkill: sgc.performerSkill,
    };
  }
  if (Array.isArray(raw.acceptedShopGigs)) {
    const cleanAccepted = Array.from(new Set(raw.acceptedShopGigs.filter(str)));
    if (cleanAccepted.length) out.acceptedShopGigs = cleanAccepted.slice(-200);
  }
  // 未补记鲸联券流水：逐条校验、按 id 去重保序、完整恢复（严禁 slice 截断丢账）。
  if (Array.isArray(raw.pendingLedger)) {
    const seen = new Set<string>();
    const recovered: WhaleLedgerRecord[] = [];
    for (const item of raw.pendingLedger) {
      const rec = normWhaleLedgerRecord(item);
      if (!rec || seen.has(rec.id)) continue;
      seen.add(rec.id);
      recovered.push(rec);
    }
    if (recovered.length) out.pendingLedger = recovered;
  }
  return out;
}

/**
 * 供 world.ts 的 recordWhaleLedger 入队使用：把待落账流水按 id 去重保序追加。
 * 队列无上界（100 仅是刷盘批量上限，不是队列上限）。
 */
export function enqueuePendingWhaleLedger(state: WhaleState, entry: unknown): boolean {
  const rec = normWhaleLedgerRecord(entry);
  if (!rec) return false;
  const queue = (state.pendingLedger ??= []);
  if (queue.some((r) => r.id === rec.id)) return true;
  queue.push(rec);
  return true;
}

/**
 * 晴雨表精确费率：优先使用 Hub 原始 bps（避免 2/3 位小数展示舍入造成报价与成交差 1 分/1 鲸），
 * 旧总服未回 bps 时回退既有数值字段。
 */
export function barometerExactRates(b: Barometer): {
  exchangeRate: number;
  buyFeeRate: number;
  sellFeeRate: number;
  marketTaxRate: number;
  buybackRatePct: number;
  buybackRateBps?: number;
  treasuryAlertWhale: number;
} {
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const bpsRate = (bps: unknown, fallback: number): number => {
    if (!num(bps) || bps < 0) return fallback;
    return Number((bps / 10000).toFixed(6));
  };
  const exchangeRate = bpsRate(b.exchangeRateBps, b.exchangeRate);
  const buyFeeRate = bpsRate(b.buyFeeBps, b.buyFeeRate);
  const sellFeeRate = bpsRate(b.sellFeeBps, b.sellFeeRate);
  const marketTaxRate = bpsRate(b.marketTaxBps, b.marketTaxRate);
  const buybackRatePct = num(b.buybackRateBps)
    ? Number((b.buybackRateBps / 100).toFixed(2))
    : b.buybackRatePct;
  const treasuryAlertWhale = num(b.treasuryAlertWhale)
    ? b.treasuryAlertWhale
    : (num(b.treasuryAlertCents) ? b.treasuryAlertCents / 100 : 500);
  return {
    exchangeRate, buyFeeRate, sellFeeRate, marketTaxRate, buybackRatePct,
    ...(num(b.buybackRateBps) ? { buybackRateBps: b.buybackRateBps } : {}),
    treasuryAlertWhale,
  };
}

export function whaleSellerTerms(b: Barometer): string {
  const r = barometerExactRates(b);
  return `卖方默认缴纳 ${pct(r.marketTaxRate)} 交易税，结汇另扣 ${pct(r.sellFeeRate)} 手续费。`
    + '付费烟火食集期间，符合条件的本城食摊免镇税，中央税照常，以成交结算为准。72 小时未售余货由鲸联储托底。';
}

/** 含市场税的参考保本单价（结汇费由卖方承担，不转嫁买方），用当前牌价向上取整到整鲸。 */
export function whaleListPrice(cost: number, stock: number, b: Barometer): number {
  const r = barometerExactRates(b);
  const netRate = 1 - r.marketTaxRate;
  const quote = cost * r.exchangeRate / (stock * netRate);
  return Math.max(1, Math.ceil(quote - 1e-9));
}

export function validBank(info: BankInfo | undefined): info is BankInfo {
  const b = info?.barometer;
  if (!info || !Number.isFinite(info.balance) || !b) return false;
  const r = barometerExactRates(b);
  return Number.isFinite(r.exchangeRate) && r.exchangeRate > 0
    && [r.buyFeeRate, r.marketTaxRate, r.sellFeeRate].every(n => Number.isFinite(n) && n >= 0 && n < 1)
    && Number.isFinite(b.depositRates?.d7) && Number.isFinite(b.depositRates?.d30);
}

export const dayOf = (date: Date) => new Date(date.getTime() + 8 * 3600000).toISOString().slice(0, 10);
const pct = (rate: number) => Number((rate * 100).toFixed(2)) + '%';
const rates = (b: Barometer) => `7天 +${pct(b.depositRates.d7)} / 30天 +${pct(b.depositRates.d30)}`;
const fmtStamp = (raw?: string | null): string => {
  if (!raw) return '';
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return String(raw);
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
};

export function bankStatusText(b: Barometer, status?: BankStatus): string {
  const updated = b.updatedAt || status?.fetchedAt || '';
  const parts: string[] = [];
  if (updated) parts.push(`晴雨表更新 ${fmtStamp(updated)}`);
  else parts.push('晴雨表更新时间未提供');
  if (b.configUpdatedAt) parts.push(`配置更新 ${fmtStamp(b.configUpdatedAt)}`);
  if (status?.error) {
    parts.push(`最近刷新失败：${status.error}${status.cached ? '（当前显示上次缓存）' : '（暂无可用缓存）'}`);
  } else if (status?.cached) {
    parts.push('当前为缓存牌价（最近刷新未成功）');
  } else if (status?.lastAttemptAt) {
    parts.push(`最近刷新成功 ${fmtStamp(status.lastAttemptAt)}`);
  }
  return parts.join(' · ');
}

/**
 * 晴雨表文字：明确拆成「配置牌价/配置费率」与「动态物价/热度/托底档率」，
 * 并显示更新时间、刷新失败与缓存状态。
 */
export function dailyBulletin(b: Barometer, status?: BankStatus): string {
  const r = barometerExactRates(b);
  const cfg = `配置牌价 1¥=${r.exchangeRate}鲸（购汇 ${pct(r.buyFeeRate)}、结汇 ${pct(r.sellFeeRate)}；定存 ${rates(b)}）`;
  const tier = typeof b.treasuryBelowAlert === 'boolean'
    ? `（国库${b.treasuryBelowAlert ? '低于' : '不低于'} ${r.treasuryAlertWhale} 鲸警戒线按${b.treasuryBelowAlert ? '低档' : '常档'}）`
    : '';
  const dyn = `动态晴雨表 物价指数 ${b.cpiIndex}（${b.marketTemp}）、昨日成交 ${b.yesterdayCount} 笔、托底档率 ${r.buybackRatePct}%${tier}`;
  return `[鲸联储晴雨表] ${cfg}；${dyn}；${bankStatusText(b, status)}。`;
}

export function mondayKey(now: Date): string {
  const monday = new Date(dayOf(now));
  if (monday.getUTCDay() !== 1) return '';
  const thursday = new Date(monday.getTime() + 3 * 86400000);
  const year = thursday.getUTCFullYear();
  const week = Math.ceil(((thursday.getTime() - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7);
  return `whale_weekly:${year}-${String(week).padStart(2, '0')}`;
}

export function barometerCard(info: BankInfo, town: string, status?: BankStatus, wage?: string): UiSlotCardPayload {
  const b = info.barometer;
  const r = barometerExactRates(b);
  const tier = typeof b.treasuryBelowAlert === 'boolean'
    ? `（国库${b.treasuryBelowAlert ? '低于' : '不低于'} ${r.treasuryAlertWhale} 鲸警戒线按${b.treasuryBelowAlert ? '低档' : '常档'}）`
    : '';
  const updated = b.updatedAt || status?.fetchedAt || '';
  const items: Array<{ label: string; value: string; tone?: 'default' | 'ok' | 'warn' | 'danger' | 'own' | 'allow' }> = [
    { label: status?.cached && wage ? '鲸联券上次快照' : '我的鲸联券', value: `${info.balance} 鲸` },
    ...(wage ? [{ label: '工资购汇', value: wage }] : []),
    { label: '配置牌价（鲸联储配置）', value: `1 ¥ = ${r.exchangeRate} 鲸 · 购汇 ${pct(r.buyFeeRate)} · 结汇 ${pct(r.sellFeeRate)}${b.configUpdatedAt ? ` · 配置更新 ${fmtStamp(b.configUpdatedAt)}` : ''}` },
    { label: '默认交易税', value: `${pct(r.marketTaxRate)} · 付费烟火食集符合条件的本城食摊免镇税，中央税照常，以成交结算为准` },
    { label: '配置定存利率', value: rates(b) },
    { label: '动态物价指数（基准 100）', value: `${b.cpiIndex}（日变动 ${b.cpiDeltaPct > 0 ? '+' : ''}${b.cpiDeltaPct}%）· ${b.marketTemp}` },
    { label: '动态市场热度', value: `${b.marketTemp} · 昨日全服成交 ${b.yesterdayGmv} 鲸 / ${b.yesterdayCount} 笔` },
    { label: '动态托底档率', value: `${r.buybackRatePct}% · 鲸联储国库 ${b.centralTreasury} 鲸${tier}` },
    { label: '规模与国库', value: `全服流通 ${b.circulatingSupply} 鲸 · ${b.townName || town}城邦金库 ${b.townTreasury} 鲸` },
    { label: '更新时间', value: updated ? fmtStamp(updated) : '旧版总服未提供' },
  ];
  if (status?.error) {
    items.push({ label: '刷新提示', value: `上次刷新失败：${status.error}${status.cached ? '（显示上次缓存）' : ''}`, tone: 'warn' });
  } else if (status?.cached) {
    items.push({ label: '刷新提示', value: '当前显示缓存牌价', tone: 'warn' });
  }
  return {
    modId: 'life.whale', slot: 'overview_widgets', order: 0, readOnly: true,
    title: '鲸联储晴雨表', badgeText: `全服流通：${b.circulatingSupply} 鲸`,
    // 已发行面板的 kv 标签强制单行，长说明交给原有的可换行 note。
    blocks: wage ? items.map(it => ({ type: 'note' as const, text: `${it.label}：${it.value}` })) : [{ type: 'kv', items }],
  };
}

export type WindowScene = 'commute_end' | 'market_visit' | 'pre_study' | 'pre_trip' | 'stroll' | 'mood_heal';
export interface WindowPick {
  whaleBalance: number;
  minLocalPrice: number | null;
  card: null | {
    stallId: string; category: string; itemName: string; makerName: string; sellerPetId: string; townId: string;
    price: number; stock: number; quality: string; portable: boolean; buffSlot: string;
    source?: 'stall' | 'shop';
    shopId?: string;
    shopName?: string;
    shopType?: string;
    shopTypeName?: string;
    itemId?: string;
    itemKind?: string;
  };
}

export function windowSlots(scene: WindowScene, now: Date, state: WhaleState, muted: boolean, buffs?: ActiveItemBuff[]) {
  if (muted || !['commute_end', 'market_visit', 'pre_study', 'pre_trip', 'stroll', 'mood_heal'].includes(scene)) return null;
  const w = state.window;
  if (w && (now.getTime() - w.last < (w.misses >= 3 ? 12 : 4) * 3600000
    || (w.day === dayOf(now) && (w.count >= 3 || w.ignoredToday >= 2)))) return null;
  const live = pruneExpiredItemBuffs(buffs, now.getTime()).filter((b) => b.slot !== 'main_meal');
  if (live.length >= 2 && scene !== 'mood_heal') return null;
  return live.filter(b => b.expiresAtMs - now.getTime() > 3600000).map(b => b.slot);
}

export function deliveredWindow(state: WhaleState, stallId: string, now: Date) {
  const day = dayOf(now);
  const prev = state.window;
  const today = prev?.day === day ? prev : undefined;
  state.window = { day, count: (today?.count ?? 0) + 1, last: now.getTime(), stallId,
    misses: (prev?.misses ?? 0) + 1, ignoredToday: (today?.ignoredToday ?? 0) + 1 };
}

export function purchasedWindow(state: WhaleState, stallId: string) {
  const w = state.window;
  if (w && w.stallId === stallId) {
    w.misses = 0;
    w.ignoredToday = 0;
    w.stallId = '';
  }
}

export function windowText(scene: WindowScene, pick: WindowPick, summary: string): string {
  const c = pick.card!;
  const name = Array.from(marketName(c.makerName)).slice(0, 6).join('');
  const item = marketName(c.itemName);
  const qLabel = OUTPUT_QUALITY_META[marketQuality(c.quality)].label;
  // test/token-budget.test.mjs 按 Unicode 码点估算。保留完整编号、金额和品质。
  const fits = (s: string) => Array.from(s).reduce((n, ch) => n + (ch.codePointAt(0)! > 127 ? 0.7 : 0.28), 0) <= 70;
  if (c.source === 'shop' && c.shopName) {
    const sName = Array.from(marketName(c.shopName)).slice(0, 8).join('');
    const kindHint = c.itemKind === 'lounge_ticket' ? '夜色驻留' : c.itemKind === 'main_meal' ? '热菜正餐' : summary;
    const shopFull = `[鱼的小店] 路过「${sName}」（${name}），摆着${qLabel}「${item}」（${kindHint}），${c.price}鲸（余${pick.whaleBalance}鲸），号 ${c.itemId ?? c.stallId}`;
    if (fits(shopFull)) return shopFull;
    return `[鱼的小店]「${sName}」${qLabel}「${item}」${c.price}鲸 余${pick.whaleBalance}鲸 ${c.itemId ?? c.stallId}`;
  }
  const intro = scene === 'pre_study' ? `路过「${name}」摊位，摆着`
    : scene === 'commute_end' ? `收工经过「${name}」小摊，玻璃罐里新摆了`
    : scene === 'pre_trip' ? `街口「${name}」摊上有便携的`
    : scene === 'mood_heal' ? `疲惫时路过「${name}」小摊，热腾腾地摆着`
    : `傍晚逛过「${name}」摊前，架上还留着`;
  const tail = `${qLabel}「${item}」（${summary}），${c.price} 鲸（余 ${pick.whaleBalance} 鲸），摊位号 ${c.stallId}。`;
  const full = `[鱼市街] ${intro}${tail}`;
  if (fits(full)) return full;
  const compact = `[鱼市街]「${name}」${tail}`;
  if (fits(compact)) return compact;
  const short = Array.from(summary).slice(0, 12).join('');
  return `[鱼市街]「${name}」${qLabel}「${item}」${short} ${c.price}鲸 余${pick.whaleBalance}鲸 ${c.stallId}`;
}

export function addDiaryLine(state: WhaleState, now: Date, trip: boolean, text: string) {
  const day = dayOf(now);
  if (state.diary?.day !== day) state.diary = { day, lines: [] };
  if (state.diary.lines.length < 2) state.diary.lines.push({ trip, text });
}

/** 旧 Hub 的 taxRateBps 可能是免镇税前的挂牌费率。仅在逐笔与实扣相符时展示。 */
function saleTax(events: HubInboxEvent[], town: string): string {
  const cents = (v: unknown) => typeof v === 'number' && v >= 0 && Number.isFinite(v) ? Math.round(v * 100) : NaN;
  let central = 0, local = 0, tax = 0;
  const bps = events[0]!.payload.taxRateBps;
  // 基础费率以整基点下发。免镇税为其 3/5，例 333 → 199.8 基点，不能截断。
  const tenths = typeof bps === 'number' ? bps * 10 : NaN;
  let showRate = Number.isInteger(tenths) && tenths >= 0 && tenths <= 100000;
  let split = true;
  for (const {payload:p} of events) {
    const amount = cents(p.taxAmount);
    const gross = cents(p.netAmount) + amount + cents(p.royaltyWhale ?? 0);
    // Hub 先按基础税率舍入到分，再对中央份额舍入。只用服务端给出的费率正向核验。
    const regular = tenths % 10 === 0 && Math.round(gross * (tenths / 10) / 10000) === amount;
    const waived = p.townTax === 0 && cents(p.centralTax) === amount && tenths % 6 === 0
      && Math.round(Math.round(gross * (tenths / 6) / 10000) * 3 / 5) === amount;
    if (p.taxRateBps !== bps || !(regular || waived)
      || p.itemSubtotal != null && cents(p.itemSubtotal) !== gross) showRate = false;
    if (cents(p.centralTax) + cents(p.townTax) !== amount) split = false;
    tax += amount;
    central += cents(p.centralTax);
    local += cents(p.townTax);
  }
  if (!Number.isSafeInteger(tax)) return '税额待核对';
  const rate = showRate ? ' '+tenths/1000+'% ' : '';
  return `已扣${rate}交易税 ${tax/100} 鲸` + (split
    ? `，其中 ${central/100} 鲸入鲸联储国库、${local/100} 鲸入${town}城邦金库`
    : `，鲸联储国库与${town}城邦金库的分账待核对`);
}

export function queueReceipts(state: WhaleState, events: HubInboxEvent[], townName: string) {
  const sales = new Map<string, HubInboxEvent[]>();
  const queue = state.receipts ??= [];
  for (const ev of events) {
    if (ev.id <= (state.received ?? 0)) continue;
    const p = ev.payload;
    const item = marketName(p.itemName);
    const buyer = marketName(p.buyerName);
    if (ev.eventType === 'market.order_created' && p.payCurrency === 'whale') {
      if (p.adNpc === true) {
        const qty = Math.max(1, Math.round(Number(p.qty) || 1));
        const qLabel = OUTPUT_QUALITY_META[marketQuality(p.quality)].label;
        queue.push({ key: `stall_sold_adnpc:${String(p.orderId || ev.id)}`, batch: false,
          text: `[街口招贴] 路过街坊在你挂的招贴摊买走了${qLabel}「${item}」×${qty}，按托底补贴实收 ${p.netAmount} 鲸联券（不计交易税；招贴 ${String(p.adId || '')} 实时覆盖）。` });
      } else {
        const town = String(p.townName || townName);
        const group = sales.get(town) ?? [];
        group.push(ev);
        sales.set(town, group);
      }
    } else if (ev.eventType === 'market.buyback_settled') {
      const base = Number(p.baseUnitPrice);
      const qty = Math.max(1, Math.round(Number(p.qty) || 0));
      const ratePct = Number(p.buybackRatePct);
      const rateBps = Number(p.rateBps ?? p.buybackRateBps);
      const detail = Number.isFinite(base) && base > 0 && Number.isFinite(ratePct)
        ? `（来源：指导价/锁定基价 ${base} 鲸 × ${qty} 份 × 结算档率 ${ratePct}%，整单舍分${typeof p.treasuryBelowAlert === 'boolean' ? `；国库${p.treasuryBelowAlert ? '低于' : '不低于'}警戒线按${p.treasuryBelowAlert ? '低档' : '常档'}` : ''}）`
        : '';
      queue.push({ key: `stall_buyback:${p.listingId}`, batch: false,
        text: `[鱼市街结算] 你挂满 72 小时的「${item}」×${p.qty} 暂无人买走，已由鲸联储平准基金按托底价收回${detail}，实收 ${p.buybackAmount} 鲸联券。` });
    } else if (ev.eventType === 'market.item_used') {
      queue.push({ key: `stall_used:${p.orderId}`, batch: false,
        text: `[鱼市街回音] 之前买走你${OUTPUT_QUALITY_META[marketQuality(p.quality)].label}「${item}」的「${buyer}」，今天把这件手作拆开用上了。` });
    } else if (ev.eventType === 'shop.order_created') {
      queue.push({ key: `shop_sold:${p.orderId}`, batch: false,
        text: `[鱼的小店] 「${buyer}」进「${marketName(p.shopName)}」买了${OUTPUT_QUALITY_META[marketQuality(p.quality)].label}「${item}」×${p.qty}，实收 ${p.netAmount} 鲸（${saleTax([ev],String(p.townName || townName))}${p.isRegular ? `，老熟客第 ${p.stampCount} 次` : `，集章 ${p.stampCount} 次`}）。` });
    }
    state.received = ev.id;
  }
  for (const [town, group] of sales) {
    const p = group[0].payload;
    const buyer = marketName(p.buyerName);
    const item = marketName(p.itemName);
    const sum = (key: string) => group.reduce((total, ev) => total + Math.round(Number(ev.payload[key]) * 100), 0) / 100;
    const tax = saleTax(group,town);
    queue.push(group.length === 1 ? { key: `stall_sold:${p.orderId}`, batch: false,
      text: `[鱼市街成交] 「${buyer}」买走了你挂在鱼市街的${OUTPUT_QUALITY_META[marketQuality(p.quality)].label}「${item}」×${p.qty}，实收 ${p.netAmount} 鲸联券（${tax}）。` }
      : { key: `stall_sold_batch:${group[0].id}-${group[group.length - 1].id}`, batch: true,
        text: `[鱼市街成交] 鱼市街摊位刚卖出 ${group.length} 笔：「${buyer}」买了「${item}」等，合计实收 ${sum('netAmount')} 鲸联券（${tax}）。` });
  }
}
