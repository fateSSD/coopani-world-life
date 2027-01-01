/**
 * `{dataDir}/artifacts/` 文本作品落盘底座。
 *
 * 安全边界：
 *   - 作品 ID 严格白名单 `^[a-zA-Z0-9_-]+$`，映射 `<id>.md`，杜绝路径穿越；
 *   - 用 lstat/realpath 拒绝符号链接、Windows junction 等重解析点：artifacts 目录本身
 *     及其目标/条目必须真实位于真实 dataDir 的 artifacts 目录内，不读/不写外部；
 *   - 所有读写/列举失败都返回结构化 `{ ok:false, errorCode, reason }`，绝不抛未捕获异常；
 *   - 面板 RPC 只读，不提供删除或覆盖接口。
 */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

export const ARTIFACT_ID_RE = /^[a-zA-Z0-9_-]+$/;
export const ARTIFACT_MAX_ID_LEN = 80;

export type ArtifactErrorCode =
  | 'INVALID_ARTIFACT_ID'
  | 'ARTIFACT_NOT_FOUND'
  | 'ARTIFACT_CORRUPT'
  | 'ARTIFACT_READ_FAILED'
  | 'ARTIFACT_WRITE_FAILED'
  | 'ARTIFACT_LIST_FAILED'
  | 'ARTIFACT_UNSAFE_PATH';

export interface ArtifactArticle {
  id: string;
  title: string;
  dateKey: string;
  summary: string;
  body: string;
  updatedAtMs?: number;
}

export type ArtifactFailure = {
  ok: false;
  errorCode: ArtifactErrorCode;
  reason: string;
};

export type ArtifactReadResult =
  | ({ ok: true; article: ArtifactArticle } & Partial<{ id: string; title: string; dateKey: string; summary: string; body: string }>)
  | ArtifactFailure;

export type ArtifactWriteResult =
  | { ok: true; article: ArtifactArticle }
  | ArtifactFailure;

export type ArtifactListResult =
  | {
      ok: true;
      articles: ArtifactArticle[];
      artifacts: ArtifactArticle[];
      errors: Array<{ id: string; errorCode: ArtifactErrorCode; reason: string }>;
    }
  | (ArtifactFailure & {
      articles: [];
      artifacts: [];
      errors: Array<{ id: string; errorCode: ArtifactErrorCode; reason: string }>;
    });

export function isValidArtifactId(id: unknown): id is string {
  return typeof id === 'string'
    && id.length > 0
    && id.length <= ARTIFACT_MAX_ID_LEN
    && ARTIFACT_ID_RE.test(id);
}

export const ARTIFACTS_DIR_NAME = 'life-artifacts';
const LEGACY_ARTIFACTS_DIR_NAME = 'artifacts';

export function artifactFilePath(dataDir: string, id: string): string | null {
  if (!isValidArtifactId(id)) return null;
  return join(dataDir, ARTIFACTS_DIR_NAME, `${id}.md`);
}

function sanitizeMetaLine(v: unknown, max: number): string {
  return String(v ?? '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function sanitizeBody(v: unknown): string {
  return String(v ?? '').replace(/\r\n/g, '\n');
}

function realPathOf(p: string): string {
  try {
    const fn = (realpathSync as unknown as { native?: (x: string) => string }).native;
    return fn ? fn(p) : realpathSync(p);
  } catch {
    return resolve(p);
  }
}

function normPath(p: string): string {
  const r = resolve(p);
  return process.platform === 'win32' ? r.toLowerCase() : r;
}

function isSamePath(a: string, b: string): boolean {
  return normPath(a) === normPath(b);
}

function isInside(parent: string, child: string): boolean {
  const p = normPath(parent);
  const c = normPath(child);
  if (c === p) return true;
  const prefix = p.endsWith(sep) ? p : `${p}${sep}`;
  return c.startsWith(prefix);
}

function unsafe(reason: string): ArtifactFailure {
  return { ok: false, errorCode: 'ARTIFACT_UNSAFE_PATH', reason };
}

interface ArtifactsDirResolved {
  ok: true;
  dir: string;
  realDir: string | null;
  exists: boolean;
  legacyDir?: string | null;
  legacyRealDir?: string | null;
  migrationBlocked?: boolean;
}

function checkSafeExistingDir(
  dirPath: string,
  expectedName: string,
  realBase: string,
  label: string,
): { ok: true; realDir: string } | ArtifactFailure {
  let st = null;
  try {
    st = lstatSync(dirPath);
  } catch (e) {
    return { ok: false, errorCode: 'ARTIFACT_READ_FAILED', reason: `无法检查${label}目录：${(e as Error)?.message ?? e}` };
  }
  if (st.isSymbolicLink()) return unsafe(`${label}目录是符号链接/重解析点，拒绝读写外部作品。`);
  if (!st.isDirectory()) return unsafe(`${label}路径不是普通目录，拒绝读写。`);
  const realDir = realPathOf(dirPath);
  if (!isSamePath(realDir, join(realBase, expectedName)) || !isInside(realBase, realDir)) {
    return unsafe(`${label}目录真实路径越出真实 dataDir（疑似 junction/重解析点），已拒绝访问。`);
  }
  return { ok: true, realDir };
}

function isDirEmptySafe(dirPath: string): boolean {
  try {
    return readdirSync(dirPath).length === 0;
  } catch {
    return false;
  }
}

function checkArtifactsDir(
  dataDir: string,
  opts?: { create?: boolean },
): ArtifactsDirResolved | ArtifactFailure {
  const baseLex = resolve(dataDir);
  const dir = join(baseLex, ARTIFACTS_DIR_NAME);
  const legacyDir = join(baseLex, LEGACY_ARTIFACTS_DIR_NAME);
  let baseStat = null;
  try {
    baseStat = lstatSync(baseLex);
  } catch {
    baseStat = null;
  }
  const realBaseOf = (): string => {
    try {
      return realPathOf(baseLex);
    } catch {
      return baseLex;
    }
  };
  const realBase = baseStat ? realBaseOf() : baseLex;
  let dirStat = null;
  try {
    dirStat = lstatSync(dir);
  } catch (e) {
    const code = (e as { code?: string })?.code;
    if (code !== 'ENOENT') {
      return { ok: false, errorCode: 'ARTIFACT_READ_FAILED', reason: `无法检查作品目录：${(e as Error)?.message ?? e}` };
    }
  }
  let legacyStat = null;
  try {
    legacyStat = lstatSync(legacyDir);
  } catch {
    legacyStat = null;
  }

  if (dirStat && !dirStat.isSymbolicLink() && dirStat.isDirectory() && isDirEmptySafe(dir)
    && legacyStat && !legacyStat.isSymbolicLink() && legacyStat.isDirectory() && !isDirEmptySafe(legacyDir)) {
    const legCheck = checkSafeExistingDir(legacyDir, LEGACY_ARTIFACTS_DIR_NAME, realBase, 'artifacts');
    if (legCheck.ok) {
      try {
        rmSync(dir, { recursive: true, force: true });
        dirStat = null;
      } catch {
        if (opts?.create) {
          return { ok: false, errorCode: 'ARTIFACT_WRITE_FAILED', reason: '旧作品目录 artifacts 暂被占用或受限，尚未完成向 life-artifacts 迁移，请稍后重试。' };
        }
        return { ok: true, dir: legacyDir, realDir: legCheck.realDir, exists: true, migrationBlocked: true };
      }
    }
  }

  if (!dirStat && legacyStat && !legacyStat.isSymbolicLink() && legacyStat.isDirectory()) {
    const legCheck = checkSafeExistingDir(legacyDir, LEGACY_ARTIFACTS_DIR_NAME, realBase, 'artifacts');
    if (legCheck.ok) {
      try {
        renameSync(legacyDir, dir);
        dirStat = lstatSync(dir);
        legacyStat = null;
      } catch {
        try {
          if (!existsSync(legacyDir) && existsSync(dir)) {
            dirStat = lstatSync(dir);
            legacyStat = null;
          }
        } catch { dirStat = null; }
        if (!dirStat) {
          if (opts?.create) {
            return { ok: false, errorCode: 'ARTIFACT_WRITE_FAILED', reason: '旧作品目录 artifacts 暂被占用或只读，尚未完成向 life-artifacts 迁移；为防分叉丢失，请解除占用后重试。' };
          }
          return { ok: true, dir: legacyDir, realDir: legCheck.realDir, exists: true, migrationBlocked: true };
        }
      }
    }
  }

  if (!dirStat) {
    if (!opts?.create) return { ok: true, dir, realDir: null, exists: false };
    try {
      mkdirSync(dir, { recursive: true });
    } catch (e) {
      return { ok: false, errorCode: 'ARTIFACT_WRITE_FAILED', reason: `创建作品目录失败：${(e as Error)?.message ?? e}` };
    }
    try {
      dirStat = lstatSync(dir);
    } catch (e) {
      return { ok: false, errorCode: 'ARTIFACT_WRITE_FAILED', reason: `作品目录创建后不可用：${(e as Error)?.message ?? e}` };
    }
  }
  const newCheck = checkSafeExistingDir(dir, ARTIFACTS_DIR_NAME, realBaseOf(), 'life-artifacts');
  if (!newCheck.ok) return newCheck;

  let extraLegacyDir: string | null = null;
  let extraLegacyRealDir: string | null = null;
  if (legacyStat && !legacyStat.isSymbolicLink() && legacyStat.isDirectory() && !isDirEmptySafe(legacyDir)) {
    const legCheck = checkSafeExistingDir(legacyDir, LEGACY_ARTIFACTS_DIR_NAME, realBaseOf(), 'artifacts');
    if (legCheck.ok) {
      extraLegacyDir = legacyDir;
      extraLegacyRealDir = legCheck.realDir;
      try {
        for (const name of readdirSync(legacyDir)) {
          if (!name.endsWith('.md')) continue;
          const id = name.replace(/\.md$/, '');
          if (!isValidArtifactId(id)) continue;
          const dst = join(dir, name);
          if (existsSync(dst)) continue;
          const srcEntry = checkEntryFile({ dir: legacyDir, realDir: legCheck.realDir }, id);
          if (!srcEntry.ok || !srcEntry.exists) continue;
          try {
            renameSync(srcEntry.file, dst);
          } catch {
            try { copyFileSync(srcEntry.file, dst); } catch { /* 只读回退读取 */ }
          }
        }
      } catch { /* ignore */ }
    }
  }
  return {
    ok: true,
    dir,
    realDir: newCheck.realDir,
    exists: true,
    legacyDir: extraLegacyDir,
    legacyRealDir: extraLegacyRealDir,
  };
}

function checkEntryFile(
  dirInfo: { dir: string; realDir: string },
  id: string,
): { ok: true; file: string; exists: boolean } | ArtifactFailure {
  const file = join(dirInfo.dir, `${id}.md`);
  let st = null;
  try {
    st = lstatSync(file);
  } catch (e) {
    const code = (e as { code?: string })?.code;
    if (code === 'ENOENT') return { ok: true, file, exists: false };
    return { ok: false, errorCode: 'ARTIFACT_READ_FAILED', reason: `无法检查作品文件：${(e as Error)?.message ?? e}` };
  }
  if (st.isSymbolicLink()) {
    return unsafe(`作品「${id}」是符号链接/重解析点，已拒绝读取。`);
  }
  const realFile = realPathOf(file);
  if (!isInside(dirInfo.realDir, realFile) || !isSamePath(dirname(realFile), dirInfo.realDir)) {
    return unsafe(`作品「${id}」真实路径越出作品目录，已拒绝访问。`);
  }
  return { ok: true, file, exists: true };
}

function parseArtifactFile(id: string, raw: string): ArtifactArticle | null {
  const text = raw.replace(/\r\n/g, '\n');
  if (!text.startsWith('---\n')) return null;
  const end = text.indexOf('\n---\n', 4);
  if (end < 0) return null;
  const head = text.slice(4, end);
  let body = text.slice(end + 5);
  if (body.startsWith('\n')) body = body.slice(1);
  const meta: Record<string, string> = {};
  for (const line of head.split('\n')) {
    const idx = line.indexOf(':');
    if (idx <= 0) return null;
    const k = line.slice(0, idx).trim();
    const v = line.slice(idx + 1).trim();
    if (!k) return null;
    meta[k] = v;
  }
  const fileId = meta.id?.trim();
  if (!fileId || fileId !== id) return null;
  const title = meta.title?.trim() ? meta.title.trim() : id;
  const dateKey = meta.dateKey?.trim() ?? '';
  const summary = meta.summary ?? '';
  const updatedAtMs = Number(meta.updatedAtMs);
  return {
    id,
    title,
    dateKey,
    summary,
    body,
    ...(Number.isFinite(updatedAtMs) && updatedAtMs > 0 ? { updatedAtMs } : {}),
  };
}

function formatArtifactFile(article: ArtifactArticle): string {
  const lines = [
    '---',
    `id: ${article.id}`,
    `title: ${article.title}`,
    `dateKey: ${article.dateKey}`,
    `summary: ${article.summary}`,
    ...(article.updatedAtMs ? [`updatedAtMs: ${Math.round(article.updatedAtMs)}`] : []),
    '---',
    '',
    article.body,
  ];
  return lines.join('\n');
}

export function readArtifact(dataDir: string, rawId: unknown): ArtifactReadResult {
  const id = typeof rawId === 'string' ? rawId.trim() : '';
  if (!isValidArtifactId(id)) {
    return {
      ok: false,
      errorCode: 'INVALID_ARTIFACT_ID',
      reason: '作品编号不合法（仅允许字母、数字、下划线与连字符）。',
    };
  }
  const dirCheck = checkArtifactsDir(dataDir);
  if (!dirCheck.ok) return dirCheck;
  if (!dirCheck.exists || !dirCheck.realDir) {
    return {
      ok: false,
      errorCode: 'ARTIFACT_NOT_FOUND',
      reason: `作品「${id}」不存在或已被移除。`,
    };
  }
  let entry = checkEntryFile({ dir: dirCheck.dir, realDir: dirCheck.realDir }, id);
  if (!entry.ok) return entry;
  if (!entry.exists && dirCheck.legacyDir && dirCheck.legacyRealDir) {
    const legEntry = checkEntryFile({ dir: dirCheck.legacyDir, realDir: dirCheck.legacyRealDir }, id);
    if (!legEntry.ok) return legEntry;
    if (legEntry.exists) entry = legEntry;
  }
  if (!entry.exists) {
    return {
      ok: false,
      errorCode: 'ARTIFACT_NOT_FOUND',
      reason: `作品「${id}」不存在或已被移除。`,
    };
  }
  try {
    const raw = readFileSync(entry.file, 'utf8');
    const article = parseArtifactFile(id, raw);
    if (!article) {
      return {
        ok: false,
        errorCode: 'ARTIFACT_CORRUPT',
        reason: `作品「${id}」文件已损坏，无法读取正文。`,
      };
    }
    return {
      ok: true,
      article,
      id: article.id,
      title: article.title,
      dateKey: article.dateKey,
      summary: article.summary,
      body: article.body,
    };
  } catch (e) {
    return {
      ok: false,
      errorCode: 'ARTIFACT_READ_FAILED',
      reason: `读取作品「${id}」失败：${(e as Error)?.message ?? e}`,
    };
  }
}

export function writeArtifact(
  dataDir: string | { dataDir: string },
  input: {
    id: string;
    title?: string;
    dateKey?: string;
    summary?: string;
    body: string;
    updatedAtMs?: number;
  } | string,
  extra?: string | Partial<{ title: string; dateKey: string; summary: string; body: string; updatedAtMs: number }>,
): ArtifactWriteResult {
  let dirRoot = typeof dataDir === 'string' ? dataDir : String((dataDir as { dataDir?: string })?.dataDir ?? '');
  let spec: any = input;
  if (dataDir && typeof dataDir === 'object') {
    spec = dataDir;
    dirRoot = String((dataDir as { dataDir?: string }).dataDir ?? '');
  } else if (typeof input === 'string') {
    spec = typeof extra === 'string'
      ? { id: input, body: extra }
      : { ...(typeof extra === 'object' && extra ? extra : {}), id: input };
  }
  const id = typeof spec?.id === 'string' ? spec.id.trim() : '';
  if (!isValidArtifactId(id)) {
    return {
      ok: false,
      errorCode: 'INVALID_ARTIFACT_ID',
      reason: '作品编号不合法（仅允许字母、数字、下划线与连字符）。',
    };
  }
  const article: ArtifactArticle = {
    id,
    title: sanitizeMetaLine(spec?.title || id, 120) || id,
    dateKey: sanitizeMetaLine(spec?.dateKey || '', 16),
    summary: sanitizeMetaLine(spec?.summary || '', 240),
    body: sanitizeBody(spec?.body ?? ''),
    ...(Number.isFinite(Number(spec?.updatedAtMs)) && Number(spec.updatedAtMs) > 0
      ? { updatedAtMs: Math.round(Number(spec.updatedAtMs)) }
      : {}),
  };
  const dirCheck = checkArtifactsDir(dirRoot, { create: true });
  if (!dirCheck.ok) return dirCheck;
  if (!dirCheck.realDir) {
    return { ok: false, errorCode: 'ARTIFACT_WRITE_FAILED', reason: '作品目录不可用。' };
  }
  const entry = checkEntryFile({ dir: dirCheck.dir, realDir: dirCheck.realDir }, id);
  if (!entry.ok) return entry;
  const file = join(dirCheck.dir, `${id}.md`);
  const tmp = join(dirCheck.dir, `.${id}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
  try {
    writeFileSync(tmp, formatArtifactFile(article), { encoding: 'utf8', flag: 'wx' });
    renameSync(tmp, file);
    return { ok: true, article };
  } catch (e) {
    try { if (lstatSync(tmp).isFile() || lstatSync(tmp).isSymbolicLink()) unlinkSync(tmp); } catch { /* ignore */ }
    return {
      ok: false,
      errorCode: 'ARTIFACT_WRITE_FAILED',
      reason: `写入作品「${id}」失败：${(e as Error)?.message ?? e}`,
    };
  }
}

export function listArtifacts(dataDir: string): ArtifactListResult {
  const dirCheck = checkArtifactsDir(dataDir);
  if (!dirCheck.ok) {
    return { ...dirCheck, articles: [], artifacts: [], errors: [] };
  }
  if (!dirCheck.exists || !dirCheck.realDir) {
    return { ok: true, articles: [], artifacts: [], errors: [] };
  }
  try {
    const seenIds = new Set<string>();
    const dirsToScan: Array<{ dir: string; realDir: string }> = [{ dir: dirCheck.dir, realDir: dirCheck.realDir }];
    if (dirCheck.legacyDir && dirCheck.legacyRealDir) {
      dirsToScan.push({ dir: dirCheck.legacyDir, realDir: dirCheck.legacyRealDir });
    }
    const articles: ArtifactArticle[] = [];
    const errors: Array<{ id: string; errorCode: ArtifactErrorCode; reason: string }> = [];
    for (const scan of dirsToScan) {
      let names: string[] = [];
      try {
        names = readdirSync(scan.dir).filter((n) => n.endsWith('.md'));
      } catch (e) {
        if (scan.dir === dirCheck.dir) {
          return {
            ok: false,
            errorCode: 'ARTIFACT_LIST_FAILED',
            reason: `列出作品目录失败：${(e as Error)?.message ?? e}`,
            articles: [],
            artifacts: [],
            errors: [],
          };
        }
        continue;
      }
      for (const name of names) {
        const id = name.replace(/\.md$/, '');
        if (seenIds.has(id)) continue;
        if (!isValidArtifactId(id)) {
          errors.push({ id, errorCode: 'INVALID_ARTIFACT_ID', reason: '文件名不在白名单内，已跳过。' });
          continue;
        }
        const entry = checkEntryFile({ dir: scan.dir, realDir: scan.realDir }, id);
        if (!entry.ok) {
          errors.push({ id, errorCode: entry.errorCode, reason: entry.reason });
          continue;
        }
        seenIds.add(id);
        const res = readArtifact(dataDir, id);
        if (res.ok) articles.push(res.article);
        else errors.push({ id, errorCode: res.errorCode, reason: res.reason });
      }
    }
    articles.sort((a, b) => {
      if (a.dateKey !== b.dateKey) return b.dateKey.localeCompare(a.dateKey);
      if (a.title !== b.title) return a.title.localeCompare(b.title);
      return a.id.localeCompare(b.id);
    });
    return { ok: true, articles, artifacts: articles, errors };
  } catch (e) {
    return {
      ok: false,
      errorCode: 'ARTIFACT_LIST_FAILED',
      reason: `列出作品失败：${(e as Error)?.message ?? e}`,
      articles: [],
      artifacts: [],
      errors: [],
    };
  }
}
