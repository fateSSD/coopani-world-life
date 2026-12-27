import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { FESTIVAL_RECIPES } from '../src/festival-recipes.ts';
import { toggleWorkshopPack } from '../src/workshop.ts';

const HOST = {
  log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
  pushEvent: async (e) => e,
  pushDeferred() {},
  store: {},
  drainPendingEvents: async () => [],
};

const OFFICIAL_EGG_ID = 'fest_epiphany_king_cake';
const PERSONAL_P2 = 'mod:personal_notebook:p2';

function makePantry(items) {
  return items.map(([itemId, name, qty], i) => ({
    id: `p-${i}`,
    itemId,
    name,
    qty,
    unitCost: 2,
    origin: 'home-grown',
    quality: 'common',
    qualityLabel: '普通',
    acquiredAt: '2027-01-06T00:00:00.000Z',
  }));
}

function officialEggIngredients() {
  const official = FESTIVAL_RECIPES.find((r) => r.id === OFFICIAL_EGG_ID);
  assert.ok(official);
  return official.ingredients.map((ing) => [ing.anyOf[0], ing.label, 10]);
}

async function openWorld(dataDir, nowRef, rnd = () => 0.1) {
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: false, townUrl: '', hubUrl: '', weatherMode: 'builtin' },
    dataDir,
    botName: '验收',
    now: () => new Date(nowRef.value),
    rnd,
  });
  await world.start(HOST);
  const call = async (args) => (await world.tools().find((t) => t.name === 'life_cook').handler(args)).text;
  return { world, call, stop: async () => { await world.stop().catch(() => {}); } };
}

function qtyOf(rows, id) {
  return rows.filter((d) => d.recipeId === id).reduce((sum, d) => sum + d.qty, 0);
}

async function setupPersonalAndOfficial(personalName, { withOfficial = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'life-heat-setup-'));
  const nowRef = { value: new Date('2027-01-06T09:00:00+08:00') };
  let env = await openWorld(dir, nowRef);
  try {
    const save = await env.call({
      action: 'save_custom',
      custom: { id: 'p2', name: personalName, ingredients: [{ id: 'scallion', qty: 1 }], material_cost: 3, sell_price: 12, hunger: 22 },
    });
    assert.match(save, /mod:personal_notebook:p2/);
    env.world.state.pantry = makePantry([['scallion', '香葱与罗勒', 10], ...officialEggIngredients()]);
    env.world.state.money.cash = 2000;
    env.world.state.money.ownCash = 2000;
    env.world.state.vitals.energy = 90;
    env.world.state.vitals.food = 28;
    env.world.state.job.certs = ['厨师证'];
    env.world.state.skills.cooking = 70;
    env.world.state.gear = ['oven'];

    const personalCookQuery = personalName === '主显节国王杏仁酥饼' ? `id:${PERSONAL_P2}` : personalName;
    const pcook = await env.call({ action: 'cook', recipe: personalCookQuery, mode: 'store' });
    assert.match(pcook, /正在制作中/, `个人全名制作应成功：${pcook}`);
    assert.equal(env.world.state.activity.pendingCraft.cookedDish.recipeId, PERSONAL_P2);
    nowRef.value = new Date(Date.parse(env.world.state.activity.until) + 1000);
    await env.stop();
    env = await openWorld(dir, nowRef);
    await env.call({ action: 'menu' });
    assert.equal(qtyOf(env.world.state.cookedDishes, PERSONAL_P2), 2);

    if (withOfficial) {
      const ocook = await env.call({ action: 'cook', recipe: `id:${OFFICIAL_EGG_ID}`, mode: 'store' });
      assert.match(ocook, /正在制作中/, `官方主显节菜制作应成功：${ocook}`);
      assert.equal(env.world.state.activity.pendingCraft.cookedDish.recipeId, OFFICIAL_EGG_ID);
      nowRef.value = new Date(Date.parse(env.world.state.activity.until) + 1000);
      await env.stop();
      env = await openWorld(dir, nowRef);
      await env.call({ action: 'menu' });
      assert.equal(qtyOf(env.world.state.cookedDishes, OFFICIAL_EGG_ID), 2);
    }
    await env.stop();
    return { dir, baseTime: new Date(nowRef.value), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
  } catch (e) {
    await env.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

async function eatFromSnapshot(base, dish, { reward } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'life-heat-eat-'));
  cpSync(base.dir, dir, { recursive: true });
  const nowRef = { value: new Date(base.baseTime) };
  let env = await openWorld(dir, nowRef);
  try {
    const before = structuredClone(env.world.state.cookedDishes ?? []);
    const reply = await env.call({ action: 'eat_dish', dish });
    const after = structuredClone(env.world.state.cookedDishes ?? []);
    const pendingMeal = env.world.state.activity?.pendingMeal;
    const meal = pendingMeal?.mealBuff?.recipeId ?? null;
    const pendingEgg = pendingMeal?.festivalEgg ?? null;
    const activity = Boolean(env.world.state.activity);
    let completedCredit = null;
    let completedReward = 0;
    let restartedCredit = null;
    let restartedReward = 0;
    if (activity) {
      nowRef.value = new Date(Date.parse(env.world.state.activity.until) + 1000);
      await env.stop();
      env = await openWorld(dir, nowRef);
      await env.call({ action: 'menu' });
      completedCredit = env.world.state.activeMealBuff?.recipeId ?? null;
      completedReward = (env.world.state.moodlets ?? []).filter((m) => m.source === 'fest_epiphany_egg').length;
      await env.stop();
      env = await openWorld(dir, nowRef);
      restartedCredit = env.world.state.activeMealBuff?.recipeId ?? null;
      restartedReward = (env.world.state.moodlets ?? []).filter((m) => m.source === 'fest_epiphany_egg').length;
    }
    if (reward !== undefined) {
      assert.equal(pendingEgg, reward === 'king_figurine' ? 'king_figurine' : null, `彩蛋待结算不符：${dish}`);
      assert.equal(restartedReward, reward ? 1 : 0, `落盘重启后官方彩蛋数量不符：${dish}`);
    }
    return { before, after, reply, pendingEgg, activity, meal, completedCredit, completedReward, restartedCredit, restartedReward };
  } finally {
    await env.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
}

test('个人完整成品名热吃优先于官方别名/模糊：我的国王饼/国王饼/满满的热牛奶均不误吃官方，落盘重启验身份与彩蛋', async () => {
  const official = '主显节国王杏仁酥饼';

  const combo = await setupPersonalAndOfficial('我的国王饼', { withOfficial: true });
  try {
    const r1 = await eatFromSnapshot(combo, '我的国王饼', { reward: null });
    assert.doesNotMatch(r1.reply, /没找到/);
    assert.equal(qtyOf(r1.after, PERSONAL_P2), 1, '我的国王饼应扣个人 1 份');
    assert.equal(qtyOf(r1.after, OFFICIAL_EGG_ID), 2, '我的国王饼不得误扣官方库存');
    assert.equal(r1.meal, PERSONAL_P2);
    assert.equal(r1.restartedCredit, PERSONAL_P2);
    assert.equal(r1.restartedReward, 0);

    const r2 = await eatFromSnapshot(combo, `id:${OFFICIAL_EGG_ID}`, { reward: 'king_figurine' });
    assert.equal(qtyOf(r2.after, OFFICIAL_EGG_ID), 1);
    assert.equal(qtyOf(r2.after, PERSONAL_P2), 2);
    assert.equal(r2.meal, OFFICIAL_EGG_ID);
    assert.equal(r2.restartedCredit, OFFICIAL_EGG_ID);
    assert.equal(r2.restartedReward, 1);

    const r3 = await eatFromSnapshot(combo, official, { reward: 'king_figurine' });
    assert.equal(qtyOf(r3.after, OFFICIAL_EGG_ID), 1);
    assert.equal(qtyOf(r3.after, PERSONAL_P2), 2);
    assert.equal(r3.meal, OFFICIAL_EGG_ID);
  } finally {
    combo.cleanup();
  }

  const alias = await setupPersonalAndOfficial('国王饼', { withOfficial: true });
  try {
    const ra = await eatFromSnapshot(alias, '国王饼', { reward: null });
    assert.equal(qtyOf(ra.after, PERSONAL_P2), 1, '国王饼精确全名应命中个人菜');
    assert.equal(qtyOf(ra.after, OFFICIAL_EGG_ID), 2, '官方别名不得抢走个人完整菜名');
    assert.equal(ra.meal, PERSONAL_P2);
    assert.equal(ra.restartedCredit, PERSONAL_P2);
    assert.equal(ra.restartedReward, 0);
  } finally {
    alias.cleanup();
  }

  const milk = await setupPersonalAndOfficial('满满的热牛奶', { withOfficial: false });
  try {
    const rm = await eatFromSnapshot(milk, '满满的热牛奶', { reward: null });
    assert.doesNotMatch(rm.reply, /没找到/);
    assert.equal(qtyOf(rm.after, PERSONAL_P2), 1);
    assert.equal(rm.meal, PERSONAL_P2);
    assert.equal(rm.restartedCredit, PERSONAL_P2);
    assert.equal(rm.restartedReward, 0);
  } finally {
    milk.cleanup();
  }

  const same = await setupPersonalAndOfficial(official, { withOfficial: true });
  try {
    const amb = await eatFromSnapshot(same, official);
    assert.match(amb.reply, /成品菜格里有 2 个匹配/);
    assert.match(amb.reply, /id:/);
    assert.equal(amb.activity, false);
    assert.equal(qtyOf(amb.after, PERSONAL_P2), 2);
    assert.equal(qtyOf(amb.after, OFFICIAL_EGG_ID), 2);
    const byOfficial = await eatFromSnapshot(same, `id:${OFFICIAL_EGG_ID}`, { reward: 'king_figurine' });
    assert.equal(qtyOf(byOfficial.after, OFFICIAL_EGG_ID), 1);
    assert.equal(qtyOf(byOfficial.after, PERSONAL_P2), 2);
    const byPersonal = await eatFromSnapshot(same, `id:${PERSONAL_P2}`, { reward: null });
    assert.equal(qtyOf(byPersonal.after, PERSONAL_P2), 1);
    assert.equal(qtyOf(byPersonal.after, OFFICIAL_EGG_ID), 2);
  } finally {
    same.cleanup();
  }
});

async function setupPersonalPair({ secondName, order, onlySecond = false }) {
  const dir = mkdtempSync(join(tmpdir(), 'life-id-collision-'));
  const nowRef = { value: new Date('2027-01-06T09:00:00+08:00') };
  let env = await openWorld(dir, nowRef);
  try {
    for (const [id, name] of [['p1', '个人甲'], ['p2', secondName]]) {
      const res = await env.call({
        action: 'save_custom',
        custom: { id, name, ingredients: [{ id: 'scallion', qty: 1 }], material_cost: 3, sell_price: 12, hunger: 22 },
      });
      assert.match(res, /记入个人笔记本/);
    }
    env.world.state.pantry = makePantry([['scallion', '香葱与罗勒', 20]]);
    env.world.state.money.cash = 2000;
    env.world.state.money.ownCash = 2000;
    env.world.state.vitals.energy = 90;
    const targets = onlySecond ? ['p2'] : ['p1', 'p2'];
    for (const id of targets) {
      const r = await env.call({ action: 'cook', recipe: `id:mod:personal_notebook:${id}`, mode: 'store' });
      assert.match(r, /正在制作中/);
      nowRef.value = new Date(Date.parse(env.world.state.activity.until) + 1000);
      await env.stop();
      env = await openWorld(dir, nowRef);
      await env.call({ action: 'menu' });
    }
    await env.stop();
    const statePath = join(dir, 'life-state.json');
    const st = JSON.parse(readFileSync(statePath, 'utf8'));
    for (const d of st.cookedDishes) {
      if (d.recipeId === 'mod:personal_notebook:p1') { d.quality = 'common'; d.qualityLabel = '普通'; }
      if (d.recipeId === 'mod:personal_notebook:p2') { d.quality = 'exquisite'; d.qualityLabel = '超品'; }
    }
    if (!onlySecond) {
      st.cookedDishes.sort((a, b) => order.indexOf(a.recipeId) - order.indexOf(b.recipeId));
    }
    writeFileSync(statePath, JSON.stringify(st, null, 2));

    const now = { value: new Date(nowRef.value) };
    let check = await openWorld(dir, now);
    try {
      const before = structuredClone(check.world.state.cookedDishes);
      const dish = 'mod:personal_notebook:p1';
      const reply = await check.call({ action: 'eat_dish', dish });
      const after = structuredClone(check.world.state.cookedDishes);
      const result = {
        before,
        reply,
        after: after.map((d) => ({ id: d.recipeId, qty: d.qty })),
        meal: check.world.state.activity?.pendingMeal?.mealBuff?.recipeId ?? null,
        restartedCredit: null,
      };
      if (check.world.state.activity) {
        now.value = new Date(Date.parse(check.world.state.activity.until) + 1000);
        await check.stop();
        check = await openWorld(dir, now);
        await check.call({ action: 'menu' });
        result.restartedCredit = check.world.state.activeMealBuff?.recipeId ?? null;
      }
      return { dir, result, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
    } finally {
      await check.stop().catch(() => {});
    }
  } catch (e) {
    await env.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

test('裸命名空间 ID 先于同名他菜品名：p1/p2 撞名与两种入库顺序、仅 p2 库存、停用 dbcook 包回归', async () => {
  const p1 = 'mod:personal_notebook:p1';
  const p2 = 'mod:personal_notebook:p2';
  for (const [order, orderLabel] of [
    [[p2, p1], 'p2 先入库（超品）'],
    [[p1, p2], 'p1 先入库（普通）'],
  ]) {
    const setup = await setupPersonalPair({ secondName: p1, order });
    try {
      const { result } = setup;
      assert.doesNotMatch(result.reply, /没找到/, orderLabel);
      const q1 = result.after.find((x) => x.id === p1)?.qty ?? 0;
      const q2 = result.after.find((x) => x.id === p2)?.qty ?? 0;
      assert.equal(q1, 1, `${orderLabel}: 裸 ID 必须先扣精确 ID 的 p1`);
      assert.equal(q2, 2, `${orderLabel}: 名为 p1 的 p2 不得被截获`);
      assert.equal(result.meal, p1);
      assert.equal(result.restartedCredit, p1, `${orderLabel}: 重启后正餐身份仍为 p1`);
    } finally {
      setup.cleanup();
    }
  }

  const only = await setupPersonalPair({ secondName: p1, order: [p2], onlySecond: true });
  try {
    assert.match(only.result.reply, /没找到/);
    assert.equal(only.result.after.find((x) => x.id === p2)?.qty, 2);
    assert.equal(only.result.meal, null);
  } finally {
    only.cleanup();
  }

  const dir = mkdtempSync(join(tmpdir(), 'life-disabled-ns-'));
  const modDir = join(dir, 'mods', 'dbcook');
  mkdirSync(modDir, { recursive: true });
  writeFileSync(join(modDir, 'manifest.json'), JSON.stringify({
    schemaVersion: 2, modId: 'dbcook', name: '自建工坊', version: '1.0.0', author: 'test', minCoreVersion: '2.1.13', tags: ['recipe'], tokenImpact: 0,
  }));
  writeFileSync(join(modDir, 'recipes.json'), JSON.stringify({
    recipes: [{ id: 'm1', name: '工坊测试菜', kind: 'dish', tier: 'simple', ingredients: [{ id: 'tomato', qty: 1 }], materialCostOwnCash: 4, baseSellPrice: 12, effects: { hunger: 24, cozy: 3 } }],
  }));
  const nowRef = { value: new Date('2027-01-06T09:00:00+08:00') };
  let env = await openWorld(dir, nowRef);
  try {
    const save = await env.call({
      action: 'save_custom',
      custom: { id: 'p2', name: 'mod:dbcook:m1', ingredients: [{ id: 'scallion', qty: 1 }], material_cost: 3, sell_price: 12, hunger: 22 },
    });
    assert.match(save, /mod:personal_notebook:p2/);
    env.world.state.pantry = makePantry([['scallion', '香葱与罗勒', 10], ['tomato', '西红柿', 10]]);
    env.world.state.money.cash = 1000;
    env.world.state.money.ownCash = 1000;
    env.world.state.vitals.energy = 90;
    const made = await env.call({ action: 'cook', recipe: 'id:mod:personal_notebook:p2', mode: 'store' });
    assert.match(made, /正在制作中/);
    nowRef.value = new Date(Date.parse(env.world.state.activity.until) + 1000);
    await env.stop();
    env = await openWorld(dir, nowRef);
    await env.call({ action: 'menu' });
    await env.stop();
    const toggled = toggleWorkshopPack(dir, 'dbcook', false);
    assert.equal(toggled.ok, true, JSON.stringify(toggled));

    env = await openWorld(dir, nowRef);
    const snapshot = () => JSON.stringify({
      pantry: env.world.state.pantry,
      money: env.world.state.money,
      cooked: env.world.state.cookedDishes,
      activity: env.world.state.activity ?? null,
    });
    for (const target of ['mod:dbcook:m1', 'id:mod:dbcook:m1']) {
      const before = snapshot();
      const cookReply = await env.call({ action: 'cook', recipe: target, mode: 'store' });
      assert.match(cookReply, /没找到/, `停用包命名空间制作应拒绝：${target}`);
      assert.equal(snapshot(), before, `停用包制作拒绝后零变化：${target}`);
      const eatReply = await env.call({ action: 'eat_dish', dish: target });
      assert.match(eatReply, /没找到/, `停用包命名空间热吃应拒绝：${target}`);
      assert.equal(snapshot(), before, `停用包热吃拒绝后零变化：${target}`);
    }
    const okReply = await env.call({ action: 'eat_dish', dish: 'id:mod:personal_notebook:p2' });
    assert.doesNotMatch(okReply, /没找到/);
    assert.equal(env.world.state.cookedDishes.find((d) => d.recipeId === 'mod:personal_notebook:p2').qty, 1);
  } finally {
    await env.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
});
