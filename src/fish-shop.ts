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

import { addPantryItem, inferIngredientId, isOutputQualityId, type PantryItem } from './farm.ts';
import { neighborCollectionBonusOf, applyMoodFacetDelta, computeTotalMood, type MoodFacets } from './mood-facets.ts';
import { DLC_CUISINE_RECIPES } from './cuisines.ts';
import {
  addWorkOutputEntry,
  applyMainMealEffectOnEat,
  findExactRecipe,
  findRecipe,
  findWorkbenchRecipe,
  formatMainMealPreview,
  RECIPES,
  WORKBENCH_RECIPES,
  type RecipeHostState,
  type WorkbenchRecipeDef,
} from './recipes.ts';
import { applyActiveItemBuff, qualityBuff, type ActiveItemBuff } from './item-effects.ts';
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

export function findFishShopType(raw: unknown): FishShopTypeDef | null {
  const key = String(raw ?? '').trim().toLowerCase();
  if (key in FISH_SHOP_TYPES) return FISH_SHOP_TYPES[key as FishShopTypeId];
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

export function describeShopItemEffect(
  item: { itemName: string; itemKind: string; quality: unknown; meta?: Record<string, unknown> },
  workbenchCatalog: readonly WorkbenchRecipeDef[] = WORKBENCH_RECIPES,
): string {
  const quality = marketQuality(item.quality);
  const power = QUALITY_POWER[quality] ?? 1;
  const meta = item.meta ?? {};
  const kind = String(item.itemKind || 'drink').trim().toLowerCase();

  if (kind === 'produce') {
    return '每份入储物篮×2（自用原料）· 逛店搭话 社交+4';
  }
  if (kind === 'craft') {
    const metaJobId = typeof meta.jobId === 'string' ? meta.jobId.trim() : '';
    const isWbFlag = meta.isWorkbench;
    const wb = isWbFlag === false
      ? undefined
      : (metaJobId
          ? workbenchCatalog.find((x) => x.id === metaJobId)
          : workbenchCatalog.find((x) => x.name === item.itemName));
    if (wb?.effect?.buff?.summary) {
      return `收入作品仓（可激活：${wb.effect.buff.summary}）· 逛店搭话 社交+4`;
    }
    return '收入作品仓（可自用惬意放松）· 逛店搭话 社交+4';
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
}

export interface ApplyShopVisitResult {
  quality: OutputQualityId;
  qualityLabel: string;
  summaryParts: string[];
  afterglowApplied?: { until: string; source: string; hours: number };
  mainMealBuffSummary?: string;
  /** craft 入库作品 id，供 life_buy(use_now) 当场自用。 */
  workOutputId?: string;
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
    const metaJobId = typeof opts.meta?.jobId === 'string' ? opts.meta.jobId.trim() : '';
    const isWorkbenchFlag = opts.meta?.isWorkbench;
    const catalog = opts.workbenchCatalog ?? [];
    const wb = isWorkbenchFlag === false
      ? undefined
      : metaJobId
        ? catalog.find((x) => x.id === metaJobId)
        : catalog.find((x) => x.name === opts.itemName);
    state.workOutputs = state.workOutputs ?? [];
    const rec = addWorkOutputEntry(state.workOutputs, {
      jobId: wb?.id ?? `shop-souvenir-${opts.shopId}`,
      jobName: wb?.stationLabel ?? opts.shopName,
      domain: wb?.domain ?? 'craft',
      name: wb?.name ?? opts.itemName,
      quality,
      qualityLabel,
      makerName: maker,
      nonResellable: true,
      orderId: opts.orderId,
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
    const rawMetaRecipeId = typeof opts.meta?.recipeId === 'string' ? opts.meta.recipeId.trim() : '';
    const allRecipes = [...RECIPES, ...DLC_CUISINE_RECIPES];
    const matchedRecipe = (rawMetaRecipeId ? findExactRecipe(rawMetaRecipeId, allRecipes) : null) ?? findRecipe(opts.itemName, allRecipes);
    const mealTier: 'simple' | 'chef' | 'feast' = matchedRecipe
      ? matchedRecipe.tier
      : (quality === 'exquisite' ? 'feast' : (quality === 'fine' || quality === 'good') ? 'chef' : 'simple');
    const mealRes = applyMainMealEffectOnEat(
      state,
      {
        recipeId: matchedRecipe?.id ?? `shop-meal-${opts.shopId}-${opts.itemName}`,
        name: opts.itemName,
        ...(matchedRecipe?.cuisineId ? { cuisineId: matchedRecipe.cuisineId } : {}),
        tier: mealTier,
        quality,
        baseEnergyGain: baseEnergy,
      },
      now,
      opts.atHome,
    );
    mainMealBuffSummary = mealRes.mainMealBuffSummary;
    const foodGain = Math.min(55, Math.round(28 * power * qty));
    const energyGain = mealRes.bouncedEnergyGain ?? baseEnergy;
    bumpVital('food', foodGain, '饱腹');
    bumpVital('energy', energyGain, '精力');
    bumpVital('fun', Math.round(6 * power), '娱乐');
    bumpVital('social', 5, '社交');
    summaryParts.push(mealRes.mainMealBuffSummary);
    if (mealRes.moodHealNote) summaryParts.push(mealRes.moodHealNote);
    if (mealRes.healingBounceNote) summaryParts.push(mealRes.healingBounceNote);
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
      state.mood = computeTotalMood(state.moodFacets, { neighborCollectionBonus: neighborCollectionBonusOf(state, opts.atHome !== false) });
    }
    afterglowApplied = { until, source: cleanSource, hours };
    bumpVital('fun', Math.round(10 * power), '娱乐');
    bumpVital('social', Math.round(7 * power), '社交');
    bumpVital('energy', Math.round(4 * power), '精力');
    summaryParts.push(`触发${hours}小时「夜色余韵」${performer ? `（${performer}现场演出）` : ''}`);
  } else {
    // drink 或其它小店即时享用
    bumpVital('energy', Math.round(9 * power * Math.min(2, qty)), '精力');
    bumpVital('fun', Math.round(7 * power * Math.min(2, qty)), '娱乐');
    bumpVital('social', 4, '社交');
    if (state.moodFacets) {
      state.moodFacets = applyMoodFacetDelta(state.moodFacets, { cozy: 3, fatigue: -5, gloom: -3 });
      state.mood = computeTotalMood(state.moodFacets, { neighborCollectionBonus: neighborCollectionBonusOf(state, opts.atHome !== false) });
    }
    const metaJobId = typeof opts.meta?.jobId === 'string' ? opts.meta.jobId.trim() : '';
    const wbCatalog = opts.workbenchCatalog?.length ? opts.workbenchCatalog : WORKBENCH_RECIPES;
    const matchedDrink = metaJobId
      ? wbCatalog.find((x) => x.id === metaJobId)
      : wbCatalog.find((x) => isDrinkWorkbenchRecipe(x) && (x.name === opts.itemName || x.aliases.includes(opts.itemName)));
    if (matchedDrink?.effect?.buff && Array.isArray(state.activeItemBuffs)) {
      const b = qualityBuff(matchedDrink.effect.buff, quality);
      const nowMs = now.getTime();
      const buffRes = applyActiveItemBuff(state.activeItemBuffs, {
        buffId: b.buffId,
        itemId: matchedDrink.id,
        itemName: matchedDrink.name,
        slot: b.slot,
        ...(b.stackKey ? { stackKey: b.stackKey } : {}),
        quality,
        appliedAtMs: nowMs,
        expiresAtMs: nowMs + b.durationHours * 3_600_000,
        modifiers: b.modifiers,
        summary: b.summary,
      }, nowMs);
      state.activeItemBuffs = buffRes.nextBuffs;
      summaryParts.push(`饮品加成「${b.summary}」`);
    }
  }

  state.moodlets = state.moodlets.filter((m) => m.source !== 'shop-visit');
  state.moodlets.push({
    id: `m-shop-${now.getTime().toString(36)}`,
    source: 'shop-visit',
    text: `在「${opts.shopName}」享用了${qualityLabel}「${opts.itemName}」${opts.isRegular ? '（老熟客待遇）' : ''}`,
    kind: 'good',
    expiresAt: new Date(now.getTime() + 3 * 3_600_000).toISOString(),
  });
  state.updatedAt = now.toISOString();

  return {
    quality,
    qualityLabel,
    summaryParts,
    ...(afterglowApplied ? { afterglowApplied } : {}),
    ...(mainMealBuffSummary ? { mainMealBuffSummary } : {}),
    ...(workOutputId ? { workOutputId } : {}),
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
