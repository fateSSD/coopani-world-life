/**
 * 首页只读公告栏（noticeBoard，v1.8.x）。
 *
 * 严格约束：
 *   - 仅输出到只读面板（panelSnapshot().noticeBoard），严禁拼接进静态 ENV_PROMPT.md 前缀；
 *   - 默认保留 7 天自动清理，容量上限 10 条，按 createdAtMs 倒序，支持 dedupeKey 去重。
 */

export type NoticeCategory = 'system' | 'market' | 'maintenance' | 'town' | 'travel' | 'ledger';

export interface NoticeBoardItem {
  id: string;
  category: NoticeCategory;
  source?: 'mayor';
  pinned?: boolean;
  title: string;
  body: string;
  createdAtMs: number;
  dedupeKey?: string;
}

export const NOTICE_BOARD_MAX = 10;
export const NOTICE_RETENTION_MS = 7 * 86_400_000;

const VALID_CATEGORIES = new Set<NoticeCategory>([
  'system', 'market', 'maintenance', 'town', 'travel', 'ledger',
]);

export function normNoticeBoard(raw: unknown, nowMs: number): NoticeBoardItem[] {
  if (!Array.isArray(raw)) return [];
  const minTs = nowMs - NOTICE_RETENTION_MS;
  const deduped = new Map<string, NoticeBoardItem>();
  const noKey: NoticeBoardItem[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const createdAtMs = Number(o.createdAtMs);
    if (!Number.isFinite(createdAtMs) || createdAtMs < minTs) continue;
    const category = VALID_CATEGORIES.has(o.category as NoticeCategory)
      ? (o.category as NoticeCategory)
      : 'system';
    const title = String(o.title ?? '').trim().slice(0, 60);
    const body = String(o.body ?? '').trim().slice(0, 240);
    if (!title && !body) continue;
    const id = String(o.id ?? `nb-${createdAtMs.toString(36)}`).trim();
    const dedupeKey = typeof o.dedupeKey === 'string' && o.dedupeKey.trim()
      ? o.dedupeKey.trim().slice(0, 80)
      : undefined;
    const rec: NoticeBoardItem = {
      id,
      category,
      ...(o.source === 'mayor' ? {source:'mayor' as const, pinned:o.pinned === true} : {}),
      title: title || '通知',
      body,
      createdAtMs,
      ...(dedupeKey ? { dedupeKey } : {}),
    };
    if (dedupeKey) {
      const prev = deduped.get(dedupeKey);
      if (!prev || rec.createdAtMs >= prev.createdAtMs) {
        deduped.set(dedupeKey, rec);
      }
    } else {
      noKey.push(rec);
    }
  }

  return [...deduped.values(), ...noKey]
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.createdAtMs - a.createdAtMs)
    .slice(0, NOTICE_BOARD_MAX);
}

export function pushNotice(
  board: readonly NoticeBoardItem[] | undefined,
  item: Omit<NoticeBoardItem, 'id'> & { id?: string },
  nowMs: number,
): NoticeBoardItem[] {
  const id = item.id?.trim() || `nb-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const nextItem: NoticeBoardItem = {
    id,
    category: item.category,
    title: String(item.title ?? '').trim().slice(0, 60) || '通知',
    body: String(item.body ?? '').trim().slice(0, 240),
    createdAtMs: Number.isFinite(item.createdAtMs) ? item.createdAtMs : nowMs,
    ...(item.dedupeKey ? { dedupeKey: item.dedupeKey.trim().slice(0, 80) } : {}),
  };
  return normNoticeBoard([...(board ?? []), nextItem], nowMs);
}
