/**
 * W1 返修回归（在途支出/成交后拒交货/跨端延迟预授权/退款冲桶/重叠槽/新签契约）：
 * 覆盖 55/56 生存底线、预占/已扣口径、市场首次绑定、延迟预授权按可信发起时点、拒绝退款原桶冲正一次、
 * 新签宠托/帮手承诺校验、邻里委托前置护栏与重叠槽整方有解。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import {
  checkCuriositySpendGate,
  reserveCuriositySpend,
  consumeCuriosityReservationCents,
  releaseCuriosityReservation,
  recordCuriositySpendOp,
  refundCuriositySpendOp,
  normalizeCuriositySpendState,
} from '../src/curiosity-guardrails.ts';
import { RECIPES, WORKBENCH_RECIPES, evaluateRecipe, evaluateWorkbenchRecipe, applyCookRecipe, applyWorkbenchCraft } from '../src/recipes.ts';
import { freshState, normalize } from '../src/state.ts';
import { adoptPet, settlePetSitter } from '../src/home-pets.ts';
import { applyPlant } from '../src/farm.ts';
import { settleDlcEstateDaily } from '../src/estate-farming.ts';
import { normWhale } from '../src/whale.ts';
import { normPartyState } from '../src/party.ts';

const NOW = new Date('2026-12-27T15:00:00+08:00');

function mkHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    store: {},
    drainPendingEvents: async () => [],
    pushEvent: async (e) => e,
    pushDeferred: () => 1,
  };
}

async function mkWorld(cfgExtra = {}, dir = mkdtempSync(join(tmpdir(), 'w1-inflight-'))) {
  const clockRef = { now: new Date(NOW.getTime()) };
  const world = new LifeWorld({
    cfg: {
      ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin',
      curiosityHeartbeatMode: 'active', curiosityDailyCap: 5,
      curiosityDailyBudgetUsd: 0.35, curiositySingleSpendCap: 30,
      curiosityDailySpendCap: 60, dlcEstateEnabled: true,
      dlcCareerAcademyEnabled: true, dlcCompanionEnabled: true,
      ...cfgExtra,
    },
    dataDir: dir, botName: '测试鱼', now: () => clockRef.now, rnd: () => 0.5,
  });
  await world.start(mkHost());
  const call = (name, args = {}) => world.tools().find((t) => t.name === `life_${name}`).handler(args);
  const panel = (name, args = {}, p = 'home') => world.panelInvoke(p, name, args);
  const money = (own = 400, allow = 500) => Object.assign(world.state.money, { ownCash: own, allowanceCash: allow, cash: own + allow });
  const enterIdle = (at = clockRef.now) => {
    const t = at.getTime() - 1000;
    world.state.curiosityHeartbeat = {
      dayKey: '2026-12-27', deliveredToday: 1, shadowHitsToday: 0, filteredToday: 0, topicCooldowns: {},
      lastDeliveredAtMs: t, idleTurnStartedAtMs: t,
    };
    world.curiosityIdleTurnActive = true;
    world.curiosityIdleTurnStartedMs = t;
    world.lastHumanSessionMs = 0;
    world.recentConversation = [];
  };
  const cleanup = async () => { await world.stop(); rmSync(dir, { recursive: true, force: true }); };
  return { world, clockRef, call, panel, money, enterIdle, cleanup };
}

test('护栏口径：未实扣预占计入 15%/留50 可用额度（55 拒 5、56 允 5 到 50），已实扣钱包的预占不二次扣减', () => {
  const base = () => ({ curiositySpendBuckets: {}, curiositySpendReservations: [] });
  {
    const s = base();
    reserveCuriositySpend(s, { reservationId: 'cook', dateKey: '2026-12-27', amountCents: 100, nowMs: 1 });
    const r55 = checkCuriositySpendGate({ state: s, ownCash: 55, amountYuan: 5, dateKey: '2026-12-27', singleSpendCap: 30 });
    assert.equal(r55.allowed, false, '55 元时有 1 元未实扣预占：可用自有资金只有 54，5 元会跌破 50 底线必须拒');
    const ok55 = checkCuriositySpendGate({ state: s, ownCash: 55, amountYuan: 4, dateKey: '2026-12-27', singleSpendCap: 30 });
    assert.equal(ok55.allowed, true, '55 元最多只允 ≤4');
    const r56 = checkCuriositySpendGate({ state: s, ownCash: 56, amountYuan: 5, dateKey: '2026-12-27', singleSpendCap: 30 });
    assert.equal(r56.allowed, true, '56 元减 1 元预占后恰可花 5，最终到 50 合法边界');
  }
  {
    const s = base();
    reserveCuriositySpend(s, { reservationId: 'buy', dateKey: '2026-12-27', amountCents: 1800, nowMs: 1, walletDebited: true });
    // 钱包已先扣 18，own=382 已是扣后余额；不能再把在途 18 从 382 里二次扣掉
    const ok = checkCuriositySpendGate({ state: s, ownCash: 382, amountYuan: 8, dateKey: '2026-12-27', singleSpendCap: 30 });
    assert.equal(ok.allowed, true, 'own 口径不二次扣减已实扣预占');
    // 但日限在途 18 仍占用：cap20 只剩 2，不能再花 8
    const blocked = checkCuriositySpendGate({ state: s, ownCash: 382, amountYuan: 8, dateKey: '2026-12-27', singleSpendCap: 30, dailySpendCap: 20 });
    assert.equal(blocked.allowed, false, '日限必须计入在途 18');
    assert.equal(blocked.dailyReservedCents, 1800);
  }
  // 预占未实际扣除的释放不污染日桶；消耗只记原日一次
  {
    const s = base();
    reserveCuriositySpend(s, { reservationId: 'r', dateKey: '2026-12-27', amountCents: 1000, nowMs: 1 });
    releaseCuriosityReservation(s, 'r', 2);
    assert.deepEqual(s.curiositySpendBuckets, {}, '释放未消费预占不得写桶');
    reserveCuriositySpend(s, { reservationId: 'r2', dateKey: '2026-12-27', amountCents: 500, nowMs: 1 });
    assert.equal(consumeCuriosityReservationCents(s, 'r2', 300, 3), 300);
    assert.deepEqual(s.curiositySpendBuckets, { '2026-12-27': 300 });
  }
  // 冲正凭据：只按本单原日实际入桶金额幂等冲正一次，不冲无关消费
  {
    const s = { curiositySpendBuckets: { '2026-12-27': 3500, '2026-12-26': 900 }, curiositySpendReservations: [] };
    recordCuriositySpendOp(s, 'opA', '2026-12-27', 2800, 1);
    assert.equal(refundCuriositySpendOp(s, 'opA'), 2800);
    assert.equal(refundCuriositySpendOp(s, 'opA'), 0, '二次调用不得再冲');
    assert.deepEqual(s.curiositySpendBuckets, { '2026-12-27': 700, '2026-12-26': 900 });
    normalizeCuriositySpendState(s);
    assert.equal(s.curiositySpendOps.opA.reversed, true, '冲正标记随状态持久化');
  }
});

test('重叠槽选料：固定菠菜+灵活菠菜/萝卜指定普通整方有解且正反序一致（下厨与工坊），无解仍零扣', () => {
  for (const wb of [false, true]) {
    const [a, b] = wb ? ['silk_cocoon', 'wool'] : ['spinach', 'radish'];
    const base = wb ? WORKBENCH_RECIPES.find((x) => x.id === 'wb_art_silk_fan') : RECIPES.find((x) => x.name === '炭烤红薯');
    const mkState = () => {
      const s = freshState(NOW);
      Object.assign(s.money, { ownCash: 400, allowanceCash: 500, cash: 900 });
      s.vitals = { food: 39, energy: 92, clean: 82, fun: 52, social: 55 };
      s.job.lastAt = '2026-12-27';
      s.skills.arts = 55;
      s.gear.push('calligraphy_desk');
      return s;
    };
    for (const rev of [false, true]) {
      for (const kind of ['quality', 'dup', 'missing']) {
        const ing = [{ label: '固定', anyOf: [a], qty: 1 }, { label: '灵活', anyOf: [a, b], qty: 1 }];
        if (rev) ing.reverse();
        const def = { ...base, ingredients: ing };
        const s = mkState();
        const q = (itemId) => ({ id: `p-${itemId}`, itemId, name: itemId, qty: 1, kind: 'veg', freshVeg: true, origin: wb ? 'ranch' : 'home-grown', unitCost: 3, acquiredAt: NOW.toISOString(), quality: 'common', qualityLabel: '普通' });
        s.pantry = kind === 'quality' ? [q(a), q(b)] : [q(a)];
        const choices = kind === 'quality' ? { 灵活: '普通' } : kind === 'dup' ? { 固定: '普通', 灵活: '普通' } : undefined;
        const out = wb
          ? applyWorkbenchCraft(s, def.id, 'store', NOW, { ingredientChoices: choices, roll: 0.5, customWorkbench: [def], strictHome: true })
          : applyCookRecipe(s, def.name, 'store', NOW, { ingredientChoices: choices, roll: 0.5, customRecipes: [def], strictHome: true });
        if (kind === 'quality') {
          assert.equal(out.ok, true, `${wb ? '工坊' : '下厨'} rev=${rev} 指定灵活槽普通应整方有解：${out.reason}`);
          assert.equal(s.pantry.reduce((n, p) => n + p.qty, 0), 0, '固定槽与灵活槽两份库存均应被消耗');
          assert.ok(Array.isArray(out.usedSources) && out.usedSources.length >= 2, '用料应分别来自两个槽位');
        } else {
          assert.equal(out.ok, false, `${wb ? '工坊' : '下厨'} rev=${rev} ${kind} 无解应零扣`);
          assert.equal(s.pantry[0].qty, 1);
          assert.equal(s.money.ownCash, 400);
        }
      }
    }
  }
});

test('新签付费承诺：日限 0 时停雇后再签宠托/农场帮手（工具与面板）被拦，无新合同次日不扣 12；手动与如实付记账保持', async () => {
  // 宠托 · cap0 停雇再签（工具）被拦
  {
    const f = await mkWorld({ curiosityDailySpendCap: 0 });
    try {
      adoptPet(f.world.state, { breed: '橘猫', name: '小橘' }, f.clockRef.now, { strictHome: true });
      f.money(400);
      await f.call('pet_manage', { action: 'hire_sitter', plan: 'full' });
      assert.equal(f.world.state.dlcCompanion?.pets?.sitter?.mode, 'full', '非空闲窗手动签约放行');
      await f.call('pet_manage', { action: 'unhire_sitter' });
      f.money(400);
      f.enterIdle();
      const blocked = await f.call('pet_manage', { action: 'hire_sitter', plan: 'full' });
      assert.match(blocked.text, /护栏拦截/);
      assert.equal(f.world.state.dlcCompanion?.pets?.sitter?.mode, 'off', '被拦不得建立新宠托合同');
      assert.equal(f.world.state.money.ownCash, 400);
      assert.deepEqual(f.world.state.curiositySpendBuckets ?? {}, {});
      const next = new Date(f.clockRef.now.getTime() + 86_400_000);
      const due = settlePetSitter(f.world.state, next, null, { enabled: true });
      assert.equal(due.paidTotal, 0, '被拦新签次日不扣 12');
      // 面板入口同样拦住
      const panelBlocked = await f.panel('hirePetSitter', { plan: 'full' });
      assert.equal(panelBlocked.ok, false);
      assert.match(panelBlocked.reason ?? '', /护栏拦截/);
      assert.equal(f.world.state.dlcCompanion?.pets?.sitter?.mode, 'off');
    } finally { await f.cleanup(); }
  }
  // 宠托 · 当日已喂的新签：cap60 允许，但日桶只记今天真实实付 4 元（不把未实付记成已付）；次日按一次 12 扣
  {
    const f = await mkWorld({ curiosityDailySpendCap: 60 });
    try {
      adoptPet(f.world.state, { breed: '橘猫', name: '小橘' }, f.clockRef.now, { strictHome: true });
      f.money(400);
      await f.call('pet_manage', { action: 'feed' });
      f.money(400);
      f.enterIdle();
      const ok = await f.panel('hirePetSitter', { plan: 'full' });
      assert.equal(ok.ok, true, JSON.stringify(ok));
      assert.equal(f.world.state.money.ownCash, 396, '今日已喂只补陪玩 4 元');
      assert.deepEqual(f.world.state.curiositySpendBuckets ?? {}, { '2026-12-27': 400 }, '日桶只记实际支付 4 元');
      const next = new Date(f.clockRef.now.getTime() + 86_400_000);
      const due1 = settlePetSitter(f.world.state, next, null, { enabled: true });
      const due2 = settlePetSitter(f.world.state, next, null, { enabled: true });
      assert.equal(due1.paidTotal, 12, '旧约履行次日正常扣 12 一次');
      assert.equal(due2.paidTotal, 0, '不重复扣');
      assert.equal(f.world.state.money.ownCash, 384);
    } finally { await f.cleanup(); }
  }
  // 农场帮手 · cap0 停雇再签被拦；手动放行；cap60 无活新签授权按日薪验证但未实付不写桶
  {
    const f = await mkWorld({ curiosityDailySpendCap: 0 });
    try {
      f.money(400);
      const manual = await f.call('estate', { domain: 'farm', action: 'hire', helper_mode: 'care', prefer_neighbor: false });
      assert.match(manual.text, /聘请|帮|雇/);
      assert.equal(f.world.state.farmHelper.mode, 'care', '手动窗口签约放行');
      await f.call('estate', { domain: 'farm', action: 'unhire' });
      f.money(400);
      f.enterIdle();
      const blocked = await f.call('estate', { domain: 'farm', action: 'hire', helper_mode: 'care', prefer_neighbor: false });
      assert.match(blocked.text, /护栏拦截/);
      assert.equal(f.world.state.farmHelper.mode, 'off');
      assert.deepEqual(f.world.state.curiositySpendBuckets ?? {}, {});
      const panelBlocked = await f.panel('hireHelper', { mode: 'care', preferNeighbor: false }, 'market');
      assert.equal(panelBlocked.ok, false);
      assert.equal(f.world.state.farmHelper.mode, 'off');
    } finally { await f.cleanup(); }
  }
  {
    const f = await mkWorld({ curiosityDailySpendCap: 60 });
    try {
      f.money(400);
      f.enterIdle();
      const ok = await f.call('estate', { domain: 'farm', action: 'hire', helper_mode: 'care', prefer_neighbor: false });
      assert.match(ok.text, /已聘请|帮手/);
      assert.equal(f.world.state.farmHelper.mode, 'care');
      assert.equal(f.world.state.money.ownCash, 400, '今日无活 0 元');
      assert.deepEqual(f.world.state.curiositySpendBuckets ?? {}, {}, '未实付不记已付桶');
    } finally { await f.cleanup(); }
  }
});

test('邻里委托/优先街坊新义务前置护栏：日限 0 与自有 52 均零请求零扣，无委托单；面板 postErrand 同口径', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => { fetchCalls += 1; throw new Error('不应发出任何网络请求'); };
  try {
    for (const [cap, own] of [[0, 400], [60, 52]]) {
      const f = await mkWorld({ curiosityDailySpendCap: cap, hubUrl: 'https://hub.invalid', hubTownId: 'beijing' });
      try {
        f.world.state.home.tier = 'old';
        f.money(own);
        const plot = applyPlant(f.world.state, 'scallion', f.clockRef.now, undefined, { byUser: true });
        assert.equal(plot.ok, true);
        plot.plot.wateredDay = '';
        f.world.saveDeliveredState();
        f.enterIdle();
        f.money(own);
        const before = fetchCalls;
        const r = await f.call('estate', { domain: 'farm', action: 'post_errand', helper_mode: 'care' });
        assert.match(r.text, /护栏拦截/, `cap=${cap} own=${own} 应在发请求前被拦：${r.text}`);
        assert.equal(fetchCalls, before, '零网络请求');
        assert.equal(f.world.state.money.ownCash, own, '零扣款');
        assert.equal(f.world.state.farmHelper.pendingErrand, null, '不得建待办');
        assert.deepEqual(f.world.state.curiositySpendBuckets ?? {}, {}, '不得写桶');
        const p = await f.panel('postErrand', { mode: 'care' }, 'market');
        assert.equal(p.ok, false);
        assert.match(p.reason ?? '', /护栏拦截/);
        assert.equal(fetchCalls, before, '面板转发同样零请求');
        assert.equal(f.world.state.farmHelper.pendingErrand, null);
        assert.equal(f.world.state.money.ownCash, own);
        // 优先街坊 hire 同走实际委托费 6 的护栏，cap0 不得先建帮手/发单
        if (cap === 0) {
          const h = await f.call('estate', { domain: 'farm', action: 'hire', helper_mode: 'care', prefer_neighbor: true });
          assert.match(h.text, /护栏拦截/);
          assert.equal(f.world.state.farmHelper.mode, 'off');
          assert.equal(f.world.state.farmHelper.pendingErrand, null);
          assert.equal(f.world.state.money.ownCash, own);
          assert.equal(fetchCalls, before);
        }
      } finally { await f.cleanup(); }
    }
  } finally { globalThis.fetch = originalFetch; }
});

test('延迟/在途跨端预授权：按可信发起时点与持久化空闲回合事实裁定，延迟/接管/重启超限均零扣，真人先接管与刚好 60 额度放行', async () => {
  const T = NOW.getTime();
  const mkDelayed = async (hbPatch = {}, own = 3000, spent = 4000) => {
    const f = await mkWorld({ curiosityDailySpendCap: 60, curiositySingleSpendCap: 30 });
    const s = f.world.state;
    Object.assign(s.money, { ownCash: own, allowanceCash: 123, cash: own + 123 });
    s.curiositySpendBuckets = { '2026-12-27': spent };
    s.curiosityHeartbeat = {
      dayKey: '2026-12-27', deliveredToday: 1, shadowHitsToday: 0, filteredToday: 0, topicCooldowns: {},
      lastDeliveredAtMs: T, idleTurnStartedAtMs: T, ...hbPatch,
    };
    return f;
  };
  // 延迟 16 分钟：处理时窗口已过期，但发起时点处于空闲回合内且超日限（40+28>60）→ 必须拒
  {
    const f = await mkDelayed();
    try {
      f.clockRef.now = new Date(T + 16 * 60_000);
      const r = f.world.authorizeAutonomousSpend(28, T + 1000, 'coop_preauth:care_sick', 'op-delay');
      assert.equal(r.ok, false);
      assert.equal(r.code, 'CURIOSITY_GUARD_BLOCKED');
      assert.equal(f.world.state.money.ownCash, 3000);
      assert.deepEqual(f.world.state.curiositySpendBuckets, { '2026-12-27': 4000 });
      assert.deepEqual(f.world.state.curiositySpendReservations ?? [], []);
    } finally { await f.cleanup(); }
  }
  // 发起后真人接管：即使额度可能够也必须按可信来源拒，不得当真人放行或预占
  {
    const f = await mkDelayed({ lastHumanAtMs: T + 2000 }, 3000, 1000);
    try {
      f.clockRef.now = new Date(T + 3000);
      const r = f.world.authorizeAutonomousSpend(28, T + 1000, 'coop_preauth:care_sick', 'op-takeover');
      assert.equal(r.ok, false);
      assert.equal(r.code, 'COOP_UNTRUSTED_SOURCE');
      assert.equal(f.world.state.money.ownCash, 3000);
      assert.deepEqual(f.world.state.curiositySpendBuckets, { '2026-12-27': 1000 });
      assert.deepEqual(f.world.state.curiositySpendReservations ?? [], []);
    } finally { await f.cleanup(); }
  }
  // 预占前重启：新实例无内存回合状态，但持久化空闲回合事实仍在 → 超限照拒
  {
    const f = await mkDelayed({}, 3000, 4000);
    try {
      const persisted = normalize(JSON.parse(JSON.stringify(f.world.state)), new Date(T + 3000));
      const f2 = await mkWorld({ curiosityDailySpendCap: 60, curiositySingleSpendCap: 30 });
      try {
        f2.world.state = persisted;
        f2.clockRef.now = new Date(T + 3000);
        assert.equal(f2.world.curiosityIdleTurnActive, false, '重启后无内存回合状态');
        const r = f2.world.authorizeAutonomousSpend(28, T + 1000, 'coop_preauth:care_sick', 'op-restart');
        assert.equal(r.ok, false);
        assert.equal(r.code, 'CURIOSITY_GUARD_BLOCKED');
        assert.equal(f2.world.state.money.ownCash, 3000);
        assert.deepEqual(f2.world.state.curiositySpendBuckets, { '2026-12-27': 4000 });
        assert.deepEqual(f2.world.state.curiositySpendReservations ?? [], []);
      } finally { await f2.cleanup(); }
    } finally { await f.cleanup(); }
  }
  // 真人先接管再发起：非自主（真人操作）放行且不写桶
  {
    const f = await mkDelayed({ lastHumanAtMs: T + 500 }, 3000, 4000);
    try {
      f.clockRef.now = new Date(T + 3000);
      const r = f.world.authorizeAutonomousSpend(28, T + 1000, 'coop_preauth:care_sick', 'op-human-first');
      assert.equal(r.ok, true);
      assert.equal(r.idle, false);
      assert.equal(f.world.state.money.ownCash, 3000);
      assert.deepEqual(f.world.state.curiositySpendBuckets, { '2026-12-27': 4000 });
    } finally { await f.cleanup(); }
  }
  // 允许额度正好 60 的边界：已花 32 + 28 = 60 应放行并按原日预占；先合法预占后接管仍按原日扣一次
  {
    const f = await mkDelayed({}, 3000, 3200);
    try {
      f.clockRef.now = new Date(T + 1000);
      const r = f.world.authorizeAutonomousSpend(28, T + 1000, 'coop_preauth:care_sick', 'op-exact60');
      assert.equal(r.ok, true);
      assert.equal(r.idle, true);
      assert.equal(r.dateKey, '2026-12-27');
      assert.equal(r.amountCents, 2800);
      const rsv = f.world.state.curiositySpendReservations.find((x) => x.reservationId === r.reservationId);
      assert.ok(rsv && rsv.status === 'active' && rsv.remainingCents === 2800);
      // 预占后真人接管：既有预占仍按原日结算一次
      f.clockRef.now = new Date(T + 5000);
      f.world.noteHumanSessionInput(new Date(T + 4000));
      assert.equal(consumeCuriosityReservationCents(f.world.state, r.reservationId, 2800, T + 6000), 2800);
      assert.deepEqual(f.world.state.curiositySpendBuckets, { '2026-12-27': 6000 });
      assert.equal(consumeCuriosityReservationCents(f.world.state, r.reservationId, 2800, T + 7000), 0, '不得重复扣');
    } finally { await f.cleanup(); }
  }
});

test('取消返钱原桶冲正一次：团扇 store 未满 5 分钟取消后钱包与日桶同时恢复，重复冲正不二次扣其他消费', async () => {
  const f = await mkWorld();
  try {
    const s = f.world.state;
    s.home.tier = 'old';
    s.vitals = { food: 35, energy: 92, clean: 82, fun: 52, social: 55 };
    s.skills = { ...(s.skills ?? {}), arts: 55 };
    if (!s.gear.includes('calligraphy_desk')) s.gear.push('calligraphy_desk');
    s.pantry = [{ id: 'p-silk', itemId: 'silk_cocoon', name: '羽化空蚕茧', qty: 2, kind: 'craft_mat', freshVeg: false, origin: 'ranch', unitCost: 3, acquiredAt: f.clockRef.now.toISOString(), quality: 'common', qualityLabel: '普通' }];
    f.money(400);
    f.enterIdle();
    const start = await f.call('cook', { action: 'workbench', recipe: '手绘真丝团扇', mode: 'store' });
    assert.match(start.text, /正在制作/);
    assert.equal(f.world.state.money.ownCash, 372);
    assert.deepEqual(f.world.state.curiositySpendBuckets, { '2026-12-27': 2800 });
    const key = f.world.state.activity?.curiositySpendKey;
    assert.ok(key, '活动应带冲正凭据键');
    const cancelled = await f.call('act', { kind: 'cancel' });
    assert.match(cancelled.text, /退还|退回/);
    assert.equal(f.world.state.money.ownCash, 400);
    assert.deepEqual(f.world.state.curiositySpendBuckets ?? {}, {}, '取消返钱后原日日桶冲正为 0');
    // 再冲一次同键（模拟重复退款路径）不得把别的消费也冲掉
    f.world.state.curiositySpendBuckets = { '2026-12-27': 800 };
    const again = refundCuriositySpendOp(f.world.state, key);
    assert.equal(again, 0);
    assert.deepEqual(f.world.state.curiositySpendBuckets, { '2026-12-27': 800 });
  } finally { await f.cleanup(); }
});

test('出游临托未使用解约只释放原日未消费额度一次：无现金退款、不误冲其他消费、已实付不退', async () => {
  // 原日有其他消费（20 元日限内先占 10 元临托，再买 8 元菜），解约只释放原合同的 1000 分
  const f = await mkWorld({ curiosityDailySpendCap: 20 });
  try {
    f.money(400);
    f.enterIdle();
    const hired = await f.panel('hireDlcStaff', { role: 'trip_caretaker' });
    assert.equal(hired.ok, true, hired.reason || '签约应通过护栏并占额');
    assert.equal(f.world.state.money.ownCash, 400);
    assert.deepEqual(f.world.state.curiositySpendBuckets, { '2026-12-27': 1000 }, '签约先占原日额度');
    const bought = await f.call('buy', { source: 'market', itemId: '青菜豆腐' });
    assert.match(bought.text, /青菜豆腐/);
    assert.equal(f.world.state.money.ownCash, 392);
    assert.deepEqual(f.world.state.curiositySpendBuckets, { '2026-12-27': 1800 });
    const dismissed = await f.panel('dismissDlcStaff', { role: 'trip_caretaker' });
    assert.equal(dismissed.ok, true);
    assert.equal(f.world.state.money.ownCash, 392, '解约不得退现金');
    assert.deepEqual(f.world.state.curiositySpendBuckets, { '2026-12-27': 800 }, '只释放未消费 1000，不误冲 800 其他消费');
    assert.equal(f.world.state.dlcEstate?.staffContracts?.length ?? 0, 0);
    const again = await f.panel('dismissDlcStaff', { role: 'trip_caretaker' });
    assert.equal(again.ok, false);
    assert.deepEqual(f.world.state.curiositySpendBuckets, { '2026-12-27': 800 }, '重复解约不得再次冲桶');
  } finally { await f.cleanup(); }

  // 实际已付的日费不退：到期出游扣 10 元后解约，原日桶仍记 1000
  const f2 = await mkWorld({ curiosityDailySpendCap: 10 });
  try {
    f2.money(400);
    f2.enterIdle();
    const hired = await f2.panel('hireDlcStaff', { role: 'trip_caretaker' });
    assert.equal(hired.ok, true, hired.reason || '签约应通过');
    const staff = f2.world.state.dlcEstate?.staffContracts?.find((x) => x.role === 'trip_caretaker');
    assert.ok(staff?.curiositySpendKey, '合同应绑定原日占用凭据');
    const due = new Date(f2.clockRef.now.getTime() + 86_400_000 + 240_000);
    const settled = settleDlcEstateDaily(f2.world.state, due, { inTrip: true });
    assert.equal(settled.tripCaretakerPaid, 10);
    assert.equal(f2.world.state.money.ownCash, 390);
    const dismissed = await f2.panel('dismissDlcStaff', { role: 'trip_caretaker' });
    assert.equal(dismissed.ok, true);
    assert.equal(f2.world.state.money.ownCash, 390, '实际已付不退');
    assert.deepEqual(f2.world.state.curiositySpendBuckets, { '2026-12-27': 1000 }, '已实付部分不释放');
  } finally { await f2.cleanup(); }
});

test('多次闲暇唤醒后原回合证据保留：越限按原首发日拒绝、合法单入原日、接管/缺证据不放行', async () => {
  const T = NOW.getTime();
  const f = await mkWorld({ curiosityDailySpendCap: 60, curiositySingleSpendCap: 30 });
  try {
    f.money(3000);
    const st = f.world.state;
    const hbBase = {
      dayKey: '2026-12-27', deliveredToday: 2, shadowHitsToday: 0, filteredToday: 0, topicCooldowns: {},
      lastDeliveredAtMs: T + 3_600_000, idleTurnStartedAtMs: T + 3_600_000,
      idleTurns: [{ startedAtMs: T, endedAtMs: T + 3000 }],
    };
    f.clockRef.now = new Date(T + 3_600_000 + 5000);
    st.curiosityHeartbeat = structuredClone(hbBase);
    st.curiositySpendBuckets = { '2026-12-27': 4000 };
    st.curiositySpendReservations = [];
    const blocked = f.world.authorizeAutonomousSpend(28, T + 1000, 'coop_preauth:care_sick', 'op-multi-over');
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, 'CURIOSITY_GUARD_BLOCKED');
    assert.equal(st.money.ownCash, 3000);
    assert.deepEqual(st.curiositySpendBuckets, { '2026-12-27': 4000 });
    assert.equal((st.curiositySpendReservations ?? []).length, 0);

    st.curiositySpendBuckets = { '2026-12-27': 1000 };
    const valid = f.world.authorizeAutonomousSpend(28, T + 1000, 'coop_preauth:care_sick', 'op-multi-ok');
    assert.equal(valid.ok, true);
    assert.equal(valid.idle, true);
    assert.equal(valid.dateKey, '2026-12-27');
    const rsv = st.curiositySpendReservations.find((x) => x.reservationId === valid.reservationId);
    assert.ok(rsv && rsv.status === 'active' && rsv.amountCents === 2800);
    assert.deepEqual(st.curiositySpendBuckets, { '2026-12-27': 1000 }, '预占期不写桶');
    consumeCuriosityReservationCents(st, valid.reservationId, 2800, T + 3000);
    assert.deepEqual(st.curiositySpendBuckets, { '2026-12-27': 3800 }, '合法单只入原日一次');
    consumeCuriosityReservationCents(st, valid.reservationId, 2800, T + 4000);
    assert.deepEqual(st.curiositySpendBuckets, { '2026-12-27': 3800 }, '不重复入账');

    st.curiosityHeartbeat = { ...structuredClone(hbBase), lastHumanAtMs: T + 1500 };
    st.curiositySpendReservations = [];
    const takeover = f.world.authorizeAutonomousSpend(28, T + 1000, 'coop_preauth:care_sick', 'op-multi-takeover');
    assert.equal(takeover.ok, false);
    assert.equal(takeover.code, 'COOP_UNTRUSTED_SOURCE');
    assert.equal((st.curiositySpendReservations ?? []).length, 0);

    // 有投递记录但原回合证据缺失：不得默认当真人放行
    st.curiosityHeartbeat = { ...structuredClone(hbBase), idleTurns: [] };
    st.curiositySpendBuckets = { '2026-12-27': 4000 };
    const missing = f.world.authorizeAutonomousSpend(28, T + 1000, 'coop_preauth:care_sick', 'op-multi-missing');
    assert.equal(missing.ok, false);
    assert.equal(missing.code, 'COOP_UNTRUSTED_SOURCE');
    assert.equal(st.money.ownCash, 3000);
    assert.deepEqual(st.curiositySpendBuckets, { '2026-12-27': 4000 });
    assert.equal((st.curiositySpendReservations ?? []).length, 0);

    // 票据缺可信原始发起时点：不得默认放行
    const noOrigin = f.world.authorizeAutonomousSpend(28, T + 1000, 'coop_preauth:care_sick', 'op-no-origin', { authTimeExplicit: false });
    assert.equal(noOrigin.ok, false);
    assert.equal(noOrigin.code, 'COOP_UNTRUSTED_SOURCE');
    assert.equal((st.curiositySpendReservations ?? []).length, 0);
  } finally { await f.cleanup(); }
});

test('延迟轮询按会话文件可信 mtime 还原人类消息时点：写入早于发起不误拒，写入晚于发起仍封', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'w1-human-clock-'));
  const f = await mkWorld({ curiosityDailySpendCap: 60, curiositySingleSpendCap: 30 }, dir);
  try {
    f.money(400);
    const T = NOW.getTime();
    const st = f.world.state;
    f.clockRef.now = new Date(T + 3000);
    st.curiositySpendBuckets = {};
    st.curiositySpendReservations = [];
    const resetTurn = () => {
      st.curiosityHeartbeat = {
        dayKey: '2026-12-27', deliveredToday: 1, shadowHitsToday: 0, filteredToday: 0, topicCooldowns: {},
        lastDeliveredAtMs: T, idleTurnStartedAtMs: T,
      };
      f.world.curiosityIdleTurnActive = true;
      f.world.curiosityIdleTurnStartedMs = T;
      f.world.lastHumanSessionMs = 0;
      f.world.recentConversation = [];
    };
    resetTurn();
    const session = join(dir, 'session-main.jsonl');
    // 消息在发起前写入（mtime=T+1000），但直到预占处理时才被轮询发现（检测时钟 T+3000）
    appendFileSync(session, JSON.stringify({ version: 2, item: { type: 'message', role: 'user', content: 'Synthetic early request' }, context: { frame: { events: [] } }, id: 'u1' }) + '\n');
    utimesSync(session, new Date(T + 1000), new Date(T + 1000));
    const early = f.world.authorizeAutonomousSpend(10, T + 2000, 'coop_preauth:gift_roommate', 'op-early');
    assert.equal(early.ok, true, early.reason);
    assert.equal(early.idle, false, '消息实际写入早于发起，应按人工/非自主放行，不误判为发起后接管');
    assert.equal(f.world.lastHumanSessionMs, T + 1000, '采用会话文件可信 mtime 而非发现时刻');
    assert.equal((st.curiositySpendReservations ?? []).length, 0, '人工裁定不占闲暇预占');

    // 消息在发起之后写入（mtime=T+2500，检测 T+3000）：仍必须按发起后接管拒绝并封键
    resetTurn();
    appendFileSync(session, JSON.stringify({ version: 2, item: { type: 'message', role: 'user', content: 'Synthetic late request' }, context: { frame: { events: [] } }, id: 'u2' }) + '\n');
    utimesSync(session, new Date(T + 2500), new Date(T + 2500));
    const late = f.world.authorizeAutonomousSpend(10, T + 2000, 'coop_preauth:gift_roommate', 'op-late');
    assert.equal(late.ok, false);
    assert.equal(late.code, 'COOP_UNTRUSTED_SOURCE');
    assert.equal((st.curiositySpendReservations ?? []).length, 0);
    assert.deepEqual(st.curiositySpendBuckets, {});
    assert.equal(st.money.ownCash, 400);
  } finally { await f.cleanup(); }
});

test('当前模式切到 shadow 后历史自主票仍按原回合裁定，不得当人工放行；真实无回合人工仍可用', async () => {
  const T = NOW.getTime();
  const f = await mkWorld({ curiosityHeartbeatMode: 'shadow', curiosityDailySpendCap: 0 });
  try {
    f.money(400);
    const st = f.world.state;
    st.curiosityHeartbeat = {
      dayKey: '2026-12-27', deliveredToday: 1, shadowHitsToday: 0, filteredToday: 0, topicCooldowns: {},
      lastDeliveredAtMs: T, idleTurnStartedAtMs: T,
    };
    st.curiositySpendBuckets = {};
    st.curiositySpendReservations = [];
    const blocked = f.world.authorizeAutonomousSpend(10, T + 20000, 'coop_preauth:gift_roommate', 'op-shadow-0');
    assert.equal(blocked.ok, false, '原 active 回合的历史自主票在 shadow 下日限 0 必须拦截');
    assert.equal(blocked.code, 'CURIOSITY_GUARD_BLOCKED');
    assert.equal(st.money.ownCash, 400);
    assert.deepEqual(st.curiositySpendBuckets, {});
    assert.equal((st.curiositySpendReservations ?? []).length, 0);

    // 没有历史回合证据的真实人工请求在 shadow 下仍按人工放行
    st.curiosityHeartbeat = undefined;
    const manual = f.world.authorizeAutonomousSpend(10, T + 20000, 'coop_preauth:gift_roommate', 'op-shadow-manual');
    assert.equal(manual.ok, true);
    assert.equal(manual.idle, false);
  } finally { await f.cleanup(); }

  const f2 = await mkWorld({ curiosityHeartbeatMode: 'shadow', curiosityDailySpendCap: 60, curiositySingleSpendCap: 30 });
  try {
    f2.money(400);
    const st = f2.world.state;
    st.curiosityHeartbeat = {
      dayKey: '2026-12-27', deliveredToday: 1, shadowHitsToday: 0, filteredToday: 0, topicCooldowns: {},
      lastDeliveredAtMs: T, idleTurnStartedAtMs: T,
    };
    st.curiositySpendBuckets = {};
    st.curiositySpendReservations = [];
    const ok = f2.world.authorizeAutonomousSpend(10, T + 20000, 'coop_preauth:gift_roommate', 'op-shadow-ok');
    assert.equal(ok.ok, true, ok.reason);
    assert.equal(ok.idle, true, '原 active 回合的历史自主票仍占原日额度，不当人工');
    assert.equal(ok.dateKey, '2026-12-27');
    assert.equal(st.curiositySpendReservations.find((x) => x.reservationId === ok.reservationId)?.amountCents, 1000);
  } finally { await f2.cleanup(); }
});

test('真实 v2 会话按 context.ts 与人类记录类型判定：工具/助手/临时帧不作人类，桌面帧与先发 user 正常', async () => {
  const T = NOW.getTime();
  const cfgBase = {
    ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', curiosityHeartbeatMode: 'active',
    curiosityDailyCap: 5, curiosityDailyBudgetUsd: 0.35, curiositySingleSpendCap: 30,
    curiosityDailySpendCap: 0, dlcEstateEnabled: true, dlcCareerAcademyEnabled: true, dlcCompanionEnabled: true,
  };
  const mkReal = (item, ts, extra = {}) => JSON.stringify({ version: 2, item, context: { ts: new Date(ts).toISOString(), ...extra } }) + '\n';
  const dir = mkdtempSync(join(tmpdir(), 'w1-session-v2-'));
  const f = await mkWorld({ curiosityDailySpendCap: 0 }, dir);
  try {
    f.clockRef.now = new Date(T + 3000);
    const st = f.world.state;
    const reset = () => {
      st.curiosityHeartbeat = {
        dayKey: '2026-12-27', deliveredToday: 1, shadowHitsToday: 0, filteredToday: 0, topicCooldowns: {},
        lastDeliveredAtMs: T, idleTurnStartedAtMs: T,
      };
      st.curiositySpendBuckets = {};
      st.curiositySpendReservations = [];
      f.world.curiosityIdleTurnActive = true;
      f.world.curiosityIdleTurnStartedMs = T;
      f.world.lastHumanSessionMs = 0;
      f.world.recentConversation = [];
    };
    const file = join(dir, 'session-main.jsonl');
    reset();
    // 真实 v2：user 在发起前写入，后续 assistant 写入把 mtime 推到发起后；按记录 context.ts 仍应识别为人工
    writeFileSync(file,
      mkReal({ type: 'message', id: 'u1', role: 'user', status: 'completed', content: [] }, T + 1000)
      + mkReal({ type: 'message', id: 'a1', role: 'assistant', status: 'completed', content: [] }, T + 2500));
    utimesSync(file, new Date(T + 2500), new Date(T + 2500));
    const r1 = f.world.authorizeAutonomousSpend(10, T + 2000, 'coop_preauth:gift_roommate', 'op-v2-tail');
    assert.equal(r1.ok, true, r1.reason);
    assert.equal(r1.idle, false, 'assistant 写入后的 mtime 不得覆盖 user 记录 context.ts 起点');

    // 临时 ephemeral user 帧不算真人；限 0 下仍按自主拦截
    reset();
    appendFileSync(file, mkReal({ type: 'message', id: 'u2', role: 'user', status: 'completed', content: [] }, T + 1200, { ephemeral: true }));
    utimesSync(file, new Date(T + 1200), new Date(T + 1200));
    const r2 = f.world.authorizeAutonomousSpend(10, T + 2000, 'coop_preauth:gift_roommate', 'op-v2-ephemeral');
    assert.equal(r2.ok, false);
    assert.equal(r2.code, 'CURIOSITY_GUARD_BLOCKED');

    // desktop-pet.message 外部帧工具回执算真人，按 context.ts 早于发起 → 人工放行
    reset();
    appendFileSync(file, mkReal(
      { type: 'function_call_output', id: 'fco1', call_id: 'evf', output: '[desktop-pet] 请给室友十元', status: 'completed' },
      T + 1300,
      { frame: { events: [{ type: 'desktop-pet.message', source: 'desktop-pet', ts: new Date(T + 1300).toISOString(), cursor: 1, start: 0, chars: 20 }] } },
    ));
    utimesSync(file, new Date(T + 1300), new Date(T + 1300));
    const r3 = f.world.authorizeAutonomousSpend(10, T + 2000, 'coop_preauth:gift_roommate', 'op-v2-desktop');
    assert.equal(r3.ok, true, r3.reason);
    assert.equal(r3.idle, false);

    // 纯 life.curiosity 世界帧工具回执不算真人，限 0 应按自主拦截
    reset();
    appendFileSync(file, mkReal(
      { type: 'function_call_output', id: 'fco2', call_id: 'evf2', output: '[life] 闲暇好奇心', status: 'completed' },
      T + 1400,
      { frame: { events: [{ type: 'life.curiosity', source: 'life', ts: new Date(T + 1400).toISOString(), cursor: 1, start: 0, chars: 12 }] } },
    ));
    utimesSync(file, new Date(T + 1400), new Date(T + 1400));
    const r4 = f.world.authorizeAutonomousSpend(10, T + 2000, 'coop_preauth:gift_roommate', 'op-v2-world');
    assert.equal(r4.ok, false);
    assert.equal(r4.code, 'CURIOSITY_GUARD_BLOCKED');

    // desktop-pet.message 缺 source 属于不确定来源：保守不作为真人
    reset();
    appendFileSync(file, mkReal(
      { type: 'function_call_output', id: 'fco3', call_id: 'evf3', output: '[desktop-pet] 请给室友十元', status: 'completed' },
      T + 1500,
      { frame: { events: [{ type: 'desktop-pet.message', ts: new Date(T + 1500).toISOString(), cursor: 1, start: 0, chars: 20 }] } },
    ));
    utimesSync(file, new Date(T + 1500), new Date(T + 1500));
    const r6 = f.world.authorizeAutonomousSpend(10, T + 2000, 'coop_preauth:gift_roommate', 'op-v2-source-missing');
    assert.equal(r6.ok, false);
    assert.equal(r6.code, 'CURIOSITY_GUARD_BLOCKED');
  } finally { await f.cleanup(); }

  // 启动基线：文件里只有 assistant 记录时，不得把文件 mtime 误当人类互动
  const dir2 = mkdtempSync(join(tmpdir(), 'w1-session-v2-boot-'));
  try {
    const f2 = await mkWorld({ curiosityDailySpendCap: 0 }, dir2);
    await f2.world.stop();
    const file2 = join(dir2, 'session-main.jsonl');
    writeFileSync(file2, mkReal({ type: 'message', id: 'a2', role: 'assistant', status: 'completed', content: [] }, T + 1000));
    utimesSync(file2, new Date(T + 1000), new Date(T + 1000));
    const w2 = new LifeWorld({ cfg: cfgBase, dataDir: dir2, botName: '测试鱼', now: () => new Date(T + 3000), rnd: () => 0.5 });
    await w2.start(mkHost());
    try {
      w2.state.curiosityHeartbeat = {
        dayKey: '2026-12-27', deliveredToday: 1, shadowHitsToday: 0, filteredToday: 0, topicCooldowns: {},
        lastDeliveredAtMs: T, idleTurnStartedAtMs: T,
      };
      w2.state.curiositySpendBuckets = {};
      w2.state.curiositySpendReservations = [];
      w2.curiosityIdleTurnActive = true;
      w2.curiosityIdleTurnStartedMs = T;
      const r5 = w2.authorizeAutonomousSpend(10, T + 2000, 'coop_preauth:gift_roommate', 'op-v2-boot-assistant');
      assert.equal(r5.ok, false);
      assert.equal(r5.code, 'CURIOSITY_GUARD_BLOCKED');
    } finally { await w2.stop(); }
  } finally { rmSync(dir2, { recursive: true, force: true }); }
});

test('旧无时点人类行重启：不得用新 mtime 当可支付来源（含仅末尾行）；文件 mtime 只作避让', async () => {
  const T = NOW.getTime();
  const cfg0 = {
    ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', curiosityHeartbeatMode: 'active',
    curiosityDailyCap: 5, curiosityDailyBudgetUsd: 0.35, curiositySingleSpendCap: 30,
    curiosityDailySpendCap: 0, dlcEstateEnabled: true, dlcCareerAcademyEnabled: true, dlcCompanionEnabled: true,
  };
  const row = (id, role, ts) => JSON.stringify({
    version: 2,
    item: role === 'user'
      ? { type: 'message', id, role: 'user', status: 'completed', content: [] }
      : { type: 'message', id, role: 'assistant', status: 'completed', content: [] },
    context: ts === null ? {} : { ts: new Date(ts).toISOString() },
  }) + '\n';
  const prep = async (dir) => {
    const f = await mkWorld({ curiosityDailySpendCap: 0 }, dir);
    f.clockRef.now = new Date(T + 500);
    f.world.state.curiosityHeartbeat = {
      dayKey: '2026-12-27', deliveredToday: 1, shadowHitsToday: 0, filteredToday: 0, topicCooldowns: {},
      lastDeliveredAtMs: T + 1000, idleTurnStartedAtMs: T + 1000,
    };
    f.world.state.curiositySpendBuckets = {};
    f.world.state.curiositySpendReservations = [];
    f.world.saveDeliveredState();
    await f.world.stop();
  };
  const bootAndAuth = async (dir, authAt) => {
    const w = new LifeWorld({ cfg: cfg0, dataDir: dir, botName: '测试鱼', now: () => new Date(T + 3000), rnd: () => 0.5 });
    await w.start(mkHost());
    try {
      return w.authorizeAutonomousSpend(10, authAt, 'coop_preauth:gift_roommate', 'op-history');
    } finally { await w.stop(); }
  };
  const bootAndAuthDetailed = async (dir, authAt) => {
    const w = new LifeWorld({ cfg: cfg0, dataDir: dir, botName: '测试鱼', now: () => new Date(T + 3000), rnd: () => 0.5 });
    await w.start(mkHost());
    try {
      const payableAtBoot = w.lastHumanSessionMs;
      const avoidanceAtBoot = w.lastHumanAvoidanceMs;
      const result = w.authorizeAutonomousSpend(10, authAt, 'coop_preauth:gift_roommate', 'op-history');
      return { result, payableAtBoot, avoidanceAtBoot };
    } finally { await w.stop(); }
  };
  const dir = mkdtempSync(join(tmpdir(), 'w1-history-old-'));
  try {
    await prep(dir);
    const sess = join(dir, 'session-main.jsonl');
    writeFileSync(sess, row('old-u', 'user', null) + row('asst-tail', 'assistant', T + 2500));
    utimesSync(sess, new Date(T + 2500), new Date(T + 2500));
    const blocked = await bootAndAuth(dir, T + 2600);
    assert.equal(blocked.ok, false, '旧无时点人类行后跟助手追加，重启不得把新 mtime 当真人放行');
    assert.equal(blocked.code, 'CURIOSITY_GUARD_BLOCKED');
  } finally { rmSync(dir, { recursive: true, force: true }); }

  const dir2 = mkdtempSync(join(tmpdir(), 'w1-history-tail-'));
  try {
    await prep(dir2);
    const sess = join(dir2, 'session-main.jsonl');
    writeFileSync(sess, row('old-u2', 'user', null));
    utimesSync(sess, new Date(T + 1500), new Date(T + 1500));
    const booted = await bootAndAuthDetailed(dir2, T + 2600);
    assert.equal(booted.result.ok, false, '仅末尾无时点旧行同样不得以整文件 mtime 授权付款');
    assert.equal(booted.result.code, 'CURIOSITY_GUARD_BLOCKED');
    assert.equal(booted.payableAtBoot, 0, '可支付来源不得取旧行文件 mtime');
    assert.ok(booted.avoidanceAtBoot >= T + 1500 - 1, '文件 mtime 仅进入闲暇避让，不进入付款授权');
  } finally { rmSync(dir2, { recursive: true, force: true }); }
});

test('旧无时点尾行原样重写/替换/追加空行/清临时行后重启：整文件 mtime 不得提供新付款授权', async () => {
  const T = NOW.getTime();
  const cfg0 = {
    ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', curiosityHeartbeatMode: 'active',
    curiosityDailyCap: 5, curiosityDailyBudgetUsd: 0.35, curiositySingleSpendCap: 30,
    curiosityDailySpendCap: 0, dlcEstateEnabled: true, dlcCareerAcademyEnabled: true, dlcCompanionEnabled: true,
  };
  const msg = (id, role, ts, extra = {}) => JSON.stringify({
    version: 2,
    item: role === 'user'
      ? { type: 'message', id, role: 'user', status: 'completed', content: [{ type: 'input_text', text: '早安' }] }
      : { type: 'message', id, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: '早' }] },
    context: ts === null ? { ...extra } : { ts: new Date(ts).toISOString(), ...extra },
  }) + '\n';
  const oldUser = msg('old_user', 'user', null);
  const ephemeral = msg('temporary', 'user', T + 800, { ephemeral: true });
  const prepDir = async (dir) => {
    const f = await mkWorld({ curiosityDailySpendCap: 0 }, dir);
    f.money(400);
    f.clockRef.now = new Date(T + 500);
    f.world.state.curiosityHeartbeat = {
      dayKey: '2026-12-27', deliveredToday: 1, shadowHitsToday: 0, filteredToday: 0, topicCooldowns: {},
      lastDeliveredAtMs: T + 1000, idleTurnStartedAtMs: T + 1000,
    };
    f.world.state.curiositySpendBuckets = {};
    f.world.state.curiositySpendReservations = [];
    f.world.saveDeliveredState();
    await f.world.stop();
  };
  const bootCheck = async (dir, label, opts = {}) => {
    const w = new LifeWorld({ cfg: cfg0, dataDir: dir, botName: '测试鱼', now: () => new Date(T + 3000), rnd: () => 0.5 });
    await w.start(mkHost());
    try {
      const payable = w.lastHumanSessionMs;
      const avoid = w.lastHumanAvoidanceMs;
      const r = w.authorizeAutonomousSpend(10, T + 2600, 'coop_preauth:gift_roommate', 'op-tail-rewrite');
      assert.equal(r.ok, false, `${label}：无时点旧行重写后的重启不得放行付款`);
      assert.equal(r.code, 'CURIOSITY_GUARD_BLOCKED', label);
      assert.equal(payable, 0, `${label}：可支付来源不得取整文件 mtime`);
      if (opts.trailingHuman !== false) {
        assert.ok(avoid >= T + 1500 - 1, `${label}：避让时点仍可记录文件 mtime`);
        assert.ok(w.curiosityInteractionMs() >= T + 1500 - 1, `${label}：好奇心避让仍读取避让时点`);
      } else {
        assert.equal(avoid, 0, `${label}：非人类尾随行不把文件 mtime 当真人避让`);
      }
      assert.equal(w.state.money.ownCash, 400, label);
      assert.equal((w.state.curiositySpendReservations ?? []).length, 0, label);
    } finally { await w.stop(); }
  };
  const dir = mkdtempSync(join(tmpdir(), 'w1-tail-rewrite-'));
  try {
    await prepDir(dir);
    const f = join(dir, 'session-main.jsonl');
    // 1) 原样重写同字节同散列
    writeFileSync(f, oldUser);
    utimesSync(f, new Date(T + 1500), new Date(T + 1500));
    await bootCheck(dir, 'same-bytes');
    // 2) 替换为新 inode 同内容
    writeFileSync(f + '.next', oldUser);
    renameSync(f + '.next', f);
    utimesSync(f, new Date(T + 1600), new Date(T + 1600));
    await bootCheck(dir, 'replace-inode');
    // 3) 清掉尾随临时行，只剩旧无时点行留在末尾
    writeFileSync(f, oldUser + ephemeral);
    utimesSync(f, new Date(T + 1700), new Date(T + 1700));
    await bootCheck(dir, 'with-temp', { trailingHuman: false });
    writeFileSync(f, oldUser);
    utimesSync(f, new Date(T + 1800), new Date(T + 1800));
    await bootCheck(dir, 'drop-temp');
    // 4) 追加空行/空白行（内容无新人类记录）
    appendFileSync(f, '\n');
    utimesSync(f, new Date(T + 1900), new Date(T + 1900));
    await bootCheck(dir, 'blank-line');
    appendFileSync(f, '  \r\n');
    utimesSync(f, new Date(T + 2000), new Date(T + 2000));
    await bootCheck(dir, 'space-line');
  } finally { rmSync(dir, { recursive: true, force: true }); }

  // 对照：带可信记录时点的真人先接管仍按人工放行；发起后才接管仍封（不放宽已接管对照）
  const dirDated = mkdtempSync(join(tmpdir(), 'w1-tail-dated-'));
  try {
    await prepDir(dirDated);
    const f = join(dirDated, 'session-main.jsonl');
    writeFileSync(f, msg('dated_before', 'user', T + 2000));
    utimesSync(f, new Date(T + 2500), new Date(T + 2500));
    const w1 = new LifeWorld({ cfg: cfg0, dataDir: dirDated, botName: '测试鱼', now: () => new Date(T + 3000), rnd: () => 0.5 });
    await w1.start(mkHost());
    try {
      const manual = w1.authorizeAutonomousSpend(10, T + 2600, 'coop_preauth:gift_roommate', 'op-dated-before');
      assert.equal(manual.ok, true, manual.reason);
      assert.equal(manual.idle, false, '带时点的真人消息在发起前接管仍按人工放行');
    } finally { await w1.stop(); }

    writeFileSync(f, msg('dated_after', 'user', T + 2700));
    utimesSync(f, new Date(T + 2700), new Date(T + 2700));
    const w2 = new LifeWorld({ cfg: cfg0, dataDir: dirDated, botName: '测试鱼', now: () => new Date(T + 3000), rnd: () => 0.5 });
    await w2.start(mkHost());
    try {
      const late = w2.authorizeAutonomousSpend(10, T + 2600, 'coop_preauth:gift_roommate', 'op-dated-after');
      assert.equal(late.ok, false, '带时点真人消息在发起后接管仍必须拒绝');
      assert.equal(late.code, 'COOP_UNTRUSTED_SOURCE');
    } finally { await w2.stop(); }
  } finally { rmSync(dirDated, { recursive: true, force: true }); }
});

test('异步发起来源冻结：晚到真人/切 shadow 不改判为人工放行，冻结上限回落按当前余额与在途重核', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'w1-source-freeze-'));
  const f = await mkWorld({ curiosityDailySpendCap: 60, curiositySingleSpendCap: 30 }, dir);
  const T = NOW.getTime();
  try {
    f.clockRef.now = new Date(T);
    f.money(80);
    const st = f.world.state;
    st.curiosityHeartbeat = {
      dayKey: '2026-12-27', deliveredToday: 1, shadowHitsToday: 0, filteredToday: 0, topicCooldowns: {},
      lastDeliveredAtMs: T, idleTurnStartedAtMs: T,
    };
    st.curiositySpendBuckets = {};
    st.curiositySpendReservations = [];
    f.world.curiosityIdleTurnActive = true;
    f.world.curiosityIdleTurnStartedMs = T;

    const source = f.world.captureSpendSource(new Date(T));
    assert.equal(source.idle, true, '发起处应冻结为闲暇自主来源');
    const init = f.world.recheckSpendSource(source, 12, 'freeze-test');
    assert.equal(init.ok, true, init.reason);
    assert.equal(init.idle, true);
    assert.equal(init.authorizedMaxCents, 1200, '自有 80 元、单次 30、15%/留 50 约束下的原授权上限');

    // 冻结上限回落：即使原授权含 12 元，当前并发支出后余额 56 元跌破 50 底线必须拒绝
    f.money(56);
    const low = f.world.recheckFrozenSpendSource(source, init.authorizedMaxCents, 12);
    assert.equal(low.ok, false, '余额 56 再付 12 会跌破 50 底线，不得借原授权放行');
    // 余额充足时保留原授权，正常回落
    f.money(86);
    const enough = f.world.recheckFrozenSpendSource(source, init.authorizedMaxCents, 12);
    assert.equal(enough.ok, true, enough.reason);

    // 后到真人接管 + 同时切 shadow：只能收紧拒绝，不得改判为人工放行
    f.world.noteHumanSessionInput(new Date(T + 500));
    f.world.opts.cfg.curiosityHeartbeatMode = 'shadow';
    const lateFrozen = f.world.recheckFrozenSpendSource(source, init.authorizedMaxCents, 12);
    assert.equal(lateFrozen.ok, false);
    assert.equal(lateFrozen.code, 'COOP_UNTRUSTED_SOURCE');
    const latePeer = f.world.recheckSpendSource(source, 12, 'freeze-test');
    assert.equal(latePeer.ok, false);
    assert.equal(latePeer.code, 'COOP_UNTRUSTED_SOURCE');
  } finally { await f.cleanup(); }
});

test('重扫付款依据只认记录自身时点：旧时点/mtime 只作避让，真人先发后附助手不误拒，旧行不终结当前回合', async () => {
  const T = NOW.getTime();
  const row = (id, role, ts) => JSON.stringify({
    version: 2,
    item: role === 'user'
      ? { type: 'message', id, role: 'user', status: 'completed', content: [{ type: 'input_text', text: 'hi' }] }
      : { type: 'message', id, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'ok' }] },
    context: ts === null ? {} : { ts: new Date(ts).toISOString() },
  }) + '\n';
  const prep = async (dir) => {
    const f = await mkWorld({ curiosityDailySpendCap: 0 }, dir);
    f.clockRef.now = new Date(T + 3000);
    const st = f.world.state;
    st.curiosityHeartbeat = {
      dayKey: '2026-12-27', deliveredToday: 1, shadowHitsToday: 0, filteredToday: 0, topicCooldowns: {},
      lastDeliveredAtMs: T, idleTurnStartedAtMs: T,
    };
    st.curiositySpendBuckets = {};
    st.curiositySpendReservations = [];
    f.world.curiosityIdleTurnActive = true;
    f.world.curiosityIdleTurnStartedMs = T;
    f.world.lastHumanSessionMs = 0;
    f.world.lastHumanAvoidanceMs = 0;
    f.world.recentConversation = [];
    return f;
  };
  // 1) 旧时点真人被 mtime 晚的缩小重扫暴露：不得把文件 mtime 当成新接管，旧行也不得结束当前回合
  const dir1 = mkdtempSync(join(tmpdir(), 'w1-rescan-old-'));
  const f1 = await prep(dir1);
  try {
    const file = join(dir1, 'session-main.jsonl');
    writeFileSync(file, row('old_dated', 'user', T - 10_000));
    utimesSync(file, new Date(T + 2500), new Date(T + 2500));
    assert.equal(f1.world.rescanSessionTailForHuman(statSync(file)), true);
    f1.world.noteHumanSessionInput(new Date(T + 3000));
    assert.ok(f1.world.lastHumanSessionMs <= T - 10_000 + 1, '付款时点取记录自身旧时点，不取文件 mtime');
    assert.ok(f1.world.lastHumanAvoidanceMs >= T + 2500 - 1, '文件 mtime 仅进避让时点');
    assert.equal(f1.world.state.curiosityHeartbeat.idleTurnEndedAtMs, undefined, '早于回合起点的旧行不得结束当次回合');
    const blocked = f1.world.authorizeAutonomousSpend(10, T + 2000, 'coop_preauth:gift_roommate', 'op-rescan-old');
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, 'CURIOSITY_GUARD_BLOCKED');
    assert.equal(f1.world.idleTurnStatusAt(T + 2000).idle, true);
  } finally { await f1.cleanup(); rmSync(dir1, { recursive: true, force: true }); }

  // 2) 真人先发（可信记录时点早于发起）+ 助手后附（mtime 晚于发起）重扫：按记录时点判人工先发，不误拒
  const dir2 = mkdtempSync(join(tmpdir(), 'w1-rescan-before-'));
  const f2 = await prep(dir2);
  try {
    const file = join(dir2, 'session-main.jsonl');
    writeFileSync(file, row('human_before', 'user', T + 500) + row('asst_tail', 'assistant', T + 2500));
    utimesSync(file, new Date(T + 2500), new Date(T + 2500));
    assert.equal(f2.world.rescanSessionTailForHuman(statSync(file)), true);
    f2.world.noteHumanSessionInput(new Date(T + 3000));
    assert.equal(f2.world.lastHumanSessionMs, T + 500, '采用记录自身时点，不采用助手追加后的 mtime');
    const manual = f2.world.authorizeAutonomousSpend(10, T + 2000, 'coop_preauth:gift_roommate', 'op-rescan-before');
    assert.equal(manual.ok, true, manual.reason);
    assert.equal(manual.idle, false, '真人发起前接管按人工放行');
  } finally { await f2.cleanup(); rmSync(dir2, { recursive: true, force: true }); }

  // 3) 重扫无时点旧行不猜新接管：不更新付款来源，只记录避让
  const dir3 = mkdtempSync(join(tmpdir(), 'w1-rescan-undated-'));
  const f3 = await prep(dir3);
  try {
    const file = join(dir3, 'session-main.jsonl');
    writeFileSync(file, row('old_undated', 'user', null));
    utimesSync(file, new Date(T + 2400), new Date(T + 2400));
    assert.equal(f3.world.rescanSessionTailForHuman(statSync(file)), true);
    f3.world.noteHumanSessionInput(new Date(T + 3000));
    assert.equal(f3.world.lastHumanSessionMs, 0, '无时点旧行重扫不猜新接管/不补付款时点');
    assert.ok(f3.world.lastHumanAvoidanceMs >= T + 2400 - 1, '仅记录避让时点');
    const blocked = f3.world.authorizeAutonomousSpend(10, T + 2000, 'coop_preauth:gift_roommate', 'op-rescan-undated');
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, 'CURIOSITY_GUARD_BLOCKED');
  } finally { await f3.cleanup(); rmSync(dir3, { recursive: true, force: true }); }
});

test('聚会支付身份与旧备货单凭据在状态归一化后保留', () => {
  const ps = normPartyState({
    activeHosted: { partyId: 'pty_a', theme: '茶会', curiositySpendKey: 'party_host:a' },
    partySpendKeys: { pty_a: 'party_host:a', '': 'bad', pty_b: 42 },
  });
  assert.equal(ps.activeHosted.curiositySpendKey, 'party_host:a');
  assert.deepEqual(ps.partySpendKeys, { pty_a: 'party_host:a' });
  const baseRestock = {
    owner: 'o', key: 'shop-item-1', shopId: 's', itemName: '票', itemKind: 'lounge_ticket',
    stock: 1, unitPrice: 20,
    payload: { itemName: '票', itemKind: 'lounge_ticket', quality: 'good', unitPrice: 20, stock: 1 },
    prepCost: 11,
  };
  const legacy = normWhale({ shopRestock: { ...baseRestock, rollback: { prepCost: 11, curiositySpendKey: 'shop_item:old' } } });
  assert.equal(legacy.shopRestock.rollback.curiositySpendKey, 'shop_item:old');
  const both = normWhale({ shopRestock: { ...baseRestock, rollback: { prepCost: 11, curiosityReservationId: 'shopres:new', curiosityOriginDateKey: '2026-12-27', curiositySpendKey: 'shop_item:old' } } });
  assert.equal(both.shopRestock.rollback.curiosityReservationId, 'shopres:new');
  assert.equal(both.shopRestock.rollback.curiositySpendKey, 'shop_item:old', '并存时仍保留旧键但运行期优先新预占，不双退');
});
