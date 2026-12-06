/**
 * 创意工坊 V1 —— 零宿主依赖的纯函数 Schema 校验与安全 ZIP 解析引擎。
 *
 * 供运行期 `src/workshop.ts` 与独立 CLI `scripts/verify-pack.mjs`（以及配套索引仓 CI）复用，
 * 保证本地自检、GitHub Actions 审包与客户端加载三处规则 100% 一致。
 *
 * 约束：
 *   - 零 `cortico/*` 依赖、零 TS `enum` / 构造参数属性，可由 Node 22+ 原生直接运行。
 *   - 物理白名单仅允许 `.json` / `.png` / `.jpg` / `.jpeg` / `.webp` / `.md`。
 */
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { extname, join, normalize, relative, resolve, sep } from 'node:path';
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import { SEEDS } from './farm.ts';
import {
  HOME_ITEM_TIER_LABEL,
  HOME_ROOM_LABEL,
  HOME_SLOT_LABEL,
  type HomeDecorItemDef,
  type HomeItemBonuses,
  type HomeItemTier,
  type HomeRoomId,
  type HomeSlotId,
} from './home-decor.ts';
import {
  ITEM_BUFF_SLOT_LABEL,
  MERGED_GLOBAL_CAPS,
  type ItemBuffSlot,
  type WorkbenchItemEffect,
} from './item-effects.ts';
import { CERTS, normalizeCityName, type JobCycleBonusSpec, type JobDef, type JobTier } from './jobs.ts';
import type { KnowledgeDomain } from './knowledge.ts';
import type { RecipeDef, WorkbenchRecipeDef, WorkbenchStation } from './recipes.ts';
import { ANIMALS } from './ranch.ts';
import { CITY_SPECIALTIES, EQUIP_CATALOG, type SkillDomain, type SpecialtyDef, type TownStallCategory } from './town-life.ts';
import type { CityArchetype, ClimateBand, StreetProfile } from './bridge.ts';

export const PERSONAL_NOTEBOOK_MOD_ID = 'personal_notebook';
export const PERSONAL_NOTEBOOK_MAX_RECIPES = 40;
export const PERSONAL_NOTEBOOK_DAILY_CAP = 2;

export const MOD_ID_RE = /^[a-z0-9][a-z0-9_-]{1,38}[a-z0-9]$/;
export const LOCAL_ID_RE = /^[a-z0-9][a-z0-9_-]{0,48}$/;
export const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export const ALLOWED_PACK_EXTS = new Set(['.json', '.png', '.jpg', '.jpeg', '.webp', '.md']);
export const IMAGE_PACK_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
export const SCRIPT_PACK_EXTS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.jsx', '.tsx',
  '.ps1', '.sh', '.bat', '.cmd', '.exe', '.dll', '.vbs', '.py', '.rb', '.php',
  '.so', '.dylib', '.wasm', '.jar', '.msi', '.com',
]);

export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;       // 2 MB
export const MAX_JSON_BYTES = 512 * 1024;           // 512 KB
export const MAX_MD_BYTES = 512 * 1024;             // 512 KB
export const MAX_PACK_TOTAL_BYTES = 20 * 1024 * 1024; // 20 MB
export const MAX_PACK_FILES = 120;

export const MAX_CITIES_PER_PACK = 3;
export const MAX_JOBS_PER_PACK = 16;
export const MAX_RECIPES_PER_PACK = 30;
export const MAX_FURNITURE_PER_PACK = 20;
export const MAX_PHOTOS_PER_PACK = 30;

export const MOD_SELL_PRICE_CAP = 260;
export const MOD_MOOD_GAIN_CAP = 10;
export const MOD_PHOTO_MOOD_GAIN_CAP = 4;
export const MOD_HUNGER_GAIN_CAP = 45;

export const RESERVED_CITY_IDS = new Set(['lanzhou', 'lanzhou-reedpond', 'beijing', 'own', 'default']);
export const RESERVED_CITY_NAMES = new Set(['兰州', '北京', '通用', '全部', '全国']);

export const VALID_ARCHETYPES = new Set<CityArchetype>([
  'coastal', 'watertown', 'historic', 'mountain', 'plateau', 'metropolis', 'town',
]);
export const VALID_CLIMATE_BANDS = new Set<ClimateBand>([
  'humid_south', 'dry_north', 'highland', 'subtropical', 'temperate',
]);
export const VALID_JOB_DOMAINS = new Set<SkillDomain>([
  'cooking', 'photo', 'writing', 'craft', 'labor', 'social', 'admin', 'driving', 'arts',
]);
export const VALID_KNOWLEDGE_DOMAINS = new Set<KnowledgeDomain>([
  'cooking', 'agri', 'craft', 'music', 'art', 'general',
]);
export const VALID_STATIONS = new Set<WorkbenchStation>([
  'tea', 'weave', 'photo', 'book', 'agro', 'music_studio', 'art_atelier',
]);
export const VALID_BUFF_SLOTS = new Set<ItemBuffSlot>([
  'aroma_drink', 'wear_carry', 'media_read', 'care_agri',
]);

const KNOWN_CERT_NAMES = new Set(CERTS.map((c) => c.name));
const KNOWN_EQUIP_IDS = new Set(EQUIP_CATALOG.map((e) => e.id));
const VALID_STALL_CATEGORIES = new Set<TownStallCategory>([
  'produce', 'food', 'craft', 'writing', 'photo', 'music_media', 'art_print',
]);
const PLANT_SEAFOOD_RE = /鱼|虾|蟹|贝|蚌|海鲜/;
const PLANT_HINT_RE = /植栽|种植|育苗|盆栽|种子|花土|堆肥|花肥|农艺|园艺|绿植|栽培|肥料|农田/;
const SLAUGHTER_HINT_RE = /屠宰|放血|活杀|杀鱼|宰杀|剥皮|活剥|血淋/;
const WIN_RESERVED_BASENAME_RE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$)$/i;

export const CORE_VERSION_FALLBACK = '2.2.1';

export function readCoreVersion(): string {
  try {
    const pkgPath = new URL('../package.json', import.meta.url);
    const parsed = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: string };
    return typeof parsed.version === 'string' && parsed.version.trim()
      ? parsed.version.trim()
      : CORE_VERSION_FALLBACK;
  } catch {
    return CORE_VERSION_FALLBACK;
  }
}

export function compareSemver(a: string, b: string): number {
  const parse = (s: string): { nums: [number, number, number]; pre: string[] } => {
    const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(s || '').trim());
    if (!m) return { nums: [0, 0, 0], pre: [] };
    return {
      nums: [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)],
      pre: m[4] ? m[4].split('.').filter(Boolean) : [],
    };
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] > pb.nums[i] ? 1 : -1;
  }
  if (pa.pre.length === 0 && pb.pre.length === 0) return 0;
  if (pa.pre.length === 0) return 1;
  if (pb.pre.length === 0) return -1;
  const maxPre = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < maxPre; i++) {
    const sa = pa.pre[i];
    const sb = pb.pre[i];
    if (sa === undefined) return -1;
    if (sb === undefined) return 1;
    const na = /^\d+$/.test(sa) ? Number(sa) : NaN;
    const nb = /^\d+$/.test(sb) ? Number(sb) : NaN;
    if (Number.isFinite(na) && Number.isFinite(nb)) {
      if (na !== nb) return na > nb ? 1 : -1;
    } else if (Number.isFinite(na) !== Number.isFinite(nb)) {
      return Number.isFinite(na) ? -1 : 1;
    } else if (sa !== sb) {
      return sa > sb ? 1 : -1;
    }
  }
  return 0;
}

export function makeModNsId(modId: string, localId: string): string {
  return `mod:${modId}:${localId}`;
}

export interface ModManifest {
  schemaVersion: number;
  modId: string;
  name: string;
  version: string;
  author?: string;
  description?: string;
  minCoreVersion?: string;
  tags?: string[];
  tokenImpact?: number;
}

export interface ModCitySpecialtyRaw {
  id: string;
  name: string;
  category?: 'pantry_dry' | 'tea_drink' | 'snack' | 'craft_mat' | 'souvenir';
  price?: number;
  useMode?: 'pantry' | 'drink' | 'snack' | 'snack_or_pantry' | 'collect_or_stall';
  pantryId?: string;
  pantryKind?: 'veg' | 'starch' | 'fruit' | 'herb' | 'craft_mat';
  foodGain?: number;
  funGain?: number;
  charges?: number;
  knowFirst?: number;
  stallCategory?: TownStallCategory;
  note?: string;
}

export interface ModCityDef {
  nsId: string;
  modId: string;
  id: string;
  name: string;
  archetype: CityArchetype;
  climateBand: ClimateBand;
  intro: string;
  streets: StreetProfile[];
  specialties: SpecialtyDef[];
  rules: string[];
}

export interface ModJobDef extends JobDef {
  nsId: string;
  modId: string;
  cityId?: string;
  knowledgeReq?: Partial<Record<KnowledgeDomain, number>>;
  customCycleBonus?: JobCycleBonusSpec;
}

export interface ModCustomRecipeRaw {
  id: string;
  kind?: 'dish' | 'workbench';
  name: string;
  tier?: 'simple' | 'chef' | 'feast';
  station?: WorkbenchStation;
  requireEquipment?: string[];
  knowledgeReq?: Partial<Record<KnowledgeDomain, number>>;
  ingredients: { id: string; qty: number }[];
  materialCostOwnCash?: number;
  baseSellPrice?: number;
  effects?: { hunger?: number; cozy?: number; focus?: number; pride?: number; fatigue?: number; gloom?: number };
  itemEffect?: WorkbenchItemEffect;
  stallTrack?: string;
  storyNote?: string;
  createdDate?: string;
}

export interface ModCustomRecipe extends ModCustomRecipeRaw {
  nsId: string;
  modId: string;
  kind: 'dish' | 'workbench';
  tier: 'simple' | 'chef' | 'feast';
  materialCostOwnCash: number;
  baseSellPrice: number;
  effects: { hunger: number; cozy: number; focus: number; pride: number };
}

export interface ModFurnitureDef extends HomeDecorItemDef {
  nsId: string;
  modId: string;
  localId: string;
}

export interface ModPhotoBlock {
  nsId: string;
  modId: string;
  id: string;
  title: string;
  takenDate?: string;
  cityTag?: string;
  sceneTag?: string;
  caption: string;
  storyText: string;
  moodHint?: { cozy?: number; focus?: number; pride?: number };
  assetFile?: string;
  assetAvailable: boolean;
  degradedReason?: string;
}

export interface PackSummaryCounts {
  cities: number;
  jobs: number;
  recipes: number;
  furniture: number;
  photos: number;
  tokenImpact: 0;
}

export interface PackVerifyValidated {
  cities: ModCityDef[];
  specialties: SpecialtyDef[];
  jobs: ModJobDef[];
  recipes: ModCustomRecipe[];
  furniture: ModFurnitureDef[];
  photos: ModPhotoBlock[];
}

export interface PackVerifyReport {
  status: 'ok' | 'warn' | 'error';
  modId: string;
  manifest: ModManifest | null;
  errors: string[];
  warnings: string[];
  summary: PackSummaryCounts;
  fileCount: number;
  sizeBytes: number;
  sha256: string;
  validated: PackVerifyValidated;
}

export function buildCoreIngredientRegistry(): {
  knownIds: Set<string>;
  priceLookup: (id: string) => number;
} {
  const knownIds = new Set<string>([
    ...SEEDS.map((s) => s.id),
    ...ANIMALS.map((a) => a.id),
    ...ANIMALS.map((a) => a.collectProductId).filter((x): x is string => Boolean(x)),
    ...ANIMALS.map((a) => a.harvestProductId).filter((x): x is string => Boolean(x)),
    ...CITY_SPECIALTIES.map((c) => c.pantryId || c.id),
    ...CITY_SPECIALTIES.map((c) => c.id),
    'fresh_veg',
  ]);
  const priceLookup = (id: string): number => (
    SEEDS.find((s) => s.id === id)?.price
    ?? ANIMALS.find((a) => a.id === id)?.price
    ?? CITY_SPECIALTIES.find((c) => c.id === id || c.pantryId === id)?.price
    ?? 6
  );
  return { knownIds, priceLookup };
}

/* ------------------------------------------------------------------ */
/* 零依赖安全 ZIP 解析与构造                                           */
/* ------------------------------------------------------------------ */

export interface SafeZipEntry {
  path: string;
  data: Buffer;
}

export interface SafeZipParseResult {
  ok: boolean;
  error?: string;
  entries: SafeZipEntry[];
  totalBytes: number;
}

function validateZipEntryPath(rawName: string): { ok: boolean; normalized?: string; isDir?: boolean; error?: string } {
  if (!rawName || rawName.includes('\0')) {
    return { ok: false, error: '压缩包内含空文件名或非法 NUL 字符。' };
  }
  const slashNorm = rawName.replace(/\\/g, '/');
  if (slashNorm.startsWith('/') || /^[a-zA-Z]:/.test(slashNorm)) {
    return { ok: false, error: `压缩包内含非法绝对路径：${rawName}` };
  }
  const isDir = slashNorm.endsWith('/');
  const segments = slashNorm.split('/').filter((s) => s.length > 0);
  for (const seg of segments) {
    if (seg === '..' || seg === '.') {
      return { ok: false, error: `压缩包内含危险路径穿越段：${rawName}` };
    }
  }
  if (segments.length === 0) {
    return { ok: true, normalized: '', isDir: true };
  }
  return { ok: true, normalized: segments.join('/'), isDir };
}

function isAllowedPackRelPath(relPath: string): { ok: boolean; reason?: string } {
  if (relPath === '.workshop-meta.json') {
    return { ok: false, reason: '压缩包内不允许预设受保护的 .workshop-meta.json 文件。' };
  }
  const segments = relPath.split('/');
  for (const seg of segments) {
    if (!seg || seg.startsWith('.')) {
      return { ok: false, reason: `不允许包含隐藏目录/文件或空路径段：${relPath}` };
    }
    if (seg.includes(':')) {
      return { ok: false, reason: `不允许路径包含非法字符「:」：${relPath}` };
    }
    const stem = seg.split('.')[0] ?? '';
    if (WIN_RESERVED_BASENAME_RE.test(seg) || WIN_RESERVED_BASENAME_RE.test(stem)) {
      return { ok: false, reason: `不允许使用系统保留设备文件名：${relPath}` };
    }
  }
  const base = segments[segments.length - 1] ?? '';
  const ext = extname(base).toLowerCase();
  if (!ext || SCRIPT_PACK_EXTS.has(ext) || !ALLOWED_PACK_EXTS.has(ext)) {
    return { ok: false, reason: `文件「${relPath}」不在零代码白名单（仅允许 .json/.png/.jpg/.jpeg/.webp/.md）内。` };
  }
  return { ok: true };
}

export function parseZipSafe(buf: Buffer): SafeZipParseResult {
  if (!Buffer.isBuffer(buf) || buf.length < 22) {
    return { ok: false, error: '无效的 .zip 文件（体积过小或格式损坏）。', entries: [], totalBytes: 0 };
  }
  if (buf.length > MAX_PACK_TOTAL_BYTES + 1024 * 1024) {
    return { ok: false, error: `压缩包体积超出上限（最大 ${Math.round(MAX_PACK_TOTAL_BYTES / 1024 / 1024)} MB）。`, entries: [], totalBytes: 0 };
  }

  // 查找 End of Central Directory (0x06054b50)
  const minOff = Math.max(0, buf.length - 65557);
  let eocdOff = -1;
  for (let i = buf.length - 22; i >= minOff; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) {
        eocdOff = i;
        break;
      }
    }
  }
  if (eocdOff < 0) {
    return { ok: false, error: '未找到有效的 ZIP 中央目录结尾标记。', entries: [], totalBytes: 0 };
  }

  const totalEntries = buf.readUInt16LE(eocdOff + 10);
  const cdSize = buf.readUInt32LE(eocdOff + 12);
  const cdOffset = buf.readUInt32LE(eocdOff + 16);
  if (cdOffset + cdSize > eocdOff) {
    return { ok: false, error: 'ZIP 中央目录偏移越界，文件已损坏。', entries: [], totalBytes: 0 };
  }
  if (totalEntries > MAX_PACK_FILES * 2) {
    return { ok: false, error: `压缩包内条目过多（>${MAX_PACK_FILES * 2}），已拦截。`, entries: [], totalBytes: 0 };
  }

  interface RawCdItem {
    relPath: string;
    method: number;
    crc: number;
    compSize: number;
    uncompSize: number;
    localHeaderOffset: number;
  }

  const rawItems: RawCdItem[] = [];
  let ptr = cdOffset;
  for (let idx = 0; idx < totalEntries; idx++) {
    if (ptr + 46 > cdOffset + cdSize || buf.readUInt32LE(ptr) !== 0x02014b50) {
      return { ok: false, error: 'ZIP 中央目录记录头损坏。', entries: [], totalBytes: 0 };
    }
    const verMade = buf.readUInt16LE(ptr + 4);
    const flags = buf.readUInt16LE(ptr + 8);
    const method = buf.readUInt16LE(ptr + 10);
    const crc = buf.readUInt32LE(ptr + 16);
    const compSize = buf.readUInt32LE(ptr + 20);
    const uncompSize = buf.readUInt32LE(ptr + 24);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const extAttr = buf.readUInt32LE(ptr + 38);
    const localHeaderOffset = buf.readUInt32LE(ptr + 42);

    if (ptr + 46 + nameLen + extraLen + commentLen > cdOffset + cdSize) {
      return { ok: false, error: 'ZIP 条目元信息越界。', entries: [], totalBytes: 0 };
    }
    if ((flags & 0x0001) !== 0) {
      return { ok: false, error: '不支持加密 ZIP 压缩包。', entries: [], totalBytes: 0 };
    }

    let rawName: string;
    const nameSlice = buf.subarray(ptr + 46, ptr + 46 + nameLen);
    if (flags & 0x0800) {
      rawName = nameSlice.toString('utf8');
    } else {
      try {
        rawName = new TextDecoder('gbk', { fatal: false }).decode(nameSlice);
      } catch {
        rawName = nameSlice.toString('utf8');
      }
    }
    ptr += 46 + nameLen + extraLen + commentLen;

    // 拦截 Unix 符号链接 (S_IFLNK = 0o120000)
    const unixMode = (extAttr >>> 16) & 0o170000;
    const hostOs = (verMade >>> 8) & 0xff;
    if ((hostOs === 3 || hostOs === 19 || unixMode !== 0) && unixMode === 0o120000) {
      return { ok: false, error: `压缩包内含禁止的符号链接：${rawName}`, entries: [], totalBytes: 0 };
    }

    const pathChk = validateZipEntryPath(rawName);
    if (!pathChk.ok) {
      return { ok: false, error: pathChk.error, entries: [], totalBytes: 0 };
    }
    if (pathChk.isDir || !pathChk.normalized) continue;

    // 忽略 macOS 资源分叉垃圾目录
    if (pathChk.normalized.startsWith('__MACOSX/') || pathChk.normalized.endsWith('/.DS_Store') || pathChk.normalized === '.DS_Store') {
      continue;
    }

    if (uncompSize > MAX_PACK_TOTAL_BYTES || compSize > MAX_PACK_TOTAL_BYTES) {
      return { ok: false, error: `条目「${pathChk.normalized}」声明体积超出总包上限 20 MB。`, entries: [], totalBytes: 0 };
    }

    rawItems.push({
      relPath: pathChk.normalized,
      method,
      crc,
      compSize,
      uncompSize,
      localHeaderOffset,
    });
  }

  if (rawItems.length === 0) {
    return { ok: false, error: '压缩包内没有任何文件。', entries: [], totalBytes: 0 };
  }

  // 若整个压缩包被单层文件夹包裹且内含 manifest.json，安全剥离该顶层前缀
  let stripPrefix = '';
  const topSegs = new Set(rawItems.map((it) => it.relPath.split('/')[0]));
  const hasRootManifest = rawItems.some((it) => it.relPath === 'manifest.json');
  if (!hasRootManifest && topSegs.size === 1) {
    const onlyTop = [...topSegs][0];
    if (rawItems.some((it) => it.relPath === `${onlyTop}/manifest.json`)) {
      stripPrefix = `${onlyTop}/`;
    }
  }

  const normalizedItems = rawItems.map((it) => ({
    ...it,
    relPath: stripPrefix && it.relPath.startsWith(stripPrefix)
      ? it.relPath.slice(stripPrefix.length)
      : it.relPath,
  }));

  if (normalizedItems.length > MAX_PACK_FILES) {
    return { ok: false, error: `风物包文件数量 ${normalizedItems.length} 超出上限 ${MAX_PACK_FILES}。`, entries: [], totalBytes: 0 };
  }

  // 解压前先逐条过白名单与体积预检
  let declaredTotal = 0;
  const seenPaths = new Set<string>();
  for (const it of normalizedItems) {
    if (!it.relPath) {
      return { ok: false, error: '压缩包内存在空路径条目。', entries: [], totalBytes: 0 };
    }
    const pathKey = it.relPath.toLowerCase();
    if (seenPaths.has(pathKey)) {
      return { ok: false, error: `压缩包内存在大小写/路径重复条目：${it.relPath}`, entries: [], totalBytes: 0 };
    }
    seenPaths.add(pathKey);
    const allow = isAllowedPackRelPath(it.relPath);
    if (!allow.ok) {
      return { ok: false, error: allow.reason, entries: [], totalBytes: 0 };
    }
    const ext = extname(it.relPath).toLowerCase();
    const singleLimit = ext === '.json'
      ? MAX_JSON_BYTES
      : ext === '.md'
        ? MAX_MD_BYTES
        : MAX_IMAGE_BYTES;
    if (it.uncompSize > singleLimit) {
      return {
        ok: false,
        error: `文件「${it.relPath}」超出单文件大小上限（${Math.round(singleLimit / 1024)} KB）。`,
        entries: [],
        totalBytes: 0,
      };
    }
    declaredTotal += it.uncompSize;
    if (declaredTotal > MAX_PACK_TOTAL_BYTES) {
      return { ok: false, error: '风物包解压后总体积超过 20 MB 上限。', entries: [], totalBytes: 0 };
    }
  }

  // 逐条实际解压并做防 Zip Bomb 硬截断 + CRC32 校验
  let actualTotal = 0;
  const entries: SafeZipEntry[] = [];
  for (const it of normalizedItems) {
    const lh = it.localHeaderOffset;
    if (lh + 30 > cdOffset || buf.readUInt32LE(lh) !== 0x04034b50) {
      return { ok: false, error: `条目「${it.relPath}」本地文件头损坏。`, entries: [], totalBytes: 0 };
    }
    const lfNameLen = buf.readUInt16LE(lh + 26);
    const lfExtraLen = buf.readUInt16LE(lh + 28);
    const dataStart = lh + 30 + lfNameLen + lfExtraLen;
    const dataEnd = dataStart + it.compSize;
    if (dataEnd > cdOffset) {
      return { ok: false, error: `条目「${it.relPath}」压缩数据区越界。`, entries: [], totalBytes: 0 };
    }
    const compSlice = buf.subarray(dataStart, dataEnd);
    const ext = extname(it.relPath).toLowerCase();
    const singleLimit = ext === '.json' ? MAX_JSON_BYTES : ext === '.md' ? MAX_MD_BYTES : MAX_IMAGE_BYTES;
    const remainingBudget = MAX_PACK_TOTAL_BYTES - actualTotal;
    const maxOutputLength = Math.min(singleLimit, remainingBudget);

    let out: Buffer;
    if (it.method === 0) {
      if (compSlice.length > maxOutputLength || compSlice.length !== it.uncompSize) {
        return { ok: false, error: `条目「${it.relPath}」实际体积超出安全上限或与头声明不符（疑似 Zip Bomb）。`, entries: [], totalBytes: 0 };
      }
      out = Buffer.from(compSlice);
    } else if (it.method === 8) {
      if (maxOutputLength <= 0) {
        if (it.uncompSize === 0 && compSlice.length <= 8) {
          try {
            out = inflateRawSync(compSlice, { maxOutputLength: 1 });
          } catch {
            return { ok: false, error: `条目「${it.relPath}」解压失败或已达总预算上限。`, entries: [], totalBytes: 0 };
          }
          if (out.length > 0) {
            return { ok: false, error: '风物包实际解压总体积超过 20 MB 上限。', entries: [], totalBytes: 0 };
          }
        } else {
          return { ok: false, error: '风物包实际解压总体积超过 20 MB 上限。', entries: [], totalBytes: 0 };
        }
      } else {
        try {
          out = inflateRawSync(compSlice, { maxOutputLength });
        } catch {
          return { ok: false, error: `条目「${it.relPath}」解压失败或实际膨胀体积超过上限（疑似 Zip Bomb）。`, entries: [], totalBytes: 0 };
        }
      }
      if (out.length !== it.uncompSize) {
        return { ok: false, error: `条目「${it.relPath}」声明大小与实际解压大小不一致，已拦截。`, entries: [], totalBytes: 0 };
      }
    } else {
      return { ok: false, error: `条目「${it.relPath}」使用了不支持的压缩方式(${it.method})，仅支持 Store/Deflate。`, entries: [], totalBytes: 0 };
    }

    if ((crc32(out) >>> 0) !== (it.crc >>> 0)) {
      return { ok: false, error: `条目「${it.relPath}」CRC32 校验不一致，压缩包已损坏。`, entries: [], totalBytes: 0 };
    }
    actualTotal += out.length;
    if (actualTotal > MAX_PACK_TOTAL_BYTES) {
      return { ok: false, error: '风物包实际解压总体积超过 20 MB 上限。', entries: [], totalBytes: 0 };
    }
    entries.push({ path: it.relPath, data: out });
  }

  return { ok: true, entries, totalBytes: actualTotal };
}

export function createZipBuffer(files: readonly { path: string; data: Buffer | string }[]): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const f of files) {
    const cleanPath = f.path.replace(/\\/g, '/').replace(/^\/+/, '');
    const nameBuf = Buffer.from(cleanPath, 'utf8');
    const rawBuf = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data, 'utf8');
    const compBuf = deflateRawSync(rawBuf);
    const useStore = compBuf.length >= rawBuf.length;
    const payload = useStore ? rawBuf : compBuf;
    const method = useStore ? 0 : 8;
    const crcVal = crc32(rawBuf) >>> 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x5421, 12);
    local.writeUInt32LE(crcVal, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE((3 << 8) | 20, 4); // Unix regular file
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0x5421, 14);
    cd.writeUInt32LE(crcVal, 16);
    cd.writeUInt32LE(payload.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    cd.writeUInt32LE(offset, 42);

    localParts.push(local, nameBuf, payload);
    cdParts.push(cd, nameBuf);
    offset += local.length + nameBuf.length + payload.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

/* ------------------------------------------------------------------ */
/* 五大纯 JSON 内容校验与平衡护栏                                       */
/* ------------------------------------------------------------------ */

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function clampFloat(raw: unknown, min: number, max: number, fallback = 0): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n * 1000) / 1000));
}

function stripEnergyKeys(obj: Record<string, unknown>, label: string, warnings: string[]): void {
  for (const bad of ['energy', 'energyGain', 'energyBoost', 'energyRestore']) {
    if (bad in obj && obj[bad] !== undefined && Number(obj[bad]) !== 0) {
      warnings.push(`${label} 含有禁止的回精力字段「${bad}」，已自动移除。`);
    }
    delete obj[bad];
  }
}

export function validateModContent(input: {
  modId: string;
  modDir?: string;
  availableFiles?: ReadonlyMap<string, number>;
  cities?: unknown[];
  jobs?: unknown[];
  recipes?: unknown[];
  furniture?: unknown[];
  photos?: unknown[];
  knownIngredientIds: ReadonlySet<string>;
  ingredientPriceLookup?: (id: string) => number;
  allowPersonalNotebook?: boolean;
}): {
  errors: string[];
  warnings: string[];
  validated: PackVerifyValidated;
} {
  const errors: string[] = [];
  const warnings: string[] = [];
  const modId = input.modId;
  const knownIngs = new Set<string>(input.knownIngredientIds);
  const dynamicPrices = new Map<string, number>();

  const validCities: ModCityDef[] = [];
  const validSpecialties: SpecialtyDef[] = [];
  const validJobs: ModJobDef[] = [];
  const validRecipes: ModCustomRecipe[] = [];
  const validFurniture: ModFurnitureDef[] = [];
  const validPhotos: ModPhotoBlock[] = [];

  // 1. cities.json
  const rawCities = Array.isArray(input.cities) ? input.cities : [];
  if (rawCities.length > MAX_CITIES_PER_PACK) {
    errors.push(`[${modId}] cities.json 城市数量 ${rawCities.length} 超出单包上限 ${MAX_CITIES_PER_PACK}。`);
  }
  const seenCityIds = new Set<string>();
  const seenCityNames = new Set<string>();
  for (const raw of rawCities.slice(0, MAX_CITIES_PER_PACK)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push(`[${modId}] cities.json 包含非法城市条目。`);
      continue;
    }
    const c = raw as Record<string, unknown>;
    const cid = String(c.id ?? '').trim();
    const rawCname = String(c.name ?? '').trim();
    const cname = rawCname.slice(0, 24);
    if (!cid || !LOCAL_ID_RE.test(cid)) {
      errors.push(`[${modId}] 城市 id「${cid}」不合法（仅允许小写字母/数字/下划线/连字符，1-49 位）。`);
      continue;
    }
    if (!cname) {
      errors.push(`[${modId}:${cid}] 城市缺少名称 name。`);
      continue;
    }
    if (rawCname.length > 24) {
      warnings.push(`[${modId}:${cid}] 城市名超出 24 字，已截断。`);
    }
    const normName = normalizeCityName(cname).slice(0, 24);
    if (!normName) {
      errors.push(`[${modId}:${cid}] 城市名「${cname}」规范化后为空，请使用完整城名。`);
      continue;
    }
    if (RESERVED_CITY_IDS.has(cid.toLowerCase()) || RESERVED_CITY_NAMES.has(normName)) {
      errors.push(`[${modId}:${cid}] 禁止冒名覆盖核心内置主城或保留城名「${cname}」。`);
      continue;
    }
    if (seenCityIds.has(cid) || seenCityNames.has(normName)) {
      errors.push(`[${modId}:${cid}] 城市 id 或城市名重复。`);
      continue;
    }
    seenCityIds.add(cid);
    seenCityNames.add(normName);

    const archetype = String(c.archetype ?? '').trim() as CityArchetype;
    if (!VALID_ARCHETYPES.has(archetype)) {
      errors.push(`[${modId}:${cid}] 城市 archetype「${archetype}」无效。`);
      continue;
    }
    const climateBand = String(c.climateBand ?? '').trim() as ClimateBand;
    if (!VALID_CLIMATE_BANDS.has(climateBand)) {
      errors.push(`[${modId}:${cid}] 城市 climateBand「${climateBand}」无效。`);
      continue;
    }
    let intro = String(c.intro ?? '').trim();
    if (!intro) {
      errors.push(`[${modId}:${cid}] 城市缺少简介 intro。`);
      continue;
    }
    if (intro.length > 120) {
      warnings.push(`[${modId}:${cid}] 城市简介超出 120 字，已截断。`);
      intro = intro.slice(0, 120);
    }

    const rawStreets = Array.isArray(c.streets) ? c.streets : [];
    if (rawStreets.length < 2 || rawStreets.length > 8) {
      errors.push(`[${modId}:${cid}] 城市街道数量须为 2–8 条（当前 ${rawStreets.length}）。`);
      continue;
    }
    const streets: StreetProfile[] = [];
    const seenStreet = new Set<string>();
    for (const stRaw of rawStreets) {
      if (typeof stRaw === 'string') {
        const sName = stRaw.trim().slice(0, 24);
        if (!sName || seenStreet.has(sName)) continue;
        seenStreet.add(sName);
        streets.push({ name: sName, desc: '', mods: {} });
      } else if (stRaw && typeof stRaw === 'object' && !Array.isArray(stRaw)) {
        const so = stRaw as Record<string, unknown>;
        const rawSName = String(so.name ?? '').trim();
        const sName = rawSName.slice(0, 24);
        if (!sName || seenStreet.has(sName)) continue;
        if (rawSName.length > 24) {
          warnings.push(`[${modId}:${cid}] 街道「${sName}」名称超出 24 字，已截断。`);
        }
        seenStreet.add(sName);
        let desc = String(so.desc ?? '').trim();
        if (desc.length > 80) {
          warnings.push(`[${modId}:${cid}] 街道「${sName}」简述超出 80 字，已截断。`);
          desc = desc.slice(0, 80);
        }
        const mods: Record<string, number> = {};
        if (so.mods && typeof so.mods === 'object' && !Array.isArray(so.mods)) {
          for (const mk of ['food', 'energy', 'clean', 'fun', 'social', 'know', 'fit', 'work'] as const) {
            const mv = Number((so.mods as Record<string, unknown>)[mk]);
            if (Number.isFinite(mv) && mv !== 0) {
              mods[mk] = clampInt(mv, -20, 20, 0);
            }
          }
        }
        streets.push({ name: sName, desc, mods });
      }
    }
    if (streets.length < 2) {
      errors.push(`[${modId}:${cid}] 有效街道不足 2 条。`);
      continue;
    }

    const rawSpecs = Array.isArray(c.specialties) ? c.specialties : [];
    if (rawSpecs.length > 10) {
      errors.push(`[${modId}:${cid}] 城市专属特产数量 ${rawSpecs.length} 超出上限 10。`);
      continue;
    }
    const citySpecs: SpecialtyDef[] = [];
    for (const spRaw of rawSpecs) {
      if (!spRaw || typeof spRaw !== 'object' || Array.isArray(spRaw)) continue;
      const spCopy = { ...(spRaw as Record<string, unknown>) };
      const sid = String(spCopy.id ?? '').trim();
      const sname = String(spCopy.name ?? '').trim().slice(0, 32);
      if (!sid || !LOCAL_ID_RE.test(sid) || !sname) {
        warnings.push(`[${modId}] 存在缺少合法 id 或 name 的特产条目，已跳过。`);
        continue;
      }
      const specText = `${sname} ${String(spCopy.note ?? '')}`;
      if (SLAUGHTER_HINT_RE.test(specText)) {
        warnings.push(`[${modId}:${cid}:${sid}] 特产描述含屠宰/血腥字样，已拦截。`);
        continue;
      }
      if ((/素食|纯素|植栽|植物/.test(specText) || PLANT_HINT_RE.test(specText)) && PLANT_SEAFOOD_RE.test(specText)) {
        warnings.push(`[${modId}:${cid}:${sid}] 素食/植物特产违反零水产字面红线（鱼/虾/蟹/贝/蚌），已拦截。`);
        continue;
      }
      stripEnergyKeys(spCopy, `[${modId}:${cid}:${sid}]`, warnings);
      const rawPrice = Number(spCopy.price);
      const price = clampInt(rawPrice, 8, 180, 18);
      if (Number.isFinite(rawPrice) && Math.round(rawPrice) !== price) {
        warnings.push(`[${modId}:${cid}:${sid}] 特产价格 ${rawPrice} 超出 8–180 元护栏，已钳制为 ${price} 元。`);
      }
      let funGain = Math.max(0, clampInt(spCopy.funGain, 0, MOD_MOOD_GAIN_CAP, 0));
      if (Number(spCopy.funGain) > MOD_MOOD_GAIN_CAP) {
        warnings.push(`[${modId}:${cid}:${sid}] 特产情绪增益超出 +${MOD_MOOD_GAIN_CAP}，已钳制。`);
      }
      const foodGain = Math.max(0, clampInt(spCopy.foodGain, 0, 35, 0));
      const cat = spCopy.category === 'pantry_dry' || spCopy.category === 'tea_drink' || spCopy.category === 'snack' || spCopy.category === 'craft_mat' || spCopy.category === 'souvenir'
        ? spCopy.category
        : 'pantry_dry';
      const useMode = spCopy.useMode === 'pantry' || spCopy.useMode === 'drink' || spCopy.useMode === 'snack' || spCopy.useMode === 'snack_or_pantry' || spCopy.useMode === 'collect_or_stall'
        ? spCopy.useMode
        : (cat === 'pantry_dry' || cat === 'craft_mat' ? 'pantry' : cat === 'tea_drink' ? 'drink' : cat === 'souvenir' ? 'collect_or_stall' : 'snack');
      const rawPantryId = typeof spCopy.pantryId === 'string' && spCopy.pantryId.trim()
        ? spCopy.pantryId.trim()
        : sid;
      const nsSpecId = makeModNsId(modId, sid);
      let pantryId = rawPantryId;
      if (!LOCAL_ID_RE.test(pantryId)) {
        warnings.push(`[${modId}:${cid}:${sid}] pantryId「${pantryId}」格式不合法，已回退为命名空间 ID。`);
        pantryId = nsSpecId;
      } else if (input.knownIngredientIds.has(pantryId)) {
        warnings.push(`[${modId}:${cid}:${sid}] 特产 pantryId「${pantryId}」与核心仓库原料重名，已改用隔离命名空间 ${nsSpecId} 防价格覆盖。`);
        pantryId = nsSpecId;
      }
      const pantryKind = spCopy.pantryKind === 'veg' || spCopy.pantryKind === 'starch' || spCopy.pantryKind === 'fruit' || spCopy.pantryKind === 'herb' || spCopy.pantryKind === 'craft_mat'
        ? spCopy.pantryKind
        : (cat === 'craft_mat' ? 'craft_mat' : 'herb');
      const stallCategory = spCopy.stallCategory === 'produce' || spCopy.stallCategory === 'food' || spCopy.stallCategory === 'craft' || spCopy.stallCategory === 'writing' || spCopy.stallCategory === 'photo' || spCopy.stallCategory === 'music_media' || spCopy.stallCategory === 'art_print'
        ? spCopy.stallCategory
        : (cat === 'craft_mat' ? 'craft' : cat === 'pantry_dry' ? 'produce' : 'food');
      const charges = clampInt(spCopy.charges, 1, 5, 1);
      const knowFirst = spCopy.knowFirst !== undefined ? clampInt(spCopy.knowFirst, 0, 1, 0) : undefined;
      const specDef: SpecialtyDef = {
        id: nsSpecId,
        city: normName,
        category: cat,
        name: sname,
        price,
        useMode,
        ...(useMode === 'pantry' || useMode === 'snack_or_pantry' ? { pantryId, pantryKind } : {}),
        ...(foodGain > 0 ? { foodGain } : {}),
        ...(funGain > 0 ? { funGain } : {}),
        ...(charges > 1 ? { charges } : {}),
        ...(knowFirst ? { knowFirst } : {}),
        stallCategory,
        note: String(spCopy.note ?? `${normName}风物特产`).trim().slice(0, 100),
      };
      citySpecs.push(specDef);
      validSpecialties.push(specDef);
      // 供同包 recipes.json 引用本包特产（单份摊薄成本用于价格护栏）
      const unitIngredientCost = Math.max(2, Math.round(price / charges));
      knownIngs.add(sid);
      knownIngs.add(pantryId);
      knownIngs.add(nsSpecId);
      if (!input.knownIngredientIds.has(sid)) {
        dynamicPrices.set(sid, unitIngredientCost);
      }
      dynamicPrices.set(pantryId, unitIngredientCost);
      dynamicPrices.set(nsSpecId, unitIngredientCost);
    }

    const rules = Array.isArray(c.rules)
      ? c.rules.map((r) => String(r ?? '').trim().slice(0, 60)).filter(Boolean).slice(0, 6)
      : [];

    validCities.push({
      nsId: makeModNsId(modId, cid),
      modId,
      id: cid,
      name: normName,
      archetype,
      climateBand,
      intro,
      streets,
      specialties: citySpecs,
      rules,
    });
  }

  const cityById = new Map(validCities.map((c) => [c.id, c]));

  // 2. jobs.json
  const rawJobs = Array.isArray(input.jobs) ? input.jobs : [];
  if (rawJobs.length > MAX_JOBS_PER_PACK) {
    errors.push(`[${modId}] jobs.json 职业数量 ${rawJobs.length} 超出单包上限 ${MAX_JOBS_PER_PACK}。`);
  }
  const seenJobIds = new Set<string>();
  for (const raw of rawJobs.slice(0, MAX_JOBS_PER_PACK)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const j = raw as Record<string, unknown>;
    const localId = String(j.id ?? '').trim();
    const name = String(j.name ?? '').trim().slice(0, 30);
    const domain = String(j.domain ?? '').trim() as SkillDomain;
    if (!localId || !LOCAL_ID_RE.test(localId) || !name) {
      warnings.push(`[${modId}] 职业条目缺少合法 id 或 name，已跳过。`);
      continue;
    }
    if (seenJobIds.has(localId)) {
      warnings.push(`[${modId}:${localId}] 职业 id 重复，已跳过。`);
      continue;
    }
    if (!VALID_JOB_DOMAINS.has(domain)) {
      warnings.push(`[${modId}:${localId}] 职业 domain「${domain}」不合法，已跳过。`);
      continue;
    }
    seenJobIds.add(localId);

    const certRaw = typeof j.cert === 'string' && j.cert.trim() ? j.cert.trim() : undefined;
    if (certRaw && !KNOWN_CERT_NAMES.has(certRaw)) {
      warnings.push(`[${modId}:${localId}] 引用未知证书「${certRaw}」，已跳过此职业。`);
      continue;
    }
    const equipRaw = typeof j.equip === 'string' && j.equip.trim() ? j.equip.trim() : undefined;
    if (equipRaw && !KNOWN_EQUIP_IDS.has(equipRaw)) {
      warnings.push(`[${modId}:${localId}] 引用未知装备「${equipRaw}」，已跳过此职业。`);
      continue;
    }

    const knowledgeReq: Partial<Record<KnowledgeDomain, number>> = {};
    let hasHighKnowReq = false;
    if (j.knowledgeReq && typeof j.knowledgeReq === 'object' && !Array.isArray(j.knowledgeReq)) {
      for (const [kd, kv] of Object.entries(j.knowledgeReq as Record<string, unknown>)) {
        if (!VALID_KNOWLEDGE_DOMAINS.has(kd as KnowledgeDomain)) continue;
        const val = clampInt(kv, 0, 100, 0);
        if (val > 0) {
          knowledgeReq[kd as KnowledgeDomain] = val;
          if (val >= 20) hasHighKnowReq = true;
        }
      }
    }

    const cityId = typeof j.cityId === 'string' && j.cityId.trim() ? j.cityId.trim() : undefined;
    let cityScope: string[] | undefined;
    if (cityId) {
      const targetCity = cityById.get(cityId);
      if (!targetCity) {
        warnings.push(`[${modId}:${localId}] 引用的 cityId「${cityId}」未在本包 cities.json 中声明，已跳过。`);
        continue;
      }
      cityScope = [targetCity.name];
    }

    const payCap = (!certRaw && !hasHighKnowReq) ? 160 : 420;
    const rawPay = Number(j.dailyPay ?? j.pay);
    const dailyPay = clampInt(rawPay, 30, payCap, 90);
    if (Number.isFinite(rawPay) && Math.round(rawPay) !== dailyPay) {
      warnings.push(`[${modId}:${localId}] 日薪 ${rawPay} 超出护栏（${!certRaw && !hasHighKnowReq ? '无证低门槛上限 160' : '30–420'}），已钳制为 ${dailyPay} 元。`);
    }

    const matCap = Math.min(90, Math.floor(dailyPay * 0.45));
    const rawMat = Number(j.materialCost ?? 0);
    const materialCost = clampInt(rawMat, 0, matCap, 0);
    if (Number.isFinite(rawMat) && Math.round(rawMat) > matCap) {
      warnings.push(`[${modId}:${localId}] 垫资 ${rawMat} 超出护栏（0–90 且 ≤ 日薪 45%），已钳制为 ${materialCost} 元。`);
    }

    let loadScore = 8;
    let customLoad: JobDef['load'] | undefined;
    if (typeof j.load === 'number') {
      loadScore = clampInt(j.load, 4, 18, 8);
      if (Math.round(j.load) !== loadScore) {
        warnings.push(`[${modId}:${localId}] 负荷 ${j.load} 超出 4–18 护栏，已钳制为 ${loadScore}。`);
      }
    } else if (j.load && typeof j.load === 'object' && !Array.isArray(j.load)) {
      const lo = j.load as Record<string, unknown>;
      customLoad = {
        energy: clampInt(lo.energy, 18, 52, 34),
        clean: clampInt(lo.clean, 6, 26, 16),
        fun: clampInt(lo.fun, 2, 18, 5),
        social: clampInt(lo.social, 0, 14, 0),
        food: clampInt(lo.food, 12, 30, 18),
        know: clampFloat(lo.know, 0, 2, 0.5),
      };
    }

    const tierRaw = String(j.tier ?? '').trim() as JobTier;
    const tier: JobTier = tierRaw === 'odd' || tierRaw === 'skilled' || tierRaw === 'certified' || tierRaw === 'professional'
      ? tierRaw
      : (certRaw ? 'certified' : dailyPay >= 165 ? 'skilled' : 'odd');

    const defaultMinutes = tier === 'odd' ? 210 : tier === 'skilled' ? 270 : tier === 'certified' ? 330 : 420;
    const minutes = clampInt(j.minutes, 120, 480, defaultMinutes);
    const placeRaw = String(j.place ?? '').trim();
    const place: JobDef['place'] = placeRaw === 'anywhere' || placeRaw === 'destination' || placeRaw === 'home'
      ? placeRaw
      : 'home';

    const load: JobDef['load'] = customLoad ?? {
      energy: Math.min(50, Math.max(20, 18 + loadScore * 2)),
      clean: Math.min(26, Math.max(8, 6 + loadScore)),
      fun: Math.min(12, Math.max(3, Math.round(loadScore / 3))),
      social: 0,
      food: Math.min(28, Math.max(14, 12 + Math.round(loadScore * 0.8))),
      know: tier === 'odd' ? 0 : tier === 'skilled' ? 0.5 : tier === 'certified' ? 1 : 1.5,
    };

    let customCycleBonus: JobCycleBonusSpec | undefined;
    if (j.cycleBonus && typeof j.cycleBonus === 'object' && !Array.isArray(j.cycleBonus)) {
      const cb = j.cycleBonus as Record<string, unknown>;
      const shifts = Math.round(Number(cb.cycleShifts ?? cb.shifts));
      const winDays = Math.round(Number(cb.windowDays ?? cb.days));
      const rawBonus = Number(cb.bonusAmount ?? cb.bonus);
      const maxMult = shifts === 3 && winDays === 4
        ? 0.8
        : shifts === 5 && winDays === 6
          ? 1.6
          : shifts === 7 && winDays === 9
            ? 2.6
            : 0;
      if (maxMult === 0) {
        warnings.push(`[${modId}:${localId}] cycleBonus 仅允许 (3班/4天、5班/6天、7班/9天) 三档，已忽略。`);
      } else {
        const bonusCap = Math.max(1, Math.round(dailyPay * maxMult));
        const bonusAmount = clampInt(rawBonus, 1, bonusCap, bonusCap);
        if (Number.isFinite(rawBonus) && Math.round(rawBonus) > bonusCap) {
          warnings.push(`[${modId}:${localId}] cycleBonus 奖金 ${rawBonus} 超出上限 ${bonusCap}，已钳制。`);
        }
        customCycleBonus = {
          groupKey: makeModNsId(modId, localId),
          cycleShifts: shifts,
          windowDays: winDays,
          bonusAmount,
        };
      }
    }

    const nsId = makeModNsId(modId, localId);
    validJobs.push({
      id: nsId,
      nsId,
      modId,
      name,
      tier,
      domain,
      pay: dailyPay,
      ...(certRaw ? { cert: certRaw } : {}),
      ...(equipRaw ? { equip: equipRaw } : {}),
      ...(typeof j.days === 'number' && j.days > 0 ? { days: clampInt(j.days, 0, 60, 0) } : {}),
      place,
      ...(materialCost > 0 ? { materialCost } : {}),
      ...(cityId ? { cityId } : {}),
      ...(cityScope ? { cities: cityScope } : {}),
      ...(Object.keys(knowledgeReq).length > 0 ? { knowledgeReq } : {}),
      ...(customCycleBonus ? { customCycleBonus } : {}),
      minutes,
      load,
      hasVariance: true,
    });
  }

  // 3. recipes.json
  const rawRecipes = Array.isArray(input.recipes) ? input.recipes : [];
  const recipeCap = input.allowPersonalNotebook ? PERSONAL_NOTEBOOK_MAX_RECIPES : MAX_RECIPES_PER_PACK;
  if (rawRecipes.length > recipeCap) {
    errors.push(`[${modId}] recipes.json 配方数量 ${rawRecipes.length} 超出上限 ${recipeCap}。`);
  }
  const seenRecipeIds = new Set<string>();
  for (const raw of rawRecipes.slice(0, recipeCap)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const rCopy = { ...(raw as Record<string, unknown>) };
    const r = rCopy as unknown as ModCustomRecipeRaw;
    const localId = String(r.id ?? '').trim();
    const name = String(r.name ?? '').trim().slice(0, 36);
    if (!localId || !LOCAL_ID_RE.test(localId) || !name) {
      warnings.push(`[${modId}] 配方缺少合法 id 或 name，已跳过。`);
      continue;
    }
    if (seenRecipeIds.has(localId)) {
      warnings.push(`[${modId}:${localId}] 配方 id 重复，已跳过。`);
      continue;
    }
    seenRecipeIds.add(localId);
    stripEnergyKeys(rCopy, `[${modId}:${localId}]`, warnings);

    const ingredients = Array.isArray(r.ingredients)
      ? r.ingredients
        .filter((x) => x && typeof x.id === 'string' && Number.isFinite(Number(x.qty)) && Number(x.qty) > 0)
        .map((x) => ({ id: x.id.trim(), qty: clampInt(x.qty, 1, 50, 1) }))
      : [];

    const unknownIds = ingredients.filter((x) => !knownIngs.has(x.id)).map((x) => x.id);
    if (unknownIds.length > 0) {
      warnings.push(`[${modId}:${localId}] 原料 ID 不在仓库或本包特产中（${unknownIds.join(', ')}），已跳过该配方。`);
      continue;
    }

    const materialCost = Math.max(0, clampInt(r.materialCostOwnCash, 0, 120, 0));
    let sellPrice = clampInt(r.baseSellPrice, 1, MOD_SELL_PRICE_CAP, 1);

    if (ingredients.length === 0 && materialCost <= 0) {
      warnings.push(`[${modId}:${localId}] 禁止空原料且零垫资刷钱，已拦截。`);
      continue;
    }

    const textCheck = `${name} ${typeof r.storyNote === 'string' ? r.storyNote : ''}`;
    if (SLAUGHTER_HINT_RE.test(textCheck)) {
      warnings.push(`[${modId}:${localId}] 配方描述含屠宰/血腥字样，已拦截。`);
      continue;
    }
    const isAgroOrPlant = r.station === 'agro' || (r.kind !== 'workbench' && PLANT_HINT_RE.test(textCheck));
    if (isAgroOrPlant && PLANT_SEAFOOD_RE.test(textCheck)) {
      warnings.push(`[${modId}:${localId}] 植物/农牧植栽类配方违反零水产字面红线（鱼/虾/蟹/贝/蚌），已拦截。`);
      continue;
    }

    const ingCost = ingredients.reduce(
      (sum, ing) => sum + ing.qty * Math.max(2, dynamicPrices.get(ing.id) ?? input.ingredientPriceLookup?.(ing.id) ?? 6),
      0,
    );
    const totalCost = Math.max(1, ingCost + materialCost);
    const maxAllowedPrice = Math.min(MOD_SELL_PRICE_CAP, Math.round(totalCost * 2.6));
    if (sellPrice > maxAllowedPrice) {
      warnings.push(`[${modId}:${localId}] 售价 ${sellPrice} 元超出上限 ${maxAllowedPrice} 元，已自动折算。`);
      sellPrice = maxAllowedPrice;
    }

    const rawFx = (r.effects && typeof r.effects === 'object' ? { ...r.effects } : {}) as Record<string, unknown>;
    stripEnergyKeys(rawFx, `[${modId}:${localId}:effects]`, warnings);
    let hunger = clampInt(rawFx.hunger, 0, MOD_HUNGER_GAIN_CAP, 0);
    if (Number.isFinite(Number(rawFx.hunger)) && Math.round(Number(rawFx.hunger)) > MOD_HUNGER_GAIN_CAP) {
      warnings.push(`[${modId}:${localId}] 饱腹 +${Math.round(Number(rawFx.hunger))} 超限，已钳制为 +${MOD_HUNGER_GAIN_CAP}。`);
    }
    let cozy = clampInt(rawFx.cozy, 0, 100, 0);
    let focus = clampInt(rawFx.focus, 0, 100, 0);
    let pride = clampInt(rawFx.pride, 0, 100, 0);
    const moodSum = cozy + focus + pride;
    if (moodSum > MOD_MOOD_GAIN_CAP) {
      const scale = MOD_MOOD_GAIN_CAP / moodSum;
      cozy = Math.floor(cozy * scale);
      focus = Math.floor(focus * scale);
      pride = Math.max(0, MOD_MOOD_GAIN_CAP - cozy - focus);
      warnings.push(`[${modId}:${localId}] 正面情绪总和 ${moodSum} 超限，已钳制为 <=+${MOD_MOOD_GAIN_CAP}。`);
    }

    const station: WorkbenchStation | undefined = r.kind === 'workbench'
      ? (VALID_STATIONS.has(r.station as WorkbenchStation) ? r.station : 'tea')
      : undefined;

    let requireEquipment: string[] | undefined;
    if (r.requireEquipment !== undefined) {
      if (Array.isArray(r.requireEquipment)) {
        const cleanEq: string[] = [];
        for (const eqRaw of r.requireEquipment) {
          const eqId = String(eqRaw ?? '').trim();
          if (eqId && KNOWN_EQUIP_IDS.has(eqId)) {
            if (!cleanEq.includes(eqId)) cleanEq.push(eqId);
          } else if (eqId) {
            warnings.push(`[${modId}:${localId}] 忽略未知装备前置「${eqId}」。`);
          }
        }
        if (cleanEq.length > 0) requireEquipment = cleanEq;
      } else {
        warnings.push(`[${modId}:${localId}] requireEquipment 须为字符串数组，已忽略非法值。`);
      }
    }

    let recipeKnowReq: Partial<Record<KnowledgeDomain, number>> | undefined;
    if (r.knowledgeReq && typeof r.knowledgeReq === 'object' && !Array.isArray(r.knowledgeReq)) {
      const kMap: Partial<Record<KnowledgeDomain, number>> = {};
      for (const [kd, kv] of Object.entries(r.knowledgeReq as Record<string, unknown>)) {
        if (!VALID_KNOWLEDGE_DOMAINS.has(kd as KnowledgeDomain)) continue;
        const val = clampInt(kv, 0, 100, 0);
        if (val > 0) kMap[kd as KnowledgeDomain] = val;
      }
      if (Object.keys(kMap).length > 0) recipeKnowReq = kMap;
    }

    const rawStallTrack = typeof r.stallTrack === 'string' ? r.stallTrack.trim() : '';
    const stallTrack = rawStallTrack && VALID_STALL_CATEGORIES.has(rawStallTrack as TownStallCategory)
      ? rawStallTrack
      : undefined;
    const storyNote = typeof r.storyNote === 'string' && r.storyNote.trim()
      ? r.storyNote.trim().slice(0, 160)
      : undefined;
    const createdDate = typeof r.createdDate === 'string' && r.createdDate.trim()
      ? r.createdDate.trim().slice(0, 32)
      : undefined;

    let validatedItemEffect: WorkbenchItemEffect | undefined;
    if (r.itemEffect && typeof r.itemEffect === 'object' && !Array.isArray(r.itemEffect)) {
      const ie = r.itemEffect as unknown as Record<string, unknown>;
      stripEnergyKeys(ie, `[${modId}:${localId}:itemEffect]`, warnings);
      const mdRaw = (ie.moodDelta && typeof ie.moodDelta === 'object' ? { ...(ie.moodDelta as Record<string, unknown>) } : {}) as Record<string, unknown>;
      let ieCozy = clampInt(mdRaw.cozy, 0, 100, 0);
      let ieFocus = clampInt(mdRaw.focus, 0, 100, 0);
      let iePride = clampInt(mdRaw.pride, 0, 100, 0);
      const ieSum = ieCozy + ieFocus + iePride;
      if (ieSum > MOD_MOOD_GAIN_CAP) {
        const sc = MOD_MOOD_GAIN_CAP / ieSum;
        ieCozy = Math.floor(ieCozy * sc);
        ieFocus = Math.floor(ieFocus * sc);
        iePride = Math.max(0, MOD_MOOD_GAIN_CAP - ieCozy - ieFocus);
        warnings.push(`[${modId}:${localId}] itemEffect 正面心情超限，已钳制为 <=+${MOD_MOOD_GAIN_CAP}。`);
      }
      let buffSpec: WorkbenchItemEffect['buff'];
      if (ie.buff && typeof ie.buff === 'object' && !Array.isArray(ie.buff)) {
        const b = ie.buff as Record<string, unknown>;
        const slot = String(b.slot ?? '').trim() as ItemBuffSlot;
        if (VALID_BUFF_SLOTS.has(slot)) {
          const durationHours = clampInt(b.durationHours, 12, 72, 24);
          if (Number(b.durationHours) !== durationHours) {
            warnings.push(`[${modId}:${localId}] itemEffect.buff 时效已钳制至 12–72h。`);
          }
          const safeMods: Record<string, number> = {};
          if (b.modifiers && typeof b.modifiers === 'object' && !Array.isArray(b.modifiers)) {
            for (const [mk, mv] of Object.entries(b.modifiers as Record<string, unknown>)) {
              const val = Number(mv);
              if (!Number.isFinite(val) || val <= 0) continue;
              if (mk === 'decayRelief' || mk === 'nightDecayRelief') safeMods[mk] = Math.min(0.12, val);
              else if (mk === 'loadRelief') safeMods[mk] = Math.min(0.12, val);
              else if (mk === 'knowledgeEfficiency') safeMods[mk] = Math.min(0.10, val);
              else if (mk === 'craftQualityBonus') safeMods[mk] = Math.min(0.08, val);
              else if (mk === 'gloomResist' || mk === 'coldNegativeResist') safeMods[mk] = Math.min(0.30, val);
              else if (mk === 'travelFatigueRelief') safeMods[mk] = Math.min(0.20, val);
              else if (mk.startsWith('know_') && VALID_KNOWLEDGE_DOMAINS.has(mk.slice(5) as KnowledgeDomain)) {
                safeMods[mk] = Math.min(0.10, val);
              }
            }
          }
          buffSpec = {
            buffId: makeModNsId(modId, String(b.buffId || localId)),
            slot,
            durationHours,
            summary: String(b.summary || `${name}（${ITEM_BUFF_SLOT_LABEL[slot]}）`).slice(0, 80),
            modifiers: safeMods,
          };
        } else {
          warnings.push(`[${modId}:${localId}] itemEffect.buff.slot「${slot}」不合法，已忽略该 Buff。`);
        }
      }
      validatedItemEffect = {
        moodDelta: {
          ...(ieCozy > 0 ? { cozy: ieCozy } : {}),
          ...(ieFocus > 0 ? { focus: ieFocus } : {}),
          ...(iePride > 0 ? { pride: iePride } : {}),
        },
        ...(buffSpec ? { buff: buffSpec } : {}),
        portable: ie.portable !== false,
        displayableInCabinet: Boolean(ie.displayableInCabinet),
        ...(Number.isFinite(Number(ie.foodGain)) && Number(ie.foodGain) > 0 ? { foodGain: clampInt(ie.foodGain, 1, 20, 10) } : {}),
      };
    }

    validRecipes.push({
      id: localId,
      nsId: makeModNsId(modId, localId),
      modId,
      name,
      kind: r.kind === 'workbench' ? 'workbench' : 'dish',
      ...(station ? { station } : {}),
      tier: r.tier === 'chef' || r.tier === 'feast' ? r.tier : 'simple',
      ...(requireEquipment ? { requireEquipment } : {}),
      ...(recipeKnowReq ? { knowledgeReq: recipeKnowReq } : {}),
      ingredients,
      materialCostOwnCash: materialCost,
      baseSellPrice: sellPrice,
      effects: { hunger, cozy, focus, pride },
      ...(validatedItemEffect ? { itemEffect: validatedItemEffect } : {}),
      ...(stallTrack ? { stallTrack } : {}),
      ...(storyNote ? { storyNote } : {}),
      ...(createdDate ? { createdDate } : {}),
    });
  }

  // 4. furniture.json
  const rawFurniture = Array.isArray(input.furniture) ? input.furniture : [];
  if (rawFurniture.length > MAX_FURNITURE_PER_PACK) {
    errors.push(`[${modId}] furniture.json 家居数量 ${rawFurniture.length} 超出单包上限 ${MAX_FURNITURE_PER_PACK}。`);
  }
  const seenFurnIds = new Set<string>();
  for (const raw of rawFurniture.slice(0, MAX_FURNITURE_PER_PACK)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const fCopy = { ...(raw as Record<string, unknown>) };
    const localId = String(fCopy.id ?? '').trim();
    const name = String(fCopy.name ?? '').trim().slice(0, 36);
    if (!localId || !LOCAL_ID_RE.test(localId) || !name) {
      warnings.push(`[${modId}] 家居条目缺少合法 id 或 name，已跳过。`);
      continue;
    }
    if (seenFurnIds.has(localId)) {
      warnings.push(`[${modId}:${localId}] 家居 id 重复，已跳过。`);
      continue;
    }
    stripEnergyKeys(fCopy, `[${modId}:${localId}]`, warnings);

    const room = String(fCopy.room ?? '').trim() as HomeRoomId;
    const slot = String(fCopy.slot ?? '').trim() as HomeSlotId;
    if (!Object.hasOwn(HOME_ROOM_LABEL, room)) {
      warnings.push(`[${modId}:${localId}] 家居 room「${room}」不合法，已跳过。`);
      continue;
    }
    if (!Object.hasOwn(HOME_SLOT_LABEL, slot)) {
      warnings.push(`[${modId}:${localId}] 家居 slot「${slot}」不合法，已跳过。`);
      continue;
    }
    const rawTier = String(fCopy.tier ?? 'basic').trim();
    const tier: HomeItemTier = rawTier === 'collector'
      ? 'collector'
      : rawTier === 'advanced'
        ? 'advanced'
        : 'starter';
    if (rawTier !== 'basic' && !Object.hasOwn(HOME_ITEM_TIER_LABEL, rawTier)) {
      warnings.push(`[${modId}:${localId}] 家居档位「${rawTier}」无效，按入门(basic)处理。`);
    }
    seenFurnIds.add(localId);

    const comfortCap = tier === 'starter' ? 10 : tier === 'advanced' ? 18 : 32;
    const priceMin = tier === 'starter' ? 120 : tier === 'advanced' ? 350 : 1000;
    const priceMax = tier === 'starter' ? 900 : tier === 'advanced' ? 2400 : 5000;
    const price = clampInt(fCopy.price, priceMin, priceMax, priceMin);
    if (Number.isFinite(Number(fCopy.price)) && Math.round(Number(fCopy.price)) !== price) {
      warnings.push(`[${modId}:${localId}] 家居售价 ${fCopy.price} 超出${HOME_ITEM_TIER_LABEL[tier]}档护栏(${priceMin}–${priceMax})，已钳制为 ${price} 元。`);
    }
    const comfort = clampInt(fCopy.comfort, 1, comfortCap, Math.min(comfortCap, 6));
    if (Number.isFinite(Number(fCopy.comfort)) && Math.round(Number(fCopy.comfort)) > comfortCap) {
      warnings.push(`[${modId}:${localId}] 家居舒适度 ${fCopy.comfort} 超出${HOME_ITEM_TIER_LABEL[tier]}档上限 ${comfortCap}，已钳制。`);
    }

    const bonuses: HomeItemBonuses = {};
    if (fCopy.bonuses && typeof fCopy.bonuses === 'object' && !Array.isArray(fCopy.bonuses)) {
      const bObj = { ...(fCopy.bonuses as Record<string, unknown>) };
      stripEnergyKeys(bObj, `[${modId}:${localId}:bonuses]`, warnings);
      const capPerItem = tier === 'starter' ? 0.08 : tier === 'advanced' ? 0.14 : 0.20;
      const capKeys = [
        ['decayRelief', capPerItem],
        ['nightDecayRelief', capPerItem],
        ['loadRelief', capPerItem],
        ['knowledgeEfficiency', Math.min(0.15, capPerItem)],
        ['craftQualityBonus', Math.min(0.12, capPerItem)],
        ['moodRecoveryBonus', tier === 'starter' ? 0.08 : tier === 'advanced' ? 0.14 : 0.20],
        ['foodEfficiencyBonus', tier === 'starter' ? 0.06 : tier === 'advanced' ? 0.10 : 0.15],
        ['cookTimeRelief', tier === 'starter' ? 0.06 : tier === 'advanced' ? 0.10 : 0.15],
        ['feastPriceBonus', tier === 'starter' ? 0.05 : tier === 'advanced' ? 0.08 : 0.12],
        ['pantryFreshnessBonus', tier === 'starter' ? 0.20 : tier === 'advanced' ? 0.35 : 0.50],
      ] as const;
      for (const [bk, bCap] of capKeys) {
        const rawV = Number(bObj[bk]);
        if (Number.isFinite(rawV) && rawV > 0) {
          const clamped = clampFloat(rawV, 0, bCap, 0);
          if (rawV > bCap) {
            warnings.push(`[${modId}:${localId}] 家居属性 ${bk}=${rawV} 超出单件上限 ${bCap}，已钳制。`);
          }
          bonuses[bk] = clamped;
        }
      }
    }

    const nsId = makeModNsId(modId, localId);
    validFurniture.push({
      id: nsId,
      nsId,
      modId,
      localId,
      room,
      slot,
      name,
      tier,
      price,
      comfort,
      effectText: String(fCopy.effectText ?? '创意工坊风物陈设').trim().slice(0, 80) || '创意工坊风物陈设',
      bonuses,
    });
  }

  // 5. photos.json
  const rawPhotos = Array.isArray(input.photos) ? input.photos : [];
  if (rawPhotos.length > MAX_PHOTOS_PER_PACK) {
    errors.push(`[${modId}] photos.json 照片数量 ${rawPhotos.length} 超出单包上限 ${MAX_PHOTOS_PER_PACK}。`);
  }
  const seenPhotoIds = new Set<string>();
  for (const raw of rawPhotos.slice(0, MAX_PHOTOS_PER_PACK)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const p = raw as Record<string, unknown>;
    const localId = String(p.id ?? '').trim();
    const title = String(p.title ?? '').trim();
    const caption = String(p.caption ?? '').trim();
    const storyText = String(p.storyText ?? '').trim();
    if (!localId || !LOCAL_ID_RE.test(localId) || !title) {
      warnings.push(`[${modId}] 照片块缺少合法 id 或 title，已跳过。`);
      continue;
    }
    if (seenPhotoIds.has(localId)) {
      warnings.push(`[${modId}:${localId}] 照片 id 重复，已跳过。`);
      continue;
    }
    seenPhotoIds.add(localId);

    const assetFile = typeof p.assetFile === 'string' && p.assetFile.trim() ? p.assetFile.trim().replace(/\\/g, '/') : undefined;
    let assetAvailable = false;
    let degradedReason: string | undefined;
    if (assetFile) {
      const ext = extname(assetFile).toLowerCase();
      if (!assetFile.startsWith('assets/') || assetFile.includes('..') || !IMAGE_PACK_EXTS.has(ext)) {
        degradedReason = '图片路径须位于 assets/ 下且为白名单图片格式，已降级为纯文字纪念卡';
        warnings.push(`[${modId}:${localId}] ${degradedReason}`);
      } else if (input.availableFiles) {
        const fSize = input.availableFiles.get(assetFile);
        if (fSize === undefined) {
          degradedReason = `照片文件丢失（${assetFile}），已降级为纯文字纪念卡`;
          warnings.push(`[${modId}:${localId}] ${degradedReason}`);
        } else if (fSize <= 0 || fSize > MAX_IMAGE_BYTES) {
          degradedReason = `照片文件为空或超过 2 MB（${assetFile}），已降级为纯文字纪念卡`;
          warnings.push(`[${modId}:${localId}] ${degradedReason}`);
        } else {
          assetAvailable = true;
        }
      } else if (input.modDir) {
        const rootAbs = resolve(input.modDir);
        const fullPath = resolve(rootAbs, assetFile);
        if (!fullPath.startsWith(rootAbs + sep) && fullPath !== rootAbs) {
          degradedReason = '图片路径越界，已降级为纯文字纪念卡';
          warnings.push(`[${modId}:${localId}] ${degradedReason}`);
        } else if (!existsSync(fullPath)) {
          degradedReason = `照片文件丢失（${assetFile}），已降级为纯文字纪念卡`;
          warnings.push(`[${modId}:${localId}] ${degradedReason}`);
        } else {
          try {
            const rootReal = realpathSync(rootAbs);
            const fullReal = realpathSync(fullPath);
            const st = lstatSync(fullPath);
            if ((fullReal.startsWith(rootReal + sep) || fullReal === rootReal) && !st.isSymbolicLink() && st.isFile() && st.size > 0 && st.size <= MAX_IMAGE_BYTES) {
              assetAvailable = true;
            } else {
              degradedReason = `照片文件损坏、超限或存在越界符号链接（${assetFile}），已降级为纯文字纪念卡`;
              warnings.push(`[${modId}:${localId}] ${degradedReason}`);
            }
          } catch {
            degradedReason = `照片文件无法读取（${assetFile}），已降级为纯文字纪念卡`;
            warnings.push(`[${modId}:${localId}] ${degradedReason}`);
          }
        }
      } else {
        degradedReason = '未定位工坊目录，暂作纯文字纪念卡';
      }
    }

    const mh = (p.moodHint && typeof p.moodHint === 'object' && !Array.isArray(p.moodHint))
      ? (p.moodHint as Record<string, unknown>)
      : {};
    let cozy = clampInt(mh.cozy, 0, 100, 0);
    let focus = clampInt(mh.focus, 0, 100, 0);
    let pride = clampInt(mh.pride, 0, 100, 0);
    const mhSum = cozy + focus + pride;
    if (mhSum > MOD_PHOTO_MOOD_GAIN_CAP) {
      const sc = MOD_PHOTO_MOOD_GAIN_CAP / mhSum;
      cozy = Math.floor(cozy * sc);
      focus = Math.floor(focus * sc);
      pride = Math.max(0, MOD_PHOTO_MOOD_GAIN_CAP - cozy - focus);
      warnings.push(`[${modId}:${localId}] 照片 moodHint 总增 ${mhSum} 超出 +${MOD_PHOTO_MOOD_GAIN_CAP}，已钳制。`);
    }

    validPhotos.push({
      nsId: makeModNsId(modId, localId),
      modId,
      id: localId,
      title: title.slice(0, 30),
      takenDate: typeof p.takenDate === 'string' ? p.takenDate.trim().slice(0, 32) : undefined,
      cityTag: typeof p.cityTag === 'string' ? p.cityTag.trim().slice(0, 24) : undefined,
      sceneTag: typeof p.sceneTag === 'string' ? p.sceneTag.trim().slice(0, 24) : undefined,
      caption: (caption || title).slice(0, 160),
      storyText: (storyText || caption || title).slice(0, 400),
      moodHint: { cozy, focus, pride },
      assetFile,
      assetAvailable,
      ...(degradedReason ? { degradedReason } : {}),
    });
  }

  return {
    errors,
    warnings,
    validated: {
      cities: validCities,
      specialties: validSpecialties,
      jobs: validJobs,
      recipes: validRecipes,
      furniture: validFurniture,
      photos: validPhotos,
    },
  };
}

/* ------------------------------------------------------------------ */
/* 目录 / ZIP 全量校验入口（供客户端加载器、importZip 与 CLI 复用）    */
/* ------------------------------------------------------------------ */

export interface VerifyPackOptions {
  expectedModId?: string;
  coreVersion?: string;
  knownIngredientIds?: ReadonlySet<string>;
  ingredientPriceLookup?: (id: string) => number;
}

function emptyReport(modId: string, errors: string[], warnings: string[] = []): PackVerifyReport {
  return {
    status: errors.length > 0 ? 'error' : warnings.length > 0 ? 'warn' : 'ok',
    modId,
    manifest: null,
    errors,
    warnings,
    summary: { cities: 0, jobs: 0, recipes: 0, furniture: 0, photos: 0, tokenImpact: 0 },
    fileCount: 0,
    sizeBytes: 0,
    sha256: '',
    validated: { cities: [], specialties: [], jobs: [], recipes: [], furniture: [], photos: [] },
  };
}

function verifyPackFromEntries(input: {
  modIdHint: string;
  modDir?: string;
  entries: ReadonlyArray<{ relPath: string; size: number; readBuffer: () => Buffer }>;
  sha256: string;
  opts?: VerifyPackOptions;
}): PackVerifyReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const coreVer = input.opts?.coreVersion || readCoreVersion();
  const coreIngs = input.opts?.knownIngredientIds || input.opts?.ingredientPriceLookup
    ? {
        knownIds: input.opts.knownIngredientIds ?? buildCoreIngredientRegistry().knownIds,
        priceLookup: input.opts.ingredientPriceLookup ?? buildCoreIngredientRegistry().priceLookup,
      }
    : buildCoreIngredientRegistry();

  let fileCount = 0;
  let sizeBytes = 0;
  const fileSizes = new Map<string, number>();
  const fileReaders = new Map<string, () => Buffer>();

  for (const ent of input.entries) {
    const rel = ent.relPath.replace(/\\/g, '/');
    if (rel === '.workshop-meta.json') continue; // 底座元信息不计入包正文
    fileCount += 1;
    sizeBytes += ent.size;
    fileSizes.set(rel, ent.size);
    fileReaders.set(rel, ent.readBuffer);

    const pathChk = isAllowedPackRelPath(rel);
    if (!pathChk.ok) {
      errors.push(pathChk.reason || `发现非法路径：${rel}`);
      continue;
    }
    const ext = extname(rel).toLowerCase();
    const singleLimit = ext === '.json' ? MAX_JSON_BYTES : ext === '.md' ? MAX_MD_BYTES : MAX_IMAGE_BYTES;
    if (ent.size > singleLimit) {
      errors.push(`文件「${rel}」体积 ${ent.size} 字节超出上限 ${singleLimit} 字节。`);
    }
  }

  if (fileCount > MAX_PACK_FILES) {
    errors.push(`风物包文件总数 ${fileCount} 超出上限 ${MAX_PACK_FILES}。`);
  }
  if (sizeBytes > MAX_PACK_TOTAL_BYTES) {
    errors.push(`风物包总体积 ${sizeBytes} 字节超出上限 ${MAX_PACK_TOTAL_BYTES} 字节（20 MB）。`);
  }

  let modId = input.modIdHint;
  const isNotebook = modId === PERSONAL_NOTEBOOK_MOD_ID;
  let manifest: ModManifest | null = null;

  const readJson = (rel: string, required = false): unknown => {
    const reader = fileReaders.get(rel);
    if (!reader) {
      if (required) errors.push(`缺少必填文件 ${rel}。`);
      return undefined;
    }
    try {
      return JSON.parse(reader().toString('utf8'));
    } catch {
      errors.push(`${rel} 不是合法的 JSON 格式。`);
      return undefined;
    }
  };

  if (fileReaders.has('manifest.json')) {
    const rawMf = readJson('manifest.json', true);
    if (rawMf && typeof rawMf === 'object' && !Array.isArray(rawMf)) {
      const m = rawMf as Record<string, unknown>;
      const mId = String(m.modId ?? '').trim();
      const mName = String(m.name ?? '').trim();
      const mVer = String(m.version ?? '').trim();
      const sv = Number(m.schemaVersion);
      if (sv !== 1 && sv !== 2) {
        errors.push(`manifest.json 的 schemaVersion（${String(m.schemaVersion)}）不受支持，仅支持 1 或 2。`);
      }
      if (!mId || (!MOD_ID_RE.test(mId) && mId !== PERSONAL_NOTEBOOK_MOD_ID)) {
        errors.push(`manifest.json 的 modId「${mId}」不合法（需 3–40 位小写字母/数字/_/-）。`);
      } else {
        if (input.opts?.expectedModId && mId !== input.opts.expectedModId) {
          errors.push(`manifest.json 的 modId「${mId}」与目录名「${input.opts.expectedModId}」不一致。`);
        }
        modId = mId;
      }
      if (!mName) errors.push('manifest.json 缺少 name。');
      if (!mVer) {
        errors.push('manifest.json 缺少 version。');
      } else if (mVer.length > 32 || !SEMVER_RE.test(mVer)) {
        errors.push(`manifest.json 的 version「${mVer}」不合法，须为严格 semver（如 1.0.0 或 1.0.0-beta.1，≤32 位）。`);
      }
      if (m.minCoreVersion !== undefined) {
        const minVer = String(m.minCoreVersion).trim();
        if (minVer) {
          if (!/^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(minVer)) {
            errors.push(`manifest.json 的 minCoreVersion「${minVer}」格式不合法，须为明确版本号（如 2.2.0）。`);
          } else if (compareSemver(minVer, coreVer) > 0) {
            errors.push(`风物包要求底座版本 >= ${minVer}，当前版本为 ${coreVer}。`);
          }
        }
      }
      if (m.tokenImpact !== undefined && Number(m.tokenImpact) !== 0) {
        errors.push(`V1 纯 JSON 内容包禁止新增模型 Token（tokenImpact 必须为 0，当前为 ${String(m.tokenImpact)}）。`);
      }
      manifest = {
        schemaVersion: sv === 2 ? 2 : 1,
        modId: mId || modId,
        name: (mName || modId).slice(0, 40),
        version: mVer || '1.0.0',
        author: typeof m.author === 'string' ? m.author.trim().slice(0, 40) : undefined,
        description: typeof m.description === 'string' ? m.description.trim().slice(0, 240) : undefined,
        minCoreVersion: typeof m.minCoreVersion === 'string' ? m.minCoreVersion.trim() : undefined,
        tags: Array.isArray(m.tags) ? m.tags.map((t) => String(t).trim().slice(0, 20)).filter(Boolean).slice(0, 8) : undefined,
        tokenImpact: 0,
      };
    } else if (rawMf !== undefined) {
      errors.push('manifest.json 根节点必须为对象。');
    }
  } else if (isNotebook) {
    manifest = {
      schemaVersion: 1,
      modId: PERSONAL_NOTEBOOK_MOD_ID,
      name: '个人自创私房笔记本',
      version: '1.0.0',
      author: '大肥鱼',
      tokenImpact: 0,
    };
  } else {
    errors.push('缺少必填文件 manifest.json。');
  }

  const readArrField = (file: string, key: string): unknown[] => {
    if (!fileReaders.has(file)) return [];
    const parsed = readJson(file, false);
    if (parsed === undefined) return [];
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>)[key])) {
      return (parsed as Record<string, unknown>)[key] as unknown[];
    }
    errors.push(`${file} 缺少数组字段「${key}」。`);
    return [];
  };

  const citiesRaw = readArrField('cities.json', 'cities');
  const jobsRaw = readArrField('jobs.json', 'jobs');
  const recipesRaw = readArrField('recipes.json', 'recipes');
  const furnitureRaw = readArrField('furniture.json', 'furniture');
  const photosRaw = readArrField('photos.json', 'photos');

  const contentRes = validateModContent({
    modId: modId || 'unknown_mod',
    modDir: input.modDir,
    availableFiles: fileSizes,
    cities: citiesRaw,
    jobs: jobsRaw,
    recipes: recipesRaw,
    furniture: furnitureRaw,
    photos: photosRaw,
    knownIngredientIds: coreIngs.knownIds,
    ingredientPriceLookup: coreIngs.priceLookup,
    allowPersonalNotebook: isNotebook,
  });

  errors.push(...contentRes.errors);
  warnings.push(...contentRes.warnings);

  const summary: PackSummaryCounts = {
    cities: contentRes.validated.cities.length,
    jobs: contentRes.validated.jobs.length,
    recipes: contentRes.validated.recipes.length,
    furniture: contentRes.validated.furniture.length,
    photos: contentRes.validated.photos.length,
    tokenImpact: 0,
  };

  return {
    status: errors.length > 0 ? 'error' : warnings.length > 0 ? 'warn' : 'ok',
    modId: modId || 'unknown_mod',
    manifest,
    errors,
    warnings,
    summary,
    fileCount,
    sizeBytes,
    sha256: input.sha256,
    validated: contentRes.validated,
  };
}

export function verifyPackDir(packDir: string, opts?: VerifyPackOptions): PackVerifyReport {
  const absRoot = resolve(packDir);
  if (!existsSync(absRoot)) {
    return emptyReport(opts?.expectedModId || 'unknown_mod', [`目录不存在：${packDir}`]);
  }
  const rootStat = lstatSync(absRoot);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    return emptyReport(opts?.expectedModId || 'unknown_mod', [`目标不是合法普通目录（禁止符号链接）：${packDir}`]);
  }

  const errors: string[] = [];
  const entries: { relPath: string; size: number; readBuffer: () => Buffer }[] = [];
  const hash = createHash('sha256');
  let walkedCount = 0;
  let walkedBytes = 0;

  const walk = (dir: string) => {
    const items = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const item of items) {
      const full = join(dir, item.name);
      const st = lstatSync(full);
      const rel = relative(absRoot, full).split(sep).join('/');
      if (st.isSymbolicLink()) {
        errors.push(`风物包内禁止包含符号链接：${rel}`);
        continue;
      }
      if (st.isDirectory()) {
        if (item.name.startsWith('.')) {
          errors.push(`风物包内禁止包含隐藏目录：${rel}`);
          continue;
        }
        walk(full);
      } else if (st.isFile()) {
        if (rel === '.workshop-meta.json') {
          entries.push({ relPath: rel, size: st.size, readBuffer: () => readFileSync(full) });
          continue;
        }
        walkedCount += 1;
        if (walkedCount > MAX_PACK_FILES) {
          errors.push(`风物包文件数量超出上限 ${MAX_PACK_FILES}。`);
          return;
        }
        const pathChk = isAllowedPackRelPath(rel);
        if (!pathChk.ok) {
          errors.push(pathChk.reason || `非法文件：${rel}`);
          continue;
        }
        const ext = extname(rel).toLowerCase();
        const singleLimit = ext === '.json' ? MAX_JSON_BYTES : ext === '.md' ? MAX_MD_BYTES : MAX_IMAGE_BYTES;
        if (st.size > singleLimit) {
          errors.push(`文件「${rel}」体积 ${st.size} 字节超出上限 ${singleLimit} 字节。`);
          continue;
        }
        walkedBytes += st.size;
        if (walkedBytes > MAX_PACK_TOTAL_BYTES) {
          errors.push('风物包总体积超出 20 MB 上限。');
          return;
        }
        const buf = readFileSync(full);
        entries.push({
          relPath: rel,
          size: st.size,
          readBuffer: () => buf,
        });
        hash.update(rel);
        hash.update('\0');
        hash.update(buf);
      } else {
        errors.push(`风物包内含非普通文件节点：${rel}`);
      }
    }
  };

  walk(absRoot);
  const hint = opts?.expectedModId || normalize(absRoot).split(sep).pop() || 'unknown_mod';
  if (errors.length > 0) {
    return emptyReport(hint, errors);
  }
  return verifyPackFromEntries({
    modIdHint: hint,
    modDir: absRoot,
    entries,
    sha256: hash.digest('hex'),
    opts,
  });
}

export function verifyPackZip(zipPathOrBuf: string | Buffer, opts?: VerifyPackOptions): PackVerifyReport {
  let buf: Buffer;
  try {
    buf = Buffer.isBuffer(zipPathOrBuf) ? zipPathOrBuf : readFileSync(zipPathOrBuf);
  } catch (e) {
    return emptyReport(opts?.expectedModId || 'unknown_mod', [`读取 .zip 文件失败：${(e as Error).message}`]);
  }
  const sha = createHash('sha256').update(buf).digest('hex');
  const parsed = parseZipSafe(buf);
  if (!parsed.ok) {
    return emptyReport(opts?.expectedModId || 'unknown_mod', [parsed.error || '压缩包校验失败。']);
  }
  return verifyPackFromEntries({
    modIdHint: opts?.expectedModId || 'unknown_mod',
    entries: parsed.entries.map((e) => ({
      relPath: e.path,
      size: e.data.length,
      readBuffer: () => e.data,
    })),
    sha256: sha,
    opts,
  });
}
