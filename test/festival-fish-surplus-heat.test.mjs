import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LifeWorld } from '../src/world.ts';
import { LIFE_DEFAULTS } from '../src/config.ts';

const HOST = {
  log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
  pushEvent: async (e) => e,
  pushDeferred() {},
  store: {},
  drainPendingEvents: async () => [],
};
const PERSONAL_P2 = 'mod:personal_notebook:p2';
const FISH = 'fest_whole_fish_surplus';
const SURPLUS_NAME = '年年有余红烧整鱼（留余半尾）';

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

async function openWorld(dataDir, nowRef) {
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: false, townUrl: '', hubUrl: '', weatherMode: 'builtin' },
    dataDir,
    botName: '验收',
    now: () => new Date(nowRef.value),
    rnd: () => 0.1,
  });
  await world.start(HOST);
  const call = async (args) => (await world.tools().find((t) => t.name === 'life_cook').handler(args)).text;
  return { world, call, stop: async () => { await world.stop().catch(() => {}); } };
}

function makePantry(items) {
  return items.map(([itemId, name, qty], i) => ({
    id: `org${i}`,
    itemId,
    name,
    qty,
    unitCost: 3,
    origin: 'home-grown',
    quality: 'common',
    qualityLabel: '普通',
    acquiredAt: '2027-02-05T00:00:00.000Z',
  }));
}

function readDisk(dataDir) {
  return JSON.parse(readFileSync(join(dataDir, 'life-state.json'), 'utf8'));
}

/** 用公开 life_cook 工具真实落盘制作：个人菜 2 份、官方整鱼成品（同名场景）与留余半尾。 */
async function buildBaseScenario(tag) {
  const dir = mkdtempSync(join(tmpdir(), `life-fish-surplus-base-${tag}-`));
  const nowRef = { value: Date.parse('2027-02-05T12:00:00+08:00') };
  let env = await openWorld(dir, nowRef);
  const reopen = async () => { await env.stop(); env = await openWorld(dir, nowRef); };
  const call = (args) => env.call(args);
  const finishActivity = async () => {
    const until = Date.parse(env.world.state.activity.until);
    await env.stop();
    nowRef.value = until + 1000;
    env = await openWorld(dir, nowRef);
    await call({ action: 'menu' });
  };
  try {
    const personalName = tag === 'same' ? '年年有余红烧整鱼' : '我的清蒸整鱼';
    const saved = await call({
      action: 'save_custom',
      custom: { id: 'p2', name: personalName, ingredients: [{ id: 'scallion', qty: 1 }], material_cost: 3, sell_price: 12, hunger: 22 },
    });
    assert.match(saved, /mod:personal_notebook:p2/);
    const s = env.world.state;
    s.job.certs = ['厨师证'];
    s.skills.cooking = 70;
    s.vitals.food = 28;
    s.pantry = makePantry([['mandarin_fish', '鲜鱼', 4], ['scallion', '香葱与罗勒', 4], ['soybean', '黄豆', 4]]);

    const pcook = await call({ action: 'cook', recipe: tag === 'same' ? `id:${PERSONAL_P2}` : personalName, mode: 'store' });
    assert.match(pcook, /正在制作中/, `个人菜真实制作应开工：${pcook}`);
    assert.equal(env.world.state.activity.pendingCraft.cookedDish.recipeId, PERSONAL_P2);
    await finishActivity();
    assert.equal((env.world.state.cookedDishes ?? []).find((d) => d.recipeId === PERSONAL_P2)?.qty, 2, '个人菜应实做落盘 2 份');

    if (tag === 'same') {
      const ocook = await call({ action: 'cook', recipe: `id:${FISH}`, mode: 'store' });
      assert.match(ocook, /正在制作中/, `官方整鱼 store 应开工：${ocook}`);
      await finishActivity();
      assert.equal((env.world.state.cookedDishes ?? []).find((d) => d.recipeId === FISH)?.qty, 2, '官方整鱼应实做落盘 2 份');
      const firstEat = await call({ action: 'eat_dish', dish: `id:${FISH}` });
      assert.doesNotMatch(firstEat, /没找到/);
      assert.equal(env.world.state.activity?.pendingMeal?.mealBuff?.recipeId ?? null, FISH);
      await finishActivity();
      assert.equal((env.world.state.cookedDishes ?? []).find((d) => d.recipeId === FISH)?.qty, 1, '吃掉 1 份官方整鱼后应剩 1 份');
    } else {
      const officialEat = await call({ action: 'cook', recipe: `id:${FISH}`, mode: 'eat' });
      assert.match(officialEat, /年年有余红烧整鱼/, `官方整鱼现做现吃应开工：${officialEat}`);
      assert.equal(env.world.state.activity?.pendingMeal?.mealBuff?.recipeId ?? null, FISH);
      await finishActivity();
      assert.equal((env.world.state.cookedDishes ?? []).some((d) => d.recipeId === FISH), false, '现做现吃不落成品菜格');
    }
    assert.equal(env.world.state.festivalState?.fishSurplus?.dishName, SURPLUS_NAME, '完餐应自然生成留余半尾');

    // 次日 09:00 重启并结算到新一天，保存落盘基准副本供各查询克隆
    await env.stop();
    nowRef.value = Date.parse('2027-02-06T09:00:00+08:00');
    env = await openWorld(dir, nowRef);
    await call({ action: 'menu' });
    await env.stop();
    const base = readDisk(dir);
    assert.equal(base.festivalState?.fishSurplus?.dishName, SURPLUS_NAME, '次日重启后留余仍应在');
    assert.equal((base.activity ?? null), null, '次日基准应无进行中活动');
    const stock = (base.cookedDishes ?? []).map((d) => [d.recipeId, d.qty]);
    assert.deepEqual(stock.find(([id]) => id === PERSONAL_P2)?.[1], 2);
    assert.equal(stock.find(([id]) => id === FISH)?.[1] ?? 0, tag === 'same' ? 1 : 0);
    return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
  } catch (e) {
    await env.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

function makeChildSource() {
  const worldUrl = new URL('../src/world.ts', import.meta.url).href;
  const configUrl = new URL('../src/config.ts', import.meta.url).href;
  return `
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { LifeWorld } = await import(${JSON.stringify(worldUrl)});
    const { LIFE_DEFAULTS } = await import(${JSON.stringify(configUrl)});
    const host = { log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, pushEvent: async (e) => e, pushDeferred() {}, store: {}, drainPendingEvents: async () => [] };
    const [op, dir, atMs, dish] = process.argv.slice(1);
    const now = Number(atMs);
    const w = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: false, townUrl: '', hubUrl: '', weatherMode: 'builtin' }, dataDir: dir, botName: '验收', now: () => new Date(now), rnd: () => 0.1 });
    await w.start(host);
    const call = async (a) => (await w.tools().find((t) => t.name === 'life_cook').handler(a)).text;
    const disk = () => JSON.parse(readFileSync(join(dir, 'life-state.json'), 'utf8'));
    const snap = (s) => ({
      stock: (s.cookedDishes ?? []).map((d) => ({ id: d.recipeId, name: d.name, qty: d.qty })),
      surplus: s.festivalState?.fishSurplus?.dishName ?? null,
      credit: s.activeMealBuff?.recipeId ?? null,
      reward: (s.moodlets ?? []).filter((m) => m.source === 'fest_epiphany_egg').length,
    });
    const activityOf = (s) => ({
      label: s.activity?.label ?? null,
      minutes: s.activity?.minutes ?? null,
      clearing: s.activity?.pendingMeal?.clearFishSurplus === true,
      meal: s.activity?.pendingMeal?.mealBuff?.recipeId ?? null,
      until: s.activity?.until ?? null,
    });
    if (op === 'heat') {
      const before = snap(w.state);
      const reply = await call({ action: 'eat_dish', dish });
      const mid = { ...activityOf(w.state), ...snap(w.state) };
      await w.stop();
      const persisted = disk();
      console.log(JSON.stringify({ op, reply, mid, afterStop: { ...activityOf(persisted), ...snap(persisted) } }));
    } else if (op === 'peek') {
      const state = { ...activityOf(w.state), ...snap(w.state) };
      await w.stop();
      const persisted = disk();
      console.log(JSON.stringify({ op, state, persisted: { ...activityOf(persisted), ...snap(persisted) } }));
    } else if (op === 'settle') {
      const before = { ...activityOf(w.state), ...snap(w.state) };
      await call({ action: 'menu' });
      await w.stop();
      const persisted = disk();
      console.log(JSON.stringify({ op, before, after: { ...activityOf(persisted), ...snap(persisted) } }));
    } else {
      const before = { ...activityOf(w.state), ...snap(w.state) };
      await w.stop();
      const persisted = disk();
      console.log(JSON.stringify({ op, before, state: { ...activityOf(persisted), ...snap(persisted) } }));
    }
  `;
}

function qtyIn(snapshot, id) {
  return snapshot.stock.filter((d) => d.id === id).reduce((sum, d) => sum + d.qty, 0);
}

function runStep(childSource, op, dir, timeMs, dish = '') {
  const out = execFileSync(process.execPath, [
    ...tsxImportArgs(), '--input-type=module', '-e', childSource, '--', op, dir, String(timeMs), dish,
  ], { cwd: new URL('..', import.meta.url), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return JSON.parse(out.trim().split('\n').pop());
}

/** 独立进程：热吃 → 中途另启进程回读落盘活动 → 到点另启进程完餐 → 再另启进程回读最终存档。 */
function runTrial(childSource, baseDir, dish) {
  const dir = mkdtempSync(join(tmpdir(), 'life-fish-surplus-trial-'));
  cpSync(baseDir, dir, { recursive: true });
  try {
    const t0 = Date.parse('2027-02-06T09:00:01+08:00');
    const heat = runStep(childSource, 'heat', dir, t0, dish);
    if (!heat.mid.label) return { dir, heat, activity: false, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
    const untilMs = Date.parse(heat.mid.until);
    assert.ok(Number.isFinite(untilMs) && untilMs > t0, '热吃应进入有明确结束时间的活动');
    const peek = runStep(childSource, 'peek', dir, t0 + 1000);
    const settle = runStep(childSource, 'settle', dir, untilMs + 1000);
    const final = runStep(childSource, 'final', dir, untilMs + 3000);
    return {
      dir,
      heat,
      activity: true,
      peek,
      settle,
      final,
      cleanup: () => rmSync(dir, { recursive: true, force: true }),
    };
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

test('次日留余半尾不抢占库存完整菜名/空白变体/命名空间 ID：实做落盘跨日跨进程重启核对消耗、活动、归属与留余', async () => {
  const base = await buildBaseScenario('unique');
  const childSource = makeChildSource();
  try {
    for (const dish of ['我的清蒸整鱼', '我的 清蒸整鱼', '我的清蒸整 鱼', 'mod:personal_notebook:p2', `id:${PERSONAL_P2}`]) {
      const trial = runTrial(childSource, base.dir, dish);
      try {
        const { heat, peek, settle, final } = trial;
        assert.doesNotMatch(heat.reply, /没找到|留余半尾|热透吃了/, `${dish} 不应误吞留余或报未找到：${heat.reply}`);
        // 兼容不同品质标签前缀，只要求是非留余的普通热吃活动且 20 分钟
        assert.match(heat.mid.label, /^加热吃「.*我的清蒸整鱼」$/, `${dish} 活动标签应为个人菜`);
        assert.equal(heat.mid.minutes, 20, `${dish} 普通热吃耗时应为 20 分钟`);
        assert.equal(heat.mid.clearing, false, `${dish} 不得设置 clearFishSurplus`);
        assert.equal(heat.mid.meal, null, `${dish} 高档宴席余韵按规则保留、不另挂新正餐`);
        assert.equal(qtyIn(heat.mid, PERSONAL_P2), 1, `${dish} 应消耗个人菜 2→1`);
        assert.equal(heat.mid.surplus, SURPLUS_NAME, `${dish} 每扣半尾必须仍在`);
        assert.equal(heat.afterStop.clearing, false);
        assert.equal(qtyIn(heat.afterStop, PERSONAL_P2), 1);
        assert.equal(heat.afterStop.surplus, SURPLUS_NAME);

        assert.equal(peek.persisted.label, heat.mid.label, `${dish} 中途重启应恢复同一活动`);
        assert.equal(peek.persisted.clearing, false);
        assert.equal(qtyIn(peek.persisted, PERSONAL_P2), 1);
        assert.equal(peek.persisted.surplus, SURPLUS_NAME);
        assert.equal(peek.persisted.meal, null);

        assert.equal(qtyIn(settle.after, PERSONAL_P2), 1, `${dish} 完餐后个人菜仍应为 1 份`);
        assert.equal(settle.after.surplus, SURPLUS_NAME, `${dish} 完餐后砂锅半尾仍应保留`);
        assert.equal(settle.after.label, null);
        assert.equal(settle.after.credit, FISH, `${dish} 原宴席余韵保留`);
        assert.equal(settle.after.reward, 0);

        assert.equal(qtyIn(final.state, PERSONAL_P2), 1, `${dish} 另启进程回读个人菜仍为 1 份`);
        assert.equal(final.state.surplus, SURPLUS_NAME, `${dish} 另启进程回读半尾仍在`);
        assert.equal(final.state.credit, FISH);
        assert.equal(final.state.reward, 0);
      } finally {
        trial.cleanup();
      }
    }

    // 裸官方 ID 与显式 id: 在仅有个人库存时不得把砂锅半尾当二段留余，零消耗拒绝
    for (const dish of [FISH, `id:${FISH}`]) {
      const trial = runTrial(childSource, base.dir, dish);
      try {
        assert.match(trial.heat.reply, /没找到/, `${dish} 不应被当作留余二段请求`);
        assert.equal(trial.activity, false);
        assert.equal(trial.heat.mid.label, null);
        assert.equal(trial.heat.mid.clearing, false);
        assert.equal(trial.heat.mid.surplus, SURPLUS_NAME);
        assert.equal(qtyIn(trial.heat.afterStop, PERSONAL_P2), 2);
        assert.equal(trial.heat.afterStop.surplus, SURPLUS_NAME);
      } finally {
        trial.cleanup();
      }
    }

    // 明确二段指代「留余半尾」仍正常消耗砂锅半尾，个人库存 2 份不动
    {
      const trial = runTrial(childSource, base.dir, '留余半尾');
      try {
        const { heat, peek, settle, final } = trial;
        assert.match(heat.reply, /年年有余红烧整鱼（留余半尾）/);
        assert.equal(heat.mid.label, '热吃「年年有余红烧整鱼（留余半尾）」');
        assert.equal(heat.mid.minutes, 15);
        assert.equal(heat.mid.clearing, true);
        assert.equal(qtyIn(heat.mid, PERSONAL_P2), 2);
        assert.equal(heat.mid.surplus, SURPLUS_NAME, '开工时半尾尚未清除（完餐才清）');
        assert.equal(peek.persisted.label, heat.mid.label);
        assert.equal(peek.persisted.clearing, true, '中途另启进程读 pendingMeal.clearFishSurplus=true');
        assert.equal(peek.persisted.surplus, SURPLUS_NAME);
        assert.equal(qtyIn(peek.persisted, PERSONAL_P2), 2);
        assert.equal(settle.after.surplus, null, '完餐后砂锅半尾应清空');
        assert.equal(qtyIn(settle.after, PERSONAL_P2), 2, '留余不得动个人库存');
        assert.equal(settle.after.credit, FISH);
        assert.equal(settle.after.reward, 0);
        assert.equal(final.state.surplus, null);
        assert.equal(qtyIn(final.state, PERSONAL_P2), 2);
        assert.equal(final.state.reward, 0);
      } finally {
        trial.cleanup();
      }
    }
  } finally {
    base.cleanup();
  }
});

test('个人与官方同名「年年有余红烧整鱼」共存半尾：全名歧义零耗、裸/显式官方 ID 扣官方库存、留余半尾明确才清砂锅', async () => {
  const base = await buildBaseScenario('same');
  const childSource = makeChildSource();
  try {
    // 规范同名多 ID（个人 2 + 官方 1）：无空格与插空格全名都必须列两 ID 零消耗，不得抢吃砂锅半尾
    for (const dish of ['年年有余红烧整鱼', '年年有余红烧整 鱼']) {
      const trial = runTrial(childSource, base.dir, dish);
      try {
        assert.match(trial.heat.reply, /成品菜格里有 2 个匹配/, `${dish} 应判同名歧义：${trial.heat.reply}`);
        assert.match(trial.heat.reply, /fest_whole_fish_surplus/);
        assert.match(trial.heat.reply, /mod:personal_notebook:p2/);
        assert.doesNotMatch(trial.heat.reply, /留余半尾」，大约 15 分钟/);
        assert.equal(trial.activity, false);
        assert.equal(trial.heat.mid.label, null);
        assert.equal(trial.heat.mid.clearing, false);
        assert.equal(qtyIn(trial.heat.afterStop, PERSONAL_P2), 2, `${dish} 个人库存零消耗`);
        assert.equal(qtyIn(trial.heat.afterStop, FISH), 1, `${dish} 官方库存零消耗`);
        assert.equal(trial.heat.afterStop.surplus, SURPLUS_NAME, `${dish} 砂锅半尾不得被消耗`);
      } finally {
        trial.cleanup();
      }
    }

    // 裸官方 ID 与显式官方 ID：扣官方成品 1 份，保留个人 2 份与砂锅半尾
    for (const dish of [FISH, `id:${FISH}`]) {
      const trial = runTrial(childSource, base.dir, dish);
      try {
        const { heat, peek, settle, final } = trial;
        assert.doesNotMatch(heat.reply, /没找到/);
        assert.match(heat.reply, /年年有余红烧整鱼/);
        assert.match(heat.mid.label, /^加热吃「.*年年有余红烧整鱼」$/, `${dish} 应热吃成品菜格里的官方整鱼`);
        assert.equal(heat.mid.minutes, 20);
        assert.equal(heat.mid.clearing, false);
        assert.equal(qtyIn(heat.mid, PERSONAL_P2), 2, `${dish} 不得扣同名个人菜`);
        assert.equal(qtyIn(heat.mid, FISH), 0, `${dish} 应扣官方成品 1→0`);
        assert.equal(heat.mid.surplus, SURPLUS_NAME, `${dish} 砂锅半尾必须保留`);
        assert.equal(heat.mid.meal, FISH);
        assert.equal(peek.persisted.label, heat.mid.label);
        assert.equal(peek.persisted.clearing, false);
        assert.equal(qtyIn(peek.persisted, PERSONAL_P2), 2);
        assert.equal(qtyIn(peek.persisted, FISH), 0);
        assert.equal(peek.persisted.surplus, SURPLUS_NAME);
        assert.equal(qtyIn(settle.after, PERSONAL_P2), 2);
        assert.equal(qtyIn(settle.after, FISH), 0);
        assert.equal(settle.after.surplus, SURPLUS_NAME, `${dish} 完餐后半尾仍在`);
        assert.equal(settle.after.credit, FISH);
        assert.equal(settle.after.reward, 0);
        assert.equal(qtyIn(final.state, PERSONAL_P2), 2);
        assert.equal(qtyIn(final.state, FISH), 0);
        assert.equal(final.state.surplus, SURPLUS_NAME);
        assert.equal(final.state.reward, 0);
      } finally {
        trial.cleanup();
      }
    }

    // 明确「留余半尾」：库存个人 2、官方 1 均不动，只清砂锅半尾
    {
      const trial = runTrial(childSource, base.dir, '留余半尾');
      try {
        const { heat, peek, settle, final } = trial;
        assert.match(heat.reply, /年年有余红烧整鱼（留余半尾）/);
        assert.equal(heat.mid.label, '热吃「年年有余红烧整鱼（留余半尾）」');
        assert.equal(heat.mid.minutes, 15);
        assert.equal(heat.mid.clearing, true);
        assert.equal(qtyIn(heat.mid, PERSONAL_P2), 2);
        assert.equal(qtyIn(heat.mid, FISH), 1);
        assert.equal(heat.mid.surplus, SURPLUS_NAME);
        assert.equal(peek.persisted.clearing, true);
        assert.equal(peek.persisted.surplus, SURPLUS_NAME);
        assert.equal(qtyIn(peek.persisted, PERSONAL_P2), 2);
        assert.equal(qtyIn(peek.persisted, FISH), 1);
        assert.equal(settle.after.surplus, null);
        assert.equal(qtyIn(settle.after, PERSONAL_P2), 2);
        assert.equal(qtyIn(settle.after, FISH), 1);
        assert.equal(settle.after.credit, FISH);
        assert.equal(settle.after.reward, 0);
        assert.equal(final.state.surplus, null);
        assert.equal(qtyIn(final.state, PERSONAL_P2), 2);
        assert.equal(qtyIn(final.state, FISH), 1);
        assert.equal(final.state.reward, 0);
      } finally {
        trial.cleanup();
      }
    }
  } finally {
    base.cleanup();
  }
});
