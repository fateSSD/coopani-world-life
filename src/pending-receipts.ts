/**
 * 单 37：Life 侧 `life-pending/` 可重读终态回执（receipts/<pendingId>.json）。
 *
 * 契约（与 Journey 侧 `life-pending.ts` 对齐）：
 * - `pendingReceiptRecords` 与资金/原支付台账变更在同一次 `store.save()` 落盘；
 * - 先 `store.save()` 成功，再原子写出回执（tmp + rename），最后归档原票；
 * - 启动/重扫遇到已持久化终态时严禁重算，只幂等补写回执再归档原票；
 * - 回执是只读契约文件，Life 永不删除 receipts/ 下已写出的回执（交付由 Journey 归档）。
 */
import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const PENDING_RECEIPTS_DIR = 'receipts';

export interface PendingReceiptNightShare {
  ownPaid?: number;
  allowancePaid?: number;
  ownBack?: number;
  allowBack?: number;
  ownRefunded?: number;
  allowanceRefunded?: number;
  totalRefunded?: number;
  totalPaid?: number;
}

export interface TerminalReceiptRecord {
  pendingId: string;
  kind: string;
  /** 单 41：原票来源与票面金额，供幂等复用前比对请求一致性。 */
  source?: string;
  amount?: number;
  /** 活期转回原票 amount 为 0，另存实际入账的自有资金（分）。 */
  ownCreditCents?: number;
  status: 'applied' | 'rejected';
  stayKey?: string;
  changeVersion?: number;
  compKey?: string;
  refundKey?: string;
  nightDateKeys?: string[];
  nightShares?: Record<string, PendingReceiptNightShare>;
  ownPaid?: number;
  allowancePaid?: number;
  ownBack?: number;
  allowBack?: number;
  /** 单 37 返修：回执总分（= ownBack + allowBack，自洽校验用）。 */
  totalRefund?: number;
  reason?: string;
  settledAtMs: number;
  archived?: boolean;
  rollbackRoomTypeId?: string;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function safeId(id: string): boolean {
  const s = String(id ?? '').trim();
  return Boolean(s) && !s.includes('/') && !s.includes('\\') && !s.includes('..') && s.length <= 120;
}

export function pendingReceiptsDir(dataDir: string): string {
  return join(dataDir, 'life-pending', PENDING_RECEIPTS_DIR);
}

export function pendingReceiptPath(dataDir: string, pendingId: string): string {
  return join(pendingReceiptsDir(dataDir), `${pendingId}.json`);
}

export function terminalReceiptExists(dataDir: string, pendingId: string): boolean {
  if (!safeId(pendingId)) return false;
  return existsSync(pendingReceiptPath(dataDir, pendingId));
}

/** 原子写出终态回执；失败抛错（调用方不得归档原票）。 */
export function writeTerminalReceipt(dataDir: string, record: TerminalReceiptRecord): string {
  if (!safeId(record.pendingId)) throw new Error(`invalid pendingId: ${record.pendingId}`);
  const dir = pendingReceiptsDir(dataDir);
  mkdirSync(dir, { recursive: true });
  const file = pendingReceiptPath(dataDir, record.pendingId);
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  try { renameSync(tmp, file); }
  catch (e) {
    try { unlinkSync(tmp); } catch { /* 保留原始写入错误 */ }
    throw e;
  }
  return file;
}

function normNightShares(raw: unknown): Record<string, PendingReceiptNightShare> | undefined {
  if (!isPlainObject(raw)) return undefined;
  const out: Record<string, PendingReceiptNightShare> = {};
  for (const [dk, val] of Object.entries(raw)) {
    if (!dk || !isPlainObject(val)) continue;
    const pick = (k: string): number | undefined => {
      const n = Number((val as Record<string, unknown>)[k]);
      return Number.isFinite(n) ? Math.round(n * 100) / 100 : undefined;
    };
    const rec: PendingReceiptNightShare = {};
    for (const k of ['ownPaid', 'allowancePaid', 'ownBack', 'allowBack', 'ownRefunded', 'allowanceRefunded', 'totalRefunded', 'totalPaid'] as const) {
      const n = pick(k);
      if (n !== undefined) rec[k] = n;
    }
    if (Object.keys(rec).length) out[dk] = rec;
  }
  return Object.keys(out).length ? out : undefined;
}

export function normPendingReceiptRecords(raw: unknown): Record<string, TerminalReceiptRecord> {
  if (!isPlainObject(raw)) return {};
  const out: Record<string, TerminalReceiptRecord> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (!isPlainObject(val)) continue;
    const pendingId = typeof val.pendingId === 'string' && val.pendingId.trim() ? val.pendingId.trim() : key;
    if (!safeId(pendingId)) continue;
    const status = val.status === 'rejected' ? 'rejected' : 'applied';
    const settledAtMs = Number.isFinite(Number(val.settledAtMs)) ? Math.max(0, Math.round(Number(val.settledAtMs))) : 0;
    const nightDateKeys = Array.isArray(val.nightDateKeys)
      ? (val.nightDateKeys as unknown[]).filter((x): x is string => typeof x === 'string' && !!x).slice(0, 120)
      : undefined;
    const nightShares = normNightShares(val.nightShares);
    const num = (k: string): number | undefined => (Number.isFinite(Number(val[k])) ? Math.round(Number(val[k]) * 100) / 100 : undefined);
    const rec: TerminalReceiptRecord = {
      pendingId,
      kind: typeof val.kind === 'string' && val.kind ? val.kind : 'travel_basic',
      ...(typeof val.source === 'string' && val.source.trim() ? { source: val.source.trim().slice(0, 40) } : {}),
      ...(num('amount') !== undefined ? { amount: num('amount') } : {}),
      ...(typeof val.ownCreditCents === 'number' && Number.isSafeInteger(val.ownCreditCents)
        ? { ownCreditCents: val.ownCreditCents } : {}),
      status,
      settledAtMs,
      archived: val.archived === true,
      ...(typeof val.stayKey === 'string' && val.stayKey ? { stayKey: val.stayKey.slice(0, 120) } : {}),
      ...(Number.isFinite(Number(val.changeVersion)) ? { changeVersion: Math.floor(Number(val.changeVersion)) } : {}),
      ...(typeof val.compKey === 'string' && val.compKey ? { compKey: val.compKey.slice(0, 160) } : {}),
      ...(typeof val.refundKey === 'string' && val.refundKey ? { refundKey: val.refundKey.slice(0, 160) } : {}),
      ...(nightDateKeys && nightDateKeys.length ? { nightDateKeys } : {}),
      ...(nightShares ? { nightShares } : {}),
      ...(num('ownPaid') !== undefined ? { ownPaid: num('ownPaid') } : {}),
      ...(num('allowancePaid') !== undefined ? { allowancePaid: num('allowancePaid') } : {}),
      ...(num('ownBack') !== undefined ? { ownBack: num('ownBack') } : {}),
      ...(num('allowBack') !== undefined ? { allowBack: num('allowBack') } : {}),
      ...(num('totalRefund') !== undefined ? { totalRefund: num('totalRefund') } : {}),
      ...(typeof val.reason === 'string' && val.reason ? { reason: val.reason.slice(0, 120) } : {}),
      ...(typeof val.rollbackRoomTypeId === 'string' && val.rollbackRoomTypeId
        ? { rollbackRoomTypeId: val.rollbackRoomTypeId.slice(0, 64) }
        : {}),
    };
    out[pendingId] = rec;
  }
  /* 已归档回执只在数量很大时裁剪最旧归档项；未归档/未交付终态永不裁切。 */
  // 活期转回不能被旅途回执的滚动窗口裁掉，也不占用其额度。
  const ids = Object.keys(out).filter(id => out[id]?.kind !== 'bank_withdraw');
  if (ids.length > 2000) {
    const archivedIds = ids.filter((id) => out[id]?.archived === true);
    const drop = archivedIds.slice(0, Math.max(0, ids.length - 2000));
    for (const id of drop) delete out[id];
  }
  return out;
}
