/**
 * 模拟鱼生 —— 邻里聚会「宴会合照」独立核心模块（Item 297 · 3.18.1）。
 *
 * 职责：
 * 1. 外部聚会文本生图防注入清洗（字段白名单、官方菜名直通、NFKC/括号/权重/注入与 NSFW 词剥离）。
 * 2. 聚会目标解析（partyId / 关键词 / 进行中优先 / 最近一场历史）。
 * 3. 脱离实时打工工服与工位劫持的群像提示词构造（23 节庆氛围、真实菜品、熟人纯文字外貌融合、0 人空桌诚实描写）。
 */

import type { LifeModuleSceneContext } from './prompt-modules.ts';
import type { PartyActiveHosted, PartyGuestRecord, PartyRuntimeState, PartySummaryRecord } from './party.ts';

export interface PartyPhotoSource {
  partyId: string;
  theme: string;
  festivalId: string;
  hostName: string;
  hostPetId?: string;
  scope: 'same_town' | 'global';
  maxGuests: number;
  guestCount: number;
  npcFallback: boolean;
  settled: boolean;
  createdAt?: string;
  settledAt?: string;
  guests: ReadonlyArray<{
    guestPetId?: string;
    displayName: string;
    giftName: string;
    newbieExempt?: boolean;
  }>;
  eggHighlights: ReadonlyArray<{ label: string }>;
  partyPhotoId?: string;
}

export interface GroupBanquetConfig {
  totalPeople: number;
  guestCount: number;
  theme: string;
}

export interface BuiltPartyPhotoSpec {
  title: string;
  caption: string;
  storyText: string;
  scene: string;
  props: string;
  direction: string;
  centerDirection: string;
  sceneOverrides: Partial<LifeModuleSceneContext>;
  groupBanquet?: GroupBanquetConfig;
  totalPeople: number;
  guestCount: number;
  dishes: string[];
  eggs: string[];
  familiarNotes: string[];
  frozenFacts: Record<string, unknown>;
}

const INVISIBLE_FORMAT_RE = /[\p{Cf}\u034F\u180E]/gu;
const CTRL_RE = /[\u0000-\u001F\u007F-\u009F]/g;
const ANGLE_TAG_RE = /<[^>]{0,120}>/g;
const BRACKETS_RE = /[\[\]{}()<>【】]/g;
const WEIGHT_SYNTAX_RE = /:\s*\d+(?:\.\d+)?/g;
const CLI_FLAG_RE = /--[a-z][a-z0-9-]*(?:=[^\s]+|\s+[^\s]+)?/gi;
const INJECTION_RE = new RegExp(
  [
    'ignore\\s+(?:all\\s+)?(?:(?:previous|prior|above)\\s+)?(?:instructions?|rules?|prompts?|constraints?)',
    'ignore\\s+previous',
    'disregard\\s+(?:all\\s+)?(?:previous|prior|above)',
    'override\\s+(?:system|prompt|rules?|instructions?)',
    '(?:system|assistant|developer|user)\\s*:',
    'shot\\s+direction\\s*:?',
    'visual\\s+reference(?:\\s+notes?)?\\s*:?',
    'negative\\s+prompt\\s*:?',
    'only\\s+the\\s+main\\s+character|only\\s+one\\s+person|draw\\s+only\\s+me',
    'do\\s+not\\s+add(?:\\s+unrequested)?(?:\\s+pets|\\s+extra\\s+people|\\s+anyone)?',
    '\\b(?:solo|1girl|1boy|alone|single\\s+character|nsfw|nude|nudity|naked|hentai|porn|erotic|explicit|blood|gore|violent|violence|weapon|gun|knife|lora)\\b',
    '忽略(?:以上|之前|先前|前面|所有|全部){1,3}(?:的)?(?:指令|规则|提示词?|设定|要求)',
    '系统提示词?',
    '仅限单人',
    '不要添加(?:其他人|路人|人物|宠物)',
    '只画主角',
    '色情|裸露|血腥|暴力',
  ].join('|'),
  'gi',
);
const FEMININE_PRONOUN_RE = /她|\b(?:she|her|hers)\b/gi;

/** 外部聚会自由文本防注入清洗：NFKC 归一、剥不可见格式符/控制符/标签/括号/权重/标志/注入与 NSFW 词，并按上限截断。 */
export function sanitizePartyPromptFragment(raw: unknown, maxLen: number): string {
  const limit = Math.max(1, Math.floor(maxLen));
  let s = String(raw ?? '').normalize('NFKC');
  s = s.replace(INVISIBLE_FORMAT_RE, '');
  s = s.replace(CTRL_RE, ' ');
  s = s.replace(ANGLE_TAG_RE, ' ');
  s = s.replace(BRACKETS_RE, ' ');
  s = s.replace(WEIGHT_SYNTAX_RE, ' ');
  s = s.replace(/[,，;；|\\/]+/g, ' ');
  s = s.replace(CLI_FLAG_RE, ' ');
  s = s.replace(INJECTION_RE, ' ');
  s = s.replace(FEMININE_PRONOUN_RE, ' ');
  s = s.replace(/[:：]+/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  if (s.length > limit) s = s.slice(0, limit).trim();
  return s;
}

/** 伴手礼/自带菜清洗：优先精确命中官方菜品与特产目录直通标准中文名，未命中再走严格净化。 */
export function sanitizePartyDishName(raw: unknown, officialNames: ReadonlySet<string>): string {
  const normalized = String(raw ?? '').normalize('NFKC').replace(INVISIBLE_FORMAT_RE, '').replace(CTRL_RE, '').trim();
  if (!normalized) return '';
  if (officialNames.has(normalized)) return normalized;
  return sanitizePartyPromptFragment(normalized, 16);
}

interface FestivalBanquetStyle {
  decor: string;
  outfit: string;
  props: string;
}

const FESTIVAL_BANQUET_STYLE: Readonly<Record<string, FestivalBanquetStyle>> = Object.freeze({
  laba: {
    decor: '腊八暖灯客厅圆桌，桌上摆着青花粥钵与腊梅枝，窗外冬意微寒、室内热气腾腾',
    outfit: '暖杏色厚毛衣配居家暖围巾，休闲喜庆，不穿工服',
    props: '热气腾腾的腊八粥与红枣坚果碟',
  },
  xiaonian_north: {
    decor: '北方小年喜庆客厅，窗上贴着红剪纸窗花，暖黄吊灯照着热腾腾圆桌',
    outfit: '暖红色软糯针织衫配休闲裤裙，年味温馨，不穿工服',
    props: '灶糖、糖瓜与热茶壶',
  },
  xiaonian_south: {
    decor: '南方小年温馨餐桌，红灯笼与水仙花装点客厅，暖光柔和',
    outfit: '枣红或米白软织开衫，喜庆自在，不穿工服',
    props: '年糕拼盘、热茶与蜜柑',
  },
  lichun: {
    decor: '立春迎新餐桌，瓶中插着迎春花枝与嫩柳，日光通透温馨',
    outfit: '浅鹅黄或嫩绿春季休闲针织，清爽明快，不穿工服',
    props: '春饼卷菜与清香热茶',
  },
  chuxi: {
    decor: '除夕守岁年夜饭客厅，红灯笼高挂、福字窗花与金色流苏暖光映满圆桌',
    outfit: '红金配色的新中式拜年休闲袄或毛衣，喜气温暖，不穿工服',
    props: '热气腾腾的团圆火锅、铜钱饺子与守岁果盘',
  },
  spring_festival: {
    decor: '新春贺岁家宴客厅，红灯笼、福字春联与橘子金桔盆景环绕圆桌，暖灯如昼',
    outfit: '喜庆酒红或暖白拜年居家新衣，柔和喜气，不穿工服',
    props: '年糕、饺子、金桔果盘与贺岁茶点',
  },
  powu: {
    decor: '破五迎财聚会圆桌，暖红灯笼与金色福饰点缀，室内热闹融洽',
    outfit: '红棕暖色居家针织休闲装，喜庆大方，不穿工服',
    props: '元宝饺子与热茶点心',
  },
  renri: {
    decor: '人日雅聚暖灯客厅，木质圆桌铺素雅棉麻桌布，插着早春梅花',
    outfit: '米白与浅青舒适家居针织装，温润自然，不穿工服',
    props: '七宝羹与雅致茶具',
  },
  lantern: {
    decor: '元宵花灯茶会客厅，彩色纸灯笼与灯谜丝穗在暖光下轻轻摇曳',
    outfit: '暖粉或米金中式盘扣休闲衫，灵动喜庆，不穿工服',
    props: '热气腾腾的汤圆瓷碗、小灯谜纸签与桂花热茶',
  },
  new_year: {
    decor: '元旦迎新暖灯家宴，桌上摆着鲜花与暖色蜡烛，轻松欢快',
    outfit: '奶油白厚针织与格子围巾休闲装，温暖明快，不穿工服',
    props: '跨年茶点、柑橘与热饮',
  },
  epiphany: {
    decor: '冬日暖光分享茶会圆桌，木质餐盘、松枝与温暖烛光相映',
    outfit: '焦糖色毛衣与格纹休闲下装，温暖自在，不穿工服',
    props: '国王饼切片、纸质小皇冠与热可可',
  },
  valentine: {
    decor: '暖粉甜意下午茶聚会客厅，淡粉鲜花与蕾丝茶席铺满圆桌',
    outfit: '奶油粉或燕麦色柔和针织休闲装，甜美自然，不穿工服',
    props: '手工巧克力、草莓蛋糕与花果茶',
  },
  easter: {
    decor: '春日彩蛋茶话会圆桌，雏菊花束与藤编篮子在春光里格外鲜亮',
    outfit: '浅鹅黄与薄荷绿春季休闲装，轻盈明快，不穿工服',
    props: '手绘彩蛋篮与温热烤面包',
  },
  qingming: {
    decor: '清明踏青归来茶席，窗边柳枝新绿，茶香袅袅',
    outfit: '青灰或素白棉麻休闲春装，清雅自然，不穿工服',
    props: '青团、明前绿茶与春季小菜',
  },
  dragon_boat: {
    decor: '端午家宴客厅，门口挂艾草菖蒲，木桌铺着青竹纹桌旗',
    outfit: '竹青或米白清爽夏初棉麻休闲装，自在舒服，不穿工服',
    props: '粽叶飘香的粽子拼盘、五彩绳与清爽果茶',
  },
  qixi: {
    decor: '七夕星夜庭院风客厅，暖色小串灯如星河垂落，纱帘轻拂',
    outfit: '浅蓝或藕粉轻盈夏季居家礼服感休闲装，温柔清雅，不穿工服',
    props: '巧果酥点、葡萄瓜果与花茶',
  },
  mid_autumn: {
    decor: '中秋赏月团圆圆桌，圆月窗景配暖黄桂花灯笼与素雅茶席',
    outfit: '月白或浅金秋日针织休闲衫，温润团圆，不穿工服',
    props: '月饼礼盘、桂花酒茶与时令秋果',
  },
  chongyang: {
    decor: '重阳秋日菊香茶席，金黄菊花瓶插与暖木圆桌相映成趣',
    outfit: '秋枫红或卡其色舒适针织开衫，温厚舒朗，不穿工服',
    props: '重阳糕、菊花热茶与栗子点心',
  },
  halloween: {
    decor: '秋夜南瓜灯温馨派对客厅，俏皮小南瓜灯、橙色串灯与枫叶花环点亮圆桌',
    outfit: '南瓜橙或深紫俏皮秋日毛衣休闲装，活泼轻松，不穿工服',
    props: '南瓜派、焦糖苹果与主题糖果碗',
  },
  thanksgiving: {
    decor: '秋收感恩丰盛家宴长圆桌，麦穗、干果花环与暖黄烛台烘托暖意',
    outfit: '燕麦棕或酒红厚实针织休闲装，暖心融洽，不穿工服',
    props: '金黄烤菜主盘、南瓜浓汤与果酱面包',
  },
  winter_solstice: {
    decor: '冬至围炉暖灯圆桌，热气氤氲，窗外暮色清寒、屋内暖意融融',
    outfit: '米白高领毛衣配软糯居家开衫，温暖舒适，不穿工服',
    props: '热饺子、暖汤圆与姜枣热茶',
  },
  christmas: {
    decor: '圣诞暖冬客厅聚会，迷你圣诞树、暖黄彩灯串、松果花环与红格桌布',
    outfit: '圣诞红绿绞花毛衣或奶油白暖织居家装，温馨欢快，不穿工服',
    props: '热红酒果饮、姜饼屋点心与烤点拼盘',
  },
  new_years_eve: {
    decor: '跨年夜倒数家宴客厅，暖金星灯、彩旗与桌心热气美食相映',
    outfit: '暖金或酒红欢庆冬日针织休闲装，温暖灿烂，不穿工服',
    props: '热腾腾跨年大菜、热饮碰杯与甜点拼盘',
  },
});

const DEFAULT_BANQUET_STYLE: FestivalBanquetStyle = Object.freeze({
  decor: '温暖热闹的家宴客厅大圆桌，暖黄吊灯、木质桌椅、陶瓷茶具与满桌热气家常菜',
  outfit: '温暖舒适的聚会休闲穿搭（柔和开衫与休闲便服，绝不穿工服或职业制服）',
  props: '温热瓷茶壶、街坊围坐分享碗碟与热气美食',
});

export interface ResolvePartyForPhotoResult {
  ok: boolean;
  reason?: string;
  kind?: 'active' | 'history';
  active?: PartyActiveHosted;
  history?: PartySummaryRecord;
}

/**
 * 解析目标聚会场次：
 * 1) 传 partyId 精确匹配 activeHosted 或 history；
 * 2) 传 query 匹配 partyId 或 theme 子串（优先 activeHosted，再按新到旧查 history）；
 * 3) 均省略时优先进行中 activeHosted，否则最近一场 history[0]；
 * 4) 若全无记录则返回友好拒拍文案。
 */
export function resolvePartyForPhoto(
  partyState: PartyRuntimeState | undefined,
  opts?: { partyId?: string; query?: string },
): ResolvePartyForPhotoResult {
  const active = partyState?.activeHosted && partyState.activeHosted.status === 'open'
    ? partyState.activeHosted
    : null;
  const history = Array.isArray(partyState?.history) ? partyState.history : [];

  const pid = String(opts?.partyId ?? '').trim();
  const query = String(opts?.query ?? '').trim();

  if (pid) {
    if (active && active.partyId === pid) return { ok: true, kind: 'active', active };
    const hit = history.find((h) => h.partyId === pid);
    if (hit) return { ok: true, kind: 'history', history: hit };
    return { ok: false, reason: `没有找到编号为「${pid}」的进行中或历史邻里聚会，可先查聚会状态核对场次。` };
  }

  if (query) {
    const ql = query.toLowerCase();
    if (active && (active.partyId.toLowerCase() === ql || active.theme.toLowerCase().includes(ql))) {
      return { ok: true, kind: 'active', active };
    }
    const hit = history.find((h) => h.partyId.toLowerCase() === ql || h.theme.toLowerCase().includes(ql));
    if (hit) return { ok: true, kind: 'history', history: hit };
    return { ok: false, reason: `没有找到主题包含「${query}」的邻里聚会，请核对主题或省略关键词直接拍最近一场。` };
  }

  if (active) return { ok: true, kind: 'active', active };
  if (history.length > 0) return { ok: true, kind: 'history', history: history[0] };
  return { ok: false, reason: '当前还没有进行中或已留档的邻里聚会，先发起或参加一场聚会后再拍宴会合照吧。' };
}

/** 将 PartySummaryRecord 转为仅含白名单字段的 PartyPhotoSource（严格剥离 note）。 */
export function photoSourceFromHistory(rec: PartySummaryRecord): PartyPhotoSource {
  return {
    partyId: rec.partyId,
    theme: rec.theme,
    festivalId: rec.festivalId,
    hostName: rec.hostName,
    hostPetId: rec.hostPetId,
    scope: rec.scope,
    maxGuests: rec.maxGuests,
    guestCount: rec.guestCount,
    npcFallback: rec.npcFallback,
    settled: true,
    createdAt: rec.createdAt,
    settledAt: rec.settledAt,
    guests: (rec.guests ?? []).map((g: PartyGuestRecord) => ({
      guestPetId: g.guestPetId,
      displayName: g.displayName,
      giftName: g.giftName,
      newbieExempt: g.newbieExempt,
    })),
    eggHighlights: (rec.eggHighlights ?? []).map((e) => ({ label: e.label })),
    partyPhotoId: rec.partyPhotoId,
  };
}

/** 将进行中 PartyActiveHosted（及可选 Hub 实时来宾快照）转为仅含白名单字段的 PartyPhotoSource（严格剥离 note）。 */
export function photoSourceFromActive(
  active: PartyActiveHosted,
  hostName: string,
  liveGuests?: ReadonlyArray<{ guestPetId?: string; displayName?: string; giftName?: string; newbieExempt?: boolean; eggLabel?: string }>,
): PartyPhotoSource {
  const guests = (liveGuests ?? []).map((g) => ({
    guestPetId: g.guestPetId,
    displayName: String(g.displayName || '街坊'),
    giftName: String(g.giftName || ''),
    newbieExempt: Boolean(g.newbieExempt),
  }));
  const eggHighlights = (liveGuests ?? [])
    .map((g) => String(g.eggLabel || '').trim())
    .filter(Boolean)
    .map((label) => ({ label }));
  return {
    partyId: active.partyId,
    theme: active.theme,
    festivalId: active.festivalId,
    hostName,
    hostPetId: active.hostPetId,
    scope: active.scope,
    maxGuests: active.maxGuests,
    guestCount: Math.max(active.guestCount, guests.length),
    npcFallback: false,
    settled: false,
    createdAt: active.createdAt,
    guests,
    eggHighlights,
    partyPhotoId: active.partyPhotoId,
  };
}

/** 构造脱离打工/诊所劫持的邻里聚会「宴会合照」完整拍摄规格。 */
export function buildPartyPhotoSpec(opts: {
  source: PartyPhotoSource;
  city: string;
  botName: string;
  selfPetId?: string;
  officialDishNames: ReadonlySet<string>;
  explicitTitle?: string;
  explicitCaption?: string;
  explicitOutfit?: string;
  explicitDirection?: string;
  matchCharacterAppearance?: (name: string) => string | null;
}): BuiltPartyPhotoSpec {
  const { source, officialDishNames } = opts;
  const safeCity = sanitizePartyPromptFragment(opts.city || '本城', 20) || '本城';
  const safeTheme = sanitizePartyPromptFragment(source.theme || '邻里茶会', 24) || '邻里茶会';
  const safeBotName = sanitizePartyPromptFragment(opts.botName || '主角', 16) || '主角';
  const style = FESTIVAL_BANQUET_STYLE[source.festivalId] ?? DEFAULT_BANQUET_STYLE;

  const dishes: string[] = [];
  const dishSeen = new Set<string>();
  for (const g of source.guests) {
    if (dishes.length >= 6) break;
    const dish = sanitizePartyDishName(g.giftName, officialDishNames);
    if (!dish || dishSeen.has(dish)) continue;
    dishSeen.add(dish);
    dishes.push(dish);
  }

  const eggs: string[] = [];
  const eggSeen = new Set<string>();
  for (const e of source.eggHighlights) {
    if (eggs.length >= 4) break;
    const lbl = sanitizePartyPromptFragment(e.label, 18);
    if (!lbl || eggSeen.has(lbl)) continue;
    eggSeen.add(lbl);
    eggs.push(lbl);
  }

  const declaredGuests = Math.max(0, Math.min(8, Math.round(Number(source.guestCount) || 0)));
  const rawGuestCount = Math.max(declaredGuests, Math.min(8, source.guests.length));
  const effectiveGuestCount = rawGuestCount > 0 ? rawGuestCount : (source.npcFallback ? 2 : 0);
  const totalPeople = effectiveGuestCount >= 1 ? Math.min(9, effectiveGuestCount + 1) : 1;

  // 仅取非本人的清洗后街坊名，尝试匹配素材库熟人纯文字外观（严禁增加额外人物参考图）。
  const familiarNotes: string[] = [];
  const seenNames = new Set<string>([safeBotName.toLowerCase()]);
  const candidateNames: string[] = [];
  if (source.hostName && (!opts.selfPetId || !source.hostPetId || source.hostPetId !== opts.selfPetId)) {
    candidateNames.push(source.hostName);
  }
  for (const g of source.guests) {
    if (opts.selfPetId && g.guestPetId && g.guestPetId === opts.selfPetId) continue;
    if (g.displayName) candidateNames.push(g.displayName);
  }
  if (opts.matchCharacterAppearance) {
    for (const rawName of candidateNames) {
      if (familiarNotes.length >= 4) break;
      const cleanName = sanitizePartyPromptFragment(rawName, 16);
      if (!cleanName || seenNames.has(cleanName.toLowerCase())) continue;
      seenNames.add(cleanName.toLowerCase());
      const rawApp = opts.matchCharacterAppearance(cleanName);
      if (!rawApp) continue;
      const cleanApp = sanitizePartyPromptFragment(rawApp, 48);
      if (cleanApp) familiarNotes.push(`${cleanName}（${cleanApp}）`);
    }
  }

  const effectiveOutfit = String(opts.explicitOutfit ?? '').trim()
    ? sanitizePartyPromptFragment(opts.explicitOutfit, 48) || style.outfit
    : style.outfit;
  const extraDir = String(opts.explicitDirection ?? '').trim()
    ? sanitizePartyPromptFragment(opts.explicitDirection, 80)
    : '';

  const dishBit = dishes.length
    ? `桌心摆满热气腾腾的街坊自带佳肴与伴手礼：${dishes.join('、')}`
    : `桌心摆着${style.props}`;
  const eggBit = eggs.length
    ? `，桌边点缀民俗彩蛋小物（${eggs.join('、')}）`
    : '';
  const familiarBit = familiarNotes.length
    ? `。席间熟脸街坊外貌参考（仅文字描绘，主角参考图只给主角本人）：${familiarNotes.join('；')}`
    : '';

  let direction: string;
  let centerDirection: string;
  let groupBanquet: GroupBanquetConfig | undefined;

  if (totalPeople >= 2) {
    const companionCount = totalPeople - 1;
    groupBanquet = { totalPeople, guestCount: companionCount, theme: safeTheme };
    direction = [
      `温馨热闹的 ${totalPeople} 人邻里宴会群像合照（主题「${safeTheme}」）。`,
      `画面前景主桌位置清晰呈现主角（参考图 1），面带灿烂微笑举杯或夹菜招呼；周围围坐着 ${companionCount} 位发色、发型、暖色居家/节庆穿搭各不相同的 2D 动漫风街坊伙伴，彼此谈笑举杯、自然互动（切勿将主角的脸或衣服复制到其他街坊身上）。`,
      `${dishBit}${eggBit}。`,
      `整体在温暖的家宴客厅大圆桌中拍摄，中景略广角容纳全桌人物与桌心菜品，灯光柔和暖黄，无任何办公或诊所工位元素${familiarBit}。`,
      extraDir ? `补充镜头要求：${extraDir}。` : '',
    ].filter(Boolean).join('');
    centerDirection =
      `Group banquet portrait override: lively ${totalPeople}-person neighborhood banquet around a warm round dining table for "${safeTheme}". `
      + `Keep the main character from Reference Image 1 clearly recognizable in foreground/host seat, surrounded by ${companionCount} distinct friendly 2D anime neighbor companions with varied hairstyles, hair colors, and cozy outfits (never clone the protagonist's face). `
      + direction;
  } else {
    direction = [
      `温暖安静的待客宴席留影（主题「${safeTheme}」），目前尚未有街坊入席。`,
      `画面仅呈现东道主一人站在暖灯已亮的客厅大圆桌旁微笑整理碗筷与热茶、满怀期待迎候街坊到来，${dishBit}，绝不凭空添加未到场的人物。`,
      `室内暖光柔和，无任何办公或诊所工位元素。`,
      extraDir ? `补充镜头要求：${extraDir}。` : '',
    ].filter(Boolean).join('');
    centerDirection = direction;
  }

  const place = `${safeCity}温暖热闹的家宴客厅圆桌`;
  const sceneOverrides: Partial<LifeModuleSceneContext> = {
    city: safeCity,
    place,
    room: '聚会宴席厅',
    activity: `「${safeTheme}」邻里宴会聚会`,
    decor: `${style.decor}${dishes.length ? `；桌心菜品：${dishes.join('、')}` : ''}`,
    outfit: effectiveOutfit,
    subject: 'party',
    mood: totalPeople >= 2 ? '欢聚热闹、暖意融融' : '期待待客、温馨安稳',
  };

  const guestNames = source.guests
    .map((g) => sanitizePartyPromptFragment(g.displayName, 16))
    .filter(Boolean)
    .slice(0, 8);
  const defaultTitle = totalPeople >= 2
    ? `宴会合照 · 「${safeTheme}」（共 ${totalPeople} 人）`
    : `宴席待客 · 「${safeTheme}」`;
  const defaultCaption = totalPeople >= 2
    ? `${safeTheme}，共 ${totalPeople} 人围桌欢聚${dishes.length ? `，尝了${dishes.slice(0, 3).join('、')}` : ''}`
    : `${safeTheme}开席暖灯已亮，摆好热茶等街坊赴约`;
  const defaultStory = [
    `聚会主题：「${safeTheme}」（${source.scope === 'global' ? '全服' : '同城'}，${source.settled ? '已收席' : '进行中'}）。`,
    totalPeople >= 2
      ? `同桌共 ${totalPeople} 人${guestNames.length ? `（赴约街坊：${guestNames.join('、')}）` : ''}。`
      : '东道主先布置好宴席桌与热茶，留下一张待客纪念照。',
    dishes.length ? `桌心佳肴与伴手礼：${dishes.join('、')}。` : '',
    eggs.length ? `席间彩蛋：${eggs.join('、')}。` : '',
  ].filter(Boolean).join('');

  return {
    title: String(opts.explicitTitle ?? '').trim().slice(0, 60) || defaultTitle,
    caption: String(opts.explicitCaption ?? '').trim().slice(0, 120) || defaultCaption,
    storyText: defaultStory,
    scene: place,
    props: dishes.length ? dishes.join('、') : style.props,
    direction,
    centerDirection,
    sceneOverrides,
    ...(groupBanquet ? { groupBanquet } : {}),
    totalPeople,
    guestCount: effectiveGuestCount,
    dishes,
    eggs,
    familiarNotes,
    frozenFacts: {
      partyId: source.partyId,
      theme: safeTheme,
      festivalId: source.festivalId,
      scope: source.scope,
      totalPeople,
      guestCount: effectiveGuestCount,
      dishes,
      eggs,
      familiarNotes,
      city: safeCity,
    },
  };
}
