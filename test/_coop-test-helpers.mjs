import { checkCuriositySpendGate, reserveCuriositySpend } from '../src/curiosity-guardrails.ts';

/** 测试用可信授权时点裁决：只在给定窗口状态与四闸通过时预占，模拟 world.authorizeSpend。 */
export function createSafeSpendAuthorizer(state, { idle = true, dailySpendCap = 60, singleSpendCap = 30, dateKey = '2026-12-27' } = {}) {
  return ({ amountYuan, authMs, scope, opId }) => {
    if (!(amountYuan > 0)) return { ok: true, idle: false };
    if (!idle) return { ok: true, idle: false };
    const amountCents = Math.round(amountYuan * 100);
    const gate = checkCuriositySpendGate({
      state, ownCash: state.money.ownCash, amountCents, dateKey, singleSpendCap, dailySpendCap,
    });
    if (!gate.allowed) return { ok: false, reason: gate.reason || '护栏拦截' };
    const r = reserveCuriositySpend(state, { dateKey, amountCents, nowMs: authMs, scope, opId });
    return { ok: true, idle: true, dateKey, amountCents, reservationId: r.reservationId };
  };
}
