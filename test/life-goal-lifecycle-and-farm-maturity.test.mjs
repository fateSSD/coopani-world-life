/**
 * 单 45：长期目标生命周期根治（Bug #1）与菜地/牧场未成熟显示及收成拒收（Bug #2）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIFE_DEFAULTS } from '../src/config.ts';
import {
  freshState, normalize, applyMove, readyGoals, resolveHomeGoalTier, applyGoalIntent, beginFarmChore,
  localDateKey, HOME_TIER_COST, MOVING_DEPOSIT_MONTHS, effectiveHomeMonthly, StateStore,
  applyPlant, applyBuyAnimal, applyHarvest, applyHarvestRanch, applyCollectRanch,
} from '../src/state.ts';
import { formatEstateRemaining, formatEstateProgressPct, farmPlotView } from '../src/farm.ts';
import { ranchPenView } from '../src/ranch.ts';
import { LifeWorld, LIFE_DESCRIBE } from '../src/world.ts';
// 三期（career_phase3）默认关闭：既有 26 工具契约按关闭态比对
const DESCRIBE_TOOLS_DLC3_OFF = LIFE_DESCRIBE.tools.filter((t) => t.optionalDlc !== 'career_phase3');

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const NOW = new Date('2026-12-23T00:00:00Z');

function makeWorld(t, opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'life-45-'));
  const box = { now: opts.now ?? NOW };
  if (opts.journey) writeFileSync(join(dir, 'journey-public.json'), JSON.stringify(opts.journey(box.now)), 'utf8');
  const world = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, dlcCompanionEnabled: false, weatherMode: 'builtin', ...(opts.cfg || {}) },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => box.now,
  });
  if (t && typeof t.after === 'function') {
    t.after(() => {
      try { rmSync(dir, { recursive: true, force: true }); } catch {}
    });
  }
  return { world, dir, box };
}

function setOwn(state, own, allowance = 0) {
  state.money.ownCash = own;
  state.money.cash = own;
  state.money.allowanceCash = allowance;
}

function goalSnapshot(state) {
  return structuredClone({
    goals: state.goals,
    nagged: state.nagged,
    suppressAutoHomeGoal: state.suppressAutoHomeGoal === true,
  });
}

const tokyoJourney = (now) => ({
  schema: 1,
  phase: 'home',
  city: { id: 'tk', name: '东京', timezone: 'Asia/Tokyo' },
  updatedAt: now.toISOString(),
});

function makePlot(now, overrides = {}) {
  return {
    id: 'plot-1',
    seedId: 'scallion',
    name: '水润白萝卜',
    plantedAt: new Date(now.getTime() - (24 * 3_600_000 - 8 * 60_000)).toISOString(),
    matureAt: new Date(now.getTime() + 8 * 60_000).toISOString(),
    wateredAt: '',
    wateredDay: '',
    waterCount: 0,
    baseYield: 2,
    solarBonus: false,
    source: 'home',
    ...overrides,
  };
}

function makePen(now, overrides = {}) {
  return {
    id: 'pen-1',
    animalId: 'hen',
    name: '散养土鸡',
    group: 'chicken',
    startedAt: new Date(now.getTime() - (5 * 86_400_000 - 3_600_000)).toISOString(),
    matureAt: new Date(now.getTime() + 8 * 60_000).toISOString(),
    lastCollectedAt: new Date(now.getTime() - 3 * 3_600_000).toISOString(),
    fedAt: '',
    fedDay: '',
    feedCount: 0,
    source: 'home',
    ...overrides,
  };
}

/* ---------------------------- 判据 1：Bug #1 ---------------------------- */

test('判据 1① 真实凌星现场复现：住别墅的自有资金千万、裸 g-home 与旧 nagged 首次加载即彻底清除', async (t) => {
  const now = new Date('2026-12-23T04:00:00Z');
  const raw = freshState(now);
  raw.home = { ...raw.home, tier: 'villa', monthly: HOME_TIER_COST.villa };
  raw.money.ownCash = 4_997_030.25;
  raw.money.cash = 4_997_030.25;
  raw.money.allowanceCash = 0;
  raw.goals = [{ id: 'g-home', what: '攒够 4400，搬到新小区', need: 4400, since: now.toISOString() }];
  raw.nagged = {
    'goal:g-home': localDateKey(now),
    'goal:g-home-new': localDateKey(now),
    'goal:g-custom': localDateKey(now),
  };

  const st = normalize(raw, now);
  assert.deepEqual(st.goals, [], '住到最高档后旧住房目标应彻底清掉');
  assert.equal(st.nagged['goal:g-home'], undefined, '旧 nagged 键应同步删除');
  assert.equal(st.nagged['goal:g-home-new'], undefined, '无主住房 nagged 键应清掉');
  assert.equal(st.nagged['goal:g-custom'], localDateKey(now), '非住房目标 nagged 不得误删');
  assert.deepEqual(readyGoals(st), [], '没有目标就不该再有攒够目标');
  assert.equal(resolveHomeGoalTier({ id: 'g-home', what: '攒够 4400，搬到新小区', need: 4400, since: now.toISOString() }), 'new');

  // 即使 goals 为空（或只剩自定义目标），老档残留的 goal:g-home / goal:g-home-* 也要清掉
  const staleRaw = freshState(now);
  staleRaw.home = { ...staleRaw.home, tier: 'villa', monthly: HOME_TIER_COST.villa };
  staleRaw.goals = [];
  staleRaw.nagged = { 'goal:g-home': localDateKey(now), 'goal:g-home-old': '2026-12-20' };
  const stale = normalize(staleRaw, now);
  assert.deepEqual(stale.goals, []);
  assert.deepEqual(stale.nagged, {}, '空档住别墅的残留住房 nagged 首次加载应清空');

  const { world, dir } = makeWorld(t, { now });
  world.state = st;
  world.broadcastLife(now);
  const pub = JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8'));
  const thoughts = Array.isArray(pub.thoughts) ? pub.thoughts.join('\n') : '';
  assert.equal(thoughts.includes('搬到新小区'), false, `thoughts 不应再含过期目标：${thoughts}`);
  assert.equal(thoughts.includes('4400'), false, `thoughts 不应再含过期目标金额：${thoughts}`);
});

test('判据 1② freshState 规范初始 ID；老档低档裸 g-home 升级；住 old 新小区保留、老小区清除并补下一档', () => {
  assert.equal(freshState(NOW).goals[0].id, 'g-home-new', 'freshState 初始目标应为规范 g-home-new');

  const lowRaw = freshState(NOW);
  lowRaw.home = { ...lowRaw.home, tier: 'urban-village' };
  lowRaw.goals = [{ id: 'g-home', what: '攒够 4400，搬到新小区', need: 4400, since: NOW.toISOString() }];
  lowRaw.nagged = { 'goal:g-home': localDateKey(NOW), 'goal:g-home-new': '1999-01-01' };
  const low = normalize(lowRaw, NOW);
  assert.equal(low.goals.length, 1);
  assert.equal(low.goals[0].id, 'g-home-new', '低档留下的裸 g-home 应升级为 g-home-new');
  assert.equal(low.goals[0].need, 4400, '保留原目标内容');
  assert.equal(low.nagged['goal:g-home-new'], localDateKey(NOW), '当日 nagged 应迁移到新键');
  assert.equal(low.nagged['goal:g-home'], undefined, '旧裸键应清除');

  const oldNewRaw = freshState(NOW);
  oldNewRaw.home = { ...oldNewRaw.home, tier: 'old' };
  oldNewRaw.goals = [{ id: 'g-home', what: '攒够 4400，搬到新小区', need: 4400, since: NOW.toISOString() }];
  setOwn(oldNewRaw, 1000);
  const oldNew = normalize(oldNewRaw, NOW);
  assert.equal(oldNew.goals.length, 1);
  assert.equal(oldNew.goals[0].id, 'g-home-new', '住 old 挂裸 g-home（新小区）应升级并保留');

  const oldOldRaw = freshState(NOW);
  oldOldRaw.home = { ...oldOldRaw.home, tier: 'old' };
  oldOldRaw.goals = [{ id: 'g-home', what: '攒够 2400，搬到老小区', need: 2400, since: NOW.toISOString() }];
  setOwn(oldOldRaw, 1000);
  const oldOld = normalize(oldOldRaw, NOW);
  assert.equal(oldOld.goals.length, 1);
  assert.equal(oldOld.goals[0].id, 'g-home-new', '住 old 挂老小区目标应清除并补下一档 g-home-new');
});

test('判据 1③ applyMove 方向修正：降档不误完成、跨档到 villa 完成并清 nagged、降档别墅目标不完成', () => {
  const lower = freshState(NOW);
  lower.home = { ...lower.home, tier: 'urban-village' };
  lower.goals = [{ id: 'g-home', what: '攒够 4400，搬到新小区', need: 4400, since: NOW.toISOString() }];
  lower.nagged['goal:g-home'] = localDateKey(NOW);
  setOwn(lower, 10_000);
  const r1 = applyMove(lower, 'old', NOW);
  assert.equal(r1.ok, true, r1.reason);
  assert.ok(!lower.goals[0].done, '搬去更低的 old 不得完成新小区目标');
  assert.equal(lower.nagged['goal:g-home'], localDateKey(NOW), '未达成不应清 nagged');

  const cross = freshState(NOW);
  cross.home = { ...cross.home, tier: 'urban-village' };
  cross.goals = [{ id: 'g-home', what: '攒够 4400，搬到新小区', need: 4400, since: NOW.toISOString() }];
  cross.nagged['goal:g-home'] = localDateKey(NOW);
  setOwn(cross, 50_000);
  const r2 = applyMove(cross, 'villa', NOW);
  assert.equal(r2.ok, true, r2.reason);
  assert.equal(cross.goals[0].done, true, '跨档搬去 villa 应完成新小区目标');
  assert.equal(cross.nagged['goal:g-home'], undefined, '达成后应清对应 nagged');

  const down = freshState(NOW);
  down.home = { ...down.home, tier: 'villa', monthly: HOME_TIER_COST.villa };
  down.goals = [{ id: 'g-home-villa', what: '攒够 10800，搬到别墅区', need: 10_800, since: NOW.toISOString() }];
  setOwn(down, 50_000);
  const r3 = applyMove(down, 'old', NOW);
  assert.equal(r3.ok, true, r3.reason);
  assert.ok(!down.goals[0].done, '从 villa 降档到 old 不得误标完成别墅目标');
});

test('判据 1④ syncTownRent 任意倍率双向刷新押金；住 villa 清除残留 g-home 与 nagged', (t) => {
  const { world } = makeWorld(t);
  world.state = {
    ...freshState(NOW),
    home: { ...freshState(NOW).home, tier: 'urban-village', monthly: HOME_TIER_COST['urban-village'] },
    goals: [{ id: 'g-home-old', what: `攒够 ${HOME_TIER_COST.old * MOVING_DEPOSIT_MONTHS}，搬到老小区`, need: HOME_TIER_COST.old * MOVING_DEPOSIT_MONTHS, since: NOW.toISOString() }],
    suppressAutoHomeGoal: false,
  };
  world.town = { ...world.town, buffs: { rent_mult: 1.2 } };
  world.syncTownRent();
  const dep12 = effectiveHomeMonthly('old', 1.2) * MOVING_DEPOSIT_MONTHS;
  assert.equal(world.state.goals[0].need, dep12, '迁入 1.2x 城应刷新目标押金');
  assert.match(world.state.goals[0].what, new RegExp(String(dep12)));
  assert.equal(world.stateSaveDirty, true);

  world.town = { ...world.town, buffs: { rent_mult: 1 } };
  world.syncTownRent();
  const dep10 = HOME_TIER_COST.old * MOVING_DEPOSIT_MONTHS;
  assert.equal(world.state.goals[0].need, dep10, '迁回 1.0x 城应恢复基准押金');
  assert.match(world.state.goals[0].what, new RegExp(String(dep10)));

  world.state.home = { ...world.state.home, tier: 'villa', monthly: HOME_TIER_COST.villa };
  world.state.goals = [{ id: 'g-home', what: '攒够 4400，搬到新小区', need: 4400, since: NOW.toISOString() }];
  world.state.nagged['goal:g-home'] = localDateKey(NOW);
  world.syncTownRent();
  assert.deepEqual(world.state.goals, [], '住 villa 调用 syncTownRent 应清残留住房目标');
  assert.equal(world.state.nagged['goal:g-home'], undefined, '残留 nagged 也应删除');
});

test('判据 1⑤ life_intent(topic=goal) 5 动作闭环、严格拒绝非法/歧义零写入、need=0 文案与中性推送', async (t) => {
  const { world } = makeWorld(t);
  const intent = (args) => world.tools().find((x) => x.name === 'life_intent').handler({ topic: 'goal', ...args });

  const listed = await intent({});
  assert.equal(listed.isError, undefined);
  assert.match(listed.text, /g-home-new/);
  assert.match(listed.text, /长期目标/);

  const addedFree = await intent({ action: 'add', what: '学会游泳' });
  assert.equal(addedFree.isError, undefined, addedFree.text);
  const freeGoal = world.state.goals.find((g) => g.what === '学会游泳');
  assert.ok(freeGoal && freeGoal.need === 0, '省略 cost 应生成非金钱目标');

  const addedMoney = await intent({ action: 'add', what: '买相机', cost: 2500 });
  assert.equal(addedMoney.isError, undefined, addedMoney.text);
  const moneyGoal = world.state.goals.find((g) => g.what === '买相机');
  assert.ok(moneyGoal && moneyGoal.need === 2500);
  assert.notEqual(freeGoal.id, moneyGoal.id, '新目标 id 必须唯一');

  const addedDecimal = await intent({ action: 'add', what: '小数目标', cost: 0.1 });
  assert.equal(addedDecimal.isError, undefined, addedDecimal.text);
  assert.ok(world.state.goals.some((g) => g.what === '小数目标' && g.need === 0.1));

  const beforeInvalid = goalSnapshot(world.state);
  const invalids = [
    { action: 'add', what: '' },
    { action: 'add', what: '   ' },
    { action: 'add', what: '字'.repeat(81) },
    { action: 'add', what: '合法', cost: -1 },
    { action: 'add', what: '合法', cost: Number.NaN },
    { action: 'add', what: '合法', cost: Number.POSITIVE_INFINITY },
    { action: 'add', what: '合法', cost: 100_000_001 },
    { action: 'add', what: '合法', cost: '50' },
    { action: 'unknown-x', what: '合法' },
    { action: 'done' },
    { action: 'done', id: 'no-such-id' },
    { action: 'done', what: '不存在的目标' },
    { action: 'drop', id: 'no-such-id' },
    { action: 'replace', what: '没带编号' },
    { action: 'replace', id: 'no-such-id', what: '新内容' },
    { action: 'replace', id: moneyGoal.id, what: '' },
    { action: 'replace', id: moneyGoal.id, what: '新内容', cost: -5 },
  ];
  for (const args of invalids) {
    const r = await intent(args);
    assert.equal(r.isError, true, `应拒绝非法参数：${JSON.stringify(args)}`);
    assert.deepEqual(goalSnapshot(world.state), beforeInvalid, `非法调用不得写入：${JSON.stringify(args)}`);
  }

  const beforeAmbiguous = goalSnapshot(world.state);
  world.state.goals.push(
    { id: 'g-dup-a', what: '同名目标', need: 0, since: NOW.toISOString() },
    { id: 'g-dup-b', what: '同名目标', need: 0, since: NOW.toISOString() },
  );
  const ambiguousBefore = goalSnapshot(world.state);
  const ambDone = await intent({ action: 'done', what: '同名目标' });
  assert.equal(ambDone.isError, true, '同名目标按 what 标记达成必须拒绝');
  assert.deepEqual(goalSnapshot(world.state), ambiguousBefore);
  const ambDrop = await intent({ action: 'drop', what: '同名目标' });
  assert.equal(ambDrop.isError, true, '同名目标按 what 删除必须拒绝');
  assert.deepEqual(goalSnapshot(world.state), ambiguousBefore);
  assert.ok(beforeAmbiguous.goals.length <= world.state.goals.length);

  world.state.nagged['goal:' + moneyGoal.id] = localDateKey(NOW);
  const doneRes = await intent({ action: 'done', id: moneyGoal.id });
  assert.equal(doneRes.isError, undefined, doneRes.text);
  assert.equal(moneyGoal.done, true);
  assert.equal(world.state.nagged['goal:' + moneyGoal.id], undefined, 'done 应清 nagged');
  assert.ok(world.state.tellable.some((x) => x.text.includes('目标达成了')));

  world.state.nagged['goal:' + freeGoal.id] = localDateKey(NOW);
  const replaced = await intent({ action: 'replace', id: freeGoal.id, what: '学会自由泳', cost: 120 });
  assert.equal(replaced.isError, undefined, replaced.text);
  assert.equal(freeGoal.what, '学会自由泳');
  assert.equal(freeGoal.need, 120);
  assert.equal(freeGoal.done, false);
  assert.equal(world.state.nagged['goal:' + freeGoal.id], undefined, 'replace 应清旧 nagged');

  const dropped = await intent({ action: 'drop', id: 'g-dup-a' });
  assert.equal(dropped.isError, undefined, dropped.text);
  assert.equal(world.state.goals.some((g) => g.id === 'g-dup-a'), false);

  // 上限 8 条（独立世界）
  const lim = makeWorld(t);
  lim.world.state.goals = [];
  lim.world.state.suppressAutoHomeGoal = true;
  const limIntent = (args) => lim.world.tools().find((x) => x.name === 'life_intent').handler({ topic: 'goal', ...args });
  for (let i = 0; i < 8; i++) {
    const r = await limIntent({ action: 'add', what: `目标${i}`, cost: i });
    assert.equal(r.isError, undefined, r.text);
  }
  const ids = lim.world.state.goals.map((g) => g.id);
  assert.equal(new Set(ids).size, 8, '8 条目标 id 必须唯一');
  const over = await limIntent({ action: 'add', what: '第九条', cost: 0 });
  assert.equal(over.isError, true, '超过 8 条必须拒绝');
  assert.equal(lim.world.state.goals.length, 8);

  // need === 0 文案与 life_status 附 id
  const txtW = makeWorld(t);
  txtW.world.state.goals = [{ id: 'g-learn', what: '学会游泳', need: 0, since: NOW.toISOString() }];
  txtW.world.state.suppressAutoHomeGoal = true;
  const goalVar = txtW.world.envPromptVars()['life.goal'];
  assert.match(goalVar, /学会游泳（进行中）/);
  assert.equal(goalVar.includes('自有资金还差 0'), false, '非金钱目标不得显示还差 0');
  const statusTool = txtW.world.tools().find((x) => x.name === 'life_status').handler;
  const statusRes = await statusTool({});
  assert.match(statusRes.text, /学会游泳（g-learn）（进行中）/);
  assert.equal(statusRes.text.includes('自有资金还差 0'), false, 'life_status 不得显示还差 0');

  // 自定义目标达标推送用中性文案、不含「搬不搬」
  const pushDir = mkdtempSync(join(tmpdir(), 'life-45-push-'));
  const sent = [];
  const pushWorld = new LifeWorld({
    cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin' },
    dataDir: pushDir,
    botName: '大肥鱼',
    now: () => NOW,
  });
  try {
    await pushWorld.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => { const env = { ...e, cursor: sent.length + 1 }; sent.push(env); return env; },
      store: {},
      drainPendingEvents: async () => [],
    });
    pushWorld.state.goals = [{ id: 'g-cam', what: '买台相机', need: 300, since: NOW.toISOString() }];
    pushWorld.state.nagged = {};
    setOwn(pushWorld.state, 1000, 0);
    await pushWorld.settleAdvanceEffects({ hours: 1, crossed: [], critical: [], bottomed: [], caught: [], recovered: [], woke: false, completed: [] }, NOW);
    const goalEv = sent.find((e) => e.type === 'life.goal');
    assert.ok(goalEv, '自定义目标达标应推送 life.goal');
    assert.match(goalEv.text, /自有资金已够目标『买台相机』，什么时候办由你自己决定/);
    assert.equal(goalEv.text.includes('搬不搬'), false, '自定义目标推送不得用搬家口吻');
    await pushWorld.stop();
  } finally {
    rmSync(pushDir, { recursive: true, force: true });
  }
});

test('判据 1⑥ 手动删除/清空不复活；未设 suppress 的旧空档仍自动补下一档；替换住房目标置 suppress', async (t) => {
  const { world } = makeWorld(t);
  const raw = freshState(NOW);
  raw.home = { ...raw.home, tier: 'old' };
  raw.goals = [{ id: 'g-home-villa', what: '攒够 10800，搬到别墅区', need: 10_800, since: NOW.toISOString() }];
  raw.suppressAutoHomeGoal = false;
  setOwn(raw, 1000);
  world.state = normalize(raw, NOW);
  assert.equal(world.state.goals.length, 1);

  const intent = (args) => world.tools().find((x) => x.name === 'life_intent').handler({ topic: 'goal', ...args });
  const dropRes = await intent({ action: 'drop', id: 'g-home-villa' });
  assert.equal(dropRes.isError, undefined, dropRes.text);
  assert.deepEqual(world.state.goals, []);
  assert.equal(world.state.suppressAutoHomeGoal, true);
  const reloaded = normalize(structuredClone(world.state), NOW);
  assert.deepEqual(reloaded.goals, [], '手动删除住房目标后重载 normalize 不得复活');
  assert.equal(reloaded.suppressAutoHomeGoal, true, 'suppress 标记必须持久化保真');

  const oldEmptyRaw = freshState(NOW);
  oldEmptyRaw.goals = [];
  delete oldEmptyRaw.suppressAutoHomeGoal;
  setOwn(oldEmptyRaw, 1000);
  const oldEmpty = normalize(oldEmptyRaw, NOW);
  assert.equal(oldEmpty.goals.length, 1, '未设 suppress 的旧空档应按 smoke 契约补下一档');
  assert.equal(oldEmpty.goals[0].id, 'g-home-old');

  // 面板删除最后一条自定义目标也会置 suppress
  const pw = makeWorld(t);
  pw.world.state.goals = [{ id: 'g-only', what: '唯一目标', need: 0, since: NOW.toISOString() }];
  pw.world.state.suppressAutoHomeGoal = false;
  const dropPanel = await pw.world.panelInvoke('now', 'goalDrop', { id: 'g-only' });
  assert.equal(dropPanel.ok, true, dropPanel.reason || dropPanel.message);
  assert.equal(pw.world.state.suppressAutoHomeGoal, true);

  // 替换住房目标为自定义目标：置 suppress 且不被住房逻辑误认
  const rp = makeWorld(t);
  rp.world.state = normalize({
    ...freshState(NOW),
    home: { ...freshState(NOW).home, tier: 'urban-village' },
    goals: [{ id: 'g-home-new', what: '攒够 4400，搬到新小区', need: 4400, since: NOW.toISOString() }],
    suppressAutoHomeGoal: false,
  }, NOW);
  const rpIntent = (args) => rp.world.tools().find((x) => x.name === 'life_intent').handler({ topic: 'goal', ...args });
  const rep = await rpIntent({ action: 'replace', id: 'g-home-new', what: '买台相机', cost: 800 });
  assert.equal(rep.isError, undefined, rep.text);
  assert.equal(rp.world.state.suppressAutoHomeGoal, true);
  const custom = rp.world.state.goals.find((g) => g.what === '买台相机');
  assert.ok(custom && custom.need === 800);
  assert.equal(custom.id.startsWith('g-home-'), false, '替换后的自定义目标不得继续沿用住房 id 被误清');
  const repReload = normalize(structuredClone(rp.world.state), NOW);
  assert.equal(repReload.goals.some((g) => g.what === '买台相机'), true, '替换后重载自定义目标应保留');
});

test('判据 1⑦ 面板 goalAdd/goalDone/goalDrop/goalReplace 全闭环；save 抛错草稿回滚零改动零广播；并发串行', async (t) => {
  const { world } = makeWorld(t);
  world.state = freshState(NOW);
  setOwn(world.state, 3000, 0);
  let broadcasts = 0;
  const origBroadcast = world.broadcastLife.bind(world);
  world.broadcastLife = (...args) => { broadcasts += 1; return origBroadcast(...args); };

  const add = await world.panelInvoke('now', 'goalAdd', { what: '买相机', cost: 1200 });
  assert.equal(add.ok, true, add.reason || add.message);
  assert.equal(broadcasts, 1);
  const added = world.state.goals.find((g) => g.what === '买相机');
  assert.ok(added && added.need === 1200);
  assert.ok(Array.isArray(add.goals), '成功回执应带最新面板快照');

  world.state.nagged['goal:' + added.id] = localDateKey(NOW);
  const done = await world.panelInvoke('now', 'goalDone', { id: added.id });
  assert.equal(done.ok, true, done.reason || done.message);
  assert.equal(world.state.goals.find((g) => g.id === added.id).done, true);
  assert.equal(world.state.nagged['goal:' + added.id], undefined);
  assert.equal(broadcasts, 2);

  const rep = await world.panelInvoke('now', 'goalReplace', { id: added.id, what: '买微单相机', cost: 2500 });
  assert.equal(rep.ok, true, rep.reason || rep.message);
  const replaced = world.state.goals.find((g) => g.id === added.id);
  assert.equal(replaced.what, '买微单相机');
  assert.equal(replaced.need, 2500);
  assert.equal(replaced.done, false);
  assert.equal(broadcasts, 3);

  const drop = await world.panelInvoke('now', 'goalDrop', { id: added.id });
  assert.equal(drop.ok, true, drop.reason || drop.message);
  assert.equal(world.state.goals.some((g) => g.id === added.id), false);
  assert.equal(broadcasts, 4);

  const bad = await world.panelInvoke('now', 'goalAdd', { what: '' });
  assert.equal(bad.ok, false);
  assert.equal(broadcasts, 4, '非法参数零广播');

  // 注入 store.save 抛错：四种方法都零内存改动、零广播
  world.state.goals.push({ id: 'g-guard', what: '守门目标', need: 100, since: NOW.toISOString() });
  const base = structuredClone(world.state);
  const baseBroadcasts = broadcasts;
  const realSave = world.store.save.bind(world.store);
  world.store.save = () => { throw new Error('disk full'); };
  try {
    for (const [method, payload] of [
      ['goalAdd', { what: '不应写入', cost: 50 }],
      ['goalDone', { id: 'g-guard' }],
      ['goalReplace', { id: 'g-guard', what: '不应替换', cost: 200 }],
      ['goalDrop', { id: 'g-guard' }],
    ]) {
      const res = await world.panelInvoke('now', method, payload);
      assert.equal(res.ok, false, `${method} save 失败应返回 ok:false`);
      assert.equal(res.errorCode, 'SAVE_FAILED');
      assert.deepEqual(world.state, base, `${method} save 失败必须回滚零改动`);
      assert.equal(broadcasts, baseBroadcasts, `${method} save 失败绝不可广播`);
    }
  } finally {
    world.store.save = realSave;
  }

  // 并发请求走实例写串行：两条 add 都不丢且 id 唯一
  const [c1, c2] = await Promise.all([
    world.panelInvoke('now', 'goalAdd', { what: '并发目标甲', cost: 0 }),
    world.panelInvoke('now', 'goalAdd', { what: '并发目标乙', cost: 0 }),
  ]);
  assert.equal(c1.ok, true, c1.reason || c1.message);
  assert.equal(c2.ok, true, c2.reason || c2.message);
  const cGoals = world.state.goals.filter((g) => g.what.startsWith('并发目标'));
  assert.equal(cGoals.length, 2, '并发 add 必须串行都落盘');
  assert.notEqual(cGoals[0].id, cGoals[1].id);
});

test('判据 1⑧ 预算与零 diff 硬门：OFF_18 <= 15380、ON_23 <= 20000/6500、describe 26/26 1:1、ENV_PROMPT 0 字节', () => {
  const estTokens = (s) => {
    let nonAscii = 0;
    let ascii = 0;
    for (const ch of s) { if (ch.codePointAt(0) > 0x7f) nonAscii++; else ascii++; }
    return Math.round(nonAscii * 0.7 + ascii * 0.28);
  };
  const payloadOf = (tools) => JSON.stringify(tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));
  const baseCfg = {
    ...LIFE_DEFAULTS(), enabled: true, dlcEstateEnabled: true, hubUrl: 'https://hub.example.test',
    imageEnabled: true, diaryEnabled: true, allowModelManageMedia: false,
  };
  const dirs = [];
  const mk = (extra) => {
    const d = mkdtempSync(join(tmpdir(), 'life-45-budget-'));
    dirs.push(d);
    return new LifeWorld({ cfg: { ...baseCfg, ...extra }, dataDir: d, botName: '大肥鱼' }).tools();
  };
  try {
    const off = mk({ dlcCompanionEnabled: false });
    assert.equal(off.length, 18, 'OFF_18 工具数应保持 18');
    const offP = payloadOf(off);
    assert.ok(offP.length <= 15_380, `OFF_18 chars 超标：${offP.length}`);

    const on = mk({ dlcCompanionEnabled: true });
    assert.equal(on.length, 23, 'ON_23 工具数应保持 23');
    const onP = payloadOf(on);
    assert.ok(onP.length <= 20_000, `ON_23 chars 超标：${onP.length}`);
    assert.ok(estTokens(onP) <= 6_500, `ON_23 tok 超标：${estTokens(onP)}`);

    const all = mk({ dlcCompanionEnabled: true, allowModelManageMedia: true });
    assert.equal(all.length, 26, '全目录工具数应保持 26');
    assert.equal(DESCRIBE_TOOLS_DLC3_OFF.length, all.length);
    for (let i = 0; i < all.length; i++) {
      const a = all[i];
      const b = DESCRIBE_TOOLS_DLC3_OFF[i];
      assert.equal(b.name, a.name);
      assert.equal(b.description, a.description, `${a.name} description 未同步`);
      assert.deepEqual(b.parameters, a.parameters, `${a.name} parameters 未同步`);
      assert.deepEqual(b.tags, [...a.tags], `${a.name} tags 未同步`);
    }
    const runtimeIntent = all.find((x) => x.name === 'life_intent');
    const descIntent = DESCRIBE_TOOLS_DLC3_OFF.find((x) => x.name === 'life_intent');
    assert.ok(runtimeIntent.parameters.properties.topic.enum.includes('goal'));
    assert.ok(descIntent.parameters.properties.topic.enum.includes('goal'));
    assert.deepEqual(runtimeIntent.parameters.properties.topic.enum, descIntent.parameters.properties.topic.enum);

    const envDiff = execFileSync('git', ['diff', '--', 'ENV_PROMPT.md'], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(envDiff, '', 'ENV_PROMPT.md 必须严格 0 字节 diff');
  } finally {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  }
});

/* ---------------------------- 无头 DOM ---------------------------- */

function makeDom() {
  class Node {
    constructor(tag = 'div') {
      this.tagName = String(tag).toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attrs = {};
      this.style = { cssText: '' };
      this.className = '';
      this.id = '';
      this.hidden = false;
      this.disabled = false;
      this.open = false;
      this.checked = false;
      this.value = '';
      this.type = '';
      this.title = '';
      this.placeholder = '';
      this.src = '';
      this.alt = '';
      this._text = '';
      this.listeners = {};
      this.ownerDocument = null;
    }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
    getAttribute(k) { return this.attrs[k] ?? null; }
    removeAttribute(k) { delete this.attrs[k]; }
    append(...nodes) {
      for (const n of nodes) {
        if (n === null || n === undefined) continue;
        if (typeof n === 'string' || typeof n === 'number') {
          const t = new Node('#text');
          t._text = String(n);
          this.children.push(t);
        } else {
          n.parentNode = this;
          this.children.push(n);
        }
      }
    }
    prepend(...nodes) {
      for (const n of [...nodes].reverse()) {
        if (!n) continue;
        if (typeof n === 'string' || typeof n === 'number') {
          const t = new Node('#text'); t._text = String(n);
          this.children.unshift(t);
        } else {
          n.parentNode = this;
          this.children.unshift(n);
        }
      }
    }
    remove() {
      if (!this.parentNode) return;
      this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      this.parentNode = null;
    }
    addEventListener(ev, fn) { (this.listeners[ev] ??= []).push(fn); }
    click() { for (const fn of this.listeners.click || []) fn({ target: this }); }
    set innerHTML(v) { this.children = []; this._text = ''; if (v) this._text = String(v); }
    get innerHTML() { return this.textContent; }
    set textContent(v) { this.children = []; this._text = String(v ?? ''); }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  }
  const doc = {
    head: new Node('head'),
    body: new Node('body'),
    createElement(t) { const n = new Node(t); n.ownerDocument = doc; return n; },
    createTextNode(txt) { const n = new Node('#text'); n._text = String(txt ?? ''); return n; },
    getElementById(id) { return findOne(doc.head, (x) => x.id === id) || findOne(doc.body, (x) => x.id === id); },
    addEventListener() {},
    removeEventListener() {},
    execCommand() { return true; },
  };
  doc.head.ownerDocument = doc;
  doc.body.ownerDocument = doc;
  return { doc, Node };
}

function findOne(node, pred) {
  if (!node) return null;
  if (pred(node)) return node;
  for (const ch of node.children || []) {
    const hit = findOne(ch, pred);
    if (hit) return hit;
  }
  return null;
}
function findAll(node, pred, out = []) {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const ch of node.children || []) findAll(ch, pred, out);
  return out;
}
const sleep = (ms = 20) => new Promise((r) => setTimeout(r, ms));

test('判据 1⑨ 无头 DOM：now 页长期目标增/成/换/删按钮、HELP_TOPICS.now_goals 弹窗、零英文枚举与四档视口零横向溢出', async (t) => {
  execFileSync(process.execPath, ['--check', join(ROOT, 'web/panel-3.17.1-cdcaefce3fb7.js')], { stdio: 'pipe' });
  const panelSrc = readFileSync(join(ROOT, 'web/panel-3.17.1-cdcaefce3fb7.js'), 'utf8');
  assert.match(panelSrc, /\.lf\s*\{[^}]*overflow-x:\s*clip/s, '根容器需裁切横向溢出');
  assert.match(panelSrc, /\.lf-goal-row\s*\{[^}]*flex-wrap:\s*wrap/s);
  assert.match(panelSrc, /\.lf-goal-actions\s*\{[^}]*flex-wrap:\s*wrap/s);
  assert.match(panelSrc, /\.lf-goal-form\s*\{[^}]*flex-wrap:\s*wrap/s);
  assert.match(panelSrc, /\.lf-goal-form \.lf-input\s*\{[^}]*min-width:\s*0/s);
  assert.match(panelSrc, /now_goals:/);

  const { world } = makeWorld(t);
  world.state = normalize({
    ...freshState(NOW),
    goals: [
      { id: 'g-home-new', what: '攒够 4400，搬到新小区', need: 4400, since: NOW.toISOString() },
      { id: 'g-custom', what: '买相机', need: 1200, since: NOW.toISOString() },
    ],
    suppressAutoHomeGoal: false,
  }, NOW);
  setOwn(world.state, 3000, 0);
  const snap = await world.panelInvoke('now', 'snapshot', []);
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const { doc } = makeDom();
  globalThis.document = doc;
  globalThis.window = { document: doc, innerWidth: 1280, innerHeight: 800 };
  try {
    const panelMod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?goal45=${Date.now()}`);
    assert.ok(panelMod.HELP_TOPICS.now_goals);
    const panels = panelMod.default.panels;
    const mountNow = async () => {
      const root = doc.createElement('div');
      doc.body.append(root);
      await panels.now.mount({
        root,
        language: 'zh',
        invoke: (method, args) => world.panelInvoke('now', method, args),
        timeout: () => 0,
      });
      return root;
    };
    const root = await mountNow();

    const buttons = (text) => findAll(root, (n) => n.tagName === 'BUTTON' && n.textContent.includes(text));
    assert.ok(buttons('＋ 新目标').length >= 1, '应有「＋ 新目标」按钮');
    assert.ok(buttons('标记达成').length >= 2, '每条目标应有「标记达成」按钮');
    assert.ok(buttons('替换').length >= 2, '每条目标应有「替换」按钮');
    assert.ok(buttons('删除').length >= 2, '每条目标应有「删除」按钮');
    const allButtonText = findAll(root, (n) => n.tagName === 'BUTTON').map((n) => n.textContent).join('\n');
    assert.equal(/goal(Add|Done|Drop|Replace)/.test(allButtonText), false, '按钮文案不得出现英文枚举/代码选项');
    assert.equal(/goal(Add|Done|Drop|Replace)/.test(root.textContent), false, '可见文本不得露出英文方法名');

    const helpTrigger = findOne(root, (n) => Boolean(n.attrs?.['data-help-drawer-trigger']));
    assert.ok(helpTrigger, '右上角应挂汇总「？」抽屉按钮');
    helpTrigger.click();
    const modalBd = findOne(root, (n) => n.attrs?.['data-modal-viewer'] === '1');
    assert.equal(modalBd.hidden, false);
    assert.ok(modalBd.attrs?.['data-help-drawer']);
    const goalDirItem = findOne(modalBd, (n) => n.attrs?.['data-help-dir-item'] === 'now_goals');
    assert.ok(goalDirItem, '汇总抽屉目录应包含 now_goals');
    goalDirItem.click();
    assert.match(modalBd.textContent, /长期目标/);
    assert.match(modalBd.textContent, /自有资金/);
    assert.match(modalBd.textContent, /换房目标/);

    // 增：打开表单，填内容与金额
    buttons('＋ 新目标')[0].click();
    let form = findOne(root, (n) => n.className === 'lf-goal-form');
    assert.ok(form, '点新目标应出现表单');
    const whatInp = findOne(form, (n) => n.attrs?.['data-goal-field'] === 'what');
    const costInp = findOne(form, (n) => n.attrs?.['data-goal-field'] === 'cost');
    assert.ok(whatInp && costInp);
    whatInp.value = '学会摄影';
    costInp.value = '900';
    findOne(form, (n) => n.attrs?.['data-goal-submit'] === '1').click();
    await sleep(30);
    const addedGoal = world.state.goals.find((g) => g.what === '学会摄影');
    assert.ok(addedGoal && addedGoal.need === 900, '面板新增目标应落盘');
    assert.match(root.textContent, /学会摄影/);

    // 换：替换 g-custom（第二条）
    const repBtns = findAll(root, (n) => n.tagName === 'BUTTON' && n.textContent === '替换');
    repBtns[1].click();
    form = findOne(root, (n) => n.className === 'lf-goal-form');
    assert.ok(form);
    const repWhat = findOne(form, (n) => n.attrs?.['data-goal-field'] === 'what');
    const repCost = findOne(form, (n) => n.attrs?.['data-goal-field'] === 'cost');
    repWhat.value = '买微单相机';
    repCost.value = '2500';
    findOne(form, (n) => n.attrs?.['data-goal-submit'] === '1').click();
    await sleep(30);
    assert.equal(world.state.goals.find((g) => g.id === 'g-custom').what, '买微单相机');
    assert.equal(world.state.goals.find((g) => g.id === 'g-custom').need, 2500);

    // 成：标记达成 g-home-new
    findAll(root, (n) => n.tagName === 'BUTTON' && n.textContent === '标记达成')[0].click();
    await sleep(30);
    assert.equal(world.state.goals.find((g) => g.id === 'g-home-new').done, true);

    // 删：删除 g-home-new
    findAll(root, (n) => n.tagName === 'BUTTON' && n.textContent === '删除')[0].click();
    await sleep(30);
    assert.equal(world.state.goals.some((g) => g.id === 'g-home-new'), false);
    assert.equal(world.state.suppressAutoHomeGoal, true, '删除住房目标应防复活');

    // 四档视口：都能挂载并保留中文按钮与帮助入口，布局规则保证零横向溢出
    for (const vw of [1280, 900, 640, 380]) {
      globalThis.window = { document: doc, innerWidth: vw, innerHeight: 800 };
      const vRoot = doc.createElement('div');
      doc.body.append(vRoot);
      await panels.now.mount({ root: vRoot, language: 'zh', invoke: async () => snap, timeout: () => 0 });
      const vText = vRoot.textContent;
      assert.match(vText, /长期目标：/, `视口 ${vw} 应保留长期目标区`);
      assert.ok(findAll(vRoot, (n) => n.tagName === 'BUTTON' && n.textContent.includes('＋ 新目标')).length >= 1);
      assert.ok(findAll(vRoot, (n) => Boolean(n.attrs?.['data-help-drawer-trigger'])).length === 1);
      assert.equal(/goal(Add|Done|Drop|Replace)/.test(vText), false, `视口 ${vw} 不得出现英文枚举`);
      vRoot.remove?.();
    }
  } finally {
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
  }
});

/* ---------------------------- 判据 2：Bug #2 ---------------------------- */

test('判据 2① 未成熟剩余时间与进度纯函数：29m/8m/45s/2h15m/1.5d/已熟/枯萎/非法 matureAt 均无矛盾', (t) => {
  const rem = (ms) => formatEstateRemaining(ms);
  assert.deepEqual(rem(0), { minutesLeft: 0, hoursLeft: 0, daysLeft: 0, remainingText: '', remainingShort: '' });
  assert.deepEqual(rem(-5), { minutesLeft: 0, hoursLeft: 0, daysLeft: 0, remainingText: '', remainingShort: '' });
  assert.equal(rem(29 * 60_000).remainingText, '还差 29 分钟');
  assert.equal(rem(29 * 60_000).remainingShort, '29分钟');
  assert.equal(rem(8 * 60_000).remainingText, '还差 8 分钟');
  assert.equal(rem(8 * 60_000).remainingShort, '8分钟');
  assert.equal(rem(45_000).remainingText, '马上就好（不到 1 分钟）');
  assert.equal(rem(45_000).remainingShort, '<1分钟');
  assert.equal(rem(2 * 3_600_000 + 15 * 60_000).remainingText, '还差 2 小时 15 分钟');
  assert.equal(rem(3 * 3_600_000).remainingText, '还差 3 小时');
  assert.equal(rem(36 * 3_600_000).remainingText, '还差 1.5 天');
  assert.equal(rem(36 * 3_600_000).remainingShort, '1.5天');
  for (const ms of [29 * 60_000, 8 * 60_000, 45_000, 2 * 3_600_000 + 15 * 60_000, 36 * 3_600_000]) {
    const r = rem(ms);
    assert.ok(r.minutesLeft >= 1 && r.hoursLeft > 0 && r.daysLeft > 0);
    assert.equal(/(^|\D)0\s*(天|小时|分钟)/.test(r.remainingText), false, `剩余文案不得出现 0：${r.remainingText}`);
    assert.equal(/(^|\D)0\s*(天|小时|分钟)/.test(r.remainingShort), false, `紧凑文案不得出现 0：${r.remainingShort}`);
  }
  assert.equal(formatEstateProgressPct(0.9999, false), 99);
  assert.equal(formatEstateProgressPct(1, false), 99);
  assert.equal(formatEstateProgressPct(0.9999, true), 100);
  assert.equal(formatEstateProgressPct(Number.NaN, false), 0);

  const mk = (offsetMs, extra = {}) => makePlot(NOW, {
    matureAt: new Date(NOW.getTime() + offsetMs).toISOString(),
    ...extra,
  });
  for (const offset of [29 * 60_000, 8 * 60_000, 45_000, 2 * 3_600_000 + 15 * 60_000, 36 * 3_600_000]) {
    const v = farmPlotView(mk(offset), NOW);
    assert.equal(v.ready, false);
    assert.ok(v.progressPct <= 99, `未熟 farm 进度不得 100%：${v.progressPct}`);
    assert.equal(/0\s*天|0\s*小时|0\s*分钟|100%/.test(`${v.remainingText} ${v.remainingShort}`), false);
  }
  const v8 = farmPlotView(mk(8 * 60_000), NOW);
  assert.equal(v8.progressPct, 99);
  assert.equal(v8.remainingText, '还差 8 分钟');
  const v45 = farmPlotView(mk(45_000), NOW);
  assert.equal(v45.progressPct, 99);
  assert.equal(v45.remainingText, '马上就好（不到 1 分钟）');
  const ready = farmPlotView(mk(0), NOW);
  assert.equal(ready.ready, true);
  assert.equal(ready.progressPct, 100);
  assert.equal(ready.remainingText, '');
  const withered = farmPlotView(mk(8 * 60_000, { withered: true }), NOW);
  assert.equal(withered.ready, false);
  assert.ok(withered.progressPct <= 99);
  const bad = farmPlotView(mk(8 * 60_000, { matureAt: 'not-a-date' }), NOW);
  assert.equal(bad.ready, false);
  assert.equal(bad.progressPct, 0);
  assert.equal(bad.remainingText, '');
  assert.equal(bad.hoursLeft, 0);
  assert.equal(bad.daysLeft, 0);
  assert.equal(/NaN/.test(JSON.stringify({ p: bad.progress, pct: bad.progressPct, h: bad.hoursLeft, d: bad.daysLeft, t: bad.remainingText })), false);

  // 牧场同源
  const pen8 = ranchPenView(makePen(NOW, { matureAt: new Date(NOW.getTime() + 8 * 60_000).toISOString() }), NOW);
  assert.equal(pen8.mature, false);
  assert.equal(pen8.remainingText, '还差 8 分钟');
  assert.ok(pen8.progressPct <= 99);
  const pen45 = ranchPenView(makePen(NOW, { matureAt: new Date(NOW.getTime() + 45_000).toISOString() }), NOW);
  assert.equal(pen45.remainingText, '马上就好（不到 1 分钟）');
  assert.ok(pen45.progressPct <= 99);
  const penBad = ranchPenView(makePen(NOW, { matureAt: 'bad-date' }), NOW);
  assert.equal(penBad.mature, false);
  assert.equal(penBad.progressPct, 0);
  assert.equal(penBad.hoursLeft, 0);
  assert.equal(/NaN/.test(JSON.stringify({ p: penBad.progress, pct: penBad.progressPct, h: penBad.hoursLeft, d: penBad.daysLeft })), false);

  // 工具文案：已熟/8m/45s；牧场 8m
  const toolW = makeWorld(t, { now: NOW });
  toolW.world.state.farm.plots = [
    makePlot(NOW, { id: 'p-ready', name: '熟萝卜', matureAt: new Date(NOW.getTime() - 60_000).toISOString() }),
    makePlot(NOW, { id: 'p-8m', name: '八分钟菜', matureAt: new Date(NOW.getTime() + 8 * 60_000).toISOString() }),
    makePlot(NOW, { id: 'p-45s', name: '四十五秒菜', matureAt: new Date(NOW.getTime() + 45_000).toISOString() }),
  ];
  toolW.world.state.ranch.pens = [
    makePen(NOW, { id: 'pen-8m', name: '八分钟鸡', matureAt: new Date(NOW.getTime() + 8 * 60_000).toISOString() }),
  ];
  const estateTool = toolW.world.tools().find((x) => x.name === 'life_estate');
  const farmStatus = estateTool.handler({ domain: 'farm', action: 'status' });
  const ranchStatus = estateTool.handler({ domain: 'ranch', action: 'status' });
  return Promise.all([farmStatus, ranchStatus]).then(([fs, rs]) => {
    assert.match(fs.text, /【已成熟可收割】/);
    assert.match(fs.text, /还差 8 分钟\(99%\)/);
    assert.match(fs.text, /马上就好（不到 1 分钟）\(99%\)/);
    assert.equal(/0\s*天|0\s*小时|0\s*分钟|100%/.test(fs.text.replace(/浇水[^\n]*/g, '')), false);
    assert.match(rs.text, /育成还差 8 分钟\(\d{1,2}%\)/);
    assert.equal(/育成还差 0\s*天|100%/.test(rs.text), false);
  });
});

test('判据 2② life_estate(farm, harvest) 4 场景：指定未熟/最快一批/指定不存在/空菜地，含 Asia/Tokyo 当地预计 HH:mm', async (t) => {
  const { world } = makeWorld(t, { now: NOW, journey: tokyoJourney });
  world.state.farm.plots = [
    makePlot(NOW, { id: 'plot-slow', name: '慢萝卜', matureAt: new Date(NOW.getTime() + 29 * 60_000).toISOString() }),
    makePlot(NOW, { id: 'plot-fast', name: '快萝卜', matureAt: new Date(NOW.getTime() + 8 * 60_000).toISOString() }),
  ];
  const estate = (args) => world.tools().find((x) => x.name === 'life_estate').handler({ domain: 'farm', action: 'harvest', ...args });

  const specified = await estate({ plot_id: 'plot-fast' });
  assert.match(specified.text, /当前没有需要收成的菜地/);
  assert.match(specified.text, /「快萝卜」（plot-fast）还没熟，还差 8 分钟/);
  assert.match(specified.text, /预计 09:08 成熟/);
  assert.equal(specified.text.includes('00:08'), false, '不得输出 UTC 时刻');

  const earliest = await estate({});
  assert.match(earliest.text, /最快的一批「快萝卜」（plot-fast）还差 8 分钟/);
  assert.match(earliest.text, /预计 09:08 成熟/);
  assert.equal(earliest.text.includes('慢萝卜'), false, '应选最快成熟的那块');

  const missing = await estate({ plot_id: 'no-such-plot' });
  assert.equal(missing.text, '当前没有需要收成的菜地（未找到指定菜地 no-such-plot）。');

  world.state.farm.plots = [];
  const empty = await estate({});
  assert.equal(empty.text, '当前没有需要收成的菜地（菜地目前空着）。');

  // 未传 formatLocalTime 的纯函数回退机器本地时间（非 UTC 硬编码）
  const direct = beginFarmChore(
    { ...world.state, farm: { ...world.state.farm, plots: [makePlot(NOW, { id: 'p', name: '本地菜', matureAt: new Date(NOW.getTime() + 8 * 60_000).toISOString() })] } },
    'farm', 'harvest', NOW, {},
  );
  const localHH = `${String(new Date(NOW.getTime() + 8 * 60_000).getHours()).padStart(2, '0')}:${String(new Date(NOW.getTime() + 8 * 60_000).getMinutes()).padStart(2, '0')}`;
  assert.match(direct.text, /预计 \d{2}:\d{2} 成熟/);
  assert.ok(direct.text.includes(`预计 ${localHH} 成熟`), '未注入 formatLocalTime 应回退机器本地 HH:mm');
});

test('判据 2③ 牧场同源：ranchPenView/toolRanch 无 0 天与 100%；harvest 未熟、keep 保留、collect 未到点均清晰报剩余时间', async (t) => {
  const { world } = makeWorld(t, { now: NOW, journey: tokyoJourney });
  const penView = ranchPenView(makePen(NOW, { matureAt: new Date(NOW.getTime() + 8 * 60_000).toISOString() }), NOW);
  assert.equal(/育成还差 0\s*天|0\s*天|0\s*小时|100%/.test(`${penView.remainingText}`), false);
  assert.ok(penView.progressPct <= 99);

  world.state.ranch.pens = [
    makePen(NOW, { id: 'pen-immature', name: '嫩鸡', matureAt: new Date(NOW.getTime() + 8 * 60_000).toISOString() }),
  ];
  const estateBase = world.tools().find((x) => x.name === 'life_estate');
  const status = await estateBase.handler({ domain: 'ranch', action: 'status' });
  assert.match(status.text, /育成还差 8 分钟\(\d{1,2}%\)/);
  assert.equal(/育成还差 0\s*天|100%/.test(status.text), false);

  const estate = (args) => estateBase.handler({ domain: 'ranch', ...args });
  const harvestImmature = await estate({ action: 'harvest', pen_id: 'pen-immature' });
  assert.match(harvestImmature.text, /当前没有需要起塘出栏的栏位/);
  assert.match(harvestImmature.text, /「嫩鸡」（pen-immature）还差 8 分钟/);
  assert.match(harvestImmature.text, /预计 09:08 育成/);

  // keep:true 已育成栏位且无可收栏位
  world.state.ranch.pens = [
    makePen(NOW, {
      id: 'pen-keep', name: '留守草鱼', animalId: 'grass_carp', group: 'fish',
      startedAt: new Date(NOW.getTime() - 5 * 86_400_000).toISOString(),
      matureAt: new Date(NOW.getTime() - 3_600_000).toISOString(),
      lastCollectedAt: new Date(NOW.getTime() - 5 * 86_400_000).toISOString(),
      keep: true,
    }),
  ];
  const harvestKeep = await estate({ action: 'harvest' });
  assert.match(harvestKeep.text, /已设为保留不出栏\/不起塘/);

  // collect 已育成但未到周期采收点（23h 后）
  world.state.ranch.pens = [
    makePen(NOW, {
      id: 'pen-hen', name: '蛋鸡',
      startedAt: new Date(NOW.getTime() - 5 * 86_400_000).toISOString(),
      matureAt: new Date(NOW.getTime() - 3_600_000).toISOString(),
      lastCollectedAt: new Date(NOW.getTime() - 3_600_000).toISOString(),
    }),
  ];
  const collectNotReady = await estate({ action: 'collect', pen_id: 'pen-hen' });
  assert.match(collectNotReady.text, /当前没有需要收蛋奶的栏位/);
  assert.match(collectNotReady.text, /还没到采收点，还差 23 小时/);
  assert.match(collectNotReady.text, /预计 08:00 可收/);
  const collectAny = await estate({ action: 'collect' });
  assert.match(collectAny.text, /还差 23 小时/);
  assert.equal(/0\s*天|0\s*小时/.test(collectAny.text), false);

  // collect 目标仍在育成期
  world.state.ranch.pens = [
    makePen(NOW, { id: 'pen-chick', name: '小鸡', matureAt: new Date(NOW.getTime() + 45_000).toISOString() }),
  ];
  const collectGrowing = await estate({ action: 'collect', pen_id: 'pen-chick' });
  assert.match(collectGrowing.text, /育成马上就好（不到 1 分钟）/);
  assert.match(collectGrowing.text, /预计 09:00 育成/);
});

test('判据 2④ life_status 菜园摘要不报约0天；applyHarvest/applyHarvestRanch/applyCollectRanch 不出现 0 天/0 小时', async (t) => {
  const { world } = makeWorld(t, { now: NOW });
  const wateredDay = localDateKey(NOW);
  world.state.farm.plots = [
    makePlot(NOW, {
      id: 'plot-8m', name: '水润白萝卜', wateredDay,
      matureAt: new Date(NOW.getTime() + 8 * 60_000).toISOString(),
    }),
  ];
  const status = await world.tools().find((x) => x.name === 'life_status').handler({});
  assert.match(status.text, /水润白萝卜还差8分钟/);
  assert.equal(status.text.includes('约0天'), false, 'life_status 不得报约0天');
  assert.equal(/还差0\s*(天|小时|分钟)/.test(status.text), false);

  const hFarm = applyHarvest(world.state, '', NOW);
  assert.equal(hFarm.ok, false);
  assert.match(hFarm.reason, /还差 8 分钟/);
  assert.equal(/0\s*天|0\s*小时/.test(hFarm.reason), false);

  const immaturePen = makePen(NOW, { id: 'pen-r8', matureAt: new Date(NOW.getTime() + 8 * 60_000).toISOString() });
  world.state.ranch.pens = [immaturePen];
  const hRanch = applyHarvestRanch(world.state, 'pen-r8', NOW);
  assert.equal(hRanch.ok, false);
  assert.match(hRanch.reason, /还差 8 分钟/);
  assert.equal(/0\s*天|0\s*小时/.test(hRanch.reason), false);

  const matureHen = makePen(NOW, {
    id: 'pen-r23', startedAt: new Date(NOW.getTime() - 5 * 86_400_000).toISOString(),
    matureAt: new Date(NOW.getTime() - 3_600_000).toISOString(),
    lastCollectedAt: new Date(NOW.getTime() - 3_600_000).toISOString(),
  });
  world.state.ranch.pens = [matureHen];
  const cRanch = applyCollectRanch(world.state, 'pen-r23', NOW);
  assert.equal(cRanch.ok, false);
  assert.match(cRanch.reason, /还差 23 小时/);
  assert.equal(/0\s*天|0\s*小时/.test(cRanch.reason), false);

  const growingHen = makePen(NOW, {
    id: 'pen-r45', matureAt: new Date(NOW.getTime() + 45_000).toISOString(),
    lastCollectedAt: new Date(NOW.getTime() - 3 * 3_600_000).toISOString(),
  });
  world.state.ranch.pens = [growingHen];
  const cGrowing = applyCollectRanch(world.state, 'pen-r45', NOW);
  assert.equal(cGrowing.ok, false);
  assert.match(cGrowing.reason, /马上就好（不到 1 分钟）/);
  assert.equal(/0\s*天|0\s*小时/.test(cGrowing.reason), false);
});

test('判据 2⑤ 面板菜地与牧场胶囊在 2m/8m/30m 显示 余/剩 X分钟，彻底消灭 余 0h 与 剩 0天；node --check 通过', async (t) => {
  execFileSync(process.execPath, ['--check', join(ROOT, 'web/panel-3.17.1-cdcaefce3fb7.js')], { stdio: 'pipe' });
  const { world } = makeWorld(t, { now: NOW });
  const offsets = [2 * 60_000, 8 * 60_000, 30 * 60_000];
  world.state.farm.plots = offsets.map((off, i) => makePlot(NOW, {
    id: `p-${i}`, name: `菜${i}`, matureAt: new Date(NOW.getTime() + off).toISOString(),
  }));
  world.state.ranch.pens = offsets.map((off, i) => makePen(NOW, {
    id: `pen-${i}`, name: `鸡${i}`, matureAt: new Date(NOW.getTime() + off).toISOString(),
  }));
  world.state.farm.leased = false;
  const careerSnap = await world.panelInvoke('career', 'snapshot', []);
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const { doc } = makeDom();
  globalThis.document = doc;
  globalThis.window = { document: doc, innerWidth: 1280, innerHeight: 800 };
  try {
    const panelMod = await import(`../web/panel-3.17.1-cdcaefce3fb7.js?farm45=${Date.now()}`);
    const root = doc.createElement('div');
    doc.body.append(root);
    await panelMod.default.panels.home.mount({ root, language: 'zh', initialSubTab: 'farm', invoke: async () => careerSnap, timeout: () => 0 });
    const txt = root.textContent;
    for (const m of [2, 8, 30]) {
      assert.match(txt, new RegExp(`余 ${m}分钟`), `菜地胶囊应显示 余 ${m}分钟`);
      assert.match(txt, new RegExp(`剩 ${m}分钟`), `牧场胶囊应显示 剩 ${m}分钟`);
    }
    assert.equal(txt.includes('余 0h'), false, '面板不得出现 余 0h');
    assert.equal(txt.includes('剩 0天'), false, '面板不得出现 剩 0天');
  } finally {
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
  }
});
