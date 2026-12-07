/**
 * 芦花塘家庭账本（Ledger & Financial View，v2.0）。
 *
 * 兼容老版 `life-ledger.jsonl`（缺失新字段的历史行自动归为 own 账户），
 * 并为面板只读视图 `uiSnapshot.ledgerView` 与按需查询工具 `life_ledger_summary` 提供同源聚合计算。
 */
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { round2, souvenirTripAllowanceRemaining, type MoneyState, type WalletAccount } from './wallet.ts';

export type LedgerCategory =
  | 'work'
  | 'stall'
  | 'farm_ranch'
  | 'competition'
  | 'food_drink'
  | 'travel_basic'
  | 'travel_souvenir'
  | 'gear_cert_course'
  | 'home_decor'
  | 'pet_market'
  | 'loan_gift'
  | 'other';

export interface LedgerRecordV2 {
  id: string;
  ts: string;
  kind: 'income' | 'expense';
  amount: number;
  source: string;
  payee: string;
  note: string;
  account: WalletAccount;
  ownDelta: number;
  allowanceDelta: number;
  ownAfter?: number;
  allowanceAfter?: number;
  pendingId?: string;
  refPendingId?: string;
  refundId?: string;
  tripId?: string;
  category: LedgerCategory;
  purpose: string;
  nonResellable?: boolean;
}

export function inferCategoryFromSource(source: string, purpose?: string): LedgerCategory {
  const s = String(purpose || source || '').toLowerCase();
  if (s.includes('job_cycle_bonus') || s.includes('work')) return 'work';
  if (s.includes('stall') || s.includes('buyback')) return 'stall';
  if (s.includes('farm') || s.includes('ranch') || s.includes('fertilizer') || s.includes('feed')) return 'farm_ranch';
  if (s.includes('comp')) return 'competition';
  if (s.includes('travel_souvenir') || s.includes('travel_shopping') || s.includes('specialty')) return 'travel_souvenir';
  if (s.includes('travel') || s.includes('journey') || s.includes('spend') || s.includes('pending')) return 'travel_basic';
  if (s.includes('home') || s.includes('move') || s.includes('rent')) return 'home_decor';
  if (s.includes('cert') || s.includes('learn') || s.includes('course') || s.includes('maintain') || s.includes('equip')) return 'gear_cert_course';
  if (s.includes('pet') || s.includes('market') || s.includes('stock')) return 'pet_market';
  if (s.includes('loan') || s.includes('gift')) return 'loan_gift';
  if (s.includes('cook') || s.includes('act') || s.includes('buy')) return 'food_drink';
  return 'other';
}

export function normLedgerRecordV2(raw: unknown): LedgerRecordV2 | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id ?? '').trim();
  const ts = String(o.ts ?? '').trim();
  const amount = round2(Number(o.amount) || 0);
  const purpose = String(o.purpose ?? (o.source ?? 'unknown'));
  const allowZeroSmash = purpose === 'work_smash' && amount === 0;
  if (!id || !ts || (!allowZeroSmash && !(amount > 0))) return null;
  const kind: 'income' | 'expense' = o.kind === 'income' ? 'income' : 'expense';
  const source = String(o.source ?? 'unknown');
  const isLegacyMislabelledGift = source === 'user_gift'
    && kind === 'income'
    && (o.account === undefined || o.account === 'own')
    && !(typeof o.allowanceDelta === 'number' && Number.isFinite(o.allowanceDelta) && o.allowanceDelta !== 0);
  const account: WalletAccount = isLegacyMislabelledGift
    ? 'allowance'
    : (o.account === 'allowance' || o.account === 'mixed' || o.account === 'own'
      ? o.account
      : 'own');
  const ownDelta = isLegacyMislabelledGift
    ? 0
    : (typeof o.ownDelta === 'number' && Number.isFinite(o.ownDelta)
      ? round2(o.ownDelta)
      : (account === 'allowance' ? 0 : (kind === 'income' ? amount : -amount)));
  const allowanceDelta = isLegacyMislabelledGift
    ? amount
    : (typeof o.allowanceDelta === 'number' && Number.isFinite(o.allowanceDelta)
      ? round2(o.allowanceDelta)
      : (account === 'allowance' ? (kind === 'income' ? amount : -amount) : 0));
  const category = (typeof o.category === 'string' && o.category)
    ? (o.category as LedgerCategory)
    : inferCategoryFromSource(source, purpose);

  return {
    id,
    ts,
    kind,
    amount,
    source,
    payee: String(o.payee ?? ''),
    note: String(o.note ?? ''),
    account,
    ownDelta,
    allowanceDelta,
    ...(typeof o.ownAfter === 'number' ? { ownAfter: round2(o.ownAfter) } : {}),
    ...(typeof o.allowanceAfter === 'number' ? { allowanceAfter: round2(o.allowanceAfter) } : {}),
    ...(typeof o.pendingId === 'string' && o.pendingId ? { pendingId: o.pendingId } : {}),
    ...(typeof o.refPendingId === 'string' && o.refPendingId ? { refPendingId: o.refPendingId } : {}),
    ...(typeof o.refundId === 'string' && o.refundId ? { refundId: o.refundId } : {}),
    ...(typeof o.tripId === 'string' && o.tripId ? { tripId: o.tripId } : {}),
    category,
    purpose,
    ...(o.nonResellable ? { nonResellable: true } : {}),
  };
}

export function appendLedgerV2(
  dataDir: string,
  entry: Omit<LedgerRecordV2, 'account' | 'ownDelta' | 'allowanceDelta' | 'category' | 'purpose'> & Partial<Pick<LedgerRecordV2, 'account' | 'ownDelta' | 'allowanceDelta' | 'category' | 'purpose'>>,
): boolean {
  const amount = round2(entry.amount);
  const allowZeroSmash = entry.purpose === 'work_smash' && amount === 0;
  if (!allowZeroSmash && !(amount > 0)) return false;
  const full = normLedgerRecordV2({ ...entry, amount });
  if (!full) return false;
  try {
    mkdirSync(dataDir, { recursive: true });
    const file = join(dataDir, 'life-ledger.jsonl');
    let existing = '';
    try { existing = readFileSync(file, 'utf8'); } catch { existing = ''; }
    if (existing.includes(`"id":"${full.id}"`)) return false;
    appendFileSync(file, `${JSON.stringify(full)}\n`, 'utf8');
    return true;
  } catch {
    return false;
  }
}

export function readLedgerV2(dataDir: string, limit = 200): LedgerRecordV2[] {
  try {
    const raw = readFileSync(join(dataDir, 'life-ledger.jsonl'), 'utf8');
    const lines = raw.trim().split('\n').filter(Boolean);
    const slice = limit > 0 ? lines.slice(-limit) : lines;
    const out: LedgerRecordV2[] = [];
    for (const line of slice) {
      try {
        const parsed = normLedgerRecordV2(JSON.parse(line));
        if (parsed) out.push(parsed);
      } catch { /* ignore malformed lines */ }
    }
    return out;
  } catch {
    return [];
  }
}

export type LedgerRange = 'today' | '7d' | '30d' | 'current_trip';

export interface LedgerSummaryQuery {
  range?: LedgerRange;
  account?: 'all' | 'own' | 'allowance';
  category?: string;
  tripId?: string;
  limit?: number;
  nowMs: number;
}

export interface LedgerCategoryBreakdown {
  category: LedgerCategory;
  income: number;
  expense: number;
  sharePct: number;
}

export interface LedgerSummaryResult {
  range: LedgerRange;
  accountFilter: 'all' | 'own' | 'allowance';
  totalIncome: number;
  totalExpense: number;
  netBalance: number;
  ownIncome: number;
  ownExpense: number;
  allowanceIncome: number;
  allowanceExpense: number;
  byCategory: LedgerCategoryBreakdown[];
  entries: LedgerRecordV2[];
  count: number;
}

function localDayStartMs(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function isTravelLedgerRecord(r: Pick<LedgerRecordV2, 'tripId' | 'category' | 'source' | 'purpose'>): boolean {
  return Boolean(
    r.tripId
    || r.category === 'travel_basic'
    || r.category === 'travel_souvenir'
    || r.source === 'journey'
    || String(r.purpose || '').startsWith('travel_'),
  );
}

export function summarizeLedger(
  records: readonly LedgerRecordV2[],
  query: LedgerSummaryQuery,
): LedgerSummaryResult {
  const range: LedgerRange = query.range ?? '7d';
  const accountFilter = query.account ?? 'all';
  const nowMs = query.nowMs;

  let cutoffMs = 0;
  if (range === 'today') cutoffMs = localDayStartMs(nowMs);
  else if (range === '7d') cutoffMs = nowMs - 7 * 86_400_000;
  else if (range === '30d') cutoffMs = nowMs - 30 * 86_400_000;

  const filtered = records.filter((r) => {
    const tsMs = Date.parse(r.ts);
    if (range === 'current_trip') {
      if (!isTravelLedgerRecord(r)) return false;
      if (query.tripId && r.tripId && r.tripId !== query.tripId) return false;
    } else if (Number.isFinite(tsMs) && tsMs < cutoffMs) {
      return false;
    }
    if (accountFilter === 'own' && r.ownDelta === 0 && r.purpose !== 'work_smash') return false;
    if (accountFilter === 'allowance' && r.allowanceDelta === 0) return false;
    if (query.category && r.category !== query.category) return false;
    return true;
  });

  let totalIncome = 0;
  let totalExpense = 0;
  let ownIncome = 0;
  let ownExpense = 0;
  let allowanceIncome = 0;
  let allowanceExpense = 0;

  const catMap = new Map<LedgerCategory, { income: number; expense: number }>();

  for (const r of filtered) {
    if (r.kind === 'income') totalIncome = round2(totalIncome + r.amount);
    else totalExpense = round2(totalExpense + r.amount);

    if (r.ownDelta > 0) ownIncome = round2(ownIncome + r.ownDelta);
    if (r.ownDelta < 0) ownExpense = round2(ownExpense + Math.abs(r.ownDelta));
    if (r.allowanceDelta > 0) allowanceIncome = round2(allowanceIncome + r.allowanceDelta);
    if (r.allowanceDelta < 0) allowanceExpense = round2(allowanceExpense + Math.abs(r.allowanceDelta));

    const prev = catMap.get(r.category) ?? { income: 0, expense: 0 };
    if (r.kind === 'income') prev.income = round2(prev.income + r.amount);
    else prev.expense = round2(prev.expense + r.amount);
    catMap.set(r.category, prev);
  }

  const denom = totalIncome + totalExpense;
  const byCategory: LedgerCategoryBreakdown[] = [...catMap.entries()]
    .map(([category, v]) => ({
      category,
      income: v.income,
      expense: v.expense,
      sharePct: denom > 0 ? Math.round(((v.income + v.expense) / denom) * 1000) / 10 : 0,
    }))
    .sort((a, b) => (b.income + b.expense) - (a.income + a.expense));

  const limit = Math.max(1, Math.min(100, Math.round(query.limit ?? 20)));
  const entries = [...filtered].reverse().slice(0, limit);

  return {
    range,
    accountFilter,
    totalIncome,
    totalExpense,
    netBalance: round2(totalIncome - totalExpense),
    ownIncome,
    ownExpense,
    allowanceIncome,
    allowanceExpense,
    byCategory,
    entries,
    count: filtered.length,
  };
}

export interface LedgerViewSnapshot {
  readOnly: true;
  recent: LedgerRecordV2[];
  overview: {
    ownCash: number;
    allowanceCash: number;
    totalCash: number;
    stockHoldingValue: number;
    tripSouvenirAllowanceRemaining: number;
  };
  periods: {
    today: LedgerSummaryResult;
    '7d': LedgerSummaryResult;
    '30d': LedgerSummaryResult;
    current_trip: LedgerSummaryResult;
  };
}

export function buildLedgerView(
  state: { money: MoneyState; tripSouvenirAllowanceUsed?: Record<string, number>; modData?: Record<string, unknown> },
  records: readonly LedgerRecordV2[],
  nowMs: number,
  currentTripId?: string,
): LedgerViewSnapshot {
  const ownCash = round2(state.money.ownCash ?? state.money.cash ?? 0);
  const allowanceCash = round2(state.money.allowanceCash ?? 0);
  const marketData = state.modData?.official_luhuatang_market as { holdingValue?: number } | undefined;
  const stockHoldingValue = round2(Number(marketData?.holdingValue) || 0);

  return {
    readOnly: true,
    recent: [...records].reverse(),
    overview: {
      ownCash,
      allowanceCash,
      totalCash: round2(ownCash + allowanceCash),
      stockHoldingValue,
      tripSouvenirAllowanceRemaining: souvenirTripAllowanceRemaining(state.tripSouvenirAllowanceUsed, currentTripId),
    },
    periods: {
      today: summarizeLedger(records, { range: 'today', nowMs, limit: 25 }),
      '7d': summarizeLedger(records, { range: '7d', nowMs, limit: 25 }),
      '30d': summarizeLedger(records, { range: '30d', nowMs, limit: 25 }),
      current_trip: summarizeLedger(records, { range: 'current_trip', tripId: currentTripId, nowMs, limit: 25 }),
    },
  };
}
