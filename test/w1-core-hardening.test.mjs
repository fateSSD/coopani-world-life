import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { applyPlant, applyFertilizePlot } from '../src/farm.ts';
import { applyBuyAnimal } from '../src/ranch.ts';
import { adoptPet } from '../src/home-pets.ts';
import * as S from '../src/state.ts';
import { buildUiSnapshotV2 } from '../src/ui-v2.ts';
import { freshHomeDecor, computeHomePassiveBonuses, HOME_DECOR_CATALOG } from '../src/home-decor.ts';
import { appendGuardrailAudit } from '../src/curiosity-guardrails.ts';
import { validatePartnerPublicDecorSnapshot } from '../src/duo-lease.ts';
import { readDuoPublicClues } from '../src/curiosity-heartbeat.ts';

const NOW = new Date('2026-12-27T15:00:00+08:00');

function mkHost() {
  const deferred = [];
  const pushed = [];
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    store: {},
    drainPendingEvents: async () => [],
    pushEvent: async (e) => { pushed.push(e); return e; },
    pushDeferred: (item, opts) => { deferred.push({ item, opts }); },
  };
  return { host, deferred, pushed };
}

async function mkWorld(options = {}, dir = mkdtempSync(join(tmpdir(), 'w1-hard-'))) {
  const clockRef = { now: new Date(NOW.getTime()) };
  const { host, deferred, pushed } = mkHost();
  const world = new LifeWorld({
    cfg: {
      ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin',
      curiosityHeartbeatMode: 'active', curiosityDailyCap: 5,
      curiosityDailyBudgetUsd: 0.35, curiositySingleSpendCap: 30,
      curiosityDailySpendCap: 60, dlcEstateEnabled: true,
      dlcCareerAcademyEnabled: true, dlcCompanionEnabled: true,
      ...options,
    },
    dataDir: dir, botName: '测试鱼', now: () => clockRef.now,
  });
  await world.start(host);
  const tool = (name, args) => world.tools().find((t) => t.name === `life_${name}`).handler(args);
  const panel = (name, args, p = 'home') => world.panelInvoke(p, name, args);
  const money = (own = 5000, allow = 500) => Object.assign(world.state.money, { ownCash: own, allowanceCash: allow, cash: own + allow });
  const advance = async (minutes) => {
    clockRef.now = new Date(clockRef.now.getTime() + minutes * 60_000);
    await world.settleBeforeTool(clockRef.now);
  };
  const idle = async () => {
    money();
    world.state.vitals = { food: 82, energy: 88, clean: 82, fun: 52, social: 55 };
    world.state.job.lastAt = S.localDateKey(clockRef.now);
    world.state.wants = [{
      id: 'w-idle', what: '去河边画一幅冬日风景', scale: 'small', kind: 'thing',
      since: new Date(clockRef.now.getTime() - 36_000_000).toISOString(), note: '',
    }];
    await world.tick();
    const ev = deferred.filter((x) => x.item.type === 'life.curiosity').at(-1);
    assert.ok(ev?.item?.render?.(), '应能入队并渲染好奇心事件');
    world.onEventsSettled([{ type: ev.item.type, cursor: 42, meta: ev.item.meta }], 'delivered');
    clockRef.now = new Date(clockRef.now.getTime() + 120_000);
    assert.ok(world.isInCuriosityIdleWindow(clockRef.now), '应进入闲暇窗口');
    world.state.vitals.food = 35;
    money();
    world.state.wants = [];
    deferred.length = 0;
  };
  return { world, dir, clockRef, deferred, pushed, tool, panel, money, advance, idle };
}

function bucketSum(w) {
  return Object.values(w.state.curiositySpendBuckets ?? {}).reduce((s, v) => s + Number(v || 0), 0);
}

test('W1 盲审 P0-1：漏检自主入口在闲暇窗内按真实报价统一拦截（日限 0）', async () => {
  const env = await mkWorld({ curiosityDailySpendCap: 0 });
  const { world, tool, panel, money, idle, clockRef } = env;
  try {
    world.state.home.tier = 'villa';
    world.state.home.monthly = S.effectiveHomeMonthly('villa');
    await idle();
    const s = world.state;
    const n = clockRef.now;
    // 为农牧动作准备真实前置标的
    const p1 = applyPlant(s, 'scallion', n, undefined, { byUser: true }); assert.ok(p1.ok, p1.reason);
    const p2 = applyPlant(s, 'spinach', n, undefined, { byUser: true }); assert.ok(p2.ok, p2.reason);
    for (const plot of s.farm.plots) plot.wateredDay = '';
    const hen = applyBuyAnimal(s, 'hen', n, { byUser: true }); assert.ok(hen.ok, hen.reason);
    hen.pen.fedDay = '';
    hen.pen.sick = { kind: 'droopy', label: '精神打蔫', sinceAt: n.toISOString(), clinicFee: 18 };
    s.job.certs.push('厨师证');
    s.certExpiredPendingRenew = { ...(s.certExpiredPendingRenew ?? {}), 厨师证: { expiredAt: n.toISOString(), fee: 50 } };
    s.knowledge = 45;
    s.gear = [...(s.gear ?? []), 'calligraphy_desk'];
    s.skills.arts = 55;
    s.pantry = [{ id: 'p-yam', itemId: 'sweet_potato', name: '蜜薯红薯', qty: 2, kind: 'starch', freshVeg: true, origin: 'home-grown', unitCost: 3, acquiredAt: n.toISOString() }];
    // 贷款一笔，供主动还债入口验证
    S.applyBorrowLoan(s, { amount: 100, termDays: 7 }, n);
    money(5000, 500);
    const before = structuredClone(world.state.money);
    const checks = [];
    const call = async (label, fn) => {
      const res = await fn();
      const text = String(res?.text ?? res?.message ?? res?.reason ?? '');
      checks.push([label, res, text]);
    };
    await call('growth.learn', () => tool('growth', { kind: 'learn', what: '家常菜与火候班' }));
    await call('growth.renew', () => tool('growth', { kind: 'cert', action: 'renew', cert: '厨师证' }));
    await call('cook.respec', () => tool('cook', { action: 'specialize', mode: 'respec', category: '川菜,日料' }));
    await call('school.supply', () => tool('school', { action: 'buy_supply', itemId: 'book-craft-base' }));
    await call('career.tools', () => tool('career', { action: 'equip_tools', major: 'craft', tools: ['tool-craft-time-t1'] }));
    await call('hobby.comp', () => tool('hobby_act', { action: 'comp_enter', track: 'cooking' }));
    await call('estate.plant', () => tool('estate', { domain: 'farm', action: 'plant', seed: '种点小葱' }));
    await call('estate.fert', () => tool('estate', { domain: 'farm', action: 'fertilize', fertilizer: 'fert_compost' }));
    await call('estate.ranchFeed', () => tool('estate', { domain: 'ranch', action: 'feed' }));
    await call('estate.specialFeed', () => tool('estate', { domain: 'ranch', action: 'special_feed', feed_kind: 'feed_grain_mix' }));
    await call('estate.treat', () => tool('estate', { domain: 'ranch', action: 'treat' }));
    await call('estate.hire', () => tool('estate', { domain: 'farm', action: 'hire', helper_mode: 'care', prefer_neighbor: false }));
    await call('act.eat', () => tool('act', { kind: 'eat' }));
    await call('act.doctor', () => tool('act', { kind: 'see_doctor' }));
    await call('loan.repay', () => tool('finance', { action: 'repay', amount: 50 }));
    await call('panel.hireDlcStaff', () => panel('hireDlcStaff', { role: 'trip_caretaker' }, 'home'));
    await call('panel.plant', () => panel('plant', { seed: 'scallion' }, 'career'));
    await call('panel.ranchFeed', () => panel('ranchFeed', {}, 'career'));
    await call('panel.treatAnimal', () => panel('treatAnimal', {}, 'career'));
    await call('panel.hireHelper', () => panel('hireHelper', { mode: 'care', preferNeighbor: false }, 'career'));
    for (const [label, res, text] of checks) {
      assert.equal(res?.ok === false || /护栏|自有资金不足/.test(text), true, `${label} 应被拦截：${text}`);
      assert.match(text, /闲暇自主消费护栏拦截|自有资金不足/, `${label} 缺少护栏/资金阻断理由：${text}`);
    }
    assert.equal(world.state.money.ownCash, before.ownCash, '所有被拦入口不得实扣自有资金');
    assert.equal(world.state.money.allowanceCash, before.allowanceCash, '零花钱绝不能被触碰');
    assert.equal((world.state.dlcEstate?.staffContracts ?? []).length, 0, '被拦的临托签约不得产生新义务');
    assert.equal(Object.keys(world.state.duoCoopPreauths ?? {}).length, 0);
  } finally {
    await world.stop(); rmSync(env.dir, { recursive: true, force: true });
  }
});

test('W1 盲审 P0-2：大小写/别名/玩具/批量堆肥/鱼饵报价与实际消耗一致', async () => {
  // 大写特产 id
  {
    const env = await mkWorld({ curiosityDailySpendCap: 60 });
    try {
      env.world.state.home.tier = 'villa'; env.world.state.home.monthly = S.effectiveHomeMonthly('villa');
      await env.idle();
      env.money(400, 500);
      const r = await env.tool('buy', { action: 'buy_specialty', itemId: 'LZ_LILY_DRY' });
      assert.match(String(r.text), /买下了/, r.text);
      assert.equal(env.world.state.money.ownCash, 376);
      assert.equal(bucketSum(env.world), 2400);
    } finally { await env.world.stop(); rmSync(env.dir, { recursive: true, force: true }); }
  }
  // 种点小葱 + 一只母鸡 别名报价
  {
    const env = await mkWorld({ curiosityDailySpendCap: 60 });
    try {
      env.world.state.home.tier = 'villa'; env.world.state.home.monthly = S.effectiveHomeMonthly('villa');
      await env.idle(); env.money(400, 500);
      const r1 = await env.tool('estate', { domain: 'farm', action: 'plant', seed: '种点小葱' });
      assert.match(String(r1.text), /正在播种/, r1.text);
      await env.advance(7);
      assert.equal(env.world.state.money.ownCash, 395);
      assert.equal(bucketSum(env.world), 500);
      const r2 = await env.tool('estate', { domain: 'ranch', action: 'buy', animal: '一只母鸡' });
      assert.match(String(r2.text), /正在放养/, r2.text);
      await env.advance(9);
      assert.equal(env.world.state.money.ownCash, 370);
      assert.equal(bucketSum(env.world), 3000);
    } finally { await env.world.stop(); rmSync(env.dir, { recursive: true, force: true }); }
  }
  // 玩具别名 / 省略 toy：按真实价扣、按真实价记桶
  for (const [args, expectPrice] of [[{ action: 'buy_toy', toy: 'catnip' }, 30], [{ action: 'buy_toy' }, 25]]) {
    const env = await mkWorld({ curiosityDailySpendCap: 60 });
    try {
      env.world.state.home.tier = 'villa'; env.world.state.home.monthly = S.effectiveHomeMonthly('villa');
      await env.idle();
      const a = adoptPet(env.world.state, { breed: '橘猫', name: '小橘' }, env.clockRef.now, { strictHome: true });
      assert.ok(a.ok, a.reason);
      env.money(400, 500);
      const r = await env.tool('pet_manage', args);
      assert.equal(env.world.state.money.ownCash, 400 - expectPrice, String(r.text));
      assert.equal(bucketSum(env.world), expectPrice * 100);
    } finally { await env.world.stop(); rmSync(env.dir, { recursive: true, force: true }); }
  }
  // 两块地全体施堆肥：日限 10 启动前拒绝（真实报价 16 而非 8）
  {
    const env = await mkWorld({ curiosityDailySpendCap: 10 });
    try {
      env.world.state.home.tier = 'villa'; env.world.state.home.monthly = S.effectiveHomeMonthly('villa');
      await env.idle();
      const n = env.clockRef.now;
      assert.ok(applyPlant(env.world.state, 'scallion', n, undefined, { byUser: true }).ok);
      assert.ok(applyPlant(env.world.state, 'spinach', n, undefined, { byUser: true }).ok);
      env.money(400, 500);
      const r = await env.tool('estate', { domain: 'farm', action: 'fertilize', fertilizer: 'fert_compost' });
      assert.match(String(r.text), /护栏/, r.text);
      assert.equal(env.world.state.activity, null);
      assert.equal(env.world.state.money.ownCash, 400);
    } finally { await env.world.stop(); rmSync(env.dir, { recursive: true, force: true }); }
  }
  // 两块地全体施堆肥（cap60）：逐块实扣 16，原日桶恰好 1600
  {
    const env = await mkWorld({ curiosityDailySpendCap: 60 });
    try {
      env.world.state.home.tier = 'villa'; env.world.state.home.monthly = S.effectiveHomeMonthly('villa');
      await env.idle();
      const n = env.clockRef.now;
      assert.ok(applyPlant(env.world.state, 'scallion', n, undefined, { byUser: true }).ok);
      assert.ok(applyPlant(env.world.state, 'spinach', n, undefined, { byUser: true }).ok);
      env.money(400, 500);
      const r = await env.tool('estate', { domain: 'farm', action: 'fertilize', fertilizer: 'fert_compost' });
      assert.match(String(r.text), /正在施肥 2 块菜地/, r.text);
      await env.advance(11);
      assert.equal(env.world.state.money.ownCash, 384);
      assert.equal(bucketSum(env.world), 1600);
    } finally { await env.world.stop(); rmSync(env.dir, { recursive: true, force: true }); }
  }
  // 一份鱼饵喂两只鸡：实扣与入桶严格一致
  {
    const env = await mkWorld({ curiosityDailySpendCap: 60 });
    try {
      env.world.state.home.tier = 'villa'; env.world.state.home.monthly = S.effectiveHomeMonthly('villa');
      await env.idle();
      const n = env.clockRef.now;
      for (const _ of [0, 1]) {
        const a = applyBuyAnimal(env.world.state, 'hen', n, { byUser: true });
        assert.ok(a.ok, a.reason); a.pen.fedDay = '';
      }
      env.world.state.pantry = [{ id: 'bait', itemId: 'fish_bait', name: '鱼饵', qty: 1, kind: 'craft_mat', freshVeg: false, origin: 'town-buy', unitCost: 2, acquiredAt: n.toISOString() }];
      env.money(400, 500);
      const r = await env.tool('estate', { domain: 'ranch', action: 'feed' });
      assert.match(String(r.text), /正在喂食/, r.text);
      await env.advance(17);
      const paid = 400 - env.world.state.money.ownCash;
      assert.ok(paid > 0, '应真实扣饲料/鱼饵费用');
      assert.equal(bucketSum(env.world), Math.round(paid * 100), '报价预占与实际入桶必须一致');
    } finally { await env.world.stop(); rmSync(env.dir, { recursive: true, force: true }); }
  }
});

test('W1 盲审 P1：取消后原日桶额度恢复（备菜 store 取消 / 两块地播种取消）', async () => {
  // store 备菜取消：1 元/2 元油盐炭火退回钱包且日桶归零
  {
    const env = await mkWorld({ curiosityDailySpendCap: 60 });
    try {
      env.world.state.home.tier = 'villa'; env.world.state.home.monthly = S.effectiveHomeMonthly('villa');
      await env.idle();
      env.money(400, 500);
      env.world.state.pantry = [{ id: 'p-yam', itemId: 'sweet_potato', name: '蜜薯红薯', qty: 2, kind: 'starch', freshVeg: true, origin: 'home-grown', unitCost: 3, acquiredAt: env.clockRef.now.toISOString() }];
      const r = await env.tool('cook', { action: 'cook', recipe: '炭烤红薯', mode: 'store' });
      assert.match(String(r.text), /正在制作中/, r.text);
      env.world.state.pantry[0].qty; // 启动即占桶 100
      assert.equal(bucketSum(env.world), 100);
      await env.advance(1);
      const c = await env.tool('act', { kind: 'cancel' });
      assert.match(String(c.text), /原料与垫资 1 元已退还/, c.text);
      assert.equal(env.world.state.money.ownCash, 400);
      assert.equal(bucketSum(env.world), 0, '取消防备菜后日桶应恢复 0（不能留 100 分）');
    } finally { await env.world.stop(); rmSync(env.dir, { recursive: true, force: true }); }
  }
  // 2 块葱地排队取消：完成 0 块，不扣钱不占桶
  {
    const env = await mkWorld({ curiosityDailySpendCap: 60 });
    try {
      env.world.state.home.tier = 'villa'; env.world.state.home.monthly = S.effectiveHomeMonthly('villa');
      await env.idle();
      env.money(400, 500);
      const r = await env.tool('estate', { domain: 'farm', action: 'plant', seed: 'scallion', qty: 2 });
      assert.match(String(r.text), /正在播种 2 块菜地/, r.text);
      await env.advance(1);
      const c = await env.tool('act', { kind: 'cancel' });
      assert.match(String(c.text), /已照顾 0 块/, c.text);
      assert.equal(env.world.state.money.ownCash, 400);
      assert.equal(bucketSum(env.world), 0, '取消未完成的播种不得残留预占日桶 1000 分');
      assert.equal(env.world.state.curiositySpendReservations.filter((x) => x.status === 'active').length, 0);
    } finally { await env.world.stop(); rmSync(env.dir, { recursive: true, force: true }); }
  }
});

test('P0-2/P1 装饰原子快照、同槽共享胜出可见、清档换代、guard 写失败待修复', async () => {
  // 装饰快照严格校验：空身份/未来/超期全拒，24h 整仍有效
  const nowMs = NOW.getTime();
  const baseSnap = { items: [{ id: 'lr_sofa_fabric', room: 'living_room', slot: 'furniture' }], decorSampledAtMs: nowMs, sourceSaveId: 's1', sourceSaveGen: 1, leaseId: 'L1', sharingEnabled: true };
  assert.equal(validatePartnerPublicDecorSnapshot(baseSnap, { nowMs, leaseId: 'L1' }).valid, true);
  assert.equal(validatePartnerPublicDecorSnapshot({ ...baseSnap, decorSampledAtMs: nowMs - 86_400_000 }, { nowMs, leaseId: 'L1' }).valid, true);
  assert.equal(validatePartnerPublicDecorSnapshot({ ...baseSnap, decorSampledAtMs: nowMs - 86_400_001 }, { nowMs, leaseId: 'L1' }).valid, false);
  assert.equal(validatePartnerPublicDecorSnapshot({ ...baseSnap, decorSampledAtMs: nowMs + 1 }, { nowMs, leaseId: 'L1' }).valid, false);
  for (const mod of [{ leaseId: '' }, { sourceSaveId: '' }, { sourceSaveGen: 0 }, { sharingEnabled: false }]) {
    assert.equal(validatePartnerPublicDecorSnapshot({ ...baseSnap, ...mod }, { nowMs, leaseId: 'L1' }).valid, false, JSON.stringify(mod));
  }

  // 同槽共享胜出可在 UI 快照中与自有物件同时展示
  {
    const d = freshHomeDecor();
    d.ownedIds.push('lr_sofa_fabric', 'lr_cabinet_honor');
    d.placed['living_room.furniture'] = 'lr_sofa_fabric';
    d.sharedPublicItemIds = ['lr_cabinet_honor'];
    const ui = buildUiSnapshotV2({
      now: NOW, dataDir: 'x', townName: '兰州', streetName: '主街', homeTierLabel: '老屋',
      inTrip: false, journeyPhase: 'home', journeyCity: '', isSleeping: false,
      activeItemBuffs: [], effectivePassives: { decayRelief: 0, loadRelief: 0, knowledgeEfficiency: 0, craftQualityBonus: 0 },
      ownCash: 1000, allowanceCash: 0, totalCash: 1000, noticeBoard: [],
      homeDecor: d, homeDecorCatalog: HOME_DECOR_CATALOG, strictHome: true,
    });
    const living = ui.homeRooms.rooms.find((r) => r.id === 'living_room');
    const slot = living.slots.find((s) => s.slot === 'furniture');
    assert.equal(slot.itemId, 'lr_sofa_fabric', '自有沙发仍保留展示');
    assert.ok(Array.isArray(slot.sharedContributions) && slot.sharedContributions.some((c) => c.id === 'lr_cabinet_honor' && c.winsComfort), JSON.stringify(slot));
    assert.equal(slot.sharedWinsComfort, true);
    assert.ok(ui.homeRooms.sharedComfortItemIds?.includes('lr_cabinet_honor'));
  }

  // 生活档案清档：持久换代且重启沿用新档代，隔离旧代
  const dir = mkdtempSync(join(tmpdir(), 'w1-clear-'));
  let env1;
  try {
    env1 = await mkWorld({ curiosityDailySpendCap: 60 }, dir);
    const ident1 = await env1.world.panelInvoke('now', 'coop_identity');
    const storage = env1.world.webUi().storage.find((s) => s.key === 'life.state');
    storage.clear();
    const identAfter = await env1.world.panelInvoke('now', 'coop_identity');
    assert.notEqual(identAfter.saveGeneration, ident1.saveGeneration, '清档必须递增档代');
    const guardAfter = JSON.parse(readFileSync(join(dir, 'duo-coop-guard.json'), 'utf8'));
    const receiptsAfter = JSON.parse(readFileSync(join(dir, 'duo-coop-receipts.json'), 'utf8'));
    const pubAfter = JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8'));
    assert.equal(guardAfter.saveGeneration, identAfter.saveGeneration);
    assert.equal(receiptsAfter.saveGeneration, identAfter.saveGeneration);
    assert.equal(pubAfter.saveGeneration, identAfter.saveGeneration);
    await env1.world.stop();
    env1 = await mkWorld({ curiosityDailySpendCap: 60 }, dir);
    const identRestart = await env1.world.panelInvoke('now', 'coop_identity');
    assert.equal(identRestart.saveGeneration, identAfter.saveGeneration, '重启后沿用清档后的新档代');
    assert.equal(identRestart.saveInstanceId, identAfter.saveInstanceId);
  } finally {
    if (env1) await env1.world.stop();
    rmSync(dir, { recursive: true, force: true });
  }

  // guard 写失败：停止确认/广播，保留旧完整 guard，下一轮从主档重建
  const dir2 = mkdtempSync(join(tmpdir(), 'w1-guardfail-'));
  const env2 = await mkWorld({ curiosityDailySpendCap: 60 }, dir2);
  try {
    await env2.idle();
    const { world, clockRef } = env2;
    const id = await world.panelInvoke('now', 'coop_identity');
    const pk = `hub1:${id.saveInstanceId}:${id.saveGeneration}:gf:initiator`;
    world.state.sharedLease = {
      leaseId: 'L1', status: 'ACTIVE', active: true, stale: false,
      partnerId: 'duoB', partnerName: '小南', splitRatio: 0.5, myMonthlyShare: 0, myDailyRent: 0,
      fullMonthly: 0, homeTier: 'old', townName: '兰州', allowRentAdvance: false,
      updatedAtMs: clockRef.now.getTime(), appliedIds: ['lock:L1'], leaseReceipts: [],
      transferReceipts: [], rentShortfallRequests: [], lastReceiptWriteMs: 0,
    };
    const envP = {
      preauthKey: pk, role: 'initiator', originHubUuid: 'hub1', roomUuid: 'room1', roomGeneration: 1, leaseId: 'L1',
      initiatorDuoId: 'duoA', initiatorSaveId: id.saveInstanceId, initiatorSaveGen: id.saveGeneration,
      targetDuoId: 'duoB', targetSaveId: 'saveB', targetSaveGen: 1,
      actionType: 'gift_roommate', paramsHash: 'ph-gf', trustedAmountCents: 100, originDateKey: id.dateKey,
    };
    const ticket = {
      protocolVersion: 2, schemaVersion: 1, ticketId: 'psp_gf', stage: 'preauth_spend',
      originHubUuid: 'hub1', roomUuid: 'room1', roomGeneration: 1, leaseId: 'L1',
      actionType: 'gift_roommate', params: { giftKind: 'cash', amount: 1 }, paramsHash: 'ph-gf',
      serviceDate: id.dateKey, trustedAmountCents: 100,
      executor: { executorRole: 'initiator', executorDuoId: 'duoA', executorSaveId: id.saveInstanceId, executorSaveGen: id.saveGeneration },
      preauthKey: pk, preauthEnvelope: envP, createdAtMs: clockRef.now.getTime(),
    };
    writeFileSync(join(dir2, 'duo-coop-actions.json'), JSON.stringify({ protocolVersion: 2, schemaVersion: 1, hubMeta: {}, tickets: [ticket], ackedTicketIds: [], ackedSeqs: [], reconcileHold: false, effectiveFloor: 0 }));
    // 先写一份完整旧 guard
    writeFileSync(join(dir2, 'duo-coop-guard.json'), JSON.stringify({ protocolVersion: 2, schemaVersion: 1, saveInstanceId: id.saveInstanceId, saveGeneration: id.saveGeneration, stateSeq: 0, updatedAtMs: clockRef.now.getTime() }));
    const fs = await import('node:fs');
    const { syncBuiltinESMExports } = await import('node:module');
    const origRename = fs.default.renameSync;
    fs.default.renameSync = (from, to) => {
      if (String(to).endsWith('duo-coop-guard.json')) throw Object.assign(new Error('EIO'), { code: 'EIO' });
      return origRename(from, to);
    };
    syncBuiltinESMExports();
    let resFail;
    try { resFail = await world.pumpDuoCoop(clockRef.now); } finally { fs.default.renameSync = origRename; syncBuiltinESMExports(); }
    assert.equal(resFail.ok, false);
    assert.equal(resFail.hold, true);
    assert.equal(resFail.reason, 'GUARD_WRITE_FAILED');
    assert.equal(world.state.duoCoopGuardRepairPending, true);
    const oldGuard = JSON.parse(readFileSync(join(dir2, 'duo-coop-guard.json'), 'utf8'));
    assert.equal(oldGuard.stateSeq, 0, '写失败必须保留上一份完整 guard');
    if (existsSync(join(dir2, 'duo-coop-receipts.json'))) {
      const rcDuring = JSON.parse(readFileSync(join(dir2, 'duo-coop-receipts.json'), 'utf8'));
      assert.equal(rcDuring.receipts.length, 0, 'guard 写失败时不得发布新回执确认');
    }
    // 下一轮从已落主档重建 guard 再发布回执
    const resNext = await world.pumpDuoCoop(clockRef.now);
    assert.equal(resNext.ok, true, JSON.stringify(resNext));
    assert.equal(world.state.duoCoopGuardRepairPending, false);
    const guardNew = JSON.parse(readFileSync(join(dir2, 'duo-coop-guard.json'), 'utf8'));
    assert.equal(guardNew.stateSeq, world.state.duoCoopStateSeq);
    const rcNew = JSON.parse(readFileSync(join(dir2, 'duo-coop-receipts.json'), 'utf8'));
    assert.ok(rcNew.receipts.length >= 1, '重建 guard 后才发布回执');
  } finally {
    await env2.world.stop(); rmSync(dir2, { recursive: true, force: true });
  }
});

test('P0-5/P2/P1：协作动态零间接互醒；长便签 ID 不截断/缺身份不生成线索；审计轮转失败可见', async () => {
  // 零间接互醒：duo-public 仅有 pendingCoopOps 时不得触发 life.curiosity
  const dir = mkdtempSync(join(tmpdir(), 'w1-wake-'));
  const env = await mkWorld({ curiosityDailySpendCap: 60 }, dir);
  try {
    const { world, clockRef, deferred } = env;
    for (const k of ['food', 'energy', 'clean', 'fun', 'social']) world.state.vitals[k] = 90;
    world.state.wants = []; world.state.watches = []; world.state.pending = [];
    world.state.skills = { cooking: 1, farming: 1, ranching: 1, craft: 1, writing: 1, music: 1, art: 1, photo: 1, social: 1, fitness: 1 };
    world.state.job.lastAt = S.localDateKey(clockRef.now);
    world.state.curiosityHeartbeat = { dayKey: S.localDateKey(clockRef.now), deliveredToday: 0, shadowHitsToday: 0, filteredToday: 0, topicCooldowns: {} };
    const pub = {
      protocolVersion: 2, schemaVersion: 1, updatedAtMs: clockRef.now.getTime(), mode: 'local',
      selfPetId: 'self', partnerPetId: 'other', roomUuid: 'r1', roomGeneration: 1,
      unreadFridgeNotes: [], partnerSick: null,
      digests: { latestDigestId: 0, pendingSecondCount: 0, items: [] },
      pendingCoopOps: [{ opId: 'op1', actionType: 'gift_roommate', state: 'OUT_PENDING', role: 'initiator' }],
    };
    writeFileSync(join(dir, 'duo-public.json'), JSON.stringify(pub));
    world.cfg.curiosityHeartbeatMode = 'active';
    world.state.vitals.fun = 52; // 让基础分更接近门槛以验证线索权重 0
    const beforeInteraction = world.lastToolInteractionMs;
    await world.tick();
    clockRef.now = new Date(clockRef.now.getTime() + 11 * 60_000);
    await world.tick();
    const evs = deferred.filter((x) => x.item.type === 'life.curiosity');
    assert.equal(evs.length, 0, '仅 pendingCoopOps 不得排队/渲染好奇心事件');
    assert.equal(world.lastToolInteractionMs, beforeInteraction, '后台轮询不得刷新互动时刻');
    assert.notEqual(world.state.curiosityHeartbeat.lastEval?.decision, 'active_queued');
  } finally { await env.world.stop(); rmSync(dir, { recursive: true, force: true }); }

  // 线索：同前缀超长 noteId 不撞键；缺房间/代次/伙伴不生成线索
  const cdir = mkdtempSync(join(tmpdir(), 'w1-clue-'));
  try {
    const note = (noteId, exp) => ({ noteId, targetPetId: 'self', eligible: true, authorKind: 'human', createdAtMs: NOW.getTime() - 1000, expiresAtMs: exp });
    writeFileSync(join(cdir, 'duo-public.json'), JSON.stringify({
      protocolVersion: 2, schemaVersion: 1, updatedAtMs: NOW.getTime(), mode: 'local', selfPetId: 'self', partnerPetId: 'other',
      roomUuid: 'r1', roomGeneration: 1,
      unreadFridgeNotes: [note('x'.repeat(120) + 'A', NOW.getTime() + 60000), note('x'.repeat(120) + 'B', NOW.getTime() + 60000)],
      partnerSick: null, digests: { latestDigestId: 0, pendingSecondCount: 0, items: [] }, pendingCoopOps: [],
    }));
    const clues = readDuoPublicClues(cdir, NOW.getTime());
    assert.equal(clues.length, 2);
    assert.notEqual(clues[0].topicKey, clues[1].topicKey, '超长 noteId 必须全值参与哈希，不得截断撞键');
    writeFileSync(join(cdir, 'duo-public.json'), JSON.stringify({
      protocolVersion: 2, schemaVersion: 1, updatedAtMs: NOW.getTime(), mode: 'local', selfPetId: 'self', partnerPetId: '',
      unreadFridgeNotes: [note('n1', NOW.getTime() + 60000)], partnerSick: { isSick: true, sickEpisodeId: 'cold@1' },
      digests: { latestDigestId: 0, pendingSecondCount: 1, items: [] }, pendingCoopOps: [],
    }));
    assert.equal(readDuoPublicClues(cdir, NOW.getTime()).length, 0, '缺伙伴/房间身份不得生成可投递线索');
  } finally { rmSync(cdir, { recursive: true, force: true }); }

  // 审计轮转：.1/.2 为目录导致轮转失败时必须返回失败，且不得把主日志写超 128 KiB
  const bdir = mkdtempSync(join(tmpdir(), 'w1-audit-'));
  try {
    const bad = join(bdir, 'life-guardrail-audit.jsonl');
    writeFileSync(bad, 'x'.repeat(131071));
    mkdirSync(bad + '.1'); mkdirSync(bad + '.2');
    const r = appendGuardrailAudit(bdir, { kind: 'test' });
    assert.equal(r.ok, false);
    assert.ok(statSync(bad).size <= 131072, `轮转失败不得继续追加超限：${statSync(bad).size}`);
  } finally { rmSync(bdir, { recursive: true, force: true }); }
});
