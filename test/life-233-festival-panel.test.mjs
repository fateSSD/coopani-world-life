import test from 'node:test';
import assert from 'node:assert/strict';
import { advance } from '../src/state.ts';
import { applyCookRecipe, applyResolvedCookRecipe } from '../src/recipes.ts';
import { FESTIVAL_RECIPES } from '../src/festival-recipes.ts';
import { DRINK, SOBA, openKitchen } from './life-233-kitchen-fixture.mjs';

const names = {
  winter_solstice: [
    '冬至当归萝卜暖羊汤', '冬至三鲜白菜猪肉饺', '冬至羊肉胡萝卜暖饺', '冬至红糖酒酿糯米圆',
    '冬至板栗香菇糯米饭', '冬至白菜豆腐羊肉暖锅', '冬至赤豆甜粥', '冬至姜枣桂花暖饮',
  ],
  lantern: [
    '桂花酒酿黑芝麻汤圆', '滚雪球五仁甜元宵', '红糖豆沙软糯元宵', '江南鲜肉汤圆',
    '金酥脆皮炸元宵', '金桔桂花酒酿小圆子', '花灯鸡丝彩蔬什锦羹', '元宵蜜枣八宝甜汤',
  ],
};

for (const [day, expected] of [
  ['2026-12-27', 'new_years_eve'], ['2027-01-02', 'new_year'], ['2027-02-06', 'spring_festival'],
  ['2027-02-20', 'lantern'], ['2027-12-22', 'winter_solstice'], ['2029-12-30', 'new_years_eve'],
]) {
  test(day + ' · 真实厨房快照、首页、工具的节窗与整方选料一致', async (t) => {
    const { world, snapshot, call, close } = await openKitchen(day, { stocked: day !== '2027-02-06' });
    t.after(close);
    const before = structuredClone(world.state.pantry);
    const { career: c } = await snapshot();
    const { uiV2 } = await snapshot('now');
    const a = c.festivalAtlas;
    assert.equal(a.dateKey, day);
    assert.equal(a.totalFestivals, 23);
    assert.equal(new Set(a.groups.map(g => g.festivalId)).size, 23);
    assert.equal(a.groups.length, 23);
    assert.equal(a.groups[0].festivalId, expected);
    assert.equal(a.totalUniqueDishes, 149);
    assert.equal(uiV2.festivalDishCount, 149);
    const allIds = a.groups.flatMap(g => g.recipes.map(r => r.id));
    assert.equal(new Set(allIds).size, 149);
    assert.ok(allIds.length > 149);
    const active = new Map(c.recipes.map(r => [r.id, r]));
    assert.equal(active.size, c.recipes.length);
    for (const g of a.groups) {
      const expectedIds = FESTIVAL_RECIPES.filter(r => r.festivalIds.includes(g.festivalId)).map(r => r.id);
      assert.deepEqual(g.recipes.map(r => r.id).sort(), [...new Set(expectedIds)].sort());
      assert.equal(g.dishCount, new Set(expectedIds).size);
      if (names[g.festivalId]) assert.deepEqual(g.recipes.map(r => r.name).sort(), [...names[g.festivalId]].sort());
      for (const r of g.recipes) {
        assert.equal(r.openForCooking, active.has(r.id), r.name);
        assert.equal(r.canCook, active.get(r.id)?.canCook ?? false, r.name);
        if (r.openForCooking) {
          const { ingredients, missingLabels } = active.get(r.id);
          assert.deepEqual(r.missingLabels, missingLabels);
          const stock = rows => rows.map(({ hint, ...rest }) => rest);
          assert.deepEqual(stock(r.ingredients), stock(ingredients));
        }
      }
    }
    const overview = await call({ action: 'browse', category: 'festivals' });
    assert.ok(overview.length <= 3000);
    assert.equal((overview.match(/^◆ /gm) ?? []).length, 23);
    assert.match(overview, /独立共 149 道/);
    const menu = await call({ action: 'menu' });
    assert.ok(menu.includes(`菜谱共 ${c.recipes.length} 道，材料齐备可做 ${c.recipes.filter(r => r.canCook).length} 道`));
    assert.equal(c.upcomingFestivalRecipes.length, Math.min(8, c.upcomingFestivalRecipeCount));
    assert.equal((menu.match(/^- .*开放窗口 /gm) ?? []).length, c.upcomingFestivalRecipes.length);
    for (const r of c.upcomingFestivalRecipes) {
      assert.ok(menu.includes(r.name) && !active.has(r.id) && !r.canCook);
      assert.ok(r.daysLeft > 0 && r.daysLeft <= 14);
    }
    if (day === '2026-12-27') {
      assert.ok(c.upcomingFestivalRecipeCount > 8);
      assert.equal(uiV2.upcomingFestivals[0].name, '跨年夜');
      assert.equal(active.has(DRINK), false);
    }
    if (names[expected]) {
      const detail = await call({ action: 'browse', category: 'festivals:' + expected });
      assert.ok(detail.length <= 2500);
      for (const name of names[expected]) assert.ok(detail.includes(name), name);
      assert.equal(uiV2.festivalBanner.phaseLabel, '正日');
    }
    if (day === '2027-01-02' || day === '2027-02-06') {
      const id = day === '2027-01-02' ? 'new_years_eve' : 'xiaonian_north';
      const group = a.groups.find(g => g.festivalId === id);
      assert.equal(group.festivalOpen, false);
      assert.equal(group.festivalPhase, 'after');
      assert.equal(group.hasCrossFestivalOpenDishes, true);
      assert.equal(group.sharedOpen, true);
      assert.equal(group.openSharedDishCount, group.recipes.filter(r => r.openForCooking).length);
      const detail = await call({ action: 'browse', category: 'festivals:' + id });
      assert.ok(detail.includes('节庆组窗口：' + group.festivalWindowText));
      assert.ok(detail.includes('跨节共享菜窗口：' + group.sharedWindowText));
      assert.match(detail, /本节庆窗口已闭，组内跨节共享菜开放中/);
      if (day === '2027-02-06') assert.ok(group.recipes.every(r => !r.canCook && r.missingLabels.length));
    }
    assert.deepEqual(world.state.pantry, before);
  });
}

test('同一瞬间两地的真实广播、正日提示、图鉴与工具按当地日归属', async (t) => {
  for (const [timezone, day, id] of [
    ['Asia/Shanghai', '2027-02-06', 'spring_festival'], ['America/Los_Angeles', '2027-02-05', 'chuxi'],
  ]) {
    const { snapshot, call, close } = await openKitchen('2027-02-05T16:30:00Z', { timezone });
    t.after(close);
    const { career, uiV2 } = await snapshot();
    assert.equal(career.festivalAtlas.dateKey, day);
    assert.equal(uiV2.festivalBanner.id, id);
    assert.equal(uiV2.festivalBanner.phaseLabel, '正日');
    const chuxi = career.festivalAtlas.groups.find(g => g.festivalId === 'chuxi');
    assert.equal(chuxi.festivalOpen, id === 'chuxi');
    const text = await call({ action: 'browse', category: 'festivals:除夕' });
    assert.ok(text.includes(id === 'chuxi' ? '本节庆窗口开放中' : '本节庆窗口已闭'));
  }
});

for (const mode of ['store', 'eat']) {
  test('下厨 ' + mode + ' · 显式 ID、整方实扣与闲暇燃料护栏共用一条配方', async (t) => {
    const { world, now, deferred, snapshot, call, close } = await openKitchen('2027-01-02', {
      stocked: true, cfg: { curiosityHeartbeatMode: 'active', curiositySingleSpendCap: 1 },
    });
    t.after(close);
    world.state.wants = [{ id: 'idle', what: '去拍照', scale: 'small', kind: 'thing', since: new Date(now - 36e6).toISOString(), note: '' }];
    await world.tick();
    const event = deferred.find(item => item.type === 'life.curiosity');
    assert.ok(event?.render());
    world.onEventsSettled([{ type: event.type, cursor: 1, meta: event.meta }], 'delivered');
    const group = (await snapshot()).career.festivalAtlas.groups.find(g => g.festivalId === 'new_years_eve');
    const drink = group.recipes.find(r => r.id === DRINK);
    assert.equal(drink.canCook, true);
    assert.equal(drink.ingredients[1].defaultPick[0].itemId, 'mint');
    const before = structuredClone(world.state.pantry);
    const cook = args => call({ action: 'cook', mode, ...args });
    assert.match(await cook({ recipe: DRINK, recipeId: SOBA }), /护栏.*2\.00/);
    assert.match(await cook({ recipe: DRINK, recipeId: 'id:unknown' }), /没找到/);
    assert.match(await cook({ recipe: DRINK, ingredientChoices: { 无此槽: 'mint' } }), /未|不|无效|原料/);
    assert.deepEqual(world.state.pantry, before);
    assert.equal(world.state.money.cash, 900);
    assert.equal(world.state.activity, null);
    assert.ok(!(world.state.curiositySpendReservations || []).some(r => r.status === 'active'));
    const text = await cook({ recipe: SOBA, recipeId: DRINK });
    assert.match(text, /清凉薄荷\[精品\]×1/);
    assert.equal(world.state.pantry.length, 1);
    assert.equal(world.state.pantry[0].itemId, 'honey');
    const act = world.state.activity;
    if (mode === 'eat') {
      assert.equal(act.pendingMeal.mealBuff.recipeId, DRINK);
      assert.equal(act.walletScope, 'own_only');
      const ticket = world.state.curiositySpendReservations.find(r => r.reservationId === act.curiosityReservationId);
      assert.equal(ticket.amountCents, 100);
      assert.equal(world.state.money.ownCash, 400);
    } else {
      const dish = act.pendingCraft.cookedDish;
      assert.equal(dish.recipeId, DRINK);
      assert.equal(dish.unitCost, 5, '葡萄 5 + 薄荷 4 + 油盐 1，分成两份');
      assert.equal(dish.qty, 2);
      assert.equal(world.state.money.ownCash, 399);
    }
    advance(world.state, new Date(Date.parse(act.until) + 1000));
    assert.equal(world.state.money.ownCash, 399);
    assert.equal(world.state.money.allowanceCash, 500);
    assert.equal(world.state.curiositySpendBuckets['2027-01-02'], 100);
    if (mode === 'store') assert.equal(world.state.cookedDishes[0].recipeId, DRINK);
    else assert.equal(world.state.activeMealBuff.recipeId, DRINK);
  });
}

for (const mode of ['eat', 'store']) {
  test('跨节共享菜 ' + mode + ' · 空值、错误类型和冲突在预占和扣料前拒绝，指定品质按显式 ID 落地', async (t) => {
    const { world, now, deferred, call, close } = await openKitchen('2027-01-02', {
      stocked: true, cfg: { curiosityHeartbeatMode: 'active', curiositySingleSpendCap: 1 },
    });
    t.after(close);
    world.state.wants = [{ id: 'idle', what: '去拍照', scale: 'small', kind: 'thing', since: new Date(now - 36e6).toISOString(), note: '' }];
    await world.tick();
    const event = deferred.find(item => item.type === 'life.curiosity');
    assert.ok(event?.render());
    world.onEventsSettled([{ type: event.type, cursor: 1, meta: event.meta }], 'delivered');
    assert.ok(world.isInCuriosityIdleWindow(now));
    const state = world.state;
    const recipe = FESTIVAL_RECIPES.find(r => r.id === DRINK);
    const before = structuredClone(state.pantry);
    const choose = ingredientChoices => call({ action: 'cook', recipe: SOBA, recipeId: DRINK, mode, ingredientChoices });
    for (const ingredientChoices of [null, '普通', 1, [], {}, { 1: null }, { 1: 'mint:错误' }, { 1: 'mint:精品', mint: 'honey' }]) {
      const opts = { ingredientChoices, dateKey: '2027-01-02', strictHome: true };
      const direct = applyCookRecipe(state, SOBA, mode, now, { ...opts, recipeId: DRINK, customRecipes: FESTIVAL_RECIPES });
      const resolved = applyResolvedCookRecipe(state, recipe, mode, now, opts);
      for (const r of [direct, resolved]) {
        assert.equal(r.ok, false);
        assert.equal(r.paid, 0);
        assert.match(r.reason, /ingredientChoices|选料|品质|冲突/);
      }
      assert.match(await choose(ingredientChoices), /ingredientChoices|选料|品质|冲突/);
      assert.deepEqual(world.state.pantry, before);
      assert.equal(world.state.activity ?? null, null);
      assert.equal(world.state.money.ownCash, 400);
      assert.equal(world.state.money.allowanceCash, 500);
      assert.deepEqual(world.state.curiositySpendBuckets ?? {}, {});
      assert.deepEqual(world.state.curiositySpendReservations ?? [], []);
      assert.equal(world.state.cookedDishes?.length ?? 0, 0);
    }
    const text = await choose({ 1: 'honey:普通' });
    assert.match(text, /百花蜜/);
    assert.deepEqual(world.state.pantry.map(p => p.itemId), ['mint']);
    const act = world.state.activity;
    if (mode === 'eat') {
      assert.equal(act.pendingMeal.mealBuff.recipeId, DRINK);
      assert.equal(world.state.money.ownCash, 400);
      assert.equal(world.state.curiositySpendReservations.find(r => r.reservationId === act.curiosityReservationId).amountCents, 100);
    } else {
      assert.equal(act.pendingCraft.cookedDish.recipeId, DRINK);
      assert.equal(act.pendingCraft.cookedDish.unitCost, 4);
      assert.equal(world.state.money.ownCash, 399);
    }
    advance(world.state, new Date(Date.parse(act.until) + 1000));
    assert.equal(world.state.money.ownCash, 399);
    assert.equal(world.state.money.allowanceCash, 500);
    assert.equal(world.state.curiositySpendBuckets['2027-01-02'], 100);
    assert.equal(mode === 'eat' ? world.state.activeMealBuff.recipeId : world.state.cookedDishes[0].recipeId, DRINK);
  });
}
