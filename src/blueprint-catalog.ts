import { SEEDS, isOutputQualityId, qualityRank, type IngredientKind, type PantryItem } from './farm.ts';
import { ANIMALS } from './ranch.ts';
import { CITY_SPECIALTIES, type OutputQualityId, type SpecialtyDef } from './town-life.ts';
import type { LifeState, SpecialtyBagItem } from './state.ts';
import type { WorkbenchStation } from './recipes.ts';
import type { MealBuffDimension } from './meal-buff-presets.ts';

export type Station = 'kitchen' | WorkbenchStation;
export const CATEGORY_LABELS = {
  main_meal: '私房正餐', aroma_drink: '焙香与茶点', wear_carry: '随身佩饰',
  media_read: '书画影音', care_agri: '农牧养护', display_piece: '陈列摆件',
};
export type Category = keyof typeof CATEGORY_LABELS;
export const STATION_CATEGORIES: Record<Station, Category[]> = {
  kitchen: ['main_meal', 'aroma_drink'], tea: ['aroma_drink'], weave: ['wear_carry', 'display_piece'],
  photo: ['media_read', 'display_piece'], book: ['media_read', 'display_piece'],
  agro: ['care_agri', 'display_piece'], art_atelier: ['media_read', 'display_piece'], music_studio: ['media_read'],
};

export interface Material {
  itemId: string;
  name: string;
  kind: IngredientKind;
  price: number;
  goodPrice?: number;
  base: number;
  affinity: MealBuffDimension[];
  main: Station[];
  aux: Station[];
  categories?: Category[];
  specialty?: SpecialtyDef;
}

const D = 'decay_resist', W = 'work_load', S = 'study_gain', C = 'craft_quality', M = 'mood_buffer';
function base(itemId: string, name: string, price: number, goodPrice: number, points: number,
  affinity: MealBuffDimension, main: Station[], categories?: Category[]): Material {
  return { itemId, name, kind: 'craft_mat', price, goodPrice, base: points, affinity: [affinity], main, aux: main, categories };
}

export const BASE_MATERIALS = [
  base('mat_beeswax_oil', '天然蜂蜡与底油', 10, 16, 1.5, D, ['tea', 'agro'], ['aroma_drink', 'care_agri']),
  base('mat_hydrosol_base', '植物冷萃纯露基液', 12, 19, 1.5, M, ['tea', 'agro'], ['aroma_drink', 'care_agri']),
  base('mat_linen_silk', '素色棉麻绸布', 14, 22, 2, D, ['weave'], ['wear_carry']),
  base('mat_brass_cord', '素铜扣件与编绳', 8, 13, 1, W, ['weave']),
  base('mat_kiln_wood', '烘干清木方料', 15, 24, 2, W, ['weave', 'agro']),
  base('mat_raw_clay', '原矿细陶泥坯', 10, 16, 1.5, C, ['agro']),
  base('mat_xuan_card', '手工宣纸卡纸', 12, 19, 1.5, S, ['art_atelier', 'photo', 'book']),
  base('mat_mineral_pigment', '松烟矿彩颜料', 18, 28, 2.5, C, ['art_atelier']),
  base('mat_blank_tape', '空白黑胶与磁带坯', 20, 32, 2.5, M, ['music_studio']),
  base('mat_bound_notebook', '活页装帧手抄本', 14, 22, 2, S, ['music_studio', 'book'], ['media_read']),
];

function produce(itemId: string, name: string, kind: IngredientKind, price: number): Material {
  const craft = kind === 'craft_mat';
  const fragrant = kind === 'fruit' || ['mint', 'chamomile', 'honey'].includes(itemId);
  const main: Station[] = !craft ? ['kitchen'] : itemId === 'beeswax' ? ['tea', 'agro'] : ['weave'];
  if (itemId === 'silk_cocoon') main.push('book', 'art_atelier');
  const aux = [...main];
  if (itemId === 'beeswax') aux.push('book', 'photo');
  if (itemId === 'pearl') aux.push('agro');
  if (fragrant) aux.push('tea', 'art_atelier', 'agro');
  if (kind === 'egg_dairy') aux.push('agro');
  const affinity = kind === 'fish' ? S : craft || kind === 'egg_dairy' ? C
    : fragrant ? M : kind === 'meat' || kind === 'herb' ? W : D;
  const points = kind === 'meat' || kind === 'fish' ? 2.5 : craft || fragrant || kind === 'egg_dairy' ? 2 : 1.5;
  return { itemId, name, kind, price, base: points, affinity: [affinity], main, aux };
}

// 目录 ID 与入篮 ID 可能不同。玫瑰酱和养蜂所得都记在 honey，必须再核对实物名称。
function localSpecialty(sp: SpecialtyDef): Material {
  const craft = sp.category === 'souvenir' || sp.category === 'craft_mat';
  const tea = sp.category === 'tea_drink';
  const kind = sp.pantryKind ?? (craft ? 'craft_mat' : tea ? 'herb' : 'starch');
  const main: Station[] = !craft ? ['kitchen']
    : /明信片|书签|磁贴/.test(sp.name) ? ['book', 'photo']
    : /茶杯/.test(sp.name) ? ['art_atelier', 'agro'] : ['weave'];
  const aux = [...main];
  if (sp.category === 'craft_mat') aux.push('book');
  if (tea || sp.id === 'lz_rose_jam') aux.push('tea');
  const affinity: MealBuffDimension[] = craft ? [C, M] : tea || sp.id === 'hz_oufen' ? [S, M]
    : /红油|花椒|面酱|粥|片儿川/.test(sp.name) ? [W, D] : /糕|饼/.test(sp.name) ? [D, C] : [M, D];
  return { itemId: sp.id, name: sp.name, kind, price: Math.ceil(sp.price / (sp.charges || 1)),
    base: 3, affinity, main, aux, specialty: sp };
}

let catalog: Material[] | undefined;
export function blueprintMaterials(): Material[] {
  if (catalog) return catalog;
  const rows = new Map(BASE_MATERIALS.map(m => [m.itemId, m]));
  for (const s of SEEDS) rows.set(s.id, produce(s.id, s.name, s.category, s.price));
  for (const a of ANIMALS) {
    if (a.cycleProductId && a.cycleProductName && a.cycleProductKind) {
      rows.set(a.cycleProductId, produce(a.cycleProductId, a.cycleProductName, a.cycleProductKind, Math.ceil(a.feedCost / a.cycleYield) || 1));
    }
    if (!rows.has(a.harvestProductId)) rows.set(a.harvestProductId,
      produce(a.harvestProductId, a.harvestProductName, a.harvestProductKind, Math.ceil(a.price / a.harvestYield)));
  }
  for (const sp of CITY_SPECIALTIES) {
    if (['兰州', '北京', '杭州', '成都', '广州'].includes(sp.city)) rows.set(sp.id, localSpecialty(sp));
  }
  return catalog = [...rows.values()];
}

export interface Requirement { itemId: string; minQuality: OutputQualityId }
export type Batch = PantryItem | SpecialtyBagItem;

export function batchMatches(m: Material, b: Batch): boolean {
  if (!b || b.unverifiedBatch || typeof b.id !== 'string' || !b.id.trim() || b.id !== b.id.trim() ||
    b.nonResellable !== undefined && typeof b.nonResellable !== 'boolean') return false;
  const sp = m.specialty;
  if ('charges' in b) {
    return !('qty' in b) && !('quality' in b) && !!sp && !sp.pantryId && !b.lockedInCabinet && b.catalogId === sp.id && b.category === sp.category
      && b.city === sp.city && b.name === sp.name && Number.isSafeInteger(b.charges) && b.charges > 0;
  }
  if (!Number.isSafeInteger(b.qty) || b.qty < 1 || b.kind !== m.kind || b.itemId !== (sp ? sp.pantryId : m.itemId)
    || !b.itemId || (b.quality !== undefined && !isOutputQualityId(b.quality))) return false;
  if (sp || m.goodPrice) return b.name === m.name;
  return m.itemId !== 'honey' || b.name !== CITY_SPECIALTIES.find(s => s.id === 'lz_rose_jam')?.name;
}

export const batchQuality = (batch: Batch) => 'qty' in batch ? batch.quality : undefined;

export function availableBatches(state: Pick<LifeState, 'pantry' | 'specialties'>) {
  const ids = new Set<string>(), duplicate = new Set<string>();
  const batches: Batch[] = [...state.pantry, ...(state.specialties ?? [])];
  for (const b of batches) {
    if (ids.has(b.id)) duplicate.add(b.id);
    ids.add(b.id);
  }
  // 旧无品质只够普通门槛，优先用旧批，但绝不与显式普通互换实例。
  const rank = (b: Batch) => batchQuality(b) === undefined ? -1 : qualityRank(batchQuality(b));
  const sorted = batches.filter(b => typeof b.id === 'string' && b.id && !duplicate.has(b.id)).sort((a, b) => rank(a) - rank(b));
  return (m: Material, min: OutputQualityId = 'common') => sorted.filter(b =>
    batchMatches(m, b) && qualityRank(batchQuality(b)) >= qualityRank(min));
}
