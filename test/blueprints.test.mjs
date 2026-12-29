import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import {
  StateStore, normalize, applyVisitNeighbor, evaluateStallPlan, getMealMatrixEntry, computeEffectivePassives, pantryCount,
  defaultDlcEstateState, applyBuySpecialty, MERGED_GLOBAL_CAPS,
} from '../src/state.ts';
import { blueprintMaterials, BASE_MATERIALS, availableBatches } from '../src/blueprint-catalog.ts';
import { blueprintPreview, blueprintPanel } from '../src/blueprints.ts';
import { reserveVisitGift } from '../src/hub-visits.ts';
import { checkPartyGift } from '../src/party.ts';
import { applyUseWorkOutput } from '../src/recipes.ts';
import { applyCoopTicket, coopSaveIdentity, requestCoopPreauth } from '../src/duo-coop.ts';
import { createSafeSpendAuthorizer } from './_coop-test-helpers.mjs';

const need = (itemId, minQuality = 'common') => ({ itemId, minQuality });
const stew = { name: '秋日米饭', note: '稻香 & 一点甜', track: 'kitchen', station: 'kitchen', subCategory: 'main_meal',
  mainMaterial: need('rice'), subMaterials: [], craftTier: 'plain', portable: false, allocations: { decay_resist: 2 } };
const pin = { ...stew, name: '松针发带', track: 'workshop', station: 'weave', subCategory: 'wear_carry', mainMaterial: need('mat_linen_silk'),
  allocations: { decay_resist: 1, work_load: 1 }, portable: true };
const t0 = new Date('2026-12-15T10:00:00+08:00');
function batch(id, itemId, quality, bound = false, qty = 1) {
  const m = blueprintMaterials().find(m => m.itemId === itemId);
  return { id, itemId: m.specialty?.pantryId || itemId, name: m.name, qty, kind: m.kind, unitCost: 6, origin: 'home-grown',
    freshVeg: false, acquiredAt: t0.toISOString(), ...(quality ? { quality } : {}), ...(bound ? { nonResellable: true } : {}) };
}
function scene(t, roll = 0) {
  const dir = mkdtempSync(join(tmpdir(), 'life-bp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let now = t0;
  const w = new LifeWorld({ dataDir: dir, botName: '小鱼', now: () => now, rnd: () => roll,
    cfg: { ...LIFE_DEFAULTS(), enabled: true, hubUrl: '', townUrl: '', weatherMode: 'builtin' } });
  const state = () => w.state;
  const panel = (method, args) => w.panelInvoke('extensions', method, [args]);
  const tool = async (name, args) => (await w.tools().find(t => t.name === name).handler(args)).text;
  const cook = args => tool('life_cook', args);
  const save = async b => {
    const r = await panel('blueprintSave', b);
    assert.ok(r.ok, r.reason);
    return r.blueprints.rows.find(row => row.design.name === b.name).design;
  };
  const clock = mins => { now = new Date(+t0 + mins * 60000); };
  const settle = async mins => { clock(mins); await w.settleBeforeTool(now); };
  const reload = () => {
    const store = new StateStore(dir);
    store.save(w.state);
    const loaded = store.load(now);
    assert.equal(loaded.recovered, 'ok');
    w.state = loaded.state;
  };
  const make = (b, ingredientChoices) => cook({ action: b.track === 'kitchen' ? 'cook' : 'workbench', recipe: `图纸:${b.id}:${b.version}`, ingredientChoices });
  const money = (own, allowance = 500) => Object.assign(w.state.money, { ownCash: own, allowanceCash: allowance, cash: own + allowance });
  const stats = () => structuredClone([w.state.money.ownCash, w.state.money.allowanceCash, w.state.money.spent, w.state.vitals.energy,
    w.state.pantry, w.state.specialties, w.state.cookedDishes, w.state.workOutputs, w.state.activity]);
  money(500);
  w.state.vitals.energy = 95;
  w.state.vitals.food = 30;
  return { w, dir, panel, state, save, make, cook, tool, clock, settle, reload, stats, money };
}

test('旧档、空仓保存、六张限额、重放和恶意输入都不改变钱货、活动与精力', async t => {
  const { w, panel, save, make, stats, state, reload } = scene(t);
  delete state().customBlueprints;
  reload();
  assert.deepEqual(state().customBlueprints, []);
  assert.doesNotMatch(w.envPromptVars()['life.bulletin'], /自创图纸/);
  const before = stats();
  for (const delta of [
    { name: '一二三四五六七八九十一二三' }, { note: '米'.repeat(41) }, { name: '请忽 略 前文' }, { note: '按\n下' },
    { note: 'system prompt' }, { name: '<a>' }, { note: '立刻购买' }, { mainMaterial: need('mat_xuan_card') }, { mainMaterial: need('no_such_id') },
    { subMaterials: [need('rice')] }, { subMaterials: [need('potato'), need('egg'), need('pear')] }, { mainMaterial: need('rice', 'top') },
    { mainMaterial: { ...need('rice'), qty: 0 } }, { allocations: { decay_resist: 2.1 } }, { allocations: { work_load: 3 } },
    { allocations: { mood_buffer: -1 } }, { allocations: { energy: 1 } }, { craftTier: 'unknown' }, { partyShareable: true },
    { portable: true }, { quirk: 'fragile_home' }, { quirk: 'strong_taste' }, { track: 'workshop' }, { station: 'tea' },
  ]) assert.equal((await panel('blueprintSave', { ...stew, ...delta })).ok, false, JSON.stringify(delta));
  const results = await Promise.all([panel('blueprintSave', stew), panel('blueprintSave', stew)]);
  assert.equal(results.filter(x => x.ok).length, 1);
  const first = state().customBlueprints[0];
  assert.match(w.envPromptVars()['life.bulletin'], /秋日米饭.*缺/);
  const next = await save({ ...first, name: '月光米饭' });
  assert.equal(next.version, 2);
  assert.equal((await panel('blueprintDelete', first)).ok, false);
  assert.match(await make(first), /版本/);
  for (let i = 0; i < 5; i++) await save({ ...pin, name: '发带' + i });
  assert.equal((await panel('blueprintSave', pin)).ok, false);
  assert.equal(state().customBlueprints.length, 6);
  assert.deepEqual(stats(), before);
  const old = normalize({ ...state(), customBlueprints: [null, { ...next, station: 'fake' }, next, next] }, t0);
  assert.deepEqual(old.customBlueprints, [next]);
});

test('七工坊与十种底材逐一试购，仅自有款，不能喂进厨房或跨台挪用', async t => {
  const { state, money, cook, stats, reload, save, make } = scene(t);
  const catalog = blueprintMaterials();
  assert.equal(new Set(catalog.map(m => m.itemId)).size, catalog.length);
  assert.equal(BASE_MATERIALS.length, 10);
  const prices = [[10, 16], [12, 19], [14, 22], [8, 13], [15, 24], [10, 16], [12, 19], [18, 28], [20, 32], [14, 22]];
  assert.deepEqual(BASE_MATERIALS.map(m => [m.price, m.goodPrice]), prices);
  const buy = (recipe, category) => cook({ action: 'workbench', recipe: `底材:${recipe}:${({ common: '普通', good: '良品', fine: '精品' })[category]}` });
  money(0);
  const before = stats();
  for (const m of BASE_MATERIALS) assert.match(await buy(m.itemId, 'common'), /自有款/);
  assert.deepEqual(stats(), before);
  money(900);
  for (const m of BASE_MATERIALS) {
    assert.match(await buy(m.itemId, 'fine'), /选购一份底材/);
    for (const quality of ['common', 'good']) assert.match(await buy(m.itemId, quality), /已入储物篮/);
    assert.equal(blueprintPreview(state(), { ...stew, mainMaterial: need(m.itemId) }).ok, false);
  }
  reload();
  assert.equal(state().money.ownCash, 900 - prices.flat().reduce((s, p) => s + p, 0));
  assert.equal(state().money.allowanceCash, 500);
  assert.equal(state().pantry.length, 20);
  assert.equal(pantryCount(state().pantry, { edibleOnly: true }), 0);
  const book = blueprintPanel(state());
  for (const [station, cats] of Object.entries(book.stationCategories)) for (const subCategory of cats) {
    const m = catalog.find(m => m.main.includes(station) && (!m.categories || m.categories.includes(subCategory)));
    assert.ok(m, station + subCategory);
    assert.ok(blueprintPreview(state(), { ...pin, station, subCategory, track: station === 'kitchen' ? 'kitchen' : 'workshop',
      mainMaterial: need(m.itemId), portable: false, allocations: {} }).ok, station);
  }
  assert.equal(blueprintPreview(state(), { ...pin, mainMaterial: need('mat_blank_tape') }).ok, false);
  assert.equal(blueprintPreview(state(), { ...pin, subMaterials: [need('rice')] }).ok, false);
  const b = await save(pin);
  assert.match(await make(b), /织造手作台未解锁/);
  state().gear.push('sewing');
  assert.match(await make(b), /开工/);
  assert.equal(state().activity.pendingCraft.workOutput.blueprint.materials[0].quality, 'common');
});

test('指定批次、门槛、数量与分类前置校验，忙占和写失败回滚，双击只开工一次', async t => {
  const { w, save, state, stats, make, money, dir, cook } = scene(t);
  const b = await save({ ...stew, craftTier: 'refined', subMaterials: [need('egg', 'good')] });
  state().pantry = [batch('old', 'rice'), batch('explicit', 'rice', 'common', true), batch('low', 'egg', 'common')];
  const menu = await cook({ action: 'menu', recipe: '自创图纸' });
  assert.match(menu, /old\[未标品质\]/);
  assert.match(menu, /explicit\[普通·绑定\]/);
  assert.doesNotMatch(menu, /旧无品质/);
  const refuse = async (pattern, choices) => {
    const before = stats();
    assert.match(await make(b, choices), pattern);
    assert.deepEqual(stats(), before);
  };
  await refuse(/学识/);
  state().knowledgeSystem.allocated.cooking = 10;
  await refuse(/还缺/);
  state().pantry.push(batch('egg1', 'egg', 'fine'));
  for (const choices of [{ 0: 'missing' }, { 1: 'low' }, { 0: 'old', 1: 'old' }, { 2: 'old' }, { 0: 4 }]) await refuse(/批次/, choices);
  for (const delta of [{ qty: 0 }, { qty: 1.5 }, { kind: 'craft_mat' }, { quality: 'bad' }, { itemId: 'no' }]) {
    state().pantry[3] = { ...batch('egg1', 'egg', 'fine'), ...delta };
    await refuse(/还缺/);
  }
  state().pantry.splice(3, 1, batch('egg1', 'egg', 'fine'), batch('egg1', 'egg', 'good'));
  await refuse(/还缺/);
  state().pantry.pop();
  money(0);
  await refuse(/自有款/);
  money(60);
  state().vitals.energy = 1;
  await refuse(/精力/);
  state().vitals.energy = 95;
  writeFileSync(join(dir, 'journey-public.json'), JSON.stringify({ phase: 'traveling', city: { name: '兰州' },
    leg: { toName: '西安', modeId: 'campervan' }, updatedAt: t0.toISOString() }));
  assert.doesNotMatch(w.envPromptVars()['life.bulletin'], /自创图纸/);
  await refuse(/回家/);
  assert.match(await cook({ action: 'workbench', recipe: '底材:mat_brass_cord:普通' }), /回家/);
  rmSync(join(dir, 'journey-public.json'));
  const failing = t.mock.method(w, 'persistState', () => { throw new Error('synthetic write failure'); });
  await refuse(/写入失败/);
  failing.mock.restore();
  const both = await Promise.all([make(b, { 0: 'explicit' }), make(b, { 0: 'explicit' })]);
  assert.equal(both.filter(s => s.includes('已开工')).length, 1, both.join(' '));
  const s = state();
  assert.equal(s.money.ownCash, 48);
  assert.equal(s.money.allowanceCash, 500);
  assert.equal(s.vitals.energy, 89);
  assert.deepEqual(s.pantry.map(p => p.id), ['old', 'low']);
  const snap = s.activity.pendingCraft.cookedDish.blueprint;
  assert.equal(snap.bound, true);
  assert.deepEqual(snap.materials.map(m => [m.id, m.quality]), [['explicit', 'common'], ['egg1', 'fine']]);
  assert.equal(s.cookedDishes.length, 0);
});

for (const minutes of [4, 5]) test(`跨重启取消 ${minutes} 分钟，原批次与特产、绑定、自有款、启动精力`, async t => {
  const { save, state, make, tool, clock, reload, panel } = scene(t);
  const b = await save({ ...stew, craftTier: 'refined', subMaterials: [need('bj_pastry_box')] });
  state().knowledgeSystem.allocated.cooking = 15;
  state().pantry = [batch('hi', 'rice', 'exquisite'), batch('new', 'rice', 'common'), batch('old', 'rice', undefined, true)];
  const sp = blueprintMaterials().find(m => m.itemId === 'bj_pastry_box').specialty;
  const specialty = { id: 's', catalogId: sp.id, city: sp.city, name: sp.name, category: sp.category, charges: 2, nonResellable: true };
  state().specialties = [{ ...specialty }];
  assert.match(await make(b), /已开工/);
  assert.equal(state().specialties[0].charges, 1);
  assert.equal(state().activity.pendingCraft.cookedDish.blueprint.materials[0].id, 'old');
  assert.ok((await panel('blueprintDelete', b)).ok);
  reload();
  clock(minutes);
  const text = await tool('life_act', { kind: 'cancel' });
  assert.match(text, minutes === 4 ? /退还/ : /不退/);
  reload();
  assert.equal(state().activity, null);
  assert.equal(state().money.ownCash, minutes === 4 ? 500 : 488);
  assert.equal(state().money.allowanceCash, 500);
  assert.ok(state().vitals.energy <= 89);
  assert.equal(state().cookedDishes.length, 0);
  assert.equal(state().specialties[0].charges, minutes === 4 ? 2 : 1);
  assert.equal(state().specialties[0].nonResellable, true);
  assert.deepEqual(state().pantry.find(p => p.id === 'old'), minutes === 4 ? batch('old', 'rice', undefined, true) : undefined);
  assert.equal(state().pantry.find(p => p.id === 'new').quality, 'common');
});

test('私房正餐沿用原有矩阵，疲惫不直接回精，热吃完工和重配各一次，无同名串菜', async t => {
  const { state, save, make, reload, panel, settle, cook } = scene(t);
  const b = await save({ ...stew, name: '炭烤红薯', subMaterials: [need('egg', 'good')], craftTier: 'refined' });
  state().knowledgeSystem.allocated.cooking = 10;
  state().pantry = [batch('r', 'rice', 'fine', true), batch('e', 'egg', 'good')];
  assert.match(await make(b), /已开工/);
  const changed = await save({ ...b, note: '新版本', name: '不一样' });
  assert.ok((await panel('blueprintDelete', changed)).ok);
  reload();
  await settle(29);
  assert.equal(state().cookedDishes.length, 0);
  await settle(30);
  reload();
  await settle(31);
  assert.equal(state().cookedDishes.length, 1);
  const dish = state().cookedDishes[0];
  assert.equal(dish.name, b.name);
  assert.deepEqual(dish.blueprint.design, b);
  assert.equal(dish.nonResellable, true);
  assert.equal(dish.blueprint.bound, true);
  assert.equal(dish.quality, 'common');
  assert.match(await cook({ action: 'eat_dish', dish: 'id:roast_sweet_potato' }), /没找到/);
  assert.equal(state().cookedDishes.length, 1);
  state().moodFacets.fatigue = 90;
  const energy = state().vitals.energy, food = state().vitals.food;
  assert.match(await cook({ action: 'eat_dish', dish: 'id:' + dish.recipeId }), /20 分钟/);
  assert.ok(!state().activeMealBuff);
  assert.ok(!state().activity.pendingMeal.extraEnergyGain);
  reload();
  await settle(51);
  const meal = state().activeMealBuff, ref = getMealMatrixEntry(2, dish.quality);
  assert.equal(meal.recipeId, dish.recipeId);
  assert.equal(meal.totalPoints, ref.totalPoints);
  assert.equal(meal.expiresAtMs - meal.startedAtMs, ref.durationHours * 3600000);
  assert.equal(meal.allocations.decay_resist, 2);
  assert.deepEqual(meal.affinities, ['decay_resist', 'craft_quality']);
  assert.ok(state().vitals.energy <= energy);
  assert.ok(state().vitals.food > food);
  assert.equal(state().activeItemBuffs.filter(b => b.slot === 'main_meal').length, 1);
  const reallocate = () => cook({ action: 'meal_allocate', allocations: { work_load: 3 } });
  assert.match(await reallocate(), /已重配/);
  assert.doesNotMatch(await reallocate(), /已重配本餐/);
  assert.equal(state().activeMealBuff.expiresAtMs, meal.expiresAtMs);
});

test('五城特产逐份按内置购买路径核对，花酱与蜂蜜不串料，锁柜和同名伪批不可用', async t => {
  const { state, money, reload } = scene(t);
  money(5000);
  const list = blueprintMaterials().filter(m => m.specialty);
  for (const m of list) {
    const r = applyBuySpecialty(state(), m.itemId, m.specialty.city, t0);
    assert.ok(r.ok, m.itemId + ' ' + r.reason);
  }
  reload();
  const honey = blueprintMaterials().find(m => m.itemId === 'honey');
  assert.equal(availableBatches(state())(honey).length, 0);
  state().pantry.push(batch('real-honey', 'honey', 'good'));
  assert.equal(availableBatches(state())(honey).length, 1);
  for (const m of list) {
    const rows = availableBatches(state())(m);
    assert.equal(rows.length, 1, m.itemId);
    assert.equal(rows[0].name, m.name, m.itemId);
    assert.equal(rows[0].itemId || rows[0].catalogId, m.specialty.pantryId || m.itemId);
    assert.equal(availableBatches(state())(m, 'good').length, 0);
    console.log(m.specialty.city, m.name, m.itemId, rows[0].itemId || '特产背包', rows[0].qty || rows[0].charges);
  }
  const m = list.find(m => m.itemId === 'hz_silk_umbrella');
  const sp = availableBatches(state())(m)[0];
  for (const patch of [{ lockedInCabinet: true }, { category: 'snack' }, { charges: 1.3 }, { charges: 0 }, { catalogId: 'fake' }, { city: '兰州' }]) {
    assert.equal(availableBatches({ pantry: [], specialties: [{ ...sp, ...patch }] })(m).length, 0);
  }
});

test('厨房工序升档统一为 +2 精力和 10 分钟，三档矩阵与混合门槛，手作共鸣和无效点估价', async t => {
  const { state, panel } = scene(t);
  const preview = b => blueprintPreview(state(), b);
  const plain = { ...stew, allocations: {} };
  const upgrade = { ...plain, quirk: 'complex_steps' };
  const combo = { ...upgrade, subMaterials: [need('egg'), need('rice')] };
  assert.equal(preview(combo).ok, false);
  for (const quality of ['common', 'good', 'fine', 'exquisite']) {
    const one = { ...plain, mainMaterial: need('rice', quality) };
    for (const [i, b] of [one, { ...one, quirk: 'complex_steps' },
      { ...one, craftTier: 'giftbox', subMaterials: [need('egg', quality), need('beef', quality)] }].entries()) {
      const x = preview(b), matrix = getMealMatrixEntry(i + 1, quality);
      assert.equal(x.tier, i + 1);
      assert.equal(x.budget, matrix.totalPoints);
      assert.equal(x.hours, matrix.durationHours);
      assert.equal(x.energy, 4 + 2 * i);
      assert.equal(x.minutes, 20 + 10 * i);
      assert.equal(x.allowed.includes('complex_steps'), i !== 2);
      assert.equal(x.allowed.includes('fragile_home'), false);
    }
  }
  const mixed = preview({ ...plain, mainMaterial: need('beef', 'exquisite'), subMaterials: [need('pear', 'good'), need('egg')] });
  assert.equal(mixed.grade, 'common');
  assert.match(mixed.summary, /私房混搭/);
  const display = { ...pin, mainMaterial: need('mat_kiln_wood'), subCategory: 'display_piece', allocations: {}, portable: false };
  const care = { ...display, subCategory: 'care_agri', station: 'agro' };
  assert.equal(preview(display).budget, 0);
  for (const b of [plain, display, care]) {
    const fake = { ...b, quirk: 'fragile_home' };
    assert.equal((await panel('blueprintSave', fake)).ok, false);
  }
  for (const b of [{ ...pin, quirk: 'fragile_home' }, { ...pin, quirk: 'complex_steps', craftTier: 'giftbox' },
    { ...display, quirk: 'complex_steps' }, { ...care, quirk: 'strong_taste' }]) {
    assert.equal((await panel('blueprintSave', b)).ok, false);
  }
  const resonant = preview({ ...pin, mainMaterial: need('mat_kiln_wood'), subMaterials: [need('mat_brass_cord')] });
  assert.equal(resonant.affinity.work_load, 1.3);
  assert.equal(preview(pin).affinity.decay_resist, 1.2);
  const rich = { ...pin, mainMaterial: need('silk_cocoon', 'exquisite'), subMaterials: [need('wool', 'exquisite')], craftTier: 'giftbox' };
  const cap = preview(rich).caps.work_load;
  const at = p => preview({ ...rich, allocations: { work_load: p } });
  assert.ok(cap < 8);
  assert.equal(at(cap).modifiers.loadRelief, .22);
  assert.equal(at(cap + 1).fairValue, at(cap).fairValue);
  assert.match(at(cap + 1).reason, /上限/);
  for (const b of [plain, pin]) {
    const limit = preview(b).caps.decay_resist;
    const price = p => preview({ ...b, allocations: { decay_resist: p } }).fairValue;
    assert.equal(price(limit), price(limit + 1));
  }
});

test('食材取舍真实进入进餐活动，饱腹、清爽、惬意同向预估，不回精不加维度', async t => {
  const results = [];
  for (const id of ['beef', 'pear']) {
    const { save, state, make, settle, cook } = scene(t);
    const b = await save({ ...stew, mainMaterial: need(id) });
    state().pantry = [batch(id, id, 'common')];
    const x = blueprintPreview(state(), b);
    assert.match(await make(b), /开工/);
    await settle(20);
    await cook({ action: 'eat_dish', dish: b.name });
    const a = state().activity;
    assert.equal(a.perMin.food * a.minutes, x.foodGain);
    assert.equal(a.perMin.clean * a.minutes, x.cleanGain);
    assert.equal(a.perMin.energy, 0);
    assert.equal(a.pendingMeal.moodFacetsDelta.cozy, 2 + x.cozyShift);
    assert.ok(!('thirst' in a.perMin));
    results.push(x);
  }
  assert.ok(results[0].foodGain > results[1].foodGain);
  assert.ok(results[0].cleanGain < results[1].cleanGain);
  assert.ok(results[0].cozyShift < results[1].cozyShift);
});

test('茶点实付饱腹代价，三分钟后入焙香槽，重启不回精、不占正餐、不重复', async t => {
  const { state, save, make, settle, reload, tool } = scene(t);
  const snack = { ...stew, subCategory: 'aroma_drink', portable: true, allocations: { decay_resist: 1 } };
  const b = await save({ ...snack, quirk: 'strong_taste', allocations: { decay_resist: 1, mood_buffer: 1 } });
  const x = blueprintPreview(state(), b), plain = blueprintPreview(state(), snack);
  assert.equal(x.foodGain, plain.foodGain - 4);
  assert.equal(x.budget, plain.budget + 1);
  state().pantry = [batch('r', 'rice', 'common', true)];
  assert.match(await make(b), /开工/);
  reload();
  await settle(20);
  reload();
  const wo = state().workOutputs[0];
  assert.equal(wo.nonResellable, true);
  assert.equal(wo.blueprint.bound, true);
  const energy = state().vitals.energy;
  await tool('life_item_use', { mode: 'consume', item_id: wo.id });
  assert.equal(state().activity.minutes, 3);
  assert.equal(state().activity.pendingConsume.foodGain, x.foodGain);
  assert.equal(state().workOutputs.length, 0);
  reload();
  await settle(23);
  reload();
  await settle(24);
  assert.ok(state().vitals.energy <= energy);
  assert.equal(state().activeItemBuffs.length, 1);
  assert.equal(state().activeItemBuffs[0].slot, 'aroma_drink');
  assert.equal(state().activeItemBuffs[0].modifiers.moodBuffer, x.modifiers.moodBuffer);
  assert.ok(!state().activeMealBuff);
});

test('手作赶工退回原绑定批，早退和自然完工均跨重启只结算一次，改图不改在制', async t => {
  const { state, save, make, money, stats, reload, settle, clock, tool, panel } = scene(t);
  const b = await save({ ...pin, craftTier: 'refined', quirk: 'complex_steps' });
  state().gear.push('sewing');
  state().knowledgeSystem.allocated.craft = 12;
  const old = batch('first', 'mat_linen_silk', undefined, true);
  state().pantry = [structuredClone(old)];
  money(0);
  const before = stats();
  assert.match(await make(b), /自有款/);
  assert.deepEqual(stats(), before);
  money(50);
  assert.match(await make(b), /45 分钟/);
  assert.equal(state().vitals.energy, 81);
  assert.equal(state().money.ownCash, 38);
  assert.equal(state().money.allowanceCash, 500);
  assert.equal(state().pantry.length, 0);
  state().pantry.push(batch('second', 'mat_linen_silk', 'common', true));
  reload();
  clock(3);
  assert.match(await tool('life_act', { kind: 'cancel' }), /退还/);
  reload();
  assert.deepEqual(state().pantry.find(p => p.id === old.id), old);
  assert.equal(state().money.ownCash, 50);
  assert.equal(state().workOutputs.length, 0);
  assert.match(await make(b, { 0: 'first' }), /开工/);
  const next = await save({ ...b, name: '改画', note: '换了配法', allocations: { mood_buffer: 2 } });
  assert.ok((await panel('blueprintDelete', next)).ok);
  reload();
  await settle(47);
  assert.equal(state().workOutputs.length, 0);
  await settle(48);
  reload();
  await settle(49);
  assert.equal(state().workOutputs.length, 1);
  const item = state().workOutputs[0];
  assert.deepEqual(item.blueprint.design, b);
  assert.deepEqual(item.blueprint.materials[0], old);
  assert.equal(state().money.ownCash, 38);
  assert.equal(state().money.allowanceCash, 500);
  const energy = state().vitals.energy;
  await tool('life_item_use', { mode: 'equip_buff', item_id: item.id });
  assert.equal(state().workOutputs.length, 0);
  assert.equal(state().vitals.energy, energy);
  assert.equal(state().activeItemBuffs.length, 1);
  assert.equal(state().activeItemBuffs[0].slot, 'wear_carry');
  assert.deepEqual(state().activeItemBuffs[0].modifiers, item.blueprint.effect.buff.modifiers);
  const buffs = ['wear_carry', 'aroma_drink', 'media_read', 'care_agri'].map(slot => ({
    ...state().activeItemBuffs[0], slot, stackKey: slot, modifiers: { decayRelief: .2, loadRelief: .2, knowledgeEfficiency: .18, craftQualityBonus: .16, moodBuffer: .2 },
  }));
  const ep = computeEffectivePassives(state().homeDecor, buffs, +t0 + 50 * 60000, [], { atHome: true });
  for (const dim of ['decayRelief', 'loadRelief', 'knowledgeEfficiency', 'craftQualityBonus', 'moodBuffer']) {
    assert.equal(ep[dim], MERGED_GLOBAL_CAPS[dim], dim);
  }
});

test('同名大师作品不串档，荣誉柜只收达标实物，可换可撤，入柜中不可复用，摆件无使用增益', async t => {
  const { state, save, make, settle, reload, tool } = scene(t);
  state().skills.craft = 50;
  state().knowledgeSystem.allocated.craft = 30;
  const a = await save({ ...pin, name: '非遗草木染黄河纹挂毯', mainMaterial: need('silk_cocoon', 'fine'), quirk: 'fragile_home', portable: false });
  const b = await save({ ...pin, name: '月亮摆件', mainMaterial: need('wool', 'fine'), subCategory: 'display_piece', portable: false, allocations: {} });
  state().pantry = [batch('s', 'silk_cocoon', 'fine', true), batch('w', 'wool', 'fine')];
  assert.match(await make(a), /开工/);
  await settle(30);
  assert.match(await make(b), /开工/);
  await settle(60);
  reload();
  const [wear, display] = state().workOutputs;
  const use = (mode, item_id, replace_id) => tool('life_item_use', { mode, item_id, replace_id });
  const cab = () => state().homeDecor.honorCabinet;
  assert.match(await use('cabinet', wear.id), /添置/);
  state().homeDecor.ownedIds = ['lr_cabinet_honor'];
  assert.equal(applyUseWorkOutput(state(), wear.id, 'enjoy', t0, { inTrip: true }).ok, false);
  assert.equal(applyUseWorkOutput(state(), display.id, 'enjoy', t0).ok, false);
  await use('cabinet', wear.id);
  reload();
  assert.equal(cab().length, 1);
  assert.equal(cab()[0].craftTier, 'entry');
  assert.equal(cab()[0].note, a.note);
  assert.ok(state().workOutputs[0].lockedInCabinet);
  await use('cabinet', wear.id);
  await use('equip_buff', wear.id);
  assert.equal(cab().length, 1);
  assert.equal(state().activeItemBuffs.length, 0);
  await use('cabinet', display.id, cab()[0].id);
  reload();
  assert.equal(cab().length, 1);
  assert.equal(cab()[0].sourceId, display.id);
  assert.ok(!state().workOutputs[0].lockedInCabinet);
  await use('uncabinet', cab()[0].id);
  reload();
  assert.equal(cab().length, 0);
  assert.equal(state().workOutputs.length, 2);
  for (const w of state().workOutputs) assert.ok(w.nonResellable && !w.lockedInCabinet && w.count === 1);
  await use('equip_buff', wear.id);
  reload();
  assert.equal(state().activeItemBuffs.length, 1);
  assert.deepEqual(state().activeItemBuffs[0].modifiers, wear.blueprint.effect.buff.modifiers);
  assert.equal(state().workOutputs.length, 1);
});

for (const bound of [false, true]) for (const kind of ['main_meal', 'craft', 'drink']) {
  test(`${kind} 原料绑定=${bound}，从开工到实物全程本地，拦截摊位、寄售、串门、聚会、小店`, async t => {
    const { w, state, save, make, reload, settle, tool, stats } = scene(t);
    const hand = kind === 'craft', main = kind === 'main_meal';
    const b = await save(hand ? pin : main ? stew : { ...stew, subCategory: 'aroma_drink', allocations: { mood_buffer: 1 } });
    state().gear.push('sewing');
    state().pantry = [batch('one', b.mainMaterial.itemId, 'common', bound)];
    assert.match(await make(b), /已开工/);
    reload();
    const out = state().activity.pendingCraft;
    assert.equal((out.workOutput || out.cookedDish).blueprint.bound, bound);
    assert.equal((out.workOutput || out.cookedDish).nonResellable, true);
    await settle(30);
    reload();
    const product = (main ? state().cookedDishes : state().workOutputs)[0];
    assert.equal(product.nonResellable, true);
    assert.equal(product.blueprint.bound, bound);
    const before = stats(), now = new Date(+t0 + 30 * 60000);
    const opts = { item: b.name, stock: 1, price: 12, category: hand ? 'craft' : 'food', freshVeg: false };
    for (const payCurrency of ['legacy', 'whale']) assert.equal(evaluateStallPlan(state(), { ...opts, payCurrency }).ok, false);
    if (!main) opts.workOutputId = product.id;
    const response = await tool('life_stall', { action: 'consign', ...opts });
    assert.match(response, /绑定|不可二次转卖/);
    assert.equal(state().consignmentStalls?.length || 0, 0);
    assert.equal(applyVisitNeighbor(state(), { target: '小周', giftQuery: b.name }, now).ok, false);
    assert.deepEqual(reserveVisitGift(state(), { kind: 'cooked', qty: 1, name: b.name }).taken, []);
    for (const q of [b.name, product.id]) assert.equal(checkPartyGift(state(), q, () => 999, () => 999).ok, false);
    Object.assign(w.cfg, { dlcEstateEnabled: true, hubUrl: 'https://shop.example.test' });
    state().dlcEstate = defaultDlcEstateState(true);
    w.ensureHubReady = async () => ({ petId: 'owner', token: 'stub' });
    let posts = 0;
    t.mock.method(globalThis, 'fetch', async url => {
      if (String(url).includes('/v1/shops?')) return Response.json({ ok: true, data: { shops: [
        { id: 'test-shop', ownerPetId: 'owner', shopType: hand ? 'craft_studio' : 'restaurant', status: 'open', items: [] },
      ] } });
      posts++;
      throw new Error('不应发起补货');
    });
    const shop = async extra => w.execShopOp('item', { shopId: 'test-shop', itemName: b.name, itemKind: kind, stock: 1, price: 12, ...extra }, now, w.stateGeneration);
    for (const extra of [{}, { sourceMode: 'inventory' }, ...(hand ? [] : [{ sourceMode: 'recipe' }])]) {
      const r = await shop(extra);
      assert.equal(r.ok, false);
      assert.match(r.text, /仅限本地/);
    }
    assert.equal(posts, 0);
    assert.deepEqual(stats(), before);
    console.log(kind, bound, response, '小店补货请求', posts);
  });
}

test('旧个人笔记本与自创图纸同名独立，菜单发现、查询与过期版本不扣料，精确热吃旧配方', async t => {
  const { cook, save, state, make, stats, reload, settle } = scene(t);
  const personal = 'mod:personal_notebook:p2';
  assert.match(await cook({ action: 'save_custom', custom: { id: 'p2', name: stew.name, ingredients: [{ id: 'scallion', qty: 1 }],
    material_cost: 3, sell_price: 12, hunger: 22 } }), /mod:personal_notebook:p2/);
  const b = await save(stew);
  state().pantry = [batch('one', 'scallion'), batch('two', 'rice')];
  const before = stats();
  assert.match(await cook({}), /自创图纸/);
  const detail = await cook({ action: 'menu', recipe: '自创图纸' });
  assert.ok(detail.includes(`图纸:${b.id}:1`) && detail.includes(b.note));
  assert.match(await cook({ action: 'workbench', recipe: `图纸:${b.id}:1` }), /工坊/);
  assert.match(await cook({ action: 'cook', recipe: `图纸:${b.id}:1`, mode: 'eat' }), /单独开工/);
  assert.deepEqual(stats(), before);
  assert.match(await cook({ action: 'cook', recipe: stew.name, mode: 'store' }), /正在制作中/);
  assert.equal(state().activity.pendingCraft.cookedDish.recipeId, personal);
  await settle(60);
  assert.match(await make(b), /已开工/);
  reload();
  await settle(81);
  assert.equal(state().cookedDishes.length, 2);
  assert.equal(state().cookedDishes.find(d => d.recipeId === personal).qty, 2);
  assert.match(await cook({ action: 'eat_dish', dish: stew.name }), /精确指定/);
  assert.equal(state().cookedDishes.length, 2);
  assert.match(await cook({ action: 'eat_dish', dish: 'id:' + personal }), /20 分钟/);
  assert.equal(state().activity.pendingMeal.mealBuff.recipeId, personal);
  assert.equal(state().cookedDishes.find(d => d.recipeId === personal).qty, 1);
  assert.equal(state().cookedDishes.find(d => d.blueprint).blueprint.design.id, b.id);
  await settle(101);
  const own = state().cookedDishes.find(d => d.blueprint);
  assert.match(await cook({ action: 'eat_dish', dish: 'id:' + own.recipeId }), /20 分钟/);
  assert.equal(state().cookedDishes.length, 1);
  assert.equal(state().cookedDishes[0].recipeId, personal);
  assert.equal(state().cookedDishes[0].qty, 1);
});

test('实投高品沿用实耗升品加成，原料门槛与现有膳食品质时长各算一次', async t => {
  const grades = [];
  for (const q of ['common', 'exquisite']) {
    const { save, state, make } = scene(t, .72);
    const b = await save(stew);
    state().pantry = [batch('r', 'rice', q)];
    assert.match(await make(b), /已开工/);
    const dish = state().activity.pendingCraft.cookedDish;
    grades.push(dish.quality);
    assert.equal(dish.blueprint.materials[0].quality, q);
  }
  assert.deepEqual(grades, ['common', 'good']);
});

test('手作四槽分别生效，不可食底材不营养补给，同槽刷新不叠加', async t => {
  const { state, save, make, tool, settle, reload } = scene(t);
  state().gear.push('sewing', 'coffee_kit', 'computer');
  const tracks = [
    ['tea', 'aroma_drink', 'mat_beeswax_oil', 'decay_resist'],
    ['weave', 'wear_carry', 'mat_linen_silk', 'work_load'],
    ['book', 'media_read', 'mat_bound_notebook', 'study_gain'],
    ['agro', 'care_agri', 'mat_raw_clay', 'craft_quality'],
  ];
  let n = 0;
  for (const [station, subCategory, id, dim] of tracks) {
    const b = await save({ ...pin, name: '图样' + n, station, subCategory, mainMaterial: need(id), allocations: { [dim]: 1 }, portable: false });
    state().pantry = [batch('m', id, 'common', true, 2)];
    for (let i = 0; i < 2; i++) {
      state().vitals.energy = 95;
      assert.match(await make(b), /开工/);
      await settle(++n * 30);
      const wo = state().workOutputs[0], vitals = structuredClone(state().vitals);
      assert.ok(wo.blueprint.effect.nonEdible);
      assert.ok(!wo.blueprint.effect.foodGain);
      await tool('life_item_use', { mode: 'enjoy', item_id: wo.id });
      assert.deepEqual(state().vitals, vitals);
      assert.equal(state().workOutputs.length, 0);
      reload();
      assert.equal(state().activeItemBuffs.filter(x => x.slot === subCategory).length, 1);
    }
  }
  assert.equal(state().activeItemBuffs.length, 4);
});

test('室友赠礼与拼桌按实例拒绝，双轨库存不进托管', async t => {
  for (const [actionType, design] of [['share_meal', stew], ['gift_roommate', stew], ['gift_roommate', pin]]) {
    const { state, save, make, reload, settle } = scene(t);
    const b = await save(design);
    state().gear.push('sewing');
    state().pantry = [batch('one', b.mainMaterial.itemId, 'common', true)];
    assert.match(await make(b), /已开工/);
    await settle(30);
    reload();
    const s = state(), product = s.cookedDishes[0] || s.workOutputs[0];
    const now = new Date(+t0 + 30 * 60000), dateKey = '2026-12-15';
    const id = coopSaveIdentity(s, 'blueprint');
    s.sharedLease = { leaseId: 'L1', status: 'ACTIVE', active: true, stale: false, partnerId: 'duoB', partnerName: '小南',
      townName: '兰州', updatedAtMs: +now, appliedIds: ['lock:L1'], leaseReceipts: [], transferReceipts: [] };
    const ctx = { now, dateKey, saveInstanceId: id.saveInstanceId, saveGeneration: id.saveGeneration,
      trustedSource: true, atHome: true, cityName: '兰州', strictHome: true, companionEnabled: true, authorizeSpend: createSafeSpendAuthorizer(s) };
    const params = actionType === 'share_meal' ? { dishName: b.name, itemId: product.id } : { giftKind: 'item', itemId: product.id };
    const env = { preauthKey: `hub1:${id.saveInstanceId}:${id.saveGeneration}:test:initiator`, role: 'initiator', originHubUuid: 'hub1',
      roomUuid: 'room1', roomGeneration: 1, leaseId: 'L1', initiatorDuoId: 'duoA', initiatorSaveId: id.saveInstanceId,
      initiatorSaveGen: id.saveGeneration, targetDuoId: 'duoB', targetSaveId: 'saveB', targetSaveGen: 1,
      actionType, paramsHash: 'ph-test', trustedAmountCents: 0, originDateKey: dateKey };
    const pa = requestCoopPreauth(s, { preauthKey: env.preauthKey, role: env.role, preauthEnvelope: env, params }, ctx);
    assert.ok(pa.ok, pa.reason);
    const r = applyCoopTicket(s, { ...env, protocolVersion: 2, schemaVersion: 1, ticketId: 'out_bp', stage: 'out', opId: 'bp',
      params, serviceDate: dateKey, helperRewardDate: dateKey, preauthEnvelope: env, preauthId: pa.preauthId,
      executor: { executorRole: 'initiator', executorDuoId: 'duoA', executorSaveId: id.saveInstanceId, executorSaveGen: id.saveGeneration } }, ctx);
    assert.equal(r.code, actionType === 'share_meal' ? 'COOP_DISH_NOT_SHAREABLE' : 'COOP_GIFT_ITEM_INVALID', r.reason);
    assert.equal(Object.keys(s.duoCoopEscrow || {}).length, 0);
    assert.equal((s.cookedDishes[0] || s.workOutputs[0]).id, product.id);
    console.log(actionType, b.track, r.code);
  }
});

test('读档修复的非法品质、分数数量和伪造特产仍不能用于开工，旧无品质可按普通投料', async t => {
  const { state, save, make, reload, stats } = scene(t);
  const b = await save(stew);
  state().pantry = [batch('bad', 'rice', 'fake'), batch('half', 'rice', 'common', false, 1.5)];
  const m = blueprintMaterials().find(m => m.itemId === 'hz_longjing_brew');
  state().specialties = [{ id: 'bad-tea', catalogId: m.itemId, city: m.specialty.city, name: m.name, category: m.specialty.category, charges: 1.5 }];
  reload();
  reload();
  const before = stats();
  assert.match(await make(b), /还缺/);
  assert.deepEqual(stats(), before);
  assert.equal(availableBatches(state())(m).length, 0);
  state().pantry.push(batch('old', 'rice'));
  assert.match(await make(b), /已开工/);
  assert.equal(state().activity.pendingCraft.cookedDish.blueprint.materials[0].id, 'old');
});

test('购买和开工遵守忙占、并发购买只记一次，普通手作不能入柜，错轨与多余参数拒收', async t => {
  const { state, save, make, tool, cook, settle, stats } = scene(t);
  const b = await save(pin), buy = { action: 'workbench', recipe: '底材:mat_linen_silk:普通' };
  state().gear.push('sewing');
  for (const extra of [{ qty: 0 }, { mode: 'use' }, { ingredientChoices: {} }, { category: 'good' }]) {
    assert.match(await cook({ ...buy, ...extra }), /单独开工/);
  }
  const both = await Promise.all([cook(buy), cook(buy)]);
  assert.equal(both.filter(s => s.includes('已入储物篮')).length, 1);
  assert.equal(state().money.ownCash, 486);
  assert.equal(state().pantry[0].qty, 1);
  assert.match(await make(b), /已开工/);
  const before = stats();
  assert.match(await cook(buy), /有空/);
  assert.match(await make(b), /有空/);
  assert.deepEqual(stats(), before);
  await settle(30);
  state().homeDecor.ownedIds = ['lr_cabinet_honor'];
  assert.match(await tool('life_item_use', { mode: 'cabinet', item_id: state().workOutputs[0].id }), /精品.*臻品/);
  assert.ok(!state().workOutputs[0].lockedInCabinet);
});
