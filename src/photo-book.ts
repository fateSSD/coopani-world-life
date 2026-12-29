/**
 * 模拟鱼生 —— 内容寻址独立生活相册（`<photoDir || dataDir/life-photos>/`）。
 *
 * 版本升级零覆盖，支持原子写、代次防串、按 id 查询/原位重拍/删除，以及与客厅照片墙联动标记。
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { isDressingList, isOmissionList, type DressingItem } from './dressing-room.ts';
import type { OutfitSlot } from './library.ts';

/**
 * 这张照片的提示词执行回执（IPC/1 P6）。
 *
 * 只记「这一张当初按什么生成的」：发布版本、编译器、场景快照、模块、正负向、
 * 参考素材与后端指纹。重拍 `current` 靠 `sceneSnapshot` 复现当时的事实，
 * 而不是拿今天的生活状态冒充当时。
 */
export interface LifePhotoPromptMeta {
  protocolVersion: number;
  dressing?: DressingItem[];
  dressingOmitted?: OutfitSlot[];
  dressingRequestId?: string;
  /** 旧记录或 builtin 来源为 null。 */
  revision: string | null;
  releaseHash: string | null;
  engineId: string;
  mode: 'center' | 'builtin' | 'recorded';
  source: 'center' | 'cached' | 'builtin' | 'recorded';
  sceneSnapshot: Record<string, unknown>;
  moduleSeed: string;
  usedModuleIds: string[];
  positive: string;
  negative: string;
  negativeAction: 'replace' | 'clear' | 'unsupported' | 'builtin';
  referenceIds: string[];
  referenceHashes: string[];
  backendFingerprint: string;
  warnings: string[];
  /** 云端因参考图被拒（400）降级为纯文本生图时标记，避免静默假装带图成功。 */
  refsDropped?: boolean;
  degradeReason?: string;
  imageSeed?: number;
  cast?: boolean;
  direction?: string;
  outfit?: string;
  props?: string;
  sceneOrigin?: 'live' | 'recorded' | 'sample';
}

export interface LifePhotoGeneration {
  file: string;
  mime: string;
  model: string;
  takenAt: string;
  prompt: string;
  refs?: string[];
  promptMeta?: LifePhotoPromptMeta;
}

export interface LifePhotoRecord {
  id: string;
  handle: string;
  takenAt: string;
  dateKey: string;
  city: string;
  place: string;
  subject: string;
  title: string;
  caption: string;
  storyText: string;
  prompt: string;
  model: string;
  refs: string[];
  file: string;
  mime: string;
  pinnedToWall: boolean;
  auto: boolean;
  /** 老记录没有这一格 —— 读出来是 undefined，不是损坏。 */
  promptMeta?: LifePhotoPromptMeta;
  /** 重拍前的历史代次（只追加追踪，不删原文件）。 */
  generations?: LifePhotoGeneration[];
}

const INDEX_FILE = 'index.json';
const MAX_KEEP = 200;

const mimeToExt = (mime: string): string => {
  const m = String(mime || '').toLowerCase();
  if (m.includes('jpeg') || m.includes('jpg')) return '.jpg';
  if (m.includes('webp')) return '.webp';
  return '.png';
};

/** 读回 promptMeta：字段白名单只做类型归一，**不丢新字段**（P6 明确要求）。 */
function parsePromptMeta(raw: unknown): LifePhotoPromptMeta | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const mode = o.mode === 'center' || o.mode === 'recorded' || o.mode === 'builtin' ? o.mode : 'builtin';
  const source = o.source === 'center' || o.source === 'cached' || o.source === 'recorded' ? o.source : 'builtin';
  const action = o.negativeAction === 'replace' || o.negativeAction === 'clear' || o.negativeAction === 'unsupported'
    ? o.negativeAction
    : 'builtin';
  const optStr = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
  const origin = o.sceneOrigin === 'live' || o.sceneOrigin === 'recorded' || o.sceneOrigin === 'sample'
    ? o.sceneOrigin
    : undefined;
  return {
    protocolVersion: Number.isFinite(Number(o.protocolVersion)) ? Number(o.protocolVersion) : 1,
    // 搭配记录损坏也保留标记，避免重拍时落回普通模糊匹配。
    ...(o.dressing !== undefined ? {
      dressing: isDressingList(o.dressing) && isOmissionList(o.dressingOmitted) ? o.dressing : [],
      dressingOmitted: isOmissionList(o.dressingOmitted) ? o.dressingOmitted : [],
    } : {}),
    ...(optStr(o.dressingRequestId) ? { dressingRequestId: optStr(o.dressingRequestId) } : {}),
    revision: typeof o.revision === 'string' ? o.revision : null,
    releaseHash: typeof o.releaseHash === 'string' ? o.releaseHash : null,
    engineId: str(o.engineId),
    mode,
    source,
    sceneSnapshot: o.sceneSnapshot && typeof o.sceneSnapshot === 'object' && !Array.isArray(o.sceneSnapshot)
      ? (o.sceneSnapshot as Record<string, unknown>)
      : {},
    moduleSeed: str(o.moduleSeed),
    usedModuleIds: list(o.usedModuleIds),
    positive: str(o.positive),
    negative: str(o.negative),
    negativeAction: action,
    referenceIds: list(o.referenceIds),
    referenceHashes: list(o.referenceHashes),
    backendFingerprint: str(o.backendFingerprint),
    warnings: list(o.warnings),
    ...(typeof o.imageSeed === 'number' && Number.isFinite(o.imageSeed) ? { imageSeed: Math.floor(o.imageSeed) } : {}),
    ...(typeof o.cast === 'boolean' ? { cast: o.cast } : {}),
    ...(optStr(o.direction) ? { direction: optStr(o.direction) } : {}),
    ...(optStr(o.outfit) ? { outfit: optStr(o.outfit) } : {}),
    ...(optStr(o.props) ? { props: optStr(o.props) } : {}),
    ...(origin ? { sceneOrigin: origin } : {}),
  };
}

function parseGenerations(raw: unknown): LifePhotoGeneration[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: LifePhotoGeneration[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const g = item as Record<string, unknown>;
    const file = typeof g.file === 'string' ? g.file : '';
    if (!file) continue;
    const pm = parsePromptMeta(g.promptMeta);
    out.push({
      file,
      mime: typeof g.mime === 'string' ? g.mime : 'image/png',
      model: typeof g.model === 'string' ? g.model : '',
      takenAt: typeof g.takenAt === 'string' ? g.takenAt : '',
      prompt: typeof g.prompt === 'string' ? g.prompt : '',
      ...(Array.isArray(g.refs) ? { refs: g.refs.map(String) } : {}),
      ...(pm ? { promptMeta: pm } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

const atomicWriteJson = (file: string, data: unknown): void => {
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 6)}`;
  try {
    writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    renameSync(tmp, file);
  } finally {
    if (existsSync(tmp)) {
      try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
    }
  }
};

export class LifePhotoBook {
  private readonly defaultRoot: string;
  public rootDir: string;
  private gen = 1;

  constructor(dataDir: string, photoDir = '') {
    this.defaultRoot = join(dataDir, 'life-photos');
    this.rootDir = String(photoDir || '').trim() || this.defaultRoot;
    this.configure(photoDir);
  }

  configure(photoDir = ''): { dir: string; problem: string | null } {
    const target = String(photoDir || '').trim() || this.defaultRoot;
    try {
      mkdirSync(target, { recursive: true });
      this.rootDir = target;
      return { dir: this.rootDir, problem: null };
    } catch (e) {
      return { dir: this.rootDir, problem: `相册目录不可用（${(e as Error).message}），暂沿用 ${this.rootDir}` };
    }
  }

  generation(): number {
    return this.gen;
  }

  private indexPath(): string {
    return join(this.rootDir, INDEX_FILE);
  }

  list(): LifePhotoRecord[] {
    const file = this.indexPath();
    if (!existsSync(file)) return [];
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      const rawList = Array.isArray(parsed)
        ? parsed
        : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items)
          ? (parsed as { items: unknown[] }).items
          : []);
      return rawList
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object' && typeof (x as { id?: unknown }).id === 'string'))
        .map((x) => {
          const promptMeta = parsePromptMeta(x.promptMeta);
          const generations = parseGenerations(x.generations);
          return {
          id: String(x.id),
          handle: String(x.handle || `life:${x.id}`),
          takenAt: String(x.takenAt || ''),
          dateKey: String(x.dateKey || ''),
          city: String(x.city || ''),
          place: String(x.place || ''),
          subject: String(x.subject || 'daily'),
          title: String(x.title || ''),
          caption: String(x.caption || ''),
          storyText: String(x.storyText || ''),
          prompt: String(x.prompt || ''),
          model: String(x.model || ''),
          refs: Array.isArray(x.refs) ? x.refs.map(String) : [],
          file: String(x.file || ''),
          mime: String(x.mime || 'image/png'),
          pinnedToWall: Boolean(x.pinnedToWall),
          auto: Boolean(x.auto),
          ...(promptMeta ? { promptMeta } : {}),
          ...(generations ? { generations } : {}),
          };
        });
    } catch {
      return [];
    }
  }

  private saveList(items: LifePhotoRecord[]): void {
    mkdirSync(this.rootDir, { recursive: true });
    atomicWriteJson(this.indexPath(), { version: 1, items: items.slice(0, MAX_KEEP) });
  }

  writeImageBytes(bytes: Uint8Array, mime: string): string {
    mkdirSync(this.rootDir, { recursive: true });
    const ext = mimeToExt(mime);
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    const fname = `life-${hash}${ext}`;
    const full = join(this.rootDir, fname);
    if (!existsSync(full)) {
      const tmp = `${full}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 6)}`;
      try {
        writeFileSync(tmp, bytes);
        renameSync(tmp, full);
      } finally {
        if (existsSync(tmp)) {
          try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
        }
      }
    }
    return fname;
  }

  add(record: LifePhotoRecord): LifePhotoRecord {
    const items = this.list().filter((x) => x.id !== record.id);
    items.unshift(record);
    this.saveList(items);
    this.gen += 1;
    return record;
  }

  update(id: string, next: LifePhotoRecord): boolean {
    const items = this.list();
    const idx = items.findIndex((x) => x.id === id);
    if (idx < 0) return false;
    items[idx] = next;
    this.saveList(items);
    this.gen += 1;
    return true;
  }

  setPinned(id: string, pinned: boolean): boolean {
    const items = this.list();
    const idx = items.findIndex((x) => x.id === id);
    if (idx < 0) return false;
    items[idx] = { ...items[idx], pinnedToWall: pinned };
    this.saveList(items);
    return true;
  }

  remove(id: string): boolean {
    const items = this.list();
    const filtered = items.filter((x) => x.id !== id);
    if (filtered.length === items.length) return false;
    this.saveList(filtered);
    this.gen += 1;
    return true;
  }

  get(id: string): LifePhotoRecord | null {
    return this.list().find((x) => x.id === id) ?? null;
  }

  hasImageFile(rec: Pick<LifePhotoRecord, 'file'>): boolean {
    if (!rec?.file || rec.file.includes('..')) return false;
    return existsSync(join(this.rootDir, rec.file));
  }

  readImageDataUrl(id: string): string | null {
    const rec = this.get(id);
    if (!rec || !rec.file || rec.file.includes('..')) return null;
    const full = join(this.rootDir, rec.file);
    if (!existsSync(full)) return null;
    try {
      const bytes = readFileSync(full);
      const ext = extname(rec.file).toLowerCase();
      const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
      return `data:${mime};base64,${bytes.toString('base64')}`;
    } catch {
      return null;
    }
  }
}
