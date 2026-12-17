import { pruneExpiredItemBuffs, type ActiveItemBuff } from './item-effects.ts';
import { marketName, marketQuality, OUTPUT_QUALITY_META, type OutputQualityId } from './town-life.ts';
import type { UiSlotCardPayload } from './ui-v2.ts';
import type { HubInboxEvent } from './hub-client.ts';
import { normWhaleLedgerRecord, type WhaleLedgerRecord } from './ledger.ts';

export interface Barometer {
  exchangeRate: number;
  buyFeeRate: number;
  sellFeeRate: number;
  marketTaxRate: number;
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
  townName: string | null;
  townTreasury: number;
  townWeekTax: number;
}

export interface BankInfo {
  balance: number;
  todayBuyUsed: number;
  todayBuyLimit: number;
  todaySellUsed: number;
  todaySellLimit: number;
  deposits: { id: string; principal: number; maturesAt: string; status: string; expectedInterest: number }[];
  barometer: Barometer;
}

export interface ShopRestockRollbackWorkOutput {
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
    meta?: Record<string, unknown>;
  };
  prepCost?: number;
  energyCost?: number;
  rollback?: {
    workOutputs?: ShopRestockRollbackWorkOutput[];
    pantry?: ShopRestockRollbackPantry[];
    cookedDishes?: ShopRestockRollbackDish[];
    prepCost?: number;
    energyCost?: number;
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
  window?: { day: string; count: number; last: number; misses: number; ignoredToday: number; stallId: string };
  diary?: { day: string; lines: { trip: boolean; text: string }[] };
  weekly?: string;
  receipts?: { key: string; text: string; batch: boolean }[];
  received?: number;
  // 本地只保留需要重放的请求，任何余额与定存信息均以 Hub 为准。
  pending?: { owner: string; key: string; path: string; body: Record<string, unknown> };
  purchase?: { owner: string; key: string; stallId: string; qty: number; currency?: MarketCurrency;
    shopId?: string; reservedOwn?: number; makerName?: string; quality?: string;
    /** 单 24：带券购买挂起单持久化券号与来源招贴，重试复用同券同单。 */
    couponId?: string; fromAdId?: string };
  shopRestock?: PendingShopRestock;
  shopRemove?: PendingShopRemove;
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
  if (record(p) && str(p.owner) && str(p.key) && record(p.body)) {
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
      ...(typeof t.couponId === 'string' && t.couponId.trim() ? { couponId: t.couponId.trim() } : {}),
      ...(typeof t.fromAdId === 'string' && t.fromAdId.trim() ? { fromAdId: t.fromAdId.trim() } : {}) };
    if (t.currency === 'legacy' && nat(t.reservedOwn) && t.reservedOwn > 0) {
      out.purchase = { ...common, currency: 'legacy', reservedOwn: t.reservedOwn,
        makerName: marketName(t.makerName), quality: marketQuality(t.quality) };
    } else if (t.currency === 'whale' || t.currency === undefined) {
      out.purchase = { ...common, currency: 'whale', ...(str(t.shopId) ? { shopId: t.shopId } : {}) };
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
      nextSr.rollback = rb;
    }
    out.shopRestock = nextSr;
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

/** 对应一次卖出后统一结汇的含税单价，使用总服当前牌价，向上取整到整鲸。 */
export function whaleListPrice(cost: number, stock: number, b: Barometer): number {
  const netRate = (1 - b.marketTaxRate) * (1 - b.sellFeeRate);
  const quote = cost * b.exchangeRate / (stock * netRate);
  return Math.max(1, Math.ceil(quote - 1e-9));
}

export function validBank(info: BankInfo | undefined): info is BankInfo {
  const b = info?.barometer;
  return !!info && Number.isFinite(info.balance) && !!b && Number.isFinite(b.exchangeRate) && b.exchangeRate > 0
    && [b.buyFeeRate, b.marketTaxRate, b.sellFeeRate].every(n => Number.isFinite(n) && n >= 0 && n < 1)
    && Number.isFinite(b.depositRates?.d7) && Number.isFinite(b.depositRates?.d30);
}

export const dayOf = (date: Date) => new Date(date.getTime() + 8 * 3600000).toISOString().slice(0, 10);
const pct = (rate: number) => Number((rate * 100).toFixed(2)) + '%';
const rates = (b: Barometer) => `7天 +${pct(b.depositRates.d7)} / 30天 +${pct(b.depositRates.d30)}`;

export function dailyBulletin(b: Barometer): string {
  return `[鲸联储晴雨表] 今日牌价 1¥=${b.exchangeRate}鲸，鱼市街物价指数 ${b.cpiIndex}（${b.marketTemp}），昨日成交 ${b.yesterdayCount} 笔；定存 ${rates(b)}，当前结汇手续费 ${pct(b.sellFeeRate)}。`;
}

export function mondayKey(now: Date): string {
  const monday = new Date(dayOf(now));
  if (monday.getUTCDay() !== 1) return '';
  const thursday = new Date(monday.getTime() + 3 * 86400000);
  const year = thursday.getUTCFullYear();
  const week = Math.ceil(((thursday.getTime() - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7);
  return `whale_weekly:${year}-${String(week).padStart(2, '0')}`;
}

export function barometerCard(info: BankInfo, town: string): UiSlotCardPayload {
  const b = info.barometer;
  return {
    modId: 'life.whale', slot: 'overview_widgets', order: 0, readOnly: true,
    title: '鲸联储晴雨表', badgeText: `全服流通：${b.circulatingSupply} 鲸`,
    blocks: [{ type: 'kv', items: [
      { label: '我的鲸联券', value: `${info.balance} 鲸` },
      { label: '今日牌价', value: `1 ¥ = ${b.exchangeRate.toFixed(2)} 鲸 · 购汇 ${pct(b.buyFeeRate)} · 结汇 ${pct(b.sellFeeRate)}` },
      { label: '定存利率', value: rates(b) },
      { label: '物价指数（基准 100）', value: `${b.cpiIndex}（日变动 ${b.cpiDeltaPct > 0 ? '+' : ''}${b.cpiDeltaPct}%）· ${b.marketTemp}` },
      { label: '昨日全服成交', value: `${b.yesterdayGmv} 鲸 · ${b.yesterdayCount} 笔` },
      { label: '全服流通', value: `${b.circulatingSupply} 鲸` },
      { label: '鲸联储国库', value: `${b.centralTreasury} 鲸 · 托底 ${b.buybackRatePct}%` },
      { label: `${b.townName || town}城邦金库`, value: `${b.townTreasury} 鲸` },
    ] }],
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

export function queueReceipts(state: WhaleState, events: HubInboxEvent[], townName: string) {
  const sales = new Map<string, HubInboxEvent[]>();
  const queue = state.receipts ??= [];
  for (const ev of events) {
    if (ev.id <= (state.received ?? 0)) continue;
    const p = ev.payload;
    const item = marketName(p.itemName);
    const buyer = marketName(p.buyerName);
    if (ev.eventType === 'market.order_created' && p.payCurrency === 'whale') {
      const town = String(p.townName || townName);
      const group = sales.get(town) ?? [];
      group.push(ev);
      sales.set(town, group);
    } else if (ev.eventType === 'market.buyback_settled') {
      queue.push({ key: `stall_buyback:${p.listingId}`, batch: false,
        text: `[鱼市街结算] 你挂满 72 小时的「${item}」×${p.qty} 暂无人买走，已由鲸联储平准基金按托底价收回，实收 ${p.buybackAmount} 鲸联券。` });
    } else if (ev.eventType === 'market.item_used') {
      queue.push({ key: `stall_used:${p.orderId}`, batch: false,
        text: `[鱼市街回音] 之前买走你${OUTPUT_QUALITY_META[marketQuality(p.quality)].label}「${item}」的「${buyer}」，今天把这件手作拆开用上了。` });
    } else if (ev.eventType === 'shop.order_created') {
      queue.push({ key: `shop_sold:${p.orderId}`, batch: false,
        text: `[鱼的小店] 「${buyer}」进「${marketName(p.shopName)}」买了${OUTPUT_QUALITY_META[marketQuality(p.quality)].label}「${item}」×${p.qty}，实收 ${p.netAmount} 鲸（5%税 ${p.taxAmount} 鲸${p.isRegular ? `，老熟客第 ${p.stampCount} 次` : `，集章 ${p.stampCount} 次`}）。` });
    }
    state.received = ev.id;
  }
  for (const [town, group] of sales) {
    const p = group[0].payload;
    const buyer = marketName(p.buyerName);
    const item = marketName(p.itemName);
    const sum = (key: string) => group.reduce((total, ev) => total + Math.round(Number(ev.payload[key]) * 100), 0) / 100;
    queue.push(group.length === 1 ? { key: `stall_sold:${p.orderId}`, batch: false,
      text: `[鱼市街成交] 「${buyer}」买走了你挂在鱼市街的${OUTPUT_QUALITY_META[marketQuality(p.quality)].label}「${item}」×${p.qty}，实收 ${p.netAmount} 鲸联券（已扣 5% 交易税 ${p.taxAmount} 鲸，其中 ${p.centralTax} 鲸入鲸联储国库、${p.townTax} 鲸入${town}城邦金库）。` }
      : { key: `stall_sold_batch:${group[0].id}-${group[group.length - 1].id}`, batch: true,
        text: `[鱼市街成交] 鱼市街摊位刚卖出 ${group.length} 笔：「${buyer}」买了「${item}」等，合计实收 ${sum('netAmount')} 鲸联券（已扣 5% 交易税 ${sum('taxAmount')} 鲸，按 3:2 划入鲸联储国库与${town}城邦金库）。` });
  }
}
