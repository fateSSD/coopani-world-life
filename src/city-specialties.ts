import type { SpecialtyDef } from './town-life.ts';

/**
 * 单 31：北欧四国（丹麦/瑞典/挪威/芬兰）10 城 returnBundleV22 伴手礼同步表。
 *
 * - 权威来源：`10_journey.md` 第三节 10 城 `returnBundleV22`（`souvenirs` + `specialtyPacks`）；
 * - 价格分档：`<= 80` 元一律 `travel_souvenir_small`（`allowance_first`，动用零花即不可转售），
 *   `> 80` 元一律 `travel_shopping`（`own_only`，仅扣自有资金，`nonResellable: false`）；
 * - `stallCategory` 覆盖三套赠礼合照模板（`craft` / `writing` / `photo`），ID 全局唯一；
 * - 通过 `CITY_SPECIALTIES_EXTRA` 并入 `CITY_SPECIALTIES`，随目录增长同步 266 城覆盖。
 */

type NordicStallCategory = 'craft' | 'writing' | 'photo';

interface NordicRawSpecialty {
  readonly id: string;
  readonly city: string;
  readonly cityId: string;
  readonly name: string;
  readonly price: number;
  readonly stallCategory: NordicStallCategory;
}

const NORDIC_RAW: readonly NordicRawSpecialty[] = [
  // 丹麦 · 哥本哈根
  { id: 'cph_souv_nyhavn_magnet', city: '哥本哈根', cityId: 'copenhagen', name: '新港彩色屋金属冰箱贴', price: 45, stallCategory: 'craft' },
  { id: 'cph_souv_andersen_bookmark', city: '哥本哈根', cityId: 'copenhagen', name: '安徒生剪纸风书签', price: 38, stallCategory: 'writing' },
  { id: 'cph_shop_ceramic_mug', city: '哥本哈根', cityId: 'copenhagen', name: '丹麦极简设计陶瓷咖啡杯', price: 198, stallCategory: 'craft' },
  { id: 'cph_pack_licorice', city: '哥本哈根', cityId: 'copenhagen', name: '丹麦海盐黑甘草糖便携袋', price: 42, stallCategory: 'craft' },
  { id: 'cph_pack_butter_cookies', city: '哥本哈根', cityId: 'copenhagen', name: '丹麦黄油曲奇迷你铁盒', price: 58, stallCategory: 'craft' },
  { id: 'cph_shop_nordic_coffee', city: '哥本哈根', cityId: 'copenhagen', name: '北欧浅烘精品咖啡豆礼袋', price: 135, stallCategory: 'craft' },
  // 丹麦 · 奥胡斯
  { id: 'aar_souv_rainbow_magnet', city: '奥胡斯', cityId: 'aarhus', name: 'ARoS 彩虹环形亚克力冰箱贴', price: 48, stallCategory: 'craft' },
  { id: 'aar_shop_design_poster', city: '奥胡斯', cityId: 'aarhus', name: '北欧极简版画装饰挂布', price: 145, stallCategory: 'craft' },
  { id: 'aar_pack_caramel', city: '奥胡斯', cityId: 'aarhus', name: '丹麦海盐焦糖软糖便携袋', price: 45, stallCategory: 'craft' },
  { id: 'aar_shop_ceramic_plate', city: '奥胡斯', cityId: 'aarhus', name: '奥胡斯手作粗陶甜品盘', price: 168, stallCategory: 'craft' },
  // 瑞典 · 斯德哥尔摩
  { id: 'sto_souv_dala_keychain', city: '斯德哥尔摩', cityId: 'stockholm', name: '达拉木马迷你钥匙扣', price: 55, stallCategory: 'craft' },
  { id: 'sto_souv_oldtown_postcards', city: '斯德哥尔摩', cityId: 'stockholm', name: '老城水彩明信片套装', price: 35, stallCategory: 'photo' },
  { id: 'sto_shop_dala_horse', city: '斯德哥尔摩', cityId: 'stockholm', name: '手工彩绘达拉木马摆件', price: 188, stallCategory: 'craft' },
  { id: 'sto_pack_lingonberry', city: '斯德哥尔摩', cityId: 'stockholm', name: '瑞典越橘果酱便携小罐', price: 48, stallCategory: 'craft' },
  { id: 'sto_pack_cinnamon_spice', city: '斯德哥尔摩', cityId: 'stockholm', name: '瑞典肉桂卷豆蔻香料小瓶', price: 36, stallCategory: 'craft' },
  { id: 'sto_shop_royal_tea', city: '斯德哥尔摩', cityId: 'stockholm', name: '瑞典皇室风味花果红茶礼盒', price: 145, stallCategory: 'craft' },
  // 瑞典 · 哥德堡
  { id: 'got_souv_tram_magnet', city: '哥德堡', cityId: 'gothenburg', name: '哥德堡蓝色复古电车冰箱贴', price: 42, stallCategory: 'craft' },
  { id: 'got_shop_rain_tote', city: '哥德堡', cityId: 'gothenburg', name: '北欧防泼水极简托特包', price: 178, stallCategory: 'craft' },
  { id: 'got_pack_sea_salt', city: '哥德堡', cityId: 'gothenburg', name: '北欧西海岸片状海盐小罐', price: 46, stallCategory: 'craft' },
  { id: 'got_shop_coffee_tin', city: '哥德堡', cityId: 'gothenburg', name: '哥德堡烘焙工坊手冲咖啡礼盒', price: 138, stallCategory: 'craft' },
  // 瑞典 · 基律纳
  { id: 'kir_souv_aurora_pin', city: '基律纳', cityId: 'kiruna', name: '极光与驯鹿珐琅徽章', price: 48, stallCategory: 'craft' },
  { id: 'kir_shop_kuksa_cup', city: '基律纳', cityId: 'kiruna', name: '拉普兰白桦木瘤手工 Kuksa 木杯', price: 240, stallCategory: 'craft' },
  { id: 'kir_pack_cloudberry_jam', city: '基律纳', cityId: 'kiruna', name: '瑞典拉普兰云莓果酱小罐', price: 58, stallCategory: 'craft' },
  { id: 'kir_shop_reindeer_wool', city: '基律纳', cityId: 'kiruna', name: '北欧拉普兰羊毛保暖围巾', price: 260, stallCategory: 'craft' },
  // 挪威 · 奥斯陆
  { id: 'osl_souv_viking_magnet', city: '奥斯陆', cityId: 'oslo', name: '峡湾维京船金属冰箱贴', price: 48, stallCategory: 'craft' },
  { id: 'osl_souv_munch_bookmark', city: '奥斯陆', cityId: 'oslo', name: '蒙克艺术主题金属书签', price: 32, stallCategory: 'writing' },
  { id: 'osl_shop_wool_mittens', city: '奥斯陆', cityId: 'oslo', name: '挪威雪花纹羊毛连指手套', price: 240, stallCategory: 'craft' },
  { id: 'osl_pack_brunost', city: '奥斯陆', cityId: 'oslo', name: '挪威焦糖棕色羊奶酪便携小盒', price: 55, stallCategory: 'craft' },
  { id: 'osl_pack_sea_choc', city: '奥斯陆', cityId: 'oslo', name: '北极海盐黑巧克力排', price: 45, stallCategory: 'craft' },
  { id: 'osl_shop_cheese_slicer', city: '奥斯陆', cityId: 'oslo', name: '挪威原产极简木柄奶酪刨刀礼盒', price: 118, stallCategory: 'craft' },
  // 挪威 · 卑尔根
  { id: 'bgo_souv_bryggen_magnet', city: '卑尔根', cityId: 'bergen', name: '布吕根倾斜木屋木质冰箱贴', price: 48, stallCategory: 'craft' },
  { id: 'bgo_shop_rain_poncho', city: '卑尔根', cityId: 'bergen', name: '北欧雨城轻量化防水斗篷雨衣', price: 198, stallCategory: 'craft' },
  { id: 'bgo_pack_fish_spice', city: '卑尔根', cityId: 'bergen', name: '挪威峡湾莳萝海鲜调味包', price: 42, stallCategory: 'craft' },
  { id: 'bgo_shop_wool_socks', city: '卑尔根', cityId: 'bergen', name: '挪威纯羊毛加厚徒步长袜礼盒', price: 135, stallCategory: 'craft' },
  // 挪威 · 特罗姆瑟
  { id: 'tos_souv_cathedral_magnet', city: '特罗姆瑟', cityId: 'tromso', name: '北极大教堂夜光冰箱贴', price: 52, stallCategory: 'craft' },
  { id: 'tos_shop_arctic_beanie', city: '特罗姆瑟', cityId: 'tromso', name: '挪威北极圈美利奴羊毛冷帽', price: 210, stallCategory: 'craft' },
  { id: 'tos_pack_berry_tea', city: '特罗姆瑟', cityId: 'tromso', name: '北极野莓草本茶便携包', price: 48, stallCategory: 'craft' },
  { id: 'tos_shop_fish_oil', city: '特罗姆瑟', cityId: 'tromso', name: '挪威深海风味鱼子酱与海味礼盒', price: 165, stallCategory: 'craft' },
  // 芬兰 · 赫尔辛基
  { id: 'hel_souv_moomin_badge', city: '赫尔辛基', cityId: 'helsinki', name: '姆明刺绣徽章与书签', price: 52, stallCategory: 'writing' },
  { id: 'hel_souv_birch_coaster', city: '赫尔辛基', cityId: 'helsinki', name: '芬兰白桦木几何杯垫', price: 46, stallCategory: 'craft' },
  { id: 'hel_shop_moomin_mug', city: '赫尔辛基', cityId: 'helsinki', name: '芬兰国民陶瓷姆明马克杯', price: 185, stallCategory: 'craft' },
  { id: 'hel_pack_fazer_choc', city: '赫尔辛基', cityId: 'helsinki', name: '芬兰 Fazer 蓝标牛奶巧克力', price: 38, stallCategory: 'craft' },
  { id: 'hel_pack_wild_blueberry', city: '赫尔辛基', cityId: 'helsinki', name: '芬兰森林野蓝莓干便携袋', price: 58, stallCategory: 'craft' },
  { id: 'hel_shop_berry_tea_box', city: '赫尔辛基', cityId: 'helsinki', name: '芬兰森林莓果茶与白桦木礼盒', price: 148, stallCategory: 'craft' },
  // 芬兰 · 罗瓦涅米
  { id: 'rvn_souv_arctic_postcard', city: '罗瓦涅米', cityId: 'rovaniemi', name: '北极圈官方邮戳明信片套装', price: 35, stallCategory: 'photo' },
  { id: 'rvn_souv_reindeer_magnet', city: '罗瓦涅米', cityId: 'rovaniemi', name: '拉普兰驯鹿木雕冰箱贴', price: 48, stallCategory: 'craft' },
  { id: 'rvn_shop_lapland_mug', city: '罗瓦涅米', cityId: 'rovaniemi', name: '拉普兰手工桦木极地马克杯', price: 195, stallCategory: 'craft' },
  { id: 'rvn_pack_lingon_tea', city: '罗瓦涅米', cityId: 'rovaniemi', name: '拉普兰红莓果茶便携袋', price: 45, stallCategory: 'craft' },
  { id: 'rvn_shop_cloudberry_gift', city: '罗瓦涅米', cityId: 'rovaniemi', name: '芬兰北极云莓蜂蜜双罐礼盒', price: 158, stallCategory: 'craft' },
];

function toSpecialtyDef(raw: NordicRawSpecialty): SpecialtyDef {
  const isSmallSouvenir = raw.price <= 80;
  const tier = isSmallSouvenir ? 'travel_souvenir_small' : 'travel_shopping';
  return {
    id: raw.id,
    city: raw.city,
    category: 'souvenir',
    name: raw.name,
    price: raw.price,
    useMode: 'collect_or_stall',
    knowFirst: 1,
    stallCategory: raw.stallCategory,
    note: isSmallSouvenir
      ? `归途 returnBundleV22 伴手礼（<=80 元走 travel_souvenir_small，每趟零花钱上限 150 元，动用即不可转售）。`
      : `归途 returnBundleV22 伴手礼（>80 元走 travel_shopping own_only，仅自有资金、可转售）。`,
    sourceBundle: 'returnBundleV22',
    cityId: raw.cityId,
    priceStatus: 'unverified_exact',
    bundleCategory: tier,
    payRule: isSmallSouvenir ? 'allowance_first' : 'own_only',
    ...(isSmallSouvenir
      ? { nonResellableIfAllowanceUsed: true }
      : { nonResellable: false }),
  };
}

export const NORDIC_CITY_SPECIALTIES: readonly SpecialtyDef[] = NORDIC_RAW.map(toSpecialtyDef);

export const NORDIC_CITY_SPECIALTY_COUNT = NORDIC_CITY_SPECIALTIES.length;

export const NORDIC_CITY_SPECIALTY_IDS: readonly string[] = NORDIC_RAW.map((x) => x.id);

export const NORDIC_CITY_SPECIALTY_CITIES: readonly { readonly cityId: string; readonly city: string }[] = [
  { cityId: 'copenhagen', city: '哥本哈根' },
  { cityId: 'aarhus', city: '奥胡斯' },
  { cityId: 'stockholm', city: '斯德哥尔摩' },
  { cityId: 'gothenburg', city: '哥德堡' },
  { cityId: 'kiruna', city: '基律纳' },
  { cityId: 'oslo', city: '奥斯陆' },
  { cityId: 'bergen', city: '卑尔根' },
  { cityId: 'tromso', city: '特罗姆瑟' },
  { cityId: 'helsinki', city: '赫尔辛基' },
  { cityId: 'rovaniemi', city: '罗瓦涅米' },
];

/* ---------------- 单 38：真实手信商品软权重（styleTags 只作排序软参考） ---------------- */

export interface StyleWeightedSpecialtyLike {
  readonly name?: string;
  readonly city?: string;
  readonly stallCategory?: string;
  readonly category?: string;
  readonly catalogId?: string;
}

const SPECIALTY_STYLE_PATTERNS: Readonly<Record<string, RegExp>> = {
  spicy_savory: /辣|麻|椒|火锅|烧烤|烤肉|香辣|麻辣|卤|腌|腊|熏|肉干|牛肉干|火锅底料|酸辣|泡椒|剁椒|孜然|重口/,
  light_sweet: /甜|糖|蜜|糕|饼|曲奇|饼干|巧克力|焦糖|奶油|蜂蜜|果酱|茶|酥|桃|莓|桂花/,
  noodle_carb: /面|粉|米线|米粉|馍|饼|薯|土豆|饭|饺|包|麦|面包/,
  fresh_light: /果|莓|蓝莓|越橘|云莓|海盐|茶|花|草|烟熏|三文鱼|海鲜|鱼|酸奶|鲜|蔬|橄榄/,
  reed_calm: /芦苇|编织|藤|竹|草编|香薰|风铃|绿植|盆栽|皂|手工纸|书签|明信片|素雅|亚麻|陶/,
  warm_wood: /原木|实木|木|陶|瓷|羊毛|毛毡|棉|麻|桦|织物|毯|杯|盘|碗|烛|暖|手作/,
  retro_cozy: /复古|老|旧|明信片|邮票|磁贴|冰箱贴|徽章|铁皮|黄铜|胶|车票|邮戳|唱片/,
  heritage: /博物|古迹|城墙|俑|古都|遗址|寺庙|宫|传统|手绘|版画/,
  nature: /森林|山|湖|海|花|果|草|叶|木|自然|野/,
  street_food: /小吃|市场|夜市|辣|烤|面|粉|火锅|串|便携袋|零食|糖/,
  slow_chill: /咖啡|茶|甜|果|慢|手冲|烘焙|点心/,
};

/** 文本命中的 styleTags 合法标签数（只计当前 styleTags 里的白名单标签）。 */
export function specialtyStyleMatchCount(item: StyleWeightedSpecialtyLike, styleTags: unknown): number {
  if (!Array.isArray(styleTags) || !styleTags.length) return 0;
  const text = [
    item.name ?? '',
    item.city ?? '',
    item.stallCategory ?? '',
    item.category ?? '',
    item.catalogId ?? '',
  ].join(' ');
  let n = 0;
  const seen = new Set<string>();
  for (const raw of styleTags) {
    if (typeof raw !== 'string') continue;
    const tag = raw.trim();
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    const re = SPECIALTY_STYLE_PATTERNS[tag];
    if (re && re.test(text)) n += 1;
  }
  return n;
}

export const SPECIALTY_STYLE_WEIGHT_MAX = 1.35;

/** 软权重：空/坏 styleTags 恒为 1（保持旧排序逐项不变）；多命中同样钳制 <= 1.35。 */
export function specialtyStyleWeight(item: StyleWeightedSpecialtyLike, styleTags: unknown): number {
  const n = specialtyStyleMatchCount(item, styleTags);
  return n > 0 ? Math.min(SPECIALTY_STYLE_WEIGHT_MAX, 1 + 0.5 * n) : 1;
}

/**
 * 真实手信/伴手礼候选排序：原顺序为底分，命中当前 styleTags 的候选获得温和加分；
 * 空/坏 styleTags 时权重相同，按原索引稳定返回（与旧排序逐项一致）。
 */
export function rankSpecialtiesByStyle<T extends StyleWeightedSpecialtyLike>(
  items: readonly T[],
  styleTags: unknown,
): T[] {
  const tags = Array.isArray(styleTags)
    ? styleTags.filter((x): x is string => typeof x === 'string' && Boolean(x.trim())).map((x) => x.trim())
    : [];
  if (!tags.length || items.length <= 1) return [...items];
  const scored = items.map((item, idx) => ({
    item,
    idx,
    score: (items.length - idx) + 1.25 * specialtyStyleMatchCount(item, tags),
  }));
  scored.sort((a, b) => (b.score - a.score) || (a.idx - b.idx));
  return scored.map((x) => x.item);
}
