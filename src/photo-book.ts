/**
 * 模拟鱼生 —— 内容寻址独立生活相册（`<photoDir || dataDir/life-photos>/`）。
 *
 * 版本升级零覆盖，支持原子写、代次防串、按 id 查询/原位重拍/删除，以及与客厅照片墙联动标记。
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';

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
}

const INDEX_FILE = 'index.json';
const MAX_KEEP = 200;

const mimeToExt = (mime: string): string => {
  const m = String(mime || '').toLowerCase();
  if (m.includes('jpeg') || m.includes('jpg')) return '.jpg';
  if (m.includes('webp')) return '.webp';
  return '.png';
};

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
        .map((x) => ({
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
        }));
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
