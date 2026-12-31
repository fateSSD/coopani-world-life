/**
 * 芦花塘家庭账本（Ledger & Financial View，v2.0）。
 *
 * 兼容老版 `life-ledger.jsonl`（缺失新字段的历史行自动归为 own 账户），
 * 并为面板只读视图 `uiSnapshot.ledgerView` 与按需查询工具 `life_ledger_summary` 提供同源聚合计算。
 */
import { appendFileSync, mkdirSync, readFileSync, statSync } from 'node:fs';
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
  bankOwner?: string;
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
  /** 单 36 后续加固：退款账本行绑定的确定性分配串（引用/逐笔退款额）；同键不同分配时触发 LEDGER_ID_CONFLICT。 */
  refundBinding?: string;
  category: LedgerCategory;
  purpose: string;
  nonResellable?: boolean;
}

export function inferCategoryFromSource(source: string, purpose?: string): LedgerCategory {
  const s = String(purpose || source || '').toLowerCase();
  if (s.includes('job_cycle_bonus') || s.includes('paid_leave') || s.includes('career_leave') || s.includes('work')) return 'work';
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
    ...(typeof o.bankOwner === 'string' && o.bankOwner ? { bankOwner: o.bankOwner } : {}),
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
    ...(typeof o.refundBinding === 'string' && o.refundBinding.trim()
      ? { refundBinding: o.refundBinding.trim().slice(0, 2048) }
      : {}),
    category,
    purpose,
    ...(o.nonResellable ? { nonResellable: true } : {}),
  };
}

export type LedgerAppendStrictResult =
  | { ok: true; written: boolean; idempotent: boolean; appended?: string }
  | { ok: false; errorCode: 'INVALID_LEDGER_ENTRY' | 'LEDGER_PATH_NOT_FILE' | 'LEDGER_READ_FAILED' | 'LEDGER_ID_CONFLICT' | 'LEDGER_WRITE_FAILED'; reason: string };

/** 幂等语义键：仅忽略服务端生成的时间戳 ts，其余字段（含 refundBinding）严格参与比较。 */
function ledgerSemanticKey(rec: LedgerRecordV2): string {
  const rest: Record<string, unknown> = { ...rec };
  delete rest.ts;
  return JSON.stringify(rest);
}

/** 忽略 ts + refundBinding 的语义串：仅用于旧版无 refundBinding 的残留行向后兼容幂等判定。 */
function ledgerSemanticKeyLooseBinding(rec: LedgerRecordV2): string {
  const rest: Record<string, unknown> = { ...rec };
  delete rest.ts;
  delete rest.refundBinding;
  return JSON.stringify(rest);
}

/**
 * 语义相等判定：
 * - 两边都有 refundBinding → 必须完全一致（同键换引用/换分配即冲突）；
 * - 一边有、一边缺（旧版残留行无绑定字段）→ 仅按其余语义字段比较，兼容旧残留行幂等补齐；
 * - 两边都无 → 按原规则（仅忽略 ts）。
 */
function ledgerSemanticEqual(a: LedgerRecordV2, b: LedgerRecordV2): boolean {
  if (a.refundBinding !== undefined && b.refundBinding !== undefined) {
    return a.refundBinding === b.refundBinding && ledgerSemanticKeyLooseBinding(a) === ledgerSemanticKeyLooseBinding(b);
  }
  if (a.refundBinding !== undefined || b.refundBinding !== undefined) {
    return ledgerSemanticKeyLooseBinding(a) === ledgerSemanticKeyLooseBinding(b);
  }
  return ledgerSemanticKey(a) === ledgerSemanticKey(b);
}

/**
 * 严格账本写入：区分「同幂等键且内容匹配（已写成功）」与真正失败。
 * - 同一 id 已存在且规范化内容一致 → ok:true, idempotent:true（不追加第二行）；
 * - 同一 id 内容不一致 → ok:false LEDGER_ID_CONFLICT；
 * - 路径为目录/不可读/不可写 → ok:false 对应错误，调用方必须回滚而不是当已写成功。
 */
export function appendLedgerV2Strict(
  dataDir: string,
  entry: Omit<LedgerRecordV2, 'account' | 'ownDelta' | 'allowanceDelta' | 'category' | 'purpose'> & Partial<Pick<LedgerRecordV2, 'account' | 'ownDelta' | 'allowanceDelta' | 'category' | 'purpose'>>,
): LedgerAppendStrictResult {
  const amount = round2(entry.amount);
  const allowZeroSmash = entry.purpose === 'work_smash' && amount === 0;
  if (!allowZeroSmash && !(amount > 0)) {
    return { ok: false, errorCode: 'INVALID_LEDGER_ENTRY', reason: '账本金额必须大于 0。' };
  }
  const full = normLedgerRecordV2({ ...entry, amount });
  if (!full) {
    return { ok: false, errorCode: 'INVALID_LEDGER_ENTRY', reason: '账本记录字段不合法。' };
  }
  try {
    mkdirSync(dataDir, { recursive: true });
  } catch (e) {
    return { ok: false, errorCode: 'LEDGER_WRITE_FAILED', reason: `账本目录不可写：${(e as Error)?.message ?? e}` };
  }
  const file = join(dataDir, 'life-ledger.jsonl');
  let existing = '';
  try {
    const st = statSync(file);
    if (!st.isFile()) {
      return { ok: false, errorCode: 'LEDGER_PATH_NOT_FILE', reason: 'life-ledger.jsonl 不是普通文件（可能是目录/重解析点）。' };
    }
    existing = readFileSync(file, 'utf8');
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') existing = '';
    else return { ok: false, errorCode: 'LEDGER_READ_FAILED', reason: `账本不可读：${(e as Error)?.message ?? e}` };
  }
  const fullText = JSON.stringify(full);
  if (existing) {
    for (const line of existing.split('\n')) {
      if (!line.trim()) continue;
      try {
        const parsed = normLedgerRecordV2(JSON.parse(line));
        if (!parsed || parsed.id !== full.id) continue;
        if (JSON.stringify(parsed) === fullText || ledgerSemanticEqual(parsed, full)) {
          return { ok: true, written: false, idempotent: true };
        }
        return { ok: false, errorCode: 'LEDGER_ID_CONFLICT', reason: `账本幂等键 ${full.id} 已存在但语义内容不一致。` };
      } catch { /* 跳过坏行继续找幂等键 */ }
    }
  }
  try {
    /* 末行合法但无结尾换行时先补分隔符，避免新旧 JSONL 行粘连成不可解析脏行。 */
    const sep = existing.length > 0 && !existing.endsWith('\n') ? '\n' : '';
    const chunk = `${sep}${fullText}\n`;
    appendFileSync(file, chunk, 'utf8');
    return { ok: true, written: true, idempotent: false, appended: chunk };
  } catch (e) {
    return { ok: false, errorCode: 'LEDGER_WRITE_FAILED', reason: `账本写入失败：${(e as Error)?.message ?? e}` };
  }
}

export function appendLedgerV2(
  dataDir: string,
  entry: Omit<LedgerRecordV2, 'account' | 'ownDelta' | 'allowanceDelta' | 'category' | 'purpose'> & Partial<Pick<LedgerRecordV2, 'account' | 'ownDelta' | 'allowanceDelta' | 'category' | 'purpose'>>,
): boolean {
  const res = appendLedgerV2Strict(dataDir, entry);
  return res.ok && res.written === true;
}

export function readLedgerV2(dataDir: string, limit = 200, bankOwner?: string): LedgerRecordV2[] {
  try {
    const raw = readFileSync(join(dataDir, 'life-ledger.jsonl'), 'utf8');
    const lines = raw.trim().split('\n').filter(Boolean);
    const slice = bankOwner === undefined && limit > 0 ? lines.slice(-limit) : lines;
    const out: LedgerRecordV2[] = [];
    for (const line of slice) {
      try {
        const parsed = normLedgerRecordV2(JSON.parse(line));
        if (!parsed) continue;
        if (bankOwner !== undefined && (parsed.bankOwner || parsed.source === 'life_whale_exchange')) {
          if (!bankOwner || parsed.bankOwner !== bankOwner) continue;
          delete parsed.bankOwner;
        }
        out.push(parsed);
      } catch { /* ignore malformed lines */ }
    }
    return limit > 0 ? out.slice(-limit) : out;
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

// ─────────────────────────────────────────────────────────────────────────────
// 独立鲸联券流水账本（life-whale-ledger.jsonl）。
// 与元账 life-ledger.jsonl 物理隔离：readLedgerV2 / appendLedgerV2 / summarizeLedger
// 绝不混入鲸联券记录。四态写入 appended / duplicate / invalid / io_error。
// ─────────────────────────────────────────────────────────────────────────────

export type WhaleLedgerSource =
  | 'stall_buy' | 'stall_sell' | 'stall_buyback' | 'shop_buy' | 'shop_sell'
  | 'shop_license' | 'shop_npc_settle' | 'gig_recruit_escrow' | 'gig_recruit_refund'
  | 'gig_performer_fee' | 'gig_royalty' | 'bank_exchange_in' | 'bank_exchange_out'
  | 'bank_deposit_open' | 'bank_deposit_withdraw' | 'street_ad_fee' | 'wage_direct';

export interface WhaleLedgerRecord {
  bankOwner?: string;
  id: string;
  ts: string;
  kind: 'income' | 'expense';
  amount: number;
  source: WhaleLedgerSource;
  balanceAfter?: number;
  itemName?: string;
  item?: string;
  qty?: number;
  itemSubtotal?: number;
  shippingFee?: number;
  taxOrFee?: number;
  note?: string;
  orderId?: string;
  counterparty?: string;
  adId?: string;
  tier?: string;
  townId?: string;
}

/** 仅接受原生有限且 > 0 的金额；balanceAfter 仅原生有限数字（含真 0）保留。 */
export function normWhaleLedgerRecord(raw: unknown): WhaleLedgerRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id ?? '').trim();
  const ts = String(o.ts ?? '').trim();
  if (!id || !ts) return null;
  if (!(typeof o.amount === 'number' && Number.isFinite(o.amount) && o.amount > 0)) return null;
  const kind: 'income' | 'expense' = o.kind === 'income' ? 'income' : 'expense';
  const source = String(o.source ?? 'unknown') as WhaleLedgerSource;
  const out: WhaleLedgerRecord = { id, ts, kind, amount: o.amount, source };
  if (typeof o.bankOwner === 'string' && o.bankOwner) out.bankOwner = o.bankOwner;
  if (typeof o.balanceAfter === 'number' && Number.isFinite(o.balanceAfter)) out.balanceAfter = o.balanceAfter;
  if (typeof o.itemName === 'string' && o.itemName) out.itemName = o.itemName;
  if (typeof o.item === 'string' && o.item) out.item = o.item;
  if (typeof o.qty === 'number' && Number.isFinite(o.qty)) out.qty = o.qty;
  if (typeof o.itemSubtotal === 'number' && Number.isFinite(o.itemSubtotal)) out.itemSubtotal = o.itemSubtotal;
  if (typeof o.shippingFee === 'number' && Number.isFinite(o.shippingFee)) out.shippingFee = o.shippingFee;
  if (typeof o.taxOrFee === 'number' && Number.isFinite(o.taxOrFee)) out.taxOrFee = o.taxOrFee;
  if (typeof o.note === 'string' && o.note) out.note = o.note;
  if (typeof o.orderId === 'string' && o.orderId) out.orderId = o.orderId;
  if (typeof o.counterparty === 'string' && o.counterparty) out.counterparty = o.counterparty;
  if (typeof o.adId === 'string' && o.adId) out.adId = o.adId;
  if (typeof o.tier === 'string' && o.tier) out.tier = o.tier;
  if (typeof o.townId === 'string' && o.townId) out.townId = o.townId;
  return out;
}

export type WhaleLedgerWriteStatus = 'appended' | 'duplicate' | 'invalid' | 'io_error';

/**
 * 追加一条鲸联券流水。四态语义：
 * - invalid：缺合法 id / ts / amount —— 绝不视为已入账的重复事件；
 * - duplicate：仅当逐行解析既有 JSONL 命中同一业务 id（已持久化）；
 * - appended：appendFileSync 成功；
 * - io_error：任何 I/O 异常（含 dataDir 不可写 / 磁盘满）。
 */
export function appendWhaleLedger(dataDir: string, entry: unknown): WhaleLedgerWriteStatus {
  const full = normWhaleLedgerRecord(entry);
  if (!full) return 'invalid';
  try {
    mkdirSync(dataDir, { recursive: true });
    const file = join(dataDir, 'life-whale-ledger.jsonl');
    let existing = '';
    try { existing = readFileSync(file, 'utf8'); } catch { existing = ''; }
    for (const line of existing.split('\n')) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line);
        if (parsed && typeof parsed.id === 'string' && parsed.id === full.id) return 'duplicate';
      } catch { /* ignore malformed lines */ }
    }
    appendFileSync(file, `${JSON.stringify(full)}\n`, 'utf8');
    return 'appended';
  } catch {
    return 'io_error';
  }
}

export function readWhaleLedger(dataDir: string, limit = 200, bankOwner?: string): WhaleLedgerRecord[] {
  try {
    const raw = readFileSync(join(dataDir, 'life-whale-ledger.jsonl'), 'utf8');
    const lines = raw.trim().split('\n').filter(Boolean);
    const slice = bankOwner === undefined && limit > 0 ? lines.slice(-limit) : lines;
    const out: WhaleLedgerRecord[] = [];
    for (const line of slice) {
      try {
        const parsed = normWhaleLedgerRecord(JSON.parse(line));
        if (!parsed) continue;
        if (bankOwner !== undefined) {
          if (!bankOwner || parsed.bankOwner !== bankOwner) continue;
          delete parsed.bankOwner;
        }
        out.push(parsed);
      } catch { /* ignore malformed lines */ }
    }
    return limit > 0 ? out.slice(-limit) : out;
  } catch {
    return [];
  }
}

export type WhaleLedgerRange = 'today' | '7d' | '30d' | 'all';

export interface WhaleLedgerSummaryQuery {
  range?: WhaleLedgerRange;
  limit?: number;
  nowMs: number;
}

export interface WhaleLedgerSummaryResult {
  range: WhaleLedgerRange;
  totalIncome: number;
  totalExpense: number;
  netBalance: number;
  entries: WhaleLedgerRecord[];
  count: number;
}

export function summarizeWhaleLedger(
  records: readonly WhaleLedgerRecord[],
  query: WhaleLedgerSummaryQuery,
): WhaleLedgerSummaryResult {
  const range: WhaleLedgerRange = query.range ?? '7d';
  const nowMs = query.nowMs;
  let cutoffMs = 0;
  if (range === 'today') cutoffMs = localDayStartMs(nowMs);
  else if (range === '7d') cutoffMs = nowMs - 7 * 86_400_000;
  else if (range === '30d') cutoffMs = nowMs - 30 * 86_400_000;

  const filtered = records.filter((r) => {
    if (range === 'all') return true;
    const tsMs = Date.parse(r.ts);
    return !(Number.isFinite(tsMs) && tsMs < cutoffMs);
  });
  let totalIncome = 0;
  let totalExpense = 0;
  for (const r of filtered) {
    if (r.kind === 'income') totalIncome = round2(totalIncome + r.amount);
    else totalExpense = round2(totalExpense + r.amount);
  }
  const limit = Math.max(1, Math.min(100, Math.round(query.limit ?? 20)));
  const entries = [...filtered].reverse().slice(0, limit);
  return {
    range,
    totalIncome,
    totalExpense,
    netBalance: round2(totalIncome - totalExpense),
    entries,
    count: filtered.length,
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

/** 单 41 退修：从持久账本历史识别已全退原支付的终态证据（仅按当前支付 ID 过滤相关行）。 */
export interface LedgerPaymentHistoryEvidence {
  status: 'none' | 'refunded' | 'conflict';
  ownPaid?: number;
  allowancePaid?: number;
  ownRefunded?: number;
  allowanceRefunded?: number;
  amount?: number;
  reason?: string;
}

let ledgerHistoryLinesCache: { file: string; mtimeMs: number; size: number; lines: string[] } | null = null;

function readLedgerLinesCached(dataDir: string): string[] | null {
  const file = join(dataDir, 'life-ledger.jsonl');
  try {
    const st = statSync(file);
    if (ledgerHistoryLinesCache && ledgerHistoryLinesCache.file === file
      && ledgerHistoryLinesCache.mtimeMs === st.mtimeMs && ledgerHistoryLinesCache.size === st.size) {
      return ledgerHistoryLinesCache.lines;
    }
    const raw = readFileSync(file, 'utf8');
    const lines = raw.split(/\r?\n/);
    ledgerHistoryLinesCache = { file, mtimeMs: st.mtimeMs, size: st.size, lines };
    return lines;
  } catch {
    return null;
  }
}

const LEDGER_PAYMENT_SOURCES = new Set(['journey', 'life-pending', 'legacy_spend', 'life-spend']);

/** 单 41 退修：账本历史行的来源须与支付来源同口径；缺 source 的旧行兼容，显式非字符串/未知来源拒绝。 */
function ledgerPaymentSourceOk(raw: unknown): boolean {
  if (raw === undefined) return true;
  if (typeof raw !== 'string') return false;
  const s = raw.trim();
  if (!s) return true;
  return LEDGER_PAYMENT_SOURCES.has(s);
}

/** 支出行的 id 只能是 spend-<支付ID> 或 pending-out-<支付ID>；返回其指向的支付 ID。 */
function chargeRowSuffix(rowId: string): string | null {
  if (rowId.startsWith('spend-')) return rowId.slice('spend-'.length);
  if (rowId.startsWith('pending-out-')) return rowId.slice('pending-out-'.length);
  return null;
}

export function readLedgerPaymentHistory(dataDir: string, id: string): LedgerPaymentHistoryEvidence {
  if (!id) return { status: 'none' };
  const lines = readLedgerLinesCached(dataDir);
  if (!lines) return { status: 'none' };
  const charges: { rowId: string; own: number; allow: number; amount: number }[] = [];
  const refunds: { own: number; allow: number }[] = [];
  let conflictReason: string | null = null;
  const markConflict = (reason: string): void => { if (!conflictReason) conflictReason = reason; };
  const cents = (v: unknown): number | null => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    const c = Math.round(v * 100);
    return Number.isSafeInteger(c) ? c : null;
  };
  const refundIds = new Set<string>();
  const refundPendingIds = new Set<string>();
  for (const line of lines) {
    if (!line || !line.includes(id)) continue;
    let row: Record<string, unknown>;
    try {
      const parsed = JSON.parse(line);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      row = parsed as Record<string, unknown>;
    } catch {
      markConflict('相关账本行损坏或金额不自洽');
      continue;
    }
    const kind = row.kind;
    const rowIdRaw = row.id;
    const rowIdBad = rowIdRaw !== undefined && typeof rowIdRaw !== 'string';
    const rowId = typeof rowIdRaw === 'string' ? rowIdRaw.trim() : '';
    const pendingIdRaw = row.pendingId;
    const pendingIdBad = pendingIdRaw !== undefined && typeof pendingIdRaw !== 'string';
    const pendingId = typeof pendingIdRaw === 'string' ? pendingIdRaw.trim() : '';
    const refPendingId = typeof row.refPendingId === 'string' ? row.refPendingId.trim() : '';
    const chargeSuffix = rowId ? chargeRowSuffix(rowId) : null;
    const chargeRelated = kind === 'expense' && (pendingId === id || chargeSuffix === id);
    if (chargeRelated) {
      if (rowIdBad || !rowId || chargeSuffix !== id) {
        markConflict('支出行 ID 与支付 ID 不一致');
        continue;
      }
      if (pendingIdBad || (pendingId && pendingId !== id)) {
        markConflict('支出行 pendingId 与支付 ID 不一致');
        continue;
      }
      if (!ledgerPaymentSourceOk(row.source)) {
        markConflict('支出行来源非法');
        continue;
      }
      const ownDelta = cents(row.ownDelta);
      const allowDelta = cents(row.allowanceDelta);
      const amount = cents(row.amount);
      if (ownDelta === null || allowDelta === null || amount === null
        || ownDelta > 0 || allowDelta > 0 || !(amount > 0)
        || -ownDelta + -allowDelta !== amount) {
        markConflict('相关账本行损坏或金额不自洽');
        continue;
      }
      charges.push({ rowId, own: -ownDelta, allow: -allowDelta, amount });
      continue;
    }
    const isRefund = kind === 'income' && refPendingId === id;
    if (isRefund) {
      if (rowIdBad || !rowId) {
        markConflict('退款行缺少唯一标识');
        continue;
      }
      if (pendingIdBad) {
        markConflict('退款行 pendingId 非法');
        continue;
      }
      /* 单 41：已知 pending-refund-<req.id> 格式必须与显式 pendingId 严格自洽；旧格式行保持兼容。 */
      if (rowId.startsWith('pending-refund-')) {
        const suffix = rowId.slice('pending-refund-'.length);
        if (!suffix || !pendingId || rowId !== `pending-refund-${pendingId}`) {
          markConflict('退款行 ID 与 pendingId 绑定不一致');
          continue;
        }
      }
      if (!ledgerPaymentSourceOk(row.source)) {
        markConflict('退款行来源非法');
        continue;
      }
      const ownDelta = cents(row.ownDelta);
      const allowDelta = cents(row.allowanceDelta);
      const amount = cents(row.amount);
      if (ownDelta === null || allowDelta === null || amount === null
        || ownDelta < 0 || allowDelta < 0 || !(amount > 0)
        || ownDelta + allowDelta !== amount) {
        markConflict('相关账本行损坏或金额不自洽');
        continue;
      }
      if (refundIds.has(rowId)) {
        markConflict('同一退款标识重复出现');
        continue;
      }
      if (pendingId && refundPendingIds.has(pendingId)) {
        markConflict('同一退款 pendingId 重复出现');
        continue;
      }
      refundIds.add(rowId);
      if (pendingId) refundPendingIds.add(pendingId);
      refunds.push({ own: ownDelta, allow: allowDelta });
    }
  }
  if (conflictReason) return { status: 'conflict', reason: conflictReason };
  if (!charges.length && !refunds.length) return { status: 'none' };
  if (!charges.length) return { status: 'conflict', reason: '只有退款入账记录，缺少原支付支出记录' };
  if (charges.length > 1) return { status: 'conflict', reason: '同一支付存在多条原支出记录' };
  const charge = charges[0];
  let ownRefC = 0;
  let allowRefC = 0;
  for (const r of refunds) { ownRefC += r.own; allowRefC += r.allow; }
  if (ownRefC > charge.own || allowRefC > charge.allow) {
    return { status: 'conflict', reason: '历史退款超过原支付分账' };
  }
  if (ownRefC === charge.own && allowRefC === charge.allow && (ownRefC + allowRefC) > 0) {
    return {
      status: 'refunded',
      ownPaid: charge.own / 100,
      allowancePaid: charge.allow / 100,
      ownRefunded: ownRefC / 100,
      allowanceRefunded: allowRefC / 100,
      amount: charge.amount / 100,
    };
  }
  return { status: 'conflict', reason: '历史退款未按原分账逐账户退足' };
}
