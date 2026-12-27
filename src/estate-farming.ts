/**
 * 一期庄园扩展 · 农牧深化（年约月付 / 公共认养位 / 半月后付雇员 / 出游临托 / 温柔生病与 7 天免疫）
 * 与防自种材料 NPC 收购套利双上限护栏。
 */

import {
  addPantryItem,
  consumePantryByIngredient,
  farmLocalDateKey,
  findSeed,
  LEASE_MONTHLY_RENT,
  type FarmHostState,
  type PantryItem,
} from './farm.ts';
import {
  ANIMALS,
  ANIMAL_GROUP_LABEL,
  findAnimal,
  HOME_RANCH_SLOTS,
  RANCH_LEASE_SLOTS,
  RANCH_MONTHLY_RENT,
  totalRanchSlots,
  type AnimalGroup,
  type RanchHostState,
  type RanchPen,
} from './ranch.ts';
import {
  defaultDlcEstateState,
  isDlcEstateFrozen,
  type DlcEstateHostState,
  type DlcEstateState,
  type DlcLeaseAnchor,
  type DlcStaffContract,
} from './dlc-estate.ts';
import { creditWallet, debitWallet, reconcileExternalCashMutation } from './wallet.ts';
import { consumeCuriositySpendOp, type CuriositySpendStateSlice } from './curiosity-guardrails.ts';

export const ANNUAL_LEASE_DISCOUNT = 0.20;
export const FARM_ANNUAL_MONTHLY_RENT = Math.round(LEASE_MONTHLY_RENT * (1 - ANNUAL_LEASE_DISCOUNT)); // 120
export const FARM_ANNUAL_DEPOSIT = Math.round(FARM_ANNUAL_MONTHLY_RENT * 0.5); // 60
export const RANCH_ANNUAL_MONTHLY_RENT = Math.round(RANCH_MONTHLY_RENT * (1 - ANNUAL_LEASE_DISCOUNT)); // 192
export const RANCH_ANNUAL_DEPOSIT = Math.round(RANCH_ANNUAL_MONTHLY_RENT * 0.5); // 96

export const PUBLIC_RANCH_SLOT_ID = 'ranch_public_slot';
export const PUBLIC_RANCH_SLOT_DEPOSIT = 35;
export const PUBLIC_RANCH_SLOT_MONTHLY = 45;

export const STAFF_HALF_MONTH_PAY = 120;
export const STAFF_HALF_MONTH_DAYS = 15;
export const TRIP_CARETAKER_DAILY_FEE = 10;

export const ANIMAL_NEGLECT_HOURS = 72;
export const ANIMAL_SICK_YIELD_MULT = 0.65;
export const ANIMAL_CLINIC_FEE_CAP = 60;
export const ANIMAL_IMMUNE_DAYS = 7;

export const NPC_RAW_DISCOUNT_MIN = 0.55;
export const NPC_RAW_DISCOUNT_MAX = 0.65;
export const NPC_RAW_DISCOUNT_RATE = 0.60;
export const NPC_DAILY_MAX_ITEMS = 8;
export const NPC_DAILY_MAX_TRADES = 3;
export const NPC_DAILY_MAX_REVENUE = 120;

export const NPC_QUOTA_FULL_MESSAGE = '今日摊位行商收满，明日再来或挂鱼市街卖给街坊';

export type EstateHostState = FarmHostState & RanchHostState & DlcEstateHostState & {
  farmHelper?: { mode?: 'off' | 'care' | 'full' };
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function animalClinicFee(group: AnimalGroup): number {
  return Math.min(ANIMAL_CLINIC_FEE_CAP, group === 'cow' ? 55 : 35);
}

export function getActiveDlcLease(
  state: { dlcEstate?: DlcEstateState },
  id: string,
): DlcLeaseAnchor | null {
  if (isDlcEstateFrozen(state)) return null;
  return state.dlcEstate?.farmLeases.find((l) => l.id === id && l.status === 'active') ?? null;
}

export function getManagedDlcLease(
  state: { dlcEstate?: DlcEstateState },
  id: string,
): DlcLeaseAnchor | null {
  return state.dlcEstate?.farmLeases.find(
    (l) => l.id === id && (l.status === 'active' || l.status === 'hibernating'),
  ) ?? null;
}

export function isPenImmune(
  state: { dlcEstate?: DlcEstateState },
  pen: Pick<RanchPen, 'id' | 'immuneUntil'>,
  now: Date,
): boolean {
  const nowMs = now.getTime();
  const penMs = pen.immuneUntil ? Date.parse(pen.immuneUntil) : NaN;
  if (Number.isFinite(penMs) && penMs > nowMs) return true;
  const cdIso = state.dlcEstate?.animalHealthCooldowns?.[pen.id];
  const cdMs = cdIso ? Date.parse(cdIso) : NaN;
  return Number.isFinite(cdMs) && cdMs > nowMs;
}

export function applyDlcLease(
  state: EstateHostState,
  kind: 'farm' | 'ranch',
  plan: 'annual_monthly' | 'public_slot',
  now: Date,
  opts: { byUser?: boolean } = {},
): { ok: boolean; reason?: string; depositPaid: number; monthlyRent: number; lease?: DlcLeaseAnchor; cash: number } {
  if (isDlcEstateFrozen(state)) {
    return {
      ok: false,
      reason: '一期庄园扩展未启用，请先在「扩展 → 官方生态包」开启「一期庄园扩展模块」再签长期租约或公共认养位。',
      depositPaid: 0,
      monthlyRent: 0,
      cash: state.money.cash,
    };
  }
  const est = state.dlcEstate ?? defaultDlcEstateState(true);
  state.dlcEstate = est;

  if (plan === 'public_slot') {
    if (kind !== 'ranch') {
      return { ok: false, reason: '公共牧场 1 号认养位仅适用于养殖场。', depositPaid: 0, monthlyRent: 0, cash: state.money.cash };
    }
    const existing = est.farmLeases.find((l) => l.id === PUBLIC_RANCH_SLOT_ID && l.status === 'active');
    if (existing) {
      return { ok: false, reason: '已经认养了城郊公共牧场 1 号位（容量 1 栏大牲畜）。', depositPaid: 0, monthlyRent: PUBLIC_RANCH_SLOT_MONTHLY, cash: state.money.cash };
    }
    reconcileExternalCashMutation(state.money);
    const deb = debitWallet(state, { amount: PUBLIC_RANCH_SLOT_DEPOSIT, scope: 'own_only' });
    if (!deb.ok) {
      return {
        ok: false,
        reason: `认养城郊公共牧场 1 号位需要押金 ¥${PUBLIC_RANCH_SLOT_DEPOSIT}（自有资金），当前自有资金不足。`,
        depositPaid: 0,
        monthlyRent: PUBLIC_RANCH_SLOT_MONTHLY,
        cash: state.money.cash,
      };
    }
    const lease: DlcLeaseAnchor = {
      id: PUBLIC_RANCH_SLOT_ID,
      kind: 'ranch',
      name: '城郊公共牧场 1 号认养位',
      billingMode: 'monthly',
      startedAt: now.toISOString(),
      nextBillingAt: new Date(now.getTime() + 30 * 86_400_000).toISOString(),
      expiresAt: new Date(now.getTime() + 30 * 86_400_000).toISOString(),
      depositPaid: PUBLIC_RANCH_SLOT_DEPOSIT,
      monthlyRent: PUBLIC_RANCH_SLOT_MONTHLY,
      status: 'active',
    };
    est.farmLeases = [...est.farmLeases.filter((l) => l.id !== PUBLIC_RANCH_SLOT_ID), lease];
    state.updatedAt = now.toISOString();
    return { ok: true, depositPaid: PUBLIC_RANCH_SLOT_DEPOSIT, monthlyRent: PUBLIC_RANCH_SLOT_MONTHLY, lease, cash: state.money.cash };
  }

  const leaseId = kind === 'farm' ? 'farm_annual' : 'ranch_annual';
  if (est.farmLeases.some((l) => l.id === leaseId && l.status === 'active')) {
    return {
      ok: false,
      reason: kind === 'farm' ? '已签有城郊菜地年约月付租约。' : '已签有城郊农牧场年约月付租约。',
      depositPaid: 0,
      monthlyRent: kind === 'farm' ? FARM_ANNUAL_MONTHLY_RENT : RANCH_ANNUAL_MONTHLY_RENT,
      cash: state.money.cash,
    };
  }
  const monthlyRent = kind === 'farm' ? FARM_ANNUAL_MONTHLY_RENT : RANCH_ANNUAL_MONTHLY_RENT;
  const depositPaid = kind === 'farm' ? FARM_ANNUAL_DEPOSIT : RANCH_ANNUAL_DEPOSIT;
  reconcileExternalCashMutation(state.money);
  const deb = debitWallet(state, { amount: depositPaid, scope: 'own_only' });
  if (!deb.ok) {
    return {
      ok: false,
      reason: `签约年约月付仅需 0.5 个月押金 ¥${depositPaid}（折后月租 ¥${monthlyRent}），当前自有资金不足。`,
      depositPaid: 0,
      monthlyRent,
      cash: state.money.cash,
    };
  }
  const lease: DlcLeaseAnchor = {
    id: leaseId,
    kind,
    name: kind === 'farm' ? '城郊菜地（年约月付 8 折）' : '城郊农牧场（年约月付 8 折）',
    billingMode: 'annual_monthly',
    startedAt: now.toISOString(),
    nextBillingAt: new Date(now.getTime() + 30 * 86_400_000).toISOString(),
    expiresAt: new Date(now.getTime() + 365 * 86_400_000).toISOString(),
    depositPaid,
    monthlyRent,
    status: 'active',
  };
  est.farmLeases = [...est.farmLeases.filter((l) => l.id !== leaseId), lease];
  if (kind === 'farm') {
    state.farm.leased = true;
    state.farm.leasedSince = now.toISOString();
    state.farm.leasedMonthly = monthlyRent;
  } else {
    state.ranch.leased = true;
    state.ranch.leasedSince = now.toISOString();
    state.ranch.leasedMonthly = monthlyRent;
  }
  state.updatedAt = now.toISOString();
  return { ok: true, depositPaid, monthlyRent, lease, cash: state.money.cash };
}

export function applyDlcUnlease(
  state: EstateHostState,
  kind: 'farm' | 'ranch',
  plan: 'annual_monthly' | 'public_slot',
  now: Date,
  opts: { byUser?: boolean; force?: boolean } = {},
): { ok: boolean; reason?: string; refundedDeposit: number; forfeitedDeposit: number; cash: number } {
  const est = state.dlcEstate;
  const leaseId = plan === 'public_slot' ? PUBLIC_RANCH_SLOT_ID : (kind === 'farm' ? 'farm_annual' : 'ranch_annual');
  const lease = est?.farmLeases.find((l) => l.id === leaseId && (l.status === 'active' || l.status === 'hibernating'));
  if (!lease) {
    return { ok: false, reason: '当前没有可退掉的对应长期租约/认养位。', refundedDeposit: 0, forfeitedDeposit: 0, cash: state.money.cash };
  }

  if (kind === 'farm') {
    const leasedPlots = state.farm.plots.filter((p) => p.source === 'leased');
    if (leasedPlots.length > 0 && !(opts.force && opts.byUser)) {
      return { ok: false, reason: `租地里还有 ${leasedPlots.map((p) => p.name).join('、')} 在生长，收割后再退租。`, refundedDeposit: 0, forfeitedDeposit: 0, cash: state.money.cash };
    }
    state.farm.plots = state.farm.plots.filter((p) => p.source !== 'leased');
    state.farm.leased = false;
    state.farm.leasedSince = '';
  } else if (plan === 'annual_monthly') {
    const leasedPens = state.ranch.pens.filter((p) => p.source === 'leased');
    const homeBase = HOME_RANCH_SLOTS[state.home.tier] ?? HOME_RANCH_SLOTS['urban-village'];
    const hasPublicManaged = Boolean(est?.farmLeases.some(
      (l) => l.id === PUBLIC_RANCH_SLOT_ID && (l.status === 'active' || l.status === 'hibernating'),
    ));
    const villaCowBonus = state.home.tier === 'villa' ? 1 : 0;
    const capAfter: Record<'chicken' | 'cow' | 'fish', number> = {
      chicken: homeBase.chicken,
      cow: homeBase.cow + (hasPublicManaged ? 1 : 0) + villaCowBonus,
      fish: homeBase.fish,
    };
    const remByGroup = {
      chicken: state.ranch.pens.filter((p) => p.group === 'chicken').length,
      cow: state.ranch.pens.filter((p) => p.group === 'cow').length,
      fish: state.ranch.pens.filter((p) => p.group === 'fish').length,
    };
    const overGroup = (['chicken', 'cow', 'fish'] as const).find((g) => remByGroup[g] > capAfter[g]);
    if ((leasedPens.length > 0 || overGroup) && !(opts.force && opts.byUser)) {
      const blocking = leasedPens.length > 0 ? leasedPens : state.ranch.pens.filter((p) => p.group === overGroup);
      return { ok: false, reason: `城郊农牧场里还有 ${blocking.map((p) => p.name).join('、')} 在养着，先出栏再退租。`, refundedDeposit: 0, forfeitedDeposit: 0, cash: state.money.cash };
    }
    state.ranch.pens = state.ranch.pens.filter((p) => p.source !== 'leased');
    for (const g of ['chicken', 'cow', 'fish'] as const) {
      const groupPens = state.ranch.pens.filter((p) => p.group === g);
      if (groupPens.length > capAfter[g]) {
        let excess = groupPens.length - capAfter[g];
        const dropIds = new Set<string>();
        for (const p of [...groupPens].reverse()) {
          if (excess <= 0) break;
          if (p.source !== 'home') {
            dropIds.add(p.id);
            excess--;
          }
        }
        state.ranch.pens = state.ranch.pens.filter((p) => !dropIds.has(p.id));
      }
    }
    state.ranch.leased = false;
    state.ranch.leasedSince = '';
  } else {
    // public_slot: 计算去掉 1 个公共牛棚槽位后真实剩余容量（兼容冬眠期退约）
    const cowPens = state.ranch.pens.filter((p) => p.group === 'cow');
    const homeBase = HOME_RANCH_SLOTS[state.home.tier] ?? HOME_RANCH_SLOTS['urban-village'];
    const hasAnnualManaged = Boolean(state.ranch.leased || est?.farmLeases.some(
      (l) => l.id === 'ranch_annual' && (l.status === 'active' || l.status === 'hibernating'),
    ));
    const villaCowBonus = state.home.tier === 'villa' ? 1 : 0;
    const homeCowCap = homeBase.cow + villaCowBonus;
    const nextCapWithoutPublic = homeCowCap + (hasAnnualManaged ? RANCH_LEASE_SLOTS.cow : 0);
    if (cowPens.length > nextCapWithoutPublic && !(opts.force && opts.byUser)) {
      return { ok: false, reason: `公共牧场 1 号认养位里还养着「${cowPens[0]?.name}」，先出栏后再退掉认养位。`, refundedDeposit: 0, forfeitedDeposit: 0, cash: state.money.cash };
    }
    if (cowPens.length > nextCapWithoutPublic) {
      let excess = cowPens.length - nextCapWithoutPublic;
      const removeIds = new Set<string>();
      for (const p of cowPens) {
        if (excess <= 0) break;
        if (p.source === 'public_slot') {
          removeIds.add(p.id);
          excess--;
        }
      }
      for (const p of cowPens) {
        if (excess <= 0) break;
        if (!removeIds.has(p.id) && p.source !== 'home') {
          removeIds.add(p.id);
          excess--;
        }
      }
      for (const p of cowPens) {
        if (excess <= 0) break;
        if (!removeIds.has(p.id)) {
          removeIds.add(p.id);
          excess--;
        }
      }
      state.ranch.pens = state.ranch.pens.filter((p) => !removeIds.has(p.id));
    }
    // 把退约后仍留存的 public_slot 动物重新归属到剩余真实栏位来源（home 或 leased）
    let homeUsed = state.ranch.pens.filter((p) => p.group === 'cow' && p.source === 'home').length;
    for (const p of state.ranch.pens) {
      if (p.group === 'cow' && p.source === 'public_slot') {
        if (homeUsed < homeCowCap) {
          p.source = 'home';
          homeUsed++;
        } else {
          p.source = 'leased';
        }
      }
    }
  }

  const expMs = lease.expiresAt ? Date.parse(lease.expiresAt) : NaN;
  const frozenMs = lease.status === 'hibernating' && est?.frozenAt ? Date.parse(est.frozenAt) : NaN;
  const effectiveNowMs = Number.isFinite(frozenMs) ? Math.min(now.getTime(), frozenMs) : now.getTime();
  const earlyTermination = Number.isFinite(expMs) && effectiveNowMs < expMs;
  const refundedDeposit = earlyTermination ? 0 : lease.depositPaid;
  const forfeitedDeposit = earlyTermination ? lease.depositPaid : 0;
  if (refundedDeposit > 0) {
    creditWallet(state, refundedDeposit, 'own');
  }
  lease.status = 'ended';
  state.updatedAt = now.toISOString();
  return { ok: true, refundedDeposit, forfeitedDeposit, cash: state.money.cash };
}

export function applyHireDlcStaff(
  state: EstateHostState,
  role: 'estate_hand' | 'trip_caretaker',
  now: Date,
  opts: { byUser?: boolean } = {},
): { ok: boolean; reason?: string; contract?: DlcStaffContract; cash: number } {
  if (isDlcEstateFrozen(state)) {
    return { ok: false, reason: '一期庄园扩展未启用，无法聘用长期庄园雇员或出游临托。', cash: state.money.cash };
  }
  const est = state.dlcEstate ?? defaultDlcEstateState(true);
  state.dlcEstate = est;
  const existing = est.staffContracts.find((s) => s.role === role && s.status === 'active');
  if (existing) {
    return { ok: false, reason: `已经签约「${role === 'estate_hand' ? '庄园半月后付雇员' : '出游短期临托'}」了。`, cash: state.money.cash };
  }
  const isCaretaker = role === 'trip_caretaker';
  const contract: DlcStaffContract = {
    id: `staff-${role}-${now.getTime().toString(36)}`,
    role,
    payPerHalfMonth: isCaretaker ? TRIP_CARETAKER_DAILY_FEE : STAFF_HALF_MONTH_PAY,
    startedAt: now.toISOString(),
    nextPayAt: new Date(now.getTime() + (isCaretaker ? 1 : STAFF_HALF_MONTH_DAYS) * 86_400_000).toISOString(),
    status: 'active',
  };
  est.staffContracts.push(contract);
  state.updatedAt = now.toISOString();
  return { ok: true, contract, cash: state.money.cash };
}

export function applyDismissDlcStaff(
  state: EstateHostState,
  role: 'estate_hand' | 'trip_caretaker',
  now: Date,
): { ok: boolean; reason?: string } {
  const est = state.dlcEstate;
  if (!est) {
    return { ok: false, reason: '当前未签约该项服务。' };
  }
  const before = est.staffContracts.length;
  est.staffContracts = est.staffContracts.filter((s) => s.role !== role);
  if (est.staffContracts.length === before) {
    return { ok: false, reason: '当前未签约该项服务。' };
  }
  state.updatedAt = now.toISOString();
  return { ok: true };
}

export function applyTreatAnimal(
  state: RanchHostState & DlcEstateHostState,
  penId: string,
  now: Date,
  opts: { byUser?: boolean; freeHerb?: boolean } = {},
): { ok: boolean; reason?: string; pen?: RanchPen; paid: number; immuneUntil?: string; cash: number } {
  const target = penId
    ? state.ranch.pens.find((p) => p.id === penId)
    : state.ranch.pens.find((p) => Boolean(p.sick));
  if (!target) {
    return {
      ok: false,
      reason: penId ? `没找到 id 为「${penId}」的养殖栏位。` : '养殖场里每只小家伙都精神得很，眼下没有需要诊治的。',
      paid: 0,
      cash: state.money.cash,
    };
  }
  if (!target.sick) {
    return { ok: false, reason: `「${target.name}」健健康康的，不用看兽医。`, paid: 0, cash: state.money.cash };
  }

  const fee = opts.freeHerb ? 0 : Math.min(ANIMAL_CLINIC_FEE_CAP, target.sick.clinicFee || animalClinicFee(target.group));
  if (fee > 0) {
    reconcileExternalCashMutation(state.money);
    const deb = debitWallet(state, { amount: fee, scope: 'own_only' });
    if (!deb.ok) {
      return {
        ok: false,
        reason: `轻诊药费需要 ¥${fee} 自有资金，当前自有资金不足（也可由主人从玄关赠药草搭把手）。`,
        paid: 0,
        cash: state.money.cash,
      };
    }
  }
  const immuneUntil = new Date(now.getTime() + ANIMAL_IMMUNE_DAYS * 86_400_000).toISOString();
  target.sick = null;
  target.immuneUntil = immuneUntil;
  target.fedAt = now.toISOString();
  target.fedDay = farmLocalDateKey(now);
  if (state.dlcEstate) {
    state.dlcEstate.animalHealthCooldowns[target.id] = immuneUntil;
  }
  state.updatedAt = now.toISOString();
  return { ok: true, pen: target, paid: fee, immuneUntil, cash: state.money.cash };
}

export interface SettleDlcEstateResult {
  skippedFrozen: boolean;
  leaseRentPaid: number;
  staffPaid: number;
  tripCaretakerPaid: number;
  feedPaid: number;
  newlySick: { penId: string; name: string; label: string; clinicFee: number }[];
}

export function settleDlcEstateDaily(
  state: EstateHostState,
  now: Date,
  opts: { inTrip?: boolean } = {},
): SettleDlcEstateResult {
  if (isDlcEstateFrozen(state) || !state.dlcEstate) {
    return { skippedFrozen: true, leaseRentPaid: 0, staffPaid: 0, tripCaretakerPaid: 0, feedPaid: 0, newlySick: [] };
  }
  const est = state.dlcEstate;
  const nowMs = now.getTime();
  const catchupFloorMs = nowMs - 7 * 86_400_000;
  let leaseRentPaid = 0;
  let staffPaid = 0;
  let tripCaretakerPaid = 0;
  let feedPaid = 0;

  // 1) 长期租约 / 公共认养位月度结算（按 nextBillingAt 30 天推进，超长离线只追扣 (now - 7天, now] 窗口内到期账期）
  const MONTH_MS = 30 * 86_400_000;
  for (const lease of est.farmLeases) {
    if (lease.status !== 'active' || lease.monthlyRent <= 0) continue;
    const initBillMs = Date.parse(lease.nextBillingAt);
    if (!Number.isFinite(initBillMs) || initBillMs > nowMs) continue;
    let curMs = initBillMs;
    if (curMs <= catchupFloorMs) {
      const periods = Math.floor((catchupFloorMs - curMs) / MONTH_MS) + 1;
      curMs += periods * MONTH_MS;
    }
    let guard = 0;
    while (guard < 2 && curMs <= nowMs) {
      reconcileExternalCashMutation(state.money);
      const ownAvail = round2(state.money.ownCash ?? 0);
      const pay = Math.min(lease.monthlyRent, ownAvail);
      if (pay > 0) {
        const deb = debitWallet(state, { amount: pay, scope: 'own_only' });
        if (deb.ok) leaseRentPaid = round2(leaseRentPaid + Math.abs(deb.ownDelta));
      }
      curMs += MONTH_MS;
      guard++;
    }
    if (curMs <= nowMs) {
      curMs += (Math.floor((nowMs - curMs) / MONTH_MS) + 1) * MONTH_MS;
    }
    lease.nextBillingAt = new Date(curMs).toISOString();
  }

  // 2) 雇员半月后付与出游短期临托结算（最多追补 7 天窗口 (now - 7天, now]）
  const HALF_MONTH_MS = STAFF_HALF_MONTH_DAYS * 86_400_000;
  let hasEstateHand = false;
  let hasTripCaretaker = false;
  for (const staff of est.staffContracts) {
    if (staff.status !== 'active') continue;
    if (staff.role === 'estate_hand') {
      hasEstateHand = true;
      const initPayMs = Date.parse(staff.nextPayAt);
      if (!Number.isFinite(initPayMs) || initPayMs > nowMs) continue;
      let curMs = initPayMs;
      if (curMs <= catchupFloorMs) {
        const periods = Math.floor((catchupFloorMs - curMs) / HALF_MONTH_MS) + 1;
        curMs += periods * HALF_MONTH_MS;
      }
      let guard = 0;
      while (guard < 2 && curMs <= nowMs) {
        reconcileExternalCashMutation(state.money);
        const ownAvail = round2(state.money.ownCash ?? 0);
        const pay = Math.min(staff.payPerHalfMonth, ownAvail);
        if (pay > 0) {
          const deb = debitWallet(state, { amount: pay, scope: 'own_only' });
          if (deb.ok) {
            staffPaid = round2(staffPaid + Math.abs(deb.ownDelta));
            if (staff.curiositySpendKey) {
              consumeCuriositySpendOp(state as unknown as CuriositySpendStateSlice, staff.curiositySpendKey, Math.round(Math.abs(deb.ownDelta) * 100));
            }
          }
        }
        curMs += HALF_MONTH_MS;
        guard++;
      }
      if (curMs <= nowMs) {
        curMs += (Math.floor((nowMs - curMs) / HALF_MONTH_MS) + 1) * HALF_MONTH_MS;
      }
      staff.nextPayAt = new Date(curMs).toISOString();
    } else if (staff.role === 'trip_caretaker') {
      hasTripCaretaker = true;
      const initPayMs = Date.parse(staff.nextPayAt);
      if (!Number.isFinite(initPayMs) || initPayMs > nowMs) continue;
      let curMs = initPayMs;
      if (curMs <= catchupFloorMs) {
        const periods = Math.floor((catchupFloorMs - curMs) / 86_400_000) + 1;
        curMs += periods * 86_400_000;
      }
      let guard = 0;
      while (guard < 7 && curMs <= nowMs) {
        if (opts.inTrip) {
          reconcileExternalCashMutation(state.money);
          const ownAvail = round2(state.money.ownCash ?? 0);
          const pay = Math.min(staff.payPerHalfMonth, ownAvail);
          if (pay > 0) {
            const deb = debitWallet(state, { amount: pay, scope: 'own_only' });
            if (deb.ok) {
              tripCaretakerPaid = round2(tripCaretakerPaid + Math.abs(deb.ownDelta));
              if (staff.curiositySpendKey) {
                consumeCuriositySpendOp(state as unknown as CuriositySpendStateSlice, staff.curiositySpendKey, Math.round(Math.abs(deb.ownDelta) * 100));
              }
            }
          }
        }
        curMs += 86_400_000;
        guard++;
      }
      if (curMs <= nowMs) {
        curMs += (Math.floor((nowMs - curMs) / 86_400_000) + 1) * 86_400_000;
      }
      staff.nextPayAt = new Date(curMs).toISOString();
    }
  }

  // 有庄园长期雇员或出游期间有出游临托时，实际浇水喂食并稳住动物不挨饿
  const caretakerActive = hasEstateHand || (Boolean(opts.inTrip) && hasTripCaretaker);
  const protectedFromNeglect = caretakerActive || state.farmHelper?.mode === 'care' || state.farmHelper?.mode === 'full';
  const todayKey = farmLocalDateKey(now);
  if (caretakerActive) {
    for (const p of state.farm.plots) {
      if (!p.withered && Date.parse(p.matureAt) > nowMs && p.wateredDay !== todayKey) {
        p.waterCount += 1;
        p.wateredAt = now.toISOString();
        p.wateredDay = todayKey;
      }
    }
    for (const pen of state.ranch.pens) {
      if (pen.fedDay !== todayKey) {
        const def = findAnimal(pen.animalId) ?? ANIMALS[0];
        const debFeed = debitWallet(state, { amount: def.feedCost, scope: 'own_only' });
        if (debFeed.ok) {
          feedPaid = round2(feedPaid + Math.abs(debFeed.ownDelta));
          pen.feedCount += 1;
          pen.fedAt = now.toISOString();
          pen.fedDay = todayKey;
          pen.fedCycleBonus = true;
        }
      }
    }
  }

  // 3) 温柔动物生病判定（超过 72h 无人照料且不在 7 天免疫期内 -> 仅减产 35%，绝不致死）
  const newlySick: SettleDlcEstateResult['newlySick'] = [];
  if (!protectedFromNeglect) {
    for (const pen of state.ranch.pens) {
      if (pen.sick) continue;
      if (isPenImmune(state, pen, now)) continue;
      const lastCareMs = Math.max(Date.parse(pen.fedAt || '') || 0, Date.parse(pen.startedAt || '') || 0);
      if (lastCareMs > 0 && nowMs - lastCareMs >= ANIMAL_NEGLECT_HOURS * 3_600_000) {
        const fee = animalClinicFee(pen.group);
        const label = pen.group === 'cow' ? '受凉小感冒' : '精神打蔫';
        pen.sick = {
          kind: pen.group === 'cow' ? 'mild_cold' : 'droopy',
          label,
          sinceAt: now.toISOString(),
          clinicFee: fee,
        };
        newlySick.push({ penId: pen.id, name: pen.name, label, clinicFee: fee });
      }
    }
  }

  return { skippedFrozen: false, leaseRentPaid, staffPaid, tripCaretakerPaid, feedPaid, newlySick };
}

export function rawItemSuggestedRetail(item: Pick<PantryItem, 'itemId' | 'name' | 'unitCost'>): number {
  const key = item.itemId || item.name;
  const seed = findSeed(key);
  if (seed) {
    const baseCost = seed.price / Math.max(1, seed.baseYield);
    return Math.max(6, Math.round(baseCost * 1.5 + 4));
  }
  const animalByCycle = ANIMALS.find((a) => a.cycleProductId === key || a.cycleProductName === item.name);
  if (animalByCycle) {
    return Math.max(6, Math.round((animalByCycle.feedCost / Math.max(1, animalByCycle.cycleYield)) * 2 + 5));
  }
  const animalByHarvest = ANIMALS.find((a) => a.harvestProductId === key || a.harvestProductName === item.name);
  if (animalByHarvest) {
    return Math.max(10, Math.round(((animalByHarvest.price + animalByHarvest.feedCost * 2) / Math.max(1, animalByHarvest.harvestYield)) * 1.4));
  }
  return Math.max(5, Math.round(Math.max(1, item.unitCost) * 1.4 + 2));
}

export function quoteNpcRawBuyback(
  item: Pick<PantryItem, 'itemId' | 'name' | 'unitCost'>,
  qty: number,
): { suggestedRetail: number; unitPrice: number; totalPrice: number; discountRate: number } {
  const safeQty = Math.max(1, Math.floor(qty));
  const retail = rawItemSuggestedRetail(item);
  const unitPrice = round2(retail * NPC_RAW_DISCOUNT_RATE);
  return {
    suggestedRetail: retail,
    unitPrice,
    totalPrice: round2(unitPrice * safeQty),
    discountRate: NPC_RAW_DISCOUNT_RATE,
  };
}

export interface NpcSalesQuotaView {
  dateKey: string;
  usedItems: number;
  maxItems: number;
  usedTrades: number;
  maxTrades: number;
  usedRevenue: number;
  maxRevenue: number;
  remainingItems: number;
  remainingTrades: number;
  remainingRevenue: number;
}

export function getNpcSalesQuota(
  state: { dlcEstate?: DlcEstateState },
  now: Date,
): NpcSalesQuotaView {
  const today = farmLocalDateKey(now);
  const ledger = state.dlcEstate?.npcSalesLedger;
  const sameDay = Boolean(ledger && ledger.dateKey === today);
  const usedItems = sameDay ? Math.max(0, Math.floor(ledger!.count || 0)) : 0;
  const usedTrades = sameDay ? Math.max(0, Math.floor(ledger!.trades || 0)) : 0;
  const usedRevenue = sameDay ? round2(Math.max(0, Number(ledger!.revenue) || 0)) : 0;
  return {
    dateKey: today,
    usedItems,
    maxItems: NPC_DAILY_MAX_ITEMS,
    usedTrades,
    maxTrades: NPC_DAILY_MAX_TRADES,
    usedRevenue,
    maxRevenue: NPC_DAILY_MAX_REVENUE,
    remainingItems: Math.max(0, NPC_DAILY_MAX_ITEMS - usedItems),
    remainingTrades: Math.max(0, NPC_DAILY_MAX_TRADES - usedTrades),
    remainingRevenue: round2(Math.max(0, NPC_DAILY_MAX_REVENUE - usedRevenue)),
  };
}

export function checkNpcSalesLimit(
  state: { dlcEstate?: DlcEstateState },
  qty: number,
  proposedRevenue: number,
  now: Date,
): { ok: boolean; reason?: string; quota: NpcSalesQuotaView } {
  const quota = getNpcSalesQuota(state, now);
  const q = Math.max(1, Math.floor(qty));
  const rev = round2(Math.max(0, proposedRevenue));
  if (quota.usedTrades + 1 > NPC_DAILY_MAX_TRADES) {
    return {
      ok: false,
      reason: `${NPC_QUOTA_FULL_MESSAGE}（今日 NPC 收购笔数已达 ${NPC_DAILY_MAX_TRADES}/${NPC_DAILY_MAX_TRADES} 笔上限）。`,
      quota,
    };
  }
  if (quota.usedItems + q > NPC_DAILY_MAX_ITEMS) {
    return {
      ok: false,
      reason: `${NPC_QUOTA_FULL_MESSAGE}（今日份数剩余 ${quota.remainingItems}/${NPC_DAILY_MAX_ITEMS} 份）。`,
      quota,
    };
  }
  if (round2(quota.usedRevenue + rev) > NPC_DAILY_MAX_REVENUE + 1e-9) {
    return {
      ok: false,
      reason: `${NPC_QUOTA_FULL_MESSAGE}（今日入账已用 ¥${quota.usedRevenue}，本次 ¥${rev} 将超出 ¥${NPC_DAILY_MAX_REVENUE}/天上限）。`,
      quota,
    };
  }
  return { ok: true, quota };
}

export function recordNpcRawSale(
  state: { dlcEstate?: DlcEstateState },
  qty: number,
  revenue: number,
  now: Date,
): NpcSalesQuotaView {
  const today = farmLocalDateKey(now);
  if (!state.dlcEstate) {
    state.dlcEstate = defaultDlcEstateState(false);
  }
  const ledger = state.dlcEstate.npcSalesLedger;
  if (ledger.dateKey !== today) {
    ledger.dateKey = today;
    ledger.count = 0;
    ledger.revenue = 0;
    ledger.trades = 0;
  }
  ledger.count += Math.max(1, Math.floor(qty));
  ledger.trades = (ledger.trades ?? 0) + 1;
  ledger.revenue = round2(ledger.revenue + Math.max(0, revenue));
  return getNpcSalesQuota(state, now);
}

export function applySellPantryToNpc(
  state: EstateHostState,
  itemQuery: string,
  qty: number,
  now: Date,
  opts: { byUser?: boolean } = {},
): {
  ok: boolean;
  reason?: string;
  itemName?: string;
  soldQty: number;
  unitPrice: number;
  totalRevenue: number;
  quota: NpcSalesQuotaView;
  cash: number;
} {
  const qStr = String(itemQuery ?? '').trim().toLowerCase();
  const safeQty = Math.max(1, Math.floor(Number(qty) || 1));
  const quota = getNpcSalesQuota(state, now);
  if (!qStr) {
    return {
      ok: false,
      reason: '请指定要向行商清仓的储物篮原料名称或 id。',
      soldQty: 0,
      unitPrice: 0,
      totalRevenue: 0,
      quota,
      cash: state.money.cash,
    };
  }
  const exactMatches = state.pantry.filter((p) =>
    p.qty > 0 && ((p.itemId ?? '').toLowerCase() === qStr || p.name.toLowerCase() === qStr),
  );
  const candidates = exactMatches.length > 0
    ? exactMatches
    : state.pantry.filter((p) => p.qty > 0 && p.name.toLowerCase().includes(qStr));
  if (!candidates.length) {
    return {
      ok: false,
      reason: `储物篮里没有找到「${itemQuery}」。`,
      soldQty: 0,
      unitPrice: 0,
      totalRevenue: 0,
      quota,
      cash: state.money.cash,
    };
  }
  const qRank = (q?: PantryItem['quality']) => (q === 'exquisite' ? 3 : q === 'fine' ? 2 : q === 'good' ? 1 : 0);
  const sellable = candidates.filter((p) => !p.nonResellable).sort((a, b) => qRank(a.quality) - qRank(b.quality));
  if (!sellable.length) {
    return {
      ok: false,
      reason: `「${candidates[0]!.name}」属于不可转卖的特产手信，禁止向 NPC 渠道变现。`,
      soldQty: 0,
      unitPrice: 0,
      totalRevenue: 0,
      quota,
      cash: state.money.cash,
    };
  }
  const distinctSellable = new Set(sellable.map((p) => p.itemId || p.name));
  if (distinctSellable.size > 1) {
    const names = Array.from(new Set(sellable.map((p) => p.name))).join('、');
    return {
      ok: false,
      reason: `名称「${itemQuery}」同时匹配到多种储物篮原料（${names}），请指定精确名称或原料编号。`,
      soldQty: 0,
      unitPrice: 0,
      totalRevenue: 0,
      quota,
      cash: state.money.cash,
    };
  }
  const totalAvail = sellable.reduce((s, p) => s + p.qty, 0);
  if (totalAvail < safeQty) {
    return {
      ok: false,
      reason: `储物篮里「${sellable[0]!.name}」只有 ${totalAvail} 份，不足卖出 ${safeQty} 份。`,
      soldQty: 0,
      unitPrice: 0,
      totalRevenue: 0,
      quota,
      cash: state.money.cash,
    };
  }

  let remCalc = safeQty;
  let totalRevenue = 0;
  for (const row of sellable) {
    if (remCalc <= 0) break;
    const take = Math.min(row.qty, remCalc);
    remCalc -= take;
    totalRevenue = round2(totalRevenue + quoteNpcRawBuyback(row, take).totalPrice);
  }
  const unitPrice = round2(totalRevenue / safeQty);
  const sample = sellable[0]!;
  const limitCheck = checkNpcSalesLimit(state, safeQty, totalRevenue, now);
  if (!limitCheck.ok) {
    return {
      ok: false,
      reason: limitCheck.reason,
      soldQty: 0,
      unitPrice,
      totalRevenue: 0,
      quota: limitCheck.quota,
      cash: state.money.cash,
    };
  }

  // 扣减储物篮（仅扣非 nonResellable 且已匹配条目）
  let remain = safeQty;
  for (const row of sellable) {
    if (remain <= 0) break;
    const take = Math.min(row.qty, remain);
    row.qty -= take;
    remain -= take;
  }
  state.pantry = state.pantry.filter((p) => p.qty > 0);
  creditWallet(state, totalRevenue, 'own', { countAsEarned: true });
  const nextQuota = recordNpcRawSale(state, safeQty, totalRevenue, now);
  state.updatedAt = now.toISOString();
  return {
    ok: true,
    itemName: sample.name,
    soldQty: safeQty,
    unitPrice,
    totalRevenue,
    quota: nextQuota,
    cash: state.money.cash,
  };
}
