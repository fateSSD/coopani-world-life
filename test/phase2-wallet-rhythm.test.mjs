import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LIFE_DEFAULTS } from '../src/config.ts';
import { applyBuyAnimal, applyRentRanch } from '../src/ranch.ts';
import { applyPlant, applyRentFarm, evaluateStallPlan } from '../src/farm.ts';
import {
  applyBuyHomeItem, applyCert, applyEnrollCourse, applyMove, freshState, normalize,
} from '../src/state.ts';
import {
  ACTIVITY_BIAS_TAGS, applyRhythmPreferenceUpdate, buildRhythmUiSnapshot, computeRhythmSoftWeights,
  formatRhythmDeferredSnapshot, isNearBedHour, normRhythmPrefs,
} from '../src/rhythm.ts';
import {
  creditWallet, debitWallet, migrateWallet, resolveStayRefundSplit, resolveWalletRefund,
  SOUVENIR_SMALL_UNIT_CAP, SOUVENIR_TRIP_ALLOWANCE_CAP,
} from '../src/wallet.ts';
import { LifeWorld } from '../src/world.ts';

function mkDir() {
  return mkdtempSync(join(tmpdir(), 'life-p2wr-'));
}

test('TC-P2W-01~04：双账户幂等迁移、giftCash 入零花钱、高消费 strict own_only 拒绝用零花钱支付', () => {
  // 1) 老存档幂等迁移：100% cash -> ownCash, allowanceCash = 0
  const m1 = migrateWallet({ cash: 2345, earned: 500, spent: 155 });
  assert.equal(m1.walletVersion, 2);
  assert.equal(m1.ownCash, 2345);
  assert.equal(m1.allowanceCash, 0);
  const m2 = migrateWallet(m1);
  assert.deepEqual(m2, m1);

  // 2) 自有资金 20，零花钱 5000：考证/搬家/租地/放养/家居/报班 全部拒扣，不得动零花钱一分钱
  const t0 = new Date('2026-11-26T10:00:00+08:00');
  const s = freshState(t0);
  s.money.ownCash = 20;
  s.money.allowanceCash = 5000;
  s.money.cash = 5020;

  assert.equal(applyCert(s, '健康证', t0, 0.1).ok, false);
  assert.equal(applyMove(s, 'old', t0).ok, false);
  assert.equal(applyRentFarm(s, t0).ok, false);
  assert.equal(applyRentRanch(s, t0).ok, false);
  assert.equal(applyBuyHomeItem(s, 'lr_sofa_plush', t0).ok, false);
  assert.equal(applyEnrollCourse(s, 'general', 'basic', t0).ok, false);
  assert.equal(applyPlant(s, 'sweet_potato', t0, '立冬').ok, true); // 地瓜种子 ¥8 <= ownCash 20 可扣 ownCash
  assert.equal(s.money.ownCash, 12);
  assert.equal(s.money.allowanceCash, 5000, '零花钱一分不得被高额自有项扣除');
  assert.equal(applyBuyAnimal(s, 'chicken', t0).ok, false); // 老小区无鸡舍且即使给老小区幼苗也 >12
});

test('TC-P2W-05~09：travel_basic 先扣零花后自有；小额手信 <=80/单趟 150 上限 + nonResellable 防洗白 + 原路按比例退款', () => {
  const t0 = new Date('2026-11-26T10:00:00+08:00');
  const s = freshState(t0);
  s.money.ownCash = 1000;
  s.money.allowanceCash = 200;
  s.money.cash = 1200;

  // 1) 基础消费优先用 allowanceCash
  const d1 = debitWallet(s, { amount: 60, scope: 'basic_living', tripId: 'trip-xa' });
  assert.equal(d1.ok, true);
  assert.equal(d1.allowanceDelta, -60);
  assert.equal(d1.ownDelta, 0);
  assert.equal(s.money.allowanceCash, 140);

  // 2) 小额手信 <= 80：第 1 件 70 元全走 allowance，第 2 件 80 元（总可用 150-70=80），恰用完 150 零花限额，第 3 件 50 元超出 150 限额自动全扣 ownCash
  const sv1 = debitWallet(s, { amount: 70, scope: 'travel_souvenir_small', tripId: 'trip-xa', unitPrice: 70 });
  assert.equal(sv1.ok, true);
  assert.equal(sv1.allowanceDelta, -70);
  assert.equal(sv1.nonResellable, true);

  // 注意 allowance 此时余 140-70 = 70，单趟限额剩 150-70 = 80，第 2 件 80 元用 70 零花 + 10 自有
  const sv2 = debitWallet(s, { amount: 80, scope: 'travel_souvenir_small', tripId: 'trip-xa', unitPrice: 80 });
  assert.equal(sv2.ok, true);
  assert.equal(sv2.allowanceDelta, -70);
  assert.equal(sv2.ownDelta, -10);
  assert.equal(s.tripSouvenirAllowanceUsed?.['trip-xa'], 140);
  assert.equal(s.money.allowanceCash, 0);

  // 超过 80 单价自动降级 own_only
  creditWallet(s, 300, 'allowance');
  const svBig = debitWallet(s, { amount: 120, scope: 'travel_souvenir_small', tripId: 'trip-xa2', unitPrice: 120 });
  assert.equal(svBig.ok, true);
  assert.equal(svBig.effectiveScope, 'own_only');
  assert.equal(svBig.allowanceDelta, 0);
  assert.equal(svBig.ownDelta, -120);
  assert.equal(SOUVENIR_SMALL_UNIT_CAP, 80);
  assert.equal(SOUVENIR_TRIP_ALLOWANCE_CAP, 150);

  // 3) 零花钱购入手信 nonResellable 禁止在鱼市街摆摊洗白
  s.specialties = [{
    id: 'sp-wash',
    name: '零花手信书签',
    city: '西安',
    category: 'souvenir',
    charges: 1,
    nonResellable: true,
  }];
  const stallPlan = evaluateStallPlan(s, {
    item: '零花手信书签',
    price: 30,
    stock: 1,
    freshVeg: false,
    category: 'craft',
  });
  assert.equal(stallPlan.ok, false);
  assert.match(stallPlan.reason || '', /nonResellable|严禁上架鱼市街摆摊转卖/);

  // 4) 原路按比例退款与超额拦截
  const refOk = resolveWalletRefund({ origOwnPaid: 40, origAllowancePaid: 60, refundAmount: 50 });
  assert.equal(refOk.ok, true);
  assert.equal(refOk.ownBack, 20);
  assert.equal(refOk.allowBack, 30);

  const stayRef = resolveStayRefundSplit({
    paymentRefs: [{ ownPaid: 100, allowancePaid: 100 }, { ownPaid: 0, allowancePaid: 100 }],
    refundAmount: 150,
  });
  assert.equal(stayRef.ok, true);
  assert.equal(stayRef.ownBack + stayRef.allowBack, 150);

  const refOver = resolveWalletRefund({ origOwnPaid: 40, origAllowancePaid: 60, refundAmount: 120 });
  assert.equal(refOver.ok, false);
});

test('TC-P2W-10~12：life-pending/ 扣款失败归档 failed 并通知、退款与 broadcastLife v2 口径', async () => {
  const dir = mkDir();
  const t0 = new Date('2026-11-26T10:00:00+08:00');
  try {
    const pushed = [];
    const world = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true }, dataDir: dir, botName: 'fish', now: () => t0 });
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => { pushed.push(e); return e; },
      store: {},
      drainPendingEvents: async () => [],
    });

    // 设置自有资金 50，零花钱 3000
    world.state.money.ownCash = 50;
    world.state.money.allowanceCash = 3000;
    world.state.money.cash = 3050;
    world.store.save(world.state);

    const pendDir = join(dir, 'life-pending');
    mkdirSync(pendDir, { recursive: true });
    // 1) 一条合法 travel_basic 80 元 + 一条超额 own_only 购物 200 元 + 一条无源退款
    writeFileSync(join(pendDir, 'p-ok.json'), JSON.stringify({
      id: 'p-ok', source: 'journey', kind: 'travel_basic', scope: 'basic_living', tripId: 't1', amount: 80, payee: '客栈', note: '住一晚',
    }));
    writeFileSync(join(pendDir, 'p-fail.json'), JSON.stringify({
      id: 'p-fail', source: 'journey', kind: 'travel_shopping', scope: 'own_only', rollbackRoomTypeId: 'budget', amount: 200, itemName: '高档相机包', note: '买包',
    }));

    // 触发 settleBeforeTool -> settleSpendRequests
    await world.panelInvoke('now', 'snapshot', []);

    // p-ok 归档到 done，p-fail 归档到 failed 并带 rollbackRoomTypeId & failedReason
    assert.equal(existsSync(join(pendDir, 'done', 'p-ok.json')), true);
    assert.equal(existsSync(join(pendDir, 'failed', 'p-fail.json')), true);
    const failedObj = JSON.parse(readFileSync(join(pendDir, 'failed', 'p-fail.json'), 'utf8'));
    assert.equal(failedObj.failedReason, 'INSUFFICIENT_OWN_CASH');
    assert.equal(failedObj.rollbackRoomTypeId, 'budget');

    // 再发一条对应 p-ok 的部分退款 p-ref
    writeFileSync(join(pendDir, 'p-ref.json'), JSON.stringify({
      id: 'p-ref', source: 'journey', kind: 'travel_refund', refPendingId: 'p-ok', amount: 40, note: '退半晚房费',
    }));
    await world.panelInvoke('now', 'snapshot', []);
    assert.equal(existsSync(join(pendDir, 'done', 'p-ref.json')), true);

    // 验证 life-public.json v2 schema 字段
    const pub = JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8'));
    assert.equal(pub.schema, 2);
    assert.equal(pub.schemaVersion, 2);
    assert.equal(pub.ledger.souvenirSmallUnitCap, 80);
    assert.equal(pub.ledger.currency, 'CNY');
    assert.equal(typeof pub.ledger.ownCash, 'number');
    assert.equal(typeof pub.ledger.allowanceCash, 'number');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('TC-P2R-01~08：柔和作息节律倍率严格钳制、紧急生存退避、环形跨午夜与零强制日程', async () => {
  // 1) random_rhythm [0.85, 1.15] & self_rhythm [0.85, 1.20]，且绝不删除或归零候选
  const candidates = ACTIVITY_BIAS_TAGS.map((tag, idx) => ({ id: `cand-${idx}`, tag, baseWeight: 10 }));
  const rRandom = applyRhythmPreferenceUpdate(undefined, { mode: 'random_rhythm' }, '2026-11-26', 'fish').next;
  const wRand = computeRhythmSoftWeights(candidates, rRandom, { localHour: 9, dateKey: '2026-11-26', saveSalt: 'fish' });
  assert.equal(wRand.length, candidates.length);
  for (const w of wRand) {
    assert.ok(w.multiplier >= 0.85 && w.multiplier <= 1.15);
    assert.ok(w.finalWeight > 0);
  }

  const rSelf = applyRhythmPreferenceUpdate(undefined, {
    mode: 'self_rhythm',
    morningBias: 'craft_create',
    preferredBedHour: 23,
  }, '2026-11-26', 'fish').next;
  const wSelf = computeRhythmSoftWeights(candidates, rSelf, { localHour: 9, dateKey: '2026-11-26', saveSalt: 'fish' });
  for (const w of wSelf) {
    assert.ok(w.multiplier >= 0.85 && w.multiplier <= 1.20);
    assert.ok(w.finalWeight > 0);
  }
  assert.equal(wSelf.find((x) => x.tag === 'craft_create')?.multiplier, 1.15);
  const wNight = computeRhythmSoftWeights(candidates, rSelf, { localHour: 23, dateKey: '2026-11-26', saveSalt: 'fish' });
  const nightRest = wNight.find((x) => x.tag === 'leisure_rest')?.multiplier ?? 0;
  assert.ok(nightRest > 1.0 && nightRest <= 1.20);

  // 2) bypassSoftRhythm 退避返回全 1.0 且不输出延迟节律行
  const wBypass = computeRhythmSoftWeights(candidates, rSelf, { localHour: 9, dateKey: '2026-11-26', bypassSoftRhythm: true });
  assert.ok(wBypass.every((w) => w.multiplier === 1));
  assert.equal(formatRhythmDeferredSnapshot(rSelf, { localHour: 9, dateKey: '2026-11-26', bypassSoftRhythm: true }), null);

  // 3) 跨午夜环形邻近判定（23 点前后涵盖 22/23/0；0 点前后涵盖 23/0/1）
  assert.equal(isNearBedHour(22, 23), true);
  assert.equal(isNearBedHour(0, 23), true);
  assert.equal(isNearBedHour(23, 0), true);
  assert.equal(isNearBedHour(1, 0), true);
  assert.equal(isNearBedHour(12, 23), false);

  // 4) UI 仍为只读快照（面板只切模式、不排班），且固定日型可持久化切换并在权重中生效
  const uiSnap = buildRhythmUiSnapshot(rSelf, { localHour: 9, dateKey: '2026-11-26', saveSalt: 'fish' });
  assert.equal(uiSnap.readOnly, true);
  assert.equal(normRhythmPrefs({ mode: 'bad_mode' }).mode, 'off');
  const fixed = normRhythmPrefs({ mode: 'fixed_rhythm', fixedArchetype: 'night_creator' });
  assert.equal(fixed.mode, 'fixed_rhythm');
  assert.equal(fixed.fixedArchetype, 'night_creator');
  const uiFixed = buildRhythmUiSnapshot(fixed, { localHour: 21, dateKey: '2026-11-26', saveSalt: 'fish' });
  assert.equal(uiFixed.readOnly, true);
  assert.equal(uiFixed.mode, 'fixed_rhythm');
  const wFixed = computeRhythmSoftWeights(candidates, fixed, { localHour: 21, dateKey: '2026-11-26', saveSalt: 'fish' });
  assert.equal(wFixed.find((x) => x.tag === 'craft_create')?.multiplier, 1.15);
  assert.ok(wFixed.every((w) => w.multiplier >= 0.85 && w.multiplier <= 1.15));

  const dir = mkDir();
  try {
    const world = new LifeWorld({ cfg: LIFE_DEFAULTS(), dataDir: dir, botName: 'fish', now: () => new Date('2026-11-26T10:00:00+08:00') });
    const toolNames = world.tools().map((t) => t.name);
    assert.equal(toolNames.includes('life_plan'), false);
    const rpTool = { handler: (a = {}) => world.tools().find((t) => t.name === 'life_intent').handler({ topic: 'rhythm', ...a }) };
    assert.ok(rpTool);
    const res = await rpTool.handler({ mode: 'self_rhythm', morning_bias: 'study_learn', preferred_bed_hour: 23 });
    assert.match(res.text, /软偏好权重|无硬锁/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
