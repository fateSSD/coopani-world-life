/**
 * Batch 3 · 鱼的小店（6 业态 · 跨鱼进店消费 · 四道防洪闸 NPC 兜底 · 夜色余韵）。
 *
 * 硬约束：
 * - 所有跨鱼买货（包括鱼小店买到的生鲜 / 手作）一律 `nonResellable: true`，只可自用/下厨/收进作品仓，禁止转卖；
 * - 所有品质字段透传 `marketQuality(quality)`（common/good/fine/masterwork），禁止写死降级为 `good`；
 * - NPC 补位现金占比严格封顶 ≤45%，随渗透率 p 指数衰减退场（0.35 * exp(-2.5 * p)）；
 * - 禁止硬编码特定地名，完全沿用动态 town/city 字段；
 * - 零导入 state.ts，防止循环依赖（由 state.ts 统一 re-export）。
 */

import { addCookedDishEntry, addPantryItem, cookedDishStackKey, inferIngredientId, isOutputQualityId, type CookedDishItem, type PantryItem } from './farm.ts';
import { computeMoodBaselineOpts, applyMoodFacetDelta, computeTotalMood, type MoodFacets } from './mood-facets.ts';
import { DLC_CUISINE_RECIPES, type CuisineId } from './cuisines.ts';
import {
  addWorkOutputEntry,
  applyMainMealEffectOnEat,
  findExactRecipe,
  findRecipe,
  findWorkbenchRecipe,
  formatMainMealPreview,
  resolveWorkOutputEffect,
  workOutputCabinetError,
  RECIPES,
  WORKBENCH_RECIPES,
  type RecipeDef,
  type RecipeHostState,
  type WorkbenchRecipeDef,
} from './recipes.ts';
import { createActiveMealBuff } from './meal-buff.ts';
import {
  getMealMatrixEntry,
  getMealPreset,
  normalizeMealQuality,
  normalizeMealTier,
  validateMealAllocation,
} from './meal-buff-presets.ts';
import { applyActiveItemBuff, formatEffectSummary, previewEffect, qualityBuff, type ActiveItemBuff } from './item-effects.ts';
import { CABINET_CAPS, isNeighborWork } from './home-decor.ts';
import {
  marketName,
  marketQuality,
  OUTPUT_QUALITY_META,
  type OutputQualityId,
  type WorkOutputItem,
} from './town-life.ts';
import { isDlcEstateFrozen, type DlcEstateState, type DlcShopState } from './dlc-estate.ts';

export type FishShopTypeId =
  | 'agro_shop'
  | 'drink_shop'
  | 'restaurant'
  | 'craft_studio'
  | 'jazz_livehouse'
  | 'cozy_bar';

export type FishShopSizeTier = 'small' | 'medium' | 'large';
export type FishShopItemKind = 'produce' | 'craft' | 'drink' | 'main_meal' | 'lounge_ticket';

export interface FishShopTypeDef {
  id: FishShopTypeId;
  label: string;
  tierLabel: 'L1' | 'L2' | 'L3';
  defaultSlots: number;
  baseSetupFee: number;
  supportedItemKinds: readonly FishShopItemKind[];
  moodHealScene: boolean;
  summary: string;
}

export const FISH_SHOP_TYPES: Record<FishShopTypeId, FishShopTypeDef> = {
  agro_shop: {
    id: 'agro_shop',
    label: '农副铺',
    tierLabel: 'L1',
    defaultSlots: 6,
    baseSetupFee: 0,
    supportedItemKinds: ['produce'],
    moodHealScene: false,
    summary: '售卖农场鲜蔬果品与牧场蛋奶（买家入篮绑定自用，不可转卖）。',
  },
  drink_shop: {
    id: 'drink_shop',
    label: '饮品铺',
    tierLabel: 'L2',
    defaultSlots: 6,
    baseSetupFee: 40,
    supportedItemKinds: ['drink'],
    moodHealScene: true,
    summary: '现制茶饮与冷热特调，消解倦意与小额郁闷，触发疲惫情绪橱窗推荐。',
  },
  restaurant: {
    id: 'restaurant',
    label: '餐厅',
    tierLabel: 'L3',
    defaultSlots: 6,
    baseSetupFee: 40,
    supportedItemKinds: ['main_meal', 'drink'],
    moodHealScene: true,
    summary: '提供主修/辅修菜系现炒热菜与正餐主菜，同步激活独立 main_meal 槽位 Buff。',
  },
  craft_studio: {
    id: 'craft_studio',
    label: '手工艺坊',
    tierLabel: 'L3',
    defaultSlots: 6,
    baseSetupFee: 40,
    supportedItemKinds: ['craft'],
    moodHealScene: false,
    summary: '上架工坊匠心手作品（全品质透传，买家收入作品仓绑定自用）。',
  },
  jazz_livehouse: {
    id: 'jazz_livehouse',
    label: '爵士 Live House',
    tierLabel: 'L3',
    defaultSlots: 6,
    baseSetupFee: 40,
    supportedItemKinds: ['lounge_ticket', 'drink'],
    moodHealScene: true,
    summary: '晚间现场演奏席位与特调门票，消费触发 2–4 小时「夜色余韵」惬意加成。',
  },
  cozy_bar: {
    id: 'cozy_bar',
    label: '街角小酒馆',
    tierLabel: 'L3',
    defaultSlots: 6,
    baseSetupFee: 40,
    supportedItemKinds: ['lounge_ticket', 'drink', 'main_meal'],
    moodHealScene: true,
    summary: '深夜暖灯微醺据点，小酌热食并触发「夜色余韵」与高情绪疗愈推荐。',
  },
};

export const FISH_SHOP_SIZE_TIERS: Record<FishShopSizeTier, { slots: number; licenseFeeWhale: number; label: string }> = {
  small: { slots: 6, licenseFeeWhale: 0, label: '小型临街铺（6格）' },
  medium: { slots: 12, licenseFeeWhale: 40, label: '中型双开间（12格）' },
  large: { slots: 20, licenseFeeWhale: 80, label: '大型独栋工坊（20格）' },
};

export const SHOP_KIND_LABELS: Record<FishShopItemKind, string> = {
  produce: '农产', craft: '手工艺品', drink: '饮品', main_meal: '主菜', lounge_ticket: '门票',
};

/** 远端业态只认原表的 id。招牌、业态显示名和商品名均不能决定准入。 */
export function registeredShopType(id: unknown): FishShopTypeDef | undefined {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(FISH_SHOP_TYPES, id)
    ? FISH_SHOP_TYPES[id as FishShopTypeId] : undefined;
}

export function isShopItemKind(value: unknown): value is FishShopItemKind {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SHOP_KIND_LABELS, value);
}

/** 仅作库存选择与过期校验，不从客户端的键解出成本。数量可变化，提交时单查这一批是否够用。 */
export function shopProduceBatchKey(p: PantryItem): string {
  return JSON.stringify([p.id, p.itemId || inferIngredientId(p.name).itemId, p.name, p.kind,
    p.origin, p.unitCost, p.quality, p.freshVeg, p.acquiredAt]);
}

/** 按菜格退回时的合堆规则选批。行号和余量可变，原库存耗尽后同名新锅不能接替旧选择。 */
export function shopMealBatches(dishes: CookedDishItem[], legacyTool = false) {
  const groups = new Map<string, CookedDishItem[]>();
  for (const d of dishes) {
    if (!(d.qty > 0) || d.nonResellable) continue;
    // 未标品质的旧菜在小店和菜格的默认品质不同。面板按实际上架品质分开，未选批的工具沿用原分组。
    const key = (legacyTool ? '' : marketQuality(d.quality) + '|') + cookedDishStackKey(d);
    const rows = groups.get(key);
    if (rows) rows.push(d);
    else groups.set(key, [d]);
  }
  return Array.from(groups, ([key, rows]) => ({
    batchKey: JSON.stringify([key, rows.map(d => JSON.stringify([d.id, d.cookedAt])).sort()]),
    qty: rows.reduce((sum, d) => sum + d.qty, 0),
    rows,
  }));
}

/** 缺省才允许取默认品类。两个入口都保留显式空值、类型错误和别名冲突。 */
export function shopListingArgs(raw: Record<string, unknown>, outer: Record<string, unknown> = {}) {
  const field = (...values: unknown[]) => {
    const inputs = values.filter(v => v !== undefined);
    return inputs.every(v => v === inputs[0]) ? inputs[0] : null;
  };
  const number = (v: unknown) => v === undefined ? undefined : typeof v === 'number' ? v : NaN;
  const kind = field(raw.itemKind, raw.item_kind, outer.itemKind, outer.item_kind);
  const id = field(raw.itemId, raw.item_id, outer.stall_id);
  const mode = field(raw.sourceMode, raw.source_mode, outer.sourceMode, outer.source_mode);
  const batch = field(raw.produceBatchKey, raw.produce_batch_key, outer.produceBatchKey, outer.produce_batch_key);
  const meal = field(raw.mealBatchKey, raw.meal_batch_key, outer.mealBatchKey, outer.meal_batch_key);
  const sourceMode: 'recipe' | 'inventory' | null | undefined =
    mode === undefined || mode === 'recipe' || mode === 'inventory' ? mode : null;
  return {
    sourceMode,
    produceBatchKey: batch === undefined ? undefined : typeof batch === 'string' ? batch : '',
    mealBatchKey: meal === undefined ? undefined : typeof meal === 'string' ? meal : '',
    itemKind: kind === undefined ? undefined : typeof kind === 'string' ? kind.trim().toLowerCase() : '',
    itemId: id === undefined ? undefined : typeof id === 'string' ? id.trim() : '',
    stock: number(field(raw.stock, outer.stock)),
    stockDelta: number(field(raw.stockDelta, raw.stock_delta, outer.stockDelta, outer.stock_delta)),
  };
}

/** 自动清退比主动下架保守。旧批次来源不明时不推定可退，也不以售价折算成本。 */
export function canReturnShopStock(item: { itemKind: string; meta?: Record<string, unknown> }): boolean {
  const m = item.meta;
  if (!m || typeof m.sourceName !== 'string' || !m.sourceName.trim()) return false;
  const validCost = typeof m.sourceUnitCost === 'number' && Number.isFinite(m.sourceUnitCost) && m.sourceUnitCost >= 0;
  switch (item.itemKind) {
    case 'produce':
      return (m.origin === 'home-grown' || m.origin === 'ranch') && validCost && typeof m.itemId === 'string' && !!m.itemId;
    case 'drink':
    case 'craft':
      return (item.itemKind === 'craft' || m.fromWorkOutput === true)
        && typeof m.jobId === 'string' && !!m.jobId && typeof m.sourceValue === 'number' && Number.isFinite(m.sourceValue) && m.sourceValue > 0;
    case 'main_meal':
      return m.fromCookedDish === true && typeof m.recipeId === 'string' && !!m.recipeId && validCost;
    default:
      return false;
  }
}

export function findFishShopType(raw: unknown): FishShopTypeDef | null {
  const key = String(raw ?? '').trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(FISH_SHOP_TYPES, key)) return FISH_SHOP_TYPES[key as FishShopTypeId];
  return (Object.values(FISH_SHOP_TYPES).find((d) => d.label === String(raw ?? '').trim()) ?? null);
}

/**
 * 与总服 shops.ts 对齐的店名清洗：剔除标点符号/注入符，截断 20 字，空值回退「街角小店」。
 */
export function sanitizeShopName(raw: unknown): string {
  const cleaned = Array.from(String(raw ?? '').replace(/[^\p{L}\p{N}\s·_-]/gu, '').trim())
    .slice(0, 20)
    .join('')
    .trim();
  return cleaned || '街角小店';
}

export const SHOP_TYPE_CHANGE_COOLDOWN_MS = 7 * 86_400_000;

/** 按目标业态档位计算换业态所需鲸联券：L1: 20 鲸 / L2: 30 鲸 / L3: 40 鲸。 */
export function calcShopTypeChangeFeeWhale(targetType: FishShopTypeId): number {
  const def = FISH_SHOP_TYPES[targetType];
  if (!def) return 40;
  if (def.tierLabel === 'L1') return 20;
  if (def.tierLabel === 'L2') return 30;
  return 40;
}

export interface ItemValuePitchInput {
  price: number;
  currencyUnit: '鲸' | '元';
  durationHours?: number;
  slot?: string;
  slotLabel?: string;
  quality: OutputQualityId | string;
  isNeighborCraft?: boolean;
  canDisplayInCabinet?: boolean;
}

function canCollectPurchase(opts: ItemValuePitchInput): boolean {
  return opts.isNeighborCraft === true
    && !workOutputCabinetError(marketQuality(opts.quality), opts.canDisplayInCabinet === true);
}

/**
 * 高价物品价值翻译标签（供 life_buy 与小店商品描述共用）：
 * - 长效（>=24h）折算天数与日均成本，非主菜/茶饮槽位提示可叠加；
 * - 仅标记满足街坊珍藏角准入条件的成品。
 */
export function formatItemValuePitch(opts: ItemValuePitchInput): string {
  const parts: string[] = [];
  const dur = Number(opts.durationHours ?? 0);
  const price = Number(opts.price ?? 0);
  if (Number.isFinite(dur) && dur >= 24 && Number.isFinite(price) && price > 0) {
    const days = Math.round((dur / 24) * 10) / 10;
    const perDay = Math.max(1, Math.round(price / (dur / 24)));
    const stackable = opts.slot && opts.slot !== 'main_meal' && opts.slot !== 'aroma_drink'
      ? '·可叠正餐茶饮'
      : '';
    parts.push(`长效${Math.round(dur)}h(约${days}天·折合~${perDay}${opts.currencyUnit}/天${stackable})`);
  }
  if (canCollectPurchase(opts)) {
    parts.push(`★可入客厅珍藏角(居家陈列时按品质提升心情基线·全角合计上限+${CABINET_CAPS.neighborMood}·不消耗物品)`);
  }
  return parts.join(' · ');
}

export function previewMarketWorkOutput(
  output: Pick<WorkOutputItem, 'jobId' | 'domain' | 'name'>,
  catalog: readonly WorkbenchRecipeDef[],
  opts: Pick<ItemValuePitchInput, 'price' | 'currencyUnit' | 'quality' | 'isNeighborCraft'>,
) {
  const eff = previewEffect(resolveWorkOutputEffect(output, catalog), marketQuality(opts.quality));
  const value = { ...opts, durationHours: eff.buff?.durationHours, slot: eff.buff?.slot, canDisplayInCabinet: eff.displayableInCabinet };
  return {
    summary: formatEffectSummary({ ...eff, displayableInCabinet: false }),
    pitch: formatItemValuePitch(value),
    canCollect: canCollectPurchase(value),
  };
}

export function normalizeServerShopQuality(q: OutputQualityId | string): 'normal' | 'good' | 'fine' | 'masterwork' {
  const mq = marketQuality(q);
  if (mq === 'common') return 'normal';
  if (mq === 'exquisite') return 'masterwork';
  return mq;
}

/** 第一闸：NPC 补位率指数衰减退场 `0.35 * exp(-2.5 * p)`（p>=0.6 时 < 10%）。 */
export function calcNpcFillRate(penetration: number): number {
  const p = Number.isFinite(penetration) ? Math.max(0, Math.min(1, penetration)) : 0;
  return Math.round(0.35 * Math.exp(-2.5 * p) * 1000) / 1000;
}

/** 第二闸：NPC 现金支付严格封顶标价 45%（0.45 * price * qty），堵死跨币套利。 */
export function calcNpcShopCashCap(unitPriceWhale: number, qty = 1): number {
  const unitCents = Math.floor(Math.max(0, unitPriceWhale) * 100 * 0.45);
  return Math.round((unitCents * Math.max(0, Math.floor(qty))) / 100 * 100) / 100;
}

/** 校验 NPC 补位现金绝不超过原成本与售价 45%，无正套利空间。 */
export function verifyNpcCrossCurrencyArbitrage(opts: {
  unitPriceWhale: number;
  qty: number;
  maxCashRatio?: number;
}): { cashCapWhale: number; cashRatio: number; safe: boolean } {
  const gross = Math.max(0.01, opts.unitPriceWhale * Math.max(1, opts.qty));
  const cashCapWhale = calcNpcShopCashCap(opts.unitPriceWhale, opts.qty);
  const cashRatio = Math.round((cashCapWhale / gross) * 1000) / 1000;
  const maxRatio = opts.maxCashRatio ?? 0.45;
  return { cashCapWhale, cashRatio, safe: cashRatio <= maxRatio + 1e-6 };
}

export const SHOP_GIG_GENRES = [
  '爵士蓝调',
  '民谣弹唱',
  '原声吉他',
  '夜色钢琴',
  '城郊微醺R&B',
] as const;

export function isDrinkWorkbenchRecipe(wb: WorkbenchRecipeDef): boolean {
  return wb.station === 'tea' && wb.id !== 'wb_beeswax_candle' && wb.id !== 'wb_tea_osmanthus_cookie_tin';
}

export interface ShopRecipeSnapshotBuff {
  buffId: string;
  slot: ActiveItemBuff['slot'];
  stackKey?: string;
  durationHours: number;
  summary: string;
  modifiers: Record<string, number>;
  buffAlreadyQualityScaled?: boolean;
}

export interface ShopRecipeSnapshot {
  schemaVersion: 1;
  kind: 'drink' | 'main_meal' | 'craft';
  name: string;
  effectSummary: string;
  tier?: 'simple' | 'chef' | 'feast';
  cuisineId?: string;
  mealAllocation?: Record<string, number>;
  stationLabel?: string;
  domain?: string;
  customRecipe?: boolean;
  buff?: ShopRecipeSnapshotBuff;
}

const SNAP_BUFF_SLOTS = new Set<string>(['aroma_drink', 'wear_carry', 'media_read', 'care_agri']);

/** 读取侧防御性清洗（Hub 写入时已裁过一次，这里仍限幅防旧服/伪造 meta 直接生效）。 */
export function normalizeShopRecipeSnapshot(raw: unknown): ShopRecipeSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const kind = o.kind === 'drink' || o.kind === 'main_meal' || o.kind === 'craft' ? o.kind : null;
  const name = String(o.name ?? '').trim().slice(0, 48);
  if (!kind || !name) return null;
  const out: ShopRecipeSnapshot = {
    schemaVersion: 1,
    kind,
    name,
    effectSummary: String(o.effectSummary ?? '').trim().slice(0, 240),
    ...(o.customRecipe !== undefined ? { customRecipe: Boolean(o.customRecipe) } : {}),
    ...(o.tier === 'simple' || o.tier === 'chef' || o.tier === 'feast' ? { tier: o.tier } : {}),
    ...(String(o.cuisineId ?? '').trim() ? { cuisineId: String(o.cuisineId).trim().slice(0, 24) } : {}),
    ...(String(o.stationLabel ?? '').trim() ? { stationLabel: String(o.stationLabel).trim().slice(0, 24) } : {}),
    ...(String(o.domain ?? '').trim() ? { domain: String(o.domain).trim().slice(0, 24) } : {}),
  };
  if (o.mealAllocation && typeof o.mealAllocation === 'object' && !Array.isArray(o.mealAllocation)) {
    const ma: Record<string, number> = {};
    for (const k of ['decay_resist', 'work_load', 'study_gain', 'craft_quality', 'mood_buffer']) {
      const v = Number((o.mealAllocation as Record<string, unknown>)[k]);
      if (Number.isInteger(v) && v >= 0 && v <= 50) ma[k] = v;
    }
    if (Object.keys(ma).length === 5) out.mealAllocation = ma;
  }
  const rb = o.buff && typeof o.buff === 'object' && !Array.isArray(o.buff) ? (o.buff as Record<string, unknown>) : null;
  if (rb) {
    const buffId = String(rb.buffId ?? '').trim().slice(0, 64);
    const slot = String(rb.slot ?? '').trim();
    const dur = Number(rb.durationHours);
    const modifiers: Record<string, number> = {};
    if (rb.modifiers && typeof rb.modifiers === 'object' && !Array.isArray(rb.modifiers)) {
      for (const [k, val] of Object.entries(rb.modifiers as Record<string, unknown>)) {
        if (Object.keys(modifiers).length >= 12) break;
        if (!/^[a-zA-Z0-9_]{1,40}$/.test(k)) continue;
        const n = Number(val);
        if (Number.isFinite(n)) modifiers[k] = Math.max(-0.5, Math.min(0.5, Math.round(n * 10000) / 10000));
      }
    }
    const rawStackKey = typeof rb.stackKey === 'string' ? rb.stackKey.trim().slice(0, 48) : '';
    const stackKey = rawStackKey && /^[a-zA-Z0-9_-]+$/.test(rawStackKey) ? rawStackKey : undefined;
    if (buffId && SNAP_BUFF_SLOTS.has(slot) && Number.isFinite(dur) && dur > 0) {
      out.buff = {
        buffId,
        slot: slot as ActiveItemBuff['slot'],
        ...(stackKey ? { stackKey } : {}),
        durationHours: Math.max(0.25, Math.min(72, Math.round(dur * 100) / 100)),
        summary: String(rb.summary ?? '').trim().slice(0, 120),
        modifiers,
        buffAlreadyQualityScaled: true,
      };
    }
  }
  return out;
}

/**
 * 店主本机上架前生成不可变配方快照与来源标识（2026-12-24，反馈④）：
 * - 自创/个人笔记本/外部工坊配方（`modId` / `nsId` 或本地查不到对应配方）标 `customRecipe: true`；
 * - 在店主本机算好 `effectSummary`、品质折算后的 `buff`（drink）或 `tier`+`cuisineId`+`mealAllocation`（main_meal），
 *   随 `meta` 一并存到 Hub，别的买家本机即使没有这份自创配方也能如实看到与生效，绝不按名字误借同名标准配方。
 */
export function buildShopListingRecipeMeta(opts: {
  itemName: string;
  itemKind: string;
  quality: string;
  itemMeta: Record<string, unknown>;
  workbenchCatalog: readonly (WorkbenchRecipeDef & { modId?: string; nsId?: string })[];
  dishCatalog: readonly (RecipeDef & { modId?: string; nsId?: string })[];
  nowMs?: number;
}): { sourceKind?: string; recipeNsId?: string; customRecipe?: boolean; recipeSnapshot?: ShopRecipeSnapshot } {
  const kind = String(opts.itemKind || '').trim().toLowerCase();
  if (kind !== 'drink' && kind !== 'main_meal' && kind !== 'craft') return {};
  const quality = marketQuality(opts.quality);
  const power = QUALITY_POWER[quality] ?? 1;
  const meta = opts.itemMeta;
  const foodGain = Math.min(55, Math.round(28 * power));
  const energyGain = Math.round(12 * power);

  if (kind === 'drink') {
    const jobId = typeof meta.jobId === 'string' ? meta.jobId.trim() : '';
    const wb = jobId
      ? (opts.workbenchCatalog.find((x) => x.id === jobId || x.nsId === jobId) ?? undefined)
      : opts.workbenchCatalog.find((x) => isDrinkWorkbenchRecipe(x) && (x.name === opts.itemName || x.aliases.includes(opts.itemName)));
    const modId = wb?.modId;
    const nsId = wb?.nsId || (wb && modId ? wb.id : undefined);
    const customRecipe = Boolean(meta.customRecipe === true || modId || nsId || !wb);
    const sourceKind = customRecipe
      ? (modId === 'personal_notebook' ? 'custom_notebook' : 'custom_drink')
      : 'standard_workbench';
    const effectSummary = wb
      ? describeShopItemEffect(
          { itemName: opts.itemName, itemKind: 'drink', quality, meta: { ...meta, jobId: wb.id } },
          opts.workbenchCatalog,
        )
      : describeShopItemEffect({ itemName: opts.itemName, itemKind: 'drink', quality, meta: { jobId: '__custom_unresolved__' } }, []);
    let buff: ShopRecipeSnapshotBuff | undefined;
    if (wb?.effect?.buff) {
      const b = qualityBuff(wb.effect.buff, quality);
      buff = {
        buffId: b.buffId,
        slot: b.slot,
        ...(b.stackKey ? { stackKey: b.stackKey } : {}),
        durationHours: b.durationHours,
        summary: b.summary,
        modifiers: { ...b.modifiers },
      };
    }
    return {
      sourceKind,
      customRecipe,
      ...(nsId ? { recipeNsId: nsId } : {}),
      recipeSnapshot: {
        schemaVersion: 1,
        kind: 'drink',
        name: opts.itemName,
        effectSummary,
        customRecipe,
        ...(wb?.stationLabel ? { stationLabel: wb.stationLabel } : {}),
        ...(wb?.domain ? { domain: String(wb.domain) } : {}),
        ...(buff ? { buff } : {}),
      },
    };
  }

  if (kind === 'main_meal') {
    const metaRecipeId = typeof meta.recipeId === 'string' ? meta.recipeId.trim() : '';
    const rec = metaRecipeId
      ? (findExactRecipe(metaRecipeId, opts.dishCatalog) as (RecipeDef & { modId?: string; nsId?: string }) | null)
      : opts.dishCatalog.find((r) => r.name === opts.itemName);
    const modId = rec?.modId;
    const nsId = rec?.nsId || (rec && modId ? rec.id : undefined);
    const customRecipe = Boolean(meta.customRecipe === true || modId || nsId || !rec);
    const sourceKind = customRecipe
      ? (modId === 'personal_notebook' ? 'custom_notebook' : 'custom_main_meal')
      : 'standard_dish';
    const tier: 'simple' | 'chef' | 'feast' = rec?.tier
      ?? (meta.tier === 'simple' || meta.tier === 'chef' || meta.tier === 'feast'
        ? meta.tier
        : quality === 'exquisite' ? 'feast' : (quality === 'fine' || quality === 'good') ? 'chef' : 'simple');
    const rawCuisineId = typeof rec?.cuisineId === 'string' ? rec.cuisineId : '';
    const cuisineId = rawCuisineId && getMealPreset(rawCuisineId) ? rawCuisineId : undefined;
    // 在店主本机用同一套 createActiveMealBuff 算出该 (tier, quality, cuisineId) 的合法配点，买家端可直接校验复用。
    let mealAllocation: Record<string, number> | undefined;
    const allocProbe = createActiveMealBuff({
      recipeId: nsId || rec?.id || `shop-custom-meal-${opts.itemName}`,
      recipeName: opts.itemName,
      tier,
      quality,
      ...(cuisineId ? { cuisineId } : {}),
      nowMs: opts.nowMs ?? Date.now(),
    });
    if (allocProbe.ok && allocProbe.activeMealBuff?.allocations) {
      mealAllocation = { ...allocProbe.activeMealBuff.allocations };
    }
    const effectSummary = rec
      ? `饱腹+${foodGain} 精力+${energyGain} · ${formatMainMealPreview(rec)}`
      : `饱腹+${foodGain} 精力+${energyGain} · 自定义主菜（独立主菜槽，${tier === 'feast' ? '盛宴' : tier === 'chef' ? '功夫菜' : '简餐'}）`;
    return {
      sourceKind,
      customRecipe,
      ...(nsId ? { recipeNsId: nsId } : {}),
      recipeSnapshot: {
        schemaVersion: 1,
        kind: 'main_meal',
        name: opts.itemName,
        effectSummary,
        tier,
        customRecipe,
        ...(cuisineId ? { cuisineId } : {}),
        ...(mealAllocation ? { mealAllocation } : {}),
      },
    };
  }

  // craft：补齐来源标识与不可变效果快照，避免自定义同名手作在买家端误配标准工坊。
  const jobId = typeof meta.jobId === 'string' ? meta.jobId.trim() : '';
  const wb = jobId ? opts.workbenchCatalog.find((x) => x.id === jobId || x.nsId === jobId) : undefined;
  const nsId = wb?.nsId || (wb?.modId ? wb.id : undefined);
  const customRecipe = Boolean(meta.customRecipe === true || wb?.modId || nsId);
  const effectSummary = wb?.effect?.buff?.summary
    ? `收入作品仓（可激活：${wb.effect.buff.summary}）· 逛店搭话 社交+4`
    : '收入作品仓（可自用惬意放松）· 逛店搭话 社交+4';
  return {
    ...(customRecipe ? { sourceKind: wb?.modId === 'personal_notebook' ? 'custom_notebook' : 'custom_craft' } : {}),
    ...(nsId ? { recipeNsId: nsId } : {}),
    ...(customRecipe ? { customRecipe } : {}),
    recipeSnapshot: {
      schemaVersion: 1,
      kind: 'craft',
      name: opts.itemName,
      effectSummary,
      ...(customRecipe ? { customRecipe } : {}),
      ...(wb?.stationLabel ? { stationLabel: wb.stationLabel } : {}),
      ...(wb?.domain ? { domain: String(wb.domain) } : {}),
    },
  };
}

type ShopEffectItem = Pick<ApplyShopVisitOpts, 'itemName' | 'itemKind' | 'quality' | 'meta'> & { shopId?: string; unitPrice?: number };

/** 只解析入库依据，预览和收货共用。小店不会像摊位那样按品名还原职业副产。 */
function resolveShopCraft(item: ShopEffectItem, catalog: readonly WorkbenchRecipeDef[]) {
  const meta = item.meta;
  const snap = normalizeShopRecipeSnapshot(meta?.recipeSnapshot);
  const custom = meta?.customRecipe === true || Boolean(snap?.customRecipe);
  const jobId = typeof meta?.jobId === 'string' ? meta.jobId.trim() : '';
  const wb = custom || meta?.isWorkbench === false ? undefined
    : jobId ? catalog.find(x => x.id === jobId) : catalog.find(x => x.name === item.itemName);
  const output = {
    jobId: wb?.id ?? `shop-souvenir-${item.shopId ?? ''}`,
    domain: (wb?.domain ?? snap?.domain ?? 'craft') as WorkOutputItem['domain'],
    name: wb?.name ?? item.itemName,
    nonResellable: true,
  };
  return { output, wb, snap, custom };
}

export function describeShopItemEffect(item: ShopEffectItem, catalog: readonly WorkbenchRecipeDef[] = WORKBENCH_RECIPES): string {
  return previewShopItemEffect(item, catalog).text;
}

export function previewShopItemEffect(item: ShopEffectItem, catalog: readonly WorkbenchRecipeDef[]) {
  if (String(item.itemKind).trim().toLowerCase() !== 'craft') {
    return { text: describeNonCraftEffect(item, catalog), canCollect: false };
  }
  const { output, wb, snap, custom } = resolveShopCraft(item, catalog);
  const meta = item.meta ?? {};
  // 老货可按精确品名匹配。畸形来源、冲突快照或卖家写的说明不能证明可陈列。
  const confirmed = wb?.effect && item.meta !== null && typeof meta === 'object' && !Array.isArray(meta)
    && (meta.jobId === undefined || (typeof meta.jobId === 'string' && meta.jobId.trim() === wb.id))
    && (meta.isWorkbench === undefined || meta.isWorkbench === true)
    && (meta.customRecipe === undefined || meta.customRecipe === false)
    && (meta.sourceKind === undefined || meta.sourceKind === 'standard_workbench')
    && (meta.sourceName ?? item.itemName) === wb.name && meta.recipeNsId === undefined
    && (meta.recipeSnapshot === undefined || (snap?.kind === 'craft' && snap.name === item.itemName));
  const { summary, pitch, canCollect } = previewMarketWorkOutput(output, catalog, {
    price: Number(item.unitPrice ?? 0), currencyUnit: '鲸', quality: marketQuality(item.quality),
    isNeighborCraft: Boolean(confirmed) && isNeighborWork(output),
  });
  const source = custom && !snap ? '自定义配方（不套用同名标准工坊）· ' : '';
  const text = `${custom && snap ? '【自定义配方】' : ''}收入作品仓（${wb ? '' : '小店纪念手作，'}自用：${summary}）· ${source}逛店搭话 社交+4`;
  return { text: pitch ? `${text} · ${pitch}` : text, canCollect };
}

function describeNonCraftEffect(item: ShopEffectItem, workbenchCatalog: readonly WorkbenchRecipeDef[]): string {
  const quality = marketQuality(item.quality);
  const power = QUALITY_POWER[quality] ?? 1;
  const meta = item.meta ?? {};
  const kind = String(item.itemKind || 'drink').trim().toLowerCase();

  // 有快照优先用快照（买家无需本地持有该自创配方）；快照在时不按名字误借标准配方。
  const snap = normalizeShopRecipeSnapshot(meta.recipeSnapshot);
  const customFlag = meta.customRecipe === true || Boolean(snap?.customRecipe);
  if (snap && snap.kind === kind) {
    const body = snap.effectSummary || '按店主附带的配方快照生效';
    return `${customFlag ? '【自定义配方】' : ''}${body}`;
  }
  if (customFlag && (kind === 'drink' || kind === 'main_meal')) {
    if (kind === 'drink') {
      const baseTxt = `精力+${Math.round(9 * power)} 娱乐+${Math.round(7 * power)} 惬意+3 疲惫-5 · 逛店搭话 社交+4`;
      return `${baseTxt} · 自定义配方（未附效果快照，仅基础饮品效果）`;
    }
    const foodGain = Math.min(55, Math.round(28 * power));
    const energyGain = Math.round(12 * power);
    const tierTxt = meta.tier === 'feast' || quality === 'exquisite'
      ? '盛宴(可消坏心情)'
      : meta.tier === 'chef' || quality === 'fine' || quality === 'good' ? '功夫菜' : '简餐';
    return `饱腹+${foodGain} 精力+${energyGain} · 独立主菜槽(${tierTxt}) · 自定义配方（不套用同名标准菜）`;
  }

  if (kind === 'produce') {
    return '每份入储物篮×2（自用原料）· 逛店搭话 社交+4';
  }
  if (kind === 'main_meal') {
    const allRecipes = [...RECIPES, ...DLC_CUISINE_RECIPES];
    const metaRecipeId = typeof meta.recipeId === 'string' ? meta.recipeId.trim() : '';
    const matched = (metaRecipeId ? findExactRecipe(metaRecipeId, allRecipes) : null) ?? findRecipe(item.itemName, allRecipes);
    const foodGain = Math.min(55, Math.round(28 * power));
    const energyGain = Math.round(12 * power);
    if (matched) {
      return `饱腹+${foodGain} 精力+${energyGain} · ${formatMainMealPreview(matched)}`;
    }
    const tier = quality === 'exquisite' ? '盛宴(可消坏心情)' : (quality === 'fine' || quality === 'good') ? '功夫菜' : '简餐';
    return `饱腹+${foodGain} 精力+${energyGain} · 独立主菜槽(${tier})`;
  }
  if (kind === 'lounge_ticket') {
    const hours = quality === 'exquisite' ? 4 : quality === 'fine' ? 3.5 : 3;
    const performer = typeof meta.performerName === 'string' ? meta.performerName.trim() : '';
    const genre = typeof meta.genre === 'string' ? meta.genre.trim() : '';
    const showTxt = performer ? ` · ${performer}${genre ? `(${genre})` : ''}现场` : '';
    return `${hours}h「夜色余韵」(惬意+4 郁闷-5 疲惫-3) 娱乐+${Math.round(10 * power)} 社交+${Math.round(7 * power)}${showTxt}`;
  }

  const metaJobId = typeof meta.jobId === 'string' ? meta.jobId.trim() : '';
  const wb = metaJobId
    ? workbenchCatalog.find((x) => x.id === metaJobId)
    : workbenchCatalog.find((x) => isDrinkWorkbenchRecipe(x) && (x.name === item.itemName || x.aliases.includes(item.itemName)));
  const baseTxt = `精力+${Math.round(9 * power)} 娱乐+${Math.round(7 * power)} 惬意+3 疲惫-5 · 逛店搭话 社交+4`;
  return wb?.effect?.buff?.summary ? `${baseTxt} · ${wb.effect.buff.summary}` : baseTxt;
}

export interface ShopVisitHostState extends RecipeHostState {
  vitals: { food: number; energy: number; clean: number; fun: number; social: number };
  workOutputs?: WorkOutputItem[];
  activeItemBuffs?: ActiveItemBuff[];
  mood: number;
  moodFacets?: MoodFacets;
  moodlets: Array<{ id: string; source: string; text: string; kind: 'good' | 'bad'; expiresAt: string }>;
  afterglowUntil?: string | null;
  afterglowSource?: string;
  updatedAt: string;
}

export interface ApplyShopVisitOpts {
  shopId: string;
  shopName: string;
  shopType: string;
  itemName: string;
  itemKind: FishShopItemKind | string;
  quality: unknown;
  qty: number;
  totalWhale: number;
  makerName: string;
  orderId?: string;
  stampCount?: number;
  isRegular?: boolean;
  meta?: Record<string, unknown>;
  workbenchCatalog?: readonly WorkbenchRecipeDef[];
  /** 严格居家才计街坊珍藏角心情；旅居/在途为 false。 */
  atHome?: boolean;
  /** 单47：本次消费归属（url|petId），固化到货品上供消费回执核对。 */
  owner?: string;
}

export interface ApplyShopVisitResult {
  quality: OutputQualityId;
  qualityLabel: string;
  summaryParts: string[];
  afterglowApplied?: { until: string; source: string; hours: number };
  mainMealBuffSummary?: string;
  /** craft 入库作品 id，供 life_buy(use_now) 当场自用。 */
  workOutputId?: string;
  cookedDishId?: string;
  nonResellable: true;
}

const QUALITY_POWER: Record<OutputQualityId, number> = {
  common: 0.9,
  good: 1.0,
  fine: 1.18,
  exquisite: 1.38,
};

/**
 * 跨鱼进店消费回执落地：
 * - produce -> 储物篮 `addPantryItem(..., { nonResellable: true })`（禁止倒卖）
 * - craft -> 作品仓 `addWorkOutputEntry(..., { quality, nonResellable: true })`（保留 masterwork 等原品质）
 * - main_meal -> 饱腹/精力/好心情 + 3 号位 `main_meal` 独立 Buff + 疲惫/郁闷疗愈回弹
 * - drink -> 精力/心情放松 + 减疲惫
 * - lounge_ticket -> 触发 2–4h「夜色余韵」（`afterglowUntil`）+ 社交/娱乐
 */
export function applyShopVisitEffects(
  state: ShopVisitHostState,
  opts: ApplyShopVisitOpts,
  now: Date = new Date(),
): ApplyShopVisitResult {
  const quality = marketQuality(opts.quality);
  const qualityLabel = OUTPUT_QUALITY_META[quality].label;
  const power = QUALITY_POWER[quality] ?? 1;
  const qty = Math.max(1, Math.round(Number(opts.qty) || 1));
  const maker = marketName(opts.makerName || '街坊店主');
  const summaryParts: string[] = [];
  let afterglowApplied: { until: string; source: string; hours: number } | undefined;
  let mainMealBuffSummary: string | undefined;
  let workOutputId: string | undefined;
  let cookedDishId: string | undefined;

  const bumpVital = (k: keyof ShopVisitHostState['vitals'], delta: number, label: string) => {
    const add = Math.round(delta);
    if (add <= 0) return;
    state.vitals[k] = Math.min(100, (state.vitals[k] ?? 50) + add);
    summaryParts.push(`${label}+${add}`);
  };

  const kind = String(opts.itemKind || 'drink').trim().toLowerCase();

  if (kind === 'produce') {
    const stockIn = qty * 2;
    const rawMetaItemId = typeof opts.meta?.itemId === 'string' ? opts.meta.itemId.trim() : '';
    const verifiedMeta = rawMetaItemId ? inferIngredientId('', rawMetaItemId) : null;
    const hasMetaSrcQ = Boolean(opts.meta && Object.prototype.hasOwnProperty.call(opts.meta, 'sourceQuality'));
    const rawBuyQ = hasMetaSrcQ ? opts.meta?.sourceQuality : opts.meta?.quality;
    const buyQuality = isOutputQualityId(rawBuyQ) ? rawBuyQ : undefined;
    state.pantry = addPantryItem(state.pantry, {
      ...(verifiedMeta?.matched ? { itemId: verifiedMeta.itemId, kind: verifiedMeta.kind } : {}),
      name: opts.itemName,
      qty: stockIn,
      freshVeg: true,
      origin: 'town-buy',
      fromSeller: maker,
      unitCost: Math.max(1, Math.round(opts.totalWhale / stockIn)),
      nonResellable: true,
      acquiredAt: now.toISOString(),
      ...(buyQuality ? { quality: buyQuality, qualityLabel: OUTPUT_QUALITY_META[buyQuality].label } : {}),
    } as Omit<PantryItem, 'id'> & { nonResellable: boolean });
    bumpVital('social', 4, '社交');
    summaryParts.push(`入储物篮+${stockIn}份（绑定自用，不可转卖）`, '逛店跟店主搭了几句话（社交+4）');
  } else if (kind === 'craft') {
    const { output, wb, snap } = resolveShopCraft(opts, opts.workbenchCatalog ?? []);
    state.workOutputs = state.workOutputs ?? [];
    const rec = addWorkOutputEntry(state.workOutputs, {
      ...output,
      jobName: wb?.stationLabel ?? snap?.stationLabel ?? opts.shopName,
      quality,
      qualityLabel,
      makerName: maker,
      orderId: opts.orderId,
      ...(opts.owner ? { owner: opts.owner } : {}),
      value: Math.max(1, Math.round((opts.totalWhale / qty) * 100) / 100),
      createdAt: now.toISOString(),
    });
    rec.count += qty - 1;
    bumpVital('social', 4, '社交');
    summaryParts.push(wb
      ? `收入作品仓【${qualityLabel}】（绑定自用，不可转卖）`
      : `收入作品仓【${qualityLabel}】（小店纪念手作，仅轻柔放松，不可转卖）`);
    workOutputId = rec.id;
  } else if (kind === 'main_meal') {
    const baseEnergy = Math.round(12 * power);
    const rawMeta = opts.meta ?? {};
    const mealSnap = normalizeShopRecipeSnapshot(rawMeta.recipeSnapshot);
    const useSnap = Boolean(mealSnap && mealSnap.kind === 'main_meal');
    const customMeal = rawMeta.customRecipe === true || Boolean(mealSnap?.customRecipe);
    const rawMetaRecipeId = typeof rawMeta.recipeId === 'string' ? rawMeta.recipeId.trim() : '';
    const allRecipes = [...RECIPES, ...DLC_CUISINE_RECIPES];
    const matchedRecipe = customMeal
      ? null
      : ((rawMetaRecipeId ? findExactRecipe(rawMetaRecipeId, allRecipes) : null) ?? findRecipe(opts.itemName, allRecipes));
    const metaTier = rawMeta.tier === 'simple' || rawMeta.tier === 'chef' || rawMeta.tier === 'feast' ? rawMeta.tier : undefined;
    const mealTier: 'simple' | 'chef' | 'feast' = matchedRecipe
      ? matchedRecipe.tier
      : (mealSnap?.tier ?? metaTier ?? (quality === 'exquisite' ? 'feast' : (quality === 'fine' || quality === 'good') ? 'chef' : 'simple'));
    let snapAllocation: Record<string, number> | undefined;
    let snapCuisineId: string | undefined;
    if (useSnap && mealSnap) {
      if (mealSnap.mealAllocation) {
        const totalPoints = getMealMatrixEntry(normalizeMealTier(mealTier), normalizeMealQuality(quality)).totalPoints;
        const v = validateMealAllocation(mealSnap.mealAllocation, totalPoints);
        if (v.ok) snapAllocation = v.allocations;
      }
      if (mealSnap.cuisineId && getMealPreset(mealSnap.cuisineId)) snapCuisineId = mealSnap.cuisineId;
    }
    const slug = Array.from(opts.itemName).map((ch) => (ch.codePointAt(0) ?? 0).toString(36)).join('').slice(0, 24) || 'meal';
    const recipeId = matchedRecipe?.id ?? `shop-custom-meal-${slug}`;
    const rawFood = Number(rawMeta.foodGain);
    const foodGain = rawMeta.foodGain !== undefined && Number.isFinite(rawFood) && rawFood >= 0
      ? rawFood
      : Math.min(55, Math.round(28 * power));
    const rawFun = Number(rawMeta.funGain);
    const funGain = rawMeta.funGain !== undefined && Number.isFinite(rawFun) && rawFun >= 0
      ? rawFun
      : Math.round(6 * power);
    const rawEnergy = Number(rawMeta.energyGain);
    const energyGain = rawMeta.energyGain !== undefined && Number.isFinite(rawEnergy) && rawEnergy >= 0
      ? rawEnergy
      : baseEnergy;
    const rawClean = Number(rawMeta.cleanGain);
    const cleanGain = rawMeta.cleanGain !== undefined && Number.isFinite(rawClean) && rawClean >= 0
      ? rawClean
      : undefined;
    state.cookedDishes = state.cookedDishes ?? [];
    const entry = addCookedDishEntry(state.cookedDishes, {
      recipeId,
      name: opts.itemName,
      qty,
      unitCost: Math.max(1, Math.round(opts.totalWhale / qty)),
      foodGain,
      funGain,
      ...(energyGain !== undefined ? { energyGain } : {}),
      ...(cleanGain !== undefined ? { cleanGain } : {}),
      tier: mealTier,
      quality,
      qualityLabel,
      cookedAt: now.toISOString(),
      nonResellable: true,
      source: 'shop',
      fromShop: opts.shopId,
      makerName: maker,
      ...(opts.owner ? { owner: opts.owner } : {}),
      ...(opts.orderId ? { orderId: opts.orderId } : {}),
      ...(customMeal ? { customRecipe: true } : {}),
      ...(!matchedRecipe && !useSnap ? { skipMealBuff: true } : {}),
      ...((matchedRecipe?.cuisineId || snapCuisineId) ? { cuisineId: (matchedRecipe?.cuisineId || snapCuisineId) as CuisineId } : {}),
      ...(snapAllocation !== undefined ? { mealAllocation: snapAllocation as Record<'decay_resist' | 'work_load' | 'study_gain' | 'craft_quality' | 'mood_buffer', number> } : {}),
    });
    cookedDishId = entry.id;
    bumpVital('social', 5, '社交');
    summaryParts.push(`已打包收入成品菜格【${qualityLabel}】「${opts.itemName}」×${qty}（绑定自用，不可转卖；可用 use_now 或之后热吃）`);
  } else if (kind === 'lounge_ticket') {
    const hours = quality === 'exquisite' ? 4 : quality === 'fine' ? 3.5 : 3;
    const until = new Date(now.getTime() + hours * 3_600_000).toISOString();
    const performer = typeof opts.meta?.performerName === 'string' ? opts.meta.performerName.trim() : '';
    const theme = typeof opts.meta?.theme === 'string' ? opts.meta.theme.trim() : '';
    const showDesc = theme ? `${theme}${performer ? `·${performer}` : ''}` : opts.itemName;
    const cleanSource = `${opts.shopName}·${showDesc}`.slice(0, 80);
    state.afterglowUntil = until;
    state.afterglowSource = cleanSource;
    if (state.moodFacets) {
      state.moodFacets = applyMoodFacetDelta(state.moodFacets, { cozy: 4, gloom: -5, fatigue: -3 });
      state.mood = computeTotalMood(state.moodFacets, computeMoodBaselineOpts(state, opts.atHome !== false));
    }
    afterglowApplied = { until, source: cleanSource, hours };
    bumpVital('fun', Math.round(10 * power), '娱乐');
    bumpVital('social', Math.round(7 * power), '社交');
    bumpVital('energy', Math.round(4 * power), '精力');
    summaryParts.push(`触发${hours}小时「夜色余韵」${performer ? `（${performer}现场演出）` : ''}`);
  } else if (kind === 'drink') {
    const rawMeta = opts.meta ?? {};
    const metaJobId = typeof rawMeta.jobId === 'string' ? rawMeta.jobId.trim() : '';
    const wbCatalog = opts.workbenchCatalog?.length ? opts.workbenchCatalog : WORKBENCH_RECIPES;
    const drinkSnap = normalizeShopRecipeSnapshot(rawMeta.recipeSnapshot);
    const useDrinkSnap = Boolean(drinkSnap && drinkSnap.kind === 'drink');
    const customDrink = rawMeta.customRecipe === true || Boolean(drinkSnap?.customRecipe);
    const matchedDrink = customDrink
      ? undefined
      : (metaJobId
        ? wbCatalog.find((x) => x.id === metaJobId)
        : wbCatalog.find((x) => isDrinkWorkbenchRecipe(x) && (x.name === opts.itemName || x.aliases.includes(opts.itemName))));
    const snapBuffRaw = drinkSnap?.buff && drinkSnap.buff.slot !== 'main_meal' ? drinkSnap.buff : undefined;
    const snapshotBuff: ShopRecipeSnapshot['buff'] | undefined = snapBuffRaw
      ? { ...snapBuffRaw, buffAlreadyQualityScaled: true }
      : (!customDrink && matchedDrink?.effect?.buff
        ? { ...qualityBuff(matchedDrink.effect.buff, quality), buffAlreadyQualityScaled: true }
        : undefined);
    const slug = Array.from(opts.itemName).map((ch) => (ch.codePointAt(0) ?? 0).toString(36)).join('').slice(0, 24) || 'drink';
    const snapItemId = metaJobId
      || matchedDrink?.id
      || (drinkSnap?.buff?.buffId ?? `shop-drink-${slug}`);
    const snapOut: ShopRecipeSnapshot | undefined = useDrinkSnap && drinkSnap
      ? {
          ...drinkSnap,
          customRecipe: customDrink,
          ...(snapshotBuff ? { buff: snapshotBuff } : {}),
        }
      : (snapshotBuff
        ? {
            schemaVersion: 1,
            kind: 'drink',
            name: opts.itemName,
            effectSummary: snapshotBuff.summary,
            customRecipe: customDrink,
            ...(matchedDrink?.stationLabel ? { stationLabel: matchedDrink.stationLabel } : {}),
            ...(matchedDrink?.domain ? { domain: matchedDrink.domain } : {}),
            buff: snapshotBuff,
          }
        : (useDrinkSnap && drinkSnap ? { ...drinkSnap, customRecipe: customDrink } : undefined));
    const rawFood = Number(rawMeta.foodGain);
    const foodGain = rawMeta.foodGain !== undefined && Number.isFinite(rawFood) && rawFood >= 0
      ? Math.round(rawFood)
      : Math.max(0, Math.round(Number(matchedDrink?.effect?.foodGain ?? 0) || 0));
    const energyBoost = Math.max(0, Math.round(9 * power));
    const funGain = Math.max(0, Math.round(7 * power));
    state.workOutputs = state.workOutputs ?? [];
    const entry = addWorkOutputEntry(state.workOutputs, {
      jobId: snapItemId,
      jobName: matchedDrink?.stationLabel ?? opts.shopName,
      domain: 'cooking',
      name: opts.itemName,
      quality,
      qualityLabel,
      value: Math.max(1, Math.round((opts.totalWhale / qty) * 100) / 100),
      count: qty,
      createdAt: now.toISOString(),
      nonResellable: true,
      makerName: maker,
      ...(opts.owner ? { owner: opts.owner } : {}),
      ...(opts.orderId ? { orderId: opts.orderId } : {}),
      ...(customDrink ? { customRecipe: true } : {}),
      ...(snapOut ? { shopDrinkSnapshot: snapOut } : {}),
      consumeEffect: {
        kind: 'drink',
        foodGain,
        funGain,
        energyBoost,
        portable: matchedDrink?.effect?.portable !== false,
        moodCozy: 3,
        moodFatigue: -5,
        moodGloom: -3,
      },
      source: 'shop',
    });
    workOutputId = entry.id;
    bumpVital('social', 4, '社交');
    const buffNote = snapshotBuff ? ` · 饮品加成「${snapshotBuff.summary}」` : (customDrink ? ' · 自定义配方（仅基础茶饮效果）' : '');
    summaryParts.push(`已打包收入作品仓【${qualityLabel}】「${opts.itemName}」×${qty}（自助饮用，绑定自用，不可转卖${buffNote}）`);
  } else {
    // 其它未知类目：仅保留逛店社交，不做即时吃喝。
    bumpVital('social', 4, '社交');
  }
  if (kind !== 'main_meal' && kind !== 'drink') {
    state.moodlets = state.moodlets.filter((m) => m.source !== 'shop-visit');
    state.moodlets.push({
      id: `m-shop-${now.getTime().toString(36)}`,
      source: 'shop-visit',
      text: `在「${opts.shopName}」享用了${qualityLabel}「${opts.itemName}」${opts.isRegular ? '（老熟客待遇）' : ''}`,
      kind: 'good',
      expiresAt: new Date(now.getTime() + 3 * 3_600_000).toISOString(),
    });
  }
  state.updatedAt = now.toISOString();

  return {
    quality,
    qualityLabel,
    summaryParts,
    ...(afterglowApplied ? { afterglowApplied } : {}),
    ...(mainMealBuffSummary ? { mainMealBuffSummary } : {}),
    ...(workOutputId ? { workOutputId } : {}),
    ...(cookedDishId ? { cookedDishId } : {}),
    nonResellable: true,
  };
}

/** 构造小店卡片状态快照给 DLC 面板与只读视图使用。 */
export function buildMyShopSummary(dlc: DlcEstateState | undefined): DlcShopState {
  if (!dlc) return { status: 'none' };
  const s = dlc.shop ?? { status: 'none' };
  if (isDlcEstateFrozen({ dlcEstate: dlc }) && s.status === 'open') {
    return { ...s, status: 'hibernating' };
  }
  return s;
}
