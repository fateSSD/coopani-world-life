import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FESTIVALS,
  FESTIVAL_DATES,
  buildFestivalBanner,
  diffDateKeys,
  isChuxiStayUpWindow,
  resolveActiveFestivals,
} from '../src/festivals.ts';
import {
  DUMPLING_RECIPE_ID,
  FESTIVAL_RECIPES,
  FISH_SURPLUS_TTL_MS,
  WHOLE_FISH_RECIPE_ID,
  getActiveFestivalRecipes,
  rollDumplingFortune,
} from '../src/festival-recipes.ts';
import { SEEDS } from '../src/farm.ts';
import { ANIMALS } from '../src/ranch.ts';
import { CITY_SPECIALTIES } from '../src/town-life.ts';
import {
  RECIPES,
  advance,
  finishPendingMeal,
  applyCookRecipe,
  applyEatCookedDish,
  freshState,
  offlineNightHours,
  normalize,
} from '../src/state.ts';
import { DLC_CUISINE_RECIPES } from '../src/cuisines.ts';
import { herLocalMoment } from '../src/bridge.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';

const FORBIDDEN_RE = /她|\b(she|her|hers)\b|芦花塘|🪙/i;

function makePantry(ids) {
  return ids.map((itemId, i) => ({
    id: `p-${i}-${itemId}`,
    itemId,
    name: itemId,
    qty: 5,
    unitCost: 5,
    origin: 'farm',
    quality: 'common',
    qualityLabel: '普通',
  }));
}

function makeWorld(opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'life-fest-p1-'));
  let curNow = new Date(opts.nowIso ?? '2027-02-05T20:00:00+08:00');
  const deferred = [];
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, ...(opts.cfg ?? {}) },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => curNow,
    rnd: opts.rnd ?? (() => 0.5),
  });
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    pushDeferred: (spec, meta) => deferred.push({ spec, meta }),
    store: {},
    drainPendingEvents: async () => [],
  };
  return {
    dir,
    world,
    host,
    deferred,
    setNow: (iso) => { curNow = new Date(iso); },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test('① 2027 除夕/春节/元宵紫金山天文台静态历法精确命中（对抗 Node ICU 错偏）', () => {
  assert.equal(FESTIVALS.length, 23);
  assert.equal(FESTIVALS.filter((f) => f.enabledPhase === 'p1').length, 9);
  assert.equal(FESTIVALS.filter((f) => f.enabledPhase === 'p3').length, 14);
  assert.equal(FESTIVAL_DATES.chuxi[2027], '2027-02-05');
  assert.equal(FESTIVAL_DATES.spring_festival[2027], '2027-02-06');
  assert.equal(FESTIVAL_DATES.lantern[2027], '2027-02-20');
  assert.equal(FESTIVAL_DATES.qixi[2029], '2029-08-16');

  const chuxiHits = resolveActiveFestivals('2027-02-05');
  assert.equal(chuxiHits[0]?.def.id, 'chuxi');
  assert.equal(chuxiHits[0]?.diffDays, 0);
  const sfOnChuxi = chuxiHits.find((h) => h.def.id === 'spring_festival');
  assert.ok(sfOnChuxi && sfOnChuxi.diffDays === -1, '除夕不应误判为春节正日');

  const sfHits = resolveActiveFestivals('2027-02-06');
  assert.equal(sfHits[0]?.def.id, 'spring_festival');
  assert.equal(sfHits[0]?.diffDays, 0);

  const lanternHits = resolveActiveFestivals('2027-02-20');
  assert.equal(lanternHits[0]?.def.id, 'lantern');
  assert.equal(lanternHits[0]?.diffDays, 0);

  // 跨年窗口：2028-01-03 命中 2028-01-04 腊八前 1 天
  const crossHits = resolveActiveFestivals('2028-01-03');
  assert.equal(crossHits[0]?.def.id, 'laba');
  assert.equal(crossHits[0]?.diffDays, -1);

  // 非窗口期为空
  assert.deepEqual(resolveActiveFestivals('2027-05-10'), []);
  // P1 隔离态显式传 maxPhase: 'p1'；默认 'p3' 已激活全部 23 节庆
  assert.deepEqual(resolveActiveFestivals('2027-09-15', { maxPhase: 'p1' }), []);
  assert.equal(resolveActiveFestivals('2027-09-15')[0]?.def.id, 'mid_autumn');
  assert.equal(resolveActiveFestivals('2027-09-15', { maxPhase: 'p3' })[0]?.def.id, 'mid_autumn');
  assert.equal(diffDateKeys('2027-02-06', '2027-02-05'), 1);
});

test('② 跨时区验证：同一 UTC 时刻按 herLocalMoment 分别判定当地节庆日期', () => {
  const real = new Date('2027-02-05T16:30:00Z');
  const bj = herLocalMoment({ installed: true, clockStale: false, cityTz: 'Asia/Shanghai', phase: 'staying' }, real);
  const la = herLocalMoment({ installed: true, clockStale: false, cityTz: 'America/Los_Angeles', phase: 'staying' }, real);

  assert.equal(bj.dateKey, '2027-02-06');
  assert.equal(bj.hour, 0);
  assert.equal(resolveActiveFestivals(bj.dateKey)[0]?.def.id, 'spring_festival');
  assert.equal(isChuxiStayUpWindow(bj.dateKey, bj.hour).active, true);

  assert.equal(la.dateKey, '2027-02-05');
  assert.equal(la.hour, 8);
  assert.equal(resolveActiveFestivals(la.dateKey)[0]?.def.id, 'chuxi');
  assert.equal(isChuxiStayUpWindow(la.dateKey, la.hour).active, false);
});

const OLD_29_FESTIVAL_IDS = [
  'fest_laba_porridge', 'fest_spring_pancake', 'fest_fortune_dumplings', 'fest_whole_fish_surplus',
  'fest_golden_niangao', 'fest_eight_treasure_rice', 'fest_braised_pork_hocks', 'fest_seven_veg_soup',
  'fest_osmanthus_tangyuan', 'fest_lz_zaorou_platter', 'fest_bj_mustard_cabbage_pot', 'fest_hz_winter_bamboo_duck',
  'fest_cd_cured_pork_pot', 'fest_gz_poon_choi', 'fest_epiphany_king_cake', 'fest_valentine_berry_mousse',
  'fest_qingming_qingtuan', 'fest_easter_hot_cross_bun', 'fest_dragon_boat_zongzi', 'fest_gz_dragon_boat_rice',
  'fest_qixi_qiaoguo', 'fest_mid_autumn_mooncake', 'fest_chongyang_cake', 'fest_halloween_barmbrack',
  'fest_thanksgiving_roast_poultry', 'fest_winter_solstice_mutton_soup', 'fest_christmas_mulled_wine_cake',
  'fest_nye_toshikoshi_soba', 'fest_nye_twelve_grapes',
];

test('③ 全年 23 节庆扩容至 149 道（旧 29 道完整保留、每节 ≥7 道、冬至/元宵各 8 道逐名）查重 0 冲突且食材真实可食', () => {
  assert.equal(FESTIVAL_RECIPES.length, 149);
  assert.equal(new Set(FESTIVAL_RECIPES.map((r) => r.id)).size, 149);
  for (const id of OLD_29_FESTIVAL_IDS) {
    assert.ok(FESTIVAL_RECIPES.some((r) => r.id === id), `旧 29 道节庆菜缺失：${id}`);
  }
  const existingIds = new Set([...RECIPES, ...DLC_CUISINE_RECIPES].map((r) => r.id));
  const existingNames = new Set([...RECIPES, ...DLC_CUISINE_RECIPES].map((r) => r.name));
  const seenFestIds = new Set();
  const seenFestNames = new Set();
  const festivalIdSet = new Set(FESTIVALS.map((f) => f.id));

  // 严格食用原料白名单：35 种子 + 19 项可食养殖产出（按 cycleProductKind / harvestProductKind 排除 6 项 craft_mat）+ 4 种可食干货/调料
  const edibleAnimalIds = new Set(
    ANIMALS.flatMap((a) => [
      [a.cycleProductId, a.cycleProductKind],
      [a.harvestProductId, a.harvestProductKind],
    ])
      .filter(([id, kind]) => Boolean(id) && kind !== 'craft_mat')
      .map(([id]) => id),
  );
  const craftAnimalIds = ANIMALS.flatMap((a) => [
    [a.cycleProductId, a.cycleProductKind],
    [a.harvestProductId, a.harvestProductKind],
  ]).filter(([id, kind]) => Boolean(id) && kind === 'craft_mat').map(([id]) => id);
  assert.equal(edibleAnimalIds.size, 19);
  assert.deepEqual([...new Set(craftAnimalIds)].sort(), ['beeswax', 'goose_down', 'pearl', 'rabbit_fur', 'silk_cocoon', 'wool']);
  const validIngredients = new Set([
    ...SEEDS.map((s) => s.id),
    ...edibleAnimalIds,
    'chestnut', 'lily_dry', 'sweet_sauce', 'spice_pack',
  ]);

  for (const r of FESTIVAL_RECIPES) {
    assert.equal(existingIds.has(r.id), false, `菜谱 ID 冲突：${r.id}`);
    assert.equal(existingNames.has(r.name), false, `菜名冲突：${r.name}`);
    assert.equal(seenFestIds.has(r.id), false, `年菜内部 ID 重复：${r.id}`);
    assert.equal(seenFestNames.has(r.name), false, `年菜内部菜名重复：${r.name}`);
    seenFestIds.add(r.id);
    seenFestNames.add(r.name);
    assert.ok(r.festivalIds && r.festivalIds.length > 0, `年菜缺少 festivalIds：${r.id}`);
    for (const fid of r.festivalIds) assert.ok(festivalIdSet.has(fid), `年菜 ${r.id} 未知节庆 ${fid}`);
    for (const ing of r.ingredients) {
      for (const id of ing.anyOf) {
        assert.notEqual(id, 'lz_gourd_blank', '严禁把葫芦坯 craft_mat 当食材');
        assert.notEqual(id, 'bj_tuer_blank', '严禁把兔儿爷素坯 craft_mat 当食材');
        assert.ok(validIngredients.has(id), `年菜 ${r.id} 的食材 ID 不可食或不存在：${id}`);
      }
    }
  }

  // 全部 23 节逐节 >= 7 道，且冬至极少/元宵逐名硬断言
  for (const f of FESTIVALS) {
    const list = FESTIVAL_RECIPES.filter((r) => r.festivalIds?.includes(f.id));
    assert.ok(list.length >= 7, `${f.id} 节庆菜不足 7 道：${list.length}`);
  }
  assert.deepEqual(
    FESTIVAL_RECIPES.filter((r) => r.festivalIds?.includes('winter_solstice')).map((r) => r.name),
    ['冬至当归萝卜暖羊汤', '冬至三鲜白菜猪肉饺', '冬至羊肉胡萝卜暖饺', '冬至红糖酒酿糯米圆', '冬至板栗香菇糯米饭', '冬至白菜豆腐羊肉暖锅', '冬至赤豆甜粥', '冬至姜枣桂花暖饮'],
  );
  assert.deepEqual(
    FESTIVAL_RECIPES.filter((r) => r.festivalIds?.includes('lantern')).map((r) => r.name),
    ['桂花酒酿黑芝麻汤圆', '滚雪球五仁甜元宵', '红糖豆沙软糯元宵', '江南鲜肉汤圆', '金酥脆皮炸元宵', '金桔桂花酒酿小圆子', '花灯鸡丝彩蔬什锦羹', '元宵蜜枣八宝甜汤'],
  );

  // 非窗口期不列出任何年菜
  assert.equal(getActiveFestivalRecipes('2027-05-10').length, 0);
  // 腊八窗口（2027-01-15）应列出腊八全组 7 道并保留旧腊八粥
  const labaActive = getActiveFestivalRecipes('2027-01-15');
  const labaExpected = FESTIVAL_RECIPES.filter((r) => r.festivalIds?.includes('laba')).map((r) => r.id);
  assert.deepEqual(labaActive.map((r) => r.id).sort(), [...labaExpected].sort());
  assert.ok(labaActive.some((r) => r.id === 'fest_laba_porridge'));
});

const finishAct = (st, base, extraMs = 60_000) => {
  const act = st.activity;
  if (!act) return;
  const endMs = Date.parse(act.until);
  advance(st, new Date(Math.max(endMs, base.getTime()) + extraMs));
  st.activity = null;
};

test('④ 守岁水饺硬币/糖心/普通彩蛋确定性验证 + mode=store 不提前触发', () => {
  assert.equal(rollDumplingFortune(() => 0.05).kind, 'coin');
  assert.equal(rollDumplingFortune(() => 0.25).kind, 'sweet');
  assert.equal(rollDumplingFortune(() => 0.80).kind, 'plain');

  // mode='store' 严禁掷骰/发彩蛋/加 moodlet
  const stStore = freshState(new Date('2027-02-05T19:00:00+08:00'));
  stStore.job.certs.push('厨师证');
  stStore.money.cash = 100;
  stStore.money.ownCash = 100;
  stStore.vitals.energy = 80;
  stStore.pantry = makePantry(['wheat', 'pork', 'cabbage']);
  const rStore = applyCookRecipe(stStore, DUMPLING_RECIPE_ID, 'store', new Date('2027-02-05T19:00:00+08:00'), {
    customRecipes: FESTIVAL_RECIPES,
    rnd: () => 0.01,
    dateKey: '2027-02-05',
  });
  assert.equal(rStore.ok, true);
  assert.equal(rStore.dumplingFortune, undefined);
  assert.equal(stStore.moodlets.some((m) => m.source === 'fest_lucky_coin' || m.source === 'fest_sweet_dumpling'), false);

  // mode='eat' 命中硬币：不加钱，只加 moodlet + 情绪
  const runEat = (rndVal) => {
    const st = freshState(new Date('2027-02-05T19:00:00+08:00'));
    st.job.certs.push('厨师证');
    st.money.cash = 100;
    st.money.ownCash = 100;
    st.vitals.food = 40;
    st.vitals.fun = 50;
    st.pantry = makePantry(['wheat', 'pork', 'cabbage']);
    const cashBefore = st.money.cash;
    const base = new Date('2027-02-05T19:00:00+08:00');
    const res = applyCookRecipe(st, DUMPLING_RECIPE_ID, 'eat', base, {
      customRecipes: FESTIVAL_RECIPES,
      rnd: () => rndVal,
      dateKey: '2027-02-05',
    });
    assert.equal(res.ok, true);
    assert.equal(st.money.cash, cashBefore, '水饺彩蛋绝不直接增发现金');
    finishAct(st, base);
    return { st, res };
  };

  const c = runEat(0.05);
  assert.equal(c.res.dumplingFortune, 'coin');
  assert.equal(c.st.moodlets.some((m) => m.source === 'fest_lucky_coin'), true);

  const s = runEat(0.25);
  assert.equal(s.res.dumplingFortune, 'sweet');
  assert.equal(s.st.moodlets.some((m) => m.source === 'fest_sweet_dumpling'), true);
  assert.ok(s.st.vitals.fun >= 56, '完工后含甜饺彩头娱乐加成');

  const p = runEat(0.80);
  assert.equal(p.res.dumplingFortune, 'plain');
  assert.equal(p.st.moodlets.some((m) => m.source === 'fest_lucky_coin' || m.source === 'fest_sweet_dumpling'), false);
});

test('⑤ 年年有余红烧整鱼：mode=store 不写留余；吃下写留余；次日免耗材二段吃后清空且不再生成；超 36h 过期', () => {
  const eve = new Date('2027-02-05T19:00:00+08:00');
  const nextDay = new Date('2027-02-06T12:00:00+08:00');

  // store 不写入 fishSurplus
  const stStore = freshState(eve);
  stStore.job.certs.push('厨师证');
  stStore.skills.cooking = 45;
  stStore.money.cash = 100;
  stStore.money.ownCash = 100;
  stStore.vitals.energy = 80;
  stStore.pantry = makePantry(['mandarin_fish', 'scallion', 'soybean']);
  const rs = applyCookRecipe(stStore, WHOLE_FISH_RECIPE_ID, 'store', eve, {
    customRecipes: FESTIVAL_RECIPES,
    dateKey: '2027-02-05',
  });
  assert.equal(rs.ok, true, rs.reason);
  assert.equal(stStore.festivalState?.fishSurplus ?? null, null);

  // eat 写入第一段留余
  const st = freshState(eve);
  st.job.certs.push('厨师证');
  st.skills.cooking = 45;
  st.money.cash = 100;
  st.money.ownCash = 100;
  st.vitals.food = 40;
  st.pantry = makePantry(['mandarin_fish', 'scallion', 'soybean']);
  const re = applyCookRecipe(st, WHOLE_FISH_RECIPE_ID, 'eat', eve, {
    customRecipes: FESTIVAL_RECIPES,
    dateKey: '2027-02-05',
  });
  assert.equal(re.ok, true, re.reason);
  assert.equal(st.festivalState?.fishSurplus ?? null, null, '开工时尚未写入留余（完工才发）');
  const fishFinishMs = Date.parse(st.activity.until);
  finishAct(st, eve);
  assert.ok(st.festivalState?.fishSurplus);
  assert.equal(st.festivalState.fishSurplus.dateKey, '2027-02-05');
  assert.equal(st.festivalState.fishSurplus.expiresAtMs, fishFinishMs + FISH_SURPLUS_TTL_MS);

  // 次日空成品菜格、零燃料直接热吃二段留余整鱼
  st.activity = null;
  st.cookedDishes = [];
  st.vitals.food = 40;
  st.money.cash = 0;
  st.money.ownCash = 0;
  const r2 = applyEatCookedDish(st, '留余整鱼', nextDay, { dateKey: '2027-02-06' });
  assert.equal(r2.ok, true);
  assert.equal(r2.isFishSurplus, true);
  assert.equal(r2.minutes, 15);
  finishAct(st, nextDay);
  assert.equal(st.festivalState.fishSurplus, null, '吃完二段留余后必须清空且绝不再生成新留余');

  // 超 36h 过期清理（advance 与 normalize 双验证）
  const stExp = freshState(eve);
  stExp.festivalState = {
    fishSurplus: {
      dateKey: '2027-02-05',
      dishName: '年年有余红烧整鱼（留余半尾）',
      quality: 'good',
      expiresAtMs: eve.getTime() + 1000,
    },
  };
  const normExp = normalize(stExp, new Date(eve.getTime() + 2000));
  assert.equal(normExp.festivalState?.fishSurplus ?? undefined, undefined);
  advance(stExp, new Date(eve.getTime() + 5000));
  assert.equal(stExp.festivalState?.fishSurplus ?? null, null);
});

test('⑥ 除夕守岁精力托底 25、防生病防强睡、expiresAtMs 精确 24h、02:01 解除护盾', () => {
  const t0 = new Date('2027-02-05T23:20:00+08:00');
  const t1 = new Date('2027-02-05T23:30:00+08:00');
  const t2 = new Date('2027-02-06T01:30:00+08:00');
  const t3 = new Date('2027-02-06T02:01:00+08:00');

  const st = freshState(t0);
  st.vitals.energy = 10;
  st.vitals.food = 60;
  st.vitals.clean = 60;
  advance(st, t1, { rnd: () => 0.0 });
  assert.ok(st.vitals.energy >= 25, `除夕 23:30 精力应托底 25，实际 ${st.vitals.energy}`);
  assert.equal(st.conditions.some((c) => c.id === 'exhausted' || c.id === 'sleep_deprived'), false);
  assert.equal(st.asleepUntil, '');
  assert.equal(st.festivalState?.stayUpRecovery?.mult, 1.25);
  assert.equal(st.festivalState?.stayUpRecovery?.expiresAtMs, t1.getTime() + 24 * 3_600_000, 'expiresAtMs 须精确等于首次进入守岁窗 + 24h');

  // 初一 01:30 仍在守岁护盾内
  st.vitals.energy = 12;
  advance(st, t2, { rnd: () => 0.0 });
  assert.ok(st.vitals.energy >= 25, '初一 01:30 精力仍应托底 25');
  assert.equal(st.asleepUntil, '');

  // 初一 02:01 解除护盾，低精力恢复正常生病与强制入睡判定
  st.vitals.energy = 5;
  advance(st, t3, { rnd: () => 0.0 });
  assert.equal(isChuxiStayUpWindow('2027-02-06', 2).active, false);
  assert.equal(st.conditions.some((c) => c.id === 'exhausted'), true, '02:01 解除护盾后低精力应正常触发熬夜判定');
});

test('⑦ 次日 1.25x 补睡效率（24h 后归 1.0）+ 离线守岁夜豁免', () => {
  const measureSleepGain = (startIso, stayUpRecovery) => {
    const tStart = new Date(startIso);
    const tEnd = new Date(tStart.getTime() + 3_600_000);
    const st = freshState(tStart);
    st.vitals.energy = 20;
    st.vitals.food = 90;
    st.vitals.clean = 90;
    st.vitals.fun = 90;
    st.vitals.social = 90;
    st.asleepFrom = tStart.toISOString();
    st.asleepUntil = new Date(tStart.getTime() + 8 * 3_600_000).toISOString();
    if (stayUpRecovery) st.festivalState = { stayUpRecovery };
    const before = st.vitals.energy;
    advance(st, tEnd);
    return st.vitals.energy - before;
  };

  const t0 = '2027-02-06T03:00:00+08:00';
  const rec = {
    springDateKey: '2027-02-06',
    mult: 1.25,
    expiresAtMs: Date.parse(t0) + 24 * 3_600_000,
  };
  const baseGain = measureSleepGain(t0, null);
  const boostGain = measureSleepGain(t0, rec);
  assert.ok(baseGain > 0);
  assert.ok(Math.abs(boostGain / baseGain - 1.25) < 1e-4, `补睡效率应为 1.25x，实际 ${boostGain / baseGain}`);

  const expiredStart = new Date(rec.expiresAtMs + 1000).toISOString();
  const expiredBase = measureSleepGain(expiredStart, null);
  const expiredGain = measureSleepGain(expiredStart, rec);
  assert.ok(Math.abs(expiredGain / expiredBase - 1) < 1e-4, '超过 24h 后补睡效率应恢复 1.0x');

  // 离线 22:30–01:30 全在守岁窗，不误补睡
  assert.equal(
    offlineNightHours(Date.parse('2027-02-05T22:30:00+08:00'), Date.parse('2027-02-06T01:30:00+08:00'), { skipChuxiStayUp: true }),
    0,
  );
  // 离线 00:30–08:00 排除 00:00–02:00 后剩余 02:00–07:00 = 5h >= 4h，正常补睡
  assert.equal(
    offlineNightHours(Date.parse('2027-02-06T00:30:00+08:00'), Date.parse('2027-02-06T08:00:00+08:00'), { skipChuxiStayUp: true }),
    5,
  );
});

test('⑧ 除夕窗口围炉拜年：带年菜串门触发情绪奖励且同日不重复发奖；空手不发奖', async () => {
  const ctx = makeWorld({ nowIso: '2027-02-05T19:00:00+08:00' });
  try {
    await ctx.world.start(ctx.host);
    ctx.world.state.cookedDishes = [
      { id: 'd-1', recipeId: DUMPLING_RECIPE_ID, name: '守岁福气水饺', qty: 3, unitCost: 10, foodGain: 58, funGain: 18, tier: 'chef', quality: 'good', qualityLabel: '良品', cookedAt: '2027-02-05T18:00:00+08:00' },
    ];
    const socialTool = ctx.world.tools().find((t) => t.name === 'life_social');
    assert.ok(socialTool);
    const cozy0 = ctx.world.state.moodFacets?.cozy ?? 0;
    const pride0 = ctx.world.state.moodFacets?.pride ?? 0;

    // 空手拜年不发围炉彩头
    const ctxEmpty = makeWorld({ nowIso: '2027-02-05T19:00:00+08:00' });
    try {
      await ctxEmpty.world.start(ctxEmpty.host);
      const stEmpty = ctxEmpty.world.tools().find((t) => t.name === 'life_social');
      const rEmpty = await stEmpty.handler({ kind: 'visit', who: '街口茶铺阿婆' });
      assert.doesNotMatch(rEmpty.text, /围炉拜年彩头已记下/);
      assert.equal(ctxEmpty.world.state.festivalState?.reunionDoneDates ?? undefined, undefined);
    } finally {
      ctxEmpty.cleanup();
    }

    // 第一次带年菜拜年
    const r1 = await socialTool.handler({ kind: 'visit', who: '街口茶铺阿婆', gift: '守岁福气水饺' });
    assert.match(r1.text, /围炉拜年彩头已记下/);
    assert.ok((ctx.world.state.moodFacets?.cozy ?? 0) > cozy0);
    assert.ok((ctx.world.state.moodFacets?.pride ?? 0) > pride0);
    assert.deepEqual(ctx.world.state.festivalState?.reunionDoneDates, ['2027-02-05']);

    // 同日第二次带礼拜年不重复发围炉彩头
    ctx.world.state.activity = null;
    ctx.world.state.asleepUntil = '';
    const r2 = await socialTool.handler({ kind: 'visit', who: '社区书屋邻居', gift: '守岁福气水饺' });
    assert.doesNotMatch(r2.text, /围炉拜年彩头已记下/);
  } finally {
    ctx.cleanup();
  }
});

test('⑨ 面板只读卡片、帮助弹窗、节庆徽章与非窗口期零空占位 + 门禁合规', async () => {
  const bannerIn = buildFestivalBanner('2027-02-05', 23, {
    nowMs: Date.parse('2027-02-05T23:00:00+08:00'),
    stayUpRecoveryExpiresAtMs: Date.parse('2027-02-06T23:00:00+08:00'),
    fishSurplus: null,
    featuredRecipes: getActiveFestivalRecipes('2027-02-05'),
  });
  assert.ok(bannerIn);
  assert.equal(bannerIn.readOnly, true);
  assert.equal(bannerIn.stayUpGuardActive, true);
  assert.equal(bannerIn.stayUpRecoveryActive, true);

  const bannerOut = buildFestivalBanner('2027-05-10', 12, {
    nowMs: Date.parse('2027-05-10T12:00:00+08:00'),
    featuredRecipes: [],
  });
  assert.equal(bannerOut, undefined);

  const panelJs = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
  assert.match(panelJs, /now_festival_banner:/);
  assert.match(panelJs, /data-lf-card', 'festival-banner'/);
  assert.match(panelJs, /🏮 节庆/);

  const festSrc = readFileSync(new URL('../src/festivals.ts', import.meta.url), 'utf8');
  const festRecSrc = readFileSync(new URL('../src/festival-recipes.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(festSrc, FORBIDDEN_RE);
  assert.doesNotMatch(festRecSrc, FORBIDDEN_RE);
  assert.doesNotMatch(festSrc, /Intl\./);
  assert.doesNotMatch(festRecSrc, /Intl\./);
  assert.equal(existsSync(new URL('../data', import.meta.url)), false);

  const envMd = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8');
  assert.equal(envMd.replace(/\r/g, '').length, 3054);
});

test('⑩ 返修回归：离线 25h/3 天绝不重签 stayUpRecovery', () => {
  const enter = new Date('2027-02-05T23:30:00+08:00');
  const after25h = new Date(enter.getTime() + 25 * 3_600_000);
  const after3d = new Date(enter.getTime() + 72 * 3_600_000);

  // 场景 A：已在守岁窗签发过 → 离线 25h → 过期清空但 stayUpGrantedDates 保留，绝不重签
  const stA = freshState(new Date('2027-02-05T23:20:00+08:00'));
  stA.vitals.energy = 10;
  advance(stA, enter);
  assert.equal(stA.festivalState?.stayUpRecovery?.springDateKey, '2027-02-06');
  assert.deepEqual(stA.festivalState?.stayUpGrantedDates, ['2027-02-06']);

  advance(stA, after25h);
  assert.equal(stA.festivalState?.stayUpRecovery ?? null, null, '超过 24h 后必须清空过期补睡乘子且不重签');
  assert.deepEqual(stA.festivalState?.stayUpGrantedDates, ['2027-02-06']);

  advance(stA, after3d);
  assert.equal(stA.festivalState?.stayUpRecovery ?? null, null, '离线 3 天后同一年绝不重签');

  // 场景 B：未曾签发过，直接从除夕守岁窗一跳跨过 25h（now >= fromMs + 24h）→ 绝不签发
  const stB = freshState(enter);
  stB.vitals.energy = 40;
  advance(stB, after25h);
  assert.equal(stB.festivalState?.stayUpRecovery ?? null, null, '跨度 >= 24h 的离线跳变不应补签守岁乘子');

  // 场景 C：老档仅有已过期 stayUpRecovery 无 stayUpGrantedDates → normalize 保留去重键
  const stC = freshState(after25h);
  stC.festivalState = {
    stayUpRecovery: {
      springDateKey: '2027-02-06',
      mult: 1.25,
      expiresAtMs: enter.getTime() + 1000,
    },
  };
  const normC = normalize(stC, after25h);
  assert.equal(normC.festivalState?.stayUpRecovery ?? undefined, undefined);
  assert.deepEqual(normC.festivalState?.stayUpGrantedDates, ['2027-02-06']);
});

test('⑪ 返修回归：窗口内外年菜省略单价摆摊（life_stall）自动取参考价', async () => {
  for (const iso of ['2027-02-05T19:00:00+08:00', '2027-05-10T12:00:00+08:00']) {
    const ctx = makeWorld({ nowIso: iso });
    try {
      await ctx.world.start(ctx.host);
      ctx.world.state.money.cash = 200;
      ctx.world.state.money.ownCash = 200;
      ctx.world.state.vitals.energy = 80;
      ctx.world.state.cookedDishes = [
        {
          id: 'fest-dish-1',
          recipeId: DUMPLING_RECIPE_ID,
          name: '守岁福气水饺',
          qty: 2,
          unitCost: 10,
          foodGain: 58,
          funGain: 18,
          tier: 'chef',
          quality: 'common',
          qualityLabel: '普通',
          cookedAt: iso,
        },
      ];
      const stallTool = ctx.world.tools().find((t) => t.name === 'life_stall');
      assert.ok(stallTool);
      const res = await stallTool.handler({ item: '守岁福气水饺', stock: 1 });
      assert.match(res.text, /守岁福气水饺/, `${iso} 摆摊回执应包含菜名：${res.text}`);
      assert.match(res.text, /44/, `${iso} 省略单价应自动匹配参考价 44 元：${res.text}`);
    } finally {
      ctx.cleanup();
    }
  }
});

test('⑫ 返修回归：settleBeforeTool 触发年味 pushDeferred 且同日每节最多 1 条', async () => {
  const ctx = makeWorld({ nowIso: '2027-02-05T20:00:00+08:00' });
  try {
    await ctx.world.start(ctx.host);
    const statusTool = ctx.world.tools().find((t) => t.name === 'life_status');
    assert.ok(statusTool);
    await statusTool.handler({});
    const fest1 = ctx.deferred.filter((d) => d.spec?.type === 'life.festival');
    assert.equal(fest1.length, 1, '首次调工具应经 settleBeforeTool 推送 1 条年味搭车提示');
    const rendered = fest1[0].spec.render();
    assert.ok(rendered && rendered.text.includes('除夕'));

    // 同日再次调工具不得重复推送
    ctx.setNow('2027-02-05T21:00:00+08:00');
    await statusTool.handler({});
    const fest2 = ctx.deferred.filter((d) => d.spec?.type === 'life.festival');
    assert.equal(fest2.length, 1, '同日每节最多推送 1 条');
  } finally {
    ctx.cleanup();
  }
});

test('⑬ 返修回归：水饺彩蛋叠加正餐基础 moodFacets 总正增益 <= 10', () => {
  for (const [rndVal, expectedKind, expectedPosSum] of [
    [0.05, 'coin', 10],
    [0.25, 'sweet', 9],
    [0.80, 'plain', 4],
  ]) {
    const st = freshState(new Date('2027-02-05T19:00:00+08:00'));
    st.job.certs.push('厨师证');
    st.money.cash = 100;
    st.money.ownCash = 100;
    st.vitals.food = 40;
    st.moodFacets = { cozy: 50, focus: 50, pride: 50, fatigue: 40, gloom: 40 };
    st.pantry = makePantry(['wheat', 'pork', 'cabbage']);
    const res = applyCookRecipe(st, DUMPLING_RECIPE_ID, 'eat', new Date('2027-02-05T19:00:00+08:00'), {
      customRecipes: FESTIVAL_RECIPES,
      rnd: () => rndVal,
      dateKey: '2027-02-05',
    });
    assert.equal(res.ok, true);
    assert.equal(res.dumplingFortune, expectedKind);
    finishPendingMeal(st, st.activity?.pendingMeal, new Date('2027-02-05T19:00:00+08:00'));
    st.activity = null;
    const posSum = Math.max(0, st.moodFacets.cozy - 50)
      + Math.max(0, st.moodFacets.focus - 50)
      + Math.max(0, st.moodFacets.pride - 50);
    assert.equal(posSum, expectedPosSum, `${expectedKind} 分支正面 moodFacets 合计应为 ${expectedPosSum}，实际 ${posSum}`);
    assert.ok(posSum <= 10, `${expectedKind} 分支正面 moodFacets 不得超过 10`);
  }
});
