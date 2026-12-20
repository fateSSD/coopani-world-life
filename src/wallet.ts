/**
 * 双账户钱包与防洗钱纯函数（v2.0）。
 *
 * 硬规则：
 *   1. allowanceCash（零花钱）：仅用于 basic_living（日常吃喝/基础旅途开销）与
 *      travel_souvenir_small（单件 <= 80 元且每趟累计 <= 150 元的小额手信）；
 *   2. ownCash（自有资金）：所有进阶与改善型消费（own_only）只扣 ownCash；
 *      零花钱用完或超手信额度时 ownCash 可兜底；
 *   3. 防洗钱硬锁：凡动用过 allowanceCash 支付（allowanceDelta < 0）购入的旅途小额手信，
 *      强制返回 nonResellable: true，严禁鱼市街摆摊转卖换取 ownCash；
 *   4. 绝不扣成负现金；退票/退房按历史实付占比原路退回，严禁 ownBack > origOwnPaid。
 */

export const SOUVENIR_SMALL_UNIT_CAP = 80;
export const SOUVENIR_TRIP_ALLOWANCE_CAP = 150;

export type WalletScope = 'basic_living' | 'travel_souvenir_small' | 'own_only';
export type WalletAccount = 'own' | 'allowance' | 'mixed';

export interface MoneyState {
  cash: number;
  earned: number;
  spent: number;
  walletVersion?: number;
  ownCash?: number;
  allowanceCash?: number;
}

export interface PendingPaymentNightShare {
  ownPaid: number;
  allowancePaid: number;
  ownRefunded: number;
  allowanceRefunded: number;
}

export interface PendingPaymentRecord {
  id: string;
  kind: string;
  scope?: WalletScope | string;
  tripId?: string;
  unitPrice?: number;
  ownPaid: number;
  allowancePaid: number;
  ownRefunded?: number;
  allowanceRefunded?: number;
  totalRefunded?: number;
  refundKeys?: string[];
  nightShares?: Record<string, PendingPaymentNightShare>;
  compKey?: string;
  souvenirAllowanceUsed?: number;
  atMs?: number;
}

export type PendingPaymentStateRecord = PendingPaymentRecord;

export interface WalletDebitInput {
  ownCash: number;
  allowanceCash: number;
  amount: number;
  scope: WalletScope;
  tripId?: string;
  unitPrice?: number;
  tripSouvenirAllowanceUsed?: Record<string, number>;
}

export interface WalletDebitResult {
  ok: boolean;
  code?: 'INVALID_AMOUNT' | 'INSUFFICIENT_OWN_CASH' | 'INSUFFICIENT_TOTAL_CASH';
  shortfall: number;
  effectiveScope: WalletScope;
  account: WalletAccount;
  ownDelta: number;
  allowanceDelta: number;
  ownAfter: number;
  allowanceAfter: number;
  souvenirAllowanceDelta: number;
  nonResellable: boolean;
}

export interface WalletRefundInput {
  origOwnPaid: number;
  origAllowancePaid: number;
  refundAmount: number;
  origSouvenirAllowanceUsed?: number;
}

export interface WalletRefundResult {
  ok: boolean;
  reason?: string;
  ownBack: number;
  allowBack: number;
  souvenirAllowanceRollback: number;
}

export interface StayPaymentRef {
  pendingId?: string;
  id?: string;
  dateKey?: string;
  ownPaid: number;
  allowancePaid: number;
  ownRefunded?: number;
  allowanceRefunded?: number;
}

export interface StayRefundSplitResult {
  ok: boolean;
  reason?: string;
  ownBack: number;
  allowBack: number;
  netOwnPaid: number;
  netAllowPaid: number;
}

export function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

/**
 * 幂等迁移旧单账户至 v2 双账户：
 * 未迁移时（walletVersion !== 2）将原 cash 100% 迁入 ownCash，allowanceCash = 0。
 */
export function migrateWallet(raw: Partial<MoneyState> | undefined | null): MoneyState {
  const earned = Math.max(0, round2(Number(raw?.earned) || 0));
  const spent = Math.max(0, round2(Number(raw?.spent) || 0));
  if (raw?.walletVersion === 2 && Number.isFinite(Number(raw.ownCash)) && Number.isFinite(Number(raw.allowanceCash))) {
    const ownCash = Math.max(0, round2(Number(raw.ownCash)));
    const allowanceCash = Math.max(0, round2(Number(raw.allowanceCash)));
    return {
      cash: round2(ownCash + allowanceCash),
      earned,
      spent,
      walletVersion: 2,
      ownCash,
      allowanceCash,
    };
  }
  const legacyCash = Math.max(0, round2(Number(raw?.cash) || 0));
  return {
    cash: legacyCash,
    earned,
    spent,
    walletVersion: 2,
    ownCash: legacyCash,
    allowanceCash: 0,
  };
}

/**
 * 兼容钩子：老单测直接改写 `s.money.cash = ...` 时，将差值同步到 ownCash，确保双账户镜像一致。
 */
export function reconcileExternalCashMutation(money: MoneyState): MoneyState {
  if (money.walletVersion !== 2 || typeof money.ownCash !== 'number' || typeof money.allowanceCash !== 'number') {
    const migrated = migrateWallet(money);
    money.walletVersion = migrated.walletVersion;
    money.ownCash = migrated.ownCash;
    money.allowanceCash = migrated.allowanceCash;
    money.cash = migrated.cash;
    return money;
  }
  const sum = round2(money.ownCash + money.allowanceCash);
  const cash = Math.max(0, round2(Number(money.cash) || 0));
  if (Math.abs(sum - cash) > 0.005) {
    const diff = round2(cash - sum);
    if (money.ownCash + diff >= 0) {
      money.ownCash = round2(money.ownCash + diff);
    } else {
      const rem = round2(diff + money.ownCash);
      money.ownCash = 0;
      money.allowanceCash = Math.max(0, round2(money.allowanceCash + rem));
    }
    money.cash = round2(money.ownCash + money.allowanceCash);
  }
  return money;
}

/**
 * 给鱼报钱时统一拆清两笔账户，不再只说模糊的「手上 X 元」（单 17 / 项 2）。
 * 老存档没双账户时把 cash 当自有、零花记 0；这里只读不 reconcile。
 */
export function formatWalletBrief(money: Partial<MoneyState> | null | undefined): string {
  const own = Math.max(0, round2(money?.ownCash ?? money?.cash ?? 0));
  const allow = Math.max(0, round2(money?.allowanceCash ?? 0));
  return `自有 ${Math.round(own)} 元 · 零花 ${Math.round(allow)} 元`;
}

export function syncCashMirror(money: MoneyState): MoneyState {
  const own = Math.max(0, round2(money.ownCash ?? 0));
  const allow = Math.max(0, round2(money.allowanceCash ?? 0));
  money.walletVersion = 2;
  money.ownCash = own;
  money.allowanceCash = allow;
  money.cash = round2(own + allow);
  return money;
}

export function resolveWalletDebit(input: WalletDebitInput): WalletDebitResult {
  const ownCash = Math.max(0, round2(input.ownCash));
  const allowanceCash = Math.max(0, round2(input.allowanceCash));
  const amount = round2(input.amount);

  if (!(amount >= 0) || !Number.isFinite(amount)) {
    return {
      ok: false,
      code: 'INVALID_AMOUNT',
      shortfall: 0,
      effectiveScope: input.scope,
      account: 'own',
      ownDelta: 0,
      allowanceDelta: 0,
      ownAfter: ownCash,
      allowanceAfter: allowanceCash,
      souvenirAllowanceDelta: 0,
      nonResellable: false,
    };
  }

  let effectiveScope: WalletScope = input.scope;
  if (effectiveScope === 'travel_souvenir_small') {
    const unit = round2(input.unitPrice ?? amount);
    if (unit > SOUVENIR_SMALL_UNIT_CAP) {
      effectiveScope = 'own_only';
    }
  }

  if (amount === 0) {
    return {
      ok: true,
      shortfall: 0,
      effectiveScope,
      account: 'own',
      ownDelta: 0,
      allowanceDelta: 0,
      ownAfter: ownCash,
      allowanceAfter: allowanceCash,
      souvenirAllowanceDelta: 0,
      nonResellable: false,
    };
  }

  if (effectiveScope === 'own_only') {
    if (ownCash + 1e-9 < amount) {
      return {
        ok: false,
        code: 'INSUFFICIENT_OWN_CASH',
        shortfall: round2(amount - ownCash),
        effectiveScope,
        account: 'own',
        ownDelta: 0,
        allowanceDelta: 0,
        ownAfter: ownCash,
        allowanceAfter: allowanceCash,
        souvenirAllowanceDelta: 0,
        nonResellable: false,
      };
    }
    return {
      ok: true,
      shortfall: 0,
      effectiveScope,
      account: 'own',
      ownDelta: -amount,
      allowanceDelta: 0,
      ownAfter: round2(ownCash - amount),
      allowanceAfter: allowanceCash,
      souvenirAllowanceDelta: 0,
      nonResellable: false,
    };
  }

  if (effectiveScope === 'basic_living') {
    const total = round2(ownCash + allowanceCash);
    if (total + 1e-9 < amount) {
      return {
        ok: false,
        code: 'INSUFFICIENT_TOTAL_CASH',
        shortfall: round2(amount - total),
        effectiveScope,
        account: 'own',
        ownDelta: 0,
        allowanceDelta: 0,
        ownAfter: ownCash,
        allowanceAfter: allowanceCash,
        souvenirAllowanceDelta: 0,
        nonResellable: false,
      };
    }
    const allowUsed = round2(Math.min(allowanceCash, amount));
    const ownUsed = round2(amount - allowUsed);
    const account: WalletAccount = allowUsed > 0 && ownUsed > 0 ? 'mixed' : allowUsed > 0 ? 'allowance' : 'own';
    return {
      ok: true,
      shortfall: 0,
      effectiveScope,
      account,
      ownDelta: ownUsed > 0 ? -ownUsed : 0,
      allowanceDelta: allowUsed > 0 ? -allowUsed : 0,
      ownAfter: round2(ownCash - ownUsed),
      allowanceAfter: round2(allowanceCash - allowUsed),
      souvenirAllowanceDelta: 0,
      nonResellable: false,
    };
  }

  // travel_souvenir_small: 受单趟 150 元零花钱额度约束
  const tripKey = String(input.tripId || 'default_trip').trim() || 'default_trip';
  const used = Math.max(0, round2(input.tripSouvenirAllowanceUsed?.[tripKey] ?? 0));
  const tripCapLeft = Math.max(0, round2(SOUVENIR_TRIP_ALLOWANCE_CAP - used));
  const allowAvail = round2(Math.min(allowanceCash, tripCapLeft, amount));
  const totalUsable = round2(allowAvail + ownCash);
  if (totalUsable + 1e-9 < amount) {
    return {
      ok: false,
      code: 'INSUFFICIENT_TOTAL_CASH',
      shortfall: round2(amount - totalUsable),
      effectiveScope,
      account: 'own',
      ownDelta: 0,
      allowanceDelta: 0,
      ownAfter: ownCash,
      allowanceAfter: allowanceCash,
      souvenirAllowanceDelta: 0,
      nonResellable: false,
    };
  }
  const ownUsed = round2(amount - allowAvail);
  const account: WalletAccount = allowAvail > 0 && ownUsed > 0 ? 'mixed' : allowAvail > 0 ? 'allowance' : 'own';
  return {
    ok: true,
    shortfall: 0,
    effectiveScope,
    account,
    ownDelta: ownUsed > 0 ? -ownUsed : 0,
    allowanceDelta: allowAvail > 0 ? -allowAvail : 0,
    ownAfter: round2(ownCash - ownUsed),
    allowanceAfter: round2(allowanceCash - allowAvail),
    souvenirAllowanceDelta: allowAvail,
    nonResellable: allowAvail > 0,
  };
}

export function creditWallet(
  state: { money: MoneyState },
  amount: number,
  target: 'own' | 'allowance' = 'own',
  opts?: { countAsEarned?: boolean },
): { ownAfter: number; allowanceAfter: number; cashAfter: number } {
  reconcileExternalCashMutation(state.money);
  const amt = Math.max(0, round2(amount));
  if (amt > 0) {
    if (target === 'allowance') {
      state.money.allowanceCash = round2((state.money.allowanceCash ?? 0) + amt);
    } else {
      state.money.ownCash = round2((state.money.ownCash ?? 0) + amt);
    }
    if (opts?.countAsEarned) {
      state.money.earned = round2((state.money.earned ?? 0) + amt);
    }
  }
  syncCashMirror(state.money);
  return {
    ownAfter: state.money.ownCash!,
    allowanceAfter: state.money.allowanceCash!,
    cashAfter: state.money.cash,
  };
}

export function debitWallet(
  state: { money: MoneyState; tripSouvenirAllowanceUsed?: Record<string, number> },
  opts: {
    amount: number;
    scope: WalletScope;
    tripId?: string;
    unitPrice?: number;
    countAsSpent?: boolean;
  },
): WalletDebitResult {
  reconcileExternalCashMutation(state.money);
  const res = resolveWalletDebit({
    ownCash: state.money.ownCash ?? 0,
    allowanceCash: state.money.allowanceCash ?? 0,
    amount: opts.amount,
    scope: opts.scope,
    tripId: opts.tripId,
    unitPrice: opts.unitPrice,
    tripSouvenirAllowanceUsed: state.tripSouvenirAllowanceUsed,
  });
  if (!res.ok) return res;

  state.money.ownCash = res.ownAfter;
  state.money.allowanceCash = res.allowanceAfter;
  if (opts.countAsSpent !== false && opts.amount > 0) {
    state.money.spent = round2((state.money.spent ?? 0) + round2(opts.amount));
  }
  if (res.souvenirAllowanceDelta > 0) {
    const tripKey = String(opts.tripId || 'default_trip').trim() || 'default_trip';
    state.tripSouvenirAllowanceUsed = {
      ...(state.tripSouvenirAllowanceUsed ?? {}),
      [tripKey]: round2((state.tripSouvenirAllowanceUsed?.[tripKey] ?? 0) + res.souvenirAllowanceDelta),
    };
  }
  syncCashMirror(state.money);
  return res;
}

export function resolveWalletRefund(input: WalletRefundInput): WalletRefundResult {
  const origOwn = Math.max(0, round2(input.origOwnPaid));
  const origAllow = Math.max(0, round2(input.origAllowancePaid));
  const origTotal = round2(origOwn + origAllow);
  const refund = round2(input.refundAmount);

  if (!(refund > 0) || !Number.isFinite(refund) || origTotal <= 0 || refund > origTotal + 0.005) {
    return {
      ok: false,
      reason: refund <= 0 ? '退款金额必须大于 0' : `退款金额 ${refund} 元超过原实付总额 ${origTotal} 元`,
      ownBack: 0,
      allowBack: 0,
      souvenirAllowanceRollback: 0,
    };
  }

  let ownBack: number;
  let allowBack: number;
  if (Math.abs(refund - origTotal) <= 0.005) {
    ownBack = origOwn;
    allowBack = origAllow;
  } else {
    const ratio = refund / origTotal;
    ownBack = Math.min(origOwn, round2(origOwn * ratio));
    allowBack = round2(refund - ownBack);
    if (allowBack > origAllow) {
      allowBack = origAllow;
      ownBack = Math.min(origOwn, round2(refund - allowBack));
    }
  }
  ownBack = Math.min(origOwn, Math.max(0, round2(ownBack)));
  allowBack = Math.min(origAllow, Math.max(0, round2(allowBack)));

  const origSouv = Math.max(0, round2(input.origSouvenirAllowanceUsed ?? 0));
  const souvenirAllowanceRollback = origAllow > 0 && origSouv > 0
    ? Math.min(origSouv, round2(origSouv * (allowBack / origAllow)))
    : 0;

  return {
    ok: true,
    ownBack,
    allowBack,
    souvenirAllowanceRollback,
  };
}

export function resolveStayRefundSplit(input: {
  paymentRefs: readonly StayPaymentRef[];
  refundAmount: number;
}): StayRefundSplitResult {
  const refs = input.paymentRefs;
  const fail = (reason: string): StayRefundSplitResult => ({
    ok: false, reason, ownBack: 0, allowBack: 0, netOwnPaid: 0, netAllowPaid: 0,
  });
  if (refs.some((r) => Boolean(String(r?.pendingId || r?.id || '').trim()))) {
    const seenPairs = new Set<string>();
    const occurrences = new Map<string, string[]>();
    for (const r of refs) {
      const id = String(r?.pendingId || r?.id || '').trim();
      if (!id) return fail('每笔支付引用必须携带本地支付 ID（MISSING_REF_PAYMENT_ID）');
      const dateKey = String(r?.dateKey || '').trim();
      const pair = `${id}|${dateKey}`;
      if (seenPairs.has(pair)) return fail('支付引用重复（DUPLICATE_PAYMENT_REF）');
      seenPairs.add(pair);
      const list = occurrences.get(id) ?? [];
      list.push(dateKey);
      occurrences.set(id, list);
    }
    for (const [, dates] of occurrences) {
      if (dates.length > 1 && (dates.some((d) => !d) || new Set(dates).size !== dates.length)) {
        return fail('同一支付 ID 重复引用（DUPLICATE_PAYMENT_REF）');
      }
    }
  }
  let netOwnPaid = 0;
  let netAllowPaid = 0;
  for (const r of refs) {
    netOwnPaid = round2(netOwnPaid + Math.max(0, round2(r.ownPaid - (r.ownRefunded ?? 0))));
    netAllowPaid = round2(netAllowPaid + Math.max(0, round2(r.allowancePaid - (r.allowanceRefunded ?? 0))));
  }
  const split = resolveWalletRefund({
    origOwnPaid: netOwnPaid,
    origAllowancePaid: netAllowPaid,
    refundAmount: input.refundAmount,
  });
  return {
    ok: split.ok,
    reason: split.reason,
    ownBack: split.ownBack,
    allowBack: split.allowBack,
    netOwnPaid,
    netAllowPaid,
  };
}

function splitCentsExact(total: number, count: number): number[] {
  const cents = Math.max(0, Math.round(round2(total) * 100));
  if (count <= 0) return [];
  const base = Math.floor(cents / count);
  const rem = cents - base * count;
  return Array.from({ length: count }, (_, idx) => (base + (idx < rem ? 1 : 0)) / 100);
}

/** 把一笔支付的原付金额按夜确定性拆分为整型/分精确份额（尾差守恒）。 */
export function buildNightShares(
  ownPaid: number,
  allowancePaid: number,
  nightDateKeys: readonly string[] | undefined,
): Record<string, PendingPaymentNightShare> | undefined {
  const keys: string[] = [];
  for (const raw of nightDateKeys ?? []) {
    const k = String(raw ?? '').trim();
    if (!k || keys.includes(k)) continue;
    keys.push(k);
  }
  if (!keys.length) return undefined;
  const ownParts = splitCentsExact(ownPaid, keys.length);
  const allowParts = splitCentsExact(allowancePaid, keys.length);
  const shares: Record<string, PendingPaymentNightShare> = {};
  keys.forEach((k, idx) => {
    shares[k] = {
      ownPaid: round2(ownParts[idx] ?? 0),
      allowancePaid: round2(allowParts[idx] ?? 0),
      ownRefunded: 0,
      allowanceRefunded: 0,
    };
  });
  return shares;
}

export interface BoundPaymentRef {
  pendingId?: string;
  id?: string;
  dateKey?: string;
  ownPaid?: number;
  allowancePaid?: number;
  ownRefunded?: number;
  allowanceRefunded?: number;
}

export interface BoundRefundUpdate {
  id: string;
  dateKey?: string;
  ownRefundedAdd: number;
  allowanceRefundedAdd: number;
}

export interface BoundRefundPlan {
  ok: boolean;
  errorCode?: string;
  reason?: string;
  ownBack: number;
  allowBack: number;
  updates: BoundRefundUpdate[];
  refIds: string[];
  totalAvailable: number;
}

function failBound(code: string, reason: string): BoundRefundPlan {
  return { ok: false, errorCode: code, reason, ownBack: 0, allowBack: 0, updates: [], refIds: [], totalAvailable: 0 };
}

/**
 * 强绑定本地台账的退差规划：
 *   - 每笔引用必须带本地支付 ID 并能在 pendingPayments 定位；
 *   - 重复 ID / 重复 (id,dateKey) 直接拒退，绝不重复累加余额；
 *   - 指定 dateKey 时严格限定该夜逐账户剩余份额并受父记录剩余上限约束；
 *   - 快照字段与台账冲突直接拒退，绝不信票面旧值；
 *   - 逐笔与合计均不可超退。
 */
export function planBoundRefund(input: {
  paymentRefs?: readonly BoundPaymentRef[];
  refPendingId?: string;
  pendingPayments: Record<string, PendingPaymentRecord>;
  refundAmount: number;
}): BoundRefundPlan {
  const refundAmount = round2(Number(input.refundAmount));
  if (!(refundAmount > 0) || !Number.isFinite(refundAmount)) {
    return failBound('INVALID_REFUND_AMOUNT', '退款金额必须大于 0。');
  }
  const rawRefs = Array.isArray(input.paymentRefs) ? input.paymentRefs : [];
  const refPendingId = String(input.refPendingId ?? '').trim();
  const refs: Array<{ id: string; dateKey: string; snap?: BoundPaymentRef }> = [];
  if (rawRefs.length > 0) {
    for (const raw of rawRefs) {
      if (!raw || typeof raw !== 'object') return failBound('MISSING_REF_PAYMENT_ID', '支付引用条目格式不合法。');
      const id = String(raw.pendingId ?? raw.id ?? '').trim();
      if (!id) return failBound('MISSING_REF_PAYMENT_ID', '每一笔支付引用都必须携带本地支付 ID（pendingId/id）。');
      refs.push({ id, dateKey: String(raw.dateKey ?? '').trim(), snap: raw });
    }
    if (refPendingId) {
      if (!input.pendingPayments[refPendingId]) return failBound('PENDING_PAYMENT_NOT_FOUND', `本地台账找不到关联支付 ${refPendingId}。`);
      if (!refs.some((r) => r.id === refPendingId)) {
        return failBound('REF_PENDING_MISMATCH', '混合引用的 refPendingId 与 paymentRefs 不一致。');
      }
    }
  } else if (refPendingId) {
    if (!input.pendingPayments[refPendingId]) return failBound('PENDING_PAYMENT_NOT_FOUND', `本地台账找不到关联支付 ${refPendingId}。`);
    refs.push({ id: refPendingId, dateKey: '' });
  } else {
    return failBound('MISSING_REF_PAYMENT', '退款票据缺少本地支付引用。');
  }

  const seenPairs = new Set<string>();
  const occurrences = new Map<string, string[]>();
  for (const r of refs) {
    const pair = `${r.id}|${r.dateKey}`;
    if (seenPairs.has(pair)) return failBound('DUPLICATE_PAYMENT_REF', `支付引用重复（${r.id}${r.dateKey ? `/${r.dateKey}` : ''}），已拒退防重复累加。`);
    seenPairs.add(pair);
    const list = occurrences.get(r.id) ?? [];
    list.push(r.dateKey);
    occurrences.set(r.id, list);
  }
  for (const [id, dates] of occurrences) {
    if (dates.length > 1 && (dates.some((d) => !d) || new Set(dates).size !== dates.length)) {
      return failBound('DUPLICATE_PAYMENT_REF', `同一支付 ID 重复引用（${id}），已拒退防重复累加。`);
    }
  }

  interface ResolvedRef {
    id: string;
    dateKey: string;
    effOwn: number;
    effAllow: number;
  }
  const resolved: ResolvedRef[] = [];
  let totalOwnCents = 0;
  let totalAllowCents = 0;
  for (const r of refs) {
    const rec = input.pendingPayments[r.id];
    if (!rec || typeof rec !== 'object') {
      return failBound('PENDING_PAYMENT_NOT_FOUND', `本地台账找不到支付 ${r.id}。`);
    }
    const recOwnPaid = round2(Number(rec.ownPaid) || 0);
    const recAllowPaid = round2(Number(rec.allowancePaid) || 0);
    const recOwnRefunded = round2(Number(rec.ownRefunded) || 0);
    const recAllowRefunded = round2(Number(rec.allowanceRefunded) || 0);
    const parentOwnRem = Math.max(0, round2(recOwnPaid - recOwnRefunded));
    const parentAllowRem = Math.max(0, round2(recAllowPaid - recAllowRefunded));

    let share: PendingPaymentNightShare | undefined;
    if (r.dateKey) {
      const hasShares = Boolean(
        rec.nightShares
        && typeof rec.nightShares === 'object'
        && Object.keys(rec.nightShares).length > 0,
      );
      if (hasShares) {
        share = rec.nightShares![r.dateKey];
        if (!share) return failBound('NIGHT_SHARE_NOT_FOUND', `支付 ${r.id} 没有 ${r.dateKey} 这一夜的分摊记录。`);
      }
    }
    const expectedOwnPaid = share ? round2(Number(share.ownPaid) || 0) : recOwnPaid;
    const expectedAllowPaid = share ? round2(Number(share.allowancePaid) || 0) : recAllowPaid;
    const expectedOwnRefunded = share ? round2(Number(share.ownRefunded) || 0) : recOwnRefunded;
    const expectedAllowRefunded = share ? round2(Number(share.allowanceRefunded) || 0) : recAllowRefunded;
    const snap = r.snap;
    if (snap) {
      const check = (rawVal: unknown, expected: number): boolean => {
        if (rawVal === undefined || rawVal === null) return true;
        const n = Number(rawVal);
        if (!Number.isFinite(n)) return false;
        return Math.abs(round2(n) - expected) <= 0.005;
      };
      if (
        !check(snap.ownPaid, expectedOwnPaid)
        || !check(snap.allowancePaid, expectedAllowPaid)
        || !check(snap.ownRefunded, expectedOwnRefunded)
        || !check(snap.allowanceRefunded, expectedAllowRefunded)
      ) {
        return failBound('PAYMENT_REF_CONFLICT', `支付引用 ${r.id}${r.dateKey ? `/${r.dateKey}` : ''} 的快照数值与本地台账冲突，已拒退。`);
      }
    }

    let availOwn: number;
    let availAllow: number;
    if (share) {
      const shareOwnRem = Math.max(0, round2(expectedOwnPaid - expectedOwnRefunded));
      const shareAllowRem = Math.max(0, round2(expectedAllowPaid - expectedAllowRefunded));
      availOwn = Math.min(shareOwnRem, parentOwnRem);
      availAllow = Math.min(shareAllowRem, parentAllowRem);
    } else {
      const nights = rec.nightShares && typeof rec.nightShares === 'object'
        ? Object.values(rec.nightShares)
        : [];
      if (nights.length > 0) {
        let sumOwn = 0;
        let sumAllow = 0;
        for (const sh of nights) {
          sumOwn += Math.max(0, round2((Number(sh.ownPaid) || 0) - (Number(sh.ownRefunded) || 0)));
          sumAllow += Math.max(0, round2((Number(sh.allowancePaid) || 0) - (Number(sh.allowanceRefunded) || 0)));
        }
        availOwn = Math.min(parentOwnRem, round2(sumOwn));
        availAllow = Math.min(parentAllowRem, round2(sumAllow));
      } else {
        availOwn = parentOwnRem;
        availAllow = parentAllowRem;
      }
    }
    if (!(availOwn + availAllow > 0)) {
      return failBound('NO_REFUNDABLE_AMOUNT', `支付 ${r.id}${r.dateKey ? `/${r.dateKey}` : ''} 已无剩余可退额。`);
    }
    totalOwnCents += Math.round(availOwn * 100);
    totalAllowCents += Math.round(availAllow * 100);
    resolved.push({ id: r.id, dateKey: r.dateKey, effOwn: availOwn, effAllow: availAllow });
  }

  const totalAvailable = round2((totalOwnCents + totalAllowCents) / 100);
  if (Math.round(refundAmount * 100) > totalOwnCents + totalAllowCents) {
    return failBound('REFUND_EXCEEDS_AVAILABLE', `退款 ${refundAmount} 元超过绑定支付剩余可退额 ${totalAvailable} 元。`);
  }
  const split = resolveWalletRefund({
    origOwnPaid: round2(totalOwnCents / 100),
    origAllowancePaid: round2(totalAllowCents / 100),
    refundAmount,
  });
  if (!split.ok) return failBound('REFUND_REJECTED', split.reason || '退款拆分失败。');
  let ownRemCents = Math.round(split.ownBack * 100);
  let allowRemCents = Math.round(split.allowBack * 100);
  const updates: BoundRefundUpdate[] = [];
  for (const r of resolved) {
    const takeOwn = Math.min(Math.round(r.effOwn * 100), ownRemCents);
    const takeAllow = Math.min(Math.round(r.effAllow * 100), allowRemCents);
    ownRemCents -= takeOwn;
    allowRemCents -= takeAllow;
    updates.push({
      id: r.id,
      ...(r.dateKey ? { dateKey: r.dateKey } : {}),
      ownRefundedAdd: round2(takeOwn / 100),
      allowanceRefundedAdd: round2(takeAllow / 100),
    });
  }
  if (ownRemCents !== 0 || allowRemCents !== 0) {
    return failBound('REFUND_ALLOCATION_FAILED', '退款逐笔分摊失败（剩余额度不足以覆盖）。');
  }
  return {
    ok: true,
    ownBack: split.ownBack,
    allowBack: split.allowBack,
    updates,
    refIds: resolved.map((r) => r.id),
    totalAvailable,
  };
}

export function souvenirTripAllowanceRemaining(
  tripSouvenirAllowanceUsed: Record<string, number> | undefined,
  tripId?: string,
): number {
  const key = String(tripId || 'default_trip').trim() || 'default_trip';
  const used = Math.max(0, round2(tripSouvenirAllowanceUsed?.[key] ?? 0));
  return Math.max(0, round2(SOUVENIR_TRIP_ALLOWANCE_CAP - used));
}
