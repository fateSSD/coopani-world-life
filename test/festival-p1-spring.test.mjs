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
  // P3 节点默认不激活
  assert.deepEqual(resolveActiveFestivals('2027-09-15'), []);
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

test('③ 12 道岁末年菜查重 0 冲突，全部 anyOf 食材 ID 在 farm/ranch/recipes/town-life 中真实存在', () => {
  assert.equal(FESTIVAL_RECIPES.length, 12);
  const existingIds = new Set([...RECIPES, ...DLC_CUISINE_RECIPES].map((r) => r.id));
  const existingNames = new Set([...RECIPES, ...DLC_CUISINE_RECIPES].map((r) => r.name));
  const seenFestIds = new Set();
  const seenFestNames = new Set();

  const validIngredients = new Set([
    ...SEEDS.map((s) => s.id),
    ...ANIMALS.flatMap((a) => [a.cycleProductId, a.harvestProductId].filter(Boolean)),
    ...CITY_SPECIALTIES.map((sp) => sp.pantryId).filter(Boolean),
    ...RECIPES.flatMap((r) => r.ingredients.flatMap((ing) => ing.anyOf)),
  ]);

  for (const r of FESTIVAL_RECIPES) {
    assert.equal(existingIds.has(r.id), false, `菜谱 ID 冲突：${r.id}`);
    assert.equal(existingNames.has(r.name), false, `菜名冲突：${r.name}`);
    assert.equal(seenFestIds.has(r.id), false, `年菜内部 ID 重复：${r.id}`);
    assert.equal(seenFestNames.has(r.name), false, `年菜内部菜名重复：${r.name}`);
    seenFestIds.add(r.id);
    seenFestNames.add(r.name);
    assert.ok(r.festivalIds && r.festivalIds.length > 0, `年菜缺少 festivalIds：${r.id}`);
    for (const ing of r.ingredients) {
      for (const id of ing.anyOf) {
        assert.ok(validIngredients.has(id), `年菜 ${r.id} 的食材 ID 不存在：${id}`);
      }
    }
  }

  // 非窗口期不列出任何年菜
  assert.equal(getActiveFestivalRecipes('2027-05-10').length, 0);
  // 腊八仅命中腊八粥
  assert.deepEqual(getActiveFestivalRecipes('2027-01-15').map((r) => r.id), ['fest_laba_porridge']);
});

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
    const res = applyCookRecipe(st, DUMPLING_RECIPE_ID, 'eat', new Date('2027-02-05T19:00:00+08:00'), {
      customRecipes: FESTIVAL_RECIPES,
      rnd: () => rndVal,
      dateKey: '2027-02-05',
    });
    assert.equal(res.ok, true);
    assert.equal(st.money.cash, cashBefore, '水饺彩蛋绝不直接增发现金');
    return { st, res };
  };

  const c = runEat(0.05);
  assert.equal(c.res.dumplingFortune, 'coin');
  assert.equal(c.st.moodlets.some((m) => m.source === 'fest_lucky_coin'), true);

  const s = runEat(0.25);
  assert.equal(s.res.dumplingFortune, 'sweet');
  assert.equal(s.st.moodlets.some((m) => m.source === 'fest_sweet_dumpling'), true);
  assert.equal(s.st.vitals.fun, 56);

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
  assert.ok(st.festivalState?.fishSurplus);
  assert.equal(st.festivalState.fishSurplus.dateKey, '2027-02-05');
  assert.equal(st.festivalState.fishSurplus.expiresAtMs, eve.getTime() + FISH_SURPLUS_TTL_MS);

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

  const panelJs = readFileSync(new URL('../web/panel-3.12.0.js', import.meta.url), 'utf8');
  assert.match(panelJs, /now_festival_banner:/);
  assert.match(panelJs, /data-lf-card', 'festival-banner'/);
  assert.match(panelJs, /🏮 节庆限定/);

  const festSrc = readFileSync(new URL('../src/festivals.ts', import.meta.url), 'utf8');
  const festRecSrc = readFileSync(new URL('../src/festival-recipes.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(festSrc, FORBIDDEN_RE);
  assert.doesNotMatch(festRecSrc, FORBIDDEN_RE);
  assert.doesNotMatch(festSrc, /Intl\./);
  assert.doesNotMatch(festRecSrc, /Intl\./);
  assert.equal(existsSync(new URL('../data', import.meta.url)), false);

  const envMd = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8');
  assert.equal(envMd.length, 3004);
});
