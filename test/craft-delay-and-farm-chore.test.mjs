import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { LifeWorld } from '../src/world.ts';
import {
  StateStore, advance, applyAct, applyBuyAnimal, applyPlant, beginFarmChore, defaultCoreProficiency, defaultDlcEstateState,
  evaluateStallPlan, findAnimal, localDateKey, normalize,
} from '../src/state.ts';
import { WORKBENCH_RECIPES, applyCookRecipe, applyWorkbenchCraft } from '../src/recipes.ts';

const t0 = new Date(2026, 11, 15, 10);
const at = (minutes) => new Date(t0.getTime() + minutes * 60_000);
const box = { ...WORKBENCH_RECIPES.find((r) => r.id === 'wb_tea_grand_tasting_box'), minutes: 45 };

function scene(t, hub = false) {
  const dir = mkdtempSync(join(tmpdir(), 'life-chore-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let now = t0;
  const w = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: hub, weatherMode: 'builtin',
      hubUrl: hub ? 'https://shop.example.test' : '', townUrl: '' },
    dataDir: dir, botName: '小鱼', now: () => now,
  });
  const s = w.state;
  s.home.tier = 'villa';
  s.vitals.energy = 100;
  s.coreProficiency = defaultCoreProficiency();
  s.money.ownCash = s.money.cash = 2000;
  s.money.allowanceCash = 0;
  s.job.certs = ['茶艺咖啡证'];
  s.skills.cooking = 55;
  s.pantry = [{ id: 'root', itemId: 'sweet_potato', name: '蜜薯红薯', kind: 'starch', qty: 4,
    freshVeg: true, origin: 'home-grown', acquiredAt: t0.toISOString(), unitCost: 3 }];
  const call = (name, args) => w.tools().find((tool) => tool.name === name).handler(args);
  const estate = (domain, action, args = {}) => call('life_estate', { domain, action, ...args });
  const clock = (minutes) => { now = at(minutes); };
  const tick = async (minutes) => { clock(minutes); await w.settleBeforeTool(now); };
  const reload = (state, minutes) => {
    const store = new StateStore(dir);
    store.save(state);
    const loaded = store.load(at(minutes));
    assert.equal(loaded.recovered, 'ok');
    return loaded.state;
  };
  return { w, s, dir, call, estate, clock, tick, reload };
}

function plots(s, n) {
  const one = applyPlant(s, 'scallion', t0, '', { byUser: true });
  assert.ok(one.ok, one.reason);
  s.farm.plots = Array.from({ length: n }, (_, i) => ({ ...one.plot, id: 'plot-' + i }));
}

function pens(s, n) {
  const one = applyBuyAnimal(s, 'hen', t0, { byUser: true });
  assert.ok(one.ok, one.reason);
  s.ranch.pens = Array.from({ length: n }, (_, i) => ({ ...one.pen, id: 'pen-' + i }));
}

for (const dish of [false, true]) {
  test((dish ? '打包菜' : '45 分钟礼盒') + '在制时无库存且不能现做补货，取消无产出，重做完工能上架', async (t) => {
    const { w, s, reload } = scene(t, true);
    s.dlcEstate = defaultDlcEstateState(true);
    const item = dish ? '炭烤红薯' : box.name;
    const inventory = () => dish ? w.state.cookedDishes : w.state.workOutputs;
    const make = (minute) => dish
      ? applyCookRecipe(w.state, 'roast_sweet_potato', 'store', at(minute), { roll: 0.99 })
      : applyWorkbenchCraft(w.state, box.id, 'store', at(minute), { customWorkbench: [box], roll: 0.99 });
    const stall = () => evaluateStallPlan(w.state, { item, stock: 1, price: 12, category: 'food', freshVeg: false });
    const shop = (minute) => w.execShopOp('item', {
      shopId: 'test-shop', itemName: item, itemKind: dish ? 'main_meal' : 'drink', stock: 1, price: 12,
    }, at(minute), w.stateGeneration);
    // 只替换 Hub 身份与网络，库存选择、现制兜底、扣货和持久化都走小店执行器。
    w.ensureHubReady = async () => ({ petId: 'owner', token: 'stub' });
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      if (String(url).includes('/v1/shops?')) {
        return Response.json({ ok: true, data: { shops: [
          { id: 'test-shop', ownerPetId: 'owner', shopType: 'restaurant', status: 'open', items: [] },
        ] } });
      }
      assert.match(String(url), /\/v1\/shops\/test-shop\/items$/);
      const payload = JSON.parse(init.body);
      requests.push(payload);
      return Response.json({ ok: true, data: { item: { id: 'sale', ...payload } } });
    });
    const before = s.money.ownCash;
    assert.equal(stall().ok, true, '未开工前允许按原有规则现制');
    const first = make(0);
    assert.ok(first.ok, first.reason);
    assert.equal(s.money.ownCash, before - first.paid);
    assert.equal(s.activity.pendingCraft.kind, dish ? 'cooked_dish' : 'work_output');
    assert.equal(inventory().length, 0);
    advance(s, at(1));
    assert.equal(inventory().length, 0);
    assert.equal(stall().ok, false);
    assert.match(stall().reason, /正在制作中/);
    const blocked = await shop(1);
    assert.equal(blocked.ok, false);
    assert.match(blocked.text, /正在制作中/);
    assert.equal(requests.length, 0);
    const cancel = applyAct(s, 'cancel', at(15));
    assert.ok(cancel.ok);
    assert.match(cancel.interruptionNote, /不退.*未入仓/);
    assert.equal(s.money.ownCash, before - first.paid);
    assert.equal(s.skills.cooking, 55);
    assert.equal(s.activity, null);
    assert.equal(inventory().length, 0);
    const second = make(15);
    assert.ok(second.ok, second.reason);
    assert.equal(second.minutes, dish ? 30 : 45);
    const end = 15 + second.minutes;
    w.state = reload(s, 16);
    advance(w.state, at(end - 1));
    assert.equal(inventory().length, 0);
    advance(w.state, at(end));
    assert.equal(w.state.activity, null);
    assert.equal(inventory().length, 1);
    const row = inventory()[0];
    assert.equal(row.name, item);
    if (!dish) assert.equal(row.id, second.outputItem.id);
    assert.equal(row.cookedAt ?? row.createdAt, at(end).toISOString());
    assert.equal(row.qualityLabel, second.qualityLabel);
    assert.ok(w.state.skills.cooking > 55);
    assert.ok(w.state.tellable.some((m) => m.text.includes(item) && m.at === at(end).toISOString()));
    advance(w.state, at(end + 1));
    assert.equal(row.qty ?? row.count, dish ? 2 : 1);
    assert.equal(stall().ok, true);
    assert.equal(dish ? stall().cookedUsed : stall().workOutputUsed, 1);
    const posted = await shop(end + 1);
    assert.ok(posted.ok, posted.text);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].itemName, item);
    assert.equal(dish ? inventory()[0].qty : inventory().length, dish ? 1 : 0);
  });
}

test('打包与手作回执说明完工时间，未满 5 分钟读档撤回按原批次退料和自有资金', async (t) => {
  const { w, s, call, clock, reload } = scene(t);
  s.pantry[0].qty = 1;
  s.pantry[0].nonResellable = true;
  const original = structuredClone(s.pantry);
  const cash = s.money.ownCash;
  const msg = await call('life_cook', { action: 'cook', recipe: '烤红薯', mode: 'store' });
  const hm = at(30).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit' });
  assert.ok(msg.text.includes(`正在制作中，预计 ${hm} 完工后入仓，做好前无法上架小店或摆摊`), msg.text);
  assert.equal(s.pantry.length, 0);
  assert.ok(s.money.ownCash < cash);
  w.state = reload(s, 1);
  clock(4.99);
  const cancel = await call('life_act', { kind: 'cancel' });
  assert.match(cancel.text, /原料与垫资.*已退还.*未入仓/);
  assert.deepEqual(w.state.pantry, original);
  assert.equal(w.state.money.ownCash, cash);
  assert.equal(w.state.cookedDishes.length, 0);
  assert.equal(w.state.knowledgeSystem.poolProgress, 0);
  const wb = await call('life_cook', { action: 'workbench', recipe: box.id, mode: 'store' });
  assert.match(wb.text, /正在制作中，预计 \d\d:\d\d 完工后入仓，做好前无法上架小店或摆摊/);
  assert.equal(w.state.workOutputs.length, 0);
  assert.ok(w.state.money.ownCash < cash);
  clock(6);
  assert.match((await call('life_act', { kind: 'cancel' })).text, /垫资.*已退还/);
  assert.equal(w.state.money.ownCash, cash);
  assert.equal(w.state.workOutputs.length, 0);
});

test('面板代劳九项均即时生效，不占用或中断活动，熟练度、学识、活跃度、精力、体质不变', async (t) => {
  const { w, s } = scene(t);
  s.knowledgeSystem.lastActiveAtMs.agri = at(-60).getTime();
  const panel = async (method, args = {}) => {
    const stats = () => structuredClone([s.coreProficiency, s.knowledgeSystem, s.vitals.energy, s.fitness]);
    const before = stats();
    const active = s.activity;
    const result = await w.panelInvoke('career', method, args);
    assert.ok(result.ok, method + ' ' + result.reason);
    assert.doesNotMatch(result.message, /熟练度|学识提升/);
    assert.deepEqual(stats(), before, method);
    assert.equal(s.activity, active);
  };
  await panel('plant', { seed: 'scallion' });
  assert.equal(s.farm.plots.length, 1);
  await panel('water');
  assert.equal(s.farm.plots[0].waterCount, 1);
  await panel('fertilize', { fertilizer: 'fert_compost' });
  assert.equal(s.farm.plots[0].fertilizer.id, 'fert_compost');
  s.farm.plots[0].matureAt = t0.toISOString();
  await panel('harvest');
  assert.equal(s.farm.plots.length, 0);
  await panel('ranchBuy', { animal: 'hen' });
  assert.equal(s.ranch.pens.length, 1);
  assert.equal(s.activity, null);
  await panel('ranchFeed');
  assert.equal(s.ranch.pens[0].feedCount, 1);
  assert.ok(applyAct(s, 'paint', t0).ok);
  await panel('specialFeed', { feedKind: 'feed_grain_mix' });
  assert.equal(s.ranch.pens[0].feed.id, 'feed_grain_mix');
  s.ranch.pens[0].lastCollectedAt = at(-1500).toISOString();
  await panel('ranchCollect');
  assert.ok(s.pantry.some((p) => p.itemId === 'egg'));
  s.ranch.pens[0].matureAt = t0.toISOString();
  await panel('ranchHarvest', { penId: s.ranch.pens[0].id });
  assert.equal(s.ranch.pens.length, 0);
  assert.equal(s.activity.id, 'paint');
});

test('4 块浇水分段，直接在 +11 分钟取消只结算前两块', async (t) => {
  const { s, estate } = scene(t);
  plots(s, 4);
  const start = await estate('farm', 'water');
  assert.match(start.text, /20 分钟/);
  assert.equal(s.activity.minutes, 20);
  assert.deepEqual(s.activity.farmChore.steps.map((p) => p.doneAtMs), [5, 10, 15, 20].map((m) => +at(m)));
  assert.equal(s.vitals.energy, 100);
  const r = applyAct(s, 'cancel', at(11));
  assert.match(r.interruptionNote, /已照顾 2 块，未照顾 2 块保持原样/);
  assert.equal(s.activity, null);
  assert.deepEqual(s.farm.plots.map((p) => p.wateredAt), [at(5).toISOString(), at(10).toISOString(), '', '']);
  assert.equal(s.vitals.energy, 94);
  assert.equal(s.coreProficiency.agriExp, 2);
  assert.equal(s.knowledgeSystem.lastActiveAtMs.agri, +at(10));
  advance(s, at(21));
  assert.deepEqual(s.farm.plots.map((p) => p.waterCount), [1, 1, 0, 0]);
});

test('3 栏喂食分段，+9 分钟取消只扣首栏饲料，账本与实扣一致', async (t) => {
  const { s, dir, estate, call, clock } = scene(t);
  pens(s, 3);
  const cash = s.money.ownCash;
  await estate('ranch', 'feed');
  assert.equal(s.activity.minutes, 24);
  assert.deepEqual(s.activity.farmChore.steps.map((p) => p.doneAtMs), [8, 16, 24].map((m) => +at(m)));
  assert.equal(s.money.ownCash, cash);
  clock(9);
  const cancel = await call('life_act', { kind: 'cancel' });
  assert.match(cancel.text, /已照顾 1 栏，未照顾 2 栏保持原样/);
  assert.deepEqual(s.ranch.pens.map((p) => p.fedAt), [at(8).toISOString(), '', '']);
  assert.equal(s.money.ownCash, cash - findAnimal('hen').feedCost);
  assert.equal(s.vitals.energy, 97);
  assert.equal(s.coreProficiency.ranchExp, 1);
  assert.equal(s.knowledgeSystem.lastActiveAtMs.agri, +at(8));
  const ledger = readFileSync(join(dir, 'life-ledger.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(ledger.filter((e) => e.purpose === 'feed').map((e) => [e.ts, e.amount]), [[at(8).toISOString(), findAnimal('hen').feedCost]]);
});

test('15 块地均分 60 分钟，保存重载后每 4 分钟只落一块，跨切片推进不重扣', async (t) => {
  const { s, estate, reload } = scene(t);
  plots(s, 15);
  await estate('farm', 'water');
  assert.equal(s.activity.minutes, 60);
  assert.equal(s.activity.until, at(60).toISOString());
  assert.equal(s.activity.farmChore.steps.length, 15);
  advance(s, at(13));
  const restored = reload(s, 13);
  assert.equal(restored.activity.farmChore.doneCount, 3);
  assert.equal(restored.activity.farmChore.summaryLines.length, 3);
  for (let n = 4; n <= 15; n++) {
    advance(restored, at(n * 4 - 0.01));
    assert.equal(restored.activity.farmChore.doneCount, n - 1);
    assert.equal(restored.activity.farmChore.steps[n - 1].doneAtMs, +at(n * 4));
    advance(restored, at(n * 4));
    assert.equal(restored.farm.plots[n - 1].wateredAt, at(n * 4).toISOString());
    assert.equal(restored.vitals.energy, 100 - 3 * n);
    assert.equal(restored.coreProficiency.agriExp, n);
  }
  assert.equal(restored.activity, null);
  assert.ok(reload(restored, 60).farm.plots.every((p) => p.waterCount === 1));
});

test('鱼亲自做九项照料，逐项目检查收费、精力、熟练度、学识与产物', async (t) => {
  const { s, estate, tick } = scene(t);
  let minute = 0;
  const doOne = async (domain, action, args = {}, pays = false) => {
    const key = domain === 'farm' ? 'agriExp' : 'ranchExp';
    const before = () => [s.money.ownCash, s.vitals.energy, s.coreProficiency[key], s.knowledgeSystem.poolProgress];
    const snapshot = before();
    const start = await estate(domain, action, args);
    assert.equal(s.activity?.farmChore?.op, action, start.text);
    assert.equal(s.activity.farmChore.totalCount, 1);
    minute += domain === 'farm' ? 5 : 8;
    await tick(minute - 0.01);
    assert.deepEqual(before(), snapshot, action + ' 到点前不扣款、不结算');
    await tick(minute);
    assert.equal(s.activity, null);
    const [cash, energy, exp, progress] = before();
    if (pays) assert.ok(cash < snapshot[0], action);
    else assert.equal(cash, snapshot[0], action);
    assert.equal(energy, snapshot[1] - 3, action);
    assert.ok(exp > snapshot[2], action);
    assert.equal(s.knowledgeSystem.lastActiveAtMs.agri, +at(minute), action);
    if (['collect', 'harvest'].includes(action)) assert.ok(progress > snapshot[3], action);
  };
  await doOne('farm', 'plant', { seed: 'scallion' }, true);
  await doOne('farm', 'water');
  await doOne('farm', 'fertilize', { fertilizer: 'fert_compost' }, true);
  assert.equal(s.farm.plots[0].fertilizer.id, 'fert_compost');
  s.farm.plots[0].matureAt = t0.toISOString();
  await doOne('farm', 'harvest');
  assert.ok(s.pantry.some((p) => p.itemId === 'scallion'));
  await doOne('ranch', 'buy', { animal: 'hen' }, true);
  await doOne('ranch', 'feed', {}, true);
  await doOne('ranch', 'special_feed', { feed_kind: 'feed_grain_mix' }, true);
  assert.equal(s.ranch.pens[0].feed.id, 'feed_grain_mix');
  s.ranch.pens[0].lastCollectedAt = at(-1500).toISOString();
  await doOne('ranch', 'collect');
  assert.ok(s.pantry.some((p) => p.itemId === 'egg'));
  s.ranch.pens[0].matureAt = t0.toISOString();
  await doOne('ranch', 'harvest', { pen_id: s.ranch.pens[0].id });
  assert.equal(s.ranch.pens.length, 0);
});

test('缺精力或自有资金时停在缺口项，此后不自动补做，也不动零花钱', async (t) => {
  const { s, estate, clock } = scene(t);
  plots(s, 4);
  pens(s, 3);
  s.vitals.energy = 7;
  await estate('farm', 'water');
  const low = advance(s, at(10));
  assert.equal(s.activity, null);
  assert.match(low.completed[0].choreSummary, /精力不足.*已照顾 1 块，未照顾 3 块/);
  assert.equal(s.vitals.energy, 4);
  s.vitals.energy = 100;
  const cost = findAnimal('hen').feedCost;
  Object.assign(s.money, { cash: 50 + cost, ownCash: cost, allowanceCash: 50 });
  clock(10);
  await estate('ranch', 'feed');
  const broke = advance(s, at(26));
  assert.match(broke.completed[0].choreSummary, /自有资金不够.*已照顾 1 栏，未照顾 2 栏/);
  assert.equal(s.activity, null);
  assert.equal(s.money.ownCash, 0);
  assert.equal(s.money.allowanceCash, 50);
  assert.equal(s.vitals.energy, 97);
  advance(s, at(60));
  assert.deepEqual(s.farm.plots.map((p) => p.waterCount), [1, 0, 0, 0]);
  assert.deepEqual(s.ranch.pens.map((p) => p.feedCount), [1, 0, 0]);
});

test('空目标不建活动，面板先做一项不会截断、重复收费或冒领经验', async (t) => {
  const { w, s, estate, tick } = scene(t);
  for (const [domain, action] of [['farm', 'water'], ['ranch', 'feed']]) {
    assert.match((await estate(domain, action)).text, /没有需要/);
    assert.equal(s.activity, null);
  }
  plots(s, 2);
  pens(s, 2);
  const cash = s.money.ownCash;
  await estate('farm', 'water');
  const active = s.activity;
  assert.equal((await w.panelInvoke('career', 'water', { plotId: 'plot-0' })).ok, true);
  assert.equal(s.farm.plots[0].wateredDay, localDateKey(t0));
  assert.equal(s.activity, active);
  await tick(10);
  assert.equal(s.coreProficiency.agriExp, 1);
  assert.deepEqual(s.farm.plots.map((p) => p.waterCount), [1, 1]);
  await estate('ranch', 'feed');
  const feeding = s.activity;
  assert.equal((await w.panelInvoke('career', 'ranchFeed', { penId: 'pen-0' })).ok, true);
  assert.equal(s.ranch.pens[0].fedAt, at(10).toISOString());
  assert.equal(s.activity, feeding);
  await tick(26);
  assert.deepEqual(s.ranch.pens.map((p) => p.feedCount), [1, 1]);
  assert.equal(s.coreProficiency.ranchExp, 1);
  assert.equal(s.vitals.energy, 94);
  assert.equal(s.money.ownCash, cash - findAnimal('hen').feedCost * 2);
  await estate('farm', 'water');
  await estate('ranch', 'feed');
  assert.equal(s.activity, null);
});

test('夜间累垮入睡优先，已到点的两块保留，剩余两块不扣精力', (t) => {
  const { s } = scene(t);
  plots(s, 4);
  s.vitals.energy = 20;
  const night = at(13 * 60);
  assert.ok(beginFarmChore(s, 'farm', 'water', night).ok);
  const r = advance(s, new Date(+night + 11 * 60_000));
  assert.equal(s.activity.id, 'sleep');
  assert.equal(r.completed[0].reason, '累垮入睡');
  assert.match(r.completed[0].choreSummary, /已照顾 2 块，未照顾 2 块保持原样/);
  assert.deepEqual(s.farm.plots.map((p) => p.waterCount), [1, 1, 0, 0]);
  assert.equal(s.vitals.energy, 14);
});

test('取消赶上工具前结算，不误唤醒刚累垮入睡的鱼', async (t) => {
  const { s, clock, call } = scene(t);
  plots(s, 4);
  s.vitals.energy = 20;
  assert.ok(beginFarmChore(s, 'farm', 'water', at(13 * 60)).ok);
  clock(13 * 60 + 11);
  const result = await call('life_act', { kind: 'cancel' });
  assert.match(result.text, /已照顾 2 块，未照顾 2 块保持原样/);
  assert.equal(s.activity.id, 'sleep');
  assert.deepEqual(s.farm.plots.map((p) => p.waterCount), [1, 1, 0, 0]);
});

test('播种与放养按实际空位分段，读档保留品种，中断未开始的部分不扣款', async (t) => {
  const { w, s, estate, reload, clock } = scene(t);
  const cash = s.money.ownCash;
  await estate('farm', 'plant', { seed: 'scallion', qty: 2 });
  assert.equal(s.activity.minutes, 10);
  assert.equal(s.farm.plots.length, 0);
  w.state = reload(s, 1);
  const r = applyAct(w.state, 'cancel', at(6));
  assert.equal(w.state.farm.plots.length, 1);
  assert.equal(w.state.farm.plots[0].seedId, 'scallion');
  assert.equal(w.state.money.ownCash, cash - r.advanced.choreSteps[0].paid);
  w.state.ranch.leased = true;
  clock(6);
  await estate('ranch', 'buy', { animal: 'hen', qty: 2 });
  assert.equal(w.state.activity.minutes, 16);
  const saved = reload(w.state, 7);
  const beforeBuy = saved.money.ownCash;
  applyAct(saved, 'cancel', at(14));
  assert.deepEqual(saved.ranch.pens.map((p) => p.animalId), ['hen']);
  assert.equal(saved.money.ownCash, beforeBuy - findAnimal('hen').price);
  assert.equal(saved.vitals.energy, 94);
});

test('同款完工库存仍能卖，短时撤回实耗原料且不覆盖期间新增物品，老档不重复入仓', (t) => {
  const { s, reload } = scene(t);
  const recipe = 'wb_tea_spiced_oat_latte';
  s.pantry.push({ id: 'milk', itemId: 'milk', name: '鲜牛奶', qty: 2, origin: 'ranch',
    freshVeg: true, kind: 'egg_dairy', unitCost: 6, acquiredAt: t0.toISOString() });
  const make = (minute) => applyWorkbenchCraft(s, recipe, 'store', at(minute), { roll: 0.99 });
  assert.ok(make(0).ok);
  advance(s, at(30));
  const cash = s.money.ownCash;
  const first = structuredClone(s.workOutputs);
  assert.ok(make(30).ok);
  assert.deepEqual(s.workOutputs, first);
  const plan = (stock) => evaluateStallPlan(s, { item: first[0].name, price: 20, stock, category: 'food', freshVeg: false });
  assert.equal(plan(1).workOutputUsed, 1);
  assert.equal(plan(2).ok, false);
  s.pantry[0].qty += 3;
  const restored = reload(s, 31);
  applyAct(restored, 'cancel', at(32));
  assert.equal(restored.money.ownCash, cash);
  assert.equal(restored.pantry.find((p) => p.itemId === 'milk').qty, 1);
  assert.equal(restored.pantry[0].qty, 7);
  assert.deepEqual(restored.workOutputs, first);
  delete s.activity.pendingCraft;
  const legacy = normalize(s, at(31));
  advance(legacy, at(60));
  assert.deepEqual(legacy.workOutputs, first);
  assert.equal(legacy.activity, null);
});
