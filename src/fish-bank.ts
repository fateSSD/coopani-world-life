/**
 * cortico-world-fish-bank 1.0.0 的活期提现。银行先投票，等待 done/failed 超时后才
 * 保存扣款并追加 withdraw_demand。只读本实例的银行流水，绝不能用票面或余额推断已扣。
 */
import { mkdirSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { LifeState } from './state.ts';
import type { LedgerRecordV2 } from './ledger.ts';
import { writeTerminalReceipt, type TerminalReceiptRecord } from './pending-receipts.ts';
import { creditWallet } from './wallet.ts';
import { holdBank, holdTitle, localFile, matchesReceipt, restoreHold, WDR } from './bank-review.ts';

const pending = 'life-pending';

function cents(value: unknown): number {
  if (typeof value !== 'number' || value < 0) return NaN;
  const n = Math.round(value * 100);
  return Number.isSafeInteger(n) && n / 100 === value ? n : NaN;
}

// 银行的原票为两空格缩进，流水为单行 JSON。拒绝重复字段和解析时已经丢失精度的数字。
function bankRecord(raw: string): Record<string, unknown> {
  const text = raw.trim().replace(/\r\n/g, '\n');
  const parsed = JSON.parse(text);
  if (JSON.stringify(parsed) !== text && JSON.stringify(parsed, null, 2) !== text) throw new Error('非银行原始格式');
  return parsed;
}

// 仅把同号人工正向调账作为待核线索，绝不据备注认定已付或发钱。
function manualCredit(row: Record<string, unknown>, id: string): boolean {
  return typeof row.note === 'string' && row.note.includes(id)
    && (row.source === 'manual' || row.purpose === 'adjustment' || /补款|补账|补发|手工补|人工补/.test(row.note))
    && (cents(row.ownDelta) > 0 || (row.kind === 'income' && cents(row.amount) > 0));
}

function related(text: string | undefined, id: string, parse: (raw: string) => Record<string, unknown>, life = false): Record<string, unknown>[] {
  const rows = [];
  for (const line of text?.split('\n') ?? []) {
    if (!line.includes(id) && !line.includes('\\u')) continue;
    const row = parse(line);
    if (JSON.stringify({ ...row, note: undefined }).includes(id) || (life && manualCredit(row, id))) rows.push(row);
  }
  return rows;
}

function matchesLedger(row: Record<string, unknown>, rec: TerminalReceiptRecord, credit: number): boolean {
  const id = rec.pendingId;
  return row.id === 'pending-in-' + id && row.pendingId === id && row.source === 'fish-bank'
    && typeof row.ts === 'string' && Date.parse(row.ts) === rec.settledAtMs && row.ts === new Date(rec.settledAtMs).toISOString()
    && row.kind === 'income' && row.purpose === 'bank_withdraw' && row.category === 'other'
    && row.account === 'own' && row.allowanceDelta === 0 && cents(row.ownDelta) === credit
    && cents(row.amount) === credit && !row.refPendingId && !row.refundId;
}

// 启动时先冲刷共用待记队列。孤立行不能把一笔尚未支付的提现写成收入。
export function bankRowReady(state: LifeState, row: LedgerRecordV2): boolean {
  if (row.source !== 'fish-bank' && row.purpose !== 'bank_withdraw' && !row.id.startsWith('pending-in-wdr-')) return true;
  const id = row.pendingId;
  const rec = id && state.pendingReceiptRecords?.[id];
  const credit = cents(row.amount);
  return !!id && WDR.test(id) && !state.bankHolds?.[id] && !!rec
    && matchesReceipt(rec, id, credit) && matchesLedger({ ...row }, rec, credit);
}

/** 返回待核原因，投票后等待扣款期间返回 null，成功归档返回 true。 */
export function settleBankWithdrawal(
  dir: string, state: LifeState, req: { id: string; file: string }, now: Date,
  save: (draft: LifeState) => void, flush: () => void, beforeReceipt: (id: string) => void,
  historyReadable: boolean, aliasFor: (id: string, committing?: boolean) => unknown,
): string | null | true {
  const { id, file } = req;
  const match = WDR.exec(id);
  if (!match || file !== id + '.json') return '票号异常';
  const hold = (reason: Parameters<typeof holdBank>[3], evidence?: unknown) => holdBank(dir, state, id, reason, evidence);
  const prior = restoreHold(dir, state, id);
  if (prior) return holdTitle(prior);

  const failed = localFile(dir, pending, 'failed', file);
  if (failed !== undefined) return hold('refused', failed);
  const prev = state.pendingReceiptRecords?.[id];
  const done = localFile(dir, pending, 'done', file);
  const receiptFiles = () => [localFile(dir, pending, 'receipts', file), localFile(dir, pending, 'receipts', 'done', file)]
    .filter((text): text is string => text !== undefined);
  const receipts = receiptFiles();
  if (!prev && (receipts.length || done !== undefined)) return hold('receipt', { receipts, done });
  if (state.processedRefundKeys?.includes(id) || state.processedChargeKeys?.includes(id)) return hold('history');
  const issued = parseInt(match[1], 36);
  const since = Date.parse(state.money.since);
  if (!(since <= issued && issued <= Date.now()) || issued.toString(36) !== match[1]) return '钱包时间不符';
  const iso = new Date(since).toISOString();
  if (state.money.since !== iso && state.money.since !== iso.replace('.000Z', 'Z')) return '钱包时间不符';
  const root = localFile(dir, pending, file);
  // 主档已付，原票已完成 rename 而 archived 尚未保存。只允许核实后补标志。
  if (root === undefined && (!prev || !done || !receipts.length)) return prev ? '已入账待核档' : '原票不可读';
  const raw = root ?? done!;
  if (!raw) return '原票不可读';
  const ticket = bankRecord(raw);
  const amount = ticket?.earned;
  const credit = cents(amount);
  if (typeof amount !== 'number' || !(credit >= 100) || ticket.id !== id || ticket.source !== 'fish-bank' || ticket.kind !== 'bank_withdraw'
    || ticket.amount !== 0 || ticket.worldHours !== 0 || ticket.payee !== '鱼鱼银行'
    || typeof ticket.note !== 'string' || !ticket.note || ticket.note.length > 60 || Object.keys(ticket).length !== 8) {
    return hold('source', raw);
  }

  const history = related(localFile(dir, 'life-ledger.jsonl'), id, JSON.parse, true);
  const queued = state.pendingCashLedger?.filter(r => r.pendingId === id || r.refPendingId === id || r.id.includes(id)) ?? [];
  if (history.some(r => manualCredit(r, id))) return hold('manual', history);
  if (prev) {
    if (!matchesReceipt(prev, id, credit) || (done !== undefined && done !== raw)) return hold('payment', prev);
    for (const text of receipts) {
      try {
        const external = bankRecord(text) as unknown as TerminalReceiptRecord;
        if (matchesReceipt(external, id, credit) && external.settledAtMs === prev.settledAtMs) continue;
      } catch { /* 同号终态无法核验 */ }
      return hold('receipt', text);
    }
    if (history.length > 1 || (history.length === 1 && !matchesLedger(history[0], prev, credit))
      || (!history.length && !queued.length) || queued.length > 1
      || queued.some(r => !matchesLedger({ ...r }, prev, credit))) return hold('payment', { history, queued });
  } else if (history.length || queued.length) return hold('history', { history, queued });

  const bank = related(localFile(dir, 'fish-bank', 'ledger.jsonl'), id, bankRecord);
  const alias = aliasFor(id, bank.length > 0);
  if (alias) return hold('receipt', alias);
  // 银行先等面板最多 4 秒，再轮询 3.5 秒。正常投递不报警，缺证可自动重试。
  if (!bank.length) return prev ? '已记账缺扣款流水' : Date.now() - issued < 8000 ? null : '缺扣款流水';
  const [debit] = bank;
  const ts = typeof debit.ts === 'string' ? Date.parse(debit.ts) : NaN;
  if (bank.length !== 1 || debit.id !== id || debit.kind !== 'withdraw_demand'
    || cents(debit.amount) !== credit || !(cents(debit.demandAfter) >= 0)
    || !(issued <= ts && ts <= Date.now()) || new Date(ts).toISOString() !== debit.ts
    || typeof debit.note !== 'string' || !debit.note || debit.note.length > 60 || Object.keys(debit).length !== 6) {
    return hold('debit', bank);
  }
  if (!historyReadable) return '旧账不可读';
  if (prev && (prev.settledAtMs < ts || prev.settledAtMs > Date.now())) return hold('payment', prev);
  if (!prev) {
    const money = { ...state.money };
    const { ownAfter, allowanceAfter, cashAfter } = creditWallet({ money }, amount, 'own', { countAsEarned: false });
    if (cents(ownAfter) - cents(state.money.ownCash) !== credit || allowanceAfter !== state.money.allowanceCash
      || cents(cashAfter) - cents(state.money.cash) !== credit) return '钱包金额或精度异常';
    const rec: TerminalReceiptRecord = {
      pendingId: id, source: 'fish-bank', kind: 'bank_withdraw', status: 'applied',
      amount: 0, ownCreditCents: credit, settledAtMs: now.getTime(), archived: false,
    };
    const entry: LedgerRecordV2 = {
      id: 'pending-in-' + id, ts: now.toISOString(), kind: 'income', amount, source: 'fish-bank',
      account: 'own', ownDelta: amount, allowanceDelta: 0, ownAfter, allowanceAfter, pendingId: id,
      category: 'other', purpose: 'bank_withdraw', payee: '鱼鱼银行', note: '鱼鱼银行活期转回自有资金',
    };
    // 与工资流水共用落盘后补记队列。主档写成之前不改内存，不写流水或成功回执。
    const changes = {
      money, pendingReceiptRecords: { ...state.pendingReceiptRecords, [id]: rec },
      pendingCashLedger: [...(state.pendingCashLedger ?? []), entry],
    };
    save({ ...state, ...changes });
    Object.assign(state, changes);
    flush();
  }

  if (state.pendingCashLedger?.some(r => r.pendingId === id)) return '已入账待记流水';
  const saved = state.pendingReceiptRecords![id];
  if (root === undefined) {
    saved.archived = true;
    return true;
  }
  // Journey 可能已收走成功回执。只读复核两处，任何一处存在都不能重新发布。
  if (!receipts.length) {
    beforeReceipt(id);
    if (receiptFiles().length) return '待复核回执';
    writeTerminalReceipt(dir, saved);
  }
  if (localFile(dir, pending, file) !== raw) return hold('source');
  const rejected = localFile(dir, pending, 'failed', file);
  if (rejected !== undefined) return hold('refused', rejected);
  const archive = join(dir, pending, 'done');
  mkdirSync(archive, { recursive: true });
  const existing = localFile(dir, pending, 'done', file);
  if (existing === undefined) renameSync(join(dir, pending, file), join(archive, file));
  else if (existing === raw) unlinkSync(join(dir, pending, file));
  else return hold('source', existing);
  saved.archived = true;
  return true;
}
