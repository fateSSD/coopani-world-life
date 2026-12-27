/**
 * 2027–2029 紫金山天文台校准静态节庆历法表与除夕守岁窗口判定。
 * 禁用运行时 Intl 农历推算（Node ICU 2027 正月朔落于 02-06 23:56 UTC+8 会错判春节与除夕）。
 */

export type FestivalId =
  // P1 首批激活（9 个岁末年味节点）
  | 'laba'
  | 'xiaonian_north'
  | 'xiaonian_south'
  | 'lichun'
  | 'chuxi'
  | 'spring_festival'
  | 'powu'
  | 'renri'
  | 'lantern'
  // P3 预置待解锁（14 个全年中外节庆，P1 保持 enabledPhase: 'p3' 不激活）
  | 'new_year'
  | 'epiphany'
  | 'valentine'
  | 'easter'
  | 'qingming'
  | 'dragon_boat'
  | 'qixi'
  | 'mid_autumn'
  | 'chongyang'
  | 'halloween'
  | 'thanksgiving'
  | 'winter_solstice'
  | 'christmas'
  | 'new_years_eve';

export interface FestivalDef {
  id: FestivalId;
  name: string;
  region: 'cn' | 'intl' | 'both';
  enabledPhase: 'p1' | 'p3';
  /** 窗口偏移（含当日）：before=提前天数，after=延后天数；总长 before + 1 + after。 */
  window: { before: number; after: number };
  /** 写入 {{life.weather}} 末尾的短标签（<= 14 字）。 */
  shortBanner: string;
  /** 每日一次 pushDeferred 氛围提示正文（<= 60 字，纯中文无禁词）。 */
  deferredHint: string;
  /** 可触发围炉年夜饭/节庆共庆串门语境。 */
  reunionEligible?: boolean;
}

export interface ActiveFestivalHit {
  def: FestivalDef;
  dateKey: string;
  year: number;
  /** 目标日差值：curDateKey - festivalDateKey（<0 节前，0 正日，>0 节后）。 */
  diffDays: number;
  phaseLabel: string;
  countdownText: string;
}

export const FESTIVALS: readonly FestivalDef[] = [
  {
    id: 'laba',
    name: '腊八节',
    region: 'cn',
    enabledPhase: 'p1',
    window: { before: 1, after: 1 },
    shortBanner: '暖锅熬腊八',
    deferredHint: '腊八前后寒气重，窗外年味渐起，灶上正适合慢炖一锅八宝暖心腊八粥。',
  },
  {
    id: 'xiaonian_north',
    name: '北方小年',
    region: 'cn',
    enabledPhase: 'p1',
    window: { before: 1, after: 1 },
    shortBanner: '祭灶扫尘忙',
    deferredHint: '北方小年已至，街巷开始办年货，包一顿福气水饺或煎盘年糕更有年味。',
  },
  {
    id: 'xiaonian_south',
    name: '南方小年',
    region: 'cn',
    enabledPhase: 'p1',
    window: { before: 1, after: 1 },
    shortBanner: '灶火暖迎年',
    deferredHint: '南方小年到了，家家掸尘备年菜，灶台煎块桂花红糖年糕香甜应景。',
  },
  {
    id: 'lichun',
    name: '立春',
    region: 'cn',
    enabledPhase: 'p1',
    window: { before: 1, after: 1 },
    shortBanner: '咬春迎新岁',
    deferredHint: '立春物候初转暖，卷一份咬春薄饼配时蔬，尝一口清脆春意。',
  },
  {
    id: 'chuxi',
    name: '除夕',
    region: 'cn',
    enabledPhase: 'p1',
    window: { before: 2, after: 0 },
    shortBanner: '围炉守岁夜',
    deferredHint: '除夕将近，夜里 22:00 至次日 02:00 守岁精力托底 25，适合煮年菜、串门围炉。',
    reunionEligible: true,
  },
  {
    id: 'spring_festival',
    name: '春节',
    region: 'cn',
    enabledPhase: 'p1',
    window: { before: 1, after: 8 },
    shortBanner: '新春纳福气',
    deferredHint: '新春佳节红灯高挂，不妨带着刚做好的年菜去街坊家拜年串门讨个彩头。',
    reunionEligible: true,
  },
  {
    id: 'powu',
    name: '破五',
    region: 'cn',
    enabledPhase: 'p1',
    window: { before: 1, after: 1 },
    shortBanner: '破五迎财神',
    deferredHint: '正月初五迎财神，灶上再下锅一盘守岁福气水饺，寓意圆满顺遂。',
  },
  {
    id: 'renri',
    name: '人日',
    region: 'cn',
    enabledPhase: 'p1',
    window: { before: 1, after: 1 },
    shortBanner: '七宝清润羹',
    deferredHint: '正月初七为人日，连日丰盛后喝碗七宝清润羹，爽口又舒坦。',
  },
  {
    id: 'lantern',
    name: '元宵节',
    region: 'cn',
    enabledPhase: 'p1',
    window: { before: 2, after: 2 },
    shortBanner: '花灯煮汤圆',
    deferredHint: '元宵灯影正浓，煮碗桂花酒酿黑芝麻汤圆，或带礼去街坊家凑个热闹。',
    reunionEligible: true,
  },
  // P3 预置待解锁（14 个全年中外节庆）
  {
    id: 'new_year',
    name: '元旦',
    region: 'both',
    enabledPhase: 'p3',
    window: { before: 1, after: 1 },
    shortBanner: '岁首启新章',
    deferredHint: '新历翻开第一页，街口有了新年气象，稳稳开启新一年的小日子。',
  },
  {
    id: 'epiphany',
    name: '主显节',
    region: 'intl',
    enabledPhase: 'p3',
    window: { before: 1, after: 1 },
    shortBanner: '冬日暖烛光',
    deferredHint: '主显节将至，窗边留一盏暖光，给新年尾声添一点静谧仪式感。',
  },
  {
    id: 'valentine',
    name: '情人节',
    region: 'intl',
    enabledPhase: 'p3',
    window: { before: 1, after: 1 },
    shortBanner: '花市甜香气',
    deferredHint: '街角花店摆满新鲜花束，顺路挑份小甜点犒劳一下自己也很惬意。',
  },
  {
    id: 'easter',
    name: '复活节',
    region: 'intl',
    enabledPhase: 'p3',
    window: { before: 2, after: 2 },
    shortBanner: '春草彩蛋季',
    deferredHint: '春意正浓，集市上多了彩蛋装饰与烘烤面包，出门透透气正好。',
  },
  {
    id: 'qingming',
    name: '清明节',
    region: 'cn',
    enabledPhase: 'p3',
    window: { before: 2, after: 2 },
    shortBanner: '细雨青团香',
    deferredHint: '清明时节草木返青，适合静心整理屋舍或出门散散步。',
  },
  {
    id: 'dragon_boat',
    name: '端午节',
    region: 'cn',
    enabledPhase: 'p3',
    window: { before: 2, after: 2 },
    shortBanner: '艾草粽叶香',
    deferredHint: '端午艾草飘香，午后煮壶清茶配点时令小吃再合适不过。',
  },
  {
    id: 'qixi',
    name: '七夕节',
    region: 'cn',
    enabledPhase: 'p3',
    window: { before: 1, after: 1 },
    shortBanner: '银河晚风凉',
    deferredHint: '七夕夏夜微风正好，抬头看看星河，给安静的日子记一笔。',
  },
  {
    id: 'mid_autumn',
    name: '中秋节',
    region: 'cn',
    enabledPhase: 'p3',
    window: { before: 2, after: 2 },
    shortBanner: '月圆桂子香',
    deferredHint: '中秋月色渐满，桂花香气漫过街口，泡壶好茶慢悠悠赏月吧。',
  },
  {
    id: 'chongyang',
    name: '重阳节',
    region: 'cn',
    enabledPhase: 'p3',
    window: { before: 1, after: 1 },
    shortBanner: '秋高宜登高',
    deferredHint: '重阳秋风朗润，适合多走动晒晒太阳，也顺手问候一下街坊阿婆。',
  },
  {
    id: 'halloween',
    name: '万圣节',
    region: 'intl',
    enabledPhase: 'p3',
    window: { before: 2, after: 2 },
    shortBanner: '南瓜灯微亮',
    deferredHint: '秋夜街口多了橙色南瓜灯，挑个烤南瓜或热饮暖暖手。',
  },
  {
    id: 'thanksgiving',
    name: '感恩节',
    region: 'intl',
    enabledPhase: 'p3',
    window: { before: 2, after: 2 },
    shortBanner: '围桌谢岁丰',
    deferredHint: '深秋微凉，做一顿热腾腾的家常大餐，细数今年攒下的小确幸。',
  },
  {
    id: 'winter_solstice',
    name: '冬至',
    region: 'cn',
    enabledPhase: 'p3',
    window: { before: 1, after: 1 },
    shortBanner: '冬至大如年',
    deferredHint: '冬至夜最长，记得吃一碗滚烫饺子或汤圆，顺便早些歇息保暖。',
  },
  {
    id: 'christmas',
    name: '圣诞节',
    region: 'intl',
    enabledPhase: 'p3',
    window: { before: 3, after: 1 },
    shortBanner: '冬夜松果灯',
    deferredHint: '冬夜窗外点起暖色串灯，热饮配小点心把屋里烘得暖洋洋的。',
  },
  {
    id: 'new_years_eve',
    name: '跨年夜',
    region: 'both',
    enabledPhase: 'p3',
    window: { before: 1, after: 1 },
    shortBanner: '辞旧迎新历',
    deferredHint: '旧历年尾将尽，回头翻翻今年攒下的账本与手账，准备迎接新一年。',
  },
];

export const FESTIVAL_BY_ID: Readonly<Record<FestivalId, FestivalDef>> = Object.freeze(
  Object.fromEntries(FESTIVALS.map((d) => [d.id, d])) as Record<FestivalId, FestivalDef>,
);

/** 2027–2029 紫金山天文台校准静态公历表（YYYY-MM-DD，北京时间口径）。 */
export const FESTIVAL_DATES: Readonly<Record<FestivalId, Readonly<Record<number, string>>>> = Object.freeze({
  laba: { 2027: '2027-01-15', 2028: '2028-01-04', 2029: '2029-01-22' },
  xiaonian_north: { 2027: '2027-01-30', 2028: '2028-01-19', 2029: '2029-02-06' },
  xiaonian_south: { 2027: '2027-01-31', 2028: '2028-01-20', 2029: '2029-02-07' },
  lichun: { 2027: '2027-02-04', 2028: '2028-02-04', 2029: '2029-02-03' },
  chuxi: { 2027: '2027-02-05', 2028: '2028-01-25', 2029: '2029-02-12' },
  spring_festival: { 2027: '2027-02-06', 2028: '2028-01-26', 2029: '2029-02-13' },
  powu: { 2027: '2027-02-10', 2028: '2028-01-30', 2029: '2029-02-17' },
  renri: { 2027: '2027-02-12', 2028: '2028-02-01', 2029: '2029-02-19' },
  lantern: { 2027: '2027-02-20', 2028: '2028-02-09', 2029: '2029-02-27' },
  new_year: { 2027: '2027-01-01', 2028: '2028-01-01', 2029: '2029-01-01', 2030: '2030-01-01' },
  epiphany: { 2027: '2027-01-06', 2028: '2028-01-06', 2029: '2029-01-06' },
  valentine: { 2027: '2027-02-14', 2028: '2028-02-14', 2029: '2029-02-14' },
  easter: { 2027: '2027-03-28', 2028: '2028-04-16', 2029: '2029-04-01' },
  qingming: { 2027: '2027-04-05', 2028: '2028-04-04', 2029: '2029-04-04' },
  dragon_boat: { 2027: '2027-06-09', 2028: '2028-05-28', 2029: '2029-06-16' },
  qixi: { 2027: '2027-08-08', 2028: '2028-08-26', 2029: '2029-08-16' },
  mid_autumn: { 2027: '2027-09-15', 2028: '2028-10-03', 2029: '2029-09-22' },
  chongyang: { 2027: '2027-10-08', 2028: '2028-10-26', 2029: '2029-10-16' },
  halloween: { 2027: '2027-10-31', 2028: '2028-10-31', 2029: '2029-10-31' },
  thanksgiving: { 2027: '2027-11-25', 2028: '2028-11-23', 2029: '2029-11-22' },
  winter_solstice: { 2027: '2027-12-22', 2028: '2028-12-21', 2029: '2029-12-21' },
  christmas: { 2027: '2027-12-25', 2028: '2028-12-25', 2029: '2029-12-25' },
  new_years_eve: { 2026: '2026-12-31', 2027: '2027-12-31', 2028: '2028-12-31', 2029: '2029-12-31' },
});

const FESTIVAL_PRIORITY: readonly FestivalId[] = [
  'chuxi',
  'spring_festival',
  'lantern',
  'powu',
  'renri',
  'lichun',
  'xiaonian_north',
  'xiaonian_south',
  'laba',
];

function priorityRank(id: FestivalId): number {
  const i = FESTIVAL_PRIORITY.indexOf(id);
  return i >= 0 ? i : 100;
}

function parseDateKey(dateKey: string): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || '').trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!Number.isInteger(y) || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return [y, mo, d];
}

/** 纯整数 UTC 日差（a - b），彻底免疫夏令时与跨日偏移。 */
export function diffDateKeys(a: string, b: string): number {
  const pa = parseDateKey(a);
  const pb = parseDateKey(b);
  if (!pa || !pb) return NaN;
  const ua = Date.UTC(pa[0], pa[1] - 1, pa[2]);
  const ub = Date.UTC(pb[0], pb[1] - 1, pb[2]);
  return Math.round((ua - ub) / 86_400_000);
}

const pad2 = (n: number): string => String(Math.floor(n)).padStart(2, '0');

/** 与 state.ts 同源的本地日期与小时计算（叠加 tzOffsetMin）。 */
export function localMomentFromMs(ms: number, tzOffsetMin?: number): { dateKey: string; hour: number } {
  const shift = (Number(tzOffsetMin) || 0) * 60_000;
  const shifted = new Date(ms + shift);
  return {
    dateKey: `${String(shifted.getFullYear()).padStart(4, '0')}-${pad2(shifted.getMonth() + 1)}-${pad2(shifted.getDate())}`,
    hour: shifted.getHours(),
  };
}

/** 判定给定本地日期落入哪些节庆窗口。 */
export function resolveActiveFestivals(
  dateKey: string,
  opts: { maxPhase?: 'p1' | 'p3' } = {},
): ActiveFestivalHit[] {
  const parsed = parseDateKey(dateKey);
  if (!parsed) return [];
  const year = parsed[0];
  const maxPhase = opts.maxPhase ?? 'p3';
  const hits: ActiveFestivalHit[] = [];

  for (const def of FESTIVALS) {
    if (maxPhase === 'p1' && def.enabledPhase !== 'p1') continue;
    const table = FESTIVAL_DATES[def.id];
    for (const y of [year - 1, year, year + 1]) {
      const target = table[y];
      if (!target) continue;
      const diff = diffDateKeys(dateKey, target);
      if (!Number.isFinite(diff)) continue;
      if (diff >= -def.window.before && diff <= def.window.after) {
        const phaseLabel = diff === 0 ? '正日' : diff < 0 ? '节前预热' : (def.enabledPhase === 'p1' ? '新春余韵' : '节后余韵');
        const countdownText = diff === 0
          ? `今天是${def.name}`
          : diff < 0
            ? `距${def.name}还有 ${Math.abs(diff)} 天`
            : def.id === 'spring_festival'
              ? `春节第 ${diff + 1} 天`
              : `${def.name}余韵第 ${diff} 天`;
        hits.push({ def, dateKey: target, year: y, diffDays: diff, phaseLabel, countdownText });
      }
    }
  }

  hits.sort((a, b) => {
    const az = a.diffDays === 0 ? 0 : 1;
    const bz = b.diffDays === 0 ? 0 : 1;
    if (az !== bz) return az - bz;
    const ad = Math.abs(a.diffDays);
    const bd = Math.abs(b.diffDays);
    if (ad !== bd) return ad - bd;
    return priorityRank(a.def.id) - priorityRank(b.def.id);
  });
  return hits;
}

/** 除夕守岁窗口：除夕当日 22:00–23:59 及正月初一 00:00–01:59。 */
export function isChuxiStayUpWindow(
  dateKey: string,
  hour: number,
): { active: boolean; chuxiDate?: string; springDate?: string } {
  const parsed = parseDateKey(dateKey);
  if (!parsed) return { active: false };
  const year = parsed[0];
  const h = Math.floor(Number(hour));
  if (!Number.isFinite(h) || h < 0 || h > 23) return { active: false };
  const chuxiDate = FESTIVAL_DATES.chuxi[year];
  const springDate = FESTIVAL_DATES.spring_festival[year];
  if (!chuxiDate || !springDate) return { active: false };
  if (dateKey === chuxiDate && h >= 22) return { active: true, chuxiDate, springDate };
  if (dateKey === springDate && h < 2) return { active: true, chuxiDate, springDate };
  return { active: false };
}

export interface FestivalBannerPayload {
  id: string;
  name: string;
  phaseLabel: string;
  countdownText: string;
  stayUpGuardActive: boolean;
  stayUpRecoveryActive: boolean;
  fishSurplusText: string | null;
  featuredRecipes: Array<{ name: string; tierLabel: string; cityTag: string | null }>;
  readOnly: true;
}

/** 生成面板「此刻」页只读年味横幅；非窗口期返回 undefined（零空占位）。 */
export function buildFestivalBanner(
  dateKey: string,
  hour: number,
  opts: {
    nowMs: number;
    stayUpRecoveryExpiresAtMs?: number | null;
    fishSurplus?: { dateKey: string; dishName: string; expiresAtMs: number } | null;
    featuredRecipes: Array<{ name: string; tier: 'simple' | 'chef' | 'feast'; cityTag?: string }>;
  },
): FestivalBannerPayload | undefined {
  const hits = resolveActiveFestivals(dateKey);
  if (!hits.length) return undefined;
  const top = hits[0]!;
  const stayUp = isChuxiStayUpWindow(dateKey, hour);
  const recExp = Number(opts.stayUpRecoveryExpiresAtMs);
  const stayUpRecoveryActive = Number.isFinite(recExp) && opts.nowMs < recExp;
  const fs = opts.fishSurplus;
  const fishSurplusText = fs && Number.isFinite(fs.expiresAtMs) && opts.nowMs < fs.expiresAtMs
    ? (dateKey > fs.dateKey
      ? `砂锅留着「${fs.dishName}」，今天可免耗材热吃`
      : `已留「${fs.dishName}」，明天可免耗材热吃`)
    : null;
  const tierText = (t: 'simple' | 'chef' | 'feast'): string => (
    t === 'feast' ? '宴席硬菜' : (t === 'chef' ? '厨师招牌' : '零门槛简食')
  );
  return {
    id: top.def.id,
    name: top.def.name,
    phaseLabel: top.phaseLabel,
    countdownText: top.countdownText,
    stayUpGuardActive: stayUp.active,
    stayUpRecoveryActive,
    fishSurplusText,
    featuredRecipes: opts.featuredRecipes.slice(0, 6).map((r) => ({
      name: r.name,
      tierLabel: tierText(r.tier),
      cityTag: r.cityTag ?? null,
    })),
    readOnly: true,
  };
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const p = parseDateKey(dateKey);
  if (!p) return dateKey;
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + Math.round(deltaDays)));
  return `${String(d.getUTCFullYear()).padStart(4, '0')}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

const fmtShortMd = (dateKey: string): string => {
  const p = parseDateKey(dateKey);
  return p ? `${pad2(p[1])}-${pad2(p[2])}` : dateKey;
};

export interface FestivalWindowInfo {
  isActive: boolean;
  daysLeft: number;
  openDateKey: string;
  closeDateKey: string;
  windowText: string;
  festivalNames: string[];
  phase: 'active' | 'before' | 'after' | 'unknown';
}

/**
 * 计算给定 festivalIds 在 dateKey 口径下的开放日期窗口（纯整数 UTC，零 Intl）。
 * - 有节庆处于窗口内：取当前届窗口（跨节组合按最近窗口合并，daysLeft=0）；
 * - 全部未开：取各自下一届未来窗口，与 daysLeft 指向的下一正日保持同一年度一致；
 * - 表尾无未来届时回退最近一届（daysLeft=999，文案显示待更新）。
 */
export function resolveFestivalWindowForIds(
  festivalIds: readonly string[],
  dateKey: string,
  opts: { preferClosedWindow?: boolean } = {},
): FestivalWindowInfo {
  const parsed = parseDateKey(dateKey);
  const year = parsed ? parsed[0] : 2027;
  const activeSet = new Set<string>(resolveActiveFestivals(dateKey).map((h) => h.def.id));
  const callActive = festivalIds.some((id) => activeSet.has(id));
  let isActive = false;
  let minFutureDays = Infinity;
  const groups: Array<{
    def: (typeof FESTIVALS)[number];
    occs: Array<{ start: string; end: string; dStart: number; dTarget: number; dist: number; active: boolean }>;
  }> = [];
  for (const rawId of festivalIds) {
    const def = FESTIVAL_BY_ID[rawId as FestivalId];
    if (!def) continue;
    const table = FESTIVAL_DATES[def.id];
    if (!table) continue;
    if (activeSet.has(def.id)) isActive = true;
    const occs: Array<{ start: string; end: string; dStart: number; dTarget: number; dist: number; active: boolean }> = [];
    for (const y of [year - 2, year - 1, year, year + 1, year + 2]) {
      const target = table[y];
      if (!target) continue;
      const start = addDaysToDateKey(target, -def.window.before);
      const end = addDaysToDateKey(target, def.window.after);
      const dStart = diffDateKeys(start, dateKey);
      const dEnd = diffDateKeys(end, dateKey);
      const dTarget = diffDateKeys(target, dateKey);
      if (!Number.isFinite(dStart) || !Number.isFinite(dEnd) || !Number.isFinite(dTarget)) continue;
      const active = dStart <= 0 && dEnd >= 0;
      const dist = dStart > 0 ? dStart : (dEnd < 0 ? -dEnd : 0);
      occs.push({ start, end, dStart, dTarget, dist, active });
      if (dTarget > 0 && dTarget < minFutureDays) minFutureDays = dTarget;
    }
    if (!occs.length) continue;
    if (occs.some((o) => o.active)) isActive = true;
    groups.push({ def, occs });
  }
  if (!groups.length) {
    return { isActive: false, daysLeft: 999, openDateKey: '', closeDateKey: '', windowText: '', festivalNames: [], phase: 'unknown' };
  }
  const ranges: Array<{ start: string; end: string; name: string }> = [];
  const chooseNearest = (occs: Array<{ start: string; end: string; dTarget: number; dist: number; active: boolean }>) => {
    const active = occs.find((o) => o.active);
    if (active) return active;
    return [...occs].sort((a, b) => a.dist - b.dist || Math.abs(a.dTarget) - Math.abs(b.dTarget) || a.start.localeCompare(b.start))[0]!;
  };
  const useNearest = callActive || isActive || opts.preferClosedWindow;
  if (!useNearest) {
    const allFuture = groups.flatMap((g) => g.occs.filter((o) => o.dStart > 0));
    if (allFuture.length) {
      const refTarget = allFuture.reduce((min, o) => Math.min(min, o.dTarget), Infinity);
      // 同一组共享菜以同一届为准：只取与最近一届正日偏差 ≤90 天的未来窗口，避免把下一年度小年/春节混进本届窗口。
      for (const g of groups) {
        const future = g.occs
          .filter((o) => o.dStart > 0)
          .sort((a, b) => Math.abs(a.dTarget - refTarget) - Math.abs(b.dTarget - refTarget) || a.dStart - b.dStart);
        if (!future.length) continue;
        if (Math.abs(future[0]!.dTarget - refTarget) > 90) continue;
        ranges.push({ start: future[0]!.start, end: future[0]!.end, name: g.def.name });
      }
    }
  }
  if (!ranges.length) {
    for (const g of groups) {
      const chosen = chooseNearest(g.occs);
      ranges.push({ start: chosen.start, end: chosen.end, name: g.def.name });
    }
  }
  // 合并重叠/连续窗口以形成简洁可读的 MM-DD～MM-DD
  ranges.sort((a, b) => a.start.localeCompare(b.start));
  const merged: Array<{ start: string; end: string }> = [];
  for (const r of ranges) {
    const prev = merged[merged.length - 1];
    if (prev && diffDateKeys(r.start, prev.end) <= 1) {
      if (r.end > prev.end) prev.end = r.end;
    } else {
      merged.push({ start: r.start, end: r.end });
    }
  }
  const names = Array.from(new Set(festivalIds.map((id) => FESTIVAL_BY_ID[id as FestivalId]?.name).filter(Boolean) as string[]));
  const minDays = isActive ? 0 : (Number.isFinite(minFutureDays) ? minFutureDays : 999);
  const openDateKey = merged[0]!.start;
  const closeDateKey = merged[merged.length - 1]!.end;
  const windowText = merged.map((m) => (m.start === m.end ? fmtShortMd(m.start) : `${fmtShortMd(m.start)}～${fmtShortMd(m.end)}`)).join(' / ');
  let phase: FestivalWindowInfo['phase'];
  if (isActive) phase = 'active';
  else if (diffDateKeys(openDateKey, dateKey) > 0) phase = 'before';
  else if (diffDateKeys(dateKey, closeDateKey) > 0) phase = 'after';
  else phase = 'unknown';
  return { isActive, daysLeft: minDays, openDateKey, closeDateKey, windowText, festivalNames: names, phase };
}

export function describeFestivalWindowForIds(festivalIds: readonly string[], dateKey: string): string {
  return resolveFestivalWindowForIds(festivalIds, dateKey).windowText;
}

export interface UpcomingFestivalPreview {
  id: FestivalId;
  name: string;
  dateKey: string;
  daysLeft: number;
}

/** 基于静态公历表计算距今最近的未来节庆（纯整数 UTC 日差，绝不使用 Intl）。 */
export function getUpcomingFestivals(dateKey: string, limit = 2): UpcomingFestivalPreview[] {
  const parsed = parseDateKey(dateKey);
  if (!parsed || limit <= 0) return [];
  const year = parsed[0];
  const seen = new Set<string>();
  const list: UpcomingFestivalPreview[] = [];
  for (const def of FESTIVALS) {
    const table = FESTIVAL_DATES[def.id];
    for (const y of [year, year + 1]) {
      const target = table[y];
      if (!target || seen.has(`${def.id}:${target}`)) continue;
      const diff = diffDateKeys(target, dateKey);
      if (!Number.isFinite(diff) || diff <= 0) continue;
      seen.add(`${def.id}:${target}`);
      list.push({ id: def.id, name: def.name, dateKey: target, daysLeft: diff });
    }
  }
  list.sort((a, b) => a.daysLeft - b.daysLeft || priorityRank(a.id) - priorityRank(b.id));
  return list.slice(0, limit);
}
