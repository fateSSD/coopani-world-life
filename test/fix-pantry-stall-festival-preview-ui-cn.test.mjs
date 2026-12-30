import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { evaluateStallPlan, findStallSingleQuality } from '../src/farm.ts';
import { FESTIVAL_DATES, getUpcomingFestivals, resolveActiveFestivals, resolveFestivalWindowForIds } from '../src/festivals.ts';
import { FESTIVAL_RECIPES, buildAllFestivalRecipeGroups, buildUpcomingFestivalRecipePreviews } from '../src/festival-recipes.ts';
import { applyCookRecipe, freshState } from '../src/state.ts';
import { LifeWorld } from '../src/world.ts';

function mkWorld(nowIso = '2026-12-27T12:00:00+08:00', cfgExtra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'life-fix-3-'));
  const now = new Date(nowIso);
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, ...cfgExtra },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => now,
  });
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    pushDeferred: () => {},
    store: {},
    drainPendingEvents: async () => [],
  };
  return { dir, world, host, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('需求 1：农产同名绑定堆不连坐 + 早市混存反例必拦截 + 中文品质名', () => {
  const now = new Date('2026-12-27T12:00:00+08:00');
  const s = freshState(now);
  s.money.cash = 500;
  s.money.ownCash = 500;
  s.vitals.energy = 90;

  // 1a) 58 份自家 home-grown 巨峰紫葡萄 + 1 份 town-buy(nonResellable: true) 混存 -> 正常放行
  s.pantry = [
    {
      id: 'p-home-1',
      itemId: 'grape',
      name: '巨峰紫葡萄',
      qty: 58,
      kind: 'fruit',
      origin: 'home-grown',
      quality: 'good',
      qualityLabel: '良品',
      unitCost: 3,
      acquiredAt: now.toISOString(),
    },
    {
      id: 'p-bound-1',
      itemId: 'grape',
      name: '巨峰紫葡萄',
      qty: 1,
      kind: 'fruit',
      origin: 'town-buy',
      nonResellable: true,
      quality: 'common',
      qualityLabel: '普通',
      unitCost: 5,
      acquiredAt: now.toISOString(),
    },
  ];
  const planOk = evaluateStallPlan(s, {
    item: '巨峰紫葡萄',
    price: 12,
    stock: 5,
    freshVeg: true,
    category: 'produce',
    payCurrency: 'whale',
  });
  assert.equal(planOk.ok, true, `自家有 58 份时不应被 1 份绑定堆连坐拒单：${planOk.reason}`);
  assert.equal(planOk.pantryUsed, 5);

  // 1b) 关键反例：1 份绑定 + 5 份早市买来（非 home-grown）+ 0 份自产 -> 绝不可绕过拦截落入早市现批分支
  const sCounter = freshState(now);
  sCounter.money.cash = 500;
  sCounter.money.ownCash = 500;
  sCounter.vitals.energy = 90;
  sCounter.pantry = [
    {
      id: 'p-bound-only',
      itemId: 'grape',
      name: '巨峰紫葡萄',
      qty: 1,
      kind: 'fruit',
      origin: 'town-buy',
      nonResellable: true,
      unitCost: 5,
      acquiredAt: now.toISOString(),
    },
    {
      id: 'p-market-5',
      itemId: 'grape',
      name: '巨峰紫葡萄',
      qty: 5,
      kind: 'fruit',
      origin: 'market',
      unitCost: 4,
      acquiredAt: now.toISOString(),
    },
  ];
  const planBlocked = evaluateStallPlan(sCounter, {
    item: '巨峰紫葡萄',
    price: 12,
    stock: 3,
    freshVeg: true,
    category: 'produce',
  });
  assert.equal(planBlocked.ok, false, '0 自产 + 1 绑定 + 5 早市时必须拦截，不得落入早市现批');
  assert.match(planBlocked.reason ?? '', /已绑定为仅限自用，不可二次转卖/);
  assert.doesNotMatch(planBlocked.reason ?? '', /nonResellable|街坊手作/);

  // 1c) food 分支：仅有绑定堆且无成品菜/无其他可售原料 -> 同样拦截
  const sFood = freshState(now);
  sFood.money.cash = 500;
  sFood.money.ownCash = 500;
  sFood.vitals.energy = 90;
  sFood.pantry = [
    {
      id: 'p-food-bound',
      itemId: 'grape',
      name: '巨峰紫葡萄',
      qty: 1,
      kind: 'fruit',
      origin: 'town-buy',
      nonResellable: true,
      unitCost: 5,
      acquiredAt: now.toISOString(),
    },
  ];
  const foodBlocked = evaluateStallPlan(sFood, {
    item: '巨峰紫葡萄',
    price: 12,
    stock: 1,
    freshVeg: false,
    category: 'food',
  });
  assert.equal(foodBlocked.ok, false);
  assert.match(foodBlocked.reason ?? '', /已绑定为仅限自用，不可二次转卖/);

  // 1c-2) P1 对抗回归：1 份绑定「街坊桂花糕」+ 1 份无关可售「有机小青菜」在元摊位 food 分支必须拦截
  const sFoodBypass = freshState(now);
  sFoodBypass.money.cash = 500;
  sFoodBypass.money.ownCash = 500;
  sFoodBypass.vitals.energy = 90;
  sFoodBypass.pantry = [
    {
      id: 'p-cake-bound',
      itemId: 'osmanthus_cake',
      name: '街坊桂花糕',
      qty: 1,
      kind: 'snack',
      origin: 'town-buy',
      nonResellable: true,
      unitCost: 6,
      acquiredAt: now.toISOString(),
    },
    {
      id: 'p-veg-unrelated',
      itemId: 'bok_choy',
      name: '有机小青菜',
      qty: 1,
      kind: 'veg',
      origin: 'home-grown',
      freshVeg: true,
      unitCost: 2,
      acquiredAt: now.toISOString(),
    },
  ];
  const foodBypassBlocked = evaluateStallPlan(sFoodBypass, {
    item: '街坊桂花糕',
    price: 12,
    stock: 1,
    freshVeg: false,
    category: 'food',
  });
  assert.equal(foodBypassBlocked.ok, false, '无关可售食材不得绕过绑定商品拦截');
  assert.match(foodBypassBlocked.reason ?? '', /已绑定为仅限自用，不可二次转卖/);
  assert.doesNotMatch(foodBypassBlocked.reason ?? '', /nonResellable/);

  // 1c-3) 同名可售成品菜 / 同名可售储物篮堆 + 同名绑定堆仍正常放行不连坐
  const sFoodWithCooked = structuredClone(sFoodBypass);
  sFoodWithCooked.cookedDishes = [
    { id: 'cd-cake-1', recipeId: 'osmanthus_cake', name: '街坊桂花糕', qty: 1, foodGain: 20, funGain: 10, unitCost: 5, suggestedPrice: 12, cookedAt: now.toISOString() },
  ];
  const foodCookedOk = evaluateStallPlan(sFoodWithCooked, {
    item: '街坊桂花糕',
    price: 12,
    stock: 1,
    freshVeg: false,
    category: 'food',
  });
  assert.equal(foodCookedOk.ok, true, '同名可售成品菜不应被绑定堆连坐');

  const sFoodWithSellablePan = structuredClone(sFoodBypass);
  sFoodWithSellablePan.pantry.push({
    id: 'p-cake-sellable',
    itemId: 'osmanthus_cake',
    name: '街坊桂花糕',
    qty: 1,
    kind: 'snack',
    origin: 'home-grown',
    unitCost: 5,
    acquiredAt: now.toISOString(),
  });
  const foodPanOk = evaluateStallPlan(sFoodWithSellablePan, {
    item: '街坊桂花糕',
    price: 12,
    stock: 1,
    freshVeg: false,
    category: 'food',
  });
  assert.equal(foodPanOk.ok, true, '同名可售储物篮堆不应被绑定堆连坐');

  // 1d) findStallSingleQuality 映射中文品质名且不把旧批无品质与显式 common 合并成单批可售量
  const multiQ = findStallSingleQuality(
    [
      { id: 'q1', itemId: 'grape', name: '巨峰紫葡萄', qty: 2, origin: 'home-grown', quality: 'common', unitCost: 3, acquiredAt: now.toISOString() },
      { id: 'q2', itemId: 'grape', name: '巨峰紫葡萄', qty: 3, origin: 'home-grown', quality: 'good', unitCost: 3, acquiredAt: now.toISOString() },
    ],
    4,
    { homeOnly: true, resellableOnly: true, ingredientIds: ['grape'] },
  );
  assert.equal(multiQ.ok, false);
  assert.match(multiQ.reason ?? '', /普通×2、良品×3/);
  assert.doesNotMatch(multiQ.reason ?? '', /common|good/);

  const mergedCommonQ = findStallSingleQuality(
    [
      { id: 'qm1', itemId: 'grape', name: '巨峰紫葡萄', qty: 10, origin: 'home-grown', unitCost: 3, acquiredAt: now.toISOString() },
      { id: 'qm2', itemId: 'grape', name: '巨峰紫葡萄', qty: 10, origin: 'home-grown', quality: 'common', unitCost: 3, acquiredAt: now.toISOString() },
    ],
    15,
    { homeOnly: true, resellableOnly: true, ingredientIds: ['grape'] },
  );
  assert.equal(mergedCommonQ.ok, false);
  assert.match(mergedCommonQ.reason ?? '', /普通\(旧批无品质\)×10/);
  assert.match(mergedCommonQ.reason ?? '', /普通\(显式\)×10/);
  assert.doesNotMatch(mergedCommonQ.reason ?? '', /普通×20|普通×10、普通×10|common|good/);
});

test('需求 2：2026 跨年夜补齐 + 非节庆期显式拒绝烹饪 + 14 天双侧预告与 149 道图鉴（旧 29 保留 + 节窗/菜窗分列）', async () => {
  // 2a) 2026 跨年夜历法与窗口
  assert.equal(FESTIVAL_DATES.new_years_eve[2026], '2026-12-31');
  const winNye = resolveFestivalWindowForIds(['new_years_eve', 'new_year'], '2026-12-27');
  assert.equal(winNye.isActive, false);
  assert.equal(winNye.daysLeft, 4);
  assert.equal(winNye.windowText, '12-30～01-02');
  assert.ok(resolveActiveFestivals('2026-12-30').some((h) => h.def.id === 'new_years_eve'));
  const up27 = getUpcomingFestivals('2026-12-27', 2);
  assert.equal(up27[0].id, 'new_years_eve');
  assert.equal(up27[0].daysLeft, 4);

  // 2b) 显式烹饪门禁：直接调用 applyCookRecipe 也在非节庆期拒绝
  const grapeDrink = FESTIVAL_RECIPES.find((r) => r.id === 'fest_nye_twelve_grapes');
  assert.ok(grapeDrink);
  const s = freshState(new Date('2026-12-27T12:00:00+08:00'));
  s.money.cash = 500;
  s.money.ownCash = 500;
  s.pantry = [
    { id: 'g1', itemId: 'grape', name: '巨峰紫葡萄', qty: 5, kind: 'fruit', origin: 'home-grown', unitCost: 3, acquiredAt: '2026-12-27T00:00:00Z' },
    { id: 'm1', itemId: 'mint', name: '清凉薄荷', qty: 5, kind: 'herb', origin: 'home-grown', unitCost: 2, acquiredAt: '2026-12-27T00:00:00Z' },
  ];
  const cookRefused = applyCookRecipe(s, grapeDrink.name, 'eat', new Date('2026-12-27T12:00:00+08:00'), {
    customRecipes: [grapeDrink],
    dateKey: '2026-12-27',
  });
  assert.equal(cookRefused.ok, false);
  assert.match(cookRefused.reason ?? '', /是节庆限定菜，仅在 12-30～01-02 开放烹饪，现在可以先提前备齐材料/);

  // 2c) 14 天预告与全部 149 道图鉴（旧 29 子集仍在）
  const upcoming = buildUpcomingFestivalRecipePreviews(s, '2026-12-27', 14);
  assert.ok(upcoming.some((r) => r.id === 'fest_nye_twelve_grapes' && r.openForCooking === false));
  const groups = buildAllFestivalRecipeGroups(s, '2026-12-27');
  const totalCount = groups.reduce((acc, g) => acc + g.recipes.length, 0);
  assert.equal(totalCount, 149, `全年节庆图鉴总数应严格为 149，实际 ${totalCount}`);
  const allGroupDishIds = new Set(groups.flatMap((g) => g.recipes.map((r) => r.id)));
  for (const oldId of ['fest_laba_porridge', 'fest_nye_twelve_grapes', 'fest_winter_solstice_mutton_soup']) {
    assert.ok(allGroupDishIds.has(oldId), `旧 29 子集应保留：${oldId}`);
  }

  // 2d) LifeWorld 端到端：status / menu / browse(festivals) / cook 拒单 / career 快照不混入 c.recipes
  const { world, host, cleanup } = mkWorld('2026-12-27T12:00:00+08:00');
  try {
    await world.start(host);
    const tools = world.tools();
    const stRes = await tools.find((t) => t.name === 'life_status').handler({});
    assert.match(stRes.text, /节庆预告：距「跨年夜」还有 4 天，可提前备料/);

    const menuRes = await tools.find((t) => t.name === 'life_cook').handler({ action: 'menu' });
    assert.match(menuRes.text, /【即将到来节庆菜谱·可提前备料（过节开放烹饪）】/);
    assert.match(menuRes.text, /跨年十二颗紫葡萄许愿饮/);

    const browseRes = await tools.find((t) => t.name === 'life_cook').handler({ action: 'browse', category: 'festivals' });
    assert.match(browseRes.text, /独立共 149 道/);
    assert.match(browseRes.text, /◆ 跨年夜\(new_years_eve\) 7道｜节窗12-30～01-01\[距正日4天\]｜跨节菜窗12-30～01-02\[未开\]/);
    assert.match(browseRes.text, /跨年十二颗紫葡萄许愿饮/);
    const browseDetail = await tools.find((t) => t.name === 'life_cook').handler({ action: 'browse', category: 'festivals:new_years_eve' });
    assert.match(browseDetail.text, /【节庆菜谱详情 · 跨年夜（new_years_eve）· 本节 7 道 \/ 全年独立共 149 道】/);
    assert.match(browseDetail.text, /^节庆组窗口：/m);
    assert.match(browseDetail.text, /^跨节共享菜窗口：/m);
    assert.match(browseDetail.text, /跨年十二颗紫葡萄许愿饮\[家常\]/);

    const cookToolRes = await tools.find((t) => t.name === 'life_cook').handler({ action: 'cook', recipe: '跨年十二颗紫葡萄许愿饮' });
    assert.match(cookToolRes.text, /是节庆限定菜，仅在 12-30～01-02 开放烹饪/);

    const snapNow = world.panelSnapshot(new Date('2026-12-27T12:00:00+08:00'));
    const snapCareer = await world.panelInvoke('career', 'snapshot');
    const c = snapCareer.career;
    assert.ok(Array.isArray(c.upcomingFestivalRecipes) && c.upcomingFestivalRecipes.length > 0);
    assert.equal(c.recipes.some((r) => r.id === 'fest_nye_twelve_grapes'), false, '未开放节庆菜严禁混入 c.recipes');
    assert.equal(c.allFestivalRecipes.reduce((acc, g) => acc + g.recipes.length, 0), 149);
    assert.ok(snapNow.uiV2.upcomingFestivals[0].recipeCount >= 2);
  } finally {
    await world.stop();
    cleanup();
  }
});

test('需求 3：panel-3.17.1-cdcaefce3fb7.js 与 src/ui-v2.ts 零裸英文/禁词残留回归', () => {
  const panel = readFileSync(new URL('../web/panel-3.17.1-cdcaefce3fb7.js', import.meta.url), 'utf8');
  const uiV2 = readFileSync(new URL('../src/ui-v2.ts', import.meta.url), 'utf8');
  const lines = panel.split('\n');

  const bannedVisible = [
    '报 bug ↗',
    '惬意 cozy',
    '专注 focus',
    '成就感 pride',
    '疲惫 fatigue',
    '郁闷 gloom',
    '长期目标 goal：',
    '常态 habit',
    '在留意 watch',
    '生活想头 want',
    'JOURNEY_IMAGE_KEY',
    'API Format workflow JSON',
    '<dataDir>/life-photos',
    '（direction，可选）',
    '使用 LKG ',
    '+0 tok',
    '{dataDir}/artifacts/',
    '（DLC 店主）',
    '田园与小店 DLC',
    '二期 DLC',
    'life_buy 的 source="shop"',
    'life_item_use 自用激活',
    'gig_id:${g.id}',
    'shop_id:${sp.id}',
    'tripId:${tripIdNow}',
    '{dataDir}/mods',
    '同步 homeCity ',
    '设置 homeCity ',
    '正餐独立增益 和膳食点数',
    'from ownCash',
  ];
  const nonCommentPanel = lines
    .filter((l, idx) => {
      const t = l.trim();
      return idx + 1 !== 2231 && !t.startsWith('*') && !t.startsWith('//') && !t.startsWith('/*');
    })
    .join('\n');
  for (const s of bannedVisible) {
    assert.equal(nonCommentPanel.includes(s), false, `panel-3.17.1-cdcaefce3fb7.js 仍残留裸英文或旧文案：${s}`);
  }

  // 检查非注释/非兼容行无「她」/芦花塘/🪙
  for (let i = 0; i < lines.length; i++) {
    const ln = i + 1;
    const t = lines[i].trim();
    if (ln === 2231 || t.startsWith('*') || t.startsWith('//') || t.startsWith('/*')) continue;
    assert.doesNotMatch(lines[i], /她|\b(she|her|hers)\b|芦花塘|🪙/, `panel-3.17.1-cdcaefce3fb7.js:${ln} 命中禁词：${t}`);
  }
  assert.doesNotMatch(uiV2, /芦花塘|她|\b(she|her|hers)\b|🪙/, 'src/ui-v2.ts 不得残留禁词或旧地名兜底');
});
