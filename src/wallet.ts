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
  /** 持久记录的原支付来源渠道（legacy_spend / journey / life-pending 等），用于跨 120 条判重与核账。 */
  source?: string;
  atMs?: number;
}

export type PendingPaymentStateRecord = PendingPaymentRecord;

/** 单 41：完全退款/撤销后的原支付跨通道终态（不被 pendingPayments 120 条裁切清理）。 */
export interface PendingPaymentTerminalRecord {
  id: string;
  kind: string;
  source?: string;
  ownPaid: number;
  allowancePaid: number;
  ownRefunded: number;
  allowanceRefunded: number;
  totalRefunded?: number;
  amount: number;
  status: 'refunded' | 'cancelled' | 'rejected';
  atMs?: number;
  settledAtMs: number;
  refundKeys?: string[];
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

export interface BoundNightRefundTarget {
  own?: number;
  allowance?: number;
  total?: number;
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
export function applyNightShareRefundAllocation(
  nightShares: Record<string, PendingPaymentNightShare> | undefined,
  ownBack: number,
  allowanceBack: number,
): { ok: boolean; ownRemaining: number; allowanceRemaining: number } {
  if (!nightShares || typeof nightShares !== 'object') {
    const ownRem = round2(ownBack);
    const allowRem = round2(allowanceBack);
    return { ok: ownRem <= 0.005 && allowRem <= 0.005, ownRemaining: ownRem, allowanceRemaining: allowRem };
  }
  let ownLeftC = Math.round(round2(ownBack) * 100);
  let allowLeftC = Math.round(round2(allowanceBack) * 100);
  for (const sh of Object.values(nightShares)) {
    if (ownLeftC <= 0 && allowLeftC <= 0) break;
    const ownRemC = Math.max(0, Math.round(round2((Number(sh.ownPaid) || 0) - (Number(sh.ownRefunded) || 0)) * 100));
    const allowRemC = Math.max(0, Math.round(round2((Number(sh.allowancePaid) || 0) - (Number(sh.allowanceRefunded) || 0)) * 100));
    const takeOwnC = Math.min(ownRemC, ownLeftC);
    const takeAllowC = Math.min(allowRemC, allowLeftC);
    if (takeOwnC > 0) {
      sh.ownRefunded = round2((Number(sh.ownRefunded) || 0) + takeOwnC / 100);
      ownLeftC -= takeOwnC;
    }
    if (takeAllowC > 0) {
      sh.allowanceRefunded = round2((Number(sh.allowanceRefunded) || 0) + takeAllowC / 100);
      allowLeftC -= takeAllowC;
    }
  }
  return { ok: ownLeftC === 0 && allowLeftC === 0, ownRemaining: ownLeftC / 100, allowanceRemaining: allowLeftC / 100 };
}

function validPaymentRefId(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const s = raw.trim();
  return s.length > 0 && s.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(s);
}

function toCents(n: unknown): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.round(round2(v) * 100));
}

/**
 * 强绑定本地台账的退差规划：
 *   - 每笔引用必须为合法对象、必须携带合法本地支付 ID（pendingId/id 二选一或一致），
 *     dateKey 可选；非法/空条目整票拒绝，不静默过滤；
 *   - 按完整键精确匹配 pendingPayments，绝不截断/取前 80 字符；
 *   - 同一支付 ID 跨所有引用共享父记录剩余逐账户上限，多夜引用另受各自 nightShares 份额上限；
 *     无 nightShares 时禁止用 dateKey 扩容；
 *   - 重复 ID / 重复 (id,dateKey) 直接拒退；
 *   - 快照字段与台账冲突直接拒退（显式过时 Refunded=0 视为冲突，不静默忽略）；
 *   - 逐笔与合计均不可超退。
 */
export function planBoundRefund(input: {
  paymentRefs?: readonly BoundPaymentRef[];
  refPendingId?: string;
  refPendingIdInvalid?: boolean;
  pendingPayments: Record<string, PendingPaymentRecord>;
  refundAmount: number;
  /** 单 37 返修：逐夜退款目标/限额（与票面 nightDateKeys 对齐，禁止跨夜错配）。 */
  nightTargets?: Record<string, BoundNightRefundTarget>;
}): BoundRefundPlan {
  const refundAmount = round2(Number(input.refundAmount));
  if (!(refundAmount > 0) || !Number.isFinite(refundAmount)) {
    return failBound('INVALID_REFUND_AMOUNT', '退款金额必须大于 0。');
  }
  if (input.paymentRefs !== undefined && input.paymentRefs !== null && !Array.isArray(input.paymentRefs)) {
    return failBound('INVALID_PAYMENT_REF', 'paymentRefs 必须是数组。');
  }
  if (input.refPendingIdInvalid === true) {
    return failBound('INVALID_PAYMENT_REF', 'refPendingId 类型或内容非法，整票拒退。');
  }
  const rawRefs = Array.isArray(input.paymentRefs) ? input.paymentRefs : [];
  const refPendingRaw = input.refPendingId;
  if (refPendingRaw !== undefined
    && (typeof refPendingRaw !== 'string' || !validPaymentRefId(refPendingRaw) || !refPendingRaw.trim())) {
    return failBound('INVALID_PAYMENT_REF', 'refPendingId 必须为合法本地支付 ID。');
  }
  const refPendingId = typeof refPendingRaw === 'string' ? refPendingRaw.trim() : '';
  interface ParsedRef {
    id: string;
    dateKey: string;
    snap?: BoundPaymentRef;
  }
  const refs: ParsedRef[] = [];
  if (rawRefs.length > 0) {
    for (const raw of rawRefs) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw) || (raw as { invalid?: unknown }).invalid === true) {
        return failBound('INVALID_PAYMENT_REF', 'paymentRefs 包含非法/空条目，整票拒退。');
      }
      const r = raw as BoundPaymentRef & { invalid?: boolean };
      const hasPending = Object.prototype.hasOwnProperty.call(r, 'pendingId') && r.pendingId !== undefined;
      const hasId = Object.prototype.hasOwnProperty.call(r, 'id') && r.id !== undefined;
      if (hasPending && !validPaymentRefId(r.pendingId)) {
        return failBound('INVALID_PAYMENT_REF', 'paymentRefs.pendingId 不是合法本地支付 ID。');
      }
      if (hasId && !validPaymentRefId(r.id)) {
        return failBound('INVALID_PAYMENT_REF', 'paymentRefs.id 不是合法本地支付 ID。');
      }
      const pid = hasPending ? String(r.pendingId).trim() : '';
      const iid = hasId ? String(r.id).trim() : '';
      if (!pid && !iid) {
        return failBound('MISSING_REF_PAYMENT_ID', '每一笔支付引用都必须携带本地支付 ID（pendingId/id）。');
      }
      if (pid && iid && pid !== iid) {
        return failBound('PAYMENT_REF_ID_CONFLICT', '同一支付引用的 pendingId 与 id 指向不同支付，已拒退。');
      }
      const id = pid || iid;
      let dateKey = '';
      if (r.dateKey !== undefined && r.dateKey !== null) {
        if (typeof r.dateKey !== 'string') {
          return failBound('INVALID_PAYMENT_REF', 'paymentRefs.dateKey 必须为字符串。');
        }
        dateKey = r.dateKey.trim();
      }
      refs.push({ id, dateKey, snap: r });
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
    capOwnC: number;
    capAllowC: number;
  }
  interface ParentGroup {
    id: string;
    rec: PendingPaymentRecord;
    parentOwnRemC: number;
    parentAllowRemC: number;
    hasShares: boolean;
    shareSumOwnC: number;
    shareSumAllowC: number;
    refSumOwnC: number;
    refSumAllowC: number;
    groupCapOwnC: number;
    groupCapAllowC: number;
    leftOwnC: number;
    leftAllowC: number;
  }
  const resolved: ResolvedRef[] = [];
  const groups = new Map<string, ParentGroup>();
  for (const r of refs) {
    const rec = input.pendingPayments[r.id];
    if (!rec || typeof rec !== 'object') {
      return failBound('PENDING_PAYMENT_NOT_FOUND', `本地台账找不到支付 ${r.id}。`);
    }
    const recOwnPaid = round2(Number(rec.ownPaid) || 0);
    const recAllowPaid = round2(Number(rec.allowancePaid) || 0);
    const recOwnRefunded = round2(Number(rec.ownRefunded) || 0);
    const recAllowRefunded = round2(Number(rec.allowanceRefunded) || 0);
    const parentOwnRemC = Math.max(0, Math.round(round2(recOwnPaid - recOwnRefunded) * 100));
    const parentAllowRemC = Math.max(0, Math.round(round2(recAllowPaid - recAllowRefunded) * 100));
    const hasShares = Boolean(
      rec.nightShares
      && typeof rec.nightShares === 'object'
      && Object.keys(rec.nightShares).length > 0,
    );
    let share: PendingPaymentNightShare | undefined;
    if (r.dateKey) {
      if (!hasShares) {
        /* 无夜表时绝不接受 dateKey 扩容：同一父多个日期不能各自重算上限。 */
        return failBound('NIGHT_SHARE_NOT_FOUND', `支付 ${r.id} 没有夜表/夜份额，不能用 dateKey 退款。`);
      }
      share = rec.nightShares![r.dateKey];
      if (!share) return failBound('NIGHT_SHARE_NOT_FOUND', `支付 ${r.id} 没有 ${r.dateKey} 这一夜的分摊记录。`);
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

    let shareSumOwnC = 0;
    let shareSumAllowC = 0;
    if (hasShares) {
      for (const sh of Object.values(rec.nightShares!)) {
        shareSumOwnC += Math.max(0, Math.round(round2((Number(sh.ownPaid) || 0) - (Number(sh.ownRefunded) || 0)) * 100));
        shareSumAllowC += Math.max(0, Math.round(round2((Number(sh.allowancePaid) || 0) - (Number(sh.allowanceRefunded) || 0)) * 100));
      }
    }
    let capOwnC: number;
    let capAllowC: number;
    if (share) {
      const shareOwnRemC = Math.max(0, Math.round(round2((Number(share.ownPaid) || 0) - (Number(share.ownRefunded) || 0)) * 100));
      const shareAllowRemC = Math.max(0, Math.round(round2((Number(share.allowancePaid) || 0) - (Number(share.allowanceRefunded) || 0)) * 100));
      capOwnC = Math.min(shareOwnRemC, parentOwnRemC);
      capAllowC = Math.min(shareAllowRemC, parentAllowRemC);
    } else if (hasShares) {
      capOwnC = Math.min(parentOwnRemC, shareSumOwnC);
      capAllowC = Math.min(parentAllowRemC, shareSumAllowC);
    } else {
      capOwnC = parentOwnRemC;
      capAllowC = parentAllowRemC;
    }
    /* 某个夜份额已退完时跳过该引用；若全部引用都无剩余，下方总额为 0 统一拒退。 */
    if (!(capOwnC + capAllowC > 0)) continue;
    let g = groups.get(r.id);
    if (!g) {
      g = {
        id: r.id,
        rec,
        parentOwnRemC,
        parentAllowRemC,
        hasShares,
        shareSumOwnC,
        shareSumAllowC,
        refSumOwnC: 0,
        refSumAllowC: 0,
        groupCapOwnC: 0,
        groupCapAllowC: 0,
        leftOwnC: 0,
        leftAllowC: 0,
      };
      groups.set(r.id, g);
    }
    g.refSumOwnC += capOwnC;
    g.refSumAllowC += capAllowC;
    resolved.push({ id: r.id, dateKey: r.dateKey, capOwnC, capAllowC });
  }

  let totalOwnCents = 0;
  let totalAllowCents = 0;
  for (const g of groups.values()) {
    const shareCapOwnC = g.hasShares ? Math.min(g.parentOwnRemC, g.shareSumOwnC) : g.parentOwnRemC;
    const shareCapAllowC = g.hasShares ? Math.min(g.parentAllowRemC, g.shareSumAllowC) : g.parentAllowRemC;
    g.groupCapOwnC = Math.min(shareCapOwnC, g.refSumOwnC);
    g.groupCapAllowC = Math.min(shareCapAllowC, g.refSumAllowC);
    g.leftOwnC = g.groupCapOwnC;
    g.leftAllowC = g.groupCapAllowC;
    totalOwnCents += g.groupCapOwnC;
    totalAllowCents += g.groupCapAllowC;
  }

  const totalAvailable = round2((totalOwnCents + totalAllowCents) / 100);
  if (!(totalOwnCents + totalAllowCents > 0)) {
    return failBound('NO_REFUNDABLE_AMOUNT', '绑定支付已无剩余可退额。');
  }
  if (Math.round(refundAmount * 100) > totalOwnCents + totalAllowCents) {
    return failBound('REFUND_EXCEEDS_AVAILABLE', `退款 ${refundAmount} 元超过绑定支付剩余可退额 ${totalAvailable} 元。`);
  }
  const split = resolveWalletRefund({
    origOwnPaid: round2(totalOwnCents / 100),
    origAllowancePaid: round2(totalAllowCents / 100),
    refundAmount,
  });
  if (!split.ok) return failBound('REFUND_REJECTED', split.reason || '退款拆分失败。');
  const nightTargetsRaw = input.nightTargets;
  if (nightTargetsRaw && Object.keys(nightTargetsRaw).length > 0) {
    const refsByNight = new Map<string, ResolvedRef[]>();
    for (const r of resolved) {
      if (!r.dateKey) {
        return failBound('REFUND_NIGHT_MISMATCH', '逐夜退款要求 paymentRefs 携带 dateKey，不能跨夜错配。');
      }
      const arr = refsByNight.get(r.dateKey) ?? [];
      arr.push(r);
      refsByNight.set(r.dateKey, arr);
    }
    const targetKeys = Object.keys(nightTargetsRaw).filter((k) => k).sort();
    if (targetKeys.length !== refsByNight.size || targetKeys.some((k) => !refsByNight.has(k))) {
      return failBound('REFUND_NIGHT_MISMATCH', '逐夜退款目标夜键与 paymentRefs 夜键不一致。');
    }
    const refundC = Math.round(refundAmount * 100);
    interface NightAlloc {
      key: string;
      refs: ResolvedRef[];
      totalC: number;
      ownC?: number;
      allowC?: number;
      minOwnC: number;
      maxOwnC: number;
    }
    const nights: NightAlloc[] = [];
    let totalTargetsC = 0;
    for (const key of targetKeys) {
      const raw = nightTargetsRaw[key] ?? {};
      const totalDefined = raw.total !== undefined && raw.total !== null;
      const ownDefined = raw.own !== undefined && raw.own !== null;
      const allowDefined = raw.allowance !== undefined && raw.allowance !== null;
      if (!totalDefined && !ownDefined && !allowDefined) {
        return failBound('INVALID_NIGHT_TARGET', `夜 ${key} 退款目标为空。`);
      }
      if (!Number.isFinite(Number(raw.total ?? 0)) || !Number.isFinite(Number(raw.own ?? 0)) || !Number.isFinite(Number(raw.allowance ?? 0))) {
        return failBound('INVALID_NIGHT_TARGET', `夜 ${key} 退款目标数值非法。`);
      }
      const ownValC = ownDefined ? toCents(raw.own) : undefined;
      const allowValC = allowDefined ? toCents(raw.allowance) : undefined;
      const totalC = totalDefined
        ? toCents(raw.total)
        : ((ownValC ?? 0) + (allowValC ?? 0));
      if (totalC < 0) return failBound('INVALID_NIGHT_TARGET', `夜 ${key} 退款目标为负。`);
      if (totalDefined && ownDefined && allowDefined && totalC !== ownValC! + allowValC!) {
        return failBound('REFUND_NIGHT_MISMATCH', `夜 ${key} 账户分项之和与夜退款总额不一致。`);
      }
      const refs = refsByNight.get(key)!;
      let capOwnC = 0;
      let capAllowC = 0;
      for (const r of refs) {
        capOwnC += r.capOwnC;
        capAllowC += r.capAllowC;
      }
      if (totalC > capOwnC + capAllowC) {
        return failBound('REFUND_NIGHT_EXCEEDS_AVAILABLE', `夜 ${key} 退款 ${totalC / 100} 元超过该夜剩余可退限额。`);
      }
      let ownC = ownDefined ? ownValC : (allowDefined ? totalC - allowValC! : undefined);
      const allowC = allowDefined ? allowValC : (ownC !== undefined ? totalC - ownC : undefined);
      if (ownC !== undefined && allowC !== undefined) {
        if (ownC < 0 || allowC < 0 || ownC + allowC !== totalC) {
          return failBound('REFUND_NIGHT_MISMATCH', `夜 ${key} 账户分项非法。`);
        }
        if (ownC > capOwnC || allowC > capAllowC) {
          return failBound('REFUND_NIGHT_EXCEEDS_AVAILABLE', `夜 ${key} 账户退款超过该夜剩余份额。`);
        }
      }
      const minOwnC = Math.max(0, totalC - capAllowC);
      const maxOwnC = Math.min(capOwnC, totalC);
      if (ownC !== undefined && (ownC < minOwnC || ownC > maxOwnC)) {
        return failBound('REFUND_NIGHT_EXCEEDS_AVAILABLE', `夜 ${key} 账户分摊超出逐夜限额。`);
      }
      totalTargetsC += totalC;
      nights.push({ key, refs, totalC, ...(ownC !== undefined ? { ownC } : {}), ...(allowC !== undefined ? { allowC } : {}), minOwnC, maxOwnC });
    }
    if (totalTargetsC !== refundC) {
      return failBound('REFUND_NIGHT_MISMATCH', `逐夜退款合计 ${totalTargetsC / 100} 元与票面退款 ${refundAmount} 元不一致。`);
    }
    const needOwnC = Math.round(split.ownBack * 100);
    const needAllowC = Math.round(split.allowBack * 100);
    let fixedOwnC = 0;
    let flexMinC = 0;
    let flexMaxC = 0;
    for (const n of nights) {
      if (n.ownC !== undefined && n.allowC !== undefined) fixedOwnC += n.ownC;
      else {
        flexMinC += n.minOwnC;
        flexMaxC += n.maxOwnC;
      }
    }
    let remOwnC = needOwnC - fixedOwnC;
    if (remOwnC < flexMinC || remOwnC > flexMaxC) {
      return failBound('REFUND_NIGHT_MISMATCH', 'own/allowance 两账户总额无法在逐夜限额内分配。');
    }
    for (const n of nights) {
      if (n.ownC === undefined) {
        n.ownC = n.minOwnC;
        n.allowC = n.totalC - n.ownC;
        remOwnC -= n.minOwnC;
      }
    }
    if (remOwnC > 0) {
      for (const n of nights) {
        if (remOwnC <= 0) break;
        if (n.ownC === undefined || n.maxOwnC <= n.minOwnC) continue;
        const add = Math.min(n.maxOwnC - n.minOwnC, remOwnC);
        n.ownC += add;
        n.allowC = n.totalC - n.ownC;
        remOwnC -= add;
      }
    }
    if (remOwnC !== 0) return failBound('REFUND_NIGHT_MISMATCH', '逐夜 own 退款分配合计不为零。');
    let sumOwnC = 0;
    let sumAllowC = 0;
    for (const n of nights) {
      sumOwnC += n.ownC ?? 0;
      sumAllowC += n.allowC ?? 0;
    }
    if (sumOwnC !== needOwnC || sumAllowC !== needAllowC) {
      return failBound('REFUND_NIGHT_MISMATCH', '逐夜两账户合计与钱包退款拆分不一致。');
    }
    const nightUpdates: BoundRefundUpdate[] = [];
    const groupUsedOwn = new Map<string, number>();
    const groupUsedAllow = new Map<string, number>();
    for (const n of nights) {
      let ownLeftC = n.ownC ?? 0;
      let allowLeftC = n.allowC ?? 0;
      for (const r of n.refs) {
        const g = groups.get(r.id)!;
        const parentOwnLeft = Math.max(0, g.parentOwnRemC - (groupUsedOwn.get(r.id) ?? 0));
        const parentAllowLeft = Math.max(0, g.parentAllowRemC - (groupUsedAllow.get(r.id) ?? 0));
        const takeOwn = Math.min(r.capOwnC, parentOwnLeft, ownLeftC);
        const takeAllow = Math.min(r.capAllowC, parentAllowLeft, allowLeftC);
        ownLeftC -= takeOwn;
        allowLeftC -= takeAllow;
        groupUsedOwn.set(r.id, (groupUsedOwn.get(r.id) ?? 0) + takeOwn);
        groupUsedAllow.set(r.id, (groupUsedAllow.get(r.id) ?? 0) + takeAllow);
        nightUpdates.push({
          id: r.id,
          dateKey: r.dateKey,
          ownRefundedAdd: round2(takeOwn / 100),
          allowanceRefundedAdd: round2(takeAllow / 100),
        });
      }
      if (ownLeftC !== 0 || allowLeftC !== 0) {
        return failBound('REFUND_NIGHT_EXCEEDS_AVAILABLE', `夜 ${n.key} 逐笔退款额度不足或跨夜错配。`);
      }
    }
    return {
      ok: true,
      ownBack: split.ownBack,
      allowBack: split.allowBack,
      updates: nightUpdates,
      refIds: resolved.map((r) => r.id),
      totalAvailable,
    };
  }
  let ownRemCents = Math.round(split.ownBack * 100);
  let allowRemCents = Math.round(split.allowBack * 100);
  const updates: BoundRefundUpdate[] = [];
  for (const r of resolved) {
    const g = groups.get(r.id)!;
    const takeOwn = Math.min(r.capOwnC, g.leftOwnC, ownRemCents);
    const takeAllow = Math.min(r.capAllowC, g.leftAllowC, allowRemCents);
    ownRemCents -= takeOwn;
    allowRemCents -= takeAllow;
    g.leftOwnC -= takeOwn;
    g.leftAllowC -= takeAllow;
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
