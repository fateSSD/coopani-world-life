import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';
import { FESTIVAL_RECIPES } from '../src/festival-recipes.ts';
import { RECIPES } from '../src/state.ts';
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

    const personalCookQuery = personalName.replace(/\s+/g, '') === '主显节国王杏仁酥饼' ? `id:${PERSONAL_P2}` : personalName;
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

function reorderCookedDishes(base, order) {
  const dir = mkdtempSync(join(tmpdir(), 'life-heat-order-'));
  cpSync(base.dir, dir, { recursive: true });
  const statePath = join(dir, 'life-state.json');
  const st = JSON.parse(readFileSync(statePath, 'utf8'));
  st.cookedDishes.sort((a, b) => order.indexOf(a.recipeId) - order.indexOf(b.recipeId));
  writeFileSync(statePath, JSON.stringify(st, null, 2));
  return { dir, baseTime: base.baseTime, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('热吃与制作共用去内部空白规范键：普通/全角空格、正反入库序、规范同名多 ID 歧义零耗与重启奖励回归', async () => {
  const official = '主显节国王杏仁酥饼';
  // 个人名无空格 + 官方，普通空格查询，正反入库顺序
  const combo = await setupPersonalAndOfficial('我的国王饼', { withOfficial: true });
  const reverse = reorderCookedDishes(combo, [OFFICIAL_EGG_ID, PERSONAL_P2]);
  try {
    for (const base of [combo, reverse]) {
      for (const q of ['我的 国王饼', '我的\u3000国王饼']) {
        const r = await eatFromSnapshot(base, q, { reward: null });
        assert.doesNotMatch(r.reply, /没找到/, q);
        assert.equal(qtyOf(r.after, PERSONAL_P2), 1, `${q} 应扣个人 1 份`);
        assert.equal(qtyOf(r.after, OFFICIAL_EGG_ID), 2, `${q} 不得扣官方`);
        assert.equal(r.meal, PERSONAL_P2);
        assert.equal(r.restartedCredit, PERSONAL_P2);
        assert.equal(r.restartedReward, 0);
      }
    }
  } finally {
    combo.cleanup();
    reverse.cleanup();
  }

  // 个人存名含空格 + 官方，无空格查询（反向）
  const storedSpace = await setupPersonalAndOfficial('我的 国王饼', { withOfficial: true });
  try {
    for (const q of ['我的国王饼', '我的\u3000国王饼']) {
      const r = await eatFromSnapshot(storedSpace, q, { reward: null });
      assert.equal(qtyOf(r.after, PERSONAL_P2), 1, `${q} 应命中含空格存名的个人菜`);
      assert.equal(qtyOf(r.after, OFFICIAL_EGG_ID), 2);
      assert.equal(r.meal, PERSONAL_P2);
      assert.equal(r.restartedCredit, PERSONAL_P2);
      assert.equal(r.restartedReward, 0);
    }
  } finally {
    storedSpace.cleanup();
  }

  // 规范同名多 ID（含存名/查询夹空格或全角空格）：必须歧义拒绝零消耗并列出全部 ID，不可由品质或官方模糊兜底
  const sameSpace = await setupPersonalAndOfficial('主显节 国王杏仁酥饼', { withOfficial: true });
  const sameSpaceReverse = reorderCookedDishes(sameSpace, [OFFICIAL_EGG_ID, PERSONAL_P2]);
  try {
    for (const base of [sameSpace, sameSpaceReverse]) {
      for (const q of [official, '主显节 国王杏仁酥饼', '主显节\u3000国王杏仁酥饼']) {
        const amb = await eatFromSnapshot(base, q);
        assert.match(amb.reply, /成品菜格里有 2 个匹配/, q);
        assert.match(amb.reply, /id:/);
        assert.equal(amb.activity, false);
        assert.equal(qtyOf(amb.after, PERSONAL_P2), 2);
        assert.equal(qtyOf(amb.after, OFFICIAL_EGG_ID), 2);
      }
      const byOfficial = await eatFromSnapshot(base, `id:${OFFICIAL_EGG_ID}`, { reward: 'king_figurine' });
      assert.equal(qtyOf(byOfficial.after, OFFICIAL_EGG_ID), 1);
      assert.equal(qtyOf(byOfficial.after, PERSONAL_P2), 2);
      const byPersonal = await eatFromSnapshot(base, `id:${PERSONAL_P2}`, { reward: null });
      assert.equal(qtyOf(byPersonal.after, PERSONAL_P2), 1);
      assert.equal(qtyOf(byPersonal.after, OFFICIAL_EGG_ID), 2);
    }
  } finally {
    sameSpace.cleanup();
    sameSpaceReverse.cleanup();
  }
});

test('旧档鳜鱼成品裸官方 ID 查询命中并归现代身份；个人菜名等于现代 ID 不误扣', async () => {
  const fish = 'steamed_mandarin_fish';
  const former = '清蒸芦花肥鳜鱼';
  const current = '清蒸鲜肥鳜鱼';
  const officialFish = RECIPES.find((r) => r.id === fish);
  assert.ok(officialFish);
  const dir = mkdtempSync(join(tmpdir(), 'life-fish-legacy-'));
  const nowRef = { value: new Date('2027-01-06T09:00:00+08:00') };
  let env = await openWorld(dir, nowRef);
  try {
    env.world.state.pantry = makePantry([
      ['scallion', '香葱与罗勒', 10],
      ...officialFish.ingredients.map((ing) => [ing.anyOf[0], ing.label, 10]),
    ]);
    env.world.state.money.cash = 2000;
    env.world.state.money.ownCash = 2000;
    env.world.state.vitals.energy = 90;
    env.world.state.job.certs = ['厨师证'];
    env.world.state.skills.cooking = 70;
    const cooked = await env.call({ action: 'cook', recipe: `id:${fish}`, mode: 'store' });
    assert.match(cooked, /正在制作中/, cooked);
    nowRef.value = new Date(Date.parse(env.world.state.activity.until) + 1000);
    await env.stop();
    env = await openWorld(dir, nowRef);
    await env.call({ action: 'menu' });
    assert.equal(qtyOf(env.world.state.cookedDishes, fish), 2);
    await env.stop();

    const modernBase = { dir, baseTime: new Date(nowRef.value), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
    const oldDir = mkdtempSync(join(tmpdir(), 'life-fish-old-'));
    cpSync(dir, oldDir, { recursive: true });
    const oldStatePath = join(oldDir, 'life-state.json');
    const st = JSON.parse(readFileSync(oldStatePath, 'utf8'));
    for (const d of st.cookedDishes) {
      if (d.recipeId === fish) { d.recipeId = former; d.name = former; }
    }
    writeFileSync(oldStatePath, JSON.stringify(st, null, 2));
    const oldBase = { dir: oldDir, baseTime: modernBase.baseTime, cleanup: () => rmSync(oldDir, { recursive: true, force: true }) };
    try {
      for (const q of [fish, `id:${fish}`, current, former, '清蒸鳜鱼', 'eat_dish']) {
        const r = await eatFromSnapshot(oldBase, q);
        assert.doesNotMatch(r.reply, /没找到/, `旧档鳜鱼查询 ${q} 应命中`);
        assert.equal(qtyOf(r.after, former), 1, `${q} 应扣旧档成品 1 份`);
        assert.equal(r.meal, fish, `${q} 待完餐身份应映射为现代官方 ID`);
        assert.equal(r.restartedCredit, fish, `${q} 重启后完餐身份应为现代官方 ID`);
      }
      const modern = await eatFromSnapshot(modernBase, fish);
      assert.equal(qtyOf(modern.after, fish), 1);
      assert.equal(modern.meal, fish);
      const modernFormerQuery = await eatFromSnapshot(modernBase, former);
      assert.equal(qtyOf(modernFormerQuery.after, fish), 1);
      assert.equal(modernFormerQuery.meal, fish);
    } finally {
      oldBase.cleanup();
    }

    // 仅存在菜名恰等于现代 ID 的个人菜：裸官方 ID / 显式官方 ID 均拒绝且零扣个人
    const personalDir = mkdtempSync(join(tmpdir(), 'life-fish-personal-name-'));
    const personalNow = { value: new Date('2027-01-06T09:00:00+08:00') };
    let pEnv = await openWorld(personalDir, personalNow);
    try {
      const saved = await pEnv.call({
        action: 'save_custom',
        custom: { id: 'p2', name: fish, ingredients: [{ id: 'scallion', qty: 1 }], material_cost: 3, sell_price: 12, hunger: 22 },
      });
      assert.match(saved, /mod:personal_notebook:p2/);
      pEnv.world.state.pantry = makePantry([['scallion', '香葱与罗勒', 10]]);
      pEnv.world.state.money.cash = 1000;
      pEnv.world.state.money.ownCash = 1000;
      pEnv.world.state.vitals.energy = 90;
      const made = await pEnv.call({ action: 'cook', recipe: `id:${PERSONAL_P2}`, mode: 'store' });
      assert.match(made, /正在制作中/);
      personalNow.value = new Date(Date.parse(pEnv.world.state.activity.until) + 1000);
      await pEnv.stop();
      pEnv = await openWorld(personalDir, personalNow);
      await pEnv.call({ action: 'menu' });
      assert.equal(qtyOf(pEnv.world.state.cookedDishes, PERSONAL_P2), 2);
      for (const q of [fish, `id:${fish}`]) {
        const reply = await pEnv.call({ action: 'eat_dish', dish: q });
        assert.match(reply, /没找到/, `${q} 不得误扣菜名恰等于官方 ID 的个人菜`);
        assert.equal(qtyOf(pEnv.world.state.cookedDishes, PERSONAL_P2), 2);
      }
      const okPersonal = await pEnv.call({ action: 'eat_dish', dish: `id:${PERSONAL_P2}` });
      assert.doesNotMatch(okPersonal, /没找到/);
      assert.equal(qtyOf(pEnv.world.state.cookedDishes, PERSONAL_P2), 1);
    } finally {
      await pEnv.stop().catch(() => {});
      rmSync(personalDir, { recursive: true, force: true });
    }
  } catch (e) {
    await env.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
});

function tsxImportArgs() {
  const out = [];
  const seen = new Set();
  const ev = process.execArgv;
  const push = (args) => {
    const key = args.join('\0');
    if (!seen.has(key)) { seen.add(key); out.push(...args); }
  };
  for (let i = 0; i < ev.length; i += 1) {
    if (ev[i] === '--import' && ev[i + 1]) { push(['--import', ev[i + 1]]); i += 1; }
    else if (ev[i].startsWith('--import=')) push([ev[i]]);
  }
  return out;
}

test('独立进程落盘重启：空白不同的个人全名热吃只扣个人、分步跨进程完餐身份与奖励保持个人', async () => {
  const { execFileSync } = await import('node:child_process');
  // 存名含普通空格，查询改为无空格或全角空格：验证停服落盘后跨进程仍按规范键命中个人菜
  const base = await setupPersonalAndOfficial('我的 国王饼', { withOfficial: true });
  try {
    const worldUrl = new URL('../src/world.ts', import.meta.url).href;
    const configUrl = new URL('../src/config.ts', import.meta.url).href;
    const childCode = `
      const { readFileSync } = await import('node:fs');
      const { join } = await import('node:path');
      const { LifeWorld } = await import(${JSON.stringify(worldUrl)});
      const { LIFE_DEFAULTS } = await import(${JSON.stringify(configUrl)});
      const host = { log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, pushEvent: async (e) => e, pushDeferred() {}, store: {}, drainPendingEvents: async () => [] };
      const [op, dir, atMs, dish] = process.argv.slice(1);
      const now = new Date(Number(atMs));
      const w = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: false, townUrl: '', hubUrl: '', weatherMode: 'builtin' }, dataDir: dir, botName: '验收', now: () => new Date(now), rnd: () => 0.1 });
      await w.start(host);
      const call = async (a) => (await w.tools().find((t) => t.name === 'life_cook').handler(a)).text;
      const disk = () => JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
      const summary = () => {
        const s = w.state;
        return {
          stock: (s.cookedDishes ?? []).map((d) => [d.recipeId, d.qty]),
          activity: s.activity?.label ?? null,
          meal: s.activity?.pendingMeal?.mealBuff?.recipeId ?? null,
          egg: s.activity?.pendingMeal?.festivalEgg ?? null,
          clearing: s.activity?.pendingMeal?.clearFishSurplus === true,
          credit: s.activeMealBuff?.recipeId ?? null,
          reward: (s.moodlets || []).filter((m) => m.source === 'fest_epiphany_egg').length,
          until: s.activity?.until ?? null,
        };
      };
      if (op === 'heat') {
        const reply = await call({ action: 'eat_dish', dish });
        const mid = summary();
        const until = mid.until;
        await w.stop();
        const persisted = disk();
        console.log(JSON.stringify({ op, reply, ...mid, persistedStock: (persisted.cookedDishes ?? []).map((d) => [d.recipeId, d.qty]), persistedClear: persisted.activity?.pendingMeal?.clearFishSurplus === true }));
      } else if (op === 'peek') {
        const before = summary();
        const persisted = disk();
        await w.stop();
        console.log(JSON.stringify({ op, ...before, persistedStock: (persisted.cookedDishes ?? []).map((d) => [d.recipeId, d.qty]), persistedMeal: persisted.activity?.pendingMeal?.mealBuff?.recipeId ?? null, persistedClear: persisted.activity?.pendingMeal?.clearFishSurplus === true }));
      } else if (op === 'settle') {
        await call({ action: 'menu' });
        const afterMenu = summary();
        await w.stop();
        const persisted = disk();
        console.log(JSON.stringify({ op, stockAfter: (persisted.cookedDishes ?? []).map((d) => [d.recipeId, d.qty]), creditAfter: persisted.activeMealBuff?.recipeId ?? null, rewardAfter: (persisted.moodlets || []).filter((m) => m.source === 'fest_epiphany_egg').length, activityAfter: persisted.activity?.label ?? null, ...afterMenu }));
      } else {
        const before = summary();
        const persisted = disk();
        await w.stop();
        console.log(JSON.stringify({ op, ...before, restartStock: (persisted.cookedDishes ?? []).map((d) => [d.recipeId, d.qty]), restartCredit: persisted.activeMealBuff?.recipeId ?? null, restartReward: (persisted.moodlets || []).filter((m) => m.source === 'fest_epiphany_egg').length }));
      }
    `;
    const importArgs = tsxImportArgs();
    for (const dish of ['我的国王饼', '我的\u3000国王饼']) {
      const cloneDir = mkdtempSync(join(tmpdir(), 'life-heat-child-'));
      try {
        cpSync(base.dir, cloneDir, { recursive: true });
        const runOp = (op, atMs) => {
          const out = execFileSync(process.execPath, [
            ...importArgs, '--input-type=module', '-e', childCode, '--', op, cloneDir, String(atMs), dish,
          ], { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
          return JSON.parse(out.trim().split('\n').pop());
        };
        const t0 = base.baseTime.getTime();
        const heat = runOp('heat', t0);
        assert.doesNotMatch(heat.reply, /没找到/, `查询 ${dish} 应命中个人菜`);
        assert.deepEqual(heat.stock.find(([id]) => id === PERSONAL_P2)?.[1], 1, `${dish} 应扣个人 1 份`);
        assert.deepEqual(heat.stock.find(([id]) => id === OFFICIAL_EGG_ID)?.[1], 2, `${dish} 不得扣官方`);
        assert.equal(heat.meal, PERSONAL_P2);
        assert.equal(heat.egg, null);
        assert.equal(heat.clearing, false);
        assert.deepEqual(heat.persistedStock.find(([id]) => id === PERSONAL_P2)?.[1], 1, `${dish} 落盘库存应扣个人`);
        assert.equal(heat.persistedClear, false);

        const peek = runOp('peek', t0 + 1000);
        assert.equal(peek.activity, heat.activity, `${dish} 中途重启应保留同一活动`);
        assert.equal(peek.meal, PERSONAL_P2);
        assert.equal(peek.clearing, false);
        assert.equal(peek.persistedMeal, PERSONAL_P2);
        assert.equal(peek.persistedClear, false);
        assert.deepEqual(peek.stock.find(([id]) => id === PERSONAL_P2)?.[1], 1);
        assert.deepEqual(peek.stock.find(([id]) => id === OFFICIAL_EGG_ID)?.[1], 2);

        const untilMs = Date.parse(heat.until);
        const settle = runOp('settle', untilMs + 1000);
        assert.deepEqual(settle.stockAfter.find(([id]) => id === PERSONAL_P2)?.[1], 1);
        assert.deepEqual(settle.stockAfter.find(([id]) => id === OFFICIAL_EGG_ID)?.[1], 2);
        assert.equal(settle.creditAfter, PERSONAL_P2);
        assert.equal(settle.rewardAfter, 0);

        const final = runOp('final', untilMs + 3000);
        assert.deepEqual(final.restartStock.find(([id]) => id === PERSONAL_P2)?.[1], 1);
        assert.deepEqual(final.restartStock.find(([id]) => id === OFFICIAL_EGG_ID)?.[1], 2);
        assert.equal(final.restartCredit, PERSONAL_P2);
        assert.equal(final.restartReward, 0);
      } finally {
        rmSync(cloneDir, { recursive: true, force: true });
      }
    }
  } finally {
    base.cleanup();
  }
});
