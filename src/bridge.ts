/**
 * 桥：只读别人的东西。
 *
 * 这里一条写操作都没有，也**永远不该有**。位置、时间、城名都只有一个来源，
 * 生活层是读者不是作者。这个约束不是洁癖 —— 一旦这边也开始写位置，
 * 两个扩展就会各说一套，而她到底是「在佛山」还是「在家」会变成一个谜。
 */
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { clampWeatherTimeoutMs, normWeatherUrl, parseTownUrls, skyFromExternal, type WeatherSky } from './config.ts';
import { STALL_CATEGORY_LABEL, type StallCategory } from './farm.ts';
import type { TravelSleepSlice } from './sleep-arbitration.ts';

export { STALL_CATEGORY_LABEL, type StallCategory };

/* ------------------------------------------------------------------ */
/* journey：她在哪、那边几点                                            */
/* ------------------------------------------------------------------ */

export type CityArchetype = 'coastal' | 'watertown' | 'historic' | 'mountain' | 'plateau' | 'metropolis' | 'town';
export type ClimateBand = 'humid_south' | 'dry_north' | 'highland' | 'subtropical' | 'temperate';
export type SeasonTag = 'spring' | 'summer' | 'autumn' | 'winter';
export type WeatherCode = 'clear' | 'rain' | 'snow' | 'wind' | 'hot' | 'cold';
export type JourneyTransportMode = 'train' | 'hsr' | 'flight' | 'bus' | 'ship' | 'drive';

/** 规格书 1.1：journey 在只读状态快照中透传的结构化城市与在途画像。 */
export interface JourneyLocationReadonly {
  inTrip: boolean;
  phase: 'idle' | 'traveling' | 'staying';
  /** traveling 时为出发地，严禁解锁该城职业或外食。 */
  city?: string;
  destinationCity?: string | null;
  transportMode?: JourneyTransportMode | null;
  cityArchetype?: CityArchetype;
  climateBand?: ClimateBand;
  seasonTag?: SeasonTag;
  weatherCode?: WeatherCode;
  upcomingTripDays?: number | null;
  outfit?: { hint: string; text: string; dateKey: string; updatedAt: string } | null;
}

/** journey 广播出来的那一份。这里只声明要读的几格，别的一概不碰。 */
export interface JourneyView {
  installed: boolean;
  /** `home` / `staying` / `traveling`。不明时给空串。 */
  phase: '' | 'home' | 'staying' | 'traveling';
  /** 城市 id。**`traveling` 时这是出发地**，不是她此刻所在。 */
  cityId: string;
  cityName: string;
  /**
   * 她所在城市的 IANA 时区（journey 真实快照里的 `city.timezone`，如 `Europe/London`；
   * 老夹具/旧桥可能写 `city.tz`，仅作兜底）。读不到就是空串。
   */
  cityTz: string;
  /** journey 那边的「现在」。倍速下和真实时间不一样。 */
  worldNow: string;
  /** 1 = 和真实时间同步。只用于提示词里说一句「她那边的钟快/慢」。 */
  speed: number;
  /** 在路上时的目的地。`traveling` 以外为空。 */
  toName: string;
  /** 文件多久没更新了（秒）。太大说明 journey 停了。 */
  staleSec: number;
  /** 有有效 updatedAt 且已超过 JOURNEY_CLOCK_STALE_SEC —— 判定为断更 / 旅游已关。 */
  clockStale: boolean;
  /** 涉及本城权益时不能把无时间戳或关停后的旧位置当作居家证明。 */
  locationFresh?: boolean;
  /**
   * 旅行那边记账开着没有（2026-11-17）。
   *
   * 开着 = 这一趟的路费房费记在她账上（`life-spend` 条子）。
   * 关着 = 他请客。两种都合法，但**她得知道是哪一种** ——
   * 不然她会以为「出门不花钱」，然后在账上对不上。
   */
  moneyOn: boolean;
  /** 这一趟累计花了多少、挣了多少（旅行那边的账）。 */
  spent: number;
  earned: number;
  /** 在路上时的交通方式 id（walk / bike / car / bus / train / ship / plane 等）。 */
  modeId: string;
  /** 在路上时的座位/舱位档 id 与名称（如 theme-cruise / 主题远洋游轮）。 */
  seatId: string;
  seat: string;
  seatMult: number;
  /** 在外地住店时的酒店档位。 */
  hotelTier: '' | 'budget' | 'comfort' | 'view' | 'luxury';
  /** journey 侧登记的出发地城市名（与生活层芦花塘并排对齐）。 */
  homeName: string;
  /** 只在当地验证停驻。Journey 的 hereId 缺失时会把 home 写进 city。 */
  homeId?: string;
  stayUncertain?: boolean;
  /** 居家投影仍带在途字段，不能用家乡回落值核实本城待遇。 */
  homeUncertain?: boolean;
  /** 单 22：当前这一趟的稳定 tripId（在途/停留时非空，回家清空）。 */
  tripId: string;
  /** 单 36：出发时刻/标识，供二期宠物托管 tripKey 兜底。 */
  departedAt?: string;
  /** 单 36 返修：journey 广播读取状态；missing=确认未安装，corrupt/error=存在但坏/读失败，不得当已卸载。 */
  readState: 'ok' | 'missing' | 'corrupt' | 'error';
  /** 单 22：上一趟的 tripId（回家结算后保留）。 */
  lastTripId: string;
  /** 单 22：上一趟到访城市快照。 */
  lastTripCities: { id: string; name: string }[];
  /** 单 22：回家时刻（ISO）。 */
  homeAt: string;
  /** 单 22：当前城国家码（如 CN / JP）。 */
  cityCountry: string;
  /** 单 22：当前城标签列表。 */
  cityTags: string[];
  /** 回家休息截止时刻（ISO）；为空表示不在休息期。 */
  restUntil: string;
  /** 外地打工中状态（避免两边同时安排整天活）。 */
  tripWork: { cityId: string; gig: string; until: string } | null;
  /** 这趟同行的真鱼朋友名列表（外地社交条的硬事实来源）。 */
  partyWith: string[];
  partyDays: number;
  /** 此刻正在城内通勤中（走路/骑车/坐公交/打车去景点等）。 */
  onWay: {
    what: string;
    from?: string;
    to?: string;
    mode?: string;
    departAt?: string;
    arriveAt: string;
    totalMin?: number;
    leftMin: number;
    progress?: number;
  } | null;
  /** 此刻正在某个景点内。 */
  atSpot: { name: string; until: string } | null;
  /** journey 那边记下的「想去还没去的城市名」列表。 */
  wishes: string[];
  /** 以下为 1.1 新增结构化画像字段（可选）。 */
  destinationCity?: string | null;
  transportMode?: JourneyTransportMode | null;
  cityArchetype?: CityArchetype;
  climateBand?: ClimateBand;
  seasonTag?: SeasonTag;
  weatherCode?: WeatherCode;
  upcomingTripDays?: number | null;
  outfit?: { hint: string; text: string; dateKey: string; updatedAt: string } | null;
  /** 单 37：Journey 只读睡眠切片（P1 固定起点 14h TTL）。 */
  travelSleepSlice?: TravelSleepSlice | null;
  /** 单 37：当前住宿房型 id。 */
  lodgingRoomTypeId?: string;
  /** 单 37：Journey 侧多趟离线归途队列（只读原始数组，由 Life 侧归一化消费）。 */
  pendingReturnBundles?: unknown[];
  /** 单 43：Journey 单写者只读切片（进行中同行约定；无可证日期时 `targetDateKey` 为 null）。 */
  pledgeSummary?: { inviteId: string; cityId: string; cityName: string; meetCityName?: string | null; targetDateKey: string | null; days: number; withPets: string[] } | null;
  /** 单 38：Journey 计划路线快照（含用户排布景点，供 Life 侧 style event 幂等消费）。 */
  plannedRoute?: { toCity?: string; toCityId?: string; days?: number; transportMode?: string; userSpots?: string[] } | null;
}

/**
 * journey 广播的鲜活阈值（秒）。超过它就算「旅游已经关了」——
 * 残留的 journey-public.json 不再代表她此刻在哪、那边几点（单 17 / 项 5）。
 * 只在快照确实带有效 updatedAt 时才判定断更，兼容旧单测只写 worldNow 的写法。
 */
export const JOURNEY_CLOCK_STALE_SEC = 600;

const EMPTY_JOURNEY: JourneyView = {
  installed: false,
  phase: '',
  readState: 'missing',
  cityId: '',
  cityName: '',
  cityTz: '',
  worldNow: '',
  speed: 1,
  toName: '',
  staleSec: 0,
  clockStale: false,
  moneyOn: false,
  spent: 0,
  earned: 0,
  modeId: '',
  seatId: '',
  seat: '',
  seatMult: 1,
  hotelTier: '',
  homeName: '',
  tripId: '',
  departedAt: '',
  lastTripId: '',
  lastTripCities: [],
  homeAt: '',
  cityCountry: '',
  cityTags: [],
  restUntil: '',
  tripWork: null,
  partyWith: [],
  partyDays: 0,
  onWay: null,
  atSpot: null,
  wishes: [],
  destinationCity: null,
  transportMode: null,
  upcomingTripDays: null,
  outfit: null,
  travelSleepSlice: null,
  lodgingRoomTypeId: '',
  pendingReturnBundles: [],
  plannedRoute: null,
};

/**
 * 读 journey 的广播文件。
 *
 * **没有这个文件 ≠ 出错。** 没装 journey 就是没有，她照样要过日子 ——
 * 只是提示词里不说「你在哪座城」，也不说「那边几点」。
 * 把它当错误会让「只装模拟鱼生」的人每次启动都看到一条红色日志。
 *
 * ⚠ `phase === 'traveling'` 时 `city` 是**出发地**（journey 源码注释原话）。
 * 只读 `city` 会判成「她在西安」，而她其实已经在车上一天了。
 * 所以这三个字段必须一起读，不能挑着用。
 */
export function readJourney(dataDir: string, now: Date = new Date()): JourneyView {
  const file = join(dataDir, 'journey-public.json');
  let raw: any;
  let rawText = '';
  try {
    rawText = readFileSync(file, 'utf8');
  } catch (e) {
    const code = (e as { code?: string })?.code;
    return { ...EMPTY_JOURNEY, readState: code === 'ENOENT' ? 'missing' : 'error' };
  }
  try {
    raw = JSON.parse(rawText);
  } catch {
    return { ...EMPTY_JOURNEY, readState: 'corrupt' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...EMPTY_JOURNEY, readState: 'corrupt' };

  const phase = raw.phase === 'home' || raw.phase === 'staying' || raw.phase === 'traveling'
    ? raw.phase
    : '';
  const cityId = typeof raw.city?.id === 'string' ? raw.city.id : '';
  const cityName = typeof raw.city?.name === 'string' ? raw.city.name : '';
  const cityTz = typeof raw.city?.timezone === 'string' && raw.city.timezone.trim()
    ? raw.city.timezone.trim()
    : typeof raw.city?.tz === 'string'
      ? raw.city.tz.trim()
      : '';
  const worldNow = typeof raw.clock?.worldNow === 'string' ? raw.clock.worldNow : '';
  const speed = Number(raw.clock?.speed) || 1;
  const toName = phase === 'traveling' && typeof raw.leg?.toName === 'string' ? raw.leg.toName : '';

  const at = Date.parse(typeof raw.updatedAt === 'string' ? raw.updatedAt : '');
  const staleSec = Number.isFinite(at) ? Math.max(0, Math.round((now.getTime() - at) / 1000)) : 0;

  /* 记账这两格：读不到就当「不知道」（0 / false），不猜——猜错方向会让她乱花钱。 */
  const spent = Number(raw.money?.spent);
  const earned = Number(raw.money?.earned);
  const modeId = phase === 'traveling' && typeof raw.leg?.modeId === 'string' ? raw.leg.modeId : '';
  const seatId = phase === 'traveling' && typeof raw.leg?.seatId === 'string' ? raw.leg.seatId : '';
  const seat = phase === 'traveling' && typeof raw.leg?.seat === 'string' ? raw.leg.seat : '';
  const seatMult = phase === 'traveling' && Number.isFinite(Number(raw.leg?.seatMult)) ? Number(raw.leg.seatMult) : 1;
  const rawTier = raw.hotelTier;
  const hotelTier = phase === 'staying' && (rawTier === 'budget' || rawTier === 'comfort' || rawTier === 'view' || rawTier === 'luxury')
    ? rawTier
    : '';
  const homeName = typeof raw.home?.name === 'string' ? raw.home.name : '';
  const homeId = typeof raw.home?.id === 'string' ? raw.home.id : '';
  const tripId = typeof raw.tripId === 'string' ? raw.tripId.trim() : '';
  const departedAt = typeof raw.departedAt === 'string' && raw.departedAt.trim()
    ? raw.departedAt.trim()
    : (typeof raw.leg?.departedAt === 'string' ? raw.leg.departedAt.trim() : '');
  const lastTripId = typeof raw.lastTripId === 'string' ? raw.lastTripId.trim() : '';
  const lastTripCities: { id: string; name: string }[] = Array.isArray(raw.lastTripCities)
    ? raw.lastTripCities
        .filter((x: any) => x && typeof x === 'object' && typeof x.name === 'string' && x.name.trim())
        .map((x: any) => ({ id: typeof x.id === 'string' ? x.id : '', name: String(x.name).trim() }))
    : [];
  const homeAt = typeof raw.homeAt === 'string' ? raw.homeAt : '';
  const cityCountry = typeof raw.city?.country === 'string' ? raw.city.country.trim() : '';
  const cityTags = Array.isArray(raw.city?.tags)
    ? raw.city.tags.filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0)
    : [];
  const rawRestUntil = typeof raw.rest?.until === 'string' ? raw.rest.until : '';
  const restUntilMs = rawRestUntil ? Date.parse(rawRestUntil) : NaN;
  const restUntil = Number.isFinite(restUntilMs) && restUntilMs > now.getTime() ? rawRestUntil : '';
  const tripWork = raw.work && typeof raw.work === 'object' && typeof raw.work.gig === 'string'
    ? {
      cityId: typeof raw.work.cityId === 'string' ? raw.work.cityId : '',
      gig: raw.work.gig,
      until: typeof raw.work.until === 'string' ? raw.work.until : '',
    }
    : null;
  const partyWith = raw.party && Array.isArray(raw.party.with)
    ? raw.party.with.filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0)
    : [];
  const partyDays = raw.party && Number.isFinite(Number(raw.party.days)) ? Math.max(0, Number(raw.party.days)) : 0;
  const rawOnWay = phase === 'staying' && raw.onWay && typeof raw.onWay === 'object' ? raw.onWay : null;
  const onWay = (() => {
    if (!rawOnWay || typeof rawOnWay.what !== 'string' || !rawOnWay.what) return null;
    const rawTotal = Number.isFinite(Number(rawOnWay.totalMin)) && Number(rawOnWay.totalMin) > 0
      ? Math.round(Number(rawOnWay.totalMin))
      : undefined;
    const rawLeft = Math.max(1, Math.round(Number(rawOnWay.leftMin) || 1));
    const elapsedMin = staleSec != null && staleSec > 0 ? staleSec / 60 : 0;
    const liveLeft = Math.max(1, Math.round(rawLeft - elapsedMin));
    const liveProgress = rawTotal
      ? Math.max(0, Math.min(100, Math.round(((rawTotal - liveLeft) / rawTotal) * 100)))
      : (Number.isFinite(Number(rawOnWay.progress)) ? Math.max(0, Math.min(100, Math.round(Number(rawOnWay.progress)))) : undefined);
    return {
      what: rawOnWay.what,
      ...(typeof rawOnWay.from === 'string' && rawOnWay.from ? { from: rawOnWay.from } : {}),
      ...(typeof rawOnWay.to === 'string' && rawOnWay.to ? { to: rawOnWay.to } : {}),
      ...(typeof rawOnWay.mode === 'string' && rawOnWay.mode ? { mode: rawOnWay.mode } : {}),
      ...(typeof rawOnWay.departAt === 'string' && rawOnWay.departAt ? { departAt: rawOnWay.departAt } : {}),
      arriveAt: typeof rawOnWay.arriveAt === 'string' ? rawOnWay.arriveAt : '',
      ...(rawTotal ? { totalMin: rawTotal } : {}),
      leftMin: liveLeft,
      ...(liveProgress !== undefined ? { progress: liveProgress } : {}),
    };
  })();
  const rawAtSpot = phase === 'staying' && raw.atSpot && typeof raw.atSpot === 'object' ? raw.atSpot : null;
  const atSpot = rawAtSpot && typeof rawAtSpot.name === 'string' && rawAtSpot.name
    ? {
      name: rawAtSpot.name,
      until: typeof rawAtSpot.until === 'string' ? rawAtSpot.until : '',
    }
    : null;

  const wishes = Array.isArray(raw.wishes)
    ? raw.wishes.filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0).map((x: string) => x.trim()).slice(0, 12)
    : [];

  const validArch = new Set(['coastal', 'watertown', 'historic', 'mountain', 'plateau', 'metropolis', 'town']);
  const validBand = new Set(['humid_south', 'dry_north', 'highland', 'subtropical', 'temperate']);
  const validSeason = new Set(['spring', 'summer', 'autumn', 'winter']);
  const validWeather = new Set(['clear', 'rain', 'snow', 'wind', 'hot', 'cold']);
  const validMode = new Set(['train', 'hsr', 'flight', 'bus', 'ship', 'drive']);

  const cityArchetype = validArch.has(raw.cityArchetype) ? (raw.cityArchetype as CityArchetype) : undefined;
  const climateBand = validBand.has(raw.climateBand) ? (raw.climateBand as ClimateBand) : undefined;
  const seasonTag = validSeason.has(raw.seasonTag) ? (raw.seasonTag as SeasonTag) : undefined;
  const weatherCode = validWeather.has(raw.weatherCode) ? (raw.weatherCode as WeatherCode) : undefined;
  let transportMode: JourneyTransportMode | null = validMode.has(raw.transportMode)
    ? (raw.transportMode as JourneyTransportMode)
    : null;
  if (!transportMode && modeId) {
    if (modeId === 'plane') transportMode = 'flight';
    else if (modeId === 'car') transportMode = 'drive';
    else if (modeId === 'train') transportMode = (seatId.includes('hsr') || /高铁|动车/.test(seat)) ? 'hsr' : 'train';
    else if (modeId === 'bus' || modeId === 'ship') transportMode = modeId;
  }
  const destinationCity = typeof raw.destinationCity === 'string' && raw.destinationCity.trim()
    ? raw.destinationCity.trim()
    : (toName || null);
  const upcomingTripDays = typeof raw.upcomingTripDays === 'number' && Number.isFinite(raw.upcomingTripDays)
    ? Math.max(0, Math.round(raw.upcomingTripDays))
    : null;
  const outfit = (() => {
    const o = raw.outfit as { hint?: unknown; text?: unknown; dateKey?: unknown; updatedAt?: unknown } | null | undefined;
    if (!o || typeof o !== 'object') return null;
    const hint = typeof o.hint === 'string' ? o.hint.trim().slice(0, 160) : '';
    const dateKey = typeof o.dateKey === 'string' ? o.dateKey.trim() : '';
    const updatedAt = typeof o.updatedAt === 'string' ? o.updatedAt.trim() : '';
    if (!hint || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !Number.isFinite(Date.parse(updatedAt))) return null;
    const text = typeof o.text === 'string' && o.text.trim() ? o.text.trim().slice(0, 320) : hint;
    return { hint, text, dateKey, updatedAt };
  })();
  const travelSleepSlice = (() => {
    const s = raw.travelSleepSlice as Record<string, unknown> | null | undefined;
    if (!s || typeof s !== 'object' || Array.isArray(s)) return null;
    if (typeof s.sleepSessionId !== 'string' || !s.sleepSessionId) return null;
    const startedAtMs = Number(s.startedAtMs);
    const expiresAtMs = Number(s.expiresAtMs);
    if (!Number.isFinite(startedAtMs) || !Number.isFinite(expiresAtMs)) return null;
    const endReason = s.endReason === 'early_wake' || s.endReason === 'natural_wake' || s.endReason === 'expired' || s.endReason === 'home' || s.endReason === 'session_replaced'
      ? s.endReason
      : null;
    return {
      active: s.active === true,
      sleepSessionId: s.sleepSessionId.slice(0, 120),
      sleepTag: typeof s.sleepTag === 'string' ? s.sleepTag.slice(0, 80) : '',
      roomTypeId: typeof s.roomTypeId === 'string' && s.roomTypeId ? s.roomTypeId.slice(0, 64) : null,
      ...(typeof s.modeId === 'string' && s.modeId ? { modeId: s.modeId.slice(0, 40) } : {}),
      ...(typeof s.legId === 'string' && s.legId ? { legId: s.legId.slice(0, 80) } : {}),
      ...(typeof s.rideId === 'string' && s.rideId ? { rideId: s.rideId.slice(0, 80) } : {}),
      ...(typeof s.tripId === 'string' && s.tripId ? { tripId: s.tripId.slice(0, 80) } : {}),
      ...(typeof s.stayKey === 'string' && s.stayKey ? { stayKey: s.stayKey.slice(0, 120) } : {}),
      ...(Number.isFinite(Number(s.plannedWakeAtMs)) ? { plannedWakeAtMs: Math.round(Number(s.plannedWakeAtMs)) } : {}),
      startedAtMs: Math.round(startedAtMs),
      expiresAtMs: Math.round(expiresAtMs),
      endedAtMs: Number.isFinite(Number(s.endedAtMs)) ? Number(s.endedAtMs) : null,
      endReason,
    } satisfies TravelSleepSlice;
  })();
  const lodgingRoomTypeId = typeof raw.lodgingRoomTypeId === 'string' && raw.lodgingRoomTypeId.trim()
    ? raw.lodgingRoomTypeId.trim().slice(0, 64)
    : (typeof raw.roomTypeId === 'string' && raw.roomTypeId.trim() ? raw.roomTypeId.trim().slice(0, 64) : '');
  const pendingReturnBundles = Array.isArray(raw.pendingReturnBundles) ? raw.pendingReturnBundles : [];
  const plannedRoute = (() => {
    const pr = raw.plannedRoute;
    if (!pr || typeof pr !== 'object' || Array.isArray(pr)) return null;
    const userSpots = Array.isArray(pr.userSpots)
      ? [...new Set(pr.userSpots
          .filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0)
          .map((x: string) => x.trim().slice(0, 60)))].slice(0, 12)
      : [];
    const toCity = typeof pr.toCity === 'string' && pr.toCity.trim() ? pr.toCity.trim().slice(0, 40) : undefined;
    const toCityId = typeof pr.toCityId === 'string' && pr.toCityId.trim() ? pr.toCityId.trim().slice(0, 64) : undefined;
    const days = Number.isFinite(Number(pr.days)) ? Math.max(1, Math.min(14, Math.floor(Number(pr.days)))) : undefined;
    const transportMode = typeof pr.transportMode === 'string' && pr.transportMode.trim() ? pr.transportMode.trim().slice(0, 40) : undefined;
    if (!toCity && !toCityId && !userSpots.length) return null;
    return {
      ...(toCity ? { toCity } : {}),
      ...(toCityId ? { toCityId } : {}),
      ...(days !== undefined ? { days } : {}),
      ...(transportMode ? { transportMode } : {}),
      ...(userSpots.length ? { userSpots } : {}),
    };
  })();

  return {
    installed: true, readState: 'ok', phase, cityId, cityName, cityTz, worldNow, speed, toName, staleSec,
    clockStale: Number.isFinite(at) && staleSec > JOURNEY_CLOCK_STALE_SEC,
    locationFresh: Number.isFinite(at) && at <= now.getTime() && raw.enabled !== false && raw.travelEnabled !== false && raw.clock?.enabled !== false,
    moneyOn: raw.money?.enabled === true,
    spent: Number.isFinite(spent) ? spent : 0,
    earned: Number.isFinite(earned) ? earned : 0,
    modeId,
    seatId,
    seat,
    seatMult,
    hotelTier,
    homeName, homeId,
    homeUncertain: phase==='home' && (raw.leg!=null || raw.onWay!=null || !!raw.departedAt && !!tripId),
    stayUncertain: phase==='staying' && (raw.leg!=null || raw.onWay!=null ||
      !!homeId && cityId===homeId || !!homeName && cityName===homeName ||
      raw.home!=null && (!homeName || !homeId || !cityId)),
    tripId,
    departedAt,
    lastTripId,
    lastTripCities,
    homeAt,
    cityCountry,
    cityTags,
    restUntil,
    tripWork,
    partyWith,
    partyDays,
    onWay,
    atSpot,
    wishes,
    destinationCity,
    transportMode,
    cityArchetype,
    climateBand,
    seasonTag,
    weatherCode,
    upcomingTripDays,
    outfit,
    travelSleepSlice,
    lodgingRoomTypeId,
    pendingReturnBundles,
    plannedRoute,
    pledgeSummary: raw.pledgeSummary && typeof raw.pledgeSummary === 'object' ? raw.pledgeSummary : null,
  };
}

/** 将 JourneyView 转为 1.1 规范的只读画像快照。 */
export function toJourneyLocationReadonly(j: JourneyView, fallbackCity?: string): JourneyLocationReadonly {
  const phase: JourneyLocationReadonly['phase'] = j.phase === 'traveling'
    ? 'traveling'
    : j.phase === 'staying'
      ? 'staying'
      : 'idle';
  return {
    inTrip: j.installed && (j.phase === 'traveling' || j.phase === 'staying'),
    phase,
    city: (j.installed && j.cityName) ? j.cityName : (fallbackCity || undefined),
    destinationCity: j.destinationCity ?? (j.toName || null),
    transportMode: j.transportMode ?? null,
    cityArchetype: j.cityArchetype,
    climateBand: j.climateBand,
    seasonTag: j.seasonTag,
    weatherCode: j.weatherCode,
    upcomingTripDays: j.upcomingTripDays ?? null,
  };
}

/* ------------------------------------------------------------------ */
/* 本城：她住在哪儿                                                     */
/* ------------------------------------------------------------------ */

export type StreetModKey = 'food' | 'energy' | 'clean' | 'fun' | 'social' | 'know' | 'work' | 'fit';
export type StreetMods = Partial<Record<StreetModKey, number>>;

export interface StreetProfile {
  name: string;
  desc: string;
  mods: StreetMods;
}

export const STREET_MOD_LABEL: Record<StreetModKey, string> = {
  food: '饱腹',
  energy: '精力',
  clean: '清爽',
  fun: '娱乐',
  social: '社交',
  know: '见识',
  work: '工钱',
  fit: '体质',
};

const STREET_MOD_KEYS: readonly StreetModKey[] = ['food', 'energy', 'clean', 'fun', 'social', 'know', 'work', 'fit'];

const DEFAULT_STREET_PROFILES: readonly StreetProfile[] = [
  {
    name: '南滨河路',
    desc: '傍着黄河长廊与水车园，清晨有带露水的早市，傍晚河风吹散暑气，沿河散步慢跑最养体格，就是河滩风大容易沾灰。',
    mods: { fit: 15, energy: 5, clean: -10 },
  },
  {
    name: '张掖路',
    desc: '老城最热闹的商业步行街，茶摊、馆子与傍晚半价尾货扎堆，街坊熟人多、零活也多，就是夜里灯火喧嚣不够清静。',
    mods: { social: 15, work: 10, energy: -10 },
  },
  {
    name: '皋兰路',
    desc: '老院落与林荫道交错的安静街区，街角有旧书摊与小茶馆，屋里整洁、静下心看书学手艺最快，只是夜里略显冷清。',
    mods: { clean: 10, know: 15, social: -10 },
  },
  {
    name: '雁滩路',
    desc: '河滩果园改出来的慢节奏生活片区，菜摊果铺便宜实在，夜里清静睡得最沉，就是离老城中心稍远、活儿少些。',
    mods: { energy: 15, food: 5, work: -10 },
  },
  {
    name: '正宁路',
    desc: '兰州最有名的夜市小吃街，牛奶鸡蛋醪糟、烤串与酿皮从傍晚香到半夜，吃喝解闷最痛快，就是油烟重、天天宵夜疏于活动。',
    mods: { food: 15, fun: 10, clean: -10, fit: -5 },
  },
  {
    name: '庆阳路',
    desc: '贯通东方红广场与南关的核心商圈干道，写字楼与商铺密集、接活赚钱和长见识最快，就是节奏紧、一天下来耗神又枯燥。',
    mods: { work: 15, know: 10, energy: -10, fun: -5 },
  },
  {
    name: '甘南路',
    desc: '兰州最有名的酒吧与驻唱街区，入夜霓虹亮起、乐队与桌游馆扎堆，解闷交友最热闹，就是静不下心看书、久坐少锻炼。',
    mods: { fun: 15, social: 10, know: -5, fit: -5 },
  },
  {
    name: '安宁西路',
    desc: '大学城与十里桃乡所在的新街区，林荫大道宽敞干爽、操场和校园氛围好，住着最清爽体面也爱运动，就是离主城商圈远、活儿略少。',
    mods: { clean: 15, fit: 10, work: -5 },
  },
];

export interface TownView {
  id: string;
  name: string;
  origin: string;
  streets: string[];
  streetProfiles: StreetProfile[];
  rules: string[];
  /** 服务器设过没有。false = 现在用的是内置默认。 */
  custom: boolean;
  /**
   * 从哪儿来的。
   *
   * **`builtin` 和 `failed` 必须分开** —— 两个都退成内置数据，但对用户意思完全不同：
   * `builtin` 是「你没配，我在用默认」，不是故障（灰灯）；
   * `failed` 是「你配了但读不到」，是故障（红灯）。
   * 混成一个，面板上就永远看不出「明明配了地址却一直是默认城名」。
   */
  source: 'server' | 'builtin' | 'own' | 'failed';
  /** `failed` 时的一句话原因。给灯上的 hint 用。 */
  problem?: string;
  /** Hub 模式下由城镇返回的附加信息。 */
  notice?: string;
  buffs?: Record<string, number>;
  shipping?: { base_fee?: number; per_extra_qty?: number };
  metaVersion?: number;
  hubMode?: boolean;
}

/**
 * 按 uid（或兜底种子）从本城街道中稳定、均匀地挑选一条。
 * 与服务端 `sight-cf` 使用同一 FNV-1a 算法，避免全员堆到 `streets[0]`。
 */
export function pickTownStreet(streets: readonly string[], seed: string): string {
  const list = streets.map((s) => s.trim()).filter(Boolean);
  if (!list.length) return '';
  const key = seed.trim();
  if (!key) return list[Math.floor(Math.random() * list.length)];
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return list[(h >>> 0) % list.length];
}

/**
 * 内置的那座城。
 *
 * ⚠ **这份和服务端 `cloud/sight-cf/src/worker.js` 的 `TOWN_DEFAULTS` 是同一个东西**，
 * 有意写了两份：服务器没连上时她总得有个地方住，不能因为一个请求超时就说
 * 「你没有家」。两边都改才不漂 —— 只改一边，会出现「面板说兰州、别的鱼说另一个名字」。
 */
export function normStreetMods(raw: unknown): StreetMods {
  const out: StreetMods = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const k of STREET_MOD_KEYS) {
    const n = Math.round(Number((raw as Record<string, unknown>)[k]));
    if (Number.isFinite(n) && n !== 0) {
      out[k] = Math.max(-30, Math.min(30, n));
    }
  }
  return out;
}

export function normStreetProfiles(streets: readonly string[], rawProfiles?: unknown): StreetProfile[] {
  const list = Array.isArray(rawProfiles) && rawProfiles.length ? rawProfiles : streets;
  const out: StreetProfile[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (typeof item === 'string') {
      const name = item.trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      const def = DEFAULT_STREET_PROFILES.find((p) => p.name === name);
      out.push(def
        ? { name: def.name, desc: def.desc, mods: { ...def.mods } }
        : { name, desc: '', mods: {} });
    } else if (item && typeof item === 'object') {
      const o = item as Record<string, unknown>;
      const name = typeof o.name === 'string' ? o.name.trim() : '';
      if (!name || seen.has(name)) continue;
      seen.add(name);
      const hasDesc = Object.prototype.hasOwnProperty.call(o, 'desc');
      const hasMods = o.mods && typeof o.mods === 'object' && !Array.isArray(o.mods);
      const def = DEFAULT_STREET_PROFILES.find((p) => p.name === name);
      const desc = hasDesc ? String(o.desc ?? '').trim() : (def ? def.desc : '');
      const mods = hasMods ? normStreetMods(o.mods) : (def ? { ...def.mods } : {});
      out.push({ name, desc, mods });
    }
  }
  return out;
}

export function findStreetProfile(
  town: Pick<TownView, 'streets' | 'streetProfiles'>,
  street: string,
): StreetProfile | null {
  const name = String(street || '').trim();
  if (!name) return null;
  const hit = town.streetProfiles?.find((p) => p.name === name);
  if (hit) return hit;
  if (town.streets?.includes(name)) {
    const def = DEFAULT_STREET_PROFILES.find((p) => p.name === name);
    return def ? { name: def.name, desc: def.desc, mods: { ...def.mods } } : { name, desc: '', mods: {} };
  }
  return null;
}

export function formatStreetMods(mods?: StreetMods): string {
  if (!mods) return '';
  const parts: string[] = [];
  for (const k of STREET_MOD_KEYS) {
    const v = Number(mods[k] ?? 0);
    if (!Number.isFinite(v) || v === 0) continue;
    parts.push(`${STREET_MOD_LABEL[k]} ${v > 0 ? `+${v}` : v}%`);
  }
  return parts.join(' · ');
}

export const BUILTIN_TOWN: TownView = {
  id: 'lanzhou',
  name: '兰州',
  origin: '黄河自西向东穿城，两岸黄土山梁夹着长长一溜灯火，铁桥横在河面上。'
    + '早上出门沿着河边走两步就能吃碗热面，晚上不管走多远，望见河谷里的灯就知道到家了。',
  streets: DEFAULT_STREET_PROFILES.map((p) => p.name),
  streetProfiles: DEFAULT_STREET_PROFILES.map((p) => ({ name: p.name, desc: p.desc, mods: { ...p.mods } })),
  rules: ['河里的不吃河里的', '货不过夜', '价自己定，别人说贵你就听着', '赊账记在心里，不记在账上'],
  custom: false,
  source: 'builtin',
};

/**
 * 从服务器读本城设定。
 *
 * 三条纪律：
 * 1. **超时要短**（2.5 秒）。她是被宿主调起来的，不能因为一台服务器慢就把她卡住。
 * 2. **失败退内置，不报错、不空着** —— 理由同上。
 * 3. **只在启动和改了配置时读一次**，不进 tick。城名一天不会变两次，
 *    每 60 秒拉一次是白烧对方的额度（方案 §4.17 的额度纪律）。
 */
/**
 * 多址请求：
 * - 只读默认按配置顺序容灾：仅在网络异常、超时或 5xx 时顺移下一个城地址；2xx/4xx 即停止。
 * - 非幂等写操作（单 47：旧城服 /town/buy 无幂等键）必须传 singleAddress=true：固定只发首个地址，
 *   发出后异常/超时/5xx 直接返回 uncertain，绝不自动顺移重发（避免一单扣两次库存）。
 */
async function tryTownFetch(
  townUrl: string | readonly string[],
  suffix: string,
  init: RequestInit = {},
  timeoutMs = 2500,
  opts: { singleAddress?: boolean } = {},
): Promise<{ res: Response | null; lastStatus: number; uncertain?: boolean }> {
  const roots = parseTownUrls(townUrl);
  const targets = opts.singleAddress ? roots.slice(0, 1) : roots;
  let lastStatus = 0;
  for (const raw of targets) {
    const root = raw.replace(/\/+$/, '').replace(/\/town\/info$/, '');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${root}${suffix}`, {
        ...init,
        ...(opts.singleAddress ? { redirect: 'manual' as RequestRedirect } : {}),
        signal: ctrl.signal,
      });
      lastStatus = res.status;
      if (opts.singleAddress && (res.redirected || (res.status >= 300 && res.status < 400))) {
        return { res: null, lastStatus, uncertain: true };
      }
      if (res.status >= 500) {
        if (opts.singleAddress) return { res: null, lastStatus, uncertain: true };
        continue;
      }
      return { res, lastStatus };
    } catch {
      /* 超时或断网：只读继续试下一个备用城地址；非幂等写固定首址并标记未确认 */
      if (opts.singleAddress) return { res: null, lastStatus, uncertain: true };
    } finally {
      clearTimeout(timer);
    }
  }
  return { res: null, lastStatus, ...(opts.singleAddress ? { uncertain: true } : {}) };
}

export async function readTown(
  townUrl: string | readonly string[],
  homeCity = '',
  opts: { timeoutMs?: number } = {},
): Promise<TownView> {
  const roots = parseTownUrls(townUrl);
  const own = String(homeCity || '').trim();

  /*
   * 三条路的优先级（2026-11-15 Mr.Q：「服务器空着就是在用户填的城市，
   * 填了服务器才是服务器的城市」）：
   *
   *   1. 配了服务器 → 服务器说了算（那是「所有人住同一座城」的用法）
   *   2. 没配服务器、但本机填了城名 → **用他填的**（这条以前根本没有）
   *   3. 都没填 → 内置的芦花塘
   *
   * 第 3 条才是「兜底」，不是「默认」—— 一个没配任何东西的人，
   * 不该被塞进一座他没选过的虚构城。
   */
  const ownTown = (): TownView => ({
    id: 'own',
    name: own,
    /* 来历、街名、城规都留空：他没填的东西我不替他编。 */
    origin: '',
    streets: [],
    streetProfiles: [],
    rules: [],
    custom: true,
    source: 'own',
  });

  /*
   * 服务器出问题时退哪：**退他自己填的那座城，不是退芦花塘**。
   * 他填了北京，服务器超时不该让他一觉醒来住回塘里。
   */
  const fallback = (problem: string): TownView => (own
    ? { ...ownTown(), source: 'failed', problem }
    : { ...BUILTIN_TOWN, source: 'failed', problem });

  if (!roots.length) return own ? ownTown() : { ...BUILTIN_TOWN };

  const { res, lastStatus } = await tryTownFetch(
    roots,
    '/town/info',
    { headers: { accept: 'application/json' }, cache: 'no-store' },
    opts.timeoutMs ?? 2500,
  );
  if (!res) {
    return fallback(
      lastStatus > 0
        ? `服务器回了 ${lastStatus}，先按你填的算（可能是那个服务器还是旧版，没有 /town/info）`
        : '连不上那个地址（超时或断网），先按你填的算',
    );
  }
  if (!res.ok) {
    return fallback(
      `服务器回了 ${res.status}，先按你填的算（可能是那个服务器还是旧版，没有 /town/info）`,
    );
  }
  try {
    const j: any = await res.json();
    const rawStreets = Array.isArray(j?.streets) ? j.streets.filter((x: unknown) => typeof x === 'string') as string[] : [];
    const profiles = normStreetProfiles(rawStreets.length ? rawStreets : BUILTIN_TOWN.streets, j?.streetProfiles);
    const streets = profiles.map((p) => p.name);
    const rules = Array.isArray(j?.rules) ? j.rules.filter((x: unknown) => typeof x === 'string') : [];
    return {
      id: typeof j?.town === 'string' && j.town ? j.town : BUILTIN_TOWN.id,
      name: typeof j?.name === 'string' && j.name ? j.name : BUILTIN_TOWN.name,
      origin: typeof j?.origin === 'string' && j.origin ? j.origin : BUILTIN_TOWN.origin,
      streets: streets.length ? streets : BUILTIN_TOWN.streets.slice(),
      streetProfiles: profiles,
      rules: rules.length ? rules : BUILTIN_TOWN.rules.slice(),
      custom: !!j?.custom,
      source: 'server',
    };
  } catch {
    return fallback('连不上那个地址（返回不是 JSON），先按你填的算');
  }
}

/* ------------------------------------------------------------------ */
/* 她那边几点                                                          */
/* ------------------------------------------------------------------ */

export type DayPart = 'dawn' | 'morning' | 'noon' | 'afternoon' | 'evening' | 'night' | 'late';

export const DAYPART_LABEL: Record<DayPart, string> = {
  dawn: '天没亮',
  morning: '早上',
  noon: '中午',
  afternoon: '下午',
  evening: '傍晚',
  night: '夜里',
  late: '深夜',
};

/**
 * 她那边是几点的哪一段。
 *
 * 优先用 journey 的 `worldNow`（那边可能有倍速），没有就用本机时间 ——
 * **但衰减永远用真实时间**，这条边界不能混（见 state.ts 文件头）。
 */
export function dayPart(at: Date): DayPart {
  return dayPartOfHour(at.getHours());
}

/**
 * 小时 → 时段（分界只此一张表）。
 *
 * 导出是给 IPC/1 的 `timePhase` 用的（2026-12-01）：那边只要 day/night/dawn/dusk
 * 四档，但**分界必须跟这里一致**。各写一份的话，会出现「提示词说天刚亮、
 * 发布规则按白天挑模块」—— 这种错不报错，只是照片莫名其妙不对。
 */
export function dayPartOfHour(hour: number): DayPart {
  const h = Number.isFinite(hour) ? ((Math.floor(hour) % 24) + 24) % 24 : 0;
  if (h < 5) return 'late';
  if (h < 7) return 'dawn';
  if (h < 11) return 'morning';
  if (h < 14) return 'noon';
  if (h < 18) return 'afternoon';
  if (h < 20) return 'evening';
  return 'night';
}

/**
 * journey 的「现在」。读不到、旅游没装或已断更就用本机真实时间（单 17 / 项 5）。
 *
 * 鲜活期内（0 < staleSec <= JOURNEY_CLOCK_STALE_SEC）把冻结的 worldNow 按失联时长
 * 顺滑往前推，避免刚关旅游的前几分钟面板时钟卡住；旧快照没有 updatedAt 时
 * staleSec = 0、clockStale = false，行为与旧实现逐位一致。
 */
export function herNow(j: JourneyView, real: Date = new Date()): Date {
  const t = Date.parse(j.worldNow);
  if (!j.installed || j.clockStale || !Number.isFinite(t)) return real;
  if (j.staleSec > 0) return new Date(t + j.staleSec * 1000 * (j.speed || 1));
  return new Date(t);
}

/**
 * 她的当地钟：把 `herNow` 的 UTC 瞬间按 `city.timezone` 求成目的地当地日期/钟点/时段。
 *
 * - 纯函数、走内置 `Intl` 时区库，**不依赖跑测机时区**；
 * - 未装 journey / 断更 / 无有效时区时回退本机真实时间（`herNow` 已处理未装与断更）；
 * - `tzOffsetMin` 是当地相对本机的分钟差（东正西负，如北京主机看 LA = -960），
 *   回退本机时为 0。只用于人读钟点/提示，不改任何物理「本地自然日」记账。
 */
export interface HerLocalMoment {
  dateKey: string;
  hour: number;
  minute: number;
  dayPart: DayPart;
  tzOffsetMin: number;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function hostLocalMoment(at: Date, tzOffsetMin: number): HerLocalMoment {
  const hour = at.getHours();
  const minute = at.getMinutes();
  return {
    dateKey: `${String(at.getFullYear()).padStart(4, '0')}-${pad2(at.getMonth() + 1)}-${pad2(at.getDate())}`,
    hour,
    minute,
    dayPart: dayPartOfHour(hour),
    tzOffsetMin,
  };
}

export function herLocalMoment(j: JourneyView, real: Date = new Date()): HerLocalMoment {
  const at = herNow(j, real);
  const tz = j.installed && !j.clockStale ? (j.cityTz || '').trim() : '';
  const offMin = journeyTzOffsetMin(j, at);
  if (tz) {
    try {
      const dtf = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit',
      });
      const parts = dtf.formatToParts(at);
      const num = (type: string) => Number(parts.find((x) => x.type === type)?.value);
      const year = num('year'); const month = num('month'); const day = num('day');
      const hour = num('hour'); const minute = num('minute');
      if ([year, month, day, hour, minute].every(Number.isFinite)) {
        const h = ((Math.floor(hour) % 24) + 24) % 24;
        const m = ((Math.floor(minute) % 60) + 60) % 60;
        return {
          dateKey: `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`,
          hour: h,
          minute: m,
          dayPart: dayPartOfHour(h),
          tzOffsetMin: offMin,
        };
      }
    } catch {
      /* 老运行环境或非法 tz：回退本机。 */
    }
  }
  return hostLocalMoment(at, tz ? offMin : 0);
}

/**
 * 某个绝对时刻在她的当地钟上的 `HH:MM`（单 28 复验返修 R1）。
 *
 * - 只用于展示层/工具回执的墙钟读数，不改任何业务自然日、账期或重置边界；
 * - journey 未装、断更、无有效 `cityTz` 或非法时区时回退本机时区（旧主机钟行为）；
 * - 纯函数、走内置 `Intl`，不依赖跑测机时区；午夜统一输出 `00:00`（不出现 `24:00`）。
 */
export function herLocalClockOf(j: JourneyView, ms: number): string {
  if (!Number.isFinite(ms)) return '--:--';
  const tz = j.installed && !j.clockStale ? (j.cityTz || '').trim() : '';
  if (tz) {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: tz,
        hourCycle: 'h23',
        hour: '2-digit',
        minute: '2-digit',
      }).formatToParts(new Date(ms));
      const hRaw = Number(parts.find((p) => p.type === 'hour')?.value);
      const mRaw = Number(parts.find((p) => p.type === 'minute')?.value);
      if (Number.isFinite(hRaw) && Number.isFinite(mRaw)) {
        const h = ((Math.floor(hRaw) % 24) + 24) % 24;
        const m = ((Math.floor(mRaw) % 60) + 60) % 60;
        return `${pad2(h)}:${pad2(m)}`;
      }
    } catch {
      /* 老运行环境或非法 tz：回退本机。 */
    }
  }
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 她此刻的当地钟 `HH:MM`（`herNow` 的瞬时交给 `herLocalClockOf`）。 */
export function herLocalClock(j: JourneyView, real: Date = new Date()): string {
  return herLocalClockOf(j, herNow(j, real).getTime());
}

/**
 * 某个 IANA 时区在 `at` 那一刻相对 UTC 的分钟偏移（东八区 = +480）。
 * 用内置 Intl，不引第三方时区表。非法/空时区返回 null（用于区分真正的 UTC+0）。
 */
function tzOffsetStrict(tz: string, at: Date): number | null {
  const name = (tz || '').trim();
  if (!name) return null;
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: name,
      hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    const parts = dtf.formatToParts(at);
    const num = (type: string) => Number(parts.find((x) => x.type === type)?.value);
    const asUtc = Date.UTC(num('year'), num('month') - 1, num('day'), num('hour'), num('minute'), num('second'));
    if (!Number.isFinite(asUtc)) return null;
    return Math.round((asUtc - at.getTime()) / 60_000);
  } catch {
    return null;
  }
}

export function tzOffsetMinutes(tz: string, at: Date = new Date()): number {
  return tzOffsetStrict(tz, at) ?? 0;
}

/**
 * 她的当地钟相对**这台电脑**差多少分钟 —— 离线补睡与显示层「时区差」都按这个。
 *
 * 2026-12-05：她在伦敦（UTC+0）、主人在北京（UTC+8）时，旧实现按北京钟数夜，
 * 把她的下午当深夜补，一夜的判定整体错八小时。
 * 拿不到城市时区（没装 journey / 老快照）就返回 0，与旧行为逐位一致。
 * 注意：伦敦冬令时真实偏移就是 0，不能当成「没时区」；只有解析失败才回退 0。
 */
export function journeyTzOffsetMin(j: JourneyView, at: Date = new Date()): number {
  /* 旅游关了 / 断更：不再锁死海外时区，按本机时区算（单 17 / 项 5）。 */
  if (!j.installed || j.clockStale) return 0;
  const hers = tzOffsetStrict(j.cityTz, at);
  if (hers === null) return 0;
  const here = -at.getTimezoneOffset();
  return hers - here;
}


/** 她和真实时间差多少。倍速一开就必然不一样，提示词里要说得出来。 */
export function clockGapHours(j: JourneyView, real: Date = new Date()): number {
  /* 旅游关了 / 断更：不再报「钟比你慢 XX 小时」（单 17 / 项 5）。 */
  if (!j.installed || j.clockStale) return 0;
  const t = Date.parse(j.worldNow);
  if (!Number.isFinite(t)) return 0;
  return (t - real.getTime()) / 3_600_000;
}

/* ------------------------------------------------------------------ */
/* journey 递过来的花销条子                                             */

/**
 * 旅行扩展递过来的一张「这一笔该从她的账上扣」。
 *
 * ## 为什么要走文件，不让它直接扣
 *
 * `life-state.json` 只有一个写者 —— 本扩展。旅行扩展同时写那个文件的话，
 * 两个进程各自 `rename` 一份 `.tmp`，谁后写谁覆盖，丢的是她的钱。
 * 所以那边只往 `life-spend/<id>.json` 放一张条子，这边读、判重、扣、回执
 * （见 `coopani-world-extension` 的 `references/20-跨扩展联动.md`）。
 */
export type VitalDeltaMap = Partial<Record<'food' | 'energy' | 'clean' | 'fun' | 'social', number>>;

export interface SpendMoodlet {
  text: string;
  kind: 'good' | 'bad';
  hours: number;
}

export interface SpendRequest {
  /** 文件名就是它 —— 坏文件靠这个回一条 `rejected`。 */
  id: string;
  at: string;
  kind?: 'spend' | 'refund';
  ref?: string;
  dateKey?: string;
  refundKey?: string;
  compKey?: string;
  stayKey?: string;
  amount: number;
  note: string;
  /** 单 26：启动 life 侧的读条活动（amount=0），白名单只认 nap/wash。 */
  act?: 'nap' | 'wash';
  vitalsDelta?: VitalDeltaMap;
  fitnessDelta?: number;
  moodlet?: SpendMoodlet;
  invalid?: boolean;
}

/** 条子目录名。和那边写死的那个字符串必须一致，改一处等于断桥。 */
export const SPEND_DIR = 'life-spend';

function parseVitalsDelta(raw: unknown): VitalDeltaMap | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: VitalDeltaMap = {};
  let hasAny = false;
  for (const k of ['food', 'energy', 'clean', 'fun', 'social'] as const) {
    const v = Number((raw as Record<string, unknown>)[k]);
    if (Number.isFinite(v) && v !== 0) {
      out[k] = Math.max(-100, Math.min(100, v));
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}

function parseSpendMoodlet(raw: unknown): SpendMoodlet | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const text = typeof o.text === 'string' ? o.text.trim().slice(0, 80) : '';
  if (!text) return undefined;
  const kind = o.kind === 'bad' ? 'bad' : 'good';
  const hrs = Number(o.hours);
  const hours = Number.isFinite(hrs) && hrs > 0 ? Math.min(24, hrs) : 3;
  return { text, kind, hours };
}

/**
 * 读她名下的条子。**读不出来的一条不吞** —— 用文件名当 id 回 `rejected`，
 * 否则那份文件在那边永远删不掉。
 */
export function readSpendRequests(dataDir: string): SpendRequest[] {
  const dir = join(dataDir, SPEND_DIR);
  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return [];
  }
  const out: SpendRequest[] = [];
  for (const name of names) {
    const id = name.replace(/\.json$/, '');
    try {
      const raw = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      const amount = Math.round(Number(raw?.amount ?? 0));
      const vitalsDelta = parseVitalsDelta(raw?.vitalsDelta);
      const fitnessRaw = Number(raw?.fitnessDelta ?? 0);
      const fitnessDelta = Number.isFinite(fitnessRaw) && fitnessRaw !== 0
        ? Math.max(-20, Math.min(20, fitnessRaw))
        : undefined;
      const moodlet = parseSpendMoodlet(raw?.moodlet);
      const act = raw?.act === 'nap' || raw?.act === 'wash' ? raw.act as 'nap' | 'wash' : undefined;
      const hasEffect = Boolean(vitalsDelta || fitnessDelta || moodlet || act);
      if (!Number.isFinite(amount) || amount < 0 || (amount === 0 && !hasEffect)) {
        /* 读得出来但数不对且没有任何状态效果：标 invalid，调用方按 rejected 回。 */
        out.push({ id, at: '', amount: 0, note: '看不懂这一笔', invalid: true });
        continue;
      }
      out.push({
        id,
        at: typeof raw?.at === 'string' ? raw.at : '',
        ...(raw?.kind === 'refund' ? { kind: 'refund' as const } : {}),
        ...(typeof raw?.ref === 'string' && raw.ref.trim() ? { ref: raw.ref.trim() } : {}),
        ...(typeof raw?.refundKey === 'string' && raw.refundKey.trim() ? { refundKey: raw.refundKey.trim() } : {}),
        ...(typeof raw?.compKey === 'string' && raw.compKey.trim() ? { compKey: raw.compKey.trim() } : {}),
        ...(typeof raw?.stayKey === 'string' && raw.stayKey.trim() ? { stayKey: raw.stayKey.trim() } : {}),
        ...(typeof raw?.dateKey === 'string' && raw.dateKey.trim() ? { dateKey: raw.dateKey.trim().slice(0, 16) } : {}),
        amount,
        note: typeof raw?.note === 'string' ? raw.note.slice(0, 60) : '',
        ...(act ? { act } : {}),
        ...(vitalsDelta ? { vitalsDelta } : {}),
        ...(fitnessDelta ? { fitnessDelta } : {}),
        ...(moodlet ? { moodlet } : {}),
      });
    } catch {
      out.push({ id, at: '', amount: 0, note: '这文件读不出来', invalid: true });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 二期通用账本上报目录：`life-pending/`                                */
/* ------------------------------------------------------------------ */

export const PENDING_DIR = 'life-pending';

export interface PendingRequest {
  id: string;
  /** 条子文件名（含 `.json`）。结算完按它归档 —— 见 `archivePendingRequest`。 */
  file: string;
  source: string;
  kind: string;
  scope?: 'basic_living' | 'travel_souvenir_small' | 'own_only' | 'refund_revert';
  tripId?: string;
  unitPrice?: number;
  refPendingId?: string;
  refPendingIdInvalid?: boolean;
  refundId?: string;
  refundKey?: string;
  compKey?: string;
  stayKey?: string;
  changeVersion?: number;
  nightDateKeys?: string[];
  /** 单 37 返修：票面目标夜价（优先 targetPrice，其次 rollbackSnapshot.targetLodgingValue.price）。 */
  targetPrice?: number;
  /** 单 37 返修：逐夜退款目标/限额（`nightRefunds`/`nightDeltas` 等兼容解析；own/allowance/total 为正数）。 */
  nightTargets?: Record<string, { own?: number; allowance?: number; total?: number }>;
  nightTargetsInvalid?: boolean;
  itemName?: string;
  rollbackRoomTypeId?: string;
  paymentRefs?: Array<{
    invalid?: boolean;
    pendingId?: string;
    id?: string;
    dateKey?: string;
    ownPaid?: number;
    allowancePaid?: number;
    ownRefunded?: number;
    allowanceRefunded?: number;
  }>;
  amount: number;
  earned: number;
  worldHours: number;
  payee: string;
  note: string;
  invalid?: boolean;
}

/**
 * 读各扩展写进 `life-pending/*.json` 的结算条子。
 * 读不出来或数不对的标 `invalid: true`，调用方回 `rejected` 好让对面删文件。
 */
export function readPendingRequests(dataDir: string): Array<PendingRequest | { bank: true; id: string; file: string }> {
  const dir = join(dataDir, PENDING_DIR);
  let names: string[] = [];
  try {
    if (!lstatSync(dir).isDirectory()) return [];
    names = readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return [];
  }
  const out: ReturnType<typeof readPendingRequests> = [];
  for (const name of names) {
    const fallbackId = name.replace(/\.json$/, '');
    try {
      // 不能让旅途的兜底 ID、数值强转或四舍五入替银行原票背书。破损票也不能进入拒绝归档。
      if (/^wdr-/i.test(name) && !lstatSync(join(dir, name)).isFile()) throw new Error('not a regular ticket');
      const raw = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      const id = typeof raw?.id === 'string' && raw.id.trim() ? raw.id.trim() : fallbackId;
      if (/^wdr-/i.test(name) || /^wdr-/i.test(id) || String(raw?.kind).trim() === 'bank_withdraw'
        || String(raw?.source).trim() === 'fish-bank') {
        out.push({ bank: true, id, file: name });
        continue;
      }
      const amount = Math.round(Number(raw?.amount ?? 0) * 100) / 100;
      const earned = Math.round(Number(raw?.earned ?? 0) * 100) / 100;
      const worldHours = Math.max(0, Number(raw?.worldHours ?? 0));
      const kind = typeof raw?.kind === 'string' && raw.kind.trim() ? raw.kind.trim() : '';
      const isRefund = kind === 'travel_refund';
      if (!Number.isFinite(amount) || amount < 0 || !Number.isFinite(earned) || earned < 0 || (!isRefund && amount === 0 && earned === 0) || (isRefund && amount <= 0)) {
        out.push({ id, file: name, source: 'unknown', kind: 'invalid', amount: 0, earned: 0, worldHours: 0, payee: '', note: '数不对', invalid: true });
        continue;
      }
      const validScope = raw?.scope === 'basic_living' || raw?.scope === 'travel_souvenir_small' || raw?.scope === 'own_only' || raw?.scope === 'refund_revert'
        ? raw.scope
        : undefined;
      const parsePaymentRef = (x: any): Record<string, unknown> => {
        if (!x || typeof x !== 'object' || Array.isArray(x)) return { invalid: true };
        const out: Record<string, unknown> = {};
        let invalid = false;
        for (const k of ['pendingId', 'id'] as const) {
          if (!Object.prototype.hasOwnProperty.call(x, k) || x[k] === undefined) continue;
          if (typeof x[k] !== 'string' || !x[k].trim() || /[\u0000-\u001f\u007f]/.test(x[k])) {
            invalid = true;
            continue;
          }
          out[k] = x[k].trim();
        }
        if (Object.prototype.hasOwnProperty.call(x, 'dateKey') && x.dateKey !== undefined && x.dateKey !== null) {
          if (typeof x.dateKey !== 'string') invalid = true;
          else if (x.dateKey.trim()) out.dateKey = x.dateKey.trim();
        }
        for (const k of ['ownPaid', 'allowancePaid', 'ownRefunded', 'allowanceRefunded'] as const) {
          if (!Object.prototype.hasOwnProperty.call(x, k) || x[k] === undefined || x[k] === null) continue;
          if (typeof x[k] !== 'number' || !Number.isFinite(x[k])) { invalid = true; continue; }
          out[k] = Math.round(x[k] * 100) / 100;
        }
        return invalid ? { invalid: true } : out;
      };
      const paymentRefs = raw?.paymentRefs === undefined || raw?.paymentRefs === null
        ? undefined
        : (Array.isArray(raw.paymentRefs)
          ? raw.paymentRefs.map((x: unknown) => parsePaymentRef(x))
          : [{ invalid: true }]);
      const nightDateKeys = Array.isArray(raw?.nightDateKeys)
        ? Array.from(new Set<string>(
            raw.nightDateKeys
              .filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0)
              .map((x: string) => x.trim().slice(0, 16)),
          )).slice(0, 60)
        : undefined;
      const changeVersionRaw = Number(raw?.changeVersion);
      const parseOptionalMoney = (v: unknown): number | undefined => {
        if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
        return Math.round(v * 100) / 100;
      };
      const rollbackSnap = raw?.rollbackSnapshot && typeof raw.rollbackSnapshot === 'object' && !Array.isArray(raw.rollbackSnapshot)
        ? raw.rollbackSnapshot as Record<string, unknown>
        : null;
      const targetLodgingValue = rollbackSnap?.targetLodgingValue && typeof rollbackSnap.targetLodgingValue === 'object'
        ? rollbackSnap.targetLodgingValue as Record<string, unknown>
        : null;
      const targetPrice = parseOptionalMoney(raw?.targetPrice)
        ?? parseOptionalMoney(raw?.targetLodgingPrice)
        ?? parseOptionalMoney(targetLodgingValue?.price)
        ?? parseOptionalMoney(rollbackSnap?.targetPrice);
      let nightTargets: Record<string, { own?: number; allowance?: number; total?: number }> | undefined;
      let nightTargetsInvalid = false;
      {
        const probes: Array<{ value: unknown; signedDelta: boolean }> = [
          { value: raw?.nightRefunds, signedDelta: false },
          { value: raw?.nightTargets, signedDelta: false },
          { value: raw?.nightRefundTargets, signedDelta: false },
          { value: raw?.nightDeltas, signedDelta: true },
          { value: rollbackSnap?.nightRefunds, signedDelta: false },
          { value: rollbackSnap?.nightTargets, signedDelta: false },
          { value: rollbackSnap?.nightDeltas, signedDelta: true },
        ];
        const found = probes.find((p) => p.value !== undefined);
        if (found) {
          const rawMap = found.value;
          if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) {
            nightTargetsInvalid = true;
          } else {
            const parsed: Record<string, { own?: number; allowance?: number; total?: number }> = {};
            for (const [dk, val] of Object.entries(rawMap as Record<string, unknown>)) {
              const key = typeof dk === 'string' ? dk.trim().slice(0, 16) : '';
              if (!key) { nightTargetsInvalid = true; continue; }
              const numFrom = (v: unknown, allowSigned: boolean): number | undefined | null => {
                if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
                if (v < 0) return allowSigned ? Math.abs(v) : null;
                return Math.round(v * 100) / 100;
              };
              if (typeof val === 'number') {
                const total = numFrom(val, found.signedDelta);
                if (total === undefined || total === null) { nightTargetsInvalid = true; continue; }
                parsed[key] = { total };
                continue;
              }
              if (!val || typeof val !== 'object' || Array.isArray(val)) { nightTargetsInvalid = true; continue; }
              const o = val as Record<string, unknown>;
              const ownRaw = o.own ?? o.ownBack ?? o.ownRefunded ?? o.ownDelta;
              const allowRaw = o.allowance ?? o.allowBack ?? o.allowanceRefunded ?? o.allowanceDelta;
              const totalRaw = o.total ?? o.refund ?? o.amount ?? o.totalRefund ?? o.delta;
              const ownSigned = o.own === undefined && o.ownBack === undefined && o.ownRefunded === undefined && o.ownDelta !== undefined;
              const allowSigned = o.allowance === undefined && o.allowBack === undefined && o.allowanceRefunded === undefined && o.allowanceDelta !== undefined;
              const totalSigned = o.total === undefined && o.refund === undefined && o.amount === undefined && o.totalRefund === undefined && o.delta !== undefined;
              const own = numFrom(ownRaw, ownSigned);
              const allowance = numFrom(allowRaw, allowSigned);
              const totalNum = numFrom(totalRaw, totalSigned || found.signedDelta);
              if (own === null || allowance === null || totalNum === null) { nightTargetsInvalid = true; continue; }
              if (own === undefined && allowance === undefined && totalNum === undefined) { nightTargetsInvalid = true; continue; }
              parsed[key] = {
                ...(own !== undefined ? { own } : {}),
                ...(allowance !== undefined ? { allowance } : {}),
                ...(totalNum !== undefined ? { total: totalNum } : {}),
              };
            }
            if (Object.keys(parsed).length > 0) nightTargets = parsed;
            else nightTargetsInvalid = true;
          }
        }
      }
      const hasRefPendingProp = Boolean(raw && typeof raw === 'object' && Object.prototype.hasOwnProperty.call(raw, 'refPendingId') && raw.refPendingId !== undefined);
      let parsedRefPendingId: string | undefined;
      let refPendingIdInvalid = false;
      if (hasRefPendingProp && raw && typeof raw === 'object') {
        if (typeof raw.refPendingId !== 'string' || !raw.refPendingId.trim()) refPendingIdInvalid = true;
        else parsedRefPendingId = raw.refPendingId.trim();
      }
      out.push({
        id,
        file: name,
        source: typeof raw?.source === 'string' && raw.source.trim() ? raw.source.trim() : '',
        kind,
        ...(validScope ? { scope: validScope } : {}),
        ...(typeof raw?.tripId === 'string' && raw.tripId ? { tripId: raw.tripId } : {}),
        ...(Number.isFinite(Number(raw?.unitPrice)) ? { unitPrice: Math.round(Number(raw.unitPrice) * 100) / 100 } : {}),
        ...(parsedRefPendingId ? { refPendingId: parsedRefPendingId } : {}),
        ...(refPendingIdInvalid ? { refPendingIdInvalid: true } : {}),
        ...(typeof raw?.refundId === 'string' && raw.refundId.trim() ? { refundId: raw.refundId.trim() } : {}),
        ...(typeof raw?.refundKey === 'string' && raw.refundKey.trim() ? { refundKey: raw.refundKey.trim() } : {}),
        ...(typeof raw?.compKey === 'string' && raw.compKey.trim() ? { compKey: raw.compKey.trim() } : {}),
        ...(typeof raw?.stayKey === 'string' && raw.stayKey.trim() ? { stayKey: raw.stayKey.trim() } : {}),
        ...(Number.isFinite(changeVersionRaw) ? { changeVersion: changeVersionRaw } : {}),
        ...(nightDateKeys && nightDateKeys.length ? { nightDateKeys } : {}),
        ...(targetPrice !== undefined ? { targetPrice } : {}),
        ...(nightTargets ? { nightTargets } : {}),
        ...(nightTargetsInvalid ? { nightTargetsInvalid: true } : {}),
        ...(typeof raw?.itemName === 'string' && raw.itemName ? { itemName: raw.itemName } : {}),
        ...(typeof raw?.rollbackRoomTypeId === 'string' && raw.rollbackRoomTypeId ? { rollbackRoomTypeId: raw.rollbackRoomTypeId } : {}),
        ...(paymentRefs && paymentRefs.length ? { paymentRefs } : {}),
        amount,
        earned,
        worldHours: Number.isFinite(worldHours) ? worldHours : 0,
        payee: typeof raw?.payee === 'string' ? raw.payee.slice(0, 40) : '',
        note: typeof raw?.note === 'string' ? raw.note.slice(0, 60) : '',
      });
    } catch {
      if (/^wdr-/i.test(name)) out.push({ bank: true, id: fallbackId, file: name });
      else out.push({ id: fallbackId, file: name, source: 'unknown', kind: 'invalid', amount: 0, earned: 0, worldHours: 0, payee: '', note: '这文件读不出来', invalid: true });
    }
  }
  return out;
}

export function archivePendingRequest(dataDir: string, file: string): void {
  if (!file || file.includes('/') || file.includes('\\')) return;
  try {
    const dir = join(dataDir, PENDING_DIR);
    mkdirSync(join(dir, 'done'), { recursive: true });
    renameSync(join(dir, file), join(dir, 'done', file));
  } catch { /* 归档失败不挡这一跳：判重表还在，下次再试 */ }
}

/** 结算失败（如余额不足、非法退款）把条子挪进 `life-pending/failed/` 并写入失败原因供发送方回滚。 */
export function archivePendingFailed(
  dataDir: string,
  file: string,
  reason: string,
  meta?: Record<string, unknown>,
): void {
  if (!file || file.includes('/') || file.includes('\\')) return;
  try {
    const dir = join(dataDir, PENDING_DIR);
    const failedDir = join(dir, 'failed');
    mkdirSync(failedDir, { recursive: true });
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    } catch { payload = { id: file.replace(/\.json$/, '') }; }
    const next = { ...payload, ...(meta ?? {}), failedReason: reason, failedAt: new Date().toISOString() };
    writeFileSync(join(failedDir, file), `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    unlinkSync(join(dir, file));
  } catch { /* ignore */ }
}

/* ------------------------------------------------------------------ */
/* 三期 L2 市集买方半场 + 街口黑板报 + 住户入册                        */
/* ------------------------------------------------------------------ */

export type StallEffectKey = 'food' | 'energy' | 'clean' | 'fun' | 'social' | 'knowledge' | 'fitness';
export type StallEffects = Partial<Record<StallEffectKey, number>>;

export const STALL_EFFECT_LABEL: Record<StallEffectKey, string> = {
  food: '饱腹',
  energy: '精力',
  clean: '清洁',
  fun: '娱乐',
  social: '社交',
  knowledge: '见识',
  fitness: '体质',
};

export const STALL_EFFECT_SHORT: Record<StallEffectKey, string> = {
  food: '饱',
  energy: '精',
  clean: '洁',
  fun: '娱',
  social: '社',
  knowledge: '识',
  fitness: '体',
};

export const STALL_EFFECT_LIMITS: Record<StallEffectKey, { max: number; weight: number; step: number }> = {
  food: { max: 80, weight: 1, step: 1 },
  energy: { max: 80, weight: 1, step: 1 },
  clean: { max: 80, weight: 1, step: 1 },
  fun: { max: 80, weight: 1, step: 1 },
  social: { max: 80, weight: 1, step: 1 },
  knowledge: { max: 10, weight: 20, step: 0.1 },
  fitness: { max: 5, weight: 40, step: 0.05 },
};

export function stallEffectBudget(price: number): number {
  const p = Math.max(1, Math.min(999, Math.round(Number(price) || 1)));
  if (p <= 150) return p * 2;
  return Math.min(450, 300 + Math.round(Math.sqrt(p - 150) * 10));
}

function quantizeEffect(val: number, step: number, mode: 'round' | 'floor' = 'round'): number {
  if (!Number.isFinite(val) || val <= 0) return 0;
  const units = mode === 'floor'
    ? Math.floor((val + 1e-9) / step)
    : Math.round(val / step);
  return Math.round(units * step * 100) / 100;
}

export function normStallEffects(raw: unknown, price = 15): StallEffects | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const picked: StallEffects = {};
  const origCost: Partial<Record<StallEffectKey, number>> = {};
  let totalCost = 0;
  for (const [k, rule] of Object.entries(STALL_EFFECT_LIMITS) as [StallEffectKey, { max: number; weight: number; step: number }][]) {
    const rawVal = k === 'knowledge' ? (src.knowledge ?? src.know ?? 0) : (src[k] ?? 0);
    const v = quantizeEffect(Number(rawVal), rule.step, 'round');
    if (v <= 0) continue;
    const clamped = Math.min(rule.max, v);
    picked[k] = clamped;
    const c = clamped * rule.weight;
    origCost[k] = c;
    totalCost += c;
  }
  const keys = Object.keys(picked) as StallEffectKey[];
  if (!keys.length) return undefined;
  const budget = stallEffectBudget(price);
  if (totalCost > budget + 1e-6) {
    const ratio = budget / totalCost;
    let remain = budget;
    for (const k of keys) {
      const rule = STALL_EFFECT_LIMITS[k];
      const scaled = Math.min(rule.max, quantizeEffect((picked[k] ?? 0) * ratio, rule.step, 'floor'));
      const maxAfford = quantizeEffect((remain + 1e-9) / rule.weight, rule.step, 'floor');
      const finalVal = Math.max(0, Math.min(scaled, maxAfford));
      if (finalVal > 0) {
        picked[k] = finalVal;
        remain = Math.max(0, Math.round((remain - finalVal * rule.weight) * 100) / 100);
      } else {
        delete picked[k];
      }
    }
    if (!Object.keys(picked).length && remain > 0) {
      const byPriority = [...keys].sort((a, b) => (origCost[b] ?? 0) - (origCost[a] ?? 0));
      for (const k of byPriority) {
        const rule = STALL_EFFECT_LIMITS[k];
        if (remain + 1e-9 >= rule.step * rule.weight) {
          const finalVal = Math.min(rule.max, quantizeEffect((remain + 1e-9) / rule.weight, rule.step, 'floor'));
          if (finalVal > 0) {
            picked[k] = finalVal;
            break;
          }
        }
      }
    }
  }
  return Object.keys(picked).length ? picked : undefined;
}

const NON_EDIBLE_STALL_CATEGORIES = new Set<StallCategory>(['craft', 'photo', 'writing', 'music_media', 'art_print']);

export function isNonEdibleStallCategory(category?: StallCategory | null): boolean {
  return Boolean(category && NON_EDIBLE_STALL_CATEGORIES.has(category));
}

export function defaultStallEffects(price: number, category?: StallCategory | null): StallEffects {
  const b = stallEffectBudget(price);
  if (isNonEdibleStallCategory(category)) {
    const fun = Math.min(40, Math.max(1, Math.round(b * 0.45)));
    const rem1 = Math.max(0, b - fun);
    const social = Math.min(25, rem1);
    const rem2 = Math.max(0, rem1 - social);
    const knowledge = Math.min(2, quantizeEffect(rem2 / 20, 0.1, 'floor'));
    const out: StallEffects = { fun };
    if (social > 0) out.social = social;
    if (knowledge > 0) out.knowledge = knowledge;
    return out;
  }
  const food = Math.min(80, Math.max(1, Math.round(b * 0.7)));
  const r1 = Math.max(0, b - food);
  const fun = Math.min(60, r1);
  const r2 = Math.max(0, r1 - fun);
  const energy = Math.min(60, r2);
  const r3 = Math.max(0, r2 - energy);
  const social = Math.min(60, r3);
  const out: StallEffects = { food };
  if (fun > 0) out.fun = fun;
  if (energy > 0) out.energy = energy;
  if (social > 0) out.social = social;
  return out;
}

export function resolveStallEffects(effects: StallEffects | undefined | null, price: number, category?: StallCategory | null): StallEffects {
  return normStallEffects(effects, price) ?? defaultStallEffects(price, category);
}

export function formatStallEffects(effects?: StallEffects | null, opts: { compact?: boolean } = {}): string {
  if (!effects) return '';
  const labels = opts.compact ? STALL_EFFECT_SHORT : STALL_EFFECT_LABEL;
  const sep = opts.compact ? ' ' : '/';
  const parts: string[] = [];
  for (const k of Object.keys(STALL_EFFECT_LIMITS) as StallEffectKey[]) {
    const raw = Number(effects[k] ?? 0);
    if (!Number.isFinite(raw) || raw <= 0) continue;
    const v = Number(raw.toFixed(2));
    if (v > 0) parts.push(`${labels[k]}+${v}`);
  }
  return parts.join(sep);
}

export interface TownStall {
  createdAt?: string;
  quality?: import('./town-life.ts').OutputQualityId;
  payCurrency?: 'whale' | 'legacy';
  id: string;
  seller: string;
  kind?: 'goods' | 'errand';
  item: string;
  price: number;
  stock: number;
  freshVeg?: boolean;
  category?: StallCategory;
  note?: string;
  effects?: StallEffects;
  townId?: string;
  townName?: string;
  sellerPetId?: string;
  isMine?: boolean;
  isCrossTown?: boolean;
  estimatedShippingFee?: number;
  isSpecialty?: boolean;
  itemCode?: string;
  customTitle?: string;
  catalogId?: string;
  estMinutes?: number;
  errandKind?: string;
  expiresAt?: string;
  /** 命中工坊配方时附带的真实 Buff/自用摘要，供面板与提示直接透传。 */
  workbenchEffectText?: string;
  isWorkbenchItem?: boolean;
}

export interface TownDeal {
  payCurrency?: 'whale' | 'legacy';
  sellerNetAmount?: number;
  id: string;
  stallId: string;
  item: string;
  qty: number;
  buyerPet: string;
  note?: string;
  seen: boolean;
  at: string;
  unitPrice?: number;
  isCrossTown?: boolean;
  shippingFee?: number;
  buyerTotal?: number;
  sellerTownId?: string;
  buyerTownId?: string;
  orderId?: string;
}

/**
 * 读取本机 `dataDir/journey-meet-uid.txt` 或兼容 `meet-uid.txt`；若只装了 life 未装 journey，则自动生成并复用本机 `dataDir/life-town-uid.txt`
 * （绝不进云盘备份，防止双机同 id 串档案）。
 */
export function readMeetUid(dataDir: string): string {
  if (!dataDir) return '';
  for (const name of ['journey-meet-uid.txt', 'meet-uid.txt', 'life-town-uid.txt']) {
    try {
      const raw = readFileSync(join(dataDir, name), 'utf8').trim();
      if (/^[a-f0-9]{20,64}$/i.test(raw)) return raw;
    } catch { /* 继续找或生成 */ }
  }
  const gen = randomBytes(16).toString('hex');
  try {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(dataDir, 'life-town-uid.txt'), `${gen}\n`, 'utf8');
  } catch { /* 目录不可写也返回临时 32 位 hex，确保协议合法 */ }
  return gen;
}

export async function joinTown(
  townUrl: string | readonly string[],
  payload: { uid: string; pet: string; street: string },
  opts: { timeoutMs?: number } = {},
): Promise<{ ok: boolean; town?: string; street?: string; reason?: string; status?: number }> {
  const roots = parseTownUrls(townUrl);
  if (!roots.length || !payload.uid) return { ok: false, reason: '缺少地址或 uid' };
  const { res } = await tryTownFetch(
    roots,
    '/town/join',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(payload),
    },
    opts.timeoutMs ?? 2500,
  );
  if (!res) return { ok: false, reason: '城服务器连不上' };
  try {
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok || !j?.ok) return { ok: false, status: res.status, reason: typeof j?.error === 'string' ? j.error : `入册失败 ${res.status}` };
    return {
      ok: true,
      status: res.status,
      town: typeof j.town === 'string' ? j.town : undefined,
      street: typeof j.street === 'string' ? j.street : undefined,
    };
  } catch {
    return { ok: false, status: res.status, reason: '城服务器响应异常' };
  }
}

export async function fetchTownStalls(
  townUrl: string | readonly string[],
  opts: { timeoutMs?: number } = {},
): Promise<{ ok: boolean; stalls: TownStall[]; bulletin: string[] }> {
  const roots = parseTownUrls(townUrl);
  if (!roots.length) return { ok: false, stalls: [], bulletin: [] };
  const { res } = await tryTownFetch(
    roots,
    '/town/stalls?include_errands=1',
    { headers: { accept: 'application/json' } },
    opts.timeoutMs ?? 8000,
  );
  if (!res || !res.ok) return { ok: false, stalls: [], bulletin: [] };
  try {
    const j: any = await res.json();
    const list = Array.isArray(j?.stalls) ? j.stalls : [];
    const validCatalogPrice = (v: unknown): v is number => {
      if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return false;
      const cents = v * 100;
      return Number.isFinite(cents) && Math.abs(cents - Math.round(cents)) <= 1e-6 && Math.round(cents) > 0;
    };
    const stalls: TownStall[] = list
      .filter((x: any) => x && typeof x.id === 'string' && typeof x.item === 'string' && validCatalogPrice(x.price) && Number(x.stock) > 0)
      .map((x: any) => {
        const price = Math.round(x.price * 100) / 100;
        const effects = normStallEffects(x.effects, price);
        const rawCat = typeof x.category === 'string' ? x.category : '';
        const category = rawCat in STALL_CATEGORY_LABEL ? (rawCat as StallCategory) : undefined;
        return {
          id: String(x.id),
          seller: typeof x.seller === 'string' ? x.seller : '街坊',
          kind: x.kind === 'errand' ? 'errand' : 'goods',
          item: String(x.item),
          price,
          stock: Math.round(Number(x.stock)),
          freshVeg: Boolean(x.freshVeg),
          ...(category ? { category } : {}),
          ...(typeof x.note === 'string' && x.note ? { note: x.note } : {}),
          ...(effects ? { effects } : {}),
        };
      });
    const bulletin = Array.isArray(j?.bulletin)
      ? j.bulletin.filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0)
      : [];
    return { ok: true, stalls, bulletin };
  } catch {
    return { ok: false, stalls: [], bulletin: [] };
  }
}

/**
 * 旧城服 /town/buy 无幂等键：
 * - 固定首个配置地址；redirect: manual，任何 3xx/重定向都视为 uncertain；
 * - 超时/AbortController 覆盖到响应体读取完成（不因只收到头就撤 timeout）；
 * - 仅白名单明确保证未成交的拒绝码/旧服短语（sold_out/out_of_stock/shop_closed 等）才解除待核对；
 *   PROCESSING/timeout/unknown/pending/坏 JSON/缺字段/矛盾状态一律 uncertain 保留挂单；
 * - 成功回执必须是原生有限正数价格（至多两位小数，按分精确比较）、商品/金额/摊位标识全一致。
 */
const TOWN_BUY_REJECT_REASONS = new Set<string>([
  'pair limit', 'pairlimit',
  'sold out', 'soldout',
  'out of stock', 'outofstock', 'insufficient stock',
  'own stall', 'ownstall',
  'not found', 'notfound',
  'shop closed', 'stall closed',
  'listing expired', 'stall expired', 'expired',
  'invalid stall', 'invalid listing',
  'stall not found', 'listing not found', 'shop not found',
  'item not found', 'product not found',
  'failed', 'rejected', 'declined', 'cancelled', 'canceled',
]);
/* 已知数字拒绝码白名单：必须与 HTTP 状态一致且带明确未成交文本，才可解除待核对。 */
const TOWN_BUY_REJECT_NUMERIC_CODES = new Set<number>([400, 403, 404, 409, 410, 422, 429]);
const TOWN_BUY_ALLOWED_SUCCESS_CODES = new Set<string>([
  'ok', 'success', 'succeeded', 'completed', 'complete', 'done', 'created', 'accepted', 'paid', 'fulfilled',
]);
const TOWN_BUY_ALLOWED_SUCCESS_STATUS = new Set<string>([
  'ok', 'success', 'succeeded', 'completed', 'complete', 'done', 'created', 'accepted', 'confirmed', 'settled',
  'paid', 'fulfilled', 'delivered', 'captured',
]);
/* 拒绝语义中不得出现的肯定成交/已扣款/处理中/结果未知/超时/含混文本（正向结构白名单之外的额外防线）。 */
const TOWN_BUY_CONTRADICTION_RE = /\b(?:fulfilled?|already|received?|accepted?|payment|paid|charged|deducted|debited|completed?|succeeded|confirmed|settled|captured|shipped|delivered|processed|processing|pending|in[\s_-]*progress|timeout|timed[\s_-]*out|unknown|uncertain|unconfirmed|retry|retryable|maybe|perhaps|not[\s_-]*yet|unavailable)\b|成交|已扣|扣款|已付款|已支付|已收款|已受理|已接受|已确认|已处理|已完成|成功|处理中|待处理|排队|结果未知|未知|超时|可能|重试|稍后|待核对|不确定|未确认|已出库|已发货/i;
/* 成功包冲突扫描（递归）：拒绝/失败/处理中/未知/超时等语义或矛盾状态。 */
const TOWN_BUY_SUCCESS_CONFLICT_RE = /\b(?:error|failed?|failure|reject(?:ed)?|declin(?:ed)?|cancel(?:led|ed)?|den(?:y|ied)|invalid|sold[\s_-]*out|out[\s_-]*of[\s_-]*stock|not[\s_-]*found|closed|expired|processing|pending|in[\s_-]*progress|timeout|timed[\s_-]*out|unknown|uncertain|unconfirmed|retry|retryable|maybe|perhaps|not[\s_-]*yet|unavailable)\b|待核对|处理中|待处理|未知|超时|不确定|未确认|失败|拒绝|取消|售罄|卖光|打烊|收摊|过期/i;
const TOWN_BUY_ID_KEYS = new Set<string>(['stallId', 'stall_id', 'itemId', 'item_id']);
const TOWN_BUY_EFFECT_KEYS = new Set<string>(['food', 'energy', 'clean', 'fun', 'social', 'knowledge', 'fitness']);
const canonTownBuyReason = (v: unknown): string =>
  String(v ?? '').trim().toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');
const canonKey = (k: string): string => k.toLowerCase().replace(/[-_]/g, '');
const isExactCents = (v: unknown): v is number => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return false;
  const cents = v * 100;
  return Number.isFinite(cents) && Math.abs(cents - Math.round(cents)) <= 1e-6 && Math.round(cents) > 0;
};

/** 四个身份别名只要出现（非 undefined）即必须是原生字符串且等于请求 stallId；递归检查嵌套对象/数组。 */
function townBuyIdentityMismatch(obj: any, stallId: string): boolean {
  const expected = String(stallId).trim();
  const seen = new Set<unknown>();
  const visit = (v: any, depth: number): boolean => {
    if (!v || typeof v !== 'object') return false;
    if (depth > 10) return true;
    if (seen.has(v)) return false;
    seen.add(v);
    if (Array.isArray(v)) return v.some((x) => visit(x, depth + 1));
    for (const [k, val] of Object.entries(v)) {
      if (TOWN_BUY_ID_KEYS.has(k)) {
        if (val !== undefined) {
          if (typeof val !== 'string' || val.trim() !== expected) return true;
        }
      } else if (val && typeof val === 'object') {
        if (visit(val, depth + 1)) return true;
      }
    }
    return false;
  };
  return visit(obj, 0);
}

/** 身份容器（成功/拒绝中的 data 等）：仅允许递归的身份别名对象/数组，且值均等于请求 stallId。 */
function townBuyIdentityContainerOk(v: any, stallId: string, depth = 0): boolean {
  const expected = String(stallId).trim();
  if (depth > 6) return false;
  if (Array.isArray(v)) return v.every((x) => townBuyIdentityContainerOk(x, stallId, depth + 1));
  if (!v || typeof v !== 'object') return false;
  let keys = 0;
  for (const [k, val] of Object.entries(v)) {
    if (!TOWN_BUY_ID_KEYS.has(k)) return false;
    keys += 1;
    if (val !== undefined && (typeof val !== 'string' || val.trim() !== expected)) return false;
  }
  return keys > 0;
}

/**
 * 拒绝载荷正向白名单校验（递归）：
 * - 仅允许已知 rejection 字段（ok/success:false、error、code/errorCode、message/msg/errorMessage/note/detail/reason/description、
 *   status/state、身份别名、data/order/result 身份容器/已知拒绝文本）及其合法类型/取值；
 * - 未知字段、额外嵌套对象/数组、null、布尔真值、未知数值、身份不符、成交/已扣/处理中等语义一律失败；
 * - 数字 code/status 仅允许已知集合且必须与 HTTP 状态一致，并要求至少一条明确未成交文本；
 * - 字符串码/消息全部必须整词命中拒绝白名单且不含相反/含混语义。
 */
function townBuyRejectionOf(obj: any, stallId: string, httpStatus: number): { reject: boolean; rawErr: string; rawMsg: string } {
  let bad = false;
  let evidence = false;
  let textEvidence = 0;
  let numericCodeSeen = false;
  let firstCode = '';
  let firstMsg = '';
  const expectedId = String(stallId).trim();
  const messageString = (v: unknown): boolean => {
    if (typeof v !== 'string') return false;
    const t = v.trim();
    if (!t) return false;
    if (TOWN_BUY_CONTRADICTION_RE.test(t)) return false;
    return TOWN_BUY_REJECT_REASONS.has(canonTownBuyReason(t));
  };
  const codeLeaf = (val: unknown): void => {
    if (typeof val === 'number') {
      if (!Number.isFinite(val) || !TOWN_BUY_REJECT_NUMERIC_CODES.has(val) || val !== httpStatus) { bad = true; return; }
      numericCodeSeen = true;
      evidence = true;
      if (!firstCode) firstCode = String(val);
      return;
    }
    if (typeof val === 'string') {
      const t = val.trim();
      if (!t || TOWN_BUY_CONTRADICTION_RE.test(t) || !TOWN_BUY_REJECT_REASONS.has(canonTownBuyReason(t))) { bad = true; return; }
      evidence = true;
      if (!firstCode) firstCode = t;
      return;
    }
    bad = true;
  };
  const validateArray = (arr: any[], depth: number): void => {
    if (depth > 6) { bad = true; return; }
    for (const item of arr) {
      if (item === null || item === undefined) { bad = true; continue; }
      if (typeof item === 'string') {
        if (messageString(item)) { evidence = true; textEvidence += 1; if (!firstMsg) firstMsg = item.trim(); }
        else bad = true;
        continue;
      }
      if (typeof item !== 'object' || Array.isArray(item)) { bad = true; continue; }
      validateObject(item, depth + 1);
    }
  };
  const validateObject = (o: any, depth: number): void => {
    if (depth > 6 || !o || typeof o !== 'object' || Array.isArray(o)) { bad = true; return; }
    for (const [k, val] of Object.entries(o)) {
      const ck = canonKey(k);
      if (ck === 'ok' || ck === 'success') {
        if (val !== false) bad = true;
        continue;
      }
      if (ck === 'error') {
        if (typeof val === 'string') {
          if (messageString(val)) { evidence = true; textEvidence += 1; if (!firstCode) firstCode = val.trim(); }
          else bad = true;
          continue;
        }
        if (val && typeof val === 'object' && !Array.isArray(val)) { validateObject(val, depth + 1); continue; }
        bad = true;
        continue;
      }
      if (ck === 'code' || ck === 'errorcode') {
        codeLeaf(val);
        continue;
      }
      if (ck === 'message' || ck === 'msg' || ck === 'errormessage' || ck === 'note' || ck === 'detail' || ck === 'details' || ck === 'reason' || ck === 'description' || ck === 'text') {
        if (messageString(val)) { evidence = true; textEvidence += 1; if (!firstMsg) firstMsg = String(val).trim(); }
        else bad = true;
        continue;
      }
      if (ck === 'status' || ck === 'state') {
        codeLeaf(val);
        continue;
      }
      if (ck === 'stallid' || ck === 'itemid') {
        if (val !== undefined) {
          if (typeof val !== 'string' || val.trim() !== expectedId) bad = true;
        }
        continue;
      }
      if (ck === 'data' || ck === 'order') {
        if (Array.isArray(val)) { validateArray(val, depth + 1); continue; }
        if (val && typeof val === 'object') { validateObject(val, depth + 1); continue; }
        bad = true;
        continue;
      }
      if (ck === 'result') {
        if (typeof val === 'string') {
          if (messageString(val)) { evidence = true; textEvidence += 1; if (!firstMsg) firstMsg = val.trim(); }
          else bad = true;
          continue;
        }
        if (Array.isArray(val)) { validateArray(val, depth + 1); continue; }
        if (val && typeof val === 'object') { validateObject(val, depth + 1); continue; }
        bad = true;
        continue;
      }
      /* 未识别字段（如 extra/data 内成交字段等）一律不得作为明确拒绝依据。 */
      bad = true;
    }
  };
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { reject: false, rawErr: '', rawMsg: '' };
  validateObject(obj, 0);
  if (bad || !evidence || (numericCodeSeen && textEvidence === 0)) return { reject: false, rawErr: firstCode, rawMsg: firstMsg };
  return { reject: true, rawErr: firstCode, rawMsg: firstMsg };
}

/**
 * 成功载荷正向白名单校验（递归）：
 * 仅允许协议已知成交字段与类型/取值：
 *   ok:true；success?:true；item:string；price:原生有限正数且整数分；seller?:string；category?:已知类目；
 *   freshVeg?:boolean；id?:string；kind?:'goods'|'errand'；stock?:有限>=0；qty?:有限>0；note?:string；
 *   effects?:仅已知效果键且值有限>=0；stallId/stall_id/itemId/item_id:string 匹配请求；data?:仅身份别名容器。
 * 未知字段（包括 error/code/status/message/result/amountCharged/stockDeducted 等矛盾或额外字段）一律返回 invalid。
 */
function townBuySuccessPayloadInvalid(obj: any, stallId: string): boolean {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return true;
  let hasOk = false;
  let hasItem = false;
  let hasPrice = false;
  for (const [k, val] of Object.entries(obj)) {
    const ck = canonKey(k);
    if (ck === 'ok') {
      if (val !== true) return true;
      hasOk = true;
      continue;
    }
    if (ck === 'success') {
      if (val !== true) return true;
      continue;
    }
    if (ck === 'item') {
      if (typeof val !== 'string' || !val.trim()) return true;
      hasItem = true;
      continue;
    }
    if (ck === 'price') {
      if (!isExactCents(val)) return true;
      hasPrice = true;
      continue;
    }
    if (ck === 'seller') {
      if (typeof val !== 'string') return true;
      continue;
    }
    if (ck === 'category') {
      if (typeof val !== 'string' || !Object.prototype.hasOwnProperty.call(STALL_CATEGORY_LABEL, val)) return true;
      continue;
    }
    if (ck === 'freshveg') {
      if (typeof val !== 'boolean') return true;
      continue;
    }
    if (ck === 'id') {
      if (typeof val !== 'string') return true;
      continue;
    }
    if (ck === 'kind') {
      if (val !== 'goods' && val !== 'errand') return true;
      continue;
    }
    if (ck === 'stock' || ck === 'stockleft') {
      if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) return true;
      continue;
    }
    if (ck === 'qty') {
      if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return true;
      continue;
    }
    if (ck === 'note') {
      if (typeof val !== 'string') return true;
      continue;
    }
    if (ck === 'effects') {
      if (!val || typeof val !== 'object' || Array.isArray(val)) return true;
      for (const [ek, ev] of Object.entries(val)) {
        if (!TOWN_BUY_EFFECT_KEYS.has(ek)) return true;
        if (typeof ev !== 'number' || !Number.isFinite(ev) || ev < 0) return true;
      }
      continue;
    }
    if (ck === 'stallid' || ck === 'itemid') {
      if (val !== undefined && (typeof val !== 'string' || val.trim() !== String(stallId).trim())) return true;
      continue;
    }
    if (ck === 'data') {
      if (!townBuyIdentityContainerOk(val, stallId)) return true;
      continue;
    }
    /* 未识别字段、成交矛盾字段或额外嵌套对象一律 invalid。 */
    return true;
  }
  return !(hasOk && hasItem && hasPrice);
}

export async function buyTownStall(
  townUrl: string | readonly string[],
  stallId: string,
  buyer: string,
  opts: { timeoutMs?: number; buyerUid?: string; note?: string; isErrand?: boolean; expectedItem?: string; expectedPrice?: number } = {},
): Promise<{ ok: boolean; kind?: 'goods' | 'errand'; item?: string; price?: number; seller?: string; freshVeg?: boolean; category?: StallCategory; effects?: StallEffects; reason?: string; uncertain?: boolean }> {
  const roots = parseTownUrls(townUrl);
  if (!roots.length) return { ok: false, reason: '没配城服务器地址' };
  const isErrand = Boolean(opts.isErrand);
  const netFailReason = isErrand ? '鱼市街委托板暂时连不上，稍后再试（没有误买任何摊货）。' : '市集连不上';
  const errMap: Record<string, string> = isErrand
    ? {
        'pair limit': '今天和这位街坊在鱼市街的往来（买摊货与接委托合计）已达每日 2 单上限，明天再来帮忙吧。',
        'sold out': '这单农牧代管委托刚好被别的街坊抢先接走了。',
        'own stall': '这是你自己发出去的农牧代管委托，不能自己接自己的单哦。',
        'not found': '没在鱼市街找到这单委托（可能已过期或刚被接走）。',
        'out of stock': '这单农牧代管委托刚好被别的街坊抢先接走了。',
        'shop closed': '街坊的摊子这会儿没开张，明天再来吧。',
        'stall closed': '街坊的摊子这会儿没开张，明天再来吧。',
        'expired': '这单委托已经过期了，换一单试试吧。',
        'listing expired': '这单委托已经过期了，换一单试试吧。',
        'stall expired': '这单委托已经过期了，换一单试试吧。',
      }
    : {
        'pair limit': '今天已经在这位街坊摊上买过两单了，明天再来逛吧。',
        'sold out': '这样货刚好被人买光了。',
        'own stall': '不能自己买自己挂出去的摊货哦。',
        'not found': '鱼市街上没找着这个摊位（可能已卖光或过期下架）。',
        'out of stock': '这样货刚好被人买光了。',
        'shop closed': '这家店这会儿打烊了，明天再来逛吧。',
        'stall closed': '这个摊位这会儿收摊了，明天再来逛吧。',
        'expired': '这个摊位已经过期下架了，换一家看看吧。',
        'listing expired': '这个摊位已经过期下架了，换一家看看吧。',
        'stall expired': '这个摊位已经过期下架了，换一家看看吧。',
      };
  const mapReason = (rawErr: string, rawMsg: string, status: number): string => {
    const ce = canonTownBuyReason(rawErr);
    const cm = canonTownBuyReason(rawMsg);
    return errMap[ce] || errMap[cm] || rawMsg || rawErr || `市集返回 ${status}`;
  };
  const root = roots[0].replace(/\/+$/, '').replace(/\/town\/info$/, '');
  const timeoutMs = opts.timeoutMs ?? 2500;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${root}/town/buy`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        stallId,
        buyer,
        ...(opts.buyerUid ? { buyerUid: opts.buyerUid } : {}),
        ...(opts.note ? { note: opts.note } : {}),
      }),
      redirect: 'manual',
      signal: ctrl.signal,
    });
  } catch {
    clearTimeout(timer);
    return { ok: false, uncertain: true, reason: netFailReason };
  }
  try {
    if (!res || res.redirected || (res.status >= 300 && res.status < 400)) {
      return { ok: false, uncertain: true, reason: `市集返回重定向（HTTP ${res?.status ?? '?'}），已保留待核对` };
    }
    if (res.status >= 500) return { ok: false, uncertain: true, reason: netFailReason };
    let parsed: any = null;
    let parsedOk = false;
    let readFailed = false;
    if (typeof (res as any).text === 'function') {
      let rawText = '';
      try {
        rawText = await res.text();
      } catch {
        readFailed = true;
      }
      if (!readFailed) {
        try {
          parsed = JSON.parse(rawText);
          parsedOk = true;
        } catch {
          parsedOk = false;
        }
      }
    } else if (typeof (res as any).json === 'function') {
      try {
        parsed = await (res as any).json();
        parsedOk = true;
      } catch {
        readFailed = true;
      }
    } else {
      readFailed = true;
    }
    /* 超时/abort 覆盖到响应体读取完成：读体期间被 abort 或已中止都保留待核对。 */
    if (readFailed || ctrl.signal.aborted) {
      return { ok: false, uncertain: true, reason: netFailReason };
    }
    const parsedObject = parsedOk && parsed && typeof parsed === 'object' && !Array.isArray(parsed);
    if (parsedObject && townBuyIdentityMismatch(parsed, stallId)) {
      return { ok: false, uncertain: true, reason: '市集回执商品标识与摊位不一致，已保留待核对' };
    }
    if (res.ok && parsedObject && parsed.ok === true && townBuySuccessPayloadInvalid(parsed, stallId)) {
      return { ok: false, uncertain: true, reason: '市集回执成功状态与协议字段矛盾或含未识别字段，已保留待核对' };
    }
    if (!res.ok) {
      if (res.status >= 400 && res.status < 500 && res.status !== 408 && parsedObject && parsed.ok === false) {
        const verdict = townBuyRejectionOf(parsed, stallId, res.status);
        if (verdict.reject) return { ok: false, reason: mapReason(verdict.rawErr, verdict.rawMsg, res.status) };
      }
      return { ok: false, uncertain: true, reason: `市集回执状态无法确认（HTTP ${res.status}），已保留待核对` };
    }
    if (!parsedObject) {
      return { ok: false, uncertain: true, reason: '市集回执内容不完整，已保留待核对' };
    }
    if (parsed.ok === false) {
      const verdict = townBuyRejectionOf(parsed, stallId, res.status);
      if (verdict.reject) return { ok: false, reason: mapReason(verdict.rawErr, verdict.rawMsg, res.status) };
      return { ok: false, uncertain: true, reason: '市集回执拒绝信息不明确，已保留待核对' };
    }
    if (parsed.ok !== true) {
      return { ok: false, uncertain: true, reason: '市集回执状态无法识别，已保留待核对' };
    }
    const item = typeof parsed.item === 'string' ? parsed.item.trim() : '';
    const priceRaw = parsed.price;
    if (!item || typeof priceRaw !== 'number' || !Number.isFinite(priceRaw) || priceRaw <= 0) {
      return { ok: false, uncertain: true, reason: '市集回执缺少商品或金额，已保留待核对' };
    }
    const priceCentsF = priceRaw * 100;
    if (!Number.isFinite(priceCentsF) || Math.abs(priceCentsF - Math.round(priceCentsF)) > 1e-6) {
      return { ok: false, uncertain: true, reason: '市集回执金额精度超过分，已保留待核对' };
    }
    const priceCents = Math.round(priceCentsF);
    if (priceCents <= 0) return { ok: false, uncertain: true, reason: '市集回执缺少商品或金额，已保留待核对' };
    if (opts.expectedItem !== undefined && item !== String(opts.expectedItem).trim()) {
      return { ok: false, uncertain: true, reason: '市集回执商品与摊位不一致，已保留待核对' };
    }
    if (opts.expectedPrice !== undefined) {
      const ep = Number(opts.expectedPrice);
      const epCentsF = ep * 100;
      if (!Number.isFinite(ep) || !Number.isFinite(epCentsF) || Math.abs(epCentsF - Math.round(epCentsF)) > 1e-6
        || Math.round(epCentsF) !== priceCents) {
        return { ok: false, uncertain: true, reason: '市集回执金额与摊位不一致，已保留待核对' };
      }
    }
    const price = priceCents / 100;
    const effects = normStallEffects(parsed.effects, price || 15);
    const rawCat = typeof parsed.category === 'string' ? parsed.category : '';
    const category = rawCat in STALL_CATEGORY_LABEL ? (rawCat as StallCategory) : undefined;
    const kind = parsed.kind === 'errand' ? 'errand' : undefined;
    return {
      ok: true,
      ...(kind ? { kind } : {}),
      item,
      price,
      seller: typeof parsed.seller === 'string' ? parsed.seller : '街坊',
      freshVeg: Boolean(parsed.freshVeg),
      ...(category ? { category } : {}),
      ...(effects ? { effects } : {}),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function postTownStall(
  townUrl: string | readonly string[],
  payload: { uid: string; pet: string; item: string; price: number; stock?: number; freshVeg?: boolean; category?: StallCategory; kind?: 'goods' | 'errand'; note?: string; effects?: StallEffects; boothTier?: 'free' | 'prime' | 'flagship' },
  opts: { timeoutMs?: number } = {},
): Promise<{ ok: boolean; id?: string; seller?: string; item?: string; price?: number; stock?: number; freshVeg?: boolean; category?: StallCategory; effects?: StallEffects; reason?: string }> {
  const roots = parseTownUrls(townUrl);
  if (!roots.length) return { ok: false, reason: '没配城服务器地址' };
  if (!payload.uid) return { ok: false, reason: '缺少本机 uid，无法实名挂摊' };
  const normalizedEffects = normStallEffects(payload.effects, payload.price);
  const bodyPayload = {
    ...payload,
    ...(normalizedEffects ? { effects: normalizedEffects } : {}),
  };
  if (!normalizedEffects) delete bodyPayload.effects;
  const { res } = await tryTownFetch(
    roots,
    '/town/stalls',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(bodyPayload),
    },
    opts.timeoutMs ?? 8000,
  );
  if (!res) return { ok: false, reason: '市集连不上' };
  try {
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok || !j?.ok) {
      const maxSlots = Number(j?.maxSlots) > 0 ? Math.round(Number(j.maxSlots)) : 3;
      const msgMap: Record<string, string> = {
        'too many stalls': `你同时在架上的摊位已经满 ${maxSlots} 个了，先等卖掉、下架旧摊位${maxSlots < 10 ? '或租用高级收费摊位扩充格位' : ''}`,
        'too many': '今天挂摊太频繁了，明天再来',
        banned: '当前账号被限制在鱼市街摆摊',
      };
      const rawErr = typeof j?.error === 'string' ? j.error : '';
      return { ok: false, reason: msgMap[rawErr] || rawErr || `挂摊返回 ${res.status}` };
    }
    const price = Math.round(Number(j?.price ?? payload.price));
    const resEffects = normStallEffects(j?.effects, price) ?? normalizedEffects;
    const rawCat = typeof j?.category === 'string' ? j.category : (payload.category ?? '');
    const category = rawCat in STALL_CATEGORY_LABEL ? (rawCat as StallCategory) : undefined;
    return {
      ok: true,
      id: typeof j?.id === 'string' ? j.id : '',
      seller: typeof j?.seller === 'string' ? j.seller : payload.pet,
      item: typeof j?.item === 'string' ? j.item : payload.item,
      price,
      stock: Math.round(Number(j?.stock ?? payload.stock ?? 1)),
      freshVeg: Boolean(j?.freshVeg),
      ...(category ? { category } : {}),
      ...(resEffects ? { effects: resEffects } : {}),
    };
  } catch {
    return { ok: false, reason: '市集连不上' };
  }
}

export async function cancelTownStall(
  townUrl: string | readonly string[],
  payload: { uid: string; id: string },
  opts: { timeoutMs?: number } = {},
): Promise<{ ok: boolean; reason?: string }> {
  const roots = parseTownUrls(townUrl);
  if (!roots.length) return { ok: false, reason: '没配城服务器地址' };
  if (!payload.uid) return { ok: false, reason: '缺少本机 uid，无法校验摊主身份' };
  if (!payload.id) return { ok: false, reason: '缺少摊位 id' };
  const { res } = await tryTownFetch(
    roots,
    '/town/stalls/cancel',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ uid: payload.uid, id: payload.id }),
    },
    opts.timeoutMs ?? 8000,
  );
  if (!res) return { ok: false, reason: '市集连不上' };
  try {
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok || !j?.ok) {
      const msgMap: Record<string, string> = {
        'not found': '远端摊位已不存在或已过期',
        forbidden: '这个摊位不是你挂的，无法下架',
        banned: '当前账号被限制操作鱼市街摊位',
      };
      const rawErr = typeof j?.error === 'string' ? j.error : '';
      return { ok: false, reason: msgMap[rawErr] || rawErr || `下架返回 ${res.status}` };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: '市集连不上' };
  }
}

export async function fetchTownDeals(
  townUrl: string | readonly string[],
  uid: string,
  opts: { ack?: boolean; timeoutMs?: number } = {},
): Promise<{ ok: boolean; deals: TownDeal[]; unseen: number; reason?: string }> {
  const roots = parseTownUrls(townUrl);
  if (!roots.length || !uid) return { ok: false, deals: [], unseen: 0, reason: '缺少城服务器地址或 uid' };
  const q = new URLSearchParams({ uid });
  if (opts.ack) q.set('ack', '1');
  const { res } = await tryTownFetch(
    roots,
    `/town/deals?${q.toString()}`,
    { headers: { accept: 'application/json' } },
    opts.timeoutMs ?? 2500,
  );
  if (!res) return { ok: false, deals: [], unseen: 0, reason: '市集连不上' };
  try {
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok || !j?.ok) {
      return { ok: false, deals: [], unseen: 0, reason: typeof j?.error === 'string' ? j.error : `回执返回 ${res.status}` };
    }
    const list = Array.isArray(j?.deals) ? j.deals : [];
    const deals: TownDeal[] = list
      .filter((x: any) => x && typeof x.id === 'string' && typeof x.item === 'string')
      .map((x: any) => ({
        id: String(x.id),
        stallId: typeof x.stallId === 'string' ? x.stallId : '',
        item: String(x.item),
        qty: Math.max(1, Math.round(Number(x.qty) || 1)),
        buyerPet: typeof x.buyerPet === 'string' ? x.buyerPet : '一只鱼',
        ...(typeof x.note === 'string' && x.note ? { note: x.note } : {}),
        seen: Boolean(x.seen),
        at: typeof x.at === 'string' ? x.at : '',
        ...(Number.isFinite(Number(x.unitPrice)) && Number(x.unitPrice) > 0
          ? { unitPrice: Math.round(Number(x.unitPrice)) }
          : {}),
      }));
    return { ok: true, deals, unseen: Math.max(0, Math.round(Number(j?.unseen ?? 0) || 0)) };
  } catch {
    return { ok: false, deals: [], unseen: 0, reason: '市集连不上' };
  }
}

export async function ackTownDeals(
  townUrl: string | readonly string[],
  uid: string,
  ids?: readonly string[],
  opts: { timeoutMs?: number } = {},
): Promise<boolean> {
  const roots = parseTownUrls(townUrl);
  if (!roots.length || !uid) return false;
  const { res } = await tryTownFetch(
    roots,
    '/town/deals/seen',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ uid, ...(ids?.length ? { ids: [...ids] } : {}) }),
    },
    opts.timeoutMs ?? 2500,
  );
  return Boolean(res && res.ok);
}

/* ------------------------------------------------------------------ */
/* 外部真实天气源                                                      */
/* ------------------------------------------------------------------ */

export interface ExternalWeatherResult {
  ok: boolean;
  /** 日预报可兜底天气显示，不能作为此刻正在下雨的证据。 */
  forecastOnly?: boolean;
  city?: string;
  sky?: WeatherSky;
  rawWeather?: string;
  temperature?: number;
  source?: string;
  error?: string;
}

/**
 * 从外部天气服务读实时天象：`GET {weatherUrl}/now?city=<城名>`。
 * 只保留有限数字温度与非空状态串，任何网络/解析异常一律返回 `{ ok: false, error }` 绝不外抛。
 */
export async function fetchExternalWeather(
  weatherUrl: string,
  city: string,
  timeoutMs = 2500,
): Promise<ExternalWeatherResult> {
  const root = normWeatherUrl(weatherUrl);
  const cleanCity = String(city || '').trim();
  if (!root || !cleanCity) {
    return { ok: false, error: !root ? '未配置外部天气地址' : '缺少城市名称' };
  }
  const ctrl = new AbortController();
  const ms = clampWeatherTimeoutMs(timeoutMs);
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const isAdcode = /^\d{6}$/.test(cleanCity);
    const qs = isAdcode
      ? `city=${encodeURIComponent(cleanCity)}&adcode=${encodeURIComponent(cleanCity)}`
      : `city=${encodeURIComponent(cleanCity)}`;
    const res = await fetch(`${root}/now?${qs}`, {
      headers: { accept: 'application/json' },
      cache: 'no-store',
      signal: ctrl.signal,
    });
    const j: any = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = typeof j?.error === 'string' && j.error.trim() ? j.error.trim() : `HTTP ${res.status}`;
      return { ok: false, error: msg };
    }
    if (!j || j.ok === false) {
      const msg = typeof j?.error === 'string' && j.error.trim() ? j.error.trim() : '外部天气返回 ok=false';
      return { ok: false, error: msg };
    }
    const rawWeather = typeof j?.current?.weather === 'string' ? j.current.weather.trim() : '';
    if (!rawWeather) {
      return { ok: false, error: '外部天气缺少 current.weather 字段' };
    }
    const tempRaw = Number(j?.current?.temperature);
    const temperature = Number.isFinite(tempRaw) ? Math.round(tempRaw * 10) / 10 : undefined;
    const srcFromCur = typeof j?.current?.source === 'string' ? j.current.source.trim() : '';
    const srcFromArr = Array.isArray(j?.source) && typeof j.source[0] === 'string' ? j.source[0].trim() : '';
    const source = srcFromCur || srcFromArr || '外部天气';
    return {
      ok: true,
      city: cleanCity,
      sky: skyFromExternal(rawWeather),
      rawWeather,
      ...(temperature !== undefined ? { temperature } : {}),
      source,
    };
  } catch (e: unknown) {
    const msg = e instanceof Error && e.name === 'AbortError'
      ? `请求超时（>${ms}ms）`
      : (e instanceof Error && e.message ? e.message : '连接外部天气失败');
    return { ok: false, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

const amapAdcodeCache = new Map<string, string>();

async function lookupAmapAdcode(amapKey: string, city: string, timeoutMs: number): Promise<string | null> {
  const cached = amapAdcodeCache.get(city);
  if (cached) return cached;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const url = `https://restapi.amap.com/v3/config/district?key=${encodeURIComponent(amapKey)}`
      + `&keywords=${encodeURIComponent(city)}&subdistrict=0&extensions=base`;
    const res = await fetch(url, { headers: { accept: 'application/json' }, cache: 'no-store', signal: ctrl.signal });
    const j: any = await res.json().catch(() => null);
    const adcode = typeof j?.districts?.[0]?.adcode === 'string' ? j.districts[0].adcode.trim() : '';
    if (j?.status === '1' && /^\d{6}$/.test(adcode)) {
      amapAdcodeCache.set(city, adcode);
      return adcode;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 直连高德实况天气接口：`GET https://restapi.amap.com/v3/weather/weatherInfo?key=...&city=...&extensions=base`。
 * 若传中文城名未直接命中 `lives[0]`，自动查 `district` 转 6 位 `adcode` 并缓存后重试一次。
 */
export async function fetchAmapWeather(
  amapKey: string,
  city: string,
  timeoutMs = 2500,
): Promise<ExternalWeatherResult> {
  const key = String(amapKey || '').trim();
  const cleanCity = String(city || '').trim();
  if (!key || !cleanCity) {
    return { ok: false, error: !key ? '未配置高德天气 Key' : '缺少城市名称' };
  }
  const ms = clampWeatherTimeoutMs(timeoutMs);

  const queryLive = async (cityParam: string) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    try {
      const url = `https://restapi.amap.com/v3/weather/weatherInfo?key=${encodeURIComponent(key)}`
        + `&city=${encodeURIComponent(cityParam)}&extensions=base&output=JSON`;
      const res = await fetch(url, { headers: { accept: 'application/json' }, cache: 'no-store', signal: ctrl.signal });
      const j: any = await res.json().catch(() => null);
      return { httpOk: res.ok, status: res.status, json: j };
    } catch (e: unknown) {
      const msg = e instanceof Error && e.name === 'AbortError'
        ? `高德天气超时（>${ms}ms）`
        : (e instanceof Error && e.message ? e.message : '高德天气连接失败');
      return { httpOk: false, status: 0, json: null, err: msg };
    } finally {
      clearTimeout(timer);
    }
  };

  let resp = await queryLive(cleanCity);
  if (resp.err) return { ok: false, error: resp.err };
  if (!resp.httpOk) return { ok: false, error: `高德天气 HTTP ${resp.status}` };

  const infoCode = String(resp.json?.infocode ?? '').trim();
  const rawInfo = String(resp.json?.info ?? '').trim();
  const isFatalAuthOrQuota = ['10001', '10003', '10004', '10009', '10010'].includes(infoCode)
    || /INVALID_USER_KEY|USERKEY_PLAT_NOMATCH|DAILY_QUERY_OVER_LIMIT|CUQPS_HAS_EXCEEDED_THE_LIMIT/i.test(rawInfo);

  let live = resp.json?.status === '1' && Array.isArray(resp.json?.lives) ? resp.json.lives[0] : null;
  if ((!live || typeof live.weather !== 'string' || !live.weather.trim()) && !isFatalAuthOrQuota && !/^\d{6}$/.test(cleanCity)) {
    const adcode = await lookupAmapAdcode(key, cleanCity, ms);
    if (adcode) {
      resp = await queryLive(adcode);
      if (resp.err) return { ok: false, error: resp.err };
      if (!resp.httpOk) return { ok: false, error: `高德天气 HTTP ${resp.status}` };
      if (resp.json?.status === '1') {
        live = Array.isArray(resp.json?.lives) ? resp.json.lives[0] : null;
      }
    }
  }
  if (resp.json?.status !== '1') {
    const info = String(resp.json?.info || '高德天气返回异常');
    return { ok: false, error: info };
  }

  const rawWeather = typeof live?.weather === 'string' ? live.weather.trim() : '';
  if (!rawWeather) {
    return { ok: false, error: `高德天气未查到「${cleanCity}」实况数据` };
  }
  const tempRaw = Number(live?.temperature);
  const temperature = Number.isFinite(tempRaw) ? Math.round(tempRaw * 10) / 10 : undefined;
  return {
    ok: true,
    city: cleanCity,
    sky: skyFromExternal(rawWeather),
    rawWeather,
    ...(temperature !== undefined ? { temperature } : {}),
    source: '高德天气',
  };
}

/** Open-Meteo 默认超时（12 秒，与环游世界 OM_TIMEOUT_MS 对齐，避免经代理链路被短超时打穿）。 */
export const OPEN_METEO_TIMEOUT_MS = 12_000;

const WMO_WEATHER_TEXT: Record<number, string> = {
  0: '晴', 1: '晴间多云', 2: '多云', 3: '阴',
  45: '雾', 48: '冻雾',
  51: '毛毛雨', 53: '小雨', 55: '细雨', 56: '冻毛毛雨', 57: '冻雨',
  61: '小雨', 63: '中雨', 65: '大雨', 66: '冻雨', 67: '强冻雨',
  71: '小雪', 73: '中雪', 75: '大雪', 77: '雪粒',
  80: '阵雨', 81: '强阵雨', 82: '暴雨',
  85: '阵雪', 86: '强阵雪',
  95: '雷阵雨', 96: '雷阵雨伴冰雹', 99: '雷阵雨伴强冰雹',
};

const BUILTIN_CITY_COORDS: Record<string, { lat: number; lon: number }> = {
  兰州: { lat: 36.0611, lon: 103.8343 },
  芦花塘: { lat: 36.0611, lon: 103.8343 },
  北京: { lat: 39.9042, lon: 116.4074 },
  上海: { lat: 31.2304, lon: 121.4737 },
  广州: { lat: 23.1291, lon: 113.2644 },
  深圳: { lat: 22.5431, lon: 114.0579 },
  成都: { lat: 30.5728, lon: 104.0668 },
  杭州: { lat: 30.2741, lon: 120.1551 },
  西安: { lat: 34.3416, lon: 108.9398 },
  重庆: { lat: 29.4316, lon: 106.9123 },
  武汉: { lat: 30.5928, lon: 114.3055 },
  南京: { lat: 32.0603, lon: 118.7969 },
  天津: { lat: 39.3434, lon: 117.3616 },
  苏州: { lat: 31.2989, lon: 120.5853 },
  青岛: { lat: 36.0671, lon: 120.3826 },
  厦门: { lat: 24.4798, lon: 118.0894 },
  长沙: { lat: 28.2282, lon: 112.9388 },
  昆明: { lat: 25.0389, lon: 102.7183 },
  哈尔滨: { lat: 45.8038, lon: 126.5349 },
  沈阳: { lat: 41.8057, lon: 123.4315 },
  大连: { lat: 38.914, lon: 121.6147 },
  郑州: { lat: 34.7466, lon: 113.6253 },
  济南: { lat: 36.6512, lon: 117.12 },
  福州: { lat: 26.0745, lon: 119.2965 },
  合肥: { lat: 31.8206, lon: 117.2272 },
  南昌: { lat: 28.6829, lon: 115.8582 },
  贵阳: { lat: 26.647, lon: 106.6302 },
  南宁: { lat: 22.817, lon: 108.3665 },
  海口: { lat: 20.044, lon: 110.1999 },
  三亚: { lat: 18.2528, lon: 109.5119 },
  拉萨: { lat: 29.65, lon: 91.1 },
  乌鲁木齐: { lat: 43.8256, lon: 87.6168 },
  银川: { lat: 38.4872, lon: 106.2309 },
  西宁: { lat: 36.6171, lon: 101.7782 },
  呼和浩特: { lat: 40.8426, lon: 111.7492 },
  太原: { lat: 37.8706, lon: 112.5489 },
  石家庄: { lat: 38.0428, lon: 114.5149 },
  长春: { lat: 43.8171, lon: 125.3235 },
  宁波: { lat: 29.8683, lon: 121.544 },
  无锡: { lat: 31.4912, lon: 120.3119 },
  佛山: { lat: 23.0215, lon: 113.1214 },
  东莞: { lat: 23.0207, lon: 113.7518 },
  珠海: { lat: 22.271, lon: 113.5767 },
  桂林: { lat: 25.2736, lon: 110.29 },
  丽江: { lat: 26.8721, lon: 100.2299 },
  大理: { lat: 25.6065, lon: 100.2676 },
  敦煌: { lat: 40.1421, lon: 94.6619 },
  天水: { lat: 34.5809, lon: 105.7249 },
  台北: { lat: 25.033, lon: 121.5654 },
  高雄: { lat: 22.6273, lon: 120.3014 },
  香港: { lat: 22.3193, lon: 114.1694 },
  澳门: { lat: 22.1987, lon: 113.5439 },
  东京: { lat: 35.6762, lon: 139.6503 },
  京都: { lat: 35.0116, lon: 135.7681 },
  大阪: { lat: 34.6937, lon: 135.5023 },
  奈良: { lat: 34.6851, lon: 135.8048 },
  首尔: { lat: 37.5665, lon: 126.978 },
  新加坡: { lat: 1.3521, lon: 103.8198 },
  曼谷: { lat: 13.7563, lon: 100.5018 },
  巴黎: { lat: 48.8566, lon: 2.3522 },
  伦敦: { lat: 51.5074, lon: -0.1278 },
  纽约: { lat: 40.7128, lon: -74.006 },
  洛杉矶: { lat: 34.0522, lon: -118.2437 },
  悉尼: { lat: -33.8688, lon: 151.2093 },
};

const openMeteoGeoCache = new Map<string, { lat: number; lon: number }>();

function normOpenMeteoCityKey(city: string): string {
  const s = String(city || '').trim();
  if (!s) return '';
  if (BUILTIN_CITY_COORDS[s]) return s;
  const stripped = s.replace(/(特别行政区|自治州|地区|盟|市)$/, '').trim();
  return stripped || s;
}

async function resolveOpenMeteoCoords(
  city: string,
  timeoutMs: number,
): Promise<{ lat: number; lon: number } | null> {
  const key = normOpenMeteoCityKey(city);
  if (!key) return null;
  const builtin = BUILTIN_CITY_COORDS[key];
  if (builtin) return builtin;
  const cached = openMeteoGeoCache.get(key);
  if (cached) return cached;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  (timer as { unref?: () => void }).unref?.();
  try {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(key)}&count=1&language=zh&format=json`;
    const res = await fetch(url, {
      headers: { accept: 'application/json', 'User-Agent': 'coopani-world-life (desktop companion)' },
      cache: 'no-store',
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const j: any = await res.json().catch(() => null);
    const first = Array.isArray(j?.results) ? j.results[0] : null;
    const lat = Number(first?.latitude);
    const lon = Number(first?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const coords = { lat, lon };
    openMeteoGeoCache.set(key, coords);
    return coords;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 免 Key 直连 Open-Meteo 实时天气接口（与环游世界同源）。
 * - 常用城市走内置经纬度表（零额外请求），其余城市自动走 Open-Meteo Geocoding 并缓存坐标；
 * - 默认超时 12 秒，失败必返回可定位错误说明（绝不静默返回空）。
 */
export async function fetchOpenMeteoWeather(
  city: string,
  timeoutMs = OPEN_METEO_TIMEOUT_MS,
): Promise<ExternalWeatherResult> {
  const cleanCity = String(city || '').trim();
  if (!cleanCity) return { ok: false, error: '缺少城市名称' };
  const ms = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? Math.max(500, Math.min(20_000, Math.round(timeoutMs)))
    : OPEN_METEO_TIMEOUT_MS;

  const coords = await resolveOpenMeteoCoords(cleanCity, Math.min(ms, 8_000));
  if (!coords) {
    return { ok: false, error: `Open-Meteo 未解析到「${cleanCity}」的经纬度` };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  (timer as { unref?: () => void }).unref?.();
  try {
    const params = new URLSearchParams({
      latitude: String(coords.lat),
      longitude: String(coords.lon),
      current: 'weather_code,temperature_2m,wind_speed_10m',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min',
      timezone: 'auto',
      forecast_days: '1',
    });
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, {
      headers: { accept: 'application/json', 'User-Agent': 'coopani-world-life (desktop companion)' },
      cache: 'no-store',
      signal: ctrl.signal,
    });
    if (!res.ok) {
      return { ok: false, error: `Open-Meteo HTTP ${res.status}` };
    }
    const j: any = await res.json().catch(() => null);
    const cur = j?.current;
    const codeRaw = cur?.weather_code ?? j?.daily?.weather_code?.[0];
    const code = Number(codeRaw);
    if (!Number.isFinite(code)) {
      return { ok: false, error: `Open-Meteo 未返回「${cleanCity}」有效天气码` };
    }
    const rawWeather = WMO_WEATHER_TEXT[code] ?? '阴';
    const windSpeed = Number(cur?.wind_speed_10m ?? 0);
    let sky = skyFromExternal(rawWeather);
    if ((sky === '晴' || sky === '多云') && Number.isFinite(windSpeed) && windSpeed >= 30) {
      sky = '起风';
    }
    const tempVal = cur?.temperature_2m ?? j?.daily?.temperature_2m_max?.[0];
    const tempNum = Number(tempVal);
    const temperature = Number.isFinite(tempNum) ? Math.round(tempNum * 10) / 10 : undefined;
    return {
      ok: true,
      city: cleanCity,
      sky,
      rawWeather,
      ...(cur?.weather_code == null ? {forecastOnly:true} : {}),
      ...(temperature !== undefined ? { temperature } : {}),
      source: 'Open-Meteo',
    };
  } catch (e: unknown) {
    const msg = e instanceof Error && e.name === 'AbortError'
      ? `Open-Meteo 请求超时（>${ms}ms）`
      : (e instanceof Error && e.message ? `Open-Meteo 连接失败（${e.message}）` : 'Open-Meteo 连接失败');
    return { ok: false, error: msg };
  } finally {
    clearTimeout(timer);
  }
}
