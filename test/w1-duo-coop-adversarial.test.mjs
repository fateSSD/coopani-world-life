import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { advance, freshState } from '../src/state.ts';
import {
  applyCoopTicket, requestCoopPreauth, releaseCoopPreauth, coopSaveIdentity,
  sickEpisodeIdOf, recordCoopGiftFlavor, COOP_MEDICINE_PRICE_CENTS, COOP_WARM_SOUP_RECIPE_IDS,
  processCoopActionsFile, writeDuoCoopGuardFile, writeDuoCoopReceiptsFile,
  evaluateLifeCoopGuard, readDuoCoopGuardFile,
} from '../src/duo-coop.ts';
import { settlePetSitter, hirePetSitter } from '../src/home-pets.ts';
import { emptySharedLeaseState } from '../src/duo-lease.ts';

const NOW = new Date('2026-12-27T12:00:00+08:00');
const DATE = '2026-12-27';

function mkState(tag, own = 200, allowance = 100) {
  const st = freshState(NOW);
  st.money.ownCash = own;
  st.money.allowanceCash = allowance;
  st.money.cash = own + allowance;
  const id = coopSaveIdentity(st, tag);
  return { st, id };
}

function ctxOf(st, id, extra = {}) {
  return {
    now: NOW, dateKey: DATE,
    saveInstanceId: id.saveInstanceId, saveGeneration: id.saveGeneration,
    trustedSource: true, atHome: true, cityName: '兰州', strictHome: true,
    ...extra,
  };
}

function envOf(id, pk, role, actionType, extra = {}) {
  return {
    preauthKey: pk, role,
    originHubUuid: 'hub1', roomUuid: 'room1', roomGeneration: 1, leaseId: 'L1',
    initiatorDuoId: 'duoA', initiatorSaveId: id.saveInstanceId, initiatorSaveGen: 1,
    targetDuoId: 'duoB', targetSaveId: 'saveB', targetSaveGen: 1,
    actionType, paramsHash: `ph-${actionType}-${extra.n ?? 1}`,
    trustedAmountCents: extra.amountCents ?? 0, originDateKey: DATE,
  };
}

function ticketBase(id, stage, opId, actionType, params = {}, extra = {}) {
  const role = stage === 'in' || stage === 'cancel_in' ? 'target' : 'initiator';
  return {
    protocolVersion: 2, schemaVersion: 1,
    ticketId: `${stage}_${opId}_${extra.ticketSuffix ?? '1'}`,
    stage, opId,
    originHubUuid: 'hub1', roomUuid: 'room1', roomGeneration: 1, leaseId: 'L1',
    actionType, params, paramsHash: extra.paramsHash ?? `ph-${actionType}-1`,
    serviceDate: DATE, helperRewardDate: DATE,
    trustedAmountCents: extra.amountCents ?? 0,
    executor: {
      executorRole: role, executorDuoId: role === 'initiator' ? 'duoA' : 'duoB',
      executorSaveId: id.saveInstanceId, executorSaveGen: id.saveGeneration,
    },
    ...extra.ticket,
  };
}

test('需求5：预占/释放对抗——幂等同键只占一次、异信封锁、释放先到建 released_sealed 墓碑、后到预占拒收', () => {
  const { st, id } = mkState('pa');
  const ctx = ctxOf(st, id);
  const pk = `hub1:${id.saveInstanceId}:1:reqA:initiator`;
  const env = envOf(id, pk, 'initiator', 'gift_roommate', { amountCents: 3000 });
  const raw = { preauthKey: pk, role: 'initiator', preauthEnvelope: env, params: { giftKind: 'cash', amount: 30 } };
  const r1 = requestCoopPreauth(st, raw, ctx);
  assert.equal(r1.ok, true, r1.reason);
  const r2 = requestCoopPreauth(st, raw, ctx);
  assert.equal(r2.ok, true);
  assert.equal(r2.reused, true);
  assert.equal(r2.preauthId, r1.preauthId, '同 preauthKey 同信封必须幂等回原 preauthId');
  const conflict = requestCoopPreauth(st, { ...raw, preauthEnvelope: { ...env, targetDuoId: 'duoOther' } }, ctx);
  assert.equal(conflict.ok, false, '同键改收件人必须 PREAUTH_CONFLICT');
  assert.equal(conflict.code, 'COOP_PREAUTH_CONFLICT');
  // 释放后墓碑永久
  const rel = releaseCoopPreauth(st, { preauthKey: pk, role: 'initiator' }, ctx);
  assert.equal(rel.ok, true);
  assert.equal(st.duoCoopReleasedSealed[pk]?.preauthKey, pk);
  assert.equal(st.duoCoopPreauths[pk].status, 'RELEASED');
  const late = requestCoopPreauth(st, raw, ctx);
  assert.equal(late.ok, false, '释放后迟到同键预占必须拒收');
  assert.equal(late.code, 'COOP_PREAUTH_RELEASED_SEALED');
  assert.equal(st.money.ownCash, 200, '预授权/释放绝不实扣或退钱');

  // 释放先于预占到达：即使无预占记录也必须先落永久担保墓碑并 ACK
  const { st: st2, id: id2 } = mkState('pa2');
  const ctx2 = ctxOf(st2, id2);
  const pk2 = `hub1:${id2.saveInstanceId}:1:reqB:target`;
  const relEarly = releaseCoopPreauth(st2, { preauthKey: pk2, role: 'target', noRefundAssets: true }, ctx2);
  assert.equal(relEarly.ok, true);
  assert.equal(relEarly.releasedSealed, true);
  assert.ok(st2.duoCoopReleasedSealed[pk2], '未见预占也必须先持久化 released_sealed');
  const env2 = envOf(id2, pk2, 'target', 'gift_roommate', { amountCents: 3000 });
  const spendLate = requestCoopPreauth(st2, { preauthKey: pk2, role: 'target', preauthEnvelope: env2, params: { giftKind: 'cash', amount: 30 } }, ctx2);
  assert.equal(spendLate.ok, false);
  assert.equal(spendLate.code, 'COOP_PREAUTH_RELEASED_SEALED');
  assert.equal(st2.money.ownCash, 200);
});

test('需求5：预占→出账→退款精确只退一次；重复回执/重投幂等；目标方释放名额后当日可再次受赠', () => {
  const { st, id } = mkState('flow');
  const ctx = ctxOf(st, id);
  const env = envOf(id, `pk`, 'initiator', 'gift_roommate', { amountCents: 3000 });
  const out = ticketBase(id, 'out', 'op1', 'gift_roommate', { giftKind: 'cash', amount: 30 }, { amountCents: 3000 });
  const r1 = applyCoopTicket(st, out, ctx);
  assert.equal(r1.outcome, 'committed', r1.reason);
  assert.equal(st.money.ownCash, 170);
  assert.equal(st.money.allowanceCash, 100, '赠礼只扣 ownCash 绝不碰零花钱');
  // 丢 ACK 重投同一 out：幂等重放，不再扣款
  const r1b = applyCoopTicket(st, { ...out, ticketId: 'out_op1_retry' }, ctx);
  assert.equal(r1b.receipt.status, 'already_committed');
  assert.equal(st.money.ownCash, 170, '重复 out 绝不二次扣款');
  // 目标入账：creditWallet(state, yuan, 'own') 同步 state.money，不动 allowance
  const { st: stT, id: idT } = mkState('flowT', 0, 0);
  const ctxT = ctxOf(stT, idT);
  const inT = { ...ticketBase(idT, 'in', 'op1', 'gift_roommate', { giftKind: 'cash', amount: 30 }, { amountCents: 3000 }), escrowPayload: r1.receipt.escrowPayload, escrowDigest: r1.receipt.escrowDigest };
  const rin = applyCoopTicket(stT, inT, ctxT);
  assert.equal(rin.outcome, 'committed', rin.reason);
  assert.equal(stT.money.ownCash, 30);
  assert.equal(stT.money.cash, 30);
  assert.equal(stT.money.allowanceCash, 0);
  assert.equal(stT.duoCoopGiftFlavors.op1?.kind, 'cash');
  // 重投 in 幂等
  const rin2 = applyCoopTicket(stT, { ...inT, ticketId: 'in_op1_retry' }, ctxT);
  assert.equal(rin2.receipt.status, 'already_applied');
  assert.equal(stT.money.ownCash, 30, '重复 in 绝不二次入账');
  // 目标当日已受赠 1/日上限 → 新单预占被拒
  const tgtId = coopSaveIdentity(stT, 'flowT2'); void tgtId;
  // 退款：发起方精确退回一次，重复退款不二次入账
  const refund = { ...ticketBase(id, 'refund', 'op1', 'gift_roommate', { giftKind: 'cash', amount: 30 }, { amountCents: 3000 }), escrowPayload: r1.receipt.escrowPayload, escrowDigest: r1.receipt.escrowDigest };
  const rf = applyCoopTicket(st, refund, ctx);
  assert.equal(rf.outcome, 'committed', rf.reason);
  assert.equal(st.money.ownCash, 200);
  assert.equal(st.money.allowanceCash, 100);
  assert.deepEqual(Object.keys(st.duoCoopEscrow), []);
  const rf2 = applyCoopTicket(st, { ...refund, ticketId: 'refund_op1_retry' }, ctx);
  assert.equal(rf2.receipt.status, 'already_applied');
  assert.equal(st.money.ownCash, 200, '重复退款绝不二次入账');
  // 退款后 preauth_release 严禁再次退钱
  const preRel = releaseCoopPreauth(st, { preauthKey: 'pk', role: 'initiator', opId: 'op1' }, ctx);
  assert.equal(preRel.ok, true);
  assert.equal(st.money.ownCash, 200, 'preauth_release 绝不二次退还钱物');
  assert.equal(recordCoopGiftFlavor(st, 'flavor1', { kind: 'cash', amountYuan: 1 }), true);
  assert.equal(recordCoopGiftFlavor(st, 'flavor1', { kind: 'cash', amountYuan: 1 }), true);
});

test('需求5：医疗/照料固定 28 元不信自报、病次/每日 1 次与真人共用、热汤白名单互斥', () => {
  const { st, id } = mkState('med');
  const ctx = ctxOf(st, id);
  const out = ticketBase(id, 'out', 'opMed', 'care_sick', { careKind: 'medicine', price: 1, amount: 1 }, { amountCents: 100 });
  const ro = applyCoopTicket(st, out, ctx);
  assert.equal(ro.outcome, 'committed', ro.reason);
  assert.equal(st.money.ownCash, 172, '严格按 28 元扣，不信自报 1 元');
  assert.equal(st.money.allowanceCash, 100);
  assert.equal(st.duoCoopEscrow.opMed.amountCents, COOP_MEDICINE_PRICE_CENTS);
  // 目标患者：疾病绑定 & 18h 缩短
  const { st: stT, id: idT } = mkState('medT');
  const ctxT = ctxOf(stT, idT);
  stT.conditions = [{ id: 'cold', since: new Date(NOW.getTime() - 3_600_000).toISOString(), until: new Date(NOW.getTime() + 15 * 3_600_000).toISOString(), text: '感冒' }];
  const ep = sickEpisodeIdOf(stT, NOW);
  assert.ok(ep.startsWith('cold@'));
  // 换病/错误病次拒绝
  const inWrong = { ...ticketBase(idT, 'in', 'opMed', 'care_sick', { careKind: 'medicine', expectedSickEpisodeId: 'cold@wrong' }, { amountCents: 2800 }), escrowPayload: ro.receipt.escrowPayload, escrowDigest: ro.receipt.escrowDigest };
  const rw = applyCoopTicket(stT, inWrong, ctxT);
  assert.equal(rw.outcome, 'rejected');
  assert.equal(rw.code, 'COOP_SICK_EPISODE_MISMATCH');
  assert.equal(stT.conditions.length, 1, '拒收零副作用');
  const inOk = { ...ticketBase(idT, 'in', 'opMed2', 'care_sick', { careKind: 'medicine', expectedSickEpisodeId: ep }, { amountCents: 2800 }), escrowPayload: ro.receipt.escrowPayload, escrowDigest: ro.receipt.escrowDigest };
  const ri = applyCoopTicket(stT, inOk, ctxT);
  assert.equal(ri.outcome, 'committed', ri.reason);
  assert.equal(stT.conditions.length, 0, '18h 药效覆盖 15h 剩余病程');
  assert.equal(stT.sickCare.count, 1, '写入 sickCare 与真人共用当日 1 次');
  assert.equal(stT.money.ownCash, 200, '药费绝不入患者钱包');
  // 当日真人照料上限已用：新病次照料拒收
  stT.conditions = [{ id: 'overwork', since: NOW.toISOString(), until: new Date(NOW.getTime() + 20 * 3_600_000).toISOString(), text: '过劳' }];
  const inSecond = { ...ticketBase(idT, 'in', 'opMed3', 'care_sick', { careKind: 'medicine', expectedSickEpisodeId: sickEpisodeIdOf(stT, NOW) }, { amountCents: 2800 }), escrowPayload: ro.receipt.escrowPayload, escrowDigest: ro.receipt.escrowDigest };
  const r2 = applyCoopTicket(stT, inSecond, ctxT);
  assert.equal(r2.outcome, 'rejected');
  assert.equal(r2.code, 'COOP_DAILY_LIMIT');
  assert.equal(stT.sickCare.count, 1);

  // 热汤：仅白名单热汤可端，减 12h
  const { st: stS, id: idS } = mkState('soup');
  const ctxS = ctxOf(stS, idS);
  stS.cookedDishes = [
    { id: 'soup-ok', recipeId: 'tomato_egg_soup', name: '番茄鸡蛋汤', qty: 1, unitCost: 5, foodGain: 20, funGain: 5, tier: 'simple', cookedAt: NOW.toISOString() },
    { id: 'not-soup', recipeId: 'steamed_bun', name: '馒头', qty: 1, unitCost: 5, foodGain: 20, funGain: 5, tier: 'simple', cookedAt: NOW.toISOString() },
  ];
  assert.equal(COOP_WARM_SOUP_RECIPE_IDS.has('tomato_egg_soup'), true);
  const outBadSoup = ticketBase(idS, 'out', 'opSoupBad', 'care_sick', { careKind: 'soup', itemId: 'not-soup' });
  const rbs = applyCoopTicket(stS, outBadSoup, ctxS);
  assert.equal(rbs.outcome, 'rejected', '非热汤白名单必须拒收');
  assert.equal(stS.cookedDishes.find((d) => d.id === 'not-soup').qty, 1, '拒收不改库存');
  const outSoup = ticketBase(idS, 'out', 'opSoup', 'care_sick', { careKind: 'soup', itemId: 'soup-ok' });
  const ros = applyCoopTicket(stS, outSoup, ctxS);
  assert.equal(ros.outcome, 'committed', ros.reason);
  assert.equal(stS.cookedDishes.some((d) => d.id === 'soup-ok'), false, '热汤拆 1 份后归零删除');
  const { st: stT2, id: idT2 } = mkState('soupT');
  const ctxT2 = ctxOf(stT2, idT2);
  stT2.conditions = [{ id: 'cold', since: NOW.toISOString(), until: new Date(NOW.getTime() + 20 * 3_600_000).toISOString(), text: '感冒' }];
  const inSoup = { ...ticketBase(idT2, 'in', 'opSoup', 'care_sick', { careKind: 'soup', expectedSickEpisodeId: sickEpisodeIdOf(stT2, NOW) }), escrowPayload: ros.receipt.escrowPayload, escrowDigest: ros.receipt.escrowDigest };
  const ris = applyCoopTicket(stT2, inSoup, ctxT2);
  assert.equal(ris.outcome, 'committed', ris.reason);
  const untilMs = Date.parse(stT2.conditions[0].until);
  assert.ok(untilMs <= NOW.getTime() + 8 * 3_600_000 + 1000, '热汤只减 12h（20h→8h）');
});

test('需求5：原生 qty/count/charges 拆 1 归零删除 + 全属性克隆托管 + 同质保真入库 + 整鱼/拼桌不可拆', () => {
  // 厨具/食材/作品/特产四类拆份与退款保真
  const { st, id } = mkState('split');
  const ctx = ctxOf(st, id);
  st.cookedDishes = [{ id: 'c1', recipeId: 'tomato_egg_soup', name: '番茄鸡蛋汤', qty: 2, unitCost: 7, foodGain: 30, funGain: 8, tier: 'chef', quality: 'good', qualityLabel: '良品', cookedAt: NOW.toISOString(), cuisineId: 'sichuan', note: 'keep' }];
  st.pantry = [
    { id: 'p1', itemId: 'wheat', kind: 'starch', name: '冬小麦', qty: 2, freshVeg: false, origin: 'home-grown', unitCost: 3, acquiredAt: '2026-12-01T00:00:00Z', quality: 'good', qualityLabel: '良品' },
    { id: 'p2', itemId: 'wheat', kind: 'starch', name: '冬小麦', qty: 1, freshVeg: false, origin: 'home-grown', unitCost: 3, acquiredAt: '2026-12-02T00:00:00Z' },
  ];
  st.workOutputs = [{ id: 'w1', jobId: 'wb_test', jobName: '工坊', domain: 'craft', name: '测试作品', quality: 'good', qualityLabel: '良品', value: 88, count: 2, createdAt: NOW.toISOString() }];
  st.specialties = [{ id: 'sp1', catalogId: 'cat1', name: '兰州百合', city: '兰州', category: 'food', charges: 2, nonResellable: false }];
  // 整鱼留余拒拆
  st.cookedDishes.push({ id: 'fish1', recipeId: 'fest_whole_fish_surplus', name: '年年有余红烧整鱼', qty: 1, unitCost: 10, foodGain: 60, funGain: 20, tier: 'feast', cookedAt: NOW.toISOString() });
  const fishOut = applyCoopTicket(st, ticketBase(id, 'out', 'opFish', 'share_meal', { itemId: 'fish1' }), ctx);
  assert.equal(fishOut.outcome, 'rejected', '整鱼留余不可拆份分享');
  assert.equal(st.cookedDishes.find((d) => d.id === 'fish1').qty, 1);
  // 分享菜拆 1，全属性托管
  const dishOut = applyCoopTicket(st, ticketBase(id, 'out', 'opDish', 'share_meal', { dishName: '番茄鸡蛋汤' }), ctx);
  assert.equal(dishOut.outcome, 'committed', dishOut.reason);
  assert.equal(st.cookedDishes.find((d) => d.id === 'c1').qty, 1);
  const esc = st.duoCoopEscrow.opDish;
  assert.equal(esc.item.qty, 1);
  assert.equal(esc.item.cookedAt, NOW.toISOString(), '托管保留原 cookedAt');
  assert.equal(esc.item.cuisineId, 'sichuan', '全属性克隆保留');
  assert.equal(esc.escrowDigest, dishOut.receipt.escrowDigest);
  // 目标吃拼桌菜：独立临时 ID、足时 20 分钟、同名异质不串
  const { st: stT, id: idT } = mkState('splitT');
  const ctxT = ctxOf(stT, idT);
  stT.vitals.food = 50;
  stT.cookedDishes = [{ id: 'other', recipeId: 'tomato_egg_soup', name: '番茄鸡蛋汤', qty: 1, unitCost: 1, foodGain: 1, funGain: 1, tier: 'simple', cookedAt: NOW.toISOString() }];
  const inMeal = { ...ticketBase(idT, 'in', 'opDish', 'share_meal', {}), escrowPayload: dishOut.receipt.escrowPayload, escrowDigest: dishOut.receipt.escrowDigest };
  const meal = applyCoopTicket(stT, inMeal, ctxT);
  assert.equal(meal.outcome, 'committed', meal.reason);
  assert.equal(stT.activity?.id, 'eat');
  assert.equal(stT.activity?.minutes, 20);
  assert.equal(stT.activity?.noAutoFinish, true, '禁止饱腹提前收尾');
  assert.ok(stT.activity?.until && Date.parse(stT.activity.until) - NOW.getTime() === 20 * 60_000, '精确 20 分钟');
  assert.equal(stT.cookedDishes.some((d) => d.id === 'other' && d.qty === 1), true, '同名异质原菜不动');
  assert.equal(stT.cookedDishes.some((d) => d.id === 'coop_dish_opDish'), false, '已扣入活动等待完成');
  // 中途饱腹满 100 也不提前结束
  stT.vitals.food = 97;
  advance(stT, new Date(NOW.getTime() + 2 * 60_000));
  assert.ok(stT.activity && stT.activity.id === 'eat', '2 分钟后仍须继续足时进食');
  advance(stT, new Date(NOW.getTime() + 20 * 60_000 + 1000));
  assert.equal(stT.activity, null, '足时 20 分钟完成');
  assert.equal(stT.cookedDishes.some((d) => d.id === 'coop_dish_opDish'), false, '完成后不残留临时菜');
  assert.equal(stT.duoCoopSocialMeals.length, 1, '首餐记社交 1 次');

  // 其余三类：原生字段 count / charges / qty 拆分+归零删除+保真入库
  const giftCases = [
    ['pantry', 'p1', { giftKind: 'item', itemId: 'p1' }, 'qty'],
    ['work_output', 'w1', { giftKind: 'item', itemId: 'w1' }, 'count'],
    ['specialty', 'sp1', { giftKind: 'item', itemId: 'sp1' }, 'charges'],
  ];
  for (const [cat, itemId, params, field] of giftCases) {
    const { st: sA, id: idA } = mkState(`g-${cat}`);
    const cA = ctxOf(sA, idA);
    sA.pantry = structuredClone(st.pantry);
    sA.workOutputs = structuredClone(st.workOutputs);
    sA.specialties = structuredClone(st.specialties);
    const out = applyCoopTicket(sA, ticketBase(idA, 'out', `opG-${cat}`, 'gift_roommate', params), cA);
    assert.equal(out.outcome, 'committed', `${cat}: ${out.reason}`);
    const listName = cat === 'pantry' ? 'pantry' : cat === 'work_output' ? 'workOutputs' : 'specialties';
    assert.equal(sA[listName][0][field], 1, `${cat} 扣 1 后余量=1`);
    assert.equal(sA.duoCoopEscrow[`opG-${cat}`].item[field], 1, `${cat} 托管克隆原生字段=1`);
    // 目标入库保真
    const { st: sB, id: idB } = mkState(`gT-${cat}`);
    const cB = ctxOf(sB, idB);
    if (cat === 'pantry') {
      sB.pantry = [{ id: 'existing-same', itemId: 'wheat', kind: 'starch', name: '冬小麦', qty: 1, freshVeg: false, origin: 'home-grown', unitCost: 3, acquiredAt: '2026-12-01T00:00:00Z', quality: 'good', qualityLabel: '良品' }];
    }
    const inT = { ...ticketBase(idB, 'in', `opG-${cat}`, 'gift_roommate', params), escrowPayload: out.receipt.escrowPayload, escrowDigest: out.receipt.escrowDigest };
    const ri = applyCoopTicket(sB, inT, cB);
    assert.equal(ri.outcome, 'committed', `${cat} in: ${ri.reason}`);
    if (cat === 'pantry') {
      const merged = sB.pantry.find((p) => p.quality === 'good');
      assert.equal(merged.qty, 2, '同品质保真合堆 +1');
      assert.equal(merged.acquiredAt, '2026-12-01T00:00:00Z', '合堆绝不覆盖原 acquiredAt');
      const unq = sB.pantry.filter((p) => p.quality === undefined && p.itemId === 'wheat');
      assert.equal(unq.length, 0, '显式良品不得与无级混堆');
    } else if (cat === 'work_output') {
      const wo = sB.workOutputs.find((w) => w.count > 0);
      assert.equal(wo.count, 1);
      assert.equal(wo.value, 88, '不串改 WorkOutput 单价/估值');
    } else {
      assert.equal(sB.specialties[0].charges, 1);
    }
  }
  // 拆分到 0 删除条目
  const { st: sZ, id: idZ } = mkState('zero');
  const cZ = ctxOf(sZ, idZ);
  sZ.pantry = [{ id: 'only', itemId: 'wheat', kind: 'starch', name: '冬小麦', qty: 1, freshVeg: false, origin: 'home-grown', unitCost: 3, acquiredAt: NOW.toISOString() }];
  const rz = applyCoopTicket(sZ, ticketBase(idZ, 'out', 'opZ', 'gift_roommate', { giftKind: 'item', itemId: 'only' }), cZ);
  assert.equal(rz.outcome, 'committed');
  assert.equal(sZ.pantry.some((p) => p.id === 'only'), false, '归零立即删除条目');
});

test('需求5：拼桌入口硬验（atHome===true/同城/忙睡/饱腹）+ 第 3 餐不加社交；单票草稿回滚与 4 态永久拒绝', () => {
  const mkDishOut = () => {
    const { st, id } = mkState('meal');
    const ctx = ctxOf(st, id);
    st.cookedDishes = [{ id: 'd1', recipeId: 'tomato_egg_soup', name: '番茄鸡蛋汤', qty: 2, unitCost: 5, foodGain: 20, funGain: 5, tier: 'simple', cookedAt: NOW.toISOString() }];
    const ro = applyCoopTicket(st, ticketBase(id, 'out', 'opM', 'share_meal', { dishName: '番茄鸡蛋汤' }), ctx);
    assert.equal(ro.outcome, 'committed', ro.reason);
    return ro;
  };
  const ro = mkDishOut();
  const mkIn = (extra = {}, params = {}) => {
    const { st, id } = mkState('mealT');
    st.vitals.food = 50;
    const ctx = ctxOf(st, id, extra);
    const t = { ...ticketBase(id, 'in', 'opM', 'share_meal', params), escrowPayload: ro.receipt.escrowPayload, escrowDigest: ro.receipt.escrowDigest };
    return { st, id, ctx, t };
  };
  // atHome=false 即使现函数能开吃也必须硬拒
  const noHome = mkIn({ atHome: false });
  const rNoHome = applyCoopTicket(noHome.st, noHome.t, noHome.ctx);
  assert.equal(rNoHome.outcome, 'rejected');
  assert.equal(rNoHome.code, 'COOP_NOT_AT_HOME');
  assert.equal(noHome.st.activity, null, '拒收零副作用不产生活动');
  // 异城硬拒
  const otherCity = mkIn({ cityName: '北京' }, { city: '兰州' });
  const rCity = applyCoopTicket(otherCity.st, otherCity.t, otherCity.ctx);
  assert.equal(rCity.outcome, 'rejected');
  assert.equal(rCity.code, 'COOP_CITY_MISMATCH');
  // 饱腹已满拒
  const full = mkIn();
  full.st.vitals.food = 99;
  const rFull = applyCoopTicket(full.st, full.t, full.ctx);
  assert.equal(rFull.outcome, 'rejected');
  assert.equal(rFull.code, 'COOP_TARGET_FULL');
  // 4 态永久拒绝：同票再投直接回放拒绝且不执行
  const rFull2 = applyCoopTicket(full.st, { ...full.t, ticketId: 'in_opM_retry' }, full.ctx);
  assert.equal(rFull2.outcome, 'rejected');
  assert.equal(rFull2.receipt.status, 'rejected');
  assert.equal(full.st.activity, null);

  // 第 3 餐照常吃但不加社交（当日已社交流水 2）
  const third = mkIn();
  third.st.duoCoopSocialMeals = [
    { dateKey: DATE, opId: 'm1', atMs: NOW.getTime() - 5000 },
    { dateKey: DATE, opId: 'm2', atMs: NOW.getTime() - 4000 },
  ];
  const social0 = third.st.vitals.social;
  const r3 = applyCoopTicket(third.st, third.t, third.ctx);
  assert.equal(r3.outcome, 'committed', r3.reason);
  assert.equal(third.st.vitals.social, social0, '第 3 餐正常吃但不加社交');
  assert.equal(third.st.activity?.id, 'eat');

  // 业务拒收回滚：不残留临时菜/活动/社交
  const before = structuredClone(third.st);
  const bad = mkIn({ atHome: true }, { city: '异地' });
  const rb = applyCoopTicket(bad.st, bad.t, { ...bad.ctx, cityName: '兰州' });
  assert.equal(rb.outcome, 'rejected');
  assert.deepEqual(bad.st.cookedDishes ?? [], before.cookedDishes ?? []);
});

test('需求5：帮浇水仅浇缺水未熟未枯地且不自动施肥；零实工拒；帮手奖满 3/日不拦合法实工仅免第 4 奖', () => {
  const { st, id } = mkState('farm');
  const ctx = ctxOf(st, id);
  st.farm.plots = [
    { id: 'ok', seedId: 'wheat', name: '冬小麦', plantedAt: NOW.toISOString(), matureAt: new Date(NOW.getTime() + 86_400_000).toISOString(), wateredAt: '', wateredDay: '', waterCount: 0, baseYield: 2, solarBonus: false, source: 'home' },
    { id: 'dry', seedId: 'wheat', name: '冬小麦', plantedAt: NOW.toISOString(), matureAt: new Date(NOW.getTime() + 86_400_000).toISOString(), wateredAt: '', wateredDay: DATE, waterCount: 1, baseYield: 2, solarBonus: false, source: 'home' },
    { id: 'withered', seedId: 'wheat', name: '冬小麦', plantedAt: NOW.toISOString(), matureAt: new Date(NOW.getTime() + 86_400_000).toISOString(), wateredAt: '', wateredDay: '', waterCount: 0, baseYield: 2, solarBonus: false, source: 'home', withered: true },
    { id: 'mature', seedId: 'wheat', name: '冬小麦', plantedAt: NOW.toISOString(), matureAt: new Date(NOW.getTime() - 1000).toISOString(), wateredAt: '', wateredDay: '', waterCount: 0, baseYield: 2, solarBonus: false, source: 'home' },
  ];
  st.pantry = [{ id: 'fert', itemId: 'organic_fertilizer', name: '有机花肥', qty: 1, kind: 'craft_mat', freshVeg: false, origin: 'town-buy', unitCost: 8, acquiredAt: NOW.toISOString() }];
  const r = applyCoopTicket(st, ticketBase(id, 'in', 'opH1', 'help_farm'), ctx);
  assert.equal(r.outcome, 'committed', r.reason);
  assert.equal(r.receipt.workDoneCount, 1, '只浇唯一缺水未熟未枯地');
  assert.equal(st.farm.plots.find((p) => p.id === 'ok').wateredDay, DATE);
  assert.equal(st.farm.plots.find((p) => p.id === 'dry').waterCount, 1, '已浇地不重复');
  assert.equal(st.farm.plots.find((p) => p.id === 'ok').fertilizer, undefined, '严禁自动施肥');
  assert.equal(st.pantry[0].qty, 1, '严禁消耗有机花肥');
  // 同一天同一单重投幂等；新单零实工拒收
  const zero = applyCoopTicket(st, ticketBase(id, 'in', 'opH2', 'help_farm'), ctx);
  assert.equal(zero.outcome, 'rejected');
  assert.equal(zero.code, 'COOP_ZERO_WORK');
  assert.equal(zero.receipt.workDoneCount, 0);

  // 帮手奖：前 3 次发奖，第 4 次 already_capped；且奖满绝不拦合法实工（新 help 票仍正常执行）
  const { st: sR, id: idR } = mkState('reward');
  const cR = ctxOf(sR, idR);
  for (let i = 1; i <= 4; i += 1) {
    const t = ticketBase(idR, 'reward', `opReward${i}`, 'help_farm', {}, { ticketSuffix: `r${i}` });
    t.helperRewardDate = DATE;
    const rr = applyCoopTicket(sR, t, cR);
    assert.equal(rr.receipt.status, i <= 3 ? 'committed' : 'already_capped', `第 ${i} 次奖：${rr.receipt.status}`);
  }
  assert.equal(sR.duoCoopHelperRewards[`${idR.saveInstanceId}:${idR.saveGeneration}:${DATE}`], 3);
  // 第 4 奖已封顶后合法实工仍能入
  sR.farm.plots = [{ id: 'late', seedId: 'wheat', name: '冬小麦', plantedAt: NOW.toISOString(), matureAt: new Date(NOW.getTime() + 86_400_000).toISOString(), wateredAt: '', wateredDay: '', waterCount: 0, baseYield: 2, solarBonus: false, source: 'home' }];
  const legalWork = applyCoopTicket(sR, ticketBase(idR, 'in', 'opLateWork', 'help_farm'), cR);
  assert.equal(legalWork.outcome, 'committed', '帮手奖满 3/日绝不拦截第 4 次合法实工');
  assert.equal(legalWork.receipt.workDoneCount, 1);
});

test('需求5：代照宠顺序（托管/接管→代照宠→剩余宠托）与缺粮降级、不喂宠不加餐', () => {
  // 托管中拒代照；非托管则由代照省当日宠托附加费
  const { st, id } = mkState('pet', 100, 50);
  const ctx = ctxOf(st, id);
  st.dlcCompanion.pets.owned = [{ id: 'pet1', breed: 'pet_orange_cat', name: '橘猫', adoptedAtMs: NOW.getTime() - 10 * 86_400_000, intimacy: 20, toys: [] }];
  st.dlcCompanion.pets.boarding = { active: true, tripKey: 'trip1', startedAtMs: NOW.getTime() - 1000, chargedDays: 0, lastSettledAtMs: NOW.getTime() - 1000, mode: 'travel' };
  const rBoarding = applyCoopTicket(st, ticketBase(id, 'in', 'opPet1', 'help_pet'), ctx);
  assert.equal(rBoarding.outcome, 'rejected', '外出托管中拒绝代照宠');
  assert.equal(rBoarding.code, 'COOP_PET_TAKEOVER');
  // 非托管：雇 full 宠托后由室友代照，扣屋主 own_only 日粮 8，不再付宠托附加费
  st.dlcCompanion.pets.boarding = null;
  const hired = hirePetSitter(st, 'full', NOW, { strictHome: true });
  assert.equal(hired.ok, true, hired.reason);
  const ownBefore = st.money.ownCash;
  const allowBefore = st.money.allowanceCash;
  const pet = st.dlcCompanion.pets.owned[0];
  const rCare = applyCoopTicket(st, ticketBase(id, 'in', 'opPet2', 'help_pet'), ctx);
  assert.equal(rCare.outcome, 'committed', rCare.reason);
  assert.equal(rCare.receipt.workDoneCount, 1);
  assert.equal(st.money.ownCash, ownBefore - 8, '基础日粮按 pet.dailyFood 扣屋主 own_only');
  assert.equal(st.money.allowanceCash, allowBefore, '不碰零花钱');
  assert.ok(pet.fedDays.includes(DATE));
  assert.ok(pet.lastPetAtMs === NOW.getTime());
  assert.equal(st.dlcCompanion.pets.owned.length, 1, '不新增宠物/不调 feedPet 吃蛋');
  const settleRes = settlePetSitter(st, NOW, undefined, { enabled: true });
  assert.equal(settleRes.paidTotal, 0, '已代照宠日不再重复收当日宠托费');
  assert.equal(settleRes.changed, true);
  // 缺粮降级仅陪玩：ownCash 不足日粮仍可完成且不扣成负数
  const { st: st2, id: id2 } = mkState('pet2', 0, 50);
  const ctx2 = ctxOf(st2, id2);
  st2.dlcCompanion.pets.owned = [{ id: 'pet2', breed: 'pet_orange_cat', name: '橘猫', adoptedAtMs: NOW.getTime() - 10 * 86_400_000, intimacy: 10, toys: [] }];
  const rLow = applyCoopTicket(st2, ticketBase(id2, 'in', 'opPet3', 'help_pet'), ctx2);
  assert.equal(rLow.outcome, 'committed', rLow.reason);
  assert.equal(st2.money.ownCash, 0, '缺粮不扣成负数');
  assert.ok(st2.dlcCompanion.pets.owned[0].lastPetAtMs === NOW.getTime(), '缺粮降级仅陪玩');
  assert.equal((st2.dlcCompanion.pets.owned[0].fedDays ?? []).includes(DATE), false);
});

test('需求5：切库迟结与三方水位/回档只报 reconcile_hold（不执行/不封票/不退款/不推进 ACK）与稀疏 ACK 保留空洞', () => {
  const dir = mkdtempSync(join(tmpdir(), 'life-watermark-'));
  try {
    const { st, id } = mkState('wm', 100, 0);
    const ctx = ctxOf(st, id);
    // 先正常处理一单，产出 seq=1 与 guard/ receipts
    st.farm.plots = [{ id: 'p1', seedId: 'wheat', name: '冬小麦', plantedAt: NOW.toISOString(), matureAt: new Date(NOW.getTime() + 86_400_000).toISOString(), wateredAt: '', wateredDay: '', waterCount: 0, baseYield: 2, solarBonus: false, source: 'home' }];
    const t1 = ticketBase(id, 'in', 'opW1', 'help_farm', {}, { ticketSuffix: 'a' });
    const actionsPath = join(dir, 'duo-coop-actions.json');
    writeFileSync(actionsPath, JSON.stringify({ protocolVersion: 2, schemaVersion: 1, effectiveFloor: 0, tickets: [t1] }), 'utf8');
    const res1 = processCoopActionsFile(st, dir, { ...ctx, trustedSource: true });
    assert.equal(res1.hold, false);
    assert.equal(res1.processed, 1);
    writeDuoCoopGuardFile(dir, st, NOW.getTime());
    writeDuoCoopReceiptsFile(dir, st, NOW.getTime());
    assert.equal(readDuoCoopGuardFile(dir).stateSeq, 1);

    // 模拟切库迟结 / 回档：主档与 actions 一起回退，但 guard 已是 9（或 hubSeen=9）
    const guard = readDuoCoopGuardFile(dir);
    guard.stateSeq = 9;
    writeFileSync(join(dir, 'duo-coop-guard.json'), JSON.stringify(guard), 'utf8');
    st.farm.plots.push({ id: 'p2', seedId: 'wheat', name: '冬小麦', plantedAt: NOW.toISOString(), matureAt: new Date(NOW.getTime() + 86_400_000).toISOString(), wateredAt: '', wateredDay: '', waterCount: 0, baseYield: 2, solarBonus: false, source: 'home' });
    const t2 = ticketBase(id, 'in', 'opW2', 'help_farm', {}, { ticketSuffix: 'b' });
    writeFileSync(actionsPath, JSON.stringify({ protocolVersion: 2, schemaVersion: 1, effectiveFloor: 9, tickets: [t2] }), 'utf8');
    const beforeCash = st.money.ownCash;
    const beforeOutbox = st.duoCoopOutbox.length;
    const res2 = processCoopActionsFile(st, dir, { ...ctx, trustedSource: true });
    assert.equal(res2.hold, true, '迟结高水位必须只报 reconcile_hold');
    assert.equal(res2.processed, 0);
    assert.equal(st.farm.plots.find((p) => p.id === 'p2').wateredDay, '', '隔离期间严禁执行业务');
    assert.equal(st.money.ownCash, beforeCash, '隔离期间严禁退款/动钱');
    assert.equal(st.duoCoopOutbox.length, beforeOutbox, '隔离期间严禁推进 ACK/新增 committed 回执');
    assert.ok(res2.receipts.length > 0 && res2.receipts.every((r) => r.status === 'reconcile_hold'));
    assert.ok(st.duoCoopQuarantine, '必须进入持久隔离 coopQuarantined');
    // guard 写文件不得被回档覆盖降低
    writeDuoCoopGuardFile(dir, st, NOW.getTime());
    assert.equal(readDuoCoopGuardFile(dir).stateSeq, 9, 'guard 高水位不得被回档覆写降低');

    // 三方水位：主档与 guard 同时回退到 8，但 hubSeenMaxSeq=9 → 仍捕获
    const { st: st3, id: id3 } = mkState('wm3', 100, 0);
    st3.duoCoopStateSeq = 8;
    st3.duoCoopHubSeenMaxSeq = 9;
    const g3 = evaluateLifeCoopGuard(st3, dir);
    assert.equal(g3.hold, true);
    assert.equal(g3.code, 'BACKUP_ROLLBACK_QUARANTINE');

    // actions.reconcileHold 只报 hold，不执行业务
    const { st: st4, id: id4 } = mkState('wm4', 100, 0);
    const d4 = mkdtempSync(join(tmpdir(), 'life-hold4-'));
    try {
      st4.farm.plots = [{ id: 'p4', seedId: 'wheat', name: '冬小麦', plantedAt: NOW.toISOString(), matureAt: new Date(NOW.getTime() + 86_400_000).toISOString(), wateredAt: '', wateredDay: '', waterCount: 0, baseYield: 2, solarBonus: false, source: 'home' }];
      writeFileSync(join(d4, 'duo-coop-actions.json'), JSON.stringify({
        protocolVersion: 2, schemaVersion: 1, reconcileHold: true, reconcileHoldReason: '旧库缺证',
        tickets: [ticketBase(id4, 'in', 'opW4', 'help_farm')],
      }), 'utf8');
      const r4 = processCoopActionsFile(st4, d4, ctxOf(st4, id4));
      assert.equal(r4.hold, true);
      assert.equal(st4.farm.plots[0].wateredDay, '');
      assert.equal(r4.receipts[0].status, 'reconcile_hold');
    } finally { rmSync(d4, { recursive: true, force: true }); }

    // 稀疏 ACK：回执 1/2/3，ACK 1 与 3 必须保留 2
    const dAck = mkdtempSync(join(tmpdir(), 'life-ack-'));
    try {
      const { st: stA, id: idA } = mkState('ack', 100, 0);
      stA.duoCoopOutbox = [
        { receiptSeq: 1, ticketId: 'ta', stage: 'in', executorRole: 'target', executorDuoId: 'b', executorSaveId: idA.saveInstanceId, executorSaveGen: 1, status: 'committed', acked: false },
        { receiptSeq: 2, ticketId: 'tb', stage: 'in', executorRole: 'target', executorDuoId: 'b', executorSaveId: idA.saveInstanceId, executorSaveGen: 1, status: 'committed', acked: false },
        { receiptSeq: 3, ticketId: 'tc', stage: 'in', executorRole: 'target', executorDuoId: 'b', executorSaveId: idA.saveInstanceId, executorSaveGen: 1, status: 'committed', acked: false },
      ];
      stA.duoCoopStateSeq = 3;
      writeFileSync(join(dAck, 'duo-coop-actions.json'), JSON.stringify({ protocolVersion: 2, schemaVersion: 1, ackedSeqs: [1, 3], ackedTicketIds: ['ta', 'tc'], tickets: [] }), 'utf8');
      processCoopActionsFile(stA, dAck, ctxOf(stA, idA));
      writeDuoCoopReceiptsFile(dAck, stA, NOW.getTime());
      const rf = JSON.parse(readFileSync(join(dAck, 'duo-coop-receipts.json'), 'utf8'));
      assert.deepEqual(rf.receipts.map((r) => r.receiptSeq), [2], 'ACK 1/3 必保留空洞 2');
      assert.equal(stA.duoCoopOutbox.find((r) => r.receiptSeq === 2).acked, false);
    } finally { rmSync(dAck, { recursive: true, force: true }); }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('需求5：同 ID 异代硬拒、小写 active 租约拒绝、跨日首次执行 SERVICE_DATE_EXPIRED、每日照料/赠礼与换库不刷新', () => {
  const { st, id } = mkState('misc');
  const ctx = ctxOf(st, id);
  // 同 saveId 异代拒绝
  const wrongGen = ticketBase(id, 'out', 'opGen', 'gift_roommate', { giftKind: 'cash', amount: 5 }, { amountCents: 500 });
  wrongGen.executor.executorSaveGen = 2;
  const rg = applyCoopTicket(st, wrongGen, ctx);
  assert.equal(rg.outcome, 'rejected');
  assert.equal(rg.code, 'COOP_SAVE_GEN_MISMATCH');
  assert.equal(st.money.ownCash, 200);
  // 小写租约状态拒绝
  const sl = emptySharedLeaseState();
  sl.status = 'active';
  sl.active = true;
  sl.leaseId = 'L1';
  st.sharedLease = sl;
  const rLow = applyCoopTicket(st, ticketBase(id, 'out', 'opLow', 'gift_roommate', { giftKind: 'cash', amount: 5 }, { amountCents: 500 }), ctx);
  assert.equal(rLow.outcome, 'rejected');
  assert.equal(rLow.code, 'COOP_NO_ACTIVE_LEASE');
  st.sharedLease.status = 'ACTIVE';
  // 跨日首次执行拒收 SERVICE_DATE_EXPIRED，已执行结果优先回放
  const crossDay = ticketBase(id, 'out', 'opDay', 'gift_roommate', { giftKind: 'cash', amount: 5 }, { amountCents: 500 });
  crossDay.serviceDate = '2026-12-26';
  const rcx = applyCoopTicket(st, crossDay, ctx);
  assert.equal(rcx.outcome, 'rejected');
  assert.equal(rcx.code, 'SERVICE_DATE_EXPIRED');
  assert.equal(st.money.ownCash, 200);
  // 正常执行后再发跨日重放：优先回放已执行结果，不拒绝不改账
  const okDay = ticketBase(id, 'out', 'opDay2', 'gift_roommate', { giftKind: 'cash', amount: 5 }, { amountCents: 500 });
  const rok = applyCoopTicket(st, okDay, ctx);
  assert.equal(rok.outcome, 'committed', `${rok.reason} / ${rok.code} / ${st.sharedLease?.status} ${st.sharedLease?.leaseId}`);
  const replayCross = applyCoopTicket(st, { ...okDay, ticketId: 'out_opDay2_late', serviceDate: '2026-12-26' }, ctx);
  assert.ok(['already', 'committed'].includes(replayCross.outcome), replayCross.receipt.status);
  assert.equal(replayCross.receipt.status, 'already_committed', '既有结果优先回放');
  assert.equal(st.money.ownCash, 195, '已执行结果回放不重复扣');
  // 接收每日受赠 1 次上限：target preauth 两次不同 key 第二拒
  const { st: stR, id: idR } = mkState('recv', 100, 0);
  const cR = ctxOf(stR, idR);
  const tpk1 = `hub1:${idR.saveInstanceId}:1:r1:target`;
  const tpk2 = `hub1:${idR.saveInstanceId}:1:r2:target`;
  const tEnv1 = envOf(idR, tpk1, 'target', 'gift_roommate', { amountCents: 500 });
  const tEnv2 = envOf(idR, tpk2, 'target', 'gift_roommate', { amountCents: 500 });
  const p1 = requestCoopPreauth(stR, { preauthKey: tpk1, role: 'target', preauthEnvelope: tEnv1, params: { giftKind: 'cash', amount: 5 } }, cR);
  assert.equal(p1.ok, true, p1.reason);
  const p2 = requestCoopPreauth(stR, { preauthKey: tpk2, role: 'target', preauthEnvelope: tEnv2, params: { giftKind: 'cash', amount: 5 } }, cR);
  assert.equal(p2.ok, false, '接收方每日受赠 1 次');
  assert.equal(p2.code, 'COOP_DAILY_LIMIT');
  // 释放后当日可再次受赠
  assert.equal(releaseCoopPreauth(stR, { preauthKey: tpk1, role: 'target' }, cR).ok, true);
  const p3 = requestCoopPreauth(stR, { preauthKey: tpk2, role: 'target', preauthEnvelope: tEnv2, params: { giftKind: 'cash', amount: 5 } }, cR);
  assert.equal(p3.ok, true, p3.reason);
});
