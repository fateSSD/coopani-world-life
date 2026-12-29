/**
 * 共享参考素材库（目录即库）+ 三档留影策略与冷却设置。
 *
 * 目录约定（**设置在库外面**，2026-11-18 改）：
 *   <dataDir>/image-library-settings.json   ← 三档策略与冷却，固定在 dataDir
 *
 *   <dataDir>/image-library/                ← 素材，可被 `libraryDir` 配置指到别处
 *     .seeded
 *     characters/<id>/entry.json + ref-*.png
 *     outfits/<id>/entry.json + ref-*.png
 *     scenes/<id>/entry.json + ref-*.png
 *     props/<id>/entry.json + ref-*.png
 *
 * 设置为什么不跟库走：用户换保存目录时，以为只是换个地方存图；
 * 如果设置也跟着搬，留影策略会悄悄回到默认，她拍照的频率就变了 —— 而他找不到原因。
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { extname, join } from 'node:path';

export type LibraryCategory = 'characters' | 'outfits' | 'scenes' | 'props';
export const LIBRARY_CATEGORIES: LibraryCategory[] = ['characters', 'outfits', 'scenes', 'props'];

export const LIBRARY_CATEGORY_LABEL: Record<LibraryCategory, string> = {
  characters: '人物',
  outfits: '服饰',
  scenes: '场景',
  props: '道具',
};

const PROTECTED_OUTFIT_COMPOUNDS = /和服|和风|暖和|柔和|温和|加绒|加厚|加长|加大|加肥|加宽|加棉|百搭|混搭|穿搭|内搭|外搭|配饰|配色|配件|配套|搭配|配货|调配|配药|修配|装配/g;

function splitOutfitTokens(raw: string): string[] {
  const masked: string[] = [];
  const safe = String(raw ?? '').replace(PROTECTED_OUTFIT_COMPOUNDS, (m) => {
    const idx = masked.length;
    masked.push(m);
    return `\u0000${idx}\u0000`;
  });
  return safe
    .split(/[,，、;；/|+\s]+|(?:搭配|配上|加上|配以|以及|与)|(?<=[\p{Unified_Ideograph}a-zA-Z0-9\u0000]{2})(?:配|搭|和|加)(?=[\p{Unified_Ideograph}a-zA-Z0-9\u0000])/gu)
    .map((x) => x.replace(/\u0000(\d+)\u0000/g, (_, i) => masked[Number(i)] ?? '').trim())
    .filter(Boolean);
}

function outfitTokenCovered(token: string, matched: readonly LibraryEntry[]): boolean {
  const tl = token.toLowerCase();
  if (!tl) return true;
  for (const e of matched) {
    const keys = [e.name, ...e.aliases, ...e.tags].filter(Boolean).map((k) => k.toLowerCase());
    if (keys.some((k) => k === tl || (k.length >= 2 && (tl.includes(k) || (tl.length >= 2 && k.includes(tl)))))) {
      return true;
    }
  }
  return false;
}

export type OutfitSlot =
  | 'set'
  | 'top'
  | 'bottom'
  | 'outerwear'
  | 'shoes'
  | 'socks'
  | 'scarf'
  | 'headwear'
  | 'glasses'
  | 'earrings'
  | 'necklace'
  | 'wrist'
  | 'bag'
  | 'accessory';

/** 模型管理工具维持原契约，细分部位由用户在换装间整理。 */
export const MODEL_OUTFIT_SLOTS: readonly OutfitSlot[] = [
  'set', 'top', 'bottom', 'outerwear', 'shoes', 'socks', 'scarf', 'headwear', 'bag', 'accessory',
];
export const OUTFIT_SLOTS: readonly OutfitSlot[] = [...MODEL_OUTFIT_SLOTS, 'glasses', 'earrings', 'necklace', 'wrist'];

export const OUTFIT_SLOT_LABEL: Record<OutfitSlot, string> = {
  set: '整套穿搭',
  top: '上衣',
  bottom: '裤子/裙子',
  outerwear: '外套',
  shoes: '鞋子',
  socks: '袜子',
  scarf: '围巾/披肩',
  headwear: '发饰/帽子',
  glasses: '眼镜',
  earrings: '耳饰',
  necklace: '项链',
  wrist: '腕饰',
  bag: '包包',
  accessory: '其他配饰',
};

export function normalizeOutfitSlot(raw: unknown): OutfitSlot | undefined {
  const s = String(raw ?? '').trim() as OutfitSlot;
  return OUTFIT_SLOTS.includes(s) ? s : undefined;
}

export type LibraryEntryOrigin = 'seed' | 'user' | 'migration';

/** 内置种子角色大肥鱼默认占位外观；用于区分无 origin 历史条目的 seed 占位与用户内容。 */
export const SEED_CHARACTER_APPEARANCE = '蓝白配色的可爱二次元少女大肥鱼，眼神灵动，带着标志性鱼尾发饰';

export interface LibraryEntry {
  id: string;
  category: LibraryCategory;
  /** 仅 category === 'outfits' 时区分穿搭部位，便于多单品自由拼搭；缺省视作整套 'set'。 */
  slot?: OutfitSlot;
  name: string;
  aliases: string[];
  tags: string[];
  appearance: string;
  /** 条目来源：seed 占位 / 用户保存 / 老档身份迁移；无此字段的历史条目按 seed 常量区分。 */
  origin?: LibraryEntryOrigin;
  images: string[];
  imagePreviews?: string[];
  /** 换装间只用首图。版本与预览来自同一次读取，覆盖原文件也能识别。 */
  version?: string;
  updatedAt: string;
}

export type PhotoPolicyMode = 'off' | 'milestone' | 'active';

export interface LibrarySettings {
  policy: PhotoPolicyMode;
  cooldownMin: number;
  lastShotAt: string;
}

const DEFAULT_SETTINGS: LibrarySettings = {
  policy: 'milestone',
  cooldownMin: 60,
  lastShotAt: '',
};

const POLICY_LABEL: Record<PhotoPolicyMode, string> = {
  off: '静默',
  milestone: '重要时刻',
  active: '积极留影',
};

const normList = (v?: string[] | string): string[] => {
  if (!v) return [];
  const raw = Array.isArray(v) ? v : String(v).split(/[,，、\n]/);
  return [...new Set(raw.map((s) => String(s).trim()).filter(Boolean))];
};

const slugId = (name: string): string => {
  const ascii = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (ascii.length >= 2) return ascii.slice(0, 40);
  return `entry-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
};

const mimeToExt = (mime: string): string => {
  const m = mime.toLowerCase();
  if (m.includes('jpeg') || m.includes('jpg')) return '.jpg';
  if (m.includes('webp')) return '.webp';
  return '.png';
};

const extToMime = (file: string): string => {
  const e = extname(file).toLowerCase();
  if (e === '.jpg' || e === '.jpeg') return 'image/jpeg';
  if (e === '.webp') return 'image/webp';
  return 'image/png';
};

export const atomicWriteJson = (file: string, data: unknown): void => {
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 6)}`;
  try {
    writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    renameSync(tmp, file);
  } finally {
    if (existsSync(tmp)) {
      try { rmSync(tmp, { force: true }); } catch { /* 保留原始写入异常 */ }
    }
  }
};

export class ImageLibrary {
  private readonly defaultRootDir: string;
  private readonly dataDir: string;
  public rootDir: string;
  /**
   * **设置固定放在 `dataDir` 下，不跟素材库根目录走**（2026-11-18 改）。
   *
   * 原来它在 `rootDir/settings.json`。用户把保存目录从 A 改到 B 之后，
   * 新目录没有这个文件 → 留影策略（主动 / 里程碑 / 静默 + 冷却分钟）悄悄回到默认。
   * 配置页只写了「改完立即生效；不会自动删旧目录里的文件」，**没说设置会跟着重置** ——
   * 用户以为只是换个地方存图，结果她拍照的频率变了，也找不到原因。
   *
   * 设置是「这个扩展的偏好」，不是「这套素材的属性」，所以它不该跟着库搬家。
   */
  private readonly settingsFile: string;
  private seededFile: string;

  constructor(dataDir: string, libraryDir = '') {
    this.dataDir = dataDir;
    this.defaultRootDir = join(dataDir, 'image-library');
    this.rootDir = this.defaultRootDir;
    this.settingsFile = join(dataDir, 'image-library-settings.json');
    this.seededFile = join(this.rootDir, '.seeded');
    this.configure(libraryDir);
  }

  /**
   * 切换素材库根目录（留空回退默认 `<dataDir>/image-library`）。
   * 若目标目录创建失败，保留当前可用目录并返回错误信息，避免把扩展搞挂。
   */
  configure(libraryDir = ''): { dir: string; problem: string | null } {
    const want = String(libraryDir ?? '').trim();
    const target = want || this.defaultRootDir;
    try {
      mkdirSync(target, { recursive: true });
      for (const cat of LIBRARY_CATEGORIES) {
        mkdirSync(join(target, cat), { recursive: true });
      }
      this.rootDir = target;
      /* `settingsFile` 不在这里动 —— 它固定在 `dataDir` 下，见字段注释。 */
      this.seededFile = join(target, '.seeded');
      this.migrateSettingsIfNeeded(target);
      this.seedDefaultsIfNeeded();
      return { dir: this.rootDir, problem: null };
    } catch (e) {
      return { dir: this.rootDir, problem: `素材库目录不可用（${(e as Error).message}），暂沿用 ${this.rootDir}` };
    }
  }

  /**
   * 旧版本的设置放在 `<库目录>/settings.json`。搬一次过来，别让升级的人丢设置。
   *
   * 只在新位置**还没有**文件时搬 —— 搬过一次之后，用户在新位置改的东西不会被旧文件覆盖。
   * 搬失败就用默认值，不拦着启动（一个设置文件不值得把扩展搞挂）。
   */
  private migrateSettingsIfNeeded(target: string): void {
    if (existsSync(this.settingsFile)) return;
    const legacy = join(target, 'settings.json');
    if (!existsSync(legacy)) return;
    try {
      const raw = JSON.parse(readFileSync(legacy, 'utf8'));
      atomicWriteJson(this.settingsFile, { ...DEFAULT_SETTINGS, ...raw });
    } catch {
      /* 读不动/写不动都退回默认，下一次 `getSettings()` 会补一份 */
    }
  }

  private seedDefaultsIfNeeded(): void {
    if (existsSync(this.seededFile)) return;
    const seeds: Array<{
      category: LibraryCategory;
      id: string;
      name: string;
      aliases: string[];
      tags: string[];
      appearance: string;
    }> = [
      {
        category: 'characters',
        id: 'big-fish',
        name: '大肥鱼',
        aliases: ['肥鱼', '小鱼'],
        tags: ['主角'],
        appearance: SEED_CHARACTER_APPEARANCE,
      },
      {
        category: 'outfits',
        id: 'home-knit',
        name: '居家服',
        aliases: ['舒适居家服', '浅色针织衫', '居家便装', '居家服系围裙'],
        tags: ['居家'],
        appearance: '米白色宽松软糯针织开衫配居家短裤，舒适自然',
      },
      {
        category: 'outfits',
        id: 'casual-out',
        name: '日常便装',
        aliases: ['出门逛街装', '出门便装', '得体日常装', '轻松外出装', '休闲毛衣或风衣', '文艺外套', '休闲外套'],
        tags: ['出门'],
        appearance: '浅卡其色风衣配百褶裙与小皮鞋，清爽干净的日常外出穿搭',
      },
      {
        category: 'outfits',
        id: 'sportswear',
        name: '运动速干装与跑鞋',
        aliases: ['运动服'],
        tags: ['运动'],
        appearance: '轻便透气运动短T恤配运动短裤与慢跑鞋',
      },
      {
        category: 'outfits',
        id: 'sleepwear',
        name: '睡衣',
        aliases: ['浴袍或宽松睡衣', '宽松浴服'],
        tags: ['休息'],
        appearance: '浅蓝色棉质宽松睡衣，领口柔和',
      },
      {
        category: 'scenes',
        id: 'reed-pond',
        name: '滨河木栈道',
        aliases: ['南滨河路水边', '白塔山长椅', '河边草坪', '滨河跑道'],
        tags: ['户外', '兰州'],
        appearance: '黄河边木栈道与沿河绿道，水面泛着微光，远处可见铁桥与对岸山梁',
      },
      {
        category: 'scenes',
        id: 'corner-cafe',
        name: '街角咖啡馆',
        aliases: ['临水茶室', '街角小店或茶馆'],
        tags: ['休闲', '饮品'],
        appearance: '木质暖光街角咖啡馆，靠窗原木小桌，阳光透过玻璃窗洒在桌面',
      },
      {
        category: 'scenes',
        id: 'home-room',
        name: '家里书桌旁',
        aliases: ['自家厨房', '家里餐桌', '家里客厅与书桌', '家里沙发或床边', '卧室床铺'],
        tags: ['家里'],
        appearance: '温馨整洁的小屋室内，木质书桌与暖黄台灯，窗边挂着浅色窗帘',
      },
      {
        category: 'props',
        id: 'coffee-book',
        name: '手冲咖啡和书',
        aliases: ['书本与笔记本', '热茶和小点心'],
        tags: ['饮品', '阅读'],
        appearance: '陶瓷马克杯装着热咖啡，旁边摊开一本纸质书与钢笔',
      },
      {
        category: 'props',
        id: 'sketchbook',
        name: '画板与水彩笔',
        aliases: ['展览导览单'],
        tags: ['艺术'],
        appearance: '木质便携画板夹着水彩纸，旁边放着便携水彩盒与画笔',
      },
    ];

    const nowIso = new Date().toISOString();
    for (const s of seeds) {
      const dir = join(this.rootDir, s.category, s.id);
      if (existsSync(join(dir, 'entry.json'))) continue;
      mkdirSync(dir, { recursive: true });
      const entry: LibraryEntry = {
        id: s.id,
        category: s.category,
        name: s.name,
        aliases: s.aliases,
        tags: s.tags,
        appearance: s.appearance,
        origin: 'seed',
        images: [],
        updatedAt: nowIso,
      };
      atomicWriteJson(join(dir, 'entry.json'), entry);
    }
    if (!existsSync(this.settingsFile)) {
      atomicWriteJson(this.settingsFile, { ...DEFAULT_SETTINGS });
    }
    writeFileSync(this.seededFile, nowIso, 'utf8');
  }

  private readEntry(category: LibraryCategory, id: string, includePreviews: boolean): LibraryEntry | null {
    const dir = join(this.rootDir, category, id);
    const file = join(dir, 'entry.json');
    if (!existsSync(file)) return null;
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8'));
      const images: string[] = Array.isArray(raw.images)
        ? raw.images.filter((x: unknown) => typeof x === 'string' && !x.includes('..') && existsSync(join(dir, x)))
        : [];
      const slot = category === 'outfits' ? normalizeOutfitSlot(raw.slot) : undefined;
      const origin = raw.origin === 'seed' || raw.origin === 'user' || raw.origin === 'migration'
        ? raw.origin as LibraryEntryOrigin
        : undefined;
      const entry: LibraryEntry = {
        id: String(raw.id || id),
        category,
        ...(slot ? { slot } : {}),
        name: String(raw.name || id),
        aliases: Array.isArray(raw.aliases) ? raw.aliases.map(String) : [],
        tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
        appearance: String(raw.appearance || ''),
        ...(origin ? { origin } : {}),
        images,
        updatedAt: String(raw.updatedAt || ''),
      };
      if (includePreviews) {
        const previews = images.slice(0, 2).map((img) => {
          try {
            const buf = readFileSync(join(dir, img));
            return `data:${extToMime(img)};base64,${buf.toString('base64')}`;
          } catch {
            return '';
          }
        });
        // 老档首图缺失不能把第二张冒充成首图。
        const first = images[0] === raw.images?.[0] ? previews[0] : '';
        if (first) entry.imagePreviews = previews.filter(Boolean);
        entry.version = createHash('sha256')
          .update(JSON.stringify([entry.category, entry.id, entry.slot, entry.name, entry.appearance, images[0]]))
          .update(first || '').digest('hex');
      }
      return entry;
    } catch {
      return null;
    }
  }

  getForDressing(category: LibraryCategory, id: string): LibraryEntry | null {
    if (!LIBRARY_CATEGORIES.includes(category) || typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id)) return null;
    const entry = this.readEntry(category, id, true);
    return entry?.id === id ? entry : null;
  }

  list(category?: LibraryCategory, includePreviews = false): LibraryEntry[] {
    const cats = category ? [category] : LIBRARY_CATEGORIES;
    const out: LibraryEntry[] = [];
    for (const cat of cats) {
      const catDir = join(this.rootDir, cat);
      if (!existsSync(catDir)) continue;
      let dirs: string[] = [];
      try {
        dirs = readdirSync(catDir, { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => d.name)
          .sort();
      } catch {
        dirs = [];
      }
      for (const id of dirs) {
        const e = this.readEntry(cat, id, includePreviews);
        if (e) out.push(e);
      }
    }
    return out;
  }

  search(query: string, category?: LibraryCategory): LibraryEntry[] {
    const q = String(query || '').trim().toLowerCase();
    const all = this.list(category, false);
    if (!q) return all;
    return all.filter((e) =>
      e.id.toLowerCase().includes(q)
      || e.name.toLowerCase().includes(q)
      || e.aliases.some((a) => a.toLowerCase().includes(q))
      || e.tags.some((t) => t.toLowerCase().includes(q))
      || e.appearance.toLowerCase().includes(q));
  }

  matchByHint(category: LibraryCategory, hint?: string | null): LibraryEntry | null {
    const h = String(hint || '').trim();
    if (!h) return null;
    const entries = this.list(category, false);
    const exact = entries.find((e) => e.id === h || e.name === h) ?? entries.find((e) => e.aliases.includes(h));
    if (exact) return exact;
    const hl = h.toLowerCase();
    return entries.find((e) =>
      e.id.toLowerCase() === hl
      || e.tags.some((t) => t.toLowerCase() === hl)
      || e.name.toLowerCase().includes(hl)
      || hl.includes(e.name.toLowerCase())
      || e.aliases.some((a) => a.toLowerCase().includes(hl) || hl.includes(a.toLowerCase()))) ?? null;
  }

  /** 文字和主脸共用同一条目。命中无图角色时不能借用别人的脸。 */
  matchCharacter(botName?: string): LibraryEntry | null {
    const entries = this.list('characters');
    const key = botName?.trim().toLowerCase();
    if (key) {
      const named = entries.find((e) => e.name.toLowerCase() === key || e.id.toLowerCase() === key)
        ?? entries.find((e) => e.aliases.some((a) => a.toLowerCase() === key));
      if (named) return named;
    }
    // 旧库往往只给唯一的自建角色传过图，没有登记 botName。
    const pictured = entries.filter((e) => e.images.length);
    if (pictured.length === 1) return pictured[0];
    return entries.find((e) => e.tags.includes('主角')) ?? (entries.length === 1 ? entries[0] : null);
  }

  /**
   * 自由搭配匹配服饰条目：从 `hint` 拆出的片段或整句同时匹配多部位单品（上衣/下装/外套/鞋子/袜子/围巾/配饰），
   * 每个非 `set` 部位至多挑 1 件，按部位顺序返回；若命中整套搭配 + 散件配饰/鞋袜，也可叠搭返回。
   */
  matchOutfitEntries(hint?: string | null, opts?: { excludeShoes?: boolean }): LibraryEntry[] {
    const raw = String(hint || '').trim();
    if (!raw) return [];
    const outfits = (this.list('outfits', false))
      .filter((e) => !(opts?.excludeShoes && e.slot === 'shoes'));
    if (!outfits.length) return [];

    const tokens = [
      raw,
      ...splitOutfitTokens(raw),
    ];
    const uniqTokens = [...new Set(tokens)];
    const rawLow = raw.toLowerCase();

    const scored: Array<{ entry: LibraryEntry; score: number }> = [];
    for (const e of outfits) {
      let best = 0;
      const nmLow = e.name.toLowerCase();
      const idLow = e.id.toLowerCase();
      const aliasLows = e.aliases.map((a) => a.toLowerCase()).filter(Boolean);
      const tagLows = e.tags.map((t) => t.toLowerCase()).filter(Boolean);
      for (const tok of uniqTokens) {
        const tl = tok.toLowerCase();
        if (!tl) continue;
        if (e.id === tok || e.name === tok || e.aliases.includes(tok)) {
          best = Math.max(best, 100);
          continue;
        }
        if (idLow === tl) {
          best = Math.max(best, 95);
          continue;
        }
        if (nmLow === tl || aliasLows.includes(tl)) {
          best = Math.max(best, 90);
          continue;
        }
        if (tagLows.includes(tl)) {
          best = Math.max(best, 85);
          continue;
        }
        if (nmLow.length >= 2 && (rawLow.includes(nmLow) || tl.includes(nmLow) || (tl.length >= 2 && nmLow.includes(tl)))) {
          const overlap = Math.min(20, Math.min(nmLow.length, tl.includes(nmLow) || nmLow.includes(tl) ? tl.length : rawLow.length));
          best = Math.max(best, 60 + overlap);
        }
        for (const al of aliasLows) {
          if (al.length >= 2 && (rawLow.includes(al) || tl.includes(al) || (tl.length >= 2 && al.includes(tl)))) {
            const overlap = Math.min(20, Math.min(al.length, tl.includes(al) || al.includes(tl) ? tl.length : rawLow.length));
            best = Math.max(best, 55 + overlap);
          }
        }
        for (const tagLow of tagLows) {
          // 标签双向包含匹配：既支持「社区理疗康复师」命中「社区理疗康复师工作服」，也支持 3+ 字标签反向命中活动全称，避免 2 字泛标签误撞复合词
          const tagInQuery = tagLow.length >= 3 && (rawLow.includes(tagLow) || tl.includes(tagLow));
          const queryInTag = tagLow.length >= 2 && tl.length >= 2 && tagLow.includes(tl);
          if (tagInQuery || queryInTag) {
            const overlap = Math.min(20, Math.min(tagLow.length, queryInTag ? tl.length : rawLow.length));
            best = Math.max(best, 50 + overlap);
          }
        }
      }
      if (best > 0) scored.push({ entry: e, score: best });
    }
    if (!scored.length) return [];
    scored.sort((a, b) => b.score - a.score);

    const bySlot = new Map<OutfitSlot, LibraryEntry>();
    for (const { entry } of scored) {
      const slot: OutfitSlot = entry.slot ?? 'set';
      if (!bySlot.has(slot)) bySlot.set(slot, entry);
    }

    const picked: LibraryEntry[] = [];
    for (const slot of OUTFIT_SLOTS) {
      const hit = bySlot.get(slot);
      if (hit) picked.push(hit);
    }
    return picked;
  }

  formatOutfitText(outfitHint?: string | null, opts?: { excludeShoes?: boolean }): string {
    const raw = String(outfitHint ?? '').trim();
    if (!raw) return '';
    const excludeShoes = Boolean(opts?.excludeShoes);
    const shoeRe = /(?:皮鞋|跑鞋|慢跑鞋|运动鞋|板鞋|拖鞋|凉鞋|乐福鞋|靴|鞋)/;
    const stripShoePhrases = (text: string): string => String(text ?? '')
      .replace(/(?:配|与|搭)?[^，、＋\s]*(?:皮鞋|跑鞋|慢跑鞋|运动鞋|板鞋|拖鞋|凉鞋|乐福鞋|靴|鞋)/g, '')
      .replace(/^[，、＋\s配与搭]+|[，、＋\s配与搭]+$/g, '')
      .replace(/[，、＋]{2,}/g, (m) => m[0])
      .trim();
    const outfitsRaw = this.matchOutfitEntries(raw, opts);
    const outfits = excludeShoes
      ? outfitsRaw.map((o) => {
          if ((o.slot ?? 'set') !== 'set') return o;
          const name = /(?:皮鞋|跑鞋|慢跑鞋|运动鞋|板鞋|拖鞋|凉鞋|乐福鞋|靴|鞋)/.test(o.name) ? stripShoePhrases(o.name) : o.name;
          const appearance = /(?:皮鞋|跑鞋|慢跑鞋|运动鞋|板鞋|拖鞋|凉鞋|乐福鞋|靴|鞋)/.test(o.appearance) ? stripShoePhrases(o.appearance) : o.appearance;
          return { ...o, name: name || '整套穿搭', appearance };
        })
      : outfitsRaw;
    if (outfits.length > 0) {
      const pieces = outfits.map((o) => (o.appearance ? `${o.name}（${o.appearance}）` : o.name));
      const seenExtra = new Set<string>();
      for (const tok of splitOutfitTokens(raw)) {
        if (excludeShoes && shoeRe.test(tok)) continue;
        if (!seenExtra.has(tok) && !outfitTokenCovered(tok, outfits)) {
          seenExtra.add(tok);
          pieces.push(excludeShoes ? stripShoePhrases(tok) : tok);
        }
      }
      return pieces.filter(Boolean).join('＋');
    }
    if (excludeShoes) {
      const kept = splitOutfitTokens(raw).filter((t) => !shoeRe.test(t));
      return stripShoePhrases(kept.join('＋') || raw);
    }
    return raw;
  }

  /** 单 38：剔除任意软参考文本中的鞋履词（供赠礼照 / excludeShoes 严格剥离）。 */
  stripShoeWords(text?: string | null): string {
    const raw = String(text ?? '').trim();
    if (!raw) return '';
    return raw
      .replace(/(?:配|与|搭|穿)?(?:[黑白米红蓝棕灰紫粉黄绿青金银深浅][色]?|一双|一只)*(?:皮鞋|跑鞋|慢跑鞋|运动鞋|板鞋|拖鞋|凉鞋|乐福鞋|短靴|长靴|皮靴|雨靴|靴|鞋|shoes?|boots?|sneakers?|loafers?|slippers?|footwear)/gi, '')
      .replace(/[，、＋；;.\s]{2,}/g, (m) => m[0] ?? ' ')
      .replace(/^[，、＋；;.\s]+|[，、＋；;.\s]+$/g, '')
      .trim();
  }

  composeVisualPrompt(act: {
    label: string;
    castOn?: boolean;
    botName?: string;
    facialReference?: boolean;
    character?: LibraryEntry | null;
    scene?: string | null;
    outfitHint?: string | null;
    props?: string | null;
    excludeShoes?: boolean;
  }): string {
    const parts: string[] = [];
    if (act.castOn && !act.facialReference) {
      const character = act.character === undefined ? this.matchCharacter(act.botName) : act.character;
      if (character?.appearance) parts.push(`人物：${character.name}（${character.appearance}）`);
    }
    if (act.scene) {
      const m = this.matchByHint('scenes', act.scene);
      const label = m ? m.name : act.scene;
      parts.push(m?.appearance ? `场景：${label}（${m.appearance}）` : `场景：${label}`);
    }
    if (act.outfitHint) {
      const wear = this.formatOutfitText(act.outfitHint, act.excludeShoes ? { excludeShoes: true } : undefined);
      if (wear) parts.push(`穿着：${wear}`);
    }
    if (act.props) {
      const m = this.matchByHint('props', act.props);
      const label = m ? m.name : act.props;
      parts.push(m?.appearance ? `手边：${label}（${m.appearance}）` : `手边：${label}`);
    }
    if (!parts.length && act.label) {
      parts.push(act.label);
    }
    return parts.join('；');
  }

  upsert(input: {
    id?: string;
    category: LibraryCategory;
    slot?: OutfitSlot;
    name: string;
    aliases?: string[] | string;
    tags?: string[] | string;
    appearance: string;
    imageDataUrls?: string[];
    clearImages?: boolean;
  }): LibraryEntry {
    const cat = LIBRARY_CATEGORIES.includes(input.category) ? input.category : 'props';
    const name = String(input.name || '').trim() || '未命名条目';
    const safeId = String(input.id || '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '') || slugId(name);
    const dir = join(this.rootDir, cat, safeId);
    mkdirSync(dir, { recursive: true });

    const existing = this.readEntry(cat, safeId, false);
    const previous = existing?.images ?? [];
    const uploads = Array.isArray(input.imageDataUrls) ? input.imageDataUrls.slice(0, 4) : [];
    const fresh: string[] = [];
    const slot = cat === 'outfits' ? normalizeOutfitSlot(input.slot) : undefined;
    const entry: LibraryEntry = {
      id: safeId,
      category: cat,
      ...(slot ? { slot } : {}),
      name,
      aliases: normList(input.aliases),
      tags: normList(input.tags),
      appearance: String(input.appearance || '').trim(),
      origin: 'user',
      images: uploads.length ? fresh : input.clearImages ? [] : previous,
      updatedAt: new Date().toISOString(),
    };
    // 先写独立新文件，再切条目，避免半次写入替换先前选中的首图或丢失旧档。
    try {
      for (const url of uploads) {
        const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/.exec(String(url || '').trim());
        if (!m) throw new Error('图片读取失败，请重新选择。');
        const ext = mimeToExt(m[1]);
        const base = `ref-${fresh.length + 1}`;
        const file = existsSync(join(dir, base + ext)) ? `${base}-${randomUUID()}${ext}` : base + ext;
        writeFileSync(join(dir, file), Buffer.from(m[2], 'base64'), { flag: 'wx' });
        fresh.push(file);
      }
      atomicWriteJson(join(dir, 'entry.json'), entry);
    } catch (error) {
      for (const file of fresh) {
        try { rmSync(join(dir, file), { force: true }); } catch { /* 保留写入异常 */ }
      }
      throw error;
    }
    for (const file of previous) {
      if (!entry.images.includes(file)) {
        try { rmSync(join(dir, file), { force: true }); } catch { /* 已提交新条目 */ }
      }
    }
    return entry;
  }

  remove(category: LibraryCategory, id: string): boolean {
    if (!LIBRARY_CATEGORIES.includes(category)) return false;
    const safeId = String(id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safeId) return false;
    const dir = join(this.rootDir, category, safeId);
    if (!existsSync(dir)) return false;
    rmSync(dir, { recursive: true, force: true });
    return true;
  }

  getSettings(): LibrarySettings {
    if (!existsSync(this.settingsFile)) return { ...DEFAULT_SETTINGS };
    try {
      const raw = JSON.parse(readFileSync(this.settingsFile, 'utf8'));
      const policy: PhotoPolicyMode =
        raw.policy === 'off' || raw.policy === 'milestone' || raw.policy === 'active'
          ? raw.policy
          : DEFAULT_SETTINGS.policy;
      const cd = Number(raw.cooldownMin);
      const cooldownMin = Number.isFinite(cd) && cd >= 0 ? Math.min(1440, Math.round(cd)) : DEFAULT_SETTINGS.cooldownMin;
      return {
        policy,
        cooldownMin,
        lastShotAt: typeof raw.lastShotAt === 'string' ? raw.lastShotAt : '',
      };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  saveSettings(patch: Partial<LibrarySettings>): LibrarySettings {
    const cur = this.getSettings();
    const policy: PhotoPolicyMode =
      patch.policy === 'off' || patch.policy === 'milestone' || patch.policy === 'active'
        ? patch.policy
        : cur.policy;
    const cd = patch.cooldownMin !== undefined ? Number(patch.cooldownMin) : cur.cooldownMin;
    const cooldownMin = Number.isFinite(cd) && cd >= 0 ? Math.min(1440, Math.round(cd)) : cur.cooldownMin;
    const next: LibrarySettings = {
      policy,
      cooldownMin,
      lastShotAt: typeof patch.lastShotAt === 'string' ? patch.lastShotAt : cur.lastShotAt,
    };
    atomicWriteJson(this.settingsFile, next);
    return next;
  }

  summaryLine(): string {
    const st = this.getSettings();
    const policy = `（${POLICY_LABEL[st.policy]}/${st.cooldownMin}m）`;
    const groups = LIBRARY_CATEGORIES.map((c) => {
      const entries = this.list(c);
      return { label: `${LIBRARY_CATEGORY_LABEL[c]}${entries.length}`, entries };
    });
    // 先预留计数、括号与策略，避免大衣柜挤掉后面的场景和道具。
    const fixed = groups.map(({ label }) => label + '[]').join(' · ') + policy;
    const budget = Math.max(0, Math.floor((180 - fixed.length) / groups.length));
    return groups.map(({ label, entries }) => {
      const names = entries.map((e) => e.name.replace(/\s+/g, ' ')).join('/');
      const shown = names.length <= budget ? names : names.slice(0, Math.max(0, budget - 1)).replace(/[\uD800-\uDBFF]$/, '') + '…';
      return `${label}[${shown}]`;
    }).join(' · ') + policy;
  }
}
