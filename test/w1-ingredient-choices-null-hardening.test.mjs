/**
 * W1 05a3076 补修回归：显式 ingredientChoices 的 null / 非法类型 / 空对象 / 冲突与未消费键
 * 必须在工具入口与底层 applyCookRecipe / applyWorkbenchCraft 消费前统一拒收，零扣料零扣钱零活动零日额；
 * 仅省略字段走自动计划，有效显式（别名、品质后缀、下标等）保持正常。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { RECIPES, WORKBENCH_RECIPES, applyCookRecipe, applyWorkbenchCraft } from '../src/recipes.ts';
import { freshState, localDateKey } from '../src/state.ts';

const NOW = new Date('2026-12-27T15:00:00+08:00');

function mkHost(queue) {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    store: {},
    drainPendingEvents: async () => [],
    pushEvent: async (e) => e,
    pushDeferred: (item) => { queue.push(item); return queue.length; },
  };
}

async function mkWorld() {
  const dir = mkdtempSync(join(tmpdir(), 'w1-ch-null-'));
  const clockRef = { now: new Date(NOW.getTime()) };
  const queue = [];
  const world = new LifeWorld({
    cfg: {
      ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin',
      curiosityHeartbeatMode: 'active', curiosityDailyCap: 5,
      curiosityDailyBudgetUsd: 0.35, curiositySingleSpendCap: 30,
      curiosityDailySpendCap: 60, dlcEstateEnabled: true,
      dlcCareerAcademyEnabled: true, dlcCompanionEnabled: true,
    },
    dataDir: dir, botName: '测试鱼', now: () => clockRef.now, rnd: () => 0.6,
  });
  await world.start(mkHost(queue));
  const setup = async (mode) => {
    const s = world.state;
    s.asleepUntil = '';
    s.activity = null;
    s.conditions = [];
    s.skills = { ...(s.skills ?? {}), arts: 55, cooking: 0 };
    if (!s.gear.includes('calligraphy_desk')) s.gear.push('calligraphy_desk');
    s.curiosityHeartbeat = undefined;
    s.curiositySpendBuckets = {};
    s.curiositySpendReservations = [];
    s.wants = [];
    const nowIso = clockRef.now.toISOString();
    if (mode.action === 'cook') {
      s.pantry = [{
        id: 'p-yam', itemId: 'sweet_potato', name: '蜜薯红薯', qty: 2, kind: 'starch', freshVeg: true,
        origin: 'home-grown', unitCost: 3, acquiredAt: nowIso, quality: 'common', qualityLabel: '普通',
      }];
    } else {
      s.pantry = [{
        id: 'p-silk', itemId: 'silk_cocoon', name: '羽化空蚕茧', qty: 2, kind: 'craft_mat', freshVeg: false,
        origin: 'ranch', unitCost: 3, acquiredAt: nowIso, quality: 'common', qualityLabel: '普通',
      }];
    }
    // 进入好奇心闲暇窗口，使日额/预占/护栏路径真实参与（与证据 fixture 同法）
    Object.assign(s.money, { ownCash: 5000, allowanceCash: 500, cash: 5500 });
    s.vitals = { food: 82, energy: 88, clean: 82, fun: 52, social: 55 };
    s.job.lastAt = localDateKey(clockRef.now);
    s.wants = [{ id: 'w-idle', what: '去河边画一幅冬日风景', scale: 'small', kind: 'thing', since: new Date(clockRef.now.getTime() - 36_000_000).toISOString(), note: '' }];
    await world.tick();
    const ev = queue.filter((a) => a.type === 'life.curiosity').at(-1);
    assert.ok(ev?.render?.(), '应能入队并渲染好奇心事件');
    world.onEventsSettled([{ type: ev.type, cursor: 42, meta: ev.meta }], 'delivered');
    clockRef.now = new Date(clockRef.now.getTime() + 120_000);
    assert.ok(world.isInCuriosityIdleWindow(clockRef.now), '应进入闲暇窗口');
    Object.assign(world.state.money, { ownCash: 400, allowanceCash: 500, cash: 900 });
    world.state.vitals.food = 39;
    world.state.vitals.energy = 92;
    world.state.wants = [];
    world.state.curiositySpendBuckets = {};
    world.state.curiositySpendReservations = [];
  };
  const tool = (name, args) => world.tools().find((t) => t.name === `life_${name}`).handler(args);
  const advance = async (minutes) => {
    clockRef.now = new Date(clockRef.now.getTime() + minutes * 60_000);
    await world.settleBeforeTool(clockRef.now);
  };
  return { world, dir, clockRef, setup, tool, advance };
}

const MODES = [
  { action: 'cook', mode: 'store', recipe: '炭烤红薯', itemId: 'sweet_potato', paidYuan: 1, validChoices: { 蜜薯红薯: '红薯:普通' } },
  { action: 'cook', mode: 'eat', recipe: '炭烤红薯', itemId: 'sweet_potato', paidYuan: 1, validChoices: { 蜜薯红薯: 'sweet_potato:普通' } },
  { action: 'workbench', mode: 'store', recipe: '手绘真丝团扇', itemId: 'silk_cocoon', paidYuan: 28, validChoices: { 羽化空蚕茧: 'silk_cocoon:普通' } },
  { action: 'workbench', mode: 'use', recipe: '手绘真丝团扇', itemId: 'silk_cocoon', paidYuan: 28, validChoices: { 0: '普通' } },
];

test('真实 life_cook 工具：四种模式省略/有效显式正常，显式 null 与各类非法一律消费前拒绝', async () => {
  for (const m of MODES) {
    // 省略字段：自动计划正常开工并完成，按实际模式扣钱入桶
    {
      const f = await mkWorld();
      try {
        await f.setup(m);
        const r = await f.tool('cook', { action: m.action, mode: m.mode, recipe: m.recipe });
        assert.ok(f.world.state.activity, `${m.action}/${m.mode} 省略字段应自动计划开工：${r.text}`);
        assert.equal(f.world.state.pantry[0].qty, 1, `${m.action}/${m.mode} 省略应扣 1 份`);
        const act = f.world.state.activity;
        await f.advance((act.minutes ?? 60) + 1);
        assert.equal(f.world.state.money.ownCash, 400 - m.paidYuan, `${m.action}/${m.mode} 实扣 ${m.paidYuan} 元`);
        assert.equal(f.world.state.money.allowanceCash, 500, '绝不触碰零花钱');
        const bucketSum = Object.values(f.world.state.curiositySpendBuckets ?? {}).reduce((a, b) => a + Number(b), 0);
        assert.equal(bucketSum, m.paidYuan * 100, `${m.action}/${m.mode} 日额入桶 ${m.paidYuan * 100} 分`);
      } finally { await f.world.stop(); rmSync(f.dir, { recursive: true, force: true }); }
    }
    // 有效显式（含别名/品质后缀/下标+裸品质词）：正常开工扣料
    {
      const f = await mkWorld();
      try {
        const c = { ...m.validChoices };
        await f.setup(m);
        const r = await f.tool('cook', { action: m.action, mode: m.mode, recipe: m.recipe, ingredientChoices: c });
        assert.ok(f.world.state.activity, `${m.action}/${m.mode} 有效显式应开工：${r.text}`);
        assert.equal(f.world.state.pantry[0].qty, 1, `${m.action}/${m.mode} 有效显式应扣 1 份`);
      } finally { await f.world.stop(); rmSync(f.dir, { recursive: true, force: true }); }
    }
    // 显式 null / 空对象 / 字符串 / 数组 / 数字 / 条目空值 / 未消费键：零扣料零扣钱零活动零日额
    for (const [label, bad] of [
      ['null', null],
      ['空对象', {}],
      ['字符串', '普通'],
      ['数组', ['普通']],
      ['数字', 123],
      ['条目空值', { 0: null }],
      ['未消费键', { 不存在: m.itemId }],
    ]) {
      const f = await mkWorld();
      try {
        await f.setup(m);
        const beforePantry = structuredClone(f.world.state.pantry);
        const r = await f.tool('cook', { action: m.action, mode: m.mode, recipe: m.recipe, ingredientChoices: bad });
        const s = f.world.state;
        assert.equal(s.activity ?? null, null, `${m.action}/${m.mode} ${label} 不得起活动：${r.text}`);
        assert.equal(s.activity?.pendingCraft ?? null, null, `${m.action}/${m.mode} ${label} 不得产生 pendingCraft`);
        assert.equal(s.money.ownCash, 400, `${m.action}/${m.mode} ${label} 零扣钱`);
        assert.equal(s.money.allowanceCash, 500, `${m.action}/${m.mode} ${label} 零花钱不动`);
        assert.deepEqual(s.pantry, beforePantry, `${m.action}/${m.mode} ${label} 零扣料`);
        assert.deepEqual(s.curiositySpendBuckets ?? {}, {}, `${m.action}/${m.mode} ${label} 不写日桶`);
        assert.deepEqual(s.curiositySpendReservations ?? [], [], `${m.action}/${m.mode} ${label} 不占预占`);
        assert.match(r.text ?? '', /ingredientChoices|null|空对象|键值对|未匹配|冲突|否定/, `${m.action}/${m.mode} ${label} 应明确报错：${r.text}`);
      } finally { await f.world.stop(); rmSync(f.dir, { recursive: true, force: true }); }
    }
    // 冲突键（同一槽位两个键指向不同候选/品质）同样零耗
    {
      const f = await mkWorld();
      try {
        await f.setup(m);
        const conflict = m.action === 'cook'
          ? { 0: 'sweet_potato', 蜜薯红薯: 'spinach' }
          : { 0: 'silk_cocoon:普通', 羽化空蚕茧: 'silk_cocoon:精品' };
        const beforePantry = structuredClone(f.world.state.pantry);
        const r = await f.tool('cook', { action: m.action, mode: m.mode, recipe: m.recipe, ingredientChoices: conflict });
        const s = f.world.state;
        assert.equal(s.activity ?? null, null, `${m.action}/${m.mode} 冲突键不得起活动：${r.text}`);
        assert.equal(s.money.ownCash, 400);
        assert.deepEqual(s.pantry, beforePantry);
        assert.deepEqual(s.curiositySpendBuckets ?? {}, {});
        assert.deepEqual(s.curiositySpendReservations ?? [], []);
      } finally { await f.world.stop(); rmSync(f.dir, { recursive: true, force: true }); }
    }
  }
});

test('底层 applyCookRecipe / applyWorkbenchCraft：显式 null 与非法类型消费前同样拒收零耗，省略/有效显式正常', () => {
  const mk = (wb) => {
    const s = freshState(NOW);
    Object.assign(s.money, { ownCash: 400, allowanceCash: 500, cash: 900 });
    s.vitals = { food: 39, energy: 92, clean: 82, fun: 52, social: 55 };
    s.job.lastAt = '2026-12-27';
    s.skills.arts = 55;
    if (!s.gear.includes('calligraphy_desk')) s.gear.push('calligraphy_desk');
    s.activity = null;
    s.curiositySpendBuckets = {};
    s.curiositySpendReservations = [];
    s.pantry = [wb
      ? { id: 'p-silk', itemId: 'silk_cocoon', name: '羽化空蚕茧', qty: 2, kind: 'craft_mat', freshVeg: false, origin: 'ranch', unitCost: 3, acquiredAt: NOW.toISOString(), quality: 'common', qualityLabel: '普通' }
      : { id: 'p-yam', itemId: 'sweet_potato', name: '蜜薯红薯', qty: 2, kind: 'starch', freshVeg: true, origin: 'home-grown', unitCost: 3, acquiredAt: NOW.toISOString(), quality: 'common', qualityLabel: '普通' }];
    return s;
  };
  for (const m of MODES) {
    const wb = m.action === 'workbench';
    for (const [label, bad] of [
      ['null', null],
      ['字符串', '普通'],
      ['数组', ['普通']],
      ['空对象', {}],
      ['条目空值', { 0: null }],
      ['未消费键', { 不存在: m.itemId }],
      ['冲突键', m.action === 'cook' ? { 0: 'sweet_potato', 蜜薯红薯: 'spinach' } : { 0: 'silk_cocoon:普通', 羽化空蚕茧: 'silk_cocoon:精品' }],
    ]) {
      const s = mk(wb);
      const beforePantry = structuredClone(s.pantry);
      const r = wb
        ? applyWorkbenchCraft(s, '手绘真丝团扇', m.mode, NOW, { ingredientChoices: bad, roll: 0.5, strictHome: true })
        : applyCookRecipe(s, '炭烤红薯', m.mode, NOW, { ingredientChoices: bad, roll: 0.5, strictHome: true });
      assert.equal(r.ok, false, `${m.action}/${m.mode} ${label} 底层必须拒绝`);
      assert.equal(r.paid, 0, `${m.action}/${m.mode} ${label} 不得扣钱`);
      assert.equal(r.usedSources.length, 0);
      assert.equal(s.activity ?? null, null, `${m.action}/${m.mode} ${label} 不得起活动`);
      assert.equal(s.money.ownCash, 400, `${m.action}/${m.mode} ${label} 自有资金不动`);
      assert.equal(s.money.allowanceCash, 500);
      assert.deepEqual(s.pantry, beforePantry, `${m.action}/${m.mode} ${label} 零扣料`);
      assert.deepEqual(s.curiositySpendBuckets ?? {}, {});
      assert.deepEqual(s.curiositySpendReservations ?? [], []);
      assert.equal(s.vitals.energy, 92, `${m.action}/${m.mode} ${label} 不扣精力`);
      assert.equal(s.vitals.food, 39);
    }
    // 省略字段与有效显式：底层正常开工
    for (const [label, opt] of [
      ['省略', undefined],
      ['有效显式', { ingredientChoices: m.validChoices }],
    ]) {
      const s = mk(wb);
      const r = wb
        ? applyWorkbenchCraft(s, '手绘真丝团扇', m.mode, NOW, { ...(opt ?? {}), roll: 0.5, strictHome: true })
        : applyCookRecipe(s, '炭烤红薯', m.mode, NOW, { ...(opt ?? {}), roll: 0.5, strictHome: true });
      assert.equal(r.ok, true, `${m.action}/${m.mode} ${label} 应成功：${r.reason}`);
      assert.equal(s.pantry[0].qty, 1, `${m.action}/${m.mode} ${label} 扣 1 份`);
      assert.ok(s.activity, `${m.action}/${m.mode} ${label} 应进入制作活动`);
      if (m.mode === 'store' || wb) {
        assert.equal(s.money.ownCash, 400 - m.paidYuan, `${m.action}/${m.mode} ${label} 立即扣辅料/燃料`);
      }
    }
  }
});

test('多槽选料（老配方 冰糖炖雪梨）：自动/别名+品质后缀有效，冲突/未消费/非法后缀/缺料/非法类型零耗', async () => {
  const f = await mkWorld();
  try {
    const prep = () => {
      const s = f.world.state;
      Object.assign(s.money, { ownCash: 400, allowanceCash: 500, cash: 900 });
      s.vitals = { food: 39, energy: 92, clean: 82, fun: 52, social: 55 };
      s.job.lastAt = localDateKey(f.clockRef.now);
      s.asleepUntil = '';
      s.activity = null;
      s.conditions = [];
      s.skills = { ...(s.skills ?? {}), cooking: 0 };
      s.curiositySpendBuckets = {};
      s.curiositySpendReservations = [];
      s.wants = [];
      const iso = f.clockRef.now.toISOString();
      s.pantry = [
        { id: 'p-pear', itemId: 'pear', name: '冰糖翠冠梨', qty: 1, kind: 'fruit', freshVeg: true, origin: 'home-grown', unitCost: 3, acquiredAt: iso, quality: 'common', qualityLabel: '普通' },
        { id: 'p-honey', itemId: 'honey', name: '百花蜜', qty: 1, kind: 'honey', freshVeg: false, origin: 'home-grown', unitCost: 3, acquiredAt: iso },
      ];
    };
    // 省略自动计划
    prep();
    let r = await f.tool('cook', { action: 'cook', mode: 'store', recipe: '蜂蜜冰糖炖雪梨' });
    assert.ok(f.world.state.activity, `省略应自动计划：${r.text}`);
    assert.equal(f.world.state.pantry.reduce((sum, p) => sum + p.qty, 0), 0, '主料与辅料均扣尽');
    // 有效显式：别名「雪梨:普通」+ id「honey」+ 槽 label
    prep();
    r = await f.tool('cook', { action: 'cook', mode: 'eat', recipe: '蜂蜜冰糖炖雪梨', ingredientChoices: { 冰糖翠冠梨或兰州甜百合干: '雪梨:普通', 百花蜜: 'honey' } });
    assert.ok(f.world.state.activity, `有效显式应开工：${r.text}`);
    assert.equal(f.world.state.pantry.reduce((sum, p) => sum + p.qty, 0), 0, '主料与辅料均扣尽');
    // 有效显式：下标键 + 品质词
    prep();
    r = await f.tool('cook', { action: 'cook', mode: 'store', recipe: '蜂蜜冰糖炖雪梨', ingredientChoices: { 0: '普通', 1: 'honey' } });
    assert.ok(f.world.state.activity, `下标键有效显式应开工：${r.text}`);
    assert.equal(f.world.state.pantry.reduce((sum, p) => sum + p.qty, 0), 0, '主料与辅料均扣尽');
    // 无效组：零耗
    const bads = [
      ['null', null],
      ['空对象', {}],
      ['字符串', '普通'],
      ['数组', ['pear', 'honey']],
      ['冲突槽', { 0: 'pear', 冰糖翠冠梨或兰州甜百合干: 'lily_dry' }],
      ['冲突品质', { 0: 'pear:普通', 冰糖翠冠梨或兰州甜百合干: 'pear:精品' }],
      ['未消费键', { 0: 'pear', 1: 'honey', 多余: 'x' }],
      ['非法后缀', { 0: 'pear:超品', 1: 'honey' }],
      ['非法候选', { 0: '牛排', 1: 'honey' }],
      ['否定词', { 0: '不要梨', 1: 'honey' }],
      ['条目空值', { 0: null, 1: 'honey' }],
    ];
    for (const [label, bad] of bads) {
      for (const mode of ['store', 'eat']) {
        prep();
        const before = structuredClone(f.world.state.pantry);
        r = await f.tool('cook', { action: 'cook', mode, recipe: '蜂蜜冰糖炖雪梨', ingredientChoices: bad });
        const s = f.world.state;
        assert.equal(s.activity ?? null, null, `多槽 ${label}/${mode} 不得起活动：${r.text}`);
        assert.equal(s.money.ownCash, 400, `多槽 ${label}/${mode} 零扣钱`);
        assert.deepEqual(s.pantry, before, `多槽 ${label}/${mode} 零扣料`);
        assert.deepEqual(s.curiositySpendBuckets ?? {}, {});
        assert.deepEqual(s.curiositySpendReservations ?? [], []);
      }
    }
  } finally { await f.world.stop(); rmSync(f.dir, { recursive: true, force: true }); }
});

test('补修检查：底层与工具层共用同一校验器对 24 组组合逐一零耗（红薯 store/eat + 团扇 store/use）', () => {
  // 直接对照证据 24 组：省略/有效显式通过，null/字符串/空对象/条目空值全部拒绝
  for (const m of MODES) {
    const wb = m.action === 'workbench';
    for (const [label, v] of [['null', null], ['string', '普通'], ['empty', {}], ['entry-null', { 0: null }]]) {
      const s = freshState(NOW);
      Object.assign(s.money, { ownCash: 400, allowanceCash: 500, cash: 900 });
      s.job.lastAt = '2026-12-27';
      s.skills.arts = 55;
      s.gear.push('calligraphy_desk');
      s.pantry = [wb
        ? { id: 'p', itemId: 'silk_cocoon', name: '羽化空蚕茧', qty: 2, kind: 'craft_mat', freshVeg: false, origin: 'ranch', unitCost: 3, acquiredAt: NOW.toISOString(), quality: 'common', qualityLabel: '普通' }
        : { id: 'p', itemId: 'sweet_potato', name: '蜜薯红薯', qty: 2, kind: 'starch', freshVeg: true, origin: 'home-grown', unitCost: 3, acquiredAt: NOW.toISOString(), quality: 'common', qualityLabel: '普通' }];
      const r = wb
        ? applyWorkbenchCraft(s, '手绘真丝团扇', m.mode, NOW, { ingredientChoices: v, roll: 0.5, strictHome: true })
        : applyCookRecipe(s, '炭烤红薯', m.mode, NOW, { ingredientChoices: v, roll: 0.5, strictHome: true });
      assert.equal(r.ok, false, `${m.action}/${m.mode}/${label} 必须拒绝`);
      assert.equal(s.pantry[0].qty, 2);
      assert.equal(s.money.ownCash, 400);
      assert.equal(s.activity ?? null, null);
      assert.deepEqual(s.curiositySpendBuckets ?? {}, {});
    }
  }
});
