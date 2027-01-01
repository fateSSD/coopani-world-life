import type { ConfigGroup } from 'cortico/core/config-schema.ts';
import type { WorldSection } from 'cortico/world.ts';

/**
 * worldId。
 *
 * ⚠ 这个名字要同时对上三处，任何一处不一致都是**静默不加载**：
 *   `data/extensions/world-owners.json` 的键、`config.json` 的 `worlds.life`、
 *   以及这里。包名是 `coopani-world-life`，按 `coopani-world-` 剥前缀得 `life`，
 *   两者一致 —— 但别拿这条当规律，炉石那个包名是 `cortico-world-` 开头而目录是
 *   `coopani-world-`。以包里声明的 id 为准。
 */
export const LIFE_ID = 'life';

export type WeatherMode = 'auto' | 'openmeteo' | 'amap' | 'external' | 'builtin';

export type WeatherSky = '晴' | '多云' | '小雨' | '起风';

export interface ExternalWeatherOverride {
  sky: WeatherSky;
  source?: string;
  rawWeather?: string;
  temperature?: number;
}

export function skyFromExternal(text: string): WeatherSky {
  const s = String(text || '').trim();
  if (/雨|雷|阵雨|毛毛雨/.test(s)) return '小雨';
  if (/雪|雾|阴/.test(s)) return '多云';
  if (/风|沙|霾/.test(s)) return '起风';
  if (/晴/.test(s)) return '晴';
  return '多云';
}

export function normWeatherUrl(raw: unknown): string {
  return String(raw || '').trim().replace(/\/+$/, '').replace(/\/now$/i, '').replace(/\/+$/, '');
}

export function normHubUrl(raw: unknown): string {
  let s = String(raw ?? '')
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
    .replace(/[\u00a0\u3000]/g, ' ')
    .trim()
    .replace(/^["'“”‘’`<(<\s]+|["'“”‘’`>)\s]+$/g, '')
    .trim();
  if (!s) return '';
  const hadProto = /^[a-z][a-z0-9+.-]*:\/\//i.test(s);
  if (hadProto && !/^https?:\/\//i.test(s)) return '';
  const withProto = hadProto ? s : `https://${s}`;
  try {
    const u = new URL(withProto);
    if (!u.hostname) return '';
    let path = u.pathname.replace(/\/+$/, '');
    path = path.replace(/\/(v1(\/.*)?|health|sight(\/.*)?)$/i, '');
    return `${u.protocol}//${u.host}${path}`;
  } catch {
    return '';
  }
}

export function clampWeatherTimeoutMs(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 2500;
  return Math.max(500, Math.min(3000, Math.round(n)));
}

export interface LifeConfigSection extends WorldSection {
  /**
   * 她住在哪座城。留空 = 内置的兰州（南滨河路 / 张掖路 / 皋兰路 / 雁滩路 / 正宁路 / 庆阳路 / 甘南路 / 安宁西路）。
   *
   * 2026-11-15 加：原来只有「服务器」和「内置」两条路，用户填不了自己想让她住的城。
   * 现在按 journey 那套来 —— **本机填的优先，服务器是覆盖**。
   */
  homeCity: string;
  /** 多城联机总服 Hub v1 根地址（如 `https://hub.cooppetsjourney.top`）。留空 = 退回老服 `townUrl` 或单机。 */
  hubUrl: string;
  /** 接入 Hub v1 时默认定居的城镇 ID（如 `lanzhou-reedpond` / `beijing`）。 */
  hubTownId: string;
  /** 她住的那座城由哪台服务器定。填了 = 覆盖上面那座（支持单个 URL 或逗号/换行分隔多台，留位置兼容 F1 联邦）。 */
  townUrl: string | string[];
  /** 天气模式：auto（外部服务/高德优先，未配置或高德失败自动走 Open-Meteo 实时天气，断网回退内置）/ openmeteo（免 Key 实时天气）/ amap（高德直连）/ external（外部服务优先）/ builtin（仅内置）。 */
  weatherMode: WeatherMode;
  /** 外部天气服务根地址（不带 `/now`，如 `http://127.0.0.1:7791`；留空不发请求）。 */
  weatherUrl: string;
  /** 高德天气 Web 服务 Key（留空自动读取环境变量 `LIFE_AMAP_KEY` 或复用 `JOURNEY_AMAP_KEY`）。 */
  amapKey: string;
  /** 外部天气请求超时（毫秒，默认 2500，上限 3000）。 */
  weatherTimeoutMs: number;
  /** 她多久检查一次自己。**和「掉得快慢」无关**，只影响提醒的准时程度。 */
  tickMs: number;
  /** 阈值提醒的密度。 */
  notify: 'off' | 'once' | 'always';
  /** 做完事（锻炼、串门、读书、下厨等）或打工下班后是否主动开口聊感受与下一步打算（默认开）。 */
  speakOnDone: boolean;
  /** 睡眠中回复是否强制在开头带 `[💤 睡眠中 · 约 HH:mm 醒]` 状态前缀（默认开）。 */
  sleepPrefix: boolean;
  /** 是否启用生活日记（默认开；关闭后不再提示或写入生活日记，避免与其他插件日记重叠，已有日记仍可读）。 */
  diaryEnabled: boolean;
  /** 扩展更新后是否主动提一句新变化、查到新版时是否温和提醒（默认开）。 */
  updateNoticeEnabled: boolean;
  /** 生活日记保存目录。留空 = 存在本机 dataDir/life-diary；填了 = 存到指定目录（如同步盘）。 */
  diaryDir: string;
  /** 形象衣柜参考素材库保存目录。留空 = 存在本机 dataDir/image-library；填了 = 存到指定目录。 */
  libraryDir: string;
  /** 面板每日零花钱赠与软上限（元/天；0 = 不限，默认 500）。 */
  dailyGiftCap: number;
  /** 生活生图开关（默认关；可在「素材与留影」面板开启并配置后端）。 */
  imageEnabled: boolean;
  /**
   * 生图提示词来源（IPC/1）：`builtin` = 本扩展原有模块/经典提示词；`center` = 只读外部
   * 「生图提示词中心」发布包。升级默认 builtin，只有用户显式切换才改变行为。
   */
  imagePromptSource: 'builtin' | 'center';
  /** 生图协议：openai / comfyui。 */
  imageProtocol: string;
  /** 云端预设：doubao / openai / qwen / custom。 */
  imagePreset: string;
  /** 云端或本地 ComfyUI 接口地址（留空使用预设）。 */
  imageApi: string;
  /** 生图模型名（留空使用预设）。 */
  imageModel: string;
  /** 生图密钥（推荐留空并通过密钥文件或共用 JOURNEY_IMAGE_KEY）。 */
  imageKey: string;
  /** 出图尺寸（例如 2048x2048，留空用预设）。 */
  imageSize: string;
  /** 经典模式默认画风。 */
  imageStyle: string;
  /** 经典模式出镜角色描述。 */
  imageCast: string;
  /** 经典模式有角色出镜专属画风（留空回退 imageStyle）。 */
  imageStyleCast: string;
  /** 出镜概率（0–1，默认 1）。 */
  imageCastChance: number;
  /** 是否使用参考素材库图片作为生图参考（默认开）。 */
  imageUseRefs: boolean;
  /** 单 22：归途自动拍纪念品赠礼合照（默认开；单趟最多 1 张，失败不重试，面板可补拍）。 */
  autoSouvenirGiftPhoto: boolean;
  /** 水印裁切策略：auto / off / crop。 */
  imageWatermark: 'auto' | 'off' | 'crop';
  /** 本地 ComfyUI API Format workflow JSON。 */
  imageWorkflow: string;
  /** ComfyUI 正向提示词节点 ID（留空自动定位）。 */
  imagePromptNode: string;
  /** ComfyUI 负向提示词节点 ID（留空自动定位）。 */
  imageNegativeNode: string;
  /** 生图超时时间（秒，默认 90）。 */
  imageTimeoutSec: number;
  /** 生活相册保存目录。留空 = dataDir/life-photos；填了可指到同步盘。 */
  photoDir: string;
  /** 允许模型直接调用工具管理素材库与提示词模块；默认 false 省约 900 tok，面板操作照常可用。 */
  allowModelManageMedia: boolean;
  /** 创意工坊 V1 在线索引地址（留空表示纯离线模式，不发网络请求）。 */
  workshopCatalogUrl: string;
  /** 一期庄园扩展开关（农牧/厨艺/鱼的小店）；关闭时触发 frozen_at 逻辑时钟冬眠。 */
  dlcEstateEnabled: boolean;
  /** 二期大 DLC（伴居・寻味・本色）可选开关；默认 true，关闭保留存档不扣费不推事件。 */
  dlcCompanionEnabled: boolean;
  /** 三期职业拓展 DLC（职业学院）可选开关；默认 false，关闭时零工具增量、零提示词增量。 */
  dlcCareerAcademyEnabled: boolean;
  /** 单 39：每日文章创作配额（0 = 关闭，默认 2；管 life_hobby_act(write_artifact) 落盘 .md）。 */
  dailyArticleQuota: number;
  /** 单 39：每日爱好生图配额（0 = 关闭，默认 3；管二期爱好生图触发）。 */
  dailyImageQuota: number;
  /** 轨道二：零算力闲暇好奇心心跳模式（默认 shadow 影子观察，只记录判断不打扰不扣款）。 */
  curiosityHeartbeatMode: 'off' | 'shadow' | 'active';
  /** 轨道二：闲暇好奇心每日主动唤醒上限（1–12，默认 6）。 */
  curiosityDailyCap: number;
  /** 轨道二：闲暇心跳保留预算上限字段（美元，默认 0.35；当前统一由 curiosityDailyCap 控本，不读取宿主日志）。 */
  curiosityDailyBudgetUsd: number;
  /** 轨道二：闲暇自主单次消费软上限（元，默认 30；同时受自有资金 15% 与 ¥50 生存底线约束）。 */
  curiositySingleSpendCap: number;
  /** 轨道二：闲暇自主每日消费总上限（元，默认 60；只统计整数分日桶与未结预占）。 */
  curiosityDailySpendCap: number;
}

export function parseTownUrls(raw: string | readonly string[] | undefined | null): string[] {
  const arr = Array.isArray(raw) ? raw : String(raw || '').split(/[\n,]+/);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of arr) {
    const u = String(item || '').trim().replace(/\/+$/, '').replace(/\/town\/info$/, '');
    if (!u || seen.has(u)) continue;
    seen.add(u);
    out.push(u);
  }
  return out;
}

export const LIFE_DEFAULTS = (): LifeConfigSection => ({
  /*
   * 默认关闭。这是宿主的硬规矩：装上一个扩展不等于答应它开始过日子。
   * 用户第一次打开这个世界，她才第一次开始饿。
   */
  enabled: false,
  homeCity: '',
  hubUrl: '',
  hubTownId: 'lanzhou-reedpond',
  townUrl: '',
  weatherMode: 'auto',
  weatherUrl: '',
  amapKey: '',
  weatherTimeoutMs: 2500,
  tickMs: 60_000,
  notify: 'once',
  speakOnDone: true,
  sleepPrefix: true,
  diaryEnabled: true,
  updateNoticeEnabled: true,
  diaryDir: '',
  libraryDir: '',
  dailyGiftCap: 500,
  imageEnabled: false,
  imagePromptSource: 'builtin',
  imageProtocol: 'openai',
  imagePreset: 'doubao',
  imageApi: '',
  imageModel: '',
  imageKey: '',
  imageSize: '',
  imageStyle: '',
  imageCast: '',
  imageStyleCast: '',
  imageCastChance: 1,
  imageUseRefs: true,
  autoSouvenirGiftPhoto: true,
  imageWatermark: 'auto',
  imageWorkflow: '',
  imagePromptNode: '',
  imageNegativeNode: '',
  imageTimeoutSec: 90,
  photoDir: '',
  allowModelManageMedia: false,
  workshopCatalogUrl: 'https://raw.githubusercontent.com/fateSSD/coopani-life-workshop/main/catalog.json',
  dlcEstateEnabled: false,
  dlcCompanionEnabled: true,
  dlcCareerAcademyEnabled: false,
  dailyArticleQuota: 2,
  dailyImageQuota: 3,
  curiosityHeartbeatMode: 'shadow',
  curiosityDailyCap: 6,
  curiosityDailyBudgetUsd: 0.35,
  curiositySingleSpendCap: 30,
  curiosityDailySpendCap: 60,
});

export function lifeConfigGroups(): ConfigGroup[] {
  return [{
    id: 'life.main',
    owner: `world:${LIFE_ID}`,
    schema: {
      type: 'object',
      title: '模拟鱼生',
      properties: {
        /*
         * ⚠ 键必须是从 config.json 根开始的**完整点分路径**。
         * 写成裸名 `townUrl`，设置页保存时会落到 config.json 顶层，
         * 而 World 读的是 `worlds.life.townUrl` —— 配了等于没配，还不报错。
         */
        'worlds.life.homeCity': {
          type: 'string',
          title: '常住城市',
          description: '填一座真实城市（如北京、成都），日常出门与打工就落在这儿；留空则用内置的「兰州」。'
            + '\n若下面填了 Hub v1 或旧服服务器地址，这一栏会被服务器统一城名覆盖。',
          'x-hot': true,
        },
        'worlds.life.hubUrl': {
          type: 'string',
          title: '多城联机总服地址 (Hub v1)',
          description: '填入 Hub v1 服务根地址（如 https://hub.cooppetsjourney.top）即开启多城联机：'
            + '\n支持在兰州 / 北京等开放城市间自由迁居、跨城鱼市街买摊与快递费结算、同城农牧代管、鱼间私信，以及动态城市特产与行业加成。'
            + '\n留空随时回滚老服 townUrl 或纯本地单机过日子。',
          'x-hot': true,
        },
        'worlds.life.hubTownId': {
          type: 'string',
          title: 'Hub 默认定居城市 ID',
          description: '接入 Hub v1 时默认落户哪座城，常用 lanzhou-reedpond（兰州）或 beijing（北京）。'
            + '\n也可在「此刻」面板直接一键迁居其他开放城市，迁城后会自动同步。',
          'x-hot': true,
        },
        'worlds.life.townUrl': {
          type: 'string',
          title: '同城服务器地址（老服兼容）',
          description: '仅在留空 Hub v1 地址时生效（老服兼容与回滚通道），支持逗号或换行填多个备选地址（如 https://cooppetsjourney.top）。'
            + '\n填了：同步城名/街规与《街口黑板报》，可在鱼市街买菜、挂摊卖货；两项皆留空：纯本地单机过日子，不发网络请求。',
          'x-hot': true,
        },
        'worlds.life.weatherMode': {
          type: 'string',
          title: '天气来源模式',
          enum: ['auto', 'openmeteo', 'amap', 'external', 'builtin'],
          enumNames: [
            '自动（外部服务 / 高德优先，默认免 Key 走 Open-Meteo，断网回退内置）',
            'Open-Meteo 实时天气（免 Key，全球城市开箱即用）',
            '高德天气直连（自动复用高德 Key，失联兜底）',
            '外部天气服务优先（失联时兜底并红灯提示）',
            '仅用内置',
          ],
          description: '决定天气晴雨从哪里拿：推荐保持「自动」，配了外部服务或高德 Key（支持自动复用环游世界 JOURNEY_AMAP_KEY）即优先使用，没配 Key 或高德受限时默认像环游世界一样走免 Key 的 Open-Meteo 实时天气，断网再回退内置节气天气。',
          'x-hot': true,
        },
        'worlds.life.amapKey': {
          type: 'string',
          title: '高德天气 Key（可选）',
          description: '高德 Web 服务 Key。留空时若已配置环游世界的高德 Key（环境变量 JOURNEY_AMAP_KEY 或 LIFE_AMAP_KEY），会自动共用同一份额度，无需重复填写或自建桥接服务。',
          'x-hot': true,
        },
        'worlds.life.weatherUrl': {
          type: 'string',
          title: '外部天气服务地址',
          description: '外部天气服务根地址，不带 /now（例如 http://127.0.0.1:7791）。请求同时兼容中文城市名（city）与 6 位行政区划代码（adcode）。'
            + '\n留空时不发任何网络请求；每 10 分钟最多同步一次，不拖慢检查间隔。',
          'x-hot': true,
        },
        'worlds.life.weatherTimeoutMs': {
          type: 'integer',
          title: '外部天气超时',
          description: '请求外部天气服务的超时上限，建议 2500 毫秒，最高不超过 3000 毫秒。',
          minimum: 500,
          maximum: 3000,
          'x-suffix': '毫秒',
          'x-hot': true,
        },
        'worlds.life.tickMs': {
          type: 'integer',
          title: '检查间隔',
          description: '五条需求按真实时间持续衰减，关机也照算；这里只控制每隔多久检查一次是否需要提醒，默认 60 秒即可。',
          minimum: 15_000,
          maximum: 600_000,
          'x-suffix': '毫秒',
          'x-hot': true,
        },
        'worlds.life.notify': {
          type: 'string',
          title: '低值提醒',
          enum: ['off', 'once', 'always'],
          enumNames: ['不提醒', '一天一次', '每次都提醒'],
          description: '饱腹、精力等五条需求掉到 30 以下时是否开口提醒（推荐「一天一次」，避免一直催）。',
          'x-hot': true,
        },
        'worlds.life.speakOnDone': {
          type: 'boolean',
          title: '做完事/下班后主动开口',
          description: '打开后，锻炼、串门、下厨、出门或打工下班结束时会主动开口聊聊感受、赚了多少钱累不累，以及接下来想去干嘛（例如刚锻炼完去洗个澡）。关闭后静默结算。',
          default: true,
          'x-hot': true,
        },
        'worlds.life.sleepPrefix': {
          type: 'boolean',
          title: '睡眠中回复加状态前缀',
          description: '打开后，在睡着期间被搭话而暂不起来时，会要求在回复最开头加上 `[💤 睡眠中 · 约 HH:mm 醒]` 状态前缀；关闭后可直接自然回复不加前缀。',
          default: true,
          'x-hot': true,
        },
        'worlds.life.diaryEnabled': {
          type: 'boolean',
          title: '启用生活日记',
          description: '关闭后不再提醒桌宠写生活日记，也不再通过 life_diary(action="write") 写入新条目（装了多个带日记功能的扩展时可按需关闭防重叠；已写好的日记照常可读）。',
          default: true,
          'x-hot': true,
        },
        'worlds.life.updateNoticeEnabled': {
          type: 'boolean',
          title: '主动播报扩展更新与新版本',
          description: '控制桌宠是否主动播报更新与新版本提醒（关闭后仅停止桌宠播报，启动及每 3 小时的只读版本检查仍会运行）。关闭期间错过的更新，重新打开后会在下次聊天时补说。',
          default: true,
          'x-hot': true,
        },
        'worlds.life.diaryDir': {
          type: 'string',
          title: '生活日记目录',
          description: '留空存在本机默认目录（life-diary）；填写路径可存到网盘或自定义文件夹，立即生效。',
          'x-hot': true,
        },
        'worlds.life.libraryDir': {
          type: 'string',
          title: '素材库目录',
          description: '留空存在本机默认目录（image-library）；填写路径可指定参考素材库外观参考图的存储位置，不会删除旧目录原文件。',
          'x-hot': true,
        },
        'worlds.life.dailyGiftCap': {
          type: 'integer',
          title: '每日零花钱赠与上限',
          description: '面板「给点零花钱」的每日软上限（元/天）。默认 500，调高可放宽，设为 0 则不限制。',
          minimum: 0,
          maximum: 100000,
          default: 500,
          'x-suffix': '元/天',
          'x-hot': true,
        },
        'worlds.life.autoSouvenirGiftPhoto': {
          type: 'boolean',
          title: '归途自动拍纪念品赠礼合照',
          description: '旅行归来后自动用纪念品拍一张赠礼合照。拍照不会送出实物。每趟最多自动拍 1 张，可在家园「旅行陈列角」手动补拍或重拍。',
          default: true,
        },
        'worlds.life.allowModelManageMedia': {
          type: 'boolean',
          title: '允许模型直接管理素材库与提示词模块',
          description: '默认关闭，每轮可省约 900 token；关闭后仍可在面板自由管理素材库与模块化提示词，且正常使用 life_photo 拍照。',
          default: false,
        },
        'worlds.life.workshopCatalogUrl': {
          type: 'string',
          title: '创意工坊在线索引地址',
          description: '指向公开创意工坊索引 catalog.json 的地址；仅在面板点击「工坊市场」刷新或安装时请求，留空则为纯离线模式。',
          'x-hot': true,
        },
        'worlds.life.dailyArticleQuota': {
          type: 'integer',
          title: '每日文章创作配额',
          description: '二期爱好「写一篇作品」每日可落盘 .md 的上限（默认 2，设为 0 关闭；可在「扩展 → 创作与偏好」热改）。',
          minimum: 0,
          maximum: 50,
          default: 2,
          'x-suffix': '篇/天',
        },
        'worlds.life.dailyImageQuota': {
          type: 'integer',
          title: '每日爱好生图配额',
          description: '二期爱好活动触发生图的每日上限（默认 3，设为 0 关闭；可在「扩展 → 创作与偏好」热改）。',
          minimum: 0,
          maximum: 50,
          default: 3,
          'x-suffix': '张/天',
        },
        'worlds.life.dlcCompanionEnabled': {
          type: 'boolean',
          title: '启用伴居与爱好系统（二期扩展）',
          description: '打开后解锁 6 大爱好、才艺赛事、伴居小宠与旅行归来系统，并主动推送一次爱好引导；关闭后相关工具/面板插槽完全隐藏，已写下的爱好与作品数据原样保留。显式保存为关闭时不会被默认值覆盖。',
          default: true,
          'x-hot': true,
        },
        'worlds.life.dlcCareerAcademyEnabled': {
          type: 'boolean',
          title: '启用三期职业学院（三期职业拓展）',
          description: '打开后解锁手作、烹饪、文字、影像四大专业的报名、上课、毕业考、教材器具与在家自习；关闭后相关工具完全隐藏，已购资产与学籍原样保留并在重开时顺延有效期。',
          default: false,
          'x-hot': true,
        },
        'worlds.life.curiosityHeartbeatMode': {
          type: 'string',
          title: '闲暇好奇心心跳模式',
          enum: ['off', 'shadow', 'active'],
          enumNames: [
            '关闭（不评估也不打扰）',
            '影子观察（只记录判断，不唤醒不打扰）',
            '正式开启（按每日次数上限与时段门控轻柔唤醒）',
          ],
          description: '在状态舒适且空闲时，纯本地零算力评估闲暇兴致。模型美元费用不可得（扩展不读取宿主账单日志），主动唤醒仅受每日次数上限（curiosityDailyCap）与时段/状态门控限制；默认「影子观察」不唤醒模型。',
          default: 'shadow',
          'x-hot': true,
        },
        'worlds.life.curiosityDailyCap': {
          type: 'integer',
          title: '闲暇心跳每日唤醒上限',
          description: '正式开启时，按当地自然日最多主动唤醒的次数（1–12，默认 6；仅实际送达后扣用）。',
          minimum: 1,
          maximum: 12,
          default: 6,
          'x-suffix': '次/天',
          'x-hot': true,
        },
        'worlds.life.curiosityDailyBudgetUsd': {
          type: 'number',
          title: '闲暇心跳旧美元预算（已停用，旧配置迁移识别值）',
          description: '模型美元费用不可得（扩展不读取宿主账单日志），该旧配置项不再按美元限流；保留默认 0.35 仅用于识别旧版省略此键的主动模式存档并在升级后先保守暂停。在面板确认改按每日次数上限或手动改为 0 后即直接按每日唤醒次数上限运行。',
          minimum: 0,
          maximum: 100,
          default: 0.35,
          'x-suffix': '美元/天',
          'x-hot': true,
        },
        'worlds.life.curiositySingleSpendCap': {
          type: 'integer',
          title: '闲暇单次自主消费软上限',
          description: '闲暇唤醒窗口内的单次自主消费软上限（元，默认 30）；同时受自有资金 15% 与保留 50 元生存底线联合约束，且绝不触碰零花钱。',
          minimum: 0,
          maximum: 500,
          default: 30,
          'x-suffix': '元/次',
          'x-hot': true,
        },
        'worlds.life.curiosityDailySpendCap': {
          type: 'integer',
          title: '闲暇每日自主消费总上限',
          description: '闲暇唤醒窗口内的每日自主消费总上限（元，默认 60）；按整数元下取整转整数分、14 天日桶与独立未结预占共同核算，只扣自有资金。',
          minimum: 0,
          maximum: 500,
          default: 60,
          'x-suffix': '元/天',
          'x-hot': true,
        },
      },
    },
  }];
}
