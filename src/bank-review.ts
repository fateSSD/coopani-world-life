/** 活期提现的反证不随旅途回执窗口滚动。缺流水和普通 I/O 失败不记成反证。 */
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LifeState } from './state.ts';
import type { TerminalReceiptRecord } from './pending-receipts.ts';

export const WDR = /^wdr-([0-9a-z]{8,9})-[0-9a-f]{6}$/;
const journal = 'life-bank-review';
const titles = {
  refused: '有拒绝记录', history: '有同号历史', manual: '可能已补款', receipt: '回执冲突',
  source: '票据冲突', debit: '扣款流水异常', payment: '转回记录冲突', unknown: '历史待核',
};
type Reason = keyof typeof titles;
export interface BankHold { reason: Reason; evidence?: unknown }
type Holds = Record<string, BankHold>;

export function holdTitle(hold: BankHold): string {
  return Object.hasOwn(titles, hold.reason) ? titles[hold.reason] : titles.unknown;
}

// 同一 dataDir 下的普通文件，缺文件和不可读分开处理。
export function localFile(dir: string, ...parts: string[]): string | undefined {
  let path = dir;
  for (const [index, part] of parts.entries()) {
    path = join(path, part);
    const st = lstatSync(path, { throwIfNoEntry: false });
    if (!st) return undefined;
    if (index < parts.length - 1 ? !st.isDirectory() : !st.isFile() || st.nlink !== 1) throw new Error('凭据路径异常');
  }
  return readFileSync(path, 'utf8');
}

export function matchesReceipt(rec: TerminalReceiptRecord, id: string, credit: number): boolean {
  return rec?.pendingId === id && rec.source === 'fish-bank' && rec.kind === 'bank_withdraw'
    && rec.status === 'applied' && rec.amount === 0 && rec.ownCreditCents === credit
    && Number.isSafeInteger(credit) && credit >= 100 && Number.isSafeInteger(rec.settledAtMs) && rec.settledAtMs > 0
    && typeof rec.archived === 'boolean' && Object.keys(rec).length === 8;
}

function collectHistory(s: Partial<LifeState>, holds: Holds): void {
  for (const id of Array.isArray(s.spendApplied) ? s.spendApplied : []) {
    if (typeof id === 'string' && WDR.test(id)) holds[id] ??= { reason: 'history', evidence: { spendApplied: id } };
  }
  for (const key of ['spendRejectedReasons', 'pendingPayments', 'pendingPaymentTerminals'] as const) {
    for (const [id, entry] of Object.entries(s[key] ?? {})) {
      if (WDR.test(id)) holds[id] ??= { reason: 'history', evidence: { [key]: entry } };
    }
  }
}

// 先看原键和值，再允许通用回执逻辑补默认值、按 pendingId 重键和裁切。
// 异键的原始记录留在待核证据中，不把它挂到另一个合法旅途票号上。
export function readBankHistory(s: Partial<LifeState>) {
  const holds: Holds = {};
  for (const [id, entry] of Object.entries(s.bankHolds ?? {})) {
    if (WDR.test(id)) holds[id] = entry && typeof entry === 'object' ? entry : { reason: 'unknown' };
  }
  const records = { ...s.pendingReceiptRecords };
  for (const [key, row] of Object.entries(records)) {
    const id = typeof row?.pendingId === 'string' ? row.pendingId.trim() : '';
    if (!WDR.test(key) && !WDR.test(id)) continue;
    if (key === id && matchesReceipt(row, key, row.ownCreditCents!)) continue;
    for (const ref of [key, id]) {
      if (WDR.test(ref)) holds[ref] ??= { reason: 'receipt', evidence: { key, row } };
    }
    delete records[key];
  }
  collectHistory(s, holds);
  // 首轮离线包仅在公告正文写过冲突原因。等待流水、写入失败不能据此锁单。
  for (const item of Array.isArray(s.noticeBoard) ? s.noticeBoard : []) {
    const id = /^fish-bank-(wdr-[a-z0-9]+-[a-f0-9]{6})\.json$/.exec(String(item?.dedupeKey))?.[1];
    if (!id || !WDR.test(id) || item.title !== '鱼鱼银行票据待核对') continue;
    if (/（(?:已有支付、退款或拒绝记录|已有终态与原票、回执或转回流水不一致|已存在同号回执、归档或流水|多个渠道或文件使用同一流水号|银行流水重复、金额不符或状态异常|票面来源、金额或字段异常)）/.test(item.body)) {
      // 首轮也将已付、仅待归档的 receipts/done 误报为“已有支付”。交给严格的已付收尾校验。
      if (records[id] && item.body.includes('（已有支付、退款或拒绝记录）')) continue;
      holds[id] ??= { reason: 'history', evidence: { priorNotice: item.body } };
    }
  }
  return { holds, records };
}

// 辅助只写一次。若主档暂时无法保存，另一进程仍可知道本号已有反证。
// 不依赖外部 failed 文件一直存在，也不会修改另一扩展的文件。
export function holdBank(dir: string, state: LifeState, id: string, reason: Reason, evidence?: unknown): string {
  if (!WDR.test(id)) return titles.source;
  const holds = state.bankHolds ??= {};
  if (holds[id]) return holdTitle(holds[id]);
  const entry = holds[id] ??= { reason, evidence };
  const folder = join(dir, journal);
  try {
    mkdirSync(folder, { recursive: true });
    if (lstatSync(folder).isDirectory()) {
      writeFileSync(join(folder, id + '.json'), JSON.stringify({ id, ...entry }), { flag: 'wx' });
    }
  } catch { /* 已有首份证据或无法写辅助文件，主档仍保留待核。 */ }
  return holdTitle(entry);
}

export function restoreHold(dir: string, state: LifeState, id: string): BankHold | undefined {
  if (state.bankHolds?.[id]) return state.bankHolds[id];
  const raw = localFile(dir, journal, id + '.json');
  if (raw === undefined) return;
  let entry: BankHold = { reason: 'unknown' };
  try {
    const record = JSON.parse(raw);
    if (record?.id === id && Object.hasOwn(titles, record.reason)) entry = record;
  } catch { /* 残缺的待核记录也不能被当作清白凭据。 */ }
  (state.bankHolds ??= {})[id] = entry;
  return entry;
}

// 在本轮第一张旅途票写入之前截取旧表中的银行号，哪怕原票尚未重现。
export function preserveSpendHistory(dir: string, state: LifeState): boolean {
  const holds = state.bankHolds ?? {};
  collectHistory(state, holds);
  if (Object.keys(holds).length) state.bankHolds = holds;
  try {
    const raw = localFile(dir, 'life-spend-settled.json');
    if (raw === undefined) return true;
    const rows = JSON.parse(raw)?.settled;
    if (!Array.isArray(rows)) return false;
    for (const entry of rows) {
      const id = typeof entry?.id === 'string' ? entry.id.trim() : '';
      if (WDR.test(id) && !holds[id]) holdBank(dir, state, id, 'history', { settled: entry });
    }
    return true;
  } catch { return false; }
}

// 仅查收据契约目录。每个实例按目录变更刷新异名索引，直接同名文件仍逐笔读取。
// 每批真正入账前强制刷新一次，防止原地修订文件而目录时间未变。
export class BankReceiptIndex {
  private cache = new Map<string, { stamp: string; aliases: Map<string, unknown> }>();

  batch(dir: string) {
    const read = new Set<string>();
    return (id: string, committing = false): unknown => {
      let found;
      for (const parts of [['receipts'], ['receipts', 'done'], ['failed'], ['done']]) {
        const path = join(dir, 'life-pending', ...parts);
        if (read.has(path)) {
          found ??= this.cache.get(path)?.aliases.get(id);
          continue;
        }
        const stat = lstatSync(path, { throwIfNoEntry: false, bigint: true });
        if (!stat) { this.cache.delete(path); continue; }
        if (!stat.isDirectory()) throw new Error('回执目录异常');
        const stamp = [stat.ino, stat.ctimeNs, stat.mtimeNs].join('/');
        let cached = this.cache.get(path);
        if (committing || cached?.stamp !== stamp) {
          const aliases = new Map<string, unknown>();
          for (const file of readdirSync(path, { withFileTypes: true })) {
            if (!file.isFile() || !file.name.endsWith('.json')) continue;
            const text = localFile(dir, 'life-pending', ...parts, file.name);
            if (!text || (!text.includes('wdr-') && !text.includes('\\u'))) continue;
            let row;
            try { row = JSON.parse(text); } catch { continue; }
            for (const key of [row?.pendingId, row?.id]) {
              if (typeof key !== 'string' || !WDR.test(key.trim()) || file.name === key.trim() + '.json') continue;
              aliases.set(key.trim(), { file: [...parts, file.name].join('/'), row });
            }
          }
          this.cache.set(path, cached = { stamp, aliases });
          read.add(path);
        }
        found ??= cached.aliases.get(id);
      }
      return found;
    };
  }
}
