/**
 * `{dataDir}/artifacts/` 文本作品落盘底座。
 *
 * 安全边界：
 *   - 作品 ID 严格白名单 `^[a-zA-Z0-9_-]+$`，映射 `<id>.md`，杜绝路径穿越；
 *   - 所有读写/列举失败都返回结构化 `{ ok:false, errorCode, reason }`，绝不抛未捕获异常；
 *   - 面板 RPC 只读，不提供删除或覆盖接口。
 */
import { mkdirSync, existsSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const ARTIFACT_ID_RE = /^[a-zA-Z0-9_-]+$/;
export const ARTIFACT_MAX_ID_LEN = 80;

export type ArtifactErrorCode =
  | 'INVALID_ARTIFACT_ID'
  | 'ARTIFACT_NOT_FOUND'
  | 'ARTIFACT_CORRUPT'
  | 'ARTIFACT_READ_FAILED'
  | 'ARTIFACT_WRITE_FAILED'
  | 'ARTIFACT_LIST_FAILED';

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

export function artifactFilePath(dataDir: string, id: string): string | null {
  if (!isValidArtifactId(id)) return null;
  return join(dataDir, 'artifacts', `${id}.md`);
}

function sanitizeMetaLine(v: unknown, max: number): string {
  return String(v ?? '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function sanitizeBody(v: unknown): string {
  return String(v ?? '').replace(/\r\n/g, '\n');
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
  const file = artifactFilePath(dataDir, id)!;
  try {
    if (!existsSync(file)) {
      return {
        ok: false,
        errorCode: 'ARTIFACT_NOT_FOUND',
        reason: `作品「${id}」不存在或已被移除。`,
      };
    }
    const raw = readFileSync(file, 'utf8');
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
  const file = artifactFilePath(dirRoot, id)!;
  const dir = join(dirRoot, 'artifacts');
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(tmp, formatArtifactFile(article), 'utf8');
    renameSync(tmp, file);
    return { ok: true, article };
  } catch (e) {
    try { if (existsSync(tmp)) unlinkSync(tmp); } catch { /* ignore */ }
    return {
      ok: false,
      errorCode: 'ARTIFACT_WRITE_FAILED',
      reason: `写入作品「${id}」失败：${(e as Error)?.message ?? e}`,
    };
  }
}

export function listArtifacts(dataDir: string): ArtifactListResult {
  const dir = join(dataDir, 'artifacts');
  try {
    if (!existsSync(dir)) {
      return { ok: true, articles: [], artifacts: [], errors: [] };
    }
    let names: string[] = [];
    try {
      names = readdirSync(dir).filter((n) => n.endsWith('.md'));
    } catch (e) {
      return {
        ok: false,
        errorCode: 'ARTIFACT_LIST_FAILED',
        reason: `列出作品目录失败：${(e as Error)?.message ?? e}`,
        articles: [],
        artifacts: [],
        errors: [],
      };
    }
    const articles: ArtifactArticle[] = [];
    const errors: Array<{ id: string; errorCode: ArtifactErrorCode; reason: string }> = [];
    for (const name of names) {
      const id = name.replace(/\.md$/, '');
      if (!isValidArtifactId(id)) {
        errors.push({ id, errorCode: 'INVALID_ARTIFACT_ID', reason: '文件名不在白名单内，已跳过。' });
        continue;
      }
      const res = readArtifact(dataDir, id);
      if (res.ok) articles.push(res.article);
      else errors.push({ id, errorCode: res.errorCode, reason: res.reason });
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
