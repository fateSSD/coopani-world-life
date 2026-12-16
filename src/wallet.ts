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

export interface PendingPaymentRecord {
  id: string;
  kind: string;
  tripId?: string;
  ownPaid: number;
  allowancePaid: number;
  ownRefunded: number;
  allowanceRefunded: number;
  souvenirAllowanceUsed?: number;
  atMs: number;
}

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
  let netOwnPaid = 0;
  let netAllowPaid = 0;
  for (const r of input.paymentRefs) {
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

export function souvenirTripAllowanceRemaining(
  tripSouvenirAllowanceUsed: Record<string, number> | undefined,
  tripId?: string,
): number {
  const key = String(tripId || 'default_trip').trim() || 'default_trip';
  const used = Math.max(0, round2(tripSouvenirAllowanceUsed?.[key] ?? 0));
  return Math.max(0, round2(SOUVENIR_TRIP_ALLOWANCE_CAP - used));
}
